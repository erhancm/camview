'use strict';
// Quarter-wave transformer calculator: geometric-mean impedance, Hammerstad-
// Jensen microstrip widths and guided quarter-wave length checked against
// RayRF Studio's published reference numbers and physical invariants.
const test = require('node:test');
const assert = require('node:assert/strict');
const Q = require('../www/rf-calc-qwt.js');

function near(actual, expected, tol, label) {
  assert.ok(Math.abs(actual - expected) <= tol, `${label}: expected ${expected} ± ${tol}, got ${actual}`);
}

test('2.45 GHz 50→200 Ω match on 0.508 mm Rogers 4350B matches the reference', () => {
  const r = Q.quarterWave({ zSource: 50, zLoad: 200, f0GHz: 2.45, er: 3.66, hMm: 0.508 });
  near(r.zt, 100, 1e-9, 'Zt');
  near(r.gamma0, 0.6, 1e-9, 'pre-match gamma');
  near(r.rl0Db, 4.437, 0.001, 'pre-match return loss');
  near(r.wSourceMm, 1.112, 0.001, 'W1');
  near(r.wTransMm, 0.276, 0.003, 'Wt');
  near(r.wLoadMm, 0.021, 0.002, 'W2');
  near(r.epsEff, 2.616, 0.002, 'epsEff');
  near(r.lambda0Mm, 122.364, 0.01, 'lambda0');
  near(r.lambdaGMm, 75.66, 0.02, 'lambdaG');
  near(r.lengthMm, 18.915, 0.01, 'section length');
  near(r.lengthMil, 744.67, 0.5, 'section length mil');
});

test('matched impedances need no transformer and give infinite return loss', () => {
  const r = Q.quarterWave({ zSource: 50, zLoad: 50, f0GHz: 2.45, er: 3.66, hMm: 0.508 });
  near(r.zt, 50, 1e-9, 'Zt');
  near(r.gamma0, 0, 1e-12, 'gamma');
  assert.equal(r.rl0Db, Infinity, 'no mismatch');
  near(r.wTransMm, r.wSourceMm, 1e-12, 'same width');
});

test('length scales with frequency and permittivity; widths order by impedance', () => {
  const base = { zSource: 50, zLoad: 200, er: 3.66, hMm: 0.508 };
  const a = Q.quarterWave({ ...base, f0GHz: 2.45 });
  const b = Q.quarterWave({ ...base, f0GHz: 4.9 });
  near(b.lengthMm, a.lengthMm / 2, 1e-9, 'quarter-wave length halves with doubled frequency');
  near(b.wTransMm, a.wTransMm, 1e-12, 'width independent of frequency');
  assert.ok(a.wSourceMm > a.wTransMm && a.wTransMm > a.wLoadMm, 'higher impedance means narrower trace');
  const hiEr = Q.quarterWave({ ...base, f0GHz: 2.45, er: 10.2 });
  assert.ok(hiEr.epsEff > a.epsEff, 'higher er raises effective permittivity');
  assert.ok(hiEr.lengthMm < a.lengthMm, 'higher er shortens the section');
  const thin = Q.quarterWave({ ...base, f0GHz: 2.45, hMm: 0.05 });
  assert.ok(thin.epsEff > 1 && thin.epsEff < 3.66, 'thin substrate stays between air and bulk er');
  near(thin.epsEff, a.epsEff, 1e-12, 'fixed impedance geometry keeps eeff at any height');
  near(thin.wTransMm, a.wTransMm / (0.508 / 0.05), 1e-9, 'widths scale linearly with substrate height');
});

test('invalid and out-of-range inputs are rejected', () => {
  const base = { zSource: 50, zLoad: 200, f0GHz: 2.45, er: 3.66, hMm: 0.508 };
  assert.throws(() => Q.quarterWave({ ...base, zSource: 0 }), /Source impedance/);
  assert.throws(() => Q.quarterWave({ ...base, zLoad: -25 }), /Load impedance/);
  assert.throws(() => Q.quarterWave({ ...base, f0GHz: 0 }), /Frequency/);
  assert.throws(() => Q.quarterWave({ ...base, er: 0.9 }), /permittivity/);
  assert.throws(() => Q.quarterWave({ ...base, hMm: 0 }), /Substrate height/);
  assert.throws(() => Q.quarterWave({ ...base, zLoad: 1e6 }), /out of microstrip range/);
});
