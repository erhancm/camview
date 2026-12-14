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

test('every dielectric carries er and tan delta at 1 GHz', () => {
  for (const fab of Object.keys(SU.FABS)) {
    for (const s of SU.presets(fab)) {
      assert.strictEqual(s.erFreq, 1, s.id);
      assert.ok(s.mask === null || (s.mask.t > 0 && s.mask.er > 1), s.id + ': mask');
      for (const l of s.layers) {
        if (l.kind === 'copper') continue;
        assert.ok(l.er > 1 && l.er < 12, `${s.id}: ${l.material} er ${l.er}`);
        assert.ok(l.tand > 0 && l.tand < 0.1, `${s.id}: ${l.material} tand ${l.tand}`);
      }
    }
  }
});

test('published dielectric and mask values are kept', () => {
  const jlc = SU.presets('jlcpcb').find(s => s.id === 'JLC04161H-7628');
  assert.strictEqual(jlc.layers[1].er, 4.4);
  assert.strictEqual(jlc.layers[3].er, 4.6);
  assert.strictEqual(jlc.mask.er, 3.8);
  assert.strictEqual(jlc.mask.c1, 0.0305);
  assert.strictEqual(jlc.check.single[0].width, 0.296);
  const pw = SU.presets('pcbway').find(s => s.id === 'pcbway-4-1.6-1oz');
  assert.strictEqual(pw.layers[1].er, 4.74);
  assert.strictEqual(pw.mask, null);
  assert.strictEqual(pw.check.single[0].width, 0.307);
  const osh = SU.presets('oshpark').find(s => s.id === 'oshpark-4');
  assert.strictEqual(osh.layers[1].er, 3.61);
  assert.strictEqual(osh.layers[3].er, 3.66);
  assert.strictEqual(osh.layers[1].tand, 0.0095);
  assert.strictEqual(osh.mask.er, 3.9);
  assert.strictEqual(osh.check.single[0].width, 0.386);
  const eu = SU.pick('eurocircuits', 4);
  assert.strictEqual(eu.layers[1].er, 4.0);
  assert.strictEqual(eu.layers[1].tand, 0.02);
});

test('the check points are well formed where a build has them', () => {
  for (const fab of Object.keys(SU.FABS)) {
    for (const s of SU.presets(fab)) {
      if (!s.check) continue;
      assert.ok(s.check.single.length && s.check.source, s.id);
      assert.strictEqual(s.check.freqGHz, 1, s.id);
      for (const c of s.check.single) assert.ok(c.z > 0 && c.width > 0, s.id);
      for (const c of s.check.diff || []) assert.ok(c.z > 0 && c.width > 0 && c.gap > 0, s.id);
    }
  }
});
