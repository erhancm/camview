// WebGL2 board renderer.
//
// Board geometry is tessellated once per design into two GPU buffers:
//   * "capsules": one instance per stroke segment, round flash or ring
//     (ax, ay, bx, by, halfWidth, ringRadius, flags), shaded as a signed
//     distance so caps, joins and anti-aliasing come out of the fragment shader;
//   * "triangles": filled regions, polygon pads and ODB++ surfaces, triangulated
//     with earcut (holes kept), anti-aliased by multisampling.
// Pan and zoom then only change a transform, so the frame cost no longer grows
// with the number of objects on the board.
//
// Colours are not baked in: every segment and triangle carries its object
// type (pad, trace, copper, ...) and the shader looks the colour up in a small
// per-layer table, so the Display colors dialog stays instant and each layer
// keeps its file paint order in a handful of draw calls.
//
// Layers that need isolation (clear polarity, dimming, ODB++ negatives) are
// drawn into a multisampled offscreen framebuffer and composited with their
// alpha, the same model as the Canvas2D renderer's scratch canvases.
//
// tessellate() is pure and runs in Node for the unit tests; create() needs a
// browser with WebGL2.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./vendor/earcut.js'));
  else root.GLR = factory(root.earcut);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (earcut) {
  'use strict';

  // ---------- tessellation ----------
  const STRIDE = 8; // floats per capsule instance: ax, ay, bx, by, halfWidth, ringRadius, flags, type
  const TSTRIDE = 3; // floats per triangle vertex: x, y, type
  const CAP_SQ_A = 1, CAP_SQ_B = 2, NO_MIN = 4; // flags: square cap at a / at b; no minimum on-screen width
  // EDGE: boundary of a filled area, drawn only in the outline/centerline modes;
  // OUTL: the width-w outline of a filled item, drawn only in filled mode
  const EDGE = 8, OUTL = 16;
  // Object types, indexing the colour table each draw passes (an unknown type draws as 'line').
  const TYPES = ['pad', 'trace', 'via', 'copper', 'line', 'text', 'refdes', 'attr', 'odb'];
  const TYPE_INDEX = Object.fromEntries(TYPES.map((t, i) => [t, i]));
  const typeOf = ot => (ot in TYPE_INDEX ? TYPE_INDEX[ot] : TYPE_INDEX.line);

  // Stroke a polyline (flat [x0, y0, x1, y1, ...]) as one capsule per segment.
  // Round joins come for free from the round segment ends; square caps only
  // apply to the two ends of an open polyline, as with Canvas lineJoin 'round'.
  function stroke(c, q, closed, hw, flags, square, ox, oy, ty) {
    const n = q.length;
    if (n < 4) return;
    const end = closed && n >= 6 ? n : n - 2;
    for (let k = 0; k < end; k += 2) {
      const j = (k + 2) % n;
      let f = flags;
      if (square && !closed) { if (k === 0) f |= CAP_SQ_A; if (k + 2 === n - 2) f |= CAP_SQ_B; }
      c.push(q[k] - ox, q[k + 1] - oy, q[j] - ox, q[j + 1] - oy, hw, 0, f, ty);
    }
  }

  // Even-odd scanline triangulation for very large fill polygons. Earcut's
  // ear-clipping is quadratic on long meanders (a 72K-vertex Gerber region
  // took 157 s to tessellate). Splitting the polygon into horizontal slabs and
  // pairing the active edges gives O(n log n) output for typical regions; the
  // even-odd pairing matches the Canvas renderer's fill rule and handles holes.
  const SCAN_FILL_COORDS = 1024;
  function scanFill(t, outer, holes, ox, oy, ty) {
    const rings = [outer];
    if (holes) for (const h of holes) if (h && h.length >= 6) rings.push(h);
    let maxE = 0;
    for (const r of rings) maxE += r.length / 2;
    const xs = new Float64Array(maxE), ya = new Float64Array(maxE), yb = new Float64Array(maxE), dx = new Float64Array(maxE);
    const ys = [];
    let m = 0;
    for (const r of rings) {
      let n = r.length;
      if (n >= 4 && r[n - 2] === r[0] && r[n - 1] === r[1]) n -= 2;
      for (let i = 0; i < n; i += 2) {
        const j = (i + 2) % n, x0 = r[i], y0 = r[i + 1], x1 = r[j], y1 = r[j + 1];
        if (y0 === y1) continue;
        const up = y0 < y1;
        xs[m] = up ? x0 : x1; ya[m] = up ? y0 : y1; yb[m] = up ? y1 : y0; dx[m] = (x1 - x0) / (y1 - y0);
        ys.push(ya[m], yb[m]); m++;
      }
    }
    if (m < 2) return;
    ys.sort((a, b) => a - b);
    const uy = [];
    for (const y of ys) if (!uy.length || y !== uy[uy.length - 1]) uy.push(y);
    const yIndex = new Map();
    for (let k = 0; k < uy.length; k++) yIndex.set(uy[k], k);
    const head = new Int32Array(uy.length).fill(-1), next = new Int32Array(m).fill(-1);
    for (let e = 0; e < m; e++) { const k = yIndex.get(ya[e]); next[e] = head[k]; head[k] = e; }
    let active = [];
    for (let k = 0; k + 1 < uy.length; k++) {
      const y0 = uy[k], y1 = uy[k + 1];
      if (active.length) { let w = 0; for (let i = 0; i < active.length; i++) { const e = active[i]; if (yb[e] > y0) active[w++] = e; } active.length = w; }
      for (let e = head[k]; e >= 0; e = next[e]) active.push(e);
      if (active.length < 2) continue;
      const ym = (y0 + y1) / 2;
      active.sort((a, b) => (xs[a] + (ym - ya[a]) * dx[a]) - (xs[b] + (ym - ya[b]) * dx[b]));
      for (let i = 0; i + 1 < active.length; i += 2) {
        const L = active[i], R = active[i + 1];
        const xl0 = xs[L] + (y0 - ya[L]) * dx[L], xl1 = xs[L] + (y1 - ya[L]) * dx[L];
        const xr0 = xs[R] + (y0 - ya[R]) * dx[R], xr1 = xs[R] + (y1 - ya[R]) * dx[R];
        if (xr0 - xl0 <= 1e-12 && xr1 - xl1 <= 1e-12) continue;
        t.push(xl0 - ox, y0 - oy, ty, xr0 - ox, y0 - oy, ty, xr1 - ox, y1 - oy, ty,
          xl0 - ox, y0 - oy, ty, xr1 - ox, y1 - oy, ty, xl1 - ox, y1 - oy, ty);
      }
    }
  }

  function fill(t, outer, holes, ox, oy, ty) {
    if (!outer || outer.length < 6) return;
    let coords = outer.length;
    if (holes) for (const h of holes) if (h && h.length >= 6) coords += h.length;
    if (coords >= SCAN_FILL_COORDS) { scanFill(t, outer, holes, ox, oy, ty); return; }
    const flat = outer.slice(), hi = [];
    if (holes) for (const h of holes) {
      if (!h || h.length < 6) continue;
      hi.push(flat.length / 2);
      for (let k = 0; k < h.length; k++) flat.push(h[k]);
    }
    const idx = earcut(flat, hi.length ? hi : null, 2);
    for (let k = 0; k < idx.length; k++) { const i = idx[k] * 2; t.push(flat[i] - ox, flat[i + 1] - oy, ty); }
  }

  function inRing(x, y, r) {
    let c = false;
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
      const xi = r[i], yi = r[i + 1], xj = r[j], yj = r[j + 1];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
    }
    return c;
  }
  // Split even-odd rings into islands with holes. holeFlags (ODB++ surfaces)
  // says directly which rings are holes of the preceding island; otherwise
  // nesting depth decides: even depth is an island, odd depth a hole of the
  // ring that contains it.
  function islands(rings, holeFlags) {
    if (holeFlags && holeFlags.length === rings.length) {
      const out = [];
      rings.forEach((r, i) => { if (!holeFlags[i] || !out.length) out.push({ outer: r, holes: [] }); else out[out.length - 1].holes.push(r); });
      return out;
    }
    if (rings.length === 1) return [{ outer: rings[0], holes: [] }];
    const depth = rings.map((r, i) => rings.reduce((d, o, j) => d + (j !== i && o.length >= 6 && inRing(r[0], r[1], o) ? 1 : 0), 0));
    const out = new Map();
    rings.forEach((r, i) => { if (depth[i] % 2 === 0) out.set(i, { outer: r, holes: [] }); });
    rings.forEach((r, i) => {
      if (depth[i] % 2 !== 1) return;
      let p = -1;
      rings.forEach((o, j) => { if (j !== i && depth[j] === depth[i] - 1 && inRing(r[0], r[1], o)) p = j; });
      if (out.has(p)) out.get(p).holes.push(r);
    });
    return [...out.values()];
  }

  // One layout item ({ t: 'circ' | 'poly', ... }) into a run's capsule and
  // triangle lists. Mirrors drawItem(): fills are filled (plus an outline of
  // width w when `outline` says the Canvas renderer would stroke one), strokes
  // get at least a 1 px on-screen width.
  // edges: also emit the boundaries of filled areas (EDGE) for the outline modes.
  function emitItem(it, r, outline, ox, oy, ty, edges) {
    if (it.t === 'circ') {
      const x = it.cx - ox, y = it.cy - oy;
      if (it.fill) {
        r.c.push(x, y, x, y, it.r, 0, NO_MIN, ty);
        if (outline && it.w > 0) r.c.push(x, y, x, y, it.w / 2, it.r, NO_MIN | OUTL, ty);
      } else r.c.push(x, y, x, y, (it.w || 0) / 2, it.r, 0, ty);
      return;
    }
    const q = it.pts;
    if (!q || q.length < 4) return;
    if (it.fill) {
      fill(r.t, q, it.holes, ox, oy, ty);
      if (outline && it.w > 0) {
        stroke(r.c, q, !!it.closed, it.w / 2, NO_MIN | OUTL, false, ox, oy, ty);
        if (it.holes) for (const h of it.holes) stroke(r.c, h, true, it.w / 2, NO_MIN | OUTL, false, ox, oy, ty);
      }
      if (edges) { stroke(r.c, q, true, 0, EDGE, false, ox, oy, ty); if (it.holes) for (const h of it.holes) stroke(r.c, h, true, 0, EDGE, false, ox, oy, ty); }
    } else stroke(r.c, q, !!it.closed, (it.w || 0) / 2, 0, false, ox, oy, ty);
  }

  function emitOdb(op, r, ox, oy, edges) {
    const ty = TYPE_INDEX.odb;
    // A standard round pad is a disc: one capsule instance instead of a
    // 24+ sided ring triangulated with earcut (large jobs have ~200k of them).
    if (op.rec === 'P' && /^r[\d.]+$/.test(op.sym || '') && op.rings && op.rings.length === 1) {
      const x = op.x - ox, y = op.y - oy;
      r.c.push(x, y, x, y, op.size / 2, 0, NO_MIN, ty);
      return;
    }
    if (op.rings) {
      for (const isl of islands(op.rings, op.holes)) fill(r.t, isl.outer, isl.holes, ox, oy, ty);
      if (edges) for (const ring of op.rings) stroke(r.c, ring, true, 0, EDGE, false, ox, oy, ty);
    }
    else stroke(r.c, op.pts, false, (op.w || 0) / 2, 0, op.cap === 'square', ox, oy, ty);
  }
  const isFill = it => !!it.rings || (it.t === 'poly' && !!it.fill);

  // A plane surface can be one outline plus tens of thousands of clearance
  // holes (a 22-layer board's ground planes hold ~19k each). Earcut on that
  // polygon is quadratic-ish and takes minutes. For one-island surfaces with
  // many holes, fill the outline and erase the holes instead: round holes
  // (most of them) become one capsule disc each, the rest tiny polygons.
  function roundHole(r) {
    if (!r || r.length < 6) return null;
    let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    for (let k = 0; k < r.length; k += 2) {
      if (r[k] < minx) minx = r[k]; if (r[k] > maxx) maxx = r[k];
      if (r[k + 1] < miny) miny = r[k + 1]; if (r[k + 1] > maxy) maxy = r[k + 1];
    }
    const w = maxx - minx, h = maxy - miny;
    if (!(w > 0) || !(h > 0) || Math.abs(w - h) > Math.max(w, h) * 0.06) return null;
    const R = (w + h) / 4, cx = (minx + maxx) / 2, cy = (miny + maxy) / 2;
    for (let k = 0; k < r.length; k += 2) if (Math.abs(Math.hypot(r[k] - cx, r[k + 1] - cy) - R) > R * 0.07) return null;
    return { cx, cy, R };
  }
  function splitSurfaceOps(ops) {
    let out = null;
    for (let n = 0; n < ops.length; n++) {
      const op = ops[n];
      const splittable = op.rec === 'S' && op.rings && op.holes && op.holes.length === op.rings.length
        && op.rings.length > 24 && op.holes[0] === false && op.holes.filter(h => !h).length === 1;
      if (!splittable) { if (out) out.push(op); continue; }
      if (!out) out = ops.slice(0, n);
      const outer = op.rings[0], rest = [];
      for (let i = 1; i < op.rings.length; i++) rest.push(op.rings[i]);
      out.push(Object.assign({}, op, { rings: [outer], holes: [false] }));
      const hneg = !op.neg, hard = [];
      for (const r of rest) {
        const d = roundHole(r);
        if (d) out.push({ neg: hneg, pts: [d.cx, d.cy, d.cx, d.cy], w: d.R * 2, cap: 'round', rec: 'L' });
        else hard.push(r);
      }
      if (hard.length) out.push({ neg: hneg, rec: op.rec, rings: hard, holes: hard.map(() => false) });
    }
    return out || ops;
  }

  // src: {
  //   layers:  { [layerNum]: item[] }      items in paint order
  //   odb:     { [layerNum]: { ops } } | null   ODB++ copper (ordered, may be negative)
  //   origin:  [x, y]                       subtracted from every coordinate (float32 precision)
  //   outline: it => bool                   whether a filled item also gets its width-w outline
  //   extra:   it => bool                   items left to the Canvas2D pass (text, hatches, dashes)
  //   edges:   bool                         also emit fill boundaries (EDGE) for the outline modes
  // }
  // Returns { origin, caps: Float32Array, tris: Float32Array, layers, odb } where
  //   layers[num] = { lpc, runs: [{ neg, c0, cn, t0, tn }], merged, extras: item[] }
  //   (merged: the runs joined wherever the polarity stays the same, for drawing
  //   when paint order between strokes and fills cannot show: one colour)
  //   odb[num]    = { hasNeg, runs }
  // A run is drawn as its triangles, then its capsules. Runs keep the paint
  // order: a new one starts when the polarity changes (clear polarity erases)
  // or when a fill follows strokes, so nothing is drawn under something that
  // came before it.
  function tessellate(src) {
    const [ox, oy] = src.origin || [0, 0];
    const caps = [], tris = [];
    const out = { origin: [ox, oy], caps: null, tris: null, layers: {}, odb: {} };
    const flush = r => {
      const run = { neg: r.neg, c0: caps.length / STRIDE, cn: r.c.length / STRIDE, t0: tris.length / TSTRIDE, tn: r.t.length / TSTRIDE };
      for (let k = 0; k < r.c.length; k++) caps.push(r.c[k]);
      for (let k = 0; k < r.t.length; k++) tris.push(r.t[k]);
      return run;
    };
    const order = (items, emit) => {
      const runs = [];
      let r = null;
      for (const it of items) {
        const neg = !!it.neg;
        if (!r || r.neg !== neg || (isFill(it) && r.c.length)) { if (r) runs.push(flush(r)); r = { neg, c: [], t: [] }; }
        emit(it, r);
      }
      if (r) runs.push(flush(r));
      return runs.filter(x => x.cn || x.tn);
    };

    for (const num of Object.keys(src.layers)) {
      const list = src.layers[num];
      const lpc = list.some(it => it.neg);
      const extras = [], geo = [];
      // the Canvas renderer skips text on clear-polarity layers
      for (const it of list) { if (src.extra(it)) { if (!(lpc && it.t === 'text')) extras.push(it); } else geo.push(it); }
      const runs = order(geo, (it, r) => emitItem(it, r, src.outline(it), ox, oy, typeOf(it.ot), !!src.edges));
      if (!lpc) for (const r of runs) r.neg = false;
      // runs are contiguous in caps/tris, so neighbours of one polarity join into one range
      const merged = [];
      for (const r of runs) {
        const m = merged[merged.length - 1];
        if (m && m.neg === r.neg) { m.cn = r.c0 + r.cn - m.c0; m.tn = r.t0 + r.tn - m.t0; }
        else merged.push(Object.assign({}, r));
      }
      out.layers[num] = { lpc, runs, merged, extras };
    }
    if (src.odb) for (const num of Object.keys(src.odb)) {
      const ops = splitSurfaceOps(src.odb[num].ops);
      out.odb[num] = { hasNeg: ops.some(op => op.neg), runs: order(ops, (op, r) => emitOdb(op, r, ox, oy, !!src.edges)) };
    }
    out.caps = new Float32Array(caps);
    out.tris = new Float32Array(tris);
    return out;
  }

  // ---------- WebGL2 ----------
  // Each capsule instance is one quad. Its long sides sit exactly at
  // +-halfWidth and the body between the end points is opaque, so
  // multisampling anti-aliases it and abutting strokes (P-CAD paints pours as
  // hundreds of them) merge without seams, as Canvas2D does. Beyond each end
  // the quad extends far enough for the cap: a round cap is shaded from its
  // exact distance field, a square cap is plain geometry. Discs (zero length)
  // and rings are shaded from their distance field on a padded square.
  const CAP_VS = `#version 300 es
layout(location=0) in vec2 corner;
layout(location=1) in vec4 seg;
layout(location=2) in vec4 prm;
uniform vec2 uS, uR, uT, uInv;
uniform float uPpw, uMinHw;
uniform int uMode;
// uPass (outline mode): 0 everything but plain strokes, 1 / 2 plain strokes
// widened / shrunk by half a line, painted then erased so that only the edge
// of their union shows (a polyline's joints merge, as in filled mode)
uniform int uPass;
uniform vec4 uCol[9];
out vec2 vP;
flat out vec4 vSeg;
flat out vec3 vPrm;
flat out vec4 vCol;
void main() {
  vCol = uCol[int(prm.w + 0.5)];
  int f = int(prm.z + 0.5);
  // filled mode hides fill boundaries; the outline modes hide the outlines of fills
  if ((uMode == 0 && (f & 8) != 0) || (uMode != 0 && (f & 16) != 0)) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  bool plain = (f & 28) == 0 && prm.y <= 0.0;
  if (uPass != 0 ? !plain : uMode == 1 && plain) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  // centerline: strokes collapse to their centre line (flashes keep their outline)
  bool centre = (f & 8) != 0 || (uMode == 2 && (f & 4) == 0);
  float hw = centre ? 0.0 : (f & 4) != 0 ? prm.x : max(prm.x, uMinHw), R = prm.y;
  vec2 a = seg.xy, b = seg.zw, d = b - a;
  float L = length(d);
  vec2 u = L > 0.0 ? d / L : vec2(1.0, 0.0), n = vec2(-u.y, u.x);
  // the outline modes shade every edge from the distance field: pad all sides for the line
  float pad = 1.5 / uPpw + (uMode != 0 ? uMinHw : 0.0), capExt = R + hw + pad, body = uMode != 0 ? hw + pad : hw;
  float extA = (f & 1) != 0 ? body : capExt, extB = (f & 2) != 0 ? body : capExt;
  float side = (R > 0.0 || L == 0.0) ? capExt : body;
  vec2 wp = (corner.x < 0.0 ? a - u * extA : b + u * extB) + n * (side * corner.y);
  vP = wp; vSeg = seg; vPrm = vec3(hw, R, prm.z);
  vec2 sp = vec2(wp.x * uS.x + wp.y * uR.x, wp.x * uR.y + wp.y * uS.y) + uT;
  gl_Position = vec4(sp.x * uInv.x - 1.0, 1.0 - sp.y * uInv.y, 0.0, 1.0);
}`;
  const CAP_FS = `#version 300 es
precision highp float;
in vec2 vP;
flat in vec4 vSeg;
flat in vec3 vPrm;
flat in vec4 vCol;
uniform float uPpw, uMinHw;
uniform highp int uMode, uPass; // highp: must match the vertex shader's default
out vec4 o;
void main() {
  if (vCol.a <= 0.0) discard; // object type hidden
  vec4 uColor = vCol;
  vec2 a = vSeg.xy, b = vSeg.zw, d = b - a;
  float L = length(d), hw = vPrm.x, dist;
  vec2 u = L > 0.0 ? d / L : vec2(1.0, 0.0), pa = vP - a;
  int f = int(vPrm.z + 0.5);
  if (uMode != 0) {
    // outline / centerline: a 1 px line along the zero of the shape's signed distance
    float t = dot(pa, u), s = abs(dot(pa, vec2(-u.y, u.x)));
    if (vPrm.y > 0.0) dist = abs(length(pa) - vPrm.y) - hw;
    else if (t < 0.0) dist = (f & 1) != 0 ? max(s - hw, -t - hw) : length(pa) - hw;
    else if (t > L) dist = (f & 2) != 0 ? max(s - hw, t - L - hw) : length(vP - b) - hw;
    else dist = s - hw;
    if (uPass == 2) { float e = clamp(0.5 - (dist + uMinHw) * uPpw, 0.0, 1.0); if (e <= 0.0) discard; o = vec4(e); return; }
    dist = uPass == 1 ? dist - uMinHw : abs(dist) - uMinHw;
  }
  else if (vPrm.y > 0.0) dist = abs(length(pa) - vPrm.y) - hw;
  else {
    float t = dot(pa, u);
    if (t < 0.0) { if ((f & 1) != 0) { o = uColor; return; } dist = length(pa) - hw; }
    else if (t > L) { if ((f & 2) != 0) { o = uColor; return; } dist = length(vP - b) - hw; }
    else { o = uColor; return; }
  }
  float al = clamp(0.5 - dist * uPpw, 0.0, 1.0);
  if (al <= 0.0) discard;
  o = uColor * al;
}`;
  const TRI_VS = `#version 300 es
layout(location=0) in vec3 pos;
uniform vec2 uS, uR, uT, uInv;
uniform vec4 uCol[9];
flat out vec4 vCol;
void main() {
  vCol = uCol[int(pos.z + 0.5)];
  vec2 sp = vec2(pos.x * uS.x + pos.y * uR.x, pos.x * uR.y + pos.y * uS.y) + uT;
  gl_Position = vec4(sp.x * uInv.x - 1.0, 1.0 - sp.y * uInv.y, 0.0, 1.0);
}`;
  const TRI_FS = `#version 300 es
precision highp float;
flat in vec4 vCol;
out vec4 o;
void main() { if (vCol.a <= 0.0) discard; o = vCol; }`;
  const COMP_VS = `#version 300 es
out vec2 uv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  uv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;
  const COMP_FS = `#version 300 es
precision highp float;
in vec2 uv;
uniform sampler2D uTex;
uniform float uA;
out vec4 o;
void main() { o = texture(uTex, uv) * uA; }`;
  // a texture drawn into a device-pixel rectangle (x0, y0, x1, y1), y down
  const QUAD_VS = `#version 300 es
uniform vec4 uRect;
uniform vec2 uInv;
out vec2 uv;
void main() {
  vec2 c = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1));
  vec2 p = mix(uRect.xy, uRect.zw, c);
  uv = vec2(c.x, 1.0 - c.y);
  gl_Position = vec4(p.x * uInv.x - 1.0, 1.0 - p.y * uInv.y, 0.0, 1.0);
}`;

  function create(canvas, onLost) {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, depth: false, stencil: false, premultipliedAlpha: true, preserveDrawingBuffer: false });
    if (!gl) return null;
    canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); if (onLost) onLost(); });

    function program(vs, fs) {
      const p = gl.createProgram();
      for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
        const s = gl.createShader(type);
        gl.shaderSource(s, src); gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('shader: ' + gl.getShaderInfoLog(s));
        gl.attachShader(p, s);
      }
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('link: ' + gl.getProgramInfoLog(p));
      const u = {};
      for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) { const name = gl.getActiveUniform(p, i).name; u[name] = gl.getUniformLocation(p, name); }
      return { p, u };
    }
    const capP = program(CAP_VS, CAP_FS), triP = program(TRI_VS, TRI_FS), compP = program(COMP_VS, COMP_FS), quadP = program(QUAD_VS, COMP_FS);
    const corner = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, corner);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const compVao = gl.createVertexArray();
    const samples = Math.max(1, Math.min(4, gl.getParameter(gl.MAX_SAMPLES) || 1));
    const extraTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, extraTex);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.enable(gl.BLEND);

    let W = 0, H = 0, layerFB = null, modelFB = null, target = null, isolated = false, view = null;
    // cache mode: drawing into a supersampled texture instead of the screen (no MSAA)
    let cacheMode = false, layerC = null, screen = null;
    const maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);

    function plainTarget(old, w, h, mip) {
      if (old && old.w === w && old.h === h) return old;
      if (old) { gl.deleteFramebuffer(old.fb); gl.deleteTexture(old.tex); }
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.NEAREST], [gl.TEXTURE_MAG_FILTER, mip ? gl.LINEAR : gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      const fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      return { fb, tex, w, h };
    }

    function msTarget(old) {
      if (old && old.w === W && old.h === H) return old;
      if (old) { gl.deleteFramebuffer(old.fb); gl.deleteRenderbuffer(old.rb); gl.deleteFramebuffer(old.rf); gl.deleteTexture(old.tex); }
      const fb = gl.createFramebuffer(), rb = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGBA8, W, H);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, rb);
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      const rf = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, rf);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      return { fb, rb, rf, tex, w: W, h: H };
    }
    function bind(fb) { gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.viewport(0, 0, W, H); }
    function resolve(t) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, t.fb);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, t.rf);
      gl.blitFramebuffer(0, 0, W, H, 0, 0, W, H, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    }
    function composite(tex, alpha) {
      gl.useProgram(compP.p);
      gl.bindVertexArray(compVao);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(compP.u.uTex, 0);
      gl.uniform1f(compP.u.uA, alpha);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    // CSS colour -> premultiplied [r, g, b, a] in 0..1, cached.
    const colors = new Map();
    const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    function color(css) {
      let c = colors.get(css);
      if (c) return c;
      probe.canvas.width = probe.canvas.height = 1;
      probe.clearRect(0, 0, 1, 1); probe.fillStyle = '#000'; probe.fillStyle = css; probe.fillRect(0, 0, 1, 1);
      const d = probe.getImageData(0, 0, 1, 1).data, a = d[3] / 255;
      c = [d[0] / 255 * a, d[1] / 255 * a, d[2] / 255 * a, a];
      colors.set(css, c);
      return c;
    }

    function setViewUniforms(p) {
      gl.uniform2f(p.u.uS, view.sx, view.sy);
      gl.uniform2f(p.u.uR, view.rx || 0, view.ry || 0);
      gl.uniform2f(p.u.uT, view.tx, view.ty);
      gl.uniform2f(p.u.uInv, 2 / W, 2 / H);
    }

    return {
      gl,
      color,
      // Upload a tessellate() result; returns the handle draw() and free() take.
      upload(t) {
        const cb = gl.createBuffer(), tb = gl.createBuffer();
        const capVao = gl.createVertexArray();
        gl.bindVertexArray(capVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, corner);
        gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, cb);
        gl.bufferData(gl.ARRAY_BUFFER, t.caps.length ? t.caps : new Float32Array(STRIDE), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(1); gl.vertexAttribDivisor(1, 1);
        gl.enableVertexAttribArray(2); gl.vertexAttribDivisor(2, 1);
        const triVao = gl.createVertexArray();
        gl.bindVertexArray(triVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, tb);
        gl.bufferData(gl.ARRAY_BUFFER, t.tris.length ? t.tris : new Float32Array(TSTRIDE), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
        gl.bindVertexArray(null);
        return { cb, tb, capVao, triVao, bytes: t.caps.byteLength + t.tris.byteLength };
      },
      free(h) {
        if (!h) return;
        gl.deleteBuffer(h.cb); gl.deleteBuffer(h.tb); gl.deleteVertexArray(h.capVao); gl.deleteVertexArray(h.triVao);
      },
      // Start a frame: size the drawing buffer to the 2D canvas and clear to the background.
      frame(w, h, bg) {
        if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
        W = w; H = h; target = null; isolated = false;
        bind(null);
        const c = color(bg);
        gl.clearColor(c[0], c[1], c[2], 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
      },
      // v: { sx, sy, rx, ry, tx, ty } maps tessellated (origin-relative) coordinates
      // to device pixels: px = x * sx + y * rx + tx, py = x * ry + y * sy + ty (rx, ry
      // turn a panel copy; 0 otherwise); ppw = device px per world unit; minHw =
      // the half width a stroke never drops below (world units).
      setView(v) { view = v; },
      // A design drawn below full opacity is assembled offscreen first.
      beginTarget(offscreen) {
        if (offscreen) { modelFB = msTarget(modelFB); target = modelFB; bind(target.fb); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); }
        else { target = null; bind(null); }
      },
      endTarget(alpha) {
        if (!target) return;
        resolve(target);
        const t = target;
        target = null; bind(null);
        composite(t.tex, alpha);
      },
      // Isolated layers are drawn on their own and then composited with an alpha.
      beginLayer(iso) {
        isolated = iso;
        if (iso && cacheMode) { layerC = plainTarget(layerC, W, H, false); bind(layerC.fb); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); }
        else if (iso) { layerFB = msTarget(layerFB); bind(layerFB.fb); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); }
        else bind(target ? target.fb : null);
      },
      endLayer(alpha) {
        if (!isolated) return;
        isolated = false;
        if (cacheMode) { bind(target.fb); composite(layerC.tex, alpha); return; }
        resolve(layerFB);
        bind(target ? target.fb : null);
        composite(layerFB.tex, alpha);
      },
      // Overview cache: a whole design drawn once into a mipmapped texture at
      // twice the screen resolution, then drawn as one quad while panning and
      // zooming nearby. The cost of a frame no longer depends on the design.
      maxTexture: Math.min(4096, maxTex),
      size() { return [W, H]; },
      cacheBegin(c, w, h) {
        c = plainTarget(c, w, h, true);
        screen = { W, H };
        W = w; H = h; cacheMode = true; target = c;
        bind(c.fb); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
        return c;
      },
      cacheEnd(c) {
        gl.bindTexture(gl.TEXTURE_2D, c.tex);
        gl.generateMipmap(gl.TEXTURE_2D);
        cacheMode = false; target = null;
        W = screen.W; H = screen.H;
        bind(null);
      },
      drawCache(c, x0, y0, x1, y1, alpha) {
        gl.useProgram(quadP.p);
        gl.bindVertexArray(compVao);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, c.tex);
        gl.uniform1i(quadP.u.uTex, 0);
        gl.uniform1f(quadP.u.uA, alpha);
        gl.uniform4f(quadP.u.uRect, x0, y0, x1, y1);
        gl.uniform2f(quadP.u.uInv, 2 / W, 2 / H);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      },
      freeCache(c) { if (c) { gl.deleteFramebuffer(c.fb); gl.deleteTexture(c.tex); } },
      // Draw one run of a tessellated layer with a colour table (TYPES order,
      // premultiplied rgba, alpha 0 = hidden). neg erases what the layer holds.
      // view.mode: 0 filled, 1 outline, 2 centerline (setView).
      draw(h, r, colors, neg) {
        if (neg) gl.blendFunc(gl.ZERO, gl.ONE_MINUS_SRC_ALPHA);
        else gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        if (r.tn && !view.mode) { // the outline modes draw fills from their EDGE boundaries
          gl.useProgram(triP.p);
          setViewUniforms(triP);
          gl.uniform4fv(triP.u['uCol[0]'], colors);
          gl.bindVertexArray(h.triVao);
          gl.drawArrays(gl.TRIANGLES, r.t0, r.tn);
        }
        if (r.cn) {
          gl.useProgram(capP.p);
          setViewUniforms(capP);
          gl.uniform1f(capP.u.uPpw, view.ppw);
          gl.uniform1f(capP.u.uMinHw, view.minHw);
          gl.uniform1i(capP.u.uMode, view.mode || 0);
          gl.uniform4fv(capP.u['uCol[0]'], colors);
          gl.bindVertexArray(h.capVao);
          gl.bindBuffer(gl.ARRAY_BUFFER, h.cb);
          gl.vertexAttribPointer(1, 4, gl.FLOAT, false, STRIDE * 4, r.c0 * STRIDE * 4);
          gl.vertexAttribPointer(2, 4, gl.FLOAT, false, STRIDE * 4, r.c0 * STRIDE * 4 + 16);
          // outline mode: plain strokes as the edge of their union (the caller isolates the layer,
          // since the erase pass clears what lies under the strokes), then everything else
          if (view.mode === 1 && !neg) {
            gl.uniform1i(capP.u.uPass, 1);
            gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, r.cn);
            gl.uniform1i(capP.u.uPass, 2);
            gl.blendFunc(gl.ZERO, gl.ONE_MINUS_SRC_ALPHA);
            gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, r.cn);
            gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
          }
          gl.uniform1i(capP.u.uPass, 0);
          gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, r.cn);
        }
        gl.bindVertexArray(null);
      },
      // Composite a 2D canvas of the same size (text, hatches, dashes) at full opacity.
      drawCanvas(c2d) {
        gl.bindTexture(gl.TEXTURE_2D, extraTex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c2d);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        composite(extraTex, 1);
      },
    };
  }

  // Colour table for draw(): f(type) -> premultiplied rgba or null (hidden).
  function colorTable(f) {
    const a = new Float32Array(TYPES.length * 4);
    TYPES.forEach((t, i) => { const c = f(t); if (c) a.set(c, i * 4); });
    return a;
  }

  return { tessellate, islands, create, colorTable, TYPES, STRIDE, TSTRIDE, CAP_SQ_A, CAP_SQ_B, NO_MIN, EDGE, OUTL };
});
