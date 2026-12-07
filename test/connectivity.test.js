'use strict';
// Nets worked out from copper connectivity, for Gerber sets without X2 nets.
const test = require('node:test');
const assert = require('node:assert/strict');
const G = require('../www/gerber.js');

function model(items) {
  for (const it of items) it.bb = G.bboxOf(it);
  return {
    layers: { 1: { num: 1, copper: true }, 2: { num: 2, copper: true }, DRILL: { num: 'DRILL', pseudo: true } },
    items, nets: {},
  };
}
const pad = (L, cx, cy, r = 0.5) => ({ t: 'circ', L, cx, cy, r, w: 0, fill: true, cls: 'pad' });
const trace = (L, ...pts) => ({ t: 'poly', L, pts, w: 0.2, closed: false, fill: false, cls: 'trace' });
const rect = (L, x0, y0, x1, y1, neg) => ({ t: 'poly', L, pts: [x0, y0, x1, y0, x1, y1, x0, y1], w: 0, closed: true, fill: true, cls: 'copper', neg });
const hole = (cx, cy, plated = true) => ({ t: 'circ', L: 'DRILL', cx, cy, r: 0.3, w: 0, fill: true, cls: 'drill', drill: 0.6, plated });

test('traces join pads; plated holes join layers; unplated ones do not', () => {
  const a = pad(1, 0, 0), b = pad(1, 10, 0), t = trace(1, 0, 0, 5, 5, 10, 0);
  const via = pad(2, 10, 0), bt = trace(2, 10, 0, 10, 10), c = pad(2, 10, 10);
  const lone = pad(1, 20, 20), npth = hole(20, 20, false), lone2 = pad(2, 20, 20);
  const M = model([a, b, t, via, bt, c, lone, lone2, hole(10, 0), npth]);
  G.deriveNets(M);
  assert.ok(a.net);
  for (const it of [b, t, via, bt, c]) assert.equal(it.net, a.net);
  assert.notEqual(lone.net, a.net);
  assert.notEqual(lone.net, lone2.net, 'a non-plated hole joins nothing');
  assert.equal(npth.net, undefined);
  assert.equal(a.net, 'Net 1', 'the largest net comes first');
  assert.equal(M.derivedNets, 3);
  assert.deepEqual(M.nets['Net 1'].bb.map(v => +v.toFixed(2)), [-0.5, -0.5, 10.5, 10.5]);
});

test('clear polarity cuts copper apart; a gap wider than a scanline separates', () => {
  // a pour split down the middle by a clear strip, a pad on each half
  const pour = rect(1, 0, 0, 10, 10), cut = rect(1, 4.9, -1, 5.1, 11, true);
  const left = pad(1, 2, 5), right = pad(1, 8, 5);
  // two traces 0.1 mm apart (well above the 20 µm scanline) stay separate
  const t1 = trace(1, 20, 0, 30, 0), t2 = trace(1, 20, 0.3, 30, 0.3);
  const M = model([pour, cut, left, right, t1, t2]);
  G.deriveNets(M);
  assert.equal(cut.net, undefined, 'clear objects carry no net');
  assert.ok(left.net && right.net);
  assert.notEqual(left.net, right.net);
  assert.notEqual(t1.net, t2.net);
});

test('a Gerber set with X2 nets keeps them', () => {
  const g = ['%FSLAX46Y46*%', '%MOMM*%', '%TF.FileFunction,Copper,L1,Top*%', '%ADD10C,0.2*%',
    '%TO.N,GND*%', 'D10*', 'X0Y0D02*', 'X10000000Y0D01*', '%TD*%', 'M02*'].join('\n');
  const M = G.buildDesign([{ name: 'top.gbr', text: g }]);
  assert.deepEqual(Object.keys(M.nets), ['GND']);
  assert.equal(M.derivedNets, undefined);
});
