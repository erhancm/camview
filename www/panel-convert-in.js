/* CAMView — route C readers: Gerber, ODB++ and PADS designs into the board model.
 *
 * Part of panel-convert.js, split out by topic: panel-convert.js re-exports the public API.
 * Loaded as a classic script (window.PanelConvertIn) and via require() in Node. */
(function (root, factory) {
  const req = n => (typeof require === 'function' ? require(n) : null);
  const api = factory(
    root.Gerber || req('./gerber.js'),
    root.PanelExport || req('./panel-export.js'),
    root.PanelMill || req('./panel-mill.js'),
    root.Panel || req('./panel.js'),
    root.PanelConvertModel || req('./panel-convert-model.js')
  );
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PanelConvertIn = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (G, PE, PM, Panel, PanelConvertModel) {
  'use strict';
  const {
    EPS, MM, TAU, circleLoop, closeLoop, lnP, moveObj, newBoard, norm360, noteOnce, num, polyLoop
  } = PanelConvertModel;

  // ---------- Gerber in ----------
  // Evaluate a macro aperture by flashing it once at the origin through the
  // viewer's own parser: circles stay circles, outlines stay polygons; the
  // moiré and thermal primitives come back sampled.
  function macroGroup(R, ap, name) {
    const lines = R.macros[ap.type] || [];
    const t = '%FSLAX46Y46*%%MOMM*%%AMM*' + PE.macroBody(lines, 0, ap.k).join('*') + '*%%ADD10M' + (ap.params.length ? ',' + ap.params.join('X') : '') + '*%D10*X0Y0D03*M02*';
    const objs = [];
    let approx = lines.some(l => /^\s*[67]\s*,/.test(l));
    let g;
    try { g = G.parseGerber(t, 'macro'); } catch (e) { return { objs, approx: true }; }
    for (const it of g.items) {
      const neg = !!it.neg;
      if (it.t === 'circ') objs.push({ t: 'pad', x: it.cx, y: it.cy, ap: { s: 'c', d: it.r * 2 }, rot: 0, neg });
      else if (it.fill) objs.push({ t: 'surf', islands: [{ outer: polyLoop(it.pts), holes: (it.holes || []).map(polyLoop) }], neg });
      else for (let i = 2; i < it.pts.length; i += 2) objs.push({ t: 'ln', x0: it.pts[i - 2], y0: it.pts[i - 1], x: it.pts[i], y: it.pts[i + 1], w: it.w, neg });
    }
    return { objs, approx, name };
  }
  // A Gerber aperture as a pad shape (null: nothing to flash).
  function gerberAp(R, id, cache, B, file) {
    if (cache.has(id)) return cache.get(id);
    const ap = R.aps[id];
    let out = null;
    if (ap) {
      const p = ap.params, hole = p.length > (ap.type === 'P' ? 3 : ap.type === 'C' ? 1 : 2) ? p[ap.type === 'P' ? 3 : ap.type === 'C' ? 1 : 2] : 0;
      if (ap.type === 'C') out = p[0] > 0 ? { s: 'c', d: p[0], hole: hole > 0 ? hole : undefined } : null;
      else if (ap.type === 'R') out = p[0] > 0 && (p[1] ?? p[0]) > 0 ? { s: 'r', w: p[0], h: p[1] ?? p[0], hole: hole > 0 ? hole : undefined } : null;
      else if (ap.type === 'O') out = p[0] > 0 && (p[1] ?? p[0]) > 0 ? { s: 'o', w: p[0], h: p[1] ?? p[0], hole: hole > 0 ? hole : undefined } : null;
      else if (ap.type === 'P') out = p[0] > 0 ? { s: 'p', d: p[0], n: Math.max(3, Math.round(p[1] || 3)), a: +p[2] || 0, hole: hole > 0 ? hole : undefined } : null;
      else if (R.macros[ap.type]) {
        const g = macroGroup(R, ap, file + ':' + ap.type);
        if (g.approx) noteOnce(B, file + ': aperture macro ' + ap.type + ' has moiré or thermal primitives; they are written as polygons.');
        out = g.objs.length ? { s: 'g', objs: g.objs, name: 'm' + id + '_' + String(ap.type).replace(/[^\w]/g, '') } : null;
      }
      if (out) out.fn = ap.ta && ap.ta.AperFunction;
    }
    cache.set(id, out);
    return out;
  }
  // Stroke width of an aperture used for drawing (round: its diameter).
  function strokeOf(R, id, B, file) {
    const ap = R.aps[id];
    if (!ap) return { w: 0 };
    if (ap.type === 'C') return { w: ap.params[0] || 0 };
    if (ap.type === 'R' && Math.abs((ap.params[1] ?? ap.params[0]) - ap.params[0]) < EPS) return { w: ap.params[0], sq: true };
    noteOnce(B, file + ': lines drawn with a non-round aperture are written as round lines of the aperture\'s smallest width.');
    const p = ap.params;
    return { w: ap.type === 'P' ? p[0] : Math.min(p[0] || 0, p[1] ?? p[0] ?? 0) };
  }
  // One Gerber file's normalised commands (PanelExport.readGerber) as objects.
  function gerberObjs(R, B, file) {
    const objs = [], cache = new Map();
    let neg = false, net, region = null, contour = null;
    const finishContour = () => { if (contour && contour.length) region.push(closeLoop(contour)); contour = null; };
    for (const o of R.ops) {
      if (o.k === 'lp') neg = o.v === 'C';
      else if (o.k === 'attr') {
        const m = /^TO\.N,([^,]*)/.exec(o.s);
        if (m) net = m[1] && m[1] !== 'N/C' ? m[1] : undefined;
        else if (o.s === 'TD' || o.s === 'TD.N') net = undefined;
      } else if (o.k === 'rs') { region = []; contour = null; }
      else if (o.k === 're') {
        finishContour();
        if (region.length) objs.push({ t: 'surf', islands: region.map(l => ({ outer: l, holes: [] })), neg, net });
        region = null;
      } else if (region) {
        if (o.k === 'mv') finishContour();
        else if (o.k === 'ln' || o.k === 'arc') {
          if (Math.hypot(o.x - o.x0, o.y - o.y0) < EPS && o.k === 'ln') continue;
          (contour || (contour = [])).push(o.k === 'arc' ? { k: 'arc', x0: o.x0, y0: o.y0, x: o.x, y: o.y, cx: o.cx, cy: o.cy, cw: o.cw } : lnP(o.x0, o.y0, o.x, o.y));
        }
      } else if (o.k === 'fl') {
        const ap = gerberAp(R, o.a, cache, B, file);
        if (ap) objs.push({ t: 'pad', x: o.x, y: o.y, ap, rot: 0, neg, net, fn: ap.fn });
      } else if (o.k === 'ln' || o.k === 'arc') {
        const st = strokeOf(R, o.a, B, file);
        if (o.k === 'arc') objs.push({ t: 'arc', x0: o.x0, y0: o.y0, x: o.x, y: o.y, cx: o.cx, cy: o.cy, cw: o.cw, w: st.w, neg, net });
        else objs.push({ t: 'ln', x0: o.x0, y0: o.y0, x: o.x, y: o.y, w: st.w, sq: st.sq || undefined, neg, net });
      }
    }
    if (region) finishContour();
    return objs;
  }
  // The board's closed edge from outline primitives: the biggest loop is the
  // outer edge, loops inside it are cut-outs, loops outside it more islands.
  function profileOf(prims, bb) {
    const E = PM.edgeLoops(prims, bb);
    if (!E.loops.length) return { islands: null, E };
    const loops = E.loops.map(l => l.map(p => (p.k === 'arc' ? { k: 'arc', x0: p.x0, y0: p.y0, x: p.x, y: p.y, cx: p.cx, cy: p.cy, cw: p.cw } : lnP(p.x0, p.y0, p.x, p.y))));
    loops.sort((a, b) => Math.abs(PM.area(b)) - Math.abs(PM.area(a)));
    const islands = [{ outer: loops[0], holes: [] }];
    const ix = PM.index(loops[0]);
    for (const l of loops.slice(1)) {
      const [mx, my] = PM.midOf(l[0]);
      if (PM.inside(ix, mx, my)) islands[0].holes.push(l); else islands.push({ outer: l, holes: [] });
    }
    return { islands, E };
  }
  const FN_SIDE = { Top: 'top', Bot: 'bottom', Inr: 'inner' };
  // entries: [{ name, text }] of a Gerber/Excellon set, as the viewer read it.
  function fromGerber(entries, opts = {}) {
    const B = newBoard(opts.name);
    const jobMap = {};
    for (const e of entries) if (G.fileKind(e.name, e.text) === 'job') Object.assign(jobMap, G.parseJob(e.text).map);
    const src = [];
    for (const e of entries) {
      const kind = G.fileKind(e.name, e.text);
      if (kind === 'job') continue;
      if (kind === 'excellon') {
        const info = G.classifyFile(e.name, null, null), plated = info.plated !== false;
        const ex = G.parseExcellon(e.text, e.name, plated);
        const D = { plated, holes: [], slots: [], routs: [] };
        for (const it of ex.items) {
          if (it.t === 'circ') D.holes.push({ x: it.cx, y: it.cy, d: it.drill || it.r * 2 });
          else if (it.pts.length === 4) D.slots.push({ x0: it.pts[0], y0: it.pts[1], x: it.pts[2], y: it.pts[3], d: it.drill || it.w });
          else D.routs.push({ d: it.drill || it.w, pts: it.pts.slice() });
        }
        B.drills.push(D);
      } else if (kind === 'gerber') {
        const R = PE.readGerber(e.text), attrs = Object.assign({}, R.inner);
        for (const [k, v] of R.tf) attrs[k] = v;
        const b = String(e.name).replace(/\\/g, '/').split('/').pop();
        let info = G.classifyFile(e.name, attrs, jobMap[b.toLowerCase()] || jobMap[String(e.name).replace(/\\/g, '/').toLowerCase()], e.text);
        if (info.kind === 'other' && Object.values(R.aps).some(a => /^profile/i.test(a.ta.AperFunction || ''))) info = Object.assign({}, info, { kind: 'outline' });
        for (const n of R.notes) noteOnce(B, b + ': ' + n);
        src.push({ e, b, R, info, attrs });
      } else B.skipped.push([e.name, 'not Gerber or Excellon']);
    }
    if (!src.some(s => s.info.kind === 'copper')) { const c = src.find(s => s.info.kind === 'other'); if (c) c.info = Object.assign({}, c.info, { kind: 'copper', side: 'top' }); }
    const copper = src.filter(s => s.info.kind === 'copper').sort((a, b) => (a.info.order || 0) - (b.info.order || 0) || String(a.e.name).localeCompare(String(b.e.name)));
    copper.forEach((s, i) => { s.side = copper.length === 1 ? 'top' : i === 0 ? 'top' : i === copper.length - 1 ? 'bottom' : 'inner'; s.order = i + 1; });
    const sideOf = s => s.info.side || (/(^|[\/_.-])b(ot|ottom)?[-_.]/.test(String(s.e.name).toLowerCase()) ? 'bottom' : 'top');
    const outlines = [];
    for (const s of src) {
      const kind = s.info.kind;
      if (kind === 'drill') {
        // a Gerber drill drawing: flashes are holes, strokes slots
        const D = { plated: s.info.plated !== false, holes: [], slots: [], routs: [] };
        for (const o of gerberObjs(s.R, B, s.b)) {
          if (o.t === 'pad' && !o.neg) D.holes.push({ x: o.x, y: o.y, d: o.ap.d || o.ap.w || 0 });
          else if (o.t === 'ln' && !o.neg) D.slots.push({ x0: o.x0, y0: o.y0, x: o.x, y: o.y, d: o.w });
        }
        B.drills.push(D);
        continue;
      }
      if (kind === 'outline') { outlines.push(s); continue; }
      if (kind === 'other' && PE.isMfrInfo(s.e.name)) { B.docs.push({ name: s.b.replace(/\.[^.]*$/, ''), objs: gerberObjs(s.R, B, s.b) }); continue; }
      if (!['copper', 'mask', 'silk', 'paste'].includes(kind) && opts.keepAll) { (B.extra = B.extra || []).push({ name: s.b.replace(/\.[^.]*$/, ''), kind: 'other', file: s.e.name, objs: gerberObjs(s.R, B, s.b) }); continue; }
      if (!['copper', 'mask', 'silk', 'paste'].includes(kind)) { B.skipped.push([s.e.name, (kind === 'other' ? 'documentation' : kind) + ' layer: not part of a fabrication panel']); continue; }
      const L = { name: s.b.replace(/\.[^.]*$/, ''), file: s.e.name, kind, side: kind === 'copper' ? s.side : sideOf(s), objs: gerberObjs(s.R, B, s.b) };
      if (kind === 'copper') L.order = s.order;
      B.layers.push(L);
    }
    // the profile: closed loops of the outline files' strokes
    const prims = [];
    for (const s of outlines) {
      let inReg = false;
      for (const o of s.R.ops) { if (o.k === 'rs') inReg = true; else if (o.k === 're') inReg = false; else if (!inReg && (o.k === 'ln' || o.k === 'arc')) prims.push(Object.assign({}, o, { src: o })); }
    }
    if (prims.length) {
      const bb = PM.bboxOf ? prims.reduce((b, p) => { const q = PM.bboxOf(p); return [Math.min(b[0], q[0]), Math.min(b[1], q[1]), Math.max(b[2], q[2]), Math.max(b[3], q[3])]; }, [Infinity, Infinity, -Infinity, -Infinity]) : null;
      const P = profileOf(prims, bb);
      B.profile = P.islands;
      if (P.E.bridges.length) B.notes.push('The board outline has ' + P.E.bridges.length + ' gap(s): the profile closes them with straight lines.');
      const stray = prims.filter(p => !P.E.used.has(p.src) && (p.k === 'arc' || Math.hypot(p.x - p.x0, p.y - p.y0) > 1e-9)).length;
      if (stray > 0 && B.profile) B.notes.push(stray + ' outline object(s) are not part of the board edge (open lines) and are left out of the profile.');
    }
    copperCount(B);
    return B;
  }
  function copperCount(B) {
    const cu = B.layers.filter(l => l.kind === 'copper');
    B.copper = cu.length;
    return B;
  }

  // ---------- ODB++ in ----------
  const STEP_RE = /^(.*?)matrix\/matrix$/;
  function odbRoot(files) { for (const p of files.keys()) { const m = STEP_RE.exec(p); if (m) return m[1]; } throw new Error('No matrix/matrix found: not an ODB++ job.'); }
  const fileUnits = (text, def = MM) => { const m = /^\s*(?:U\s+|UNITS\s*=\s*)(MM|INCH)\b/im.exec(text || ''); return m ? (m[1].toUpperCase() === 'MM' ? 1 : MM) : def; };
  // A standard symbol name as a pad shape; k = mm per symbol unit. null: not one we know (the viewer skips it too).
  function odbSymbol(name, k) {
    const n = s => +s * k;
    let m;
    if ((m = /^r([\d.]+)$/.exec(name))) return { s: 'c', d: n(m[1]) };
    if ((m = /^s([\d.]+)$/.exec(name))) return { s: 'r', w: n(m[1]), h: n(m[1]) };
    if ((m = /^rect([\d.]+)x([\d.]+)(?:x([rc])([\d.]+))?/.exec(name))) {
      const w = n(m[1]), h = n(m[2]);
      if (!m[3] || !(+m[4] > 0)) return { s: 'r', w, h };
      return m[3] === 'r' ? { s: 'rr', w, h, r: n(m[4]) } : { s: 'ch', w, h, c: n(m[4]) };
    }
    if ((m = /^oval([\d.]+)x([\d.]+)$/.exec(name))) return { s: 'o', w: n(m[1]), h: n(m[2]) };
    if ((m = /^di([\d.]+)x([\d.]+)$/.exec(name))) return { s: 'di', w: n(m[1]), h: n(m[2]) };
    if ((m = /^oct([\d.]+)x([\d.]+)x([\d.]+)$/.exec(name))) return { s: 'ch', w: n(m[1]), h: n(m[2]), c: n(m[3]) };
    if ((m = /^donut_r([\d.]+)x([\d.]+)$/.exec(name))) return { s: 'c', d: n(m[1]), hole: n(m[2]) };
    if ((m = /^el([\d.]+)x([\d.]+)$/.exec(name))) {
      const a = n(m[1]) / 2, b = n(m[2]) / 2, p = [];
      for (let i = 0; i < 48; i++) { const t = i / 48 * TAU; p.push(a * Math.cos(t), b * Math.sin(t)); }
      return { s: 'g', name: 'el_' + m[1] + 'x' + m[2], approx: true, objs: [{ t: 'surf', islands: [{ outer: polyLoop(p), holes: [] }], neg: false }] };
    }
    return null;
  }
  // A features file as objects (mm). sym(name, k) resolves symbols (user symbols recurse).
  function odbObjs(text, sym, B, where) {
    const k0 = fileUnits(text), P = s => +s * k0;
    const syms = [], attrNames = [], objs = [];
    let surf = null, island = null, loop = null, cur = null, fi = -1, skipped = { T: 0, B: 0, sym: new Set() };
    const symUnit = k0 === 1 ? 0.001 : 0.0254;
    const attrsOf = s => { const o = {}; if (s) for (const kv of s.split(',')) { const [i, v] = kv.trim().split('='); if (attrNames[+i]) o[attrNames[+i]] = v === undefined ? true : v; } return o; };
    for (const raw of String(text).split(/\r?\n/)) {
      const semi = raw.indexOf(';');
      const line = (semi < 0 ? raw : raw.slice(0, semi)).trim();
      if (!line || line[0] === '#') continue;
      const f = line.split(/\s+/);
      const attrs = () => attrsOf(semi < 0 ? '' : raw.slice(semi + 1));
      switch (f[0]) {
        case 'L': {
          fi++;
          const s = syms[+f[5]], ap = s && sym(s.name, s.k);
          if (!ap) { if (s) skipped.sym.add(s.name); break; }
          const w = ap.s === 'c' ? ap.d : ap.s === 'r' ? Math.min(ap.w, ap.h) : ap.s === 'o' ? Math.min(ap.w, ap.h) : 0;
          if (ap.s !== 'c' && !(ap.s === 'r' && Math.abs(ap.w - ap.h) < EPS)) noteOnce(B, where + ': lines drawn with symbol ' + s.name + ' are written as round lines.');
          objs.push({ t: 'ln', x0: P(f[1]), y0: P(f[2]), x: P(f[3]), y: P(f[4]), w, sq: ap.s === 'r' || undefined, neg: f[6] === 'N', fi, attrs: attrs() });
          break;
        }
        case 'A': {
          fi++;
          const s = syms[+f[7]], ap = s && sym(s.name, s.k);
          if (!ap) { if (s) skipped.sym.add(s.name); break; }
          const w = ap.s === 'c' ? ap.d : Math.min(ap.w || 0, ap.h || 0);
          objs.push({ t: 'arc', x0: P(f[1]), y0: P(f[2]), x: P(f[3]), y: P(f[4]), cx: P(f[5]), cy: P(f[6]), cw: f[10] === 'Y', w, neg: f[8] === 'N', fi, attrs: attrs() });
          break;
        }
        case 'P': {
          fi++;
          let si = +f[3], i = 4, resize = 1;
          if (si === -1) { si = +f[4]; resize = +f[5] || 1; i = 6; }
          const s = syms[si];
          let ap = s && sym(s.name, s.k);
          if (!ap) { if (s) skipped.sym.add(s.name); break; }
          if (ap.approx) noteOnce(B, where + ': symbol ' + s.name + ' is written as a polygon.');
          if (resize !== 1 && resize > 0) ap = scaleAp(ap, resize);
          const orient = +f[i + 2] || 0;
          const mir = (orient >= 4 && orient <= 7) || orient === 9;
          const cwAng = orient >= 8 ? +f[i + 3] || 0 : (orient % 4) * 90;
          if (mir && ap.s === 'g') ap = { s: 'g', name: ap.name + '_m', objs: ap.objs.map(q => moveObj(q, [-1, 0, 0, 1, 0, 0])) };
          objs.push({ t: 'pad', x: P(f[1]), y: P(f[2]), ap, rot: norm360(-cwAng), neg: f[i] === 'N', fi, attrs: attrs() });
          break;
        }
        case 'T': fi++; skipped.T++; break;
        case 'B': fi++; skipped.B++; break;
        case 'S': fi++; surf = { t: 'surf', islands: [], neg: f[1] === 'N', fi, attrs: attrs() }; island = null; break;
        case 'OB': if (surf) { cur = [P(f[1]), P(f[2])]; loop = []; if (f[3] === 'H' && island) island.holes.push(loop); else { island = { outer: loop, holes: [] }; surf.islands.push(island); } } break;
        case 'OS': if (loop) { const q = [P(f[1]), P(f[2])]; if (q[0] !== cur[0] || q[1] !== cur[1]) loop.push(lnP(cur[0], cur[1], q[0], q[1])); cur = q; } break;
        case 'OC': if (loop) { const q = [P(f[1]), P(f[2])]; loop.push({ k: 'arc', x0: cur[0], y0: cur[1], x: q[0], y: q[1], cx: P(f[3]), cy: P(f[4]), cw: f[5] === 'Y' }); cur = q; } break;
        case 'OE': if (loop) closeLoop(loop); loop = null; break;
        case 'SE': if (surf && surf.islands.length) objs.push(surf); surf = null; island = null; loop = null; break;
        default:
          if (f[0][0] === '$') syms[+f[0].slice(1)] = { name: (f[1] || '').toLowerCase(), k: f[2] === 'M' ? 0.001 : f[2] === 'I' ? 0.0254 : symUnit };
          else if (f[0][0] === '@') attrNames[+f[0].slice(1)] = f[1];
      }
    }
    if (skipped.T) noteOnce(B, where + ': ' + skipped.T + ' text record(s) left out (the viewer does not draw ODB++ text records either).');
    if (skipped.B) noteOnce(B, where + ': ' + skipped.B + ' barcode record(s) left out.');
    if (skipped.sym.size) noteOnce(B, where + ': unknown symbol(s) left out: ' + [...skipped.sym].slice(0, 6).join(', ') + '.');
    return objs;
  }
  function scaleAp(ap, f) {
    if (ap.s === 'g') return { s: 'g', name: ap.name + '_x' + num(f), objs: ap.objs.map(q => moveObj(q, [f, 0, 0, f, 0, 0])).map(q => scaleWidths(q, f)) };
    const o = Object.assign({}, ap);
    for (const k of ['d', 'w', 'h', 'r', 'c', 'hole']) if (o[k] !== undefined) o[k] *= f;
    return o;
  }
  const scaleWidths = (q, f) => (q.w !== undefined ? Object.assign({}, q, { w: q.w * f }) : q.t === 'pad' ? Object.assign({}, q, { ap: scaleAp(q.ap, f) }) : q);
  // eda/data: per layer name, feature index -> net name
  function odbNets(text) {
    const out = new Map();
    if (!text) return out;
    let layers = [], nets = [], net = null;
    for (const raw of String(text).split(/\r?\n/)) {
      const line = raw.split(';')[0].trim();
      if (!line || line[0] === '#') continue;
      const f = line.split(/\s+/);
      if (f[0] === 'LYR') layers = f.slice(1).map(s => s.toLowerCase());
      else if (f[0] === 'NET') { net = f[1]; nets.push(net); }
      else if (f[0] === 'PKG') net = null;
      else if (f[0] === 'FID' && net && net !== '$NONE$') {
        const L = layers[+f[2]];
        if (!L) continue;
        if (!out.has(L)) out.set(L, new Map());
        out.get(L).set(+f[3], net);
      }
    }
    return out;
  }
  // files: Map(lower-case path -> text) of a job; opts.step: the step to read (default: the first with a profile).
  function fromOdb(files, opts = {}) {
    const B = newBoard(opts.name);
    const root = odbRoot(files), get = p => files.get(root + p);
    const mx = PE.odbMatrix(get('matrix/matrix'));
    const has = s => [...files.keys()].some(p => p.startsWith(root + 'steps/' + s + '/'));
    const step = (opts.step && String(opts.step).toLowerCase()) || (mx.steps.map(s => String(s.NAME).toLowerCase()).find(s => get('steps/' + s + '/profile') !== undefined) || (mx.steps[0] && String(mx.steps[0].NAME).toLowerCase()));
    if (!step || !has(step)) throw new Error('The ODB++ job has no steps.');
    const symCache = new Map();
    const sym = (name, k) => {
      const std = odbSymbol(name, k);
      if (std) return std;
      if (symCache.has(name)) return symCache.get(name);
      symCache.set(name, null);
      const t = get('symbols/' + name + '/features');
      const g = t === undefined ? null : { s: 'g', name: 'u_' + name, objs: odbObjs(t, sym, B, 'symbol ' + name).map(o => { delete o.fi; delete o.attrs; return o; }) };
      symCache.set(name, g && g.objs.length ? g : null);
      return symCache.get(name);
    };
    const nets = odbNets(get('steps/' + step + '/eda/data'));
    const board = mx.layers.filter(l => l.CONTEXT === 'BOARD');
    const copper = board.filter(l => /^(SIGNAL|MIXED|POWER_GROUND)$/.test(l.TYPE));
    const rows = copper.map(l => +l.ROW), first = Math.min(...rows), last = Math.max(...rows);
    const sideOfRow = l => (+l.ROW < first ? 'top' : +l.ROW > last ? 'bottom' : 'inner');
    const profText = get('steps/' + step + '/profile');
    const profObjs = profText ? odbObjs(profText, sym, B, 'profile') : [];
    B.profile = profObjs.filter(o => o.t === 'surf' && !o.neg).flatMap(o => o.islands);
    if (!B.profile.length) B.profile = null;
    const KIND = { SOLDER_MASK: 'mask', SOLDER_PASTE: 'paste', SILK_SCREEN: 'silk' };
    // a silkscreen/mask/paste plot filed as a document, when the job has no such layer on that side
    const typed = new Set(board.filter(l => KIND[l.TYPE]).map(l => KIND[l.TYPE] + sideOfRow(l)));
    const docRole = l => { const r = PE.odbDocRole(l); return r && !typed.has(r[0] + r[1]) ? r : null; };
    for (const l of mx.layers) {
      const n = String(l.NAME).toLowerCase(), text = get('steps/' + step + '/layers/' + n + '/features');
      const isCu = copper.includes(l), doc = docRole(l);
      const mfr = !doc && !isCu && !KIND[l.TYPE] && l.TYPE !== 'DRILL' && PE.isMfrInfo(l.NAME);
      if (mfr && text !== undefined) { B.docs.push({ name: l.NAME, objs: odbObjs(text, sym, B, l.NAME).map(o => { delete o.fi; delete o.attrs; return o; }) }); continue; }
      if (!doc && (l.CONTEXT !== 'BOARD' || !(isCu || KIND[l.TYPE] || l.TYPE === 'DRILL'))) {
        if (opts.keepAll && text && /\n\s*[LAPS]\s/.test(text) && !/^(COMPONENT|DIELECTRIC)$/.test(l.TYPE)) { (B.extra = B.extra || []).push({ name: l.NAME, kind: 'other', objs: odbObjs(text, sym, B, l.NAME).map(o => { delete o.fi; delete o.attrs; return o; }) }); continue; }
        if (text && /\n\s*[LAPS]\s/.test(text) && !/^(COMPONENT|DIELECTRIC)$/.test(l.TYPE)) B.skipped.push([l.NAME, (l.TYPE || 'document').toLowerCase().replace(/_/g, ' ') + ' layer: not part of a fabrication panel']);
        continue;
      }
      if (text === undefined) { if (get('steps/' + step + '/layers/' + n + '/features.z') !== undefined) B.notes.push(l.NAME + ': compressed features.z files are not supported; export ODB++ without compression.'); continue; }
      let objs = odbObjs(text, sym, B, l.NAME);
      const ln = nets.get(n);
      if (ln) for (const o of objs) { const v = ln.get(o.fi); if (v) o.net = v; }
      if (l.TYPE === 'DRILL') {
        const D = { plated: true, holes: [], slots: [], routs: [] }, Dn = { plated: false, holes: [], slots: [], routs: [] };
        for (const o of objs) {
          if (o.neg) continue;
          const d = o.attrs && o.attrs['.drill'], tgt = d === '1' || d === 'non_plated' ? Dn : D;
          if (o.t === 'pad') tgt.holes.push({ x: o.x, y: o.y, d: o.ap.d || Math.min(o.ap.w || 0, o.ap.h || 0), net: o.net });
          else if (o.t === 'ln') tgt.slots.push({ x0: o.x0, y0: o.y0, x: o.x, y: o.y, d: o.w });
          else if (o.t === 'arc') { tgt.routs.push({ d: o.w, pts: PM.sample([{ k: 'arc', x0: o.x0, y0: o.y0, x: o.x, y: o.y, cx: o.cx, cy: o.cy, cw: o.cw }], Math.PI / 32) }); noteOnce(B, l.NAME + ': routed arcs are written as short drill-route lines (Excellon route arcs are not written).'); }
        }
        for (const x of [D, Dn]) if (x.holes.length || x.slots.length || x.routs.length) B.drills.push(x);
        continue;
      }
      if (l.POLARITY === 'NEGATIVE') {
        // a negative plane: the profile in copper with every feature's polarity turned
        objs = [{ t: 'surf', islands: B.profile || [], neg: false }].concat(objs.map(o => Object.assign({}, o, { neg: !o.neg })));
        B.notes.push(l.NAME + ': a negative plane layer, written as a positive image (the board profile in copper, its features clearing it).');
      }
      for (const o of objs) { delete o.fi; if (o.attrs) { const u = o.attrs['.pad_usage']; if (u === '1' || u === 'via') o.fn = 'ViaPad'; else if (u === '2' || u === 'g_fiducial') o.fn = 'FiducialPad,Global'; delete o.attrs; } }
      if (doc) B.notes.push(l.NAME + ': a document layer named as ' + doc[1] + ' ' + { silk: 'silkscreen', mask: 'soldermask', paste: 'paste' }[doc[0]] + ', exported as that layer.');
      const L = { name: n, kind: isCu ? 'copper' : doc ? doc[0] : KIND[l.TYPE], side: isCu ? null : doc ? doc[1] : sideOfRow(l), objs };
      B.layers.push(L);
    }
    const cu = B.layers.filter(l => l.kind === 'copper');
    cu.forEach((l, i) => { l.order = i + 1; l.side = cu.length === 1 ? 'top' : i === 0 ? 'top' : i === cu.length - 1 ? 'bottom' : 'inner'; });
    if (!cu.length) throw new Error('No copper layers in the ODB++ job.');
    return copperCount(B);
  }

  // ---------- PADS in ----------
  // Texts in the plotter font of the panel texts (pads.js items: m = placement
  // with rotation and mirror, h = height, hj/vj = justification, lw = stroke).
  // Caps are 0.7 × h, as the viewer draws them; lower case comes out as upper case.
  const HJ = { LEFT: 0, CENTER: 0.5, RIGHT: 1 }, VJ = { UP: 1, CENTER: 0.5, DOWN: 0 };
  function textObjs(it, k, net) {
    const str = String(it.str || ''), cap = it.h * 0.7, u = cap / 6, adv = 3.6 * u;
    const width = Math.max(0, str.length * adv - 0.6 * u);
    const x0 = -width * (HJ[it.hj] ?? 0), y0 = -cap * (VJ[it.vj] ?? 0), m = it.m;
    const w = (it.lw > 0 ? it.lw : it.h * 0.1) * k, out = [];
    const T = (x, y) => [(m[0] * x + m[2] * y + m[4]) * k, (m[1] * x + m[3] * y + m[5]) * k];
    [...str].forEach((ch, i) => {
      const g = Panel.GLYPH[ch] ?? Panel.GLYPH[ch.toUpperCase()] ?? Panel.GLYPH['?'];
      for (const l of g) {
        if (l.length === 2 || (l.length === 4 && l[0] === l[2] && l[1] === l[3])) { const [x, y] = T(x0 + i * adv + l[0] * u, y0 + l[1] * u); out.push({ t: 'ln', x0: x, y0: y, x, y, w, net }); continue; }
        for (let j = 2; j < l.length; j += 2) {
          const [ax, ay] = T(x0 + i * adv + l[j - 2] * u, y0 + l[j - 1] * u), [bx, by] = T(x0 + i * adv + l[j] * u, y0 + l[j + 1] * u);
          out.push({ t: 'ln', x0: ax, y0: ay, x: bx, y: by, w, net });
        }
      }
    });
    return out;
  }
  // An item's edge as primitives (mm): its true lines and arcs where it has them, else its points.
  function itemLoop(pts, segs, k, closed) {
    const sc = p => (p.k === 'arc' ? { k: 'arc', x0: p.x0 * k, y0: p.y0 * k, x: p.x * k, y: p.y * k, cx: p.cx * k, cy: p.cy * k, cw: p.cw } : lnP(p.x0 * k, p.y0 * k, p.x * k, p.y * k));
    if (segs && segs.length) return segs.map(sc);
    const out = [];
    for (let i = 2; i < pts.length; i += 2) if (pts[i] !== pts[i - 2] || pts[i + 1] !== pts[i - 1]) out.push(lnP(pts[i - 2] * k, pts[i - 1] * k, pts[i] * k, pts[i + 1] * k));
    if (closed && pts.length >= 6 && (pts[0] !== pts[pts.length - 2] || pts[1] !== pts[pts.length - 1])) out.push(lnP(pts[pts.length - 2] * k, pts[pts.length - 1] * k, pts[0] * k, pts[1] * k));
    return out;
  }
  const strokeObjs = (loop, w, net) => loop.map(p => (p.k === 'arc' ? { t: 'arc', x0: p.x0, y0: p.y0, x: p.x, y: p.y, cx: p.cx, cy: p.cy, cw: p.cw, w, net } : { t: 'ln', x0: p.x0, y0: p.y0, x: p.x, y: p.y, w, net }));
  // M: the viewer's PADS model (pads.js buildModel); opts.k: mm per design unit; opts.odb: the board of
  // an attached ODB++ export (fromOdb), whose copper replaces the layout's pads, traces, vias and copper
  // areas on each copper layer it has, as the viewer draws it (texts and drawn lines stay).
  const REPLACED = new Set(['pad', 'trace', 'via', 'copper', 'pour', 'pourout', 'void']);
  function fromPads(M, opts = {}) {
    const B = newBoard(opts.name), k = opts.k || 1;
    const KIND = { SOLDER_MASK: 'mask', PASTE_MASK: 'paste', SILK_SCREEN: 'silk' };
    const layerOf = new Map(), skipped = new Map();
    for (const l of Object.values(M.layers)) {
      if (l.pseudo) continue;
      let L = null;
      if (l.copper) L = { name: l.name, kind: 'copper', side: l.side, order: +l.num, objs: [] };
      else if (KIND[String(l.type || '').toUpperCase()] && (l.side === 'top' || l.side === 'bottom')) L = { name: l.name, kind: KIND[String(l.type).toUpperCase()], side: l.side, objs: [] };
      if (L) { layerOf.set(String(l.num), L); B.layers.push(L); }
      else if (!l.copper && PE.isMfrInfo(l.name)) { L = { name: l.name, kind: 'doc', objs: [] }; layerOf.set(String(l.num), L); B.docs.push(L); }
      else if (opts.keepAll && !l.copper && String(l.num) !== 'KEEPOUT') { L = { name: l.name || String(l.num), kind: 'other', objs: [] }; layerOf.set(String(l.num), L); (B.extra = B.extra || []).push(L); }
    }
    // the attached ODB++ copper, layer i to the layout's copper layer i + 1 (the last to the bottom), as the viewer maps it
    const odbCu = new Map();
    if (opts.odb) {
      const cu = opts.odb.layers.filter(l => l.kind === 'copper').sort((a, b) => a.order - b.order), max = M.maxLayer;
      cu.forEach((l, i) => odbCu.set(String(i === cu.length - 1 ? max : Math.min(i + 1, max)), l));
      for (const [num, l] of odbCu) { const L = layerOf.get(num); if (L) L.objs.push(...l.objs); }
      for (const n of opts.odb.notes) noteOnce(B, 'ODB++: ' + n);
      if (odbCu.size) B.notes.push('Copper of ' + odbCu.size + ' layer(s) from the attached ODB++ export (as the viewer shows it), with the layout\'s texts and drawn lines on them.');
    }
    const profPrims = [], drills = { true: { plated: true, holes: [], slots: [], routs: [] }, false: { plated: false, holes: [], slots: [], routs: [] } };
    let texts = 0, lower = false;
    for (const it of M.items) {
      if (/^(pourout|void|keepout)$/.test(it.cls || '')) continue;
      if (it.L === 'BOARD') {
        if (it.t === 'circ') profPrims.push(...circleLoop(it.cx * k, it.cy * k, it.r * k));
        else if (it.pts) profPrims.push(...itemLoop(it.pts, it.segs, k, it.closed));
        continue;
      }
      if (it.L === 'DRILL') {
        const D = drills[it.plated !== false];
        if (it.t === 'circ') D.holes.push({ x: it.cx * k, y: it.cy * k, d: it.r * 2 * k, net: it.net });
        else if (it.geo) {
          const g = it.geo, a = g.ang * Math.PI / 180, L = Math.max(0, (g.w - g.h) / 2);
          D.slots.push({ x0: (g.x - L * Math.cos(a)) * k, y0: (g.y - L * Math.sin(a)) * k, x: (g.x + L * Math.cos(a)) * k, y: (g.y + L * Math.sin(a)) * k, d: g.h * k });
        }
        continue;
      }
      const L = layerOf.get(String(it.L));
      if (!L) { const l = M.layers[it.L]; if (l && !l.pseudo && it.L !== 'KEEPOUT') { const n = l.name || String(it.L); skipped.set(n, (skipped.get(n) || 0) + 1); } continue; }
      if (L.kind === 'copper' && odbCu.has(String(it.L)) && REPLACED.has(it.cls)) continue;
      const net = L.kind === 'copper' ? it.net : undefined;
      if (it.t === 'text') { texts++; if (/[a-z]/.test(it.str || '')) lower = true; L.objs.push(...textObjs(it, k, undefined)); continue; }
      if (it.t === 'circ') {
        if (it.fill) L.objs.push({ t: 'pad', x: it.cx * k, y: it.cy * k, ap: { s: 'c', d: it.r * 2 * k }, rot: 0, net, fn: it.cls === 'via' ? 'ViaPad' : undefined });
        else L.objs.push({ t: 'arc', x0: (it.cx + it.r) * k, y0: it.cy * k, x: (it.cx + it.r) * k, y: it.cy * k, cx: it.cx * k, cy: it.cy * k, cw: false, w: (it.w || 0) * k, net });
        continue;
      }
      if (!it.pts) continue;
      if (it.geo) {
        const g = it.geo;
        const ap = g.s === 'c' ? { s: 'c', d: g.d * k } : { s: g.s, w: g.w * k, h: g.h * k };
        L.objs.push({ t: 'pad', x: g.x * k, y: g.y * k, ap, rot: norm360(g.ang || 0), net });
        continue;
      }
      if (it.fill) {
        const outer = itemLoop(it.pts, it.segs, k, true), holes = (it.holes || []).map((h, i) => itemLoop(h, it.holeSegs && it.holeSegs[i], k, true));
        if (outer.length) L.objs.push({ t: 'surf', islands: [{ outer: closeLoop(outer), holes: holes.filter(h => h.length).map(closeLoop) }], neg: false, net });
        // a poured or drawn copper area also has its edge drawn with the line width, as the viewer shows it
        if ((it.w || 0) > 0) for (const loop of [outer, ...holes]) L.objs.push(...strokeObjs(loop, it.w * k, net));
        continue;
      }
      L.objs.push(...strokeObjs(itemLoop(it.pts, it.segs, k, it.closed), (it.w || 0) * k, net));
    }
    for (const D of [drills.true, drills.false]) if (D.holes.length || D.slots.length) B.drills.push(D);
    if (profPrims.length) {
      const bb = profPrims.reduce((b, p) => { const q = PM.bboxOf(p); return [Math.min(b[0], q[0]), Math.min(b[1], q[1]), Math.max(b[2], q[2]), Math.max(b[3], q[3])]; }, [Infinity, Infinity, -Infinity, -Infinity]);
      const P = profileOf(profPrims, bb);
      B.profile = P.islands;
      if (P.E.bridges.length) B.notes.push('The board outline has ' + P.E.bridges.length + ' gap(s): the profile closes them with straight lines.');
    }
    if (!B.profile) B.notes.push('No closed board outline: the profile is left empty.');
    if (texts) B.notes.push(texts + ' text(s) written as strokes in CAMView\'s plotter font, not the PADS font' + (lower ? ' (lower case as upper case)' : '') + '.');
    for (const [n, c] of skipped) B.skipped.push([n, c + ' object(s): not a copper, mask, paste or silkscreen layer']);
    const order = { top: 0, inner: 1, bottom: 2 };
    B.layers.sort((a, b) => (a.kind === 'copper' && b.kind === 'copper' ? a.order - b.order : 0) || (order[a.side] - order[b.side]));
    B.layers = B.layers.filter(L => L.objs.length || L.kind === 'copper');
    B.docs = B.docs.filter(L => L.objs.length);
    if (B.extra) B.extra = B.extra.filter(L => L.objs.length);
    return copperCount(B);
  }

  return { fromGerber, fromOdb, fromPads, gerberObjs, odbObjs, odbSymbol, profileOf, textObjs };
});
