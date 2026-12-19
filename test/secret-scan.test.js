'use strict';
// Secret guard: no tracked or untracked (non-ignored) repository file may contain
// credential-shaped strings or ship a credential filename. Covers reports, docs,
// data fixtures and new files before they are committed. Findings are masked so a
// real leak caught in CI/test output is not copied into logs a second time.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');

const ROOT = path.join(__dirname, '..');

const TOKEN_PATTERNS = [
  ['github-token', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{22,})\b/g],
  ['openai-key', /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}\b/g],
  ['aws-access-key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g],
  ['google-api-key', /\bAIza[0-9A-Za-z_-]{35}\b/g],
  ['slack-token', /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g],
  ['stripe-key', /\b(?:sk|rk)_live_[A-Za-z0-9]{16,}\b/g],
  ['gitlab-token', /\bglpat-[A-Za-z0-9_-]{20,}\b/g],
  ['npm-token', /\bnpm_[A-Za-z0-9]{36}\b/g],
  ['discord-token', /\b[MNA][A-Za-z0-9_-]{23,25}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{27,38}\b/g],
  ['jwt', /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g],
  ['private-key', /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/g],
  ['discord-webhook', /https:\/\/(?:discord|discordapp)\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+/g],
  ['url-password', /\b[a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:[^/\s:@]+@[A-Za-z0-9.-]+/g],
  ['bearer-token', /\bBearer [A-Za-z0-9._~+/-]{20,}={0,2}\b/g],
];

const SECRET_FILE_PATTERNS = [
  /(^|\/)\.env(\.(?!example$|sample$)[^/]+)?$/i,
  /(^|\/)(?:id_rsa|id_dsa|id_ecdsa|id_ed25519)$/i,
  /\.(?:pem|key|p12|pfx|jks|keystore)$/i,
  /(^|\/)(?:credentials|secrets)\.(?:json|ya?ml|txt)$/i,
  /(^|\/)\.(?:netrc|npmrc)$/i,
];

function lineAt(text, index) {
  let line = 1;
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

function mask(value) {
  if (value.length <= 8) return value.slice(0, 2) + '…';
  return value.slice(0, 4) + '…' + value.slice(-2);
}

function scanText(text) {
  const findings = [];
  for (const [pattern, re] of TOKEN_PATTERNS) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text))) {
      findings.push({ pattern, line: lineAt(text, m.index), sample: mask(m[0]) });
      if (m[0].length === 0) re.lastIndex++;
    }
  }
  return findings;
}

function isSecretPath(rel) {
  return SECRET_FILE_PATTERNS.some(re => re.test(rel));
}

function fallbackFiles(dir, base = '') {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = base ? `${base}/${entry.name}` : entry.name;
    if (entry.name === '.git' || entry.name === 'node_modules' ||
        /^\.(?:testdata|tmp-)/.test(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...fallbackFiles(full, rel));
    else if (entry.isFile()) out.push(rel);
  }
  return out;
}

function repoFiles(root = ROOT) {
  try {
    const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return out.split('\0').filter(Boolean);
  } catch {
    return fallbackFiles(root);
  }
}

function scanRepo(root = ROOT) {
  const findings = [];
  const files = repoFiles(root);
  for (const rel of files) {
    if (isSecretPath(rel)) findings.push({ file: rel, pattern: 'credential-filename', line: 0, sample: '(name)' });
    const full = path.join(root, rel);
    let stat;
    try { stat = fs.statSync(full); } catch { continue; }
    if (!stat.isFile() || stat.size === 0) continue;
    const buf = fs.readFileSync(full);
    if (buf.subarray(0, 8192).includes(0)) continue; // binary asset
    const text = buf.toString('utf8');
    for (const hit of scanText(text)) findings.push({ file: rel, ...hit });
  }
  return { files, findings };
}

// Every blob and commit message reachable from any ref. A credential that was
// committed and later deleted still lives in git history, where the
// working-tree scan above cannot see it.
function scanHistory(root) {
  const out = { commits: 0, blobs: 0, findings: [] };
  let messages;
  try {
    messages = execFileSync('git', ['log', '--all', '-z', '--format=%B'], {
      cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 30,
    });
  } catch {
    return Promise.resolve(out); // not a git checkout: nothing to walk
  }
  const msgs = messages.split('\0').filter(s => s.trim());
  out.commits = msgs.length;
  for (const msg of msgs) for (const hit of scanText(msg)) out.findings.push({ file: '(commit message)', ...hit });

  const listed = execFileSync('git', ['rev-list', '--objects', '--all'], {
    cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 30,
  }).split('\n').filter(Boolean).map(l => l.split(' ')[0]);
  const kinds = execFileSync('git', ['cat-file', '--batch-check=%(objecttype) %(objectname) %(objectsize)'], {
    cwd: root, input: listed.join('\n') + '\n', encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'ignore'], maxBuffer: 1 << 30,
  }).split('\n').map(l => l.split(' ')).filter(a => a[0] === 'blob' && +a[2] > 0);
  if (!kinds.length) return Promise.resolve(out);

  return new Promise(resolve => {
    const p = spawn('git', ['cat-file', '--batch'], { cwd: root, stdio: ['pipe', 'pipe', 'ignore'] });
    let buf = Buffer.alloc(0);
    const drain = () => {
      for (;;) {
        const nl = buf.indexOf(10);
        if (nl < 0) return;
        const head = buf.slice(0, nl).toString();
        const m = /^([0-9a-f]{40}) (\w+) (\d+)$/.exec(head);
        if (!m) { buf = buf.slice(nl + 1); continue; }
        const size = +m[3];
        if (buf.length < nl + 1 + size + 1) return;
        const body = buf.slice(nl + 1, nl + 1 + size);
        buf = buf.slice(nl + 1 + size + 1);
        if (m[2] !== 'blob') continue;
        out.blobs++;
        if (body.subarray(0, 8192).includes(0)) continue; // binary asset
        for (const hit of scanText(body.toString('utf8'))) out.findings.push({ file: 'git blob ' + m[1].slice(0, 12), ...hit });
      }
    };
    p.stdout.on('data', chunk => { buf = Buffer.concat([buf, chunk]); drain(); });
    p.on('error', () => resolve(out));
    p.on('close', () => resolve(out));
    p.stdin.end(kinds.map(a => a[1]).join('\n') + '\n');
  });
}

function makeTempRepo(commits) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'camview-history-scan-'));
  const git = args => execFileSync('git', args, { cwd: dir, stdio: ['ignore', 'ignore', 'ignore'] });
  git(['init', '-q']);
  git(['config', 'user.email', 'test@example.invalid']);
  git(['config', 'user.name', 'Test']);
  for (const [name, text] of commits) {
    const file = path.join(dir, name);
    if (text === null) fs.rmSync(file, { force: true });
    else fs.writeFileSync(file, text);
    git(['add', '-A']);
    git(['commit', '-q', '-m', 'step: ' + name]);
  }
  return dir;
}

test('git history (every blob and commit message) contains no credential-shaped strings', async () => {
  const { commits, blobs, findings } = await scanHistory(ROOT);
  assert.ok(commits > 50, `expected the full commit history, saw ${commits}`);
  assert.ok(blobs > 500, `expected historical blobs, saw ${blobs}`);
  assert.deepEqual(findings, [], findings
    .slice(0, 20)
    .map(f => `${f.file} ${f.pattern} ${f.sample}`)
    .join('\n'));
});

test('history scan finds a credential committed and later deleted', async () => {
  const fake = 'ghp_' + 'a1B2'.repeat(9); // built at runtime: never a real token
  const dir = makeTempRepo([['notes.txt', 'clean\n'], ['config.txt', 'token=' + fake + '\n'], ['config.txt', null]]);
  try {
    const { commits, findings } = await scanHistory(dir);
    assert.equal(commits, 3);
    assert.ok(findings.some(f => f.pattern === 'github-token' && f.file.startsWith('git blob ')),
      'the deleted token must still be caught in the old blob');
    assert.deepEqual(scanRepo(dir).findings, [], 'the deleted token is gone from the working tree');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('repository files contain no credential-shaped strings or credential filenames', () => {
  const { files, findings } = scanRepo();
  assert.ok(files.length > 800, `expected the full repository, saw ${files.length} files`);
  assert.ok(files.includes('docs/reports/item-100.html'), 'report files must be scanned');
  assert.deepEqual(findings, [], findings
    .slice(0, 20)
    .map(f => `${f.file}:${f.line} ${f.pattern} ${f.sample}`)
    .join('\n'));
});

test('scanner catches every supported token shape', () => {
  const cases = [
    ['github-token', 'ghp_' + 'a1B2'.repeat(9)],
    ['github-token', 'github_pat_' + 'A1'.repeat(11)],
    ['openai-key', 'sk-' + 'aB3_'.repeat(5)],
    ['aws-access-key', 'AKIA' + 'ABCDEFGHIJKLMNOP'],
    ['google-api-key', 'AIza' + 'aB3_'.repeat(8) + 'xyz'],
    ['slack-token', 'xoxb-' + '1234567890-abcdefghij'],
    ['stripe-key', 'sk_live_' + 'abc123'.repeat(4)],
    ['gitlab-token', 'glpat-' + 'aB3_-'.repeat(5)],
    ['npm-token', 'npm_' + 'a'.repeat(36)],
    ['discord-token', 'M' + 'A'.repeat(24) + '.' + 'a'.repeat(6) + '.' + 'a'.repeat(27)],
    ['jwt', 'eyJ' + 'a'.repeat(12) + '.' + 'b'.repeat(12) + '.' + 'c'.repeat(12)],
    ['private-key', '-----BEGIN ' + 'RSA PRIVATE KEY-----'],
    ['discord-webhook', 'https://discord.com/api/webhooks/123456789012345678/' + 'a'.repeat(30)],
    ['url-password', 'postgres://user:' + 'hunter2' + '@db.example.com/x'],
    ['bearer-token', 'Bearer ' + 'a'.repeat(24) + '_x'],
  ];
  for (const [pattern, sample] of cases) {
    const hits = scanText('line one\n' + sample + '\nline three');
    assert.ok(hits.some(h => h.pattern === pattern && h.line === 2),
      `${pattern} was not detected (${JSON.stringify(hits)})`);
  }
});

test('scanner leaves harmless hashes and ordinary text alone', () => {
  const text = [
    'commit 4c636d3',
    'sha256 ' + 'a'.repeat(64),
    'script-src \'self\' sha256-' + 'b'.repeat(44),
    'https://discord.com/channels/123/456',
    'the tokenizer token count is 42',
  ].join('\n');
  assert.deepEqual(scanText(text), []);
});

test('credential filenames are rejected while public examples are allowed', () => {
  for (const rel of ['.env', 'deploy/.env.production', 'keys/server.pem', 'ssh/id_ed25519',
    'config/credentials.json', 'home/.npmrc', 'docs/secrets.yaml']) {
    assert.equal(isSecretPath(rel), true, rel);
  }
  for (const rel of ['.env.example', 'docs/example.env.sample', 'www/keys.json', 'ssh/id_ed25519.pub']) {
    assert.equal(isSecretPath(rel), false, rel);
  }
});
