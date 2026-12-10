/* CAMView — Gerber (RS-274X/X2) and Excellon parser.
 *
 * Pure data in / data out: no DOM, no network. Loaded as a classic script in
 * the browser (window.Gerber) and via require() in the Node tests.
 *
 * The parser follows the rule that one unknown or unsupported command must not
 * discard the rest of the image: it warns, skips, and keeps going.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Gerber = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const TAU = Math.PI * 2, MM_PER_INCH = 25.4;
  const EPS = 1e-9;

  // ---------- geometry helpers (model units are mm) ----------
  function bboxOf(it) {
    if (it.t === 'circ') {
      const r = it.r + (it.fill ? 0 : (it.w || 0) / 2);
      return [it.cx - r, it.cy - r, it.cx + r, it.cy + r];
    }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const p = it.pts || [];
    for (let k = 0; k < p.length; k += 2) {
      if (p[k] < x0) x0 = p[k]; if (p[k] > x1) x1 = p[k];
      if (p[k + 1] < y0) y0 = p[k + 1]; if (p[k + 1] > y1) y1 = p[k + 1];
    }
    const h = (it.w || 0) / 2;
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
      const c = text[i];
      if (c === '%') {
        const j = text.indexOf('%', i + 1);
        if (j < 0) { yield { ext: true, body: text.slice(i + 1) }; break; }
        yield { ext: true, body: text.slice(i + 1, j) };
        i = j + 1;
      } else if (c === '*' || /\s/.test(c)) {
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
    if (head === 'assembly') return { kind: 'assembly', side };
    if (head === 'component') return { kind: 'component', side };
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

  function classifyFile(name, attrs, jobFn) {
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

  // ---------- Gerber parser ----------
  function parseGerber(text, name) {
    text = String(text).replace(/^\uFEFF/, '');
    const items = [], warnings = [], attrs = {}, apertures = {}, macros = {};
    let unit = 1, unitKnown = false, fmt = null, fmtKnown = false;
    let x = 0, y = 0, op = null, interp = 1, quad = 'multi', absolute = true;
    let region = false, contour = [], regionNeg = false;
    let polarity = 'dark', current = null, pendingAper = {}, obj = {};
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
      it.bb = bboxOf(it);
      let neg = region ? (regionNeg || polarity === 'clear') : polarity === 'clear';
      if (it.off) { neg = !neg; delete it.off; }
      if (neg) it.neg = true;
      if (obj.N) it.net = obj.N;
      if (obj.C) it.comp = obj.C;
      items.push(it);
      sawContent = true;
    }
    function addStroke(pts, ap, px, py) {
      if (pts.length < 4) return;
      // A zero-width aperture is technically invalid but common on outline
      // layers (Eagle .gko); draw a hairline rather than dropping the outline.
      const w = strokeWidth(ap);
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
            if (/NEG/.test(b)) warn('Negative image polarity (IPNEG) is not inverted; the image is shown as drawn.');
          } else if (/^OF/.test(b)) {
            const m = /^OFA([+-]?[0-9.]+)B([+-]?[0-9.]+)/.exec(b);
            if (m && (Math.abs(+m[1]) > EPS || Math.abs(+m[2]) > EPS)) warn('Image offset OF' + m[1] + 'B' + m[2] + ' is not applied.');
          } else if (/^SF/.test(b)) {
            // SF A1B1 is the default and a no-op; only a real scale matters.
            const m = /^SFA([+-]?[0-9.]+)(?:B([+-]?[0-9.]+))?/.exec(b);
            const a = m ? +m[1] : 1, bb = m && m[2] !== undefined ? +m[2] : a;
            if (Math.abs(a - 1) > EPS || Math.abs(bb - 1) > EPS) warn('Image scale SF' + (m ? m[1] + 'B' + bb : '') + ' is not applied.');
          } else if (/^MI/.test(b)) {
            // MI A0B0 means no mirror. Many CAM tools still emit it.
            const m = /^MIA([01]?)B?([01]?)/.exec(b);
            const a = m && m[1] === '1' ? 1 : 0, bb = m && m[2] === '1' ? 1 : 0;
            if (a || bb) warn('Image mirror MI' + b.slice(2) + ' is not applied.');
          } else if (/^IR/.test(b)) {
            const m = /^IR([+-]?[0-9.]+)/.exec(b);
            if (m && Math.abs(+m[1]) > EPS) warn('Image rotation IR' + m[1] + ' is not applied.');
          } else if (/^AS/.test(b)) {
            const m = /^ASA([01])B([01])/.exec(b);
            if (m && (+m[1] || +m[2])) warn('Axis select AS' + b.slice(2) + ' is not applied.');
          } else if (/^AB/.test(b)) {
            warn('Area block (AB) is not supported; ignored.');
          } else if (/^LM/.test(b)) {
            if (!/^LMN$/.test(b)) warn('Layer mirror LM' + b.slice(2) + ' is not applied.');
          } else if (/^LR/.test(b)) {
            const m = /^LR([+-]?[0-9.]+)/.exec(b);
            if (m && Math.abs(+m[1]) > EPS) warn('Layer rotation LR' + m[1] + ' is not applied.');
          } else if (/^LS/.test(b)) {
            const m = /^LS([+-]?[0-9.]+)/.exec(b);
            if (m && Math.abs(+m[1] - 1) > EPS) warn('Layer scale LS' + m[1] + ' is not applied.');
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
        for (const it of flashItems(current, x, y)) {
          const fn = current ? String(current.attrs.AperFunction || '') : '';
          it.cls = /via/i.test(fn) ? 'via' : 'pad';
          if (it.cls === 'via') it.via = current.type;
          it.shape = current ? current.type : '';
          it.size = current ? apValue(current, 0) * scale() : 0;
          it.wx = x; it.wy = y;
          if (fn) it.fn = fn; // aperture function (X2), e.g. FiducialPad,Local
          // X3 component layer: the ComponentMain flash is the placement (refdes, rotation, value, footprint …)
          if (/^ComponentMain/i.test(fn) && obj.C) it.place = Object.assign({}, obj, { x, y });
          emit(it);
        }
      }
    }
    if (region) finishRegion();
    closeSR();
    if (!sawContent) warn('No drawable Gerber objects found.');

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
      items.push({ t: 'circ', cx: px, cy: py, r: d / 2, w: 0, fill: true, drill: d, plated });
    }
    function addSlot(x1, y1, x2, y2) {
      if (!(tool && tools[tool] > 0)) { warn('Slot before a tool was selected.'); return; }
      const d = tools[tool] * scale();
      if (Math.hypot(x2 - x1, y2 - y1) < 1e-9) { addHit(x1, y1); return; }
      items.push({ t: 'poly', pts: [x1, y1, x2, y2], w: d, closed: false, fill: false, drill: d, plated });
    }
    function finishRoute() {
      if (route && route.length >= 4) {
        items.push({ t: 'poly', pts: route.slice(), w: tools[tool] * scale(), closed: false, fill: false, drill: tools[tool] * scale(), plated });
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
      if (tf) { tools[+tf[1]] = parseFloat(tf[2]); return; }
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
        continue;
      }
      if (inHeader) { handleHeaderLine(line); continue; }
      handleBodyLine(line);
    }
    if (!unitKnown) { unit = MM_PER_INCH; warn('Excellon has no unit statement; assuming inch.'); }
    return { name, items, warnings, unit, bounds: unionBB(items.map(it => bboxOf(it))) };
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

  // ---------- design builder ----------
  // Parts from Gerber X3 component layers: one per ComponentMain flash. rot is
  // the common placement rotation (degrees counter-clockwise seen from the top,
  // the footprint's board angle as KiCad's position file gives it). X3 measures
  // a bottom part from a footprint mirrored about the Y axis, KiCad about the X
  // axis: the two differ by 180°. The layer's other objects of that refdes
  // (courtyard, outline, pins) become the part's items.
  function componentParts(items, layers, warn) {
    const parts = {};
    for (const it of items) {
      const q = it.place, l = layers[it.L];
      if (!q || !l || l.type !== 'COMPONENT') continue;
      const ref = q.C;
      if (parts[ref]) { warn('Component ' + ref + ' placed twice in the component layers; the second is ignored.'); continue; }
      const bottom = l.side === 'bottom', crot = Number.isFinite(+q.CRot) ? +q.CRot : 0;
      const attrs = {};
      for (const [k, v] of Object.entries(q)) if (/^C[A-Z]/.test(k) && k !== 'CRot') attrs[k.slice(1)] = v;
      if (q.CVal !== undefined) attrs.Value = q.CVal;
      parts[ref] = { ref, ptype: q.CVal || q.CFtp || '', decal: q.CFtp || '', x: q.x, y: q.y, ori: crot, mir: bottom,
        rot: (((bottom ? crot - 180 : crot) % 360) + 360) % 360, glue: '', attrs, items: [], pins: [], bb: null };
    }
    for (const it of items) {
      const l = layers[it.L];
      if (!it.comp || !l || l.type !== 'COMPONENT' || !parts[it.comp]) continue;
      const p = parts[it.comp];
      it.part = it.comp; p.items.push(it); p.bb = unionBB([p.bb, it.bb]);
    }
    return parts;
  }

  function buildDesign(entries, opts = {}) {
    const warnings = [];
    // Optional progress report: report(done, total, file) is called with the
    // number of layer files already parsed, so a worker can show a progress bar.
    const report = typeof opts.onProgress === 'function' ? opts.onProgress : null;
    const warn = m => { if (warnings.length < 60 && !warnings.includes(m)) warnings.push(m); };
    const files = [];
    // Position of each file in `entries`: two loose files can share a name
    // (a folder drop of a/top.gbr and b/top.gbr), so a layer's sources are
    // also kept by position, which is what a layer delete removes.
    const srcIdx = new Map();
    let job = { map: {}, warnings: [] };

    for (let ei = 0; ei < entries.length; ei++) {
      const e = entries[ei];
      if (!e || typeof e.text !== 'string') continue;
      srcIdx.set(e, ei);
      if (isJob(e.name, e.text)) {
        const j = parseJob(e.text);
        Object.assign(job.map, j.map);
        if (j.project) job.project = j.project;
        job.warnings.forEach(warn);
      } else files.push(e);
    }

    const parsed = [];
    for (let fi = 0; fi < files.length; fi++) {
      const f = files[fi];
      if (report) report(fi, files.length, f.name);
      const kind = fileKind(f.name, f.text);
      if (kind === 'excellon') {
        const info = classifyFile(f.name, null, null);
        const drill = parseExcellon(f.text, f.name, info.plated !== false);
        if (drill.items.length) parsed.push({ name: f.name, src: srcIdx.get(f), kind: 'drill', info: Object.assign({}, info, { kind: 'drill' }), items: drill.items, warnings: drill.warnings });
        else warn(f.name + ': no drill hits found.');
      } else if (kind === 'gerber') {
        const g = parseGerber(f.text, f.name);
        if (!g.items.length) { warn(f.name + ': no drawable objects.'); continue; }
        const base = f.name.replace(/\\/g, '/').split('/').pop().toLowerCase();
        let info = classifyFile(f.name, g.attrs, job.map[base] || job.map[f.name.replace(/\\/g, '/').toLowerCase()]);
        // Some X2 files only carry the layer role on the aperture (TA), not on
        // the file (TF). The Profile aperture function is an outline.
        if (info.kind === 'other' && g.aperFunctions.some(fn => /^profile/i.test(fn))) info = Object.assign({}, info, { kind: 'outline' });
        if (info.kind === 'drill') {
          // Gerber drill files are ordinary flashes/strokes; retag them.
          for (const it of g.items) {
            it.cls = 'drill';
            it.drill = it.t === 'circ' ? it.r * 2 : (it.w || 0);
            it.plated = info.plated !== false;
            if (it.fill === undefined) it.fill = false;
          }
        }
        parsed.push({ name: f.name, src: srcIdx.get(f), kind: info.kind, info, items: g.items, attrs: g.attrs, warnings: g.warnings });
      } else if (kind === 'other') {
        // Non-image files in a fab package (IPC-2581, readme, PDF) are ignored.
        if (/\.(gbr|ger|gtl|gbl|gts|gbs|gto|gbo|gtp|gbp|gko|gm\d|pho|art|gdo|drl|drd|xln|exc|nc|ncd|tap|npt)$/i.test(f.name || '')) warn(f.name + ': not recognised as Gerber or Excellon.');
      }
    }

    if (report) report(files.length, files.length, '');
    if (!parsed.length) throw new Error('No Gerber or Excellon files found in this selection.');
    // A lone, unnamed .gbr is usually the copper image; do not hide it as a
    // documentation layer just because the filename has no layer keywords.
    if (!parsed.some(f => f.kind === 'copper')) {
      const candidate = parsed.find(f => f.kind === 'other' && f.items.length);
      if (candidate) { candidate.kind = 'copper'; candidate.info.side = 'top'; }
    }

    // group and number copper layers (top, inner ascending, bottom)
    const copper = parsed.filter(f => f.kind === 'copper');
    copper.sort((a, b) => (a.info.order || 0) - (b.info.order || 0) || String(a.name).localeCompare(String(b.name)));
    if (copper.length) {
      if (copper.length === 1) { copper[0].info.side = copper[0].info.side || 'top'; }
      else {
        if (copper[0].info.side !== 'top') copper[0].info.side = 'top';
        if (copper[copper.length - 1].info.side !== 'bottom') copper[copper.length - 1].info.side = 'bottom';
      }
      copper.forEach((f, i) => {
        f.layerNum = i + 1;
        f.info.side = i === 0 && copper.length > 1 ? 'top' : i === copper.length - 1 && copper.length > 1 ? 'bottom' : (copper.length === 1 ? 'top' : 'inner');
        f.info.innerIndex = f.info.side === 'inner' ? i : 0;
      });
    }

    const maxLayer = copper.length;
    const layers = {}, items = [], nets = {};
    // Which source file(s) each layer comes from, so the app can remove a
    // layer by rebuilding the set without those files.
    const layerSources = {}, layerSourceIdx = {};
    function sourceOf(L, f) {
      const key = String(L), list = layerSources[key] || (layerSources[key] = []);
      if (f.name && !list.includes(f.name)) list.push(f.name);
      const at = layerSourceIdx[key] || (layerSourceIdx[key] = []);
      if (Number.isInteger(f.src) && !at.includes(f.src)) at.push(f.src);
    }
    const pseudo = { BOARD: { num: 'BOARD', name: 'Board outline', pseudo: true }, DRILL: { num: 'DRILL', name: 'Drill holes', pseudo: true } };
    function addLayer(l) { layers[l.num] = Object.assign({ assoc: {} }, l); return layers[l.num]; }
    function emit(it, L) {
      it.L = L;
      it.bb = bboxOf(it);
      items.push(it);
      if (it.net) (nets[it.net] || (nets[it.net] = { name: it.net, pins: new Set(), bb: null })).bb = unionBB([nets[it.net].bb, it.bb]);
    }

    for (const f of parsed) {
      f.warnings.forEach(w => warn(f.name + ': ' + w));
      if (f.kind === 'copper') {
        const side = f.info.side;
        addLayer({ num: f.layerNum, name: friendlyName({ kind: 'copper', side }, f.info.innerIndex || ''), type: 'ROUTING', copper: true, side });
        sourceOf(f.layerNum, f);
        for (const it of f.items) emit(it, f.layerNum);
      } else if (f.kind === 'outline') {
        sourceOf('BOARD', f);
        for (const it of f.items) { it.cls = 'board'; emit(it, 'BOARD'); }
      } else if (f.kind === 'drill') {
        sourceOf('DRILL', f);
        for (const it of f.items) { it.cls = 'drill'; emit(it, 'DRILL'); }
      } else if (f.kind === 'mask' || f.kind === 'silk' || f.kind === 'paste' || f.kind === 'assembly' || f.kind === 'component' || f.kind === 'other') {
        const type = f.kind === 'mask' ? 'SOLDER_MASK' : f.kind === 'silk' ? 'SILK_SCREEN' : f.kind === 'paste' ? 'PASTE_MASK' : f.kind === 'assembly' ? 'ASSEMBLY' : f.kind === 'component' ? 'COMPONENT' : 'DOCUMENT';
        const side = f.info.side || (/(^|[\/_.-])b(ot|ottom)?[-_.]/.test(f.name.toLowerCase()) ? 'bottom' : 'top');
        const num = 101 + Object.keys(layers).filter(n => +n >= 101).length;
        addLayer({ num, name: friendlyName(Object.assign({}, f.info, { kind: f.kind, side }), ''), type, side, copper: false, synthetic: true });
        sourceOf(num, f);
        for (const it of f.items) { if (it.cls === 'trace' || it.cls === 'pad' || it.cls === 'via' || it.cls === 'copper') it.cls = 'line'; emit(it, num); }
      }
    }

    if (!items.length) throw new Error('No drawable Gerber objects found.');

    // side map + top/bottom association, like the PADS and ODB++ models
    const flipMap = {};
    for (let k = 1; k <= maxLayer; k++) flipMap[k] = maxLayer + 1 - k;
    const pairs = {};
    for (const l of Object.values(layers)) if (!l.copper && l.side) (pairs[l.type] || (pairs[l.type] = {}))[l.side] = l.num;
    for (const p of Object.values(pairs)) if (p.top && p.bottom) { flipMap[p.top] = p.bottom; flipMap[p.bottom] = p.top; }

    Object.assign(layers, pseudo);
    const board = items.filter(it => it.L === 'BOARD');
    // Prefer the profile, then the copper extents: a fab/document drawing can
    // carry a title block far outside the board and must not set the zoom.
    const copperItems = items.filter(it => layers[it.L] && layers[it.L].copper);
    const bb = unionBB((board.length ? board : copperItems.length ? copperItems : items).map(it => it.bb));
    const allBB = unionBB(items.map(it => it.bb));
    if (!bb || !bb.every(Number.isFinite)) throw new Error('Gerber geometry has no finite bounds.');

    const parts = componentParts(items, layers, warn);
    const model = {
      R: { header: 'Gerber', units: 1, maxLayer },
      gerberDesign: true,
      items, layers, parts, nets, pinNet: {},
      maxLayer, units: 1, unit: 'mm',
      flipMap, bb, allBB, layerSources, layerSourceIdx, sourceCount: entries.length,
      warnings,
      files: parsed.map(f => f.name),
      project: job.project || opts.project || '',
    };
    // Without X2 net attributes, work the nets out from the copper itself. A
    // caller that wants a big board on screen first can pass connectivity:false:
    // the model is marked pending and deriveNets() is run later (by the worker).
    if (!items.some(it => it.net && layers[it.L] && layers[it.L].copper)) {
      if (opts.connectivity === false) model.connectivityPending = true;
      else {
        try { deriveNets(model); } catch (e) { warn('Could not work out the copper connectivity: ' + ((e && e.message) || e)); }
      }
    }
    return model;
  }

  // ---------- copper connectivity ----------
  // A Gerber set without X2 net attributes has no netlist, but the copper says
  // what is connected. Each copper layer is scan-converted into horizontal runs
  // (exact in x, one scanline every `px` mm in y), painting dark objects and
  // erasing clear ones in file order, as a photoplotter would. Runs that
  // overlap on neighbouring scanlines touch; plated holes join the layers they
  // pass through. Every copper object and plated hole then gets the net of the
  // copper it lies in, named Net 1, Net 2, … by size.

  // The x interval [spanLo, spanHi] of a round-capped segment of radius r on
  // the line y (empty when spanLo > spanHi). Kept in two variables: this runs
  // millions of times on a large board and must not allocate.
  let spanLo = 0, spanHi = 0;
  function capsuleSpan(ax, ay, bx, by, r, y) {
    let lo = Infinity, hi = -Infinity, d = y - ay;
    if (d * d <= r * r) { const h = Math.sqrt(r * r - d * d); lo = ax - h; hi = ax + h; }
    d = y - by;
    if (d * d <= r * r) { const h = Math.sqrt(r * r - d * d); if (bx - h < lo) lo = bx - h; if (bx + h > hi) hi = bx + h; }
    const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy);
    if (len > 1e-12 && Math.abs(dy) > 1e-12) {
      // The body: points a + t (b - a) + s n with t in [0, 1], |s| <= r. On the
      // line y, the band |s| <= r and the slab 0 <= t <= 1 each give an x range.
      const nx = -dy / len, ny = dx / len; // unit normal
      // s(x) = (x - ax) nx + (y - ay) ny; t(x) = ((x - ax) dx + (y - ay) dy) / len^2
      let x0 = -Infinity, x1 = Infinity;
      if (Math.abs(nx) > 1e-15) {
        const u = ax + (-r - (y - ay) * ny) / nx, v = ax + (r - (y - ay) * ny) / nx;
        x0 = Math.min(u, v); x1 = Math.max(u, v);
      } else if (Math.abs((y - ay) * ny) > r) x1 = -Infinity;
      if (Math.abs(dx) > 1e-15) {
        const u = ax - (y - ay) * dy / dx, v = ax + (len * len - (y - ay) * dy) / dx;
        x0 = Math.max(x0, Math.min(u, v)); x1 = Math.min(x1, Math.max(u, v));
      } else { const t = (y - ay) / dy; if (t < 0 || t > 1) x1 = -Infinity; }
      if (x0 <= x1) { if (x0 < lo) lo = x0; if (x1 > hi) hi = x1; }
    } else if (len > 1e-12 && Math.abs(y - ay) <= r) { // horizontal
      const h = Math.sqrt(r * r - (y - ay) * (y - ay));
      if (Math.min(ax, bx) - h < lo) lo = Math.min(ax, bx) - h; if (Math.max(ax, bx) + h > hi) hi = Math.max(ax, bx) + h;
    }
    spanLo = lo; spanHi = hi;
  }
  // Calls put(row, lo, hi) for every piece of the object on rows r0..r1
  // (row j lies at y0 + (j + 0.5) * px). grow widens the shape by that much.
  function scanItem(it, y0, px, r0, r1, put, grow = 0) {
    const rowOf = y => y0 + (y + 0.5) * px;
    const rows = (lo, hi) => [Math.max(r0, Math.ceil((lo - y0) / px - 0.5)), Math.min(r1, Math.floor((hi - y0) / px - 0.5))];
    if (it.t === 'circ') {
      const ro = it.r + (it.fill ? 0 : (it.w || 0) / 2) + grow, ri = it.fill ? -1 : it.r - (it.w || 0) / 2 - grow;
      const [a, b] = rows(it.cy - ro, it.cy + ro);
      for (let j = a; j <= b; j++) {
        const d = rowOf(j) - it.cy, ho = Math.sqrt(Math.max(0, ro * ro - d * d));
        if (ri > 0 && d * d < ri * ri) { const hi = Math.sqrt(ri * ri - d * d); put(j, it.cx - ho, it.cx - hi); put(j, it.cx + hi, it.cx + ho); }
        else put(j, it.cx - ho, it.cx + ho);
      }
      return;
    }
    const p = it.pts || [], n = p.length;
    if (n < 2) return;
    const r = (it.w || 0) / 2 + grow;
    if (it.fill && it.closed !== false && n >= 6) {
      // even-odd fill, as the renderers draw it, holes included
      const edges = [];
      for (const ring of [p].concat(it.holes || [])) for (let i = 0, m = ring.length; i + 1 < m; i += 2) {
        const j = (i + 2) % m, ya = ring[i + 1], yb = ring[j + 1];
        if (ya !== yb) edges.push(ya < yb ? [ya, yb, ring[i], (ring[j] - ring[i]) / (yb - ya)] : [yb, ya, ring[j], (ring[i] - ring[j]) / (ya - yb)]);
      }
      edges.sort((e, f) => e[0] - f[0]);
      const [a, b] = rows(it.bb[1], it.bb[3]);
      let next = 0, na = 0;
      const active = [], xs = [];
      for (let j = a; j <= b; j++) {
        const y = rowOf(j);
        while (next < edges.length && edges[next][0] <= y) active[na++] = edges[next++];
        let m = 0;
        for (let k = 0; k < na; k++) if (active[k][1] > y) active[m++] = active[k];
        na = m; xs.length = 0;
        for (let k = 0; k < na; k++) { const e = active[k]; xs.push(e[2] + (y - e[0]) * e[3]); }
        if (xs.length > 2) xs.sort((u, v) => u - v); else if (xs.length === 2 && xs[0] > xs[1]) xs.reverse();
        for (let k = 0; k + 1 < xs.length; k += 2) put(j, xs[k] - grow, xs[k + 1] + grow);
      }
      if (r <= 0) return;
    }
    if (r <= 0 && !(it.fill && it.closed !== false)) return; // a zero-width draw is no copper
    const seg = (ax, ay, bx, by) => {
      const [a, b] = rows(Math.min(ay, by) - r, Math.max(ay, by) + r);
      for (let j = a; j <= b; j++) { capsuleSpan(ax, ay, bx, by, r, rowOf(j)); if (spanLo < spanHi) put(j, spanLo, spanHi); }
    };
    if (n === 2) seg(p[0], p[1], p[0], p[1]);
    for (let k = 0; k + 3 < n; k += 2) seg(p[k], p[k + 1], p[k + 2], p[k + 3]);
    if ((it.closed || it.fill) && n >= 6) seg(p[n - 2], p[n - 1], p[0], p[1]);
  }
  // Sorts and merges loose [lo, hi, lo, hi, ...] pieces into disjoint runs.
  function mergeRuns(a) {
    if (a.length <= 2) return a;
    const idx = [];
    for (let k = 0; k < a.length; k += 2) idx.push(k);
    idx.sort((u, v) => a[u] - a[v]);
    const out = [];
    for (const k of idx) {
      const lo = a[k], hi = a[k + 1], m = out.length;
      if (m && lo <= out[m - 1]) { if (hi > out[m - 1]) out[m - 1] = hi; } else out.push(lo, hi);
    }
    return out;
  }
  // First run index (k, even) in sorted runs R whose end is >= x.
  function runAt(R, x) {
    let lo = 0, hi = R.length >> 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (R[2 * m + 1] < x) lo = m + 1; else hi = m; }
    return 2 * lo;
  }
  // Paints (dark) or erases (clear) the disjoint runs S into the row R; returns the new row.
  function paintRow(R, S, clear) {
    for (let s = 0; s < S.length; s += 2) {
      const lo = S[s], hi = S[s + 1];
      const i = runAt(R, lo);
      let j = i;
      while (j < R.length && R[j] <= hi) j += 2;
      if (clear) {
        if (i === j) continue;
        const left = R[i] < lo, right = R[j - 1] > hi;
        if (left && right) R.splice(i + 1, j - i - 2, lo, hi);
        else if (left) R.splice(i + 1, j - i - 1, lo);
        else if (right) R.splice(i, j - i - 1, hi);
        else R.splice(i, j - i);
      } else if (i === j) R.splice(i, 0, lo, hi);
      else R.splice(i, j - i, Math.min(lo, R[i]), Math.max(hi, R[j - 1]));
    }
    return R;
  }

  function deriveNets(model, opts = {}) {
    const copper = Object.values(model.layers).filter(l => l.copper).map(l => l.num);
    if (!copper.length) return null;
    const isCu = new Set(copper.map(String));
    const byL = {};
    for (const it of model.items) if (isCu.has(String(it.L)) && it.t !== 'text' && it.bb) (byL[it.L] || (byL[it.L] = [])).push(it);
    const holes = model.items.filter(it => it.L === 'DRILL' && it.plated !== false && it.bb);
    const cuBB = unionBB(Object.values(byL).flat().filter(it => !it.neg).map(it => it.bb));
    if (!cuBB) return null;
    // one scanline per 20 µm (well under any fab clearance), coarser only on very tall images
    const px = opts.px || Math.max(0.02, (cuBB[3] - cuBB[1]) / 20000);
    const y0 = cuBB[1] - px, nRows = Math.ceil((cuBB[3] - cuBB[1]) / px) + 2;

    // 1. scan-convert each layer, in paint order
    const layerRows = {}, pourOwn = new Map();
    for (const L of copper) {
      const rows = new Array(nRows);
      for (let j = 0; j < nRows; j++) rows[j] = [];
      const piece = new Array(nRows), touched = [];
      const put = (j, lo, hi) => { if (hi <= lo) return; const a = piece[j]; if (a) a.push(lo, hi); else { piece[j] = [lo, hi]; touched.push(j); } };
      // Large pours also keep their own copper (less the clears after them), to
      // tell which islands are theirs: not copper drawn back into a clearance.
      const pours = [], clears = (byL[L] || []).some(it => it.neg);
      for (const it of byL[L] || []) {
        scanItem(it, y0, px, 0, nRows - 1, put);
        const own = clears && !it.neg && it.fill && it.closed !== false && (it.bb[2] - it.bb[0]) * (it.bb[3] - it.bb[1]) > 4 ? { it, rows: new Map() } : null;
        const hit = it.neg ? pours.filter(q => q.it.bb[0] < it.bb[2] && q.it.bb[2] > it.bb[0] && q.it.bb[1] < it.bb[3] && q.it.bb[3] > it.bb[1]) : [];
        for (const j of touched) {
          const S = mergeRuns(piece[j]);
          paintRow(rows[j], S, !!it.neg);
          if (own) own.rows.set(j, S.slice());
          for (const q of hit) { const R = q.rows.get(j); if (R) paintRow(R, S, true); }
          piece[j] = undefined;
        }
        touched.length = 0;
        if (own) { pours.push(own); pourOwn.set(it, own.rows); }
      }
      // Slivers under half a scanline (where clears meet at a point) are no
      // copper: dropped, so they do not become nets of their own.
      for (let j = 0; j < nRows; j++) {
        const R = rows[j];
        let m = 0;
        for (let k = 0; k < R.length; k += 2) if (R[k + 1] - R[k] >= px / 2) { R[m++] = R[k]; R[m++] = R[k + 1]; }
        R.length = m;
      }
      layerRows[L] = rows;
    }
    // 2. number the runs; runs that overlap on neighbouring rows are one copper island
    const base = {};
    let total = 0;
    for (const L of copper) {
      const b = base[L] = new Int32Array(nRows + 1);
      for (let j = 0; j < nRows; j++) { b[j] = total; total += layerRows[L][j].length >> 1; }
      b[nRows] = total;
    }
    const parent = new Int32Array(total + holes.length);
    for (let i = 0; i < parent.length; i++) parent[i] = i;
    const find = i => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
    const union = (a, b) => { a = find(a); b = find(b); if (a !== b) { if (a < b) parent[b] = a; else parent[a] = b; } };
    // Runs on neighbouring rows touch when they overlap, or nearly do: a thin
    // diagonal strand steps sideways by more than its run length. Within px / 2
    // the copper is under 0.56 px apart, far below any clearance.
    const t = px / 2;
    for (const L of copper) {
      const rows = layerRows[L], b = base[L];
      for (let j = 0; j + 1 < nRows; j++) {
        const A = rows[j], B = rows[j + 1];
        let qs = 0;
        for (let p = 0; p < A.length; p += 2) {
          while (qs < B.length && B[qs + 1] + t <= A[p]) qs += 2;
          for (let q = qs; q < B.length && B[q] < A[p + 1] + t; q += 2) union(b[j] + (p >> 1), b[j + 1] + (q >> 1));
        }
      }
    }
    // The runs (global ids) a shape, widened by grow, overlaps on layer L.
    const runsUnder = (it, L, grow, first) => {
      const rows = layerRows[L], b = base[L], out = [];
      const bb = it.bb, a = Math.max(0, Math.ceil((bb[1] - grow - y0) / px - 0.5)), z = Math.min(nRows - 1, Math.floor((bb[3] + grow - y0) / px - 0.5));
      if (a > z) return out;
      // middle row first: an object is nearly always found there
      const order = [(a + z) >> 1];
      for (let j = a; j <= z; j++) if (j !== order[0]) order.push(j);
      const piece = [];
      for (const j of order) {
        piece.length = 0;
        scanItem(it, y0, px, j, j, (_, lo, hi) => piece.push(lo, hi), grow);
        const R = rows[j];
        for (let s = 0; s < piece.length; s += 2) {
          for (let k = runAt(R, piece[s]); k < R.length && R[k] < piece[s + 1]; k += 2) {
            if (R[k + 1] > piece[s]) { out.push(b[j] + (k >> 1)); if (first) return out; }
          }
        }
      }
      return out;
    };
    // The islands of one pour as rectangles [x0, y0, x1, y1, ...] per root, from
    // the runs: each covers its runs within px / 4 in x and reaches px past its
    // end rows, so it covers the island without reaching across a clearance.
    const islandMasks = (it, L, roots) => {
      const rows = layerRows[L], b = base[L], bb = it.bb, d = px / 4, out = new Map(), prev = new Map();
      for (const r of roots) { out.set(r, []); prev.set(r, []); }
      const close = (r, q) => out.get(r).push(Math.max(q.lx0, bb[0]) - px / 2, y0 + (q.j0 + 0.5) * px - px, Math.min(q.hx1, bb[2]) + px / 2, y0 + (q.j1 + 0.5) * px + px);
      const a = Math.max(0, Math.ceil((bb[1] - y0) / px - 0.5)), z = Math.min(nRows - 1, Math.floor((bb[3] - y0) / px - 0.5));
      for (let j = a; j <= z + 1; j++) {
        const cur = new Map(), R = j <= z ? rows[j] : [];
        for (let k = 0; k < R.length; k += 2) {
          const x0 = R[k], x1 = R[k + 1];
          if (x1 < bb[0] || x0 > bb[2]) continue;
          const r = find(b[j] + (k >> 1));
          if (!roots.has(r)) continue;
          const P = prev.get(r);
          let q = null;
          for (const o of P) if (!o.used && Math.max(o.hx0, x0) - Math.min(o.lx0, x0) <= d && Math.max(o.hx1, x1) - Math.min(o.lx1, x1) <= d) { q = o; break; }
          if (q) { q.used = true; q.lx0 = Math.min(q.lx0, x0); q.hx0 = Math.max(q.hx0, x0); q.lx1 = Math.min(q.lx1, x1); q.hx1 = Math.max(q.hx1, x1); q.j1 = j; }
          else q = { lx0: x0, hx0: x0, lx1: x1, hx1: x1, j0: j, j1: j };
          (cur.get(r) || cur.set(r, []).get(r)).push(q);
        }
        for (const [r, P] of prev) { for (const o of P) if (!o.used) close(r, o); const C = cur.get(r) || []; for (const o of C) o.used = false; prev.set(r, C); }
      }
      return out;
    };
    // 3. plated holes join every layer whose copper touches the barrel
    holes.forEach((h, i) => { for (const L of copper) for (const r of runsUnder(h, L, px, false)) union(total + i, r); });
    // 4. each object takes the island it lies in. A pour that clear objects cut
    // into several islands (a split plane) gets them all, each with a mask.
    const owner = new Map(), split = [];
    for (const L of copper) for (const it of byL[L] || []) {
      if (it.neg) continue;
      const own = pourOwn.get(it);
      if (own) {
        // the islands this pour's own copper lies in
        const rows = layerRows[L], b = base[L], roots = new Set();
        for (const [j, S] of own) {
          const R = rows[j];
          for (let s = 0; s < S.length; s += 2) for (let k = runAt(R, S[s]); k < R.length && R[k] < S[s + 1]; k += 2) if (R[k + 1] > S[s]) roots.add(find(b[j] + (k >> 1)));
        }
        if (roots.size > 1) split.push([it, L, roots]);
        else if (roots.size) owner.set(it, [...roots][0]);
        continue;
      }
      // a zero-width draw covers no copper of its own: take what it lies on
      let r = runsUnder(it, L, 0, true);
      if (!r.length && !(it.w > 0) && !it.fill) r = runsUnder(it, L, px, true);
      if (r.length) owner.set(it, find(r[0]));
    }
    holes.forEach((h, i) => { const root = find(total + i); if (root < total) owner.set(h, root); });
    const islands = split.map(([it, L, roots]) => [it, islandMasks(it, L, roots)]);
    // 5. name them, the largest first
    const count = new Map();
    for (const root of owner.values()) count.set(root, (count.get(root) || 0) + 1);
    for (const [, masks] of islands) for (const root of masks.keys()) count.set(root, (count.get(root) || 0) + 1);
    const names = new Map();
    [...count.keys()].sort((a, b) => count.get(b) - count.get(a) || a - b).forEach((root, k) => names.set(root, 'Net ' + (k + 1)));
    const nets = model.nets;
    const addNet = (name, bb) => { const n = nets[name] || (nets[name] = { name, pins: new Set(), bb: null, derived: true }); n.bb = unionBB([n.bb, bb]); };
    for (const [it, root] of owner) { it.net = names.get(root); addNet(it.net, it.bb); }
    for (const [it, masks] of islands) {
      it.islands = [...masks].map(([root, rects]) => {
        const bb = [Infinity, Infinity, -Infinity, -Infinity];
        for (let k = 0; k < rects.length; k += 4) { bb[0] = Math.min(bb[0], rects[k]); bb[1] = Math.min(bb[1], rects[k + 1]); bb[2] = Math.max(bb[2], rects[k + 2]); bb[3] = Math.max(bb[3], rects[k + 3]); }
        addNet(names.get(root), bb);
        return { net: names.get(root), bb, rects: Float64Array.from(rects) };
      });
    }
    model.derivedNets = names.size;
    return { nets: names.size, px, runs: total, rows: opts.keepRows ? layerRows : undefined, y0 };
  }

  // The source files behind one or more layers of a built design. A Gerber
  // layer comes from file content, so removing it is removing its files from
  // the set and building again. Designs from other formats have no map.
  function sourcesForLayers(model, layerNums) {
    const out = [];
    if (!model || !model.layerSources) return out;
    for (const num of layerNums) for (const name of model.layerSources[String(num)] || []) if (!out.includes(name)) out.push(name);
    return out;
  }
  // The entries left after removing the files behind these layers.
  function withoutLayers(entries, model, layerNums) {
    // By position when the entries are the ones the model was built from, so a
    // file that shares its name with one in another folder stays.
    if (model && model.layerSourceIdx && model.sourceCount === entries.length) {
      const at = new Set();
      for (const num of layerNums) for (const i of model.layerSourceIdx[String(num)] || []) at.add(i);
      return entries.filter((e, i) => !at.has(i));
    }
    const drop = new Set(sourcesForLayers(model, layerNums));
    return entries.filter(e => !drop.has(e.name));
  }

  return {
    parseGerber, parseExcellon, parseJob, buildDesign, deriveNets, tokens,
    fileKind, isGerber, isExcellon, isJob,
    classifyFile, layerFromFilename, layerFromFunction,
    evalExpr, bboxOf, unionBB,
    sourcesForLayers, withoutLayers,
  };
});
