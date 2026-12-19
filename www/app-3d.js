'use strict';
// 3D view mode glue (board3d.js).
// ======================= 3D VIEW =======================
// The 3D view takes over the canvas area; its settings are the right
// column's 3D tab, shown only while it is on. board3d.js (three.js) is loaded
// on first use and reads the primary design through window.CAMView3D.
const BOARD3D_VERSION = '20261219so';
let tabBefore3d = 'parts', model3d = null;
const CONTROLS_2D = ['btnMeasure', 'btnTop', 'btnBottom', 'chkLabels', 'chkDim', ...document.querySelectorAll('[data-fill], [data-meas]')];
// The layer list drives the 3D board, with a set of its own: the 2D set is
// kept aside while 3D is on (vis2d) and the 3D one while it is off (vis3d).
// The first time, the 3D set is what a finished board shows.
function realistic3dVis(M) {
  const roles = new Set();
  for (const side of ['top', 'bottom']) { const i = Board3DData.sideLayers(M, side); for (const n of [...i.mask, ...i.silk]) roles.add(String(n)); }
  for (const l of Object.values(M.layers)) l.vis = l.copper ? true : l.pseudo ? l.num !== 'KEEPOUT' : roles.has(String(l.num));
}
function enter3dLayers(M) {
  if (!M || M._in3d) return;
  M._in3d = true;
  for (const l of Object.values(M.layers)) { l.vis2d = l.vis; if (l.vis3d !== undefined) l.vis = l.vis3d; }
  if (!M._has3dSet) { M._has3dSet = true; realistic3dVis(M); }
}
function leave3dLayers(M) {
  if (!M || !M._in3d) return;
  M._in3d = false;
  for (const l of Object.values(M.layers)) { l.vis3d = l.vis; l.vis = l.vis2d; delete l.vis2d; }
}
// In panel mode the 3D view shows the whole panel: the design flattened once
// per copy (panel-flat.js), rebuilt when the layout changes.
let panelFlatCache = null;
function panelFlat() {
  const M = variants.primary.model;
  if (!panelOn || !panelP || !M) return null;
  const k = panelUnit(), sides = {}, silk = {};
  for (const side of ['top', 'bottom']) {
    const i = Board3DData.sideLayers(M, side);
    sides[side] = { copper: i.copper, mask: i.mask };
    silk[side] = i.silk.length ? i.silk[0] : null;
  }
  const keepOff = panelExportState().route === 'B';
  const mixed = !!(panelP.boards && panelP.boards.some(b => b.design && b.design !== 'primary'));
  if (panelFlatCache && panelFlatCache.P === panelP && panelFlatCache.M === M && panelFlatCache.keepOff === keepOff && panelFlatCache.mixed === mixed) return panelFlatCache.flat;
  let flat;
  if (mixed) {
    const designs = {};
    for (const b of panelP.boards) {
      if (designs[b.design]) continue;
      const d = typeof panelDesignById === 'function' ? panelDesignById(b.design) : null;
      if (d && d.model) designs[b.design] = d.model;
    }
    if (typeof odbMaterializeAll === 'function') for (const m of Object.values(designs)) odbMaterializeAll(m);
    flat = PanelFlat.flattenMixed(designs, panelP, { k, board: panelBoardData(), sourceName: panelSourceName(), keepOffBoard: keepOff });
  } else {
    flat = PanelFlat.flatten(M, panelP, { k, sides, silk, board: panelBoardData(), sourceName: panelSourceName(), keepOffBoard: keepOff, instanced: true });
  }
  panelFlatCache = { P: panelP, M, flat, keepOff, mixed };
  return flat;
}
window.CAMView3D = {
  snapshot() {
    const v = variants.primary, M = v.model;
    if (!M) return null;
    // the 3D view needs every layer (mask, silk, paste, component outlines), not only the shown ones
    if (typeof odbMaterializeAll === 'function') odbMaterializeAll(M);
    const F = panelFlat();
    const mixed = !!(F && F._mixed);
    // a panel: its own objects and drills (model), the board drawn once per copy (source, copies)
    const pnl = F ? (mixed
      ? { source: null, copies: null, srcBB: null, keepOff: F.panel.keepOffBoard, clip: F.panel.clip, paint: F.panel.paint }
      : { source: M, copies: F.panel.insts, srcBB: F.panel.srcBB, keepOff: F.panel.keepOffBoard, clip: F.panel.clip, paint: F.panel.paint }) : {};
    return { model: F || M, ...pnl, panel: F ? Object.assign({}, F.panel, { layers: panelLayerVis() }) : null, name: v.files.layout + (F ? ' (panel)' : ''), odbMode: M.odbDesign ? 'odb' : state.odbMode, colorOf: it => itemColor(it, F || M), typeVis: state.typeVis };
  },
  // what is selected in the primary design, for the 3D highlight (in a panel: on the selected copy)
  selection() {
    if (activeVariant !== 'primary' || !variants.primary.model) return null;
    const M = variants.primary.model;
    const F = panelFlat();
    if (F && F._mixed) {
      const S = PanelFlat.selection(F, state.selInst || 0, { item: state.selItem, part: state.selPart, nets: state.hiNets || [] });
      return { part: S.part, item: S.item, nets: S.nets, lighten, layerColor: n => (F.layers[n] && /^#[0-9a-f]{6}$/i.test(F.layers[n].color) ? F.layers[n].color : '#ffffff') };
    }
    const sel = { part: state.selPart, item: state.selItem, nets: state.hiNets, lighten, layerColor: n => (M.layers[n] && /^#[0-9a-f]{6}$/i.test(M.layers[n].color) ? M.layers[n].color : '#ffffff') };
    // a panel: the same selection, shown on the copy it was made on
    if (F) sel.copy = state.selInst || 0;
    return sel;
  },
  // a click on one face of the 3D board, in primary model units; null: off the board
  // (in a panel: panel units, taken back to the copy and the source design's frame)
  pick(p) {
    if (!p) { clearSel(); return; }
    if (!variants.primary.model) return;
    if (activeVariant !== 'primary') setActiveVariant('primary');
    const F = panelFlat();
    if (F) {
      const at = PanelFlat.locate(F, variants.primary.model.bb, p.x, p.y);
      if (!at) { clearSel(); return false; }
      state.selInst = at.i;
      if (F._mixed) return pickMixed3d(F, p, at);
      p = Object.assign({}, p, { x: at.x, y: at.y });
    }
    // a copper sheet of the exploded stack: its objects and nets only, no parts
    if (p.L != null) {
      const h = hitLayer3d(p.x, p.y, p.L, p.tol);
      if (!h) return false;
      if (!p.add) state.hiNets.clear();
      const net = itemNet(h, p.x, p.y);
      state.selItem = h; state.selNet = net; state.selPart = null;
      if (net) state.hiNets.add(net);
      showItem(h, net); requestDraw();
      return true;
    }
    selectHit(hitTest3d(p.x, p.y, p.side, p.tol), p.add);
    return true;
  },
  focusSelection() {
    if (activeVariant !== 'primary') return;
    const M = variants.primary.model, it = state.selItem;
    if (it && state.selNet && M.nets[state.selNet]) { const l = M.layers[it.L]; zoomTo(M.nets[state.selNet].bb, 5, l && (l.side === 'top' || l.side === 'bottom') ? l.side : undefined); }
    else if (state.selPart && M.parts[state.selPart]) { const p = M.parts[state.selPart]; zoomTo(p.bb, 12, p.mir ? 'bottom' : 'top'); }
  },
};
// The objects on one face of the board: its outer copper, and the checked
// layers shown on that side (mask, silkscreen, drawings), as hitTest ranks them.
function hitTest3d(x, y, side, tol, M = variants.primary.model) {
  const outer = Board3DData.sideLayers(M, side).copper;
  const order = Object.values(M.layers).filter(l => M.byLayer[l.num] && l.vis && !l.pseudo &&
    (l.copper ? outer != null && String(l.num) === String(outer) : !l.mirror3d && (l.side3d || (l.side === 'bottom' ? 'bottom' : 'top')) === side));
  order.sort((a, b) => (a.copper ? 1 : 0) - (b.copper ? 1 : 0)); // copper last: it wins ties, as the near side does in 2D
  let best = null, bestKey = null;
  for (const [it, li] of nearItems(M, x, y, tol, order)) {
    if (!itemColor(it, M) || !hitItem(it, x, y, tol)) continue;
    const key = [RANK[it.cls] ?? 5, -li];
    if (!best || key[0] < bestKey[0] || (key[0] === bestKey[0] && key[1] < bestKey[1])) { best = it; bestKey = key; }
  }
  if (!best || bestKey[0] >= 4) {
    let bp = null, area = Infinity;
    for (const p of Object.values(M.parts)) {
      const b = p.bb;
      if (!b || !!p.mir !== (side === 'bottom') || x < b[0] || x > b[2] || y < b[1] || y > b[3]) continue;
      const a = (b[2] - b[0]) * (b[3] - b[1]);
      if (a < area) { area = a; bp = p; }
    }
    if (bp) return { part: bp };
  }
  return best ? { item: best, net: itemNet(best, x, y) } : null;
}
function hitLayer3d(x, y, L, tol, M = variants.primary.model) {
  const l = M.layers[L];
  if (!l || !l.vis) return null;
  let best = null, bestRank = Infinity;
  for (const [it] of nearItems(M, x, y, tol, [l])) {
    if (!itemColor(it, M) || !hitItem(it, x, y, tol)) continue;
    const r = RANK[it.cls] ?? 5;
    if (r < bestRank) { best = it; bestRank = r; }
  }
  return best;
}
// A click on a flat mixed panel: hit-tested against its merged model, then
// reported as the member design's own item and net (as the 2D view does).
function pickMixed3d(F, p, at) {
  const strip = n => typeof n === 'string' ? n.replace(/^Board_\d+-/, '') : n;
  const info = (what) => {
    if (at.design === 'primary' && state.selItem && typeof showItem === 'function') { showItem(state.selItem, state.selNet); return; }
    const title = typeof panelDesignTitle === 'function' ? panelDesignTitle(at.design) : at.design;
    setInfo(`<div class="infoVariant">Board: ${esc(title)} · copy ${at.i + 1} · ${esc(what)}</div>`);
  };
  if (p.L != null) {
    const h = hitLayer3d(p.x, p.y, p.L, p.tol, F);
    if (!h) return false;
    if (!p.add) state.hiNets.clear();
    const orig = h.src || h, onet = strip(itemNet(h, p.x, p.y));
    state.selItem = orig; state.selNet = onet; state.selPart = null;
    if (onet) state.hiNets.add(onet);
    info(orig.cls || orig.t || 'item');
    requestDraw();
    return true;
  }
  const h = hitTest3d(p.x, p.y, p.side, p.tol, F);
  if (!h) { if (!p.add) clearSel(); return true; }
  if (!p.add) state.hiNets.clear();
  if (h.part) {
    const op = h.part.src || h.part;
    const it0 = (op.items || []).find(x => x.t !== 'text') || null;
    state.selPart = op.ref || null; state.selItem = it0 || null; state.selNet = null;
    info('part ' + (op.ref || op.decal || ''));
    requestDraw();
    return true;
  }
  const hc = h.item, orig = hc.src || hc, onet = strip(itemNet(hc, p.x, p.y));
  state.selItem = orig; state.selNet = onet; state.selPart = orig.part || null;
  if (onet) state.hiNets.add(onet);
  info(orig.cls || orig.t || 'item');
  requestDraw();
  return true;
}
// A project tab's saved 3D section: put it back once the 3D scene has been
// rebuilt for that tab (a build resets the section when the model changes).
let sectionApplyToken = 0, sectionApplyTries = 0;
function restore3dSection(sec) {
  const token = ++sectionApplyToken;
  sectionApplyTries = 0;
  const api = window.CAMView3DView;
  if (!sec || !view3d || !api || !api.setSection) return;
  const preview = sec.preview !== false;
  const tick = () => {
    if (token !== sectionApplyToken || !mode3d || !view3d) return;
    if (!api.ready || api.ready()) { api.setSection(sec, preview); return; }
    if (++sectionApplyTries < 300) setTimeout(tick, 100);
  };
  setTimeout(tick, 0);
}
function notify3D() {
  if (panelOn) {
    if (!variants.primary.model) setPanel(false);
    else {
      // another board: its own settings, not the last one's edits
      if (panelDesignKey() !== panelSettingsKey) { panelSettings = loadPanelSettings(); state.selInst = 0; panelExportReport = null; }
      relayoutPanel(true);
    }
  }
  if (!variants.primary.model && mode3d) {
    set3D(false);
    if (view3d && typeof view3d.forgetDesign === 'function') view3d.forgetDesign();
    return;
  }
  if (mode3d && variants.primary.model !== model3d) {
    leave3dLayers(model3d);
    model3d = variants.primary.model;
    enter3dLayers(model3d);
    syncLayerChecks();
  }
  if (view3d) {
    if (!variants.primary.model && typeof view3d.forgetDesign === 'function') view3d.forgetDesign();
    else view3d.designChanged();
  }
}
async function set3D(on) {
  on = !!on && !!variants.primary.model;
  if (on === mode3d) return;
  if (on && state.measure) toggleMeasure(false);
  mode3d = on;
  document.body.classList.toggle('mode3d', on);
  $('btn3d').classList.toggle('on', on);
  $('btn3d').setAttribute('aria-pressed', String(on));
  // the 2D view's own controls do nothing here; remember which were already off
  for (const id of CONTROLS_2D) {
    const el = typeof id === 'string' ? $(id) : id;
    if (on) { el.dataset.off3d = el.disabled ? '' : '1'; el.disabled = true; }
    else { if (el.dataset.off3d) el.disabled = false; delete el.dataset.off3d; }
  }
  if (on) { model3d = variants.primary.model; enter3dLayers(model3d); }
  else { leave3dLayers(model3d); model3d = null; }
  syncLayerChecks();
  $('tab3d').hidden = !on;
  $('right').classList.toggle('has3d', on);
  if (on) { if (curTab !== 'v3d') tabBefore3d = curTab; selectTab('v3d'); }
  else if (curTab === 'v3d') selectTab(tabBefore3d);
  if (!on) { if (view3d) view3d.hide(); requestDraw(); return; }
  if (!view3d) {
    $('overlay').hidden = false; $('overlayMsg').textContent = 'Loading the 3D view…';
    try { view3d = await import('./board3d.js?v=' + BOARD3D_VERSION); }
    catch (e) { console.error(e); $('overlay').classList.add('error'); $('overlayMsg').textContent = 'Could not load the 3D view: ' + (e && e.message || e); return; }
    if (typeof apply3dRotLock === 'function') apply3dRotLock();
  }
  if (mode3d) {
    // a scene left over from before a panel/design change made while 3D was off:
    // the model the view built is not the one it would show now
    const want = panelFlat() || variants.primary.model;
    if (view3d.builtModel && view3d.builtModel() !== want) view3d.markStale();
    view3d.show();
  }
}
$('btnRealistic').onclick = () => { const M = variants.primary.model; if (M && mode3d) { realistic3dVis(M); syncLayerChecks(); } };
$('btn3d').onclick = () => set3D(!mode3d);
