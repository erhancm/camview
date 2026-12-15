/* CAMView — Gerber (RS-274X/X2), Excellon and job-file parsers.
 *
 * Part of gerber.js, split out by topic: gerber.js re-exports the public API.
 * Loaded as a classic script (window.GerberParse) and via require() in Node. */
(function (root, factory) {
  const req = n => (typeof require === 'function' ? require(n) : null);
  const api = factory(root.GerberUtil || req('./gerber-util.js'), root.GerberTransform || req('./gerber-transform.js'));
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.GerberParse = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (GerberUtil, GerberTransform) {
  'use strict';
  const {
    EPS, MM_PER_INCH, TAU, bboxOf, circlePts, convexHull, evalExpr, rectPts, regularPolygon, ringPts, rotatePts,
    stadiumPts, tokens, unionBB
  } = GerberUtil;
  const { isIdentity, imageMatrix, objectMatrix, applyItem } = GerberTransform;

  // ---------- Gerber parser ----------
  function parseGerber(text, name) {
    text = String(text).replace(/^\uFEFF/, '');
    const items = [], warnings = [], attrs = {}, apertures = {}, macros = {};
    let unit = 1, unitKnown = false, fmt = null, fmtKnown = false;
    let x = 0, y = 0, op = null, interp = 1, quad = 'multi', absolute = true;
    let region = false, contour = [], regionNeg = false;
    let polarity = 'dark', current = null, pendingAper = {}, obj = {};
    let imageNeg = false;
    // Deprecated image transforms (MI/SF/OF/IR/AS) apply to the whole image in
    // the order fixed by the spec (MI, SF, OF, IR, AS), not in file order.
    // LM/LR/LS are per-object aperture transforms about the flash point.
    const img = { miA: 0, miB: 0, sfA: 1, sfB: 1, ofA: 0, ofB: 0, ir: 0, swap: false };
    const objXf = { mirX: false, mirY: false, rot: 0, scale: 1 };
    let imgM; // cached image matrix: undefined = stale, null = identity
    let sawContent = false, macroWarned = false, nonRoundWarn = false;
    const aperFunctions = new Set();
    const warn = m => { if (warnings.length < 80 && !warnings.includes(m)) warnings.push(m); };
    const scale = () => unit;
    const setUnit = (u, why) => { unit = u; unitKnown = true; attrs.units ||= why; };

    function resetFmt() { fmt = null; }
    const coord = (s, axis) => {
      if (s === undefined || s === null || s === '') return null;
      const sign = s[0] === '-' ? -1 : 1;
      const raw = s.replace(/^[+-]/, '');
      if (raw.includes('.')) return sign * parseFloat(raw) * scale();
      if (!fmt) return sign * parseInt(raw, 10) * scale(); // last-resort; caller warns below
      let d = raw;
      const total = (fmt[axis + 'i'] || 0) + (fmt[axis + 'd'] || 0);
      if (total > 0) {
        if (fmt.zero === 'T') d = d.padEnd(total, '0');
        else d = d.padStart(total, '0');
      }
      return sign * parseInt(d || '0', 10) / Math.pow(10, fmt[axis + 'd'] || 0) * scale();
    };
    const dist = (ax, ay, bx, by) => Math.hypot(bx - ax, by - ay);

    function arcPoints(x0, y0, x1, y1, i, j, cw) {
      let cx = x0 + i, cy = y0 + j, r = Math.hypot(i, j);
      if (r < EPS && dist(x0, y0, x1, y1) < EPS) return [x0, y0];
      if (r < EPS) return null;
      if (quad === 'single') {
        // G74: I/J magnitudes, sign of the centre is ambiguous. Pick the
        // candidate whose two radii and sub-90-degree sweep best agree.
        let best = null;
        for (const [si, sj] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
          const ccx = x0 + Math.abs(i) * si, ccy = y0 + Math.abs(j) * sj;
          const r0 = dist(x0, y0, ccx, ccy), r1 = dist(x1, y1, ccx, ccy);
          if (r0 < EPS) continue;
          let a0 = Math.atan2(y0 - ccy, x0 - ccx), a1 = Math.atan2(y1 - ccy, x1 - ccx);
          let d = a1 - a0;
          if (cw) { while (d >= 0) d -= TAU; } else { while (d <= 0) d += TAU; }
          const err = Math.abs(r0 - r1) / r0 + (Math.abs(d) > Math.PI / 2 + 1e-6 ? 1 : 0);
          if (!best || err < best.err) best = { ccx, ccy, r: r0, d, err };
        }
        if (!best) return null;
        cx = best.ccx; cy = best.ccy; r = best.r;
        return sampleArc(cx, cy, r, x0, y0, x1, y1, cw);
      }
      return sampleArc(cx, cy, r, x0, y0, x1, y1, cw);
    }
    function sampleArc(cx, cy, r, x0, y0, x1, y1, cw) {
      const a0 = Math.atan2(y0 - cy, x0 - cx), a1 = Math.atan2(y1 - cy, x1 - cx);
      let d = a1 - a0;
      if (cw) { if (d >= -EPS) d -= TAU; } else { if (d <= EPS) d += TAU; }
      const n = Math.max(6, Math.ceil(Math.abs(d) / (Math.PI / 36)));
      const pts = [x0, y0];
      for (let k = 1; k <= n; k++) {
        const a = a0 + d * k / n;
        pts.push(cx + r * Math.cos(a), cy + r * Math.sin(a));
      }
      return pts;
    }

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
    // Cached image matrix from the MI/SF/OF/IR/AS state (null until set).
    function imageXf() {
      if (imgM === undefined) {
        const m = imageMatrix(img, scale());
        imgM = isIdentity(m) ? null : m;
      }
      return imgM;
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
    function strokeWidth(ap) {
      if (!ap) return 0;
      const k = scale();
      switch (ap.type) {
        case 'C': return apValue(ap, 0) * k;
        case 'R': case 'O': return Math.min(apValue(ap, 0), apValue(ap, 1, apValue(ap, 0))) * k;
        case 'P': return apValue(ap, 0) * k;
        default: {
          if (!nonRoundWarn) { warn('Non-circular aperture used for a draw; round stroke width is approximate.'); nonRoundWarn = true; }
          const shapes = flashItems(ap, 0, 0).filter(sh => !sh.off);
          const bb = unionBB(shapes.map(bboxOf));
          return bb ? Math.min(bb[2] - bb[0], bb[3] - bb[1]) : 0;
        }
      }
    }
    function emit(it) {
      const m = imageXf();
      if (m) applyItem(it, m);
      it.bb = bboxOf(it);
      let neg = region ? (regionNeg || polarity === 'clear') : polarity === 'clear';
      if (it.off) { neg = !neg; delete it.off; }
      if (neg) it.neg = true;
      if (obj.N) it.net = obj.N;
      if (obj.C) it.comp = obj.C;
      items.push(it);
      sawContent = true;
    }
    // A non-circular standard aperture (R/O/P) dragged along a draw paints the
    // Minkowski sum of the aperture and the segment: for these convex shapes,
    // the convex hull of the aperture placed at both segment ends. The
    // aperture keeps its LM/LR/LS orientation while sweeping, so a rotated
    // rectangle leaves a rotated band instead of an axis-aligned one.
    function sweepStroke(ap, pts) {
      if (!ap || !/^[ROP]$/.test(ap.type)) return null;
      const base = flashItems(ap, 0, 0);
      if (base.length !== 1 || base[0].t !== 'poly' || !base[0].pts) return null;
      const shape = { t: 'poly', pts: base[0].pts.slice() };
      const om = objectMatrix(objXf, 0, 0);
      if (om) applyItem(shape, om);
      const at = (dx, dy) => shape.pts.map((v, i) => v + (i % 2 ? dy : dx));
      const out = [];
      for (let i = 0; i + 3 < pts.length; i += 2) {
        const ax = pts[i], ay = pts[i + 1], bx = pts[i + 2], by = pts[i + 3];
        let p;
        if (Math.hypot(bx - ax, by - ay) < EPS) p = at(ax, ay);
        else p = convexHull(at(ax, ay).concat(at(bx, by)));
        if (p.length >= 6) out.push({ t: 'poly', pts: p, w: 0, closed: true, fill: true, cls: 'trace' });
      }
      return out;
    }
    function addStroke(pts, ap) {
      if (pts.length < 4) return;
      const swept = sweepStroke(ap, pts);
      if (swept && swept.length) { for (const it of swept) emit(it); return; }
      // A zero-width aperture is technically invalid but common on outline
      // layers (Eagle .gko); draw a hairline rather than dropping the outline.
      const w = strokeWidth(ap) * objXf.scale;
      emit({ t: 'poly', pts, w: w > 0 ? w : 0, closed: false, fill: false, cls: 'trace' });
    }
    function finishRegion() {
      if (contour.length >= 6) {
        emit({ t: 'poly', pts: contour.slice(), w: 0, closed: true, fill: true, cls: 'copper' });
      }
      contour = [];
      region = false;
    }

    function handleAttr(body) {
      const comma = body.indexOf(',');
      const key = (comma < 0 ? body : body.slice(0, comma)).trim();
      const val = comma < 0 ? '' : body.slice(comma + 1).trim();
      if (/^TF\./.test(key)) { attrs[key.slice(3)] = val; return; }
      if (/^TA\./.test(key)) {
        pendingAper[key.slice(3)] = val;
        if (key.slice(3) === 'AperFunction') for (const v of String(val).split(',')) if (v.trim()) aperFunctions.add(v.trim());
        return;
      }
      if (/^TO\./.test(key)) { obj[key.slice(3)] = val; return; }
      if (key === 'TD' || /^TD\./.test(key)) {
        if (key === 'TD' || body === 'TD') { obj = {}; pendingAper = {}; }
        else { const k = key.slice(3); delete obj[k]; delete pendingAper[k]; }
      }
    }

    let sr = null;
    function closeSR() {
      if (!sr) return;
      if (region) finishRegion();
      const block = items.slice(sr.start);
      for (let iy = 0; iy < sr.ny; iy++) for (let ix = 0; ix < sr.nx; ix++) {
        if (!ix && !iy) continue;
        const dx = ix * sr.dx, dy = iy * sr.dy;
        for (const it of block) {
          const c = Object.assign({}, it);
          if (c.t === 'circ') { c.cx += dx; c.cy += dy; }
          else { c.pts = c.pts.map((v, i) => v + (i % 2 ? dy : dx)); if (c.holes) c.holes = c.holes.map(h => h.map((v, i) => v + (i % 2 ? dy : dx))); }
          if (c.wx !== undefined) { c.wx += dx; c.wy += dy; }
          c.bb = bboxOf(c);
          items.push(c);
        }
      }
      sr = null;
    }

    // Area blocks (%ABD<n>*% … %AB*%): collect the objects drawn between the
    // markers into an aperture of type BLOCK, so a later flash of that D-code
    // stamps the whole group at the flash point (nests to any depth).
    const abStack = [];
    function openAB(d) {
      if (region) finishRegion();
      closeSR();
      abStack.push({ d, start: items.length, attrs: Object.assign({}, pendingAper) });
      pendingAper = {};
    }
    function closeAB() {
      const b = abStack.pop();
      if (!b) { warn('Area block end (AB) without a start; ignored.'); return; }
      if (region) finishRegion();
      closeSR();
      const children = items.splice(b.start).map(it => {
        const c = Object.assign({}, it);
        // object/component attributes belong to the flash, not the definition
        delete c.net; delete c.comp; delete c.place;
        return c;
      });
      if (!b.d) { warn('Area block without a D-code; ignored.'); return; }
      apertures[b.d] = { d: b.d, type: 'BLOCK', params: [], attrs: b.attrs, macro: null, children };
    }

    for (const tok of tokens(text)) {
      let body = tok.body.trim();
      if (!body) continue;
      if (tok.ext) {
        if (/^AM/.test(body)) {
          const parts = body.split('*').map(s => s.trim()).filter(Boolean);
          const macroName = (parts.shift() || '').replace(/^AM/, '');
          const prims = [];
          for (const line of parts) {
            if (/^0(\s|,|$)/.test(line)) continue; // macro comment
            const f = line.split(',').map(s => s.trim());
            const code = +f[0];
            if (code > 0) prims.push({ code, args: f.slice(1) });
          }
          if (macroName) macros[macroName] = { name: macroName, prims };
          continue;
        }
        for (const part of body.split('*')) {
          const b = part.trim();
          if (!b) continue;
          if (/^FS/.test(b)) {
            const m = /^FS([LT])([AI])X(\d)(\d)Y(\d)(\d)/.exec(b);
            if (m) { fmt = { zero: m[1], abs: m[2] === 'A', xi: +m[3], xd: +m[4], yi: +m[5], yd: +m[6] }; fmtKnown = true; absolute = fmt.abs; }
            else warn('Unrecognised format statement: ' + b);
          } else if (/^MO/.test(b)) {
            if (/^MOMM/.test(b)) setUnit(1, 'mm');
            else if (/^MOIN/.test(b)) setUnit(MM_PER_INCH, 'inch');
            else warn('Unrecognised unit statement: ' + b);
          } else if (/^AD/.test(b)) {
            const m = /^ADD(\d+)([A-Za-z0-9_$.]+)(?:,(.*))?$/.exec(b);
            if (!m) { warn('Unrecognised aperture definition: ' + b); continue; }
            const d = +m[1], type = m[2], params = m[3] === undefined || m[3] === '' ? [] : m[3].split('X').map(v => evalExpr(v, {}));
            const ap = { d, type, params, attrs: Object.assign({}, pendingAper), macro: macros[type] || null };
            if (!macros[type] && type.length > 1) warn('Aperture macro ' + type + ' was not defined.');
            apertures[d] = ap;
            pendingAper = {};
          } else if (/^LP/.test(b)) {
            if (/^LPD/.test(b)) polarity = 'dark';
            else if (/^LPC/.test(b)) polarity = 'clear';
          } else if (/^TF\.|^TA\.|^TO\.|^TD/.test(b)) {
            handleAttr(b);
          } else if (/^LN/.test(b)) {
            attrs.LN = b.slice(2);
          } else if (/^IN/.test(b)) {
            attrs.IN = b.slice(2);
          } else if (/^SR/.test(b)) {
            // a block of objects repeated on a grid: copy it when the block closes
            closeSR();
            const m = /^SRX(\d+)Y(\d+)I([0-9.+-]+)J([0-9.+-]+)/.exec(b);
            if (m && (+m[1] > 1 || +m[2] > 1)) sr = { nx: +m[1], ny: +m[2], dx: +m[3] * scale(), dy: +m[4] * scale(), start: items.length };
          } else if (/^IP/.test(b)) {
            if (/NEG/.test(b)) imageNeg = true;
          } else if (/^OF/.test(b)) {
            const m = /^OF(?:A([+-]?[0-9.]+))?(?:B([+-]?[0-9.]+))?/.exec(b);
            if (m) { img.ofA = m[1] !== undefined ? +m[1] : 0; img.ofB = m[2] !== undefined ? +m[2] : 0; imgM = undefined; }
            else warn('Unrecognised image offset "' + b + '" ignored.');
          } else if (/^SF/.test(b)) {
            const m = /^SF(?:A([+-]?[0-9.]+))?(?:B([+-]?[0-9.]+))?/.exec(b);
            if (m) {
              img.sfA = m[1] !== undefined ? +m[1] : 1;
              img.sfB = m[2] !== undefined ? +m[2] : 1;
              imgM = undefined;
            }
          } else if (/^MI/.test(b)) {
            // MI A0B0 means no mirror. Many CAM tools still emit it.
            const m = /^MI(?:A([01]))?(?:B([01]))?/.exec(b);
            if (m) { img.miA = m[1] === '1' ? 1 : 0; img.miB = m[2] === '1' ? 1 : 0; imgM = undefined; }
            else warn('Unrecognised image mirror "' + b + '" ignored.');
          } else if (/^IR/.test(b)) {
            const m = /^IR([+-]?[0-9.]+)/.exec(b);
            if (m) { img.ir = +m[1]; imgM = undefined; }
            else warn('Unrecognised image rotation "' + b + '" ignored.');
          } else if (/^AS/.test(b)) {
            if (/^ASAYBX/.test(b)) { img.swap = true; imgM = undefined; }
            else if (!/^ASAXBY/.test(b)) warn('Unrecognised axis select "' + b + '" ignored.');
          } else if (/^ABD?(\d+)$/.test(b)) {
            openAB(+(/^ABD?(\d+)$/.exec(b)[1]));
          } else if (/^AB\*?$/.test(b)) {
            closeAB();
          } else if (/^AB/.test(b)) {
            warn('Unrecognised area block statement "' + b + '" ignored.');
          } else if (/^LM/.test(b)) {
            const m = /^LM(N|X|Y|XY)$/.exec(b);
            if (m) { objXf.mirX = /X/.test(m[1]); objXf.mirY = /Y/.test(m[1]); }
            else warn('Unrecognised layer mirror "' + b + '" ignored.');
          } else if (/^LR/.test(b)) {
            const m = /^LR([+-]?[0-9.]+)/.exec(b);
            if (m) objXf.rot = +m[1];
          } else if (/^LS/.test(b)) {
            const m = /^LS([0-9.]+)/.exec(b);
            if (m) objXf.scale = +m[1];
          } else if (/^AM/.test(b)) {
            // handled above, but be tolerant of a malformed block
          } else {
            // Unknown extended command: do not abort.
            warn('Unsupported extended command "%s" ignored.'.replace('%s', b.slice(0, 24)));
          }
        }
        continue;
      }

      if (/^G04/.test(body)) {
        const c = body.replace(/^G04\s*/, '').replace(/^#@!\s*/, '');
        if (/^(TF\.|TA\.|TO\.|TD)/.test(c)) handleAttr(c);
        else {
          // CAD/CAM headers name the layer in a comment: CAM350 "Layer 3:
          // Silktop.pho", others "Layer: Silkscreen Top", "File name: ...".
          const m = /^(?:layer(?:\s*\d+)?|layer[\s_]*name|file[\s_]*name|film|artwork)\s*[:=]\s*(.+?)\s*$/i.exec(c);
          if (m && !/^(layer_)?(color|physical_order)/i.test(c)) (attrs.commentNames ||= []).push(m[1]);
        }
        continue;
      }
      if (/^M0?[02]/.test(body)) break;

      let rest = body.replace(/\s+/g, '');
      const gs = [];
      rest = rest.replace(/G(\d+)/g, (_, g) => { gs.push(+g); return ''; });
      let dcode = null;
      const dm = /D(\d+)$/.exec(rest);
      if (dm) { dcode = +dm[1]; rest = rest.slice(0, -dm[0].length); }

      for (const g of gs) {
        switch (g) {
          case 1: interp = 1; break;
          case 2: interp = 2; break;
          case 3: interp = 3; break;
          case 36:
            if (!region) { region = true; contour = []; regionNeg = polarity === 'clear'; }
            break;
          case 37:
            if (region) finishRegion();
            break;
          case 54: break; // deprecated tool-select prefix
          case 70: setUnit(MM_PER_INCH, 'inch'); break;
          case 71: setUnit(1, 'mm'); break;
          case 74: quad = 'single'; break;
          case 75: quad = 'multi'; break;
          case 90: absolute = true; break;
          case 91: absolute = false; break;
          default:
            warn('Unsupported G code G' + String(g).padStart(2, '0') + ' ignored.');
        }
      }

      if (dcode !== null) {
        if (dcode >= 10) { current = apertures[dcode] || current; if (!apertures[dcode]) warn('Aperture D' + dcode + ' selected before it was defined.'); }
        else if (dcode >= 1 && dcode <= 3) op = dcode;
        else warn('Unsupported D code D' + dcode + ' ignored.');
      }

      const xm = /X([+-]?[0-9.]+)/.exec(rest), ym = /Y([+-]?[0-9.]+)/.exec(rest);
      const im = /I([+-]?[0-9.]+)/.exec(rest), jm = /J([+-]?[0-9.]+)/.exec(rest);
      if (!xm && !ym && !im && !jm) continue;
      if (!unitKnown) { warn('Gerber has no unit statement; assuming inch.'); unit = MM_PER_INCH; unitKnown = true; }
      if (!fmtKnown && !/[.]/.test((xm ? xm[1] : '') + (ym ? ym[1] : ''))) warn('Gerber has no FS format statement; assuming 2.4 inch / 3.3 mm.');
      const px = x, py = y;
      const nx = xm ? coord(xm[1], 'x') : (absolute ? x : x);
      const ny = ym ? coord(ym[1], 'y') : (absolute ? y : y);
      if (absolute) { if (xm) x = nx; if (ym) y = ny; }
      else { if (xm) x += nx; if (ym) y += ny; }
      if (!op && !region) { warn('Coordinates without D01/D02/D03 ignored.'); continue; }

      if (region) {
        if (op === 2) {
          if (contour.length >= 6) emit({ t: 'poly', pts: contour.slice(), w: 0, closed: true, fill: true, cls: 'copper' });
          contour = [x, y];
        } else if (op === 1 || op === null) {
          if (!contour.length) contour = [px, py];
          if (interp === 2 || interp === 3) {
            const i = im ? coord(im[1], 'x') : 0, j = jm ? coord(jm[1], 'y') : 0;
            const pts = arcPoints(px, py, x, y, i, j, interp === 2);
            if (pts && pts.length >= 4) { for (let q = 2; q < pts.length; q++) contour.push(pts[q]); }
            else if (!im && !jm) contour.push(x, y); // G02/G03 is modal; no offsets means a straight segment
            else warn('Unsupported arc in a region ignored.');
          } else contour.push(x, y);
        } else if (op === 3) warn('Flash inside a region ignored.');
        continue;
      }

      if (op === 1) {
        if (interp === 1) addStroke([px, py, x, y], current);
        else if (interp === 2 || interp === 3) {
          const i = im ? coord(im[1], 'x') : 0, j = jm ? coord(jm[1], 'y') : 0;
          const pts = (im || jm) ? arcPoints(px, py, x, y, i, j, interp === 2) : [px, py, x, y];
          if (pts && pts.length >= 4) addStroke(pts, current);
          else warn('Arc with zero I/J or radius ignored.');
        }
      } else if (op === 3) {
        const om = objectMatrix(objXf, x, y);
        for (const it of flashItems(current, x, y)) {
          if (om) applyItem(it, om);
          const fn = current ? String(current.attrs.AperFunction || '') : '';
          const isBlock = !!current && current.type === 'BLOCK';
          // a block's children carry their own class/shape/size/position from
          // the definition; plain apertures get theirs from the flash
          it.cls = it.cls || (/via/i.test(fn) ? 'via' : 'pad');
          if (it.cls === 'via') it.via = it.via || current.type;
          it.shape = it.shape || (current ? current.type : '');
          it.size = it.size || (current ? apValue(current, 0) * scale() : 0);
          if (isBlock) { if (it.wx === undefined) { it.wx = x; it.wy = y; } }
          else { it.wx = x; it.wy = y; }
          if (fn) it.fn = fn; // aperture function (X2), e.g. FiducialPad,Local
          // X3 component layer: the ComponentMain flash is the placement (refdes, rotation, value, footprint …)
          if (/^ComponentMain/i.test(fn) && obj.C) it.place = Object.assign({}, obj, { x, y });
          emit(it);
        }
      }
    }
    if (region) finishRegion();
    closeSR();
    // Negative image polarity (%IPNEG): the whole image is inverted, so every
    // object becomes clear against a dark background covering the drawn area.
    if (imageNeg && items.length) {
      const bb = unionBB(items.map(it => it.bb));
      for (const it of items) { if (it.neg) delete it.neg; else it.neg = true; }
      const bg = { t: 'poly', pts: rectPts((bb[0] + bb[2]) / 2, (bb[1] + bb[3]) / 2, bb[2] - bb[0], bb[3] - bb[1]), w: 0, closed: true, fill: true, cls: 'copper' };
      bg.bb = bboxOf(bg);
      items.unshift(bg);
    }
    if (Math.abs(img.sfA - img.sfB) > EPS && (img.sfA !== 1 || img.sfB !== 1)) {
      warn('Non-uniform image scale (SF) is approximated on curves and stroke widths.');
    }
    if (!items.length) warn('No drawable Gerber objects found.');

    return {
      name, items, attrs, warnings, aperFunctions: [...aperFunctions],
      unit: unitKnown ? unit : null,
      format: fmt ? Object.assign({}, fmt) : null,
      bounds: unionBB(items.map(it => it.bb)),
    };
  }

  // ---------- Excellon (NC drill / route) parser ----------
  function parseExcellon(text, name, isPlated = true) {
    text = String(text).replace(/^\uFEFF/, '');
    const items = [], warnings = [];
    const warn = m => { if (warnings.length < 60 && !warnings.includes(m)) warnings.push(m); };
    const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
    let unit = MM_PER_INCH, unitKnown = false, zero = 'TZ'; // TZ keeps trailing zeros -> pad left
    let fmt = null, abs = true, inHeader = true, sawHeader = false;
    let tool = null, tools = {}, x = 0, y = 0;
    let route = null, routeMode = false, currentOp = 1;
    let plated = !!isPlated;
    // Pooling X2 attributes in the drill header: CAM tools state the plating
    // there (TF.FileFunction,Plated/NonPlated/MixedPlating) and per tool
    // (TA.AperFunction,Plated/NonPlated). One file can mix both kinds of hole,
    // so every tool carries its own flag and the file value is the default.
    const attrs = {};
    const toolPlated = {};
    let pendingToolPlated = null;
    const platedFor = t => (t !== null && toolPlated[t] !== undefined ? toolPlated[t] : plated);
    // A TA.AperFunction line describes the aperture defined on the next line.
    function assignToolPlating(id) {
      if (pendingToolPlated !== null) { toolPlated[id] = pendingToolPlated; pendingToolPlated = null; }
    }

    const scale = () => unit;
    function parseCoord(s, axis) {
      if (s === undefined) return null;
      const sign = s[0] === '-' ? -1 : 1, raw = s.replace(/^[+-]/, '');
      if (raw.includes('.')) return sign * parseFloat(raw) * scale();
      let f = fmt;
      if (!f) {
        f = unit === 1 ? { i: 3, d: 3 } : { i: 2, d: 4 };
      }
      let d = raw;
      const total = f.i + f.d;
      if (zero === 'TZ') d = d.padStart(total, '0'); // trailing zeros kept: leading omitted
      else d = d.padEnd(total, '0'); // leading zeros kept: trailing omitted
      return sign * parseInt(d || '0', 10) / Math.pow(10, f.d) * scale();
    }
    function addHit(px, py) {
      if (!(tool && tools[tool] > 0)) { warn('Drill hit before a tool was selected.'); return; }
      const d = tools[tool] * scale();
      items.push({ t: 'circ', cx: px, cy: py, r: d / 2, w: 0, fill: true, drill: d, plated: platedFor(tool) });
    }
    function addSlot(x1, y1, x2, y2) {
      if (!(tool && tools[tool] > 0)) { warn('Slot before a tool was selected.'); return; }
      const d = tools[tool] * scale();
      if (Math.hypot(x2 - x1, y2 - y1) < 1e-9) { addHit(x1, y1); return; }
      items.push({ t: 'poly', pts: [x1, y1, x2, y2], w: d, closed: false, fill: false, drill: d, plated: platedFor(tool) });
    }
    function finishRoute() {
      if (route && route.length >= 4) {
        items.push({ t: 'poly', pts: route.slice(), w: tools[tool] * scale(), closed: false, fill: false, drill: tools[tool] * scale(), plated: platedFor(tool) });
      }
      route = null; routeMode = false;
    }
    function handleHeaderLine(line) {
      if (/^M48\b/.test(line)) { sawHeader = true; return; }
      if (/^%$/.test(line) || /^M95\b/.test(line)) { if (sawHeader) inHeader = false; return; }
      if (/^METRIC\b/i.test(line)) { unit = 1; unitKnown = true; if (/,\s*(TZ|LZ)/i.test(line)) zero = /,\s*TZ/i.test(line) ? 'TZ' : 'LZ'; return; }
      if (/^ICI\s*,\s*(ON|OFF)/i.test(line)) { abs = !/ON/i.test(line); return; }
      if (/^INCH\b/i.test(line)) { unit = MM_PER_INCH; unitKnown = true; if (/,\s*(TZ|LZ)/i.test(line)) zero = /,\s*TZ/i.test(line) ? 'TZ' : 'LZ'; return; }
      if (/^M71\b/.test(line)) { unit = 1; unitKnown = true; return; }
      if (/^M72\b/.test(line)) { unit = MM_PER_INCH; unitKnown = true; return; }
      const tf = /^T(\d+).*?C([0-9.]+)/i.exec(line);
      if (tf) { tools[+tf[1]] = parseFloat(tf[2]); assignToolPlating(+tf[1]); return; }
      if (/^T\d+\s*$/.test(line)) { inHeader = false; handleBodyLine(line); return; }
      if (/^M30\b/.test(line)) { inHeader = false; return; }
      // Header but unknown: ignore (FMAT, ICI, VER, DETECT, ...)
    }
    function handleBodyLine(line) {
      if (!line) return;
      if (/^;/.test(line)) return;
      if (/^M30\b/.test(line)) { finishRoute(); return; }
      if (/^M15\b/.test(line)) { routeMode = true; route = [x, y]; return; }
      if (/^M16\b|^M17\b/.test(line)) { finishRoute(); return; }
      if (/^G90\b/.test(line)) { abs = true; return; }
      if (/^G91\b/.test(line)) { abs = false; return; }
      if (/^G05\b/.test(line)) return;
      if (/^G93/.test(line)) { const xm = /X([+-]?[0-9.]+)/.exec(line), ym = /Y([+-]?[0-9.]+)/.exec(line); if (xm) x = parseCoord(xm[1], 'x'); if (ym) y = parseCoord(ym[1], 'y'); return; }
      if (/^M(0?0|02)\b/.test(line)) return;
      if (/^M71\b/.test(line)) { unit = 1; return; }
      if (/^M72\b/.test(line)) { unit = MM_PER_INCH; return; }
      // Tool selection. CAM350 and some P-CAD exports repeat the diameter and
      // feed/speed on the select line ("T1C.2F0S0") instead of a bare "T1";
      // accept both, and use the inline diameter when the header omitted it.
      const tm = /^T(\d+)(?![0-9])/i.exec(line);
      if (tm) {
        tool = +tm[1] || null;
        const cm = /C([0-9.]+)/i.exec(line);
        if (tool && cm) tools[tool] = parseFloat(cm[1]);
        if (tool) assignToolPlating(tool);
        if (tool && !(tool in tools)) warn('Tool T' + tm[1] + ' used without a definition.');
        return;
      }
      const g85 = /G85/.test(line);
      const g81 = /G81/.test(line);
      // Inline G85: X..Y..G85X..Y..
      if (g85 && (line.match(/X[+-]?[0-9.]+/g) || []).length >= 2) {
        const xs = [...line.matchAll(/X([+-]?[0-9.]+)/g)], ys = [...line.matchAll(/Y([+-]?[0-9.]+)/g)];
        const x1 = xs[0] ? parseCoord(xs[0][1], 'x') : x, y1 = ys[0] ? parseCoord(ys[0][1], 'y') : y;
        const x2 = xs[1] ? parseCoord(xs[1][1], 'x') : x1, y2 = ys[1] ? parseCoord(ys[1][1], 'y') : y1;
        addSlot(x1, y1, x2, y2); x = x2; y = y2; return;
      }
      const gm = /G0?([0123])/.exec(line);
      const xm = /X([+-]?[0-9.]+)/.exec(line), ym = /Y([+-]?[0-9.]+)/.exec(line);
      if (gm) currentOp = +gm[1];
      const nx = xm ? (abs ? parseCoord(xm[1], 'x') : x + parseCoord(xm[1], 'x')) : x;
      const ny = ym ? (abs ? parseCoord(ym[1], 'y') : y + parseCoord(ym[1], 'y')) : y;
      if (!xm && !ym) return;
      if (g81) { addSlot(x, y, nx, ny); }
      else if (routeMode) {
        if (!route) route = [x, y];
        if (currentOp === 0) { finishRoute(); route = [nx, ny]; }
        else route.push(nx, ny);
      } else if (currentOp === 0) {
        // rapid move, no hole
      } else {
        addHit(nx, ny);
      }
      x = nx; y = ny;
    }

    for (let raw of lines) {
      let line = raw.trim();
      if (!line) continue;
      if (line.startsWith(';')) {
        const m = /^;FORMAT=\{?(\d+):(\d+)/.exec(line);
        if (m) fmt = { i: +m[1], d: +m[2] };
        const f2 = /^;FILE_FORMAT=(\d+):(\d+)/.exec(line);
        if (f2) fmt = { i: +f2[1], d: +f2[2] };
        // CAM350/P-CAD mark plated and non-plated tools in a comment. The
        // comment is more authoritative than the filename.
        const tp = /^;TYPE\s*=\s*(.+)$/i.exec(line);
        if (tp) {
          const v = tp[1].trim();
          if (/^(NON[-_ ]?PLATED|NPTH|NON[-_ ]?CONDUCTIVE)$/i.test(v)) plated = false;
          else if (/^(PLATED|PTH)$/i.test(v)) plated = true;
        }
        // Gerber X2 header attributes ("#@!" lines from KiCad 8+ and other
        // CAM tools). NonPlated wins over Plated inside a token list because
        // "nonplated" contains "plated".
        const xa = /^;\s*#@!\s*(TF|TA)\.([A-Za-z]+),(.*)$/.exec(line);
        if (xa) {
          const toks = xa[3].split(',').map(v => v.trim().toLowerCase());
          const nonPlated = toks.some(v => v === 'nonplated' || v === 'non-plated' || v === 'npth');
          const isPlated = !nonPlated && toks.some(v => v === 'plated' || v === 'pth');
          if (xa[1] === 'TF' && xa[2] === 'FileFunction') {
            attrs.FileFunction = xa[3].trim();
            if (nonPlated) plated = false;
            else if (isPlated) plated = true; // MixedPlating keeps the default
          } else if (xa[1] === 'TA' && xa[2] === 'AperFunction') {
            if (nonPlated) pendingToolPlated = false;
            else if (isPlated) pendingToolPlated = true;
          }
        }
        continue;
      }
      if (inHeader) { handleHeaderLine(line); continue; }
      handleBodyLine(line);
    }
    if (!unitKnown) { unit = MM_PER_INCH; warn('Excellon has no unit statement; assuming inch.'); }
    return { name, items, warnings, unit, attrs, bounds: unionBB(items.map(it => bboxOf(it))) };
  }

  // ---------- Gerber job file ----------
  function parseJob(text) {
    const out = { map: {}, warnings: [] };
    let j;
    try { j = JSON.parse(text); } catch (e) { out.warnings.push('Invalid Gerber job file: ' + e.message); return out; }
    const base = s => String(s || '').replace(/\\/g, '/').split('/').pop().toLowerCase();
    if (Array.isArray(j.FilesAttributes)) {
      for (const f of j.FilesAttributes) {
        if (!f || !f.Path) continue;
        out.map[base(f.Path)] = f.FileFunction;
        out.map[String(f.Path).replace(/\\/g, '/').toLowerCase()] = f.FileFunction;
      }
    }
    if (j.GeneralSpecs && j.GeneralSpecs.ProjectId) out.project = j.GeneralSpecs.ProjectId.Name || '';
    return out;
  }

  // ---------- format detection ----------
  const isGerber = text => /%FS[LTD]?[AI]?X\d\dY\d\d|%MO(MM|IN)\*?%|%ADD\d|%AM[A-Za-z0-9_]+\*/.test(text) && /\bD0?[123]\*|D0?[123]\d*|G36\*|G01\*|G75\*/.test(text);
  const isExcellon = text => /(^|\n)\s*%?\s*M48\b/.test(text) || (/(^|\n)\s*T\d+.*C[0-9.]+/.test(text) && /M30|M71|M72|INCH|METRIC/.test(text));
  const isJob = (name, text) => /\.gbrjob$/i.test(name || '') || /^\s*\{[^]*"FilesAttributes"/.test(text || '');

  function fileKind(name, text) {
    if (isJob(name, text)) return 'job';
    if (isExcellon(text)) return 'excellon';
    if (isGerber(text)) return 'gerber';
    return 'other';
  }

  return { fileKind, isExcellon, isGerber, isJob, parseExcellon, parseGerber, parseJob };
});
