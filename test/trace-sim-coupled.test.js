'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../www/trace-sim-coupled.js');
const T = require('../www/trace-sim-cross.js');

// Zero-thickness edge-coupled microstrip reference from an independent 2D FD
// Laplace solve (noburf docs/validation/data/fem_modes.json):
//   W 1 mm, gap 0.5 mm, h 1.6 mm, eps_r 4.4 -> Z_even 113.690, Z_odd 56.981 ohm,
//   eps_eff even 3.24496, eps_eff odd 2.75352.
test('coupled microstrip matches the published 2D reference', () => {
  const m = C.coupledMicrostrip({ w: 1, s: 0.5, h: 1.6, t: 0.001, er: 4.4 });
  const r = { zeven: 113.690, zodd: 56.981, epsEven: 3.24496, epsOdd: 2.75352 };
  assert.equal(m.type, 'coupledMicrostrip');
  assert.ok(Math.abs(m.zeven - r.zeven) / r.zeven < 0.05, `Zeven ${m.zeven.toFixed(2)} vs ${r.zeven}`);
  assert.ok(Math.abs(m.zodd - r.zodd) / r.zodd < 0.05, `Zodd ${m.zodd.toFixed(2)} vs ${r.zodd}`);
  assert.ok(Math.abs(m.epsEffEven - r.epsEven) / r.epsEven < 0.02);
  assert.ok(Math.abs(m.epsEffOdd - r.epsOdd) / r.epsOdd < 0.02);
  assert.ok(m.zodd < m.zeven, 'odd mode sees more capacitance -> lower impedance');
  assert.ok(Math.abs(m.zDiff - 2 * m.zodd) < 1e-9);
  assert.ok(Math.abs(m.zCommon - m.zeven / 2) < 1e-9);
  assert.ok(Math.abs(m.kCoupling - (m.zeven - m.zodd) / (m.zeven + m.zodd)) < 1e-12);
  assert.ok(m.kCoupling > 0 && m.kCoupling < 1);
  assert.ok(m.c11 > 0 && m.c12 < 0, 'Maxwell matrix: negative mutual off-diagonal');
  assert.ok(m.epsEff > m.epsEffOdd && m.epsEff < m.epsEffEven, 'epsEff averages the modes');
});

test('typical edge-coupled pair lands near 100 ohm differential', () => {
  const g = { w: 0.3, s: 0.25, h: 0.2, t: 0.035, er: 4.4 };
  const m = C.coupledMicrostrip(g);
  const single = T.microstrip(g);
  assert.ok(m.zDiff > 88 && m.zDiff < 108, `zDiff ${m.zDiff.toFixed(1)}`);
  assert.ok(m.zodd < single.Z0 && single.Z0 < m.zeven,
    `ordering zodd ${m.zodd.toFixed(1)} < single ${single.Z0.toFixed(1)} < zeven ${m.zeven.toFixed(1)}`);
  assert.ok(m.z0 > 0 && m.epsEffEven > 1 && m.epsEffOdd > 1);

  // A wider gap weakens coupling: k falls, zDiff rises toward the single-line 2*Z0.
  const loose = C.coupledMicrostrip({ ...g, s: 0.6 });
  assert.ok(loose.kCoupling < m.kCoupling, 'k decreases with gap');
  assert.ok(loose.zDiff > m.zDiff, 'odd impedance rises as the pair uncouples');

  // Solder mask adds capacitance and lowers both mode impedances.
  const masked = C.coupledMicrostrip({ ...g, mask: { t: 0.0152, er: 3.8 } });
  assert.ok(masked.zeven < m.zeven && masked.zodd < m.zodd);
});

test('coupled stripline: homogeneous eps, mode ordering, weak-coupling limit', () => {
  const g = { w: 0.2, s: 0.2, h: 0.4, t: 0.035, er: 4.4 };
  const st = C.coupledStripline(g);
  assert.equal(st.type, 'coupledStripline');
  assert.ok(Math.abs(st.epsEff - 4.4) < 1e-3, 'stripline eps_eff equals the dielectric er');
  assert.ok(Math.abs(st.epsEffEven - 4.4) < 1e-3 && Math.abs(st.epsEffOdd - 4.4) < 1e-3);
  assert.ok(st.zodd < st.z0 && st.z0 < st.zeven,
    `stripline ordering ${st.zodd.toFixed(2)} < ${st.z0.toFixed(2)} < ${st.zeven.toFixed(2)}`);
  assert.ok(st.zDiff > 0 && st.zCommon > 0 && st.kCoupling > 0);

  // Far apart, each line must reproduce the single-stripline solver.
  const loose = C.coupledStripline({ w: 0.2, s: 3, h: 0.4, t: 0.035, er: 4.4 });
  const single = T.stripline({
    w: 0.2, t: 0.035,
    hBelow: (0.4 - 0.035) / 2, hAbove: (0.4 - 0.035) / 2,
    erBelow: 4.4, erAbove: 4.4,
  });
  assert.ok(Math.abs(loose.z0 - single.Z0) / single.Z0 < 0.03,
    `loose stripline ${loose.z0.toFixed(2)} vs single ${single.Z0.toFixed(2)}`);
  assert.ok(loose.kCoupling < 0.01, 'coupling vanishes at large spacing');
});

test('coupledLineParams resolves geometry or a solved section', () => {
  const g = { w: 0.3, s: 0.25, h: 0.2, t: 0.035, er: 4.4 };
  const solved = C.coupledMicrostrip(g);
  const a = C.coupledLineParams(g);
  const b = C.coupledLineParams(solved);
  assert.ok(Math.abs(a.zeven - solved.zeven) < 1e-6);
  assert.ok(Math.abs(b.zDiff - solved.zDiff) < 1e-12);
  assert.ok(Math.abs(b.kCoupling - solved.kCoupling) < 1e-12);
});

test('crosstalk: NEXT rises 20 dB/dec then plateaus; FEXT grows with f and length', () => {
  const m = C.coupledMicrostrip({ w: 0.3, s: 0.25, h: 0.2, t: 0.035, er: 4.4 });
  const base = {
    z0: m.z0, zeven: m.zeven, zodd: m.zodd,
    epsEff: m.epsEff, epsEffEven: m.epsEffEven, epsEffOdd: m.epsEffOdd,
    lengthMm: 25, freqs: [1e6, 1e7, 1e8, 1e9],
  };
  const xt = C.crosstalk(base);
  assert.equal(xt.freq.length, 4);
  assert.equal(xt.nextDb.length, 4);
  assert.equal(xt.fextDb.length, 4);
  // low-frequency slope: exactly 20 dB/dec in the short-line limit
  const slopeNext = xt.nextDb[1] - xt.nextDb[0];
  assert.ok(slopeNext > 15 && slopeNext < 25, `NEXT low-f slope ${slopeNext.toFixed(1)} dB/dec`);
  // plateaus near the high-frequency envelope by 1 GHz (electrically long)
  assert.ok(xt.satDb > -40 && xt.satDb < -5, 'saturation sanity');
  assert.ok(Math.abs(xt.nextDb[3] - xt.satDb) < 8, 'NEXT approaches its plateau');
  assert.ok(xt.nextDb[3] < 0 && xt.nextDb[3] < xt.nextDb[0] + 70);

  // FEXT rises with frequency in the low-frequency band
  assert.ok(xt.fextDb[1] > xt.fextDb[0] + 15 && xt.fextDb[2] > xt.fextDb[1] + 15);
  assert.ok(xt.fextDb[3] > xt.fextDb[2], 'FEXT keeps rising with f');

  // FEXT grows with length (about +6 dB per doubling in a short coupled length)
  const x10 = C.crosstalk({ ...base, lengthMm: 10, freqs: [1e8] });
  const x40 = C.crosstalk({ ...base, lengthMm: 40, freqs: [1e8] });
  assert.ok(x40.fextDb[0] > x10.fextDb[0] + 6, 'longer coupled length increases FEXT');
  assert.ok(x40.nextDb[0] > x10.nextDb[0] + 6, 'longer coupled length increases NEXT');

  // No coupling -> no crosstalk in either direction.
  const none = C.crosstalk({ ...base, zeven: m.z0, zodd: m.z0, epsEffEven: m.epsEff, epsEffOdd: m.epsEff, freqs: [1e8], lengthMm: 25 });
  assert.ok(none.nextDb[0] < -120 && none.fextDb[0] < -120);
});

test('diffPairMetrics: skew from length mismatch and frequency-dependent CMRR', () => {
  const eps = 4;
  const d = C.diffPairMetrics({ zDiff: 95, lengthMismatchMm: 1, epsEff: eps, freqHz: 1e9 });
  const tpd = 3.3356409519815204 * Math.sqrt(eps); // ps/mm
  assert.ok(Math.abs(d.delayMismatchPs - tpd) < 1e-6);
  assert.ok(Math.abs(d.skewPs - tpd) < 1e-6);
  assert.ok(Math.abs(d.phaseMismatchDeg - 360 * 1e9 * tpd * 1e-12) < 1e-6);
  assert.ok(d.commonModeRejectionDb > 20 && d.commonModeRejectionDb < 60);
  assert.equal(d.zDiff, 95);

  const hi = C.diffPairMetrics({ zDiff: 95, lengthMismatchMm: 1, epsEff: eps, freqHz: 5e9 });
  assert.ok(hi.commonModeRejectionDb < d.commonModeRejectionDb, 'skew conversion worsens with frequency');

  const good = C.diffPairMetrics({ zDiff: 95, lengthMismatchMm: 0, epsEff: eps, freqHz: 1e9 });
  assert.equal(good.skewPs, 0);
  assert.equal(good.delayMismatchPs, 0);
  assert.ok(good.commonModeRejectionDb >= 100);
});
