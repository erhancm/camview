'use strict';
// 2D canvas state, view transform, layer styles, Canvas2D drawing.
// ======================= RENDER =======================

const cv = document.getElementById('cv');
let ctx = cv.getContext('2d');
const mainCtx = ctx;
// off-screen layer buffer: dimmed items are drawn opaque here, then composited with one alpha so overlapping segment ends don't show
const lcv = document.createElement('canvas'), lctx = lcv.getContext('2d');
const ocv = document.createElement('canvas'), octx = ocv.getContext('2d');
// scratch buffer for layers that contain LPC (clear-polarity) objects: they
// must be composited with destination-out in Gerber paint order
const gcv = document.createElement('canvas'), gctx = gcv.getContext('2d');
// Draw mode F = outline: plain strokes show only the edge of their union, so a
// polyline's joints merge. While outlinePass runs, drawItem collects them here
// (with their transform); they are then painted widened by half a line and
// erased shrunk by half a line on ucv, which is composited onto ctx (so
// nothing already drawn is erased).
const ucv = document.createElement('canvas'), uctx = ucv.getContext('2d');
let outlineBatch = null;
const plainStroke = it => it.t === 'poly' && !it.fill && it.cls !== 'keepout' && it.cls !== 'pourout';
function outlinePass(minW, f) {
  if (state.fillMode !== 1) return f();
  outlineBatch = [];
  f();
  const B = outlineBatch;
  outlineBatch = null;
  if (!B.length) return;
  if (ucv.width !== cv.width || ucv.height !== cv.height) { ucv.width = cv.width; ucv.height = cv.height; }
  const g = uctx;
  g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'source-over'; g.clearRect(0, 0, ucv.width, ucv.height);
  g.lineCap = 'round'; g.lineJoin = 'round';
  for (const [it, color, T, m] of B) { g.setTransform(T); g.strokeStyle = color; g.lineWidth = Math.max(it.w || 0, m) + m; g.stroke(itemPath(it)); }
  g.globalCompositeOperation = 'destination-out'; g.strokeStyle = '#000';
  for (const [it, , T, m] of B) { const w = Math.max(it.w || 0, m) - m; if (w > 0) { g.setTransform(T); g.lineWidth = w; g.stroke(itemPath(it)); } }
  g.globalCompositeOperation = 'source-over';
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'source-over'; ctx.drawImage(ucv, 0, 0); ctx.restore();
}
// side = which side of the board is in front; flip = mirrored drawing (bottom side seen from below)
const view = { s: 5, ox: 0, oy: 0, rot: 0, side: 'top', flip: false, W: 0, H: 0, dpr: 1 };
// fillMode (F): 0 filled, 1 outline, 2 centerline
const state = { fillMode: 0, odbMode: 'odb', hiNets: new Set(), selPart: null, selItem: null, measure: false, dimFar: false, mirrorBottom: true, comparisonOpacity: 0.55, typeVis: {}, bg: '#0b0b0f', selColor: '#ffffff' };
// Measurement points are stored in mm so they survive switching the inspected design.
// cur = { mode, a, b, pa, pb, res, preview }; kept = finished measurements kept on screen
const meas = { mode: 'pp', snap: { center: true, vertex: true, mid: true, edge: true }, ortho: false, keep: false, unit: 'layout', cur: null, kept: [], cursor: null, snapPt: null, hover: null };
let drawQueued = false;
// The 3D view (see 3D VIEW below) replaces the 2D drawing while it is on; a
// redraw request then means the selection may have changed.
let mode3d = false, view3d = null;
// Panel mode (see PANEL below): the primary design is drawn once per copy.
// panelInsts holds each copy's transform (design units -> panel, Canvas2D
// order); curInst is the copy being drawn now, null = the design as is.
let panelOn = false, panelP = null, panelInsts = null, curInst = null;
const requestDraw = () => { if (mode3d) { if (view3d) view3d.selectionChanged(); return; } if (!drawQueued) { drawQueued = true; requestAnimationFrame(() => { drawQueued = false; draw(); }); } };

const w2s = (x, y) => {
  const u = (view.flip ? -x : x) * view.s, v = -y * view.s, c = Math.cos(view.rot || 0), si = Math.sin(view.rot || 0);
  return [c * u - si * v + view.ox, si * u + c * v + view.oy];
};
const s2w = (sx, sy) => {
  const dx = sx - view.ox, dy = sy - view.oy, c = Math.cos(view.rot || 0), si = Math.sin(view.rot || 0);
  const u = c * dx + si * dy, v = -si * dx + c * dy;
  return [(u / view.s) * (view.flip ? -1 : 1), -(v / view.s)];
};
// Put a world point at the middle of the screen, with the current zoom, rotation and flip.
function setViewCenter(cx, cy) {
  const u = (view.flip ? -cx : cx) * view.s, v = -cy * view.s, c = Math.cos(view.rot || 0), si = Math.sin(view.rot || 0);
  view.ox = view.W / 2 - (c * u - si * v);
  view.oy = view.H / 2 - (si * u + c * v);
}
const modelScale = model => unitMM(model.units) / unitMM(D.units);
// The viewport uses active-layout units; fixed size thresholds stay in primary-layout units.
const primaryUnitScale = () => modelScale(variants.primary.model);
const shownVariants = () => Object.entries(variants).filter(([id, v]) => v.model && v.visible && (id !== 'comparison' || state.comparisonOpacity > 0));
const variantShown = id => !!variants[id].model && variants[id].visible && (id !== 'comparison' || state.comparisonOpacity > 0);
const activeVisible = () => variantShown(activeVariant);
const otherVariant = () => Object.keys(variants).find(id => id !== activeVariant && variants[id].model);
const variantLabel = id => id === 'primary' ? 'Primary' : 'Comparison';

function resize() {
  const r = cv.getBoundingClientRect();
  view.dpr = window.devicePixelRatio || 1;
  // keep the board point at the centre where it was when the box changes size
  if (view.W && view.H) { view.ox += (r.width - view.W) / 2; view.oy += (r.height - view.H) / 2; }
  view.W = r.width; view.H = r.height;
  cv.width = Math.round(r.width * view.dpr); cv.height = Math.round(r.height * view.dpr);
  requestDraw();
}

function fit(bb) {
  if (typeof stopGlide === 'function') stopGlide();
  bb = bb || (panelOn && panelP ? panelWorldBB() : D && unionBB(shownVariants().map(([, v]) => v.model.bb.map(n => n * modelScale(v.model)))));
  if (!bb) return;
  const bw = Math.max(bb[2] - bb[0], 1e-3), bh = Math.max(bb[3] - bb[1], 1e-3);
  const cx = (bb[0] + bb[2]) / 2, cy = (bb[1] + bb[3]) / 2;
  // the screen extent of the box after rotation, so a turned board still fits
  const c = Math.cos(view.rot || 0), si = Math.sin(view.rot || 0), fx = view.flip ? -1 : 1;
  let ex = 0, ey = 0;
  for (const [dx, dy] of [[-bw / 2, -bh / 2], [bw / 2, -bh / 2], [-bw / 2, bh / 2], [bw / 2, bh / 2]]) {
    const u = fx * dx, v = -dy;
    ex = Math.max(ex, Math.abs(c * u - si * v));
    ey = Math.max(ey, Math.abs(si * u + c * v));
  }
  view.s = Math.min(view.W / (2 * ex), view.H / (2 * ey)) * 0.92;
  setViewCenter(cx, cy);
  $('stZoom').textContent = `zoom ${view.s.toFixed(1)} px/${D.unit}`;
  requestDraw();
}

const PALETTE = ['#e6194b', '#3cb44b', '#ffe119', '#4363d8', '#f58231', '#911eb4', '#46f0f0', '#f032e6', '#bcf60c', '#fabebe', '#008080', '#e6beff', '#9a6324', '#fffac8', '#800000', '#aaffc3', '#808000', '#ffd8b1'];
const COMPARISON_PALETTE = ['#00e5ff', '#ff70d9', '#a3ff6e', '#ffbd69', '#b8a1ff', '#5cf2c8', '#ffa1a1', '#70bcff'];
function defaultLayerStyle(l, model = D) {
  const max = model.maxLayer;
  const t = (l.type || '').toUpperCase(), n = (l.name || '').toLowerCase();
  let color, vis = true;
  if (l.num === 'BOARD') color = '#ffd700';
  else if (l.num === 'DRILL') color = '#111111';
  else if (l.num === 'KEEPOUT') { color = '#ff6060'; vis = false; }
  else if (l.num === 1) color = '#e05050';
  else if (l.num === max) color = '#4a7cff';
  else if (l.copper) color = ['#e0a030', '#40c060', '#c060e0', '#30c0c0'][(l.num - 2) % 4];
  else if (t === 'SILK_SCREEN') color = l.side === 'bottom' ? '#d8b0ff' : '#f0f0f0';
  else if (t === 'ASSEMBLY') { color = l.side === 'bottom' ? '#7f8fbf' : '#b0b0a0'; vis = false; }
  else if (t === 'SOLDER_MASK') { color = l.side === 'bottom' ? '#209080' : '#20b0a0'; vis = false; }
  else if (t === 'PASTE_MASK') { color = '#a0a040'; vis = false; }
  else if (t === 'COMPONENT') { color = l.side === 'bottom' ? '#c0a0e0' : '#a0b0e0'; vis = false; }
  else if (t === 'DOCUMENT') { color = '#909090'; vis = false; }
  else if (t === 'DRILL') { color = '#909090'; vis = false; }
  else { color = PALETTE[Math.abs(+l.num || 0) % PALETTE.length]; vis = !/glue|info|placement|void|testpoint/.test(n); }
  if (model.comparison) {
    if (l.num === 'BOARD') color = '#65ffc2';
    else if (l.num === 'DRILL') color = '#91d8e8';
    else if (l.num === 'KEEPOUT') color = '#ffab40';
    else if (l.num === 1) color = '#00d9ff';
    else if (l.num === max) color = '#ff70d9';
    else color = COMPARISON_PALETTE[Math.abs(+l.num || 0) % COMPARISON_PALETTE.length];
  }
  return { color, vis };
}

// Object types configurable per layer (columns of the Display Colors grid)
const OBJ_TYPES = [
  { k: 'pad', name: 'Pads' }, { k: 'trace', name: 'Traces' }, { k: 'via', name: 'Vias' }, { k: 'copper', name: 'Copper / pours' },
  { k: 'line', name: '2D Lines / outlines' }, { k: 'text', name: 'Text' }, { k: 'refdes', name: 'Ref Des' }, { k: 'attr', name: 'Part type / attributes' }];
for (const t of OBJ_TYPES) state.typeVis[t.k] = true;
function objType(it) {
  switch (it.cls) {
    case 'pad': case 'trace': case 'via': case 'text': return it.cls;
    case 'copper': case 'pour': case 'pourout': case 'void': return 'copper';
    case 'label': return it.ref ? 'refdes' : 'attr';
    default: return 'line';
  }
}
// Color an item is drawn with, or null when hidden (layer off, object type off, or cell set to ×)
function itemColor(it, model = D) {
  const l = model.layers[it.L];
  if (!l || !l.vis) return null;
  if (l.pseudo) return l.color;
  return state.typeVis[it.ot] ? l.oc[it.ot] || null : null;
}
function applyDefaultStyle(l, model = D) {
  Object.assign(l, defaultLayerStyle(l, model));
  l.oc = {};
  for (const t of OBJ_TYPES) l.oc[t.k] = l.color;
  // assembly drawings: show the outlines, hide their text by default
  if (/ASSEMBLY/i.test(l.type || '')) l.oc.text = l.oc.refdes = l.oc.attr = null;
}

function layerSide(l) { return l.side || (l.pseudo ? 'none' : 'none'); }
function layerOrder(model = D) {
  const bot = view.side === 'bottom';
  const near = bot ? 'bottom' : 'top', far = bot ? 'top' : 'bottom', max = model.maxLayer;
  const rank = l => {
    if (l.pseudo) return { BOARD: 90, KEEPOUT: 92, DRILL: 95 }[l.num];
    if (l.copper) return 20 + (bot ? l.num : max - l.num);
    const sd = layerSide(l), t = (l.type || '').toUpperCase();
    const sub = t === 'SOLDER_MASK' || t === 'PASTE_MASK' ? 0 : t === 'ASSEMBLY' ? 1 : 2;
    if (sd === far) return 10 + sub;
    if (sd === near) return 60 + sub;
    return 5;
  };
  const top = model.topLayer;
  // the layer picked in the layer list is drawn above all others
  const r = l => (top != null && l.num === top ? 1000 : rank(l));
  return Object.values(model.layers).filter(l => model.byLayer[l.num]).sort((a, b) => r(a) - r(b) || String(a.num).localeCompare(String(b.num), undefined, { numeric: true }));
}

function itemPath(it) {
  if (it._p) return it._p;
  const p = new Path2D();
  if (it.t === 'circ') p.arc(it.cx, it.cy, it.r, 0, Math.PI * 2);
  else {
    const q = it.pts;
    p.moveTo(q[0], q[1]);
    for (let k = 2; k < q.length; k += 2) p.lineTo(q[k], q[k + 1]);
    if (it.closed) p.closePath();
    if (it.holes) for (const h of it.holes) {
      p.moveTo(h[0], h[1]);
      for (let k = 2; k < h.length; k += 2) p.lineTo(h[k], h[k + 1]);
      p.closePath();
    }
  }
  return (it._p = p);
}

function baseTransform(scale = 1, I = curInst) {
  const d = view.dpr, s = view.s * scale, vx = (view.flip ? -s : s) * d, vy = -s * d;
  const c = Math.cos(view.rot || 0), si = Math.sin(view.rot || 0);
  if (!I) { ctx.setTransform(c * vx, si * vx, -si * vy, c * vy, view.ox * d, view.oy * d); return; }
  const a0 = vx * I[0], b0 = vy * I[1], c0 = vx * I[2], d0 = vy * I[3];
  const tx = vx * I[4] / scale, ty = vy * I[5] / scale;
  ctx.setTransform(c * a0 - si * b0, si * a0 + c * b0, c * c0 - si * d0, si * c0 + c * d0,
    c * tx - si * ty + view.ox * d, si * tx + c * ty + view.oy * d);
}
// The part of a design in view, in its own units (inside the copy being drawn).
function viewBoxLocal(scale) {
  const inv = curInst && Panel.invert(curInst);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [sx, sy] of [[0, 0], [view.W, 0], [0, view.H], [view.W, view.H]]) {
    let [x, y] = s2w(sx, sy);
    if (inv) [x, y] = Panel.apply(inv, x, y);
    x /= scale; y /= scale;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  // a panel copy shows only what lies on the board: objects wholly outside its
  // box (a disclaimer below the board) are left out, as the exports leave them out
  const ob = curInst && panelOnBoardBox(scale);
  if (ob) { x0 = Math.max(x0, ob[0]); y0 = Math.max(y0, ob[1]); x1 = Math.min(x1, ob[2]); y1 = Math.min(y1, ob[3]); }
  return [x0, y0, x1, y1];
}
// The board's box (P.srcBB, the export's on-board test) in the model units of `scale`; null outside panel mode.
// ODB++ to ODB++ (route B) repeats the board step whole, off-board objects included: the preview shows them too.
function panelOnBoardBox(scale = 1) {
  if (!panelOn || !panelP || panelExportState().route === 'B') return null;
  // multi-board members still preview without per-copy cut clipping
  if (panelP.members && panelP.members.length) return null;
  const k = panelUnit(), t = 1e-3;
  return [(panelP.srcBB[0] - t) / k / scale, (panelP.srcBB[1] - t) / k / scale, (panelP.srcBB[2] + t) / k / scale, (panelP.srcBB[3] + t) / k / scale];
}
// Layers cut at each copy's cut line in the panel (Panel.cutLoops).
// Every drawn layer is cut, documentation too (an assembly drawing's connector outline): once panelized,
// nothing of a copy shows past its cut line. Not the outline, drill and rout layers or component layers.
const panelCutLayer = l => !!l && !l.pseudo && !/^(DRILL|ROUT|COMPONENT|KEEPOUT)/.test(l.type || '');
// The preview cuts them as the Gerber writers do; an ODB++ panel repeats the board step as it is.
const panelCutOn = () => !!(panelOn && panelP && panelP.cut && !(panelP.members && panelP.members.length));
// A layer the preview cuts: on a V-score panel (cut line = the board box) only one holding objects that
// cross the box, since a cut layer is drawn isolated (WebGL); with a milled outline every image layer.
const panelCutsLayer = l => panelCutLayer(l) && (panelP.settings.method === 'milling' || panelBoardData().crossLayers.has(String(l.num)));
// Copies drawn together on a cut layer (Panel.cutGroups): none reaches into another's box, so erasing
// outside the group's cut lines leaves each copy only its own image. One group when the layer stays
// inside the board's box. Kept per layout and layer extent.
function panelCutGroups(l) {
  const e = panelBoardData().cutExt[String(l.num)], b = panelP.srcBB, t = 1e-3;
  if (!e || (e[0] >= b[0] - t && e[1] >= b[1] - t && e[2] <= b[2] + t && e[3] <= b[3] + t)) return [panelP.boards.map((_, i) => i)];
  const key = e.join(), C = panelP._cutGroups || (panelP._cutGroups = new Map());
  if (!C.has(key)) C.set(key, Panel.cutGroups(panelP, e));
  return C.get(key);
}
// The area outside the cut lines of the copies in group g (all copies when g is not given):
// Panel.outsideCut trapezoids in panel mm, kept per layout.
function panelCutTraps(g) {
  const k = g ? g.join() : '', C = panelP._cutTraps || (panelP._cutTraps = new Map());
  if (!C.has(k)) C.set(k, Panel.outsideCut(g ? Object.assign({}, panelP, { boards: g.map(i => panelP.boards[i]) }) : panelP));
  return C.get(k);
}
// Erase the area outside the cut lines of group g's copies from a layer's scratch canvas
// (Canvas2D). A clip would do the same, but a clip path that is not a rectangle makes every draw
// slow (seconds per frame).
function panelCutErase(g, grp) {
  const C = panelP._cutPath || (panelP._cutPath = new Map()), key = grp ? grp.join() : '';
  if (!C.has(key)) {
    const k = 1 / panelUnit(), p = new Path2D();
    for (const q of panelCutTraps(grp)) { p.moveTo(q[0] * k, q[1] * k); for (let i = 2; i < 8; i += 2) p.lineTo(q[i] * k, q[i + 1] * k); p.closePath(); }
    C.set(key, p);
  }
  const p = C.get(key);
  const d = view.dpr, s = view.s, vx = (view.flip ? -s : s) * d, vy = -s * d;
  const c = Math.cos(view.rot || 0), si = Math.sin(view.rot || 0);
  g.save(); g.setTransform(c * vx, si * vx, -si * vy, c * vy, view.ox * d, view.oy * d);
  g.globalCompositeOperation = 'destination-out'; g.fillStyle = '#000'; g.fill(p); g.restore();
}
// Copies a design is drawn as: every panel copy of that design in panel mode
// (one transform list per member design).
const instsOf = model => {
  if (panelOn && panelInsts) {
    if (panelInstsByModel && panelInstsByModel.has(model)) return panelInstsByModel.get(model);
    return [];
  }
  return [null];
};
// Designs drawn: panel mode shows every design that has at least one placed member.
const sceneVariants = () => {
  if (!panelOn) return shownVariants();
  if (!panelInsts || !panelInstsByModel) return [];
  const out = [];
  for (const [M, insts] of panelInstsByModel) {
    if (!insts.length) continue;
    out.push([M === variants.primary.model ? 'primary' : 'panel', { model: M, visible: true }]);
  }
  return out;
};

function strokeItem(it, minW) {
  ctx.lineWidth = Math.max(it.w || 0, minW);
  ctx.stroke(itemPath(it));
}
const hatchCache = {};
function hatchPattern(color, scale) {
  let pat = hatchCache[color];
  if (!pat) {
    const c = document.createElement('canvas'); c.width = c.height = 10;
    const g = c.getContext('2d');
    g.strokeStyle = color; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(0, 10); g.lineTo(10, 0); g.moveTo(-5, 5); g.lineTo(5, -5); g.moveTo(5, 15); g.lineTo(15, 5); g.stroke();
    pat = hatchCache[color] = ctx.createPattern(c, 'repeat');
  }
  // keep the hatch spacing constant on screen regardless of zoom
  const k = 1 / (view.s * view.dpr * scale);
  pat.setTransform(new DOMMatrix([view.flip ? -k : k, 0, 0, -k, 0, 0]));
  return pat;
}
function drawItem(it, color, minW, scale = 1) {
  if (it.t === 'text') return drawText(it, color, scale);
  if (outlineBatch && plainStroke(it)) { outlineBatch.push([it, color, ctx.getTransform(), minW]); return; }
  const p = itemPath(it);
  // outline modes (F): fills by their boundary; strokes as centre lines, except in
  // outline mode inside outlinePass (the edge of the strokes' union)
  if (state.fillMode && it.cls !== 'keepout' && it.cls !== 'pourout') { ctx.strokeStyle = color; ctx.lineWidth = minW; ctx.stroke(p); return; }
  if (it.cls === 'keepout') {
    const ga = ctx.globalAlpha;
    ctx.fillStyle = hatchPattern(color, scale); ctx.globalAlpha = ga * 0.8; ctx.fill(p, 'evenodd');
    ctx.globalAlpha = ga; ctx.strokeStyle = color; strokeItem(it, minW * 1.5);
    return;
  }
  if (it.cls === 'pourout') {
    // boundary only: the poured copper itself comes from the HATOUT items PADS exported
    ctx.save(); ctx.setLineDash([6 / (view.s * scale), 4 / (view.s * scale)]); ctx.strokeStyle = color; strokeItem(it, minW); ctx.restore();
    return;
  }
  if (it.fill) { ctx.fillStyle = color; ctx.fill(p, 'evenodd'); if (it.w * scale > 0.02 * primaryUnitScale()) { ctx.strokeStyle = color; strokeItem(it, 0); } }
  else { ctx.strokeStyle = color; strokeItem(it, minW); }
}

const HJ = { LEFT: 'left', CENTER: 'center', RIGHT: 'right' }, VJ = { UP: 1, CENTER: 0.5, DOWN: 0 };
const HJF = { left: 'right', right: 'left', center: 'center' };
const CAP = 7.16, CAP_RATIO = 0.7; // Arial 10px cap height; PADS stroke-font caps are ~0.7 x text height
function drawText(it, color, scale) {
  if (it.h * view.s * scale < 3) return;
  ctx.save();
  ctx.transform(it.m[0], it.m[1], it.m[2], it.m[3], it.m[4], it.m[5]);
  const k = it.h * CAP_RATIO / CAP;
  ctx.scale(k, -k);
  let ha = HJ[it.hj] || 'left', vf = VJ[it.vj] ?? 0; // vf: fraction of cap height the anchor sits above the baseline
  let T = ctx.getTransform();
  if (T.a * T.d - T.b * T.c < 0) { ctx.scale(-1, 1); ha = HJF[ha]; T = ctx.getTransform(); } // un-mirror text so it stays readable
  if (T.a < -1e-6 || (Math.abs(T.a) <= 1e-6 && T.b > 0)) { ctx.rotate(Math.PI); ha = HJF[ha]; vf = 1 - vf; } // keep text right-reading on screen
  ctx.textAlign = ha; ctx.textBaseline = 'alphabetic'; ctx.fillStyle = color;
  ctx.font = '10px Arial, sans-serif';
  ctx.fillText(it.str, 0, vf * CAP);
  ctx.restore();
}

const ODB_REPLACES = new Set(['pad', 'trace', 'via', 'copper']);
const pcv = document.createElement('canvas'), pctx = pcv.getContext('2d');
function odbPath(op) {
  if (op._p) return op._p;
  const p = new Path2D();
  for (const r of op.rings || [op.pts]) {
    p.moveTo(r[0], r[1]);
    for (let k = 2; k < r.length; k += 2) p.lineTo(r[k], r[k + 1]);
    if (op.rings) p.closePath();
  }
  return (op._p = p);
}
// Positive features add copper and negative ones erase it, in file order, on a scratch canvas that is then tinted
// insts: the copies to draw (see instsOf); the layer is composited once for all of them
function drawOdbLayer(ol, color, scale, insts, minW) {
  const dst = ctx;
  if (pcv.width !== cv.width || pcv.height !== cv.height) { pcv.width = cv.width; pcv.height = cv.height; }
  ctx = pctx;
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'source-over'; ctx.clearRect(0, 0, pcv.width, pcv.height);
  for (const I of insts) {
    curInst = I;
    const [vx0, vy0, vx1, vy1] = viewBoxLocal(scale);
    baseTransform(scale);
    ctx.fillStyle = ctx.strokeStyle = '#fff'; ctx.lineJoin = 'round';
    const shown = ol.ops.filter(op => { const b = op.bb; return !(b[2] < vx0 || b[0] > vx1 || b[3] < vy0 || b[1] > vy1); });
    if (state.fillMode === 1) {
      // outline: strokes as the edge of their union (painted widened, erased shrunk), then fill boundaries
      const lines = shown.filter(op => !op.rings), W = op => Math.max(op.w || 0, minW);
      for (const op of lines) { ctx.lineCap = op.cap; ctx.lineWidth = W(op) + minW; ctx.stroke(odbPath(op)); }
      ctx.globalCompositeOperation = 'destination-out';
      for (const op of lines) if (W(op) > minW) { ctx.lineCap = op.cap; ctx.lineWidth = W(op) - minW; ctx.stroke(odbPath(op)); }
      ctx.globalCompositeOperation = 'source-over'; ctx.lineWidth = minW;
      for (const op of shown) if (op.rings) ctx.stroke(odbPath(op));
      continue;
    }
    for (const op of shown) {
      ctx.globalCompositeOperation = op.neg && !state.fillMode ? 'destination-out' : 'source-over';
      if (state.fillMode) { ctx.lineWidth = minW; ctx.stroke(odbPath(op)); }
      else if (op.rings) ctx.fill(odbPath(op), 'evenodd');
      else { ctx.lineCap = op.cap; ctx.lineWidth = Math.max(op.w, minW); ctx.stroke(odbPath(op)); }
    }
  }
  curInst = null;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-in'; ctx.fillStyle = color; ctx.fillRect(0, 0, pcv.width, pcv.height);
  ctx.globalCompositeOperation = 'source-over';
  ctx = dst;
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(pcv, 0, 0); ctx.restore();
}
// insts: the copies to draw (see instsOf). Each layer is drawn for every copy
// before it is composited, so the full-canvas layer buffers are used once per
// layer, not once per copy.
function drawModel(model, opacity, insts = [null]) {
  if (typeof odbMaterializeVisible === 'function') odbMaterializeVisible(model);
  const scale = modelScale(model);
  const targetCtx = opacity < 1 ? octx : mainCtx;
  ctx = targetCtx;
  if (ctx === octx) {
    if (ocv.width !== cv.width || ocv.height !== cv.height) { ocv.width = cv.width; ocv.height = cv.height; }
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, ocv.width, ocv.height);
  }
  const minW = 1 / (view.s * scale);
  // each copy: its transform on ctx and the part of the design in view
  const boxes = insts.map(I => { curInst = I; return viewBoxLocal(scale); });
  curInst = null;
  // the copies' image layers lose what lies past their cut line (panelCutOn): drawn on a layer buffer, then erased
  const cutOn = !!insts[0] && panelCutOn();
  const far = view.side === 'bottom' ? 'top' : 'bottom';
  const hi = model === D && state.hiNets.size > 0;
  if (lcv.width !== cv.width || lcv.height !== cv.height) { lcv.width = cv.width; lcv.height = cv.height; }
  // one layer for the copies ins (their view boxes bx); a cut layer erases outside the cut lines
  // of group grp's copies (all copies without one)
  const drawLayer = (l, cut, ins, bx, grp) => {
    const forCopies = f => { for (let k = 0; k < ins.length; k++) { curInst = ins[k]; baseTransform(scale); ctx.lineCap = 'round'; ctx.lineJoin = 'round'; f(bx[k], ins[k]); } curInst = null; };
      const baseA = state.dimFar && l.side === far ? 0.45 : 1;
      const dimA = hi && l.num !== 'DRILL' ? baseA * 0.22 : baseA;
      const list = model.byLayer[l.num];
      const bright = [];
      let used = false;
      // Gerber clear polarity (LPC) is compositing, not painting: isolate the
      // layer, erase with destination-out, then composite the result.
      if (list.some(it => it.neg)) for (const lit of hi && l.num !== 'DRILL' ? [false, true] : [false]) {
        // second pass: the lit net's copper with the clears after it, drawn bright over the dimmed layer
        if (lit && !list.some(it => !it.neg && isLit(it))) break;
        if (gcv.width !== cv.width || gcv.height !== cv.height) { gcv.width = cv.width; gcv.height = cv.height; }
        ctx = gctx;
        ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'source-over'; ctx.clearRect(0, 0, gcv.width, gcv.height);
        outlinePass(minW, () => forCopies(([vx0, vy0, vx1, vy1]) => {
          for (const it of list) {
            const b = it.bb;
            if (b[2] < vx0 || b[0] > vx1 || b[3] < vy0 || b[1] > vy1) continue;
            if (it.t === 'text') continue;
            if (lit && !it.neg && !isLit(it)) continue;
            const c0 = it.neg ? (l.oc.copper || l.color) : itemColor(it, model);
            if (!c0) continue;
            ctx.globalCompositeOperation = it.neg && !state.fillMode ? 'destination-out' : 'source-over';
            drawItem(it, lit && !it.neg ? lighten(c0) : c0, minW, scale);
          }
          if (lit) { // the unlit islands of lit split pours, erased as one path (no seams between rectangles)
            const p = new Path2D();
            for (const q of unlitIslands(list)) p.rect(q.bb[0], q.bb[1], q.bb[2] - q.bb[0], q.bb[3] - q.bb[1]);
            ctx.globalCompositeOperation = 'destination-out'; ctx.fillStyle = '#000'; ctx.fill(p);
          }
          ctx.globalCompositeOperation = 'source-over';
        }));
        if (cut) panelCutErase(gctx, grp);
        ctx = targetCtx;
        // octx is composited later with the comparison opacity; main needs the
        // dim-far alpha here.
        ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = targetCtx === octx || lit ? 1 : dimA; ctx.drawImage(gcv, 0, 0); ctx.restore();
        ctx.globalAlpha = 1;
      }
      if (list.some(it => it.neg)) return;
      if (dimA < 1 || cut) {
        ctx = lctx;
        ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, lcv.width, lcv.height);
        ctx.globalAlpha = 1;
      }
      // ODB++ copper is the copper exactly as exported for fabrication; in 'odb' mode it replaces the ASCII copper objects
      const odbMode = model.odbDesign ? 'odb' : state.odbMode;
      const odbL = odbMode !== 'asc' && model.odb && model.odb.layers[l.num];
      const replace = odbL && odbMode === 'odb';
      if (odbL && state.typeVis.copper && l.oc.copper) { drawOdbLayer(odbL, l.oc.copper, scale, ins, minW); used = true; }
      outlinePass(minW, () => forCopies(([vx0, vy0, vx1, vy1], I) => {
        for (const it of list) {
          const b = it.bb;
          if (b[2] < vx0 || b[0] > vx1 || b[3] < vy0 || b[1] > vy1) continue;
          const c0 = itemColor(it, model);
          if (!c0) continue;
          if (hi && l.num !== 'DRILL' && it.net && state.hiNets.has(it.net)) { bright.push([it, lighten(c0), I]); continue; }
          if (replace && ODB_REPLACES.has(it.ot)) continue;
          drawItem(it, c0, minW, scale); used = true;
        }
      }));
      if (ctx === lctx) {
        if (cut && used) panelCutErase(lctx, grp);
        ctx = targetCtx;
        if (used) { ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = dimA; ctx.drawImage(lcv, 0, 0); ctx.restore(); }
      }
      ctx.globalAlpha = 1;
      // the outline pass composites its scratch canvas, so the bright items need no layer buffer of their own
      if (cut && bright.length) { ctx = lctx; ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, lcv.width, lcv.height); }
      outlinePass(minW, () => { for (const [it, col, I] of bright) { curInst = I; baseTransform(scale); ctx.lineCap = 'round'; ctx.lineJoin = 'round'; drawItem(it, col, minW, scale); } });
      if (ctx === lctx) { panelCutErase(lctx, grp); ctx = targetCtx; ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(lcv, 0, 0); ctx.restore(); }
    curInst = null;
  };
  for (const l of layerOrder(model)) {
    if (!l.vis) continue;
    const cut = cutOn && panelCutsLayer(l);
    if (!cut) { drawLayer(l, false, insts, boxes, null); continue; }
    // copies whose image reaches into another copy are drawn in separate passes
    const groups = panelCutGroups(l);
    if (groups.length === 1) { drawLayer(l, true, insts, boxes, null); continue; }
    for (const g of groups) drawLayer(l, true, g.map(i => insts[i]), g.map(i => boxes[i]), g);
  }
  ctx.globalAlpha = 1;
  ctx = mainCtx;
  if (targetCtx === octx) {
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = opacity; ctx.drawImage(ocv, 0, 0); ctx.restore();
  }
}
