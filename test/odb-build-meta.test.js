'use strict';
// ODB++ build metadata: eda/data FID parsing (fast plain lines, CRLF, tails)
// and the copper classification that links pads, nets and via drills.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const OF = require('../www/odb-features.js');
const { loadOdbScripts } = require('./odb-context.js');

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

test('parseOdbEda reads plain, CRLF, tail and malformed FID lines', () => {
  const ctx = appOdb();
  const eda = vm.runInContext('parseOdbEda(__t)', Object.assign(ctx, { __t: [
    'LYR top bottom', 'NET N1', 'SNT TOP T 0 0',
    'FID C 0 5', 'FID C 1 6\r', 'FID C 0 7 ;0=x', 'FID C xx 8', 'FID C 0',
  ].join('\n') }));
  assert.ok(eda.fids.get('top').has(5), 'plain line links feature 5');
  assert.ok(eda.fids.get('bottom').has(6), 'CRLF line links feature 6');
  assert.ok(eda.fids.get('top').has(7), 'a trailing attribute tail still links feature 7');
  assert.equal(eda.fids.get('top').get(5).net, 0);
  assert.equal(eda.layers.length, 2);
});

// A tiny job: two copper layers top/bottom and a drill layer.
function viaJob() {
  const f = new Map();
  f.set('job/misc/info', 'UNITS=MM\n');
  f.set('job/matrix/matrix', [
    'LAYER {', ' NAME=top', ' TYPE=SIGNAL', ' CONTEXT=BOARD', ' ROW=1', ' POLARITY=POSITIVE', '}',
    'LAYER {', ' NAME=bottom', ' TYPE=SIGNAL', ' CONTEXT=BOARD', ' ROW=2', ' POLARITY=POSITIVE', '}',
    'LAYER {', ' NAME=drill', ' TYPE=DRILL', ' CONTEXT=BOARD', ' ROW=3', '}',
  ].join('\n'));
  f.set('job/steps/cad/layers/drill/features', 'UNITS=MM\n$0 r600\nP 8.0004 8.0004 0 P 0 0 0 ~~\n');
  // .pad_usage=1 on a copper pad marks it as a via; the drill layer supplies the diameter.
  f.set('job/steps/cad/layers/bottom/features', 'UNITS=MM\n@0 .pad_usage\n$0 r600\nP 8.0001 8.0001 0 P 0 0 0 ~~;0=1\n');
  f.set('job/steps/cad/layers/top/features', 'UNITS=MM\n$0 r600\nL 0 0 5 0 1 0\n');
  return f;
}

test('copper via pads match the drill layer within 1e-3 mm and keep their drill size', () => {
  const ctx = appOdb();
  let model = vm.runInContext('buildOdbDesign(__f)', Object.assign(ctx, { __f: viaJob() }));
  assert.equal(model._odbCu[2].cls[0], 3, 'bottom pad with .pad_usage=1 is a via');
  assert.ok(Math.abs(model._odbCu[2].drill[0] - 0.6) < 1e-6, 'via drill comes from the drill layer');
  vm.runInContext('odbMaterializeCopper(__m)', Object.assign(ctx, { __m: model }));
  const via = model.items.find(it => it.cls === 'via');
  assert.ok(via, 'via item materialized');
  assert.equal(via.via, 'r600');
  assert.ok(Math.abs(via.drill - 0.6) < 1e-6);
});

test('negative features are skipped and the copper metadata arrays are trimmed', () => {
  const ctx = appOdb();
  const f = new Map();
  f.set('job/misc/info', 'UNITS=MM\n');
  f.set('job/matrix/matrix', [
    'LAYER {', ' NAME=top', ' TYPE=SIGNAL', ' CONTEXT=BOARD', ' ROW=1', ' POLARITY=POSITIVE', '}',
    'LAYER {', ' NAME=bottom', ' TYPE=SIGNAL', ' CONTEXT=BOARD', ' ROW=2', ' POLARITY=POSITIVE', '}',
  ].join('\n'));
  f.set('job/steps/cad/layers/top/features', [
    'UNITS=MM', '$0 r600', 'L 0 0 5 0 0 P', 'L 0 2 5 2 0 N', 'P 5 5 0 P 0 0 0 ~~',
  ].join('\n'));
  f.set('job/steps/cad/layers/bottom/features', 'UNITS=MM\n$0 r600\nL 0 0 5 0 0 N\nL 0 2 5 2 0 N\n');
  const model = vm.runInContext('buildOdbDesign(__f)', Object.assign(ctx, { __f: f }));
  const meta = model._odbCu[1];
  assert.equal(meta.ops.length, 2, 'only the two positive features remain');
  assert.equal(meta.cls.length, 2);
  assert.equal(meta.net.length, 2);
  assert.equal(meta.drill.length, 2);
  assert.ok(meta.ops.every(op => !op.neg));
  assert.equal(model._odbCu[2], undefined, 'a layer with only negative features keeps no copper metadata');
  vm.runInContext('odbMaterializeCopper(__m)', Object.assign(ctx, { __m: model }));
  assert.equal(model.items.length, 2);
  assert.ok(model.items.every(it => !it.neg));
});
