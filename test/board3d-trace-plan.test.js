'use strict';
// Which channels the 3D build traces, and so how many trace workers it warms
// (www/board3d-trace-plan.js). A panel traces one copy and the rails, twice a
// side: twelve jobs against a pool that used to hold six.
const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../www/board3d-trace-plan.js');
const snapOf = (copies, source = {}) => ({ source, copies });

test('a board traces six channels, a panel twelve', async () => {
  const P = await load();
  assert.equal(P.traceChannels(snapOf(null)), 6);
  assert.equal(P.traceChannels(snapOf([])), 6);
  assert.equal(P.traceChannels(snapOf([[1, 0, 0, 1]])), 6, 'one copy is a board');
  const q = [[1, 0, 0, 1], [0, 1, -1, 0], [-1, 0, 0, -1], [0, -1, 1, 0], [-1, 0, 0, 1]];
  assert.equal(P.traceChannels(snapOf(q)), 12, '2x2 panel of quarter-turned copies');
  assert.ok(P.TRACE_POOL_MAX >= 12, 'the pool holds a panel build');
});

test('a copy turned off a quarter is not traced as a panel', async () => {
  const P = await load();
  const c = Math.SQRT1_2;
  assert.equal(P.panelTraceable(snapOf([[1, 0, 0, 1], [c, -c, c, c]])), false);
  assert.equal(P.traceChannels(snapOf([[1, 0, 0, 1], [c, -c, c, c]])), 6);
  assert.equal(P.panelTraceable({ copies: [[1, 0, 0, 1], [1, 0, 0, 1]] }), false, 'no source design');
  assert.equal(P.panelTraceable(null), false);
});

test('the rails are what the copies do not cover', async () => {
  const P = await load();
  // 2x2 copies in a 100x80 raster with rails on all four sides: a frame
  const copies = [[10, 10, 40, 30], [50, 10, 40, 30], [10, 40, 40, 30], [50, 40, 40, 30]];
  const r = P.railRects(copies, 100, 80);
  assert.deepEqual(r, [[0, 0, 100, 10], [0, 10, 10, 60], [90, 10, 10, 60], [0, 70, 100, 10]]);
  // no copy: the whole raster; every pixel covered: nothing
  assert.deepEqual(P.railRects([], 100, 80), [[0, 0, 100, 80]]);
  assert.deepEqual(P.railRects([[0, 0, 100, 80]], 100, 80), []);
  // overlapping and clipped copies leave their union out, and the rects stay inside
  const o = P.railRects([[-5, -5, 20, 20], [10, 10, 30, 30]], 50, 40);
  for (const [x, y, w, h] of o) assert.ok(x >= 0 && y >= 0 && x + w <= 50 && y + h <= 40, JSON.stringify([x, y, w, h]));
  for (const [px, py] of [[5, 5], [20, 20], [15, 15], [45, 35], [0, 39]])
    assert.equal(o.some(([x, y, w, h]) => px >= x && px < x + w && py >= y && py < y + h), !((px < 15 && py < 15) || (px >= 10 && px < 40 && py >= 10 && py < 40)), `pixel ${px},${py}`);
});
