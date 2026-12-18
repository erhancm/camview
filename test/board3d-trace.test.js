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

test('a shape straddling 32-column words traces as one loop', () => {
  // the scan reads a row 32 pixels to a word: a region from column 30 to 70
  // crosses two word edges and must still come back as a single closed loop
  const W = 100, H = 12;
  const v = raster(W, H, (i, j) => i >= 30 && i < 70 && j >= 2 && j < 8 ? 255 : 0);
  const c = T.traceChannel(v, W, H, 0);
  assert.equal(c.length, 1);
  assert.ok(c[0].closed);
  assert.ok(Math.abs(area(c[0].pts)) - 240 < 1e-6, 'area ' + area(c[0].pts));
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) assert.equal(inside(c, i, j), v[j * W + i] >= 128, i + ',' + j);
});

test('channel picks and inverts one channel', () => {
  const px = Uint8Array.from([10, 20, 30, 255, 40, 50, 60, 255]);
  assert.deepEqual([...T.channel(px, 2, 1, 1, false)], [20, 50]);
  assert.deepEqual([...T.channel(px, 2, 1, 1, true)], [235, 205]);
});

test('channels splits several channels of a raster in one pass, matching channel()', () => {
  const W = 5, H = 3, px = new Uint8Array(W * H * 4);
  for (let i = 0; i < px.length; i++) px[i] = (i * 37 + 11) & 255;
  for (let ch = 0; ch < 3; ch++) assert.deepEqual([...T.channels(px, W, H, [0, 1, 2])[ch]], [...T.channel(px, W, H, ch, ch === 1)], 'channel ' + ch);
  const sub = T.channels(px, W, H, [2, 1]);
  assert.deepEqual([...sub[0]], [...T.channel(px, W, H, 2, false)]);
  assert.deepEqual([...sub[1]], [...T.channel(px, W, H, 1, true)]);
  assert.equal(T.channels(px, W, H, []).length, 0);
});

test('channels word-packing path matches channel() on every length and alignment', () => {
  // the fast path packs 4 pixels to a 32-bit word: check widths that leave
  // tails of 1-3 pixels, a raster over a 32-bit offset, and a large one
  let seed = 99;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) & 255;
  for (const [W, H] of [[1, 1], [2, 1], [3, 2], [7, 5], [13, 11], [256, 64]]) {
    const n = W * H, px = new Uint8Array(n * 4 + 4);
    for (let i = 0; i < px.length; i++) px[i] = rnd();
    for (const view of [px.subarray(0, n * 4), px.subarray(4)]) {
      const got = T.channels(view, W, H, [0, 1, 2]);
      for (let ch = 0; ch < 3; ch++) assert.deepEqual([...got[ch]], [...T.channel(view, W, H, ch, ch === 1)], `${W}x${H} ch ${ch} offset ${view.byteOffset}`);
    }
  }
});

test('a wall edge gets vertices either side of where the other layers change', () => {
  // copper (red) everywhere; the coat is opened (green) for x >= 30.4
  const W = 60, H = 10, px = new Uint8Array(W * H * 4);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const o = (j * W + i) * 4; px[o] = 255; px[o + 1] = i >= 31 ? 255 : i === 30 ? 128 : 0; px[o + 3] = 255; }
  const st = T.layerState(px, W, H);
  assert.equal(st(10, 5, 0), 2, 'coat only (copper skipped)');
  assert.equal(st(50, 5, 0), 0);
  assert.equal(st(10, 5, 1), 1, 'copper only (coat skipped)');
  const p = T.splitAtLayers([2, 5, 58, 5], false, st, 0);
  assert.equal(p.length, 8, 'two vertices added');
  const [x1, x2] = [p[2], p[4]];
  assert.ok(x1 < x2 && x2 - x1 < 0.2 && st(x1, 5, 0) === 2 && st(x2, 5, 0) === 0, `split at ${x1}, ${x2}`);
  // nothing changes along the copper's own edge: untouched
  assert.deepEqual(T.splitAtLayers([2, 2, 25, 2], false, st, 0), [2, 2, 25, 2]);
  // closed: the closing edge is split too, and not repeated
  const q = T.splitAtLayers([20, 2, 40, 2, 40, 8, 20, 8], true, st, 0);
  assert.equal(q.length, 16);
});

test('read either side of the edge, a wall on another layer\'s edge does not flicker', () => {
  // copper (red) for rows y < 5 (its edge on y = 4.5 at pixel centres); a coat wall wanders along that edge
  const W = 60, H = 10, px = new Uint8Array(W * H * 4);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const o = (j * W + i) * 4; px[o] = j < 5 ? 255 : 0; px[o + 3] = 255; }
  const st = T.layerState(px, W, H), edge = [2, 4.49, 20, 4.51, 40, 4.49, 58, 4.51];
  assert.ok(T.splitAtLayers(edge, false, st, 1).length > edge.length, 'on the edge: the copper flips along it');
  assert.deepEqual(T.splitAtLayers(edge, false, st, 1, 0.5, 0.5), edge, 'half a pixel either side: steady');
  // a real change along the edge still splits it: copper ends at x = 30.5
  for (let j = 0; j < H; j++) for (let i = 31; i < W; i++) px[(j * W + i) * 4] = 0;
  assert.equal(T.splitAtLayers([2, 4.5, 58, 4.5], false, T.layerState(px, W, H), 1, 0.5, 0.5).length, 8);
});

test('more pieces than the first buffer holds: the chain still closes on every island', () => {
  // 2400 single-pixel islands, 3 apart: ~9600 pieces, past the 1024-piece start of the
  // segment buffer, so it doubles several times while the scan runs
  const W = 181, H = 121;
  const v = raster(W, H, (i, j) => (i % 3 === 1 && j % 3 === 1) ? 255 : 0);
  const c = T.traceChannel(v, W, H, 0.2);
  const islands = ((W - 1) / 3 | 0) * ((H - 1) / 3 | 0);
  assert.equal(c.length, 2400, 'one loop per island');
  assert.equal(islands, 2400);
  assert.ok(c.every(k => k.closed && k.pts.length === 8), 'four corners each');
  assert.ok(c.every(k => Math.abs(Math.abs(area(k.pts)) - 0.5) < 1e-6), 'a diamond of half a pixel each');
});

test('splitAtLayers: a huge or non-finite edge is sampled within a fixed budget', () => {
  const st = (x) => x > 500 ? 2 : 0; // the other layer changes once along the edge
  // 1e12 px edge: the loop is bounded, so it returns at once and still splits at x = 500
  let t = Date.now();
  let p = T.splitAtLayers([0, 5, 1e12, 5], false, st, 0);
  assert.ok(Date.now() - t < 1000, 'huge edge returns at once');
  assert.equal(p.length, 8, 'two vertices added at the change');
  assert.ok(p[0] === 0 && p[2] <= 500 && p[4] >= 500 && p[4] - p[2] < 0.2, `split at ${p[2]}, ${p[4]}`);
  assert.equal(p[p.length - 2], 1e12, 'far vertex kept');
  // a closed huge square stays bounded too
  t = Date.now();
  p = T.splitAtLayers([0, 0, 1e12, 0, 1e12, 1e12, 0, 1e12], true, st, 0);
  assert.ok(Date.now() - t < 2000, 'huge closed outline returns at once');
  assert.ok(p.length <= 2 * (65536 + 16), 'outline sampled within the budget');
  // non-finite coordinates: never sampled, no hang, vertices kept as they were
  assert.deepEqual(T.splitAtLayers([0, 5, Infinity, 5], false, st, 0), [0, 5, Infinity, 5]);
  assert.deepEqual(T.splitAtLayers([0, 5, NaN, 5], false, st, 0), [0, 5, NaN, 5]);
  // a zero or non-finite step falls back to the default half pixel
  const st2 = (x) => x > 4 ? 2 : 0;
  assert.deepEqual(T.splitAtLayers([0, 5, 8, 5], false, st2, 0, 0), T.splitAtLayers([0, 5, 8, 5], false, st2, 0), 'zero step falls back to 0.5');
  assert.deepEqual(T.splitAtLayers([0, 5, 8, 5], false, st2, 0, -1), T.splitAtLayers([0, 5, 8, 5], false, st2, 0), 'negative step falls back to 0.5');
  assert.deepEqual(T.splitAtLayers([0, 5, 8, 5], false, st2, 0, 0), T.splitAtLayers([0, 5, 8, 5], false, st2, 0, 0.5), 'non-finite step falls back to 0.5');
});
