'use strict';
// Multi-board panel export (www/panel-export-mixed.js): mixed designs are
// combined into one panel-coordinate board and written through the usual
// Gerber / ODB++ panel writers with one identity copy.
const test = require('node:test');
const assert = require('node:assert/strict');
const Panel = require('../www/panel.js');
const G = require('../www/gerber.js');
const PC = require('../www/panel-convert.js');
const PE = require('../www/panel-export.js');
const PMx = require('../www/panel-export-mixed.js');

const A = [
  { name: 'a-F_Cu.gbr', text: '%TF.FileFunction,Copper,L1,Top*%%FSLAX46Y46*%%MOMM*%%ADD10C,1*%D10*X5000000Y5000000D03*X25000000Y15000000D03*X15000000Y-30000000D03*M02*' },
  { name: 'a-B_Cu.gbr', text: '%TF.FileFunction,Copper,L2,Bot*%%FSLAX46Y46*%%MOMM*%%ADD10C,1*%D10*X5000000Y5000000D03*M02*' },
  { name: 'a-F_Mask.gbr', text: '%TF.FileFunction,Soldermask,Top*%%FSLAX46Y46*%%MOMM*%%ADD10C,1.1*%D10*X5000000Y5000000D03*M02*' },
  { name: 'a-Edge_Cuts.gbr', text: '%TF.FileFunction,Profile,NP*%%FSLAX46Y46*%%MOMM*%%ADD10C,0.1*%D10*X0Y0D02*X30000000Y0D01*X30000000Y20000000D01*X0Y20000000D01*X0Y0D01*M02*' },
  { name: 'a-PTH.drl', text: 'M48\nMETRIC,TZ\nT1C0.800\n%\nG90\nT1\nX5.0Y5.0\nM30\n' },
];
const B = [
  { name: 'b-F_Cu.gbr', text: '%TF.FileFunction,Copper,L1,Top*%%FSLAX46Y46*%%MOMM*%%ADD10C,0.8*%D10*X4000000Y4000000D03*X16000000Y11000000D03*M02*' },
  { name: 'b-Edge_Cuts.gbr', text: '%TF.FileFunction,Profile,NP*%%FSLAX46Y46*%%MOMM*%%ADD10C,0.1*%D10*X0Y0D02*X20000000Y0D01*X20000000Y15000000D01*X0Y15000000D01*X0Y0D01*M02*' },
  { name: 'b-PTH.drl', text: 'M48\nMETRIC,TZ\nT1C0.600\n%\nG90\nT1\nX4.0Y4.0\nM30\n' },
];
const entries = list => list.map(({ name, text }) => ({ name, text }));
const layout = (extra = {}) => Panel.layout({ a: [0, 0, 30, 20], b: [0, 0, 20, 15] }, Object.assign({
  profile: 'generic', method: 'vcut', frame: 'frame', gapX: 2, gapY: 2, rail: { t: 3, b: 3, l: 3, r: 3 }, fid: { sides: 'none' },
  members: [{ id: 'm0', design: 'a', copies: 2, rot: 0 }, { id: 'm1', design: 'b', copies: 1, rot: 90 }],
}, extra));
const designs = {
  a: { source: { kind: 'gerber', entries: entries(A) }, model: { units: 'mm' } },
  b: { source: { kind: 'gerber', entries: entries(B) }, model: { units: 'mm' } },
};
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, `${msg}: ${a} vs ${b}`);

test('mixed panel: merged board places each design copy and drops per-design off-board objects', () => {
  const P = layout();
  const M = PMx.mergeDesigns(designs, P, { name: 'mix' });
  const top = M.board.layers.find(L => L.kind === 'copper' && L.side === 'top');
  // a: (5,5),(25,15) at 0 and +32; b rotated 90 at x 64..79: (x,y) -> (79-y, x)
  const pts = top.objs.filter(o => o.t === 'pad').map(o => [o.x, o.y]).sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  assert.deepEqual(pts, [[8, 8], [28, 18], [40, 8], [60, 18], [71, 19], [78, 7]]);
  const drl = M.board.drills.find(d => d.plated);
  assert.deepEqual(drl.holes.map(h => [h.x, h.y]).sort((p, q) => p[0] - q[0]), [[8, 8], [40, 8], [78, 7]]);
  assert.ok(M.board.profile && M.board.profile.length === 3, 'one profile per copy');
  assert.ok(M.notes.some(n => /outside their own board box/.test(n)), 'off-board note');
});

test('mixed Gerber export: panel package holds all designs, V-scores, panel edge and one copy', () => {
  const P = layout();
  const M = PMx.mergeDesigns(designs, P, { name: 'mix' });
  const ge = PC.toGerber(M.board, { name: 'mix' });
  const P1 = PMx.flatPanel(P);
  const x = PE.exportGerber(ge, P1, { name: 'mix', source: 'mix', mixed: true, notes: M.notes });
  const by = Object.fromEntries(x.files.map(f => [f.name.split('/').pop(), f.data]));
  const top = G.parseGerber(by['mix-F_Cu.gbr'], 'top').items.filter(it => it.t === 'circ');
  assert.deepEqual(top.map(it => [it.cx, it.cy].join()).sort(), ['28,18', '40,8', '60,18', '71,19', '78,7', '8,8']);
  const drl = by['mix-PTH.drl']; 
  for (const s of ['X8.000Y8.000', 'X40.000Y8.000', 'X78.000Y7.000']) assert.ok(drl.includes(s), s);
  assert.match(by['mix-Vcut.gbr'], /%TF.FileFunction,Vcut\*%/);
  // panel edge is drawn around the whole panel on the outline and on copper
  assert.match(by['mix-Edge_Cuts.gbr'], new RegExp('X' + Math.round(P.w * 1e6) + 'Y'));
  assert.match(by['README.txt'], /mixed/);
  assert.ok(P1.boards.length === 1 && P1.srcBB[2] === P.w);
});

test('mixed ODB++ export: one child step in panel coordinates, panel step repeats it once', () => {
  const P = layout();
  const M = PMx.mergeDesigns(designs, P, { name: 'mix' });
  const J = PC.toOdb(M.board, { name: 'mix' });
  const P1 = PMx.flatPanel(P);
  const x = PE.exportOdb(J.files, P1, { name: 'mix', source: 'mix', step: J.step, mixed: true, notes: M.notes });
  const sdh = x.files.find(f => /steps\/panel\/stephdr$/.test(f.name));
  const stephdr = typeof sdh.data === 'string' ? sdh.data : new TextDecoder('latin1').decode(sdh.data);
  assert.equal((stephdr.match(/STEP-REPEAT/g) || []).length, 1);
  assert.match(stephdr, /NAME=PCB/);
  assert.match(stephdr, /ANGLE=0/);
  const featF = x.files.find(f => /steps\/pcb\/layers\/top\/features$/.test(f.name));
  const feat = typeof featF.data === 'string' ? featF.data : new TextDecoder('latin1').decode(featF.data);
  for (const s of ['P 8 8 ', 'P 40 8 ', 'P 71 19 ']) assert.ok(feat.includes(s), s);
  const notes = x.report.notes.join('\n');
  assert.doesNotMatch(notes, /cut at the/);
  const rdf = x.files.find(f => /user\/README\.txt$/.test(f.name));
  assert.match(typeof rdf.data === 'string' ? rdf.data : new TextDecoder('latin1').decode(rdf.data), /mixed/);
});

test('mixed assembly XY: each board gets only its own design parts, README maps boards to designs', () => {
  const P = layout();
  const P1 = PMx.flatPanel(P);
  const parts = [
    { design: 'a', ref: 'R1', value: '1k', pkg: 'R_0603', x: 5, y: 5, rot: 0, side: 'top' },
    { design: 'b', ref: 'R1', value: '2k', pkg: 'R_0805', x: 4, y: 4, rot: 90, side: 'bottom' },
  ];
  const A = PE.assemblyXY(P1, parts);
  assert.equal(A.mixed, true);
  assert.equal(A.copies, 3);
  assert.equal(A.placements, 3);
  const rows = A.rows.filter(r => r.board);
  assert.deepEqual(rows.map(r => [r.ref, r.board, r.design, r.value, r.side]), [
    ['R1_1', 1, 'a', '1k', 'top'],
    ['R1_2', 2, 'a', '1k', 'top'],
    ['R1_3', 3, 'b', '2k', 'bottom'],
  ]);
  // each row is the part transformed by its own board
  for (const r of rows) {
    const b = P.boards[r.board - 1], p = parts.find(q => q.design === b.design);
    assert.ok(Math.abs(r.x - (b.m[0] * p.x + b.m[2] * p.y + b.m[4])) < 1e-9);
    assert.ok(Math.abs(r.y - (b.m[1] * p.x + b.m[3] * p.y + b.m[5])) < 1e-9);
    assert.equal(r.rot, (p.rot + b.rot) % 360);
  }
  const M = PMx.mergeDesigns(designs, P, { name: 'mix' });
  const ge = PC.toGerber(M.board, { name: 'mix' });
  const x = PE.exportGerber(ge, P1, { name: 'mix', source: 'mix', mixed: true, notes: M.notes, parts, designNames: { a: 'Board A', b: 'Board B' } });
  const by = Object.fromEntries(x.files.map(f => [f.name.split('/').pop(), f.data]));
  const xy = by['mix-panel-xy.csv'];
  assert.ok(xy, 'Gerber zip has the mixed assembly XY');
  assert.equal(xy, A.csv);
  assert.match(xy, /"R1_1","1k","R_0603"/);
  assert.ok(!xy.includes('"R1_1","2k"'));
  assert.match(by['README.txt'], /Mixed panel: 2 designs; boards are numbered in panel order: Board A \(boards 1-2\), Board B \(board 3\)\./);
  assert.match(by['README.txt'], /Assembly XY \(pick and place\) is in mix-panel-xy\.csv: .* Each board carries only the parts of its own design/);
  assert.ok(x.report.written.some(([n, r]) => n === 'mix-panel-xy.csv' && /3 placements on 3 boards/.test(r)));
  assert.deepEqual(x.report.assembly, { parts: 2, copies: 3, fids: P.marks.fids.length, file: 'mix-panel-xy.csv', placements: 3 });
  const J = PC.toOdb(M.board, { name: 'mix' });
  const o = PE.exportOdb(J.files, P1, { name: 'mix', source: 'mix', step: J.step, mixed: true, notes: M.notes, parts, designNames: { a: 'Board A', b: 'Board B' } });
  const oxy = o.files.find(f => /user\/mix-panel-xy\.csv$/.test(f.name));
  assert.ok(oxy && oxy.data === A.csv, 'ODB++ job has the same mixed assembly XY');
});

test('mixed panel: fab drawing lists boards per design and balance copper is exported', () => {
  const P = layout({ balance: { on: true, zones: [{ where: 'rails', pattern: 'dot', size: 1, pitchX: 3, pitchY: 3 }] } });
  assert.ok(P.balance.features.length > 20, 'mixed layout has balance features');
  const M = PMx.mergeDesigns(designs, P, { name: 'mix' });
  const ge = PC.toGerber(M.board, { name: 'mix' });
  const P1 = PMx.flatPanel(P);
  const names = { a: 'Board A', b: 'Board B' };
  const x = PE.exportGerber(ge, P1, { name: 'mix', source: 'mix', mixed: true, notes: M.notes, designNames: names });
  const by = Object.fromEntries(x.files.map(f => [f.name.split('/').pop(), f.data]));
  const top = G.parseGerber(by['mix-F_Cu.gbr'], 'top').items.filter(it => it.t === 'circ');
  assert.equal(top.length, 6 + P.balance.counts.top, 'mixed copper flashes include the balance features');
  const pdfText = d => {
    const s = Buffer.isBuffer(d) ? d.toString('latin1') : d instanceof Uint8Array ? Buffer.from(d).toString('latin1') : String(d);
    return [...s.matchAll(/\(((?:\\.|[^\\)])*)\)/g)].map(m => m[1].replace(/\\([()\\])/g, '$1')).join(' ');
  };
  const txt = pdfText(by['mix-panel-fab.pdf']);
  assert.match(txt, /holding 3 boards of 2 designs/);
  assert.match(txt, /design 1 is Board A, boards 1-2; design 2 is Board B, board 3/);
  assert.match(txt, /Board A: 30 .* 20 mm, boards 1-2/);
  assert.match(txt, /Board B: 20 .* 15 mm, board 3/);
  assert.match(txt, /Boards 3 \(2 designs\)/);
  assert.match(txt, /Mixed panel: 2 designs; boards are numbered in panel order: Board A \(boards 1-2\), Board B \(board 3\)\./);
  assert.match(txt, /Copper balance:/);
  // the ODB++ job's drawing carries the same notes and copper
  const J = PC.toOdb(M.board, { name: 'mix' });
  const o = PE.exportOdb(J.files, P1, { name: 'mix', source: 'mix', step: J.step, mixed: true, notes: M.notes, designNames: names });
  const opdf = pdfText(o.files.find(f => /user\/mix-panel-fab\.pdf$/.test(f.name)).data);
  assert.match(opdf, /holding 3 boards of 2 designs/);
  assert.match(opdf, /Mixed panel: 2 designs; boards are numbered in panel order: Board A \(boards 1-2\), Board B \(board 3\)\./);
});

test('mixed panel: a mirrored member reflects its copper, drills and assembly angle', () => {
  const P = layout({ members: [
    { id: 'm0', design: 'a', copies: 1, rot: 0 },
    { id: 'm1', design: 'b', copies: 1, rot: 0, mir: true },
  ] });
  const M = PMx.mergeDesigns(designs, P, { name: 'mix' });
  const top = M.board.layers.find(L => L.kind === 'copper' && L.side === 'top');
  const pts = top.objs.filter(o => o.t === 'pad').map(o => [o.x, o.y]).sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  // a at x 3..33; b in its cell x 35..55, y 3..18, flipped left-right: (4,4)->(51,7), (16,11)->(39,14)
  assert.deepEqual(pts, [[8, 8], [28, 18], [39, 14], [51, 7]]);
  const drl = M.board.drills.find(d => d.plated);
  assert.ok(drl.holes.some(h => Math.abs(h.x - 51) < 1e-9 && Math.abs(h.y - 7) < 1e-9), 'the mirrored drill follows the pad');
  const A = PE.assemblyXY(PMx.flatPanel(P), [
    { ref: 'R1', design: 'b', x: 4, y: 11, rot: 30, side: 'top' },
    { ref: 'R2', design: 'a', x: 5, y: 5, rot: 20, side: 'top' },
  ]);
  assert.equal(A.rows.length, 2);
  const rb = A.rows.find(r => r.src === 'R1'), ra = A.rows.find(r => r.src === 'R2');
  assert.ok(Math.abs(rb.x - 51) < 1e-9 && Math.abs(rb.y - 14) < 1e-9, 'mirrored part position');
  assert.equal(rb.rot, 150, 'mirrored footprint: 180 - 30');
  assert.ok(Math.abs(ra.x - 8) < 1e-9 && ra.rot === 20, 'unmirrored member keeps its angle');
  // ODB++ carries the same reflected positions
  const J = PC.toOdb(M.board, { name: 'mix' });
  const topF = J.files.get('mix/steps/pcb/layers/top/features');
  const feat = typeof topF === 'string' ? topF : new TextDecoder('latin1').decode(topF);
  for (const s of ['P 51 7 ', 'P 39 14 ']) assert.ok(feat.includes(s), s);
});

test('converted geometry: a mirror flips arcs, pad angles and polygon angles', () => {
  const m = Panel.transformOf([0, 0, 20, 15], 0, 45, 10.5, true);
  const arc = PC.moveObj({ t: 'arc', x0: 10, y0: 0, x: 10, y: 6, cx: 10, cy: 3, cw: false, w: 0.2 }, m);
  assert.deepEqual([arc.x0, arc.y0, arc.x, arc.y, arc.cx, arc.cy], [45, 3, 45, 9, 45, 6]);
  assert.equal(arc.cw, true, 'a mirrored counter-clockwise arc is clockwise');
  const pad = PC.moveObj({ t: 'pad', x: 4, y: 4, rot: 30, ap: { s: 'r', w: 2, h: 1 } }, Panel.transformOf([0, 0, 20, 15], 0, 45, 10.5, true));
  assert.ok(Math.abs(pad.x - 51) < 1e-9 && Math.abs(pad.y - 7) < 1e-9);
  assert.equal(pad.rot, 150);
  const poly = PC.moveObj({ t: 'pad', x: 4, y: 4, rot: 0, ap: { s: 'p', d: 2, n: 5, a: 18, hole: 0 } }, Panel.transformOf([0, 0, 20, 15], 0, 45, 10.5, true));
  assert.equal(poly.ap.a, -18);
  assert.equal(poly.rot, 180);
});
