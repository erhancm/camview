'use strict';
// A 3D full-wave result is only valid for the inputs that produced it. Changing
// the design, target, stackup, ports, band or solver options must flag the kept
// result as stale (with a one-click re-run) instead of showing it as current.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Stale = require('../www/sim-3d-stale.js');

const root = path.join(__dirname, '..', 'www');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');

test('stale rule compares the solve key and ignores an empty result', () => {
  assert.equal(Stale.isStale(false, 'a', 'b'), false);
  assert.equal(Stale.isStale(true, 'a|b', 'a|b'), false);
  assert.equal(Stale.isStale(true, 'a|b', 'a|c'), true);
  assert.equal(Stale.isStale(true, '', 'a'), true);
  assert.equal(Stale.isStale(true, 'a', ''), true);
  assert.deepEqual(Stale.keyOf(['x', 0, null, 2]), 'x|0||2');
});

test('the 3D panel shows a stale banner with a re-run action', () => {
  const src = read('app-sim-3d.js');
  assert.match(src, /id="sim3dStale"[^>]*role="status"[^>]*hidden/);
  assert.match(src, /id="sim3dStaleRun"/);
  assert.match(src, /again\.addEventListener\('click', start\)/);
  assert.match(src, /window\.sim3dInputsChanged = updateStaleBanner/);
  assert.match(src, /window\.sim3dResultStale = resultIsStale/);
  assert.match(src, /if \(box\.hidden === !stale\) return;/);
});

test('the solve key covers design identity and every solve input', () => {
  const src = read('app-sim-3d.js');
  assert.match(src, /function designSig\(\)/);
  assert.match(src, /let solvedKey = '';/);
  assert.match(src, /solvedKey = key;/);
  const keyFn = src.slice(src.indexOf('function projectKey(t)'), src.indexOf('function estimateProject(p)'));
  for (const term of ['designSig()', 't.type', 'regionSig', 'stackSig', 'portSig',
    'o.portZ', 'o.deembedMm', 'o.fminMHz', 'o.fmaxGHz', 'o.points',
    's3d.solver', 's3d.accuracy', 's3d.cuts', 's3d.cellMm', 's3d.airXy',
    's3d.energyDecayDb', 's3d.maxSteps', 's3d.excite', 'stStudioCutoutSig', 'farFieldFreq']) {
    assert.ok(keyFn.includes(term), 'projectKey includes ' + term);
  }
});

test('banner refreshes on dialog edits and programmatic cut-out/stack changes', () => {
  const src3d = read('app-sim-3d.js');
  assert.match(src3d, /document\.addEventListener\('change', refresh\)/);
  assert.match(src3d, /document\.addEventListener\('input', refresh\)/);
  const studio = read('app-sim-studio.js');
  assert.ok((studio.match(/window\.sim3dInputsChanged\(\)/g) || []).length >= 3, 'studio refreshes on cut-out and stackup changes');
  const sim = read('app-sim.js');
  const note = sim.slice(sim.indexOf('function sim3dRefreshNote()'), sim.indexOf('function simTargetSpec()'));
  assert.match(note, /window\.sim3dInputsChanged/);
  const html = read('index.html');
  assert.ok(html.indexOf('sim-3d-stale.js') > 0 && html.indexOf('sim-3d-stale.js') < html.indexOf('app-sim-3d.js'));
});
