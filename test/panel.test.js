'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Panel = require('../www/panel.js');

const BB = [10, 20, 60, 50]; // a 50 x 30 mm board, off origin
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} vs ${b}`);

test('V-cut grid with top and bottom rails', () => {
  const P = Panel.layout(BB, { profile: 'jlcpcb', method: 'vcut', rows: 2, cols: 3, frame: 'tb' });
  near(P.w, 150, 'width: 3 boards, no gaps, no side rails');
  near(P.h, 2 * 30 + 2 * 5, 'height: 2 boards + two 5 mm rails');
  assert.strictEqual(P.boards.length, 6);
  assert.deepStrictEqual(P.boards[0].bb.map(n => +n.toFixed(9)), [0, 5, 50, 35]);
  assert.deepStrictEqual(P.boards[5].bb.map(n => +n.toFixed(9)), [100, 35, 150, 65]);
  assert.strictEqual(P.rails.length, 2);
  assert.deepStrictEqual(P.rails[1], [0, 65, 150, 70]);
});

test('milling adds gaps between boards and a routed slot to the rails', () => {
  const P = Panel.layout(BB, { profile: 'jlcpcb', method: 'milling', rows: 1, cols: 2, frame: 'frame' });
  // rails 5, slot 2 on each side, gap 2 between the boards
  near(P.w, 5 + 2 + 50 + 2 + 50 + 2 + 5, 'width');
  near(P.h, 5 + 2 + 30 + 2 + 5, 'height');
  near(P.boards[1].bb[0] - P.boards[0].bb[2], 2, 'gap');
});

test('rotation swaps the footprint and maps the board centre to the cell centre', () => {
  const P = Panel.layout(BB, { profile: 'generic', rows: 1, cols: 1, rot: 90, frame: 'none' });
  near(P.w, 30, 'w'); near(P.h, 50, 'h');
  const [x, y] = Panel.apply(P.boards[0].m, 35, 35); // board centre
  near(x, 15, 'cx'); near(y, 25, 'cy');
  // the board's +x edge points up after a 90° counter-clockwise turn
  const [, y1] = Panel.apply(P.boards[0].m, 60, 35);
  near(y1, 50, 'right edge goes to the top');
});

test('alternate rows turn 180° more', () => {
  const P = Panel.layout(BB, { rows: 3, cols: 1, rot: 0, altRot: true, frame: 'none' });
  assert.deepStrictEqual(P.boards.map(b => b.rot), [0, 180, 0]);
});

test('invert undoes the transform', () => {
  const m = Panel.transformOf(BB, 270, 100, -40), inv = Panel.invert(m);
  const [x, y] = Panel.apply(m, 17, 44), [bx, by] = Panel.apply(inv, x, y);
  near(bx, 17, 'x'); near(by, 44, 'y');
});

test('size findings follow the profile', () => {
  const small = Panel.layout(BB, { profile: 'jlcpcb', rows: 1, cols: 1, frame: 'none' });
  assert.ok(small.findings.some(f => f.level === 'error' && /smaller than JLCPCB/.test(f.text)));
  const big = Panel.layout(BB, { profile: 'pcbway', rows: 12, cols: 12, frame: 'tb' });
  assert.ok(big.findings.some(f => /larger than PCBWay/.test(f.text)));
  const ok = Panel.layout(BB, { profile: 'jlcpcb', rows: 2, cols: 2, frame: 'tb' });
  assert.ok(!ok.findings.some(f => f.level === 'error'), JSON.stringify(ok.findings));
  const thin = Panel.layout(BB, { profile: 'eurocircuits', rows: 2, cols: 2, frame: 'tb', rail: { t: 3 } });
  assert.ok(thin.findings.some(f => /top rail/.test(f.text)));
});

test('fill finds the most copies within the maximum panel', () => {
  const f = Panel.fill(BB, { profile: 'jlcpcb', method: 'vcut', frame: 'tb' });
  // 475 x 475: 9 columns of 50 and (475-10)/30 = 15 rows -> 135; rotated: 15 x 9 -> 135 too
  assert.strictEqual(f.count, 135);
  const P = Panel.layout(BB, Object.assign({ profile: 'jlcpcb', method: 'vcut', frame: 'tb' }, f));
  assert.ok(P.w <= 475 && P.h <= 475);
});

test('normalize repairs bad settings', () => {
  const s = Panel.normalize({ profile: 'nope', rows: -3, cols: 'x', rot: 45, gapX: -1, rail: { t: 'abc' } });
  assert.strictEqual(s.profile, 'jlcpcb');
  assert.strictEqual(s.rows, 1); assert.strictEqual(s.cols, 2); assert.strictEqual(s.rot, 0);
  assert.strictEqual(s.gapX, null); assert.strictEqual(s.rail.t, null);
});

// ---- V-cut (P2) ----

// A 50 x 30 board (frame 10..60, 20..50) with a rectangular outline and one
// copper strip `d` mm inside each of its left and right edges.
function synth(d) {
  const ring = [10, 20, 60, 20, 60, 50, 10, 50]; ring.closed = true;
  return { copper: [[10 + d, 30, 12, 40], [58, 30, 60 - d, 40]], outline: [ring] };
}
const errs = P => P.findings.filter(f => f.level === 'error' && /Copper/.test(f.text));
const warns = P => P.findings.filter(f => f.level === 'warn' && /Copper/.test(f.text));

test('scores on every board-board and board-rail boundary, edge to edge', () => {
  const P = Panel.layout(BB, { profile: 'jlcpcb', method: 'vcut', rows: 2, cols: 3, frame: 'tb' });
  const xs = P.vscores.filter(v => v.axis === 'x').map(v => v.at), ys = P.vscores.filter(v => v.axis === 'y').map(v => v.at);
  assert.deepStrictEqual(xs, [50, 100], 'between the columns; no side rails');
  assert.deepStrictEqual(ys, [5, 35, 65], 'bottom rail, between the rows, top rail');
  for (const v of P.vscores) { near(v.from, 0, 'from'); near(v.to, v.axis === 'x' ? P.h : P.w, 'to'); }
  const M = Panel.layout(BB, { method: 'milling', rows: 2, cols: 3 });
  assert.strictEqual(M.vscores.length, 0, 'milling has no scores');
});

test('a gap between V-cut boards gets a score on each board edge', () => {
  const P = Panel.layout(BB, { method: 'vcut', rows: 1, cols: 2, gapX: 4, frame: 'none' });
  assert.deepStrictEqual(P.vscores.map(v => v.at), [50, 54]);
  assert.ok(Panel.scoreTargets(P, 'x').includes(52), 'gap centre is a snap target');
});

test('score edits: remove, restore, move; kept across re-layout', () => {
  let s = Panel.editScore({ method: 'vcut', rows: 1, cols: 3, frame: 'tb' }, 'c0', 'toggle');
  let P = Panel.layout(BB, s);
  assert.ok(P.vscores.find(v => v.anchor === 'c0').off);
  s = Panel.editScore(s, 'c1', { shift: -2 });
  P = Panel.layout(BB, Object.assign({}, s, { rail: { t: 8 } }));
  near(P.vscores.find(v => v.anchor === 'c1').at, 98, 'moved score');
  assert.ok(P.vscores.find(v => v.anchor === 'c0').off, 'still removed after the rails changed');
  assert.ok(P.findings.some(f => /runs through copy/.test(f.text)), 'a score moved into a board is an error');
  s = Panel.editScore(s, 'c0', 'toggle');
  assert.ok(!Panel.layout(BB, s).vscores.find(v => v.anchor === 'c0').off, 'restored');
});

test('copper 0.3 / 0.5 mm from the score flags exactly per profile', () => {
  // profile -> minimum: JLCPCB 0.4, PCBWay 0.5, Eurocircuits 0.45, Generic 0.5
  const expect = { jlcpcb: [true, false], pcbway: [true, false], eurocircuits: [true, false], generic: [true, false] };
  for (const [profile, [at03, at05]] of Object.entries(expect)) {
    for (const [d, want] of [[0.3, at03], [0.5, at05]]) {
      const P = Panel.layout(BB, { profile, method: 'vcut', rows: 1, cols: 2, frame: 'none' }, synth(d));
      assert.strictEqual(errs(P).length > 0, want, `${profile} at ${d} mm`);
    }
  }
  // JLCPCB recommends 1.0: 0.5 passes with a warning, 1.2 passes clean
  assert.strictEqual(warns(Panel.layout(BB, { profile: 'jlcpcb', method: 'vcut', rows: 1, cols: 2, frame: 'none' }, synth(0.5))).length, 1);
  assert.strictEqual(warns(Panel.layout(BB, { profile: 'jlcpcb', method: 'vcut', rows: 1, cols: 2, frame: 'none' }, synth(1.2))).length, 0);
});

test('copper check follows rotated copies', () => {
  // turned 90°: the board's left/right edges (where the copper is) face the row scores
  const P = Panel.layout(BB, { profile: 'jlcpcb', method: 'vcut', rows: 2, cols: 1, rot: 90, frame: 'none' }, synth(0.3));
  assert.strictEqual(P.vscores.length, 1);
  assert.strictEqual(P.vscores[0].axis, 'y');
  assert.strictEqual(errs(P).length, 1);
  const Q = Panel.layout(BB, { profile: 'jlcpcb', method: 'vcut', rows: 1, cols: 2, rot: 90, frame: 'none' }, synth(0.3));
  assert.strictEqual(errs(Q).length, 0, 'columns of turned boards meet at the copper-free sides');
});

test('rectangularity: rounded corners are info, a notch is a warning', () => {
  const run = ring => { ring.closed = true; return Panel.layout(BB, { method: 'vcut', rows: 1, cols: 2, frame: 'none' }, { copper: [], outline: [ring] }); };
  const square = run([10, 20, 60, 20, 60, 50, 10, 50]);
  assert.ok(!square.findings.some(f => /edge/.test(f.text)), 'square board: nothing');
  // 1 mm chamfers on all corners
  const ch = run([11, 20, 59, 20, 60, 21, 60, 49, 59, 50, 11, 50, 10, 49, 10, 21]);
  assert.ok(ch.findings.some(f => f.level === 'info' && /corners/.test(f.text)));
  // a 10 mm notch in the right edge
  const notch = run([10, 20, 60, 20, 60, 30, 55, 30, 55, 40, 60, 40, 60, 50, 10, 50]);
  assert.ok(notch.findings.some(f => f.level === 'warn' && /right edge/.test(f.text) && /2 pieces/.test(f.text)));
});

test('V-cut thickness range and score spacing', () => {
  const thin = Panel.layout(BB, { profile: 'eurocircuits', method: 'vcut', rows: 1, cols: 2, frame: 'none', vcut: { thickness: 0.6 } });
  assert.ok(thin.findings.some(f => f.level === 'error' && /thickness/.test(f.text)));
  const gap = Panel.layout(BB, { profile: 'eurocircuits', method: 'vcut', rows: 1, cols: 2, gapX: 3, frame: 'none' });
  assert.ok(gap.findings.some(f => /3 mm apart/.test(f.text)), 'Eurocircuits wants 5 mm between scores');
  near(Panel.layout(BB, { profile: 'jlcpcb', method: 'vcut' }).vcut.web, 1.6 / 3, 'web = ⅓ of 1.6 mm');
});

test('copper outside the board does not count against a score', () => {
  const B = synth(1.2);
  // a coupon below the board that crosses the line of its right edge
  B.copper.push([55, 0, 65, 5]);
  const P = Panel.layout(BB, { profile: 'jlcpcb', method: 'vcut', rows: 1, cols: 2, frame: 'none' }, B);
  assert.strictEqual(errs(P).length + warns(P).length, 0);
  assert.ok(P.findings.some(f => f.level === 'info' && /outside the board outline/.test(f.text)));
  // copper crossing the board edge is 0 mm from the score
  B.copper.push([59, 25, 61, 26]);
  assert.ok(errs(Panel.layout(BB, { profile: 'jlcpcb', method: 'vcut', rows: 1, cols: 2, frame: 'none' }, B)).some(f => /Copper 0 mm/.test(f.text)));
});
