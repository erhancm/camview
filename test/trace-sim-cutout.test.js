'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../www/trace-sim-cutout.js');
const SIM = require('../www/trace-sim.js');

function near(actual, expected, tol = 1e-9, msg) {
  assert.ok(Math.abs(actual - expected) <= tol, (msg || '') + ` expected ${expected}, got ${actual}`);
}
function assertRect(actual, expected, tol = 1e-7) {
  assert.ok(Array.isArray(actual), 'rect is an array');
  assert.equal(actual.length, 4);
  for (let i = 0; i < 4; i++) near(actual[i], expected[i], tol, 'rect[' + i + ']');
}
function assertPts(actual, expected, tol = 1e-7) {
  assert.equal(actual.length, expected.length, 'point count');
  for (let i = 0; i < expected.length; i++) near(actual[i], expected[i], tol, 'pt[' + i + ']');
}

function geomBB(it) {
  if (it.t === 'circ') {
    const r = it.r + (it.fill ? 0 : (it.w || 0) / 2);
    return [it.cx - r, it.cy - r, it.cx + r, it.cy + r];
  }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i + 1 < it.pts.length; i += 2) {
    x0 = Math.min(x0, it.pts[i]); x1 = Math.max(x1, it.pts[i]);
    y0 = Math.min(y0, it.pts[i + 1]); y1 = Math.max(y1, it.pts[i + 1]);
  }
  const h = (it.w || 0) / 2;
  return [x0 - h, y0 - h, x1 + h, y1 + h];
}
function union(bbs) {
  let b = null;
  for (const q of bbs) {
    if (!q) continue;
    if (!b) b = q.slice();
    else {
      b[0] = Math.min(b[0], q[0]); b[1] = Math.min(b[1], q[1]);
      b[2] = Math.max(b[2], q[2]); b[3] = Math.max(b[3], q[3]);
    }
  }
  return b;
}

// Synthetic 4-layer board (mm): wide ground pour on L2, a routed SIG trace on
// L1 with pads and a via, crossing strokes, a via drill, a far trace/pad and
// two components.
function synthModel() {
  const layers = {};
  for (let k = 1; k <= 4; k++) layers[k] = { num: k, copper: true, name: 'L' + k, type: 'ROUTING', assoc: {} };
  layers.BOARD = { num: 'BOARD', pseudo: true };
  layers.DRILL = { num: 'DRILL', pseudo: true };

  const items = [];
  const add = it => { it.bb = geomBB(it); items.push(it); return it; };

  add({ t: 'poly', L: 2, pts: [0, 0, 60, 0, 60, 60, 0, 60], w: 0, fill: true, closed: true, net: 'GND', cls: 'copper' });
  add({ t: 'poly', L: 1, pts: [10, 30, 25, 30], w: 0.3, fill: false, closed: false, net: 'SIG', cls: 'trace' });
  add({ t: 'poly', L: 1, pts: [25, 30, 25, 22], w: 0.3, fill: false, closed: false, net: 'SIG', cls: 'trace' });
  const sigPad = add({ t: 'circ', L: 1, cx: 10, cy: 30, r: 1.2, w: 0, fill: true, net: 'SIG', cls: 'pad', part: 'U1' });
  add({ t: 'poly', L: 1, pts: [0, 27, 60, 27], w: 0.2, fill: false, closed: false, net: 'CROSS', cls: 'trace' });
  add({ t: 'poly', L: 1, pts: [5, 25, 15, 25, 15, 40, 22, 40, 22, 25, 30, 25], w: 0.2, fill: false, closed: false, net: 'VEE', cls: 'trace' });
  add({ t: 'poly', L: 1, pts: [45, 45, 58, 45], w: 0.3, fill: false, closed: false, net: 'FAR', cls: 'trace' });
  add({ t: 'circ', L: 1, cx: 27, cy: 30, r: 1.5, w: 0, fill: true, net: 'PADX', cls: 'pad' });
  add({ t: 'circ', L: 1, cx: 25, cy: 30, r: 0.4, w: 0, fill: true, net: 'SIG', cls: 'via' });
  add({ t: 'circ', L: 'DRILL', cx: 25, cy: 30, r: 0.2, w: 0, fill: true, drill: 0.4, plated: true });
  add({ t: 'circ', L: 'DRILL', cx: 50, cy: 50, r: 0.2, w: 0, fill: true, drill: 0.4, plated: true });
  add({ t: 'poly', L: 'DRILL', pts: [10, 10, 20, 10], w: 0.5, drill: 0.5, fill: false, closed: false, plated: true });
  const farPad = add({ t: 'circ', L: 1, cx: 55, cy: 10, r: 1, w: 0, fill: true, net: 'FAR', cls: 'pad', part: 'U2' });

  const nets = {};
  for (const it of items) {
    if (!it.net) continue;
    const n = nets[it.net] || (nets[it.net] = { name: it.net, pins: new Set(), bb: null });
    n.bb = union([n.bb, it.bb]);
  }
  nets.SIG.pins.add('U1.1');
  nets.GND.pins.add('U1.2');

  return {
    units: 1, unit: 'mm', maxLayer: 4, layers, items, nets,
    parts: {
      U1: { ref: 'U1', ptype: 'IC', x: 10, y: 30, ori: 0, items: [sigPad], bb: sigPad.bb.slice() },
      U2: { ref: 'U2', ptype: 'IC', x: 55, y: 10, ori: 0, items: [farPad], bb: farPad.bb.slice() },
    },
    bb: [0, 0, 60, 60], allBB: [0, 0, 60, 60],
  };
}

// Small inch model: units=2 means 1 model unit = 25.4 mm.
function inchModel() {
  const layers = {};
  for (let k = 1; k <= 4; k++) layers[k] = { num: k, copper: true, name: 'L' + k };
  const items = [
    { t: 'poly', L: 1, pts: [0.5, 0.5, 1.0, 0.5], w: 0.01, fill: false, closed: false, net: 'N', cls: 'trace', bb: [0.495, 0.495, 1.005, 0.505] },
    { t: 'poly', L: 1, pts: [0.5, 1.8, 1.0, 1.8], w: 0.01, fill: false, closed: false, net: 'F', cls: 'trace', bb: [0.495, 1.795, 1.005, 1.805] },
  ];
  return {
    units: 2, layers, items,
    nets: {
      N: { name: 'N', pins: new Set(), bb: [0.495, 0.495, 1.005, 0.505] },
      F: { name: 'F', pins: new Set(), bb: [0.495, 1.795, 1.005, 1.805] },
    },
    parts: {}, bb: [0, 0, 2, 2],
  };
}

test('expandRect converts mm margins, clips and returns model units', () => {
  const bb = [10, 20, 30, 40];
  assert.deepEqual(C.expandRect(bb, 2.5, 1), [7.5, 17.5, 32.5, 42.5]);
  assert.deepEqual(bb, [10, 20, 30, 40], 'input bbox is not mutated');
  // inches: 25.4 mm == 1 model unit
  assert.deepEqual(C.expandRect([1, 1, 2, 2], 25.4, 2), [0, 0, 3, 3]);
  // clipBb is in model units
  assert.deepEqual(C.expandRect([10, 20, 30, 40], 5, 1, [12, 25, 60, 60]), [12, 25, 35, 45]);
  assert.equal(C.expandRect([10, 20, 30, 40], 5, 1, [100, 100, 110, 110]), null);
  assert.throws(() => C.expandRect([0, 0, 1], 1, 1), TypeError);
});

test('modelBBox prefers model.bb and falls back to allBB / item bounds', () => {
  const m = synthModel();
  const b = C.modelBBox(m);
  assert.deepEqual(b, [0, 0, 60, 60]);
  b[0] = 99;
  assert.deepEqual(m.bb, [0, 0, 60, 60], 'returned bbox is a copy');

  assert.deepEqual(C.modelBBox({ allBB: [1, 2, 3, 4], items: [] }), [1, 2, 3, 4]);
  const items = [
    { t: 'poly', pts: [10, 10, 20, 10], w: 0.4, fill: false },
    { t: 'circ', cx: 30, cy: 20, r: 1, fill: true },
  ];
  assert.deepEqual(C.modelBBox({ items }), [9.8, 9.8, 31, 21]);
  assert.equal(C.modelBBox({ items: [] }), null);
});

test('targetBBox for a net uses TraceSim.collectPath and adds the margin', () => {
  const m = synthModel();
  const tb = C.targetBBox(m, { net: 'SIG' }, 2);
  assertRect(tb.rect, [7.85, 19.85, 27.15, 32.15]);
  assert.equal(tb.units, 1);
  assert.equal(tb.target, 'net');
  assert.ok(tb.paths && Array.isArray(tb.paths.segments));
  assert.equal(tb.paths.segments.length, 1);
  assert.ok(Math.abs(tb.paths.segments[0].widthMm - 0.3) < 1e-9);
  assert.ok(tb.warnings.length === 0);

  // opts.collectPath overrides the built-in lookup
  let calls = 0;
  const fake = (model, p) => {
    calls++;
    assert.equal(model, m);
    assert.deepEqual(p, { net: 'SIG' });
    return { segments: [{ widthMm: 1, parts: [[10, 20, 30, 20]] }], warnings: ['synthetic'] };
  };
  const tb2 = C.targetBBox(m, { net: 'SIG' }, 1, { collectPath: fake });
  assert.equal(calls, 1);
  // path bbox is [9.5,19.5,30.5,20.5] with the 1 mm stroke, + 1 mm margin
  assertRect(tb2.rect, [8.5, 18.5, 31.5, 21.5]);
  assert.deepEqual(tb2.warnings, ['synthetic']);
});

test('targetBBox falls back to item bounds when collectPath is missing or fails', () => {
  const m = synthModel();
  const broken = () => { throw new Error('no routed trace'); };
  const tb = C.targetBBox(m, { net: 'SIG' }, 0, { collectPath: broken });
  // fallback includes the traces, the SIG pad and the SIG via
  assertRect(tb.rect, [8.8, 21.85, 25.4, 31.2]);
  assert.equal(tb.paths, null);

  assert.throws(() => C.targetBBox(m, { net: 'NOPE' }, 2), /NOPE|no routed|no geometry/i);
  assert.throws(() => C.targetBBox(m, null, 2), TypeError);
  assert.throws(() => C.targetBBox(m, {}, 2), /net, item, path or rect/i);
});

test('targetBBox handles item, path and rect targets', () => {
  const m = synthModel();
  const trace = m.items.find(it => it.net === 'SIG' && it.t === 'poly');
  const tbItem = C.targetBBox(m, { item: trace }, 0);
  assert.equal(tbItem.target, 'item');
  assertRect(tbItem.rect, [9.85, 29.85, 25.15, 30.15]);

  // a pad is not a routed trace: collectPath fails, fallback item bbox works
  const pad = m.items.find(it => it.cls === 'pad' && it.part === 'U1');
  const tbPad = C.targetBBox(m, { item: pad }, 1);
  assert.equal(tbPad.target, 'item');
  assertRect(tbPad.rect, [7.8, 27.8, 12.2, 32.2]);

  const p = SIM.collectPath(m, { net: 'SIG' });
  const tbPath = C.targetBBox(m, { path: p }, 2);
  assert.equal(tbPath.target, 'path');
  assert.equal(tbPath.paths, p);
  assertRect(tbPath.rect, [7.85, 19.85, 27.15, 32.15]);

  const tbRect = C.targetBBox(m, { rect: [10, 20, 30, 40] }, 1.5);
  assert.equal(tbRect.target, 'rect');
  assertRect(tbRect.rect, [8.5, 18.5, 31.5, 41.5]);
  assert.equal(tbRect.paths, null);

  // clip to the model bbox, or an explicit clipBb in model units
  assertRect(C.targetBBox(m, { rect: [55, 55, 70, 70] }, 2, { clip: true }).rect, [53, 53, 60, 60]);
  assert.throws(() => C.targetBBox(m, { rect: [55, 55, 70, 70] }, 2, { clipBb: [0, 0, 50, 50] }), /empty after clipping/i);
});

test('cropModel trims pour and strokes, splits polylines, filters DRILL and updates nets/parts', () => {
  const m = synthModel();
  const before = {
    bb: m.bb.slice(),
    items: m.items.map(it => ({ pts: it.pts ? it.pts.slice() : null, bb: it.bb.slice(), net: it.net })),
    nets: Object.fromEntries(Object.entries(m.nets).map(([k, v]) => [k, { bb: v.bb ? v.bb.slice() : null, pins: [...v.pins] }])),
    layers: JSON.parse(JSON.stringify(m.layers)),
    parts: Object.fromEntries(Object.entries(m.parts).map(([k, p]) => [k, { n: p.items.length, bb: p.bb.slice(), ref: p.ref }])),
  };

  const res = C.isolateTarget(m, { net: 'SIG' }, 2);
  const R = res.model;
  const rectMm = [7.85, 19.85, 27.15, 32.15];
  assertRect(res.rect, rectMm);
  assert.notEqual(R, m);
  assert.deepEqual(Object.keys(R.layers), Object.keys(m.layers), 'all layer defs are kept');
  assert.notEqual(R.layers[1], m.layers[1]);
  assert.notEqual(R.layers[1].assoc, m.layers[1].assoc);

  // --- ground pour is clipped to the rect ---
  const pour = R.items.find(it => it.net === 'GND');
  assert.ok(pour, 'ground pour is kept');
  assert.equal(pour.fill, true);
  assert.equal(pour.closed, true);
  assert.equal(pour.L, 2);
  for (let i = 0; i < pour.pts.length; i += 2) {
    assert.ok(pour.pts[i] >= rectMm[0] - 1e-7 && pour.pts[i] <= rectMm[2] + 1e-7, 'pour x inside');
    assert.ok(pour.pts[i + 1] >= rectMm[1] - 1e-7 && pour.pts[i + 1] <= rectMm[3] + 1e-7, 'pour y inside');
  }
  assertRect(pour.bb, rectMm, 1e-7);

  // --- SIG traces and pads fully inside are untouched ---
  const sigTraces = R.items.filter(it => it.net === 'SIG' && it.t === 'poly');
  assert.equal(sigTraces.length, 2);
  assert.deepEqual(sigTraces[0].pts, [10, 30, 25, 30]);
  assert.deepEqual(sigTraces[1].pts, [25, 30, 25, 22]);
  const sigPad = R.items.find(it => it.part === 'U1');
  assert.ok(sigPad && sigPad.t === 'circ' && sigPad.cx === 10 && sigPad.cy === 30);
  const sigVia = R.items.find(it => it.cls === 'via');
  assert.ok(sigVia && sigVia.t === 'circ' && sigVia.net === 'SIG');

  // --- horizontal crossing stroke trimmed to the rect x range ---
  const cross = R.items.filter(it => it.net === 'CROSS');
  assert.equal(cross.length, 1);
  assertPts(cross[0].pts, [7.85, 27, 27.15, 27]);
  assert.equal(cross[0].w, 0.2);
  assert.equal(cross[0].closed, false);

  // --- polyline that leaves and re-enters is split into two pieces ---
  const vee = R.items.filter(it => it.net === 'VEE');
  assert.equal(vee.length, 2);
  assertPts(vee[0].pts, [7.85, 25, 15, 25, 15, 32.15]);
  assertPts(vee[1].pts, [22, 32.15, 22, 25, 27.15, 25]);

  // --- far items and out-of-rect drill hits are gone ---
  assert.equal(R.items.some(it => it.net === 'FAR'), false);
  assert.equal(R.items.filter(it => String(it.L) === 'DRILL').length, 1);
  const drill = R.items.find(it => String(it.L) === 'DRILL');
  assert.equal(drill.t, 'circ');
  assert.equal(drill.cx, 25);

  // --- circle pad crossing the boundary is kept whole (conservative) ---
  const padx = R.items.find(it => it.net === 'PADX');
  assert.ok(padx && padx.cx === 27 && padx.r === 1.5);
  assert.deepEqual(padx.bb, [25.5, 28.5, 28.5, 31.5]);

  // --- layers, parts, nets ---
  assert.equal(R.parts.U1.items.length, 1);
  assertRect(R.parts.U1.bb, [8.8, 28.8, 11.2, 31.2]);
  assert.equal(R.parts.U2.items.length, 0);
  assert.equal(R.parts.U2.bb, null);
  assert.deepEqual(new Set(Object.keys(R.nets)), new Set(Object.keys(m.nets)));

  const netBB = name => union(R.items.filter(it => it.net === name).map(it => it.bb));
  for (const name of ['SIG', 'GND', 'CROSS', 'VEE', 'PADX']) {
    assertRect(R.nets[name].bb, netBB(name));
  }
  assert.equal(R.nets.FAR.bb, null, 'net with no kept items has a null bbox');
  assert.ok(R.nets.SIG.pins.has('U1.1'));
  assert.notEqual(R.nets.SIG.pins, m.nets.SIG.pins);
  assertRect(R.bb, union(R.items.map(it => it.bb)), 1e-9);
  assertRect(R.allBB, R.bb, 1e-9);

  // --- cutout metadata and counts ---
  const c = R.cutout;
  assertRect(c.rect, rectMm, 1e-9);
  assertRect(c.rectMm, rectMm, 1e-9);
  assert.deepEqual(c.sourceBBox, [0, 0, 60, 60]);
  assert.equal(c.units, 1);
  assert.equal(c.marginMm, 2);
  assert.equal(c.kept, R.items.length);
  assert.equal(c.kept, 10);
  assert.equal(c.removed, 4);
  assert.equal(c.clipped, 3);       // pour, CROSS, VEE (VEE yields 2 items)
  assert.equal(c.untouched, 5);
  assert.equal(c.conservative, 1);  // PADX
  assert.equal(c.sources, m.items.length);
  assert.equal(c.removed + c.untouched + c.clipped + c.conservative, c.sources);
  assert.equal(c.kept, c.untouched + c.conservative + 4);
  assert.deepEqual(res.summary.rect, c.rect);
  assert.equal(res.summary.targetType, 'net');

  // --- input model was not mutated ---
  assert.deepEqual(m.bb, before.bb);
  assert.deepEqual(m.items.map(it => ({ pts: it.pts ? it.pts.slice() : null, bb: it.bb.slice(), net: it.net })), before.items);
  assert.deepEqual(Object.fromEntries(Object.entries(m.nets).map(([k, v]) => [k, { bb: v.bb ? v.bb.slice() : null, pins: [...v.pins] }])), before.nets);
  assert.deepEqual(m.layers, before.layers);
  assert.deepEqual(Object.fromEntries(Object.entries(m.parts).map(([k, p]) => [k, { n: p.items.length, bb: p.bb.slice(), ref: p.ref }])), before.parts);

  // --- mutating the result does not reach the source ---
  pour.pts[0] = 999; pour.bb[0] = 999;
  R.nets.SIG.pins.add('NEW'); R.nets.SIG.bb[0] = -999;
  R.layers[1].name = 'CHANGED'; R.layers[1].assoc.x = 1;
  R.parts.U1.ref = 'CHANGED'; sigPad.net = 'CHANGED';
  assert.equal(m.items.find(it => it.net === 'GND').pts[0], 0);
  assert.equal(m.items.find(it => it.net === 'GND').bb[0], 0);
  assert.equal(m.nets.SIG.pins.has('NEW'), false);
  assert.equal(m.nets.SIG.bb[0], 8.8);
  assert.equal(m.layers[1].name, 'L1');
  assert.equal(m.layers[1].assoc.x, undefined);
  assert.equal(m.parts.U1.ref, 'U1');
  assert.equal(m.items.find(it => it.cls === 'pad' && it.part === 'U1').net, 'SIG');
});

test('isolateTarget with a rect-only target and cropModel accept mm rects', () => {
  const m = synthModel();
  const res = C.isolateTarget(m, { rect: [8, 20, 26, 32] }, 1);
  assertRect(res.rect, [7, 19, 27, 33]);
  assert.equal(res.summary.targetType, 'rect');
  assert.equal(res.summary.paths, null);
  assert.equal(res.summary.marginMm, 1);
  assertRect(res.model.cutout.rectMm, [7, 19, 27, 33]);

  const R = res.model;
  assert.ok(R.items.some(it => it.net === 'SIG'));
  assert.ok(R.items.some(it => it.net === 'GND'));
  assert.ok(R.items.some(it => it.net === 'CROSS'));
  assert.equal(R.items.some(it => it.net === 'FAR'), false);

  const direct = C.cropModel(m, [7, 19, 27, 33], { marginMm: 1 });
  assert.equal(direct.items.length, R.items.length);
  assert.deepEqual(direct.items.map(it => it.L + ':' + it.t + ':' + (it.net || '')).sort(),
    R.items.map(it => it.L + ':' + it.t + ':' + (it.net || '')).sort());
});

test('inch models convert mm rects through unitMM', () => {
  const m = inchModel();
  const k = C.unitMM(2);
  assert.equal(k, 25.4);
  const tb = C.targetBBox(m, { rect: [10, 10, 30, 15] }, 0);
  assertRect(tb.rect, [10, 10, 30, 15], 1e-9);
  assert.equal(tb.unitMM, 25.4);

  const R = C.cropModel(m, [10, 10, 30, 15]);
  assert.equal(R.items.length, 1);
  assert.equal(R.items[0].net, 'N');
  assertRect(R.cutout.rect, [10 / 25.4, 10 / 25.4, 30 / 25.4, 15 / 25.4]);
  assertRect(R.cutout.rectMm, [10, 10, 30, 15], 1e-9);
  assert.deepEqual(R.cutout.sourceBBox, [0, 0, 2, 2]);
  assert.deepEqual(R.nets.F.bb, null);
  assert.ok(R.bb[0] >= 0.495 - 1e-9 && R.bb[2] <= 1.005 + 1e-9);

  const res = C.isolateTarget(m, { net: 'N' }, 1);
  assertRect(res.rect, [11.573, 11.573, 26.527, 13.827], 1e-6);
  assert.equal(res.model.items.length, 1);
  assert.equal(res.summary.units, 2);
});

test('filled polygons clip their holes and keep negative polarity', () => {
  const m = {
    units: 1,
    layers: { 1: { num: 1, copper: true, name: 'L1' } },
    nets: {}, parts: {},
    items: [
      {
        t: 'poly', L: 1, fill: true, closed: true, w: 0, net: 'P',
        pts: [0, 0, 40, 0, 40, 40, 0, 40],
        holes: [
          [5, 5, 25, 5, 25, 25, 5, 25],       // crosses the crop corner
          [32, 32, 35, 32, 35, 35, 32, 35],   // wholly outside
        ],
        bb: [0, 0, 40, 40],
      },
      {
        t: 'poly', L: 1, fill: true, closed: true, w: 0, neg: true, net: 'P',
        pts: [20, 20, 50, 20, 50, 50, 20, 50], bb: [20, 20, 50, 50],
      },
    ],
    bb: [0, 0, 50, 50],
  };
  const R = C.cropModel(m, [10, 10, 30, 30]);
  assert.equal(R.items.length, 2);

  const pour = R.items.find(it => !it.neg);
  assert.equal(pour.fill, true);
  assert.equal(pour.closed, true);
  assertRect(pour.bb, [10, 10, 30, 30], 1e-7);
  for (let i = 0; i < pour.pts.length; i += 2) {
    assert.ok(pour.pts[i] >= 10 - 1e-7 && pour.pts[i] <= 30 + 1e-7);
    assert.ok(pour.pts[i + 1] >= 10 - 1e-7 && pour.pts[i + 1] <= 30 + 1e-7);
  }
  assert.equal(pour.holes.length, 1, 'partially intersecting hole kept, outside hole dropped');
  for (let i = 0; i < pour.holes[0].length; i += 2) {
    assert.ok(pour.holes[0][i] >= 10 - 1e-7 && pour.holes[0][i] <= 25 + 1e-7);
    assert.ok(pour.holes[0][i + 1] >= 10 - 1e-7 && pour.holes[0][i + 1] <= 25 + 1e-7);
  }
  assertRect(geomBB({ t: 'poly', pts: pour.holes[0], w: 0 }), [10, 10, 25, 25], 1e-7);

  const neg = R.items.find(it => it.neg);
  assert.equal(neg.fill, true);
  assert.equal(neg.neg, true);
  assertRect(neg.bb, [20, 20, 30, 30], 1e-7);

  // original polygon and holes untouched
  assert.equal(m.items[0].pts.length, 8);
  assert.equal(m.items[0].holes.length, 2);
  assert.deepEqual(m.items[0].holes[0], [5, 5, 25, 5, 25, 25, 5, 25]);
});

test('recomputeNets reruns GerberNets.deriveNets on the cut-out', () => {
  const m = synthModel();
  const sourceNets = Object.keys(m.nets).sort();
  const sourceSigBB = m.nets.SIG.bb.slice();
  const sourceKeys = m.items.map(it => it.net);
  const res = C.isolateTarget(m, { net: 'SIG' }, 2, { recomputeNets: true, deriveOpts: { px: 0.05 } });
  const R = res.model;
  assert.equal(R.connectivityPending, false);
  assert.ok(R.derivedNets >= 1, 'deriveNets found copper: ' + R.derivedNets);
  assert.equal(Object.keys(R.nets).length, R.derivedNets);
  assert.ok(Object.values(R.nets).every(n => n.derived === true));
  assert.equal(R.nets.SIG, undefined, 'derived net names replace the source names');
  assert.ok(Object.values(R.nets).some(n => n.name === 'Net 1'));
  assert.ok(R.items.some(it => typeof it.net === 'string' && /^Net \d+$/.test(it.net)));

  // the source model keeps its X2 net names, bboxes and item nets
  assert.deepEqual(Object.keys(m.nets).sort(), sourceNets);
  assert.deepEqual(m.nets.SIG.bb, sourceSigBB);
  assert.deepEqual(m.items.map(it => it.net), sourceKeys);
  assert.equal(m.derivedNets, undefined);
});

test('DRILL items are filtered by representative point inside the rect', () => {
  const m = {
    units: 1,
    layers: { DRILL: { num: 'DRILL', pseudo: true }, 1: { num: 1, copper: true, name: 'L1' } },
    nets: {}, parts: {},
    items: [
      // slot whose centre is exactly on the left edge: kept whole, overhanging left
      { t: 'poly', L: 'DRILL', pts: [8, 20, 12, 20], w: 2, drill: 2, fill: false, closed: false, plated: true, bb: [7, 19, 13, 21] },
      // slot entirely inside: kept
      { t: 'poly', L: 'DRILL', pts: [18, 18, 20, 18], w: 0.5, drill: 0.5, fill: false, closed: false, plated: true, bb: [17.75, 17.75, 20.25, 18.25] },
      // slot centre outside: dropped even though it crosses the rect
      { t: 'poly', L: 'DRILL', pts: [8, 5, 20, 5], w: 0.5, drill: 0.5, fill: false, closed: false, plated: true, bb: [7.75, 4.75, 20.25, 5.25] },
      { t: 'circ', L: 'DRILL', cx: 15, cy: 15, r: 0.5, w: 0, fill: true, drill: 1, plated: true, bb: [14.5, 14.5, 15.5, 15.5] },
      { t: 'circ', L: 'DRILL', cx: 50, cy: 50, r: 0.5, w: 0, fill: true, drill: 1, plated: true, bb: [49.5, 49.5, 50.5, 50.5] },
    ],
    bb: [0, 0, 60, 60],
  };
  const R = C.cropModel(m, [10, 10, 30, 30]);
  assert.equal(R.items.length, 3);
  assert.ok(R.items.every(it => String(it.L) === 'DRILL'));
  const leftSlot = R.items.find(it => it.pts && it.pts[0] === 8);
  assert.ok(leftSlot, 'edge slot kept whole');
  assert.equal(leftSlot.bb[0], 7, 'conservative: drill slot not clipped');
  assert.equal(R.cutout.untouched, 3);
  assert.equal(R.cutout.removed, 2);
  assert.equal(R.cutout.clipped, 0);
  assert.equal(R.cutout.kept, 3);
});
