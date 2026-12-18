'use strict';
// Fast `L`/`OB`/`OS` line path in parseOdbFeatures: same output as the generic
// split path for CRLF, tabs, attributes, odd spacing, exponents and surfaces.
const test = require('node:test');
const assert = require('node:assert');
const OF = require('../www/odb-features.js');

test('parseOdbFeatures fast path: L, OB/OS and fallbacks match the generic path', () => {
  const text = [
    'UNITS=MM',
    '$0 r1',
    '@0 Name',
    'L 1.25 2.5 -3.75 4 0 P ;0=x',
    '   L\t5 6 7 8 0 N',
    'S P 0',
    'OB 1 2 I',
    'OS 3 4',
    'OS 5.5 6.5',
    'OB 7 8 H',
    'SE',
    'L 1e1 2 3 4 0 P',
    '',
  ].join('\r\n');
  const ops = OF.parseOdbFeatures(text, () => undefined);
  assert.equal(ops.length, 4);
  assert.deepEqual(ops[0].pts, [1.25, 2.5, -3.75, 4]);
  assert.equal(ops[0].neg, false);
  assert.deepEqual(ops[0].attrs, { Name: 'x' });
  assert.equal(ops[0].rec, 'L');
  assert.deepEqual(ops[1].pts, [5, 6, 7, 8]);
  assert.equal(ops[1].neg, true);
  const surf = ops[2];
  assert.equal(surf.rec, 'S');
  assert.equal(surf.rings.length, 2);
  assert.deepEqual(surf.rings[0], [1, 2, 3, 4, 5.5, 6.5]);
  assert.deepEqual(surf.rings[1], [7, 8]);
  assert.deepEqual(surf.holes, [false, true]);
  assert.deepEqual(ops[3].pts, [10, 2, 3, 4]);
  assert.equal(ops[3].neg, false);
  assert.equal(ops[3].fi, 3);
});
