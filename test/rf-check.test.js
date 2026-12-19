'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const RfCheck = require('../www/rf-check.js');
const TraceSim = require('../www/trace-sim.js');
const TraceSimDiff = require('../www/trace-sim-diff.js');
const SU = require('../www/board3d-stackup.js');

function traceItem(L, pts, w, net) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < pts.length; i += 2) {
    x0 = Math.min(x0, pts[i]); x1 = Math.max(x1, pts[i]);
    y0 = Math.min(y0, pts[i + 1]); y1 = Math.max(y1, pts[i + 1]);
  }
  const h = w / 2;
  return { t: 'poly', L, pts, w, cls: 'trace', net, fill: false, bb: [x0 - h, y0 - h, x1 + h, y1 + h] };
}
function model4(items) {
  const layers = {};
  for (let k = 1; k <= 4; k++) layers[k] = { num: k, copper: true, name: 'L' + k, type: 'ROUTING' };
  layers.BOARD = { num: 'BOARD', pseudo: true };
  layers.DRILL = { num: 'DRILL', pseudo: true };
  return { units: 1, unit: 'mm', maxLayer: 4, layers, items, nets: {}, parts: {} };
}
const stackup = SU.pick('jlcpcb', 4);
const ctxFor = model => ({ model, stackup, TraceSim, TraceSimDiff, simOpts: { points: 20 }, diffOpts: { quality: 0.5 } });

test('a single-ended net passes against its own target and fails a far one', () => {
  // a wide L1 run then a narrow one: the narrow one is the worst section
  const M = model4([traceItem(1, [0, 0, 20, 0], 0.35, 'RF1'), traceItem(1, [20, 0, 30, 0], 0.1, 'RF1')]);
  const ctx = ctxFor(M);
  const wide = TraceSim.simulate({ model: model4([traceItem(1, [0, 0, 20, 0], 0.35, 'X')]), stackup, net: 'X', points: 20 }).crossSections[0].z0;
  const loose = RfCheck.checkEntry({ net: 'RF1', kind: 'se', z0: wide, tolPct: 100 }, ctx);
  assert.equal(loose.status, 'pass');
  const row = RfCheck.checkEntry({ net: 'RF1', kind: 'se', z0: wide, tolPct: 2 }, ctx);
  assert.equal(row.status, 'fail');
  assert.ok(row.worstZ > wide, 'narrow section has the higher Z0');
  assert.equal(row.layer, 1);
  // the box covers the narrow run only (x 20..30)
  assert.ok(row.bbMm[0] > 19.9 && row.bbMm[2] < 30.1, JSON.stringify(row.bbMm));
  assert.match(row.message, /L1, 0\.100 mm wide/);
});

test('a differential pair is judged on Zdiff and boxed on the worst layer', () => {
  const M = model4([traceItem(1, [0, 0, 40, 0], 0.2, 'USB_P'), traceItem(1, [0, 0.38, 40, 0.38], 0.2, 'USB_N')]);
  const row = RfCheck.checkEntry({ net: 'USB_P', pair: 'USB_N', kind: 'diff', z0: 100, tolPct: 50 }, ctxFor(M));
  assert.ok(Number.isFinite(row.worstZ), row.message);
  assert.equal(row.status, Math.abs(row.worstPct) <= 50 ? 'pass' : 'fail');
  assert.equal(row.layer, 1);
  assert.ok(row.bbMm[1] < 0 && row.bbMm[3] > 0.38);
  const tight = RfCheck.checkEntry({ net: 'USB_P', pair: 'USB_N', kind: 'diff', z0: row.worstZ * 2, tolPct: 5 }, ctxFor(M));
  assert.equal(tight.status, 'fail');
  assert.match(tight.message, /Zdiff/);
});

test('a diff pair with matched Zdiff still fails on skew over its limit', () => {
  // N runs 6 mm further than P: ~40 ps of skew on FR-4
  const M = model4([traceItem(1, [0, 0, 40, 0], 0.2, 'USB_P'), traceItem(1, [0, 0.38, 46, 0.38], 0.2, 'USB_N')]);
  const base = RfCheck.checkEntry({ net: 'USB_P', pair: 'USB_N', kind: 'diff', z0: 100, tolPct: 100, skewPs: 1000 }, ctxFor(M));
  assert.ok(base.skewPs > 10, String(base.skewPs));
  assert.equal(base.status, 'pass', base.message);
  assert.equal(base.maxSkewPs, 1000);
  assert.match(base.message, /Skew \d/);
  const row = RfCheck.checkEntry({ net: 'USB_P', pair: 'USB_N', kind: 'diff', z0: 100, tolPct: 100 }, ctxFor(M));
  assert.equal(row.maxSkewPs, 10, 'default limit');
  assert.equal(row.status, 'fail');
  assert.ok(row.issues.some(i => /skew/i.test(i.title)), JSON.stringify(row.issues));
  assert.ok(!row.issues.some(i => /impedance|zdiff/i.test(i.title)), 'impedance stays out of the issues');
  assert.match(row.message, /skew/i);
});

test('missing nets and unpaired diff entries become error rows, not throws', () => {
  const M = model4([traceItem(1, [0, 0, 10, 0], 0.2, 'A')]);
  const gone = RfCheck.checkEntry({ net: 'NOPE', kind: 'se', z0: 50, tolPct: 10 }, ctxFor(M));
  assert.equal(gone.status, 'error');
  assert.match(gone.message, /NOPE/);
  const lone = RfCheck.checkEntry({ net: 'A', kind: 'diff', z0: 100, tolPct: 10 }, ctxFor(M));
  assert.equal(lone.status, 'error');
});

test('rows sort failures first by worst deviation and summarise', () => {
  const rows = [
    { net: 'B', status: 'pass', worstPct: 1 },
    { net: 'A', status: 'fail', worstPct: 12 },
    { net: 'C', status: 'error', worstPct: null },
    { net: 'D', status: 'fail', worstPct: -30 },
  ];
  assert.deepEqual(RfCheck.sortRows(rows).map(r => r.net), ['D', 'A', 'C', 'B']);
  assert.deepEqual(RfCheck.summary(rows), { total: 4, pass: 1, fail: 2, error: 1 });
  assert.equal(RfCheck.summaryText(rows), '1 of 4 RF nets meets target, 2 miss it, 1 could not be checked.');
  assert.equal(RfCheck.summaryText([]), 'No RF nets checked.');
});
