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

test('parseOdbEda SNT fast path covers TRC/VIA/PLN, attributes and tabs', () => {
  const ctx = appOdb();
  const eda = vm.runInContext('parseOdbEda(__t)', Object.assign(ctx, { __t: [
    'LYR top bottom', 'NET N1', 'SNT TRC', 'FID C 0 1',
    'NET N2', 'SNT\tTOP\tT\t3\t4\t;0=x', 'FID C 1 2',
    'NET N3', 'SNT PLN S C 0', 'FID C 0 3',
    'NET N4', 'SNT VIA ;tail', 'FID C 1 4',
  ].join('\n') }));
  const top = eda.fids.get('top'), bot = eda.fids.get('bottom');
  assert.equal(top.get(1).kind, 'TRC');
  assert.equal(top.get(1).net, 0);
  assert.equal(top.get(1).side, undefined);
  assert.ok(Number.isNaN(top.get(1).comp) && Number.isNaN(top.get(1).toe));
  assert.deepEqual([bot.get(2).kind, bot.get(2).side, bot.get(2).comp, bot.get(2).toe, bot.get(2).net], ['TOP', 'T', 3, 4, 1]);
  assert.deepEqual([top.get(3).kind, top.get(3).side, top.get(3).toe, top.get(3).net], ['PLN', 'S', 0, 2]);
  assert.ok(Number.isNaN(top.get(3).comp));
  assert.deepEqual([bot.get(4).kind, bot.get(4).net, bot.get(4).side], ['VIA', 3, undefined]);
});

test('parseOdbEda CR package outline keeps its 48-point circle', () => {
  const ctx = appOdb();
  const eda = vm.runInContext('parseOdbEda(__t)', Object.assign(ctx, { __t: 'U MM\nPKG P1 0 0 0 0 0 0\nCR 1 2 0.5\n' }));
  const ring = eda.pkgs[0].outline[0];
  assert.equal(ring.length, 96);
  assert.ok(Math.abs(Math.hypot(ring[0] - 1, ring[1] - 2) - 0.5) < 1e-9);
  assert.ok(Math.abs(Math.hypot(ring[94] - 1, ring[95] - 2) - 0.5) < 1e-9);
});

test('parseOdbEda package outline appends an OC arc into the open ring', () => {
  const ctx = appOdb();
  const eda = vm.runInContext('parseOdbEda(__t)', Object.assign(ctx, { __t: 'U MM\nPKG P1 0 0 0 0 0 0\nOB 1 0\nOC 0 1 0 0 N\nOE\n' }));
  const ring = eda.pkgs[0].outline[0];
  assert.ok(ring.length > 4, 'arc points were appended to the outline ring');
  assert.equal(ring[0], 1);
  assert.equal(ring[1], 0);
  assert.equal(ring[ring.length - 2], 0);
  assert.equal(ring[ring.length - 1], 1);
  for (let i = 2; i < ring.length; i += 2) assert.ok(Math.abs(Math.hypot(ring[i], ring[i + 1]) - 1) < 1e-9);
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
