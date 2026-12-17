'use strict';
// ODB++ jobs whose matrix/matrix is missing: layers, step and units are
// inferred from the step files so large plain exports still open.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const OF = require('../www/odb-features.js');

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
const build = (ctx, files) => vm.runInContext('buildOdbDesign(__f)', Object.assign(ctx, { __f: files }));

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
