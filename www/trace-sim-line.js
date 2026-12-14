/* CAMView — trace-sim-line: frequency-dependent RLGC and the S-parameter cascade.
 *
 * Given the quasi-static cross-section from trace-sim-cross (C, C_air, eps_eff)
 * and the dielectric/copper numbers, builds R(f), L, G(f), C(f) and cascades
 * ABCD matrices along a segmented transmission line. Returns S11/S21, group
 * delay, conductor/dielectric loss split and a TDR profile from S11.
 *
 * Uses no DOM or dependencies; classic script (window.TraceSimLine) and
 * require() in Node.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TraceSimLine = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const EPS0 = 8.8541878128e-12, MU0 = 4e-7 * Math.PI, C0 = 299792458;
  const RHO_CU = 1.724e-8; // Ω·m at 20 °C
  const ALPHA_CU = 0.00393; // 1/K

  // ---------- complex helpers (pairs [re, im]) ----------
  const cadd = (a, b) => [a[0] + b[0], a[1] + b[1]];
  const csub = (a, b) => [a[0] - b[0], a[1] - b[1]];
  const cmul = (a, b) => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
  const cdiv = (a, b) => { const d = b[0] * b[0] + b[1] * b[1]; return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d]; };
  const cscale = (a, s) => [a[0] * s, a[1] * s];
  const csqrt = a => {
    const r = Math.hypot(a[0], a[1]);
    const re = Math.sqrt(Math.max(0, (r + a[0]) / 2)), im = Math.sign(a[1] || 1) * Math.sqrt(Math.max(0, (r - a[0]) / 2));
    return [re, im];
  };
  const cexp = a => { const e = Math.exp(a[0]); return [e * Math.cos(a[1]), e * Math.sin(a[1])]; };
  const ccosh = a => { const ep = cexp(a), em = cexp([-a[0], -a[1]]); return [(ep[0] + em[0]) / 2, (ep[1] + em[1]) / 2]; };
  const csinh = a => { const ep = cexp(a), em = cexp([-a[0], -a[1]]); return [(ep[0] - em[0]) / 2, (ep[1] - em[1]) / 2]; };
  const cabs = a => Math.hypot(a[0], a[1]);
  const cangle = a => Math.atan2(a[1], a[0]);

  // ---------- dielectric dispersion (Djordjevic–Sarkar wideband Debye) ----------
  // Fit through er and tand at f0; the complex permittivity stays causal and
  // nearly constant-loss across the RF band.
  const F1 = 1e4, F2 = 1e14, LN_RATIO = Math.log(F2 / F1);
  function dsKernel(f) {
    if (f <= 0) return [1, 0];
    // log((F2 + j f) / (F1 + j f))
    const a = [Math.log(Math.hypot(F2, f)) - Math.log(Math.hypot(F1, f)), Math.atan2(f, F2) - Math.atan2(f, F1)];
    return [a[0] / LN_RATIO, a[1] / LN_RATIO];
  }
  function makeDielectric(er, tand, f0 = 1e9) {
    const k0 = dsKernel(f0);
    const D = (-er * tand) / (k0[1] || -1e-9);
    const epsInf = er - D * k0[0];
    return function at(f) {
      if (!(f > 0)) return { er, tand };
      const k = dsKernel(f);
      const re = epsInf + D * k[0], im = D * k[1];
      return { er: Math.max(1, re), tand: Math.max(0, -im / Math.max(re, 1e-9)) };
    };
  }
  function dielectricAt(f, er, tand, f0 = 1e9) {
    return makeDielectric(er, tand, f0)(f);
  }

  // ---------- conductor loss ----------
  function skinDepth(f, rho = RHO_CU) { return Math.sqrt(rho / (Math.PI * Math.max(f, 1e-9) * MU0)); }
  // Hammerstad roughness factor: 0 = smooth, 1–2 µm typical HTE copper.
  function roughnessFactor(roughUm, f, rho = RHO_CU) {
    if (!(roughUm > 0)) return 1;
    const d = skinDepth(f, rho), rq = roughUm * 1e-6;
    return 1 + (2 / Math.PI) * Math.atan(1.4 * Math.pow(rq / d, 2));
  }
  function conductorR(widthMm, tMm, f, opts = {}) {
    const rho = (opts.rho ?? RHO_CU) * (1 + ALPHA_CU * ((opts.tempC ?? 20) - 20));
    const w = widthMm * 1e-3, t = tMm * 1e-3;
    const rdc = rho / (w * t);
    if (!(f > 0)) return { rdc, rskin: 0, r: rdc, ksr: 1 };
    const rs = Math.sqrt(Math.PI * f * MU0 * rho);
    const ksr = roughnessFactor(opts.roughUm ?? 0, f, rho);
    // Current crowds into the skin depth; blend DC and high-frequency terms
    // (the trace's ground return is wide compared with the trace, left out).
    const rskin = ksr * rs / w;
    return { rdc, rskin, r: Math.hypot(rdc, rskin), ksr };
  }

  // ---------- per-metre RLGC ----------
  // seg: { cross: {C, Cair, epsEff, L, Z0}, widthMm, tMm, er, tand, f0, dielectric? }
  function rlgc(seg, f, opts = {}) {
    const cross = seg.cross;
    const er0 = seg.er ?? cross.er ?? 4.4, tand0 = seg.tand ?? cross.tand ?? 0.02;
    const f0 = seg.f0 ?? 1e9;
    const dm = seg._dm || (seg._dm = makeDielectric(er0, tand0, f0));
    const d = f > 0 && seg.dispersion !== false ? dm(f) : { er: er0, tand: tand0 };
    // Effective permittivity moves with the substrate's er; for a homogeneous
    // filled cross-section (stripline) epsEff === er, so the ratio is exact.
    const epsEff = er0 > 1 ? 1 + (cross.epsEff - 1) * (d.er - 1) / (er0 - 1) : cross.epsEff;
    const C = cross.Cair * epsEff;
    const L = MU0 * EPS0 / cross.Cair;
    const cond = conductorR(seg.widthMm ?? 0.2, seg.tMm ?? 0.035, f, { rho: opts.rho, roughUm: opts.roughUm ?? seg.roughUm ?? 0, tempC: opts.tempC ?? seg.tempC ?? 20 });
    const G = 2 * Math.PI * f * C * d.tand;
    const Z0 = Math.sqrt(L / C);
    return { R: cond.r, Rdc: cond.rdc, Rskin: cond.rskin, ksr: cond.ksr, L, G, C, Z0, epsEff, tand: d.tand, er: d.er };
  }

  // ---------- ABCD ----------
  const I2 = [[1, 0], [0, 0], [0, 0], [1, 0]]; // A, B, C, D (complex pairs)
  function mmul(x, y) {
    const a = cadd(cmul(x[0], y[0]), cmul(x[1], y[2]));
    const b = cadd(cmul(x[0], y[1]), cmul(x[1], y[3]));
    const c = cadd(cmul(x[2], y[0]), cmul(x[3], y[2]));
    const d = cadd(cmul(x[2], y[1]), cmul(x[3], y[3]));
    return [a, b, c, d];
  }
  function segmentABCD(rl, lenM, f) {
    if (!(f > 0)) {
      // DC: a series resistance, no shunt path
      return [[1, 0], [rl.R * lenM, 0], [0, 0], [1, 0]];
    }
    const w = 2 * Math.PI * f;
    const z = [rl.R, w * rl.L], y = [rl.G, w * rl.C];
    const gamma = csqrt(cmul(z, y));
    if (gamma[0] < 0) { gamma[0] = -gamma[0]; gamma[1] = -gamma[1]; }
    const zc = csqrt(cdiv(z, y));
    if (zc[0] < 0) { zc[0] = -zc[0]; zc[1] = -zc[1]; }
    const gl = cscale(gamma, lenM);
    const ch = ccosh(gl), sh = csinh(gl);
    return [ch, cmul(zc, sh), cdiv(sh, zc), ch];
  }

  function solveS(abcd, Z0) {
    const [A, B, C, D] = abcd;
    const bZ = cscale(B, 1 / Z0), cZ = cscale(C, Z0);
    const den = cadd(cadd(A, bZ), cadd(cZ, D));
    const s11 = cdiv(cadd(cadd(A, bZ), cscale(cadd(cZ, D), -1)), den);
    const s21 = cdiv([2, 0], den);
    const det = csub(cmul(A, D), cmul(B, C));
    const s12 = cdiv(cscale(det, 2), den);
    const s22 = cdiv(cadd(cadd(cscale(A, -1), bZ), cadd(cscale(cZ, -1), D)), den);
    return { s11, s21, s12, s22 };
  }

  // ---------- one frequency ----------
  function solveAt(segments, f, opts = {}) {
    const portZ = opts.portZ ?? 50;
    let abcd = I2, lossCu = 0, lossDi = 0, totalLen = 0, zsum = 0;
    for (const seg of segments) {
      const lenM = seg.lengthMm * 1e-3;
      if (!(lenM > 0)) continue;
      const rl = rlgc(seg, f, opts);
      abcd = mmul(abcd, segmentABCD(rl, lenM, f));
      const alphaC = rl.R / (2 * rl.Z0) * lenM, alphaD = rl.G * rl.Z0 / 2 * lenM;
      lossCu += 20 / Math.LN10 * alphaC;
      lossDi += 20 / Math.LN10 * alphaD;
      totalLen += lenM; zsum += rl.Z0 * lenM;
    }
    const s = solveS(abcd, portZ);
    return { s11: s.s11, s21: s.s21, s12: s.s12, s22: s.s22, lossCuDb: lossCu, lossDiDb: lossDi,
      z0: totalLen ? zsum / totalLen : 0, totalLen };
  }

  // ---------- swept frequency response ----------
  // freqs: array of Hz (log sweep from trace-sim).
  function sweep(segments, freqs, opts = {}) {
    const out = { freq: [], s11r: [], s11i: [], s21r: [], s21i: [], s12r: [], s12i: [], s22r: [], s22i: [],
      z0: [], lossCuDb: [], lossDiDb: [], gdPs: [] };
    let prevPhase = null, prevF = null;
    for (const f of freqs) {
      const r = solveAt(segments, f, opts);
      out.freq.push(f);
      out.s11r.push(r.s11[0]); out.s11i.push(r.s11[1]);
      out.s21r.push(r.s21[0]); out.s21i.push(r.s21[1]);
      out.s12r.push(r.s12[0]); out.s12i.push(r.s12[1]);
      out.s22r.push(r.s22[0]); out.s22i.push(r.s22[1]);
      out.z0.push(r.z0); out.lossCuDb.push(r.lossCuDb); out.lossDiDb.push(r.lossDiDb);
      const mag = cabs(r.s21), phase = cangle(r.s21);
      let gd = 0;
      if (prevPhase !== null) {
        let dphi = phase - prevPhase;
        while (dphi > Math.PI) dphi -= 2 * Math.PI;
        while (dphi < -Math.PI) dphi += 2 * Math.PI;
        gd = -dphi / (2 * Math.PI * (f - prevF)) * 1e12;
      }
      out.gdPs.push(gd);
      prevPhase = phase; prevF = f;
    }
    // forward-fill the first group-delay sample (finite difference needs two)
    if (out.gdPs.length > 1) out.gdPs[0] = out.gdPs[1];
    return out;
  }

  // ---------- TDR from S11 (uniform sweep + inverse DFT) ----------
  // Nf positive frequencies (including DC), N-point inverse DFT with Hermitian
  // symmetry; step response -> impedance versus time/distance.
  function tdr(segments, opts = {}) {
    const portZ = opts.portZ ?? 50, fmax = opts.fmax ?? 3e9, Nf = opts.points ?? 256, N = opts.nfft ?? 1024;
    const df = fmax / (Nf - 1);
    const H = new Array(N);
    const dc = solveAt(segments, 0, opts);
    H[0] = [dc.s11[0], 0];
    for (let k = 1; k < Nf; k++) {
      const r = solveAt(segments, k * df, opts);
      H[k] = r.s11;
      H[N - k] = [r.s11[0], -r.s11[1]];
    }
    const h = new Float64Array(N);
    for (let n = 0; n < N; n++) {
      let re = 0;
      const a = -2 * Math.PI * n / N;
      for (let k = 0; k < N; k++) {
        if (!H[k]) continue;
        const ang = a * k;
        re += H[k][0] * Math.cos(ang) - H[k][1] * Math.sin(ang);
      }
      h[n] = re / N;
    }
    // A step in time = running sum of the impulse response. Start the step at
    // n = 0 (the source reflection).
    const dt = 1 / (N * df);
    const epsEff = opts.epsEff ?? (segments[0] && segments[0].cross ? segments[0].cross.epsEff : 4);
    const v = C0 / Math.sqrt(Math.max(1, epsEff));
    const timePs = [], distanceMm = [], z = [], gamma = [];
    let acc = 0;
    for (let n = 0; n < N; n++) {
      acc += h[n];
      timePs.push(n * dt * 1e12);
      distanceMm.push(n * dt * v / 2 * 1e3);
      const g = Math.max(-0.999, Math.min(0.999, acc));
      gamma.push(g);
      z.push(portZ * (1 + g) / (1 - g));
    }
    return { timePs, distanceMm, z, gamma, dt, df, fmax, nfft: N, points: Nf, portZ };
  }

  // dB of a complex pair
  const db = (re, im) => { const m = Math.hypot(re, im); return 20 * Math.log10(Math.max(m, 1e-12)); };

  return { EPS0, MU0, C0, RHO_CU, makeDielectric, dielectricAt, skinDepth, roughnessFactor, conductorR, rlgc,
    segmentABCD, solveS, solveAt, sweep, tdr, db, complex: { cadd, csub, cmul, cdiv, cabs, cangle } };
});
