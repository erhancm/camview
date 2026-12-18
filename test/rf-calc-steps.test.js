'use strict';
// RF calculator "Analytical calculation" steps: substituted numbers must agree
// with the displayed result values and stay finite and readable.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const S = require('../www/rf-calc-steps.js');
const P = require('../www/rf-calc-patch.js');
const I = require('../www/rf-calc-ifa.js');
const Q = require('../www/rf-calc-qwt.js');
const M = require('../www/rf-calc-microstrip.js');
const E = require('../www/rf-calc-embedded.js');

const byName = (steps, name) => steps.find(s => s.name === name);

function clean(steps) {
  assert.ok(Array.isArray(steps) && steps.length > 0, 'steps returned');
  for (const s of steps) {
    for (const k of ['name', 'formula', 'sub', 'out']) {
      assert.equal(typeof s[k], 'string', `${s.name}.${k} is a string`);
      assert.ok(s[k].length > 0, `${s.name}.${k} is non-empty`);
    }
    assert.doesNotMatch(s.sub + ' ' + s.out, /NaN|undefined|Infinity|∞(?! dB)/, `${s.name} readable: ${s.sub} ${s.out}`);
  }
}

test('num formats significant digits without exponents or trailing zeros', () => {
  assert.equal(S.num(0.2), '0.2');
  assert.equal(S.num(0.00059580498, 4), '0.0005958');
  assert.equal(S.num(1e-9), '0.000000001');
  assert.equal(S.num(1234.5, 3), '1230');
  assert.equal(S.num(-0.00012345, 3), '-0.000123');
  assert.equal(S.num(122.3642685), '122.36');
});

test('VSWR steps substitute S into Γ, return loss and mismatch loss', () => {
  const st = S.vswrSteps({ vswr: 1.5 });
  clean(st);
  assert.equal(byName(st, 'Γ').out, '0.2');
  assert.equal(byName(st, 'Return loss').out, '13.979 dB');
  assert.equal(byName(st, 'Mismatch loss').out, '0.17729 dB');
  assert.match(byName(st, 'Γ').sub, /\(1\.5 − 1\)\/\(1\.5 \+ 1\)/);
  assert.equal(S.vswrSteps({ vswr: 1 }).length, 3);
  assert.equal(byName(S.vswrSteps({ vswr: 1 }), 'Return loss').out, '∞ dB');
  assert.deepEqual(S.vswrSteps({ vswr: 0.5 }), [], 'below 1 gives no steps');
});

test('patch steps match every patchAntenna result value', () => {
  const input = { f0GHz: 2.45, er: 3.66, hMm: 1.524 };
  const r = P.patchAntenna(input);
  const st = S.patchSteps({ ...input, result: r });
  clean(st);
  assert.equal(byName(st, 'λ₀').out, S.num(r.lambda0Mm) + ' mm');
  assert.equal(byName(st, 'W').out, S.num(r.Wmm) + ' mm');
  assert.equal(byName(st, 'εeff').out, S.num(r.epsEff));
  assert.equal(byName(st, 'ΔL').out, S.num(r.dLmm) + ' mm');
  assert.equal(byName(st, 'Leff').out, S.num(r.leffMm) + ' mm');
  assert.equal(byName(st, 'L').out, S.num(r.Lmm) + ' mm');
  assert.equal(byName(st, 'Rin').out, S.num(r.rinOhm) + ' Ω');
  assert.equal(byName(st, 'BW').out, S.num(r.bwPct) + ' %');
  assert.equal(byName(st, 'λg').out, S.num(r.lambdaGmm) + ' mm');
  const g1 = byName(st, 'G1'), g12 = byName(st, 'G12');
  assert.match(g1.formula, /∫₀\^π/);
  assert.match(g12.formula, /J₀\(k₀L sinθ\)/);
  assert.equal(byName(st, 'Rin').sub, `1/(2(${S.num(r.g1, 4)}+${S.num(r.g12, 4)}))`);
  assert.ok(byName(st, 'W').sub.includes('3.66'), 'er substituted into W');
  assert.ok(byName(st, 'εeff').sub.includes(S.num(r.Wmm)), 'W substituted into εeff');
  assert.ok(byName(st, 'ΔL').sub.includes(S.num(r.epsEff)), 'εeff substituted into ΔL');
  assert.deepEqual(S.patchSteps({ ...input }), [], 'missing result gives no steps');
});

test('IFA steps expose the CPW geometry, modulus ratios and arm dimensions', () => {
  const input = { f0GHz: 2.45, er: 4.4, hSubMm: 1.6, heightMm: 3, traceWidthMm: 1 };
  const r = I.ifaAntenna(input);
  const st = S.ifaSteps({ ...input, result: r });
  clean(st);
  assert.equal(byName(st, 'λ₀').out, S.num(r.lambda0Mm) + ' mm');
  assert.equal(byName(st, 'k').out, S.num(r.k));
  assert.equal(byName(st, 'k1').out, S.num(r.k1));
  assert.equal(byName(st, 'K(k)/K(k′)').out, S.num(r.ratioK));
  assert.equal(byName(st, 'K(k1)/K(k1′)').out, S.num(r.ratioK1));
  assert.equal(byName(st, 'εeff').out, S.num(r.epsEff));
  assert.equal(byName(st, 'L').out, S.num(r.Lmm) + ' mm');
  assert.equal(byName(st, 'Feed tap').out, S.num(r.feedOffsetMm) + ' mm');
  assert.equal(byName(st, 'Radiating arm').out, S.num(r.radiatingMm) + ' mm');
  assert.equal(byName(st, 'Cutout').out, `${S.num(r.cutoutLengthMm)} × ${S.num(r.cutoutWidthMm)} mm`);
  assert.equal(byName(st, 'H/λ₀').out, S.num(r.heightOverLambda));
  assert.ok(byName(st, 'εeff').sub.includes(S.num(r.ratioK1) + '/' + S.num(r.ratioK)), 'ratios substituted into εeff');
  const parts = I.cpwParts(4.4, 1.6, 1, 3);
  assert.equal(parts.epsEff, I.cpwEffectivePermittivity(4.4, 1.6, 1, 3), 'cpwParts and cpwEffectivePermittivity agree');
  assert.ok(Math.abs(parts.ratioK1 / parts.ratioK - (r.epsEff - 1) * 2 / (4.4 - 1)) < 1e-12, 'εeff built from the exposed ratios');
});

test('guided-wavelength and width-solve steps match the displayed values', () => {
  const fHz = 2.45e9, eps = 3.4321255;
  const st = S.wavelengthSteps({ fmaxHz: fHz, epsEff: eps });
  clean(st);
  const l0 = 299792458 / fHz * 1000, lg = l0 / Math.sqrt(eps);
  assert.equal(byName(st, 'λ₀').out, S.num(l0) + ' mm');
  assert.equal(byName(st, 'λg').out, S.num(lg) + ' mm');
  assert.equal(byName(st, 'λg/4').out, S.num(lg / 4) + ' mm');
  assert.deepEqual(S.wavelengthSteps({ fmaxHz: 0, epsEff: eps }), []);

  const ok = S.widthSteps({ targetZ: 50, layer: 1, result: { widthMm: 0.2932, z0: 50.01, epsEff: 3.4, iterations: 5, calls: 9, converged: true, tol: 0.1 } });
  clean(ok);
  assert.equal(byName(ok, 'Target').out, '0.2932 mm');
  assert.match(byName(ok, 'Z₀(w)').out, /^50\.01 Ω \(error 0\.01 Ω\)$/);
  assert.equal(byName(ok, 'Search').out, 'converged');
  const bad = S.widthSteps({ targetZ: 50, layer: 2, result: { widthMm: 0.1, z0: 20, epsEff: 3.4, iterations: 0, calls: 4, converged: false, reason: 'targetZ too high for this stackup' } });
  clean(bad);
  assert.equal(byName(bad, 'Search').out, 'not converged');
  assert.equal(byName(bad, 'Note').sub, 'targetZ too high for this stackup');
});

test('quarter-wave transformer steps match the displayed result and reference', () => {
  const input = { zSource: 50, zLoad: 200, f0GHz: 2.45, er: 3.66, hMm: 0.508 };
  const r = Q.quarterWave(input);
  const st = S.qwtSteps({ ...input, result: r });
  clean(st);
  assert.equal(byName(st, 'Zt').out, '100 Ω');
  assert.equal(byName(st, 'Γ₀ (pre-match)').out, '0.6');
  assert.equal(byName(st, 'RL₀ (pre-match)').out, S.num(r.rl0Db) + ' dB');
  assert.equal(byName(st, 'W1 (source)').out, S.num(r.wSourceMm) + ' mm');
  assert.equal(byName(st, 'Wt (transformer)').out, S.num(r.wTransMm) + ' mm');
  assert.equal(byName(st, 'W2 (load)').out, S.num(r.wLoadMm) + ' mm');
  assert.equal(byName(st, 'εeff (Zt)').out, S.num(r.epsEff));
  assert.equal(byName(st, 'λg').out, S.num(r.lambdaGMm) + ' mm');
  assert.equal(byName(st, 'Section length').out, S.num(r.lengthMm) + ' mm');
  assert.ok(byName(st, 'W1 (source)').sub.includes('3.66'), 'er substituted into widths');
  const matched = Q.quarterWave({ ...input, zLoad: 50 });
  const sm = S.qwtSteps({ ...input, zLoad: 50, result: matched });
  clean(sm);
  assert.equal(byName(sm, 'RL₀ (pre-match)').out, '∞ dB');
  assert.deepEqual(S.qwtSteps({ ...input }), [], 'missing result gives no steps');
});

test('microstrip-from-width steps match the displayed result', () => {
  const input = { widthMm: 1.112, f0GHz: 2.45, er: 3.66, hMm: 0.508 };
  const r = M.fromWidth(input);
  const st = S.msSteps({ ...input, result: r });
  clean(st);
  assert.equal(byName(st, 'Width ratio').out, S.num(r.uOverH, 4));
  assert.equal(byName(st, 'εeff').out, S.num(r.epsEff));
  assert.equal(byName(st, 'Z₀').out, S.num(r.z0) + ' Ω');
  assert.equal(byName(st, 'λ₀').out, S.num(r.lambda0Mm) + ' mm');
  assert.equal(byName(st, 'λg').out, S.num(r.lambdaGMm) + ' mm');
  assert.equal(byName(st, 'λg/4').out, S.num(r.quarterMm) + ' mm');
  assert.ok(byName(st, 'Z₀').formula.includes('120π'), 'u > 1 branch uses the wide formula');
  const narrow = M.fromWidth({ ...input, widthMm: 0.2 });
  const sn = S.msSteps({ ...input, widthMm: 0.2, result: narrow });
  clean(sn);
  assert.ok(byName(sn, 'Z₀').formula.includes('ln(8h/w'), 'u <= 1 branch uses the log formula');
  assert.deepEqual(S.msSteps({ ...input }), [], 'missing result gives no steps');
});

test('embedded microstrip steps reproduce the RayRF reference', () => {
  const input = { widthMm: 0.5, hMm: 0.4, coverMm: 0.2, er: 4.4, erCover: 3.4, f0GHz: 2.4 };
  const r = E.embeddedMicrostrip(input);
  const st = S.embeddedSteps({ ...input, result: r });
  clean(st);
  assert.equal(byName(st, 'Open baseline εeff').out, S.num(r.epsEffOpen));
  assert.equal(byName(st, 'Open baseline Z₀').out, S.num(r.z0Open) + ' Ω');
  assert.equal(byName(st, 'Cover factor α').out, S.num(r.alpha, 5));
  assert.equal(byName(st, 'εeff (covered)').out, S.num(r.epsEff));
  assert.equal(byName(st, 'Z₀ (covered)').out, S.num(r.z0) + ' Ω');
  assert.equal(byName(st, 'λg').out, S.num(r.lambdaGMm) + ' mm');
  assert.deepEqual(S.embeddedSteps({ ...input }), [], 'missing result gives no steps');
});

test('index.html loads the steps module before the studio and the studio renders details', () => {
  const www = path.join(__dirname, '..', 'www');
  const html = fs.readFileSync(path.join(www, 'index.html'), 'utf8');
  const studio = fs.readFileSync(path.join(www, 'app-sim-studio.js'), 'utf8');
  const iff = html.indexOf('<script src="rf-calc-ifa.js');
  const qwt = html.indexOf('<script src="rf-calc-qwt.js');
  const ms = html.indexOf('<script src="rf-calc-microstrip.js');
  const emb = html.indexOf('<script src="rf-calc-embedded.js');
  const steps = html.indexOf('<script src="rf-calc-steps.js');
  const st = html.indexOf('<script src="app-sim-studio.js');
  assert.ok(iff > 0 && qwt > iff && ms > qwt && emb > ms && steps > emb && st > steps, 'rf-calc-microstrip.js loads after qwt, embedded after microstrip, and rf-calc-steps.js before app-sim-studio.js');
  assert.ok(studio.includes("d.className = 'st-steps'"), 'details class present');
  for (const k of ['vswrSteps', 'widthSteps', 'wavelengthSteps', 'patchSteps', 'ifaSteps', 'qwtSteps', 'msSteps', 'embeddedSteps']) {
    assert.match(studio, new RegExp(`stCalcSteps\\('${k}'`), `${k} wired in the studio`);
  }
});
