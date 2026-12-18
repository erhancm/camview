/* CAMView — rf-calc-steps: "Analytical calculation" breakdowns for the RF
 * calculator card. Each function returns plain { name, formula, sub, out }
 * steps (label, symbolic formula, substituted numbers, result) built from the
 * same result object the calculator displays, so the breakdown always agrees
 * with the shown numbers. Pure; no DOM; window.RfCalcSteps and require().
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RfCalcSteps = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const C0 = 299.792458; // mm * GHz

  // Significant-digit format without trailing zeros or exponents.
  function num(v, sig) {
    const n = +v;
    if (!Number.isFinite(n)) return String(n);
    if (n === 0) return '0';
    const sign = n < 0 ? '-' : '';
    let s = Math.abs(n).toPrecision(sig || 5);
    if (s.indexOf('e') >= 0) {
      const p = s.split('e');
      const exp = parseInt(p[1], 10), m = p[0];
      const dot = m.indexOf('.');
      const digits = m.replace('.', '');
      const pos = (dot < 0 ? m.length : dot) + exp;
      if (pos <= 0) s = '0.' + '0'.repeat(-pos) + digits;
      else if (pos >= digits.length) s = digits + '0'.repeat(pos - digits.length);
      else s = digits.slice(0, pos) + '.' + digits.slice(pos);
    }
    if (s.indexOf('.') >= 0) s = s.replace(/0+$/, '').replace(/\.$/, '');
    return sign + s;
  }

  function st(name, formula, sub, out) {
    return { name, formula, sub: String(sub), out: String(out) };
  }

  function vswrSteps(o) {
    const s = +((o || {}).vswr);
    if (!(Number.isFinite(s) && s >= 1)) return [];
    const g = (s - 1) / (s + 1);
    const rl = g > 0 ? -20 * Math.log10(g) : Infinity;
    const ml = -10 * Math.log10(Math.max(1e-12, 1 - g * g));
    return [
      st('Γ', '(S − 1)/(S + 1)', `(${num(s)} − 1)/(${num(s)} + 1)`, num(g, 5)),
      st('Return loss', '−20·log₁₀ Γ', `−20·log₁₀(${num(g, 5)})`, rl === Infinity ? '∞ dB' : num(rl, 5) + ' dB'),
      st('Mismatch loss', '−10·log₁₀(1 − Γ²)', `−10·log₁₀(1 − ${num(g, 5)}²)`, num(ml, 5) + ' dB'),
    ];
  }

  function patchSteps(o) {
    const r = o && o.result;
    if (!r) return [];
    const f0 = +o.f0GHz, er = +o.er, h = +o.hMm;
    const l0 = r.lambda0Mm, W = r.Wmm, ee = r.epsEff, dL = r.dLmm;
    return [
      st('λ₀', 'c / f₀', `${C0} / ${num(f0)}`, num(l0) + ' mm'),
      st('W', 'c/(2f₀)·√(2/(εr+1))', `${C0}/(2·${num(f0)})·√(2/(${num(er)}+1))`, num(W) + ' mm'),
      st('εeff', '(εr+1)/2 + (εr−1)/(2√(1+12h/W))', `(${num(er)}+1)/2 + (${num(er)}−1)/(2√(1+12·${num(h)}/${num(W)}))`, num(ee)),
      st('ΔL', '0.412·h·((εeff+0.3)(W/h+0.264))/((εeff−0.258)(W/h+0.8))',
        `0.412·${num(h)}·((${num(ee)}+0.3)(${num(W)}/${num(h)}+0.264))/((${num(ee)}−0.258)(${num(W)}/${num(h)}+0.8))`, num(dL) + ' mm'),
      st('Leff', 'λ₀/(2√εeff)', `${num(l0)}/(2√${num(ee)})`, num(r.leffMm) + ' mm'),
      st('L', 'Leff − 2ΔL', `${num(r.leffMm)} − 2·${num(dL)}`, num(r.Lmm) + ' mm'),
      st('G1', '1/(120π²)·∫₀^π [sin(k₀W/2·cosθ)/cosθ]² sin³θ dθ',
        `k₀ = 2π/λ₀ = 2π/${num(l0)}; composite Simpson, n = 400`, num(r.g1, 4) + ' S'),
      st('G12', '1/(120π²)·∫₀^π [sin(k₀W/2·cosθ)/cosθ]² sin³θ·J₀(k₀L sinθ) dθ',
        'same integrand × Bessel J₀(k₀L sinθ)', num(r.g12, 4) + ' S'),
      st('Rin', '1/(2(G1+G12))', `1/(2(${num(r.g1, 4)}+${num(r.g12, 4)}))`, num(r.rinOhm) + ' Ω'),
      st('BW', '3.77·(εr−1)/εr²·(W/L)·(h/λ₀)·100',
        `3.77·(${num(er)}−1)/${num(er)}²·(${num(W)}/${num(r.Lmm)})·(${num(h)}/${num(l0)})·100`, num(r.bwPct) + ' %'),
      st('λg', 'λ₀/√εeff', `${num(l0)}/√${num(ee)}`, num(r.lambdaGmm) + ' mm'),
    ];
  }

  function ifaSteps(o) {
    const r = o && o.result;
    if (!r) return [];
    const f0 = +o.f0GHz, er = +o.er, h = +o.hSubMm, H = +o.heightMm, Wt = +o.traceWidthMm;
    return [
      st('λ₀', 'c / f₀', `${C0} / ${num(f0)}`, num(r.lambda0Mm) + ' mm'),
      st('k', 'Wt/(Wt+2H)', `${num(Wt)}/(${num(Wt)}+2·${num(H)})`, num(r.k, 5)),
      st('k1', 'sinh(πWt/4h)/sinh(π(Wt+2H)/4h)',
        `sinh(π·${num(Wt)}/(4·${num(h)}))/sinh(π·${num(Wt + 2 * H)}/(4·${num(h)}))`, num(r.k1, 5)),
      st('K(k)/K(k′)', 'complete elliptic K via AGM', `k = ${num(r.k, 5)}, k′ = √(1−k²)`, num(r.ratioK, 5)),
      st('K(k1)/K(k1′)', 'complete elliptic K via AGM', `k1 = ${num(r.k1, 5)}, k1′ = √(1−k1²)`, num(r.ratioK1, 5)),
      st('εeff', '1 + (εr−1)/2 · [K(k1)/K(k1′)]/[K(k)/K(k′)]',
        `1 + (${num(er)}−1)/2 · ${num(r.ratioK1, 5)}/${num(r.ratioK, 5)}`, num(r.epsEff)),
      st('L', 'λ₀/(4√εeff)', `${num(r.lambda0Mm)}/(4√${num(r.epsEff)})`, num(r.Lmm) + ' mm'),
      st('Feed tap', 'L/6', `${num(r.Lmm)}/6`, num(r.feedOffsetMm) + ' mm'),
      st('Radiating arm', 'L − feed', `${num(r.Lmm)} − ${num(r.feedOffsetMm)}`, num(r.radiatingMm) + ' mm'),
      st('Cutout', '(L + 2·1.5) × (Wt + 2H)', `(${num(r.Lmm)}+3.0) × (${num(Wt)}+2·${num(H)})`,
        `${num(r.cutoutLengthMm)} × ${num(r.cutoutWidthMm)} mm`),
      st('Ground', '≥ λ₀/4; recommended λ₀/2', `${num(r.lambda0Mm)}/4; ${num(r.lambda0Mm)}/2`,
        `≥ ${num(r.minGroundMm)} mm; ${num(r.recGroundMm)} mm`),
      st('H/λ₀', 'H / λ₀', `${num(H)}/${num(r.lambda0Mm)}`, num(r.heightOverLambda, 5)),
    ];
  }

  function wavelengthSteps(o) {
    const fHz = +((o || {}).fmaxHz), eps = +(o || {}).epsEff;
    if (!(fHz > 0) || !(eps >= 1)) return [];
    const l0 = 299792458 / fHz * 1000;
    const lg = l0 / Math.sqrt(eps);
    return [
      st('λ₀', 'c / f', `299792458/(${num(fHz / 1e9)}×10⁹)·1000`, num(l0) + ' mm'),
      st('λg', 'λ₀/√εeff', `${num(l0)}/√${num(eps)}`, num(lg) + ' mm'),
      st('λg/4', 'λg/4', `${num(lg)}/4`, num(lg / 4) + ' mm'),
    ];
  }

  function widthSteps(o) {
    const r = o && o.result, z = +((o || {}).targetZ);
    if (!r) return [];
    const steps = [
      st('Target', 'Z₀(w) = Ztarget', `Ztarget = ${num(z)} Ω on layer ${o.layer == null ? '?' : o.layer}`, num(r.widthMm) + ' mm'),
      st('Z₀(w)', '2D cross-section solver', `at w = ${num(r.widthMm)} mm`,
        `${num(r.z0)} Ω (error ${num(Math.abs(r.z0 - z), 3)} Ω)`),
      st('εeff(w)', 'from the same cross-section', `at w = ${num(r.widthMm)} mm`, num(r.epsEff)),
      st('Search', 'bisection on Z₀(w)', `${r.iterations} iterations, ${r.calls == null ? '–' : r.calls} solves`,
        r.converged === false ? 'not converged' : 'converged'),
    ];
    if (r.reason) steps.push(st('Note', 'target out of range', r.reason, 'best width kept'));
    return steps;
  }

  function qwtSteps(o) {
    const r = o && o.result;
    if (!r) return [];
    const z1 = +o.zSource, z2 = +o.zLoad, f0 = +o.f0GHz;
    const er = +o.er, h = +o.hMm;
    const rl = Number.isFinite(r.rl0Db) ? num(r.rl0Db) + ' dB' : '∞ dB';
    return [
      st('Zt', '√(Z1·Z2)', `√(${num(z1)}·${num(z2)})`, num(r.zt) + ' Ω'),
      st('Γ₀ (pre-match)', '(Z2 − Z1)/(Z2 + Z1)',
        `(${num(z2)} − ${num(z1)})/(${num(z2)} + ${num(z1)})`, num(Math.abs(r.gamma0))),
      st('RL₀ (pre-match)', '−20·log₁₀|Γ₀|', `−20·log₁₀(${num(Math.abs(r.gamma0))})`, rl),
      st('W1 (source)', 'Hammerstad–Jensen W(Z1) on εr, h',
        `Z1 = ${num(z1)} Ω, εr = ${num(er)}, h = ${num(h)} mm`, num(r.wSourceMm) + ' mm'),
      st('Wt (transformer)', 'Hammerstad–Jensen W(Zt) on εr, h',
        `Zt = ${num(r.zt)} Ω, εr = ${num(er)}, h = ${num(h)} mm`, num(r.wTransMm) + ' mm'),
      st('W2 (load)', 'Hammerstad–Jensen W(Z2) on εr, h',
        `Z2 = ${num(z2)} Ω, εr = ${num(er)}, h = ${num(h)} mm`, num(r.wLoadMm) + ' mm'),
      st('εeff (Zt)', '(εr+1)/2 + (εr−1)/2·(1+10h/Wt)^(−a·b)',
        `Wt = ${num(r.wTransMm)} mm, εr = ${num(er)}, h = ${num(h)} mm`, num(r.epsEff)),
      st('λ₀', 'c / f₀', `${C0} / ${num(f0)}`, num(r.lambda0Mm) + ' mm'),
      st('λg', 'λ₀/√εeff', `${num(r.lambda0Mm)}/√${num(r.epsEff)}`, num(r.lambdaGMm) + ' mm'),
      st('Section length', 'λg/4', `${num(r.lambdaGMm)}/4`, num(r.lengthMm) + ' mm'),
    ];
  }

  function msSteps(o) {
    const r = o && o.result;
    if (!r) return [];
    const f0 = +o.f0GHz, er = +o.er, h = +o.hMm, w = +o.widthMm;
    const u = w / h;
    const zFormula = u <= 1
      ? '60/√εeff·ln(8h/w + w/4h)'
      : '120π / (√εeff·[w/h + 1.393 + 0.667·ln(w/h + 1.444)])';
    const zSub = u <= 1
      ? `u = ${num(u, 4)} ≤ 1: 60/√${num(r.epsEff)}·ln(8/${num(u, 4)} + ${num(u, 4)}/4)`
      : `u = ${num(u, 4)} ≥ 1: 120π/(√${num(r.epsEff)}·(${num(u, 4)} + 1.393 + 0.667·ln(${num(u, 4)} + 1.444)))`;
    return [
      st('Width ratio', 'u = w / h', `${num(w)} / ${num(h)}`, num(r.uOverH, 4)),
      st('εeff', '(εr+1)/2 + (εr−1)/2·(1+10/u)^(−a·b)',
        `u = ${num(r.uOverH, 4)}, εr = ${num(er)}, h = ${num(h)} mm`, num(r.epsEff)),
      st('Z₀', zFormula, zSub, num(r.z0) + ' Ω'),
      st('λ₀', 'c / f₀', `${C0} / ${num(f0)}`, num(r.lambda0Mm) + ' mm'),
      st('λg', 'λ₀/√εeff', `${num(r.lambda0Mm)}/√${num(r.epsEff)}`, num(r.lambdaGMm) + ' mm'),
      st('λg/4', 'λg/4', `${num(r.lambdaGMm)}/4`, num(r.quarterMm) + ' mm'),
    ];
  }

  function embeddedSteps(o) {
    const r = o && o.result;
    if (!r) return [];
    const f0 = +o.f0GHz, er = +o.er, erCover = +o.erCover, h = +o.hMm, h2 = +o.coverMm;
    const cov = erCover == null || erCover === '' ? er : +erCover;
    return [
      st('Open baseline εeff', 'Hammerstad–Jensen(W, h, εr)', `W = ${num(o.widthMm)}, h = ${num(h)}, εr = ${num(er)}`, num(r.epsEffOpen)),
      st('Open baseline Z₀', 'Hammerstad–Jensen(W, h, εr)', `W = ${num(o.widthMm)}, h = ${num(h)}, εr = ${num(er)}`, num(r.z0Open) + ' Ω'),
      st('Cover factor α', '1 − e^(−1.55·h₂/h)', `1 − e^(−1.55·${num(h2)}/${num(h)})`, num(r.alpha, 5)),
      st('εeff (covered)', 'εeff,open + (εr,cover − εeff,open)·α',
        `${num(r.epsEffOpen)} + (${num(cov)} − ${num(r.epsEffOpen)})·${num(r.alpha, 5)}`, num(r.epsEff)),
      st('Z₀ (covered)', 'Z₀,open·√(εeff,open/εeff)',
        `${num(r.z0Open)}·√(${num(r.epsEffOpen)}/${num(r.epsEff)})`, num(r.z0) + ' Ω'),
      st('λ₀', 'c / f₀', `${C0} / ${num(f0)}`, num(r.lambda0Mm) + ' mm'),
      st('λg', 'λ₀/√εeff', `${num(r.lambda0Mm)}/√${num(r.epsEff)}`, num(r.lambdaGMm) + ' mm'),
    ];
  }

  return { vswrSteps, patchSteps, ifaSteps, wavelengthSteps, widthSteps, qwtSteps, msSteps, embeddedSteps, num };
});
