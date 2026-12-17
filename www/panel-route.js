/* CAMView — routed separation: router paths between copies, gaps, edits, checks.
 *
 * Part of panel.js, split out by topic: panel.js re-exports the public API.
 * Loaded as a classic script (window.PanelRoute) and via require() in Node. */
(function (root, factory) {
  const req = n => (typeof require === 'function' ? require(n) : null);
  const api = factory(
    root.PanelProfiles || req('./panel-profiles.js'),
    root.PanelMill || req('./panel-mill.js'),
    root.PanelGeom || req('./panel-geom.js'),
    root.PanelVcut || req('./panel-vcut.js'),
    root.PanelTabs || req('./panel-tabs.js')
  );
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PanelRoute = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (PP, PM, PanelGeom, PanelVcut, PanelTabs) {
  'use strict';
  const { apply, copyDist, hitKey, invert, mapBB, normalize, num, primDist } = PanelGeom;
  const { EPS, fmt } = PanelVcut;
  const { boardGeom } = PanelTabs;
  // Per-copy board geometry: mixed members each have their own outline/drills.
  const geomAt = (P, board, i) => {
    if (board && Array.isArray(board.loops)) return board;
    const b = P.boards[i];
    if (P.memberBoards) return boardGeom(P, P.memberBoards[b.member]);
    if (P.members && board && b && b.member != null) {
      const d = board[P.members[b.member].design];
      if (d) return boardGeom(P, d);
    }
    return boardGeom(P, board);
  };

  // Router bit in effect: the settings, else the profile's routing width.
  // overrun: how far an automatic slot runs on past the end of its board edge.
  const OVERRUN = 0.5;
  function routParams(P) {
    const s = P.settings, r = P.rules;
    return { bit: s.rout.bit ?? r.millGap, profileBit: r.millGap, min: r.millGapMin || 0, custom: s.rout.bit != null, overrun: s.rout.overrun ?? OVERRUN };
  }
  // Half the width of a live V-score's groove at the face. Material this close
  // to a score is taken away by the scoring saw, so a router bit may run into
  // it there and still leave the board whole: that is how a slot reaches a
  // notch or corner that sits on a score line. Without it a slot whose edge is
  // meant to touch the score falls foul of the nominal 0.01 mm clearance to the
  // next copy and is trimmed, leaving a strip of PCB held only by the score.
  function scoreGive(P) {
    const v = P.vcut;
    if (!v) return 0;
    const deep = Math.max(0, (v.thickness - v.web) / 2);
    return Math.max(0.02, deep * Math.tan((v.angle || 30) * Math.PI / 360));
  }
  // Distance from a point to the nearest live V-score line (mm).
  function scoreDist(live, x, y) {
    let d = Infinity;
    for (const v of live) d = Math.min(d, v.axis === 'x' ? Math.abs(x - v.at) : Math.abs(y - v.at));
    return d;
  }
  // The board's edge loops as point lists, each knowing which side is off the
  // board: right = the right-hand normal of its walking direction points away
  // from the board (an outer loop counter-clockwise, a cut-out clockwise).
  function routLoops(G) {
    if (G._routLoops) return G._routLoops;
    const polys = G.loops.map(l => {
      const p = PM.sample(l, Math.PI / 36), n = p.length;
      if (n > 4 && Math.hypot(p[0] - p[n - 2], p[1] - p[n - 1]) < 1e-9) p.length = n - 2;
      return p;
    });
    const inPoly = (pl, x, y) => {
      let c = false;
      for (let i = 0, n = pl.length / 2, j = n - 1; i < n; j = i++) {
        const xi = pl[2 * i], yi = pl[2 * i + 1], xj = pl[2 * j], yj = pl[2 * j + 1];
        if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
      }
      return c;
    };
    const out = polys.map((pl, i) => {
      let depth = 0;
      for (let j = 0; j < polys.length; j++) if (j !== i && inPoly(polys[j], pl[0], pl[1])) depth++;
      let b = [Infinity, Infinity, -Infinity, -Infinity];
      for (let k = 0; k < pl.length; k += 2) b = [Math.min(b[0], pl[k]), Math.min(b[1], pl[k + 1]), Math.max(b[2], pl[k]), Math.max(b[3], pl[k + 1])];
      return { pts: pl, hole: depth % 2 === 1, bb: b, right: (PM.area(G.loops[i]) > 0) !== (depth % 2 === 1) };
    });
    Object.defineProperty(G, '_routLoops', { value: out, enumerable: false, configurable: true });
    return out;
  }

  const polyLen = pts => { let l = 0; for (let i = 2; i < pts.length; i += 2) l += Math.hypot(pts[i] - pts[i - 2], pts[i + 1] - pts[i - 1]); return l; };
  // Sampling budget: a polyline of huge coordinates must not turn a fixed
  // millimetre step into billions of samples. Sum the finite edge lengths,
  // pick one shared step for the whole set, and never emit more than
  // MAX_SAMPLES per edge; a non-finite edge is skipped by the caller.
  const MAX_SAMPLES = 1 << 16;
  function edgeTotal(pts, closed) {
    const n = pts.length / 2, segs = closed ? n : n - 1;
    let total = 0;
    for (let k = 0; k < segs; k++) {
      const a = 2 * k, b = 2 * ((k + 1) % n), l = Math.hypot(pts[b] - pts[a], pts[b + 1] - pts[a + 1]);
      if (Number.isFinite(l)) total = Math.min(Number.MAX_VALUE, total + l);
    }
    return total;
  }
  const sampleStep = (total, base) => Math.max(base, total / MAX_SAMPLES);
  const edgeSamples = (l, step) => Math.min(MAX_SAMPLES, Math.max(1, Math.ceil(l / step)));
  // Is (x, y) within d of the polyline pts (point-to-segment, so a two-point hand slot counts along its length)?
  function nearPath(pts, x, y, d) {
    if (pts.length < 4) return pts.length >= 2 && Math.hypot(pts[0] - x, pts[1] - y) <= d;
    for (let i = 2; i < pts.length; i += 2) {
      const ax = pts[i - 2], ay = pts[i - 1], dx = pts[i] - ax, dy = pts[i + 1] - ay, l2 = dx * dx + dy * dy;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0;
      if (Math.hypot(x - ax - t * dx, y - ay - t * dy) <= d) return true;
    }
    return false;
  }
  // Douglas-Peucker on a flat point list.
  function simplify(pts, tol) {
    const n = pts.length / 2;
    if (n < 3) return pts.slice();
    const keep = new Uint8Array(n); keep[0] = keep[n - 1] = 1;
    const stack = [[0, n - 1]];
    while (stack.length) {
      const [a, b] = stack.pop();
      const ax = pts[2 * a], ay = pts[2 * a + 1], bx = pts[2 * b], by = pts[2 * b + 1], L = Math.hypot(bx - ax, by - ay);
      let worst = -1, wd = tol;
      for (let i = a + 1; i < b; i++) {
        const x = pts[2 * i], y = pts[2 * i + 1];
        const d = L < 1e-12 ? Math.hypot(x - ax, y - ay) : Math.abs((bx - ax) * (ay - y) - (ax - x) * (by - ay)) / L;
        if (d > wd) { wd = d; worst = i; }
      }
      if (worst >= 0) { keep[worst] = 1; stack.push([a, worst], [worst, b]); }
    }
    const out = [];
    for (let i = 0; i < n; i++) if (keep[i]) out.push(pts[2 * i], pts[2 * i + 1]);
    return out;
  }

  // Every stretch of board edge that leaves the score lines, in panel mm,
  // with its sampled edge: { id, copy, index, pts, closed, right, samples, bb }.
  // The section list does not depend on the bit: each section can be routed
  // with a tool of its own.
  function sectionRuns(P, board, live, drills, minRad, maxRad = minRad) {
    // cut-outs: a round one a drill makes (the source drill file's or one this
    // panel adds) is not routed; one no selected bit fits in is left to the fab
    const skipped = { drilled: 0, newDrilled: 0, small: 0, drilledBB: [], smallBB: [] };
    const keyOf = i => (P.boards[i] && P.boards[i].member != null ? P.boards[i].member : 0);
    const byKey = new Map();
    P.boards.forEach((b, i) => {
      const key = keyOf(i);
      if (byKey.has(key)) return;
      const gd = geomAt(P, board, i) || {};
      const dr = gd.drills || drills || [];
      const L = routLoops(gd).filter(lp => {
        if (!lp.hole) return true;
        const w = lp.bb[2] - lp.bb[0], h = lp.bb[3] - lp.bb[1], cx = (lp.bb[0] + lp.bb[2]) / 2, cy = (lp.bb[1] + lp.bb[3]) / 2;
        const round = Math.abs(w - h) < 0.05;
        if (round && (P.circles || []).some(c => Math.hypot(c.x - cx, c.y - cy) < 0.1 && Math.abs(c.d - w) < 0.15)) { skipped.newDrilled++; skipped.drilledBB.push(mapBB(b.m, lp.bb)); return false; }
        if (round && dr.some(d => Math.hypot(d.x - cx, d.y - cy) < 0.1 && Math.abs(d.d - w) < 0.15)) { skipped.drilled++; skipped.drilledBB.push(mapBB(b.m, lp.bb)); return false; }
        if (Math.min(w, h) < 2 * minRad + 0.01) { skipped.small++; skipped.smallBB.push(mapBB(b.m, lp.bb)); return false; }
        return true;
      });
      byKey.set(key, { L, ci: i });
    });
    const tol = 0.02;
    const onCut = (ax, ay, bx, by) => {
      if (Math.abs(ax - bx) < tol) { const x = (ax + bx) / 2; return Math.abs(x) < tol || Math.abs(x - P.w) < tol || live.some(v => v.axis === 'x' && Math.abs(v.at - x) < tol); }
      if (Math.abs(ay - by) < tol) { const y = (ay + by) / 2; return Math.abs(y) < tol || Math.abs(y - P.h) < tol || live.some(v => v.axis === 'y' && Math.abs(v.at - y) < tol); }
      return false;
    };
    const all = [];
    P.boards.forEach((B, ci) => {
      const runs = [], L = (byKey.get(keyOf(ci)) || { L: [] }).L;
      for (const lp of L) {
        const src = lp.pts, n = src.length / 2, pts = new Array(src.length);
        for (let i = 0; i < n; i++) { const [x, y] = apply(B.m, src[2 * i], src[2 * i + 1]); pts[2 * i] = x; pts[2 * i + 1] = y; }
        const cut = [];
        for (let i = 0; i < n; i++) { const j = (i + 1) % n; cut.push(onCut(pts[2 * i], pts[2 * i + 1], pts[2 * j], pts[2 * j + 1])); }
        const P2 = i => [pts[2 * (i % n)], pts[2 * (i % n) + 1]];
        if (!cut.some(c => c)) { runs.push({ pts, closed: true, right: lp.right }); continue; }
        if (cut.every(c => c)) continue;
        const s0 = cut.indexOf(true);
        let cur = null;
        for (let k = 1; k <= n; k++) {
          const i = (s0 + k) % n;
          if (cut[i]) { if (cur) { runs.push(cur); cur = null; } continue; }
          if (!cur) cur = { pts: [...P2(i)], closed: false, right: lp.right };
          cur.pts.push(...P2(i + 1));
        }
        if (cur) runs.push(cur);
      }
      all.push({ ci, runs });
    });
    // one shared step for every section's edge samples (0.25 mm fine step)
    let total = 0;
    for (const { runs } of all) for (const run of runs) total = Math.min(Number.MAX_VALUE, total + edgeTotal(run.pts, run.closed));
    const step = sampleStep(total, 0.25);
    const sections = [];
    for (const { ci, runs } of all) {
      let si = 0;
      for (const run of runs) {
        const ep = run.closed ? run.pts.concat(run.pts.slice(0, 2)) : run.pts, samples = [];
        for (let i = 0; i + 1 < ep.length / 2; i++) {
          const ax = ep[2 * i], ay = ep[2 * i + 1], bx = ep[2 * i + 2], by = ep[2 * i + 3], sl = Math.hypot(bx - ax, by - ay);
          if (!Number.isFinite(sl)) continue;
          const m = edgeSamples(sl, step);
          for (let q = 0; q < m; q++) {
            const x = ax + (bx - ax) * (q + 0.5) / m, y = ay + (by - ay) * (q + 0.5) / m;
            if (Number.isFinite(x) && Number.isFinite(y)) samples.push([x, y, sl / m]);
          }
        }
        let bb = [Infinity, Infinity, -Infinity, -Infinity];
        for (let i = 0; i < run.pts.length; i += 2) bb = [Math.min(bb[0], run.pts[i]), Math.min(bb[1], run.pts[i + 1]), Math.max(bb[2], run.pts[i]), Math.max(bb[3], run.pts[i + 1])];
        sections.push({ id: 'r' + ci + '_' + si, copy: ci, index: si++, pts: run.pts, closed: run.closed, right: run.right, samples, bb });
      }
    }
    // A section that still has to be routed makes its connected automatic
    // holes pointless as drills: skip them (the router is there anyway). A
    // hole whose whole edge section is inside it is drilled, and that section
    // is dropped; a hole on a section that remains routed gets no drill at all.
    const edgeSkipped = new Set();
    if (P.edgeHits && P.edgeHits.length) {
      const all = sections.slice(), fullOf = new Map();
      for (const sec of all) {
        const full = P.edgeHits.find(h => h.copy === sec.copy && sec.samples.length > 0 && sec.samples.every(([x, y]) => Math.hypot(x - h.x, y - h.y) <= h.d / 2 + 0.25));
        fullOf.set(sec, full || null);
        if (full) continue;
        for (const h of P.edgeHits) {
          // a section on the other side of a seam is the same physical edge
          const r = h.d / 2 + maxRad + 0.1;
          if (sec.samples.some(([x, y]) => Math.hypot(x - h.x, y - h.y) <= r)) edgeSkipped.add(hitKey(h));
        }
      }
      const kept = [];
      for (const sec of all) {
        const full = fullOf.get(sec);
        if (full && !edgeSkipped.has(hitKey(full))) {
          if (skipped.edgeHoles === undefined) skipped.edgeHoles = 0;
          skipped.edgeHoles++;
          continue;
        }
        kept.push(sec);
      }
      sections.length = 0;
      for (const sec of kept) sections.push(sec);
    }
    return { sections, skipped, edgeSkipped };
  }
  // Route one section with a cutter of radius rad: the cutter-centre paths
  // where the bit fits, as point lists (closed for a cut-out loop).
  function routeSection(P, board, sec, rad) {
    const STEP = 0.2, B = P.boards[sec.copy], bb = B.bb, reach = 2 * rad + 0.5;
    const near = P.boards.map((C, j) => j).filter(j => { const c = P.boards[j].bb; return c[2] >= bb[0] - reach && c[0] <= bb[2] + reach && c[3] >= bb[1] - reach && c[1] <= bb[3] + reach; });
    const invs = P._routInv || Object.defineProperty(P, '_routInv', { value: P.boards.map(b => invert(b.m)), enumerable: false, configurable: true })._routInv;
    const Gs = P.boards.map((_, j) => geomAt(P, board, j));
    // a live V-score between the boards gives the bit the score's own width:
    // a slot that runs into a notch or a corner sitting on the score line still
    // clears it, and the scoring saw takes the last sliver away
    const live = (P.vscores || []).filter(v => !v.off), give = scoreGive(P);
    const ok = (x, y) => {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
      if (x < -rad || y < -rad || x > P.w + rad || y > P.h + rad) return false;
      for (const j of near) {
        const d = copyDist(Gs[j], invs[j], x, y, rad + 0.05);
        if (j === sec.copy) { if (d < rad - 0.002) return false; continue; }
        if (d >= rad + 0.01) continue;
        // the bit would bite into another copy: only by the score's width and
        // only right on a live score line
        if (give > 0 && rad + 0.01 - d <= give + 0.002 && scoreDist(live, x, y) <= rad + give) continue;
        return false;
      }
      return true;
    };
    const path = offsetPath(sec.pts, sec.closed, sec.right, rad);
    const dense = [], dstep = sampleStep(edgeTotal(path, false), STEP);
    for (let i = 0; i + 1 < path.length / 2; i++) {
      const ax = path[2 * i], ay = path[2 * i + 1], bx = path[2 * i + 2], by = path[2 * i + 3], l = Math.hypot(bx - ax, by - ay);
      if (!Number.isFinite(l)) continue;
      const m = edgeSamples(l, dstep);
      for (let q = 0; q < m; q++) {
        const x = ax + (bx - ax) * q / m, y = ay + (by - ay) * q / m;
        if (Number.isFinite(x) && Number.isFinite(y)) dense.push([x, y]);
      }
    }
    if (path.length) {
      const ex = path[path.length - 2], ey = path[path.length - 1];
      if (Number.isFinite(ex) && Number.isFinite(ey)) dense.push([ex, ey]);
    }
    const good = dense.map(p => ok(p[0], p[1]));
    const edge = (a, b) => {
      let lo = a, hi = b;
      for (let it = 0; it < 14; it++) { const m = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2]; if (ok(m[0], m[1])) lo = m; else hi = m; }
      return lo;
    };
    const pieces = [];
    let cur = null;
    for (let i = 0; i < dense.length; i++) {
      if (good[i]) {
        if (!cur) { cur = []; if (i > 0) cur.push(...edge(dense[i], dense[i - 1])); }
        cur.push(dense[i][0], dense[i][1]);
      } else if (cur) { cur.push(...edge(dense[i - 1], dense[i])); pieces.push(cur); cur = null; }
    }
    if (cur) pieces.push(cur);
    if (sec.closed && pieces.length > 1 && good[0] && good[good.length - 1]) { const last = pieces.pop(); pieces[0] = last.concat(pieces[0].slice(2)); }
    const joined = [];
    for (const pc of pieces) {
      const prev = joined[joined.length - 1];
      if (prev && Math.hypot(pc[0] - prev[prev.length - 2], pc[1] - prev[prev.length - 1]) < 0.05) prev.push(...pc.slice(2));
      else joined.push(pc);
    }
    // a slot that cuts less than 1 mm of the edge frees nothing (a sliver beside a corner)
    const kept = joined.filter(pc => polyLen(pc) >= 0.3 && sec.samples.reduce((a, q) => a + (nearPath(pc, q[0], q[1], rad + 0.05) ? q[2] : 0), 0) >= 1);
    // overrun: an open slot runs on straight past each end, so the bit's round
    // end clears the corner where the edge stops instead of just touching it.
    // It goes only as far as the bit stays clear of every copy (into the rail,
    // the score's groove or past the panel edge); an end the clearance already
    // trimmed stays where it is.
    const over = routParams(P).overrun;
    if (over > 0) for (const pc of kept) {
      const n = pc.length;
      if (n < 4 || Math.hypot(pc[0] - pc[n - 2], pc[1] - pc[n - 1]) < 1e-6) continue;
      const run = (ex, ey, px, py) => {
        const l = Math.hypot(ex - px, ey - py);
        if (l < 1e-9) return null;
        const ux = (ex - px) / l, uy = (ey - py) / l, st = 0.05;
        let t = 0;
        while (t + st <= over + 1e-9 && ok(ex + ux * (t + st), ey + uy * (t + st))) t += st;
        if (t < over && ok(ex + ux * over, ey + uy * over) && t + st > over) t = over;
        return t > 1e-6 ? [ex + ux * t, ey + uy * t] : null;
      };
      // the direction at each end, from a point at least 0.1 mm back along the path
      const back = (i0, di) => { let i = i0 + di; while (i + di >= 0 && i + di < n && Math.hypot(pc[i] - pc[i0], pc[i + 1] - pc[i0 + 1]) < 0.1) i += di; return i; };
      const a = run(pc[0], pc[1], pc[back(0, 2)], pc[back(0, 2) + 1]);
      const b = run(pc[n - 2], pc[n - 1], pc[back(n - 2, -2)], pc[back(n - 2, -2) + 1]);
      if (b) pc.push(b[0], b[1]);
      if (a) pc.unshift(a[0], a[1]);
    }
    return kept.map(pc => simplify(pc, 0.002));
  }
  // The length of a section's edge no path of that section reaches. A stretch
  // inside a live V-score's groove is the score's own: it is not left unmilled.
  function sectionGapLen(sec, paths, rad, live, give) {
    const reachD = rad * Math.SQRT2 + 0.05;
    let len = 0;
    for (const [x, y, sl] of sec.samples) {
      if (give > 0 && scoreDist(live, x, y) <= give) continue;
      if (!paths.some(pc => nearPath(pc, x, y, reachD))) len += sl;
    }
    return len;
  }
  // The automatic slots of every copy: each section routed with its own bit
  // (sectBits by section id, else the default). { sections, slots, edge, skipped }
  function autoRoutes(P, board, live, defaultRad, drills, sectBits) {
    const given = Object.values(sectBits || {}).map(Number).filter(n => Number.isFinite(n) && n > 0.1);
    const minRad = Math.min(defaultRad, ...given.map(b => b / 2));
    const maxRad = Math.max(defaultRad, ...given.map(b => b / 2));
    const { sections: base, skipped, edgeSkipped } = sectionRuns(P, board, live, drills, minRad, maxRad);
    const slots = [], edge = [], sections = [], counters = new Map();
    for (const sec of base) {
      const bit = Number((sectBits || {})[sec.id]) || defaultRad * 2;
      const rad = bit / 2, paths = routeSection(P, board, sec, rad), B = P.boards[sec.copy];
      let k = counters.get(sec.copy) || 0;
      for (const pc of paths) slots.push({ id: (P.members ? 's' + (B.member || 0) + '_' : 's') + B.row + '_' + B.col + '_' + (k++), copy: sec.copy, auto: true, bit, section: sec.id, pts: pc });
      counters.set(sec.copy, k);
      edge.push({ copy: sec.copy, run: sec.id, bit, samples: sec.samples });
      sections.push({ id: sec.id, copy: sec.copy, index: sec.index, bb: sec.bb, len: polyLen(sec.pts), bit, slots: paths.length, closed: sec.closed });
    }
    return { sections, slots, edge, skipped, minBit: minRad * 2, edgeSkipped };
  }

  // The cutter-centre path along an edge polyline, `rad` off it on its
  // outward side (right: the right-hand normal): round outside corners, a
  // mitre in inside corners (exact for a sampled concave curve). Where an
  // inside corner is too tight for the bit the mitre falls outside the two
  // segments; the path is left crossed there and the clearance check trims it.
  function offsetPath(pts, closed, right, rad) {
    const n = pts.length / 2, segs = closed ? n : n - 1;
    const S = [];
    for (let k = 0; k < segs; k++) {
      const a = k % n, b = (k + 1) % n, dx = pts[2 * b] - pts[2 * a], dy = pts[2 * b + 1] - pts[2 * a + 1], l = Math.hypot(dx, dy) || 1;
      const N = right ? [dy / l, -dx / l] : [-dy / l, dx / l];
      S.push({ N, v: [pts[2 * a], pts[2 * a + 1]], s: [pts[2 * a] + rad * N[0], pts[2 * a + 1] + rad * N[1]], e: [pts[2 * b] + rad * N[0], pts[2 * b + 1] + rad * N[1]] });
    }
    // how segment p joins segment q at their shared vertex: arc points, a mitre point, or nothing (crossed)
    const join = (p, q) => {
      const ang = Math.atan2(p.N[0] * q.N[1] - p.N[1] * q.N[0], p.N[0] * q.N[0] + p.N[1] * q.N[1]);
      if (Math.abs(ang) < 1e-9) return { k: 'flat' };
      if (right ? ang > 0 : ang < 0) {
        const a0 = Math.atan2(p.N[1], p.N[0]), m = Math.max(1, Math.ceil(Math.abs(ang) / (Math.PI / 36))), arc = [];
        for (let i = 1; i < m; i++) arc.push(q.v[0] + rad * Math.cos(a0 + ang * i / m), q.v[1] + rad * Math.sin(a0 + ang * i / m));
        return { k: 'arc', arc };
      }
      // inside: where the two offset lines cross, if on both
      const d1 = [p.e[0] - p.s[0], p.e[1] - p.s[1]], d2 = [q.e[0] - q.s[0], q.e[1] - q.s[1]], den = d1[0] * d2[1] - d1[1] * d2[0];
      if (Math.abs(den) < 1e-15) return { k: 'cross' };
      const wx = q.s[0] - p.s[0], wy = q.s[1] - p.s[1], t = (wx * d2[1] - wy * d2[0]) / den, u = (wx * d1[1] - wy * d1[0]) / den;
      if (t < 0 || t > 1 || u < 0 || u > 1) return { k: 'cross' };
      return { k: 'mitre', x: [p.s[0] + t * d1[0], p.s[1] + t * d1[1]] };
    };
    const J = S.map((q, k) => (k > 0 ? join(S[k - 1], q) : closed ? join(S[segs - 1], q) : null));
    const out = [];
    for (let k = 0; k < segs; k++) {
      const q = S[k], j = J[k], jn = k + 1 < segs ? J[k + 1] : closed ? J[0] : null;
      const start = j && j.k === 'mitre' ? j.x : q.s, end = jn && jn.k === 'mitre' ? jn.x : q.e;
      if (j && j.k === 'arc') out.push(...(k === 0 ? S[segs - 1].e : []), ...j.arc);
      out.push(start[0], start[1], end[0], end[1]);
    }
    if (closed && out.length) out.push(out[0], out[1]);
    return out;
  }

  // The panel's router slots: the automatic ones (cached per outline and
  // layout, so editing marks does not recompute them) with their edits, and
  // the operator's. { params, slots: [{ id, auto, off, pts }], gaps, findings }
  function vcutRoutes(P, board) {
    const s = P.settings, RP = routParams(P), rad = RP.bit / 2;
    const G0 = P.boards.length ? boardGeom(P, P.memberBoards ? P.memberBoards[P.boards[0].member] : board) : boardGeom(P, board);
    const live = P.vscores.filter(v => !v.off), sectBits = s.rout.sectBits || {};
    const key = JSON.stringify([rad, RP.overrun, P.w, P.h, P.boards.map(b => b.m), P.members ? P.members.map(m => m.design) : null, live.map(v => v.axis + v.at), sectBits, (P.circles || []).map(c => [c.x, c.y, c.d]), (P.edgeHits || []).map(h => [h.x, h.y, h.d])]);
    let A = G0._routCache && G0._routCache.key === key ? G0._routCache.A : null;
    if (!A) {
      const d0 = board && board.primary ? board.primary.drills : board && board.drills;
      A = autoRoutes(P, board, live, rad, d0, sectBits);
      Object.defineProperty(G0, '_routCache', { value: { key, A }, enumerable: false, configurable: true, writable: true });
    }
    const ends = s.routEnds || {};
    const slots = A.slots.map(q => {
      const pts = q.pts.slice(), n = pts.length, e = ends[q.id];
      // a closed slot (a cut-out loop) keeps its shape: only its ends are editable
      const closed = n >= 6 && Math.hypot(pts[0] - pts[n - 2], pts[1] - pts[n - 1]) < 1e-6;
      if (e && !closed) { pts[0] = e[0]; pts[1] = e[1]; pts[n - 2] = e[2]; pts[n - 1] = e[3]; }
      return { id: q.id, copy: q.copy, auto: true, bit: q.bit, section: q.section, off: s.redit[q.id] === 'off', pts, edited: !!(e && !closed) };
    });
    s.routAdd.forEach((q, i) => slots.push({ id: 'h' + i, auto: false, bit: RP.bit, section: null, off: false, pts: [q.x0, q.y0, q.x1, q.y1] }));
    const gaps = routeGaps(slots, A.edge, rad, live, scoreGive(P));
    const usedBits = [...new Set(slots.filter(q => !q.off).map(q => q.bit || RP.bit))].sort((a, b) => a - b);
    const sections = A.sections.map(sec => {
      const gs = gaps.filter(g => g.section === sec.id);
      return Object.assign({}, sec, { gaps: gs.length, gapLen: +gs.reduce((a, g) => a + g.len, 0).toFixed(3) });
    });
    const R = { params: RP, slots, sections, gaps, skipped: A.skipped, edgeSkipped: A.edgeSkipped || new Set(), minBit: A.minBit || RP.bit, usedBits: usedBits.length ? usedBits : [RP.bit], findings: [] };
    R.findings = routDrc(P, R, board);
    return R;
  }
  // The stretches of board edge that no slot on the panel reaches (an edge
  // point cut by the bit is at most √2 × its radius from the centre line): the
  // board stays joined there. The fillet a round bit leaves in an inside
  // corner is not a stretch. Hand slots and hand-edited slot ends count.
  function routeGaps(slots, edge, defaultRad, live, give) {
    const on = slots.filter(q => !q.off), radOf = q => (Number(q.bit) || defaultRad * 2) / 2;
    // each slot's own reach: a 1.2 mm bit covers less than a 2 mm one
    const boxes = on.map(q => {
      const r = radOf(q), reach = r * Math.SQRT2 + 0.05;
      let b = [Infinity, Infinity, -Infinity, -Infinity];
      for (let i = 0; i < q.pts.length; i += 2) b = [Math.min(b[0], q.pts[i]), Math.min(b[1], q.pts[i + 1]), Math.max(b[2], q.pts[i]), Math.max(b[3], q.pts[i + 1])];
      return { q, b, reach };
    });
    const maxReach = Math.max(defaultRad * Math.SQRT2 + 0.05, ...boxes.map(b => b.reach));
    const out = [];
    for (const run of edge) {
      let rb = [Infinity, Infinity, -Infinity, -Infinity];
      for (const [x, y] of run.samples) rb = [Math.min(rb[0], x), Math.min(rb[1], y), Math.max(rb[2], x), Math.max(rb[3], y)];
      const cand = boxes.filter(({ b }) => b[2] >= rb[0] - maxReach && b[0] <= rb[2] + maxReach && b[3] >= rb[1] - maxReach && b[1] <= rb[3] + maxReach);
      let gap = null;
      const flush = () => { if (gap && gap.len >= 0.25) out.push(gap); gap = null; };
      for (const [x, y, sl] of run.samples) {
        // the stretch a live V-score runs along is the score's: not left unmilled
        if (give > 0 && scoreDist(live, x, y) <= give) { flush(); continue; }
        if (cand.some(({ q, reach }) => nearPath(q.pts, x, y, reach))) { flush(); continue; }
        if (!gap) gap = { copy: run.copy, run: run.run, section: run.run, bit: run.bit, len: 0, bb: [x, y, x, y], pts: [] };
        gap.len += sl;
        gap.bb = [Math.min(gap.bb[0], x), Math.min(gap.bb[1], y), Math.max(gap.bb[2], x), Math.max(gap.bb[3], y)];
        gap.pts.push(x, y);
      }
      flush();
    }
    return out;
  }
  // Router checks: the bit against the profile, stretches it cannot reach,
  // hand slots that cut a board, slots through panel marks.
  function routDrc(P, R, board) {
    const out = [], RP = R.params, rad = RP.bit / 2, name = PP.byId(P.settings.profile).name;
    const on = R.slots.filter(q => !q.off);
    const used = R.usedBits && R.usedBits.length ? R.usedBits : [RP.bit];
    const low = used.filter(b => b < RP.min - EPS);
    if (low.length) out.push({ level: 'warn', text: `Router bit${low.length === 1 ? '' : 's'} ${low.map(fmt).join(' / ')} mm ${low.length === 1 ? 'is' : 'are'} below ${name}'s smallest ${fmt(RP.min)} mm.` });
    const pad = (b, d) => [b[0] - d, b[1] - d, b[2] + d, b[3] + d];
    // every stretch the bit cannot reach is a warning: the board stays joined
    // there, whatever its length. Sorted longest first, up to eight places.
    const gaps = R.gaps.slice().sort((a, b) => b.len - a.len);
    for (const g of gaps.slice(0, 8)) {
      const b = P.boards[g.copy], short = g.len <= 3;
      out.push({ level: 'warn', text: `${fmt(g.len)} mm of the board edge of copy ${g.copy + 1} (column ${b.col + 1}, row ${b.row + 1}) near (${fmt((g.bb[0] + g.bb[2]) / 2)}, ${fmt((g.bb[1] + g.bb[3]) / 2)}) ${short ? 'is too tight for' : 'cannot be reached by'} the Ø${fmt(g.bit || RP.bit)} mm router bit: the board stays joined to the panel there. Use a smaller bit, or extend or add a router slot by hand.`, bb: pad(g.bb, 1) });
    }
    if (gaps.length > 8) out.push({ level: 'warn', text: `…and ${gaps.length - 8} more stretch${gaps.length - 8 === 1 ? '' : 'es'} of board edge the router cannot reach.` });
    const sk = R.skipped || {}, minBit = R.minBit || RP.bit;
    if (sk.drilled) out.push({ level: 'info', text: `${sk.drilled} round cut-out${sk.drilled === 1 ? '' : 's'} in the board outline ${sk.drilled === 1 ? 'is a hole' : 'are holes'} the drill file already makes: not routed.` });
    const smallBB = (sk.smallBB || []).slice(0, 4);
    for (const bb of smallBB) out.push({ level: 'warn', text: `A cut-out in the board outline is narrower than the Ø${fmt(minBit)} mm router bit: it cannot be routed, in every copy. Use a smaller bit or have the fab mill it another way.`, bb: pad(bb, 1) });
    if (sk.small > smallBB.length) out.push({ level: 'warn', text: `${sk.small - smallBB.length} more cut-out${sk.small - smallBB.length === 1 ? '' : 's'} in the board outline ${sk.small - smallBB.length === 1 ? 'is' : 'are'} narrower than the Ø${fmt(minBit)} mm router bit and cannot be routed.` });
    const offN = R.slots.filter(q => q.auto && q.off).length;
    if (offN && gaps.length) out.push({ level: 'warn', text: `${offN} automatic router slot${offN === 1 ? '' : 's'} removed by hand; ${fmt(gaps.reduce((a, g) => a + g.len, 0))} mm of board edge is still unreached.` });
    const invs = P.boards.map(b => invert(b.m));
    const Gs = P.boards.map((_, j) => geomAt(P, board, j));
    const where = q => `(${fmt(q.pts[0])}, ${fmt(q.pts[1])})–(${fmt(q.pts[q.pts.length - 2])}, ${fmt(q.pts[q.pts.length - 1])})`;
    const sbb = q => { const r = (Number(q.bit) || RP.bit) / 2; let b = [Infinity, Infinity, -Infinity, -Infinity]; for (let i = 0; i < q.pts.length; i += 2) b = [Math.min(b[0], q.pts[i]), Math.min(b[1], q.pts[i + 1]), Math.max(b[2], q.pts[i]), Math.max(b[3], q.pts[i + 1])]; return pad(b, r); };
    // distance from a point to a slot's centre line
    const dist = (q, x, y) => { let d = Infinity; for (let i = 2; i < q.pts.length; i += 2) d = Math.min(d, primDist({ k: 'ln', x0: q.pts[i - 2], y0: q.pts[i - 1], x: q.pts[i], y: q.pts[i + 1] }, x, y)); return q.pts.length === 2 ? Math.hypot(q.pts[0] - x, q.pts[1] - y) : d; };
    // a hand slot, or an automatic one whose ends were dragged by hand, may cut a board
    const hand = on.filter(q => !q.auto || q.edited);
    let handLen = 0;
    for (const q of hand) handLen = Math.min(Number.MAX_VALUE, handLen + edgeTotal(q.pts, false));
    const hstep = sampleStep(handLen, 0.2);
    for (const q of hand) {
      const hit = new Set(), r = (Number(q.bit) || RP.bit) / 2;
      for (let i = 2; i < q.pts.length; i += 2) {
        const ax = q.pts[i - 2], ay = q.pts[i - 1], len = Math.hypot(q.pts[i] - ax, q.pts[i + 1] - ay);
        if (!Number.isFinite(len)) continue;
        const m = edgeSamples(len, hstep);
        for (let s = 0; s <= m; s++) {
          const x = ax + (q.pts[i] - ax) * s / m, y = ay + (q.pts[i + 1] - ay) * s / m;
          if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
          P.boards.forEach((b, j) => { if (!hit.has(j) && x >= b.bb[0] - r - 1 && x <= b.bb[2] + r + 1 && y >= b.bb[1] - r - 1 && y <= b.bb[3] + r + 1 && copyDist(Gs[j], invs[j], x, y, r) < r - 0.01) hit.add(j); });
        }
      }
      for (const j of hit) out.push({ level: 'error', text: `The slot ${where(q)} cuts into copy ${j + 1} (column ${P.boards[j].col + 1}, row ${P.boards[j].row + 1}).`, bb: sbb(q) });
      const B = sbb(q);
      if (B[2] < 0 || B[0] > P.w || B[3] < 0 || B[1] > P.h) out.push({ level: 'warn', text: `The slot ${where(q)} lies outside the panel.`, bb: B });
    }
    const K = P.marks, M = K.params;
    for (const q of on) {
      const r = (Number(q.bit) || RP.bit) / 2;
      for (const t of K.tools) if (dist(q, t.x, t.y) < r + M.tool.d / 2 + 0.5 - 1e-6) out.push({ level: 'warn', text: `A router slot passes ${fmt(Math.max(0, dist(q, t.x, t.y) - r - M.tool.d / 2))} mm from the tooling hole at (${fmt(t.x)}, ${fmt(t.y)}).`, bb: sbb(q) });
      const seen = new Set();
      for (const f of K.fids) { if (seen.has(f.id)) continue; seen.add(f.id); if (dist(q, f.x, f.y) < r + M.fid.clear / 2 - 1e-6) out.push({ level: 'warn', text: `A router slot runs through the clear area of the fiducial at (${fmt(f.x)}, ${fmt(f.y)}).`, bb: sbb(q) }); }
    }
    return out;
  }
  // Set the bit for one routed section (section id 'r<copy>_<index>'); the
  // slot ids can shift, so the hand-edited slot ends start fresh.
  function editSectionBit(settings, id, bit) {
    const s = normalize(settings);
    if (!/^r\d+_\d+$/.test(id)) return s;
    const sb = Object.assign({}, s.rout.sectBits), b = num(bit);
    if (b === null || b < 0.1) delete sb[id]; else sb[id] = Math.round(b * 100) / 100;
    return normalize(Object.assign({}, s, { routEnds: {}, rout: Object.assign({}, s.rout, { sectBits: sb }) }));
  }
  // Edit a slot: 'toggle' / 'off' / 'reset' an automatic one; a hand slot
  // ('h<i>') is removed by 'off' and moved by { x0, y0, x1, y1 }.
  function editRoute(settings, id, change) {
    const s = normalize(settings);
    if (/^s\d+_\d+_\d+$/.test(id) && change && (change.a || change.b)) {
      // drag one end of an automatic slot: { a: [x,y], b: [x,y] } (the other end as it stands)
      const re = Object.assign({}, s.routEnds), a = change.a || change.b, b = change.b || change.a;
      if (!Array.isArray(a) || !Array.isArray(b) || ![a[0], a[1], b[0], b[1]].every(n => Number.isFinite(+n))) return s;
      const q = v => Math.round(+v * 1000) / 1000;
      re[id] = [q(a[0]), q(a[1]), q(b[0]), q(b[1])];
      return normalize(Object.assign({}, s, { routEnds: re }));
    }
    if (/^s\d+_\d+_\d+$/.test(id) && change === 'resetEnds') {
      const re = Object.assign({}, s.routEnds); delete re[id];
      return normalize(Object.assign({}, s, { routEnds: re }));
    }
    if (/^h\d+$/.test(id)) {
      const i = +id.slice(1), list = s.routAdd.slice();
      if (i >= list.length) return s;
      if (change === 'off') list.splice(i, 1);
      else if (change && ['x0', 'y0', 'x1', 'y1'].every(k => Number.isFinite(+change[k]))) { const q = v => Math.round(+v * 1000) / 1000; list[i] = { x0: q(change.x0), y0: q(change.y0), x1: q(change.x1), y1: q(change.y1) }; }
      return normalize(Object.assign({}, s, { routAdd: list }));
    }
    const re = Object.assign({}, s.redit);
    if (change === 'toggle') { if (re[id] === 'off') delete re[id]; else re[id] = 'off'; }
    else if (change === 'off') re[id] = 'off';
    else if (change === 'reset') delete re[id];
    return normalize(Object.assign({}, s, { redit: re }));
  }
  // Add a straight slot (cutter centre line, panel mm).
  function addRoute(settings, seg) {
    const s = normalize(settings), q = v => Math.round(+v * 1000) / 1000;
    if (!seg || !['x0', 'y0', 'x1', 'y1'].every(k => Number.isFinite(+seg[k]))) return s;
    return normalize(Object.assign({}, s, { routAdd: s.routAdd.concat([{ x0: q(seg.x0), y0: q(seg.y0), x1: q(seg.x1), y1: q(seg.y1) }]) }));
  }

  // ---- Milling: tabs, mouse bites, the routed contour ----

  return {
    addRoute, editRoute, editSectionBit, offsetPath, routParams, routeSection, scoreGive, sectionGapLen,
    sectionRuns, vcutRoutes
  };
});
