'use strict';
// Exact quarter-turn arcs must tessellate to the same number of points every
// time. atan2 of the endpoints lands a few ulps either side of the 5-degree
// step boundary, so `ceil` used to give 19 segments for one representation and
// 18 for another (the same arc changed point count on panel re-export).
const test = require('node:test');
const assert = require('node:assert/strict');
const G = require('../www/gerber.js');
const PE = require('../www/panel-export.js');
const P = require('../www/panel.js');

const quarter = (x0, y0, x1, y1, i, j) => [
  '%FSLAX46Y46*%', '%MOMM*%', '%ADD10C,0.15*%', 'D10*', 'G75*',
  `X${x0}Y${y0}D02*`, `G02X${x1}Y${y1}I${i}J${j}D01*`, 'M02*',
].join('\n');

// Both are the same 90-degree arc seen with opposite I/J signs; their atan2
// angles differ in the last bits (the source fixture that exposed the bug).
const ARCS = [
  quarter(153468109, -105726256, 153468109, -105620190, 53033, 53033),
  quarter(155129810, -107281891, 155023744, -107281891, -53033, 53033),
];

test('exact quarter arcs get a stable 18-segment tessellation', () => {
  for (const text of ARCS) {
    const g = G.parseGerber(text, 'arc.gbr');
    assert.equal(g.items.length, 1);
    assert.equal(g.items[0].pts.length / 2, 19, '18 segments = 19 points');
  }
});

test('quarter-arc point count survives a panel export round-trip', () => {
  for (const text of ARCS) {
    const g = G.parseGerber(text, 'arc.gbr');
    const R = PE.readGerber(text);
    const w = PE.writeGerber(R, [{ rot: 0, m: P.transformOf(g.bounds, 0, 100, 50) }]);
    const back = G.parseGerber(w.text, 'b.gbr');
    assert.equal(back.items.length, 1);
    assert.equal(back.items[0].pts.length, g.items[0].pts.length);
    const [s, b] = [g.items[0].bb, back.items[0].bb];
    assert.ok(Math.abs((s[2] - s[0]) - (b[2] - b[0])) < 1e-6, 'same width');
    assert.ok(Math.abs((s[3] - s[1]) - (b[3] - b[1])) < 1e-6, 'same height');
  }
});
