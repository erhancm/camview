// Right-click (or touch long press) on the 2D board: one menu for everything.
// On an item: Properties, Zoom to, Highlight net, Hide layer, Measure from
// here, Copy coordinates, then the RF items as their own section. On empty
// board: Fit, Flip, Copy coordinates. In Panel mode a fiducial, tooling hole
// or router slot under the pointer keeps its own right-click (remove it).
let ctxTarget = null; // { h, wx, wy, x, y } of the open menu

function ctxEl() { return $('boardCtx'); }
function hideBoardContext() { const m = ctxEl(); if (m) m.hidden = true; ctxTarget = null; }
// A short note in the status bar that clears itself.
function ctxNote(text) {
  const el = $('stMeas'); if (!el || state.measure) return;
  el.textContent = text;
  setTimeout(() => { if (el.textContent === text && !state.measure) el.textContent = ''; }, 3000);
}
function ctxFmt(v) { return (+v.toFixed(4)).toString(); }
function ctxCopyText(txt) {
  const t = document.createElement('textarea');
  t.value = txt; t.setAttribute('readonly', ''); t.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
  document.body.append(t); t.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  t.remove();
  return ok;
}
// The menu's items for a hit (or null for empty board), as [key, label, opts].
function boardContextItems(h) {
  const out = [], it = h && h.item, part = h && h.part;
  const net = h ? (h.net || (it && it.net) || null) : null;
  if (part || it) {
    out.push(['props', 'Properties']);
    out.push(['zoom', part ? 'Zoom to ' + (part.ref || 'part') : 'Zoom to item']);
    if (net && D.nets[net]) out.push(['net', 'Highlight net ' + net]);
    const l = it && D.layers[it.L];
    if (l) out.push(['hide', 'Hide layer ' + (l.name || l.num)]);
    out.push(['measure', 'Measure from here']);
  } else {
    out.push(['fit', 'Fit board', { key: 'H' }]);
    out.push(['flip', view.side === 'bottom' ? 'Show top side' : 'Show bottom side', { key: 'B' }]);
    out.push(['measure', 'Measure from here']);
  }
  out.push(['copy', 'Copy coordinates']);
  // RF section: the same three items the RF menu had
  const rfList = typeof rfnList === 'function' ? rfnList() : [];
  const rf = [];
  if (!panelOn && it && (net || (typeof simTraceLike === 'function' && simTraceLike(it)))) {
    rf.push(['studio', net ? 'Analyse net ' + net + ' in RF Studio…' : 'Analyse this trace in RF Studio…']);
    if (net) {
      const listed = !!(typeof RfNets !== 'undefined' && RfNets.find(rfList, net));
      rf.push(['add', listed ? net + ' is an RF net' : 'Add ' + net + ' to RF nets', { disabled: listed }]);
    }
  }
  if (!panelOn && rfList.length) rf.push(['check', 'Check RF nets']);
  if (rf.length) out.push(['-', 'RF'], ...rf);
  return out;
}
function showBoardContext(clientX, clientY, offX, offY) {
  const menu = ctxEl();
  if (!menu || !D) return;
  const [wx, wy] = s2w(offX, offY);
  const h = panelOn ? null : hitTest(wx, wy, activeVariant, 4);
  ctxTarget = { h, wx, wy, x: offX, y: offY };
  menu.textContent = '';
  for (const [k, label, o = {}] of boardContextItems(h)) {
    if (k === '-') {
      const s = document.createElement('div'); s.className = 'ctxSep'; s.setAttribute('role', 'separator');
      const t = document.createElement('div'); t.className = 'ctxHead'; t.textContent = label; t.setAttribute('aria-hidden', 'true');
      menu.append(s, t);
      continue;
    }
    const b = document.createElement('button');
    b.type = 'button'; b.setAttribute('role', 'menuitem'); b.dataset.ctx = k;
    b.textContent = label;
    if (o.key) { const kb = document.createElement('kbd'); kb.textContent = o.key; b.append(kb); }
    if (o.disabled) b.disabled = true;
    menu.append(b);
  }
  menu.hidden = false;
  const r = menu.getBoundingClientRect();
  menu.style.left = Math.max(4, Math.min(clientX, innerWidth - r.width - 6)) + 'px';
  menu.style.top = Math.max(4, Math.min(clientY, innerHeight - r.height - 6)) + 'px';
  const first = menu.querySelector('button:not(:disabled)');
  if (first) first.focus();
}
// Show the properties pane if it is folded away or is an overlay rail.
function ctxRevealProps() {
  if (typeof paneDrawers === 'function' && paneDrawers()) { mobileDrawer('right', true); return; }
  if ($('right').classList.contains('collapsed') && typeof paneCollapse === 'function') paneCollapse('right', false);
}
function runBoardContext(k, t) {
  const h = t.h, it = h && h.item, part = h && h.part, net = h ? (h.net || (it && it.net) || null) : null;
  switch (k) {
    case 'props': selectHit(h); ctxRevealProps(); break;
    case 'zoom':
      if (part) selectPart(part.ref, true);
      else { selectHit(h); zoomTo(it.bb, 2, view.side); }
      break;
    case 'net': highlightNet(net, false); break;
    case 'hide': {
      const l = D.layers[it.L]; if (!l) break;
      l.vis = false; syncLayerChecks();
      if (state.selItem === it) clearSel();
      requestDraw(); notify3D();
      ctxNote(`Layer ${l.name || l.num} hidden; tick it in the Layers pane to show it again`);
      break;
    }
    case 'measure':
      if (!state.measure) toggleMeasure(true);
      measClick({ offsetX: t.x, offsetY: t.y, altKey: false, shiftKey: false });
      break;
    case 'copy': {
      const txt = ctxFmt(t.wx) + ', ' + ctxFmt(t.wy);
      const done = () => ctxNote(`Copied ${txt} ${D.unit}`), fail = () => ctxNote(`Could not copy: ${txt} ${D.unit}`);
      // The site's Permissions-Policy turns the async clipboard off
      // (clipboard-write=()); a copy command inside this click still works.
      if (ctxCopyText(txt)) done();
      else if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(done, fail);
      else fail();
      break;
    }
    case 'fit': fit(); break;
    case 'flip': toggleFlip(); break;
    case 'studio': if (window.stOpenStudio) window.stOpenStudio({ item: it, net }); break;
    case 'add': simAddRfNet(net); break;
    case 'check': rfcCheckAll(); break;
  }
}
// The right-click on the canvas: Panel mode's own edit first, then the menu.
function boardContextAt(clientX, clientY, offX, offY) {
  if (!D || mode3d) { hideBoardContext(); return; }
  if (panelOn && typeof panelContextAt === 'function' && panelContextAt(offX, offY)) { hideBoardContext(); return; }
  showBoardContext(clientX, clientY, offX, offY);
}
cv.addEventListener('contextmenu', e => { e.preventDefault(); boardContextAt(e.clientX, e.clientY, e.offsetX, e.offsetY); });
if (ctxEl()) {
  ctxEl().addEventListener('click', e => {
    const btn = e.target.closest('button[data-ctx]');
    if (!btn || btn.disabled) return;
    const t = ctxTarget; hideBoardContext();
    if (t) runBoardContext(btn.dataset.ctx, t);
  });
  ctxEl().addEventListener('keydown', e => {
    const items = [...ctxEl().querySelectorAll('button:not(:disabled)')];
    const i = items.indexOf(document.activeElement);
    let n = null;
    if (e.key === 'ArrowDown') n = items[(i + 1) % items.length];
    else if (e.key === 'ArrowUp') n = items[(i + items.length - 1) % items.length];
    else if (e.key === 'Home') n = items[0];
    else if (e.key === 'End') n = items[items.length - 1];
    else if (e.key === 'Tab') { e.preventDefault(); hideBoardContext(); return; }
    if (n) { e.preventDefault(); n.focus(); }
  });
}
document.addEventListener('pointerdown', e => { if (!e.target.closest('#boardCtx')) hideBoardContext(); }, true);
// Esc with the menu open only shuts the menu (not the selection or a mode).
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || !ctxEl() || ctxEl().hidden) return;
  e.stopPropagation(); hideBoardContext();
}, true);
window.addEventListener('resize', hideBoardContext);
