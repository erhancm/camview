'use strict';
// Security headers and CSP are configuration, so a single edit can silently
// drop them (nginx replaces inherited add_header values at any level that sets
// one). This test pins the deployed header policy and the re-include rule.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const headers = fs.readFileSync(path.join(ROOT, 'deploy', 'nginx-security-headers.conf'), 'utf8');
const conf = fs.readFileSync(path.join(ROOT, 'deploy', 'nginx.conf'), 'utf8');
const securityTxt = fs.readFileSync(path.join(ROOT, 'www', '.well-known', 'security.txt'), 'utf8');

const addHeaders = text => [...text.matchAll(/^\s*add_header\s+(\S+)\s+"([^"]*)"\s+(\w+);/gm)]
  .map(m => ({ name: m[1], value: m[2], when: m[3] }));

function locationBlocks(text) {
  const blocks = [];
  const re = /^[ \t]*location\s+([^\n{]+)\{/gm;
  let m;
  while ((m = re.exec(text))) {
    let depth = 1, i = re.lastIndex;
    while (i < text.length && depth) {
      if (text[i] === '{') depth++;
      else if (text[i] === '}') depth--;
      i++;
    }
    blocks.push({ selector: m[1].trim(), body: text.slice(re.lastIndex, i - 1) });
    re.lastIndex = i;
  }
  return blocks;
}

function cspTokens(value, directive) {
  const part = value.split(';').map(s => s.trim()).find(s => s.startsWith(directive + ' '));
  return part ? part.slice(directive.length).trim().split(/\s+/) : null;
}

const baseHeaders = addHeaders(headers);
const baseline = new Map(baseHeaders.map(h => [h.name.toLowerCase(), h]));

test('baseline security headers are always sent from the shared snippet', () => {
  const required = {
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'x-frame-options': 'DENY',
    'strict-transport-security': 'max-age=31536000; includeSubDomains',
    'x-permitted-cross-domain-policies': 'none',
    'x-dns-prefetch-control': 'off',
    'x-xss-protection': '0',
    'cross-origin-opener-policy': 'same-origin',
    'cross-origin-resource-policy': 'same-origin',
    'origin-agent-cluster': '?1'
  };
  for (const [name, value] of Object.entries(required)) {
    const h = baseline.get(name);
    assert.ok(h, `missing baseline header ${name}`);
    assert.equal(h.value, value, `${name} changed unexpectedly`);
    assert.equal(h.when, 'always', `${name} must be sent on error responses too`);
  }
  const policy = baseline.get('permissions-policy');
  assert.ok(policy, 'missing Permissions-Policy');
  for (const feature of ['camera=()', 'microphone=()', 'geolocation=()', 'payment=()', 'usb=()',
    'serial=()', 'bluetooth=()', 'midi=()', 'display-capture=()', 'clipboard-read=()',
    'clipboard-write=()', 'screen-wake-lock=()', 'fullscreen=(self)']) {
    assert.ok(policy.value.split(',').map(s => s.trim()).includes(feature),
      `Permissions-Policy must restrict ${feature}`);
  }
  assert.equal(policy.when, 'always');
});

test('the main page CSP stays strict: no inline or eval script, no external origins', () => {
  const csp = addHeaders(conf).find(h => h.name === 'Content-Security-Policy');
  assert.ok(csp, 'server block has no Content-Security-Policy');
  assert.equal(csp.when, 'always');
  assert.deepEqual(cspTokens(csp.value, 'default-src'), ["'none'"]);
  assert.deepEqual(cspTokens(csp.value, 'script-src'), ["'self'", "'wasm-unsafe-eval'"]);
  assert.deepEqual(cspTokens(csp.value, 'style-src'), ["'self'", "'unsafe-inline'"]);
  assert.deepEqual(cspTokens(csp.value, 'connect-src'), ["'self'"]);
  assert.deepEqual(cspTokens(csp.value, 'worker-src'), ["'self'"]);
  assert.deepEqual(cspTokens(csp.value, 'img-src'), ["'self'", 'data:', 'blob:']);
  for (const d of ['object-src', 'base-uri', 'form-action', 'frame-ancestors']) {
    assert.deepEqual(cspTokens(csp.value, d), ["'none'"], `${d} must stay 'none'`);
  }
  assert.deepEqual(cspTokens(csp.value, 'manifest-src'), ["'none'"]);
  assert.deepEqual(cspTokens(csp.value, 'media-src'), ["'none'"]);
  assert.ok(!/data:/.test(cspTokens(csp.value, 'script-src').join(' ')), 'script-src must not allow data:');
});

test('every location that sets its own header re-includes the baseline snippet', () => {
  const firstLocation = conf.search(/^\s*location\b/m);
  assert.ok(firstLocation > 0, 'expected the server block before locations');
  assert.match(conf.slice(0, firstLocation), /include \/etc\/nginx\/conf\.d\/security-headers\.inc;/,
    'server level must include the shared security headers');
  const blocks = locationBlocks(conf);
  assert.ok(blocks.length >= 6, `expected the configured locations, found ${blocks.length}`);
  for (const block of blocks) {
    if (/^\s*add_header\b/m.test(block.body)) {
      assert.match(block.body, /include \/etc\/nginx\/conf\.d\/security-headers\.inc;/,
        `location ${block.selector} sets add_header and would drop the baseline headers`);
    }
  }
});

test('the solver locations keep their narrow, deliberate CSP exceptions', () => {
  const blocks = locationBlocks(conf);
  const step = blocks.find(b => b.selector === '= /step-worker.js');
  assert.ok(step, 'missing step-worker location');
  const stepCsp = addHeaders(step.body).find(h => h.name === 'Content-Security-Policy');
  assert.deepEqual(cspTokens(stepCsp.value, 'default-src'), ["'none'"]);
  assert.deepEqual(cspTokens(stepCsp.value, 'script-src'), ["'self'", "'unsafe-eval'", "'wasm-unsafe-eval'"]);
  assert.match(step.body, /limit_except GET HEAD \{\s*deny all;\s*\}/);

  const nob = blocks.find(b => b.selector === '/noburf/');
  assert.ok(nob, 'missing /noburf/ location');
  const nobCsp = addHeaders(nob.body).find(h => h.name === 'Content-Security-Policy');
  assert.deepEqual(cspTokens(nobCsp.value, 'script-src'), ["'self'", "'wasm-unsafe-eval'"]);
  assert.deepEqual(cspTokens(nobCsp.value, 'worker-src'), ["'self'", 'blob:']);
  assert.deepEqual(cspTokens(nobCsp.value, 'object-src'), ["'none'"]);
  assert.ok(addHeaders(nob.body).some(h => h.name === 'Cross-Origin-Embedder-Policy' && h.value === 'credentialless'));
  assert.match(nob.body, /limit_except GET HEAD \{\s*deny all;\s*\}/);
});

test('the dotfile deny rule cannot shadow security.txt and the file is complete', () => {
  const txtLoc = conf.indexOf('location = /.well-known/security.txt');
  const dotLoc = conf.indexOf('location ~ /\\.');
  assert.ok(txtLoc > 0 && dotLoc > txtLoc, 'security.txt exact match must come before the dotfile deny rule');
  const block = locationBlocks(conf).find(b => b.selector === '= /.well-known/security.txt');
  assert.ok(block, 'missing security.txt location');
  assert.ok(!/^\s*add_header\b/m.test(block.body), 'security.txt must inherit the server headers');
  assert.match(securityTxt, /^Contact: mailto:security@erhancm\.com$/m);
  assert.match(securityTxt, /^Expires: \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/m);
});
