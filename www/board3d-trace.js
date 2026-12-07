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
    const pt = [0, 0, 0, 0, 0, 0]; // two crossings: x, y, id
    for (let j = 0; j < H - 1; j++) {
      for (let i = 0; i < W - 1; i++) {
        const o = j * W + i, a = v[o], b = v[o + 1], c = v[o + W + 1], d = v[o + W];
        const k = (a >= 128 ? 8 : 0) | (b >= 128 ? 4 : 0) | (c >= 128 ? 2 : 0) | (d >= 128 ? 1 : 0);
        if (k === 0 || k === 15) continue;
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
    // chain: each crossing ends one piece and starts the next
    const n = segId.length / 2, byStart = new Map(), hasPrev = new Uint8Array(n);
    for (let s = 0; s < n; s++) byStart.set(segId[2 * s], s);
    for (let s = 0; s < n; s++) { const t = byStart.get(segId[2 * s + 1]); if (t !== undefined) hasPrev[t] = 1; }
    const used = new Uint8Array(n), chains = [];
    const walk = (s0, open) => {
      const p = [segX[4 * s0], segX[4 * s0 + 1]];
      let s = s0;
      for (;;) {
        used[s] = 1;
        p.push(segX[4 * s + 2], segX[4 * s + 3]);
        const t = byStart.get(segId[2 * s + 1]);
        if (t === undefined || used[t]) break;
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

  return { channel, traceChannel, simplify };
});
