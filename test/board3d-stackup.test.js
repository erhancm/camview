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

function assertValidStack(s) {
  assert.strictEqual(s.copper, copperCount(s), s.id);
  assert.strictEqual(s.layers[0].kind, 'copper', s.id + ' starts with copper');
  assert.strictEqual(s.layers[s.layers.length - 1].kind, 'copper', s.id + ' ends with copper');
  for (let i = 1; i < s.layers.length; i++) {
    assert.ok(!(s.layers[i].kind === 'copper' && s.layers[i - 1].kind === 'copper'), s.id + ': copper next to copper');
  }
  assert.ok(s.layers.every(l => l.t > 0 && l.t < 5), s.id + ': positive thicknesses');
  assert.ok(s.note && s.name && s.id, s.id + ': identity fields');
  assert.ok(Math.abs(SU.total(s) - s.thickness) < 1e-9, `${s.id}: total ${SU.total(s)} vs ${s.thickness}`);
}

test('RF material catalog has the published laminates', () => {
  assert.strictEqual(SU.MATERIALS.ro4350b.name, 'RO4350B');
  assert.strictEqual(SU.MATERIALS.ro4350b.er, 3.66);
  assert.strictEqual(SU.MATERIALS.ro4350b.tand, 0.0037);
  assert.strictEqual(SU.MATERIALS.ro4003c.name, 'RO4003C');
  assert.strictEqual(SU.MATERIALS.ro4003c.er, 3.55);
  assert.strictEqual(SU.MATERIALS.ro4003c.tand, 0.0027);
  assert.strictEqual(SU.MATERIALS.fr4.er, 4.4);
  assert.strictEqual(SU.MATERIALS.fr4.tand, 0.02);
});

test('rfStackup builds a valid two-layer stack with defaults per material', () => {
  const ro4350b = SU.rfStackup('ro4350b');
  assert.strictEqual(ro4350b.id, 'rf-ro4350b-0.254');
  assert.strictEqual(ro4350b.fab, 'rf');
  assert.strictEqual(ro4350b.name, 'RO4350B 0.254 mm');
  assert.strictEqual(ro4350b.verified, false);
  assert.strictEqual(ro4350b.erFreq, 1);
  assert.strictEqual(ro4350b.copper, 2);
  assert.strictEqual(ro4350b.mask, null);
  assert.strictEqual(ro4350b.layers.length, 3);
  assert.deepStrictEqual(ro4350b.layers.map(l => l.kind), ['copper', 'core', 'copper']);
  assert.strictEqual(ro4350b.layers[0].t, 0.035);
  assert.strictEqual(ro4350b.layers[1].t, 0.254);
  assert.strictEqual(ro4350b.layers[1].er, 3.66);
  assert.strictEqual(ro4350b.layers[1].tand, 0.0037);
  assert.strictEqual(ro4350b.layers[2].t, 0.035);
  assert.strictEqual(ro4350b.layers[0].name, 'L1 top');
  assert.strictEqual(ro4350b.layers[2].name, 'L2 bottom');
  assertValidStack(ro4350b);
  assert.ok(Math.abs(ro4350b.thickness - (0.254 + 0.07)) < 1e-9);

  const ro4003c = SU.rfStackup('ro4003c');
  assert.strictEqual(ro4003c.id, 'rf-ro4003c-0.508');
  assert.strictEqual(ro4003c.layers[1].t, 0.508);
  assert.strictEqual(ro4003c.layers[1].er, 3.55);
  assert.strictEqual(ro4003c.layers[1].tand, 0.0027);
  assertValidStack(ro4003c);

  const fr4 = SU.rfStackup('fr4');
  assert.strictEqual(fr4.id, 'rf-fr4-1.6');
  assert.strictEqual(fr4.layers[1].t, 1.6);
  assert.strictEqual(fr4.layers[1].er, 4.4);
  assert.strictEqual(fr4.layers[1].tand, 0.02);
  assertValidStack(fr4);
});

test('rfStackup honours thickness, copper and er/tand overrides', () => {
  const s = SU.rfStackup('ro4350b', { thicknessMm: 0.508, copperMm: 0.07, er: 3.7, tand: 0.004 });
  assert.strictEqual(s.id, 'rf-ro4350b-0.508');
  assert.strictEqual(s.layers[1].t, 0.508);
  assert.strictEqual(s.layers[1].er, 3.7);
  assert.strictEqual(s.layers[1].tand, 0.004);
  assert.strictEqual(s.layers[0].t, 0.07);
  assert.strictEqual(s.layers[2].t, 0.07);
  assertValidStack(s);
  assert.ok(Math.abs(s.thickness - (0.508 + 0.14)) < 1e-9);
  assert.throws(() => SU.rfStackup('nosuch'), /Unknown RF material/);
});

test('withGroundPlane adds a dielectric and bottom ground to a one-copper stack', () => {
  const one = SU.nominal(1, 1.6);
  const before = JSON.stringify(one);
  const g = SU.withGroundPlane(one);
  assert.strictEqual(JSON.stringify(one), before, 'input is not mutated');
  assert.notStrictEqual(g, one);
  assert.notStrictEqual(g.layers, one.layers);
  assert.strictEqual(one.copper, 1, 'original copper count untouched');

  assert.strictEqual(g.copper, 2);
  assert.strictEqual(g.id, one.id + '-gnd');
  assert.deepStrictEqual(g.layers.map(l => l.kind), ['copper', 'core', 'core', 'copper']);
  assert.strictEqual(g.layers[2].t, 0.254, 'default added dielectric thickness');
  assert.strictEqual(g.layers[2].er, 4.4);
  assert.strictEqual(g.layers[2].tand, 0.02);
  assert.strictEqual(g.layers[3].t, one.layers[0].t, 'ground matches the existing copper weight');
  assert.strictEqual(g.layers[0].name, 'L1 top');
  assert.strictEqual(g.layers[3].name, 'L2 bottom');
  assert.strictEqual(g.layers[3].index, 2);
  assert.ok(/Ground plane added/.test(g.note));
  assert.ok(Math.abs(g.thickness - SU.total(g)) < 1e-9);
  assertValidStack(g);
});

test('withGroundPlane accepts options and leaves multi-layer stacks unchanged', () => {
  const g = SU.withGroundPlane(SU.nominal(1, 1.6), { thicknessMm: 0.508, er: 3.66, tand: 0.0037, copperMm: 0.035 });
  assert.strictEqual(g.layers[2].t, 0.508);
  assert.strictEqual(g.layers[2].er, 3.66);
  assert.strictEqual(g.layers[2].tand, 0.0037);
  assert.strictEqual(g.layers[3].t, 0.035);
  assertValidStack(g);

  const four = SU.pick('jlcpcb', 4);
  const before = JSON.stringify(four);
  const copy = SU.withGroundPlane(four);
  assert.deepStrictEqual(copy, four);
  assert.notStrictEqual(copy, four);
  assert.strictEqual(JSON.stringify(four), before);
  assert.strictEqual(copy.layers.length, four.layers.length);
  assert.ok(!copy.id.endsWith('-gnd'));
});
