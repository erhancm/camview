/* CAMView — safe CSV cells for spreadsheet consumers.
 *
 * A design can arrive from an untrusted Gerber/ODB++/PADS file and carry names
 * such as `=HYPERLINK(...)`. When an exported CSV is opened in Excel, Sheets
 * or LibreOffice a cell starting with = + - @ (or a tab / carriage return) can
 * run as a formula. safeText() prefixes such text with an apostrophe so it
 * stays text; real numbers (including negative coordinates) are left alone.
 * quote() and quoted() apply RFC 4180 quoting on top.
 *
 * Pure module: classic script (window.CsvCell) and require() in Node. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CsvCell = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const FORMULA = /^[\s]*[=+\-@\t\r]/;
  const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;
  function safeText(v) {
    const s = v == null ? '' : String(v);
    if (!FORMULA.test(s)) return s;
    if (NUMBER.test(s.trim())) return s;
    return "'" + s;
  }
  function quote(v) {
    const s = safeText(v);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function quoted(v) {
    return '"' + safeText(v).replace(/"/g, '""') + '"';
  }
  return { safeText, quote, quoted };
});
