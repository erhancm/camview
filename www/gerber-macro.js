/* CAMView — Gerber aperture-macro primitive geometry (codes 1–7, 20–22).
 *
 * Pure geometry: evaluates a macro's arithmetic expressions with the flash's
 * parameters and produces drawable items relative to the flash point. No DOM,
 * no network. Loaded as a classic script (window.GerberMacro) and via
 * require() in Node. The flash builder injects warn() and unit scale(). */
(function (root, factory) {
  const req = n => (typeof require === 'function' ? require(n) : null);
  const api = factory(root.GerberUtil || req('./gerber-util.js'));
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.GerberMacro = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (GerberUtil) {
  'use strict';
  const { MAX_POLYGON_SIDES, evalExpr, rectPts, regularPolygon, ringPts, rotatePts } = GerberUtil;
  // A moiré's ring count comes straight from the file; real ones have a
  // handful of rings. Cap it so "rings = 1000000000" cannot spin the loop.
  const MAX_MOIRE_RINGS = 256;

  function createMacroKit({ warn, scale }) {
    let macroWarned = false;

    // Build the shapes of one macro primitive at a flash point. `a` holds the
    // evaluated arguments; k converts file units to millimetres.
    function primitiveShapes(prim, a, px, py, k) {
      const at = pts => pts.map((v, i) => i % 2 ? py + v * k : px + v * k);
      if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(k)) {
        warn('Macro primitive with non-finite position or unit scale.');
        return [];
      }
      switch (prim.code) {
        case 1: { // circle: exposure, diameter, cx, cy, rotation
          const d = a[1], cx = a[2] || 0, cy = a[3] || 0, rot = a[4] || 0;
          if (!Number.isFinite(d) || !(d > 0)) { if (!Number.isFinite(d)) warn('Circle primitive with non-finite diameter.'); return []; }
          if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(rot)) { warn('Circle primitive with non-finite coordinates.'); return []; }
          const [rx, ry] = rotatePts([cx, cy], rot);
          return [{ t: 'circ', cx: px + rx * k, cy: py + ry * k, r: d * k / 2, w: 0, fill: true }];
        }
        case 2: case 20: { // vector line: exposure, width, x1,y1,x2,y2, rotation
          const w = a[1], x1 = a[2], y1 = a[3], x2 = a[4], y2 = a[5], rot = a[6] || 0;
          if (!Number.isFinite(w) || !(w > 0)) { if (!Number.isFinite(w)) warn('Vector-line primitive with non-finite width.'); return []; }
          if (![x1, y1, x2, y2, rot].every(Number.isFinite)) { warn('Vector-line primitive with non-finite coordinates.'); return []; }
          const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy);
          const nx = len ? -dy / len * w / 2 : 0, ny = len ? dx / len * w / 2 : 0;
          const pts = rotatePts([x1 - nx, y1 - ny, x1 + nx, y1 + ny, x2 + nx, y2 + ny, x2 - nx, y2 - ny], rot);
          return [{ t: 'poly', pts: at(pts), w: 0, closed: true, fill: true }];
        }
        case 3: case 21: { // centre line (3 = deprecated alias of 21): exposure, width, height, cx, cy, rotation
          const w = a[1], h = a[2], cx = a[3] || 0, cy = a[4] || 0, rot = a[5] || 0;
          if (!Number.isFinite(w) || !Number.isFinite(h)) { warn('Centre-line primitive with non-finite size.'); return []; }
          if (!(w > 0 && h > 0)) return [];
          if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(rot)) { warn('Centre-line primitive with non-finite coordinates.'); return []; }
          return [{ t: 'poly', pts: at(rotatePts(rectPts(cx, cy, w, h), rot)), w: 0, closed: true, fill: true }];
        }
        case 22: { // lower-left line (deprecated): exposure, width, height, x, y, rotation
          const w = a[1], h = a[2], lx = a[3] || 0, ly = a[4] || 0, rot = a[5] || 0;
          if (!Number.isFinite(w) || !Number.isFinite(h)) { warn('Lower-left primitive with non-finite size.'); return []; }
          if (!(w > 0 && h > 0)) return [];
          if (!Number.isFinite(lx) || !Number.isFinite(ly) || !Number.isFinite(rot)) { warn('Lower-left primitive with non-finite coordinates.'); return []; }
          return [{ t: 'poly', pts: at(rotatePts(rectPts(lx + w / 2, ly + h / 2, w, h), rot)), w: 0, closed: true, fill: true }];
        }
        case 4: { // outline: exposure, n, x0,y0, …, xn,yn (last = first), rotation
          if (!Number.isFinite(a[1])) { warn('Outline primitive with non-finite vertex count.'); return []; }
          let n = Math.round(a[1]);
          // Only the coordinate pairs present in the argument list can be
          // read. A corrupt n must not make the loop allocate 2n slots.
          const given = Math.max(0, Math.floor((a.length - 2) / 2));
          if (n > given) { warn('Outline primitive declares ' + n + ' vertices but has only ' + given + ' coordinate pairs.'); n = given; }
          const pts = [];
          for (let q = 0; q < n; q++) pts.push(a[2 + q * 2], a[3 + q * 2]);
          if (!pts.every(Number.isFinite)) { warn('Outline primitive with non-finite coordinates.'); return []; }
          const rotRaw = a[4 + n * 2];
          const rot = rotRaw == null ? 0 : rotRaw;
          if (!Number.isFinite(rot)) { warn('Outline primitive with non-finite rotation.'); return []; }
          if (n < 3) return [];
          return [{ t: 'poly', pts: at(rotatePts(pts, rot)), w: 0, closed: true, fill: true }];
        }
        case 5: { // polygon: exposure, vertices, cx, cy, diameter, rotation
          if (!Number.isFinite(a[1])) { warn('Polygon primitive with non-finite vertex count.'); return []; }
          let n = Math.round(a[1]), cx = a[2] || 0, cy = a[3] || 0, d = a[4], rot = a[5] || 0;
          if (n > MAX_POLYGON_SIDES) { warn('Polygon primitive with ' + n + ' vertices drawn with ' + MAX_POLYGON_SIDES + '.'); n = MAX_POLYGON_SIDES; }
          n = Math.max(3, n);
          if (!Number.isFinite(d) || !(d > 0)) { if (!Number.isFinite(d)) warn('Polygon primitive with non-finite diameter.'); return []; }
          if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(rot)) { warn('Polygon primitive with non-finite coordinates.'); return []; }
          // rotation is about the macro origin, so the centre turns too
          const [rx, ry] = rotatePts([cx, cy], rot);
          return [{ t: 'poly', pts: regularPolygon(px + rx * k, py + ry * k, n, d * k, rot), w: 0, closed: true, fill: true }];
        }
        case 6: { // moiré: cx, cy, outer, ring thickness, gap, rings, cross thickness/length, rotation
          const rawCx = a[0], rawCy = a[1];
          const cx = rawCx == null ? 0 : rawCx, cy = rawCy == null ? 0 : rawCy;
          const outer = a[2], thick = a[3], gap = a[4];
          let rings = Number.isFinite(a[5]) ? Math.max(1, Math.round(a[5])) : Math.max(1, Math.round(a[5] || 3));
          if (rings > MAX_MOIRE_RINGS) { warn('Moire primitive with ' + rings + ' rings drawn with ' + MAX_MOIRE_RINGS + '.'); rings = MAX_MOIRE_RINGS; }
          const ct = a[6] == null ? 0 : a[6], cl = a[7] == null ? 0 : a[7], rot = a[8] == null ? 0 : a[8];
          if (!Number.isFinite(cx) || !Number.isFinite(cy)) { warn('Moire primitive with non-finite centre.'); return []; }
          if (!Number.isFinite(outer) || !(outer > 0)) { if (!Number.isFinite(outer)) warn('Moire primitive with non-finite outer diameter.'); return []; }
          if (!Number.isFinite(thick) || !(thick > 0)) { if (!Number.isFinite(thick)) warn('Moire primitive with non-finite ring thickness.'); return []; }
          if (!Number.isFinite(gap) || gap < 0) { if (!Number.isFinite(gap)) warn('Moire primitive with non-finite gap.'); return []; }
          if (!Number.isFinite(ct) || !Number.isFinite(cl) || !Number.isFinite(rot)) { warn('Moire primitive with non-finite cross parameters.'); return []; }
          const shapes = [];
          for (let r = 0; r < rings; r++) {
            const ro = outer / 2 - r * (thick + gap), ri = ro - thick;
            if (ro <= 0 || ri <= 0) continue;
            const ring = ringPts(px + cx * k, py + cy * k, ro * k, ri * k, 64);
            shapes.push({ t: 'poly', pts: ring.pts, holes: ring.holes, w: 0, closed: true, fill: true });
          }
          if (ct > 0 && cl > 0) {
            shapes.push({ t: 'poly', pts: at(rotatePts([cx - cl / 2, cy, cx + cl / 2, cy], rot)), w: ct * k, closed: false, fill: false });
            shapes.push({ t: 'poly', pts: at(rotatePts([cx, cy - cl / 2, cx, cy + cl / 2], rot)), w: ct * k, closed: false, fill: false });
          }
          return shapes;
        }
        case 7: { // thermal (no exposure parameter): cx, cy, outer, inner, gap, rotation
          const rawCx = a[0], rawCy = a[1];
          const cx = rawCx == null ? 0 : rawCx, cy = rawCy == null ? 0 : rawCy;
          const ro = (a[2] == null ? 0 : a[2]) / 2, ri = Math.max(0, (a[3] == null ? 0 : a[3]) / 2), h = Math.max(0, (a[4] == null ? 0 : a[4]) / 2), rot = a[5] == null ? 0 : a[5];
          if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(ro) || !Number.isFinite(ri) || !Number.isFinite(h) || !Number.isFinite(rot)) {
            warn('Thermal primitive with non-finite input.');
            return [];
          }
          if (!(ro > 0) || ri >= ro) return [];
          // the ring less a cross of width gap: four pieces, one per quadrant
          if (h * Math.SQRT2 >= ro) return [];
          const ao = Math.asin(h / ro), seg = 16, shapes = [];
          for (let q = 0; q < 4; q++) {
            const loc = [];
            for (let i2 = 0; i2 <= seg; i2++) { const t = ao + (Math.PI / 2 - 2 * ao) * i2 / seg; loc.push(ro * Math.cos(t), ro * Math.sin(t)); }
            if (ri > h * Math.SQRT2) {
              const ai = Math.asin(h / ri);
              for (let i2 = seg; i2 >= 0; i2--) { const t = ai + (Math.PI / 2 - 2 * ai) * i2 / seg; loc.push(ri * Math.cos(t), ri * Math.sin(t)); }
            } else loc.push(h, h);
            const pts = rotatePts(rotatePts(loc, q * 90).map((v, i2) => (i2 % 2 ? cy : cx) + v), rot);
            shapes.push({ t: 'poly', pts: at(pts), w: 0, closed: true, fill: true });
          }
          return shapes;
        }
        default:
          if (!macroWarned) { warn('Aperture macro primitive ' + prim.code + ' is not supported; skipped.'); macroWarned = true; }
          return null;
      }
    }

    // Evaluate a macro at (px, py) with the aperture's parameters. Items keep
    // their macro order; exposure-off primitives are flagged `off` so the
    // renderer erases what the macro drew before them.
    function macroItems(macro, params, px, py) {
      const k = scale(), out = [], vars = {};
      (params || []).forEach((v, i) => { vars[i + 1] = v; });
      for (const prim of macro.prims) {
        const a = prim.args.map(v => evalExpr(v, vars));
        const exposure = prim.code === 6 || prim.code === 7 ? true : a[0] !== 0;
        const shapes = primitiveShapes(prim, a, px, py, k);
        if (!shapes) continue;
        for (const sh of shapes) { if (!exposure) sh.off = true; out.push(sh); }
      }
      return out;
    }

    return { macroItems };
  }

  return { createMacroKit };
});
