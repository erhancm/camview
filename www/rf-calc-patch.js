/* CAMView — rf-calc-patch: rectangular microstrip patch antenna calculator.
 *
 * Closed-form Balanis (4th ed., Ch. 14) transmission-line model: patch width,
 * effective permittivity, fringing length extension, resonant length, edge
 * input resistance from the slot conductance integrals G1 + G12 (composite
 * Simpson on theta in [0, pi]) and the Hammerstad VSWR<2 bandwidth estimate.
 *
 * Uses no DOM or dependencies; classic script (window.RfCalcPatch) and
 * require() in Node.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RfCalcPatch = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const C0_MM_GHZ = 299.792458; // speed of light in mm*GHz
  const SIMPSON_N = 400;

  // Bessel J0 via its power series; the patch integrals stay below x ~ 6.
  function besselJ0(x) {
    const y = x * x / 4;
    let term = 1, sum = 1;
    for (let k = 1; k < 60; k++) {
      term *= -y / (k * k);
      sum += term;
      if (Math.abs(term) < 1e-16 * Math.abs(sum)) break;
    }
    return sum;
  }

  function simpson(f, a, b, n) {
    if (n % 2) n++;
    const h = (b - a) / n;
    let s = f(a) + f(b);
    for (let i = 1; i < n; i++) s += f(a + i * h) * (i % 2 ? 4 : 2);
    return s * h / 3;
  }

  // Slot integrand shared by G1 (without J0) and G12 (with J0(k0 L sin theta)).
  function slotIntegral(k0, widthMm, lengthMm) {
    const half = k0 * widthMm / 2;
    const sincCos = co => Math.abs(co) < 1e-9 ? half : Math.sin(half * co) / co;
    return theta => {
      const co = Math.cos(theta);
      const v = sincCos(co);
      const base = v * v * Math.pow(Math.sin(theta), 3);
      return lengthMm === undefined ? base : base * besselJ0(k0 * lengthMm * Math.sin(theta));
    };
  }

  function patchAntenna(opts) {
    const o = opts || {};
    const f0GHz = +o.f0GHz, er = +o.er, hMm = +o.hMm;
    if (!(f0GHz > 0)) throw new Error('Frequency must be greater than zero.');
    if (!(er >= 1)) throw new Error('Relative permittivity must be at least 1.');
    if (!(hMm > 0)) throw new Error('Substrate height must be greater than zero.');

    const lambda0Mm = C0_MM_GHZ / f0GHz;
    // Balanis 14.2.2: width for an efficient single-mode radiator.
    const Wmm = C0_MM_GHZ / (2 * f0GHz) * Math.sqrt(2 / (er + 1));
    // Wide-microstrip effective permittivity.
    const epsEff = (er + 1) / 2 + (er - 1) / 2 / Math.sqrt(1 + 12 * hMm / Wmm);
    // Hammerstad fringing extension at each radiating edge.
    const dLmm = 0.412 * hMm * ((epsEff + 0.3) * (Wmm / hMm + 0.264)) /
      ((epsEff - 0.258) * (Wmm / hMm + 0.8));
    const leffMm = lambda0Mm / (2 * Math.sqrt(epsEff));
    const Lmm = leffMm - 2 * dLmm;

    // Edge input resistance: Rin = 1 / (2 (G1 + G12)), Balanis 14.20a.
    const k0 = 2 * Math.PI / lambda0Mm;
    const g1 = simpson(slotIntegral(k0, Wmm), 0, Math.PI, SIMPSON_N) / (120 * Math.PI * Math.PI);
    const g12 = simpson(slotIntegral(k0, Wmm, Lmm), 0, Math.PI, SIMPSON_N) / (120 * Math.PI * Math.PI);
    const rinOhm = 1 / (2 * (g1 + g12));
    // Hammerstad fractional bandwidth for VSWR < 2.
    const bwPct = 3.77 * (er - 1) / (er * er) * (Wmm / Lmm) * (hMm / lambda0Mm) * 100;

    return {
      Wmm, Lmm, epsEff, dLmm, leffMm,
      lambda0Mm, lambdaGmm: lambda0Mm / Math.sqrt(epsEff),
      g1, g12, rinOhm, bwPct,
    };
  }

  return { patchAntenna, besselJ0 };
});
