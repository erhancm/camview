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
  // Derived nets carry no component pins and nothing adds to them, so they
  // share one empty Set instead of allocating one per net (1M islands = 1M
  // Sets otherwise). Never mutate this set.
  const EMPTY_PINS = new Set();

  // ---------- copper connectivity ----------
  // A Gerber set without X2 net attributes has no netlist, but the copper says
  // what is connected. Each copper layer is scan-converted into horizontal runs
  // (exact in x, one scanline every `px` mm in y), painting dark objects and
  // erasing clear ones in file order, as a photoplotter would. Runs that
  // overlap on neighbouring scanlines touch; plated holes join the layers they
  // pass through. Every copper object and plated hole then gets the net of the
  // copper it lies in, named Net 1, Net 2, … by size.

  // The x interval [spanLo, spanHi] of a round-capped segment of radius r on
  // the line y (empty when spanLo > spanHi). segPrep() takes the segment and
  // works out what does not depend on y; segSpan(y) then gives one row. Kept in
  // module variables: this runs millions of times on a large board and must
  // not allocate.
  let spanLo = 0, spanHi = 0;
  let sAx = 0, sAy = 0, sBx = 0, sBy = 0, sR = 0, sR2 = 0, sDx = 0, sDy = 0, sLen2 = 0, sNx = 0, sNy = 0;
  let sMode = 0, sNxOk = false, sDxOk = false, sMin = 0, sMax = 0; // mode 0: caps only, 1: slanted body, 2: horizontal body
  function segPrep(ax, ay, bx, by, r) {
    sAx = ax; sAy = ay; sBx = bx; sBy = by; sR = r; sR2 = r * r;
    const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy);
    sDx = dx; sDy = dy; sLen2 = len * len;
    if (len > 1e-12 && Math.abs(dy) > 1e-12) {
      sMode = 1; sNx = -dy / len; sNy = dx / len; // unit normal
      sNxOk = Math.abs(sNx) > 1e-15; sDxOk = Math.abs(dx) > 1e-15;
    } else if (len > 1e-12) { sMode = 2; sMin = Math.min(ax, bx); sMax = Math.max(ax, bx); }
    else sMode = 0;
  }
  function segSpan(y) {
    let lo = Infinity, hi = -Infinity, d = y - sAy;
    if (d * d <= sR2) { const h = Math.sqrt(sR2 - d * d); lo = sAx - h; hi = sAx + h; }
    d = y - sBy;
    if (d * d <= sR2) { const h = Math.sqrt(sR2 - d * d); if (sBx - h < lo) lo = sBx - h; if (sBx + h > hi) hi = sBx + h; }
    const e = y - sAy;
    if (sMode === 1) {
      // The body: points a + t (b - a) + s n with t in [0, 1], |s| <= r. On the
      // line y, the band |s| <= r and the slab 0 <= t <= 1 each give an x range.
      // s(x) = (x - ax) nx + (y - ay) ny; t(x) = ((x - ax) dx + (y - ay) dy) / len^2
      let x0 = -Infinity, x1 = Infinity;
      if (sNxOk) {
        const u = sAx + (-sR - e * sNy) / sNx, v = sAx + (sR - e * sNy) / sNx;
        if (u < v) { x0 = u; x1 = v; } else { x0 = v; x1 = u; }
      } else if (Math.abs(e * sNy) > sR) x1 = -Infinity;
      if (sDxOk) {
        const u = sAx - e * sDy / sDx, v = sAx + (sLen2 - e * sDy) / sDx;
        if (u < v) { if (u > x0) x0 = u; if (v < x1) x1 = v; } else { if (v > x0) x0 = v; if (u < x1) x1 = u; }
      } else { const t = e / sDy; if (t < 0 || t > 1) x1 = -Infinity; }
      if (x0 <= x1) { if (x0 < lo) lo = x0; if (x1 > hi) hi = x1; }
    } else if (sMode === 2 && Math.abs(e) <= sR) { // horizontal
      const h = Math.sqrt(sR2 - e * e);
      if (sMin - h < lo) lo = sMin - h; if (sMax + h > hi) hi = sMax + h;
    }
    spanLo = lo; spanHi = hi;
  }
  // Scratch edge lists for filled polygons (scanItem runs millions of times
  // on a large board, so even a small array per fill is too much garbage).
  let fillY0 = new Float64Array(64), fillY1 = new Float64Array(64);
  let fillX = new Float64Array(64), fillSl = new Float64Array(64);
  let fillBr = new Int32Array(64), fillNext = new Int32Array(64);
  let fillAct = new Int32Array(64), fillXs = new Float64Array(64), fillHead = new Int32Array(64);
  function growFill(n) {
    let m = fillY0.length;
    while (m < n) m *= 2;
    const y0 = new Float64Array(m), y1 = new Float64Array(m), x = new Float64Array(m), sl = new Float64Array(m);
    y0.set(fillY0); y1.set(fillY1); x.set(fillX); sl.set(fillSl);
    fillY0 = y0; fillY1 = y1; fillX = x; fillSl = sl;
    fillBr = new Int32Array(m); fillNext = new Int32Array(m);
    fillAct = new Int32Array(m); fillXs = new Float64Array(m);
  }
  // Calls put(row, lo, hi) for every piece of the object on rows r0..r1
  // (row j lies at y0 + (j + 0.5) * px). grow widens the shape by that much.
  function scanItem(it, y0, px, r0, r1, put, grow = 0) {
    const rowOf = y => y0 + (y + 0.5) * px;
    const rowA = lo => Math.max(r0, Math.ceil((lo - y0) / px - 0.5)), rowZ = hi => Math.min(r1, Math.floor((hi - y0) / px - 0.5));
    if (it.t === 'circ') {
      const ro = it.r + (it.fill ? 0 : (it.w || 0) / 2) + grow, ri = it.fill ? -1 : it.r - (it.w || 0) / 2 - grow;
      const a = rowA(it.cy - ro), b = rowZ(it.cy + ro);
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
      const a = rowA(it.bb[1]), b = rowZ(it.bb[3]);
      if (a <= b) {
        const y1 = rowOf(b), ylo = rowOf(a), holes = it.holes;
        let ne = 0;
        for (let ri = -1; ri < (holes ? holes.length : 0); ri++) {
          const ring = ri < 0 ? p : holes[ri], m = ring.length;
          for (let i = 0; i + 1 < m; i += 2) {
            const j = (i + 2) % m, ya = ring[i + 1], yb = ring[j + 1];
            // an edge wholly above the last row or below the first one crosses none
            if (ya === yb) continue;
            const ylo2 = ya < yb ? ya : yb, yhi2 = ya < yb ? yb : ya;
            if (ylo2 > y1 || yhi2 <= ylo) continue;
            if (ne >= fillY0.length) growFill(ne + 1);
            if (ya < yb) { fillY0[ne] = ya; fillY1[ne] = yb; fillX[ne] = ring[i]; fillSl[ne] = (ring[j] - ring[i]) / (yb - ya); }
            else { fillY0[ne] = yb; fillY1[ne] = ya; fillX[ne] = ring[j]; fillSl[ne] = (ring[i] - ring[j]) / (ya - yb); }
            ne++;
          }
        }
        if (ne) {
          if (ne * (b - a + 1) <= 64) {
            // Few crossings: test every edge on each row; no per-edge sort.
            for (let j = a; j <= b; j++) {
              const y = rowOf(j);
              let nx = 0;
              for (let k = 0; k < ne; k++) {
                if (fillY0[k] > y || fillY1[k] <= y) continue;
                const x = fillX[k] + (y - fillY0[k]) * fillSl[k];
                let i = nx++;
                while (i > 0 && fillXs[i - 1] > x) { fillXs[i] = fillXs[i - 1]; i--; }
                fillXs[i] = x;
              }
              for (let k = 0; k + 1 < nx; k += 2) put(j, fillXs[k] - grow, fillXs[k + 1] + grow);
            }
          } else {
            // Many rows: bucket the edges on the first row they cross, then
            // sweep row by row keeping the active list in x order. Edges of a
            // polygon do not cross, so each row only shifts the list a little;
            // sorting from scratch on every row was quadratic on a big pour.
            const nr = b - a + 1;
            if (fillHead.length < nr) fillHead = new Int32Array(Math.max(64, nr * 2));
            fillHead.fill(-1, 0, nr);
            for (let k = 0; k < ne; k++) {
              const loY = fillY0[k], hiY = fillY1[k];
              let ar = Math.max(a, Math.ceil((loY - y0) / px - 0.5));
              while (ar > a && rowOf(ar - 1) >= loY) ar--;
              while (ar <= b && rowOf(ar) < loY) ar++;
              let br2 = Math.min(b, Math.ceil((hiY - y0) / px - 0.5) - 1);
              while (br2 >= a && rowOf(br2) >= hiY) br2--;
              while (br2 + 1 <= b && rowOf(br2 + 1) < hiY) br2++;
              if (ar > br2) continue;
              fillBr[k] = br2;
              fillNext[k] = fillHead[ar - a];
              fillHead[ar - a] = k;
            }
            let na = 0;
            for (let j = a; j <= b; j++) {
              const y = rowOf(j);
              let m = 0;
              for (let k = 0; k < na; k++) {
                const e = fillAct[k];
                if (fillBr[e] >= j) { fillAct[m] = e; fillXs[m++] = fillX[e] + (y - fillY0[e]) * fillSl[e]; }
              }
              na = m;
              for (let e = fillHead[j - a]; e >= 0; e = fillNext[e]) {
                fillAct[na] = e;
                fillXs[na++] = fillX[e] + (y - fillY0[e]) * fillSl[e];
              }
              for (let k = 1; k < na; k++) {
                const x = fillXs[k], e = fillAct[k];
                let i = k;
                while (i > 0 && fillXs[i - 1] > x) { fillXs[i] = fillXs[i - 1]; fillAct[i] = fillAct[i - 1]; i--; }
                fillXs[i] = x; fillAct[i] = e;
              }
              for (let k = 0; k + 1 < na; k += 2) put(j, fillXs[k] - grow, fillXs[k + 1] + grow);
            }
          }
        }
      }
      if (r <= 0) return;
    }
    if (r <= 0 && !(it.fill && it.closed !== false)) return; // a zero-width draw is no copper
    const seg = (ax, ay, bx, by) => {
      const a = rowA(Math.min(ay, by) - r), b = rowZ(Math.max(ay, by) + r);
      if (a > b) return;
      segPrep(ax, ay, bx, by, r);
      // a vertical body row is [ax - r, ax + r] (what segSpan gives, without the work)
      const vert = sMode === 1 && !sDxOk && sNy === 0;
      for (let j = a; j <= b; j++) {
        const y = rowOf(j);
        if (vert) { const t = (y - ay) / sDy; if (t >= 0 && t <= 1) { put(j, ax - r, ax + r); continue; } }
        segSpan(y); if (spanLo < spanHi) put(j, spanLo, spanHi);
      }
    };
    if (n === 2) seg(p[0], p[1], p[0], p[1]);
    for (let k = 0; k + 3 < n; k += 2) seg(p[k], p[k + 1], p[k + 2], p[k + 3]);
    if ((it.closed || it.fill) && n >= 6) seg(p[n - 2], p[n - 1], p[0], p[1]);
  }
  // A vertical round-capped stroke that can join a sweep of its neighbours:
  // its x when it is one, else NaN.
  function vStrokeX(it) {
    const p = it.pts;
    return it.t !== 'circ' && !it.fill && p && p.length === 4 && p[0] === p[2] && p[1] !== p[3] && it.w > 0 ? p[0] : NaN;
  }
  // Paints a sweep of side-by-side vertical strokes of one width, each touching
  // the last and stepping the same way in x (a hatched pour), as scanItem would
  // paint them one by one, but without visiting every (stroke, row) pair: a row
  // covered by consecutive bodies is one run, opened at the first stroke's
  // outer edge and closed at the last one's, so only rows where the strokes'
  // ends move cost work. Round caps past the body ends are painted per stroke.
  let sweepEdge = new Float64Array(1024);
  function scanStrokes(list, y0, px, r0, r1, put) {
    const r = list[0].w / 2, dir = Math.sign(list[1].pts[0] - list[0].pts[0]);
    const rowOf = j => y0 + (j + 0.5) * px;
    const rowA = lo => Math.max(r0, Math.ceil((lo - y0) / px - 0.5)), rowZ = hi => Math.min(r1, Math.floor((hi - y0) / px - 0.5));
    if (sweepEdge.length < r1 + 1) sweepEdge = new Float64Array(2 * (r1 + 1));
    const edge = sweepEdge;
    let pa = 0, pb = -1, px0 = 0;
    const close = (a, b, x) => { for (let j = a; j <= b; j++) put(j, Math.min(edge[j], x), Math.max(edge[j], x)); };
    for (const it of list) {
      const p = it.pts, x = p[0], ylo = Math.min(p[1], p[3]), yhi = Math.max(p[1], p[3]);
      const a = rowA(ylo), b = rowZ(yhi), open = x - dir * r;
      // rows the last body covered and this one does not end there
      if (pb >= pa) { close(pa, Math.min(pb, a - 1), px0 + dir * r); close(Math.max(pa, b + 1), pb, px0 + dir * r); }
      // rows this body covers and the last did not start here
      for (let j = a; j <= b; j++) if (j < pa || j > pb) edge[j] = open;
      // the caps: rows within r past the body ends
      segPrep(x, p[1], x, p[3], r);
      for (let j = rowA(ylo - r), z = Math.min(a - 1, rowZ(yhi + r)); j <= z; j++) { segSpan(rowOf(j)); if (spanLo < spanHi) put(j, spanLo, spanHi); }
      for (let j = Math.max(b + 1, rowA(ylo - r)), z = rowZ(yhi + r); j <= z; j++) { segSpan(rowOf(j)); if (spanLo < spanHi) put(j, spanLo, spanHi); }
      pa = a; pb = b; px0 = x;
    }
    close(pa, pb, px0 + dir * r);
  }
  // Sorts and merges loose [lo, hi, lo, hi, ...] pieces into disjoint runs.
  // The union of intervals depends only on the sorted starts and the sorted
  // ends, so both are sorted as plain numbers (native, no comparator) and swept.
  let sortLo = new Float64Array(1024), sortHi = new Float64Array(1024);
  function mergeRuns(a) {
    const n = a.length >> 1;
    if (n <= 1) return a;
    if (n > sortLo.length) { sortLo = new Float64Array(2 * n); sortHi = new Float64Array(2 * n); }
    for (let k = 0; k < n; k++) { sortLo[k] = a[2 * k]; sortHi[k] = a[2 * k + 1]; }
    const L = sortLo.subarray(0, n).sort(), H = sortHi.subarray(0, n).sort(), out = [];
    let start = L[0], depth = 0, i = 0, j = 0;
    while (i < n) {
      if (L[i] <= H[j]) { if (depth++ === 0) start = L[i]; i++; }
      else { if (--depth === 0) out.push(start, H[j]); j++; }
    }
    out.push(start, H[n - 1]);
    return out;
  }
  // First run index (k, even) in sorted runs R whose end is >= x.
  function runAt(R, x) {
    let lo = 0, hi = R.length >> 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (R[2 * m + 1] < x) lo = m + 1; else hi = m; }
    return 2 * lo;
  }
  // The union of two sorted lists of disjoint runs (runs that touch join).
  function unionRuns(R, S) {
    if (!R.length) return S;
    if (!S.length) return R;
    const out = [];
    let i = 0, j = 0;
    while (i < R.length || j < S.length) {
      let lo, hi;
      if (j >= S.length || (i < R.length && R[i] <= S[j])) { lo = R[i]; hi = R[i + 1]; i += 2; }
      else { lo = S[j]; hi = S[j + 1]; j += 2; }
      const m = out.length;
      if (m && lo <= out[m - 1]) { if (hi > out[m - 1]) out[m - 1] = hi; } else out.push(lo, hi);
    }
    return out;
  }
  // The runs R less the runs S (both sorted and disjoint), as a clear object
  // erases copper; nothing of zero length is left.
  function subtractRuns(R, S) {
    if (!R.length || !S.length) return R;
    const out = [];
    let s = 0;
    for (let k = 0; k < R.length; k += 2) {
      let lo = R[k];
      const hi = R[k + 1];
      while (s < S.length && S[s + 1] < lo) s += 2;
      for (let t = s; t < S.length && S[t] <= hi && lo < hi; t += 2) {
        if (S[t] > lo) out.push(lo, S[t]);
        if (S[t + 1] > lo) lo = S[t + 1];
      }
      if (lo < hi) out.push(lo, hi);
    }
    return out;
  }

  function deriveNets(model, opts = {}) {
    const copper = Object.values(model.layers).filter(l => l.copper).map(l => l.num);
    if (!copper.length) return null;
    const isCu = new Set(copper.map(String));
    const byL = {};
    for (const it of model.items) if (isCu.has(String(it.L)) && it.t !== 'text' && it.bb) (byL[it.L] || (byL[it.L] = [])).push(it);
    const holes = model.items.filter(it => it.L === 'DRILL' && it.plated !== false && it.bb);
    let cuBB = null;
    for (const L in byL) for (const it of byL[L]) {
      if (it.neg) continue;
      const q = it.bb;
      if (!q || q.length !== 4 || !Number.isFinite(q[0]) || !Number.isFinite(q[1]) || !Number.isFinite(q[2]) || !Number.isFinite(q[3])) continue;
      if (!cuBB) cuBB = [q[0], q[1], q[2], q[3]];
      else { if (q[0] < cuBB[0]) cuBB[0] = q[0]; if (q[1] < cuBB[1]) cuBB[1] = q[1]; if (q[2] > cuBB[2]) cuBB[2] = q[2]; if (q[3] > cuBB[3]) cuBB[3] = q[3]; }
    }
    if (!cuBB) return null;
    // one scanline per 20 µm (well under any fab clearance), coarser only on very tall images
    const px = opts.px || Math.max(0.02, (cuBB[3] - cuBB[1]) / 20000);
    const y0 = cuBB[1] - px, nRows = Math.ceil((cuBB[3] - cuBB[1]) / px) + 2;

    // 1. scan-convert each layer, in paint order
    const layerRows = {}, pourOwn = new Map();
    for (const L of copper) {
      const rows = new Array(nRows);
      for (let j = 0; j < nRows; j++) rows[j] = [];
      // Dark objects in a row of them add up in any order, and so do clear
      // ones: each such batch is gathered per scanline and painted in one go,
      // only a change of polarity (or a very large batch) paints what is held.
      const piece = new Array(nRows), touched = [];
      let held = 0, neg = false, negBB = null;
      // A piece that overlaps the last one held on its row joins it: hatched
      // pours (thousands of side-by-side strokes) then hold one piece a row.
      const put = (j, lo, hi) => {
        if (hi <= lo) return;
        const a = piece[j];
        if (!a) { piece[j] = [lo, hi]; touched.push(j); held += 2; return; }
        const m = a.length;
        if (lo <= a[m - 1] && hi >= a[m - 2]) { if (lo < a[m - 2]) a[m - 2] = lo; if (hi > a[m - 1]) a[m - 1] = hi; }
        else { a.push(lo, hi); held += 2; }
      };
      // Large pours also keep their own copper (less the clears after them), to
      // tell which islands are theirs: not copper drawn back into a clearance.
      const items = byL[L] || [], pours = [], clears = items.some(it => it.neg);
      const paint = () => {
        const hit = neg && negBB ? pours.filter(q => q.it.bb[0] < negBB[2] && q.it.bb[2] > negBB[0] && q.it.bb[1] < negBB[3] && q.it.bb[3] > negBB[1]) : [];
        for (const j of touched) {
          const S = mergeRuns(piece[j]);
          piece[j] = undefined;
          if (!neg) { rows[j] = unionRuns(rows[j], S); continue; }
          rows[j] = subtractRuns(rows[j], S);
          for (const q of hit) { const R = q.rows.get(j); if (R) q.rows.set(j, subtractRuns(R, S)); }
        }
        touched.length = 0; held = 0; negBB = null;
      };
      // Side-by-side vertical strokes (hatched pours) are swept as one.
      const sweep = [];
      let sweepX = 0;
      const flush = () => {
        if (sweep.length > 1) scanStrokes(sweep, y0, px, 0, nRows - 1, put);
        else if (sweep.length) scanItem(sweep[0], y0, px, 0, nRows - 1, put);
        sweep.length = 0;
      };
      for (const it of items) {
        const x = vStrokeX(it);
        if (sweep.length) {
          const f = sweep[0], d = x - sweepX, dir = sweep.length > 1 ? sweepX - sweep[sweep.length - 2].pts[0] : d;
          // a stroke joins when it is like the first, touches the last (centres
          // at most one width apart) and steps the same way
          if (it.w === f.w && !!it.neg === !!f.neg && d !== 0 && Math.abs(d) <= f.w * (1 + 1e-9) && d * dir > 0) {
            sweep.push(it); sweepX = x;
            if (neg) negBB = unionBB([negBB, it.bb]);
            continue;
          }
          flush();
        }
        if (!!it.neg !== neg || held > 4e6) { paint(); neg = !!it.neg; }
        if (neg) negBB = unionBB([negBB, it.bb]);
        if (clears && !neg && it.fill && it.closed !== false && (it.bb[2] - it.bb[0]) * (it.bb[3] - it.bb[1]) > 4) {
          const own = new Map();
          scanItem(it, y0, px, 0, nRows - 1, (j, lo, hi) => { if (hi <= lo) return; const a = own.get(j); if (a) a.push(lo, hi); else own.set(j, [lo, hi]); });
          for (const [j, a] of own) { const S = mergeRuns(a); own.set(j, S); for (let k = 0; k < S.length; k += 2) put(j, S[k], S[k + 1]); }
          pours.push({ it, rows: own }); pourOwn.set(it, own);
        } else if (x === x) { sweep.push(it); sweepX = x; }
        else scanItem(it, y0, px, 0, nRows - 1, put);
      }
      flush();
      paint();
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
      const mid = (a + z) >> 1, piece = [], keep = (_, lo, hi) => piece.push(lo, hi);
      for (let k = 0; k <= z - a; k++) {
        const j = k === 0 ? mid : a + k - 1 < mid ? a + k - 1 : a + k;
        piece.length = 0;
        scanItem(it, y0, px, j, j, keep, grow);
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
    const ownerItems = [], ownerRoots = [], split = [];
    const addOwner = (it, root) => { ownerItems.push(it); ownerRoots.push(root); };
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
        else if (roots.size) addOwner(it, [...roots][0]);
        continue;
      }
      // a zero-width draw covers no copper of its own: take what it lies on
      let r = runsUnder(it, L, 0, true);
      if (!r.length && !(it.w > 0) && !it.fill) r = runsUnder(it, L, px, true);
      if (r.length) addOwner(it, find(r[0]));
    }
    holes.forEach((h, i) => { const root = find(total + i); if (root < total) addOwner(h, root); });
    const islands = split.map(([it, L, roots]) => [it, islandMasks(it, L, roots)]);
    // 5. name them, the largest first
    // Counts and net numbers live in typed arrays indexed by root (run id):
    // a million-island board has a million roots, where Map entries are costly.
    const rootsTotal = total + holes.length;
    const count = new Int32Array(rootsTotal);
    for (let i = 0; i < ownerRoots.length; i++) count[ownerRoots[i]]++;
    for (const [, masks] of islands) for (const root of masks.keys()) { count[root]++; }
    const used = [];
    for (let r = 0; r < rootsTotal; r++) if (count[r]) used.push(r);
    let cMin = Infinity, cMax = -Infinity;
    for (const r of used) { if (count[r] < cMin) cMin = count[r]; if (count[r] > cMax) cMax = count[r]; }
    // equal counts already arrive in root order, which is the tie-break
    if (cMin !== cMax) used.sort((a, b) => count[b] - count[a] || a - b);
    // A map with no prototype stores a million keys noticeably faster (no
    // prototype checks on every insert). Nothing reads nets' prototype.
    let nets = model.nets;
    if (nets && Object.keys(nets).length === 0) model.nets = nets = Object.create(null);
    // A single-object net can share that object's bounding box array and only
    // copy it when another object widens it; 1M islands then skip 1M arrays.
    const sharedBB = new Set();
    const addBB = (n, bb) => {
      if (!bb || bb.length !== 4 || !Number.isFinite(bb[0]) || !Number.isFinite(bb[1]) || !Number.isFinite(bb[2]) || !Number.isFinite(bb[3])) return;
      const b = n.bb;
      if (!b) { n.bb = bb; sharedBB.add(n); return; }
      if (b === bb) return;
      if (sharedBB.has(n)) { sharedBB.delete(n); n.bb = [b[0], b[1], b[2], b[3]]; }
      const u = n.bb;
      if (bb[0] < u[0]) u[0] = bb[0];
      if (bb[1] < u[1]) u[1] = bb[1];
      if (bb[2] > u[2]) u[2] = bb[2];
      if (bb[3] > u[3]) u[3] = bb[3];
    };
    // rootNet: net index + 1 per root; netList: the net records in that order
    const rootNet = new Int32Array(rootsTotal), netList = new Array(used.length);
    for (let k = 0; k < used.length; k++) {
      const root = used[k], name = 'Net ' + (k + 1);
      rootNet[root] = k + 1;
      netList[k] = nets[name] || (nets[name] = { name, pins: EMPTY_PINS, bb: null, derived: true });
    }
    for (let i = 0; i < ownerItems.length; i++) {
      const it = ownerItems[i], n = netList[rootNet[ownerRoots[i]] - 1];
      it.net = n.name; addBB(n, it.bb);
    }
    for (const [it, masks] of islands) {
      it.islands = [...masks].map(([root, rects]) => {
        const bb = [Infinity, Infinity, -Infinity, -Infinity];
        for (let k = 0; k < rects.length; k += 4) { bb[0] = Math.min(bb[0], rects[k]); bb[1] = Math.min(bb[1], rects[k + 1]); bb[2] = Math.max(bb[2], rects[k + 2]); bb[3] = Math.max(bb[3], rects[k + 3]); }
        const n = netList[rootNet[root] - 1];
        addBB(n, bb);
        return { net: n.name, bb, rects: Float64Array.from(rects) };
      });
    }
    model.derivedNets = used.length;
    return { nets: used.length, px, runs: total, rows: opts.keepRows ? layerRows : undefined, y0 };
  }

  // The net assignments deriveNets() made, as compact index arrays. Item
  // indices are stable: the same files built by the same code give the same
  // items in the same order, so a delta can be carried to the page's copy of
  // the model or kept and reapplied the next time those files are opened.
  // Index of a derived net name "Net <n>" (1-based in the name), or -1 when
  // the name is not one or n is past max. Parsed without allocating: on a
  // million-net board this replaces a million-entry name->id Map.
  function derivedNetIndex(name, max) {
    if (typeof name !== 'string' || name.length < 5 || name.length > 12) return -1;
    if (name.charCodeAt(0) !== 78 || name.charCodeAt(1) !== 101 || name.charCodeAt(2) !== 116 || name.charCodeAt(3) !== 32 || name.charCodeAt(4) === 48) return -1;
    let v = 0;
    for (let i = 4; i < name.length; i++) {
      const c = name.charCodeAt(i);
      if (c < 48 || c > 57) return -1;
      v = v * 10 + (c - 48);
      if (v > max) return -1;
    }
    return v >= 1 ? v - 1 : -1;
  }

  function netsDelta(model) {
    const nets = model.nets || {};
    let seq = true, n = 0;
    for (const name in nets) {
      // Derived nets are named Net 1..Net N in insertion order, so their id
      // is the name itself; a board with other net names falls back to a Map.
      if (seq && derivedNetIndex(name, n + 1) !== n) seq = false;
      n++;
    }
    // Compact payload (v2): sequential names are implied by their index (no
    // names array), and bounding boxes go in one flat Float64Array (NaN marks
    // none) instead of n small arrays. This is what gets cloned to the page
    // and stored in IndexedDB, so on a million-net board it is the difference
    // between cloning/storing a million strings and boxes and one buffer.
    const names = seq ? null : new Array(n);
    const bb = new Float64Array(n * 4).fill(NaN);
    let k = 0;
    for (const name in nets) {
      if (names) names[k] = name;
      const q = nets[name].bb, o = k * 4;
      if (q && q.length === 4 && Number.isFinite(q[0]) && Number.isFinite(q[1]) && Number.isFinite(q[2]) && Number.isFinite(q[3])) {
        bb[o] = q[0]; bb[o + 1] = q[1]; bb[o + 2] = q[2]; bb[o + 3] = q[3];
      }
      k++;
    }
    const lookup = seq
      ? name => derivedNetIndex(name, n)
      : (() => {
          const ids = new Map();
          for (let i = 0; i < names.length; i++) ids.set(names[i], i);
          return name => { const id = ids.get(name); return id === undefined ? -1 : id; };
        })();
    const idx = [], netId = [], split = [];
    for (let i = 0; i < model.items.length; i++) {
      const it = model.items[i], id = it.net === undefined ? -1 : lookup(it.net);
      if (id >= 0) { idx.push(i); netId.push(id); }
      if (it.islands) split.push([i, it.islands.map(isl => [lookup(isl.net), isl.bb, isl.rects])]);
    }
    const d = {
      v: 2, seq: seq ? n : 0, bb,
      idx: Int32Array.from(idx), ids: Int32Array.from(netId),
      split, derivedNets: model.derivedNets || n,
    };
    if (names) d.names = names;
    return d;
  }
  function applyNetsDelta(model, d) {
    let nets = model.nets;
    if (!nets) nets = model.nets = {};
    else if (Object.keys(nets).length === 0 && Object.getPrototypeOf(nets) !== null) {
      // Same null-prototype map deriveNets() uses: storing a million keys is
      // noticeably faster without prototype checks.
      nets = model.nets = Object.create(null);
    }
    // v1 deltas carried an explicit names array and per-net bbox arrays; v2
    // implies "Net i+1" names from seq and packs the boxes in one flat buffer.
    const count = d.names ? d.names.length : (d.seq | 0);
    let names = d.names;
    if (!names) {
      names = new Array(count);
      for (let i = 0; i < count; i++) names[i] = 'Net ' + (i + 1);
    }
    const flat = d.bb, boxArray = d.netBB;
    for (let i = 0; i < count; i++) {
      const name = names[i];
      let bb;
      if (flat) {
        const o = i * 4;
        if (!(Number.isNaN(flat[o]) && Number.isNaN(flat[o + 1]) && Number.isNaN(flat[o + 2]) && Number.isNaN(flat[o + 3]))) bb = [flat[o], flat[o + 1], flat[o + 2], flat[o + 3]];
      } else if (boxArray) bb = boxArray[i];
      let n = nets[name];
      if (!n) n = nets[name] = { name, pins: EMPTY_PINS, bb: null, derived: true };
      if (bb) {
        const b = n.bb;
        if (bb.length === 4 && Number.isFinite(bb[0]) && Number.isFinite(bb[1]) && Number.isFinite(bb[2]) && Number.isFinite(bb[3])) {
          if (b && b.length === 4 && Number.isFinite(b[0]) && Number.isFinite(b[1]) && Number.isFinite(b[2]) && Number.isFinite(b[3])) {
            n.bb = [Math.min(b[0], bb[0]), Math.min(b[1], bb[1]), Math.max(b[2], bb[2]), Math.max(b[3], bb[3])];
          } else n.bb = [bb[0], bb[1], bb[2], bb[3]];
        } else n.bb = unionBB([b, bb]);
      }
    }
    for (let k = 0; k < d.idx.length; k++) {
      const it = model.items[d.idx[k]];
      if (it) it.net = names[d.ids[k]];
    }
    for (const [i, list] of d.split || []) {
      const it = model.items[i];
      if (!it) continue;
      it.islands = list.map(([id, bb, rects]) => ({ net: id >= 0 ? names[id] : undefined, bb, rects }));
    }
    model.derivedNets = d.derivedNets;
    model.connectivityPending = false;
    return model;
  }

  return { deriveNets, netsDelta, applyNetsDelta };
});
