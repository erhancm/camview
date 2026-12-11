'use strict';
// The export window's file model (www/export-files.js): rows, names, filters.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const G = require('../www/gerber.js');
const EF = require('../www/export-files.js');
const PC = require('../www/panel-convert.js');
const PE = require('../www/panel-export.js');
const PADS = require('../www/pads.js');

const gbr = fn => `%FSLAX46Y46*%\n%MOMM*%\n${fn ? `%TF.FileFunction,${fn}*%\n` : ''}%ADD10C,0.1*%\nD10*\nX0Y0D02*\nX1000000Y0D01*\nM02*\n`;
const drl = 'M48\nMETRIC\nT1C0.3\n%\nT1\nX1.0Y1.0\nM30\n';
const SET = [
  { name: 'x/board-B_Cu.gbr', text: gbr('Copper,L4,Bot') },
  { name: 'x/board-F_Cu.gbr', text: gbr('Copper,L1,Top') },
  { name: 'x/board-In1_Cu.gbr', text: gbr('Copper,L2,Inr') },
  { name: 'x/board-In2_Cu.gbr', text: gbr('Copper,L3,Inr') },
  { name: 'x/board-F_Mask.gbr', text: gbr('Soldermask,Top') },
  { name: 'x/board-B_Silkscreen.gbr', text: gbr('Legend,Bot') },
  { name: 'x/board-Edge_Cuts.gbr', text: gbr('Profile,NP') },
  { name: 'x/board-PTH.drl', text: drl },
  { name: 'x/board-NPTH.drl', text: drl },
  { name: 'x/notes.txt', text: 'hello' },
  { name: 'x/board-job.gbrjob', text: JSON.stringify({ FilesAttributes: [{ Path: 'board-F_Cu.gbr', FileFunction: 'Copper,L1,Top' }, { Path: 'board-F_Mask.gbr', FileFunction: 'Soldermask,Top' }] }) },
];

test('Gerber rows: classified, copper numbered top to bottom, job files apart', () => {
  const { rows, jobs } = EF.gerberRows(SET);
  assert.equal(jobs.length, 1);
  assert.deepEqual(rows.map(r => r.label), ['Top copper', 'Inner 1 copper', 'Inner 2 copper', 'Bottom copper', 'Top soldermask', 'Bottom silkscreen', 'Board outline', 'Drill, plated', 'Drill, non-plated', 'notes.txt']);
  assert.deepEqual(rows.filter(r => r.kind === 'copper').map(r => r.idx), [1, 2, 3, 4]);
});

test('Gerber rows: a drill drawing named Drill.GBR is a document row, not a second drill', () => {
  const drawing = '%FSLAX45Y45*%\n%MOMM*%\n%ADD27C,0.2032*%\nD27*\nX0Y0D02*\nX100000Y0D01*\nM02*\n';
  const { rows } = EF.gerberRows([{ name: 'B Drill.DRL', text: 'M48\nMETRIC,TZ\nT01C0.8\n%\nT01\nX1000Y1000\nM30\n' }, { name: 'B Drill.GBR', text: drawing }]);
  assert.deepEqual(rows.map(r => r.kind), ['drill', 'other']);
});

test('autoNames: each scheme, unique names, files without a role keep theirs', () => {
  const { rows } = EF.gerberRows(SET);
  const p = EF.autoNames(rows, 'my board', 'protel');
  assert.deepEqual(rows.map(r => p[r.id]), ['my_board.GTL', 'my_board.G1', 'my_board.G2', 'my_board.GBL', 'my_board.GTS', 'my_board.GBO', 'my_board.GKO', 'my_board-PTH.DRL', 'my_board-NPTH.DRL', 'notes.txt']);
  const k = EF.autoNames(rows, 'b', 'kicad');
  assert.equal(k['x/board-In2_Cu.gbr'], 'b-In2_Cu.gbr');
  const d = EF.autoNames(rows, 'b', 'plain');
  assert.equal(d['x/board-B_Silkscreen.gbr'], 'b-silkscreen-bottom.gbr');
  // two files of one role
  const two = EF.gerberRows([SET[1], { name: 'y/top2.gbr', text: gbr('Copper,L1,Top') }, SET[0]]).rows;
  const n = Object.values(EF.autoNames(two, 'b', 'protel'));
  assert.equal(new Set(n.map(s => s.toLowerCase())).size, n.length);
});

test('gerberFiles: left-out files drop, renames apply, the job file follows', () => {
  const sel = { off: { 'x/board-F_Mask.gbr': true, 'x/notes.txt': true }, names: { 'x/board-F_Cu.gbr': 'top.gtl', 'x/board-B_Cu.gbr': 'sub/../TOP.GTL' } };
  const files = EF.gerberFiles(SET, sel, 'out/');
  const names = files.map(f => f.name);
  assert.ok(names.includes('out/top.gtl'));
  assert.ok(names.includes('out/TOP-2.GTL'), 'a clash is made unique and folders are stripped');
  assert.ok(!names.some(n => /F_Mask|notes/.test(n)));
  const job = JSON.parse(files.find(f => /gbrjob$/.test(f.name)).data);
  assert.deepEqual(job.FilesAttributes.map(f => f.Path), ['top.gtl']);
  // the renamed files still read as the same layers (X2 attributes)
  const back = G.buildDesign(files.map(f => ({ name: f.name, text: f.data })));
  assert.ok(back.layers[1] && back.layers[1].copper);
});

const fixture = n => fs.readFileSync(path.join(__dirname, 'fixtures', n), 'latin1');
test('ODB++ rows and odbFilter: layers out of the matrix and the steps, rows renumbered', () => {
  const M = PADS.buildModel(PADS.parseLayout(fixture('synthetic-pads.asc')));
  const B = PC.fromPads(M, { k: PADS.unitMM(M.units), name: 'synth' });
  const J = PC.toOdb(B, { name: 'synth' });
  const rows = EF.odbRows(J.files);
  assert.ok(rows.length >= 8);
  assert.ok(rows.filter(r => r.kind === 'copper').every(r => r.fixed));
  const silk = rows.filter(r => r.kind === 'silk');
  assert.equal(silk.length, 2);
  assert.deepEqual(silk.map(r => r.side).sort(), ['bottom', 'top']);
  const off = { [silk[0].id]: true };
  const F = EF.odbFilter(J.files, off);
  const root = EF.odbRoot(F);
  const mx = PE.odbMatrix(F.get(root + 'matrix/matrix'));
  assert.equal(mx.layers.length, rows.length - 1);
  assert.deepEqual(mx.layers.map(l => +l.ROW), mx.layers.map((_, i) => i + 1));
  assert.ok(![...F.keys()].some(p => p.toLowerCase().includes('/layers/' + silk[0].id.toLowerCase() + '/')));
  assert.equal(EF.odbFilter(J.files, {}), J.files);
});

test('ODB++ odbNames / odbRename: matrix names and layer folders, copper kept, clashes refused', () => {
  const M = PADS.buildModel(PADS.parseLayout(fixture('synthetic-pads.asc')));
  const J = PC.toOdb(PC.fromPads(M, { k: PADS.unitMM(M.units), name: 'synth' }), { name: 'synth' });
  const rows = EF.odbRows(J.files);
  const cu = rows.find(r => r.kind === 'copper'), [s1, s2] = rows.filter(r => r.kind === 'silk');
  const { names, clash } = EF.odbNames(rows, { [cu.id]: 'x', [s1.id]: 'Legend Top!', [s2.id]: cu.id });
  assert.deepEqual(names, { [s1.id]: 'legend_top' });
  assert.deepEqual(clash, [s2.id]);
  const F = EF.odbRename(J.files, names), root = EF.odbRoot(F);
  const mx = PE.odbMatrix(F.get(root + 'matrix/matrix'));
  assert.ok(mx.layers.some(l => l.NAME === 'LEGEND_TOP'));
  assert.ok(!mx.layers.some(l => l.NAME.toLowerCase() === s1.id.toLowerCase()));
  assert.ok([...F.keys()].some(p => p.includes('/layers/legend_top/')));
  assert.ok(![...F.keys()].some(p => p.toLowerCase().includes('/layers/' + s1.id.toLowerCase() + '/')));
  assert.equal(F.size, J.files.size);
  assert.equal(EF.odbRename(J.files, {}), J.files);
  assert.ok(EF.odbRows(F).find(r => r.name === 'LEGEND_TOP' && r.kind === 'silk'));
});

test('names after the prefix: *rest follows the base; a converted layer name is not prefixed twice', () => {
  assert.equal(EF.prefix('SET 1 POWER'), 'SET_1_POWER');
  assert.equal(EF.expandName('*.GBS', 'SET 1'), 'SET_1.GBS');
  assert.equal(EF.expandName('own.gbr', 'SET 1'), 'own.gbr');
  const n = EF.autoNames([{ id: 'a', kind: 'other', name: 'SET_1-PLOT-INFO', out: 'x.gbr' }, { id: 'b', kind: 'assembly', side: 'bottom', out: 'y.gbr' }], 'SET 1', 'protel');
  assert.equal(n.a, 'SET_1-PLOT-INFO.gbr');
  assert.equal(n.b, 'SET_1-assembly-bottom.gbr');
});
