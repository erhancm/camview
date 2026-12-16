/* CAMView — Gerber (RS-274X/X2) and Excellon parser.
 *
 * Pure data in / data out: no DOM, no network. Loaded as a classic script in
 * the browser (window.Gerber) and via require() in the Node tests.
 *
 * The parser follows the rule that one unknown or unsupported command must not
 * discard the rest of the image: it warns, skips, and keeps going.
 */
(function (root, factory) {
  const req = n => (typeof require === 'function' ? require(n) : null);
  const api = factory(
    root.GerberUtil || req('./gerber-util.js'),
    root.GerberParse || req('./gerber-parse.js'),
    root.GerberNets || req('./gerber-nets.js')
  );
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Gerber = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (GerberUtil, GerberParse, GerberNets) {
  'use strict';
  const {
    bboxOf, classifyFile, evalExpr, friendlyName, layerFromFilename, layerFromFunction, tokens, unionBB
  } = GerberUtil;
  const { fileKind, isExcellon, isGerber, isJob, MAX_ITEMS, parseExcellon, parseGerber, parseJob } = GerberParse;
  const { deriveNets, netsDelta, applyNetsDelta } = GerberNets;

  // ---------- design builder ----------
  // Parts from Gerber X3 component layers: one per ComponentMain flash. rot is
  // the common placement rotation (degrees counter-clockwise seen from the top,
  // the footprint's board angle as KiCad's position file gives it). X3 measures
  // a bottom part from a footprint mirrored about the Y axis, KiCad about the X
  // axis: the two differ by 180°. The layer's other objects of that refdes
  // (courtyard, outline, pins) become the part's items.
  function componentParts(items, layers, warn) {
    const parts = {};
    for (const it of items) {
      const q = it.place, l = layers[it.L];
      if (!q || !l || l.type !== 'COMPONENT') continue;
      const ref = q.C;
      if (parts[ref]) { warn('Component ' + ref + ' placed twice in the component layers; the second is ignored.'); continue; }
      const bottom = l.side === 'bottom', crot = Number.isFinite(+q.CRot) ? +q.CRot : 0;
      const attrs = {};
      for (const [k, v] of Object.entries(q)) if (/^C[A-Z]/.test(k) && k !== 'CRot') attrs[k.slice(1)] = v;
      if (q.CVal !== undefined) attrs.Value = q.CVal;
      parts[ref] = { ref, ptype: q.CVal || q.CFtp || '', decal: q.CFtp || '', x: q.x, y: q.y, ori: crot, mir: bottom,
        rot: (((bottom ? crot - 180 : crot) % 360) + 360) % 360, glue: '', attrs, items: [], pins: [], bb: null };
    }
    for (const it of items) {
      const l = layers[it.L];
      if (!it.comp || !l || l.type !== 'COMPONENT' || !parts[it.comp]) continue;
      const p = parts[it.comp];
      it.part = it.comp; p.items.push(it); p.bb = unionBB([p.bb, it.bb]);
    }
    return parts;
  }

  function buildDesign(entries, opts = {}) {
    const warnings = [];
    // Optional progress report: report(done, total, file) is called with the
    // number of layer files already parsed, so a worker can show a progress bar.
    const report = typeof opts.onProgress === 'function' ? opts.onProgress : null;
    const warn = m => { if (warnings.length < 60 && !warnings.includes(m)) warnings.push(m); };
    const files = [];
    // Position of each file in `entries`: two loose files can share a name
    // (a folder drop of a/top.gbr and b/top.gbr), so a layer's sources are
    // also kept by position, which is what a layer delete removes.
    const srcIdx = new Map();
    let job = { map: {}, warnings: [] };

    for (let ei = 0; ei < entries.length; ei++) {
      const e = entries[ei];
      if (!e || typeof e.text !== 'string') continue;
      srcIdx.set(e, ei);
      if (isJob(e.name, e.text)) {
        const j = parseJob(e.text);
        Object.assign(job.map, j.map);
        if (j.project) job.project = j.project;
        job.warnings.forEach(warn);
      } else files.push(e);
    }

    const parsed = [];
    let itemTotal = 0;
    const maxItems = opts && opts.maxItems > 0 ? opts.maxItems : MAX_ITEMS;
    // The parser caps one file; a package of several big files must also stay
    // inside the same budget, or ten of them would still exhaust the tab.
    const addItems = n => {
      itemTotal += n;
      if (itemTotal > maxItems) throw new Error('This selection would draw more than ' + maxItems.toLocaleString('en-US') + ' objects across its files. CAMView stopped there instead of running out of memory.');
    };
    for (let fi = 0; fi < files.length; fi++) {
      const f = files[fi];
      if (report) report(fi, files.length, f.name);
      const kind = fileKind(f.name, f.text);
      if (kind === 'excellon') {
        // The filename is only the fallback: the file's own X2 attributes
        // (TF.FileFunction, TA.AperFunction) say what kind of drill file it is
        // and which holes are plated.
        const guess = classifyFile(f.name, null, null);
        const drill = parseExcellon(f.text, f.name, guess.plated !== false, { maxItems });
        const info = classifyFile(f.name, drill.attrs, null, null);
        if (drill.items.length) { parsed.push({ name: f.name, src: srcIdx.get(f), kind: 'drill', info: Object.assign({}, info, { kind: 'drill' }), items: drill.items, warnings: drill.warnings }); addItems(drill.items.length); }
        else warn(f.name + ': no drill hits found.');
      } else if (kind === 'gerber') {
        const g = parseGerber(f.text, f.name, { maxItems });
        if (!g.items.length) { warn(f.name + ': no drawable objects.'); continue; }
        const base = f.name.replace(/\\/g, '/').split('/').pop().toLowerCase();
        let info = classifyFile(f.name, g.attrs, job.map[base] || job.map[f.name.replace(/\\/g, '/').toLowerCase()], f.text);
        // Some X2 files only carry the layer role on the aperture (TA), not on
        // the file (TF). The Profile aperture function is an outline.
        if (info.kind === 'other' && g.aperFunctions.some(fn => /^profile/i.test(fn))) info = Object.assign({}, info, { kind: 'outline' });
        if (info.kind === 'drill') {
          // Gerber drill files are ordinary flashes/strokes; retag them.
          for (const it of g.items) {
            it.cls = 'drill';
            it.drill = it.t === 'circ' ? it.r * 2 : (it.w || 0);
            it.plated = info.plated !== false;
            if (it.fill === undefined) it.fill = false;
          }
        }
        parsed.push({ name: f.name, src: srcIdx.get(f), kind: info.kind, info, items: g.items, attrs: g.attrs, warnings: g.warnings });
        addItems(g.items.length);
      } else if (kind === 'other') {
        // Non-image files in a fab package (IPC-2581, readme, PDF) are ignored.
        if (/\.(gbr|ger|gtl|gbl|gts|gbs|gto|gbo|gtp|gbp|gko|gm\d|pho|art|gdo|drl|drd|xln|exc|nc|ncd|tap|npt)$/i.test(f.name || '')) warn(f.name + ': not recognised as Gerber or Excellon.');
      }
    }

    if (report) report(files.length, files.length, '');
    if (!parsed.length) throw new Error('No Gerber or Excellon files found in this selection.');
    // A lone, unnamed .gbr is usually the copper image; do not hide it as a
    // documentation layer just because the filename has no layer keywords.
    if (!parsed.some(f => f.kind === 'copper')) {
      const candidate = parsed.find(f => f.kind === 'other' && f.items.length);
      if (candidate) { candidate.kind = 'copper'; candidate.info.side = 'top'; }
    }

    // group and number copper layers (top, inner ascending, bottom)
    const copper = parsed.filter(f => f.kind === 'copper');
    copper.sort((a, b) => (a.info.order || 0) - (b.info.order || 0) || String(a.name).localeCompare(String(b.name)));
    if (copper.length) {
      if (copper.length === 1) { copper[0].info.side = copper[0].info.side || 'top'; }
      else {
        if (copper[0].info.side !== 'top') copper[0].info.side = 'top';
        if (copper[copper.length - 1].info.side !== 'bottom') copper[copper.length - 1].info.side = 'bottom';
      }
      copper.forEach((f, i) => {
        f.layerNum = i + 1;
        f.info.side = i === 0 && copper.length > 1 ? 'top' : i === copper.length - 1 && copper.length > 1 ? 'bottom' : (copper.length === 1 ? 'top' : 'inner');
        f.info.innerIndex = f.info.side === 'inner' ? i : 0;
      });
    }

    const maxLayer = copper.length;
    const layers = {}, items = [], nets = {};
    // Which source file(s) each layer comes from, so the app can remove a
    // layer by rebuilding the set without those files.
    const layerSources = {}, layerSourceIdx = {};
    function sourceOf(L, f) {
      const key = String(L), list = layerSources[key] || (layerSources[key] = []);
      if (f.name && !list.includes(f.name)) list.push(f.name);
      const at = layerSourceIdx[key] || (layerSourceIdx[key] = []);
      if (Number.isInteger(f.src) && !at.includes(f.src)) at.push(f.src);
    }
    const pseudo = { BOARD: { num: 'BOARD', name: 'Board outline', pseudo: true }, DRILL: { num: 'DRILL', name: 'Drill holes', pseudo: true } };
    function addLayer(l) { layers[l.num] = Object.assign({ assoc: {} }, l); return layers[l.num]; }
    function emit(it, L) {
      it.L = L;
      it.bb = bboxOf(it);
      items.push(it);
      if (it.net) (nets[it.net] || (nets[it.net] = { name: it.net, pins: new Set(), bb: null })).bb = unionBB([nets[it.net].bb, it.bb]);
    }

    for (const f of parsed) {
      f.warnings.forEach(w => warn(f.name + ': ' + w));
      if (f.kind === 'copper') {
        const side = f.info.side;
        addLayer({ num: f.layerNum, name: friendlyName({ kind: 'copper', side }, f.info.innerIndex || ''), type: 'ROUTING', copper: true, side });
        sourceOf(f.layerNum, f);
        for (const it of f.items) emit(it, f.layerNum);
      } else if (f.kind === 'outline') {
        sourceOf('BOARD', f);
        for (const it of f.items) { it.cls = 'board'; emit(it, 'BOARD'); }
      } else if (f.kind === 'drill') {
        sourceOf('DRILL', f);
        for (const it of f.items) { it.cls = 'drill'; emit(it, 'DRILL'); }
      } else if (f.kind === 'mask' || f.kind === 'silk' || f.kind === 'paste' || f.kind === 'assembly' || f.kind === 'component' || f.kind === 'other') {
        const type = f.kind === 'mask' ? 'SOLDER_MASK' : f.kind === 'silk' ? 'SILK_SCREEN' : f.kind === 'paste' ? 'PASTE_MASK' : f.kind === 'assembly' ? 'ASSEMBLY' : f.kind === 'component' ? 'COMPONENT' : 'DOCUMENT';
        const side = f.info.side || (/(^|[\/_.-])b(ot|ottom)?[-_.]/.test(f.name.toLowerCase()) ? 'bottom' : 'top');
        const num = 101 + Object.keys(layers).filter(n => +n >= 101).length;
        addLayer({ num, name: friendlyName(Object.assign({}, f.info, { kind: f.kind, side }), ''), type, side, copper: false, synthetic: true });
        sourceOf(num, f);
        for (const it of f.items) { if (it.cls === 'trace' || it.cls === 'pad' || it.cls === 'via' || it.cls === 'copper') it.cls = 'line'; emit(it, num); }
      }
    }

    if (!items.length) throw new Error('No drawable Gerber objects found.');

    // side map + top/bottom association, like the PADS and ODB++ models
    const flipMap = {};
    for (let k = 1; k <= maxLayer; k++) flipMap[k] = maxLayer + 1 - k;
    const pairs = {};
    for (const l of Object.values(layers)) if (!l.copper && l.side) (pairs[l.type] || (pairs[l.type] = {}))[l.side] = l.num;
    for (const p of Object.values(pairs)) if (p.top && p.bottom) { flipMap[p.top] = p.bottom; flipMap[p.bottom] = p.top; }

    Object.assign(layers, pseudo);
    const board = items.filter(it => it.L === 'BOARD');
    // Prefer the profile, then the copper extents: a fab/document drawing can
    // carry a title block far outside the board and must not set the zoom.
    const copperItems = items.filter(it => layers[it.L] && layers[it.L].copper);
    const bb = unionBB((board.length ? board : copperItems.length ? copperItems : items).map(it => it.bb));
    const allBB = unionBB(items.map(it => it.bb));
    if (!bb || !bb.every(Number.isFinite)) throw new Error('Gerber geometry has no finite bounds.');

    const parts = componentParts(items, layers, warn);
    const model = {
      R: { header: 'Gerber', units: 1, maxLayer },
      gerberDesign: true,
      items, layers, parts, nets, pinNet: {},
      maxLayer, units: 1, unit: 'mm',
      flipMap, bb, allBB, layerSources, layerSourceIdx, sourceCount: entries.length,
      warnings,
      files: parsed.map(f => f.name),
      project: job.project || opts.project || '',
    };
    // Without X2 net attributes, work the nets out from the copper itself. A
    // caller that wants a big board on screen first can pass connectivity:false:
    // the model is marked pending and deriveNets() is run later (by the worker).
    if (!items.some(it => it.net && layers[it.L] && layers[it.L].copper)) {
      if (opts.connectivity === false) model.connectivityPending = true;
      else {
        try { deriveNets(model); } catch (e) { warn('Could not work out the copper connectivity: ' + ((e && e.message) || e)); }
      }
    }
    return model;
  }

  // The source files behind one or more layers of a built design. A Gerber
  // layer comes from file content, so removing it is removing its files from
  // the set and building again. Designs from other formats have no map.
  function sourcesForLayers(model, layerNums) {
    const out = [];
    if (!model || !model.layerSources) return out;
    for (const num of layerNums) for (const name of model.layerSources[String(num)] || []) if (!out.includes(name)) out.push(name);
    return out;
  }
  // The entries left after removing the files behind these layers.
  function withoutLayers(entries, model, layerNums) {
    // By position when the entries are the ones the model was built from, so a
    // file that shares its name with one in another folder stays.
    if (model && model.layerSourceIdx && model.sourceCount === entries.length) {
      const at = new Set();
      for (const num of layerNums) for (const i of model.layerSourceIdx[String(num)] || []) at.add(i);
      return entries.filter((e, i) => !at.has(i));
    }
    const drop = new Set(sourcesForLayers(model, layerNums));
    return entries.filter(e => !drop.has(e.name));
  }

  return {
    parseGerber, parseExcellon, parseJob, buildDesign, deriveNets, netsDelta, applyNetsDelta, tokens, MAX_ITEMS,
    fileKind, isGerber, isExcellon, isJob,
    classifyFile, layerFromFilename, layerFromFunction,
    evalExpr, bboxOf, unionBB,
    sourcesForLayers, withoutLayers,
  };
});
