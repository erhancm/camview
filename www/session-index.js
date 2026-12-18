/* CAMView — session store layout: a small tab index plus one record per tab.
 *
 * Saving used to put every open tab (each with its full file text) in one
 * IndexedDB record, so a reload had to read and clone all tabs' files before
 * the tab that was on screen could start parsing. The store now keeps a small
 * index under the old 'tabs' key — tab ids, titles and the display names the
 * tab bar needs, plus the key of each tab's own record — while each tab's file
 * text lives under 'tab:<id>'. Boot reads the index and the active tab only.
 *
 * Pure data shaping: no DOM, no IndexedDB. Loaded as a classic script (global
 * SessionIndex) and via require() in the Node tests.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SessionIndex = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const VERSION = 2, PREFIX = 'tab:';

  function payloadKey(id) { return PREFIX + id; }

  // The little a tab bar needs before its files are read.
  function slimVariant(v) {
    if (!v || !v.source) return null;
    const out = { source: { name: v.source.name || '', kind: v.source.kind || '' } };
    if (v.sch) out.sch = { name: v.sch.name || '' };
    return out;
  }

  // Summary of a full tab payload (the shape saveSession builds) for the index.
  function summarize(tab) {
    return {
      id: tab.id, title: tab.title || '',
      primary: slimVariant(tab.primary),
      comparison: slimVariant(tab.comparison),
      key: payloadKey(tab.id),
    };
  }

  // Is this the small index record (as opposed to a v1 payload of every tab)?
  function isIndex(record) {
    return !!(record && record.v === VERSION && Array.isArray(record.tabs));
  }

  function indexRecord(active, entries) {
    return { v: VERSION, active: active || null, tabs: entries };
  }

  // Keys the index points at: records a save must keep.
  function referencedKeys(entries) {
    const keys = new Set();
    for (const e of entries) if (e && e.key) keys.add(e.key);
    return keys;
  }

  return { VERSION, PREFIX, payloadKey, summarize, isIndex, indexRecord, referencedKeys };
});
