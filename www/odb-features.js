/* CAMView — ODB++ symbols and features files, read into ops (mm).
 *
 * Used by the viewer (app-odb.js) and the ODB++ panel export (cutting the
 * board step at its cut line). Loaded as a classic script (window.OdbFeatures)
 * and via require() in Node. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.OdbFeatures = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  // Most features carry no attributes: share one empty object instead of
  // allocating one per parsed feature (hundreds of thousands on large jobs).
  const EMPTY_ATTRS = Object.freeze({});
  // Whitespace trimmed by String.prototype.trim for the Latin-1 feature text.
  const isAttrWs = c => c === 32 || (c >= 9 && c <= 13) || c === 160 || c === 5760 || (c >= 8192 && c <= 8202) || c === 8232 || c === 8233 || c === 8239 || c === 8287 || c === 12288 || c === 65279;
  // A small features file can still ask for gigabytes: one pad symbol repeated
  // by many pads, or one very long outline, comes from the file text and each
  // repeat copies its coordinate numbers. Real jobs (the KiCad ODB++ fixtures)
  // stay under 5,000 objects and 21,000 numbers per file; these caps are ~200x
  // that. `limits` exists so tests can lower them.
  const MAX_OPS = 1000000, MAX_PTS = 8000000, MAX_SYMBOL_DEPTH = 8;
  const tooMany = (what, n) => new Error('This ODB++ features file would draw more than ' + n.toLocaleString('en-US') + ' ' + what + '. CAMView stopped there instead of running out of memory.');
  function odbStdSymbol(name, k) {
    const n = s => +s * k;
    const circle = (cx, cy, r, seg) => { const p = []; seg = seg || Math.max(24, Math.min(96, Math.ceil(r * 40))); for (let i = 0; i < seg; i++) { const a = i / seg * 2 * Math.PI; p.push(cx + r * Math.cos(a), cy + r * Math.sin(a)); } return p; };
    const rrect = (w, h, r, chamfer) => {
      const x = w / 2, y = h / 2;
      r = Math.min(r || 0, x, y);
      if (!(r > 0)) return [-x, -y, x, -y, x, y, -x, y];
      if (chamfer) return [-x + r, -y, x - r, -y, x, -y + r, x, y - r, x - r, y, -x + r, y, -x, y - r, -x, -y + r];
      const p = [];
      for (const [cx, cy, a0] of [[x - r, -y + r, -90], [x - r, y - r, 0], [-x + r, y - r, 90], [-x + r, -y + r, 180]])
        for (let i = 0; i <= 6; i++) { const a = (a0 + i * 15) * Math.PI / 180; p.push(cx + r * Math.cos(a), cy + r * Math.sin(a)); }
      return p;
    };
    let m;
    if ((m = name.match(/^r([\d.]+)$/))) return { rings: [circle(0, 0, n(m[1]) / 2)], d: n(m[1]), cap: 'round' };
    if ((m = name.match(/^s([\d.]+)$/))) { const s = n(m[1]); return { rings: [rrect(s, s)], d: s, cap: 'square' }; }
    if ((m = name.match(/^rect([\d.]+)x([\d.]+)(?:x(r|c)([\d.]+))?/))) {
      const w = n(m[1]), h = n(m[2]);
      return { rings: [rrect(w, h, m[4] ? n(m[4]) : 0, m[3] === 'c')], d: Math.min(w, h), cap: 'square' };
    }
    if ((m = name.match(/^oval([\d.]+)x([\d.]+)$/))) { const w = n(m[1]), h = n(m[2]); return { rings: [rrect(w, h, Math.min(w, h) / 2)], d: Math.min(w, h), cap: 'round' }; }
    if ((m = name.match(/^di([\d.]+)x([\d.]+)$/))) { const w = n(m[1]) / 2, h = n(m[2]) / 2; return { rings: [[w, 0, 0, h, -w, 0, 0, -h]], d: Math.min(w, h) * 2, cap: 'round' }; }
    if ((m = name.match(/^oct([\d.]+)x([\d.]+)x([\d.]+)$/))) return { rings: [rrect(n(m[1]), n(m[2]), n(m[3]), true)], d: Math.min(n(m[1]), n(m[2])), cap: 'round' };
    if ((m = name.match(/^donut_r([\d.]+)x([\d.]+)$/))) return { rings: [circle(0, 0, n(m[1]) / 2), circle(0, 0, n(m[2]) / 2)], d: n(m[1]), cap: 'round' };
    if ((m = name.match(/^el([\d.]+)x([\d.]+)$/))) {
      const a = n(m[1]) / 2, b = n(m[2]) / 2, p = [];
      for (let i = 0; i < 48; i++) { const t = i / 48 * 2 * Math.PI; p.push(a * Math.cos(t), b * Math.sin(t)); }
      return { rings: [p], d: Math.min(a, b) * 2, cap: 'round' };
    }
    return null;
  }
  // Tessellated arc from (xs,ys) to (xe,ye) around (xc,yc); returns points after the start point.
  // One atan2 and one sin/cos per arc: the start direction comes straight from the
  // centre offset and each further point is the previous direction rotated by the
  // fixed step (arc-heavy copper layers have >500k of these segments).
  // BBX0..BBY1 are the feature bounding-box scratch values; point producers
  // (odbArc, odbPadPts, the line/surface parsers) grow them as they go so
  // ops never need a second pass over their point arrays.
  let BBX0 = Infinity, BBY0 = Infinity, BBX1 = -Infinity, BBY1 = -Infinity;
  const ARC_STEP = Math.PI / 32;
  // Appends the tessellated arc's points (interior points and the end point)
  // to `out` and returns its new length, growing a surface ring in place so
  // arc-heavy layers need no temporary array and copy per OC line.
  function odbArcInto(out, xs, ys, xe, ye, xc, yc, cw) {
    let x0 = BBX0, y0 = BBY0, x1 = BBX1, y1 = BBY1;
    const dxs = xs - xc, dys = ys - yc, dxe = xe - xc, dye = ye - yc;
    const r = Math.hypot(dxs, dys);
    let sweep = Math.atan2(dxs * dye - dys * dxe, dxs * dxe + dys * dye);
    if (cw) { while (sweep >= -1e-9) sweep -= 2 * Math.PI; } else { while (sweep <= 1e-9) sweep += 2 * Math.PI; }
    const seg = Math.max(2, Math.ceil(Math.abs(sweep) / ARC_STEP));
    let w = out.length;
    // The arc always adds seg pairs (interior points + end point): grow the
    // ring once and write by index instead of updating its length per point.
    out.length = w + seg * 2;
    if (r > 0) {
      const step = sweep / seg, cd = Math.cos(step), sd = Math.sin(step);
      let c = dxs / r, s = dys / r;
      for (let i = 1; i < seg; i++) {
        const nc = c * cd - s * sd;
        s = s * cd + c * sd;
        c = nc;
        const px = xc + r * c, py = yc + r * s;
        out[w] = px;
        out[w + 1] = py;
        w += 2;
        if (px < x0) x0 = px; if (py < y0) y0 = py;
        if (px > x1) x1 = px; if (py > y1) y1 = py;
      }
    } else {
      if (xc < x0) x0 = xc; if (yc < y0) y0 = yc;
      if (xc > x1) x1 = xc; if (yc > y1) y1 = yc;
      for (let i = 2; i < seg * 2; i += 2) { out[w] = xc; out[w + 1] = yc; w += 2; }
    }
    out[w] = xe;
    out[w + 1] = ye;
    w += 2;
    if (xe < x0) x0 = xe; if (ye < y0) y0 = ye;
    if (xe > x1) x1 = xe; if (ye > y1) y1 = ye;
    BBX0 = x0; BBY0 = y0; BBX1 = x1; BBY1 = y1;
    return w;
  }
  function odbArc(xs, ys, xe, ye, xc, yc, cw) {
    const p = [];
    odbArcInto(p, xs, ys, xe, ye, xc, yc, cw);
    return p;
  }
  // Mirrored, scaled and rotated symbol outline (a pad's rings or a stroke path).
  // Thousands of pads reuse the same symbol, orientation, mirror and resize, so
  // the transformed offsets (and for plain translations their bounding box) are
  // computed once per (outline, transform) pair; each pad then only adds its own
  // x0/y0.
  const PAD_XFORM = new WeakMap();
  function odbPadPts(pts, mir, k, c, s, x0, y0) {
    const len = pts.length;
    const translate = c === 1 && s === 0;
    let byKey = PAD_XFORM.get(pts);
    if (byKey === undefined) PAD_XFORM.set(pts, byKey = new Map());
    const key = translate ? 'T' + (mir ? 1 : 0) + '|' + k : 'R' + (mir ? 1 : 0) + '|' + k + '|' + c + '|' + s;
    let xf = byKey.get(key);
    if (xf === undefined) {
      if (!translate) {
        // Rotated placement: keep the original arithmetic order — (x0 + x*c) + y*s
        // and (y0 - x*s) + y*c — so coordinates stay bit-identical. Only the
        // mirrored/scaled/rotated terms are cached.
        const q = new Float64Array(len * 2);
        for (let j = 0, m = 0; j < len; j += 2, m += 4) {
          const x = (mir ? -pts[j] : pts[j]) * k, y = pts[j + 1] * k;
          q[m] = x * c; q[m + 1] = y * s; q[m + 2] = x * s; q[m + 3] = y * c;
        }
        byKey.set(key, xf = { q });
      } else {
        // Common case (orientation 0/4): translate only.
        const rel = new Float64Array(len);
        let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
        for (let j = 0; j < len; j += 2) {
          const x = (mir ? -pts[j] : pts[j]) * k, y = pts[j + 1] * k;
          rel[j] = x; rel[j + 1] = y;
          if (x < bx0) bx0 = x; if (y < by0) by0 = y;
          if (x > bx1) bx1 = x; if (y > by1) by1 = y;
        }
        xf = { rel, bx0, by0, bx1, by1 };
        byKey.set(key, xf);
      }
    }
    if (!translate) {
      const q = xf.q, o = new Array(len);
      for (let j = 0, m = 0; j < len; j += 2, m += 4) {
        const px = (x0 + q[m]) + q[m + 1], py = (y0 - q[m + 2]) + q[m + 3];
        o[j] = px;
        o[j + 1] = py;
        if (px < BBX0) BBX0 = px; if (py < BBY0) BBY0 = py;
        if (px > BBX1) BBX1 = px; if (py > BBY1) BBY1 = py;
      }
      return o;
    }
    const rel = xf.rel, o = new Array(len);
    for (let j = 0; j < len; j += 2) {
      o[j] = x0 + rel[j];
      o[j + 1] = y0 + rel[j + 1];
    }
    const rx0 = x0 + xf.bx0, ry0 = y0 + xf.by0, rx1 = x0 + xf.bx1, ry1 = y0 + xf.by1;
    if (rx0 < BBX0) BBX0 = rx0; if (ry0 < BBY0) BBY0 = ry0;
    if (rx1 > BBX1) BBX1 = rx1; if (ry1 > BBY1) BBY1 = ry1;
    return o;
  }
  // Total number of coordinates a symbol shape contributes (cached on the
  // shared shape so repeated pads skip recounting its rings).
  function shapePts(sh) {
    if (sh._n !== undefined) return sh._n;
    let n = 0;
    if (sh.rings) for (let j = 0; j < sh.rings.length; j++) n += sh.rings[j].length;
    else if (sh.ops) for (let j = 0; j < sh.ops.length; j++) {
      const op = sh.ops[j];
      if (op.rings) for (let q = 0; q < op.rings.length; q++) n += op.rings[q].length;
      else n += op.pts.length;
    }
    return (sh._n = n);
  }
  // Fast in-place line parsers for the hot `L` and `OB`/`OS` lines: scan the
  // line characters and parse decimal coordinates without slicing the line or
  // building a split() array. Anything unusual (extra whitespace kinds,
  // exponent numbers, long digit strings) returns false and the caller falls
  // back to the original split path, so behaviour stays identical.
  const POW10 = [1, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13, 1e14, 1e15, 1e16, 1e17, 1e18, 1e19, 1e20, 1e21, 1e22];
  const FAST_OUT = [0, 0, 0, 0, 0];
  // P line: x, y, symbol (or -1, symbol, resize), polarity, a skipped token,
  // orientation and (for 8/9) a free angle.
  const P_OUT = [0, 0, 0, 0, 0, 0, 0];
  // Quarter-turn pad rotation values, computed once with the same expression
  // the per-pad path used so placed coordinates stay bit-identical.
  const PAD_COS = [1, Math.cos(90 * Math.PI / 180), Math.cos(180 * Math.PI / 180), Math.cos(270 * Math.PI / 180)];
  const PAD_SIN = [0, Math.sin(90 * Math.PI / 180), Math.sin(180 * Math.PI / 180), Math.sin(270 * Math.PI / 180)];
  let NUM_POS = 0;
  function scanFloat(text, i, end) {
    let c = text.charCodeAt(i), neg = false;
    if (c === 45) { neg = true; c = text.charCodeAt(++i); } else if (c === 43) c = text.charCodeAt(++i);
    let n = 0, digits = 0, frac = 0;
    while (c >= 48 && c <= 57) { n = n * 10 + (c - 48); digits++; c = text.charCodeAt(++i); }
    if (c === 46) {
      c = text.charCodeAt(++i);
      while (c >= 48 && c <= 57) { n = n * 10 + (c - 48); digits++; frac++; c = text.charCodeAt(++i); }
    }
    if (!digits || digits > 15 || frac > 22) return undefined;
    // Reading past `end` can only yield a non-digit (newline, CR, ';', space
    // or NaN at EOF), so the digit loops need no per-character end test.
    if (i < end && c !== 32 && c !== 9 && c !== 10 && c !== 13) return undefined;
    NUM_POS = i;
    let v = n;
    if (frac) v /= POW10[frac];
    return neg ? -v : v;
  }
  // Returns the polarity char code ('P'/'N' or any single-char token), or 0 to
  // fall back. Fills FAST_OUT[0..4] with x1, y1, x2, y2 and the symbol index.
  function parseLFast(text, p, end) {
    let i = p + 1, c = text.charCodeAt(i);
    if (c !== 32 && c !== 9) return 0;
    for (let k = 0; k < 5; k++) {
      // Fused number scan: skip the separator spaces and scan digits without
      // calling scanFloat and without a per-character end check (only a
      // non-digit can sit at `end`, see scanFloat).
      do { c = text.charCodeAt(++i); } while (c === 32 || c === 9);
      if (i >= end) return 0;
      let neg = false;
      if (c === 45) { neg = true; c = text.charCodeAt(++i); } else if (c === 43) c = text.charCodeAt(++i);
      let n = 0, digits = 0, frac = 0;
      while (c >= 48 && c <= 57) { n = n * 10 + (c - 48); digits++; c = text.charCodeAt(++i); }
      if (c === 46) {
        c = text.charCodeAt(++i);
        while (c >= 48 && c <= 57) { n = n * 10 + (c - 48); digits++; frac++; c = text.charCodeAt(++i); }
      }
      if (!digits || digits > 15 || frac > 22) return 0;
      if (c !== 32 && c !== 9 && c !== 10 && c !== 13) return 0;
      let v = n;
      if (frac) v /= POW10[frac];
      FAST_OUT[k] = neg ? -v : v;
    }
    while (i < end && ((c = text.charCodeAt(i)) === 32 || c === 9)) i++;
    if (i >= end) return 0;
    const pol = text.charCodeAt(i);
    i++;
    if (i < end) {
      c = text.charCodeAt(i);
      if (c !== 32 && c !== 9) return 0;
    }
    return pol;
  }
  // `OB x y [kind]` (kind checked for 'H') or `OS x y`; fills FAST_OUT[0..1]
  // and FAST_OUT[2] with the kind char code (0 if the token is absent).
  function parsePairFast(text, p, end, needKind) {
    let i = p + 2, c = text.charCodeAt(i);
    if (c !== 32 && c !== 9) return false;
    while (i < end && ((c = text.charCodeAt(i)) === 32 || c === 9)) i++;
    let v = scanFloat(text, i, end);
    if (v === undefined) return false;
    FAST_OUT[0] = v; i = NUM_POS;
    while (i < end && ((c = text.charCodeAt(i)) === 32 || c === 9)) i++;
    v = scanFloat(text, i, end);
    if (v === undefined) return false;
    FAST_OUT[1] = v; i = NUM_POS;
    if (!needKind) return true;
    FAST_OUT[2] = 0;
    if (i < end) {
      while (i < end && ((c = text.charCodeAt(i)) === 32 || c === 9)) i++;
      if (i < end) {
        const k = text.charCodeAt(i);
        i++;
        if (i < end) {
          c = text.charCodeAt(i);
          if (c !== 32 && c !== 9) return false;
        }
        FAST_OUT[2] = k;
      }
    }
    return true;
  }
  // `P x y sym [polarity ...]` or `P x y -1 sym resize polarity ...`.
  // Fills P_OUT: 0 x, 1 y, 2 symbol, 3 resize, 4 orientation, 5 angle, 6 neg.
  function parsePFast(text, p, end) {
    let i = p + 1, c = text.charCodeAt(i);
    if (c !== 32 && c !== 9) return false;
    for (let k = 0; k < 3; k++) {
      while (i < end && ((c = text.charCodeAt(i)) === 32 || c === 9)) i++;
      const v = scanFloat(text, i, end);
      if (v === undefined) return false;
      P_OUT[k] = v; i = NUM_POS;
    }
    let si = P_OUT[2], resize = 1;
    while (i < end && ((c = text.charCodeAt(i)) === 32 || c === 9)) i++;
    if (i >= end) return false;
    if (si === -1) {
      let v = scanFloat(text, i, end);
      if (v === undefined) return false;
      si = v; i = NUM_POS;
      while (i < end && ((c = text.charCodeAt(i)) === 32 || c === 9)) i++;
      if (i >= end) return false;
      v = scanFloat(text, i, end);
      if (v === undefined) return false;
      resize = v || 1; i = NUM_POS;
      while (i < end && ((c = text.charCodeAt(i)) === 32 || c === 9)) i++;
      if (i >= end) return false;
    }
    const polStart = i;
    while (i < end && ((c = text.charCodeAt(i)) !== 32 && c !== 9)) i++;
    if (i === polStart || i >= end) return false;
    const neg = i - polStart === 1 && text.charCodeAt(polStart) === 78; // 'N'
    c = text.charCodeAt(i);
    if (c !== 32 && c !== 9) return false;
    // The token between polarity and orientation is not used by the parser.
    while (i < end && ((c = text.charCodeAt(i)) === 32 || c === 9)) i++;
    if (i >= end) return false;
    while (i < end && ((c = text.charCodeAt(i)) !== 32 && c !== 9)) i++;
    if (i >= end) return false;
    while (i < end && ((c = text.charCodeAt(i)) === 32 || c === 9)) i++;
    if (i >= end) return false;
    let v = scanFloat(text, i, end);
    if (v === undefined) return false;
    const orient = v; i = NUM_POS;
    let angle = 0;
    if (orient >= 8 && i < end) {
      c = text.charCodeAt(i);
      if (c !== 32 && c !== 9) return false;
      while (i < end && ((c = text.charCodeAt(i)) === 32 || c === 9)) i++;
      if (i < end) {
        v = scanFloat(text, i, end);
        if (v === undefined) return false;
        angle = v; i = NUM_POS;
      }
    }
    P_OUT[2] = si; P_OUT[3] = resize; P_OUT[4] = orient; P_OUT[5] = angle; P_OUT[6] = neg ? 1 : 0;
    return true;
  }
  // `OC xe ye xc yc Y|N`: four coordinates and the direction char code (0 on fallback).
  function parseOcFast(text, p, end) {
    let i = p + 2, c = text.charCodeAt(i);
    if (c !== 32 && c !== 9) return 0;
    for (let k = 0; k < 4; k++) {
      while (i < end && ((c = text.charCodeAt(i)) === 32 || c === 9)) i++;
      const v = scanFloat(text, i, end);
      if (v === undefined) return 0;
      FAST_OUT[k] = v; i = NUM_POS;
    }
    while (i < end && ((c = text.charCodeAt(i)) === 32 || c === 9)) i++;
    if (i >= end) return 0;
    const dir = text.charCodeAt(i++);
    if (i < end) {
      c = text.charCodeAt(i);
      if (c !== 32 && c !== 9) return 0;
    }
    return dir;
  }
  // Parses one features file into ops: { neg, rings } (filled, even-odd) or { neg, pts, w, cap } (stroked). Coordinates in mm.
  // Each op also carries its feature: fi (index used by eda/data FID records), rec (L/A/P/S), attrs; pads add x, y, sym, size;
  // surfaces add holes (per ring: true for a hole of the preceding island).
  // symbolFeatures(name) returns the text of symbols/<name>/features or undefined.
  function parseOdbFeatures(text, symbolFeatures, cache = {}, warn = () => {}, limits = {}) {
    const maxOps = limits.maxOps > 0 ? limits.maxOps : MAX_OPS;
    const maxPts = limits.maxPts > 0 ? limits.maxPts : MAX_PTS;
    const depth = limits.depth || 0;
    // A file's own UNITS line wins; jobs whose features files leave units out
    // pass their per-file unit factor in limits.units (inch by ODB++ default).
    const units = limits.units > 0 ? limits.units : 1;
    let mm = units, fi = -1, pts = 0;
    const um = text.match(/^[ \t]*(?:U[ \t]+|UNITS[ \t]*=[ \t]*)(MM|INCH)/im);
    if (um) mm = /MM/i.test(um[1]) ? 1 : 25.4;
    const charge = n => { if (n > maxPts - pts) throw tooMany('points', maxPts); pts += n; };
    const put = op => { if (ops.length >= maxOps) throw tooMany('objects', maxOps); ops.push(op); };
    const syms = [], shapes = [], ops = [], attrNames = [];
    // Many features repeat the same attribute string; share one object per string.
    const attrCache = new Map();
    const attrsOf = s => {
      if (!s) return EMPTY_ATTRS;
      const hit = attrCache.get(s);
      if (hit) return hit;
      const o = {};
      // Hand scanner instead of split(',').map(kv.trim().split('=')): big
      // files can carry hundreds of thousands of unique attribute strings
      // (e.g. a per-feature ;ID= number), where the array/trim allocations
      // dominated the parse. Same parsing rules as the split form.
      const len = s.length;
      let start = 0;
      while (start <= len) {
        let comma = s.indexOf(',', start);
        if (comma < 0) comma = len;
        let a = start, b = comma;
        while (a < b && isAttrWs(s.charCodeAt(a))) a++;
        while (b > a && isAttrWs(s.charCodeAt(b - 1))) b--;
        let eq = s.indexOf('=', a);
        if (eq >= b) eq = -1;
        if (eq < 0) {
          // An empty trimmed token counts as index 0 (``+'' === 0``), matching +''.
          const nm = attrNames[+s.slice(a, b)];
          if (nm) o[nm] = true;
        } else {
          let idx = 0, plain = eq - a > 0 && eq - a <= 6;
          for (let k = a; plain && k < eq; k++) {
            const d = s.charCodeAt(k) - 48;
            if (d < 0 || d > 9) plain = false; else idx = idx * 10 + d;
          }
          if (!plain) idx = +s.slice(a, eq);
          const nm = attrNames[idx];
          if (nm) {
            const eq2 = s.indexOf('=', eq + 1);
            o[nm] = s.slice(eq + 1, eq2 >= 0 && eq2 < b ? eq2 : b);
          }
        }
        if (comma === len) break;
        start = comma + 1;
      }
      Object.freeze(o);
      attrCache.set(s, o);
      return o;
    };
    const symUnit = mm === 1 ? 0.001 : 0.0254;
    const symbol = idx => {
      // Most lines name the same few symbols: cache the resolved shape per
      // symbol slot so the per-line lookup is an array read, not a key build
      // and cache object lookup.
      const hit = shapes[idx];
      if (hit !== undefined) return hit;
      const s = syms[idx];
      if (!s) return null;
      const key = s.key;
      if (key in cache) return (shapes[idx] = cache[key]);
      cache[key] = null; // guards recursive user symbols
      let shape = odbStdSymbol(s.name, s.k);
      if (!shape) {
        const t = symbolFeatures(s.name);
        if (t !== undefined) {
          if (depth >= MAX_SYMBOL_DEPTH) throw new Error('ODB++ pad symbols are nested more than ' + MAX_SYMBOL_DEPTH + ' deep.');
          shape = { ops: parseOdbFeatures(t, symbolFeatures, cache, warn, { maxOps, maxPts, depth: depth + 1, units }), cap: 'round', d: 0 };
        } else warn('Unknown ODB++ symbol: ' + s.name);
      }
      return (shapes[idx] = cache[key] = shape);
    };
    let surf = null, ring = null;
    // Bounding box of the surface being parsed, kept in locals so the hot
    // OB/OS/OC loops do not reload and store surf._x0.._y1 on every point.
    let sx0 = Infinity, sy0 = Infinity, sx1 = -Infinity, sy1 = -Infinity;
    // Attributes are sliced out only for the lines that store them (L/A/P/S);
    // most lines of a large file carry none.
    const attrAt = (raw, semi) => semi < 0 ? EMPTY_ATTRS : attrsOf(raw.slice(semi + 1));
    // Runs of features commonly carry the same attribute text; compare against
    // the last attribute span before slicing and hashing the string again.
    let lastAttrS = null, lastAttrV = null;
    const attrSpan = (from, to) => {
      const len = to - from;
      if (lastAttrS !== null && lastAttrS.length === len && text.startsWith(lastAttrS, from)) return lastAttrV;
      const s = text.slice(from, to);
      const v = attrsOf(s);
      lastAttrS = s; lastAttrV = v;
      return v;
    };
    const putPad = (fi, xRaw, yRaw, si, resize, neg, orient, angleDeg, attrs) => {
      const sh = symbol(si);
      if (!sh) return;
      const mir = orient >= 4 && orient <= 7 || orient === 9;
      let c = 1, s = 0;
      if (orient >= 8) {
        const ang = angleDeg * Math.PI / 180;
        if (ang) { c = Math.cos(ang); s = Math.sin(ang); }
      } else {
        const q = orient % 4;
        if (q === 1 || q === 2 || q === 3) { c = PAD_COS[q]; s = PAD_SIN[q]; }
        else if (q !== 0) { const ang = q * 90 * Math.PI / 180; c = Math.cos(ang); s = Math.sin(ang); }
      }
      const x0 = xRaw * mm, y0 = yRaw * mm, k = resize !== 1 && resize > 0 ? resize : 1;
      const sym = syms[si].name, size = (sh.d || 0) * k;
      if (sh.rings) {
        const n = shapePts(sh);
        if (n > maxPts - pts) throw tooMany('points', maxPts);
        pts += n;
        BBX0 = BBY0 = Infinity; BBX1 = BBY1 = -Infinity;
        const rings = new Array(sh.rings.length);
        for (let j = 0; j < rings.length; j++) rings[j] = odbPadPts(sh.rings[j], mir, k, c, s, x0, y0);
        put({ neg, rings, bb: [BBX0, BBY0, BBX1, BBY1], fi, rec: 'P', attrs, x: x0, y: y0, sym, size });
      } else for (const op of sh.ops) {
        let n = 0;
        if (op.rings) for (let j = 0; j < op.rings.length; j++) n += op.rings[j].length;
        else n = op.pts.length;
        if (n > maxPts - pts) throw tooMany('points', maxPts);
        pts += n;
        if (op.rings) {
          BBX0 = BBY0 = Infinity; BBX1 = BBY1 = -Infinity;
          const rings = new Array(op.rings.length);
          for (let j = 0; j < rings.length; j++) rings[j] = odbPadPts(op.rings[j], mir, k, c, s, x0, y0);
          put({ neg: neg !== op.neg, rings, bb: [BBX0, BBY0, BBX1, BBY1], fi, rec: 'P', attrs, x: x0, y: y0, sym, size });
        } else {
          BBX0 = BBY0 = Infinity; BBX1 = BBY1 = -Infinity;
          const pts = odbPadPts(op.pts, mir, k, c, s, x0, y0), w = op.w * k, e = w / 2;
          put({ neg: neg !== op.neg, pts, w, cap: op.cap, bb: [BBX0 - e, BBY0 - e, BBX1 + e, BBY1 + e], fi, rec: 'P', attrs, x: x0, y: y0, sym, size });
        }
      }
    };
    let semiCursor = text.indexOf(';', 0);
    for (let pos = 0; pos < text.length;) {
      let nl = text.indexOf('\n', pos);
      if (nl < 0) nl = text.length;
      const end = nl > pos && text.charCodeAt(nl - 1) === 13 ? nl - 1 : nl;
      const lineStart = pos;
      pos = nl + 1;
      // Fast path for the common `L`, `OB` and `OS` lines (the bulk of large
      // features files). Lines with an unusual layout fall through to the
      // generic split path below.
      let p = lineStart, c0 = 0;
      while (p < end && ((c0 = text.charCodeAt(p)) === 32 || c0 === 9)) p++;
      if (p < end && (c0 === 76 || c0 === 80)) {
        if (semiCursor >= 0 && semiCursor < p) semiCursor = text.indexOf(';', p);
        let semi = semiCursor >= 0 && semiCursor < end ? semiCursor : -1;
        let e = semi < 0 ? end : semi;
        if (semi >= 0) while (e > p) { const c = text.charCodeAt(e - 1); if (c === 32 || c === 9) e--; else break; }
        if (c0 === 76 && e > p) {
          const pol = parseLFast(text, p, e);
          if (pol) {
            fi++;
            const sh = symbol(FAST_OUT[4]);
            if (sh) {
              if (4 > maxPts - pts) throw tooMany('points', maxPts);
              pts += 4;
              const x1 = FAST_OUT[0] * mm, y1 = FAST_OUT[1] * mm, x2 = FAST_OUT[2] * mm, y2 = FAST_OUT[3] * mm, h = sh.d / 2;
              let x0 = Infinity, y0 = Infinity, x3 = -Infinity, y3 = -Infinity;
              if (x1 < x0) x0 = x1; if (y1 < y0) y0 = y1; if (x1 > x3) x3 = x1; if (y1 > y3) y3 = y1;
              if (x2 < x0) x0 = x2; if (y2 < y0) y0 = y2; if (x2 > x3) x3 = x2; if (y2 > y3) y3 = y2;
              put({ neg: pol === 78, pts: [x1, y1, x2, y2], w: sh.d, cap: sh.cap, fi, rec: 'L', attrs: semi < 0 ? EMPTY_ATTRS : attrSpan(semi + 1, end), bb: [x0 - h, y0 - h, x3 + h, y3 + h] });
            }
            continue;
          }
        } else if (c0 === 80 && e > p) {
          if (parsePFast(text, p, e)) {
            fi++;
            putPad(fi, P_OUT[0], P_OUT[1], P_OUT[2], P_OUT[3], P_OUT[6] === 1, P_OUT[4], P_OUT[5], semi < 0 ? EMPTY_ATTRS : attrSpan(semi + 1, end));
            continue;
          }
        }
      } else if (p < end && c0 === 79) {
        // Surface lines (OB/OS/OC/OE) carry no attributes, so they skip the
        // semicolon scan; trailing spaces are still trimmed for the parsers.
        let e = end;
        while (e > p) { const c = text.charCodeAt(e - 1); if (c === 32 || c === 9) e--; else break; }
        if (e - p >= 2) {
          const c1 = text.charCodeAt(p + 1);
          if (c1 === 66) {
            if (!surf) continue;
            if (parsePairFast(text, p, e, true)) {
              if (2 > maxPts - pts) throw tooMany('points', maxPts);
              pts += 2;
              const x = FAST_OUT[0] * mm, y = FAST_OUT[1] * mm;
              ring = [x, y]; surf.rings.push(ring); surf.holes.push(FAST_OUT[2] === 72);
              if (x < sx0) sx0 = x; if (y < sy0) sy0 = y;
              if (x > sx1) sx1 = x; if (y > sy1) sy1 = y;
              continue;
            }
          } else if (c1 === 83) {
            if (!ring) continue;
            if (parsePairFast(text, p, e, false)) {
              if (2 > maxPts - pts) throw tooMany('points', maxPts);
              pts += 2;
              const x = FAST_OUT[0] * mm, y = FAST_OUT[1] * mm;
              let rl = ring.length;
              ring[rl] = x; ring[rl + 1] = y;
              if (x < sx0) sx0 = x; if (y < sy0) sy0 = y;
              if (x > sx1) sx1 = x; if (y > sy1) sy1 = y;
              // Consume a run of following `OS x y` lines without returning
              // to the per-line dispatch (surfaces are mostly long OS runs).
              let q = pos;
              while (q < text.length) {
                let j = q, ch = 0;
                while (j < text.length && ((ch = text.charCodeAt(j)) === 32 || ch === 9)) j++;
                if (text.charCodeAt(j) !== 79 || text.charCodeAt(j + 1) !== 83) break;
                if (!parsePairFast(text, j, text.length, false)) break;
                let k = NUM_POS;
                while (k < text.length && ((ch = text.charCodeAt(k)) === 32 || ch === 9)) k++;
                if (text.charCodeAt(k) === 13) k++;
                if (text.charCodeAt(k) !== 10) break;
                if (2 > maxPts - pts) throw tooMany('points', maxPts);
                pts += 2;
                const qx = FAST_OUT[0] * mm, qy = FAST_OUT[1] * mm;
                rl = ring.length;
                ring[rl] = qx; ring[rl + 1] = qy;
                if (qx < sx0) sx0 = qx; if (qy < sy0) sy0 = qy;
                if (qx > sx1) sx1 = qx; if (qy > sy1) sy1 = qy;
                q = k + 1;
              }
              pos = q;
              continue;
            }
          } else if (c1 === 67) {
            if (!ring) continue;
            const dir = parseOcFast(text, p, e);
            if (dir) {
              const n = ring.length;
              BBX0 = sx0; BBY0 = sy0; BBX1 = sx1; BBY1 = sy1;
              const an = odbArcInto(ring, ring[n - 2], ring[n - 1], FAST_OUT[0] * mm, FAST_OUT[1] * mm, FAST_OUT[2] * mm, FAST_OUT[3] * mm, dir === 89) - n;
              if (an > maxPts - pts) throw tooMany('points', maxPts);
              pts += an;
              sx0 = BBX0; sy0 = BBY0; sx1 = BBX1; sy1 = BBY1;
              continue;
            }
          } else if (c1 === 69 && e - p === 2) {
            ring = null; continue;
          }
        }
      }
      const raw = text.slice(lineStart, end);
      const semi = raw.indexOf(';');
      const line = (semi < 0 ? raw : raw.slice(0, semi)).trim();
      if (!line || line[0] === '#') continue;
      const f = line.split(/\s+/);
      switch (f[0]) {
        case '$': break;
        case 'L': {
          fi++;
          const sh = symbol(+f[5]);
          if (sh) {
            charge(4);
            const x1 = +f[1] * mm, y1 = +f[2] * mm, x2 = +f[3] * mm, y2 = +f[4] * mm, h = sh.d / 2;
            let x0 = Infinity, y0 = Infinity, x3 = -Infinity, y3 = -Infinity;
            if (x1 < x0) x0 = x1; if (y1 < y0) y0 = y1; if (x1 > x3) x3 = x1; if (y1 > y3) y3 = y1;
            if (x2 < x0) x0 = x2; if (y2 < y0) y0 = y2; if (x2 > x3) x3 = x2; if (y2 > y3) y3 = y2;
            put({ neg: f[6] === 'N', pts: [x1, y1, x2, y2], w: sh.d, cap: sh.cap, fi, rec: 'L', attrs: attrAt(raw, semi), bb: [x0 - h, y0 - h, x3 + h, y3 + h] });
          }
          break;
        }
        case 'A': {
          fi++;
          const sh = symbol(+f[7]);
          const xs = +f[1] * mm, ys = +f[2] * mm, xe = +f[3] * mm, ye = +f[4] * mm, xc = +f[5] * mm, yc = +f[6] * mm;
          if (sh) {
            BBX0 = BBY0 = Infinity; BBX1 = BBY1 = -Infinity;
            if (xs < BBX0) BBX0 = xs; if (ys < BBY0) BBY0 = ys; if (xs > BBX1) BBX1 = xs; if (ys > BBY1) BBY1 = ys;
            const ptsA = [xs, ys];
            odbArcInto(ptsA, xs, ys, xe, ye, xc, yc, f[10] === 'Y');
            charge(ptsA.length);
            const h = sh.d / 2;
            put({ neg: f[8] === 'N', pts: ptsA, w: sh.d, cap: sh.cap, fi, rec: 'A', attrs: attrAt(raw, semi), bb: [BBX0 - h, BBY0 - h, BBX1 + h, BBY1 + h] });
          }
          break;
        }
        case 'P': {
          fi++;
          let si = +f[3], i = 4, resize = 1;
          if (si === -1) { si = +f[4]; resize = +f[5] || 1; i = 6; }
          const neg = f[i] === 'N', orient = +f[i + 2] || 0;
          putPad(fi, +f[1], +f[2], si, resize, neg, orient, orient >= 8 ? +f[i + 3] || 0 : 0, attrAt(raw, semi));
          break;
        }
        case 'T': case 'B': fi++; break;
        case 'S': fi++; surf = { neg: f[1] === 'N', rings: [], holes: [], fi, rec: 'S', attrs: attrAt(raw, semi) }; sx0 = Infinity; sy0 = Infinity; sx1 = -Infinity; sy1 = -Infinity; break;
        case 'OB': if (surf) {
          charge(2);
          const x = +f[1] * mm, y = +f[2] * mm;
          ring = [x, y]; surf.rings.push(ring); surf.holes.push(f[3] === 'H');
          if (x < sx0) sx0 = x; if (y < sy0) sy0 = y;
          if (x > sx1) sx1 = x; if (y > sy1) sy1 = y;
        } break;
        case 'OS': if (ring) {
          charge(2);
          const x = +f[1] * mm, y = +f[2] * mm;
          ring.push(x, y);
          if (x < sx0) sx0 = x; if (y < sy0) sy0 = y;
          if (x > sx1) sx1 = x; if (y > sy1) sy1 = y;
        } break;
        case 'OC': if (ring) {
          const n = ring.length;
          BBX0 = sx0; BBY0 = sy0; BBX1 = sx1; BBY1 = sy1;
          const an = odbArcInto(ring, ring[n - 2], ring[n - 1], +f[1] * mm, +f[2] * mm, +f[3] * mm, +f[4] * mm, f[5] === 'Y') - n;
          charge(an);
          sx0 = BBX0; sy0 = BBY0; sx1 = BBX1; sy1 = BBY1;
        } break;
        case 'OE': ring = null; break;
        case 'SE':
          if (surf && surf.rings.length) put({ neg: surf.neg, rings: surf.rings, holes: surf.holes, fi: surf.fi, rec: 'S', attrs: surf.attrs, bb: [sx0, sy0, sx1, sy1] });
          surf = null; ring = null; break;
        default:
          if (f[0][0] === '$') { const n = +f[0].slice(1), name = f[1].toLowerCase(), k = f[2] === 'M' ? 0.001 : f[2] === 'I' ? 0.0254 : symUnit; syms[n] = { name, k, key: name + '|' + k }; shapes[n] = undefined; }
          else if (f[0][0] === '@') attrNames[+f[0].slice(1)] = f[1];
      }
    }
    return ops;
  }

  return { odbStdSymbol, odbArc, odbArcInto, parseOdbFeatures, MAX_OPS, MAX_PTS };
});
