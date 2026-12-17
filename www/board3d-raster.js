// Rasterising the design onto canvases for the 3D view's textures (board3d.js).
// An ES module imported by board3d.js; bump its ?v= tag there when this file changes.
const D3 = window.Board3DData;

// ---------------------------------------------------------------- source
export const source = () => window.CAMView3D || null;

// ---------------------------------------------------------------- rasterising
// Draw objects as white on a transparent canvas, in model units through the
// canvas transform; clear-polarity objects erase.
// A close-up is painted about its own corner (RO: origin, model units) so a
// path's single-precision points stay exact at any magnification, and only
// what reaches its area (RO.bb) is drawn.
export const RO = { x: 0, y: 0, bb: null, cache: null, direct: false };
const pathCache = new WeakMap(), bbCache = new WeakMap();
export function pathOf(it) {
  const cache = RO.cache || pathCache;
  let p = cache.get(it);
  if (p) return p;
  const ox = RO.x, oy = RO.y;
  p = new Path2D();
  if (it.t === 'circ') p.arc(it.cx - ox, it.cy - oy, it.r, 0, Math.PI * 2);
  else {
    const q = it.pts;
    p.moveTo(q[0] - ox, q[1] - oy);
    for (let k = 2; k < q.length; k += 2) p.lineTo(q[k] - ox, q[k + 1] - oy);
    if (it.closed) p.closePath();
    if (it.holes) for (const h of it.holes) {
      p.moveTo(h[0] - ox, h[1] - oy);
      for (let k = 2; k < h.length; k += 2) p.lineTo(h[k] - ox, h[k + 1] - oy);
      p.closePath();
    }
  }
  cache.set(it, p);
  return p;
}
// an object's extent (model units, stroke included), for leaving out what a close-up does not reach
function bbOf(it, rings) {
  let b = bbCache.get(it);
  if (b) return b;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = q => { for (let k = 0; k + 1 < q.length; k += 2) { const x = q[k], y = q[k + 1]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } };
  if (it.t === 'circ') { x0 = it.cx - it.r; x1 = it.cx + it.r; y0 = it.cy - it.r; y1 = it.cy + it.r; }
  else if (it.t === 'text' && it.m) { const m = it.m, sc = Math.max(1, Math.hypot(m[0], m[1]), Math.hypot(m[2], m[3])), h = sc * (it.h || 0) * (2 + String(it.str || '').length); x0 = it.m[4] - h; x1 = it.m[4] + h; y0 = it.m[5] - h; y1 = it.m[5] + h; }
  else for (const q of rings || [it.pts]) if (q) add(q);
  const w = (it.w || 0) / 2;
  b = [x0 - w, y0 - w, x1 + w, y1 + w];
  bbCache.set(it, b);
  return b;
}
const outsideRO = (it, rings) => { if (!RO.bb) return false; const b = bbOf(it, rings); return b[2] < RO.bb[0] || b[0] > RO.bb[2] || b[3] < RO.bb[1] || b[1] > RO.bb[3]; };
// ---- a panel: the board drawn once per copy, through the copy's transform ----
// The snapshot of a panel holds `model` (the panel's own objects and every
// copy's drill holes), `source` (the board) and `copies` (affine transforms,
// board -> panel, model units). Objects wholly outside the board's box
// (`srcBB`) are left out of each copy unless `keepOff` (ODB++ to ODB++ repeats
// the board step whole).
let COPY = null; // the board box while a copy is drawn: objects wholly outside it are skipped
export const offCopy = (it, rings) => { if (!COPY) return false; const b = bbOf(it, rings); return b[2] < COPY[0] || b[0] > COPY[2] || b[3] < COPY[1] || b[1] > COPY[3]; };
// A copy's image is cut at its cut line (Panel.cutLoops, in the board's own
// frame): a silkscreen or copper object that reaches past the board edge is not
// painted onto the neighbouring copy (V-cut) or the rail. Even-odd: cut-outs.
// `paint` (panel-flat.js paintCut) replaces it when the cut line is the board's
// box but its edge is not — on a V-cut panel with a notched outline the paint
// then stops at the outline, so no copper or silkscreen is left standing on the
// strip the router takes away.
const clipCopy = (c, snap) => {
  const rings = snap.paint && snap.paint.length ? snap.paint : snap.clip;
  if (!rings || !rings.length) return;
  const p = new Path2D();
  for (const r of rings) {
    p.moveTo(r[0] - RO.x, r[1] - RO.y);
    for (let k = 2; k + 1 < r.length; k += 2) p.lineTo(r[k] - RO.x, r[k + 1] - RO.y);
    p.closePath();
  }
  c.clip(p, 'evenodd');
};
export const mInv = m => { const d = m[0] * m[3] - m[1] * m[2], a = m[3] / d, b = -m[1] / d, c = -m[2] / d, e = m[0] / d; return [a, b, c, e, -(a * m[4] + c * m[5]), -(b * m[4] + e * m[5])]; };
export const mApply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
export const mBB = (m, b) => { const p = [mApply(m, b[0], b[1]), mApply(m, b[2], b[1]), mApply(m, b[0], b[3]), mApply(m, b[2], b[3])]; return [Math.min(...p.map(q => q[0])), Math.min(...p.map(q => q[1])), Math.max(...p.map(q => q[0])), Math.max(...p.map(q => q[1]))]; };
// a close-up level's path cache, one per copy (each copy has its own origin there)
const copyStores = new WeakMap();
const copyCache = (cache, i) => { let st = copyStores.get(cache); if (!st) copyStores.set(cache, st = new Map()); let c = st.get(i); if (!c) st.set(i, c = new WeakMap()); return c; };
// fn(model) draws one model's objects on c (in its current transform); for a
// panel: the panel's own objects, then the board once per copy (or copy `only`).
// True when any call drew (fn returning false means it drew nothing).
export function eachModel(c, snap, fn, only = null) {
  const src = snap.source;
  if (!src) return fn(snap.model) !== false;
  let any = false;
  if (only == null && fn(snap.model) !== false) any = true;
  const saved = { x: RO.x, y: RO.y, bb: RO.bb, cache: RO.cache }, detail = !!saved.cache;
  const ext = src.allBB || src.bb;
  snap.copies.forEach((m, i) => {
    if (only != null && i !== only) return;
    const inv = mInv(m), bb = saved.bb && mBB(inv, saved.bb);
    if (bb && (bb[2] < ext[0] || bb[0] > ext[2] || bb[3] < ext[1] || bb[1] > ext[3])) return; // the close-up does not reach this copy
    c.save();
    if (detail) {
      // paths relative to the close-up's origin as this copy sees it: exact at any magnification
      const [ox, oy] = mApply(inv, saved.x, saved.y);
      c.transform(m[0], m[1], m[2], m[3], 0, 0);
      Object.assign(RO, { x: ox, y: oy, bb, cache: copyCache(saved.cache, i) });
    } else { c.transform(m[0], m[1], m[2], m[3], m[4], m[5]); RO.bb = bb; }
    clipCopy(c, snap);
    COPY = snap.keepOff ? null : snap.srcBB;
    try { if (fn(src) !== false) any = true; }
    finally { c.restore(); COPY = null; Object.assign(RO, saved); }
  });
  return any;
}
const HJ = { LEFT: 'left', CENTER: 'center', RIGHT: 'right' }, VJ = { UP: 1, CENTER: 0.5, DOWN: 0 };
const CAP = 7.16, CAP_RATIO = 0.7; // as in app-render.js drawText: Arial 10px cap height, PADS caps ~0.7 x height
// readFrom: for drawings, the side the text must read from (texts are
// mirrored about their anchor when placed the other way round); mirrored: the
// whole drawing is drawn mirrored
function drawText(c, it, readFrom, mirrored) {
  if (!it.str || !it.m) return;
  c.save();
  c.transform(it.m[0], it.m[1], it.m[2], it.m[3], it.m[4] - RO.x, it.m[5] - RO.y);
  const k = it.h * CAP_RATIO / CAP;
  c.scale(k, -k); // the text as placed on the board, mirrored on the bottom: this is the copper/ink, not a screen label
  const m = it.m, flip = !!readFrom && ((m[0] * m[3] - m[1] * m[2] > 0) !== !!mirrored) !== (readFrom === 'top');
  if (flip) c.scale(-1, 1);
  c.textAlign = flip ? ({ LEFT: 'right', RIGHT: 'left' }[it.hj] || HJ[it.hj] || 'right') : HJ[it.hj] || 'left'; c.textBaseline = 'alphabetic';
  c.font = '10px Arial, sans-serif';
  c.fillText(it.str, 0, (VJ[it.vj] ?? 0) * CAP);
  c.restore();
}
export function drawItem(c, it, minW, readFrom, mirrored) {
  if (it.t === 'text') return drawText(c, it, readFrom, mirrored);
  if (it.t !== 'circ' && !(it.pts && it.pts.length >= 2)) return;
  const p = pathOf(it);
  if (it.fill) { c.fill(p, 'evenodd'); if (it.w > 0) { c.lineWidth = it.w; c.stroke(p); } }
  else { c.lineWidth = Math.max(it.w || 0, minW); c.stroke(p); }
}
function drawItems(c, list, minW, pred, color) {
  const ink = color || '#fff';
  c.fillStyle = c.strokeStyle = ink; c.lineCap = 'round'; c.lineJoin = 'round';
  let black = false;
  for (const it of list) {
    if (pred && !pred(it)) continue;
    if ((RO.bb && outsideRO(it)) || offCopy(it)) continue;
    // On the face's own ground (RO.direct) there is no scratch layer to erase
    // from: a clear-polarity object is painted black, which leaves the same
    // colour behind as erasing to transparent and adding the layer.
    const erase = it.neg && !RO.direct;
    if (it.neg && RO.direct) { if (!black) { c.fillStyle = c.strokeStyle = '#000'; black = true; } }
    else if (black) { c.fillStyle = c.strokeStyle = ink; black = false; }
    c.globalCompositeOperation = erase ? 'destination-out' : 'source-over';
    drawItem(c, it, minW);
  }
  c.globalCompositeOperation = 'source-over';
}
function drawOdb(c, ol, minW, color) {
  c.fillStyle = c.strokeStyle = color || '#fff'; c.lineJoin = 'round';
  const cache = RO.cache || pathCache, ox = RO.x, oy = RO.y;
  let black = false;
  for (const op of ol.ops) {
    if ((RO.bb && outsideRO(op, op.rings || [op.pts])) || offCopy(op, op.rings || [op.pts])) continue;
    if (op.neg && RO.direct) { if (!black) { c.fillStyle = c.strokeStyle = '#000'; black = true; } }
    else if (black) { c.fillStyle = c.strokeStyle = color || '#fff'; black = false; }
    c.globalCompositeOperation = op.neg && !RO.direct ? 'destination-out' : 'source-over';
    let p = cache.get(op);
    if (!p) {
      p = new Path2D();
      for (const r of op.rings || [op.pts]) {
        p.moveTo(r[0] - ox, r[1] - oy);
        for (let k = 2; k < r.length; k += 2) p.lineTo(r[k] - ox, r[k + 1] - oy);
        if (op.rings) p.closePath();
      }
      cache.set(op, p);
    }
    if (op.rings) c.fill(p, 'evenodd');
    else { c.lineCap = op.cap || 'round'; c.lineWidth = Math.max(op.w, minW); c.stroke(p); }
  }
  c.globalCompositeOperation = 'source-over';
}
const ODB_REPLACES = new Set(['pad', 'trace', 'via', 'copper']);
// One copper layer: the ODB++ export where there is one (as the 2D view's copper source), else the objects.
export function drawCopper(c, snap, L, minW, model = snap.model, color = '#fff') {
  const odbMode = model.odbDesign ? 'odb' : snap.odbMode;
  const ol = odbMode !== 'asc' && model.odb && model.odb.layers[L];
  const replace = ol && odbMode === 'odb';
  if (ol) drawOdb(c, ol, minW, color);
  drawItems(c, (model.byLayer || {})[L] || [], minW, it => D3.isCopperMetal(it) && !(replace && ODB_REPLACES.has(it.ot)), color);
}

// Paint layers into the channels of one texture: each paint() draws in its
// channel colour (handed to it) and that scratch layer is added to the face.
// Tinting white afterwards would read and rewrite every texel of the face
// again; painting in colour costs nothing extra. Software canvases: at
// texture size a GPU-backed canvas spends ~0.5 s per layer flushing.
export function rasterChannels(tex, paints) {
  const { W, H, s, bb } = tex;
  const out = document.createElement('canvas'); out.width = W; out.height = H;
  const oc = out.getContext('2d', { willReadFrequently: true });
  oc.fillStyle = '#000'; oc.fillRect(0, 0, W, H);
  const scratch = tex.scratch || (tex.scratch = document.createElement('canvas'));
  if (scratch.width !== W || scratch.height !== H) { scratch.width = W; scratch.height = H; }
  const sc = scratch.getContext('2d', { willReadFrequently: true });
  const minW = 1 / s;
  // While the face still holds nothing but its black ground (direct), the next
  // channel paints straight onto it: same pixels as painting into the scratch
  // layer and adding it, without the full-texture copy. Once a channel has
  // drawn, the later ones have to add their channel colour through the scratch.
  let direct = true;
  const used = paints.map(([color, paint]) => {
    if (!paint) return false;
    if (direct) {
      oc.setTransform(1, 0, 0, 1, 0, 0); oc.globalCompositeOperation = 'source-over';
      oc.setTransform(s, 0, 0, -s, -(bb[0] - RO.x) * s, (bb[3] - RO.y) * s);
      let drew;
      RO.direct = true;
      try { drew = paint(oc, minW, color) !== false; } finally { RO.direct = false; }
      oc.setTransform(1, 0, 0, 1, 0, 0);
      if (drew) direct = false;
      return drew;
    }
    sc.setTransform(1, 0, 0, 1, 0, 0); sc.globalCompositeOperation = 'source-over'; sc.clearRect(0, 0, W, H);
    sc.setTransform(s, 0, 0, -s, -(bb[0] - RO.x) * s, (bb[3] - RO.y) * s);
    if (paint(sc, minW, color) === false) return false;
    sc.setTransform(1, 0, 0, 1, 0, 0);
    oc.globalCompositeOperation = 'lighter'; oc.drawImage(scratch, 0, 0); oc.globalCompositeOperation = 'source-over';
    return true;
  });
  return { canvas: out, used };
}
// One face texture: copper in red, mask openings in green, silkscreen in blue.
export function rasterSide(snap, sideInfo, tex) {
  const r = rasterChannels(tex, [
    ['#f00', sideInfo.copper != null && ((c, minW, color) => eachModel(c, snap, M => drawCopper(c, snap, sideInfo.copper, minW, M, color)))],
    // soldermask openings: the mask layers, or the pads when the design has none
    ['#0f0', (c, minW, color) => {
      if (!sideInfo.mask.length && sideInfo.copper == null) return false;
      eachModel(c, snap, M => {
        const byLayer = M.byLayer || {};
        if (sideInfo.mask.length) for (const n of sideInfo.mask) drawItems(c, byLayer[n] || [], minW, null, color);
        else drawItems(c, byLayer[sideInfo.copper] || [], minW, D3.isPad, color);
      });
      return true;
    }],
    ['#00f', sideInfo.silkFrom === 'parts' ? ((c, minW, color) => eachModel(c, snap, M => drawItems(c, D3.silkPartItems(M, sideInfo.side), minW, null, color)))
      : sideInfo.silk.length && ((c, minW, color) => eachModel(c, snap, M => { for (const n of sideInfo.silk) drawItems(c, (M.byLayer || {})[n] || [], minW, null, color); }))],
  ]);
  return { canvas: r.canvas, stats: { copper: r.used[0], mask: r.used[1], silk: r.used[2] } };
}

// ---------------------------------------------------------------- vectors (STEP export)
// The same objects the paint functions above draw, as primitives in design mm
// for board3d-step-layers.js (see there for the forms), in drawing order.
// perModel(M, add) hands each model's objects to add.item(it) / add.op(op):
// the panel's own model, then the board once per copy through its transform.
// Texts drawn with a font have no outline here and are counted in `skipped`.
export function vectorLayer(snap, k, perModel) {
  const prims = [];
  let skipped = 0;
  const walk = (M, m, clip) => {
    const det = m ? m[0] * m[3] - m[1] * m[2] : 1, sc = Math.sqrt(Math.abs(det)) * k;
    const P = m ? q => { const o = new Array(q.length); for (let i = 0; i + 1 < q.length; i += 2) { const x = q[i], y = q[i + 1]; o[i] = (m[0] * x + m[2] * y + m[4]) * k; o[i + 1] = (m[1] * x + m[3] * y + m[5]) * k; } return o; }
      : q => q.map(v => v * k);
    const off = (it, rings) => { if (!clip) return false; const b = bbOf(it, rings); return b[2] < clip[0] || b[0] > clip[2] || b[3] < clip[1] || b[1] > clip[3]; };
    perModel(M, {
      item(it) {
        if (off(it)) return;
        const neg = !!it.neg, w = (it.w || 0) * sc;
        if (it.t === 'text') { skipped++; return; }
        if (it.t === 'circ') {
          const c = P([it.cx, it.cy]), r = it.r * sc;
          if (it.fill) prims.push({ c: [c[0], c[1], r + (w > 0 ? w / 2 : 0)], neg });
          else if (w > 0) prims.push({ cs: [c[0], c[1], r], w, neg });
          return;
        }
        if (!it.pts || it.pts.length < 2) return;
        if (it.fill) prims.push({ f: [P(it.pts), ...(it.holes || []).map(P)], w, neg });
        else if (w > 0) prims.push({ s: P(it.pts), w, closed: !!it.closed, cap: 'round', neg });
        else skipped++;
      },
      op(op) {
        const rings = op.rings || [op.pts];
        if (off(op, rings)) return;
        if (op.rings) prims.push({ f: op.rings.map(P), w: 0, neg: !!op.neg });
        else if (op.pts && op.w > 0) prims.push({ s: P(op.pts), w: op.w * sc, closed: false, cap: op.cap || 'round', neg: !!op.neg });
      },
    });
  };
  if (!snap.source) walk(snap.model, null, null);
  else {
    walk(snap.model, null, null);
    for (const m of snap.copies) walk(snap.source, m, snap.keepOff ? null : snap.srcBB);
  }
  return { prims, skipped };
}
// One copper layer's objects, as drawCopper picks them. feature (optional):
// { pad, via, trace, pour } flags; a false flag leaves that kind out.
// nets (optional): a Set of net names; only objects of those nets stay (an
// object of a split pour stays when any of its islands' nets is in the set).
// With a net filter the ODB++ copper is taken from the model's items, which
// carry the nets, instead of the raw .odb feature list.
export function copperObjects(snap, L, feature = null, nets = null) {
  const on = k => !feature || feature[k] !== false;
  const inNets = it => !nets || (it.net != null && nets.has(it.net)) || !!(it.islands && it.islands.some(s => s.net != null && nets.has(s.net)));
  return (M, add) => {
    const odbMode = M.odbDesign ? 'odb' : snap.odbMode;
    const ol = !nets && odbMode !== 'asc' && M.odb && M.odb.layers[L];
    const replace = ol && odbMode === 'odb';
    if (ol) for (const op of ol.ops) if (on(D3.copperOpKind(op)) && inNets(op)) add.op(op);
    for (const it of (M.byLayer || {})[L] || []) if (D3.isCopperMetal(it) && !(replace && ODB_REPLACES.has(it.ot)) && on(D3.copperKind(it)) && inNets(it)) add.item(it);
  };
}
// The soldermask openings of a side, as rasterSide's green channel.
export function maskObjects(sideInfo) {
  return (M, add) => {
    const byLayer = M.byLayer || {};
    if (sideInfo.mask.length) { for (const n of sideInfo.mask) for (const it of byLayer[n] || []) add.item(it); }
    else if (sideInfo.copper != null) for (const it of byLayer[sideInfo.copper] || []) if (D3.isPad(it)) add.item(it);
  };
}
// The silkscreen of a side, as rasterSide's blue channel.
export function silkObjects(sideInfo) {
  return (M, add) => {
    if (sideInfo.silkFrom === 'parts') { for (const it of D3.silkPartItems(M, sideInfo.side)) add.item(it); }
    else for (const n of sideInfo.silk) for (const it of (M.byLayer || {})[n] || []) add.item(it);
  };
}
