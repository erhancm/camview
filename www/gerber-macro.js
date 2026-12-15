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
  const { evalExpr, rectPts, regularPolygon, ringPts, rotatePts } = GerberUtil;

  function createMacroKit({ warn, scale }) {
    let macroWarned = false;

    // Build the shapes of one macro primitive at a flash point. `a` holds the
    // evaluated arguments; k converts file units to millimetres.
    function primitiveShapes(prim, a, px, py, k) {
      const at = pts => pts.map((v, i) => i % 2 ? py + v * k : px + v * k);
      switch (prim.code) {
        case 1: { // circle: exposure, diameter, cx, cy, rotation
          const d = a[1], cx = a[2] || 0, cy = a[3] || 0, rot = a[4] || 0;
          if (!(d > 0)) return [];
          const [rx, ry] = rotatePts([cx, cy], rot);
          return [{ t: 'circ', cx: px + rx * k, cy: py + ry * k, r: d * k / 2, w: 0, fill: true }];
        }
        case 2: case 20: { // vector line: exposure, width, x1,y1,x2,y2, rotation
          const w = a[1], x1 = a[2], y1 = a[3], x2 = a[4], y2 = a[5], rot = a[6] || 0;
          if (!(w > 0)) return [];
          const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy);
          const nx = len ? -dy / len * w / 2 : 0, ny = len ? dx / len * w / 2 : 0;
          const pts = rotatePts([x1 - nx, y1 - ny, x1 + nx, y1 + ny, x2 + nx, y2 + ny, x2 - nx, y2 - ny], rot);
          return [{ t: 'poly', pts: at(pts), w: 0, closed: true, fill: true }];
        }
        case 21: { // centre line: exposure, width, height, cx, cy, rotation
          const w = a[1], h = a[2], cx = a[3] || 0, cy = a[4] || 0, rot = a[5] || 0;
          if (!(w > 0 && h > 0)) return [];
          return [{ t: 'poly', pts: at(rotatePts(rectPts(cx, cy, w, h), rot)), w: 0, closed: true, fill: true }];
        }
        case 22: { // lower-left line (deprecated): exposure, width, height, x, y, rotation
          const w = a[1], h = a[2], lx = a[3] || 0, ly = a[4] || 0, rot = a[5] || 0;
          if (!(w > 0 && h > 0)) return [];
          return [{ t: 'poly', pts: at(rotatePts(rectPts(lx + w / 2, ly + h / 2, w, h), rot)), w: 0, closed: true, fill: true }];
        }
        case 4: { // outline: exposure, n, x0,y0, …, xn,yn (last = first), rotation
          const n = Math.round(a[1]), rot = a[4 + n * 2] || 0, pts = [];
          for (let q = 0; q < n; q++) pts.push(a[2 + q * 2], a[3 + q * 2]);
          if (n < 3) return [];
          return [{ t: 'poly', pts: at(rotatePts(pts, rot)), w: 0, closed: true, fill: true }];
        }
        case 5: { // polygon: exposure, vertices, cx, cy, diameter, rotation
          const n = Math.max(3, Math.round(a[1])), cx = a[2] || 0, cy = a[3] || 0, d = a[4], rot = a[5] || 0;
          if (!(d > 0)) return [];
          // rotation is about the macro origin, so the centre turns too
          const [rx, ry] = rotatePts([cx, cy], rot);
          return [{ t: 'poly', pts: regularPolygon(px + rx * k, py + ry * k, n, d * k, rot), w: 0, closed: true, fill: true }];
        }
        case 6: { // moiré: cx, cy, outer, ring thickness, gap, rings, cross thickness/length, rotation
          const cx = a[0] || 0, cy = a[1] || 0, outer = a[2], thick = a[3], gap = a[4], rings = Math.max(1, Math.round(a[5] || 3));
          const ct = a[6] || 0, cl = a[7] || 0, rot = a[8] || 0;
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
          const cx = a[0] || 0, cy = a[1] || 0, ro = (a[2] || 0) / 2, ri = Math.max(0, (a[3] || 0) / 2), h = Math.max(0, (a[4] || 0) / 2), rot = a[5] || 0;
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
