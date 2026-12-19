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
const fs = require('node:fs');
const path = require('node:path');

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

test('a knockout (%KO) is exported as a clear area on every copy', () => {
  // inch, 2.3 format: a dark square from -2 to 2 in, knocked out from -1.5 to 1.5 in
  const src = [
    '%MOIN*%', '%FSLAX23Y23*%', '%ADD10C,0.05*%',
    '%LPD*%', 'G36*', 'G01X-2000Y-2000D02*', 'X2000Y-2000D01*', 'X2000Y2000D01*', 'X-2000Y2000D01*', 'X-2000Y-2000D01*', 'G37*',
    '%KOCX-1.5Y-1.5I3J3*%',
    'D10*', 'X-1000Y0D02*', 'X1000Y0D01*',
    'M02*'
  ].join('\n');
  const R = PE.readGerber(src);
  assert.deepEqual(R.notes, [], 'the knockout command is understood, not skipped');
  const copies = [{ rot: 0, m: [1, 0, 0, 1, 100, 50] }, { rot: 90, m: [0, 1, -1, 0, 200, 50] }];
  const w = PE.writeGerber(R, copies, { source: 'ko.gbx' });
  assert.match(w.text, /%LPC\*%\nG36\*/, 'written as a clear region');
  const back = G.parseGerber(w.text, 'b.gbr');
  assert.deepEqual(back.warnings, []);
  const r6 = v => Math.round(v * 1e6) / 1e6;
  const neg = back.items.filter(it => it.neg).map(it => it.bb.map(r6));
  // source rectangle (inch -1.5 .. 1.5 = mm -38.1 .. 38.1) moved by each copy's transform
  assert.deepEqual(neg, [
    [61.9, 11.9, 138.1, 88.1],
    [161.9, 11.9, 238.1, 88.1]
  ], 'one cleared rectangle per copy, rotated and placed');
  // the clear comes after the dark square it cuts into
  const firstNeg = back.items.findIndex(it => it.neg);
  assert.ok(back.items.slice(0, firstNeg).some(it => !it.neg && it.bb[0] <= 100 && it.bb[2] >= 100), 'dark square painted before the clear');
  // malformed knockout: noted and skipped, not fatal
  assert.match(PE.readGerber('%MOIN*%\n%FSLAX23Y23*%\n%KOX0Y0I0J3*%\n%ADD10C,0.05*%\nD10*\nX0Y0D03*\nM02*').notes.join(), /non-finite or non-positive/);
});

test('a negative image (%IPNEG) is exported as a dark box with clear objects', () => {
  // same shape as gerbv-test/test-image-polarity-1.gbx: two crossed lines whose
  // image is inverted, so the viewer paints a dark box and clear lines
  const src = [
    '%MOIN*%', '%FSLAX23Y23*%', '%IPNEG*%', '%ADD10C,0.050*%',
    'X-1000Y0D02*', 'D10*', 'X1000Y0D01*',
    'X0Y-1000D02*', 'D10*', 'X0Y1000D01*',
    'M02*'
  ].join('\n');
  const R = PE.readGerber(src);
  assert.deepEqual(R.notes, [], 'IPNEG is applied, not noted as unsupported');
  const copies = [{ rot: 0, m: [1, 0, 0, 1, 100, 50] }, { rot: 90, m: [0, 1, -1, 0, 200, 50] }];
  const w = PE.writeGerber(R, copies, { source: 'polarity.gbx' });
  const back = G.parseGerber(w.text, 'b.gbr');
  assert.deepEqual(back.warnings, []);
  // the source viewer parse and the re-imported export agree on polarity and bounds
  const srcItems = G.parseGerber(src, 'src.gbr').items;
  assert.deepEqual(boxes(back.items), moved(srcItems, copies));
  assert.equal(back.items.filter(it => it.neg).length, 4, 'both lines stay clear on both copies');
  assert.equal(back.items.filter(it => !it.neg).length, 2, 'one dark box per copy');
  // the background is painted before the clear lines so the lines cut into it
  const firstNeg = back.items.findIndex(it => it.neg);
  assert.ok(back.items.slice(0, firstNeg).some(it => !it.neg), 'dark box painted before the clears');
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

// A PDF's structure: ASCII, xref offsets that point at their objects, the page count.
function checkPdf(pdf) {
  assert.match(pdf, /^%PDF-1\.4\n/);
  assert.match(pdf, /%%EOF\n$/);
  assert.ok(/^[\x0a\x20-\x7e]*$/.test(pdf), 'plain ASCII');
  const sx = +pdf.match(/startxref\n(\d+)\n/)[1];
  assert.equal(pdf.slice(sx, sx + 4), 'xref');
  const offs = pdf.slice(sx).match(/^\d{10} 00000 n $/mg).map(l => +l.slice(0, 10));
  offs.forEach((o, i) => assert.equal(pdf.slice(o, o + String(i + 1).length + 6), (i + 1) + ' 0 obj', 'object ' + (i + 1)));
  for (const m of pdf.matchAll(/<< \/Length (\d+) >>\nstream\n/g)) assert.equal(pdf.slice(m.index + m[0].length + +m[1], m.index + m[0].length + +m[1] + 10), '\nendstream');
  const pages = (pdf.match(/\/Type \/Page /g) || []).length;
  assert.equal(+pdf.match(/\/Count (\d+)/)[1], pages);
  return pages;
}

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
  assert.match(byName['b-Vcut.gbr'], /%ADD10C,0\.500000\*%/, 'score lines 0.5 mm wide');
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
  // outline: only the outlines, every copy's full outline (5 edges, also those on scores) and the panel edge
  const edgeText = byName['b-Edge_Cuts.gbr'], edge = G.parseGerber(edgeText, 'e').items;
  const diag = edge.filter(it => Math.abs(it.pts[0] - it.pts[2]) > 0.1 && Math.abs(it.pts[1] - it.pts[3]) > 0.1);
  assert.equal(diag.length, 4, 'one cut corner per copy');
  assert.equal(edgeText.match(/%ADD10C,0\.1\*%/g).length, 1);
  assert.doesNotMatch(edgeText, /V-score/);
  assert.ok(edge.every(it => Math.abs((it.w || 0.1) - 0.1) < 1e-6), 'no score lines on the outline');
  assert.equal(edge.length, 4 * 5 + 4, 'full board outlines and the panel edge');
  // the panel edge is on every fabrication layer
  for (const n of ['b-F_Cu.gbr', 'b-B_Cu.gbr', 'b-F_Mask.gbr', 'b-F_Silkscreen.gbr']) {
    const it = G.parseGerber(byName[n], n).items;
    assert.ok(it.some(q => q.pts && Math.abs(q.pts[0] - P.w) < 1e-6 && Math.abs(q.pts[1]) < 1e-6 && Math.abs(q.pts[2] - P.w) < 1e-6 && Math.abs(q.pts[3] - P.h) < 1e-6), 'panel edge on ' + n);
  }
  assert.ok(edge.some(it => Math.abs(it.pts[0] - P.w) < 1e-6 && Math.abs(it.pts[1]) < 1e-6 && Math.abs(it.pts[2] - P.w) < 1e-6 && Math.abs(it.pts[3] - P.h) < 1e-6), 'panel edge');
  // job and readme
  const job = JSON.parse(byName['b-panel.gbrjob']);
  assert.equal(job.GeneralSpecs.Size.X, +P.w.toFixed(3));
  assert.ok(job.FilesAttributes.some(f => f.FileFunction === 'Vcut'));
  assert.match(byName['README.txt'], /JLCPCB: mention the V-cut file in the order remarks/);
  assert.match(byName['b-panel-drawing.svg'], /^<svg/);
  // the fabrication drawing: a well-formed PDF, one sheet per operation
  const pdf = byName['b-panel-fab.pdf'];
  checkPdf(pdf);
  for (const t of ['OVERVIEW', 'V-SCORING', 'DRILLING', 'FIDUCIALS', 'INSTRUCTIONS AND FILES']) assert.ok(pdf.includes('(' + t + ')'), t);
  assert.ok(!pdf.includes('(ROUTING)'), 'no router slots, no routing sheet');
  // everything loads back as a design
  const d = G.buildDesign(x.files.filter(f => !/\.(svg|json|txt|pdf)$/.test(f.name)).map(f => ({ name: f.name, text: f.data })));
  assert.equal(d.maxLayer, 2);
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

// ---------- route B: ODB++ ----------
// A small job: one board step with its datum at (1, 2) mm, two copper layers, mask and silk on each side,
// one through drill layer, and a binary file with bytes the viewer's latin-1 (windows-1252) reading remaps.
const odbJob = () => {
  const L = (row, type, name, extra = '') => `LAYER {\n    ROW=${row}\n    CONTEXT=BOARD\n    TYPE=${type}\n    NAME=${name}\n    POLARITY=POSITIVE\n${extra}}\n`;
  const matrix = 'STEP {\n    COL=1\n    NAME=PCB\n}\n\n' + [L(1, 'SILK_SCREEN', 'SST'), L(2, 'SOLDER_MASK', 'SMT'), L(3, 'SIGNAL', 'TOP'), L(4, 'SIGNAL', 'BOT'),
    L(5, 'SOLDER_MASK', 'SMB'), L(6, 'SILK_SCREEN', 'SSB'), L(7, 'DRILL', 'DRILL', '    START_NAME=TOP\n    END_NAME=BOT\n')].join('\n');
  const bin = String.fromCharCode(...new TextDecoder('latin1').decode(Uint8Array.from({ length: 256 }, (_, i) => i)).split('').map(c => c.charCodeAt(0)));
  return new Map([
    ['job/matrix/matrix', matrix], ['job/matrix/.matrix.sum', 'x'], ['job/misc/info', 'UNITS=MM\nJOB_NAME=job\nSAVE_DATE=1\n'],
    ['job/steps/pcb/stephdr', 'UNITS=MM\nX_DATUM=1\nY_DATUM=2\n'], ['job/steps/pcb/profile', 'U MM\nS P 0\nOB 0 0 I\nOS 40 0\nOS 40 30\nOS 0 30\nOS 0 0\nOE\nSE\n'],
    ['job/steps/pcb/layers/top/features', 'U MM\n$0 r500\nP 5 5 0 P 0 0\n'], ['job/steps/pcb/layers/top/features.z', bin],
  ]);
};
test('ODB++ export: panel step, STEP-REPEAT per copy, marks, V-score layer, unchanged job', async () => {
  const src = odbJob();
  const P = Panel.layout([0, 0, 40, 30], { profile: 'generic', method: 'vcut', rows: 2, cols: 2, rot: 90, frame: 'tb', rail: { t: 8, b: 8 },
    fid: { sides: 'both' }, texts: [{ text: 'TOP', side: 'top', size: 2, rail: 'b', align: 'l' }, { text: 'BOT', side: 'bottom', size: 2, rail: 't', align: 'r' }] });
  const x = PE.exportOdb(src, P, { name: 'demo', source: 'demo' });
  const f = new Map(x.files.map(e => [e.name, typeof e.data === 'string' ? e.data : new TextDecoder('latin1').decode(e.data)]));
  const raw = new Map(x.files.map(e => [e.name, e.data]));
  // matrix: the new step and layer, the job's own kept
  const mx = PE.odbMatrix(f.get('demo-panel/matrix/matrix'));
  assert.deepEqual(mx.steps.map(s => s.NAME), ['PCB', 'PANEL']);
  const vs = mx.layers.find(l => l.NAME === 'VSCORE');
  assert.equal(vs.TYPE, 'ROUT'); assert.equal(vs.START_NAME, 'TOP'); assert.equal(vs.END_NAME, 'BOT');
  assert.equal(mx.layers.length, 8);
  assert.ok(!f.has('demo-panel/matrix/.matrix.sum'), 'stale checksum dropped');
  assert.match(f.get('demo-panel/misc/info'), /JOB_NAME=demo-panel/);
  // stephdr: one record per copy; X/Y = the copy's transform applied to the child datum; ANGLE clockwise
  const h = PE.odbStepHeader(f.get('demo-panel/steps/panel/stephdr'));
  assert.equal(h.repeats.length, 4);
  P.boards.forEach((b, i) => {
    const r = h.repeats[i], [x0, y0] = Panel.apply(b.m, 1, 2);
    assert.equal(r.NAME, 'PCB'); assert.equal(+r.ANGLE, (360 - b.rot) % 360);
    assert.ok(Math.abs(+r.X - x0) < 1e-6 && Math.abs(+r.Y - y0) < 1e-6, `copy ${i} at ${r.X},${r.Y}, want ${x0},${y0}`);
  });
  assert.equal(+h.BOTTOM_ACTIVE, P.array[1]); assert.equal(+h.LEFT_ACTIVE, P.array[0]);
  // marks: fiducials on both outer copper and mask layers, tooling holes, score lines, texts on both silks
  const feat = n => f.get('demo-panel/steps/panel/layers/' + n + '/features');
  const fidsT = P.marks.fids.filter(q => q.side === 'top').length, fidsB = P.marks.fids.filter(q => q.side === 'bottom').length;
  assert.ok(fidsT > 0 && fidsB > 0);
  for (const [n, k] of [['top', fidsT], ['smt', fidsT], ['bot', fidsB], ['smb', fidsB]]) {
    assert.match(feat(n), /@0 \.pad_usage/);
    assert.equal((feat(n).match(/^P .* ;0=2$/mg) || []).length, k, n);
  }
  assert.equal((feat('drill').match(/^P /mg) || []).length, P.marks.tools.length);
  assert.match(feat('drill'), /\.drill/); assert.match(feat('drill'), /\.pad_usage/);
  assert.match(f.get('demo-panel/steps/panel/layers/drill/tools'), /TYPE=NON_PLATED/);
  assert.equal((feat('vscore').match(/^L .* ;0$/mg) || []).length, P.vscores.filter(s => !s.off).length);
  assert.match(feat('vscore'), /@0 \.vcut/);
  assert.ok((feat('sst').match(/^L /mg) || []).length > 3 && (feat('ssb').match(/^L /mg) || []).length > 3);
  assert.match(f.get('demo-panel/steps/panel/profile'), new RegExp('OS ' + P.w + ' 0'));
  // every existing step gets a blank features file for the new layer
  assert.match(f.get('demo-panel/steps/pcb/layers/vscore/features'), /^UNITS=MM/);
  // the job is copied byte for byte, including bytes windows-1252 reads as other characters
  const bin = raw.get('demo-panel/steps/pcb/layers/top/features.z');
  assert.deepEqual([...bin], Array.from({ length: 256 }, (_, i) => i));
  assert.equal(f.get('demo-panel/steps/pcb/layers/top/features'), src.get('job/steps/pcb/layers/top/features'));
  assert.ok(f.has('demo-panel/user/README.txt'));
  assert.match(f.get('demo-panel/user/demo-panel-fab.pdf'), /^%PDF-1\.4\n[\s\S]*\(V-SCORING\)[\s\S]*%%EOF\n$/);
  // tar + gzip read back by the viewer's archive reader
  const back = await A.read(await PE.tgz(x.files), 'demo-panel.tgz', {});
  assert.equal(back.size, x.files.length);
  assert.deepEqual([...back.get('demo-panel/steps/pcb/layers/top/features.z')], [...bin]);
});
test('ODB++ export: panel parts switched off per layer (export window), through the layer map', () => {
  const EM = require('../www/export-map.js'), EF = require('../www/export-files.js');
  const src = odbJob();
  const P = Panel.layout([0, 0, 40, 30], { profile: 'generic', method: 'vcut', rows: 1, cols: 2, frame: 'tb', rail: { t: 8, b: 8 },
    fid: { sides: 'both' }, texts: [{ text: 'TOP', side: 'top', size: 2, rail: 'b', align: 'l' }, { text: 'BOT', side: 'bottom', size: 2, rail: 't', align: 'r' }] });
  const rows = EF.odbRows(src), map = EM.defaultMap(rows);
  const id = n => EM.outputs(rows, map).find(o => o.ins.length && o.ins[0].name.toLowerCase() === n).id;
  // top copper and mask: no fiducials (each switched in its own layer), no panel drills on the drill layer, no text on the bottom silk
  const R = EM.applyOdb(src, map, { panelOff: { [id('top')]: { fidpad: false }, [id('smt')]: { fidmask: false }, [id('drill')]: { hole: false }, [id('ssb')]: { text: false } } });
  assert.deepEqual(R.panel.top, { fid: false }); assert.deepEqual(R.panel.smt, { fid: false });
  const x = PE.exportOdb(R.files, P, { name: 'demo', source: 'demo', panel: R.panel });
  const f = new Map(x.files.map(e => [e.name, typeof e.data === 'string' ? e.data : new TextDecoder('latin1').decode(e.data)]));
  const feat = n => f.get('demo-panel/steps/panel/layers/' + n + '/features') || '';
  const fidN = n => (feat(n).match(/^P .* ;0=2$/mg) || []).length;
  assert.equal(fidN('top'), 0); assert.equal(fidN('smt'), 0);
  assert.ok(fidN('bot') > 0 && fidN('smb') > 0);
  assert.ok((feat('sst').match(/^L /mg) || []).length > 3); assert.equal((feat('ssb').match(/^L /mg) || []).length, 0);
  // the panel drills went to a drill layer of their own
  const mx = PE.odbMatrix(f.get('demo-panel/matrix/matrix')), own = mx.layers.find(l => l.NAME === 'DRILL_PANEL');
  assert.ok(own && own.TYPE === 'DRILL', mx.layers.map(l => l.NAME).join(' '));
  assert.equal((feat('drill_panel').match(/^P /mg) || []).length, P.marks.tools.length);
  assert.equal((feat('drill').match(/^P /mg) || []).length, 0);
  // the mask openings stay when only the copper pads are switched off
  const R2 = EM.applyOdb(src, map, { panelOff: { [id('top')]: { fidpad: false } } });
  assert.equal(R2.panel.smt, undefined);
  const x2 = PE.exportOdb(R2.files, P, { name: 'demo', source: 'demo', panel: R2.panel });
  const f2 = new Map(x2.files.map(e => [e.name, typeof e.data === 'string' ? e.data : new TextDecoder('latin1').decode(e.data)]));
  const fid2 = n => ((f2.get('demo-panel/steps/panel/layers/' + n + '/features') || '').match(/^P .* ;0=2$/mg) || []).length;
  assert.equal(fid2('top'), 0); assert.ok(fid2('smt') > 0);
});
test('ODB++ export: a mirrored member copy sets MIRROR=YES in its STEP-REPEAT', () => {
  const P = Panel.layout({ a: [0, 0, 40, 30] }, { profile: 'generic', method: 'vcut', rail: { t: 4, b: 4, l: 4, r: 4 },
    fid: { sides: 'none' }, members: [{ id: 'm0', design: 'a', copies: 2, rot: 0, mir: true }] });
  const x = PE.exportOdb(odbJob(), P, { name: 'demo', source: 'demo' });
  const dec = new TextDecoder('latin1');
  const f = new Map(x.files.map(e => [e.name, typeof e.data === 'string' ? e.data : dec.decode(e.data)]));
  const h = PE.odbStepHeader(f.get('demo-panel/steps/panel/stephdr'));
  assert.equal(h.repeats.length, 2);
  P.boards.forEach((b, i) => {
    const r = h.repeats[i], [x0, y0] = Panel.apply(b.m, 1, 2);
    assert.equal(r.MIRROR, 'YES');
    assert.ok(Math.abs(+r.X - x0) < 1e-6 && Math.abs(+r.Y - y0) < 1e-6, `mirrored copy ${i} at ${r.X},${r.Y}`);
  });
});
test('ODB++ export refuses jobs that are already panels', () => {
  const src = odbJob();
  src.set('job/steps/pcb/stephdr', 'UNITS=MM\nSTEP-REPEAT {\n NAME=OTHER\n X=0\n Y=0\n}\n');
  assert.throws(() => PE.exportOdb(src, Panel.layout([0, 0, 40, 30], { method: 'vcut' })), /already a panel/);
});
test('tar: long names travel as GNU long-name entries', () => {
  const name = 'a/'.repeat(70) + 'file.txt';
  const back = A.untar(PE.tar([{ name, data: 'hello' }, { name: 'short', data: new Uint8Array([1, 2, 3]) }]));
  assert.equal(new TextDecoder().decode(back.get(name)), 'hello');
  assert.deepEqual([...back.get('short')], [1, 2, 3]);
});

test('V-cut router slots: their own Gerber file and ODB++ ROUT layer', () => {
  // the KIT board: 30 × 20 with its top-right corner cut 3 mm
  const ring = [0, 0, 30, 0, 30, 17, 27, 20, 0, 20]; ring.closed = true;
  const P = Panel.layout([0, 0, 30, 20], { profile: 'jlcpcb', method: 'vcut', rows: 2, cols: 2, frame: 'tb' }, { copper: [], outline: [ring] });
  const on = P.routes.slots.filter(q => !q.off);
  assert.ok(on.length >= 1, 'the cut corners on the top rail are routed');
  const x = PE.exportGerber(entries, P, { name: 'b', source: 'b' });
  const byName = Object.fromEntries(x.files.map(f => [f.name.split('/').pop(), f.data]));
  const mill = byName['b-Mill.gbr'];
  assert.ok(mill, 'mill file written');
  assert.match(mill, /%TF.FileFunction,NonPlated,1,2,NPTH,Rout\*%/);
  assert.match(mill, new RegExp('%ADD10C,' + P.routes.params.bit.toFixed(6).replace('.', '\\.') + '\\*%'));
  const items = G.parseGerber(mill, 'm').items;
  assert.equal(items.length, on.reduce((a, q) => a + q.pts.length / 2 - 1, 0), 'one stroke per slot segment');
  // drawn at the bit's width along the cutter's centre line
  assert.ok(items.every(it => Math.abs(it.w - P.routes.params.bit) < 1e-9));
  const job = JSON.parse(byName['b-panel.gbrjob']);
  assert.ok(job.FilesAttributes.some(f => f.Path === 'b-Mill.gbr' && f.FileFunction === 'NonPlated,1,2,NPTH,Rout'));
  assert.match(byName['README.txt'], /Router slots are in b-Mill\.gbr/);
  assert.match(byName['b-panel-drawing.svg'], /Router slots, bit/);
  // the outline layer holds only the outlines (5 edges per copy and the panel edge), no slot boundaries
  const back = G.parseGerber(byName['b-Edge_Cuts.gbr'], 'e').items;
  assert.equal(back.length, P.boards.length * 5 + 4, 'only the outlines on the outline layer');
  // the drawing has a routing sheet with the slot table
  const pdf = byName['b-panel-fab.pdf'];
  checkPdf(pdf);
  assert.ok(pdf.includes('(ROUTING)') && pdf.includes('(R1)'));
  // a slot removed by hand is not written; none left, no file
  const s = on.reduce((acc, q) => Panel.editRoute(acc, q.id, 'off'), P.settings);
  const Q = Panel.layout([0, 0, 30, 20], s, { copper: [], outline: [ring] });
  assert.ok(!PE.exportGerber(entries, Q, { name: 'b', source: 'b' }).files.some(f => /Mill\.gbr$/.test(f.name)));
});

test('router sections with different bits: one aperture per tool, ODB lines carry their bit', () => {
  const ring = [0, 0, 30, 0, 30, 17, 27, 20, 0, 20]; ring.closed = true;
  const base = { profile: 'jlcpcb', method: 'vcut', rows: 2, cols: 2, frame: 'tb' };
  const P = Panel.layout([0, 0, 30, 20], base, { copper: [], outline: [ring] });
  const secs = P.routes.sections.filter(s => s.slots > 0);
  assert.ok(secs.length >= 2, 'several routed sections');
  let s = base;
  s = Panel.editSectionBit(s, secs[0].id, 1.2);
  s = Panel.editSectionBit(s, secs[1].id, 2);
  const Q = Panel.layout([0, 0, 30, 20], s, { copper: [], outline: [ring] });
  assert.deepStrictEqual(Q.routes.usedBits, [1.2, 2]);
  const x = PE.exportGerber(entries, Q, { name: 'b', source: 'b' });
  const mill = Object.fromEntries(x.files.map(f => [f.name.split('/').pop(), f.data]))['b-Mill.gbr'];
  assert.match(mill, /%ADD10C,1\.200000\*%/);
  assert.match(mill, /%ADD11C,2\.000000\*%/);
  const widths = [...new Set(G.parseGerber(mill, 'm').items.map(it => +it.w.toFixed(6)))].sort((a, b) => a - b);
  assert.deepStrictEqual(widths, [1.2, 2]);
  const o = PE.exportOdb(odbJob(), Q, { name: 'demo', source: 'demo' });
  const f = new Map(o.files.map(e => [e.name, typeof e.data === 'string' ? e.data : new TextDecoder('latin1').decode(e.data)]));
  const feats = f.get('demo-panel/steps/panel/layers/mill/features');
  assert.match(feats, /\$0 r1200\b/);
  assert.match(feats, /\$1 r2000\b/);
});

test('ODB++ export: router slots on a new ROUT layer', () => {
  const ring = [0, 0, 40, 0, 40, 30, 25, 30, 25, 26, 15, 26, 15, 30, 0, 30]; ring.closed = true; // a notch in the top edge
  const P = Panel.layout([0, 0, 40, 30], { profile: 'generic', method: 'vcut', rows: 1, cols: 2, frame: 'tb', rail: { t: 8, b: 8 } }, { copper: [], outline: [ring] });
  assert.equal(P.routes.slots.length, 2);
  const x = PE.exportOdb(odbJob(), P, { name: 'demo', source: 'demo' });
  const f = new Map(x.files.map(e => [e.name, typeof e.data === 'string' ? e.data : new TextDecoder('latin1').decode(e.data)]));
  const ml = PE.odbMatrix(f.get('demo-panel/matrix/matrix')).layers.find(l => l.NAME === 'MILL');
  assert.ok(ml && ml.TYPE === 'ROUT');
  const feats = f.get('demo-panel/steps/panel/layers/mill/features');
  const lines = feats.split('\n').filter(l => /^L /.test(l));
  assert.equal(lines.length, P.routes.slots.reduce((a, q) => a + q.pts.length / 2 - 1, 0));
  assert.match(feats, new RegExp('\\$0 r' + P.routes.params.bit * 1000 + '\\b'));
  assert.ok(f.has('demo-panel/steps/pcb/layers/mill/features'), 'blank layer in the board step');
  assert.match(f.get('demo-panel/user/README.txt'), /Router slots are on the ROUT layer MILL/);
});

test('manufacturer information: copied unchanged into board-docs/, not panelized, not in the job file', () => {
  const MFR = '%TF.FileFunction,Other,Comment*%%FSLAX46Y46*%%MOMM*%%ADD10C,0.2*%D10*X0Y0D02*X30000000Y20000000D01*M02*';
  const ents = entries.concat([{ name: 'b-Manufacturer_Notes.gbr', text: MFR }]);
  assert.ok(PE.isMfrInfo('MANUFACTURER-NOTES.DOC') && PE.isMfrInfo('fab_notes.gbr') && PE.isMfrInfo('Fabrication.pho'));
  assert.ok(!PE.isMfrInfo('b-F_Fab.gbr') && !PE.isMfrInfo('b-Fab.gbr') && !PE.isMfrInfo('AssyTop.pho'), 'assembly layers are not fab notes');
  const P = Panel.layout([0, 0, 30, 20], { profile: 'jlcpcb', method: 'vcut', rows: 2, cols: 2 });
  const x = PE.exportGerber(ents, P, { name: 'b', source: 'b' });
  const doc = x.files.find(f => f.name === 'b-panel/board-docs/b-Manufacturer_Notes.gbr');
  assert.ok(doc && doc.data === MFR, 'the source file, unchanged');
  assert.ok(!x.report.skipped.some(s => /Manufacturer/.test(s[0])));
  assert.ok(x.report.skipped.some(s => s[0] === 'b-Fab.gbr'), 'assembly drawing still left out');
  const job = JSON.parse(x.files.find(f => /\.gbrjob$/.test(f.name)).data);
  assert.ok(!job.FilesAttributes.some(f => /Manufacturer/.test(f.Path)), 'not a panel layer in the job');
  assert.match(x.files.find(f => /README/.test(f.name)).data, /board-docs\/b-Manufacturer_Notes\.gbr/);
});

test('ODB++ export: the board step is cut at its cut line, FIDs renumbered', () => {
  const src = odbJob();
  // top: a pad inside (0), a line crossing the right edge (1), a pad outside (2), a donut pad on the edge (3), a pad inside (4)
  src.set('job/steps/pcb/layers/top/features', 'U MM\n$0 r500\n$1 donut_r2000x1000\n@0 .smd\nP 5 5 0 P 0 0\nL 30 10 45 10 0 P 0\nP 60 10 0 P 0 0;0\nP 39.2 20 1 P 0 0\nP 6 6 0 P 0 0\n');
  src.set('job/steps/pcb/layers/sst/features', 'U MM\n$0 r200\nT 50 5 standard P 0 1 1 1 \'HELLO\' 0\nL 1 1 2 2 0 P 0\n');
  src.set('job/steps/pcb/eda/data', 'HDR x\nLYR top sst\nNET A\nSNT TRC\nFID C 0 1\nFID C 0 2\nFID C 0 4\nNET B\nSNT TRC\nFID C 1 1\n');
  const P = Panel.layout([0, 0, 40, 30], { profile: 'generic', method: 'vcut', rows: 1, cols: 2 });
  const x = PE.exportOdb(src, P, { name: 'demo', source: 'demo' });
  const f = new Map(x.files.map(e => [e.name, typeof e.data === 'string' ? e.data : new TextDecoder('latin1').decode(e.data)]));
  const top = f.get('demo-panel/steps/pcb/layers/top/features');
  const O = require('../www/odb-features.js');
  const ops = O.parseOdbFeatures(top, () => undefined);
  // four features left: the outside pad went; the line and the donut are surfaces now, nothing past x = 40
  assert.equal(new Set(ops.map(o => o.fi)).size, 4);
  for (const o of ops) for (const r of o.rings || [o.pts]) for (let i = 0; i < r.length; i += 2) assert.ok(r[i] <= 40 + 1e-6 + (o.rings ? 0 : o.w / 2), 'past the edge: ' + r[i]);
  assert.match(top, /^S P 0\n/m);
  const donut = ops.find(o => o.rec === 'S' && o.holes && o.holes.some(Boolean));
  assert.ok(donut, 'the donut keeps its hole');
  // silk: the text outside went, the line stays
  assert.doesNotMatch(f.get('demo-panel/steps/pcb/layers/sst/features'), /HELLO/);
  // FIDs: top 1 -> 1, top 2 gone, top 4 -> 3; sst 1 -> 0
  const eda = f.get('demo-panel/steps/pcb/eda/data');
  assert.match(eda, /FID C 0 1\n(?!FID C 0 2)FID C 0 3\n/);
  assert.match(eda, /FID C 1 0\n?$/);
  assert.match(x.report.notes.join('\n'), /cut at the V-score line/);
});

test('ODB++ export: cut features files declare their new feature count', () => {
  const src = odbJob();
  src.set('job/steps/pcb/layers/top/features', ['U MM', 'F 5', '$0 r500', '@0 .smd',
    'P 5 5 0 P 0 0', 'L 30 10 45 10 0 P 0', 'P 60 10 0 P 0 0;0', 'P 39.2 20 0 P 0 0', 'P 6 6 0 P 0 0', ''].join('\n'));
  src.set('job/steps/pcb/layers/sst/features', ['U MM', 'F 2', '$0 r200',
    "T 80 5 standard P 0 1 1 1 'OUT' 0", 'L 1 1 2 2 0 P 0', ''].join('\n'));
  const P = Panel.layout([0, 0, 40, 30], { profile: 'generic', method: 'vcut', rows: 1, cols: 2 });
  const x = PE.exportOdb(src, P, { name: 'demo', source: 'demo' });
  const f = new Map(x.files.map(e => [e.name, typeof e.data === 'string' ? e.data : new TextDecoder('latin1').decode(e.data)]));
  const O = require('../www/odb-features.js');
  // top: 5 features in, one outside gone, the crossing line clipped -> 4; sst: the text gone, the line kept -> 1
  for (const [layer, want] of [['top', 4], ['sst', 1]]) {
    const text = f.get('demo-panel/steps/pcb/layers/' + layer + '/features');
    assert.equal(+text.match(/^F (\d+)$/m)[1], want, layer + ' header');
    const ops = O.parseOdbFeatures(text, () => undefined);
    assert.equal(new Set(ops.map(o => o.fi)).size, want, layer + ' actual features');
  }
  // the panel step's own files already declare their count; check they still agree
  const pt = f.get('demo-panel/steps/panel/layers/top/features');
  const pops = O.parseOdbFeatures(pt, n => f.get('demo-panel/symbols/' + n + '/features'));
  assert.equal(+pt.match(/^F (\d+)$/m)[1], new Set(pops.map(o => o.fi)).size, 'panel count');
});

test('an outline line past the board edge (a connector overhang) is left out of the panel', () => {
  // the outline plus an open line from (10, 20) up to (10, 24) and an inside slot line
  const kit = Object.assign({}, KIT, { 'b-Edge_Cuts.gbr': KIT['b-Edge_Cuts.gbr'].replace('M02*', 'X10000000Y20000000D02*X10000000Y24000000D01*X12000000Y5000000D02*X18000000Y5000000D01*M02*') });
  for (const method of ['vcut', 'milling']) {
    const outline = [Object.assign([0, 0, 30, 0, 30, 17, 27, 20, 0, 20], { closed: true })];
    const P = Panel.layout([0, 0, 30, 20], { profile: 'jlcpcb', method, rows: 2, cols: 1, frame: 'frame' }, { outline, copper: [] });
    assert.ok(method !== 'milling' || P.mill, 'milled panel');
    const x = PE.exportGerber(Object.entries(kit).map(([name, text]) => ({ name, text })), P, { name: 'b', source: 'b' });
    const edge = G.parseGerber(x.files.find(f => /Edge_Cuts/.test(f.name)).data, 'e').items;
    const vertical = edge.filter(it => it.pts && it.pts.length === 4 && Math.abs(it.pts[0] - it.pts[2]) < 1e-6 && Math.abs(it.pts[1] - it.pts[3] - 4) < 1e-6 || it.pts && it.pts.length === 4 && Math.abs(it.pts[3] - it.pts[1] - 4) < 1e-6 && Math.abs(it.pts[0] - it.pts[2]) < 1e-6);
    assert.equal(vertical.length, 0, method + ': the 4 mm overhang line is gone');
    const slots = edge.filter(it => it.pts && it.pts.length === 4 && Math.abs(Math.abs(it.pts[2] - it.pts[0]) - 6) < 1e-6 && Math.abs(it.pts[1] - it.pts[3]) < 1e-6);
    assert.equal(slots.length, 2, method + ': the inside line stays, once per copy');
    assert.match(x.report.notes.join('\n'), /connector overhang\) and reach past/);
  }
});

test('export window: V-score / router-slot files named, with the panel edge or left out; a drawing layer takes them when ticked', () => {
  const ring = [0, 0, 30, 0, 30, 17, 27, 20, 0, 20]; ring.closed = true;
  const P = Panel.layout([0, 0, 30, 20], { profile: 'jlcpcb', method: 'vcut', rows: 2, cols: 2, frame: 'tb' }, { copper: [], outline: [ring] });
  assert.ok(P.routes.slots.some(q => !q.off));
  const ents = entries.map(e => e.name === 'b-Fab.gbr' ? Object.assign({}, e, { role: { kind: 'assembly', side: 'top' }, panel: { vcut: true, outline: true } }) : e);
  let x = PE.exportGerber(ents, P, { name: 'b', source: 'b', own: { vcut: { name: 'b-SCORE.gbr', outline: true }, mill: null } });
  const byName = Object.fromEntries(x.files.map(f => [f.name.split('/').pop(), f.data]));
  assert.ok(byName['b-SCORE.gbr'] && !byName['b-Vcut.gbr'], 'the typed name');
  const v = G.parseGerber(byName['b-SCORE.gbr'], 'v').items;
  assert.equal(v.length, P.vscores.filter(s => !s.off).length + 4, 'score lines + the panel edge');
  assert.ok(!byName['b-Mill.gbr'], 'mill file switched off');
  assert.ok(x.report.notes.some(n => /router-slot file is switched off.*\(nowhere\)/.test(n)));
  const fab = byName['b-Fab.gbr'];
  assert.ok(fab, 'the ticked assembly drawing is a panel layer now');
  const fi = G.parseGerber(fab, 'f').items.filter(it => Math.abs(it.w - 0.5) < 1e-9);
  assert.equal(fi.length, P.vscores.filter(s => !s.off).length, 'with the score lines, edge to edge, not cut');
  assert.ok(!x.report.skipped.some(s => s[0] === 'b-Fab.gbr'));
  // the slots on the drawing, at the bit width, and the mill file with the edge
  x = PE.exportGerber(ents.map(e => e.panel ? Object.assign({}, e, { panel: { mill: true } }) : e), P, { name: 'b', source: 'b', own: { mill: { name: 'b-R.gbr', outline: true } } });
  const f2 = Object.fromEntries(x.files.map(f => [f.name.split('/').pop(), f.data]));
  assert.ok(f2['b-Vcut.gbr'] && f2['b-R.gbr']);
  assert.match(f2['b-R.gbr'], /AperFunction,Profile/);
  assert.ok(G.parseGerber(f2['b-Fab.gbr'], 'f').items.some(it => Math.abs(it.w - P.routes.params.bit) < 1e-9), 'slots at the bit width');
  x = PE.exportGerber(entries, P, { name: 'b', source: 'b' });
  assert.ok(x.files.some(f => /b-Vcut\.gbr$/.test(f.name)) && x.report.skipped.some(s => s[0] === 'b-Fab.gbr'), 'without the window: as before');
});

test('the ODB++ reader module loads on its own and panel-export re-exports its readers', () => {
  const R = require('../www/panel-export-odb-read.js');
  for (const n of ['odbMatrix', 'odbStepHeader', 'odbFeatures', 'odbLoops', 'profileWithoutCircles', 'cutFeatures']) {
    assert.equal(typeof R[n], 'function', n);
  }
  assert.equal(PE.odbMatrix, R.odbMatrix);
  assert.equal(PE.profileWithoutCircles, R.profileWithoutCircles);
  const html = fs.readFileSync(path.join(__dirname, '../www/index.html'), 'utf8');
  assert.ok(html.indexOf('panel-export-odb-read.js') < html.indexOf('panel-export-odb.js'), 'the reader loads before the writer');
});

test('copper balance export: flashes, filled shapes and rib lines on copper and mask', () => {
  // two zones on opposite sides: dots as flashes on top, squares as regions on bottom
  const A = Panel.layout([0, 0, 30, 20], { profile: 'jlcpcb', method: 'vcut', rows: 2, cols: 2, balance: { on: true, zones: [
    { where: 'rails', pattern: 'dot', size: 0.8, pitchX: 2, pitchY: 2, sides: 'top' },
    { where: 'panel', pattern: 'square', size: 0.6, pitchX: 3, pitchY: 3, sides: 'bottom' },
  ] } });
  assert.ok(A.balance.counts.top > 20 && A.balance.counts.bottom > 20);
  const x = PE.exportGerber(entries, A, { name: 'b', source: 'b' });
  const byName = Object.fromEntries(x.files.map(f => [f.name.split('/').pop(), f.data]));
  const top = G.parseGerber(byName['b-F_Cu.gbr'], 't').items;
  const bot = G.parseGerber(byName['b-B_Cu.gbr'], 't').items;
  assert.equal(top.filter(it => it.fn === 'ComponentPad').length, A.balance.counts.top, 'one flash per dot');
  const squares = bot.filter(it => it.closed && it.pts && it.pts.length === 10);
  assert.equal(squares.length, A.balance.counts.bottom, 'one filled 4-corner region per square');
  assert.ok(x.report.notes.some(n => /Copper balance: \d+ thieving features/.test(n)));
  // rib patterns: drawn lines at the feature width, the mask 0.1 mm wider
  const B = Panel.layout([0, 0, 30, 20], { profile: 'jlcpcb', method: 'vcut', rows: 2, cols: 2, balance: { on: true, zones: [
    { where: 'rails', pattern: 'grid', size: 0.4, fill: 40, sides: 'top', mask: true },
    { where: 'rails', pattern: 'line', size: 0.8, pitchX: 2, pitchY: 2, sides: 'bottom' },
  ] } });
  assert.ok(B.balance.features.some(f => f.w === 0.4) && B.balance.features.some(f => f.w === 0.8));
  const y = PE.exportGerber(entries, B, { name: 'b', source: 'b' });
  const names = Object.fromEntries(y.files.map(f => [f.name.split('/').pop(), f.data]));
  const rib = G.parseGerber(names['b-F_Cu.gbr'], 't').items.filter(it => Math.abs((it.w || 0) - 0.4) < 0.005 && it.pts && !it.closed);
  assert.ok(rib.length > 10 && rib.every(it => it.pts.length >= 4), 'grid lines at 0.4 mm');
  const lineB = G.parseGerber(names['b-B_Cu.gbr'], 't').items.filter(it => Math.abs((it.w || 0) - 0.8) < 0.005 && it.pts && !it.closed);
  assert.ok(lineB.length > 3, 'bottom lines at 0.8 mm');
  const mask = G.parseGerber(names['b-F_Mask.gbr'], 'm').items.filter(it => Math.abs((it.w || 0) - 0.5) < 0.005 && it.pts && !it.closed);
  assert.equal(mask.length, rib.length, 'mask openings 0.1 mm wider over the grid');
});

test('ODB++ export: copper balance ribs are L lines at the feature width', () => {
  const src = odbJob();
  const P = Panel.layout([0, 0, 40, 30], { profile: 'generic', method: 'vcut', rows: 2, cols: 2, frame: 'tb', rail: { t: 8, b: 8 },
    balance: { on: true, zones: [{ where: 'rails', pattern: 'grid', size: 0.4, fill: 40, sides: 'top', mask: true }] } });
  assert.ok(P.balance.counts.top > 5);
  const x = PE.exportOdb(src, P, { name: 'demo', source: 'demo' });
  const f = new Map(x.files.map(e => [e.name, typeof e.data === 'string' ? e.data : new TextDecoder('latin1').decode(e.data)]));
  const feat = n => f.get('demo-panel/steps/panel/layers/' + n + '/features');
  // the 0.4 mm line width is a round symbol; every balance segment is an L record using it
  assert.match(feat('top'), /^\$\d+ r400$/m, 'a 0.4 mm round symbol');
  const ribLines = feat('top').split('\n').filter(l => /^L /.test(l) && / P 0$/.test(l));
  assert.ok(ribLines.length > 5, 'grid lines on the panel top layer');
  assert.match(feat('smt'), /^\$\d+ r500$/m, 'the mask openings are 0.5 mm round');
  assert.ok(feat('smt').split('\n').filter(l => /^L /.test(l)).length > 5, 'mask lines');
  assert.ok(x.report.notes.some(n => /Copper balance: \d+ thieving features/.test(n)));
});

test('writeGerber: a mirrored copy reflects arcs and flips their direction', () => {
  const R = PE.readGerber(INCH);
  const m = Panel.transformOf([0, 0, 12, 12], 0, 20, 10, true);
  const out = PE.writeGerber(R, [{ rot: 0, m }], { source: 'x' });
  const R2 = PE.readGerber(out.text);
  const src = R.ops.filter(o => o.k === 'arc'), got = R2.ops.filter(o => o.k === 'arc');
  assert.equal(got.length, src.length);
  const near = (a, b) => Math.abs(a - b) < 1e-6;
  for (const a of src) {
    const w0 = Panel.apply(m, a.x0, a.y0), w1 = Panel.apply(m, a.x, a.y), wc = Panel.apply(m, a.cx, a.cy);
    const g = got.find(q => near(q.x0, w0[0]) && near(q.y0, w0[1]) && near(q.x, w1[0]) && near(q.y, w1[1]) && near(q.cx, wc[0]) && near(q.cy, wc[1]));
    assert.ok(g, 'transformed arc present');
    assert.equal(g.cw, !a.cw, 'arc direction flips under the mirror');
  }
});
