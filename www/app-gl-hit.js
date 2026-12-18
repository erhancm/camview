'use strict';
/* CAMView — 2D view hit testing: item shapes, spatial index and model picking.
 * Extracted from app-gl.js (item 166). A classic script that shares globals with
 * app-gl.js (state, view, itemColor, layerOrder, odbCuHitItems ...); it must
 * load right after app-gl.js in index.html.
 */

// ---------- hit testing ----------
function distSeg(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1, L2 = dx * dx + dy * dy;
  let t = L2 ? ((px - x1) * dx + (py - y1) * dy) / L2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(px - x1 - t * dx, py - y1 - t * dy);
}
function inPoly(p, x, y) {
  let ins = false;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    const xi = p[i], yi = p[i + 1], xj = p[j], yj = p[j + 1];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) ins = !ins;
  }
  return ins;
}
function hitItem(it, x, y, tol) {
  const b = it.bb;
  if (x < b[0] - tol || x > b[2] + tol || y < b[1] - tol || y > b[3] + tol || it.t === 'text') return false;
  if (it.t === 'circ') { const d = Math.hypot(x - it.cx, y - it.cy); return it.fill ? d <= it.r + tol : Math.abs(d - it.r) <= it.w / 2 + tol; }
  const p = it.pts, n = p.length;
  if ((it.fill || it.cls === 'pourout') && it.closed !== false && inPoly(p, x, y) && !(it.holes && it.holes.some(h => inPoly(h, x, y)))) return true;
  const hw = (it.w || 0) / 2 + tol;
  for (let k = 0; k + 3 < n; k += 2) if (distSeg(x, y, p[k], p[k + 1], p[k + 2], p[k + 3]) <= hw) return true;
  if (it.closed && n >= 4 && distSeg(x, y, p[n - 2], p[n - 1], p[0], p[1]) <= hw) return true;
  return false;
}
// ---------- spatial index ----------
// A uniform grid over item bounding boxes, built on first use and kept with the
// model (byLayer does not change after installModel). A click, a measure hover or
// a snap then looks only at the items near the cursor, not every item of every
// layer: a large board took ~10 ms per mouse event without it.
function hitGrid(M) {
  if (typeof odbMaterializeVisible === 'function') odbMaterializeVisible(M);
  if (M._grid) return M._grid;
  const keys = Object.keys(M.byLayer), all = [], lay = [];
  if (M._odbCu) for (const k of Object.keys(M._odbCu)) if (!keys.includes(k)) keys.push(k);
  keys.forEach((k, ki) => { for (const it of M.byLayer[k]) if (it.t !== 'text' && it.bb) { all.push(it); lay.push(ki); } });
  // Deferred copper items: the ODB++ builder keeps their metadata in compact
  // arrays; grid them from the ops and build an item only for a candidate hit.
  const opStart = all.length, cuByLay = [], cuStart = [];
  if (M._odbCu) for (let ki = 0; ki < keys.length; ki++) {
    const meta = M._odbCu[keys[ki]];
    if (!meta || !meta.count) continue;
    cuByLay[ki] = meta; cuStart[ki] = all.length - opStart;
    for (let j = 0; j < meta.ops.length; j++) { const op = meta.ops[j]; if (meta.cls[j] && op.bb) { all.push(op); lay.push(ki); } }
  }
  const b = M.bb, w = Math.max(b[2] - b[0], 1e-9), h = Math.max(b[3] - b[1], 1e-9);
  const cs = Math.sqrt(w * h / Math.min(Math.max(all.length / 2, 16), 1 << 20));
  const nx = Math.max(1, Math.ceil(w / cs)), ny = Math.max(1, Math.ceil(h / cs));
  const cx = v => Math.min(nx - 1, Math.max(0, Math.floor((v - b[0]) / cs)));
  const cy = v => Math.min(ny - 1, Math.max(0, Math.floor((v - b[1]) / cs)));
  // Items spanning many cells (pours, outlines, planes) go in one list checked every time.
  const BIG = 64, start = new Int32Array(nx * ny + 1), big = [], span = new Int32Array(all.length * 4);
  all.forEach((it, i) => {
    const bb = it.bb;
    if (!bb.every(Number.isFinite)) { big.push(i); span[i * 4] = -1; return; }
    const x0 = cx(bb[0]), x1 = cx(bb[2]), y0 = cy(bb[1]), y1 = cy(bb[3]);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > BIG) { big.push(i); span[i * 4] = -1; return; }
    span.set([x0, x1, y0, y1], i * 4);
    for (let gy = y0; gy <= y1; gy++) for (let gx = x0; gx <= x1; gx++) start[gy * nx + gx + 1]++;
  });
  for (let c = 0; c < nx * ny; c++) start[c + 1] += start[c];
  const ids = new Int32Array(start[nx * ny]), fill = start.slice(0, nx * ny);
  all.forEach((it, i) => {
    if (span[i * 4] < 0) return;
    const x0 = span[i * 4], x1 = span[i * 4 + 1], y0 = span[i * 4 + 2], y1 = span[i * 4 + 3];
    for (let gy = y0; gy <= y1; gy++) for (let gx = x0; gx <= x1; gx++) ids[fill[gy * nx + gx]++] = i;
  });
  const ki = new Map(keys.map((k, i) => [k, i]));
  return (M._grid = { keys, ki, all, lay, nx, ny, cx, cy, start, ids, big, seen: new Uint32Array(all.length), stamp: 0, opStart, cuByLay, cuStart });
}
// The non-text items whose bounding box is within t of (x, y), on visible layers, as
// [item, index in order] in the order a full scan of order/byLayer would visit them.
function nearItems(M, x, y, t, order) {
  const G = hitGrid(M), pos = new Int32Array(G.keys.length).fill(-1);
  order.forEach((l, li) => { if (l.vis) { const k = G.ki.get(String(l.num)); if (k != null) pos[k] = li; } });
  if (++G.stamp === 0xffffffff) { G.seen.fill(0); G.stamp = 1; }
  const st = G.stamp, seen = G.seen, out = [];
  const take = i => {
    if (seen[i] === st) return; seen[i] = st;
    if (pos[G.lay[i]] < 0) return;
    const b = G.all[i].bb;
    if (x < b[0] - t || x > b[2] + t || y < b[1] - t || y > b[3] + t) return;
    out.push(i);
  };
  const x0 = G.cx(x - t), x1 = G.cx(x + t), y0 = G.cy(y - t), y1 = G.cy(y + t);
  for (let gy = y0; gy <= y1; gy++) for (let gx = x0; gx <= x1; gx++) {
    const c = gy * G.nx + gx;
    for (let j = G.start[c], e = G.start[c + 1]; j < e; j++) take(G.ids[j]);
  }
  for (const i of G.big) take(i);
  out.sort((a, b) => pos[G.lay[a]] - pos[G.lay[b]] || a - b);
  const res = [];
  for (const i of out) {
    const li = pos[G.lay[i]];
    if (i < G.opStart) res.push([G.all[i], li]);
    else {
      const key = G.lay[i], meta = G.cuByLay[key];
      if (meta && typeof odbCuHitItems === 'function') for (const it of odbCuHitItems(meta, i - G.opStart - G.cuStart[key], +G.keys[key])) res.push([it, li]);
    }
  }
  return res;
}

// A pour that clear objects cut into islands of different nets (a split
// plane, from Gerber.deriveNets) has islands instead of one net.
function islandNet(it, x, y) {
  let best = null, bd = Infinity;
  for (const isl of it.islands) {
    const R = isl.rects;
    for (let k = 0; k < R.length; k += 4) {
      const d = Math.max(R[k] - x, x - R[k + 2], R[k + 1] - y, y - R[k + 3]);
      if (d < bd) { bd = d; best = isl.net; if (d <= 0) return best; }
    }
  }
  return best;
}
const itemNet = (it, x, y) => it.net || (it.islands ? islandNet(it, x, y) : undefined);
const isLit = it => it.net ? state.hiNets.has(it.net) : !!(it.islands && it.islands.some(i => state.hiNets.has(i.net)));
// The unlit islands of the lit split pours in list, as clear rectangles: drawn
// after the pour, they leave only its lit islands.
function unlitIslands(list) {
  const out = [];
  for (const it of list) if (it.islands && isLit(it)) for (const isl of it.islands) {
    if (state.hiNets.has(isl.net)) continue;
    const R = isl.rects;
    for (let k = 0; k < R.length; k += 4) out.push({ t: 'poly', L: it.L, pts: [R[k], R[k + 1], R[k + 2], R[k + 1], R[k + 2], R[k + 3], R[k], R[k + 3]], w: 0, closed: true, fill: true, neg: true, cls: it.cls, ot: it.ot, bb: [R[k], R[k + 1], R[k + 2], R[k + 3]] });
  }
  return out;
}
const RANK = { via: 0, pad: 1, drill: 1, trace: 2, copper: 3, outline: 4, line: 5, board: 6, pour: 7, pourout: 8, void: 8 };
// Hit test one model at a point in its own design units, with a pick radius
// given in those units (see hitTest and panelHit).
function hitTestModel(M, x, y, tol) {
  if (!M) return null;
  let best = null, bestKey = null;
  for (const [it, li] of nearItems(M, x, y, tol, layerOrder(M))) {
    if (!itemColor(it, M) || !hitItem(it, x, y, tol)) continue;
    const key = [RANK[it.cls] ?? 5, -li];
    if (!best || key[0] < bestKey[0] || (key[0] === bestKey[0] && key[1] < bestKey[1])) { best = it; bestKey = key; }
  }
  // part body (inside its bounding box) beats generic outlines / pours
  if (!best || bestKey[0] >= 4) {
    let bp = null, area = Infinity;
    for (const p of Object.values(M.parts)) {
      const b = p.bb;
      if (!b || x < b[0] || x > b[2] || y < b[1] || y > b[3]) continue;
      if (!p.items.some(it => itemColor(it, M))) continue;
      const a = (b[2] - b[0]) * (b[3] - b[1]);
      if (a < area) { area = a; bp = p; }
    }
    if (bp) return { part: bp };
  }
  return best ? { item: best, net: itemNet(best, x, y) } : null;
}
// x, y are in active-layout units; the tested design may use other units.
// px is the pick radius in screen pixels: a finger needs a wider target than a
// mouse pointer.
function hitTest(x, y, id = activeVariant, px = 3) {
  if (!variantShown(id)) return null;
  const M = variants[id].model, sc = modelScale(M);
  return hitTestModel(M, x / sc, y / sc, px / (view.s * sc));
}
