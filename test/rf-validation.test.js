'use strict';
// RF math validation: the 2D quasi-static solve and the S-parameter cascade
// checked against closed-form references (Hammerstad-Jensen microstrip,
// Schwarz-Christoffel stripline) and analytic transmission-line identities.
// The measured deviations at the default mesh quality are documented in
// docs/reports/item-052.html and STATE.md.
const test = require('node:test');
const assert = require('node:assert');
const T = require('../www/trace-sim-cross.js');
const L = require('../www/trace-sim-line.js');

// Hammerstad-Jensen (1980) microstrip with the thickness correction.
function hammerstad(w, h, t, er) {
  const u = w / h, th = t / h;
  const coth = x => { const e2 = Math.exp(2 * x); return (e2 + 1) / (e2 - 1); };
  // Hammerstad & Jensen (1980): the thickness correction uses coth^2, and
  // the air-side / dielectric-side corrected widths differ.
  const du1 = th / Math.PI * Math.log(1 + 4 * Math.E / (th * coth(Math.sqrt(6.517 * u)) ** 2));
  const dur = 0.5 * du1 * (1 + 1 / Math.cosh(Math.sqrt(er - 1)));
  const ur = u + dur;
  const a = 1 + Math.log((ur ** 4 + (ur / 52) ** 2) / (ur ** 4 + 0.432)) / 49
    + Math.log(1 + (ur / 18.1) ** 3) / 18.7;
  const b = 0.564 * ((er - 0.9) / (er + 3)) ** 0.053;
  const ee = (er + 1) / 2 + (er - 1) / 2 * (1 + 10 / ur) ** (-a * b);
  const f = x => 6 + (2 * Math.PI - 6) * Math.exp(-((30.666 / x) ** 0.7528));
  const z = 60 * Math.log(f(ur) / ur + Math.sqrt(1 + (2 / ur) ** 2)) / Math.sqrt(ee);
  return { Z0: z, ee };
}

// Stripline zero-thickness Schwarz-Christoffel reference.
function ellipK(k) {
  let a = 1, b = Math.sqrt(1 - k * k);
  for (let i = 0; i < 30; i++) { const an = (a + b) / 2; b = Math.sqrt(a * b); a = an; }
  return Math.PI / (2 * a);
}
function striplineRef(w, b, er) {
  const k = Math.tanh(Math.PI * w / (2 * b));
  return 30 * Math.PI / Math.sqrt(er) * ellipK(Math.sqrt(1 - k * k)) / ellipK(k);
}

test('microstrip solve follows Hammerstad-Jensen across the width range', () => {
  // w/h from 0.25 (narrow, 100+ ohm) to 2.5 (wide), air and FR-4
  const cases = [[0.05, 0.2, 0.001, 1], [0.05, 0.2, 0.001, 4.4],
    [0.2, 0.2, 0.001, 4.4], [0.5, 0.2, 0.001, 4.4]];
  for (const [w, h, t, er] of cases) {
    const z = T.microstrip({ w, h, t, er });
    const r = hammerstad(w, h, t, er);
    const tag = `w/h=${(w / h).toFixed(2)} er=${er}`;
    assert.ok(Math.abs(z.Z0 - r.Z0) / r.Z0 < 0.02, `${tag}: Z0 ${z.Z0.toFixed(2)} vs ${r.Z0.toFixed(2)}`);
    // thin copper only: the thickness correction to eps_eff is not in the reference
    assert.ok(Math.abs(z.epsEff - r.ee) / r.ee < 0.025, `${tag}: eps ${z.epsEff.toFixed(3)} vs ${r.ee.toFixed(3)}`);
    // delay is bound to eps_eff: ps/mm = 3.3356 * sqrt(eps_eff)
    assert.ok(Math.abs(z.delayPsMm - 3.33564 * Math.sqrt(z.epsEff)) < 0.01, 'delay tracks eps_eff');
  }
});

test('stripline solve matches Schwarz-Christoffel from narrow to wide strips', () => {
  const t = 0.001, er = 4.4, b = 0.435, h = (b - t) / 2;
  for (const w of [0.1, 0.2, 0.4, 0.87]) {
    const z = T.stripline({ w, t, hBelow: h, hAbove: h, erBelow: er, erAbove: er });
    const ref = striplineRef(w, b, er);
    assert.ok(Math.abs(z.Z0 - ref) / ref < 0.02, `w/b=${(w / b).toFixed(2)}: ${z.Z0.toFixed(2)} vs ${ref.toFixed(2)}`);
    assert.ok(Math.abs(z.epsEff - er) / er < 0.005, 'homogeneous dielectric: eps_eff = er');
  }
});

const cross = T.microstrip({ w: 0.296, h: 0.18034, t: 0.035, er: 4.4, mask: { t: 0.0152, er: 3.8 } });
const seg = n => ({ lengthMm: n, widthMm: 0.296, tMm: 0.035, cross, er: 4.4, tand: 0.02, f0: 1e9 });

test('S-parameters obey the analytic loss, match and reciprocity identities', () => {
  const r = L.solveAt([seg(100)], 1e9, { portZ: 50 });
  const ilDb = -L.db(r.s21[0], r.s21[1]);
  // insertion loss = (alpha_c + alpha_d) * length
  assert.ok(Math.abs(ilDb - (r.lossCuDb + r.lossDiDb)) < 0.02, `IL ${ilDb.toFixed(3)} vs loss sum`);
  assert.ok(ilDb > 0.3 && ilDb < 4, 'plausible FR-4 loss at 1 GHz');
  // a line terminated in its own Z0 reflects nothing
  const m = L.solveAt([seg(100)], 1e9, { portZ: r.z0 });
  assert.ok(Math.hypot(m.s11[0], m.s11[1]) < 0.01, 'matched reflection');
  // passive and reciprocal across the sweep
  const freqs = []; for (let i = 0; i < 24; i++) freqs.push(1e6 * Math.pow(1e5, i / 23));
  const sw = L.sweep([seg(50)], freqs, { portZ: 50 });
  for (let i = 0; i < freqs.length; i++) {
    const p = (sw.s11r[i] ** 2 + sw.s11i[i] ** 2) + (sw.s21r[i] ** 2 + sw.s21i[i] ** 2);
    assert.ok(p <= 1 + 1e-6, `passive at ${freqs[i].toExponential(1)} Hz`);
    assert.ok(Math.abs(Math.hypot(sw.s21r[i], sw.s21i[i]) - Math.hypot(sw.s12r[i], sw.s12i[i])) < 1e-9, 'reciprocal');
  }
});

test('TDR reads back the line impedance and the group delay matches the dielectric', () => {
  const r = L.solveAt([seg(100)], 1e9, { portZ: 50 });
  const t = L.tdr([seg(100)], { portZ: 50, epsEff: cross.epsEff, fmax: 1e9, points: 64, nfft: 256 });
  const plateau = t.z.slice(4, Math.floor(t.z.length / 4));
  const med = plateau.slice().sort((a, b) => a - b)[Math.floor(plateau.length / 2)];
  assert.ok(Math.abs(med - r.z0) / r.z0 < 0.05, `TDR plateau ${med.toFixed(1)} vs Z0 ${r.z0.toFixed(1)}`);
  const f = []; for (let i = 0; i < 40; i++) f.push(1e8 * Math.pow(20, i / 39));
  const sw = L.sweep([seg(100)], f, { portZ: 50 });
  const i1 = f.findIndex(x => x >= 1e9);
  const gd = sw.gdPs[i1], expect = 100 * cross.delayPsMm;
  assert.ok(Math.abs(gd - expect) / expect < 0.08, `group delay ${gd.toFixed(1)} vs ${expect.toFixed(1)} ps`);
});
