'use strict';
// odbArc: tessellated ODB++ arcs. The fast path rotates the start direction by a
// fixed step; these checks pin its geometry (radius, direction, exact end point).
const test = require('node:test');
const assert = require('node:assert/strict');
const { odbArc } = require('../www/odb-features.js');

test('counter-clockwise quarter arc sits on the circle and ends exactly', () => {
  const p = odbArc(1, 0, 0, 1, 0, 0, false); // sweep +90 deg -> 16 segments
  assert.equal(p.length, 32);
  assert.equal(p[p.length - 2], 0);
  assert.equal(p[p.length - 1], 1);
  let prev = 0;
  for (let i = 0; i < p.length - 2; i += 2) {
    assert.ok(Math.abs(Math.hypot(p[i], p[i + 1]) - 1) < 1e-12, 'on the unit circle');
    const a = Math.atan2(p[i + 1], p[i]);
    assert.ok(a > prev, 'angle grows counter-clockwise');
    prev = a;
  }
  assert.ok(Math.abs(p[14] - Math.SQRT1_2) < 1e-12 && Math.abs(p[15] - Math.SQRT1_2) < 1e-12, '45 degree point');
});

test('clockwise arc takes the long way round the same endpoints', () => {
  const p = odbArc(1, 0, 0, 1, 0, 0, true); // sweep -270 deg -> 48 segments
  assert.equal(p.length, 96);
  assert.ok(p[1] < 0, 'first step goes under the chord');
  assert.ok(Math.abs(Math.hypot(p[0], p[1]) - 1) < 1e-12);
  assert.equal(p[p.length - 2], 0);
  assert.equal(p[p.length - 1], 1);
});

test('arc direction decides the side of the chord', () => {
  const ccw = odbArc(1, 0, -1, 0, 0, 0, false);
  const cw = odbArc(1, 0, -1, 0, 0, 0, true);
  assert.equal(ccw.length, 64); // half circle = 32 segments
  assert.equal(cw.length, 64);
  assert.ok(ccw[1] > 0, 'counter-clockwise goes over the top');
  assert.ok(cw[1] < 0, 'clockwise goes under');
  assert.ok(Math.abs(ccw[ccw.length - 2] + 1) < 1e-15 && Math.abs(ccw[ccw.length - 1]) < 1e-15);
});

test('shifted centre and non-unit radius keep their geometry', () => {
  const p = odbArc(12, -3, 10, -1, 10, -3, false); // quarter arc, r = 2
  for (let i = 0; i < p.length; i += 2) assert.ok(Math.abs(Math.hypot(p[i] - 10, p[i + 1] + 3) - 2) < 1e-12);
  assert.equal(p[p.length - 2], 10);
  assert.equal(p[p.length - 1], -1);
});

test('tiny arcs still get two segments and a zero-radius arc collapses to the centre', () => {
  const tiny = odbArc(1, 0, Math.cos(0.05), Math.sin(0.05), 0, 0, false);
  assert.equal(tiny.length, 4); // seg 2 -> one interior point + end point
  assert.ok(tiny[1] > 0 && tiny[1] < 0.1);
  const flat = odbArc(0, 0, 1, 0, 0, 0, false);
  assert.equal(flat[flat.length - 2], 1);
  for (let i = 0; i < flat.length - 2; i += 2) { assert.equal(flat[i], 0); assert.equal(flat[i + 1], 0); }
});

test('odbArcInto appends the same points to an existing ring and returns its new length', () => {
  const { odbArcInto } = require('../www/odb-features.js');
  const ring = [9, 9];
  const end = odbArcInto(ring, 1, 0, 0, 1, 0, 0, false);
  const arc = odbArc(1, 0, 0, 1, 0, 0, false);
  assert.equal(end, ring.length);
  assert.equal(ring.length, 2 + arc.length);
  assert.deepEqual(ring.slice(0, 2), [9, 9]);
  assert.deepEqual(ring.slice(2), arc);
  assert.equal(ring[ring.length - 2], 0);
  assert.equal(ring[ring.length - 1], 1);
});
