/* CAMView — rf-calc-embedded: microstrip with a cover dielectric (soldermask,
 * prepreg, conformal coat) above the trace. Uses the open-microstrip
 * Hammerstad-Jensen baseline from RfCalcQwt plus the Wadell 3.5.4 exponential
 * cover blend used by RayRF Studio's embedded microstrip calculator:
 *   alpha   = 1 - exp(-1.55 * h2/h)
 *   epsEff  = epsEffOpen + (erCover - epsEffOpen) * alpha
 *   Z0      = Z0Open * sqrt(epsEffOpen / epsEff)
 * Pure; no DOM. Classic script (window.RfCalcEmbedded) and require() in Node.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./rf-calc-qwt.js'));
  else root.RfCalcEmbedded = factory(root.RfCalcQwt);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Q) {
  'use strict';

  const C0_MM_GHZ = 299.792458; // speed of light in mm*GHz

  function embeddedMicrostrip(opts) {
    const o = opts || {};
    const widthMm = +o.widthMm, hMm = +o.hMm, coverMm = +o.coverMm;
    const er = +o.er;
    const erCover = o.erCover == null || o.erCover === '' ? er : +o.erCover;
    const f0GHz = +o.f0GHz;
    if (!(widthMm > 0)) throw new Error('Trace width must be greater than zero.');
    if (!(hMm > 0)) throw new Error('Substrate height must be greater than zero.');
    if (!(coverMm >= 0)) throw new Error('Cover thickness cannot be negative.');
    if (!(f0GHz > 0)) throw new Error('Frequency must be greater than zero.');
    if (!(er >= 1)) throw new Error('Substrate permittivity must be at least 1.');
    if (!(erCover >= 1)) throw new Error('Cover permittivity must be at least 1.');
    if (!Q || !Q.microstripZ0 || !Q.microstripEpsEff) {
      throw new Error('Microstrip helper module not loaded.');
    }

    const z0Open = Q.microstripZ0(widthMm, hMm, er);
    const epsEffOpen = Q.microstripEpsEff(widthMm, hMm, er);
    const alpha = 1 - Math.exp(-1.55 * coverMm / hMm);
    const epsEff = epsEffOpen + (erCover - epsEffOpen) * alpha;
    const z0 = z0Open * Math.sqrt(epsEffOpen / epsEff);
    const lambda0Mm = C0_MM_GHZ / f0GHz;
    const lambdaGMm = lambda0Mm / Math.sqrt(epsEff);

    let warning = '';
    if (Math.abs(erCover - er) / er > 0.5) {
      warning = `εr,cover = ${erCover.toFixed(2)} differs from εr = ${er.toFixed(2)} by more than 50%; ` +
        'the empirical blend is extrapolating — cross-check Z0 in a full-wave solver.';
    }

    return {
      widthMm, hMm, coverMm, er, erCover,
      z0Open, epsEffOpen, alpha, epsEff, z0,
      h2OverH: coverMm / hMm,
      lambda0Mm, lambdaGMm, quarterMm: lambdaGMm / 4,
      warning,
    };
  }

  return { embeddedMicrostrip, microstripZ0: Q && Q.microstripZ0, microstripEpsEff: Q && Q.microstripEpsEff };
});
