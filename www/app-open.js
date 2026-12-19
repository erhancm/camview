'use strict';
// DOM helpers, file/folder/archive import, Gerber worker pool, openFiles.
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
  $('btnExport').disabled = !variants.primary.model;
  // No design: the panes and the view commands have nothing to act on
  const none = !variants.primary.model;
  if (document.body.classList.contains('noDesign') !== none) { document.body.classList.toggle('noDesign', none); resize(); }
  for (const b of ['btnFit', 'rbZoomIn', 'rbZoomOut', 'btnTop', 'btnBottom', 'btnMeasure', 'btnClear', 'search']) $(b).disabled = none;
  if (none && typeof mobileDrawer === 'function') mobileDrawer('left', false);
  $('variantPanel').hidden = !compared;
  setLabel($('btnCompare'), compared ? 'Replace comparison' : 'Add comparison');
  $('comparisonRow').hidden = $('comparisonTools').hidden = $('variantEditor').hidden = !compared;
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
  for (const l of Object.values(model.layers)) applyDefaultStyle(l, model);
  const saved = loadSavedColors(target);
  // A background tab must not change the shared display preferences (type
  // visibility, background) that belong to the design on screen.
  if (saved) applyColorConfig(saved, model, opts.globalStyle !== false && target === 'primary');
  if (opts.keepStyling && opts.previous) applyStyleConfig(model, modelStyleConfig(opts.previous));
  // Lazy ODB++ DOCUMENT layers: only the ones a saved style shows need items now.
  if (typeof odbMaterializeVisible === 'function') odbMaterializeVisible(model);
  model.byLayer = {};
  for (const it of model.items) (model.byLayer[it.L] || (model.byLayer[it.L] = [])).push(it);
  const under = it => it.cls === 'pourout' || it.cls === 'pour' ? 0 : 1; // pours below traces/pads of the same layer
  for (const list of Object.values(model.byLayer)) list.sort((a, b) => under(a) - under(b));
  for (const it of model.items) {
    it.ot = objType(it);
    const l = model.layers[it.L]; l.tc = l.tc || {}; l.tc[it.ot] = (l.tc[it.ot] || 0) + 1;
  }
  if (typeof odbPrepareCopper === 'function') odbPrepareCopper(model);
  // Keep hidden lazy layers in the layer panel (as an empty list) until shown.
  for (const l of Object.values(model.layers)) {
    if (l.lazy) { l.tc = l.tc || {}; if (!model.byLayer[l.num]) model.byLayer[l.num] = []; }
  }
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
  if (opts.preserveView) requestDraw();
  else { view.rot = 0; fit(); }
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
  const odbRoots = [...new Set(entries.map(e => e.fullPath.replace(/^\//, '').toLowerCase()).flatMap(p => {
    const m = p.match(/^(.*?)matrix\/matrix$/) || p.match(/^(.*?)steps\/[^/]+\//);
    return m ? [m[1]] : [];
  }))];
  const latin = new TextDecoder('latin1');
  for (const e of entries) {
    const p = e.fullPath.replace(/^\//, '').toLowerCase();
    if (odbRoots.some(r => p.startsWith(r) && /^(matrix|steps|symbols|misc|fonts|wheels|input|user|ext)\//.test(p.slice(r.length)))) {
      const file = await new Promise((ok, ko) => e.file(ok, ko));
      if (file.size <= 64 << 20) {
        const data = new Uint8Array(await file.arrayBuffer());
        if (/\.z$/.test(p) && data.length >= 3 && data[0] === 0x1f && data[1] === 0x9d) {
          const key = p.slice(0, -2);
          if (!files.has(key)) files.set(key, latin.decode(Archive.uncompressZ(data)));
        } else files.set(p, latin.decode(data));
      }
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
// ODB++ jobs normally have matrix/matrix; some exports only carry the step
// files (layers/features, eda/data), which the reader can infer a matrix from.
const hasOdbMatrix = files => [...files.keys()].some(p => p.endsWith('matrix/matrix') || /(^|\/)steps\/[^/]+\/(layers\/[^/]+\/features|eda\/data|profile)$/.test(p));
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
  // A damaged sub-archive among several is skipped by Archive.read; keep the
  // list so the import can say which parts are missing (not just the console).
  const skipped = [];
  const files = await Archive.read(new Uint8Array(buf), name, {
    external: libarchiveExtract,
    onSkip: (path, err) => skipped.push(path + ': ' + err.message),
  });
  if (!files.size) throw new Error('The archive is empty.' + (skipped.length ? ' Skipped ' + skipped.join('; ') : ''));
  const out = Archive.asText(files);
  if (skipped.length) out.skipped = skipped;
  return out;
}
// Parts of an archive that could not be read: the design still opens, so say so.
function noteSkipped(name, skipped) {
  if (!skipped || !skipped.length) return;
  alert('Some of ' + (name || 'the archive') + ' could not be read:\n' +
    skipped.slice(0, 12).join('\n') + (skipped.length > 12 ? '\n…' : ''));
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
    try {
      // Listing only: no entry is unpacked here. Archive.collect refuses an
      // archive whose headers promise more than 1 GiB and then reads its
      // files one at a time, so a bomb is stopped before it costs memory.
      tree = await run(archive.getFilesObject());
      return await Archive.collect(tree);
    } catch (e) {
      if (!locked) throw e;
      // libarchive decrypts zip (ZipCrypto, AES) but not RAR or 7z encryption
      const k = Archive.kind(u8);
      throw new Error(k === 'zip' ? 'Wrong password (' + e.message + ').' : 'Encrypted ' + (k || 'archive') + ' files cannot be opened here: unpack it first, or send it as an encrypted zip (' + e.message + ').');
    }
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
  Gerber.applyNetsDelta(model, d);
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
      const warnings = (files.skipped || []).concat(model.warnings);
      for (const w of warnings) console.warn(w);
      if (warnings.length) alert('ODB++ ' + src.name + ':\n' + warnings.join('\n'));
      return true;
    }
    const model = variants[target].model;
    const odb = buildOdb(files, model);
    if (!Object.keys(odb.layers).length) throw new Error('No copper layer features found in the ODB++ job.');
    model.odb = odb; model.odbName = src.name;
    if (variants[target].source) {
      // A new source object (not a field edit) so the session save sees the change.
      variants[target].source = Object.assign({}, variants[target].source, { odb: { name: src.name, files } });
      saveSession();
    }
    odb.warnings.unshift(...(files.skipped || []));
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
    noteSkipped(sourceName, map && map.skipped);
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
    const label = addToDesign ? mergeSetLabel(old.files.layout, all) : (opts.label || sourceName || gerberSetLabel(entries));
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
