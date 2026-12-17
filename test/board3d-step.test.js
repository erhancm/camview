'use strict';
// STEP export: arc recovery, hole placement, and the solid OpenCascade builds.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs');
const S = require('../www/board3d-step.js');

// a ring sampled like the Gerber parser samples arcs (5 degree steps, points on the circle)
function roundedRect(x0, y0, x1, y1, r, step = Math.PI / 36) {
  const p = [];
  const corner = (cx, cy, a0) => { for (let a = 0; a <= Math.PI / 2 + 1e-9; a += step) p.push(cx + r * Math.cos(a0 + a), cy + r * Math.sin(a0 + a)); };
  corner(x1 - r, y0 + r, -Math.PI / 2); corner(x1 - r, y1 - r, 0); corner(x0 + r, y1 - r, Math.PI / 2); corner(x0 + r, y0 + r, Math.PI);
  return p; // counter-clockwise
}
const circle = (cx, cy, r, n = 64) => { const p = []; for (let i = 0; i < n; i++) p.push(cx + r * Math.cos(i / n * 2 * Math.PI), cy + r * Math.sin(i / n * 2 * Math.PI)); return p; };
const kinds = segs => segs.map(s => s[0]).join('');

test('fitArcs: rounded corners come back as four arcs between four lines', () => {
  const segs = S.fitArcs(roundedRect(0, 0, 100, 80, 3), 0.002);
  assert.strictEqual(segs.filter(s => s[0] === 'A').length, 4);
  assert.strictEqual(segs.filter(s => s[0] === 'L').length, 4);
  // each arc's middle point is on its corner's circle
  for (const s of segs.filter(s => s[0] === 'A')) {
    const c = S.circle3(s[1], s[2], s[3], s[4], s[5], s[6]);
    assert.ok(Math.abs(c.r - 3) < 1e-6, 'radius ' + c.r);
  }
  // the segments join end to end
  for (let i = 0; i < segs.length; i++) {
    const a = segs[i], b = segs[(i + 1) % segs.length], n = a.length;
    assert.ok(Math.hypot(a[n - 2] - b[1], a[n - 1] - b[2]) < 1e-9);
  }
});

test('fitArcs: a sampled circle is one circle, an octagon stays eight lines', () => {
  const c = S.fitArcs(circle(5, 6, 2), 0.002);
  assert.strictEqual(kinds(c), 'C');
  assert.ok(Math.abs(c[0][1] - 5) < 1e-6 && Math.abs(c[0][2] - 6) < 1e-6 && Math.abs(c[0][3] - 2) < 1e-6 && c[0][4] === true);
  assert.strictEqual(kinds(S.fitArcs(circle(0, 0, 10, 8), 0.002)), 'LLLLLLLL');
  assert.strictEqual(kinds(S.fitArcs([0, 0, 10, 0, 10, 10, 0, 10], 0.002)), 'LLLL');
});

test('fitArcs: a ring starting mid-arc still finds the whole arc', () => {
  const r = roundedRect(0, 0, 50, 40, 5);
  const rot = r.slice(6).concat(r.slice(0, 6)); // start three points into the first corner
  assert.strictEqual(S.fitArcs(rot, 0.002).filter(s => s[0] === 'A').length, 4);
});

test('fitArcs: corners of a polyline with rounded coordinates (Eagle, 2.54 µm) are still arcs', () => {
  const q = 0.00254, r = roundedRect(0, 0, 60, 40, 2, 7 * Math.PI / 180).map(v => Math.round(v / q) * q);
  const segs = S.fitArcs(r, 0.005);
  assert.strictEqual(segs.filter(s => s[0] === 'A').length, 4, segs.map(s => s[0]).join(''));
});

test('placeHoles: holes clear of everything go in the face, the rest are cut', () => {
  const regions = [{ outer: [0, 0, 50, 0, 50, 40, 0, 40], holes: [[20, 20, 20, 30, 30, 30, 30, 20]] }];
  const caps = [
    { x1: 5, y1: 5, x2: 5, y2: 5, r: 0.5 },     // 0 clear
    { x1: 49.8, y1: 10, x2: 49.8, y2: 10, r: 0.5 }, // 1 crosses the edge
    { x1: 10, y1: 10, x2: 10, y2: 10, r: 0.5 }, // 2 overlaps 3
    { x1: 10.8, y1: 10, x2: 10.8, y2: 10, r: 0.5 }, // 3
    { x1: 25, y1: 25, x2: 25, y2: 25, r: 0.5 }, // 4 in the cutout: nothing to cut
    { x1: 40, y1: 5, x2: 40, y2: 15, r: 0.6 },  // 5 a clear slot
  ];
  const p = S.placeHoles(regions, caps, 1e-3);
  assert.deepStrictEqual(p.inFace[0].sort(), [0, 5]);
  assert.deepStrictEqual(p.cut.sort(), [1, 2, 3]);
});

// ---------------------------------------------------------------- OpenCascade
let oc = null;
async function occt() {
  if (!oc) oc = await (await import(path.join(__dirname, '../www/vendor/opencascade/replicad_single.js'))).default();
  return oc;
}
const volume = s => { const p = new oc.GProp_GProps(); oc.BRepGProp.VolumeProperties(s, p, false, false, false); return p.Mass(); };

test('buildStep: a rounded board with holes, a slot over the edge, plating and a V-score', { timeout: 120000 }, async () => {
  await occt();
  const T = 1.6, pl = 0.025;
  const holes = [
    { x1: 10, y1: 10, x2: 10, y2: 10, r: 0.5, plated: true },
    { x1: 20, y1: 10, x2: 26, y2: 10, r: 0.4, plated: false },
    { x1: 100, y1: 40, x2: 100, y2: 40, r: 1, plated: false }, // half off the right edge
  ];
  const plan = S.stepPlan({ name: 'test', thickness: T, plating: pl, regions: [{ outer: roundedRect(0, 0, 100, 80, 3), holes: [circle(50, 40, 5)] }], holes,
    grooves: [{ axis: 'x', at: 70, from: 0, to: 80 }], vcut: { angle: 30, web: 0.4 }, colors: { board: '#0d5a26', plating: '#f0c46e' } });
  assert.strictEqual(kinds(plan.bodies[0].inner[0]), 'C');
  assert.strictEqual(plan.bodies[0].holes.length, 2);
  assert.strictEqual(plan.cuts.length, 1);
  assert.strictEqual(plan.barrels.length, 1);
  let solids = null;
  const steps = [];
  const bytes = S.buildStep(oc, plan, (p, m) => steps.push(m), s => { solids = s; });
  assert.ok(steps.length >= 4);
  assert.ok(new oc.BRepCheck_Analyzer(solids.body, true, false).IsValid(), 'the board solid is valid');
  // volume: the rounded outline, less the cutout, the holes and the V-score
  const area = 100 * 80 - (4 - Math.PI) * 9;
  const gone = Math.PI * 25 + Math.PI * (0.5 + pl) ** 2 + (Math.PI * 0.16 + 6 * 0.8) + Math.PI / 2;
  const depth = (T - 0.4) / 2, groove = 2 * depth * depth * Math.tan(15 * Math.PI / 180) * 80;
  const want = (area - gone) * T - groove;
  const got = volume(solids.body);
  assert.ok(Math.abs(got - want) / want < 2e-3, `volume ${got} vs ${want}`);
  const plate = Math.PI * ((0.5 + pl) ** 2 - 0.25) * T;
  assert.ok(Math.abs(volume(solids.plating) - plate) / plate < 1e-3, 'plating volume');
  const text = Buffer.from(bytes).toString('latin1');
  assert.match(text, /^ISO-10303-21;/);
  assert.match(text, /AUTOMOTIVE_DESIGN/); // AP214
  assert.match(text, /CYLINDRICAL_SURFACE/);
  assert.match(text, /'test'/);
  assert.strictEqual((text.match(/STYLED_ITEM\('color'/g) || []).length, 2); // board and plating, one part
  // read back: the file holds two solids with the same volume
  oc.FS.writeFile('/back.step', bytes);
  const rd = new oc.STEPControl_Reader();
  assert.strictEqual(rd.ReadFile('/back.step'), oc.IFSelect_ReturnStatus.IFSelect_RetDone);
  rd.TransferRoots(new oc.Message_ProgressRange());
  const back = rd.OneShape();
  assert.ok(Math.abs(volume(back) - (want + plate)) / want < 3e-3, 'read back volume ' + volume(back));
});

test('fitArcs: repeated points never give a zero-length line', () => {
  const r = [0, 0, 10, 0, 10, 0, 10, 5, 0, 5, 0, 0];
  const segs = S.fitArcs(r, 0.005);
  assert.strictEqual(segs.length, 4);
  for (const g of segs) assert.ok(Math.hypot(g[3] - g[1], g[4] - g[2]) > 0, JSON.stringify(g));
});

test('buildStep: a router path and a row of touching holes are cut whole', { timeout: 120000 }, async () => {
  const oc = await occt();
  const ring = [0, 0, 100, 0, 100, 80, 0, 80];
  // an L-shaped route in from the bottom edge, and three holes that overlap each other on the left edge
  const pts = [20, -5, 20, 10, 40, 10, 40, -5], routes = [];
  for (let i = 0; i + 3 < pts.length; i += 2) routes.push({ x1: pts[i], y1: pts[i + 1], x2: pts[i + 2], y2: pts[i + 3], r: 1 });
  const holes = [30, 31.5, 33].map(y => ({ x1: 0, y1: y, x2: 0, y2: y, r: 1, plated: false }));
  const plan = S.stepPlan({ regions: [{ outer: ring, holes: [] }], holes, routes, thickness: 1.6, plating: 0, name: 't' });
  assert.strictEqual(plan.paths.length, 1);
  let vol = 0;
  S.buildStep(oc, plan, () => {}, ({ body }) => { vol = volume(body); });
  // route: legs 2 x 10 each, crossbar 20 x 2, less the two 1 x 1 squares they share, plus the
  // quarter disk outside each corner; holes: half of three circles, less where they overlap
  const capsIn = 20 + 20 + 40 - 2 + Math.PI / 2;
  const two = 2 * Math.acos(0.75) - 0.75 * Math.sqrt(1 - 0.75 * 0.75) * 2; // overlap of two r=1 circles 1.5 apart
  const holesIn = (3 * Math.PI - 2 * two) / 2;
  assert.ok(Math.abs(100 * 80 * 1.6 - vol - 1.6 * (capsIn + holesIn)) < 0.05, `${100 * 80 * 1.6 - vol} vs ${1.6 * (capsIn + holesIn)}`);
});

// ---------------------------------------------------------------- layers
const SL = require('../www/board3d-step-layers.js');
const area = polys => polys.reduce((a, q) => a + [q.outer, ...q.holes].reduce((b, r, i) => { let s = 0; for (let k = 0; k < r.length; k += 2) { const j = (k + 2) % r.length; s += r[k] * r[j + 1] - r[j] * r[k + 1]; } return b + (i ? -1 : 1) * Math.abs(s) / 2; }, 0), 0);

test('layers: copper is painted in order, clipped to the board and drilled', () => {
  const board = { regions: [{ outer: [0, 0, 20, 0, 20, 10, 0, 10], holes: [] }], caps: [{ x1: 5, y1: 5, x2: 5, y2: 5, r: 0.3 }] };
  const prims = [
    { f: [[2, 2, 8, 2, 8, 8, 2, 8]], w: 0 },            // 36 mm² pad
    { c: [5, 5, 1], neg: true },                         // a clear disc in it, r 1
    { c: [5, 5, 0.5] },                                  // a positive disc back in the clear one
    { s: [15, -5, 15, 15], w: 1, cap: 'butt' },          // a line off both edges: 10 mm² on the board
    { s: [12, 5, 12, 5], w: 2, cap: 'square' },          // a square flash, 4 mm²
  ];
  const polys = SL.merge({ kind: 'copper', prims }, board);
  const want = 36 - Math.PI + Math.PI * (0.25 - 0.09) + 10 + 4;
  assert.ok(Math.abs(area(polys) - want) < 0.02, `${area(polys)} vs ${want}`);
});

test('layers: soldermask is the board less its openings; silk is cut at them', () => {
  const board = { regions: [{ outer: [0, 0, 20, 0, 20, 10, 0, 10], holes: [[14, 4, 14, 6, 16, 6, 16, 4]] }], caps: [] };
  const open = [{ c: [5, 5, 1] }];
  const mask = SL.merge({ kind: 'mask', prims: open }, board);
  assert.ok(Math.abs(area(mask) - (200 - 4 - Math.PI)) < 0.02, 'mask ' + area(mask));
  const silk = SL.merge({ kind: 'silk', prims: [{ s: [0, 5, 10, 5], w: 0.2, cap: 'butt' }], open }, board);
  assert.ok(Math.abs(area(silk) - 0.2 * 8) < 2e-3, 'silk ' + area(silk));
});

test('buildStep: copper, mask and silk layers come out as named solids at their heights', { timeout: 120000 }, async () => {
  await occt();
  const T = 1.6, cu = 0.035;
  const regions = [{ outer: [0, 0, 30, 0, 30, 20, 0, 20], holes: [] }];
  const holes = [{ x1: 10, y1: 10, x2: 10, y2: 10, r: 0.4, plated: true }];
  const layers = [
    { name: 'top copper', kind: 'copper', z0: T - cu, t: cu, color: '#f0c46e', prims: [{ c: [10, 10, 1] }, { s: [10, 10, 25, 10], w: 0.3 }] },
    { name: 'top soldermask', kind: 'mask', z0: T, t: 0.02, color: '#0d5a26', prims: [{ c: [10, 10, 1.1] }] },
    { name: 'top silkscreen', kind: 'silk', z0: T + 0.02, t: 0.012, color: '#ffffff', prims: [{ s: [2, 2, 28, 2], w: 0.15 }], open: [{ c: [10, 10, 1.1] }] },
  ];
  const plan = S.stepPlan({ name: 'lay', thickness: T, plating: 0, bodyZ: [0, T - cu], regions, holes, layers });
  for (const l of plan.layers) l.polys = SL.merge(l, plan.mergeBoard);
  let got = null;
  const bytes = S.buildStep(oc, plan, () => {}, s => { got = s; });
  assert.deepStrictEqual(got.layers.map(l => l.name), ['top copper', 'top soldermask', 'top silkscreen']);
  assert.strictEqual(got.skipped, 0);
  // the pad, the line beyond it and its far round end, less the drill
  const cuArea = Math.PI + 0.3 * 15 - (0.15 * Math.sqrt(1 - 0.0225) + Math.asin(0.15)) + Math.PI * 0.0225 / 2 - Math.PI * 0.16;
  const v = volume(got.layers[0].shape);
  assert.ok(Math.abs(v / cu - cuArea) < 0.02, `copper area ${v / cu} vs ${cuArea}`);
  assert.ok(Math.abs(volume(got.body) - (600 - Math.PI * 0.16) * (T - cu)) < 0.05, 'body ' + volume(got.body));
  const box = s => { const b = new oc.Bnd_Box(); oc.BRepBndLib.Add(s, b, false); return [b.CornerMin().Z(), b.CornerMax().Z()]; };
  const [z0, z1] = box(got.layers[2].shape);
  assert.ok(Math.abs(z0 - (T + 0.02)) < 1e-4 && Math.abs(z1 - (T + 0.032)) < 1e-4, `silk z ${z0}..${z1}`);
  // default: one part in the CAD tree, its solids coloured
  const text = Buffer.from(bytes).toString('latin1');
  assert.strictEqual(plan.parts, 'one');
  assert.deepStrictEqual(text.match(/PRODUCT\('[^']*'/g), ["PRODUCT('lay'"]);
  assert.strictEqual((text.match(/MANIFOLD_SOLID_BREP/g) || []).length, 4);
  assert.strictEqual((text.match(/STYLED_ITEM\('color'/g) || []).length, 4); // every solid has its colour
  // board = mask green, copper, silk (white is written as a predefined colour)
  assert.strictEqual(new Set(text.match(/COLOUR_RGB\([^)]*\)|DRAUGHTING_PRE_DEFINED_COLOUR\('\w+'\)/g)).size, 3);
  // the option: a named part per layer
  plan.parts = 'layers';
  const text2 = Buffer.from(S.buildStep(oc, plan, () => {})).toString('latin1');
  assert.match(text2, /'lay top copper'/);
  assert.match(text2, /'lay top soldermask'/);
  assert.match(text2, /'lay top silkscreen'/);
});

test('simplifyLines: a staircase of tiny lines thins to its corners, arcs stay', () => {
  const { simplifyLines } = require('../www/board3d-step.js');
  const segs = [];
  for (let i = 0; i < 10; i++) segs.push(['L', i, 0.0005 * (i % 2), i + 1, 0.0005 * ((i + 1) % 2)]);
  segs.push(['A', 10, 0, 12.5, 2.5, 10, 5]);
  for (let i = 0; i < 4; i++) segs.push(['L', 10 - 2.5 * i, 5, 7.5 - 2.5 * i, 5]);
  const out = simplifyLines(segs, 0.002);
  assert.deepEqual(out.map(s => s[0]), ['L', 'A', 'L']);
  assert.deepEqual(out[0].slice(1), [0, 0, 10, 0]);
  assert.deepEqual(out[2].slice(1), [10, 5, 0, 5]);
});

test('layers: copper clipped to the mask openings keeps only exposed copper', () => {
  const board = { regions: [{ outer: [0, 0, 20, 0, 20, 10, 0, 10], holes: [] }], caps: [] };
  // a trace across the whole board and a pad; the coat opens only a 2 mm disc over the pad
  const open = [{ c: [5, 5, 1] }];
  const copper = { kind: 'copper', prims: [{ s: [0, 5, 20, 5], w: 0.5 }, { c: [5, 5, 1] }] };
  const clip = SL.paint(open);
  const polys = SL.merge(copper, board, clip);
  assert.ok(Math.abs(area(polys) - Math.PI) < 0.02, 'exposed copper ' + area(polys));
  assert.strictEqual(area(SL.merge(copper, board, [])), 0, 'a closed coat hides all copper');
  assert.ok(area(SL.merge(copper, board)) > 10, 'unclipped copper keeps the trace');
});

test('layers: a huge aperture from a malformed Gerber is refused instead of hanging the export', () => {
  const G = require('../www/gerber.js');
  const text = fs.readFileSync(path.join(__dirname, 'fixtures/malformed-huge-aperture.gtl'), 'utf8');
  const p = G.parseGerber(text, 'malformed-huge-aperture.gtl');
  assert.strictEqual(p.items.length, 1);
  assert.ok(p.items[0].r > 1e11, 'the parser keeps the finite giant pad: ' + p.items[0].r);
  // the primitive board3d-raster.js vectorLayer() would build for that pad
  const prims = p.items.map(it => ({ c: [it.cx, it.cy, it.r] }));
  const board = { regions: [{ outer: [-50, -50, 50, -50, 50, 50, -50, 50], holes: [] }], caps: [] };
  const t0 = Date.now();
  assert.throws(() => SL.merge({ kind: 'copper', prims }, board), /finite geometry inside/);
  assert.ok(Date.now() - t0 < 1000, 'refused immediately, not after sampling billions of chord points');
});

test('layers: a huge in-range circle is sampled with at most 4096 points', () => {
  const board = { regions: [{ outer: [-2e6, -2e6, 2e6, -2e6, 2e6, 2e6, -2e6, 2e6], holes: [] }], caps: [] };
  const t0 = Date.now();
  const polys = SL.merge({ kind: 'copper', prims: [{ c: [0, 0, 1e6] }] }, board);
  assert.ok(Date.now() - t0 < 2000, 'bounded sample time');
  assert.strictEqual(polys.length, 1);
  assert.ok(polys[0].outer.length / 2 <= 4096, 'points ' + polys[0].outer.length / 2);
  const want = Math.PI * 1e12;
  assert.ok(Math.abs(area(polys) - want) / want < 1e-4, 'area ' + area(polys));
});

test('layers: non-finite geometry throws a readable error instead of reaching Clipper', () => {
  const board = { regions: [{ outer: [0, 0, 20, 0, 20, 10, 0, 10], holes: [] }], caps: [] };
  for (const prims of [[{ s: [0, 0, NaN, 1], w: 0.1 }], [{ c: [0, 0, Infinity] }], [{ c: [0, 0, 1] }, { s: [0, 0, 1, Infinity], w: 0.2 }]])
    assert.throws(() => SL.merge({ kind: 'copper', prims }, board), /finite geometry inside/);
});

test('copper features: pads, vias, traces and pours are told apart', () => {
  const B = require('../www/board3d-data.js');
  assert.strictEqual(B.copperKind({ cls: 'pad' }), 'pad');
  assert.strictEqual(B.copperKind({ cls: 'via' }), 'via');
  assert.strictEqual(B.copperKind({ cls: 'trace' }), 'trace');
  assert.strictEqual(B.copperKind({ cls: 'copper' }), 'pour');
  assert.strictEqual(B.copperKind({ cls: 'pourout' }), 'pour');
  assert.strictEqual(B.copperOpKind({ rec: 'P', attrs: {} }), 'pad');
  assert.strictEqual(B.copperOpKind({ rec: 'P', attrs: { '.pad_usage': '1' } }), 'via');
  assert.strictEqual(B.copperOpKind({ rec: 'S' }), 'pour');
  assert.strictEqual(B.copperOpKind({ rec: 'L' }), 'trace');
});

test('stepPlan: a net filter keeps only the plated barrels in those nets', () => {
  const holes = [
    { x1: 5, y1: 5, x2: 5, y2: 5, r: 0.4, plated: true },
    { x1: 15, y1: 5, x2: 15, y2: 5, r: 0.4, plated: true },
    { x1: 25, y1: 5, x2: 25, y2: 5, r: 0.4, plated: false },
  ];
  const base = { thickness: 1.6, plating: 0.025, regions: [{ outer: [0, 0, 40, 0, 40, 20, 0, 20], holes: [] }], holes };
  const all = S.stepPlan(base);
  assert.strictEqual(all.barrels.length, 2);
  const only = S.stepPlan(Object.assign({}, base, { netFilter: new Set(['GND']), holeNets: ['GND', 'VCC', null] }));
  assert.strictEqual(only.barrels.length, 1);
  assert.strictEqual(only.barrels[0].x1, 5);
  const none = S.stepPlan(Object.assign({}, base, { netFilter: new Set(['NOPE']), holeNets: ['GND', 'VCC', null] }));
  assert.strictEqual(none.barrels.length, 0);
  // the board body keeps every drill hole: only the barrels follow the nets
  assert.strictEqual(all.bodies[0].holes.length, 3);
  assert.strictEqual(none.bodies[0].holes.length, 3);
});

test('buildStep: split output writes the board and each layer as its own STEP file', { timeout: 120000 }, async () => {
  const oc = await occt();
  const T = 1.6, cu = 0.035, pl = 0.025;
  const regions = [{ outer: [0, 0, 30, 0, 30, 20, 0, 20], holes: [] }];
  const holes = [{ x1: 10, y1: 10, x2: 10, y2: 10, r: 0.4, plated: true }];
  const layers = [
    { name: 'top copper', kind: 'copper', z0: T - cu, t: cu, color: '#f0c46e', prims: [{ s: [4, 4, 26, 4], w: 0.2 }] },
    { name: 'top silkscreen', kind: 'silk', z0: T + 0.02, t: 0.012, color: '#ffffff', prims: [{ s: [2, 2, 28, 2], w: 0.15 }] },
  ];
  const plan = S.stepPlan({ name: 'my board', thickness: T, plating: pl, bodyZ: [0, T - cu], regions, holes, layers, split: true, colors: { board: '#0d5a26', plating: '#f0c46e' } });
  for (const l of plan.layers) l.polys = SL.merge(l, plan.mergeBoard);
  const files = S.buildStep(oc, plan, () => {});
  assert.ok(Array.isArray(files), 'split returns one entry per file');
  assert.deepStrictEqual(files.map(f => f.name), ['my_board.step', 'my_board_top_copper.step', 'my_board_top_silkscreen.step']);
  // each file is a STEP AP214 part that reads back as a valid solid of the right volume
  const vBoard = (600 - Math.PI * (0.4 + pl) ** 2) * (T - cu) + Math.PI * ((0.4 + pl) ** 2 - 0.4 ** 2) * T;
  const vCu = (22 * 0.2 + Math.PI * 0.1 ** 2) * cu;
  const vSilk = (26 * 0.15 + Math.PI * 0.075 ** 2) * 0.012;
  const want = { 'my_board.step': vBoard, 'my_board_top_copper.step': vCu, 'my_board_top_silkscreen.step': vSilk };
  for (const f of files) {
    const text = Buffer.from(f.bytes).toString('latin1');
    assert.match(text, /^ISO-10303-21;/);
    assert.match(text, /AUTOMOTIVE_DESIGN/);
    oc.FS.writeFile('/back.step', f.bytes);
    const rd = new oc.STEPControl_Reader();
    assert.strictEqual(rd.ReadFile('/back.step'), oc.IFSelect_ReturnStatus.IFSelect_RetDone, f.name);
    rd.TransferRoots(new oc.Message_ProgressRange());
    const shape = rd.OneShape();
    assert.ok(new oc.BRepCheck_Analyzer(shape, true, false).IsValid(), f.name + ' is a valid solid');
    const got = volume(shape);
    assert.ok(Math.abs(got - want[f.name]) / want[f.name] < 1e-3, `${f.name}: ${got} vs ${want[f.name]}`);
  }
  // the layer file is a part of its own, named as the layer; the board file holds body + plating
  const cuText = Buffer.from(files[1].bytes).toString('latin1'), brdText = Buffer.from(files[0].bytes).toString('latin1');
  assert.match(cuText, /'my board top copper'/);
  assert.strictEqual((cuText.match(/MANIFOLD_SOLID_BREP/g) || []).length, 1);
  assert.strictEqual((brdText.match(/MANIFOLD_SOLID_BREP/g) || []).length, 2);
  assert.strictEqual((brdText.match(/STYLED_ITEM\('color'/g) || []).length, 2); // board body and plating keep their colours
  // and the single-file path is unchanged by the option
  delete plan.split;
  const single = S.buildStep(oc, plan, () => {});
  assert.ok(single instanceof Uint8Array);
  assert.strictEqual((Buffer.from(single).toString('latin1').match(/MANIFOLD_SOLID_BREP/g) || []).length, 4);
});

test('stepPlan: clip is normalised to a finite rectangle, otherwise null', () => {
  const base = { thickness: 1.6, regions: [{ outer: [0, 0, 20, 0, 20, 10, 0, 10], holes: [] }] };
  assert.strictEqual(S.stepPlan(base).clip, null);
  assert.deepStrictEqual(S.stepPlan({ ...base, clip: { x0: 12, y0: 8, x1: 2, y1: 1 } }).clip, { x0: 2, x1: 12, y0: 1, y1: 8 });
  assert.strictEqual(S.stepPlan({ ...base, clip: { x0: 5, y0: 1, x1: 5, y1: 9 } }).clip, null);
  assert.strictEqual(S.stepPlan({ ...base, clip: { x0: NaN, y0: 1, x1: 9, y1: 8 } }).clip, null);
});

test('buildStep: clip cuts body, plating and holes to the rectangle in design coordinates', { timeout: 120000 }, async () => {
  const oc = await occt();
  const T = 1.6, pl = 0.025, r = 0.4;
  const base = {
    name: 'clip', thickness: T, plating: pl,
    regions: [{ outer: [0, 0, 40, 0, 40, 20, 0, 20], holes: [] }],
    holes: [{ x1: 20, y1: 10, x2: 20, y2: 10, r, plated: true }],
    colors: { board: '#0d5a26', plating: '#f0c46e' },
  };
  // a section inside the board, round the hole: the left 10 mm are gone
  let got = null;
  const bytes = S.buildStep(oc, S.stepPlan({ ...base, clip: { x0: 10, y0: 0, x1: 40, y1: 20 } }), () => {}, s => { got = s; });
  const wantBody = (30 * 20 - Math.PI * (r + pl) ** 2) * T;
  const wantPl = Math.PI * ((r + pl) ** 2 - r ** 2) * T;
  assert.ok(Math.abs(volume(got.body) - wantBody) / wantBody < 2e-3, `body ${volume(got.body)} vs ${wantBody}`);
  assert.ok(Math.abs(volume(got.plating) - wantPl) / wantPl < 2e-3, `plating ${volume(got.plating)} vs ${wantPl}`);
  // read the file back: valid solid, same volume, and the bounding box starts at x = 10
  oc.FS.writeFile('/clip.step', bytes);
  const rd = new oc.STEPControl_Reader();
  assert.strictEqual(rd.ReadFile('/clip.step'), oc.IFSelect_ReturnStatus.IFSelect_RetDone);
  rd.TransferRoots(new oc.Message_ProgressRange());
  const shape = rd.OneShape();
  assert.ok(new oc.BRepCheck_Analyzer(shape, true, false).IsValid(), 'clipped STEP is valid');
  const wantTotal = (30 * 20 - Math.PI * r ** 2) * T;
  assert.ok(Math.abs(volume(shape) - wantTotal) / wantTotal < 2e-3, `total ${volume(shape)} vs ${wantTotal}`);
  const bb = new oc.Bnd_Box();
  oc.BRepBndLib.Add(shape, bb, false);
  const lo = bb.CornerMin(), hi = bb.CornerMax();
  assert.ok(Math.abs(lo.X() - 10) < 1e-2, `min x ${lo.X()}`);
  assert.ok(Math.abs(hi.X() - 40) < 1e-2, `max x ${hi.X()}`);
  assert.ok(Math.abs(lo.Y()) < 1e-2 && Math.abs(hi.Y() - 20) < 1e-2, `y ${lo.Y()}..${hi.Y()}`);
  // a section away from the hole: no hole and no plating remain
  let got2 = null;
  S.buildStep(oc, S.stepPlan({ ...base, clip: { x0: 0, y0: 0, x1: 5, y1: 20 } }), () => {}, s => { got2 = s; });
  assert.ok(Math.abs(volume(got2.body) - 5 * 20 * T) < 1e-3, `body2 ${volume(got2.body)}`);
  assert.ok(Math.abs(volume(got2.plating)) < 1e-6, `plating2 ${volume(got2.plating)}`);
});
