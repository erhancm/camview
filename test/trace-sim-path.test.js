'use strict';
// collectPath: turning a net's trace pieces into ordered chains. The chain
// builder used to scan every unused piece at every step, which made dense pour
// nets quadratic; these tests pin the ordering and the large-net cost.
const test = require('node:test');
const assert = require('node:assert/strict');
const SIM = require('../www/trace-sim.js');

function traceItem(L, pts, w, net) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < pts.length; i += 2) { x0 = Math.min(x0, pts[i]); x1 = Math.max(x1, pts[i]); y0 = Math.min(y0, pts[i + 1]); y1 = Math.max(y1, pts[i + 1]); }
  const h = w / 2;
  return { t: 'poly', L, pts, w, cls: 'trace', net, fill: false, bb: [x0 - h, y0 - h, x1 + h, y1 + h] };
}

function model(items) {
  const layers = {};
  for (let k = 1; k <= 2; k++) layers[k] = { num: k, copper: true, name: 'L' + k, type: 'ROUTING' };
  layers.BOARD = { num: 'BOARD', pseudo: true };
  layers.DRILL = { num: 'DRILL', pseudo: true };
  return { units: 1, unit: 'mm', maxLayer: 2, layers, items, nets: {}, parts: {} };
}

test('collectPath chains shuffled, reversed pieces into one ordered path', () => {
  // a U-shaped route (0,0)->(10,0)->(10,5)->(0,5) supplied out of order and reversed
  const M = model([
    traceItem(1, [10, 5, 0, 5], 0.25, 'N1'),
    traceItem(1, [0, 0, 10, 0], 0.25, 'N1'),
    traceItem(1, [10, 0, 10, 5], 0.25, 'N1'),
  ]);
  const p = SIM.collectPath(M, { net: 'N1' });
  assert.equal(p.segments.length, 1);
  const s = p.segments[0];
  assert.equal(s.parts.length, 3);
  assert.ok(Math.abs(s.lengthMm - 25) < 1e-9, 'total length ' + s.lengthMm);
  const a = s.parts[0], z = s.parts[s.parts.length - 1];
  const start = [a[0], a[1]], end = [z[z.length - 2], z[z.length - 1]];
  const openEnds = [start.join(','), end.join(',')].sort();
  assert.deepEqual(openEnds, ['0,0', '0,5'].sort());
  for (let i = 1; i < s.parts.length; i++) {
    const prev = s.parts[i - 1], cur = s.parts[i];
    assert.equal([prev[prev.length - 2], prev[prev.length - 1]].join(','), [cur[0], cur[1]].join(','), 'piece ' + i + ' continues the chain');
  }
});

test('collectPath keeps separate copper chains apart and warns', () => {
  const M = model([
    traceItem(1, [0, 0, 5, 0], 0.25, 'N1'),
    traceItem(1, [5, 0, 5, 10], 0.25, 'N1'),
    traceItem(1, [20, 0, 25, 0], 0.25, 'N1'),
  ]);
  const p = SIM.collectPath(M, { net: 'N1' });
  assert.equal(p.segments.length, 2);
  assert.ok(p.warnings.some(w => /2 separate copper chains/.test(w)));
});

test('collectPath stays fast on a 12k-piece net', () => {
  const pieces = [];
  const n = 12000;
  for (let i = 0; i < n; i++) pieces.push(traceItem(1, [i, 0, i + 1, 0], 0.2, 'BIG'));
  // alternate order/orientation so the chain has to be followed, not read off
  const shuffled = pieces.map((it, i) => i % 2 ? traceItem(1, [i + 1, 0, i, 0], 0.2, 'BIG') : it);
  const M = model(shuffled);
  const t0 = performance.now();
  const p = SIM.collectPath(M, { net: 'BIG' });
  const ms = performance.now() - t0;
  assert.equal(p.segments.length, 1);
  assert.equal(p.segments[0].parts.length, n);
  assert.ok(Math.abs(p.segments[0].lengthMm - n) < 1e-6);
  assert.ok(ms < 1500, 'collectPath took ' + Math.round(ms) + ' ms; the chain builder may be quadratic again');
});
