'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const N = require('../www/sim-notices.js');

test('noticesFromChecks keeps warnings, makes stable ids and uses the wording as the trigger', () => {
  const checks = [
    { level: 'ok', title: 'Reference plane continuous', text: 'all covered' },
    { level: 'info', title: 'Copper roughness', text: 'smooth' },
    { level: 'warn', title: 'Sweep exceeds quasi-TEM validity', text: 'valid to 4.67 GHz; sweep to 40.00 GHz' },
    { level: 'warn', title: 'Via stub resonance in band', text: 'Via at (1, 2) mm: 22.33 GHz' },
    { level: 'warn', title: 'Via stub resonance in band', text: 'Via at (3, 4) mm: 22.33 GHz' },
  ];
  const out = N.noticesFromChecks(checks);
  assert.equal(out.length, 3);
  assert.equal(out[0].id, 'sim:sweep-exceeds-quasi-tem-validity');
  assert.equal(out[0].source, 'sim');
  assert.match(out[0].trigger, /40\.00 GHz/);
  assert.notEqual(out[1].id, out[2].id, 'duplicate titles stay separate notices');
  assert.equal(out[1].id.startsWith('sim:via-stub-resonance-in-band-'), true);
});

test('a dismissal hides only the exact triggering value and returns when the value changes', () => {
  const before = N.noticesFromChecks([{ level: 'warn', title: 'Sweep exceeds quasi-TEM validity', text: 'valid to 4.67 GHz; sweep to 40.00 GHz' }]);
  const after = N.noticesFromChecks([{ level: 'warn', title: 'Sweep exceeds quasi-TEM validity', text: 'valid to 4.67 GHz; sweep to 50.00 GHz' }]);
  assert.equal(before[0].id, after[0].id);
  const saved = N.dismiss({}, before[0]);
  assert.equal(N.isDismissed(saved, before[0]), true);
  assert.equal(N.filterNotices(before, saved).length, 0);
  assert.equal(N.isDismissed(saved, after[0]), false, 'new value brings the warning back');
  assert.equal(N.filterNotices(after, saved).length, 1);
});

test('calculator notices carry a keyed trigger and ignore empty warnings', () => {
  assert.equal(N.calcNotice('embedded', 'Covered microstrip', ''), null);
  const a = N.calcNotice('embedded', 'Covered microstrip', 'εr,cover = 8.00 differs', '4.400|8.000');
  const b = N.calcNotice('embedded', 'Covered microstrip', 'εr,cover = 9.00 differs', '4.400|9.000');
  assert.equal(a.id, 'calc:embedded');
  assert.equal(a.id, b.id);
  assert.notEqual(a.trigger, b.trigger);
  const saved = N.dismiss({}, a);
  assert.equal(N.isDismissed(saved, a), true);
  assert.equal(N.isDismissed(saved, b), false);
});

test('dismiss is immutable and normalizeDismissed drops bad entries and caps the map', () => {
  const original = { keep: 'v' };
  const next = N.dismiss(original, { id: 'sim:x', trigger: 't1' });
  assert.deepEqual(original, { keep: 'v' });
  assert.equal(next.keep, 'v');
  assert.equal(next['sim:x'], 't1');
  const clean = N.normalizeDismissed({ a: '1', b: 2, c: '3', d: ['x'], '': 'empty' });
  assert.deepEqual(clean, { a: '1', c: '3' });
  const big = {};
  for (let i = 0; i < N.MAX_DISMISSED + 10; i++) big['k' + i] = 'v' + i;
  const trimmed = N.normalizeDismissed(big);
  assert.equal(Object.keys(trimmed).length, N.MAX_DISMISSED);
  assert.equal(trimmed.k0, undefined);
  assert.equal(trimmed['k' + (N.MAX_DISMISSED + 9)], 'v' + (N.MAX_DISMISSED + 9));
});
