'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Panel = require('../www/panel.js');

const BB = [10, 20, 60, 50]; // a 50 x 30 mm board, off origin
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} vs ${b}`);

test('V-cut grid with top and bottom rails', () => {
  const P = Panel.layout(BB, { profile: 'jlcpcb', method: 'vcut', rows: 2, cols: 3, frame: 'tb' });
  near(P.w, 150, 'width: 3 boards, no gaps, no side rails');
  near(P.h, 2 * 30 + 2 * 6, 'height: 2 boards + two 6 mm rails (5 mm widened to fit the fiducials)');
  assert.strictEqual(P.boards.length, 6);
  assert.deepStrictEqual(P.boards[0].bb.map(n => +n.toFixed(9)), [0, 6, 50, 36]);
  assert.deepStrictEqual(P.boards[5].bb.map(n => +n.toFixed(9)), [100, 36, 150, 66]);
  assert.strictEqual(P.rails.length, 2);
  assert.deepStrictEqual(P.rails[1], [0, 66, 150, 72]);
});

test('milling adds gaps between boards and a routed slot to the rails', () => {
  const P = Panel.layout(BB, { profile: 'jlcpcb', method: 'milling', rows: 1, cols: 2, frame: 'frame' });
  // side rails 5, top and bottom 6 (they carry the fiducials), slot 2 on each side, gap 2 between the boards
  near(P.w, 5 + 2 + 50 + 2 + 50 + 2 + 5, 'width');
  near(P.h, 6 + 2 + 30 + 2 + 6, 'height');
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

test('rotation patterns: rows, columns, checkerboard', () => {
  const rots = pattern => Panel.layout(BB, { rows: 2, cols: 2, rot: 90, pattern, frame: 'none' }).boards.map(b => b.rot);
  // boards run row by row from the bottom left
  assert.deepStrictEqual(rots('rows'), [90, 90, 270, 270]);
  assert.deepStrictEqual(rots('cols'), [90, 270, 90, 270]);
  assert.deepStrictEqual(rots('checker'), [90, 270, 270, 90]);
  assert.deepStrictEqual(rots('none'), [90, 90, 90, 90]);
  assert.strictEqual(Panel.normalize({ pattern: 'bogus' }).pattern, 'none');
  assert.strictEqual(Panel.normalize({ altRot: true, pattern: 'cols' }).pattern, 'cols', 'an explicit pattern wins over the old checkbox');
});

test('row, column and copy turns add up', () => {
  let s = Panel.normalize({ rows: 2, cols: 3, rot: 0, pattern: 'rows', frame: 'none' });
  s = Panel.editTurn(s, 'row', '0', 180);
  s = Panel.editTurn(s, 'col', '2', 180);
  s = Panel.editTurn(s, 'cell', '1_1', 180);
  const P = Panel.layout(BB, s);
  assert.deepStrictEqual(P.boards.map(b => b.rot), [180, 180, 0, 180, 0, 0]);
  assert.ok(P.uniform, 'half turns keep every cell the same');
  // turning back to 0 removes the entry; reset clears everything
  assert.deepStrictEqual(Panel.editTurn(s, 'row', '0', 360).rowRot, {});
  const r = Panel.editTurn(s, 'reset');
  assert.deepStrictEqual([r.pattern, r.rowRot, r.colRot, r.cellRot], ['none', {}, {}, {}]);
  // junk from storage is dropped
  const n = Panel.normalize({ rowRot: { 0: 45, 1: 90, x: 90 }, cellRot: { '1_2': 270, '1-2': 90 } });
  assert.deepStrictEqual([n.rowRot, n.cellRot], [{ 1: 90 }, { '1_2': 270 }]);
});

test('a copy turned a quarter widens its column and raises its row', () => {
  // 50 x 30 board; copy (row 0, col 1) stands up: 30 wide, 50 tall
  const P = Panel.layout(BB, { method: 'vcut', rows: 2, cols: 2, frame: 'none', cellRot: { '0_1': 90 } });
  assert.ok(!P.uniform);
  assert.deepStrictEqual(P.cols.map(c => c.map(n => +n.toFixed(9))), [[0, 50], [50, 100]]);
  assert.deepStrictEqual(P.rows.map(c => c.map(n => +n.toFixed(9))), [[0, 50], [50, 80]]);
  near(P.w, 100, 'w'); near(P.h, 80, 'h');
  // the standing copy is centred in its 50 x 50 cell
  assert.deepStrictEqual(P.boards[1].bb.map(n => +n.toFixed(9)), [60, 0, 90, 50]);
  // and the lying one beside it in the middle of the tall row
  assert.deepStrictEqual(P.boards[0].bb.map(n => +n.toFixed(9)), [0, 10, 50, 40]);
  // scores stay on the cell edges: the two copies smaller than their cell are routed free on the set-back sides
  const routed = P.findings.filter(f => f.level === 'info' && /router cuts it free/.test(f.text));
  assert.deepStrictEqual(routed.map(f => f.text.match(/Copy (\d+)/)[1]), ['1', '2']);
  assert.ok(!P.findings.some(f => /does not reach the scores/.test(f.text)));
  // copy 1 lies 0..50 in a 50-tall row: slots 1 mm (the bit's radius) above and below it
  const ys = P.routes.slots.filter(q => q.copy === 0).map(q => +q.pts[1].toFixed(3)).sort((a, b) => a - b);
  assert.deepStrictEqual(ys, [9, 41]);
  // with those slots removed, the copy is not cut free there
  const Q = Panel.layout(BB, { method: 'vcut', rows: 2, cols: 2, frame: 'none', cellRot: { '0_1': 90 }, redit: { s0_0_0: 'off' } });
  assert.ok(Q.findings.some(f => f.level === 'error' && /Copy 1 .*does not reach the scores/.test(f.text)));
  // copy edges are snap targets
  assert.ok(Panel.scoreTargets(P, 'x').includes(60) && Panel.scoreTargets(P, 'y').includes(10));
});

test('milled panel with mixed turns: every copy held, tabs on the shared stretch', () => {
  const P = Panel.layout(BB, { method: 'milling', rows: 1, cols: 2, frame: 'tb', cellRot: { '0_1': 90 } });
  assert.ok(!P.findings.some(f => /held by no tab/.test(f.text)), JSON.stringify(P.findings));
  const between = P.mill.tabs.filter(t => t.dir === 'R' && t.b === 1);
  assert.ok(between.length >= 1);
  // the lying copy is 30 tall, the standing one 50: tabs stay within the 30 mm they share
  const A = P.boards[0].bb;
  for (const t of between) assert.ok(t.v - t.w / 2 >= A[1] - 1e-9 && t.v + t.w / 2 <= A[3] + 1e-9, `tab at ${t.v}`);
  assert.ok(P.findings.some(f => /bridges/.test(f.text)), 'the wide slot to the standing copy is reported');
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
  assert.deepStrictEqual(ys, [6, 36, 66], 'bottom rail, between the rows, top rail');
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

test('rectangularity: edges off the scores are routed; what the bit cannot reach is reported', () => {
  const run = (ring, extra) => { ring.closed = true; return Panel.layout(BB, Object.assign({ method: 'vcut', rows: 1, cols: 2, frame: 'none' }, extra), { copper: [], outline: [ring] }); };
  const square = run([10, 20, 60, 20, 60, 50, 10, 50]);
  assert.ok(!square.findings.some(f => /edge/.test(f.text)), 'square board: nothing');
  assert.strictEqual(square.routes.slots.length, 0, 'square board: no slots');
  // 1 mm chamfers on all corners: the outer ones are routed from outside the panel, the two V-notches where the copies meet are too tight
  const ch = run([11, 20, 59, 20, 60, 21, 60, 49, 59, 50, 11, 50, 10, 49, 10, 21]);
  assert.ok(ch.findings.some(f => f.level === 'warn' && /too tight/.test(f.text)));
  assert.ok(ch.routes.slots.length >= 4);
  // a 10 x 5 mm notch in the right edge, on the score between the copies: routed along its three sides, the bit's radius inside
  const notch = run([10, 20, 60, 20, 60, 30, 55, 30, 55, 40, 60, 40, 60, 50, 10, 50]);
  const nq = notch.routes.slots.filter(q => q.copy === 0);
  assert.strictEqual(nq.length, 1);
  const xs = nq[0].pts.filter((_, i) => i % 2 === 0), ys = nq[0].pts.filter((_, i) => i % 2 === 1);
  const close = (a, b, m) => assert.ok(Math.abs(a - b) < 1e-3, m + ': ' + a);
  close(Math.min(...xs), 46, 'slot centre 1 mm off the notch bottom'); close(Math.min(...ys), 11, 'and off its lower wall'); close(Math.max(...ys), 19, 'and its upper wall');
  // the notch walls end on the score between the copies, so the slot may run
  // into the score's own groove (25 deg, 0.53 mm web of 1.6 mm: 0.12 mm) but no further
  assert.ok(Math.max(...xs) > 49, 'it reaches the score line: ' + Math.max(...xs));
  assert.ok(Math.max(...xs) <= 49 + 0.13, 'but no further than the score takes away: ' + Math.max(...xs));
  assert.ok(!notch.findings.some(f => f.level !== 'info' && /edge|slot/.test(f.text)));
  // a long, shallow notch whose mouth is the score: the slot must run its whole
  // length, not be trimmed by the 0.01 mm clearance to the next copy
  const long = [10, 20, 60, 20, 60, 25, 58, 25, 58, 45, 60, 45, 60, 50, 10, 50]; long.closed = true;
  const L = Panel.layout(BB, { method: 'vcut', rows: 1, cols: 2, frame: 'none' }, { copper: [], outline: [long] });
  const lq = L.routes.slots.filter(q => q.copy === 0);
  assert.strictEqual(lq.length, 1, 'one slot for the long notch');
  const lx = lq[0].pts.filter((_, i) => i % 2 === 0), ly = lq[0].pts.filter((_, i) => i % 2 === 1);
  close(Math.min(...lx), 49, 'slot centre 1 mm off the notch back wall');
  assert.ok(Math.max(...ly) - Math.min(...ly) >= 18, 'the slot runs the notch length, not just its ends');
  assert.ok(Math.max(...lx) > 49, 'the bit reaches the score');
  assert.strictEqual(L.routes.gaps.length, 0, 'no c-scored strip left along the score');
  assert.ok(!L.findings.some(f => f.level !== 'info' && /cannot be reached|stays joined/.test(f.text)));
  // a notch narrower than the bit: reported, not routed
  const slit = run([10, 20, 60, 20, 60, 34, 52, 34, 52, 35.5, 60, 35.5, 60, 50, 10, 50]);
  assert.ok(slit.findings.some(f => f.level === 'warn' && /cannot be reached/.test(f.text)));
  // a 1 mm bit fits it
  const fine = run([10, 20, 60, 20, 60, 34, 52, 34, 52, 35.5, 60, 35.5, 60, 50, 10, 50], { rout: { bit: 1 } });
  assert.ok(!fine.findings.some(f => /cannot be reached/.test(f.text)), 'a 1 mm bit fits a 1.5 mm slit');
  assert.ok(fine.findings.some(f => f.level === 'warn' && /bit 1 mm is below/.test(f.text)), 'JLCPCB routes 1.2 mm and up');
});

test('router slots: hand slots, removing automatic ones, marks in the way', () => {
  const ring = [10, 20, 60, 20, 60, 50, 40, 50, 40, 45, 30, 45, 30, 50, 10, 50]; ring.closed = true;
  const B = { copper: [], outline: [ring] };
  const S0 = { method: 'vcut', rows: 1, cols: 2, frame: 'tb', rail: { t: 8, b: 8 } };
  const P = Panel.layout(BB, S0, B);
  // one notch per copy, opening onto the top rail: the slots run up into the rail
  assert.strictEqual(P.routes.slots.length, 2);
  assert.ok(P.routes.slots.every(q => q.auto && Math.max(...q.pts.filter((_, i) => i % 2)) >= 38 - 1e-6));
  let s = Panel.editRoute(S0, 's0_0_0', 'toggle');
  assert.deepStrictEqual(s.redit, { s0_0_0: 'off' });
  let Q = Panel.layout(BB, s, B);
  assert.ok(Q.routes.slots.find(q => q.id === 's0_0_0').off);
  assert.ok(Q.findings.some(f => f.level === 'warn' && /1 automatic router slot removed/.test(f.text)));
  assert.deepStrictEqual(Panel.editRoute(s, 's0_0_0', 'toggle').redit, {});
  // a hand slot on the bottom rail is fine; one across a copy is an error
  s = Panel.addRoute(S0, { x0: 10, y0: 4, x1: 30, y1: 4 });
  assert.strictEqual(Panel.layout(BB, s, B).findings.filter(f => /slot/.test(f.text) && f.level === 'error').length, 0);
  s = Panel.addRoute(s, { x0: 45, y0: 10, x1: 55, y1: 10 });
  Q = Panel.layout(BB, s, B);
  assert.deepStrictEqual(Q.routes.slots.filter(q => !q.auto).map(q => q.id), ['h0', 'h1']);
  assert.ok(Q.findings.some(f => f.level === 'error' && /slot \(45, 10\)–\(55, 10\) cuts into copy 1/.test(f.text)) && Q.findings.some(f => /cuts into copy 2/.test(f.text)));
  // moved by typing, then removed
  s = Panel.editRoute(s, 'h1', { x0: 45, y0: 2, x1: 55, y1: 2 });
  assert.deepStrictEqual(s.routAdd[1], { x0: 45, y0: 2, x1: 55, y1: 2 });
  assert.ok(Panel.layout(BB, s, B).findings.some(f => /tooling hole/.test(f.text) && /router slot/.test(f.text)) === false);
  s = Panel.editRoute(s, 'h0', 'off');
  assert.deepStrictEqual(s.routAdd, [{ x0: 45, y0: 2, x1: 55, y1: 2 }]);
  // through a tooling hole (5 mm from the left, centred on the 8 mm rail)
  s = Panel.addRoute(S0, { x0: 2, y0: 4, x1: 8, y1: 4 });
  assert.ok(Panel.layout(BB, s, B).findings.some(f => f.level === 'warn' && /router slot passes 0 mm from the tooling hole at \(5, 4\)/.test(f.text)));
  // normalize keeps only valid entries; carry drops the edits but keeps the bit
  const n = Panel.normalize({ rout: { bit: 1.6 }, redit: { s0_0_0: 'off', bad: 'off', s1_1_1: 3 }, routAdd: [{ x0: 1, y0: 2, x1: 3, y1: 4 }, { x0: 'a' }] });
  assert.deepStrictEqual([n.rout.bit, n.rout.tools, n.rout.sectBits, n.redit, n.routAdd], [1.6, [1.2, 1.5, 2], {}, { s0_0_0: 'off' }, [{ x0: 1, y0: 2, x1: 3, y1: 4 }]]);
  const c = Panel.carry(n);
  assert.deepStrictEqual([c.rout.bit, c.rout.tools, c.rout.sectBits, c.redit, c.routAdd], [1.6, [1.2, 1.5, 2], {}, {}, []]);
  // the round cut-out drill tools: only true flags survive, and carry keeps them
  const h = Panel.normalize({ tool: { circles: false, tools: { '3.2': true, '4': false, nope: true, '99': true } } });
  assert.deepStrictEqual([h.tool.circles, h.tool.tools], [false, { '3.2': true }]);
  const hc = Panel.carry(h);
  assert.deepStrictEqual([hc.tool.circles, hc.tool.tools], [false, { '3.2': true }]);
  // milled panels have no router slots of this kind
  assert.strictEqual(Panel.layout(BB, Object.assign({}, S0, { method: 'milling' }), B).routes, null);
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
  // copper crossing the board edge is an error that says it crosses the score
  B.copper.push([59, 25, 61, 26]);
  assert.ok(errs(Panel.layout(BB, { profile: 'jlcpcb', method: 'vcut', rows: 1, cols: 2, frame: 'none' }, B)).some(f => /Copper crosses the score at x = 50 mm/.test(f.text)));
});

test('silkscreen crossing a score is flagged', () => {
  const ring = [10, 20, 60, 20, 60, 50, 10, 50]; ring.closed = true;
  const board = { bb: [10, 20, 60, 50], copper: [], outline: [ring], silk: [[57, 30, 63, 32]] };
  const P = Panel.layout(BB, { profile: 'jlcpcb', method: 'vcut', rows: 1, cols: 2, frame: 'none' }, board);
  const f = P.findings.filter(x => /Silkscreen crosses the score at x = 50 mm/.test(x.text));
  assert.strictEqual(f.length, 1);
  assert.strictEqual(f[0].level, 'warn');
  assert.match(f[0].text, /in copy 1:/);
  // silk drawn inside the board does not cross either score
  const inside = Panel.layout(BB, { profile: 'jlcpcb', method: 'vcut', rows: 1, cols: 2, frame: 'none' }, Object.assign({}, board, { silk: [[30, 30, 40, 32]] }));
  assert.ok(!inside.findings.some(x => /Silkscreen crosses/.test(x.text)));
});

// ---- fiducials, tooling holes, texts (P3) ----

test('fiducial detection: declared, geometric, and look-alikes rejected', () => {
  const pads = [
    { x: 5, y: 5, d: 1, side: 'top', fn: 'FiducialPad,Local', gap: 0.2 },  // declared: kept even with copper near
    { x: 20, y: 5, d: 1, side: 'top', gap: 1.2 },                          // lone pad, 2.4 mm opening, clear -> fiducial
    { x: 30, y: 5, d: 1, side: 'top', gap: 0.3 },                          // copper inside the opening
    { x: 40, y: 5, d: 1, side: 'top', gap: 2 },                            // test point: opening only 1.1x
    { x: 50, y: 5, d: 1.5, side: 'top', gap: 2 },                          // mounting pad: drilled
    { x: 60, y: 5, d: 4, side: 'top', gap: 5 },                            // too big
    { x: 70, y: 5, d: 1.5, side: 'bottom', gap: 1 },                       // part FID3 on the bottom
  ];
  const masks = [[5, 2], [20, 2.4], [30, 2.4], [40, 1.1], [50, 3], [60, 8]].map(([x, d]) => ({ x, y: 5, d, side: 'top' }));
  const r = Panel.findFiducials({ pads, masks, drills: [{ x: 50, y: 5, d: 0.8 }], pastes: [], hasMask: { top: true, bottom: false },
    parts: [{ ref: 'FID3', decal: 'FIDUCIAL1.5MM', x: 70, y: 5, side: 'bottom' }, { ref: 'FDX', x: 30, y: 5, side: 'top' }] });
  assert.deepStrictEqual(r.map(c => c.x).sort((a, b) => a - b), [5, 20, 70]);
  assert.ok(r.find(c => c.x === 5).declared && r.find(c => c.x === 70).declared && !r.find(c => c.x === 20).declared);
  assert.strictEqual(r.find(c => c.x === 20).mask, 2.4);
});

test('fiducials and tooling holes on the rails, asymmetric, clear of the boards', () => {
  const P = Panel.layout(BB, { profile: 'generic', method: 'vcut', rows: 2, cols: 3, frame: 'tb', rail: { t: 8, b: 8 } });
  const K = P.marks;
  assert.strictEqual(K.rails, 'tb');
  assert.strictEqual(K.tools.length, 4);
  assert.strictEqual(K.fids.length, 3);
  assert.strictEqual(Panel.symmetric(K.fids, P), null, 'three fiducials have no twin');
  for (const f of K.fids) assert.ok(f.y < 8 || f.y > P.h - 8, 'on a rail');
  assert.ok(!P.findings.some(f => /reaches into copy|cuts into copy|look the same/.test(f.text)), P.findings.map(f => f.text).join('\n'));
  // centre 5 mm from the edge, clear area 3 mm -> fits a 8 mm rail
  assert.ok(!P.findings.some(f => /from the panel edge/.test(f.text)));
  // 5 mm rails typed in: the edge distance cannot be met, the message names the rail that would fit
  const Q = Panel.layout(BB, { profile: 'generic', method: 'vcut', rows: 2, cols: 3, frame: 'tb', rail: { t: 5, b: 5 } });
  assert.ok(Q.findings.some(f => /from the panel edge/.test(f.text) && /rail of 6.5 mm/.test(f.text)));
});

test('default rails grow to fit the fiducials on every profile; typed widths and fiducial-free rails stay', () => {
  const PP = require('../www/panel-profiles.js');
  const tpl = { fiducial: { sides: ['top'], template: { d: 1, mask: 3.04 } }, copper: [], outline: [] };
  for (const { id } of PP.PROFILES) for (const b of [undefined, tpl]) for (const frame of ['tb', 'lr', 'frame']) {
    const P = Panel.layout(BB, { profile: id, method: 'vcut', rows: 2, cols: 3, frame }, b);
    const bad = P.findings.filter(f => /from the panel edge|runs off the panel/.test(f.text));
    assert.deepStrictEqual(bad, [], `${id} ${frame} ${b ? 'board template' : 'profile sizes'}`);
    const k = frame === 'lr' ? ['l', 'r'] : ['t', 'b'];
    for (const s of k) assert.ok(P.gaps.rail[s] >= P.rules.railWidth && Number.isInteger(P.gaps.rail[s]), 'whole mm, never narrower than the profile');
    if (frame === 'frame') { near(P.gaps.rail.l, P.rules.railWidth, 'side rails carry no fiducials'); near(P.gaps.rail.r, P.rules.railWidth, 'side rails'); }
  }
  assert.strictEqual(Panel.layout(BB, { profile: 'jlcpcb', frame: 'tb' }, tpl).gaps.rail.t, 6, 'JLCPCB: 3.85 + 3.04 / 2 -> 6');
  assert.strictEqual(Panel.layout(BB, { profile: 'generic', frame: 'tb' }).gaps.rail.t, 7, 'Generic: 5 + 3 / 2 -> 7');
  assert.strictEqual(Panel.layout(BB, { profile: 'generic', frame: 'tb', rail: { b: 5 } }).gaps.rail.b, 5, 'a typed width stays');
  assert.strictEqual(Panel.layout(BB, { profile: 'generic', frame: 'tb', fid: { sides: 'none' } }).gaps.rail.t, 5, 'no fiducials: the profile width');
});

test('a symmetric fiducial pattern is an error; moving one fixes it', () => {
  let s = { profile: 'generic', rows: 1, cols: 3, frame: 'tb', rail: { t: 8, b: 8 }, fid: { count: 4 } };
  let P = Panel.layout(BB, s);
  assert.ok(!P.findings.some(f => /look the same/.test(f.text)), 'the 4th is shifted');
  // move the 4th onto the symmetric spot
  const f0 = P.marks.fids.find(f => f.id === 'f0');
  s = Panel.editMark(s, 'f3', { x: P.w - f0.x, y: P.h - f0.y });
  P = Panel.layout(BB, s);
  assert.ok(P.findings.some(f => f.level === 'error' && /turned 180°/.test(f.text)));
  s = Panel.editMark(s, 'f3', 'off');
  P = Panel.layout(BB, s);
  assert.strictEqual(P.marks.fids.length, 3);
});

test('board fiducial as template, bottom side mirrors the top spots, texts', () => {
  const tpl = { template: { d: 1.5, mask: 3, clear: 4.5 } };
  const P = Panel.layout(BB, { profile: 'pcbway', rows: 1, cols: 2, frame: 'tb', rail: { t: 10, b: 10 }, fid: { sides: 'both' }, texts: [{ text: '{boards}x {panel_w} mm', rail: 'b', size: 1.5 }] }, { copper: [], outline: [], fiducial: tpl });
  assert.strictEqual(P.marks.params.fid.d, 1.5);
  assert.strictEqual(P.marks.fids.length, 6);
  const top = P.marks.fids.filter(f => f.side === 'top').map(f => [f.x, f.y]), bot = P.marks.fids.filter(f => f.side === 'bottom').map(f => [f.x, f.y]);
  assert.deepStrictEqual(top, bot);
  assert.ok(P.findings.some(f => f.level === 'info' && /1.5 mm \(as the board's own\)/.test(f.text)));
  assert.strictEqual(Panel.expandText('{boards}x {panel_w} mm', P), '2x 100 mm');
  assert.ok(!P.findings.some(f => /Text/.test(f.text)), P.findings.map(f => f.text).join('\n'));
  const N = Panel.layout(BB, { frame: 'none' });
  assert.strictEqual(N.marks.fids.length + N.marks.tools.length, 0);
  assert.ok(N.findings.some(f => /go on the rails/.test(f.text)));
});

test('rail text faces: condensed is shorter, wide is longer, bold is heavier, and all stay strokes', () => {
  const opts = (patch, text = 'AB12') => ({ profile: 'jlcpcb', frame: 'tb', rail: { t: 10, b: 10 }, fid: { sides: 'none' }, texts: [Object.assign({ text, rail: 'b', size: 2, align: 'l' }, patch)] });
  const run = patch => { const P = Panel.layout(BB, opts(patch), { copper: [], outline: [] }); const t = P.marks.texts[0]; return { t, st: Panel.textStrokes(t, P, '') }; };
  const pl = run({}), cn = run({ face: 'condensed' }), wd = run({ face: 'wide' }), bd = run({ face: 'bold' });
  const len = r => r.t.bb[2] - r.t.bb[0];
  assert.ok(len(cn) < len(pl) && len(pl) < len(wd), `lengths ${len(cn)} / ${len(pl)} / ${len(wd)}`);
  assert.ok(bd.st.w > 1.5 * pl.st.w, 'bold draws a heavier stroke');
  assert.ok(bd.st.lines.length === pl.st.lines.length, 'same strokes, only wider');
  assert.ok(bd.st.w < 0.5 * bd.t.size && bd.st.w > 0, 'stroke width stays well under the cap height');
  // an unknown face falls back to the plotter face rather than an empty text
  assert.strictEqual(len(run({ face: 'nonsense' })), len(pl));
});

test('a rail text can be nudged off its rail by a set offset, and its box follows', () => {
  const mk = patch => Panel.layout(BB, { profile: 'jlcpcb', frame: 'tb', rail: { t: 10, b: 10 }, fid: { sides: 'none' }, texts: [Object.assign({ text: 'AB', rail: 'b', size: 2, align: 'l' }, patch)] }, { copper: [], outline: [] }).marks.texts[0];
  const a = mk({}), b = mk({ ox: 1.25, oy: -0.5 }), c = mk({ ox: 0.5, oy: 2 });
  assert.ok(Math.abs(b.x - 1.25 - a.x) < 1e-9 && Math.abs(b.y + 0.5 - a.y) < 1e-9);
  assert.deepStrictEqual(b.bb.map(v => +v.toFixed(3)), [a.bb[0] + 1.25, a.bb[1] - 0.5, a.bb[2] + 1.25, a.bb[3] - 0.5].map(v => +v.toFixed(3)));
  // a rotated text (side rail) takes the same offsets in panel x/y
  const rot = patch => Panel.layout(BB, { profile: 'jlcpcb', frame: 'frame', fid: { sides: 'none' }, texts: [Object.assign({ text: 'AB', rail: 'l', size: 2, align: 'l' }, patch)] }, { copper: [], outline: [] }).marks.texts[0];
  const r = rot({ ox: 0.5, oy: 2 }), r0 = rot({});
  assert.ok(Math.abs(r.x - 0.5 - r0.x) < 1e-9 && Math.abs(r.y - 2 - r0.y) < 1e-9);
  // offsets survive normalisation, and are clamped to something sane
  const n = Panel.normalize({ texts: [{ text: 'AB', ox: 12.3456789, oy: -999 }] });
  assert.strictEqual(n.texts[0].ox, 12.346);
  assert.strictEqual(n.texts[0].oy, -200);
  assert.strictEqual(Panel.normalize({ texts: [{ text: 'AB' }] }).texts[0].ox, 0);
});

test('the rail text font draws the separators the app writes, and warns about what it cannot', () => {
  const opts = txt => ({ profile: 'pcbway', frame: 'tb', rail: { t: 10, b: 10 }, fid: { sides: 'none' }, texts: [{ text: txt, rail: 'b', size: 1.5, align: 'l' }] });
  // the default text the Text tab adds: {source} · {boards} boards · {date}
  const P = Panel.layout(BB, opts('{source} · {boards} boards · {date}'), { copper: [], outline: [] });
  assert.ok(!P.findings.some(f => /cannot draw/.test(f.text)), P.findings.map(f => f.text).join('\n'));
  assert.ok(Panel.GLYPH['·'].length && Panel.GLYPH['°'].length && Panel.GLYPH['Ø'].length);
  // a middle dot is its own glyph, not the '?' fallback
  const t = P.marks.texts[0], dot = Panel.textStrokes(Object.assign({}, t, { text: '·' }), P, ''), q = Panel.textStrokes(Object.assign({}, t, { text: '?' }), P, '');
  assert.notDeepStrictEqual(dot.lines, q.lines);
  assert.ok(dot.lines.length < q.lines.length);
  // anything else is named in a warning instead of silently becoming '?'
  const W = Panel.layout(BB, opts('PRICE € {boards}'), { copper: [], outline: [] });
  const w = W.findings.find(f => /cannot draw/.test(f.text));
  assert.ok(w && /U\+20AC/.test(w.text), W.findings.map(f => f.text).join('\n'));
});

test('a wide opening with copper near its rim: a copper-free ring one pad wide is enough', () => {
  const base = { drills: [], pastes: [], parts: [], hasMask: { top: true } };
  const find = (mask, gap) => Panel.findFiducials(Object.assign({ pads: [{ x: 0, y: 0, d: 1.016, side: 'top', gap }], masks: [{ x: 0, y: 0, d: mask, side: 'top' }] }, base));
  assert.strictEqual(find(4.37, 1.415).length, 1, 'Arduino Uno: 4.4 mm opening, copper 1.4 mm from the pad');
  assert.ok(/3.85 mm free of copper/.test(find(4.37, 1.415)[0].why));
  assert.strictEqual(find(4.37, 0.6).length, 0, 'copper too close');
  assert.strictEqual(find(1.12, 1.415).length, 0, 'mask opening not enlarged: a plain pad');
});

test('panel fiducial sides follow the board by default', () => {
  const run = sides => Panel.layout(BB, { rows: 1, cols: 2, frame: 'tb', rail: { t: 8, b: 8 } }, { copper: [], outline: [], fiducial: { template: null, sides } }).marks.params.fid.sides;
  assert.strictEqual(run(['bottom']), 'bottom');
  assert.strictEqual(run(['top', 'bottom']), 'both');
  assert.strictEqual(run([]), 'top');
});

test('fiducials go to typed panel coordinates', () => {
  let s = Panel.normalize({ rows: 2, cols: 2, frame: 'tb' });
  // an automatic one: a hand edit, both sides together
  s = Panel.moveMark(s, 'f1', { x: 42.12345, y: 3.3 });
  let P = Panel.layout(BB, s);
  const f1 = P.marks.fids.filter(f => f.id === 'f1');
  assert.ok(f1.length && f1.every(f => f.x === 42.123 && f.y === 3.3 && f.moved), JSON.stringify(f1));
  // an added one moves itself, not a hand edit
  s = Panel.normalize(Object.assign({}, s, { fidAdd: [{ x: 1, y: 1 }] }));
  s = Panel.moveMark(s, 'x0', { x: 80, y: 66 });
  assert.deepStrictEqual(s.fidAdd, [{ x: 80, y: 66 }]);
  assert.ok(!('x0' in s.medit));
  P = Panel.layout(BB, s);
  assert.ok(P.marks.fids.some(f => f.id === 'x0' && f.x === 80 && f.y === 66));
  // nonsense is ignored; an unknown added id too
  assert.deepStrictEqual(Panel.moveMark(s, 'f0', { x: 'a', y: 2 }).medit, s.medit);
  assert.deepStrictEqual(Panel.moveMark(s, 'x5', { x: 1, y: 2 }).fidAdd, s.fidAdd);
  // a typed spot on a board is still reported
  P = Panel.layout(BB, Panel.moveMark(s, 'f0', { x: 25, y: 20 }));
  assert.ok(P.findings.some(f => f.level === 'error' && /fiducial at \(25, 20\).*reaches into copy/.test(f.text)), JSON.stringify(P.findings.map(f => f.text)));
  // reset puts the automatic one back
  assert.ok(!('f1' in Panel.editMark(s, 'f1', 'reset').medit));
});

test('tooling holes go to typed panel coordinates', () => {
  let s = Panel.normalize({ rows: 2, cols: 2, frame: 'tb', tool: { count: 3 } });
  s = Panel.moveMark(s, 't2', { x: 12.5, y: 66.25 });
  const P = Panel.layout(BB, s), t2 = P.marks.tools.find(t => t.id === 't2');
  assert.ok(t2 && t2.x === 12.5 && t2.y === 66.25 && t2.moved, JSON.stringify(t2));
  assert.strictEqual(P.marks.tools.length, 3);
  // on top of another hole: reported
  const t1 = P.marks.tools.find(t => t.id === 't1');
  const O = Panel.layout(BB, Panel.moveMark(s, 't0', { x: t1.x + 1.5, y: t1.y }));
  assert.ok(O.findings.some(f => /Tooling holes at .* are 1.5 mm apart/.test(f.text)), JSON.stringify(O.findings.map(f => f.text)));
  // two fiducials with overlapping clear areas
  const F = Panel.layout(BB, Panel.moveMark(Panel.moveMark(s, 'f0', { x: 50, y: 2.5 }), 'f1', { x: 51, y: 2.5 }));
  assert.ok(F.findings.some(f => /Fiducials at \(50, 2.5\) and \(51, 2.5\) are 1 mm apart/.test(f.text)));
  // on a board: reported
  const Q = Panel.layout(BB, Panel.moveMark(s, 't0', { x: 25, y: 20 }));
  assert.ok(Q.findings.some(f => f.level === 'error' && /Tooling hole at \(25, 20\) cuts into copy/.test(f.text)));
});

test('router slots: hand-edited ends and hand slots clear the unmilled warnings', () => {
  // a 5 mm wide, 5 mm deep notch in the bottom edge; a 2 mm bit goes round it at r = 1
  const ring = [10, 20, 20, 20, 20, 25, 25, 25, 25, 20, 60, 20, 60, 50, 10, 50]; ring.closed = true;
  const B = { copper: [], outline: [ring] };
  const S = { profile: 'generic', method: 'vcut', rows: 1, cols: 1, frame: 'none', rout: { bit: 2 } };
  const P = Panel.layout(BB, S, B), q = P.routes.slots[0];
  // the slot runs on 0.5 mm past the panel edge at both ends (the default overrun)
  assert.deepStrictEqual(q.pts.map(v => +v.toFixed(6)), [11, -0.5, 11, 4, 14, 4, 14, -0.5]);
  assert.strictEqual(P.routes.gaps.length, 0, 'the automatic slot reaches the whole notch');
  const P0 = Panel.layout(BB, Object.assign({}, S, { rout: { bit: 2, overrun: 0 } }), B);
  assert.deepStrictEqual(P0.routes.slots[0].pts.map(v => +v.toFixed(6)), [11, 0, 11, 4, 14, 4, 14, 0], 'overrun 0: the slot stops at the edge');
  const P2 = Panel.layout(BB, Object.assign({}, S, { rout: { bit: 2, overrun: 0.8 } }), B);
  assert.deepStrictEqual(P2.routes.slots[0].pts.map(v => +v.toFixed(6)), [11, -0.8, 11, 4, 14, 4, 14, -0.8]);
  // a notch on the score between two copies: the overrun stops where the bit would touch the copy below
  const R2 = Panel.layout(BB, Object.assign({}, S, { rows: 2 }), B).routes.slots.find(x => x.copy === 1);
  const R20 = Panel.layout(BB, Object.assign({}, S, { rows: 2, rout: { bit: 2, overrun: 0 } }), B).routes.slots.find(x => x.copy === 1);
  assert.deepStrictEqual(R2.pts, R20.pts);
  // drag the first end up 3 mm: the slot is trimmed and the edge it no longer reaches is a warning
  const trim = Panel.editRoute(S, q.id, { a: [11, 3], b: [14, 0] });
  assert.deepStrictEqual(trim.routEnds[q.id], [11, 3, 14, 0]);
  const Q = Panel.layout(BB, trim, B);
  assert.deepStrictEqual(Q.routes.slots[0].pts.slice(0, 2), [11, 3]);
  assert.ok(Q.routes.gaps.length > 0);
  assert.ok(Q.findings.some(f => f.level === 'warn' && /stays joined to the panel/.test(f.text)));
  assert.ok(Q.findings.some(f => f.level === 'warn' && /Ø2 mm router bit/.test(f.text)));
  assert.deepStrictEqual(Panel.editRoute(trim, q.id, 'resetEnds').routEnds, {});
  // bad input is dropped, good input is rounded to the micrometre
  assert.deepStrictEqual(Panel.editRoute(S, q.id, { a: [NaN, 1], b: [2, 3] }).routEnds, {});
  assert.deepStrictEqual(Panel.editRoute(S, q.id, { a: [11.00049, 0], b: [14, 0] }).routEnds[q.id], [11, 0, 14, 0]);
  // remove the automatic slot, then cover the same path with three hand slots: no gap, no warning
  const manual = Panel.normalize(Object.assign({}, S, {
    redit: { [q.id]: 'off' },
    routAdd: [{ x0: 11, y0: 0, x1: 11, y1: 4 }, { x0: 11, y0: 4, x1: 14, y1: 4 }, { x0: 14, y0: 4, x1: 14, y1: 0 }],
  }));
  const M = Panel.layout(BB, manual, B);
  assert.strictEqual(M.routes.gaps.length, 0, 'the hand slots reach the whole notch');
  assert.ok(!M.findings.some(f => f.level === 'warn' && /removed|stays joined/.test(f.text)));
  // dragging an end across the board is an error
  const cut = Panel.editRoute(S, q.id, { a: [16, 0], b: [14, 0] });
  assert.ok(Panel.layout(BB, cut, B).findings.some(f => f.level === 'error' && /cuts into copy 1/.test(f.text)));
});

test('router sections: auto-route picks a bit per section, and a section bit can be changed', () => {
  // a 1.5 mm slit in the bottom edge: 2 mm cannot enter it, 1.5 mm fits
  const ring = [10, 20, 20, 20, 20, 25, 21.5, 25, 21.5, 20, 60, 20, 60, 50, 10, 50]; ring.closed = true;
  const B = { copper: [], outline: [ring] };
  const S = { profile: 'generic', method: 'vcut', rows: 1, cols: 1, frame: 'none', rout: { bit: 2, tools: [1.5, 2] } };
  const P = Panel.layout(BB, S, B);
  assert.ok(P.routes.gaps.length > 0, '2 mm leaves the slit');
  const R = Panel.autoRoute(BB, S, B);
  assert.ok(R.report && R.report.sections === 1, 'one route section');
  assert.equal(R.report.byBit[1.5], 1, 'the 1.5 mm bit fits the slit');
  const Q = Panel.layout(BB, R.settings, B);
  assert.deepStrictEqual(Q.routes.usedBits, [1.5]);
  assert.strictEqual(Q.routes.gaps.length, 0);
  // a hand-set bit changes the offset and the width of that section's slot
  const wider = Panel.layout(BB, Panel.editSectionBit(S, 'r0_0', 2), B);
  const narrow = Panel.layout(BB, Panel.editSectionBit(S, 'r0_0', 1.2), B);
  const minX = p => Math.min(...p.routes.slots.filter(q => !q.off).flatMap(q => q.pts.filter((_, i) => i % 2 === 0)));
  assert.ok(minX(narrow) < minX(wider), 'a smaller bit runs closer to the edge');
  assert.deepStrictEqual(narrow.routes.usedBits, [1.2]);
  // carry keeps the tool list but never another board's section bits
  const c = Panel.carry(R.settings);
  assert.deepStrictEqual([c.rout.bit, c.rout.tools, c.rout.sectBits], [2, [1.5, 2], {}]);
});

test('router slots: cut-outs in the board', () => {
  const circle = (cx, cy, r, n = 72) => { const p = []; for (let i = 0; i < n; i++) p.push(cx + r * Math.cos(-2 * Math.PI * i / n), cy + r * Math.sin(-2 * Math.PI * i / n)); p.closed = true; return p; };
  const outer = [10, 20, 60, 20, 60, 50, 10, 50]; outer.closed = true;
  const win = [30, 30, 30, 40, 45, 40, 45, 30]; win.closed = true; // a 15 x 10 window, clockwise
  const run = (loops, extra, drills) => Panel.layout(BB, Object.assign({ method: 'vcut', rows: 1, cols: 1, frame: 'none' }, extra), { copper: [], outline: loops, drills });
  // the window: one closed slot, the bit's radius inside it, corners mitred; no circle
  const W = run([outer, win]);
  assert.strictEqual(W.routes.slots.length, 1);
  assert.strictEqual(W.circles.length, 0, 'a rectangle is not a round cut-out');
  const p = W.routes.slots[0].pts, xs = p.filter((_, i) => i % 2 === 0), ys = p.filter((_, i) => i % 2);
  assert.deepStrictEqual([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)].map(v => +v.toFixed(6)), [21, 34, 11, 19]);
  assert.ok(Math.hypot(p[0] - p[p.length - 2], p[1] - p[p.length - 1]) < 1e-9, 'closed');
  assert.ok(!W.findings.some(f => f.level !== 'info' && /rout|bit|slot|edge/.test(f.text)));
  // a 3.2 mm exact circle: detected and drilled with a new tool, not routed
  const H = run([outer, circle(25, 35, 1.6)]);
  assert.strictEqual(H.routes.slots.length, 0);
  assert.deepStrictEqual(H.circles.map(c => [+c.x.toFixed(4), +c.y.toFixed(4), +c.d.toFixed(6)]), [[25, 35, 3.2]]);
  assert.deepStrictEqual(H.circleTools, [{ d: 3.2, plated: false }]);
  const [hx, hy] = Panel.apply(H.boards[0].m, 25, 35);
  assert.deepStrictEqual(H.holes.map(h => [+h.x.toFixed(4), +h.y.toFixed(4), h.d, h.plated]), [[+hx.toFixed(4), +hy.toFixed(4), 3.2, false]]);
  assert.ok(H.findings.some(f => /1 exact circular cut-out .* hole drilled on the panel/.test(f.text)));
  // the operator can keep routing it, or plate the new tool
  const H2 = run([outer, circle(25, 35, 1.6)], { tool: { circles: false } });
  assert.strictEqual(H2.routes.slots.length, 1);
  assert.strictEqual(H2.circles.length, 0);
  assert.strictEqual(H2.circlesFound.length, 1, 'the detection result is kept for the settings window');
  const hp = H2.routes.slots[0].pts;
  for (let i = 0; i < hp.length; i += 2) assert.ok(Math.abs(Math.hypot(hp[i] - 15, hp[i + 1] - 15) - 0.6) < 0.01, 'on the offset circle');
  const HP = run([outer, circle(25, 35, 1.6)], { tool: { tools: { '3.2': true } } });
  assert.deepStrictEqual(HP.circleTools, [{ d: 3.2, plated: true }]);
  assert.strictEqual(HP.holes[0].plated, true);
  // the same hole in the drill file: not routed and not drilled twice
  const D = run([outer, circle(25, 35, 1.6)], {}, [{ x: 25, y: 35, d: 3.2 }]);
  assert.strictEqual(D.routes.slots.length, 0);
  assert.strictEqual(D.circles.length, 0);
  assert.ok(D.findings.some(f => f.level === 'info' && /1 round cut-out .* drill file already makes/.test(f.text)));
  // a 1.5 mm exact circle with no drill: drilled too (it never needs the router bit)
  const S = run([outer, circle(25, 35, 0.75)]);
  assert.strictEqual(S.routes.slots.length, 0);
  assert.deepStrictEqual(S.circleTools, [{ d: 1.5, plated: false }]);
  assert.ok(!S.findings.some(f => /narrower than the Ø2 mm router bit/.test(f.text)));
  // an oval is not a circle either
  const oval = []; for (let i = 0; i < 72; i++) { const a = -i / 72 * 2 * Math.PI; oval.push(25 + 2.4 * Math.cos(a), 35 + 1.2 * Math.sin(a)); } oval.closed = true;
  assert.strictEqual(run([outer, oval]).circles.length, 0);
  // two circles of different diameters: a new tool for each, sorted
  const T = run([outer, circle(25, 35, 1.6), circle(15, 25, 1.0)]);
  assert.deepStrictEqual(T.circleTools, [{ d: 2, plated: false }, { d: 3.2, plated: false }]);
  assert.equal(T.holes.length, 2);
});

test('semicircular edge half-holes are drilled beside rails, not routed', () => {
  const pts = [0, 0];
  for (let i = 0; i <= 36; i++) { const a = -Math.PI / 2 + i / 36 * Math.PI; pts.push(2 * Math.cos(a), 15 + 2 * Math.sin(a)); }
  pts.push(0, 30, 40, 30, 40, 21);
  for (let i = 0; i <= 18; i++) { const a = Math.PI / 2 + i / 18 * Math.PI; pts.push(40 + Math.cos(a), 20 + Math.sin(a)); }
  pts.push(40, 0, 0, 0);
  const outer = pts.slice(); outer.closed = true;
  const B = { copper: [], outline: [outer], drills: [] };
  const run = s => Panel.layout([0, 0, 40, 30], Object.assign({ profile: 'generic', method: 'vcut' }, s), B);
  const P = run({ rows: 1, cols: 1, frame: 'lr' });
  assert.deepStrictEqual(P.edgeHolesFound.map(e => [e.side, +e.d.toFixed(6)]), [['l', 4], ['r', 2]]);
  assert.deepStrictEqual(P.circleTools, [{ d: 2, plated: false }, { d: 4, plated: false }]);
  assert.equal(P.edgeHits.length, 2);
  assert.equal(P.holes.length, 2);
  assert.equal(P.routes.slots.length, 0, 'the notches are drilled, not routed');
  assert.equal(P.routes.skipped.edgeHoles, 2);
  assert.ok(P.findings.some(f => /2 semicircular edge half-holes .* holes drilled on the panel/.test(f.text)));
  // only the outer edges of a 2-column panel can take the hole; the seam
  // boards have no matching notch, so those notches stay routed
  const Q = run({ rows: 1, cols: 2, frame: 'lr' });
  assert.equal(Q.edgeHits.length, 2);
  assert.equal(Q.edgeHolesGlobal.length, 0, 'the seam copy is not safe in every copy');
  assert.ok(Q.routes.slots.length >= 1);
  // a rail is not required: at the panel edge the other half is air
  const A = run({ rows: 1, cols: 1, frame: 'tb' });
  assert.equal(A.edgeHits.length, 2);
  assert.equal(A.edgeHolesGlobal.length, 2);
  // switching drilling off routes them again
  const S = run({ rows: 1, cols: 1, frame: 'lr', tool: { circles: false } });
  assert.equal(S.edgeHits.length, 0);
  assert.equal(S.routes.slots.length, 1);
  assert.ok(S.findings.some(f => /not drilled \(drilling round cut-outs is off\)/.test(f.text)));
});

test('the two copies either side of a seam share one edge half-hole', () => {
  const pts = [0, 0];
  for (let i = 0; i <= 36; i++) { const a = -Math.PI / 2 + i / 36 * Math.PI; pts.push(2 * Math.cos(a), 15 + 2 * Math.sin(a)); }
  pts.push(0, 30, 40, 30, 40, 17);
  for (let i = 0; i <= 36; i++) { const a = Math.PI / 2 + i / 36 * Math.PI; pts.push(40 + 2 * Math.cos(a), 15 + 2 * Math.sin(a)); }
  pts.push(40, 0, 0, 0);
  const outer = pts.slice(); outer.closed = true;
  const B = { copper: [], outline: [outer], drills: [] };
  const P = Panel.layout([0, 0, 40, 30], { profile: 'generic', method: 'vcut', rows: 1, cols: 2, frame: 'lr', rail: { l: 5, r: 5 } }, B);
  assert.equal(P.edgeHolesFound.length, 2);
  assert.equal(P.edgeHits.length, 4, 'two copies each side of the seam');
  assert.equal(P.holes.length, 3, 'left rail, shared seam, right rail');
  assert.equal(P.edgeHolesDrilled, 3);
  assert.deepStrictEqual(P.circleTools, [{ d: 4, plated: false }]);
  assert.deepStrictEqual(P.holes.map(h => +h.x.toFixed(3)).sort((a, b) => a - b), [5, 45, 85]);
});

test('a half-hole on a section that still has to be routed is skipped as a drill', () => {
  // left edge: straight, a 4 mm half-hole at y=12, then a step in to x=2:
  // the router must cut the notch + step as one section, so the hole is routed
  const pts = [0, 0, 0, 10];
  for (let i = 0; i <= 36; i++) { const a = -Math.PI / 2 + i / 36 * Math.PI; pts.push(2 * Math.cos(a), 12 + 2 * Math.sin(a)); }
  pts.push(0, 14, 2, 16, 2, 30, 40, 30, 40, 0, 0, 0);
  const outer = pts.slice(); outer.closed = true;
  const P = Panel.layout([0, 0, 40, 30], { profile: 'generic', method: 'vcut', rows: 1, cols: 1, frame: 'lr' }, { copper: [], outline: [outer], drills: [] });
  assert.equal(P.edgeHolesFound.length, 1);
  assert.equal(P.edgeHolesSkipped.size, 1);
  assert.equal(P.edgeHits.length, 0, 'not a drill hole');
  assert.equal(P.holes.length, 0);
  assert.equal(P.circleTools.length, 0);
  assert.equal(P.routes.slots.length, 1, 'the router cuts the connected section');
  assert.ok(P.findings.some(f => /skipped because the edge section it sits on is routed anyway/.test(f.text)));
});

test('a half-hole at a seam next to a routed section is skipped, not drilled', () => {
  // board: half-hole on the left edge, a 2 mm deep rectangular notch on the right
  // edge. In a 2-column panel the right copy's left half-hole sits in the left
  // copy's routed notch: skipping the drill avoids a drill/rout clash at the seam.
  const pts = [0, 0, 0, 14];
  for (let i = 0; i <= 18; i++) { const a = -Math.PI / 2 + i / 18 * Math.PI; pts.push(Math.cos(a), 15 + Math.sin(a)); }
  pts.push(0, 16, 0, 30, 40, 30, 40, 20, 38, 20, 38, 10, 40, 10, 40, 0, 0, 0);
  const outer = pts.slice(); outer.closed = true;
  const P = Panel.layout([0, 0, 40, 30], { profile: 'generic', method: 'vcut', rows: 1, cols: 2, frame: 'lr', rail: { l: 5, r: 5 } }, { copper: [], outline: [outer], drills: [] });
  assert.equal(P.edgeHolesFound.length, 1);
  assert.equal(P.holes.length, 1, 'only the rail-side copy is drilled');
  assert.deepStrictEqual(P.holes.map(h => +h.x.toFixed(3)), [5]);
  assert.equal(P.edgeHolesSkippedCount, 1, 'the seam copy is skipped');
  assert.ok(P.routes.slots.length >= 1, 'the notch section is routed');
  assert.ok(P.findings.some(f => /1 half-hole skipped because the edge section it sits on is routed anyway/.test(f.text)));
});

test('overhang: markings past the board edge into the next copy warn; off the panel is a note', () => {
  const board = { copper: [], outline: [], overhang: { l: 6.5, b: 0, r: 0.7, t: 0 } };
  const P = Panel.layout([0, 0, 40, 30], { profile: 'generic', method: 'vcut', rows: 1, cols: 3, frame: 'tb' }, board);
  const w = P.findings.filter(f => /reach past the board edge/.test(f.text));
  const warn = w.find(f => f.level === 'warn'), info = w.find(f => f.level === 'info');
  assert.ok(warn, 'a warning for the copies reaching into their neighbours');
  assert.match(warn.text, /left 6\.5 mm/);
  assert.match(warn.text, /copy 2 into copy 1/);
  assert.match(warn.text, /copy 3 into copy 2/);
  assert.doesNotMatch(warn.text, /right/); // 0.7 mm is silk on or just over the edge
  assert.doesNotMatch(warn.text, /copy 1 into copy 2/);
  assert.ok(info && /copies 1\b/.test(info.text), 'copy 1 hangs off the panel edge');
});

test('overhang: room enough (a wide gap and a rail) gives no finding; small pokes are ignored', () => {
  const wide = Panel.layout([0, 0, 40, 30], { profile: 'generic', method: 'milling', rows: 1, cols: 3, frame: 'frame', gapX: 8, gapY: 8, rail: { l: 10, r: 10, t: 10, b: 10 } }, { copper: [], outline: [], overhang: { l: 6.5, b: 0, r: 0, t: 0 } });
  assert.ok(!wide.findings.some(f => /reach past the board edge/.test(f.text)));
  const tiny = Panel.layout([0, 0, 40, 30], { profile: 'generic', method: 'vcut', rows: 1, cols: 3, frame: 'tb' }, { copper: [], outline: [], overhang: { l: 0.9, b: 0.9, r: 0.9, t: 0.9 } });
  assert.ok(!tiny.findings.some(f => /reach past the board edge/.test(f.text)));
  const none = Panel.layout([0, 0, 40, 30], { profile: 'generic', method: 'vcut', rows: 1, cols: 3, frame: 'tb' }, { copper: [], outline: [] });
  assert.ok(!none.findings.some(f => /reach past the board edge/.test(f.text)));
});

test('multi-board: normalize members, carry resets them', () => {
  const s = Panel.normalize({ members: [
    { id: 'a', design: 'd1', copies: 4, rot: 90, at: { x: 1.2345, y: -2 } },
    { design: 'd2', copies: 0 },
    { id: 'a', design: 'd3' },
    { design: '' }, null, 'x',
    { design: 'd4', copies: 1000, rot: 45 },
  ] });
  assert.deepStrictEqual(s.members.map(m => m.id), ['a', 'm1', 'm2', 'm3']);
  assert.deepStrictEqual(s.members.map(m => m.design), ['d1', 'd2', 'd3', 'd4']);
  assert.deepStrictEqual(s.members.map(m => m.copies), [4, 1, 1, 1000]);
  assert.strictEqual(Panel.normalize({ members: [{ design: 'big', copies: 50000 }] }).members[0].copies, 10000);
  assert.deepStrictEqual(s.members.map(m => m.rot), [90, 0, 0, 0]);
  assert.deepStrictEqual(s.members[0].at, { x: 1.2345, y: -2 });
  assert.strictEqual(s.members[1].at, null);
  assert.strictEqual(Panel.carry({ members: s.members, profile: 'generic' }).members.length, 0, 'carry drops the layout');
});

test('multi-board: prototype keys are never accepted as member ids or design references', () => {
  const s = Panel.normalize({ members: [
    { design: 'd1' },
    { id: '__proto__', design: 'd2' },
    { id: 'constructor', design: 'prototype' },
    { id: 'prototype', design: '__proto__' },
  ] });
  assert.deepEqual(s.members.map(m => m.id), ['m0', 'm1']);
  assert.deepEqual(s.members.map(m => m.design), ['d1', 'd2']);
  assert.equal({}.polluted, undefined);
});


test('multi-board: unresolvable members are pruned and a lone primary returns to its grid', () => {
  const s = Panel.normalize({ rows: 1, cols: 1, members: [
    { id: 'm0', design: 'primary', copies: 6, rot: 90 },
    { id: 'm1', design: 'd1', copies: 1 },
    { id: 'm2', design: 'd2', copies: 2 },
  ] });
  const boxes = { primary: [0, 0, 50, 30], d2: [0, 0, 20, 10] };
  // d1 is not open in this tab: it is dropped, d2 stays, the tab's board stays
  let R = Panel.pruneMembers(s, boxes);
  assert.deepStrictEqual(R.dropped, ['m1']);
  assert.strictEqual(R.collapsed, false);
  assert.deepStrictEqual(R.settings.members.map(m => [m.id, m.design]), [['m0', 'primary'], ['m2', 'd2']]);
  // only the primary is left: collapse to a plain near-square grid of its copies
  R = Panel.pruneMembers(s, { primary: [0, 0, 50, 30] });
  assert.deepStrictEqual(R.dropped, ['m1', 'm2']);
  assert.strictEqual(R.collapsed, true);
  assert.strictEqual(R.settings.members.length, 0);
  assert.deepStrictEqual([R.settings.cols, R.settings.rows, R.settings.rot], [3, 2, 90]);
  // nothing resolves (no primary box): a plain grid, never a member layout
  R = Panel.pruneMembers(s, {});
  assert.strictEqual(R.collapsed, true);
  assert.strictEqual(R.settings.members.length, 0);
  // an explicit fallback drops a still-valid mixed layout to the primary grid
  R = Panel.pruneMembers(s, boxes, { forceGrid: true });
  assert.strictEqual(R.collapsed, true);
  assert.strictEqual(R.settings.members.length, 0);
  assert.deepStrictEqual([R.settings.cols, R.settings.rows, R.settings.rot], [3, 2, 90]);
  // a layout with only a missing member design has no boards at all (the
  // empty panel the app guards against)
  const only = Panel.normalize({ members: [{ id: 'm0', design: 'd1' }] });
  const E = Panel.layout({ primary: [0, 0, 50, 30] }, only, { fid: { sides: 'none' } });
  assert.strictEqual(E.boards.length, 0, 'a member with no box leaves the panel empty');
  // while the pruned settings put the primary board's copies on a plain grid
  const G = Panel.layout([0, 0, 50, 30], Panel.pruneMembers(s, {}).settings, { fiducial: { sides: 'none' }, copper: [] });
  assert.ok(G.boards.length > 0);
});

test('multi-board: collapsing back to the primary keeps its grid shape, turn and copy count', () => {
  const boxes = { primary: [0, 0, 50, 30] };
  const drop = s => Panel.pruneMembers(Panel.normalize(s), boxes);
  const boards = R => Panel.layout([0, 0, 50, 30], R.settings, { fiducial: { sides: 'none' }, copper: [] }).boards.length;
  // a 10 x 2 grid turned 90° keeps its shape and turn when the extra board goes
  let R = drop({ cols: 10, rows: 2, rot: 90, members: [
    { id: 'm0', design: 'primary', copies: 20, rot: 90 }, { id: 'm1', design: 'd1', copies: 1 },
  ] });
  assert.strictEqual(R.collapsed, true);
  assert.deepStrictEqual([R.settings.cols, R.settings.rows, R.settings.rot], [10, 2, 90]);
  assert.strictEqual(boards(R), 20);
  // a copy count that no longer matches the old grid picks the exact factor pair closest to square
  R = drop({ cols: 1, rows: 1, members: [
    { id: 'm0', design: 'primary', copies: 60, rot: 0 }, { id: 'm1', design: 'd1', copies: 1 },
  ] });
  assert.deepStrictEqual([R.settings.cols, R.settings.rows], [10, 6]);
  // 100 copies is 10 x 10, not 50 x 2
  R = drop({ cols: 5, rows: 4, members: [
    { id: 'm0', design: 'primary', copies: 100, rot: 0 }, { id: 'm1', design: 'd1', copies: 1 },
  ] });
  assert.deepStrictEqual([R.settings.cols, R.settings.rows], [10, 10]);
  assert.strictEqual(boards(R), 100);
  // a prime above 50 keeps every copy in one row instead of rounding up to 100
  R = drop({ cols: 1, rows: 1, members: [
    { id: 'm0', design: 'primary', copies: 53, rot: 0 }, { id: 'm1', design: 'd1', copies: 1 },
  ] });
  assert.deepStrictEqual([R.settings.cols, R.settings.rows], [53, 1]);
  assert.strictEqual(boards(R), 53);
  // the grid accepts up to 100 columns and rows, clamped there
  assert.deepStrictEqual([Panel.normalize({ cols: 90, rows: 100 }).cols, Panel.normalize({ cols: 90, rows: 100 }).rows], [90, 100]);
  assert.deepStrictEqual([Panel.normalize({ cols: 250, rows: 250 }).cols, Panel.normalize({ cols: 250, rows: 250 }).rows], [100, 100]);
});

test('multi-board: a single-board grid over 100 copies keeps every copy when boards are mixed', () => {
  const bb = { primary: [0, 0, 50, 30], d1: [0, 0, 20, 10] };
  assert.strictEqual(Panel.MAX_COPIES, 10000);
  const s = Panel.normalize({ cols: 20, rows: 15, rot: 90 });
  // what adding a second board does to a 20 x 15 grid: the primary member gets
  // cols * rows copies instead of being clamped to 100
  const mixed = Panel.normalize(Object.assign({}, s, { members: [
    { id: 'm0', design: 'primary', copies: s.cols * s.rows, rot: s.rot },
    { id: 'm1', design: 'd1', copies: 1, rot: 0 },
  ] }));
  assert.strictEqual(mixed.members[0].copies, 300);
  const P = Panel.layout(bb, mixed, { fid: { sides: 'none' }, copper: [] });
  assert.strictEqual(P.boards.filter(b => b.design === 'primary').length, 300);
  // removing the extra board rebuilds the 20 x 15 grid at 90 deg, no count loss
  const R = Panel.pruneMembers(mixed, { primary: bb.primary });
  assert.strictEqual(R.collapsed, true);
  assert.deepStrictEqual([R.settings.members.length, R.settings.cols, R.settings.rows, R.settings.rot], [0, 20, 15, 90]);
  assert.strictEqual(Panel.layout(bb.primary, R.settings, { fid: { sides: 'none' }, copper: [] }).boards.length, 300);
  // the 100 x 100 ceiling survives the mixed round-trip too
  const big = Panel.normalize({ cols: 100, rows: 100, rot: 0, members: [
    { id: 'm0', design: 'primary', copies: 10000, rot: 0 }, { id: 'm1', design: 'd1' },
  ] });
  assert.strictEqual(big.members[0].copies, 10000);
  const BR = Panel.pruneMembers(big, { primary: bb.primary });
  assert.deepStrictEqual([BR.settings.cols, BR.settings.rows], [100, 100]);
  // a count no plain grid holds exactly (101 is prime, above the 100 limit)
  // stays a member layout instead of silently rounding up to 200 copies
  const odd = Panel.normalize({ cols: 1, rows: 1, members: [
    { id: 'm0', design: 'primary', copies: 101, rot: 0 }, { id: 'm1', design: 'missing' },
  ] });
  const OR = Panel.pruneMembers(odd, { primary: bb.primary });
  assert.strictEqual(OR.collapsed, false);
  assert.deepStrictEqual(OR.dropped, ['m1']);
  assert.deepStrictEqual(OR.settings.members.map(m => [m.design, m.copies]), [['primary', 101]]);
});

test('multi-board: auto-flow of mixed designs with copies and rotation', () => {
  const bb = { a: [0, 0, 40, 30], b: [0, 0, 25, 20] };
  const P = Panel.layout(bb, {
    profile: 'generic', method: 'vcut', frame: 'none', gapX: 0, gapY: 0, fid: { sides: 'none' },
    members: [{ id: 'm0', design: 'a', copies: 2, rot: 0 }, { id: 'm1', design: 'b', copies: 3, rot: 90 }],
  });
  near(P.w, 120, 'w'); near(P.h, 50, 'h');
  assert.strictEqual(P.boards.length, 5);
  assert.deepStrictEqual(P.members.map(m => [m.id, m.design, m.first, m.count, m.cols, m.rows]), [
    ['m0', 'a', 0, 2, 2, 1], ['m1', 'b', 2, 3, 2, 2],
  ]);
  assert.deepStrictEqual(P.boards.map(b => b.member), [0, 0, 1, 1, 1]);
  assert.deepStrictEqual(P.boards.map(b => [b.row, b.col, b.rot]), [[0, 0, 0], [0, 1, 0], [0, 0, 90], [0, 1, 90], [1, 0, 90]]);
  assert.deepStrictEqual(P.boards[0].bb.map(n => +n.toFixed(9)), [0, 0, 40, 30]);
  assert.deepStrictEqual(P.boards[1].bb.map(n => +n.toFixed(9)), [40, 0, 80, 30]);
  assert.deepStrictEqual(P.boards[2].bb.map(n => +n.toFixed(9)), [80, 0, 100, 25]);
  assert.deepStrictEqual(P.boards[4].bb.map(n => +n.toFixed(9)), [80, 25, 100, 50]);
  const [x, y] = Panel.apply(P.boards[2].m, 12.5, 10);
  near(x, 90, 'turned board centre x'); near(y, 12.5, 'turned board centre y');
  const [, ey] = Panel.apply(P.boards[2].m, 25, 10);
  near(ey, 25, '+x edge turns up');
  assert.deepStrictEqual(P.members[1].cell, { w: 20, h: 25 });
  assert.deepStrictEqual(P.array, [0, 0, 120, 50]);
});

test('multi-board: rails wrap every placed block, gaps between blocks', () => {
  const bb = { a: [0, 0, 40, 30], b: [0, 0, 25, 20] };
  const P = Panel.layout(bb, {
    profile: 'generic', method: 'vcut', frame: 'frame', gapX: 2, gapY: 3, fid: { sides: 'none' },
    rail: { t: 5, b: 5, l: 5, r: 5 },
    members: [{ id: 'm0', design: 'a' }, { id: 'm1', design: 'b' }],
  });
  near(P.w, 5 + 40 + 2 + 25 + 5, 'width');
  near(P.h, 5 + 30 + 5, 'height');
  assert.deepStrictEqual(P.rails, [[0, 0, 77, 5], [0, 35, 77, 40], [0, 5, 5, 35], [72, 5, 77, 35]]);
  assert.deepStrictEqual(P.boards[0].bb.map(n => +n.toFixed(9)), [5, 5, 45, 35]);
  assert.deepStrictEqual(P.boards[1].bb.map(n => +n.toFixed(9)), [47, 5, 72, 25]);
});

test('multi-board: explicit at places a block, the outline wraps the placed boxes', () => {
  const bb = { a: [0, 0, 40, 30], b: [0, 0, 25, 20] };
  const P = Panel.layout(bb, {
    profile: 'generic', method: 'vcut', frame: 'none', gapX: 2, gapY: 0, fid: { sides: 'none' },
    members: [{ id: 'm0', design: 'a', at: { x: 10, y: 20 } }, { id: 'm1', design: 'b' }],
  });
  // m0 at (10,20) spans x 10..50, y 20..50; m1 auto flows after it at x 52, y 0
  near(P.w, 67, 'content x 10..77 shifted to 0');
  near(P.h, 50, 'content y 0..50');
  assert.deepStrictEqual(P.boards[0].bb.map(n => +n.toFixed(9)), [0, 20, 40, 50]);
  assert.deepStrictEqual(P.boards[1].bb.map(n => +n.toFixed(9)), [42, 0, 67, 20]);
  assert.deepStrictEqual(P.array, [0, 0, 67, 50]);
  // the block origins in content coordinates are what drag placement edits
  assert.strictEqual(P.members[0].atX, 10);
  assert.strictEqual(P.members[0].atY, 20);
  assert.strictEqual(P.members[1].atX, 52);
  assert.strictEqual(P.members[1].atY, 0);
});

test('multi-board: missing design geometry is reported, not thrown', () => {
  const P = Panel.layout({}, {
    profile: 'generic', method: 'vcut', frame: 'none', fid: { sides: 'none' },
    members: [{ id: 'm0', design: 'nope' }],
  });
  assert.strictEqual(P.boards.length, 0);
  assert.strictEqual(P.members.length, 0);
  assert.ok(P.findings.some(f => f.level === 'error' && /Member m0 \(nope\): no board outline/.test(f.text)));
});

test('multi-board: empty members list keeps the legacy single-board layout identical', () => {
  const base = { profile: 'jlcpcb', method: 'vcut', rows: 2, cols: 3, frame: 'tb' };
  const A = Panel.layout(BB, base), B = Panel.layout(BB, Object.assign({}, base, { members: [] }));
  assert.strictEqual(A.w, B.w); assert.strictEqual(A.h, B.h);
  assert.deepStrictEqual(A.boards.map(b => [b.row, b.col, b.rot, b.bb]), B.boards.map(b => [b.row, b.col, b.rot, b.bb]));
  assert.deepStrictEqual(A.rails, B.rails);
});
