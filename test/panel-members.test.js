'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Panel = require('../www/panel.js');
const fs = require('node:fs');
const path = require('node:path');

const AB = { a: [0, 0, 40, 30], b: [0, 0, 25, 20] };
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} vs ${b}`);
const texts = (P, re) => P.findings.filter(f => re.test(f.text));

test('multi-board neighbours are geometric, not row/col based', () => {
  // Both members start their own copy grid at row 0 / col 0: a row/col lookup
  // would confuse copy 0 of member 0 with copy 0 of member 1.
  const P = Panel.layout(AB, {
    profile: 'generic', method: 'vcut', frame: 'none', gapX: 2, gapY: 2, fid: { sides: 'none' },
    members: [
      { id: 'm0', design: 'a', copies: 2, rot: 0 },
      { id: 'm1', design: 'b', copies: 3, rot: 90 },
    ],
  });
  // a: [0,0,40,30] [42,0,82,30]; b (25x20 turned 20x25): [84,0,104,25] [106,0,126,25] [84,27,104,52]
  assert.deepStrictEqual(P.boards.map(b => [b.member, b.row, b.col]), [[0, 0, 0], [0, 0, 1], [1, 0, 0], [1, 0, 1], [1, 1, 0]]);
  const N = Panel.memberNeighbours(P);
  assert.deepStrictEqual(N[0], { L: -1, R: 1, B: -1, T: -1 });
  assert.deepStrictEqual(N[1], { L: 0, R: 2, B: -1, T: -1 });
  assert.deepStrictEqual(N[2], { L: 1, R: 3, B: -1, T: 4 });
  assert.deepStrictEqual(N[3], { L: 2, R: -1, B: -1, T: -1 });
  assert.deepStrictEqual(N[4], { L: 1, R: -1, B: 2, T: -1 });
  // a lone copy has no neighbours at all
  const one = Panel.layout(AB, { profile: 'generic', method: 'vcut', frame: 'none', fid: { sides: 'none' }, members: [{ id: 'm0', design: 'a' }] });
  assert.deepStrictEqual(Panel.memberNeighbours(one), [{ L: -1, R: -1, B: -1, T: -1 }]);
});

test('multi-board V-scores follow the placed boxes and the rails', () => {
  const P = Panel.layout(AB, {
    profile: 'generic', method: 'vcut', frame: 'frame', gapX: 2, gapY: 0, fid: { sides: 'none' }, rail: { t: 5, b: 5, l: 5, r: 5 },
    members: [{ id: 'm0', design: 'a', copies: 2 }, { id: 'm1', design: 'b', copies: 3, rot: 90 }],
  });
  const xs = P.vscores.filter(v => v.axis === 'x').map(v => v.at), ys = P.vscores.filter(v => v.axis === 'y').map(v => v.at);
  // rails at 5 and w-5; gapX 2 gives two scores (one per board edge) at 45/47 and 87/89 and 109/111
  assert.deepStrictEqual(xs, [5, 45, 47, 87, 89, 109, 111, 131]);
  assert.deepStrictEqual(ys, [5, 55]);
  assert.strictEqual(P.vscores.length, new Set(P.vscores.map(v => v.anchor)).size, 'unique anchors');
  assert.ok(P.vscores.every(v => v.anchor === v.axis + '@' + v.at && v.from === 0 && v.to === (v.axis === 'x' ? P.h : P.w)));
  // no automatic score cuts through a placed box
  for (const v of P.vscores) for (const b of P.boards) {
    const interior = v.axis === 'x' ? v.at > b.bb[0] + 1e-6 && v.at < b.bb[2] - 1e-6 : v.at > b.bb[1] + 1e-6 && v.at < b.bb[3] - 1e-6;
    assert.ok(!interior, `score ${v.anchor} cuts copy at ${b.bb}`);
  }
  assert.ok(!P.findings.some(f => /runs through copy|does not reach the scores/.test(f.text)), 'geometry checks clean');
});

test('multi-board V-scores: a shared line when copies touch, none for milling, edits apply', () => {
  const touched = Panel.layout(AB, {
    profile: 'generic', method: 'vcut', frame: 'none', gapX: 0, gapY: 0, fid: { sides: 'none' },
    members: [{ id: 'm0', design: 'a', copies: 2 }, { id: 'm1', design: 'b' }],
  });
  // a: 0..40, 40..80; b: 80..105 -> single shared lines at 40 and 80, none at the panel edges
  assert.deepStrictEqual(touched.vscores.filter(v => v.axis === 'x').map(v => v.at), [40, 80]);
  // the left/right edge of a lone board is the panel edge, not a score
  assert.ok(!touched.vscores.some(v => v.axis === 'y'));
  const mill = Panel.layout(AB, { profile: 'generic', method: 'milling', frame: 'none', fid: { sides: 'none' }, members: [{ id: 'm0', design: 'a', copies: 2 }] });
  assert.deepStrictEqual(mill.vscores, []);
  // hand edits follow the line's anchor
  const shifted = Panel.layout(AB, {
    profile: 'generic', method: 'vcut', frame: 'none', gapX: 0, fid: { sides: 'none' }, vedit: { 'x@40': 3, 'x@80': 'off' },
    members: [{ id: 'm0', design: 'a', copies: 2 }, { id: 'm1', design: 'b' }],
  });
  assert.deepStrictEqual(shifted.vscores.filter(v => v.axis === 'x').map(v => [v.anchor, v.at, v.off]), [['x@40', 43, false], ['x@80', 80, true]]);
});

test('multi-board: overlapping member boxes are an error', () => {
  const P = Panel.layout(AB, {
    profile: 'generic', method: 'vcut', frame: 'none', fid: { sides: 'none' },
    members: [{ id: 'm0', design: 'a', at: { x: 10, y: 0 } }, { id: 'm1', design: 'b', at: { x: 45, y: 5 } }],
  });
  const f = texts(P, /overlap by 5 × 20 mm/);
  assert.strictEqual(f.length, 1);
  assert.strictEqual(f[0].level, 'error');
  assert.deepStrictEqual(f[0].bb, [35, 5, 40, 25]);
  // boards side by side do not overlap
  const ok = Panel.layout(AB, {
    profile: 'generic', method: 'vcut', frame: 'none', fid: { sides: 'none' },
    members: [{ id: 'm0', design: 'a' }, { id: 'm1', design: 'b', copies: 2, rot: 90 }],
  });
  assert.ok(!ok.findings.some(f => /overlap/.test(f.text)));
});

test('multi-board milling: actual gap between placed copies is checked', () => {
  const P = Panel.layout(AB, {
    profile: 'generic', method: 'milling', frame: 'none', gapX: 2, gapY: 2, fid: { sides: 'none' },
    members: [{ id: 'm0', design: 'a', copies: 1 }, { id: 'm1', design: 'b', copies: 1, at: { x: 40.5, y: 0 } }],
  });
  const f = texts(P, /Copies 1 and 2 are 0.5 mm apart; milling needs at least 1.6 mm/);
  assert.strictEqual(f.length, 1);
  assert.strictEqual(f[0].level, 'error');
  assert.deepStrictEqual(f[0].bb, [40, 0, 40.5, 20]);
  // auto flow uses the configured 2 mm gap: no geometric gap error
  const auto = Panel.layout(AB, {
    profile: 'generic', method: 'milling', frame: 'none', gapX: 2, gapY: 2, fid: { sides: 'none' },
    members: [{ id: 'm0', design: 'a', copies: 2 }, { id: 'm1', design: 'b', copies: 3, rot: 90 }],
  });
  assert.ok(!auto.findings.some(f => /mm apart; milling/.test(f.text)));
  // touching boxes (0 mm) in milling are reported once, not as overlap
  const touch = Panel.layout(AB, {
    profile: 'generic', method: 'milling', frame: 'none', gapX: 2, gapY: 2, fid: { sides: 'none' },
    members: [{ id: 'm0', design: 'a', copies: 1 }, { id: 'm1', design: 'b', copies: 1, at: { x: 40, y: 0 } }],
  });
  assert.strictEqual(texts(touch, /Copies 1 and 2 are 0 mm apart/).length, 1);
  assert.ok(!touch.findings.some(f => /overlap by/.test(f.text)));
});

test('multi-board panel marks: fiducials and tooling on the rails, checked over all copies', () => {
  const base = {
    profile: 'generic', method: 'vcut', frame: 'frame', gapX: 2, gapY: 0, fid: { sides: 'top' }, rail: { t: 5, b: 5, l: 5, r: 5 },
    members: [{ id: 'm0', design: 'a', copies: 2, rot: 0 }, { id: 'm1', design: 'b', copies: 3, rot: 90 }],
  };
  const P = Panel.layout(AB, base);
  assert.ok(P.marks && P.marks.fids.length >= 3 && P.marks.tools.length === 4);
  assert.strictEqual(P.marks.rails, 'tb');
  assert.ok(P.marks.fids.every(f => f.y < 5 || f.y > P.h - 5), 'fiducials sit on the rails');
  assert.ok(!P.findings.some(f => /reaches into copy|cuts into copy/.test(f.text)), 'clear of every placed copy');
  // move fiducial f0 onto a copy of the second member: the clearance check
  // must find that copy, not only the first member's grid
  const target = P.boards[P.boards.length - 1].bb;
  const at = { x: (target[0] + target[2]) / 2, y: (target[1] + target[3]) / 2 };
  const Q = Panel.layout(AB, Object.assign({}, base, { medit: { f0: at } }));
  const hit = texts(Q, /clear area .* reaches into copy 5/);
  assert.strictEqual(hit.length, 1);
  assert.strictEqual(hit[0].level, 'error');
  assert.deepStrictEqual(hit[0].bb, [at.x - Q.marks.params.fid.clear / 2, at.y - Q.marks.params.fid.clear / 2, at.x + Q.marks.params.fid.clear / 2, at.y + Q.marks.params.fid.clear / 2]);
  // no rails: marks stay empty and the DRC explains where they go
  const bare = Panel.layout(AB, {
    profile: 'generic', method: 'vcut', frame: 'none', fid: { sides: 'none' },
    members: [{ id: 'm0', design: 'a', copies: 2 }],
  });
  assert.deepStrictEqual(bare.marks.fids, []);
  assert.ok(bare.findings.some(f => /Fiducials and tooling holes go on the rails/.test(f.text)));
});

test('multi-board V-cut DRC: a hand-moved score through any copy is an error', () => {
  const P = Panel.layout(AB, {
    profile: 'generic', method: 'vcut', frame: 'none', gapX: 2, gapY: 2, fid: { sides: 'none' },
    // x@5 is the left rail/content boundary? no rails here: the touch boundary
    members: [{ id: 'm0', design: 'a', copies: 2 }, { id: 'm1', design: 'b', copies: 2 }],
    vedit: { 'x@42': -17 },
  });
  // x@42 shifted -17 -> 25 mm, through the middle of copy 1 (0..40)
  const f = texts(P, /score at x = 25 mm runs through copy 1/);
  assert.strictEqual(f.length, 1);
  assert.strictEqual(f[0].level, 'error');
  assert.ok(P.findings.some(f => /runs through copy 1/.test(f.text)));
});

test('multi-board geometry map: per-member V-cut copper, straight edge and overhang', () => {
  const AB2 = { a: [0, 0, 40, 30], b: [0, 0, 25, 20] };
  const rectA = [[0, 0, 40, 0, 40, 30, 0, 30, 0, 0]];
  const notchB = [[0, 0, 25, 0, 25, 20, 0, 20, 0, 15, 3, 15, 3, 5, 0, 5, 0, 0]];
  const mkB = (copper, overhang) => ({ bb: [0, 0, 25, 20], copper, outline: notchB, overhang });
  const bdA = { bb: [0, 0, 40, 30], copper: [], outline: rectA, overhang: { l: 0, b: 0, r: 0, t: 0 } };
  const base = { profile: 'jlcpcb', method: 'vcut', frame: 'lr', gapX: 2, gapY: 2, fid: { sides: 'none' },
    members: [{ id: 'm0', design: 'a', copies: 1 }, { id: 'm1', design: 'b', copies: 1 }] };
  // copper only on member B, 0.5 mm from its left-edge score (x = 47)
  let P = Panel.layout(AB2, base, { a: bdA, b: mkB([[0.5, 5, 1.5, 15]], { l: 0, b: 0, r: 0, t: 0 }) }, { lite: true });
  const cu = texts(P, /Copper 0\.5 mm from the score at x = 47 mm, in copy 2/);
  assert.strictEqual(cu.length, 1);
  // member B has a notch in its left edge: the score there is flagged from B's outline
  assert.ok(texts(P, /left edge along the score at x = 47 mm is not one straight line/).length === 1);
  // overhang on member B reaches into B's next copy and off the panel; member A adds none
  const O = Panel.layout(AB2, Object.assign({}, base, { frame: 'none',
    members: [{ id: 'm0', design: 'a', copies: 1 }, { id: 'm1', design: 'b', copies: 2 }] }),
    { a: bdA, b: mkB([], { l: 0, b: 0, r: 6, t: 0 }) });
  assert.ok(texts(O, /right 6 mm.*copy 2 into copy 3/).length === 1);
  assert.ok(texts(O, /right 6 mm.*off the panel at copies 3/).length === 1);
  assert.ok(!texts(O, /copy 1 into/).length, 'member A has no overhang');
});

test('multi-board milling: tabs follow geometric member neighbours and contour closes', () => {
  const AB2 = { a: [0, 0, 40, 30], b: [0, 0, 25, 20] };
  const rectA = [[0, 0, 40, 0, 40, 30, 0, 30, 0, 0]];
  const rectB = [[0, 0, 25, 0, 25, 20, 0, 20, 0, 0]];
  const bdA = { bb: [0, 0, 40, 30], copper: [], outline: rectA, overhang: { l: 0, b: 0, r: 0, t: 0 } };
  const bdB = { bb: [0, 0, 25, 20], copper: [], outline: rectB, overhang: { l: 0, b: 0, r: 0, t: 0 } };
  const P = Panel.layout(AB2, { profile: 'jlcpcb', method: 'milling', frame: 'tb', gapX: 2, gapY: 2, fid: { sides: 'none' },
    members: [{ id: 'm0', design: 'a', copies: 2 }, { id: 'm1', design: 'b', copies: 2, rot: 90 }] }, { a: bdA, b: bdB });
  assert.ok(P.mill && P.mill.tabs.length > 0);
  assert.equal(P.mill.contour.open.length, 0, 'routed contour closes across mixed members');
  assert.equal(new Set(P.mill.tabs.map(t => t.id)).size, P.mill.tabs.length, 'tab ids are unique per member copy');
  assert.ok(P.mill.tabs.some(t => t.a >= 0 && t.b >= 0 && P.boards[t.a].member !== P.boards[t.b].member), 'a tab joins two different members');
  assert.equal(P.findings.filter(f => /held by no tab/.test(f.text)).length, 0);
});

test('multi-board V-cut: router slots and auto-route run on each member outline', () => {
  const AB2 = { a: [0, 0, 40, 30], b: [0, 0, 25, 20] };
  const rectA = [[0, 0, 40, 0, 40, 30, 0, 30, 0, 0]];
  const notchB = [[0, 0, 25, 0, 25, 20, 0, 20, 0, 15, 3, 15, 3, 5, 0, 5, 0, 0]];
  const bdA = { bb: [0, 0, 40, 30], copper: [], outline: rectA, overhang: { l: 0, b: 0, r: 0, t: 0 } };
  const bdB = { bb: [0, 0, 25, 20], copper: [], outline: notchB, overhang: { l: 0, b: 0, r: 0, t: 0 } };
  const s = { profile: 'jlcpcb', method: 'vcut', frame: 'lr', gapX: 2, gapY: 2, fid: { sides: 'none' },
    members: [{ id: 'm0', design: 'a', copies: 1 }, { id: 'm1', design: 'b', copies: 2 }] };
  const P = Panel.layout(AB2, s, { a: bdA, b: bdB });
  assert.ok(P.routes && P.routes.slots.length > 0);
  const copied = new Set(P.routes.slots.map(q => P.boards[q.copy].member));
  assert.deepStrictEqual([...copied].sort(), [1], 'slots cut member B notches');
  assert.equal(new Set(P.routes.slots.map(q => q.id)).size, P.routes.slots.length, 'slot ids unique');
  const r = Panel.autoRoute(AB2, s, { a: bdA, b: bdB });
  assert.ok(r.report && r.report.sections > 0 && Number.isFinite(r.report.totalGap));
});

test('a member is laid out by its board outline box, not its raw model box', () => {
  // A model's own bbox can be a little larger than its outline (an off-board
  // note, a wide stroke). Laying the copy out by that box leaves the outline
  // inside its cell, off the V-scores, so the router cuts all the way round
  // and the copy drops out of the panel. panelDesignBox must use the same
  // outline geometry the checks and the router read.
  const src = fs.readFileSync(path.join(__dirname, '..', 'www', 'app-panel.js'), 'utf8');
  const fn = src.slice(src.indexOf('function panelDesignBox(id)'), src.indexOf('function panelDesignBoxes()'));
  assert.match(fn, /panelBoardDataForModel\(M, k\)/);
  assert.match(fn, /Array\.isArray\(M\.bb\)[^\n]*fallback|no usable outline/);
});

test('multi-board: a mirrored member flips its copies inside the same boxes', () => {
  const s = Panel.normalize({ members: [
    { id: 'm0', design: 'a', copies: 1, rot: 0, mir: true },
    { id: 'm1', design: 'b', copies: 1, mir: 'no' },
  ] });
  assert.strictEqual(s.members[0].mir, true);
  assert.strictEqual(s.members[1].mir, false);
  const base = { profile: 'generic', method: 'vcut', frame: 'none', gapX: 2, gapY: 2, fid: { sides: 'none' } };
  const P = Panel.layout(AB, Object.assign({}, base, { members: [{ id: 'm0', design: 'a', copies: 1, mir: true }] }));
  const b = P.boards[0], m = b.m;
  assert.ok(m[0] * m[3] - m[1] * m[2] < 0, 'mirror makes the determinant negative');
  // the 40 x 30 board fills its cell; mirror sends its left edge to x = 40
  assert.deepStrictEqual(Panel.apply(m, 0, 0).map(v => +v.toFixed(6)), [40, 0]);
  assert.deepStrictEqual(Panel.apply(m, 40, 30).map(v => +v.toFixed(6)), [0, 30]);
  assert.deepStrictEqual(b.bb, [0, 0, 40, 30]);
  // mirror then a quarter turn: still the swapped cell, corner (0,0) -> top-right
  const R = Panel.layout(AB, Object.assign({}, base, { members: [{ id: 'm0', design: 'a', copies: 1, rot: 90, mir: true }] }));
  const r = R.boards[0];
  assert.ok(r.m[0] * r.m[3] - r.m[1] * r.m[2] < 0);
  assert.deepStrictEqual(r.bb.map(v => +v.toFixed(6)), [0, 0, 30, 40]);
  assert.deepStrictEqual(Panel.apply(r.m, 0, 0).map(v => +v.toFixed(6)), [30, 40]);
  // all four quarter turns with a mirror are distinct reflections
  const det = [0, 90, 180, 270].map(rot => {
    const Q = Panel.layout(AB, Object.assign({}, base, { members: [{ id: 'm0', design: 'a', copies: 1, rot, mir: true }] }));
    const q = Q.boards[0].m;
    return [q[0], q[1], q[2], q[3], q[4], q[5]].map(v => +v.toFixed(6)).join(',');
  });
  assert.strictEqual(new Set(det).size, 4);
});

test('multi-board: a mirrored primary stays a member when pruning collapses to a grid', () => {
  const s = Panel.normalize({ cols: 2, rows: 2, members: [{ id: 'm0', design: 'primary', copies: 4, mir: true }] });
  const R = Panel.pruneMembers(s, { primary: [0, 0, 40, 30] }, { forceGrid: true });
  assert.strictEqual(R.settings.members.length, 1);
  assert.strictEqual(R.settings.members[0].mir, true);
  // an unmirrored member still collapses to the plain grid as before
  const N = Panel.pruneMembers(Panel.normalize({ cols: 2, rows: 2, members: [{ id: 'm0', design: 'primary', copies: 4 }] }), { primary: [0, 0, 40, 30] }, { forceGrid: true });
  assert.strictEqual(N.settings.members.length, 0);
  assert.deepStrictEqual([N.settings.cols, N.settings.rows], [2, 2]);
});

test('multi-board milling: a mirrored member keeps tabs and a closed routed contour', () => {
  const AB2 = { a: [0, 0, 40, 30], b: [0, 0, 25, 20] };
  const bd = (bb, w, h) => ({ bb, copper: [], outline: [[0, 0, w, 0, w, h, 0, h, 0, 0]], overhang: { l: 0, b: 0, r: 0, t: 0 } });
  const P = Panel.layout(AB2, { profile: 'jlcpcb', method: 'milling', frame: 'tb', gapX: 2, gapY: 2, fid: { sides: 'none' },
    members: [{ id: 'm0', design: 'a', copies: 2 }, { id: 'm1', design: 'b', copies: 2, rot: 90, mir: true }] },
    { a: bd(AB2.a, 40, 30), b: bd(AB2.b, 25, 20) });
  assert.ok(P.boards[2].m[0] * P.boards[2].m[3] - P.boards[2].m[1] * P.boards[2].m[2] < 0);
  assert.equal(P.mill.contour.open.length, 0, 'routed contour closes around the mirrored copies');
  assert.equal(new Set(P.mill.tabs.map(t => t.id)).size, P.mill.tabs.length, 'tab ids unique');
  assert.equal(P.findings.filter(f => /held by no tab/.test(f.text)).length, 0);
});

test('multi-board: forced collapse keeps a count no plain grid holds exactly', () => {
  const s = Panel.normalize({ cols: 2, rows: 2, members: [{ id: 'm0', design: 'primary', copies: 101 }] });
  const R = Panel.pruneMembers(s, { primary: [0, 0, 10, 10] }, { forceGrid: true });
  assert.strictEqual(R.settings.members.length, 1);
  assert.strictEqual(R.settings.members[0].copies, 101);
});
