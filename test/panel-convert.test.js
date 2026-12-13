'use strict';
// Panel export, route C (www/panel-convert.js): a board read from one format
// and written in the other must come back with the same image, every arc
// unchanged, pads with their shapes, holes and the profile; PADS boards
// (www/pads.js) must come out as the viewer draws them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const G = require('../www/gerber.js');
const PC = require('../www/panel-convert.js');
const PM = require('../www/panel-mill.js');
const PE = require('../www/panel-export.js');
const Panel = require('../www/panel.js');
const PADS = require('../www/pads.js');

const fixture = n => fs.readFileSync(path.join(__dirname, 'fixtures', n), 'latin1');
const flatCount = B => B.layers.map(L => L.kind + ':' + L.side + '=' + PC.flatObjs(L.objs).length).sort().join(' ');
// holes and slots, plated and not (the writers put each kind in one file)
const drillCount = B => [true, false].map(pl => { const D = B.drills.filter(d => d.plated === pl); return D.length ? (pl ? 'P' : 'N') + D.reduce((n, d) => n + d.holes.length, 0) + '/' + D.reduce((n, d) => n + d.slots.length, 0) : ''; }).filter(Boolean).join(' ');
const layerOf = (B, kind, side) => B.layers.find(L => L.kind === kind && L.side === side);

// ---- a small rasteriser: even-odd fills, strokes by distance, clear polarity erases ----
function raster(bb, px) {
  const W = Math.ceil((bb[2] - bb[0]) / px), H = Math.ceil((bb[3] - bb[1]) / px);
  const a = new Uint8Array(W * H);
  const each = (b, f) => {
    const i0 = Math.max(0, Math.floor((b[0] - bb[0]) / px)), i1 = Math.min(W - 1, Math.ceil((b[2] - bb[0]) / px));
    const j0 = Math.max(0, Math.floor((b[1] - bb[1]) / px)), j1 = Math.min(H - 1, Math.ceil((b[3] - bb[1]) / px));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const x = bb[0] + (i + 0.5) * px, y = bb[1] + (j + 0.5) * px; if (f(x, y)) a[j * W + i] = f.neg ? 0 : 1; }
  };
  return { a, W, H, each };
}
const segDist = (x, y, ax, ay, bx, by) => { const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy; const t = l ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l)) : 0; return Math.hypot(x - ax - t * dx, y - ay - t * dy); };
const evenOdd = (rings, x, y) => { let c = false; for (const r of rings) for (let i = 0, n = r.length; i < n; i += 2) { const j = (i + 2) % n; if ((r[i + 1] > y) !== (r[j + 1] > y) && x < r[i] + (y - r[i + 1]) * (r[j] - r[i]) / (r[j + 1] - r[i + 1])) c = !c; } return c; };
// viewer items (G.parseGerber or pads.js), scaled by k to mm
function paintItems(R, items, k = 1) {
  for (const it of items) {
    if (it.t === 'text') continue;
    const bb = it.bb.map(v => v * k), w = (it.w || 0) * k / 2;
    let f;
    if (it.t === 'circ') { const r = it.r * k; f = it.fill ? (x, y) => Math.hypot(x - it.cx * k, y - it.cy * k) <= r : (x, y) => Math.abs(Math.hypot(x - it.cx * k, y - it.cy * k) - r) <= w; }
    else {
      const p = it.pts.map(v => v * k), rings = [p].concat((it.holes || []).map(h => h.map(v => v * k)));
      const closed = it.closed || it.fill;
      const stroke = (x, y) => { if (!(w > 0)) return false; for (const r of rings) { const n = r.length; for (let i = 0; i + 3 < n; i += 2) if (segDist(x, y, r[i], r[i + 1], r[i + 2], r[i + 3]) <= w) return true; if (closed && n >= 6 && segDist(x, y, r[n - 2], r[n - 1], r[0], r[1]) <= w) return true; if (n === 2 && Math.hypot(x - r[0], y - r[1]) <= w) return true; if (!it.fill) break; } return false; };
      f = it.fill ? (x, y) => evenOdd(rings, x, y) || stroke(x, y) : stroke;
    }
    f.neg = !!it.neg;
    R.each([bb[0] - w, bb[1] - w, bb[2] + w, bb[3] + w], f);
  }
  return R;
}
const differ = (A, B) => { let n = 0, on = 0; for (let i = 0; i < A.a.length; i++) { if (A.a[i] !== B.a[i]) n++; if (A.a[i]) on++; } return { n, on }; };

// ---- PADS ----
const padsModel = () => PADS.buildModel(PADS.parseLayout(fixture('synthetic-pads.asc')));

test('PADS: items keep their true arcs and pad shapes beside the points the viewer draws', () => {
  const M = padsModel();
  const outline = M.items.find(it => it.L === 'BOARD');
  assert.deepEqual(outline.segs.map(p => p.k), ['ln', 'ln', 'arc', 'ln', 'ln']);
  const arc = outline.segs[2];
  assert.deepEqual([arc.x0, arc.y0, arc.x, arc.y, arc.cx, arc.cy, arc.cw], [2000, 1300, 1800, 1500, 1800, 1300, false]);
  // the routed arc: from the point before the centre to the point after it, clockwise
  const ra = M.items.find(it => it.cls === 'trace' && it.segs);
  assert.deepEqual([ra.segs[0].x0, ra.segs[0].y0, ra.segs[0].x, ra.segs[0].y, ra.segs[0].cx, ra.segs[0].cy, ra.segs[0].cw], [800, 500, 900, 600, 800, 600, true]);
  // the pour keeps its arc and its cut-out
  const pour = M.items.find(it => it.cls === 'pour');
  assert.equal(pour.segs.filter(p => p.k === 'arc').length, 1);
  assert.equal(pour.holeSegs.length, 1);
  // a finger pad of a part turned 120°: an obround or rectangle at the part's angle plus the finger's
  const u2 = M.items.filter(it => it.part === 'U2' && it.L === 1 && it.geo);
  assert.ok(u2.length >= 2);
  for (const it of u2) {
    // the drawn corners lie on the shape the geo describes
    const g = it.geo, a = g.ang * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    for (let i = 0; i < it.pts.length; i += 2) {
      const dx = it.pts[i] - g.x, dy = it.pts[i + 1] - g.y, u = dx * c + dy * s, v = -dx * s + dy * c;
      assert.ok(Math.abs(u) <= g.w / 2 + 1e-6 && Math.abs(v) <= g.h / 2 + 1e-6, 'corner outside the pad shape');
    }
  }
  // the slotted hole: an obround drill with its length
  const slot = M.items.find(it => it.L === 'DRILL' && it.geo);
  assert.deepEqual([slot.geo.s, slot.geo.w, slot.geo.h], ['o', 100, 40]);
});

test('PADS -> Gerber and PADS -> ODB++: every layer, pad, hole and arc, and the image the viewer draws', () => {
  const M = padsModel(), k = PADS.unitMM(M.units);
  const B = PC.fromPads(M, { k, name: 'synth' });
  assert.equal(B.copper, 2);
  assert.deepEqual(B.layers.map(L => L.kind + ':' + L.side).sort(), ['copper:bottom', 'copper:top', 'mask:bottom', 'mask:top', 'paste:bottom', 'paste:top', 'silk:bottom', 'silk:top']);
  assert.equal(drillCount(B), 'P5/1');
  assert.equal(B.profile.length, 1);
  assert.deepEqual(B.profile[0].outer.map(p => p.k).sort(), ['arc', 'ln', 'ln', 'ln', 'ln']);
  assert.ok(B.notes.some(n => /plotter font/.test(n)));
  const arcs = PC.arcsOf(B).length;
  assert.ok(arcs >= 8, 'arcs: ' + arcs);

  // Gerber
  const files = PC.toGerber(B, { name: 'synth' });
  assert.deepEqual(files.map(f => f.name).sort(), ['synth-B_Cu.gbr', 'synth-B_Mask.gbr', 'synth-B_Paste.gbr', 'synth-B_Silkscreen.gbr', 'synth-Edge_Cuts.gbr', 'synth-F_Cu.gbr', 'synth-F_Mask.gbr', 'synth-F_Paste.gbr', 'synth-F_Silkscreen.gbr', 'synth-NPTH.drl', 'synth-PTH.drl'].filter(n => files.some(f => f.name === n)));
  const BG = PC.fromGerber(files);
  // rotated pads come back as aperture macros (several primitives each): the image check below covers them
  assert.deepEqual(BG.layers.map(L => L.kind + ':' + L.side).sort(), B.layers.map(L => L.kind + ':' + L.side).sort());
  assert.equal(drillCount(BG), drillCount(B));
  const eg = PC.arcError(B, BG);
  assert.equal(eg.arcs, arcs);
  assert.ok(eg.worst < 1e-6, 'arc error ' + eg.worst);

  // ODB++
  const J = PC.toOdb(B, { name: 'synth' });
  const BO = PC.fromOdb(J.files);
  assert.equal(flatCount(BO), flatCount(B));
  assert.equal(drillCount(BO), drillCount(B));
  const eo = PC.arcError(B, BO);
  assert.equal(eo.arcs, arcs);
  assert.ok(eo.worst < 1e-6, 'arc error ' + eo.worst);
  assert.ok(J.files.get('synth/steps/pcb/eda/data').includes('NET N1'), 'nets in eda/data');

  // the written Gerber, drawn by the viewer's parser, against the viewer's own drawing of the layout
  const bb = M.bb.map(v => v * k), pad = 1, frame = [bb[0] - pad, bb[1] - pad, bb[2] + pad, bb[3] + pad];
  const L2 = { copper: { top: 1, bottom: 2 }, mask: { top: 21, bottom: 28 }, paste: { top: 23, bottom: 30 } };
  for (const f of files) {
    const L = f.layer;
    if (!L || L.kind === 'silk') continue;
    const num = L2[L.kind][L.side];
    const want = paintItems(raster(frame, 0.02), M.items.filter(it => it.L === num && !/^(pourout|void|keepout)$/.test(it.cls || '')), k);
    const got = paintItems(raster(frame, 0.02), G.parseGerber(f.text, f.name).items);
    const d = differ(want, got);
    // the viewer samples obround ends and arcs (8° steps); the files keep them exact
    assert.ok(d.on > 0 && d.n / d.on < 0.01, `${L.kind} ${L.side}: ${d.n} of ${d.on} pixels differ`);
  }
});

test('PADS texts: plotter-font strokes, justified and turned like the viewer places them', () => {
  const M = padsModel(), k = PADS.unitMM(M.units);
  const t = M.items.find(it => it.t === 'text' && it.str === 'BOTTOM');
  const objs = PC.textObjs(t, k);
  assert.ok(objs.length > 6);
  // turned 90°, mirrored, right-justified: the strokes run up from the anchor, to its mirrored side
  const xs = objs.flatMap(o => [o.x0, o.x]), ys = objs.flatMap(o => [o.y0, o.y]);
  const ax = 1900 * k, ay = 100 * k;
  assert.ok(Math.min(...ys) >= ay - 1e-6 || Math.max(...ys) <= ay + 1e-6, 'text on one side of its anchor along its run');
  assert.ok(Math.max(...xs) - Math.min(...xs) < 60 * k, 'cap height across the run');
  assert.ok(Math.abs(Math.max(...ys) - Math.min(...ys) - (6 * 3.6 - 0.6) * 60 * 0.7 / 6 * k) < 1e-6, 'run length = the plotter font advance');
  assert.ok(objs.every(o => Math.abs(o.w - 6 * k) < 1e-9), 'the PADS line width');
  void ax;
});

// ---- Gerber <-> ODB++ ----
// A Gerber layer with what a writer must say exactly: macros (with a clear
// part), rotated polygons, obrounds, a rectangle with a hole, arcs (also a
// full circle), a region with an arc and a hole made by a clear region, nets.
const GBR = `%FSLAX46Y46*%
%MOMM*%
%TF.FileFunction,Copper,L1,Top*%
%AMRRECT*
21,1,2.0,1.0,0,0,15*
1,1,0.6,0.7,0.2,15*
1,0,0.3,0,0*%
%ADD10C,0.25*%
%ADD11R,1.5X0.8X0.4*%
%ADD12O,2.0X1.0*%
%ADD13P,1.6X6X10*%
%ADD14RRECT*%
%ADD15C,1.2X0.5*%
%LPD*%
%TO.N,GND*%
D10*
X0Y0D02*
X5000000Y0D01*
G75*
G03X10000000Y0I2500000J0D01*
G02X10000000Y0I-1000000J0D01*
%TD*%
D11*
X2000000Y3000000D03*
D12*
X5000000Y3000000D03*
D13*
X8000000Y3000000D03*
D14*
X11000000Y3000000D03*
D15*
X14000000Y3000000D03*
G36*
X0Y6000000D02*
G01X6000000Y6000000D01*
G03X6000000Y10000000I0J2000000D01*
G01X0Y10000000D01*
X0Y6000000D01*
G37*
%LPC*%
G36*
X1000000Y7000000D02*
G01X2000000Y7000000D01*
X2000000Y8000000D01*
X1000000Y8000000D01*
X1000000Y7000000D01*
G37*
%LPD*%
M02*
`;
const OUTLINE = `%FSLAX46Y46*%
%MOMM*%
%TF.FileFunction,Profile,NP*%
%ADD10C,0.1*%
D10*
X-1000000Y-3000000D02*
G01X17000000Y-3000000D01*
X17000000Y11000000D01*
X1000000Y11000000D01*
G75*
G03X-1000000Y9000000I0J-2000000D01*
G01X-1000000Y-3000000D01*
M02*
`;
const DRL = `M48
METRIC,TZ
T1C0.800
T2C1.000
%
T1
X2.000Y3.000
X14.000Y3.000
T2
X4.000Y-1.000G85X6.000Y-1.000
M30
`;

test('Gerber -> ODB++ -> Gerber: the same image, arcs unchanged, macros and holes kept', () => {
  const entries = [{ name: 'syn-F_Cu.gbr', text: GBR }, { name: 'syn-Edge_Cuts.gbr', text: OUTLINE }, { name: 'syn-NPTH.drl', text: DRL }];
  const B1 = PC.fromGerber(entries, { name: 'syn' });
  const cu = layerOf(B1, 'copper', 'top');
  const pads = cu.objs.filter(o => o.t === 'pad');
  assert.deepEqual(pads.map(o => o.ap.s), ['r', 'o', 'p', 'g', 'c']);
  assert.equal(pads[0].ap.hole, 0.4);
  assert.equal(pads[4].ap.hole, 0.5);
  assert.ok(cu.objs.filter(o => o.t !== 'pad').every(o => o.t !== 'ln' || o.net === 'GND'), 'TO.N on the strokes');
  assert.equal(B1.profile.length, 1);
  assert.equal(drillCount(B1), 'N2/1');

  const J = PC.toOdb(B1, { name: 'syn' });
  // standard symbols where ODB++ has them, a user symbol for the macro and for the rectangle with a hole
  const feats = J.files.get('syn/steps/pcb/layers/top/features');
  for (const s of ['r250', 'oval2000x1000', 'donut_r1200x500']) assert.ok(new RegExp('^\\$\\d+ ' + s + '$', 'm').test(feats), s);
  assert.ok([...J.files.keys()].filter(p => /\/symbols\/cv_sym_\d+\/features$/.test(p)).length >= 2);
  const B2 = PC.fromOdb(J.files, { name: 'syn' });
  const out = PC.toGerber(B2, { name: 'syn' });
  const B3 = PC.fromGerber(out, { name: 'syn' });
  assert.equal(flatCount(B3), flatCount(B1));
  assert.equal(drillCount(B3), drillCount(B1));
  // every source arc is in each result (a rectangle with a hole adds the hole's arcs, as a user symbol)
  for (const b of [B2, B3]) { const e = PC.arcError(B1, b); assert.ok(e.arcs >= 4 && e.worst < 1e-9, 'arc error ' + e.worst); }
  // the image, as the viewer's parser draws both files
  const frame = [-2, -4, 18, 12];
  const src = paintItems(raster(frame, 0.02), G.parseGerber(GBR, 'a').items);
  const back = paintItems(raster(frame, 0.02), G.parseGerber(out.find(f => /F_Cu/.test(f.name)).text, 'b').items);
  const d = differ(src, back);
  assert.ok(d.n === 0, `${d.n} of ${d.on} pixels differ`);
});

test('ODB++ -> Gerber: rotated, rounded and chamfered pads, surfaces with holes, negative features', () => {
  // a board built in the model, written as ODB++ (as a CAD tool would), then converted
  const B = PC.newBoard('odbsyn');
  const surf = { t: 'surf', neg: false, islands: [{ outer: PM.rectPrims([0, 0, 10, 6]).concat([]), holes: [PC.circleLoop(3, 3, 1), PM.rectPrims([6, 2, 8, 4])] }] };
  // the island's outer edge with an arc
  surf.islands[0].outer = [{ k: 'ln', x0: 0, y0: 0, x: 10, y: 0 }, { k: 'arc', x0: 10, y0: 0, x: 10, y: 6, cx: 10, cy: 3, cw: false }, { k: 'ln', x0: 10, y0: 6, x: 0, y: 6 }, { k: 'ln', x0: 0, y0: 6, x: 0, y: 0 }];
  B.layers.push({ name: 'top', kind: 'copper', side: 'top', order: 1, objs: [
    surf,
    { t: 'pad', x: 15, y: 1, ap: { s: 'r', w: 2, h: 1 }, rot: 30 },
    { t: 'pad', x: 15, y: 4, ap: { s: 'o', w: 2.4, h: 1 }, rot: 75 },
    { t: 'pad', x: 19, y: 1, ap: { s: 'rr', w: 2, h: 1.2, r: 0.3 }, rot: 20 },
    { t: 'pad', x: 19, y: 4, ap: { s: 'ch', w: 2, h: 1.6, c: 0.4 }, rot: 0 },
    { t: 'pad', x: 22, y: 1, ap: { s: 'di', w: 1.6, h: 1 }, rot: 90 },
    { t: 'pad', x: 22, y: 4, ap: { s: 'c', d: 1.6, hole: 0.6 }, rot: 0 },
    { t: 'pad', x: 1.5, y: 1.5, ap: { s: 'c', d: 0.6 }, rot: 0, neg: true },
    { t: 'arc', x0: 12, y0: 6, x: 12, y: 6, cx: 12, cy: 5, cw: true, w: 0.2 },
  ] });
  B.profile = [{ outer: PM.rectPrims([-1, -1, 25, 8]), holes: [] }];
  B.drills.push({ plated: true, holes: [{ x: 22, y: 4, d: 0.6 }], slots: [], routs: [] });
  PC.flatObjs(B.layers[0].objs);
  const J = PC.toOdb(B, { name: 'odbsyn' });
  const feats = J.files.get('odbsyn/steps/pcb/layers/top/features');
  for (const s of ['rect2000x1000', 'rect2000x1200xr300', 'rect2000x1600xc400', 'di1600x1000', 'donut_r1600x600']) assert.ok(new RegExp('^\\$\\d+ ' + s + '$', 'm').test(feats), s);
  assert.ok(/^P 15 1 \d+ P 0 8 330$/m.test(feats), 'rotated pad: orientation 8, clockwise angle');
  assert.ok(/^OB [\d.]+ [\d.]+ H$/m.test(feats), 'hole loops');
  assert.ok(!/[^\x00-\x7f]/.test(J.files.get('odbsyn/fonts/standard')), 'the ODB++ font stays plain ASCII (·, °, Ø are client-side only)');
  const B1 = PC.fromOdb(J.files);
  const files = PC.toGerber(B1, { name: 'odbsyn' });
  const g = files.find(f => /F_Cu/.test(f.name)).text;
  assert.ok(/%AMCV\d+\*/.test(g), 'rotated pads as aperture macros');
  assert.ok(/^%LPC\*%$/m.test(g), 'the negative pad clears');
  // the image of the Gerber, as the viewer parses it, against the model drawn from its exact shapes
  const frame = [-2, -2, 25, 8], px = 0.02;
  const model = raster(frame, px);
  for (const o of PC.flatObjs(B.layers[0].objs)) {
    const pieces = o.t === 'pad' ? PC.shapeObjs(o.ap).map(q => PC.moveObj(q, [Math.cos(o.rot * Math.PI / 180), Math.sin(o.rot * Math.PI / 180), -Math.sin(o.rot * Math.PI / 180), Math.cos(o.rot * Math.PI / 180), o.x, o.y])) : [o];
    for (const q of pieces) {
      let f;
      if (q.t === 'surf') { const rings = q.islands.flatMap(I => [I.outer, ...I.holes].map(l => PM.sample(l, Math.PI / 720))); f = (x, y) => evenOdd(rings, x, y); }
      else if (q.t === 'arc') f = (x, y) => Math.abs(Math.hypot(x - q.cx, y - q.cy) - Math.hypot(q.x0 - q.cx, q.y0 - q.cy)) <= q.w / 2;
      else continue;
      f.neg = !!o.neg;
      const qb = q.t === 'surf' ? q.islands.reduce((b, I) => I.outer.reduce((c, p) => { const x = PM.bboxOf(p); return [Math.min(c[0], x[0]), Math.min(c[1], x[1]), Math.max(c[2], x[2]), Math.max(c[3], x[3])]; }, b), [Infinity, Infinity, -Infinity, -Infinity])
        : [q.cx - 2, q.cy - 2, q.cx + 2, q.cy + 2];
      model.each(qb, f);
    }
  }
  const gerb = paintItems(raster(frame, px), G.parseGerber(g, 'x').items);
  const d = differ(model, gerb);
  // the viewer samples arcs of macros and regions (about 1°); edges may land either side of a pixel centre
  assert.ok(d.n / d.on < 0.01, `${d.n} of ${d.on} pixels differ`);
  // a cut-in that lands on an arc splits it at a point rounded to the files' 1 nm grid
  assert.ok(PC.arcError(B, PC.fromGerber(files)).worst < 1e-6);
});

test('cut-ins: an island with holes becomes one Gerber contour with the same even-odd area', () => {
  const I = { outer: PM.rectPrims([0, 0, 10, 10]), holes: [PC.circleLoop(3, 3, 1), PM.rectPrims([6, 6, 8, 8]), PC.circleLoop(7, 2, 0.5)] };
  const c = PC.fracture(I);
  // one closed walk
  for (let i = 0; i < c.length; i++) { const p = c[i], q = c[(i + 1) % c.length]; assert.ok(Math.hypot(p.x - q.x0, p.y - q.y0) < 1e-9); }
  const want = 100 - Math.PI - 4 - Math.PI * 0.25;
  assert.ok(Math.abs(PM.area(c) - want) < 1e-9, 'area ' + PM.area(c) + ' vs ' + want);
  // the hole arcs stay arcs: each circle's rightmost point is already an arc end, so nothing is split
  assert.equal(c.filter(p => p.k === 'arc').length, 4);
});

test('panel: a PADS board panelized through route C, both formats, read back through the panel writers', () => {
  const M = padsModel(), k = PADS.unitMM(M.units);
  const B = PC.fromPads(M, { k, name: 'synth' });
  const bb = M.bb.map(v => v * k);
  const P = Panel.layout(bb, { profile: 'jlcpcb', method: 'vcut', rows: 2, cols: 2 });
  const g = PE.exportGerber(PC.toGerber(B, { name: 'synth' }), P, { name: 'synth', notes: B.notes.map(n => 'Converted from PADS: ' + n), preface: 'Converted from PADS.' });
  assert.ok(g.files.some(f => /synth-F_Cu\.gbr$/.test(f.name)));
  const readme = g.files.find(f => /README/.test(f.name)).data;
  assert.ok(/Converted from PADS/.test(readme));
  const J = PC.toOdb(B, { name: 'synth' });
  const o = PE.exportOdb(J.files, P, { name: 'synth', step: J.step, preface: 'Converted from PADS.' });
  assert.ok(o.files.some(f => /steps\/panel\/stephdr$/.test(f.name)));
  assert.equal((o.files.find(f => /steps\/panel\/stephdr$/.test(f.name)).data.match(/STEP-REPEAT/g) || []).length, 4);
});

// ---- the public corpus (./test/fetch-corpus.sh), when fetched ----
const corpus = path.join(__dirname, '..', '.testdata');
const setFiles = dir => {
  const out = [];
  const walk = d => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else if (fs.statSync(p).size > 64) out.push({ name: path.relative(dir, p), text: fs.readFileSync(p, 'latin1') }); } };
  walk(dir);
  return out;
};
const boxes = items => items.map(it => it.bb.map(v => Math.round(v * 1000)).join(',') + (it.neg ? ' neg' : ''));
// every drawn item of a, matched to one of b with each box edge within 1 µm (unit conversions round either way)
function sameItems(a, b) {
  const left = new Map();
  for (const x of boxes(a)) left.set(x, (left.get(x) || 0) + 1);
  const rest = [];
  for (const x of boxes(b)) { if (left.get(x)) left.set(x, left.get(x) - 1); else rest.push(x); }
  const L = [];
  for (const [x, n] of left) for (let i = 0; i < n; i++) L.push(x);
  const parse = x => { const [c, neg] = x.split(' '); return { v: c.split(',').map(Number), neg: !!neg }; };
  const pool = L.map(parse), used = new Uint8Array(pool.length);
  let miss = 0;
  for (const x of rest) { const q = parse(x); const i = pool.findIndex((r, j) => !used[j] && r.neg === q.neg && r.v.every((v, k) => Math.abs(v - q.v[k]) <= 1)); if (i >= 0) used[i] = 1; else miss++; }
  return miss + (pool.length - used.reduce((n, u) => n + u, 0));
}
for (const set of ['arduino-uno', 'bus-pirate', 'hellboard', 'pcb-tools', 'ucamco1', 'ucamco3']) {
  test('corpus ' + set + ': Gerber -> ODB++ -> Gerber draws the same items, every arc kept', { skip: !fs.existsSync(path.join(corpus, set)) }, () => {
    const entries = setFiles(path.join(corpus, set));
    const B1 = PC.fromGerber(entries, { name: set });
    const J = PC.toOdb(B1, { name: set });
    const B2 = PC.fromOdb(J.files, { name: set });
    const out = PC.toGerber(B2, { name: set });
    const B3 = PC.fromGerber(out, { name: set });
    assert.equal(flatCount(B3), flatCount(B1));
    assert.equal(drillCount(B3), drillCount(B1));
    for (const b of [B2, B3]) { const e = PC.arcError(B1, b); assert.ok(e.worst < 1e-6, set + ' arc error ' + e.worst); }
    const key = L => L.kind + ':' + L.side + ':' + (L.order || '');
    for (const L of B1.layers) {
      const src = entries.find(e => e.name === L.file), f = out.find(o => o.layer && key(o.layer) === key(L));
      assert.ok(src && f, key(L));
      assert.equal(sameItems(G.parseGerber(src.text, src.name).items, G.parseGerber(f.text, f.name).items), 0, set + ' ' + key(L));
    }
  });
}

test('off-board objects: left out of a converted ODB++ board step, counted per layer, as the Gerber panel writer does', () => {
  const B = PC.newBoard('ob');
  B.layers.push({ name: 'top', kind: 'copper', side: 'top', order: 1, objs: [
    { t: 'pad', x: 5, y: 5, ap: { s: 'r', w: 1, h: 1 }, rot: 0 },
    { t: 'ln', x0: 2, y0: -3, x: 8, y: -3, w: 0.2 }, // a text stroke below the board
    { t: 'arc', x0: 10.5, y0: 5, x: 10.5, y: 5, cx: 10.2, cy: 5, cw: false, w: 0.1 }, // touches the edge: kept
    { t: 'pad', x: 0, y: 0, ap: { s: 'g', name: 'x', objs: [{ t: 'pad', x: -5, y: -5, ap: { s: 'c', d: 1 }, rot: 0 }] }, rot: 0 }, // a group placed off the board
  ] });
  B.drills.push({ plated: false, holes: [{ x: 5, y: 5, d: 1 }, { x: 20, y: 5, d: 1 }], slots: [], routs: [] });
  const d = PC.dropOffBoard(B, [0, 0, 10, 10]);
  assert.deepEqual(d, { top: 2, 'non-plated holes': 1 });
  assert.deepEqual(B.layers[0].objs.map(o => o.t), ['pad', 'arc']);
  assert.equal(B.drills[0].holes.length, 1);
  const P = Panel.layout([0, 0, 10, 10], { profile: 'jlcpcb', method: 'vcut', rows: 1, cols: 2 });
  const J = PC.toOdb(B, { name: 'ob' });
  const readme = PE.exportOdb(J.files, P, { name: 'ob', step: J.step, preface: 'Converted.', dropped: d }).files.find(f => /README/.test(f.name)).data;
  assert.ok(/left out of every copy:\n  top: 2\n  non-plated holes: 1/.test(readme), readme);
  assert.ok(!/part of the board step/.test(readme));
});

test('ODB++ in: silkscreen and mask plots filed as DOCUMENT layers are read by their names', () => {
  assert.deepEqual(PE.odbDocRole({ TYPE: 'DOCUMENT', NAME: 'SILKSCREEN-TOP.DOC' }), ['silk', 'top']);
  assert.deepEqual(PE.odbDocRole({ TYPE: 'DOCUMENT', NAME: 'silk_bot' }), ['silk', 'bottom']);
  assert.deepEqual(PE.odbDocRole({ TYPE: 'DOCUMENT', NAME: 'SOLDERMASK-BOTTOM.DOC' }), ['mask', 'bottom']);
  assert.equal(PE.odbDocRole({ TYPE: 'DOCUMENT', NAME: 'ASSEMBLY-TOP.DOC' }), null);
  assert.equal(PE.odbDocRole({ TYPE: 'DOCUMENT', NAME: 'FABRICATION-NOTES.DOC' }), null);
  assert.equal(PE.odbDocRole({ TYPE: 'SILK_SCREEN', NAME: 'top_silk' }), null, 'typed layers keep their type');
  // a job whose silkscreen is a MISC document layer: converted, it has a top silkscreen
  const B = PC.newBoard('docsilk');
  B.layers.push({ name: 'top', kind: 'copper', side: 'top', order: 1, objs: [{ t: 'pad', x: 5, y: 5, ap: { s: 'c', d: 1 }, rot: 0 }] });
  B.layers.push({ name: 'top_silk', kind: 'silk', side: 'top', objs: [{ t: 'ln', x0: 1, y0: 1, x: 9, y: 1, w: 0.2 }] });
  B.profile = [{ outer: PM.rectPrims([0, 0, 10, 10]), holes: [] }];
  const J = PC.toOdb(B, { name: 'docsilk' });
  const files = new Map();
  for (const [p, t] of J.files) files.set(p.replace('/layers/top_silk/', '/layers/plot-silkscreen-top.doc/'), p.endsWith('matrix/matrix')
    ? t.replace(/CONTEXT=BOARD(\s+)TYPE=SILK_SCREEN(\s+)NAME=TOP_SILK/i, 'CONTEXT=MISC$1TYPE=DOCUMENT$2NAME=PLOT-SILKSCREEN-TOP.DOC') : t);
  assert.match(files.get('docsilk/matrix/matrix'), /TYPE=DOCUMENT\s+NAME=PLOT-SILKSCREEN-TOP\.DOC/, 'fixture: silk filed as a document');
  const B1 = PC.fromOdb(files);
  const silk = layerOf(B1, 'silk', 'top');
  assert.ok(silk && silk.objs.length === 1, 'silkscreen kept');
  assert.ok(!B1.skipped.some(s => /SILKSCREEN/.test(s[0])));
  assert.ok(PC.toGerber(B1, { name: 'docsilk' }).some(f => /F_Silkscreen/.test(f.name)));
});

test('manufacturer information: carried through ODB++ and Gerber conversion as a document, not a panel layer', () => {
  const B = PC.newBoard('mfr');
  B.layers.push({ name: 'top', kind: 'copper', side: 'top', order: 1, objs: [{ t: 'pad', x: 5, y: 5, ap: { s: 'c', d: 1 }, rot: 0 }] });
  B.docs.push({ name: 'FABRICATION-NOTES.DOC', objs: [{ t: 'ln', x0: 0, y0: 0, x: 10, y: 10, w: 0.2 }, { t: 'pad', x: 20, y: 20, ap: { s: 'c', d: 1 }, rot: 0 }] });
  B.profile = [{ outer: PM.rectPrims([0, 0, 10, 10]), holes: [] }];
  const J = PC.toOdb(B, { name: 'mfr' });
  assert.match(J.files.get('mfr/matrix/matrix'), /CONTEXT=MISC\s+TYPE=DOCUMENT\s+NAME=FABRICATION-NOTES\.DOC/);
  const B1 = PC.fromOdb(J.files);
  assert.equal(B1.docs.length, 1);
  assert.equal(B1.docs[0].objs.length, 2, 'off-board objects kept: the notes may sit beside the board');
  const ents = PC.toGerber(B1, { name: 'mfr' });
  const f = ents.find(e => /FABRICATION-NOTES\.gbr$/.test(e.name));
  assert.ok(f && /%TF\.FileFunction,Other,Manufacturer information\*%/.test(f.text));
  const x = PE.exportGerber(ents, Panel.layout([0, 0, 10, 10], { profile: 'jlcpcb', method: 'vcut', rows: 1, cols: 2 }), { name: 'mfr', source: 'mfr' });
  assert.ok(x.files.some(g => g.name === 'mfr-panel/board-docs/' + f.name));
});
