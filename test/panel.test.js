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
