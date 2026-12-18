/* CAMView — bounds the IndexedDB copper-connectivity cache.
 *
 * Estimates how many bytes a cached nets delta takes and picks the oldest
 * cached boards to drop so the store stays under both a total byte budget and
 * a board-count cap. Loaded by the gerber worker and via require() in tests. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.NetsCache = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  // A dense board's delta can be ~40 MB, so a plain 40-board cap could grow
  // the cache to 1.6 GB and fill the browser's storage quota.
  const NETS_BUDGET = 256 * 1024 * 1024;
  const NETS_KEEP = 40;

  function valueBytes(v) {
    if (v == null) return 0;
    if (ArrayBuffer.isView(v)) return v.byteLength;
    const t = typeof v;
    if (t === 'string') return v.length * 2;
    if (t === 'number' || t === 'boolean') return 8;
    if (Array.isArray(v)) {
      let n = 16 + v.length * 8;
      for (let i = 0; i < v.length; i++) n += valueBytes(v[i]);
      return n;
    }
    if (t === 'object') {
      let n = 16;
      for (const k in v) n += k.length * 2 + valueBytes(v[k]);
      return n;
    }
    return 0;
  }
  const deltaBytes = delta => valueBytes(delta);

  function canKeep(bytes, budget = NETS_BUDGET) { return bytes <= budget; }

  // entries: [{ key, t, bytes? }] currently in the store (including the new
  // key). Keeps the newest entries that fit in both limits; returns the keys
  // to delete. The entry being saved is always kept here (canKeep guards it).
  function evictKeys(entries, curKey, curBytes, budget = NETS_BUDGET, keep = NETS_KEEP) {
    const all = entries.slice().sort((a, b) => (b.t || 0) - (a.t || 0));
    const del = [];
    let total = 0, count = 0;
    for (const e of all) {
      if (e.key === curKey) { total += curBytes; count++; continue; }
      const size = e.bytes != null ? e.bytes : valueBytes(e.delta);
      if (count < keep && total + size <= budget) { total += size; count++; }
      else del.push(e.key);
    }
    return del;
  }

  return { NETS_BUDGET, NETS_KEEP, deltaBytes, evictKeys, canKeep };
});
