/* CAMView — rf-calc-microstrip: microstrip design from a given trace width.
 *
 * Inverse of the quarter-wave calculator's width solve: given the trace width
 * on a substrate, compute Z0 and the effective permittivity with the same
 * Hammerstad-Jensen closed forms (RfCalcQwt.microstripZ0 / microstripEpsEff)
 * and the guided quarter-wavelength at f0. Pure; no DOM. Classic script
 * (window.RfCalcMicrostrip) and require() in Node.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./rf-calc-qwt.js'));
  else root.RfCalcMicrostrip = factory(root.RfCalcQwt);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Q) {
  'use strict';

  const C0_MM_GHZ = 299.792458; // speed of light in mm*GHz

  function fromWidth(opts) {
    const o = opts || {};
    const widthMm = +o.widthMm, f0GHz = +o.f0GHz;
    const er = +o.er, hMm = +o.hMm;
    if (!(widthMm > 0)) throw new Error('Trace width must be greater than zero.');
    if (!(f0GHz > 0)) throw new Error('Frequency must be greater than zero.');
    if (!(er >= 1)) throw new Error('Relative permittivity must be at least 1.');
    if (!(hMm > 0)) throw new Error('Substrate height must be greater than zero.');
    if (!Q || !Q.microstripZ0 || !Q.microstripEpsEff) {
      throw new Error('Microstrip helper module not loaded.');
    }

    const z0 = Q.microstripZ0(widthMm, hMm, er);
    const epsEff = Q.microstripEpsEff(widthMm, hMm, er);
    const lambda0Mm = C0_MM_GHZ / f0GHz;
    const lambdaGMm = lambda0Mm / Math.sqrt(epsEff);
    const quarterMm = lambdaGMm / 4;

    return {
      widthMm, epsEff, z0,
      uOverH: widthMm / hMm,
      lambda0Mm, lambdaGMm, quarterMm,
      quarterMil: quarterMm / 0.0254,
    };
  }

  return { fromWidth, microstripZ0: Q && Q.microstripZ0, microstripEpsEff: Q && Q.microstripEpsEff };
});
