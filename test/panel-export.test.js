'use strict';
// Panel export, route A (www/panel-export.js): Gerber and Excellon written once
// per copy must read back, through the viewer's own parser, as the source
// objects moved by each copy's transform.
const test = require('node:test');
const assert = require('node:assert/strict');
const G = require('../www/gerber.js');
const Panel = require('../www/panel.js');
const PE = require('../www/panel-export.js');
const A = require('../www/archive.js');

// bounding boxes of a parsed image, sorted, rounded to 1 µm
const boxes = items => items.map(it => it.bb.map(v => Math.round(v * 1000) / 1000).map(v => (v === 0 ? 0 : v)).join(',') + (it.neg ? ' neg' : '')).sort();
const moved = (items, copies) => boxes(copies.flatMap(c => items.map(it => Object.assign({}, it, { bb: Panel.mapBB(c.m, it.bb) }))));
const copiesOf = (bb, rots) => rots.map((rot, i) => ({ rot, m: Panel.transformOf(bb, rot, 100 + i * 60, 50) }));

// Inch, 2.5 format, leading zeros omitted; rectangle, obround and polygon
// apertures; a macro with an off-centre rotated rectangle and polygon;
// single-quadrant and full-circle arcs; a region with an arc; a clear object;
// a step-and-repeat; an object attribute.
const INCH = `G04 test*
%FSLAX25Y25*%
%MOIN*%
%TF.FileFunction,Copper,L1,Top*%
%TF.Part,Single*%
%AMTHING*
0 a comment*
21,1,$1,0.02,0.05,0.01,30*
5,1,6,0.05,-0.03,0.04,15*
1,1,0.01,-0.05,0*%
%TA.AperFunction,SMDPad,CuDef*%
%ADD10R,0.06X0.03*%
%TD*%
%ADD11O,0.08X0.04*%
%ADD12P,0.05X5X10*%
%ADD13THING,0.07*%
%ADD14C,0.01*%
D10*
X100000Y100000D03*
D11*
X150000Y100000D03*
D12*
X200000Y100000D03*
D13*
X250000Y120000D03*
%TO.N,GND*%
D14*
G01*
X100000Y150000D02*
X200000Y150000D01*
G74*
G02X210000Y160000I10000J0D01*
G75*
G03X210000Y160000I0J-5000D01*
%TD*%
G36*
X100000Y170000D02*
X150000Y170000D01*
G03X150000Y190000I0J10000D01*
G01X100000Y190000D01*
X100000Y170000D01*
G37*
%LPC*%
X120000Y180000D02*
X130000Y180000D01*
%LPD*%
%SRX2Y1I0.3J0.0*%
D14*
X100000Y200000D02*
X110000Y200000D01*
%SR*%
M02*`;

test('reader normalises inch, G74, SR and keeps attributes', () => {
  const R = PE.readGerber(INCH);
  assert.equal(R.units, 'inch');
  assert.deepEqual(R.tf.find(t => t[0] === 'FileFunction'), ['FileFunction', 'Copper,L1,Top']);
  const ap = Object.values(R.aps).find(a => a.type === 'R');
  assert.ok(Math.abs(ap.params[0] - 1.524) < 1e-9 && Math.abs(ap.params[1] - 0.762) < 1e-9, 'rectangle in mm');
  assert.equal(ap.ta.AperFunction, 'SMDPad,CuDef');
  const arcs = R.ops.filter(o => o.k === 'arc');
  assert.equal(arcs.length, 3, 'two copper arcs and one region arc');
  // G74 from (2.0, 1.5) in to (2.1, 1.6) in, clockwise: centre (2.1, 1.5) in
  assert.ok(Math.abs(arcs[0].cx - 25.4 * 2.1) < 1e-9 && Math.abs(arcs[0].cy - 25.4 * 1.5) < 1e-9 && arcs[0].cw);
  // step-and-repeat: the block once more, 0.3 in to the right
  const lines = R.ops.filter(o => o.k === 'ln' && Math.abs(o.y - 25.4 * 2) < 1e-9);
  assert.equal(lines.length, 2);
  assert.ok(Math.abs(lines[1].x0 - lines[0].x0 - 7.62) < 1e-9);
  assert.ok(R.ops.some(o => o.k === 'attr' && o.s === 'TO.N,GND'));
});

test('one written copy per transform reads back as the moved source, at 0/90/180/270°', () => {
  const src = G.parseGerber(INCH, 'a.gbr');
  const bb = src.bounds;
  for (const rots of [[0], [90], [180], [270], [0, 90, 180, 270]]) {
    const copies = copiesOf(bb, rots);
    const w = PE.writeGerber(PE.readGerber(INCH), copies);
    const back = G.parseGerber(w.text, 'b.gbr');
    assert.deepEqual(back.warnings.filter(x => !/Non-circular/.test(x)), [], 'clean output at ' + rots);
    assert.deepEqual(boxes(back.items), moved(src.items, copies), 'rotation ' + rots);
    assert.match(w.text, /%FSLAX46Y46\*%\n%MOMM\*%/);
    assert.match(w.text, /%TF.Part,Array\*%/);
    assert.doesNotMatch(w.text, /TF.Part,Single/);
    assert.doesNotMatch(w.text, /G74/);
  }
});

test('object attributes are tagged per copy', () => {
  assert.equal(PE.tagAttr('TO.N,GND', 'Board_2-'), 'TO.N,Board_2-GND');
  assert.equal(PE.tagAttr('TO.N,N/C', 'Board_2-'), 'TO.N,N/C');
  assert.equal(PE.tagAttr('TO.N,A,B', 'Board_2-'), 'TO.N,Board_2-A,Board_2-B');
  assert.equal(PE.tagAttr('TO.P,R1,2,VCC', 'Board_2-'), 'TO.P,Board_2-R1,2,VCC');
  assert.equal(PE.tagAttr('TO.C,U3', 'Board_2-'), 'TO.C,Board_2-U3');
  assert.equal(PE.tagAttr('TO.CRot,90', 'Board_2-'), 'TO.CRot,90');
  const R = PE.readGerber(INCH);
  const t = PE.writeGerber(R, copiesOf([0, 0, 10, 10], [0, 0]).map((c, i) => Object.assign(c, { tag: 'Board_' + (i + 1) + '-' }))).text;
  assert.match(t, /TO.N,Board_1-GND/); assert.match(t, /TO.N,Board_2-GND/);
});

test('outline primitive: n + 1 points, then the rotation', () => {
  // a 2 × 1 rectangle turned 90°: 1 wide, 2 tall
  const t = '%FSLAX46Y46*%%MOMM*%%AMBOX*4,1,4,-1,-0.5,1,-0.5,1,0.5,-1,0.5,-1,-0.5,90*%%ADD10BOX*%D10*X0Y0D03*M02*';
  const b = G.parseGerber(t, 'o').bounds.map(v => Math.round(v * 1e6) / 1e6);
  assert.deepEqual(b, [-0.5, -1, 0.5, 1]);
});

test('turned apertures and macros', () => {
  const R = PE.readGerber(INCH), copies = copiesOf([0, 0, 10, 10], [90]);
  const t = PE.writeGerber(R, copies).text;
  assert.match(t, /%ADD\d+R,0\.762X1\.524\*%/, 'rectangle sides swapped');
  assert.match(t, /%ADD\d+P,1\.27X5X100\*%/, 'polygon rotation + 90');
  assert.match(t, /%AMTHING_MMR90\*/, 'macro copy in mm, turned');
  assert.match(t, /21,1,\(\$1\)x25\.4,\(0\.02\)x25\.4,\(0\.05\)x25\.4,\(0\.01\)x25\.4,\(30\)\+90/);
  assert.match(t, /1,1,\(0\.01\)x25\.4,\(-0\.05\)x25\.4,\(0\)x25\.4,90/, 'circle gets a rotation argument');
  assert.match(t, /%TA.AperFunction,SMDPad,CuDef\*%%ADD\d+R/, 'aperture attributes kept');
  assert.equal(PE.turned({ type: 'O', params: [2, 1, 0.5] }, 270).join(), '1,2,0.5');
  assert.equal(PE.turned({ type: 'C', params: [2] }, 90).join(), '2');
});

test('objects wholly off the board are left out, the rest kept', () => {
  const t = `%FSLAX46Y46*%%MOMM*%%ADD10C,1*%D10*
X0Y0D02*X10000000Y0D01*
X5000000Y5000000D03*
X50000000Y50000000D03*
G36*X40000000Y40000000D02*X41000000Y40000000D01*X41000000Y41000000D01*X40000000Y40000000D01*G37*
M02*`;
  const bb = [0, 0, 10, 10], copies = copiesOf(bb, [0]);
  const onBoard = o => o.bb[2] >= bb[0] && o.bb[0] <= bb[2] && o.bb[3] >= bb[1] && o.bb[1] <= bb[3];
  const w = PE.writeGerber(PE.readGerber(t), copies, { keep: onBoard });
  assert.deepEqual(w.dropped, { draw: 0, flash: 1, region: 1 });
  assert.equal(G.parseGerber(w.text, 'x').items.length, 2);
});

test('Excellon hits, slots and routes per copy', () => {
  const ex = `M48
METRIC,TZ
T1C0.300
T2C1.000
%
G90
G05
T1
X1.0Y2.0
X3.5Y2.0
T2
X5.0Y5.0G85X7.0Y5.0
G00X0.0Y0.0
M15
G01X2.0Y0.0
G01X2.0Y1.0
M16
M30
`;
  const src = G.parseExcellon(ex, 'a.drl');
  const copies = copiesOf([0, 0, 8, 6], [0, 90]);
  const w = PE.writeExcellon(src.items, copies, { fn: 'Plated,1,2,PTH', extra: [{ x: 5, y: 5, d: 3 }] });
  const back = G.parseExcellon(w.text, 'b.drl');
  assert.deepEqual(back.warnings, []);
  const bbs = items => boxes(items.map(it => Object.assign({}, it, { bb: G.bboxOf(it) })));
  const exp = copies.flatMap(c => src.items.map(it => Object.assign({}, it, { bb: Panel.mapBB(c.m, G.bboxOf(it)) })));
  exp.push({ bb: [3.5, 3.5, 6.5, 6.5] });
  assert.deepEqual(bbs(back.items), boxes(exp));
  assert.equal(w.tools, 3);
  assert.match(w.text, /TF.FileFunction,Plated,1,2,PTH/);
});

test('stored zip reads back through the archive reader', async () => {
  const files = [{ name: 'p/a.gbr', data: 'G04 x*\nM02*\n' }, { name: 'p/b ü.txt', data: 'hello' }];
  const u8 = PE.zip(files);
  const m = await A.read(u8, 'x.zip');
  const t = new Map([...A.asText(m)]);
  assert.equal(t.get('p/a.gbr'), files[0].data);
  assert.equal(t.get('p/b ü.txt'), 'hello');
  assert.equal(PE.crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});

// a small two-layer board: outline 30 × 20, copper on top, a hole, a silk layer
const KIT = {
  'b-F_Cu.gbr': '%TF.FileFunction,Copper,L1,Top*%%FSLAX46Y46*%%MOMM*%%ADD10C,1*%D10*X5000000Y5000000D03*X25000000Y15000000D03*X15000000Y-30000000D03*M02*',
  'b-B_Cu.gbr': '%TF.FileFunction,Copper,L2,Bot*%%FSLAX46Y46*%%MOMM*%%ADD10C,1*%D10*X5000000Y5000000D03*M02*',
  'b-F_Mask.gbr': '%TF.FileFunction,Soldermask,Top*%%FSLAX46Y46*%%MOMM*%%ADD10C,1.1*%D10*X5000000Y5000000D03*M02*',
  'b-F_Silkscreen.gbr': '%TF.FileFunction,Legend,Top*%%FSLAX46Y46*%%MOMM*%%ADD10C,0.15*%D10*X2000000Y2000000D02*X8000000Y2000000D01*M02*',
  'b-Edge_Cuts.gbr': '%TF.FileFunction,Profile,NP*%%FSLAX46Y46*%%MOMM*%%ADD10C,0.1*%D10*X0Y0D02*X30000000Y0D01*X30000000Y17000000D01*X27000000Y20000000D01*X0Y20000000D01*X0Y0D01*M02*',
  'b-PTH.drl': 'M48\nMETRIC,TZ\nT1C0.800\n%\nG90\nT1\nX5.0Y5.0\nM30\n',
  'b-Fab.gbr': '%TF.FileFunction,AssemblyDrawing,Top*%%FSLAX46Y46*%%MOMM*%%ADD10C,0.1*%D10*X0Y0D02*X1000000Y0D01*M02*',
  'b-job.gbrjob': '{"FilesAttributes":[]}',
};
const entries = Object.entries(KIT).map(([name, text]) => ({ name, text }));

test('exported package: files, panel marks, V-score file, job and readme', () => {
  const P = Panel.layout([0, 0, 30, 20], { profile: 'jlcpcb', method: 'vcut', rows: 2, cols: 2, texts: [{ text: 'PANEL {boards}', side: 'top', size: 2, rail: 'b', align: 'l' }] });
  const x = PE.exportGerber(entries, P, { name: 'b', source: 'b' });
  const byName = Object.fromEntries(x.files.map(f => [f.name.split('/').pop(), f.data]));
  for (const f of x.files) assert.ok(f.name.startsWith('b-panel/'), f.name);
  assert.ok(byName['b-F_Cu.gbr'] && byName['b-B_Cu.gbr'] && byName['b-Edge_Cuts.gbr'] && byName['b-PTH.drl']);
  assert.ok(!byName['b-Fab.gbr'] && x.report.skipped.some(s => s[0] === 'b-Fab.gbr'), 'documentation layer left out');
  assert.match(byName['b-Vcut.gbr'], /%TF.FileFunction,Vcut\*%/);
  const scores = G.parseGerber(byName['b-Vcut.gbr'], 'v').items;
  assert.equal(scores.length, P.vscores.length);
  // the off-board copper flash is dropped from every copy
  assert.equal(x.report.dropped['b-F_Cu.gbr'], 4);
  // fiducials: copper flashes with the Panel aperture function, mask openings
  assert.match(byName['b-F_Cu.gbr'], /%TA.AperFunction,FiducialPad,Panel\*%%ADD\d+C,1\*%/);
  const top = G.parseGerber(byName['b-F_Cu.gbr'], 't').items.filter(it => it.fn === 'FiducialPad,Panel');
  assert.deepEqual(top.map(it => [it.cx, it.cy].join()).sort(), P.marks.fids.filter(f => f.side === 'top').map(f => [f.x, f.y].join()).sort());
  // tooling holes go to a new NPTH file (the source has only PTH)
  const npth = byName['b-NPTH.drl'];
  assert.ok(npth, 'NPTH file');
  assert.equal(G.parseExcellon(npth, 'b-NPTH.drl', false).items.length, P.marks.tools.length);
  // rail text on top silk
  const silk = G.parseGerber(byName['b-F_Silkscreen.gbr'], 's').items;
  assert.ok(silk.length > 4 + 10, 'source lines and text strokes');
  // outline: the cut corner of every copy stays, straight edges on scores go, the panel edge is added
  const edge = G.parseGerber(byName['b-Edge_Cuts.gbr'], 'e').items;
  const diag = edge.filter(it => Math.abs(it.pts[0] - it.pts[2]) > 0.1 && Math.abs(it.pts[1] - it.pts[3]) > 0.1);
  assert.equal(diag.length, 4, 'one cut corner per copy');
  assert.ok(edge.some(it => Math.abs(it.pts[0] - P.w) < 1e-6 && Math.abs(it.pts[1]) < 1e-6 && Math.abs(it.pts[2] - P.w) < 1e-6 && Math.abs(it.pts[3] - P.h) < 1e-6), 'panel edge');
  // job and readme
  const job = JSON.parse(byName['b-panel.gbrjob']);
  assert.equal(job.GeneralSpecs.Size.X, +P.w.toFixed(3));
  assert.ok(job.FilesAttributes.some(f => f.FileFunction === 'Vcut'));
  assert.match(byName['README.txt'], /JLCPCB: mention this file in the order remarks/);
  assert.match(byName['b-panel-drawing.svg'], /^<svg/);
  // everything loads back as a design
  const d = G.buildDesign(x.files.filter(f => !/\.(svg|json|txt)$/.test(f.name)).map(f => ({ name: f.name, text: f.data })));
  assert.equal(d.maxLayer, 2);
});

test('milled panels are refused until milling export exists', () => {
  const P = Panel.layout([0, 0, 30, 20], { profile: 'jlcpcb', method: 'milling', rows: 1, cols: 2 });
  assert.throws(() => PE.exportGerber(entries, P, { name: 'b' }), /V-cut/);
});

test('rail text strokes: 0.6 × size per character, bottom mirrored', () => {
  const P = Panel.layout([0, 0, 30, 20], { profile: 'jlcpcb', method: 'vcut', rows: 1, cols: 2, texts: [{ text: 'AB', side: 'top', size: 3, rail: 'b', align: 'l' }, { text: 'AB', side: 'bottom', size: 3, rail: 't', align: 'l' }] });
  const [a, b] = P.marks.texts.map(t => Panel.textStrokes(t, P, ''));
  const xs = s => s.lines.flatMap(l => l.filter((v, i) => i % 2 === 0));
  assert.ok(Math.max(...xs(a)) - Math.min(...xs(a)) <= 0.6 * 3 * 2 + 1e-9);
  // the top text's first stroke starts at its left; the bottom one is mirrored
  assert.ok(Math.abs(a.lines[0][0] - P.marks.texts[0].x) < 1e-9);
  assert.ok(Math.abs(b.lines[0][0] - P.marks.texts[1].x) > 1);
  assert.equal(a.w, 0.36);
});
