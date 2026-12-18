'use strict';
// Microstrip design from trace width: Hammerstad-Jensen Z0 and effective
// permittivity from a given width, plus guided quarter-wavelength at f0.
// Checked against the quarter-wave width solve, scaling laws and the 50 ohm
// reference on 0.508 mm Rogers 4350B.
const test = require('node:test');
const assert = require('node:assert/strict');
const Q = require('../www/rf-calc-qwt.js');
const M = require('../www/rf-calc-microstrip.js');

function near(actual, expected, tol, label) {
  assert.ok(Math.abs(actual - expected) <= tol, `${label}: expected ${expected} ± ${tol}, got ${actual}`);
}

test('1.112 mm trace on 0.508 mm Rogers 4350B is 50.2 ohm at 2.45 GHz', () => {
  const r = M.fromWidth({ widthMm: 1.112, f0GHz: 2.45, er: 3.66, hMm: 0.508 });
  near(r.z0, 50.2, 0.1, 'Z0');
  near(r.epsEff, 2.858, 0.002, 'epsEff');
  near(r.uOverH, 2.189, 0.001, 'w/h');
  near(r.lambda0Mm, 122.364, 0.01, 'lambda0');
  near(r.lambdaGMm, 72.36, 0.05, 'lambdaG');
  near(r.quarterMm, 18.09, 0.02, 'lambdaG/4');
  near(r.quarterMil, 712.2, 1, 'quarter mil');
});

test('width from widthForZ round-trips back to the target impedance', () => {
  for (const er of [1, 3.66, 4.4, 10.2]) {
    for (const zt of [25, 50, 75, 100]) {
      for (const h of [0.2, 0.508, 1.6]) {
        const w = Q.widthForZ(zt, er, h);
        const r = M.fromWidth({ widthMm: w, f0GHz: 1, er, hMm: h });
        near(r.z0, zt, zt * 0.01, `round-trip er=${er} Z=${zt} h=${h}`);
      }
    }
  }
});

test('narrow traces are high impedance and scaling the substrate keeps Z0', () => {
  const base = { f0GHz: 2.45, er: 4.4, hMm: 1.6 };
  const narrow = M.fromWidth({ ...base, widthMm: 0.2 });
  const wide = M.fromWidth({ ...base, widthMm: 6 });
  assert.ok(narrow.z0 > 100 && wide.z0 < 35, `narrow ${narrow.z0}, wide ${wide.z0}`);
  assert.ok(narrow.epsEff < wide.epsEff && wide.epsEff < 4.4, 'wider trace approaches bulk er');
  const scaled = M.fromWidth({ ...base, widthMm: 0.2 * 2, hMm: 1.6 * 2 });
  near(scaled.z0, narrow.z0, 1e-9, 'Z0 depends on w/h only');
  near(scaled.epsEff, narrow.epsEff, 1e-9, 'epsEff depends on w/h only');
  near(scaled.quarterMm, narrow.quarterMm, 1e-9, 'lambdaG independent of h at fixed w/h');
  const halfF = M.fromWidth({ ...base, widthMm: 0.2, f0GHz: 4.9 });
  near(halfF.quarterMm, narrow.quarterMm / 2, 1e-9, 'quarter wave halves when f doubles');
});

test('invalid inputs are rejected', () => {
  const base = { widthMm: 1, f0GHz: 2.45, er: 4.4, hMm: 1.6 };
  assert.throws(() => M.fromWidth({ ...base, widthMm: 0 }), /Trace width/);
  assert.throws(() => M.fromWidth({ ...base, f0GHz: 0 }), /Frequency/);
  assert.throws(() => M.fromWidth({ ...base, er: 0.9 }), /permittivity/);
  assert.throws(() => M.fromWidth({ ...base, hMm: -1 }), /Substrate height/);
  assert.throws(() => Q.microstripZ0(0, 1, 4.4), /Trace width/);
  assert.throws(() => Q.microstripZ0(1, 0, 4.4), /Substrate height/);
});
