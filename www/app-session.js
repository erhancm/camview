'use strict';
// Session persistence (IndexedDB + localStorage), boot progress, restore.
// ---------- session persistence (this browser only) ----------
// Every tab's files are kept in the browser's IndexedDB, and each tab's view
// (zoom, side, layer colours/visibility, 3D/panel mode) in localStorage, so a
// reload brings the whole tab set back. Nothing leaves the browser. "Close all"
// forgets it.
const SESSION_DB = 'camview', SESSION_STORE = 'session', SESSION_KEY = 'designs', SESSION_TABS_KEY = 'tabs', SESSION_VIEW_KEY = 'camview.sessionView.v1';
const SESSION_TABS_VIEW_KEY = TAB_VIEW_KEY;
let restoringSession = false, sessionCleared = false, sessionWrite = Promise.resolve();
// tab id -> payload signature of the record last written, so a save only puts
// the tabs whose files actually changed (see SessionIndex.signature).
const sessionWritten = new Map();
// Signature of the small tab index last in the browser, so an idle save does
// not even rewrite (or open a transaction for) the unchanged index.
let sessionIndexSig = null;
// Set when the last write was refused (usually the browser's storage quota) so
// the banner can warn that a reload would not restore the open designs.
let sessionSaveFailed = false;
// Per-tab records (SessionIndex.PREFIX) are swept against the index on every save,
// so closed tabs and records left by a crashed run do not linger.
function sweepTabRecords(st, keep) {
  const req = st.openCursor();
  req.onsuccess = () => {
    const cur = req.result;
    if (!cur) return;
    if (typeof cur.key === 'string' && cur.key.startsWith(SessionIndex.PREFIX) && !keep.has(cur.key)) cur.delete();
    cur.continue();
  };
}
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
  const payloads = [], entries = [], keys = new Set();
  const add = (tab, payload) => {
    const e = SessionIndex.summarize(tab);
    payloads.push({ data: payload, sig: SessionIndex.signature(payload) }); entries.push(e); keys.add(e.key);
  };
  for (const t of tabSet.items) {
    const waiting = t.restoreState === 'pending' || t.restoreState === 'loading';
    if (waiting && t._saved && t._saved.key) {
      // Its files have not been read back yet: keep the stored record and carry
      // its small index entry over, so saving never has to clone its files.
      entries.push(t._saved); keys.add(t._saved.key);
      continue;
    }
    const kept = waiting ? (t._saved || null) : null;
    add(t, {
      id: t.id, title: tabTitle(t),
      primary: tabDesignSource(t, 'primary') || (kept && kept.primary) || null,
      comparison: tabDesignSource(t, 'comparison') || t.pendingComparison || (kept && kept.comparison) || null,
      panelDesigns: t.restoreState === 'ready'
        ? (t.panelDesigns || []).filter(d => d && d.source && d.model).map(d => ({ id: d.id, title: d.title, kind: d.kind || d.source.kind, files: d.files || {}, source: d.source }))
        : ((kept && kept.panelDesigns) || [])
    });
  }
  // Saved tabs that failed to reopen stay in the payload: a failed parse must not purge data.
  for (const f of failedTabPayloads) if (!entries.some(e => e.id === f.id)) add(f, f);
  const index = SessionIndex.indexRecord(tabSet.activeId, entries);
  sessionWrite = sessionWrite
    .then(() => writeSession(index, payloads, keys))
    .then(() => {
      if (!sessionSaveFailed) return;
      sessionSaveFailed = false;
      if (typeof setSessionStorageNotice === 'function') setSessionStorageNotice(null);
    })
    .catch(e => {
      sessionSaveFailed = true;
      if (typeof setSessionStorageNotice === 'function') setSessionStorageNotice('save', e);
      console.warn('Could not keep the session in this browser:', e);
    });
}
function writeSession(index, payloads, keys) {
  // A tab whose payload signature matches the record already in the browser is
  // left untouched: editing one tab no longer clones and rewrites every tab.
  const changed = payloads.filter(p => sessionWritten.get(p.data.id) !== p.sig);
  const idxSig = SessionIndex.signature(index);
  if (!changed.length && idxSig === sessionIndexSig) return Promise.resolve();
  return sessionTx('readwrite', st => {
    for (const p of changed) st.put(p.data, SessionIndex.payloadKey(p.data.id));
    sweepTabRecords(st, keys);
    if (idxSig === sessionIndexSig) return undefined;
    return index.tabs.length ? st.put(index, SESSION_TABS_KEY) : st.delete(SESSION_TABS_KEY);
  }).then(() => {
    for (const p of changed) sessionWritten.set(p.data.id, p.sig);
    sessionIndexSig = idxSig;
    for (const id of [...sessionWritten.keys()])
      if (!keys.has(SessionIndex.payloadKey(id))) sessionWritten.delete(id);
  });
}
// Remember the index record already in the browser so the first save after a
// reload leaves it alone too (the per-tab signatures are seeded separately).
function noteSavedIndex(record) {
  if (SessionIndex.isIndex(record)) sessionIndexSig = SessionIndex.signature(record);
}
// "Close all": forget the index and every per-tab file record.
async function clearSession() {
  try {
    await sessionWrite;
    await sessionTx('readwrite', st => {
      sweepTabRecords(st, new Set());
      st.delete(SESSION_KEY);
      return st.delete(SESSION_TABS_KEY);
    });
    sessionWritten.clear();
    sessionIndexSig = null;
    sessionSaveFailed = false;
    if (typeof setSessionStorageNotice === 'function') setSessionStorageNotice(null);
  } catch (e) { console.warn('Could not clear the kept session:', e); }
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
async function buildPanelDesigns(list, rep) {
  const out = [];
  for (const pd of Array.isArray(list) ? list : []) {
    if (!pd || !pd.source) continue;
    try {
      const built = await buildSavedVariant({ source: pd.source }, 'primary', rep);
      if (built && built.model) out.push({
        id: typeof pd.id === 'string' && pd.id ? pd.id : 'd' + (out.length + 1),
        title: pd.title || built.files.layout || pd.source.name || 'Board',
        kind: pd.kind || pd.source.kind,
        source: pd.source,
        files: Object.assign({}, built.files || {}, pd.files || {}),
        model: built.model,
      });
    } catch (e) { console.warn('Could not restore a saved panel board:', e); }
  }
  return out;
}
// Read a tab's file text back from its own record (sessions saved by item 150+).
// Tabs from earlier sessions carry their files inline in the index record and
// have no `key`, so this returns immediately for them.
async function loadSavedPayload(rec) {
  const d = rec._saved;
  if (!d || !d.key) return d;
  if (!rec._savedLoad) rec._savedLoad = sessionTx('readonly', st => st.get(d.key)).then(full => {
    if (!full) throw new Error('The saved files for this tab are missing from this browser.');
    rec._saved = full;
    // Remember the fingerprint of what the browser already holds, so the first
    // save after a reload leaves this tab's record alone as well.
    sessionWritten.set(rec.id, SessionIndex.signature(full));
    return full;
  });
  return rec._savedLoad;
}
async function restoreRecordLive(rec, vp) {
  const rep = restoreReporter(rec);
  tabSet.activate(rec.id);
  swapWorkspace(rec); // an empty workspace for the loaders to fill
  try { await loadSavedPayload(rec); }
  catch (e) {
    console.warn('Could not read a saved tab:', e);
    if (tabSet.get(rec.id)) tabSet.remove(rec.id);
    bootComplete(rec, false);
    updateTabBar();
    return false;
  }
  const data = rec._saved;
  const hasDesign = !!(data && data.primary);
  try {
    if (hasDesign) {
      await loadTabDesign(data.primary, 'primary', rep, { deferNets: true });
      if (variants.primary.model && data.comparison) {
        try { await loadTabDesign(data.comparison, 'comparison', rep, { deferNets: true }); }
        catch (e) { console.error('Could not restore a kept comparison design:', e); rec.pendingComparison = data.comparison; }
      }
    }
  } catch (e) { console.error('Could not restore a kept design:', e); }
  if (hasDesign && variants.primary.model) {
    try { const pds = await buildPanelDesigns(data.panelDesigns, rep); rec.panelDesigns = pds; panelDesigns = pds; }
    catch (e) { console.warn('Could not restore the saved panel boards:', e); }
  }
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
      let data = rec._saved;
      if (data && data.key) data = await loadSavedPayload(rec);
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
      rec.panelDesigns = await buildPanelDesigns(data && data.panelDesigns, rep);
      primeRecordView(rec);
      mergeRecordView(rec, vp);
      rec.restoreState = 'ready';
      bootComplete(rec, true);
      return true;
    } catch (e) {
      console.error('Could not restore a kept design:', e);
      if (tabSet.get(rec.id)) {
        // Never push a summary (still unread) as a payload: only a loaded tab's files are kept.
        const keep = rec._saved && !rec._saved.key ? rec._saved : null;
        if (keep) failedTabPayloads.push({ id: rec.id, title: rec.title || 'Saved design', primary: keep.primary, comparison: keep.comparison || null });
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
  catch (e) {
    if (typeof setSessionStorageNotice === 'function') setSessionStorageNotice('read', e);
    console.warn('Could not read the kept session:', e); bootHide(); return;
  }
  noteSavedIndex(saved);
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
  } else if (saved.v !== SessionIndex.VERSION) {
    // One big record of every tab's files: rewrite it as an index plus per-tab
    // records so the next reload only reads the tab it restores first.
    saveSession();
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
