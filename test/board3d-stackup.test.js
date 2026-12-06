'use strict';
const test = require('node:test');
const assert = require('node:assert');
const SU = require('../www/board3d-stackup.js');

const copperCount = s => s.layers.filter(l => l.kind === 'copper').length;

test('every preset is well formed', () => {
  for (const fab of Object.keys(SU.FABS)) {
    const ids = new Set();
    for (const s of SU.presets(fab)) {
      assert.ok(!ids.has(s.id), `${fab}: duplicate id ${s.id}`);
      ids.add(s.id);
      assert.strictEqual(s.copper, copperCount(s), s.id);
      assert.strictEqual(s.layers[0].kind, 'copper', s.id + ' starts with copper');
      if (s.copper > 1) assert.strictEqual(s.layers[s.layers.length - 1].kind, 'copper', s.id + ' ends with copper');
      for (let i = 1; i < s.layers.length; i++) assert.ok(!(s.layers[i].kind === 'copper' && s.layers[i - 1].kind === 'copper'), s.id + ': copper next to copper');
      for (const l of s.layers) assert.ok(l.t > 0 && l.t < 3, `${s.id}: layer thickness ${l.t}`);
      const T = SU.total(s);
      assert.ok(Math.abs(T - s.thickness) < 0.12, `${s.id}: laminate ${T.toFixed(3)} vs nominal ${s.thickness}`);
      assert.ok(s.note && s.name, s.id);
    }
  }
});

test('published builds keep their published numbers', () => {
  const jlc4 = SU.presets('jlcpcb').find(s => s.id === 'JLC04161H-7628');
  assert.ok(jlc4.verified);
  assert.deepStrictEqual(jlc4.layers.map(l => l.t), [0.035, 0.2104, 0.0152, 1.065, 0.0152, 0.2104, 0.035]);
  const osh = SU.presets('oshpark').find(s => s.id === 'oshpark-4');
  assert.strictEqual(osh.layers[3].t, 0.9906);
  const pw = SU.presets('pcbway').find(s => s.id === 'pcbway-4-1.6-1oz');
  assert.ok(Math.abs(SU.total(pw) - 1.541) < 1e-9);
});

test('pick chooses the fab\'s usual build for the layer count', () => {
  assert.strictEqual(SU.pick('jlcpcb', 4).id, 'JLC04161H-7628');
  assert.strictEqual(SU.pick('jlcpcb', 6).id, 'JLC06161H-2116');
  assert.strictEqual(SU.pick('oshpark', 4).id, 'oshpark-4');
  const two = SU.pick('jlcpcb', 2);
  assert.strictEqual(two.copper, 2);
  assert.strictEqual(two.thickness, 1.6);
  assert.strictEqual(SU.pick('eurocircuits', 2).thickness, 1.55);
  // a count the fab lists nothing for still gets a build of that count
  const ten = SU.pick('oshpark', 10);
  assert.strictEqual(ten.copper, 10);
  assert.ok(!ten.verified);
  assert.strictEqual(SU.pick('nosuchfab', 0).copper, 1);
});

test('nominal builds are symmetric and alternate prepreg and core', () => {
  for (const n of [3, 4, 5, 6, 8, 12]) {
    const s = SU.nominal(n, 1.6);
    assert.strictEqual(s.copper, n);
    const d = s.layers.filter(l => l.kind !== 'copper');
    assert.strictEqual(d[0].kind, 'prepreg');
    assert.strictEqual(d[d.length - 1].kind, 'prepreg');
    assert.ok(Math.abs(SU.total(s) - 1.6) < 1e-9, `${n}: ${SU.total(s)}`);
  }
});

test('presets are fresh copies', () => {
  const a = SU.presets('jlcpcb')[0];
  a.layers[0].t = 9;
  assert.notStrictEqual(SU.presets('jlcpcb')[0].layers[0].t, 9);
});
