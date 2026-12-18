'use strict';
// Bounds of the coordinate-driven 3D wall samplers (www/board3d.js and
// www/board3d-data.js): ringPieces, routeWallLines + capTest, skirtWalls.
// A malformed outline or panel can carry huge or non-finite coordinates;
// the samplers must stay within their point budget instead of running on.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const B = require('../www/board3d-data.js');

const src = fs.readFileSync(path.join(__dirname, '..', 'www', 'board3d.js'), 'utf8');
function grab(name) {
  const at = src.indexOf('function ' + name + '(');
  assert.ok(at >= 0, name + ' found in board3d.js');
  let i = src.indexOf('{', at), depth = 0;
  for (; i < src.length; i++) {
    const c = src[i];
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (!depth) break; }
  }
  return src.slice(at, i + 1);
}
class Geo { constructor() { this.attrs = {}; } setAttribute(n, a) { this.attrs[n] = a.array; return this; } setIndex(a) { this.index = a.array; return this; } }
class Attr { constructor(arr) { this.array = arr; } }
const ctx = { THREE: { BufferGeometry: Geo, BufferAttribute: Attr }, Float32Array, Float64Array, D3: { regionTest: () => () => true } };
vm.createContext(ctx);
vm.runInContext(['chainWalls', 'holeRing', 'capTest', 'routeWallLines', 'skirtWalls'].map(grab).join('\n') +
  '\nthis.f = { chainWalls, routeWallLines, capTest, skirtWalls };', ctx);
const { routeWallLines, capTest, skirtWalls } = ctx.f;

test('ringPieces: a huge outline edge is sampled at most 65536 times and stays finite', () => {
  const ring = [0, 0, 1e12, 0, 1e12, 1, 0, 1];
  let calls = 0;
  const t0 = Date.now();
  const p = B.ringPieces(ring, () => { calls++; return 1; });
  assert.ok(Date.now() - t0 < 3000, 'bounded time');
  assert.ok(calls <= 65536 + 128, 'samples ' + calls);
  assert.ok(p[1] && p[1].length === 1, 'the ring still yields its wall');
});

test('ringPieces: a ring with a non-finite vertex yields no wall instead of spinning', () => {
  const t0 = Date.now();
  assert.deepEqual(B.ringPieces([0, 0, Infinity, 0, Infinity, 10, 0, 10], () => 1), {});
  assert.deepEqual(B.ringPieces([0, 0, NaN, 0, 10, 10, 0, 10], () => 1), {});
  assert.ok(Date.now() - t0 < 500);
});

test('capTest: huge and non-finite capsules do not fill an unbounded grid', () => {
  const t0 = Date.now();
  const inCap = capTest([{ x1: 0, y1: 0, x2: 1e9, y2: 0, r: 1 }, { x1: 0, y1: 0, x2: 0, y2: 0, r: 1 }, { x1: Infinity, y1: 0, x2: 0, y2: 0, r: 1 }]);
  assert.ok(inCap(5e8, 0.5), 'the huge capsule still contains its middle');
  assert.ok(!inCap(5e8, 5), 'and not the space beside it');
  assert.ok(inCap(0.5, 0), 'the small capsule is found');
  assert.ok(Date.now() - t0 < 500, 'bounded time');
  const one = capTest([{ x1: 0, y1: 0, x2: 0, y2: 0, r: 1 }]);
  assert.ok(one(0.5, 0), 'inside');
  assert.ok(!one(0.5, 0, 0), 'a capsule does not contain itself');
});

test('routeWallLines: a huge router slot is sampled within the point budget', () => {
  const caps = [{ x1: 0, y1: 0, x2: 1e9, y2: 0, r: 1 }, { x1: 0, y1: 0, x2: 0, y2: 0, r: NaN }];
  const t0 = Date.now();
  const out = routeWallLines(caps, [], () => false, 0);
  assert.ok(Date.now() - t0 < 3000, 'bounded time');
  assert.equal(out.length, 1, 'the non-finite slot is skipped, the huge one yields its ring');
  const q = out[0];
  assert.ok(!q.open, 'all of the ring faces material');
  assert.ok(q.length / 2 <= 65536 + 128, 'points ' + q.length / 2);
  assert.ok(q.every(Number.isFinite), 'finite coordinates');
});

test('routeWallLines: an ordinary slot keeps its full outline at 0.1 mm sampling', () => {
  const out = routeWallLines([{ x1: 0, y1: 0, x2: 10, y2: 0, r: 0.5 }], [], () => false, 0);
  assert.equal(out.length, 1);
  assert.ok(!out[0].open);
  assert.ok(out[0].length / 2 > 120, 'sampled along the slot, points ' + out[0].length / 2);
});

test('skirtWalls: a huge border is sampled within the point budget', () => {
  const t0 = Date.now();
  const g = skirtWalls(-1e6, -1e6, 1e6, 1e6, 0.001, true, true);
  assert.ok(Date.now() - t0 < 3000, 'bounded time');
  const quads = g.attrs.position.length / 12;
  assert.ok(quads > 1000 && quads <= 65536 + 128, 'quads ' + quads);
  assert.ok([...g.attrs.position].every(Number.isFinite), 'finite positions');
});

test('skirtWalls: an ordinary close-up border keeps its point count; a non-finite one is empty', () => {
  const g = skirtWalls(0, 0, 3, 2, 1, true, true);
  assert.equal(g.attrs.position.length, 10 * 12, '3+2+3+2 points at 1 mm');
  const bad = skirtWalls(NaN, 0, 1, 1, 1, true, true);
  assert.equal(bad.attrs.position.length, 0, 'non-finite border yields no wall');
});
