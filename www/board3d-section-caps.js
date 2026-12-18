// Section caps for the 3D view: the board's solid cross-section at the four
// clipping planes of a section rectangle.
//
// The rendered board is a shell (top/bottom faces + edge walls). Clipping it
// with planes leaves the cut open, so you can see into the hollow interior.
// This module computes, from the same outline regions the shell is built from,
// the vertical quads that close each cut face. It is pure geometry (no three)
// and works in the board's local millimetres.

// Intervals of the plane `at` (axis 'x' or 'y') through the regions, along the
// other axis, clipped to [lo, hi]. A region is { outer: [x,y,...], holes: [...] };
// even-odd across outer and holes, then the regions are unioned. Returns
// sorted, disjoint [a, b] pairs.
export function sectionIntervals(regions, axis, at, lo, hi) {
  if (!Array.isArray(regions) || !Number.isFinite(at) || !Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) return [];
  const xAxis = axis === 'x';
  const raw = [];
  const crossings = (ring, out) => {
    if (!ring || ring.length < 6) return;
    const n = ring.length / 2;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const av = xAxis ? ring[2 * i] : ring[2 * i + 1];
      const bv = xAxis ? ring[2 * j] : ring[2 * j + 1];
      if ((av < at) === (bv < at)) continue; // edges on the line or not crossing it
      const au = xAxis ? ring[2 * i + 1] : ring[2 * i];
      const bu = xAxis ? ring[2 * j + 1] : ring[2 * j];
      out.push(au + (at - av) / (bv - av) * (bu - au));
    }
  };
  for (const r of regions) {
    if (!r) continue;
    const ys = [];
    crossings(r.outer, ys);
    for (const h of r.holes || []) crossings(h, ys);
    if (ys.length < 2) continue;
    ys.sort((a, b) => a - b);
    for (let i = 0; i + 1 < ys.length; i += 2) {
      const a = ys[i], b = ys[i + 1];
      if (Number.isFinite(a) && Number.isFinite(b) && b > a) raw.push([a, b]);
    }
  }
  if (!raw.length) return [];
  raw.sort((p, q) => p[0] - q[0]);
  const merged = [];
  for (const [a0, b0] of raw) {
    const a = Math.max(a0, lo), b = Math.min(b0, hi);
    if (!(b > a)) continue;
    const last = merged[merged.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else merged.push([a, b]);
  }
  return merged;
}

// The four cap faces of a section in board-local millimetres. Each plane is
// nudged a tiny step back inside the kept area so the global clipping plane
// (which discards at the boundary) never eats the cap itself.
// localRect: { x0, y0, x1, y1 } from sectionLocal(); regions: board outline
// regions in the same local millimetres.
export function sectionCapPlan(localRect, regions, eps = 1e-4) {
  const { x0, y0, x1, y1 } = localRect || {};
  if (![x0, y0, x1, y1].every(Number.isFinite) || !(x1 > x0) || !(y1 > y0)) return [];
  const inset = Number.isFinite(eps) && eps > 0 ? eps : 0;
  return [
    { name: 'x0', coord: x0 + inset, normal: [-1, 0, 0], intervals: sectionIntervals(regions, 'x', x0, y0, y1) },
    { name: 'x1', coord: x1 - inset, normal: [1, 0, 0], intervals: sectionIntervals(regions, 'x', x1, y0, y1) },
    { name: 'y0', coord: y0 + inset, normal: [0, -1, 0], intervals: sectionIntervals(regions, 'y', y0, x0, x1) },
    { name: 'y1', coord: y1 - inset, normal: [0, 1, 0], intervals: sectionIntervals(regions, 'y', y1, x0, x1) },
  ];
}

// Triangle soup (position + normal arrays) for the plan's quads, in the board's
// unit-height edge space: z from -0.5 to 0.5, placed and stretched by placeEdge()
// so the stackup bands in the edge shader line up with the edge walls.
export function buildSectionCaps(plan, z0 = -0.5, z1 = 0.5) {
  const position = [], normal = [];
  for (const plane of plan || []) {
    const xAxis = Math.abs(plane.normal[0]) > 0;
    for (const [a, b] of plane.intervals || []) {
      const p = (u, z) => xAxis ? [plane.coord, u, z] : [u, plane.coord, z];
      const v = [p(a, z0), p(b, z0), p(b, z1), p(a, z0), p(b, z1), p(a, z1)];
      for (const q of v) { position.push(q[0], q[1], q[2]); normal.push(plane.normal[0], plane.normal[1], plane.normal[2]); }
    }
  }
  return { position, normal };
}
