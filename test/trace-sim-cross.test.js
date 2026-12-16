'use strict';
const test = require('node:test');
const assert = require('node:assert');
const T = require('../www/trace-sim-cross.js');
const SU = require('../www/board3d-stackup.js');

// Hammerstad-Jensen (1980) microstrip with the thickness correction, used as
// an independent reference for the 2D solve.
function hammerstad(w, h, t, er) {
  const u = w / h, th = t / h;
  const coth = x => { const e2 = Math.exp(2 * x); return (e2 + 1) / (e2 - 1); };
  // Hammerstad & Jensen (1980) thickness correction uses coth^2, not cosh^2;
  // the corrected width differs for the air and dielectric sides.
  const du1 = th / Math.PI * Math.log(1 + 4 * Math.E / (th * coth(Math.sqrt(6.517 * u)) ** 2));
  const dur = 0.5 * du1 * (1 + 1 / Math.cosh(Math.sqrt(er - 1)));
  const ur = u + dur;
  const a = 1 + Math.log((ur ** 4 + (ur / 52) ** 2) / (ur ** 4 + 0.432)) / 49 + Math.log(1 + (ur / 18.1) ** 3) / 18.7;
  const b = 0.564 * ((er - 0.9) / (er + 3)) ** 0.053;
  const ee = (er + 1) / 2 + (er - 1) / 2 * (1 + 10 / ur) ** (-a * b);
  const f = x => 6 + (2 * Math.PI - 6) * Math.exp(-((30.666 / x) ** 0.7528));
  return 60 * Math.log(f(ur) / ur + Math.sqrt(1 + (2 / ur) ** 2)) / Math.sqrt(ee);
}

test('the 2D solve follows the microstrip formula within 2 %', () => {
  for (const [w, h, t, er] of [[0.313, 0.18034, 0.035, 4.4], [0.2, 0.2, 0.035, 4.3]]) {
    const z = T.microstrip({ w, h, t, er });
    const ref = hammerstad(w, h, t, er);
    assert.ok(Math.abs(z.Z0 - ref) / ref < 0.02, `${w}/${h}: ${z.Z0.toFixed(2)} vs ${ref.toFixed(2)}`);
    assert.ok(z.epsEff > 1 && z.epsEff < er, 'eps_eff inside the dielectrics');
    assert.ok(z.delayPsMm > 4 && z.delayPsMm < 9, 'delay ps/mm');
  }
});

test('the fab check points reproduce within 6 %', () => {
  for (const fab of Object.keys(SU.FABS)) {
    for (const s of SU.presets(fab)) {
      if (!s.check) continue;
      for (const c of s.check.single) {
        const z = T.microstrip({
          w: c.width,
          h: s.check.height ?? s.layers[1].t,
          t: s.layers[0].t,
          er: s.layers[1].er,
          mask: s.check.mask && s.mask ? { t: s.mask.t, er: s.mask.er } : undefined,
        });
        assert.ok(Math.abs(z.Z0 - c.z) / c.z < 0.06, `${s.id} ${c.z} ohm: got ${z.Z0.toFixed(1)}`);
      }
    }
  }
});

// Exact zero-thickness stripline (Schwarz–Christoffel): k = tanh(pi w / 2b),
// Z0 = (30 pi / sqrt(er)) K(k') / K(k) with b the plane-to-plane spacing.
function ellipK(k) {
  let a = 1, b = Math.sqrt(1 - k * k);
  for (let i = 0; i < 30; i++) { const an = (a + b) / 2; b = Math.sqrt(a * b); a = an; }
  return Math.PI / (2 * a);
}
function striplineRef(w, b, er) {
  const k = Math.tanh(Math.PI * w / (2 * b));
  return 30 * Math.PI / Math.sqrt(er) * ellipK(Math.sqrt(1 - k * k)) / ellipK(k);
}

test('the stripline solve matches conformal mapping and moves with er', () => {
  const w = 0.2, t = 0.001, h = 0.2175, b = h + t + h, er = 4.4;
  const z = T.stripline({ w, t, hBelow: h, hAbove: h, erBelow: er, erAbove: er });
  const ref = striplineRef(w, b, er);
  assert.ok(Math.abs(z.Z0 - ref) / ref < 0.04, `stripline: ${z.Z0.toFixed(2)} vs ${ref.toFixed(2)}`);
  assert.ok(Math.abs(z.epsEff - er) / er < 0.005, 'stripline eps_eff is the dielectric er');
  const z2 = T.stripline({ w, t, hBelow: h, hAbove: h, erBelow: 4.0, erAbove: 4.0 });
  assert.ok(Math.abs(z2.Z0 / z.Z0 - Math.sqrt(er / 4.0)) < 0.01, 'Z0 scales as 1/sqrt(er)');
  // asymmetric dielectric: eps_eff lands between the two halves
  const za = T.stripline({ w, t, hBelow: h, hAbove: h, erBelow: 4.0, erAbove: 4.6 });
  assert.ok(za.epsEff > 4.0 && za.epsEff < 4.6, 'asymmetric eps ' + za.epsEff);
});

// ---------------------------------------------------------------------------
// Grounded coplanar waveguide (CPWG)
// ---------------------------------------------------------------------------

// Wadell CPWG closed form (Transmission Line Design Handbook, p.79):
//   k = w/(w+2g),  k1 = tanh(pi w/4h) / tanh(pi (w+2g)/4h)
//   R  = K(k')K(k1) / (K(k)K(k1'))
//   eps_eff = (1 + er R) / (1 + R)
//   Z0 = 60 pi / sqrt(eps_eff) / (K(k)/K(k') + K(k1)/K(k1'))
// The optional copper-thickness correction widens the trace and narrows the
// slot by about t/2 each side.  That is exact as t -> 0 but it is a planar
// re-geometry: it widens metal in air and dielectric alike, so it cannot move
// eps_eff, while real sidewalls add air capacitance (the 2*eps0*t/gap estimate
// gets both the sign and the order of magnitude right).  Item 061 measured the
// solve against this form: 0.6 % in Z0 and 0.9 % in eps_eff at t/gap = 0.005,
// growing to 3.4 % / 7.5 % at t/gap = 0.175.  So the closed form is the oracle
// only in the thin limit; the sweep test below pins the field solve instead.
function cpwgRef(w, gap, h, er, t = 0) {
  const we = w + t / 2, ge = Math.max(gap - t / 2, 1e-6);
  const b = we + 2 * ge, k = we / b, kp = Math.sqrt(1 - k * k);
  const k1 = Math.tanh(Math.PI * we / (4 * h)) / Math.tanh(Math.PI * b / (4 * h));
  const k1p = Math.sqrt(1 - k1 * k1);
  const R = ellipK(kp) / ellipK(k) * ellipK(k1) / ellipK(k1p);
  const ee = (1 + er * R) / (1 + R);
  const z = 60 * Math.PI / Math.sqrt(ee) / (ellipK(k) / ellipK(kp) + ellipK(k1) / ellipK(k1p));
  return { Z0: z, epsEff: ee };
}

test('CPWG matches the Wadell closed form in the thin limit', () => {
  const thin = T.cpwg({ w: 0.3, gap: 0.2, h: 0.2, er: 4.4, t: 0.001 });
  const refThin = cpwgRef(0.3, 0.2, 0.2, 4.4, 0.001);
  assert.strictEqual(thin.type, 'cpwg');
  // t/gap = 0.005: the t/2 rule is still valid here.
  assert.ok(Math.abs(thin.Z0 - refThin.Z0) / refThin.Z0 < 0.01,
    `thin CPWG ${thin.Z0.toFixed(2)} vs ${refThin.Z0.toFixed(2)}`);
  assert.ok(Math.abs(thin.epsEff - refThin.epsEff) / refThin.epsEff < 0.015);
  assert.ok(thin.delayPsMm > 4 && thin.delayPsMm < 9);
});

// Grid-converged field solves for w = 0.3, gap = 0.2, h = 0.2, er = 4.4 at
// quality 1 (quality 2 moves Z0 by <= 0.3 %).  Side by side with the Wadell
// t/2 form the bias grows with t/gap:
//   t (mm)   solve Z0   Wadell Z0   dZ0     solve eps   Wadell eps   deps
//   0.001    55.65      55.33       +0.6 %  3.101       3.129        -0.9 %
//   0.0175   53.15      54.29       -2.1 %  2.983       3.128        -4.6 %
//   0.035    51.38      53.20       -3.4 %  2.892       3.126        -7.5 %
//   0.07     48.53      51.09       -5.0 %  2.744       3.122        -12.1 %
// The solve is the authority above t/gap ~ 0.01: its microstrip thickness
// handling reproduces Hammerstad-Jensen (which does model the sidewalls)
// within 2 %, and the eps_eff drop tracks the added air capacitance.
const CPWG_SWEEP = [
  { t: 0.001, Z0: 55.65, epsEff: 3.101 },
  { t: 0.0175, Z0: 53.15, epsEff: 2.983 },
  { t: 0.035, Z0: 51.38, epsEff: 2.892 },
  { t: 0.07, Z0: 48.53, epsEff: 2.744 },
];

test('CPWG thickness sweep follows the field solve, not the t/2 rule', () => {
  let prevZ = Infinity, prevEps = Infinity;
  for (const c of CPWG_SWEEP) {
    const z = T.cpwg({ w: 0.3, gap: 0.2, h: 0.2, er: 4.4, t: c.t });
    assert.ok(Math.abs(z.Z0 - c.Z0) / c.Z0 < 0.007,
      `CPWG t=${c.t} ${z.Z0.toFixed(2)} vs converged ${c.Z0}`);
    assert.ok(Math.abs(z.epsEff - c.epsEff) / c.epsEff < 0.007,
      `CPWG t=${c.t} eps ${z.epsEff.toFixed(3)} vs converged ${c.epsEff}`);
    assert.ok(z.Z0 < prevZ, 'Z0 falls as the copper thickens');
    assert.ok(z.epsEff < prevEps, 'eps_eff falls as the copper thickens');
    prevZ = z.Z0; prevEps = z.epsEff;
  }
  // The documented limit: at t/gap = 0.175 the t/2 rule is 3.4 % high in Z0
  // and 7.5 % high in eps_eff, and 5.0 % / 12.1 % at t/gap = 0.35.
  for (const [t, dZ, dE] of [[0.035, 0.03, 0.06], [0.07, 0.045, 0.10]]) {
    const z = T.cpwg({ w: 0.3, gap: 0.2, h: 0.2, er: 4.4, t });
    const r = cpwgRef(0.3, 0.2, 0.2, 4.4, t);
    assert.ok((r.Z0 - z.Z0) / r.Z0 > dZ, `Wadell Z0 bias at t=${t} should exceed ${dZ * 100} %`);
    assert.ok((r.epsEff - z.epsEff) / r.epsEff > dE, `Wadell eps bias at t=${t} should exceed ${dE * 100} %`);
  }
  // Added air capacitance (C_air = C/eps_eff) is 1.2-1.5x 2*eps0*t/gap: the
  // sidewalls really do add air-side capacitance.  eps0 in pF/m, C in pF/m.
  const C0 = 299792458, EPS0 = 8.8541878128e-12;
  const cOf = z => Math.sqrt(z.epsEff) / (C0 * z.Z0);
  let base = null;
  for (const t of [0.001, 0.0175, 0.035, 0.07]) {
    const z = T.cpwg({ w: 0.3, gap: 0.2, h: 0.2, er: 4.4, t });
    const cair = cOf(z) / z.epsEff;
    if (base === null) { base = cair; continue; }
    const ratio = (cair - base) / (2 * EPS0 * t / 0.2);
    assert.ok(ratio > 1.0 && ratio < 1.7, `sidewall air C ratio ${ratio.toFixed(2)} at t=${t}`);
  }
});

test('CPWG solder mask lowers Z0 and raises eps_eff', () => {
  const fab = T.cpwg({ w: 0.3, gap: 0.2, h: 0.2, er: 4.4, t: 0.035 });
  const masked = T.cpwg({ w: 0.3, gap: 0.2, h: 0.2, er: 4.4, t: 0.035, mask: { t: 0.0152, er: 3.8 } });
  assert.ok(masked.Z0 < fab.Z0, 'solder mask slightly lowers CPWG Z0');
  assert.ok(masked.epsEff > fab.epsEff, 'mask raises eps_eff above air');
});

test('CPWG solve uses the graded grid and converges with quality', () => {
  const g = T.cpwgGrid({ w: 0.3, gap: 0.2, h: 0.2, t: 0.035, er: 4.4 });
  assert.ok(g.copper.length > 0 && g.groundCopper.length > 0);
  assert.ok(g.Nx > 40 && g.Ny > 20);
  const a = T.cpwg({ w: 0.3, gap: 0.2, h: 0.2, er: 4.4, t: 0.035, quality: 1 });
  const b = T.cpwg({ w: 0.3, gap: 0.2, h: 0.2, er: 4.4, t: 0.035, quality: 2 });
  assert.ok(Math.abs(a.Z0 - b.Z0) / a.Z0 < 0.02, 'quality refinement moves Z0 < 2 %');
});
