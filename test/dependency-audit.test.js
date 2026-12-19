'use strict';
// Dependency supply chain: the NobuRF workbench is the only npm tree CAMView
// builds (the Docker build stage), so pin what keeps that build trustworthy and
// reproducible: lockfile-only install, HTTPS registry resolutions with integrity
// hashes, no stray local paths, and install-time telemetry switched off.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const NOB = path.join(ROOT, 'third_party', 'noburf');
const pkg = JSON.parse(fs.readFileSync(path.join(NOB, 'package.json'), 'utf8'));
const lock = JSON.parse(fs.readFileSync(path.join(NOB, 'package-lock.json'), 'utf8'));
const dockerfile = fs.readFileSync(path.join(ROOT, 'Dockerfile'), 'utf8');
const packages = lock.packages || {};
const roots = Object.keys(packages).filter(k => k !== '');

test('NobuRF lockfile is v3 and its root matches package.json', () => {
  assert.equal(lock.lockfileVersion, 3);
  const root = packages[''];
  assert.ok(root, 'lockfile has no root package entry');
  assert.equal(root.name, pkg.name);
  assert.equal(root.version, pkg.version);
  for (const section of ['dependencies', 'devDependencies', 'optionalDependencies']) {
    assert.deepEqual(root[section] || {}, pkg[section] || {}, `lockfile root ${section} drifted from package.json`);
  }
});

test('every locked package resolves to the npm registry over HTTPS with an integrity hash', () => {
  assert.ok(roots.length > 100, `expected the full dependency tree, found ${roots.length} packages`);
  for (const key of roots) {
    const meta = packages[key];
    // The pinned submodule carries one npm metadata entry marked extraneous
    // (an out-of-tree path npm ignores); it has no resolved URL or hash.
    if (meta.extraneous) continue;
    assert.ok(key.startsWith('node_modules/'), `${key} is not a node_modules entry`);
    if (meta.link) continue; // workspace/link entries have no resolved/integrity by design
    assert.match(meta.resolved || '', /^https:\/\/registry\.npmjs\.org\//, `${key} resolved outside the npm registry`);
    assert.match(meta.integrity || '', /^sha512-[A-Za-z0-9+/=]+$/, `${key} has no sha512 integrity hash`);
    assert.ok(!/(?:^|:)file:|git\+|http:\/\//.test(meta.resolved || ''), `${key} resolves from an insecure or local URL`);
  }
});

test('the Docker build installs from the lockfile and disables install telemetry', () => {
  const line = dockerfile.split('\n').find(l => /\bnpm ci\b/.test(l));
  assert.ok(line, 'Dockerfile must install with npm ci');
  assert.ok(!/\bnpm install\b/.test(dockerfile), 'Dockerfile must not use npm install');
  assert.ok(line.includes('OPENUI_TELEMETRY_DISABLED=1'),
    '@openuidev/lang-core postinstall telemetry must be disabled during the build');
  assert.ok(line.includes('DO_NOT_TRACK=1'), 'DO_NOT_TRACK=1 must be set for the build install');
  assert.match(dockerfile, /COPY third_party\/noburf\/package\.json third_party\/noburf\/package-lock\.json \.\//,
    'the build must copy the lockfile alongside package.json before npm ci');
});

test('the deployed container stays unprivileged and copies no secrets', () => {
  assert.match(dockerfile, /FROM nginxinc\/nginx-unprivileged:alpine/);
  for (const line of dockerfile.split('\n').filter(l => /^\s*COPY\s/m.test(l))) {
    assert.ok(!/\.env|\.secrets|id_rsa|\.npmrc|\.git(\s|\/|$)/.test(line), `Dockerfile copies secrets: ${line.trim()}`);
  }
});
