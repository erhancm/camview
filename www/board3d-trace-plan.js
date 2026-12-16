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
