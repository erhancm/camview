'use strict';
// SimVizCharts: RF canvas-2D chart library. Math helpers + a recording 2D
// context stub to verify every chart renders finite geometry and emits text.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const Charts = require(path.join(__dirname, '..', 'www', 'sim-viz-charts.js'));

// ------------------------------------------------------------ recording stub
function makeCtx() {
  const calls = [];
  const texts = [];
  const state = { lineDash: [] };
  const record = (name, args) => { calls.push({ name, args: Array.from(args), dash: state.lineDash.slice() }); };
  const ctx = {
    calls, texts,
    fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, globalAlpha: 1,
    font: '10px sans-serif', textAlign: 'left', textBaseline: 'alphabetic',
    lineCap: 'butt', lineJoin: 'miter', shadowColor: 'transparent', shadowBlur: 0,
  };
  const methods = [
    'clearRect', 'fillRect', 'strokeRect', 'beginPath', 'closePath', 'moveTo', 'lineTo',
    'arc', 'ellipse', 'rect', 'bezierCurveTo', 'quadraticCurveTo', 'fill', 'stroke',
    'save', 'restore', 'clip', 'setTransform', 'scale', 'rotate', 'translate',
  ];
  for (const m of methods) ctx[m] = function () { record(m, arguments); };
  ctx.setLineDash = function (arr) { state.lineDash = Array.isArray(arr) ? arr.slice() : []; record('setLineDash', arguments); };
  ctx.fillText = function (text, x, y) { record('fillText', arguments); texts.push(String(text)); };
  ctx.strokeText = function (text, x, y) { record('fillText', arguments); texts.push(String(text)); };
  ctx.measureText = function (text) { record('measureText', arguments); return { width: String(text).length * 6 }; };
  ctx.createLinearGradient = function () {
    record('createLinearGradient', arguments);
    return { addColorStop() {} };
  };
  ctx.createRadialGradient = ctx.createLinearGradient;
  return ctx;
}
function makeCanvas(w, h) {
  const listeners = {};
  const ctx = makeCtx();
  const canvas = {
    clientWidth: w || 640, clientHeight: h || 360, width: w || 640, height: h || 360,
    __ctx: ctx, __listeners: listeners,
    getContext(type) { assert.equal(type, '2d'); return ctx; },
    addEventListener(ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn); },
    removeEventListener() {},
    getBoundingClientRect() { return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight }; },
    toDataURL() { return 'data:image/png;base64,AAAA'; },
  };
  return canvas;
}
function assertFiniteCalls(canvas, label) {
  for (const c of canvas.__ctx.calls) {
    if (c.name === 'setLineDash') {
      for (const v of c.args[0] || []) assert.ok(Number.isFinite(v), `${label}: non-finite dash ${v}`);
      continue;
    }
    if (c.name === 'fillText' || c.name === 'measureText') {
      // text arg first; coordinates must be finite
      if (c.name === 'fillText') {
        assert.ok(Number.isFinite(c.args[1]) && Number.isFinite(c.args[2]), `${label}: bad text position`);
      }
      continue;
    }
    for (const a of c.args) {
      if (typeof a === 'number') assert.ok(Number.isFinite(a), `${label}: ${c.name} got non-finite ${a}`);
    }
  }
}
function hasText(canvas, re) {
  return canvas.__ctx.texts.some(t => re.test(String(t)));
}
const sampleGamma = () => {
  const out = [];
  for (let i = 0; i < 40; i++) {
    const t = i / 39;
    const ang = Math.PI * 0.9 - t * Math.PI * 1.3;
    const mag = 0.12 + 0.55 * t;
    out.push({ re: mag * Math.cos(ang), im: mag * Math.sin(ang) });
  }
  return out;
};

// ------------------------------------------------------------ math helpers
test('gamma <-> impedance round trip and reference points', () => {
  const g0 = Charts.zToGamma({ re: 50, im: 0 }, 50);
  assert.ok(Math.abs(g0.re) < 1e-12 && Math.abs(g0.im) < 1e-12);
  const z0 = Charts.gammaToZ({ re: 0, im: 0 }, 50);
  assert.ok(Math.abs(z0.re - 50) < 1e-9 && Math.abs(z0.im) < 1e-9);

  const gOpen = Charts.zToGamma({ re: 1e9, im: 0 }, 50);
  assert.ok(Math.abs(gOpen.re - 1) < 1e-6);
  const gShort = Charts.zToGamma({ re: 0, im: 0 }, 50);
  assert.ok(Math.abs(gShort.re + 1) < 1e-12);

  const gJ = Charts.zToGamma({ re: 0, im: 50 }, 50);
  assert.ok(Math.abs(gJ.re) < 1e-12 && Math.abs(gJ.im - 1) < 1e-12);

  const g = { re: 0.3, im: -0.2 };
  const z = Charts.gammaToZ(g, 75);
  const back = Charts.zToGamma(z, 75);
  assert.ok(Math.abs(back.re - g.re) < 1e-9 && Math.abs(back.im - g.im) < 1e-9);
  // number impedance shorthand
  assert.ok(Math.abs(Charts.gammaToZ(Charts.zToGamma(100, 50), 50).re - 100) < 1e-9);
});

test('dB, VSWR, niceTicks and smoothPath basics', () => {
  assert.ok(Math.abs(Charts.dB(0.1) + 20) < 1e-9);
  assert.ok(Math.abs(Charts.dB(1)) < 1e-12);
  assert.ok(Math.abs(Charts.dB(0.5) - (-6.0206)) < 1e-3);
  assert.ok(Number.isFinite(Charts.dB(0)));
  assert.ok(Math.abs(Charts.vswr({ re: 1 / 3, im: 0 }) - 2) < 1e-9);
  assert.equal(Charts.vswr({ re: 1, im: 0 }), Infinity);

  const t1 = Charts.niceTicks(0, 10, 5);
  assert.ok(t1.length >= 3);
  assert.ok(t1.every(Number.isFinite));
  assert.ok(t1[0] === 0 && t1[t1.length - 1] <= 10.0001 && t1[t1.length - 1] >= 8);
  for (let i = 1; i < t1.length; i++) assert.ok(t1[i] > t1[i - 1]);
  const step = t1[1] - t1[0];
  for (let i = 1; i < t1.length; i++) assert.ok(Math.abs((t1[i] - t1[i - 1]) - step) < 1e-9);

  const t2 = Charts.niceTicks(-1, 1, 4);
  assert.ok(t2.every(Number.isFinite) && t2[0] <= 0 && t2[t2.length - 1] >= 0);
  const t3 = Charts.niceTicks(5, 5, 4);
  assert.ok(t3.length >= 2 && t3.every(Number.isFinite));

  const c = makeCanvas();
  const ctx = c.getContext('2d');
  ctx.beginPath();
  Charts.smoothPath(ctx, [[0, 0], [10, 5], [20, 0], [30, 8]], 0.8, false);
  assert.ok(ctx.calls.some(x => x.name === 'bezierCurveTo'));
  assertFiniteCalls(c, 'smoothPath');
});

test('Smith grid geometry stays inside the unit disk and is finite', () => {
  for (const r of [0.2, 0.5, 1, 2, 5, 10, 20]) {
    const c = Charts.smithResistanceCircle(r);
    assert.ok(Number.isFinite(c.radius) && Number.isFinite(c.re));
    assert.ok(c.re + c.radius <= 1 + 1e-12, `resistance circle ${r} escapes unit disk`);
    assert.ok(c.re - c.radius >= -1 - 1e-12);
  }
  for (const x of [-20, -10, -5, -2, -1, -0.5, -0.2, 0.2, 0.5, 1, 2, 5, 10, 20]) {
    const pts = Charts.smithArcPoints(x);
    assert.ok(pts.length >= 2, `arc ${x} has points`);
    for (const p of pts) {
      assert.ok(Number.isFinite(p.re) && Number.isFinite(p.im), `arc ${x} non-finite`);
      assert.ok(Math.hypot(p.re, p.im) <= 1 + 1e-9, `arc ${x} outside unit disk`);
    }
    const first = pts[0];
    assert.ok(Math.abs(first.re - 1) < 1e-9 && Math.abs(first.im) < 1e-9, `arc ${x} starts at 1`);
    for (let i = 1; i < pts.length; i++) {
      const d = Math.hypot(pts[i].re - pts[i - 1].re, pts[i].im - pts[i - 1].im);
      assert.ok(d < 0.35, `arc ${x} has a discontinuity (${d})`);
    }
  }
});

// ------------------------------------------------------------ charts
test('smith draws grid, trace, markers, source/load and readout', () => {
  const c = makeCanvas(720, 560);
  const s11 = sampleGamma();
  const freq = s11.map((_, i) => (i + 1) * 100e6);
  Charts.smith(c, {
    freq, s11, z0: 50,
    source: { re: 0.0, im: 0.0 },
    load: { r: 75, x: 25 },
    markers: [{ freq: 2e9, label: '2.0 GHz' }, { re: -0.3, im: 0.4, label: 'M2' }],
    title: 'S11 Smith', subtitle: 'test',
  }, { width: 720, height: 560 });
  assert.ok(hasText(c, /S11 Smith/));
  assert.ok(hasText(c, /2\.0 GHz/));
  assert.ok(hasText(c, /M2/));
  assert.ok(hasText(c, /Source/) && hasText(c, /Load/));
  assert.ok(hasText(c, /VSWR/));
  assert.ok(hasText(c, /Return loss/));
  assert.ok(c.__ctx.calls.some(x => x.name === 'arc'));
  assertFiniteCalls(c, 'smith');
});

test('smith accepts s11Re/s11Im arrays and clips wide data without NaN', () => {
  const c = makeCanvas(480, 420);
  const g = sampleGamma();
  Charts.smith(c, {
    freq: g.map((_, i) => i * 1e6),
    s11Re: g.map(p => p.re),
    s11Im: g.map(p => p.im),
    markers: [{ index: 10, label: 'idx10' }],
    title: 'Smith no im', zoomable: true,
  });
  assert.ok(hasText(c, /idx10/));
  assertFiniteCalls(c, 'smith arrays');
  // zoom handler attached once
  Charts.smith(c, { s11: g, title: 'again', zoomable: true });
  assert.equal((c.__listeners.wheel || []).length, 1);
});

test('polar draws dB rings, spokes and multiple series', () => {
  const c = makeCanvas(600, 520);
  const theta = Array.from({ length: 181 }, (_, i) => -90 + i);
  const co = theta.map((_, i) => 0.5 + 0.4 * Math.cos(i * Math.PI / 90));
  const cx = theta.map(() => 0.08);
  Charts.polar(c, {
    thetaDeg: theta,
    series: [
      { name: 'Co-pol', data: co, color: '#4cc2ff' },
      { name: 'Cross-pol', data: cx, color: '#ff6b6b', dashed: true },
    ],
    title: 'E-plane cut', unit: 'dB', rings: 4, minDb: -30,
  }, { width: 600, height: 520 });
  assert.ok(hasText(c, /E-plane cut/));
  assert.ok(hasText(c, /Co-pol/) && hasText(c, /Cross-pol/));
  assert.ok(hasText(c, /-30 dB/));
  assert.ok(hasText(c, /0°/));
  assert.ok(c.__ctx.calls.some(x => x.name === 'arc'));
  assertFiniteCalls(c, 'polar');
});

test('polar linear scale supports thetaDeg + values shorthand', () => {
  const c = makeCanvas();
  Charts.polar(c, {
    thetaDeg: [0, 90, 180, 270], values: [1, 0.5, 0.25, 0.125],
    title: 'Linear cut', rings: 3,
  });
  assert.ok(hasText(c, /Linear cut/));
  assert.ok(hasText(c, /1\)|Linear cut/));
  assertFiniteCalls(c, 'polar linear');
});

test('tdr draws tolerance band, step markers and axes', () => {
  const c = makeCanvas(680, 400);
  const dist = Array.from({ length: 80 }, (_, i) => i * 1.5);
  const z = dist.map((d, i) => 50 + (i > 40 ? 22 : 0) + Math.sin(i * 0.4) * 3);
  Charts.tdr(c, {
    distMm: dist, zOhm: z, portZ: 50, tolPct: 10,
    markers: [{ distMm: 60, label: 'via' }], title: 'TDR',
  });
  assert.ok(hasText(c, /TDR/));
  assert.ok(hasText(c, /via/));
  assert.ok(hasText(c, /Distance \(mm\)/));
  assert.ok(hasText(c, /Impedance \(Ω\)/));
  assert.ok(hasText(c, /50 Ω/));
  assert.ok(c.__ctx.calls.some(x => x.name === 'fillRect'));
  assertFiniteCalls(c, 'tdr');
});

test('bode draws log axis, dual y axes and hover readout', () => {
  const c = makeCanvas(760, 420);
  const freq = [];
  for (let d = 6; d <= 9; d += 0.05) freq.push(Math.pow(10, d));
  const mag = freq.map(f => -3 - 20 * Math.log10(Math.max(1, f / 1e7)));
  const phase = freq.map(f => -45 * Math.log10(Math.max(1, f / 1e7)));
  Charts.bode(c, {
    freqHz: freq, xIsLog: true, xlabel: 'Frequency',
    series: [
      { name: 'S21', y: mag, unit: 'dB', color: '#4cc2ff', axis: 'left' },
      { name: 'Phase', y: phase, unit: 'deg', color: '#c79bff', axis: 'right' },
    ],
    title: 'Bode',
  }, { width: 760, height: 420 });
  assert.ok(hasText(c, /Bode/));
  assert.ok(hasText(c, /S21/) && hasText(c, /Phase/));
  assert.ok(hasText(c, /Frequency/));
  assert.ok(hasText(c, /\dM|\dG|MHz|GHz/)); // log tick formatting
  assertFiniteCalls(c, 'bode');
  // hover listener presence and simulated move produces tooltip
  const before = c.__ctx.texts.length;
  assert.ok((c.__listeners.mousemove || []).length === 1);
  c.__listeners.mousemove[0]({ clientX: 420, clientY: 200 });
  assert.ok(c.__ctx.texts.length > before, 'hover should emit tooltip text');
  assert.ok(c.__ctx.texts.some(t => /S21:/.test(t)));
  assertFiniteCalls(c, 'bode hover');
  // leaving clears
  c.__listeners.mouseleave[0]();
  assertFiniteCalls(c, 'bode leave');
});

test('sweep draws generic multi-series parametric plot', () => {
  const c = makeCanvas(620, 380);
  const x = Array.from({ length: 30 }, (_, i) => 0.1 + i * 0.01);
  Charts.sweep(c, {
    x,
    series: [
      { name: 'f0', y: x.map(v => 5 + 120 * v), color: '#f0b429' },
      { name: 'BW', y: x.map(v => 2 + 30 * v), color: '#8bd450', dashed: true },
    ],
    xLabel: 'Width (mm)', yLabel: 'f0 (GHz)', title: 'Sweep',
  });
  assert.ok(hasText(c, /Sweep/));
  assert.ok(hasText(c, /Width \(mm\)/));
  assert.ok(hasText(c, /f0/) && hasText(c, /BW/));
  assertFiniteCalls(c, 'sweep');
});

// Layout regressions: chart titles, legends and axis labels used to overlap.
function textCalls(canvas, text) {
  return canvas.__ctx.calls.filter(q => q.name === 'fillText' && String(q.args[0]) === text);
}

test('chart titles keep their own row above the series legend', () => {
  const freq = [1e6, 1e7, 1e8, 1e9];
  const bodeC = makeCanvas(365, 260);
  Charts.bode(bodeC, {
    freqHz: freq, title: 'S-parameters', xlabel: 'Frequency', ylabel: 'dB',
    series: [
      { name: '|S21| dB', y: [0, -1, -2, -3], unit: 'dB' },
      { name: '|S11| dB', y: [-20, -15, -10, -5], unit: 'dB' },
    ],
  }, { width: 365, height: 260 });
  const title = textCalls(bodeC, 'S-parameters')[0];
  const leg1 = textCalls(bodeC, '|S21| dB')[0];
  const leg2 = textCalls(bodeC, '|S11| dB')[0];
  assert.ok(title && leg1 && leg2, 'title and both legend labels drawn');
  assert.ok(leg1.args[2] >= title.args[2] + 12, 'legend sits below the title');
  assert.ok(leg2.args[2] >= title.args[2] + 12);
  // A unit already present in the series name is not repeated: no "dB (dB)".
  assert.ok(!hasText(bodeC, /dB \(dB\)/));

  const sweepC = makeCanvas(620, 380);
  Charts.sweep(sweepC, {
    x: [0, 0.5, 1], title: 'Sweep', xLabel: 'Width (mm)', yLabel: 'f0 (GHz)',
    series: [{ name: 'A', y: [1, 2, 3] }, { name: 'B', y: [2, 3, 4] }],
  });
  const sTitle = textCalls(sweepC, 'Sweep')[0];
  const sLeg = textCalls(sweepC, 'A')[0];
  assert.ok(sTitle && sLeg && sLeg.args[2] >= sTitle.args[2] + 12, 'sweep legend below title');

  const waveC = makeCanvas(680, 360);
  Charts.waveform(waveC, {
    t: [0, 1, 2], title: 'Transient', unit: 'V',
    series: [{ name: 'Vin', y: [1, 0, 1] }, { name: 'Vout', y: [0, 1, 0] }],
  });
  const wTitle = textCalls(waveC, 'Transient')[0];
  const wLeg = textCalls(waveC, 'Vin')[0];
  assert.ok(wTitle && wLeg && wLeg.args[2] >= wTitle.args[2] + 12, 'waveform legend below title');
  assertFiniteCalls(bodeC, 'bode layout');
  assertFiniteCalls(sweepC, 'sweep layout');
  assertFiniteCalls(waveC, 'waveform layout');
});

test('crowded log-frequency tick labels are thinned without overlap', () => {
  const c = makeCanvas(365, 260);
  const freq = [];
  for (let d = 6; d <= 9.4; d += 0.05) freq.push(Math.pow(10, d));
  const layout = Charts.bode(c, {
    freqHz: freq, title: 'S-parameters',
    series: [{ name: '|S21|', y: freq.map(() => -3), unit: 'dB' }],
  }, { width: 365, height: 260 });
  const labels = c.__ctx.calls.filter(q => q.name === 'fillText' && q.args[2] === layout.y1 + 16);
  assert.ok(labels.length >= 3 && labels.length < freq.length, 'ticks are thinned, not dropped');
  const boxes = labels.map(q => {
    const w = String(q.args[0]).length * 6; // stub measureText width
    return { l: q.args[1] - w / 2, r: q.args[1] + w / 2 };
  }).sort((a, b) => a.l - b.l);
  for (let i = 1; i < boxes.length; i++) {
    assert.ok(boxes[i].l >= boxes[i - 1].r + 9.5, 'neighbouring tick labels keep a gap');
  }
});

test('single-axis bode charts do not reserve or label an empty right axis', () => {
  const c = makeCanvas(760, 420);
  const freq = [1e6, 1e7, 1e8, 1e9];
  const onlyLeft = Charts.bode(c, {
    freqHz: freq, title: 'S-parameters',
    series: [
      { name: '|S21| dB', y: [-1, -2, -3, -4], unit: 'dB' },
      { name: '|S11| dB', y: [-20, -16, -12, -8], unit: 'dB' },
    ],
  }, { width: 760, height: 420 });
  assert.equal(onlyLeft.x1, 760 - 44, 'plot keeps the space a missing right axis used');
  assert.ok(!c.__ctx.calls.some(q => q.name === 'fillText' && Math.abs(q.args[1] - (onlyLeft.x1 + 8)) < 0.01), 'no right-side tick labels');

  const d = makeCanvas(760, 420);
  const dual = Charts.bode(d, {
    freqHz: freq, title: 'Bode',
    series: [
      { name: 'S21', y: [-1, -2, -3, -4], unit: 'dB' },
      { name: 'Phase', y: [-10, -20, -30, -40], unit: 'deg', axis: 'right' },
    ],
  }, { width: 760, height: 420 });
  assert.equal(dual.x1, 760 - 62, 'a real right-axis series keeps the full right margin');
  assert.ok(d.__ctx.calls.some(q => q.name === 'fillText' && Math.abs(q.args[1] - (dual.x1 + 8)) < 0.01), 'right-axis tick labels are drawn');
});

test('long y-axis titles are rotated instead of clipped at the left edge', () => {
  const c = makeCanvas(365, 260);
  const dist = Array.from({ length: 40 }, (_, i) => i * 2);
  Charts.tdr(c, { distMm: dist, zOhm: dist.map(() => 50), title: 'TDR from S11' });
  const calls = c.__ctx.calls;
  const rot = calls.findIndex(q => q.name === 'rotate' && Math.abs(q.args[0] + Math.PI / 2) < 1e-9);
  assert.ok(rot > 0, 'y title is rotated -90°');
  const lbl = calls.findIndex((q, i) => i > rot && q.name === 'fillText' && q.args[0] === 'Impedance (Ω)');
  assert.ok(lbl > rot, 'y title drawn in rotated context');
  assert.equal(calls[lbl].args[1], 0);
  assert.equal(calls[lbl].args[2], 0);
  assertFiniteCalls(c, 'tdr rotated label');
});

test('heatmap draws cells, axis labels and colorbar', () => {
  const c = makeCanvas(640, 440);
  const x = Array.from({ length: 12 }, (_, i) => 0.2 + i * 0.1);
  const y = Array.from({ length: 10 }, (_, i) => 0.5 + i * 0.2);
  const z = y.map((yy, iy) => x.map((xx, ix) => Math.sin(ix * 0.5) + Math.cos(iy * 0.4) + xx));
  Charts.heatmap(c, {
    x, y, z, xLabel: 'Width (mm)', yLabel: 'Height (mm)', colorbar: true, zLabel: 'dB',
    title: 'Impedance map',
  });
  assert.ok(hasText(c, /Impedance map/));
  assert.ok(hasText(c, /Width \(mm\)/) && hasText(c, /Height \(mm\)/));
  assert.ok(hasText(c, /dB/));
  const fills = c.__ctx.calls.filter(q => q.name === 'fillRect');
  assert.ok(fills.length > 100, 'cells rendered');
  assert.ok(fills.every(q => q.args.slice(2).every(v => Number.isFinite(v))));
  assertFiniteCalls(c, 'heatmap');

  // flat z and colorbar off also work
  const c2 = makeCanvas();
  Charts.heatmap(c2, { x: [1, 2, 3], y: [1, 2], z: [1, 2, 3, 4, 5, 6], colorbar: false });
  assertFiniteCalls(c2, 'heatmap flat');
});

test('waveform, eye and mini draw traces without throwing', () => {
  const c = makeCanvas(680, 360);
  const t = Array.from({ length: 200 }, (_, i) => i * 0.5);
  const s1 = t.map(v => Math.sin(v * 0.15));
  const s2 = t.map(v => Math.cos(v * 0.15) * 0.8);
  Charts.waveform(c, {
    t,
    series: [
      { name: 'Vin', y: s1, color: '#4cc2ff' },
      { name: 'Vout', y: s2, color: '#f0b429', dashed: true },
    ],
    title: 'Transient', unit: 'V', xlabel: 'Time (ns)', ylabel: 'Voltage (V)',
  });
  assert.ok(hasText(c, /Transient/));
  assert.ok(hasText(c, /Vin/) && hasText(c, /Vout/));
  assertFiniteCalls(c, 'waveform');

  const eyeCanvas = makeCanvas(560, 380);
  const traces = [];
  for (let k = 0; k < 8; k++) traces.push(Array.from({ length: 64 }, (_, i) => Math.sin((i / 63 + k * 0.1) * Math.PI * 2) + (k - 4) * 0.04));
  Charts.eye(eyeCanvas, { traces, title: 'Eye', unit: 'V' });
  assert.ok(hasText(eyeCanvas, /Eye/));
  assertFiniteCalls(eyeCanvas, 'eye');

  const miniCanvas = makeCanvas(120, 32);
  Charts.mini(miniCanvas, { values: [1, 2, 1.5, 3, 2.2, 4], color: '#8bd450' });
  assertFiniteCalls(miniCanvas, 'mini');
  assert.ok(miniCanvas.__ctx.calls.some(q => q.name === 'bezierCurveTo'));

  // empty inputs should not throw
  for (const fn of ['smith', 'polar', 'tdr', 'bode', 'sweep', 'heatmap', 'waveform', 'eye', 'mini']) {
    const empty = makeCanvas();
    assert.doesNotThrow(() => Charts[fn](empty, {}, { width: 200, height: 120 }), `${fn} empty`);
    assertFiniteCalls(empty, `${fn} empty`);
  }
});

test('withHiDPI, downloadPng and attachHover helpers', () => {
  const c = makeCanvas(300, 200);
  const ctx = Charts.withHiDPI(c, 300, 200, 2);
  assert.equal(ctx, c.__ctx);
  assert.equal(c.width, 600);
  assert.equal(c.height, 400);
  assert.equal(c.__simCssW, 300);
  assert.ok(c.__ctx.calls.some(q => q.name === 'setTransform' && q.args[0] === 2));

  const url = Charts.downloadPng(c, 'chart.png');
  assert.equal(url, 'data:image/png;base64,AAAA');

  let hovered = null;
  Charts.attachHover(c, (x, y) => { hovered = { x, y }; });
  assert.ok((c.__listeners.mousemove || []).length === 1, 'one mousemove listener');
  c.__listeners.mousemove[0]({ clientX: 12, clientY: 34 });
  assert.deepEqual(hovered, { x: 12, y: 34 });
  c.__listeners.mouseleave[0]();
  assert.equal(hovered.x, null);
  // reattaching doesn't duplicate listeners
  Charts.attachHover(c, () => {});
  assert.equal((c.__listeners.mousemove || []).length, 1);
});
