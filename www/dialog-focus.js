/* CAMView — keyboard focus for the floating Panel settings window.
 *
 * #dlgPanel (Panel settings) is a role="dialog" panel opened from the
 * ribbon (Display Colors is a native modal <dialog> now). While it is open: focus moves into the
 * dialog, Tab / Shift+Tab cycle inside it, Escape closes it even when a text
 * field inside has focus, and closing returns focus to the control that
 * opened it. Pure tab-wrap math is exported for tests; DOM listeners are only
 * installed when bind() is called in the browser.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DialogFocus = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]';
  const openDialogs = [];
  let lastOutside = null, listening = false;

  // Next focus stop for Tab (shift=false) or Shift+Tab (shift=true) among `n`
  // stops. cur is -1 when focus is on the dialog itself (before the first stop).
  // null when the dialog has no focusable control.
  function wrapTab(n, cur, shift) {
    if (!(n > 0)) return null;
    if (cur < 0 || cur >= n) return shift ? n - 1 : 0;
    if (shift) return cur === 0 ? n - 1 : cur - 1;
    return cur === n - 1 ? 0 : cur + 1;
  }

  function shown(el) {
    if (!el || !el.isConnected || el.hidden) return false;
    return el.getClientRects().length > 0;
  }

  // Focusable controls inside the dialog, in DOM order: skips disabled and
  // removed controls and the -1 roving tab stops of the colours grid.
  function tabbables(dialog) {
    const out = [];
    for (const el of dialog.querySelectorAll(FOCUSABLE)) {
      if (el.disabled) continue;
      const ti = el.getAttribute('tabindex');
      if (ti !== null && Number(ti) < 0) continue;
      if (!shown(el)) continue;
      out.push(el);
    }
    return out;
  }

  function ensureListeners(doc) {
    if (listening) return;
    listening = true;
    // Remember the control the user came from (focus stays on it while closed).
    doc.addEventListener('focusin', e => {
      const rec = openDialogs[openDialogs.length - 1];
      if (rec && rec.dialog.contains(e.target)) return;
      lastOutside = e.target && e.target !== doc.body ? e.target : null;
    }, true);
    doc.addEventListener('keydown', e => {
      const rec = openDialogs[openDialogs.length - 1];
      if (!rec) return;
      const dlg = rec.dialog, active = doc.activeElement;
      // A native <dialog> opened on top keeps its own Escape/Tab handling.
      if (active && active.closest && active.closest('dialog[open]')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (typeof rec.opts.close === 'function') rec.opts.close();
        else dlg.hidden = true;
        return;
      }
      if (e.key !== 'Tab') return;
      const items = tabbables(dlg);
      if (!items.length) { e.preventDefault(); dlg.focus({ preventScroll: true }); return; }
      const cur = items.indexOf(active); // -1 for the dialog itself or outside
      e.preventDefault();
      items[wrapTab(items.length, cur, e.shiftKey)].focus();
    }, true);
  }

  // Bind one dialog element. opts.trigger is the ribbon button that opens it
  // (used when the previous focus outside the dialog is gone); opts.close, if
  // given, runs on Escape instead of setting hidden.
  function bind(dialog, opts) {
    if (!dialog) return null;
    if (dialog.__dialogFocus) return dialog.__dialogFocus;
    const o = Object.assign({}, opts || {});
    const doc = dialog.ownerDocument || document;
    ensureListeners(doc);
    if (!dialog.hasAttribute('tabindex')) dialog.setAttribute('tabindex', '-1');
    const rec = { dialog, opts: o, opener: null };
    dialog.__dialogFocus = rec;
    let wasHidden = dialog.hidden;

    const open = () => {
      let cand = lastOutside;
      if ((!cand || cand === doc.body) && doc.activeElement && doc.activeElement !== doc.body) cand = doc.activeElement;
      if (cand && (cand === dialog || dialog.contains(cand))) cand = o.trigger || null;
      rec.opener = cand || o.trigger || doc.activeElement;
      if (!openDialogs.includes(rec)) openDialogs.push(rec);
      try { dialog.focus({ preventScroll: true }); } catch (err) { dialog.focus(); }
    };
    const close = () => {
      const i = openDialogs.indexOf(rec);
      if (i >= 0) openDialogs.splice(i, 1);
      const target = rec.opener || o.trigger || lastOutside;
      rec.opener = null;
      if (target && target.isConnected && target !== doc.body && !dialog.contains(target) && shown(target)) {
        try { target.focus({ preventScroll: true }); } catch (err) { /* ignore */ }
      }
    };
    // Every opener and closer toggles the hidden attribute, so watch that.
    const mo = new MutationObserver(() => {
      if (dialog.hidden === wasHidden) return;
      wasHidden = dialog.hidden;
      if (!dialog.hidden) open(); else close();
    });
    mo.observe(dialog, { attributes: true, attributeFilter: ['hidden'] });
    if (!dialog.hidden) open();
    return rec;
  }

  return { bind, wrapTab, tabbables };
});
