'use strict';
// SimVizRadiation: far-field normalisation, cuts, metrics and canvas plots.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const Rad = require(path.join(__dirname, '..', 'www', 'sim-viz-radiation.js'));

// ---------------------------------------------------- recording 2D ctx stub
function makeCtx() {
  const calls = [];
  const texts = [];
  const state = { lineDash: [] };
  const record = (name, args) => { calls.push({ name, args: Array.from(args), dash: state.lineDash.slice() }); };
  const ctx = {
    calls, texts,
    fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, globalAlpha: 1,
    font: '10px sans-serif', textAlign: 'left', textBaseline: 'alphabetic',
    lineCap: 'butt', lineJoin: 'miter',
  };
  const methods = [
    'clearRect', 'fillRect', 'strokeRect', 'beginPath', 'closePath', 'moveTo', 'lineTo',
    'arc', 'ellipse', 'rect', 'fill', 'stroke', 'save', 'restore', 'clip',
    'setTransform', 'scale', 'rotate', 'translate',
  ];
  for (const m of methods) ctx[m] = function () { record(m, arguments); };
  ctx.setLineDash = function (arr) {
    state.lineDash = Array.isArray(arr) ? arr.slice() : [];
    record('setLineDash', arguments);
  };
  ctx.fillText = function (text, x, y) { record('fillText', arguments); texts.push(String(text)); };
  ctx.strokeText = function (text, x, y) { record('fillText', arguments); texts.push(String(text)); };
  ctx.measureText = function (text) { record('measureText', arguments); return { width: String(text).length * 6 }; };
  ctx.createLinearGradient = function () {
    record('createLinearGradient', arguments);
    return { addColorStop() {} };
  };
  ctx.createRadialGradient = function () {
    record('createRadialGradient', arguments);
    return { addColorStop() {} };
  };
  return ctx;
}
function makeCanvas(w, h) {
  const ctx = makeCtx();
  return {
    clientWidth: w || 640, clientHeight: h || 360, width: w || 640, height: h || 360,
    __ctx: ctx,
    getContext(type) { assert.equal(type, '2d'); return ctx; },
  };
}
function assertFiniteCalls(canvas, label) {
  for (const c of canvas.__ctx.calls) {
    if (c.name === 'fillText' || c.name === 'measureText') {
      assert.ok(typeof c.args[0] === 'string' || typeof c.args[0] === 'number', `${label}: bad text arg`);
      for (let i = 1; i < c.args.length; i++) assert.ok(Number.isFinite(c.args[i]), `${label}: non-finite text coord ${c.args[i]}`);
      continue;
    }
    if (c.name === 'setLineDash') {
      for (const v of c.args[0] || []) assert.ok(Number.isFinite(v), `${label}: non-finite dash ${v}`);
      continue;
    }
    if (c.name === 'createRadialGradient' || c.name === 'createLinearGradient') {
      for (const v of c.args) assert.ok(Number.isFinite(v), `${label}: non-finite gradient arg ${v}`);
      continue;
    }
    for (const v of c.args) assert.ok(Number.isFinite(v), `${label}: non-finite ${c.name} arg ${v}`);
  }
}

// --------------------------------------------------------------- fixtures
function cosineCut(n, peakDbi) {
  const angleDeg = [];
  const coDb = [];
  for (let a = -180; a <= 180; a += 5) {
    angleDeg.push(a);
    const c = Math.cos(a * Math.PI / 180);
    coDb.push(c > 0 ? Math.max(-40, peakDbi + n * 10 * Math.log10(c)) : -40);
  }
  return { angleDeg, coDb, crossDb: angleDeg.map(() => -35) };
}
function cosineEntry() {
  const e = cosineCut(4, 12);
  const h = cosineCut(4, 12);
  return {
    frequencyGHz: 10,
    polarisation: 'x',
    peakDirectivityDbi: 12,
    peakGainDbi: 11.5,
    peakRealisedGainDbi: 11.2,
    efficiency: 0.89,
    peakThetaDeg: 0,
    peakPhiDeg: 0,
    beamwidthEPlaneDeg: null,
    beamwidthHPlaneDeg: null,
    frontToBackDb: 40,
    crossPolarDb: -35,
    cuts: { ePlane: e, hPlane: h },
  };
}

test('normalizeFarField synthesises a finite grid from cuts only', () => {
  const entry = cosineEntry();
  const ff = Rad.normalizeFarField(entry);
  assert.equal(ff.synthetic, true);
  assert.equal(ff.freqGHz, 10);
  assert.ok(ff.thetaDeg.length >= 10, 'theta samples');
  assert.ok(ff.phiDeg.length >= 20, 'phi samples');
  assert.equal(ff.gain.length, ff.thetaDeg.length);
  for (const row of ff.gain) {
    assert.equal(row.length, ff.phiDeg.length);
    for (const v of row) assert.ok(Number.isFinite(v), 'gain must be finite');
  }
  assert.ok(ff.cuts.ePlane && ff.cuts.ePlane.coDb.length > 0);
  assert.ok(ff.cuts.hPlane && ff.cuts.hPlane.coDb.length > 0);
  assert.equal(ff.directivityDbi, 12);
  assert.deepEqual(ff.peak, { theta: 0, phi: 0 });
});

test('cut peak lands near entry.peakThetaDeg and E cut is preserved', () => {
  const entry = cosineEntry();
  const ff = Rad.normalizeFarField(entry);
  const c = Rad.cut(ff, 'ePlane', 0);
  assert.equal(c.thetaDeg.length, ff.thetaDeg.length);
  assert.equal(c.gainDbi.length, c.thetaDeg.length);
  let best = -Infinity, bi = 0;
  c.gainDbi.forEach((v, i) => { if (v > best) { best = v; bi = i; } });
  assert.ok(Math.abs(c.thetaDeg[bi] - entry.peakThetaDeg) <= 5,
    `cut peak theta ${c.thetaDeg[bi]} vs entry ${entry.peakThetaDeg}`);
  assert.ok(Math.abs(best - entry.peakDirectivityDbi) < 0.01);

  // off-axis cut still returns a plausible theta profile
  const c45 = Rad.cut(ff, 'ePlane', 45);
  assert.equal(c45.thetaDeg.length, ff.thetaDeg.length);
  for (const v of c45.gainDbi) assert.ok(Number.isFinite(v));
});

test('radiationMetrics: cos^4 hemisphere pattern has HPBW in range', () => {
  const entry = cosineEntry();
  entry.peakGainDbi = null;
  entry.beamwidthEPlaneDeg = null;
  entry.beamwidthHPlaneDeg = null;
  const ff = Rad.normalizeFarField(entry);
  const m = Rad.radiationMetrics(ff);
  // cos^4 theta: -3 dB at cos(theta)=0.5^(1/4) -> theta ~32.8 deg -> 65.5 deg HPBW
  assert.ok(m.hpbwEPlaneDeg > 55 && m.hpbwEPlaneDeg < 80, `E HPBW ${m.hpbwEPlaneDeg}`);
  assert.ok(m.hpbwHPlaneDeg > 55 && m.hpbwHPlaneDeg < 80, `H HPBW ${m.hpbwHPlaneDeg}`);
  assert.equal(m.peakDirectivityDbi, 12);
  assert.equal(m.peakThetaDeg, 0);
  assert.ok(Number.isFinite(m.beamAreaSr) && m.beamAreaSr > 0 && m.beamAreaSr < 4 * Math.PI);
  assert.ok(Number.isFinite(m.frontToBackDb));
  assert.ok(Number.isFinite(m.sidelobeDb) && m.sidelobeDb <= 0);

  // figures win when present
  entry.beamwidthEPlaneDeg = 33;
  entry.beamwidthHPlaneDeg = 44;
  const m2 = Rad.radiationMetrics(Rad.normalizeFarField(entry));
  assert.equal(m2.hpbwEPlaneDeg, 33);
  assert.equal(m2.hpbwHPlaneDeg, 44);
});

test('generic thetaDeg/phiDeg/gainDbi grid is accepted', () => {
  const thetaDeg = [], phiDeg = [], gainDbi = [];
  for (let t = 0; t <= 180; t += 10) thetaDeg.push(t);
  for (let p = 0; p <= 360; p += 30) phiDeg.push(p);
  for (const t of thetaDeg) {
    const row = [];
    for (const p of phiDeg) {
      const c = Math.cos(t * Math.PI / 180);
      row.push(c > 0 ? 5 + 10 * Math.log10(c) : -25);
    }
    gainDbi.push(row);
  }
  const ff = Rad.normalizeFarField({ thetaDeg, phiDeg, gainDbi });
  assert.equal(ff.synthetic, false);
  assert.equal(ff.thetaDeg.length, thetaDeg.length);
  assert.equal(ff.gain.length, thetaDeg.length);
  const m = Rad.radiationMetrics(ff);
  assert.ok(Number.isFinite(m.peakDirectivityDbi));
  assert.ok(m.peakThetaDeg <= 10);
  const c = Rad.cut(ff, 'ePlane', 0);
  assert.equal(c.thetaDeg.length, thetaDeg.length);
});

test('drawPolarCuts renders rings, spokes, co and cross traces', () => {
  const ff = Rad.normalizeFarField(cosineEntry());
  const canvas = makeCanvas(720, 360);
  Rad.drawPolarCuts(canvas, { ff, planes: ['ePlane', 'hPlane'], title: 'Polar' }, {});
  assertFiniteCalls(canvas, 'polar');
  const texts = canvas.__ctx.texts.join(' | ');
  assert.match(texts, /Polar/);
  assert.match(texts, /E-plane/);
  assert.match(texts, /H-plane/);
  assert.ok(canvas.__ctx.calls.some(c => c.name === 'setLineDash' && c.args[0] && c.args[0].length > 0), 'dashed cross trace');
  assert.ok(canvas.__ctx.calls.some(c => c.name === 'createRadialGradient' && c.args[2] === 0), 'co-polar gradient fill');
  // no canvas / no data must not throw
  Rad.drawPolarCuts(makeCanvas(400, 240), { ff: null }, {});
});

test('drawPattern3D software-renders a sorted triangle mesh', () => {
  const ff = Rad.normalizeFarField(cosineEntry());
  const canvas = makeCanvas(520, 420);
  const info = Rad.drawPattern3D(canvas, ff, { phase: 0.9 });
  assert.ok(info && info.tris > 100, 'triangle count');
  assertFiniteCalls(canvas, '3d');
  assert.ok(canvas.__ctx.calls.some(c => c.name === 'fill' && c.args.length === 0), 'triangle fills');
  const texts = canvas.__ctx.texts.join(' | ');
  assert.match(texts, /Radiation pattern 3D/);
  assert.match(texts, /peak 12\.0 dBi/);
  assert.match(texts, /synthesised/);
  // empty input is graceful
  const empty = makeCanvas(300, 200);
  Rad.drawPattern3D(empty, null, {});
});

test('startPattern3D returns stop() and guards missing requestAnimationFrame', () => {
  const ff = Rad.normalizeFarField(cosineEntry());
  const canvas = makeCanvas(400, 300);
  const stop = Rad.startPattern3D(canvas, ff, {});
  assert.equal(typeof stop, 'function');
  stop();
  assert.ok(canvas.__ctx.calls.length > 0, 'drew at least one frame');
});

test('beamHeatColor maps 0..1 to rgb stops', () => {
  assert.match(Rad.beamHeatColor(0), /^rgb\(\d+, \d+, \d+\)$/);
  assert.match(Rad.beamHeatColor(1), /^rgb\(\d+, \d+, \d+\)$/);
  assert.match(Rad.beamHeatColor(0.5), /^rgb\(/);
  assert.equal(Rad.beamHeatColor(-3), Rad.beamHeatColor(0));
  assert.equal(Rad.beamHeatColor(9), Rad.beamHeatColor(1));
  assert.notEqual(Rad.beamHeatColor(0.1), Rad.beamHeatColor(0.9));
});
