'use strict';
// The parser takes a fast path for the common `X<num>Y<num>D03*` flash line
// (item 142). Spacing the same line forces the general parser, so comparing
// the two proves the fast path produces identical geometry, and the explicit
// numeric cases pin the rewritten coordinate padding.
const test = require('node:test');
const assert = require('node:assert/strict');
const G = require('../www/gerber.js');

const HEAD = '%FSLAX35Y35*%\n%MOMM*%\n%ADD10C,1*%\nD10*\n';
const parse = body => G.parseGerber(HEAD + body + 'M02*', 'stars-fast.gbr');

test('fast flash lines produce the same items as space-separated ones', () => {
  const fast = parse('X1000000Y2000000D03*\nX-1500000Y500000D03*\n');
  const slow = parse('X1000000 Y2000000 D03*\nX-1500000 Y500000 D003*\n');
  assert.equal(fast.items.length, 2);
  assert.deepEqual(fast.items, slow.items);
  assert.equal(fast.items[0].cx, 10);
  assert.equal(fast.items[0].cy, 20);
  assert.equal(fast.items[1].cx, -15);
  assert.equal(fast.items[1].cy, 5);
});

test('fast path follows relative (G91) positions and falls back on decimals', () => {
  const fast = parse('G91*\nX1000000Y2000000D03*\nX-250000Y100000D03*\nX1.5Y-2.25D03*\n');
  const slow = parse('G91*\nX1000000 Y2000000 D03*\nX-250000 Y100000 D003*\nX1.5 Y-2.25 D03*\n');
  assert.deepEqual(fast.items, slow.items);
  assert.equal(fast.items[0].cx, 10);
  assert.equal(fast.items[1].cx, 7.5);
  assert.equal(fast.items[1].cy, 21);
  assert.equal(fast.items[2].cx, 9);
  assert.equal(fast.items[2].cy, 18.75);
});

test('trailing-zero-suppressed coordinates keep their scale', () => {
  const p = G.parseGerber('%FSTAX35Y35*%\n%MOMM*%\n%ADD10C,1*%\nD10*\nX1Y12D03*\nM02*', 'tz.gbr');
  assert.equal(p.items[0].cx, 100); // "1" -> 10000000 / 1e5
  assert.equal(p.items[0].cy, 120); // "12" -> 12000000 / 1e5
});

test('D003 and non-flash lines still take the general path', () => {
  const p = parse('X1000000Y2000000D003*\n');
  assert.equal(p.items.length, 1);
  assert.equal(p.items[0].cx, 10);
});
