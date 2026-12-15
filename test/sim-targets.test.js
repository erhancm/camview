'use strict';
// RF target classification: copper pours must be distinguishable from routed
// signal nets, and the UI must mark them, skip them by default, and refuse to
// run the single-line 2D model on them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const T = require('../www/sim-targets.js');

function model(items) {
  return {
    units: 1,
    layers: { 1: { copper: true }, 2: { copper: true }, SILK: { copper: false } },
    items,
  };
}
function seg(L, net, lenMm, n, extra) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(Object.assign({ t: 'poly', L, pts: [0, i, lenMm, i], w: 0.2, cls: 'trace', net, fill: false, neg: false }, extra || {}));
  return out;
}

test('nets with hundreds of hatch strokes are marked as pours', () => {
  const M = model([
    ...seg(1, 'GND', 30, 300),      // 300 pieces, 9000 mm → pour
    ...seg(1, 'SIG', 10, 12),      // 12 pieces, 120 mm → signal
    ...seg(2, 'PWR', 20, 260),     // 260 pieces, 5200 mm → pour
  ]);
  const nets = T.netTargets(M, 1);
  const by = Object.fromEntries(nets.map(n => [n.net, n]));
  assert.equal(by.GND.pour, true);
  assert.equal(by.PWR.pour, true);
  assert.equal(by.SIG.pour, false);
  assert.equal(by.GND.pieces, 300);
  assert.equal(by.GND.len, 9000);
  assert.equal(by.GND.layers.has(1), true);
});

test('a few long strokes stay a normal trace net', () => {
  const M = model(seg(1, 'LONG', 500, 20)); // 10 m but only 20 pieces
  const [n] = T.netTargets(M, 1);
  assert.equal(n.pour, false);
});

test('non-trace copper (fills, negatives, other classes, silkscreen) is ignored', () => {
  const M = model([
    ...seg(1, 'GND', 30, 300, { fill: true }),
    ...seg(1, 'NEG', 30, 300, { neg: true }),
    ...seg(1, 'DOC', 30, 300, { cls: 'legend' }),
    ...seg('SILK', 'SILKNET', 30, 300),
    ...seg(1, 'SIG', 10, 4),
  ]);
  const nets = T.netTargets(M, 1);
  assert.deepEqual(nets.map(n => n.net), ['SIG']);
  assert.equal(T.traceLike(M, seg(1, 'X', 1, 1)[0]), true);
  assert.equal(T.traceLike(M, seg(1, 'X', 1, 1, { fill: true })[0]), false);
});

test('app marks pours in the target list, defaults away from them, and blocks 2D runs', () => {
  const root = path.join(__dirname, '..', 'www');
  const app = fs.readFileSync(path.join(root, 'app-sim.js'), 'utf8');
  const studio = fs.readFileSync(path.join(root, 'app-sim-studio.js'), 'utf8');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.match(app, /· pour/);
  assert.match(app, /\(a\.pour \? 1 : 0\) - \(b\.pour \? 1 : 0\)/);
  assert.match(app, /if \(t\.type === 'net' && t\.pour\)/);
  assert.match(app, /filter\(n => !n\.pour\)/);
  assert.match(studio, /id="stTargetWarn"/);
  assert.match(studio, /Copper pour — pick a signal net/);
  assert.match(studio, /!t\.pour/);
  assert.match(html, /<script src="sim-targets\.js\?v=/);
  assert.ok(html.indexOf('sim-targets.js') < html.indexOf('app-sim.js'), 'sim-targets.js loads before app-sim.js');
});
