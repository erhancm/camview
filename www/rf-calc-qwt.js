/* CAMView — rf-calc-qwt: quarter-wave impedance transformer calculator.
 *
 * Single-section λ/4 match (Pozar, Microwave Engineering 4e, Sec. 5.4):
 * Zt = sqrt(Z1 Z2) placed a guided quarter-wavelength from the load.
 * Widths for the source, transformer and load sections and the transformer's
 * effective permittivity use the Hammerstad-Jensen (1980) microstrip model
 * with the usual zero-thickness closed forms, the same model RayRF Studio
 * publishes for its quarter-wave transformer calculator.
 *
 * Pure; no DOM or dependencies. Classic script (window.RfCalcQwt) and
 * require() in Node.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RfCalcQwt = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const C0_MM_GHZ = 299.792458; // speed of light in mm*GHz

  // Hammerstad-Jensen closed-form microstrip width for a target Z0 on
  // substrate (er, hMm); returns mm.
  function widthForZ(z0, er, hMm) {
    const A = z0 / 60 * Math.sqrt((er + 1) / 2) +
      (er - 1) / (er + 1) * (0.23 + 0.11 / er);
    const B = 377 * Math.PI / (2 * z0 * Math.sqrt(er));
    let u;
    if (A > 1.52) {
      u = 8 * Math.exp(A) / (Math.exp(2 * A) - 2);
    } else {
      if (!(B > 1)) throw new Error('Impedance is too low for a microstrip width.');
      u = 2 / Math.PI * (B - 1 - Math.log(2 * B - 1) +
        (er - 1) / (2 * er) * (Math.log(B - 1) + 0.39 - 0.61 / er));
    }
    const w = u * hMm;
    if (!(w > 0 && Number.isFinite(w))) throw new Error('Impedance is out of microstrip range.');
    return w;
  }

  // Hammerstad-Jensen microstrip effective permittivity at width wMm.
  function microstripEpsEff(wMm, hMm, er) {
    const u = wMm / hMm;
    const a = 1 + Math.log((Math.pow(u, 4) + Math.pow(u / 52, 2)) /
      (Math.pow(u, 4) + 0.432)) / 49 + Math.log(1 + Math.pow(u / 18.1, 3)) / 18.7;
    const b = 0.564 * Math.pow((er - 0.9) / (er + 3), 0.053);
    return (er + 1) / 2 + (er - 1) / 2 * Math.pow(1 + 10 / u, -a * b);
  }

  // Zero-thickness Hammerstad-Jensen microstrip impedance at width wMm
  // (Hammerstad 1975 / Pozar 3.197 forms, w/h split at 1).
  function microstripZ0(wMm, hMm, er) {
    if (!(wMm > 0)) throw new Error('Trace width must be greater than zero.');
    if (!(hMm > 0)) throw new Error('Substrate height must be greater than zero.');
    if (!(er >= 1)) throw new Error('Relative permittivity must be at least 1.');
    const u = wMm / hMm;
    const ee = microstripEpsEff(wMm, hMm, er);
    if (u <= 1) {
      return 60 / Math.sqrt(ee) * Math.log(8 / u + 0.25 * u);
    }
    return 120 * Math.PI /
      (Math.sqrt(ee) * (u + 1.393 + 0.667 * Math.log(u + 1.444)));
  }

  function quarterWave(opts) {
    const o = opts || {};
    const zSource = +o.zSource, zLoad = +o.zLoad, f0GHz = +o.f0GHz;
    const er = +o.er, hMm = +o.hMm;
    if (!(zSource > 0)) throw new Error('Source impedance must be greater than zero.');
    if (!(zLoad > 0)) throw new Error('Load impedance must be greater than zero.');
    if (!(f0GHz > 0)) throw new Error('Frequency must be greater than zero.');
    if (!(er >= 1)) throw new Error('Relative permittivity must be at least 1.');
    if (!(hMm > 0)) throw new Error('Substrate height must be greater than zero.');

    const zt = Math.sqrt(zSource * zLoad);
    const gamma0 = (zLoad - zSource) / (zLoad + zSource);
    const rl0Db = gamma0 === 0 ? Infinity : -20 * Math.log10(Math.abs(gamma0));

    const wSourceMm = widthForZ(zSource, er, hMm);
    const wTransMm = widthForZ(zt, er, hMm);
    const wLoadMm = widthForZ(zLoad, er, hMm);
    const epsEff = microstripEpsEff(wTransMm, hMm, er);

    const lambda0Mm = C0_MM_GHZ / f0GHz;
    const lambdaGMm = lambda0Mm / Math.sqrt(epsEff);
    const lengthMm = lambdaGMm / 4;

    return {
      zt, gamma0, rl0Db,
      wSourceMm, wTransMm, wLoadMm,
      epsEff, lambda0Mm, lambdaGMm, lengthMm,
      lengthMil: lengthMm / 0.0254,
    };
  }

  return { quarterWave, widthForZ, microstripEpsEff, microstripZ0 };
});
