'use strict';
// The PADS parser and model (parseLayout, buildModel, the matrix helpers) are in pads.js.

let D = null;      // current design model
let SCH = null;    // schematic model (optional)
const variants = {
  primary: { model: null, sch: null, files: { layout: '', sch: '' }, visible: true, gerberSources: null },
  comparison: { model: null, sch: null, files: { layout: '', sch: '' }, visible: true, gerberSources: null }
};
let activeVariant = 'primary';

// ======================= DESIGN TABS =======================
// A tab is an independent design workspace. The app keeps the live workspace in
// the globals above (variants/D/SCH, view, state, meas) plus the 3D and panel
// viewing modes; a tab record holds that workspace's objects and settings.
// Switching tabs saves the live globals into the current record and restores the
// next one. Models travel by reference, so switching never re-parses files.
const TAB_VIEW_KEY = 'camview.tabsView.v1';
const tabSet = new TabsCore.TabSet();
const pendingWork = new Set(); // imports / panel exports a tab switch must not race
let tabSwitchChain = Promise.resolve(), tabSwitching = false, tabsReady = false, sessionRestore = null, sessionRestored = false, requestedTabId = null;
let backgroundRestore = Promise.resolve(); // saved tabs still being built after the active one is usable
let failedTabPayloads = []; // saved tabs that could not be reopened: kept in the session, never silently dropped

const emptyVariant = () => ({ model: null, sch: null, files: { layout: '', sch: '' }, visible: true, gerberSources: null });
function makeTabRecord(id) {
  return {
    id: id || TabsCore.newId(), title: 'New design',
    primary: emptyVariant(), comparison: emptyVariant(), activeVariant: 'primary',
    viewCfg: null, st: null, measKept: [], search: '',
    mode3d: false, panelOn: false,
    // 'pending' / 'loading' while a kept tab is being restored in the background;
    // _saved holds its payload (and _savedView its kept zoom/side) until then.
    restoreState: 'ready', _saved: null, _savedView: null, _restorePromise: null, _bootCounted: false
  };
}
function liveVariant(tab, id) { return tabsReady && tab.id === tabSet.activeId ? variants[id] : tab[id]; }
function tabTitle(tab) {
  if (!tab) return '';
  const live = TabsCore.shortTitle((liveVariant(tab, 'primary').files.layout || ''));
  return live || TabsCore.shortTitle(tab.title || '') || 'New design';
}
function tabTooltip(tab) {
  if (tab.restoreState === 'pending' || tab.restoreState === 'loading')
    return (tab.title || 'Saved design') + ' · restoring, click to wait for it';
  const primary = liveVariant(tab, 'primary'), comparison = liveVariant(tab, 'comparison');
  const bits = [];
  if (primary.files.layout) bits.push((comparison.model ? 'Primary: ' : '') + primary.files.layout);
  if (comparison.model) bits.push('Comparison: ' + (comparison.files.layout || 'design'));
  if (tab.id === tabSet.activeId ? mode3d : tab.mode3d) bits.push('3D view');
  if (tab.id === tabSet.activeId ? panelOn : tab.panelOn) bits.push('Panelized');
  return (bits.join(' · ') || 'Empty tab') + ' · click to switch, middle-click to close';
}
const tabsHaveDesign = () => tabSet.items.some(t => !!(t.primary && t.primary.model));

// Work that changes the live workspace (file imports, panel exports) is tracked;
// a tab switch waits for it so a late parse can never land in the wrong tab.
function trackWork(p) {
  const done = Promise.resolve(p).catch(e => console.warn('Background work failed:', e)).then(() => { pendingWork.delete(done); });
  pendingWork.add(done);
  return p;
}
async function importsIdle() {
  if (!pendingWork.size) return true;
  const idle = await Promise.race([Promise.allSettled([...pendingWork]).then(() => true), new Promise(r => setTimeout(r, 120000))]);
  if (!idle) console.warn('Still waiting for a long import; not switching the workspace under it.');
  return idle;
}
// A reload starts restoring the kept tabs; anything the user does meanwhile must
// wait for it, not race it (loads write the live workspace).
async function restoreSettled() {
  if (!sessionRestored && sessionRestore) await sessionRestore.catch(() => {});
}

// ---- per-tab snapshot / restore ----
function captureTab(tab = tabSet.active) {
  if (!tab || !tabsReady) return;
  tab.primary = variants.primary; tab.comparison = variants.comparison;
  tab.activeVariant = activeVariant;
  tab.viewCfg = {
    active: activeVariant, s: view.s, center: s2w(view.W / 2, view.H / 2), side: view.side,
    mirrorBottom: state.mirrorBottom, opacity: state.comparisonOpacity,
    odbMode: state.odbMode, dimFar: state.dimFar, visible: {}, layers: {},
    mode3d: mode3d, panelOn: panelOn
  };
  for (const [id, v] of Object.entries(variants)) if (v.model) {
    tab.viewCfg.visible[id] = v.visible;
    tab.viewCfg.layers[id] = modelStyleConfig(v.model);
  }
  tab.st = {
    odbMode: state.odbMode, dimFar: state.dimFar, mirrorBottom: state.mirrorBottom, comparisonOpacity: state.comparisonOpacity,
    selPart: state.selPart, selItem: state.selItem, selNet: state.selNet, selInst: state.selInst || 0, hiNets: [...state.hiNets]
  };
  tab.measKept = meas.kept;
  tab.search = $('search').value;
  tab.mode3d = mode3d; tab.panelOn = panelOn;
  tab.title = tabTitle(tab);
}
// Make a tab record the live workspace. The models are kept by reference; only
// the plain state around them is copied.
function swapWorkspace(tab) {
  variants.primary = tab.primary; variants.comparison = tab.comparison;
  activeVariant = variants[tab.activeVariant] && variants[tab.activeVariant].model ? tab.activeVariant : 'primary';
  D = variants[activeVariant].model; SCH = variants[activeVariant].sch;
  const st = tab.st || {};
  state.hiNets = new Set(st.hiNets || []);
  state.selPart = st.selPart || null; state.selItem = st.selItem || null; state.selNet = st.selNet || null; state.selInst = st.selInst || 0;
  state.odbMode = st.odbMode || 'odb'; state.dimFar = !!st.dimFar; state.mirrorBottom = st.mirrorBottom !== false;
  state.comparisonOpacity = typeof st.comparisonOpacity === 'number' ? st.comparisonOpacity : 0.55;
  meas.kept = tab.measKept || []; meas.cur = meas.hover = meas.snapPt = meas.cursor = null;
  $('search').value = tab.search || '';
  $('odbMode').value = state.odbMode;
  $('chkDim').checked = state.dimFar;
  $('chkMirror').checked = state.mirrorBottom;
  view.side = tab.viewCfg && tab.viewCfg.side === 'bottom' ? 'bottom' : 'top';
  view.flip = view.side === 'bottom' && state.mirrorBottom;
  invalidateTestpointReport();
  if (!D) { $('searchList').innerHTML = ''; $('stZoom').textContent = ''; }
  $('drop').style.display = D ? 'none' : '';
  $('stPos').textContent = 'x: –  y: –';
}
function applyTabView(tab) {
  const vc = tab.viewCfg;
  if (vc && vc.s > 0 && Array.isArray(vc.center) && vc.center.every(Number.isFinite) && D) {
    view.s = vc.s;
    view.ox = view.W / 2 - (view.flip ? -vc.center[0] : vc.center[0]) * view.s;
    view.oy = view.H / 2 + vc.center[1] * view.s;
    $('stZoom').textContent = `zoom ${view.s.toFixed(1)} px/${D.unit}`;
  } else if (D) fit();
  requestDraw();
}
function refreshTabUI() {
  updateFileNames();
  updateVariantControls();
  if (D) { syncLayerChecks(); buildSearchList(); }
  computeXref();
  renderList();
  updatePresetButtons();
  syncSideControls();
  syncMeasBar(); updateMeasStatus();
}
function restoreTabSelection(tab) {
  const st = tab.st || {};
  state.hiNets = new Set(st.hiNets || []);
  state.selPart = st.selPart || null; state.selItem = st.selItem || null; state.selNet = st.selNet || null;
  try {
    if (state.selItem && D) showItem(state.selItem, state.selNet || undefined);
    else if (state.selPart && D && D.parts[state.selPart]) showPart(state.selPart);
    else if (state.hiNets.size && D) showNet([...state.hiNets][0]);
    else setInfo('<i style="color:#777">Click an item to see its properties.</i>');
  } catch (e) { console.warn('Could not restore the selection:', e); }
  updateMeasStatus();
  if (mode3d && view3d) view3d.selectionChanged();
}
// Enter a tab's workspace, including its 3D/panel mode, then put its view back.
async function applyTabWorkspace(tab) {
  tabSet.activate(tab.id);
  swapWorkspace(tab);
  if (tab.viewCfg) for (const [id, v] of Object.entries(variants)) if (v.model) {
    if (tab.viewCfg.visible && id in tab.viewCfg.visible) v.visible = !!tab.viewCfg.visible[id];
    if (tab.viewCfg.layers && tab.viewCfg.layers[id]) applyStyleConfig(v.model, tab.viewCfg.layers[id]);
  }
  refreshTabUI();
  if (tab.panelOn && tab.primary.model) await setPanel(true);
  if (tab.mode3d && tab.primary.model) { await set3D(true); notify3D(); }
  state.selInst = (tab.st && tab.st.selInst) || 0; // setPanel(true) resets the copy; put the tab's back
  restoreTabSelection(tab);
  applyTabView(tab);
  updateTabBar();
  requestDraw();
  // A design built in the background skips the hit-test grid until its tab is
  // shown; build it now while the page is otherwise idle, so the first click is
  // not the one that pays for it.
  const idle = window.requestIdleCallback || (f => setTimeout(f, 200));
  for (const v of [variants.primary, variants.comparison]) {
    if (v.model && !v.model._grid) idle(() => { if (tabSet.activeId === tab.id) hitGrid(v.model); }, { timeout: 2000 });
  }
}
async function performSwitch(tab, opts = {}) {
  if (!tab || !tabsReady || tabSet.activeId === tab.id) return;
  tabSwitching = true;
  try {
    await restoreSettled();
    if (tab.restoreState === 'pending' || tab.restoreState === 'loading') {
      // a kept tab that is still being built in the background: wait for that
      // build (the same promise) instead of parsing the design twice
      bootState.focus = tab.id;
      bootState.detail = (tab.title || 'Saved design') + ' · opening this tab…';
      bootRender();
      const ok = await startRecordRestore(tab);
      bootState.focus = null;
      if (!ok || !tabSet.get(tab.id)) return;
    }
    if (!opts.skipImportsWait && !(await importsIdle())) return;
    const from = tabSet.active;
    if (from) captureTab(from);
    // each tab keeps its own viewing mode: leave the old one before the swap,
    // because set3D/setPanel read the live workspace
    if (mode3d) await set3D(false);
    if (panelOn) await setPanel(false);
    if (!tab.primary.model) { tab.mode3d = false; tab.panelOn = false; }
    await applyTabWorkspace(tab);
    saveSessionView();
  } finally { tabSwitching = false; }
}
function queueTabTask(fn) {
  tabSwitchChain = tabSwitchChain.then(fn).catch(e => { console.error('Tab action failed:', e); tabSwitching = false; });
  return tabSwitchChain;
}
function switchToTab(id) {
  const tab = tabSet.get(id);
  if (!tab) return tabSwitchChain;
  // latest wins: a newer click supersedes switches still queued behind it
  requestedTabId = id;
  return queueTabTask(() => requestedTabId === tab.id ? performSwitch(tab) : null);
}
function newTabWhenReady(opts) {
  return (sessionRestore && !sessionRestored ? sessionRestore.catch(() => {}) : Promise.resolve()).then(() => newTab(opts));
}
function newTab(opts = {}) {
  if (!tabsReady) return tabSwitchChain;
  if (!sessionRestored && sessionRestore) return newTabWhenReady(opts);
  const tab = tabSet.add(makeTabRecord(), { activate: false });
  saveSession(); // the open-tab list is session state: an empty tab must survive a reload too
  requestedTabId = tab.id;
  const done = queueTabTask(() => requestedTabId === tab.id ? performSwitch(tab, { skipImportsWait: !!opts.skipImportsWait }) : null);
  return done;
}
function closeTab(id) {
  if (!tabSet.get(id)) return tabSwitchChain;
  return queueTabTask(() => performCloseTab(id));
}
async function performCloseTab(id) {
  const tab = tabSet.get(id);
  if (!tab) return;
  if (tabSet.activeId === id) {
    const i = tabSet.indexOf(id);
    const neighbour = tabSet.items[i + 1] || tabSet.items[i - 1];
    if (neighbour) {
      await performSwitch(neighbour);
      if (tabSet.activeId === id) return; // a very slow import refused the switch: keep the tab open
    }
  }
  const removed = tabSet.remove(id);
  if (removed) { freeTabModels(removed); if (removed.restoreState !== 'ready') bootCancel(removed); }
  if (!tabSet.length) {
    const fresh = tabSet.add(makeTabRecord(), { activate: false });
    await performSwitch(fresh);
  }
  updateTabBar();
  saveSession();     // the closed tab's files leave the kept session too
  saveSessionView();
}
// A closed tab's WebGL geometry is no longer drawn; release it (the models
// themselves are dropped with the record).
function freeTabModels(tab) {
  for (const v of [tab.primary, tab.comparison]) {
    const M = v && v.model;
    if (!M) continue;
    glBuilt.delete(M);
    try { if (M._gl) { glFreeGeo(M._gl); M._gl = null; } if (M._glPanel) { glFreeGeo(M._glPanel); M._glPanel = null; } } catch (e) { /* already released */ }
  }
}
function cycleTab(d) {
  const items = tabSet.items;
  if (items.length < 2) return;
  const i = Math.max(0, tabSet.indexOf(tabSet.activeId));
  switchToTab(items[(i + (d > 0 ? 1 : -1) + items.length) % items.length].id);
}
function initEmptyTab() {
  if (!tabSet.length) tabSet.add(makeTabRecord(), { activate: false });
  tabSet.activate(tabSet.items[0].id);
  swapWorkspace(tabSet.items[0]);
  refreshTabUI(); updateTabBar();
}

// ---- the tab bar (the markup lives in index.html) ----
function updateTabBar() {
  const strip = $('designTabStrip');
  if (!strip) return;
  const hadFocus = !!(document.activeElement && document.activeElement.closest && document.activeElement.closest('#designTabs'));
  const existing = new Map([...strip.children].map(el => [el.dataset.tabId, el]));
  for (const tab of tabSet.items) {
    let b = existing.get(tab.id);
    existing.delete(tab.id);
    if (!b) {
      b = document.createElement('button');
      b.type = 'button'; b.className = 'dtab'; b.setAttribute('role', 'tab');
      b.dataset.tabId = tab.id;
      const name = document.createElement('span'); name.className = 'dtabName';
      const close = document.createElement('span'); close.className = 'dtabClose'; close.textContent = '×'; close.setAttribute('aria-hidden', 'true');
      b.append(name, close);
    }
    const selected = tab.id === tabSet.activeId;
    const waiting = tab.restoreState === 'pending' || tab.restoreState === 'loading';
    b.classList.toggle('restoring', waiting);
    b.setAttribute('aria-busy', String(waiting));
    b.id = 'dtab-' + tab.id;
    b.setAttribute('aria-selected', String(selected));
    b.setAttribute('aria-controls', 'main');
    b.tabIndex = selected ? 0 : -1;
    b.title = tabTooltip(tab);
    b.firstChild.textContent = tabTitle(tab);
    strip.appendChild(b); // keeps the DOM order in step with tabSet
  }
  for (const el of existing.values()) el.remove();
  const closeAll = $('btnCloseAll'); if (closeAll) closeAll.disabled = !tabsHaveDesign();
  const active = strip.querySelector('.dtab[aria-selected="true"]');
  if (active && $('main')) $('main').setAttribute('aria-labelledby', active.id);
  if (active && hadFocus) active.focus({ preventScroll: true });
  if (active) active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
function tabBarKeydown(e) {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  const btn = e.target.closest && e.target.closest('.dtab');
  if (!btn) return;
  const items = tabSet.items, i = tabSet.indexOf(btn.dataset.tabId);
  const handled = () => { e.preventDefault(); e.stopPropagation(); }; // the window handler must not act twice
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    handled();
    switchToTab(items[(i + (e.key === 'ArrowRight' ? 1 : -1) + items.length) % items.length].id);
  } else if (e.key === 'Home' || e.key === 'End') {
    handled();
    switchToTab(items[e.key === 'Home' ? 0 : items.length - 1].id);
  } else if (e.key === 'Delete' || e.key === 'Backspace') {
    handled();
    closeTab(btn.dataset.tabId);
  }
}
function bindTabBar() {
  const strip = $('designTabStrip');
  if (strip && !strip.dataset.bound) {
    strip.dataset.bound = '1';
    strip.addEventListener('click', e => {
      const close = e.target.closest && e.target.closest('.dtabClose');
      const btn = e.target.closest && e.target.closest('.dtab');
      if (!btn) return;
      if (close) { e.stopPropagation(); closeTab(btn.dataset.tabId); }
      else switchToTab(btn.dataset.tabId);
    });
    strip.addEventListener('auxclick', e => {
      if (e.button !== 1) return;
      const btn = e.target.closest && e.target.closest('.dtab');
      if (btn) { e.preventDefault(); closeTab(btn.dataset.tabId); }
    });
    strip.addEventListener('keydown', tabBarKeydown);
  }
  const add = $('btnNewTab');
  if (add && !add.dataset.bound) { add.dataset.bound = '1'; add.addEventListener('click', () => newTab()); }
}
// Keys for the tabs. Browsers reserve Ctrl+T / Ctrl+W / Ctrl+Tab for themselves,
// so the reliable shortcuts are Alt+... (Ctrl+Tab is best effort).
function tabKeydown(e) {
  if (!tabsReady) return false;
  if ((e.ctrlKey || e.metaKey) && !e.altKey) {
    if (e.key === 'Tab') { e.preventDefault(); cycleTab(e.shiftKey ? -1 : 1); return true; }
    return false;
  }
  if (!e.altKey || e.ctrlKey || e.metaKey) return false;
  const k = e.key.toLowerCase();
  if (k === 't') { e.preventDefault(); newTab(); return true; }
  if (k === 'w') { e.preventDefault(); if (tabSet.activeId) closeTab(tabSet.activeId); return true; }
  if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); cycleTab(1); return true; }
  if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); cycleTab(-1); return true; }
  if (/^[1-9]$/.test(e.key)) { e.preventDefault(); const t = tabSet.items[+e.key - 1]; if (t) switchToTab(t.id); return true; }
  return false;
}
function initTabs() {
  if (tabsReady) return;
  bindTabBar();
  if (!tabSet.length) tabSet.add(makeTabRecord(), { activate: false });
  tabSet.activate(tabSet.items[0].id);
  swapWorkspace(tabSet.active);
  tabsReady = true;
  updateTabBar();
  // a small surface for automation and debugging
  window.CAMViewTabs = {
    list: () => tabSet.items.map(t => ({ id: t.id, title: tabTitle(t), active: t.id === tabSet.activeId, mode3d: t.mode3d, panelOn: t.panelOn })),
    active: () => tabSet.activeId,
    newTab: () => { newTab(); },
    closeTab: id => { closeTab(id); },
    switchTo: id => { switchToTab(id); },
    ready: () => Promise.all([
      sessionRestore && !sessionRestored ? sessionRestore.catch(() => {}) : Promise.resolve(),
      backgroundRestore
    ]).then(() => netsSettled()).then(() => true),
    restored: () => sessionRestored,
    switching: () => tabSwitching,
    progress: () => ({ shown: bootState.shown, phase: bootState.phase, total: bootState.total, done: bootState.done, failed: bootState.failed, nets: bootState.nets, detail: bootState.detail, activeReady: bootState.activeReady })
  };
}

// ======================= ODB++ =======================
// Reads the copper exactly as the CAD tool exported it (pours flooded, with clearances and thermals).
// files: Map of lower-case path inside the archive -> text. Coordinates are converted to the model units (mm per unit = unitMM).
function odbJobRoot(files) {
  for (const p of files.keys()) { const m = p.match(/^(.*?)matrix\/matrix$/); if (m) return m[1]; }
  throw new Error('No matrix/matrix found: not an ODB++ job.');
}
function parseOdbMatrix(text) {
  const layers = [], steps = [];
  for (const m of text.matchAll(/\b(LAYER|STEP)\s*\{([^}]*)\}/g)) {
    const o = {};
    for (const line of m[2].split(/\r?\n/)) { const kv = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/); if (kv) o[kv[1]] = kv[2]; }
    (m[1] === 'LAYER' ? layers : steps).push(o);
  }
  layers.sort((a, b) => (+a.ROW || 0) - (+b.ROW || 0));
  return { layers, steps };
}
// Standard symbol -> shapes in mm; k = mm per symbol unit (microns or mils)
function odbStdSymbol(name, k) {
  const n = s => +s * k;
  const circle = (cx, cy, r, seg) => { const p = []; seg = seg || Math.max(24, Math.min(96, Math.ceil(r * 40))); for (let i = 0; i < seg; i++) { const a = i / seg * 2 * Math.PI; p.push(cx + r * Math.cos(a), cy + r * Math.sin(a)); } return p; };
  const rrect = (w, h, r, chamfer) => {
    const x = w / 2, y = h / 2;
    r = Math.min(r || 0, x, y);
    if (!(r > 0)) return [-x, -y, x, -y, x, y, -x, y];
    if (chamfer) return [-x + r, -y, x - r, -y, x, -y + r, x, y - r, x - r, y, -x + r, y, -x, y - r, -x, -y + r];
    const p = [];
    for (const [cx, cy, a0] of [[x - r, -y + r, -90], [x - r, y - r, 0], [-x + r, y - r, 90], [-x + r, -y + r, 180]])
      for (let i = 0; i <= 6; i++) { const a = (a0 + i * 15) * Math.PI / 180; p.push(cx + r * Math.cos(a), cy + r * Math.sin(a)); }
    return p;
  };
  let m;
  if ((m = name.match(/^r([\d.]+)$/))) return { rings: [circle(0, 0, n(m[1]) / 2)], d: n(m[1]), cap: 'round' };
  if ((m = name.match(/^s([\d.]+)$/))) { const s = n(m[1]); return { rings: [rrect(s, s)], d: s, cap: 'square' }; }
  if ((m = name.match(/^rect([\d.]+)x([\d.]+)(?:x(r|c)([\d.]+))?/))) {
    const w = n(m[1]), h = n(m[2]);
    return { rings: [rrect(w, h, m[4] ? n(m[4]) : 0, m[3] === 'c')], d: Math.min(w, h), cap: 'square' };
  }
  if ((m = name.match(/^oval([\d.]+)x([\d.]+)$/))) { const w = n(m[1]), h = n(m[2]); return { rings: [rrect(w, h, Math.min(w, h) / 2)], d: Math.min(w, h), cap: 'round' }; }
  if ((m = name.match(/^di([\d.]+)x([\d.]+)$/))) { const w = n(m[1]) / 2, h = n(m[2]) / 2; return { rings: [[w, 0, 0, h, -w, 0, 0, -h]], d: Math.min(w, h) * 2, cap: 'round' }; }
  if ((m = name.match(/^oct([\d.]+)x([\d.]+)x([\d.]+)$/))) return { rings: [rrect(n(m[1]), n(m[2]), n(m[3]), true)], d: Math.min(n(m[1]), n(m[2])), cap: 'round' };
  if ((m = name.match(/^donut_r([\d.]+)x([\d.]+)$/))) return { rings: [circle(0, 0, n(m[1]) / 2), circle(0, 0, n(m[2]) / 2)], d: n(m[1]), cap: 'round' };
  if ((m = name.match(/^el([\d.]+)x([\d.]+)$/))) {
    const a = n(m[1]) / 2, b = n(m[2]) / 2, p = [];
    for (let i = 0; i < 48; i++) { const t = i / 48 * 2 * Math.PI; p.push(a * Math.cos(t), b * Math.sin(t)); }
    return { rings: [p], d: Math.min(a, b) * 2, cap: 'round' };
  }
  return null;
}
// Tessellated arc from (xs,ys) to (xe,ye) around (xc,yc); returns points after the start point
function odbArc(xs, ys, xe, ye, xc, yc, cw) {
  const r = Math.hypot(xs - xc, ys - yc), a0 = Math.atan2(ys - yc, xs - xc);
  let sweep = Math.atan2(ye - yc, xe - xc) - a0;
  if (cw) { while (sweep >= -1e-9) sweep -= 2 * Math.PI; } else { while (sweep <= 1e-9) sweep += 2 * Math.PI; }
  const seg = Math.max(2, Math.ceil(Math.abs(sweep) / (Math.PI / 32)));
  const p = [];
  for (let i = 1; i < seg; i++) { const a = a0 + sweep * i / seg; p.push(xc + r * Math.cos(a), yc + r * Math.sin(a)); }
  p.push(xe, ye);
  return p;
}
// Parses one features file into ops: { neg, rings } (filled, even-odd) or { neg, pts, w, cap } (stroked). Coordinates in mm.
// Each op also carries its feature: fi (index used by eda/data FID records), rec (L/A/P/S), attrs; pads add x, y, sym, size;
// surfaces add holes (per ring: true for a hole of the preceding island).
// symbolFeatures(name) returns the text of symbols/<name>/features or undefined.
function parseOdbFeatures(text, symbolFeatures, cache = {}, warn = () => {}) {
  const lines = text.split(/\r?\n/);
  let mm = 1, fi = -1;
  const syms = [], ops = [], attrNames = [];
  const attrsOf = s => { const o = {}; if (s) for (const kv of s.split(',')) { const [i, v] = kv.trim().split('='); if (attrNames[+i]) o[attrNames[+i]] = v === undefined ? true : v; } return o; };
  for (const raw of lines) { const u = raw.match(/^\s*(?:U\s+|UNITS\s*=\s*)(MM|INCH)/i); if (u) { mm = /MM/i.test(u[1]) ? 1 : 25.4; break; } }
  const symUnit = mm === 1 ? 0.001 : 0.0254;
  const symbol = idx => {
    const s = syms[idx];
    if (!s) return null;
    const key = s.name + '|' + s.k;
    if (key in cache) return cache[key];
    cache[key] = null; // guards recursive user symbols
    let shape = odbStdSymbol(s.name, s.k);
    if (!shape) {
      const t = symbolFeatures(s.name);
      if (t !== undefined) shape = { ops: parseOdbFeatures(t, symbolFeatures, cache, warn), cap: 'round', d: 0 };
      else warn('Unknown ODB++ symbol: ' + s.name);
    }
    return (cache[key] = shape);
  };
  let surf = null, ring = null;
  const P = s => +s * mm;
  for (const raw of lines) {
    const semi = raw.indexOf(';');
    const line = (semi < 0 ? raw : raw.slice(0, semi)).trim();
    if (!line || line[0] === '#') continue;
    const f = line.split(/\s+/);
    const attrs = () => attrsOf(semi < 0 ? '' : raw.slice(semi + 1));
    switch (f[0]) {
      case '$': break;
      case 'L': {
        fi++;
        const sh = symbol(+f[5]);
        if (sh) ops.push({ neg: f[6] === 'N', pts: [P(f[1]), P(f[2]), P(f[3]), P(f[4])], w: sh.d, cap: sh.cap, fi, rec: 'L', attrs: attrs() });
        break;
      }
      case 'A': {
        fi++;
        const sh = symbol(+f[7]);
        const [xs, ys, xe, ye, xc, yc] = f.slice(1, 7).map(P);
        if (sh) ops.push({ neg: f[8] === 'N', pts: [xs, ys, ...odbArc(xs, ys, xe, ye, xc, yc, f[10] === 'Y')], w: sh.d, cap: sh.cap, fi, rec: 'A', attrs: attrs() });
        break;
      }
      case 'P': {
        fi++;
        let si = +f[3], i = 4, resize = 1;
        if (si === -1) { si = +f[4]; resize = +f[5] || 1; i = 6; }
        const sh = symbol(si);
        if (!sh) break;
        const neg = f[i] === 'N', orient = +f[i + 2] || 0;
        const mir = orient >= 4 && orient <= 7 || orient === 9;
        const ang = (orient >= 8 ? +f[i + 3] || 0 : (orient % 4) * 90) * Math.PI / 180;
        const c = Math.cos(ang), s = Math.sin(ang), x0 = P(f[1]), y0 = P(f[2]), k = resize !== 1 && resize > 0 ? resize : 1;
        // mirror in X first, then rotate clockwise
        const tf = pts => { const o = new Array(pts.length); for (let j = 0; j < pts.length; j += 2) { const x = (mir ? -pts[j] : pts[j]) * k, y = pts[j + 1] * k; o[j] = x0 + x * c + y * s; o[j + 1] = y0 - x * s + y * c; } return o; };
        const pad = { fi, rec: 'P', attrs: attrs(), x: x0, y: y0, sym: syms[si].name, size: (sh.d || 0) * k };
        if (sh.rings) ops.push(Object.assign({ neg, rings: sh.rings.map(tf) }, pad));
        else for (const op of sh.ops) ops.push(Object.assign(op.rings ? { neg: neg !== op.neg, rings: op.rings.map(tf) } : { neg: neg !== op.neg, pts: tf(op.pts), w: op.w * k, cap: op.cap }, pad));
        break;
      }
      case 'T': case 'B': fi++; break;
      case 'S': fi++; surf = { neg: f[1] === 'N', rings: [], holes: [], fi, rec: 'S', attrs: attrs() }; break;
      case 'OB': if (surf) { ring = [P(f[1]), P(f[2])]; surf.rings.push(ring); surf.holes.push(f[3] === 'H'); } break;
      case 'OS': if (ring) ring.push(P(f[1]), P(f[2])); break;
      case 'OC': if (ring) { const n = ring.length; ring.push(...odbArc(ring[n - 2], ring[n - 1], P(f[1]), P(f[2]), P(f[3]), P(f[4]), f[5] === 'Y')); } break;
      case 'OE': ring = null; break;
      case 'SE': if (surf && surf.rings.length) ops.push(surf); surf = null; ring = null; break;
      default:
        if (f[0][0] === '$') { const n = +f[0].slice(1); syms[n] = { name: f[1].toLowerCase(), k: f[2] === 'M' ? 0.001 : f[2] === 'I' ? 0.0254 : symUnit }; }
        else if (f[0][0] === '@') attrNames[+f[0].slice(1)] = f[1];
    }
  }
  return ops;
}
function odbOpBB(op) {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  const add = (p, e) => { for (let i = 0; i < p.length; i += 2) { if (p[i] - e < b[0]) b[0] = p[i] - e; if (p[i + 1] - e < b[1]) b[1] = p[i + 1] - e; if (p[i] + e > b[2]) b[2] = p[i] + e; if (p[i + 1] + e > b[3]) b[3] = p[i + 1] + e; } };
  if (op.rings) for (const r of op.rings) add(r, 0); else add(op.pts, op.w / 2);
  return b;
}
// The step to show. With panel (the default), a panel step (one that repeats other steps and that no
// step repeats) wins; otherwise the first step that has a profile.
const odbStepHdr = (files, root, s) => PanelExport.odbStepHeader(files.get(root + 'steps/' + s + '/stephdr'));
function odbStep(files, root, matrix, panel = true) {
  const stepNames = [...new Set([...files.keys()].filter(p => p.startsWith(root + 'steps/')).map(p => p.slice(root.length + 6).split('/')[0]))];
  if (panel) {
    const kids = new Set(), panels = [];
    for (const s of stepNames) { const r = odbStepHdr(files, root, s).repeats; if (r.length) { panels.push(s); for (const x of r) kids.add(String(x.NAME || '').toLowerCase()); } }
    const top = panels.find(s => !kids.has(s));
    if (top) return top;
  }
  const step = stepNames.find(s => matrix.steps.some(m => (m.NAME || '').toLowerCase() === s) && files.has(root + 'steps/' + s + '/profile')) || stepNames[0];
  if (!step) throw new Error('ODB++ job has no steps.');
  return step;
}
// The step and every copy of the steps it repeats (stephdr STEP-REPEAT: X/Y place the child's datum,
// ANGLE turns clockwise, MIRROR flips x first), depth first. Each: { step, m (child mm -> shown step mm,
// null for the step itself), tag (prefix for the copy's net and part names), leaf, angle (deg, ccw) }.
function odbInstances(files, root, step) {
  const info = PanelExport.odbStepHeader(files.get(root + 'misc/info'));
  const unitsOf = h => /^MM$/i.test(h.UNITS || info.UNITS || 'INCH') ? 1 : 25.4;
  const has = s => [...files.keys()].some(p => p.startsWith(root + 'steps/' + s + '/'));
  const out = [];
  const walk = (s, m, tag, angle, depth) => {
    const h = odbStepHdr(files, root, s);
    out.push({ step: s, m, tag, angle, leaf: !h.repeats.length });
    if (depth > 3) return;
    const k = unitsOf(h);
    let n = 0;
    for (const r of h.repeats) {
      const c = String(r.NAME || '').toLowerCase();
      if (!c || c === s || !has(c)) continue;
      const ch = odbStepHdr(files, root, c), ck = unitsOf(ch);
      const turn = mMul(mMul(mR(-(+r.ANGLE || 0)), mS(/^YES$/i.test(r.MIRROR || '') ? -1 : 1, 1)), mT(-(+ch.X_DATUM || 0) * ck, -(+ch.Y_DATUM || 0) * ck));
      for (let j = 0; j < (+r.NY || 1); j++) for (let i = 0; i < (+r.NX || 1); i++) {
        const local = mMul(mT(((+r.X || 0) + i * (+r.DX || 0)) * k, ((+r.Y || 0) + j * (+r.DY || 0)) * k), turn);
        walk(c, m ? mMul(m, local) : local, tag + 'Board_' + (++n) + '-', angle - (+r.ANGLE || 0), depth + 1);
      }
    }
  };
  walk(step, null, '', 0, 0);
  return out;
}
// A parsed feature moved into the shown step (a copy; the parse is shared by every copy)
function odbOpMove(op, m) {
  if (!m) return Object.assign({}, op);
  const o = Object.assign({}, op);
  if (op.rings) o.rings = op.rings.map(r => mPts(m, r));
  if (op.pts) o.pts = mPts(m, op.pts);
  if (op.x !== undefined) [o.x, o.y] = mApply(m, op.x, op.y);
  return o;
}
const odbCopperLayers = matrix => matrix.layers.filter(l => l.CONTEXT === 'BOARD' && /^(SIGNAL|MIXED|POWER_GROUND)$/.test(l.TYPE));
// opts: { step, insts } (the design's own); without them the board step (not a panel), for attaching to a layout
function buildOdb(files, model, opts = {}) {
  const root = odbJobRoot(files);
  const get = p => files.get(root + p);
  const matrix = parseOdbMatrix(get('matrix/matrix'));
  const step = opts.step || odbStep(files, root, matrix, false);
  const insts = opts.insts || [{ step, m: null, tag: '', leaf: true }];
  const copper = odbCopperLayers(matrix);
  const warnings = new Set(), cache = {}, parsed = new Map();
  const symbolFeatures = name => get('symbols/' + name + '/features');
  const parse = (s, rel) => {
    const key = s + '/' + rel;
    if (!parsed.has(key)) {
      const text = get('steps/' + key);
      if (text === undefined && get('steps/' + key + '.z') !== undefined) warnings.add(rel.split('/')[1] + ': compressed features.z files are not supported; export ODB++ without compression.');
      parsed.set(key, text === undefined ? null : parseOdbFeatures(text, symbolFeatures, cache, w => warnings.add(w)));
    }
    return parsed.get(key);
  };
  const k = 1 / unitMM(model.units);
  const toModel = ops => { for (const op of ops) { if (op.rings) op.rings = op.rings.map(r => r.map(v => v * k)); else { op.pts = op.pts.map(v => v * k); op.w *= k; } op.bb = odbOpBB(op); } return ops; };
  const max = model.maxLayer, out = { step, layers: {}, warnings: [], bb: null };
  if (copper.length !== max) warnings.add(`ODB++ has ${copper.length} copper layers, the layout has ${max}.`);
  copper.forEach((l, i) => {
    const L = i === copper.length - 1 ? max : Math.min(i + 1, max);
    const ops = [];
    let any = false;
    for (const inst of insts) {
      const own = parse(inst.step, 'layers/' + l.NAME.toLowerCase() + '/features');
      if (own) any = true;
      let list = (own || []).map(op => odbOpMove(op, inst.m));
      if (l.POLARITY === 'NEGATIVE') {
        const base = inst.leaf ? (parse(inst.step, 'profile') || []).filter(op => op.rings).map(op => ({ neg: false, rings: odbOpMove(op, inst.m).rings })) : [];
        list = base.concat(list.map(op => ({ ...op, neg: !op.neg })));
      }
      for (const op of list) ops.push(op);
    }
    if (!any) return;
    out.layers[L] = { name: l.NAME, ops: toModel(ops), bb: unionBB(ops.map(op => op.bb)) };
  });
  out.bb = unionBB(Object.values(out.layers).map(l => l.bb));
  out.warnings = [...warnings];
  return out;
}
// ---------- ODB++ as a design on its own (no PADS layout) ----------
// Units given by a "U MM|INCH" / "UNITS=MM|INCH" line, in mm per file unit; ODB++ files without one are in inches.
const odbFileUnits = (text, def = 25.4) => { const m = /^\s*(?:U\s+|UNITS\s*=\s*)(MM|INCH)\b/im.exec(text || ''); return m ? (m[1].toUpperCase() === 'MM' ? 1 : 25.4) : def; };
const odbCircle = (cx, cy, r, seg = 48) => { const p = []; for (let i = 0; i < seg; i++) { const a = i / seg * 2 * Math.PI; p.push(cx + r * Math.cos(a), cy + r * Math.sin(a)); } return p; };
// eda/data: net names, packages (outline + pin centres, mm) and the FID links of features to nets / component pins
function parseOdbEda(text) {
  const k = odbFileUnits(text), n = s => +s * k;
  const out = { layers: [], nets: [], pkgs: [], fids: new Map() };
  let snt = null, pkg = null, pin = null, ring = null;
  const outline = pts => { if (pkg && !pin) pkg.outline.push(pts); };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.split(';')[0].trim();
    if (!line || line[0] === '#') continue;
    const f = line.split(/\s+/);
    switch (f[0]) {
      case 'LYR': out.layers = f.slice(1).map(s => s.toLowerCase()); break;
      case 'NET': out.nets.push(f[1]); snt = null; break;
      // SNT TOP <T|B> <component> <toeprint> | SNT TRC | SNT VIA | SNT PLN ...
      case 'SNT': snt = { net: out.nets.length - 1, kind: f[1], side: f[2], comp: +f[3], toe: +f[4] }; break;
      case 'FID': {
        const L = snt && out.layers[+f[2]];
        if (!L) break;
        if (!out.fids.has(L)) out.fids.set(L, new Map());
        out.fids.get(L).set(+f[3], snt);
        break;
      }
      case 'PKG': pkg = { name: f[1], bb: [n(f[3]), n(f[4]), n(f[5]), n(f[6])], outline: [], pins: [] }; out.pkgs.push(pkg); pin = null; snt = null; break;
      case 'PIN': if (pkg) { pin = { name: f[1], x: n(f[3]), y: n(f[4]) }; pkg.pins.push(pin); } break;
      case 'RC': { const x = n(f[1]), y = n(f[2]), w = n(f[3]), h = n(f[4]); outline([x, y, x + w, y, x + w, y + h, x, y + h]); break; }
      case 'CR': outline(odbCircle(n(f[1]), n(f[2]), n(f[3]))); break;
      case 'SQ': { const x = n(f[1]), y = n(f[2]), h = n(f[3]); outline([x - h, y - h, x + h, y - h, x + h, y + h, x - h, y + h]); break; }
      case 'OB': ring = [n(f[1]), n(f[2])]; break;
      case 'OS': if (ring) ring.push(n(f[1]), n(f[2])); break;
      case 'OC': if (ring) { const m = ring.length; ring.push(...odbArc(ring[m - 2], ring[m - 1], n(f[1]), n(f[2]), n(f[3]), n(f[4]), f[5] === 'Y')); } break;
      case 'OE': if (ring) outline(ring); ring = null; break;
    }
  }
  return out;
}
// components file of comp_+_top / comp_+_bot: placement, properties and toeprints (pin positions, net numbers), mm
function parseOdbComponents(text) {
  const k = odbFileUnits(text), comps = [];
  let c = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.split(';')[0].trim();
    if (!line || line[0] === '#') continue;
    const f = line.split(/\s+/);
    if (f[0] === 'CMP') { c = { pkg: +f[1], x: +f[2] * k, y: +f[3] * k, rot: +f[4] || 0, mir: f[5] === 'M', ref: f[6], ptype: f[7] || '', props: {}, toes: [] }; comps.push(c); }
    else if (f[0] === 'PRP' && c) { const m = /^\s*PRP\s+(\S+)\s+'(.*)'/.exec(raw); if (m) c.props[m[1]] = m[2].trim(); }
    else if (f[0] === 'TOP' && c) c.toes[+f[1]] = { x: +f[2] * k, y: +f[3] * k, net: +f[6], name: f.slice(8).join(' ') || String(+f[1] + 1) };
  }
  return comps;
}
// Package -> board transform; mirror/rotation order differs between exporters, so take the one that puts the package pins on the toeprints
function odbPlacement(c, pkg) {
  const cands = [];
  for (const mir of [c.mir, !c.mir]) for (const mirFirst of [true, false]) {
    const R = mR(-c.rot), S = mS(mir ? -1 : 1, 1);
    cands.push(mMul(mT(c.x, c.y), mirFirst ? mMul(R, S) : mMul(S, R)));
  }
  if (!pkg || !pkg.pins.length) return cands[0];
  const err = m => pkg.pins.reduce((e, p, i) => { const t = c.toes[i]; if (!t) return e; const [x, y] = mApply(m, p.x, p.y); return e + Math.hypot(x - t.x, y - t.y); }, 0);
  let best = cands[0], bestErr = err(best);
  for (const m of cands.slice(1)) { const e = err(m); if (e < bestErr - 1e-6) { best = m; bestErr = e; } }
  return best;
}
// files: Map like readArchiveText. Builds a model like buildModel (in mm) with the exported copper attached as model.odb.
function buildOdbDesign(files) {
  const root = odbJobRoot(files), get = p => files.get(root + p);
  const matrix = parseOdbMatrix(get('matrix/matrix'));
  const step = odbStep(files, root, matrix);
  const insts = odbInstances(files, root, step);
  const copper = odbCopperLayers(matrix);
  if (!copper.length) throw new Error('No copper layers in the ODB++ job.');
  const max = copper.length, warnings = new Set(), cache = {};
  const warn = w => warnings.add(w);
  const symbolFeatures = name => get('symbols/' + name + '/features');
  const parsed = new Map();
  const parse = (s, rel) => {
    const key = s + '/' + rel;
    if (!parsed.has(key)) {
      const text = get('steps/' + key);
      if (text === undefined && get('steps/' + key + '.z') !== undefined) warn(rel.split('/')[1] + ': compressed features.z files are not supported; export ODB++ without compression.');
      parsed.set(key, text ? parseOdbFeatures(text, symbolFeatures, cache, warn) : []);
    }
    return parsed.get(key);
  };
  // every copy's features of a layer, in the shown step's coordinates, each with its copy (inst)
  const featuresOf = l => {
    const out = [];
    for (const inst of insts) for (const op of parse(inst.step, 'layers/' + l.NAME.toLowerCase() + '/features')) { const o = odbOpMove(op, inst.m); o.inst = inst; out.push(o); }
    return out;
  };
  const M = { R: { header: 'ODB++', units: 1, maxLayer: max }, odbDesign: true, step, copies: insts.filter(i => i.m).length, items: [], layers: {}, parts: {}, nets: {}, pinNet: {}, maxLayer: max, units: 1, unit: 'mm' };

  // ---- layers: copper 1..max in stack order, the other layers from 101 on in matrix order
  const rows = copper.map(l => +l.ROW || 0), firstRow = Math.min(...rows), lastRow = Math.max(...rows);
  copper.forEach((l, i) => { const num = i + 1; M.layers[num] = { num, name: l.NAME, type: 'ROUTING', copper: true, side: num === 1 ? 'top' : num === max ? 'bottom' : 'inner', assoc: {} }; });
  const TYPES = { SOLDER_MASK: 'SOLDER_MASK', SOLDER_PASTE: 'PASTE_MASK', SILK_SCREEN: 'SILK_SCREEN' };
  const others = [], drills = [];
  let next = 101;
  for (const l of matrix.layers) {
    if (copper.includes(l)) continue;
    if (l.TYPE === 'DRILL') { drills.push(l); continue; }
    const row = +l.ROW || 0, nm = l.NAME.toLowerCase();
    const side = l.CONTEXT === 'BOARD' && l.TYPE !== 'ROUT' ? (row < firstRow ? 'top' : row > lastRow ? 'bottom' : 'none') : /bot/.test(nm) ? 'bottom' : /top/.test(nm) ? 'top' : 'none';
    const num = next++;
    M.layers[num] = { num, name: l.NAME, type: TYPES[l.TYPE] || (/assembl/.test(nm) ? 'ASSEMBLY' : l.TYPE || ''), side, copper: false, synthetic: true, assoc: {} };
    others.push([l, num]);
  }
  const compLayer = {};
  for (const [side, nm, label] of [['T', 'comp_+_top', 'Components top'], ['B', 'comp_+_bot', 'Components bottom']]) {
    const o = others.find(([l]) => l.NAME.toLowerCase() === nm);
    compLayer[side] = o ? o[1] : next;
    if (!o) M.layers[next++] = { num: compLayer[side], name: label, type: 'COMPONENT', side: side === 'T' ? 'top' : 'bottom', copper: false, synthetic: true, assoc: {} };
  }
  const flipMap = {};
  for (let k = 1; k <= max; k++) flipMap[k] = max + 1 - k;
  for (const t of new Set(Object.values(M.layers).map(l => l.type))) {
    const top = Object.values(M.layers).find(l => !l.copper && l.type === t && l.side === 'top'), bot = Object.values(M.layers).find(l => !l.copper && l.type === t && l.side === 'bottom');
    if (top && bot) { flipMap[top.num] = bot.num; flipMap[bot.num] = top.num; }
  }
  M.flipMap = flipMap;
  M.layers.BOARD = { num: 'BOARD', name: 'Board outline', pseudo: true };
  M.layers.DRILL = { num: 'DRILL', name: 'Drill holes', pseudo: true };
  M.layers.KEEPOUT = { num: 'KEEPOUT', name: 'Keepouts', pseudo: true };
  const add = it => { it.bb = bboxOf(it); M.items.push(it); return it; };
  // items of one feature: round pads as circles, surfaces as one filled polygon per island (with its holes), lines/arcs stroked
  const opItems = (op, L) => {
    if (op.rings) {
      if (op.rec === 'P' && /^r[\d.]+$/.test(op.sym) && op.rings.length === 1) return [{ t: 'circ', L, cx: op.x, cy: op.y, r: op.size / 2, w: 0, fill: true }];
      const out = [];
      op.rings.forEach((r, i) => { if (op.holes && op.holes[i] && out.length) out[out.length - 1].holes.push(r); else out.push({ t: 'poly', L, pts: r, closed: true, fill: true, w: 0, holes: [] }); });
      return out;
    }
    return [{ t: 'poly', L, pts: op.pts, w: op.w, closed: false, fill: false }];
  };

  // ---- nets, parts and pins (eda/data + components), per copy: names get the copy's tag
  const edas = new Map();
  const edaOf = st => {
    if (!edas.has(st)) { const t = get('steps/' + st + '/eda/data'); edas.set(st, t ? parseOdbEda(t) : null); }
    return edas.get(st);
  };
  if (!insts.some(i => edaOf(i.step))) warn('No eda/data in the ODB++ job: nets, packages and pin links are not available.');
  const netName = (inst, i) => { const e = edaOf(inst.step), n = e && e.nets[i]; return n && n !== '$NONE$' ? inst.tag + n : undefined; };
  const netOf = name => M.nets[name] || (M.nets[name] = { name, pins: new Set(), bb: null });
  for (const inst of insts) { const e = edaOf(inst.step); if (e) for (const n of e.nets) if (n !== '$NONE$') netOf(inst.tag + n); }
  const rawComps = new Map(), comps = new Map(); // step|side -> parsed; inst -> { T, B } placed copies
  for (const inst of insts) {
    const e = edaOf(inst.step), mine = {};
    comps.set(inst, mine);
    for (const [side, nm] of [['T', 'comp_+_top'], ['B', 'comp_+_bot']]) {
      const key = inst.step + '|' + side;
      if (!rawComps.has(key)) { const text = get('steps/' + inst.step + '/layers/' + nm + '/components'); rawComps.set(key, text ? parseOdbComponents(text) : []); }
      mine[side] = rawComps.get(key).map(c0 => {
        const c = { ...c0, ref: inst.tag + c0.ref };
        if (M.parts[c.ref]) { warn('Duplicate component ' + c.ref + ' ignored.'); return c; }
        const pkg = e && e.pkgs[c0.pkg];
        const [x, y] = inst.m ? mApply(inst.m, c0.x, c0.y) : [c0.x, c0.y];
        const part = c.part = M.parts[c.ref] = { ref: c.ref, label: c0.ref, ptype: c.ptype, decal: pkg ? pkg.name : '', x, y, ori: ((c0.rot - inst.angle) % 360 + 360) % 360, rot: ((inst.angle - c0.rot) % 360 + 360) % 360, mir: side === 'B', glue: '', attrs: c.props, items: [], pins: [], bb: null };
        c.pins = c0.toes.map(t => {
          if (!t) return null;
          const full = c.ref + '.' + t.name, net = netName(inst, t.net);
          const [px, py] = inst.m ? mApply(inst.m, t.x, t.y) : [t.x, t.y];
          const pin = { name: t.name, full, net, items: [], x: px, y: py, drill: 0 };
          part.pins.push(pin);
          if (net) { netOf(net).pins.add(full); M.pinNet[full] = net; }
          return pin;
        });
        if (pkg) {
          const m0 = odbPlacement(c0, pkg), m = inst.m ? mMul(inst.m, m0) : m0, [x0, y0, x1, y1] = pkg.bb;
          for (const pts of pkg.outline.length ? pkg.outline : [[x0, y0, x1, y0, x1, y1, x0, y1]])
            part.items.push(add({ t: 'poly', L: compLayer[side], pts: mPts(m, pts), w: 0, closed: true, cls: 'outline', part: c.ref }));
        }
        return c;
      });
    }
  }
  const linkOf = (l, op) => { const e = edaOf(op.inst.step), m = e && e.fids.get(l.NAME.toLowerCase()); return m && m.get(op.fi); };
  const pinOf = (s, inst) => { const c = s && s.kind === 'TOP' && (comps.get(inst)[s.side] || [])[s.comp]; return c && c.part && c.pins[s.toe] ? [c.part, c.pins[s.toe]] : []; };

  // ---- drill holes (before copper so via pads get their drill)
  const viaDrill = new Map(), key = (x, y) => x.toFixed(3) + ',' + y.toFixed(3);
  for (const l of drills) for (const op of featuresOf(l)) {
    if (op.neg) continue;
    const s = linkOf(l, op), [part, pin] = pinOf(s, op.inst);
    const size = op.rec === 'P' ? op.size : op.w;
    const plated = op.attrs['.drill'] !== '1'; // .drill options: plated, non_plated, via
    for (const it of opItems(op, 'DRILL')) {
      Object.assign(it, { cls: 'drill', net: s ? netName(op.inst, s.net) : undefined, drill: size, plated });
      if (part) { Object.assign(it, { part: part.ref, pin: pin.name }); part.items.push(it); pin.drill = size; }
      else if (op.rec === 'P') { it.via = op.sym; viaDrill.set(key(op.x, op.y), size); }
      add(it);
    }
  }

  // ---- copper: classified by the eda/data links (pin pad, via, trace, plane), else by feature type
  copper.forEach((l, i) => {
    const L = i + 1;
    if (l.POLARITY === 'NEGATIVE') { warn(l.NAME + ': negative plane layer is shown as exported but its copper cannot be selected.'); return; }
    for (const op of featuresOf(l)) {
      if (op.neg) continue;
      const s = linkOf(l, op), kind = s && s.kind, [part, pin] = pinOf(s, op.inst), net = s ? netName(op.inst, s.net) : undefined;
      const cls = kind === 'TOP' ? 'pad' : kind === 'VIA' ? 'via'
        : op.rec === 'P' ? (op.attrs['.pad_usage'] === '1' ? 'via' : 'pad')
        : op.rec === 'S' ? (kind === 'PLN' ? 'pour' : 'copper') : kind === 'PLN' ? 'copper' : 'trace';
      for (const it of opItems(op, L)) {
        Object.assign(it, { cls, net });
        if (cls === 'pad') {
          Object.assign(it, { shape: op.sym, size: op.size, wx: pin ? pin.x : op.x, wy: pin ? pin.y : op.y, drill: pin ? pin.drill : 0 });
          if (part) { Object.assign(it, { part: part.ref, pin: pin.name }); part.items.push(it); pin.items.push(it); }
        } else if (cls === 'via') Object.assign(it, { via: op.sym, size: op.size, drill: viaDrill.get(key(op.x, op.y)) || 0 });
        else if (cls === 'pour') it.name = net || '';
        add(it);
      }
    }
  });

  // ---- other layers (mask, paste, documentation, rout) and the board outline
  for (const [l, num] of others) for (const op of featuresOf(l)) if (!op.neg) for (const it of opItems(op, num)) add(Object.assign(it, { cls: 'line' }));
  for (const inst of insts) for (const op0 of parse(inst.step, 'profile')) if (op0.rings) for (const r of odbOpMove(op0, inst.m).rings) add({ t: 'poly', L: 'BOARD', pts: r, w: 0, closed: true, cls: 'board' });

  // ---- part outlines, reference designators and bookkeeping
  for (const part of Object.values(M.parts)) {
    part.bb = unionBB(part.items.map(it => it.bb)) || unionBB(part.pins.map(p => [p.x, p.y, p.x, p.y]));
    if (!part.bb) continue;
    const h = Math.min(1.5, Math.max(0.4, Math.min(part.bb[2] - part.bb[0], part.bb[3] - part.bb[1]) * 0.3));
    part.items.push(add({ t: 'text', L: compLayer[part.mir ? 'B' : 'T'], m: mT((part.bb[0] + part.bb[2]) / 2, (part.bb[1] + part.bb[3]) / 2), h, hj: 'CENTER', vj: 'CENTER', str: part.label || part.ref, cls: 'label', ref: true, part: part.ref }));
  }
  for (const it of M.items) {
    if (it.net) { const n = netOf(it.net); n.bb = unionBB([n.bb, it.bb]); }
    const l = M.layers[it.L]; l.count = (l.count || 0) + 1;
  }
  const board = M.items.filter(it => it.L === 'BOARD');
  M.bb = unionBB((board.length ? board : M.items).map(it => it.bb));
  M.allBB = unionBB(M.items.map(it => it.bb));
  M.odb = buildOdb(files, M, { step, insts });
  M.warnings = [...new Set([...warnings, ...M.odb.warnings])];
  return M;
}
// ======================= RENDER =======================

const cv = document.getElementById('cv');
let ctx = cv.getContext('2d');
const mainCtx = ctx;
// off-screen layer buffer: dimmed items are drawn opaque here, then composited with one alpha so overlapping segment ends don't show
const lcv = document.createElement('canvas'), lctx = lcv.getContext('2d');
const ocv = document.createElement('canvas'), octx = ocv.getContext('2d');
// scratch buffer for layers that contain LPC (clear-polarity) objects: they
// must be composited with destination-out in Gerber paint order
const gcv = document.createElement('canvas'), gctx = gcv.getContext('2d');
// side = which side of the board is in front; flip = mirrored drawing (bottom side seen from below)
const view = { s: 5, ox: 0, oy: 0, side: 'top', flip: false, W: 0, H: 0, dpr: 1 };
const state = { odbMode: 'odb', hiNets: new Set(), selPart: null, selItem: null, measure: false, dimFar: false, mirrorBottom: true, comparisonOpacity: 0.55, typeVis: {}, bg: '#0b0b0f', selColor: '#ffffff' };
// Measurement points are stored in mm so they survive switching the inspected design.
// cur = { mode, a, b, pa, pb, res, preview }; kept = finished measurements kept on screen
const meas = { mode: 'pp', snap: { center: true, vertex: true, mid: true, edge: true }, ortho: false, keep: false, unit: 'layout', cur: null, kept: [], cursor: null, snapPt: null, hover: null };
let drawQueued = false;
// The 3D view (see 3D VIEW below) replaces the 2D drawing while it is on; a
// redraw request then means the selection may have changed.
let mode3d = false, view3d = null;
// Panel mode (see PANEL below): the primary design is drawn once per copy.
// panelInsts holds each copy's transform (design units -> panel, Canvas2D
// order); curInst is the copy being drawn now, null = the design as is.
let panelOn = false, panelP = null, panelInsts = null, curInst = null;
const requestDraw = () => { if (mode3d) { if (view3d) view3d.selectionChanged(); return; } if (!drawQueued) { drawQueued = true; requestAnimationFrame(() => { drawQueued = false; draw(); }); } };

const w2s = (x, y) => [(view.flip ? -x : x) * view.s + view.ox, -y * view.s + view.oy];
const s2w = (sx, sy) => [((sx - view.ox) / view.s) * (view.flip ? -1 : 1), -(sy - view.oy) / view.s];
const modelScale = model => unitMM(model.units) / unitMM(D.units);
// The viewport uses active-layout units; fixed size thresholds stay in primary-layout units.
const primaryUnitScale = () => modelScale(variants.primary.model);
const shownVariants = () => Object.entries(variants).filter(([id, v]) => v.model && v.visible && (id !== 'comparison' || state.comparisonOpacity > 0));
const variantShown = id => !!variants[id].model && variants[id].visible && (id !== 'comparison' || state.comparisonOpacity > 0);
const activeVisible = () => variantShown(activeVariant);
const otherVariant = () => Object.keys(variants).find(id => id !== activeVariant && variants[id].model);
const variantLabel = id => id === 'primary' ? 'Primary' : 'Comparison';

function resize() {
  const r = cv.getBoundingClientRect();
  view.dpr = window.devicePixelRatio || 1;
  view.W = r.width; view.H = r.height;
  cv.width = Math.round(r.width * view.dpr); cv.height = Math.round(r.height * view.dpr);
  requestDraw();
}

function fit(bb) {
  bb = bb || (panelOn && panelP ? panelWorldBB() : D && unionBB(shownVariants().map(([, v]) => v.model.bb.map(n => n * modelScale(v.model)))));
  if (!bb) return;
  const bw = Math.max(bb[2] - bb[0], 1e-3), bh = Math.max(bb[3] - bb[1], 1e-3);
  view.s = Math.min(view.W / bw, view.H / bh) * 0.92;
  const cx = (bb[0] + bb[2]) / 2, cy = (bb[1] + bb[3]) / 2;
  view.ox = view.W / 2 - (view.flip ? -cx : cx) * view.s;
  view.oy = view.H / 2 + cy * view.s;
  $('stZoom').textContent = `zoom ${view.s.toFixed(1)} px/${D.unit}`;
  requestDraw();
}

const PALETTE = ['#e6194b', '#3cb44b', '#ffe119', '#4363d8', '#f58231', '#911eb4', '#46f0f0', '#f032e6', '#bcf60c', '#fabebe', '#008080', '#e6beff', '#9a6324', '#fffac8', '#800000', '#aaffc3', '#808000', '#ffd8b1'];
const COMPARISON_PALETTE = ['#00e5ff', '#ff70d9', '#a3ff6e', '#ffbd69', '#b8a1ff', '#5cf2c8', '#ffa1a1', '#70bcff'];
function defaultLayerStyle(l, model = D) {
  const max = model.maxLayer;
  const t = (l.type || '').toUpperCase(), n = (l.name || '').toLowerCase();
  let color, vis = true;
  if (l.num === 'BOARD') color = '#ffd700';
  else if (l.num === 'DRILL') color = '#111111';
  else if (l.num === 'KEEPOUT') { color = '#ff6060'; vis = false; }
  else if (l.num === 1) color = '#e05050';
  else if (l.num === max) color = '#4a7cff';
  else if (l.copper) color = ['#e0a030', '#40c060', '#c060e0', '#30c0c0'][(l.num - 2) % 4];
  else if (t === 'SILK_SCREEN') color = l.side === 'bottom' ? '#d8b0ff' : '#f0f0f0';
  else if (t === 'ASSEMBLY') { color = l.side === 'bottom' ? '#7f8fbf' : '#b0b0a0'; }
  else if (t === 'SOLDER_MASK') { color = l.side === 'bottom' ? '#209080' : '#20b0a0'; vis = false; }
  else if (t === 'PASTE_MASK') { color = '#a0a040'; vis = false; }
  else if (t === 'COMPONENT') { color = l.side === 'bottom' ? '#c0a0e0' : '#a0b0e0'; vis = false; }
  else if (t === 'DOCUMENT') { color = '#909090'; vis = false; }
  else if (t === 'DRILL') { color = '#909090'; vis = false; }
  else { color = PALETTE[Math.abs(+l.num || 0) % PALETTE.length]; vis = !/glue|info|placement|void|testpoint/.test(n); }
  if (model.comparison) {
    if (l.num === 'BOARD') color = '#65ffc2';
    else if (l.num === 'DRILL') color = '#91d8e8';
    else if (l.num === 'KEEPOUT') color = '#ffab40';
    else if (l.num === 1) color = '#00d9ff';
    else if (l.num === max) color = '#ff70d9';
    else color = COMPARISON_PALETTE[Math.abs(+l.num || 0) % COMPARISON_PALETTE.length];
  }
  return { color, vis };
}

// Object types configurable per layer (columns of the Display Colors grid)
const OBJ_TYPES = [
  { k: 'pad', name: 'Pads' }, { k: 'trace', name: 'Traces' }, { k: 'via', name: 'Vias' }, { k: 'copper', name: 'Copper / pours' },
  { k: 'line', name: '2D Lines / outlines' }, { k: 'text', name: 'Text' }, { k: 'refdes', name: 'Ref Des' }, { k: 'attr', name: 'Part type / attributes' }];
for (const t of OBJ_TYPES) state.typeVis[t.k] = true;
function objType(it) {
  switch (it.cls) {
    case 'pad': case 'trace': case 'via': case 'text': return it.cls;
    case 'copper': case 'pour': case 'pourout': case 'void': return 'copper';
    case 'label': return it.ref ? 'refdes' : 'attr';
    default: return 'line';
  }
}
// Color an item is drawn with, or null when hidden (layer off, object type off, or cell set to ×)
function itemColor(it, model = D) {
  const l = model.layers[it.L];
  if (!l || !l.vis) return null;
  if (l.pseudo) return l.color;
  return state.typeVis[it.ot] ? l.oc[it.ot] || null : null;
}
function applyDefaultStyle(l, model = D) {
  Object.assign(l, defaultLayerStyle(l, model));
  l.oc = {};
  for (const t of OBJ_TYPES) l.oc[t.k] = l.color;
  // assembly drawings: show the outlines, hide their text by default
  if (/ASSEMBLY/i.test(l.type || '')) l.oc.text = l.oc.refdes = l.oc.attr = null;
}

function layerSide(l) { return l.side || (l.pseudo ? 'none' : 'none'); }
function layerOrder(model = D) {
  const bot = view.side === 'bottom';
  const near = bot ? 'bottom' : 'top', far = bot ? 'top' : 'bottom', max = model.maxLayer;
  const rank = l => {
    if (l.pseudo) return { BOARD: 90, KEEPOUT: 92, DRILL: 95 }[l.num];
    if (l.copper) return 20 + (bot ? l.num : max - l.num);
    const sd = layerSide(l), t = (l.type || '').toUpperCase();
    const sub = t === 'SOLDER_MASK' || t === 'PASTE_MASK' ? 0 : t === 'ASSEMBLY' ? 1 : 2;
    if (sd === far) return 10 + sub;
    if (sd === near) return 60 + sub;
    return 5;
  };
  const top = model.topLayer;
  // the layer picked in the layer list is drawn above all others
  const r = l => (top != null && l.num === top ? 1000 : rank(l));
  return Object.values(model.layers).filter(l => model.byLayer[l.num]).sort((a, b) => r(a) - r(b) || String(a.num).localeCompare(String(b.num), undefined, { numeric: true }));
}

function itemPath(it) {
  if (it._p) return it._p;
  const p = new Path2D();
  if (it.t === 'circ') p.arc(it.cx, it.cy, it.r, 0, Math.PI * 2);
  else {
    const q = it.pts;
    p.moveTo(q[0], q[1]);
    for (let k = 2; k < q.length; k += 2) p.lineTo(q[k], q[k + 1]);
    if (it.closed) p.closePath();
    if (it.holes) for (const h of it.holes) {
      p.moveTo(h[0], h[1]);
      for (let k = 2; k < h.length; k += 2) p.lineTo(h[k], h[k + 1]);
      p.closePath();
    }
  }
  return (it._p = p);
}

function baseTransform(scale = 1, I = curInst) {
  const d = view.dpr, s = view.s * scale, vx = (view.flip ? -s : s) * d, vy = -s * d;
  if (!I) { ctx.setTransform(vx, 0, 0, vy, view.ox * d, view.oy * d); return; }
  ctx.setTransform(vx * I[0], vy * I[1], vx * I[2], vy * I[3], vx * I[4] / scale + view.ox * d, vy * I[5] / scale + view.oy * d);
}
// The part of a design in view, in its own units (inside the copy being drawn).
function viewBoxLocal(scale) {
  const inv = curInst && Panel.invert(curInst);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [sx, sy] of [[0, 0], [view.W, 0], [0, view.H], [view.W, view.H]]) {
    let [x, y] = s2w(sx, sy);
    if (inv) [x, y] = Panel.apply(inv, x, y);
    x /= scale; y /= scale;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  // a panel copy shows only what lies on the board: objects wholly outside its
  // box (a disclaimer below the board) are left out, as the exports leave them out
  const ob = curInst && panelOnBoardBox(scale);
  if (ob) { x0 = Math.max(x0, ob[0]); y0 = Math.max(y0, ob[1]); x1 = Math.min(x1, ob[2]); y1 = Math.min(y1, ob[3]); }
  return [x0, y0, x1, y1];
}
// The board's box (P.srcBB, the export's on-board test) in the model units of `scale`; null outside panel mode.
// ODB++ to ODB++ (route B) repeats the board step whole, off-board objects included: the preview shows them too.
function panelOnBoardBox(scale = 1) {
  if (!panelOn || !panelP || panelExportState().route === 'B') return null;
  const k = panelUnit(), t = 1e-3;
  return [(panelP.srcBB[0] - t) / k / scale, (panelP.srcBB[1] - t) / k / scale, (panelP.srcBB[2] + t) / k / scale, (panelP.srcBB[3] + t) / k / scale];
}
// Copies a design is drawn as: every panel copy for the primary design in panel mode.
const instsOf = model => (panelOn && panelInsts && model === variants.primary.model ? panelInsts : [null]);
// Designs drawn: panel mode shows only the primary design.
const sceneVariants = () => (panelOn ? shownVariants().filter(([id]) => id === 'primary') : shownVariants());

function strokeItem(it, minW) {
  ctx.lineWidth = Math.max(it.w || 0, minW);
  ctx.stroke(itemPath(it));
}
const hatchCache = {};
function hatchPattern(color, scale) {
  let pat = hatchCache[color];
  if (!pat) {
    const c = document.createElement('canvas'); c.width = c.height = 10;
    const g = c.getContext('2d');
    g.strokeStyle = color; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(0, 10); g.lineTo(10, 0); g.moveTo(-5, 5); g.lineTo(5, -5); g.moveTo(5, 15); g.lineTo(15, 5); g.stroke();
    pat = hatchCache[color] = ctx.createPattern(c, 'repeat');
  }
  // keep the hatch spacing constant on screen regardless of zoom
  const k = 1 / (view.s * view.dpr * scale);
  pat.setTransform(new DOMMatrix([view.flip ? -k : k, 0, 0, -k, 0, 0]));
  return pat;
}
function drawItem(it, color, minW, scale = 1) {
  if (it.t === 'text') return drawText(it, color, scale);
  const p = itemPath(it);
  if (it.cls === 'keepout') {
    const ga = ctx.globalAlpha;
    ctx.fillStyle = hatchPattern(color, scale); ctx.globalAlpha = ga * 0.8; ctx.fill(p, 'evenodd');
    ctx.globalAlpha = ga; ctx.strokeStyle = color; strokeItem(it, minW * 1.5);
    return;
  }
  if (it.cls === 'pourout') {
    // boundary only: the poured copper itself comes from the HATOUT items PADS exported
    ctx.save(); ctx.setLineDash([6 / (view.s * scale), 4 / (view.s * scale)]); ctx.strokeStyle = color; strokeItem(it, minW); ctx.restore();
    return;
  }
  if (it.fill) { ctx.fillStyle = color; ctx.fill(p, 'evenodd'); if (it.w * scale > 0.02 * primaryUnitScale()) { ctx.strokeStyle = color; strokeItem(it, 0); } }
  else { ctx.strokeStyle = color; strokeItem(it, minW); }
}

const HJ = { LEFT: 'left', CENTER: 'center', RIGHT: 'right' }, VJ = { UP: 1, CENTER: 0.5, DOWN: 0 };
const HJF = { left: 'right', right: 'left', center: 'center' };
const CAP = 7.16, CAP_RATIO = 0.7; // Arial 10px cap height; PADS stroke-font caps are ~0.7 x text height
function drawText(it, color, scale) {
  if (it.h * view.s * scale < 3) return;
  ctx.save();
  ctx.transform(it.m[0], it.m[1], it.m[2], it.m[3], it.m[4], it.m[5]);
  const k = it.h * CAP_RATIO / CAP;
  ctx.scale(k, -k);
  let ha = HJ[it.hj] || 'left', vf = VJ[it.vj] ?? 0; // vf: fraction of cap height the anchor sits above the baseline
  let T = ctx.getTransform();
  if (T.a * T.d - T.b * T.c < 0) { ctx.scale(-1, 1); ha = HJF[ha]; T = ctx.getTransform(); } // un-mirror text so it stays readable
  if (T.a < -1e-6 || (Math.abs(T.a) <= 1e-6 && T.b > 0)) { ctx.rotate(Math.PI); ha = HJF[ha]; vf = 1 - vf; } // keep text right-reading on screen
  ctx.textAlign = ha; ctx.textBaseline = 'alphabetic'; ctx.fillStyle = color;
  ctx.font = '10px Arial, sans-serif';
  ctx.fillText(it.str, 0, vf * CAP);
  ctx.restore();
}

const ODB_REPLACES = new Set(['pad', 'trace', 'via', 'copper']);
const pcv = document.createElement('canvas'), pctx = pcv.getContext('2d');
function odbPath(op) {
  if (op._p) return op._p;
  const p = new Path2D();
  for (const r of op.rings || [op.pts]) {
    p.moveTo(r[0], r[1]);
    for (let k = 2; k < r.length; k += 2) p.lineTo(r[k], r[k + 1]);
    if (op.rings) p.closePath();
  }
  return (op._p = p);
}
// Positive features add copper and negative ones erase it, in file order, on a scratch canvas that is then tinted
// insts: the copies to draw (see instsOf); the layer is composited once for all of them
function drawOdbLayer(ol, color, scale, insts, minW) {
  const dst = ctx;
  if (pcv.width !== cv.width || pcv.height !== cv.height) { pcv.width = cv.width; pcv.height = cv.height; }
  ctx = pctx;
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'source-over'; ctx.clearRect(0, 0, pcv.width, pcv.height);
  for (const I of insts) {
    curInst = I;
    const [vx0, vy0, vx1, vy1] = viewBoxLocal(scale);
    baseTransform(scale);
    ctx.fillStyle = ctx.strokeStyle = '#fff'; ctx.lineJoin = 'round';
    for (const op of ol.ops) {
      const b = op.bb;
      if (b[2] < vx0 || b[0] > vx1 || b[3] < vy0 || b[1] > vy1) continue;
      ctx.globalCompositeOperation = op.neg ? 'destination-out' : 'source-over';
      if (op.rings) ctx.fill(odbPath(op), 'evenodd');
      else { ctx.lineCap = op.cap; ctx.lineWidth = Math.max(op.w, minW); ctx.stroke(odbPath(op)); }
    }
  }
  curInst = null;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-in'; ctx.fillStyle = color; ctx.fillRect(0, 0, pcv.width, pcv.height);
  ctx.globalCompositeOperation = 'source-over';
  ctx = dst;
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(pcv, 0, 0); ctx.restore();
}
// insts: the copies to draw (see instsOf). Each layer is drawn for every copy
// before it is composited, so the full-canvas layer buffers are used once per
// layer, not once per copy.
function drawModel(model, opacity, insts = [null]) {
  const scale = modelScale(model);
  const targetCtx = opacity < 1 ? octx : mainCtx;
  ctx = targetCtx;
  if (ctx === octx) {
    if (ocv.width !== cv.width || ocv.height !== cv.height) { ocv.width = cv.width; ocv.height = cv.height; }
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, ocv.width, ocv.height);
  }
  const minW = 1 / (view.s * scale);
  // each copy: its transform on ctx and the part of the design in view
  const boxes = insts.map(I => { curInst = I; return viewBoxLocal(scale); });
  curInst = null;
  const forCopies = f => { for (let k = 0; k < insts.length; k++) { curInst = insts[k]; baseTransform(scale); ctx.lineCap = 'round'; ctx.lineJoin = 'round'; f(boxes[k], insts[k]); } curInst = null; };
  const far = view.side === 'bottom' ? 'top' : 'bottom';
  const hi = model === D && state.hiNets.size > 0;
  if (lcv.width !== cv.width || lcv.height !== cv.height) { lcv.width = cv.width; lcv.height = cv.height; }
  for (const l of layerOrder(model)) {
    if (!l.vis) continue;
    const baseA = state.dimFar && l.side === far ? 0.45 : 1;
    const dimA = hi && l.num !== 'DRILL' ? baseA * 0.22 : baseA;
    const list = model.byLayer[l.num];
    const bright = [];
    let used = false;
    // Gerber clear polarity (LPC) is compositing, not painting: isolate the
    // layer, erase with destination-out, then composite the result.
    if (list.some(it => it.neg)) for (const lit of hi && l.num !== 'DRILL' ? [false, true] : [false]) {
      // second pass: the lit net's copper with the clears after it, drawn bright over the dimmed layer
      if (lit && !list.some(it => !it.neg && isLit(it))) break;
      if (gcv.width !== cv.width || gcv.height !== cv.height) { gcv.width = cv.width; gcv.height = cv.height; }
      ctx = gctx;
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'source-over'; ctx.clearRect(0, 0, gcv.width, gcv.height);
      forCopies(([vx0, vy0, vx1, vy1]) => {
        for (const it of list) {
          const b = it.bb;
          if (b[2] < vx0 || b[0] > vx1 || b[3] < vy0 || b[1] > vy1) continue;
          if (it.t === 'text') continue;
          if (lit && !it.neg && !isLit(it)) continue;
          const c0 = it.neg ? (l.oc.copper || l.color) : itemColor(it, model);
          if (!c0) continue;
          ctx.globalCompositeOperation = it.neg ? 'destination-out' : 'source-over';
          drawItem(it, lit && !it.neg ? lighten(c0) : c0, minW, scale);
        }
        if (lit) { // the unlit islands of lit split pours, erased as one path (no seams between rectangles)
          const p = new Path2D();
          for (const q of unlitIslands(list)) p.rect(q.bb[0], q.bb[1], q.bb[2] - q.bb[0], q.bb[3] - q.bb[1]);
          ctx.globalCompositeOperation = 'destination-out'; ctx.fillStyle = '#000'; ctx.fill(p);
        }
        ctx.globalCompositeOperation = 'source-over';
      });
      ctx = targetCtx;
      // octx is composited later with the comparison opacity; main needs the
      // dim-far alpha here.
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = targetCtx === octx || lit ? 1 : dimA; ctx.drawImage(gcv, 0, 0); ctx.restore();
      ctx.globalAlpha = 1;
    }
    if (list.some(it => it.neg)) continue;
    if (dimA < 1) {
      ctx = lctx;
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, lcv.width, lcv.height);
      ctx.globalAlpha = 1;
    }
    // ODB++ copper is the copper exactly as exported for fabrication; in 'odb' mode it replaces the ASCII copper objects
    const odbMode = model.odbDesign ? 'odb' : state.odbMode;
    const odbL = odbMode !== 'asc' && model.odb && model.odb.layers[l.num];
    const replace = odbL && odbMode === 'odb';
    if (odbL && state.typeVis.copper && l.oc.copper) { drawOdbLayer(odbL, l.oc.copper, scale, insts, minW); used = true; }
    forCopies(([vx0, vy0, vx1, vy1], I) => {
      for (const it of list) {
        const b = it.bb;
        if (b[2] < vx0 || b[0] > vx1 || b[3] < vy0 || b[1] > vy1) continue;
        const c0 = itemColor(it, model);
        if (!c0) continue;
        if (hi && l.num !== 'DRILL' && it.net && state.hiNets.has(it.net)) { bright.push([it, lighten(c0), I]); continue; }
        if (replace && ODB_REPLACES.has(it.ot)) continue;
        drawItem(it, c0, minW, scale); used = true;
      }
    });
    if (ctx === lctx) {
      ctx = targetCtx;
      if (used) { ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = dimA; ctx.drawImage(lcv, 0, 0); ctx.restore(); }
    }
    ctx.globalAlpha = 1;
    for (const [it, col, I] of bright) { curInst = I; baseTransform(scale); ctx.lineCap = 'round'; ctx.lineJoin = 'round'; drawItem(it, col, minW, scale); }
    curInst = null;
  }
  ctx.globalAlpha = 1;
  ctx = mainCtx;
  if (targetCtx === octx) {
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = opacity; ctx.drawImage(ocv, 0, 0); ctx.restore();
  }
}

// ======================= WEBGL RENDERER =======================
// The default renderer. Each design is tessellated once into GPU buffers
// (glrender.js), so pan and zoom only change a transform. It follows
// drawModel() layer for layer; text, keepout hatches and dashed pour outlines
// stay Canvas2D and are composited in their layer's place. Canvas2D remains the
// fallback: ?renderer=2d, no WebGL2, a lost context, or any GL error.
const glcv = document.getElementById('glcv');
const ecv = document.createElement('canvas'), ectx = ecv.getContext('2d');
let glr = null;
const glBuilt = new Set();
function glDisable(why, err) {
  console.warn('WebGL renderer off (' + why + '); using Canvas2D.', err || '');
  glr = null; glcv.hidden = true;
  for (const m of glBuilt) m._gl = m._glPanel = null;
  glBuilt.clear();
  requestDraw();
}
if (!/[?&]renderer=2d\b/.test(location.search) && typeof GLR !== 'undefined') {
  try { glr = GLR.create(glcv, () => glDisable('context lost')); }
  catch (e) { glr = null; console.warn('WebGL renderer unavailable:', e); }
}
if (!glr) glcv.hidden = true;
const GL_ERASE = typeof GLR !== 'undefined' ? GLR.colorTable(() => [1, 1, 1, 1]) : null; // clear polarity: alpha erases
// A run ends wherever a fill follows strokes, to keep the file's paint order; some
// sets alternate so often that a layer needs 100+ draw calls. When every object type
// shown on a layer has the same colour that order cannot show, and the layer is drawn
// from its merged runs (split only where clear polarity changes).
const glOneColour = (l, css) => new Set(Object.keys(l.tc || {}).map(css).filter(Boolean)).size <= 1;
const glIsExtra = it => it.t === 'text' || it.cls === 'keepout' || it.cls === 'pourout';
function glGeo(model) {
  const scale = modelScale(model), pus = primaryUnitScale();
  // panel copies: a geometry of their own, without what lies wholly outside the board (see viewBoxLocal)
  const ob = instsOf(model)[0] ? panelOnBoardBox(scale) : null;
  const key = scale + '|' + pus + '|' + (ob ? ob.join(',') : ''), slot = ob ? '_glPanel' : '_gl';
  let g = model[slot];
  if (g && g.key === key && g.odb === model.odb) return g;
  if (g) glFreeGeo(g);
  const b = model.bb, t0 = performance.now();
  const outline = it => it.w * scale > 0.02 * pus;
  const on = o => !ob || !o.bb || !(o.bb[2] < ob[0] || o.bb[0] > ob[2] || o.bb[3] < ob[1] || o.bb[1] > ob[3]);
  const layers = ob ? Object.fromEntries(Object.entries(model.byLayer).map(([n, l]) => [n, l.filter(on)])) : model.byLayer;
  const odbL = model.odb ? (ob ? Object.fromEntries(Object.entries(model.odb.layers).map(([n, ol]) => [n, Object.assign({}, ol, { ops: ol.ops.filter(on) })])) : model.odb.layers) : null;
  const t = GLR.tessellate({ layers, odb: odbL, origin: [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], outline, extra: glIsExtra });
  const ext = [Infinity, Infinity, -Infinity, -Infinity], grow = bb => { if (bb[0] < ext[0]) ext[0] = bb[0]; if (bb[1] < ext[1]) ext[1] = bb[1]; if (bb[2] > ext[2]) ext[2] = bb[2]; if (bb[3] > ext[3]) ext[3] = bb[3]; };
  for (const it of model.items) if (it.bb) grow(it.bb);
  if (model.odb) for (const ol of Object.values(model.odb.layers)) for (const op of ol.ops) if (op.bb) grow(op.bb);
  g = model[slot] = { key, odb: model.odb, t, h: glr.upload(t), outline, bright: null, cache: null, extent: ext.every(Number.isFinite) ? ext : b.slice(), settle: 0, settleDue: false };
  glBuilt.add(model);
  console.log(`GPU geometry: ${t.caps.length / GLR.STRIDE} segments, ${t.tris.length / (3 * GLR.TSTRIDE)} triangles, ${(g.h.bytes / 1e6).toFixed(1)} MB in ${(performance.now() - t0).toFixed(0)} ms`);
  return g;
}
// Highlighted-net items, drawn bright over their dimmed layer (the dimmed copy
// underneath is the same shape, so it is fully covered).
function glBright(model, g) {
  const key = [...state.hiNets].join('\u0000');
  if (g.bright && g.bright.key === key) return g.bright;
  if (g.bright) glr.free(g.bright.h);
  const layers = {};
  for (const num of Object.keys(model.byLayer)) {
    if (num === 'DRILL') continue;
    // clear-polarity layers keep their clears, in order, so the lit copper is cut like the layer
    const lpc = g.t.layers[num] && g.t.layers[num].lpc;
    const list = model.byLayer[num].filter(it => isLit(it) || (lpc && it.neg));
    if (list.some(it => !it.neg)) layers[num] = list.concat(unlitIslands(list));
  }
  const t = GLR.tessellate({ layers, odb: null, origin: g.t.origin, outline: g.outline, extra: glIsExtra });
  return (g.bright = { key, t, h: glr.upload(t) });
}
function glFreeGeo(g) {
  glr.free(g.h);
  if (g.bright) glr.free(g.bright.h);
  if (g.cache) glr.freeCache(g.cache.tex);
  clearTimeout(g.settle);
}
function glFreeStale() {
  for (const m of glBuilt) {
    if (Object.values(variants).some(v => v.model === m)) continue;
    for (const slot of ['_gl', '_glPanel']) if (m[slot]) glFreeGeo(m[slot]);
    m._gl = m._glPanel = null; glBuilt.delete(m);
  }
}
// Canvas2D items of one layer, drawn on a scratch canvas and composited by the GPU.
function glExtras(items, colorOf, scale, insts, minW) {
  if (!items.length) return;
  const [w, h] = glr.size();
  if (ecv.width !== w || ecv.height !== h) { ecv.width = w; ecv.height = h; }
  const prev = ctx, prevInst = curInst;
  ctx = ectx;
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, ecv.width, ecv.height);
  let n = 0;
  for (const I of insts) {
    curInst = I;
    const [vx0, vy0, vx1, vy1] = viewBoxLocal(scale);
    baseTransform(scale); ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.globalAlpha = 1;
    for (const it of items) {
      const b = it.bb;
      if (b[2] < vx0 || b[0] > vx1 || b[3] < vy0 || b[1] > vy1) continue;
      const c = colorOf(it);
      if (!c) continue;
      drawItem(it, c, minW, scale); n++;
    }
  }
  ctx = prev; curInst = prevInst;
  if (n) glr.drawCanvas(ecv);
}
// cssS: CSS px per primary unit that minimum widths refer to (differs from
// view.s only while drawing the overview cache).
function glDrawModel(model, opacity, cache = false, cssS = view.s) {
  const scale = modelScale(model), g = glGeo(model), T = g.t;
  const d = view.dpr, s = view.s * scale, sx = (view.flip ? -s : s) * d, sy = -s * d;
  const minW = 1 / (cssS * scale);
  // world = I(scale * (q + origin)) for tessellated q; device = view(world)
  const [ox, oy] = T.origin, insts = instsOf(model);
  const viewOf = I => !I
    ? { sx, sy, rx: 0, ry: 0, tx: view.ox * d + sx * ox, ty: view.oy * d + sy * oy, ppw: s * d, minHw: minW / 2 }
    : { sx: sx * I[0], sy: sy * I[3], rx: sx * I[2], ry: sy * I[1], tx: sx * (I[0] * ox + I[2] * oy) + sx * I[4] / scale + view.ox * d, ty: sy * (I[1] * ox + I[3] * oy) + sy * I[5] / scale + view.oy * d, ppw: s * d, minHw: minW / 2 };
  const views = insts.map(viewOf);
  // draw a run list once per copy
  const each = f => { for (const v of views) { glr.setView(v); f(); } };
  const far = view.side === 'bottom' ? 'top' : 'bottom';
  const hi = model === D && state.hiNets.size > 0;
  const B = hi ? glBright(model, g) : null;
  const odbMode = model.odbDesign ? 'odb' : state.odbMode;
  const itemCol = it => itemColor(it, model);
  if (!cache) glr.beginTarget(opacity < 1);
  for (const l of layerOrder(model)) {
    if (!l.vis) continue;
    const L = T.layers[l.num];
    if (!L) continue;
    const baseA = state.dimFar && l.side === far ? 0.45 : 1;
    const dimA = hi && l.num !== 'DRILL' ? baseA * 0.22 : baseA;
    const css = ot => (l.pseudo ? l.color : state.typeVis[ot] ? l.oc[ot] || null : null);
    if (L.lpc) {
      // clear polarity: paint order matters, erase inside the isolated layer
      glr.beginLayer(true);
      const dark = GLR.colorTable(ot => { const c = css(ot); return c && glr.color(c); });
      each(() => { for (const run of glOneColour(l, css) ? L.merged : L.runs) glr.draw(g.h, run, run.neg ? GL_ERASE : dark, run.neg); });
      glExtras(L.extras, itemCol, scale, insts, minW);
      glr.endLayer(opacity < 1 ? 1 : dimA);
      const BL = B && l.num !== 'DRILL' && B.t.layers[l.num];
      if (BL) {
        glr.beginLayer(true);
        const bright = GLR.colorTable(ot => { const c = css(ot); return c && glr.color(lighten(c)); });
        each(() => { for (const run of BL.runs) glr.draw(B.h, run, run.neg ? GL_ERASE : bright, run.neg); });
        glr.endLayer(1);
      }
      continue;
    }
    // ODB++ copper replaces the ASCII copper in 'odb' mode; its negatives erase only itself
    const odbL = odbMode !== 'asc' && T.odb[l.num];
    const showOdb = odbL && state.typeVis.copper && l.oc.copper;
    const replace = odbL && odbMode === 'odb';
    glr.beginLayer(dimA < 1 || !!(showOdb && odbL.hasNeg));
    if (showOdb) {
      const copper = GLR.colorTable(ot => ot === 'odb' && glr.color(l.oc.copper));
      each(() => { for (const run of odbL.runs) glr.draw(g.h, run, run.neg ? GL_ERASE : copper, run.neg); });
    }
    const tbl = GLR.colorTable(ot => { if (replace && ODB_REPLACES.has(ot)) return null; const c = css(ot); return c && glr.color(c); });
    const oneColour = glOneColour(l, ot => !(replace && ODB_REPLACES.has(ot)) && css(ot));
    each(() => { for (const run of oneColour ? L.merged : L.runs) glr.draw(g.h, run, tbl, false); });
    glExtras(replace ? L.extras.filter(it => !ODB_REPLACES.has(it.ot)) : L.extras, itemCol, scale, insts, minW);
    glr.endLayer(dimA);
    const BL = B && l.num !== 'DRILL' && B.t.layers[l.num];
    if (BL) {
      glr.beginLayer(false);
      const bright = GLR.colorTable(ot => { const c = css(ot); return c && glr.color(lighten(c)); });
      each(() => { for (const run of oneColour ? BL.merged : BL.runs) glr.draw(B.h, run, bright, false); });
      glExtras(BL.extras, it => { const c = itemCol(it); return c && lighten(c); }, scale, insts, minW);
    }
  }
  if (!cache) glr.endTarget(opacity);
}

// Overview cache. A large design zoomed out puts every segment on screen, and
// the GPU's cost per tiny primitive then dominates (~40-80 ns each on an
// integrated GPU). Such views draw the whole design once into a mipmapped
// texture at 2x the screen resolution and show that texture while panning or
// zooming nearby (one quad per frame). It is redrawn when anything styling it
// changes, and 150 ms after zooming leaves the sharp band. Zoomed in further
// than a texture allows, the direct path is used; most segments are then off
// screen, which is cheap.
const GL_CACHE_MIN = 60000; // segments + triangles from which the cache is used
// Extent the overview cache covers: the design, or the whole panel.
const cacheExtent = (model, g) => (instsOf(model)[0] ? panelWorldBB() : g.extent);
function glStyleKey(model, opacity) {
  const ls = layerOrder(model).map(l => l.num + ':' + (l.vis ? 1 : 0) + ':' + l.color + ':' + (l.vis ? JSON.stringify(l.oc) : '')).join('|');
  return [ls, JSON.stringify(state.typeVis), state.dimFar, view.side, view.flip, model === D ? [...state.hiNets].join('\u0000') : '', model.odbDesign ? 'odb' : state.odbMode, opacity < 1, instsOf(model)[0] ? JSON.stringify(panelInsts) : ''].join('#');
}
function glBuildCache(model, g, s, key, opacity) {
  const scale = modelScale(model), [x0, y0, x1, y1] = cacheExtent(model, g), m = 4;
  const cw = Math.ceil((x1 - x0) * s * scale + 2 * m), ch = Math.ceil((y1 - y0) * s * scale + 2 * m);
  const ox = view.flip ? m + x1 * s * scale : m - x0 * s * scale, oy = m + y1 * s * scale;
  const tex = glr.cacheBegin(g.cache && g.cache.tex, cw, ch);
  const saved = { s: view.s, ox: view.ox, oy: view.oy, dpr: view.dpr, W: view.W, H: view.H };
  Object.assign(view, { s, ox, oy, dpr: 1, W: cw, H: ch });
  try { glDrawModel(model, opacity, true, saved.s); }
  finally { Object.assign(view, saved); glr.cacheEnd(tex); }
  return { tex, s, ox, oy, cw, ch, key, dpr: saved.dpr };
}
function glDrawModelCached(model, opacity) {
  const g = glGeo(model);
  if ((g.t.caps.length / GLR.STRIDE + g.t.tris.length / (3 * GLR.TSTRIDE)) * instsOf(model).length < GL_CACHE_MIN) return glDrawModel(model, opacity);
  const scale = modelScale(model), d = view.dpr, key = glStyleKey(model, opacity);
  const want = view.s * d * 2; // cache texels per primary unit: 2x supersampled
  const [x0, y0, x1, y1] = cacheExtent(model, g);
  const fits = Math.max(x1 - x0, y1 - y0) * want * scale + 8 <= glr.maxTexture;
  let c = g.cache;
  const valid = c && c.key === key && c.dpr === d, ratio = c ? want / c.s : 0;
  const usable = valid && ratio > 0.35 && ratio < 2, sharp = valid && ratio > 0.7 && ratio < 1.4;
  if (!usable || (g.settleDue && !sharp)) {
    g.settleDue = false;
    if (!fits) return glDrawModel(model, opacity);
    c = g.cache = glBuildCache(model, g, want, key, opacity);
  } else if (!sharp) {
    clearTimeout(g.settle);
    g.settle = setTimeout(() => { g.settleDue = true; requestDraw(); }, 150);
  }
  // cache texel -> screen device px: same transform family, scaled by f
  const f = view.s * d / c.s, tx = view.ox * d - c.ox * f, ty = view.oy * d - c.oy * f;
  glr.drawCache(c.tex, tx, ty, tx + c.cw * f, ty + c.ch * f, opacity);
}
function glDraw() {
  glr.frame(cv.width, cv.height, state.bg);
  glFreeStale();
  if (!D) return;
  for (const [id, v] of sceneVariants()) glDrawModelCached(v.model, id === 'comparison' ? state.comparisonOpacity : 1);
}

function draw() {
  ctx = mainCtx;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  let gpu = false;
  if (glr) {
    try { glDraw(); gpu = true; }
    catch (e) { ctx = mainCtx; glDisable('render error', e); }
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (gpu) ctx.clearRect(0, 0, cv.width, cv.height);
  else { ctx.fillStyle = state.bg; ctx.fillRect(0, 0, cv.width, cv.height); }
  if (!D) return;
  if (!gpu) for (const [id, v] of sceneVariants()) drawModel(v.model, id === 'comparison' ? state.comparisonOpacity : 1, instsOf(v.model));
  curInst = null;
  if (panelOn) drawPanelOverlay();
  // the selection is shown in the copy it was picked in
  curInst = panelOn && panelInsts ? panelInsts[state.selInst] || panelInsts[0] : null;
  baseTransform();
  const minW = 1 / view.s;
  // selection overlay
  ctx.strokeStyle = state.selColor;
  ctx.lineWidth = 1.5 * minW;
  if (activeVisible() && state.selPart && D.parts[state.selPart]) {
    const p = D.parts[state.selPart];
    for (const it of p.items) if (it.t !== 'text' && itemColor(it)) ctx.stroke(itemPath(it));
    if (p.bb) { ctx.setLineDash([4 * minW, 3 * minW]); ctx.strokeRect(p.bb[0], p.bb[1], p.bb[2] - p.bb[0], p.bb[3] - p.bb[1]); ctx.setLineDash([]); }
  }
  if (activeVisible() && state.selItem && state.selItem.t !== 'text' && !state.selNet) { ctx.lineWidth = 2 * minW; ctx.strokeStyle = '#00ffff'; ctx.stroke(itemPath(state.selItem)); }
  curInst = null; baseTransform();
  // measurement overlay
  if (state.measure) drawMeasureOverlay();
}

function lighten(hex) {
  const n = parseInt(hex.slice(1), 16);
  const f = c => Math.round(c + (255 - c) * 0.45);
  return 'rgb(' + f(n >> 16) + ',' + f((n >> 8) & 255) + ',' + f(n & 255) + ')';
}

function fmt(v, d = 3) { return String(parseFloat((+v).toFixed(d)) || 0); }

// ---------- hit testing ----------
function distSeg(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1, L2 = dx * dx + dy * dy;
  let t = L2 ? ((px - x1) * dx + (py - y1) * dy) / L2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(px - x1 - t * dx, py - y1 - t * dy);
}
function inPoly(p, x, y) {
  let ins = false;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    const xi = p[i], yi = p[i + 1], xj = p[j], yj = p[j + 1];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) ins = !ins;
  }
  return ins;
}
function hitItem(it, x, y, tol) {
  const b = it.bb;
  if (x < b[0] - tol || x > b[2] + tol || y < b[1] - tol || y > b[3] + tol || it.t === 'text') return false;
  if (it.t === 'circ') { const d = Math.hypot(x - it.cx, y - it.cy); return it.fill ? d <= it.r + tol : Math.abs(d - it.r) <= it.w / 2 + tol; }
  const p = it.pts, n = p.length;
  if ((it.fill || it.cls === 'pourout') && it.closed !== false && inPoly(p, x, y) && !(it.holes && it.holes.some(h => inPoly(h, x, y)))) return true;
  const hw = (it.w || 0) / 2 + tol;
  for (let k = 0; k + 3 < n; k += 2) if (distSeg(x, y, p[k], p[k + 1], p[k + 2], p[k + 3]) <= hw) return true;
  if (it.closed && n >= 4 && distSeg(x, y, p[n - 2], p[n - 1], p[0], p[1]) <= hw) return true;
  return false;
}
// ---------- spatial index ----------
// A uniform grid over item bounding boxes, built on first use and kept with the
// model (byLayer does not change after installModel). A click, a measure hover or
// a snap then looks only at the items near the cursor, not every item of every
// layer: a large board took ~10 ms per mouse event without it.
function hitGrid(M) {
  if (M._grid) return M._grid;
  const keys = Object.keys(M.byLayer), all = [], lay = [];
  keys.forEach((k, ki) => { for (const it of M.byLayer[k]) if (it.t !== 'text' && it.bb) { all.push(it); lay.push(ki); } });
  const b = M.bb, w = Math.max(b[2] - b[0], 1e-9), h = Math.max(b[3] - b[1], 1e-9);
  const cs = Math.sqrt(w * h / Math.min(Math.max(all.length / 2, 16), 1 << 20));
  const nx = Math.max(1, Math.ceil(w / cs)), ny = Math.max(1, Math.ceil(h / cs));
  const cx = v => Math.min(nx - 1, Math.max(0, Math.floor((v - b[0]) / cs)));
  const cy = v => Math.min(ny - 1, Math.max(0, Math.floor((v - b[1]) / cs)));
  // Items spanning many cells (pours, outlines, planes) go in one list checked every time.
  const BIG = 64, start = new Int32Array(nx * ny + 1), big = [], span = new Int32Array(all.length * 4);
  all.forEach((it, i) => {
    const bb = it.bb;
    if (!bb.every(Number.isFinite)) { big.push(i); span[i * 4] = -1; return; }
    const x0 = cx(bb[0]), x1 = cx(bb[2]), y0 = cy(bb[1]), y1 = cy(bb[3]);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > BIG) { big.push(i); span[i * 4] = -1; return; }
    span.set([x0, x1, y0, y1], i * 4);
    for (let gy = y0; gy <= y1; gy++) for (let gx = x0; gx <= x1; gx++) start[gy * nx + gx + 1]++;
  });
  for (let c = 0; c < nx * ny; c++) start[c + 1] += start[c];
  const ids = new Int32Array(start[nx * ny]), fill = start.slice(0, nx * ny);
  all.forEach((it, i) => {
    if (span[i * 4] < 0) return;
    const x0 = span[i * 4], x1 = span[i * 4 + 1], y0 = span[i * 4 + 2], y1 = span[i * 4 + 3];
    for (let gy = y0; gy <= y1; gy++) for (let gx = x0; gx <= x1; gx++) ids[fill[gy * nx + gx]++] = i;
  });
  const ki = new Map(keys.map((k, i) => [k, i]));
  return (M._grid = { keys, ki, all, lay, nx, ny, cx, cy, start, ids, big, seen: new Uint32Array(all.length), stamp: 0 });
}
// The non-text items whose bounding box is within t of (x, y), on visible layers, as
// [item, index in order] in the order a full scan of order/byLayer would visit them.
function nearItems(M, x, y, t, order) {
  const G = hitGrid(M), pos = new Int32Array(G.keys.length).fill(-1);
  order.forEach((l, li) => { if (l.vis) { const k = G.ki.get(String(l.num)); if (k != null) pos[k] = li; } });
  if (++G.stamp === 0xffffffff) { G.seen.fill(0); G.stamp = 1; }
  const st = G.stamp, seen = G.seen, out = [];
  const take = i => {
    if (seen[i] === st) return; seen[i] = st;
    if (pos[G.lay[i]] < 0) return;
    const b = G.all[i].bb;
    if (x < b[0] - t || x > b[2] + t || y < b[1] - t || y > b[3] + t) return;
    out.push(i);
  };
  const x0 = G.cx(x - t), x1 = G.cx(x + t), y0 = G.cy(y - t), y1 = G.cy(y + t);
  for (let gy = y0; gy <= y1; gy++) for (let gx = x0; gx <= x1; gx++) {
    const c = gy * G.nx + gx;
    for (let j = G.start[c], e = G.start[c + 1]; j < e; j++) take(G.ids[j]);
  }
  for (const i of G.big) take(i);
  out.sort((a, b) => pos[G.lay[a]] - pos[G.lay[b]] || a - b);
  return out.map(i => [G.all[i], pos[G.lay[i]]]);
}

// A pour that clear objects cut into islands of different nets (a split
// plane, from Gerber.deriveNets) has islands instead of one net.
function islandNet(it, x, y) {
  let best = null, bd = Infinity;
  for (const isl of it.islands) {
    const R = isl.rects;
    for (let k = 0; k < R.length; k += 4) {
      const d = Math.max(R[k] - x, x - R[k + 2], R[k + 1] - y, y - R[k + 3]);
      if (d < bd) { bd = d; best = isl.net; if (d <= 0) return best; }
    }
  }
  return best;
}
const itemNet = (it, x, y) => it.net || (it.islands ? islandNet(it, x, y) : undefined);
const isLit = it => it.net ? state.hiNets.has(it.net) : !!(it.islands && it.islands.some(i => state.hiNets.has(i.net)));
// The unlit islands of the lit split pours in list, as clear rectangles: drawn
// after the pour, they leave only its lit islands.
function unlitIslands(list) {
  const out = [];
  for (const it of list) if (it.islands && isLit(it)) for (const isl of it.islands) {
    if (state.hiNets.has(isl.net)) continue;
    const R = isl.rects;
    for (let k = 0; k < R.length; k += 4) out.push({ t: 'poly', L: it.L, pts: [R[k], R[k + 1], R[k + 2], R[k + 1], R[k + 2], R[k + 3], R[k], R[k + 3]], w: 0, closed: true, fill: true, neg: true, cls: it.cls, ot: it.ot, bb: [R[k], R[k + 1], R[k + 2], R[k + 3]] });
  }
  return out;
}
const RANK = { via: 0, pad: 1, drill: 1, trace: 2, copper: 3, outline: 4, line: 5, board: 6, pour: 7, pourout: 8, void: 8 };
// x, y are in active-layout units; the tested design may use other units
function hitTest(x, y, id = activeVariant) {
  if (!variantShown(id)) return null;
  const M = variants[id].model, sc = modelScale(M);
  x /= sc; y /= sc;
  const tol = 3 / (view.s * sc);
  let best = null, bestKey = null;
  for (const [it, li] of nearItems(M, x, y, tol, layerOrder(M))) {
    if (!itemColor(it, M) || !hitItem(it, x, y, tol)) continue;
    const key = [RANK[it.cls] ?? 5, -li];
    if (!best || key[0] < bestKey[0] || (key[0] === bestKey[0] && key[1] < bestKey[1])) { best = it; bestKey = key; }
  }
  // part body (inside its bounding box) beats generic outlines / pours
  if (!best || bestKey[0] >= 4) {
    let bp = null, area = Infinity;
    for (const p of Object.values(M.parts)) {
      const b = p.bb;
      if (!b || x < b[0] || x > b[2] || y < b[1] || y > b[3]) continue;
      if (!p.items.some(it => itemColor(it, M))) continue;
      const a = (b[2] - b[0]) * (b[3] - b[1]);
      if (a < area) { area = a; bp = p; }
    }
    if (bp) return { part: bp };
  }
  return best ? { item: best, net: itemNet(best, x, y) } : null;
}

// ---------- measurement geometry ----------
// A shape is a set of capsules (segment + radius) plus filled polygons, scaled by k (model units -> mm).
const clamp01 = t => t < 0 ? 0 : t > 1 ? 1 : t;
// Closest points between segments P1Q1 and P2Q2 (Ericson, Real-Time Collision Detection 5.1.9)
function closestSegSeg(p1x, p1y, q1x, q1y, p2x, p2y, q2x, q2y) {
  const d1x = q1x - p1x, d1y = q1y - p1y, d2x = q2x - p2x, d2y = q2y - p2y, rx = p1x - p2x, ry = p1y - p2y;
  const a = d1x * d1x + d1y * d1y, e = d2x * d2x + d2y * d2y, f = d2x * rx + d2y * ry, EPS = 1e-18;
  let s = 0, t = 0;
  if (a <= EPS && e <= EPS) { s = t = 0; }
  else if (a <= EPS) { t = clamp01(f / e); }
  else {
    const c = d1x * rx + d1y * ry;
    if (e <= EPS) { s = clamp01(-c / a); }
    else {
      const b = d1x * d2x + d1y * d2y, den = a * e - b * b;
      s = den > EPS ? clamp01((b * f - c * e) / den) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = clamp01(-c / a); } else if (t > 1) { t = 1; s = clamp01((b - c) / a); }
    }
  }
  const c1x = p1x + d1x * s, c1y = p1y + d1y * s, c2x = p2x + d2x * t, c2y = p2y + d2y * t;
  return [c1x, c1y, c2x, c2y, Math.hypot(c2x - c1x, c2y - c1y)];
}
function polyCentroid(p) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    const cr = p[j] * p[i + 1] - p[i] * p[j + 1];
    a += cr; cx += (p[j] + p[i]) * cr; cy += (p[j + 1] + p[i + 1]) * cr;
  }
  if (Math.abs(a) < 1e-12) { let sx = 0, sy = 0; for (let i = 0; i < p.length; i += 2) { sx += p[i]; sy += p[i + 1]; } return [sx * 2 / p.length, sy * 2 / p.length]; }
  return [cx / (3 * a), cy / (3 * a)];
}
const newShape = () => ({ caps: [], polys: [] });
function addCap(S, x1, y1, x2, y2, r) {
  S.caps.push([x1, y1, x2, y2, r, Math.min(x1, x2) - r, Math.min(y1, y2) - r, Math.max(x1, x2) + r, Math.max(y1, y2) + r]);
}
function addPoly(S, pts) {
  let b = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pts.length; i += 2) { b[0] = Math.min(b[0], pts[i]); b[1] = Math.min(b[1], pts[i + 1]); b[2] = Math.max(b[2], pts[i]); b[3] = Math.max(b[3], pts[i + 1]); }
  S.polys.push({ pts, bb: b });
}
const itemFilled = it => (it.fill || it.cls === 'pourout') && it.closed !== false;
// Copper/graphics outline of an item, including its line width
function itemEdgeShape(it, k = 1, S = newShape()) {
  if (it.t === 'text') return S;
  if (it.t === 'circ') {
    const cx = it.cx * k, cy = it.cy * k, w = (it.w || 0) * k, r = it.r * k;
    if (it.fill) addCap(S, cx, cy, cx, cy, r + w / 2);
    else for (let i = 0, N = 72; i < N; i++) {
      const a1 = i / N * 2 * Math.PI, a2 = (i + 1) / N * 2 * Math.PI;
      addCap(S, cx + r * Math.cos(a1), cy + r * Math.sin(a1), cx + r * Math.cos(a2), cy + r * Math.sin(a2), w / 2);
    }
    return S;
  }
  const p = it.pts, n = p.length, hw = (it.w || 0) * k / 2, filled = itemFilled(it);
  if (n === 2) addCap(S, p[0] * k, p[1] * k, p[0] * k, p[1] * k, hw);
  for (let i = 0; i + 3 < n; i += 2) addCap(S, p[i] * k, p[i + 1] * k, p[i + 2] * k, p[i + 3] * k, hw);
  if ((it.closed || filled) && n >= 6) addCap(S, p[n - 2] * k, p[n - 1] * k, p[0] * k, p[1] * k, hw);
  if (filled && n >= 6) addPoly(S, p.map(v => v * k));
  return S;
}
// Center of an item: pad/via/circle center, area centroid of closed shapes, centerline of open lines/traces
function itemCenterShape(it, k = 1, S = newShape()) {
  if (it.t === 'text') return S;
  let c = null;
  if (it.cls === 'pad' && it.wx != null) c = [it.wx, it.wy];
  else if (it.t === 'circ') c = [it.cx, it.cy];
  else if ((it.closed || itemFilled(it)) && it.pts.length >= 6) c = polyCentroid(it.pts);
  if (c) { addCap(S, c[0] * k, c[1] * k, c[0] * k, c[1] * k, 0); return S; }
  const p = it.pts;
  if (p.length === 2) addCap(S, p[0] * k, p[1] * k, p[0] * k, p[1] * k, 0);
  for (let i = 0; i + 3 < p.length; i += 2) addCap(S, p[i] * k, p[i + 1] * k, p[i + 2] * k, p[i + 3] * k, 0);
  return S;
}
// Closest approach between two shapes: d = gap (negative or overlap=true when they touch / overlap),
// A = point on S, B = point on T
function shapeDist(S, T) {
  const best = { d: Infinity, A: null, B: null, overlap: false };
  for (const a of S.caps) for (const b of T.caps) {
    const gx = Math.max(0, b[5] - a[7], a[5] - b[7]), gy = Math.max(0, b[6] - a[8], a[6] - b[8]);
    if (best.A && Math.hypot(gx, gy) > best.d) continue;
    const c = closestSegSeg(a[0], a[1], a[2], a[3], b[0], b[1], b[2], b[3]);
    const d = c[4] - a[4] - b[4];
    if (d >= best.d) continue;
    const L = c[4], ux = L > 1e-12 ? (c[2] - c[0]) / L : 0, uy = L > 1e-12 ? (c[3] - c[1]) / L : 0;
    best.d = d; best.A = [c[0] + ux * a[4], c[1] + uy * a[4]]; best.B = [c[2] - ux * b[4], c[3] - uy * b[4]];
  }
  if (best.d < -1e-9) best.overlap = true;
  // one shape completely inside the filled area of the other
  const inside = (P, Q) => Q.caps.some(c => P.polys.some(({ pts, bb }) => c[0] >= bb[0] && c[0] <= bb[2] && c[1] >= bb[1] && c[1] <= bb[3] && inPoly(pts, c[0], c[1])));
  if (!best.overlap && best.A && (inside(S, T) || inside(T, S))) best.overlap = true;
  return best;
}
// ======================= UI =======================
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const natCmp = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
let curTab = 'parts', XREF = null;

function setActiveVariant(id) {
  const v = variants[id];
  if (!v.model) return;
  if (D) view.s *= unitMM(v.model.units) / unitMM(D.units);
  activeVariant = id; D = v.model; SCH = v.sch;
  clearSel();
  $('stPos').textContent = 'x: –  y: –';
  $('stZoom').textContent = `zoom ${view.s.toFixed(1)} px/${D.unit}`;
  syncLayerChecks(); buildSearchList(); computeXref(); updateFileNames(); updateVariantControls(); renderList();
}
function updateVariantControls() {
  for (const [id, v] of Object.entries(variants)) {
    const label = id === 'primary' ? 'Primary' : 'Comparison';
    const cb = $(id === 'primary' ? 'showPrimary' : 'showComparison');
    cb.checked = v.visible; cb.disabled = !v.model;
    const name = $(id + 'Name');
    name.textContent = label + (v.files.layout ? ': ' + v.files.layout : ' (not loaded)');
    name.title = name.textContent;
  }
  const compared = !!variants.comparison.model;
  $('btnCompare').disabled = !variants.primary.model;
  $('btnCloseAll').disabled = !tabsHaveDesign();
  $('btn3d').disabled = !variants.primary.model || panelOn;
  $('btnPanel').disabled = !variants.primary.model;
  $('btnCompare').textContent = compared ? 'Replace comparison design...' : 'Add comparison design...';
  $('comparisonRow').hidden = $('comparisonTools').hidden = $('variantEditor').hidden = !compared;
  if (compared) $('compareSection').open = true; // keep the opacity / remove controls in reach
  $('activeVariant').value = activeVariant;
  $('comparisonOpacity').value = Math.round(state.comparisonOpacity * 100);
  $('comparisonOpacityValue').textContent = Math.round(state.comparisonOpacity * 100) + '%';
  $('dcHeading').textContent = 'Display Colors Setup' + (compared ? ' - ' + (activeVariant === 'primary' ? 'Primary' : 'Comparison') : '');
  buildLayerPanel();
}
function loadLayoutText(text, name, target = 'primary') {
  const t0 = performance.now();
  installModel(buildModel(parseLayout(text)), name, target, t0);
  variants[target].source = { kind: 'pads', name, text };
  saveSession();
}
// Per-layer display state, used to keep the user's colors/visibility when an
// additive Gerber drop rebuilds the design. Keys are lower-cased because a
// folder drop lower-cases its relative paths (the documentation layer takes
// its name from the filename).
function modelStyleConfig(model) {
  const layers = {};
  for (const l of Object.values(model.layers))
    layers[String(layerKey(l)).toLowerCase()] = { vis: !!(l.vis2d !== undefined ? l.vis2d : l.vis), color: l.color, oc: l.oc && !l.pseudo ? Object.assign({}, l.oc) : undefined };
  return layers;
}
function applyStyleConfig(model, keep) {
  for (const l of Object.values(model.layers)) {
    const s = keep[String(layerKey(l)).toLowerCase()];
    if (!s) continue;
    l.vis = s.vis;
    if (s.color) l.color = s.color;
    if (s.oc && l.oc) Object.assign(l.oc, s.oc);
  }
}
// Shows a built design model (PADS layout, ODB++ job or Gerber set) as the
// primary or comparison design. opts.preserveView keeps the current zoom/pan;
// opts.keepStyling keeps layer colors and visibility across a rebuild.
// The pure half of installing a design: sorting objects into their layers,
// object-type bookkeeping and the default/saved layer styling. It touches no
// live globals, so a tab restore can prepare a model in the background without
// disturbing the design on screen. installModel calls it for the live workspace.
function prepareDesignModel(model, target, opts = {}) {
  if (!model.items.length || !model.bb || !model.bb.every(Number.isFinite)) throw new Error('No valid drawable layout geometry found.');
  model.comparison = target === 'comparison';
  model.byLayer = {};
  for (const it of model.items) (model.byLayer[it.L] || (model.byLayer[it.L] = [])).push(it);
  const under = it => it.cls === 'pourout' || it.cls === 'pour' ? 0 : 1; // pours below traces/pads of the same layer
  for (const list of Object.values(model.byLayer)) list.sort((a, b) => under(a) - under(b));
  for (const it of model.items) {
    it.ot = objType(it);
    const l = model.layers[it.L]; l.tc = l.tc || {}; l.tc[it.ot] = (l.tc[it.ot] || 0) + 1;
  }
  for (const l of Object.values(model.layers)) applyDefaultStyle(l, model);
  const saved = loadSavedColors(target);
  // A background tab must not change the shared display preferences (type
  // visibility, background) that belong to the design on screen.
  if (saved) applyColorConfig(saved, model, opts.globalStyle !== false && target === 'primary');
  if (opts.keepStyling && opts.previous) applyStyleConfig(model, modelStyleConfig(opts.previous));
  return model;
}
function installModel(model, name, target, t0 = performance.now(), opts = {}) {
  const previous = variants[target].model;
  // A rebuild of the same board (a layer deleted or added) changes the panel
  // settings key; remember the old one so the board keeps its panel.
  const panelKeyBefore = target === 'primary' && opts.keepStyling && previous ? panelDesignKey() : null;
  prepareDesignModel(model, target, Object.assign({}, opts, { previous }));
  const v = variants[target];
  v.model = model; v.files.layout = name; v.visible = true; v.gerberSources = opts.gerberSources || null;
  invalidateTestpointReport();
  // build the hit-test grid while idle, so the first click or hover does not pay for it
  (window.requestIdleCallback || (f => setTimeout(f, 200)))(() => { if (variants[target].model === model) hitGrid(model); }, { timeout: 2000 });
  console.log(`Loaded ${target} ${name}: ${model.items.length} items, ${Object.keys(model.parts).length} parts, ${Object.keys(model.nets).length} nets in ${(performance.now() - t0).toFixed(0)} ms`);
  $('drop').style.display = 'none';
  if (target === 'primary' || activeVariant === target || !D) setActiveVariant(target);
  else { updateFileNames(); updateVariantControls(); renderList(); }
  if (opts.preserveView) requestDraw(); else fit();
  if (target === 'primary') { if (panelKeyBefore) carryPanelSettings(panelKeyBefore); notify3D(); }
}
function loadSchematicText(text, name, target = 'primary') {
  const v = variants[target];
  v.sch = parseSchematic(text); v.files.sch = name;
  v.schSource = { name, text };
  saveSession();
  if (target === activeVariant) {
    SCH = v.sch; computeXref(); renderList();
    if (state.selPart) showPart(state.selPart);
  }
  updateFileNames();
}
function updateFileNames() {
  const names = [], compared = !!variants.comparison.model;
  for (const [id, v] of Object.entries(variants)) {
    const label = id === 'primary' ? (compared ? 'Primary' : 'Design') : 'Comparison';
    if (v.files.layout) names.push(label + ': ' + v.files.layout);
    if (v.model && v.model.odbName && !v.model.odbDesign) names.push((compared ? label + ' ODB++' : 'ODB++') + ': ' + v.model.odbName);
    if (v.files.sch) names.push((compared ? label + ' schematic' : 'Schematic') + ': ' + v.files.sch);
  }
  $('fileNames').textContent = names.join('  |  ') || 'No file loaded';
  $('fileNames').title = $('fileNames').textContent;
  updateTabBar();
  // the copper source choice only applies to a PADS layout with its ODB++ export; an ODB++ design always shows the exported copper
  $('odbMode').hidden = !Object.values(variants).some(v => v.model && v.model.odb && !v.model.odbDesign);
}
// Drag-and-drop folder: read the text files an import can use (Gerber layers,
// drill files, job files, and ODB++ matrix/step data).
async function readImportFolder(dir) {
  const files = new Map(), entries = [];
  const walk = async d => {
    const reader = d.createReader();
    for (let batch; (batch = await new Promise((ok, ko) => reader.readEntries(ok, ko))).length;)
      for (const e of batch) if (e.isDirectory) await walk(e); else entries.push(e);
  };
  await walk(dir);
  const wanted = /\.(gbr|ger|gbx|gtl|gbl|gts|gbs|gto|gbo|gtp|gbp|gko|gm\d+|pho|art|gdo|gbrjob|drl|drd|xln|exc|nc|ncd|tap|npt|asc|txt)$/i;
  const odbPath = /(^|\/)matrix\/matrix$|\/steps\/[^/]+\/(profile|eda\/data|layers\/[^/]+\/components)$|\/features(\.z)?$/;
  // CAM tools use many other extensions (.plc, .sst, .lgr, .top, .ph1...):
  // read any other small file that is not plainly a document or an image,
  // and let the content say whether it is Gerber or Excellon.
  const notCam = /\.(pdf|png|jpe?g|gif|bmp|tiff?|svg|webp|zip|7z|rar|tgz|gz|tar|docx?|xlsx?|pptx?|odt|ods|csv|html?|xml|json|exe|dll|bin|step|stp|wrl|iges?|dxf|dwg|pcbdoc|schdoc|kicad_\w+|brd|sch|lib|log|bak)$/i;
  // an ODB++ job is kept whole (stephdr, tools, symbols, misc…), byte for byte, so a panel export can copy it
  const odbRoots = entries.map(e => e.fullPath.replace(/^\//, '').toLowerCase()).filter(p => /(^|\/)matrix\/matrix$/.test(p)).map(p => p.slice(0, -'matrix/matrix'.length));
  const latin = new TextDecoder('latin1');
  for (const e of entries) {
    const p = e.fullPath.replace(/^\//, '').toLowerCase();
    if (odbRoots.some(r => p.startsWith(r) && /^(matrix|steps|symbols|misc|fonts|wheels|input|user|ext)\//.test(p.slice(r.length)))) {
      const file = await new Promise((ok, ko) => e.file(ok, ko));
      if (file.size <= 64 << 20) files.set(p, latin.decode(await file.arrayBuffer()));
      continue;
    }
    const known = wanted.test(p) || odbPath.test(p);
    if (!known && (notCam.test(p) || p.includes('/matrix/') || p.includes('/steps/'))) continue;
    const file = await new Promise((ok, ko) => e.file(ok, ko));
    if (!known && file.size > 64 << 20) continue;
    const text = await file.text();
    if (!known && !Gerber.isGerber(text) && !Gerber.isExcellon(text)) continue;
    files.set(p, text);
  }
  return files;
}
const isArchiveName = name => Archive.isArchiveName(name);
const hasOdbMatrix = files => [...files.keys()].some(p => p.endsWith('matrix/matrix'));
const isGerberPackage = files => [...files].some(([name, text]) => typeof text === 'string' && (Gerber.isGerber(text) || Gerber.isExcellon(text) || Gerber.isJob(name, text)));
const gerberEntries = files => [...files].map(([name, text]) => ({ name, text }));
// Keep an "N files" label in sync when files are added to an open selection.
function mergeSetLabel(label, entries) {
  const m = /^(.*) \(\d+ files?\)$/.exec(label || '');
  return m ? m[1] + ' (' + entries.length + (entries.length === 1 ? ' file)' : ' files)') : (label || gerberSetLabel(entries));
}
// Additive Gerber import: keep the layers already on screen, replace a file
// that has the same basename (a re-drop acts as an update) and append the rest.
const sourceBase = name => String(name || '').replace(/\\/g, '/').split('/').pop().toLowerCase();
function mergeGerberEntries(existing, added) {
  const replaced = new Set(added.map(e => sourceBase(e.name)));
  return existing.filter(e => !replaced.has(sourceBase(e.name))).concat(added);
}
// An archive (.zip, .7z, .rar, .tar, .tgz, .tar.bz2, .tar.xz, ...) -> Map(lower-case
// path -> latin-1 text); ODB++ and Gerber packages share the same container
// formats. archive.js reads plain zip/tar/gzip itself and hands the rest to
// libarchive (WebAssembly in a worker), which is loaded on first use.
async function readArchiveText(buf, name) {
  const files = await Archive.read(new Uint8Array(buf), name, { external: libarchiveExtract });
  if (!files.size) throw new Error('The archive is empty.');
  return Archive.asText(files);
}
let libarchive = null;
async function libarchiveExtract(u8, name) {
  // The worker's failures (a blocked or missing .wasm) never settle the
  // library's own promises, so they are raced against the worker's error event.
  let failed;
  const failure = new Promise((_, ko) => { failed = ko; });
  libarchive = libarchive || import('./vendor/libarchive/libarchive.js?v=2.0.2').then(m => m.Archive)
    .catch(e => { libarchive = null; throw new Error('The archive reader failed to load (' + e.message + ').'); });
  const Lib = await libarchive;
  Lib.init({
    getWorker: () => {
      const w = new Worker(new URL('vendor/libarchive/worker-bundle.js', document.baseURI), { type: 'module' });
      w.addEventListener('error', e => failed(new Error('The archive reader stopped' + (e.message ? ': ' + e.message : '.'))));
      return w;
    },
  });
  // Starting takes well under a second; a worker that never reports ready
  // (its .wasm refused) would otherwise leave the import waiting for ever.
  const slow = setTimeout(() => failed(new Error('The archive reader did not start.')), 30000);
  const archive = await Promise.race([Lib.open(new File([u8], name || 'archive')), failure]).finally(() => clearTimeout(slow));
  try {
    const run = p => Promise.race([p, failure]);
    const locked = await run(archive.hasEncryptedData());
    if (locked) {
      const pw = prompt(name + ' is password-protected. Password:');
      if (pw === null) throw new Error('No password given.');
      await run(archive.usePassword(pw));
    }
    let tree;
    try { tree = await run(archive.extractFiles()); }
    catch (e) {
      if (!locked) throw e;
      // libarchive decrypts zip (ZipCrypto, AES) but not RAR or 7z encryption
      const k = Archive.kind(u8);
      throw new Error(k === 'zip' ? 'Wrong password (' + e.message + ').' : 'Encrypted ' + (k || 'archive') + ' files cannot be opened here: unpack it first, or send it as an encrypted zip (' + e.message + ').');
    }
    const out = new Map();
    const walk = async (node, dir) => {
      for (const [k, v] of Object.entries(node)) {
        if (v instanceof File) out.set(dir + k, new Uint8Array(await v.arrayBuffer()));
        else if (v && typeof v === 'object') await walk(v, dir + k + '/');
      }
    };
    await walk(tree, '');
    return out;
  } finally { archive.close(); }
}
function gerberSetLabel(entries) {
  if (entries.length === 1) return entries[0].name;
  // All files in one folder (a dropped folder), or all in the folder plus a
  // drill file dropped separately: keep the folder's name in the label.
  const dirs = [...new Set(entries.map(e => String(e.name).replace(/[^/\\]*$/, '')).filter(Boolean))];
  if (dirs.length === 1) {
    const dir = dirs[0].replace(/[\\/]+$/, '').split(/[\\/]/).pop();
    if (dir) return dir + ' (' + entries.length + ' files)';
  }
  return 'Gerber set (' + entries.length + ' files)';
}
// Gerber sets are parsed in www/gerber-worker.js, so a large set does not freeze the
// page. A small pool (up to three) lets a session restore parse independent tabs in
// parallel; without workers, or if a worker fails, the set is parsed here as before.
let gerberSlots = [], gerberQueue = [], gerberJob = 0, gerberLoads = 0, gerberDisabled = false, gerberSpawnFails = 0;
const gerberBusy = {}; // per target: the load an additive Gerber drop must wait for
function gerberPoolSize() {
  const cores = navigator.hardwareConcurrency || 4;
  return Math.max(1, Math.min(4, Math.floor(cores / 2)));
}
function gerberWorkerUrl() {
  const tag = document.querySelector('script[src^="gerber.js"]');
  const q = tag ? tag.getAttribute('src').split('?')[1] : '';
  return 'gerber-worker.js' + (q ? '?' + q : '');
}
// Nets worked out after a model was already handed to the page. The worker sends
// compact index arrays; the page's model has the same items in the same order.
const gerberNetsJobs = new Map(); // job id -> { id, model, resolve, onStart, onDone }
function netsUpdated(model) {
  if (!variants[activeVariant].model || variants[activeVariant].model !== model) return;
  try {
    buildSearchList();
    if (curTab === 'nets' || curTab === 'parts') renderList();
  } catch (e) { console.warn('Could not refresh the net list:', e); }
}
function applyNetsDelta(model, d) {
  if (!model || !d) return;
  const nets = model.nets || (model.nets = {});
  for (let i = 0; i < d.names.length; i++) {
    const name = d.names[i], n = nets[name] || (nets[name] = { name, pins: new Set(), bb: null, derived: true });
    if (d.netBB[i]) n.bb = unionBB([n.bb, d.netBB[i]]);
  }
  for (let k = 0; k < d.idx.length; k++) {
    const it = model.items[d.idx[k]];
    if (it) it.net = d.names[d.ids[k]];
  }
  for (const [i, list] of d.split || []) {
    const it = model.items[i];
    if (!it) continue;
    it.islands = list.map(([id, bb, rects]) => ({ net: id >= 0 ? d.names[id] : undefined, bb, rects }));
  }
  model.derivedNets = d.derivedNets;
  model.connectivityPending = false;
  netsUpdated(model);
}
function parseGerberLocally(job) {
  const report = job.onProgress;
  try {
    job.resolve(Gerber.buildDesign(job.entries, report ? { onProgress: (done, total, file) => report({ done, total, file }) } : {}));
  } catch (e) { job.reject(e); }
}
function drainGerberQueueLocally() {
  gerberDisabled = true;
  for (const job of gerberQueue.splice(0)) parseGerberLocally(job);
}
function killGerberSlot(slot) {
  slot.dead = true;
  try { slot.worker.terminate(); } catch (e) { /* already gone */ }
  gerberSlots = gerberSlots.filter(s => s !== slot);
}
function pumpGerberQueue() {
  if (gerberDisabled) { drainGerberQueueLocally(); return; }
  while (gerberQueue.length) {
    // A worker that handed its model back may still be working out that
    // design's copper connectivity (the slow part on a dense board): a job
    // posted to it waits behind that. Prefer a free worker, then a new one,
    // and queue behind connectivity only when the pool is full.
    let slot = gerberSlots.find(s => !s.job && !s.netsJob && !s.dead);
    if (!slot && gerberSlots.length < gerberPoolSize()) slot = spawnGerberWorker();
    if (!slot) slot = gerberSlots.find(s => !s.job && !s.dead);
    if (!slot) {
      // no worker could be started and none is left to queue on
      if (!gerberSlots.some(s => !s.dead)) drainGerberQueueLocally();
      return;
    }
    const job = gerberQueue.shift();
    slot.job = job;
    slot.worker.postMessage({ id: job.id, entries: job.entries, deferNets: job.deferNets });
  }
}
function spawnGerberWorker() {
  let worker;
  try { worker = new Worker(gerberWorkerUrl()); }
  catch (e) { console.warn('Gerber worker unavailable:', e); return null; }
  const slot = { worker, job: null, dead: false };
  worker.onmessage = e => {
    const d = e.data || {};
    if (d.netsStart) {
      const nj = gerberNetsJobs.get(d.id);
      if (nj && nj.onStart) { try { nj.onStart(); } catch (err) { console.warn(err); } }
      return;
    }
    if (d.netsDelta || d.netsError) {
      const nj = gerberNetsJobs.get(d.id);
      gerberNetsJobs.delete(d.id);
      if (slot.netsJob === nj) slot.netsJob = null;
      if (nj) {
        if (d.netsDelta) {
          try { applyNetsDelta(nj.model, d.netsDelta); }
          catch (err) { console.warn('Could not apply the copper connectivity:', err); }
        }
        if (d.netsError) {
          console.warn('Could not work out the copper connectivity:', d.netsError);
          nj.model.connectivityPending = false;
        }
        if (nj.resolve) nj.resolve(nj.model);
        if (nj.onDone) { try { nj.onDone(nj.model); } catch (err) { console.warn(err); } }
      }
      pumpGerberQueue();
      return;
    }
    const job = slot.job;
    if (slot.dead || !job || d.id !== job.id) return;
    if (d.progress) {
      if (job.onProgress) { try { job.onProgress(d.progress); } catch (err) { console.warn(err); } }
      return;
    }
    slot.job = null;
    gerberSpawnFails = 0;
    if (d.error) { job.reject(new Error(d.error)); pumpGerberQueue(); return; }
    if (d.model && d.model.connectivityPending) {
      d.model.netsReady = new Promise(resolve => {
        const entry = { id: d.id, model: d.model, resolve, onStart: job.onNetsStart, onDone: job.onNetsDone };
        gerberNetsJobs.set(d.id, entry);
        slot.netsJob = entry;
      });
    }
    job.resolve(d.model);
    pumpGerberQueue();
  };
  // The worker script failed to load or crashed: parse its job here instead. A
  // single bad worker does not give up the pool; if spawning keeps failing, the
  // queue is parsed on the page as it was before the pool existed.
  worker.onerror = e => {
    if (slot.dead) return;
    if (e && e.preventDefault) e.preventDefault();
    console.warn('Gerber worker failed, parsing on the page:', (e && e.message) || 'worker error');
    const job = slot.job, netsJob = slot.netsJob;
    slot.job = null; slot.netsJob = null;
    killGerberSlot(slot);
    gerberSpawnFails++;
    if (job) parseGerberLocally(job);
    // A worker that died while deriving nets would otherwise leave the model
    // pending for ever: finish that work here rather than lose it.
    if (netsJob) {
      gerberNetsJobs.delete(netsJob.id);
      try {
        Gerber.deriveNets(netsJob.model);
        netsJob.model.connectivityPending = false;
        netsUpdated(netsJob.model);
      } catch (err) { console.warn('Could not work out the copper connectivity:', err); }
      if (netsJob.resolve) netsJob.resolve(netsJob.model);
      if (netsJob.onDone) { try { netsJob.onDone(netsJob.model); } catch (err) { console.warn(err); } }
    }
    if (gerberSpawnFails >= 2 && !gerberSlots.length) drainGerberQueueLocally();
    else pumpGerberQueue();
  };
  gerberSlots.push(slot);
  return slot;
}
function buildGerberDesign(entries, onProgress, opts = {}) {
  const job = {
    id: ++gerberJob, entries,
    onProgress: typeof onProgress === 'function' ? onProgress : null,
    deferNets: !!(opts && opts.deferNets),
    priority: !!(opts && opts.priority),
    onNetsStart: (opts && opts.onNetsStart) || null,
    onNetsDone: (opts && opts.onNetsDone) || null,
  };
  return new Promise((resolve, reject) => {
    job.resolve = resolve; job.reject = reject;
    if (gerberDisabled || typeof Worker === 'undefined') { parseGerberLocally(job); return; }
    // A design the user just asked for goes ahead of tabs still being restored.
    if (job.priority) gerberQueue.unshift(job); else gerberQueue.push(job);
    pumpGerberQueue();
  });
}
async function loadGerberSet(entries, name, target, opts = {}) {
  const t0 = performance.now();
  document.body.classList.add('loading'); gerberLoads++;
  let model;
  try {
    model = await buildGerberDesign(entries, opts.onProgress, {
      deferNets: !!opts.deferNets, priority: !!opts.priority,
      onNetsStart: opts.onNetsStart, onNetsDone: opts.onNetsDone,
    });
  } finally { if (!--gerberLoads) document.body.classList.remove('loading'); }
  // The sources must be in place before installModel builds the layer panel:
  // that is what makes each layer's delete control appear.
  installModel(model, name, target, t0, Object.assign({}, opts, { gerberSources: entries.slice() }));
  variants[target].source = { kind: 'gerber', name, entries: entries.slice() };
  saveSession();
  console.log(`Loaded Gerber ${name}: ${model.items.length} items on ${Object.keys(model.layers).length} layers in ${(performance.now() - t0).toFixed(0)} ms`);
  if (model.warnings.length) {
    for (const w of model.warnings) console.warn(w);
    alert('Gerber ' + name + ':\n' + model.warnings.slice(0, 12).join('\n') + (model.warnings.length > 12 ? '\n…' : ''));
  }
  return true;
}
// src: an archive File, or { name, files } from a dropped folder.
// attach: add the exported copper to the PADS layout loaded in target; otherwise the ODB++ job is loaded as the design itself.
// Returns true when loaded.
async function loadOdbFile(src, target = 'primary', attach = false) {
  try {
    const t0 = performance.now();
    const files = src.files || await readArchiveText(await src.arrayBuffer(), src.name);
    if (!attach) {
      const model = buildOdbDesign(files);
      if (!Object.keys(model.odb.layers).length) throw new Error('No copper layer features found in the ODB++ job.');
      installModel(model, src.name, target, t0);
      variants[target].source = { kind: 'odb', name: src.name, files };
      saveSession();
      for (const w of model.warnings) console.warn(w);
      if (model.warnings.length) alert('ODB++ ' + src.name + ':\n' + model.warnings.join('\n'));
      return true;
    }
    const model = variants[target].model;
    const odb = buildOdb(files, model);
    if (!Object.keys(odb.layers).length) throw new Error('No copper layer features found in the ODB++ job.');
    model.odb = odb; model.odbName = src.name;
    if (variants[target].source) { variants[target].source.odb = { name: src.name, files }; saveSession(); }
    for (const w of odb.warnings) console.warn(w);
    const ops = Object.values(odb.layers).reduce((n, l) => n + l.ops.length, 0);
    console.log(`Loaded ODB++ ${src.name} (step ${odb.step}): ${ops} copper features on layers ${Object.keys(odb.layers).join(', ')} in ${(performance.now() - t0).toFixed(0)} ms`);
    // the ODB++ copper should overlap the layout; a large mismatch means another board or another origin
    const b = model.bb, o = odb.bb, size = Math.max(b[2] - b[0], b[3] - b[1]);
    if (o[0] > b[2] + size * 0.05 || o[2] < b[0] - size * 0.05 || o[1] > b[3] + size * 0.05 || o[3] < b[1] - size * 0.05) odb.warnings.push('The ODB++ copper does not overlap the layout: check that it is the export of this board.');
    if (odb.warnings.length) alert('ODB++ ' + src.name + ':\n' + odb.warnings.join('\n'));
    updateFileNames(); requestDraw();
    return true;
  } catch (e) { console.error(e); alert('Failed to read ODB++ ' + src.name + ':\n' + e.message); return false; }
}
// files: File objects (PADS ASCII .asc, Gerber layers/drills, ODB++ archives)
// and/or { name, files } folders. A Gerber selection is one design; an ODB++
// job on its own is one design; a PADS layout plus its ODB++ export overlays
// the exported copper on the layout.
// opts.replace = false adds a Gerber/drill drop to the design already on screen
// instead of replacing it. opts.ask (the Import button and drops) asks first
// whether a new design replaces the open one or is compared against it.
// All imports are work a tab switch must wait for, whoever calls them.
function openFiles(files, target = 'primary', opts = {}) { return trackWork(openFilesImpl(files, target, opts)); }
async function openFilesImpl(files, target = 'primary', opts = {}) {
  if (!files.length) return;
  if (typeof Gerber === 'undefined') { alert('Gerber parser failed to load.'); return; }
  await restoreSettled();
  if (target === 'comparison' && !variants.primary.model) { alert('Open the primary design before adding a comparison.'); return; }
  const folders = [...files].filter(f => f.files);
  const archives = [...files].filter(f => !f.files && isArchiveName(f.name));
  const plain = [...files].filter(f => !f.files && !isArchiveName(f.name));
  if (folders.length > 1) { alert('Choose one dropped folder at a time.'); return; }
  if (archives.length > 1) { alert('Choose one archive at a time.'); return; }

  const list = [];
  for (const f of plain) {
    try { list.push({ name: f.name, text: await f.text() }); }
    catch (e) { console.error(e); alert('Failed to read ' + f.name + ':\n' + e.message); return; }
  }
  let map = null, sourceName = '';
  try {
    if (folders.length) {
      // The drop handler already read the directory into a Map; a folder File
      // (or a test double) is read here instead.
      const folder = folders[0];
      map = folder.files instanceof Map ? folder.files : await readImportFolder(folder);
      sourceName = folder.name;
    } else if (archives.length) { map = await readArchiveText(await archives[0].arrayBuffer(), archives[0].name); sourceName = archives[0].name; }
  } catch (e) { console.error(e); alert('Failed to read ' + (sourceName || (folders[0] && folders[0].name) || (archives[0] && archives[0].name) || 'archive') + ':\n' + e.message); return; }

  const layouts = list.filter(f => isLayout(f.text));
  // a PADS layout can look like Excellon to the sniffer (a line like 'M48' or 'T1C…' in its text): a layout is never a drill file
  const gerberFiles = list.filter(f => !isLayout(f.text) && (Gerber.isGerber(f.text) || Gerber.isExcellon(f.text) || Gerber.isJob(f.name, f.text)));
  const archiveOdb = !!map && hasOdbMatrix(map);
  const archiveGerber = !!map && !archiveOdb && isGerberPackage(map);

  if ((archiveGerber || gerberFiles.length) && (archiveOdb || layouts.length)) {
    alert('Choose either Gerber files or PADS ASCII layouts, not both at once.');
    return;
  }

  // A new design while one is open: ask whether it replaces it or is compared against it.
  // A few loose Gerber/drill layers dropped onto a Gerber design are simply added to it.
  if (opts.ask && target === 'primary' && variants.primary.model) {
    const isGerber = archiveGerber || gerberFiles.length > 0;
    const schematicOnly = !isGerber && !archiveOdb && !layouts.length;
    const gerberSet = isGerber && (archiveGerber || folders.length > 0 || gerberFiles.length >= 3 || gerberFiles.some(f => Gerber.isJob(f.name, f.text)));
    const onGerber = !!(variants.primary.model.gerberDesign && Array.isArray(variants.primary.gerberSources));
    if (isGerber && !gerberSet && onGerber) opts = { ...opts, replace: false };
    else if (!schematicOnly && layouts.length < 2) {
      const newName = sourceName || (list.length === 1 ? list[0].name : list.length + ' files');
      const choice = await askLoadMode(newName, isGerber && onGerber);
      if (!choice) return;
      if (choice === 'compare') { target = 'comparison'; opts = { ...opts, replace: true }; }
      else if (choice === 'add') opts = { ...opts, replace: false };
      else if (choice === 'newtab') {
        // a fresh empty tab becomes the target; this import is the work a switch
        // would normally wait for, so the switch must not wait for it
        await newTab({ skipImportsWait: true });
      } else {
        // Open it instead: the new design stands alone, so the old comparison goes,
        // but only once the new design has actually loaded.
        const before = variants.primary.model;
        await openFiles(files, 'primary', { ...opts, ask: false, replace: true });
        if (variants.primary.model !== before && variants.comparison.model) removeComparison();
        return;
      }
    }
  }

  // ---- Gerber package: one design made of all layers/drills in the selection
  if (archiveGerber || gerberFiles.length) {
    // A drop while a set is still being parsed adds to that set: wait for it first.
    while (gerberBusy[target]) await gerberBusy[target];
    const entries = archiveGerber ? gerberEntries(map) : [];
    entries.push(...list);
    const old = variants[target];
    // A drop onto an open Gerber design adds to it; a file with the same
    // basename updates that layer (so re-dropping the whole folder works too).
    const addToDesign = !opts.replace && !!(old.model && old.model.gerberDesign && Array.isArray(old.gerberSources));
    const all = addToDesign ? mergeGerberEntries(old.gerberSources, entries) : entries;
    // Keep the board's original name when data is added to it.
    const label = addToDesign ? mergeSetLabel(old.files.layout, all) : (sourceName || gerberSetLabel(entries));
    const load = loadGerberSet(all, label, target, { preserveView: addToDesign, keepStyling: addToDesign, priority: true });
    const busy = gerberBusy[target] = load.catch(() => {}).then(() => { if (gerberBusy[target] === busy) gerberBusy[target] = null; });
    try { await load; }
    catch (e) { console.error(e); alert('Failed to read Gerber data' + (sourceName ? ' ' + sourceName : '') + ':\n' + e.message); }
    return;
  }

  // ---- ODB++ job on its own
  if (archiveOdb && !layouts.length) {
    await loadOdbFile({ name: sourceName, files: map }, target, false);
    return;
  }

  if (!layouts.length && !archiveOdb) {
    // A schematic/netlist on its own can be added to an already-open design.
    const sch = list.filter(f => /^\*NET\*/m.test(f.text) || /^\*PART\*/m.test(f.text));
    if (sch.length && variants[target].model) {
      for (const f of sch) {
        try { loadSchematicText(f.text, f.name, target); }
        catch (e) { console.error(e); alert('Failed to read ' + f.name + ':\n' + e.message); return; }
      }
      return;
    }
    alert('No supported design found. Open PADS ASCII, Gerber, or ODB++.');
    return;
  }
  if (layouts.length > (target === 'primary' ? 2 : 1)) {
    alert('Choose at most ' + (target === 'primary' ? 'two layouts (primary and comparison)' : 'one comparison layout') + ' at a time.');
    return;
  }

  // ---- PADS ASCII layouts (optionally with an ODB++ export to attach)
  list.sort((a, b) => isLayout(b.text) - isLayout(a.text));
  let layoutIndex = 0;
  for (const f of list) {
    try {
      if (isLayout(f.text)) loadLayoutText(f.text, f.name, target === 'primary' && layoutIndex++ > 0 ? 'comparison' : target);
      else if (/^\*NET\*/m.test(f.text) || /^\*PART\*/m.test(f.text)) loadSchematicText(f.text, f.name, target);
      else alert(f.name + ': not a recognised PADS ASCII file');
    } catch (e) { console.error(e); alert('Failed to read ' + f.name + ':\n' + e.message); return; }
  }
  if (archiveOdb && layouts.length) await loadOdbFile({ name: sourceName, files: map }, target, true);
}
// Ask what a newly opened design is for while one is already on screen.
// Resolves 'replace', 'compare', 'add' (Gerber sets onto a Gerber design),
// 'newtab' (open in a new tab) or null (cancelled).
function askLoadMode(newName, canAdd) {
  const dlg = $('loadDialog');
  const compared = !!variants.comparison.model;
  $('loadNew').textContent = newName;
  $('loadCurrent').textContent = variants.primary.files.layout || 'the open design';
  $('loadCompare').textContent = compared ? 'Replace the comparison design' : 'Compare against the open design';
  $('loadAdd').hidden = !canAdd;
  return new Promise(resolve => {
    dlg.returnValue = '';
    dlg.onclose = () => { dlg.onclose = null; resolve(['replace', 'compare', 'add', 'newtab'].includes(dlg.returnValue) ? dlg.returnValue : null); };
    dlg.showModal();
    const nb = $('loadNewTab');
    (nb || $('loadCompare')).focus();
  });
}
const isLayout = t => /^\*PARTDECAL\*|^\*ROUTE\*|^\*LINES\*/m.test(t);

// ---------- independent testpoint comparison ----------
function collectTestpoints(model) {
  const points = new Map(), warnings = [], k = unitMM(model.units);
  const round = n => +n.toFixed(6);
  for (const p of Object.values(model.parts)) {
    if (!/^TP(?:\d|[_-]|$)/i.test(p.ref) && !/test[\s_-]*point|pogopad/i.test(p.ptype + ' ' + p.decal)) continue;
    if (!p.pins.length) warnings.push(p.ref + ': no parsed pins (possibly a missing decal); excluded from comparison.');
    for (const pin of p.pins) {
      if (![pin.x, pin.y, pin.drill].every(Number.isFinite)) throw new Error('Invalid testpoint geometry: ' + pin.full);
      const pads = pin.items.filter(it => model.layers[it.L].copper).map(it => ({
        layer: it.L === 1 ? 'Top' : it.L === model.maxLayer ? 'Bottom' : 'Inner ' + it.L,
        shape: it.shape, size: round(it.size * k),
        width: round((it.bb[2] - it.bb[0]) * k), height: round((it.bb[3] - it.bb[1]) * k)
      })).sort((a, b) => natCmp(a.layer, b.layer));
      // Actual pad copper (mm) for the map: the outer layer of the mounting side, else any copper layer.
      const drawable = it => it.t && model.layers[it.L] && model.layers[it.L].copper;
      const outer = pin.items.filter(it => drawable(it) && it.L === (p.mir ? model.maxLayer : 1));
      const shape = (outer.length ? outer : pin.items.filter(drawable)).map(it => it.t === 'circ' ?
        { t: 'circ', cx: it.cx * k, cy: it.cy * k, r: it.r * k } : { t: 'poly', pts: it.pts.map(v => v * k), closed: true });
      points.set(pin.full, { id: pin.full, ref: p.ref, label: p.pins.length === 1 ? p.ref : pin.full, net: pin.net || '',
        x: pin.x * k, y: pin.y * k, side: p.mir ? 'Bottom' : 'Top', rotation: ((p.ori % 360) + 360) % 360,
        footprint: p.decal, drill: pin.drill * k, pads, shape });
    }
  }
  return { points, warnings };
}
const TP_STATUS = {
  new: { label: 'New probe position', color: '#e5484d', hint: 'No reference testpoint at this XY: the fixture needs a new probe' },
  net: { label: 'Net changed', color: '#f59e0b', hint: 'Existing probe position now on a different net: update the test program' },
  removed: { label: 'Removed', color: '#a855f7', hint: 'Reference probe position has no testpoint in the compared design' },
  reused: { label: 'Reused (renamed)', color: '#3b82f6', hint: 'Existing probe position and net under a different testpoint name' },
  same: { label: 'Unchanged', color: '#22a06b', hint: 'Same probe position, name and net' }
};
const TP_ORDER = ['new', 'net', 'removed', 'reused', 'same'];
const tpLabels = list => list.map(p => p.label).join(', ') || '-';
const tpNets = list => [...new Set(list.map(p => p.net || '(unconnected)'))].sort(natCmp);
const tpPadSig = p => p.footprint + '|' + fmt(p.drill, 4) + '|' + p.pads.map(q => q.layer + ' ' + q.shape + ' ' + fmt(q.width, 4) + 'x' + fmt(q.height, 4)).join(';');
// Groups testpoints of both designs into fixture probe positions: same side and XY within tolerance.
function matchTestpointLocations(before, after, tol = 0.001, nearMiss = 2) {
  const all = [...[...before.values()].map(p => ({ p, d: 'before' })), ...[...after.values()].map(p => ({ p, d: 'after' }))];
  const parent = all.map((_, i) => i);
  const find = i => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  const lim = tol + 1e-9, dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++)
    if (all[i].p.side === all[j].p.side && dist(all[i].p, all[j].p) <= lim) parent[find(i)] = find(j);
  const groups = new Map();
  all.forEach((e, i) => { const r = find(i); if (!groups.has(r)) groups.set(r, { before: [], after: [] }); groups.get(r)[e.d].push(e.p); });
  const byId = (a, b) => natCmp(a.id, b.id);
  const locs = [...groups.values()].map(g => {
    g.before.sort(byId); g.after.sort(byId);
    const first = g.before[0] || g.after[0];
    return Object.assign(g, { x: first.x, y: first.y, side: first.side, notes: [], nearMiss: null });
  }).sort((a, b) => natCmp(a.side, b.side) || b.y - a.y || a.x - b.x);
  const whereBefore = new Map(), whereAfter = new Map();
  locs.forEach((l, i) => {
    l.id = 'P' + (i + 1);
    for (const p of l.before) whereBefore.set(p.id, l);
    for (const p of l.after) whereAfter.set(p.id, l);
  });
  for (const l of locs) {
    const ib = l.before.map(p => p.id).join('\n'), ia = l.after.map(p => p.id).join('\n');
    const nb = tpNets(l.before), na = tpNets(l.after);
    l.status = !l.before.length ? 'new' : !l.after.length ? 'removed' : nb.join('\n') !== na.join('\n') ? 'net' : ib !== ia ? 'reused' : 'same';
    if (l.before.length && l.after.length) {
      if (ib !== ia) l.notes.push(`${tpLabels(l.after)} reuses the probe of ${tpLabels(l.before)}`);
      if (l.status === 'net') l.notes.push(`Net ${nb.join(', ')} → ${na.join(', ')}`);
      if (tpPadSig(l.before[0]) !== tpPadSig(l.after[0])) l.notes.push('Pad / footprint changed');
    }
    if (l.before.length > 1) l.notes.push(l.before.length + ' testpoints stacked here in reference');
    if (l.after.length > 1) l.notes.push(l.after.length + ' testpoints stacked here in compared design');
    for (const p of l.after) { const o = whereBefore.get(p.id); if (o && o !== l) l.notes.push(`${p.label} was at ${o.id} in reference`); }
    for (const p of l.before) { const o = whereAfter.get(p.id); if (o && o !== l) l.notes.push(`${p.label} moved to ${o.id}`); }
    if (l.status === 'new') {
      let best = null;
      for (const o of locs) if (o.before.length && o.side === l.side) {
        const d = dist(o, l);
        if (d <= nearMiss && (!best || d < best.d)) best = { o, d };
      }
      if (best) { l.nearMiss = best.d; l.nearTo = { x: best.o.x, y: best.o.y }; l.notes.push(`NEAR MISS: ${fmt(best.d, 4)} mm from ${best.o.id} (${tpLabels(best.o.before)}), not on an existing probe`); }
      const flip = locs.find(o => o.before.length && o.side !== l.side && dist(o, l) <= lim);
      if (flip) l.notes.push(`Same XY as ${flip.id} but on the ${flip.side.toLowerCase()} side`);
    }
  }
  return locs;
}
function compareTestpoints(reference, candidate, options = {}) {
  const tolerance = options.tolerance ?? 0.001;
  const a = collectTestpoints(reference), b = collectTestpoints(candidate), rows = [];
  const changedNumber = (x, y) => Math.abs(x - y) > 0.001 + 1e-9;
  for (const id of [...new Set([...a.points.keys(), ...b.points.keys()])].sort(natCmp)) {
    const before = a.points.get(id), after = b.points.get(id), changes = [];
    if (before && after) {
      if (before.net !== after.net) changes.push('Net');
      if (Math.hypot(after.x - before.x, after.y - before.y) > tolerance + 1e-9) changes.push('Position');
      if (before.side !== after.side) changes.push('Side');
      const angle = Math.abs(before.rotation - after.rotation);
      if (Math.min(angle, 360 - angle) > 0.001) changes.push('Rotation');
      if (before.footprint !== after.footprint) changes.push('Footprint');
      if (changedNumber(before.drill, after.drill)) changes.push('Drill');
      if (before.pads.length !== after.pads.length || before.pads.some((p, i) => {
        const q = after.pads[i];
        return !q || p.layer !== q.layer || p.shape !== q.shape ||
          ['size', 'width', 'height'].some(key => changedNumber(p[key], q[key]));
      })) changes.push('Pad');
    }
    rows.push({ id, label: (before || after).label, status: !before ? 'Added' : !after ? 'Removed' : changes.length ? 'Changed' : 'Unchanged', before, after, changes });
  }
  const coverage = points => {
    const nets = new Map();
    for (const p of points.values()) if (p.net) {
      if (!nets.has(p.net)) nets.set(p.net, []);
      nets.get(p.net).push(p.label);
    }
    return nets;
  };
  const an = coverage(a.points), bn = coverage(b.points);
  const nets = [...new Set([...an.keys(), ...bn.keys()])].sort(natCmp).map(net => {
    const before = (an.get(net) || []).sort(natCmp), after = (bn.get(net) || []).sort(natCmp);
    return { net, before, after, status: !before.length ? 'Coverage gained' : !after.length ? 'Coverage lost' : 'Testpoints changed' };
  }).filter(n => JSON.stringify(n.before) !== JSON.stringify(n.after));
  const bbMM = M => M.bb && M.bb.every(Number.isFinite) ? M.bb.map(v => v * unitMM(M.units)) : null;
  const boards = [bbMM(reference), bbMM(candidate)].filter(Boolean);
  const board = boards.length ? [Math.min(...boards.map(q => q[0])), Math.min(...boards.map(q => q[1])), Math.max(...boards.map(q => q[2])), Math.max(...boards.map(q => q[3]))] : null;
  const outlineOf = M => {
    const k = unitMM(M.units);
    return (M.items || []).filter(it => it.L === 'BOARD').map(it => it.t === 'circ' ? { t: 'circ', cx: it.cx * k, cy: it.cy * k, r: it.r * k } :
      it.pts ? { t: 'poly', pts: it.pts.map(v => v * k), closed: !!it.closed } : null).filter(Boolean);
  };
  const outline = { reference: outlineOf(reference), candidate: outlineOf(candidate) };
  return { rows, nets, locations: matchTestpointLocations(a.points, b.points, tolerance), tolerance, board, outline,
    referenceCount: a.points.size, candidateCount: b.points.size,
    warnings: [...a.warnings.map(w => 'Reference: ' + w), ...b.warnings.map(w => 'Compared design: ' + w)] };
}
function testpointDetails(p) {
  if (!p) return '-';
  return `Net: ${p.net || '(unconnected)'}\nXY: ${fmt(p.x, 6)}, ${fmt(p.y, 6)} mm\n${p.side}; ${fmt(p.rotation)} deg; ${p.footprint}\nDrill: ${fmt(p.drill, 6)} mm\n` +
    p.pads.map(pad => `${pad.layer}: ${pad.shape}, size ${fmt(pad.size, 6)}, bounds ${fmt(pad.width, 6)} x ${fmt(pad.height, 6)} mm`).join('\n');
}
function testpointMarker(status, side, x, y, s) {
  const c = TP_STATUS[status].color;
  const paint = status === 'removed' ? `fill="none" stroke="${c}" stroke-width="${s * 0.45}"` :
    `fill="${c}" ${status === 'same' ? 'fill-opacity=".55"' : ''} stroke="${status === 'new' ? '#fff' : 'none'}" stroke-width="${s * 0.25}"`;
  const cross = status === 'removed' ? `<path d="M${x - s} ${y - s}L${x + s} ${y + s}M${x - s} ${y + s}L${x + s} ${y - s}" stroke="${c}" stroke-width="${s * 0.35}"/>` : '';
  return (side === 'Top' ? `<circle cx="${x}" cy="${y}" r="${s}" ${paint}/>` :
    `<rect x="${x - s}" y="${y - s}" width="${2 * s}" height="${2 * s}" ${paint}/>`) + cross;
}
const tpNum = v => +(+v).toFixed(4), TP_MAP_SAME = '#8b949e';
function tpShape(g, attrs) {
  if (g.t === 'circ') return `<circle cx="${tpNum(g.cx)}" cy="${tpNum(g.cy)}" r="${tpNum(g.r)}" ${attrs}/>`;
  let d = '';
  for (let i = 0; i < g.pts.length; i += 2) d += (i ? 'L' : 'M') + tpNum(g.pts[i]) + ' ' + tpNum(g.pts[i + 1]);
  return `<path d="${d}${g.closed ? 'Z' : ''}" ${attrs}/>`;
}
// Copper of the testpoints at a probe position (falls back to a 1 mm disc), plus its half-extent in mm.
function tpPadGeometry(l) {
  const pts = l.after.length ? l.after : l.before;
  const shapes = pts.flatMap(p => p.shape && p.shape.length ? p.shape : [{ t: 'circ', cx: p.x, cy: p.y, r: 0.5 }]);
  let r = 0;
  for (const g of shapes) {
    if (g.t === 'circ') r = Math.max(r, Math.hypot(g.cx - l.x, g.cy - l.y) + g.r);
    else for (let i = 0; i < g.pts.length; i += 2) r = Math.max(r, Math.hypot(g.pts[i] - l.x, g.pts[i + 1] - l.y));
  }
  return { shapes, r: r || 0.5 };
}
function testpointLabelText(l) {
  const name = tpLabels(l.after.length ? l.after : l.before);
  if (l.status === 'reused') return `${name} (was ${tpLabels(l.before)})`;
  if (l.status === 'net') return `${name}: ${tpNets(l.before).join(', ')} → ${tpNets(l.after).join(', ')}`;
  if (l.status === 'new' && l.nearMiss !== null) return `${name} (near miss ${fmt(l.nearMiss, 3)} mm)`;
  return name;
}
function testpointMapSvg(r, mirror) {
  const locs = r.locations;
  if (!locs.length) return '<p>No testpoints to draw.</p>';
  const bb = r.board ? [...r.board] : [Infinity, Infinity, -Infinity, -Infinity];
  for (const l of locs) { bb[0] = Math.min(bb[0], l.x); bb[1] = Math.min(bb[1], l.y); bb[2] = Math.max(bb[2], l.x); bb[3] = Math.max(bb[3], l.y); }
  const w = Math.max(bb[2] - bb[0], 1), h = Math.max(bb[3] - bb[1], 1), m = Math.max(w, h) * 0.04;
  const X = x => mirror ? -x : x, x0 = mirror ? -bb[2] : bb[0], far = mirror ? 'Top' : 'Bottom';
  const line = 'vector-effect="non-scaling-stroke"';
  const order = [...locs].sort((a, b) => TP_ORDER.indexOf(b.status) - TP_ORDER.indexOf(a.status));
  const labels = [];
  // Board copper coordinates are drawn in mm; the group flips Y (and X for the bottom view).
  let body = `<g transform="scale(${mirror ? -1 : 1} -1)">`;
  const ref = (r.outline && r.outline.reference) || [], cand = (r.outline && r.outline.candidate) || [];
  for (const g of cand) body += tpShape(g, `fill="none" stroke="currentColor" stroke-opacity=".85" stroke-width="1.5" ${line}`);
  if (JSON.stringify(ref) !== JSON.stringify(cand))
    for (const g of ref) body += tpShape(g, `fill="none" stroke="currentColor" stroke-opacity=".45" stroke-width="1.2" stroke-dasharray="6 4" ${line}`);
  if (!ref.length && !cand.length && r.board)
    body += `<rect x="${tpNum(r.board[0])}" y="${tpNum(r.board[1])}" width="${tpNum(r.board[2] - r.board[0])}" height="${tpNum(r.board[3] - r.board[1])}" fill="none" stroke="currentColor" stroke-opacity=".5" stroke-dasharray="6 4" ${line}/>`;
  for (const l of order) {
    // Unchanged probes are neutral grey so the changes stand out.
    const st = TP_STATUS[l.status], c = l.status === 'same' ? TP_MAP_SAME : st.color, { shapes, r: pr } = tpPadGeometry(l), isFar = l.side === far;
    const tip = `${l.id} · ${st.label} · ${l.side} (${fmt(l.x, 4)}, ${fmt(l.y, 4)}) mm\nReference: ${tpLabels(l.before)} ${l.before.length ? '[' + tpNets(l.before).join(', ') + ']' : ''}\nCompared: ${tpLabels(l.after)} ${l.after.length ? '[' + tpNets(l.after).join(', ') + ']' : ''}` + (l.notes.length ? '\n' + l.notes.join('\n') : '');
    const name = tpLabels(l.after.length ? l.after : l.before);
    const short = l.status === 'reused' ? `${tpLabels(l.after)} (was ${tpLabels(l.before)})` :
      l.status === 'new' && l.nearMiss !== null ? `${name} (near miss)` : name;
    let g = `<g class="tp-pad" data-tpi="${labels.length}"><title>${esc(tip)}</title>`;
    if (l.status === 'removed') {
      for (const s of shapes) g += tpShape(s, `fill="${c}" fill-opacity=".15" stroke="${c}" stroke-width="2" stroke-dasharray="3 2" ${line}`);
      const d = pr * 0.8;
      g += `<path d="M${tpNum(l.x - d)} ${tpNum(l.y - d)}L${tpNum(l.x + d)} ${tpNum(l.y + d)}M${tpNum(l.x - d)} ${tpNum(l.y + d)}L${tpNum(l.x + d)} ${tpNum(l.y - d)}" stroke="${c}" stroke-width="2" ${line}/>`;
    } else {
      const op = (l.status === 'same' ? 0.55 : 1) * (isFar ? 0.4 : 1);
      for (const s of shapes) g += tpShape(s, `fill="${c}" fill-opacity="${op}"` + (isFar ? ` stroke="${c}" stroke-width="1" stroke-dasharray="2 2" ${line}` : ''));
    }
    if (l.nearTo) g += `<path d="M${tpNum(l.nearTo.x)} ${tpNum(l.nearTo.y)}L${tpNum(l.x)} ${tpNum(l.y)}" stroke="${c}" stroke-width="1.5" stroke-dasharray="4 3" ${line}/>`;
    body += g + '</g>';
    labels.push({ x: tpNum(X(l.x)), y: tpNum(-l.y), r: tpNum(pr), t: testpointLabelText(l), short,
      c, p: TP_ORDER.indexOf(l.status), s: l.status === 'same' ? 1 : 0, st: l.status, tip });
  }
  return `<svg class="tp-map" viewBox="${tpNum(x0 - m)} ${tpNum(-bb[3] - m)} ${tpNum(w + 2 * m)} ${tpNum(h + 2 * m)}" role="img" aria-label="Testpoint map, viewed from ${mirror ? 'bottom (mirrored)' : 'top'}" ` +
    `font-family="Arial, sans-serif" data-labels="${esc(JSON.stringify(labels))}">${body}</g><g class="tp-labels"></g></svg>`;
}
// Greedy label placement in map units; k = map units per screen pixel so labels keep a fixed on-screen size.
// Items: { x, y, r, w, h, force, maxDist }, most important first. Unforced labels are dropped when they cannot fit.
function tpPlaceLabels(items, view, k) {
  const out = [], taken = [], padGap = 2 * k, labelGap = 3 * k;
  const visible = items.filter(i => i.x >= view[0] && i.x <= view[2] && i.y >= view[1] && i.y <= view[3]);
  const pads = visible.map(i => [i.x - i.r, i.y - i.r, i.x + i.r, i.y + i.r]);
  const hit = (q, b, g) => q[0] < b[2] + g && q[2] + g > b[0] && q[1] < b[3] + g && q[3] + g > b[1];
  const rings = [2, 8, 18, 32, 50, 75, 105, 145, 195, 260];
  const angles = [-45, 45, -135, 135, 0, 180, -90, 90, -22.5, 22.5, -157.5, 157.5, -67.5, 67.5, -112.5, 112.5];
  for (const it of visible) {
    let best = null;
    for (const ring of rings) {
      const d = ring * k;
      if (d > it.maxDist) break;
      for (const a of angles) {
        const c = Math.cos(a * Math.PI / 180), s = Math.sin(a * Math.PI / 180);
        const px = it.x + (it.r + d) * c, py = it.y + (it.r + d) * s;
        const left = c > 0.3 ? px : c < -0.3 ? px - it.w : px - it.w / 2;
        const top = s > 0.3 ? py : s < -0.3 ? py - it.h : py - it.h / 2;
        const q = [left, top, left + it.w, top + it.h];
        if (q[0] < view[0] || q[1] < view[1] || q[2] > view[2] || q[3] > view[3]) continue;
        let n = 0;
        for (const b of pads) if (hit(q, b, padGap)) n++;
        for (const b of taken) if (hit(q, b, labelGap)) n++;
        if (!best || n < best.n) best = { q, n, d };
        if (!n) break;
      }
      if (best && !best.n) break;
    }
    if (!best || (best.n && !it.force)) continue;
    taken.push(best.q);
    let leader = null;
    if (best.d > 6 * k) {
      const q = best.q, tx = Math.min(Math.max(it.x, q[0]), q[2]), ty = Math.min(Math.max(it.y, q[1]), q[3]);
      const len = Math.hypot(tx - it.x, ty - it.y) || 1;
      leader = [it.x + (tx - it.x) / len * it.r, it.y + (ty - it.y) / len * it.r, tx, ty];
    }
    out.push({ item: it, box: best.q, leader });
  }
  return out;
}
// Zoom / pan and readable label layout for every .tp-map inside root. Self-contained: also embedded in the HTML export.
function tpMapInit(root) {
  const NS = 'http://www.w3.org/2000/svg', ctx = document.createElement('canvas').getContext('2d');
  const groups = [['new', 'New probe position'], ['net', 'Net changed'], ['removed', 'Removed'], ['reused', 'Reused (renamed)']];
  const escText = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const mk = (tag, attrs, parent) => { const el = document.createElementNS(NS, tag); for (const a in attrs) el.setAttribute(a, attrs[a]); parent.appendChild(el); return el; };
  const hit = (q, b, g) => q[0] < b[2] + g && q[2] + g > b[0] && q[1] < b[3] + g && q[3] + g > b[1];
  const pending = new Set();
  let raf = 0, pan = null;
  const frame = svg => {
    const rc = svg.getBoundingClientRect(), b = svg.viewBox.baseVal;
    if (!rc.width || !rc.height) return null;
    const k = Math.max(b.width / rc.width, b.height / rc.height), cx = b.x + b.width / 2, cy = b.y + b.height / 2;
    return { rc, b, k, view: [cx - rc.width * k / 2, cy - rc.height * k / 2, cx + rc.width * k / 2, cy + rc.height * k / 2] };
  };
  const home = svg => { if (!svg.dataset.home) svg.dataset.home = svg.getAttribute('viewBox'); return svg.dataset.home.split(' ').map(Number); };
  const map = e => e.target.closest && e.target.closest('.tp-map');
  function setup(svg) {
    if (svg._tp) return svg._tp;
    const data = JSON.parse(svg.getAttribute('data-labels') || '[]').map((d, i) => Object.assign(d, { i }));
    const g0 = svg.querySelector('g[transform]'), bb = g0.getBBox(), m = g0.transform.baseVal.consolidate().matrix;
    const xs = [bb.x * m.a, (bb.x + bb.width) * m.a], ys = [bb.y * m.d, (bb.y + bb.height) * m.d];
    const st = { svg, data, hi: null, off: new Set(), board: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
    svg._tp = st;
    st.pads = [...svg.querySelectorAll('g.tp-pad')];
    st.pads.forEach((g, i) => g.setAttribute('data-tpi', i));
    const changed = data.filter(d => !d.s);
    const controls = document.createElement('div');
    controls.className = 'tp-map-controls';
    controls.innerHTML = '<div class="tp-views"><button type="button" class="tp-view" data-view="changes" title="Fit the changed testpoints">Fit changes</button>' +
      '<button type="button" class="tp-view" data-view="board" title="Fit the whole board (or double-click the map)">Fit board</button>' +
      '<button type="button" class="tp-view" data-zoom="0.8" title="Zoom in around the centre of the map">Zoom in (+)</button>' +
      '<button type="button" class="tp-view" data-zoom="1.25" title="Zoom out around the centre of the map">Zoom out (-)</button>' +
      '<button type="button" class="tp-view" data-view="reset" title="Return to the initial changed-area view">Reset view</button></div>' +
      groups.map(([key, label]) => {
        const n = changed.filter(d => d.st === key);
        return n.length ? `<button type="button" class="tp-chip" data-st="${key}" style="--c:${n[0].c}" title="Show or hide on the map" aria-pressed="true"><i></i>${escText(label)} <b>${n.length}</b></button>` : '';
      }).join('');
    svg.before(controls);
    const legend = svg.nextElementSibling;
    const area = document.createElement('div');
    area.className = 'tp-map-area';
    svg.before(area);
    area.appendChild(svg);
    if (legend && legend.classList.contains('tp-legend')) {
      const key = document.createElement('aside'), heading = document.createElement('h4');
      key.className = 'tp-map-key';
      heading.textContent = 'Legend';
      key.append(heading, legend);
      area.appendChild(key);
    }
    st.controls = controls;
    controls._tp = st;
    if (window.ResizeObserver) {
      svg._tpObserver = new ResizeObserver(() => schedule(svg));
      svg._tpObserver.observe(svg);
    }
    return st;
  }
  function layout(svg) {
    const st = svg._tp, f = frame(svg), g = svg.querySelector('.tp-labels');
    if (!st || !f || !g) return;
    const { k, view } = f, hw = home(svg), tools = (svg.closest('.tp-report') || root).querySelector('.tp-show-all');
    const showSame = (tools && tools.checked) || hw[2] / f.b.width >= 3;
    const inView = d => d.x >= view[0] && d.x <= view[2] && d.y >= view[1] && d.y <= view[3];
    const vis = st.data.filter(d => !st.off.has(d.st) && inView(d)).map(d => {
      const fs = d.s ? 11 : 12.5;
      ctx.font = `${d.s ? 400 : 700} ${fs}px Arial, sans-serif`;
      return Object.assign({}, d, { fs, rr: d.s ? d.r : d.r + 8 * k,
        w: (ctx.measureText(d.s ? d.t : d.short).width + 10) * k, h: (fs + 7) * k });
    });
    const pads = vis.map(d => [d.x - d.rr, d.y - d.rr, d.x + d.rr, d.y + d.rr]), taken = [], placed = [];
    const near = (d, maxPx) => {
      let best = null;
      for (const ring of [2, 6, 12, 20, 30]) {
        if (ring > maxPx) break;
        for (const a of [-45, 45, -135, 135, 0, 180, -90, 90]) {
          const c = Math.cos(a * Math.PI / 180), s = Math.sin(a * Math.PI / 180);
          const px = d.x + (d.rr + ring * k) * c, py = d.y + (d.rr + ring * k) * s;
          const left = c > 0.3 ? px : c < -0.3 ? px - d.w : px - d.w / 2;
          const top = s > 0.3 ? py : s < -0.3 ? py - d.h : py - d.h / 2;
          const q = [left, top, left + d.w, top + d.h];
          if (q[0] < view[0] || q[1] < view[1] || q[2] > view[2] || q[3] > view[3]) continue;
          if (pads.some(b => hit(q, b, 2 * k)) || taken.some(b => hit(q, b, 3 * k))) continue;
          best = q; break;
        }
        if (best) break;
      }
      return best;
    };
    const changed = vis.filter(d => !d.s).sort((a, b) => a.p - b.p), column = [];
    for (const d of changed) {
      const crowded = changed.some(o => o !== d && Math.hypot(o.x - d.x, o.y - d.y) < 60 * k);
      const q = crowded ? null : near(d, 20);
      if (q) { taken.push(q); placed.push({ d, box: q, leader: null }); } else column.push(d);
    }
    const bx = st.board, padV = 6 * k, gap = 3 * k;
    const byX = [...column].sort((a, b) => a.x - b.x), hMax = Math.max(0, ...column.map(d => d.h));
    const avail0 = view[3] - view[1] - 2 * padV, midX = (Math.max(view[0], bx[0]) + Math.min(view[2], bx[2])) / 2;
    const cap1 = Math.max(1, Math.floor(avail0 / (hMax + gap)));
    const cap = Math.max(1, byX.length <= 2 * cap1 ? cap1 : Math.floor(avail0 / (hMax / 2 + 4 * k)));
    const nLeft = Math.min(Math.max(byX.filter(d => d.x < midX).length, byX.length - cap), cap);
    const leftSet = new Set(byX.slice(0, nLeft));
    for (const left of [true, false]) {
      const list = column.filter(d => leftSet.has(d) === left).sort((a, b) => a.y - b.y);
      if (!list.length) continue;
      const avail = view[3] - view[1] - 2 * padV, h = Math.max(...list.map(d => d.h));
      const stagger = list.length * (h + gap) > avail, pitch = stagger ? h / 2 + 4 * k : h + gap;
      const cy = list.map(d => d.y);
      for (let i = 0; i < cy.length; i++) cy[i] = Math.max(cy[i], i ? cy[i - 1] + pitch : view[1] + padV + h / 2);
      for (let i = cy.length - 1; i >= 0; i--) cy[i] = Math.min(cy[i], i < cy.length - 1 ? cy[i + 1] - pitch : view[3] - padV - h / 2);
      for (let i = 0; i < cy.length; i++) cy[i] = Math.max(cy[i], i ? cy[i - 1] + pitch : view[1] + padV + h / 2);
      const wIn = Math.max(...list.filter((d, i) => !stagger || i % 2 === 0).map(d => d.w));
      const wOut = stagger ? Math.max(...list.filter((d, i) => i % 2).map(d => d.w)) : 0;
      const total = wIn + (stagger ? wOut + 8 * k : 0), sgn = left ? -1 : 1;
      let inner = left ? Math.min(bx[0], Math.min(...list.map(d => d.x - d.rr))) - 16 * k :
        Math.max(bx[2], Math.max(...list.map(d => d.x + d.rr))) + 16 * k;
      inner = left ? Math.max(inner, view[0] + 4 * k + total) : Math.min(inner, view[2] - 4 * k - total);
      const outer = inner + sgn * (wIn + 8 * k), ex = inner - sgn * 10 * k;
      list.forEach((d, i) => {
        const edge = stagger && i % 2 ? outer : inner, my = cy[i];
        const q = left ? [edge - d.w, my - d.h / 2, edge, my + d.h / 2] : [edge, my - d.h / 2, edge + d.w, my + d.h / 2];
        const ax = left ? q[2] : q[0], len = Math.hypot(ex - d.x, my - d.y) || 1, r = d.rr - k;
        taken.push(q);
        placed.push({ d, box: q, leader: [d.x + (ex - d.x) / len * r, d.y + (my - d.y) / len * r, ex, my, ax, my] });
      });
    }
    if (showSame) for (const d of vis.filter(d => d.s)) {
      const q = near(d, 10);
      if (q) { taken.push(q); placed.push({ d, box: q, leader: null }); }
    }
    g.textContent = '';
    const hi = st.hi, dim = i => hi !== null && i !== hi;
    const lead = mk('g', {}, g), rings = mk('g', {}, g), lbls = mk('g', {}, g);
    for (const { d, box, leader } of placed) {
      if (leader) mk('polyline', { points: leader.join(' '), fill: 'none', stroke: d.c, 'stroke-width': (d.i === hi ? 2.5 : 1.2) * k,
        'stroke-opacity': dim(d.i) ? 0.15 : 0.85, 'data-tpi': d.i }, lead);
      const grp = mk('g', { class: d.s ? 'tp-lbl same' : 'tp-lbl', 'data-tpi': d.i, opacity: dim(d.i) ? 0.3 : 1 }, lbls);
      mk('title', {}, grp).textContent = d.tip;
      mk('rect', { class: 'tp-lbl-bg', x: box[0], y: box[1], width: box[2] - box[0], height: box[3] - box[1], rx: 3 * k,
        stroke: d.c, 'stroke-width': (d.s ? 0.75 : d.i === hi ? 2.5 : 1.5) * k }, grp);
      mk('text', { x: box[0] + 5 * k, y: (box[1] + box[3]) / 2 + d.fs * 0.36 * k, 'font-size': d.fs * k,
        'font-weight': d.s ? 400 : 700, fill: 'currentColor' }, grp).textContent = d.s ? d.t : d.short;
    }
    for (const d of vis) if (!d.s) {
      mk('circle', { cx: d.x, cy: d.y, r: d.r + 7 * k, fill: 'none', stroke: d.c, 'stroke-width': 2 * k,
        opacity: dim(d.i) ? 0.3 : 1, 'data-tpi': d.i }, rings);
      if (d.i === hi) mk('circle', { cx: d.x, cy: d.y, r: d.r + 16 * k, fill: 'none', stroke: d.c, 'stroke-width': 3 * k, class: 'tp-pulse' }, rings);
    }
  }
  const schedule = svg => {
    pending.add(svg);
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; const list = [...pending]; pending.clear(); list.forEach(layout); });
  };
  function fitChanges(svg) {
    const st = svg._tp, rc = svg.getBoundingClientRect(), pts = st.data.filter(d => !d.s && !st.off.has(d.st));
    if (!pts.length || !rc.width || !rc.height) return false;
    const x0 = Math.min(...pts.map(d => d.x - d.r)), x1 = Math.max(...pts.map(d => d.x + d.r));
    const y0 = Math.min(...pts.map(d => d.y - d.r)), y1 = Math.max(...pts.map(d => d.y + d.r));
    const hw = home(svg), cw = Math.max(rc.width - 300, rc.width * 0.3), ch = Math.max(rc.height - 60, rc.height * 0.5);
    const k = Math.max((x1 - x0) / cw, (y1 - y0) / ch, hw[2] / rc.width / 12);
    svg.setAttribute('viewBox', [(x0 + x1) / 2 - rc.width * k / 2, (y0 + y1) / 2 - rc.height * k / 2, rc.width * k, rc.height * k].join(' '));
    return true;
  }
  function setView(svg, mode) {
    if (mode === 'reset') mode = 'changes';
    if (mode !== 'changes' || !fitChanges(svg)) { svg.setAttribute('viewBox', home(svg).join(' ')); mode = 'board'; }
    svg._tp.controls.querySelectorAll('.tp-view').forEach(button => button.classList.toggle('on', button.dataset.view === mode));
    schedule(svg);
  }
  function zoom(svg, factor, x, y) {
    const b = svg.viewBox.baseVal, hw = home(svg)[2];
    const z = Math.min(Math.max(b.width * factor, hw / 400), hw * 4) / b.width;
    b.x = x - (x - b.x) * z; b.y = y - (y - b.y) * z; b.width *= z; b.height *= z;
    svg._tp.controls.querySelectorAll('.tp-view.on').forEach(button => button.classList.remove('on'));
    schedule(svg);
  }
  function highlight(st, i) { if (st.hi !== i) { st.hi = i; schedule(st.svg); } }
  root.addEventListener('mouseover', e => {
    const svg = map(e), el = svg && e.target.closest('[data-tpi]'), st = el && svg._tp;
    if (!st || pan) return;
    const i = +el.getAttribute('data-tpi');
    highlight(st, st.data[i].s ? null : i);
  });
  root.addEventListener('mouseout', e => {
    const from = e.target.closest && e.target.closest('[data-tpi]'), to = e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest('[data-tpi]');
    const svg = from && map(e), st = svg && svg._tp;
    if (st && !to) highlight(st, null);
  });
  root.addEventListener('click', e => {
    const button = e.target.closest && e.target.closest('.tp-view, .tp-chip');
    const controls = button && button.closest('.tp-map-controls'), st = controls && controls._tp;
    if (!st) return;
    if (button.dataset.view) setView(st.svg, button.dataset.view);
    else if (button.dataset.zoom) {
      const b = st.svg.viewBox.baseVal;
      zoom(st.svg, Number(button.dataset.zoom), b.x + b.width / 2, b.y + b.height / 2);
    } else {
      const key = button.dataset.st;
      st.off.has(key) ? st.off.delete(key) : st.off.add(key);
      button.classList.toggle('off', st.off.has(key));
      button.setAttribute('aria-pressed', String(!st.off.has(key)));
      st.data.forEach((d, i) => { if (st.pads[i]) st.pads[i].style.opacity = st.off.has(d.st) ? 0.12 : ''; });
      schedule(st.svg);
    }
  });
  root.addEventListener('wheel', e => {
    const svg = map(e), f = svg && frame(svg);
    if (!f) return;
    e.preventDefault();
    const b = f.b;
    const px = b.x + b.width / 2 + (e.clientX - f.rc.left - f.rc.width / 2) * f.k, py = b.y + b.height / 2 + (e.clientY - f.rc.top - f.rc.height / 2) * f.k;
    zoom(svg, e.deltaY > 0 ? 1.25 : 0.8, px, py);
  }, { passive: false });
  root.addEventListener('mousedown', e => {
    const svg = map(e), f = svg && frame(svg);
    if (!f || e.button !== 0) return;
    home(svg);
    pan = { svg, x: e.clientX, y: e.clientY, k: f.k };
    svg.style.cursor = 'grabbing'; e.preventDefault();
  });
  window.addEventListener('mousemove', e => {
    if (!pan) return;
    const b = pan.svg.viewBox.baseVal;
    b.x -= (e.clientX - pan.x) * pan.k; b.y -= (e.clientY - pan.y) * pan.k; pan.x = e.clientX; pan.y = e.clientY;
    schedule(pan.svg);
  });
  window.addEventListener('mouseup', () => { if (pan) { pan.svg.style.cursor = ''; pan = null; } });
  root.addEventListener('dblclick', e => { const svg = map(e); if (svg && svg._tp) setView(svg, 'board'); });
  root.addEventListener('change', e => { if (e.target.classList && e.target.classList.contains('tp-show-all')) root.querySelectorAll('.tp-map').forEach(schedule); });
  return () => {
    for (const svg of root.querySelectorAll('.tp-map')) {
      home(svg);
      setup(svg);
      setView(svg, 'changes');
    }
  };
}
const TP_REPORT_CSS = '.tp-report .tp-cards{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0}' +
  '.tp-report .tp-card{flex:1 1 150px;border-left:6px solid;padding:6px 10px;background:rgba(128,128,128,.12)}' +
  '.tp-report .tp-card b{display:block;font-size:24px}.tp-report .tp-card small{display:block;opacity:.75}' +
  '.tp-report .tp-pill{color:#fff;border-radius:10px;padding:1px 8px;white-space:nowrap;font-weight:600}' +
  '.tp-report .tp-map{width:100%;height:70vh;display:block;margin:8px 0;background:rgba(128,128,128,.08);cursor:grab;--tp-bg:#fff;user-select:none}' +
  '.tp-report .tp-map .tp-lbl-bg{fill:var(--tp-bg);fill-opacity:.92}.tp-report .tp-map .tp-lbl.same{opacity:.8}' +
  '.tp-report .tp-map-tools{display:flex;width:50%;flex-wrap:wrap;gap:6px 20px;align-items:center;opacity:.85}' +
  '.tp-report .tp-map-controls{display:flex;width:50%;flex-wrap:wrap;align-items:center;gap:6px;margin-top:8px;font-size:13px}' +
  '.tp-report .tp-map-area{display:grid;grid-template-columns:50% minmax(0,1fr);column-gap:24px;align-items:start}' +
  '.tp-report .tp-map-area .tp-map{width:100%}.tp-report .tp-map-key{padding:8px 0}.tp-report .tp-map-key h4{margin:0 0 12px}' +
  '.tp-report .tp-map-key .tp-legend{flex-direction:column;align-items:flex-start;gap:12px}' +
  '.tp-report .tp-views{display:flex;flex-wrap:wrap;gap:6px;flex-basis:100%}' +
  '.tp-report .tp-view{font:inherit;padding:4px 8px;border:1px solid #8b949e;border-radius:4px;background:transparent;color:inherit;cursor:pointer}' +
  '.tp-report .tp-view.on{background:#0969da;border-color:#0969da;color:#fff}' +
  '.tp-report .tp-chip{border:1.5px solid var(--c);border-radius:14px;padding:3px 10px;cursor:pointer;background:none;color:inherit;font:inherit}' +
  '.tp-report .tp-chip i{display:inline-block;width:9px;height:9px;border-radius:50%;background:var(--c);margin-right:6px}' +
  '.tp-report .tp-chip.off{opacity:.45;border-style:dashed}.tp-report .tp-chip.off i{background:none;border:1px solid var(--c)}' +
  '.tp-report .tp-pulse{animation:tpPulse 1s ease-in-out infinite}@keyframes tpPulse{50%{stroke-opacity:.2}}' +
  '.tp-report .tp-legend{display:flex;flex-wrap:wrap;gap:6px 16px;align-items:center}.tp-report .tp-legend svg{vertical-align:middle;margin-right:4px}' +
  '.tp-report .tp-alert{color:#fff;background:#b42318;padding:6px 10px;border-radius:4px}' +
  '@media(max-width:900px){.tp-report .tp-map-tools,.tp-report .tp-map-controls{width:100%}.tp-report .tp-map-area{grid-template-columns:1fr}.tp-report .tp-map-key .tp-legend{flex-direction:row;flex-wrap:wrap}}' +
  '.tp-report details{margin:8px 0}.tp-report summary{cursor:pointer;font-weight:600}';
function testpointReportMarkup(report) {
  const r = report.result, locs = r.locations;
  const count = k => locs.filter(l => l.status === k).length;
  const pill = k => `<span class="tp-pill" style="background:${TP_STATUS[k].color}">${esc(TP_STATUS[k].label)}</span>`;
  const cell = c => c && typeof c === 'object' ? c.html : esc(c);
  const table = (heads, rows) => '<table><thead><tr>' + heads.map(h => '<th>' + esc(h) + '</th>').join('') +
    '</tr></thead><tbody>' + rows.map(row => '<tr>' + row.map(c => '<td>' + cell(c) + '</td>').join('') + '</tr>').join('') + '</tbody></table>';
  const heads = ['Pos', 'Status', 'X (mm)', 'Y (mm)', 'Side', 'Reference TP', 'Reference net', 'Compared TP', 'Compared net', 'Notes'];
  const locRow = l => [l.id, { html: pill(l.status) }, fmt(l.x, 4), fmt(l.y, 4), l.side, tpLabels(l.before), l.before.length ? tpNets(l.before).join('\n') : '-',
    tpLabels(l.after), l.after.length ? tpNets(l.after).join('\n') : '-', l.notes.join('\n') || '-'];
  const severity = (a, b) => TP_ORDER.indexOf(a.status) - TP_ORDER.indexOf(b.status) || natCmp(a.id, b.id);
  const attention = locs.filter(l => l.status !== 'same').sort(severity), same = locs.filter(l => l.status === 'same');
  const nearMisses = locs.filter(l => l.nearMiss !== null);
  const swatch = k => `<svg width="16" height="16" viewBox="-8 -8 16 16">${k === 'same' ? `<circle r="5" fill="${TP_MAP_SAME}" fill-opacity=".55"/>` : testpointMarker(k, 'Top', 0, 0, 5)}</svg>`;
  const legend = '<div class="tp-legend">' + TP_ORDER.map(k => `<span>${swatch(k)}${esc(TP_STATUS[k].label)}</span>`).join('') +
    `<span><svg width="16" height="16" viewBox="-8 -8 16 16"><circle r="5" fill="${TP_MAP_SAME}" fill-opacity=".25" stroke="${TP_MAP_SAME}" stroke-dasharray="2 2"/></svg>Faded: testpoint on the ${report.mirror ? 'top' : 'bottom'} (far) side</span>` +
    '<span><svg width="22" height="16" viewBox="-11 -8 22 16"><path d="M-9 0H7" stroke="#e5484d" stroke-width="1.5" stroke-dasharray="4 3"/><circle cx="7" r="3" fill="#e5484d"/></svg>Near miss: dashed line to the old probe it probably should reuse</span>' +
    '<span>Dashed outline: reference board outline, where it differs</span></div>';
  const tools = '<div class="tp-map-tools"><label><input type="checkbox" class="tp-show-all"> Show names of unchanged testpoints</label>' +
    '<span>Scroll: zoom · Drag: pan · Double-click: reset · Hover: details</span></div>';
  return `<div class="tp-report"><style>${TP_REPORT_CSS}</style><h2>Testpoint comparison report</h2>` +
    `<p>Reference: ${esc(report.reference)}<br>Compared design: ${esc(report.candidate)}<br>Generated: ${esc(report.created)}</p>` +
    `<p>Reference: ${r.referenceCount} testpoints at ${locs.filter(l => l.before.length).length} probe positions | Compared design: ${r.candidateCount} testpoints at ${locs.filter(l => l.after.length).length} probe positions<br>` +
    `Testpoints are matched by probe position (same side, XY within ${fmt(r.tolerance, 6)} mm), not by name, because fixture probes cannot move.</p>` +
    '<div class="tp-cards">' + TP_ORDER.map(k => `<div class="tp-card" style="border-color:${TP_STATUS[k].color}"><b>${count(k)}</b>${esc(TP_STATUS[k].label)}<small>${esc(TP_STATUS[k].hint)}</small></div>`).join('') + '</div>' +
    (count('new') ? `<p class="tp-alert">${count('new')} testpoint position(s) are not on an existing probe: the bed-of-nails fixture cannot test them as is.` +
      (nearMisses.length ? ` ${nearMisses.length} of them are a near miss (${nearMisses.map(l => (l.after[0] || {}).label + ' ' + fmt(l.nearMiss, 4) + ' mm').join(', ')}): probably intended to reuse an old probe.` : '') + '</p>' : '') +
    r.warnings.map(w => '<p class="warn">' + esc(w) + '</p>').join('') +
    (!r.referenceCount || !r.candidateCount ? '<p class="warn">One or both designs have no detected testpoint pins. Check the detection rules and export contents.</p>' : '') +
    `<h3>Testpoint map (viewed from ${report.mirror ? 'bottom, mirrored' : 'top'})</h3>` + tools + testpointMapSvg(r, report.mirror) + legend +
    '<p style="opacity:.75">Pads are drawn with their actual copper on the board outline. Only changed probe positions are coloured and named; unchanged ones are grey and get their names when you zoom in (or tick the box above). Labels keep a readable size and a leader line connects a label that had to move away from its pad.</p>' +
    '<h3>Probe positions that changed</h3>' + (attention.length ? table(heads, attention.map(locRow)) : '<p>All probe positions are unchanged.</p>') +
    `<details><summary>Unchanged probe positions (${same.length})</summary>${same.length ? table(heads, same.map(locRow)) : '<p>None.</p>'}</details>` +
    '<h3>Net testpoint coverage changes</h3>' +
    (r.nets.length ? table(['Net', 'Change', 'Reference testpoints', 'Compared testpoints'], r.nets.map(n => [n.net, n.status, n.before.join(', ') || '-', n.after.join(', ') || '-'])) : '<p>No net coverage changes.</p>') +
    `<details><summary>Changes by testpoint name (${r.rows.filter(row => row.status !== 'Unchanged').length})</summary>` +
    (r.rows.some(row => row.status !== 'Unchanged') ? table(['Testpoint', 'Status', 'Changed fields', 'Reference', 'Compared design', 'Movement (mm)'],
      r.rows.filter(row => row.status !== 'Unchanged').map(row => [row.label, row.status, row.changes.join(', ') || '-', testpointDetails(row.before), testpointDetails(row.after),
        row.before && row.after ? fmt(Math.hypot(row.after.x - row.before.x, row.after.y - row.before.y), 6) : '-'])) : '<p>No testpoint changes.</p>') + '</details>' +
    '<p style="opacity:.75">Detection: TP references or testpoint / POGOPAD part types or footprints; arbitrary pads and vias are excluded. All dimensions in mm, using the original board origins of both files. Near miss: a new position within 2 mm of a reference probe on the same side.</p></div>';
}
function testpointReportCsv(report) {
  const r = report.result;
  const severity = (a, b) => TP_ORDER.indexOf(a.status) - TP_ORDER.indexOf(b.status) || natCmp(a.id, b.id);
  const rows = [['Reference', report.reference], ['Compared design', report.candidate], ['Generated', report.created],
    ['Matching', `By probe position: same side and XY within ${fmt(r.tolerance, 6)} mm; TP references or testpoint / POGOPAD type or footprint`],
    ['Reference testpoint pins', r.referenceCount], ['Compared testpoint pins', r.candidateCount],
    ...TP_ORDER.map(k => [TP_STATUS[k].label, r.locations.filter(l => l.status === k).length]),
    ...r.warnings.map(w => ['Warning', w]),
    ...(!r.referenceCount || !r.candidateCount ? [['Warning', 'One or both designs have no detected testpoint pins.']] : []),
    [], ['Position', 'Status', 'X (mm)', 'Y (mm)', 'Side', 'Reference testpoints', 'Reference nets', 'Compared testpoints', 'Compared nets', 'Notes'],
    ...[...r.locations].sort(severity).map(l => [l.id, TP_STATUS[l.status].label, fmt(l.x, 6), fmt(l.y, 6), l.side, tpLabels(l.before),
      l.before.length ? tpNets(l.before).join(', ') : '', tpLabels(l.after), l.after.length ? tpNets(l.after).join(', ') : '', l.notes.join('; ')]),
    [], ['Testpoint', 'Status by name', 'Changed fields', 'Reference details', 'Compared details', 'Movement (mm)'],
    ...r.rows.map(row => [row.label, row.status, row.changes.join(', '), testpointDetails(row.before), testpointDetails(row.after),
      row.before && row.after ? fmt(Math.hypot(row.after.x - row.before.x, row.after.y - row.before.y), 6) : '']),
    [], ['Net', 'Coverage change', 'Reference testpoints', 'Compared testpoints'],
    ...r.nets.map(n => [n.net, n.status, n.before.join(', '), n.after.join(', ')])];
  return '\uFEFF' + rows.map(row => row.map(value => {
    const s = String(value);
    return '"' + (/^[\s]*[=+\-@]/.test(s) ? "'" + s : s).replace(/"/g, '""') + '"';
  }).join(',')).join('\r\n');
}
let tpReport = null, tpBusy = false, tpMirrorTouched = false;
function invalidateTestpointReport() {
  tpReport = null;
  $('tpReport').innerHTML = '';
  $('tpMessage').textContent = '';
  $('tpExportHtml').disabled = $('tpExportCsv').disabled = true;
}
function syncTestpointSources() {
  for (const slot of ['Reference', 'Candidate']) {
    const select = $('tp' + slot + 'Source');
    for (const option of select.options) if (option.value !== 'file') {
      const v = variants[option.value];
      option.disabled = !v.model;
      option.textContent = (option.value === 'primary' ? 'Loaded primary' : 'Loaded comparison') + (v.model ? ': ' + v.files.layout : ' (not loaded)');
    }
    $('tp' + slot + 'FileLabel').hidden = select.value !== 'file';
  }
}
async function testpointSource(slot) {
  const source = $('tp' + slot + 'Source').value;
  if (source !== 'file') {
    const v = variants[source];
    if (!v.model) throw new Error(slot + ': selected layout is no longer loaded.');
    return { model: v.model, name: v.files.layout };
  }
  const file = $('tp' + slot + 'File').files[0];
  if (!file) throw new Error(slot + ': choose a layout ASCII file.');
  const text = await file.text();
  if (!isLayout(text)) throw new Error(file.name + ': not a recognised layout ASCII file (schematics / netlists are not supported here).');
  const model = buildModel(parseLayout(text));
  if (!model.items.length || !model.bb || !model.bb.every(Number.isFinite)) throw new Error(file.name + ': no valid drawable layout geometry found.');
  return { model, name: file.name };
}
async function runTestpointComparison() {
  if (tpBusy) return;
  invalidateTestpointReport();
  tpBusy = true;
  const controls = [...document.querySelectorAll('#tpSources input, #tpSources select'), $('tpRun')];
  controls.forEach(el => { el.disabled = true; });
  $('tpMessage').textContent = 'Comparing...';
  try {
    const tolerance = +$('tpTolerance').value;
    if ($('tpTolerance').value === '' || !Number.isFinite(tolerance) || tolerance < 0) throw new Error('Same-position tolerance must be a number of 0 mm or more.');
    const reference = await testpointSource('Reference'), candidate = await testpointSource('Candidate');
    const result = compareTestpoints(reference.model, candidate.model, { tolerance });
    if (!tpMirrorTouched) $('tpMirror').checked = result.locations.filter(l => l.side === 'Bottom').length > result.locations.length / 2;
    tpReport = { reference: reference.name, candidate: candidate.name, created: new Date().toISOString(), mirror: $('tpMirror').checked, result };
    $('tpReport').innerHTML = testpointReportMarkup(tpReport);
    tpMapRefresh();
    $('tpMessage').textContent = '';
    $('tpExportHtml').disabled = $('tpExportCsv').disabled = false;
  } catch (e) {
    console.error('Testpoint comparison failed:', e);
    invalidateTestpointReport();
    $('tpMessage').textContent = 'Comparison failed: ' + e.message;
  } finally {
    tpBusy = false;
    controls.forEach(el => { el.disabled = false; });
  }
}
function downloadTestpointReport(format) {
  if (!tpReport) { $('tpMessage').textContent = 'Run a comparison before exporting.'; return; }
  const content = format === 'csv' ? testpointReportCsv(tpReport) :
    '<!DOCTYPE html><html lang="en"><meta charset="utf-8"><title>Testpoint comparison report</title><style>body{font:14px Arial;margin:24px;color:#222}table{border-collapse:collapse;width:100%}td,th{border:1px solid #aaa;padding:6px;text-align:left;vertical-align:top;white-space:pre-line;overflow-wrap:anywhere}th{background:#eee}.warn{color:#943b00}@media print{thead{display:table-header-group}tr{break-inside:avoid}}</style>' +
    testpointReportMarkup(tpReport) + `<script>${tpPlaceLabels}\n${tpMapInit}\ntpMapInit(document.body)();<\/script></html>`;
  const url = URL.createObjectURL(new Blob([content], { type: format === 'csv' ? 'text/csv;charset=utf-8' : 'text/html;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url; link.download = 'testpoint-comparison.' + format;
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
$('btnTestpoints').onclick = () => {
  syncTestpointSources();
  if (!tpReport && !$('tpReferenceFile').files.length && !$('tpCandidateFile').files.length) {
    $('tpReferenceSource').value = variants.primary.model ? 'primary' : 'file';
    $('tpCandidateSource').value = variants.comparison.model ? 'comparison' : 'file';
    syncTestpointSources();
  }
  $('tpDialog').showModal();
};
$('tpClose').onclick = () => $('tpDialog').close();
$('tpDialog').addEventListener('keydown', e => e.stopPropagation());
for (const slot of ['Reference', 'Candidate']) {
  $('tp' + slot + 'Source').onchange = () => { invalidateTestpointReport(); syncTestpointSources(); };
  $('tp' + slot + 'File').onchange = invalidateTestpointReport;
}
$('tpRun').onclick = runTestpointComparison;
const tpMapRefresh = tpMapInit($('tpReport'));
$('tpTolerance').onchange = invalidateTestpointReport;
$('tpMirror').onchange = () => {
  tpMirrorTouched = true;
  if (tpReport) { tpReport.mirror = $('tpMirror').checked; $('tpReport').innerHTML = testpointReportMarkup(tpReport); tpMapRefresh(); }
};
$('tpExportHtml').onclick = () => downloadTestpointReport('html');
$('tpExportCsv').onclick = () => downloadTestpointReport('csv');

// ---------- layers panel ----------
function changeLayerVisibility(id, action) {
  const model = variants[id].model;
  if (!model) return;
  if (action === 'selected') {
    if (model.disabledLayerSelection) {
      for (const [key, layer] of Object.entries(model.layers)) layer.vis = model.disabledLayerSelection.has(key);
      model.disabledLayerSelection = null;
    } else {
      model.disabledLayerSelection = new Set(Object.keys(model.layers).filter(key => model.layers[key].vis));
      for (const layer of Object.values(model.layers)) layer.vis = false;
    }
  } else if (action === 'all' || action === 'none') {
    for (const layer of Object.values(model.layers)) layer.vis = action === 'all';
  } else throw new Error('Unknown layer visibility action: ' + action);
  syncLayerChecks();
}
function updateLayerBulkControls() {
  $('layerBulkControls').hidden = !variants.comparison.model;
  for (const row of $('layerBulkControls').querySelectorAll('[data-layer-variant]')) {
    const id = row.dataset.layerVariant, model = variants[id].model;
    const label = id === 'primary' ? 'Primary' : 'Comparison';
    row.hidden = id === 'comparison' && !model;
    for (const button of row.querySelectorAll('button')) {
      const selected = button.dataset.layerAction === 'selected';
      const restoring = !!(model && model.disabledLayerSelection);
      if (selected) button.textContent = restoring ? 'Re-enable selected' : 'Disable selected';
      button.disabled = !model || (selected && !restoring && !Object.values(model.layers).some(l => model.byLayer[l.num] && l.vis));
      button.setAttribute('aria-label', label + ': ' + button.textContent);
      button.title = selected
        ? (restoring ? 'Restore the exact layer selection saved by Disable selected' : 'Remember the checked layers and disable them temporarily')
        : (button.dataset.layerAction === 'all' ? 'Enable' : 'Disable') + ' every ' + id + ' layer';
    }
  }
}
// Layer list order follows the board stackup, top to bottom:
// documentation, silk, paste, mask, copper 1..n, then the same mirrored for the bottom;
// layers without a side follow, and outline / keepouts / drills close the list.
const STACK_TYPE = { COMPONENT: 0, ASSEMBLY: 1, DOCUMENT: 1, SILK_SCREEN: 2, PASTE_MASK: 3, SOLDER_MASK: 4 };
function stackRank(l) {
  if (l.pseudo) return 900 + ({ BOARD: 0, KEEPOUT: 1, DRILL: 2 }[l.num] || 0);
  if (l.copper) return 200 + (+l.num || 0);
  const t = STACK_TYPE[(l.type || '').toUpperCase()], k = t == null ? 5 : t;
  if (l.side === 'top') return 100 + k;
  if (l.side === 'bottom') return 700 - k;
  return 800;
}
function buildLayerPanel() {
  const box = $('layers'); box.innerHTML = '';
  const compared = !!variants.comparison.model;
  const widthChanged = box.classList.contains('comparing') !== compared;
  box.classList.toggle('comparing', compared);
  $('left').classList.toggle('comparing', compared);
  if (widthChanged) resize();
  updateLayerBulkControls();
  $('layerHint').hidden = !compared;
  if (!D) return;
  if (compared) {
    const head = document.createElement('div'); head.className = 'layerHead';
    for (const id of ['primary', 'comparison']) {
      const v = variants[id], label = id === 'primary' ? 'Primary' : 'Comparison';
      const span = document.createElement('span');
      const hidden = !v.visible || (id === 'comparison' && state.comparisonOpacity === 0);
      span.className = id + (hidden ? ' muted' : '');
      span.textContent = label;
      span.title = label + ': ' + v.files.layout + (hidden ? ' (layout hidden; layer settings still editable)' : '');
      if (id === 'comparison') {
        const caption = document.createElement('span'); caption.textContent = 'Layer';
        head.appendChild(caption);
      }
      head.appendChild(span);
    }
    head.appendChild(document.createElement('span')); // the per-row delete column
    box.appendChild(head);
  }
  const primary = variants.primary.model, comparison = variants.comparison.model;
  const ls = Object.values({ ...primary.layers, ...(comparison ? comparison.layers : {}) })
    .map(l => primary.byLayer[l.num] ? primary.layers[l.num] : l)
    .filter(l => primary.byLayer[l.num] || (comparison && comparison.byLayer[l.num]));
  ls.sort((a, b) => stackRank(a) - stackRank(b) || String(a.num).localeCompare(String(b.num), undefined, { numeric: true }));
  for (const l of ls) {
    const row = document.createElement('div'); row.className = 'lrow';
    row.dataset.layer = l.num;
    const addControls = id => {
      const model = variants[id].model, layer = model && model.byLayer[l.num] && model.layers[l.num];
      const label = id === 'primary' ? 'Primary' : 'Comparison';
      const cell = document.createElement('span'); cell.className = 'layerCell ' + id;
      const cb = document.createElement('input'); cb.type = 'checkbox';
      cb.checked = !!(layer && layer.vis); cb.disabled = !layer;
      cb.title = layer ? `${label}: ${layer.name} (${layer.num}) - ${model.byLayer[l.num].length} items` : `${label}: layer ${l.num} not present`;
      cb.setAttribute('aria-label', cb.title);
      cb.onchange = () => { layer.vis = cb.checked; syncLayerChecks(); };
      if (id === 'primary') cell.appendChild(cb);
      if (layer) {
        const col = document.createElement('input'); col.type = 'color';
        col.value = /^#[0-9a-f]{6}$/i.test(layer.color) ? layer.color : '#888888';
        col.title = `${label}: ${layer.name} color`; col.setAttribute('aria-label', col.title);
        col.oninput = () => {
          layer.color = col.value;
          if (!layer.pseudo) { const ks = OBJ_TYPES.map(t => t.k), shown = ks.filter(k => layer.oc[k]); for (const k of shown.length ? shown : ks) layer.oc[k] = col.value; }
          syncLayerChecks();
        };
        layer.cb = cb; layer.ci = col;
        cell.appendChild(col);
      } else {
        const missing = document.createElement('span'); missing.textContent = '-'; missing.title = cb.title;
        cell.appendChild(missing);
      }
      if (id === 'comparison') cell.appendChild(cb);
      row.appendChild(cell);
    };
    addControls('primary');
    const label = document.createElement('span'); label.className = 'layerLabel';
    label.innerHTML = `<span class="ln">${esc(l.pseudo || l.synthetic ? l.name : l.num + ' ' + l.name)}</span><span class="lc" title="Primary item count">${primary.byLayer[l.num] ? primary.byLayer[l.num].length : '-'}</span>`;
    const activeLayer = D.byLayer[l.num] && D.layers[l.num];
    const name = label.querySelector('.ln');
    name.title = `${l.name} (${l.num}) - click: draw on top of all layers (click again for normal order) · double-click: show only this layer · checkbox: show / hide · in Inspect / edit: ${activeVariant}` + (activeLayer ? '' : ' (layer not present)');
    name.onclick = () => {
      if (!activeLayer) return;
      if (D.topLayer === l.num && activeLayer.vis) D.topLayer = null;
      else { D.topLayer = l.num; activeLayer.vis = true; }
      syncLayerChecks();
    };
    name.ondblclick = () => { if (activeLayer) { D.topLayer = l.num; for (const o of Object.values(D.layers)) o.vis = o === activeLayer || o.num === 'BOARD'; syncLayerChecks(); } };
    row.appendChild(label);
    if (compared) addControls('comparison');
    const delId = layerDeleteTarget(l);
    if (delId) {
      const del = document.createElement('button');
      del.type = 'button'; del.className = 'layerDel'; del.textContent = '×';
      const delLabel = delId === 'primary' ? 'Primary' : 'Comparison';
      del.title = `Delete the ${delLabel} layer "${l.name}" from the open design; the file stays on disk`;
      del.setAttribute('aria-label', del.title);
      del.onclick = e => { e.stopPropagation(); deleteLayer(delId, l.num); };
      row.appendChild(del);
    }
    row.classList.toggle('top', D.topLayer != null && String(D.topLayer) === String(l.num));
    box.appendChild(row);
  }
  renderPanelLayers();
}
// A layer can be deleted when its files are part of an open Gerber set (the
// additive import can add them back). A layer in both designs is deleted from
// the variant picked in Inspect / edit.
function layerDeleteTarget(l) {
  const order = activeVariant === 'comparison' ? ['comparison', 'primary'] : ['primary', 'comparison'];
  for (const id of order) {
    const v = variants[id], m = v.model;
    if (m && m.layers[l.num] && m.gerberDesign && Array.isArray(v.gerberSources) && Gerber.sourcesForLayers(m, [l.num]).length) return id;
  }
  return null;
}
async function deleteLayer(id, num) {
  const v = variants[id], model = v.model;
  if (!model || !model.layers[num] || !Array.isArray(v.gerberSources)) return;
  const layer = model.layers[num], files = Gerber.sourcesForLayers(model, [num]);
  if (!files.length) return;
  const entries = Gerber.withoutLayers(v.gerberSources, model, [num]);
  if (entries.length === v.gerberSources.length) { alert('That layer has no source file to remove.'); return; }
  if (!entries.length) { alert('A design needs at least one layer. Import another design instead.'); return; }
  const label = id === 'primary' ? 'Primary' : 'Comparison';
  if (!confirm(`Delete the ${label} layer "${layer.name}" from the open design?\n\n` +
    `${files.length === 1 ? 'File' : 'Files'} leaving the design:\n  ${files.join('\n  ')}\n\n` +
    `${files.length === 1 ? 'It stays' : 'They stay'} on disk; drop ${files.length === 1 ? 'it' : 'them'} again to bring the layer back.` +
    (layer.copper ? '\n\nThe remaining copper layers are renumbered from the top.' : ''))) return;
  try {
    await loadGerberSet(entries, mergeSetLabel(v.files.layout, entries), id, { preserveView: true, keepStyling: true, priority: true });
  } catch (e) { console.error(e); alert('Could not delete the layer:\n' + e.message); }
}
function syncLayerChecks() {
  if (!D) return;
  updateLayerBulkControls();
  for (const v of Object.values(variants)) for (const l of Object.values(v.model ? v.model.layers : {})) {
    if (l.cb) l.cb.checked = !!l.vis;
    if (l.ci) l.ci.value = /^#[0-9a-f]{6}$/i.test(l.color) ? l.color : '#888888';
  }
  for (const row of $('layers').querySelectorAll('.lrow')) row.classList.toggle('top', D.topLayer != null && String(D.topLayer) === row.dataset.layer);
  $('chkLabels').checked = state.typeVis.refdes || state.typeVis.attr;
  if (!$('dlgColors').hidden) buildColorGrid();
  updatePresetButtons();
  requestDraw();
  if (mode3d && view3d) view3d.layersChanged();
}

// ---------- display colors dialog (layer x object type) ----------
const PAL = ['#000000', '#000080', '#008000', '#008080', '#800000', '#800080', '#808000', '#808080', '#c0c0c0', '#0000ff', '#00ff00', '#00ffff', '#ff0000', '#ff00ff', '#ffff00', '#ffffff',
  '#e05050', '#4a7cff', '#e0a030', '#40c060', '#c060e0', '#30c0c0', '#f0f0f0', '#d8b0ff', '#b0b0a0', '#7f8fbf', '#ff8c00', '#ff69b4', '#ffd700', '#8fbc8f', '#a0522d', '#6a5acd'];
let palSel = '#ff0000', dcVisOnly = false;
const COLOR_KEY = 'padsAsciiViewer.displayColors.v1';
const COMPARISON_COLOR_KEY = 'padsAsciiViewer.displayColors.comparison.v1';
const colorStorageKey = (id = activeVariant) => id === 'comparison' ? COMPARISON_COLOR_KEY : COLOR_KEY;
const layerKey = l => l.pseudo ? l.num : l.name;
const gridLayers = () => Object.values(D.layers).filter(l => !l.pseudo && D.byLayer[l.num])
  .sort((a, b) => (!!b.copper - !!a.copper) || (a.num - b.num));

function buildPalette() {
  const box = $('pal'); box.innerHTML = '';
  const add = (c, cls, html = '') => {
    const d = document.createElement('div'); d.className = 'sw ' + cls; d.innerHTML = html;
    if (c && c !== 'off') d.style.background = c;
    d.title = c === 'off' ? 'Hidden (×)' : c || 'Custom color…';
    if (c === palSel) d.classList.add('sel');
    box.appendChild(d); return d;
  };
  add('off', 'off', '×').onclick = () => { palSel = 'off'; buildPalette(); };
  for (const c of PAL) add(c, '').onclick = () => { palSel = c; buildPalette(); };
  const cu = add(null, 'custom' + (PAL.includes(palSel) || palSel === 'off' ? '' : ' sel'), `<input type="color" value="${palSel === 'off' ? '#ff0000' : palSel}">`);
  if (!PAL.includes(palSel) && palSel !== 'off') cu.style.background = palSel;
  cu.querySelector('input').onchange = e => { palSel = e.target.value; buildPalette(); };
}
// paint one grid cell with the selected palette color (or hide it)
function paintCell(l, k, c = palSel) { l.oc[k] = c === 'off' ? null : c; if (c !== 'off') l.vis = true; }
function paintRow(l, c = palSel) { for (const t of OBJ_TYPES) paintCell(l, t.k, c); if (c !== 'off') l.color = c; }

function buildColorGrid() {
  const g = $('dcGrid');
  const ls = gridLayers().filter(l => !dcVisOnly || l.vis);
  let h = '<thead><tr><th>#</th><th style="min-width:150px">Layers / object types</th>';
  for (const t of OBJ_TYPES) h += `<th class="vt" data-k="${t.k}" title="Click: paint the whole column with the selected color"><div>${t.name}</div></th>`;
  h += `</tr><tr><th><input type="checkbox" id="dcVisOnly" ${dcVisOnly ? 'checked' : ''} title="List only enabled layers"></th><th style="text-align:right;padding-right:6px;font-weight:normal">Visible only / types on</th>`;
  for (const t of OBJ_TYPES) h += `<th><input type="checkbox" data-tk="${t.k}" ${state.typeVis[t.k] ? 'checked' : ''} title="Show ${esc(t.name)} on all layers"></th>`;
  h += '</tr></thead><tbody>';
  for (const l of ls) {
    h += `<tr class="${l.vis ? '' : 'off'}" data-l="${esc(String(l.num))}"><td><input type="checkbox" ${l.vis ? 'checked' : ''} title="Layer on/off"></td><td class="nm" title="Click: paint the whole row with the selected color">${esc(l.num + '  ' + l.name)}</td>`;
    for (const t of OBJ_TYPES) {
      const c = l.oc[t.k], n = (l.tc || {})[t.k] || 0;
      h += `<td class="c${n ? '' : ' empty'}" data-k="${t.k}" style="${c ? 'background:' + c : ''}" title="${esc(l.name)} – ${t.name}: ${n} item(s)${c ? '' : ' (hidden)'}">${c ? '' : '×'}</td>`;
    }
    h += '</tr>';
  }
  g.innerHTML = h + '</tbody>';
  // pin the checkbox row directly below the (variable-height) column titles
  const top = g.tHead.rows[0].offsetHeight;
  for (const th of g.tHead.rows[1].cells) th.style.top = top + 'px';
  buildOther();
}
function buildOther() {
  const box = $('dcOther'); box.innerHTML = '';
  const entry = (label, get, set, vis) => {
    const lb = document.createElement('label');
    lb.innerHTML = (vis ? `<input type="checkbox" ${vis.get() ? 'checked' : ''}>` : '') + `<span>${label}</span>`;
    const sw = document.createElement('div'); sw.className = 'sw'; sw.style.background = get(); sw.title = 'Click: apply the selected color';
    sw.onclick = () => { if (palSel === 'off') { if (vis) vis.set(false); } else { set(palSel); if (vis) vis.set(true); } syncLayerChecks(); };
    if (vis) lb.querySelector('input').onchange = e => { vis.set(e.target.checked); syncLayerChecks(); };
    box.append(lb, sw);
  };
  entry('Background', () => state.bg, c => state.bg = c);
  entry('Selection', () => state.selColor, c => state.selColor = c);
  for (const n of ['BOARD', 'DRILL', 'KEEPOUT']) {
    const l = D.layers[n];
    if (l && D.byLayer[n]) entry(l.name, () => l.color, c => l.color = c, { get: () => l.vis, set: v => l.vis = v });
  }
}
$('dcGrid').addEventListener('click', e => {
  const t = e.target, tr = t.closest('tr'), th = t.closest('th.vt');
  if (t.id === 'dcVisOnly') { dcVisOnly = t.checked; return buildColorGrid(); }
  if (t.dataset.tk) { state.typeVis[t.dataset.tk] = t.checked; return syncLayerChecks(); }
  if (th) { for (const l of gridLayers()) paintCell(l, th.dataset.k); return syncLayerChecks(); }
  if (!tr || !tr.dataset.l) return;
  const l = D.layers[tr.dataset.l];
  if (t.type === 'checkbox') l.vis = t.checked;
  else if (t.classList.contains('nm')) paintRow(l);
  else if (t.classList.contains('c')) paintCell(l, t.dataset.k);
  else return;
  syncLayerChecks();
});
$('dcGrid').addEventListener('contextmenu', e => {
  const td = e.target.closest('td.c'); if (!td) return;
  e.preventDefault();
  paintCell(D.layers[td.closest('tr').dataset.l], td.dataset.k, 'off');
  syncLayerChecks();
});
function colorConfig() {
  const layers = {};
  for (const l of Object.values(D.layers)) layers[layerKey(l)] = { vis: !!l.vis, color: l.color, oc: l.oc && !l.pseudo ? Object.assign({}, l.oc) : undefined };
  return { layers, typeVis: Object.assign({}, state.typeVis), bg: state.bg, selColor: state.selColor };
}
function applyColorConfig(cfg, model = D, globals = true) {
  if (globals) {
    if (cfg.typeVis) Object.assign(state.typeVis, cfg.typeVis);
    if (cfg.bg) state.bg = cfg.bg;
    if (cfg.selColor) state.selColor = cfg.selColor;
  }
  for (const l of Object.values(model.layers)) {
    const s = (cfg.layers || {})[layerKey(l)];
    if (!s) continue;
    l.vis = !!s.vis; if (s.color) l.color = s.color;
    if (s.oc && !l.pseudo) for (const t of OBJ_TYPES) if (t.k in s.oc) l.oc[t.k] = s.oc[t.k];
  }
}
function loadSavedColors(id = activeVariant) { try { return JSON.parse(localStorage.getItem(colorStorageKey(id)) || 'null'); } catch (e) { console.warn('Could not load saved ' + id + ' display colors:', e); return null; } }
const dcMsg = m => { $('dcMsg').textContent = m; clearTimeout(dcMsg.t); dcMsg.t = setTimeout(() => $('dcMsg').textContent = '', 4000); };
function openColors() {
  if (!D) return;
  $('dlgColors').hidden = false;
  buildPalette(); buildColorGrid();
}
$('btnColors').onclick = () => $('dlgColors').hidden ? openColors() : ($('dlgColors').hidden = true);
$('dcClose').onclick = () => $('dlgColors').hidden = true;
$('dcAssignAll').onclick = () => { for (const l of gridLayers()) paintRow(l); syncLayerChecks(); };
$('dcDefaults').onclick = () => {
  for (const t of OBJ_TYPES) state.typeVis[t.k] = true;
  state.bg = '#0b0b0f'; state.selColor = '#ffffff';
  for (const l of Object.values(D.layers)) applyDefaultStyle(l);
  syncLayerChecks(); dcMsg('Defaults restored (not saved).');
};
$('dcSave').onclick = () => { try { localStorage.setItem(colorStorageKey(), JSON.stringify(colorConfig())); dcMsg('Saved - applied to ' + activeVariant + ' layouts you open.'); } catch (e) { dcMsg('Could not save: ' + e.message); } };
$('dcLoad').onclick = () => { const s = loadSavedColors(); if (!s) return dcMsg('Nothing saved yet.'); applyColorConfig(s); syncLayerChecks(); dcMsg('Saved settings applied.'); };
$('dcDelete').onclick = () => { localStorage.removeItem(colorStorageKey()); dcMsg('Saved settings deleted.'); };
{ // drag the dialog by its title bar
  const dlg = $('dlgColors');
  $('dcTitle').addEventListener('mousedown', e => {
    if (e.target.id === 'dcClose') return;
    const r = dlg.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
    const mv = ev => { dlg.style.left = Math.max(0, ev.clientX - dx) + 'px'; dlg.style.top = Math.max(0, ev.clientY - dy) + 'px'; };
    const up = () => { window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up); };
    window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up);
    e.preventDefault();
  });
}
$('layerBulkControls').onclick = e => {
  const button = e.target.closest('button[data-layer-action]');
  if (!button || button.disabled) return;
  changeLayerVisibility(button.closest('[data-layer-variant]').dataset.layerVariant, button.dataset.layerAction);
};
// Layer presets. A preset id answers "should this layer be on?" for every layer:
//   all | none | top | bottom | copper | drill          (buttons)
//   top:<kind> | bottom:<kind>, kind = fab|copper|mask|silk   (Top / Bottom menus)
//   inner | cu:<layer num>                                (Copper menu)
const T_ = l => (l.type || '').toUpperCase();
const isMech = l => l.num === 'BOARD' || l.num === 'DRILL';
function presetVis(p, l) {
  const t = T_(l);
  const [a, kind] = p.split(':');
  if (a === 'cu') return isMech(l) || String(l.num) === kind;
  if ((a === 'top' || a === 'bottom') && kind) {
    const on = l.side === a;
    switch (kind) {
      case 'fab': return isMech(l) || (on && (!!l.copper || t === 'SOLDER_MASK' || t === 'PASTE_MASK' || t === 'SILK_SCREEN'));
      case 'copper': return isMech(l) || (on && !!l.copper);
      case 'mask': return l.num === 'BOARD' || (on && (!!l.copper || t === 'SOLDER_MASK' || t === 'PASTE_MASK'));
      case 'silk': return l.num === 'BOARD' || (on && (t === 'SILK_SCREEN' || t === 'SOLDER_MASK'));
    }
  }
  const def = defaultLayerStyle(l).vis;
  switch (p) {
    case 'all': return true;
    case 'none': return false;
    case 'copper': return !!l.copper || !!l.pseudo;
    case 'top': case 'bottom': return l.pseudo ? def : l.side === p && def;
    case 'inner': return l.copper ? l.side === 'inner' : isMech(l);
    case 'drill': return isMech(l) || t === 'DRILL';
  }
  return !!l.vis;
}
const presentLayers = () => Object.values(D.layers).filter(l => D.byLayer[l.num]);
function presetAvailable(p) {
  const has = f => presentLayers().some(f);
  const [a, kind] = p.split(':');
  if (a === 'cu') return has(l => String(l.num) === kind);
  if (kind === 'fab') return has(l => l.side === a && /^(SOLDER_MASK|PASTE_MASK|SILK_SCREEN)$/.test(T_(l)));
  if (kind === 'copper') return has(l => l.side === a && l.copper);
  if (kind === 'mask') return has(l => l.side === a && (T_(l) === 'SOLDER_MASK' || T_(l) === 'PASTE_MASK'));
  if (kind === 'silk') return has(l => l.side === a && T_(l) === 'SILK_SCREEN');
  if (p === 'inner') return presentLayers().filter(l => l.copper && l.side === 'inner').length > 1;
  if (p === 'drill') return has(l => l.num === 'DRILL' || T_(l) === 'DRILL');
  return true;
}
// Menu entries for the ▾ next to Top, Bottom and Copper
function presetMenuItems(group) {
  if (group === 'top' || group === 'bottom') {
    const S = group === 'top' ? 'Top' : 'Bottom';
    return [
      { p: group, label: S + ' side', sub: 'default view' },
      { p: group + ':fab', label: 'Fabrication', sub: 'copper, mask, paste, silk' },
      { p: group + ':copper', label: S + ' copper only' },
      { p: group + ':mask', label: 'Solder mask + paste', sub: 'over copper' },
      { p: group + ':silk', label: 'Silkscreen', sub: 'over mask' },
    ];
  }
  const cu = presentLayers().filter(l => l.copper).sort((a, b) => a.num - b.num);
  const items = [{ p: 'copper', label: 'All copper' }];
  if (cu.some(l => l.side === 'inner')) items.push({ p: 'inner', label: 'All inner layers' });
  items.push('-');
  for (const l of cu) items.push({ p: 'cu:' + l.num, label: l.name, sub: 'L' + l.num });
  return items;
}
const presetGroup = p => p.startsWith('cu:') || p === 'inner' ? 'copper' : p.split(':')[0];
const allPresetIds = () => ['all', 'none', 'drill', ...['top', 'bottom', 'copper'].flatMap(g => presetMenuItems(g).filter(i => i !== '-').map(i => i.p))];
let lastPreset = null; // several presets can give the same layers (Top copper only = L1 alone); prefer the one picked
function activePreset() {
  if (!D) return null;
  const layers = Object.values(D.layers);
  const matches = p => presetAvailable(p) && layers.every(l => !!l.vis === presetVis(p, l));
  if (lastPreset && matches(lastPreset)) return lastPreset;
  return allPresetIds().find(matches) || null;
}
function updatePresetButtons() {
  const on = activePreset(), group = on && presetGroup(on), restoring = !!(D && D.disabledLayerSelection);
  const none = document.querySelector('.headBtns [data-p=none]');
  none.textContent = restoring ? 'Restore' : 'None';
  none.title = restoring ? 'Bring back the layers that were checked before None' : 'Hide every layer; the checked layers are remembered so Restore brings them back';
  for (const b of document.querySelectorAll('#left button[data-p], #left button[data-menu]')) {
    const p = b.dataset.p || b.dataset.menu;
    b.disabled = !D || (b.dataset.p ? !presetAvailable(p) : false);
    const lit = b.dataset.p ? (presetGroup(p) === p ? group === p : on === p) : group === p;
    b.classList.toggle('on', !!lit);
    if (b.dataset.p) b.setAttribute('aria-pressed', String(!!lit));
  }
  // name the sub-preset in use on its group button's tooltip
  for (const g of ['top', 'bottom', 'copper']) {
    const b = $('layerBtns').querySelector(`[data-p=${g}]`);
    const item = group === g && on !== g && presetMenuItems(g).find(i => i.p === on);
    b.dataset.base = b.dataset.base || b.title;
    b.title = item ? `Showing: ${item.label} · click: ${b.dataset.base}` : b.dataset.base;
  }
  if (!$('presetMenu').hidden) openPresetMenu(openMenuFor, false);
}
function applyPreset(p) {
  if (p === 'none') { lastPreset = null; return changeLayerVisibility(activeVariant, 'selected'); } // hide and remember, or restore
  if (D.disabledLayerSelection) D.disabledLayerSelection = null; // a new choice replaces the remembered set
  lastPreset = p;
  const [a, kind] = p.split(':');
  // in 3D the side presets turn the board to that side; Top and Bottom themselves
  // also bring back the realistic 3D layers (the 3D default view)
  if (mode3d && (a === 'top' || a === 'bottom')) {
    if (view3d) view3d.goTo(a);
    if (!kind && variants.primary.model) { realistic3dVis(variants.primary.model); syncLayerChecks(); return; }
  } else if (a === 'top' || a === 'bottom') setSide(a);
  else if (a === 'cu') { const l = D.layers[kind]; if (l && (l.side === 'top' || l.side === 'bottom')) setSide(l.side); }
  for (const l of Object.values(D.layers)) l.vis = presetVis(p, l);
  syncLayerChecks();
}
let openMenuFor = null;
function closePresetMenu() {
  $('presetMenu').hidden = true; openMenuFor = null;
  for (const c of $('layerBtns').querySelectorAll('[data-menu]')) c.setAttribute('aria-expanded', 'false');
}
function openPresetMenu(group, focus = true) {
  const menu = $('presetMenu'), caret = $('layerBtns').querySelector(`[data-menu=${group}]`), on = activePreset();
  menu.innerHTML = presetMenuItems(group).map(i => i === '-' ? '<hr>' :
    `<button role="menuitemradio" aria-checked="${i.p === on}" data-p="${esc(i.p)}"${presetAvailable(i.p) ? '' : ' disabled title="This design has no layers for it"'}><span class="tick">${i.p === on ? '✓' : ''}</span>${esc(i.label)}${i.sub ? `<span class="sub">${esc(i.sub)}</span>` : ''}</button>`).join('');
  menu.setAttribute('aria-label', { top: 'Top side presets', bottom: 'Bottom side presets', copper: 'Copper layers' }[group]);
  openMenuFor = group;
  for (const c of $('layerBtns').querySelectorAll('[data-menu]')) c.setAttribute('aria-expanded', String(c === caret));
  menu.hidden = false;
  const r = caret.closest('.split').getBoundingClientRect();
  menu.style.left = Math.max(4, Math.min(r.left, innerWidth - menu.offsetWidth - 4)) + 'px';
  menu.style.top = Math.min(r.bottom + 2, innerHeight - menu.offsetHeight - 4) + 'px';
  if (focus) (menu.querySelector('[aria-checked=true]:not(:disabled)') || menu.querySelector('button:not(:disabled)'))?.focus();
}
$('left').addEventListener('click', e => {
  const caret = e.target.closest('button[data-menu]');
  if (caret) { if (!caret.disabled) openMenuFor === caret.dataset.menu ? closePresetMenu() : openPresetMenu(caret.dataset.menu); return; }
  const b = e.target.closest('#layerBtns button[data-p], .headBtns button[data-p]');
  if (b && !b.disabled && D) { closePresetMenu(); applyPreset(b.dataset.p); }
});
$('presetMenu').addEventListener('click', e => {
  const b = e.target.closest('button[data-p]'); if (!b || b.disabled || !D) return;
  const caret = $('layerBtns').querySelector(`[data-menu=${openMenuFor}]`);
  closePresetMenu(); applyPreset(b.dataset.p); caret && caret.focus();
});
$('presetMenu').addEventListener('keydown', e => {
  e.stopPropagation(); // keep the board shortcuts (B, F, M, C, Esc) out of the menu
  const items = [...$('presetMenu').querySelectorAll('button:not(:disabled)')], k = items.indexOf(document.activeElement);
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[(k + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus(); }
  else if (e.key === 'Escape' || e.key === 'Tab') { const g = openMenuFor; closePresetMenu(); if (e.key === 'Escape') { e.preventDefault(); $('layerBtns').querySelector(`[data-menu=${g}]`)?.focus(); } }
});
document.addEventListener('pointerdown', e => { if (openMenuFor && !e.target.closest('#presetMenu, [data-menu]')) closePresetMenu(); }, true);
window.addEventListener('resize', () => openMenuFor && closePresetMenu());

// ---------- selection / info ----------
function setInfo(html) {
  const label = variants.comparison.model && D ? `<div class="infoVariant">${activeVariant === 'primary' ? 'Primary' : 'Comparison'}: ${esc(variants[activeVariant].files.layout)}</div>` : '';
  // panel mode: which copy the selection is in (positions stay the board's own)
  const b = panelOn && panelP && (state.selItem || state.selPart) && panelP.boards[state.selInst];
  const copy = b ? `<div class="infoVariant">Copy ${state.selInst + 1} of ${panelP.boards.length}: column ${b.col + 1}, row ${b.row + 1} from the bottom${b.rot ? `, turned ${b.rot}°` : ''}. Positions are the board's own.</div>` : '';
  $('info').innerHTML = label + copy + html;
}
const netLink = n => n ? `<a class="lnk" data-net="${esc(n)}">${esc(n)}</a>` : '<span style="color:#777">(none)</span>';
const partLink = r => `<a class="lnk" data-part="${esc(r)}">${esc(r)}</a>`;
const layerName = L => { const l = D.layers[L]; return l ? (l.pseudo ? l.name : `${l.num} – ${l.name}`) : L; };
const rowsHtml = rows => '<table>' + rows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('') + '</table>';

function showPart(ref) {
  const p = D.parts[ref]; if (!p) return;
  const schType = SCH ? SCH.parts[ref] : undefined;
  const rows = [
    ['Part', `<b>${esc(ref)}</b>`], ['Part type', esc(p.ptype) + (SCH ? (schType === undefined ? ' <span class="bad">(not in schematic)</span>' : schType !== p.ptype ? ` <span class="warn">(schematic: ${esc(schType)})</span>` : ' <span class="ok">✓</span>') : '')],
    ['Decal', esc(p.decal)], ['Position', `${fmt(p.x)}, ${fmt(p.y)} ${D.unit}`], ['Rotation', fmt(p.ori, 2) + '°'], ['Side', p.mir ? 'Bottom' : 'Top'], ['Glued', p.glue === 'G' ? 'Yes' : 'No'],
  ];
  for (const [k, v] of Object.entries(p.attrs)) if (!/^(Associated|Strategy)/.test(k)) rows.push([esc(k), esc(v)]);
  const schPin = XREF ? XREF.schPin : {};
  let pins = `<div class="grp">Pins (${p.pins.length})</div><table class="pins"><tr><td>Pin</td><td>Layout net</td>${SCH ? '<td>Schematic net</td>' : ''}</tr>`;
  for (const pn of [...p.pins].sort((a, b) => natCmp(a.name, b.name))) {
    let sc = '';
    if (SCH) {
      const sn = schPin[pn.full];
      const ok = sn ? (pn.net && XREF.netMap[sn] && XREF.netMap[sn].size === 1 && XREF.netMap[sn].has(pn.net)) : !pn.net;
      sc = `<td class="${ok ? 'ok' : 'bad'}">${sn ? esc(sn) : '—'} ${ok ? '✓' : '✗'}</td>`;
    }
    pins += `<tr><td>${esc(pn.name)}${pn.drill ? ' ◎' : ''}</td><td>${netLink(pn.net)}</td>${sc}</tr>`;
  }
  setInfo(rowsHtml(rows) + pins + '</table>');
}

function showItem(it, net = it.net) {
  const rows = [];
  const len = pts => { let s = 0; for (let k = 0; k + 3 < pts.length; k += 2) s += Math.hypot(pts[k + 2] - pts[k], pts[k + 3] - pts[k + 1]); return s; };
  switch (it.cls) {
    case 'pad': case 'drill':
      if (it.part) rows.push(['Part', partLink(it.part) + ' ' + esc(D.parts[it.part].ptype)]);
      if (it.pin) rows.push(['Pin', `<b>${esc(it.pin)}</b>`]);
      if (it.via) rows.push(['Via', esc(it.via)]);
      rows.push(['Net', netLink(net)]);
      if (it.cls === 'pad') rows.push(['Pad', `${esc(it.shape)} ${fmt(it.size)} ${D.unit}`]);
      if (it.drill) rows.push(['Drill', fmt(it.drill) + ' ' + D.unit + (it.plated === false ? ' (non-plated)' : '')]);
      if (it.cls === 'pad') rows.push(['Position', `${fmt(it.wx)}, ${fmt(it.wy)}`]);
      if (SCH && it.part) { const sn = XREF.schPin[it.part + '.' + it.pin]; rows.push(['Schematic net', sn ? esc(sn) : '—']); }
      break;
    case 'via':
      rows.push(['Via', esc(it.via)], ['Net', netLink(net)], ['Pad size', fmt(it.size) + ' ' + D.unit], ['Drill', fmt(it.drill) + ' ' + D.unit], ['Position', `${fmt(it.cx)}, ${fmt(it.cy)}`]);
      break;
    case 'trace': {
      const p = it.pts;
      rows.push(['Trace', ''], ['Net', netLink(net)]);
      rows.push(['Width', fmt(it.w) + ' ' + D.unit]);
      rows.push(['Segment length', fmt(len(p)) + ' ' + D.unit], ['From', `${fmt(p[0])}, ${fmt(p[1])}`], ['To', `${fmt(p[p.length - 2])}, ${fmt(p[p.length - 1])}`]);
      if (it.conn) rows.push(['Connection', `${esc(it.conn.a)} → ${esc(it.conn.b)}`]);
      break;
    }
    case 'keepout':
      rows.push(['Keepout', esc(it.name || '')]);
      if (it.part) rows.push(['Part', partLink(it.part)]);
      rows.push(['Restrictions', esc(it.restr || '—')], ['Applies to', it.kLvl ? esc(layerName(it.kLvl)) : 'All layers']);
      break;
    case 'pourout': case 'pour': case 'void':
      rows.push(['Pour', esc(it.name)], ['Net', netLink(net)]);
      break;
    default:
      rows.push(['Item', esc(it.cls)]);
      if (it.name) rows.push(['Name', esc(it.name)]);
      if (it.part) rows.push(['Part', partLink(it.part)]);
      if (net) rows.push(['Net', netLink(net)]);
      if (it.w) rows.push(['Line width', fmt(it.w) + ' ' + D.unit]);
  }
  rows.push(['Layer', esc(layerName(it.L))]);
  setInfo(rowsHtml(rows));
}

function showNet(name) {
  const n = D.nets[name]; if (!n) return;
  let tl = 0, vias = 0;
  for (const it of D.items) if (it.net === name) { if (it.cls === 'trace') { const p = it.pts; for (let k = 0; k + 3 < p.length; k += 2) tl += Math.hypot(p[k + 2] - p[k], p[k + 3] - p[k + 1]); } if (it.cls === 'via' && it.L === 1) vias++; }
  const pins = [...n.pins].sort(natCmp);
  const rows = [['Net', `<b>${esc(name)}</b>`], ['Pins', pins.length], ['Routed length', fmt(tl, 2) + ' ' + D.unit], ['Vias', vias]];
  if (SCH) {
    const sn = XREF.layoutNetMap[name];
    rows.push(['Schematic net(s)', sn && sn.size ? [...sn].map(esc).join(', ') + (sn.size > 1 ? ' <span class="bad">(short?)</span>' : '') : '<span class="warn">—</span>']);
  }
  setInfo(rowsHtml(rows) + '<div class="grp">Pins</div><div>' + pins.map(p => `<a class="lnk" data-part="${esc(p.split('.')[0])}">${esc(p)}</a>`).join(', ') + '</div>');
}

function selectPart(ref, zoom) {
  const p = D.parts[ref]; if (!p) return;
  state.selPart = ref; state.selItem = null; state.hiNets.clear();
  showPart(ref);
  if (zoom) zoomTo(p.bb, 12, p.mir ? 'bottom' : 'top');
  requestDraw();
}
function highlightNet(name, zoom, add) {
  if (!D.nets[name]) return;
  if (!add) state.hiNets.clear();
  state.hiNets.add(name); state.selItem = null; state.selPart = null;
  showNet(name);
  if (zoom) zoomTo(D.nets[name].bb, 5);
  requestDraw();
}
// side: the board side the box is on, for the 3D view (turns the board over if needed)
function zoomTo(bb, minSize, side) {
  if (!bb) return;
  minSize *= primaryUnitScale();
  const cx = (bb[0] + bb[2]) / 2, cy = (bb[1] + bb[3]) / 2;
  const w = Math.max(bb[2] - bb[0], minSize), h = Math.max(bb[3] - bb[1], minSize);
  if (mode3d) {
    const box3 = [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2];
    if (view3d && D === variants.primary.model) view3d.focus(panelOn && panelInsts ? Panel.mapBB(panelInsts[state.selInst] || panelInsts[0], box3) : box3, side);
    return;
  }
  const box = [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2];
  fit(panelOn && panelInsts ? Panel.mapBB(panelInsts[state.selInst] || panelInsts[0], box) : box);
}
function clearSel() { state.hiNets.clear(); state.selPart = null; state.selItem = null; updateMeasStatus(); setInfo('<i style="color:#777">Click an item to see its properties.</i>'); requestDraw(); }

for (const el of [$('info'), $('list')]) el.addEventListener('click', e => {
  const toggle = e.target.closest('[data-toggle]');
  if (toggle) { const id = toggle.dataset.toggle; listCollapsed.has(id) ? listCollapsed.delete(id) : listCollapsed.add(id); renderList(); return; }
  const a = e.target.closest('[data-net],[data-part],[data-nets]'); if (!a || !D) return;
  const id = a.dataset.variant;
  if (id && id !== activeVariant && variants[id].model) setActiveVariant(id);
  if (a.dataset.net) highlightNet(a.dataset.net, e.currentTarget.id === 'list' || e.detail > 1, e.ctrlKey);
  else if (a.dataset.nets) { state.hiNets.clear(); let bb = null; for (const n of a.dataset.nets.split('\u0001')) if (D.nets[n]) { state.hiNets.add(n); bb = unionBB([bb, D.nets[n].bb]); } if (bb) zoomTo(bb, 5); showNet([...state.hiNets][0] || ''); requestDraw(); }
  else if (a.dataset.part) selectPart(a.dataset.part, true);
});

// ---------- lists ----------
function selectTab(t) {
  curTab = t;
  for (const b of $('tabs').children) b.classList.toggle('on', b.dataset.tab === t);
  $('right').classList.toggle('tab3d', t === 'v3d');
  $('right').classList.toggle('tabPanel', t === 'panel');
  renderList();
}
$('tabs').onclick = e => { const t = e.target.dataset.tab; if (t) selectTab(t); };
$('listFilter').oninput = () => renderList();
const listCollapsed = new Set();
function renderList() {
  const box = $('list');
  // Plain Gerber sets have no parts or nets: give the panel to the item properties
  const hasList = Object.values(variants).some(v => v.model && (Object.keys(v.model.parts || {}).length || Object.keys(v.model.nets || {}).length)) || !!SCH;
  $('right').classList.toggle('noList', !!D && !hasList);
  if (!D || curTab === 'v3d' || curTab === 'panel') { if (!D) box.innerHTML = ''; return; }
  const f = $('listFilter').value.trim().toLowerCase();
  const m = s => !f || s.toLowerCase().includes(f);
  let h = '';
  if (curTab === 'xref') h = renderXref(m);
  else {
    const ids = Object.keys(variants).filter(id => variants[id].model);
    const multi = ids.length > 1;
    for (const id of ids) {
      const M = variants[id].model, attr = multi ? ` data-variant="${id}"` : '', cls = multi ? ' ' + id : '';
      let rows = '', n = 0;
      if (curTab === 'parts') {
        for (const r of Object.keys(M.parts).sort(natCmp)) {
          const p = M.parts[r], v = p.attrs.Value || '';
          if (!m(r + ' ' + p.ptype + ' ' + v)) continue;
          n++; rows += `<div class="row${cls}"${attr} data-part="${esc(r)}"><span class="a">${esc(r)}</span><span class="b">${esc(p.ptype)}${v ? ' · ' + esc(v) : ''}</span><span class="c">${p.mir ? 'B' : 'T'}</span></div>`;
        }
      } else {
        for (const name of Object.keys(M.nets).sort(natCmp)) {
          if (!m(name)) continue;
          n++; rows += `<div class="row${cls}"${attr} data-net="${esc(name)}"><span class="a" style="flex:1">${esc(name)}</span><span class="c">${M.nets[name].pins.size} pins</span></div>`;
        }
      }
      if (!multi) { h += rows; continue; }
      const collapsed = listCollapsed.has(id), label = variantLabel(id);
      h += `<div class="listHead ${id}${id === activeVariant ? ' active' : ''}" data-toggle="${id}" title="${esc(label + ': ' + variants[id].files.layout)} - click to ${collapsed ? 'expand' : 'collapse'}">`
        + `<span class="tw">${collapsed ? '▸' : '▾'}</span><span class="ln">${label}: ${esc(variants[id].files.layout)}</span><span class="c">${n}</span></div>`;
      if (!collapsed) h += rows || '<i class="listEmpty">No matches.</i>';
    }
  }
  box.innerHTML = h || '<i style="color:#777">Nothing to show.</i>';
}

// ---------- schematic cross reference ----------
function computeXref() {
  XREF = null;
  if (!D || !SCH) return;
  const X = { missing: [], extra: [], typeDiff: [], split: [], unconn: [], shorts: [], renamed: [], extraConn: [], schPin: {}, netMap: {}, layoutNetMap: {} };
  for (const [r, t] of Object.entries(SCH.parts)) { if (!D.parts[r]) X.missing.push(r); else if (D.parts[r].ptype !== t) X.typeDiff.push([r, t, D.parts[r].ptype]); }
  for (const r of Object.keys(D.parts)) if (!(r in SCH.parts)) X.extra.push(r);
  for (const [n, pins] of Object.entries(SCH.nets)) for (const p of pins) X.schPin[p] = n;
  for (const [n, pins] of Object.entries(SCH.nets)) {
    const set = new Set(), un = [];
    for (const p of pins) { if (!D.parts[p.split('.')[0]]) continue; const ln = D.pinNet[p]; if (ln) set.add(ln); else un.push(p); }
    X.netMap[n] = set;
    if (pins.length < 2) continue;
    if (set.size > 1) X.split.push([n, [...set]]);
    if (un.length && (set.size || un.length > 1)) X.unconn.push([n, un]);
    if (set.size === 1 && !set.has(n)) X.renamed.push([n, [...set][0]]);
  }
  for (const [ln, net] of Object.entries(D.nets)) {
    const s = new Set(), extra = [];
    for (const p of net.pins) { const sn = X.schPin[p]; if (sn) s.add(sn); else if (p.split('.')[0] in SCH.parts) extra.push(p); }
    X.layoutNetMap[ln] = s;
    if (s.size > 1) X.shorts.push([ln, [...s]]);
    if (extra.length) X.extraConn.push([ln, extra]);
  }
  XREF = X;
}
function renderXref(m) {
  if (!SCH) return `<div style="padding:6px;color:#aaa">Load the schematic / netlist ASCII file (e.g. <i>…CIRCUIT.asc</i>) with <b>${activeVariant === 'comparison' ? 'Replace comparison design...' : 'Import design…'}</b> to compare it against the ${activeVariant} layout.</div>`;
  const X = XREF; let h = '';
  const nParts = Object.keys(SCH.parts).length, nNets = Object.keys(SCH.nets).length;
  const issues = X.missing.length + X.extra.length + X.typeDiff.length + X.split.length + X.unconn.length + X.shorts.length + X.extraConn.length;
  h += `<div style="padding:4px">Schematic: ${nParts} parts, ${nNets} nets. Layout: ${Object.keys(D.parts).length} parts, ${Object.keys(D.nets).length} nets.<br>${issues ? `<span class="bad">${issues} difference(s) found</span>` : '<span class="ok">Layout matches schematic ✓</span>'}</div>`;
  const grp = (title, arr, fn, cls = 'bad') => {
    const rows = arr.filter(x => m(JSON.stringify(x)));
    if (!arr.length) return;
    h += `<div class="grp"><span class="${cls}">${title} (${arr.length})</span></div>` + rows.map(fn).join('');
  };
  const nets = ns => `data-nets="${esc(ns.join('\u0001'))}"`;
  grp('Parts in schematic but not in layout', X.missing.sort(natCmp), r => `<div class="row"><span class="a">${esc(r)}</span><span class="b">${esc(SCH.parts[r])}</span></div>`);
  grp('Parts in layout but not in schematic', X.extra.sort(natCmp), r => `<div class="row" data-part="${esc(r)}"><span class="a">${esc(r)}</span><span class="b">${esc(D.parts[r].ptype)}</span></div>`);
  grp('Part type differs', X.typeDiff, ([r, s, l]) => `<div class="row" data-part="${esc(r)}"><span class="a">${esc(r)}</span><span class="b">sch: ${esc(s)} / pcb: ${esc(l)}</span></div>`);
  grp('Schematic net split over several layout nets', X.split, ([n, ls]) => `<div class="row" ${nets(ls)}><span class="a">${esc(n)}</span><span class="b">→ ${ls.map(esc).join(', ')}</span></div>`);
  grp('Schematic pins not connected in layout', X.unconn, ([n, ps]) => `<div class="row" ${nets([...X.netMap[n]])}><span class="a">${esc(n)}</span><span class="b">${ps.map(esc).join(', ')}</span></div>`);
  grp('Layout net joins several schematic nets', X.shorts, ([n, ss]) => `<div class="row" data-net="${esc(n)}"><span class="a">${esc(n)}</span><span class="b">${ss.map(esc).join(', ')}</span></div>`);
  grp('Layout pins with no schematic net', X.extraConn, ([n, ps]) => `<div class="row" data-net="${esc(n)}"><span class="a">${esc(n)}</span><span class="b">${ps.map(esc).join(', ')}</span></div>`);
  grp('Net renamed (same connectivity)', X.renamed, ([s, l]) => `<div class="row" data-net="${esc(l)}"><span class="a">${esc(s)}</span><span class="b">→ ${esc(l)}</span></div>`, 'warn');
  return h;
}

// ---------- search ----------
function buildSearchList() {
  const opts = Object.keys(D.parts).sort(natCmp).map(r => `<option value="${esc(r)}">${esc(D.parts[r].ptype)}</option>`).concat(Object.keys(D.nets).sort(natCmp).map(n => `<option value="${esc(n)}">net</option>`));
  $('searchList').innerHTML = opts.join('');
}
function doSearch(q, retry) {
  if (!D || !(q = q.trim())) return;
  const lq = q.toLowerCase();
  const other = otherVariant();
  const hasMatch = M => { const pm = /^(.+)\.([^.]+)$/.exec(q); return !!(pm && M.parts[pm[1]]) || [...Object.keys(M.parts), ...Object.keys(M.nets)].some(k => k.toLowerCase().includes(lq)); };
  if (!retry && other && !hasMatch(D) && hasMatch(variants[other].model)) { setActiveVariant(other); return doSearch(q, true); }
  const find = (keys) => keys.find(k => k.toLowerCase() === lq) || keys.find(k => k.toLowerCase().startsWith(lq)) || keys.find(k => k.toLowerCase().includes(lq));
  const pin = /^(.+)\.([^.]+)$/.exec(q);
  if (pin && D.parts[pin[1]]) { const ref = pin[1]; selectPart(ref, true); const pn = D.parts[ref].pins.find(p => p.name.toLowerCase() === pin[2].toLowerCase()); if (pn && pn.net) { state.hiNets.add(pn.net); requestDraw(); } return; }
  const parts = Object.keys(D.parts), nets = Object.keys(D.nets);
  const exactP = parts.find(k => k.toLowerCase() === lq), exactN = nets.find(k => k.toLowerCase() === lq);
  if (exactP) return selectPart(exactP, true);
  if (exactN) return highlightNet(exactN, true);
  const p = find(parts); if (p) return selectPart(p, true);
  const n = find(nets); if (n) return highlightNet(n, true);
  $('search').style.background = '#5a1d1d'; setTimeout(() => $('search').style.background = '', 600);
}
$('search').addEventListener('keydown', e => { if (e.key === 'Enter') doSearch(e.target.value); e.stopPropagation(); });
$('search').addEventListener('change', e => doSearch(e.target.value));

// ---------- toolbar ----------
function setSide(side) {
  const [cx] = s2w(view.W / 2, view.H / 2);
  view.side = side;
  view.flip = side === 'bottom' && state.mirrorBottom;
  view.ox = view.W / 2 - (view.flip ? -cx : cx) * view.s;
  syncSideControls();
  if (D) updatePresetButtons();
  requestDraw();
}
// "Mirror bottom view" only means something while the bottom side is in front
function syncSideControls() {
  const bot = view.side === 'bottom';
  for (const [id, on] of [['btnTop', !bot], ['btnBottom', bot]]) { $(id).classList.toggle('on', on); $(id).setAttribute('aria-pressed', on); }
  $('chkMirror').disabled = !bot;
  $('lblMirror').title = bot
    ? 'Show the bottom side as seen from below, as when you turn the board over. Uncheck to keep the top-view orientation (same X direction as the top and the CAD coordinates).'
    : 'Applies to the bottom view only: choose Bottom to use it.';
}
function toggleFlip() { setSide(view.side === 'bottom' ? 'top' : 'bottom'); }
// ---------- measuring ----------
const MEAS_UNITS = { mm: [1, 'mm', 4], mil: [0.0254, 'mil', 2], in: [25.4, 'in', 5] };
const measUnit = () => MEAS_UNITS[meas.unit === 'layout' ? (D && D.unit) : meas.unit] || MEAS_UNITS.mm;
const fmtNum = mm => { const [k, , dd] = measUnit(); return fmt(mm / k, dd); };
const fmtLen = mm => `${fmtNum(mm)} ${measUnit()[1]}`;
function measLabel(r) {
  const { A, B, d, overlap } = r.res;
  if (r.mode === 'ee') return overlap ? 'overlap (clearance 0)' : `clearance = ${fmtLen(d)}`;
  const dx = B[0] - A[0], dy = B[1] - A[1];
  const pre = r.mode === 'ce' && overlap ? 'center inside · ' : '';
  return `${pre}d = ${fmtLen(Math.hypot(dx, dy))}   dx = ${fmtNum(dx)}   dy = ${fmtNum(dy)}   ∠ ${fmt(Math.atan2(dy, dx) * 180 / Math.PI, 1)}°`;
}
// Item under the cursor in any shown design (inspected first; Alt prefers the other design)
function measPick(wx, wy, alt) {
  const other = otherVariant();
  const order = alt && other ? [other, activeVariant] : [activeVariant, other].filter(Boolean);
  for (const id of order) { const h = hitTest(wx, wy, id); if (h) return { id, M: variants[id].model, ...h }; }
  return null;
}
const samePick = (p, q) => p === q || (!!p && !!q && p.M === q.M && p.item === q.item && p.part === q.part);
function pickShape(pk, kind) {
  const key = '_' + kind;
  if (pk[key]) return pk[key];
  const k = unitMM(pk.M.units), S = newShape();
  if (!pk.part) (kind === 'edge' ? itemEdgeShape : itemCenterShape)(pk.item, k, S);
  else if (kind === 'center') addCap(S, pk.part.x * k, pk.part.y * k, pk.part.x * k, pk.part.y * k, 0);
  else for (const it of pk.part.items) if (it.t !== 'text' && itemColor(it, pk.M)) itemEdgeShape(it, k, S);
  return (pk[key] = S);
}
const measureItems = (mode, pa, pb) => shapeDist(pickShape(pa, mode === 'ee' ? 'edge' : 'center'), pickShape(pb, mode === 'cc' ? 'center' : 'edge'));
// Snap target near the cursor (all shown designs), in mm: point candidates beat edges
function measSnap(wx, wy) {
  const kD = unitMM(D.units), X = wx * kD, Y = wy * kD, tol = 10 / view.s * kD, sn = meas.snap;
  let best = null, bd = tol, edge = null, ed = tol;
  const pt = (x, y, kind) => { const d = Math.hypot(x - X, y - Y); if (d < bd) { bd = d; best = { p: [x, y], kind }; } };
  const ep = (x, y, e) => { if (e < ed) { ed = e; edge = { p: [x, y], kind: 'edge' }; } };
  for (const [, v] of shownVariants()) {
    const M = v.model, k = unitMM(M.units), x = X / k, y = Y / k, t = tol / k;
    for (const [it] of nearItems(M, x, y, t, layerOrder(M))) {
      if (!itemColor(it, M)) continue;
      if (it.t === 'circ') {
        if (sn.center) pt(it.cx * k, it.cy * k, 'center');
        if (sn.edge) {
          const dc = Math.hypot(x - it.cx, y - it.cy), w = it.w || 0;
          const rr = it.fill || Math.abs(dc - it.r - w / 2) < Math.abs(dc - it.r + w / 2) ? it.r + w / 2 : it.r - w / 2;
          const ux = dc > 1e-12 ? (x - it.cx) / dc : 1, uy = dc > 1e-12 ? (y - it.cy) / dc : 0;
          ep((it.cx + ux * rr) * k, (it.cy + uy * rr) * k, Math.abs(dc - rr) * k);
        }
        continue;
      }
      const p = it.pts, n = p.length, coarse = it.cls !== 'pad' || n <= 10, hw = (it.w || 0) / 2;
      if (sn.center && it.cls === 'pad' && it.wx != null) pt(it.wx * k, it.wy * k, 'center');
      if (sn.vertex && coarse) for (let i = 0; i + 1 < n; i += 2) pt(p[i] * k, p[i + 1] * k, 'vertex');
      const segs = (it.closed || itemFilled(it)) && n >= 6 ? n : n - 2;
      for (let i = 0; i < segs; i += 2) {
        const x1 = p[i], y1 = p[i + 1], x2 = p[(i + 2) % n], y2 = p[(i + 3) % n];
        if (sn.mid && coarse) pt((x1 + x2) / 2 * k, (y1 + y2) / 2 * k, 'mid');
        if (sn.edge) {
          const dx = x2 - x1, dy = y2 - y1, L2 = dx * dx + dy * dy, s = L2 ? clamp01(((x - x1) * dx + (y - y1) * dy) / L2) : 0;
          const qx = x1 + s * dx, qy = y1 + s * dy, dq = Math.hypot(x - qx, y - qy), L = Math.sqrt(L2);
          const ux = dq > 1e-12 ? (x - qx) / dq : L ? -dy / L : 1, uy = dq > 1e-12 ? (y - qy) / dq : L ? dx / L : 0;
          ep((qx + ux * hw) * k, (qy + uy * hw) * k, Math.abs(dq - hw) * k);
        }
      }
    }
    if (sn.center) for (const P of Object.values(M.parts)) {
      if (Math.hypot(P.x - x, P.y - y) < t && P.items.some(it => itemColor(it, M))) pt(P.x * k, P.y * k, 'origin');
    }
  }
  return best || edge;
}
function measPoint(e) {
  const [wx, wy] = s2w(e.offsetX, e.offsetY), kD = unitMM(D.units);
  meas.snapPt = measSnap(wx, wy);
  const p = meas.snapPt ? meas.snapPt.p : [wx * kD, wy * kD], c = meas.cur, a = c && !c.res ? c.a : null;
  if (!a || !(meas.ortho || e.shiftKey)) return p;
  return Math.abs(p[0] - a[0]) >= Math.abs(p[1] - a[1]) ? [p[0], a[1]] : [a[0], p[1]];
}
function keepCurrent() { if (meas.keep && meas.cur && meas.cur.res) meas.kept.push(meas.cur); meas.cur = null; }
function measClick(e) {
  const c = meas.cur;
  if (meas.mode === 'pp') {
    const p = measPoint(e);
    if (!c || c.res) { keepCurrent(); meas.cur = { mode: 'pp', a: p }; }
    else c.res = { A: c.a, B: p, d: Math.hypot(p[0] - c.a[0], p[1] - c.a[1]), overlap: false };
  } else {
    const [wx, wy] = s2w(e.offsetX, e.offsetY);
    let pk = measPick(wx, wy, e.altKey);
    if (samePick(pk, meas.hover)) pk = meas.hover;
    if (!pk) { $('stMeas').textContent = 'Measure: nothing here – click a pad, via, trace, part, outline…'; return; }
    if (!c || c.res) { keepCurrent(); meas.cur = { mode: meas.mode, pa: pk }; }
    else {
      const res = measureItems(c.mode, c.pa, pk);
      if (!res.A) { $('stMeas').textContent = 'Measure: that item has no measurable geometry'; return; }
      c.pb = pk; c.res = res; c.preview = null;
    }
  }
  updateMeasStatus(); requestDraw();
}
function measMove(e) {
  if (meas.mode === 'pp') meas.cursor = measPoint(e);
  else {
    const [wx, wy] = s2w(e.offsetX, e.offsetY), pk = measPick(wx, wy, e.altKey), c = meas.cur;
    if (!samePick(pk, meas.hover)) {
      meas.hover = pk;
      if (c && !c.res) c.preview = pk ? measureItems(c.mode, c.pa, pk) : null;
    }
  }
  updateMeasStatus(); requestDraw();
}
function updateMeasStatus() {
  if (!state.measure) { $('stMeas').textContent = ''; return; }
  const c = meas.cur, m = meas.mode;
  let t;
  if (c && c.res) t = measLabel(c);
  else if (m === 'pp') t = !c ? 'click start point' : 'click end point' + (meas.cursor ? ' · ' + measLabel({ mode: m, res: { A: c.a, B: meas.cursor } }) : '');
  else {
    const steps = { cc: ['first item (center)', 'second item (center)'], ee: ['first item (edge)', 'second item (edge)'], ce: ['item to measure from (its center)', 'item to measure to (its edge)'] }[m];
    t = 'click ' + steps[c ? 1 : 0] + (c && c.preview && c.preview.A ? ' · ' + measLabel({ mode: m, res: c.preview }) : '');
  }
  $('stMeas').textContent = 'Measure: ' + t;
}
function drawPick(pk, color) {
  if (!pk || variants[pk.id].model !== pk.M) return;
  const sc = modelScale(pk.M);
  baseTransform(sc);
  ctx.strokeStyle = color; ctx.lineWidth = 2 / (view.s * sc); ctx.setLineDash([]);
  for (const it of pk.part ? pk.part.items : [pk.item]) if (it.t !== 'text' && itemColor(it, pk.M)) ctx.stroke(itemPath(it));
}
function drawMeasLine(r, color) {
  const kD = unitMM(D.units), { A, B } = r.res;
  const [x1, y1] = w2s(A[0] / kD, A[1] / kD), [x2, y2] = w2s(B[0] / kD, B[1] / kD);
  ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
  ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = 1.5; ctx.setLineDash([5, 4]);
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); ctx.setLineDash([]);
  if (r.mode !== 'ee') { ctx.save(); ctx.globalAlpha = 0.35; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y1); ctx.lineTo(x2, y2); ctx.stroke(); ctx.restore(); }
  for (const [x, y] of [[x1, y1], [x2, y2]]) { ctx.beginPath(); ctx.arc(x, y, 3.5, 0, 7); ctx.fill(); }
  const txt = measLabel(r);
  ctx.font = '12px Segoe UI, Arial';
  const tw = ctx.measureText(txt).width, ax = r.mode === 'ee' ? (x1 + x2) / 2 : x2, ay = r.mode === 'ee' ? (y1 + y2) / 2 : y2;
  const lx = Math.max(4, Math.min(ax + 12, view.W - tw - 12)), ly = Math.max(ay - 12, 18);
  ctx.fillStyle = 'rgba(0,0,0,.75)'; ctx.fillRect(lx - 4, ly - 14, tw + 8, 19);
  ctx.fillStyle = color; ctx.fillText(txt, lx, ly);
}
function drawMeasureOverlay() {
  const c = meas.cur, live = '#00ff88';
  if (meas.mode !== 'pp' && meas.hover && !(c && c.res)) drawPick(meas.hover, 'rgba(0,255,136,.55)');
  if (c) { drawPick(c.pa, live); drawPick(c.pb, live); }
  for (const r of meas.kept) drawMeasLine(r, '#ffcc33');
  if (c && c.res) drawMeasLine(c, live);
  else if (c && c.mode === 'pp' && meas.cursor) drawMeasLine({ mode: 'pp', res: { A: c.a, B: meas.cursor } }, live);
  else if (c && c.preview && c.preview.A) drawMeasLine({ mode: c.mode, res: c.preview }, 'rgba(0,255,136,.7)');
  ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
  const sp = meas.mode === 'pp' && meas.snapPt;
  if (sp) {
    const kD = unitMM(D.units), [x, y] = w2s(sp.p[0] / kD, sp.p[1] / kD);
    ctx.strokeStyle = live; ctx.lineWidth = 1.5; ctx.beginPath();
    if (sp.kind === 'center' || sp.kind === 'origin') ctx.rect(x - 6, y - 6, 12, 12);
    else if (sp.kind === 'vertex') { ctx.moveTo(x, y - 7); ctx.lineTo(x + 7, y); ctx.lineTo(x, y + 7); ctx.lineTo(x - 7, y); ctx.closePath(); }
    else if (sp.kind === 'mid') { ctx.moveTo(x, y - 7); ctx.lineTo(x + 6, y + 5); ctx.lineTo(x - 6, y + 5); ctx.closePath(); }
    else { ctx.moveTo(x - 5, y - 5); ctx.lineTo(x + 5, y + 5); ctx.moveTo(x + 5, y - 5); ctx.lineTo(x - 5, y + 5); }
    ctx.stroke();
    ctx.font = '10px Segoe UI, Arial'; ctx.fillStyle = live; ctx.fillText(sp.kind, x + 9, y + 14);
  }
}
function syncMeasBar() {
  $('measureBar').hidden = !state.measure;
  $('measMode').value = meas.mode;
  $('measSnaps').hidden = meas.mode !== 'pp';
  $('measHint').textContent = meas.mode === 'pp' ? 'Shift: H/V lock' : 'Alt+click: pick from the other design';
}
function setMeasMode(m) { meas.mode = m; meas.cur = meas.hover = meas.snapPt = meas.cursor = null; syncMeasBar(); updateMeasStatus(); requestDraw(); }
function clearMeasurements() { meas.cur = meas.hover = null; meas.kept = []; updateMeasStatus(); requestDraw(); }
function toggleMeasure(on = !state.measure) {
  state.measure = on; meas.cur = meas.hover = meas.snapPt = meas.cursor = null;
  $('btnMeasure').classList.toggle('on', on);
  syncMeasBar(); updateMeasStatus(); requestDraw();
}
$('measMode').onchange = e => { setMeasMode(e.target.value); e.target.blur(); };
for (const el of document.querySelectorAll('#measSnaps input')) el.onchange = () => { meas.snap[el.dataset.snap] = el.checked; };
$('measOrtho').onchange = e => { meas.ortho = e.target.checked; };
$('measKeep').onchange = e => { meas.keep = e.target.checked; };
$('measUnit').onchange = e => { meas.unit = e.target.value; e.target.blur(); updateMeasStatus(); requestDraw(); };
$('measClear').onclick = clearMeasurements;
$('btnOpen').onclick = () => $('file').click();
$('file').onchange = e => { const fs = [...e.target.files]; e.target.value = ''; openFiles(fs, 'primary', { replace: true, ask: true }); };
$('odbMode').onchange = e => { state.odbMode = e.target.value; e.target.blur(); requestDraw(); notify3D(); };
$('btnCompare').onclick = () => $('comparisonFile').click();
$('comparisonFile').onchange = e => { const fs = [...e.target.files]; e.target.value = ''; openFiles(fs, 'comparison', { replace: true }); };
$('activeVariant').onchange = e => setActiveVariant(e.target.value);
for (const id of ['primary', 'comparison']) {
  $(id === 'primary' ? 'showPrimary' : 'showComparison').onchange = e => { variants[id].visible = e.target.checked; updateVariantControls(); requestDraw(); };
}
$('comparisonOpacity').oninput = e => { state.comparisonOpacity = +e.target.value / 100; updateVariantControls(); requestDraw(); };
function removeComparison() {
  invalidateTestpointReport();
  variants.comparison = { model: null, sch: null, files: { layout: '', sch: '' }, visible: true, gerberSources: null };
  variants.primary.visible = true;
  saveSession();
  if (activeVariant === 'comparison') setActiveVariant('primary');
  else { updateFileNames(); updateVariantControls(); clearSel(); renderList(); }
  requestDraw();
}
$('btnRemoveComparison').onclick = removeComparison;
$('btnFit').onclick = () => (mode3d && view3d ? view3d.goTo('angled') : fit());
$('btnTop').onclick = () => setSide('top');
$('btnBottom').onclick = () => setSide('bottom');
$('btnMeasure').onclick = () => toggleMeasure();
$('btnClear').onclick = () => { clearSel(); if (state.measure) clearMeasurements(); };
$('chkLabels').onchange = e => { state.typeVis.refdes = state.typeVis.attr = e.target.checked; syncLayerChecks(); };
$('chkDim').onchange = e => { state.dimFar = e.target.checked; requestDraw(); };
$('chkMirror').onchange = e => { state.mirrorBottom = e.target.checked; setSide(view.side); };

// ---------- canvas interaction ----------
let drag = null;
cv.addEventListener('mousedown', e => {
  if (e.button === 0 && panelOn && D) {
    const m = panelMarkAt(...s2w(e.offsetX, e.offsetY));
    if (m) { markDrag = { id: m.id, x: e.offsetX, y: e.offsetY, moved: false }; return; }
    if (panelP && panelP.routes) {
      const [wx, wy] = s2w(e.offsetX, e.offsetY);
      if (e.shiftKey) { routeDraw = { x0: routeSnap(wx), y0: routeSnap(wy), x1: routeSnap(wx), y1: routeSnap(wy), x: e.offsetX, y: e.offsetY, moved: false }; return; }
      const end = routeEndAt(wx, wy);
      if (end) { routeDrag = { id: end.q.id, auto: end.q.auto, end: end.end, x: e.offsetX, y: e.offsetY, moved: false, at: [routeSnap(wx), routeSnap(wy)], orig: end.q.pts.slice(0, 4) }; return; }
      const q = panelRouteAt(wx, wy);
      if (q) { routeDrag = { id: q.id, auto: q.auto, x: e.offsetX, y: e.offsetY, moved: false, at: [routeSnap(wx), routeSnap(wy)], orig: q.pts.slice(0, 4) }; return; }
    }
    const v = panelScoreAt(...s2w(e.offsetX, e.offsetY));
    if (v) { scoreDrag = { anchor: v.anchor, x: e.offsetX, y: e.offsetY, moved: false }; return; }
    const t = panelTabAt(...s2w(e.offsetX, e.offsetY));
    if (t) { tabDrag = { id: t.id, x: e.offsetX, y: e.offsetY, moved: false }; return; }
  }
  drag = { x: e.offsetX, y: e.offsetY, ox: view.ox, oy: view.oy, moved: false, btn: e.button };
});
window.addEventListener('mouseup', e => {
  if (routeDraw) { routeDrawEnd(); return; }
  if (routeDrag) { routeDragEnd(); return; }
  if (scoreDrag) { scoreDragEnd(); return; }
  if (tabDrag) { tabDragEnd(); return; }
  if (markDrag) { markDrag = null; requestDraw(); return; }
  if (!drag) return;
  const d = drag; drag = null;
  if (d.moved || d.btn !== 0 || !D || e.target !== cv) return;
  const [wx, wy] = s2w(e.offsetX, e.offsetY);
  if (state.measure) { measClick(e); return; }
  if (panelOn) { const at = panelLocate(wx, wy); if (at) state.selInst = at.i; selectHit(at && hitTest(at.x, at.y, 'primary'), e.ctrlKey); return; }
  // Prefer the inspected design; fall back to the other one. Alt+click prefers the other design.
  const other = otherVariant();
  const order = e.altKey && other ? [other, activeVariant] : [activeVariant, other].filter(Boolean);
  let h = null, hitId = null;
  for (const id of order) if ((h = hitTest(wx, wy, id))) { hitId = id; break; }
  if (h && hitId !== activeVariant) setActiveVariant(hitId);
  selectHit(h, e.ctrlKey);
});
// Select what a click hit, in 2D or 3D: a part, or an object and its net (Ctrl adds the net).
function selectHit(h, add) {
  if (!h) { clearSel(); return; }
  if (h.part) return selectPart(h.part.ref);
  const it = h.item;
  if (!add) state.hiNets.clear();
  const net = h.net || it.net;
  state.selItem = it; state.selNet = net; state.selPart = it.part || null;
  if (net) state.hiNets.add(net);
  showItem(it, net);
  requestDraw();
}
cv.addEventListener('mousemove', e => {
  if (!D) return;
  const [wx, wy] = s2w(e.offsetX, e.offsetY);
  $('stPos').textContent = `x: ${wx.toFixed(3)}  y: ${wy.toFixed(3)} ${D.unit}`;
  if (routeDraw) {
    if (!routeDraw.moved && Math.hypot(e.offsetX - routeDraw.x, e.offsetY - routeDraw.y) > 3) routeDraw.moved = true;
    if (routeDraw.moved) routeDrawMove(wx, wy);
    return;
  }
  if (routeDrag) {
    if (!routeDrag.moved && (routeDrag.end || !routeDrag.auto) && Math.hypot(e.offsetX - routeDrag.x, e.offsetY - routeDrag.y) > 3) routeDrag.moved = true;
    if (routeDrag.moved) routeDragMove(wx, wy);
    return;
  }
  if (scoreDrag) {
    if (!scoreDrag.moved && Math.hypot(e.offsetX - scoreDrag.x, e.offsetY - scoreDrag.y) > 3) scoreDrag.moved = true;
    if (scoreDrag.moved) scoreDragMove(wx, wy);
    return;
  }
  if (tabDrag) {
    if (!tabDrag.moved && Math.hypot(e.offsetX - tabDrag.x, e.offsetY - tabDrag.y) > 3) tabDrag.moved = true;
    if (tabDrag.moved) tabDragMove(wx, wy);
    return;
  }
  if (markDrag) {
    if (!markDrag.moved && Math.hypot(e.offsetX - markDrag.x, e.offsetY - markDrag.y) > 3) markDrag.moved = true;
    if (markDrag.moved) markDragMove(wx, wy);
    return;
  }
  if (panelOn && !drag) {
    const m = panelMarkAt(wx, wy), mid = m ? m.id : null;
    if (mid !== markHover) { markHover = mid; requestDraw(); }
    if (m) { cv.style.cursor = 'move'; cv.title = (m.id[0] === 't' ? 'Tooling hole' : 'Fiducial') + ': drag to move it, right-click to remove it'; if (scoreHover) { scoreHover = null; requestDraw(); } return; }
    const rq = panelRouteAt(wx, wy), rid = rq ? rq.id : null;
    if (rid !== routeHover) { routeHover = rid; requestDraw(); }
    if (rq) {
      const end = routeEndAt(wx, wy);
      if (end) { cv.style.cursor = 'crosshair'; cv.title = 'Slot end: drag to extend or trim the router slot'; }
      else if (rq.auto) { cv.style.cursor = rq.off ? 'pointer' : 'pointer'; cv.title = rq.off ? 'Removed router slot: click to put it back' : 'Router slot: drag an end to extend or trim it; click or right-click to remove it'; }
      else { cv.style.cursor = 'move'; cv.title = 'Your router slot: drag it to move it, drag an end to extend or trim it, right-click to remove it'; }
      if (scoreHover) { scoreHover = null; requestDraw(); }
      return;
    }
    const v = panelScoreAt(wx, wy), a = v ? v.anchor : null;
    cv.style.cursor = v ? (v.axis === 'x' ? 'col-resize' : 'row-resize') : '';
    if (a !== scoreHover) { scoreHover = a; cv.title = v ? (v.off ? 'Removed V-score: click to put it back' : 'V-score: click to remove it, drag to move it') : ''; requestDraw(); }
    if (!v) {
      const t = panelTabAt(wx, wy), tid = t ? t.id : null;
      if (t) cv.style.cursor = t.axis === 'y' ? 'row-resize' : 'col-resize';
      if (tid !== tabHover) { tabHover = tid; cv.title = t ? (t.off ? 'Removed tab: click to put it back' : 'Tab: click to remove it, drag to move it along the edge') : ''; requestDraw(); }
    }
  }
  if (drag) {
    if (!drag.moved && Math.hypot(e.offsetX - drag.x, e.offsetY - drag.y) > 3) drag.moved = true;
    if (drag.moved) { view.ox = drag.ox + e.offsetX - drag.x; view.oy = drag.oy + e.offsetY - drag.y; requestDraw(); }
    return;
  }
  if (state.measure) measMove(e);
});
cv.addEventListener('dblclick', e => {
  if (!D || state.measure) return;
  if (state.selItem && state.selNet && D.nets[state.selNet]) zoomTo(D.nets[state.selNet].bb, 5);
  else if (state.selPart) zoomTo(D.parts[state.selPart].bb, 12);
});
cv.addEventListener('wheel', e => {
  e.preventDefault();
  if (!D) return;
  const f = Math.pow(1.0015, -e.deltaY * (e.deltaMode === 1 ? 33 : 1));
  const unitScale = primaryUnitScale();
  const ns = Math.min(Math.max(view.s * f, 0.05 / unitScale), 5000 / unitScale), k = ns / view.s;
  view.ox = e.offsetX - (e.offsetX - view.ox) * k;
  view.oy = e.offsetY - (e.offsetY - view.oy) * k;
  view.s = ns;
  $('stZoom').textContent = `zoom ${(view.s).toFixed(1)} px/${D.unit}`;
  requestDraw();
}, { passive: false });
cv.addEventListener('contextmenu', e => e.preventDefault());
window.addEventListener('keydown', e => {
  if (e.target.tagName === 'SELECT' || (e.target.tagName === 'INPUT' && e.target.type !== 'checkbox')) return;
  if (tabKeydown(e)) return;
  if (e.altKey || e.metaKey) return; // modified keys belong to the menu/browser, not to fit/flip/...
  const k = e.key.toLowerCase();
  if (mode3d) { // board3d.js has the 3D keys; Esc clears the selection, then leaves 3D
    if (k === 'escape' && !e.target.closest?.('dialog')) { if (!$('dlgColors').hidden) $('dlgColors').hidden = true; else if (state.selPart || state.selItem || state.hiNets.size) clearSel(); else set3D(false); }
    return;
  }
  if (k === 'f') fit();
  else if (k === 'b') toggleFlip();
  else if (k === 'm') { if (!panelOn) toggleMeasure(); }
  else if (k === 'l') { $('chkLabels').click(); }
  else if (k === 'c' && !e.ctrlKey) { $('btnColors').click(); }
  else if (state.measure && /^[1-4]$/.test(k)) setMeasMode(['pp', 'cc', 'ee', 'ce'][+k - 1]);
  else if (k === 'escape') { if (!$('dlgColors').hidden) $('dlgColors').hidden = true; else if (!$('dlgPanel').hidden) $('dlgPanel').hidden = true; else if (panelOn && !(state.selPart || state.selItem || state.hiNets.size)) setPanel(false); else if (state.measure && meas.cur && !meas.cur.res) { meas.cur = null; updateMeasStatus(); requestDraw(); } else if (state.measure) toggleMeasure(false); else clearSel(); }
  else if (k === '+' || k === '=' || k === '-') { const f = k === '-' ? 1 / 1.4 : 1.4; view.ox = view.W / 2 - (view.W / 2 - view.ox) * f; view.oy = view.H / 2 - (view.H / 2 - view.oy) * f; view.s *= f; requestDraw(); }
});

// ---------- drag & drop ----------
const dropEl = $('drop');
window.addEventListener('dragover', e => { e.preventDefault(); dropEl.style.display = 'flex'; dropEl.classList.add('drag'); });
window.addEventListener('dragleave', e => { if (!e.relatedTarget) { dropEl.classList.remove('drag'); if (D) dropEl.style.display = 'none'; } });
window.addEventListener('drop', e => trackWork(handleDrop(e)));
async function handleDrop(e) {
  e.preventDefault(); dropEl.classList.remove('drag'); if (D) dropEl.style.display = 'none';
  // entries must be taken synchronously, before the event's DataTransfer expires
  const entries = [...e.dataTransfer.items].map(it => it.kind === 'file' && it.webkitGetAsEntry ? it.webkitGetAsEntry() : null);
  const files = [...e.dataTransfer.files].filter((f, i) => !(entries[i] && entries[i].isDirectory));
  const dirs = entries.filter(en => en && en.isDirectory);
  const jobs = [];
  for (const d of dirs) {
    try { jobs.push({ name: d.name, files: await readImportFolder(d) }); }
    catch (err) { console.error(err); alert('Failed to read folder ' + d.name + ':\n' + err.message); return; }
  }
  await openFiles([...files, ...jobs], 'primary', { replace: false, ask: true });
}

window.addEventListener('resize', resize);
{ // draggable side-panel splitters; widths are remembered in this browser
  const PANEL_KEY = 'padsAsciiViewer.panelWidths.v1', MIN = 150, MIN_CANVAS = 200;
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(PANEL_KEY) || '{}') || {}; } catch (e) { saved = {}; }
  const save = () => { try { localStorage.setItem(PANEL_KEY, JSON.stringify(saved)); } catch (e) { /* storage unavailable */ } };
  for (const [splitId, panelId, sign] of [['splitLeft', 'left', 1], ['splitRight', 'right', -1]]) {
    const panel = $(panelId), split = $(splitId);
    if (saved[panelId]) panel.style.width = saved[panelId] + 'px';
    split.addEventListener('mousedown', e => {
      if (e.button !== 0) return;
      e.preventDefault();
      const x0 = e.clientX, w0 = panel.getBoundingClientRect().width;
      const other = $(panelId === 'left' ? 'right' : 'left').getBoundingClientRect().width;
      const max = Math.max(MIN, window.innerWidth - other - MIN_CANVAS - 10);
      split.classList.add('drag'); document.body.classList.add('resizing');
      const mv = ev => { panel.style.width = Math.round(Math.min(max, Math.max(MIN, w0 + sign * (ev.clientX - x0)))) + 'px'; resize(); };
      const up = () => {
        window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up);
        split.classList.remove('drag'); document.body.classList.remove('resizing');
        saved[panelId] = parseInt(panel.style.width, 10); save();
      };
      window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up);
    });
    split.addEventListener('dblclick', () => { panel.style.width = ''; delete saved[panelId]; save(); resize(); });
  }
}

// ---------- session persistence (this browser only) ----------
// Every tab's files are kept in the browser's IndexedDB, and each tab's view
// (zoom, side, layer colours/visibility, 3D/panel mode) in localStorage, so a
// reload brings the whole tab set back. Nothing leaves the browser. "Close all"
// forgets it.
const SESSION_DB = 'camview', SESSION_STORE = 'session', SESSION_KEY = 'designs', SESSION_TABS_KEY = 'tabs', SESSION_VIEW_KEY = 'camview.sessionView.v1';
const SESSION_TABS_VIEW_KEY = TAB_VIEW_KEY;
let restoringSession = false, sessionCleared = false, sessionWrite = Promise.resolve();
function sessionTx(mode, fn) {
  return new Promise((ok, ko) => {
    const open = indexedDB.open(SESSION_DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(SESSION_STORE);
    open.onerror = () => ko(open.error);
    open.onsuccess = () => {
      const db = open.result, tx = db.transaction(SESSION_STORE, mode), req = fn(tx.objectStore(SESSION_STORE));
      tx.oncomplete = () => { db.close(); ok(req && req.result); };
      tx.onerror = tx.onabort = () => { db.close(); ko(tx.error); };
    };
  });
}
// The loaded files of one design, in the shape the loaders accept back.
function tabDesignSource(tab, id) {
  const v = id === 'primary' ? tab.primary : tab.comparison;
  if (!v || !v.model || !v.source) return null;
  return { source: v.source, sch: v.schSource || null };
}
// Called after every change to the loaded files; writes are queued in order.
function saveSession() {
  if (restoringSession || sessionCleared || typeof indexedDB === 'undefined' || !tabsReady) return;
  if (tabSet.active) captureTab(tabSet.active);
  const tabs = tabSet.items.map(t => {
    const waiting = t.restoreState === 'pending' || t.restoreState === 'loading';
    const kept = waiting ? (t._saved || null) : null;
    return {
      id: t.id, title: tabTitle(t),
      primary: tabDesignSource(t, 'primary') || (kept && kept.primary) || null,
      comparison: tabDesignSource(t, 'comparison') || t.pendingComparison || (kept && kept.comparison) || null
    };
  });
  // Saved tabs that failed to reopen stay in the payload: a failed parse must not purge data.
  for (const f of failedTabPayloads) if (!tabs.some(t => t.id === f.id)) tabs.push(f);
  const payload = { v: 1, active: tabSet.activeId, tabs };
  sessionWrite = sessionWrite
    .then(() => sessionTx('readwrite', st => payload.tabs.length ? st.put(payload, SESSION_TABS_KEY) : st.delete(SESSION_TABS_KEY)))
    .catch(e => console.warn('Could not keep the session in this browser:', e));
}
function saveSessionView() {
  if (restoringSession || sessionCleared || !tabsReady) return;
  try {
    if (tabSet.active) captureTab(tabSet.active);
    const views = {};
    for (const t of tabSet.items) if (t.viewCfg) views[t.id] = t.viewCfg;
    if (!Object.keys(views).length) { localStorage.removeItem(SESSION_TABS_VIEW_KEY); return; }
    localStorage.setItem(SESSION_TABS_VIEW_KEY, JSON.stringify({
      v: 1, active: tabSet.activeId,
      global: { typeVis: state.typeVis, bg: state.bg, selColor: state.selColor },
      views
    }));
  } catch (e) { console.warn('Could not keep the views in this browser:', e); }
}
// Display preferences shared by every tab (object-type visibility, background).
function applySavedGlobals(g) {
  if (!g || typeof g !== 'object') return;
  if (g.typeVis && typeof g.typeVis === 'object') Object.assign(state.typeVis, g.typeVis);
  if (/^#[0-9a-f]{6}$/i.test(g.bg || '')) state.bg = g.bg;
  if (/^#[0-9a-f]{6}$/i.test(g.selColor || '')) state.selColor = g.selColor;
  $('chkLabels').checked = state.typeVis.refdes || state.typeVis.attr;
}
// Load one saved design into the live workspace (restoringSession suppresses writes).
// `report` receives coarse progress notes for the restore overlay.
async function loadTabDesign(saved, id, report = null, opts = {}) {
  if (!saved || !saved.source) return;
  const src = saved.source;
  if (src.kind === 'gerber') {
    if (report) report.note(`parsing ${src.entries.length} file${src.entries.length === 1 ? '' : 's'}`);
    const progress = {
      deferNets: !!opts.deferNets,
      onNetsStart: opts.deferNets && report ? () => report.note('working out copper connectivity') : null,
    };
    if (report) progress.onProgress = p => report.files(p);
    await loadGerberSet(src.entries, src.name, id, progress);
  } else if (src.kind === 'odb') {
    if (report) { report.frac(0.05); report.note('building the ODB++ job'); }
    await loadOdbFile({ name: src.name, files: src.files }, id, false);
  } else if (src.kind === 'pads') {
    if (report) { report.frac(0.05); report.note('reading the PADS layout'); }
    loadLayoutText(src.text, src.name, id);
    if (src.odb) {
      if (report) { report.frac(0.6); report.note('building the ODB++ copper'); }
      await loadOdbFile({ name: src.odb.name, files: src.odb.files }, id, true);
    }
  }
  if (saved.sch && variants[id].model) {
    if (report) { report.frac(0.95); report.note('reading the schematic'); }
    loadSchematicText(saved.sch.text, saved.sch.name, id);
  }
}

// ---------- restore progress (shown over the canvas while tabs come back) ----------
// A reload brings every kept tab back. The tab that was on screen is loaded first
// and the rest are built in the background, so the page is usable while several
// large designs are still being parsed. This overlay says what is happening and
// how far along it is; each tab also carries a small spinner in the tab bar.
const bootState = { shown: false, phase: '', total: 0, done: 0, failed: 0, nets: 0, detail: '', focus: null, fracs: new Map(), raf: 0, opening: 0, hide: 0, activeReady: false };
const netsWaiting = new Set(); // connectivity still being worked out in the workers
function bootRender() {
  if (bootState.raf) return;
  bootState.raf = requestAnimationFrame(() => {
    bootState.raf = 0;
    const root = $('bootProgress');
    if (!root) return;
    root.hidden = !bootState.shown;
    if (!bootState.shown) return;
    const { total, done, failed, phase } = bootState;
    let frac = 0;
    for (const v of bootState.fracs.values()) frac += v / Math.max(1, total);
    const pct = total ? Math.min(100, Math.round(100 * (done + frac) / total)) : 0;
    const focusTab = bootState.focus && tabSet.get(bootState.focus);
    $('bpTitle').textContent = focusTab ? `Opening ${TabsCore.shortTitle(focusTab.title || 'design', 32)}…`
      : phase === 'opening' ? 'Opening your saved designs…'
      : phase === 'done' ? (failed ? `Restored ${done - failed} of ${total} design${total === 1 ? '' : 's'}` : `All ${total} design${total === 1 ? '' : 's'} restored`)
        : bootState.activeReady ? (done < total ? `Restoring ${Math.max(0, total - done)} more design${total - done === 1 ? '' : 's'} in the background` : 'Working out copper connectivity…')
          : 'Restoring your designs…';
    $('bpPct').textContent = total ? `${pct}%` : '';
    $('bpFill').style.width = pct + '%';
    $('bpDetail').textContent = bootState.detail;
    root.classList.toggle('indeterminate', phase === 'opening' || !total);
    root.classList.toggle('done', phase === 'done');
    const bar = $('bpBar');
    if (bar) bar.setAttribute('aria-valuenow', String(pct));
  });
}
// Shown only when opening takes long enough to notice, so a first visit (no kept
// session) does not flash an overlay.
function bootOpening() {
  if (bootState.shown) return;
  clearTimeout(bootState.opening);
  bootState.opening = setTimeout(() => {
    if (bootState.shown) return;
    bootState.shown = true; bootState.phase = 'opening'; bootState.total = 0;
    bootState.detail = 'Reading the designs kept in this browser…';
    bootRender();
  }, 150);
}
function bootStart(total) {
  clearTimeout(bootState.opening);
  bootState.shown = true; bootState.phase = 'restoring';
  bootState.total = total; bootState.done = 0; bootState.failed = 0; bootState.nets = 0;
  bootState.detail = ''; bootState.fracs.clear(); bootState.activeReady = false;
  bootRender();
}
function bootHide() {
  clearTimeout(bootState.opening);
  bootState.shown = false; bootState.phase = ''; bootState.detail = ''; bootState.focus = null;
  bootState.fracs.clear();
  bootRender();
}
function bootActiveReady() {
  bootState.activeReady = true;
  if (bootState.phase === 'restoring') bootState.phase = 'background';
  bootRender();
}
function bootDone() {
  if (bootState.phase === 'done') return;
  bootState.phase = 'done';
  bootState.activeReady = true;
  bootState.detail = bootState.failed
    ? 'Designs that could not be read are kept in this browser and will be tried again next time.'
    : 'You can use them now.';
  bootRender();
  clearTimeout(bootState.hide);
  bootState.hide = setTimeout(bootHide, 2000);
}
function maybeBootDone() {
  if (bootState.total && bootState.done >= bootState.total && !bootState.nets) bootDone();
}
// A tab the user closed while it was still restoring is not a failure: take it
// out of the total instead, so the final message counts what is still open.
function bootCancel(rec) {
  if (!rec || rec._bootCounted) return;
  rec._bootCounted = true;
  bootState.fracs.delete(rec.id);
  bootState.total = Math.max(0, bootState.total - 1);
  maybeBootDone();
  bootRender();
}
function bootComplete(rec, ok) {
  // A tab can finish (or be closed) more than one way; count it exactly once,
  // or the overlay would wait for a tab that will never report again.
  if (rec && rec._bootCounted) return;
  if (rec) { rec._bootCounted = true; bootState.fracs.delete(rec.id); }
  bootState.done++;
  if (!ok) bootState.failed++;
  maybeBootDone();
  bootRender();
}
// Connectivity is derived after the board is on screen (see gerber-worker.js).
// Keep the restore overlay up until it is done, and let the automation surface
// wait for it too, without making a click on the tab wait.
function watchNets(rec, variant) {
  const model = variant && variant.model;
  if (!model || !model.netsReady || !model.connectivityPending) return;
  const ready = model.netsReady;
  delete model.netsReady;
  bootState.nets++;
  const settled = ready.then(() => {
    bootState.nets = Math.max(0, bootState.nets - 1);
    netsWaiting.delete(settled);
    bootRender(); maybeBootDone();
  }, () => {
    bootState.nets = Math.max(0, bootState.nets - 1);
    netsWaiting.delete(settled);
    bootRender(); maybeBootDone();
  });
  netsWaiting.add(settled);
  bootRender();
}
const netsSettled = () => Promise.allSettled([...netsWaiting]);
// Per-tab progress callbacks for the overlay.
function restoreReporter(rec) {
  const note = text => {
    if (!bootState.shown) return;
    // While a clicked tab is being opened, its own progress owns the overlay
    // instead of whichever background build finishes a file next.
    if (bootState.focus && rec && rec.id !== bootState.focus) return;
    bootState.detail = (rec && rec.title ? rec.title + ' · ' : '') + text;
    bootRender();
  };
  const frac = v => {
    if (!bootState.shown) return;
    bootState.fracs.set(rec.id, Math.max(0, Math.min(1, Number(v) || 0)));
    bootRender();
  };
  return {
    note, frac,
    files: p => {
      const total = (p && p.total) || 1, done = (p && p.done) || 0;
      frac(done / total);
      note(done >= total ? 'assembling layers'
        : `parsing file ${done + 1} of ${total}` + (p && p.file ? ' · ' + TabsCore.shortTitle(p.file, 34) : ''));
    },
  };
}

// ---------- restoring saved tabs ----------
function savedDesignTitle(data) {
  const src = data && data.primary && data.primary.source;
  return (data && data.title) || (src && src.name) || 'Saved design';
}
function makeRestoredRecord(data) {
  const rec = makeTabRecord((data && data.id) || undefined);
  rec.restoreState = 'pending';
  rec._saved = data || null;
  rec.title = savedDesignTitle(data);
  const p = data && data.primary, c = data && data.comparison;
  // The saved name is enough for the tab label and tooltip while the design is
  // still parsing; the loaders fill in the real values when it is installed.
  if (p && p.source) rec.primary.files.layout = p.source.name || rec.title;
  if (p && p.sch) rec.primary.files.sch = p.sch.name || '';
  if (c && c.source) rec.comparison.files.layout = c.source.name || '';
  return rec;
}
function savedViewFor(data, kept, saved, oldView) {
  return (kept && kept.views && data && data.id && kept.views[data.id]) || (saved && saved.v === 0 ? oldView : null);
}
// The kept view (zoom/pan/side/modes) merged into a record's own configuration.
function mergeRecordView(rec, vp) {
  if (vp) {
    rec.viewCfg = Object.assign({}, rec.viewCfg, vp);
    if (typeof vp.mirrorBottom === 'boolean') rec.st.mirrorBottom = vp.mirrorBottom;
    if (typeof vp.opacity === 'number') rec.st.comparisonOpacity = vp.opacity;
    if (vp.odbMode) rec.st.odbMode = vp.odbMode;
    if (typeof vp.dimFar === 'boolean') rec.st.dimFar = vp.dimFar;
    if (vp.active && rec[vp.active] && rec[vp.active].model) rec.activeVariant = vp.active;
  }
  rec.mode3d = !!(vp && vp.mode3d) && !!rec.primary.model;
  rec.panelOn = !!(vp && vp.panelOn) && !!rec.primary.model;
}
// Default per-tab state for a design built away from the live workspace.
function primeRecordView(rec) {
  rec.activeVariant = 'primary';
  rec.viewCfg = {
    active: 'primary', s: 0, center: null, side: 'top',
    mirrorBottom: true, opacity: 0.55, odbMode: 'odb', dimFar: false,
    visible: {}, layers: {}, mode3d: false, panelOn: false,
  };
  rec.st = {
    odbMode: 'odb', dimFar: false, mirrorBottom: true, comparisonOpacity: 0.55,
    selPart: null, selItem: null, selNet: null, selInst: 0, hiNets: [],
  };
  rec.measKept = []; rec.search = '';
  for (const id of ['primary', 'comparison']) if (rec[id].model) {
    rec.viewCfg.visible[id] = rec[id].visible;
    rec.viewCfg.layers[id] = modelStyleConfig(rec[id].model);
  }
}
// Heavy parsers (PADS, ODB++, schematics) run on the page's thread. A restore
// parses several tabs at once, so those are serialized: one blocks at a time and
// the browser gets to paint between them.
let heavyParseChain = Promise.resolve();
function runHeavyParse(fn) {
  const p = heavyParseChain.then(() => fn());
  heavyParseChain = p.catch(() => {});
  return p;
}
const yieldToPaint = () => new Promise(resolve => {
  let done = false;
  const finish = () => { if (!done) { done = true; resolve(); } };
  requestAnimationFrame(() => setTimeout(finish, 0));
  setTimeout(finish, 100); // a hidden tab never runs animation frames
});
// Build one saved design (and its schematic) without touching the live workspace,
// returning the same variant object shape the tab records hold.
async function buildSavedVariant(saved, target, rep) {
  if (!saved || !saved.source) return emptyVariant();
  const src = saved.source;
  let model, gerberSources = null;
  if (src.kind === 'gerber') {
    rep.note(`parsing ${src.entries.length} file${src.entries.length === 1 ? '' : 's'}`);
    model = await buildGerberDesign(src.entries, p => rep.files(p), {
      deferNets: true, onNetsStart: () => rep.note('working out copper connectivity'),
    });
    gerberSources = src.entries.slice();
  } else if (src.kind === 'odb') {
    rep.frac(0.05); rep.note('reading the ODB++ job');
    await yieldToPaint();
    model = await runHeavyParse(() => buildOdbDesign(src.files));
    if (!model || !model.odb || !Object.keys(model.odb.layers).length) throw new Error('No copper layer features found in the ODB++ job.');
    rep.frac(0.9);
  } else if (src.kind === 'pads') {
    rep.frac(0.05); rep.note('reading the PADS layout');
    await yieldToPaint();
    model = await runHeavyParse(() => buildModel(parseLayout(src.text)));
    rep.frac(0.7);
    if (src.odb) {
      rep.note('building the ODB++ copper');
      await yieldToPaint();
      model.odb = await runHeavyParse(() => buildOdb(src.odb.files, model));
      model.odbName = src.odb.name;
      if (!Object.keys(model.odb.layers).length) throw new Error('No copper layer features found in the ODB++ job.');
      rep.frac(0.9);
    }
  } else {
    throw new Error('Unknown saved design format.');
  }
  prepareDesignModel(model, target, { globalStyle: false });
  let sch = null;
  if (saved.sch) {
    rep.note('reading the schematic');
    await yieldToPaint();
    sch = await runHeavyParse(() => parseSchematic(saved.sch.text));
  }
  return {
    model, sch,
    files: { layout: src.name || '', sch: saved.sch ? (saved.sch.name || '') : '' },
    visible: true, gerberSources,
    source: src, schSource: saved.sch || null,
  };
}
// Bring one saved design into the live workspace (the tab that was on screen).
async function restoreRecordLive(rec, vp) {
  const data = rec._saved;
  const hasDesign = !!(data && data.primary);
  const rep = restoreReporter(rec);
  tabSet.activate(rec.id);
  swapWorkspace(rec); // an empty workspace for the loaders to fill
  try {
    if (hasDesign) {
      await loadTabDesign(data.primary, 'primary', rep, { deferNets: true });
      if (variants.primary.model && data.comparison) {
        try { await loadTabDesign(data.comparison, 'comparison', rep, { deferNets: true }); }
        catch (e) { console.error('Could not restore a kept comparison design:', e); rec.pendingComparison = data.comparison; }
      }
    }
  } catch (e) { console.error('Could not restore a kept design:', e); }
  if (hasDesign && !variants.primary.model) {
    // keep the payload (data must never be dropped because of a parse failure)
    failedTabPayloads.push({ id: rec.id, title: rec.title || 'Saved design', primary: data.primary, comparison: data.comparison || null });
    tabSet.remove(rec.id);
    bootComplete(rec, false);
    updateTabBar();
    return false;
  }
  captureTab(rec);
  rec._saved = null;
  watchNets(rec, rec.primary);
  if (rec.comparison.model) watchNets(rec, rec.comparison);
  mergeRecordView(rec, vp);
  rec.restoreState = 'ready';
  bootComplete(rec, true);
  return true;
}
// Build one saved design in the background and hand it to its tab record. Safe
// to call again while it runs: the promise is shared, so a click on the tab waits
// for the same build instead of starting a second one.
function startRecordRestore(rec) {
  if (rec._restorePromise) return rec._restorePromise;
  const data = rec._saved;
  const vp = rec._savedView || null;
  rec._restorePromise = (async () => {
    if (rec.restoreState !== 'pending' || !tabSet.get(rec.id)) {
      // Already restored, or closed while it was queued: make sure the restore
      // progress does not wait for it.
      if (!tabSet.get(rec.id)) bootCancel(rec); else bootComplete(rec, true);
      return false;
    }
    rec.restoreState = 'loading';
    updateTabBar();
    const rep = restoreReporter(rec);
    try {
      if (!data || !data.primary) {
        // an empty tab is a tab too
        rec.primary = emptyVariant(); rec.comparison = emptyVariant();
        rec._saved = null;
      } else {
        const primary = await buildSavedVariant(data.primary, 'primary', rep);
        let comparison = null;
        if (primary && primary.model && data.comparison) {
          try { comparison = await buildSavedVariant(data.comparison, 'comparison', rep); }
          catch (e) { console.error('Could not restore a kept comparison design:', e); rec.pendingComparison = data.comparison; }
        }
        if (!tabSet.get(rec.id)) { bootCancel(rec); return false; }
        if (!primary || !primary.model) throw new Error('The saved design could not be read.');
        rec.primary = primary;
        rec.comparison = comparison || emptyVariant();
        rec._saved = null;
      }
      if (!tabSet.get(rec.id)) { bootCancel(rec); return false; }
      watchNets(rec, rec.primary);
      if (rec.comparison.model) watchNets(rec, rec.comparison);
      primeRecordView(rec);
      mergeRecordView(rec, vp);
      rec.restoreState = 'ready';
      bootComplete(rec, true);
      return true;
    } catch (e) {
      console.error('Could not restore a kept design:', e);
      if (tabSet.get(rec.id)) {
        failedTabPayloads.push({ id: rec.id, title: rec.title || 'Saved design', primary: data.primary, comparison: data.comparison || null });
        tabSet.remove(rec.id);
        if (!tabSet.length) initEmptyTab();
      }
      bootComplete(rec, false);
      return false;
    } finally {
      updateTabBar();
    }
  })();
  return rec._restorePromise;
}
function showRestoreFailures() {
  if (!failedTabPayloads.length) return;
  const fn = $('fileNames');
  if (!fn) return;
  const note = `${failedTabPayloads.length} saved tab${failedTabPayloads.length === 1 ? '' : 's'} could not be reopened (kept in this browser)`;
  if (!fn.textContent.includes(note)) fn.textContent += `  |  ${note}`;
  fn.title = fn.textContent;
  console.warn('Some saved tabs could not be reopened; their files are kept in the session:', failedTabPayloads.map(t => t.title));
}
async function restoreSession() {
  if (typeof indexedDB === 'undefined' || !tabsReady || variants.primary.model) return; // nothing kept, or the user already opened something
  bootOpening();
  let saved = null, legacy = null;
  try { saved = await sessionTx('readonly', st => st.get(SESSION_TABS_KEY)); }
  catch (e) { console.warn('Could not read the kept session:', e); bootHide(); return; }
  if (!saved || !Array.isArray(saved.tabs) || !saved.tabs.length) {
    // sessions kept by earlier versions had one design: open it as a single tab
    try { legacy = await sessionTx('readonly', st => st.get(SESSION_KEY)); } catch (e) { legacy = null; }
    if (!legacy || !legacy.primary) { bootHide(); return; }
    saved = { v: 0, active: null, tabs: [{ id: null, primary: legacy.primary, comparison: legacy.comparison || null }] };
  }
  if (variants.primary.model) { bootHide(); return; } // the user opened something while the session was being read
  let kept = null;
  try { kept = JSON.parse(localStorage.getItem(SESSION_TABS_VIEW_KEY) || 'null'); } catch (e) { kept = null; }
  let oldView = null;
  if (!kept) { try { oldView = JSON.parse(localStorage.getItem(SESSION_VIEW_KEY) || 'null'); } catch (e) { oldView = null; } }
  // Warnings were shown when the files were first opened; log them instead of
  // popping the same dialogs on every reload.
  const realAlert = window.alert;
  window.alert = m => console.warn('[restore]', m);
  restoringSession = true;
  let records = [], activeRec = null;
  try {
    for (const t of [...tabSet.items]) tabSet.remove(t.id);
    const datas = saved.tabs.filter(Boolean);
    for (const data of datas) records.push(tabSet.add(makeRestoredRecord(data), { activate: false }));
    if (!records.length) { initEmptyTab(); bootHide(); return; }
    bootStart(records.length);
    updateTabBar(); // every saved tab shows up straight away, with a spinner
    for (const rec of records) {
      rec._savedView = savedViewFor(rec._saved, kept, saved, oldView);
      // keep the kept zoom/side in the record even before it is restored, so a
      // page that closes while the background build runs still saves it
      if (rec._savedView) rec.viewCfg = rec._savedView;
    }
    // The design that was on screen loads first; if its files cannot be read,
    // fall back to the next kept tab rather than leaving the page empty.
    const preferred = (kept && kept.active && tabSet.get(kept.active)) || (saved.active && tabSet.get(saved.active)) || records[0];
    const order = [preferred, ...records.filter(r => r !== preferred)];
    for (const rec of order) {
      if (!tabSet.get(rec.id)) continue;
      if (await restoreRecordLive(rec, rec._savedView)) { activeRec = rec; break; }
    }
    if (!activeRec) initEmptyTab();
    else {
      applySavedGlobals((kept && kept.global) || (saved.v === 0 && oldView ? { typeVis: oldView.typeVis } : null));
      await applyTabWorkspace(activeRec);
      bootActiveReady();
    }
    updateFileNames();
  } catch (e) {
    console.error('Could not restore the kept session:', e);
    bootHide();
    if (!tabSet.length) initEmptyTab();
  } finally {
    window.alert = realAlert;
    restoringSession = false;
  }
  updateTabBar();
  showRestoreFailures();
  if (saved.v === 0) {
    // finish the migration to tabs, then drop the old single-design copy
    saveSession(); saveSessionView();
    sessionWrite = sessionWrite
      .then(() => sessionTx('readwrite', st => st.delete(SESSION_KEY)))
      .catch(e => console.warn('Could not remove the old single-design session:', e));
    try { localStorage.removeItem(SESSION_VIEW_KEY); } catch (e) { /* storage unavailable */ }
  }
  // Everything that was not the active tab is built in the background. The page
  // stays usable; a click on one of those tabs waits for its own build.
  const pending = records.filter(r => r !== activeRec && r.restoreState === 'pending' && tabSet.get(r.id));
  if (pending.length) {
    backgroundRestore = (async () => {
      // let the active design paint and settle before the CPU gets busy
      await new Promise(r => (window.requestIdleCallback || (f => setTimeout(f, 80)))(r, { timeout: 700 }));
      await Promise.allSettled(pending.map(startRecordRestore));
      await netsSettled();
      updateFileNames();
      showRestoreFailures();
      updateTabBar();
      maybeBootDone();
    })();
  }
}
// ======================= 3D VIEW =======================
// The 3D view takes over the canvas area; its settings are the right
// column's 3D tab, shown only while it is on. board3d.js (three.js) is loaded
// on first use and reads the primary design through window.CAMView3D.
const BOARD3D_VERSION = '20261209e';
let tabBefore3d = 'parts', model3d = null;
const CONTROLS_2D = ['btnMeasure', 'btnTop', 'btnBottom', 'chkLabels', 'chkDim'];
// The layer list drives the 3D board, with a set of its own: the 2D set is
// kept aside while 3D is on (vis2d) and the 3D one while it is off (vis3d).
// The first time, the 3D set is what a finished board shows.
function realistic3dVis(M) {
  const roles = new Set();
  for (const side of ['top', 'bottom']) { const i = Board3DData.sideLayers(M, side); for (const n of [...i.mask, ...i.silk]) roles.add(String(n)); }
  for (const l of Object.values(M.layers)) l.vis = l.copper ? true : l.pseudo ? l.num !== 'KEEPOUT' : roles.has(String(l.num));
}
function enter3dLayers(M) {
  if (!M || M._in3d) return;
  M._in3d = true;
  for (const l of Object.values(M.layers)) { l.vis2d = l.vis; if (l.vis3d !== undefined) l.vis = l.vis3d; }
  if (!M._has3dSet) { M._has3dSet = true; realistic3dVis(M); }
}
function leave3dLayers(M) {
  if (!M || !M._in3d) return;
  M._in3d = false;
  for (const l of Object.values(M.layers)) { l.vis3d = l.vis; l.vis = l.vis2d; delete l.vis2d; }
}
// In panel mode the 3D view shows the whole panel: the design flattened once
// per copy (panel-flat.js), rebuilt when the layout changes.
let panelFlatCache = null;
function panelFlat() {
  const M = variants.primary.model;
  if (!panelOn || !panelP || !M) return null;
  const k = panelUnit(), sides = {}, silk = {};
  for (const side of ['top', 'bottom']) {
    const i = Board3DData.sideLayers(M, side);
    sides[side] = { copper: i.copper, mask: i.mask };
    silk[side] = i.silk.length ? i.silk[0] : null;
  }
  const keepOff = panelExportState().route === 'B';
  if (panelFlatCache && panelFlatCache.P === panelP && panelFlatCache.M === M && panelFlatCache.keepOff === keepOff) return panelFlatCache.flat;
  const flat = PanelFlat.flatten(M, panelP, { k, sides, silk, board: panelBoardData(), sourceName: panelSourceName(), keepOffBoard: keepOff, instanced: true });
  panelFlatCache = { P: panelP, M, flat, keepOff };
  return flat;
}
window.CAMView3D = {
  snapshot() {
    const v = variants.primary, M = v.model;
    if (!M) return null;
    const F = panelFlat();
    // a panel: its own objects and drills (model), the board drawn once per copy (source, copies)
    const pnl = F ? { source: M, copies: F.panel.insts, srcBB: F.panel.srcBB, keepOff: F.panel.keepOffBoard } : {};
    return { model: F || M, ...pnl, panel: F ? Object.assign({}, F.panel, { layers: panelLayerVis() }) : null, name: v.files.layout + (F ? ' (panel)' : ''), odbMode: M.odbDesign ? 'odb' : state.odbMode, colorOf: it => itemColor(it.src || it, M), typeVis: state.typeVis };
  },
  // what is selected in the primary design, for the 3D highlight (in a panel: on the selected copy)
  selection() {
    if (activeVariant !== 'primary' || !variants.primary.model) return null;
    const M = variants.primary.model;
    const sel = { part: state.selPart, item: state.selItem, nets: state.hiNets, lighten, layerColor: n => (M.layers[n] && /^#[0-9a-f]{6}$/i.test(M.layers[n].color) ? M.layers[n].color : '#ffffff') };
    // a panel: the same selection, shown on the copy it was made on
    if (panelFlat()) sel.copy = state.selInst || 0;
    return sel;
  },
  // a click on one face of the 3D board, in primary model units; null: off the board
  // (in a panel: panel units, taken back to the copy and the source design's frame)
  pick(p) {
    if (!p) { clearSel(); return; }
    if (!variants.primary.model) return;
    if (activeVariant !== 'primary') setActiveVariant('primary');
    const F = panelFlat();
    if (F) {
      const at = PanelFlat.locate(F, variants.primary.model.bb, p.x, p.y);
      if (!at) { clearSel(); return false; }
      state.selInst = at.i;
      p = Object.assign({}, p, { x: at.x, y: at.y });
    }
    // a copper sheet of the exploded stack: its objects and nets only, no parts
    if (p.L != null) {
      const h = hitLayer3d(p.x, p.y, p.L, p.tol);
      if (!h) return false;
      if (!p.add) state.hiNets.clear();
      const net = itemNet(h, p.x, p.y);
      state.selItem = h; state.selNet = net; state.selPart = null;
      if (net) state.hiNets.add(net);
      showItem(h, net); requestDraw();
      return true;
    }
    selectHit(hitTest3d(p.x, p.y, p.side, p.tol), p.add);
    return true;
  },
  focusSelection() {
    if (activeVariant !== 'primary') return;
    const M = variants.primary.model, it = state.selItem;
    if (it && state.selNet && M.nets[state.selNet]) { const l = M.layers[it.L]; zoomTo(M.nets[state.selNet].bb, 5, l && (l.side === 'top' || l.side === 'bottom') ? l.side : undefined); }
    else if (state.selPart && M.parts[state.selPart]) { const p = M.parts[state.selPart]; zoomTo(p.bb, 12, p.mir ? 'bottom' : 'top'); }
  },
};
// The objects on one face of the board: its outer copper, and the checked
// layers shown on that side (mask, silkscreen, drawings), as hitTest ranks them.
function hitTest3d(x, y, side, tol) {
  const M = variants.primary.model, outer = Board3DData.sideLayers(M, side).copper;
  const order = Object.values(M.layers).filter(l => M.byLayer[l.num] && l.vis && !l.pseudo &&
    (l.copper ? outer != null && String(l.num) === String(outer) : !l.mirror3d && (l.side3d || (l.side === 'bottom' ? 'bottom' : 'top')) === side));
  order.sort((a, b) => (a.copper ? 1 : 0) - (b.copper ? 1 : 0)); // copper last: it wins ties, as the near side does in 2D
  let best = null, bestKey = null;
  for (const [it, li] of nearItems(M, x, y, tol, order)) {
    if (!itemColor(it, M) || !hitItem(it, x, y, tol)) continue;
    const key = [RANK[it.cls] ?? 5, -li];
    if (!best || key[0] < bestKey[0] || (key[0] === bestKey[0] && key[1] < bestKey[1])) { best = it; bestKey = key; }
  }
  if (!best || bestKey[0] >= 4) {
    let bp = null, area = Infinity;
    for (const p of Object.values(M.parts)) {
      const b = p.bb;
      if (!b || !!p.mir !== (side === 'bottom') || x < b[0] || x > b[2] || y < b[1] || y > b[3]) continue;
      const a = (b[2] - b[0]) * (b[3] - b[1]);
      if (a < area) { area = a; bp = p; }
    }
    if (bp) return { part: bp };
  }
  return best ? { item: best, net: itemNet(best, x, y) } : null;
}
function hitLayer3d(x, y, L, tol) {
  const M = variants.primary.model, l = M.layers[L];
  if (!l || !l.vis) return null;
  let best = null, bestRank = Infinity;
  for (const [it] of nearItems(M, x, y, tol, [l])) {
    if (!itemColor(it, M) || !hitItem(it, x, y, tol)) continue;
    const r = RANK[it.cls] ?? 5;
    if (r < bestRank) { best = it; bestRank = r; }
  }
  return best;
}
function notify3D() {
  if (panelOn) {
    if (!variants.primary.model) setPanel(false);
    else {
      // another board: its own settings, not the last one's edits
      if (panelDesignKey() !== panelSettingsKey) { panelSettings = loadPanelSettings(); state.selInst = 0; panelExportReport = null; }
      relayoutPanel(true);
    }
  }
  if (!variants.primary.model && mode3d) { set3D(false); return; }
  if (mode3d && variants.primary.model !== model3d) {
    leave3dLayers(model3d);
    model3d = variants.primary.model;
    enter3dLayers(model3d);
    syncLayerChecks();
  }
  if (view3d) view3d.designChanged();
}
async function set3D(on) {
  on = !!on && !!variants.primary.model;
  if (on === mode3d) return;
  if (on && state.measure) toggleMeasure(false);
  mode3d = on;
  document.body.classList.toggle('mode3d', on);
  $('btn3d').classList.toggle('on', on);
  $('btn3d').setAttribute('aria-pressed', String(on));
  // the 2D view's own controls do nothing here; remember which were already off
  for (const id of CONTROLS_2D) {
    const el = $(id);
    if (on) { el.dataset.off3d = el.disabled ? '' : '1'; el.disabled = true; }
    else { if (el.dataset.off3d) el.disabled = false; delete el.dataset.off3d; }
  }
  if (on) { model3d = variants.primary.model; enter3dLayers(model3d); }
  else { leave3dLayers(model3d); model3d = null; }
  syncLayerChecks();
  $('tab3d').hidden = !on;
  $('right').classList.toggle('has3d', on);
  if (on) { if (curTab !== 'v3d') tabBefore3d = curTab; selectTab('v3d'); }
  else if (curTab === 'v3d') selectTab(tabBefore3d);
  if (!on) { if (view3d) view3d.hide(); requestDraw(); return; }
  if (!view3d) {
    $('overlay').hidden = false; $('overlayMsg').textContent = 'Loading the 3D view…';
    try { view3d = await import('./board3d.js?v=' + BOARD3D_VERSION); }
    catch (e) { console.error(e); $('overlay').classList.add('error'); $('overlayMsg').textContent = 'Could not load the 3D view: ' + (e && e.message || e); return; }
  }
  if (mode3d) view3d.show();
}
$('btnRealistic').onclick = () => { const M = variants.primary.model; if (M && mode3d) { realistic3dVis(M); syncLayerChecks(); } };
$('btn3d').onclick = () => set3D(!mode3d);

// ======================= PANEL =======================
// Panelization: copies of the primary design laid out in a manufacturing
// panel (panel.js), with the rules of a fab profile (panel-profiles.js). The
// design itself is never changed; it is drawn once per copy (instsOf).
const PANEL_KEY = 'camview.panel.v1';
let panelSettings = null, tabBeforePanel = 'parts', panelTabShown = 'profile';
state.selInst = 0;
function panelStore() { try { return JSON.parse(localStorage.getItem(PANEL_KEY)) || {}; } catch (e) { return {}; } }
// The panel's own view layers, shown above the design's layers while Panelize
// is on: the V-scores and the milling (router slots on a V-cut panel, the
// routed contour and the mouse bites on a milled one). Their visibility and
// colour are view state, kept in this browser next to the panel settings.
const PANEL_LAYER_DEF = { vcut: { name: 'V-scores', color: '#ff5ad8' }, mill: { name: 'Milling', color: '#ff9f43' } };
let panelLayerCfg = null;
function panelLayerConfig() {
  if (!panelLayerCfg) {
    let saved = {};
    try { saved = (panelStore().layers) || {}; } catch (e) { /* storage unavailable */ }
    panelLayerCfg = {};
    for (const [k, d] of Object.entries(PANEL_LAYER_DEF)) {
      const o = saved[k] || {};
      panelLayerCfg[k] = { vis: o.vis !== false, color: /^#[0-9a-f]{6}$/i.test(o.color || '') ? o.color : d.color };
    }
  }
  return panelLayerCfg;
}
function panelLayerVis() { const L = panelLayerConfig(); return { vcut: L.vcut.vis, mill: L.mill.vis }; }
function savePanelLayerConfig() {
  try {
    const st = panelStore(), out = {};
    for (const [k, v] of Object.entries(panelLayerConfig())) out[k] = { vis: v.vis, color: v.color };
    st.layers = out;
    localStorage.setItem(PANEL_KEY, JSON.stringify(st));
  } catch (e) { /* storage unavailable */ }
}
const hexA = (hex, a) => { const n = parseInt(String(hex).slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };
// The rows in the layer list: only what the current panel actually uses.
function panelLayerRows(P) {
  const s = P.settings, rows = [];
  const scores = P.vscores.filter(v => !v.off).length;
  if (s.method === 'vcut') rows.push(['vcut', `${scores} score${scores === 1 ? '' : 's'}`, 'V-score lines (dashed on the canvas, grooves in 3D)']);
  if (s.method === 'vcut' && P.routes && P.routes.slots.length) {
    const on = P.routes.slots.filter(q => !q.off).length;
    rows.push(['mill', `${on} router slot${on === 1 ? '' : 's'}`, 'Router slots: the bit’s width on the canvas, cut through the panel in 3D']);
  } else if (s.method === 'milling' && P.mill) {
    const on = P.mill.tabs.filter(t => !t.off && !t.missing).length;
    rows.push(['mill', `${on} tab${on === 1 ? '' : 's'} · ${P.mill.bites.length} bites`, 'The routed contour, the tabs and the mouse bites (in 3D they are the panel\'s shape)']);
  }
  return rows;
}
function renderPanelLayers() {
  const box = $('panelLayers');
  if (!box) return;
  if (!panelOn || !panelP) { box.hidden = true; box.innerHTML = ''; return; }
  const L = panelLayerConfig(), rows = panelLayerRows(panelP);
  box.hidden = false;
  let head = box.querySelector('.panelLayerHead');
  if (!head) { head = document.createElement('div'); head.className = 'panelLayerHead'; head.textContent = 'Panel'; box.prepend(head); }
  const keep = new Set(rows.map(r => r[0]));
  for (const row of [...box.querySelectorAll('.lrow')]) if (!keep.has(row.dataset.panelLayer)) row.remove();
  for (const [key, count, note] of rows) {
    let row = box.querySelector('.lrow[data-panel-layer="' + key + '"]');
    if (!row) {
      row = document.createElement('div'); row.className = 'lrow'; row.dataset.panelLayer = key;
      const cell = document.createElement('span'); cell.className = 'layerCell primary';
      const cb = document.createElement('input'); cb.type = 'checkbox'; cb.setAttribute('aria-label', PANEL_LAYER_DEF[key].name);
      const col = document.createElement('input'); col.type = 'color'; col.setAttribute('aria-label', PANEL_LAYER_DEF[key].name + ' colour');
      cell.append(cb, col);
      const lab = document.createElement('span'); lab.className = 'layerLabel';
      const ln = document.createElement('span'); ln.className = 'ln';
      const lc = document.createElement('span'); lc.className = 'lc';
      lab.append(ln, lc); row.append(cell, lab);
      cb.onchange = () => {
        L[key].vis = cb.checked; savePanelLayerConfig(); requestDraw();
        if (mode3d && view3d) view3d.panelLayersChanged(panelLayerVis());
      };
      col.oninput = () => { L[key].color = col.value; savePanelLayerConfig(); requestDraw(); };
      ln.onclick = () => { cb.checked = !cb.checked; cb.onchange(); };
      ln.title = note;
      box.append(row);
    }
    const cb = row.querySelector('input[type=checkbox]'), col = row.querySelector('input[type=color]');
    cb.checked = L[key].vis; col.value = L[key].color;
    row.querySelector('.ln').textContent = PANEL_LAYER_DEF[key].name;
    row.querySelector('.ln').title = note;
    row.querySelector('.lc').textContent = count;
  }
}
// Settings are kept per board, keyed by what the board is (outline size, object
// and layer counts), not by its file name: loose Gerber files are all called
// "Gerber set (n files)". A board seen for the first time takes the general
// choices of the last one panelized (Panel.carry), never its layout or hand edits.
function panelDesignKey() {
  const M = variants.primary.model;
  if (!M) return 'design';
  const b = panelBoardData().bb;
  return 'b:' + (b[2] - b[0]).toFixed(2) + 'x' + (b[3] - b[1]).toFixed(2) + ':' + M.items.length + ':' + Object.keys(M.layers).length;
}
let panelSettingsKey = null;
function loadPanelSettings() {
  const st = panelStore(), key = panelDesignKey(), own = st.designs && st.designs[key];
  panelSettingsKey = key;
  return own ? Panel.normalize(own) : Panel.carry(st.last || null);
}
// The primary board was rebuilt from a changed file set (a layer deleted, or a
// file added to it): its object and layer counts, and so its settings key,
// changed. While the outline is the same size it is the same board, so its
// panel (layout, hand edits) moves to the new key instead of being reset.
function carryPanelSettings(oldKey) {
  if (!variants.primary.model) return;
  const newKey = panelDesignKey();
  if (newKey === oldKey || newKey.split(':')[1] !== oldKey.split(':')[1]) return;
  if (panelOn && panelSettings && panelSettingsKey === oldKey) {
    panelSettingsKey = newKey;
    savePanelSettings();
    return;
  }
  try {
    const st = panelStore(), own = st.designs && st.designs[oldKey];
    if (!own) return;
    st.designs[newKey] = own;
    localStorage.setItem(PANEL_KEY, JSON.stringify(st));
  } catch (e) { /* storage unavailable */ }
}
function savePanelSettings() {
  try {
    const st = panelStore();
    st.last = panelSettings;
    st.designs = st.designs || {};
    delete st.designs[panelDesignKey()];
    st.designs[panelDesignKey()] = panelSettings; // most recent last
    const keys = Object.keys(st.designs);
    for (const k of keys.slice(0, Math.max(0, keys.length - 40))) delete st.designs[k];
    localStorage.setItem(PANEL_KEY, JSON.stringify(st));
  } catch (e) { /* storage unavailable */ }
}
const panelUnit = () => unitMM(variants.primary.model.units);
// What the panel checks need from the board, in mm in the board's own frame:
// boxes of its copper (drawn items and ODB++ features, clear polarity left
// out) and its outline as point lists. Cached on the model.
// Strokes this thin are drawings (an outline traced on a copper layer), not copper.
const HAIRLINE_MM = 0.01;
function panelBoardData() {
  const M = variants.primary.model, k = panelUnit();
  if (M._panelBoard && M._panelBoard.k === k) return M._panelBoard;
  const copper = [], outline = [], marking = [];
  const isCu = L => M.layers[L] && M.layers[L].copper;
  // silkscreen and assembly drawings: what reaches past the board edge (a
  // connector hanging over it) lands on whatever is beside the copy
  const isMarking = L => M.layers[L] && /SILK|ASSEMBLY|COMPONENT/.test(M.layers[L].type || '');
  for (const it of M.items) {
    if (it.bb && isMarking(it.L)) marking.push(it.bb.map(v => v * k));
    if (it.L === 'BOARD') {
      let pl = null;
      if (it.t === 'circ') { pl = []; for (let i = 0; i < 64; i++) { const a = i / 64 * 2 * Math.PI; pl.push((it.cx + it.r * Math.cos(a)) * k, (it.cy + it.r * Math.sin(a)) * k); } pl.closed = true; }
      else if (it.pts && it.pts.length >= 4) { pl = it.pts.map(v => v * k); pl.closed = !!it.closed; }
      if (pl) outline.push(pl);
    } else if (it.bb && !it.neg && isCu(it.L) && !/^(pourout|void|keepout)$/.test(it.cls || '') && !(!it.fill && (it.w || 0) * k <= HAIRLINE_MM)) copper.push(it.bb.map(v => v * k));
  }
  if (M.odb) for (const [num, ol] of Object.entries(M.odb.layers)) if (isMarking(num)) for (const op of ol.ops) if (op.bb) marking.push(op.bb.map(v => v * k));
  if (M.odb) for (const [num, ol] of Object.entries(M.odb.layers)) if (isCu(num)) for (const op of ol.ops) if (op.bb && !op.neg && !(/^[LA]$/.test(op.rec) && (op.w || 0) * k <= HAIRLINE_MM)) copper.push(op.bb.map(v => v * k));
  // the board's edge is the outline's centreline, not the outside of its line width
  const O = outline.length ? Panel.outlineSides(outline) : null;
  const D = { k, copper, outline, bb: O ? O.bb : M.bb.map(n => n * k) };
  // How far markings that cross the edge reach past each side of the outline's
  // box. Objects wholly outside it are not panelized (the export leaves them out).
  D.overhang = { l: 0, b: 0, r: 0, t: 0 };
  for (const q of marking) {
    const b = D.bb;
    if (q[2] < b[0] || q[0] > b[2] || q[3] < b[1] || q[1] > b[3]) continue;
    const o = D.overhang;
    o.l = Math.max(o.l, b[0] - q[0]); o.b = Math.max(o.b, b[1] - q[1]);
    o.r = Math.max(o.r, q[2] - b[2]); o.t = Math.max(o.t, q[3] - b[3]);
  }
  // distance (mm, board frame) from a point to the nearest copper item, up to 3 mm (Infinity beyond):
  // the milling check for copper near mouse-bite holes; real shapes, not boxes, so a plane counts where it is
  let cuGrid = null;
  const cuMemo = new Map(); // board-frame points repeat between relayouts (the same bites)
  D.copperDist = (x, y) => {
    const mk = Math.round(x * 1000) + ',' + Math.round(y * 1000);
    if (cuMemo.has(mk)) return cuMemo.get(mk);
    const v = copperDistAt(x, y);
    if (cuMemo.size > 20000) cuMemo.clear();
    cuMemo.set(mk, v);
    return v;
  };
  const copperDistAt = (x, y) => {
    const cell = 2 / k, R = 3 / k;
    if (!cuGrid) {
      cuGrid = new Map();
      for (const it of M.items) {
        if (!it.bb || it.neg || it.L === 'BOARD' || !isCu(it.L) || /^(pourout|void|keepout)$/.test(it.cls || '') || (!it.fill && (it.w || 0) * k <= HAIRLINE_MM)) continue;
        for (let i = Math.floor(it.bb[0] / cell); i <= Math.floor(it.bb[2] / cell); i++) for (let j = Math.floor(it.bb[1] / cell); j <= Math.floor(it.bb[3] / cell); j++) { const kk = i + ',' + j; (cuGrid.get(kk) || cuGrid.set(kk, []).get(kk)).push(it); }
      }
    }
    const xd = x / k, yd = y / k, seen = new Set();
    let best = Infinity;
    for (let i = Math.floor((xd - R) / cell); i <= Math.floor((xd + R) / cell); i++) for (let j = Math.floor((yd - R) / cell); j <= Math.floor((yd + R) / cell); j++) for (const it of cuGrid.get(i + ',' + j) || []) {
      if (seen.has(it)) continue; seen.add(it);
      if (it.bb[0] - xd > R || xd - it.bb[2] > R || it.bb[1] - yd > R || yd - it.bb[3] > R) continue;
      best = Math.min(best, pointItemDist(it, xd, yd));
    }
    return best * k > 3 ? Infinity : best * k;
  };
  D.fids = panelFindFiducials(M, k);
  // round holes, for the router: a cut-out drawn on the outline that a drill already makes is not routed
  D.drills = (M.byLayer.DRILL || []).filter(it => it.t === 'circ').map(it => ({ x: it.cx * k, y: it.cy * k, d: 2 * it.r * k }));
  // fabrication objects wholly outside the outline (a disclaimer, a title block): the export leaves them out
  const ob = D.bb, t = 1e-3, fab = L => L === 'DRILL' || (M.layers[L] && !M.layers[L].pseudo && !/DOCUMENT|ASSEMBLY|COMPONENT/i.test(M.layers[L].type || ''));
  D.offBoard = 0;
  for (const it of M.items) if (it.bb && it.L !== 'BOARD' && fab(it.L) && (it.bb[2] * k < ob[0] - t || it.bb[0] * k > ob[2] + t || it.bb[3] * k < ob[1] - t || it.bb[1] * k > ob[3] + t)) D.offBoard++;
  return (M._panelBoard = D);
}
// Diameter of an item that is a filled disc (a round flash, a round ODB++ pad,
// a dot stroke, a circle polygon), else 0. Design units.
function roundDia(it) {
  if (it.neg) return 0;
  if (it.t === 'circ') return it.fill ? 2 * it.r : 0;
  const p = it.pts;
  if (!p || p.length < 2) return 0;
  const b = it.bb;
  if (!it.fill && it.w > 0) { // a stroke that does not move: a dot of width w
    for (let i = 2; i < p.length; i++) if (Math.abs(p[i] - p[i % 2]) > 1e-6) return 0;
    return it.w;
  }
  if (it.fill && p.length >= 32) { // a polygon close to a circle
    const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2, r = (b[2] - b[0]) / 2;
    if (!(r > 0) || Math.abs((b[3] - b[1]) / 2 - r) > 0.02 * r) return 0;
    for (let i = 0; i < p.length; i += 2) if (Math.abs(Math.hypot(p[i] - cx, p[i + 1] - cy) - r) > 0.03 * r) return 0;
    return 2 * r;
  }
  return 0;
}
const itemCentre = it => (it.t === 'circ' ? [it.cx, it.cy] : [(it.bb[0] + it.bb[2]) / 2, (it.bb[1] + it.bb[3]) / 2]);
// Distance from a point to an item's copper (0 inside it). Design units.
function pointItemDist(it, x, y) {
  if (it.t === 'circ') { const d = Math.hypot(x - it.cx, y - it.cy); return it.fill ? Math.max(0, d - it.r - (it.w || 0) / 2) : Math.max(0, Math.abs(d - it.r) - (it.w || 0) / 2); }
  const p = it.pts, n = p ? p.length : 0;
  if (!n) return Infinity;
  if (it.fill && it.closed !== false && inPoly(p, x, y) && !(it.holes && it.holes.some(h => inPoly(h, x, y)))) return 0;
  let m = Infinity;
  const segs = q => { for (let k = 0; k + 3 < q.length; k += 2) m = Math.min(m, distSeg(x, y, q[k], q[k + 1], q[k + 2], q[k + 3])); if ((it.closed || it.fill) && q.length >= 4) m = Math.min(m, distSeg(x, y, q[q.length - 2], q[q.length - 1], q[0], q[1])); };
  segs(p);
  if (it.fill && it.holes) for (const h of it.holes) segs(h);
  if (n === 2) m = Math.hypot(x - p[0], y - p[1]);
  return Math.max(0, m - (it.w || 0) / 2);
}
// The board's own fiducials (Panel.findFiducials), from the outer copper, the
// mask and paste openings, the drills and the parts. Board frame, mm.
function panelFindFiducials(M, k) {
  const t0 = performance.now();
  const L = Object.values(M.layers), cu = L.filter(l => l.copper);
  const outer = { top: cu.find(l => l.side === 'top') || cu.find(l => +l.num === 1), bottom: cu.length > 1 ? (cu.find(l => l.side === 'bottom') || cu[cu.length - 1]) : null };
  const typed = (t, side) => L.filter(l => !l.copper && !l.pseudo && (l.type || '').toUpperCase() === t && l.side === side);
  const key = (x, y) => Math.round(x / (0.2 / k)) + ',' + Math.round(y / (0.2 / k));
  // round openings / holes indexed by position (neighbouring cells too)
  const index = list => { const m = new Map(); for (const o of list) for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) { const kk = (Math.round(o.x / (0.2 / k)) + dx) + ',' + (Math.round(o.y / (0.2 / k)) + dy); (m.get(kk) || m.set(kk, []).get(kk)).push(o); } return m; };
  const rounds = (layers, side) => { const out = []; for (const l of layers) for (const it of M.byLayer[l.num] || []) { const d = roundDia(it); if (d > 0) { const [x, y] = itemCentre(it); out.push({ x, y, d, side }); } } return out; };
  const masks = [], pastes = [];
  for (const side of ['top', 'bottom']) { masks.push(...rounds(typed('SOLDER_MASK', side), side)); pastes.push(...rounds(typed('PASTE_MASK', side), side)); }
  const drills = (M.byLayer.DRILL || []).filter(it => it.t === 'circ').map(it => ({ x: it.cx, y: it.cy, d: 2 * it.r }));
  const mIdx = index(masks), pIdx = index(pastes), dIdx = index(drills);
  const at = (idx, x, y) => idx.get(key(x, y)) || [];
  const hasMask = { top: typed('SOLDER_MASK', 'top').length > 0, bottom: typed('SOLDER_MASK', 'bottom').length > 0 };
  const parts = Object.values(M.parts || {}).filter(p => p.bb).map(p => ({ ref: p.ref, decal: p.decal, x: (p.bb[0] + p.bb[2]) / 2 * k, y: (p.bb[1] + p.bb[3]) / 2 * k, d: Math.min(p.bb[2] - p.bb[0], p.bb[3] - p.bb[1]) * k, side: p.mir ? 'bottom' : 'top' }));
  const fidParts = parts.filter(p => /^(FID\w*|FD\d+)$/i.test(p.ref) || /fiducial/i.test(p.decal || ''));
  const pads = [], keepM = new Set(), keepP = new Set(), keepD = new Set();
  // mask openings per side in a coarse grid (2 mm cells; big items in one list)
  const maskGrid = side => {
    const cell = 2 / k, g = new Map(), big = [];
    for (const l of typed('SOLDER_MASK', side)) for (const o of M.byLayer[l.num] || []) {
      if (o.neg || !o.bb) continue;
      const x0 = Math.floor(o.bb[0] / cell), x1 = Math.floor(o.bb[2] / cell), y0 = Math.floor(o.bb[1] / cell), y1 = Math.floor(o.bb[3] / cell);
      if ((x1 - x0 + 1) * (y1 - y0 + 1) > 64) { big.push(o); continue; }
      for (let i = x0; i <= x1; i++) for (let j = y0; j <= y1; j++) { const kk = i + ',' + j; (g.get(kk) || g.set(kk, []).get(kk)).push(o); }
    }
    return { cell, g, big };
  };
  const maskIdx = { top: maskGrid('top'), bottom: maskGrid('bottom') };
  // Largest radius around (x, y), up to rMax, whose circle lies inside the
  // drawn mask openings: 24 points per ring, in 1/40 steps of rMax. 0 when
  // the ring at rMin is not open (the common case: an ordinary pad).
  const openingRadius = (G, x, y, rMax, rMin) => {
    const set = new Set(G.big);
    for (let i = Math.floor((x - rMax) / G.cell); i <= Math.floor((x + rMax) / G.cell); i++) for (let j = Math.floor((y - rMax) / G.cell); j <= Math.floor((y + rMax) / G.cell); j++) for (const o of G.g.get(i + ',' + j) || []) set.add(o);
    const near = [...set];
    if (!near.length) return 0;
    const inside = (px, py) => near.some(o => hitItem(o, px, py, 0));
    const ring = (rr, n) => { for (let a = 0; a < n; a++) if (!inside(x + rr * Math.cos(a * 2 * Math.PI / n), y + rr * Math.sin(a * 2 * Math.PI / n))) return false; return true; };
    if (!ring(rMin, 8)) return 0;
    let r = 0;
    for (let i = 1; i <= 40; i++) { const rr = rMax * i / 40; if (!ring(rr, 24)) return r; r = rr; }
    return r;
  };
  // ODB++ pad attributes that declare a fiducial
  const odbFid = op => op && op.attrs && Object.entries(op.attrs).some(([a, v]) => (/pad_usage/i.test(a) && /fiducial/i.test(String(v))) || /fiducial_name/i.test(a));
  for (const side of ['top', 'bottom']) {
    const l = outer[side];
    if (!l) continue;
    const list = M.byLayer[l.num] || [];
    const odbOps = M.odb && M.odb.layers[l.num] ? M.odb.layers[l.num].ops : null;
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      if (it.cls === 'via') continue;
      const d = roundDia(it);
      if (!d) continue;
      const dm = d * k;
      const [x, y] = itemCentre(it);
      const fn = it.fn || (odbOps && odbFid(odbOps[i]) ? 'ODB++ fiducial attribute' : '');
      const declared = /FiducialPad/i.test(fn) || fn.startsWith('ODB') || fidParts.some(p => p.side === side && Math.hypot(p.x - x * k, p.y - y * k) <= Math.max(0.3, dm / 2));
      if (!declared && (dm < 0.5 || dm > 3)) continue;
      const near = (o, t) => Math.hypot(o.x - x, o.y - y) <= t;
      const ms = at(mIdx, x, y).filter(o => o.side === side && near(o, 0.05 / k));
      const ds = at(dIdx, x, y).filter(o => near(o, d / 2));
      const ps = at(pIdx, x, y).filter(o => o.side === side && near(o, d / 2));
      if (!declared && ds.length) continue;
      // the mask opening around the pad, whatever it is drawn with (flash, polygon, strokes)
      let maskD = ms.length ? Math.max(...ms.map(o => o.d)) : 0;
      if (hasMask[side] && maskD < 1.5 * d) {
        maskD = Math.max(maskD, 2 * openingRadius(maskIdx[side], x, y, 3 * d, declared ? 0 : 0.75 * d));
        if (!declared && maskD < 1.5 * d) continue;
      }
      // copper-free radius around the centre: other items on this layer, with clears drawn after them
      const R = Math.max(maskD / 2, 1.5 * d) * 1.2;
      let clear = R;
      for (let j = 0; j < list.length; j++) {
        const o = list[j];
        if (j === i || o.neg || !o.bb || o.t === 'text' || /^(pourout|void|keepout)$/.test(o.cls || '')) continue;
        if (o.bb[0] > x + clear || o.bb[2] < x - clear || o.bb[1] > y + clear || o.bb[3] < y - clear) continue;
        if (!o.fill && (o.w || 0) * k <= HAIRLINE_MM) continue;
        const rd = roundDia(o);
        if (rd && Math.hypot(...itemCentre(o).map((v, q) => v - [x, y][q])) < 1e-6) continue; // the same pad again
        let dist = pointItemDist(o, x, y);
        if (dist >= clear) continue;
        // a clear-polarity disc around the pad, drawn after this copper, cuts it back
        for (let q = j + 1; q < list.length; q++) { const n = list[q]; if (n.neg && n.t === 'circ' && Math.hypot(n.cx - x, n.cy - y) < 0.05 / k) dist = Math.max(dist, n.r); }
        clear = Math.min(clear, dist);
      }
      if (maskD > 0) keepM.add({ x, y, d: maskD, side });
      for (const o of ps) keepP.add(o); for (const o of ds) keepD.add(o);
      pads.push({ x: x * k, y: y * k, d: dm, side, fn, gap: Math.max(0, clear - d / 2) * k, layer: l.num });
    }
  }
  const mm = o => ({ x: o.x * k, y: o.y * k, d: o.d * k, side: o.side });
  const found = Panel.findFiducials({ pads, masks: [...keepM].map(mm), pastes: [...keepP].map(mm), drills: [...keepD].map(mm), parts: fidParts, hasMask });
  console.log(`Panel: ${found.length} board fiducial${found.length === 1 ? '' : 's'} (${found.filter(f => f.declared).length} declared) from ${pads.length} round pads in ${(performance.now() - t0).toFixed(0)} ms`);
  return found;
}
// The board as the panel sees it: its outline's bounding box, in mm.
const panelBoardMM = () => panelBoardData().bb;
function panelWorldBB() { const k = panelUnit(); return [0, 0, panelP.w / k, panelP.h / k]; }
function relayoutPanel(refit) {
  if (!panelOn || !variants.primary.model) return;
  panelExportMsg = ''; // the last saved package no longer matches
  if (refit) panelExportReport = null;
  const k = panelUnit();
  const before = JSON.stringify(panelInsts);
  const bd = panelBoardData(), pick = bd.fids[panelSettings.fid.pick] || bd.fids[0];
  panelP = Panel.layout(panelBoardMM(), panelSettings, Object.assign({}, bd, { fiducial: { template: pick ? { d: pick.d, mask: pick.mask, clear: pick.clear } : null, sides: [...new Set(bd.fids.map(f => f.side))] } }));
  panelSpot = null;
  // panel.js works in mm; the view works in design units
  panelInsts = panelP.boards.map(b => [b.m[0], b.m[1], b.m[2], b.m[3], b.m[4] / k, b.m[5] / k]);
  // the copies moved: a selection would point at the wrong copy
  if (before !== JSON.stringify(panelInsts) && (state.selItem || state.selPart || state.hiNets.size)) clearSel();
  if (!(state.selInst < panelInsts.length)) state.selInst = 0;
  savePanelSettings();
  syncPanelUI();
  if (mode3d && view3d) view3d.panelChanged();
  if (refit) fit(); else requestDraw();
}
function setPanelSetting(patch) {
  // hand-edited slot ends belong to one layout: a change that moves the
  // boards or the bit would map them onto other slots, so they start fresh
  const layoutKeys = ['method', 'profile', 'rows', 'cols', 'rot', 'pattern', 'rowRot', 'colRot', 'cellRot', 'gapX', 'gapY', 'frame', 'rail', 'rout', 'vedit'];
  if (Object.keys(patch).some(k => layoutKeys.includes(k))) { patch = Object.assign({}, patch, { routEnds: {} }); panelAutoReport = null; }
  // moving the boards, the scores or the frame reassigns the section ids:
  // per-section bits no longer belong to the same edge
  const geomKeys = ['method', 'profile', 'rows', 'cols', 'rot', 'pattern', 'rowRot', 'colRot', 'cellRot', 'gapX', 'gapY', 'frame', 'rail', 'vedit'];
  if (Object.keys(patch).some(k => geomKeys.includes(k))) patch = Object.assign({}, patch, { rout: Object.assign({}, panelSettings.rout, { sectBits: {} }, patch.rout || {}) });
  panelSettings = Panel.normalize(Object.assign({}, panelSettings, patch, patch.rail ? { rail: Object.assign({}, panelSettings.rail, patch.rail) } : {}));
  relayoutPanel(false);
}
// The copy under a point of the view (design units), and the point inside that copy.
function panelLocate(wx, wy) {
  const b = variants.primary.model.bb, pad = 2 / view.s;
  for (let i = 0; i < panelInsts.length; i++) {
    const [x, y] = Panel.apply(Panel.invert(panelInsts[i]), wx, wy);
    if (x >= b[0] - pad && x <= b[2] + pad && y >= b[1] - pad && y <= b[3] + pad) return { i, x, y };
  }
  return null;
}
// Rails and the panel edge, over the copies (Canvas2D, design units).
function drawPanelOverlay() {
  if (!panelP) return;
  const k = panelUnit(), minW = 1 / view.s;
  baseTransform();
  const rect = q => [q[0] / k, q[1] / k, (q[2] - q[0]) / k, (q[3] - q[1]) / k];
  ctx.fillStyle = 'rgba(255, 215, 0, 0.10)';
  for (const q of panelP.rails) ctx.fillRect(...rect(q));
  ctx.strokeStyle = 'rgba(255, 215, 0, 0.55)'; ctx.lineWidth = minW;
  for (const q of panelP.rails) ctx.strokeRect(...rect(q));
  ctx.strokeStyle = '#ffd700'; ctx.lineWidth = 1.5 * minW;
  ctx.strokeRect(0, 0, panelP.w / k, panelP.h / k);
  // V-scores: dashed, edge to edge; removed ones faint, so a click brings them back
  const PL = panelLayerConfig();
  if (PL.vcut.vis) for (const v of panelP.vscores) {
    const drag = scoreDrag && scoreDrag.anchor === v.anchor && scoreDrag.moved;
    const hot = scoreHover === v.anchor || drag;
    ctx.strokeStyle = v.off ? hexA(PL.vcut.color, 0.35) : PL.vcut.color;
    ctx.lineWidth = (hot ? 3 : v.off ? 1 : 1.5) * minW;
    ctx.setLineDash(v.off ? [2 * minW, 5 * minW] : [8 * minW, 4 * minW]);
    ctx.beginPath();
    if (v.axis === 'x') { ctx.moveTo(v.at / k, v.from / k); ctx.lineTo(v.at / k, v.to / k); }
    else { ctx.moveTo(v.from / k, v.at / k); ctx.lineTo(v.to / k, v.at / k); }
    ctx.stroke();
  }
  ctx.setLineDash([]);
  if (PL.mill.vis) {
    if (panelP.routes) { drawPanelRoutes(k, minW); drawPanelGaps(k, minW); }
    if (panelP.mill) drawPanelMill(k, minW);
  }
  drawPanelMarks(k, minW);
  // the spot a finding in the list points at
  if (panelSpot) {
    const q = panelSpot.map(n => n / k), pad = 4 * minW;
    ctx.strokeStyle = '#ff7b72'; ctx.lineWidth = 2 * minW;
    ctx.strokeRect(q[0] - pad, q[1] - pad, q[2] - q[0] + 2 * pad, q[3] - q[1] + 2 * pad);
  }
}
// Milled panel: the routed contour (orange), the tabs (filled; removed ones as a
// dashed box so a click brings them back) and the mouse-bite holes.
function drawPanelMill(k, minW) {
  const Mi = panelP.mill, col = panelLayerConfig().mill.color;
  if (Mi.contour) {
    ctx.strokeStyle = col; ctx.lineWidth = 1.5 * minW; ctx.lineJoin = 'round';
    ctx.beginPath();
    for (const l of Mi.contour.loops) { const p = PanelMill.sample(l, Math.PI / 36); ctx.moveTo(p[0] / k, p[1] / k); for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i] / k, p[i + 1] / k); ctx.closePath(); }
    ctx.stroke();
  }
  for (const t of Mi.tabs) {
    if (!t.rect) {
      if (t.hitRect) { const r = t.hitRect; ctx.strokeStyle = '#ff7b72'; ctx.lineWidth = 1.5 * minW; ctx.setLineDash([3 * minW, 3 * minW]); ctx.strokeRect(r[0] / k, r[1] / k, (r[2] - r[0]) / k, (r[3] - r[1]) / k); ctx.setLineDash([]); }
      continue;
    }
    const hot = tabHover === t.id || (tabDrag && tabDrag.id === t.id && tabDrag.moved);
    const q = [t.rect[0] / k, t.rect[1] / k, (t.rect[2] - t.rect[0]) / k, (t.rect[3] - t.rect[1]) / k];
    if (t.off) { ctx.strokeStyle = hexA(col, 0.5); ctx.lineWidth = minW; ctx.setLineDash([2 * minW, 3 * minW]); ctx.strokeRect(...q); ctx.setLineDash([]); continue; }
    ctx.fillStyle = t.uneven ? 'rgba(255, 123, 114, 0.45)' : hexA(col, 0.35);
    ctx.fillRect(...q);
    if (hot) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 2 * minW; ctx.strokeRect(...q); }
  }
  ctx.fillStyle = '#05070a'; ctx.strokeStyle = '#e6edf3'; ctx.lineWidth = minW;
  for (const b of Mi.bites) { ctx.beginPath(); ctx.arc(b.x / k, b.y / k, Math.max(b.d / 2 / k, 1.5 * minW), 0, 2 * Math.PI); ctx.fill(); ctx.stroke(); }
}
// V-cut router slots: the bit's width along its centre line (what it removes),
// an outline of the centre line on top; removed automatic slots faint and
// dashed, so a click brings them back. A slot being drawn (Shift+drag) too.
function drawPanelRoutes(k, minW) {
  const R = panelP.routes, bit = R.params.bit, col = panelLayerConfig().mill.color;
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const path = pts => { ctx.beginPath(); ctx.moveTo(pts[0] / k, pts[1] / k); for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i] / k, pts[i + 1] / k); };
  const slot = (pts, hot, b = bit) => {
    path(pts);
    ctx.strokeStyle = hexA(col, 0.5); ctx.lineWidth = Math.max(b / k, 2 * minW); ctx.stroke();
    ctx.strokeStyle = hot ? '#fff' : col; ctx.lineWidth = (hot ? 2 : 1) * minW; ctx.stroke();
  };
  for (const q of R.slots) {
    const hot = routeHover === q.id || (routeDrag && routeDrag.id === q.id && routeDrag.moved);
    if (!q.off) {
      slot(q.pts, hot, Number(q.bit) || bit);
      // the ends of an open slot are handles: drag one to extend or trim it
      const n = q.pts.length, closed = n >= 6 && Math.hypot(q.pts[0] - q.pts[n - 2], q.pts[1] - q.pts[n - 1]) < 1e-6;
      if (hot && !closed) {
        ctx.fillStyle = '#fff'; ctx.strokeStyle = '#05070a'; ctx.lineWidth = minW;
        for (const [x, y] of [[q.pts[0], q.pts[1]], [q.pts[n - 2], q.pts[n - 1]]]) {
          ctx.beginPath(); ctx.rect(x / k - 3 * minW, y / k - 3 * minW, 6 * minW, 6 * minW); ctx.fill(); ctx.stroke();
        }
      }
      continue;
    }
    path(q.pts);
    ctx.strokeStyle = hot ? '#fff' : hexA(col, 0.6); ctx.lineWidth = (hot ? 2 : 1) * minW; ctx.setLineDash([2 * minW, 3 * minW]); ctx.stroke(); ctx.setLineDash([]);
  }
  if (routeDraw && routeDraw.moved) slot([routeDraw.x0, routeDraw.y0, routeDraw.x1, routeDraw.y1], true);
}
// The stretches of board edge no slot reaches: red, so the unmilled section is
// visible on the panel and not only in the findings.
function drawPanelGaps(k, minW) {
  const gaps = panelP.routes && panelP.routes.gaps || [];
  if (!gaps.length) return;
  ctx.strokeStyle = '#ff5f56'; ctx.lineWidth = 3 * minW; ctx.lineCap = 'round'; ctx.setLineDash([2 * minW, 2 * minW]);
  for (const g of gaps) {
    const p = g.pts;
    if (!p || p.length < 4) continue;
    ctx.beginPath(); ctx.moveTo(p[0] / k, p[1] / k);
    for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i] / k, p[i + 1] / k);
    ctx.stroke();
  }
  ctx.setLineDash([]);
}
// ---- editing router slots on the canvas: click removes / restores an automatic
// slot; Shift+drag draws a slot of your own, drag moves it; right-click removes either ----
let routeDrag = null, routeHover = null, routeDraw = null;
function panelRouteAt(wx, wy) {
  if (!panelOn || !panelP || !panelP.routes) return null;
  const k = panelUnit(), x = wx * k, y = wy * k, tol = Math.max(panelP.routes.params.bit / 2, 5 / view.s * k);
  let best = null, bd = Infinity;
  for (const q of panelP.routes.slots) {
    const p = q.pts;
    for (let i = 2; i < p.length; i += 2) {
      const ax = p[i - 2], ay = p[i - 1], dx = p[i] - ax, dy = p[i + 1] - ay, L = dx * dx + dy * dy;
      const t = L ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L)) : 0, d = Math.hypot(x - ax - t * dx, y - ay - t * dy);
      if (d <= tol && d < bd) { bd = d; best = q; }
    }
  }
  return best;
}
// An end of the slot under the view point: { q, end: 'a'|'b' }. A closed loop
// (a routed cut-out) has no ends to drag.
function routeEndAt(wx, wy) {
  const q = panelRouteAt(wx, wy);
  if (!q || q.off) return null;
  const k = panelUnit(), x = wx * k, y = wy * k, n = q.pts.length;
  if (n < 4) return null;
  if (n >= 6 && Math.hypot(q.pts[0] - q.pts[n - 2], q.pts[1] - q.pts[n - 1]) < 1e-6) return null;
  const tol = Math.max(panelP.routes.params.bit / 2, 7 / view.s * k);
  const da = Math.hypot(x - q.pts[0], y - q.pts[1]), db = Math.hypot(x - q.pts[n - 2], y - q.pts[n - 1]);
  if (da <= tol || db <= tol) return { q, end: da <= db ? 'a' : 'b' };
  return null;
}
// a point for a hand slot: panel mm, rounded to 0.05 mm
const routeSnap = v => Math.round(v * panelUnit() * 20) / 20;
function routeDragMove(wx, wy) {
  const q = panelP.routes.slots.find(r => r.id === routeDrag.id);
  if (!q || q.off) return;
  const x = routeSnap(wx), y = routeSnap(wy), n = q.pts.length;
  if (routeDrag.end) {
    // drag one end: a hand slot's own x0…y1, or a hand edit of an automatic slot's first/last point
    const a = routeDrag.end === 'a' ? [x, y] : [q.pts[0], q.pts[1]];
    const b = routeDrag.end === 'b' ? [x, y] : [q.pts[n - 2], q.pts[n - 1]];
    panelSettings = q.auto ? Panel.editRoute(panelSettings, q.id, { a, b })
      : Panel.editRoute(panelSettings, q.id, { x0: a[0], y0: a[1], x1: b[0], y1: b[1] });
  } else if (!q.auto) {
    const dx = x - routeDrag.at[0], dy = y - routeDrag.at[1], o = routeDrag.orig;
    panelSettings = Panel.editRoute(panelSettings, q.id, { x0: o[0] + dx, y0: o[1] + dy, x1: o[2] + dx, y1: o[3] + dy });
  } else return;
  relayoutPanel(false);
}
function routeDragEnd() {
  const d = routeDrag; routeDrag = null;
  if (!d.moved && d.auto) { panelSettings = Panel.editRoute(panelSettings, d.id, 'toggle'); relayoutPanel(false); }
  else requestDraw();
}
function routeDrawMove(wx, wy) {
  let x = routeSnap(wx), y = routeSnap(wy);
  // nearly level or plumb: exactly so
  const dx = x - routeDraw.x0, dy = y - routeDraw.y0;
  if (Math.abs(dy) < Math.abs(dx) * 0.1) y = routeDraw.y0; else if (Math.abs(dx) < Math.abs(dy) * 0.1) x = routeDraw.x0;
  routeDraw.x1 = x; routeDraw.y1 = y;
  requestDraw();
}
function routeDrawEnd() {
  const d = routeDraw; routeDraw = null;
  if (d.moved && Math.hypot(d.x1 - d.x0, d.y1 - d.y0) >= 0.2) { panelSettings = Panel.addRoute(panelSettings, d); relayoutPanel(false); }
  else requestDraw();
}
// ---- editing tabs on the canvas: click removes / restores, drag moves along the edge ----
let tabDrag = null, tabHover = null;
function panelTabAt(wx, wy) {
  if (!panelOn || !panelP || !panelP.mill) return null;
  const k = panelUnit(), x = wx * k, y = wy * k, pad = 4 / view.s * k;
  return panelP.mill.tabs.find(t => { const r = t.rect || t.hitRect; return r && x >= r[0] - pad && x <= r[2] + pad && y >= r[1] - pad && y <= r[3] + pad; }) || null;
}
function tabDragMove(wx, wy) {
  const t = panelP.mill.tabs.find(q => q.id === tabDrag.id);
  if (!t) return;
  const along = (t.axis === 'y' ? wy : wx) * panelUnit();
  const v = Math.min(t.hi, Math.max(t.lo, Math.round(along * 20) / 20));
  const shift = Math.round((v - t.nominal) * 1000) / 1000;
  if (!t.moved || Math.abs(shift - t.shift) > 1e-9) { panelSettings = Panel.editTab(panelSettings, t.id, { shift }); relayoutPanel(false); }
}
function tabDragEnd() {
  const d = tabDrag; tabDrag = null;
  if (!d.moved) { panelSettings = Panel.editTab(panelSettings, d.id, 'toggle'); relayoutPanel(false); }
  else requestDraw();
}
// The source's name for {source} in rail texts and the exported file names.
// The job file's project, else the label of the set unless it is generic, else the
// files' common prefix (video-F_Cu.gbr, video-B_Cu.gbr … -> video).
function panelSourceName() {
  const V = variants.primary, M = V.model;
  if (M && M.project) return String(M.project).trim();
  const label = (V.files.layout || '').replace(/\s*\(\d+ files?\)$/, '').replace(/\.[^./\\]+$/, '').replace(/[\/\\]+$/, '').split(/[\/\\]/).pop();
  const names = (V.source && V.source.entries || []).map(e => String(e.name).replace(/\\/g, '/').split('/').pop());
  if (!/^Gerber set$/i.test(label) || names.length < 2) return label;
  let p = names[0];
  for (const n of names) while (p && !n.startsWith(p)) p = p.slice(0, -1);
  p = p.replace(/[-_. ]+$/, '');
  return p.length >= 2 ? p : label;
}
// Fiducials (copper, mask opening, clear area), tooling holes, rail texts, and
// the board's own fiducials ringed in every copy.
function drawPanelMarks(k, minW) {
  const K = panelP.marks, M = K.params, bottomView = view.side === 'bottom';
  const disc = (x, y, r) => { ctx.beginPath(); ctx.arc(x / k, y / k, r / k, 0, 2 * Math.PI); };
  // the board's fiducials: cyan rings, the template one solid
  const bd = panelBoardData(), pick = bd.fids[panelSettings.fid.pick] || bd.fids[0];
  if (bd.fids.length) for (const b of panelP.boards) for (const f of bd.fids) {
    const [x, y] = Panel.apply(b.m, f.x, f.y);
    ctx.strokeStyle = f === pick && panelSettings.fid.source === 'board' ? '#3fd0ff' : 'rgba(63, 208, 255, 0.55)';
    ctx.lineWidth = 1.5 * minW; ctx.setLineDash(f === pick ? [] : [3 * minW, 3 * minW]);
    disc(x, y, Math.max(f.d, 6 * minW * k)); ctx.stroke();
  }
  ctx.setLineDash([]);
  const seen = new Set();
  for (const f of K.fids) {
    const onView = (f.side === 'bottom') === bottomView, both = seen.has(f.id + ':' + f.x + ':' + f.y);
    seen.add(f.id + ':' + f.x + ':' + f.y);
    if (both && !onView) continue;
    const hot = markHover === f.id || (markDrag && markDrag.id === f.id && markDrag.moved);
    ctx.fillStyle = 'rgba(120, 200, 255, 0.07)'; disc(f.x, f.y, M.fid.clear / 2); ctx.fill();
    ctx.strokeStyle = 'rgba(120, 200, 255, 0.45)'; ctx.lineWidth = minW; ctx.setLineDash([2 * minW, 3 * minW]); ctx.stroke(); ctx.setLineDash([]);
    ctx.strokeStyle = '#2e8b57'; ctx.lineWidth = (hot ? 2.5 : 1.2) * minW; disc(f.x, f.y, M.fid.mask / 2); ctx.stroke();
    disc(f.x, f.y, M.fid.d / 2);
    if (onView) { ctx.fillStyle = '#e8b04a'; ctx.fill(); } else { ctx.strokeStyle = '#e8b04a'; ctx.lineWidth = 1.2 * minW; ctx.stroke(); }
    if (hot) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5 * minW; disc(f.x, f.y, M.fid.clear / 2); ctx.stroke(); }
  }
  for (const t of K.tools) {
    const hot = markHover === t.id || (markDrag && markDrag.id === t.id && markDrag.moved);
    disc(t.x, t.y, M.tool.d / 2); ctx.fillStyle = '#05070a'; ctx.fill();
    ctx.strokeStyle = hot ? '#fff' : M.tool.plated ? '#e8b04a' : '#9aa4ae'; ctx.lineWidth = (hot ? 2.5 : 1.5) * minW; ctx.stroke();
  }
  // the source board's drill hits: a fine ring, so they read as holes on the 2D view
  const srcM = variants.primary.model;
  if (srcM && srcM.layers && (!srcM.layers.DRILL || srcM.layers.DRILL.vis !== false) && bd.drills.length) {
    ctx.beginPath();
    for (const b of panelP.boards) for (const d of bd.drills) {
      const [x, y] = Panel.apply(b.m, d.x, d.y), r = Math.max(d.d / 2, 1.8 * minW * k) / k;
      ctx.moveTo(x / k + r, y / k);
      ctx.arc(x / k, y / k, r, 0, 2 * Math.PI);
    }
    ctx.strokeStyle = 'rgba(145, 216, 232, 0.55)';
    ctx.lineWidth = 1.1 * minW;
    ctx.stroke();
  }
  // the panel's own drill holes: dark bore, a bright ring and a cross, at least
  // a few pixels on screen so a 2 mm hole is visible at fit zoom
  for (const h of panelP.holes || []) {
    const r = h.d / 2;
    disc(h.x, h.y, r); ctx.fillStyle = '#05070a'; ctx.fill();
    ctx.strokeStyle = h.plated ? '#ffd166' : '#59e0ff';
    ctx.lineWidth = 1.6 * minW;
    disc(h.x, h.y, Math.max(r, 3 * minW * k)); ctx.stroke();
    const c = Math.max(2.5 * minW * k, r * 0.5);
    ctx.beginPath();
    ctx.moveTo((h.x - c) / k, h.y / k); ctx.lineTo((h.x + c) / k, h.y / k);
    ctx.moveTo(h.x / k, (h.y - c) / k); ctx.lineTo(h.x / k, (h.y + c) / k);
    ctx.stroke();
  }
  // rail texts: the strokes the silkscreen gets (bottom ones mirrored, as on the bottom layer)
  const src = panelSourceName();
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (const t of K.texts) {
    if (t.missing) continue;
    const st = Panel.textStrokes(t, panelP, src);
    ctx.strokeStyle = (t.side === 'bottom') === bottomView ? '#f0f0f0' : 'rgba(240, 240, 240, 0.35)';
    ctx.lineWidth = Math.max(st.w / k, minW);
    ctx.beginPath();
    for (const l of st.lines) { ctx.moveTo(l[0] / k, l[1] / k); for (let i = 2; i < l.length; i += 2) ctx.lineTo(l[i] / k, l[i + 1] / k); }
    ctx.stroke();
  }
}
// ---- dragging fiducials and tooling holes; right-click removes one ----
let markDrag = null, markHover = null;
function panelMarkAt(wx, wy) {
  if (!panelOn || !panelP) return null;
  const k = panelUnit(), x = wx * k, y = wy * k, M = panelP.marks.params;
  let best = null, bd = Infinity;
  for (const m of [...panelP.marks.fids, ...panelP.marks.tools]) {
    const r = Math.max((m.id[0] === 't' ? M.tool.d : M.fid.mask) / 2, 6 / view.s * k), d = Math.hypot(m.x - x, m.y - y);
    if (d <= r && d < bd) { bd = d; best = m; }
  }
  return best;
}
function markDragMove(wx, wy) {
  const k = panelUnit();
  // keep the mark inside the panel; round to 0.05 mm
  const q = v => Math.round(v * 20) / 20;
  const x = q(Math.min(panelP.w, Math.max(0, wx * k))), y = q(Math.min(panelP.h, Math.max(0, wy * k)));
  panelSettings = Panel.moveMark(panelSettings, markDrag.id, { x, y });
  relayoutPanel(false);
}
cv.addEventListener('contextmenu', e => {
  if (!panelOn || !D) return;
  const m = panelMarkAt(...s2w(e.offsetX, e.offsetY));
  if (!m) {
    const q = panelRouteAt(...s2w(e.offsetX, e.offsetY));
    if (!q || q.off) return;
    e.preventDefault();
    panelSettings = Panel.editRoute(panelSettings, q.id, 'off');
    routeHover = null; cv.style.cursor = ''; relayoutPanel(false);
    return;
  }
  panelSettings = Panel.editMark(panelSettings, m.id, 'off');
  markHover = null; cv.style.cursor = ''; relayoutPanel(false);
});
// ---- editing V-scores on the canvas: click removes / restores, drag moves (snapping) ----
let scoreDrag = null, scoreHover = null, panelSpot = null;
// The score within a few pixels of a view point (design units), or null.
function panelScoreAt(wx, wy) {
  if (!panelOn || !panelP || panelSettings.method !== 'vcut') return null;
  const k = panelUnit(), tol = 6 / view.s;
  let best = null, bd = Infinity;
  for (const v of panelP.vscores) {
    const along = (v.axis === 'x' ? wy : wx) * k, across = (v.axis === 'x' ? wx : wy) * k;
    if (along < v.from - 1 || along > v.to + 1) continue;
    const d = Math.abs(across - v.at) / k;
    if (d <= tol && d < bd) { bd = d; best = v; }
  }
  return best;
}
function scoreDragMove(wx, wy) {
  const v = panelP.vscores.find(q => q.anchor === scoreDrag.anchor);
  if (!v) return;
  const at = (v.axis === 'x' ? wx : wy) * panelUnit();
  const tg = Panel.scoreTargets(panelP, v.axis);
  // the panel edge-to-board lines count too, so a rail score can sit on them
  const snap = tg.reduce((a, t) => (Math.abs(t - at) < Math.abs(a - at) ? t : a), tg[0]);
  const shift = Math.round((snap - v.auto) * 1e6) / 1e6;
  if (shift !== v.shift) { panelSettings = Panel.editScore(panelSettings, v.anchor, { shift }); relayoutPanel(false); }
}
function scoreDragEnd() {
  const d = scoreDrag; scoreDrag = null;
  if (!d.moved) { panelSettings = Panel.editScore(panelSettings, d.anchor, 'toggle'); relayoutPanel(false); }
  else requestDraw();
}
async function setPanel(on) {
  on = !!on && !!variants.primary.model;
  if (on === panelOn) return;
  if (on) {
    if (state.measure) toggleMeasure(false);
    if (activeVariant !== 'primary') setActiveVariant('primary');
    panelSettings = loadPanelSettings();
    state.selInst = 0;
  }
  panelOn = on;
  document.body.classList.toggle('modePanel', on);
  $('btnPanel').classList.toggle('on', on);
  $('btnPanel').setAttribute('aria-pressed', String(on));
  // measuring across copies comes later; the 3D view shows the panel
  for (const id of ['btnMeasure']) {
    const el = $(id);
    if (on) { el.dataset.offPanel = el.disabled ? '' : '1'; el.disabled = true; }
    else { if (el.dataset.offPanel) el.disabled = false; delete el.dataset.offPanel; }
  }
  $('tabPanel').hidden = !on;
  $('right').classList.toggle('hasPanel', on);
  clearSel();
  if (on) {
    if (curTab !== 'panel') tabBeforePanel = curTab;
    selectTab('panel');
    relayoutPanel(true);
  } else {
    if (curTab === 'panel') selectTab(tabBeforePanel);
    $('dlgPanel').hidden = true;
    panelP = panelInsts = null; panelFlatCache = null;
    { const M = variants.primary.model; if (M && M._glPanel) { glFreeGeo(M._glPanel); M._glPanel = null; } }
    scoreDrag = scoreHover = panelSpot = markDrag = markHover = routeDrag = routeHover = routeDraw = null; cv.style.cursor = ''; cv.title = '';
    fit();
  }
  renderPanelLayers();
  if (mode3d && view3d) view3d.designChanged();
}
$('btnPanel').onclick = () => setPanel(!panelOn);

// ---- Panel tab (quick controls) and the settings window ----
const fmtMM = n => (Math.round(n * 100) / 100).toString();
const escHtml = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
$('pnProfile').innerHTML = PanelProfiles.PROFILES.map(p => `<option value="${p.id}">${escHtml(p.name)}</option>`).join('');
$('pnFrame').innerHTML = Object.entries(Panel.FRAMES).map(([k, v]) => `<option value="${k}">${escHtml(v)}</option>`).join('');
$('pnProfile').onchange = e => setPanelSetting({ profile: e.target.value });
$('pnFrame').onchange = e => setPanelSetting({ frame: e.target.value });
$('pnRot').onchange = e => setPanelSetting({ rot: +e.target.value });
$('pnVcut').onclick = () => setPanelSetting({ method: 'vcut' });
$('pnMill').onclick = () => setPanelSetting({ method: 'milling' });
for (const [id, key] of [['pnCols', 'cols'], ['pnRows', 'rows']]) $(id).oninput = e => { if (e.target.value !== '' && +e.target.value >= 1) setPanelSetting({ [key]: +e.target.value }); };
function panelFill() {
  const f = Panel.fill(panelBoardMM(), panelSettings);
  if (f) { setPanelSetting({ rows: f.rows, cols: f.cols, rot: f.rot }); fit(); }
}
$('pnFill').onclick = panelFill;
$('pnAdvanced').onclick = () => { const d = $('dlgPanel'); d.hidden = !d.hidden; if (!d.hidden) renderPanelDialog(); };
$('dpClose').onclick = () => { $('dlgPanel').hidden = true; };
for (const b of document.querySelectorAll('#dlgPanel .dtabs button')) b.onclick = () => { panelTabShown = b.dataset.ptab; renderPanelDialog(); };
{ // drag the settings window by its title
  const dlg = $('dlgPanel');
  $('dpTitle').addEventListener('mousedown', e => {
    if (e.target.id === 'dpClose') return;
    const r = dlg.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
    const mv = ev => { dlg.style.left = Math.max(0, Math.min(window.innerWidth - 60, ev.clientX - dx)) + 'px'; dlg.style.top = Math.max(0, Math.min(window.innerHeight - 30, ev.clientY - dy)) + 'px'; };
    const up = () => { window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up); };
    window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up);
    e.preventDefault();
  });
}
function findingsHtml(list) {
  if (!list.length) return '<li class="ok">No problems found for this profile.</li>';
  return list.map((f, i) => `<li class="${f.level}${f.bb ? ' spot' : ''}"${f.bb ? ` data-f="${i}" title="Show where on the panel"` : ''}>${escHtml(f.text)}</li>`).join('');
}
// A click on a finding with a place zooms the panel to it and outlines the spot.
function panelShowFinding(e) {
  const li = e.target.closest('li[data-f]');
  if (!li || !panelP) return;
  const f = panelP.findings[+li.dataset.f];
  if (!f || !f.bb) return;
  const k = panelUnit(), pad = 3;
  panelSpot = f.bb.slice();
  fit([f.bb[0] - pad, f.bb[1] - pad, f.bb[2] + pad, f.bb[3] + pad].map(n => n / k));
}
function panelShowSection(id) {
  if (!panelP || !panelP.routes) return;
  const sec = panelP.routes.sections.find(x => x.id === id);
  if (!sec) return;
  const k = panelUnit(), pad = 3;
  panelSpot = sec.bb.slice();
  fit([sec.bb[0] - pad, sec.bb[1] - pad, sec.bb[2] + pad, sec.bb[3] + pad].map(n => n / k));
}
$('pnFindings').addEventListener('click', panelShowFinding);
$('dpBody').addEventListener('click', panelShowFinding);
// ---- export ----
// route A: Gerber in, Gerber out; route B: ODB++ in, ODB++ out (both lossless, from the source files);
// route C: any other pair, through PanelConvert's model of true geometry (PADS, Gerber -> ODB++, ODB++ -> Gerber)
let panelExportReport = null, panelExportMsg = '', panelExporting = false;
const SRC_NAME = { gerber: 'Gerber', odb: 'ODB++', pads: 'PADS' };
function panelExportState() {
  const src = variants.primary.source;
  if (!src || !SRC_NAME[src.kind]) return { ok: false, why: 'Export needs a board opened from Gerber files, an ODB++ job or a PADS layout.' };
  const out = (panelSettings && panelSettings.out) || (src.kind === 'odb' ? 'odb' : 'gerber');
  const route = src.kind === out ? (out === 'gerber' ? 'A' : 'B') : 'C';
  if (src.kind === 'odb' && variants.primary.model && variants.primary.model.copies) return { ok: false, kind: src.kind, out, route, why: 'This ODB++ job is already a panel (step ' + variants.primary.model.step + ' repeats other steps); it cannot be panelized again.' };
  return { ok: true, kind: src.kind, out, route };
}
// The open board in the output format (route C): Gerber entries or an ODB++ job, and the conversion's report.
function panelConvertSource(out, name) {
  const src = variants.primary.source, M = variants.primary.model;
  const B = src.kind === 'gerber' ? PanelConvert.fromGerber(src.entries, { name })
    : src.kind === 'odb' ? PanelConvert.fromOdb(src.files, { name, step: M.step })
    : PanelConvert.fromPads(M, { name, k: unitMM(M.units), odb: src.odb && M.odb ? PanelConvert.fromOdb(src.odb.files, { name, step: M.odb.step }) : null });
  const notes = B.notes.map(n => 'Converted from ' + SRC_NAME[src.kind] + ': ' + n);
  if (out === 'gerber') return { entries: PanelConvert.toGerber(B, { name }), notes, skipped: B.skipped }; // the Gerber panel writer leaves off-board objects out itself
  // an ODB++ panel repeats the board step whole: leave off-board objects out of it, as the Gerber writer does
  const dropped = PanelConvert.dropOffBoard(B, panelP.srcBB);
  return { job: PanelConvert.toOdb(B, { name }), notes, skipped: B.skipped, dropped };
}
// Parts for the assembly XY, in board mm: those with a placement (PADS, ODB++, Gerber X3 component layers).
function panelParts() {
  const M = variants.primary.model;
  if (!M || !M.parts) return [];
  const k = unitMM(M.units);
  return Object.values(M.parts).filter(p => Number.isFinite(p.rot) && Number.isFinite(p.x) && Number.isFinite(p.y)).map(p => {
    const v = Object.entries(p.attrs || {}).find(([n]) => /^value$/i.test(n));
    return { ref: p.label || p.ref, value: (v && v[1]) || p.ptype || '', pkg: p.decal || '', x: p.x * k, y: p.y * k, rot: p.rot, side: p.mir ? 'bottom' : 'top' };
  });
}
async function panelExport() {
  const st = panelExportState();
  if (!panelP || panelExporting || !st.ok) return;
  panelExporting = true;
  $('pnExport').disabled = true;
  $('pnExportNote').textContent = 'Writing the panel files…';
  await new Promise(r => setTimeout(r, 30)); // let the note paint before the work
  try {
    const name = panelSourceName() || 'board';
    const t0 = performance.now();
    const src = variants.primary.source, odb = st.out === 'odb', guid = crypto.randomUUID ? crypto.randomUUID() : undefined;
    let x;
    const parts = panelParts();
    if (st.route === 'A') x = PanelExport.exportGerber(src.entries, panelP, { name, source: name, guid, parts });
    else if (st.route === 'B') x = PanelExport.exportOdb(src.files, panelP, { name, source: name, step: variants.primary.model.step, parts });
    else {
      const c = panelConvertSource(st.out, name), from = 'Converted from ' + SRC_NAME[src.kind] + ' by CAMView (true lines, arcs and pad shapes; what is approximated is in the notes).';
      x = odb ? PanelExport.exportOdb(c.job.files, panelP, { name, source: name, step: c.job.step, notes: c.notes, skipped: c.skipped, preface: from, dropped: c.dropped, parts })
        : PanelExport.exportGerber(c.entries, panelP, { name, source: name, guid, notes: c.notes, skipped: c.skipped, preface: from, parts });
    }
    const u8 = odb ? await PanelExport.tgz(x.files) : PanelExport.zip(x.files), zipName = x.base + (odb ? '-panel.tgz' : '-panel.zip');
    const url = URL.createObjectURL(new Blob([u8], { type: odb ? 'application/gzip' : 'application/zip' }));
    const link = document.createElement('a');
    link.href = url; link.download = zipName;
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    panelExportReport = Object.assign({ zipName, copies: panelP.boards.length }, x.report);
    const errs = panelP.findings.filter(f => f.level === 'error').length;
    const mb = u8.length / 1048576;
    panelExportMsg = `Saved ${zipName}: ${x.files.length} files, ${mb >= 1 ? mb.toFixed(1) + ' MB' : Math.ceil(u8.length / 1024) + ' kB'} (${Math.round(performance.now() - t0)} ms).` +
      (x.report.skipped.length ? ` Left out: ${x.report.skipped.length} file${x.report.skipped.length === 1 ? '' : 's'} (see the Output tab).` : '') +
      (errs ? ` The panel has ${errs} open error${errs === 1 ? '' : 's'}; the README lists ${errs === 1 ? 'it' : 'them'}.` : '');
  } catch (e) {
    console.error(e);
    panelExportMsg = 'Export failed: ' + ((e && e.message) || e);
  } finally {
    panelExporting = false;
    syncPanelUI();
  }
}
$('pnExport').onclick = () => trackWork(panelExport());
$('pnOut').onchange = e => { panelExportMsg = ''; setPanelSetting({ out: e.target.value }); };
function syncPanelUI() {
  if (!panelP) return;
  renderPanelLayers();
  const s = panelSettings, P = panelP, prof = PanelProfiles.byId(s.profile);
  const setIf = (id, v) => { const el = $(id); if (document.activeElement !== el) el.value = v; };
  setIf('pnProfile', s.profile); setIf('pnFrame', s.frame); setIf('pnRot', String(s.rot));
  setIf('pnCols', s.cols); setIf('pnRows', s.rows);
  $('pnVcut').classList.toggle('on', s.method === 'vcut'); $('pnVcut').setAttribute('aria-pressed', String(s.method === 'vcut'));
  $('pnMill').classList.toggle('on', s.method === 'milling'); $('pnMill').setAttribute('aria-pressed', String(s.method === 'milling'));
  $('pnSummary').innerHTML = `<b>${fmtMM(P.w)} × ${fmtMM(P.h)} mm</b> · ${P.boards.length} board${P.boards.length === 1 ? '' : 's'} (${s.cols} × ${s.rows})<br>` +
    `Board ${fmtMM(P.board.w)} × ${fmtMM(P.board.h)} mm · gaps ${fmtMM(P.gaps.gapX)} / ${fmtMM(P.gaps.gapY)} mm · ${escHtml(prof.name)} limits ${P.rules.panelMin.join(' × ')} to ${P.rules.panelMax.join(' × ')} mm`;
  if (s.method === 'vcut') {
    const n = P.vscores.filter(v => !v.off).length, off = P.vscores.length - n, moved = P.vscores.filter(v => !v.off && v.shift).length;
    $('pnSummary').innerHTML += `<br>${n} V-score${n === 1 ? '' : 's'}${off ? `, ${off} removed` : ''}${moved ? `, ${moved} moved` : ''} · groove ${fmtMM(P.vcut.angle)}°, web ${fmtMM(P.vcut.web)} mm of ${fmtMM(P.vcut.thickness)} mm` +
      (n || off ? '<br><span class="hint">Click a score to remove or restore it; drag it to move it.</span>' : '');
    if (P.routes) {
      const rs = P.routes.slots, ron = rs.filter(q => !q.off).length, roff = rs.length - ron;
      if (rs.length) { const ub = P.routes.usedBits || [P.routes.params.bit]; $('pnSummary').innerHTML += `<br>${ron} router slot${ron === 1 ? '' : 's'}${roff ? `, ${roff} removed` : ''} · bit${ub.length === 1 ? '' : 's'} ${ub.map(fmtMM).join(' / ')} mm`; }
      const gaps = P.routes.gaps || [];
      if (gaps.length) {
        const total = gaps.reduce((a, g) => a + g.len, 0);
        const nSmall = (P.routes.skipped && P.routes.skipped.small) || 0;
        $('pnSummary').innerHTML += `<br><b class="bad">⚠ ${gaps.length} unmilled stretch${gaps.length === 1 ? '' : 'es'}, ${fmtMM(total)} mm: the board stays joined to the panel there.</b>` +
          (nSmall ? ` <b class="bad">${nSmall} cut-out${nSmall === 1 ? '' : 's'} too narrow for the bit.</b>` : '') +
          `<br><span class="hint">Click a warning below to see it; extend or add a slot by hand, or use a smaller bit.</span>`;
      } else if (P.routes.skipped && P.routes.skipped.small) {
        $('pnSummary').innerHTML += `<br><b class="bad">⚠ ${P.routes.skipped.small} cut-out${P.routes.skipped.small === 1 ? '' : 's'} in the board outline ${P.routes.skipped.small === 1 ? 'is' : 'are'} too narrow for the Ø${fmtMM(P.routes.params.bit)} mm bit and cannot be routed.</b>`;
      }
    }
  } else if (P.mill) {
    const T = P.mill.tabs, on = T.filter(t => !t.off && !t.missing).length, off = T.filter(t => t.off).length, moved = T.filter(t => !t.off && t.moved).length, MP = P.mill.params;
    $('pnSummary').innerHTML += `<br>${on} tab${on === 1 ? '' : 's'} of ${fmtMM(MP.w)} mm${off ? `, ${off} removed` : ''}${moved ? `, ${moved} moved` : ''} · ${P.mill.bites.length} mouse-bite holes Ø${fmtMM(MP.d)} mm · slots ${fmtMM(MP.cutter)} mm` +
      (T.length ? '<br><span class="hint">Click a tab to remove or restore it; drag it along its edge.</span>' : '');
  }
  {
    const K = P.marks, nf = new Set(K.fids.map(f => f.id)).size, bf = panelBoardData().fids;
    const sides = (K.params.fid.sides === 'both' ? 'top and bottom' : K.params.fid.sides) + (panelSettings.fid.sides === 'auto' ? ', as on the board' : '');
    $('pnSummary').innerHTML += `<br>${K.params.fid.sides === 'none' ? 'No panel fiducials' : `${nf} fiducial${nf === 1 ? '' : 's'} (${escHtml(sides)}, ${fmtMM(K.params.fid.d)} mm)`} · ${K.tools.length} tooling hole${K.tools.length === 1 ? '' : 's'}` +
      ` · board fiducials: ${bf.length ? bf.length + ' found' : 'none found'}` + (P.holes && P.holes.length ? ` · ${P.holes.length} round hole${P.holes.length === 1 ? '' : 's'} drilled (${P.circleTools.map(t => 'Ø' + fmtMM(t.d)).join(', ')}${P.circleTools.every(t => !t.plated) ? ', non-plated' : ''})` : '') +
      (K.fids.length || K.tools.length ? '<br><span class="hint">Drag a fiducial or tooling hole to move it; right-click removes it.</span>' : '');
  }
  $('pnFindings').innerHTML = findingsHtml(P.findings);
  {
    const st = panelExportState();
    $('pnExport').disabled = !st.ok || panelExporting;
    const off = panelBoardData().offBoard;
    $('pnExport').textContent = st.out === 'odb' ? 'Download ODB++ panel (.tgz)' : 'Download Gerber panel (.zip)';
    setIf('pnOut', st.out || 'gerber');
    $('pnOut').disabled = !st.kind;
    const conv = st.route === 'C' ? ` Converted from ${SRC_NAME[st.kind]}: lines, arcs and pad shapes are kept; anything approximated is listed in the README.` : '';
    if (!panelExporting) $('pnExportNote').textContent = st.ok ? (panelExportMsg || conv.trim() && (st.out === 'odb'
      ? `An ODB++ job of the board (step PCB) with a panel step that repeats it, plus ${s.method === 'milling' ? 'the routed contour as its profile, mouse bites' : 'a V-score layer' + (P.routes && P.routes.slots.some(q => !q.off) ? ', a router-slot layer' : '')}, fiducials, tooling holes and texts.` + conv
      : `Gerber and Excellon, one copy per board, with ${s.method === 'milling' ? 'the routed contour on the outline, mouse bites' : 'the V-score file' + (P.routes && P.routes.slots.some(q => !q.off) ? ', the router slots in their own file' : '')}, fiducials, tooling holes and texts.` + conv) || (st.out === 'odb'
      ? `The ODB++ job with a panel step that repeats the board step, plus ${s.method === 'milling' ? 'the routed contour as its profile, mouse bites' : 'a V-score layer' + (P.routes && P.routes.slots.some(q => !q.off) ? ', a router-slot layer' : '')}, fiducials, tooling holes and texts. The Output tab in Advanced settings lists what goes in.`
      : `Gerber and Excellon, one copy per board, with ${s.method === 'milling' ? 'the routed contour on the outline, mouse bites' : 'the V-score file' + (P.routes && P.routes.slots.some(q => !q.off) ? ', the router slots in their own file' : '')}, fiducials, tooling holes and texts. The Output tab in Advanced settings lists what goes in.` +
      (off ? ` ${off} object${off === 1 ? '' : 's'} outside the board outline ${off === 1 ? 'is' : 'are'} left out of the preview and the export.` : ''))) : st.why;
  }
  if (!$('dlgPanel').hidden) renderPanelDialog();
}
// One numeric setting row of the settings window: empty = the profile's value.
function numRow(id, label, value, dflt, unit, title, dfltText = 'from profile') {
  return `<label for="${id}" title="${escHtml(title || '')}">${escHtml(label)}</label>` +
    `<input type="number" id="${id}" min="0" step="0.1" value="${value ?? ''}" placeholder="${fmtMM(dflt)}" title="${escHtml(title || '')}">` +
    `<span class="dflt">${value == null ? dfltText : unit}</span>`;
}
// Extra turns per column (top), per row (left) and per copy (the grid,
// arranged as on the panel: top row first). Each adds to the panel's rotation
// and the pattern.
const PANEL_TURN_GRID_MAX = 20;
function panelTurnsHtml(s, P) {
  const opt = v => Panel.ROTATIONS.map(r => `<option value="${r}"${r === (v || 0) ? ' selected' : ''}>+${r}°</option>`).join('');
  const edits = Object.keys(s.rowRot).length + Object.keys(s.colRot).length + Object.keys(s.cellRot).length;
  let h = '<h4>Turns per row, column and copy</h4>';
  if (s.rows > PANEL_TURN_GRID_MAX || s.cols > PANEL_TURN_GRID_MAX) {
    h += `<p class="note">The turn grid is shown up to ${PANEL_TURN_GRID_MAX} × ${PANEL_TURN_GRID_MAX} copies.</p>`;
    return h;
  }
  h += '<table class="turns"><thead><tr><th></th>';
  for (let c = 0; c < s.cols; c++) h += `<th><select data-turn="col:${c}" aria-label="Column ${c + 1}: extra turn" title="Column ${c + 1}: extra turn">${opt(s.colRot[c])}</select></th>`;
  h += '</tr></thead><tbody>';
  for (let r = s.rows - 1; r >= 0; r--) {
    h += `<tr><th><select data-turn="row:${r}" aria-label="Row ${r + 1} from the bottom: extra turn" title="Row ${r + 1} from the bottom: extra turn">${opt(s.rowRot[r])}</select></th>`;
    for (let c = 0; c < s.cols; c++) {
      const i = r * s.cols + c, b = P.boards[i], own = s.cellRot[r + '_' + c] || 0;
      const tip = `Copy ${i + 1} (column ${c + 1}, row ${r + 1} from the bottom): turned ${b.rot}°${own ? `, ${own}° of it its own` : ''}. Click: +90°, Shift+click: −90°.`;
      h += `<td><button data-turn="cell:${r}_${c}" data-i="${i}" class="${own ? 'own' : ''}${i === state.selInst ? ' sel' : ''}" title="${escHtml(tip)}" aria-label="${escHtml(tip)}"><span class="arw" style="transform: rotate(${-b.rot}deg)">▲</span> ${b.rot}°</button></td>`;
    }
    h += '</tr>';
  }
  h += '</tbody></table>';
  h += `<p class="note">The arrow shows where each copy's top points. A copy's turn is the rotation + pattern + its column + its row + its own; outlined copies have their own turn.${P.uniform ? '' : ' Copies turned a quarter against the others make their column wider or their row taller and sit centred in it.'}</p>`;
  if (edits || s.pattern !== 'none') h += '<p><button id="dpTurnReset">Clear the pattern and every extra turn</button></p>';
  return h;
}
// The panel's fiducials ('f') or tooling holes ('t') with their positions,
// editable: one row per spot (top and bottom fiducials share it), the removed
// automatic ones at the end to restore.
function panelMarkTableHtml(s, P, kind) {
  const K = P.marks, seen = new Set(), rows = [], fid = kind === 'f';
  for (const m of fid ? K.fids : K.tools) {
    if (seen.has(m.id)) { rows.find(r => r.id === m.id).sides.push(m.side); continue; }
    seen.add(m.id); rows.push({ id: m.id, x: m.x, y: m.y, sides: fid ? [m.side] : [], auto: m.auto, moved: !!m.moved });
  }
  const off = Object.keys(s.medit).filter(k => k[0] === kind && s.medit[k] === 'off').sort();
  if (!rows.length && !off.length) return '';
  const name = id => (id[0] === 'x' ? 'Added ' : fid ? 'Auto ' : 'Hole ') + (+id.slice(1) + 1);
  const xy = (id, a, v) => `<input type="number" step="0.01" id="dpM${a}_${id}" data-mxy="${id}" value="${+v.toFixed(3)}" style="width:6.5em" aria-label="${name(id)}: ${a} (mm)">`;
  let h = `<h4>${fid ? 'Panel fiducials' : 'Tooling holes'}</h4><table class="fidxy"><thead><tr><th>${fid ? 'Fiducial' : 'Hole'}</th><th>X (mm)</th><th>Y (mm)</th>${fid ? '<th>Side</th>' : ''}<th></th></tr></thead><tbody>`;
  for (const r of rows) {
    const state = r.auto && r.moved ? ' <span class="dflt">moved</span>' : '';
    const acts = (r.moved ? `<button data-mid="${r.id}" data-mact="reset" title="Back to its automatic place">Reset</button> ` : '') + `<button data-mid="${r.id}" data-mact="off" title="Remove this ${fid ? 'fiducial' : 'hole'}">✕</button>`;
    h += `<tr><td>${name(r.id)}${state}</td><td>${xy(r.id, 'X', r.x)}</td><td>${xy(r.id, 'Y', r.y)}</td>${fid ? `<td>${escHtml(r.sides.join(', '))}</td>` : ''}<td style="white-space:nowrap">${acts}</td></tr>`;
  }
  for (const id of off) h += `<tr class="off"><td>${name(id)} <span class="dflt">removed</span></td><td></td><td></td>${fid ? '<td></td>' : ''}<td><button data-mid="${id}" data-mact="reset" title="Put it back">Restore</button></td></tr>`;
  h += `</tbody></table><p class="note">Centres in panel mm, from the panel's lower-left corner (${fmtMM(P.w)} × ${fmtMM(P.h)} mm), as in the exported files. Typing a position or dragging on the canvas sets it; the checks below still apply.</p>`;
  return h;
}
// V-cut router slots: the tool table, per-section bits, the automatic routing
// and the operator's own slots.
const ROUTER_BITS = [0.8, 1, 1.2, 1.5, 1.6, 2, 2.4, 3];
let panelAutoReport = null;
function panelRoutesHtml(s, P) {
  const R = P.routes;
  if (!R) return '';
  const RP = R.params, auto = R.slots.filter(q => q.auto), off = auto.filter(q => q.off).length;
  const def = s.rout.bit ?? RP.bit, tools = s.rout.tools || [];
  const bits = [...new Set([...ROUTER_BITS, def, ...tools, ...R.sections.map(x => x.bit), ...R.usedBits].filter(v => Number.isFinite(v) && v >= 0.1))].sort((a, b) => a - b);
  let h = '<h4>Router tools</h4><div class="grid">';
  h += `<label for="dpRBit" title="The bit used for a section that has no bit of its own. The profile's routing width is the fallback.">Default bit</label>` +
    `<select id="dpRBit"><option value=""${s.rout.bit == null ? ' selected' : ''}>Profile (Ø${fmtMM(RP.profileBit)} mm)</option>` +
    bits.map(b => `<option value="${b}"${Math.abs((s.rout.bit ?? 0) - b) < 1e-9 ? ' selected' : ''}>Ø${b} mm</option>`).join('') + '</select><span class="dflt">mm</span>';
  h += `<span>Tools for auto-route</span><span class="toolChips">` +
    bits.map(b => `<label title="${b < RP.min ? 'Below ' + escHtml(PanelProfiles.byId(s.profile).name) + '\'s smallest router bit (' + fmtMM(RP.min) + ' mm)' : ''}"><input type="checkbox" data-rtool="${b}" value="${b}"${tools.includes(b) ? ' checked' : ''}>Ø${b}</label>`).join('') + '</span><span></span>';
  h += '</div>';
  h += '<p><button id="dpRAuto" title="Use the largest tool that routes each section; a section with up to 1 mm left keeps its larger bit">Auto-route (most efficient)</button> ' +
    '<button id="dpRAll" title="Use the default bit for every section">Default for all sections</button> ' +
    (off || Object.keys(s.rout.sectBits || {}).length ? '<button id="dpRReset" title="Restore the automatic slots and their automatic bits">Reset the automatic slots</button>' : '') + '</p>';
  if (panelAutoReport) {
    const rep = panelAutoReport, parts = Object.entries(rep.byBit).sort((a, b) => b[0] - a[0]).map(([b, n]) => `Ø${fmtMM(+b)} mm on ${n} section${n === 1 ? '' : 's'}`);
    h += `<p class="note">Auto-route: ${parts.join(', ')}; ${fmtMM(rep.totalGap)} mm left unmilled in total (up to 1 mm per section is accepted).</p>`;
  }
  h += `<p class="note">Each section of board edge can use its own bit. Auto-route picks the largest tool that cuts the section (a sliver of up to 1 mm is accepted), so one bit need not do everything. Change a section's bit in the table; the slot's centre line and width follow it. Slots stop where the bit would touch another copy.</p>`;
  if (R.sections.length) {
    h += '<table class="fidxy sectable"><thead><tr><th>Section</th><th>Edge</th><th>Unmilled</th><th>Bit</th><th></th></tr></thead><tbody>';
    for (const sec of R.sections) {
      const own = s.rout.sectBits && s.rout.sectBits[sec.id];
      h += `<tr data-sec="${escHtml(sec.id)}"${sec.gapLen ? ' class="hasgap"' : ''}><td>Copy ${sec.copy + 1} · section ${sec.index + 1}</td><td>${fmtMM(sec.len)} mm</td>` +
        `<td class="${sec.gapLen ? 'bad' : sec.slots ? 'ok' : 'bad'}">${sec.slots ? (sec.gapLen ? fmtMM(sec.gapLen) + ' mm' : 'cut') : 'no slot'}</td><td>` +
        `<select data-secbit="${escHtml(sec.id)}" title="Bit for this section">` +
        `<option value=""${!own ? ' selected' : ''}>default · Ø${fmtMM(RP.bit)}</option>` +
        bits.map(b => `<option value="${b}"${Math.abs((own || 0) - b) < 1e-9 ? ' selected' : ''}>Ø${b} mm</option>`).join('') +
        `</select></td><td><button data-seclocate="${escHtml(sec.id)}" title="Show this section on the canvas">Show</button></td></tr>`;
    }
    h += '</tbody></table><p class="note">Unmilled is the stretch of that section no slot reaches. The canvas marks it red; click Show to zoom there, or change the bit in the row.</p>';
  }
  const editedEnds = Object.entries(s.routEnds).filter(([id]) => R.slots.some(q => q.id === id && !q.off));
  if (editedEnds.length) {
    h += '<table class="fidxy"><thead><tr><th>Slot extended by hand</th><th>From</th><th>To</th><th></th></tr></thead><tbody>';
    editedEnds.forEach(([id, e]) => { h += `<tr><td>${escHtml(id)}</td><td>(${fmtMM(e[0])}, ${fmtMM(e[1])})</td><td>(${fmtMM(e[2])}, ${fmtMM(e[3])})</td><td><button data-rreset="${escHtml(id)}" title="Back to the automatic ends">Reset</button></td></tr>`; });
    h += '</tbody></table>';
  }
  h += `<p class="note">${auto.length ? `${auto.length} slot${auto.length === 1 ? '' : 's'} placed where a board edge leaves the score lines (notches, rounded or chamfered corners, cut-outs, sides set back from their score)${off ? `, ${off} removed by hand` : ''}.` : 'No board edge leaves the score lines, so no slot is needed.'} ` +
    `Slots are the bit's centre line, drawn at its width: what the router removes. On the canvas, drag a slot's end to extend or trim it, click an automatic slot to remove or restore it, Shift+drag draws a slot of your own, right-click removes one. Slots go to their own file (Gerber …-Mill.gbr, or an ODB++ ROUT layer).</p>`;
  if (s.routAdd.length) {
    const inp = (i, k, v) => `<input type="number" step="0.01" id="dpR${k}_${i}" data-rxy="${i}" value="${+(+v).toFixed(3)}" style="width:5.5em" aria-label="Slot ${i + 1}: ${k} (mm)">`;
    h += '<table class="fidxy"><thead><tr><th>Your slot</th><th>X1</th><th>Y1</th><th>X2</th><th>Y2</th><th>Bit</th><th></th></tr></thead><tbody>';
    s.routAdd.forEach((q, i) => { h += `<tr><td>Slot ${i + 1}</td><td>${inp(i, 'x0', q.x0)}</td><td>${inp(i, 'y0', q.y0)}</td><td>${inp(i, 'x1', q.x1)}</td><td>${inp(i, 'y1', q.y1)}</td><td>Ø${fmtMM(def)}</td><td><button data-rdel="${i}" title="Remove this slot">✕</button></td></tr>`; });
    h += `</tbody></table><p class="note">Cutter centre line, start to end, in panel mm from the panel's lower-left corner (${fmtMM(P.w)} × ${fmtMM(P.h)} mm). Hand slots use the default bit.</p>`;
  }
  h += '<p><button id="dpRAdd">Add a slot</button></p>';
  return h;
}
function panelMillHtml(s, P) {
  if (s.method !== 'vcut') {
    return '<p class="note">This is a milled panel: the routed contour is the board shape, held by tabs with mouse bites. The cutter is the gap width (' + fmtMM(Math.min(P.gaps.gapX, P.gaps.gapY)) + ' mm); tab and mouse-bite settings are on the Separation tab. A separate router-slot layer is only used on V-cut panels.</p>';
  }
  return panelRoutesHtml(s, P);
}
function setPanelTurn(kind, at, rot) {
  panelSettings = Panel.editTurn(panelSettings, kind, at, rot);
  relayoutPanel(false);
}
function renderPanelDialog() {
  if (!panelP) return;
  const s = panelSettings, P = panelP, prof = PanelProfiles.byId(s.profile), body = $('dpBody');
  for (const b of document.querySelectorAll('#dlgPanel .dtabs button')) { b.classList.toggle('on', b.dataset.ptab === panelTabShown); b.setAttribute('aria-selected', String(b.dataset.ptab === panelTabShown)); }
  // keep the field being typed in: rebuilding would drop its focus
  const focused = document.activeElement && body.contains(document.activeElement) ? document.activeElement.id : null;
  let h = '';
  if (panelTabShown === 'profile') {
    const R = PanelProfiles.resolve(s.profile);
    const show = (k, v) => Array.isArray(v) ? v.join(' × ') : typeof v === 'boolean' ? (v ? 'yes' : 'no') : k === 'vcutWeb' || k === 'biteInset' ? '⅓' : fmtMM(v);
    h += `<div class="grid"><label for="dpProfile">Fab profile</label><select id="dpProfile">${PanelProfiles.PROFILES.map(p => `<option value="${p.id}"${p.id === s.profile ? ' selected' : ''}>${escHtml(p.name)}</option>`).join('')}</select><span></span></div>`;
    h += `<p class="note">${escHtml(prof.about)} Values as published by the fab, checked ${PanelProfiles.CHECKED}; “generic” marks a rule the fab does not publish, filled from the Generic profile.</p>`;
    if (prof.notes.length) h += '<ul class="notes">' + prof.notes.map(n => `<li>${escHtml(n)}</li>`).join('') + '</ul>';
    h += '<table><thead><tr><th>Rule</th><th>Value</th><th>Source</th></tr></thead><tbody>';
    for (const [k, meta] of Object.entries(PanelProfiles.RULES)) {
      const r = R[k];
      const src = r.generic ? (prof.id === 'generic' ? 'CAMView default' : 'generic') : `<a href="${escHtml(r.url)}" target="_blank" rel="noopener noreferrer">${escHtml(new URL(r.url).hostname.replace(/^www\./, ''))}</a>`;
      h += `<tr><td>${escHtml(meta.label)}${r.note ? `<div class="note">${escHtml(r.note)}</div>` : ''}</td><td class="v${r.generic && prof.id !== 'generic' ? ' gen' : ''}">${escHtml(show(k, r.v))} ${escHtml(meta.unit)}</td><td${r.generic ? ' class="gen"' : ''}>${src}</td></tr>`;
    }
    h += '</tbody></table>';
  } else if (panelTabShown === 'layout') {
    const dGap = s.method === 'vcut' ? P.rules.vcutGap : P.rules.millGap;
    h += '<div class="grid">';
    h += `<label for="dpCols">Columns</label><input type="number" id="dpCols" min="1" max="50" step="1" value="${s.cols}"><span></span>`;
    h += `<label for="dpRows">Rows</label><input type="number" id="dpRows" min="1" max="50" step="1" value="${s.rows}"><span></span>`;
    h += `<label for="dpRot">Rotation</label><select id="dpRot">${Panel.ROTATIONS.map(r => `<option value="${r}"${r === s.rot ? ' selected' : ''}>${r}°</option>`).join('')}</select><span class="dflt">counter-clockwise</span>`;
    h += `<label for="dpPattern">Pattern</label><select id="dpPattern" title="Turn alternate copies 180° more">${Object.entries(Panel.PATTERNS).map(([k, v]) => `<option value="${k}"${k === s.pattern ? ' selected' : ''}>${escHtml(v)}</option>`).join('')}</select><span class="dflt">added to the rotation</span>`;
    h += numRow('dpGapX', 'Gap between columns', s.gapX, dGap, 'mm', 'Space between boards side by side. Empty: the profile value for the separation method');
    h += numRow('dpGapY', 'Gap between rows', s.gapY, dGap, 'mm', 'Space between boards above each other. Empty: the profile value for the separation method');
    h += '</div>';
    h += panelTurnsHtml(s, P);
    h += `<p class="note">Panel ${fmtMM(P.w)} × ${fmtMM(P.h)} mm with ${P.boards.length} boards. Board outline ${fmtMM(P.board.w)} × ${fmtMM(P.board.h)} mm.</p>`;
    h += '<p><button id="dpFill" title="As many copies as the profile\'s largest panel takes, either orientation">Fill the largest panel</button></p>';
  } else if (panelTabShown === 'frame') {
    h += '<div class="grid">';
    h += `<label for="dpFrame">Frame</label><select id="dpFrame">${Object.entries(Panel.FRAMES).map(([k, v]) => `<option value="${k}"${k === s.frame ? ' selected' : ''}>${escHtml(v)}</option>`).join('')}</select><span></span>`;
    for (const [k, nm] of [['t', 'Top rail'], ['b', 'Bottom rail'], ['l', 'Left rail'], ['r', 'Right rail']]) {
      const used = P.gaps.rail[k] > 0;
      if (used) h += numRow('dpRail' + k, nm + ' width', s.rail[k], P.rules.railWidth, 'mm', 'Empty: the profile\'s rail width');
    }
    h += '</div>';
    h += `<p class="note">${s.method === 'milling' ? `Milled panels keep a routed slot of ${fmtMM(P.gaps.railGap)} mm between the boards and the rails.` : 'With V-cut the rails butt against the boards and are scored off.'} ${escHtml(prof.name)}: rails at least ${fmtMM(P.rules.railMin)} mm, ${fmtMM(P.rules.railWidth)} mm recommended.</p>`;
  } else if (panelTabShown === 'sep') {
    h += `<div class="grid"><span>Method</span><span class="seg" role="group" aria-label="Separation method"><button id="dpVcut" class="${s.method === 'vcut' ? 'on' : ''}">V-cut</button><button id="dpMill" class="${s.method === 'milling' ? 'on' : ''}">Milling</button></span><span></span></div>`;
    if (s.method === 'vcut') {
      const V = P.vcut, edits = Object.keys(s.vedit).length;
      h += '<div class="grid">';
      h += numRow('dpVAngle', 'Groove angle', s.vcut.angle, P.rules.vcutAngle, '°', 'Angle of the V-groove. Empty: the profile value');
      h += numRow('dpVThick', 'Board thickness', s.vcut.thickness, 1.6, 'mm', 'Finished board thickness: the V-cut range and the residual web depend on it. Empty: 1.6 mm', 'default, mm');
      h += numRow('dpVWeb', 'Residual web', s.vcut.web, V.web, 'mm', `Material left between the two grooves. Empty: ${P.rules.vcutWeb ? '⅓ of the thickness' : ''}${P.rules.vcutWebMin ? `, at least ${fmtMM(P.rules.vcutWebMin)} mm` : ''}`, 'from thickness');
      h += numRow('dpVExt', 'Extension past the panel', s.vcut.ext, 0, 'mm', 'How far the score lines run past the panel edge in the V-score file. Empty: 0 (edge to edge)', 'default, mm');
      h += '</div>';
      const depth = (V.thickness - V.web) / 2, open = 2 * depth * Math.tan(V.angle / 2 * Math.PI / 180);
      h += `<p class="note">Each groove ${fmtMM(depth)} mm deep from each side, ${fmtMM(open)} mm wide at the surface.</p>`;
      h += `<p class="note">${P.vscores.length} score line${P.vscores.length === 1 ? '' : 's'} placed on the board-to-board and board-to-rail boundaries${edits ? `, ${edits} edited by hand` : ''}. On the canvas, click a score to remove or restore it and drag it to move it; it snaps to board edges and gap centres.</p>`;
      if (edits) h += '<p><button id="dpVReset">Restore the automatic scores</button></p>';
    } else if (P.mill) {
      const m = s.mill, MP = P.mill.params, edits = Object.keys(s.tedit).length;
      h += '<div class="grid">';
      h += numRow('dpMTabW', 'Tab width', m.tabW, MP.w, 'mm', `Width of each tab along the board edge. Empty: wide enough for the mouse-bite holes, at least ${fmtMM(P.rules.tabWidth)} mm`, 'from holes');
      h += `<label for="dpMTabs">Tabs per side</label><select id="dpMTabs"><option value=""${m.tabs == null ? ' selected' : ''}>By length (one per ${fmtMM(P.rules.tabEvery)} mm, at least 2)</option>${[1, 2, 3, 4, 5, 6].map(n => `<option value="${n}"${m.tabs === n ? ' selected' : ''}>${n}</option>`).join('')}</select><span></span>`;
      h += numRow('dpMD', 'Mouse-bite hole', m.d, P.rules.biteDia, 'mm', 'Diameter of the perforation holes. Empty: the profile value');
      h += numRow('dpMSp', 'Hole spacing', m.spacing, P.rules.biteSpacing, 'mm', 'Hole edge to hole edge. Empty: the profile value');
      h += `<label for="dpMN" title="Holes across each board end of a tab; 0 = no mouse bites">Holes per tab</label><input type="number" id="dpMN" min="0" max="20" step="1" value="${m.n ?? ''}" placeholder="${P.rules.bitesPerTab}"><span class="dflt">${m.n == null ? 'from profile' : ''}</span>`;
      h += `<label for="dpMIn" title="Hole centre from the board edge into the board, in hole diameters (negative: out into the tab)">Holes into the board</label><input type="number" id="dpMIn" min="-1" max="1" step="0.05" value="${m.inset ?? ''}" placeholder="${fmtMM(P.rules.biteInset)}"><span class="dflt">${m.inset == null ? 'from profile' : '× hole'}</span>`;
      h += '</div>';
      h += `<p class="note">${P.mill.tabs.length} tab position${P.mill.tabs.length === 1 ? '' : 's'} on the board-to-board and board-to-rail edges, each moved to the nearest stretch where both edges are straight${edits ? `; ${edits} edited by hand` : ''}. On the canvas, click a tab to remove or restore it and drag it along its edge. The routed slots are as wide as the gap (${fmtMM(MP.cutter)} mm).</p>`;
      if (edits) h += '<p><button id="dpTReset">Restore the automatic tabs</button></p>';
    }
    h += s.method === 'vcut'
      ? `<p class="note">V-cut: straight grooves from both sides, edge to edge across the whole panel, horizontal and vertical only. Boards butt against each other (gap ${fmtMM(P.rules.vcutGap)} mm). ${escHtml(prof.name)}: copper at least ${fmtMM(P.rules.vcutCopper)} mm from a score; board ${fmtMM(P.rules.vcutThicknessMin)}–${fmtMM(P.rules.vcutThicknessMax)} mm thick. The score lines are written to their own file. Router slots and their tools are on the Milling tab.</p>`
      : `<p class="note">Milling: each board is routed free with a ${fmtMM(P.rules.millGap)} mm cutter and held by tabs with mouse bites (${fmtMM(P.rules.biteDia)} mm holes, ${fmtMM(P.rules.biteSpacing)} mm apart). Works for any board shape.</p>`;
  } else if (panelTabShown === 'mill') {
    h += panelMillHtml(s, P);
  } else if (panelTabShown === 'fid') {
    const F = s.fid, M = P.marks.params.fid, bf = panelBoardData().fids;
    h += '<div class="grid">';
    h += `<label for="dpFSides">Panel fiducials</label><select id="dpFSides">${Object.entries(Panel.FID_SIDES).map(([k, v]) => `<option value="${k}"${k === F.sides ? ' selected' : ''}>${escHtml(v)}</option>`).join('')}</select><span class="dflt">sides assembled</span>`;
    h += `<span>Size from</span><span class="seg" role="group" aria-label="Fiducial size from"><button id="dpFBoard" class="${F.source === 'board' ? 'on' : ''}"${bf.length ? '' : ' disabled title="No fiducial found on the board"'}>Board fiducial</button><button id="dpFCustom" class="${F.source === 'custom' || !bf.length ? 'on' : ''}">Custom</button></span><span></span>`;
    h += `<label for="dpFCount">Count per side</label><select id="dpFCount">${[3, 4].map(n => `<option value="${n}"${n === M.count ? ' selected' : ''}>${n}${n === 4 ? ' (4th shifted 5 mm)' : ' (one corner empty)'}</option>`).join('')}</select><span></span>`;
    const dflt = M.tpl ? 'from board' : 'from profile';
    h += numRow('dpFD', 'Copper diameter', F.d, M.d, 'mm', 'Empty: the board fiducial\'s size, or the profile', dflt);
    h += numRow('dpFMask', 'Mask opening', F.mask, M.mask, 'mm', 'Empty: the board fiducial\'s opening, or the profile', dflt);
    h += numRow('dpFClear', 'Clear area', F.clear, M.clear, 'mm', 'Diameter kept free of copper, silk and holes. Empty: the profile, at least the mask opening', 'from profile');
    h += numRow('dpFEdge', 'Centre to panel edge', F.edge, M.edge, 'mm', 'Empty: the profile');
    h += '</div>';
    h += `<p class="note">Placed on the rails beside the tooling holes, asymmetric so the machine reads the panel's orientation. Bottom fiducials sit on the same spots as the top ones. Drag them on the canvas or type a position below; right-click removes one.</p>`;
    h += panelMarkTableHtml(s, P, 'f');
    h += '<p><button id="dpFAdd">Add a fiducial</button> ' + (Object.keys(s.medit).some(k => k[0] === 'f' || k[0] === 'x') || s.fidAdd.length ? '<button id="dpFReset">Restore the automatic fiducials</button>' : '') + '</p>';
    h += `<h4>On the board (${bf.length})</h4>`;
    if (!bf.length) h += '<p class="note">No fiducial found: none is declared (X2 FiducialPad, ODB++ fiducial attribute, FID parts) and no lone round pad in a wide mask opening looks like one.</p>';
    else h += '<table><thead><tr><th></th><th>Where (board mm)</th><th>Size</th><th>Why</th></tr></thead><tbody>' + bf.map((f, i) =>
      `<tr><td><input type="radio" name="dpFPick" value="${i}"${i === F.pick || (!bf[F.pick] && i === 0) ? ' checked' : ''} title="Use as the template"></td><td>${f.side}, ${fmtMM(f.x)}, ${fmtMM(f.y)}</td><td>${fmtMM(f.d)}${f.mask ? ' / ' + fmtMM(f.mask) : ''} mm</td><td>${escHtml(f.why)}${f.declared ? '' : ' <span class="dflt">(detected)</span>'}</td></tr>`).join('') + '</tbody></table>' +
      '<p class="note">Ringed in cyan in every copy; the template is the solid ring. Board fiducials stay as local fiducials of each board.</p>';
  } else if (panelTabShown === 'tool') {
    const T = s.tool, M = P.marks.params.tool;
    h += '<div class="grid">';
    h += `<label for="dpTCount">Tooling holes</label><select id="dpTCount">${[0, 2, 3, 4].map(n => `<option value="${n}"${n === M.count ? ' selected' : ''}>${n === 0 ? 'none' : n === 2 ? '2 (diagonal)' : n === 3 ? '3 (one corner empty)' : '4 (corners)'}</option>`).join('')}</select><span class="dflt">${T.count == null ? 'from profile' : ''}</span>`;
    h += numRow('dpTD', 'Diameter', T.d, M.d, 'mm', 'Empty: the profile');
    h += numRow('dpTInset', 'Centre from the panel side', T.inset, M.inset, 'mm', 'Along the rail, from the panel\'s left/right (or bottom/top) edge. Empty: 5 mm', 'default, mm');
    h += `<label for="dpTPlated">Plated</label><label><input type="checkbox" id="dpTPlated"${M.plated ? ' checked' : ''}> plated through (usually not)</label><span></span>`;
    h += '</div>';
    h += `<p class="note">Holes on the rails at the corners, centred across the rail; drag them on the canvas or type a position below. ${escHtml(prof.name)}: ${fmtMM(P.rules.toolDia)} mm${P.rules.toolPlated ? ', plated' : ', not plated'}, ${P.rules.toolCount} per panel.</p>`;
    h += panelMarkTableHtml(s, P, 't');
    if (Object.keys(s.medit).some(k => k[0] === 't')) h += '<p><button id="dpTReset">Restore the automatic tooling holes</button></p>';
    // exact circular cut-outs and edge half-holes in the board outline: drilled, each diameter a new tool
    const C = P.circlesFound || P.circles || [], E = P.edgeHolesFound || [], EH = P.edgeHits || [], CT = P.circleTools || [], on = T.circles !== false;
    const nC = C.length, nE = E.length, nH = (P.holes || []).length;
    h += '<h4>Round holes in the board</h4>';
    h += `<div class="grid"><label for="dpTCirc">Exact circles</label><label><input type="checkbox" id="dpTCirc"${on ? ' checked' : ''}> drill instead of routing</label><span></span></div>`;
    if ((nC || nE) && !on) {
      h += `<p class="note">${nC} exact circular cut-out${nC === 1 ? '' : 's'} and ${nE} semicircular edge half-hole${nE === 1 ? '' : 's'} found in the board outline. Drilling is off, so ${nC + nE === 1 ? 'it is' : 'they are'} routed as before. Tick "drill instead of routing" to give ${nC + nE === 1 ? 'it' : 'them'} a tool of ${nC + nE === 1 ? 'its' : 'their'} own.</p>`;
    } else if (nC || nE) {
      if (CT.length) {
        h += '<table class="fidxy"><thead><tr><th>New drill tool</th><th>Holes</th><th>Plated</th></tr></thead><tbody>';
        for (const t of CT) {
          const n = (P.holes || []).filter(h => Math.abs(h.d - t.d) < 1e-9).length;
          h += `<tr><td>Ø${fmtMM(t.d)} mm</td><td>${n} in all copies</td><td><label><input type="checkbox" data-ctool="${t.d}"${t.plated ? ' checked' : ''}> plated</label></td></tr>`;
        }
        h += '</tbody></table>';
      }
      h += `<p class="note">${nC} exact circular cut-out${nC === 1 ? '' : 's'} and ${nE} semicircular edge half-hole${nE === 1 ? '' : 's'} found in the board outline; ${nH} hole${nH === 1 ? '' : 's'} on the panel. Each is drilled with a tool of its own (a new tool per diameter) and left out of the router data, so the fab does not cut them. ${nE ? `An edge half-hole is drilled where the other half is free: a side rail, the panel edge, or the neighbouring board's matching notch (${P.edgeHolesDrilled || 0} drilled on the panel; ${P.edgeHolesSkippedCount || 0} skipped because their section is routed anyway — no drill operation). ` : ''}Non-plated by default; tick a tool to plate it (a copper ring and mask opening are added). Already-drilled holes and ovals stay as they are.</p>`;
    } else h += '<p class="note">No exact circular cut-outs found in the board outline. Rounded slots, ovals and other shapes are routed as before; a circle that the drill file already makes is not routed twice.</p>';
  } else if (panelTabShown === 'text') {
    h += '<p class="note">Text on the rails, in the silkscreen. Variables: {date}, {boards}, {panel_w}, {panel_h}, {source}.</p>';
    h += '<table class="texts"><thead><tr><th>Text</th><th>Side</th><th>Size</th><th>Rail</th><th>Align</th><th></th></tr></thead><tbody>';
    s.texts.forEach((t, i) => {
      h += `<tr><td><input id="dpTx${i}" value="${escHtml(t.text)}" maxlength="120"></td>` +
        `<td><select id="dpTs${i}"><option value="top"${t.side === 'top' ? ' selected' : ''}>top</option><option value="bottom"${t.side === 'bottom' ? ' selected' : ''}>bottom</option></select></td>` +
        `<td><input type="number" id="dpTz${i}" min="0.5" max="10" step="0.1" value="${t.size}" style="width:4.5em"></td>` +
        `<td><select id="dpTr${i}">${[['b', 'bottom'], ['t', 'top'], ['l', 'left'], ['r', 'right']].map(([k, v]) => `<option value="${k}"${t.rail === k ? ' selected' : ''}>${v}</option>`).join('')}</select></td>` +
        `<td><select id="dpTa${i}">${[['l', 'left'], ['c', 'centre'], ['r', 'right']].map(([k, v]) => `<option value="${k}"${t.align === k ? ' selected' : ''}>${v}</option>`).join('')}</select></td>` +
        `<td><button id="dpTdel${i}" title="Remove this text">✕</button></td></tr>`;
    });
    h += '</tbody></table><p><button id="dpTxAdd">Add a text</button></p>';
  } else if (panelTabShown === 'out') {
    const st = panelExportState();
    h += `<div class="grid"><label for="dpOut">Format</label><select id="dpOut"${st.kind ? '' : ' disabled'}><option value="gerber"${st.out === 'gerber' ? ' selected' : ''}>Gerber + Excellon (.zip)</option><option value="odb"${st.out === 'odb' ? ' selected' : ''}>ODB++ (.tgz)</option></select></div>`;
    if (st.route === 'C') {
      h += '<p class="note">Converted from ' + SRC_NAME[st.kind] + ': the board is first written as ' + (st.out === 'odb' ? 'an ODB++ job (step PCB: copper, soldermask, paste and silkscreen layers, plated and non-plated drill layers, the outline as its profile, nets in eda/data)' : 'a Gerber + Excellon set (one file per copper, soldermask, paste and silkscreen layer, the outline as the profile, plated and non-plated drill files, nets as X2 attributes)') +
        ', keeping its true geometry: lines and arcs stay lines and arcs, pads keep their shape (round, rectangular, obround, rounded or chamfered, polygons; rotated pads as ' + (st.out === 'odb' ? 'rotated symbols' : 'aperture macros') + ', ' + (st.out === 'odb' ? 'other macros as user symbols' : 'user symbols drawn out') + '), surfaces keep their holes' + (st.out === 'odb' ? '' : ' (as cut-ins)') + '. ' +
        (st.kind === 'pads' ? 'From PADS: texts are written as strokes in CAMView\'s plotter font; pour outlines, voids and keep-outs are left out; with an ODB++ export attached, its copper is used (as the viewer shows it). ' : '') +
        'Then the panel is written from it as below. The README lists anything that had to be approximated.</p>';
    }
    if (st.out === 'odb') {
      h += '<p class="note">ODB++, packed as .tgz: the source job unchanged, plus a step PANEL whose header repeats the board step once per copy (STEP-REPEAT, turned as laid out), with ' + (s.method === 'milling' ? 'the routed contour as its profile (one island: boards, tabs and frame; the routed slots and cut-outs as holes; board edges as lines and arcs)' : 'the panel edge as its profile') + '. Added on the panel step: fiducials on the outer copper and soldermask (.pad_usage g_fiducial), tooling holes on the through drill layer (.pad_usage tooling_hole), rail texts on the silkscreen, and ' + (s.method === 'milling' ? 'the mouse-bite holes as non-plated holes on the drill layer' : 'a new ROUT layer VSCORE whose lines carry .vcut') + '. The drawing (SVG), the settings (JSON) and a README go in the job\'s user folder.</p>';
      h += '<p class="note">Nothing is left out: the board step is shared by every copy, so its nets, components and documentation layers stay as they are; a viewer names them per copy (Board_2-GND).</p>';
    } else {
    h += '<p class="note">Gerber, with Excellon drill files: every source layer of the fabrication set (copper, soldermask, silkscreen, paste, outline, drills) written once per copy, turned and moved, coordinates in mm (4.6). Nothing is redrawn: pads keep their apertures, arcs stay arcs. Added: ' + (s.method === 'milling' ? 'the routed contour on the outline (boards, tabs and frame as one shape; the board\'s own edge strokes are replaced by it, arcs kept as arcs), the mouse-bite holes in the non-plated drill file' : 'the panel edge on the outline, the V-scores in their own file (FileFunction Vcut)') + ', fiducials on the outer copper and soldermask, tooling holes in the non-plated drill file, rail texts on the silkscreen, a job file (.gbrjob), a drawing (SVG), the settings (JSON) and a README.</p>';
    h += '<p class="note">Left out: documentation, assembly and component layers, and objects that lie wholly outside the board outline. Nets, components and pins in X2 attributes get the copy\'s number (Board_2-GND), so the copies do not share a netlist.</p>';
    }
    {
      const np = panelParts().length;
      h += np ? `<p class="note">Assembly XY (pick and place, CSV${st.out === 'odb' ? ', in the user folder' : ''}): ${np} part${np === 1 ? '' : 's'} × ${P.boards.length} cop${P.boards.length === 1 ? 'y' : 'ies'}, named R12_3 for R12 on board 3, plus the panel fiducials; positions in panel mm, rotation counter-clockwise seen from the top as in KiCad's position file.</p>`
        : `<p class="note">No assembly XY: this design has no part placements${st.kind === 'gerber' ? ' (Gerber needs the X3 component layers, the pick-and-place .gbr files KiCad and others write)' : ''}.</p>`;
    }
    h += `<p><button id="dpExport"${st.ok ? '' : ' disabled'}>${st.out === 'odb' ? 'Download ODB++ panel (.tgz)' : 'Download Gerber panel (.zip)'}</button></p>`;
    if (!st.ok) h += `<p class="note">${escHtml(st.why)}</p>`;
    if (panelExportReport) {
      const R = panelExportReport;
      h += `<h4>Last export: ${escHtml(R.zipName)}</h4><table><thead><tr><th>File</th><th>Contents</th></tr></thead><tbody>` + R.written.map(([n, r]) => `<tr><td>${escHtml(n)}</td><td>${escHtml(r)}</td></tr>`).join('') + '</tbody></table>';
      if (R.skipped.length) h += '<p class="note">Not included: ' + R.skipped.map(([n, r]) => `${escHtml(n)} (${escHtml(r)})`).join(', ') + '</p>';
      const dk = Object.entries(R.dropped);
      if (dk.length) h += '<p class="note">Left out as outside the board, per copy: ' + dk.map(([n, c]) => `${escHtml(n)} ${c / Math.max(1, R.copies)}`).join(', ') + '</p>';
      if (R.notes.length) h += '<ul class="notes">' + R.notes.map(n => `<li>${escHtml(n)}</li>`).join('') + '</ul>';
    }
  }
  h += '<h4>Checks</h4><ul class="findings">' + findingsHtml(P.findings) + '</ul>';
  body.innerHTML = h;
  const on = (id, ev, f) => { const el = $(id); if (el) el.addEventListener(ev, f); };
  const numIn = (id, f) => on(id, 'change', e => f(e.target.value === '' ? null : +e.target.value));
  on('dpProfile', 'change', e => setPanelSetting({ profile: e.target.value }));
  on('dpCols', 'change', e => setPanelSetting({ cols: +e.target.value }));
  on('dpRows', 'change', e => setPanelSetting({ rows: +e.target.value }));
  on('dpRot', 'change', e => setPanelSetting({ rot: +e.target.value }));
  on('dpPattern', 'change', e => setPanelSetting({ pattern: e.target.value }));
  for (const el of body.querySelectorAll('[data-turn]')) {
    const [kind, at] = el.dataset.turn.split(':');
    if (el.tagName === 'SELECT') el.addEventListener('change', () => setPanelTurn(kind, at, +el.value));
    else el.addEventListener('click', e => { state.selInst = +el.dataset.i; setPanelTurn(kind, at, (panelSettings.cellRot[at] || 0) + (e.shiftKey ? 270 : 90)); });
  }
  on('dpTurnReset', 'click', () => setPanelTurn('reset'));
  numIn('dpGapX', v => setPanelSetting({ gapX: v }));
  numIn('dpGapY', v => setPanelSetting({ gapY: v }));
  on('dpFill', 'click', panelFill);
  on('dpFrame', 'change', e => setPanelSetting({ frame: e.target.value }));
  for (const k of ['t', 'b', 'l', 'r']) numIn('dpRail' + k, v => setPanelSetting({ rail: { [k]: v } }));
  on('dpVcut', 'click', () => setPanelSetting({ method: 'vcut' }));
  on('dpMill', 'click', () => setPanelSetting({ method: 'milling' }));
  for (const [id, key] of [['dpVAngle', 'angle'], ['dpVThick', 'thickness'], ['dpVWeb', 'web'], ['dpVExt', 'ext']]) numIn(id, v => setPanelSetting({ vcut: Object.assign({}, panelSettings.vcut, { [key]: v }) }));
  on('dpVReset', 'click', () => setPanelSetting({ vedit: {} }));
  numIn('dpRBit', v => setPanelSetting({ rout: Object.assign({}, panelSettings.rout, { bit: v }) }));
  for (const el of body.querySelectorAll('input[data-rtool]')) el.addEventListener('change', () => {
    const tools = [...body.querySelectorAll('input[data-rtool]:checked')].map(x => +x.value);
    panelAutoReport = null;
    setPanelSetting({ rout: Object.assign({}, panelSettings.rout, { tools }) });
  });
  on('dpRAuto', 'click', () => {
    const res = Panel.autoRoute(panelBoardMM(), panelSettings, panelBoardData());
    if (!res.report) return;
    panelSettings = res.settings; panelAutoReport = res.report;
    relayoutPanel(false); renderPanelDialog();
  });
  on('dpRAll', 'click', () => {
    panelAutoReport = null;
    setPanelSetting({ rout: Object.assign({}, panelSettings.rout, { sectBits: {} }) });
    renderPanelDialog();
  });
  for (const el of body.querySelectorAll('select[data-secbit]')) el.addEventListener('change', () => {
    panelSettings = Panel.editSectionBit(panelSettings, el.dataset.secbit, el.value === '' ? null : +el.value);
    panelAutoReport = null; relayoutPanel(false); renderPanelDialog();
  });
  for (const el of body.querySelectorAll('button[data-seclocate]')) el.addEventListener('click', () => panelShowSection(el.dataset.seclocate));
  on('dpRReset', 'click', () => { panelAutoReport = null; setPanelSetting({ redit: {}, routEnds: {}, rout: Object.assign({}, panelSettings.rout, { sectBits: {} }) }); renderPanelDialog(); });
  for (const el of body.querySelectorAll('button[data-rreset]')) el.addEventListener('click', () => { panelSettings = Panel.editRoute(panelSettings, el.dataset.rreset, 'resetEnds'); relayoutPanel(false); });
  on('dpRAdd', 'click', () => {
    // 10 mm along the bottom rail (or the left one, else the panel's middle), to be typed or dragged into place
    const g = P.gaps.rail, at = g.b > 0 ? { x0: P.w / 2 - 5, y0: g.b / 2, x1: P.w / 2 + 5, y1: g.b / 2 } : g.l > 0 ? { x0: g.l / 2, y0: P.h / 2 - 5, x1: g.l / 2, y1: P.h / 2 + 5 } : { x0: P.w / 2 - 5, y0: P.h / 2, x1: P.w / 2 + 5, y1: P.h / 2 };
    panelSettings = Panel.addRoute(panelSettings, at); relayoutPanel(false);
  });
  for (const el of body.querySelectorAll('input[data-rxy]')) el.addEventListener('change', () => {
    const i = el.dataset.rxy, v = {};
    for (const k of ['x0', 'y0', 'x1', 'y1']) { const b = $('dpR' + k + '_' + i); if (!b || b.value === '' || !Number.isFinite(+b.value)) { renderPanelDialog(); return; } v[k] = +b.value; }
    panelSettings = Panel.editRoute(panelSettings, 'h' + i, v); relayoutPanel(false);
  });
  for (const el of body.querySelectorAll('button[data-rdel]')) el.addEventListener('click', () => { panelSettings = Panel.editRoute(panelSettings, 'h' + el.dataset.rdel, 'off'); relayoutPanel(false); });
  const millSet = patch => setPanelSetting({ mill: Object.assign({}, panelSettings.mill, patch) });
  for (const [id, key] of [['dpMTabW', 'tabW'], ['dpMD', 'd'], ['dpMSp', 'spacing'], ['dpMN', 'n']]) numIn(id, v => millSet({ [key]: v }));
  on('dpMIn', 'change', e => millSet({ inset: e.target.value === '' ? null : +e.target.value }));
  on('dpMTabs', 'change', e => millSet({ tabs: e.target.value === '' ? null : +e.target.value }));
  on('dpTReset', 'click', () => setPanelSetting({ tedit: {} }));
  const fidSet = patch => setPanelSetting({ fid: Object.assign({}, panelSettings.fid, patch) });
  const toolSet = patch => setPanelSetting({ tool: Object.assign({}, panelSettings.tool, patch) });
  on('dpFSides', 'change', e => fidSet({ sides: e.target.value }));
  on('dpFBoard', 'click', () => fidSet({ source: 'board' }));
  on('dpFCustom', 'click', () => fidSet({ source: 'custom' }));
  on('dpFCount', 'change', e => fidSet({ count: +e.target.value }));
  for (const [id, key] of [['dpFD', 'd'], ['dpFMask', 'mask'], ['dpFClear', 'clear'], ['dpFEdge', 'edge']]) numIn(id, v => fidSet({ [key]: v }));
  for (const el of body.querySelectorAll('input[name=dpFPick]')) el.addEventListener('change', e => fidSet({ pick: +e.target.value, source: 'board' }));
  const dropEdits = pre => { const me = {}; for (const [k, v] of Object.entries(panelSettings.medit)) if (!pre.includes(k[0])) me[k] = v; return me; };
  on('dpFReset', 'click', () => setPanelSetting({ medit: dropEdits('fx'), fidAdd: [] }));
  on('dpTReset', 'click', () => setPanelSetting({ medit: dropEdits('t') }));
  // typed positions: both boxes of the row together
  for (const el of body.querySelectorAll('input[data-mxy]')) el.addEventListener('change', () => {
    const id = el.dataset.mxy, x = $('dpMX_' + id), y = $('dpMY_' + id);
    if (x.value === '' || y.value === '' || !Number.isFinite(+x.value) || !Number.isFinite(+y.value)) { renderPanelDialog(); return; }
    panelSettings = Panel.moveMark(panelSettings, id, { x: +x.value, y: +y.value });
    relayoutPanel(false);
  });
  for (const el of body.querySelectorAll('button[data-mact]')) el.addEventListener('click', () => {
    panelSettings = Panel.editMark(panelSettings, el.dataset.mid, el.dataset.mact);
    relayoutPanel(false);
  });
  on('dpFAdd', 'click', () => {
    const K = P.marks, g = P.gaps.rail;
    const at = K.rails === 'lr' ? { x: g.l / 2, y: P.h / 2 } : g.b > 0 ? { x: P.w / 2, y: g.b / 2 } : { x: P.w / 2, y: P.h / 2 };
    setPanelSetting({ fidAdd: panelSettings.fidAdd.concat([at]) });
  });
  on('dpTCount', 'change', e => toolSet({ count: +e.target.value }));
  numIn('dpTD', v => toolSet({ d: v }));
  numIn('dpTInset', v => toolSet({ inset: v }));
  on('dpTPlated', 'change', e => toolSet({ plated: e.target.checked }));
  on('dpTCirc', 'change', e => toolSet({ circles: e.target.checked }));
  for (const el of body.querySelectorAll('input[data-ctool]')) el.addEventListener('change', () => {
    const tools = Object.assign({}, panelSettings.tool.tools || {}), k = el.dataset.ctool;
    if (el.checked) tools[k] = true; else delete tools[k];
    toolSet({ tools });
  });
  const textSet = (i, patch) => { const t = panelSettings.texts.slice(); t[i] = Object.assign({}, t[i], patch); setPanelSetting({ texts: t }); };
  panelSettings.texts.forEach((t, i) => {
    on('dpTx' + i, 'change', e => textSet(i, { text: e.target.value }));
    on('dpTs' + i, 'change', e => textSet(i, { side: e.target.value }));
    on('dpTz' + i, 'change', e => textSet(i, { size: +e.target.value }));
    on('dpTr' + i, 'change', e => textSet(i, { rail: e.target.value }));
    on('dpTa' + i, 'change', e => textSet(i, { align: e.target.value }));
    on('dpTdel' + i, 'click', () => { const t = panelSettings.texts.slice(); t.splice(i, 1); setPanelSetting({ texts: t }); });
  });
  on('dpExport', 'click', () => trackWork(panelExport()));
  on('dpOut', 'change', e => { panelExportMsg = ''; setPanelSetting({ out: e.target.value }); });
  on('dpTxAdd', 'click', () => setPanelSetting({ texts: panelSettings.texts.concat([{ text: '{source} · {boards} boards · {date}', side: 'top', size: 1.5, rail: P.gaps.rail.b > 0 ? 'b' : P.gaps.rail.l > 0 ? 'l' : 'b', align: 'l' }]) }));
  if (focused && $(focused)) $(focused).focus();
}

$('btnCloseAll').onclick = async () => {
  if (!confirm('Close all open designs and forget them in this browser?')) return;
  sessionCleared = true;
  try { await sessionWrite; await sessionTx('readwrite', st => { st.delete(SESSION_TABS_KEY); st.delete(SESSION_KEY); }); } catch (e) { console.warn(e); }
  try { localStorage.removeItem(SESSION_TABS_VIEW_KEY); localStorage.removeItem(SESSION_VIEW_KEY); } catch (e) { /* storage unavailable */ }
  location.reload();
};
window.addEventListener('pagehide', saveSessionView);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveSessionView(); });

initTabs();
updateVariantControls();
updatePresetButtons();
resize();
renderList();
sessionRestore = restoreSession().catch(e => console.error('Could not restore the session:', e)).finally(() => { sessionRestored = true; });
