'use strict';
// Patch antenna calculator: Balanis transmission-line model checked against
// RayRF Studio's published patch-antenna reference numbers and invariants.
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../www/rf-calc-patch.js');

function near(actual, expected, tol, label) {
  assert.ok(Math.abs(actual - expected) <= tol, `${label}: expected ${expected} ± ${tol}, got ${actual}`);
}

test('2.45 GHz patch on RO4350B (er 3.66, h 1.524 mm) matches the reference', () => {
  const r = P.patchAntenna({ f0GHz: 2.45, er: 3.66, hMm: 1.524 });
  near(r.Wmm, 40.082, 0.01, 'W');
  near(r.Lmm, 31.578, 0.01, 'L');
  near(r.epsEff, 3.432, 0.001, 'epsEff');
  near(r.dLmm, 0.724, 0.001, 'dL');
  near(r.rinOhm, 292.6, 0.2, 'Rin');
  near(r.bwPct, 1.18, 0.01, 'BW');
  near(r.lambda0Mm, 122.36, 0.01, 'lambda0');
  near(r.lambdaGmm, 66.04, 0.02, 'lambdaG');
});

test('Bessel J0 series agrees with known values', () => {
  near(P.besselJ0(0), 1, 1e-12, 'J0(0)');
  near(P.besselJ0(1), 0.7651976866, 1e-9, 'J0(1)');
  near(P.besselJ0(2.4048255577), 0, 1e-6, 'first zero');
});

test('patch scales with frequency and substrate permittivity', () => {
  const a = P.patchAntenna({ f0GHz: 2.45, er: 3.66, hMm: 1.524 });
  const b = P.patchAntenna({ f0GHz: 4.9, er: 3.66, hMm: 1.524 });
  near(b.Wmm, a.Wmm / 2, 1e-9, 'width halves with doubled frequency');
  assert.ok(b.Lmm < a.Lmm && b.Lmm > a.Lmm * 0.45, 'length shrinks nearly in half (fringing shifts with W/h)');
  const hi = P.patchAntenna({ f0GHz: 2.45, er: 10.2, hMm: 1.524 });
  assert.ok(hi.Wmm < a.Wmm && hi.Lmm < a.Lmm, 'higher er shrinks the patch');
  assert.ok(hi.epsEff > a.epsEff, 'effective permittivity rises with er');
});

test('physical bounds hold across a sweep', () => {
  for (const f0GHz of [0.9, 2.45, 5.8, 10]) {
    for (const er of [2.2, 3.0, 3.66, 6.15, 10.2]) {
      const hMm = 1.524;
      const r = P.patchAntenna({ f0GHz, er, hMm });
      assert.ok(r.epsEff > 1 && r.epsEff < er, `epsEff in (1, er) at ${f0GHz} GHz er ${er}`);
      assert.ok(r.Wmm > 0 && r.Lmm > 0, 'positive dimensions');
      assert.ok(r.rinOhm > 100 && r.rinOhm < 600, `edge Rin plausible at ${f0GHz} GHz er ${er}: ${r.rinOhm}`);
      assert.ok(r.bwPct > 0 && r.bwPct < 20, `bandwidth plausible at ${f0GHz} GHz er ${er}: ${r.bwPct}`);
    }
  }
});

test('invalid inputs are rejected', () => {
  assert.throws(() => P.patchAntenna({ f0GHz: 0, er: 3.66, hMm: 1.5 }), /Frequency/);
  assert.throws(() => P.patchAntenna({ f0GHz: 2.45, er: 0.9, hMm: 1.5 }), /permittivity/);
  assert.throws(() => P.patchAntenna({ f0GHz: 2.45, er: 3.66, hMm: -1 }), /height/);
});
