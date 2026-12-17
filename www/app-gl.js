'use strict';
// WebGL2 path for the 2D view, hit testing, item shapes.
// ======================= WEBGL RENDERER =======================
// The default renderer. Each design is tessellated once into GPU buffers
// (glrender.js), so pan and zoom only change a transform. It follows
// drawModel() layer for layer; text, keepout hatches and dashed pour outlines
// stay Canvas2D and are composited in their layer's place. Canvas2D remains the
// fallback: ?renderer=2d, no WebGL2, a lost context, or any GL error.
const glcv = document.getElementById('glcv');
const ecv = document.createElement('canvas'), ectx = ecv.getContext('2d');
let glr = null;
const glBuilt = new Set();
function glDisable(why, err) {
  console.warn('WebGL renderer off (' + why + '); using Canvas2D.', err || '');
  glr = null; glcv.hidden = true;
  for (const m of glBuilt) m._gl = m._glPanel = null;
  glBuilt.clear(); glCut = null;
  requestDraw();
}
if (!/[?&]renderer=2d\b/.test(location.search) && typeof GLR !== 'undefined') {
  try { glr = GLR.create(glcv, () => glDisable('context lost')); }
  catch (e) { glr = null; console.warn('WebGL renderer unavailable:', e); }
}
if (!glr) glcv.hidden = true;
const GL_ERASE = typeof GLR !== 'undefined' ? GLR.colorTable(() => [1, 1, 1, 1]) : null; // clear polarity: alpha erases
// A run ends wherever a fill follows strokes, to keep the file's paint order; some
// sets alternate so often that a layer needs 100+ draw calls. When every object type
// shown on a layer has the same colour that order cannot show, and the layer is drawn
// from its merged runs (split only where clear polarity changes).
const glOneColour = (l, css) => new Set(Object.keys(l.tc || {}).map(css).filter(Boolean)).size <= 1;
const glIsExtra = it => it.t === 'text' || it.cls === 'keepout' || it.cls === 'pourout';
function glGeo(model) {
  if (typeof odbMaterializeVisible === 'function') odbMaterializeVisible(model);
  const scale = modelScale(model), pus = primaryUnitScale();
  // panel copies: a geometry of their own, without what lies wholly outside the board (see viewBoxLocal)
  const ob = instsOf(model)[0] ? panelOnBoardBox(scale) : null;
  // fill boundaries are only tessellated while an outline mode is on
  const edges = state.fillMode > 0;
  const key = scale + '|' + pus + '|' + (ob ? ob.join(',') : '') + '|' + edges + '|' + (model._odbRev || 0), slot = ob ? '_glPanel' : '_gl';
  let g = model[slot];
  if (g && g.key === key && g.odb === model.odb) return g;
  if (g) glFreeGeo(g);
  const b = model.bb, t0 = performance.now();
  const outline = it => it.w * scale > 0.02 * pus;
  const on = o => !ob || !o.bb || !(o.bb[2] < ob[0] || o.bb[0] > ob[2] || o.bb[3] < ob[1] || o.bb[1] > ob[3]);
  const odbL = model.odb ? (ob ? Object.fromEntries(Object.entries(model.odb.layers).map(([n, ol]) => [n, Object.assign({}, ol, { ops: ol.ops.filter(on) })])) : model.odb.layers) : null;
  // An ODB++ design's copper is drawn from model.odb (replace mode), so its
  // copper items must not be tessellated as well: on a large job that doubled
  // the buffers and spent most of the build on geometry never shown.
  const layers = {};
  for (const [n, l] of Object.entries(model.byLayer)) {
    let list = ob ? l.filter(on) : l;
    if (model.odbDesign && odbL && odbL[n]) list = list.filter(it => !ODB_REPLACES.has(it.ot));
    layers[n] = list;
  }
  const t = GLR.tessellate({ layers, odb: odbL, origin: [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], outline, extra: glIsExtra, edges });
  const ext = [Infinity, Infinity, -Infinity, -Infinity], grow = bb => { if (bb[0] < ext[0]) ext[0] = bb[0]; if (bb[1] < ext[1]) ext[1] = bb[1]; if (bb[2] > ext[2]) ext[2] = bb[2]; if (bb[3] > ext[3]) ext[3] = bb[3]; };
  for (const it of model.items) if (it.bb) grow(it.bb);
  if (model.odb) for (const ol of Object.values(model.odb.layers)) for (const op of ol.ops) if (op.bb) grow(op.bb);
  g = model[slot] = { key, odb: model.odb, t, h: glr.upload(t), outline, bright: null, cache: null, extent: ext.every(Number.isFinite) ? ext : b.slice(), settle: 0, settleDue: false };
  glBuilt.add(model);
  console.log(`GPU geometry: ${t.caps.length / GLR.STRIDE} segments, ${t.tris.length / (3 * GLR.TSTRIDE)} triangles, ${(g.h.bytes / 1e6).toFixed(1)} MB in ${(performance.now() - t0).toFixed(0)} ms`);
  return g;
}
// Highlighted-net items, drawn bright over their dimmed layer (the dimmed copy
// underneath is the same shape, so it is fully covered).
function glBright(model, g) {
  const key = [...state.hiNets].join('\u0000') + '|' + (state.fillMode > 0);
  if (g.bright && g.bright.key === key) return g.bright;
  if (g.bright) glr.free(g.bright.h);
  const layers = {};
  for (const num of Object.keys(model.byLayer)) {
    if (num === 'DRILL') continue;
    // clear-polarity layers keep their clears, in order, so the lit copper is cut like the layer
    const lpc = g.t.layers[num] && g.t.layers[num].lpc;
    const list = model.byLayer[num].filter(it => isLit(it) || (lpc && it.neg));
    if (list.some(it => !it.neg)) layers[num] = list.concat(unlitIslands(list));
  }
  const t = GLR.tessellate({ layers, odb: null, origin: g.t.origin, outline: g.outline, extra: glIsExtra, edges: state.fillMode > 0 });
  return (g.bright = { key, t, h: glr.upload(t) });
}
// The area outside the cut lines of a group of panel copies (panelCutTraps; all copies without
// one), in world units: erased from each image layer of those copies before the layer is
// composited. One geometry per panel layout and group.
let glCut = null;
function glCutErase(grp) {
  if (!glCut || glCut.P !== panelP) {
    if (glCut) for (const c of glCut.m.values()) glr.free(c.h);
    glCut = { P: panelP, m: new Map() };
  }
  const key = grp ? grp.join() : '';
  let c = glCut.m.get(key);
  if (!c) {
    const k = 1 / panelUnit();
    const items = panelCutTraps(grp).map(q => ({ t: 'poly', fill: true, pts: q.map(v => v * k) }));
    const t = GLR.tessellate({ layers: { cut: items }, odb: null, origin: [0, 0], outline: () => false, extra: () => false, edges: false });
    glCut.m.set(key, (c = { h: glr.upload(t), runs: t.layers.cut ? t.layers.cut.runs : [] }));
  }
  const d = view.dpr, s = view.s * d;
  // mode 0: the outline modes would draw only the fills' edges
  glr.setView(Object.assign(glView(1, null), { ppw: s, minHw: 0, mode: 0 }));
  for (const run of c.runs) glr.draw(c.h, run, GL_ERASE, true);
}
function glFreeGeo(g) {
  glr.free(g.h);
  if (g.bright) glr.free(g.bright.h);
  if (g.cache) glr.freeCache(g.cache.tex);
  clearTimeout(g.settle);
}
function glFreeStale() {
  for (const m of glBuilt) {
    if (Object.values(variants).some(v => v.model === m)) continue;
    for (const slot of ['_gl', '_glPanel']) if (m[slot]) glFreeGeo(m[slot]);
    m._gl = m._glPanel = null; glBuilt.delete(m);
  }
}
// Canvas2D items of one layer, drawn on a scratch canvas and composited by the GPU.
function glExtras(items, colorOf, scale, insts, minW) {
  if (!items.length) return;
  const [w, h] = glr.size();
  if (ecv.width !== w || ecv.height !== h) { ecv.width = w; ecv.height = h; }
  const prev = ctx, prevInst = curInst;
  ctx = ectx;
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, ecv.width, ecv.height);
  let n = 0;
  for (const I of insts) {
    curInst = I;
    const [vx0, vy0, vx1, vy1] = viewBoxLocal(scale);
    baseTransform(scale); ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.globalAlpha = 1;
    for (const it of items) {
      const b = it.bb;
      if (b[2] < vx0 || b[0] > vx1 || b[3] < vy0 || b[1] > vy1) continue;
      const c = colorOf(it);
      if (!c) continue;
      drawItem(it, c, minW, scale); n++;
    }
  }
  ctx = prev; curInst = prevInst;
  if (n) glr.drawCanvas(ecv);
}
// The GL view matrix for one design or one panel copy: flip, scale, rotation,
// then the copy transform. uS/uR are the four entries of the 2x2 matrix.
function glView(scale, I, ox = 0, oy = 0) {
  const d = view.dpr, s = view.s * scale, bsx = (view.flip ? -s : s) * d, bsy = -s * d;
  const c = Math.cos(view.rot || 0), si = Math.sin(view.rot || 0);
  if (!I) {
    const tx0 = bsx * ox, ty0 = bsy * oy;
    return { sx: c * bsx, sy: c * bsy, rx: -si * bsy, ry: si * bsx,
      tx: c * tx0 - si * ty0 + view.ox * d, ty: si * tx0 + c * ty0 + view.oy * d };
  }
  const a0 = bsx * I[0], b0 = bsy * I[1], c0 = bsx * I[2], d0 = bsy * I[3];
  const tx0 = bsx * (I[0] * ox + I[2] * oy) + bsx * I[4] / scale;
  const ty0 = bsy * (I[1] * ox + I[3] * oy) + bsy * I[5] / scale;
  return { sx: c * a0 - si * b0, sy: si * c0 + c * d0, rx: c * c0 - si * d0, ry: si * a0 + c * b0,
    tx: c * tx0 - si * ty0 + view.ox * d, ty: si * tx0 + c * ty0 + view.oy * d };
}
// cssS: CSS px per primary unit that minimum widths refer to (differs from
// view.s only while drawing the overview cache).
function glDrawModel(model, opacity, cache = false, cssS = view.s) {
  if (model === D && state.hiNets.size && model._odbCu && typeof odbMaterializeCopper === 'function') odbMaterializeCopper(model);
  const scale = modelScale(model), g = glGeo(model), T = g.t;
  const d = view.dpr, s = view.s * scale;
  const minW = 1 / (cssS * scale);
  // world = I(scale * (q + origin)) for tessellated q; device = view(world)
  const [ox, oy] = T.origin, insts = instsOf(model);
  const mode = state.fillMode;
  const viewOf = I => Object.assign(glView(scale, I, ox, oy), { ppw: s * d, minHw: minW / 2, mode });
  // the outline modes draw clear-polarity shapes as outlines too, instead of erasing
  const erase = run => run.neg && !mode;
  const views = insts.map(viewOf);
  const far = view.side === 'bottom' ? 'top' : 'bottom';
  const hi = model === D && state.hiNets.size > 0;
  const B = hi ? glBright(model, g) : null;
  const odbMode = model.odbDesign ? 'odb' : state.odbMode;
  const itemCol = it => itemColor(it, model);
  // the copies' image layers lose what lies past their cut line (drawn isolated, then erased)
  const cutOn = !!insts[0] && panelCutOn();
  if (!cache) glr.beginTarget(opacity < 1);
  // one layer for the copies ins (their views vs); a cut layer erases outside the cut lines of
  // group grp's copies (all copies without one)
  const drawLayer = (l, L, cut, vs, ins, grp) => {
    const each = f => { for (const v of vs) { glr.setView(v); f(); } };
      const baseA = state.dimFar && l.side === far ? 0.45 : 1;
      const dimA = hi && l.num !== 'DRILL' ? baseA * 0.22 : baseA;
      const css = ot => (l.pseudo ? l.color : state.typeVis[ot] ? l.oc[ot] || null : null);
      if (L.lpc) {
        // clear polarity: paint order matters, erase inside the isolated layer
        glr.beginLayer(true);
        const dark = GLR.colorTable(ot => { const c = css(ot); return c && glr.color(c); });
        each(() => { for (const run of glOneColour(l, css) ? L.merged : L.runs) glr.draw(g.h, run, erase(run) ? GL_ERASE : dark, erase(run)); });
        glExtras(L.extras, itemCol, scale, ins, minW);
        if (cut) glCutErase(grp);
        glr.endLayer(opacity < 1 ? 1 : dimA);
        const BL = B && l.num !== 'DRILL' && B.t.layers[l.num];
        if (BL) {
          glr.beginLayer(true);
          const bright = GLR.colorTable(ot => { const c = css(ot); return c && glr.color(lighten(c)); });
          each(() => { for (const run of BL.runs) glr.draw(B.h, run, erase(run) ? GL_ERASE : bright, erase(run)); });
          if (cut) glCutErase(grp);
          glr.endLayer(1);
        }
        return;
      }
      // ODB++ copper replaces the ASCII copper in 'odb' mode; its negatives erase only itself
      const odbL = odbMode !== 'asc' && T.odb[l.num];
      const showOdb = odbL && state.typeVis.copper && l.oc.copper;
      const replace = odbL && odbMode === 'odb';
      // outline mode erases inside strokes (glr.draw), so every layer is drawn on its own
      glr.beginLayer(cut || dimA < 1 || !!(showOdb && odbL.hasNeg) || mode === 1);
      if (showOdb) {
        const copper = GLR.colorTable(ot => ot === 'odb' && glr.color(l.oc.copper));
        each(() => { for (const run of odbL.runs) glr.draw(g.h, run, erase(run) ? GL_ERASE : copper, erase(run)); });
      }
      const tbl = GLR.colorTable(ot => { if (replace && ODB_REPLACES.has(ot)) return null; const c = css(ot); return c && glr.color(c); });
      const oneColour = glOneColour(l, ot => !(replace && ODB_REPLACES.has(ot)) && css(ot));
      each(() => { for (const run of oneColour ? L.merged : L.runs) glr.draw(g.h, run, tbl, false); });
      glExtras(replace ? L.extras.filter(it => !ODB_REPLACES.has(it.ot)) : L.extras, itemCol, scale, ins, minW);
      if (cut) glCutErase(grp);
      glr.endLayer(dimA);
      const BL = B && l.num !== 'DRILL' && B.t.layers[l.num];
      if (BL) {
        glr.beginLayer(cut || mode === 1);
        const bright = GLR.colorTable(ot => { const c = css(ot); return c && glr.color(lighten(c)); });
        each(() => { for (const run of oneColour ? BL.merged : BL.runs) glr.draw(B.h, run, bright, false); });
        glExtras(BL.extras, it => { const c = itemCol(it); return c && lighten(c); }, scale, ins, minW);
        if (cut) glCutErase(grp);
        glr.endLayer(1);
      }
  };
  for (const l of layerOrder(model)) {
    if (!l.vis) continue;
    const L = T.layers[l.num];
    if (!L) continue;
    const cut = cutOn && panelCutsLayer(l);
    // copies whose image reaches into another copy are drawn in separate passes
    const groups = cut ? panelCutGroups(l) : null;
    if (!groups || groups.length === 1) { drawLayer(l, L, cut, views, insts, null); continue; }
    for (const g of groups) drawLayer(l, L, true, g.map(i => views[i]), g.map(i => insts[i]), g);
  }
  if (!cache) glr.endTarget(opacity);
}

// Overview cache. A large design zoomed out puts every segment on screen, and
// the GPU's cost per tiny primitive then dominates (~40-80 ns each on an
// integrated GPU). Such views draw the whole design once into a mipmapped
// texture at 2x the screen resolution and show that texture while panning or
// zooming nearby (one quad per frame). It is redrawn when anything styling it
// changes, and 150 ms after zooming leaves the sharp band. Zoomed in further
// than a texture allows, the direct path is used; most segments are then off
// screen, which is cheap.
const GL_CACHE_MIN = 60000; // segments + triangles from which the cache is used
// Extent the overview cache covers: the design, or the whole panel.
const cacheExtent = (model, g) => (instsOf(model)[0] ? panelWorldBB() : g.extent);
function glStyleKey(model, opacity) {
  const ls = layerOrder(model).map(l => l.num + ':' + (l.vis ? 1 : 0) + ':' + l.color + ':' + (l.vis ? JSON.stringify(l.oc) : '')).join('|');
  return [ls, JSON.stringify(state.typeVis), state.dimFar, view.side, view.flip, model === D ? [...state.hiNets].join('\u0000') : '', model.odbDesign ? 'odb' : state.odbMode, state.fillMode, opacity < 1, instsOf(model)[0] ? JSON.stringify(panelInsts) + (panelCutOn() ? '|cut' + panelCutTraps().length : '') : ''].join('#');
}
function glBuildCache(model, g, s, key, opacity) {
  const scale = modelScale(model), [x0, y0, x1, y1] = cacheExtent(model, g), m = 4;
  const cw = Math.ceil((x1 - x0) * s * scale + 2 * m), ch = Math.ceil((y1 - y0) * s * scale + 2 * m);
  const ox = view.flip ? m + x1 * s * scale : m - x0 * s * scale, oy = m + y1 * s * scale;
  const tex = glr.cacheBegin(g.cache && g.cache.tex, cw, ch);
  const saved = { s: view.s, ox: view.ox, oy: view.oy, rot: view.rot, dpr: view.dpr, W: view.W, H: view.H };
  Object.assign(view, { s, ox, oy, dpr: 1, rot: 0, W: cw, H: ch });
  try { glDrawModel(model, opacity, true, saved.s); }
  finally { Object.assign(view, saved); glr.cacheEnd(tex); }
  return { tex, s, ox, oy, cw, ch, key, dpr: saved.dpr };
}
function glDrawModelCached(model, opacity) {
  const g = glGeo(model);
  // the overview cache is a screen-aligned texture: use the direct path while
  // the board is turned, so the cache never shows an unrotated copy
  if (view.rot) return glDrawModel(model, opacity);
  if ((g.t.caps.length / GLR.STRIDE + g.t.tris.length / (3 * GLR.TSTRIDE)) * instsOf(model).length < GL_CACHE_MIN) return glDrawModel(model, opacity);
  const scale = modelScale(model), d = view.dpr, key = glStyleKey(model, opacity);
  const want = view.s * d * 2; // cache texels per primary unit: 2x supersampled
  const [x0, y0, x1, y1] = cacheExtent(model, g);
  const fits = Math.max(x1 - x0, y1 - y0) * want * scale + 8 <= glr.maxTexture;
  let c = g.cache;
  const valid = c && c.key === key && c.dpr === d, ratio = c ? want / c.s : 0;
  const usable = valid && ratio > 0.35 && ratio < 2, sharp = valid && ratio > 0.7 && ratio < 1.4;
  if (!usable || (g.settleDue && !sharp)) {
    g.settleDue = false;
    if (!fits) return glDrawModel(model, opacity);
    c = g.cache = glBuildCache(model, g, want, key, opacity);
  } else if (!sharp) {
    clearTimeout(g.settle);
    g.settle = setTimeout(() => { g.settleDue = true; requestDraw(); }, 150);
  }
  // cache texel -> screen device px: same transform family, scaled by f
  const f = view.s * d / c.s, tx = view.ox * d - c.ox * f, ty = view.oy * d - c.oy * f;
  glr.drawCache(c.tex, tx, ty, tx + c.cw * f, ty + c.ch * f, opacity);
}
function glDraw() {
  glr.frame(cv.width, cv.height, state.bg);
  glFreeStale();
  if (!D) return;
  for (const [id, v] of sceneVariants()) glDrawModelCached(v.model, id === 'comparison' ? state.comparisonOpacity : 1);
}

function draw() {
  ctx = mainCtx;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  let gpu = false;
  if (glr) {
    try { glDraw(); gpu = true; }
    catch (e) { ctx = mainCtx; glDisable('render error', e); }
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (gpu) ctx.clearRect(0, 0, cv.width, cv.height);
  else { ctx.fillStyle = state.bg; ctx.fillRect(0, 0, cv.width, cv.height); }
  if (!D) return;
  if (!gpu) for (const [id, v] of sceneVariants()) drawModel(v.model, id === 'comparison' ? state.comparisonOpacity : 1, instsOf(v.model));
  curInst = null;
  if (panelOn) drawPanelOverlay();
  // the selection is shown in the copy it was picked in
  curInst = panelOn && panelInsts ? panelInsts[state.selInst] || panelInsts[0] : null;
  baseTransform();
  const minW = 1 / view.s;
  // selection overlay
  ctx.strokeStyle = state.selColor;
  ctx.lineWidth = 1.5 * minW;
  if (activeVisible() && state.selPart && D.parts[state.selPart]) {
    const p = D.parts[state.selPart];
    for (const it of p.items) if (it.t !== 'text' && itemColor(it)) ctx.stroke(itemPath(it));
    if (p.bb) { ctx.setLineDash([4 * minW, 3 * minW]); ctx.strokeRect(p.bb[0], p.bb[1], p.bb[2] - p.bb[0], p.bb[3] - p.bb[1]); ctx.setLineDash([]); }
  }
  if (activeVisible() && state.selItem && state.selItem.t !== 'text' && !state.selNet) { ctx.lineWidth = 2 * minW; ctx.strokeStyle = '#00ffff'; ctx.stroke(itemPath(state.selItem)); }
  curInst = null; baseTransform();
  // measurement overlay
  if (state.measure) drawMeasureOverlay();
  scheduleBoardAltText();
}

// ---- accessible name of the board view ----
// Follows the same data the canvas shows: board size, visible layers, side, zoom,
// selection. Throttled to one write per 200 ms so panning does not rewrite the
// label on every animation frame.
let boardAltTimer = 0;
function scheduleBoardAltText() {
  if (boardAltTimer) return;
  boardAltTimer = setTimeout(() => { boardAltTimer = 0; updateBoardAltText(); }, 200);
}
function updateBoardAltText() {
  if (typeof ViewAltText === 'undefined') return;
  const bb = D && D.bb;
  const layers = [];
  if (D) for (const l of Object.values(D.layers || {})) if (l.vis) layers.push(l.name || String(l.num));
  const selection = {};
  if (state.selPart) selection.part = state.selPart;
  else if (state.selNet) selection.net = state.selNet;
  else if (state.selItem) selection.item = true;
  else if (state.hiNets.size) selection.nets = state.hiNets.size;
  const k = D ? unitMM(D.units) : 0;
  const text = ViewAltText.viewText({
    hasDesign: !!D,
    widthMm: bb ? (bb[2] - bb[0]) * k : NaN,
    heightMm: bb ? (bb[3] - bb[1]) * k : NaN,
    panelCopies: panelOn && panelP ? (panelP.boards || []).length : 0,
    layers, side: view.side, flipped: !!view.flip, zoom: view.s, unit: D && D.unit, selection,
  });
  if (cv.getAttribute('aria-label') !== text) cv.setAttribute('aria-label', text);
}

function lighten(hex) {
  const n = parseInt(hex.slice(1), 16);
  const f = c => Math.round(c + (255 - c) * 0.45);
  return 'rgb(' + f(n >> 16) + ',' + f((n >> 8) & 255) + ',' + f(n & 255) + ')';
}

function fmt(v, d = 3) { return String(parseFloat((+v).toFixed(d)) || 0); }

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

// ---------- measurement geometry ----------
// A shape is a set of capsules (segment + radius) plus filled polygons, scaled by k (model units -> mm).
const clamp01 = t => t < 0 ? 0 : t > 1 ? 1 : t;
// Closest points between segments P1Q1 and P2Q2 (Ericson, Real-Time Collision Detection 5.1.9)
function closestSegSeg(p1x, p1y, q1x, q1y, p2x, p2y, q2x, q2y) {
  const d1x = q1x - p1x, d1y = q1y - p1y, d2x = q2x - p2x, d2y = q2y - p2y, rx = p1x - p2x, ry = p1y - p2y;
  const a = d1x * d1x + d1y * d1y, e = d2x * d2x + d2y * d2y, f = d2x * rx + d2y * ry, EPS = 1e-18;
  let s = 0, t = 0;
  if (a <= EPS && e <= EPS) { s = t = 0; }
  else if (a <= EPS) { t = clamp01(f / e); }
  else {
    const c = d1x * rx + d1y * ry;
    if (e <= EPS) { s = clamp01(-c / a); }
    else {
      const b = d1x * d2x + d1y * d2y, den = a * e - b * b;
      s = den > EPS ? clamp01((b * f - c * e) / den) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = clamp01(-c / a); } else if (t > 1) { t = 1; s = clamp01((b - c) / a); }
    }
  }
  const c1x = p1x + d1x * s, c1y = p1y + d1y * s, c2x = p2x + d2x * t, c2y = p2y + d2y * t;
  return [c1x, c1y, c2x, c2y, Math.hypot(c2x - c1x, c2y - c1y)];
}
function polyCentroid(p) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    const cr = p[j] * p[i + 1] - p[i] * p[j + 1];
    a += cr; cx += (p[j] + p[i]) * cr; cy += (p[j + 1] + p[i + 1]) * cr;
  }
  if (Math.abs(a) < 1e-12) { let sx = 0, sy = 0; for (let i = 0; i < p.length; i += 2) { sx += p[i]; sy += p[i + 1]; } return [sx * 2 / p.length, sy * 2 / p.length]; }
  return [cx / (3 * a), cy / (3 * a)];
}
const newShape = () => ({ caps: [], polys: [] });
function addCap(S, x1, y1, x2, y2, r) {
  S.caps.push([x1, y1, x2, y2, r, Math.min(x1, x2) - r, Math.min(y1, y2) - r, Math.max(x1, x2) + r, Math.max(y1, y2) + r]);
}
function addPoly(S, pts) {
  let b = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pts.length; i += 2) { b[0] = Math.min(b[0], pts[i]); b[1] = Math.min(b[1], pts[i + 1]); b[2] = Math.max(b[2], pts[i]); b[3] = Math.max(b[3], pts[i + 1]); }
  S.polys.push({ pts, bb: b });
}
const itemFilled = it => (it.fill || it.cls === 'pourout') && it.closed !== false;
// Copper/graphics outline of an item, including its line width
function itemEdgeShape(it, k = 1, S = newShape()) {
  if (it.t === 'text') return S;
  if (it.t === 'circ') {
    const cx = it.cx * k, cy = it.cy * k, w = (it.w || 0) * k, r = it.r * k;
    if (it.fill) addCap(S, cx, cy, cx, cy, r + w / 2);
    else for (let i = 0, N = 72; i < N; i++) {
      const a1 = i / N * 2 * Math.PI, a2 = (i + 1) / N * 2 * Math.PI;
      addCap(S, cx + r * Math.cos(a1), cy + r * Math.sin(a1), cx + r * Math.cos(a2), cy + r * Math.sin(a2), w / 2);
    }
    return S;
  }
  const p = it.pts, n = p.length, hw = (it.w || 0) * k / 2, filled = itemFilled(it);
  if (n === 2) addCap(S, p[0] * k, p[1] * k, p[0] * k, p[1] * k, hw);
  for (let i = 0; i + 3 < n; i += 2) addCap(S, p[i] * k, p[i + 1] * k, p[i + 2] * k, p[i + 3] * k, hw);
  if ((it.closed || filled) && n >= 6) addCap(S, p[n - 2] * k, p[n - 1] * k, p[0] * k, p[1] * k, hw);
  if (filled && n >= 6) addPoly(S, p.map(v => v * k));
  return S;
}
// Center of an item: pad/via/circle center, area centroid of closed shapes, centerline of open lines/traces
function itemCenterShape(it, k = 1, S = newShape()) {
  if (it.t === 'text') return S;
  let c = null;
  if (it.cls === 'pad' && it.wx != null) c = [it.wx, it.wy];
  else if (it.t === 'circ') c = [it.cx, it.cy];
  else if ((it.closed || itemFilled(it)) && it.pts.length >= 6) c = polyCentroid(it.pts);
  if (c) { addCap(S, c[0] * k, c[1] * k, c[0] * k, c[1] * k, 0); return S; }
  const p = it.pts;
  if (p.length === 2) addCap(S, p[0] * k, p[1] * k, p[0] * k, p[1] * k, 0);
  for (let i = 0; i + 3 < p.length; i += 2) addCap(S, p[i] * k, p[i + 1] * k, p[i + 2] * k, p[i + 3] * k, 0);
  return S;
}
// Closest approach between two shapes: d = gap (negative or overlap=true when they touch / overlap),
// A = point on S, B = point on T
function shapeDist(S, T) {
  const best = { d: Infinity, A: null, B: null, overlap: false };
  for (const a of S.caps) for (const b of T.caps) {
    const gx = Math.max(0, b[5] - a[7], a[5] - b[7]), gy = Math.max(0, b[6] - a[8], a[6] - b[8]);
    if (best.A && Math.hypot(gx, gy) > best.d) continue;
    const c = closestSegSeg(a[0], a[1], a[2], a[3], b[0], b[1], b[2], b[3]);
    const d = c[4] - a[4] - b[4];
    if (d >= best.d) continue;
    const L = c[4], ux = L > 1e-12 ? (c[2] - c[0]) / L : 0, uy = L > 1e-12 ? (c[3] - c[1]) / L : 0;
    best.d = d; best.A = [c[0] + ux * a[4], c[1] + uy * a[4]]; best.B = [c[2] - ux * b[4], c[3] - uy * b[4]];
  }
  if (best.d < -1e-9) best.overlap = true;
  // one shape completely inside the filled area of the other
  const inside = (P, Q) => Q.caps.some(c => P.polys.some(({ pts, bb }) => c[0] >= bb[0] && c[0] <= bb[2] && c[1] >= bb[1] && c[1] <= bb[3] && inPoly(pts, c[0], c[1])));
  if (!best.overlap && best.A && (inside(S, T) || inside(T, S))) best.overlap = true;
  return best;
}
