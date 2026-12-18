/* CAMView — multi-board panels (settings.members): geometry checks, geometric
 * neighbours and V-score lines from the placed boxes, not the row/col grid.
 *
 * Part of panel.js, split out by topic: panel.js re-exports the public API.
 * Pure data in / data out. Loaded as a classic script (window.PanelMembers)
 * and via require() in the Node tests. */
(function (root, factory) {
  const req = n => (typeof require === 'function' ? require(n) : null);
  const api = factory(
    root.PanelProfiles || req('./panel-profiles.js'),
    root.PanelVcut || req('./panel-vcut.js')
  );
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PanelMembers = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (PP, PanelVcut) {
  'use strict';
  const { EPS, fmt } = PanelVcut;

  // Nearest placed copy in each direction, by box proximity (not col ± 1 /
  // row ± 1: member boards reuse the same row/col numbers). Two copies are
  // neighbours when their boxes face each other with overlapping extent.
  // Returns one { L, R, B, T } object per board: the neighbour index or -1.
  function memberNeighbours(P) {
    const B = P.boards, out = B.map(() => ({ L: -1, R: -1, B: -1, T: -1 })), tol = 1e-6;
    const yOverlap = (a, b) => Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > tol;
    const xOverlap = (a, b) => Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > tol;
    for (let i = 0; i < B.length; i++) {
      const a = B[i].bb;
      for (let j = 0; j < B.length; j++) {
        if (i === j) continue;
        const b = B[j].bb;
        if (yOverlap(a, b)) {
          if (b[0] >= a[2] - 1e-6 && (out[i].R < 0 || b[0] < B[out[i].R].bb[0])) out[i].R = j;
          if (b[2] <= a[0] + 1e-6 && (out[i].L < 0 || b[2] > B[out[i].L].bb[2])) out[i].L = j;
        }
        if (xOverlap(a, b)) {
          if (b[1] >= a[3] - 1e-6 && (out[i].T < 0 || b[1] < B[out[i].T].bb[1])) out[i].T = j;
          if (b[3] <= a[1] + 1e-6 && (out[i].B < 0 || b[3] > B[out[i].B].bb[3])) out[i].B = j;
        }
      }
    }
    return out;
  }

  // Automatic V-score lines for a member layout: one full-panel line along
  // every straight boundary between placed copies (one per edge when there is
  // a gap, one shared line when they touch) and along every board-rail
  // boundary. Lines that would cut through a placed box are left to the
  // geometric checks. Anchors are stable for a layout: 'x@12.5' / 'y@40'.
  // Returns the same shape as vscores(): [{ axis, anchor, auto, at, shift,
  // off, from, to }].
  function memberScores(P) {
    const s = P.settings, g = P.gaps, v = P.vcut || {};
    const ext = v.ext || 0, out = [];
    if (s.method !== 'vcut') return out;
    for (const axis of ['x', 'y']) {
      const lo = axis === 'x' ? 0 : 1, hi = lo + 2;
      const panelLen = axis === 'x' ? P.w : P.h, lineLen = axis === 'x' ? P.h : P.w;
      const seen = new Set();
      for (const b of P.boards) for (const c of [b.bb[lo], b.bb[hi]]) {
        if (c <= EPS || c >= panelLen - EPS) continue; // the panel edge itself is no score
        // a line through a copy would cut it in two: vcutDrc reports those
        if (P.boards.some(q => q.bb[lo] + EPS < c && c < q.bb[hi] - EPS)) continue;
        // material on both sides: a placed copy, or the rail at that panel edge
        const lowBoard = P.boards.some(q => q.bb[hi] <= c + EPS);
        const highBoard = P.boards.some(q => q.bb[lo] >= c - EPS);
        const lowRail = axis === 'x' ? g.rail.l > 0 && c <= P.array[0] + EPS : g.rail.b > 0 && c <= P.array[1] + EPS;
        const highRail = axis === 'x' ? g.rail.r > 0 && c >= P.array[2] - EPS : g.rail.t > 0 && c >= P.array[3] - EPS;
        if (!(lowBoard || lowRail) || !(highBoard || highRail)) continue;
        const k = Math.round(c * 1e4) / 1e4, anchor = (axis === 'x' ? 'x@' : 'y@') + k;
        if (seen.has(anchor)) continue;
        seen.add(anchor);
        const e = s.vedit[anchor], off = e === 'off', shift = typeof e === 'number' ? e : 0;
        out.push({ axis, anchor, auto: c, at: c + shift, shift, off, from: -ext, to: lineLen + ext });
      }
    }
    return out;
  }

  // Copies placed on top of each other (an explicit `at` can do that). The
  // overlap must stay within the drawing: two boards cannot share panel area.
  function overlapDrc(P) {
    const out = [], B = P.boards;
    for (let i = 0; i < B.length; i++) for (let j = i + 1; j < B.length; j++) {
      const a = B[i].bb, b = B[j].bb;
      const ox = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
      const oy = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
      if (ox > 0.05 && oy > 0.05) {
        const bb = [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
        out.push({ level: 'error', text: `Copies ${i + 1} and ${j + 1} overlap by ${fmt(ox)} × ${fmt(oy)} mm: two boards cannot share the same panel area. Move one of them apart.`, bb });
      }
    }
    return out;
  }

  // Milling: the actual gap between geometric neighbours must be at least the
  // profile's millGapMin. The panel-wide gap setting is checked by check();
  // this catches boxes placed closer than the setting (e.g. an explicit `at`
  // on a second member) unless the gap is exactly the configured one.
  function gapDrc(P) {
    const out = [], s = P.settings, r = P.rules, g = P.gaps;
    if (s.method !== 'milling' || !(r.millGapMin > 0)) return out;
    const B = P.boards, N = memberNeighbours(P), min = r.millGapMin;
    for (let i = 0; i < B.length; i++) for (const [dir, ax] of [['R', 'x'], ['T', 'y']]) {
      const j = N[i][dir];
      if (j < 0) continue;
      const gap = dir === 'R' ? B[j].bb[0] - B[i].bb[2] : B[j].bb[1] - B[i].bb[3];
      if (gap < -1e-6) continue; // overlapping: overlapDrc reports it
      const configured = ax === 'x' ? g.gapX : g.gapY;
      if (Math.abs(gap - configured) < 1e-6) continue; // check(P) covers the setting
      if (gap < min - 1e-6) {
        const bb = dir === 'R'
          ? [B[i].bb[2], Math.max(B[i].bb[1], B[j].bb[1]), B[j].bb[0], Math.min(B[i].bb[3], B[j].bb[3])]
          : [Math.max(B[i].bb[0], B[j].bb[0]), B[i].bb[3], Math.min(B[i].bb[2], B[j].bb[2]), B[j].bb[1]];
        out.push({ level: 'error', text: `Copies ${i + 1} and ${j + 1} are ${fmt(gap)} mm apart; milling needs at least ${fmt(min)} mm between boards. Widen the gap or move one of them.`, bb });
      }
    }
    return out;
  }

  // All geometric checks that need only the placed boxes.
  function memberDrc(P) {
    return overlapDrc(P).concat(gapDrc(P));
  }

  // Mixed stackups: each member design has its own copper layer count, but a
  // panel is built as one stackup (the deepest one; the 3D view and exports
  // fold every member into it). Warn when the designs disagree so the layer
  // count is a deliberate choice, not a surprise at the fab.
  function stackDrc(P) {
    const out = [], M = P.members || [], B = P.memberBoards || [];
    if (M.length < 2) return out;
    const by = new Map();
    M.forEach((m, i) => {
      const bd = B[i], c = Number(bd && bd.copperLayers);
      if (!Number.isFinite(c) || c < 1) return;
      const name = (bd && bd.label) || m.design || m.id;
      if (!by.has(c)) by.set(c, []);
      const a = by.get(c);
      if (!a.includes(name)) a.push(name);
    });
    if (by.size < 2) return out;
    const layers = [...by.keys()].sort((a, b) => a - b), min = layers[0], max = layers[layers.length - 1];
    const list = layers.map(c => by.get(c).join(' and ') + ' ' + c + '-layer').join(', ');
    out.push({ level: 'warn', text: `Mixed stackups: ${list}. A panel has one stackup; the layout, 3D view and exports fold them into one ${max}-layer stack, so the ${min}-layer board gets empty inner layers. Check this is what you want, or panelize boards with the same layer count.` });
    return out;
  }

  return { memberNeighbours, memberScores, overlapDrc, gapDrc, memberDrc, stackDrc };
});
