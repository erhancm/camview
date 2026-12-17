// STEP export of the bare board as a solid (B-rep), for mechanical CAD.
//
// Two halves:
//   * stepPlan() (pure, runs on the page and in Node) turns the 3D view's
//     board data into a plan of plain numbers: each outline region as a face
//     whose edges are lines, true arcs and circles, the drill holes and slots
//     that can be inner wires of that face, the ones that must be cut with a
//     boolean (they cross the edge or each other), V-score grooves and
//     optional plating barrels.
//   * buildStep(oc, plan) (step-worker.js) builds the solids with OpenCascade
//     (vendor/opencascade, WebAssembly) and writes an AP214 STEP file with
//     names and colours.
//
// The parsers sample Gerber and ODB++ arcs as points exactly on the circle,
// so fitArcs() finds them again: a mechanical CAD program then gets
// cylindrical faces for rounded corners and circular cutouts, not facets.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Board3DStep = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // ------------------------------------------------------------ arcs
  // Circle through three points, or null when they are (nearly) in a line.
  function circle3(ax, ay, bx, by, cx, cy) {
    const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
    const s = Math.max(Math.abs(ax - bx), Math.abs(ay - by), Math.abs(cx - bx), Math.abs(cy - by));
    if (!(Math.abs(d) > 1e-12 * s * s)) return null;
    const a2 = ax * ax + ay * ay, b2 = bx * bx + by * by, c2 = cx * cx + cy * cy;
    const x = (a2 * (by - cy) + b2 * (cy - ay) + c2 * (ay - by)) / d;
    const y = (a2 * (cx - bx) + b2 * (ax - cx) + c2 * (bx - ax)) / d;
    return { x, y, r: Math.hypot(ax - x, ay - y) };
  }
  // signed turn at b going a -> b -> c, radians
  function turnAt(ax, ay, bx, by, cx, cy) {
    const ux = bx - ax, uy = by - ay, vx = cx - bx, vy = cy - by;
    return Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  }
  const MAX_STEP = 31 * Math.PI / 180; // the parsers sample arcs at 5-6 degrees; CAD polylines go up to ~30
  const MIN_CHORDS = 3;

  // A closed ring [x0, y0, x1, y1, …] as segments, in ring order:
  //   ['L', x0, y0, x1, y1]           a line
  //   ['A', x0, y0, xm, ym, x1, y1]   an arc through a middle point
  //   ['C', cx, cy, r, ccw]           the whole ring is one circle
  // tol: how far a point may stand off the circle (same units as the ring).
  // open: the points are a path, not a ring (no closing segment, no circle).
  function fitArcs(ring0, tol, open = false) {
    // drop repeated points (a closing point, or two pieces of outline meeting):
    // OCCT will not make an edge of zero length
    const ring = [], eps = Math.min(tol, 1e-4) / 10;
    for (let i = 0; i < ring0.length; i += 2) {
      const k = ring.length;
      if (k && Math.abs(ring0[i] - ring[k - 2]) <= eps && Math.abs(ring0[i + 1] - ring[k - 1]) <= eps) continue;
      ring.push(ring0[i], ring0[i + 1]);
    }
    while (!open && ring.length > 2 && Math.abs(ring[0] - ring[ring.length - 2]) <= eps && Math.abs(ring[1] - ring[ring.length - 1]) <= eps) ring.length -= 2;
    const n = ring.length / 2;
    const X = i => ring[2 * ((i % n + n) % n)], Y = i => ring[2 * ((i % n + n) % n) + 1];
    const len = i => Math.hypot(X(i + 1) - X(i), Y(i + 1) - Y(i));
    const turn = i => turnAt(X(i - 1), Y(i - 1), X(i), Y(i), X(i + 1), Y(i + 1));
    // a vertex inside an arc: a small turn between two chords of about the same
    // length (CAD polylines with rounded coordinates wobble by a few per cent)
    const similar = (a, b) => Math.abs(a - b) <= 0.2 * Math.max(a, b) + tol;
    const smooth = i => { const t = turn(i); return Math.abs(t) > 1e-6 && Math.abs(t) <= MAX_STEP && similar(len(i - 1), len(i)); };
    let start = -1;
    if (open) start = 0;
    else for (let i = 0; i < n; i++) if (!smooth(i)) { start = i; break; }
    if (start < 0 && n >= 8) {
      // no corner anywhere: one circle, if every point is on it
      const c = circle3(X(0), Y(0), X(Math.floor(n / 3)), Y(Math.floor(n / 3)), X(Math.floor(2 * n / 3)), Y(Math.floor(2 * n / 3)));
      if (c) {
        let ok = true;
        for (let i = 0; i < n && ok; i++) ok = Math.abs(Math.hypot(X(i) - c.x, Y(i) - c.y) - c.r) <= tol;
        let area = 0;
        for (let i = 0; i < n; i++) area += X(i) * Y(i + 1) - X(i + 1) * Y(i);
        if (ok) return [['C', c.x, c.y, c.r, area > 0]];
      }
    }
    if (start < 0) start = 0;
    const segs = [];
    let i = start;
    const end = open ? n - 1 : start + n;
    while (i < end) {
      // grow an arc from i while the circle through its first, middle and last
      // points passes within tol of every point between
      const fit = (a, b) => {
        const m = (a + b) >> 1, c = circle3(X(a), Y(a), X(m), Y(m), X(b), Y(b));
        if (!c) return null;
        for (let k = a + 1; k < b; k++) if (Math.abs(Math.hypot(X(k) - c.x, Y(k) - c.y) - c.r) > tol) return null;
        return c;
      };
      if (i + 2 <= end && smooth(i + 1)) {
        const t0 = turn(i + 1), chord = len(i);
        let j = i + 2, sweep = Math.abs(t0) * 2, c = null;
        while (j < end && smooth(j)) {
          const t = turn(j);
          if (Math.sign(t) !== Math.sign(t0) || !similar(len(j), chord) || sweep + Math.abs(t) > 2 * Math.PI - 1e-3) break;
          const f = fit(i, j + 1);
          if (!f) break;
          c = f; sweep += Math.abs(t); j++;
        }
        if (c && j - i >= MIN_CHORDS) {
          // the middle point on the circle, halfway round the sweep
          const a0 = Math.atan2(Y(i) - c.y, X(i) - c.x), a1 = Math.atan2(Y(j) - c.y, X(j) - c.x);
          let d = a1 - a0;
          if (t0 > 0) { while (d <= 0) d += 2 * Math.PI; } else { while (d >= 0) d -= 2 * Math.PI; }
          const am = a0 + d / 2;
          segs.push(['A', X(i), Y(i), c.x + c.r * Math.cos(am), c.y + c.r * Math.sin(am), X(j), Y(j)]);
          i = j; continue;
        }
      }
      segs.push(['L', X(i), Y(i), X(i + 1), Y(i + 1)]);
      i++;
    }
    return segs;
  }

  // Runs of lines in a segment list thinned to within tol (Douglas-Peucker);
  // arcs and circles are kept as they are.
  function simplifyLines(segs, tol) {
    const dp = p => {
      const n = p.length / 2, keep = new Uint8Array(n), st = [[0, n - 1]];
      keep[0] = keep[n - 1] = 1;
      while (st.length) {
        const [a, b] = st.pop(), ax = p[2 * a], ay = p[2 * a + 1], dx = p[2 * b] - ax, dy = p[2 * b + 1] - ay, L = Math.hypot(dx, dy);
        let m = -1, dm = tol;
        for (let i = a + 1; i < b; i++) {
          const d = L > 1e-12 ? Math.abs((p[2 * i] - ax) * dy - (p[2 * i + 1] - ay) * dx) / L : Math.hypot(p[2 * i] - ax, p[2 * i + 1] - ay);
          if (d > dm) { dm = d; m = i; }
        }
        if (m >= 0) { keep[m] = 1; st.push([a, m], [m, b]); }
      }
      const o = [];
      for (let i = 0; i < n; i++) if (keep[i]) o.push(p[2 * i], p[2 * i + 1]);
      return o;
    };
    const out = [];
    let run = null;
    const flush = () => {
      if (!run) return;
      // a closed ring of lines only: split at its farthest point so both ends are kept
      let q;
      const closed = run.length > 4 && run[0] === run[run.length - 2] && run[1] === run[run.length - 1];
      if (closed) {
        let f = 2, fd = -1;
        for (let i = 2; i < run.length - 2; i += 2) { const d = Math.hypot(run[i] - run[0], run[i + 1] - run[1]); if (d > fd) { fd = d; f = i; } }
        q = dp(run.slice(0, f + 2)).concat(dp(run.slice(f)).slice(2));
      } else q = dp(run);
      for (let i = 0; i + 3 < q.length; i += 2) out.push(['L', q[i], q[i + 1], q[i + 2], q[i + 3]]);
      run = null;
    };
    for (const s of segs) {
      if (s[0] === 'L') { if (!run) run = [s[1], s[2]]; run.push(s[3], s[4]); }
      else { flush(); out.push(s); }
    }
    flush();
    return out.length >= 2 || out.some(s => s[0] !== 'L') ? out : segs;
  }

  // ------------------------------------------------------------ holes
  function segDist(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
    return Math.hypot(px - ax - dx * t, py - ay - dy * t);
  }
  function segSegDist(a, b, c, d) {
    // the segments cross: distance 0
    const o = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    const o1 = o(a, b, c), o2 = o(a, b, d), o3 = o(c, d, a), o4 = o(c, d, b);
    if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) return 0;
    return Math.min(segDist(a[0], a[1], c[0], c[1], d[0], d[1]), segDist(b[0], b[1], c[0], c[1], d[0], d[1]),
      segDist(c[0], c[1], a[0], a[1], b[0], b[1]), segDist(d[0], d[1], a[0], a[1], b[0], b[1]));
  }
  function inRing(x, y, r) {
    let c = false;
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
      const xi = r[i], yi = r[i + 1], xj = r[j], yj = r[j + 1];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
    }
    return c;
  }

  // A uniform grid of boxes, for "what is near this capsule" queries.
  function boxGrid(bb, cell) {
    const nx = Math.max(1, Math.min(1024, Math.ceil((bb[2] - bb[0]) / cell))), ny = Math.max(1, Math.min(1024, Math.ceil((bb[3] - bb[1]) / cell)));
    const sx = nx / Math.max(bb[2] - bb[0], 1e-9), sy = ny / Math.max(bb[3] - bb[1], 1e-9);
    const cells = new Map();
    const span = (x0, y0, x1, y1, fn) => {
      const i0 = Math.max(0, Math.floor((x0 - bb[0]) * sx)), i1 = Math.min(nx - 1, Math.floor((x1 - bb[0]) * sx));
      const j0 = Math.max(0, Math.floor((y0 - bb[1]) * sy)), j1 = Math.min(ny - 1, Math.floor((y1 - bb[1]) * sy));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) fn(j * nx + i);
    };
    return {
      add(x0, y0, x1, y1, v) { span(x0, y0, x1, y1, k => { const c = cells.get(k); if (c) c.push(v); else cells.set(k, [v]); }); },
      near(x0, y0, x1, y1) { const out = new Set(); span(x0, y0, x1, y1, k => { const c = cells.get(k); if (c) for (const v of c) out.add(v); }); return out; },
    };
  }

  // Which holes can be inner wires of a region's face (clear of every edge
  // and of every other hole: a face with them is valid as it stands) and
  // which must be cut from the solid with a boolean.
  // regions: [{ outer, holes }] rings; caps: [{ x1, y1, x2, y2, r }].
  // Returns { inFace: [[cap index…] per region], cut: [cap index…] }.
  function placeHoles(regions, caps, gap) {
    const inFace = regions.map(() => []), cut = [];
    if (!caps.length) return { inFace, cut };
    let bb = [Infinity, Infinity, -Infinity, -Infinity];
    const grow = (x, y, r = 0) => { bb = [Math.min(bb[0], x - r), Math.min(bb[1], y - r), Math.max(bb[2], x + r), Math.max(bb[3], y + r)]; };
    for (const R of regions) for (let i = 0; i < R.outer.length; i += 2) grow(R.outer[i], R.outer[i + 1]);
    for (const c of caps) { grow(c.x1, c.y1, c.r); grow(c.x2, c.y2, c.r); }
    const maxR = caps.reduce((m, c) => Math.max(m, c.r), 0);
    const cell = Math.max(2 * maxR + gap, Math.max(bb[2] - bb[0], bb[3] - bb[1]) / 512);
    // the outline's edges
    const edges = [], eg = boxGrid(bb, cell);
    regions.forEach((R, ri) => [R.outer, ...R.holes].forEach(r => {
      for (let i = 0; i < r.length; i += 2) {
        const j = (i + 2) % r.length, e = [[r[i], r[i + 1]], [r[j], r[j + 1]]];
        eg.add(Math.min(r[i], r[j]), Math.min(r[i + 1], r[j + 1]), Math.max(r[i], r[j]), Math.max(r[i + 1], r[j + 1]), edges.length);
        edges.push(e);
      }
    }));
    const hg = boxGrid(bb, cell);
    const box = c => [Math.min(c.x1, c.x2) - c.r, Math.min(c.y1, c.y2) - c.r, Math.max(c.x1, c.x2) + c.r, Math.max(c.y1, c.y2) + c.r];
    caps.forEach((c, k) => { const b = box(c); hg.add(b[0], b[1], b[2], b[3], k); });
    caps.forEach((c, k) => {
      const b = box(c), A = [c.x1, c.y1], B = [c.x2, c.y2];
      let clear = true;
      for (const e of eg.near(b[0] - gap, b[1] - gap, b[2] + gap, b[3] + gap)) {
        if (segSegDist(A, B, edges[e][0], edges[e][1]) <= c.r + gap) { clear = false; break; }
      }
      if (clear) for (const o of hg.near(b[0] - gap, b[1] - gap, b[2] + gap, b[3] + gap)) {
        if (o === k) continue;
        const d = caps[o];
        if (segSegDist(A, B, [d.x1, d.y1], [d.x2, d.y2]) <= c.r + d.r + gap) { clear = false; break; }
      }
      if (!clear) { cut.push(k); return; }
      // clear of every edge: it lies wholly inside the region (and outside its cutouts) or wholly outside
      const ri = regions.findIndex(R => inRing(c.x1, c.y1, R.outer) && !R.holes.some(h => inRing(c.x1, c.y1, h)));
      if (ri >= 0) inFace[ri].push(k); // a hole in the open (in a cutout, beyond the edge) cuts nothing
    });
    return { inFace, cut };
  }

  // ------------------------------------------------------------ plan
  // The plan for one board, all in millimetres in the design's own frame.
  //   regions: [{ outer, holes }] rings (outer counter-clockwise, cutouts clockwise)
  //   holes:   drill capsules { x1, y1, x2, y2, r, plated }
  //   routes:  router slot capsules (a panel's milling), cut through; runs of
  //            them that join end to end are cut as one path (paths: { segs, r })
  //   grooves: V-scores { axis, at, from, to }, with vcut { angle, web }
  //   thickness, plating (barrel wall, mm; 0 = none), name, colors { board, plating }
  //   bodyZ:   [bottom, top] of the board solid (default [0, thickness]: less
  //            where outer copper is exported as solids of its own)
  //   layers:  [{ name, kind, z0, t, color, prims, open }] copper, soldermask and
  //            silkscreen (board3d-step-layers.js merges them into `polys`)
  //   parts:   'one' (default): one part in the CAD tree, its solids coloured
  //            (board, plating, copper, mask, silk); 'layers': a part per layer
  //   split:   true: buildStep returns one STEP file per layer as
  //            [{ name, bytes }] instead of one file's bytes
  //   netFilter / holeNets: a Set of net names and each hole's net; with a
  //            netFilter only the plated holes of those nets get a barrel (the
  //            outline and every drill hole stay whole)
  function stepPlan(o) {
    const T = o.thickness, pl = o.plating > 0 ? o.plating : 0;
    const tol = o.arcTol || 0.005; // 5 µm: CAD coordinates are rounded to ~2.5 µm
    // a plated hole is drilled oversize by the plating, which the barrel then fills back to the finished size
    const caps = (o.holes || []).map(h => ({ x1: h.x1, y1: h.y1, x2: h.x2, y2: h.y2, r: h.r + (pl && h.plated ? pl : 0) }))
      .concat((o.routes || []).map(h => ({ x1: h.x1, y1: h.y1, x2: h.x2, y2: h.y2, r: h.r })));
    const place = placeHoles(o.regions, caps, Math.max(tol, 1e-3));
    const bodies = o.regions.map((R, i) => ({ outer: fitArcs(R.outer, tol), inner: R.holes.map(h => fitArcs(h, tol)), holes: place.inFace[i].map(k => caps[k]) }));
    // routes that are cut: chain the ones that join end to end into paths, which
    // OCCT cuts as one swept outline instead of hundreds of overlapping capsules
    const nh = (o.holes || []).length, cuts = [], paths = [];
    let run = [];
    const flush = () => {
      if (run.length >= 2) {
        const pts = [run[0].x1, run[0].y1];
        for (const c of run) pts.push(c.x2, c.y2);
        const closed = Math.hypot(pts[0] - pts[pts.length - 2], pts[1] - pts[pts.length - 1]) < 1e-6;
        if (!closed) { paths.push({ segs: fitArcs(pts, tol, true), r: run[0].r, caps: run }); run = []; return; }
      }
      cuts.push(...run); run = [];
    };
    for (const k of place.cut) {
      const c = caps[k];
      if (k < nh || Math.hypot(c.x2 - c.x1, c.y2 - c.y1) < 1e-6) { cuts.push(c); continue; }
      const p = run[run.length - 1];
      if (p && !(Math.abs(p.x2 - c.x1) < 1e-6 && Math.abs(p.y2 - c.y1) < 1e-6 && Math.abs(p.r - c.r) < 1e-9)) flush();
      run.push(c);
    }
    flush();
    const grooves = [];
    if (o.grooves && o.grooves.length && o.vcut) {
      const web = Math.min(Math.max(o.vcut.web || 0, 0), T * 0.95), depth = (T - web) / 2;
      const tan = Math.tan(Math.max(1, Math.min(170, o.vcut.angle || 30)) / 2 * Math.PI / 180);
      if (depth > 1e-4) for (const g of o.grooves) grooves.push({ axis: g.axis, at: g.at, from: g.from, to: g.to, depth, tan });
    }
    const barrels = pl ? (o.holes || []).reduce((a, h, i) => {
      if (h.plated && (!o.netFilter || o.netFilter.has((o.holeNets || [])[i]))) a.push({ x1: h.x1, y1: h.y1, x2: h.x2, y2: h.y2, r: h.r, t: pl });
      return a;
    }, []) : [];
    const layers = (o.layers || []).filter(l => l.t > 0);
    // what the layers are clipped to and cut by: the outline, and the holes at their finished size
    const mergeBoard = layers.length ? { regions: o.regions, caps: (o.holes || []).concat(o.routes || []).map(h => ({ x1: h.x1, y1: h.y1, x2: h.x2, y2: h.y2, r: h.r })) } : null;
    let clip = null;
    if (o.clip && ['x0', 'y0', 'x1', 'y1'].every(k => Number.isFinite(o.clip[k]))) {
      const c = { x0: Math.min(o.clip.x0, o.clip.x1), x1: Math.max(o.clip.x0, o.clip.x1), y0: Math.min(o.clip.y0, o.clip.y1), y1: Math.max(o.clip.y0, o.clip.y1) };
      if (c.x1 > c.x0 && c.y1 > c.y0) clip = c;
    }
    return { name: o.name || 'PCB', thickness: T, bodyZ: o.bodyZ || [0, T], bodies, cuts, paths, grooves, barrels, layers, mergeBoard, clip, colors: o.colors || {}, parts: o.parts === 'layers' ? 'layers' : 'one', split: !!o.split };
  }

  // ------------------------------------------------------------ OpenCascade
  // Builds the plan's solids with the OpenCascade module `oc` (replicad's
  // opencascade.js build) and returns the STEP file's bytes.
  // progress(fraction, message) is called between the slow steps; inspect
  // (for the tests) gets the solids before they are written.
  function buildStep(oc, plan, progress = () => {}, inspect = null) {
    const T = plan.thickness;
    const P = (x, y, z = 0) => new oc.gp_Pnt(x, y, z);
    const edgeLine = (x0, y0, x1, y1, z = 0) => new oc.BRepBuilderAPI_MakeEdge(P(x0, y0, z), P(x1, y1, z)).Edge();
    const edgeArc = (s, z = 0) => new oc.BRepBuilderAPI_MakeEdge(new oc.GC_MakeArcOfCircle(P(s[1], s[2], z), P(s[3], s[4], z), P(s[5], s[6], z)).Value()).Edge();
    const edgeCircle = (cx, cy, r, ccw, z = 0) => new oc.BRepBuilderAPI_MakeEdge(new oc.gp_Circ(new oc.gp_Ax2(P(cx, cy, z), new oc.gp_Dir(0, 0, ccw ? 1 : -1)), r)).Edge();
    const wire = edges => {
      const w = new oc.BRepBuilderAPI_MakeWire();
      for (const e of edges) w.Add(e);
      if (!w.IsDone()) throw new Error('an outline does not close');
      return w.Wire();
    };
    const segWire = (segs, z = 0) => wire(segs.map(s => s[0] === 'L' ? edgeLine(s[1], s[2], s[3], s[4], z) : s[0] === 'A' ? edgeArc(s, z) : edgeCircle(s[1], s[2], s[3], s[4], z)));
    // a capsule's outline, counter-clockwise or clockwise
    const capWire = (c, ccw, z = 0) => {
      const dx = c.x2 - c.x1, dy = c.y2 - c.y1, L = Math.hypot(dx, dy);
      if (L < 1e-9) return wire([edgeCircle(c.x1, c.y1, c.r, ccw, z)]);
      const nx = -dy / L * c.r, ny = dx / L * c.r, ux = dx / L * c.r, uy = dy / L * c.r;
      // counter-clockwise: right side forward, round the far end, left side back, round the near end
      let segs = [
        ['L', c.x1 - nx, c.y1 - ny, c.x2 - nx, c.y2 - ny],
        ['A', c.x2 - nx, c.y2 - ny, c.x2 + ux, c.y2 + uy, c.x2 + nx, c.y2 + ny],
        ['L', c.x2 + nx, c.y2 + ny, c.x1 + nx, c.y1 + ny],
        ['A', c.x1 + nx, c.y1 + ny, c.x1 - ux, c.y1 - uy, c.x1 - nx, c.y1 - ny],
      ];
      if (!ccw) segs = segs.reverse().map(s => s[0] === 'L' ? ['L', s[3], s[4], s[1], s[2]] : ['A', s[5], s[6], s[3], s[4], s[1], s[2]]);
      return segWire(segs, z);
    };
    const reversed = segs => segs.slice().reverse().map(s => s[0] === 'L' ? ['L', s[3], s[4], s[1], s[2]] : s[0] === 'A' ? ['A', s[5], s[6], s[3], s[4], s[1], s[2]] : ['C', s[1], s[2], s[3], !s[4]]);
    const isCcw = segs => {
      if (segs.length === 1 && segs[0][0] === 'C') return segs[0][4];
      let a = 0;
      for (const s of segs) { const n = s.length; a += s[1] * s[n - 1] - s[n - 2] * s[2]; }
      // arcs: the chord's area, plus the middle point's triangle
      for (const s of segs) if (s[0] === 'A') a += (s[3] - s[1]) * (s[6] - s[2]) - (s[5] - s[1]) * (s[4] - s[2]);
      return a > 0;
    };
    const prism = (shape, h, z0 = 0) => {
      const s = new oc.BRepPrimAPI_MakePrism(shape, new oc.gp_Vec(0, 0, h), false, true).Shape();
      if (!z0) return s;
      const tr = new oc.gp_Trsf(); tr.SetTranslation(new oc.gp_Vec(0, 0, z0));
      return new oc.BRepBuilderAPI_Transform(s, tr, true).Shape();
    };
    const compound = shapes => {
      const c = new oc.TopoDS_Compound(), b = new oc.TopoDS_Builder();
      b.MakeCompound(c);
      for (const s of shapes) b.Add(c, s);
      return c;
    };
    const pr = () => new oc.Message_ProgressRange();

    progress(0.05, 'Building the board outline…');
    // the outlines with their cutouts; the holes clear of everything are added
    // after the cut (a boolean over thousands of drill holes is what is slow)
    const outline = B => {
      const mf = new oc.BRepBuilderAPI_MakeFace(segWire(isCcw(B.outer) ? B.outer : reversed(B.outer)), true);
      for (const h of B.inner) mf.Add(segWire(isCcw(h) ? reversed(h) : h));
      if (!mf.IsDone()) throw new Error('the board outline makes no face');
      return mf.Face();
    };
    const withHoles = (face, holes) => {
      if (!holes.length) return face;
      const mf = new oc.BRepBuilderAPI_MakeFace(face);
      for (const c of holes) mf.Add(capWire(c, false));
      if (!mf.IsDone()) throw new Error('the board outline makes no face');
      return mf.Face();
    };
    const faces = plan.bodies.map(outline);
    // the tools as a list, not one compound: they overlap each other (a router
    // path's pieces, a row of touching holes), which a compound argument may not
    const list = l => { const L = new oc.NCollection_List_TopoDS_Shape(); for (const s of l) L.Append(s); return L; };
    const cutAll = (args, tools, what) => {
      const cut = new oc.BRepAlgoAPI_Cut();
      cut.SetArguments(list(args));
      cut.SetTools(list(tools));
      cut.SetUseOBB(true);
      cut.Build(pr());
      if (!cut.IsDone()) throw new Error('cutting the ' + what + ' failed');
      cut.SimplifyResult(true, true, 1e-3);
      return cut.Shape();
    };

    // what crosses the edge or other holes, and the router slots: all go
    // straight through, so they are cut from the flat outline (a 2D boolean,
    // far cheaper than the solid's) before it is extruded
    const tools = plan.cuts.map(c => new oc.BRepBuilderAPI_MakeFace(capWire(c, true), true).Face());
    for (const p of plan.paths || []) {
      // the outline swept by the cutter round the path: the path's offset by the radius
      let f = null;
      try {
        const segs = p.segs.map(s => s[0] === 'L' ? edgeLine(s[1], s[2], s[3], s[4]) : edgeArc(s));
        const mo = new oc.BRepOffsetAPI_MakeOffset(wire(segs), oc.GeomAbs_JoinType.GeomAbs_Arc, false);
        mo.Perform(p.r, 0);
        if (mo.IsDone()) {
          const mf = new oc.BRepBuilderAPI_MakeFace(oc.TopoDS.Wire(mo.Shape()), true);
          if (mf.IsDone()) f = mf.Face();
        }
      } catch (e) { f = null; }
      if (f) { tools.push(f); continue; }
      // the offset failed: the capsules it was made of
      for (const c of p.caps) tools.push(new oc.BRepBuilderAPI_MakeFace(capWire(c, true), true).Face());
    }
    const n = tools.length + plan.grooves.length;
    if (n) progress(0.25, `Cutting ${n} holes, slots and scores…`);
    const box = s => { const b = new oc.Bnd_Box(); oc.BRepBndLib.Add(s, b, false); const lo = b.CornerMin(), hi = b.CornerMax(); return [lo.X(), lo.Y(), hi.X(), hi.Y()]; };
    const meets = (a, b) => a[0] <= b[2] + 1e-3 && b[0] <= a[2] + 1e-3 && a[1] <= b[3] + 1e-3 && b[1] <= a[3] + 1e-3;
    let flat;
    if (!tools.length) flat = plan.bodies.map((B, i) => withHoles(faces[i], B.holes));
    else {
      // one region at a time, with the tools that reach it: one cut over all of
      // them would merge the faces of boards that touch (a V-cut panel's);
      // then each clear hole goes into the piece it lies in
      const toolBoxes = tools.map(box);
      const cutFaces = compound(faces.map(f => {
        const bb = box(f), mine = tools.filter((t, k) => meets(bb, toolBoxes[k]));
        return mine.length ? cutAll([f], mine, 'holes') : f;
      }));
      const pieces = [];
      for (const ex = new oc.TopExp_Explorer(cutFaces, oc.TopAbs_ShapeEnum.TopAbs_FACE, oc.TopAbs_ShapeEnum.TopAbs_SHAPE); ex.More(); ex.Next()) {
        const f = oc.TopoDS.Face(ex.Current());
        pieces.push({ f, bb: box(f), holes: [] });
      }
      const inside = (f, x, y) => {
        const d = new oc.BRepExtrema_DistShapeShape();
        d.LoadS1(f); d.LoadS2(new oc.BRepBuilderAPI_MakeVertex(P(x, y)).Vertex());
        d.Perform(pr());
        return d.IsDone() && d.Value() < 1e-6;
      };
      for (const B of plan.bodies) for (const c of B.holes) {
        const near = pieces.filter(q => c.x1 >= q.bb[0] && c.x1 <= q.bb[2] && c.y1 >= q.bb[1] && c.y1 <= q.bb[3]);
        const q = near.length === 1 ? near[0] : near.find(q => inside(q.f, c.x1, c.y1));
        if (q) q.holes.push(c); // none: the cut took the hole's material with it
      }
      flat = pieces.map(q => withHoles(q.f, q.holes));
    }

    // V-scores: a triangle across the score, from beyond the face down to the web, swept along the score
    const grooves = [];
    for (const g of plan.grooves) {
      const e = 0.5, h = (g.depth + e) * g.tan;
      for (const [zs, zt] of [[T + e, T - g.depth], [-e, g.depth]]) {
        const pt = (across, z) => g.axis === 'x' ? P(g.at + across, g.from - e, z) : P(g.from - e, g.at + across, z);
        const a = pt(-h, zs), b = pt(h, zs), c = pt(0, zt), E = (p, q) => new oc.BRepBuilderAPI_MakeEdge(p, q).Edge();
        const tri = wire([E(a, b), E(b, c), E(c, a)]);
        const f = new oc.BRepBuilderAPI_MakeFace(tri, true).Face();
        const len = g.to - g.from + 2 * e;
        grooves.push(new oc.BRepPrimAPI_MakePrism(f, g.axis === 'x' ? new oc.gp_Vec(0, len, 0) : new oc.gp_Vec(len, 0, 0), false, true).Shape());
      }
    }
    // each piece is extruded and scored on its own: one cut over the whole
    // panel's solids leaves material in some of them
    const grooveBoxes = grooves.map(box);
    const [bz0, bz1] = plan.bodyZ || [0, T];
    const solids = flat.map(f => {
      const s = prism(f, bz1 - bz0, bz0), bb = box(f), mine = grooves.filter((g, k) => meets(bb, grooveBoxes[k]));
      return mine.length ? cutAll([s], mine, 'V-scores') : s;
    });
    let body = solids.length === 1 ? solids[0] : compound(solids);

    let plating = null;
    if (plan.barrels.length) {
      progress(0.5, `Plating ${plan.barrels.length} holes…`);
      plating = compound(plan.barrels.map(c => {
        const mf = new oc.BRepBuilderAPI_MakeFace(capWire(Object.assign({}, c, { r: c.r + c.t }), true), true);
        mf.Add(capWire(c, false));
        return prism(mf.Face(), T);
      }));
    }

    // copper, soldermask and silkscreen: each polygon a flat solid, one compound per layer
    const layerShapes = [];
    const nPoly = (plan.layers || []).reduce((n, l) => n + (l.polys ? l.polys.length : 0), 0);
    let done = 0, said = 0;
    const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const linesOf = r => { const s = []; for (let i = 0; i < r.length; i += 2) { const j = (i + 2) % r.length; if (r[i] !== r[j] || r[i + 1] !== r[j + 1]) s.push(['L', r[i], r[i + 1], r[j], r[j + 1]]); } return s; };
    // the straight runs of a merged outline thinned to within 2 µm (Douglas-Peucker): a
    // pour filled with strokes leaves a staircase of tiny edges, each a face in the file
    const thin = segs => simplifyLines(segs, 0.002);
    const polyFace = (q, z, arcs) => {
      const o = arcs ? thin(fitArcs(q.outer, 0.005)) : linesOf(q.outer);
      const mf = new oc.BRepBuilderAPI_MakeFace(segWire(isCcw(o) ? o : reversed(o), z), true);
      for (const h of q.holes) { const g = arcs ? thin(fitArcs(h, 0.005)) : linesOf(h); if (g.length) mf.Add(segWire(isCcw(g) ? reversed(g) : g, z)); }
      if (!mf.IsDone()) throw new Error('no face');
      return mf.Face();
    };
    let skipped = 0;
    for (const l of plan.layers || []) {
      if (!l.polys || !l.polys.length) continue;
      const parts = [];
      for (const q of l.polys) {
        let f = null;
        try { f = polyFace(q, l.z0, true); } catch (e) { try { f = polyFace(q, l.z0, false); } catch (e2) { f = null; } }
        if (f) parts.push(new oc.BRepPrimAPI_MakePrism(f, new oc.gp_Vec(0, 0, l.t), false, true).Shape()); else skipped++;
        done++;
        const t = now();
        if (t - said > 150) { said = t; progress(0.55 + 0.1 * done / nPoly, `${l.name}: ${done.toLocaleString('en')} of ${nPoly.toLocaleString('en')} shapes made solid…`); }
      }
      if (parts.length) layerShapes.push({ name: l.name, color: l.color, shape: parts.length === 1 ? parts[0] : compound(parts), count: parts.length });
    }

    // A section: cut every solid to the rectangle, in the design's own
    // coordinates (an intersection with an extruded box through the stack).
    let hasSolid = () => true;
    if (plan.clip) {
      progress(0.62, 'Clipping to the selected area…');
      const { x0, y0, x1, y1 } = plan.clip, zlo = -(T * 2 + 10), zhi = T * 3 + 10;
      const box = new oc.BRepPrimAPI_MakeBox(new oc.gp_Pnt(x0, y0, zlo), new oc.gp_Pnt(x1, y1, zhi)).Shape();
      const cut = s => {
        try {
          const c = new oc.BRepAlgoAPI_Common();
          c.SetArguments(list([s])); c.SetTools(list([box])); c.SetUseOBB(true);
          c.Build(pr());
          if (!c.IsDone()) throw new Error('boolean failed');
          c.SimplifyResult(true, true, 1e-3);
          return c.Shape();
        } catch (e) { throw new Error('clipping to the selected area failed: ' + e.message); }
      };
      hasSolid = s => {
        for (const ex = new oc.TopExp_Explorer(s, oc.TopAbs_ShapeEnum.TopAbs_SOLID, oc.TopAbs_ShapeEnum.TopAbs_SHAPE); ex.More(); ex.Next()) return true;
        return false;
      };
      body = cut(body);
      if (plating) plating = cut(plating);
      for (const L of layerShapes) L.shape = cut(L.shape);
      for (let i = layerShapes.length - 1; i >= 0; i--) if (!hasSolid(layerShapes[i].shape)) layerShapes.splice(i, 1);
    }

    if (inspect) inspect({ body, plating, layers: layerShapes, skipped });
    const str = s => new oc.TCollection_ExtendedString(s, true);
    const rgb = hex => { const v = parseInt(String(hex || '#0d5a26').replace('#', ''), 16); return new oc.Quantity_ColorRGBA(((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255, 1); };
    // one STEP file from a list of { shape, name, color }: a part per item
    // (mode 'layers'), or the items as the coloured sub-shapes of one compound
    const writeCaf = (items, mode, partName) => {
      const doc = new oc.TDocStd_Document(str('XmlOcaf'));
      oc.XCAFDoc_ShapeTool.SetAutoNaming(false);
      const shapes = oc.XCAFDoc_DocumentTool.ShapeTool(doc.Main()), colors = oc.XCAFDoc_DocumentTool.ColorTool(doc.Main());
      const put = (shape, name, color) => {
        const l = shapes.NewShape();
        shapes.SetShape(l, shape);
        oc.TDataStd_Name.Set(l, str(name));
        colors.SetColor(l, rgb(color), oc.XCAFDoc_ColorType.XCAFDoc_ColorSurf);
      };
      if (mode === 'layers' || items.length === 1) for (const it of items) put(it.shape, it.name, it.color);
      else {
        // one part: every piece is a sub-shape of a single compound, coloured on its own
        const all = compound(items.map(it => it.shape));
        const top = shapes.NewShape();
        shapes.SetShape(top, all);
        oc.TDataStd_Name.Set(top, str(partName));
        for (const it of items) {
          const l = shapes.AddSubShape(top, it.shape);
          oc.TDataStd_Name.Set(l, str(it.name));
          colors.SetColor(l, rgb(it.color), oc.XCAFDoc_ColorType.XCAFDoc_ColorSurf);
        }
      }
      shapes.UpdateAssemblies();
      // STEP's static unit and schema are only registered once a writer exists;
      // without this first writer the schema choice is ignored, and the next
      // writer in a split export would write AP242 instead of AP214
      new oc.STEPCAFControl_Writer(new oc.XSControl_WorkSession(), false);
      oc.Interface_Static.SetCVal('write.step.unit', 'MM');
      oc.Interface_Static.SetIVal('write.step.schema', 4); // AP214 (IS)
      const writer = new oc.STEPCAFControl_Writer(new oc.XSControl_WorkSession(), false);
      // no 2D copies of every edge on its faces (PCURVE): CAD rebuilds them, and they are half the file
      oc.Interface_Static.SetIVal('write.surfacecurve.mode', 0);
      writer.SetColorMode(true); writer.SetNameMode(true);
      const file = '/board.step';
      if (!writer.Perform(doc, file, pr())) throw new Error('writing the STEP file failed');
      const bytes = oc.FS.readFile(file);
      oc.FS.unlink(file);
      return bytes;
    };
    const boardItems = [];
    if (hasSolid(body)) boardItems.push({ shape: body, name: plan.name, color: plan.colors.board });
    if (plating && hasSolid(plating)) boardItems.push({ shape: plating, name: plan.name + ' plating', color: plan.colors.plating || '#d98b5f' });
    const layerItems = layerShapes.map(L => ({ shape: L.shape, name: plan.name + ' ' + L.name, color: L.color }));
    const items = boardItems.concat(layerItems);
    const safeFile = s => String(s).replace(/[^\w.-]+/g, '_').replace(/^\.+/, '') || 'board';
    if (plan.split) {
      // a file for the board (its body and plating), then one for each layer
      if (!boardItems.length) throw new Error('the selected area leaves no part of the board');
      progress(0.66, `Writing ${(plan.clip ? boardItems.length + layerItems.length : items.length)} STEP files…`);
      const files = [{ name: safeFile(plan.name) + '.step', bytes: writeCaf(boardItems, 'one', plan.name) }];
      for (const it of layerItems) files.push({ name: safeFile(it.name) + '.step', bytes: writeCaf([it], 'layers', it.name) });
      progress(1, 'Done');
      return files;
    }
    if (!items.length) throw new Error('the selected area leaves no part of the board');
    progress(0.66, 'Writing the STEP file' + (layerShapes.length ? ` (${layerShapes.reduce((n, L) => n + L.count, 0).toLocaleString('en')} layer solids)` : '') + '…');
    const bytes = writeCaf(items, plan.parts === 'layers' ? 'layers' : 'one', plan.name);
    progress(1, 'Done');
    return bytes;
  }

  return { fitArcs, simplifyLines, placeHoles, stepPlan, buildStep, circle3 };
});
