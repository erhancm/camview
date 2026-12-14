'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const SD = require('../www/stackup-designer.js');

test('fromMaterial builds 2/4/6-layer symmetric stackups', () => {
  for (const n of [2, 4, 6]) {
    const s = SD.fromMaterial('ro4350b', { copperLayers: n, thicknessMm: 1.6 });
    assert.equal(s.copper, n);
    assert.equal(s.layers.filter(l => l.kind === 'copper').length, n);
    assert.equal(s.layers[0].kind, 'copper');
    assert.equal(s.layers[s.layers.length - 1].kind, 'copper');
    assert.ok(SD.validate(s).errors.length === 0);
    assert.ok(SD.summary(s).symmetric);
    for (let i = 1; i < s.layers.length; i++) assert.ok(!(s.layers[i].kind === 'copper' && s.layers[i - 1].kind === 'copper'));
  }
});

test('layer operations keep a valid stackup and never mutate the input', () => {
  const base = SD.fromMaterial('fr4-standard', { copperLayers: 4, thicknessMm: 1.6 });
  const json = JSON.stringify(base);
  const added = SD.addCopper(base);
  assert.equal(added.copper, 5);
  assert.equal(JSON.stringify(base), json);
  const removed = SD.removeCopper(added, 2);
  assert.equal(removed.copper, 4);
  const moved = SD.moveLayer(removed, 1, 3);
  assert.equal(moved.copper, 4);
  const set = SD.setLayer(moved, 1, { er: 3.5 });
  assert.equal(set.layers[1].er, 3.5);
  const sym = SD.symmetric(SD.addDielectric(base, 1));
  assert.ok(SD.validate(sym).ok);
});

test('validate catches copper adjacency and thin stacks', () => {
  const bad = SD.normalize({ layers: [{ kind: 'copper', t: 0.035 }, { kind: 'copper', t: 0.035 }] });
  const v = SD.validate(bad);
  assert.ok(v.errors.some(e => /adjacent/.test(e)));
  const one = SD.normalize({ layers: [{ kind: 'copper', t: 0.035 }, { kind: 'core', t: 1.5, er: 4.4 }] });
  assert.ok(SD.validate(one).errors.some(e => /two copper/.test(e)));
});

test('JSON export/import round-trips', () => {
  const s = SD.setLayer(SD.fromMaterial('isola-fr408hr', { copperLayers: 4 }), 1, { t: 0.22 });
  const back = SD.importJson(SD.exportJson(s));
  assert.equal(back.copper, s.copper);
  assert.equal(back.layers[1].t, 0.22);
  assert.equal(back.layers[1].material, s.layers[1].material);
  assert.throws(() => SD.importJson('{"nope":1}'));
});

test('impedanceSolve is plausible and findWidth converges to 50 ohms', () => {
  const s = SD.fromMaterial('fr4-standard', { copperLayers: 4, thicknessMm: 1.6 });
  const r = SD.impedanceSolve({ stackup: s, designLayer: 1, widthMm: 0.3 });
  assert.ok(r.z0 > 20 && r.z0 < 150, `z0 ${r.z0}`);
  const f = SD.findWidth({ stackup: s, designLayer: 1, targetZ: 50 });
  assert.ok(f.converged);
  assert.ok(Math.abs(f.z0 - 50) < 1, `z0 ${f.z0}`);
  assert.ok(f.widthMm > 0.05 && f.widthMm < 2);
  const inner = SD.findWidth({ stackup: s, designLayer: 2, targetZ: 50 });
  assert.ok(inner.widthMm > 0.01 && inner.widthMm < 1);
});

test('sweepWidth returns a monotonic decreasing curve', () => {
  const s = SD.fromMaterial('ro4003c', { copperLayers: 2, thicknessMm: 0.8 });
  const sw = SD.sweepWidth({ stackup: s, designLayer: 1, samples: 12, wMin: 0.1, wMax: 2 });
  assert.ok(sw.widthMm.length > 5);
  assert.ok(sw.z0[0] > sw.z0[sw.z0.length - 1]);
});

// ---------------------------------------------------------------------------
// Stackup designer API (built symmetric, editable, validated)
// ---------------------------------------------------------------------------

// Independent Hammerstad-Jensen reference for the microstrip 2D solve.
function hammerstadZ(w, h, t, er) {
  const u = w / h;
  const a = 1 + Math.log((u ** 4 + (u / 52) ** 2) / (u ** 4 + 0.432)) / 49 + Math.log(1 + (u / 18.1) ** 3) / 18.7;
  const b = 0.564 * ((er - 0.9) / (er + 3)) ** 0.053;
  const ee = (er + 1) / 2 + (er - 1) / 2 * (1 + 10 / u) ** (-a * b);
  const we = u + (t / h) / Math.PI * Math.log(1 + 4 * Math.E / ((t / h) * Math.cosh(Math.sqrt(6.517 * u)) ** 2));
  return 120 * Math.PI / (Math.sqrt(ee) * (we + 1.393 + 0.667 * Math.log(we + 1.444)));
}

test('fromMaterial: 2/4/6 layers, symmetric prepreg/core alternation, exact dielectric budget', () => {
  const expectKinds = { 2: ['core'], 4: ['prepreg', 'core', 'prepreg'], 6: ['prepreg', 'core', 'prepreg', 'core', 'prepreg'] };
  for (const n of [2, 4, 6]) {
    const s = SD.fromMaterial('fr4', { copperLayers: n, thicknessMm: 1.6 });
    assert.equal(s.copper, n);
    assert.equal(s.layers.filter(l => l.kind === 'copper').length, n);
    assert.deepEqual(s.layers.filter(l => l.kind !== 'copper').map(l => l.kind), expectKinds[n]);
    assert.ok(Math.abs(s.layers.reduce((a, l) => a + l.t, 0) - 1.6) < 1e-6, 'layer total is 1.6 mm');
    assert.ok(SD.isSymmetric(s), 'symmetric');
    assert.ok(SD.stackupSummary(s).symmetric);
    assert.ok(SD.stackupSummary(s).impedanceReady);
    // copper is renumbered L1..Ln with unique layer ids
    const cu = s.layers.filter(l => l.kind === 'copper');
    cu.forEach((l, i) => { assert.equal(l.index, i + 1); assert.equal(l.id, 'cu-' + (i + 1)); });
    assert.equal(cu[0].name, 'L1 top');
    assert.equal(cu[cu.length - 1].name, 'L' + n + ' bottom');
    assert.equal(new Set(s.layers.map(l => l.id)).size, s.layers.length);
    // dielectric names carry the material, er and tand
    for (const l of s.layers.filter(x => x.kind !== 'copper')) {
      assert.match(l.material, /FR-4/);
      assert.equal(l.er, 4.4);
      assert.equal(l.tand, 0.02);
    }
  }
});

test('normalize clones, infers kinds, renumbers and keeps nominal thickness', () => {
  const raw = { name: 'Loose build', layers: [
    { kind: 'copper', t: 0.035 }, { material: 'FR-4 core', t: 1.53, er: 4.4 }, { kind: 'copper', t: 0.035 },
  ] };
  const before = JSON.stringify(raw);
  const s = SD.normalize(raw);
  assert.equal(JSON.stringify(raw), before, 'input is not mutated');
  assert.equal(s.id, 'loose-build');
  assert.equal(s.copper, 2);
  assert.equal(s.layers[1].kind, 'core');
  assert.equal(s.layers[1].id, 'core-1');
  assert.equal(s.layers[1].name, 'Core');
  assert.equal(s.layers[0].name, 'L1 top');
  assert.equal(s.layers[2].name, 'L2 bottom');
  assert.ok(Math.abs(s.thickness - 1.6) < 1e-9);
});

test('add/remove copper and dielectric keep the build valid', () => {
  const base = SD.fromMaterial('fr4', { copperLayers: 4 });
  const five = SD.addCopper(base);
  assert.equal(five.copper, 5);
  assert.equal(SD.validate(five).errors.length, 0);
  assert.equal(base.copper, 4, 'immutable');
  const four = SD.removeCopper(five, 3);
  assert.equal(four.copper, 4);
  assert.equal(SD.validate(four).errors.length, 0);
  const diel = SD.addDielectric(base, 1, { t: 0.1, er: 4.3 });
  assert.equal(diel.layers.length, base.layers.length + 1);
  assert.equal(SD.validate(diel).errors.length, 0);
  // moving one of two dielectrics in the same gap keeps the build valid
  const twoInGap = SD.addDielectric(base, 3, { t: 0.1 });
  const moved = SD.moveLayer(twoInGap, 4, 3);
  assert.equal(SD.validate(moved).errors.length, 0);
  assert.ok(moved.layers[3].kind === 'core' && moved.layers[4].kind === 'prepreg');
  const patched = SD.setLayer(base, 3, { t: 1.1, er: 4.6 });
  assert.equal(patched.layers[3].t, 1.1);
  assert.equal(patched.layers[3].er, 4.6);
  assert.equal(SD.validate(patched).errors.length, 0);
  // an unguarded reorder is reported by validate()
  assert.ok(SD.validate(SD.moveLayer(base, 1, 2)).errors.some(e => /adjacent/i.test(e)));
});

test('symmetric() mirrors the top half onto the bottom', () => {
  const s = SD.fromMaterial('fr4', { copperLayers: 4 });
  const bad = SD.setLayer(s, 5, { t: 0.5 });      // bottom prepreg now differs
  assert.equal(SD.stackupSummary(bad).symmetric, false);
  assert.ok(SD.validate(bad).warnings.some(w => /symmetr/i.test(w)));
  const fixed = SD.symmetric(bad);
  assert.ok(SD.isSymmetric(fixed));
  assert.equal(fixed.layers.length, bad.layers.length);
  assert.equal(SD.validate(fixed).errors.length, 0);
});

test('validate: thickness, thin prepreg, edge plating and fab rules', () => {
  const s = SD.fromMaterial('fr4', { copperLayers: 4 });
  const good = SD.validate(s);
  assert.equal(good.ok, true);
  assert.ok(good.warnings.some(w => /edge plating/i.test(w)));

  const offNominal = JSON.parse(JSON.stringify(s)); offNominal.thickness = 1.9;
  assert.ok(SD.validate(offNominal).warnings.some(w => /nominal|differs/i.test(w)));
  assert.ok(SD.validate(offNominal, { fabRules: { thicknessToleranceMm: 0.05, strictThickness: true } }).errors.some(e => /nominal/i.test(e)));

  const thin = SD.setLayer(s, 1, { t: 0.06 });
  assert.ok(SD.validate(thin).warnings.some(w => /prepreg/i.test(w)));

  const plated = JSON.parse(JSON.stringify(s)); plated.edgePlating = true;
  assert.ok(!SD.validate(plated).warnings.some(w => /edge plating/i.test(w)));
  assert.ok(SD.validate(plated, { fabRules: { maxLayers: 2 } }).errors.some(e => /maximum|layer/i.test(e)));

  const adjacent = JSON.parse(JSON.stringify(s)); adjacent.layers.splice(1, 1);
  assert.ok(SD.validate(adjacent).errors.some(e => /adjacent/i.test(e)));
  const negative = JSON.parse(JSON.stringify(s)); negative.layers[1].t = -0.1;
  assert.ok(SD.validate(negative).errors.some(e => /non-positive/i.test(e)));
});

test('JSON round-trips a stackup and rejects invalid input', () => {
  const s = SD.fromMaterial('fr4', { copperLayers: 4 });
  const text = SD.exportJson(s);
  const parsed = JSON.parse(text);
  assert.equal(parsed.schema, 'camview.stackup');
  assert.equal(parsed.schemaVersion, 1);
  assert.deepEqual(SD.importJson(text), s);
  assert.throws(() => SD.importJson('{"layers":[]}'));
  assert.throws(() => SD.importJson('{}'));
  const bad = JSON.parse(JSON.stringify(s)); bad.layers.splice(1, 1);
  assert.throws(() => SD.exportJson(bad), /invalid/i);
  assert.throws(() => SD.fromMaterial('unobtainium'));
});

test('impedanceSolve and findWidth agree with the Hammerstad 50 ohm microstrip', () => {
  const s = SD.fromMaterial('fr4', { copperLayers: 2, thicknessMm: 1.6 });
  const h = s.layers[1].t;
  const r = SD.impedanceSolve({ stackup: s, designLayer: 1, widthMm: 3.0 });
  assert.ok(r.type === 'microstrip');
  assert.ok(Math.abs(r.z0 - hammerstadZ(3.0, h, 0.035, 4.4)) / r.z0 < 0.03, 'within 3% of Hammerstad');
  assert.ok(r.epsEff > 1 && r.epsEff < 4.4, 'effective permittivity inside the dielectrics');
  assert.ok(r.delayPsMm > 4 && r.delayPsMm < 9, 'delay ps/mm plausible');

  const f = SD.findWidth({ stackup: s, designLayer: 1, targetZ: 50, tol: 0.2 });
  assert.equal(f.converged, true);
  assert.ok(Math.abs(f.z0 - 50) <= 0.2, 'converged impedance ' + f.z0);
  assert.ok(f.widthMm > 2.5 && f.widthMm < 3.6, '50 ohm width on 1.6 mm FR-4, got ' + f.widthMm);
  assert.ok(f.iterations > 0 && f.iterations <= 48, 'bounded bisection iterations');
  const refW = (() => {
    let lo = 0.01, hi = 20;
    for (let i = 0; i < 100; i++) { const m = (lo + hi) / 2; if (hammerstadZ(m, h, 0.035, 4.4) > 50) lo = m; else hi = m; }
    return (lo + hi) / 2;
  })();
  assert.ok(Math.abs(f.widthMm - refW) / refW < 0.05, `width ${f.widthMm} vs formula ${refW}`);
});

test('sweepWidth returns a monotonic width->Z0 curve and variants rows', () => {
  const s = SD.fromMaterial('fr4', { copperLayers: 2, thicknessMm: 1.6 });
  const rows = SD.sweepWidth({ stackup: s, designLayer: 1, zMin: 0.5, zMax: 4, samples: 4 });
  assert.equal(rows.length, 4);
  assert.equal(rows.widthMm.length, 4);
  assert.equal(rows.z0.length, 4);
  for (let i = 1; i < rows.length; i++) {
    assert.ok(rows[i].widthMm > rows[i - 1].widthMm);
    assert.ok(rows[i].z0 < rows[i - 1].z0, 'Z0 falls with width');
  }
  const variants = SD.stackupVariants('fr4');
  assert.equal(variants.length, 3);
  assert.ok(variants.every(v => v.copper >= 2 && v.symmetric && v.impedanceReady));
  assert.ok(variants[1].stackup.layers.length > variants[0].stackup.layers.length);
});
