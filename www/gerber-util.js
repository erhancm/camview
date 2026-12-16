/* CAMView — Gerber geometry helpers, expressions, tokens, file classification.
 *
 * Part of gerber.js, split out by topic: gerber.js re-exports the public API.
 * Loaded as a classic script (window.GerberUtil) and via require() in Node. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.GerberUtil = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const TAU = Math.PI * 2, MM_PER_INCH = 25.4;
  const EPS = 1e-9;
  // A polygon aperture or macro primitive takes its side count from the file,
  // so a corrupt or hostile file can ask for billions of sides. Every side is
  // two coordinates: cap the count so one short command cannot allocate a
  // gigabyte of numbers. Real apertures use a few dozen sides at most.
  const MAX_POLYGON_SIDES = 4096;

  // ---------- geometry helpers (model units are mm) ----------
  function bboxOf(it) {
    if (it.t === 'circ') {
      if (!Number.isFinite(it.cx) || !Number.isFinite(it.cy) || !Number.isFinite(it.r)) return [Infinity, Infinity, -Infinity, -Infinity];
      const r = it.r + (it.fill ? 0 : (it.w || 0) / 2);
      if (!Number.isFinite(r)) return [Infinity, Infinity, -Infinity, -Infinity];
      return [it.cx - r, it.cy - r, it.cx + r, it.cy + r];
    }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const p = it.pts || [];
    for (let k = 0; k + 1 < p.length; k += 2) {
      const x = p[k], y = p[k + 1];
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    const h = Number.isFinite(it.w) ? (it.w || 0) / 2 : 0;
    return [x0 - h, y0 - h, x1 + h, y1 + h];
  }
  function unionBB(list) {
    let b = null;
    for (const q of list) {
      if (!q || q.length !== 4 || !q.every(Number.isFinite)) continue;
      if (!b) b = q.slice();
      else { if (q[0] < b[0]) b[0] = q[0]; if (q[1] < b[1]) b[1] = q[1]; if (q[2] > b[2]) b[2] = q[2]; if (q[3] > b[3]) b[3] = q[3]; }
    }
    return b;
  }
  const circlePts = (cx, cy, r, seg = 48, a0 = 0, a1 = TAU) => {
    const out = [];
    for (let i = 0; i <= seg; i++) {
      const a = a0 + (a1 - a0) * i / seg;
      out.push(cx + r * Math.cos(a), cy + r * Math.sin(a));
    }
    return out;
  };
  // Convex hull of flat [x, y, …] points, counter-clockwise. Aperture sweeps
  // along a draw are hulls of the aperture at both segment ends.
  function convexHull(pts) {
    const p = [];
    for (let i = 0; i + 1 < pts.length; i += 2) p.push([pts[i], pts[i + 1]]);
    p.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    if (p.length < 3) return p.flat();
    const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo = [], up = [];
    for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
    for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
    return lo.slice(0, -1).concat(up.slice(0, -1)).flat();
  };
  // True when a flat [x, y, …] polygon is convex (collinear edges allowed).
  function isConvexPoly(pts) {
    const n = pts.length / 2;
    if (n < 3) return false;
    let sign = 0;
    for (let i = 0; i < n; i++) {
      const a = (i * 2), b = ((i + 1) % n) * 2, c = ((i + 2) % n) * 2;
      const cr = (pts[b] - pts[a]) * (pts[c + 1] - pts[a + 1]) - (pts[b + 1] - pts[a + 1]) * (pts[c] - pts[a]);
      if (Math.abs(cr) < 1e-9) continue;
      const s = cr > 0 ? 1 : -1;
      if (sign && s !== sign) return false;
      sign = s;
    }
    return true;
  }
  const rectPts = (cx, cy, w, h) => [cx - w / 2, cy - h / 2, cx + w / 2, cy - h / 2, cx + w / 2, cy + h / 2, cx - w / 2, cy + h / 2];
  function rotatePts(pts, deg) {
    if (!deg) return pts;
    const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), out = new Array(pts.length);
    for (let k = 0; k < pts.length; k += 2) { out[k] = pts[k] * c - pts[k + 1] * s; out[k + 1] = pts[k] * s + pts[k + 1] * c; }
    return out;
  }
  function regularPolygon(cx, cy, n, diam, rot) {
    const r = diam / 2, out = [];
    for (let i = 0; i < n; i++) {
      const a = (rot || 0) * Math.PI / 180 + i * TAU / n;
      out.push(cx + r * Math.cos(a), cy + r * Math.sin(a));
    }
    return out;
  }
  function stadiumPts(cx, cy, w, h) {
    if (Math.abs(w - h) < 1e-9) return circlePts(cx, cy, w / 2, 48);
    const out = [];
    if (w > h) {
      const r = h / 2, half = (w - h) / 2;
      for (let i = 0; i <= 24; i++) { const a = -Math.PI / 2 + Math.PI * i / 24; out.push(cx + half + r * Math.cos(a), cy + r * Math.sin(a)); }
      for (let i = 0; i <= 24; i++) { const a = Math.PI / 2 + Math.PI * i / 24; out.push(cx - half + r * Math.cos(a), cy + r * Math.sin(a)); }
    } else {
      const r = w / 2, half = (h - w) / 2;
      for (let i = 0; i <= 24; i++) { const a = Math.PI * i / 24; out.push(cx + r * Math.cos(a), cy + half + r * Math.sin(a)); }
      for (let i = 0; i <= 24; i++) { const a = Math.PI + Math.PI * i / 24; out.push(cx + r * Math.cos(a), cy - half + r * Math.sin(a)); }
    }
    return out;
  }
  // Sample a circular arc from (x0,y0) to (x1,y1) around (cx,cy) as a flat
  // polyline, 5 degrees per segment (at least 6). Shared by the Gerber arc
  // command and the Excellon G02/G03 route arc so both flatten identically.
  function sampleArc(cx, cy, r, x0, y0, x1, y1, cw) {
    const a0 = Math.atan2(y0 - cy, x0 - cx), a1 = Math.atan2(y1 - cy, x1 - cx);
    let d = a1 - a0;
    if (cw) { if (d >= -EPS) d -= TAU; } else { if (d <= EPS) d += TAU; }
    // Quantize the segment count: atan2 of exact 90/180-degree arcs lands a
    // few ulps either side of the 5-degree step boundary, so the same arc
    // could get 18 or 19 segments (and change count again on re-export).
    const n = Math.max(6, Math.ceil(Math.abs(d) / (Math.PI / 36) - 1e-9));
    const pts = [x0, y0];
    for (let k = 1; k <= n; k++) {
      const a = a0 + d * k / n;
      pts.push(cx + r * Math.cos(a), cy + r * Math.sin(a));
    }
    return pts;
  }
  function ringPts(cx, cy, rOut, rIn, seg = 64) {
    const outer = circlePts(cx, cy, rOut, seg), inner = circlePts(cx, cy, rIn, seg).reverse();
    return { pts: outer, holes: [inner] };
  }

  // ---------- aperture-macro arithmetic ($1 + $2, $1x2, parentheses) ----------
  // Deliberately not eval(): a Gerber file must never become executable code.
  function evalExpr(src, vars) {
    const s = String(src == null ? '' : src).replace(/\s+/g, '');
    let i = 0;
    const peek = () => s[i];
    function skip() { while (s[i] === ' ') i++; }
    function atom() {
      skip();
      if (s[i] === '(') { i++; const v = expr(); if (s[i] === ')') i++; return v; }
      if (s[i] === '$') {
        i++; let n = '';
        while (/[0-9]/.test(s[i] || '')) n += s[i++];
        return +vars[n] || 0;
      }
      let t = '';
      if (s[i] === '+' || s[i] === '-') t += s[i++];
      while (/[0-9.]/.test(s[i] || '')) t += s[i++];
      if (/[eE]/.test(s[i] || '')) { t += s[i++]; if (/[+-]/.test(s[i] || '')) t += s[i++]; while (/[0-9]/.test(s[i] || '')) t += s[i++]; }
      return parseFloat(t) || 0;
    }
    function unary() {
      skip();
      if (s[i] === '-') { i++; return -unary(); }
      if (s[i] === '+') { i++; return unary(); }
      return atom();
    }
    function term() {
      let v = unary();
      for (;;) {
        skip();
        const c = s[i];
        if (c === 'x' || c === 'X' || c === '*') { i++; v *= unary(); }
        else if (c === '/') { i++; const d = unary(); v = Math.abs(d) < EPS ? 0 : v / d; }
        else return v;
      }
    }
    function expr() {
      let v = term();
      for (;;) {
        skip();
        if (s[i] === '+') { i++; v += term(); }
        else if (s[i] === '-') { i++; v -= term(); }
        else return v;
      }
    }
    try { const v = expr(); return Number.isFinite(v) ? v : 0; } catch (e) { return 0; }
  }

  // ---------- command tokenizer ----------
  // Gerber commands end with '*'; extended commands are wrapped in '%...%' and
  // may contain several '*' separated statements (notably %AM...%).
  function* tokens(text) {
    let i = 0;
    const n = text.length;
    while (i < n) {
      const c = text.charCodeAt(i);
      if (c === 37) { // '%'
        const j = text.indexOf('%', i + 1);
        if (j < 0) { yield { ext: true, body: text.slice(i + 1) }; break; }
        yield { ext: true, body: text.slice(i + 1, j) };
        i = j + 1;
      } else if (c === 42 || c <= 32) { // '*' or whitespace
        i++;
      } else {
        const j = text.indexOf('*', i);
        if (j < 0) { const rest = text.slice(i).trim(); if (rest) yield { ext: false, body: rest }; break; }
        const body = text.slice(i, j).trim();
        if (body) yield { ext: false, body };
        i = j + 1;
      }
    }
  }

  // ---------- file metadata / layer classification ----------
  function splitCsv(s) { return String(s || '').split(',').map(v => v.trim()); }

  const EXT = {
    gtl: ['copper', 'top'], gbl: ['copper', 'bottom'],
    gts: ['mask', 'top'], gbs: ['mask', 'bottom'],
    gto: ['silk', 'top'], gbo: ['silk', 'bottom'],
    gtp: ['paste', 'top'], gbp: ['paste', 'bottom'],
    gko: ['outline', ''], gm1: ['outline', ''], gm2: ['other', ''], gm3: ['other', ''], gm4: ['other', ''],
    cmp: ['copper', 'top'], sol: ['copper', 'bottom'],
    stc: ['mask', 'top'], sts: ['mask', 'bottom'],
    plc: ['silk', 'top'], pls: ['silk', 'bottom'],
    crc: ['paste', 'top'], crs: ['paste', 'bottom'],
    drl: ['drill', ''], drd: ['drill', ''], xln: ['drill', ''], exc: ['drill', ''], nc: ['drill', ''], ncd: ['drill', ''], tap: ['drill', ''], npt: ['drill', 'bottom'],
    gbrjob: ['job', ''],
  };

  // P-CAD (and Altium/CAM350 exports of P-CAD boards) name layers with
  // concatenated words: Soldtop, Silkbot, Pastebot, Plotrout, TopAssyRef,
  // Layer2, Fabrication_Notes. The generic rules below expect separators
  // between words, so match the compact name first.
  function fromConcatenatedName(low) {
    const stem = low.replace(/\.[a-z0-9]+$/, '');
    const c = stem.replace(/[^a-z0-9]+/g, '');
    if (!c) return null;
    // Side from a KiCad/Eagle-style _b/_t token or from the concatenated word.
    const side = /(?:^|[-_.])(bottom|bot|b)(?:[-_.]|$)/.test(low) ? 'bottom'
      : /(?:^|[-_.])(top|t)(?:[-_.]|$)/.test(low) ? 'top'
      : /bottom|bot/.test(c) ? 'bottom' : /top/.test(c) ? 'top' : '';
    // Short CAM names: SST/SSB silk, SMT/SMB mask, SPT/SPB paste.
    const short = /^(ss|sm|sp)(t|b|top|bot)$/.exec(c);
    if (short) return { kind: { ss: 'silk', sm: 'mask', sp: 'paste' }[short[1]], side: short[2][0] === 'b' ? 'bottom' : 'top' };
    if (/assy|assembly|assref|refdes|placement/.test(c) || /^(?:top|bot|bottom)ref$|^ref(?:top|bot|bottom)$/.test(c)) return { kind: 'assembly', side };
    if (/drill(?:drawing|dwg|chart|map|guide)|drawing|manufacturer|fabrication|fabdoc|dimension|titleblock/.test(c)) return { kind: 'other', side: '' };
    if (/paste|stencil|cream/.test(c)) return { kind: 'paste', side: side || 'top' };
    if (/soldermask|solder(?:top|bot|bottom)|sold(?:top|bot|bottom)|(?:top|bot|bottom)(?:solder|sold)?(?:mask|resist)|(?:mask|resist)(?:top|bot|bottom)/.test(c)) return { kind: 'mask', side: side || 'top' };
    if (/silkscreen|silk|legend|overlay|nomenclature/.test(c)) return { kind: 'silk', side: side || 'top' };
    if (/plotrout|boardrout|outline$|rout$/.test(c)) return { kind: 'outline', side: '' };
    const lyr = /^(?:l|layer|inner|in|mid|midlayer|signal|sig|internalplane|plane|innerlayer)(\d{1,2})$/.exec(c);
    if (lyr) return { kind: 'copper', side: 'inner', order: +lyr[1] || 1 };
    if (/^(top|upper|bottom|lower|bot)(layer|copper|side|signal)?$/.test(c)) {
      const sd = /^(top|upper)/.test(c) ? 'top' : 'bottom';
      return { kind: 'copper', side: sd, order: sd === 'top' ? 0 : 1e6 };
    }
    return null;
  }

  function layerFromFilename(name) {
    const base = String(name || '').split('/').pop();
    const low = base.toLowerCase().replace(/\s+/g, '_');
    const ext = (low.match(/\.([a-z0-9]+)$/) || [])[1] || '';
    const concat = fromConcatenatedName(low);
    if (concat) return concat;
    // KiCad / generic descriptive names win over the bare ".gbr" extension
    const cu = /(?:^|[-_.])(f_cu|top_cu)(?:[-_.]|$)/i.exec(low);
    if (cu) return { kind: 'copper', side: 'top', order: 0 };
    if (/(?:^|[-_.])(b_cu|bot_cu)(?:[-_.]|$)/i.test(low)) return { kind: 'copper', side: 'bottom', order: 1e6 };
    const inCu = /(?:^|[-_.])in(\d+)_cu(?:[-_.]|$)/i.exec(low);
    if (inCu) return { kind: 'copper', side: 'inner', order: +inCu[1] || 1 };
    if (/(?:^|[-_.])f_mask(?:[-_.]|$)/i.test(low)) return { kind: 'mask', side: 'top' };
    if (/(?:^|[-_.])b_mask(?:[-_.]|$)/i.test(low)) return { kind: 'mask', side: 'bottom' };
    if (/(?:^|[-_.])f_silkscreen(?:[-_.]|$)/i.test(low)) return { kind: 'silk', side: 'top' };
    if (/(?:^|[-_.])b_silkscreen(?:[-_.]|$)/i.test(low)) return { kind: 'silk', side: 'bottom' };
    if (/(?:^|[-_.])f_paste(?:[-_.]|$)/i.test(low)) return { kind: 'paste', side: 'top' };
    if (/(?:^|[-_.])b_paste(?:[-_.]|$)/i.test(low)) return { kind: 'paste', side: 'bottom' };
    if (/(?:^|[-_.])edge_cuts(?:[-_.]|$)/i.test(low)) return { kind: 'outline', side: '' };
    if (/(?:^|[-_.])(npth|nonplated|non_plated)(?:[-_.]|$)/i.test(low)) return { kind: 'drill', side: '', plated: false };
    if (/(?:^|[-_.])(pth|plated)(?:[-_.]|$)/i.test(low)) return { kind: 'drill', side: '', plated: true };
    if (/(?:^|[-_.])(outline|profile|edge|keepout)(?:[-_.]|$)/i.test(low)) return { kind: 'outline', side: '' };
    const grp = /(?:^|[-_.])group(\d+)(?:[-_.]|$)/i.exec(low);
    if (grp) return { kind: 'copper', side: 'inner', order: +grp[1] || 1 };
    if (/(?:^|[-_.])front(?:[-_.]|$)/i.test(low)) return { kind: 'copper', side: 'top', order: 0 };
    if (/(?:^|[-_.])back(?:[-_.]|$)/i.test(low)) return { kind: 'copper', side: 'bottom', order: 1e6 };
    if (/(?:^|[-_.])fab(?:[-_.]|$)/i.test(low)) return { kind: 'other', side: '' };
    if (/(?:^|[-_.])(silk|silkscreen|legend|overlay)(?:[-_.]|$)/i.test(low)) return { kind: 'silk', side: /bot|bottom|^b[-_.]/.test(low) ? 'bottom' : 'top' };
    if (/(?:^|[-_.])mask(?:[-_.]|$)/i.test(low)) return { kind: 'mask', side: /bot|bottom|^b[-_.]/.test(low) ? 'bottom' : 'top' };
    if (/(?:^|[-_.])paste(?:[-_.]|$)/i.test(low)) return { kind: 'paste', side: /bot|bottom|^b[-_.]/.test(low) ? 'bottom' : 'top' };
    if (/(?:^|[-_.])(drill|route)(?:[-_.]|$)/i.test(low)) return { kind: 'drill', side: '' };
    if (/(?:^|[-_.])(copper|cu)(?:[-_.]|$)/i.test(low)) {
      const side = /(?:^|[-_.])(bottom|bot|b)(?:[-_.]|$)/i.test(low) ? 'bottom' : /(?:^|[-_.])(top|t)(?:[-_.]|$)/i.test(low) ? 'top' : '';
      return { kind: 'copper', side, order: side === 'bottom' ? 1e6 : side === 'top' ? 0 : 500 };
    }
    // A bare side word is only a guess: a name the file carries inside wins.
    if (/(?:^|[-_.])(top|upper)(?:[-_.]|$)/i.test(low)) return { kind: 'copper', side: 'top', order: 0, weak: true };
    if (/(?:^|[-_.])(bottom|lower|bot)(?:[-_.]|$)/i.test(low)) return { kind: 'copper', side: 'bottom', order: 1e6, weak: true };
    if (EXT[ext]) {
      const [kind, side] = EXT[ext];
      if (kind === 'copper') return { kind, side, order: side === 'top' ? 0 : 1e6 };
      return { kind, side };
    }
    const g = /\.g(\d+)$/.exec(low);
    if (g) return { kind: 'copper', side: 'inner', order: +g[1] || 1, num: +g[1], weak: true };
    return null;
  }

  function layerFromFunction(fn) {
    const p = splitCsv(fn), head = (p[0] || '').toLowerCase();
    let side = '';
    for (const tok of p.slice(1)) {
      if (/^(top|t)$/i.test(tok)) side = 'top';
      else if (/^(bot|bottom|b)$/i.test(tok)) side = 'bottom';
      else if (/^(inr|inner)$/i.test(tok)) side = 'inner';
    }
    const lnum = (p[1] || '').match(/^l(\d+)$/i);
    if (head === 'copper') {
      const order = lnum ? +lnum[1] : (side === 'bottom' ? 1e6 : side === 'top' ? 0 : 500);
      return { kind: 'copper', side: side || (order === 0 ? 'top' : order === 1e6 ? 'bottom' : 'inner'), order };
    }
    if (head === 'soldermask' || head === 'solder_mask') return { kind: 'mask', side };
    if (head === 'legend' || head === 'silkscreen' || head === 'silk_screen') return { kind: 'silk', side };
    if (head === 'solderpaste' || head === 'paste' || head === 'solder_paste') return { kind: 'paste', side };
    if (head === 'profile') return { kind: 'outline', side: '' };
    if (head === 'assembly' || head === 'assemblydrawing') return { kind: 'assembly', side };
    if (head === 'component') return { kind: 'component', side };
    // a drill map is a drawing of the holes (symbols, a legend), not the holes
    if (head === 'drillmap') return { kind: 'other', side: '', name: 'Drill map' };
    if (/^(plated|nonplated|non-plated)$/.test(head)) return { kind: 'drill', side: '', plated: head === 'plated' };
    if (/drill|route/.test(fn || '')) return { kind: 'drill', side: '' };
    return null;
  }

  // Layer names written inside a Gerber file, most specific first.
  function innerNames(attrs) {
    if (!attrs) return [];
    const list = [attrs.LN, ...(attrs.commentNames || []), attrs.IN].filter(v => v && String(v).trim());
    // "Silktop.pho", "Silkscreen Top", "C:\\job\\AssyTop.pho": make each one a filename.
    return list.map(v => String(v).trim().replace(/\\/g, '/').replace(/\s+/g, '_'));
  }

  // text (optional): the Gerber file's text. A file only its name calls a
  // drill file that flashes nothing is a drill drawing (Proteus "Drill.GBR":
  // a symbol at each hole and a legend), not the holes.
  function classifyFile(name, attrs, jobFn, text) {
    const fn = jobFn || (attrs && attrs.FileFunction) || '';
    let info = layerFromFunction(fn);
    let fromName = layerFromFilename(name);
    // A renamed file still carries its layer name inside: %LN, %IN or a header
    // comment ("Layer 3: Silktop.pho"). Use it when the filename says nothing
    // or only guesses from a bare side word.
    if (!fromName || fromName.weak) {
      for (const n of innerNames(attrs)) {
        const r = layerFromFilename(n);
        if (r && !r.weak) { fromName = Object.assign({ innerName: n.split('/').pop() }, r); break; }
      }
    }
    if (fromName) { fromName = Object.assign({}, fromName); delete fromName.weak; }
    // A FileFunction of "Other" is not useful; fall back to the filename.
    if ((!info || /^other/i.test(fn)) && fromName) info = fromName;
    if (!info) info = { kind: 'other', side: '' };
    // Documentation layers have no role of their own: keep the filename so the
    // Display Colors list says "Fabrication_Notes", not ten times "Other".
    if (info.kind === 'other' && !info.name) info.name = String(info.innerName || name || '').split('/').pop().replace(/\.[^.]+$/, '');
    if (info === fromName && info.kind === 'drill' && typeof text === 'string' && !/D0*3\*/.test(text)) info = { kind: 'other', side: '', name: 'Drill drawing' };
    if (info.kind === 'drill' && info.plated === undefined) info.plated = !/npth|non.?plated/i.test(name);
    if (info.kind === 'copper') {
      if (info.order === undefined) info.order = fromName && fromName.order !== undefined ? fromName.order : (info.side === 'top' ? 0 : info.side === 'bottom' ? 1e6 : 500);
      if (!info.side) info.side = info.order === 0 ? 'top' : info.order === 1e6 ? 'bottom' : 'inner';
    }
    info.fileFunction = fn;
    return info;
  }

  function friendlyName(info, idx) {
    const side = info.side === 'bottom' ? 'Bottom' : info.side === 'top' ? 'Top' : info.side === 'inner' ? 'Inner ' + (idx || '') : '';
    switch (info.kind) {
      case 'copper': return info.side === 'top' ? 'Top copper' : info.side === 'bottom' ? 'Bottom copper' : 'Inner ' + (idx || '') + ' copper';
      case 'mask': return side + ' soldermask';
      case 'silk': return side + ' silkscreen';
      case 'paste': return side + ' paste';
      case 'outline': return 'Board outline';
      case 'drill': return 'Drill holes';
      case 'assembly': return side + ' assembly';
      case 'component': return side + ' components';
      default: return String(info.name || 'Other').split('/').pop();
    }
  }

  return {
    EPS, MAX_POLYGON_SIDES, MM_PER_INCH, TAU, bboxOf, circlePts, classifyFile, convexHull, evalExpr, friendlyName, isConvexPoly, layerFromFilename,
    layerFromFunction, rectPts, regularPolygon, ringPts, rotatePts, sampleArc, stadiumPts, tokens, unionBB
  };
});
