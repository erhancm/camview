'use strict';
// Session store split (www/session-index.js + session-save/boot/restore.js): a small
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
  const stats = { tx: 0, put: 0 };
  let failTx = null;
  const later = (fn) => queueMicrotask(fn);
  const req = () => ({ result: undefined, onsuccess: null, onerror: null });
  const db = {
    createObjectStore(name) { if (!stores.has(name)) stores.set(name, new Map()); return {}; },
    close() {},
    transaction(names) {
      stats.tx++;
      const st = stores.get(Array.isArray(names) ? names[0] : names);
      const tx = { oncomplete: null, onerror: null, onabort: null };
      tx.objectStore = () => ({
        get(k) { const r = req(); later(() => { r.result = st.get(k); if (r.onsuccess) r.onsuccess({ target: r }); }); return r; },
        put(v, k) { stats.put++; const r = req(); st.set(k, v); later(() => { r.result = k; if (r.onsuccess) r.onsuccess({ target: r }); }); return r; },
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
      if (failTx) {
        const err = failTx; failTx = null;
        setTimeout(() => { tx.error = err; if (tx.onerror) tx.onerror({ target: tx }); }, 0);
        return tx;
      }
      setTimeout(() => { if (tx.oncomplete) tx.oncomplete({ target: tx }); }, 0);
      return tx;
    },
  };
  return {
    stores,
    stats,
    failNextTx(err) { failTx = err; },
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

function sessionContext(storeIdb) {
  const idb = storeIdb || fakeIndexedDB();
  const noticeBox = { hidden: true };
  const noticeText = {
    textContent: '', title: '',
    removeAttribute(k) { if (k === 'title') delete this.title; },
  };
  const storage = new Map();
  let failStorage = null;
  let failRead = null;
  const localStorage = {
    getItem(k) { if (failRead) { const e = failRead; failRead = null; throw e; } return storage.has(k) ? storage.get(k) : null; },
    setItem(k, v) { if (failStorage) { const e = failStorage; failStorage = null; throw e; } storage.set(k, String(v)); },
    removeItem: k => { storage.delete(k); },
  };
  const ctx = vm.createContext({
    indexedDB: idb, localStorage, queueMicrotask, setTimeout, clearTimeout, console, Set, Map, Promise,
    TAB_VIEW_KEY: 'camview.tabsView.v1',
    state: { typeVis: { refdes: true }, bg: '#101010', selColor: '#ffcc00' },
    document: {
      getElementById: id => id === 'sessionNotice' ? noticeBox : id === 'sessionNoticeText' ? noticeText : null,
    },
    tabsReady: true, failedTabPayloads: [],
    tabSet: { activeId: 'a', active: null, items: [] },
    captureTab() {}, tabTitle: t => t.title,
  });
  vm.runInContext(load('session-status.js'), ctx, { filename: 'session-status.js' });
  vm.runInContext(load('session-index.js'), ctx, { filename: 'session-index.js' });
  for (const f of ['session-save.js', 'session-boot.js', 'session-restore.js'])
    vm.runInContext(load(f), ctx, { filename: f });
  return { ctx, idb, noticeBox, noticeText, storage, failStorageNext(err) { failStorage = err; }, failReadNext(err) { failRead = err; } };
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

test('signature fingerprints content without copying it and notices edits', () => {
  const full = text => ({ id: 't', title: 't', primary: { source: gerberSource('t.gbr', text), sch: null }, comparison: null, panelDesigns: [] });
  const big = full('G04 ' + 'X'.repeat(200000) + '*');
  const s = SI.signature(big);
  assert.equal(SI.signature(full('G04 ' + 'X'.repeat(200000) + '*')), s, 'same payload, same signature');
  assert.ok(s.length < 600, 'signature is tiny, not a copy of the 200 KB of text');
  assert.ok(!s.includes('XXXX'), 'no file text inside the signature');
  assert.notEqual(SI.signature(full('G04 ' + 'X'.repeat(199999) + '*')), s, 'text length change noticed');
  assert.notEqual(SI.signature(full('Z' + 'X'.repeat(200000) + '*')), s, 'sampled character change noticed');
  // structural changes: new comparison, new panel board, renamed file
  const withCmp = { ...big, comparison: { source: { kind: 'gerber', name: 'c.gbr', entries: [] }, sch: null } };
  assert.notEqual(SI.signature(withCmp), s);
  const withPanel = { ...big, panelDesigns: [{ id: 'd1', source: { kind: 'gerber', name: 'p.gbr', entries: [] } }] };
  assert.notEqual(SI.signature(withPanel), s);
  const renamed = { ...big, primary: { source: gerberSource('other.gbr', 'G04 ' + 'X'.repeat(200000) + '*'), sch: null } };
  assert.notEqual(SI.signature(renamed), s);
  // an ODB++ copper job attached to a PADS layout (a new source object carries it)
  const pads = { id: 'p', primary: { source: { kind: 'pads', name: 'b.asc', text: '{}' }, sch: null } };
  const withOdb = { id: 'p', primary: { source: { ...pads.primary.source, odb: { name: 'job.tgz', files: { 'a': 'Z'.repeat(500) } } }, sch: null } };
  assert.notEqual(SI.signature(withOdb), SI.signature(pads));
});

test('saveSession writes only the tab whose files changed', async () => {
  const { ctx, idb } = sessionContext();
  ctx.tabSet.items = [readyTab('a', 'A'.repeat(40000)), readyTab('b', 'B'.repeat(80000))];
  vm.runInContext('saveSession()', ctx);
  await vm.runInContext('sessionWrite', ctx);
  let store = idb.stores.get('session');
  const a0 = store.get('tab:a'), b0 = store.get('tab:b');
  assert.ok(a0 && b0);

  // an unchanged save puts neither record again
  vm.runInContext('saveSession()', ctx);
  await vm.runInContext('sessionWrite', ctx);
  assert.equal(store.get('tab:a'), a0, 'unchanged tab a not rewritten');
  assert.equal(store.get('tab:b'), b0, 'unchanged tab b not rewritten');

  // editing tab a rewrites a only; tab b's 80 KB record stays the very same object
  ctx.tabSet.items[0].primary.source.entries[0].text = 'A'.repeat(40001);
  vm.runInContext('saveSession()', ctx);
  await vm.runInContext('sessionWrite', ctx);
  assert.equal(store.get('tab:b'), b0, 'other tab with unchanged files left untouched');
  assert.notEqual(store.get('tab:a'), a0, 'changed tab rewritten');
  assert.equal(store.get('tab:a').primary.source.entries[0].text.length, 40001);
  const index = store.get('tabs');
  assert.deepEqual([...index.tabs].map(e => e.key), ['tab:a', 'tab:b']);

  // closing a tab sweeps its record, and its signature is forgotten so the id can be reused
  ctx.tabSet.items = [ctx.tabSet.items[0]];
  vm.runInContext('saveSession()', ctx);
  await vm.runInContext('sessionWrite', ctx);
  assert.equal(store.has('tab:b'), false);
  assert.equal(vm.runInContext('sessionWritten.size', ctx), 1);

  // clearSession empties the signatures: the next save writes the record again
  ctx.sessionWrite = Promise.resolve();
  await vm.runInContext('clearSession()', ctx);
  assert.equal(vm.runInContext('sessionWritten.size', ctx), 0);
  vm.runInContext('saveSession()', ctx);
  await vm.runInContext('sessionWrite', ctx);
  assert.equal(store.has('tab:a'), true, 'record written again after clearing');
});

test('a reload seeds signatures so the first save leaves restored tabs alone', async () => {
  const { ctx: first, idb } = sessionContext();
  first.tabSet.items = [readyTab('a', 'A'.repeat(40000)), readyTab('b', 'B'.repeat(80000))];
  vm.runInContext('saveSession()', first);
  await vm.runInContext('sessionWrite', first);
  const store = idb.stores.get('session');
  const a0 = store.get('tab:a'), b0 = store.get('tab:b');

  // a fresh page: empty signature map, same browser storage
  const { ctx } = sessionContext(idb);
  const restored = tab => {
    const rec = { id: tab.id, _saved: { ...SI.summarize(tab), key: 'tab:' + tab.id } };
    ctx.rec = rec;
    return vm.runInContext('loadSavedPayload(rec)', ctx).then(full => {
      // the live tab after restore: same files, now ready to be saved again
      ctx.tabSet.items.push({
        id: full.id, title: full.title, restoreState: 'ready', panelDesigns: [],
        primary: { model: { items: [] }, source: full.primary.source, schSource: null, files: {} },
        comparison: { model: null, source: null, files: {} },
      });
    });
  };
  await restored(a0); await restored(b0);
  ctx.tabSet.items.reverse(); // restored index order may differ
  ctx.tabSet.items.sort((x, y) => x.id.localeCompare(y.id));
  assert.equal(vm.runInContext('sessionWritten.size', ctx), 2);
  vm.runInContext('saveSession()', ctx);
  await vm.runInContext('sessionWrite', ctx);
  assert.equal(store.get('tab:a'), a0, 'restored tab a left alone on the first save');
  assert.equal(store.get('tab:b'), b0, 'restored tab b left alone on the first save');

  // editing one restored tab rewrites only that record
  ctx.tabSet.items[0].primary.source.entries[0].text = 'A'.repeat(40001);
  vm.runInContext('saveSession()', ctx);
  await vm.runInContext('sessionWrite', ctx);
  assert.notEqual(store.get('tab:a'), a0, 'edited restored tab rewritten');
  assert.equal(store.get('tab:b'), b0, 'other restored tab still untouched');
});

test('an idle session save does no IndexedDB work and skips the unchanged index', async () => {
  const { ctx, idb } = sessionContext();
  ctx.tabSet.items = [readyTab('a', 'A'.repeat(40000)), readyTab('b', 'B'.repeat(80000))];
  vm.runInContext('saveSession()', ctx);
  await vm.runInContext('sessionWrite', ctx);
  const store = idb.stores.get('session');
  const index0 = store.get('tabs'), a0 = store.get('tab:a'), b0 = store.get('tab:b');

  idb.stats.tx = 0; idb.stats.put = 0;
  vm.runInContext('saveSession()', ctx);
  await vm.runInContext('sessionWrite', ctx);
  assert.equal(idb.stats.tx, 0, 'idle save opens no transaction');
  assert.equal(idb.stats.put, 0, 'idle save puts nothing');
  assert.equal(store.get('tabs'), index0);

  // editing a tab rewrites that record, but the unchanged index is not put again
  ctx.tabSet.items[0].primary.source.entries[0].text = 'A'.repeat(40001);
  vm.runInContext('saveSession()', ctx);
  await vm.runInContext('sessionWrite', ctx);
  assert.equal(idb.stats.tx, 1);
  assert.equal(idb.stats.put, 1);
  assert.equal(store.get('tabs'), index0, 'same index object, not rewritten');
  assert.equal(store.get('tab:b'), b0);
  assert.notEqual(store.get('tab:a'), a0);

  // index-only changes are written: switching the active tab, renaming a tab
  ctx.tabSet.activeId = 'b';
  vm.runInContext('saveSession()', ctx);
  await vm.runInContext('sessionWrite', ctx);
  const index1 = store.get('tabs');
  assert.notEqual(index1, index0);
  assert.equal(index1.active, 'b');
  idb.stats.put = 0;
  ctx.tabSet.items[0].title = 'renamed.gbr';
  vm.runInContext('saveSession()', ctx);
  await vm.runInContext('sessionWrite', ctx);
  assert.equal(idb.stats.put, 2, 'title change writes the tab record and the index');
  assert.equal(store.get('tabs').tabs[0].title, 'renamed.gbr');
});

test('a reload remembers the saved index signature for the first save', async () => {
  const { ctx: first, idb } = sessionContext();
  first.tabSet.items = [readyTab('a', 'A'.repeat(40000)), readyTab('b', 'B'.repeat(80000))];
  vm.runInContext('saveSession()', first);
  await vm.runInContext('sessionWrite', first);
  const store = idb.stores.get('session');
  const index0 = store.get('tabs'), a0 = store.get('tab:a'), b0 = store.get('tab:b');

  const { ctx } = sessionContext(idb);
  ctx.savedIndex = index0;
  vm.runInContext('noteSavedIndex(savedIndex)', ctx);
  const restored = tab => {
    const rec = { id: tab.id, _saved: { ...SI.summarize(tab), key: 'tab:' + tab.id } };
    ctx.rec = rec;
    return vm.runInContext('loadSavedPayload(rec)', ctx).then(full => {
      ctx.tabSet.items.push({
        id: full.id, title: full.title, restoreState: 'ready', panelDesigns: [],
        primary: { model: { items: [] }, source: full.primary.source, schSource: null, files: {} },
        comparison: { model: null, source: null, files: {} },
      });
    });
  };
  await restored(a0); await restored(b0);
  idb.stats.tx = 0; idb.stats.put = 0;
  vm.runInContext('saveSession()', ctx);
  await vm.runInContext('sessionWrite', ctx);
  assert.equal(idb.stats.tx, 0, 'first save after reload does no IndexedDB work');
  assert.equal(store.get('tabs'), index0);
});

test('sessionStorageReason: a quota failure reads as full storage, anything else as unavailable', () => {
  const { ctx } = sessionContext();
  const reason = (err) => { ctx.err = err; return vm.runInContext('sessionStorageReason(err)', ctx); };
  const quota = new Error('The quota has been exceeded.');
  quota.name = 'QuotaExceededError';
  assert.equal(reason(quota), 'storage is full');
  assert.equal(reason(new Error('quota exceeded')), 'storage is full');
  assert.equal(reason(new Error('disk went away')), 'storage is unavailable');
  assert.equal(reason(null), 'storage is unavailable');
});

test('a refused session save shows the storage warning, and a later success clears it', async () => {
  const { ctx, idb, noticeBox, noticeText } = sessionContext();
  ctx.tabSet.items = [readyTab('a', 'G04 first*')];
  const err = new Error('The quota has been exceeded.');
  err.name = 'QuotaExceededError';
  idb.failNextTx(err);
  vm.runInContext('saveSession()', ctx);
  await vm.runInContext('sessionWrite', ctx);
  assert.equal(noticeBox.hidden, false, 'warning is shown');
  assert.match(noticeText.textContent, /not saved in this browser: storage is full/);
  assert.match(noticeText.textContent, /reload will not restore them/);
  assert.match(noticeText.title, /Export the board/);

  // Changing the design retries the write; success takes the warning away.
  ctx.tabSet.items = [readyTab('a', 'G04 second*')];
  vm.runInContext('saveSession()', ctx);
  await vm.runInContext('sessionWrite', ctx);
  assert.equal(noticeBox.hidden, true, 'warning cleared after a good save');
  assert.equal(noticeText.textContent, '');
  assert.equal(noticeText.title, undefined);
  assert.equal(idb.stores.get('session').get('tab:a').primary.source.entries[0].text, 'G04 second*');
});

test('a refused view-settings save shows the storage warning, and a later success clears it', async () => {
  const { ctx, idb, noticeBox, noticeText, storage, failStorageNext } = sessionContext();
  ctx.tabSet.items = [{ id: 'a', title: 'a.gbr', viewCfg: { zoom: 2, side: 'top' } }];
  const err = new Error('The quota has been exceeded.');
  err.name = 'QuotaExceededError';
  failStorageNext(err);
  vm.runInContext('saveSessionView()', ctx);
  assert.equal(noticeBox.hidden, false, 'warning is shown');
  assert.match(noticeText.textContent, /View settings not saved in this browser: storage is full/);
  assert.match(noticeText.textContent, /reload will restore the designs but not zoom, layer visibility or colours/);
  assert.match(noticeText.title, /reloading the page will reset the view/);
  assert.equal(storage.has('camview.tabsView.v1'), false, 'nothing partially written');

  // A successful design save must not hide the still-failing view-setting warning.
  ctx.tabSet.items = [Object.assign(readyTab('a', 'G04 ok*'), { viewCfg: { zoom: 2, side: 'top' } })];
  vm.runInContext('saveSession()', ctx);
  await vm.runInContext('sessionWrite', ctx);
  assert.equal(noticeBox.hidden, false, 'design save success keeps the view warning');
  assert.match(noticeText.textContent, /View settings not saved/);

  vm.runInContext('saveSessionView()', ctx);
  assert.equal(noticeBox.hidden, true, 'warning cleared after the views are kept');
  assert.equal(noticeText.textContent, '');
  assert.match(storage.get('camview.tabsView.v1'), /"zoom":2/);
});

test('a failed session save is retried on the next change', async () => {
  const { ctx, idb } = sessionContext();
  ctx.tabSet.items = [readyTab('a', 'G04 first*')];
  vm.runInContext('saveSession()', ctx);
  await vm.runInContext('sessionWrite', ctx);
  assert.ok(idb.stores.get('session').get('tab:a'));

  const err = new Error('quota'); err.name = 'QuotaExceededError';
  idb.failNextTx(err);
  ctx.tabSet.items = [readyTab('a', 'G04 second*')];
  vm.runInContext('saveSession()', ctx);
  await vm.runInContext('sessionWrite', ctx);

  ctx.tabSet.items = [readyTab('a', 'G04 second*')];
  vm.runInContext('saveSession()', ctx);
  await vm.runInContext('sessionWrite', ctx);
  assert.equal(idb.stores.get('session').get('tab:a').primary.source.entries[0].text, 'G04 second*');
});

test('a session that cannot be read names the read failure, not a save failure', () => {
  const { ctx, noticeBox, noticeText } = sessionContext();
  ctx.err = new Error('disk went away');
  vm.runInContext("setSessionStorageNotice('read', err)", ctx);
  assert.equal(noticeBox.hidden, false);
  assert.match(noticeText.textContent, /could not be read from this browser/);
  assert.match(noticeText.textContent, /storage is unavailable/);
  vm.runInContext('setSessionStorageNotice(null)', ctx);
  assert.equal(noticeBox.hidden, true);
});

test('a refused preference save shows the settings warning once, and recovers per key', () => {
  const { ctx, noticeBox, noticeText, storage, failStorageNext } = sessionContext();
  const err = new Error('The quota has been exceeded.'); err.name = 'QuotaExceededError';
  failStorageNext(err);
  const saved = vm.runInContext("savePrefSetting('camview.ribbon.v1', '{\"tab\":\"tools\"}')", ctx);
  assert.equal(saved, false);
  assert.equal(noticeBox.hidden, false, 'warning is shown');
  assert.match(noticeText.textContent, /Settings not saved in this browser: storage is full/);
  assert.match(noticeText.textContent, /apply now but will reset on reload/);
  assert.match(noticeText.title, /preferences could not be kept/);
  assert.equal(storage.has('camview.ribbon.v1'), false, 'nothing written');

  // A successful save of a different key does not clear the failed key's warning.
  assert.equal(vm.runInContext("savePrefSetting('camview.lockRotation.v1', '1')", ctx), true);
  assert.equal(noticeBox.hidden, false, 'unrelated key keeps the warning');

  // Retrying the failed key succeeds and clears the warning.
  assert.equal(vm.runInContext("savePrefSetting('camview.ribbon.v1', '{\"tab\":\"tools\"}')", ctx), true);
  assert.equal(noticeBox.hidden, true);
  assert.equal(noticeText.textContent, '');
  assert.equal(storage.get('camview.ribbon.v1'), '{"tab":"tools"}');
});

test('the design-save warning outranks a preference-save warning, then falls back to it', async () => {
  const { ctx, idb, noticeBox, noticeText, failStorageNext } = sessionContext();
  failStorageNext(new Error('storage off'));
  vm.runInContext("savePrefSetting('camview.3d.v2', '{}')", ctx);
  assert.match(noticeText.textContent, /Settings not saved/);

  ctx.tabSet.items = [readyTab('a', 'G04 first*')];
  idb.failNextTx(new Error('quota'));
  vm.runInContext('saveSession()', ctx);
  await vm.runInContext('sessionWrite', ctx);
  assert.match(noticeText.textContent, /Designs not saved in this browser/);

  // Fixing the design save reveals the still-failing preference save.
  vm.runInContext('saveSession()', ctx);
  await vm.runInContext('sessionWrite', ctx);
  assert.equal(noticeBox.hidden, false);
  assert.match(noticeText.textContent, /Settings not saved in this browser/);
  vm.runInContext('dismissSessionStorageNotice()', ctx);
  assert.equal(noticeBox.hidden, true);
});

test('a damaged saved preference reports that settings could not be read', () => {
  const { ctx, noticeBox, noticeText, storage } = sessionContext();
  assert.equal(vm.runInContext("JSON.stringify(loadPrefSetting('camview.ribbon.v1', {}))", ctx), '{}', 'missing key uses defaults quietly');
  assert.equal(noticeBox.hidden, true, 'nothing to warn about when nothing was saved');

  storage.set('camview.ribbon.v1', '{oops');
  assert.equal(vm.runInContext("JSON.stringify(loadPrefSetting('camview.ribbon.v1', {}))", ctx), '{}');
  assert.equal(noticeBox.hidden, false);
  assert.match(noticeText.textContent, /Saved settings could not be read from this browser/);
  assert.match(noticeText.textContent, /the saved value is damaged/);
  assert.match(noticeText.title, /fall back to defaults/);

  // A good save of that key replaces the damaged value and clears the warning.
  assert.equal(vm.runInContext("savePrefSetting('camview.ribbon.v1', '{\"tab\":\"tools\"}')", ctx), true);
  assert.equal(noticeBox.hidden, true);
});

test('a blocked preference read reports storage unavailable and a design read outranks it', () => {
  const { ctx, noticeBox, noticeText, failReadNext } = sessionContext();
  const err = new Error('storage off'); err.name = 'SecurityError';
  failReadNext(err);
  vm.runInContext("loadPrefSetting('camview.3d.v2', {})", ctx);
  assert.equal(noticeBox.hidden, false);
  assert.match(noticeText.textContent, /Saved settings could not be read/);
  assert.match(noticeText.textContent, /storage is unavailable/);

  ctx.readErr = new Error('disk gone');
  vm.runInContext("setSessionStorageNotice('read', readErr)", ctx);
  assert.match(noticeText.textContent, /Saved designs could not be read/, 'design read failure is more urgent');

  vm.runInContext('dismissSessionStorageNotice()', ctx);
  assert.equal(noticeBox.hidden, true);
});

test('session save/boot/restore modules stay small and load in order', () => {
  const html = load('index.html');
  const order = ['session-save.js', 'session-boot.js', 'session-restore.js'];
  let last = -1;
  for (const f of order) {
    const src = load(f);
    assert.ok(!/['"]use strict['"]\s*;\s*['"]use strict['"]/.test(src), `${f} has one strict header`);
    const at = html.indexOf('<script src="' + f);
    assert.ok(at > 0, `${f} is loaded`);
    assert.ok(at > last, `${f} is loaded after the previous module`);
    last = at;
  }
  assert.ok(!html.includes('app-session.js'), 'old megafile script tag is gone');
  for (const f of order) assert.ok(load(f).split('\n').length < 400, `${f} stays small`);
  assert.ok(last < html.indexOf('<script src="app-boot.js'), 'modules load before boot');
});
