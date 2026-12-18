/* CAMView — Gerber aperture flash builder, split out of gerber-parse.js.
 *
 * Turns a selected aperture definition (standard C/R/O/P, block %AB, or
 * aperture macro) plus a flash point into drawable items. Pure geometry:
 * no DOM, no network. Loaded as a classic script (window.GerberAperture) and
 * via require() in Node. The parser injects its warn() collector and unit
 * scale() so warnings and mm/inch stay consistent with the file. */
(function (root, factory) {
  const req = n => (typeof require === 'function' ? require(n) : null);
  const api = factory(root.GerberUtil || req('./gerber-util.js'),
            root.GerberMacro || req('./gerber-macro.js'));
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.GerberAperture = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (GerberUtil, GerberMacro) {
  'use strict';
  const { MAX_POLYGON_SIDES, bboxOf, circlePts, rectPts, regularPolygon, stadiumPts } = GerberUtil;
  const { createMacroKit } = GerberMacro;

  function createApertureKit({ warn, scale }) {
    const { macroItems } = createMacroKit({ warn, scale });
    // A macro's geometry depends only on its definition, the aperture's
    // parameters and the unit scale — not on where it is flashed. Re-evaluating
    // the expressions for every flash made a board of 1M star flashes spend
    // most of its parse time in evalExpr; build the shape at the origin once
    // per aperture and shift copies to each flash point.
    const macroCache = new WeakMap();
    function apValue(ap, idx, def = 0) {
      const v = ap && ap.params && ap.params[idx];
      return v === undefined ? def : v;
    }
    // Move a plain object (a stored block child) by dx/dy. Used when a block
    // aperture is flashed: its contents are stored once, at the definition
    // origin, and copied to every flash.
    // Shift a point list by dx/dy without allocating a closure per coordinate.
    function shiftPts(p, dx, dy) {
      const n = p.length, q = new Array(n);
      for (let i = 0; i < n; i += 2) { q[i] = p[i] + dx; q[i + 1] = p[i + 1] + dy; }
      return q;
    }
    function shiftItem(it, dx, dy) {
      const c = Object.assign({}, it);
      if (c.t === 'circ') { c.cx += dx; c.cy += dy; }
      else if (c.pts) c.pts = shiftPts(c.pts, dx, dy);
      if (c.holes) c.holes = c.holes.map(h => shiftPts(h, dx, dy));
      if (c.wx !== undefined) { c.wx += dx; c.wy += dy; }
      // A pure translation moves the bounding box too — no need to rescan the
      // points. Base shapes carry a precomputed bb (see macroCache).
      if (c.bb) c.bb = [it.bb[0] + dx, it.bb[1] + dy, it.bb[2] + dx, it.bb[3] + dy];
      return c;
    }

    function flashItems(ap, px, py) {
      if (!ap) { warn('Flash without a selected aperture ignored.'); return []; }
      const k = scale();
      // a standard aperture's round hole (its last parameter) is a hole in the flash, not a clear object
      const holed = (it, idx) => { const hd = apValue(ap, idx, 0) * k; if (hd > 0) it.holes = [circlePts(px, py, hd / 2)]; return [it]; };
      switch (ap.type) {
        case 'C': {
          const d = apValue(ap, 0);
          if (!(d > 0)) { warn('Zero-size circle aperture ignored.'); return []; }
          if (apValue(ap, 1, 0) > 0) return holed({ t: 'poly', pts: circlePts(px, py, d * k / 2), w: 0, closed: true, fill: true }, 1);
          return [{ t: 'circ', cx: px, cy: py, r: d * k / 2, w: 0, fill: true }];
        }
        case 'R': {
          const w = apValue(ap, 0), h = apValue(ap, 1, w);
          if (!(w > 0) || !(h > 0)) return [];
          return holed({ t: 'poly', pts: rectPts(px, py, w * k, h * k), w: 0, closed: true, fill: true }, 2);
        }
        case 'O': {
          const w = apValue(ap, 0), h = apValue(ap, 1, w);
          if (!(w > 0) || !(h > 0)) return [];
          return holed({ t: 'poly', pts: stadiumPts(px, py, w * k, h * k), w: 0, closed: true, fill: true }, 2);
        }
        case 'P': {
          const d = apValue(ap, 0), rot = apValue(ap, 2, 0);
          let n = Math.round(apValue(ap, 1, 3));
          if (!Number.isFinite(n)) { warn('Polygon aperture with a non-finite side count ignored.'); return []; }
          if (n > MAX_POLYGON_SIDES) { warn('Polygon aperture with ' + n + ' sides drawn with ' + MAX_POLYGON_SIDES + '.'); n = MAX_POLYGON_SIDES; }
          n = Math.max(3, n);
          if (!(d > 0)) return [];
          return holed({ t: 'poly', pts: regularPolygon(px, py, n, d * k, rot), w: 0, closed: true, fill: true }, 3);
        }
        case 'BLOCK': {
          // Block aperture (%AB): the stored children were drawn at the block
          // origin, so a flash simply translates each of them to (px, py).
          const out = [];
          for (const c of ap.children || []) out.push(shiftItem(c, px, py));
          return out;
        }
        default: {
          if (!ap.macro) { warn('Unknown aperture type "' + ap.type + '" ignored.'); return []; }
          let base = macroCache.get(ap);
          if (!base || base.k !== k) {
            base = { k, shapes: macroItems(ap.macro, ap.params, 0, 0) };
            // Cache the origin bbox once per aperture so each flash only has
            // to translate it instead of rescanning every vertex.
            for (const sh of base.shapes) if (!sh.bb) sh.bb = bboxOf(sh);
            macroCache.set(ap, base);
          }
          return base.shapes.map(c => shiftItem(c, px, py));
        }
      }
    }
    return { apValue, shiftItem, flashItems };
  }

  return { createApertureKit };
});
