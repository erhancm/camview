'use strict';
// 3D section selection: rectangle normalisation and clipping planes.
const test = require('node:test');
const assert = require('node:assert');
const load = () => import('../www/board3d-section.js');

test('sectionRect: normalises two corners, rejects degenerate and non-finite input', async () => {
  const { sectionRect } = await load();
  assert.deepStrictEqual(sectionRect({ x: 30, y: 25 }, { x: 10, y: 5 }), { x0: 10, y0: 5, x1: 30, y1: 25 });
  assert.strictEqual(sectionRect({ x: 10, y: 10 }, { x: 10.01, y: 20 }), null);
  assert.strictEqual(sectionRect({ x: NaN, y: 0 }, { x: 10, y: 10 }), null);
  assert.strictEqual(sectionRect(null, { x: 1, y: 1 }), null);
});

test('sectionPlanes: four local planes that keep the section and clip outside points', async () => {
  const { sectionPlanes, sectionLocal } = await load();
  const rect = { x0: 10, y0: 20, x1: 30, y1: 50 }, k = 2, cx = 20, cy = 35;
  const loc = sectionLocal(rect, k, cx, cy);
  assert.deepStrictEqual(loc, { x0: -20, y0: -30, x1: 20, y1: 30 });
  const ps = sectionPlanes(rect, k, cx, cy);
  assert.strictEqual(ps.length, 4);
  const dist = (p, x, y) => p.normal[0] * x + p.normal[1] * y + p.normal[2] * 0 + p.constant;
  for (const [x, y] of [[-20, -30], [20, 30], [0, 0]]) assert.ok(ps.every(p => dist(p, x, y) >= -1e-9), `inside ${x},${y}`);
  assert.ok(ps.some(p => dist(p, -20.1, 0) < 0), 'left outside');
  assert.ok(ps.some(p => dist(p, 20.1, 0) < 0), 'right outside');
  assert.ok(ps.some(p => dist(p, 0, -30.1) < 0), 'bottom outside');
  assert.ok(ps.some(p => dist(p, 0, 30.1) < 0), 'top outside');
});

test('sectionClip: normalises and rejects empty rectangles', async () => {
  const { sectionClip } = await load();
  assert.deepStrictEqual(sectionClip({ x0: 12, y0: 8, x1: 2, y1: 1 }), { x0: 2, y0: 1, x1: 12, y1: 8 });
  assert.strictEqual(sectionClip({ x0: 2, y0: 1, x1: 2, y1: 3 }), null);
  assert.strictEqual(sectionClip({ x0: 2, y0: Infinity, x1: 5, y1: 3 }), null);
  assert.strictEqual(sectionClip(null), null);
});
