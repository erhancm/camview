// Outlines of the layer rasters for the 3D view's walls (board3d.js), used
// on the page and in board3d-trace-worker.js.
//
// traceChannel(v, W, H, tol) takes one channel (bytes, W x H, a value of 128 or
// more is inside) and returns its outlines by marching squares between pixel
// centres, with the crossings interpolated: each piece is turned so the region
// lies on its left (in board coordinates, y up), and the pieces are chained
// across cells into polylines { pts: [x, y, ...] in pixels, closed }: closed
// loops, or open where they leave the raster. Polylines are simplified by
// Douglas-Peucker within tol pixels.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Board3DTrace = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  // one channel of an RGBA raster, inverted if asked
  function channel(px, W, H, ch, invert) {
    const v = new Uint8Array(W * H);
    for (let i = 0, n = W * H; i < n; i++) v[i] = invert ? 255 - px[i * 4 + ch] : px[i * 4 + ch];
    return v;
  }
  function traceChannel(v, W, H, tol) {
    const segX = [], segId = []; // per piece: x1, y1, x2, y2 (pixels) and the two cell-edge ids
    const pt = new Float64Array(6); // two crossings: x, y, id
    // the cell's terms, kept in one scope so the two helpers below are made
    // once per trace, not once per cell (13 M cells on a large board)
    let i = 0, j = 0, o = 0, a = 0, b = 0, c = 0, d = 0, k = 0;
    // crossing on an edge: 0 top (a-b), 1 right (b-c), 2 bottom (d-c), 3 left (a-d)
    const at = (e, q) => {
      let x, y, id;
      // at 127.5, strictly between two pixels: a crossing never sits on a corner
      if (e === 0) { x = i + (127.5 - a) / (b - a); y = j; id = 2 * o; }
      else if (e === 1) { x = i + 1; y = j + (127.5 - b) / (c - b); id = 2 * (o + 1) + 1; }
      else if (e === 2) { x = i + (127.5 - d) / (c - d); y = j + 1; id = 2 * (o + W); }
      else { x = i; y = j + (127.5 - a) / (d - a); id = 2 * o + 1; }
      pt[q] = x; pt[q + 1] = y; pt[q + 2] = id;
    };
    const seg = (e1, e2) => {
      at(e1, 0); at(e2, 3);
      // towards the inside at the middle, from the corners' inside flags (raw
      // values can cancel out, and a piece facing the wrong way breaks its chain)
      const u = (pt[0] + pt[3]) / 2 - i, w = (pt[1] + pt[4]) / 2 - j;
      const A = k >> 3 & 1, B = k >> 2 & 1, C = k >> 1 & 1, D = k & 1;
      const gx = (B - A) * (1 - w) + (C - D) * w, gy = (D - A) * (1 - u) + (C - B) * u;
      const dx = pt[3] - pt[0], dy = pt[4] - pt[1];
      // in board mm (y up) the region must lie on the left
      if (gy * dx - gx * dy > 0) { segX.push(pt[3], pt[4], pt[0], pt[1]); segId.push(pt[5], pt[2]); }
      else { segX.push(pt[0], pt[1], pt[3], pt[4]); segId.push(pt[2], pt[5]); }
    };
    // One row of inside flags, 32 columns to a word: a word whose two rows
    // change nowhere holds no crossing, so most of a large raster is skipped
    // a word at a time instead of a cell at a time (96 % of the cells on a
    // dense board are uniform). Only the cells a word marks are looked at.
    const ww = (W + 31) >> 5, cells = W - 1;
    let rowA = new Uint32Array(ww), rowB = new Uint32Array(ww);
    const flags = (row, dst) => {
      const base = row * W;
      for (let w = 0; w < ww; w++) {
        const p0 = w << 5, e = Math.min(p0 + 32, W);
        let word = 0;
        for (let p = p0; p < e; p++) word |= (v[base + p] >> 7) << (p - p0);
        dst[w] = word;
      }
    };
    flags(0, rowA); flags(1, rowB);
    for (j = 0; j < H - 1; j++) {
      for (let w = 0; w < ww; w++) {
        const x = rowA[w], y = rowB[w];
        const nx = w + 1 < ww ? rowA[w + 1] : 0, ny = w + 1 < ww ? rowB[w + 1] : 0;
        // b and c reach one column past the word: bit 31 is the next word's first
        const b1 = (x >>> 1) | ((nx & 1) << 31), c1 = (y >>> 1) | ((ny & 1) << 31);
        let mask = (x ^ b1) | (b1 ^ c1) | (c1 ^ y); // cells whose four corners differ
        const p0 = w << 5, left = cells - p0;
        if (left < 32) mask &= left <= 0 ? 0 : (1 << left) - 1; // no cells past the last column
        while (mask) {
          const t = 31 - Math.clz32(mask & -mask);
          mask &= mask - 1;
          i = p0 + t;
          k = ((x >>> t) & 1) << 3 | ((b1 >>> t) & 1) << 2 | ((c1 >>> t) & 1) << 1 | ((y >>> t) & 1);
          o = j * W + i;
          a = v[o]; b = v[o + 1]; c = v[o + W + 1]; d = v[o + W];
          const mid = (a + b + c + d) / 4 >= 128;
          switch (k) {
            case 1: case 14: seg(3, 2); break;
            case 2: case 13: seg(2, 1); break;
            case 3: case 12: seg(3, 1); break;
            case 4: case 11: seg(0, 1); break;
            case 6: case 9: seg(0, 2); break;
            case 7: case 8: seg(3, 0); break;
            case 5: if (mid) { seg(3, 0); seg(2, 1); } else { seg(0, 1); seg(3, 2); } break;
            case 10: if (mid) { seg(0, 1); seg(3, 2); } else { seg(3, 0); seg(2, 1); } break;
          }
        }
      }
      if (j + 2 < H) {
        const t = rowA; rowA = rowB; rowB = t;
        flags(j + 2, rowB);
      }
    }
    // chain: each crossing ends one piece and starts the next. The edge ids are
    // integers below 2*W*H, so an open-addressed table of the pieces' first
    // edges is cheaper than a Map of every id: a lookup is array reads, not
    // hash-object traffic (the table stays under half full).
    const n = segId.length / 2;
    let cap = 4, bits = 2;
    while (cap < n * 2) { cap <<= 1; bits++; }
    const hKey = new Int32Array(cap), hVal = new Int32Array(cap);
    for (let s = 0; s < cap; s++) hKey[s] = -1;
    const slot = id => Math.imul(id, 0x9e3779b1) >>> (32 - bits);
    for (let s = 0; s < n; s++) {
      const id = segId[2 * s];
      let h = slot(id);
      while (hKey[h] !== -1 && hKey[h] !== id) h = (h + 1) & (cap - 1);
      hKey[h] = id; hVal[h] = s;
    }
    const byStart = id => {
      let h = slot(id);
      for (;;) {
        if (hKey[h] === id) return hVal[h];
        if (hKey[h] === -1) return -1;
        h = (h + 1) & (cap - 1);
      }
    };
    const hasPrev = new Uint8Array(n);
    for (let s = 0; s < n; s++) { const t = byStart(segId[2 * s + 1]); if (t >= 0) hasPrev[t] = 1; }
    const used = new Uint8Array(n), chains = [];
    const walk = (s0, open) => {
      const p = [segX[4 * s0], segX[4 * s0 + 1]];
      let s = s0;
      for (;;) {
        used[s] = 1;
        p.push(segX[4 * s + 2], segX[4 * s + 3]);
        const t = byStart(segId[2 * s + 1]);
        if (t < 0 || used[t]) break;
        s = t;
      }
      // a walk that comes back to where it started is a loop
      if (open && p.length > 4 && Math.hypot(p[0] - p[p.length - 2], p[1] - p[p.length - 1]) < 1e-6) open = false;
      if (!open) p.length -= 2; // the loop's last point is its first
      const r = simplify(p, !open, tol);
      if (r.length >= (open ? 4 : 6)) chains.push({ pts: r, closed: !open });
    };
    for (let s = 0; s < n; s++) if (!used[s] && !hasPrev[s]) walk(s, true);
    for (let s = 0; s < n; s++) if (!used[s]) walk(s, false);
    return chains;
  }
  // Douglas-Peucker on a flat [x, y, ...] polyline; a closed one keeps its two farthest-apart points.
  function simplify(p, closed, tol) {
    const n = p.length / 2;
    if (n < 3) return p;
    const keep = new Uint8Array(n);
    const run = (i0, i1) => {
      const st = [[i0, i1]];
      while (st.length) {
        const [s, e] = st.pop();
        const ax = p[2 * s], ay = p[2 * s + 1], bx = p[2 * (e % n)], by = p[2 * (e % n) + 1], dx = bx - ax, dy = by - ay, l = Math.hypot(dx, dy);
        let md = -1, mi = -1;
        // from the chord, or from its point when the ends meet
        for (let i = s + 1; i < e; i++) { const d = l > 1e-9 ? Math.abs((p[2 * i] - ax) * dy - (p[2 * i + 1] - ay) * dx) / l : Math.hypot(p[2 * i] - ax, p[2 * i + 1] - ay); if (d > md) { md = d; mi = i; } }
        if (md > tol) { keep[mi] = 1; st.push([s, mi], [mi, e]); }
      }
    };
    keep[0] = 1;
    if (closed) {
      let far = 0, fd = -1;
      for (let i = 1; i < n; i++) { const d = (p[2 * i] - p[0]) ** 2 + (p[2 * i + 1] - p[1]) ** 2; if (d > fd) { fd = d; far = i; } }
      keep[far] = 1; run(0, far); run(far, n);
    } else { keep[n - 1] = 1; run(0, n - 1); }
    const o = [];
    for (let i = 0; i < n; i++) if (keep[i]) o.push(p[2 * i], p[2 * i + 1]);
    return o;
  }

  // What the layers other than `skip` (0 copper, 1 coat, 2 ink) put at a point
  // (pixels, centres at integers) of an RGBA raster, read as the GPU reads
  // the texture: bilinear, present from half. Copper is red, the coat is where
  // green (mask openings) is not, ink is blue. A bit per layer.
  function layerState(px, W, H) {
    return (x, y, skip) => {
      x = Math.min(Math.max(x, 0), W - 1); y = Math.min(Math.max(y, 0), H - 1);
      const i = Math.min(Math.floor(x), W - 2 < 0 ? 0 : W - 2), j = Math.min(Math.floor(y), H - 2 < 0 ? 0 : H - 2), fx = x - i, fy = y - j;
      const o = (j * W + i) * 4, oR = o + 4, oD = o + W * 4, oDR = oD + 4;
      let k = 0;
      for (let c = 0; c < 3; c++) {
        if (c === skip) continue;
        const v = (px[o + c] * (1 - fx) + px[oR + c] * fx) * (1 - fy) + (px[oD + c] * (1 - fx) + px[oDR + c] * fx) * fy;
        if (c === 1 ? v <= 127.5 : v >= 127.5) k |= 1 << c;
      }
      return k;
    };
  }
  // A wall stands on the layers other than its own, read at its vertices: where
  // those change along an edge (a trace running into a mask opening), the edge
  // gets a pair of vertices a hair either side of the change, so the wall steps
  // there instead of sloping from one end to the other. Read every `stepPx`;
  // with `off`, `off` pixels either side of the edge (where the wall's top and
  // foot read them) rather than on it.
  function splitAtLayers(p, closed, state, skip, stepPx = 0.5, off = 0) {
    const n = p.length / 2, ne = closed ? n : n - 1, out = [];
    for (let e = 0; e < ne; e++) {
      const ax = p[2 * e], ay = p[2 * e + 1], b = (e + 1) % n, bx = p[2 * b], by = p[2 * b + 1];
      out.push(ax, ay);
      const L = Math.hypot(bx - ax, by - ay), m = Math.ceil(L / stepPx);
      if (m < 1) continue;
      const nx = L ? -(by - ay) / L * off : 0, ny = L ? (bx - ax) / L * off : 0;
      const at = t => { const x = ax + (bx - ax) * t, y = ay + (by - ay) * t; return off ? state(x - nx, y - ny, skip) | state(x + nx, y + ny, skip) << 3 : state(x, y, skip); };
      let t0 = 0, s0 = at(0);
      for (let k = 1; k <= m; k++) {
        const t1 = k / m, s1 = at(t1);
        if (s1 !== s0) {
          let lo = t0, hi = t1;
          for (let it = 0; it < 10 && (hi - lo) * L > 1e-3; it++) {
            const mid = (lo + hi) / 2;
            if (at(mid) === s0) lo = mid; else hi = mid;
          }
          // a tenth of a pixel apart: the GPU's filtering rounds its weights
          lo = Math.max(lo - 0.05 / L, t0 > 0 ? t0 : 0); hi = Math.min(hi + 0.05 / L, t1);
          if (lo > 0) out.push(ax + (bx - ax) * lo, ay + (by - ay) * lo);
          if (hi < 1) out.push(ax + (bx - ax) * hi, ay + (by - ay) * hi);
          s0 = s1;
        }
        t0 = t1;
      }
    }
    if (!closed) out.push(p[2 * (n - 1)], p[2 * (n - 1) + 1]);
    return out;
  }
  return { channel, traceChannel, simplify, layerState, splitAtLayers };
});
