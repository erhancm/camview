/* CAMView — Gerber (RS-274X/X2), Excellon and job-file parsers.
 *
 * Part of gerber.js, split out by topic: gerber.js re-exports the public API.
 * Loaded as a classic script (window.GerberParse) and via require() in Node. */
(function (root, factory) {
  const req = n => (typeof require === 'function' ? require(n) : null);
  const api = factory(root.GerberUtil || req('./gerber-util.js'), root.GerberTransform || req('./gerber-transform.js'),
    root.GerberExcellon || req('./gerber-excellon.js'), root.GerberJob || req('./gerber-job.js'),
    root.GerberAperture || req('./gerber-aperture.js'));
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.GerberParse = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (GerberUtil, GerberTransform, GerberExcellon, GerberJob, GerberAperture) {
  'use strict';
  const {
    EPS, MM_PER_INCH, TAU, bboxOf, circlePts, convexHull, evalExpr, isConvexPoly, rectPts, regularPolygon, ringPts, rotatePts,
    sampleArc, stadiumPts, tokens, unionBB
  } = GerberUtil;
  const { isIdentity, imageMatrix, objectMatrix, applyItem } = GerberTransform;
  const { parseExcellon, MAX_ITEMS } = GerberExcellon;
  const { parseJob } = GerberJob;

  // One short command can describe an enormous board: a step-and-repeat grid
  // (SRX1000000Y1000000) multiplies the block between its markers, and a
  // macro can be flashed at every one of those copies. The densest real demo
  // board draws about 95 000 objects, so a million is generous. Beyond it the
  // file is refused with a readable reason instead of exhausting memory. The
  // same budget is defined once in gerber-excellon.js and shared by both.

  // ---------- Gerber parser ----------
  function parseGerber(text, name, opts) {
    text = String(text).replace(/^\uFEFF/, '');
    const maxItems = opts && opts.maxItems > 0 ? opts.maxItems : MAX_ITEMS;
    const tooMany = () => new Error('This file would draw more than ' + maxItems.toLocaleString('en-US') + ' objects. CAMView stopped there instead of running out of memory.');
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
    let sawContent = false, nonRoundWarn = false;
    const aperFunctions = new Set();
    const warn = m => { if (warnings.length < 80 && !warnings.includes(m)) warnings.push(m); };
    const scale = () => unit;
    const { apValue, flashItems } = GerberAperture.createApertureKit({ warn, scale });
    const setUnit = (u, why) => { unit = u; unitKnown = true; attrs.units ||= why; };

    function resetFmt() { fmt = null; }
    const POW10 = [];
    for (let i = 0; i <= 15; i++) POW10.push(Math.pow(10, i));
    const coord = (s, axis) => {
      if (s === undefined || s === null || s === '') return null;
      const c0 = s.charCodeAt(0);
      const sign = c0 === 45 ? -1 : 1;
      const raw = c0 === 45 || c0 === 43 ? s.slice(1) : s;
      if (raw.indexOf('.') >= 0) return sign * parseFloat(raw) * unit;
      if (!fmt) return sign * parseInt(raw, 10) * unit; // last-resort; caller warns below
      // Leading-zero padding is a no-op for parseInt; trailing-zero padding is
      // an exact power-of-ten multiply, so the pad string never needs building.
      const ds = fmt[axis + 'd'] || 0;
      let v = parseInt(raw, 10);
      if (fmt.zero === 'T') {
        const total = (fmt[axis + 'i'] || 0) + ds;
        const miss = total - raw.length;
        if (miss > 0) v *= miss <= 15 ? POW10[miss] : Math.pow(10, miss);
      }
      return sign * v / (ds <= 15 ? POW10[ds] : Math.pow(10, ds)) * unit;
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

    // Cached image matrix from the MI/SF/OF/IR/AS state (null until set).
    function imageXf() {
      if (imgM === undefined) {
        const m = imageMatrix(img, scale());
        imgM = isIdentity(m) ? null : m;
      }
      return imgM;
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
    // `keptBB` means the caller already shifted the bounding box by a pure
    // translation (and no image/object transform applies), so bboxOf() can be
    // skipped for high-count flashes.
    function emit(it, keptBB) {
      if (items.length >= maxItems) throw tooMany();
      const m = imageXf();
      if (m) applyItem(it, m);
      if (!keptBB || m || !it.bb) it.bb = bboxOf(it);
      // A coordinate such as "X.." parses to NaN. Such an object has no
      // position and would poison bounds and rendering; drop it and say so.
      if (!Number.isFinite(it.bb[0]) || !Number.isFinite(it.bb[2])) { warn('Object with non-finite coordinates ignored.'); return; }
      let neg = region ? (regionNeg || polarity === 'clear') : polarity === 'clear';
      if (it.off) { neg = !neg; delete it.off; }
      if (neg) it.neg = true;
      if (obj.N) it.net = obj.N;
      if (obj.C) it.comp = obj.C;
      items.push(it);
      sawContent = true;
    }
    // A dragged aperture paints the Minkowski sum of its shape and the segment.
    // For shape parts that are convex (circle, rectangle, polygon, vector line),
    // that sum is the convex hull of the part placed at both segment ends. Block
    // and aperture-macro draws are swept the same way, part by part, when every
    // part is a single convex filled shape; clear, holed, stroked or non-convex
    // parts fall back to the approximate round stroke.
    function sweepStroke(ap, pts) {
      if (!ap || ap.type === 'C') return null; // a round draw is already an exact stroke
      const base = flashItems(ap, 0, 0);
      if (!base.length) return null;
      const shapes = [];
      for (const sh of base) {
        if (sh.off || sh.neg || sh.holes || !sh.fill) return null;
        if (sh.t === 'circ') {
          if (!(sh.r > 0)) return null;
          shapes.push({ t: 'poly', pts: circlePts(sh.cx, sh.cy, sh.r, 48) });
        } else if (sh.t === 'poly' && sh.closed && sh.w === 0 && sh.pts && isConvexPoly(sh.pts)) {
          shapes.push({ t: 'poly', pts: sh.pts.slice() });
        } else return null;
      }
      const om = objectMatrix(objXf, 0, 0);
      if (om) for (const s of shapes) applyItem(s, om);
      const out = [];
      for (const shape of shapes) {
        const at = (dx, dy) => shape.pts.map((v, i) => v + (i % 2 ? dy : dx));
        for (let i = 0; i + 3 < pts.length; i += 2) {
          const ax = pts[i], ay = pts[i + 1], bx = pts[i + 2], by = pts[i + 3];
          let p;
          if (Math.hypot(bx - ax, by - ay) < EPS) p = at(ax, ay);
          else p = convexHull(at(ax, ay).concat(at(bx, by)));
          if (p.length >= 6) out.push({ t: 'poly', pts: p, w: 0, closed: true, fill: true, cls: 'trace' });
        }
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
      const copies = sr.nx * sr.ny;
      if (!Number.isFinite(copies) || copies > maxItems) {
        throw new Error('This file repeats a step-and-repeat block ' + sr.nx + ' × ' + sr.ny + ' times. ' + tooMany().message);
      }
      if (items.length + (copies - 1) * block.length > maxItems) throw tooMany();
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

    // Flash the selected aperture at the current (x, y).
    function flashAt() {
      const om = objectMatrix(objXf, x, y);
      // These are constant for every flash of the selected aperture.
      const fn = current ? String(current.attrs.AperFunction || '') : '';
      const via = /via/i.test(fn);
      const compMain = /^ComponentMain/i.test(fn);
      const isBlock = !!current && current.type === 'BLOCK';
      const apSize = current ? apValue(current, 0) * scale() : 0;
      for (const it of flashItems(current, x, y)) {
        if (om) { applyItem(it, om); it.bb = null; }
        // a block's children carry their own class/shape/size/position from
        // the definition; plain apertures get theirs from the flash
        it.cls = it.cls || (via ? 'via' : 'pad');
        if (it.cls === 'via') it.via = it.via || current.type;
        it.shape = it.shape || (current ? current.type : '');
        it.size = it.size || apSize;
        if (isBlock) { if (it.wx === undefined) { it.wx = x; it.wy = y; } }
        else { it.wx = x; it.wy = y; }
        if (fn) it.fn = fn; // aperture function (X2), e.g. FiducialPad,Local
        // X3 component layer: the ComponentMain flash is the placement (refdes, rotation, value, footprint …)
        if (compMain && obj.C) it.place = Object.assign({}, obj, { x, y });
        emit(it, !om);
      }
    }

    // Fast scanner for the most common line: `X<num>Y<num>D03*` with no G code,
    // spaces, arc offsets or other fields. Fills FL and returns true when the
    // whole body matches; anything else falls back to the general parser.
    const FL = { xs: '', ys: '' };
    function scanFlash(b) {
      const n = b.length;
      if (n < 7 || b.charCodeAt(0) !== 88) return false; // X
      let i = 1, c = b.charCodeAt(i);
      if (c === 43 || c === 45) i++;
      const s0 = 1, d0 = i;
      while (i < n) { c = b.charCodeAt(i); if ((c >= 48 && c <= 57) || c === 46) i++; else break; }
      if (i === d0 || b.charCodeAt(i) !== 89) return false; // Y
      FL.xs = b.slice(s0, i);
      i++; c = b.charCodeAt(i);
      if (c === 43 || c === 45) i++;
      const s1 = i - (c === 43 || c === 45 ? 1 : 0), d1 = i;
      while (i < n) { c = b.charCodeAt(i); if ((c >= 48 && c <= 57) || c === 46) i++; else break; }
      if (i === d1) return false;
      FL.ys = b.slice(s1, i);
      return i + 3 === n && b.charCodeAt(i) === 68 && b.charCodeAt(i + 1) === 48 && b.charCodeAt(i + 2) === 51; // D03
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
          } else if (/^KO/.test(b)) {
            // Knockout: clear a rectangular area. Gerber X2 %KO...% command.
            // Syntax: KOC? X<x>Y<y>I<w>J<h> (lower-left corner + size).
            const m = /^KOC?X([+-]?[0-9.]+)Y([+-]?[0-9.]+)I([0-9.]+)J([0-9.]+)/.exec(b);
            if (!m) { warn('Unrecognised knockout command: ' + b); }
            else {
              const X = +m[1], Y = +m[2], I = +m[3], J = +m[4];
              const k = scale();
              if (![X, Y, I, J].every(Number.isFinite) || !(I > 0) || !(J > 0)) {
                warn('Knockout with non-finite or non-positive size ignored.');
              } else {
                const cx = (X + I / 2) * k, cy = (Y + J / 2) * k;
                const it = { t: 'poly', pts: rectPts(cx, cy, I * k, J * k), w: 0, closed: true, fill: true, cls: 'copper' };
                const xm = imageXf();
                if (xm) applyItem(it, xm);
                it.bb = bboxOf(it);
                it.neg = true;
                if (items.length >= maxItems) throw tooMany();
                items.push(it);
                sawContent = true;
              }
            }
          } else {
            // Unknown extended command: do not abort.
            warn('Unsupported extended command "%s" ignored.'.replace('%s', b.slice(0, 24)));
          }
        }
        continue;
      }

      if (!tok.ext && scanFlash(body)) {
        if (!unitKnown) { warn('Gerber has no unit statement; assuming inch.'); unit = MM_PER_INCH; unitKnown = true; }
        if (!fmtKnown && FL.xs.indexOf('.') < 0 && FL.ys.indexOf('.') < 0) warn('Gerber has no FS format statement; assuming 2.4 inch / 3.3 mm.');
        const nx = coord(FL.xs, 'x'), ny = coord(FL.ys, 'y');
        if (absolute) { x = nx; y = ny; } else { x += nx; y += ny; }
        op = 3;
        flashAt();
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

      let rest = /\s/.test(body) ? body.replace(/\s+/g, '') : body;
      const gs = [];
      if (rest.indexOf('G') >= 0) {
        rest = rest.replace(/G(\d+)/g, (_, g) => { gs.push(+g); return ''; });
      }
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
        flashAt();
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

  return { fileKind, isExcellon, isGerber, isJob, MAX_ITEMS, parseExcellon, parseGerber, parseJob };
});
