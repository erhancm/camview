'use strict';
// Full-wave 3D result charts at narrow studio widths: the legacy
// simChartFrame/simDrawSeries pair and the far-field polar chart. Both used
// to paint labels over each other at 1024 px.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const WWW = path.join(__dirname, '..', 'www');
const read = f => fs.readFileSync(path.join(WWW, f), 'utf8');

function makeCtx() {
  const texts = [];
  const ctx = {
    texts,
    fillStyle: '', strokeStyle: '', lineWidth: 1, font: '',
    textAlign: 'left', textBaseline: 'alphabetic',
  };
  for (const m of ['setTransform', 'fillRect', 'beginPath', 'moveTo', 'lineTo',
    'stroke', 'fill', 'save', 'restore', 'rotate', 'translate', 'strokeRect',
    'arc', 'setLineDash']) ctx[m] = function () {};
  ctx.measureText = t => ({ width: String(t).length * 6 });
  ctx.fillText = function (text, x, y) {
    texts.push({ text: String(text), x, y, align: this.textAlign, baseline: this.textBaseline });
  };
  return ctx;
}
function makeCanvas(w, h) {
  const ctx = makeCtx();
  return { clientWidth: w, clientHeight: h, width: 0, height: 0, __ctx: ctx, getContext: () => ctx };
}

// The chart helpers live in the classic app-sim.js script (not a module);
// extract the pure drawing functions and run them against a recording ctx.
function legacyCharts() {
  const src = read('app-sim.js');
  const start = src.indexOf('function simChartFrame');
  const end = src.indexOf('function simRange');
  assert.ok(start > 0 && end > start, 'chart helpers found in app-sim.js');
  return new Function('window', src.slice(start, end) + '\nreturn { simChartFrame, simDrawSeries };')({ devicePixelRatio: 1 });
}

test('3D result chart legends get their own row below the title', () => {
  const charts = legacyCharts();
  const cv = makeCanvas(310, 230); // half-width card in the 1024 px studio
  const fr = charts.simChartFrame(cv, 'Input impedance at port 1', 'Frequency (GHz)', 'Ω', 0.01, 3, -15, 179, false);
  charts.simDrawSeries(fr, [
    { name: 'Re Zin Ω', color: '#c79bff', x: [0.01, 3], y: [100, 110] },
    { name: 'Im Zin Ω', color: '#ffd166', x: [0.01, 3], y: [0, 10] },
  ]);
  const t = cv.__ctx.texts;
  const title = t.find(x => x.text === 'Input impedance at port 1');
  const legs = t.filter(x => /Zin Ω$/.test(x.text));
  assert.ok(title && legs.length === 2, 'title and both legend labels drawn');
  for (const leg of legs) {
    assert.ok(leg.y >= title.y + 12, `legend "${leg.text}" sits below the title row (y ${leg.y} vs ${title.y})`);
    assert.ok(leg.y < fr.T, 'legend is above the plot area');
  }
});

test('long legend in a wide 3D chart does not share pixels with the title', () => {
  const charts = legacyCharts();
  const cv = makeCanvas(636, 230);
  const fr = charts.simChartFrame(cv, 'S-parameters — 3D full-wave', 'Frequency (GHz)', 'dB', 0.01, 3, -80, 10, false);
  charts.simDrawSeries(fr, [
    { name: 'S11 (3D)', color: '#f0b429', x: [0.01, 3], y: [-10, -12] },
    { name: 'S21 (3D)', color: '#4cc2ff', x: [0.01, 3], y: [-1, -2] },
    { name: 'S11 (2D)', color: '#f0b42988', x: [0.01, 3], y: [-10, -11] },
    { name: 'S21 (2D)', color: '#4cc2ff88', x: [0.01, 3], y: [-1, -3] },
  ]);
  const t = cv.__ctx.texts;
  const title = t.find(x => x.text === 'S-parameters — 3D full-wave');
  const legs = t.filter(x => /^S\d\d/.test(x.text));
  assert.equal(legs.length, 4);
  for (const leg of legs) assert.ok(leg.y >= title.y + 12, 'legend row is below the title');
});

// Pull the far-field polar renderer out of the app-sim-3d.js IIFE and run it
// with a stub entry so its label positions can be measured.
function farFieldDraw() {
  const src = read('app-sim-3d.js');
  const start = src.indexOf('function sim3dDrawFarField');
  const end = src.indexOf('// Touchstone from the full-wave', start);
  assert.ok(start > 0 && end > start, 'far-field renderer found in app-sim-3d.js');
  return entryFn => new Function('farFieldEntry', 'window', src.slice(start, end) + '\nreturn sim3dDrawFarField;')(entryFn, { devicePixelRatio: 1 });
}
function farEntry() {
  const cut = () => ({ angleDeg: [-90, -45, 0, 45, 90, 135, 180], coDb: [-5, -8, -3, -8, -5, -10, -12], crossDb: [-20, -22, -18, -22, -20, -25, -26] });
  return { frequencyGHz: 3, polarisation: 'y', cuts: { ePlane: cut(), hPlane: cut() } };
}

test('far-field polar plane captions clear the 180° angle tick', () => {
  const draw = farFieldDraw()(() => farEntry());
  const cv = makeCanvas(636, 230);
  draw(cv, { farField: { entries: [farEntry()] } });
  const t = cv.__ctx.texts;
  const ticks = t.filter(x => x.text === '180°');
  const captions = t.filter(x => /^[EH]-plane \(φ/.test(x.text));
  assert.equal(ticks.length, 2, 'one 180° tick per polar panel');
  assert.equal(captions.length, 2, 'one plane caption per polar panel');
  for (const cap of captions) {
    assert.equal(cap.baseline, 'top');
    for (const tick of ticks) {
      // tick is centred on its y with a 10px font: it spans y-5..y+5.
      assert.ok(cap.y >= tick.y + 5 + 2, `caption y ${cap.y} clears 180° tick bottom ${tick.y + 5}`);
    }
    assert.ok(cap.y + 12 <= 230, 'caption stays inside the canvas');
  }
  const legend = t.find(x => /^solid: co-polar/.test(x.text));
  assert.ok(legend && captions.every(c => c.y + 12 < legend.y), 'caption sits above the bottom legend line');
});

test('far-field polar labels stay inside the canvas at the minimum width', () => {
  const draw = farFieldDraw()(() => farEntry());
  const cv = makeCanvas(320, 230);
  draw(cv, { farField: { entries: [farEntry()] } });
  const t = cv.__ctx.texts;
  const top = t.find(x => x.text === '0°');
  const title = t.find(x => /^Far field/.test(x.text));
  assert.ok(top && title);
  assert.ok(top.y - 5 >= title.y, 'top 0° tick clears the title');
  for (const x of t) assert.ok(x.x >= -20 && x.x <= 340, `label ${x.text} stays near the canvas`);
});
