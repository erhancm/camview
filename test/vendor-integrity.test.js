'use strict';
// Deployed-site supply chain: every vendored file matches the recorded hash, has a
// licence, is documented, and the nginx CSP still grants exactly the exceptions the
// vendored libraries need (no more).
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const VENDOR = path.join(ROOT, 'www', 'vendor');
const manifest = JSON.parse(fs.readFileSync(path.join(VENDOR, 'manifest.json'), 'utf8'));
const doc = fs.readFileSync(path.join(ROOT, 'docs', 'third-party.md'), 'utf8');
const nginxRaw = fs.readFileSync(path.join(ROOT, 'deploy', 'nginx.conf'), 'utf8');
const headerSnippet = fs.readFileSync(path.join(ROOT, 'deploy', 'nginx-security-headers.conf'), 'utf8');
// Resolve the shared security-headers include so block checks see its add_header lines.
const nginx = nginxRaw.replaceAll('include /etc/nginx/conf.d/security-headers.inc;', 'include /etc/nginx/conf.d/security-headers.inc;\n' + headerSnippet);

const walk = (dir, base = '') => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
  if (e.name.startsWith('.')) return [];
  const rel = base ? `${base}/${e.name}` : e.name;
  return e.isDirectory() ? walk(path.join(dir, e.name), rel) : [rel];
});

const sha256 = file => crypto.createHash('sha256')
  .update(fs.readFileSync(path.join(VENDOR, file))).digest('hex');

// Split nginx.conf into the server-level block and each `location ... { ... }` block.
function nginxBlocks(text) {
  const out = [];
  const re = /^[ \t]*(location\b[^\n{]*)\{/gm;
  let m;
  while ((m = re.exec(text))) {
    const open = text.indexOf('{', m.index + m[1].length - 1);
    let depth = 1, j = open + 1;
    while (j < text.length && depth > 0) {
      if (text[j] === '{') depth++;
      else if (text[j] === '}') depth--;
      j++;
    }
    out.push({ head: m[1].trim(), body: text.slice(open, j) });
  }
  const first = re.exec(text);
  out.server = text.slice(text.indexOf('server {'), first ? first.index : text.length);
  return out;
}

const blocks = nginxBlocks(nginx);
const server = blocks.server;
const blockOf = loc => blocks.find(b => b.head === `location ${loc}`);
const cspOf = text => (text.match(/Content-Security-Policy "([^"]+)"/) || [])[1] || '';

test('manifest lists every vendored file and no others', () => {
  const actual = walk(VENDOR).filter(f => f !== 'manifest.json').sort();
  const listed = Object.keys(manifest.files).sort();
  assert.deepEqual(listed, actual, 'www/vendor contents drifted from manifest.json');
});

test('each vendored file matches its recorded sha256 and size', () => {
  for (const [file, meta] of Object.entries(manifest.files)) {
    const bytes = fs.statSync(path.join(VENDOR, file)).size;
    assert.equal(bytes, meta.bytes, `${file} size changed`);
    assert.equal(sha256(file), meta.sha256, `${file} hash changed — update manifest.json and docs/third-party.md`);
  }
});

test('every component has a licence file and a docs/third-party.md row', () => {
  const byComponent = {};
  for (const [file, meta] of Object.entries(manifest.files)) {
    (byComponent[meta.component] ||= []).push(file);
  }
  for (const [name, files] of Object.entries(byComponent)) {
    assert.ok(manifest.components[name], `component ${name} missing from manifest.components`);
    assert.ok(files.some(f => /LICENSE|\.README$/i.test(f) || fs.readFileSync(path.join(VENDOR, f), 'utf8').includes(name)),
      `${name} has no licence or provenance file`);
    const version = manifest.components[name].version;
    assert.ok(doc.includes(version) || (version.startsWith('inline') && doc.includes('inlined')),
      `docs/third-party.md lacks ${name} version`);
    assert.ok(doc.includes(manifest.components[name].license.split(' (')[0]), `docs/third-party.md lacks ${name} licence`);
  }
});

test('README sha256 lists inside vendor dirs agree with the manifest', () => {
  const readmes = Object.keys(manifest.files).filter(f => /(README|\.README)$/.test(f));
  let checked = 0;
  for (const readme of readmes) {
    const text = fs.readFileSync(path.join(VENDOR, readme), 'utf8');
    const dir = path.dirname(readme);
    for (const line of text.split('\n')) {
      const m = line.match(/^\s*([0-9a-f]{64})\s+(\S+\.(?:js|wasm))$/);
      if (!m) continue;
      const key = dir === '.' ? m[2] : `${dir}/${m[2]}`;
      assert.equal(m[1], manifest.files[key].sha256, `${readme} sha256 for ${m[2]} differs from manifest`);
      checked++;
    }
  }
  assert.ok(checked >= 6, `expected to cross-check README hashes, checked ${checked}`);
});

test('version markers in the code match the documented versions', () => {
  assert.ok(/three-r187\.min\.js/.test(manifest.files && Object.keys(manifest.files).join(' ')));
  assert.equal(manifest.components.three.version, '0.187.0');
  assert.match(fs.readFileSync(path.join(VENDOR, 'earcut.js'), 'utf8').slice(0, 120), /earcut 2\.2\.4/);
  assert.match(fs.readFileSync(path.join(VENDOR, 'clipper/clipper.js'), 'utf8').slice(0, 200),
    /Clipper|Angus Johnson/);
  const appOpen = fs.readFileSync(path.join(ROOT, 'www', 'app-open.js'), 'utf8');
  assert.ok(appOpen.includes(`libarchive.js?v=${manifest.components.libarchive.version}`),
    'cache-busting query must follow the libarchive.js version');
  assert.match(fs.readFileSync(path.join(VENDOR, 'libarchive/README'), 'utf8'), /2\.0\.2/);
  assert.match(fs.readFileSync(path.join(VENDOR, 'opencascade/README'), 'utf8'), /1\.2\.1/);
});

test('site CSP is deny-by-default and never allows eval on the page', () => {
  const csp = cspOf(server);
  assert.ok(csp, 'server-level CSP missing');
  for (const d of ["default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "object-src 'none'",
    "frame-ancestors 'none'", "base-uri 'none'", "form-action 'none'", "worker-src 'self'",
    "frame-src 'self'"]) {
    assert.ok(csp.includes(d), `server CSP missing: ${d}`);
  }
  assert.ok(!/'unsafe-eval'|'unsafe-inline'[^;]*script-src/.test(csp.replace("style-src 'self' 'unsafe-inline'", '')),
    'server CSP must not allow eval');
  assert.ok(!/\*|https?:/.test(csp), 'server CSP must not widen to a wildcard or remote origin');
});

test("'unsafe-eval' exists only in the STEP export worker's own location", () => {
  const withEval = blocks.filter(b => /'unsafe-eval'/.test(b.body)).map(b => b.head);
  assert.deepEqual(withEval, ['location = /step-worker.js']);
  const step = blockOf('= /step-worker.js');
  assert.ok(step, 'step-worker.js location vanished');
  for (const d of ["default-src 'none'", "script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'",
    "connect-src 'self'", "base-uri 'none'", "frame-ancestors 'none'"]) {
    assert.ok(cspOf(step.body).includes(d), `step-worker CSP missing: ${d}`);
  }
  assert.ok(/limit_except GET HEAD \{[\s\S]*deny all/.test(step.body), 'step-worker must stay GET/HEAD only');
});

test('server-level headers lock down sniffing, referrers, features and cross-origin use', () => {
  for (const h of [
    'add_header X-Content-Type-Options "nosniff" always;',
    'add_header Referrer-Policy "no-referrer" always;',
    'add_header X-Frame-Options "DENY" always;',
    'add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;',
    'add_header X-Permitted-Cross-Domain-Policies "none" always;',
    'add_header X-DNS-Prefetch-Control "off" always;',
    'add_header X-XSS-Protection "0" always;',
    'add_header Cross-Origin-Opener-Policy "same-origin" always;',
    'add_header Cross-Origin-Resource-Policy "same-origin" always;',
  ]) assert.ok(server.includes(h), `server headers missing: ${h}`);
  const pp = (server.match(/add_header Permissions-Policy "([^"]+)" always;/) || [])[1] || '';
  for (const d of ['camera=()', 'microphone=()', 'geolocation=()', 'payment=()', 'usb=()',
    'serial=()', 'bluetooth=()', 'midi=()', 'display-capture=()', 'clipboard-read=()',
    'clipboard-write=()', 'screen-wake-lock=()']) {
    assert.ok(pp.includes(d), `server Permissions-Policy does not deny ${d}`);
  }
});

test('every location that sets headers repeats nosniff, Referrer-Policy and CORP (add_header replaces, not adds)', () => {
  for (const b of blocks) {
    if (!/add_header Content-Security-Policy/.test(b.body)) continue;
    assert.ok(/add_header X-Content-Type-Options "nosniff" always;/.test(b.body), `${b.head} drops nosniff`);
    assert.ok(/add_header Referrer-Policy "no-referrer" always;/.test(b.body), `${b.head} drops Referrer-Policy`);
    assert.ok(/add_header X-Frame-Options "DENY" always;/.test(b.body), `${b.head} drops X-Frame-Options`);
    assert.ok(/add_header Cross-Origin-Resource-Policy "same-origin" always;/.test(b.body), `${b.head} drops CORP`);
  }
});

test('every location with add_header gets the full baseline via the shared snippet', () => {
  const baseline = [
    'X-Content-Type-Options "nosniff"', 'Referrer-Policy "no-referrer"', 'X-Frame-Options "DENY"',
    'Strict-Transport-Security "max-age=31536000; includeSubDomains"',
    'X-Permitted-Cross-Domain-Policies "none"', 'X-DNS-Prefetch-Control "off"', 'X-XSS-Protection "0"',
    'Permissions-Policy "', 'Cross-Origin-Opener-Policy "same-origin"', 'Cross-Origin-Resource-Policy "same-origin"',
  ];
  for (const h of baseline) assert.ok(headerSnippet.includes(`add_header ${h}`), `snippet missing ${h}`);
  for (const b of blocks) {
    if (!/^\s*add_header\s/m.test(b.body)) continue;
    assert.ok(/include \/etc\/nginx\/conf\.d\/security-headers\.inc;/.test(b.body),
      `${b.head} sets add_header but does not include the shared security-headers snippet`);
    for (const h of baseline) assert.ok(b.body.includes(`add_header ${h}`), `${b.head} drops ${h}`);
  }
  const nginxDocker = fs.readFileSync(path.join(ROOT, 'Dockerfile'), 'utf8');
  assert.ok(nginxDocker.includes('COPY deploy/nginx-security-headers.conf /etc/nginx/conf.d/security-headers.inc'),
    'Dockerfile must install the header snippet at the included path');
  const txtLoc = blockOf('= /.well-known/security.txt');
  assert.ok(txtLoc && !/^\s*add_header\s/m.test(txtLoc.body), 'security.txt must inherit headers, not override them');
});

test('noburf keeps its own narrower policy and the COEP pair SharedArrayBuffer needs', () => {
  const nob = blockOf('/noburf/');
  assert.ok(nob, '/noburf/ location missing');
  const csp = cspOf(nob.body);
  assert.ok(csp.includes("default-src 'self'") && csp.includes("worker-src 'self' blob:"),
    'noburf CSP must stay scoped with blob workers');
  assert.ok(csp.includes("frame-ancestors 'self'"), 'noburf must stay framable only by CAMView itself (3D solver bridge iframe)');
  assert.ok(!/frame-ancestors \*/.test(csp), 'noburf must not be framable from anywhere');
  const serverPP = (server.match(/add_header Permissions-Policy "([^"]+)" always;/) || [])[1];
  const nobPP = (nob.body.match(/add_header Permissions-Policy "([^"]+)" always;/) || [])[1];
  assert.equal(nobPP, serverPP, 'locations repeating Permissions-Policy must match the site-wide value');
  assert.ok(/Cross-Origin-Embedder-Policy "credentialless"/.test(nob.body), 'COEP needed for SharedArrayBuffer');
  assert.ok(/Cross-Origin-Opener-Policy "same-origin"/.test(nob.body));
});

test('static server offers nothing but GET/HEAD and hides dotfiles', () => {
  assert.ok(/location ~ \/\\\. \{[\s\S]*deny all/.test(nginx), 'dotfile deny block missing');
  const root = blocks.find(b => b.head === 'location /');
  assert.ok(root && /limit_except GET HEAD \{[\s\S]*deny all/.test(root.body), 'root location must deny non-GET');
  assert.ok(/autoindex off/.test(nginx) && /server_tokens off/.test(nginx));
});

test('every location that serves files denies non-GET methods explicitly', () => {
  // The root fallback already restricts methods; pin the remaining file-serving
  // locations too so a future edit cannot turn one of them into a write surface.
  const mustRestrict = ['location /', 'location /assets/', 'location /noburf/',
    'location = /step-worker.js', 'location = /.well-known/security.txt'];
  for (const head of mustRestrict) {
    const b = blocks.find(x => x.head === head);
    assert.ok(b, head + ' block missing');
    assert.ok(/limit_except GET HEAD \{[\s\S]*deny all/.test(b.body), head + ' must deny non-GET/HEAD');
  }
});
