'use strict';
// Session restore: rebuilds saved tabs in the background, loads the active design into
// the live workspace, and migrates older session formats.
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
    // The kept 3D section travels with the tab's view so a reload keeps the
    // rectangle and its preview state; older view records have no section field.
    if ('section' in vp && typeof ProjectFile !== 'undefined' && ProjectFile.normalizeSection)
      rec.section = ProjectFile.normalizeSection(vp.section);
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
  let kept = typeof loadPrefSetting === 'function' ? loadPrefSetting(SESSION_TABS_VIEW_KEY, null) : null;
  let oldView = null;
  if (!kept && typeof loadPrefSetting === 'function') oldView = loadPrefSetting(SESSION_VIEW_KEY, null);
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
