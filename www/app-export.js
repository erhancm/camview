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
  expSet.odb = Object.assign({ off: {} }, expSet.odb);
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
const expBmp = new Map(); // layer num -> tinted bitmap at the preview size
let expXf = null;
function expPreviewFrame() {
  const c = $('expPreview'), dpr = window.devicePixelRatio || 1, W = c.clientWidth * dpr, H = c.clientHeight * dpr;
  if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
  const M = variants.primary.model, k = unitMM(M.units), panel = expScope() === 'panel';
  const bb = panel ? [0, 0, panelP.w / k, panelP.h / k] : panelBoardData().bb.map(v => v / k);
  const s = Math.min(W / (bb[2] - bb[0]), H / (bb[3] - bb[1])) * 0.94;
  const xf = [s, 0, 0, -s, (W - s * (bb[2] - bb[0])) / 2 - s * bb[0], (H + s * (bb[3] - bb[1])) / 2 + s * bb[1]];
  const key = xf.join(',') + (panel ? 'p' : 'b');
  if (!expXf || expXf.key !== key) { expBmp.clear(); expXf = { key, xf, s, W, H, panel, k }; }
  return expXf;
}
function expLayerBitmap(num) {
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
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalCompositeOperation = 'source-in';
  g.fillStyle = num === 'DRILL' ? '#9aa4ae' : (l && l.color) || '#c0c0c0';
  g.fillRect(0, 0, c.width, c.height);
  expBmp.set(num, c);
  return c;
}
function drawExportPreview() {
  const d = exportData(), c = $('expPreview');
  if (!d || $('exportDialog').hidden || !$('exportDialog').open) return;
  const F = expPreviewFrame(), g = c.getContext('2d'), sel = exportSettings()[d.format];
  g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, c.width, c.height);
  g.fillStyle = '#161616'; g.fillRect(0, 0, c.width, c.height);
  if (F.panel) { g.setTransform(...F.xf); g.fillStyle = '#1f2a22'; g.fillRect(0, 0, panelP.w / F.k, panelP.h / F.k); g.setTransform(1, 0, 0, 1, 0, 0); }
  // stacking: bottom side first, top side last, holes and outline on top
  const z = r => (r.kind === 'drill' || r.kind === 'outline' ? 3 : r.side === 'bottom' ? 0 : r.side === 'inner' ? 1 : 2);
  const shown = d.rows.filter(r => !sel.off[r.id] && r.nums.length).sort((a, b) => z(a) - z(b) || (a.kind === 'copper' ? b.idx - a.idx : 0));
  const hover = expHover && d.rows.find(r => r.id === expHover);
  const drawn = new Set();
  // the outline as a faint guide when it is not exported
  if (!shown.some(r => r.nums.includes('BOARD')) && variants.primary.model.byLayer.BOARD) { g.globalAlpha = 0.25; g.drawImage(expLayerBitmap('BOARD'), 0, 0); }
  for (const r of shown) for (const n of r.nums) {
    if (drawn.has(n)) continue;
    drawn.add(n);
    g.globalAlpha = hover && hover !== r && !hover.nums.includes(n) ? 0.18 : r.side === 'bottom' && !hover ? 0.7 : 1;
    g.drawImage(expLayerBitmap(n), 0, 0);
  }
  if (hover && sel.off[hover.id]) { g.globalAlpha = 0.5; for (const n of hover.nums) g.drawImage(expLayerBitmap(n), 0, 0); }
  g.globalAlpha = 1;
  const without = d.rows.filter(r => !r.nums.length && !sel.off[r.id]).length;
  $('expPrevNote').textContent = (hover && !hover.nums.length ? hover.label + ': no preview. ' : '') + (without ? without + ' chosen file' + (without === 1 ? '' : 's') + ' not drawn here (no matching layer in the view).' : '');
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
  $('expScheme').disabled = $('expAuto').disabled = $('expOrig').disabled = !gerber || !can;
  const box = $('expRows');
  if (!can) { box.innerHTML = '<p class="note">Export needs a board opened from Gerber files, an ODB++ job or a PADS layout.</p>'; $('expGo').disabled = true; return; }
  const sel = S[S.format];
  box.innerHTML = d.rows.map(r => {
    const on = !sel.off[r.id], nm = gerber ? (sel.names[r.id] || r.out) : r.out;
    const src = gerber && d.converted ? '' : String(r.id).replace(/\\/g, '/').split('/').pop();
    return `<div class="expRow${on ? '' : ' off'}" data-id="${escHtml(r.id)}">` +
      `<input type="checkbox"${on ? ' checked' : ''}${r.fixed ? ' disabled title="ODB++ drill spans and components refer to the copper layers by name: they always go out"' : ''}>` +
      `<span class="lbl" title="${escHtml(r.label)}">${escHtml(r.label)}</span>` +
      `<input class="nm" spellcheck="false" value="${escHtml(nm)}"${gerber ? '' : ' readonly title="ODB++ layer name (renaming ODB++ layers is not supported yet)"'}>` +
      `<span class="src" title="${escHtml(r.id)}">${src && src !== nm ? escHtml(src) : ''}</span></div>`;
  }).join('');
  const n = d.rows.filter(r => !sel.off[r.id]).length;
  $('expAll').checked = n === d.rows.length; $('expAll').indeterminate = n > 0 && n < d.rows.length;
  $('expGo').disabled = expBusy || (scope === 'panel' && !panelExportState().ok) || !n;
  $('expGo').textContent = expBusy ? 'Writing…' : 'Export ' + (scope === 'panel' ? 'panel' : 'board') + (gerber ? ' (.zip)' : ' (.tgz)');
  const st = scope === 'panel' ? panelExportState() : null;
  $('expNote').textContent = expMsg || (st && !st.ok ? st.why
    : (d.converted ? 'Converted from ' + SRC_NAME[variants.primary.source.kind] + ': lines, arcs and pad shapes are kept; anything approximated is listed in the read-me. ' : '') +
      (scope === 'panel' ? 'The panel package also holds what the panel adds (' + (gerber ? 'V-score / mill files, job file, ' : '') + 'fabrication drawing PDF, read-me, settings' + (panelParts().length ? ', assembly XY' : '') + ').'
        : gerber ? (d.converted ? '' : 'The files as they are, under the names above; a Gerber job file in the set is rewritten to match.') : 'The ODB++ job without the layers left out.'));
  drawExportPreview();
}
function openExportDialog(scope) {
  if (!variants.primary.model) return;
  if (scope) exportSettings().scope = scope;
  expMsg = ''; expHover = null; expXf = null; expBmp.clear();
  const dlg = $('exportDialog');
  dlg.hidden = false;
  if (!dlg.open) dlg.showModal();
  try { renderExportDialog(); } catch (e) { console.error(e); $('expNote').textContent = 'Could not read the board for export: ' + ((e && e.message) || e); }
}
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
        x = PanelExport.exportOdb(ExportFiles.odbFilter(d.files, sel.off), panelP, Object.assign({ name: base, source: panelSourceName() || base, step: d.step, parts, dropped: d.dropped }, pre));
      }
      files = x.files; report = x.report;
      outName = x.base + (gerber ? '-panel.zip' : '-panel.tgz');
    } else if (gerber) {
      files = ExportFiles.gerberFiles(d.entries, sel, base + '/');
      outName = base + '-gerber.zip';
    } else {
      files = [...ExportFiles.odbFilter(d.files, sel.off)].map(([name, data]) => ({ name, data }));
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
  });
  box.addEventListener('input', e => {
    const id = rowOf(e); if (id == null || !e.target.classList.contains('nm')) return;
    const d = exportData(), r = d && d.rows.find(q => q.id === id), s = sel();
    if (!r || d.format !== 'gerber') return;
    const v = e.target.value.trim();
    if (!v || v === r.out) delete s.names[id]; else s.names[id] = v;
    expMsg = ''; saveExportSettings();
  });
  box.addEventListener('mouseover', e => { const id = rowOf(e); if (id !== expHover) { expHover = id; drawExportPreview(); } });
  box.addEventListener('mouseleave', () => { expHover = null; drawExportPreview(); });
  $('expGo').onclick = e => { e.preventDefault(); trackWork(runExport()); };
  $('expClose').onclick = e => { e.preventDefault(); $('exportDialog').close(); };
  window.addEventListener('resize', () => { if ($('exportDialog').open) drawExportPreview(); });
}
