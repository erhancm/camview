// Unit tests for the aperture flash builder extracted from gerber-parse.js.
const test = require('node:test');
const assert = require('node:assert');
const { createApertureKit } = require('../www/gerber-aperture.js');

const kit = (scale = 1) => {
  const warnings = [];
  return { warnings, ...createApertureKit({ warn: m => warnings.push(m), scale: () => scale }) };
};

test('circle flash carries its round hole and honours unit scale', () => {
  const { flashItems } = kit(2);
  const out = flashItems({ type: 'C', params: [1, 0.5] }, 10, 20);
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].t, 'poly');
  assert.strictEqual(out[0].holes.length, 1);
  assert.ok(out[0].holes[0].length > 8);
});

test('block aperture children are translated to the flash point', () => {
  const { flashItems } = kit();
  const ap = { type: 'BLOCK', children: [{ t: 'circ', cx: 0, cy: 0, r: 1, w: 0 }] };
  const out = flashItems(ap, 5, -3);
  assert.strictEqual(out[0].cx, 5);
  assert.strictEqual(out[0].cy, -3);
});

test('macro primitives: rotation, exposure-off flag and unsupported warning', () => {
  const { flashItems, warnings } = kit();
  const ap = {
    type: 'M1', params: [2],
    macro: {
      prims: [
        { code: 1, args: ['1', '$1', '0', '0', '0'] },
        { code: 1, args: ['0', '0.5', '0', '0', '0'] },
        { code: 9, args: ['0'] },
      ],
    },
  };
  const out = flashItems(ap, 0, 0);
  assert.strictEqual(out.length, 2);
  assert.strictEqual(out[0].r, 1);
  assert.ok(!out[0].off);
  assert.ok(out[1].off);
  assert.strictEqual(out[1].r, 0.25);
  assert.deepStrictEqual(warnings, ['Aperture macro primitive 9 is not supported; skipped.']);
});

test('unknown aperture without macro warns instead of throwing', () => {
  const { flashItems, warnings } = kit();
  assert.deepStrictEqual(flashItems({ type: 'ZZ', params: [] }, 0, 0), []);
  assert.deepStrictEqual(warnings, ['Unknown aperture type "ZZ" ignored.']);
  assert.deepStrictEqual(flashItems(null, 0, 0), []);
  assert.deepStrictEqual(warnings[1], 'Flash without a selected aperture ignored.');
});
