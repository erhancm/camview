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
  function odbArc(xs, ys, xe, ye, xc, yc, cw) {
    const dxs = xs - xc, dys = ys - yc, dxe = xe - xc, dye = ye - yc;
    const r = Math.hypot(dxs, dys);
    let sweep = Math.atan2(dxs * dye - dys * dxe, dxs * dxe + dys * dye);
    if (cw) { while (sweep >= -1e-9) sweep -= 2 * Math.PI; } else { while (sweep <= 1e-9) sweep += 2 * Math.PI; }
    const seg = Math.max(2, Math.ceil(Math.abs(sweep) / (Math.PI / 32)));
    const p = new Array(seg * 2);
    if (r > 0) {
      const step = sweep / seg, cd = Math.cos(step), sd = Math.sin(step);
      let c = dxs / r, s = dys / r;
      for (let i = 1; i < seg; i++) {
        const nc = c * cd - s * sd;
        s = s * cd + c * sd;
        c = nc;
        p[2 * i - 2] = xc + r * c;
        p[2 * i - 1] = yc + r * s;
      }
    } else {
      for (let i = 2; i < seg * 2; i += 2) { p[i - 2] = xc; p[i - 1] = yc; }
    }
    p[seg * 2 - 2] = xe;
    p[seg * 2 - 1] = ye;
    return p;
  }
  // Mirrored, scaled and rotated symbol outline (a pad's rings or a stroke path).
  function odbPadPts(pts, mir, k, c, s, x0, y0) {
    const o = new Array(pts.length);
    for (let j = 0; j < pts.length; j += 2) {
      const x = (mir ? -pts[j] : pts[j]) * k, y = pts[j + 1] * k;
      o[j] = x0 + x * c + y * s;
      o[j + 1] = y0 - x * s + y * c;
    }
    return o;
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
    const syms = [], ops = [], attrNames = [];
    // Many features repeat the same attribute string; share one object per string.
    const attrCache = new Map();
    const attrsOf = s => {
      if (!s) return EMPTY_ATTRS;
      const hit = attrCache.get(s);
      if (hit) return hit;
      const o = {};
      for (const kv of s.split(',')) { const [i, v] = kv.trim().split('='); if (attrNames[+i]) o[attrNames[+i]] = v === undefined ? true : v; }
      Object.freeze(o);
      attrCache.set(s, o);
      return o;
    };
    const symUnit = mm === 1 ? 0.001 : 0.0254;
    const symbol = idx => {
      const s = syms[idx];
      if (!s) return null;
      const key = s.key;
      if (key in cache) return cache[key];
      cache[key] = null; // guards recursive user symbols
      let shape = odbStdSymbol(s.name, s.k);
      if (!shape) {
        const t = symbolFeatures(s.name);
        if (t !== undefined) {
          if (depth >= MAX_SYMBOL_DEPTH) throw new Error('ODB++ pad symbols are nested more than ' + MAX_SYMBOL_DEPTH + ' deep.');
          shape = { ops: parseOdbFeatures(t, symbolFeatures, cache, warn, { maxOps, maxPts, depth: depth + 1, units }), cap: 'round', d: 0 };
        } else warn('Unknown ODB++ symbol: ' + s.name);
      }
      return (cache[key] = shape);
    };
    let surf = null, ring = null;
    // Attributes are sliced out only for the lines that store them (L/A/P/S);
    // most lines of a large file carry none.
    const attrAt = (raw, semi) => semi < 0 ? EMPTY_ATTRS : attrsOf(raw.slice(semi + 1));
    for (let pos = 0; pos < text.length;) {
      let nl = text.indexOf('\n', pos);
      if (nl < 0) nl = text.length;
      const end = nl > pos && text.charCodeAt(nl - 1) === 13 ? nl - 1 : nl;
      const raw = text.slice(pos, end);
      pos = nl + 1;
      const semi = raw.indexOf(';');
      const line = (semi < 0 ? raw : raw.slice(0, semi)).trim();
      if (!line || line[0] === '#') continue;
      const f = line.split(/\s+/);
      switch (f[0]) {
        case '$': break;
        case 'L': {
          fi++;
          const sh = symbol(+f[5]);
          if (sh) { charge(4); put({ neg: f[6] === 'N', pts: [+f[1] * mm, +f[2] * mm, +f[3] * mm, +f[4] * mm], w: sh.d, cap: sh.cap, fi, rec: 'L', attrs: attrAt(raw, semi) }); }
          break;
        }
        case 'A': {
          fi++;
          const sh = symbol(+f[7]);
          const xs = +f[1] * mm, ys = +f[2] * mm, xe = +f[3] * mm, ye = +f[4] * mm, xc = +f[5] * mm, yc = +f[6] * mm;
          if (sh) {
            const arc = odbArc(xs, ys, xe, ye, xc, yc, f[10] === 'Y');
            charge(2 + arc.length);
            put({ neg: f[8] === 'N', pts: [xs, ys, ...arc], w: sh.d, cap: sh.cap, fi, rec: 'A', attrs: attrAt(raw, semi) });
          }
          break;
        }
        case 'P': {
          fi++;
          let si = +f[3], i = 4, resize = 1;
          if (si === -1) { si = +f[4]; resize = +f[5] || 1; i = 6; }
          const sh = symbol(si);
          if (!sh) break;
          const neg = f[i] === 'N', orient = +f[i + 2] || 0;
          const mir = orient >= 4 && orient <= 7 || orient === 9;
          const ang = (orient >= 8 ? +f[i + 3] || 0 : (orient % 4) * 90) * Math.PI / 180;
          const c = Math.cos(ang), s = Math.sin(ang), x0 = +f[1] * mm, y0 = +f[2] * mm, k = resize !== 1 && resize > 0 ? resize : 1;
          // mirror in X first, then rotate clockwise
          const pad = { fi, rec: 'P', attrs: attrAt(raw, semi), x: x0, y: y0, sym: syms[si].name, size: (sh.d || 0) * k };
          if (sh.rings) {
            charge(sh.rings.reduce((n, r) => n + r.length, 0));
            const rings = new Array(sh.rings.length);
            for (let j = 0; j < rings.length; j++) rings[j] = odbPadPts(sh.rings[j], mir, k, c, s, x0, y0);
            put(Object.assign({ neg, rings }, pad));
          } else for (const op of sh.ops) {
            charge(op.rings ? op.rings.reduce((n, r) => n + r.length, 0) : op.pts.length);
            if (op.rings) {
              const rings = new Array(op.rings.length);
              for (let j = 0; j < rings.length; j++) rings[j] = odbPadPts(op.rings[j], mir, k, c, s, x0, y0);
              put(Object.assign({ neg: neg !== op.neg, rings }, pad));
            } else put(Object.assign({ neg: neg !== op.neg, pts: odbPadPts(op.pts, mir, k, c, s, x0, y0), w: op.w * k, cap: op.cap }, pad));
          }
          break;
        }
        case 'T': case 'B': fi++; break;
        case 'S': fi++; surf = { neg: f[1] === 'N', rings: [], holes: [], fi, rec: 'S', attrs: attrAt(raw, semi) }; break;
        case 'OB': if (surf) { charge(2); ring = [+f[1] * mm, +f[2] * mm]; surf.rings.push(ring); surf.holes.push(f[3] === 'H'); } break;
        case 'OS': if (ring) { charge(2); ring.push(+f[1] * mm, +f[2] * mm); } break;
        case 'OC': if (ring) { const n = ring.length, arc = odbArc(ring[n - 2], ring[n - 1], +f[1] * mm, +f[2] * mm, +f[3] * mm, +f[4] * mm, f[5] === 'Y'); charge(arc.length); ring.push(...arc); } break;
        case 'OE': ring = null; break;
        case 'SE': if (surf && surf.rings.length) put(surf); surf = null; ring = null; break;
        default:
          if (f[0][0] === '$') { const n = +f[0].slice(1), name = f[1].toLowerCase(), k = f[2] === 'M' ? 0.001 : f[2] === 'I' ? 0.0254 : symUnit; syms[n] = { name, k, key: name + '|' + k }; }
          else if (f[0][0] === '@') attrNames[+f[0].slice(1)] = f[1];
      }
    }
    return ops;
  }

  return { odbStdSymbol, odbArc, parseOdbFeatures, MAX_OPS, MAX_PTS };
});
