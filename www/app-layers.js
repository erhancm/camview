'use strict';
// Layers panel, colour dialog, layer presets.
// ---------- layers panel ----------
function changeLayerVisibility(id, action) {
  const model = variants[id].model;
  if (!model) return;
  if (action === 'selected') {
    if (model.disabledLayerSelection) {
      for (const [key, layer] of Object.entries(model.layers)) layer.vis = model.disabledLayerSelection.has(key);
      model.disabledLayerSelection = null;
    } else {
      model.disabledLayerSelection = new Set(Object.keys(model.layers).filter(key => model.layers[key].vis));
      for (const layer of Object.values(model.layers)) layer.vis = false;
    }
  } else if (action === 'all' || action === 'none') {
    for (const layer of Object.values(model.layers)) layer.vis = action === 'all';
  } else throw new Error('Unknown layer visibility action: ' + action);
  syncLayerChecks();
}
function updateLayerBulkControls() {
  $('layerBulkControls').hidden = !variants.comparison.model;
  for (const row of $('layerBulkControls').querySelectorAll('[data-layer-variant]')) {
    const id = row.dataset.layerVariant, model = variants[id].model;
    const label = id === 'primary' ? 'Primary' : 'Comparison';
    row.hidden = id === 'comparison' && !model;
    for (const button of row.querySelectorAll('button')) {
      const selected = button.dataset.layerAction === 'selected';
      const restoring = !!(model && model.disabledLayerSelection);
      if (selected) button.textContent = restoring ? 'Re-enable selected' : 'Disable selected';
      button.disabled = !model || (selected && !restoring && !Object.values(model.layers).some(l => model.byLayer[l.num] && l.vis));
      button.setAttribute('aria-label', label + ': ' + button.textContent);
      button.title = selected
        ? (restoring ? 'Restore the exact layer selection saved by Disable selected' : 'Remember the checked layers and disable them temporarily')
        : (button.dataset.layerAction === 'all' ? 'Enable' : 'Disable') + ' every ' + id + ' layer';
    }
  }
}
// Layer list order follows the board stackup, top to bottom:
// documentation, silk, paste, mask, copper 1..n, then the same mirrored for the bottom;
// layers without a side follow, and outline / keepouts / drills close the list.
const STACK_TYPE = { COMPONENT: 0, ASSEMBLY: 1, DOCUMENT: 1, SILK_SCREEN: 2, PASTE_MASK: 3, SOLDER_MASK: 4 };
function stackRank(l) {
  if (l.pseudo) return 900 + ({ BOARD: 0, KEEPOUT: 1, DRILL: 2 }[l.num] || 0);
  if (l.copper) return 200 + (+l.num || 0);
  const t = STACK_TYPE[(l.type || '').toUpperCase()], k = t == null ? 5 : t;
  if (l.side === 'top') return 100 + k;
  if (l.side === 'bottom') return 700 - k;
  return 800;
}
function buildLayerPanel() {
  const box = $('layers'); box.innerHTML = '';
  const compared = !!variants.comparison.model;
  const widthChanged = box.classList.contains('comparing') !== compared;
  box.classList.toggle('comparing', compared);
  $('left').classList.toggle('comparing', compared);
  if (widthChanged) resize();
  updateLayerBulkControls();
  $('layerHint').hidden = !compared;
  if (!D) return;
  if (compared) {
    const head = document.createElement('div'); head.className = 'layerHead';
    for (const id of ['primary', 'comparison']) {
      const v = variants[id], label = id === 'primary' ? 'Primary' : 'Comparison';
      const span = document.createElement('span');
      const hidden = !v.visible || (id === 'comparison' && state.comparisonOpacity === 0);
      span.className = id + (hidden ? ' muted' : '');
      span.textContent = label;
      span.title = label + ': ' + v.files.layout + (hidden ? ' (layout hidden; layer settings still editable)' : '');
      if (id === 'comparison') {
        const caption = document.createElement('span'); caption.textContent = 'Layer';
        head.appendChild(caption);
      }
      head.appendChild(span);
    }
    head.appendChild(document.createElement('span')); // the per-row delete column
    box.appendChild(head);
  }
  const primary = variants.primary.model, comparison = variants.comparison.model;
  const ls = Object.values({ ...primary.layers, ...(comparison ? comparison.layers : {}) })
    .map(l => primary.byLayer[l.num] ? primary.layers[l.num] : l)
    .filter(l => primary.byLayer[l.num] || (comparison && comparison.byLayer[l.num]));
  ls.sort((a, b) => stackRank(a) - stackRank(b) || String(a.num).localeCompare(String(b.num), undefined, { numeric: true }));
  for (const l of ls) {
    const row = document.createElement('div'); row.className = 'lrow';
    row.dataset.layer = l.num;
    const addControls = id => {
      const model = variants[id].model, layer = model && model.byLayer[l.num] && model.layers[l.num];
      const label = id === 'primary' ? 'Primary' : 'Comparison';
      const cell = document.createElement('span'); cell.className = 'layerCell ' + id;
      const cb = document.createElement('input'); cb.type = 'checkbox';
      cb.checked = !!(layer && layer.vis); cb.disabled = !layer;
      cb.title = layer ? `${label}: ${layer.name} (${layer.num}) - ${layer.lazy ? 'items load when shown' : (layer.count != null ? layer.count : model.byLayer[l.num].length) + ' items'}` : `${label}: layer ${l.num} not present`;
      cb.setAttribute('aria-label', cb.title);
      cb.onchange = () => { layer.vis = cb.checked; syncLayerChecks(); };
      if (id === 'primary') cell.appendChild(cb);
      if (layer) {
        const col = document.createElement('input'); col.type = 'color';
        col.value = /^#[0-9a-f]{6}$/i.test(layer.color) ? layer.color : '#888888';
        col.title = `${label}: ${layer.name} color`; col.setAttribute('aria-label', col.title);
        col.oninput = () => {
          layer.color = col.value;
          if (!layer.pseudo) { const ks = OBJ_TYPES.map(t => t.k), shown = ks.filter(k => layer.oc[k]); for (const k of shown.length ? shown : ks) layer.oc[k] = col.value; }
          syncLayerChecks();
        };
        layer.cb = cb; layer.ci = col;
        cell.appendChild(col);
      } else {
        const missing = document.createElement('span'); missing.textContent = '-'; missing.title = cb.title;
        cell.appendChild(missing);
      }
      if (id === 'comparison') cell.appendChild(cb);
      row.appendChild(cell);
    };
    addControls('primary');
    const label = document.createElement('span'); label.className = 'layerLabel';
    const pl = primary.layers[l.num];
    const count = pl && pl.lazy ? '…' : (pl && pl.count != null ? pl.count : (primary.byLayer[l.num] ? primary.byLayer[l.num].length : '-'));
    label.innerHTML = `<button type="button" class="ln" aria-pressed="false">${esc(l.pseudo || l.synthetic ? l.name : l.num + ' ' + l.name)}</button><span class="lc" title="Primary item count">${count}</span>`;
    const activeLayer = D.byLayer[l.num] && D.layers[l.num];
    const name = label.querySelector('.ln');
    const nameInfo = LayerLabels.layerNameButton(l);
    name.setAttribute('aria-label', nameInfo.label);
    name.title = `${l.name} (${l.num}) - ${nameInfo.title} · click: same as Enter, click again for normal order · checkbox: show / hide · in Inspect / edit: ${activeVariant}` + (activeLayer ? '' : ' (layer not present)');
    const setTop = () => {
      if (!activeLayer) return;
      if (D.topLayer === l.num && activeLayer.vis) D.topLayer = null;
      else { D.topLayer = l.num; activeLayer.vis = true; }
      syncLayerChecks();
    };
    const setOnly = () => {
      if (!activeLayer) return;
      D.topLayer = l.num;
      for (const o of Object.values(D.layers)) o.vis = o === activeLayer || o.num === 'BOARD';
      syncLayerChecks();
    };
    name.onclick = setTop;
    name.ondblclick = setOnly;
    name.onkeydown = e => {
      const act = LayerLabels.nameAction(e.key, e.shiftKey);
      if (act) { e.preventDefault(); (act === 'only' ? setOnly : setTop)(); }
    };
    row.appendChild(label);
    if (compared) addControls('comparison');
    const delId = layerDeleteTarget(l);
    if (delId) {
      const del = document.createElement('button');
      del.type = 'button'; del.className = 'layerDel'; del.textContent = '×';
      const delLabel = delId === 'primary' ? 'Primary' : 'Comparison';
      del.title = `Delete the ${delLabel} layer "${l.name}" from the open design; the file stays on disk`;
      del.setAttribute('aria-label', del.title);
      del.onclick = e => { e.stopPropagation(); deleteLayer(delId, l.num); };
      row.appendChild(del);
    }
    row.classList.toggle('top', D.topLayer != null && String(D.topLayer) === String(l.num));
    box.appendChild(row);
  }
  renderPanelLayers();
}
// A layer can be deleted when its files are part of an open Gerber set (the
// additive import can add them back). A layer in both designs is deleted from
// the variant picked in Inspect / edit.
function layerDeleteTarget(l) {
  const order = activeVariant === 'comparison' ? ['comparison', 'primary'] : ['primary', 'comparison'];
  for (const id of order) {
    const v = variants[id], m = v.model;
    if (m && m.layers[l.num] && m.gerberDesign && Array.isArray(v.gerberSources) && Gerber.sourcesForLayers(m, [l.num]).length) return id;
  }
  return null;
}
async function deleteLayer(id, num) {
  const v = variants[id], model = v.model;
  if (!model || !model.layers[num] || !Array.isArray(v.gerberSources)) return;
  const layer = model.layers[num], files = Gerber.sourcesForLayers(model, [num]);
  if (!files.length) return;
  const entries = Gerber.withoutLayers(v.gerberSources, model, [num]);
  if (entries.length === v.gerberSources.length) { alert('That layer has no source file to remove.'); return; }
  if (!entries.length) { alert('A design needs at least one layer. Import another design instead.'); return; }
  const label = id === 'primary' ? 'Primary' : 'Comparison';
  if (!confirm(`Delete the ${label} layer "${layer.name}" from the open design?\n\n` +
    `${files.length === 1 ? 'File' : 'Files'} leaving the design:\n  ${files.join('\n  ')}\n\n` +
    `${files.length === 1 ? 'It stays' : 'They stay'} on disk; drop ${files.length === 1 ? 'it' : 'them'} again to bring the layer back.` +
    (layer.copper ? '\n\nThe remaining copper layers are renumbered from the top.' : ''))) return;
  try {
    await loadGerberSet(entries, mergeSetLabel(v.files.layout, entries), id, { preserveView: true, keepStyling: true, priority: true });
  } catch (e) { console.error(e); alert('Could not delete the layer:\n' + e.message); }
}
function syncLayerChecks() {
  if (!D) return;
  for (const v of Object.values(variants)) if (v.model && typeof odbMaterializeVisible === 'function') odbMaterializeVisible(v.model);
  updateLayerBulkControls();
  for (const v of Object.values(variants)) for (const l of Object.values(v.model ? v.model.layers : {})) {
    if (l.cb) l.cb.checked = !!l.vis;
    if (l.ci) l.ci.value = /^#[0-9a-f]{6}$/i.test(l.color) ? l.color : '#888888';
  }
  for (const row of $('layers').querySelectorAll('.lrow')) {
    const top = D.topLayer != null && String(D.topLayer) === row.dataset.layer;
    row.classList.toggle('top', top);
    const btn = row.querySelector('.ln[aria-pressed]');
    if (btn) btn.setAttribute('aria-pressed', String(top));
    const lc = row.querySelector('.lc'), pm = variants.primary.model;
    if (lc && pm && pm.byLayer[row.dataset.layer] && !(pm.layers[row.dataset.layer] && pm.layers[row.dataset.layer].lazy)) lc.textContent = pm.layers[row.dataset.layer] && pm.layers[row.dataset.layer].count != null ? pm.layers[row.dataset.layer].count : pm.byLayer[row.dataset.layer].length;
  }
  $('chkLabels').checked = state.typeVis.refdes || state.typeVis.attr;
  if ($('dlgColors').open) buildColorGrid();
  updatePresetButtons();
  requestDraw();
  if (mode3d && view3d) view3d.layersChanged();
}

// ---------- display colors dialog (layer x object type) ----------
const PAL = ['#000000', '#000080', '#008000', '#008080', '#800000', '#800080', '#808000', '#808080', '#c0c0c0', '#0000ff', '#00ff00', '#00ffff', '#ff0000', '#ff00ff', '#ffff00', '#ffffff',
  '#e05050', '#4a7cff', '#e0a030', '#40c060', '#c060e0', '#30c0c0', '#f0f0f0', '#d8b0ff', '#b0b0a0', '#7f8fbf', '#ff8c00', '#ff69b4', '#ffd700', '#8fbc8f', '#a0522d', '#6a5acd'];
let palSel = '#ff0000', dcVisOnly = false;
let palTab = 0; // which palette swatch holds the group's tab stop
let dcFocus = { r: 1, c: 1 };
const COLOR_KEY = 'padsAsciiViewer.displayColors.v1';
const COMPARISON_COLOR_KEY = 'padsAsciiViewer.displayColors.comparison.v1';
const colorStorageKey = (id = activeVariant) => id === 'comparison' ? COMPARISON_COLOR_KEY : COLOR_KEY;
const layerKey = l => l.pseudo ? l.num : l.name;
const gridLayers = () => Object.values(D.layers).filter(l => !l.pseudo && D.byLayer[l.num])
  .sort((a, b) => (!!b.copper - !!a.copper) || (a.num - b.num));

// Palette order: × (hide), the 32 fixed colours, then the custom picker.
const palIndexFor = c => c === 'off' ? 0 : (PAL.includes(c) ? PAL.indexOf(c) + 1 : PAL.length + 1);
function selectPal(c, refocus) {
  palSel = c; palTab = palIndexFor(c);
  buildPalette();
  if (!refocus) return;
  const box = $('pal');
  const el = palTab <= PAL.length ? box.querySelectorAll('button')[palTab] : box.querySelector('input');
  if (el) el.focus();
}
function buildPalette() {
  const box = $('pal'); box.innerHTML = '';
  const tabIdx = Math.min(palTab, PAL.length);
  const add = (c) => {
    const i = box.children.length;
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'sw' + (c === 'off' ? ' off' : '');
    b.textContent = c === 'off' ? '×' : '';
    if (c !== 'off') b.style.background = c;
    const label = SwatchA11y.paletteLabel(c);
    b.title = label;
    b.setAttribute('aria-label', label);
    b.setAttribute('aria-pressed', c === palSel ? 'true' : 'false');
    if (c === palSel) b.classList.add('sel');
    b.tabIndex = i === tabIdx ? 0 : -1;
    b.onclick = () => selectPal(c, true);
    box.appendChild(b);
  };
  add('off');
  for (const c of PAL) add(c);
  const custom = !PAL.includes(palSel) && palSel !== 'off';
  const cu = document.createElement('div');
  cu.className = 'sw custom' + (custom ? ' sel' : '');
  const inp = document.createElement('input');
  inp.type = 'color'; inp.value = palSel === 'off' ? '#ff0000' : palSel;
  inp.setAttribute('aria-label', custom ? 'Custom colour picker, current ' + palSel : 'Custom colour picker');
  inp.onchange = e => selectPal(e.target.value, true);
  cu.appendChild(inp);
  if (custom) cu.style.background = palSel;
  box.appendChild(cu);
}
// Arrow/Home/End move between palette swatches; Enter/Space come free from <button>.
$('pal').addEventListener('keydown', e => {
  const kids = [...$('pal').querySelectorAll('button')];
  const i = kids.indexOf(e.target);
  if (i < 0) return;
  const n = SwatchA11y.nextPalIndex(i, e.key, kids.length, 17);
  if (n === null) return;
  e.preventDefault();
  for (const k of kids) k.tabIndex = -1;
  kids[n].tabIndex = 0; palTab = n; kids[n].focus();
});
// paint one grid cell with the selected palette color (or hide it)
function paintCell(l, k, c = palSel) { l.oc[k] = c === 'off' ? null : c; if (c !== 'off') l.vis = true; }
function paintRow(l, c = palSel) { for (const t of OBJ_TYPES) paintCell(l, t.k, c); if (c !== 'off') l.color = c; }

function buildColorGrid() {
  const g = $('dcGrid');
  const ls = gridLayers().filter(l => !dcVisOnly || l.vis);
  const cols = OBJ_TYPES.length;
  dcFocus = DCGridKeys.clamp(dcFocus.r, dcFocus.c, ls.length, cols);
  const prev = document.activeElement;
  const focusKey = prev && g.contains(prev) ? gridFocusKey(prev, g) : null;
  const tab = (r, c) => (r === dcFocus.r && c === dcFocus.c ? '0' : '-1');
  let h = '<thead><tr><th role="columnheader">#</th><th role="columnheader" style="min-width:150px">Layers / object types</th>';
  OBJ_TYPES.forEach((t, i) => {
    h += `<th class="vt" role="columnheader" data-k="${t.k}" data-r="0" data-c="${i + 1}" tabindex="-1" aria-label="${esc(DCGridKeys.columnLabel(t.name))}" title="Click: paint the whole column with the selected color"><div>${t.name}</div></th>`;
  });
  h += `</tr><tr><th><input type="checkbox" id="dcVisOnly" ${dcVisOnly ? 'checked' : ''} title="List only enabled layers" aria-label="List only enabled layers"></th><th style="text-align:right;padding-right:6px;font-weight:normal">Visible only / types on</th>`;
  for (const t of OBJ_TYPES) { const tc = LayerLabels.typeCheckbox(t); h += `<th><input type="checkbox" data-tk="${t.k}" ${state.typeVis[t.k] ? 'checked' : ''} title="${esc(tc.title)}" aria-label="${esc(tc.label)}"></th>`; }
  h += '</thead><tbody>';
  ls.forEach((l, i) => {
    const r = i + 1, lc = LayerLabels.layerCheckbox(l);
    h += `<tr class="${l.vis ? '' : 'off'}" data-l="${esc(String(l.num))}"><td><input type="checkbox" ${l.vis ? 'checked' : ''} title="${esc(lc.title)}" aria-label="${esc(lc.label)}"></td><td class="nm" role="rowheader" data-r="${r}" data-c="0" tabindex="${tab(r, 0)}" aria-label="${esc(DCGridKeys.rowLabel(LayerLabels.layerName(l)))}" title="Click: paint the whole row with the selected color">${esc(l.num + '  ' + l.name)}</td>`;
    OBJ_TYPES.forEach((t, j) => {
      const c = l.oc[t.k], n = (l.tc || {})[t.k] || 0, cc = j + 1;
      h += `<td class="c${n ? '' : ' empty'}" role="gridcell" data-k="${t.k}" data-r="${r}" data-c="${cc}" tabindex="${tab(r, cc)}" aria-label="${esc(DCGridKeys.cellLabel(LayerLabels.layerName(l), t.name, n, c))}" style="${c ? 'background:' + c : ''}" title="${esc(l.name)} – ${t.name}: ${n} item(s)${c ? '' : ' (hidden)'}">${c ? '' : '×'}</td>`;
    });
    h += '</tr>';
  });
  g.innerHTML = h + '</tbody>';
  if (focusKey) { const rf = g.querySelector(focusKey); if (rf) rf.focus(); }
  // pin the checkbox row directly below the (variable-height) column titles
  const top = g.tHead.rows[0].offsetHeight;
  for (const th of g.tHead.rows[1].cells) th.style.top = top + 'px';
  buildOther();
}
// A stable selector for whatever had focus inside the grid, so rebuilding the
// markup (every paint does) does not drop the keyboard user back to the page.
function gridFocusKey(el, g) {
  if (el.id) return '#' + el.id;
  if (el.dataset.tk) return '[data-tk="' + el.dataset.tk + '"]';
  if (el.dataset.r != null) return '[data-r="' + el.dataset.r + '"][data-c="' + el.dataset.c + '"]';
  if (el.type === 'checkbox' && el.closest('tr[data-l]')) return '[data-l="' + el.closest('tr').dataset.l + '"] input[type="checkbox"]';
  return null;
}
function focusGridCell(pos) {
  const g = $('dcGrid'), el = g.querySelector('[data-r="' + pos.r + '"][data-c="' + pos.c + '"]');
  if (!el) return;
  for (const node of g.querySelectorAll('[data-r][data-c]')) node.tabIndex = -1;
  el.tabIndex = 0;
  dcFocus = pos;
  el.focus();
}
function buildOther() {
  const box = $('dcOther'); box.innerHTML = '';
  const entry = (label, get, set, vis) => {
    const lb = document.createElement('label');
    lb.innerHTML = (vis ? `<input type="checkbox" ${vis.get() ? 'checked' : ''}>` : '') + `<span>${label}</span>`;
    if (vis) lb.querySelector('input').setAttribute('aria-label', 'Show or hide ' + label);
    const sw = document.createElement('button');
    sw.type = 'button'; sw.className = 'sw';
    const paint = () => {
      const c = get();
      sw.style.background = c;
      sw.title = SwatchA11y.otherTitle(label);
      sw.setAttribute('aria-label', SwatchA11y.otherLabel(label, c));
    };
    paint();
    sw.onclick = () => { if (palSel === 'off') { if (vis) vis.set(false); } else { set(palSel); if (vis) vis.set(true); } syncLayerChecks(); paint(); };
    if (vis) lb.querySelector('input').onchange = e => { vis.set(e.target.checked); syncLayerChecks(); };
    box.append(lb, sw);
  };
  entry('Background', () => state.bg, c => state.bg = c);
  entry('Selection', () => state.selColor, c => state.selColor = c);
  for (const n of ['BOARD', 'DRILL', 'KEEPOUT']) {
    const l = D.layers[n];
    if (l && D.byLayer[n]) entry(l.name, () => l.color, c => l.color = c, { get: () => l.vis, set: v => l.vis = v });
  }
}
$('dcGrid').addEventListener('click', e => {
  const t = e.target, tr = t.closest('tr'), th = t.closest('th.vt');
  const cc = t.closest && t.closest('[data-r][data-c]');
  if (cc) dcFocus = { r: +cc.dataset.r, c: +cc.dataset.c };
  if (t.id === 'dcVisOnly') { dcVisOnly = t.checked; return buildColorGrid(); }
  if (t.dataset.tk) { state.typeVis[t.dataset.tk] = t.checked; return syncLayerChecks(); }
  if (th) { for (const l of gridLayers()) paintCell(l, th.dataset.k); return syncLayerChecks(); }
  if (!tr || !tr.dataset.l) return;
  const l = D.layers[tr.dataset.l];
  if (t.type === 'checkbox') l.vis = t.checked;
  else if (t.classList.contains('nm')) paintRow(l);
  else if (t.classList.contains('c')) paintCell(l, t.dataset.k);
  else return;
  syncLayerChecks();
});
// Right-click (and touch long press) hides one layer/object-type cell.
function dcGridContext(target) {
  const td = target.closest && target.closest('td.c');
  if (!td || !D) return false;
  paintCell(D.layers[td.closest('tr').dataset.l], td.dataset.k, 'off');
  syncLayerChecks();
  return true;
}
$('dcGrid').addEventListener('keydown', e => {
  const cell = e.target.closest && e.target.closest('[data-r][data-c]');
  if (!cell) return;
  const act = DCGridKeys.actionFor(e);
  if (!act) return;
  const pos = { r: +cell.dataset.r, c: +cell.dataset.c };
  const ls = gridLayers().filter(l => !dcVisOnly || l.vis);
  if (act.type === 'move') {
    const next = DCGridKeys.move(pos, act.key, ls.length, OBJ_TYPES.length);
    if (!next) return;
    e.preventDefault();
    return focusGridCell(next);
  }
  e.preventDefault();
  const kind = DCGridKeys.targetType(pos.r, pos.c);
  const mode = act.type === 'hide' ? 'off' : palSel;
  let msg;
  if (kind === 'column') {
    const t = OBJ_TYPES[pos.c - 1];
    if (!t) return;
    for (const l of gridLayers()) paintCell(l, t.k, mode);
    msg = DCGridKeys.announce('column', '', t.name, mode);
  } else if (kind === 'row') {
    const l = D.layers[ls[pos.r - 1].num];
    paintRow(l, mode);
    msg = DCGridKeys.announce('row', LayerLabels.layerName(l), '', mode);
  } else {
    const l = D.layers[ls[pos.r - 1].num], t = OBJ_TYPES[pos.c - 1];
    paintCell(l, t.k, mode);
    msg = DCGridKeys.announce('cell', LayerLabels.layerName(l), t.name, mode);
  }
  dcFocus = pos;
  dcMsg(msg);
  syncLayerChecks();
});
$('dcGrid').addEventListener('contextmenu', e => { if (dcGridContext(e.target)) e.preventDefault(); });
if (window.Gestures) window.Gestures.onLongPress($('dcGrid'), (x, y, target) => dcGridContext(target));
function colorConfig() {
  const layers = {};
  for (const l of Object.values(D.layers)) layers[layerKey(l)] = { vis: !!l.vis, color: l.color, oc: l.oc && !l.pseudo ? Object.assign({}, l.oc) : undefined };
  return { layers, typeVis: Object.assign({}, state.typeVis), bg: state.bg, selColor: state.selColor };
}
function applyColorConfig(cfg, model = D, globals = true) {
  if (globals) {
    if (cfg.typeVis) Object.assign(state.typeVis, cfg.typeVis);
    if (cfg.bg) state.bg = cfg.bg;
    if (cfg.selColor) state.selColor = cfg.selColor;
  }
  for (const l of Object.values(model.layers)) {
    const s = (cfg.layers || {})[layerKey(l)];
    if (!s) continue;
    l.vis = !!s.vis; if (s.color) l.color = s.color;
    if (s.oc && !l.pseudo) for (const t of OBJ_TYPES) if (t.k in s.oc) l.oc[t.k] = s.oc[t.k];
  }
}
function loadSavedColors(id = activeVariant) { return typeof loadPrefSetting === 'function' ? loadPrefSetting(colorStorageKey(id), null) : null; }
const dcMsg = m => { $('dcMsg').textContent = m; clearTimeout(dcMsg.t); dcMsg.t = setTimeout(() => $('dcMsg').textContent = '', 4000); };
// A modal dialog like Export and Testpoints: Esc or Done closes it, focus
// goes back to the ribbon. The backdrop is light so the board being painted
// stays readable, and the header drags the window off the part you look at.
function openColors() {
  if (!D) return;
  buildPalette(); buildColorGrid();
  if (!$('dlgColors').open) $('dlgColors').showModal();
}
$('btnColors').onclick = openColors;
$('dcClose').onclick = $('dcDone').onclick = () => $('dlgColors').close();
$('dlgColors').addEventListener('keydown', e => e.stopPropagation()); // board shortcuts stay out
$('dcAssignAll').onclick = () => { for (const l of gridLayers()) paintRow(l); syncLayerChecks(); };
$('dcDefaults').onclick = () => {
  for (const t of OBJ_TYPES) state.typeVis[t.k] = true;
  state.bg = '#0b0b0f'; state.selColor = '#ffffff';
  for (const l of Object.values(D.layers)) applyDefaultStyle(l);
  syncLayerChecks(); dcMsg('Defaults restored (not saved).');
};
$('dcSave').onclick = () => { try { localStorage.setItem(colorStorageKey(), JSON.stringify(colorConfig())); if (typeof clearPrefReadFailure === 'function') clearPrefReadFailure(colorStorageKey()); dcMsg('Saved - applied to ' + activeVariant + ' layouts you open.'); } catch (e) { dcMsg('Could not save: ' + e.message); } };
$('dcLoad').onclick = () => { const s = loadSavedColors(); if (!s) return dcMsg('Nothing saved yet.'); applyColorConfig(s); syncLayerChecks(); dcMsg('Saved settings applied.'); };
$('dcDelete').onclick = () => { localStorage.removeItem(colorStorageKey()); dcMsg('Saved settings deleted.'); };
{ // drag the dialog by its header
  const dlg = $('dlgColors');
  $('dcTitle').addEventListener('pointerdown', e => {
    if (e.target.closest('button') || e.button !== 0) return;
    const r = dlg.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
    const mv = ev => {
      dlg.style.margin = '0'; dlg.style.right = dlg.style.bottom = 'auto';
      dlg.style.left = Math.min(Math.max(0, ev.clientX - dx), innerWidth - 80) + 'px';
      dlg.style.top = Math.min(Math.max(0, ev.clientY - dy), innerHeight - 40) + 'px';
    };
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
    e.preventDefault();
  });
}
$('layerBulkControls').onclick = e => {
  const button = e.target.closest('button[data-layer-action]');
  if (!button || button.disabled) return;
  changeLayerVisibility(button.closest('[data-layer-variant]').dataset.layerVariant, button.dataset.layerAction);
};
// Layer presets. A preset id answers "should this layer be on?" for every layer:
//   all | none | top | bottom | copper | drill          (buttons)
//   top:<kind> | bottom:<kind>, kind = fab|copper|mask|silk   (Top / Bottom menus)
//   inner | cu:<layer num>                                (Copper menu)
const T_ = l => (l.type || '').toUpperCase();
const isMech = l => l.num === 'BOARD' || l.num === 'DRILL';
function presetVis(p, l) {
  const t = T_(l);
  const [a, kind] = p.split(':');
  if (a === 'cu') return isMech(l) || String(l.num) === kind;
  if ((a === 'top' || a === 'bottom') && kind) {
    const on = l.side === a;
    switch (kind) {
      case 'fab': return isMech(l) || (on && (!!l.copper || t === 'SOLDER_MASK' || t === 'PASTE_MASK' || t === 'SILK_SCREEN'));
      case 'copper': return isMech(l) || (on && !!l.copper);
      case 'mask': return l.num === 'BOARD' || (on && (!!l.copper || t === 'SOLDER_MASK' || t === 'PASTE_MASK'));
      case 'silk': return l.num === 'BOARD' || (on && (t === 'SILK_SCREEN' || t === 'SOLDER_MASK'));
    }
  }
  const def = defaultLayerStyle(l).vis;
  switch (p) {
    case 'all': return true;
    case 'none': return false;
    case 'copper': return !!l.copper || !!l.pseudo;
    case 'top': case 'bottom': return l.pseudo ? def : l.side === p && def;
    case 'inner': return l.copper ? l.side === 'inner' : isMech(l);
    case 'drill': return isMech(l) || t === 'DRILL';
  }
  return !!l.vis;
}
const presentLayers = () => Object.values(D.layers).filter(l => D.byLayer[l.num]);
function presetAvailable(p) {
  const has = f => presentLayers().some(f);
  const [a, kind] = p.split(':');
  if (a === 'cu') return has(l => String(l.num) === kind);
  if (kind === 'fab') return has(l => l.side === a && /^(SOLDER_MASK|PASTE_MASK|SILK_SCREEN)$/.test(T_(l)));
  if (kind === 'copper') return has(l => l.side === a && l.copper);
  if (kind === 'mask') return has(l => l.side === a && (T_(l) === 'SOLDER_MASK' || T_(l) === 'PASTE_MASK'));
  if (kind === 'silk') return has(l => l.side === a && T_(l) === 'SILK_SCREEN');
  if (p === 'inner') return presentLayers().filter(l => l.copper && l.side === 'inner').length > 1;
  if (p === 'drill') return has(l => l.num === 'DRILL' || T_(l) === 'DRILL');
  return true;
}
// Menu entries for the ▾ next to Top, Bottom and Copper
function presetMenuItems(group) {
  if (group === 'top' || group === 'bottom') {
    const S = group === 'top' ? 'Top' : 'Bottom';
    return [
      { p: group, label: S + ' side', sub: 'default view' },
      { p: group + ':fab', label: 'Fabrication', sub: 'copper, mask, paste, silk' },
      { p: group + ':copper', label: S + ' copper only' },
      { p: group + ':mask', label: 'Solder mask + paste', sub: 'over copper' },
      { p: group + ':silk', label: 'Silkscreen', sub: 'over mask' },
    ];
  }
  const cu = presentLayers().filter(l => l.copper).sort((a, b) => a.num - b.num);
  const items = [{ p: 'copper', label: 'All copper' }];
  if (cu.some(l => l.side === 'inner')) items.push({ p: 'inner', label: 'All inner layers' });
  items.push('-');
  for (const l of cu) items.push({ p: 'cu:' + l.num, label: l.name, sub: 'L' + l.num });
  return items;
}
const presetGroup = p => p.startsWith('cu:') || p === 'inner' ? 'copper' : p.split(':')[0];
const allPresetIds = () => ['all', 'none', 'drill', ...['top', 'bottom', 'copper'].flatMap(g => presetMenuItems(g).filter(i => i !== '-').map(i => i.p))];
let lastPreset = null; // several presets can give the same layers (Top copper only = L1 alone); prefer the one picked
function activePreset() {
  if (!D) return null;
  const layers = Object.values(D.layers);
  const matches = p => presetAvailable(p) && layers.every(l => !!l.vis === presetVis(p, l));
  if (lastPreset && matches(lastPreset)) return lastPreset;
  return allPresetIds().find(matches) || null;
}
function updatePresetButtons() {
  const on = activePreset(), group = on && presetGroup(on), restoring = !!(D && D.disabledLayerSelection);
  const none = document.querySelector('.headBtns [data-p=none]');
  setLabel(none, restoring ? 'Restore' : 'None');
  none.title = restoring ? 'Bring back the layers that were checked before None' : 'Hide every layer; the checked layers are remembered so Restore brings them back';
  for (const b of document.querySelectorAll('#layerBtns button[data-p], #layerBtns button[data-menu], .headBtns button[data-p]')) {
    const p = b.dataset.p || b.dataset.menu;
    b.disabled = !D || (b.dataset.p ? !presetAvailable(p) : false);
    const lit = b.dataset.p ? (presetGroup(p) === p ? group === p : on === p) : group === p;
    b.classList.toggle('on', !!lit);
    if (b.dataset.p) b.setAttribute('aria-pressed', String(!!lit));
  }
  // name the sub-preset in use on its group button's tooltip
  for (const g of ['top', 'bottom', 'copper']) {
    const b = $('layerBtns').querySelector(`[data-p=${g}]`);
    const item = group === g && on !== g && presetMenuItems(g).find(i => i.p === on);
    b.dataset.base = b.dataset.base || b.title;
    b.title = item ? `Showing: ${item.label} · click: ${b.dataset.base}` : b.dataset.base;
  }
  if (!$('presetMenu').hidden) openPresetMenu(openMenuFor, false);
}
function applyPreset(p) {
  if (p === 'none') { lastPreset = null; return changeLayerVisibility(activeVariant, 'selected'); } // hide and remember, or restore
  if (D.disabledLayerSelection) D.disabledLayerSelection = null; // a new choice replaces the remembered set
  lastPreset = p;
  const [a, kind] = p.split(':');
  // in 3D the side presets turn the board to that side; Top and Bottom themselves
  // also bring back the realistic 3D layers (the 3D default view)
  if (mode3d && (a === 'top' || a === 'bottom')) {
    if (view3d) view3d.goTo(a);
    if (!kind && variants.primary.model) { realistic3dVis(variants.primary.model); syncLayerChecks(); return; }
  } else if (a === 'top' || a === 'bottom') setSide(a);
  else if (a === 'cu') { const l = D.layers[kind]; if (l && (l.side === 'top' || l.side === 'bottom')) setSide(l.side); }
  for (const l of Object.values(D.layers)) l.vis = presetVis(p, l);
  syncLayerChecks();
}
let openMenuFor = null;
function closePresetMenu() {
  $('presetMenu').hidden = true; openMenuFor = null;
  for (const c of $('layerBtns').querySelectorAll('[data-menu]')) c.setAttribute('aria-expanded', 'false');
}
function openPresetMenu(group, focus = true) {
  const menu = $('presetMenu'), caret = $('layerBtns').querySelector(`[data-menu=${group}]`), on = activePreset();
  menu.innerHTML = presetMenuItems(group).map(i => i === '-' ? '<hr>' :
    `<button role="menuitemradio" aria-checked="${i.p === on}" data-p="${esc(i.p)}"${presetAvailable(i.p) ? '' : ' disabled title="This design has no layers for it"'}><span class="tick">${i.p === on ? '✓' : ''}</span>${esc(i.label)}${i.sub ? `<span class="sub">${esc(i.sub)}</span>` : ''}</button>`).join('');
  menu.setAttribute('aria-label', { top: 'Top side presets', bottom: 'Bottom side presets', copper: 'Copper layers' }[group]);
  openMenuFor = group;
  for (const c of $('layerBtns').querySelectorAll('[data-menu]')) c.setAttribute('aria-expanded', String(c === caret));
  menu.hidden = false;
  const r = caret.closest('.split').getBoundingClientRect();
  menu.style.left = Math.max(4, Math.min(r.left, innerWidth - menu.offsetWidth - 4)) + 'px';
  menu.style.top = Math.min(r.bottom + 2, innerHeight - menu.offsetHeight - 4) + 'px';
  if (focus) (menu.querySelector('[aria-checked=true]:not(:disabled)') || menu.querySelector('button:not(:disabled)'))?.focus();
}
$('ribbon').addEventListener('click', e => {
  const caret = e.target.closest('button[data-menu]');
  if (caret) { if (!caret.disabled) openMenuFor === caret.dataset.menu ? closePresetMenu() : openPresetMenu(caret.dataset.menu); return; }
  const b = e.target.closest('#layerBtns button[data-p], .headBtns button[data-p]');
  if (b && !b.disabled && D) { closePresetMenu(); applyPreset(b.dataset.p); }
});
$('presetMenu').addEventListener('click', e => {
  const b = e.target.closest('button[data-p]'); if (!b || b.disabled || !D) return;
  const caret = $('layerBtns').querySelector(`[data-menu=${openMenuFor}]`);
  closePresetMenu(); applyPreset(b.dataset.p); caret && caret.focus();
});
$('presetMenu').addEventListener('keydown', e => {
  e.stopPropagation(); // keep the board shortcuts (B, F, M, C, Esc) out of the menu
  const items = [...$('presetMenu').querySelectorAll('button:not(:disabled)')], k = items.indexOf(document.activeElement);
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[(k + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus(); }
  else if (e.key === 'Escape' || e.key === 'Tab') { const g = openMenuFor; closePresetMenu(); if (e.key === 'Escape') { e.preventDefault(); $('layerBtns').querySelector(`[data-menu=${g}]`)?.focus(); } }
});
document.addEventListener('pointerdown', e => { if (openMenuFor && !e.target.closest('#presetMenu, [data-menu]')) closePresetMenu(); }, true);
window.addEventListener('resize', () => openMenuFor && closePresetMenu());
