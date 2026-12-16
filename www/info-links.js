/* CAMView — properties-pane links (net, part, pin and Simulate entries).
 * These used to be <a> anchors without href: mouse-only, not focusable and
 * silent to screen readers. Now they are real buttons sharing the .lnk look.
 * Pure string helper, no DOM. Classic script (window.InfoLinks) + require(). */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.InfoLinks = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  // attr is one of net | part | sim; the click delegation in app-ui.js and
  // app-sim.js looks for those same data-* names.
  function lnk(attr, value, label) {
    const a = String(attr == null ? '' : attr).replace(/[^a-z]/g, '');
    return `<button type="button" class="lnk" data-${a}="${esc(value)}">${esc(label)}</button>`;
  }

  return { lnk };
});
