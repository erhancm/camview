'use strict';
// Export window: the board or the panel as Gerber + Excellon or ODB++, with the
// layers to include, their file names and a preview. Settings are kept per
// board (same key as the panel settings), in this browser.
const EXPORT_KEY = 'camview-export';
let exportSettingsKey = null, expSet = null, expBusy = false, expMsg = '', expHover = null;

function exportStore() { return (typeof loadPrefSetting === 'function' ? loadPrefSetting(EXPORT_KEY, {}) : {}) || {}; }
function exportSettings() {
  const key = panelDesignKey();
  if (expSet && exportSettingsKey === key) return expSet;
  const own = (exportStore().designs || {})[key], kind = variants.primary.source && variants.primary.source.kind;
  exportSettingsKey = key;
  expSet = Object.assign({ format: (panelSettings && panelSettings.out) || (kind === 'odb' ? 'odb' : 'gerber'), scope: '', scheme: 'protel', base: '' }, own || {});
  expSet.gerber = Object.assign({ off: {}, names: {} }, expSet.gerber);
  expSet.odb = Object.assign({ off: {}, names: {} }, expSet.odb);
  delete expSet.extrasOff; // the package-extras toggles are gone: everything goes in the panel package
  if (expSet.guide === undefined) expSet.guide = false; delete expSet.marks;
  return expSet;
}
function saveExportSettings() {
  try {
    const st = exportStore(), key = panelDesignKey();
    st.designs = st.designs || {};
    delete st.designs[key];
    st.designs[key] = expSet; // most recent last
    const keys = Object.keys(st.designs);
    for (const k of keys.slice(0, Math.max(0, keys.length - 40))) delete st.designs[k];
    savePrefSetting(EXPORT_KEY, JSON.stringify(st));
  } catch (e) { /* storage unavailable */ }
}
function setExportSetting(patch) {
  const before = exportSettings().format;
  Object.assign(expSet, patch);
  saveExportSettings();
  if (expSet.format !== before && panelOn) { // the ODB++ panel (route B) shows off-board objects; the others leave them out
    panelExportMsg = ''; panelExportReport = null;
    syncPanelUI();
    if (mode3d && view3d) view3d.panelChanged(); else requestDraw();
  }
}
const expScope = () => (panelOn && panelP && (exportSettings().scope || 'panel') === 'panel' ? 'panel' : 'board');
const expBase = () => (exportSettings().base || '').trim() || panelSourceName() || 'board';

// ---- the files to choose from, for the open board in the chosen format ----
// Gerber: the source files (from Gerber) or the files a conversion writes; ODB++: the job's matrix layers.
let expCache = null;
function exportData() {
  const V = variants.primary, M = V.model, src = V.source, format = exportSettings().format, scope = expScope();
  if (!M || !src || !SRC_NAME[src.kind]) return null;
  if (typeof odbMaterializeCopper === 'function') odbMaterializeCopper(M);
  const mixed = !!(scope === 'panel' && panelOn && panelP && panelSettings && panelSettings.members.length);
  const mkey = mixed ? JSON.stringify(panelSettings.members) + '|' + panelP.w + 'x' + panelP.h : '';
  if (expCache && expCache.M === M && expCache.format === format && expCache.scope === scope &&
      expCache.panel === (mixed ? panelP : null) && expCache.mkey === mkey) return expCache;
  // every layer row needs its objects to be mapped, including default-hidden ones
  if (typeof odbMaterializeAll === 'function') odbMaterializeAll(M);
  const name = panelSourceName() || 'board', d = { M, format, scope, name, notes: [], skipped: [] };
  if (mixed) {
    // one true-geometry board in panel coordinates from every member design, then written as the chosen format
    const designs = {};
    for (const m of panelSettings.members) {
      if (designs[m.design]) continue;
      const design = m.design === 'primary' ? { source: src, model: M } : panelDesigns.find(q => q.id === m.design);
      if (design && design.source && design.model) designs[m.design] = { source: design.source, model: design.model };
    }
    const R = PanelExportMixed.mergeDesigns(designs, panelP, { name });
    d.notes = R.notes.slice(); d.skipped = R.skipped.slice(); d.converted = true; d.mixed = true;
    if (format === 'gerber') d.entries = PanelConvert.toGerber(R.board, { name });
    else {
      const J = PanelConvert.toOdb(R.board, { name });
      d.files = J.files; d.step = J.step;
      // ODB++ keeps one child step per member design and repeats each per copy in the panel step
      d.memberSteps = PanelExportMixed.memberStepJobs(designs, panelP, { name });
    }
  } else if (format === src.kind) {
    if (format === 'gerber') d.entries = src.entries; else { d.files = src.files; d.step = M.step; }
  } else {
    // keepAll: the layers without a fabrication role come along, for the layer map
    const B = src.kind === 'gerber' ? PanelConvert.fromGerber(src.entries, { name, keepAll: true })
      : src.kind === 'odb' ? PanelConvert.fromOdb(src.files, { name, step: M.step, keepAll: true })
      : PanelConvert.fromPads(M, { name, k: unitMM(M.units), keepAll: true, odb: src.odb && M.odb ? PanelConvert.fromOdb(src.odb.files, { name, step: M.odb.step }) : null });
    d.notes = B.notes.map(n => 'Converted from ' + SRC_NAME[src.kind] + ': ' + n);
    d.skipped = B.skipped || [];
    d.converted = true;
    if (format === 'gerber') d.entries = PanelConvert.toGerber(B, { name });
    else {
      // an ODB++ panel repeats the board step whole: leave off-board objects out of it, as the Gerber writer does
      if (scope === 'panel') d.dropped = PanelConvert.dropOffBoard(B, panelP.srcBB);
      const J = PanelConvert.toOdb(B, { name });
      d.files = J.files; d.step = J.step;
    }
  }
  d.rows = format === 'gerber' ? ExportFiles.gerberRows(d.entries).rows : ExportFiles.odbRows(d.files);
  // a converted file's layer in the source design
  if (d.converted && format === 'gerber') { const by = new Map(d.entries.map(e => [e.name, e])); for (const r of d.rows) { const e = by.get(r.id); if (e && e.layer) r.srcLayer = String(e.layer.name); } }
  for (const r of d.rows) { r.nums = previewNums(r, d); r.color = r.nums[0] === 'DRILL' ? '#9aa4ae' : (r.nums[0] && M.layers[r.nums[0]] && M.layers[r.nums[0]].color) || '#777'; }
  expCache = d; expCache.panel = mixed ? panelP : null; expCache.mkey = mkey;
  return d;
}
// The viewer's layers that show a row, for the preview.
function previewNums(r, d) {
  const M = d.M, has = n => M.layers[n] && M.byLayer[n] && M.byLayer[n].length;
  if (d.format === 'gerber' && !d.converted && M.layerSources) return Object.keys(M.layerSources).filter(n => M.layerSources[n].includes(r.id) && has(n));
  const named = (r.srcLayer || ['doc', 'other'].includes(r.kind)) && Object.keys(M.layers).filter(has).find(n => ExportFiles.odbName(M.layers[n].name) === ExportFiles.odbName(r.srcLayer || r.name));
  if (named) return [named];
  if (r.kind === 'outline') return has('BOARD') ? ['BOARD'] : [];
  if (r.kind === 'drill') return has('DRILL') ? ['DRILL'] : [];
  const nums = Object.keys(M.layers).filter(has);
  if (d.format === 'odb' && !d.converted) { const n = nums.find(n => String(M.layers[n].name).toLowerCase() === String(r.name).toLowerCase()); if (n) return [n]; }
  if (r.kind === 'copper') { const cu = nums.filter(n => M.layers[n].copper).sort((a, b) => a - b); return cu[r.idx - 1] ? [cu[r.idx - 1]] : []; }
  const T = { mask: 'SOLDER_MASK', silk: 'SILK_SCREEN', paste: 'PASTE_MASK', assembly: 'ASSEMBLY', component: 'COMPONENT' }[r.kind];
  if (!T) return [];
  const sideOf = l => l.side || (/bot/i.test(l.name || '') ? 'bottom' : 'top');
  return nums.filter(n => String(M.layers[n].type).toUpperCase() === T && sideOf(M.layers[n]) === (r.side || 'top')).slice(0, 1);
}

// ---- preview ----
// The view is the fit (whole board or panel) or a zoom/pan of it: expView = { s, tx, ty } in device pixels.
// Layer bitmaps are drawn at one view (expXf); while zooming or panning they are stretched, then redrawn when it settles.
const expBmp = new Map(); // layer num -> tinted bitmap at expXf
let expXf = null, expView = null, expSolo = null, expSettle = 0;
function expFit() {
  const c = $('expPreview'), dpr = window.devicePixelRatio || 1, W = Math.round(c.clientWidth * dpr), H = Math.round(c.clientHeight * dpr);
  if (c.width !== W || c.height !== H) { c.width = W; c.height = H; expView = null; expXf = null; }
  const M = variants.primary.model, k = unitMM(M.units), panel = expScope() === 'panel';
  const bb = panel ? [0, 0, panelP.w / k, panelP.h / k] : panelBoardData().bb.map(v => v / k);
  const s = Math.min(W / (bb[2] - bb[0]), H / (bb[3] - bb[1])) * 0.94;
  return { s, tx: (W - s * (bb[2] - bb[0])) / 2 - s * bb[0], ty: (H + s * (bb[3] - bb[1])) / 2 + s * bb[1], W, H, panel, k, fit: s };
}
// The current view; the bitmaps follow it unless asked to keep their own (stretched while moving).
function expPreviewFrame(keep) {
  const F = expFit();
  if (expView && expView.panel === F.panel) Object.assign(F, { s: expView.s, tx: expView.tx, ty: expView.ty }); else expView = null;
  F.xf = [F.s, 0, 0, -F.s, F.tx, F.ty];
  const key = F.xf.join(',') + (F.panel ? 'p' : 'b') + F.W + 'x' + F.H;
  if (!expXf || (!keep && expXf.key !== key) || expXf.panel !== F.panel || expXf.W !== F.W || expXf.H !== F.H) { expBmp.clear(); expXf = Object.assign({ key }, F); }
  return F;
}
function expSetView(s, tx, ty) {
  const F = expFit();
  s = Math.min(Math.max(s, F.fit * 0.5), F.fit * 400);
  expView = { s, tx, ty, panel: F.panel };
  drawExportPreview(true);
  clearTimeout(expSettle);
  expSettle = setTimeout(() => drawExportPreview(), 160);
}
function expZoom(f, cx, cy) {
  const F = expPreviewFrame(true);
  if (cx == null) { cx = F.W / 2; cy = F.H / 2; }
  const s = Math.min(Math.max(F.s * f, F.fit * 0.5), F.fit * 400); f = s / F.s;
  expSetView(s, cx - (cx - F.tx) * f, cy - (cy - F.ty) * f);
}
function expFitView() { expView = null; clearTimeout(expSettle); drawExportPreview(); }
function expLayerBitmap(num, row) {
  const pcol = expXf.panel && exportSettings().pcol !== false;
  const prow = row && (num === 'DRILL' ? Object.assign({}, row, { kind: 'drill' }) : num === 'BOARD' ? Object.assign({}, row, { kind: 'outline' }) : row);
  const key = num + (expXf.panel && row ? '|' + ExportMap.roleKey(row) + '|' + expPartsOn(prow).join(',') + (pcol ? '|c' : '') : '');
  if (expBmp.has(key)) return expBmp.get(key);
  const F = expXf, M = variants.primary.model, l = M.layers[num];
  const c = document.createElement('canvas'); c.width = F.W; c.height = F.H;
  const g = c.getContext('2d'), minW = 1 / F.s;
  const insts = F.panel && panelInsts ? panelInsts : [null];
  const mode = M.odbDesign ? 'odb' : state.odbMode, odbL = mode !== 'asc' && M.odb && M.odb.layers[num];
  g.lineCap = g.lineJoin = 'round'; g.fillStyle = g.strokeStyle = '#fff';
  for (const I of insts) {
    g.setTransform(...F.xf);
    if (I) g.transform(...I);
    if (odbL) for (const op of odbL.ops) {
      g.globalCompositeOperation = op.neg ? 'destination-out' : 'source-over';
      if (op.rings) g.fill(odbPath(op), 'evenodd'); else { g.lineCap = op.cap; g.lineWidth = Math.max(op.w, minW); g.stroke(odbPath(op)); }
    }
    g.lineCap = 'round';
    for (const it of M.byLayer[num] || []) {
      if (it.t === 'text' || it.cls === 'keepout' || it.cls === 'pourout') continue;
      if (odbL && mode === 'odb' && ODB_REPLACES.has(it.ot)) continue;
      g.globalCompositeOperation = it.neg ? 'destination-out' : 'source-over';
      const p = itemPath(it);
      if (it.fill) { g.fill(p, 'evenodd'); if (it.w) { g.lineWidth = it.w; g.stroke(p); } } else { g.lineWidth = Math.max(it.w || 0, minW); g.stroke(p); }
    }
  }
  g.globalCompositeOperation = 'source-over';
  if (F.panel && panelP && !pcol) { g.setTransform(...F.xf); expPanelLayer(g, prow, F.k, minW); }
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalCompositeOperation = 'source-in';
  g.fillStyle = num === 'DRILL' ? '#9aa4ae' : (l && l.color) || '#c0c0c0';
  g.fillRect(0, 0, c.width, c.height);
  g.globalCompositeOperation = 'source-over';
  // the panel's parts in their own colours, so what the panel adds stands out from the board
  if (F.panel && panelP && pcol && prow) {
    g.setTransform(...F.xf);
    for (const part of expPartsOn(prow)) { g.fillStyle = g.strokeStyle = expPartColor(part); expPanelLayer(g, prow, F.k, minW, part); }
    g.setTransform(1, 0, 0, 1, 0, 0);
  }
  expBmp.set(key, c);
  return c;
}
// What the panel export adds to the files (panel-export.js exportGerber), as panel layers
// (ExportMap.PANEL_PARTS), each one kind of thing in one kind of file: outline: the panel edge on
// every fabrication file (the routed contour on a milled panel's outline); fidpad / fidmask: the
// fiducials' copper pads (inner copper: unlinked by default) and their mask openings; hole: tooling
// holes, mouse bites and drilled cut-outs in the drill files; holepad / holemask: the copper pads of
// the plated ones (outer copper) and their mask openings; text: the panel texts on silkscreen.
// row.panel: the output's parts ([{ part, on }]); without it, the default ones.
// cfg: the panel colour (panelLayerConfig) a part is drawn in; base: what the exporters call it.
const EXP_PART = {
  outline: { name: 'Panel outline', sym: '▭', cfg: 'outline', base: 'outline', what: 'the panel edge (on a milled panel\'s outline: the routed contour)', to: 'fabrication files' },
  fidpad: { name: 'Fiducial pads', sym: '◎', cfg: 'fid', base: 'fid', what: 'the copper pads of the panel\'s fiducials', to: 'copper files' },
  fidmask: { name: 'Fiducial openings', sym: '○', cfg: 'fid', base: 'fid', what: 'the solder-mask openings over the fiducial pads', to: 'solder-mask files' },
  hole: { name: 'Panel holes', sym: '●', cfg: 'drill', base: 'drill', what: 'the panel\'s own holes: tooling holes, mouse bites, drilled cut-outs', to: 'drill files' },
  holepad: { name: 'Panel-hole pads', sym: '◉', cfg: 'drill', base: 'drill', what: 'the copper pads of the panel\'s plated holes', to: 'outer copper files' },
  holemask: { name: 'Panel-hole openings', sym: '◌', cfg: 'drill', base: 'drill', what: 'the solder-mask openings over the plated panel holes', to: 'solder-mask files' },
  balance: { name: 'Copper balance', sym: '▦', cfg: 'balance', base: 'balance', what: 'the copper thieving: the small copper features in the free panel area', to: 'copper files' },
  bmask: { name: 'Balance openings', sym: '▧', cfg: 'balance', base: 'bmask', what: 'the solder-mask openings over the thieving features', to: 'solder-mask files' },
  text: { name: 'Panel texts', sym: 'T', cfg: 'text', base: 'text', what: 'the panel texts on silkscreen', to: 'silkscreen files', color: '#c9a0ff' },
  vcut: { name: 'V-scores', sym: 'V', cfg: 'vcut', base: 'vcut', what: 'the V-score lines, edge to edge', to: 'the V-score file and drawing files (assembly, custom)' },
  mill: { name: 'Router slots', sym: '▬', cfg: 'mill', base: 'mill', what: 'the router slots, drawn at the bit width', to: 'the router-slot file and drawing files (assembly, custom)' },
};
const expPartColor = part => (EXP_PART[part] && EXP_PART[part].color) || panelLayerConfig()[(EXP_PART[part] || {}).cfg || part].color;
const expPartsOn = row => (row.panel || ExportMap.panelPartsOf(row, exportSettings().format).map(part => ({ part, on: true }))).filter(p => p.on).map(p => p.part);
// Whether the panel has anything of a part for an output (or at all, without one).
function expPartHas(part, o) {
  const P = panelP; if (!P) return false;
  const K = P.marks, side = o && (o.side || 'top'), mill = P.settings.method === 'milling';
  switch (part) {
    case 'outline': return true;
    case 'fidpad': case 'fidmask': return K.fids.some(f => !o || side === 'inner' || f.side === side);
    case 'text': return K.texts.some(t => !t.missing && (!o || (t.side || 'top') === side));
    case 'balance': return !!(P.balance && P.balance.on && P.balance.features.some(f => !o || side === 'inner' || f.side === side));
    case 'bmask': return !!(P.balance && P.balance.on && P.balance.features.some(f => f.mask && f.side !== 'inner' && (!o || f.side === side)));
    case 'holepad': case 'holemask': return !!((K.params.tool.plated && K.tools.length) || (P.holes || []).some(h => h.plated));
    // Gerber: a drill file takes the holes of its plating only (ODB++: one drill layer, typed per tool)
    case 'hole': return expHoleKinds().some(pl => !o || o.kind !== 'drill' || exportSettings().format === 'odb' || pl === (o.plated !== false));
    case 'vcut': return P.vscores.some(v => !v.off);
    case 'mill': return !mill && !!(P.routes && P.routes.slots.some(q => !q.off && q.pts.length >= 4));
  }
  return false;
}
// The platings the panel's own holes have: [true] plated, [false] non-plated (tooling holes as set,
// mouse bites non-plated, drilled cut-outs as the board had them).
function expHoleKinds() {
  const P = panelP; if (!P) return [];
  const K = P.marks, pl = new Set();
  if (K.tools.length) pl.add(!!K.params.tool.plated);
  if (P.settings.method === 'milling' && P.mill && P.mill.bites.length) pl.add(false);
  for (const h of P.holes || []) pl.add(!!h.plated);
  return [...pl];
}
function expPanelLayer(g, row, k, minW, only) {
  if (!row) return;
  for (const part of expPartsOn(row)) if (!only || only === part) expPanelPart(g, part, row, k, minW);
}
function expPanelPart(g, part, row, k, minW) {
  part = (EXP_PART[part] || {}).base || part;
  const P = panelP, K = P.marks, M = K.params, side = row.side || 'top', mill = P.settings.method === 'milling';
  const disc = (x, y, d) => { g.moveTo((x + d / 2) / k, y / k); g.arc(x / k, y / k, d / 2 / k, 0, 2 * Math.PI); };
  const edge = () => { g.lineWidth = Math.max(0.1 / k, minW); g.strokeRect(0, 0, P.w / k, P.h / k); };
  const poly = p => { g.moveTo(p[0] / k, p[1] / k); for (let i = 2; i < p.length; i += 2) g.lineTo(p[i] / k, p[i + 1] / k); };
  const ring = 0.3, grow = row.kind === 'mask' ? 2 * ring + 0.1 : 2 * ring;
  g.beginPath();
  if (part === 'outline') {
    if (row.kind === 'outline' && mill && P.mill && P.mill.contour) {
      g.lineWidth = Math.max(0.1 / k, minW);
      for (const l of P.mill.contour.loops) { poly(PanelMill.sample(l, Math.PI / 36)); g.closePath(); }
      g.stroke();
    } else edge();
  } else if (part === 'fid') {
    for (const f of K.fids) if (side === 'inner' || f.side === side) disc(f.x, f.y, row.kind === 'mask' ? M.fid.mask : M.fid.d);
    g.fill();
  } else if (part === 'text') {
    let w = 0;
    for (const t of K.texts) if (!t.missing && (t.side || 'top') === side) { const st = Panel.textStrokes(t, P, panelSourceName() || 'board'); st.lines.forEach(poly); w = Math.max(w, st.w); }
    g.lineWidth = Math.max(w / k, minW); g.stroke();
  } else if (part === 'drill') {
    if (row.kind === 'drill') {
      const plated = row.plated, pick = pl => plated == null || plated === pl;
      for (const t of K.tools) if (pick(!!M.tool.plated)) disc(t.x, t.y, M.tool.d);
      if (mill && P.mill && pick(false)) for (const b of P.mill.bites) disc(b.x, b.y, b.d);
      for (const h of P.holes || []) if (pick(!!h.plated)) disc(h.x, h.y, h.d);
    } else {
      if (M.tool.plated) for (const t of K.tools) disc(t.x, t.y, M.tool.d + grow);
      for (const h of P.holes || []) if (h.plated) disc(h.x, h.y, h.d + grow);
    }
    g.fill();
  } else if (part === 'balance' || part === 'bmask') {
    const B = P.balance;
    if (B && B.on) for (const f of B.features) {
      if (side !== 'inner' && f.side !== side) continue;
      if (side === 'inner' && f.side !== 'inner') continue;
      const grow = part === 'bmask' ? 0.1 : 0;
      if (part === 'bmask' && !f.mask) continue;
      if (f.w != null) {
        // a rib pattern: the line stroke itself
        g.lineWidth = Math.max((f.w + grow) / k, minW); g.lineCap = 'round'; g.lineJoin = 'round';
        g.beginPath(); poly(f.pts); g.stroke(); g.beginPath();
      } else if (f.shape === 'dot') disc(f.x, f.y, f.size + grow);
      else {
        const q = (f.size + grow) / f.size, p = f.pts.map((v, i) => (i % 2 ? f.y + (v - f.y) * q : f.x + (v - f.x) * q));
        poly(p); g.closePath();
      }
    }
    g.fill();
  } else if (part === 'vcut') {
    g.lineWidth = Math.max(0.5 / k, minW);
    for (const v of P.vscores) if (!v.off) { const l = v.axis === 'x' ? [v.at, v.from, v.at, v.to] : [v.from, v.at, v.to, v.at]; poly(l); }
    g.stroke();
  } else if (part === 'mill' && P.routes) {
    for (const q of P.routes.slots) if (!q.off && q.pts.length >= 4) { g.beginPath(); g.lineWidth = Math.max((Number(q.bit) || P.routes.params.bit) / k, minW); poly(q.pts); g.stroke(); }
  }
}
// One panel part on its own, for hovering it in the Panel group: on every side it goes to.
function expPanelPartAll(g, part, F) {
  const kind = ExportMap.PART_KIND[part];
  const rows = !kind || kind === 'drill' ? [{ kind: kind || 'outline' }] : [{ kind, side: 'top' }, { kind, side: 'bottom' }];
  g.save(); g.setTransform(...F.xf); g.globalAlpha = 1; g.lineCap = g.lineJoin = 'round';
  g.fillStyle = g.strokeStyle = expPartColor(part);
  for (const r of rows) expPanelPart(g, part, r, F.k, 1.5 / F.s);
  g.restore();
}
// The panel overlay of the main view (rails, V-scores / milling, fiducials, tooling holes), drawn
// into the preview: the main view's context and transform are swapped for the preview's while it draws.
function expPanelMarks(g, F) {
  if (!panelP) return;
  const keep = { ctx, s: view.s, ox: view.ox, oy: view.oy, rot: view.rot, dpr: view.dpr, flip: view.flip, side: view.side, inst: curInst, spot: panelSpot };
  try {
    ctx = g; Object.assign(view, { s: F.s, ox: F.tx, oy: F.ty, rot: 0, dpr: 1, flip: false, side: 'top' }); curInst = null; panelSpot = null;
    g.save(); drawPanelOverlay(true, false); g.restore();
  } catch (e) { console.error(e); }
  finally {
    ctx = keep.ctx; Object.assign(view, { s: keep.s, ox: keep.ox, oy: keep.oy, rot: keep.rot, dpr: keep.dpr, flip: keep.flip, side: keep.side }); curInst = keep.inst; panelSpot = keep.spot;
  }
}
// ---- the layer map: design layers (inputs) to output files ----
const expMap = d => { const sel = exportSettings()[d.format]; return ExportMap.resolve(d.rows, sel.map, sel.off); };
// The panel's own Gerber files the panel has something for (V-scores, router slots, and a plated /
// non-plated drill file when the panel has holes of a plating no design drill output has): output
// rows with no design layer in them, named and ticked like the others, not removable.
function expOwnKinds(d) {
  if (d.format !== 'gerber' || expScope() !== 'panel') return [];
  const drills = ExportMap.outputs(d.rows, expMap(d)).filter(o => o.kind === 'drill' && o.ins.length);
  const holes = expHoleKinds();
  return Object.keys(ExportMap.OWN).filter(k => {
    const W = ExportMap.OWN[k];
    if (W.kind !== 'drill') return expPartHas(k);
    return holes.includes(W.plated) && !drills.some(o => (o.plated !== false) === W.plated);
  });
}
// An output that is written: one with design layers, or one of the panel's own.
const expLive = o => !!(o.ins.length || o.own);
// The outputs with their inputs, preview layers and the names they are written under.
function expOutputs(d) {
  const S = exportSettings(), sel = S[d.format], O = ExportMap.outputs(d.rows, expMap(d)).concat(ExportMap.ownOutputs(expOwnKinds(d)));
  for (const o of O) { o.nums = [...new Set(o.ins.flatMap(r => r.nums))]; o.color = o.ins.length ? o.ins[0].color : '#555'; }
  // the own files have no layer of the design: the preview draws just their panel parts
  for (const o of O) if (o.own) { o.nums = ['PANEL:' + o.own]; o.color = expPartColor(ExportMap.OWN[o.own].part); }
  const names = d.format === 'gerber' ? ExportMap.gerberNamesFor(O, { names: sel.names, base: expBase(), scheme: S.scheme }) : ExportMap.odbNamesFor(O, sel.names);
  for (const o of O) o.file = names[o.id] || '';
  // a panel: the parts the panel adds to each file (ODB++: layer), as the export writes them
  if (expScope() === 'panel') {
    // saved under an older rule (the mask following its copper; one 'fid' / 'drill' part per file): bring it over, once
    if (sel.panelOff && sel.partsV !== 2) { ExportMap.migratePanelSet(O, sel.panelOff, sel.partsOwn); sel.partsV = 2; delete sel.partsOwn; saveExportSettings(); }
    const P = ExportMap.panelParts(O, sel.panelOff, d.format);
    for (const o of O) o.panel = P[o.id];
  }
  return O;
}
// Link a panel layer to an output or unlink it (on: undefined switches it). Each file is its own:
// a fiducial pad and its mask opening are separate layers. sel.panelOff keeps the links away from
// their default. A part goes only to files of its kind (fiducial pads: copper, openings: mask…).
function expSetPart(outId, part, on) {
  const d = exportData(); if (!d) return;
  const o = expOutputs(d).find(q => q.id === outId); if (!o || !o.panel) return;
  const p = o.panel.find(q => q.part === part);
  if (!p) {
    const E = EXP_PART[part];
    expMsg = E ? E.name + ' go to ' + (d.format === 'odb' && part === 'outline' ? 'no layer: in ODB++ the panel edge is the panel step\'s profile' : E.to + ' only, not to ' + o.label) + '.' : '';
    renderExportDialog(); return;
  }
  if (on === undefined) on = !p.on;
  if (p.on === on) return;
  const sel = exportSettings()[d.format], set = sel.panelOff = sel.panelOff || {};
  const keep = ExportMap.panelOffOf(o, o.panel.map(q => q.part === part ? { part, on } : q));
  if (keep) set[outId] = keep; else delete set[outId];
  expMsg = ''; saveExportSettings(); renderExportDialog();
}
// Copper pads without mask openings on a side, or the reverse (the panel has some there): one line
// each, for the window's note and the export's read-me. Nothing is changed: it may be meant.
function expPartWarnings(O) {
  const parts = {}; for (const o of O) parts[o.id] = o.panel || [];
  const lab = id => (O.find(o => o.id === id) || {}).label || id;
  return ExportMap.panelMismatch(O, parts).filter(m => expPartHas(m.part === 'fid' ? 'fidpad' : 'holepad', { side: m.side, kind: 'copper' })).map(m => {
    const what = m.part === 'fid' ? 'fiducial' : 'plated panel-hole';
    return m.copper.length ? 'The ' + m.side + ' ' + what + ' pads (' + m.copper.map(lab).join(', ') + ') have no mask openings: the ' + m.side + ' mask leaves them out.'
      : 'The ' + m.side + ' mask has ' + what + ' openings but the ' + m.side + ' copper has no pads under them.';
  });
}
// The name typed for an output, in full ('*rest' stands for the name prefix + rest).
const expTyped = (d, id) => { const n = exportSettings()[d.format].names[id]; return n && d.format === 'gerber' ? ExportFiles.expandName(n, expBase()) : n; };
// A name typed for an output that another output already has (it is written with a suffix).
const expClash = (d, o, sel) => !!(expLive(o) && sel.names[o.id] && o.file && (d.format === 'odb' ? ExportFiles.odbName(sel.names[o.id]) : expTyped(d, o.id)).toLowerCase() !== String(o.file).toLowerCase());
// Change the map: fn(map, d) edits it; it is stored from then on (the automatic one is no longer followed).
function expEditMap(fn) {
  const d = exportData(); if (!d) return;
  const sel = exportSettings()[d.format], m = expMap(d);
  if (fn(m, d) === false) return;
  sel.map = m; expMsg = ''; saveExportSettings(); renderExportDialog();
}
function expLink(inId, outId) {
  expEditMap((m, d) => {
    const r = d.rows.find(q => q.id === inId), o = m.outs.find(q => q.id === outId);
    if (r && !o && String(outId).startsWith('panel:')) { expMsg = 'The ' + ExportMap.label({ kind: outId.slice(6) }) + ' file is written from the panel: design layers do not go into it. Tick the panel\'s own layers in it instead.'; renderExportDialog(); return false; }
    if (!r || !o) return false;
    if (m.links.some(l => l[0] === inId && l[1] === outId)) return false;
    if (!ExportMap.canLink(d.format, r, o)) { expMsg = 'ODB++ copper, drill, rout and component layers stay as they are in the job: ' + r.label + ' cannot go to ' + ExportMap.label(o) + '.'; renderExportDialog(); return false; }
    m.links.push([inId, outId]);
  });
}
const expUnlink = (inId, outId) => expEditMap(m => { const n = m.links.length; m.links = m.links.filter(l => !(l[0] === inId && l[1] === outId)); return m.links.length !== n; });
function expAddOutput(role, inId) {
  const id = 'out-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  expEditMap((m, d) => {
    const o = Object.assign({ id }, role);
    if (o.kind === 'copper' && o.side === 'inner') o.ord = 1 + Math.max(0, ...m.outs.filter(q => q.kind === 'copper' && q.side === 'inner').map(q => q.ord || 0), ...d.rows.filter(r => r.kind === 'copper').map(r => r.idx || 0));
    m.outs.push(o);
    const r = inId != null && d.rows.find(q => q.id === inId);
    if (r && ExportMap.canLink(d.format, r, o)) m.links.push([inId, id]);
  });
  expPending = null;
}
let expPending = null; // an input or output picked for a link by clicking: { t: 'in' | 'out', id }

// What a click and Enter do alike: pick a layer, pick an output name, or link
// the picked one. The shared rule is ExpRows.linkFor / nextPending.
function expPickInput(id) {
  const link = ExpRows.linkFor(expPending, 'in', id);
  if (link) { expPending = null; expLink(link[0], link[1]); return; }
  expPending = ExpRows.nextPending(expPending, 'in', id);
  renderExportDialog();
}
function expPickOutput(id) {
  const link = ExpRows.linkFor(expPending, 'out', id);
  if (link) { expPending = null; expLink(link[0], link[1]); return; }
  expSolo = expSolo === id ? null : id;
  renderExportDialog();
}

// The row that keeps the tab stop in each list, so Tab comes back where you left
// it, and the row / wire that gets the focus back after a re-render.
const expStop = { in: '', out: '', part: '' };
function expFocusKey() {
  const a = document.activeElement;
  if (!a || !a.closest) return '';
  const row = a.closest('.expIn');
  if (row) return ExpRows.key({ in: row.dataset.in });
  const part = a.closest('.expPart');
  if (part) return ExpRows.key({ part: part.dataset.part });
  const out = a.closest('.expOut');
  if (out && a.classList.contains('lbl')) return ExpRows.key({ id: out.dataset.id });
  const w = a.closest('.wire');
  return w ? ExpRows.key({ in: w.dataset.in }) : ''; // a removed link: back to its layer
}
function expFocusRow(k) {
  if (!k) return;
  const at = k.indexOf(':'), kind = k.slice(0, at), id = k.slice(at + 1);
  const list = kind === 'out' ? $('expOuts') : $('expIns');
  const row = [...list.children].find(e => (kind === 'out' ? e.dataset.id : kind === 'part' ? e.dataset.part : e.dataset.in) === id);
  const el = row && (kind === 'out' ? row.querySelector('.lbl') : row);
  if (el) el.focus();
}

// The outputs the preview steps through in one-layer mode: those with something to draw.
const expSoloRows = d => expOutputs(d).filter(o => o.nums.length);
function expStepSolo(dir) {
  const d = exportData(); if (!d) return;
  const list = expSoloRows(d); if (!list.length) return;
  const i = list.findIndex(r => r.id === expSolo);
  expSolo = list[i < 0 ? (dir > 0 ? 0 : list.length - 1) : (i + dir + list.length) % list.length].id;
  renderExportDialog();
  const el = [...$('expOuts').children].find(e => e.dataset.id === expSolo);
  if (el) el.scrollIntoView({ block: 'nearest' });
}
function drawExportPreview(moving) {
  const d = exportData(), c = $('expPreview');
  if (!d || $('exportDialog').hidden || !$('exportDialog').open) return;
  const F = expPreviewFrame(moving), B = expXf, g = c.getContext('2d'), S = exportSettings();
  g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, c.width, c.height);
  g.fillStyle = '#161616'; g.fillRect(0, 0, c.width, c.height);
  if (F.panel && S.guide) { g.setTransform(...F.xf); g.fillStyle = '#1f2a22'; g.fillRect(0, 0, panelP.w / F.k, panelP.h / F.k); }
  // the bitmaps' view to the current one (identity once settled)
  const r = F.s / B.s, put = bmp => { g.setTransform(r, 0, 0, r, F.tx - r * B.tx, F.ty - r * B.ty); g.drawImage(bmp, 0, 0); };
  const O = expOutputs(d);
  // hovering an output shows it; hovering an input shows it as the outputs it goes to, or as it is when it goes nowhere
  const hin = expHover && expHover.t === 'in' && d.rows.find(q => q.id === expHover.id);
  const hout = expHover && expHover.t === 'out' && O.find(q => q.id === expHover.id);
  const used = hin && O.filter(o => o.ins.includes(hin));
  let note = '', drawnN = 0;
  const solo = expSolo && (hout || hin || O.find(q => q.id === expSolo));
  if (solo) {
    // one layer on its own
    drawnN = solo.nums.length;
    g.globalAlpha = 1;
    for (const n of solo.nums) put(expLayerBitmap(n, solo.ins ? solo : (used[0] || null)));
    note = (solo.ins ? solo.label + (expLive(solo) ? '' : ' (no layer assigned: not written)') : solo.label + (used.length ? '' : ' (not exported)')) + (solo.nums.length ? '' : ': no preview (no matching layer in the view)') + '.';
  } else {
    // stacking: bottom side first, top side last, holes and outline on top
    const z = q => (q.kind === 'drill' || q.kind === 'outline' ? 3 : q.side === 'bottom' ? 0 : q.side === 'inner' ? 1 : 2);
    const shown = O.filter(q => q.nums.length).sort((a, b) => z(a) - z(b) || (a.kind === 'copper' ? b.idx - a.idx : 0));
    drawnN = shown.length;
    const hiNums = hout ? hout.nums : hin ? hin.nums : null;
    const drawn = new Set();
    // the outline as a faint guide when it is not exported
    if (!shown.some(q => q.nums.includes('BOARD')) && variants.primary.model.byLayer.BOARD) { g.globalAlpha = 0.25; put(expLayerBitmap('BOARD', { kind: 'outline' })); }
    for (const q of shown) for (const n of q.nums) {
      if (drawn.has(n + '|' + ExportMap.roleKey(q))) continue;
      drawn.add(n + '|' + ExportMap.roleKey(q));
      g.globalAlpha = hiNums && !(hout === q || (hin && hin.nums.includes(n))) ? 0.18 : q.side === 'bottom' && !hiNums ? 0.7 : 1;
      put(expLayerBitmap(n, q));
    }
    if (hin && !used.length) { g.globalAlpha = 0.6; for (const n of hin.nums) put(expLayerBitmap(n, null)); }
    const without = O.filter(q => q.ins.length && !q.nums.length).length, empty = O.filter(q => !expLive(q)).length;
    note = ((hout || hin) && !(hout || hin).nums.length ? (hout || hin).label + ': no preview. ' : hin && !used.length ? hin.label + ': not exported (no output). ' : '') +
      (without ? without + ' output' + (without === 1 ? '' : 's') + ' not drawn here (no matching layer in the view). ' : '') +
      (empty ? empty + ' output' + (empty === 1 ? ' has' : 's have') + ' no layer assigned and ' + (empty === 1 ? 'is' : 'are') + ' not written.' : '');
  }
  g.globalAlpha = 1;
  // a hovered panel part: the rest dimmed, the part in its colour
  if (F.panel && expHover && expHover.t === 'part') {
    g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = 'rgba(22,22,22,.7)'; g.fillRect(0, 0, c.width, c.height);
    expPanelPartAll(g, expHover.id, F);
    note = (EXP_PART[expHover.id] ? EXP_PART[expHover.id].name : expHover.id === 'vcut' ? 'V-scores' : 'Router slots') + ' (panel).';
  }
  if (F.panel && S.guide) expPanelMarks(g, F);
  g.setTransform(1, 0, 0, 1, 0, 0);
  const zoom = Math.round(F.s / F.fit * 100);
  $('expPrevNote').textContent = (zoom !== 100 ? 'Zoom ' + zoom + ' %. ' : '') + note;
  if (typeof ViewAltText !== 'undefined') {
    const label = ViewAltText.exportText({
      hasData: true, panel: expScope() === 'panel', solo: solo ? solo.label : '', layerCount: drawnN,
      format: S.format === 'odb' ? 'ODB++' : 'Gerber and Excellon', zoomPct: zoom, note,
    });
    if (c.getAttribute('aria-label') !== label) c.setAttribute('aria-label', label);
  }
}

// ---- the panel's own layers in the layer map ----
// Below the design's layers: one row per panel layer, linked to the files it goes into like a design
// layer (drag it onto a file of its kind, click a wire to unlink it), or its own file (V-scores…).
function expPanelGroup(d, O) {
  if (!O.some(o => o.panel)) return '';
  const L = panelLayerConfig(), mill = panelP.settings.method === 'milling', odb = d.format === 'odb';
  // ODB++: the panel edge (milled: the routed contour) is the panel step's profile, V-scores and router slots layers of their own
  const own = odb
    ? { outline: { name: mill ? 'Routed contour' : 'Panel outline', file: 'profile of the panel step', sub: 'step profile' }, vcut: { name: 'V-scores', file: 'ROUT layer' }, mill: { name: 'Router slots', file: 'ROUT layer' } }
    : {};
  const rows = Object.keys(EXP_PART).filter(k => expPartHas(k));
  const partStop = ExpRows.stop(rows.map(k => ExpRows.key({ part: k })), expStop.part);
  const list = rows.map((k, ki) => {
    const n = own[k] ? 0 : O.filter(o => expLive(o) && o.panel.some(p => p.part === k && p.on && expPartHas(k, o))).length;
    const name = own[k] ? own[k].name : EXP_PART[k].name, color = own[k] ? (L[k] || {}).color || expPartColor(k) : expPartColor(k);
    const unit = odb ? ' layer' : ' file';
    const sub = own[k] ? own[k].sub || 'own' + unit : n + unit + (n === 1 ? '' : 's');
    const to = !own[k] && EXP_PART[k].to.replace(/files$/, odb ? 'layers' : 'files');
    const tip = own[k] ? name + ': written to ' + (own[k].sub ? 'the ' + own[k].file : 'a ' + own[k].file + ' of its own') : name + ' (panel): ' + EXP_PART[k].what + '. Goes to ' + to + '; in ' + sub + ' now. Tick it in the ' + EXP_PART[k].sym + ' column of the output files to add it to one or leave it out' + (k === 'fidpad' ? '. Inner copper takes the pads for lamination or X-ray registration; the assembly machines only see the outer ones' : '');
    const sym = own[k] ? '' : `<span class="sym" style="color:${escHtml(color)}">${escHtml(EXP_PART[k].sym)}</span>`;
    return `<div class="expPart${own[k] ? ' own' : ''}${n || own[k] ? '' : ' un'}" data-part="${k}" role="img" tabindex="${ki === partStop ? 0 : -1}" aria-label="${escHtml(ExpRows.partLabel(name, sub))}" title="${escHtml(tip)}"><span class="sw" style="background:${escHtml(color)}"></span><span class="lbl">${escHtml(name)}</span><span class="src">${escHtml(sub)}</span>${sym}</div>`;
  });
  return list.length ? '<div class="expGroup" title="What the panel adds: its own layers, not part of the design">Panel</div>' + list.join('') : '';
}

// ---- the window ----
function renderExportDialog() {
  const S = exportSettings(), d = exportData(), can = !!d;
  const keepFocus = expFocusKey();
  const panelOk = panelOn && panelP, scope = expScope();
  $('expBoard').classList.toggle('on', scope === 'board'); $('expBoard').setAttribute('aria-pressed', String(scope === 'board'));
  $('expPanel').classList.toggle('on', scope === 'panel'); $('expPanel').setAttribute('aria-pressed', String(scope === 'panel'));
  $('expPanel').disabled = !panelOk;
  $('expPanel').title = panelOk ? 'The panel: every copy, rails, fiducials, tooling holes, V-scores or milling, with its job file, fabrication drawing and read-me' : 'Turn on Panelize to export a panel';
  $('expFormat').value = S.format;
  if (document.activeElement !== $('expBase')) $('expBase').value = S.base || '';
  $('expBase').placeholder = panelSourceName() || 'board';
  $('expScheme').value = S.scheme;
  const gerber = S.format === 'gerber';
  $('expScheme').disabled = $('expAuto').disabled = !gerber || !can;
  $('expOrig').disabled = $('expAdd').disabled = $('expReset').disabled = !can;
  $('expOrig').title = gerber ? 'Back to the source file names' : 'Back to the job\'s layer names';
  $('expShowAll').classList.toggle('on', !expSolo); $('expShowOne').classList.toggle('on', !!expSolo);
  $('expPrevL').disabled = $('expNextL').disabled = !can;
  $('expMarksL').hidden = scope !== 'panel'; $('expMarks').checked = !!S.guide;
  $('expPcolL').hidden = scope !== 'panel'; $('expPcol').checked = S.pcol !== false;
  if (!can) {
    $('expIns').innerHTML = '<p class="note">Export needs a board opened from Gerber files, an ODB++ job or a PADS layout.</p>'; $('expOuts').innerHTML = ''; $('expWires').innerHTML = '';
    $('expGo').disabled = true; return;
  }
  const sel = S[S.format], O = expOutputs(d);
  // a layer that went away (format or map changed): stay in one-layer mode on the first one left
  if (expSolo && !O.some(r => r.id === expSolo)) { const L = O.filter(o => o.nums.length); expSolo = L.length ? L[0].id : null; }
  const linked = new Set(O.flatMap(o => o.ins.map(r => r.id)));
  const pend = (t, id) => expPending && expPending.t === t && expPending.id === id ? ' pend' : '';
  const inStop = ExpRows.stop(d.rows.map(r => ExpRows.key({ in: r.id })), expStop.in);
  $('expIns').innerHTML = d.rows.map((r, ri) => {
    const on = linked.has(r.id), file = String(r.id).replace(/\\/g, '/').split('/').pop();
    const name = ['other', 'doc', 'file'].includes(r.kind) && r.srcLayer ? r.srcLayer : r.label;
    const sub = gerber && d.converted ? (r.srcLayer && r.srcLayer !== name ? r.srcLayer : '') : file !== name ? file : '';
    const known = !!ExportMap.roleOf(r);
    return `<div class="expIn${on ? '' : ' un'}${pend('in', r.id)}" data-in="${escHtml(r.id)}" role="button" tabindex="${ri === inStop ? 0 : -1}" aria-label="${escHtml(ExpRows.inLabel(name, on))}" title="${escHtml(name + (sub ? ' (' + sub + ')' : '') + (on ? '' : known ? ': not exported (no output)' : ': its role is not known, so it is not exported until you give it an output') + '. Drag it onto an output file, or click it and then an output')}">` +
      `<span class="sw" style="background:${escHtml(r.color)}"></span><span class="lbl">${escHtml(name)}${known ? '' : ' <i>?</i>'}</span>` +
      `<span class="src">${escHtml(sub)}</span><span class="port"></span></div>`;
  }).join('') + expPanelGroup(d, O);
  // the panel's layers as tick columns: one box per panel layer and output it can go to
  const cols = Object.keys(EXP_PART).filter(k => expPartHas(k) && O.some(o => expLive(o) && o.panel && o.panel.some(p => p.part === k)));
  const unit = gerber ? 'file' : 'layer';
  $('expOuts').style.gridTemplateColumns = '10px 10px minmax(0, 1fr)' + (cols.length ? ' repeat(' + cols.length + ', 14px)' : '') + ' minmax(0, max-content) 18px';
  const ticks = o => cols.map(k => {
    const p = expLive(o) && o.panel && o.panel.find(q => q.part === k);
    if (!p) return '<span class="tk0"></span>';
    const E = EXP_PART[k], c = escHtml(expPartColor(k));
    if (!expPartHas(k, o)) return `<span class="tk0 none" title="${escHtml(E.name + ': the panel has none for ' + o.label)}">·</span>`;
    return `<button type="button" class="tk${p.on ? ' ck' : ''}" data-part="${k}" style="--c:${c}" aria-pressed="${p.on}" aria-label="${escHtml(ExpRows.tkLabel(E.name, o.label, p.on))}" title="${escHtml(E.name + (p.on ? ' are in ' : ' are not in ') + o.label + ': click to ' + (p.on ? 'leave them out' : 'add them'))}"></button>`;
  }).join('');
  const pre = gerber ? ExportFiles.prefix(expBase()) : '';
  $('expOutHead').textContent = gerber ? 'Output files: ' + pre + '…' : 'Output layers';
  $('expOutHead').title = (gerber ? 'The files that are written. Their names start with “' + pre + '” (the Name above); each field holds the rest. ' : 'The ODB++ job layers that are written. ') + 'Drag a layer onto an output to include it; several layers onto one output are combined' + (cols.length ? '. The ' + cols.map(k => EXP_PART[k].sym).join(' ') + ' columns: the panel\'s own layers in each ' + unit : '');
  const head = cols.length ? '<div class="expTickHead"><span></span><span></span><span></span>' + cols.map(k => `<span class="sym" style="color:${escHtml(expPartColor(k))}" title="${escHtml(EXP_PART[k].name + ' (panel): tick the ' + unit + 's they go to')}" data-part="${k}">${escHtml(EXP_PART[k].sym)}</span>`).join('') + '<span></span><span></span></div>' : '';
  const outStop = ExpRows.stop(O.map(o => ExpRows.key({ id: o.id })), expStop.out);
  $('expOuts').innerHTML = head + O.map((o, oi) => {
    const fixed = d.format === 'odb' && o.ins.length === 1 && o.ins[0].fixed && o.ins[0].id === o.id;
    const ro = d.format === 'odb' && o.ins.length === 1 && o.ins[0].keepName && o.ins[0].id === o.id;
    const nm = expLive(o) ? (sel.names[o.id] && !ro ? expTyped(d, o.id) : o.file) : '';
    // a Gerber name that starts with the prefix: only the rest is shown and edited
    const cut = gerber && nm.length > pre.length && nm.slice(0, pre.length).toLowerCase() === pre.toLowerCase();
    const bad = expClash(d, o, sel);
    return `<div class="expRow expOut${expLive(o) ? '' : ' empty'}${o.own ? ' own' : ''}${bad ? ' bad' : ''}${o.id === expSolo ? ' solo' : ''}${pend('out', o.id)}" data-id="${escHtml(o.id)}">` +
      `<span class="port"></span><span class="sw" style="background:${escHtml(o.color)}"></span>` +
      `<span class="lbl" role="button" tabindex="${oi === outStop ? 0 : -1}" aria-label="${escHtml(ExpRows.outLabel(o.label, o.ins.length, o.id === expSolo))}" title="${escHtml(o.label)}${o.own ? ' (panel): written from the panel, no design layer in it. Tick what goes in it' : ''}${o.ins.length > 1 ? ': ' + o.ins.length + ' layers combined' : ''}. Click to see it on its own">${escHtml(o.label)}${o.ins.length > 1 ? ' <b>+' + (o.ins.length - 1) + '</b>' : ''}</span>` + ticks(o) +
      `<span class="nmw">${cut ? `<span class="pre" title="${escHtml(pre)}">…</span>` : ''}<input class="nm" spellcheck="false" value="${escHtml(cut ? nm.slice(pre.length) : nm)}"${cut ? ' data-pre="1"' : ''}${expLive(o) ? '' : ' disabled placeholder="drag a layer here"'}${ro ? ' readonly title="Drill spans and components refer to this ODB++ layer by name: it keeps it"' : gerber ? ` title="${escHtml((cut ? 'File name after the prefix; written as ' : 'Output file name: ') + o.file)}"` : ' title="ODB++ layer name (lower case letters, digits, _ + - .)"'}></span>` +
      (fixed || o.own ? '<span class="rm"></span>' : '<button type="button" class="rm" title="Remove this output (its layers are no longer exported through it)" aria-label="Remove output">×</button>') + '</div>';
  }).join('') || '<p class="note">No output files. Add one with “Add output…”, then drag layers onto it.</p>';
  // the add-output menu: the usual roles, those missing first
  const cat = ExportMap.catalog(S.format, O);
  const opt = (c, i) => `<option value="${i}">${escHtml(c.label)}</option>`;
  $('expAdd').innerHTML = '<option value="">Add output…</option>' +
    (cat.some(c => c.missing) ? '<optgroup label="Not in the export yet">' + cat.map((c, i) => c.missing ? opt(c, i) : '').join('') + '</optgroup>' : '') +
    '<optgroup label="' + (cat.some(c => c.missing) ? 'Another' : 'Add') + '">' + cat.map((c, i) => c.missing ? '' : opt(c, i)).join('') + '</optgroup>' +
    '<optgroup label="Your own"><option value="custom">Custom layer…</option></optgroup>';
  $('expAdd').value = '';
  requestAnimationFrame(() => drawExpWires());
  const n = O.filter(o => o.ins.length).length;
  $('expGo').disabled = expBusy || (scope === 'panel' && !panelExportState().ok) || !n;
  $('expGo').textContent = expBusy ? 'Writing…' : 'Export ' + (scope === 'panel' ? 'panel' : 'board') + (gerber ? ' (.zip)' : ' (.tgz)');
  const st = scope === 'panel' ? panelExportState() : null;
  const clashes = O.filter(o => expClash(d, o, sel));
  const unknown = d.rows.filter(r => !linked.has(r.id) && !ExportMap.roleOf(r)).length;
  const partWarn = scope === 'panel' ? expPartWarnings(O) : [];
  $('expNote').textContent = expMsg || (st && !st.ok ? st.why
    : partWarn.map(w => w + ' ').join('') + (clashes.length ? clashes.map(o => '“' + expTyped(d, o.id) + '”').join(', ') + (clashes.length === 1 ? ' is' : ' are') + ' taken by another layer: written as ' + clashes.map(o => o.file).join(', ') + '. ' : '') +
      (unknown ? unknown + ' layer' + (unknown === 1 ? '' : 's') + ' (marked ?) ' + (unknown === 1 ? 'has' : 'have') + ' no known role and ' + (unknown === 1 ? 'is' : 'are') + ' not exported: drag ' + (unknown === 1 ? 'it' : 'them') + ' onto an output to include ' + (unknown === 1 ? 'it' : 'them') + '. ' : '') +
      (d.converted ? 'Converted from ' + SRC_NAME[variants.primary.source.kind] + ': lines, arcs and pad shapes are kept; anything approximated is listed in the read-me. ' : '') +
      (scope === 'panel' ? 'The panel package also holds what the panel adds (' + (gerber ? 'V-score / mill files, job file, ' : '') + 'fabrication drawing PDF, read-me, settings' + ((panelSettings && panelSettings.members.length ? panelMixedParts() : panelParts()).length ? ', assembly XY' : '') + ').'
        : gerber ? (d.converted ? '' : 'A file from one layer in its own role is written as it is; a job file in the set is rewritten to match.') : 'The ODB++ job with the layers as mapped.'));
  drawExportPreview();
  expFocusRow(keepFocus); // rows are rebuilt: put the focus back where it was
}
// The links as curves from each input's port to its outputs' ports (in the scrolled box's coordinates).
function drawExpWires(tmp) {
  const box = $('expRows'), svg = $('expWires'); if (!box || !svg) return;
  const R = box.getBoundingClientRect(), at = (el, right) => { const q = el.getBoundingClientRect(); return [(right ? q.right : q.left) - R.left + box.scrollLeft, q.top + q.height / 2 - R.top + box.scrollTop]; };
  svg.setAttribute('width', box.scrollWidth); svg.setAttribute('height', box.scrollHeight);
  const head = document.querySelector('#exportDialog .expHead'); // the headings over the two columns, as wide as they are
  if (head) head.style.gridTemplateColumns = getComputedStyle(box).gridTemplateColumns;
  const d = exportData(); if (!d) { svg.innerHTML = ''; return; }
  const ins = new Map([...$('expIns').children].filter(e => e.dataset.in != null).map(e => [e.dataset.in, e.querySelector('.port')]));
  const outs = new Map([...$('expOuts').children].filter(e => e.dataset.id != null).map(e => [e.dataset.id, e.querySelector('.port')]));
  const curve = (a, b) => { const dx = Math.max(24, (b[0] - a[0]) * 0.5); return `M${a[0]},${a[1]} C${a[0] + dx},${a[1]} ${b[0] - dx},${b[1]} ${b[0]},${b[1]}`; };
  const color = new Map(d.rows.map(r => [r.id, r.color]));
  const nameIn = new Map(d.rows.map(r => [r.id, r.label || String(r.id)]));
  const nameOut = new Map(expOutputs(d).map(q => [q.id, q.label || String(q.id)]));
  let html = '';
  for (const [i, o] of expMap(d).links) {
    const a = ins.get(i), b = outs.get(o); if (!a || !b) continue;
    const hot = expHover && ((expHover.t === 'in' && expHover.id === i) || (expHover.t === 'out' && expHover.id === o));
    const p = curve(at(a, true), at(b, false));
    html += `<g class="wire${hot ? ' hot' : ''}" data-in="${escHtml(i)}" data-out="${escHtml(o)}" role="button" tabindex="0" aria-label="${escHtml(ExpRows.wireLabel(nameIn.get(i) || i, nameOut.get(o) || o))}"><path class="hit" d="${p}"/><path class="ln" d="${p}" style="stroke:${escHtml(color.get(i) || '#888')}"/><title>Click to remove this link</title></g>`;
  }
  if (tmp) html += `<path class="tmp" d="${curve(tmp[0], tmp[1])}"/>`;
  // the wires are rebuilt here: a focused one gets its focus back
  const fw = document.activeElement && document.activeElement.closest && document.activeElement.closest('.wire');
  const keepW = fw ? fw.dataset.in + '\u0001' + fw.dataset.out : '';
  svg.innerHTML = html;
  if (keepW) { const g = [...svg.querySelectorAll('.wire')].find(g => g.dataset.in + '\u0001' + g.dataset.out === keepW); if (g) g.focus(); }
}
function openExportDialog(scope) {
  if (!variants.primary.model) return;
  if (scope) exportSettings().scope = scope;
  expMsg = ''; expHover = null; expPending = null; expXf = null; expView = null; expBmp.clear();
  const dlg = $('exportDialog');
  dlg.hidden = false;
  if (!dlg.open) dlg.showModal();
  // the preview opens in one-layer mode, on the layer it last showed or the first one
  try {
    if (!expSolo) { const d = exportData(), L = d ? expSoloRows(d) : []; if (L.length) expSolo = L[0].id; }
    renderExportDialog();
  } catch (e) { console.error(e); $('expNote').textContent = 'Could not read the board for export: ' + ((e && e.message) || e); }
}
function downloadBlob(u8, name, type) {
  const url = URL.createObjectURL(new Blob([u8], { type }));
  const link = document.createElement('a');
  link.href = url; link.download = name;
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
// vendor/clipper, loaded on first use (the panel writers fall back without it)
let clipperLoad = null;
function loadClipper() {
  if (window.ClipperLib) return Promise.resolve();
  return clipperLoad || (clipperLoad = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'vendor/clipper/clipper.js?v=6.4.2';
    s.onload = res; s.onerror = () => { clipperLoad = null; rej(new Error('Clipper did not load')); };
    document.head.appendChild(s);
  }));
}
async function runExport() {
  const d = exportData(), S = exportSettings(), scope = expScope();
  if (!d || expBusy) return;
  if (scope === 'panel' && !panelExportState().ok) return;
  const sel = S[d.format], gerber = d.format === 'gerber', base = expBase().replace(/[^\w.-]+/g, '_') || 'board';
  expBusy = true; expMsg = 'Writing the files…'; renderExportDialog();
  if (scope === 'panel') { panelExporting = true; syncPanelUI(); }
  await new Promise(r => setTimeout(r, 30)); // let the note paint before the work
  // the panel writers cut objects with holes or clear parts (and the ODB++ board step) with Clipper
  if (scope === 'panel') await loadClipper().catch(() => {});
  const t0 = performance.now();
  try {
    let files, outName, report = null;
    // the layer map applied: the files (Gerber) or job (ODB++) as the outputs say
    const map = expMap(d);
    const R = gerber ? ExportMap.applyGerber(d.entries, map, { names: sel.names, base: expBase(), scheme: S.scheme, panelOff: scope === 'panel' ? sel.panelOff : null, own: expOwnKinds(d) }) : ExportMap.applyOdb(d.files, map, { names: sel.names, panelOff: scope === 'panel' ? sel.panelOff : null });
    const left = R.unused.map(id => [String(id).split('/').pop(), 'not assigned to an output in the export window']);
    if (scope === 'panel') {
      const mixed = !!panelSettings.members.length;
      const P = mixed ? PanelExportMixed.flatPanel(panelP) : panelP;
      const guid = crypto.randomUUID ? crypto.randomUUID() : undefined, parts = mixed ? panelMixedParts() : panelParts();
      const src = variants.primary.source;
      const warn = expPartWarnings(expOutputs(d).filter(o => o.ins.length));
      const preface = mixed ? 'Mixed panel: every design converted and moved into the panel by CAMView; what is approximated is in the notes.'
        : 'Converted from ' + SRC_NAME[src.kind] + ' by CAMView (true lines, arcs and pad shapes; what is approximated is in the notes).';
      const pre = d.converted ? { notes: d.notes.concat(R.notes, warn), skipped: d.skipped.concat(left), preface } : { notes: R.notes.concat(warn), skipped: left };
      let x;
      const dn = mixed ? { designNames: panelMixedDesignNames() } : {};
      const memberSteps = d.memberSteps ? d.memberSteps.map(ch => {
        const cm = ExportMap.applyOdb(ch.files, map, { names: sel.names, panelOff: scope === 'panel' ? sel.panelOff : null });
        return { design: ch.design, files: cm.files, step: ch.step };
      }) : null;
      if (gerber) x = PanelExport.exportGerber(R.entries, P, Object.assign({ name: base, source: panelSourceName() || base, guid, parts, own: R.own, mixed }, dn, pre));
      else x = PanelExport.exportOdb(R.files, P, Object.assign({ name: base, source: panelSourceName() || base, step: d.step, parts, dropped: d.dropped, panel: R.panel, mixed, memberSteps }, dn, pre));
      files = x.files; report = x.report;
      outName = x.base + (gerber ? '-panel.zip' : '-panel.tgz');
    } else if (gerber) {
      files = R.entries.map(e => ({ name: base + '/' + e.name, data: e.text }));
      outName = base + '-gerber.zip';
    } else {
      files = [...R.files].map(([name, data]) => ({ name, data }));
      outName = base + '-odb.tgz';
    }
    const u8 = gerber ? PanelExport.zip(files) : await PanelExport.tgz(files);
    downloadBlob(u8, outName, gerber ? 'application/zip' : 'application/gzip');
    const mb = u8.length / 1048576;
    expMsg = `Saved ${outName}: ${files.length} files, ${mb >= 1 ? mb.toFixed(1) + ' MB' : Math.ceil(u8.length / 1024) + ' kB'} (${Math.round(performance.now() - t0)} ms).`;
    if (scope !== 'panel' && R.notes.length) expMsg += ' ' + R.notes.join(' ');
    if (scope === 'panel') {
      panelExportReport = Object.assign({ zipName: outName, copies: panelP.boards.length }, report);
      const errs = panelP.findings.filter(f => f.level === 'error').length;
      if (report.skipped.length) expMsg += ` Left out: ${report.skipped.length} file${report.skipped.length === 1 ? '' : 's'} (listed in the read-me).`;
      if (errs) expMsg += ` The panel has ${errs} open error${errs === 1 ? '' : 's'}; the read-me lists ${errs === 1 ? 'it' : 'them'}.`;
      panelExportMsg = expMsg;
    }
  } catch (e) {
    console.error(e);
    expMsg = 'Export failed: ' + ((e && e.message) || e);
    if (scope === 'panel') panelExportMsg = expMsg;
  } finally {
    expBusy = false;
    if (scope === 'panel') { panelExporting = false; syncPanelUI(); }
    renderExportDialog();
  }
}

// ---- wiring ----
{
  const sch = $('expScheme');
  sch.innerHTML = Object.entries(ExportFiles.SCHEMES).map(([k, s]) => `<option value="${k}">${escHtml(s.name)}</option>`).join('');
  const sel = () => exportSettings()[exportSettings().format];
  const changed = () => { expMsg = ''; saveExportSettings(); renderExportDialog(); };
  $('btnExport').onclick = () => openExportDialog();
  $('pnExport').onclick = () => openExportDialog('panel');
  $('expBoard').onclick = () => { exportSettings().scope = 'board'; changed(); };
  $('expPanel').onclick = () => { exportSettings().scope = 'panel'; changed(); };
  $('expFormat').onchange = e => { setExportSetting({ format: e.target.value }); expMsg = ''; renderExportDialog(); };
  $('expBase').oninput = e => { exportSettings().base = e.target.value; expMsg = ''; saveExportSettings(); };
  $('expBase').onchange = () => renderExportDialog();
  sch.onchange = e => { exportSettings().scheme = e.target.value; saveExportSettings(); };
  $('expAuto').onclick = () => {
    const d = exportData(); if (!d) return;
    const O = expOutputs(d).filter(o => o.ins.length);
    for (const o of O) o.out = '';
    const A = ExportFiles.autoNames(O, expBase(), exportSettings().scheme), pre = ExportFiles.prefix(expBase());
    for (const k in A) if (A[k].startsWith(pre)) A[k] = '*' + A[k].slice(pre.length);
    // the panel's own files keep what was typed for them
    for (const k in sel().names) if (k.startsWith('panel:')) A[k] = sel().names[k];
    sel().names = A;
    changed();
  };
  $('expOrig').onclick = () => { sel().names = {}; changed(); };
  // preview: buttons, wheel, drag, keys
  $('expZoomIn').onclick = () => expZoom(1.5);
  $('expZoomOut').onclick = () => expZoom(1 / 1.5);
  $('expFit').onclick = expFitView;
  $('expShowAll').onclick = () => { expSolo = null; renderExportDialog(); };
  $('expShowOne').onclick = () => { if (!expSolo) expStepSolo(1); };
  $('expPrevL').onclick = () => expStepSolo(-1);
  $('expNextL').onclick = () => expStepSolo(1);
  $('expPcol').onchange = e => { exportSettings().pcol = e.target.checked; saveExportSettings(); expBmp.clear(); drawExportPreview(); };
  $('expMarks').onchange = e => { exportSettings().guide = e.target.checked; saveExportSettings(); drawExportPreview(); };
  const pv = $('expPreview'), dpr = () => window.devicePixelRatio || 1;
  const at = e => { const r = pv.getBoundingClientRect(); return [(e.clientX - r.left) * dpr(), (e.clientY - r.top) * dpr()]; };
  pv.addEventListener('wheel', e => { e.preventDefault(); const [x, y] = at(e); expZoom(Math.pow(1.0015, -e.deltaY * (e.deltaMode === 1 ? 33 : 1)), x, y); }, { passive: false });
  // Mouse: drag pans. Touch: one finger pans, two fingers pinch-zoom about
  // them, double-tap fits (the wheel and the buttons still work too).
  let drag = null, epinch = null, epinchTapOK = false, epinchAt = 0;
  const eptrs = new Map(), etaps = new window.Gestures.TapTracker(450, 32);
  pv.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'mouse') {
      e.preventDefault();
      eptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (eptrs.size === 1) epinchTapOK = false;
      try { pv.setPointerCapture(e.pointerId); } catch (err) { /* already gone */ }
      if (eptrs.size === 2) {
        const [a, b] = [...eptrs.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        epinch = { d, mx, my, d0: d, mx0: mx, my0: my };
        epinchTapOK = true; epinchAt = performance.now();
        etaps.reset();
        drag = null;
        return;
      }
    } else if (e.button !== 0) return;
    drag = { x: e.clientX, y: e.clientY, F: expPreviewFrame(true) };
    pv.classList.add('drag');
  });
  pv.addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse') {
      if (eptrs.has(e.pointerId)) eptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (epinch && eptrs.size >= 2) {
        const [a, b] = [...eptrs.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, k = dpr();
        if (Math.abs(d - epinch.d0) > 8 || Math.hypot(mx - epinch.mx0, my - epinch.my0) > 8) epinchTapOK = false;
        const dx = (mx - epinch.mx) * k, dy = (my - epinch.my) * k;
        if (dx || dy) { const F = expPreviewFrame(true); expSetView(F.s, F.tx + dx, F.ty + dy); }
        expZoom(d / Math.max(epinch.d, 1), mx * k, my * k);
        epinch.d = d; epinch.mx = mx; epinch.my = my;
        return;
      }
    }
    if (!drag) return;
    const k = dpr();
    expSetView(drag.F.s, drag.F.tx + (e.clientX - drag.x) * k, drag.F.ty + (e.clientY - drag.y) * k);
  });
  const endDrag = () => { drag = null; pv.classList.remove('drag'); };
  pv.addEventListener('pointerup', e => {
    if (e.pointerType === 'mouse') { endDrag(); return; }
    eptrs.delete(e.pointerId);
    if (eptrs.size === 1 && epinch) {
      const [p] = [...eptrs.values()];
      drag = { x: p.x, y: p.y, F: expPreviewFrame(true) };
      epinch = null;
      return;
    }
    if (!eptrs.size) {
      const twoTap = epinchTapOK && performance.now() - epinchAt < 600;
      endDrag(); epinch = null;
      epinchTapOK = false;
      if (twoTap || etaps.tap(e.clientX, e.clientY)) { expFitView(); etaps.reset(); }
    }
  });
  pv.addEventListener('pointercancel', e => { if (e.pointerType !== 'mouse') eptrs.delete(e.pointerId); endDrag(); epinch = null; epinchTapOK = false; });
  pv.addEventListener('dblclick', expFitView);
  $('exportDialog').addEventListener('keydown', e => {
    if (e.target.matches('input:not([type=checkbox]), select') || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key;
    if (k === '+' || k === '=') expZoom(1.5); else if (k === '-') expZoom(1 / 1.5); else if (k === '0') expFitView();
    else if (k === '[' || k === 'ArrowLeft') expStepSolo(-1); else if (k === ']' || k === 'ArrowRight') expStepSolo(1);
    else return;
    e.preventDefault();
  });
  $('expStep').onclick = async () => {
    $('exportDialog').close();
    if (!mode3d) await set3D(true);
    if (view3d && mode3d) await view3d.openStep(); // once the 3D board is built
  };
  // the layer map: Add output, Automatic, links by drag or by two clicks, remove
  $('expAdd').onchange = e => {
    const v = e.target.value; e.target.value = '';
    if (!v) return;
    if (v === 'custom') { $('expCustom').hidden = false; $('expCustomName').value = ''; $('expCustomName').focus(); return; }
    const d = exportData(); if (!d) return;
    const c = ExportMap.catalog(exportSettings().format, expOutputs(d))[+v]; if (!c) return;
    expAddOutput({ kind: c.kind, side: c.side, plated: c.plated, name: c.name }, expPending && expPending.t === 'in' ? expPending.id : null);
  };
  const addCustom = () => {
    const n = $('expCustomName').value.trim(); if (!n) return;
    $('expCustom').hidden = true;
    expAddOutput({ kind: 'other', side: '', name: n }, expPending && expPending.t === 'in' ? expPending.id : null);
  };
  $('expCustomAdd').onclick = addCustom;
  $('expCustomName').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addCustom(); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); $('expCustom').hidden = true; } });
  $('expCustomCancel').onclick = () => { $('expCustom').hidden = true; };
  $('expReset').onclick = () => {
    const d = exportData(); if (!d) return;
    const sel = exportSettings()[d.format]; delete sel.map; delete sel.panelOff; sel.off = {};
    expPending = null; expMsg = ''; saveExportSettings(); renderExportDialog();
  };
  const box = $('expRows');
  const inOf = e => { const el = e.target.closest && e.target.closest('.expIn'); return el ? el.dataset.in : null; };
  const outOf = e => { const el = e.target.closest && e.target.closest('.expOut'); return el ? el.dataset.id : null; };
  const partOf = () => null; // panel layers are ticked per output, not linked
  const linkTo = (t, id, outId) => expLink(id, outId);
  const LEFT = '.expIn';
  const pt = e => { const R = box.getBoundingClientRect(); return [e.clientX - R.left + box.scrollLeft, e.clientY - R.top + box.scrollTop]; };
  const portAt = (el, right) => { const R = box.getBoundingClientRect(), q = el.getBoundingClientRect(); return [(right ? q.right : q.left) - R.left + box.scrollLeft, q.top + q.height / 2 - R.top + box.scrollTop]; };
  let wire = null; // a link being dragged: { t: 'in' | 'part' | 'out', id, x, y, moved }
  box.addEventListener('pointerdown', e => {
    if (e.button !== 0 || e.target.closest('input, button, select')) return;
    const i = inOf(e), pa = i == null ? partOf(e) : null, o = i == null && pa == null ? outOf(e) : null;
    if (i == null && pa == null && o == null) return;
    // an output is dragged from its port; its label is a click (solo)
    if (o != null && !e.target.classList.contains('port')) return;
    wire = { t: i != null ? 'in' : pa != null ? 'part' : 'out', id: i != null ? i : pa != null ? pa : o, x: e.clientX, y: e.clientY, moved: false, el: e.target.closest('.expIn, .expPart, .expOut') };
    box.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  box.addEventListener('pointermove', e => {
    if (!wire) return;
    if (!wire.moved && Math.hypot(e.clientX - wire.x, e.clientY - wire.y) < 4) return;
    wire.moved = true; box.classList.add('linking');
    // near the list's top or bottom edge: scroll it, so a far row can be reached
    const BR = box.getBoundingClientRect();
    if (e.clientY < BR.top + 24) box.scrollTop -= 14; else if (e.clientY > BR.bottom - 24) box.scrollTop += 14;
    const left = wire.t !== 'out', from = portAt(wire.el.querySelector('.port'), left), to = pt(e);
    drawExpWires(left ? [from, to] : [to, from]);
    const over = document.elementFromPoint(e.clientX, e.clientY), tgt = over && over.closest(left ? '.expOut' : LEFT);
    for (const el of box.querySelectorAll('.drop')) if (el !== tgt) el.classList.remove('drop');
    if (tgt) tgt.classList.add('drop');
  });
  const endWire = e => {
    if (!wire) return;
    const w = wire; wire = null; box.classList.remove('linking');
    for (const el of box.querySelectorAll('.drop')) el.classList.remove('drop');
    if (!w.moved) { // a click: pick it, or link it to what was picked on the other side
      if (w.t === 'in') { expPickInput(w.id); return; }
      if (expPending && expPending.t === 'in') { const p = expPending; expPending = null; expLink(p.id, w.id); return; }
      expPending = expPending && expPending.t === 'out' && expPending.id === w.id ? null : { t: 'out', id: w.id };
      renderExportDialog(); return;
    }
    const over = e && document.elementFromPoint(e.clientX, e.clientY), tgt = over && over.closest(w.t === 'out' ? LEFT : '.expOut');
    if (tgt) { w.t === 'out' ? linkTo(tgt.dataset.part != null ? 'part' : 'in', tgt.dataset.part != null ? tgt.dataset.part : tgt.dataset.in, w.id) : linkTo(w.t, w.id, tgt.dataset.id); return; }
    // an input dropped on the outputs' free space: a new output for it, from the menu
    if (w.t === 'in' && over && over.closest('#expOuts')) { expPending = { t: 'in', id: w.id }; renderExportDialog(); $('expAdd').focus(); expMsg = ''; $('expNote').textContent = 'Choose the output for this layer in “Add output…”.'; return; }
    drawExpWires();
  };
  box.addEventListener('pointerup', endWire);
  box.addEventListener('pointercancel', () => { wire = null; box.classList.remove('linking'); drawExpWires(); });
  $('expWires').addEventListener('click', e => { const g = e.target.closest('.wire'); if (g) g.dataset.part != null ? expSetPart(g.dataset.out, g.dataset.part, false) : expUnlink(g.dataset.in, g.dataset.out); });
  // keyboard: the layer and output rows are buttons, arrows move inside their
  // list, the wires come off with Enter. Tab reaches them in reading order.
  box.addEventListener('focusin', e => {
    const r = e.target.closest('.expIn'), o = e.target.closest('.expOut'), pa = e.target.closest('.expPart'), tk = e.target.closest('.tk');
    if (r) expStop.in = ExpRows.key(r.dataset);
    if (pa && !r) { // a panel layer row: show it in the preview, as a hover does
      expStop.part = ExpRows.key(pa.dataset);
      if (!expHover || expHover.t !== 'part' || expHover.id !== pa.dataset.part) { expHover = { t: 'part', id: pa.dataset.part }; drawExportPreview(); drawExpWires(); }
      return;
    }
    if (tk) { // a tick box: preview the panel layer it toggles, as a hover does
      if (!expHover || expHover.t !== 'part' || expHover.id !== tk.dataset.part) { expHover = { t: 'part', id: tk.dataset.part }; drawExportPreview(); drawExpWires(); }
      return;
    }
    if (o && e.target.classList.contains('lbl')) expStop.out = ExpRows.key(o.dataset);
  });
  box.addEventListener('focusout', e => {
    const pa = e.target.closest('.expPart'), tk = e.target.closest('.tk');
    if (pa) {
      const to = e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest('.expPart');
      if (to) return;
      if (expHover && expHover.t === 'part' && expHover.id === pa.dataset.part) { expHover = null; drawExportPreview(); drawExpWires(); }
      return;
    }
    if (tk) {
      const to = e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest('.tk[data-part="' + tk.dataset.part + '"]');
      if (to) return;
      if (expHover && expHover.t === 'part' && expHover.id === tk.dataset.part) { expHover = null; drawExportPreview(); drawExpWires(); }
    }
  });
  box.addEventListener('keydown', e => {
    const wireG = e.target.closest('.wire');
    if (wireG) { if (ExpRows.activates(e.key)) { e.preventDefault(); expUnlink(wireG.dataset.in, wireG.dataset.out); } return; }
    const partEl = e.target.closest('.expPart');
    if (partEl && !e.target.closest('input, select, textarea, button')) {
      const rows = [...$('expIns').querySelectorAll('.expPart')], i = rows.indexOf(partEl);
      const t = i < 0 ? -1 : ExpRows.step(e.key, i, rows.length, 8);
      if (t >= 0) { e.preventDefault(); rows[t].focus(); rows[t].scrollIntoView({ block: 'nearest' }); expStop.part = ExpRows.key(rows[t].dataset); }
      return;
    }
    const inEl = e.target.closest('.expIn'), outEl = e.target.closest('.expOut');
    if ((!inEl && !outEl) || e.target.closest('input, select, textarea, button')) return;
    const row = inEl || outEl, list = inEl ? $('expIns') : $('expOuts');
    const rows = [...list.children].filter(el => (inEl ? el.dataset.in != null : el.dataset.id != null));
    const i = rows.indexOf(row); if (i < 0) return;
    const t = ExpRows.step(e.key, i, rows.length, 8);
    if (t >= 0) {
      e.preventDefault();
      const el = inEl ? rows[t] : rows[t].querySelector('.lbl');
      if (el) { el.focus(); el.scrollIntoView({ block: 'nearest' }); }
      expStop[inEl ? 'in' : 'out'] = ExpRows.key(rows[t].dataset);
      return;
    }
    if (!ExpRows.activates(e.key)) return;
    e.preventDefault();
    inEl ? expPickInput(inEl.dataset.in) : expPickOutput(row.dataset.id);
  });
  box.addEventListener('change', e => { if (e.target.classList.contains('nm')) renderExportDialog(); });
  box.addEventListener('input', e => {
    const id = outOf(e); if (id == null || !e.target.classList.contains('nm')) return;
    const d = exportData(), s = sel(); if (!d) return;
    const o = expOutputs(d).find(q => q.id === id); if (!o || e.target.readOnly) return;
    let v = d.format === 'odb' ? ExportFiles.odbName(e.target.value) : e.target.value.trim();
    // a field after the prefix: stored as '*rest', so it follows the Name (a full name typed in it is taken as it is)
    const pre = ExportFiles.prefix(expBase());
    if (v && e.target.dataset.pre && !v.toLowerCase().startsWith(pre.toLowerCase())) v = '*' + v;
    const full = d.format === 'gerber' ? ExportFiles.expandName(v, expBase()) : v;
    if (!v || full.toLowerCase() === String(o.file).toLowerCase() && !s.names[id]) delete s.names[id]; else s.names[id] = v;
    expMsg = ''; saveExportSettings();
  });
  box.addEventListener('click', e => {
    const id = outOf(e); if (id == null) return;
    if (e.target.classList.contains('rm')) {
      expEditMap(m => { m.outs = m.outs.filter(o => o.id !== id); m.links = m.links.filter(l => l[1] !== id); });
      delete sel().names[id]; if (sel().panelOff) delete sel().panelOff[id]; if (expSolo === id) expSolo = null; saveExportSettings();
      return;
    }
    const tk = e.target.closest('.tk'); if (tk) { expSetPart(id, tk.dataset.part); return; }
    if (!e.target.classList.contains('lbl') && !e.target.closest('.lbl')) return;
    expPickOutput(id);
  });
  box.addEventListener('mouseover', e => {
    if (wire) return;
    const g = e.target.closest && e.target.closest('.wire');
    const pe = e.target.closest && e.target.closest('.expPart, .tk, .expTickHead .sym');
    const i = inOf(e), o = outOf(e), h = pe ? { t: 'part', id: pe.dataset.part } : i != null ? { t: 'in', id: i } : o != null ? { t: 'out', id: o } : g ? (g.dataset.part != null ? { t: 'part', id: g.dataset.part } : { t: 'out', id: g.dataset.out }) : null;
    if (JSON.stringify(h) !== JSON.stringify(expHover)) { expHover = h; drawExportPreview(); drawExpWires(); }
  });
  box.addEventListener('mouseleave', () => { if (expHover) { expHover = null; drawExportPreview(); drawExpWires(); } });
  $('expGo').onclick = e => { e.preventDefault(); trackWork(runExport()); };
  $('expClose').onclick = e => { e.preventDefault(); $('exportDialog').close(); };
  window.addEventListener('resize', () => { if ($('exportDialog').open) { drawExportPreview(); drawExpWires(); } });
  // the headings follow the map's columns whenever they change size (first open, scope, names)
  if (window.ResizeObserver) new ResizeObserver(() => { if ($('exportDialog').open) drawExpWires(); }).observe(box);
}
