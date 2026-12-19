'use strict';
// Field-map label layout: fitting a title and picking a free label box.
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../www/sim-viz-field-layout.js');

test('fitFont shrinks to fit, then truncates with an ellipsis', () => {
  const ctx = {
    font: '',
    measureText(txt) {
      const size = parseFloat(/(\d+(?:\.\d+)?)px/.exec(this.font)[1]);
      return { width: String(txt).length * size };
    },
  };
  const shrunk = L.fitFont(ctx, 'abcdefghij', 80, s => s + 'px sans-serif', 12, 6);
  assert.equal(shrunk.size, 8);
  assert.equal(shrunk.text, 'abcdefghij');
  const cut = L.fitFont(ctx, 'abcdefghij', 25, s => s + 'px sans-serif', 12, 6);
  assert.equal(cut.size, 6);
  assert.equal(cut.text, 'abc…');
  assert.ok(cut.text.length <= 4);
  const empty = L.fitFont(ctx, 'abcdef', 5, s => s + 'px sans-serif', 12, 6);
  assert.equal(empty.text, '');
});

test('pickLabel skips boxes outside the bounds and colliding ones', () => {
  const bounds = { x0: 0, y0: 0, x1: 100, y1: 50 };
  const placed = [L.boxAt(50, 25, 20, 14)];
  const spot = L.pickLabel([[50, 25], [95, 25], [20, 25], [50, 10]], 20, 14, placed, bounds, 2);
  assert.ok(spot, 'finds a candidate');
  assert.equal(spot.x, 20);
  assert.equal(spot.y, 25);
  assert.equal(L.overlaps(spot.box, placed[0], 2), false);
  assert.equal(L.pickLabel([[50, 25]], 20, 14, placed, bounds, 2), null);
  assert.equal(L.pickLabel([[-5, 10]], 20, 14, [], bounds, 2), null);
});
