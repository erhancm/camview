/* CAMView — accessible name for a panel finding's Show button.
 * A finding with a place (a bounding box) gets a Show button that zooms the
 * panel to it and outlines the spot. Pure helper, no DOM. Classic script
 * (window.PanelFindings) + require(). */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PanelFindings = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // Spoken name of the Show button: what it does, then the finding cut to
  // its first ~80 characters (the row's text is read in full anyway).
  function label(f) {
    let text = (f && f.text) ? String(f.text).trim().replace(/\s+/g, ' ') : 'finding';
    if (text.length > 80) text = text.slice(0, 80).replace(/\s+\S*$/, '') + '…';
    return 'Show on the panel: ' + text;
  }

  return { label };
});