/* CAMView — trace-sim-via: lumped models for via transitions and path
 * discontinuities (bends, width steps, pads).
 *
 * Pure physics helpers, no DOM or dependencies. Classic script
 * (window.TraceSimVia) and require() in Node.
 *
 * Formulas (all dimensions in mm unless stated, results in SI unless the
 * field name carries a unit):
 *
 *  Via barrel inductance (Johnson & Graham, High-Speed Digital Design;
 *  Bogatin, Signal and Power Integrity):
 *      L = (mu0 * h / 2pi) * (ln(4h/d) + 1)          [H]
 *  This is the wire-over-ground / via-barrel rule, h = barrel length,
 *  d = drill diameter. For a 1.6 mm, 0.3 mm via this is ~1.3 nH.
 *
 *  Via pad/antipad capacitance (Johnson & Graham, "via capacitance"):
 *      C = 1.41 * er * T * D1 / (D2 - D1)             [pF]
 *  with T (board/via length), D1 (pad diameter), D2 (antipad diameter) in
 *  inches. Tolerance against D2 - D1; a 0.6 mm pad in a 1.1 mm antipad on
 *  1.6 mm FR-4 gives a little under 1 pF. The lumped via is a pi network:
 *  shunt C/2 at each end of the series R + jwL barrel.
 *
 *  Via DC resistance: copper barrel tube, area = pi/4 * ((d+2p)^2 - d^2),
 *  with plating thickness p (default 25 um), rho(T) = rho20 * (1 + 0.00393 dT).
 *  Skin-effect resistance: Rs = sqrt(pi f mu0 rho) over the barrel
 *  circumference, Rskin = Rs * h / (pi d).
 *
 *  Unused-stub quarter-wave notch: f = c / (4 * Lstub * sqrt(er)).
 *
 *  Bend equivalent length (empirical, Gupta et al., Microstrip Lines and
 *  Slotlines / Douville & James): a 90 degree bend has about w/3 excess
 *  electrical length; scale linearly with the turn angle. The extra length
 *  is represented by its own series L and shunt C from Hammerstad's
 *  microstrip per-unit-length values.
 *
 *  Width step (empirical quasi-static): the wider side adds shunt
 *  capacitance and the narrower side adds series inductance relative to the
 *  other width; integrate the difference in per-unit-length C and L over
 *  half the average width. Pad launch: parallel-plate pad-to-plane
 *  capacitance with a fringing allowance.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TraceSimVia = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const EPS0 = 8.8541878128e-12, MU0 = 4e-7 * Math.PI, C0 = 299792458;
  const RHO_CU = 1.724e-8, ALPHA_CU = 0.00393; // Omega*m at 20 C, 1/K
  const MM_PER_IN = 25.4;

  const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  const pos = (v, d) => { const x = num(v, d); return x > 0 ? x : d; };
  const round = (v, n = 6) => +(+v).toFixed(n);

  // ---------- complex helpers (pairs [re, im]) ----------
  const cadd = (a, b) => [a[0] + b[0], a[1] + b[1]];
  const csub = (a, b) => [a[0] - b[0], a[1] - b[1]];
  const cmul = (a, b) => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
  const cdiv = (a, b) => {
    const d = b[0] * b[0] + b[1] * b[1];
    return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d];
  };
  const cscale = (a, s) => [a[0] * s, a[1] * s];

  // 2x2 ABCD as [A, B, C, D] where each entry is [re, im].
  const IDENT = [[1, 0], [0, 0], [0, 0], [1, 0]];
  function mmul(x, y) {
    return [
      cadd(cmul(x[0], y[0]), cmul(x[1], y[2])),
      cadd(cmul(x[0], y[1]), cmul(x[1], y[3])),
      cadd(cmul(x[2], y[0]), cmul(x[3], y[2])),
      cadd(cmul(x[2], y[1]), cmul(x[3], y[3])),
    ];
  }
  const shuntABCD = y => [[1, 0], [0, 0], y, [1, 0]];
  const seriesABCD = z => [[1, 0], z, [0, 0], [1, 0]];

  // ABCD -> S for a real port impedance. Returns complex pairs.
  function abcdToS(abcd, portZ = 50) {
    const [A, B, C, D] = abcd;
    const bZ = cscale(B, 1 / portZ), cZ = cscale(C, portZ);
    const den = cadd(cadd(A, bZ), cadd(cZ, D));
    const s11 = cdiv(csub(cadd(A, bZ), cadd(cZ, D)), den);
    const s21 = cdiv([2, 0], den);
    const det = csub(cmul(A, D), cmul(B, C));
    const s12 = cdiv(cscale(det, 2), den);
    const s22 = cdiv(cadd(csub(cadd(cscale(A, -1), bZ), cZ), D), den);
    return { s11, s21, s12, s22 };
  }
  function sObject(abcd, portZ) {
    const s = abcdToS(abcd, portZ);
    return {
      s11r: s.s11[0], s11i: s.s11[1],
      s21r: s.s21[0], s21i: s.s21[1],
      s12r: s.s12[0], s12i: s.s12[1],
      s22r: s.s22[0], s22i: s.s22[1],
    };
  }

  // ---------- microstrip per-unit-length (Hammerstad 1975) ----------
  // Used only to turn an empirical excess length into lumped L and C.
  function microstripPerLength(widthMm, hMm, er) {
    const w = Math.max(widthMm, 1e-4), h = Math.max(hMm, 1e-4);
    const u = w / h;
    const ers = (er + 1) / 2 + (er - 1) / 2 * Math.pow(1 + 12 / u, -0.5);
    let Z0;
    if (u <= 1) Z0 = 60 / Math.sqrt(ers) * Math.log(8 / u + u / 4);
    else Z0 = (120 * Math.PI / Math.sqrt(ers)) / (u + 1.393 + 0.667 * Math.log(u + 1.444));
    // C = sqrt(eps_eff) / (c * Z0), L = Z0 * sqrt(eps_eff) / c
    const Cpul = Math.sqrt(ers) / (C0 * Z0);       // F/m
    const Lpul = Z0 * Math.sqrt(ers) / C0;         // H/m
    return { Z0, epsEff: ers, Cpul, Lpul };
  }

  // ---------- via model ----------
  // Lumped pi: shunt C/2 -- series R + jwL -- shunt C/2.
  // params: { drillMm, lengthMm, padMm, antipadMm, er, tand, f0, tempC,
  //           platingMm, stubMm }
  function viaModel(params = {}) {
    const drillMm = pos(params.drillMm, 0.3);
    const lengthMm = pos(params.lengthMm, 1.6);
    const padMm = pos(params.padMm, drillMm * 2);
    let antipadMm = pos(params.antipadMm, padMm + 2 * 0.25);
    if (!(antipadMm > padMm * 1.001)) antipadMm = padMm + 2 * 0.25;
    const er = pos(params.er, 4.4);
    const tand = Math.max(0, num(params.tand, 0.02));
    const f0 = pos(params.f0, 1e9);
    const tempC = num(params.tempC, 20);
    const platingMm = pos(params.platingMm, 0.025);
    const stubMm = pos(params.stubMm, lengthMm);

    // Barrel inductance, Johnson & Graham / Bogatin.
    const hM = lengthMm * 1e-3, dM = drillMm * 1e-3;
    const ratio = Math.max(4 * hM / dM, 1.0001);
    const L_H = (MU0 * hM / (2 * Math.PI)) * (Math.log(ratio) + 1);

    // Pad/antipad capacitance, Johnson & Graham via-capacitance formula
    // (all lengths in inches, result in pF).
    const T_in = lengthMm / MM_PER_IN;
    const D1_in = padMm / MM_PER_IN;
    const D2_in = antipadMm / MM_PER_IN;
    const CpF = 1.41 * er * T_in * D1_in / Math.max(D2_in - D1_in, 1e-4);
    const C_F = CpF * 1e-12;

    // Barrel resistance: copper tube plated at platingMm.
    const rho = RHO_CU * (1 + ALPHA_CU * (tempC - 20));
    const dO = dM + 2 * platingMm * 1e-3;
    const area = Math.PI / 4 * (dO * dO - dM * dM);
    const RdcOhm = rho * hM / Math.max(area, 1e-18);
    const Rs = Math.sqrt(Math.PI * f0 * MU0 * rho);
    const RskinOhm = Rs * hM / (Math.PI * Math.max(dM, 1e-9));
    const Rohm = Math.hypot(RdcOhm, RskinOhm);

    // Quarter-wave resonance of an open (unused) stub of stubMm in er.
    const fStubHz = C0 / (4 * stubMm * 1e-3 * Math.sqrt(er));

    return {
      drillMm, lengthMm, padMm, antipadMm, er, tand, f0, tempC, platingMm, stubMm,
      L_H, LnH: L_H * 1e9, L_nH: L_H * 1e9,
      C_F, CpF, C_pF: CpF, C1_F: C_F / 2, C2_F: C_F / 2,
      RdcOhm, RskinOhm, Rohm,
      // short aliases in the usual nH / pF report units
      L: L_H * 1e9, C: CpF, Rdc: RdcOhm, Rskin: RskinOhm, R: Rohm,
      fStubHz, fStubGHz: fStubHz / 1e9, resonanceGHz: fStubHz / 1e9,
      Z0Ohm: Math.sqrt(L_H / Math.max(C_F, 1e-18)),
      approximate: true,
    };
  }

  // Series barrel resistance at an arbitrary frequency (skin ~ sqrt(f)).
  function viaResistance(model, freqHz) {
    const rdc = pos(model.RdcOhm, 0);
    if (!(freqHz > 0)) return rdc;
    const f0 = pos(model.f0, 1e9);
    const rskin = pos(model.RskinOhm, 0) * Math.sqrt(freqHz / f0);
    return Math.hypot(rdc, rskin);
  }

  function viaABCD(model, freqHz) {
    const f = Math.max(0, num(freqHz, 0));
    const w = 2 * Math.PI * f;
    const R = viaResistance(model, f);
    const Zs = [R, w * model.L_H];
    const Y = [0, w * model.C_F / 2];
    return mmul(mmul(shuntABCD(Y), seriesABCD(Zs)), shuntABCD(Y));
  }

  // S-params of the lumped via at one frequency.
  function viaS(model, freqHz, portZ = 50) {
    return sObject(viaABCD(model, freqHz), portZ);
  }

  // Small reactive discontinuity: shunt C at the input followed by series L.
  // Used for the estimated reflection/loss contribution of bends and steps.
  function discontinuityABCD({ L_H = 0, C_F = 0, R_Ohm = 0 } = {}, freqHz = 0) {
    const w = 2 * Math.PI * Math.max(0, num(freqHz, 0));
    const Y = [0, w * C_F];
    const Z = [R_Ohm, w * L_H];
    return mmul(shuntABCD(Y), seriesABCD(Z));
  }
  function discontinuityS(model, freqHz, portZ = 50) {
    return sObject(discontinuityABCD(model, freqHz), portZ);
  }

  // ---------- bend model ----------
  // params: { widthMm, tMm, angleDeg, er, hMm }
  // 90 degree bend -> extra length ~ w/3; scaled linearly with turn angle.
  function bendModel(params = {}) {
    const widthMm = pos(params.widthMm, 0.2);
    const tMm = pos(params.tMm, 0.035);
    const er = pos(params.er, 4.4);
    const hMm = pos(params.hMm, 0.2);
    const angleDeg = Math.max(0, Math.min(180, Math.abs(num(params.angleDeg, 90))));
    const base = microstripPerLength(widthMm, hMm, er);
    const excessLengthMm = (widthMm / 3) * (angleDeg / 90);
    const excessM = excessLengthMm * 1e-3;
    const LseriesH = base.Lpul * excessM;
    const CshuntF = base.Cpul * excessM;
    return {
      widthMm, tMm, er, hMm, angleDeg,
      excessLengthMm,
      excessLength: excessLengthMm,
      LseriesH, LseriesNH: LseriesH * 1e9,
      Lseries: LseriesH * 1e9,
      CshuntF, CshuntPF: CshuntF * 1e12, Cshunt: CshuntF * 1e12,
      Z0Ohm: base.Z0, epsEff: base.epsEff,
    };
  }

  // ---------- width-step model ----------
  // params: { w1Mm, w2Mm, tMm, er, hMm }
  function stepModel(params = {}) {
    const w1Mm = pos(params.w1Mm, 0.2), w2Mm = pos(params.w2Mm, 0.2);
    const tMm = pos(params.tMm, 0.035);
    const er = pos(params.er, 4.4);
    const hMm = pos(params.hMm, 0.2);
    const a = microstripPerLength(w1Mm, hMm, er);
    const b = microstripPerLength(w2Mm, hMm, er);
    const wide = w1Mm >= w2Mm ? a : b;
    const narrow = w1Mm >= w2Mm ? b : a;
    // interaction length: half the average of the two widths
    const lengthMm = (w1Mm + w2Mm) / 4;
    const lengthM = lengthMm * 1e-3;
    const CshuntF = Math.max(0, wide.Cpul - narrow.Cpul) * lengthM;
    const LseriesH = Math.max(0, narrow.Lpul - wide.Lpul) * lengthM;
    return {
      w1Mm, w2Mm, tMm, er, hMm, lengthMm,
      CshuntF, CshuntPF: CshuntF * 1e12, Cshunt: CshuntF * 1e12,
      LseriesH, LseriesNH: LseriesH * 1e9, Lseries: LseriesH * 1e9,
      Z0_1: a.Z0, Z0_2: b.Z0,
      epsEff_1: a.epsEff, epsEff_2: b.epsEff,
      ratio: Math.max(w1Mm, w2Mm) / Math.max(Math.min(w1Mm, w2Mm), 1e-9),
    };
  }

  // ---------- pad launch model ----------
  // params: { padMm, widthMm, er, hMm, fringe }
  function padModel(params = {}) {
    const padMm = pos(params.padMm, 0.6);
    const widthMm = pos(params.widthMm, 0.2);
    const er = pos(params.er, 4.4);
    const hMm = pos(params.hMm, 0.2);
    const fringe = pos(params.fringe, 1.5);
    const areaM2 = Math.PI / 4 * Math.pow(padMm * 1e-3, 2);
    const CshuntF = fringe * EPS0 * er * areaM2 / (hMm * 1e-3);
    return {
      padMm, widthMm, er, hMm, fringe, areaMm2: areaM2 * 1e6,
      CshuntF, CshuntPF: CshuntF * 1e12, Cshunt: CshuntF * 1e12,
    };
  }

  return {
    EPS0, MU0, C0,
    viaModel, viaResistance, viaABCD, viaS,
    bendModel, stepModel, padModel,
    discontinuityABCD, discontinuityS, abcdToS,
    microstripPerLength,
    complex: { cadd, csub, cmul, cdiv, cscale },
  };
});
