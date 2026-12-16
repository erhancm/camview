/* CAMView — keyboard access for the panel findings list.
 * A finding with a place (a bounding box) can be clicked to zoom the panel to
 * it and outline the spot. That used to be mouse-only; the list item now carries
 * a button role with a roving-ish single tab stop per list and Enter/Space
 * activates it. Pure helpers, no DOM. Classic script (window.PanelFindings) +
 * require(). */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PanelFindings = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // Spoken name for a finding: its text, plus a hint that it can be activated
  // to show where on the panel, when it carries a spot.
  function label(f) {
    const text = (f && f.text) ? String(f.text).trim() : 'finding';
    return f && f.bb ? text + '. Enter shows where on the panel.' : text;
  }

  // Keys that activate a finding.
  function activates(key) {
    return key === 'Enter' || key === ' ' || key === 'Spacebar';
  }

  return { label, activates };
});