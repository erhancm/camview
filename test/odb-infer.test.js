'use strict';
// ODB++ jobs whose matrix/matrix is missing: layers, step and units are
// inferred from the step files so large plain exports still open.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const OF = require('../www/odb-features.js');
const { loadOdbScripts, ODB_SCRIPTS } = require('./odb-context.js');

function appOdb() {
  const W = path.join(__dirname, '..', 'www');
  const ctx = { console, performance, Math, Date, Set, Map, Object, Array, Number, String, JSON, Error, setTimeout };
  vm.createContext(ctx);
  ctx.OdbFeatures = OF;
  ctx.PanelExport = require('../www/panel-export-odb-read.js');
  vm.runInContext(fs.readFileSync(path.join(W, 'pads.js'), 'utf8'), ctx, { filename: 'pads.js' });
  loadOdbScripts(ctx, W);
  return ctx;
}
const buildRaw = (ctx, files) => vm.runInContext('buildOdbDesign(__f)', Object.assign(ctx, { __f: files }));
const build = (ctx, files) => {
  const model = buildRaw(ctx, files);
  vm.runInContext('odbMaterializeCopper(__m)', Object.assign(ctx, { __m: model }));
  return model;
};

// No matrix, no misc/info, no stephdr: every features file leaves units out.
function noMatrixJob(info) {
  const f = new Map();
  if (info) f.set('job/misc/info', info);
  f.set('job/steps/cad/layers/top/features', '$0 r10\nP 1 2 0 P 0 0\n');
  f.set('job/steps/cad/layers/gnd2/features', '$0 r10\nL 0 0 5 0 0 0\n');
  f.set('job/steps/cad/layers/sig3/features', '$0 r10\nL 0 1 5 1 0 0\n');
  f.set('job/steps/cad/layers/bottom/features', '$0 r10\nL 0 2 5 2 0 0\n');
  f.set('job/steps/cad/layers/smt/features', '$0 r10\nP 2 2 0 P 0 0\n');
  f.set('job/steps/cad/layers/sst/features', '$0 r10\nL 0 3 5 3 0 0\n');
  f.set('job/steps/cad/layers/assy_ref_top/features', 'UNITS=MM\n$0 r10\nP 1 2 0 P 0 0\n');
  f.set('job/steps/cad/layers/mb-drl/features', '$0 r10\nL 0 4 5 4 0 0\n');
  return f;
}

test('a job without matrix/matrix opens: layers and step are inferred from the files', () => {
  const ctx = appOdb();
  const model = build(ctx, noMatrixJob());
  assert.equal(model.step, 'cad');
  assert.equal(model.maxLayer, 4);
  assert.deepEqual([1, 2, 3, 4].map(n => model.layers[n].name), ['TOP', 'GND2', 'SIG3', 'BOTTOM']);
  assert.equal(model.layers[1].side, 'top');
  assert.equal(model.layers[4].side, 'bottom');
  assert.ok(model.warnings.some(w => /matrix\/matrix.*inferred from the step files/.test(w)));
  const pad = model.items.find(it => it.cls === 'pad');
  assert.ok(pad, 'the top copper pad is built');
  assert.equal(pad.L, 1);
});

test('features files without UNITS use the job unit; no declaration means inches', () => {
  const inch = build(appOdb(), noMatrixJob());
  const pad = inch.items.find(it => it.cls === 'pad');
  assert.equal(pad.cx, 25.4, '1 inch → 25.4 mm');
  assert.equal(pad.cy, 50.8, '2 inches → 50.8 mm');
  assert.ok(Math.abs(pad.r * 2 - 0.254) < 1e-9, 'r10 standard pad is 10 mil = 0.254 mm');

  const mm = build(appOdb(), noMatrixJob('UNITS=MM\n'));
  const pad2 = mm.items.find(it => it.cls === 'pad');
  assert.equal(pad2.cx, 1, 'misc/info UNITS=MM → coordinates stay millimetres');
  assert.equal(pad2.cy, 2);
  assert.equal(pad2.r * 2, 0.01, 'r10 in a millimetre job uses the existing 1 µm symbol unit');

  // A file's own UNITS line always wins over the job unit.
  const f = noMatrixJob('UNITS=INCH\n');
  f.set('job/steps/cad/layers/top/features', 'UNITS=MM\n$0 r10\nP 1 2 0 P 0 0\n');
  const own = build(appOdb(), f).items.find(it => it.cls === 'pad');
  assert.equal(own.cx, 1);
  assert.equal(own.cy, 2);
});

test('inferred non-copper layers keep their kinds: mask/assembly/document are lazy, silk is built', () => {
  const ctx = appOdb();
  const model = build(ctx, noMatrixJob());
  const byName = n => Object.values(model.layers).find(l => l.name === n);
  for (const [name, type] of [['SMT', 'SOLDER_MASK'], ['ASSY_REF_TOP', 'ASSEMBLY'], ['MB-DRL', 'DOCUMENT']]) {
    const l = byName(name);
    assert.ok(l, name + ' layer exists');
    assert.equal(l.type, type, name + ' type');
    assert.equal(l.lazy, true, name + ' stays unparsed until shown');
  }
  const silk = byName('SST');
  assert.equal(silk.type, 'SILK_SCREEN');
  assert.ok(!silk.lazy, 'silk is visible by default, so it is built');
  assert.equal(model.items.filter(it => it.L === silk.num).length, 1);
});

test('materializing an inferred lazy layer still uses the inferred job unit', () => {
  const ctx = appOdb();
  const model = build(ctx, noMatrixJob());
  const assy = Object.values(model.layers).find(l => l.name === 'ASSY_REF_TOP');
  assert.ok(assy.lazy);
  assert.equal(vm.runInContext('odbMaterializeAll(__m)', Object.assign(ctx, { __m: model })), true);
  const pad = model.items.find(it => it.L === assy.num);
  // that file declares UNITS=MM itself, so its coordinates stay millimetres
  assert.ok(pad && Math.abs(pad.cx - 1) < 1e-9, 'own UNITS=MM on assy_ref_top is honoured');
  const smt = Object.values(model.layers).find(l => l.name === 'SMT');
  const smtPad = model.items.find(it => it.L === smt.num);
  assert.ok(smtPad && Math.abs(smtPad.cx - 50.8) < 1e-9, 'mask layer without UNITS uses inches → 50.8 mm');
});

test('a folder with neither matrix nor steps is still rejected as not ODB++', () => {
  const f = new Map([['gerber/top.gtl', 'G04 test*']]);
  assert.throws(() => build(appOdb(), f), /not an ODB\+\+ job/);
});

test('repeated copper features build one moved op set shared by items and model.odb', () => {
  const ctx = appOdb();
  const f = new Map();
  f.set('job/matrix/matrix', 'LAYER {\nROW=1\nCONTEXT=BOARD\nTYPE=SIGNAL\nNAME=TOP\nPOLARITY=POSITIVE\n}\nSTEP {\nCOL=1\nNAME=panel\n}\n');
  f.set('job/misc/info', 'UNITS=MM\n');
  f.set('job/steps/panel/stephdr', 'UNITS=MM\nX_DATUM=0\nY_DATUM=0\nSTEP-REPEAT {\nNAME=board\nX=0\nY=0\nDX=10\nDY=0\nNX=2\nNY=1\nANGLE=0\n}\n');
  f.set('job/steps/board/stephdr', 'UNITS=MM\n');
  f.set('job/steps/board/layers/top/features', 'UNITS=MM\nS P 0\nOB 1 1 I\nOS 4 1\nOS 4 4\nOS 1 4\nOS 1 1\nOE\nSE\n');
  const model = build(ctx, f);
  const ops = model.odb.layers[1].ops;
  assert.equal(ops.length, 2, 'one moved op per copy');
  assert.notEqual(ops[0].rings[0], ops[1].rings[0], 'each copy has its own transformed geometry');
  assert.ok(Math.abs(ops[1].rings[0][0] - ops[0].rings[0][0] - 10) < 1e-6, 'second copy is moved by DX');
  const itemGeom = new Set(model.items.filter(it => it.L === 1).map(it => it.pts));
  for (const op of ops) assert.ok(itemGeom.has(op.rings[0]), 'the copper item shares the odb op geometry array');
  const itemCount = model.items.filter(it => it.L === 1).length;
  assert.equal(itemCount, 2, 'no duplicate items');
});

test('copper items are deferred until materialized, with hit items built on demand', () => {
  const ctx = appOdb();
  ctx.objType = it => ({ pad: 'pad', trace: 'trace', via: 'via', text: 'text', copper: 'copper', pour: 'copper', pourout: 'copper', void: 'copper' }[it.cls] || (it.cls === 'label' && it.ref ? 'refdes' : 'line'));
  const f = new Map();
  f.set('job/matrix/matrix', 'LAYER {\nROW=1\nCONTEXT=BOARD\nTYPE=SIGNAL\nNAME=TOP\nPOLARITY=POSITIVE\n}\nSTEP {\nCOL=1\nNAME=CAD\n}\n');
  f.set('job/misc/info', 'UNITS=MM\n');
  f.set('job/steps/cad/stephdr', 'UNITS=MM\n');
  f.set('job/steps/cad/profile', 'U MM\nS P 0\nOB 0 0 I\nOS 10 0\nOS 10 10\nOS 0 10\nOS 0 0\nOE\nSE\n');
  f.set('job/steps/cad/layers/top/features', 'UNITS=MM\n$0 r1000\nP 5 5 0 P 0 0\nL 1 1 3 1 0 0\n');
  const model = buildRaw(ctx, f);
  assert.equal(model.items.length, 1, 'only the board outline item is built');
  assert.ok(model._odbCu && model._odbCu[1], 'copper metadata is kept per layer');
  assert.equal(model._odbCu[1].count, 2);
  assert.equal(model.layers[1].count, 2);
  assert.equal(model._keyItems, 3, 'settings key still counts the copper items');
  model.byLayer = {};
  for (const it of model.items) (model.byLayer[it.L] || (model.byLayer[it.L] = [])).push(it);
  vm.runInContext('odbPrepareCopper(__m)', Object.assign(ctx, { __m: model }));
  assert.ok(Array.isArray(model.byLayer[1]) && model.byLayer[1].length === 0, 'the copper layer stays in the layer list');
  assert.equal(model.layers[1].tc.pad, 1); assert.equal(model.layers[1].tc.trace, 1);
  const hit = vm.runInContext('odbCuHitItems(__m._odbCu[1], 0, 1)', Object.assign(ctx, { __m: model }));
  assert.equal(hit.length, 1);
  assert.equal(hit[0].cls, 'pad'); assert.equal(hit[0].L, 1);
  assert.equal(hit[0].cx, 5); assert.equal(hit[0].r, 0.5); assert.equal(hit[0].ot, 'pad');
  const hitLine = vm.runInContext('odbCuHitItems(__m._odbCu[1], 1, 1)', Object.assign(ctx, { __m: model }));
  assert.equal(hitLine[0].cls, 'trace'); assert.equal(hitLine[0].w, 1);
  assert.equal(vm.runInContext('odbMaterializeCopper(__m)', Object.assign(ctx, { __m: model })), true);
  assert.equal(model.items.length, 3);
  assert.equal(model._odbCu, null);
  const pad = model.items.find(it => it.cls === 'pad');
  assert.ok(pad && pad.ot === 'pad' && pad.cx === 5);
  assert.equal(model.byLayer[1].length, 2);
  assert.equal(vm.runInContext('odbMaterializeCopper(__m)', Object.assign(ctx, { __m: model })), false);
});

test('index.html loads the split ODB++ scripts in loader order', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'www', 'index.html'), 'utf8');
  let prev = -1;
  for (const f of ODB_SCRIPTS) {
    const i = html.indexOf('<script src="' + f + '?');
    assert.ok(i > prev, f + ' must be listed in order');
    prev = i;
  }
});
