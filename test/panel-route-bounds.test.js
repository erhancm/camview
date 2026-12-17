'use strict';
// Bounds of the coordinate-driven router samplers in www/panel-route.js:
// section edge samples (0.25 mm), the dense offset path (0.2 mm) and the
// hand-slot board checks (0.2 mm). Huge or non-finite coordinates must not
// turn a fixed millimetre step into billions of samples.
const test = require('node:test');
const assert = require('node:assert/strict');
const PR = require('../www/panel-route.js');
const PM = require('../www/panel-mill.js');
const Panel = require('../www/panel.js');

const mkP = () => ({
  w: 50, h: 30, circles: [], edgeHits: [], vscores: [], vcut: null,
  rules: { millGap: 2, millGapMin: 0.2 }, settings: { rout: { bit: 2, overrun: 0.5 } },
  boards: [{ m: [1, 0, 0, 1, 0, 0], bb: [0, 0, 50, 30], row: 0, col: 0 }],
});
const mkG = loops => ({ loops, prims: [].concat(...loops), ix: PM.index([].concat(...loops)), rect: false, bridges: [] });

test('sectionRuns: huge edges are sampled within the shared budget and stay finite', () => {
  const P = mkP(), G = mkG([PM.rectPrims([0, 5, 1e12, 25])]);
  const t0 = Date.now();
  const { sections } = PR.sectionRuns(P, G, [], [], 1);
  assert.ok(Date.now() - t0 < 3000, 'bounded time');
  assert.equal(sections.length, 1);
  const sm = sections[0].samples;
  assert.ok(sm.length > 1000, 'the huge edges are still represented');
  assert.ok(sm.length <= 65536 + 16, 'samples ' + sm.length);
  assert.ok(sm.every(s => Number.isFinite(s[0]) && Number.isFinite(s[1]) && Number.isFinite(s[2])), 'all samples finite');
  // the offset path of that section is bounded too
  const t1 = Date.now();
  const paths = PR.routeSection(P, G, sections[0], 1);
  assert.ok(Date.now() - t1 < 3000, 'bounded offset path');
  assert.ok(paths.every(p => p.every(Number.isFinite)), 'finite paths');
});

test('sectionRuns / routeSection: non-finite edges are skipped, not sampled', () => {
  const P = mkP();
  const G = mkG([[
    { k: 'ln', x0: 0, y0: 5, x: Infinity, y: 5 },
    { k: 'ln', x0: Infinity, y: 5, x: 10, y: 25 },
    { k: 'ln', x0: 10, y: 25, x: 0, y: 25 },
    { k: 'ln', x0: 0, y: 25, x: 0, y: 5 },
  ]]);
  const t0 = Date.now();
  const { sections } = PR.sectionRuns(P, G, [], [], 1);
  assert.ok(Date.now() - t0 < 3000, 'bounded time');
  for (const sec of sections) {
    assert.ok(sec.samples.every(s => Number.isFinite(s[0]) && Number.isFinite(s[1])), 'finite samples only');
    const paths = PR.routeSection(P, G, sec, 1);
    assert.ok(paths.every(p => p.every(Number.isFinite)), 'finite paths only');
  }
});

test('routDrc: huge hand slots check the board within a shared sample budget', () => {
  const BB = [10, 20, 60, 50];
  const tiny = { profile: 'generic', method: 'vcut', rows: 1, cols: 1, frame: 'none' };
  const t0 = Date.now();
  const P = Panel.layout(BB, Object.assign({}, tiny, { routAdd: [{ x0: 0, y0: 30, x1: 1e12, y1: 30 }] }), { copper: [], outline: [] });
  assert.ok(Date.now() - t0 < 3000, 'bounded time');
  assert.ok(P.findings.some(f => f.level === 'error' && /cuts into copy 1/.test(f.text)), 'the crossing is still found');
  // several huge slots share one budget, and a slot far away finds nothing
  const t1 = Date.now();
  const Q = Panel.layout(BB, Object.assign({}, tiny, {
    routAdd: [{ x0: 0, y0: 1e9, x1: 1e12, y1: 1e9 }, { x0: 0, y0: 2e9, x1: 1e12, y1: 2e9 }, { x0: 0, y0: 30, x1: 1e12, y1: 30 }],
  }), { copper: [], outline: [] });
  assert.ok(Date.now() - t1 < 3000, 'bounded time for several slots');
  assert.ok(Q.findings.some(f => f.level === 'error' && /cuts into copy 1/.test(f.text)));
  // a non-finite hand slot never enters the settings
  assert.deepEqual(Panel.normalize(Object.assign({}, tiny, { routAdd: [{ x0: 0, y0: 0, x1: Infinity, y1: 0 }] })).routAdd, []);
});
