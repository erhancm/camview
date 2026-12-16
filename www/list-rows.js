/* CAMView — keyboard model for the parts/nets list rows.
 * Rows are click-only divs rebuilt on every tab switch, filter keystroke and
 * design load, so the keyboard gets one roving tab stop that remembers the
 * last focused row, plus arrow / Home / End / Page keys between rows.
 * Pure helpers, no DOM. Classic script (window.ListRows) + require(). */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ListRows = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // Stable identity of a row across re-renders: the part or net it stands for.
  // Parts, nets and schematic-check rows all carry one of these data-* values.
  function key(ds) {
    if (!ds) return '';
    if (ds.part) return 'part:' + ds.part;
    if (ds.net) return 'net:' + ds.net;
    if (ds.nets) return 'nets:' + ds.nets;
    return '';
  }

  // Which row owns the single tab stop: the remembered one while it is still
  // in the list, otherwise the first row. -1 when the list has no rows.
  function stop(keys, wanted) {
    if (!keys.length) return -1;
    const i = keys.indexOf(wanted);
    return i >= 0 ? i : 0;
  }

  // Enter and Space run the focused row, as they do a real button.
  function activates(k) { return k === 'Enter' || k === ' ' || k === 'Spacebar'; }

  // Row index for a navigation key, or -1 when the key is something else (the
  // caller leaves the event alone so Tab and typing keep working). No wrap.
  function step(k, i, n, page) {
    if (n <= 0 || i < 0) return -1;
    const pg = page > 0 ? page : 1;
    if (k === 'ArrowDown') return Math.min(i + 1, n - 1);
    if (k === 'ArrowUp') return Math.max(i - 1, 0);
    if (k === 'Home') return 0;
    if (k === 'End') return n - 1;
    if (k === 'PageDown') return Math.min(i + pg, n - 1);
    if (k === 'PageUp') return Math.max(i - pg, 0);
    return -1;
  }

  return { key, stop, activates, step };
});
