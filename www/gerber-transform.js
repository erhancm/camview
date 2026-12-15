/* CAMView — affine transforms for the Gerber parser.
 *
 * Deprecated image commands MI/SF/OF/IR/AS transform the whole image in the
 * spec's fixed order MI -> SF -> OF -> IR -> AS; LM/LR/LS transform the
 * current aperture about the flash point. Both compose into 2x3 affine
 * matrices: x' = a*x + b*y + e, y' = c*x + d*y + f.
 * Loaded as a classic script (window.GerberTransform) and via require().
 */
(function (root, factory) {
  const req = n => (typeof require === 'function' ? require(n) : null);
  const api = factory(root.GerberUtil || req('./gerber-util.js'));
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.GerberTransform = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (GerberUtil) {
  'use strict';
  const { EPS } = GerberUtil;

  // mul(p, q) applies q first, then p.
  const mul = (p, q) => ({
    a: p.a * q.a + p.b * q.c, b: p.a * q.b + p.b * q.d,
    c: p.c * q.a + p.d * q.c, d: p.c * q.b + p.d * q.d,
    e: p.a * q.e + p.b * q.f + p.e, f: p.c * q.e + p.d * q.f + p.f
  });
  const isIdentity = m => Math.abs(m.a - 1) < EPS && Math.abs(m.b) < EPS && Math.abs(m.c) < EPS &&
    Math.abs(m.d - 1) < EPS && Math.abs(m.e) < EPS && Math.abs(m.f) < EPS;
  const rotate = deg => {
    const t = deg * Math.PI / 180;
    return { a: Math.cos(t), b: -Math.sin(t), c: Math.sin(t), d: Math.cos(t), e: 0, f: 0 };
  };
  // linear part: mirror -> scale -> rotate -> swap axes
  const linear = (sx, sy, mirX, mirY, deg, swap) => {
    let m = { a: mirX ? -1 : 1, b: 0, c: 0, d: mirY ? -1 : 1, e: 0, f: 0 };
    if (sx !== 1 || sy !== 1) m = mul({ a: sx, b: 0, c: 0, d: sy, e: 0, f: 0 }, m);
    if (deg) m = mul(rotate(deg), m);
    if (swap) m = mul({ a: 0, b: 1, c: 1, d: 0, e: 0, f: 0 }, m);
    return m;
  };
  // img: { miA, miB, sfA, sfB, ofA, ofB, ir, swap }; offsets are in `unit` mm
  function imageMatrix(img, unit) {
    let m = linear(img.sfA, img.sfB, img.miA, img.miB, 0, false);
    if (img.ofA || img.ofB) m = mul({ a: 1, b: 0, c: 0, d: 1, e: img.ofA * unit, f: img.ofB * unit }, m);
    if (img.ir) m = mul(rotate(img.ir), m);
    if (img.swap) m = mul({ a: 0, b: 1, c: 1, d: 0, e: 0, f: 0 }, m);
    return m;
  }
  // Object transform about the aperture origin (= the flash point), or null.
  function objectMatrix(o, px, py) {
    if (!o.mirX && !o.mirY && !o.rot && Math.abs(o.scale - 1) < EPS) return null;
    const m = linear(o.scale, o.scale, o.mirX, o.mirY, o.rot, false);
    m.e = px - (m.a * px + m.b * py);
    m.f = py - (m.c * px + m.d * py);
    return m;
  }
  // Transform one parsed item in place (circle, polygon/region, flash anchor,
  // X3 placement). Stroke widths and radii scale by sqrt(|det|): exact for a
  // uniform scale, a documented approximation for a non-uniform one.
  function applyItem(it, m) {
    if (!m) return it;
    const k = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));
    const mapPts = pts => {
      const out = new Array(pts.length);
      for (let i = 0; i < pts.length; i += 2) {
        const x = pts[i], y = pts[i + 1];
        out[i] = m.a * x + m.b * y + m.e;
        out[i + 1] = m.c * x + m.d * y + m.f;
      }
      return out;
    };
    if (it.t === 'circ') {
      const x = it.cx, y = it.cy;
      it.cx = m.a * x + m.b * y + m.e; it.cy = m.c * x + m.d * y + m.f;
      it.r *= k;
    } else if (it.pts) {
      it.pts = mapPts(it.pts);
      if (it.holes) it.holes = it.holes.map(mapPts);
      if (it.w) it.w *= k;
    }
    if (it.wx !== undefined) {
      const x = it.wx, y = it.wy;
      it.wx = m.a * x + m.b * y + m.e; it.wy = m.c * x + m.d * y + m.f;
    }
    if (it.place) {
      const x = it.place.x, y = it.place.y;
      it.place.x = m.a * x + m.b * y + m.e; it.place.y = m.c * x + m.d * y + m.f;
    }
    return it;
  }

  return { mul, isIdentity, rotate, linear, imageMatrix, objectMatrix, applyItem };
});
