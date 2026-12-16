/* CAMView — parts/nets list group headers (one per board variant).
 * Each header collapses the rows under it, so the keyboard needs a real
 * button that says whether the group is open and which rows it controls.
 * Pure string/ID helpers, no DOM. Classic script (window.ListHead) + require(). */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ListHead = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  // DOM id of the container holding a variant's rows; aria-controls points here.
  function rowsId(id) { return 'listRows-' + String(id == null ? '' : id).replace(/[^A-Za-z0-9_-]/g, '_'); }

  // DOM id of the header button itself, so focus can be restored after the
  // list is re-rendered (innerHTML replaces the focused node).
  function headId(id) { return 'listHead-' + String(id == null ? '' : id).replace(/[^A-Za-z0-9_-]/g, '_'); }

  // Spoken name: variant, layout file and how many rows are underneath.
  // The open/closed state is carried by aria-expanded, not repeated here.
  function headLabel(o) {
    const unit = o.count === 1 ? (o.unitOne || o.unit || 'item') : (o.unit || 'items');
    const n = o.count == null ? '' : `, ${o.count} ${unit}`;
    return `${o.label}: ${o.layout}${n}`;
  }

  // Markup for one group header. data-toggle keeps the delegated click/tap
  // handler working for mouse and keyboard alike (Enter/Space click a button).
  function head(o) {
    const title = `${o.label}: ${o.layout} - click to ${o.collapsed ? 'expand' : 'collapse'}`;
    return `<button type="button" class="listHead ${o.cls || ''}${o.active ? ' active' : ''}"`
      + ` id="${headId(o.id)}" data-toggle="${esc(o.id)}"`
      + ` aria-expanded="${o.collapsed ? 'false' : 'true'}" aria-controls="${rowsId(o.id)}"`
      + ` aria-label="${esc(headLabel(o))}" title="${esc(title)}">`
      + `<span class="tw" aria-hidden="true">${o.collapsed ? '▸' : '▾'}</span>`
      + `<span class="ln" aria-hidden="true">${esc(o.label)}: ${esc(o.layout)}</span>`
      + `<span class="c" aria-hidden="true">${o.count == null ? '' : esc(o.count)}</span></button>`;
  }

  // Wrapper around the rows a header controls. Always rendered (empty and
  // hidden while collapsed) so the aria-controls target always exists.
  function rows(o, inner, hidden) {
    return `<div class="listRows" id="${rowsId(o.id)}" role="group" aria-label="${esc(headLabel(o))}"${hidden ? ' hidden' : ''}>${inner || ''}</div>`;
  }

  return { rowsId, headId, headLabel, head, rows };
});
