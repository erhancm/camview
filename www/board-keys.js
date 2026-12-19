// CAMView — when a key belongs to an open dialog or text field instead of the board.
/* The 2D board shortcuts (F fill mode, H fit, B flip, 0 reset, M measure, L labels,
 * C colours, Escape, +/- zoom) listen on the window. Without this check they also
 * fire behind an open dialog (a modal <dialog>, the floating Colors/Panel windows)
 * and while the user is typing, so pressing "l" in the Export dialog would toggle
 * the board's labels behind it. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BoardKeys = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // Typing fields keep their letters; a checkbox is a toggle, not typing.
  const FIELD = 'select, textarea, input:not([type=checkbox]), [contenteditable=""], [contenteditable="true"]';
  // Native modal dialogs and the two floating dialog windows cover the board.
  // RF Studio docked beside the board (.st-docked) does not cover it: keys typed
  // inside it stay there, keys on the board still reach the board.
  const DIALOG = 'dialog[open], #dlgColors:not([hidden]), #dlgPanel:not([hidden])';
  const COVER = 'dialog[open]:not(.st-docked), #dlgColors:not([hidden]), #dlgPanel:not([hidden])';

  // True when the board shortcuts must not run for this event target.
  // `doc` also catches an open dialog whose focus has landed outside it.
  function blocked(target, doc) {
    const el = target && target.closest ? target : null;
    if (el && el.closest(FIELD)) return true;
    if (el && el.closest(DIALOG)) return true;
    const d = doc || (el && el.ownerDocument);
    return !!(d && d.querySelector && d.querySelector(COVER));
  }

  return { blocked };
});
