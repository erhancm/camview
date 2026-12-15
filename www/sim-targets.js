/* CAMView — RF target helpers: which copper items are trace-like, and which
 * nets are copper pours that a single-line transmission-line model cannot
 * represent. Loaded as a classic script (window.SimTargets) and via require(). */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SimTargets = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // A pour is drawn as hundreds of hatch/stroke fragments spread over the
  // board. Signal nets stay far below this in practice: on the Arduino Uno
  // demo the pours have 9,156 and 517 pieces (16.4 m and 1.5 m of strokes),
  // the largest signal net 132 pieces (0.23 m).
  const POUR_MIN_PIECES = 250;
  const POUR_MIN_LEN_MM = 500;

  function traceLike(D, it) {
    return !!(it && it.t === 'poly' && it.pts && it.pts.length >= 4 && !it.fill && !it.neg && it.w > 0 &&
      D && D.layers && D.layers[it.L] && D.layers[it.L].copper && (!it.cls || /^(trace|line|copper)$/.test(it.cls)));
  }

  function strokeLenMm(it, k) {
    const p = it.pts;
    let len = 0;
    for (let i = 0; i + 3 < p.length; i += 2) len += Math.hypot(p[i + 2] - p[i], p[i + 3] - p[i + 1]) * k;
    return len;
  }

  function isPour(entry) {
    return !!entry && entry.pieces >= POUR_MIN_PIECES && entry.len >= POUR_MIN_LEN_MM;
  }

  // Per-net stats for every trace-like copper item, in the order the design
  // stores its items. `k` converts the model units to millimetres.
  function netTargets(D, k) {
    if (!D) return [];
    const scale = k || 1;
    const map = new Map();
    for (const it of D.items) {
      if (!it.net || !traceLike(D, it)) continue;
      let e = map.get(it.net);
      if (!e) { e = { net: it.net, len: 0, pieces: 0, layers: new Set() }; map.set(it.net, e); }
      e.len += strokeLenMm(it, scale);
      e.pieces++;
      e.layers.add(it.L);
    }
    const list = [...map.values()];
    for (const e of list) e.pour = isPour(e);
    return list;
  }

  return { POUR_MIN_PIECES, POUR_MIN_LEN_MM, traceLike, isPour, netTargets };
});
