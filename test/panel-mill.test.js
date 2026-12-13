'use strict';
// Milled panels (P6): tabs, mouse bites and the routed contour (www/panel.js,
// www/panel-mill.js), and both writers (www/panel-export.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const G = require('../www/gerber.js');
const Panel = require('../www/panel.js');
const PM = require('../www/panel-mill.js');
const PE = require('../www/panel-export.js');

// An irregular board, 40 × 30 mm: a 6 × 8 mm notch in the right side, the
// bottom-right corner cut at 45°, the top-left corner rounded (r 6), and an
// inner cut-out. As the viewer hands it over: sampled flat point lists.
function irregular() {
  const pts = [5, 0, 35, 0, 40, 5, 40, 11, 34, 11, 34, 19, 40, 19, 40, 30, 6, 30];
  for (let i = 1; i < 18; i++) { const a = Math.PI / 2 + i / 18 * Math.PI / 2; pts.push(6 + 6 * Math.cos(a), 24 + 6 * Math.sin(a)); }
  pts.push(0, 24, 0, 0, 5, 0);
  return [pts, [15, 10, 22, 10, 22, 14, 15, 14, 15, 10]];
}
const BB = [0, 0, 40, 30];
const closedLoops = items => PM.chain(PM.fromPolylines(items.map(it => { const p = it.pts.slice(); p.closed = !!it.closed; return p; })), 0.005);

test('loops: chaining, area, arcs, inside', () => {
  const sq = PM.rectPrims([0, 0, 10, 10]).map(PM.reverse).reverse();
  const { loops, open } = PM.chain([sq[2], sq[0], PM.reverse(sq[3]), sq[1]]);
  assert.equal(loops.length, 1); assert.equal(open.length, 0);
  assert.ok(Math.abs(Math.abs(PM.area(loops[0])) - 100) < 1e-9);
  // a half disc: an arc and its diameter
  const half = [{ k: 'arc', x0: 10, y0: 0, x: -10, y: 0, cx: 0, cy: 0, cw: false }, { k: 'ln', x0: -10, y0: 0, x: 10, y: 0 }];
  assert.ok(Math.abs(PM.area(half) - Math.PI * 50) < 1e-9);
  const ix = PM.index(half);
  assert.ok(PM.inside(ix, 0, 5)); assert.ok(!PM.inside(ix, 0, -1)); assert.ok(!PM.inside(ix, 9, 9));
  assert.deepEqual(PM.hits(ix, 'y', 6).map(v => Math.round(v * 1e6) / 1e6), [-8, 8]);
  assert.deepEqual(PM.bboxOf(half[0]).map(v => Math.round(v * 1e9) / 1e9), [-10, 0, 10, 10]);
});

test('milled layout: tabs on straight edges only, closed contour, bites on board ends', () => {
  for (const [rows, cols, rot, altRot, frame] of [[2, 2, 0, false, 'tb'], [3, 2, 90, true, 'frame'], [2, 3, 270, false, 'lr']]) {
    const P = Panel.layout(BB, { profile: 'jlcpcb', method: 'milling', rows, cols, rot, altRot, frame }, { outline: irregular(), copper: [] });
    const M = P.mill, tag = rows + 'x' + cols + ' ' + rot + ' ' + frame;
    assert.ok(M.tabs.length > 0, tag);
    assert.equal(M.tabs.filter(t => t.uneven || t.missing).length, 0, tag + ': every tab found a straight stretch');
    // neighbours share their tabs; a tab never runs over the notch (x 34..40, y 11..19 in the board's frame)
    for (const t of M.tabs) for (const ci of [t.a, t.b]) if (ci >= 0) {
      const inv = Panel.invert(P.boards[ci].m), r = t.rect, c = Panel.mapBB(inv, r);
      assert.ok(!(c[2] > 34 + 0.01 && c[0] < 40 && c[3] > 11 + 0.01 && c[1] < 19 - 0.01) || c[0] >= 40 - 1e-6 || c[2] <= 34, tag + ' tab ' + t.id + ' over the notch');
    }
    assert.equal(M.contour.open.length, 0, tag + ': contour closes');
    // outer loop = panel outline; with a full frame it is the panel rectangle
    if (frame === 'frame') assert.ok(Math.abs(Math.abs(PM.area(M.contour.loops[M.contour.outer])) - P.w * P.h) < 1e-6, tag);
    // the cut-outs stay holes: one loop per copy of the inner slot (7 × 4 mm)
    assert.equal(M.contour.loops.filter(l => Math.abs(Math.abs(PM.area(l)) - 28) < 1e-6).length, P.boards.length, tag);
    // bites: n per board end; tabs to a rail have them on the board side only
    const MP = M.params;
    for (const t of M.tabs) assert.equal(t.bites.length, MP.n * (t.b >= 0 ? 2 : 1), tag + ' ' + t.id);
    // every hole sits in the board, its centre inset × d from the edge, the row spanning the tab
    for (const h of M.bites) {
      const [x, y] = Panel.apply(Panel.invert(P.boards[h.copy].m), h.x, h.y);
      const ix = PM.index(PM.chain(PM.fromPolylines(irregular().map((p, i) => Object.assign(p, { closed: i === 1 })))).loops.flat());
      assert.ok(PM.inside(ix, x, y), tag + ' hole inside its board');
    }
    const findings = P.findings.filter(f => /tab|bite|routed|held/i.test(f.text));
    assert.deepEqual(findings.map(f => f.text), [], tag);
  }
});

test('tab edits: remove, restore, shift; a copy without tabs is an error', () => {
  const s0 = { profile: 'jlcpcb', method: 'milling', rows: 1, cols: 2, frame: 'none' };
  let P = Panel.layout(BB, s0, { outline: irregular() });
  const ids = P.mill.tabs.map(t => t.id);
  assert.deepEqual(ids, ['R0_0_0', 'R0_0_1']);
  let s = Panel.editTab(s0, 'R0_0_0', 'toggle');
  P = Panel.layout(BB, s, { outline: irregular() });
  assert.equal(P.mill.tabs.find(t => t.id === 'R0_0_0').off, true);
  assert.ok(P.findings.some(f => /has 1 tab on its right side/.test(f.text)));
  s = Panel.editTab(s, 'R0_0_1', 'toggle');
  P = Panel.layout(BB, s, { outline: irregular() });
  assert.equal(P.findings.filter(f => f.level === 'error' && /held by no tab/.test(f.text)).length, 2);
  s = Panel.editTab(Panel.editTab(s, 'R0_0_1', 'toggle'), 'R0_0_0', 'reset');
  s = Panel.editTab(s, 'R0_0_0', { shift: -1.5 });
  P = Panel.layout(BB, s, { outline: irregular() });
  const t = P.mill.tabs.find(q => q.id === 'R0_0_0');
  assert.ok(t.moved && Math.abs(t.v - (t.nominal - 1.5)) < 1e-9);
  // dragged onto the notch's corner (y 11): the edge is no longer straight there
  s = Panel.editTab(s0, 'R0_0_0', { shift: 11 - 7.5 });
  P = Panel.layout(BB, s, { outline: irregular() });
  assert.ok(P.mill.tabs.find(q => q.id === 'R0_0_0').uneven);
  assert.ok(P.findings.some(f => /not straight across it/.test(f.text)));
});

test('a tab is never narrower than the gap it bridges', () => {
  // No mouse bites, 2 mm under and 2.5 mm between the copies: a 2 mm tab in a
  // 2.5 mm channel would leave 0.25 mm strips beside it that a 2 mm bit cannot
  // cut away (the "piece left in the toolpath"). The tab grows to the gap.
  const P = Panel.layout(BB, { profile: 'jlcpcb', method: 'milling', rows: 2, cols: 2, gapX: 2, gapY: 2.5, mill: { n: 0 } }, { outline: irregular() });
  const MP = P.mill.params;
  assert.equal(MP.gap, 2.5);
  assert.equal(MP.w, 2.5, 'the tab spans the wider gap');
  assert.equal(MP.wSet, 2, 'the setting itself is untouched');
  for (const t of P.mill.tabs) if (t.rect) {
    const across = t.axis === 'x' ? t.rect[3] - t.rect[1] : t.rect[2] - t.rect[0];
    assert.ok(across >= 2.5 - 1e-6, t.id + ' spans the gap');
  }
  assert.ok(P.findings.some(f => /cannot be cut away/.test(f.text)), 'the gap wider than the bit is reported');
});

test('milling checks: bite sizes, copper near the bites, no outline', () => {
  let P = Panel.layout(BB, { profile: 'jlcpcb', method: 'milling', rows: 1, cols: 2, mill: { d: 0.4, spacing: 0.2, n: 3, tabW: 1.5 } }, { outline: irregular() });
  const t = P.findings.map(f => f.text).join('\n');
  assert.match(t, /Mouse-bite holes of 0\.4 mm are below/);
  assert.match(t, /spacing 0\.2 mm .* below/);
  assert.match(t, /3 mouse-bite holes per tab; JLCPCB asks for 5/);
  assert.match(t, /Tabs are 1\.5 mm wide/);
  // copper 0.3 mm inside the right edge, across the tabs' stretch
  P = Panel.layout(BB, { profile: 'jlcpcb', method: 'milling', rows: 1, cols: 2 }, { outline: irregular(), copper: [[39.4, 0, 39.7, 30]] });
  assert.ok(P.findings.some(f => /Copper .* mouse-bite hole of copy 1/.test(f.text)));
  // without an outline: the bounding box, said so
  P = Panel.layout(BB, { profile: 'jlcpcb', method: 'milling', rows: 1, cols: 2 }, null);
  assert.ok(P.mill.rect && P.findings.some(f => /no closed outline/.test(f.text)) && P.mill.contour.open.length === 0);
  // fill() stays quick: no tabs while it searches
  assert.ok(Panel.fill(BB, { profile: 'jlcpcb', method: 'milling' }).count > 1);
});

// Gerber: an outline with true arcs (rounded corners, r 3) and a notch.
const fmt = v => Math.round(v * 1e6);
const XY = (x, y) => 'X' + fmt(x) + 'Y' + fmt(y);
const EDGE = ['%FSLAX46Y46*%', '%MOMM*%', '%TF.FileFunction,Profile,NP*%', '%ADD10C,0.100000*%', 'D10*', 'G75*',
  XY(3, 0) + 'D02*', 'G01*', XY(37, 0) + 'D01*', 'G03*', XY(40, 3) + 'I0J' + fmt(3) + 'D01*', 'G01*', XY(40, 11) + 'D01*', XY(34, 11) + 'D01*', XY(34, 19) + 'D01*', XY(40, 19) + 'D01*',
  XY(40, 27) + 'D01*', 'G03*', XY(37, 30) + 'I' + fmt(-3) + 'J0D01*', 'G01*', XY(3, 30) + 'D01*', 'G03*', XY(0, 27) + 'I0J' + fmt(-3) + 'D01*', 'G01*', XY(0, 3) + 'D01*',
  'G03*', XY(3, 0) + 'I' + fmt(3) + 'J0D01*', 'M02*'].join('\n') + '\n';
const CU = ['%FSLAX46Y46*%', '%MOMM*%', '%TF.FileFunction,Copper,L1,Top*%', '%ADD10C,1.000000*%', 'D10*', XY(10, 10) + 'D03*', XY(20, 20) + 'D03*', 'M02*'].join('\n') + '\n';
const PTH = ['M48', 'METRIC', 'T1C0.800', '%', 'T1', 'X10.000Y10.000', 'X20.000Y20.000', 'M30'].join('\n') + '\n';
const kit = () => [{ name: 'm-Edge_Cuts.gbr', text: EDGE }, { name: 'm-F_Cu.gbr', text: CU }, { name: 'm-PTH.drl', text: PTH }];
// the same outline plus a true circle routed on the board edge (a 4 mm cut-out at 20,15)
const EDGE_C = EDGE.replace('M02*\n', XY(20, 13) + 'D02*\nG03*\n' + XY(20, 13) + 'I0J' + fmt(2) + 'D01*\nM02*\n');
const kitC = () => [{ name: 'c-Edge_Cuts.gbr', text: EDGE_C }, { name: 'c-F_Cu.gbr', text: CU }, { name: 'c-PTH.drl', text: PTH }];

test('Gerber export of a milled panel: routed contour with the source arcs, bites in the NPTH file', () => {
  const d0 = G.buildDesign(kit());
  const outline = d0.items.filter(it => it.L === 'BOARD').map(it => { const p = it.pts.slice(); p.closed = !!it.closed; return p; });
  const P = Panel.layout([0, 0, 40, 30], { profile: 'jlcpcb', method: 'milling', rows: 2, cols: 2, rot: 90, frame: 'frame', tool: { plated: false } }, { outline });
  assert.equal(P.mill.contour.open.length, 0);
  const x = PE.exportGerber(kit(), P, { name: 'm', source: 'm' });
  const by = Object.fromEntries(x.files.map(f => [f.name.split('/').pop(), f.data]));
  const edge = by['m-Edge_Cuts.gbr'];
  assert.match(edge, /%TA.AperFunction,Profile\*%/);
  // true arcs survive: a quarter circle of r 3 in G02/G03 form, no sampled points
  assert.ok((edge.match(/I-?\d+J-?\d+D01\*/g) || []).length >= 4 * P.boards.length, 'arcs written as arcs');
  // the source's own outline strokes are replaced by the contour (no double edge)
  const back = G.buildDesign([{ name: 'm-Edge_Cuts.gbr', text: edge }]);
  const { loops, open } = closedLoops(back.items.filter(it => it.L === 'BOARD'));
  assert.equal(open.length, 0, 'every piece of the reloaded outline closes');
  assert.equal(loops.length, P.mill.contour.loops.length);
  // the same shape as the preview's contour, area for area (arcs sampled by the viewer: within 0.05 mm²)
  const areas = L => L.map(l => Math.abs(PM.area(l))).sort((a, b) => a - b);
  areas(loops).forEach((a, i) => assert.ok(Math.abs(a - areas(P.mill.contour.loops)[i]) < 0.05, `loop ${i}: ${a} vs ${areas(P.mill.contour.loops)[i]}`));
  // the outer loop is the panel edge (full frame)
  assert.ok(Math.abs(Math.max(...areas(loops)) - P.w * P.h) < 1e-6);
  // mouse bites and the non-plated tooling holes in a new NPTH file
  const npth = G.parseExcellon(by['m-NPTH.drl'], 'm-NPTH.drl', false).items;
  assert.equal(npth.length, P.mill.bites.length + P.marks.tools.length);
  const bites = npth.filter(it => Math.abs(it.r * 2 - P.mill.params.d) < 1e-6);
  assert.equal(bites.length, P.mill.bites.length);
  assert.ok(!x.report.dropped['m-Edge_Cuts.gbr'], 'replaced edge strokes are not reported as left out');
  assert.match(by['README.txt'], /Milled: 2 mm routed slots, \d+ tabs of 4\.4 mm\nMouse bites: 5 holes Ø0\.6 mm/);
  assert.match(by['m-panel-drawing.svg'], /Tabs \(centre/);
  const pdf = by['m-panel-fab.pdf'];
  assert.match(pdf, /^%PDF-1\.4\n[\s\S]*%%EOF\n$/);
  assert.ok(pdf.includes('(MILLING)') && pdf.includes('(T1)') && !pdf.includes('(V-SCORING)'));
  // copper and drills: four copies each, nothing dropped
  const d = G.buildDesign(x.files.filter(f => /\.(gbr|drl)$/.test(f.name)).map(f => ({ name: f.name, text: f.data })));
  assert.equal(d.items.filter(it => it.L === 1 && it.t === 'circ' && Math.abs(it.r - 0.5) < 1e-9 && !/Fiducial/.test(it.fn || '')).length, 2 * P.boards.length);
});

test('ODB++ export of a milled panel: profile island with holes and arcs, bites on the drill layer', () => {
  const L = (row, type, name, extra = '') => `LAYER {\n    ROW=${row}\n    CONTEXT=BOARD\n    TYPE=${type}\n    NAME=${name}\n${extra}}\n`;
  const matrix = 'STEP {\n    COL=1\n    NAME=PCB\n}\n\n' + [L(1, 'SOLDER_MASK', 'SMT'), L(2, 'SIGNAL', 'TOP'), L(3, 'SIGNAL', 'BOT'), L(4, 'DRILL', 'DRILL', '    START_NAME=TOP\n    END_NAME=BOT\n')].join('\n');
  const prof = 'UNITS=MM\nS P 0\nOB 3 0 I\nOS 37 0\nOC 40 3 37 3 N\nOS 40 11\nOS 34 11\nOS 34 19\nOS 40 19\nOS 40 27\nOC 37 30 37 27 N\nOS 3 30\nOC 0 27 3 27 N\nOS 0 3\nOC 3 0 3 3 N\nOE\nSE\n';
  const src = new Map([['job/matrix/matrix', matrix], ['job/misc/info', 'UNITS=MM\n'], ['job/steps/pcb/stephdr', 'UNITS=MM\nX_DATUM=0\nY_DATUM=0\n'], ['job/steps/pcb/profile', prof],
    ['job/steps/pcb/layers/top/features', 'UNITS=MM\n$0 r500\nP 5 5 0 P 0 0\n']]);
  const loops = PE.odbLoops(prof, 1);
  assert.equal(loops.length, 1);
  assert.equal(loops[0].filter(p => p.k === 'arc').length, 4);
  const outline = [PM.sample(loops[0])];
  outline[0].closed = true;
  const P = Panel.layout([0, 0, 40, 30], { profile: 'generic', method: 'milling', rows: 2, cols: 2, frame: 'tb' }, { outline });
  const x = PE.exportOdb(src, P, { name: 'demo', source: 'demo' });
  const f = new Map(x.files.map(e => [e.name, typeof e.data === 'string' ? e.data : new TextDecoder('latin1').decode(e.data)]));
  const pf = f.get('demo-panel/steps/panel/profile');
  assert.equal((pf.match(/^OB .* I$/mg) || []).length, 1, 'one island');
  assert.equal((pf.match(/^OB .* H$/mg) || []).length, P.mill.contour.loops.length - 1, 'slots as holes');
  assert.ok((pf.match(/^OC /mg) || []).length >= 4 * P.boards.length - 4, 'arcs stay arcs');
  // read back the way the exporter reads a profile: same loops, the island clockwise
  const back = PE.odbLoops(pf, 1);
  assert.equal(back.length, P.mill.contour.loops.length);
  const isl = back.reduce((a, l) => (Math.abs(PM.area(l)) > Math.abs(PM.area(a)) ? l : a));
  assert.ok(PM.area(isl) < 0, 'island clockwise');
  for (const l of back) if (l !== isl) assert.ok(PM.area(l) > 0, 'hole counter-clockwise');
  // bites (non-plated) and tooling holes on the drill layer, both tools listed
  const drill = f.get('demo-panel/steps/panel/layers/drill/features');
  assert.equal((drill.match(/^P /mg) || []).length, P.mill.bites.length + P.marks.tools.length);
  assert.equal((f.get('demo-panel/steps/panel/layers/drill/tools').match(/TOOLS \{/g) || []).length, 2);
  // no V-score layer on a milled panel
  assert.ok(!PE.odbMatrix(f.get('demo-panel/matrix/matrix')).layers.some(l => l.NAME === 'VSCORE'));
  assert.match(f.get('demo-panel/user/README.txt'), /routed contour/);
});

test('an outline with gaps is closed with straight lines, and said so', () => {
  // a 40 × 30 board whose top-right corner stroke (a 45° chamfer) is missing, drawn as loose strokes
  const pl = (...p) => p;
  const outline = [pl(0, 0, 40, 0), pl(40, 0, 40, 26), pl(36, 30, 0, 30), pl(0, 30, 0, 0)];
  const E = PM.edgeLoops(PM.fromPolylines(outline), [0, 0, 40, 30]);
  assert.equal(E.loops.length, 1);
  assert.deepEqual(E.bridges.map(v => Math.round(v * 1e6) / 1e6), [Math.round(Math.hypot(4, 4) * 1e6) / 1e6]);
  assert.ok(Math.abs(Math.abs(PM.area(E.loops[0])) - (1200 - 8)) < 1e-9);
  const P = Panel.layout([0, 0, 40, 30], { profile: 'jlcpcb', method: 'milling', rows: 1, cols: 2 }, { outline });
  assert.ok(P.findings.some(f => /outline has 1 gap \(largest 5\.66 mm\)/.test(f.text)));
  assert.equal(P.mill.tabs.filter(t => t.missing).length, 0);
  assert.equal(P.mill.contour.open.length, 0);
  // a gap wider than a quarter of the short side stays open: no invented edge
  const far = PM.edgeLoops(PM.fromPolylines([pl(0, 0, 40, 0), pl(40, 0, 40, 10), pl(40, 30, 0, 30), pl(0, 30, 0, 0)]), [0, 0, 40, 30]);
  assert.equal(far.loops.length, 0);
});

test('an exact round cut-out is detected, drilled with its own tool and kept out of the router data', () => {
  const outer = [0, 0, 40, 0, 40, 30, 0, 30]; outer.closed = true;
  const hole = []; for (let i = 0; i < 72; i++) { const a = -i / 72 * 2 * Math.PI; hole.push(20 + 2 * Math.cos(a), 15 + 2 * Math.sin(a)); } hole.closed = true;
  const B = { copper: [], outline: [outer, hole] };
  const S = { profile: 'jlcpcb', method: 'milling', rows: 1, cols: 1, frame: 'none' };
  const P = Panel.layout([0, 0, 40, 30], S, B);
  assert.equal(P.circles.length, 1);
  assert.deepStrictEqual(P.circleTools, [{ d: 4, plated: false }]);
  assert.equal(P.holes.length, 1);
  // the routed contour is the outer edge only: the hole is drilled later, not routed
  assert.equal(P.mill.contour.loops.length, 1);
  assert.equal(P.mill.tabs.length, 0);
  // turning the detection off puts the hole back into the routed contour
  const Q = Panel.layout([0, 0, 40, 30], Object.assign({}, S, { tool: { circles: false } }), B);
  assert.equal(Q.circles.length, 0);
  assert.equal(Q.circlesFound.length, 1);
  assert.equal(Q.mill.contour.loops.length, 2);
});

test('Gerber export: round cut-outs leave the outline and get an NPTH tool per diameter; plated works too', () => {
  const d0 = G.buildDesign(kitC());
  const outline = d0.items.filter(it => it.L === 'BOARD').map(it => { const p = it.pts.slice(); p.closed = !!it.closed; return p; });
  const P = Panel.layout([0, 0, 40, 30], { profile: 'generic', method: 'vcut', rows: 1, cols: 1, frame: 'none' }, { copper: [], outline });
  assert.equal(P.circles.length, 1);
  assert.equal(P.routes.skipped.newDrilled, 1, 'the circle is not a router section');
  assert.ok(!P.routes.slots.some(q => q.pts.some((v, i) => i % 2 === 0 && Math.hypot(v - 20, q.pts[i + 1] - 15) < 2.5)), 'no slot around the drilled circle');
  const x = PE.exportGerber(kitC(), P, { name: 'c' });
  const by = Object.fromEntries(x.files.map(f => [f.name.split('/').pop(), f.data]));
  // a new non-plated drill file with the circle as a hit and a tool of its own
  assert.ok(by['c-NPTH.drl'], 'NPTH file created');
  assert.match(by['c-NPTH.drl'], /T1C4\.000/);
  const npth = G.parseExcellon(by['c-NPTH.drl'], 'c-NPTH.drl', false).items;
  assert.equal(npth.length, 1);
  assert.ok(Math.abs(npth[0].cx - 20) < 1e-6 && Math.abs(npth[0].cy - 15) < 1e-6 && Math.abs(2 * npth[0].r - 4) < 1e-9);
  // the outline no longer draws that circle (the panel edge replaces the straight sides)
  const back = G.buildDesign([{ name: 'c-Edge_Cuts.gbr', text: by['c-Edge_Cuts.gbr'] }]);
  const circles = back.items.filter(it => it.L === 'BOARD' && it.bb && it.bb[0] > 17 && it.bb[2] < 23 && it.bb[1] > 12 && it.bb[3] < 18);
  assert.equal(circles.length, 0, 'the drilled circle is not drawn on the outline');
  assert.match(by['README.txt'], /Round holes: 1 exact circular cut-out and 0 semicircular edge half-holes in the board outline were drilled: Ø4 mm non-plated/);
  // plated: the hit moves to the PTH file and a copper ring + mask opening are added
  const Pp = Panel.layout([0, 0, 40, 30], { profile: 'generic', method: 'vcut', rows: 1, cols: 1, frame: 'none', tool: { tools: { '4': true } } }, { copper: [], outline });
  assert.deepStrictEqual(Pp.circleTools, [{ d: 4, plated: true }]);
  const y = PE.exportGerber(kitC(), Pp, { name: 'c' });
  const byP = Object.fromEntries(y.files.map(f => [f.name.split('/').pop(), f.data]));
  assert.ok(!byP['c-NPTH.drl'], 'nothing non-plated to add');
  assert.match(byP['c-PTH.drl'], /T2C4\.000/);
  const pth = G.parseExcellon(byP['c-PTH.drl'], 'c-PTH.drl', true).items;
  assert.equal(pth.filter(h => Math.abs(2 * h.r - 4) < 1e-9).length, 1);
  const cu = G.buildDesign([{ name: 'c-F_Cu.gbr', text: byP['c-F_Cu.gbr'] }]);
  assert.ok(cu.items.some(it => it.t === 'circ' && Math.abs(it.cx - 20) < 1e-6 && Math.abs(it.cy - 15) < 1e-6 && Math.abs(2 * it.r - 4.6) < 1e-6), 'copper ring at the plated hole');
});

test('ODB++ export: the drilled circle leaves the child profile and gets its own tool on the panel drill layer', () => {
  const L = (row, type, name, extra = '') => `LAYER {\n    ROW=${row}\n    CONTEXT=BOARD\n    TYPE=${type}\n    NAME=${name}\n${extra}}\n`;
  const matrix = 'STEP {\n    COL=1\n    NAME=PCB\n}\n\n' + [L(1, 'SOLDER_MASK', 'SMT'), L(2, 'SIGNAL', 'TOP'), L(3, 'SIGNAL', 'BOT'), L(4, 'DRILL', 'DRILL', '    START_NAME=TOP\n    END_NAME=BOT\n')].join('\n');
  const prof = 'UNITS=MM\nS P 0\nOB 0 0 I\nOS 40 0\nOS 40 30\nOS 0 30\nOE\nOB 20 17 I\nOC 22 15 20 15 N\nOC 20 13 20 15 N\nOC 18 15 20 15 N\nOC 20 17 20 15 N\nOE\nSE\n';
  const src = () => new Map([['job/matrix/matrix', matrix], ['job/misc/info', 'UNITS=MM\n'], ['job/steps/pcb/stephdr', 'UNITS=MM\nX_DATUM=0\nY_DATUM=0\n'], ['job/steps/pcb/profile', prof],
    ['job/steps/pcb/layers/top/features', 'UNITS=MM\n$0 r500\nP 5 5 0 P 0 0\n']]);
  const outline = PE.odbLoops(prof, 1).map(l => { const p = PM.sample(l, Math.PI / 36); p.closed = true; return p; });
  const S = { profile: 'generic', method: 'vcut', rows: 1, cols: 1, frame: 'none' };
  const P = Panel.layout([0, 0, 40, 30], S, { copper: [], outline });
  assert.equal(P.circles.length, 1);
  const x = PE.exportOdb(src(), P, { name: 'demo', source: 'demo' });
  const f = new Map(x.files.map(e => [e.name, typeof e.data === 'string' ? e.data : new TextDecoder('latin1').decode(e.data)]));
  const child = f.get('demo-panel/steps/pcb/profile');
  assert.equal((child.match(/^OB /mg) || []).length, 1, 'only the board outline is left in the child profile');
  assert.ok(!(child.match(/^OC /mg) || []).length, 'the circle arcs are gone');
  const drill = f.get('demo-panel/steps/panel/layers/drill/features');
  assert.equal((drill.match(/^P /mg) || []).length, 1, 'one non-plated hit on the panel');
  assert.match(drill, /P 20 15 \d+ P 0 0/);
  assert.match(drill, /;0=1,1=4/, '.drill non_plated, .pad_usage tooling_hole');
  assert.match(f.get('demo-panel/steps/panel/layers/drill/tools'), /DRILL_SIZE=4000/);
  assert.match(f.get('demo-panel/steps/panel/layers/drill/tools'), /TYPE=NON_PLATED/);
  assert.match(f.get('demo-panel/user/README.txt'), /Round holes: 1 exact circular cut-out and 0 semicircular edge half-holes from the board outline were drilled: Ø4 mm non-plated/);
  // plated: a copper ring and mask opening on the panel's outer layers
  const Pp = Panel.layout([0, 0, 40, 30], Object.assign({}, S, { tool: { tools: { '4': true } } }), { copper: [], outline });
  const y = PE.exportOdb(src(), Pp, { name: 'demo', source: 'demo' });
  const g = new Map(y.files.map(e => [e.name, typeof e.data === 'string' ? e.data : new TextDecoder('latin1').decode(e.data)]));
  assert.match(g.get('demo-panel/steps/panel/layers/top/features'), /r4600/);
  assert.match(g.get('demo-panel/steps/panel/layers/smt/features'), /r4700/);
  assert.match(g.get('demo-panel/steps/panel/layers/drill/tools'), /TYPE=PLATED/);
});

test('Gerber export: a semicircular edge half-hole is drilled and the outline gets a chord', () => {
  const EDGE_H = ['%FSLAX46Y46*%', '%MOMM*%', '%TF.FileFunction,Profile,NP*%', '%ADD10C,0.100000*%', 'D10*', 'G75*',
    XY(0, 0) + 'D02*', 'G01*', XY(0, 13) + 'D01*', 'G03*', XY(0, 17) + 'I0J' + fmt(2) + 'D01*', 'G01*', XY(0, 30) + 'D01*',
    XY(40, 30) + 'D01*', XY(40, 0) + 'D01*', XY(0, 0) + 'D01*', 'M02*'].join('\n') + '\n';
  const kitH = () => [{ name: 'h-Edge_Cuts.gbr', text: EDGE_H }, { name: 'h-F_Cu.gbr', text: CU }];
  const d0 = G.buildDesign(kitH());
  const outline = d0.items.filter(it => it.L === 'BOARD').map(it => { const p = it.pts.slice(); p.closed = !!it.closed; return p; });
  const P = Panel.layout([0, 0, 40, 30], { profile: 'generic', method: 'vcut', rows: 1, cols: 1, frame: 'lr', rail: { l: 5, r: 5 } }, { copper: [], outline });
  assert.equal(P.edgeHolesFound.length, 1);
  assert.equal(P.edgeHits.length, 1);
  assert.equal(P.edgeHits[0].d, 4);
  const x = PE.exportGerber(kitH(), P, { name: 'h' });
  const by = Object.fromEntries(x.files.map(f => [f.name.split('/').pop(), f.data]));
  assert.ok(by['h-NPTH.drl']);
  assert.match(by['h-NPTH.drl'], /T2C4\.000/);
  const npth = G.parseExcellon(by['h-NPTH.drl'], 'h-NPTH.drl', false).items;
  assert.ok(npth.some(h => Math.abs(h.cx - 5) < 1e-6 && Math.abs(h.cy - 15) < 1e-6 && Math.abs(2 * h.r - 4) < 1e-9));
  // the notch arc is gone and a chord runs along the board edge (x = 5, the rail is 5 mm)
  assert.ok(!/I0J2000000D01\*/.test(by['h-Edge_Cuts.gbr']), 'the notch arc is not written');
  assert.match(by['h-Edge_Cuts.gbr'], /X5000000Y13000000D02\*\nX5000000Y17000000D01\*/);
  assert.match(by['README.txt'], /semicircular edge half-hole .* were drilled/);
});

test('ODB++ export: a safe edge half-hole becomes a chord in the child profile and a panel drill tool', () => {
  const L = (row, type, name, extra = '') => `LAYER {\n    ROW=${row}\n    CONTEXT=BOARD\n    TYPE=${type}\n    NAME=${name}\n${extra}}\n`;
  const matrix = 'STEP {\n    COL=1\n    NAME=PCB\n}\n\n' + [L(1, 'SOLDER_MASK', 'SMT'), L(2, 'SIGNAL', 'TOP'), L(3, 'SIGNAL', 'BOT'), L(4, 'DRILL', 'DRILL', '    START_NAME=TOP\n    END_NAME=BOT\n')].join('\n');
  const prof = 'UNITS=MM\nS P 0\nOB 0 0 I\nOS 0 13\nOC 0 17 0 15 N\nOS 0 30\nOS 40 30\nOS 40 0\nOE\nSE\n';
  const src = () => new Map([['job/matrix/matrix', matrix], ['job/misc/info', 'UNITS=MM\n'], ['job/steps/pcb/stephdr', 'UNITS=MM\nX_DATUM=0\nY_DATUM=0\n'], ['job/steps/pcb/profile', prof],
    ['job/steps/pcb/layers/top/features', 'UNITS=MM\n$0 r500\nP 5 5 0 P 0 0\n']]);
  const outline = PE.odbLoops(prof, 1).map(l => { const p = PM.sample(l, Math.PI / 36); p.closed = true; return p; });
  const P = Panel.layout([0, 0, 40, 30], { profile: 'generic', method: 'vcut', rows: 1, cols: 1, frame: 'lr', rail: { l: 5, r: 5 } }, { copper: [], outline });
  assert.equal(P.edgeHolesGlobal.length, 1);
  const x = PE.exportOdb(src(), P, { name: 'demo', source: 'demo' });
  const f = new Map(x.files.map(e => [e.name, typeof e.data === 'string' ? e.data : new TextDecoder('latin1').decode(e.data)]));
  const child = f.get('demo-panel/steps/pcb/profile');
  assert.ok(!/^OC /m.test(child), 'the notch arc is replaced by a straight chord');
  assert.match(child, /OS 0 13\nOS 0 17/);
  const drill = f.get('demo-panel/steps/panel/layers/drill/features');
  assert.match(drill, /P 5 15 \d+ P 0 0/);
  assert.match(f.get('demo-panel/steps/panel/layers/drill/tools'), /DRILL_SIZE=4000/);
  assert.match(f.get('demo-panel/user/README.txt'), /semicircular edge half-hole .* were drilled/);
});

test('Gerber export: a half-hole on a section that is routed anyway gets no drill hit', () => {
  // left edge: straight, a 4 mm half-hole at y=12, then a step in to x=2;
  // the router must cut one section, so the hole is skipped as a drill
  const EDGE_S = ['%FSLAX46Y46*%', '%MOMM*%', '%TF.FileFunction,Profile,NP*%', '%ADD10C,0.100000*%', 'D10*', 'G75*',
    XY(0, 0) + 'D02*', 'G01*', XY(0, 10) + 'D01*', 'G03*', XY(0, 14) + 'I0J' + fmt(2) + 'D01*', 'G01*',
    XY(2, 16) + 'D01*', XY(2, 30) + 'D01*', XY(40, 30) + 'D01*', XY(40, 0) + 'D01*', XY(0, 0) + 'D01*', 'M02*'].join('\n') + '\n';
  const kitS = () => [{ name: 's-Edge_Cuts.gbr', text: EDGE_S }, { name: 's-F_Cu.gbr', text: CU }];
  const d0 = G.buildDesign(kitS());
  const outline = d0.items.filter(it => it.L === 'BOARD').map(it => { const p = it.pts.slice(); p.closed = !!it.closed; return p; });
  const P = Panel.layout([0, 0, 40, 30], { profile: 'generic', method: 'vcut', rows: 1, cols: 1, frame: 'lr', rail: { l: 5, r: 5 } }, { copper: [], outline });
  assert.equal(P.edgeHolesFound.length, 1);
  assert.equal(P.edgeHolesSkipped.size, 1);
  assert.equal(P.edgeHits.length, 0);
  assert.equal(P.holes.length, 0);
  assert.equal(P.circleTools.length, 0);
  assert.equal(P.routes.slots.length, 1, 'the section is routed');
  const x = PE.exportGerber(kitS(), P, { name: 's' });
  const by = Object.fromEntries(x.files.map(f => [f.name.split('/').pop(), f.data]));
  assert.ok(!/C4\.000/.test(by['s-NPTH.drl'] || ''), 'no 4 mm drill tool for the skipped hole');
  assert.ok(by['s-Mill.gbr'], 'the router slot is still written');
  assert.match(by['s-Edge_Cuts.gbr'], /I0J2000000D01\*/, 'the notch arc is kept for the router');
  assert.ok(P.findings.some(f => /skipped because the edge section it sits on is routed anyway/.test(f.text)));
});
