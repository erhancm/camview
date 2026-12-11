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

test('Gerber copies without inside trapezoids: crossing objects are counted and the outside is cleared', () => {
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

// copies side by side (no gap, as with V-score): what crosses into the copy beside it is cut at the line
const W = `%FSLAX46Y46*%%MOMM*%%ADD10C,0.5*%%ADD11R,2X1*%%AMDONUT*1,1,1.6,0,0*%%ADD12DONUT*%D10*
X1000000Y5000000D02*X12000000Y5000000D01*
G75*G03X10000000Y2000000I0J1500000D01*
D11*X10000000Y8000000D03*
D12*X-200000Y8000000D03*
G36*X8000000Y-1000000D02*X11000000Y-1000000D01*X11000000Y1000000D01*X8000000Y1000000D01*X8000000Y-1000000D01*G37*
D10*X5000000Y5000000D03*
M02*`;
function sideBySide(cut, method) {
  const bb = [0, 0, 10, 10];
  const copies = [0, 1].map(i => ({ rot: 0, m: Panel.transformOf(bb, 0, 5 + i * 10, 5) }));
  const P = { w: 20, h: 10, boards: copies, cut, srcBB: bb, settings: { method } };
  const clip = { traps: Panel.outsideCut(P), inside: Panel.insideCut(P), loops: cut, crosses: b => b[0] < 0 || b[1] < 0 || b[2] > 10 || b[3] > 10, always: method === 'milling' };
  return PE.writeGerber(PE.readGerber(W), copies, { clip });
}
const polyHas = (pl, x, y) => { let c = false; for (let i = 0, n = pl.length >> 1; i < n; i++) { const j = (i + 1) % n, yi = pl[2 * i + 1], yj = pl[2 * j + 1]; if ((yi > y) !== (yj > y) && x < pl[2 * i] + (pl[2 * j] - pl[2 * i]) * (y - yi) / (yj - yi)) c = !c; } return c; };

test('V-score copies side by side: a crossing object is clipped to its own copy', () => {
  const w = sideBySide([[0, 0, 10, 0, 10, 10, 0, 10]], 'vcut');
  assert.ok(w.crossed >= 4, 'stroke, arc, flash and region cross: ' + w.crossed);
  assert.equal(w.unclipped, 0);
  assert.doesNotMatch(w.text, /%LPC\*%/, 'no clear needed');
  const items = G.parseGerber(w.text, 'x').items;
  // nothing straddles the line between the copies (x = 10) or leaves the panel
  for (const it of items) {
    assert.ok(!(it.bb[0] < 10 - 1e-4 && it.bb[2] > 10 + 1e-4), 'straddles the cut: ' + JSON.stringify(it.bb));
    assert.ok(it.bb[0] > -1e-4 && it.bb[2] < 20 + 1e-4 && it.bb[1] > -1e-4 && it.bb[3] < 10 + 1e-4, 'past the panel: ' + JSON.stringify(it.bb));
  }
  // the stroke still reaches its own edge: copy 1 has dark at x 9.9, y 5; copy 2 at x 10.1 only its own stroke start (x 11)
  const has = (x, y) => items.some(it => !it.neg && (it.t === 'poly' && it.fill && it.closed ? polyHas(it.pts, x, y) : it.t === 'circ' && Math.hypot(x - it.cx, y - it.cy) < it.r));
  assert.ok(has(9.95, 5), 'copy 1 stroke up to its edge');
  assert.ok(!has(10.5, 5), 'copy 1 stroke does not enter copy 2 (copy 2 starts its own at 11)');
  assert.ok(has(11.5, 5), 'copy 2 stroke');
});

test('milled outline: crossing objects are clipped to the outline loop', () => {
  // a cut corner: the outline is not the box
  const cut = [[0, 0, 8, 0, 10, 2, 10, 10, 0, 10]];
  const w = sideBySide(cut, 'milling');
  assert.ok(w.crossed >= 4, 'crossing: ' + w.crossed);
  assert.equal(w.unclipped, 0);
  const items = G.parseGerber(w.text, 'x').items;
  for (const it of items) if (!it.neg && it.t === 'poly' && it.fill && it.closed) for (let i = 0; i + 1 < it.pts.length; i += 2) {
    const x = it.pts[i] % 10 === 0 && it.pts[i] > 0 ? 10 : it.pts[i] % 10, y = it.pts[i + 1];
    assert.ok(x + 1e-3 >= 0 && y >= -1e-3 && y <= 10 + 1e-3 && x - 8 <= y + 1e-3, 'outside the outline: ' + it.pts[i] + ',' + y);
  }
});

test('an aperture with a hole and a macro with clear parts are cut exactly too, the hole kept open', () => {
  const t = `%FSLAX46Y46*%%MOMM*%%ADD10C,1.2X0.5*%%AMTH*1,1,1.6,0,0*1,0,0.8,0,0*%%ADD11TH*%
D10*X9800000Y5000000D03*
D11*X200000Y2000000D03*
M02*`;
  const bb = [0, 0, 10, 10], cut = [[0, 0, 10, 0, 10, 10, 0, 10]];
  const copies = [0, 1].map(i => ({ rot: 0, m: Panel.transformOf(bb, 0, 5 + i * 10, 5) }));
  const P = { w: 20, h: 10, boards: copies, cut, srcBB: bb, settings: { method: 'vcut' } };
  const clip = { traps: Panel.outsideCut(P), inside: Panel.insideCut(P), loops: cut, crosses: b => b[0] < 0 || b[1] < 0 || b[2] > 10 || b[3] > 10 };
  const w = PE.writeGerber(PE.readGerber(t), copies, { clip });
  assert.equal(w.crossed, 2);
  assert.equal(w.unclipped, 0);
  assert.doesNotMatch(w.text, /%LPC\*%/, 'no clear needed');
  const items = G.parseGerber(w.text, 'x').items;
  for (const it of items) assert.ok(!(it.bb[0] < 10 - 1e-4 && it.bb[2] > 10 + 1e-4), 'straddles the cut: ' + JSON.stringify(it.bb));
  const has = (x, y) => items.some(it => !it.neg && it.t === 'poly' && it.fill && it.closed && polyHas(it.pts, x, y));
  assert.ok(has(9.3, 5) && has(9.95, 5.4), 'ring of copy 1 up to its edge');
  assert.ok(!has(9.8, 5), 'its hole stays open');
  assert.ok(!has(10.1, 5), 'nothing of copy 1 in copy 2');
  assert.ok(has(10.9, 2) && !has(10.2, 2), 'copy 2 macro ring, its clear centre open');
  assert.ok(!has(9.9, 2), 'copy 2 macro does not reach into copy 1');
});
