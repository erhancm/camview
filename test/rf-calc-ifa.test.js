'use strict';
// Inverted-F antenna calculator: CPW effective-permittivity model checked
// against RayRF Studio's published PCB IFA reference numbers and invariants.
const test = require('node:test');
const assert = require('node:assert/strict');
const I = require('../www/rf-calc-ifa.js');

function near(actual, expected, tol, label) {
  assert.ok(Math.abs(actual - expected) <= tol, `${label}: expected ${expected} ± ${tol}, got ${actual}`);
}

test('2.45 GHz IFA (er 4.4, h 1.6, H 3, Wt 1 mm) matches the reference', () => {
  const r = I.ifaAntenna({ f0GHz: 2.45, er: 4.4, hSubMm: 1.6, heightMm: 3, traceWidthMm: 1 });
  near(r.Lmm, 20.726, 0.01, 'L');
  near(r.feedOffsetMm, 3.454, 0.01, 'feed W');
  near(r.epsEff, 2.178, 0.001, 'epsEff');
  near(r.radiatingMm, 17.272, 0.01, 'radiating');
  near(r.lambda0Mm, 122.364, 0.01, 'lambda0');
  near(r.heightOverLambda, 0.0245, 0.0001, 'H/lambda0');
  near(r.cutoutLengthMm, 23.726, 0.01, 'cutout length');
  near(r.cutoutWidthMm, 7.0, 1e-9, 'cutout width');
  near(r.minGroundMm, 30.591, 0.01, 'min ground');
  near(r.recGroundMm, 61.182, 0.01, 'recommended ground');
});

test('elliptic K agrees with known values', () => {
  near(I.ellipticK(0), Math.PI / 2, 1e-9, 'K(0)');
  near(I.ellipticK(Math.SQRT1_2), 1.8540746773, 1e-6, 'K(1/sqrt2)');
  near(I.ellipticK(0.5), 1.6857503548, 1e-6, 'K(0.5)');
});

test('IFA scales with frequency and substrate permittivity', () => {
  const a = I.ifaAntenna({ f0GHz: 2.45, er: 4.4, hSubMm: 1.6, heightMm: 3, traceWidthMm: 1 });
  const b = I.ifaAntenna({ f0GHz: 4.9, er: 4.4, hSubMm: 1.6, heightMm: 3, traceWidthMm: 1 });
  near(b.Lmm, a.Lmm / 2, 1e-9, 'arm halves with doubled frequency (same cross-section)');
  near(b.epsEff, a.epsEff, 1e-12, 'epsEff independent of frequency');
  near(b.cutoutWidthMm, a.cutoutWidthMm, 1e-12, 'cutout width independent of frequency');
  const hi = I.ifaAntenna({ f0GHz: 2.45, er: 10.2, hSubMm: 1.6, heightMm: 3, traceWidthMm: 1 });
  assert.ok(hi.Lmm < a.Lmm, 'higher er shortens the arm');
  assert.ok(hi.epsEff > a.epsEff, 'effective permittivity rises with er');
});

test('thin substrate approaches the free-space limit, thick substrate the bulk er', () => {
  const thin = I.ifaAntenna({ f0GHz: 2.45, er: 4.4, hSubMm: 0.01, heightMm: 3, traceWidthMm: 1 });
  const thick = I.ifaAntenna({ f0GHz: 2.45, er: 4.4, hSubMm: 100, heightMm: 3, traceWidthMm: 1 });
  assert.ok(thin.epsEff >= 1 && thin.epsEff < 1.01, `thin substrate epsEff near 1: ${thin.epsEff}`);
  near(thick.epsEff, (4.4 + 1) / 2, 0.02, 'thick substrate approaches (er+1)/2');
  assert.ok(Number.isFinite(thin.Lmm) && Number.isFinite(thick.Lmm), 'stable for extreme substrates');
});

test('physical bounds hold across a sweep', () => {
  for (const f0GHz of [0.9, 2.45, 5.8]) {
    for (const er of [2.2, 3.66, 4.4, 6.15]) {
      for (const heightMm of [1.5, 3, 5]) {
        const r = I.ifaAntenna({ f0GHz, er, hSubMm: 1.6, heightMm, traceWidthMm: 1 });
        assert.ok(r.epsEff > 1 && r.epsEff < er, `epsEff in (1, er): ${r.epsEff}`);
        assert.ok(r.Lmm > 0 && r.feedOffsetMm === r.Lmm / 6, 'feed offset is L/6');
        assert.ok(r.cutoutLengthMm > r.Lmm && r.cutoutWidthMm > 2 * heightMm, 'cutout encloses the arm');
        assert.ok(r.minGroundMm < r.recGroundMm, 'ground extents ordered');
      }
    }
  }
});

test('invalid inputs are rejected', () => {
  const base = { f0GHz: 2.45, er: 4.4, hSubMm: 1.6, heightMm: 3, traceWidthMm: 1 };
  assert.throws(() => I.ifaAntenna({ ...base, f0GHz: 0 }), /Frequency/);
  assert.throws(() => I.ifaAntenna({ ...base, er: 0.9 }), /permittivity/);
  assert.throws(() => I.ifaAntenna({ ...base, hSubMm: 0 }), /Substrate/);
  assert.throws(() => I.ifaAntenna({ ...base, heightMm: -1 }), /height/);
  assert.throws(() => I.ifaAntenna({ ...base, traceWidthMm: 0 }), /Trace width/);
});
