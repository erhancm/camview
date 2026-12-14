'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const W = require('../www/trace-sim-waveguide.js');

const C_MM_NS = 299.792458;        // mm/ns == GHz*mm
const C0 = 299792458;
const ETA0 = 376.730313668;

const near = (a, b, tol, msg) => {
  assert.ok(Math.abs(a - b) <= tol, `${msg || 'value'} ${a} vs ${b} (tol ${tol})`);
};
const maxAbs = arr => {
  let m = 0;
  for (let i = 0; i < arr.length; i++) {
    const v = Math.abs(arr[i]);
    if (v > m) m = v;
  }
  return m;
};
const allFinite = arr => {
  for (let i = 0; i < arr.length; i++) if (!Number.isFinite(arr[i])) return false;
  return true;
};

function stubCanvas(w = 800, h = 600, minimal = false) {
  let calls = 0;
  const cv = { width: w, height: h, clientWidth: w, clientHeight: h };
  if (minimal) {
    cv.getContext = () => ({});
    return { canvas: cv, calls: () => calls };
  }
  const ctx = new Proxy({ canvas: cv }, {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (prop === 'measureText') return () => ({ width: 12 });
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient') {
        return () => ({ addColorStop() {} });
      }
      if (prop === 'getImageData') {
        return (x, y, a, b) => ({ data: new Uint8ClampedArray(Math.max(1, a * b * 4)) });
      }
      return function () { calls++; };
    },
    set(target, prop, value) { target[prop] = value; return true; }
  });
  cv.getContext = () => ctx;
  return { canvas: cv, calls: () => calls };
}

// ---------------------------------------------------------------- rectangular
test('rectangular: WR90 TE10 cutoff, dispersion and wave impedance', () => {
  const a = 22.86, b = 10.16;
  const modes = W.rectModes(a, b, { f: 10 });
  const te10 = W.findMode(modes, 'TE10');
  assert.ok(te10, 'TE10 must be present');
  assert.equal(modes[0].label, 'TE10', 'TE10 is the dominant low-frequency mode');
  assert.strictEqual(modes.dominant, te10);

  near(te10.fcGHz, 6.55714, 0.001, 'WR90 TE10 cutoff');
  near(te10.fcHz, te10.fcGHz * 1e9, 1, 'fc in Hz');
  near(te10.lambdaG_mm, 39.70712, 0.02, 'lambdaG at 10 GHz');

  const q = Math.sqrt(1 - Math.pow(te10.fcGHz / 10, 2));
  near(te10.lambdaG_mm, (C_MM_NS / 10) / q, 1e-9, 'lambdaG formula');
  near(te10.Zwave, ETA0 / q, 1e-6, 'TE wave impedance');
  near(te10.vpOverC, 1 / q, 1e-12, 'phase velocity / c');
  near(te10.vgOverC, q, 1e-12, 'group velocity / c');
  near(te10.neff, q, 1e-12, 'effective index');
  near(te10.vp * te10.vg, C0 * C0, 1e-3, 'vp * vg = c^2');
  assert.equal(te10.evanescent, false);
  assert.equal(te10.type, 'TE');
  assert.equal(te10.m, 1);
  assert.equal(te10.n, 0);
});

test('rectangular: WR28 TE10 cutoff near 21.08 GHz', () => {
  const a = 7.112, b = 3.556;
  const te10 = W.findMode(W.rectModes(a, b, { f: 30 }), 'TE10');
  near(te10.fcGHz, 21.07652, 0.005, 'WR28 TE10 cutoff');
  assert.ok(te10.fcGHz > 21 && te10.fcGHz < 21.15);
  const q = Math.sqrt(1 - Math.pow(te10.fcGHz / 30, 2));
  near(te10.lambdaG_mm, (C_MM_NS / 30) / q, 1e-9, 'WR28 lambdaG at 30 GHz');
  near(te10.Zwave, ETA0 / q, 1e-6, 'WR28 TE impedance');
  assert.ok(te10.vg < C0 && te10.vg > 0);
});

test('rectangular: TE20 is exactly twice TE10, modes sorted, TM11 degeneracy', () => {
  const a = 22.86, b = 10.16;
  const modes = W.rectModes(a, b, { f: 20 });
  const te10 = W.findMode(modes, 'TE10');
  const te20 = W.findMode(modes, 'TE20');
  const te01 = W.findMode(modes, 'TE01');
  const te11 = W.findMode(modes, 'TE11');
  const tm11 = W.findMode(modes, 'TM11');
  near(te20.fcGHz, 2 * te10.fcGHz, 1e-12, 'TE20 cutoff');
  near(te01.fcGHz, C_MM_NS / (2 * b), 1e-12, 'TE01 cutoff');
  // In a rectangular guide TE_mn and TM_mn share the same cutoff (TM needs m,n >= 1).
  near(tm11.fcGHz, te11.fcGHz, 1e-12, 'TE11/TM11 degenerate cutoff');
  assert.equal(W.findMode(modes, 'TM01'), null, 'TM01 does not exist in a rectangular guide');
  for (let i = 1; i < modes.length; i++) {
    assert.ok(modes[i].fcGHz >= modes[i - 1].fcGHz - 1e-12, 'sorted by cutoff');
  }
});

test('rectangular: field grid is finite, bounded, symmetric and phase-aware', () => {
  const a = 22.86, b = 10.16;
  const modes = W.rectModes(a, b, { f: 12 });
  const te10 = W.findMode(modes, 'TE10');
  const nx = 41, ny = 21;
  const f0 = W.rectModeField(te10, a, b, nx, ny, 0);
  assert.equal(f0.Ex.length, nx * ny);
  for (const k of ['Ex', 'Ey', 'Ez', 'Hx', 'Hy', 'Hz', 'mag']) {
    assert.ok(allFinite(f0[k]), `${k} finite`);
    assert.ok(maxAbs(f0[k]) <= 1 + 1e-9, `${k} normalized <= 1`);
  }
  near(Math.max(...f0.mag), 1, 1e-9, 'mag peak = 1');

  // TE10: Ey ~ sin(pi x/a), independent of y; Ex=Ez=Hy=0; Hz is in quadrature.
  near(maxAbs(f0.Ex), 0, 1e-9, 'TE10 Ex = 0');
  near(maxAbs(f0.Ez), 0, 1e-9, 'TE10 Ez = 0');
  near(maxAbs(f0.Hy), 0, 1e-9, 'TE10 Hy = 0');
  near(maxAbs(f0.Hz), 0, 1e-9, 'TE10 Hz = 0 at phase 0');
  assert.ok(maxAbs(f0.Ey) > 0.1);
  for (let iy = 0; iy < ny; iy++) {
    for (let ix = 0; ix < nx; ix++) {
      const i = iy * nx + ix;
      const j = iy * nx + (nx - 1 - ix);
      near(f0.Ey[i], f0.Ey[j], 1e-9, 'Ey x-symmetry');
      near(f0.mag[i], f0.mag[j], 1e-9, 'mag x-symmetry');
      near(f0.Ey[i], f0.Ey[0 * nx + ix], 1e-9, 'TE10 Ey independent of y');
    }
  }
  near(f0.Ey[10 * nx + 20], 1 / Math.SQRT2, 1e-9, 'TE10 centre Ey');
  assert.ok(f0.Ey[10 * nx + 20] > f0.Ey[10 * nx + 5], 'Ey peaks at x = a/2');

  // Rotating the phase by 90 degrees moves the energy into Hz, not the pattern magnitude.
  const f90 = W.rectModeField(te10, a, b, nx, ny, Math.PI / 2);
  near(maxAbs(f90.Ey), 0, 1e-9, 'Ey vanishes at 90 degrees');
  assert.ok(maxAbs(f90.Hz) > 0.1, 'Hz present at 90 degrees');
  for (let i = 0; i < f0.mag.length; i++) near(f90.mag[i], f0.mag[i], 1e-12, 'envelope phase-independent');

  // TM11 has a longitudinal Ez component that appears 90 degrees out of phase.
  const tm11 = W.findMode(modes, 'TM11');
  const ft = W.rectModeField(tm11, a, b, 21, 21, Math.PI / 2);
  assert.ok(maxAbs(ft.Ez) > 0.1, 'TM11 Ez at 90 degrees');
  near(Math.max(...ft.mag), 1, 1e-9, 'TM11 mag peak');
  const ft0 = W.rectModeField(tm11, a, b, 21, 21, 0);
  near(maxAbs(ft0.Ez), 0, 1e-9, 'TM11 Ez at phase 0');
});

// ------------------------------------------------------------------- circular
test('circular: TE11/TM01/TE21/TE01 cutoffs from Bessel zeros', () => {
  const R = 10;
  const modes = W.circModes(R, { f: 20 });
  const te11 = W.findMode(modes, 'TE11');
  const tm01 = W.findMode(modes, 'TM01');
  const te21 = W.findMode(modes, 'TE21');
  const te01 = W.findMode(modes, 'TE01');
  const tm11 = W.findMode(modes, 'TM11');
  assert.equal(modes[0].label, 'TE11');
  assert.strictEqual(modes.dominant, te11);

  const expect = p => C_MM_NS * p / (2 * Math.PI * R);
  near(te11.fcGHz, expect(1.84118), 1e-9, 'TE11 fc');
  near(tm01.fcGHz, expect(2.40483), 1e-9, 'TM01 fc');
  near(te21.fcGHz, expect(3.05424), 1e-9, 'TE21 fc');
  near(te01.fcGHz, expect(3.83171), 1e-9, 'TE01 fc');
  near(tm11.fcGHz, expect(3.83171), 1e-9, 'TM11 fc');

  near(te11.fcGHz, 8.7849, 0.005, 'TE11 fc ~ 8.785 GHz at R=10');
  // TM11 cutoff is above TE11 (the circular-guide ordering differs from TE01/TM11 degeneracy).
  assert.ok(tm11.fcGHz > te11.fcGHz);
  assert.ok(tm01.fcGHz > te11.fcGHz);
  for (let i = 1; i < modes.length; i++) {
    assert.ok(modes[i].fcGHz >= modes[i - 1].fcGHz - 1e-12, 'circular modes sorted');
  }

  // Circular TE and TM wave impedances at 20 GHz.
  const qTE = Math.sqrt(1 - Math.pow(te11.fcGHz / 20, 2));
  near(te11.Zwave, ETA0 / qTE, 1e-6, 'TE11 Z_TE');
  const qTM = Math.sqrt(1 - Math.pow(tm01.fcGHz / 20, 2));
  near(tm01.Zwave, ETA0 * qTM, 1e-6, 'TM01 Z_TM');
});

// ------------------------------------------------------------------------ SIW
test('SIW: equivalent width shifts cutoff and dielectric dispersion', () => {
  const a = 22.86, b = 10.16, er = 3.55;
  const d = 0.5, pitch = 1.0;
  const siw = W.substrateWaveguide(a, b, er, { f: 10, viaDia: d, viaPitch: pitch });
  const expectedAeff = a - d * d / (0.95 * pitch);
  near(siw.aEff, expectedAeff, 1e-12, 'SIW effective width');
  assert.ok(siw.aEff < a);
  const expectedFc = (C_MM_NS / 2 / expectedAeff) / Math.sqrt(er);
  near(siw.fcGHz, expectedFc, 1e-12, 'SIW TE10 cutoff');
  near(siw.fcGHz, 3.5207, 0.002, 'SIW fc for er=3.55');
  assert.equal(siw.mode.label, 'TE10');
  assert.equal(siw.mode.kind, 'siw');

  // Dielectric alone lowers cutoff vs. air; narrower effective width raises it.
  const airRect = W.rectModes(a, b, { f: 10 })[0].fcGHz;
  assert.ok(siw.fcGHz < airRect, 'substrate lowers the cutoff');
  const siwNoWidth = W.substrateWaveguide(a, b, er, { viaDia: 0, f: 10 });
  assert.ok(siw.fcGHz > siwNoWidth.fcGHz, 'via-fence width reduction raises cutoff vs. plain dielectric guide');

  const q = Math.sqrt(1 - Math.pow(siw.fcGHz / 10, 2));
  const sq = Math.sqrt(er);
  near(siw.lambdaG_mm, (C_MM_NS / (10 * sq)) / q, 1e-9, 'SIW lambdaG');
  near(siw.Zwave, (ETA0 / sq) / q, 1e-6, 'SIW TE impedance');
  near(siw.neff, sq * q, 1e-12, 'SIW neff');

  // Explicit effective width override.
  const override = W.substrateWaveguide(a, b, er, { effectiveWidth: 20, f: 10 });
  near(override.aEff, 20, 1e-12);
  near(override.fcGHz, (C_MM_NS / 2 / 20) / Math.sqrt(er), 1e-12);

  // er = 1 with a narrower equivalent width: cutoff moves up, not down.
  const airSiw = W.substrateWaveguide(a, b, 1, { f: 10 });
  assert.ok(airSiw.fcGHz > airRect);
});

// --------------------------------------------------------------------- curves
test('waveguideCurve: cutoff, lambdaG, Zwave and neff versus frequency', () => {
  const a = 22.86, b = 10.16;
  const curve = W.waveguideCurve({ kind: 'rect', a, b, freqs: [5, 8, 10, 12] });
  near(curve.fcGHz, 6.55714, 0.001, 'curve fc');
  assert.equal(curve.mode, 'TE10');
  assert.deepEqual(curve.freqs, [5, 8, 10, 12]);
  assert.equal(curve.lambdaG.length, 4);
  assert.equal(curve.lambdaG[0], Infinity, 'below cutoff -> infinite guided wavelength');
  assert.equal(curve.neff[0], 0, 'below cutoff -> neff 0');
  assert.equal(curve.belowCutoff[0], true);
  assert.equal(curve.belowCutoff[1], false);

  const q = Math.sqrt(1 - Math.pow(curve.fcGHz / 10, 2));
  near(curve.lambdaG[2], (C_MM_NS / 10) / q, 1e-9, 'curve lambdaG');
  near(curve.Zwave[2], ETA0 / q, 1e-6, 'curve Zwave');
  near(curve.neff[2], q, 1e-12, 'curve neff');
  near(curve.lambdaG_mm[2], curve.lambdaG[2], 1e-12, 'lambdaG alias');
  assert.ok(curve.lambdaG[1] > curve.lambdaG[2] && curve.lambdaG[2] > curve.lambdaG[3]);
  assert.ok(curve.neff[1] < curve.neff[2] && curve.neff[2] < curve.neff[3]);

  // Circular TE11 curve.
  const fc11 = C_MM_NS * 1.84118 / (2 * Math.PI * 10);
  const cc = W.waveguideCurve({ kind: 'circ', radius: 10, mode: 'TE11', freqs: [10, 20] });
  near(cc.fcGHz, fc11, 1e-12);
  const qc = Math.sqrt(1 - Math.pow(fc11 / 10, 2));
  near(cc.lambdaG[0], (C_MM_NS / 10) / qc, 1e-9);
  near(cc.Zwave[0], ETA0 / qc, 1e-6);
  near(cc.neff[0], qc, 1e-12);
  assert.equal(cc.mode, 'TE11');

  // SIW curve uses the same equivalent width and er dispersion.
  const sc = W.waveguideCurve({
    kind: 'siw', a, b, er: 3.55, viaDia: 0.5, viaPitch: 1, freqs: [4, 10]
  });
  const aEff = a - 0.25 / 0.95;
  const fcs = (C_MM_NS / 2 / aEff) / Math.sqrt(3.55);
  near(sc.fcGHz, fcs, 1e-12);
  near(sc.aEff, aEff, 1e-12);
  const qs = Math.sqrt(1 - Math.pow(fcs / 10, 2));
  near(sc.lambdaG[1], (C_MM_NS / (10 * Math.sqrt(3.55))) / qs, 1e-9);
  near(sc.neff[1], Math.sqrt(3.55) * qs, 1e-12);

  // Default sweep when freqs are omitted.
  const auto = W.waveguideCurve({ a, b });
  assert.equal(auto.freqs.length, 51);
  assert.ok(auto.freqs[0] > 0 && auto.freqs[0] < auto.fcGHz);
  assert.ok(auto.freqs[auto.freqs.length - 1] > auto.fcGHz);
});

// --------------------------------------------------------------- standing wave
test('standing wave: VSWR, reflection coefficient, maxima/minima positions', () => {
  const L = 400, f = 1;
  const sw = W.standingWave({ vswr: 3, z0: 50, freqs: [f], lengthMm: L });
  near(sw.gammaMag, 0.5, 1e-12, '|Gamma| from VSWR');
  near(sw.gamma.re, 0.5, 1e-12);
  near(sw.gamma.im, 0, 1e-12);
  near(sw.vswr, 3, 1e-12);
  near(sw.returnLossDb, -20 * Math.log10(0.5), 1e-9);
  assert.equal(sw.samples.length, 1);
  const ss = sw.samples[0];
  assert.equal(ss.voltage.length, 256);
  assert.equal(ss.voltage[0], 1, 'voltage envelope at the load');
  near(ss.current[0], 1 / 3, 1e-12, 'current envelope at the load');
  near(ss.vEnv[0], 1.5, 1e-12);
  near(ss.iEnv[0], 0.5, 1e-12);

  const half = C_MM_NS / 2;       // lambda/2 at 1 GHz, mm
  const quarter = C_MM_NS / 4;
  assert.equal(sw.positions.vMaxMm.length, 3);
  for (const [i, exp] of [[0, 0], [1, half], [2, 2 * half]]) {
    near(sw.positions.vMaxMm[i], exp, 1e-9, 'voltage maximum');
  }
  for (const [i, exp] of [[0, quarter], [1, quarter + half], [2, quarter + 2 * half]]) {
    near(sw.positions.vMinMm[i], exp, 1e-9, 'voltage minimum');
  }
  assert.deepEqual(sw.positions.iMaxMm, sw.positions.vMinMm, 'current maximum = voltage minimum');
  assert.deepEqual(sw.positions.iMinMm, sw.positions.vMaxMm, 'current minimum = voltage maximum');
  for (let i = 1; i < sw.positions.vMaxMm.length; i++) {
    near(sw.positions.vMaxMm[i] - sw.positions.vMaxMm[i - 1], half, 1e-9, 'maxima spacing lambda/2');
  }
  assert.ok(sw.positions.vMaxMm[sw.positions.vMaxMm.length - 1] <= L);
  assert.ok(sw.positions.vMinMm[sw.positions.vMinMm.length - 1] <= L);
  assert.ok(allFinite(ss.voltage) && allFinite(ss.current));
});

test('standing wave: short, open and reactive loads', () => {
  const L = 400, f = 1;
  const quarter = C_MM_NS / 4;
  const half = C_MM_NS / 2;

  const sh = W.standingWave({ zl: 0, z0: 50, freqs: [f], lengthMm: L });
  near(sh.gammaMag, 1, 1e-12);
  assert.equal(sh.gamma.re, -1);
  assert.equal(sh.gamma.im, 0);
  assert.equal(sh.vswr, Infinity);
  assert.strictEqual(sh.returnLossDb, 0, 'short circuit has 0 dB return loss');
  near(sh.positions.vMinMm[0], 0, 1e-9, 'short: voltage node at the load');
  near(sh.positions.vMaxMm[0], quarter, 1e-9, 'short: voltage antinode at lambda/4');

  const j50 = W.standingWave({ zl: [0, 50], z0: 50, freqs: [f], lengthMm: L });
  near(j50.gamma.re, 0, 1e-12);
  near(j50.gamma.im, 1, 1e-12);
  near(j50.gammaAngleDeg, 90, 1e-9);
  near(j50.gammaMag, 1, 1e-12);
  near(j50.positions.vMaxMm[0], C_MM_NS / 8, 1e-9, 'j50 load: first max at lambda/8');
  near(j50.positions.vMaxMm[1] - j50.positions.vMaxMm[0], half, 1e-9);

  const ref = W.reflectionCoefficient(150, 50);
  near(ref.mag, 0.5, 1e-12);
  near(ref.vswr, 3, 1e-12);
  near(ref.angleDeg, 0, 1e-12);
  const open = W.standingWave({ zl: 1e9, z0: 50, freqs: [f], lengthMm: L });
  near(open.gammaMag, 1, 1e-6, 'open load |Gamma| ~ 1');
});

// --------------------------------------------------------------------- drawing
test('drawing: stub canvas renders waveguide, mode field and wave profile', () => {
  const st = stubCanvas(800, 600);
  const a = 22.86, b = 10.16;
  const modes = W.rectModes(a, b, { f: 10 });
  const te10 = W.findMode(modes, 'TE10');
  const field = W.rectModeField(te10, a, b, 41, 21, 0);
  const sw = W.standingWave({ vswr: 3, z0: 50, freqs: [1], lengthMm: 400 });

  assert.doesNotThrow(() => {
    for (const phase of [0, 0.7, 2.4, -1.3]) {
      W.drawWaveguide3D(st.canvas, { a, b, lengthMm: 60, fGHz: 10, mode: 'TE10', phase });
    }
  });
  assert.ok(st.calls() > 100, '3D drawing issued canvas calls');

  let before = st.calls();
  assert.doesNotThrow(() => {
    W.drawModeField(st.canvas, field, { component: 'Ey' });
    W.drawModeField(st.canvas, field, {});
    W.drawModeField(st.canvas, te10, { nx: 31, ny: 17 });
  });
  assert.ok(st.calls() > before, 'mode field drawing issued canvas calls');

  before = st.calls();
  assert.doesNotThrow(() => {
    W.drawWaveProfile(st.canvas, sw, { phase: 0.4 });
    W.drawWaveProfile(st.canvas, { vswr: 3, z0: 50, freqs: [1, 2], lengthMm: 300 }, { phase: 1.2 });
    W.drawWaveProfile(st.canvas, sw.samples[0], { showCurrent: true });
    W.drawWaveProfile(st.canvas, { zl: 0, z0: 50, freqs: [2], lengthMm: 200 }, {});
  });
  assert.ok(st.calls() > before, 'wave profile drawing issued canvas calls');

  // A method-less 2D context and a small canvas must also be safe.
  const mini = stubCanvas(320, 200, true);
  assert.doesNotThrow(() => {
    W.drawWaveguide3D(mini.canvas, { a, b, lengthMm: 40, fGHz: 10, phase: 0.5 });
    W.drawModeField(mini.canvas, field, {});
    W.drawWaveProfile(mini.canvas, sw, { phase: 0.2 });
  });

  // Animation helper: draws immediately without rAF and returns stop().
  before = st.calls();
  const stop = W.animateWaveguide(st.canvas, { a, b, lengthMm: 60, fGHz: 10, phase: 0.1 });
  assert.equal(typeof stop, 'function');
  assert.equal(typeof stop.stop, 'function');
  stop();
  stop.stop();
  assert.ok(st.calls() > before, 'animateWaveguide drew a frame');

  assert.doesNotThrow(() => {
    const prof = W.animateWaveguide(st.canvas, {
      view: 'profile', vswr: 3, z0: 50, freqs: [1], lengthMm: 400
    });
    prof();
  });
});

test('module exposes the documented API', () => {
  for (const name of [
    'rectModes', 'rectModeField', 'circModes', 'substrateWaveguide', 'waveguideCurve',
    'standingWave', 'drawWaveguide3D', 'drawWaveProfile', 'drawModeField', 'animateWaveguide'
  ]) {
    assert.equal(typeof W[name], 'function', name);
  }
});
