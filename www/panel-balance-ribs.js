/* CAMView — rib (stroke) patterns for copper balancing.
 *
 * The slicer-style patterns of panel-balance.js, drawn as strokes of the
 * zone's size instead of small flashes: lines (rectilinear), grid, zig zag,
 * gyroid-like waves, honeycomb and concentric rings. ribPaths() lays the
 * lattice over a box in panel mm; sampleRuns() clips one polyline to the
 * stretches where a fit test holds. Pure data in / data out: no DOM.
 * Loaded as a classic script (window.PanelBalanceRibs) and via require().
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PanelBalanceRibs = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  // patterns drawn as strokes (ribs) of the zone's size, not small flashes
  const RIB = { line: 1, grid: 1, zig: 1, wave: 1, honey: 1, ring: 1 };
  const polyLen = pl => { let s = 0; for (let i = 2; i < pl.length; i += 2) s += Math.hypot(pl[i] - pl[i - 2], pl[i + 1] - pl[i - 1]); return s; };

  // The unclipped ribs of a rib pattern over a box, in panel mm. Each polyline
  // is flat [x, y, …]. Angle turns the lattice about the origin (rings follow
  // the box itself).
  function ribPaths(pattern, z, px, py, box) {
    const out = [], w = z.size;
    if (pattern === 'ring') {
      for (let d = 0, k = 0; k < 2000; d += py, k++) {
        const l = box[0] + d, b = box[1] + d, r = box[2] - d, t = box[3] - d;
        if (r - l < py * 0.5 || t - b < py * 0.5) break;
        out.push([l, b, r, b, r, t, l, t, l, b]);
      }
      return out;
    }
    const a = (z.angle || 0) * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a);
    // the local box that covers the swept box
    let lx0 = Infinity, ly0 = Infinity, lx1 = -Infinity, ly1 = -Infinity;
    for (const [x, y] of [[box[0], box[1]], [box[2], box[1]], [box[0], box[3]], [box[2], box[3]]]) {
      const lx = x * ca + y * sa, ly = -x * sa + y * ca;
      lx0 = Math.min(lx0, lx); lx1 = Math.max(lx1, lx);
      ly0 = Math.min(ly0, ly); ly1 = Math.max(ly1, ly);
    }
    const put = pl => {
      const q = [];
      for (let i = 0; i < pl.length; i += 2) q.push(pl[i] * ca - pl[i + 1] * sa, pl[i] * sa + pl[i + 1] * ca);
      out.push(q);
    };
    if (pattern === 'line' || pattern === 'grid') {
      for (let y = Math.floor(ly0 / py) * py + py / 2; y <= ly1; y += py) put([lx0, y, lx1, y]);
      if (pattern === 'grid') for (let x = Math.floor(lx0 / px) * px + px / 2; x <= lx1; x += px) put([x, ly0, x, ly1]);
      return out;
    }
    if (pattern === 'zig') {
      const hx = px / 2;
      for (let k = Math.floor(ly0 / py) - 1; k * py <= ly1; k++) {
        const p0 = [];
        for (let i = Math.ceil(lx0 / hx) - 1; i * hx <= lx1; i++) p0.push(i * hx, k * py + (i % 2 ? py : 0));
        if (p0.length >= 4) put(p0);
      }
      return out;
    }
    if (pattern === 'wave') {
      const A = py * 0.32, L = 2 * px, n = Math.max(8, Math.ceil((lx1 - lx0) / (L / 24)));
      for (let k = Math.floor(ly0 / py) - 1; k * py <= ly1; k++) {
        const p0 = [];
        for (let i = 0; i <= n; i++) { const x = lx0 + (lx1 - lx0) * i / n; p0.push(x, k * py + A * Math.sin(2 * Math.PI * x / L)); }
        put(p0);
      }
      return out;
    }
    if (pattern === 'honey') {
      const p = (px + py) / 2, a = 0.6204032394 * p, hh = Math.sqrt(3) * a / 2, dx = 1.5 * a, dy = 2 * hh;
      for (let i = Math.floor(lx0 / dx) - 1; i * dx <= lx1 + a; i++) {
        const cx = i * dx, oy = (i & 1) ? hh : 0;
        for (let j = Math.floor((ly0 - oy) / dy) - 1; j * dy + oy <= ly1 + hh; j++) {
          const cy = j * dy + oy;
          put([cx - a / 2, cy + hh, cx + a / 2, cy + hh]);       // top edge
          put([cx + a, cy, cx + a / 2, cy + hh]);                // upper right
          put([cx + a / 2, cy - hh, cx + a, cy]);                // lower right
        }
      }
      return out;
    }
    return out;
  }
  // Split one polyline into the runs where `ok` holds, resampled at `step`.
  function sampleRuns(pl, step, ok, minLen) {
    const runs = [];
    let pts = null;
    const end = () => {
      if (pts && pts.length >= 4) { const len = polyLen(pts); if (len >= minLen) runs.push({ pts, len }); }
      pts = null;
    };
    for (let i = 0; i + 3 < pl.length; i += 2) {
      const x0 = pl[i], y0 = pl[i + 1], x1 = pl[i + 2], y1 = pl[i + 3];
      const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / step));
      for (let k = pts ? 1 : 0; k <= n; k++) {
        const t = k / n, x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t;
        if (ok(x, y)) { if (!pts) pts = [x, y]; else pts.push(x, y); } else end();
      }
    }
    end();
    return runs;
  }

  return { RIB, polyLen, ribPaths, sampleRuns };
});
