'use strict';
// The rails pass of a panel's walls reads only the rail strips: channel() with
// keep-rectangles, and traceChannel() with { rects, out }, must give exactly
// what the same raster blanked outside them gives (www/board3d-trace.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../www/board3d-trace.js');
const P = require('../www/board3d-trace-plan.js');

// small LCG so the rasters are the same on every run
const rng = seed => () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);

test('channel with rects equals the full channel blanked outside them', () => {
  const R = rng(7), W = 40, H = 30, px = new Uint8Array(W * H * 4);
  for (let i = 0; i < px.length; i++) px[i] = (R() * 256) | 0;
  const keep = [[3, 2, 11, 9], [20, 0, 15, 30]];
  const outside = P.railRects(keep, W, H);
  for (const ch of [0, 1, 2]) for (const inv of [false, true]) {
    // keep-rects equal the full channel blanked outside them; the complement's
    // rects equal it blanked inside (the panel's rails pass)
    for (const [rects, drop] of [[keep, outside], [outside, keep]]) {
      const full = T.channel(px, W, H, ch, inv), cut = T.channel(px, W, H, ch, inv, rects);
      for (const [x, y, w, h] of drop) for (let j = y; j < y + h; j++) full.fill(inv ? 255 : 0, j * W + x, j * W + x + w);
      assert.deepEqual([...cut], [...full], `channel ${ch} invert ${inv} rects ${rects === keep ? 'keep' : 'outside'}`);
    }
  }
});

test('a region-indexed trace gives the same outlines as the blanked raster', () => {
  const R = rng(11), W = 97, H = 61;
  for (let trial = 0; trial < 6; trial++) {
    // a random three-channel raster with blobs on each channel
    const px = new Uint8Array(W * H * 4);
    for (let ch = 0; ch < 3; ch++) {
      const blobs = 1 + (R() * 4) | 0;
      for (let b = 0; b < blobs; b++) {
        const cx = R() * W, cy = R() * H, rad = 3 + R() * 20, val = R() < 0.5 ? 255 : 0;
        for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) if ((i - cx) ** 2 + (j - cy) ** 2 < rad * rad) px[(j * W + i) * 4 + ch] = val;
      }
    }
    // copy rectangles: sometimes touching an edge, sometimes off it, sometimes overlapping
    const copies = [[(R() * 40) | 0, (R() * 20) | 0, 10 + (R() * 40) | 0, 10 + (R() * 30) | 0], [(R() * 50) | 0, (R() * 30) | 0, 25, 20]];
    const rails = P.railRects(copies, W, H);
    const ch = trial % 3, inv = ch === 1, out = inv ? 255 : 0;
    const blank = T.channel(px, W, H, ch, inv), cut = T.channel(px, W, H, ch, inv, rails);
    for (const [x, y, w, h] of copies) {
      const x0 = Math.max(0, x), x1 = Math.min(W, x + w), y0 = Math.max(0, y), y1 = Math.min(H, y + h);
      for (let j = y0; j < y1; j++) blank.fill(out, j * W + x0, j * W + x1);
    }
    assert.deepEqual([...cut], [...blank], `raster, trial ${trial}`);
    const a = T.traceChannel(blank, W, H, 0.2), b = T.traceChannel(cut, W, H, 0.2, { rects: rails, out });
    assert.equal(JSON.stringify(b), JSON.stringify(a), `outlines, trial ${trial}`);
  }
});

test('the rail strips read as pixel pieces build the same channel and layer state', () => {
  const R = rng(29), W = 53, H = 37, px = new Uint8Array(W * H * 4);
  for (let i = 0; i < px.length; i++) px[i] = (R() * 256) | 0;
  const copies = [[4, 3, 18, 14], [26, 5, 20, 26], [6, 21, 14, 12]];
  const rects = P.railRects(copies, W, H);
  const pieces = rects.map(([x, y, w, h]) => {
    const data = new Uint8Array(w * h * 4);
    for (let j = 0; j < h; j++) data.set(px.subarray(((y + j) * W + x) * 4, ((y + j) * W + x + w) * 4), j * w * 4);
    return { x, y, w, h, data };
  });
  for (const ch of [0, 1, 2]) for (const inv of [false, true]) {
    assert.deepEqual([...T.channelPieces(pieces, W, H, ch, inv)], [...T.channel(px, W, H, ch, inv, rects)], `channel ${ch} invert ${inv}`);
  }
  // the layer read of the blanked raster the rails pass traced before: the copies blank
  const blank = new Uint8Array(px);
  for (const [x, y, w, h] of copies) for (let j = y; j < y + h; j++) blank.fill(0, ((j * W + x) * 4), ((j * W + x + w) * 4));
  const a = T.layerState(blank, W, H), b = T.layerStatePieces(pieces, W, H);
  for (let l = 0; l < 500; l++) {
    const x = R() * W, y = R() * H, skip = (R() * 3) | 0;
    assert.equal(b(x, y, skip), a(x, y, skip), `state at ${x.toFixed(2)},${y.toFixed(2)} skip ${skip}`);
  }
});
