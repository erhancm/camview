'use strict';
// Deterministic trace workload for the 3D outline tracer (board3d-trace.js).
// Used by bench-node.js and bench-browser.mjs so both measure the same raster
// and the same operations the 3D view performs: traceChannel + layerState +
// splitAtLayers.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PerfTraceWorkload = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  function raster(W, H) {
    const v = new Uint8Array(W * H);
    const cx = W / 2, cy = H / 2, maxR = Math.min(W, H) * 0.45;
    for (let j = 0; j < H; j++) {
      for (let i = 0; i < W; i++) {
        const dx = i - cx, dy = j - cy, d = Math.sqrt(dx * dx + dy * dy);
        const ring = d > maxR * 0.25 && d < maxR && (Math.floor(d / 24) & 1);
        const grid = (i % 53) < 10 || (j % 47) < 9;
        const diag = Math.abs(i - j) < 7 || Math.abs(i + j - W) < 7;
        v[j * W + i] = ring || grid || diag ? 255 : 0;
      }
    }
    return v;
  }
  function measure(T, W = 1024, H = 1024) {
    const v = raster(W, H);
    const px = new Uint8Array(W * H * 4);
    for (let i = 0, p = 0; i < v.length; i++, p += 4) {
      px[p] = v[i]; px[p + 1] = 255 - v[i]; px[p + 2] = (v[(i + 17) % v.length]); px[p + 3] = 255;
    }
    const t0 = performance.now();
    const chains = T.traceChannel(v, W, H, 0.2);
    const state = T.layerState(px, W, H);
    let pts = 0;
    for (const c of chains) pts += T.splitAtLayers(c.pts, c.closed, state, 0, 0.5, 0.5).length;
    const ms = performance.now() - t0;
    return { ms, chains: chains.length, pts };
  }
  return { raster, measure };
});
