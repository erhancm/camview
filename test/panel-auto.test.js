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
