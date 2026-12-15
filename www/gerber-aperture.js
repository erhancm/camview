/* CAMView — Gerber aperture flash builder, split out of gerber-parse.js.
 *
 * Turns a selected aperture definition (standard C/R/O/P, block %AB, or
 * aperture macro) plus a flash point into drawable items. Pure geometry:
 * no DOM, no network. Loaded as a classic script (window.GerberAperture) and
 * via require() in Node. The parser injects its warn() collector and unit
 * scale() so warnings and mm/inch stay consistent with the file. */
(function (root, factory) {
  const req = n => (typeof require === 'function' ? require(n) : null);
  const api = factory(root.GerberUtil || req('./gerber-util.js'));
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.GerberAperture = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (GerberUtil) {
  'use strict';
  const { bboxOf, circlePts, evalExpr, rectPts, regularPolygon, ringPts, rotatePts, stadiumPts } = GerberUtil;

  function createApertureKit({ warn, scale }) {
    let macroWarned = false;
    function apValue(ap, idx, def = 0) {
      const v = ap && ap.params && ap.params[idx];
      return v === undefined ? def : v;
    }
    // Move a plain object (a stored block child) by dx/dy. Used when a block
    // aperture is flashed: its contents are stored once, at the definition
    // origin, and copied to every flash.
    function shiftItem(it, dx, dy) {
      const c = Object.assign({}, it);
      if (c.t === 'circ') { c.cx += dx; c.cy += dy; }
      else if (c.pts) c.pts = c.pts.map((v, i) => v + (i % 2 ? dy : dx));
      if (c.holes) c.holes = c.holes.map(h => h.map((v, i) => v + (i % 2 ? dy : dx)));
      if (c.wx !== undefined) { c.wx += dx; c.wy += dy; }
      if (c.bb) c.bb = bboxOf(c);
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
          const d = apValue(ap, 0), n = Math.max(3, Math.round(apValue(ap, 1, 3))), rot = apValue(ap, 2, 0);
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
          const macro = ap.macro;
          if (!macro) { warn('Unknown aperture type "' + ap.type + '" ignored.'); return []; }
          const out = [];
          const vars = {};
          (ap.params || []).forEach((v, i) => { vars[i + 1] = v; });
          for (const prim of macro.prims) {
            const a = prim.args.map(v => evalExpr(v, vars));
            const exposure = prim.code === 6 || prim.code === 7 ? true : a[0] !== 0;
            let shapes = [];
            switch (prim.code) {
              case 1: { // circle: exposure, diameter, cx, cy, rotation
                const d = a[1], cx = a[2] || 0, cy = a[3] || 0, rot = a[4] || 0;
                if (d > 0) { const [rx, ry] = rotatePts([cx, cy], rot); shapes.push({ t: 'circ', cx: px + rx * k, cy: py + ry * k, r: d * k / 2, w: 0, fill: true }); }
                break;
              }
              case 2: case 20: { // vector line: exposure, width, x1,y1,x2,y2, rotation
                const w = a[1], x1 = a[2], y1 = a[3], x2 = a[4], y2 = a[5], rot = a[6] || 0;
                if (w > 0) {
                  const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy);
                  const nx = len ? -dy / len * w / 2 : 0, ny = len ? dx / len * w / 2 : 0;
                  const pts = rotatePts([x1 - nx, y1 - ny, x1 + nx, y1 + ny, x2 + nx, y2 + ny, x2 - nx, y2 - ny], rot);
                  shapes.push({ t: 'poly', pts: pts.map((v, i2) => i2 % 2 ? py + v * k : px + v * k), w: 0, closed: true, fill: true });
                }
                break;
              }
              case 21: { // centre line: exposure, width, height, cx, cy, rotation
                const w = a[1], h = a[2], cx = a[3] || 0, cy = a[4] || 0, rot = a[5] || 0;
                if (w > 0 && h > 0) {
                  const pts = rotatePts(rectPts(cx, cy, w, h), rot);
                  shapes.push({ t: 'poly', pts: pts.map((v, i2) => i2 % 2 ? py + v * k : px + v * k), w: 0, closed: true, fill: true });
                }
                break;
              }
              case 22: { // lower-left line (deprecated): exposure, width, height, x, y (lower-left corner), rotation
                const w = a[1], h = a[2], lx = a[3] || 0, ly = a[4] || 0, rot = a[5] || 0;
                if (w > 0 && h > 0) {
                  const pts = rotatePts(rectPts(lx + w / 2, ly + h / 2, w, h), rot);
                  shapes.push({ t: 'poly', pts: pts.map((v, i2) => i2 % 2 ? py + v * k : px + v * k), w: 0, closed: true, fill: true });
                }
                break;
              }
              case 4: { // outline: exposure, n, x0,y0, …, xn,yn (n + 1 points, the last = the first), rotation
                const n = Math.round(a[1]), rot = a[4 + n * 2] || 0, pts = [];
                for (let q = 0; q < n; q++) pts.push(a[2 + q * 2], a[3 + q * 2]);
                if (n >= 3) {
                  const rp = rotatePts(pts, rot);
                  shapes.push({ t: 'poly', pts: rp.map((v, i2) => i2 % 2 ? py + v * k : px + v * k), w: 0, closed: true, fill: true });
                }
                break;
              }
              case 5: { // polygon: exposure, vertices, cx, cy, diameter, rotation
                const n = Math.max(3, Math.round(a[1])), cx = a[2] || 0, cy = a[3] || 0, d = a[4], rot = a[5] || 0;
                // rotation is about the macro origin, so the centre turns too
                if (d > 0) { const [rx, ry] = rotatePts([cx, cy], rot); shapes.push({ t: 'poly', pts: regularPolygon(px + rx * k, py + ry * k, n, d * k, rot), w: 0, closed: true, fill: true }); }
                break;
              }
              case 6: { // moiré: cx, cy, outer, ring thickness, gap, rings, cross thickness/length, rotation
                const cx = a[0] || 0, cy = a[1] || 0, outer = a[2], thick = a[3], gap = a[4], rings = Math.max(1, Math.round(a[5] || 3));
                const ct = a[6] || 0, cl = a[7] || 0, rot = a[8] || 0;
                for (let r = 0; r < rings; r++) {
                  const ro = outer / 2 - r * (thick + gap), ri = ro - thick;
                  if (ro <= 0 || ri <= 0) continue;
                  const ring = ringPts(px + cx * k, py + cy * k, ro * k, ri * k, 64);
                  shapes.push({ t: 'poly', pts: ring.pts, holes: ring.holes, w: 0, closed: true, fill: true });
                }
                if (ct > 0 && cl > 0) {
                  let pts = [cx - cl / 2, cy, cx + cl / 2, cy];
                  pts = rotatePts(pts, rot);
                  shapes.push({ t: 'poly', pts: pts.map((v, i2) => i2 % 2 ? py + v * k : px + v * k), w: ct * k, closed: false, fill: false });
                  let pts2 = [cx, cy - cl / 2, cx, cy + cl / 2];
                  pts2 = rotatePts(pts2, rot);
                  shapes.push({ t: 'poly', pts: pts2.map((v, i2) => i2 % 2 ? py + v * k : px + v * k), w: ct * k, closed: false, fill: false });
                }
                break;
              }
              case 7: { // thermal (no exposure parameter): cx, cy, outer, inner, gap, rotation
                const cx = a[0] || 0, cy = a[1] || 0, ro = (a[2] || 0) / 2, ri = Math.max(0, (a[3] || 0) / 2), h = Math.max(0, (a[4] || 0) / 2), rot = a[5] || 0;
                if (!(ro > 0) || ri >= ro) break;
                // the ring less a cross of width gap: four pieces, one per quadrant
                if (h * Math.SQRT2 >= ro) break;
                const ao = Math.asin(h / ro), seg = 16;
                for (let q = 0; q < 4; q++) {
                  const loc = [];
                  for (let i2 = 0; i2 <= seg; i2++) { const t = ao + (Math.PI / 2 - 2 * ao) * i2 / seg; loc.push(ro * Math.cos(t), ro * Math.sin(t)); }
                  if (ri > h * Math.SQRT2) {
                    const ai = Math.asin(h / ri);
                    for (let i2 = seg; i2 >= 0; i2--) { const t = ai + (Math.PI / 2 - 2 * ai) * i2 / seg; loc.push(ri * Math.cos(t), ri * Math.sin(t)); }
                  } else loc.push(h, h);
                  const pts = rotatePts(rotatePts(loc, q * 90).map((v, i2) => (i2 % 2 ? cy : cx) + v), rot);
                  shapes.push({ t: 'poly', pts: pts.map((v, i2) => i2 % 2 ? py + v * k : px + v * k), w: 0, closed: true, fill: true });
                }
                break;
              }
              default:
                if (!macroWarned) { warn('Aperture macro primitive ' + prim.code + ' is not supported; skipped.'); macroWarned = true; }
                continue;
            }
            // Exposure off erases what the macro drew before it. Drawn with the
            // flash's opposite polarity, in order; exact unless the flash lands
            // on other copper inside its cleared parts.
            for (const sh of shapes) { if (!exposure) sh.off = true; out.push(sh); }
          }
          return out;
        }
      }
    }
    return { apValue, shiftItem, flashItems };
  }

  return { createApertureKit };
});
