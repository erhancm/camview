'use strict';
// RFC 9116 security.txt: a disclosure contact must be published at the
// well-known URL, and nginx must serve it instead of applying the dotfile deny.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const txt = fs.readFileSync(path.join(ROOT, 'www', '.well-known', 'security.txt'), 'utf8');
const nginx = fs.readFileSync(path.join(ROOT, 'deploy', 'nginx.conf'), 'utf8');

test('security.txt exists with a Contact and a future Expires', () => {
  assert.match(txt, /^Contact:\s*\S+/m, 'Contact field missing');
  const m = txt.match(/^Expires:\s*(.+)$/m);
  assert.ok(m, 'Expires field missing');
  assert.ok(!isNaN(Date.parse(m[1].trim())), 'Expires is not a valid date');
  assert.ok(Date.parse(m[1].trim()) > Date.now(), 'Expires must be in the future');
});

test('nginx serves /.well-known/security.txt ahead of the dotfile deny rule', () => {
  assert.match(nginx, /location\s*=\s*\/\.well-known\/security\.txt\s*\{/, 'exact location missing');
  // exact match (=) sorts ahead of the regex dotfile block, so it wins.
  const idxExact = nginx.indexOf('location = /.well-known/security.txt');
  const idxDot = nginx.indexOf('location ~ /\\.');
  assert.ok(idxExact > 0 && idxDot > 0 && idxExact < idxDot, 'security.txt location must precede the dotfile deny');
});
