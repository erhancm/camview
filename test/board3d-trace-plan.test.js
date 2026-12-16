'use strict';
// Which channels the 3D build traces, and so how many trace workers it warms
// (www/board3d-trace-plan.js). A panel traces one copy and the rails, twice a
// side: twelve jobs against a pool that used to hold six.
const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../www/board3d-trace-plan.js');
const snapOf = (copies, source = {}) => ({ source, copies });

test('a board traces six channels, a panel twelve', async () => {
  const P = await load();
  assert.equal(P.traceChannels(snapOf(null)), 6);
  assert.equal(P.traceChannels(snapOf([])), 6);
  assert.equal(P.traceChannels(snapOf([[1, 0, 0, 1]])), 6, 'one copy is a board');
  const q = [[1, 0, 0, 1], [0, 1, -1, 0], [-1, 0, 0, -1], [0, -1, 1, 0], [-1, 0, 0, 1]];
  assert.equal(P.traceChannels(snapOf(q)), 12, '2x2 panel of quarter-turned copies');
  assert.ok(P.TRACE_POOL_MAX >= 12, 'the pool holds a panel build');
});

test('a copy turned off a quarter is not traced as a panel', async () => {
  const P = await load();
  const c = Math.SQRT1_2;
  assert.equal(P.panelTraceable(snapOf([[1, 0, 0, 1], [c, -c, c, c]])), false);
  assert.equal(P.traceChannels(snapOf([[1, 0, 0, 1], [c, -c, c, c]])), 6);
  assert.equal(P.panelTraceable({ copies: [[1, 0, 0, 1], [1, 0, 0, 1]] }), false, 'no source design');
  assert.equal(P.panelTraceable(null), false);
});
