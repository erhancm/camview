'use strict';
// The export window's layer map (www/export-map.js): inputs to output files and layers.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const G = require('../www/gerber.js');
const EF = require('../www/export-files.js');
const EM = require('../www/export-map.js');
const PC = require('../www/panel-convert.js');
const PE = require('../www/panel-export.js');
const PADS = require('../www/pads.js');

const gbr = (fn, x = 1000000) => `%FSLAX46Y46*%\n%MOMM*%\n${fn ? `%TF.FileFunction,${fn}*%\n` : ''}%ADD10C,0.1*%\nD10*\nX0Y0D02*\nX${x}Y0D01*\nM02*\n`;
const drl = 'M48\nMETRIC\nT1C0.3\n%\nT1\nX1.0Y1.0\nM30\n';
const SET = [
  { name: 'x/board-F_Cu.gbr', text: gbr('Copper,L1,Top') },
  { name: 'x/board-B_Cu.gbr', text: gbr('Copper,L2,Bot') },
  { name: 'x/board-F_Mask.gbr', text: gbr('Soldermask,Top') },
  { name: 'x/weird-layer.gbr', text: gbr(null, 2000000) },
  { name: 'x/also-weird.gbr', text: gbr(null, 3000000) },
  { name: 'x/board-PTH.drl', text: drl },
  { name: 'x/board-job.gbrjob', text: JSON.stringify({ FilesAttributes: [{ Path: 'board-F_Cu.gbr', FileFunction: 'Copper,L1,Top' }, { Path: 'board-F_Mask.gbr', FileFunction: 'Soldermask,Top', FilePolarity: 'Negative' }] }) },
];

test('default map: recognised inputs get their own output, unknown ones stay unassigned', () => {
  const { rows } = EF.gerberRows(SET);
  const map = EM.defaultMap(rows);
  assert.deepEqual(map.outs.map(o => o.kind), ['copper', 'copper', 'mask', 'drill']);
  assert.ok(!map.links.some(([i]) => /weird/.test(i)));
  const R = EM.applyGerber(SET, map, { base: 'b' });
  assert.deepEqual(R.unused.sort(), ['x/also-weird.gbr', 'x/weird-layer.gbr']);
  // one input in its own role: the file unchanged, under its own name
  const top = R.entries.find(e => e.name === 'board-F_Cu.gbr');
  assert.equal(top.text, SET[0].text);
  assert.equal(R.entries.find(e => /gbrjob$/.test(e.name)).name, 'board-job.gbrjob');
});

test('an unrecognised layer assigned to a new top paste output: X2 role, job entry, auto name', () => {
  const { rows } = EF.gerberRows(SET);
  const map = EM.defaultMap(rows);
  map.outs.push({ id: 'n1', kind: 'paste', side: 'top' });
  map.links.push(['x/weird-layer.gbr', 'n1']);
  const R = EM.applyGerber(SET, map, { base: 'b', scheme: 'protel' });
  const p = R.entries.find(e => e.output === 'n1');
  assert.equal(p.name, 'b.GTP');
  assert.match(p.text, /%TF\.FileFunction,Paste,Top\*%/);
  assert.deepEqual(p.role, { kind: 'paste', side: 'top', plated: undefined, order: undefined, name: undefined, doc: undefined });
  const back = G.buildDesign(R.entries.filter(e => !/gbrjob/.test(e.name)));
  assert.ok(Object.values(back.layers).some(l => String(l.type).toUpperCase() === 'PASTE_MASK'), 'the viewer reads it as paste');
  const job = JSON.parse(R.entries.find(e => /gbrjob$/.test(e.name)).text);
  assert.deepEqual(job.FilesAttributes.map(f => [f.Path, f.FileFunction]), [['board-F_Cu.gbr', 'Copper,L1,Top'], ['board-B_Cu.gbr', 'Copper,L2,Bot'], ['board-F_Mask.gbr', 'Soldermask,Top'], ['board-PTH.drl', 'Plated,1,2,PTH'], ['b.GTP', 'Paste,Top']]);
  assert.equal(job.FilesAttributes[2].FilePolarity, 'Negative', 'the old entry is kept where there was one');
  // the panel writer takes the role from the entry
  assert.equal(EF.gerberRows(R.entries).rows.find(r => r.id === 'b.GTP').kind, 'paste');
});

test('combined layers: one Gerber written anew from both; drill and Gerber cross over', () => {
  const { rows } = EF.gerberRows(SET);
  const map = { outs: [{ id: 's', kind: 'silk', side: 'top' }, { id: 'd', kind: 'drill', plated: false }], links: [['x/weird-layer.gbr', 's'], ['x/also-weird.gbr', 's'], ['x/board-PTH.drl', 'd']] };
  const R = EM.applyGerber(SET, map, { base: 'b', names: { s: 'silk.gto' } });
  const s = R.entries.find(e => e.output === 's');
  assert.equal(s.name, 'silk.gto');
  assert.match(s.text, /%TF\.FileFunction,Legend,Top\*%/);
  const D = G.buildDesign([{ name: s.name, text: s.text }]);
  assert.equal(D.items.length, 2, 'both strokes');
  assert.ok(R.notes.some(n => /combined/.test(n)));
  const d = R.entries.find(e => e.output === 'd');
  assert.equal(d.name, 'b-NPTH.DRL');
  assert.match(d.text, /TF\.FileFunction,NonPlated/);
  assert.equal(d.role.plated, false);
  assert.equal(R.unused.length, 3);
});

test('resolve: stale links drop, new recognised inputs join, ODB++ copper stays linked', () => {
  const { rows } = EF.gerberRows(SET);
  const stored = { outs: [{ id: 'n1', kind: 'paste', side: 'top' }], links: [['x/weird-layer.gbr', 'n1'], ['gone.gbr', 'n1']], known: rows.filter(r => r.kind !== 'mask').map(r => r.id) };
  const m = EM.resolve(rows, stored);
  assert.deepEqual(m.links, [['x/weird-layer.gbr', 'n1'], ['x/board-F_Mask.gbr', 'x/board-F_Mask.gbr']]);
  const O = EM.outputs(rows, m);
  assert.equal(O.find(o => o.id === 'n1').label, 'Top paste');
  // a catalog that marks what is missing
  const cat = EM.catalog('gerber', O);
  assert.ok(cat.find(c => c.kind === 'paste' && c.side === 'bottom').missing);
  assert.ok(!cat.find(c => c.kind === 'paste' && c.side === 'top').missing);
});

const fixture = n => fs.readFileSync(path.join(__dirname, 'fixtures', n), 'latin1');
// the synthetic layout plus a drawing layer without a fabrication role (a copy of the top silkscreen's objects)
function padsModel() {
  const M = PADS.buildModel(PADS.parseLayout(fixture('synthetic-pads.asc')));
  M.layers[25] = { num: 25, name: 'Drill Drawing', type: 'GENERAL' };
  for (const it of M.items.filter(i => String(i.L) === '26')) M.items.push(Object.assign({}, it, { L: 25 }));
  return M;
}
test('ODB++: retype a document layer to bottom silk, combine two layers, copy one, drop the rest', () => {
  const M = padsModel();
  const B = PC.fromPads(M, { k: PADS.unitMM(M.units), name: 'synth', keepAll: true });
  const J = PC.toOdb(B, { name: 'synth' });
  const rows = EF.odbRows(J.files);
  const docs = rows.filter(r => r.kind === 'doc' || r.kind === 'other');
  assert.ok(docs.length >= 1, 'keepAll brings the layers without a role along: ' + rows.map(r => r.name + ':' + r.kind).join(' '));
  const map = EM.defaultMap(rows);
  assert.ok(!map.links.some(([i]) => docs.some(d => d.id === i)), 'unrecognised layers are not exported by default');
  const silk = rows.filter(r => r.kind === 'silk'), topSilk = silk.find(r => r.side === 'top');
  // bottom silk output: drop the default one, put a document layer there instead
  const botOut = map.outs.find(o => o.kind === 'silk' && o.side === 'bottom');
  map.links = map.links.filter(l => l[1] !== botOut.id);
  map.links.push([docs[0].id, botOut.id]);
  // a combined custom layer from top silk + the document layer (top silk also stays as it is: a copy)
  map.outs.push({ id: 'c', kind: 'other', name: 'Combined' });
  map.links.push([topSilk.id, 'c'], [docs[0].id, 'c']);
  const R = EM.applyOdb(J.files, map, {});
  const root = EF.odbRoot(R.files), mx = PE.odbMatrix(R.files.get(root + 'matrix/matrix'));
  assert.deepEqual(mx.layers.map(l => +l.ROW), mx.layers.map((_, i) => i + 1));
  const L = n => mx.layers.find(l => l.NAME === n.toUpperCase());
  const back = EF.odbRows(R.files);
  const bs = back.find(r => r.name === R.names[botOut.id].toUpperCase());
  assert.equal(bs.kind, 'silk');
  assert.equal(bs.side, 'bottom', 'moved below the bottom copper: ' + mx.layers.map(l => l.NAME).join(' '));
  assert.equal(L(R.names.c).TYPE, 'DOCUMENT');
  assert.equal(L(R.names.c).CONTEXT, 'MISC');
  const feat = R.files.get(root + 'steps/pcb/layers/' + R.names.c + '/features');
  assert.ok(feat && /\nF \d+/.test(feat));
  assert.ok(L(topSilk.name), 'the top silk layer is still there');
  assert.equal(back.filter(r => r.kind === 'copper').length, rows.filter(r => r.kind === 'copper').length);
  assert.ok(![...R.files.keys()].some(p => p.includes('/layers/' + String(silk.find(r => r.side === 'bottom').name).toLowerCase() + '/')), 'the unassigned bottom silk is gone');
  assert.ok(R.notes.some(n => /combined/.test(n)));
});

test('converters keep the layers without a role when asked (keepAll), as Other files', () => {
  const M = padsModel();
  const B = PC.fromPads(M, { k: PADS.unitMM(M.units), name: 'synth', keepAll: true });
  const plain = PC.fromPads(M, { k: PADS.unitMM(M.units), name: 'synth' });
  assert.ok(B.extra && B.extra.length > 0);
  assert.ok(!plain.extra);
  const files = PC.toGerber(B, { name: 'synth' });
  assert.equal(files.length, PC.toGerber(plain, { name: 'synth' }).length + B.extra.length);
  assert.ok(files.some(f => /%TF\.FileFunction,Other,/.test(f.text)));
});

test('panel writer honours the map role of an Excellon file', () => {
  assert.equal(EM.fileFunction({ kind: 'copper', side: 'inner', idx: 2 }), 'Copper,L2,Inr');
  assert.equal(EM.setDrillFn(drl, 'NonPlated,1,2,NPTH').split('\n')[1], '; #@! TF.FileFunction,NonPlated,1,2,NPTH');
  assert.equal(EM.setGerberFn(gbr('Legend,Top'), 'Paste,Bot').match(/FileFunction,([^*]*)/)[1], 'Paste,Bot');
});

test('panel parts: one panel layer per kind of thing, each linked to its files on its own (a mask opening is not its copper pad)', () => {
  const o = (id, kind, side, n = 1) => ({ id, kind, side, ins: Array(n).fill({}) });
  const O = [o('t', 'copper', 'top'), o('i', 'copper', 'inner'), o('b', 'copper', 'bottom'), o('tm', 'mask', 'top'), o('bm', 'mask', 'bottom'), o('s', 'silk', 'top'), o('e', 'outline', ''), o('d', 'drill', ''), o('a', 'assembly', 'top')];
  const parts = (R, id) => R[id].map(p => p.part + (p.on ? '' : '-off'));
  let R = EM.panelParts(O, {});
  assert.deepEqual(parts(R, 't'), ['outline', 'fidpad', 'holepad', 'balance']);
  assert.deepEqual(parts(R, 'i'), ['outline', 'fidpad-off', 'balance'], 'inner copper may take the fiducial pads, off by default');
  assert.deepEqual(parts(R, 'tm'), ['outline', 'fidmask', 'holemask', 'bmask']);
  assert.deepEqual(parts(R, 's'), ['outline', 'text']);
  assert.deepEqual(parts(R, 'e'), ['outline']);
  assert.deepEqual(parts(R, 'd'), ['hole']);
  assert.deepEqual(parts(R, 'a'), ['outline-off', 'vcut-off', 'mill-off'], 'a drawing layer may take the edge, scores and slots, none by default');
  // each part fits the files of its kind only
  for (const [part, kind] of Object.entries(EM.PART_KIND)) for (const q of O) assert.equal(EM.partFits(q, part), q.kind === kind && !(part === 'holepad' && q.side === 'inner'), part + ' -> ' + q.id);
  R = EM.panelParts(O, { t: { fidpad: false }, tm: { outline: false }, bm: { fidmask: false }, i: { fidpad: true } });
  assert.deepEqual(parts(R, 't'), ['outline', 'fidpad-off', 'holepad', 'balance']);
  assert.deepEqual(parts(R, 'tm'), ['outline-off', 'fidmask', 'holemask', 'bmask'], 'the mask keeps its openings when its copper drops the pads');
  assert.deepEqual(parts(R, 'b'), ['outline', 'fidpad', 'holepad', 'balance'], 'the copper keeps its pads when its mask drops the openings');
  assert.deepEqual(parts(R, 'bm'), ['outline', 'fidmask-off', 'holemask', 'bmask']);
  assert.deepEqual(parts(R, 'i'), ['outline', 'fidpad', 'balance']);
  // what the exporters get: only what differs from the default, under their names (the file's role says pad or opening)
  assert.deepEqual(EM.panelSetOf(O[0], R.t), { fid: false });
  assert.deepEqual(EM.panelSetOf(O[1], R.i), { fid: true });
  assert.deepEqual(EM.panelSetOf(O[4], R.bm), { fid: false });
  assert.equal(EM.panelSetOf(O[2], R.b), undefined);
  assert.deepEqual(EM.panelSetOf(O[7], [{ part: 'hole', on: false }]), { drill: false });
  // pads without openings (top) and openings without pads (bottom) are reported, not changed
  assert.deepEqual(EM.panelMismatch(O, R).map(m => m.side + ' ' + m.part + ' ' + m.copper.join() + '/' + m.mask.join()), ['top fid /tm', 'bottom fid b/']);
  assert.deepEqual(EM.panelMismatch(O, EM.panelParts(O, { t: { holepad: false } })).map(m => m.side + ' ' + m.part), ['top hole']);
  assert.deepEqual(EM.panelMismatch(O, EM.panelParts(O, {})), []);
});

test('panel parts: older settings keep their output (mask following its copper, then fid/drill per file)', () => {
  const o = (id, kind, side) => ({ id, kind, side, ins: [{}] });
  const O = [o('t', 'copper', 'top'), o('b', 'copper', 'bottom'), o('tm', 'mask', 'top'), o('bm', 'mask', 'bottom'), o('d', 'drill', '')];
  let set = EM.migratePanelSet(O, { t: { fid: false, drill: false }, b: { drill: false }, bm: { drill: true }, d: { drill: false } });
  assert.deepEqual(set.t, { fidpad: false, holepad: false });
  assert.deepEqual(set.tm, { fidmask: false, holemask: false }, 'the mask takes what its copper had');
  assert.deepEqual(set.bm, { holemask: true }, 'a mask setting of its own is kept');
  assert.deepEqual(set.d, { hole: false });
  // saved under PR #97 (each file its own): renamed only, the mask does not take its copper's state
  set = EM.migratePanelSet(O, { t: { fid: false }, i: {} }, true);
  assert.deepEqual(set.t, { fidpad: false });
  assert.equal(set.tm, undefined);
  // already migrated: unchanged
  assert.deepEqual(EM.migratePanelSet(O, { t: { fidpad: false } }, true), { t: { fidpad: false } });
});

test('panel parts, ODB++: no outline part (the panel edge is the panel step profile)', () => {
  const o = (id, kind, side) => ({ id, kind, side, ins: [{}] });
  const O = [o('t', 'copper', 'top'), o('i', 'copper', 'inner'), o('tm', 'mask', 'top'), o('s', 'silk', 'top'), o('e', 'outline', ''), o('d', 'drill', '')];
  const R = EM.panelParts(O, { t: { holepad: false } }, 'odb');
  const parts = id => R[id].map(p => p.part + (p.on ? '' : '-off'));
  assert.deepEqual(parts('t'), ['fidpad', 'holepad-off', 'balance']);
  assert.deepEqual(parts('i'), ['fidpad-off', 'balance']);
  assert.deepEqual(parts('tm'), ['fidmask', 'holemask', 'bmask']);
  assert.deepEqual(parts('s'), ['text']);
  assert.deepEqual(parts('e'), []);
  assert.deepEqual(parts('d'), ['hole']);
  assert.equal(EM.partFits(O[4], 'outline', 'odb'), false);
});

test('applyGerber hands the switched panel parts on with each entry, the mask apart from its copper', () => {
  const { rows } = EF.gerberRows(SET);
  const map = EM.defaultMap(rows);
  const R = EM.applyGerber(SET, map, { base: 'b', panelOff: { 'x/board-F_Cu.gbr': { fidpad: false } } });
  const by = n => R.entries.find(e => e.output === n);
  assert.deepEqual(by('x/board-F_Cu.gbr').panel, { fid: false });
  assert.equal(by('x/board-F_Mask.gbr').panel, undefined);
  assert.equal(by('x/board-B_Cu.gbr').panel, undefined);
});

test('panel parts: V-scores and router slots are output files of their own; drawing layers may take them, never holes or pads', () => {
  const o = (id, kind, side) => ({ id, kind, side, ins: [{}] });
  const own = EM.ownOutputs(['vcut', 'mill']);
  assert.deepEqual(own.map(q => q.id + ' ' + q.label), ['panel:vcut V-scores', 'panel:mill Router slots']);
  const O = [o('a', 'assembly', 'top'), o('c', 'other', ''), o('n', 'doc', ''), o('t', 'copper', 'top'), o('d', 'drill', '')].concat(own);
  const R = EM.panelParts(O, { a: { vcut: true }, 'panel:vcut': { outline: true } });
  const parts = id => R[id].map(p => p.part + (p.on ? '' : '-off'));
  assert.deepEqual(parts('a'), ['outline-off', 'vcut', 'mill-off']);
  assert.deepEqual(parts('c'), ['outline-off', 'vcut-off', 'mill-off'], 'a custom layer too');
  assert.deepEqual(parts('n'), [], 'fabrication notes are copied as they are');
  assert.deepEqual(parts('panel:vcut'), ['vcut', 'outline']);
  assert.deepEqual(parts('panel:mill'), ['mill', 'outline-off']);
  for (const part of ['fidpad', 'fidmask', 'hole', 'holepad', 'holemask', 'text']) assert.equal(EM.partFits(O[0], part), false, part + ' on a drawing');
  for (const part of ['vcut', 'mill']) for (const q of O.slice(3, 5)) assert.equal(EM.partFits(q, part), false, part + ' on ' + q.kind);
  assert.deepEqual(EM.panelSetOf(O[0], R.a), { vcut: true });
  // ODB++ keeps them on ROUT layers of their own
  assert.deepEqual(EM.panelPartsOf(O[0], 'odb'), []);
});

test('applyGerber: the own V-score / router-slot files get their names (typed, or the default) and ticks', () => {
  const { rows } = EF.gerberRows(SET);
  const map = EM.defaultMap(rows);
  let R = EM.applyGerber(SET, map, { base: 'b', own: ['vcut', 'mill'] });
  assert.deepEqual(R.own, { vcut: { name: 'b-Vcut.gbr', outline: false }, mill: { name: 'b-Mill.gbr', outline: false } });
  R = EM.applyGerber(SET, map, { base: 'b', own: ['vcut', 'mill'], names: { 'panel:vcut': '*-SCORE.GBR' }, panelOff: { 'panel:vcut': { outline: true }, 'panel:mill': { mill: false } } });
  assert.deepEqual(R.own, { vcut: { name: 'b-SCORE.GBR', outline: true }, mill: null });
  assert.equal(EM.applyGerber(SET, map, { base: 'b' }).own.vcut, undefined, 'board export: none');
});
