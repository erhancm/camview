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
  assert.equal(PB.normalize({ on: true, zones: [zone(), zone(), zone(), zone(), zone()] }).zones.length, 4, 'four zones at most');
  // the board-free-areas and rectangle options are gone: old settings fall back to the rails
  assert.equal(PB.normalize({ on: true, zones: [{ where: 'boards' }] }).zones[0].where, 'rails');
  assert.equal(PB.normalize({ on: true, zones: [{ where: 'area' }] }).zones[0].where, 'rails');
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

test('two zones on the rails keep apart', () => {
  const a = zone();
  let P = layout({ on: true, zones: [a] });
  const first = P.balance.features.length;
  assert.ok(first > 20);
  // a second zone over the rails with a wider pitch fills the spaces between
  P = layout({ on: true, zones: [a, Object.assign({}, a, { pattern: 'dot', pitchX: 5, pitchY: 5, clearance: 0.05 })] });
  const second = P.balance.features.filter(f => f.zone === 1);
  assert.ok(second.length > 0);
  for (const f of second) for (const g of P.balance.features.filter(q => q.zone === 0)) assert.ok(Math.hypot(f.x - g.x, f.y - g.y) >= f.r + g.r + 0.05 - 1e-9, 'zones keep apart');
  assert.ok(P.balance.features.length > first, 'the second zone adds its own');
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

test('mixed panels: balance zones keep clear of every board of every design', () => {
  const P = Panel.layout({ a: [0, 0, 40, 30], b: [0, 0, 25, 20] }, {
    profile: 'jlcpcb', method: 'vcut', frame: 'frame', gapX: 2, gapY: 2, fid: { sides: 'none' },
    members: [{ id: 'm0', design: 'a', copies: 2 }, { id: 'm1', design: 'b', copies: 1, rot: 90 }],
    balance: { on: true, zones: [zone({ where: 'panel', pattern: 'dot', size: 0.8, pitchX: 2, pitchY: 2, clearance: 0.4, margin: 0.8 })] },
  });
  assert.equal(P.members.length, 2);
  assert.ok(P.balance.on && P.balance.features.length > 50, 'the free panel gets features: ' + P.balance.features.length);
  assert.ok(P.balance.features.some(f => f.x > 42), 'features also go round the second design');
  for (const f of P.balance.features) for (const b of P.boards) {
    const d = Math.hypot(Math.max(b.bb[0] - f.x, 0, f.x - b.bb[2]), Math.max(b.bb[1] - f.y, 0, f.y - b.bb[3]));
    assert.ok(d >= 0.4 + 0.4 - 1e-9, 'clear of board ' + b.id + ' at ' + f.x + ',' + f.y);
  }
});

test('mixed milled panels: balance uses each member outline, not one shared geometry', () => {
  const PG = require('../www/panel-geom.js');
  const rectA = [[0, 0, 40, 0, 40, 30, 0, 30, 0, 0]];
  const notchB = [[0, 0, 25, 0, 25, 20, 0, 20, 0, 15, 3, 15, 3, 5, 0, 5, 0, 0]];
  const bdA = { bb: [0, 0, 40, 30], copper: [], outline: rectA, overhang: { l: 0, b: 0, r: 0, t: 0 } };
  const bdB = { bb: [0, 0, 25, 20], copper: [], outline: notchB, overhang: { l: 0, b: 0, r: 0, t: 0 } };
  const P = Panel.layout({ a: [0, 0, 40, 30], b: [0, 0, 25, 20] }, {
    profile: 'jlcpcb', method: 'milling', frame: 'frame', gapX: 2, gapY: 2, fid: { sides: 'none' },
    members: [{ id: 'm0', design: 'a', copies: 1 }, { id: 'm1', design: 'b', copies: 1 }],
    balance: { on: true, zones: [zone({ where: 'panel', pattern: 'dot', size: 0.8, pitchX: 2, pitchY: 2, clearance: 0.4, margin: 0.8 })] },
  }, { a: bdA, b: bdB });
  assert.ok(P.memberBoards && P.balance.features.length > 50, 'features placed: ' + P.balance.features.length);
  // every feature clears every board's own outline (not just its box)
  for (const f of P.balance.features) for (const b of P.boards) {
    const G = Panel.boardGeom(P, P.memberBoards[b.member]);
    assert.ok(PG.copyDist(G, Panel.invert(b.m), f.x, f.y, 100) >= 0.4 + 0.4 - 1e-9, 'clear of ' + b.id + ' outline at ' + f.x + ',' + f.y);
  }
  // the notch in member B is free panel and gets features: its own outline was used
  const b = P.boards.find(q => q.design === 'b'), inv = Panel.invert(b.m);
  assert.ok(P.balance.features.some(f => { const [x, y] = Panel.apply(inv, f.x, f.y); return x > 0.4 && x < 2.6 && y > 5.4 && y < 14.6; }), 'the notch of member B is filled');
});

test('new patterns and the fill target normalise; old saved settings keep working', () => {
  for (const p of ['tri', 'line', 'grid', 'zig', 'wave', 'honey', 'ring']) assert.ok(PB.PATTERNS[p], p);
  const q = PB.normalize({ on: true, zones: [{ pattern: 'grid', fill: 42 }] });
  assert.equal(q.zones[0].pattern, 'grid'); assert.equal(q.zones[0].fill, 42);
  assert.equal(PB.normalize({ on: true, zones: [{ pattern: 'dot', size: 1, pitchX: 3 }] }).zones[0].fill, 0, 'a saved zone without fill keeps its own pitch');
  assert.equal(PB.normalize({ on: true, zones: [{ fill: 500 }] }).zones[0].fill, 90);
  assert.equal(PB.normalize({ on: true, zones: [{ fill: 'x' }] }).zones[0].fill, 0);
});

test('triangles: outline, area, radius and alternating rows', () => {
  const p = PB.outline('tri', 0, 0, 2, 0);
  assert.equal(p.length, 6);
  assert.ok(Math.abs(PB.areaOf('tri', 2) - Math.sqrt(3)) < 1e-9);
  const r = PB.radiusOf('tri', 2);
  for (let i = 0; i < 6; i += 2) assert.ok(Math.hypot(p[i], p[i + 1]) <= r + 1e-9, 'within its radius');
  const up = PB.outline('tri', 0, 0, 2, 0), dn = PB.outline('tri', 0, 0, 2, 0, true);
  assert.ok(up[1] > 0 && dn[1] < 0, 'flip points it down');
  const P = layout({ on: true, zones: [zone({ where: 'panel', pattern: 'tri', size: 1.4, pitchX: 3, pitchY: 3 })] });
  const dir = new Set();
  for (const f of P.balance.features) if (f.side === 'top') dir.add(f.pts[1] > f.y ? 'up' : 'down');
  assert.deepEqual([...dir].sort(), ['down', 'up'], 'rows alternate pointing up and down');
});

test('fill %: the pitch is solved and the achieved % is reported', () => {
  const zs = [25, 50, 75].map(fill => {
    const P = layout({ on: true, zones: [zone({ where: 'panel', pattern: 'square', size: 0.8, fill })] });
    const z = P.balance.zones[0];
    assert.equal(z.target, fill);
    assert.ok(z.avail > 0 && z.fill > 0);
    assert.ok(Math.abs(z.fill - fill) <= 8, `target ${fill} got ${z.fill}`);
    assert.ok(Math.abs(PB.density('square', 0.8, z.pitchX, z.pitchY) - fill / 100) < 0.2, 'the pitch follows the density');
    return z;
  });
  assert.ok(zs[0].pitchX > zs[1].pitchX && zs[1].pitchX > zs[2].pitchX, 'a higher target packs the features closer');
  assert.ok(zs[2].fill > zs[1].fill && zs[1].fill > zs[0].fill, 'more copper placed');
  // the achieved % is the copper of one side over the zone's free area
  const P = layout({ on: true, zones: [zone({ where: 'panel', pattern: 'square', size: 0.8, fill: 50 })] });
  const z = P.balance.zones[0], top = P.balance.features.filter(f => f.side === 'top');
  assert.ok(Math.abs(top.length * PB.areaOf('square', 0.8) - z.area / 2) < 0.5);
  assert.ok(Math.abs(z.fill - (z.area / 2) / z.avail * 100) < 0.2);
  // unreachable targets top out and say so: a dot's bounding circle caps its fill
  const Q = layout({ on: true, zones: [zone({ where: 'panel', pattern: 'dot', size: 0.8, fill: 85 })] });
  assert.ok(Q.balance.findings.some(f => f.level === 'warn' && /asks for 85% fill/.test(f.text)));
  assert.ok(Q.balance.zones[0].fill < 85);
});

test('fill % keeps the clearance rules on a rail zone', () => {
  const P = layout({ on: true, zones: [zone({ where: 'rails', pattern: 'dot', size: 0.8, fill: 50 })] });
  const z = P.balance.zones[0];
  assert.ok(z.count > 100 && z.fill > 30 && z.fill <= 60, `fill ${z.fill}`);
  const R = 0.4, clear = 0.5;
  for (const f of P.balance.features) {
    assert.ok(P.rails.some(q => f.x >= q[0] + 1 && f.x <= q[2] - 1 && f.y >= q[1] + 1 && f.y <= q[3] - 1), 'inside a rail with its margin');
    for (const b of P.boards) assert.ok(Math.hypot(Math.max(b.bb[0] - f.x, 0, f.x - b.bb[2]), Math.max(b.bb[1] - f.y, 0, f.y - b.bb[3])) >= R + clear - 1e-9, 'clear of every board');
    for (const v of P.vscores) { const d = v.axis === 'x' ? Math.abs(f.x - v.at) : Math.abs(f.y - v.at); assert.ok(d >= R + Math.max(clear, P.rules.vcutCopper) - 1e-9, 'clear of a score line'); }
  }
});

test('a tight pitch is not blocked by the zone\'s own features', () => {
  const mk = c => layout({ on: true, zones: [zone({ where: 'panel', pattern: 'dot', size: 1, pitchX: 1.2, pitchY: 1.2, clearance: c })] });
  const P = mk(0.5), Q = mk(0.1);
  assert.ok(P.balance.counts.top > 0.9 * Q.balance.counts.top, 'the same lattice; only the boundary clearance differs');
  const top = P.balance.features.filter(f => f.side === 'top');
  assert.ok(new Set(top.map(f => f.x)).size > 60 && new Set(top.map(f => f.y)).size > 5, 'rows and columns are both filled');
});

const polyLen = f => { let s = 0; for (let i = 2; i < f.pts.length; i += 2) s += Math.hypot(f.pts[i] - f.pts[i - 2], f.pts[i + 1] - f.pts[i - 1]); return s; };

test('rib patterns: lines, grid, zig zag, gyroid waves, honeycomb, concentric', () => {
  for (const pat of ['line', 'grid', 'zig', 'wave', 'honey', 'ring']) {
    const P = layout({ on: true, zones: [zone({ where: 'panel', pattern: pat, size: 0.6, pitchX: 2.2, pitchY: 2.2, clearance: 0.4 })] });
    const B = P.balance, top = B.features.filter(f => f.side === 'top');
    assert.ok(top.length > 3, pat + ' places strokes');
    assert.equal(B.counts.top, B.counts.bottom, pat + ': both sides');
    for (const f of top) {
      assert.equal(f.w, 0.6); assert.equal(f.shape, pat);
      assert.ok(f.pts.length >= 4 && f.pts.length % 2 === 0, pat + ': a polyline');
      for (let i = 0; i < f.pts.length; i += 2) {
        const x = f.pts[i], y = f.pts[i + 1];
        assert.ok(x >= 1 && y >= 1 && x <= P.w - 1 && y <= P.h - 1, pat + ': inside the panel margin');
        for (const b of P.boards) assert.ok(Math.hypot(Math.max(b.bb[0] - x, 0, x - b.bb[2]), Math.max(b.bb[1] - y, 0, y - b.bb[3])) >= 0.3 + 0.4 - 1e-6, pat + ': clear of every board');
      }
    }
    // the area is the stroke length times its width (grid crossings counted once)
    const a = top.reduce((s, f) => s + polyLen(f) * f.w, 0);
    if (pat === 'grid') {
      assert.ok(top.some(f => Math.abs(f.pts[f.pts.length - 2] - f.pts[0]) >= Math.abs(f.pts[f.pts.length - 1] - f.pts[1])), 'horizontal lines');
      assert.ok(top.some(f => Math.abs(f.pts[f.pts.length - 2] - f.pts[0]) < Math.abs(f.pts[f.pts.length - 1] - f.pts[1])), 'vertical lines');
      assert.ok(B.zones[0].area / 2 < a && B.zones[0].area / 2 > a * 0.7, 'the crossings are taken out');
    } else {
      assert.ok(Math.abs(a - B.zones[0].area / 2) < Math.max(1, 0.01 * a), pat + ': reported area is the stroke area');
    }
    if (pat === 'line' || pat === 'ring') assert.ok(top.every(f => f.pts.length >= 4));
    if (pat === 'wave') assert.ok(top.some(f => f.pts.length > 8), 'a wavy rib is a sampled curve');
    if (pat === 'honey') assert.ok(top.length > 50, 'many short hexagon walls');
  }
});

test('fill % on a rib pattern: the spacing follows the target', () => {
  for (const pat of ['line', 'grid', 'zig', 'wave', 'honey', 'ring']) {
    const P = layout({ on: true, zones: [zone({ where: 'panel', pattern: pat, size: 0.6, fill: 50 })] });
    const z = P.balance.zones[0];
    assert.equal(z.target, 50);
    assert.ok(z.pitchX >= 0.6 && z.pitchY >= 0.6, pat + ': pitch at least the size');
    assert.ok(z.fill > 25 && z.fill <= 80, pat + ' achieved ' + z.fill + '%');
  }
  const L = layout({ on: true, zones: [zone({ where: 'panel', pattern: 'line', size: 0.6, fill: 50 })] }).balance.zones[0];
  assert.ok(L.pitchX > 0.9 && L.pitchX < 1.9, 'line pitch ' + L.pitchX);
  assert.ok(Math.abs(L.fill - 50) <= 12, 'line fill ' + L.fill);
  // a rib pattern must not be narrower than its spacing
  const bad = layout({ on: true, zones: [zone({ where: 'panel', pattern: 'line', size: 2, pitchX: 1.5, pitchY: 1.5 })] });
  assert.ok(bad.balance.findings.some(f => f.level === 'error' && /would touch/.test(f.text)));
  assert.equal(bad.balance.features.length, 0);
});
