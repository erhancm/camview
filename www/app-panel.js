'use strict';
// Panelize: settings, board data, fiducials, overlay drawing, drag handles.
// ======================= PANEL =======================
// Panelization: copies of the primary design laid out in a manufacturing
// panel (panel.js), with the rules of a fab profile (panel-profiles.js). The
// design itself is never changed; it is drawn once per copy (instsOf).
const PANEL_KEY = 'camview.panel.v1';
let panelSettings = null, tabBeforePanel = 'parts', panelTabShown = 'profile';
// Panel check findings stored in a .camview project for this tab (shown next
// to the live checks): { findings, savedAt } or null.
let panelSavedChecks = null;
function setPanelSavedChecks(checks, savedAt) {
  const findings = typeof ProjectUI !== 'undefined' && ProjectUI.findingsFromChecks
    ? ProjectUI.findingsFromChecks(checks)
    : [];
  panelSavedChecks = findings.length ? { findings, savedAt: savedAt || null } : null;
}
function savedChecksWhen(savedAt) {
  if (!savedAt) return '';
  const d = new Date(savedAt);
  return isNaN(d.getTime()) ? '' : ' · ' + d.toLocaleString();
}
// Expression fields: raw text typed in the panel grid/copy/gap boxes, named
// variables and inline errors. Kept in memory; the resolved numbers live in
// panelSettings, so saved settings and exports stay plain numbers.
let panelFieldExprs = {}, panelFieldErrors = {}, panelVarsText = '', panelVarsError = '';
state.selInst = 0;
// Multi-board panel design store for the active tab: extra designs added from
// a file or another open tab. The primary design is referred to as 'primary';
// entries keep their source for session restore and the model by reference.
let panelDesigns = [];
let panelAutoLayoutNote = '';
let panelInstsByModel = new Map();
function panelStore() { return (typeof loadPrefSetting === 'function' ? loadPrefSetting(PANEL_KEY, {}) : {}) || {}; }
// The panel's own view layers, shown above the design's layers while Panelize
// is on: the V-scores and the milling (router slots on a V-cut panel, the
// routed contour and the mouse bites on a milled one), the panel's own drills
// (drilled round cut-outs and edge half-holes, tooling holes), the panel's
// fiducials and an optional highlight of every fiducial (off by default). Their visibility and colour are
// view state, kept in this browser next to the panel settings.
const PANEL_LAYER_DEF = {
  outline: { name: 'Panel outline', color: '#ffd700' },
  vcut: { name: 'V-scores', color: '#ff5ad8' }, mill: { name: 'Milling', color: '#ff9f43' },
  drill: { name: 'Panel drills', color: '#59e0ff' }, fid: { name: 'Fiducials', color: '#e8b04a' }, fidhi: { name: 'Fiducial highlight', color: '#3fd0ff', off: true },
  balance: { name: 'Copper balance', color: '#6fcf97' },
};
let panelLayerCfg = null;
function panelLayerConfig() {
  if (!panelLayerCfg) {
    let saved = {};
    try { saved = (panelStore().layers) || {}; } catch (e) { /* storage unavailable */ }
    panelLayerCfg = {};
    for (const [k, d] of Object.entries(PANEL_LAYER_DEF)) {
      const o = saved[k] || {};
      panelLayerCfg[k] = { vis: o.vis === undefined ? !d.off : o.vis !== false, color: /^#[0-9a-f]{6}$/i.test(o.color || '') ? o.color : d.color };
    }
  }
  return panelLayerCfg;
}
function panelLayerVis() { const L = panelLayerConfig(); return { vcut: L.vcut.vis, mill: L.mill.vis }; }
function savePanelLayerConfig() {
  try {
    const st = panelStore(), out = {};
    for (const [k, v] of Object.entries(panelLayerConfig())) out[k] = { vis: v.vis, color: v.color };
    st.layers = out;
    savePrefSetting(PANEL_KEY, JSON.stringify(st));
  } catch (e) { /* storage unavailable */ }
}
// The panel guide: rail areas and the fiducials' clearance
// halos, drawn for orientation but held by no layer. On by default; the
// Panel guide button turns it off, kept in this browser like the layers.
function panelGuideOn() { return panelStore().guide !== false; }
function setPanelGuide(on) {
  try { const st = panelStore(); st.guide = !!on; savePrefSetting(PANEL_KEY, JSON.stringify(st)); } catch (e) { /* storage unavailable */ }
  syncPanelGuideBtn(); requestDraw();
}
function syncPanelGuideBtn() { const b = $('pnGuide'), on = panelGuideOn(); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }
const hexA = (hex, a) => { const n = parseInt(String(hex).slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };
// The rows in the layer list: only what the current panel actually uses.
function panelLayerRows(P) {
  const s = P.settings, rows = [];
  const milled = s.method === 'milling' && P.mill && P.mill.contour;
  rows.push(['outline', milled ? 'routed contour' : `${+P.w.toFixed(2)} × ${+P.h.toFixed(2)} mm`,
    'The panel\'s own outline: the panel edge (on a milled panel, the routed contour). On export it goes onto the board outline file with every copy\'s outline']);
  const scores = P.vscores.filter(v => !v.off).length;
  if (s.method === 'vcut') rows.push(['vcut', `${scores} score${scores === 1 ? '' : 's'}`, 'V-score lines (dashed on the canvas, grooves in 3D)']);
  if (s.method === 'vcut' && P.routes && P.routes.slots.length) {
    const on = P.routes.slots.filter(q => !q.off).length;
    rows.push(['mill', `${on} router slot${on === 1 ? '' : 's'}`, 'Router slots: the bit’s width on the canvas, cut through the panel in 3D']);
  } else if (s.method === 'milling' && P.mill) {
    const on = P.mill.tabs.filter(t => !t.off && !t.missing).length;
    rows.push(['mill', `${on} tab${on === 1 ? '' : 's'} · ${P.mill.bites.length} bites`, 'The routed contour, the tabs and the mouse bites (in 3D they are the panel\'s shape)']);
  }
  const marks = P.marks || { fids: [], tools: [], params: null };
  const nh = (P.holes || []).length, nt = marks.tools.length;
  if (nh || nt) rows.push(['drill', [nh ? `${nh} drilled` : '', nt ? `${nt} tooling` : ''].filter(Boolean).join(' · '),
    'The panel\'s own drill hits: round cut-outs and edge half-holes drilled instead of routed, and the tooling holes. On export they go into the drill file of their plating (non-plated or plated) with the board\'s holes. Canvas view; in 3D the holes stay cut']);
  const nf = new Set(marks.fids.map(f => f.x + ':' + f.y)).size, nfs = marks.fids.length;
  if (nfs) rows.push(['fid', nf === nfs ? `${nf}` : `${nf} × 2 sides`,
    'The panel\'s fiducials: copper disc and soldermask opening. On export they go onto the outer copper and soldermask of their side with the board\'s layers. Canvas view; in 3D they stay on the copper']);
  const nb = panelBoardData().fids.length * P.boards.length;
  if (nf || nb) rows.push(['fidhi', `${nb + nf}`, 'Rings every fiducial: the board\'s own in every copy (solid: the one the panel fiducials take their size from) and the panel\'s fiducials']);
  const B = P.balance;
  if (B && B.on) {
    const t = B.counts.top + B.counts.inner, b = B.counts.bottom;
    rows.push(['balance', t === b ? (t ? `${t} × 2 sides` : '0') : `${t} / ${b}`,  'Copper balancing / thieving: the small copper features added to the rails and free panel area, on the copper (and, if asked, the solder-mask) files']);
  }
  return rows;
}
function renderPanelLayers() {
  const box = $('panelLayers');
  if (!box) return;
  if (!panelOn || !panelP) { box.hidden = true; box.innerHTML = ''; return; }
  const L = panelLayerConfig(), rows = panelLayerRows(panelP);
  box.hidden = false;
  let head = box.querySelector('.panelLayerHead');
  if (!head) { head = document.createElement('div'); head.className = 'panelLayerHead'; head.textContent = 'Panel'; box.prepend(head); }
  const keep = new Set(rows.map(r => r[0]));
  for (const row of [...box.querySelectorAll('.lrow')]) if (!keep.has(row.dataset.panelLayer)) row.remove();
  for (const [key, count, note] of rows) {
    let row = box.querySelector('.lrow[data-panel-layer="' + key + '"]');
    if (!row) {
      row = document.createElement('div'); row.className = 'lrow'; row.dataset.panelLayer = key;
      const cell = document.createElement('span'); cell.className = 'layerCell primary';
      const cb = document.createElement('input'); cb.type = 'checkbox'; cb.setAttribute('aria-label', PANEL_LAYER_DEF[key].name);
      const col = document.createElement('input'); col.type = 'color'; col.setAttribute('aria-label', PANEL_LAYER_DEF[key].name + ' colour');
      cell.append(cb, col);
      const lab = document.createElement('span'); lab.className = 'layerLabel';
      const ln = document.createElement('label'); ln.className = 'ln';
      const lc = document.createElement('span'); lc.className = 'lc';
      lab.append(ln, lc); row.append(cell, lab);
      cb.onchange = () => {
        L[key].vis = cb.checked; savePanelLayerConfig(); requestDraw();
        if (mode3d && view3d) view3d.panelLayersChanged(panelLayerVis());
      };
      col.oninput = () => { L[key].color = col.value; savePanelLayerConfig(); requestDraw(); };
      box.append(row);
    }
    const cb = row.querySelector('input[type=checkbox]'), col = row.querySelector('input[type=color]');
    const name = PANEL_LAYER_DEF[key].name;
    const ctl = LayerLabels.panelLayerControl({ key, name, count, note });
    cb.id = ctl.id; cb.setAttribute('aria-label', ctl.label);
    cb.checked = L[key].vis; col.value = L[key].color;
    const ln = row.querySelector('.ln');
    ln.htmlFor = ctl.id; ln.textContent = name; ln.title = ctl.title;
    row.querySelector('.lc').textContent = count;
  }
}
// Settings are kept per board, keyed by what the board is (outline size, object
// and layer counts), not by its file name: loose Gerber files are all called
// "Gerber set (n files)". A board seen for the first time takes the general
// choices of the last one panelized (Panel.carry), never its layout or hand edits.
const panelBoxOk = b => Array.isArray(b) && b.length === 4 && b.every(Number.isFinite) && b[2] > b[0] && b[3] > b[1];
function panelDesignKey() {
  const M = variants.primary.model;
  if (!M) return 'design';
  let b = null;
  try { b = panelBoardData().bb; } catch (e) { /* no usable outline: keep a key, the layout reports it */ }
  if (!panelBoxOk(b)) b = Array.isArray(M.bb) && M.bb.length === 4 && M.bb.every(Number.isFinite) ? M.bb.map(n => n * unitMM(M.units)) : [0, 0, 0, 0];
  const ni = M._keyItems != null ? M._keyItems : M.items.length;
  return 'b:' + (b[2] - b[0]).toFixed(2) + 'x' + (b[3] - b[1]).toFixed(2) + ':' + ni + ':' + Object.keys(M.layers).length;
}
let panelSettingsKey = null;
function loadPanelSettings() {
  panelFieldExprs = {}; panelFieldErrors = {}; panelVarsText = ''; panelVarsError = '';
  const st = panelStore(), key = panelDesignKey(), own = st.designs && st.designs[key];
  panelSettingsKey = key;
  return own ? Panel.normalize(own) : Panel.carry(st.last || null);
}
// The primary board was rebuilt from a changed file set (a layer deleted, or a
// file added to it): its object and layer counts, and so its settings key,
// changed. While the outline is the same size it is the same board, so its
// panel (layout, hand edits) moves to the new key instead of being reset.
function carryPanelSettings(oldKey) {
  if (!variants.primary.model) return;
  const newKey = panelDesignKey();
  if (newKey === oldKey || newKey.split(':')[1] !== oldKey.split(':')[1]) return;
  if (panelOn && panelSettings && panelSettingsKey === oldKey) {
    panelSettingsKey = newKey;
    savePanelSettings();
    return;
  }
  try {
    const st = panelStore(), own = st.designs && st.designs[oldKey];
    if (!own) return;
    st.designs[newKey] = own;
    savePrefSetting(PANEL_KEY, JSON.stringify(st));
  } catch (e) { /* storage unavailable */ }
}
function savePanelSettings() {
  try {
    const st = panelStore();
    st.last = panelSettings;
    st.designs = st.designs || {};
    delete st.designs[panelDesignKey()];
    st.designs[panelDesignKey()] = panelSettings; // most recent last
    const keys = Object.keys(st.designs);
    for (const k of keys.slice(0, Math.max(0, keys.length - 40))) delete st.designs[k];
    savePrefSetting(PANEL_KEY, JSON.stringify(st));
  } catch (e) { /* storage unavailable */ }
}
const panelUnit = () => unitMM(variants.primary.model.units);
// What the panel checks need from the board, in mm in the board's own frame:
// boxes of its copper (drawn items and ODB++ features, clear polarity left
// out) and its outline as point lists. Cached on the model.
// Strokes this thin are drawings (an outline traced on a copper layer), not copper.
const HAIRLINE_MM = 0.01;
// A thin stroke that runs along the board edge is the edge drawn on that layer
// (Proteus draws its board edge on every layer, copper too), not copper.
const EDGE_DRAWING_MM = 0.5;
// pts (model units) all lie on the edge: every vertex and segment midpoint is
// within w/2 + 0.05 mm of it. edge: polylines in mm, or a box in mm.
function panelOnEdge(pts, w, k, edge) {
  if (!pts || pts.length < 4 || w * k > EDGE_DRAWING_MM) return false;
  const tol = w * k / 2 + 0.05;
  const near = (x, y) => {
    if (!Array.isArray(edge[0])) {
      const b = edge;
      if (x < b[0] - tol || x > b[2] + tol || y < b[1] - tol || y > b[3] + tol) return false;
      return Math.min(Math.abs(x - b[0]), Math.abs(x - b[2]), Math.abs(y - b[1]), Math.abs(y - b[3])) <= tol;
    }
    for (const pl of edge) {
      for (let i = 0; i + 3 < pl.length; i += 2) if (distSeg(x, y, pl[i], pl[i + 1], pl[i + 2], pl[i + 3]) <= tol) return true;
      if (pl.closed && pl.length >= 4 && distSeg(x, y, pl[pl.length - 2], pl[pl.length - 1], pl[0], pl[1]) <= tol) return true;
    }
    return false;
  };
  for (let i = 0; i < pts.length; i += 2) {
    const x = pts[i] * k, y = pts[i + 1] * k;
    if (!near(x, y)) return false;
    if (i + 3 < pts.length && !near((x + pts[i + 2] * k) / 2, (y + pts[i + 3] * k) / 2)) return false;
  }
  return true;
}
function panelBoardDataForModel(M, k) {
  if (typeof odbMaterializeCopper === 'function') odbMaterializeCopper(M);
  if (M._panelBoard && M._panelBoard.k === k && M._panelBoard.rev === (M._odbRev || 0)) return M._panelBoard;
  const copper = [], outline = [], marking = [], silk = [];
  const isCu = L => M.layers[L] && M.layers[L].copper;
  // silkscreen and assembly drawings: what reaches past the board edge (a
  // connector hanging over it) lands on whatever is beside the copy
  const isMarking = L => M.layers[L] && /SILK|ASSEMBLY|COMPONENT/.test(M.layers[L].type || '');
  const isSilk = L => M.layers[L] && /SILK/.test(M.layers[L].type || '');
  for (const it of M.items) {
    if (it.bb && isMarking(it.L)) marking.push(it.bb.map(v => v * k));
    if (it.bb && isSilk(it.L)) silk.push(it.bb.map(v => v * k));
    if (it.L === 'BOARD') {
      let pl = null;
      if (it.t === 'circ') { pl = []; for (let i = 0; i < 64; i++) { const a = i / 64 * 2 * Math.PI; pl.push((it.cx + it.r * Math.cos(a)) * k, (it.cy + it.r * Math.sin(a)) * k); } pl.closed = true; }
      else if (it.pts && it.pts.length >= 4) { pl = it.pts.map(v => v * k); pl.closed = !!it.closed; }
      if (pl) outline.push(pl);
    }
  }
  const edge = outline.length ? outline : M.bb.map(n => n * k);
  // copper that is not copper: clear polarity, pour cut-outs, hairlines, the edge drawn on a copper layer
  const notCu = it => it.neg || /^(pourout|void|keepout)$/.test(it.cls || '') || (!it.fill && ((it.w || 0) * k <= HAIRLINE_MM || panelOnEdge(it.pts, it.w || 0, k, edge)));
  for (const it of M.items) if (it.bb && it.L !== 'BOARD' && isCu(it.L) && !notCu(it)) copper.push(it.bb.map(v => v * k));
  if (M.odb) for (const [num, ol] of Object.entries(M.odb.layers)) if (isMarking(num)) for (const op of ol.ops) if (op.bb) marking.push(op.bb.map(v => v * k));
  if (M.odb) for (const [num, ol] of Object.entries(M.odb.layers)) if (isSilk(num)) for (const op of ol.ops) if (op.bb) silk.push(op.bb.map(v => v * k));
  if (M.odb) for (const [num, ol] of Object.entries(M.odb.layers)) if (isCu(num)) for (const op of ol.ops) if (op.bb && !op.neg && !(/^[LA]$/.test(op.rec) && ((op.w || 0) * k <= HAIRLINE_MM || panelOnEdge(op.pts, op.w || 0, k, edge)))) copper.push(op.bb.map(v => v * k));
  // the board's edge is the outline's centreline, not the outside of its line width.
  // A profile that yields no usable box (empty or degenerate points) falls back
  // to the model's own bounding box, so one odd outline object cannot blank Panelize.
  const O = outline.length ? Panel.outlineSides(outline) : null;
  let bb = O ? O.bb : null;
  if (!panelBoxOk(bb)) { const mb = Array.isArray(M.bb) && M.bb.length === 4 ? M.bb.map(n => n * k) : null; if (panelBoxOk(mb)) bb = mb; }
  if (!panelBoxOk(bb)) throw new Error('The board has no usable outline box to panelize.');
  const cuLayers = Object.values(M.layers || {}).filter(l => l && l.copper && !l.pseudo).length || Math.max(1, +M.maxLayer || 1);
  const D = { k, copper, outline, bb, silk, copperLayers: cuLayers };
  // How far markings that cross the edge reach past each side of the outline's
  // box. Objects wholly outside it are not panelized (the export leaves them out).
  D.overhang = { l: 0, b: 0, r: 0, t: 0 };
  for (const q of marking) {
    const b = D.bb;
    if (q[2] < b[0] || q[0] > b[2] || q[3] < b[1] || q[1] > b[3]) continue;
    const o = D.overhang;
    o.l = Math.max(o.l, b[0] - q[0]); o.b = Math.max(o.b, b[1] - q[1]);
    o.r = Math.max(o.r, q[2] - b[2]); o.t = Math.max(o.t, q[3] - b[3]);
  }
  // distance (mm, board frame) from a point to the nearest copper item, up to 3 mm (Infinity beyond):
  // the milling check for copper near mouse-bite holes; real shapes, not boxes, so a plane counts where it is
  let cuGrid = null;
  const cuMemo = new Map(); // board-frame points repeat between relayouts (the same bites)
  // reach: how far to look for copper (mm); 3 by default, the balance placement
  // asks for its own clearance + feature radius
  D.copperDist = (x, y, reach) => {
    const r = Math.max(0.5, Math.min(10, Number(reach) || 3));
    const mk = Math.round(x * 1000) + ',' + Math.round(y * 1000) + '|' + r.toFixed(2);
    if (cuMemo.has(mk)) return cuMemo.get(mk);
    const v = copperDistAt(x, y, r);
    if (cuMemo.size > 20000) cuMemo.clear();
    cuMemo.set(mk, v);
    return v;
  };
  const copperDistAt = (x, y, reach = 3) => {
    const cell = 2 / k, R = Math.max(3, reach) / k;
    if (!cuGrid) {
      cuGrid = new Map();
      for (const it of M.items) {
        if (!it.bb || it.L === 'BOARD' || !isCu(it.L) || notCu(it)) continue;
        for (let i = Math.floor(it.bb[0] / cell); i <= Math.floor(it.bb[2] / cell); i++) for (let j = Math.floor(it.bb[1] / cell); j <= Math.floor(it.bb[3] / cell); j++) { const kk = i + ',' + j; (cuGrid.get(kk) || cuGrid.set(kk, []).get(kk)).push(it); }
      }
    }
    const xd = x / k, yd = y / k, seen = new Set();
    let best = Infinity;
    for (let i = Math.floor((xd - R) / cell); i <= Math.floor((xd + R) / cell); i++) for (let j = Math.floor((yd - R) / cell); j <= Math.floor((yd + R) / cell); j++) for (const it of cuGrid.get(i + ',' + j) || []) {
      if (seen.has(it)) continue; seen.add(it);
      if (it.bb[0] - xd > R || xd - it.bb[2] > R || it.bb[1] - yd > R || yd - it.bb[3] > R) continue;
      best = Math.min(best, pointItemDist(it, xd, yd));
    }
    return best * k > reach ? Infinity : best * k;
  };
  // image-layer objects that cross the board's box (they are cut at the cut line, or with an ODB++ panel not)
  // (crossLayers: the layers holding them, which the preview cuts on a V-score panel)
  // (cutExt: each image layer's extent, board mm: the preview's copy groups, panelCutGroups)
  D.crossing = 0; D.crossBB = null; D.crossLayers = new Set(); D.cutExt = {};
  const ib = D.bb, it2 = 1e-3;
  const crosses = q => !(q[2] < ib[0] - it2 || q[0] > ib[2] + it2 || q[3] < ib[1] - it2 || q[1] > ib[3] + it2) && (q[0] < ib[0] - it2 || q[1] < ib[1] - it2 || q[2] > ib[2] + it2 || q[3] > ib[3] + it2);
  const cross = (q, L) => {
    const e = D.cutExt[L];
    D.cutExt[L] = e ? [Math.min(e[0], q[0]), Math.min(e[1], q[1]), Math.max(e[2], q[2]), Math.max(e[3], q[3])] : q.slice();
    if (crosses(q)) { D.crossing++; D.crossLayers.add(String(L)); if (!D.crossBB) D.crossBB = q; }
  };
  for (const it of M.items) if (it.bb && !it.neg && panelCutLayer(M.layers[it.L])) cross(it.bb.map(v => v * k), it.L);
  if (M.odb) for (const [num, ol] of Object.entries(M.odb.layers)) if (panelCutLayer(M.layers[num])) for (const op of ol.ops) if (op.bb && !op.neg) cross(op.bb.map(v => v * k), num);
  D.fids = panelFindFiducials(M, k);
  // round holes, for the router: a cut-out drawn on the outline that a drill already makes is not routed
  D.drills = (M.byLayer.DRILL || []).filter(it => it.t === 'circ').map(it => ({ x: it.cx * k, y: it.cy * k, d: 2 * it.r * k }));
  // fabrication objects wholly outside the outline (a disclaimer, a title block): the export leaves them out
  const ob = D.bb, t = 1e-3, fab = L => L === 'DRILL' || (M.layers[L] && !M.layers[L].pseudo && !/DOCUMENT|ASSEMBLY|COMPONENT/i.test(M.layers[L].type || ''));
  D.offBoard = 0;
  for (const it of M.items) if (it.bb && it.L !== 'BOARD' && fab(it.L) && (it.bb[2] * k < ob[0] - t || it.bb[0] * k > ob[2] + t || it.bb[3] * k < ob[1] - t || it.bb[1] * k > ob[3] + t)) D.offBoard++;
  D.rev = M._odbRev || 0;
  return (M._panelBoard = D);
}
function panelBoardData() {
  const M = variants.primary.model, k = panelUnit();
  return panelBoardDataForModel(M, k);
}
// Diameter of an item that is a filled disc (a round flash, a round ODB++ pad,
// a dot stroke, a circle polygon), else 0. Design units.
function roundDia(it) {
  if (it.neg) return 0;
  if (it.t === 'circ') return it.fill ? 2 * it.r : 0;
  const p = it.pts;
  if (!p || p.length < 2) return 0;
  const b = it.bb;
  if (!it.fill && it.w > 0) { // a stroke that does not move: a dot of width w
    for (let i = 2; i < p.length; i++) if (Math.abs(p[i] - p[i % 2]) > 1e-6) return 0;
    return it.w;
  }
  if (it.fill && p.length >= 32) { // a polygon close to a circle
    const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2, r = (b[2] - b[0]) / 2;
    if (!(r > 0) || Math.abs((b[3] - b[1]) / 2 - r) > 0.02 * r) return 0;
    for (let i = 0; i < p.length; i += 2) if (Math.abs(Math.hypot(p[i] - cx, p[i + 1] - cy) - r) > 0.03 * r) return 0;
    return 2 * r;
  }
  return 0;
}
const itemCentre = it => (it.t === 'circ' ? [it.cx, it.cy] : [(it.bb[0] + it.bb[2]) / 2, (it.bb[1] + it.bb[3]) / 2]);
// Distance from a point to an item's copper (0 inside it). Design units.
function pointItemDist(it, x, y) {
  if (it.t === 'circ') { const d = Math.hypot(x - it.cx, y - it.cy); return it.fill ? Math.max(0, d - it.r - (it.w || 0) / 2) : Math.max(0, Math.abs(d - it.r) - (it.w || 0) / 2); }
  const p = it.pts, n = p ? p.length : 0;
  if (!n) return Infinity;
  if (it.fill && it.closed !== false && inPoly(p, x, y) && !(it.holes && it.holes.some(h => inPoly(h, x, y)))) return 0;
  let m = Infinity;
  const segs = q => { for (let k = 0; k + 3 < q.length; k += 2) m = Math.min(m, distSeg(x, y, q[k], q[k + 1], q[k + 2], q[k + 3])); if ((it.closed || it.fill) && q.length >= 4) m = Math.min(m, distSeg(x, y, q[q.length - 2], q[q.length - 1], q[0], q[1])); };
  segs(p);
  if (it.fill && it.holes) for (const h of it.holes) segs(h);
  if (n === 2) m = Math.hypot(x - p[0], y - p[1]);
  return Math.max(0, m - (it.w || 0) / 2);
}
// The board's own fiducials (Panel.findFiducials), from the outer copper, the
// mask and paste openings, the drills and the parts. Board frame, mm.
function panelFindFiducials(M, k) {
  const t0 = performance.now();
  const L = Object.values(M.layers), cu = L.filter(l => l.copper);
  const outer = { top: cu.find(l => l.side === 'top') || cu.find(l => +l.num === 1), bottom: cu.length > 1 ? (cu.find(l => l.side === 'bottom') || cu[cu.length - 1]) : null };
  const typed = (t, side) => L.filter(l => !l.copper && !l.pseudo && (l.type || '').toUpperCase() === t && l.side === side);
  const key = (x, y) => Math.round(x / (0.2 / k)) + ',' + Math.round(y / (0.2 / k));
  // round openings / holes indexed by position (neighbouring cells too)
  const index = list => { const m = new Map(); for (const o of list) for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) { const kk = (Math.round(o.x / (0.2 / k)) + dx) + ',' + (Math.round(o.y / (0.2 / k)) + dy); (m.get(kk) || m.set(kk, []).get(kk)).push(o); } return m; };
  const rounds = (layers, side) => { const out = []; for (const l of layers) for (const it of M.byLayer[l.num] || []) { const d = roundDia(it); if (d > 0) { const [x, y] = itemCentre(it); out.push({ x, y, d, side }); } } return out; };
  const masks = [], pastes = [];
  for (const side of ['top', 'bottom']) { masks.push(...rounds(typed('SOLDER_MASK', side), side)); pastes.push(...rounds(typed('PASTE_MASK', side), side)); }
  const drills = (M.byLayer.DRILL || []).filter(it => it.t === 'circ').map(it => ({ x: it.cx, y: it.cy, d: 2 * it.r }));
  const mIdx = index(masks), pIdx = index(pastes), dIdx = index(drills);
  const at = (idx, x, y) => idx.get(key(x, y)) || [];
  const hasMask = { top: typed('SOLDER_MASK', 'top').length > 0, bottom: typed('SOLDER_MASK', 'bottom').length > 0 };
  const parts = Object.values(M.parts || {}).filter(p => p.bb).map(p => ({ ref: p.ref, decal: p.decal, x: (p.bb[0] + p.bb[2]) / 2 * k, y: (p.bb[1] + p.bb[3]) / 2 * k, d: Math.min(p.bb[2] - p.bb[0], p.bb[3] - p.bb[1]) * k, side: p.mir ? 'bottom' : 'top' }));
  const fidParts = parts.filter(p => /^(FID\w*|FD\d+)$/i.test(p.ref) || /fiducial/i.test(p.decal || ''));
  const pads = [], keepM = new Set(), keepP = new Set(), keepD = new Set();
  // mask openings per side in a coarse grid (2 mm cells; big items in one list)
  const maskGrid = side => {
    const cell = 2 / k, g = new Map(), big = [];
    for (const l of typed('SOLDER_MASK', side)) for (const o of M.byLayer[l.num] || []) {
      if (o.neg || !o.bb) continue;
      const x0 = Math.floor(o.bb[0] / cell), x1 = Math.floor(o.bb[2] / cell), y0 = Math.floor(o.bb[1] / cell), y1 = Math.floor(o.bb[3] / cell);
      if ((x1 - x0 + 1) * (y1 - y0 + 1) > 64) { big.push(o); continue; }
      for (let i = x0; i <= x1; i++) for (let j = y0; j <= y1; j++) { const kk = i + ',' + j; (g.get(kk) || g.set(kk, []).get(kk)).push(o); }
    }
    return { cell, g, big };
  };
  const maskIdx = { top: maskGrid('top'), bottom: maskGrid('bottom') };
  // Largest radius around (x, y), up to rMax, whose circle lies inside the
  // drawn mask openings: 24 points per ring, in 1/40 steps of rMax. 0 when
  // the ring at rMin is not open (the common case: an ordinary pad).
  const openingRadius = (G, x, y, rMax, rMin) => {
    const set = new Set(G.big);
    for (let i = Math.floor((x - rMax) / G.cell); i <= Math.floor((x + rMax) / G.cell); i++) for (let j = Math.floor((y - rMax) / G.cell); j <= Math.floor((y + rMax) / G.cell); j++) for (const o of G.g.get(i + ',' + j) || []) set.add(o);
    const near = [...set];
    if (!near.length) return 0;
    const inside = (px, py) => near.some(o => hitItem(o, px, py, 0));
    const ring = (rr, n) => { for (let a = 0; a < n; a++) if (!inside(x + rr * Math.cos(a * 2 * Math.PI / n), y + rr * Math.sin(a * 2 * Math.PI / n))) return false; return true; };
    if (!ring(rMin, 8)) return 0;
    let r = 0;
    for (let i = 1; i <= 40; i++) { const rr = rMax * i / 40; if (!ring(rr, 24)) return r; r = rr; }
    return r;
  };
  // ODB++ pad attributes that declare a fiducial
  const odbFid = op => op && op.attrs && Object.entries(op.attrs).some(([a, v]) => (/pad_usage/i.test(a) && /fiducial/i.test(String(v))) || /fiducial_name/i.test(a));
  for (const side of ['top', 'bottom']) {
    const l = outer[side];
    if (!l) continue;
    const list = M.byLayer[l.num] || [];
    const odbOps = M.odb && M.odb.layers[l.num] ? M.odb.layers[l.num].ops : null;
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      if (it.cls === 'via') continue;
      const d = roundDia(it);
      if (!d) continue;
      const dm = d * k;
      const [x, y] = itemCentre(it);
      const fn = it.fn || (odbOps && odbFid(odbOps[i]) ? 'ODB++ fiducial attribute' : '');
      const declared = /FiducialPad/i.test(fn) || fn.startsWith('ODB') || fidParts.some(p => p.side === side && Math.hypot(p.x - x * k, p.y - y * k) <= Math.max(0.3, dm / 2));
      if (!declared && (dm < 0.5 || dm > 3)) continue;
      const near = (o, t) => Math.hypot(o.x - x, o.y - y) <= t;
      const ms = at(mIdx, x, y).filter(o => o.side === side && near(o, 0.05 / k));
      const ds = at(dIdx, x, y).filter(o => near(o, d / 2));
      const ps = at(pIdx, x, y).filter(o => o.side === side && near(o, d / 2));
      if (!declared && ds.length) continue;
      // the mask opening around the pad, whatever it is drawn with (flash, polygon, strokes)
      let maskD = ms.length ? Math.max(...ms.map(o => o.d)) : 0;
      if (hasMask[side] && maskD < 1.5 * d) {
        maskD = Math.max(maskD, 2 * openingRadius(maskIdx[side], x, y, 3 * d, declared ? 0 : 0.75 * d));
        if (!declared && maskD < 1.5 * d) continue;
      }
      // copper-free radius around the centre: other items on this layer, with clears drawn after them
      const R = Math.max(maskD / 2, 1.5 * d) * 1.2;
      let clear = R;
      for (let j = 0; j < list.length; j++) {
        const o = list[j];
        if (j === i || o.neg || !o.bb || o.t === 'text' || /^(pourout|void|keepout)$/.test(o.cls || '')) continue;
        if (o.bb[0] > x + clear || o.bb[2] < x - clear || o.bb[1] > y + clear || o.bb[3] < y - clear) continue;
        if (!o.fill && (o.w || 0) * k <= HAIRLINE_MM) continue;
        const rd = roundDia(o);
        if (rd && Math.hypot(...itemCentre(o).map((v, q) => v - [x, y][q])) < 1e-6) continue; // the same pad again
        let dist = pointItemDist(o, x, y);
        if (dist >= clear) continue;
        // a clear-polarity disc around the pad, drawn after this copper, cuts it back
        for (let q = j + 1; q < list.length; q++) { const n = list[q]; if (n.neg && n.t === 'circ' && Math.hypot(n.cx - x, n.cy - y) < 0.05 / k) dist = Math.max(dist, n.r); }
        clear = Math.min(clear, dist);
      }
      if (maskD > 0) keepM.add({ x, y, d: maskD, side });
      for (const o of ps) keepP.add(o); for (const o of ds) keepD.add(o);
      pads.push({ x: x * k, y: y * k, d: dm, side, fn, gap: Math.max(0, clear - d / 2) * k, layer: l.num });
    }
  }
  const mm = o => ({ x: o.x * k, y: o.y * k, d: o.d * k, side: o.side });
  const found = Panel.findFiducials({ pads, masks: [...keepM].map(mm), pastes: [...keepP].map(mm), drills: [...keepD].map(mm), parts: fidParts, hasMask });
  console.log(`Panel: ${found.length} board fiducial${found.length === 1 ? '' : 's'} (${found.filter(f => f.declared).length} declared) from ${pads.length} round pads in ${(performance.now() - t0).toFixed(0)} ms`);
  return found;
}
// The board as the panel sees it: its outline's bounding box, in mm.
const panelBoardMM = () => panelBoardData().bb;
function panelWorldBB() { const k = panelUnit(); return [0, 0, panelP.w / k, panelP.h / k]; }
function panelDesignById(id) {
  if (!id || id === 'primary') return { id: 'primary', title: variants.primary.files.layout || (variants.primary.source && variants.primary.source.name) || 'This board', kind: variants.primary.source && variants.primary.source.kind, model: variants.primary.model, source: variants.primary.source, files: variants.primary.files };
  return panelDesigns.find(d => d.id === id) || null;
}
function panelDesignModel(id) { const d = panelDesignById(id); return d && d.model; }
function panelDesignTitle(id) { const d = panelDesignById(id); return d ? (d.title || 'Board') : id; }
function panelDesignBox(id) {
  if (!id || id === 'primary') { try { return panelBoardData().bb; } catch (e) { return null; } }
  const M = panelDesignModel(id);
  if (!M) return null;
  const k = unitMM(M.units);
  // The board's outline box, exactly as the primary board's: a member model's
  // own `bb` can include an off-board object or a wider stroke, and laying the
  // copy out by that box leaves the outline 0.1-0.3 mm inside its cell. Then
  // no edge lands on a V-score and the router cuts all the way round the copy,
  // so it falls out of the panel (the "floating" member). Fall back to M.bb
  // only when the model has no usable outline.
  let b = null;
  try { const D = panelBoardDataForModel(M, k); if (D && Array.isArray(D.bb)) b = D.bb; } catch (e) { b = null; }
  if (!panelBoxOk(b)) b = Array.isArray(M.bb) && M.bb.length === 4 ? M.bb.map(n => n * k) : null;
  return panelBoxOk(b) ? b : null;
}
// Design boxes available in this tab: the primary board plus the extra designs
// still in memory. Unresolvable member designs are simply absent here.
function panelDesignBoxes() {
  const out = {};
  for (const d of panelDesigns) {
    if (!d || !d.id || d.id === 'primary' || out[d.id]) continue;
    const b = panelDesignBox(d.id);
    if (b) out[d.id] = b;
  }
  const b = panelDesignBox('primary');
  if (b) out.primary = b;
  return out;
}
function panelCloneSource(src) {
  if (!src || typeof src !== 'object') return null;
  if (src.kind === 'gerber') return { kind: 'gerber', name: src.name, entries: (src.entries || []).map(e => ({ name: e.name, text: e.text })) };
  if (src.kind === 'odb') return { kind: 'odb', name: src.name, files: new Map(src.files instanceof Map ? src.files : Object.entries(src.files || {})) };
  if (src.kind === 'pads') return { kind: 'pads', name: src.name, text: src.text, odb: src.odb ? { name: src.odb.name, files: new Map(src.odb.files instanceof Map ? src.odb.files : Object.entries(src.odb.files || {})) } : undefined };
  return JSON.parse(JSON.stringify(src));
}
function panelNewDesignId() {
  const used = new Set(panelDesigns.map(d => d.id));
  for (let i = 1; ; i++) if (!used.has('d' + i)) return 'd' + i;
}
function panelNextMemberId(s) {
  const used = new Set(s.members.map(m => m.id));
  for (let i = 1; ; i++) if (!used.has('m' + i)) return 'm' + i;
}
function panelLayoutUsable(P) {
  return !!(P && Array.isArray(P.boards) && P.boards.length && Number.isFinite(P.w) && P.w > 0 && Number.isFinite(P.h) && P.h > 0 &&
    P.boards.every(b => b && Array.isArray(b.m) && b.m.length >= 6 && b.m.every(Number.isFinite) && Array.isArray(b.bb) && b.bb.every(Number.isFinite)));
}
function panelBoardForDesign(id, pick, bd) {
  let D = bd;
  if (id && id !== 'primary') {
    const M = panelDesignModel(id);
    if (!M) return null;
    try { D = panelBoardDataForModel(M, panelUnit()); } catch (e) { return null; }
  }
  if (!D) return null;
  return Object.assign({}, D, { fiducial: { template: pick ? { d: pick.d, mask: pick.mask, clear: pick.clear } : null, sides: [...new Set((D.fids || []).map(f => f.side))] } });
}
function panelLayoutBoard(bd, pick) {
  if (panelSettings.members.length) {
    const map = {};
    for (const m of panelSettings.members) {
      const D = panelBoardForDesign(m.design, pick, bd);
      if (D) map[m.design] = Object.assign({}, D, { label: m.design === 'primary' ? 'This board' : panelDesignTitle(m.design) });
    }
    return map;
  }
  return Object.assign({}, bd, { fiducial: { template: pick ? { d: pick.d, mask: pick.mask, clear: pick.clear } : null, sides: [...new Set(bd.fids.map(f => f.side))] } });
}
function panelRunLayout(boxes, bd, pick) {
  return Panel.layout(boxes, panelSettings, panelLayoutBoard(bd, pick));
}
// Forget a field formula once its field holds another value: the member was
// removed (its id may be reused) or Fill, Auto-arrange or pruning set it.
// Otherwise the next variable edit would write the stale formula back.
function panelExprPrune() {
  const keys = Object.keys(panelFieldExprs);
  if (!keys.length) return;
  const vr = panelExprResolveVars();
  if (vr.error) return;
  for (const key of keys) {
    if (panelFieldErrors[key]) continue;
    let cur;
    if (key.startsWith('m:')) {
      const m = panelSettings.members.find(q => q.id === key.slice(2));
      if (!m) { delete panelFieldExprs[key]; continue; }
      cur = m.copies;
    } else cur = panelSettings[key];
    const r = panelExprEval(key, panelFieldExprs[key], vr.vars);
    if (r.error || r.value == null) continue;
    if (Math.abs(+cur - r.value) > 1e-9) delete panelFieldExprs[key];
  }
}
function relayoutPanel(refit) {
  panelExprPrune();
  if (!panelOn || !variants.primary.model) return;
  panelExportMsg = ''; // the last saved package no longer matches
  if (refit) panelExportReport = null;
  const k = panelUnit();
  const before = JSON.stringify(panelInsts);
  let bd, pick, boxes, P = null, note = null, fail = null;
  try {
    // fiducials, overhang and cut checks need hidden mask, paste and component layers too
    if (typeof odbMaterializeAll === 'function') odbMaterializeAll(variants.primary.model);
    bd = panelBoardData();
    if (!panelBoxOk(bd.bb)) throw new Error('The board has no usable outline box to panelize.');
    pick = bd.fids[panelSettings.fid.pick] || bd.fids[0];
    boxes = panelBoardMM();
    if (panelSettings.members.length) {
      const map = panelDesignBoxes(), R = Panel.pruneMembers(panelSettings, map);
      if (R.dropped.length) {
        panelSettings = R.settings;
        note = R.collapsed
          ? `The saved panel named a board (${R.dropped.join(', ')}) that is no longer open in this tab, so the saved arrangement cannot be built. Showing this board's own grid instead.`
          : `The saved panel named a board (${R.dropped.join(', ')}) that is no longer open in this tab: it was left out of the panel.`;
      }
      boxes = panelSettings.members.length ? map : panelBoardMM();
    }
    const run = () => {
      const Q = panelRunLayout(boxes, bd, pick);
      if (!panelLayoutUsable(Q)) throw new Error('The panel layout produced no boards.');
      return Q;
    };
    try { P = run(); }
    catch (e) {
      // A mixed panel that cannot be laid out falls back to the board's own grid:
      // never leave Panelize on with nothing to draw.
      if (!panelSettings.members.length) throw e;
      const R = Panel.pruneMembers(panelSettings, boxes, { forceGrid: true });
      panelSettings = R.settings; boxes = panelBoardMM();
      note = `The mixed-board panel could not be laid out (${(e && e.message) || e}). Showing this board's own grid instead.`;
      P = run();
    }
  } catch (e) { fail = e; }
  if (fail) {
    console.error('Panel layout failed:', fail);
    // Show the board again rather than a black canvas with Panelize stuck on.
    setPanel(false);
    alert('Could not build the panel layout: ' + ((fail && fail.message) || fail) + '. The board is shown as it was.');
    return;
  }
  panelP = P;
  if (note) panelP.findings = [{ level: 'error', text: note }].concat(panelP.findings || []);
  panelSpot = null;
  // panel.js works in mm; the view works in the primary design's units. A
  // member design with other units scales its linear part into them.
  panelInsts = panelP.boards.map(b => {
    const M = panelDesignModel(b.design);
    const sc = M ? unitMM(M.units) / k : 1;
    return [b.m[0] * sc, b.m[1] * sc, b.m[2] * sc, b.m[3] * sc, b.m[4] / k, b.m[5] / k];
  });
  panelInstsByModel = new Map();
  panelP.boards.forEach((b, i) => {
    const M = panelDesignModel(b.design);
    if (!M || !panelInsts[i]) return;
    let a = panelInstsByModel.get(M);
    if (!a) panelInstsByModel.set(M, a = []);
    a.push(panelInsts[i]);
  });
  // the copies moved: a selection would point at the wrong copy
  if (before !== JSON.stringify(panelInsts) && (state.selItem || state.selPart || state.hiNets.size)) clearSel();
  // measurements are in panel coordinates and their picks name copies: they go with the old layout
  if (before !== JSON.stringify(panelInsts) && (meas.cur || meas.kept.length)) clearMeasurements();
  if (!(state.selInst < panelInsts.length)) state.selInst = 0;
  savePanelSettings();
  syncPanelUI();
  // also while the 3D view is hidden: it marks itself stale, so the next show
  // rebuilds with this layout instead of re-displaying the old scene
  if (view3d) view3d.panelChanged();
  if (refit) fit(); else requestDraw();
}
// Add an extra design to the panel store (already built) and a member for it.
function panelAddDesign(design, opts = {}) {
  panelAutoLayoutNote = '';
  if (!design || !design.model) return null;
  design.id = design.id || panelNewDesignId();
  if (!panelDesigns.some(d => d.id === design.id)) panelDesigns.push(design);
  if (opts.select !== false) {
    let s = panelSettings || loadPanelSettings();
    if (!s.members.length) {
      const copies = Math.max(1, Math.min(Panel.MAX_COPIES, (s.cols || 1) * (s.rows || 1)));
      s = Object.assign({}, s, { members: [{ id: 'm0', design: 'primary', copies, rot: s.rot || 0 }] });
    }
    const mem = { id: panelNextMemberId(s), design: design.id, copies: opts.copies || 1, rot: opts.rot || 0 };
    s.members = s.members.concat([mem]);
    panelSettings = Panel.normalize(s);
  }
  saveSession();
  relayoutPanel(true);
  return design;
}
function panelUpdateMember(id, patch) {
  if (!panelSettings) return;
  panelAutoLayoutNote = '';
  const members = panelSettings.members.map(m => m.id === id ? Object.assign({}, m, patch) : m);
  panelSettings = Panel.normalize(Object.assign({}, panelSettings, { members }));
  relayoutPanel(false);
}
function panelRemoveMember(id) {
  if (!panelSettings || !panelSettings.members.length) return;
  panelAutoLayoutNote = '';
  const cur = panelSettings.members.find(m => m.id === id);
  if (!cur || cur.design === 'primary') return;
  const members = panelSettings.members.filter(m => m.id !== id);
  const used = new Set(members.map(m => m.design));
  panelDesigns = panelDesigns.filter(d => used.has(d.id));
  let patch = { members };
  if (members.length === 1 && members[0].design === 'primary') {
    const m = members[0], g = Panel.gridShape(m.copies, panelSettings.cols, panelSettings.rows);
    if (g.cols * g.rows === m.copies && !m.mir) patch = { members: [], cols: g.cols, rows: g.rows, rot: m.rot || 0 };
  }
  panelSettings = Panel.normalize(Object.assign({}, panelSettings, patch));
  saveSession();
  relayoutPanel(true);
}
function panelMemberAt(wx, wy) {
  if (!panelOn || !panelP || !panelSettings.members.length) return null;
  const k = panelUnit(), x = wx * k, y = wy * k;
  for (let i = 0; i < panelP.members.length; i++) {
    const m = panelP.members[i];
    if (x >= m.x && x <= m.x + m.w && y >= m.y && y <= m.y + m.h) return Object.assign({ mi: i, atX: m.atX, atY: m.atY }, m);
  }
  return null;
}
function setPanelSetting(patch) {
  panelAutoLayoutNote = '';
  // hand-edited slot ends belong to one layout: a change that moves the
  // boards or the bit would map them onto other slots, so they start fresh
  const layoutKeys = ['method', 'profile', 'rows', 'cols', 'rot', 'pattern', 'rowRot', 'colRot', 'cellRot', 'gapX', 'gapY', 'frame', 'rail', 'rout', 'vedit'];
  if (Object.keys(patch).some(k => layoutKeys.includes(k))) { patch = Object.assign({}, patch, { routEnds: {} }); panelAutoReport = null; }
  // moving the boards, the scores or the frame reassigns the section ids:
  // per-section bits no longer belong to the same edge
  const geomKeys = ['method', 'profile', 'rows', 'cols', 'rot', 'pattern', 'rowRot', 'colRot', 'cellRot', 'gapX', 'gapY', 'frame', 'rail', 'vedit'];
  if (Object.keys(patch).some(k => geomKeys.includes(k))) patch = Object.assign({}, patch, { rout: Object.assign({}, panelSettings.rout, { sectBits: {} }, patch.rout || {}) });
  panelSettings = Panel.normalize(Object.assign({}, panelSettings, patch, patch.rail ? { rail: Object.assign({}, panelSettings.rail, patch.rail) } : {}));
  relayoutPanel(false);
}
// ---- expressions in panel grid/copy/gap fields ----
// Columns, rows, gaps and member copies take a number or an arithmetic
// formula (panel-expr.js). Variables are defined in one text box; changing
// them re-evaluates every formula field. Invalid input keeps the previous
// numeric setting and shows the message beside the field.
const PANEL_EXPR_DLG = { cols: 'dpCols', rows: 'dpRows', gapX: 'dpGapX', gapY: 'dpGapY' };
function panelExprSpec(key) {
  if (key === 'cols' || key === 'rows') return { label: key === 'cols' ? 'Columns' : 'Rows', integer: true, min: 1, max: Panel.GRID_MAX };
  if (key === 'gapX' || key === 'gapY') return { label: key === 'gapX' ? 'Gap between columns' : 'Gap between rows', min: 0, unit: ' mm', blank: null };
  if (key.startsWith('m:')) return { label: 'Copies', integer: true, min: 1, max: Panel.MAX_COPIES };
  return null;
}
function panelExprRaw(key, value) {
  return Object.prototype.hasOwnProperty.call(panelFieldExprs, key) ? panelFieldExprs[key] : (value == null ? '' : String(value));
}
function panelExprResolveVars() {
  try { return { vars: PanelExpr.parseBindings(panelVarsText) }; }
  catch (e) { return { error: e && e.message ? e.message : String(e) }; }
}
function panelExprEval(key, raw, vars) {
  const spec = panelExprSpec(key);
  if (!spec) return { error: 'Unknown field' };
  try { return { value: PanelExpr.evalField(raw, Object.assign({}, spec, { vars: vars || {} })) }; }
  catch (e) { return { error: e && e.message ? e.message : String(e) }; }
}
function updatePanelExprDom(key) {
  const err = panelFieldErrors[key] || '';
  const mark = (el, errEl) => {
    if (!el) return;
    if (err) { el.setAttribute('aria-invalid', 'true'); el.title = err; }
    else { el.removeAttribute('aria-invalid'); if (errEl) el.title = ''; }
    if (errEl) { errEl.textContent = err; errEl.classList.toggle('exprerr', !!err); }
  };
  syncPanelChecks();
  const dlgId = PANEL_EXPR_DLG[key];
  if (dlgId) {
    const el = $(dlgId);
    mark(el, el && $(dlgId + 'Err'));
    const strip = $(key === 'cols' ? 'pnCols' : key === 'rows' ? 'pnRows' : '');
    if (strip) {
      if (err) { strip.setAttribute('aria-invalid', 'true'); strip.title = err; }
      else { strip.removeAttribute('aria-invalid'); strip.title = ''; }
    }
  }
  if (key.startsWith('m:')) {
    const id = key.slice(2), esc = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(id) : id;
    mark(document.querySelector('[data-mem-copies="' + esc + '"]'), document.querySelector('[data-mem-err="' + esc + '"]'));
  }
}
function setPanelExprField(key, raw) {
  panelFieldExprs[key] = raw;
  const vr = panelExprResolveVars();
  panelVarsError = vr.error || '';
  if (vr.error) { panelFieldErrors[key] = 'Fix the variables first'; updatePanelExprDom(key); return; }
  const r = panelExprEval(key, raw, vr.vars);
  if (r.error) { panelFieldErrors[key] = r.error; updatePanelExprDom(key); return; }
  delete panelFieldErrors[key];
  if (key.startsWith('m:')) panelUpdateMember(key.slice(2), { copies: r.value });
  else setPanelSetting({ [key]: r.value });
}
function setPanelVars(text) {
  panelVarsText = text;
  const vr = panelExprResolveVars();
  panelVarsError = vr.error || '';
  if (vr.error) {
    const vb = $('dpVars'), ve = $('dpVarsErr');
    if (vb) { vb.setAttribute('aria-invalid', 'true'); vb.title = vr.error; }
    if (ve) { ve.textContent = vr.error; ve.classList.add('exprerr'); }
    syncPanelChecks();
    return;
  }
  const vals = {};
  for (const key of Object.keys(panelFieldExprs)) {
    const r = panelExprEval(key, panelFieldExprs[key], vr.vars);
    if (r.error) panelFieldErrors[key] = r.error;
    else { delete panelFieldErrors[key]; vals[key] = r.value; }
  }
  const patch = {};
  for (const key of Object.keys(vals)) if (!key.startsWith('m:')) patch[key] = vals[key];
  if (panelSettings.members.length) {
    let changed = false;
    const members = panelSettings.members.map(m => {
      const k = 'm:' + m.id;
      if (!Object.prototype.hasOwnProperty.call(vals, k) || vals[k] === m.copies) return m;
      changed = true;
      return Object.assign({}, m, { copies: vals[k] });
    });
    if (changed) patch.members = members;
  }
  if (Object.keys(patch).length) setPanelSetting(patch);
  else syncPanelUI();
}
// The panel copy under a view point (design units), the point inside that
// copy's own design frame and the design it belongs to.
function panelLocate(wx, wy) {
  if (!panelP) return null;
  const k = panelUnit();
  for (let i = 0; i < panelInsts.length; i++) {
    const b = panelP.boards[i], M = panelDesignModel(b && b.design);
    if (!M || !M.bb || !panelInsts[i]) continue;
    const [x, y] = Panel.apply(Panel.invert(panelInsts[i]), wx, wy);
    const km = unitMM(M.units), pad = 2 * k / (view.s * (km || 1)), bb = M.bb;
    if (x >= bb[0] - pad && x <= bb[2] + pad && y >= bb[1] - pad && y <= bb[3] + pad) {
      return { i, x, y, design: (b && b.design) || 'primary', model: M };
    }
  }
  return null;
}
function panelHit(at, px = 3) {
  if (!at || !at.model) return null;
  const kD = panelUnit(), kM = unitMM(at.model.units), tol = px * kD / (view.s * (kM || 1));
  return hitTestModel(at.model, at.x, at.y, tol);
}
// ---- dragging a member block on the canvas: moves its at placement ----
let panelMemberDrag = null;
function panelMemberDown(wx, wy, sx, sy) {
  if (!panelSettings || !panelSettings.members.length) return false;
  const m = panelMemberAt(wx, wy);
  if (!m) return false;
  panelMemberDrag = { id: m.id, x: sx, y: sy, wx, wy, atX: m.atX, atY: m.atY, moved: false };
  return true;
}
function panelMemberMove(wx, wy, sx, sy) {
  const d = panelMemberDrag;
  if (!d) return;
  if (!d.moved && Math.hypot(sx - d.x, sy - d.y) > 3) d.moved = true;
  if (!d.moved) return;
  panelAutoLayoutNote = '';
  const k = panelUnit(), q = v => Math.round(v * 20) / 20;
  const at = { x: q(d.atX + (wx - d.wx) * k), y: q(d.atY + (wy - d.wy) * k) };
  panelSettings = Panel.normalize(Object.assign({}, panelSettings, { members: panelSettings.members.map(m => m.id === d.id ? Object.assign({}, m, { at }) : m) }));
  relayoutPanel(false);
}
function panelMemberUp() {
  const d = panelMemberDrag;
  panelMemberDrag = null;
  if (d && d.moved) { requestDraw(); return true; }
  return false;
}
// Rails and the panel edge, over the copies (Canvas2D, design units).
// guide: draw the panel guide (default: the Panel guide button's state);
// outline: draw the Panel outline layer (the export preview has its own)
function drawPanelOverlay(guide = panelGuideOn(), outline = true) {
  if (!panelP) return;
  const k = panelUnit(), minW = 1 / view.s;
  baseTransform();
  const rect = q => [q[0] / k, q[1] / k, (q[2] - q[0]) / k, (q[3] - q[1]) / k];
  if (guide) {
    ctx.fillStyle = 'rgba(255, 215, 0, 0.10)';
    for (const q of panelP.rails) ctx.fillRect(...rect(q));
    ctx.strokeStyle = 'rgba(255, 215, 0, 0.55)'; ctx.lineWidth = minW;
    for (const q of panelP.rails) ctx.strokeRect(...rect(q));
  }
  // the panel's outline, as the export writes it: the panel edge, or the routed contour of a milled panel
  const PL = panelLayerConfig();
  if (outline && PL.outline.vis) {
    ctx.strokeStyle = PL.outline.color; ctx.lineWidth = 1.5 * minW; ctx.lineJoin = 'round';
    ctx.beginPath();
    if (panelP.settings.method === 'milling' && panelP.mill && panelP.mill.contour) {
      for (const l of panelP.mill.contour.loops) { const p = PanelMill.sample(l, Math.PI / 36); ctx.moveTo(p[0] / k, p[1] / k); for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i] / k, p[i + 1] / k); ctx.closePath(); }
    } else ctx.rect(0, 0, panelP.w / k, panelP.h / k);
    ctx.stroke();
  }
  // V-scores: dashed, edge to edge; removed ones faint, so a click brings them back
  if (PL.vcut.vis) for (const v of panelP.vscores) {
    const drag = scoreDrag && scoreDrag.anchor === v.anchor && scoreDrag.moved;
    const hot = scoreHover === v.anchor || drag;
    ctx.strokeStyle = v.off ? hexA(PL.vcut.color, 0.35) : PL.vcut.color;
    ctx.lineWidth = (hot ? 3 : v.off ? 1 : 1.5) * minW;
    ctx.setLineDash(v.off ? [2 * minW, 5 * minW] : [8 * minW, 4 * minW]);
    ctx.beginPath();
    if (v.axis === 'x') { ctx.moveTo(v.at / k, v.from / k); ctx.lineTo(v.at / k, v.to / k); }
    else { ctx.moveTo(v.from / k, v.at / k); ctx.lineTo(v.to / k, v.at / k); }
    ctx.stroke();
  }
  ctx.setLineDash([]);
  if (PL.mill.vis) {
    if (panelP.routes) { drawPanelRoutes(k, minW); drawPanelGaps(k, minW); }
    if (panelP.mill) drawPanelMill(k, minW);
  }
  drawPanelMarks(k, minW, guide);
  drawPanelBalance(k, minW);
  // the spot a finding in the list points at
  if (panelSpot) {
    const q = panelSpot.map(n => n / k), pad = 4 * minW;
    ctx.strokeStyle = '#ff7b72'; ctx.lineWidth = 2 * minW;
    ctx.strokeRect(q[0] - pad, q[1] - pad, q[2] - q[0] + 2 * pad, q[3] - q[1] + 2 * pad);
  }
}
// Milled panel: the routed contour (orange), the tabs (filled; removed ones as a
// dashed box so a click brings them back) and the mouse-bite holes.
function drawPanelMill(k, minW) {
  const Mi = panelP.mill, col = panelLayerConfig().mill.color;
  if (Mi.contour) {
    ctx.strokeStyle = col; ctx.lineWidth = 1.5 * minW; ctx.lineJoin = 'round';
    ctx.beginPath();
    for (const l of Mi.contour.loops) { const p = PanelMill.sample(l, Math.PI / 36); ctx.moveTo(p[0] / k, p[1] / k); for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i] / k, p[i + 1] / k); ctx.closePath(); }
    ctx.stroke();
  }
  for (const t of Mi.tabs) {
    if (!t.rect) {
      if (t.hitRect) { const r = t.hitRect; ctx.strokeStyle = '#ff7b72'; ctx.lineWidth = 1.5 * minW; ctx.setLineDash([3 * minW, 3 * minW]); ctx.strokeRect(r[0] / k, r[1] / k, (r[2] - r[0]) / k, (r[3] - r[1]) / k); ctx.setLineDash([]); }
      continue;
    }
    const hot = tabHover === t.id || (tabDrag && tabDrag.id === t.id && tabDrag.moved);
    const q = [t.rect[0] / k, t.rect[1] / k, (t.rect[2] - t.rect[0]) / k, (t.rect[3] - t.rect[1]) / k];
    if (t.off) { ctx.strokeStyle = hexA(col, 0.5); ctx.lineWidth = minW; ctx.setLineDash([2 * minW, 3 * minW]); ctx.strokeRect(...q); ctx.setLineDash([]); continue; }
    ctx.fillStyle = t.uneven ? 'rgba(255, 123, 114, 0.45)' : hexA(col, 0.35);
    ctx.fillRect(...q);
    if (hot) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 2 * minW; ctx.strokeRect(...q); }
  }
  ctx.fillStyle = '#05070a'; ctx.strokeStyle = '#e6edf3'; ctx.lineWidth = minW;
  for (const b of Mi.bites) { ctx.beginPath(); ctx.arc(b.x / k, b.y / k, Math.max(b.d / 2 / k, 1.5 * minW), 0, 2 * Math.PI); ctx.fill(); ctx.stroke(); }
}
// V-cut router slots: the bit's width along its centre line (what it removes),
// an outline of the centre line on top; removed automatic slots faint and
// dashed, so a click brings them back. A slot being drawn (Shift+drag) too.
const rcv = document.createElement('canvas'), rctx = rcv.getContext('2d'); // scratch for the slot outlines
function drawPanelRoutes(k, minW) {
  const R = panelP.routes, bit = R.params.bit, col = panelLayerConfig().mill.color;
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const path = pts => { ctx.beginPath(); ctx.moveTo(pts[0] / k, pts[1] / k); for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i] / k, pts[i + 1] / k); };
  // Draw mode F = outline: the edge of the bit's whole sweep, so a slot sampled
  // along a rounded corner reads as one band. Each sweep is stroked wide on a
  // scratch canvas, then its inside is erased; overlapping slots merge.
  const outl = [];
  const slot = (pts, hot, b = bit) => {
    const lw = (hot ? 2 : 1) * minW, line = hot ? '#fff' : col;
    if (state.fillMode === 1) { outl.push({ pts, hot, w: b / k, lw }); return; }
    path(pts);
    if (!state.fillMode) { ctx.strokeStyle = hexA(col, 0.5); ctx.lineWidth = Math.max(b / k, 2 * minW); ctx.stroke(); }
    ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke();
  };
  const flushOutlines = () => {
    if (!outl.length) return;
    const cvs = ctx.canvas;
    if (rcv.width !== cvs.width || rcv.height !== cvs.height) { rcv.width = cvs.width; rcv.height = cvs.height; }
    const g = rctx, T = ctx.getTransform(), main = ctx;
    for (const hot of [false, true]) {
      const set = outl.filter(o => !!o.hot === hot);
      if (!set.length) continue;
      g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'source-over'; g.clearRect(0, 0, rcv.width, rcv.height);
      g.setTransform(T); g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = hot ? '#fff' : col;
      ctx = g;
      for (const o of set) { path(o.pts); g.lineWidth = o.w + 2 * o.lw; g.stroke(); }
      g.globalCompositeOperation = 'destination-out';
      for (const o of set) { path(o.pts); g.lineWidth = o.w; g.stroke(); }
      g.globalCompositeOperation = 'source-over';
      ctx = main;
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(rcv, 0, 0); ctx.restore();
    }
  };
  for (const q of R.slots) {
    const hot = routeHover === q.id || (routeDrag && routeDrag.id === q.id && routeDrag.moved);
    if (!q.off) {
      slot(q.pts, hot, Number(q.bit) || bit);
      // the ends of an open slot are handles: drag one to extend or trim it
      const n = q.pts.length, closed = n >= 6 && Math.hypot(q.pts[0] - q.pts[n - 2], q.pts[1] - q.pts[n - 1]) < 1e-6;
      if (hot && !closed) {
        ctx.fillStyle = '#fff'; ctx.strokeStyle = '#05070a'; ctx.lineWidth = minW;
        for (const [x, y] of [[q.pts[0], q.pts[1]], [q.pts[n - 2], q.pts[n - 1]]]) {
          ctx.beginPath(); ctx.rect(x / k - 3 * minW, y / k - 3 * minW, 6 * minW, 6 * minW); ctx.fill(); ctx.stroke();
        }
      }
      continue;
    }
    path(q.pts);
    ctx.strokeStyle = hot ? '#fff' : hexA(col, 0.6); ctx.lineWidth = (hot ? 2 : 1) * minW; ctx.setLineDash([2 * minW, 3 * minW]); ctx.stroke(); ctx.setLineDash([]);
  }
  if (routeDraw && routeDraw.moved) slot([routeDraw.x0, routeDraw.y0, routeDraw.x1, routeDraw.y1], true);
  flushOutlines();
}
// The stretches of board edge no slot reaches: red, so the unmilled section is
// visible on the panel and not only in the findings.
function drawPanelGaps(k, minW) {
  const gaps = panelP.routes && panelP.routes.gaps || [];
  if (!gaps.length) return;
  ctx.strokeStyle = '#ff5f56'; ctx.lineWidth = 3 * minW; ctx.lineCap = 'round'; ctx.setLineDash([2 * minW, 2 * minW]);
  for (const g of gaps) {
    const p = g.pts;
    if (!p || p.length < 4) continue;
    ctx.beginPath(); ctx.moveTo(p[0] / k, p[1] / k);
    for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i] / k, p[i + 1] / k);
    ctx.stroke();
  }
  ctx.setLineDash([]);
}
// ---- editing router slots on the canvas: click removes / restores an automatic
// slot; Shift+drag draws a slot of your own, drag moves it; right-click removes either ----
let routeDrag = null, routeHover = null, routeDraw = null;
function panelRouteAt(wx, wy) {
  if (!panelOn || !panelP || !panelP.routes) return null;
  const k = panelUnit(), x = wx * k, y = wy * k, tol = Math.max(panelP.routes.params.bit / 2, 5 / view.s * k);
  let best = null, bd = Infinity;
  for (const q of panelP.routes.slots) {
    const p = q.pts;
    for (let i = 2; i < p.length; i += 2) {
      const ax = p[i - 2], ay = p[i - 1], dx = p[i] - ax, dy = p[i + 1] - ay, L = dx * dx + dy * dy;
      const t = L ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L)) : 0, d = Math.hypot(x - ax - t * dx, y - ay - t * dy);
      if (d <= tol && d < bd) { bd = d; best = q; }
    }
  }
  return best;
}
// An end of the slot under the view point: { q, end: 'a'|'b' }. A closed loop
// (a routed cut-out) has no ends to drag.
function routeEndAt(wx, wy) {
  const q = panelRouteAt(wx, wy);
  if (!q || q.off) return null;
  const k = panelUnit(), x = wx * k, y = wy * k, n = q.pts.length;
  if (n < 4) return null;
  if (n >= 6 && Math.hypot(q.pts[0] - q.pts[n - 2], q.pts[1] - q.pts[n - 1]) < 1e-6) return null;
  const tol = Math.max(panelP.routes.params.bit / 2, 7 / view.s * k);
  const da = Math.hypot(x - q.pts[0], y - q.pts[1]), db = Math.hypot(x - q.pts[n - 2], y - q.pts[n - 1]);
  if (da <= tol || db <= tol) return { q, end: da <= db ? 'a' : 'b' };
  return null;
}
// a point for a hand slot: panel mm, rounded to 0.05 mm
const routeSnap = v => Math.round(v * panelUnit() * 20) / 20;
function routeDragMove(wx, wy) {
  const q = panelP.routes.slots.find(r => r.id === routeDrag.id);
  if (!q || q.off) return;
  const x = routeSnap(wx), y = routeSnap(wy), n = q.pts.length;
  if (routeDrag.end) {
    // drag one end: a hand slot's own x0…y1, or a hand edit of an automatic slot's first/last point
    const a = routeDrag.end === 'a' ? [x, y] : [q.pts[0], q.pts[1]];
    const b = routeDrag.end === 'b' ? [x, y] : [q.pts[n - 2], q.pts[n - 1]];
    panelSettings = q.auto ? Panel.editRoute(panelSettings, q.id, { a, b })
      : Panel.editRoute(panelSettings, q.id, { x0: a[0], y0: a[1], x1: b[0], y1: b[1] });
  } else if (!q.auto) {
    const dx = x - routeDrag.at[0], dy = y - routeDrag.at[1], o = routeDrag.orig;
    panelSettings = Panel.editRoute(panelSettings, q.id, { x0: o[0] + dx, y0: o[1] + dy, x1: o[2] + dx, y1: o[3] + dy });
  } else return;
  relayoutPanel(false);
}
function routeDragEnd() {
  const d = routeDrag; routeDrag = null;
  if (!d.moved && d.auto) { panelSettings = Panel.editRoute(panelSettings, d.id, 'toggle'); relayoutPanel(false); }
  else requestDraw();
}
function routeDrawMove(wx, wy) {
  let x = routeSnap(wx), y = routeSnap(wy);
  // nearly level or plumb: exactly so
  const dx = x - routeDraw.x0, dy = y - routeDraw.y0;
  if (Math.abs(dy) < Math.abs(dx) * 0.1) y = routeDraw.y0; else if (Math.abs(dx) < Math.abs(dy) * 0.1) x = routeDraw.x0;
  routeDraw.x1 = x; routeDraw.y1 = y;
  requestDraw();
}
function routeDrawEnd() {
  const d = routeDraw; routeDraw = null;
  if (d.moved && Math.hypot(d.x1 - d.x0, d.y1 - d.y0) >= 0.2) { panelSettings = Panel.addRoute(panelSettings, d); relayoutPanel(false); }
  else requestDraw();
}
// ---- editing tabs on the canvas: click removes / restores, drag moves along the edge ----
let tabDrag = null, tabHover = null;
function panelTabAt(wx, wy) {
  if (!panelOn || !panelP || !panelP.mill) return null;
  const k = panelUnit(), x = wx * k, y = wy * k, pad = 4 / view.s * k;
  return panelP.mill.tabs.find(t => { const r = t.rect || t.hitRect; return r && x >= r[0] - pad && x <= r[2] + pad && y >= r[1] - pad && y <= r[3] + pad; }) || null;
}
function tabDragMove(wx, wy) {
  const t = panelP.mill.tabs.find(q => q.id === tabDrag.id);
  if (!t) return;
  const along = (t.axis === 'y' ? wy : wx) * panelUnit();
  const v = Math.min(t.hi, Math.max(t.lo, Math.round(along * 20) / 20));
  const shift = Math.round((v - t.nominal) * 1000) / 1000;
  if (!t.moved || Math.abs(shift - t.shift) > 1e-9) { panelSettings = Panel.editTab(panelSettings, t.id, { shift }); relayoutPanel(false); }
}
function tabDragEnd() {
  const d = tabDrag; tabDrag = null;
  if (!d.moved) { panelSettings = Panel.editTab(panelSettings, d.id, 'toggle'); relayoutPanel(false); }
  else requestDraw();
}
// The source's name for {source} in rail texts and the exported file names.
// The job file's project, else the label of the set unless it is generic, else the
// files' common prefix (video-F_Cu.gbr, video-B_Cu.gbr … -> video).
function panelSourceName() {
  const V = variants.primary, M = V.model;
  if (M && M.project) return String(M.project).trim();
  const label = (V.files.layout || '').replace(/\s*\(\d+ files?\)$/, '').replace(/\.[^./\\]+$/, '').replace(/[\/\\]+$/, '').split(/[\/\\]/).pop();
  const names = (V.source && V.source.entries || []).map(e => String(e.name).replace(/\\/g, '/').split('/').pop());
  if (!/^Gerber set$/i.test(label) || names.length < 2) return label;
  let p = names[0];
  for (const n of names) while (p && !n.startsWith(p)) p = p.slice(0, -1);
  p = p.replace(/[-_. ]+$/, '');
  return p.length >= 2 ? p : label;
}
// Fiducials (copper, mask opening, clear area), tooling holes, rail texts, and
// the board's own fiducials ringed in every copy.
function drawPanelMarks(k, minW, guide = true) {
  const K = panelP.marks;
  if (!K) return;
  const M = K.params, bottomView = view.side === 'bottom';
  const disc = (x, y, r) => { ctx.beginPath(); ctx.arc(x / k, y / k, r / k, 0, 2 * Math.PI); };
  // fiducial highlight (a layer, off by default): every board fiducial in every
  // copy ringed, the template one solid, and every panel fiducial
  const PL = panelLayerConfig(), bd = panelBoardData(), pick = bd.fids[panelSettings.fid.pick] || bd.fids[0];
  if (PL.fidhi.vis) {
    const hc = PL.fidhi.color;
    if (bd.fids.length) for (const b of panelP.boards) for (const f of bd.fids) {
      const [x, y] = Panel.apply(b.m, f.x, f.y);
      ctx.strokeStyle = f === pick && panelSettings.fid.source === 'board' ? hc : hexA(hc, 0.55);
      ctx.lineWidth = 1.5 * minW; ctx.setLineDash(f === pick ? [] : [3 * minW, 3 * minW]);
      disc(x, y, Math.max(f.d, 6 * minW * k)); ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.strokeStyle = hc; ctx.lineWidth = 1.5 * minW;
    for (const f of K.fids) { disc(f.x, f.y, Math.max(M.fid.clear / 2 + 0.5, 8 * minW * k)); ctx.stroke(); }
  }
  const seen = new Set(), fc = PL.fid.color;
  if (PL.fid.vis) for (const f of K.fids) {
    const onView = (f.side === 'bottom') === bottomView, both = seen.has(f.id + ':' + f.x + ':' + f.y);
    seen.add(f.id + ':' + f.x + ':' + f.y);
    if (both && !onView) continue;
    const hot = markHover === f.id || (markDrag && markDrag.id === f.id && markDrag.moved);
    if (guide) {
      ctx.fillStyle = 'rgba(120, 200, 255, 0.07)'; disc(f.x, f.y, M.fid.clear / 2); ctx.fill();
      ctx.strokeStyle = 'rgba(120, 200, 255, 0.45)'; ctx.lineWidth = minW; ctx.setLineDash([2 * minW, 3 * minW]); ctx.stroke(); ctx.setLineDash([]);
    }
    ctx.strokeStyle = '#2e8b57'; ctx.lineWidth = (hot ? 2.5 : 1.2) * minW; disc(f.x, f.y, M.fid.mask / 2); ctx.stroke();
    disc(f.x, f.y, M.fid.d / 2);
    if (onView) { ctx.fillStyle = fc; ctx.fill(); } else { ctx.strokeStyle = fc; ctx.lineWidth = 1.2 * minW; ctx.stroke(); }
    if (hot) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5 * minW; disc(f.x, f.y, M.fid.clear / 2); ctx.stroke(); }
  }
  if (PL.drill.vis) for (const t of K.tools) {
    const hot = markHover === t.id || (markDrag && markDrag.id === t.id && markDrag.moved);
    disc(t.x, t.y, M.tool.d / 2); ctx.fillStyle = '#05070a'; ctx.fill();
    ctx.strokeStyle = hot ? '#fff' : M.tool.plated ? '#e8b04a' : PL.drill.color; ctx.lineWidth = (hot ? 2.5 : 1.5) * minW; ctx.stroke();
  }
  // the source board's drill hits: a fine ring, so they read as holes on the 2D view
  const srcM = variants.primary.model;
  if (srcM && srcM.layers && (!srcM.layers.DRILL || srcM.layers.DRILL.vis !== false) && bd.drills.length) {
    ctx.beginPath();
    for (const b of panelP.boards) for (const d of bd.drills) {
      const [x, y] = Panel.apply(b.m, d.x, d.y), r = Math.max(d.d / 2, 1.8 * minW * k) / k;
      ctx.moveTo(x / k + r, y / k);
      ctx.arc(x / k, y / k, r, 0, 2 * Math.PI);
    }
    ctx.strokeStyle = 'rgba(145, 216, 232, 0.55)';
    ctx.lineWidth = 1.1 * minW;
    ctx.stroke();
  }
  // the panel's own drill holes: dark bore, a bright ring and a cross, at least
  // a few pixels on screen so a 2 mm hole is visible at fit zoom
  if (PL.drill.vis) for (const h of panelP.holes || []) {
    const r = h.d / 2;
    disc(h.x, h.y, r); ctx.fillStyle = '#05070a'; ctx.fill();
    ctx.strokeStyle = h.plated ? '#ffd166' : PL.drill.color;
    ctx.lineWidth = 1.6 * minW;
    disc(h.x, h.y, Math.max(r, 3 * minW * k)); ctx.stroke();
    const c = Math.max(2.5 * minW * k, r * 0.5);
    ctx.beginPath();
    ctx.moveTo((h.x - c) / k, h.y / k); ctx.lineTo((h.x + c) / k, h.y / k);
    ctx.moveTo(h.x / k, (h.y - c) / k); ctx.lineTo(h.x / k, (h.y + c) / k);
    ctx.stroke();
  }
  // rail texts: the strokes the silkscreen gets (bottom ones mirrored, as on the bottom layer)
  const src = panelSourceName();
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (const t of K.texts) {
    if (t.missing) continue;
    const st = Panel.textStrokes(t, panelP, src);
    ctx.strokeStyle = (t.side === 'bottom') === bottomView ? '#f0f0f0' : 'rgba(240, 240, 240, 0.35)';
    ctx.lineWidth = Math.max(st.w / k, minW);
    ctx.beginPath();
    for (const l of st.lines) { ctx.moveTo(l[0] / k, l[1] / k); for (let i = 2; i < l.length; i += 2) ctx.lineTo(l[i] / k, l[i + 1] / k); }
    ctx.stroke();
  }
}
// Copper balancing / thieving: the features the panel adds to the copper. The
// side being looked at is solid, the other side faint (inner ones faintest).
function drawPanelBalance(k, minW) {
  const B = panelP.balance, PL = panelLayerConfig();
  if (!B || !B.on || !B.features.length || !PL.balance.vis) return;
  const bottomView = view.side === 'bottom', col = PL.balance.color;
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  for (const f of B.features) {
    const onView = f.side === 'inner' ? false : (f.side === 'bottom') === bottomView;
    const c = onView ? col : hexA(col, f.side === 'inner' ? 0.18 : 0.32);
    if (f.w != null) {
      // a rib pattern's stroke: the copper line is as wide as the feature size
      const p = f.pts;
      ctx.strokeStyle = c; ctx.lineWidth = Math.max(f.w / k, minW);
      ctx.beginPath(); ctx.moveTo(p[0] / k, p[1] / k);
      for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i] / k, p[i + 1] / k);
      ctx.stroke();
      continue;
    }
    ctx.fillStyle = c;
    ctx.beginPath();
    if (f.shape === 'dot') ctx.arc(f.x / k, f.y / k, f.size / 2 / k, 0, 2 * Math.PI);
    else {
      const p = f.pts;
      ctx.moveTo(p[0] / k, p[1] / k);
      for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i] / k, p[i + 1] / k);
      ctx.closePath();
    }
    ctx.fill();
  }
}
// ---- dragging fiducials and tooling holes; right-click removes one ----
let markDrag = null, markHover = null;
function panelMarkAt(wx, wy) {
  if (!panelOn || !panelP || !panelP.marks) return null;
  const k = panelUnit(), x = wx * k, y = wy * k, M = panelP.marks.params;
  let best = null, bd = Infinity;
  const PL = panelLayerConfig();
  for (const m of [...(PL.fid.vis ? panelP.marks.fids : []), ...(PL.drill.vis ? panelP.marks.tools : [])]) {
    const r = Math.max((m.id[0] === 't' ? M.tool.d : M.fid.mask) / 2, 6 / view.s * k), d = Math.hypot(m.x - x, m.y - y);
    if (d <= r && d < bd) { bd = d; best = m; }
  }
  return best;
}
function markDragMove(wx, wy) {
  const k = panelUnit();
  // keep the mark inside the panel; round to 0.05 mm
  const q = v => Math.round(v * 20) / 20;
  const x = q(Math.min(panelP.w, Math.max(0, wx * k))), y = q(Math.min(panelP.h, Math.max(0, wy * k)));
  panelSettings = Panel.moveMark(panelSettings, markDrag.id, { x, y });
  relayoutPanel(false);
}
// The right-click action at a point in view pixels: remove a fiducial or
// tooling hole, or an automatic router slot. The touch long press calls it too.
// True when it acted (the board menu then stays shut).
function panelContextAt(x, y) {
  if (!panelOn || !D || state.measure) return false;
  const m = panelMarkAt(...s2w(x, y));
  if (!m) {
    const q = panelRouteAt(...s2w(x, y));
    if (!q || q.off) return false;
    panelSettings = Panel.editRoute(panelSettings, q.id, 'off');
    routeHover = null; cv.style.cursor = ''; relayoutPanel(false);
    return true;
  }
  panelSettings = Panel.editMark(panelSettings, m.id, 'off');
  markHover = null; cv.style.cursor = ''; relayoutPanel(false);
  return true;
}
// ---- editing V-scores on the canvas: click removes / restores, drag moves (snapping) ----
let scoreDrag = null, scoreHover = null, panelSpot = null;
// The score within a few pixels of a view point (design units), or null.
function panelScoreAt(wx, wy) {
  if (!panelOn || !panelP || panelSettings.method !== 'vcut') return null;
  const k = panelUnit(), tol = 6 / view.s;
  let best = null, bd = Infinity;
  for (const v of panelP.vscores) {
    const along = (v.axis === 'x' ? wy : wx) * k, across = (v.axis === 'x' ? wx : wy) * k;
    if (along < v.from - 1 || along > v.to + 1) continue;
    const d = Math.abs(across - v.at) / k;
    if (d <= tol && d < bd) { bd = d; best = v; }
  }
  return best;
}
function scoreDragMove(wx, wy) {
  const v = panelP.vscores.find(q => q.anchor === scoreDrag.anchor);
  if (!v) return;
  const at = (v.axis === 'x' ? wx : wy) * panelUnit();
  const tg = Panel.scoreTargets(panelP, v.axis);
  // the panel edge-to-board lines count too, so a rail score can sit on them
  const snap = tg.reduce((a, t) => (Math.abs(t - at) < Math.abs(a - at) ? t : a), tg[0]);
  const shift = Math.round((snap - v.auto) * 1e6) / 1e6;
  if (shift !== v.shift) { panelSettings = Panel.editScore(panelSettings, v.anchor, { shift }); relayoutPanel(false); }
}
function scoreDragEnd() {
  const d = scoreDrag; scoreDrag = null;
  if (!d.moved) { panelSettings = Panel.editScore(panelSettings, d.anchor, 'toggle'); relayoutPanel(false); }
  else requestDraw();
}
async function setPanel(on) {
  on = !!on && !!variants.primary.model;
  if (on === panelOn) return;
  if (on) {
    if (activeVariant !== 'primary') setActiveVariant('primary');
    panelSettings = loadPanelSettings();
    state.selInst = 0;
  }
  panelOn = on;
  if (meas.cur || meas.kept.length) clearMeasurements(); // board vs panel coordinates
  document.body.classList.toggle('modePanel', on);
  $('btnPanel').classList.toggle('on', on);
  $('btnPanel').setAttribute('aria-pressed', String(on));
  $('tabPanel').hidden = !on;
  $('right').classList.toggle('hasPanel', on);
  clearSel();
  if (on) {
    if (curTab !== 'panel') tabBeforePanel = curTab;
    selectTab('panel');
    relayoutPanel(true);
  } else {
    if (curTab === 'panel') selectTab(tabBeforePanel);
    $('dlgPanel').hidden = true;
    panelP = panelInsts = null; panelFlatCache = null;
    { const M = variants.primary.model; if (M && M._glPanel) { glFreeGeo(M._glPanel); M._glPanel = null; } }
    scoreDrag = scoreHover = panelSpot = markDrag = markHover = routeDrag = routeHover = routeDraw = null; cv.style.cursor = ''; cv.title = '';
    fit();
  }
  renderPanelLayers();
  // leaving panel mode changes what the 3D view shows (panel -> board): mark a
  // hidden view stale as well, or re-entering 3D shows the panel scene again
  if (view3d) view3d.designChanged();
}
$('btnPanel').onclick = () => setPanel(!panelOn);

// ---- Panel tab (quick controls) and the settings window ----
const fmtMM = n => (Math.round(n * 100) / 100).toString();
const escHtml = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
$('pnProfile').innerHTML = PanelProfiles.PROFILES.map(p => `<option value="${p.id}">${escHtml(p.name)}</option>`).join('');
$('pnFrame').innerHTML = Object.entries(Panel.FRAMES).map(([k, v]) => `<option value="${k}">${escHtml(v)}</option>`).join('');
$('pnProfile').onchange = e => setPanelSetting({ profile: e.target.value });
$('pnFrame').onchange = e => setPanelSetting({ frame: e.target.value });
$('pnRot').onchange = e => setPanelSetting({ rot: +e.target.value });
$('pnVcut').onclick = () => setPanelSetting({ method: 'vcut' });
$('pnMill').onclick = () => setPanelSetting({ method: 'milling' });
for (const [id, key] of [['pnCols', 'cols'], ['pnRows', 'rows']]) $(id).addEventListener('change', e => setPanelExprField(key, e.target.value));
function panelFill() {
  const f = Panel.fill(panelBoardMM(), panelSettings);
  if (f) { setPanelSetting({ rows: f.rows, cols: f.cols, rot: f.rot }); fit(); }
}
$('pnFill').onclick = () => (panelSettings.members.length ? panelAutoFill() : panelFill());
$('pnGuide').onclick = () => setPanelGuide(!panelGuideOn());
syncPanelGuideBtn();
$('pnAdvanced').onclick = () => { const d = $('dlgPanel'); d.hidden = !d.hidden; if (!d.hidden) renderPanelDialog(); };
$('dpClose').onclick = () => { $('dlgPanel').hidden = true; };
DialogFocus.bind($('dlgPanel'), { trigger: $('pnAdvanced') });
const panelTabButtons = [...document.querySelectorAll('#dlgPanel .dtabs [role="tab"]')];
for (const b of panelTabButtons) b.onclick = () => { panelTabShown = b.dataset.ptab; renderPanelDialog(); };
$('dlgPanel').querySelector('.dtabs').addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const i = panelTabButtons.indexOf(document.activeElement);
  if (i < 0) return;
  const n = PanelDialogTabs.step(e.key, i, panelTabButtons.length);
  if (n < 0) return;
  e.preventDefault(); e.stopPropagation();
  panelTabButtons[n].focus();
  panelTabShown = panelTabButtons[n].dataset.ptab;
  renderPanelDialog();
});
{ // drag the settings window by its title
  const dlg = $('dlgPanel');
  $('dpTitle').addEventListener('pointerdown', e => {
    if (e.target.id === 'dpClose') return;
    const r = dlg.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
    const mv = ev => { dlg.style.left = Math.max(0, Math.min(window.innerWidth - 60, ev.clientX - dx)) + 'px'; dlg.style.top = Math.max(0, Math.min(window.innerHeight - 30, ev.clientY - dy)) + 'px'; };
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
    e.preventDefault();
  });
}
// Both panel writers now cut what crosses the cut line (the ODB++ one in the board step), so the
// old ODB++ finding about it goes; kept as a hook for the callers that refresh it.
function panelCutFinding() {
  if (panelP) panelP.findings = panelP.findings.filter(f => !f.cut);
}
// One check as a row: severity, the text (two lines; a click on it opens the
// rest) and, when the finding has a place, a Show button that zooms to it.
// `i` indexes panelP.findings; extra rows (field errors) pass i = -1.
const PANEL_SEV = { error: 'Error', warn: 'Warning', info: 'Note' };
function findingRowHtml(f, i, extra) {
  const go = f.bb && i >= 0
    ? `<button type="button" class="fnd-go" data-f="${i}" aria-label="${escHtml(PanelFindings.label(f))}" title="Zoom the panel to this spot">Show</button>`
    : '';
  return `<li class="fnd ${f.level}${extra ? ' ' + extra : ''}"><span class="fnd-sev">${PANEL_SEV[f.level] || 'Note'}</span>` +
    `<span class="fnd-txt" title="${escHtml(f.text)}">${escHtml(f.text)}</span>${go}</li>`;
}
// Findings sorted errors first, keeping their index into the list.
function findingsSorted(list) {
  const rank = { error: 0, warn: 1, info: 2 };
  return list.map((f, i) => [f, i]).sort((a, b) => (rank[a[0].level] ?? 3) - (rank[b[0].level] ?? 3) || a[1] - b[1]);
}
function findingsCountText(list) {
  const n = lv => list.filter(f => f.level === lv).length, parts = [];
  const e = n('error'), w = n('warn'), i = n('info');
  if (e) parts.push(`${e} error${e === 1 ? '' : 's'}`);
  if (w) parts.push(`${w} warning${w === 1 ? '' : 's'}`);
  if (i) parts.push(`${i} note${i === 1 ? '' : 's'}`);
  return parts.join(' · ');
}
// pre: findings that are not in panelP.findings (field and variable errors).
function findingsHtml(list, pre) {
  const out = [], all = (pre || []).concat(list);
  if (!all.length) out.push('<li class="fnd ok"><span class="fnd-sev">OK</span><span class="fnd-txt">No problems found for this profile.</span></li>');
  else {
    out.push(`<li class="fnd-count" aria-hidden="true">${findingsCountText(all)}</li>`);
    for (const f of pre || []) out.push(findingRowHtml(f, -1));
    for (const [f, i] of findingsSorted(list)) out.push(findingRowHtml(f, i));
  }
  if (panelSavedChecks) {
    const n = panelSavedChecks.findings.length;
    const when = savedChecksWhen(panelSavedChecks.savedAt);
    const same = typeof ProjectUI !== 'undefined' && ProjectUI.findingsMatch && ProjectUI.findingsMatch(panelSavedChecks.findings, list);
    out.push(`<li class="saved-checks">Saved with this project${escHtml(when)}: ${n} finding${n === 1 ? '' : 's'}${same ? ', same as above' : ' — open Advanced… ▸ Checks to compare'}</li>`);
    if (!same) for (const f of panelSavedChecks.findings) out.push(findingRowHtml(f, -1, 'saved-finding'));
  }
  return out.join('');
}
// A click on a finding with a place zooms the panel to it and outlines the spot.
function panelShowFinding(e) {
  const txt = e.target.closest('.fnd-txt');
  if (txt) { txt.classList.toggle('open'); return; }
  const btn = e.target.closest('[data-f]');
  if (!btn || !panelP) return;
  const f = panelP.findings[+btn.dataset.f];
  if (!f || !f.bb) return;
  const k = panelUnit(), pad = 3;
  panelSpot = f.bb.slice();
  fit([f.bb[0] - pad, f.bb[1] - pad, f.bb[2] + pad, f.bb[3] + pad].map(n => n / k));
}
function panelShowSection(id) {
  if (!panelP || !panelP.routes) return;
  const sec = panelP.routes.sections.find(x => x.id === id);
  if (!sec) return;
  const k = panelUnit(), pad = 3;
  panelSpot = sec.bb.slice();
  fit([sec.bb[0] - pad, sec.bb[1] - pad, sec.bb[2] + pad, sec.bb[3] + pad].map(n => n / k));
}
$('pnFindings').addEventListener('click', panelShowFinding);
$('dpBody').addEventListener('click', panelShowFinding);
// Show is a real <button>, so Enter and Space reach panelShowFinding as a click.
