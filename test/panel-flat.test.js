'use strict';
// The panel as one design for the 3D view (P8): every object once per copy,
// turned and moved; nets and parts per copy; the panel's own outline, holes,
// fiducials, texts; V-scores as grooves; selection and clicks mapped per copy.
const test = require('node:test');
const assert = require('node:assert/strict');
const Panel = require('../www/panel.js');
const PF = require('../www/panel-flat.js');

// a 40 × 30 mm board in mils (k = 0.0254 mm per unit), so unit handling is checked too
const k = 0.0254, U = v => v / k;
function board() {
  const items = [
    { t: 'poly', L: 'BOARD', pts: [0, 0, U(40), 0, U(40), U(30), 0, U(30), 0, 0].map(Number), closed: true, w: 0, bb: [0, 0, U(40), U(30)] },
    { t: 'poly', L: 'BOARD', pts: [U(18), U(13), U(22), U(13), U(22), U(17), U(18), U(17)], closed: true, w: 0, bb: [U(18), U(13), U(22), U(17)] },
    { t: 'poly', L: 1, pts: [U(5), U(5), U(15), U(5)], w: U(0.3), net: 'GND', part: 'R1', cls: 'trace', bb: [U(5), U(4.85), U(15), U(5.15)] },
    { t: 'circ', L: 1, cx: U(10), cy: U(20), r: U(0.5), fill: true, net: 'VCC', cls: 'pad', bb: [U(9.5), U(19.5), U(10.5), U(20.5)] },
    { t: 'poly', L: 1, pts: [U(2), U(2), U(8), U(2), U(8), U(8), U(2), U(8)], closed: true, fill: true, neg: true, bb: [U(2), U(2), U(8), U(8)], islands: [{ net: 'GND', bb: [U(2), U(2), U(8), U(8)], rects: [U(2), U(2), U(4), U(8)] }] },
    { t: 'text', L: 2, str: 'R1', h: U(1), m: [1, 0, 0, 1, U(12), U(25)], part: 'R1', bb: [U(12), U(25), U(14), U(26)] },
    { t: 'poly', L: 1, pts: [U(5), U(-10), U(30), U(-10)], w: U(1), cls: 'text', bb: [U(5), U(-10.5), U(30), U(-9.5)] }, // a disclaimer below the board
    { t: 'circ', L: 'DRILL', cx: U(10), cy: U(20), r: U(0.4), plated: true, bb: [U(9.6), U(19.6), U(10.4), U(20.4)] },
  ];
  const byLayer = {};
  for (const it of items) (byLayer[it.L] || (byLayer[it.L] = [])).push(it);
  const M = { units: 'mil', items, byLayer, layers: { 1: { num: 1, copper: true }, 2: { num: 2 }, BOARD: { num: 'BOARD' }, DRILL: { num: 'DRILL' } }, maxLayer: 1, bb: [0, 0, U(40), U(30)],
    parts: { R1: { ref: 'R1', mir: false, x: U(10), y: U(5), bb: [U(5), U(4), U(15), U(6)], items: [items[2], items[5]] } }, nets: {} };
  return M;
}
const outline = [[0, 0, 40, 0, 40, 30, 0, 30, 0, 0], [18, 13, 22, 13, 22, 17, 18, 17, 18, 13]];
const opts = { k, sides: { top: { copper: 1, mask: [] }, bottom: { copper: null, mask: [] } }, silk: { top: 2, bottom: null }, board: { copper: [], outline, fids: [] }, sourceName: 'b' };

test('every object once per copy, turned and moved; off-board objects left out', () => {
  const M = board();
  const P = Panel.layout([0, 0, 40, 30], { profile: 'generic', method: 'vcut', rows: 2, cols: 2, rot: 90, altRot: true, frame: 'tb' }, opts.board);
  const F = PF.flatten(M, P, opts);
  assert.equal(F.panel.copies, 4);
  assert.equal(F.panel.dropped, 1);
  assert.equal(F.byLayer[1].filter(it => !it.panel).length, 3 * 4);
  for (const it of F.byLayer[1].filter(it => it.src && it.src.t === 'circ')) {
    const b = P.boards[it.copy], [x, y] = Panel.apply(b.m, 10, 20);
    assert.ok(Math.abs(it.cx * k - x) < 1e-9 && Math.abs(it.cy * k - y) < 1e-9);
    assert.equal(it.net, 'Board_' + (it.copy + 1) + '-VCC');
  }
  // a text keeps its matrix, composed with the copy's
  const t = F.byLayer[2].find(it => it.t === 'text' && it.copy === 1), b1 = P.boards[1];
  assert.ok(Math.abs(t.m[4] * k - Panel.apply(b1.m, 12, 25)[0]) < 1e-9);
  assert.deepEqual(t.m.slice(0, 4).map(v => Math.round(v)), b1.m.slice(0, 4).map(v => Math.round(v)));
  // clear objects stay in source order within each copy
  const L1 = F.byLayer[1].filter(it => !it.panel);
  assert.deepEqual(L1.map(it => it.copy), [0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 3]);
  // islands renamed and their rectangles still upright
  const isl = L1.find(it => it.islands && it.copy === 2).islands[0];
  assert.equal(isl.net, 'Board_3-GND');
  assert.ok(isl.rects[2] > isl.rects[0] && isl.rects[3] > isl.rects[1]);
  // parts per copy, with their own copied items
  assert.deepEqual(Object.keys(F.parts).sort(), ['Board_1-R1', 'Board_2-R1', 'Board_3-R1', 'Board_4-R1']);
  assert.ok(F.parts['Board_2-R1'].items.every(it => it.copy === 1 && it.part === 'Board_2-R1'));
  // the source is untouched; layers are shared
  assert.equal(M.items.length, 8);
  assert.equal(F.layers, M.layers);
  assert.ok(F.bb.map(v => v * k).every((v, i) => Math.abs(v - [0, 0, P.w, P.h][i]) < 1e-9));
});

test('V-cut outline: the panel with every copy\'s cut-out; V-scores as grooves', () => {
  const P = Panel.layout([0, 0, 40, 30], { profile: 'generic', method: 'vcut', rows: 1, cols: 3, frame: 'tb' }, opts.board);
  const F = PF.flatten(board(), P, opts);
  const loops = F.byLayer.BOARD;
  assert.equal(loops.length, 1 + 3);
  assert.deepEqual(loops[0].bb.map(v => +(v * k).toFixed(9)), [0, 0, P.w, P.h]);
  for (const [i, l] of loops.slice(1).entries()) {
    const c = Panel.apply(P.boards[i].m, 20, 15), b = l.bb.map(v => v * k);
    assert.ok(Math.abs((b[0] + b[2]) / 2 - c[0]) < 1e-6 && Math.abs((b[1] + b[3]) / 2 - c[1]) < 1e-6);
  }
  const on = P.vscores.filter(v => !v.off);
  assert.equal(F.panel.grooves.length, on.length);
  assert.ok(on.length >= 4);
  for (const g of F.panel.grooves) assert.ok(g.from >= 0 && g.to * k <= (g.axis === 'x' ? P.h : P.w) + 1e-9);
  const v = Panel.vcutParams(P);
  assert.equal(F.panel.angle, v.angle); assert.equal(F.panel.web, v.web);
});

test('V-cut router slots: the cutter lines and bit radius for the 3D cut', () => {
  const P = Panel.layout([0, 0, 40, 30], { profile: 'generic', method: 'vcut', rows: 1, cols: 3, frame: 'tb' }, opts.board);
  const on = P.routes.slots.filter(q => !q.off && q.pts.length >= 4);
  assert.ok(on.length >= 3);
  const F = PF.flatten(board(), P, opts);
  // the 3D view gets the slots in its model units: centre lines and radius
  assert.ok(Math.abs(F.panel.routes.r * k - P.routes.params.bit / 2) < 1e-9);
  assert.equal(F.panel.routes.paths.length, on.length);
  assert.equal(F.panel.routes.radii.length, on.length);
  for (const [i, p] of F.panel.routes.paths.entries()) {
    assert.ok(Math.abs(F.panel.routes.radii[i] * k - P.routes.params.bit / 2) < 1e-9);
    assert.equal(p.length, on[i].pts.length);
    for (let j = 0; j < p.length; j++) assert.ok(Math.abs(p[j] * k - on[i].pts[j]) < 1e-9);
  }
  // a slot removed by hand is not cut; the instanced path carries the same set
  const off = Object.assign({}, P, { routes: Object.assign({}, P.routes, { slots: P.routes.slots.map((q, i) => i ? q : Object.assign({}, q, { off: true })) }) });
  assert.equal(PF.flatten(board(), off, opts).panel.routes.paths.length, on.length - 1);
  assert.equal(PF.flatten(board(), P, Object.assign({}, opts, { instanced: true })).panel.routes.paths.length, on.length);
  // a milled panel has no V-cut slots; the 3D view cuts nothing
  const mil = Panel.layout([0, 0, 40, 30], { profile: 'generic', method: 'milling', rows: 1, cols: 3, frame: 'tb' }, opts.board);
  assert.deepEqual(PF.flatten(board(), mil, opts).panel.routes, { r: 0, paths: [], radii: [] });
});

test('milled outline is the routed contour; mouse bites, tooling holes, fiducials and texts are added', () => {
  const P = Panel.layout([0, 0, 40, 30], { profile: 'jlcpcb', method: 'milling', rows: 1, cols: 2, frame: 'tb', fid: { sides: 'both' }, texts: [{ text: 'PANEL', rail: 'b', size: 1.5 }] }, opts.board);
  const F = PF.flatten(board(), P, opts);
  assert.equal(F.panel.grooves.length, 0);
  assert.equal(F.byLayer.BOARD.length, P.mill.contour.loops.length);
  const drills = F.byLayer.DRILL.filter(it => it.panel);
  assert.equal(drills.length, P.mill.bites.length + P.marks.tools.length);
  assert.ok(P.mill.bites.length > 0);
  assert.ok(drills.filter(d => d.plated === false).length >= P.mill.bites.length);
  // fiducials: top ones on copper 1; there is no bottom copper here
  const fids = F.byLayer[1].filter(it => it.panel);
  assert.equal(fids.length, P.marks.fids.filter(f => f.side === 'top').length);
  assert.ok(fids.every(f => f.fill && Math.abs(f.r * 2 * k - P.marks.params.fid.d) < 1e-9));
  // rail texts on the top silkscreen layer
  assert.ok(F.byLayer[2].some(it => it.panel && it.pts.length >= 4));
});

test('selection and clicks map between the source and one copy', () => {
  const M = board();
  const P = Panel.layout([0, 0, 40, 30], { profile: 'generic', method: 'vcut', rows: 1, cols: 3, rot: 90, frame: 'tb' }, opts.board);
  const F = PF.flatten(M, P, opts);
  const s = PF.selection(F, 2, { item: M.items[3], part: 'R1', nets: new Set(['VCC']) });
  assert.equal(s.item.src, M.items[3]); assert.equal(s.item.copy, 2);
  assert.equal(s.part, 'Board_3-R1');
  assert.deepEqual([...s.nets], ['Board_3-VCC']);
  // a click on copy 2's pad comes back to the pad in the source frame
  const at = PF.locate(F, M.bb, s.item.cx, s.item.cy);
  assert.equal(at.i, 2);
  assert.ok(Math.abs(at.x - U(10)) < 1e-6 && Math.abs(at.y - U(20)) < 1e-6);
  // a rail is no copy
  assert.equal(PF.locate(F, M.bb, U(P.w / 2), U(1)), null);
});

test('instanced: only the drills are copied; the board box and copies are handed over', () => {
  const M = board();
  const P = Panel.layout([0, 0, 40, 30], { profile: 'generic', method: 'vcut', rows: 2, cols: 3, frame: 'tb' }, opts.board);
  const F = PF.flatten(M, P, Object.assign({ instanced: true }, opts));
  assert.equal(F.byLayer.DRILL.filter(it => !it.panel).length, 6);
  assert.ok(!F.byLayer[1] || F.byLayer[1].every(it => it.panel));
  assert.deepEqual(Object.keys(F.parts), []);
  assert.equal(F.panel.insts.length, 6);
  assert.ok(F.panel.srcBB.every((v, i) => Math.abs(v * k - P.srcBB[i]) < 1e-9));
  assert.equal(F.panel.keepOffBoard, false);
  // route B keeps what lies off the board
  const K = PF.flatten(M, P, Object.assign({ keepOffBoard: true }, opts));
  assert.equal(K.panel.dropped, 0);
  assert.equal(K.byLayer[1].filter(it => !it.panel).length, 4 * 6);
});

test('carry: a new board takes the general choices, never the layout or hand edits', () => {
  const s = Panel.normalize({ profile: 'pcbway', method: 'milling', frame: 'lr', rows: 3, cols: 4, rot: 90, gapX: 3,
    vcut: { angle: 45, web: 0.4, thickness: 1.2 }, vedit: { c0: 'off' }, tedit: { R0_1_0: 'off' }, medit: { f0: 'off' }, fidAdd: [{ x: 1, y: 2 }],
    fid: { sides: 'both', pick: 2, d: 1.2 }, texts: [{ text: 'X', rail: 'b' }], out: 'odb' });
  const c = Panel.carry(s);
  assert.deepEqual([c.profile, c.method, c.frame, c.out, c.fid.sides, c.fid.d, c.vcut.angle, c.vcut.web], ['pcbway', 'milling', 'lr', 'odb', 'both', 1.2, 45, 0.4]);
  assert.equal(c.texts.length, 1);
  const d = Panel.defaults();
  assert.deepEqual([c.rows, c.cols, c.rot, c.gapX, c.vcut.thickness, c.fid.pick], [d.rows, d.cols, d.rot, null, null, 0]);
  assert.deepEqual([c.vedit, c.tedit, c.medit, c.fidAdd], [{}, {}, {}, []]);
  assert.deepEqual(Panel.carry(null), Panel.normalize(null));
});

test('panel.solid: a V-cut panel is one sheet, the whole panel, for the 3D view', () => {
  const M = board();
  // butted copies, no rails; then rails; then gaps and rails: the sheet is the whole panel
  for (const [rows, cols, gapX, gapY, frame] of [[1, 2, 0, 0, 'none'], [2, 2, 0, 0, 'tb'], [2, 2, 5, 5, 'tb']]) {
    const P = Panel.layout([0, 0, 40, 30], { profile: 'generic', method: 'vcut', rows, cols, gapX, gapY, frame }, opts.board);
    const S = PF.flatten(M, P, opts).panel.solid, tag = `${rows}x${cols} gap ${gapX} ${frame}`;
    assert.ok(S, 'a V-cut panel has a solid — ' + tag);
    assert.equal(S.rings.length, 0, 'no per-copy rings: the copies are inside the sheet — ' + tag);
    assert.deepEqual(S.rects, [[0, 0, P.w / k, P.h / k]], 'the sheet: the copies, the rails and every gap between them — ' + tag);
  }
  // a milled panel's material is its routed contour, so no solid is needed
  const R = Panel.layout([0, 0, 40, 30], { profile: 'generic', method: 'milling', rows: 1, cols: 2, frame: 'tb' }, opts.board);
  assert.equal(PF.flatten(M, R, opts).panel.solid, null);
});

test('the 3D panel keeps the material the router cannot reach (a strip in a gap wider than the bit)', () => {
  // a 6 mm gap between two copies with a 2 mm bit: a slot along each board edge
  // leaves a 2 mm strip standing in the middle of the gap. The 2D view shows it
  // (the bit's sweep is drawn at its true width); the 3D silhouette has to keep
  // it too, or the view claims a separation the router never makes.
  const M = board();
  const P = Panel.layout([0, 0, 40, 30], { profile: 'generic', method: 'vcut', rows: 1, cols: 2, gapX: 6, frame: 'none', rout: { bit: 2 } }, opts.board);
  assert.ok(P.routes && P.routes.slots.length >= 2, 'the gap is routed');
  const F = PF.flatten(M, P, opts);
  const B = require('../www/board3d-data.js');
  const regions = B.solidRegions(F.panel.solid, B.extract(F).regions);
  const at = B.regionTest(regions);
  const mid = (P.cols[0][1] + P.cols[1][0]) / 2;
  assert.ok(at(mid / k, 15 / k), 'the strip left in the gap is panel material in 3D');
  assert.ok(at(1 / k, 15 / k) && at((P.w - 1) / k, 15 / k), 'and so are the copies');
});

test('the copies are the seeds the 3D shape keeps, and the paint stops at a notched edge', () => {
  // an L-shaped board: the outline steps in from its box, so the box is not an edge
  const L = [[0, 0, 40, 0, 40, 10, 20, 10, 20, 30, 0, 30, 0, 0]];
  const bd = { copper: [], outline: L, fids: [] };
  const P = Panel.layout([0, 0, 40, 30], { profile: 'generic', method: 'vcut', rows: 1, cols: 2, frame: 'none' }, bd);
  const F = PF.flatten(board(), P, Object.assign({}, opts, { board: bd }));
  // the seeds: one outer ring per copy, the second moved to its cell
  assert.equal(F.panel.boards.rings.length, 2);
  const box = r => { const xs = r.filter((_, i) => i % 2 === 0), ys = r.filter((_, i) => i % 2 === 1); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; };
  const b0 = box(F.panel.boards.rings[0].map(v => v * k)), b1 = box(F.panel.boards.rings[1].map(v => v * k));
  assert.deepEqual(b0.map(v => +v.toFixed(6)), [0, 0, 40, 30]);
  assert.ok(Math.abs(b1[0] - 40) < 1e-6 && Math.abs(b1[2] - 80) < 1e-6);
  // the paint stops at the outline (the step), not at the box
  const paint = F.panel.paint;
  assert.ok(paint && paint.length === 1, 'a notched edge gives a paint line of its own');
  assert.equal(paint[0].length, 14, 'the seven corners of the L');
  // a board with no outline of its own has no separate paint line: the box is the edge
  const rect = { copper: [], outline: [], fids: [] };
  const R = Panel.layout([0, 0, 40, 30], { profile: 'generic', method: 'vcut', rows: 1, cols: 2, frame: 'none' }, rect);
  assert.equal(PF.flatten(board(), R, Object.assign({}, opts, { board: rect })).panel.paint, null);
});

test('an exact round cut-out is a drill hole in the 3D panel, not an outline loop', () => {
  const circle = []; for (let i = 0; i < 72; i++) { const a = -i / 72 * 2 * Math.PI; circle.push(20 + 2 * Math.cos(a), 15 + 2 * Math.sin(a)); } circle.closed = true;
  const cut = [18, 13, 22, 13, 22, 17, 18, 17]; cut.closed = true;
  const bd = Object.assign({}, opts.board, { outline: [opts.board.outline[0], circle], drills: [] });
  const P = Panel.layout([0, 0, 40, 30], { profile: 'generic', method: 'vcut', rows: 1, cols: 2, frame: 'tb' }, bd);
  assert.equal(P.circles.length, 1);
  const F = PF.flatten(board(), P, Object.assign({}, opts, { board: bd }));
  assert.equal(F.byLayer.BOARD.filter(it => it.panel && it.pts.length === 2 * 72 + 2).length, 0, 'no outline loop for the drilled circle');
  const drilled = F.byLayer.DRILL.filter(it => it.panel && Math.abs(it.r * 2 * k - 4) < 1e-6);
  assert.equal(drilled.length, P.boards.length);
  assert.ok(drilled.every(it => it.plated === false));
  // detection off: the circle is an outline loop again and no such drill hole is added
  const Q = Panel.layout([0, 0, 40, 30], { profile: 'generic', method: 'vcut', rows: 1, cols: 2, frame: 'tb', tool: { circles: false } }, bd);
  const G = PF.flatten(board(), Q, Object.assign({}, opts, { board: bd }));
  assert.equal(G.byLayer.BOARD.filter(it => it.panel && it.pts.length === 2 * 72 + 2).length, Q.boards.length);
  assert.equal(G.byLayer.DRILL.filter(it => it.panel && Math.abs(it.r * 2 * k - 4) < 1e-6).length, 0);
  assert.equal(Q.circlesFound.length, 1);
});

test('the flat panel carries the cut line, in the board frame, for the 3D view', () => {
  const M = board();
  const P = Panel.layout([0, 0, 40, 30], { profile: 'generic', method: 'vcut', rows: 2, cols: 2, frame: 'tb' }, opts.board);
  const F = PF.flatten(M, P, opts);
  const b = F.panel.srcBB, t = 1e-9;
  assert.equal(F.panel.clip.length, 1, 'a V-score panel cuts at the board box');
  assert.deepEqual(F.panel.clip[0].map(v => +v.toFixed(9)), [b[0], b[1], b[2], b[1], b[2], b[3], b[0], b[3]].map(v => +v.toFixed(9)));
  // a milled panel cuts at the routed outline: here the board outline loop, not just its box
  const Q = Panel.layout([0, 0, 40, 30], { profile: 'generic', method: 'milling', rows: 1, cols: 2, frame: 'tb' }, opts.board);
  const G = PF.flatten(M, Q, opts);
  assert.ok(G.panel.clip.length >= 1);
  const ring = G.panel.clip[0];
  assert.ok(ring.length >= 8);
  assert.ok(Math.abs(ring[0] * k - 0) < 0.05 && Math.abs(ring[1] * k - 0) < 0.05, 'the outline starts at the board corner, in model units');
});

test('the sheet holds the gap between the copies, not just the web between them', () => {
  // a 5 mm gap: the strip is laminate the router only partly removes, so it has
  // to be inside the 3D solid; the old copies-plus-web model left it outside
  const M = board();
  const P = Panel.layout([0, 0, 40, 30], { profile: 'generic', method: 'vcut', rows: 2, cols: 2, gapX: 5, gapY: 5, frame: 'tb' }, opts.board);
  const s = PF.flatten(M, P, opts).panel.solid;
  const B = require('../www/board3d-data.js');
  const at = B.regionTest(B.solidRegions(s, []));
  const gapX = (P.cols[0][1] + P.cols[1][0]) / 2, gapY = (P.rows[0][1] + P.rows[1][0]) / 2;
  assert.ok(at(gapX / k, 15 / k), 'the column gap');
  assert.ok(at(20 / k, gapY / k), 'the row gap');
  assert.ok(at(20 / k, 15 / k), 'a copy');
});
