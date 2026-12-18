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

function scanBB(op) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  if (op.rings) {
    for (const p of op.rings) for (let i = 0; i < p.length; i += 2) {
      if (p[i] < x0) x0 = p[i]; if (p[i + 1] < y0) y0 = p[i + 1];
      if (p[i] > x1) x1 = p[i]; if (p[i + 1] > y1) y1 = p[i + 1];
    }
  } else {
    const p = op.pts, e = op.w / 2;
    for (let i = 0; i < p.length; i += 2) {
      if (p[i] - e < x0) x0 = p[i] - e; if (p[i + 1] - e < y0) y0 = p[i + 1] - e;
      if (p[i] + e > x1) x1 = p[i] + e; if (p[i + 1] + e > y1) y1 = p[i + 1] + e;
    }
  }
  return [x0, y0, x1, y1];
}

test('parseOdbFeatures fast path: P, OC/OE and precomputed bounding boxes', () => {
  const text = [
    'UNITS=MM',
    '$0 r1000',
    '$1 rect2000x1000',
    '@0 Name',
    'P 1 2 0 P 0 0 ;0=pad',
    'P 4 5 -1 0 2 N 0 0',
    'P 6 7 1 N 0 8 45 ;0=rot',
    'P 1e0 2 0 P 0 0',
    'S P 0',
    'OB 0 0 I',
    'OS 2 0',
    'OC 2 2 1 1 N',
    'OE',
    'SE',
    'L 0 0 3 4 0 N',
    'A 1 0 0 1 0 0 0 N 0 Y',
  ].join('\n');
  const ops = OF.parseOdbFeatures(text, () => undefined);
  assert.equal(ops.length, 7);
  for (const op of ops) assert.deepEqual(op.bb, scanBB(op), op.rec + ' bbox matches a scan of its points');

  const pad = ops[0];
  assert.equal(pad.rec, 'P'); assert.equal(pad.sym, 'r1000');
  assert.equal(pad.x, 1); assert.equal(pad.y, 2); assert.equal(pad.size, 1);
  assert.equal(pad.neg, false); assert.deepEqual(pad.attrs, { Name: 'pad' });
  assert.ok(Math.abs(pad.rings[0][0] - 1.5) < 1e-9 && Math.abs(pad.rings[0][1] - 2) < 1e-9);

  const resized = ops[1];
  assert.equal(resized.rec, 'P'); assert.equal(resized.neg, true);
  assert.equal(resized.x, 4); assert.equal(resized.y, 5); assert.equal(resized.size, 2);
  assert.equal(resized.fi, 1);

  const rotated = ops[2];
  assert.equal(rotated.rec, 'P'); assert.equal(rotated.neg, true);
  assert.equal(rotated.sym, 'rect2000x1000'); assert.equal(rotated.size, 1);
  assert.ok(Math.abs(rotated.rings[0][0] - (6 - Math.SQRT1_2 * 1.5)) < 1e-9);
  assert.ok(Math.abs(rotated.rings[0][1] - (7 + Math.SQRT1_2 * 0.5)) < 1e-9);
  assert.deepEqual(rotated.attrs, { Name: 'rot' });

  // exponent coordinates take the generic split fallback and still get a bbox
  assert.equal(ops[3].rec, 'P'); assert.equal(ops[3].x, 1); assert.equal(ops[3].y, 2);

  const surf = ops[4];
  assert.equal(surf.rec, 'S');
  assert.equal(surf.rings.length, 1);
  assert.deepEqual(surf.rings[0].slice(0, 2), [0, 0]);
  assert.deepEqual(surf.rings[0].slice(-2), [2, 2]);
  assert.ok(surf.rings[0].length > 4, 'OC arc points were appended');
  assert.deepEqual(surf.holes, [false]);
  assert.ok(Math.abs(surf.bb[2] - (1 + Math.SQRT2)) < 1e-9);
  assert.equal(surf.bb[3], 2);

  const line = ops[5];
  assert.equal(line.rec, 'L'); assert.equal(line.neg, true);
  assert.deepEqual(line.bb, [-0.5, -0.5, 3.5, 4.5]);

  const arc = ops[6];
  assert.equal(arc.rec, 'A'); assert.equal(arc.neg, true);
  assert.ok(arc.pts.length > 4);
  assert.deepEqual(arc.bb, scanBB(arc));
});

test('repeated pads reuse cached transforms without sharing point arrays; a symbol redefinition resets the cache', () => {
  const text = [
    'UNITS=MM',
    '$0 r1000',
    'P 1 2 0 P 0 0',
    'P 11 12 0 P 0 0',
    'P 3 4 0 P 0 4',
    '$0 rect2000x1000',
    'P 5 6 0 P 0 0',
  ].join('\n');
  const ops = OF.parseOdbFeatures(text, () => undefined);
  assert.equal(ops.length, 4);
  for (const op of ops) assert.deepEqual(op.bb, scanBB(op));

  // Same symbol and orientation at a shifted origin: the cached relative
  // offsets are added per pad and each pad owns its own array.
  assert.equal(ops[0].rings[0].length, ops[1].rings[0].length);
  for (let j = 0; j < ops[0].rings[0].length; j += 2) {
    assert.ok(Math.abs((ops[1].rings[0][j] - ops[0].rings[0][j]) - 10) < 1e-12);
    assert.ok(Math.abs((ops[1].rings[0][j + 1] - ops[0].rings[0][j + 1]) - 10) < 1e-12);
  }
  assert.notEqual(ops[0].rings[0], ops[1].rings[0]);
  const first = ops[1].rings[0][0];
  ops[0].rings[0][0] = 999;
  assert.equal(ops[1].rings[0][0], first, 'editing one pad must not touch another');

  // Mirrored placement on X (orientation 4).
  assert.ok(Math.abs(ops[2].rings[0][0] - 2.5) < 1e-9 && Math.abs(ops[2].rings[0][1] - 4) < 1e-9);

  // A later $0 line replaces the shape instead of using the first symbol's cache.
  assert.equal(ops[3].sym, 'rect2000x1000');
  assert.equal(ops[3].size, 1);
  assert.deepEqual(ops[3].bb, scanBB(ops[3]));
  assert.ok(ops[3].rings[0].length <= 8, 'rect symbol, not the earlier 40-gon');
});

test('parseOdbFeatures tight OS run handles CRLF, leading spaces and stops at OC/OE', () => {
  const text = [
    'UNITS=MM',
    'S P 0',
    'OB 0 0',
    'OS 1 0',
    'OS 1 1  ',
    '  OS 0 1',
    'OC 0 0 0.5 0.5 N',
    'OS 0 0',
    'OE',
    'SE',
  ].join('\r\n');
  const ops = OF.parseOdbFeatures(text, () => undefined);
  assert.equal(ops.length, 1);
  const surf = ops[0];
  assert.equal(surf.rec, 'S');
  assert.equal(surf.rings.length, 1);
  const r = surf.rings[0];
  assert.deepEqual(r.slice(0, 6), [0, 0, 1, 0, 1, 1]);
  // the OC arc adds points before the final OS 0 0
  assert.ok(r.length > 10);
  assert.deepEqual(r.slice(-2), [0, 0]);
  assert.deepEqual(surf.holes, [false]);
  assert.deepEqual(surf.bb, scanBB(surf));
});

test('parseOdbFeatures OC fast path handles CRLF, trailing spaces and later semicolons', () => {
  const text = [
    'UNITS=MM',
    '$0 r1000',
    '@0 Name',
    'S P 0',
    'OB 0 0',
    'OC -1 0 -0.5 0.5 N  ',
    'OC 0 -1 0.5 -0.5 N\t',
    'OE',
    'SE',
    'L 0 0 1 1 0 P',
    'L 1 1 2 2 0 P ;0=x',
  ].join('\r\n');
  const ops = OF.parseOdbFeatures(text, () => undefined);
  assert.equal(ops.length, 3);
  const surf = ops[0];
  assert.equal(surf.rec, 'S');
  assert.equal(surf.rings.length, 1);
  // two OC arcs tessellated in order (each ≥ 2 points) plus the OB start point
  assert.ok(surf.rings[0].length > 10);
  assert.deepEqual(surf.rings[0].slice(-2), [0, -1]);
  assert.deepEqual(surf.bb, scanBB(surf));
  assert.deepEqual(ops[1].attrs, {});
  assert.deepEqual(ops[2].attrs, { Name: 'x' });
});

test('pad orientations alternate through the cached transform path without changing points', () => {
  // The same symbol placed with different orientations, mirroring, scale and
  // a free angle in a row: the per-symbol "last transform" shortcut must
  // switch cleanly and give exactly the points a fresh single-pad parse gives.
  const def = ['UNITS=MM', '$0 rect2000x1000'];
  const pads = [
    'P 5 5 0 P 0 0',
    'P 5 5 0 P 0 2',
    'P 5 5 0 P 0 1',
    'P 5 5 0 P 0 4',
    'P 5 5 0 P 0 0',
    'P 5 5 -1 0 2 P 0 0',
    'P 5 5 0 P 0 8 45',
    'P 5 5 0 P 0 3',
  ];
  const ops = OF.parseOdbFeatures(def.concat(pads).join('\n'), () => undefined);
  assert.equal(ops.length, pads.length);
  for (let i = 0; i < pads.length; i++) {
    const single = OF.parseOdbFeatures(def.concat([pads[i]]).join('\n'), () => undefined);
    assert.deepEqual(ops[i].rings, single[0].rings, pads[i]);
    assert.deepEqual(ops[i].bb, single[0].bb, pads[i] + ' bbox');
  }
});

test('parseOdbFeatures attribute and number fast paths keep split-path semantics', () => {
  // Unique-ish attribute tokens (spaces, extra '=' signs, empty comma slots)
  // must parse exactly like kv.trim().split('='), and fused number scanning
  // must keep accepting leading '+', tabs and multiple spaces.
  const text = [
    'UNITS=MM',
    '$0 r1000',
    '@0 A',
    '@1 B',
    '@2 C',
    'L 1 2 3 4 0 P ;0=1, 1 = two words ,2=a=b',
    'L 1 2 3 4 0 P ;0=v;ID=7',
    'L 1 2 3 4 0 P ;0=1,,1=2',
    'L 1 2 3 4 0 P ;',
    'L 1 2 3 4 0 P ; 0 = spaced ',
    'L +1.5 2  3 4 0 P',
    'L\t1 2 3 4 0 P',
  ].join('\n');
  const ops = OF.parseOdbFeatures(text, () => undefined);
  assert.equal(ops.length, 7);
  assert.deepEqual(ops[0].attrs, { A: '1', B: ' two words', C: 'a' });
  assert.deepEqual(ops[1].attrs, { A: 'v;ID' });
  assert.deepEqual(ops[2].attrs, { A: true, B: '2' });
  assert.deepEqual(ops[3].attrs, {});
  assert.deepEqual(ops[4].attrs, { A: ' spaced' });
  assert.deepEqual(ops[5].pts, [1.5, 2, 3, 4]);
  assert.deepEqual(ops[6].pts, [1, 2, 3, 4]);
  assert.ok(Object.isFrozen(ops[0].attrs));
});
