'use strict';
// Bounds on the IndexedDB nets cache: byte estimate and eviction choice.
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../www/nets-cache.js');

test('deltaBytes counts typed buffers, arrays and strings', () => {
  const d = {
    v: 2, seq: 1000, bb: new Float64Array(4), idx: new Int32Array(10),
    ids: new Int32Array(10), split: [],
  };
  const b = C.deltaBytes(d);
  assert.ok(b >= 32 + 4 * 8 + 10 * 4 * 2 - 1, 'typed buffers are counted in full');
  assert.ok(b < 2000, 'small delta stays small: ' + b);
  const big = { ...d, split: Array.from({ length: 100 }, (_, i) => [i, [[0, [0, 0, 1, 1], new Float64Array(16)]]]) };
  assert.ok(C.deltaBytes(big) > b + 100 * 128);
});

test('evictKeys keeps the newest boards within count and byte budgets', () => {
  const entries = [
    { key: 'old', t: 1, bytes: 10 }, { key: 'mid', t: 2, bytes: 10 },
    { key: 'new', t: 3, bytes: 10 }, { key: 'cur', t: 4, bytes: 10 },
  ];
  assert.deepEqual(C.evictKeys(entries, 'cur', 10, 100, 4), []);
  assert.deepEqual(C.evictKeys(entries, 'cur', 10, 100, 3), ['old']);
  assert.deepEqual(C.evictKeys(entries, 'cur', 10, 100, 1).sort(), ['mid', 'new', 'old']);
  // 25-byte budget fits two 10-byte boards (newest first), not three
  assert.deepEqual(C.evictKeys(entries, 'cur', 10, 25, 40), ['mid', 'old']);
});

test('evictKeys uses delta size for legacy records without a bytes field', () => {
  const entries = [
    { key: 'legacy', t: 1, delta: { bb: new Float64Array(100) } },
    { key: 'cur', t: 2, bytes: 10 },
  ];
  assert.deepEqual(C.evictKeys(entries, 'cur', 10, 500, 40), ['legacy']);
  assert.deepEqual(C.evictKeys(entries, 'cur', 10, 1000, 40), []);
});

test('a delta larger than the whole budget is not cached', () => {
  assert.equal(C.canKeep(C.NETS_BUDGET), true);
  assert.equal(C.canKeep(C.NETS_BUDGET + 1), false);
  assert.ok(C.NETS_BUDGET <= 512 * 1024 * 1024, 'budget stays well under a gigabyte');
  assert.equal(C.NETS_KEEP, 40);
});

test('cache hits touch a small side record instead of rewriting the delta', () => {
  const key = 'abcd';
  assert.equal(C.touchKey(key), 't:abcd');
  assert.equal(C.isTouchKey(C.touchKey(key)), true);
  assert.equal(C.isTouchKey(key), false);
  // a touch record wins over the timestamp stored with the delta
  const entries = C.entriesFromRecords([
    { key: 'a', value: { t: 1, bytes: 10, delta: { big: 1 } } },
    { key: C.touchKey('a'), value: { t: 99 } },
    { key: 'b', value: { t: 50, bytes: 20 } },
    { key: 'd', value: { t: 200, bytes: 10 } },
    { key: C.touchKey('ghost'), value: { t: 500 } },
  ]);
  assert.deepEqual(entries.map(e => [e.key, e.t, e.bytes]), [['a', 99, 10], ['b', 50, 20], ['d', 200, 10]]);
  // eviction drops the oldest by touched time, ignoring orphan touch records
  assert.deepEqual(C.evictKeys(entries, 'b', 20, 1000, 1), ['a']);
});

test('the worker touches a side record on hit and cleans touches on evict', () => {
  const fs = require('fs'), path = require('path');
  const src = fs.readFileSync(path.join(__dirname, '..', 'www', 'gerber-worker.js'), 'utf8');
  assert.match(src, /st\.put\(\{ t: Date\.now\(\) \}, NetsCache\.touchKey\(key\)\)/);
  assert.doesNotMatch(src, /put\(touch, key\)/);
  assert.match(src, /NetsCache\.entriesFromRecords\(entries\)/);
  assert.match(src, /st\.delete\(NetsCache\.touchKey\(k\)\)/);
});

test('the worker uses the cache bounds and falls back cleanly on quota errors', () => {
  const fs = require('fs'), path = require('path');
  const src = fs.readFileSync(path.join(__dirname, '..', 'www', 'gerber-worker.js'), 'utf8');
  assert.match(src, /'nets-cache\.js'/);
  assert.match(src, /NetsCache\.deltaBytes/);
  assert.match(src, /NetsCache\.evictKeys/);
  assert.match(src, /st\.clear\(\)/);
  assert.match(src, /NetsCache\.canKeep/);
});
