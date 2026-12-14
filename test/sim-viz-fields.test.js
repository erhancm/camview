'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../www/sim-viz-fields.js');

test('buildSection supports all types with positive bounds', () => {
  const types = ['microstrip', 'coated-microstrip', 'embedded-microstrip', 'stripline',
    'asymmetric-stripline', 'cpwg', 'cpw', 'slotline', 'edge-coupled-microstrip',
    'broadside-coupled-stripline', 'nonsense'];
  const counts = {
    microstrip: 2, 'coated-microstrip': 2, 'embedded-microstrip': 2, stripline: 3,
    'asymmetric-stripline': 3, cpwg: 4, cpw: 3, slotline: 2,
    'edge-coupled-microstrip': 3, 'broadside-coupled-stripline': 4, nonsense: 2,
  };
  for (const type of types) {
    const g = F.buildSection(type, {});
    assert.ok(g.bounds.x1 > g.bounds.x0 && g.bounds.y1 > g.bounds.y0, type + ' bounds');
    assert.equal(g.conductors.length, counts[type], type + ' conductor count');
    assert.ok(g.layers.length > 0, type + ' layers');
    assert.ok(g.dims.length > 0, type + ' dims');
    for (const c of g.conductors) assert.ok(c.x1 > c.x0 && c.y1 > c.y0, type + ' conductor rect');
  }
  assert.equal(F.buildSection('nope', {}).type, 'microstrip');
  const g = F.buildSection('microstrip', { w: 0.4, h: 0.2 });
  assert.equal(g.w, 0.4);
  assert.equal(g.h, 0.2);
});

test('solveSection microstrip 50-ohm sanity', () => {
  const g = F.buildSection('microstrip', { w: 0.4, h: 0.2, t: 0.035, er: 4.4 });
  const sol = F.solveSection(g);
  assert.ok(sol.nx <= 180 && sol.ny <= 120, 'grid size');
  assert.ok(Number.isFinite(sol.z0), 'z0 finite');
  assert.ok(sol.z0 > 35 && sol.z0 < 75, 'z0=' + sol.z0);
  assert.ok(sol.epsEff > 1.5 && sol.epsEff < 4.4, 'epsEff=' + sol.epsEff);
  assert.ok(Number.isFinite(sol.delayPsMm) && sol.delayPsMm > 0);
  assert.equal(sol.V.length, sol.ny);
  assert.equal(sol.V[0].length, sol.nx);
  assert.ok(sol.Emag[sol.ny >> 1].every(Number.isFinite));
  assert.ok(sol.vmax > 0);
});

test('equipotentials and fieldColor', () => {
  const g = F.buildSection('microstrip', { w: 0.4, h: 0.2, er: 4.4 });
  const sol = F.solveSection(g);
  const segs = F.equipotentials(sol);
  assert.ok(Array.isArray(segs) && segs.length >= 8, 'segments=' + segs.length);
  for (const s of segs.slice(0, 20)) {
    assert.equal(s.length, 4);
    assert.ok(s.every(Number.isFinite));
  }
  const color = F.fieldColor(0.5);
  assert.match(color, /^rgb\(\d+,\d+,\d+\)$/);
  assert.equal(F.fieldColor(-1), 'rgb(8,24,68)');
  assert.equal(F.fieldColor(2), 'rgb(255,59,48)');
});

test('drawSection runs with a recording stub ctx', () => {
  const calls = [];
  const grad = { addColorStop(...a) { calls.push(['stop', ...a]); } };
  const ctx = new Proxy({
    createLinearGradient(...a) { calls.push(['grad', ...a]); return grad; },
    setLineDash(...a) { calls.push(['dash', ...a]); },
    setTransform(...a) { calls.push(['xform', ...a]); },
    measureText() { return { width: 10 }; },
  }, {
    get(target, prop) {
      if (prop in target) return target[prop];
      return (...a) => { calls.push([prop, ...a]); };
    },
    set(target, prop, v) { target[prop] = v; return true; },
  });
  const canvas = { clientWidth: 0, clientHeight: 0, width: 0, height: 0, getContext() { return ctx; } };
  const g = F.buildSection('cpwg', { w: 0.3, h: 0.2, gap: 0.15, er: 4.4 });
  const sol = F.solveSection(g);
  assert.doesNotThrow(() => F.drawSection(canvas, g, sol, { quantity: 'E', equipotentials: true, vectors: true }));
  assert.ok(canvas.width > 0 && canvas.height > 0);
  assert.ok(calls.some(c => c[0] === 'fillRect'));
  assert.ok(calls.some(c => c[0] === 'fillText'));
  // missing canvas / ctx guards
  assert.doesNotThrow(() => F.drawSection(null, g, sol));
  assert.doesNotThrow(() => F.drawSection({ getContext() { return null; } }, g, sol));
});
