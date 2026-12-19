/* ARIA keyboard model for the Panel settings dialog tabs (Profile, Layout, ...).
 * Loaded as window.PanelDialogTabs and via require() in Node. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PanelDialogTabs = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // Index of the tab to activate for a key press on the tab strip (Left/Right
  // wrap around, Home/End go to the ends), or -1 when the key is not a tab key.
  function step(key, index, count) {
    if (!(count > 0) || !(index >= 0) || index >= count) return -1;
    if (key === 'Home') return 0;
    if (key === 'End') return count - 1;
    if (key === 'ArrowRight') return (index + 1) % count;
    if (key === 'ArrowLeft') return (index + count - 1) % count;
    return -1;
  }

  return { step };
});
