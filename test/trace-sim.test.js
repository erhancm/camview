'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const SIM = require('../www/trace-sim.js');
const SU = require('../www/board3d-stackup.js');

function traceItem(L, pts, w, net, cls = 'trace') {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < pts.length; i += 2) {
    x0 = Math.min(x0, pts[i]); x1 = Math.max(x1, pts[i]);
    y0 = Math.min(y0, pts[i + 1]); y1 = Math.max(y1, pts[i + 1]);
  }
  const h = w / 2;
  return { t: 'poly', L, pts, w, cls, net, fill: false, bb: [x0 - h, y0 - h, x1 + h, y1 + h] };
}
function model4(items, extra = {}) {
  const layers = {};
  for (let k = 1; k <= 4; k++) layers[k] = { num: k, copper: true, name: 'L' + k, type: 'ROUTING' };
  layers.BOARD = { num: 'BOARD', pseudo: true };
  layers.DRILL = { num: 'DRILL', pseudo: true };
  const nets = { N1: { name: 'N1', pins: new Set(), bb: [0, 0, 50, 50] } };
  return Object.assign({ units: 1, unit: 'mm', maxLayer: 4, layers, items, nets, parts: {} }, extra);
}

test('path extraction chains traces and keeps widths and lengths', () => {
  const a = traceItem(1, [0, 0, 20, 0], 0.296, 'N1');
  const b = traceItem(1, [20, 0, 50, 0], 0.296, 'N1');
  const c = traceItem(1, [50, 0, 50, 10], 0.2, 'N1');
  const M = model4([a, b, c]);
  const p = SIM.collectPath(M, { net: 'N1' });
  assert.equal(p.segments.length, 2, 'two widths become two runs');
  assert.ok(Math.abs(p.segments[0].lengthMm - 50) < 1e-9);
  assert.ok(Math.abs(p.segments[1].lengthMm - 10) < 1e-9);
  assert.equal(p.segments[1].widthMm, 0.2);
  assert.ok(Math.abs(p.segments[0].widthMm - 0.296) < 1e-9);
  assert.ok(p.segments[0].parts.length >= 2, 'path segments keep their routed geometry for the diagram');
  assert.ok(p.segments[0].parts[0].length >= 4, 'part contains XY points in mm');
});

test('a net without trace geometry gives a clear error', () => {
  const M = model4([]);
  assert.throws(() => SIM.collectPath(M, { net: 'N1' }), /no routed trace geometry/i);
  assert.throws(() => SIM.simulate({ model: M, stackup: SU.pick('jlcpcb', 4), net: 'N1' }), /no routed trace geometry/i);
});

test('outer microstrip simulation uses the stackup and returns a report', () => {
  SIM.clearCache();
  const t = traceItem(1, [0, 0, 50, 0], 0.296, 'N1');
  const M = model4([t]);
  const stack = SU.presets('jlcpcb').find(s => s.id === 'JLC04161H-7628');
  const r = SIM.simulate({ model: M, stackup: stack, net: 'N1', points: 30, fmax: 2e9, targetZ: 50, tolerancePct: 30, quality: 0.6 });
  assert.ok(Math.abs(r.lengthMm - 50) < 1e-9);
  assert.equal(r.crossSections.length, 1);
  const cs = r.crossSections[0];
  assert.equal(cs.type, 'microstrip');
  assert.equal(cs.layer, 1);
  assert.equal(cs.referenceLayer, 2);
  assert.ok(cs.z0 > 45 && cs.z0 < 65, 'outer 0.296 mm on 7628: ' + cs.z0);
  assert.ok(cs.epsEff > 3 && cs.epsEff < 4, 'epsEff ' + cs.epsEff);
  assert.ok(r.delayPs > 200 && r.delayPs < 500);
  assert.equal(r.sweep.freq.length, 30);
  assert.ok(r.insertionLossDb > 0 && r.insertionLossDb < 10);
  assert.ok(r.checks.some(c => c.level === 'ok'), 'target impedance check passes with wide tolerance');
  assert.ok(r.checks.some(c => /roughness/i.test(c.title)), 'roughness assumption is flagged');
});

test('inner layers use a stripline between the neighbouring planes', () => {
  SIM.clearCache();
  const t = traceItem(2, [0, 0, 40, 0], 0.2, 'N1');
  const M = model4([t]);
  const stack = SU.presets('jlcpcb').find(s => s.id === 'JLC04161H-7628');
  const r = SIM.simulate({ model: M, stackup: stack, net: 'N1', points: 12, fmax: 1e9, quality: 0.5 });
  const cs = r.crossSections[0];
  assert.equal(cs.type, 'stripline');
  assert.equal(cs.layer, 2);
  assert.equal(cs.referenceLayer, 1);
  assert.ok(cs.epsEff > 4.3 && cs.epsEff < 4.7, 'inner epsEff near FR-4: ' + cs.epsEff);
  assert.ok(cs.z0 > 30 && cs.z0 < 90, 'inner 0.2 mm Z0: ' + cs.z0);
});

test('via stubs are flagged, path warnings are reported', () => {
  SIM.clearCache();
  const t = traceItem(1, [0, 0, 20, 0], 0.296, 'N1');
  const v = { t: 'circ', L: 'DRILL', cx: 10, cy: 0, r: 0.2, w: 0, fill: true, cls: 'via', net: 'N1', bb: [9.8, -0.2, 10.2, 0.2] };
  const M = model4([t, v]);
  const r = SIM.simulate({ model: M, stackup: SU.pick('jlcpcb', 4), net: 'N1', points: 8, quality: 0.4 });
  assert.ok(r.checks.some(c => /via/i.test(c.title)), 'via warning present');
  assert.equal(r.vias.length, 1, 'via is modelled, not just counted');
  assert.ok(r.vias[0].drillMm > 0 && r.vias[0].lengthMm > 0 && r.vias[0].stubMm > 0);
  assert.ok(r.vias[0].resonanceGHz > 0 && r.vias[0].CpF > 0 && r.vias[0].LnH > 0);
  assert.ok(r.vias[0].lossAtFmaxDb >= 0 && Number.isFinite(r.vias[0].lossAtFmaxDb));
  assert.ok(r.validity && r.validity.fValidGHz > 0, 'validity range reported');
});

test('Touchstone .s2p has the ports, reference impedance and every frequency', () => {
  SIM.clearCache();
  const t = traceItem(1, [0, 0, 20, 0], 0.296, 'N1');
  const M = model4([t]);
  const r = SIM.simulate({ model: M, stackup: SU.pick('jlcpcb', 4), net: 'N1', points: 15, quality: 0.4 });
  const s2p = SIM.touchstone(r);
  const lines = s2p.trim().split('\n');
  assert.match(lines[0], /^! /);
  assert.match(s2p, /# GHz S MA R 50/);
  const data = lines.filter(l => /^[0-9]/.test(l));
  assert.equal(data.length, 15);
  assert.equal(data[0].trim().split(/\s+/).length, 9, 'freq + 4 complex pairs');
});

test('a single-sided design cannot form a reference plane', () => {
  const t = traceItem(1, [0, 0, 10, 0], 0.3, 'N1');
  const M = { units: 1, maxLayer: 1, layers: { 1: { num: 1, copper: true } }, items: [t], nets: {}, parts: {} };
  assert.throws(() => SIM.simulate({ model: M, stackup: SU.pick('jlcpcb', 1), net: 'N1' }), /reference plane/i);
});

test('the cross-section cache returns the same solve for the same geometry', () => {
  SIM.clearCache();
  const spec = SIM.layerSpec(SU.pick('jlcpcb', 2), 1, 2, 0.3);
  const a = SIM.crossSection(spec, { quality: 0.4 });
  const b = SIM.crossSection(spec, { quality: 0.4 });
  assert.equal(a, b);
});
