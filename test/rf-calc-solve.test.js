'use strict';
// Constraint solver: bracket-and-bisect W or h to hit a target Z0 on the
// microstrip model. Verified against the model, the width-for-Z0 formula,
// round trips, bracket/iteration bookkeeping and index/studio wiring.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const S = require('../www/rf-calc-solve.js');
const M = require('../www/rf-calc-microstrip.js');
const Q = require('../www/rf-calc-qwt.js');
const H = require('../www/rf-calc-history.js');
const www = path.join(__dirname, '..', 'www');
const read = f => fs.readFileSync(path.join(www, f), 'utf8');

function near(actual, expected, tol, label) {
  assert.ok(Math.abs(actual - expected) <= tol, `${label}: expected ${expected} ± ${tol}, got ${actual}`);
}

test('solves trace width for target Z0 and reports bracket, iterations and metrics', () => {
  const r = S.solveTarget({ variable: 'w', targetZ0: 50, er: 4.4, hMm: 1.6, widthMm: 1, f0GHz: 2.45 });
  assert.equal(r.variable, 'w');
  assert.ok(r.converged, 'converged');
  assert.ok(r.iterations >= 1 && r.iterations <= S.MAX_ITER, 'iterations in range');
  near(r.z0, 50, S.TOL_OHM, 'target hit');
  near(r.errorOhm, r.z0 - 50, 1e-12, 'error field');
  assert.ok(r.value > r.bracket[0] && r.value < r.bracket[1], 'value inside start bracket');
  assert.ok(r.value >= r.finalBracket[0] && r.value <= r.finalBracket[1], 'value inside final bracket');
  const m = M.fromWidth({ widthMm: r.value, hMm: 1.6, er: 4.4, f0GHz: 2.45 });
  near(r.epsEff, m.epsEff, 1e-12, 'epsEff matches model');
  near(r.z0, m.z0, 1e-12, 'z0 matches model');
  near(r.lambdaGMm, m.lambdaGMm, 1e-12, 'lambdaG matches model');
  near(r.quarterMm, m.quarterMm, 1e-12, 'quarter matches model');
  assert.ok(r.samples.length >= 3, 'samples recorded');
});

test('solved widths agree with the closed-form width-for-Z0 across 25–150 Ω', () => {
  for (const z of [25, 50, 75, 100, 150]) {
    const r = S.solveTarget({ variable: 'w', targetZ0: z, er: 4.4, hMm: 1.6, widthMm: 1, f0GHz: 2.45 });
    near(r.z0, z, S.TOL_OHM, `Z0 ${z}`);
    const wq = Q.widthForZ(z, 4.4, 1.6);
    const rel = Math.abs(r.value - wq) / wq;
    assert.ok(rel < 0.02, `width for ${z} Ω within 2% of closed form (got ${rel * 100}%)`);
  }
});

test('solves substrate height and round-trips with width solving', () => {
  const rw = S.solveTarget({ variable: 'w', targetZ0: 50, er: 4.4, hMm: 1.6, widthMm: 1, f0GHz: 2.45 });
  const rh = S.solveTarget({ variable: 'h', targetZ0: 50, er: 4.4, hMm: 1.6, widthMm: rw.value, f0GHz: 2.45 });
  assert.equal(rh.variable, 'h');
  assert.ok(rh.converged);
  near(rh.z0, 50, S.TOL_OHM, 'h target hit');
  near(rh.value, 1.6, 5e-3, 'height round trip');
  near(rh.widthMm, rw.value, 1e-12, 'width held fixed');
  const fixed = S.solveTarget({ variable: 'w', targetZ0: 75, er: 4.4, hMm: 1.6, widthMm: 1, f0GHz: 2.45 });
  assert.ok(fixed.value < rw.value, '75 Ω trace is narrower than the 50 Ω trace');
  assert.ok(rh.iterations >= 1 && rh.iterations <= S.MAX_ITER);
});

test('expands the bracket for extreme targets', () => {
  for (const z of [10, 200]) {
    const r = S.solveTarget({ variable: 'w', targetZ0: z, er: 4.4, hMm: 1.6, widthMm: 1, f0GHz: 2.45 });
    assert.ok(r.converged, `converged for ${z} Ω`);
    near(r.z0, z, S.TOL_OHM, `hit ${z} Ω`);
    assert.ok(r.value >= r.finalBracket[0] && r.value <= r.finalBracket[1]);
  }
  const small = S.solveTarget({ variable: 'h', targetZ0: 20, er: 4.4, hMm: 1.6, widthMm: 1, f0GHz: 2.45 });
  assert.ok(small.converged);
  near(small.z0, 20, S.TOL_OHM, 'low target h');
});

test('rejects bad inputs and variable names', () => {
  const base = { variable: 'w', targetZ0: 50, er: 4.4, hMm: 1.6, widthMm: 1, f0GHz: 2.45 };
  for (const [patch, re] of [
    [{ variable: 'λ' }, /w \(width\) or h/],
    [{ targetZ0: 0 }, /Target impedance/],
    [{ targetZ0: NaN }, /Target impedance/],
    [{ er: 0.5 }, /Relative permittivity/],
    [{ hMm: 0 }, /Substrate height/],
    [{ widthMm: -1 }, /Trace width/],
    [{ f0GHz: 0 }, /Frequency/],
    [{ tolOhm: 0 }, /Tolerance/],
    [{ maxIter: 0 }, /Iteration limit/],
  ]) {
    assert.throws(() => S.solveTarget({ ...base, ...patch }), re);
  }
});

test('variable aliases normalize', () => {
  assert.equal(S.normalizeVar('W'), 'w');
  assert.equal(S.normalizeVar('width'), 'w');
  assert.equal(S.normalizeVar('Height'), 'h');
  assert.equal(S.normalizeVar('foo'), '');
  assert.equal(S.normalizeVar(null), '');
  const r = S.solveTarget({ variable: 'width', targetZ0: 50, er: 4.4, hMm: 1.6, widthMm: 1, f0GHz: 2.45 });
  assert.equal(r.variable, 'w');
});

test('history and index/studio wire the solver', () => {
  assert.match(H.KINDS.solve, /solver/i);
  assert.match(H.KINDS.varsweep, /sweep/i);
  const html = read('index.html');
  const varsweep = html.indexOf('<script src="rf-calc-varsweep.js');
  const solve = html.indexOf('<script src="rf-calc-solve.js');
  const steps = html.indexOf('<script src="rf-calc-steps.js');
  assert.ok(varsweep > 0 && solve > varsweep && steps > solve, 'solve loads after varsweep and before steps');
  const studio = read('app-sim-studio.js');
  for (const id of ['stCalcSolve', 'stCalcSolveZ', 'stCalcSolveVar', 'stCalcSolveOut']) {
    assert.ok(studio.includes(`id="${id}"`), `control ${id} present`);
  }
  assert.match(studio, /function stCalcSolve\(\)/);
  assert.match(studio, /solve: \(\) => stCalcSolve\(\)/);
  assert.match(studio, /RfCalcSolve\.solveTarget/);
  assert.match(studio, /\$\('stCalcSolve'\)\.addEventListener\('click', stCalcSolve\)/);
});
