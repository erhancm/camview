'use strict';
// Ribbon behaviour: tab switching (remembered), collapse / peek, the chrome's
// height for #main, proxy buttons, contextual 3D / Panel tabs, the new view
// commands, "Tell me", hover tips and the help keys. Feature texts: app-help.js.
const ribbon = $('ribbon'), RB_KEY = 'camview.ribbon.v1';
let rbPrefs = {};
rbPrefs = (typeof loadPrefSetting === 'function' ? loadPrefSetting(RB_KEY, {}) : {}) || {};
const rbSave = () => savePrefSetting(RB_KEY, JSON.stringify(rbPrefs));
const rbTabs = [...ribbon.querySelectorAll('.rb-tab')];

// ---------- tabs, collapse ----------
function ribbonSelectTab(name, peek = false, save = true) {
  const tab = rbTabs.find(t => t.dataset.rtab === name);
  if (!tab || tab.hidden) return;
  for (const t of rbTabs) { const on = t === tab; t.setAttribute('aria-selected', on); t.tabIndex = on ? 0 : -1; }
  for (const p of ribbon.querySelectorAll('.rb-panel')) p.classList.toggle('on', p.dataset.rpanel === name);
  const list = ribbon.querySelector('.rb-tablist'), lr = list.getBoundingClientRect(), tr = tab.getBoundingClientRect();
  if (tr.left < lr.left) list.scrollLeft -= lr.left - tr.left + 4;
  else if (tr.right > lr.right) list.scrollLeft += tr.right - lr.right + 4;
  if (save && name !== 'v3d' && name !== 'panel') { rbPrefs.tab = name; rbSave(); }
  if (ribbon.classList.contains('collapsed') || (window.matchMedia && window.matchMedia('(max-width: 900px)').matches)) {
    ribbon.classList.toggle('peek', peek);
  }
  ribbonFit();
}
// Desktop panels wider than the ribbon fold their groups, right to left, into one
// drop-down button each (as Office does), so every tab stays one row high. The
// controls never move: a folded group's items open as a flyout under its button.
// Only when even all-folded groups do not fit do they wrap onto more rows.
const RB_FOLD_MIN = 90; // a group this narrow (one big button) saves nothing by folding
function groupButton(g) {
  let b = g.querySelector(':scope > .rb-gbtn');
  if (b) return b;
  const label = g.querySelector(':scope > .rb-glabel')?.textContent || 'More';
  const use = g.querySelector('.rb-items use');
  b = document.createElement('button');
  b.type = 'button'; b.className = 'rb-btn lg rb-gbtn';
  b.setAttribute('aria-haspopup', 'true'); b.setAttribute('aria-expanded', 'false');
  b.title = label + ': show these commands';
  b.innerHTML = (use ? `<svg class="ic" aria-hidden="true"><use href="${use.getAttribute('href')}"/></svg>` : '') +
    `<span class="lbl">${label}</span><span class="rb-gcaret" aria-hidden="true">▾</span>`;
  b.onclick = e => { e.stopPropagation(); groupOpen(g, !g.classList.contains('rb-gopen')); };
  g.prepend(b);
  return b;
}
function groupOpen(g, on, focus = true) {
  for (const o of ribbon.querySelectorAll('.rb-group.rb-gopen')) if (o !== g || !on) {
    o.classList.remove('rb-gopen'); o.querySelector(':scope > .rb-gbtn')?.setAttribute('aria-expanded', 'false');
  }
  if (!on || !g.classList.contains('rb-gcol')) return;
  const items = g.querySelector(':scope > .rb-items'), body = ribbon.querySelector('.rb-body');
  const br = body.getBoundingClientRect(), gr = g.getBoundingClientRect();
  g.classList.add('rb-gopen'); g.querySelector(':scope > .rb-gbtn').setAttribute('aria-expanded', 'true');
  const w = items.offsetWidth;
  items.style.left = Math.max(0, Math.min(gr.left - br.left, br.width - w)) + 'px';
  if (focus) items.querySelector('button:not(:disabled), input:not(:disabled), select:not(:disabled), a')?.focus();
}
function ribbonFit() {
  const p = ribbon.querySelector('.rb-panel.on');
  const tabs = ribbon.querySelector('.rb-tabs');
  if (tabs) ribbon.style.setProperty('--rbTabsH', tabs.offsetHeight + 'px');
  const narrow = window.matchMedia && window.matchMedia('(max-width: 900px)').matches;
  groupOpen(null, false);
  for (const g of ribbon.querySelectorAll('.rb-group.rb-gcol')) g.classList.remove('rb-gcol');
  let need = false;
  if (p && !narrow && !ribbon.classList.contains('collapsed') && !ribbon.classList.contains('peek')) {
    const shown = [...p.children].filter(g => g.classList.contains('rb-group') && getComputedStyle(g).display !== 'none');
    const width = () => shown.reduce((t, g) => t + g.getBoundingClientRect().width, 8);
    const room = p.clientWidth + 1;
    if (width() > room) {
      const fold = shown.filter(g => !g.querySelector('.rb-close') && g.getBoundingClientRect().width > RB_FOLD_MIN).reverse();
      for (const g of fold) {
        groupButton(g); g.classList.add('rb-gcol');
        if (width() <= room) break;
      }
      need = width() > room;
    }
  }
  ribbon.classList.toggle('rb-wrap', need);
}
// a flyout closes on Esc, a click elsewhere, or once one of its commands has run
document.addEventListener('pointerdown', e => {
  const g = ribbon.querySelector('.rb-group.rb-gopen');
  if (g && !g.contains(e.target)) groupOpen(null, false);
}, true);
ribbon.addEventListener('keydown', e => {
  const g = e.target.closest?.('.rb-group.rb-gopen');
  if (g && e.key === 'Escape') { e.stopPropagation(); groupOpen(null, false); g.querySelector(':scope > .rb-gbtn').focus(); }
});
ribbon.addEventListener('click', e => {
  const g = e.target.closest('.rb-group.rb-gopen');
  if (g && e.target.closest('.rb-items button, .rb-items a') && !e.target.closest('.caret')) setTimeout(() => groupOpen(null, false), 0);
});
function ribbonCollapse(on = !ribbon.classList.contains('collapsed')) {
  ribbon.classList.toggle('collapsed', on); ribbon.classList.remove('peek');
  $('rbCollapse').setAttribute('aria-label', on ? 'Expand the ribbon' : 'Collapse the ribbon');
  rbPrefs.collapsed = on; rbSave();
}
for (const t of rbTabs) {
  t.addEventListener('click', () => {
    // on a narrow window the command area is a peek panel (styles.css), so a
    // tab click opens it even though the ribbon is not in its collapsed class
    const collapsed = ribbon.classList.contains('collapsed') ||
      (window.matchMedia && window.matchMedia('(max-width: 900px)').matches);
    ribbonSelectTab(t.dataset.rtab, collapsed && !(ribbon.classList.contains('peek') && t.getAttribute('aria-selected') === 'true'));
  });
  t.addEventListener('dblclick', () => ribbonCollapse());
}
$('rbCollapse').onclick = () => ribbonCollapse();
ribbon.querySelector('.rb-tablist').addEventListener('keydown', e => { // arrow keys move between tabs
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  const vis = rbTabs.filter(t => !t.hidden), i = vis.indexOf(document.activeElement);
  if (i < 0) return;
  const n = vis[(i + (e.key === 'ArrowRight' ? 1 : vis.length - 1)) % vis.length];
  n.focus(); ribbonSelectTab(n.dataset.rtab, ribbon.classList.contains('collapsed')); e.preventDefault(); e.stopPropagation();
});
// a peeked panel closes after a command runs or a click elsewhere
document.addEventListener('pointerdown', e => { if (ribbon.classList.contains('peek') && !e.target.closest('#ribbon')) ribbon.classList.remove('peek'); }, true);
ribbon.querySelector('.rb-body').addEventListener('click', e => {
  if (ribbon.classList.contains('peek') && e.target.closest('button, a') && !e.target.closest('.caret')) setTimeout(() => ribbon.classList.remove('peek'), 0);
});
new ResizeObserver(() => {
  ribbonFit();
  document.documentElement.style.setProperty('--chromeH', $('chrome').offsetHeight + 'px');
  resize();
}).observe($('chrome'));
window.addEventListener('resize', () => ribbonFit());

// ---------- proxy buttons mirror their target ----------
const proxies = [...ribbon.querySelectorAll('[data-proxy]')];
function syncProxies() {
  for (const p of proxies) {
    const t = $(p.dataset.proxy); if (!t) continue;
    const on = t.type === 'checkbox' ? t.checked : t.classList.contains('on');
    if (!p.classList.contains('rb-close')) { p.classList.toggle('on', on); p.setAttribute('aria-pressed', on); } // Close 3D / Close panel are actions, not toggles
    p.disabled = t.disabled;
  }
}
for (const p of proxies) p.addEventListener('click', () => { const t = $(p.dataset.proxy); if (t && !t.disabled) t.click(); syncProxies(); });
const proxyObs = new MutationObserver(() => { syncProxies(); syncModes(); });
for (const id of new Set(proxies.map(p => p.dataset.proxy).concat(['btn3d', 'btnPanel', 'btnMeasure']))) if ($(id)) proxyObs.observe($(id), { attributes: true, attributeFilter: ['class', 'disabled'] });
document.addEventListener('change', syncProxies);
document.addEventListener('keyup', () => setTimeout(syncProxies, 0)); // keys like L flip a checkbox without a change event

// ---------- contextual tabs ----------
let rbMode = { v3d: false, panel: false };
function syncModes() {
  const now = { v3d: $('btn3d').classList.contains('on'), panel: $('btnPanel').classList.contains('on') };
  for (const [k, id] of [['v3d', 'rtab3d'], ['panel', 'rtabPanel']]) {
    if (now[k] === rbMode[k]) continue;
    $(id).hidden = !now[k];
    const cur = rbTabs.find(t => t.getAttribute('aria-selected') === 'true');
    if (now[k]) ribbonSelectTab(k);
    else if (cur && cur.dataset.rtab === k) ribbonSelectTab(rbPrefs.tab || 'home');
  }
  rbMode = now;
  ribbonFit();
}
function ribbonMeasure(on) { if (on) ribbonSelectTab('measure', ribbon.classList.contains('collapsed')); }

// ---------- commands new with the ribbon ----------
function zoomStep(f) {
  if (!D) return;
  if (mode3d) { // the 3D controls zoom on a wheel event: send one to the view's centre
    const r = $('main').getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    const el = document.elementFromPoint(x, y);
    if (el) el.dispatchEvent(new WheelEvent('wheel', { deltaY: -Math.log(f) / 0.0012, clientX: x, clientY: y, bubbles: true, cancelable: true }));
    return;
  }
  view.ox = view.W / 2 - (view.W / 2 - view.ox) * f; view.oy = view.H / 2 - (view.H / 2 - view.oy) * f; view.s *= f;
  requestDraw();
}
$('rbZoomIn').onclick = () => zoomStep(1.4);
$('rbZoomOut').onclick = () => zoomStep(1 / 1.4);

function setPane(side, show) {
  const pane = $(side), split = $(side === 'left' ? 'splitLeft' : 'splitRight'), btn = $(side === 'left' ? 'rbPaneLeft' : 'rbPaneRight');
  pane.style.display = show ? '' : 'none';
  split.style.display = show && !pane.classList.contains('collapsed') ? '' : 'none';
  document.body.classList.toggle('no-' + side, !show);
  btn.classList.toggle('on', show); btn.setAttribute('aria-pressed', show);
  rbPrefs['hide_' + side] = !show; rbSave();
  resize();
}
$('rbPaneLeft').onclick = () => setPane('left', $('left').style.display === 'none');
$('rbPaneRight').onclick = () => setPane('right', $('right').style.display === 'none');

// Fold a pane to a slim rail (its chevron button), or unfold it to the width it
// had before. Hiding it from the ribbon still removes it completely.
function paneCollapse(side, on, save = true) {
  const pane = $(side), split = $(side === 'left' ? 'splitLeft' : 'splitRight'), btn = $(side === 'left' ? 'paneToggleLeft' : 'paneToggleRight');
  const name = side === 'left' ? 'left pane' : 'right pane';
  if (on) {
    if (pane.style.display !== 'none' && !pane.classList.contains('collapsed')) {
      pane.dataset.w0 = pane.style.width || Math.round(pane.getBoundingClientRect().width) + 'px';
    }
    pane.classList.add('collapsed'); pane.style.width = '26px'; split.style.display = 'none';
  } else {
    pane.classList.remove('collapsed'); pane.style.width = pane.dataset.w0 || '';
    split.style.display = pane.style.display === 'none' ? 'none' : '';
  }
  const verb = on ? 'Expand' : 'Collapse';
  btn.title = verb + ' the ' + name; btn.setAttribute('aria-label', verb + ' the ' + name);
  btn.setAttribute('aria-expanded', String(!on));
  if (save) { rbPrefs['collapse_' + side] = on; rbSave(); }
  resize();
}
// ---- small screens: the side panes are slide-over drawers ----
// The Layers / Properties buttons above the canvas open one; the backdrop,
// Esc or the pane's own chevron closes it. On wide screens this is inert.
const drawerOpen = side => $(side).classList.contains('drawerOpen');
// Mid-width windows (901-1279 px): each pane is a slim rail at its edge and
// opens over the board as an overlay, so the board keeps the width.
const overlayMq = window.matchMedia ? window.matchMedia('(min-width: 901px) and (max-width: 1279px)') : null;
const paneOverlay = () => !!(overlayMq && overlayMq.matches);
const paneDrawers = () => paneOverlay() || !!(window.matchMedia && window.matchMedia('(max-width: 900px)').matches);
function syncPaneMode() {
  const on = paneOverlay();
  document.body.classList.toggle('paneOverlay', on);
  for (const side of ['left', 'right']) {
    const btn = $(side === 'left' ? 'paneToggleLeft' : 'paneToggleRight'), name = side === 'left' ? 'layers pane' : 'properties pane';
    if (on) {
      const t = (drawerOpen(side) ? 'Hide' : 'Show') + ' the ' + name;
      btn.title = t; btn.setAttribute('aria-label', t); btn.setAttribute('aria-expanded', String(drawerOpen(side)));
    } else if ($(side).classList.contains('collapsed') !== !!rbPrefs['collapse_' + side]) paneCollapse(side, !!rbPrefs['collapse_' + side], false);
  }
}
function mobileDrawer(side, on) {
  for (const s of ['left', 'right']) {
    if (on && s === side) {
      // a pane hidden from the ribbon's Window group must still open as a drawer
      $(s).classList.remove('collapsed');
      $(s).style.display = '';
      document.body.classList.remove('no-' + s);
    }
    $(s).classList.toggle('drawerOpen', on && s === side);
  }
  const open = drawerOpen('left') || drawerOpen('right');
  $('drawerBackdrop').hidden = !open;
  $('mobLeft').setAttribute('aria-expanded', String(drawerOpen('left')));
  $('mobRight').setAttribute('aria-expanded', String(drawerOpen('right')));
  if (paneOverlay()) syncPaneMode();
  resize();
}
$('mobLeft').onclick = () => mobileDrawer('left', !drawerOpen('left'));
$('mobRight').onclick = () => mobileDrawer('right', !drawerOpen('right'));
$('drawerBackdrop').onclick = () => mobileDrawer('left', false);
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && (drawerOpen('left') || drawerOpen('right'))) mobileDrawer('left', false);
});
if (window.matchMedia) {
  const narrow = window.matchMedia('(max-width: 900px)');
  const onChange = () => { mobileDrawer('left', false); syncPaneMode(); };
  for (const mq of [narrow, overlayMq]) if (mq.addEventListener) mq.addEventListener('change', onChange); else mq.addListener(onChange);
}
for (const side of ['left', 'right']) {
  $(side === 'left' ? 'paneToggleLeft' : 'paneToggleRight').onclick = () => {
    if (drawerOpen(side)) { mobileDrawer(side, false); return; }
    if (paneOverlay()) { mobileDrawer(side, true); return; }
    paneCollapse(side, !$(side).classList.contains('collapsed'));
  };
}
$('rbFullscreen').onclick = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.().catch(() => {});
document.addEventListener('fullscreenchange', () => { const on = !!document.fullscreenElement; $('rbFullscreen').classList.toggle('on', on); setLabel($('rbFullscreen'), on ? 'Exit full screen' : 'Full screen'); });

// Import folder: the picker gives a flat file list with relative paths; dress
// it as a dropped directory so the folder reader treats both the same.
function folderEntry(fileList) {
  const files = [...fileList], root = (files[0]?.webkitRelativePath || '').split('/')[0] || 'folder';
  const entries = files.map(f => ({ isDirectory: false, isFile: true, name: f.name, fullPath: '/' + f.webkitRelativePath, file: ok => ok(f) }));
  return { name: root, isDirectory: true, createReader() { let done = false; return { readEntries(ok) { ok(done ? [] : entries); done = true; } }; } };
}
$('rbImportFolder').onclick = () => $('folderFile').click();
$('folderFile').onchange = async e => {
  const list = e.target.files; if (!list || !list.length) return;
  const dir = folderEntry(list); e.target.value = '';
  await trackWork((async () => {
    let files;
    try { files = await readImportFolder(dir); } catch (err) { console.error(err); alert('Failed to read folder ' + dir.name + ':\n' + err.message); return; }
    await openFiles([{ name: dir.name, files }], 'primary', { replace: false, ask: true });
  })());
};

function openPaneSection(id) {
  if (paneDrawers()) mobileDrawer('right', true);
  else if ($('right').style.display === 'none') setPane('right', true);
  selectTab('v3d');
  const d = $(id); d.open = true;
  d.scrollIntoView({ block: 'start', behavior: 'smooth' });
  d.querySelector('summary')?.classList.add('rb-flash'); setTimeout(() => d.querySelector('summary')?.classList.remove('rb-flash'), 2700);
}
$('rbLighting').onclick = () => openPaneSection('dLighting');
$('rbStackup').onclick = () => openPaneSection('dStackup');
$('rbTour').onclick = () => tourStep(0);
$('rbGuide').onclick = () => openHelp();
$('btnSimHow').onclick = () => openHelp('simhow');
$('rbKeys').onclick = () => openHelp('@keys');
$('chkTips').onchange = () => { rbPrefs.noTips = !$('chkTips').checked; rbSave(); };

// ---------- helpers the guide uses ----------
const ribbonControl = key => ribbon.querySelector(`.rb-body [data-help=${key}]:not([data-proxy])`) || ribbon.querySelector(`[data-help=${key}]`);
const ribbonDisabled = el => !!(el.disabled || el.querySelector?.('input:disabled, select:disabled') || el.closest('[hidden]') && !el.closest('.rb-panel'));
function ribbonTabOf(el) { return el.closest('.rb-panel')?.dataset.rpanel; }
function ribbonReveal(el, run = false) {
  const tab = ribbonTabOf(el);
  if (tab) ribbonSelectTab(tab, ribbon.classList.contains('collapsed'));
  const g = el.closest('.rb-group.rb-gcol');
  if (g) groupOpen(g, true, false);
  el.classList.remove('rb-flash'); void el.offsetWidth; el.classList.add('rb-flash');
  setTimeout(() => el.classList.remove('rb-flash'), 2700);
  el.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  if (run) {
    const f = el.matches('input, select, button, a') ? el : el.querySelector('input:not([type=checkbox]), select');
    if (f && f !== el) f.focus();
    else el.click();
  }
}

// ---------- hover tips (ScreenTips) ----------
const tip = document.createElement('div');
tip.id = 'screentip'; tip.setAttribute('role', 'tooltip'); tip.setAttribute('aria-hidden', 'true'); document.body.appendChild(tip);
let tipEl = null, tipTimer = 0;
function tipHide() {
  clearTimeout(tipTimer); tip.classList.remove('show');
  if (tipEl && tipEl.dataset.tip != null) { tipEl.title = tipEl.dataset.tip; delete tipEl.dataset.tip; }
  tipEl = null;
}
function tipShow(el) {
  const h = HELP[el.dataset.help]; if (!h) return;
  const line = el.dataset.tip || '';
  tip.innerHTML = `<div class="st-head">${icon(h.i)}<span>${escHtml(h.t)}</span>${h.k ? `<kbd style="margin-left:auto">${escHtml(h.k)}</kbd>` : ''}</div>
    <div class="st-text">${escHtml(h.d)}</div>${line && line !== h.t ? `<div class="st-text" style="margin-top:5px;color:#9fd8ff">${escHtml(line)}</div>` : ''}
    <div class="st-foot">${icon('help')}Press F1 for the steps and an animation</div>`;
  const r = el.getBoundingClientRect();
  tip.style.left = Math.max(6, Math.min(r.left, innerWidth - tip.offsetWidth - 6)) + 'px';
  tip.style.top = Math.min(r.bottom + 6, innerHeight - tip.offsetHeight - 6) + 'px';
  tip.classList.add('show');
}
$('chrome').addEventListener('pointerover', e => {
  const el = e.target.closest('[data-help]');
  if (el === tipEl) return;
  tipHide();
  if (!el) return;
  tipEl = el;
  if (el.title) { el.dataset.tip = el.title; if ($('chkTips').checked) el.removeAttribute('title'); }
  if ($('chkTips').checked) tipTimer = setTimeout(() => tipShow(el), 550);
});
$('chrome').addEventListener('pointerleave', tipHide);
$('chrome').addEventListener('pointerdown', () => { clearTimeout(tipTimer); tip.classList.remove('show'); });

// ---------- Tell me ----------
const tell = $('tellMe'), tellList = $('tellList');
let tellItems = [], tellSel = 0;
function tellRun(i) {
  const it = tellItems[i]; if (!it) return;
  tell.value = ''; tellClose(); tell.blur();
  if (it.help) openHelp(it.key);
  else ribbonReveal(it.el, true);
}
function tellClose() { tellList.hidden = true; tell.setAttribute('aria-expanded', 'false'); }
function tellUpdate() {
  const q = tell.value.trim().toLowerCase();
  if (!q) { tellClose(); return; }
  const ws = q.split(/\s+/), seen = new Set(), cmds = [];
  for (const el of ribbon.querySelectorAll('.rb-body [data-help]')) {
    if (rbTabs.find(t => t.dataset.rtab === ribbonTabOf(el))?.hidden) continue; // a mode's tab while the mode is off
    const key = el.dataset.help, h = HELP[key]; if (!h) continue;
    const lbl = (el.querySelector('.lbl')?.textContent || h.t).trim();
    const hay = (lbl + ' ' + h.t + ' ' + (h.words || '') + ' ' + (el.dataset.tip || el.title || '')).toLowerCase();
    if (!ws.every(w => hay.includes(w)) || seen.has(lbl + key)) continue;
    seen.add(lbl + key);
    cmds.push({ el, key, label: lbl, where: rbTabs.find(t => t.dataset.rtab === ribbonTabOf(el))?.textContent || '', off: ribbonDisabled(el), score: lbl.toLowerCase().startsWith(ws[0]) ? 0 : 1 });
  }
  cmds.sort((a, b) => a.score - b.score);
  const helps = helpMatches(q).slice(0, 3).map(k => ({ help: true, key: k, label: HELP[k].t }));
  tellItems = [...cmds.slice(0, 7), ...helps]; tellSel = 0;
  let s = cmds.length ? '<div class="tl-head">Commands</div>' : '';
  tellItems.forEach((it, i) => {
    if (it.help && (i === 0 || !tellItems[i - 1].help)) s += '<div class="tl-head">Help</div>';
    s += `<div class="tl-item${i === tellSel ? ' sel' : ''}${it.off ? ' off' : ''}" role="option" data-i="${i}">${icon(it.help ? 'help' : HELP[it.key].i)}<div><b>${escHtml(it.label)}</b><small>${it.help ? 'Feature guide' : escHtml(it.where) + (it.off ? ' · not available now' : '')}</small></div></div>`;
  });
  tellList.innerHTML = s || '<div class="tl-head">Nothing found</div>';
  tellList.hidden = false; tell.setAttribute('aria-expanded', 'true');
}
tell.addEventListener('input', tellUpdate);
tell.addEventListener('focus', tellUpdate);
tell.addEventListener('blur', () => setTimeout(tellClose, 150));
tell.addEventListener('keydown', e => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    if (!tellItems.length) return;
    tellSel = (tellSel + (e.key === 'ArrowDown' ? 1 : tellItems.length - 1)) % tellItems.length;
    tellList.querySelectorAll('.tl-item').forEach((n, i) => n.classList.toggle('sel', i === tellSel));
    tellList.querySelector('.tl-item.sel')?.scrollIntoView({ block: 'nearest' });
    e.preventDefault();
  } else if (e.key === 'Enter') { tellRun(tellSel); e.preventDefault(); }
  else if (e.key === 'Escape') { tell.value = ''; tellClose(); tell.blur(); e.preventDefault(); }
  e.stopPropagation();
});
tellList.addEventListener('mousedown', e => { const n = e.target.closest('.tl-item'); if (n) { e.preventDefault(); tellRun(+n.dataset.i); } });

// ---------- help keys ----------
window.addEventListener('keydown', e => {
  const typing = e.target.closest?.('input:not([type=checkbox]), select, textarea, dialog[open]');
  if (e.key === 'F1') {
    e.preventDefault();
    if (e.ctrlKey) ribbonCollapse();
    else openHelp(tipEl?.dataset.help);
  } else if (e.altKey && (e.key === 'q' || e.key === 'Q')) { e.preventDefault(); tell.focus(); tell.select(); }
  else if (e.key === '?' && !typing && !e.ctrlKey) { e.preventDefault(); openHelp('@keys'); }
}, true);

// ---------- start state ----------
if (rbPrefs.noTips) $('chkTips').checked = false;
if (rbPrefs.hide_left) setPane('left', false);
if (rbPrefs.hide_right) setPane('right', false);
if (rbPrefs.collapse_left) paneCollapse('left', true, false);
if (rbPrefs.collapse_right) paneCollapse('right', true, false);
syncPaneMode();
$('rbPaneLeft').classList.toggle('on', !rbPrefs.hide_left);
$('rbPaneRight').classList.toggle('on', !rbPrefs.hide_right);
ribbonSelectTab(rbTabs.some(t => t.dataset.rtab === rbPrefs.tab && !t.hidden) ? rbPrefs.tab : 'home', false, false);
if (rbPrefs.collapsed) ribbonCollapse(true);
syncProxies(); syncModes();
