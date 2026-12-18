'use strict';
// Copper materialization: one item per island, hole rings attached to their
// island, class fields and bboxes identical to the per-item bbox calculation.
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
  ctx.objType = it => ({ pad: 'pad', trace: 'trace', via: 'via', text: 'text', copper: 'copper', pour: 'copper' }[it.cls] || 'line');
  return ctx;
}

function makeModel() {
  const part = { ref: 'R1', items: [] }, pin = { name: '1', items: [], x: 5, y: 5 };
  const outer = [0, 0, 4, 0, 4, 4, 0, 4], hole = [1, 1, 2, 1, 2, 2, 1, 2];
  const outer2 = [10, 0, 14, 0, 14, 4, 10, 4];
  const ops = [
    { rec: 'P', sym: 'r1000', x: 5, y: 5, size: 0.5, rings: [[4.75, 4.75, 5.25, 5.25]], holes: [], bb: [4.75, 4.75, 5.25, 5.25] },
    { rec: 'L', pts: [6, 6, 9, 6], w: 0.2, bb: [5.9, 5.9, 9.1, 6.1] },
    { rec: 'S', rings: [outer, hole, outer2], holes: [false, true, false], bb: [0, 0, 4, 4] },
    { rec: 'S', rings: [[20, 0, 22, 0, 22, 1, 20, 1]], holes: [], bb: undefined },
  ];
  const pads = new Map([[0, { part, pin, wx: 5, wy: 5.2 }]]);
  const meta = {
    ops, cls: Uint8Array.from([1, 2, 4, 5]), net: Int32Array.from([0, 0, -1, -1]), nets: ['N1'], netMap: new Map([['N1', 0]]),
    drill: Float32Array.from([0.2, 0, 0, 0]), pads, count: 4,
  };
  const model = { layers: { 1: { num: 1, tc: {} } }, byLayer: { 1: [] }, items: [], _odbCu: { 1: meta } };
  return { model, part, pin, outer, hole, outer2 };
}

test('materializes pads, traces, pours and multi-island surfaces with exact metadata', () => {
  const ctx = appOdb();
  const { model, part, pin, outer, hole, outer2 } = makeModel();
  assert.equal(vm.runInContext('odbMaterializeCopper(__m)', Object.assign(ctx, { __m: model })), true);
  assert.equal(model._odbCu, null);
  assert.equal(model.items.length, 5, 'circ pad, trace, island+hole, two islands');

  const pad = model.items[0];
  assert.equal(pad.t, 'circ'); assert.equal(pad.cls, 'pad'); assert.equal(pad.ot, 'pad');
  assert.equal(pad.cx, 5); assert.equal(pad.cy, 5); assert.equal(pad.r, 0.25);
  assert.equal(pad.shape, 'r1000'); assert.equal(pad.size, 0.5);
  assert.equal(pad.wx, 5); assert.equal(pad.wy, 5.2);
  assert.ok(Math.abs(pad.drill - 0.2) < 1e-6); assert.equal(pad.part, 'R1'); assert.equal(pad.pin, '1');
  assert.equal(pad.net, 'N1');
  assert.deepEqual(Array.from(pad.bb), [4.75, 4.75, 5.25, 5.25]);
  assert.equal(part.items[0], pad); assert.equal(pin.items[0], pad);

  const tr = model.items[1];
  assert.equal(tr.t, 'poly'); assert.equal(tr.cls, 'trace'); assert.equal(tr.ot, 'trace');
  assert.equal(tr.pts.length, 4); assert.equal(tr.w, 0.2); assert.equal(tr.closed, false); assert.equal(tr.fill, false);
  assert.deepEqual(Array.from(tr.bb), [5.9, 5.9, 9.1, 6.1]);

  // one island with a hole plus a second island
  const i1 = model.items[2], i2 = model.items[3];
  assert.equal(model.items[4].t, 'poly');
  assert.equal(i1.cls, 'pour'); assert.equal(i1.ot, 'copper');
  assert.equal(i1.pts, outer); assert.ok(Array.isArray(i1.holes) && i1.holes.length === 1 && i1.holes[0] === hole);
  assert.deepEqual(Array.from(i1.bb), [0, 0, 4, 4], 'island bbox covers only its outer ring');
  assert.equal(i2.pts, outer2); assert.equal(i2.holes, undefined, 'no empty holes array on hole-free islands');
  assert.deepEqual(Array.from(i2.bb), [10, 0, 14, 4], 'multi-ring op bbox is per island');

  // last op had no precomputed bb: falls back to bboxOf over its ring
  const i3 = model.items[4];
  assert.deepEqual(Array.from(i3.bb), [20, 0, 22, 1]);

  // item bboxes are independent from op.bb (scaling a model mutates item boxes)
  const { model: m2 } = makeModel();
  const opBB = m2._odbCu[1].ops[0].bb;
  vm.runInContext('odbMaterializeCopper(__m)', Object.assign(ctx, { __m: m2 }));
  m2.items[0].bb[0] = 99;
  assert.equal(m2.items[0].bb[0], 99);
  assert.deepEqual(opBB, [4.75, 4.75, 5.25, 5.25], 'mutating an item bbox leaves the op bbox intact');
});

test('materialization counts per object type once, matching the old path', () => {
  const ctx = appOdb();
  const { model } = makeModel();
  const meta = model._odbCu[1];
  meta.tcDone = false;
  vm.runInContext('odbMaterializeCopper(__m)', Object.assign(ctx, { __m: model }));
  assert.deepEqual(JSON.parse(JSON.stringify(model.layers[1].tc)), { pad: 1, trace: 1, copper: 3 });
});

test('materializes from precomputed kinds and sorted pad arrays (build metadata)', () => {
  const ctx = appOdb();
  const { model, part, pin } = makeModel();
  const meta = model._odbCu[1];
  const info = meta.pads.get(0);
  delete meta.pads;
  meta.kind = Uint8Array.from([2, 1, 3, 3]);
  meta.padIdx = [0]; meta.padPart = [info.part]; meta.padPin = [info.pin];
  meta.padWx = [info.wx]; meta.padWy = [info.wy];
  const hit = vm.runInContext('odbCuHitItems(__m._odbCu[1], 0, 1)', Object.assign(ctx, { __m: model }));
  assert.equal(hit.length, 1);
  assert.equal(hit[0].cls, 'pad'); assert.equal(hit[0].part, 'R1'); assert.equal(hit[0].pin, '1');
  assert.equal(hit[0].wx, 5); assert.equal(hit[0].wy, 5.2);
  assert.equal(vm.runInContext('odbMaterializeCopper(__m)', Object.assign(ctx, { __m: model })), true);
  assert.equal(model.items.length, 5);
  const pad = model.items[0];
  assert.equal(pad.t, 'circ'); assert.equal(pad.shape, 'r1000');
  assert.equal(pad.wx, 5); assert.equal(pad.wy, 5.2); assert.equal(pad.part, 'R1'); assert.equal(pad.pin, '1');
  assert.equal(part.items[0], pad); assert.equal(pin.items[0], pad);
  assert.equal(model.items[1].t, 'poly'); assert.equal(model.items[2].cls, 'pour');
});
