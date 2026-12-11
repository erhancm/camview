/* CAMView — panel exports: one board object cut at its copy's cut line, exactly.
 *
 * For objects the convex-trapezoid clip in panel-export-write.js cannot take
 * (an aperture with a hole, a macro with clear parts, an ODB++ symbol), and
 * for the ODB++ board step: the object's parts are painted in order (dark
 * parts added, clear parts taken away) with Clipper (vendor/clipper), the
 * result is kept inside the cut line, and comes back as polygons with holes.
 *
 * Clipper is loaded on demand in the page (window.ClipperLib); without it
 * cut() returns null and the caller falls back to what it did before.
 * Loaded as a classic script (window.PanelClip) and via require() in Node. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(() => require('./vendor/clipper/clipper.js'));
  else root.PanelClip = factory(() => root.ClipperLib || null);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (lib) {
  'use strict';
  const S = 1e5; // integer units per mm (10 nm)

  // parts: [{ neg, polys: [flat [x, y, …] (mm), …] }] in painting order (each
  // part's polygons non-zero); loops: the cut line (closed, even-odd), mm.
  // Returns [{ outer, holes: [ring, …] }] (mm), [] when nothing is left inside,
  // or null without Clipper.
  function cut(parts, loops) {
    const C = lib();
    if (!C) return null;
    const path = q => { const p = []; for (let i = 0; i + 1 < q.length; i += 2) p.push({ X: Math.round(q[i] * S), Y: Math.round(q[i + 1] * S) }); return p; };
    const run = (type, subj, clip, fs, fc) => {
      const c = new C.Clipper(), out = new C.Paths();
      c.AddPaths(subj, C.PolyType.ptSubject, true);
      if (clip) c.AddPaths(clip, C.PolyType.ptClip, true);
      c.Execute(type, out, fs, fc);
      return out;
    };
    const NZ = C.PolyFillType.pftNonZero, EO = C.PolyFillType.pftEvenOdd;
    let acc = [];
    for (const part of parts) {
      const ps = part.polys.filter(q => q && q.length >= 6).map(path);
      if (!ps.length) continue;
      if (!part.neg) acc = run(C.ClipType.ctUnion, acc.concat(ps), null, NZ, NZ);
      else if (acc.length) acc = run(C.ClipType.ctDifference, acc, ps, NZ, NZ);
    }
    if (!acc.length) return [];
    const c = new C.Clipper(), tree = new C.PolyTree();
    c.AddPaths(acc, C.PolyType.ptSubject, true);
    c.AddPaths(loops.filter(q => q.length >= 6).map(path), C.PolyType.ptClip, true);
    c.Execute(C.ClipType.ctIntersection, tree, NZ, EO);
    const mm = p => { const o = new Array(p.length * 2); p.forEach((q, i) => { o[2 * i] = q.X / S; o[2 * i + 1] = q.Y / S; }); return o; };
    const out = [];
    const walk = node => {
      for (const n of node.Childs()) {
        if (n.IsHole()) { walk(n); continue; }
        const outer = n.Contour();
        if (outer.length >= 3) out.push({ outer: mm(outer), holes: n.Childs().map(h => h.Contour()).filter(h => h.length >= 3).map(mm) });
        for (const h of n.Childs()) walk(h);
      }
    };
    walk(tree);
    return out;
  }

  // One polygon with holes as a single contour (Gerber regions have no holes):
  // each hole joined to the outside by a cut-in, a bridge drawn there and back.
  // Holes are taken right to left; a bridge runs right from a hole's rightmost
  // point to the nearest edge of the contour so far, so it crosses nothing.
  function keyhole(outer, holes) {
    const area = q => { let a = 0; for (let i = 0; i < q.length; i += 2) { const j = (i + 2) % q.length; a += q[i] * q[j + 1] - q[j] * q[i + 1]; } return a / 2; };
    const pts = q => { const p = []; for (let i = 0; i + 1 < q.length; i += 2) p.push([q[i], q[i + 1]]); return p; };
    let ring = pts(outer);
    if (area(outer) < 0) ring.reverse();
    const hs = holes.map(h => { const p = pts(h); if (area(h) > 0) p.reverse(); let r = 0; p.forEach((q, i) => { if (q[0] > p[r][0]) r = i; }); return { p, r }; })
      .sort((a, b) => b.p[b.r][0] - a.p[a.r][0]);
    for (const { p, r } of hs) {
      const [hx, hy] = p[r];
      let best = Infinity, at = -1, hit = null;
      for (let i = 0; i < ring.length; i++) {
        const [ax, ay] = ring[i], [bx, by] = ring[(i + 1) % ring.length];
        if ((ay > hy) === (by > hy) && !(ay === hy && by === hy)) continue;
        if (ay === by) { const x = Math.max(ax, bx); if (x >= hx && x - hx < best) { best = x - hx; at = i; hit = ax >= bx ? [ax, ay] : [bx, by]; } continue; }
        const x = ax + (bx - ax) * (hy - ay) / (by - ay);
        if (x >= hx && x - hx < best) { best = x - hx; at = i; hit = [x, hy]; }
      }
      if (at < 0) return null;
      const loop = [...p.slice(r), ...p.slice(0, r), [hx, hy]];
      ring = [...ring.slice(0, at + 1), hit, ...loop, hit, ...ring.slice(at + 1)];
    }
    return ring.flat();
  }

  return { cut, keyhole, available: () => !!lib() };
});
