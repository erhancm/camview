'use strict';
// Session store split (www/session-index.js + app-session.js save/load): a small
// index under 'tabs' plus one record per tab, so boot reads only the active tab.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const SI = require('../www/session-index.js');

const load = (rel) => fs.readFileSync(path.join(__dirname, '..', 'www', rel), 'utf8');

test('payloadKey and summarize: the summary keeps names only, never file text', () => {
  assert.equal(SI.payloadKey('tab7-x'), 'tab:tab7-x');
  const full = {
    id: 'tab7-x', title: 'board.gbr',
    primary: {
      source: { kind: 'gerber', name: 'board.gbr', entries: [{ name: 'board.gbr', text: 'X'.repeat(5000) }] },
      sch: { name: 'board.sch', text: 'Y'.repeat(5000) },
    },
    comparison: { source: { kind: 'odb', name: 'job.tgz', files: { 'a': 'Z'.repeat(5000) } }, sch: null },
    panelDesigns: [{ id: 'd1', source: { kind: 'gerber', name: 'd.gbr', entries: [] } }],
  };
  const s = SI.summarize(full);
  assert.deepEqual(s, {
    id: 'tab7-x', title: 'board.gbr',
    primary: { source: { name: 'board.gbr', kind: 'gerber' }, sch: { name: 'board.sch' } },
    comparison: { source: { name: 'job.tgz', kind: 'odb' } },
    key: 'tab:tab7-x',
  });
  assert.ok(JSON.stringify(s).length < 400, 'summary stays tiny');
  assert.ok(!JSON.stringify(s).includes('XXXX'), 'no file text in the index');
});

test('summarize copes with empty tabs and missing schematic', () => {
  assert.deepEqual(SI.summarize({ id: 'e', title: '', primary: null, comparison: null }), {
    id: 'e', title: '', primary: null, comparison: null, key: 'tab:e',
  });
  assert.equal(SI.summarize({ id: 'e2', primary: { source: { name: 'a.gbr' } } }).primary.sch, undefined);
});

test('isIndex distinguishes the small index from a v1 all-tabs payload', () => {
  assert.equal(SI.isIndex(SI.indexRecord('a', [])), true);
  assert.equal(SI.isIndex({ v: 2, tabs: [] }), true);
  assert.equal(SI.isIndex({ v: 1, active: 'a', tabs: [{ id: 'a', primary: null }] }), false);
  assert.equal(SI.isIndex(null), false);
});

test('referencedKeys collects the per-tab records an index points at', () => {
  const keys = SI.referencedKeys([{ id: 'a', key: 'tab:a' }, { id: 'b' }, null, { key: 'tab:c' }]);
  assert.deepEqual([...keys].sort(), ['tab:a', 'tab:c']);
});

// Minimal in-memory IndexedDB good enough for sessionTx: open/upgrade, get, put,
// delete, openCursor and transaction complete callbacks.
function fakeIndexedDB() {
  const stores = new Map();
  const later = (fn) => queueMicrotask(fn);
  const req = () => ({ result: undefined, onsuccess: null, onerror: null });
  const db = {
    createObjectStore(name) { if (!stores.has(name)) stores.set(name, new Map()); return {}; },
    close() {},
    transaction(names) {
      const st = stores.get(Array.isArray(names) ? names[0] : names);
      const tx = { oncomplete: null, onerror: null, onabort: null };
      tx.objectStore = () => ({
        get(k) { const r = req(); later(() => { r.result = st.get(k); if (r.onsuccess) r.onsuccess({ target: r }); }); return r; },
        put(v, k) { const r = req(); st.set(k, v); later(() => { r.result = k; if (r.onsuccess) r.onsuccess({ target: r }); }); return r; },
        delete(k) { const r = req(); st.delete(k); later(() => { r.result = undefined; if (r.onsuccess) r.onsuccess({ target: r }); }); return r; },
        openCursor() {
          const r = req(), keys = [...st.keys()].sort();
          let i = 0;
          const step = () => {
            if (i >= keys.length) { r.result = null; if (r.onsuccess) r.onsuccess({ target: r }); return; }
            const k = keys[i];
            if (!st.has(k)) { i++; later(step); return; }
            const cur = { key: k, value: st.get(k), delete() { st.delete(k); }, continue() { i++; later(step); } };
            r.result = cur; if (r.onsuccess) r.onsuccess({ target: r });
          };
          later(step);
          return r;
        },
      });
      setTimeout(() => { if (tx.oncomplete) tx.oncomplete({ target: tx }); }, 0);
      return tx;
    },
  };
  return {
    stores,
    open() {
      const r = req();
      later(() => {
        r.result = db;
        if (r.onupgradeneeded) r.onupgradeneeded({ target: r });
        if (r.onsuccess) r.onsuccess({ target: r });
      });
      return r;
    },
  };
}

function sessionContext() {
  const idb = fakeIndexedDB();
  const ctx = vm.createContext({
    indexedDB: idb, queueMicrotask, setTimeout, clearTimeout, console, Set, Map, Promise,
    TAB_VIEW_KEY: 'camview.tabsView.v1',
    tabsReady: true, failedTabPayloads: [],
    tabSet: { activeId: 'a', active: null, items: [] },
    captureTab() {}, tabTitle: t => t.title,
  });
  vm.runInContext(load('session-index.js'), ctx, { filename: 'session-index.js' });
  vm.runInContext(load('app-session.js'), ctx, { filename: 'app-session.js' });
  return { ctx, idb };
}

const gerberSource = (name, text) => ({ kind: 'gerber', name, entries: [{ name, text }] });
const readyTab = (id, text) => ({
  id, title: id + '.gbr', restoreState: 'ready', panelDesigns: [],
  primary: { model: { items: [] }, source: gerberSource(id + '.gbr', text), schSource: null, files: {} },
  comparison: { model: null, source: null, files: {} },
});

test('saveSession writes a small index and one record per tab, and sweeps stale ones', async () => {
  const { ctx, idb } = sessionContext();
  const big = 'G04 ' + 'X'.repeat(200000) + '*';
  // Pre-existing records: one for a pending tab whose files were never read back
  // (must be left untouched) and one orphan from a closed tab (must be swept).
  const pendingPayload = { id: 'b', title: 'b.gbr', primary: { source: gerberSource('b.gbr', 'B'.repeat(50000)), sch: null }, comparison: null, panelDesigns: [] };
  idb.stores.set('session', new Map([['tab:b', pendingPayload], ['tab:gone', { id: 'gone' }]]));
  ctx.tabSet.items = [
    readyTab('a', big),
    { id: 'b', title: 'b.gbr', restoreState: 'pending', _saved: SI.summarize(pendingPayload), primary: { files: {} }, comparison: { files: {} } },
  ];
  vm.runInContext('saveSession()', ctx);
  await vm.runInContext('sessionWrite', ctx);

  const store = idb.stores.get('session');
  const index = store.get('tabs');
  assert.equal(index.v, SI.VERSION);
  assert.equal(index.active, 'a');
  assert.deepEqual([...index.tabs].map(e => e.key), ['tab:a', 'tab:b']);
  assert.equal(index.tabs[0].primary.source.name, 'a.gbr');
  assert.ok(!JSON.stringify(index).includes('XXXX'), 'index has no file text');
  assert.ok(JSON.stringify(index).length < 1000, 'index is small next to the files');

  const a = store.get('tab:a');
  assert.equal(a.primary.source.entries[0].text, big, 'tab record holds the file text');
  assert.equal(store.get('tab:b'), pendingPayload, 'unread pending tab record kept as-is');
  assert.equal(store.has('tab:gone'), false, 'stale record swept');
});

test('loadSavedPayload reads the tab record on demand and leaves the record alone on failure', async () => {
  const { ctx, idb } = sessionContext();
  const full = { id: 'a', title: 'a.gbr', primary: { source: gerberSource('a.gbr', 'hello'), sch: null }, comparison: null, panelDesigns: [] };
  idb.stores.set('session', new Map([['tab:a', full], ['tabs', SI.indexRecord('a', [SI.summarize(full)])]]));
  const rec = { id: 'a', _saved: SI.summarize(full) };
  ctx.rec = rec;
  const got = await vm.runInContext('loadSavedPayload(rec)', ctx);
  assert.equal(got, full);
  assert.equal(rec._saved, full);
  assert.equal(rec._saved.primary.source.entries[0].text, 'hello');
  assert.equal(await vm.runInContext('loadSavedPayload(rec)', ctx), full, 'second call is a no-op');

  const missing = { id: 'x', _saved: { id: 'x', title: 'x', primary: { source: { name: 'x.gbr' } }, key: 'tab:x' } };
  ctx.missing = missing;
  await assert.rejects(() => vm.runInContext('loadSavedPayload(missing)', ctx), /missing/);
  assert.ok(missing._saved.key, 'summary stays a summary when the record cannot be read');
});

test('clearSession deletes the index, the v0 copy and every per-tab record', async () => {
  const { ctx, idb } = sessionContext();
  idb.stores.set('session', new Map([
    ['tabs', SI.indexRecord('a', [])], ['designs', { primary: {} }], ['tab:a', {}], ['tab:b', {}],
  ]));
  ctx.sessionWrite = Promise.resolve();
  await vm.runInContext('clearSession()', ctx);
  assert.deepEqual([...idb.stores.get('session').keys()], []);
});
