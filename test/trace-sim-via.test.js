'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const V = require('../www/trace-sim-via.js');
const SIM = require('../www/trace-sim.js');
const SU = require('../www/board3d-stackup.js');

const STACK4 = SU.pick('jlcpcb', 4);
const BASE = { stackup: STACK4, points: 6, quality: 0.35, fmax: 2e9, tolerancePct: 50 };

function traceItem(L, pts, w, net, cls = 'trace') {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < pts.length; i += 2) {
    x0 = Math.min(x0, pts[i]); x1 = Math.max(x1, pts[i]);
    y0 = Math.min(y0, pts[i + 1]); y1 = Math.max(y1, pts[i + 1]);
  }
  const h = w / 2;
  return { t: 'poly', L, pts, w, cls, net, fill: false, bb: [x0 - h, y0 - h, x1 + h, y1 + h] };
}
function model4(items, extra = {}) {
  const layers = {};
  for (let k = 1; k <= 4; k++) layers[k] = { num: k, copper: true, name: 'L' + k, type: 'ROUTING' };
  layers.BOARD = { num: 'BOARD', pseudo: true };
  layers.DRILL = { num: 'DRILL', pseudo: true };
  const nets = { N1: { name: 'N1', pins: new Set(), bb: [0, 0, 50, 50] } };
  return Object.assign({ units: 1, unit: 'mm', maxLayer: 4, layers, items, nets, parts: {} }, extra);
}
function db(m) { return -20 * Math.log10(Math.max(Math.hypot(m[0], m[1]), 1e-12)); }

test('via model: barrel inductance, pad capacitance, resistance and stub resonance', () => {
  const m = V.viaModel({ drillMm: 0.3, lengthMm: 1.6, padMm: 0.6, antipadMm: 1.1, er: 4.4, tand: 0.02, f0: 1e9, tempC: 20 });
  assert.ok(m.LnH > 0.8 && m.LnH < 2.0, 'barrel L nH: ' + m.LnH);
  assert.ok(m.CpF > 0.1 && m.CpF < 2, 'pad/antipad C pF: ' + m.CpF);
  assert.ok(m.RdcOhm > 0 && m.RdcOhm < 0.05, 'DC barrel R: ' + m.RdcOhm);
  assert.ok(m.RskinOhm > 0 && m.RskinOhm < 0.5, 'skin R at f0: ' + m.RskinOhm);
  assert.ok(m.RskinOhm > m.RdcOhm, 'skin term dominates a 1.6 mm / 0.3 mm via at 1 GHz');
  assert.ok(m.Z0Ohm > 20 && m.Z0Ohm < 150, 'via pi characteristic Z: ' + m.Z0Ohm);

  const fCalc = 299792458 / (4 * 0.0016 * Math.sqrt(4.4)) / 1e9;
  assert.ok(Math.abs(m.fStubGHz - fCalc) < 1e-6, 'quarter-wave stub resonance');
  assert.ok(m.fStubGHz > 15 && m.fStubGHz < 30, 'stub resonance ' + m.fStubGHz + ' GHz');

  const thin = V.viaModel({ drillMm: 0.2, lengthMm: 1.6, padMm: 0.6, antipadMm: 1.1 });
  assert.ok(thin.LnH > m.LnH, 'thinner barrel has more inductance');
  const wideAnti = V.viaModel({ drillMm: 0.3, lengthMm: 1.6, padMm: 0.6, antipadMm: 1.4 });
  assert.ok(wideAnti.CpF < m.CpF, 'larger antipad lowers pad capacitance');
  const longer = V.viaModel({ lengthMm: 3.2, er: 4.4 });
  assert.ok(longer.fStubGHz < m.fStubGHz * 0.55, 'longer barrel lowers stub resonance');
});

test('via S-parameters are passive, reciprocal and frequency dependent', () => {
  const m = V.viaModel({ drillMm: 0.3, lengthMm: 1.6, padMm: 0.6, antipadMm: 1.1, er: 4.4 });
  const lo = V.viaS(m, 1e8, 50), hi = V.viaS(m, 3e9, 50);
  for (const s of [lo, hi]) {
    assert.ok(Math.hypot(s.s11r, s.s11i) <= 1 + 1e-9, 'passive S11');
    assert.ok(Math.hypot(s.s21r, s.s21i) <= 1 + 1e-9, 'passive S21');
    assert.ok(Math.abs(s.s12r - s.s21r) < 1e-12 && Math.abs(s.s12i - s.s21i) < 1e-12, 'reciprocal');
  }
  const lossLo = db([lo.s21r, lo.s21i]), lossHi = db([hi.s21r, hi.s21i]);
  assert.ok(lossHi > lossLo, 'more loss at 3 GHz');
  assert.ok(lossHi > 0 && lossHi < 1, 'via insertion loss at 3 GHz: ' + lossHi);
  assert.ok(db([lo.s11r, lo.s11i]) > 50, 'well matched at 100 MHz');
  assert.ok(lo.s21i < 0 && hi.s21i < 0, 'S21 lags in phase');
  assert.ok(Math.hypot(lo.s21r, lo.s21i) > 0.99, 'low-frequency transmission magnitude');
});

test('bend, width-step and pad models have sane magnitudes', () => {
  const b = V.bendModel({ widthMm: 0.3, tMm: 0.035, angleDeg: 90, er: 4.4, hMm: 0.18 });
  assert.ok(Math.abs(b.excessLengthMm - 0.1) < 1e-9, '90 deg excess length w/3');
  assert.ok(b.LseriesNH > 0.005 && b.LseriesNH < 0.5, 'bend L nH: ' + b.LseriesNH);
  assert.ok(b.CshuntPF > 0.002 && b.CshuntPF < 0.5, 'bend C pF: ' + b.CshuntPF);
  const b45 = V.bendModel({ widthMm: 0.3, tMm: 0.035, angleDeg: 45, er: 4.4, hMm: 0.18 });
  assert.ok(Math.abs(b45.excessLengthMm - 0.05) < 1e-9, 'angle scales the excess length');
  const bWide = V.bendModel({ widthMm: 0.6, tMm: 0.035, angleDeg: 90, er: 4.4, hMm: 0.18 });
  assert.ok(bWide.excessLengthMm > b.excessLengthMm);

  const s = V.stepModel({ w1Mm: 0.3, w2Mm: 0.6, tMm: 0.035, er: 4.4, hMm: 0.18 });
  assert.ok(s.CshuntPF > 0 && s.CshuntPF < 0.5, 'step C pF: ' + s.CshuntPF);
  assert.ok(s.LseriesNH > 0 && s.LseriesNH < 0.5, 'step L nH: ' + s.LseriesNH);
  assert.ok(s.Z0_2 < s.Z0_1, 'the wider side has lower Z0');
  const s0 = V.stepModel({ w1Mm: 0.3, w2Mm: 0.3, tMm: 0.035, er: 4.4, hMm: 0.18 });
  assert.equal(s0.CshuntPF, 0);
  assert.equal(s0.LseriesNH, 0);

  const p = V.padModel({ padMm: 0.6, widthMm: 0.2, er: 4.4, hMm: 0.18 });
  assert.ok(p.CshuntPF > 0.01 && p.CshuntPF < 0.5, 'pad C pF: ' + p.CshuntPF);
  const pBig = V.padModel({ padMm: 1.2, widthMm: 0.2, er: 4.4, hMm: 0.18 });
  assert.ok(pBig.CshuntPF > p.CshuntPF * 3, 'pad C grows with area');

  const lo = V.discontinuityS({ L_H: b.LseriesH, C_F: b.CshuntF }, 1e8, 50);
  const hi = V.discontinuityS({ L_H: b.LseriesH, C_F: b.CshuntF }, 3e9, 50);
  assert.ok(db([hi.s11r, hi.s11i]) < db([lo.s11r, lo.s11i]), 'reflection grows with frequency');
  assert.ok(Math.hypot(hi.s21r, hi.s21i) <= 1 + 1e-9, 'reactive discontinuity is passive');
});

test('simulate reports modelled vias with stub resonance and insertion loss', () => {
  const t = traceItem(1, [0, 0, 20, 0], 0.296, 'N1');
  const v = { t: 'circ', L: 'DRILL', cx: 10, cy: 0, r: 0.15, w: 0, fill: true, cls: 'via', net: 'N1', drill: 0.3, size: 0.6, bb: [9.85, -0.15, 10.15, 0.15] };
  const M = model4([t, v]);
  const r = SIM.simulate(Object.assign({}, BASE, { model: M, net: 'N1' }));
  assert.equal(r.vias.length, 1);
  const v0 = r.vias[0];
  assert.ok(v0.drillMm > 0 && v0.lengthMm > 0 && v0.stubMm > 0);
  assert.ok(v0.LnH > 0 && v0.CpF > 0 && v0.resonanceGHz > 0);
  assert.ok(v0.lossAtFmaxDb >= 0 && Number.isFinite(v0.lossAtFmaxDb));
  assert.ok(Number.isFinite(v0.returnLossDb));
  assert.equal(v0._vm, undefined, 'internal model is not exposed');
  assert.ok(r.checks.some(c => /via/i.test(c.title)), 'via check present');
  assert.equal(r.sweep.freq.length, BASE.points);
  assert.ok(r.insertionLossDb > 0 && Number.isFinite(r.returnLossDb));
});

test('quasi-TEM validity is computed and the sweep is annotated above it', () => {
  const t = traceItem(1, [0, 0, 20, 0], 0.296, 'N1');
  const M = model4([t]);
  const ok = SIM.simulate(Object.assign({}, BASE, { model: M, net: 'N1', fmax: 2e9 }));
  assert.ok(ok.validity.fValidGHz > 1 && ok.validity.fValidGHz < 100, 'fValid ' + ok.validity.fValidGHz);
  assert.equal(ok.validity.valid, true);
  assert.equal(ok.validity.fmaxGHz, 2);
  assert.ok(ok.validity.note && /quasi-TEM/i.test(ok.validity.note));
  assert.ok(!ok.checks.some(c => /quasi-TEM/i.test(c.title)));

  const over = SIM.simulate(Object.assign({}, BASE, { model: M, net: 'N1', fmax: 40e9, points: 4 }));
  assert.equal(over.validity.valid, false);
  assert.equal(over.validity.fmaxGHz, 40);
  assert.ok(over.checks.some(c => c.level === 'warn' && /quasi-TEM/i.test(c.title)));
});

test('return path warns on a reference-plane gap and is info without geometry', () => {
  const t = traceItem(1, [0, 0, 20, 0], 0.296, 'N1');
  const partial = { t: 'poly', L: 2, pts: [-2, -2, 10, -2, 10, 5, -2, 5], w: 0, fill: true, cls: 'copper', net: null, bb: [-2, -2, 10, 5] };
  const r = SIM.simulate(Object.assign({}, BASE, { model: model4([t, partial]), net: 'N1' }));
  assert.equal(r.returnPath.checked, true);
  assert.equal(r.returnPath.hasGeometry, true);
  assert.ok(r.returnPath.gapCount > 0);
  assert.ok(r.returnPath.coverage < 1);
  assert.ok(r.checks.some(c => c.level === 'warn' && /Reference-plane gap/i.test(c.title)));

  const r2 = SIM.simulate(Object.assign({}, BASE, { model: model4([t]), net: 'N1' }));
  assert.equal(r2.returnPath.checked, false);
  assert.equal(r2.returnPath.hasGeometry, false);
  assert.ok(r2.checks.some(c => c.level === 'info' && /reference-plane/i.test(c.title)));

  const full = { t: 'poly', L: 2, pts: [-5, -5, 30, -5, 30, 10, -5, 10], w: 0, fill: true, cls: 'copper', net: null, bb: [-5, -5, 30, 10] };
  const r3 = SIM.simulate(Object.assign({}, BASE, { model: model4([t, full]), net: 'N1' }));
  assert.equal(r3.returnPath.gapCount, 0);
  assert.ok(r3.checks.some(c => c.level === 'ok' && /Reference plane continuous/i.test(c.title)));
});

test('de-embedding removes the start of the path and reports the shift', () => {
  const t = traceItem(1, [0, 0, 30, 0], 0.296, 'N1');
  const M = model4([t]);
  const base = SIM.simulate(Object.assign({}, BASE, { model: M, net: 'N1' }));
  const r = SIM.simulate(Object.assign({}, BASE, { model: M, net: 'N1', deembedMm: 5 }));
  assert.equal(r.deembedMm, 5);
  assert.ok(Math.abs(r.lengthMm - (base.lengthMm - 5)) < 1e-6);
  assert.ok(Math.abs(r.originalLengthMm - base.lengthMm) < 1e-6);
  assert.ok(Math.abs(r.segments[0].lengthMm - 25) < 1e-6);
  assert.ok(Math.abs(r.segments[0].parts[0][0] - 5) < 1e-6, 'path geometry is trimmed too');
  assert.ok(Math.abs(r.crossSections[0].lengthMm - 25) < 1e-6);
  assert.ok(r.checks.some(c => /de-embedded/i.test(c.title)));
  assert.ok(r.delayPs < base.delayPs, 'less delay after de-embedding');
  assert.throws(() => SIM.simulate(Object.assign({}, BASE, { model: M, net: 'N1', deembedMm: 31 })), /de-embed/i);
});

test('bends and width steps appear in report.discontinuities', () => {
  const a = traceItem(1, [0, 0, 20, 0], 0.296, 'N1');
  const b = traceItem(1, [20, 0, 20, 20], 0.296, 'N1');
  const c = traceItem(1, [20, 20, 40, 20], 0.4, 'N1');
  const r = SIM.simulate(Object.assign({}, BASE, { model: model4([a, b, c]), net: 'N1' }));
  const bends = r.discontinuities.filter(d => d.kind === 'bend');
  const steps = r.discontinuities.filter(d => d.kind === 'step');
  assert.ok(bends.length >= 1, 'bend detected across chained pieces');
  const bend = bends[0];
  assert.ok(Math.abs(bend.angleDeg - 90) < 1e-6, 'angle ' + bend.angleDeg);
  assert.ok(bend.excessLengthMm > 0 && bend.LseriesNH > 0 && bend.CshuntPF > 0);
  assert.ok(bend.returnLossDb > 0 && Number.isFinite(bend.insertionLossDb));
  assert.ok(Number.isFinite(bend.atMm) && bend.atMm >= 0);
  assert.equal(steps.length, 1);
  const st = steps[0];
  assert.ok(Math.abs(st.w1Mm - 0.296) < 1e-6 && Math.abs(st.w2Mm - 0.4) < 1e-6);
  assert.ok(st.CshuntPF > 0 && st.LseriesNH > 0 && st.returnLossDb > 0);
  assert.ok(st.atMm > 0);
  assert.ok(st.note && /Width step/.test(st.note));
});

test('coupled-line companion is used for gap/crosstalk when available', () => {
  const t = traceItem(1, [0, 0, 20, 0], 0.296, 'N1');
  const M = model4([t]);
  const prev = globalThis.TraceSimCoupled;
  try {
    globalThis.TraceSimCoupled = {
      coupledMicrostrip(g) {
        assert.ok(g.w > 0 && g.s > 0 && g.h > 0, 'geometry passed to coupledMicrostrip');
        return { z0: 54, zEven: 62, zOdd: 44, kCoupling: 0.17 };
      },
      crosstalk(cp, opt) {
        return { freq: opt.freq, nextDb: opt.freq.map(() => -32), fextDb: opt.freq.map(() => -30) };
      },
    };
    const r = SIM.simulate(Object.assign({}, BASE, { model: M, net: 'N1', coupleGapMm: 0.18 }));
    assert.ok(r.coupling, 'coupling section present');
    assert.equal(r.coupling.gapMm, 0.18);
    assert.ok(Math.abs(r.coupling.zDiff - 88) < 1e-6, 'zDiff = 2*zOdd');
    assert.ok(Math.abs(r.coupling.zCommon - 31) < 1e-6, 'zCommon = zEven/2');
    assert.ok(Math.abs(r.coupling.kCoupling - 0.17) < 1e-6);
    assert.equal(r.coupling.z0, 54);
    assert.equal(r.coupling.freq.length, BASE.points);
    assert.equal(r.coupling.nextDb.length, BASE.points);
    assert.equal(r.coupling.fextDb.length, BASE.points);
    const r0 = SIM.simulate(Object.assign({}, BASE, { model: M, net: 'N1' }));
    assert.equal(r0.coupling, undefined, 'no gap means no coupling section');
  } finally {
    if (prev === undefined) delete globalThis.TraceSimCoupled;
    else globalThis.TraceSimCoupled = prev;
  }
});
