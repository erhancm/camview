'use strict';
// Export window: the board or the panel as Gerber + Excellon or ODB++, with the
// layers to include, their file names and a preview. Settings are kept per
// board (same key as the panel settings), in this browser.
const EXPORT_KEY = 'camview-export';
let exportSettingsKey = null, expSet = null, expBusy = false, expMsg = '', expHover = null;

function exportStore() { try { return JSON.parse(localStorage.getItem(EXPORT_KEY)) || {}; } catch (e) { return {}; } }
function exportSettings() {
  const key = panelDesignKey();
  if (expSet && exportSettingsKey === key) return expSet;
  const own = (exportStore().designs || {})[key], kind = variants.primary.source && variants.primary.source.kind;
  exportSettingsKey = key;
  expSet = Object.assign({ format: (panelSettings && panelSettings.out) || (kind === 'odb' ? 'odb' : 'gerber'), scope: '', scheme: 'protel', base: '' }, own || {});
  expSet.gerber = Object.assign({ off: {}, names: {} }, expSet.gerber);
  expSet.odb = Object.assign({ off: {}, names: {} }, expSet.odb);
  expSet.extrasOff = Object.assign({}, expSet.extrasOff);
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
    localStorage.setItem(EXPORT_KEY, JSON.stringify(st));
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
  if (expCache && expCache.M === M && expCache.format === format && expCache.scope === scope) return expCache;
  const name = panelSourceName() || 'board', d = { M, format, scope, name, notes: [], skipped: [] };
  if (format === src.kind) {
    if (format === 'gerber') d.entries = src.entries; else { d.files = src.files; d.step = M.step; }
  } else {
    const B = src.kind === 'gerber' ? PanelConvert.fromGerber(src.entries, { name })
      : src.kind === 'odb' ? PanelConvert.fromOdb(src.files, { name, step: M.step })
      : PanelConvert.fromPads(M, { name, k: unitMM(M.units), odb: src.odb && M.odb ? PanelConvert.fromOdb(src.odb.files, { name, step: M.odb.step }) : null });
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
  for (const r of d.rows) r.nums = previewNums(r, d);
  return (expCache = d);
}
// The viewer's layers that show a row, for the preview.
function previewNums(r, d) {
  const M = d.M, has = n => M.layers[n] && M.byLayer[n] && M.byLayer[n].length;
  if (d.format === 'gerber' && !d.converted && M.layerSources) return Object.keys(M.layerSources).filter(n => M.layerSources[n].includes(r.id) && has(n));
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
  if (expBmp.has(num)) return expBmp.get(num);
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
  if (F.panel && panelP) { g.setTransform(...F.xf); expPanelLayer(g, num === 'DRILL' ? { kind: 'drill' } : num === 'BOARD' ? { kind: 'outline' } : row, F.k, minW); }
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalCompositeOperation = 'source-in';
  g.fillStyle = num === 'DRILL' ? '#9aa4ae' : (l && l.color) || '#c0c0c0';
  g.fillRect(0, 0, c.width, c.height);
  expBmp.set(num, c);
  return c;
}
// What the panel export adds to a layer (panel-export.js exportGerber): the panel edge on every
// fabrication layer, fiducials and plated tooling pads on outer copper and mask, the panel texts on
// silkscreen, the panel edge or routed contour on the outline, tooling holes and mouse bites in the drill.
function expPanelLayer(g, row, k, minW) {
  if (!row) return;
  const P = panelP, K = P.marks, M = K.params, side = row.side || 'top', mill = P.settings.method === 'milling';
  const disc = (x, y, d) => { g.moveTo((x + d / 2) / k, y / k); g.arc(x / k, y / k, d / 2 / k, 0, 2 * Math.PI); };
  const edge = () => { g.lineWidth = Math.max(0.1 / k, minW); g.strokeRect(0, 0, P.w / k, P.h / k); };
  const poly = p => { g.moveTo(p[0] / k, p[1] / k); for (let i = 2; i < p.length; i += 2) g.lineTo(p[i] / k, p[i + 1] / k); };
  const tools = M.tool.plated ? K.tools : [], ring = 0.3, cut = (P.holes || []).filter(h => h.plated);
  const pads = (fid, grow) => {
    g.beginPath();
    for (const f of K.fids) if (f.side === side) disc(f.x, f.y, fid);
    for (const t of tools) disc(t.x, t.y, M.tool.d + grow);
    for (const h of cut) disc(h.x, h.y, h.d + grow);
    g.fill();
  };
  g.beginPath();
  switch (row.kind) {
    case 'copper':
      edge();
      if (side !== 'inner') pads(M.fid.d, 2 * ring);
      break;
    case 'mask': edge(); pads(M.fid.mask, 2 * ring + 0.1); break;
    case 'paste': edge(); break;
    case 'silk': {
      edge();
      let w = 0; g.beginPath();
      for (const t of K.texts) if (!t.missing && (t.side || 'top') === side) { const st = Panel.textStrokes(t, P, panelSourceName() || 'board'); st.lines.forEach(poly); w = Math.max(w, st.w); }
      g.lineWidth = Math.max(w / k, minW); g.stroke();
      break;
    }
    case 'outline':
      if (mill && P.mill && P.mill.contour) {
        g.lineWidth = Math.max(0.1 / k, minW);
        for (const l of P.mill.contour.loops) { poly(PanelMill.sample(l, Math.PI / 36)); g.closePath(); }
        g.stroke();
      } else edge();
      break;
    case 'drill': {
      const plated = row.plated, pick = pl => plated == null || plated === pl;
      g.beginPath();
      for (const t of K.tools) if (pick(!!M.tool.plated)) disc(t.x, t.y, M.tool.d);
      if (mill && P.mill && pick(false)) for (const b of P.mill.bites) disc(b.x, b.y, b.d);
      for (const h of P.holes || []) if (pick(!!h.plated)) disc(h.x, h.y, h.d);
      g.fill();
      break;
    }
  }
}
// The panel overlay of the main view (rails, edge, V-scores / milling, fiducials, tooling holes), drawn
// into the preview: the main view's context and transform are swapped for the preview's while it draws.
function expPanelMarks(g, F) {
  if (!panelP) return;
  const keep = { ctx, s: view.s, ox: view.ox, oy: view.oy, dpr: view.dpr, flip: view.flip, side: view.side, inst: curInst, spot: panelSpot };
  try {
    ctx = g; Object.assign(view, { s: F.s, ox: F.tx, oy: F.ty, dpr: 1, flip: false, side: 'top' }); curInst = null; panelSpot = null;
    g.save(); drawPanelOverlay(true); g.restore();
  } catch (e) { console.error(e); }
  finally {
    ctx = keep.ctx; Object.assign(view, { s: keep.s, ox: keep.ox, oy: keep.oy, dpr: keep.dpr, flip: keep.flip, side: keep.side }); curInst = keep.inst; panelSpot = keep.spot;
  }
}
// The rows the preview steps through in one-layer mode: those with something to draw.
const expSoloRows = d => d.rows.filter(r => r.nums.length);
function expStepSolo(dir) {
  const d = exportData(); if (!d) return;
  const list = expSoloRows(d); if (!list.length) return;
  const i = list.findIndex(r => r.id === expSolo);
  expSolo = list[i < 0 ? (dir > 0 ? 0 : list.length - 1) : (i + dir + list.length) % list.length].id;
  renderExportDialog();
  const el = [...$('expRows').children].find(e => e.dataset.id === expSolo);
  if (el) el.scrollIntoView({ block: 'nearest' });
}
function drawExportPreview(moving) {
  const d = exportData(), c = $('expPreview');
  if (!d || $('exportDialog').hidden || !$('exportDialog').open) return;
  const F = expPreviewFrame(moving), B = expXf, g = c.getContext('2d'), S = exportSettings(), sel = S[d.format];
  g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, c.width, c.height);
  g.fillStyle = '#161616'; g.fillRect(0, 0, c.width, c.height);
  if (F.panel && S.guide) { g.setTransform(...F.xf); g.fillStyle = '#1f2a22'; g.fillRect(0, 0, panelP.w / F.k, panelP.h / F.k); }
  // the bitmaps' view to the current one (identity once settled)
  const r = F.s / B.s, put = bmp => { g.setTransform(r, 0, 0, r, F.tx - r * B.tx, F.ty - r * B.ty); g.drawImage(bmp, 0, 0); };
  const hover = expHover && d.rows.find(q => q.id === expHover);
  let note = '';
  const solo = expSolo && (hover || d.rows.find(q => q.id === expSolo));
  if (solo) {
    // one layer on its own
    g.globalAlpha = 1;
    for (const n of solo.nums) put(expLayerBitmap(n, solo));
    note = solo.label + (sel.off[solo.id] ? ' (left out of the export)' : '') + (solo.nums.length ? '' : ': no preview (no matching layer in the view)') + '.';
  } else {
    // stacking: bottom side first, top side last, holes and outline on top
    const z = q => (q.kind === 'drill' || q.kind === 'outline' ? 3 : q.side === 'bottom' ? 0 : q.side === 'inner' ? 1 : 2);
    const shown = d.rows.filter(q => !sel.off[q.id] && q.nums.length).sort((a, b) => z(a) - z(b) || (a.kind === 'copper' ? b.idx - a.idx : 0));
    const drawn = new Set();
    // the outline as a faint guide when it is not exported
    if (!shown.some(q => q.nums.includes('BOARD')) && variants.primary.model.byLayer.BOARD) { g.globalAlpha = 0.25; put(expLayerBitmap('BOARD', { kind: 'outline' })); }
    for (const q of shown) for (const n of q.nums) {
      if (drawn.has(n)) continue;
      drawn.add(n);
      g.globalAlpha = hover && hover !== q && !hover.nums.includes(n) ? 0.18 : q.side === 'bottom' && !hover ? 0.7 : 1;
      put(expLayerBitmap(n, q));
    }
    if (hover && sel.off[hover.id]) { g.globalAlpha = 0.5; for (const n of hover.nums) put(expLayerBitmap(n, hover)); }
    const without = d.rows.filter(q => !q.nums.length && !sel.off[q.id]).length;
    note = (hover && !hover.nums.length ? hover.label + ': no preview. ' : '') + (without ? without + ' chosen file' + (without === 1 ? '' : 's') + ' not drawn here (no matching layer in the view).' : '');
  }
  g.globalAlpha = 1;
  if (F.panel && S.guide) expPanelMarks(g, F);
  g.setTransform(1, 0, 0, 1, 0, 0);
  const zoom = Math.round(F.s / F.fit * 100);
  $('expPrevNote').textContent = (zoom !== 100 ? 'Zoom ' + zoom + ' %. ' : '') + note;
}

// ---- the window ----
function renderExportDialog() {
  const S = exportSettings(), d = exportData(), can = !!d;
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
  $('expOrig').disabled = !can;
  $('expOrig').title = gerber ? 'Back to the source file names' : 'Back to the job\'s layer names';
  $('expShowAll').classList.toggle('on', !expSolo); $('expShowOne').classList.toggle('on', !!expSolo);
  $('expPrevL').disabled = $('expNextL').disabled = !can;
  $('expMarksL').hidden = scope !== 'panel'; $('expMarks').checked = !!S.guide;
  renderExportExtras(scope, gerber);
  const box = $('expRows');
  if (!can) { box.innerHTML = '<p class="note">Export needs a board opened from Gerber files, an ODB++ job or a PADS layout.</p>'; $('expGo').disabled = true; return; }
  const sel = S[S.format], odbN = gerber ? null : ExportFiles.odbNames(d.rows, sel.names);
  if (expSolo && !d.rows.some(r => r.id === expSolo)) expSolo = null;
  box.innerHTML = d.rows.map(r => {
    const on = !sel.off[r.id], nm = gerber ? (sel.names[r.id] || r.out) : r.keepName ? r.out : (sel.names[r.id] || r.out);
    const ro = !gerber && r.keepName, bad = odbN && odbN.clash.includes(r.id);
    const src = gerber && d.converted ? '' : String(r.id).replace(/\\/g, '/').split('/').pop();
    return `<div class="expRow${on ? '' : ' off'}${r.id === expSolo ? ' solo' : ''}" data-id="${escHtml(r.id)}">` +
      `<input type="checkbox"${on ? ' checked' : ''}${r.fixed ? ' disabled title="ODB++ drill spans and components refer to the copper layers by name: they always go out"' : ''}>` +
      `<span class="lbl" title="${escHtml(r.label)}: click to see it on its own">${escHtml(r.label)}</span>` +
      `<input class="nm" spellcheck="false" value="${escHtml(nm)}"${ro ? ' readonly title="Drill spans and components refer to this ODB++ layer by name: it keeps it"' : gerber ? '' : bad ? ' style="border-color:#c33" title="Another layer has this name: it keeps its own"' : ' title="ODB++ layer name (lower case letters, digits, _ + - .)"'}>` +
      `<span class="src" title="${escHtml(r.id)}">${src && src !== nm ? escHtml(src) : ''}</span></div>`;
  }).join('');
  const n = d.rows.filter(r => !sel.off[r.id]).length, clashes = odbN ? odbN.clash.length : 0;
  $('expAll').checked = n === d.rows.length; $('expAll').indeterminate = n > 0 && n < d.rows.length;
  $('expGo').disabled = expBusy || (scope === 'panel' && !panelExportState().ok) || !n;
  $('expGo').textContent = expBusy ? 'Writing…' : 'Export ' + (scope === 'panel' ? 'panel' : 'board') + (gerber ? ' (.zip)' : ' (.tgz)');
  const st = scope === 'panel' ? panelExportState() : null;
  $('expNote').textContent = expMsg || (st && !st.ok ? st.why : clashes ? clashes + ' layer name' + (clashes === 1 ? ' is' : 's are') + ' taken by another layer and stay' + (clashes === 1 ? 's' : '') + ' as in the job.'
    : (d.converted ? 'Converted from ' + SRC_NAME[variants.primary.source.kind] + ': lines, arcs and pad shapes are kept; anything approximated is listed in the read-me. ' : '') +
      (scope === 'panel' ? 'The panel package also holds what the panel adds (' + (gerber ? 'V-score / mill files, job file, ' : '') + 'fabrication drawing PDF, read-me, settings' + (panelParts().length ? ', assembly XY' : '') + ').'
        : gerber ? (d.converted ? '' : 'The files as they are, under the names above; a Gerber job file in the set is rewritten to match.') : 'The ODB++ job without the layers left out.'));
  drawExportPreview();
}
// What a panel package holds besides the layers; each can be left out (matched on the file name).
const EXP_EXTRAS = [
  ['pdf', 'Fabrication drawing (PDF)', /-panel-fab\.pdf$/],
  ['svg', 'Panel drawing (SVG)', /-panel-drawing\.svg$/],
  ['job', 'Gerber job file', /-panel\.gbrjob$/, 'gerber'],
  ['xy', 'Assembly XY (CSV)', /-panel-xy\.csv$/, 'parts'],
  ['json', 'Panel settings (CAMView)', /-panel\.json$/],
  ['readme', 'Read-me', /(^|\/)README\.txt$/],
];
function renderExportExtras(scope, gerber) {
  const box = $('expExtras'), off = exportSettings().extrasOff;
  box.hidden = scope !== 'panel';
  if (box.hidden) return;
  const parts = panelParts().length;
  box.innerHTML = '<span class="grp">Also in the panel package</span>' + EXP_EXTRAS.filter(([, , , need]) => need !== 'gerber' || gerber).map(([id, label, , need]) => {
    const na = need === 'parts' && !parts;
    return `<label${na ? ' title="The board has no components with positions"' : ''}><input type="checkbox" data-x="${id}"${!off[id] && !na ? ' checked' : ''}${na ? ' disabled' : ''}>${label}</label>`;
  }).join('');
}
// The package without the extras left out; the read-me (when kept) says which.
function dropExtras(files, gerber) {
  const off = exportSettings().extrasOff, out = [], gone = [];
  const drop = EXP_EXTRAS.filter(([id, , , need]) => off[id] && (need !== 'gerber' || gerber));
  for (const f of files) { if (drop.some(([, , re]) => re.test(f.name))) gone.push(f.name.split('/').pop()); else out.push(f); }
  if (gone.length) for (const f of out) if (/(^|\/)README\.txt$/.test(f.name)) f.data = String(f.data).replace(/\n*$/, '\n\nLeft out of this package in the export window: ' + gone.join(', ') + '.\n');
  return out;
}
function openExportDialog(scope) {
  if (!variants.primary.model) return;
  if (scope) exportSettings().scope = scope;
  expMsg = ''; expHover = null; expXf = null; expView = null; expBmp.clear();
  const dlg = $('exportDialog');
  dlg.hidden = false;
  if (!dlg.open) dlg.showModal();
  try { renderExportDialog(); } catch (e) { console.error(e); $('expNote').textContent = 'Could not read the board for export: ' + ((e && e.message) || e); }
}
// The ODB++ job as chosen: layers left out, the rest under their new names.
const expOdbFiles = (d, sel) => ExportFiles.odbRename(ExportFiles.odbFilter(d.files, sel.off), ExportFiles.odbNames(d.rows, sel.names).names);
function downloadBlob(u8, name, type) {
  const url = URL.createObjectURL(new Blob([u8], { type }));
  const link = document.createElement('a');
  link.href = url; link.download = name;
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
async function runExport() {
  const d = exportData(), S = exportSettings(), scope = expScope();
  if (!d || expBusy) return;
  if (scope === 'panel' && !panelExportState().ok) return;
  const sel = S[d.format], gerber = d.format === 'gerber', base = expBase().replace(/[^\w.-]+/g, '_') || 'board';
  expBusy = true; expMsg = 'Writing the files…'; renderExportDialog();
  if (scope === 'panel') { panelExporting = true; syncPanelUI(); }
  await new Promise(r => setTimeout(r, 30)); // let the note paint before the work
  const t0 = performance.now();
  try {
    let files, outName, report = null;
    if (scope === 'panel') {
      const guid = crypto.randomUUID ? crypto.randomUUID() : undefined, parts = panelParts();
      const left = d.rows.filter(r => sel.off[r.id]).map(r => [String(r.id).split('/').pop(), 'left out in the export window']);
      const src = variants.primary.source;
      const pre = d.converted ? { notes: d.notes, skipped: d.skipped.concat(left), preface: 'Converted from ' + SRC_NAME[src.kind] + ' by CAMView (true lines, arcs and pad shapes; what is approximated is in the notes).' } : { skipped: left };
      let x;
      if (gerber) {
        const names = ExportFiles.outNames(d.rows, sel);
        x = PanelExport.exportGerber(d.entries.filter(e => !sel.off[e.name]), panelP, Object.assign({ name: base, source: panelSourceName() || base, guid, parts, outName: n => names[n] }, pre));
      } else {
        x = PanelExport.exportOdb(expOdbFiles(d, sel), panelP, Object.assign({ name: base, source: panelSourceName() || base, step: d.step, parts, dropped: d.dropped }, pre));
      }
      files = dropExtras(x.files, gerber); report = x.report;
      outName = x.base + (gerber ? '-panel.zip' : '-panel.tgz');
    } else if (gerber) {
      files = ExportFiles.gerberFiles(d.entries, sel, base + '/');
      outName = base + '-gerber.zip';
    } else {
      files = [...expOdbFiles(d, sel)].map(([name, data]) => ({ name, data }));
      outName = base + '-odb.tgz';
    }
    const u8 = gerber ? PanelExport.zip(files) : await PanelExport.tgz(files);
    downloadBlob(u8, outName, gerber ? 'application/zip' : 'application/gzip');
    const mb = u8.length / 1048576;
    expMsg = `Saved ${outName}: ${files.length} files, ${mb >= 1 ? mb.toFixed(1) + ' MB' : Math.ceil(u8.length / 1024) + ' kB'} (${Math.round(performance.now() - t0)} ms).`;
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
  const rowOf = e => { const el = e.target.closest('.expRow'); return el && el.dataset.id; };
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
    sel().names = ExportFiles.autoNames(d.rows, expBase(), exportSettings().scheme);
    changed();
  };
  $('expOrig').onclick = () => { sel().names = {}; changed(); };
  $('expExtras').addEventListener('change', e => {
    const id = e.target.dataset.x; if (!id) return;
    const off = exportSettings().extrasOff;
    if (e.target.checked) delete off[id]; else off[id] = true;
    expMsg = ''; saveExportSettings();
  });
  // preview: buttons, wheel, drag, keys
  $('expZoomIn').onclick = () => expZoom(1.5);
  $('expZoomOut').onclick = () => expZoom(1 / 1.5);
  $('expFit').onclick = expFitView;
  $('expShowAll').onclick = () => { expSolo = null; renderExportDialog(); };
  $('expShowOne').onclick = () => { if (!expSolo) expStepSolo(1); };
  $('expPrevL').onclick = () => expStepSolo(-1);
  $('expNextL').onclick = () => expStepSolo(1);
  $('expMarks').onchange = e => { exportSettings().guide = e.target.checked; saveExportSettings(); drawExportPreview(); };
  const pv = $('expPreview'), dpr = () => window.devicePixelRatio || 1;
  const at = e => { const r = pv.getBoundingClientRect(); return [(e.clientX - r.left) * dpr(), (e.clientY - r.top) * dpr()]; };
  pv.addEventListener('wheel', e => { e.preventDefault(); const [x, y] = at(e); expZoom(Math.pow(1.0015, -e.deltaY * (e.deltaMode === 1 ? 33 : 1)), x, y); }, { passive: false });
  let drag = null;
  pv.addEventListener('pointerdown', e => { if (e.button !== 0) return; const F = expPreviewFrame(true); drag = { x: e.clientX, y: e.clientY, F }; pv.setPointerCapture(e.pointerId); pv.classList.add('drag'); });
  pv.addEventListener('pointermove', e => { if (!drag) return; const k = dpr(); expSetView(drag.F.s, drag.F.tx + (e.clientX - drag.x) * k, drag.F.ty + (e.clientY - drag.y) * k); });
  const endDrag = () => { drag = null; pv.classList.remove('drag'); };
  pv.addEventListener('pointerup', endDrag); pv.addEventListener('pointercancel', endDrag);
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
  $('expAll').onchange = e => {
    const d = exportData(); if (!d) return;
    const s = sel(); s.off = {};
    if (!e.target.checked) for (const r of d.rows) if (!r.fixed) s.off[r.id] = true;
    changed();
  };
  const box = $('expRows');
  box.addEventListener('change', e => {
    const id = rowOf(e); if (id == null) return;
    const s = sel();
    if (e.target.type === 'checkbox') { if (e.target.checked) delete s.off[id]; else s.off[id] = true; changed(); }
    else if (e.target.classList.contains('nm')) renderExportDialog(); // ODB++ name clashes
  });
  box.addEventListener('input', e => {
    const id = rowOf(e); if (id == null || !e.target.classList.contains('nm')) return;
    const d = exportData(), r = d && d.rows.find(q => q.id === id), s = sel();
    if (!r || r.keepName && d.format === 'odb') return;
    const v = d.format === 'odb' ? ExportFiles.odbName(e.target.value) : e.target.value.trim();
    if (!v || v.toLowerCase() === String(r.out).toLowerCase()) delete s.names[id]; else s.names[id] = v;
    expMsg = ''; saveExportSettings();
  });
  box.addEventListener('click', e => {
    if (!e.target.classList.contains('lbl')) return;
    const id = rowOf(e); if (id == null) return;
    expSolo = expSolo === id ? null : id; renderExportDialog();
  });
  box.addEventListener('mouseover', e => { const id = rowOf(e); if (id !== expHover) { expHover = id; drawExportPreview(); } });
  box.addEventListener('mouseleave', () => { expHover = null; drawExportPreview(); });
  $('expGo').onclick = e => { e.preventDefault(); trackWork(runExport()); };
  $('expClose').onclick = e => { e.preventDefault(); $('exportDialog').close(); };
  window.addEventListener('resize', () => { if ($('exportDialog').open) drawExportPreview(); });
}
