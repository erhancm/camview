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
  // Tessellated arc from (xs,ys) to (xe,ye) around (xc,yc); returns points after the start point
  function odbArc(xs, ys, xe, ye, xc, yc, cw) {
    const r = Math.hypot(xs - xc, ys - yc), a0 = Math.atan2(ys - yc, xs - xc);
    let sweep = Math.atan2(ye - yc, xe - xc) - a0;
    if (cw) { while (sweep >= -1e-9) sweep -= 2 * Math.PI; } else { while (sweep <= 1e-9) sweep += 2 * Math.PI; }
    const seg = Math.max(2, Math.ceil(Math.abs(sweep) / (Math.PI / 32)));
    const p = [];
    for (let i = 1; i < seg; i++) { const a = a0 + sweep * i / seg; p.push(xc + r * Math.cos(a), yc + r * Math.sin(a)); }
    p.push(xe, ye);
    return p;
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
    const P = s => +s * mm;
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
      const attrs = () => attrsOf(semi < 0 ? '' : raw.slice(semi + 1));
      switch (f[0]) {
        case '$': break;
        case 'L': {
          fi++;
          const sh = symbol(+f[5]);
          if (sh) { charge(4); put({ neg: f[6] === 'N', pts: [P(f[1]), P(f[2]), P(f[3]), P(f[4])], w: sh.d, cap: sh.cap, fi, rec: 'L', attrs: attrs() }); }
          break;
        }
        case 'A': {
          fi++;
          const sh = symbol(+f[7]);
          const [xs, ys, xe, ye, xc, yc] = f.slice(1, 7).map(P);
          if (sh) {
            const arc = odbArc(xs, ys, xe, ye, xc, yc, f[10] === 'Y');
            charge(2 + arc.length);
            put({ neg: f[8] === 'N', pts: [xs, ys, ...arc], w: sh.d, cap: sh.cap, fi, rec: 'A', attrs: attrs() });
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
          const c = Math.cos(ang), s = Math.sin(ang), x0 = P(f[1]), y0 = P(f[2]), k = resize !== 1 && resize > 0 ? resize : 1;
          // mirror in X first, then rotate clockwise
          const tf = pts => { const o = new Array(pts.length); for (let j = 0; j < pts.length; j += 2) { const x = (mir ? -pts[j] : pts[j]) * k, y = pts[j + 1] * k; o[j] = x0 + x * c + y * s; o[j + 1] = y0 - x * s + y * c; } return o; };
          const pad = { fi, rec: 'P', attrs: attrs(), x: x0, y: y0, sym: syms[si].name, size: (sh.d || 0) * k };
          if (sh.rings) {
            charge(sh.rings.reduce((n, r) => n + r.length, 0));
            put(Object.assign({ neg, rings: sh.rings.map(tf) }, pad));
          } else for (const op of sh.ops) {
            charge(op.rings ? op.rings.reduce((n, r) => n + r.length, 0) : op.pts.length);
            put(Object.assign(op.rings ? { neg: neg !== op.neg, rings: op.rings.map(tf) } : { neg: neg !== op.neg, pts: tf(op.pts), w: op.w * k, cap: op.cap }, pad));
          }
          break;
        }
        case 'T': case 'B': fi++; break;
        case 'S': fi++; surf = { neg: f[1] === 'N', rings: [], holes: [], fi, rec: 'S', attrs: attrs() }; break;
        case 'OB': if (surf) { charge(2); ring = [P(f[1]), P(f[2])]; surf.rings.push(ring); surf.holes.push(f[3] === 'H'); } break;
        case 'OS': if (ring) { charge(2); ring.push(P(f[1]), P(f[2])); } break;
        case 'OC': if (ring) { const n = ring.length, arc = odbArc(ring[n - 2], ring[n - 1], P(f[1]), P(f[2]), P(f[3]), P(f[4]), f[5] === 'Y'); charge(arc.length); ring.push(...arc); } break;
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
