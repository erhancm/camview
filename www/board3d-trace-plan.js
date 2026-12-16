// How many channels the 3D build traces, and so how many trace workers it needs.
//
// A board traces three channels a side (copper, soldermask, silkscreen), six in
// all. A panel whose copies are turned by a multiple of 90° is traced twice per
// side instead: one copy's walls (drawn once per copy) and the rails beside it,
// twelve channels in all. The worker pool is capped and warmed for the build's
// count, so the last six channel jobs do not start cold workers at the walls.
export const TRACE_PER_SIDE = 3;
export const TRACE_CHANNELS = 2 * TRACE_PER_SIDE;
export const TRACE_POOL_MAX = 2 * TRACE_CHANNELS; // a panel: two traces a side, 90° copies only

// Each copy's transform must be a quarter turn (or a flip), else one copy's
// traced walls cannot stand in for the others and the layer is traced whole.
const quarterTurn = m => [m[0], m[1], m[2], m[3]].every(v => Math.abs(v) < 1e-9 || Math.abs(Math.abs(v) - 1) < 1e-9);

// True when the build traces one copy and the rails separately (copyRects in
// board3d.js then returns one rectangle per copy).
export function panelTraceable(snap) {
  return !!(snap && snap.source && snap.copies && snap.copies.length >= 2 && snap.copies.every(quarterTurn));
}

// The number of channel jobs a build of this snapshot posts.
export function traceChannels(snap) {
  return panelTraceable(snap) ? 2 * TRACE_CHANNELS : TRACE_CHANNELS;
}

// Where a panel's rails trace has pixels: everything a copy does not cover, as
// whole-pixel rectangles [x, y, w, h] inside the W x H raster. The copies are
// blank in that pass, so their pixels need no scan; the rail strips are the
// rows and columns beside them. The complement is taken by horizontal bands
// between the copies' edges, so any layout of copy rectangles works.
export function railRects(rects, W, H) {
  const copies = [], ys = new Set([0, H]);
  for (const [x, y, w, h] of rects || []) {
    const x0 = Math.max(0, x), y0 = Math.max(0, y), x1 = Math.min(W, x + w), y1 = Math.min(H, y + h);
    if (x1 <= x0 || y1 <= y0) continue;
    copies.push([x0, y0, x1, y1]); ys.add(y0); ys.add(y1);
  }
  const edges = [...ys].sort((a, b) => a - b), out = [];
  for (let i = 0; i + 1 < edges.length; i++) {
    const y0 = edges[i], y1 = edges[i + 1];
    if (y1 <= y0) continue;
    const covered = copies.filter(r => r[1] <= y0 && r[3] >= y1).map(r => [r[0], r[2]]).sort((a, b) => a[0] - b[0]);
    let x = 0;
    for (const [a, b] of covered) {
      if (a > x) out.push([x, y0, a - x, y1 - y0]);
      if (b > x) x = b;
    }
    if (x < W) out.push([x, y0, W - x, y1 - y0]);
  }
  // strips with the same columns that follow one another (a left rail beside
  // several rows of copies) are one rectangle: fewer, taller rects are cheaper
  const merged = [], open = new Map();
  for (const r of out) {
    const key = r[0] + ',' + r[2], prev = open.get(key);
    if (prev && prev[1] + prev[3] === r[1]) prev[3] += r[3];
    else { const n = r.slice(); merged.push(n); open.set(key, n); }
  }
  return merged;
}
