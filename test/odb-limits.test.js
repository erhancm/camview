'use strict';
// ODB++ limits: a small features file must not be able to ask for gigabytes
// through a repeated pad symbol or a long outline, and a stephdr's NX/NY grid
// must not multiply into millions of instances.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const OF = require('../www/odb-features.js');

// A symbol with a many-point outline, as its own symbols/<name>/features file.
function bigSymbol(points) {
  let s = 'UNITS=MM\nS P 0\nOB 0 0 I\n';
  for (let i = 0; i < points; i++) s += 'OS ' + (i % 10) + ' ' + (i % 7) + '\n';
  return s + 'OE\nSE\n';
}
const padsFile = n => {
  const l = ['UNITS=MM', '$0 bigsym M 0'];
  for (let i = 0; i < n; i++) l.push('P ' + (i % 50) + ' ' + (i / 50 | 0) + ' 0 P 0 0 0 ~~');
  return l.join('\n') + '\n';
};
const symOf = text => name => name === 'bigsym' ? text : undefined;

test('a repeated pad symbol hits the point budget instead of copying gigabytes', () => {
  const parse = () => OF.parseOdbFeatures(padsFile(500), symOf(bigSymbol(400)), {}, () => {}, { maxPts: 20000 });
  assert.throws(parse, /more than 20,000 points/);
});

test('one very long outline hits the point budget', () => {
  const text = 'UNITS=MM\nS P 0\nOB 0 0 I\n' + 'OS 1 1\n'.repeat(300) + 'OE\nSE\n';
  assert.throws(() => OF.parseOdbFeatures(text, () => undefined, {}, () => {}, { maxPts: 500 }), /more than 500 points/);
});

test('too many pads hit the object budget', () => {
  const text = 'UNITS=MM\n$0 r1 M 0\n' + 'P 0 0 0 P 0 0 0 ~~\n'.repeat(60);
  assert.throws(() => OF.parseOdbFeatures(text, () => undefined, {}, () => {}, { maxOps: 50 }), /more than 50 objects/);
});

test('a normal file parses unchanged under the default budgets', () => {
  const text = 'UNITS=MM\n$0 r1 M 0\nP 1 2 0 P 0 0 0 ~~\nP 3 4 0 P 0 0 0 ~~\n';
  const ops = OF.parseOdbFeatures(text, () => undefined);
  assert.equal(ops.length, 2);
  assert.equal(ops[0].rings[0].length, 48); // the standard r1 round symbol, 24 points
  assert.ok(Math.abs(ops[0].rings[0][0] - 1.0005) < 1e-9 && Math.abs(ops[0].rings[0][1] - 2) < 1e-9);
});

test('pad symbols nested deeper than the cap are refused; a cycle just stops', () => {
  const file = n => {
    const m = /^zz(\d+)$/.exec(n);
    if (!m) return undefined;
    const i = +m[1];
    return i === 9 ? bigSymbol(3) : 'UNITS=MM\n$0 zz' + (i + 1) + ' M 0\nP 0 0 0 P 0 0 0 ~~\n';
  };
  assert.throws(() => OF.parseOdbFeatures('UNITS=MM\n$0 zz0 M 0\nP 0 0 0 P 0 0 0 ~~\n', file), /nested more than 8 deep/);
  const cycle = n => n === 'loop' ? 'UNITS=MM\n$0 loop M 0\nP 0 0 0 P 0 0 0 ~~\n' : undefined;
  assert.doesNotThrow(() => OF.parseOdbFeatures('UNITS=MM\n$0 loopx M 0\nP 0 0 0 P 0 0 0 ~~\n', cycle), 'a self-referencing symbol is cached, not infinite');
});

// app-odb.js is a classic script: load it with the modules it reads from the
// page's globals, then call odbInstances the way the viewer does.
function appOdb() {
  const W = path.join(__dirname, '..', 'www');
  const ctx = { console, performance, Math, Date, Set, Map, Object, Array, Number, String, JSON, Error, setTimeout };
  vm.createContext(ctx);
  ctx.OdbFeatures = OF;
  ctx.PanelExport = require('../www/panel-export-odb-read.js');
  vm.runInContext(fs.readFileSync(path.join(W, 'pads.js'), 'utf8'), ctx, { filename: 'pads.js' });
  vm.runInContext(fs.readFileSync(path.join(W, 'app-odb.js'), 'utf8'), ctx, { filename: 'app-odb.js' });
  return ctx;
}
function jobFiles(nx, ny) {
  const f = new Map();
  f.set('job/matrix/matrix', 'LAYER {\nROW=1\nNAME=TOP\nTYPE=SIGNAL\nCONTEXT=BOARD\n}\nSTEP {\nCOL=1\nNAME=panel\n}\n');
  f.set('job/misc/info', 'UNITS=MM\n');
  f.set('job/steps/panel/stephdr', 'UNITS=MM\nX_DATUM=0\nY_DATUM=0\nSTEP-REPEAT {\nNAME=board\nX=0\nY=0\nDX=10\nDY=10\nNX=' + nx + '\nNY=' + ny + '\nANGLE=0\n}\n');
  f.set('job/steps/board/stephdr', 'UNITS=MM\n');
  return f;
}
const insts = (ctx, files) => { ctx.__files = files; return vm.runInContext('odbInstances(__files, "job/", "panel")', ctx); };

test('a step-and-repeat grid over the copy cap is refused', () => {
  const ctx = appOdb();
  assert.throws(() => insts(ctx, jobFiles(1000, 1000)), /repeats a step more than 4,096 times/);
  assert.throws(() => insts(ctx, jobFiles(1e9, 1e9)), /repeats a step more than 4,096 times/);
});

test('a small step-and-repeat grid expands as before', () => {
  const out = insts(appOdb(), jobFiles(2, 3));
  assert.equal(out.length, 7);
  assert.equal(JSON.stringify(out.map(i => i.tag)), JSON.stringify(['', 'Board_1-', 'Board_2-', 'Board_3-', 'Board_4-', 'Board_5-', 'Board_6-']));
  assert.equal(JSON.stringify(out[2].m.slice(4)), '[10,0]');
});

test('missing or zero NX/NY counts as one copy', () => {
  const ctx = appOdb();
  assert.equal(insts(ctx, jobFiles(0, -3)).length, 2);
});

test('non-numeric stephdr numbers are reported, not placed at NaN', () => {
  const ctx = appOdb();
  const badAngle = jobFiles(2, 2);
  badAngle.set('job/steps/panel/stephdr', 'UNITS=MM\nSTEP-REPEAT {\nNAME=board\nX=0\nY=0\nDX=10\nDY=10\nNX=2\nNY=2\nANGLE=1e999\n}\n');
  assert.throws(() => insts(ctx, badAngle), /ODB\+\+ step PANEL has an invalid ANGLE in STEP-REPEAT: "1e999"/);
  const badDatum = jobFiles(2, 2);
  badDatum.set('job/steps/board/stephdr', 'UNITS=MM\nX_DATUM=NaN\n');
  assert.throws(() => insts(ctx, badDatum), /ODB\+\+ step BOARD has an invalid X_DATUM in stephdr: "NaN"/);
});

const designFiles = () => {
  const f = new Map();
  f.set('job/matrix/matrix', 'LAYER {\nROW=1\nCONTEXT=BOARD\nTYPE=SIGNAL\nNAME=TOP\nPOLARITY=POSITIVE\n}\nLAYER {\nROW=2\nCONTEXT=MISC\nTYPE=DOCUMENT\nNAME=ASSY_DOC\nPOLARITY=POSITIVE\n}\nSTEP {\nCOL=1\nNAME=CAD\n}\n');
  f.set('job/misc/info', 'UNITS=MM\n');
  f.set('job/steps/cad/stephdr', 'UNITS=MM\n');
  f.set('job/steps/cad/profile', 'U MM\nS P 0\nOB 0 0 I\nOS 20 0\nOS 20 10\nOS 0 10\nOS 0 0\nOE\nSE\n');
  f.set('job/steps/cad/layers/top/features', 'UNITS=MM\n$0 r500\nP 5 5 0 P 0 0\n');
  f.set('job/steps/cad/layers/assy_doc/features', 'UNITS=MM\n$0 r100\nL 1 1 9 1 0 0\nL 1 2 9 2 0 0\n');
  return f;
};

test('DOCUMENT layers stay unparsed until shown, then materialize their items', () => {
  const ctx = appOdb();
  const model = vm.runInContext('buildOdbDesign(__f)', Object.assign(ctx, { __f: designFiles() }));
  const doc = Object.values(model.layers).find(l => l.lazy);
  assert.ok(doc, 'the DOCUMENT layer is marked lazy');
  assert.equal(doc.type, 'DOCUMENT');
  assert.equal(model.items.length, 1, 'only the board outline is built; copper items stay deferred');
  assert.equal(model.layers[doc.num].count, undefined);
  assert.equal(model.layers[doc.num].tc, undefined);
  doc.vis = false;
  assert.equal(vm.runInContext('odbMaterializeVisible(__m)', Object.assign(ctx, { __m: model })), false);
  assert.equal(model.items.length, 1);
  doc.vis = true;
  assert.equal(vm.runInContext('odbMaterializeVisible(__m)', Object.assign(ctx, { __m: model })), true);
  assert.equal(model.items.length, 3);
  assert.equal(model.layers[doc.num].count, 2);
  assert.equal(model.layers[doc.num].lazy, undefined);
  const lines = model.items.filter(it => it.L === doc.num);
  assert.equal(JSON.stringify(lines.map(it => it.pts)), '[[1,1,9,1],[1,2,9,2]]');
  assert.equal(JSON.stringify(lines.map(it => it.cls)), '["line","line"]');
  assert.equal(model._odbRev, 1);
});

test('odbMaterializeAll builds every lazy layer for exports and panel work', () => {
  const ctx = appOdb();
  const model = vm.runInContext('buildOdbDesign(__f)', Object.assign(ctx, { __f: designFiles() }));
  assert.equal(vm.runInContext('odbMaterializeAll(__m)', Object.assign(ctx, { __m: model })), true);
  assert.equal(model.items.length, 4);
  assert.equal(Object.values(model.layers).filter(l => l.lazy).length, 0);
  assert.equal(vm.runInContext('odbMaterializeAll(__m)', Object.assign(ctx, { __m: model })), false);
});

const hiddenLayerFiles = () => {
  const f = new Map();
  const layer = (row, type, name) => 'LAYER {\nROW=' + row + '\nCONTEXT=BOARD\nTYPE=' + type + '\nNAME=' + name + '\nPOLARITY=POSITIVE\n}\n';
  f.set('job/matrix/matrix',
    layer(1, 'SIGNAL', 'TOP') + layer(2, 'SOLDER_MASK', 'SM_TOP') + layer(3, 'SOLDER_MASK', 'SM_BOT')
    + layer(4, 'SOLDER_PASTE', 'SP_TOP') + layer(5, 'COMPONENT', 'COMP_+_TOP')
    + 'STEP {\nCOL=1\nNAME=CAD\n}\n');
  f.set('job/misc/info', 'UNITS=MM\n');
  f.set('job/steps/cad/stephdr', 'UNITS=MM\n');
  f.set('job/steps/cad/profile', 'U MM\nS P 0\nOB 0 0 I\nOS 20 0\nOS 20 10\nOS 0 10\nOS 0 0\nOE\nSE\n');
  f.set('job/steps/cad/layers/top/features', 'UNITS=MM\n$0 r500\nP 5 5 0 P 0 0\n');
  for (const nm of ['sm_top', 'sm_bot', 'sp_top', 'comp_+_top'])
    f.set('job/steps/cad/layers/' + nm + '/features', 'UNITS=MM\n$0 r100\nL 1 1 9 1 0 0\nL 1 2 9 2 0 0\n');
  return f;
};

test('default-hidden mask, paste and component layers stay unparsed until shown', () => {
  const ctx = appOdb();
  const model = vm.runInContext('buildOdbDesign(__f)', Object.assign(ctx, { __f: hiddenLayerFiles() }));
  const hidden = Object.values(model.layers).filter(l => ['SM_TOP', 'SM_BOT', 'SP_TOP', 'COMP_+_TOP'].includes(l.name.toUpperCase()));
  assert.equal(hidden.length, 4, 'two mask, one paste and the top component layer');
  assert.ok(hidden.every(l => l.lazy), 'all four default-hidden layers are lazy');
  assert.equal(model.items.length, 1, 'only the board outline is built; copper items stay deferred');
  assert.equal(model._keyItems, 2, 'the panel/export settings key count is fixed at build time');
  assert.equal(model.items.filter(it => it.L !== 'BOARD' && it.L !== 1).length, 0);
  // what prepareDesignModel does after the build: group by layer, keeping empty rows for lazy layers
  model.byLayer = {};
  for (const it of model.items) (model.byLayer[it.L] || (model.byLayer[it.L] = [])).push(it);
  for (const l of Object.values(model.layers)) if (l.lazy && !model.byLayer[l.num]) model.byLayer[l.num] = [];
  model.layers[hidden[0].num].vis = true;
  for (const l of hidden.slice(1)) l.vis = false;
  assert.equal(vm.runInContext('odbMaterializeVisible(__m)', Object.assign(ctx, { __m: model })), true);
  assert.equal(model.layers[hidden[0].num].lazy, undefined);
  assert.equal(model.layers[hidden[0].num].count, 2);
  assert.equal(model.items.length, 3);
  assert.equal(Object.values(model.layers).filter(l => l.lazy).length, 3, 'the other hidden layers stay unparsed');
  assert.equal(vm.runInContext('odbMaterializeAll(__m)', Object.assign(ctx, { __m: model })), true);
  assert.equal(model.items.length, 10);
  assert.equal(model._keyItems, 2, 'materializing layers leaves the settings key count unchanged');
  assert.equal(Object.values(model.layers).filter(l => l.lazy).length, 0);
  for (const l of hidden) {
    assert.equal(l.count, 2);
    const list = model.byLayer[l.num];
    assert.equal(list.length, 2, 'materialized items are grouped in byLayer');
    assert.ok(list.every(it => it.L === l.num && it.cls === 'line'));
  }
  assert.equal(vm.runInContext('odbMaterializeAll(__m)', Object.assign(ctx, { __m: model })), false);
});

test('features without attributes share one empty attrs object', () => {
  const ops = OF.parseOdbFeatures('UNITS=MM\n$0 r1 M 0\nP 1 2 0 P 0 0 0 ~~\nP 3 4 0 P 0 0 0 ~~\n', () => undefined);
  assert.equal(ops.length, 2);
  assert.equal(ops[0].attrs, ops[1].attrs);
  assert.ok(Object.isFrozen(ops[0].attrs));
  const attr = OF.parseOdbFeatures('UNITS=MM\n$0 r1 M 0\n@0 Value\nP 1 2 0 P 0 0 0 ~~;0=value\n', () => undefined);
  assert.equal(attr[0].attrs.Value, 'value');
});

test('repeated feature attributes share one object; CRLF files drop the carriage return', () => {
  const text = 'UNITS=MM\r\n$0 r1 M 0\r\n@0 Value\r\nP 1 2 0 P 0 0 0 ~~;0=abc\r\nP 3 4 0 P 0 0 0 ~~;0=abc\r\n';
  const ops = OF.parseOdbFeatures(text, () => undefined);
  assert.equal(ops.length, 2);
  assert.equal(ops[0].attrs.Value, 'abc');
  assert.equal(ops[0].attrs, ops[1].attrs);
  assert.ok(Object.isFrozen(ops[0].attrs));
});

test('an eda FID before any SNT is ignored; FIDs after it link features', () => {
  const ctx = appOdb();
  const eda = vm.runInContext('parseOdbEda(__t)', Object.assign(ctx, { __t: 'LYR top bottom\nFID C 0 1\nSNT TOP T 0 0\nFID C 0 2\nFID C 0 3\n' }));
  const m = eda.fids.get('top');
  assert.ok(m.has(2) && m.has(3));
  assert.ok(!m.has(1));
  assert.equal(m.get(2).kind, 'TOP');
});
