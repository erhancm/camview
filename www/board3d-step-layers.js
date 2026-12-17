// STEP export: the board's copper, soldermask and silkscreen as flat outlines
// (polygons with holes, in mm), for board3d-step.js to extrude.
//
// The page collects each layer's objects as primitives in design mm
// (board3d-raster.js vectorLayer), in drawing order:
//   { c: [x, y, r] }                     a filled circle
//   { cs: [x, y, r], w }                 a circle drawn with a line of width w
//   { f: [ring, …], w }                  a filled area (even-odd), outlined with w if w > 0
//   { s: [x0, y0, …], w, closed, cap }   a line of width w (cap: round, square, butt)
// and any of them with neg: true erases what is under it (clear polarity).
// merge() paints them in that order with Clipper (vendor/clipper, integer
// coordinates, 0.1 µm) and returns the result as [{ outer, holes }] rings.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./vendor/clipper/clipper.js'));
  else root.Board3DStepLayers = factory(root.ClipperLib);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (C) {
  'use strict';

  const S = 1e4; // integer units per mm
  const ARC_TOL = 1.5e-3; // mm: how far a curve's chords may stand inside it
  // A malformed Gerber/ODB++ file can carry huge numbers: a circle of radius
  // 5e11 mm makes the chord count below infinite, and Clipper's scaled
  // coordinates overflow past ~4.5e11 mm. Keep the geometry finite and well
  // inside both limits, with a readable error instead of a hung export.
  const MAX_MM = 1e8;
  const MAX_CIRCLE_PTS = 4096; // exact ARC_TOL up to ~5 m radius; no board is bigger
  const outOfRange = () => new Error('The STEP export needs finite geometry inside ±100,000,000 mm; the design has a point outside that range.');
  const pt = (x, y) => {
    if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > MAX_MM || Math.abs(y) > MAX_MM) throw outOfRange();
    return { X: Math.round(x * S), Y: Math.round(y * S) };
  };
  const path = q => { const p = []; for (let i = 0; i + 1 < q.length; i += 2) p.push(pt(q[i], q[i + 1])); return p; };
  const circle = (x, y, r) => {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(r) || r < 0 || Math.abs(x) + r > MAX_MM || Math.abs(y) + r > MAX_MM) throw outOfRange();
    const n = Math.min(MAX_CIRCLE_PTS, Math.max(8, Math.ceil(Math.PI / Math.acos(Math.max(-1, 1 - ARC_TOL / Math.max(r, ARC_TOL))))));
    const p = [];
    for (let i = 0; i < n; i++) p.push(pt(x + r * Math.cos(2 * Math.PI * i / n), y + r * Math.sin(2 * Math.PI * i / n)));
    return p;
  };
  const END = { round: C.EndType.etOpenRound, square: C.EndType.etOpenSquare, butt: C.EndType.etOpenButt };

  function run(type, subj, clip, fill = C.PolyFillType.pftNonZero) {
    const c = new C.Clipper(), out = new C.Paths();
    c.AddPaths(subj, C.PolyType.ptSubject, true);
    if (clip && clip.length) c.AddPaths(clip, C.PolyType.ptClip, true);
    c.Execute(type, out, fill, fill);
    return out;
  }
  const union = (paths, fill) => run(C.ClipType.ctUnion, paths, null, fill);

  // One run of primitives of the same polarity, as closed paths whose union
  // (non-zero) is what they cover.
  function cover(prims) {
    const closed = [], strokes = new Map();
    const stroke = (pts, w, closedLine, cap) => {
      if (!(w > 0) || pts.length < 2) return;
      if (!Number.isFinite(w) || w > MAX_MM) throw outOfRange();
      const key = (closedLine ? 'c' : cap || 'round') + ':' + Math.round(w * S);
      let g = strokes.get(key);
      if (!g) strokes.set(key, g = { w, closedLine, cap, paths: [] });
      g.paths.push(pts);
    };
    for (const p of prims) {
      if (p.c) closed.push(circle(p.c[0], p.c[1], p.c[2]));
      else if (p.cs) stroke(circle(p.cs[0], p.cs[1], p.cs[2]), p.w, true);
      else if (p.f) {
        const rings = p.f.map(path).filter(r => r.length >= 3);
        if (rings.length === 1) { const r = rings[0]; if (C.Clipper.Area(r) < 0) r.reverse(); closed.push(r); }
        else if (rings.length) closed.push(...union(rings, C.PolyFillType.pftEvenOdd)); // holes come back the other way round
        if (p.w > 0) for (const r of rings) stroke(r, p.w, true);
      } else if (p.s) {
        const q = path(p.s);
        if (q.length === 1 || (q.length === 2 && q[0].X === q[1].X && q[0].Y === q[1].Y)) {
          // a flash drawn as a zero-length line: its aperture's round or square end
          if (p.cap === 'square') { const h = p.w / 2, x = p.s[0], y = p.s[1]; closed.push(path([x - h, y - h, x + h, y - h, x + h, y + h, x - h, y + h])); }
          else if (p.cap !== 'butt') closed.push(circle(p.s[0], p.s[1], p.w / 2));
        } else stroke(q, p.w, !!p.closed, p.cap);
      }
    }
    for (const g of strokes.values()) {
      const o = new C.ClipperOffset(2, ARC_TOL * S), out = new C.Paths();
      o.AddPaths(g.paths, C.JoinType.jtRound, g.closedLine ? C.EndType.etClosedLine : END[g.cap] ?? C.EndType.etOpenRound);
      o.Execute(out, g.w / 2 * S);
      closed.push(...out);
    }
    return closed;
  }

  // Paint primitives in order: what is covered, as Clipper paths (non-zero).
  function paint(prims) {
    let acc = [], i = 0;
    while (i < prims.length) {
      const neg = !!prims[i].neg;
      let j = i;
      while (j < prims.length && !!prims[j].neg === neg) j++;
      const part = cover(prims.slice(i, j));
      if (!neg) acc = acc.length ? union(acc.concat(part)) : union(part);
      else if (acc.length) acc = run(C.ClipType.ctDifference, acc, part);
      i = j;
    }
    return acc;
  }

  const regionPaths = regions => regions.flatMap(R => [R.outer, ...R.holes].map(path)); // even-odd
  const capPaths = caps => cover(caps.map(c => ({ s: [c.x1, c.y1, c.x2, c.y2], w: 2 * c.r, cap: 'round' })));

  // The polygons of a tree, outer rings with their holes, in mm.
  function polygons(paths) {
    const c = new C.Clipper(), tree = new C.PolyTree();
    c.AddPaths(paths, C.PolyType.ptSubject, true);
    c.Execute(C.ClipType.ctUnion, tree, C.PolyFillType.pftNonZero, C.PolyFillType.pftNonZero);
    const mm = p => { const o = new Array(p.length * 2); p.forEach((q, i) => { o[2 * i] = q.X / S; o[2 * i + 1] = q.Y / S; }); return o; };
    const out = [];
    const walk = node => {
      for (const n of node.Childs()) {
        if (n.IsHole()) { walk(n); continue; }
        const outer = n.Contour();
        if (outer.length < 3) continue;
        out.push({ outer: mm(outer), holes: n.Childs().map(h => h.Contour()).filter(h => h.length >= 3).map(mm) });
        for (const h of n.Childs()) walk(h);
      }
    };
    walk(tree);
    return out;
  }

  // One layer of the export: { kind: 'copper' | 'mask' | 'silk', prims, open }
  // (open: the soldermask openings' primitives, for mask and silk);
  // board: { regions, caps } (the outline and every drill hole and router slot).
  // clip (copper only, optional): Clipper paths (as paint() returns) the copper
  // is kept inside, e.g. the soldermask openings on that side.
  function merge(layer, board, clip = null) {
    const outline = union(regionPaths(board.regions), C.PolyFillType.pftEvenOdd);
    const drills = board.caps.length ? union(capPaths(board.caps)) : [];
    const cut = (a, b) => b.length && a.length ? run(C.ClipType.ctDifference, a, b) : a;
    const keep = (a, b) => run(C.ClipType.ctIntersection, a, b);
    let res;
    if (layer.kind === 'mask') res = cut(cut(outline, paint(layer.prims)), drills);
    else {
      res = keep(paint(layer.prims), outline);
      if (clip != null) res = clip.length ? keep(res, clip) : [];
      if (layer.kind === 'silk' && layer.open && layer.open.length) res = cut(res, paint(layer.open));
      res = cut(res, drills);
    }
    return polygons(res);
  }

  return { merge, paint, polygons, SCALE: S };
});
