'use strict';
// Session save: IndexedDB/localStorage persistence for open tabs (index + per-tab records).
// Loaded before session-restore.js; shared via classic-script globals.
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
// Same for the small per-tab view record in localStorage (zoom, layer colours).
let sessionViewSaveFailed = false, sessionViewSaveErr = null;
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
// One tab's saved payload (the shape the restore path and .camview projects read).
function sessionTabPayload(t) {
  const waiting = t.restoreState === 'pending' || t.restoreState === 'loading';
  const kept = waiting ? (t._saved || null) : null;
  return {
    id: t.id, title: tabTitle(t),
    primary: tabDesignSource(t, 'primary') || (kept && kept.primary) || null,
    comparison: tabDesignSource(t, 'comparison') || t.pendingComparison || (kept && kept.comparison) || null,
    panelDesigns: t.restoreState === 'ready'
      ? (t.panelDesigns || []).filter(d => d && d.source && d.model).map(d => ({ id: d.id, title: d.title, kind: d.kind || d.source.kind, files: d.files || {}, source: d.source }))
      : ((kept && kept.panelDesigns) || [])
  };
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
    add(t, sessionTabPayload(t));
  }
  // Saved tabs that failed to reopen stay in the payload: a failed parse must not purge data.
  for (const f of failedTabPayloads) if (!entries.some(e => e.id === f.id)) add(f, f);
  const index = SessionIndex.indexRecord(tabSet.activeId, entries);
  sessionWrite = sessionWrite
    .then(() => writeSession(index, payloads, keys))
    .then(() => {
      if (!sessionSaveFailed) return;
      sessionSaveFailed = false;
      if (typeof clearSessionStorageNotice === 'function') clearSessionStorageNotice('session');
    })
    .catch(e => {
      sessionSaveFailed = true;
      if (typeof setSessionStorageNotice === 'function') setSessionStorageNotice('session', e);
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
    sessionViewSaveFailed = false;
    sessionViewSaveErr = null;
    if (typeof clearSessionStorageNotice === 'function') {
      clearSessionStorageNotice('session'); clearSessionStorageNotice('view');
    }
  } catch (e) { console.warn('Could not clear the kept session:', e); }
}
function saveSessionView() {
  if (restoringSession || sessionCleared || !tabsReady) return;
  try {
    if (tabSet.active) captureTab(tabSet.active);
    const views = {};
    for (const t of tabSet.items) if (t.viewCfg) views[t.id] = t.viewCfg;
    if (!Object.keys(views).length) localStorage.removeItem(SESSION_TABS_VIEW_KEY);
    else localStorage.setItem(SESSION_TABS_VIEW_KEY, JSON.stringify({
      v: 1, active: tabSet.activeId,
      global: { typeVis: state.typeVis, bg: state.bg, selColor: state.selColor },
      views
    }));
    if (typeof clearPrefReadFailure === 'function') { clearPrefReadFailure(SESSION_TABS_VIEW_KEY); clearPrefReadFailure(SESSION_VIEW_KEY); }
    if (sessionViewSaveFailed) {
      sessionViewSaveFailed = false;
      sessionViewSaveErr = null;
      if (typeof clearSessionStorageNotice === 'function') clearSessionStorageNotice('view');
    }
  } catch (e) {
    sessionViewSaveFailed = true;
    sessionViewSaveErr = e;
    if (typeof setSessionStorageNotice === 'function') setSessionStorageNotice('view', e);
    console.warn('Could not keep the views in this browser:', e);
  }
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
