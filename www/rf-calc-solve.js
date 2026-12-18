/* CAMView — rf-calc-solve: bracket-and-bisect a microstrip parameter to hit a target Z0.
 *
 * Given a target impedance, solve for trace width W (with substrate h fixed)
 * or substrate height h (with W fixed) using the same Hammerstad-Jensen model
 * as RfCalcMicrostrip. Returns the initial/final bracket, iteration count and
 * final Z0/epsEff/wavelength values. Pure; no DOM. Classic script and require().
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./rf-calc-microstrip.js'));
  else root.RfCalcSolve = factory(root.RfCalcMicrostrip);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (M) {
  'use strict';

  const VARS = {
    w: { label: 'W (mm)', title: 'trace width', scale: 'h' },
    h: { label: 'h (mm)', title: 'substrate height', scale: 'w' },
  };
  const ALIASES = {
    width: 'w', trace: 'w', w_mm: 'w',
    height: 'h', substrate: 'h', h_mm: 'h',
  };
  const MAX_ITER = 60;
  const TOL_OHM = 0.001;

  function normalizeVar(raw) {
    const s = String(raw == null ? '' : raw).trim().toLowerCase().replace(/\s+/g, '');
    const n = ALIASES[s] || s;
    return Object.prototype.hasOwnProperty.call(VARS, n) ? n : '';
  }

  function z0At(variable, value, er, hMm, widthMm) {
    if (variable === 'w') return M.microstripZ0(value, hMm, er);
    return M.microstripZ0(widthMm, value, er);
  }

  // Bracket a root of f(v) = Z0(v) - target. Z0 falls with width and rises
  // with substrate height, so each variable gets a known start bracket that
  // expands geometrically until the target is enclosed.
  function bracket(variable, targetZ0, er, hMm, widthMm) {
    const scale = variable === 'w' ? hMm : widthMm;
    let lo = scale * 0.01, hi = scale * 100;
    const f = v => z0At(variable, v, er, hMm, widthMm) - targetZ0;
    let flo = f(lo), fhi = f(hi);
    for (let k = 0; k < 40; k++) {
      const expanded = variable === 'w' ? (flo > 0 && fhi < 0) : (flo < 0 && fhi > 0);
      if (expanded) return { lo, hi, flo, fhi };
      if (variable === 'w') {
        if (!(flo > 0)) { lo /= 2; flo = f(lo); }
        if (!(fhi < 0)) { hi *= 2; fhi = f(hi); }
      } else {
        if (!(flo < 0)) { lo /= 2; flo = f(lo); }
        if (!(fhi > 0)) { hi *= 2; fhi = f(hi); }
      }
      if (!(lo > 0) || !Number.isFinite(hi) || hi > scale * 1e8) break;
    }
    throw new Error('Target impedance ' + targetZ0 + ' Ω is out of microstrip range.');
  }

  function solveTarget(opts) {
    const o = opts || {};
    const variable = normalizeVar(o.variable == null ? 'w' : o.variable);
    if (!variable) throw new Error('Solve variable must be w (width) or h (substrate height).');
    if (!M || !M.microstripZ0 || !M.fromWidth) throw new Error('Microstrip helper module not loaded.');

    const targetZ0 = +o.targetZ0;
    const er = +o.er, hMm = +o.hMm, widthMm = +o.widthMm, f0GHz = +o.f0GHz;
    if (!(targetZ0 > 0) || !Number.isFinite(targetZ0)) throw new Error('Target impedance must be greater than zero.');
    if (!(er >= 1)) throw new Error('Relative permittivity must be at least 1.');
    if (!(hMm > 0)) throw new Error('Substrate height must be greater than zero.');
    if (!(widthMm > 0)) throw new Error('Trace width must be greater than zero.');
    if (!(f0GHz > 0)) throw new Error('Frequency must be greater than zero.');

    const br = bracket(variable, targetZ0, er, hMm, widthMm);
    const startBracket = [br.lo, br.hi];
    const tol = o.tolOhm == null ? TOL_OHM : +o.tolOhm;
    const maxIter = o.maxIter == null ? MAX_ITER : Math.round(+o.maxIter);
    if (!(tol > 0)) throw new Error('Tolerance must be greater than zero.');
    if (!(maxIter >= 1 && maxIter <= 200)) throw new Error('Iteration limit must be between 1 and 200.');

    let lo = br.lo, hi = br.hi, flo = br.flo, fhi = br.fhi;
    let iterations = 0, mid = lo, fmid = flo, converged = Math.abs(fmid) <= tol;
    const samples = [{ value: lo, z0: flo + targetZ0 }, { value: hi, z0: fhi + targetZ0 }];
    while (!converged && iterations < maxIter) {
      mid = (lo + hi) / 2;
      fmid = z0At(variable, mid, er, hMm, widthMm) - targetZ0;
      iterations++;
      samples.push({ value: mid, z0: fmid + targetZ0 });
      const rootLeft = variable === 'w' ? fmid > 0 : fmid < 0;
      if (rootLeft) { lo = mid; flo = fmid; } else { hi = mid; fhi = fmid; }
      if (Math.abs(fmid) <= tol || Math.abs(hi - lo) <= 1e-12 * Math.max(1, hi)) { converged = true; break; }
    }

    const widthOut = variable === 'w' ? mid : widthMm;
    const hOut = variable === 'w' ? hMm : mid;
    const res = M.fromWidth({ widthMm: widthOut, hMm: hOut, er, f0GHz });
    const solved = variable === 'w' ? { widthMm: mid } : { hMm: mid };
    return {
      variable,
      label: VARS[variable].label,
      targetZ0,
      value: mid,
      widthMm: widthOut,
      hMm: hOut,
      er, f0GHz,
      z0: res.z0,
      epsEff: res.epsEff,
      lambda0Mm: res.lambda0Mm,
      lambdaGMm: res.lambdaGMm,
      quarterMm: res.quarterMm,
      bracket: startBracket,
      finalBracket: [lo, hi],
      iterations,
      converged,
      errorOhm: res.z0 - targetZ0,
      tolOhm: tol,
      samples,
      ...solved,
    };
  }

  return { VARS, normalizeVar, solveTarget, MAX_ITER, TOL_OHM };
});
