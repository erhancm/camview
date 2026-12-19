'use strict';
// 3D section caps: cross-section intervals and cap quad geometry.
const test = require('node:test');
const assert = require('node:assert');
const load = () => import('../www/board3d-section-caps.js');

const square = (x0, y0, x1, y1) => [x0, y0, x1, y0, x1, y1, x0, y1];

test('sectionIntervals: rectangle cross-section, clipped to the section edge', async () => {
  const { sectionIntervals } = await load();
  const regions = [{ outer: square(-5, -5, 5, 5), holes: [] }];
  assert.deepStrictEqual(sectionIntervals(regions, 'x', 0, -10, 10), [[-5, 5]]);
  assert.deepStrictEqual(sectionIntervals(regions, 'x', 0, 0, 10), [[0, 5]]);
  assert.deepStrictEqual(sectionIntervals(regions, 'y', 0, -10, 10), [[-5, 5]]);
  assert.deepStrictEqual(sectionIntervals(regions, 'x', 20, -10, 10), []);
  assert.deepStrictEqual(sectionIntervals(null, 'x', 0, -10, 10), []);
});

test('sectionIntervals: holes split the cut and touching regions are unioned', async () => {
  const { sectionIntervals } = await load();
  const withHole = [{ outer: square(-10, -10, 10, 10), holes: [square(-2, -2, 2, 2)] }];
  assert.deepStrictEqual(sectionIntervals(withHole, 'x', 0, -20, 20), [[-10, -2], [2, 10]]);
  const two = [
    { outer: square(-10, -10, 10, -5), holes: [] },
    { outer: square(-10, 5, 10, 10), holes: [] },
  ];
  assert.deepStrictEqual(sectionIntervals(two, 'x', 0, -20, 20), [[-10, -5], [5, 10]]);
  const joined = [
    { outer: square(-10, -10, 10, 0), holes: [] },
    { outer: square(-10, 0, 10, 10), holes: [] },
  ];
  assert.deepStrictEqual(sectionIntervals(joined, 'x', 0, -20, 20), [[-10, 10]]);
});

test('sectionCapPlan: four planes just inside the kept area with outward normals', async () => {
  const { sectionCapPlan } = await load();
  const regions = [{ outer: square(-100, -100, 100, 100), holes: [] }];
  const plan = sectionCapPlan({ x0: -10, y0: -20, x1: 30, y1: 40 }, regions, 0.001);
  assert.strictEqual(plan.length, 4);
  const by = Object.fromEntries(plan.map(p => [p.name, p]));
  assert.ok(Math.abs(by.x0.coord - -9.999) < 1e-12);
  assert.ok(Math.abs(by.x1.coord - 29.999) < 1e-12);
  assert.ok(Math.abs(by.y0.coord - -19.999) < 1e-12);
  assert.ok(Math.abs(by.y1.coord - 39.999) < 1e-12);
  assert.deepStrictEqual(by.x0.normal, [-1, 0, 0]);
  assert.deepStrictEqual(by.x1.normal, [1, 0, 0]);
  assert.deepStrictEqual(by.y0.normal, [0, -1, 0]);
  assert.deepStrictEqual(by.y1.normal, [0, 1, 0]);
  assert.deepStrictEqual(by.x0.intervals, [[-20, 40]]);
  assert.deepStrictEqual(by.y1.intervals, [[-10, 30]]);
});

test('buildSectionCaps: six vertices per interval, unit height, plane normals', async () => {
  const { buildSectionCaps } = await load();
  const geo = buildSectionCaps([{ name: 'x0', coord: 4, normal: [-1, 0, 0], intervals: [[1, 3], [5, 6]] }]);
  assert.strictEqual(geo.position.length, 2 * 6 * 3);
  assert.strictEqual(geo.normal.length, geo.position.length);
  for (let i = 0; i < geo.position.length; i += 3) {
    assert.strictEqual(geo.position[i], 4);
    assert.ok(Math.abs(geo.position[i + 2]) === 0.5);
    assert.deepStrictEqual(geo.normal.slice(i, i + 3), [-1, 0, 0]);
  }
  assert.deepStrictEqual(buildSectionCaps([]).position, []);
});

test('sectionHasMaterial: inside, enclosing, outside and edge-touching rectangles', async () => {
  const { sectionHasMaterial } = await load();
  const regions = [{ outer: square(-10, -10, 10, 10), holes: [] }];
  const r = (x0, y0, x1, y1) => ({ x0, y0, x1, y1 });
  assert.strictEqual(sectionHasMaterial(r(-1, -1, 1, 1), regions), true);
  assert.strictEqual(sectionHasMaterial(r(-50, -50, 50, 50), regions), true);
  assert.strictEqual(sectionHasMaterial(r(11, -1, 12, 1), regions), false);
  assert.strictEqual(sectionHasMaterial(r(10, -1, 12, 1), regions), false); // touches only
  assert.strictEqual(sectionHasMaterial(r(9, 9, 12, 12), regions), true);
  assert.strictEqual(sectionHasMaterial({ x0: 0, y0: 0, x1: 0, y1: 1 }, regions), false);
  assert.strictEqual(sectionHasMaterial(null, regions), false);
});

test('sectionHasMaterial: rectangles inside a hole are empty, crossing it is not', async () => {
  const { sectionHasMaterial } = await load();
  const regions = [{ outer: square(-10, -10, 10, 10), holes: [square(-2, -2, 2, 2)] }];
  const r = (x0, y0, x1, y1) => ({ x0, y0, x1, y1 });
  assert.strictEqual(sectionHasMaterial(r(-1, -1, 1, 1), regions), false);
  assert.strictEqual(sectionHasMaterial(r(1, -1, 3, 1), regions), true);
  assert.strictEqual(sectionHasMaterial(r(-20, -20, 20, 20), regions), true);
  // a second, disconnected region still counts
  const two = [...regions, { outer: square(20, 20, 30, 30), holes: [] }];
  assert.strictEqual(sectionHasMaterial(r(21, 21, 22, 22), two), true);
});
