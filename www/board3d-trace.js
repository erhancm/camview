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
  // one channel of an RGBA raster, inverted if asked; with `rects` only those
  // [x, y, w, h] rectangles hold pixels and the rest is the fill (0, or 255 when
  // inverted — a raster blanked outside them), so a panel's rails pass reads
  // the rail strips and not the copies beside them.
  function channel(px, W, H, ch, invert, rects) {
    const v = new Uint8Array(W * H);
    if (invert) v.fill(255);
    if (!rects) {
      for (let i = 0, n = W * H; i < n; i++) v[i] = invert ? 255 - px[i * 4 + ch] : px[i * 4 + ch];
      return v;
    }
    for (const [rx, ry, rw, rh] of rects) {
      const x0 = Math.max(0, rx), x1 = Math.min(W, rx + rw), y0 = Math.max(0, ry), y1 = Math.min(H, ry + rh);
      for (let j = y0; j < y1; j++) {
        for (let i = x0, o = j * W + x0, p = (j * W + x0) * 4 + ch; i < x1; i++, o++, p += 4) v[o] = invert ? 255 - px[p] : px[p];
      }
    }
    return v;
  }
  // Several channels of an RGBA raster in one pass over the pixels: the same
  // bytes as channel() for each of `chs` (channel 1, soldermask, inverted),
  // returned as Uint8Arrays in the order of `chs`. One read of the RGBA per
  // pixel instead of one per channel: the 12 M-pixel split walk reads 48 MB
  // once instead of 144 MB in three passes.
  function channels(px, W, H, chs) {
    const n = W * H, out = [];
    if (chs.length === 3 && chs[0] === 0 && chs[1] === 1 && chs[2] === 2) {
      const r = new Uint8Array(n), g = new Uint8Array(n), b = new Uint8Array(n);
      // The RGBA pixels read as 32-bit words (little-endian: r in the low byte)
      // and each output written 4 pixels to a 32-bit word: 4 loads + 3 stores
      // per 4 pixels instead of 12 byte loads + 12 byte stores.
      const le = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
      if (le && n >= 4 && px.buffer && (px.byteOffset & 3) === 0 && px.byteLength >= n * 4) {
        const src = new Uint32Array(px.buffer, px.byteOffset, n);
        const m = n >> 2;
        const r32 = new Uint32Array(r.buffer, 0, m), g32 = new Uint32Array(g.buffer, 0, m), b32 = new Uint32Array(b.buffer, 0, m);
        let k = 0, p = 0;
        for (; k + 1 < m; k += 2, p += 8) {
          let w0 = src[p], w1 = src[p + 1], w2 = src[p + 2], w3 = src[p + 3];
          r32[k] = (w0 & 255) | ((w1 & 255) << 8) | ((w2 & 255) << 16) | ((w3 & 255) << 24);
          g32[k] = ((~w0 >>> 8) & 255) | (((~w1 >>> 8) & 255) << 8) | (((~w2 >>> 8) & 255) << 16) | (((~w3 >>> 8) & 255) << 24);
          b32[k] = ((w0 >>> 16) & 255) | (((w1 >>> 16) & 255) << 8) | (((w2 >>> 16) & 255) << 16) | (((w3 >>> 16) & 255) << 24);
          w0 = src[p + 4]; w1 = src[p + 5]; w2 = src[p + 6]; w3 = src[p + 7];
          r32[k + 1] = (w0 & 255) | ((w1 & 255) << 8) | ((w2 & 255) << 16) | ((w3 & 255) << 24);
          g32[k + 1] = ((~w0 >>> 8) & 255) | (((~w1 >>> 8) & 255) << 8) | (((~w2 >>> 8) & 255) << 16) | (((~w3 >>> 8) & 255) << 24);
          b32[k + 1] = ((w0 >>> 16) & 255) | (((w1 >>> 16) & 255) << 8) | (((w2 >>> 16) & 255) << 16) | (((w3 >>> 16) & 255) << 24);
        }
        if (k < m) {
          const w0 = src[p], w1 = src[p + 1], w2 = src[p + 2], w3 = src[p + 3];
          r32[k] = (w0 & 255) | ((w1 & 255) << 8) | ((w2 & 255) << 16) | ((w3 & 255) << 24);
          g32[k] = ((~w0 >>> 8) & 255) | (((~w1 >>> 8) & 255) << 8) | (((~w2 >>> 8) & 255) << 16) | (((~w3 >>> 8) & 255) << 24);
          b32[k] = ((w0 >>> 16) & 255) | (((w1 >>> 16) & 255) << 8) | (((w2 >>> 16) & 255) << 16) | (((w3 >>> 16) & 255) << 24);
        }
        for (let i = m * 4; i < n; i++) { const p = i * 4; r[i] = px[p]; g[i] = 255 - px[p + 1]; b[i] = px[p + 2]; }
        return [r, g, b];
      }
      for (let i = 0, p = 0; i < n; i++, p += 4) { r[i] = px[p]; g[i] = 255 - px[p + 1]; b[i] = px[p + 2]; }
      return [r, g, b];
    }
    for (let k = 0; k < chs.length; k++) {
      const ch = chs[k], v = new Uint8Array(n), inv = ch === 1;
      for (let i = 0, p = ch; i < n; i++, p += 4) v[i] = inv ? 255 - px[p] : px[p];
      out.push(v);
    }
    return out;
  }
  // One channel of the rail strips (a panel's rails pass): `rects` are the
  // strips [x, y, w, h] inside the raster, `pieces` their RGBA pixels read in
  // the same order ({ data }). The bytes are packed strip after strip — each
  // row rw bytes — so the buffer holds only the strips' pixels: 3.4 MB of a
  // 2779 x 4096 panel's 11.4 MB rail plane. traceChannel rebuilds one row of
  // the raster at a time from that layout (region.packed); the pixels between
  // the rects read as `out` (0, or 255 for an inverted channel).
  function channelStrips(pieces, rects, W, H, ch, invert) {
    let n = 0;
    for (const r of rects) n += r[2] * r[3];
    const v = new Uint8Array(n);
    for (let q = 0, off = 0; q < rects.length; q++) {
      const rw = rects[q][2], rh = rects[q][3], data = pieces[q].data;
      for (let j = 0; j < rh; j++) {
        let o = off + j * rw, s = j * rw * 4 + ch;
        for (let i = 0; i < rw; i++, o++, s += 4) v[o] = invert ? 255 - data[s] : data[s];
      }
      off += rw * rh;
    }
    return v;
  }
  // Edge pairs for the 16 corner states (k bit 3..0 = a, b, c, d inside), in
  // the order the pieces leave the cell. State 5 and 10 depend on the cell's
  // middle; 16 and 17 hold their other variant. -1 ends the list.
  const EA = new Int8Array(18).fill(-1), EB = new Int8Array(18).fill(-1);
  const EC = new Int8Array(18).fill(-1), ED = new Int8Array(18).fill(-1);
  const pair = (k, a, b, c, d) => { EA[k] = a; EB[k] = b; if (c !== undefined) { EC[k] = c; ED[k] = d; } };
  pair(1, 3, 2); pair(14, 3, 2); pair(2, 2, 1); pair(13, 2, 1);
  pair(3, 3, 1); pair(12, 3, 1); pair(4, 0, 1); pair(11, 0, 1);
  pair(6, 0, 2); pair(9, 0, 2); pair(7, 3, 0); pair(8, 3, 0);
  pair(5, 3, 0, 2, 1); pair(10, 0, 1, 3, 2);
  pair(16, 0, 1, 3, 2); pair(17, 3, 0, 2, 1);
  // Oriented pieces: which listed pair needs its ends swapped so the region
  // lies on the left. It only depends on the state (which corners are inside);
  // derived from the corner flags with crossings at cell-edge midpoints.
  const SWAP = new Uint8Array([0,0, 1,0, 1,0, 1,0, 0,0, 1,0, 0,0, 1,0, 0,0, 1,0, 1,0, 1,0, 0,0, 0,0, 0,0, 0,0, 0,1, 0,1]);
  const SE = new Int8Array(36).fill(-1), EE = new Int8Array(36).fill(-1);
  for (let kk = 0; kk < 18; kk++) for (let q = 0; q < 2; q++) {
    const e1 = q ? EC[kk] : EA[kk]; if (e1 < 0) continue;
    const e2 = q ? ED[kk] : EB[kk];
    if (SWAP[kk * 2 + q]) { SE[kk * 2 + q] = e2; EE[kk * 2 + q] = e1; }
    else { SE[kk * 2 + q] = e1; EE[kk * 2 + q] = e2; }
  }
  // interpolation lookup: (127.5 - a)/(b - a) for differing corner values
  const INTERP = new Float64Array(256*256);
  for (let a = 0; a < 256; a++) for (let b = 0; b < 256; b++) {
    INTERP[a*256+b] = (a === b) ? 0 : (127.5 - a)/(b - a);
  }

  function traceChannel(v, W, H, tol, region) {
    // Per piece: x1, y1, x2, y2 (pixels), the index of the piece that follows
    // it, and whether another piece ends where it starts. Typed buffers that
    // double as needed, written by index (no array pushes, and no helper
    // closing over the cell's terms: those would live in a context object and
    // cost a load and a store each, on 500 k cells per channel).
    let cap = 1024, ns = 0;
    let segX = new Float64Array(4 * cap), next = new Int32Array(cap), hasPrev = new Uint8Array(cap);
    // Pieces meet on cell edges: a crossing edge is the end of one piece and
    // the start of the next. A cell's top and left edges were already used by
    // the cells above and to the left, its right and bottom edge are still to
    // come, so the neighbours are found in three row-sized tables of pending
    // pieces instead of a hash of all 2*W*H edge ids: no index pass, no hash
    // probes, and the chain is a pointer chase down `next`.
    // hA: horizontal edges of the current cell row's top, hB: its bottom (becomes
    // the next row's top), vp: its vertical edges. An entry holds the piece that
    // started at the edge (>0, +1) or ended there (<0, -(i+1)); 0 is free.
    let hA = new Int32Array(W), hB = new Int32Array(W), vp = new Int32Array(W + 1);
    let i = 0, j = 0;
    // One row of inside flags, 32 columns to a word: a word whose two rows
    // change nowhere holds no crossing, so most of a large raster is skipped
    // a word at a time instead of a cell at a time (96 % of the cells on a
    // dense board are uniform). Only the cells a word marks are looked at.
    const ww = (W + 31) >> 5, cells = W - 1;
    let rowA = new Uint32Array(ww), rowB = new Uint32Array(ww);
    // region: { rects, out } — every pixel outside `rects` holds `out` (0, or
    // 255 for an inverted channel), so the words those pixels span are filled
    // without reading the raster; only words a rect touches are built from its
    // bytes. The scan then sees the raster a panel's rails pass would have
    // blanked, word for word, without reading the blanked part.
    const tailMask = (W & 31) ? (1 << (W & 31)) - 1 : -1;
    const outWord = region && region.out ? -1 : 0;
    // packed: v holds the region's rects one after the other (channelStrips),
    // each row rw bytes. A raster row is rebuilt into a byte buffer, `out`
    // between the rects, so the cells read four bytes as from a full plane
    // without that plane ever existing.
    const pk = region && region.packed ? region.rects : null;
    const outByte = region && region.out ? 255 : 0;
    const offs = pk ? new Int32Array(pk.length) : null;
    if (pk) for (let q = 0, acc = 0; q < pk.length; q++) { offs[q] = acc; acc += pk[q][2] * pk[q][3]; }
    let byteA = pk ? new Uint8Array(W) : null, byteB = pk ? new Uint8Array(W) : null;
    // Full-plane rows whose byte offset is 4-aligned can take 4 inside bytes at
    // once: the top bit of each of the 4 bytes packs into a nibble.
    const v32 = !region && !(W & 3) && !(v.byteOffset & 3) && new Uint8Array(new Uint32Array([1]).buffer)[0] === 1
      ? new Uint32Array(v.buffer, v.byteOffset, (W * H) >> 2) : null;
    const words = (src, base, w, dst) => {
      const p0 = w << 5, e = Math.min(p0 + 32, W);
      let word = 0;
      for (let p = p0; p < e; p++) word |= (src[base + p] >> 7) << (p - p0);
      dst[w] = word;
    };
    const flags = (row, dst, bytes) => {
      if (!region) {
        if (v32) {
          const r32 = row * (W >> 2), n32 = W >> 2;
          for (let w = 0; w < ww; w++) {
            const p0 = w << 3, e = Math.min(p0 + 8, n32);
            let word = 0;
            for (let q = p0; q < e; q++) {
              const nib = Math.imul((v32[r32 + q] & 0x80808080) >>> 7, 0x01020408) >>> 24;
              word |= nib << ((q - p0) << 2);
            }
            dst[w] = word;
          }
          return;
        }
        const base = row * W;
        for (let w = 0; w < ww; w++) {
          const p0 = w << 5, e = Math.min(p0 + 32, W);
          let word = 0;
          for (let p = p0; p < e; p++) word |= (v[base + p] >> 7) << (p - p0);
          dst[w] = word;
        }
        return;
      }
      dst.fill(outWord);
      if (pk) {
        bytes.fill(outByte);
        for (let q = 0; q < pk.length; q++) {
          const r = pk[q], x = r[0];
          if (row < r[1] || row >= r[1] + r[3]) continue;
          const src = offs[q] + (row - r[1]) * r[2];
          bytes.set(v.subarray(src, src + r[2]), x);
          for (let w = x >> 5, we = (x + r[2] - 1) >> 5; w <= we; w++) words(bytes, 0, w, dst);
        }
        if (W & 31) dst[ww - 1] &= tailMask;
        return;
      }
      const base = row * W;
      for (const q of region.rects) {
        if (row < q[1] || row >= q[1] + q[3]) continue;
        const x0 = Math.max(0, q[0]), x1 = Math.min(W, q[0] + q[2]);
        for (let w = x0 >> 5, we = (x1 - 1) >> 5; w <= we; w++) words(v, base, w, dst);
      }
      if (W & 31) dst[ww - 1] &= tailMask;
    };
    flags(0, rowA, byteA); flags(1, rowB, byteB);
    for (j = 0; j < H - 1; j++) {
      // the bytes a cell reads: the plane itself, or the packed raster's rows
      const RA = pk ? byteA : v, RB = pk ? byteB : v, ro = pk ? 0 : j * W, rn = pk ? 0 : ro + W;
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
          const k = ((x >>> t) & 1) << 3 | ((b1 >>> t) & 1) << 2 | ((c1 >>> t) & 1) << 1 | ((y >>> t) & 1);
          const a = RA[ro + i], b = RA[ro + i + 1], c = RB[rn + i + 1], d = RB[rn + i];
          // the corner flags, and the piece list this state leaves the cell with
          const kk = k === 5 ? ((a + b + c + d) / 4 >= 128 ? 5 : 16) : k === 10 ? ((a + b + c + d) / 4 >= 128 ? 10 : 17) : k;
          if (ns + 2 > cap) {
            let nc = cap; while (ns + 2 > nc) nc *= 2;
            const nx = new Float64Array(4 * nc), nn = new Int32Array(nc), nh = new Uint8Array(nc);
            nx.set(segX); nn.set(next); nh.set(hasPrev); segX = nx; next = nn; hasPrev = nh; cap = nc;
          }
          for (let q = 0; q < 2; q++) {
            const e1 = SE[kk * 2 + q];
            if (e1 < 0) break;
            const e2 = EE[kk * 2 + q];
            // crossings on an edge: 0 top (a-b), 1 right (b-c), 2 bottom (d-c), 3 left (a-d);
            // at 127.5, strictly between two pixels: a crossing never sits on a corner
            let x1, y1, x2, y2;
            if (e1 === 0) { x1 = i + INTERP[a*256+b]; y1 = j; }
            else if (e1 === 1) { x1 = i + 1; y1 = j + INTERP[b*256+c]; }
            else if (e1 === 2) { x1 = i + INTERP[d*256+c]; y1 = j + 1; }
            else { x1 = i; y1 = j + INTERP[a*256+d]; }
            if (e2 === 0) { x2 = i + INTERP[a*256+b]; y2 = j; }
            else if (e2 === 1) { x2 = i + 1; y2 = j + INTERP[b*256+c]; }
            else if (e2 === 2) { x2 = i + INTERP[d*256+c]; y2 = j + 1; }
            else { x2 = i; y2 = j + INTERP[a*256+d]; }
            const p4 = 4 * ns;
            segX[p4] = x1; segX[p4 + 1] = y1; segX[p4 + 2] = x2; segX[p4 + 3] = y2;
            // pick the pending table of an edge: a piece that ends here waits for
            // this start, a piece that started here waits for this end
            let arr, ix;
            if (e1 === 0) { arr = hA; ix = i; } else if (e1 === 1) { arr = vp; ix = i + 1; } else if (e1 === 2) { arr = hB; ix = i; } else { arr = vp; ix = i; }
            const held = arr[ix];
            next[ns] = -1;
            if (held < 0) { const q = -held - 1; next[q] = ns; hasPrev[ns] = 1; arr[ix] = 0; } else arr[ix] = ns + 1;
            if (e2 === 0) { arr = hA; ix = i; } else if (e2 === 1) { arr = vp; ix = i + 1; } else if (e2 === 2) { arr = hB; ix = i; } else { arr = vp; ix = i; }
            const back = arr[ix];
            if (back > 0) { const q = back - 1; next[ns] = q; hasPrev[q] = 1; arr[ix] = 0; } else arr[ix] = -(ns + 1);
            ns++;
          }
        }
      }
      if (j + 2 < H) {
        const t = rowA; rowA = rowB; rowB = t;
        if (pk) { const tb = byteA; byteA = byteB; byteB = tb; }
        flags(j + 2, rowB, byteB);
      }
      // the bottom edges just written become the next row's top edges; the old
      // top table and the vertical one start empty (only edges inside a row or
      // between two rows are ever shared)
      const th = hA; hA = hB; hB = th; hB.fill(0); vp.fill(0);
    }
    // The links are already in `next`: pieces another piece ends at are marked
    // in hasPrev, and the rest of each open outline is walked from its open end.
    const n = ns;
    const used = new Uint8Array(n), chains = [], scratch = { buf: new Float64Array(512), cap: 256 };
    for (let s = 0; s < n; s++) if (!used[s] && !hasPrev[s]) { const c = walkChain(s, true, segX, next, used, tol, scratch); if (c) chains.push(c); }
    for (let s = 0; s < n; s++) if (!used[s]) { const c = walkChain(s, false, segX, next, used, tol, scratch); if (c) chains.push(c); }
    return chains;
  }
  // Walk one outline from piece s0: used[s] marks the pieces taken. The points
  // go to a reusable flat buffer (scratch.buf, grown as needed) rather than a
  // JS array, and the pass is a top-level function: nothing here closes over
  // traceChannel's scope, which would put its terms in a context object and
  // cost a load and a store on every one of a channel's half million pieces.
  function walkChain(s0, open, segX, next, used, tol, scratch) {
    let buf = scratch.buf, cap = scratch.cap, m = 1;
    buf[0] = segX[4 * s0]; buf[1] = segX[4 * s0 + 1];
    let s = s0;
    for (;;) {
      used[s] = 1;
      if (m === cap) { const nc = cap * 2, nb = new Float64Array(2 * nc); nb.set(buf); buf = nb; cap = nc; }
      buf[2 * m] = segX[4 * s + 2]; buf[2 * m + 1] = segX[4 * s + 3]; m++;
      const t = next[s];
      if (t < 0 || used[t]) break;
      s = t;
    }
    scratch.buf = buf; scratch.cap = cap;
    // a walk that comes back to where it started is a loop
    if (open && m > 2) {
      const _dx = buf[0] - buf[2 * m - 2], _dy = buf[1] - buf[2 * m - 1];
      if (_dx * _dx + _dy * _dy < 1e-12) open = false;
    }
    if (!open) m--; // the loop's last point is its first
    const r = simplifyBuf(buf, m, !open, tol, scratch);
    return r.length >= (open ? 4 : 6) ? { pts: r, closed: !open } : null;
  }
  // Douglas-Peucker on a flat [x, y, ...] polyline of n points (a typed buffer
  // or an array); a closed one keeps its two farthest-apart points.
  function simplify(p, closed, tol) { return simplifyBuf(p, p.length / 2, closed, tol); }
  function simplifyBuf(p, n, closed, tol, scratch) {
    if (n < 3) { const o = []; for (let i = 0; i < 2 * n; i++) o.push(p[i]); return o; }
    // Reuse per-chain buffers instead of allocating a keep mask and a stack for
    // every outline: channels with many small loops call this thousands of times.
    const sc = scratch || {};
    if (!sc.keep || sc.keep.length < n) sc.keep = new Uint8Array(Math.max(n, (sc.keep ? sc.keep.length * 2 : 64)));
    const keep = sc.keep;
    keep.fill(0, 0, n);
    if (!sc.stk) sc.stk = new Int32Array(64);
    let stk = sc.stk, sp = 0;
    const ensureStk = (need) => {
      if (need > stk.length) {
        const nl = Math.max(need, stk.length * 2);
        const t = new Int32Array(nl); t.set(stk); stk = t; sc.stk = t;
      }
    };
    keep[0] = 1;
    const tol2 = tol * tol;
    if (closed) {
      let far = 0, fd = -1;
      for (let i = 1; i < n; i++) { const dx = p[2 * i] - p[0], dy = p[2 * i + 1] - p[1]; const d = dx * dx + dy * dy; if (d > fd) { fd = d; far = i; } }
      keep[far] = 1;
      ensureStk(sp + 4); stk[sp++] = 0; stk[sp++] = far; stk[sp++] = far; stk[sp++] = n;
    } else {
      keep[n - 1] = 1;
      ensureStk(2); stk[sp++] = 0; stk[sp++] = n - 1;
    }
    while (sp) {
      const e = stk[--sp], s = stk[--sp];
      const ax = p[2 * s], ay = p[2 * s + 1];
      const ei = e % n;
      const bx = p[2 * ei], by = p[2 * ei + 1];
      const dx = bx - ax, dy = by - ay;
      const l2 = dx * dx + dy * dy;
      let md = -1, mi = -1;
      // from the chord, or from its point when the ends meet (squared distances,
      // so no sqrt / Math.hypot on the hot path; comparison is monotonic)
      for (let i = s + 1; i < e; i++) {
        const px_i = p[2 * i], py_i = p[2 * i + 1];
        let d;
        if (l2 > 1e-18) {
          const cross = (px_i - ax) * dy - (py_i - ay) * dx;
          d = (cross * cross) / l2;
        } else {
          const ddx = px_i - ax, ddy = py_i - ay;
          d = ddx * ddx + ddy * ddy;
        }
        if (d > md) { md = d; mi = i; }
      }
      if (md > tol2) {
        keep[mi] = 1;
        ensureStk(sp + 4); stk[sp++] = s; stk[sp++] = mi; stk[sp++] = mi; stk[sp++] = e;
      }
    }
    const o = [];
    for (let i = 0; i < n; i++) if (keep[i]) o.push(p[2 * i], p[2 * i + 1]);
    if (sc) { sc.keep = keep; sc.stk = stk; }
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
  // The same read from pixel pieces ({ x, y, w, h, data } — each a rectangle of
  // the RGBA raster, its rows packed): a panel's rails pass reads its strips one
  // rectangle at a time and never holds the whole canvas, so pixels outside the
  // pieces are blank (0). The arithmetic is layerState's.
  function layerStatePieces(pieces, W, H) {
    // The scan the pieces were read with before: a corner walks the list. Kept
    // for pieces too many to index (see the table below).
    const scan = (px) => {
      const at = (i, j, c) => {
        for (let p = 0; p < px.length; p++) {
          const q = px[p];
          if (i >= q.x && i < q.x + q.w && j >= q.y && j < q.y + q.h) return q.data[((j - q.y) * q.w + (i - q.x)) * 4 + c];
        }
        return 0;
      };
      return (x, y, skip) => {
        x = Math.min(Math.max(x, 0), W - 1); y = Math.min(Math.max(y, 0), H - 1);
        const i = Math.min(Math.floor(x), W - 2 < 0 ? 0 : W - 2), j = Math.min(Math.floor(y), H - 2 < 0 ? 0 : H - 2), fx = x - i, fy = y - j;
        let k = 0;
        for (let c = 0; c < 3; c++) {
          if (c === skip) continue;
          const v = (at(i, j, c) * (1 - fx) + at(i + 1, j, c) * fx) * (1 - fy) + (at(i, j + 1, c) * (1 - fx) + at(i + 1, j + 1, c) * fx) * fy;
          if (c === 1 ? v <= 127.5 : v >= 127.5) k |= 1 << c;
        }
        return k;
      };
    };
    // Between two pieces' top or bottom edges the same pieces hold the same
    // columns, so each band of rows gets a table of its columns: a corner is
    // then a read of that table, not a walk over every piece. Index 0 in the
    // table is the blank pixel (the zero reader below), so the read has no test.
    const ys = new Set([0, H]);
    let whole = H > 1 && W > 1;
    for (const q of pieces) {
      if (q.x !== (q.x | 0) || q.y !== (q.y | 0) || q.w !== (q.w | 0) || q.h !== (q.h | 0)) whole = false;
      ys.add(Math.min(Math.max(q.y, 0), H)); ys.add(Math.min(Math.max(q.y + q.h, 0), H));
    }
    const edges = [...ys].sort((a, b) => a - b), nb = edges.length - 1;
    if (!whole || !nb || nb * W > 1e6 || pieces.length > 30000) return scan(pieces);
    const Q = [{ x: 0, y: 0, w: 0, h: 0, data: new Uint8Array(W * 4 + 8) }]
      .concat(pieces.map(q => ({ x: q.x, y: q.y, w: q.w, h: q.h, data: q.data })));
    const band = new Int32Array(H), tabs = new Array(nb);
    for (let b = 0; b < nb; b++) {
      const y0 = edges[b], y1 = edges[b + 1], t = new Int32Array(W);
      band.fill(b, y0, y1);
      for (let p = 1; p < Q.length; p++) {
        const q = Q[p];
        if (q.y > y0 || q.y + q.h < y1) continue;
        const x1 = Math.min(W, q.x + q.w);
        for (let i = Math.max(0, q.x); i < x1; i++) if (!t[i]) t[i] = p;
      }
      tabs[b] = t;
    }
    return (x, y, skip) => {
      x = Math.min(Math.max(x, 0), W - 1); y = Math.min(Math.max(y, 0), H - 1);
      const i = Math.min(Math.floor(x), W - 2 < 0 ? 0 : W - 2), j = Math.min(Math.floor(y), H - 2 < 0 ? 0 : H - 2), fx = x - i, fy = y - j;
      const ta = tabs[band[j]], tb = tabs[band[j + 1]];
      const q0 = Q[ta[i]], q1 = Q[ta[i + 1]], q2 = Q[tb[i]], q3 = Q[tb[i + 1]];
      const o0 = ((j - q0.y) * q0.w + i - q0.x) << 2, o1 = ((j - q1.y) * q1.w + i + 1 - q1.x) << 2;
      const o2 = ((j + 1 - q2.y) * q2.w + i - q2.x) << 2, o3 = ((j + 1 - q3.y) * q3.w + i + 1 - q3.x) << 2;
      const d0 = q0.data, d1 = q1.data, d2 = q2.data, d3 = q3.data;
      let k = 0;
      for (let c = 0; c < 3; c++) {
        if (c === skip) continue;
        const v = (d0[o0 + c] * (1 - fx) + d1[o1 + c] * fx) * (1 - fy) + (d2[o2 + c] * (1 - fx) + d3[o3 + c] * fx) * fy;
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
  // foot read them) rather than on it. A non-finite edge is not sampled, and a
  // shared step keeps every sampled point across the outline within MAX_PTS:
  // a huge edge cannot keep the loop running for hours.
  function splitAtLayers(p, closed, state, skip, stepPx = 0.5, off = 0) {
    const n = p.length / 2, ne = closed ? n : n - 1, out = [], MAX_PTS = 1 << 16;
    if (!(stepPx > 0) || !Number.isFinite(stepPx)) stepPx = 0.5;
    let total = 0;
    for (let e = 0; e < ne; e++) {
      const a = 2 * e, b = 2 * ((e + 1) % n), ddx = p[b] - p[a], ddy = p[b + 1] - p[a + 1], l = Math.sqrt(ddx * ddx + ddy * ddy);
      if (Number.isFinite(l)) total = Math.min(Number.MAX_VALUE, total + l);
    }
    const step = Math.max(stepPx, total / MAX_PTS);
    // one reader for every edge: the edges are thousands, a closure each is not
    let ax = 0, ay = 0, bx = 0, by = 0, nx = 0, ny = 0;
    const at = off
      ? t => { const x = ax + (bx - ax) * t, y = ay + (by - ay) * t; return state(x - nx, y - ny, skip) | state(x + nx, y + ny, skip) << 3; }
      : t => state(ax + (bx - ax) * t, ay + (by - ay) * t, skip);
    for (let e = 0; e < ne; e++) {
      ax = p[2 * e]; ay = p[2 * e + 1];
      const b = (e + 1) % n; bx = p[2 * b]; by = p[2 * b + 1];
      out.push(ax, ay);
      const ddx = bx - ax, ddy = by - ay, L = Math.sqrt(ddx * ddx + ddy * ddy);
      if (!Number.isFinite(L)) continue;
      const m = Math.min(MAX_PTS, Math.ceil(L / step));
      if (m < 1) continue;
      nx = L ? -(by - ay) / L * off : 0; ny = L ? (bx - ax) / L * off : 0;
      let t0 = 0, s0 = at(0);
      for (let k = 1; k <= m; k++) {
        const t1 = k / m, s1 = at(t1);
        if (s1 !== s0) {
          let lo = t0, hi = t1;
          // a coarse step can leave a wide bracket: refine until it is a hair, not for 10 rounds only
          for (let it = 0; it < 44 && (hi - lo) * L > 1e-3; it++) {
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
  return { channel, channels, channelStrips, traceChannel, simplify, layerState, layerStatePieces, splitAtLayers };
});
