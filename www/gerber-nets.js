/* CAMView — deriveNets: copper connectivity of a built Gerber design.
 *
 * Part of gerber.js, split out by topic: gerber.js re-exports the public API.
 * Loaded as a classic script (window.GerberNets) and via require() in Node. */
(function (root, factory) {
  const req = n => (typeof require === 'function' ? require(n) : null);
  const api = factory(root.GerberUtil || req('./gerber-util.js'));
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.GerberNets = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (GerberUtil) {
  'use strict';
  const { unionBB } = GerberUtil;

  // ---------- copper connectivity ----------
  // A Gerber set without X2 net attributes has no netlist, but the copper says
  // what is connected. Each copper layer is scan-converted into horizontal runs
  // (exact in x, one scanline every `px` mm in y), painting dark objects and
  // erasing clear ones in file order, as a photoplotter would. Runs that
  // overlap on neighbouring scanlines touch; plated holes join the layers they
  // pass through. Every copper object and plated hole then gets the net of the
  // copper it lies in, named Net 1, Net 2, … by size.

  // The x interval [spanLo, spanHi] of a round-capped segment of radius r on
  // the line y (empty when spanLo > spanHi). Kept in two variables: this runs
  // millions of times on a large board and must not allocate.
  let spanLo = 0, spanHi = 0;
  function capsuleSpan(ax, ay, bx, by, r, y) {
    let lo = Infinity, hi = -Infinity, d = y - ay;
    if (d * d <= r * r) { const h = Math.sqrt(r * r - d * d); lo = ax - h; hi = ax + h; }
    d = y - by;
    if (d * d <= r * r) { const h = Math.sqrt(r * r - d * d); if (bx - h < lo) lo = bx - h; if (bx + h > hi) hi = bx + h; }
    const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy);
    if (len > 1e-12 && Math.abs(dy) > 1e-12) {
      // The body: points a + t (b - a) + s n with t in [0, 1], |s| <= r. On the
      // line y, the band |s| <= r and the slab 0 <= t <= 1 each give an x range.
      const nx = -dy / len, ny = dx / len; // unit normal
      // s(x) = (x - ax) nx + (y - ay) ny; t(x) = ((x - ax) dx + (y - ay) dy) / len^2
      let x0 = -Infinity, x1 = Infinity;
      if (Math.abs(nx) > 1e-15) {
        const u = ax + (-r - (y - ay) * ny) / nx, v = ax + (r - (y - ay) * ny) / nx;
        x0 = Math.min(u, v); x1 = Math.max(u, v);
      } else if (Math.abs((y - ay) * ny) > r) x1 = -Infinity;
      if (Math.abs(dx) > 1e-15) {
        const u = ax - (y - ay) * dy / dx, v = ax + (len * len - (y - ay) * dy) / dx;
        x0 = Math.max(x0, Math.min(u, v)); x1 = Math.min(x1, Math.max(u, v));
      } else { const t = (y - ay) / dy; if (t < 0 || t > 1) x1 = -Infinity; }
      if (x0 <= x1) { if (x0 < lo) lo = x0; if (x1 > hi) hi = x1; }
    } else if (len > 1e-12 && Math.abs(y - ay) <= r) { // horizontal
      const h = Math.sqrt(r * r - (y - ay) * (y - ay));
      if (Math.min(ax, bx) - h < lo) lo = Math.min(ax, bx) - h; if (Math.max(ax, bx) + h > hi) hi = Math.max(ax, bx) + h;
    }
    spanLo = lo; spanHi = hi;
  }
  // Calls put(row, lo, hi) for every piece of the object on rows r0..r1
  // (row j lies at y0 + (j + 0.5) * px). grow widens the shape by that much.
  function scanItem(it, y0, px, r0, r1, put, grow = 0) {
    const rowOf = y => y0 + (y + 0.5) * px;
    const rows = (lo, hi) => [Math.max(r0, Math.ceil((lo - y0) / px - 0.5)), Math.min(r1, Math.floor((hi - y0) / px - 0.5))];
    if (it.t === 'circ') {
      const ro = it.r + (it.fill ? 0 : (it.w || 0) / 2) + grow, ri = it.fill ? -1 : it.r - (it.w || 0) / 2 - grow;
      const [a, b] = rows(it.cy - ro, it.cy + ro);
      for (let j = a; j <= b; j++) {
        const d = rowOf(j) - it.cy, ho = Math.sqrt(Math.max(0, ro * ro - d * d));
        if (ri > 0 && d * d < ri * ri) { const hi = Math.sqrt(ri * ri - d * d); put(j, it.cx - ho, it.cx - hi); put(j, it.cx + hi, it.cx + ho); }
        else put(j, it.cx - ho, it.cx + ho);
      }
      return;
    }
    const p = it.pts || [], n = p.length;
    if (n < 2) return;
    const r = (it.w || 0) / 2 + grow;
    if (it.fill && it.closed !== false && n >= 6) {
      // even-odd fill, as the renderers draw it, holes included
      const edges = [];
      for (const ring of [p].concat(it.holes || [])) for (let i = 0, m = ring.length; i + 1 < m; i += 2) {
        const j = (i + 2) % m, ya = ring[i + 1], yb = ring[j + 1];
        if (ya !== yb) edges.push(ya < yb ? [ya, yb, ring[i], (ring[j] - ring[i]) / (yb - ya)] : [yb, ya, ring[j], (ring[i] - ring[j]) / (ya - yb)]);
      }
      edges.sort((e, f) => e[0] - f[0]);
      const [a, b] = rows(it.bb[1], it.bb[3]);
      let next = 0, na = 0;
      const active = [], xs = [];
      for (let j = a; j <= b; j++) {
        const y = rowOf(j);
        while (next < edges.length && edges[next][0] <= y) active[na++] = edges[next++];
        let m = 0;
        for (let k = 0; k < na; k++) if (active[k][1] > y) active[m++] = active[k];
        na = m; xs.length = 0;
        for (let k = 0; k < na; k++) { const e = active[k]; xs.push(e[2] + (y - e[0]) * e[3]); }
        if (xs.length > 2) xs.sort((u, v) => u - v); else if (xs.length === 2 && xs[0] > xs[1]) xs.reverse();
        for (let k = 0; k + 1 < xs.length; k += 2) put(j, xs[k] - grow, xs[k + 1] + grow);
      }
      if (r <= 0) return;
    }
    if (r <= 0 && !(it.fill && it.closed !== false)) return; // a zero-width draw is no copper
    const seg = (ax, ay, bx, by) => {
      const [a, b] = rows(Math.min(ay, by) - r, Math.max(ay, by) + r);
      for (let j = a; j <= b; j++) { capsuleSpan(ax, ay, bx, by, r, rowOf(j)); if (spanLo < spanHi) put(j, spanLo, spanHi); }
    };
    if (n === 2) seg(p[0], p[1], p[0], p[1]);
    for (let k = 0; k + 3 < n; k += 2) seg(p[k], p[k + 1], p[k + 2], p[k + 3]);
    if ((it.closed || it.fill) && n >= 6) seg(p[n - 2], p[n - 1], p[0], p[1]);
  }
  // Sorts and merges loose [lo, hi, lo, hi, ...] pieces into disjoint runs.
  function mergeRuns(a) {
    if (a.length <= 2) return a;
    const idx = [];
    for (let k = 0; k < a.length; k += 2) idx.push(k);
    idx.sort((u, v) => a[u] - a[v]);
    const out = [];
    for (const k of idx) {
      const lo = a[k], hi = a[k + 1], m = out.length;
      if (m && lo <= out[m - 1]) { if (hi > out[m - 1]) out[m - 1] = hi; } else out.push(lo, hi);
    }
    return out;
  }
  // First run index (k, even) in sorted runs R whose end is >= x.
  function runAt(R, x) {
    let lo = 0, hi = R.length >> 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (R[2 * m + 1] < x) lo = m + 1; else hi = m; }
    return 2 * lo;
  }
  // Paints (dark) or erases (clear) the disjoint runs S into the row R; returns the new row.
  function paintRow(R, S, clear) {
    for (let s = 0; s < S.length; s += 2) {
      const lo = S[s], hi = S[s + 1];
      const i = runAt(R, lo);
      let j = i;
      while (j < R.length && R[j] <= hi) j += 2;
      if (clear) {
        if (i === j) continue;
        const left = R[i] < lo, right = R[j - 1] > hi;
        if (left && right) R.splice(i + 1, j - i - 2, lo, hi);
        else if (left) R.splice(i + 1, j - i - 1, lo);
        else if (right) R.splice(i, j - i - 1, hi);
        else R.splice(i, j - i);
      } else if (i === j) R.splice(i, 0, lo, hi);
      else R.splice(i, j - i, Math.min(lo, R[i]), Math.max(hi, R[j - 1]));
    }
    return R;
  }

  function deriveNets(model, opts = {}) {
    const copper = Object.values(model.layers).filter(l => l.copper).map(l => l.num);
    if (!copper.length) return null;
    const isCu = new Set(copper.map(String));
    const byL = {};
    for (const it of model.items) if (isCu.has(String(it.L)) && it.t !== 'text' && it.bb) (byL[it.L] || (byL[it.L] = [])).push(it);
    const holes = model.items.filter(it => it.L === 'DRILL' && it.plated !== false && it.bb);
    const cuBB = unionBB(Object.values(byL).flat().filter(it => !it.neg).map(it => it.bb));
    if (!cuBB) return null;
    // one scanline per 20 µm (well under any fab clearance), coarser only on very tall images
    const px = opts.px || Math.max(0.02, (cuBB[3] - cuBB[1]) / 20000);
    const y0 = cuBB[1] - px, nRows = Math.ceil((cuBB[3] - cuBB[1]) / px) + 2;

    // 1. scan-convert each layer, in paint order
    const layerRows = {}, pourOwn = new Map();
    for (const L of copper) {
      const rows = new Array(nRows);
      for (let j = 0; j < nRows; j++) rows[j] = [];
      const piece = new Array(nRows), touched = [];
      const put = (j, lo, hi) => { if (hi <= lo) return; const a = piece[j]; if (a) a.push(lo, hi); else { piece[j] = [lo, hi]; touched.push(j); } };
      // Large pours also keep their own copper (less the clears after them), to
      // tell which islands are theirs: not copper drawn back into a clearance.
      const pours = [], clears = (byL[L] || []).some(it => it.neg);
      for (const it of byL[L] || []) {
        scanItem(it, y0, px, 0, nRows - 1, put);
        const own = clears && !it.neg && it.fill && it.closed !== false && (it.bb[2] - it.bb[0]) * (it.bb[3] - it.bb[1]) > 4 ? { it, rows: new Map() } : null;
        const hit = it.neg ? pours.filter(q => q.it.bb[0] < it.bb[2] && q.it.bb[2] > it.bb[0] && q.it.bb[1] < it.bb[3] && q.it.bb[3] > it.bb[1]) : [];
        for (const j of touched) {
          const S = mergeRuns(piece[j]);
          paintRow(rows[j], S, !!it.neg);
          if (own) own.rows.set(j, S.slice());
          for (const q of hit) { const R = q.rows.get(j); if (R) paintRow(R, S, true); }
          piece[j] = undefined;
        }
        touched.length = 0;
        if (own) { pours.push(own); pourOwn.set(it, own.rows); }
      }
      // Slivers under half a scanline (where clears meet at a point) are no
      // copper: dropped, so they do not become nets of their own.
      for (let j = 0; j < nRows; j++) {
        const R = rows[j];
        let m = 0;
        for (let k = 0; k < R.length; k += 2) if (R[k + 1] - R[k] >= px / 2) { R[m++] = R[k]; R[m++] = R[k + 1]; }
        R.length = m;
      }
      layerRows[L] = rows;
    }
    // 2. number the runs; runs that overlap on neighbouring rows are one copper island
    const base = {};
    let total = 0;
    for (const L of copper) {
      const b = base[L] = new Int32Array(nRows + 1);
      for (let j = 0; j < nRows; j++) { b[j] = total; total += layerRows[L][j].length >> 1; }
      b[nRows] = total;
    }
    const parent = new Int32Array(total + holes.length);
    for (let i = 0; i < parent.length; i++) parent[i] = i;
    const find = i => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
    const union = (a, b) => { a = find(a); b = find(b); if (a !== b) { if (a < b) parent[b] = a; else parent[a] = b; } };
    // Runs on neighbouring rows touch when they overlap, or nearly do: a thin
    // diagonal strand steps sideways by more than its run length. Within px / 2
    // the copper is under 0.56 px apart, far below any clearance.
    const t = px / 2;
    for (const L of copper) {
      const rows = layerRows[L], b = base[L];
      for (let j = 0; j + 1 < nRows; j++) {
        const A = rows[j], B = rows[j + 1];
        let qs = 0;
        for (let p = 0; p < A.length; p += 2) {
          while (qs < B.length && B[qs + 1] + t <= A[p]) qs += 2;
          for (let q = qs; q < B.length && B[q] < A[p + 1] + t; q += 2) union(b[j] + (p >> 1), b[j + 1] + (q >> 1));
        }
      }
    }
    // The runs (global ids) a shape, widened by grow, overlaps on layer L.
    const runsUnder = (it, L, grow, first) => {
      const rows = layerRows[L], b = base[L], out = [];
      const bb = it.bb, a = Math.max(0, Math.ceil((bb[1] - grow - y0) / px - 0.5)), z = Math.min(nRows - 1, Math.floor((bb[3] + grow - y0) / px - 0.5));
      if (a > z) return out;
      // middle row first: an object is nearly always found there
      const order = [(a + z) >> 1];
      for (let j = a; j <= z; j++) if (j !== order[0]) order.push(j);
      const piece = [];
      for (const j of order) {
        piece.length = 0;
        scanItem(it, y0, px, j, j, (_, lo, hi) => piece.push(lo, hi), grow);
        const R = rows[j];
        for (let s = 0; s < piece.length; s += 2) {
          for (let k = runAt(R, piece[s]); k < R.length && R[k] < piece[s + 1]; k += 2) {
            if (R[k + 1] > piece[s]) { out.push(b[j] + (k >> 1)); if (first) return out; }
          }
        }
      }
      return out;
    };
    // The islands of one pour as rectangles [x0, y0, x1, y1, ...] per root, from
    // the runs: each covers its runs within px / 4 in x and reaches px past its
    // end rows, so it covers the island without reaching across a clearance.
    const islandMasks = (it, L, roots) => {
      const rows = layerRows[L], b = base[L], bb = it.bb, d = px / 4, out = new Map(), prev = new Map();
      for (const r of roots) { out.set(r, []); prev.set(r, []); }
      const close = (r, q) => out.get(r).push(Math.max(q.lx0, bb[0]) - px / 2, y0 + (q.j0 + 0.5) * px - px, Math.min(q.hx1, bb[2]) + px / 2, y0 + (q.j1 + 0.5) * px + px);
      const a = Math.max(0, Math.ceil((bb[1] - y0) / px - 0.5)), z = Math.min(nRows - 1, Math.floor((bb[3] - y0) / px - 0.5));
      for (let j = a; j <= z + 1; j++) {
        const cur = new Map(), R = j <= z ? rows[j] : [];
        for (let k = 0; k < R.length; k += 2) {
          const x0 = R[k], x1 = R[k + 1];
          if (x1 < bb[0] || x0 > bb[2]) continue;
          const r = find(b[j] + (k >> 1));
          if (!roots.has(r)) continue;
          const P = prev.get(r);
          let q = null;
          for (const o of P) if (!o.used && Math.max(o.hx0, x0) - Math.min(o.lx0, x0) <= d && Math.max(o.hx1, x1) - Math.min(o.lx1, x1) <= d) { q = o; break; }
          if (q) { q.used = true; q.lx0 = Math.min(q.lx0, x0); q.hx0 = Math.max(q.hx0, x0); q.lx1 = Math.min(q.lx1, x1); q.hx1 = Math.max(q.hx1, x1); q.j1 = j; }
          else q = { lx0: x0, hx0: x0, lx1: x1, hx1: x1, j0: j, j1: j };
          (cur.get(r) || cur.set(r, []).get(r)).push(q);
        }
        for (const [r, P] of prev) { for (const o of P) if (!o.used) close(r, o); const C = cur.get(r) || []; for (const o of C) o.used = false; prev.set(r, C); }
      }
      return out;
    };
    // 3. plated holes join every layer whose copper touches the barrel
    holes.forEach((h, i) => { for (const L of copper) for (const r of runsUnder(h, L, px, false)) union(total + i, r); });
    // 4. each object takes the island it lies in. A pour that clear objects cut
    // into several islands (a split plane) gets them all, each with a mask.
    const owner = new Map(), split = [];
    for (const L of copper) for (const it of byL[L] || []) {
      if (it.neg) continue;
      const own = pourOwn.get(it);
      if (own) {
        // the islands this pour's own copper lies in
        const rows = layerRows[L], b = base[L], roots = new Set();
        for (const [j, S] of own) {
          const R = rows[j];
          for (let s = 0; s < S.length; s += 2) for (let k = runAt(R, S[s]); k < R.length && R[k] < S[s + 1]; k += 2) if (R[k + 1] > S[s]) roots.add(find(b[j] + (k >> 1)));
        }
        if (roots.size > 1) split.push([it, L, roots]);
        else if (roots.size) owner.set(it, [...roots][0]);
        continue;
      }
      // a zero-width draw covers no copper of its own: take what it lies on
      let r = runsUnder(it, L, 0, true);
      if (!r.length && !(it.w > 0) && !it.fill) r = runsUnder(it, L, px, true);
      if (r.length) owner.set(it, find(r[0]));
    }
    holes.forEach((h, i) => { const root = find(total + i); if (root < total) owner.set(h, root); });
    const islands = split.map(([it, L, roots]) => [it, islandMasks(it, L, roots)]);
    // 5. name them, the largest first
    const count = new Map();
    for (const root of owner.values()) count.set(root, (count.get(root) || 0) + 1);
    for (const [, masks] of islands) for (const root of masks.keys()) count.set(root, (count.get(root) || 0) + 1);
    const names = new Map();
    [...count.keys()].sort((a, b) => count.get(b) - count.get(a) || a - b).forEach((root, k) => names.set(root, 'Net ' + (k + 1)));
    const nets = model.nets;
    const addNet = (name, bb) => { const n = nets[name] || (nets[name] = { name, pins: new Set(), bb: null, derived: true }); n.bb = unionBB([n.bb, bb]); };
    for (const [it, root] of owner) { it.net = names.get(root); addNet(it.net, it.bb); }
    for (const [it, masks] of islands) {
      it.islands = [...masks].map(([root, rects]) => {
        const bb = [Infinity, Infinity, -Infinity, -Infinity];
        for (let k = 0; k < rects.length; k += 4) { bb[0] = Math.min(bb[0], rects[k]); bb[1] = Math.min(bb[1], rects[k + 1]); bb[2] = Math.max(bb[2], rects[k + 2]); bb[3] = Math.max(bb[3], rects[k + 3]); }
        addNet(names.get(root), bb);
        return { net: names.get(root), bb, rects: Float64Array.from(rects) };
      });
    }
    model.derivedNets = names.size;
    return { nets: names.size, px, runs: total, rows: opts.keepRows ? layerRows : undefined, y0 };
  }

  // The net assignments deriveNets() made, as compact index arrays. Item
  // indices are stable: the same files built by the same code give the same
  // items in the same order, so a delta can be carried to the page's copy of
  // the model or kept and reapplied the next time those files are opened.
  function netsDelta(model) {
    const names = [], ids = new Map(), netBB = [];
    for (const [name, net] of Object.entries(model.nets || {})) {
      ids.set(name, names.length);
      names.push(name);
      netBB.push(net.bb || null);
    }
    const idx = [], netId = [], split = [];
    for (let i = 0; i < model.items.length; i++) {
      const it = model.items[i], id = it.net === undefined ? undefined : ids.get(it.net);
      if (id !== undefined) { idx.push(i); netId.push(id); }
      if (it.islands) split.push([i, it.islands.map(isl => [ids.has(isl.net) ? ids.get(isl.net) : -1, isl.bb, isl.rects])]);
    }
    return {
      names, netBB,
      idx: Int32Array.from(idx), ids: Int32Array.from(netId),
      split, derivedNets: model.derivedNets || names.length,
    };
  }
  function applyNetsDelta(model, d) {
    const nets = model.nets || (model.nets = {});
    for (let i = 0; i < d.names.length; i++) {
      const name = d.names[i], n = nets[name] || (nets[name] = { name, pins: new Set(), bb: null, derived: true });
      if (d.netBB[i]) n.bb = unionBB([n.bb, d.netBB[i]]);
    }
    for (let k = 0; k < d.idx.length; k++) {
      const it = model.items[d.idx[k]];
      if (it) it.net = d.names[d.ids[k]];
    }
    for (const [i, list] of d.split || []) {
      const it = model.items[i];
      if (!it) continue;
      it.islands = list.map(([id, bb, rects]) => ({ net: id >= 0 ? d.names[id] : undefined, bb, rects }));
    }
    model.derivedNets = d.derivedNets;
    model.connectivityPending = false;
    return model;
  }

  return { deriveNets, netsDelta, applyNetsDelta };
});
