/* CAMView — rf-calc-ifa: PCB inverted-F antenna (IFA) sizing calculator.
 *
 * Quarter-wave shorted arm over a ground cutout. The arm cross-section is
 * treated as a finite-thickness CPW (Simons 2001 Sec. 4.2): the trace of width
 * Wt sits between ground edges at gap H on a substrate of thickness h and
 * permittivity er. Effective permittivity from the exact conformal-modulus
 * ratios K(k)/K(k'), evaluated by the AGM; arm length L = lambda0/(4 sqrt(epsEff)),
 * feed tap W = L/6 (Taga 1992 shorted-stub-with-tap model). Cutout and ground
 * extents follow the RayRF reference formulas.
 *
 * Uses no DOM or dependencies; classic script (window.RfCalcIfa) and require().
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RfCalcIfa = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const C0_MM_GHZ = 299.792458; // speed of light in mm*GHz
  const CUTOUT_MARGIN_MM = 1.5; // copper clearance past each arm end

  // Complete elliptic integral of the first kind K(k) via the AGM.
  function ellipticK(k) {
    if (!(k >= 0 && k <= 1)) throw new Error('Elliptic modulus out of range.');
    let a = 1, b = Math.sqrt(1 - k * k);
    for (let i = 0; i < 60 && Math.abs(a - b) > 1e-15 * a; i++) {
      const na = (a + b) / 2;
      b = Math.sqrt(a * b);
      a = na;
    }
    return Math.PI / (2 * a);
  }

  // K(k)/K(k') for 0 <= k < 1; the k → 1 limit is not needed here.
  function modulusRatio(k) {
    if (k === 0) return 0;
    return ellipticK(k) / ellipticK(Math.sqrt(1 - k * k));
  }

  // Geometry and exact modulus ratios behind the finite-substrate CPW
  // effective permittivity; exposed so the steps breakdown can show them.
  function cpwParts(er, hSubMm, traceWidthMm, heightMm) {
    const w = traceWidthMm, span = traceWidthMm + 2 * heightMm;
    const k = w / span;
    // k1 = sinh(pi w / 4h) / sinh(pi span / 4h), evaluated in a stable
    // exponential form so very thin substrates do not overflow sinh().
    const x = Math.PI * w / (4 * hSubMm);
    const y = Math.PI * span / (4 * hSubMm);
    const k1 = Math.exp(x - y) * Math.expm1(-2 * x) / Math.expm1(-2 * y);
    const ratioK = modulusRatio(k);
    const ratioK1 = modulusRatio(k1);
    return { k, k1, ratioK, ratioK1, epsEff: 1 + (er - 1) / 2 * (ratioK1 / ratioK) };
  }

  function cpwEffectivePermittivity(er, hSubMm, traceWidthMm, heightMm) {
    return cpwParts(er, hSubMm, traceWidthMm, heightMm).epsEff;
  }

  function ifaAntenna(opts) {
    const o = opts || {};
    const f0GHz = +o.f0GHz, er = +o.er, hSubMm = +o.hSubMm;
    const heightMm = +o.heightMm, traceWidthMm = +o.traceWidthMm;
    if (!(f0GHz > 0)) throw new Error('Frequency must be greater than zero.');
    if (!(er >= 1)) throw new Error('Relative permittivity must be at least 1.');
    if (!(hSubMm > 0)) throw new Error('Substrate thickness must be greater than zero.');
    if (!(heightMm > 0)) throw new Error('Antenna height (gap to ground) must be greater than zero.');
    if (!(traceWidthMm > 0)) throw new Error('Trace width must be greater than zero.');

    const lambda0Mm = C0_MM_GHZ / f0GHz;
    const parts = cpwParts(er, hSubMm, traceWidthMm, heightMm);
    const epsEff = parts.epsEff;
    const Lmm = lambda0Mm / (4 * Math.sqrt(epsEff));
    const feedOffsetMm = Lmm / 6;
    return {
      Lmm, feedOffsetMm, epsEff,
      k: parts.k, k1: parts.k1, ratioK: parts.ratioK, ratioK1: parts.ratioK1,
      radiatingMm: Lmm - feedOffsetMm,
      lambda0Mm,
      heightOverLambda: heightMm / lambda0Mm,
      cutoutLengthMm: Lmm + 2 * CUTOUT_MARGIN_MM,
      cutoutWidthMm: traceWidthMm + 2 * heightMm,
      minGroundMm: lambda0Mm / 4,
      recGroundMm: lambda0Mm / 2,
    };
  }

  return { ifaAntenna, ellipticK, cpwEffectivePermittivity, cpwParts };
});
