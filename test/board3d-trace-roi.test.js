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

test('the packed strip layout traces as the plane it stands for, across rect borders', () => {
  const R = rng(53);
  // rectangles that touch each other and the raster edges, start off a word
  // boundary, and leave fill between them: a chain must carry on from one
  // rect's row bytes into the next
  const sets = [
    { W: 70, H: 33, rects: [[0, 0, 5, 33], [5, 0, 7, 33], [20, 0, 10, 33], [0, 10, 70, 3]] },
    { W: 33, H: 20, rects: [[0, 0, 33, 20]] },
    { W: 97, H: 61, rects: [[0, 0, 40, 61], [40, 0, 57, 61]] },
  ];
  for (const [t, { W, H, rects }] of sets.entries()) {
    const px = new Uint8Array(W * H * 4);
    for (let i = 0; i < px.length; i++) px[i] = R() < 0.35 ? 255 : (R() * 256) | 0;
    const pieces = rects.map(([x, y, w, h]) => {
      const data = new Uint8Array(w * h * 4);
      for (let j = 0; j < h; j++) data.set(px.subarray(((y + j) * W + x) * 4, ((y + j) * W + x + w) * 4), j * w * 4);
      return { data };
    });
    for (const ch of [0, 2]) for (const inv of [false, true]) {
      const out = inv ? 255 : 0;
      const v = T.channelStrips(pieces, rects, W, H, ch, inv), plane = T.channel(px, W, H, ch, inv, rects);
      assert.equal(v.length, rects.reduce((n, r) => n + r[2] * r[3], 0), `set ${t} keeps only the rects' pixels`);
      const want = JSON.stringify(T.traceChannel(plane, W, H, 0.2, { rects, out }));
      const got = JSON.stringify(T.traceChannel(v, W, H, 0.2, { rects, out, packed: true }));
      assert.equal(got, want, `set ${t} channel ${ch} invert ${inv}`);
      // a single rect covering the raster: same size, still the same outlines
      if (rects.length === 1) {
        assert.equal(v.length, plane.length);
        assert.deepEqual([...v], [...plane], `set ${t} channel ${ch} invert ${inv}`);
      }
    }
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
  // the strips' bytes are packed rect after rect (channelStrips); laid back
  // into a plane they are what channel() makes for the same rectangles
  const plane = (v, inv) => {
    const a = new Uint8Array(W * H).fill(inv ? 255 : 0);
    for (let q = 0, off = 0; q < rects.length; q++) {
      const [x, y, w, h] = rects[q];
      for (let j = 0; j < h; j++) a.set(v.subarray(off + j * w, off + (j + 1) * w), (y + j) * W + x);
      off += w * h;
    }
    return a;
  };
  for (const ch of [0, 1, 2]) for (const inv of [false, true]) {
    const v = T.channelStrips(pieces, rects, W, H, ch, inv);
    assert.equal(v.length, rects.reduce((n, r) => n + r[2] * r[3], 0), `packed length, channel ${ch}`);
    assert.deepEqual([...plane(v, inv)], [...T.channel(px, W, H, ch, inv, rects)], `channel ${ch} invert ${inv}`);
    // and the packed raster traces to the same outlines as the blanked plane
    const blank = T.channel(px, W, H, ch, inv);
    for (const [x, y, w, h] of copies) {
      const x0 = Math.max(0, x), x1 = Math.min(W, x + w), y0 = Math.max(0, y), y1 = Math.min(H, y + h);
      for (let j = y0; j < y1; j++) blank.fill(inv ? 255 : 0, j * W + x0, j * W + x1);
    }
    const want = JSON.stringify(T.traceChannel(blank, W, H, 0.2));
    const got = JSON.stringify(T.traceChannel(v, W, H, 0.2, { rects, out: inv ? 255 : 0, packed: true }));
    assert.equal(got, want, `outlines, channel ${ch} invert ${inv}`);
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

test('the piece reader keeps the scan\'s answer for awkward pieces', () => {
  // the reader builds a table per band of rows; pieces that overlap (the first
  // wins), stick out of the raster, have no width, or sit at the edges must read
  // exactly as a walk over the list does
  const R = rng(41), W = 23, H = 17;
  const ref = (pieces, W, H) => {
    const at = (i, j, c) => {
      for (const q of pieces) if (i >= q.x && i < q.x + q.w && j >= q.y && j < q.y + q.h) return q.data[((j - q.y) * q.w + (i - q.x)) * 4 + c];
      return 0;
    };
    return (x, y, skip) => {
      x = Math.min(Math.max(x, 0), W - 1); y = Math.min(Math.max(y, 0), H - 1);
      const i = Math.min(Math.floor(x), W - 2 < 0 ? 0 : W - 2), j = Math.min(Math.floor(y), H - 2 < 0 ? 0 : H - 2), fx = x - i, fy = y - j;
      let k = 0;
      for (let c = 0; c < 3; c++) {
        if (c === skip) continue;
        const v = (at(i, j, c) * (1 - fx) + at(i + 1, j, c) * fx) * (1 - fy) + (at(i, j + 1, c) * (1 - fx) + at(i + 1, j + 1, c) * fx) * fy;
        if (c === 1 ? v <= 127.5 : v >= 127.5) k |= 1 << c;
      }
      return k;
    };
  };
  const sets = [
    // overlapping, one off the left and bottom, one with no width
    [[3, 2, 10, 8], [5, 4, 8, 9], [-4, 10, 7, 9], [12, 0, 0, 5], [0, 0, 23, 2], [16, 12, 20, 10]],
    // half-pixel edges: the scan is kept, the tables need whole pixels
    [[3.5, 2, 10, 8], [1, 1.25, 6, 6]],
  ];
  for (const [t, set] of sets.entries()) {
    const pieces = set.map(([x, y, w, h]) => {
      const data = new Uint8Array(Math.max(1, w * h) * 4);
      for (let i = 0; i < data.length; i++) data[i] = (R() * 256) | 0;
      return { x, y, w, h, data };
    });
    const a = ref(pieces, W, H), b = T.layerStatePieces(pieces, W, H);
    for (let l = 0; l < 2000; l++) {
      const x = R() * (W + 2) - 1, y = R() * (H + 2) - 1, skip = (R() * 3) | 0;
      assert.equal(b(x, y, skip), a(x, y, skip), `set ${t}: state at ${x.toFixed(2)},${y.toFixed(2)} skip ${skip}`);
    }
  }
});
