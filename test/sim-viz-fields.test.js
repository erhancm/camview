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

function recordTextCtx() {
  const texts = [];
  const state = { font: '10px sans-serif', textAlign: 'left', textBaseline: 'alphabetic' };
  const grad = { addColorStop() {} };
  const target = {
    measureText(text) {
      const size = parseFloat(/(\d+(?:\.\d+)?)px/.exec(state.font)[1]);
      return { width: String(text).length * size * 0.56 };
    },
    createLinearGradient() { return grad; },
    fillText(text, x, y) {
      texts.push({ text: String(text), x, y, font: state.font, align: state.textAlign, base: state.textBaseline });
    },
  };
  const ctx = new Proxy(target, {
    get(t, prop) {
      if (prop in t) return t[prop];
      if (prop in state) return state[prop];
      return () => {};
    },
    set(t, prop, value) {
      if (prop === 'font' || prop === 'textAlign' || prop === 'textBaseline') state[prop] = value;
      else t[prop] = value;
      return true;
    },
  });
  return { ctx, texts };
}

function textRect(c, ctxMeasure) {
  const size = parseFloat(/(\d+(?:\.\d+)?)px/.exec(c.font)[1]);
  const w = ctxMeasure(c.text, size);
  const x0 = c.align === 'center' ? c.x - w / 2 : c.align === 'right' ? c.x - w : c.x;
  const y0 = c.base === 'top' ? c.y : c.base === 'middle' ? c.y - size * 0.5 : c.y - size * 0.8;
  return { x0, y0, x1: x0 + w, y1: y0 + size };
}

test('drawSection keeps every field-map label inside a narrow canvas and clears the box', () => {
  const W = 426, H = 440;
  const { ctx, texts } = recordTextCtx();
  const canvas = { clientWidth: W, clientHeight: H, width: 0, height: 0, getContext() { return ctx; } };
  const g = F.buildSection('coated-microstrip', { w: 0.152, h: 1.53, t: 0.035, er: 4.4, tand: 0.02 });
  const sol = F.solveSection(g);
  F.drawSection(canvas, g, sol, { quantity: 'E', equipotentials: true, vectors: true, showMask: true });
  const measure = (txt, size) => String(txt).length * size * 0.56;
  const rects = texts.map(c => ({ ...c, box: textRect(c, measure) }));
  for (const r of rects) {
    assert.ok(r.box.x0 >= -0.5 && r.box.x1 <= W + 0.5, `text "${r.text}" stays in the canvas (x ${r.box.x0.toFixed(1)}..${r.box.x1.toFixed(1)})`);
    assert.ok(r.box.y0 >= -0.5 && r.box.y1 <= H + 0.5, `text "${r.text}" stays in the canvas (y ${r.box.y0.toFixed(1)}..${r.box.y1.toFixed(1)})`);
  }
  const title = rects.find(r => r.text.includes('Z0 '));
  assert.ok(title, 'title drawn');
  assert.ok(title.box.x1 <= W - 8, 'title is fitted inside the right edge');
  assert.ok(parseFloat(/(\d+(?:\.\d+)?)px/.exec(title.font)[1]) < 14, 'title shrinks at 1024-px studio width');

  const dims = rects.filter(r => /^[A-Za-z]+=-?\d.*mm$/.test(r.text));
  assert.equal(dims.length, g.dims.length, 'every dimension label is drawn');
  for (let i = 0; i < dims.length; i++) {
    for (let j = i + 1; j < dims.length; j++) {
      const a = dims[i].box, b = dims[j].box;
      const hit = !(a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 <= b.y0 || b.y1 <= a.y0);
      assert.equal(hit, false, `${dims[i].text} and ${dims[j].text} do not overlap`);
    }
  }
});

test('compact studio preview fills its canvas and draws a complete two-line caption', () => {
  const W = 234, H = 260;
  const texts = [], strokeRects = [];
  const state = { font: '10px sans-serif', textAlign: 'left', textBaseline: 'top' };
  const grad = { addColorStop() {} };
  const ctx = new Proxy({
    measureText(text) {
      const size = parseFloat(/(\d+(?:\.\d+)?)px/.exec(state.font)[1]);
      return { width: String(text).length * size * 0.56 };
    },
    createLinearGradient() { return grad; },
    fillText(text, x, y) { texts.push({ text: String(text), x, y, font: state.font }); },
    strokeRect(x, y, w, h) { strokeRects.push({ x, y, w, h }); },
  }, {
    get(t, prop) { if (prop in t) return t[prop]; if (prop in state) return state[prop]; return () => {}; },
    set(t, prop, value) { if (prop === 'font' || prop === 'textAlign' || prop === 'textBaseline') state[prop] = value; else t[prop] = value; return true; },
  });
  const canvas = { clientWidth: W, clientHeight: H, width: 0, height: 0, getContext() { return ctx; } };
  const g = F.buildSection('coated-microstrip', { w: 0.152, h: 1.53, t: 0.035, er: 4.4, tand: 0.02 });
  const sol = F.solveSection(g);
  F.drawSection(canvas, g, sol, { quantity: 'E', equipotentials: true, showMask: true, compact: true });
  const plot = strokeRects.find(r => r.w > 100 && r.h > 100);
  assert.ok(plot, 'field plot border drawn');
  assert.ok(plot.x <= 12 && plot.y <= 38, 'field plot starts near the top-left corner (x=' + plot.x + ', y=' + plot.y + ')');
  assert.ok(plot.w >= W - 24 && plot.h >= H - 48, 'field plot uses the canvas instead of reserving hidden colorbar margins');
  const title = texts.filter(t => /MICROSTRIP|Z0 |εeff|ps\/mm/.test(t.text));
  assert.ok(title.length >= 2, 'caption is split over two lines');
  assert.ok(title.every(t => !t.text.includes('\u2026')), 'no truncated caption text');
  assert.ok(title.some(t => t.text.includes('Z0 ')) && title.some(t => t.text.includes('εeff')) && title.some(t => t.text.includes('ps/mm')), 'Z0, epsEff and delay all stay visible');
  const size = parseFloat(/(\d+(?:\.\d+)?)px/.exec(title[0].font)[1]);
  for (const t of title) {
    assert.ok(t.x >= 0 && t.x + t.text.length * size * 0.56 <= W, 'caption line fits inside the canvas: ' + t.text);
    assert.ok(t.y >= 0 && t.y + size <= plot.y, 'caption sits above the plot: ' + t.text);
  }
  assert.ok(title[1].y > title[0].y, 'second caption line is below the first');
});
