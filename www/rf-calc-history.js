/* CAMView — rf-calc-history: in-session recall list for the RF calculator.
 *
 * Pure, DOM-free store for recent calculator results: calculator kind, the raw
 * input field values and a one-line result summary. Re-running the same inputs
 * moves the existing entry to the top instead of duplicating it, the list is
 * capped, and entries can be recalled or cleared. Session-scoped by design —
 * nothing is persisted to localStorage.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RfCalcHistory = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DEFAULT_LIMIT = 6;
  const SUMMARY_MAX = 140;
  const KINDS = {
    vswr: 'VSWR ↔ return loss',
    width: 'Width for Z₀',
    lambda: 'Guided wavelength',
    patch: 'Patch antenna',
    ifa: 'Inverted-F antenna',
    qwt: 'Quarter-wave match',
    ms: 'Microstrip from width',
    embedded: 'Covered microstrip',
    sweep: 'Impedance sweep',
    varsweep: 'Variable sweep',
    solve: 'Constraint solver',
    field: 'Field view',
  };
  const KIND_ORDER = Object.keys(KINDS);

  function cleanText(value, max) {
    const s = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
    return max && s.length > max ? s.slice(0, max - 1) + '…' : s;
  }

  function cleanFields(fields) {
    const out = {};
    if (!fields || typeof fields !== 'object') return out;
    for (const key of Object.keys(fields).sort()) out[key] = cleanText(fields[key]).slice(0, 80);
    return out;
  }

  function signature(entry) {
    return entry.kind + '\u0000' + JSON.stringify(entry.fields);
  }

  function cloneEntry(entry) {
    return {
      kind: entry.kind,
      label: entry.label,
      fields: Object.assign({}, entry.fields),
      summary: entry.summary,
      at: entry.at,
    };
  }

  function createHistory(options) {
    const opts = options || {};
    const limit = Number.isFinite(opts.limit) && opts.limit >= 1 ? Math.floor(opts.limit) : DEFAULT_LIMIT;
    const clock = typeof opts.now === 'function' ? opts.now : () => Date.now();
    let entries = [];

    function add(raw) {
      if (!raw || typeof raw !== 'object') return null;
      const kind = cleanText(raw.kind);
      const summary = cleanText(raw.summary, SUMMARY_MAX);
      if (!kind || !summary) return null;
      const entry = {
        kind,
        label: KINDS[kind] || kind,
        fields: cleanFields(raw.fields),
        summary,
        at: clock(),
      };
      const sig = signature(entry);
      entries = entries.filter(e => signature(e) !== sig);
      entries.unshift(entry);
      if (entries.length > limit) entries.length = limit;
      return cloneEntry(entry);
    }

    function list() { return entries.map(cloneEntry); }
    function clear() { entries = []; }
    function count() { return entries.length; }

    return { add, list, clear, count, limit };
  }

  return { createHistory, KINDS, KIND_ORDER, DEFAULT_LIMIT, SUMMARY_MAX };
});
