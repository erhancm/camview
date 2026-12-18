'use strict';
// Embedded (covered / soldermask) microstrip: Wadell cover blend on top of the
// Hammerstad-Jensen open baseline. Checked against RayRF Studio's published
// reference (W 0.5, h 0.4, h2 0.2, er 4.4, er,cover 3.4, 2.4 GHz).
const test = require('node:test');
const assert = require('node:assert/strict');
const Q = require('../www/rf-calc-qwt.js');
const E = require('../www/rf-calc-embedded.js');

const near = (a, b, tol, label) => assert.ok(Math.abs(a - b) <= tol, `${label}: expected ${b} ± ${tol}, got ${a}`);
const REF = { widthMm: 0.5, hMm: 0.4, coverMm: 0.2, er: 4.4, erCover: 3.4, f0GHz: 2.4 };

test('RayRF reference: 0.5 mm trace on 0.4 mm FR-4 with 0.2 mm cover at 2.4 GHz', () => {
  const r = E.embeddedMicrostrip(REF);
  near(r.epsEff, 3.316, 0.002, 'epsEff');
  near(r.z0, 62.6, 0.15, 'Z0');
  near(r.lambdaGMm, 68.59, 0.05, 'lambdaG');
  near(r.alpha, 1 - Math.exp(-0.775), 1e-9, 'alpha');
  near(r.h2OverH, 0.5, 1e-9, 'h2/h');
  assert.equal(r.warning, '');
});

test('zero cover thickness matches the open microstrip baseline exactly', () => {
  const base = { ...REF, coverMm: 0 };
  const r = E.embeddedMicrostrip(base);
  near(r.z0, Q.microstripZ0(0.5, 0.4, 4.4), 1e-9, 'Z0 open');
  near(r.epsEff, Q.microstripEpsEff(0.5, 0.4, 4.4), 1e-9, 'epsEff open');
  near(r.z0, r.z0Open, 1e-9, 'z0 === z0Open');
});

test('cover blends toward erCover: higher cover er lowers Z0, lower raises it', () => {
  const open = E.embeddedMicrostrip({ ...REF, coverMm: 0 });
  const soldermask = E.embeddedMicrostrip({ ...REF, coverMm: 0.05, erCover: 3.4 });
  const high = E.embeddedMicrostrip({ ...REF, coverMm: 0.05, erCover: 6 });
  assert.ok(soldermask.z0 < open.z0, 'soldermask lowers Z0');
  assert.ok(high.epsEff > soldermask.epsEff, 'higher cover er raises epsEff');
  assert.ok(high.z0 < soldermask.z0, 'higher cover er lowers Z0');
  const thick = E.embeddedMicrostrip({ ...REF, coverMm: 0.2, erCover: 3.4 });
  assert.ok(Math.abs(thick.z0 - open.z0) > Math.abs(soldermask.z0 - open.z0), 'thicker cover shifts more');
  assert.ok(thick.epsEff > open.epsEff && thick.epsEff < 3.4, 'epsEff moves toward the cover er');
});

test('erCover defaults to the substrate er', () => {
  const a = E.embeddedMicrostrip({ ...REF, erCover: undefined });
  const b = E.embeddedMicrostrip({ ...REF, erCover: '' });
  const c = E.embeddedMicrostrip({ ...REF, erCover: 4.4 });
  near(a.z0, c.z0, 1e-9, 'undefined default');
  near(b.z0, c.z0, 1e-9, 'empty default');
  near(a.epsEff, a.epsEffOpen + (4.4 - a.epsEffOpen) * a.alpha, 1e-9, 'blend uses substrate er');
});

test('cover er far from substrate er warns about extrapolation', () => {
  const r = E.embeddedMicrostrip({ ...REF, erCover: 8 });
  assert.match(r.warning, /differs from/);
  assert.equal(E.embeddedMicrostrip(REF).warning, '');
});

test('guided wavelength scales with frequency and permittivity', () => {
  const r1 = E.embeddedMicrostrip({ ...REF, f0GHz: 2.4 });
  const r2 = E.embeddedMicrostrip({ ...REF, f0GHz: 4.8 });
  near(r1.lambdaGMm, r2.lambdaGMm * 2, 1e-9, 'lambda halves with frequency');
  near(r1.lambdaGMm, r1.lambda0Mm / Math.sqrt(r1.epsEff), 1e-9, 'lambdaG formula');
  near(r1.quarterMm, r1.lambdaGMm / 4, 1e-9, 'quarter wave');
});

test('invalid inputs throw clear errors', () => {
  const bad = [
    [{ widthMm: 0 }, /width/i],
    [{ hMm: 0 }, /height/i],
    [{ coverMm: -0.01 }, /cover thickness/i],
    [{ f0GHz: 0 }, /frequency/i],
    [{ er: 0.9 }, /permittivity/i],
    [{ erCover: 0.9 }, /cover permittivity/i],
  ];
  for (const [patch, re] of bad) {
    assert.throws(() => E.embeddedMicrostrip({ ...REF, ...patch }), re);
  }
});
