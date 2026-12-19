'use strict';
// app.js + app-*.js are one program split by topic: classic scripts sharing globals,
// loaded in index.html order (top-level code may only call earlier files). This one:
// global state and the design tabs.
// The PADS parser and model (parseLayout, buildModel, the matrix helpers) are in pads.js.

let D = null;      // current design model
// Ribbon buttons carry an icon: change only their text label.
function setLabel(el, text) { (el.querySelector('.lbl') || el).textContent = text; }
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
    mode3d: false, panelOn: false, panelDesigns: [], section: null, panelSettings: null,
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
    active: activeVariant, s: view.s, rot: view.rot || 0, center: s2w(view.W / 2, view.H / 2), side: view.side,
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
  tab.panelDesigns = panelDesigns;
  // 3D section and panel settings travel with the tab to a project file.
  const v3api = window.CAMView3DView;
  if (view3d && v3api && v3api.section) {
    const built = v3api.builtModel ? v3api.builtModel() : null;
    if (built && (built === variants.primary.model || panelOn)) {
      const sec = v3api.section() || null;
      // Keep the preview checkbox state with the rectangle: null means no
      // section, preview:false means the full board is shown with the outline.
      const previewOff = sec && v3api.sectionState && v3api.sectionState().preview === false;
      tab.section = sec ? (previewOff ? Object.assign({}, sec, { preview: false }) : sec) : null;
    }
  }
  if (tab.viewCfg) tab.viewCfg.section = tab.section || null;
  if (panelOn && panelSettings) tab.panelSettings = panelSettings;
  tab.title = tabTitle(tab);
}
// Make a tab record the live workspace. The models are kept by reference; only
// the plain state around them is copied.
function swapWorkspace(tab) {
  variants.primary = tab.primary; variants.comparison = tab.comparison;
  panelDesigns = tab.panelDesigns || [];
  panelInstsByModel = new Map();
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
    view.rot = Number(vc.rot) || 0;
    setViewCenter(vc.center[0], vc.center[1]);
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
    else setInfo('<i style="color:#aaa">Click an item to see its properties.</i>');
  } catch (e) { console.warn('Could not restore the selection:', e); }
  updateMeasStatus();
  if (mode3d && view3d) view3d.selectionChanged();
}
// Enter a tab's workspace, including its 3D/panel mode, then put its view back.
async function applyTabWorkspace(tab) {
  tabSet.activate(tab.id);
  swapWorkspace(tab);
  // a project tab's RF nets are filed under its design once it is built
  if (typeof rfnAdoptTab === 'function') rfnAdoptTab(tab);
  if (tab.viewCfg) for (const [id, v] of Object.entries(variants)) if (v.model) {
    if (tab.viewCfg.visible && id in tab.viewCfg.visible) v.visible = !!tab.viewCfg.visible[id];
    if (tab.viewCfg.layers && tab.viewCfg.layers[id]) applyStyleConfig(v.model, tab.viewCfg.layers[id]);
  }
  // A project tab saved its panel check findings: keep them in the tab record
  // and show them next to the checks computed from the live panel.
  if (typeof setPanelSavedChecks === 'function') setPanelSavedChecks(tab.checks, tab.checksSavedAt || null);
  // A project tab saved with its panel settings: keep them under this design's
  // key so turning Panelize on uses the project's layout and members.
  if (tab.panelSettings && typeof panelDesignKey === 'function') {
    try {
      const st = panelStore(), key = panelDesignKey();
      st.designs = st.designs || {};
      st.designs[key] = Panel.normalize(tab.panelSettings);
      savePrefSetting(PANEL_KEY, JSON.stringify(st));
    } catch (e) { console.warn('Could not apply the saved panel settings:', e); }
    tab.panelSettings = null;
  }
  refreshTabUI();
  if (tab.panelOn && tab.primary.model) await setPanel(true);
  if (tab.mode3d && tab.primary.model) { await set3D(true); notify3D(); }
  if (mode3d && tab.section && typeof restore3dSection === 'function') restore3dSection(tab.section);
  state.selInst = (tab.st && tab.st.selInst) || 0; // setPanel(true) resets the copy; put the tab's back
  restoreTabSelection(tab);
  applyTabView(tab);
  // the last design may have just been closed: clear the hidden 3D scene and
  // its section so a later design never inherits the closed one's rectangle
  if (!variants.primary.model && view3d && typeof view3d.forgetDesign === 'function') view3d.forgetDesign();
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
