'use strict';
// Layer outlines for the 3D view's walls (www/board3d-trace.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../www/board3d-trace.js');

const raster = (W, H, f) => { const v = new Uint8Array(W * H); for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) v[j * W + i] = f(i, j); return v; };
// signed area in board orientation (y up): counter-clockwise is positive
const area = p => { let a = 0; for (let i = 0, n = p.length / 2; i < n; i++) { const j = (i + 1) % n; a += p[2 * i] * -p[2 * j + 1] - p[2 * j] * -p[2 * i + 1]; } return a / 2; };
// is pixel centre (x, y) inside the outlines? (even-odd, a ray towards +x)
const inside = (chains, x, y) => {
  y += 1e-6; let c = 0;
  for (const { pts: p } of chains) for (let i = 0, n = p.length / 2; i < n; i++) {
    const j = (i + 1) % n, ay = p[2 * i + 1], by = p[2 * j + 1];
    if ((ay > y) !== (by > y) && p[2 * i] + (y - ay) / (by - ay) * (p[2 * j] - p[2 * i]) > x) c ^= 1;
  }
  return c === 1;
};

test('a disc is one closed loop with the region on its left', () => {
  const v = raster(40, 40, (i, j) => (i - 20) ** 2 + (j - 20) ** 2 <= 100 ? 255 : 0);
  const c = T.traceChannel(v, 40, 40, 0.2);
  assert.equal(c.length, 1);
  assert.ok(c[0].closed);
  assert.ok(area(c[0].pts) > 250 && area(c[0].pts) < 380, 'about pi r^2: ' + area(c[0].pts));
});

test('a ring has an outer loop and a hole turning the other way', () => {
  const v = raster(40, 40, (i, j) => { const d = (i - 20) ** 2 + (j - 20) ** 2; return d <= 144 && d > 36 ? 255 : 0; });
  const a = T.traceChannel(v, 40, 40, 0.2).map(c => area(c.pts)).sort((x, y) => x - y);
  assert.equal(a.length, 2);
  assert.ok(a[0] < 0 && a[1] > 0);
});

test('every pixel is on the right side of the outlines, saddles and values of exactly 128 included', () => {
  // a loop dropped or broken by the chaining shows up as pixels on the wrong side
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const W = 60, H = 50, levels = [0, 127, 128, 200, 255];
  const v = raster(W, H, (i, j) => i === 0 || j === 0 || i === W - 1 || j === H - 1 ? 0 : levels[Math.floor(rnd() * levels.length)]);
  const c = T.traceChannel(v, W, H, 0);
  assert.ok(c.length > 50);
  assert.ok(c.every(x => x.closed), 'a bordered raster has only loops');
  let wrong = 0;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) if (inside(c, i, j) !== (v[j * W + i] >= 128)) wrong++;
  assert.equal(wrong, 0);
});

test('a loop whose walk returns to its start is kept, not simplified away', () => {
  const p = [0, 0, 4, 0, 4, 4, 0, 4, 0, 0];
  assert.ok(T.simplify(p, false, 0.1).length >= 8, 'ends meet: distances from the point');
});

test('channel picks and inverts one channel', () => {
  const px = Uint8Array.from([10, 20, 30, 255, 40, 50, 60, 255]);
  assert.deepEqual([...T.channel(px, 2, 1, 1, false)], [20, 50]);
  assert.deepEqual([...T.channel(px, 2, 1, 1, true)], [235, 205]);
});
