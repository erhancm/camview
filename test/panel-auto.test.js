'use strict';
const test = require('node:test');
const assert = require('node:assert');
const PanelAuto = require('../www/panel-auto.js');
const Panel = require('../www/panel.js');

const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, `${msg}: ${a} vs ${b}`);

test('memberBlock matches the member copy grid', () => {
  const b = PanelAuto.memberBlock([0, 0, 40, 30], 3, 0, 2, 1);
  assert.deepStrictEqual([b.cols, b.rows, b.fw, b.fh], [2, 2, 40, 30]);
  near(b.w, 2 * 40 + 2, 'width'); near(b.h, 2 * 30 + 1, 'height');
  const q = PanelAuto.memberBlock([0, 0, 40, 30], 3, 90, 2, 1);
  assert.deepStrictEqual([q.cols, q.rows, q.fw, q.fh], [2, 2, 30, 40]);
});

test('auto-arrange stacks short members beside a tall one instead of one long row', () => {
  const members = [
    { id: 'tall', rot: 0, w: 30, h: 60, variants: [{ rot: 0, w: 30, h: 60 }] },
    ...[1, 2, 3].map(i => ({ id: 's' + i, rot: 0, w: 20, h: 20, variants: [{ rot: 0, w: 20, h: 20 }] })),
  ];
  const plan = PanelAuto.arrange({ members, gapX: 2, gapY: 2, padX: 20, padY: 20, method: 'vcut' });
  assert.ok(plan);
  assert.ok(plan.metrics.area < plan.base.area * 0.85, 'saves panel area');
  assert.ok(plan.metrics.contentW < 60, 'not a single row');
  // placed blocks never overlap and keep the configured gaps
  for (const p of plan.placements) {
    for (const q of plan.placements) if (p !== q) {
      const overlapX = Math.min(p.x + p.w, q.x + q.w) - Math.max(p.x, q.x);
      if (overlapX > 1e-6) {
        const dy = q.y >= p.y ? q.y - (p.y + p.h) : p.y - (q.y + q.h);
        assert.ok(dy >= 2 - 1e-6, `vertical gap ${dy} between ${p.id} and ${q.id}`);
      }
      const overlapY = Math.min(p.y + p.h, q.y + q.h) - Math.max(p.y, q.y);
      if (overlapY > 1e-6) {
        const dx = q.x >= p.x ? q.x - (p.x + p.w) : p.x - (q.x + q.w);
        assert.ok(dx >= 2 - 1e-6, `horizontal gap ${dx} between ${p.id} and ${q.id}`);
      }
    }
  }
});

test('auto-arrange tries a quarter-turn when it makes a much smaller panel', () => {
  const members = [
    { id: 'a', rot: 0, w: 80, h: 20, variants: [{ rot: 0, w: 80, h: 20 }, { rot: 90, w: 20, h: 80 }] },
    { id: 'b', rot: 0, w: 20, h: 80, variants: [{ rot: 0, w: 20, h: 80 }, { rot: 90, w: 80, h: 20 }] },
  ];
  const plan = PanelAuto.arrange({ members, gapX: 2, gapY: 2, padX: 10, padY: 10, method: 'vcut' });
  assert.ok(plan.rotated >= 1, 'one member turned');
  assert.ok(plan.metrics.area < plan.base.area * 0.6, 'much smaller than the row');
  const placed = plan.placements;
  assert.ok(placed.some(p => p.rot === 90));
  near(Math.max(...placed.map(p => p.x + p.w)) - Math.min(...placed.map(p => p.x)), plan.metrics.contentW, 'content width');
});

test('auto-arrange honours the fab minimum panel size when a valid packing exists', () => {
  const members = [
    { id: 'm0', rot: 0, w: 42, h: 82, variants: [{ rot: 0, w: 42, h: 82 }, { rot: 90, w: 22, h: 162 }] },
    { id: 'm1', rot: 0, w: 42, h: 22, variants: [{ rot: 0, w: 42, h: 22 }, { rot: 90, w: 22, h: 42 }] },
    { id: 'm2', rot: 0, w: 42, h: 22, variants: [{ rot: 0, w: 42, h: 22 }, { rot: 90, w: 22, h: 42 }] },
    { id: 'm3', rot: 0, w: 42, h: 22, variants: [{ rot: 0, w: 42, h: 22 }, { rot: 90, w: 22, h: 42 }] },
  ];
  const plan = PanelAuto.arrange({ members, gapX: 2, gapY: 2, padX: 15, padY: 15, method: 'vcut', panelMin: [70, 70], panelMax: [330, 420] });
  assert.ok(plan.metrics.w >= 70 - 1e-6 && plan.metrics.h >= 70 - 1e-6, `panel ${plan.metrics.w} × ${plan.metrics.h}`);
  assert.ok(plan.metrics.area <= plan.base.area);
});

test('auto-arrange result lays out cleanly in Panel.layout with logical V-scores', () => {
  const AB = { tall: [0, 0, 40, 80], short: [0, 0, 25, 25], tiny: [0, 0, 20, 18] };
  const settings = {
    profile: 'generic', method: 'vcut', frame: 'frame', gapX: 2, gapY: 2, fid: { sides: 'none' }, rail: { t: 5, b: 5, l: 5, r: 5 },
    members: [
      { id: 'm0', design: 'tall', copies: 1, rot: 0 },
      { id: 'm1', design: 'short', copies: 3, rot: 0 },
      { id: 'm2', design: 'tiny', copies: 2, rot: 0 },
    ],
  };
  const base = Panel.layout(AB, settings);
  assert.ok(!base.findings.some(f => f.level === 'error'));
  const g = base.gaps, ox = g.rail.l + 5, oy = g.rail.b + 5;
  const padX = ox + 5 + g.rail.r, padY = oy + 5 + g.rail.t;
  const members = base.settings.members.map(m => {
    const b = AB[m.design];
    const v = r => { const x = PanelAuto.memberBlock(b, m.copies, r, g.gapX, g.gapY); return { rot: r, w: x.w, h: x.h }; };
    const a = v(m.rot), c = v((m.rot + 90) % 360);
    return { id: m.id, rot: m.rot, w: a.w, h: a.h, variants: [a, c] };
  });
  const plan = PanelAuto.arrange({ members, gapX: g.gapX, gapY: g.gapY, padX, padY, method: 'vcut', panelMin: base.rules.panelMin, panelMax: base.rules.panelMax });
  assert.ok(plan.metrics.area < base.w * base.h, 'smaller than the flow layout');
  const by = new Map(plan.placements.map(p => [p.id, p]));
  const s2 = Object.assign({}, base.settings, {
    members: base.settings.members.map(m => Object.assign({}, m, { at: { x: by.get(m.id).x, y: by.get(m.id).y }, rot: by.get(m.id).rot })),
  });
  const P = Panel.layout(AB, s2);
  assert.ok(P.w * P.h < base.w * base.h);
  assert.ok(!P.findings.some(f => f.level === 'error'), P.findings.filter(f => f.level === 'error').map(f => f.text).join('; '));
  for (const v of P.vscores) for (const b of P.boards) {
    const cut = v.axis === 'x' ? v.at > b.bb[0] + 1e-6 && v.at < b.bb[2] - 1e-6 : v.at > b.bb[1] + 1e-6 && v.at < b.bb[3] - 1e-6;
    assert.ok(!cut, `score ${v.anchor} cuts a copy`);
  }
  assert.ok(P.boards.length === 1 + 3 + 2);
});

test('auto-arrange penalises a long skinny panel and keeps a compact shape', () => {
  const members = [
    { id: 'a', rot: 0, bb: [0, 0, 80, 20], copies: 1 },
    { id: 'b', rot: 0, bb: [0, 0, 100, 10], copies: 1 },
    { id: 'c', rot: 0, bb: [0, 0, 100, 10], copies: 1 },
  ];
  const opt = { gapX: 3, gapY: 2, padL: 5, padB: 5, padR: 5, padT: 5, frame: 'tb' };
  const plan = PanelAuto.arrange({ members, gapX: 3, gapY: 2, padX: 10, padY: 10, method: 'vcut', options: [opt] });
  assert.ok(plan);
  assert.ok(plan.metrics.panelAspect < 2.5, `aspect ${plan.metrics.panelAspect}`);
  assert.ok(plan.metrics.w >= plan.metrics.h, 'kept a broad compact panel instead of a 33 x 192 strip');
  assert.ok(plan.aspectPenalty < 0.15);
});

test('auto-arrange metrics count shared cross-member V-score lines', () => {
  const ctx = { gapX: 0, gapY: 0, padX: 0, padY: 0, method: 'vcut' };
  const aligned = PanelAuto.metrics([
    { id: 'a', x: 0, y: 0, w: 20, h: 20 },
    { id: 'b', x: 20, y: 0, w: 20, h: 20 },
  ], ctx);
  assert.strictEqual(aligned.sharedLines, 1);
  assert.strictEqual(aligned.unsharedLines, 0);
  const staggered = PanelAuto.metrics([
    { id: 'a', x: 0, y: 0, w: 20, h: 20 },
    { id: 'b', x: 25, y: 0, w: 20, h: 20 },
  ], ctx);
  assert.strictEqual(staggered.sharedLines, 0);
  assert.strictEqual(staggered.unsharedLines, 2);
});

test('auto-arrange evaluates gap and rail options explicitly', () => {
  const members = [
    { id: 'a', rot: 0, bb: [0, 0, 40, 40], copies: 1 },
    { id: 'b', rot: 0, bb: [0, 0, 40, 40], copies: 1 },
  ];
  const opts = [
    { gapX: 2, gapY: 2, padL: 5, padB: 5, padR: 5, padT: 5, frame: 'tb' },
    { gapX: 0, gapY: 0, padL: 5, padB: 5, padR: 5, padT: 5, frame: 'tb', note: 'boards touch (shared V-score)' },
  ];
  const plan = PanelAuto.arrange({ members, gapX: 2, gapY: 2, padX: 10, padY: 10, method: 'vcut', options: opts });
  assert.ok(plan);
  assert.strictEqual(plan.option.gapX, 0);
  assert.strictEqual(plan.option.gapY, 0);
  assert.ok(plan.reason.includes('shared V-score'), plan.reason);
});

test('auto-arrange clears edge overhang before accepting a quarter-turn', () => {
  const members = [
    { id: 'm0', rot: 0, bb: [0, 0, 60, 20], copies: 1, overhang: { l: 0, b: 0, r: 4, t: 0 } },
    { id: 'm1', rot: 0, bb: [0, 0, 40, 20], copies: 1 },
    { id: 'm2', rot: 0, bb: [0, 0, 40, 20], copies: 1 },
  ];
  const opt = { gapX: 2, gapY: 2, padL: 10, padB: 10, padR: 10, padT: 10, frame: 'tb' };
  const plan = PanelAuto.arrange({ members, gapX: 2, gapY: 2, padX: 20, padY: 20, method: 'vcut', options: [opt] });
  assert.ok(plan);
  assert.strictEqual(plan.overhang.collisions, 0);
  assert.strictEqual(plan.overhang.offPanel, 0);
  // independently check the returned placements: no copy's reach lands on a neighbour
  const by = new Map(plan.placements.map(p => [p.id, p]));
  for (const p of plan.placements) {
    const o = members.find(m => m.id === p.id).overhang;
    if (!o) continue;
    const r = ((p.rot % 360) + 360) % 360;
    const reach = r === 90 ? { l: o.t, b: o.l, r: o.b, t: o.r }
      : r === 180 ? { l: o.r, b: o.t, r: o.l, t: o.b }
      : r === 270 ? { l: o.b, b: o.r, r: o.t, t: o.l } : o;
    const q = [p.x - reach.l, p.y - reach.b, p.x + p.w + reach.r, p.y + p.h + reach.t];
    for (const other of by.values()) {
      if (other === p) continue;
      assert.ok(!(q[2] > other.x + 0.05 && q[0] < other.x + other.w - 0.05 && q[3] > other.y + 0.05 && q[1] < other.y + other.h - 0.05),
        `overhang of ${p.id} hits ${other.id}`);
    }
  }
});

test('fill chooses copies per member to fill the fab profile maximum panel', () => {
  const members = [
    { id: 'a', rot: 0, bb: [0, 0, 30, 20], copies: 1 },
    { id: 'b', rot: 0, bb: [0, 0, 20, 20], copies: 1 },
  ];
  const opt = { gapX: 2, gapY: 2, padL: 5, padB: 5, padR: 5, padT: 5, frame: 'tb' };
  const input = { members, gapX: 2, gapY: 2, padX: 10, padY: 10, method: 'vcut', panelMin: [70, 70], panelMax: [130, 130], options: [opt] };
  const plan = PanelAuto.fill(input);
  assert.ok(plan, 'fill returns a plan');
  assert.deepStrictEqual(plan.copies.map(c => c.id), ['a', 'b']);
  assert.ok(plan.copies.every(c => c.copies >= 1 && c.copies <= 100));
  assert.ok(plan.copies.some(c => c.copies > 1), 'more than one copy per member');
  assert.ok(plan.metrics.w <= 130 + 1e-6 && plan.metrics.h <= 130 + 1e-6, `panel ${plan.metrics.w} × ${plan.metrics.h}`);
  const area = plan.copies.reduce((a, c, i) => a + c.copies * (members[i].bb[2] - members[i].bb[0]) * (members[i].bb[3] - members[i].bb[1]), 0);
  near(plan.totalArea, area, 'total board area');
  assert.ok(plan.copyLabel.includes(`${plan.copies[0].copies} × a`), plan.copyLabel);
  // No single extra copy of either member can be packed within the same maximum.
  for (let i = 0; i < members.length; i++) {
    const counts = plan.copies.map(c => c.copies);
    counts[i]++;
    const p2 = PanelAuto.arrange(Object.assign({}, input, { members: members.map((m, j) => Object.assign({}, m, { copies: counts[j] })) }));
    const long = Math.max(p2.metrics.w, p2.metrics.h), short = Math.min(p2.metrics.w, p2.metrics.h);
    assert.ok(long > 130 + 1e-6 || short > 130 + 1e-6, `adding a copy of member ${i} still fits: ${p2.metrics.w} × ${p2.metrics.h}`);
  }
});

test('fill plan lays out cleanly in Panel.layout within the fab maximum', () => {
  const AB = { tall: [0, 0, 60, 55], short: [0, 0, 45, 60] };
  const settings = {
    profile: 'generic', method: 'vcut', frame: 'frame', gapX: 2, gapY: 2, fid: { sides: 'none' }, rail: { t: 5, b: 5, l: 5, r: 5 },
    members: [
      { id: 'm0', design: 'tall', copies: 1, rot: 0 },
      { id: 'm1', design: 'short', copies: 1, rot: 0 },
    ],
  };
  const base = Panel.layout(AB, settings);
  assert.ok(!base.findings.some(f => f.level === 'error'));
  const g = base.gaps, ox = g.rail.l + 5, oy = g.rail.b + 5;
  const padX = ox + 5 + g.rail.r, padY = oy + 5 + g.rail.t;
  const members = base.settings.members.map(m => ({ id: m.id, rot: m.rot, bb: AB[m.design], copies: m.copies }));
  const opt = { gapX: 0, gapY: 0, padL: ox, padR: 5 + g.rail.r, padB: oy, padT: 5 + g.rail.t, frame: 'frame' };
  const plan = PanelAuto.fill({ members, gapX: g.gapX, gapY: g.gapY, padX, padY, method: 'vcut', options: [opt], panelMin: base.rules.panelMin, panelMax: [180, 180] });
  assert.ok(plan, 'fill found a layout');
  const by = new Map(plan.placements.map(p => [p.id, p]));
  const copies = new Map(plan.copies.map(c => [c.id, c.copies]));
  const s2 = Object.assign({}, base.settings, {
    gapX: plan.option.gapX, gapY: plan.option.gapY,
    members: base.settings.members.map(m => Object.assign({}, m, { copies: copies.get(m.id), at: { x: by.get(m.id).x, y: by.get(m.id).y }, rot: by.get(m.id).rot })),
  });
  const P = Panel.layout(AB, s2);
  assert.ok(!P.findings.some(f => f.level === 'error'), P.findings.filter(f => f.level === 'error').map(f => f.text).join('; '));
  assert.ok(P.w <= 180 + 1e-6 && P.h <= 180 + 1e-6, `panel ${P.w} × ${P.h}`);
  const total = base.settings.members.reduce((a, m) => a + (copies.get(m.id) || 0), 0);
  assert.ok(total > 2, 'more than one copy per member');
  assert.strictEqual(P.boards.length, copies.get('m0') + copies.get('m1'));
});

test('fill returns null without a maximum or when one copy already exceeds it', () => {
  const members = [{ id: 'a', rot: 0, bb: [0, 0, 100, 100], copies: 1 }];
  assert.strictEqual(PanelAuto.fill({ members, gapX: 2, gapY: 2, padX: 10, padY: 10, method: 'vcut' }), null);
  assert.strictEqual(PanelAuto.fill({ members, gapX: 2, gapY: 2, padX: 10, padY: 10, method: 'vcut', panelMax: [80, 80] }), null);
});

test('metrics count board edges blocked from a full V-score as routed', () => {
  const ctx = { gapX: 0, gapY: 0, padX: 0, padY: 0, method: 'vcut' };
  const aligned = PanelAuto.metrics([
    { id: 'a', x: 0, y: 0, w: 40, h: 20 },
    { id: 'b', x: 0, y: 20, w: 40, h: 20 },
  ], ctx);
  assert.strictEqual(aligned.routedSides, 0);
  assert.strictEqual(aligned.routedLen, 0);
  const staggered = PanelAuto.metrics([
    { id: 'a', x: 0, y: 0, w: 60, h: 20 },
    { id: 'b', x: 0, y: 20, w: 40, h: 20 },
  ], ctx);
  // b's right edge at x=40 would cut a in two, so a router slot must cut it
  assert.strictEqual(staggered.routedSides, 1);
  near(staggered.routedLen, 20, 'routed edge length');
  assert.ok(staggered.cutLen > aligned.cutLen, 'routed edge adds cutting cost');
});

test('auto-arrange returns ranked alternatives so a cleaner layout can be chosen', () => {
  const AB = { a: [0, 0, 34, 23], b: [0, 0, 42, 36], c: [0, 0, 23, 28] };
  const settings = {
    profile: 'generic', method: 'vcut', frame: 'frame', gapX: 2, gapY: 2,
    fid: { sides: 'none' }, rail: { t: 5, b: 5, l: 5, r: 5 },
    members: [
      { id: 'm0', design: 'a', copies: 1, rot: 0 },
      { id: 'm1', design: 'b', copies: 1, rot: 0 },
      { id: 'm2', design: 'c', copies: 1, rot: 0 },
    ],
  };
  const base = Panel.layout(AB, settings);
  const g = base.gaps;
  const opt = {
    gapX: g.gapX, gapY: g.gapY, frame: 'frame',
    padL: g.rail.l + (g.rail.l ? g.railGap : 0), padB: g.rail.b + (g.rail.b ? g.railGap : 0),
    padR: g.rail.r + (g.rail.r ? g.railGap : 0), padT: g.rail.t + (g.rail.t ? g.railGap : 0),
  };
  const members = base.settings.members.map(m => ({ id: m.id, rot: m.rot, bb: AB[m.design], copies: m.copies }));
  const plan = PanelAuto.arrange({
    members, allowRot: true, alternatives: 3, options: [opt, Object.assign({}, opt, { gapX: 0, gapY: 0 })],
    gapX: g.gapX, gapY: g.gapY, padX: 20, padY: 20, method: 'vcut',
    panelMin: base.rules.panelMin, panelMax: base.rules.panelMax,
  });
  assert.ok(plan && Array.isArray(plan.alternatives) && plan.alternatives.length >= 1);
  const warnsOf = p => {
    const by = new Map(p.placements.map(q => [q.id, q]));
    const s2 = Object.assign({}, base.settings, {
      gapX: p.option.gapX, gapY: p.option.gapY,
      members: base.settings.members.map(m => Object.assign({}, m, {
        at: { x: by.get(m.id).x, y: by.get(m.id).y }, rot: by.get(m.id).rot,
      })),
    });
    return Panel.layout(AB, s2).findings.filter(f => f.level === 'warn').length;
  };
  const baseWarn = base.findings.filter(f => f.level === 'warn').length;
  assert.ok(warnsOf(plan) > baseWarn, 'top-scored plan adds router warnings');
  const alt = plan.alternatives.find(p => warnsOf(p) <= baseWarn);
  assert.ok(alt, 'a ranked alternative has no extra warnings');
  assert.ok(alt.metrics.area <= plan.metrics.area + 1e-6, 'alternative is no larger');
});

test('auto-arrange maps a mirrored member\'s overhang to the other side', () => {
  // the board reaches 5 mm past its own left edge; only the left has a rail,
  // so unmirrored it fits and mirrored the reach runs off the right side
  for (const mir of [false, true]) {
    const plan = PanelAuto.arrange({
      members: [{ id: 'm0', rot: 0, mir, bb: [0, 0, 40, 20], copies: 1, overhang: { l: 5, b: 0, r: 0, t: 0 } }], allowRot: false,
      gapX: 2, gapY: 2, padX: 20, padY: 20, method: 'vcut',
      options: [{ gapX: 2, gapY: 2, padL: 20, padB: 10, padR: 0, padT: 10, frame: 'tb' }],
    });
    assert.strictEqual(plan.overhang.offPanel, mir ? 1 : 0, 'mirror ' + mir);
  }
});

test('fill gives every alternative plan its copy counts', () => {
  const members = [
    { id: 'a', rot: 0, bb: [0, 0, 30, 20], copies: 1 },
    { id: 'b', rot: 0, bb: [0, 0, 20, 20], copies: 1 },
  ];
  const opt = { gapX: 2, gapY: 2, padL: 5, padB: 5, padR: 5, padT: 5, frame: 'tb' };
  const plan = PanelAuto.fill({ members, alternatives: 4, gapX: 2, gapY: 2, padX: 10, padY: 10, method: 'vcut', panelMin: [70, 70], panelMax: [130, 130], options: [opt] });
  assert.ok(plan && plan.alternatives && plan.alternatives.length, 'fill returns alternatives');
  for (const a of plan.alternatives) {
    assert.deepStrictEqual(a.copies, plan.copies);
    assert.strictEqual(a.copyLabel, plan.copyLabel);
  }
});
