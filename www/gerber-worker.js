// Builds a Gerber design off the page's thread, so opening a large set does not
// freeze panning, zooming or the UI. app-open.js runs a small pool of these, one job
// at a time each; the progress messages let the page show which file is being
// parsed and the nets messages let it finish the copper connectivity after the
// board is already on screen. The page passes its gerber.js version as the query;
// gerber.js and its parts (gerber-*.js) share that one ?v= tag in index.html.
importScripts(...['gerber-util.js', 'gerber-transform.js', 'gerber-excellon.js', 'gerber-job.js', 'gerber-macro.js', 'gerber-aperture.js', 'gerber-parse.js', 'gerber-nets.js', 'nets-cache.js', 'gerber.js'].map(f => f + self.location.search));

// ---------- connectivity cache ----------
// Working out the copper connectivity is the slow part of a dense board and
// its result depends only on the files and on this code, so it is kept in the
// browser's IndexedDB, keyed by a hash of both, and reused the next time the
// same files are opened (a session restore reopens every tab). Any failure
// here just means the nets are worked out again.
const NETS_DB = 'camview-nets', NETS_STORE = 'nets';
function netsDb() {
  return new Promise((ok, ko) => {
    if (typeof indexedDB === 'undefined') { ko(new Error('no IndexedDB')); return; }
    const open = indexedDB.open(NETS_DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(NETS_STORE);
    open.onerror = () => ko(open.error);
    open.onsuccess = () => ok(open.result);
  });
}
function netsTx(mode, fn) {
  return netsDb().then(db => new Promise((ok, ko) => {
    const tx = db.transaction(NETS_STORE, mode), req = fn(tx.objectStore(NETS_STORE));
    tx.oncomplete = () => { db.close(); ok(req && req.result); };
    tx.onerror = tx.onabort = () => { db.close(); ko(tx.error); };
  }));
}
async function netsKey(entries) {
  if (!self.crypto || !crypto.subtle) return null;
  const enc = new TextEncoder();
  const parts = await Promise.all(entries.map(e => crypto.subtle.digest('SHA-256', enc.encode(String(e && e.text)))));
  const head = enc.encode(JSON.stringify([self.location.search, entries.map(e => String(e && e.name))]));
  const all = new Uint8Array(head.length + 32 * parts.length);
  all.set(head);
  parts.forEach((h, i) => all.set(new Uint8Array(h), head.length + 32 * i));
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', all));
  return Array.from(h, b => b.toString(16).padStart(2, '0')).join('');
}
async function cachedNets(key) {
  if (!key) return null;
  try {
    const rec = await netsTx('readonly', st => st.get(key));
    if (!rec || !rec.delta) return null;
    // Bump age in a tiny side record; rewriting the delta just for t can move
    // tens of MB on every cache hit.
    netsTx('readwrite', st => st.put({ t: Date.now() }, NetsCache.touchKey(key))).catch(() => {});
    return rec.delta;
  } catch (e) { return null; }
}
function keepNets(key, delta) {
  if (!key) return;
  const bytes = NetsCache.deltaBytes(delta);
  if (!NetsCache.canKeep(bytes)) return; // too big on its own to cache
  const write = clearFirst => netsTx('readwrite', st => {
    if (clearFirst) st.clear();
    st.put({ t: Date.now(), bytes, delta }, key);
    if (clearFirst) return null;
    // keep the most recently used boards under the count and byte budgets
    const entries = [];
    const cur = st.openCursor();
    cur.onsuccess = () => {
      const c = cur.result;
      if (c) { entries.push({ key: c.key, value: c.value }); c.continue(); return; }
      for (const k of NetsCache.evictKeys(NetsCache.entriesFromRecords(entries), key, bytes)) {
        st.delete(k);
        st.delete(NetsCache.touchKey(k));
      }
    };
    return null;
  });
  write(false).catch(() => {
    // Quota is shared with other app data: drop the cache and retry once with
    // only this board. If that fails too the nets are just worked out again.
    return write(true).catch(e => console.warn('Could not keep the copper connectivity:', e));
  });
}

function postNetsDelta(id, delta) {
  self.postMessage({ id, netsDelta: delta }, NetsCache.deltaTransfer(delta));
}
self.onmessage = async e => {
  const { id, entries, deferNets } = e.data;
  let model;
  try {
    model = Gerber.buildDesign(entries, {
      onProgress: (done, total, file) => self.postMessage({ id, progress: { done, total, file } }),
      connectivity: false,
    });
  } catch (err) {
    self.postMessage({ id, error: (err && err.message) || String(err) });
    return;
  }
  if (!model.connectivityPending) { self.postMessage({ id, model }); return; }
  if (!deferNets) {
    let key = null;
    try {
      key = await netsKey(entries);
      const delta = await cachedNets(key);
      if (delta) Gerber.applyNetsDelta(model, delta);
    } catch (err) { /* worked out below */ }
    if (model.connectivityPending) {
      try { Gerber.deriveNets(model); keepNets(key, Gerber.netsDelta(model)); }
      catch (err) { (model.warnings || []).push('Could not work out the copper connectivity: ' + ((err && err.message) || err)); }
      model.connectivityPending = false;
    }
    self.postMessage({ id, model });
    return;
  }
  // Session restore (deferNets): hand the board over before touching the cache.
  // A cache hit still has to be read from IndexedDB, but its delta is applied
  // on the page as compact typed arrays instead of cloning a model carrying a
  // million net objects through structured clone first.
  self.postMessage({ id, model });
  let key = null, cached = null;
  try { key = await netsKey(entries); cached = await cachedNets(key); }
  catch (err) { /* dealt with below */ }
  if (cached) { postNetsDelta(id, cached); return; }
  try {
    self.postMessage({ id, netsStart: true });
    Gerber.deriveNets(model);
    const delta = Gerber.netsDelta(model);
    // the copy is kept: the buffers below are handed to the page and detached
    if (key) keepNets(key, structuredClone(delta));
    postNetsDelta(id, delta);
  } catch (err) {
    self.postMessage({ id, netsError: (err && err.message) || String(err) });
  }
};
