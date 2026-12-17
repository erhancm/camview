'use strict';
// Tessellation for the WebGL renderer (www/glrender.js). The GPU side needs a
// browser; this checks the geometry it is fed.
const test = require('node:test');
const assert = require('node:assert/strict');
const GLR = require('../www/glrender.js');
const S = GLR.STRIDE, TS = GLR.TSTRIDE, T = Object.fromEntries(GLR.TYPES.map((t, i) => [t, i]));

const tess = (layers, extra = {}) => GLR.tessellate(Object.assign({ layers, odb: null, origin: [0, 0], outline: () => false, extra: it => it.t === 'text' }, extra));
const caps = (t, r) => Array.from({ length: r.cn }, (_, i) => Array.from(t.caps.subarray((r.c0 + i) * S, (r.c0 + i + 1) * S)));
function triArea(t, r) {
  let a = 0;
  for (let i = r.t0; i < r.t0 + r.tn; i += 3) {
    const [x0, y0] = t.tris.subarray(i * TS, i * TS + 2), [x1, y1] = t.tris.subarray((i + 1) * TS, (i + 1) * TS + 2), [x2, y2] = t.tris.subarray((i + 2) * TS, (i + 2) * TS + 2);
    a += Math.abs((x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0)) / 2;
  }
  return a;
}

test('a polyline becomes one round-capped segment per edge, relative to the origin, tagged with its type', () => {
  const t = tess({ 1: [{ t: 'poly', pts: [0, 0, 10, 0, 10, 5], w: 2, ot: 'trace' }] }, { origin: [1, 1] });
  const [r] = t.layers[1].runs;
  assert.deepEqual(caps(t, r), [[-1, -1, 9, -1, 1, 0, 0, T.trace], [9, -1, 9, 4, 1, 0, 0, T.trace]]);
});

test('a closed outline gets its closing edge; a lone point draws nothing', () => {
  const t = tess({ 1: [{ t: 'poly', pts: [0, 0, 4, 0, 4, 4], w: 0, closed: true, ot: 'line' }, { t: 'poly', pts: [5, 5], w: 1, ot: 'line' }] });
  assert.equal(t.layers[1].runs[0].cn, 3);
});

test('a round flash is one disc with no minimum width; an unfilled circle is a ring', () => {
  const t = tess({ 1: [{ t: 'circ', cx: 2, cy: 3, r: 0.5, w: 0, fill: true, ot: 'pad' }, { t: 'circ', cx: 0, cy: 0, r: 4, w: 0.2, ot: 'line' }] });
  assert.deepEqual(caps(t, t.layers[1].runs[0]), [[2, 3, 2, 3, 0.5, 0, GLR.NO_MIN, T.pad], [0, 0, 0, 0, Math.fround(0.1), 4, 0, T.line]]);
});

test('filled polygons are triangulated with their holes cut out', () => {
  const t = tess({ 1: [{ t: 'poly', pts: [0, 0, 10, 0, 10, 10, 0, 10], holes: [[2, 2, 8, 2, 8, 8, 2, 8]], w: 0, closed: true, fill: true, ot: 'copper' }] });
  const [r] = t.layers[1].runs;
  assert.equal(r.cn, 0);
  assert.ok(Math.abs(triArea(t, r) - 64) < 1e-9);
  assert.equal(t.tris[2], T.copper);
});

test('a filled item also gets its outline when the renderer would stroke one', () => {
  const t = tess({ 1: [{ t: 'poly', pts: [0, 0, 4, 0, 4, 4], w: 1, closed: true, fill: true, ot: 'pad' }] }, { outline: it => it.w > 0.5 });
  const [r] = t.layers[1].runs;
  assert.equal(r.cn, 3);
  assert.equal(caps(t, r)[0][6], GLR.NO_MIN | GLR.OUTL);
});

test('edges: filled areas also get their boundaries, holes included, for the outline modes', () => {
  const item = { t: 'poly', pts: [0, 0, 10, 0, 10, 10, 0, 10], holes: [[2, 2, 8, 2, 8, 8]], w: 0, closed: true, fill: true, ot: 'copper' };
  assert.equal(tess({ 1: [item] }).layers[1].runs[0].cn, 0);
  const t = tess({ 1: [item] }, { edges: true });
  const [r] = t.layers[1].runs;
  assert.ok(r.tn > 0);
  assert.equal(r.cn, 7);
  assert.ok(caps(t, r).every(c => c[4] === 0 && c[6] === GLR.EDGE));
  const o = tess({}, { odb: { 3: { ops: [{ rings: [[0, 0, 4, 0, 4, 4]], neg: false }] } }, edges: true });
  assert.equal(o.odb[3].runs[0].cn, 3);
});

test('clear polarity splits a layer into ordered runs', () => {
  const t = tess({ 2: [
    { t: 'poly', pts: [0, 0, 10, 0, 10, 10, 0, 10], w: 0, closed: true, fill: true, ot: 'copper' },
    { t: 'circ', cx: 5, cy: 5, r: 1, fill: true, neg: true, ot: 'pad' },
    { t: 'circ', cx: 5, cy: 5, r: 0.5, fill: true, ot: 'pad' },
    { t: 'text', str: 'X', ot: 'text' },
  ] });
  const L = t.layers[2];
  assert.equal(L.lpc, true);
  assert.deepEqual(L.runs.map(r => [r.neg, r.tn > 0, r.cn]), [[false, true, 0], [true, false, 1], [false, false, 1]]);
  assert.deepEqual(L.extras, [], 'text is not drawn on a clear-polarity layer');
});

test('paint order is kept: a fill after strokes starts a new run, strokes after a fill share it', () => {
  const t = tess({ 1: [
    { t: 'poly', pts: [0, 0, 1, 1], w: 1, ot: 'trace' },
    { t: 'poly', pts: [0, 0, 5, 0, 5, 5], w: 0, closed: true, fill: true, ot: 'copper' },
    { t: 'circ', cx: 0, cy: 0, r: 1, fill: true, ot: 'pad' },
  ] });
  const runs = t.layers[1].runs;
  assert.deepEqual(runs.map(r => [r.tn > 0, r.cn]), [[false, 1], [true, 1]]);
  assert.ok(runs.every(r => !r.neg));
});

test('text and other Canvas2D-only items are handed back as extras', () => {
  const txt = { t: 'text', str: 'R1', ot: 'refdes' };
  const t = tess({ 1: [txt, { t: 'poly', pts: [0, 0, 1, 0], w: 1, ot: 'line' }] });
  assert.deepEqual(t.layers[1].extras, [txt]);
});

test('ODB++ rings without hole flags are split by nesting (donut)', () => {
  const sq = r => [-r, -r, r, -r, r, r, -r, r];
  const isl = GLR.islands([sq(5), sq(2)]);
  assert.equal(isl.length, 1);
  assert.equal(isl[0].holes.length, 1);
  assert.equal(GLR.islands([sq(5), sq(3), sq(1)]).length, 2, 'a ring inside a hole is a new island');
});

test('ODB++ layers: surfaces use hole flags, lines keep square end caps, negatives start a run', () => {
  const sq = r => [-r, -r, r, -r, r, r, -r, r];
  const t = tess({}, { odb: { 1: { ops: [
    { rings: [sq(5), sq(2)], holes: [false, true] },
    { pts: [0, 0, 10, 0, 20, 0], w: 1, cap: 'square' },
    { pts: [0, 0, 1, 0], w: 1, cap: 'round', neg: true },
  ] } } });
  const O = t.odb[1];
  assert.equal(O.hasNeg, true);
  assert.deepEqual(O.runs.map(r => r.neg), [false, true]);
  const r = O.runs[0];
  assert.ok(Math.abs(triArea(t, r) - 84) < 1e-9);
  assert.deepEqual(caps(t, r).map(c => [c[6], c[7]]), [[GLR.CAP_SQ_A, T.odb], [GLR.CAP_SQ_B, T.odb]]);
});

test('ODB++ standard round pads are one disc capsule, not an earcut ring', () => {
  const ring = []; for (let i = 0; i < 48; i++) { const a = i / 48 * 2 * Math.PI; ring.push(5 + 0.127 * Math.cos(a), 6 + 0.127 * Math.sin(a)); }
  const t = tess({}, { odb: { 1: { ops: [
    { rec: 'P', sym: 'r10', size: 0.254, x: 5, y: 6, rings: [ring], neg: false },
    { rec: 'P', sym: 'custom', size: 1, x: 0, y: 0, rings: [ring.map(v => v / 10)], neg: false },
  ] } } });
  const r = t.odb[1].runs[0];
  assert.equal(r.cn, 1, 'one capsule for the round pad');
  assert.deepEqual(caps(t, r), [[5, 6, 5, 6, Math.fround(0.127), 0, GLR.NO_MIN, T.odb]]);
  assert.ok(t.odb[1].runs[1] && t.odb[1].runs[1].tn > 0, 'the custom-symbol pad is still triangulated from its ring');
});

test('colour tables follow TYPES order; missing colours stay transparent (hidden)', () => {
  const a = GLR.colorTable(t => (t === 'trace' ? [1, 0, 0, 1] : null));
  assert.equal(a.length, GLR.TYPES.length * 4);
  assert.deepEqual(Array.from(a.subarray(T.trace * 4, T.trace * 4 + 4)), [1, 0, 0, 1]);
  assert.deepEqual(Array.from(a.subarray(T.pad * 4, T.pad * 4 + 4)), [0, 0, 0, 0]);
});

test('alternating strokes and fills keep ordered runs; merged joins them except across polarity changes', () => {
  const fill = (x, neg) => ({ t: 'poly', pts: [x, 0, x + 1, 0, x + 1, 1], w: 0, closed: true, fill: true, neg, ot: 'pad' });
  const line = (x, neg) => ({ t: 'poly', pts: [x, 0, x, 5], w: 0.2, neg, ot: 'trace' });
  const t = tess({ 1: [line(0), fill(1), line(2), fill(3), line(4)], 2: [line(0), fill(1), line(2, true), fill(3, true), line(4)], 3: [line(9)] });
  const L = t.layers[1];
  assert.equal(L.runs.length, 3);
  assert.deepEqual(L.merged, [{ neg: false, c0: L.runs[0].c0, cn: 3, t0: L.runs[0].t0, tn: 6 }]);
  assert.deepEqual(caps(t, L.merged[0]), L.runs.flatMap(r => caps(t, r)));
  const P = t.layers[2];
  assert.deepEqual(P.merged.map(r => [r.neg, r.cn, r.tn]), [[false, 1, 3], [true, 1, 3], [false, 1, 0]]);
  assert.equal(t.layers[3].merged[0].c0, P.merged[2].c0 + P.merged[2].cn); // layers stay contiguous and separate
});

test('large fill polygons are triangulated by the scanline path, holes included', () => {
  // 100 x 100 square with 260 segments per side (more than SCAN_FILL_COORDS
  // coordinates) and a 10 x 10 hole: the scanline path must keep exact area.
  const sub = (x0, y0, x1, y1, n, out) => {
    for (let i = 0; i < n; i++) { const t = i / n; out.push(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t); }
  };
  const outer = [];
  sub(0, 0, 100, 0, 260, outer); sub(100, 0, 100, 100, 260, outer); sub(100, 100, 0, 100, 260, outer); sub(0, 100, 0, 0, 260, outer);
  const hole = [];
  sub(40, 40, 60, 40, 60, hole); sub(60, 40, 60, 60, 60, hole); sub(60, 60, 40, 60, 60, hole); sub(40, 60, 40, 40, 60, hole);
  const t = tess({ 1: [{ t: 'poly', pts: outer, holes: [hole], w: 0, closed: true, fill: true, ot: 'copper' }] });
  const [r] = t.layers[1].runs;
  assert.ok(r.tn > 0);
  assert.ok(Math.abs(triArea(t, r) - (10000 - 400)) < 1e-6);
  assert.ok(t.tris.every(Number.isFinite));
});

test('large concave fill polygons keep their shape in the scanline path', () => {
  // An L-shape with 256 subdivisions per edge: area = 10*10 - 8*8 = 36.
  const sub = (x0, y0, x1, y1, n, out) => {
    for (let i = 0; i < n; i++) { const t = i / n; out.push(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t); }
  };
  const pts = [];
  const ring = [[0, 0], [10, 0], [10, 2], [2, 2], [2, 10], [0, 10]];
  for (let i = 0; i < ring.length; i++) { const a = ring[i], b = ring[(i + 1) % ring.length]; sub(a[0], a[1], b[0], b[1], 128, pts); }
  const t = tess({ 1: [{ t: 'poly', pts, w: 0, closed: true, fill: true, ot: 'copper' }] });
  const [r] = t.layers[1].runs;
  assert.ok(r.tn > 0);
  assert.ok(Math.abs(triArea(t, r) - 36) < 1e-6);
});
