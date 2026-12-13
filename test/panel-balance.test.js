'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Panel = require('../www/panel.js');
const PB = require('../www/panel-balance.js');

const BB = [10, 20, 60, 50]; // a 50 × 30 mm board
const layout = (balance, opts) => Panel.layout(BB, Object.assign({ profile: 'jlcpcb', method: 'vcut', rows: 2, cols: 2, frame: 'tb', balance }, opts));
const zone = (patch) => Object.assign({ where: 'rails', pattern: 'dot', size: 1, pitchX: 3, pitchY: 3 }, patch);

test('balance is off by default and comes back with one zone', () => {
  assert.equal(PB.defaults().on, false);
  const n = PB.normalize({ on: true });
  assert.equal(n.on, true);
  assert.equal(n.zones.length, 1);
  assert.equal(n.zones[0].where, 'rails');
  assert.equal(n.zones[0].id, 'z0');
  const q = PB.normalize({ on: true, zones: [{ where: 'nowhere', pattern: 'star', size: -1, pitchX: 0, sides: 'x', angle: 450, rect: [9, 8, 2, 1] }] });
  assert.equal(q.zones[0].where, 'rails');
  assert.equal(q.zones[0].pattern, 'dot');
  assert.equal(q.zones[0].size, 0.2);
  assert.equal(q.zones[0].pitchX, 0.4);
  assert.equal(q.zones[0].sides, 'both');
  assert.equal(q.zones[0].angle, 90);
  assert.deepEqual(q.zones[0].rect, [2, 1, 9, 8], 'the rectangle corners are put in order');
  assert.equal(PB.normalize({ on: true, zones: [zone(), zone(), zone(), zone(), zone()] }).zones.length, 4, 'four zones at most');
});

test('off: nothing is placed, whatever the zones say', () => {
  const P = layout({ on: false, zones: [zone()] });
  assert.equal(P.balance.on, false);
  assert.equal(P.balance.features.length, 0);
});

test('rails: dots on both sides, inside the rails, clear of boards, scores and marks', () => {
  const P = layout({ on: true, zones: [zone()] });
  const B = P.balance;
  assert.ok(B.features.length > 40, 'a full rails zone gets a grid');
  assert.equal(B.counts.top, B.counts.bottom);
  assert.equal(B.features.length, B.counts.top + B.counts.bottom);
  const R = 0.5, clear = 0.5, sc = Math.max(clear, P.rules.vcutCopper);
  for (const f of B.features) {
    assert.ok(P.rails.some(q => f.x >= q[0] + 1 && f.x <= q[2] - 1 && f.y >= q[1] + 1 && f.y <= q[3] - 1), 'inside a rail, with its margin');
    for (const b of P.boards) assert.ok(Math.hypot(Math.max(b.bb[0] - f.x, 0, f.x - b.bb[2]), Math.max(b.bb[1] - f.y, 0, f.y - b.bb[3])) >= R + clear, 'clear of every board');
    for (const v of P.vscores) {
      const d = v.axis === 'x' ? Math.abs(f.x - v.at) : Math.abs(f.y - v.at);
      assert.ok(d >= R + sc - 1e-9, 'clear of a score line');
    }
    for (const q of P.marks.fids) assert.ok(Math.hypot(f.x - q.x, f.y - q.y) >= R + P.marks.params.fid.clear / 2, 'outside the fiducial clear area');
    for (const q of P.marks.tools) assert.ok(Math.hypot(f.x - q.x, f.y - q.y) >= R + P.marks.params.tool.d / 2, 'outside a tooling hole');
  }
});

test('the patterns: dots have no outline, the rest a polygon, and the areas follow', () => {
  assert.equal(PB.outline('dot', 10, 10, 1, 0), null);
  assert.equal(PB.outline('square', 0, 0, 2, 0).length, 8);
  assert.equal(PB.outline('diamond', 0, 0, 2, 0).length, 8);
  assert.equal(PB.outline('cross', 0, 0, 2, 0).length, 24);
  assert.equal(PB.outline('hex', 0, 0, 2, 0).length, 12);
  // turning a square is the same shape; a diamond is that square a quarter turn on
  const key = p => { const q = []; for (let i = 0; i < p.length; i += 2) q.push(p[i].toFixed(6) + ',' + p[i + 1].toFixed(6)); return q.sort(); };
  assert.deepEqual(key(PB.outline('square', 0, 0, 2, 30)), key(PB.outline('square', 0, 0, 2, 120)), 'turning a square leaves the same shape');
  assert.ok(Math.abs(PB.areaOf('dot', 1) - Math.PI / 4) < 1e-9);
  assert.ok(Math.abs(PB.areaOf('square', 1) - 1) < 1e-9);
  assert.ok(Math.abs(PB.areaOf('cross', 1) - 5 / 9) < 1e-9);
  assert.ok(Math.abs(PB.areaOf('hex', 1) - 3 * Math.sqrt(3) / 8) < 1e-9);
  // every shape sits within its bounding radius
  for (const pat of ['square', 'diamond', 'cross', 'hex']) {
    const p = PB.outline(pat, 0, 0, 2, 0), r = PB.radiusOf(pat, 2);
    for (let i = 0; i < p.length; i += 2) assert.ok(Math.hypot(p[i], p[i + 1]) <= r + 1e-9, pat + ' within its radius');
  }
});

test('a rectangle zone stays inside it, and two zones do not overlap', () => {
  const one = zone({ where: 'area', rect: [20, 1, 80, 5], pattern: 'square', size: 1, pitchX: 2.5, pitchY: 2.5 });
  let P = layout({ on: true, zones: [one] });
  assert.ok(P.balance.features.length > 20);
  for (const f of P.balance.features) assert.ok(f.x >= 20 && f.x <= 80 && f.y >= 1 && f.y <= 5, 'inside the rectangle');
  const a = P.balance.features.length;
  // a second zone over the same box keeps clear of the first
  P = layout({ on: true, zones: [one, Object.assign({}, one, { pattern: 'dot', pitchX: 5, pitchY: 5, clearance: 0.05 })] });
  const second = P.balance.features.filter(f => f.zone === 1);
  assert.ok(second.length > 0);
  for (const f of second) for (const g of P.balance.features.filter(q => q.zone === 0)) assert.ok(Math.hypot(f.x - g.x, f.y - g.y) >= f.r + g.r + 0.4 - 1e-9, 'zones keep apart');
  assert.ok(P.balance.features.length > a, 'the second zone adds its own');
});

test('sides: top only, inner, and a mask opening is the caller\'s choice', () => {
  let P = layout({ on: true, zones: [zone({ sides: 'top' })] });
  assert.equal(P.balance.counts.bottom, 0);
  assert.equal(P.balance.counts.top, P.balance.features.length);
  P = layout({ on: true, zones: [zone({ sides: 'inner' })] });
  assert.equal(P.balance.counts.inner, P.balance.features.length);
  assert.ok(P.balance.features.every(f => f.side === 'inner'));
  P = layout({ on: true, zones: [zone({ mask: true, pattern: 'square' })] });
  assert.ok(P.balance.features.every(f => f.shape === 'square' && Array.isArray(f.pts)));
});

test('features are on a pitch and do not touch each other', () => {
  const P = layout({ on: true, zones: [zone({ where: 'panel', size: 1, pitchX: 3, pitchY: 3, clearance: 0.5 })] });
  assert.ok(P.balance.features.length > 100);
  const top = P.balance.features.filter(f => f.side === 'top');
  for (const f of top) for (const g of top) if (f !== g) assert.ok(Math.hypot(f.x - g.x, f.y - g.y) >= 1 - 1e-9, 'no two features overlap');
  const xs = new Set(top.filter(f => Math.abs(f.y - top[0].y) < 1e-6).map(f => f.x));
  assert.ok(xs.size > 2);
});

test('a milled panel keeps the thieving clear of its true outline', () => {
  // an L-shaped board: the cut line is the outline, not the box
  const pl = [0, 0, 50, 0, 50, 20, 20, 20, 20, 30, 0, 30, 0, 0];
  pl.closed = true;
  const outline = [pl];
  const P = Panel.layout([0, 0, 50, 30], { profile: 'jlcpcb', method: 'milling', rows: 1, cols: 1, frame: 'frame', balance: { on: true, zones: [zone({ where: 'panel', pattern: 'dot', size: 0.8, pitchX: 2, pitchY: 2, clearance: 0.4, margin: 0.8 })] } }, { outline });
  assert.ok(P.balance.features.length > 0);
  // the notch (board x 20…50, y 20…30) is free panel: it holds features
  const inv = Panel.invert(P.boards[0].m);
  const inBoard = f => Panel.apply(inv, f.x, f.y);
  assert.ok(P.balance.features.some(f => { const [x, y] = inBoard(f); return x > 20 && y > 20; }), 'the free notch is used');
  const inL = (x, y) => (x >= 0 && x <= 50 && y >= 0 && y <= 20) || (x >= 0 && x <= 20 && y >= 0 && y <= 30);
  for (const f of P.balance.features) { const [x, y] = inBoard(f); assert.ok(!inL(x, y), 'nothing on the L-shaped board'); }
});

test('boards: features go in the free areas of the board, clear of its copper and drills', () => {
  // a 40 × 30 board with a copper disc of radius 8 at its centre and a drill at (8, 8)
  const board = {
    copper: [], drills: [{ x: 8, y: 8, d: 2 }],
    copperDist: (x, y) => Math.max(0, Math.hypot(x - 20, y - 15) - 8),
  };
  const P = Panel.layout([0, 0, 40, 30], { profile: 'jlcpcb', method: 'vcut', rows: 1, cols: 1, frame: 'none', balance: { on: true, zones: [{ where: 'boards', pattern: 'dot', size: 1, pitchX: 2.5, pitchY: 2.5, clearance: 0.5, margin: 0.5 }] } }, board);
  assert.equal(P.balance.boardFree, true);
  assert.ok(P.balance.features.length > 20, 'the free corners are used');
  for (const f of P.balance.features) {
    assert.ok(f.x > 0 && f.x < 40 && f.y > 0 && f.y < 30, 'inside the board');
    assert.ok(Math.hypot(f.x - 20, f.y - 15) >= 8 + 0.5 + 0.5, 'clear of the copper disc');
    assert.ok(Math.hypot(f.x - 8, f.y - 8) >= 1 + 0.5 + 0.5, 'clear of the drill');
  }
  // without board copper data the zone cannot place anything, and says so
  const Q = Panel.layout([0, 0, 40, 30], { profile: 'jlcpcb', method: 'vcut', rows: 1, cols: 1, frame: 'none', balance: { on: true, zones: [{ where: 'boards', pattern: 'dot', size: 1, pitchX: 2.5, pitchY: 2.5 }] } }, { copper: [] });
  assert.equal(Q.balance.features.length, 0);
  assert.match(Q.balance.zones[0].why, /copper is not available/);
});

test('rail texts do not block the thieving (copper under the silkscreen is fine)', () => {
  const texts = [{ text: 'ARDUINO UNO R3 · 4 BOARDS · 2026-12-13', side: 'top', size: 1.5, rail: 'l', align: 'c' },
    { text: 'ARDUINO UNO R3 · 4 BOARDS · 2026-12-13', side: 'top', size: 1.5, rail: 'r', align: 'c' }];
  const P = Panel.layout([0, 0, 68.58, 53.34], { profile: 'jlcpcb', method: 'vcut', rows: 2, cols: 2, frame: 'lr', texts, balance: { on: true, zones: [{ where: 'rails', pattern: 'dot', size: 1, pitchX: 2.5, pitchY: 2.5 }] } }, { copper: [] });
  assert.ok(P.balance.features.length > 50, 'the rails are used although both carry a text');
  for (const f of P.balance.features) assert.ok(P.rails.some(q => f.x >= q[0] && f.x <= q[2] && f.y >= q[1] && f.y <= q[3]));
});
