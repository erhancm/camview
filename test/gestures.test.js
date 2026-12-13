'use strict';
// Touch gesture math (www/gestures.js). Pure functions, no DOM.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function load() {
  const source = fs.readFileSync(path.join(__dirname, '..', 'www', 'gestures.js'), 'utf8');
  const context = vm.createContext({ window: {}, performance });
  vm.runInContext(source, context);
  return context.window.Gestures;
}
const G = load();

test('loads as a classic script and exposes the gesture helpers', () => {
  for (const k of ['zoomAt', 'pinchView', 'pinchViewRot', 'distance', 'midpoint', 'angleBetween', 'angleDelta', 'TapTracker', 'onLongPress']) {
    assert.strictEqual(typeof G[k], 'function', k);
  }
});

test('zoomAt keeps the world point under the cursor fixed', () => {
  const view = { s: 2, ox: 100, oy: 50 };
  const cx = 300, cy = 200;
  const world = [(cx - view.ox) / view.s, (cy - view.oy) / view.s];
  const out = G.zoomAt(view, 3, cx, cy, 0.01, 1e6);
  assert.equal(out.s, 6);
  assert.ok(Math.abs((cx - out.ox) / out.s - world[0]) < 1e-9);
  assert.ok(Math.abs((cy - out.oy) / out.s - world[1]) < 1e-9);
});

test('zoomAt clamps to the zoom range without moving the anchor', () => {
  const view = { s: 2, ox: 0, oy: 0 };
  const out = G.zoomAt(view, 100, 10, 10, 0.5, 5);
  assert.equal(out.s, 5);
  assert.ok(Math.abs((10 - out.ox) / out.s - 5) < 1e-9); // world point (10-0)/2 = 5
});

test('pinchView: spreading fingers zooms in about the midpoint', () => {
  const start = { s: 2, ox: 100, oy: 100 };
  const mid0 = [200, 200], mid1 = [200, 200];
  const out = G.pinchView(start, mid0, mid1, 100, 200, 0.01, 1e6);
  assert.equal(out.s, 4);
  // the world point under the midpoint does not move
  assert.ok(Math.abs((200 - out.ox) / out.s - (200 - 100) / 2) < 1e-9);
});

test('pinchView: moving the fingers pans, even without spreading', () => {
  const start = { s: 2, ox: 100, oy: 100 };
  const out = G.pinchView(start, [200, 200], [260, 180], 100, 100, 0.01, 1e6);
  assert.equal(out.s, 2);
  assert.ok(Math.abs(out.ox - 160) < 1e-9);
  assert.ok(Math.abs(out.oy - 80) < 1e-9);
});

test('pinchView clamps the scale and keeps the anchor', () => {
  const start = { s: 2, ox: 0, oy: 0 };
  const out = G.pinchView(start, [0, 0], [0, 0], 10, 1000, 0.5, 6);
  assert.equal(out.s, 6);
});

test('TapTracker: a second tap in time and place is a double tap', () => {
  const taps = new G.TapTracker(350, 30);
  assert.equal(taps.tap(100, 100, 1000), false);
  assert.equal(taps.tap(110, 104, 1200), true);
  assert.equal(taps.tap(500, 500, 3000), false); // far away and late
  assert.equal(taps.tap(500, 500, 3100), true);
});

test('TapTracker: slow or distant taps are not a double tap', () => {
  const taps = new G.TapTracker(300, 20);
  assert.equal(taps.tap(100, 100, 0), false);
  assert.equal(taps.tap(100, 100, 400), false); // too slow
  assert.equal(taps.tap(100, 100, 500), true);  // ...but this pair is close in time
  assert.equal(taps.tap(200, 100, 600), false); // too far
});

test('distance and midpoint', () => {
  assert.equal(G.distance({ x: 0, y: 0 }, { x: 3, y: 4 }), 5);
  const mid = G.midpoint({ x: 0, y: 0 }, { x: 10, y: 6 });
  assert.equal(mid[0], 5);
  assert.equal(mid[1], 3);
});

test('pinchViewRot: a twist keeps the world point under the midpoint', () => {
  const start = { s: 2, ox: 100, oy: 50, rot: 0 };
  const mid = [200, 200];
  const out = G.pinchViewRot(start, mid, mid, 100, 100, Math.PI / 2, 0.01, 1e6);
  assert.equal(out.s, 2);
  assert.equal(out.rot, Math.PI / 2);
  // world (50, -75) was under the midpoint; after the turn it still is
  const u = 50 * out.s, v = -(-75) * out.s;
  assert.ok(Math.abs(out.ox + (0 * u - 1 * v) - 200) < 1e-9);
  assert.ok(Math.abs(out.oy + (1 * u + 0 * v) - 200) < 1e-9);
});

test('pinchViewRot: scale and twist combine without moving the midpoint', () => {
  const start = { s: 2, ox: 100, oy: 50, rot: 0 };
  const mid = [200, 200];
  const out = G.pinchViewRot(start, mid, mid, 100, 200, Math.PI / 2, 0.01, 1e6);
  assert.equal(out.s, 4);
  const u = 50 * out.s, v = -(-75) * out.s;
  assert.ok(Math.abs(out.ox + (0 * u - 1 * v) - 200) < 1e-9);
  assert.ok(Math.abs(out.oy + (1 * u + 0 * v) - 200) < 1e-9);
});

test('angleDelta wraps across the ±π seam', () => {
  assert.ok(Math.abs(G.angleDelta(3, -3) - (2 * Math.PI - 6)) < 1e-12);
  assert.ok(Math.abs(G.angleDelta(-3, 3) + (2 * Math.PI - 6)) < 1e-12);
  assert.equal(G.angleDelta(0.2, 0.2), 0);
});
