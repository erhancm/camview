// Unit tests for the aperture-macro geometry module split out of gerber-aperture.js.
const test = require('node:test');
const assert = require('node:assert');
const { createMacroKit } = require('../www/gerber-macro.js');
const { createApertureKit } = require('../www/gerber-aperture.js');

const kit = (scale = 1) => {
  const warnings = [];
  return { warnings, ...createMacroKit({ warn: m => warnings.push(m), scale: () => scale }) };
};

test('macro expressions use the flash parameters and unit scale', () => {
  const { macroItems } = kit(2);
  const out = macroItems({ prims: [{ code: 1, args: ['1', '$1', '0', '0', '0'] }] }, [3], 10, 20);
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].t, 'circ');
  assert.strictEqual(out[0].r, 3);
  assert.strictEqual(out[0].cx, 10);
});

test('rotation about the macro origin moves the primitive centre', () => {
  const { macroItems } = kit();
  const out = macroItems({ prims: [{ code: 5, args: ['1', '6', '1', '0', '2', '90'] }] }, [], 0, 0);
  assert.strictEqual(out[0].t, 'poly');
  const xs = out[0].pts.filter((_, i) => i % 2 === 0), ys = out[0].pts.filter((_, i) => i % 2 === 1);
  assert.ok(Math.abs((Math.min(...xs) + Math.max(...xs)) / 2) < 1e-6);
  assert.ok(Math.abs((Math.min(...ys) + Math.max(...ys)) / 2 - 1) < 1e-6);
});

test('thermal produces four quadrant pieces and skips degenerate rings', () => {
  const { macroItems } = kit();
  assert.strictEqual(macroItems({ prims: [{ code: 7, args: ['0', '0', '4', '2', '0.5', '0'] }] }, [], 0, 0).length, 4);
  assert.deepStrictEqual(macroItems({ prims: [{ code: 7, args: ['0', '0', '2', '2.5', '0.5', '0'] }] }, [], 0, 0), []);
});

test('moire rings and cross, exposure-off flag, unsupported warning', () => {
  const { macroItems, warnings } = kit();
  const out = macroItems({ prims: [{ code: 6, args: ['0', '0', '4', '0.5', '0.5', '2', '0.2', '3', '0'] }] }, [], 0, 0);
  assert.strictEqual(out.length, 4);
  assert.ok(out[0].holes && out[0].holes[0].length > 8);
  assert.strictEqual(out[2].t, 'poly');
  assert.strictEqual(out[2].closed, false);
  const off = macroItems({ prims: [{ code: 1, args: ['0', '1', '0', '0', '0'] }, { code: 9, args: ['0'] }] }, [], 0, 0);
  assert.strictEqual(off.length, 1);
  assert.ok(off[0].off);
  assert.deepStrictEqual(warnings, ['Aperture macro primitive 9 is not supported; skipped.']);
});

test('deprecated centre-line primitive code 3 matches code 21', () => {
  const { macroItems } = kit();
  const a = macroItems({ prims: [{ code: 3, args: ['1', '2', '4', '0', '0', '0'] }] }, [], 0, 0);
  const b = macroItems({ prims: [{ code: 21, args: ['1', '2', '4', '0', '0', '0'] }] }, [], 0, 0);
  assert.deepStrictEqual(a, b);
  assert.strictEqual(a.length, 1);
  assert.strictEqual(a[0].t, 'poly');
});

test('aperture kit still forwards macro flashes', () => {
  const warnings = [];
  const { flashItems } = createApertureKit({ warn: m => warnings.push(m), scale: () => 1 });
  const out = flashItems({ type: 'M1', params: [], macro: { prims: [{ code: 2, args: ['1', '1', '0', '0', '2', '0', '0'] }] } }, 5, 5);
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].t, 'poly');
  assert.ok(out[0].pts.length === 8);
});

test('cached macro flashes translate independently and follow unit scale', () => {
  const warnings = [];
  let unit = 1;
  const { createApertureKit } = require('../www/gerber-aperture.js');
  const { flashItems } = createApertureKit({ warn: m => warnings.push(m), scale: () => unit });
  const ap = { type: 'M1', params: [], macro: { prims: [{ code: 4, args: ['1', '4', '0', '0', '1', '0', '1', '1', '0', '1', '0', '0', '0'] }] } };
  const a = flashItems(ap, 10, 20), b = flashItems(ap, 30, 40);
  assert.deepStrictEqual(a[0].pts.slice(0, 2), [10, 20]);
  assert.deepStrictEqual(b[0].pts.slice(0, 2), [30, 40]);
  a[0].pts[0] = -999;
  const c = flashItems(ap, 50, 60);
  assert.strictEqual(c[0].pts[0], 50);
  unit = 2;
  const d = flashItems(ap, 0, 0);
  assert.ok(Math.abs(d[0].pts[2] - 2) < 1e-9);
  assert.strictEqual(warnings.length, 0);
});
