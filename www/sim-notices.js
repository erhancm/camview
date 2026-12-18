/* CAMView — sim-notices: warning notices and dismissal memory for the RF
 * Simulation Studio. Pure (no DOM) so the UI and tests share one rule:
 * a dismissed notice stays hidden only for the exact value that triggered it;
 * when the triggering value changes, the notice comes back. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SimNotices = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MAX_DISMISSED = 64;

  function slug(s) {
    return String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'notice';
  }

  function hash(s) {
    let h = 0x811c9dc5;
    const t = String(s == null ? '' : s);
    for (let i = 0; i < t.length; i++) {
      h ^= t.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  }

  // Keep only string → string pairs; cap the map so old dismissals cannot grow
  // the saved studio settings without bound.
  function normalizeDismissed(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    const keys = Object.keys(raw);
    const start = Math.max(0, keys.length - MAX_DISMISSED);
    for (let i = start; i < keys.length; i++) {
      const k = keys[i], v = raw[k];
      if (typeof k === 'string' && k && typeof v === 'string') out[k] = v;
    }
    return out;
  }

  // A warning check becomes a notice. The trigger is the warning's own wording
  // (which includes the numbers that produced it); the id names the finding.
  function noticesFromChecks(checks) {
    const warns = (Array.isArray(checks) ? checks : [])
      .filter(c => c && c.level === 'warn')
      .map(c => {
        const title = String(c.title || 'Notice');
        const text = String(c.text || '');
        return { base: 'sim:' + slug(title), title, text, trigger: title + '|' + text };
      });
    const counts = new Map();
    for (const w of warns) counts.set(w.base, (counts.get(w.base) || 0) + 1);
    return warns.map(w => ({
      id: counts.get(w.base) > 1 ? w.base + '-' + hash(w.text).slice(0, 6) : w.base,
      source: 'sim',
      level: 'warn',
      title: w.title,
      text: w.text,
      trigger: w.trigger,
    }));
  }

  // A calculator warning (for example the covered-microstrip extrapolation
  // note) keyed by the calculator and the value that triggered it.
  function calcNotice(id, title, warning, triggerText) {
    const msg = String(warning == null ? '' : warning).trim();
    if (!msg) return null;
    const t = String(triggerText == null ? msg : triggerText);
    return {
      id: 'calc:' + slug(id),
      source: 'calc',
      level: 'warn',
      title: String(title || 'Notice'),
      text: msg,
      trigger: msg + '|' + t,
    };
  }

  function isDismissed(dismissed, notice) {
    return !!(notice && dismissed && typeof dismissed === 'object' && dismissed[notice.id] === notice.trigger);
  }

  function filterNotices(list, dismissed) {
    return (Array.isArray(list) ? list : []).filter(n => n && !isDismissed(dismissed, n));
  }

  function dismiss(dismissed, notice) {
    const out = normalizeDismissed(dismissed);
    if (!notice || !notice.id) return out;
    delete out[notice.id];
    out[notice.id] = String(notice.trigger == null ? '' : notice.trigger);
    const keys = Object.keys(out);
    for (let i = 0; i < keys.length - MAX_DISMISSED; i++) delete out[keys[i]];
    return out;
  }

  return { MAX_DISMISSED, slug, hash, normalizeDismissed, noticesFromChecks, calcNotice, isDismissed, filterNotices, dismiss };
});
