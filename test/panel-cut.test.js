'use strict';
// The cut line: nothing of a board reaches past its V-score or routed edge on
// the image layers (Panel.cutLoops, Panel.outsideCut, writeGerber opts.clip).
const test = require('node:test');
const assert = require('node:assert/strict');
const G = require('../www/gerber.js');
const Panel = require('../www/panel.js');
const PE = require('../www/panel-export.js');

const trapArea = q => ((q[2] - q[0]) + (q[4] - q[6])) / 2 * (q[5] - q[1]);
const polyArea = pl => { let a = 0; const n = pl.length >> 1; for (let i = 0; i < n; i++) { const j = (i + 1) % n; a += pl[2 * i] * pl[2 * j + 1] - pl[2 * j] * pl[2 * i + 1]; } return Math.abs(a) / 2; };

test('V-score panel: the cut line is the board box, the outside is the panel less the copies', () => {
  const P = Panel.layout([0, 0, 30, 20], { profile: 'jlcpcb', method: 'vcut', rows: 2, cols: 3 });
  assert.deepEqual(P.cut, [[0, 0, 30, 0, 30, 20, 0, 20]]);
  const M = 5, traps = Panel.outsideCut(P, M);
  assert.ok(traps.every(q => q[5] > q[1] && q[2] >= q[0] - 1e-9 && q[4] >= q[6] - 1e-9), 'well-formed trapezoids');
  const total = traps.reduce((a, q) => a + trapArea(q), 0);
  assert.ok(Math.abs(total - ((P.w + 2 * M) * (P.h + 2 * M) - 6 * 30 * 20)) < 1e-6, 'area ' + total);
  // no trapezoid reaches into a copy
  for (const b of P.boards) {
    const [cx, cy] = Panel.apply(b.m, 15, 10);
    for (const q of traps) if (cy > q[1] && cy < q[5]) {
      const t = (cy - q[1]) / (q[5] - q[1]), l = q[0] + (q[6] - q[0]) * t, r = q[2] + (q[4] - q[2]) * t;
      assert.ok(!(cx > l && cx < r), 'copy centre outside');
    }
  }
});

test('a cut line with a slanted edge and a cut-out: even-odd area', () => {
  const P = Panel.layout([0, 0, 30, 20], { profile: 'jlcpcb', method: 'vcut', rows: 1, cols: 2 });
  // a cut corner and a square cut-out
  P.cut = [[0, 0, 25, 0, 30, 5, 30, 20, 0, 20], [10, 8, 14, 8, 14, 12, 10, 12]];
  const M = 3, traps = Panel.outsideCut(P, M);
  const inside = polyArea(P.cut[0]) - polyArea(P.cut[1]);
  const total = traps.reduce((a, q) => a + trapArea(q), 0);
  assert.ok(Math.abs(total - ((P.w + 2 * M) * (P.h + 2 * M) - 2 * inside)) < 1e-6, 'area ' + total);
});

test('Gerber copies: objects crossing the cut line are counted and the outside is cleared', () => {
  const t = `%FSLAX46Y46*%%MOMM*%%ADD10C,0.5*%D10*
X1000000Y5000000D02*X12000000Y5000000D01*
X5000000Y5000000D03*
M02*`;
  const bb = [0, 0, 10, 10];
  const copies = [0, 1].map(i => ({ rot: 0, m: Panel.transformOf(bb, 0, 5 + i * 12, 5) }));
  const P = { w: 32, h: 20, boards: copies, cut: [[0, 0, 10, 0, 10, 10, 0, 10]] };
  const crosses = b => b[0] < 0 || b[1] < 0 || b[2] > 10 || b[3] > 10;
  const R = PE.readGerber(t);
  const w = PE.writeGerber(R, copies, { clip: { traps: Panel.outsideCut(P), crosses } });
  assert.equal(w.crossed, 1, 'the stroke, counted on the first copy');
  assert.match(w.text, /%LPC\*%[\s\S]*G36\*[\s\S]*G37\*[\s\S]*%LPD\*%\nM02\*/);
  const items = G.parseGerber(w.text, 'x').items;
  assert.ok(items.some(it => it.neg), 'clear regions');
  // nothing crosses: no clear unless asked for
  const inside = PE.writeGerber(PE.readGerber(t.replace('X12000000', 'X9000000')), copies, { clip: { traps: Panel.outsideCut(P), crosses } });
  assert.equal(inside.crossed, 0);
  assert.doesNotMatch(inside.text, /%LPC\*%/);
  const always = PE.writeGerber(PE.readGerber(t.replace('X12000000', 'X9000000')), copies, { clip: { traps: Panel.outsideCut(P), crosses, always: true } });
  assert.match(always.text, /%LPC\*%/);
});
