'use strict';
// STEP export layer list (www/board3d-step-export.js): which layers are
// modelled, where they sit in the stackup, and how the coat clips the copper.
const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../www/board3d-step-export.js').then(m => m.stepLayers);

// a side's objects as plain lists; vectorize just hands them back
function make(patch = {}) {
  const o = {
    T: 1.6, hMask: 0.02, hSilk: 0.012,
    stack: { top: { z0: 1.565, t: 0.035 }, bottom: { z0: 0, t: 0.035 }, inner: [] },
    sides: { top: { mask: true, copper: true }, bottom: { mask: true, copper: true } },
    pick: { cuTop: true, cuInner: true, cuBottom: true, maskTop: true, maskBottom: true, silkTop: true, silkBottom: true },
    colors: { copper: '#c', mask: '#m', silk: '#s' },
    objects: {
      copper: sel => [{ copper: sel }],
      mask: side => [{ opening: side }],
      silk: side => [{ ink: side }],
    },
    vectorize: objs => ({ prims: objs.slice(), skipped: 0 }),
  };
  for (const [k, v] of Object.entries(patch)) o[k] = v && typeof v === 'object' && !Array.isArray(v) ? Object.assign({}, o[k], v) : v;
  return o;
}
const byName = (layers, name) => layers.find(l => l.name === name);

test('stepLayers: the coat is modelled only where the file has a soldermask layer', async () => {
  const stepLayers = await load();
  // a board whose files carry no soldermask: no coat, and the copper stays whole
  const r = stepLayers(make({ sides: { top: { mask: false, copper: true }, bottom: { mask: false, copper: true } } }));
  const names = r.layers.map(l => l.name);
  assert.deepStrictEqual(names, ['top copper', 'bottom copper', 'top silkscreen', 'bottom silkscreen']);
  const top = byName(r.layers, 'top copper');
  assert.strictEqual(top.clipMask, false, 'copper is not clipped to a coat that is not in the file');
  assert.ok(Math.abs(r.bodyZ[0] - 0.035) < 1e-9 && Math.abs(r.bodyZ[1] - 1.565) < 1e-9, 'body ' + r.bodyZ);
  // the print still sits on the board top, not on a mask that does not exist
  assert.strictEqual(byName(r.layers, 'top silkscreen').z0, 1.6);
});

test('stepLayers: a coat in the file clips the copper and fills the copper layer height', async () => {
  const stepLayers = await load();
  const r = stepLayers(make());
  const names = r.layers.map(l => l.name);
  assert.deepStrictEqual(names, ['top copper', 'bottom copper', 'top soldermask', 'bottom soldermask', 'top silkscreen', 'bottom silkscreen']);
  const top = byName(r.layers, 'top copper'), mTop = byName(r.layers, 'top soldermask');
  assert.strictEqual(top.clipMask, true);
  assert.ok(Math.abs(mTop.z0 - (1.6 - 0.035)) < 1e-9, 'coat starts at the copper layer bottom');
  assert.ok(Math.abs(mTop.t - (0.02 + 0.035)) < 1e-9, 'coat fills the copper layer height');
  assert.ok(Math.abs(byName(r.layers, 'top silkscreen').z0 - 1.62) < 1e-9, 'print on top of the coat');
  assert.ok(Math.abs(byName(r.layers, 'bottom soldermask').z0 + 0.02) < 1e-9);
  // the coat's openings are the print's cut-outs
  assert.strictEqual(byName(r.layers, 'top silkscreen').open.length, 1);
});

test('stepLayers: a copper layer with no primitives leaves no solid and no recess', async () => {
  const stepLayers = await load();
  const r = stepLayers(make({ objects: { copper: sel => (sel === 'top' ? [] : [{ copper: sel }]), mask: side => [{ opening: side }], silk: side => [{ ink: side }] } }));
  assert.equal(byName(r.layers, 'top copper'), undefined);
  // the body keeps its full thickness where no copper is modelled, and the
  // coat sits on the laminate instead of floating over a recess
  assert.deepStrictEqual(r.bodyZ, [0.035, 1.6]);
  assert.ok(Math.abs(byName(r.layers, 'top soldermask').z0 - 1.6) < 1e-9);
});

test('stepLayers: options off drop their layers, and skipped counts add up', async () => {
  const stepLayers = await load();
  const r = stepLayers(make({
    pick: { cuTop: false, cuInner: false, cuBottom: false, maskTop: false, maskBottom: false, silkTop: false, silkBottom: false },
    vectorize: objs => ({ prims: objs.slice(), skipped: 2 }),
  }));
  assert.deepStrictEqual(r.layers, []);
  assert.strictEqual(r.skipped, 0);
  assert.deepStrictEqual(r.bodyZ, [0, 1.6]);
});

test('stepLayers: inner copper layers follow the stackup, in order', async () => {
  const stepLayers = await load();
  const r = stepLayers(make({
    stack: { top: { z0: 1.565, t: 0.035 }, bottom: { z0: 0, t: 0.035 }, inner: [{ L: 2, z0: 1.4, t: 0.0175 }, { L: 3, z0: 0.2, t: 0.0175 }] },
    objects: { copper: sel => [{ copper: sel }], mask: side => [{ opening: side }], silk: side => [{ ink: side }] },
    pick: { cuTop: true, cuInner: true, cuBottom: true, maskTop: true, maskBottom: true, silkTop: true, silkBottom: true },
  }));
  assert.deepStrictEqual(r.layers.map(l => l.name).slice(0, 4), ['top copper', 'inner copper L2', 'inner copper L3', 'bottom copper']);
  assert.deepStrictEqual(r.layers.filter(l => l.name.startsWith('inner')).map(l => l.z0), [1.4, 0.2]);
});

test('innerMap: a stackup with fewer copper layers than the design drops its inner slots', async () => {
  const { innerMap } = await import('../www/board3d-step-export.js');
  // a six-layer design against a four-layer build: L4 and L5 have no slot
  const stack4 = { copper: 4, layers: [
    { kind: 'copper', index: 1, t: 0.035 }, { kind: 'prepreg', t: 0.2 }, { kind: 'copper', index: 2, t: 0.0175 },
    { kind: 'core', t: 1.0 }, { kind: 'copper', index: 3, t: 0.0175 }, { kind: 'prepreg', t: 0.2 }, { kind: 'copper', index: 4, t: 0.035 },
  ] };
  const T = 1.4895;
  const m = innerMap(stack4, T, 6);
  assert.deepStrictEqual(m.layers.map(l => l.L), [2, 3]);
  assert.deepStrictEqual(m.dropped, [4, 5]);
  // the z ranges follow the stackup, top to bottom
  assert.ok(m.layers[0].z0 > m.layers[1].z0, 'inner layers keep stack order');

  // a two-layer build has no inner slot at all: every inner design layer drops
  const stack2 = { copper: 2, layers: [{ kind: 'copper', index: 1, t: 0.035 }, { kind: 'core', t: 1.53 }, { kind: 'copper', index: 2, t: 0.035 }] };
  const m2 = innerMap(stack2, 1.6, 6);
  assert.deepStrictEqual(m2.layers, []);
  assert.deepStrictEqual(m2.dropped, [2, 3, 4, 5]);

  // a matching build shows every inner layer, and a two-layer design has none to drop
  const m3 = innerMap({ copper: 4, layers: stack4.layers }, T, 4);
  assert.deepStrictEqual(m3.layers.map(l => l.L), [2, 3]);
  assert.deepStrictEqual(m3.dropped, []);
  assert.deepStrictEqual(innerMap(stack2, 1.6, 2), { layers: [], dropped: [] });

  // a stackup with more copper than the design: surplus layers show no design layer
  const m5 = innerMap({ copper: 4, layers: stack4.layers }, T, 2);
  assert.deepStrictEqual(m5.layers, []);
  assert.deepStrictEqual(m5.dropped, []);
});
