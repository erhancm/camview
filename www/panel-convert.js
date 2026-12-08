/* CAMView — panel export, route C: one format in, the other out.
 *
 * A board is read into one model of true geometry (mm): pads with their shape
 * (circle, rectangle, obround, rounded or chamfered rectangle, polygon, or a
 * group of objects for macros and user symbols), strokes as lines and arcs,
 * surfaces as islands of lines and arcs with their holes, drill holes and
 * slots, the board profile, nets. Readers: Gerber + Excellon (through route A's
 * normalised command list), ODB++ (features, symbols, eda/data), PADS (the
 * viewer's model, whose items keep their arcs and pad shapes). Writers: a
 * Gerber + Excellon set and an ODB++ job of the single board, which the
 * panel writers of routes A and B then step into the panel. Nothing is
 * flattened that the target format can say exactly; what is approximated is
 * listed in the report. See docs/panelize-plan.md §5.3.
 *
 * Pure data in / data out: no DOM. Loaded as a classic script
 * (window.PanelConvert) and via require() in the Node tests.
 */
(function (root, factory) {
  const req = n => (typeof require === 'function' ? require(n) : null);
  const api = factory(root.Gerber || req('./gerber.js'), root.PanelExport || req('./panel-export.js'), root.PanelMill || req('./panel-mill.js'), root.Panel || req('./panel.js'));
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PanelConvert = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (G, PE, PM, Panel) {
  'use strict';

  const MM = 25.4, TAU = Math.PI * 2, EPS = 1e-9;
  const num = v => { const s = (Math.round(v * 1e6) / 1e6).toFixed(6).replace(/\.?0+$/, ''); return s === '-0' ? '0' : s; };
  const ci = v => { const n = Math.round(v * 1e6); return n === 0 ? 0 : n; };
  const um = v => num(v * 1000); // ODB symbol sizes: microns
  const nowIso = () => new Date().toISOString().replace(/\.\d+Z$/, '+00:00');
  const norm360 = a => { a = a % 360; if (a < 0) a += 360; return Math.abs(a - 360) < 1e-9 ? 0 : a; };

  // ---------- the model ----------
  // B = { name, layers: [L], drills: [Dr], profile: [{ outer, holes }] | null, notes: [], skipped: [[name, why]] }
  // L = { name, kind: copper|mask|paste|silk, side: top|bottom|inner, order (copper: 1..n), objs }
  // Dr = { plated, holes: [{ x, y, d, net }], slots: [{ x0, y0, x, y, d }], routs: [{ d, pts: [x0, y0, …] }] }
  // objs: { t: 'pad', x, y, ap, rot (deg, counter-clockwise), neg, net, fn }
  //       { t: 'ln', x0, y0, x, y, w, sq, neg, net } | { t: 'arc', x0, y0, x, y, cx, cy, cw, w, neg, net }
  //       { t: 'surf', islands: [{ outer: loop, holes: [loop] }], neg, net }   loop: [{ k: 'ln'|'arc', x0, y0, x, y, cx, cy, cw }]
  // ap: { s: 'c', d, hole } | { s: 'r', w, h, hole } | { s: 'o', w, h, hole } | { s: 'rr', w, h, r } | { s: 'ch', w, h, c }
  //     | { s: 'di', w, h } | { s: 'p', d, n, a, hole } (regular polygon, a: first vertex angle) | { s: 'g', objs, name } (a group, local mm)
  const newBoard = name => ({ name: name || 'board', layers: [], drills: [], profile: null, notes: [], skipped: [] });
  const noteOnce = (B, m) => { if (!B.notes.includes(m)) B.notes.push(m); };

  // An object moved by a matrix [a, b, c, d, e, f] (Canvas2D order) that is a rotation, optionally mirrored, plus a move.
  function moveObj(o, m) {
    const T = (x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
    const mir = m[0] * m[3] - m[1] * m[2] < 0;
    const ang = Math.atan2(m[1], m[0]) * 180 / Math.PI;
    const prim = p => PM.transform(p, m);
    if (o.t === 'pad') {
      const [x, y] = T(o.x, o.y);
      if (o.ap.s === 'g') {
        // a group carries its own geometry: rotate it into place, then move
        const r = o.rot * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
        const local = [c, s, -s, c, o.x, o.y];
        const full = mul(m, local);
        return Object.assign({}, o, { x: 0, y: 0, rot: 0, ap: { s: 'g', name: o.ap.name, objs: o.ap.objs.map(q => moveObj(q, full)) }, _flat: true });
      }
      // symmetric shapes: a mirror changes only the angle
      const rot = mir ? ang - o.rot : ang + o.rot;
      const ap = o.ap.s === 'p' && mir ? Object.assign({}, o.ap, { a: -o.ap.a }) : o.ap;
      return Object.assign({}, o, { x, y, rot: norm360(rot), ap });
    }
    if (o.t === 'ln') { const [x0, y0] = T(o.x0, o.y0), [x, y] = T(o.x, o.y); return Object.assign({}, o, { x0, y0, x, y }); }
    if (o.t === 'arc') { const q = prim({ k: 'arc', x0: o.x0, y0: o.y0, x: o.x, y: o.y, cx: o.cx, cy: o.cy, cw: o.cw }); return Object.assign({}, o, { x0: q.x0, y0: q.y0, x: q.x, y: q.y, cx: q.cx, cy: q.cy, cw: q.cw }); }
    if (o.t === 'surf') return Object.assign({}, o, { islands: o.islands.map(I => ({ outer: I.outer.map(prim), holes: I.holes.map(h => h.map(prim)) })) });
    return o;
  }
  const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
  // A group pad's objects in board coordinates (polarity combined), recursively.
  function expand(o, out = [], neg = false) {
    if (o.t === 'pad' && o.ap.s === 'g') {
      const placed = o._flat ? o.ap.objs : moveObj(o, [1, 0, 0, 1, 0, 0]).ap.objs;
      for (const q of placed) expand(q, out, neg !== !!o.neg);
      return out;
    }
    out.push(neg ? Object.assign({}, o, { neg: !o.neg, net: o.net }) : o);
    return out;
  }
  // Every object of a layer with groups expanded (the image as written to Gerber).
  const flatObjs = objs => objs.flatMap(o => expand(o));

  // An object's box (mm): a pad by the circle round its shape, like the panel writers' off-board test.
  function objBB(o) {
    const u = (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])], E = [Infinity, Infinity, -Infinity, -Infinity];
    if (o.t === 'pad') {
      if (o.ap.s === 'g') return expand(o).reduce((b, q) => u(b, objBB(q)), E);
      const a = o.ap, r = a.s === 'c' || a.s === 'p' ? a.d / 2 : Math.hypot(a.w, a.h) / 2;
      return [o.x - r, o.y - r, o.x + r, o.y + r];
    }
    const w = (o.w || 0) / 2, grow = b => [b[0] - w, b[1] - w, b[2] + w, b[3] + w];
    if (o.t === 'ln') return grow([Math.min(o.x0, o.x), Math.min(o.y0, o.y), Math.max(o.x0, o.x), Math.max(o.y0, o.y)]);
    if (o.t === 'arc') return grow(PM.bboxOf({ k: 'arc', x0: o.x0, y0: o.y0, x: o.x, y: o.y, cx: o.cx, cy: o.cy, cw: o.cw }));
    if (o.t === 'surf') return o.islands.reduce((b, I) => I.outer.reduce((c, p) => u(c, PM.bboxOf(p)), b), E);
    return E;
  }
  // Leave out what lies wholly outside the board box bb (a disclaimer below the board, a title block), as the
  // Gerber panel writer does: an ODB++ panel repeats the board step whole. Returns { layer name: count }.
  function dropOffBoard(B, bb, tol = 1e-3) {
    const on = b => b[2] >= bb[0] - tol && b[0] <= bb[2] + tol && b[3] >= bb[1] - tol && b[1] <= bb[3] + tol;
    const out = {};
    const count = (name, n) => { if (n) out[name] = (out[name] || 0) + n; };
    for (const L of B.layers) { const n = L.objs.length; L.objs = L.objs.filter(o => on(objBB(o))); count(L.name, n - L.objs.length); }
    for (const D of B.drills) {
      const name = D.plated ? 'plated holes' : 'non-plated holes';
      const n = D.holes.length + D.slots.length;
      D.holes = D.holes.filter(h => on([h.x - h.d / 2, h.y - h.d / 2, h.x + h.d / 2, h.y + h.d / 2]));
      D.slots = D.slots.filter(q => on([Math.min(q.x0, q.x) - q.d / 2, Math.min(q.y0, q.y) - q.d / 2, Math.max(q.x0, q.x) + q.d / 2, Math.max(q.y0, q.y) + q.d / 2]));
      count(name, n - D.holes.length - D.slots.length);
    }
    return out;
  }

  // Loops: a closed run of points (with arc records) or primitives.
  const lnP = (x0, y0, x, y) => ({ k: 'ln', x0, y0, x, y });
  function closeLoop(loop) {
    if (!loop.length) return loop;
    const a = loop[0], b = loop[loop.length - 1];
    if (Math.hypot(a.x0 - b.x, a.y0 - b.y) > 1e-9) loop.push(lnP(b.x, b.y, a.x0, a.y0));
    return loop;
  }
  const circleLoop = (cx, cy, r) => [{ k: 'arc', x0: cx + r, y0: cy, x: cx - r, y: cy, cx, cy, cw: false }, { k: 'arc', x0: cx - r, y0: cy, x: cx + r, y: cy, cx, cy, cw: false }];
  const polyLoop = pts => { const out = []; for (let i = 0; i < pts.length; i += 2) { const j = (i + 2) % pts.length; if (pts[i] !== pts[j] || pts[i + 1] !== pts[j + 1]) out.push(lnP(pts[i], pts[i + 1], pts[j], pts[j + 1])); } return out; };

  // ---------- pad shapes ----------
  const apKey = ap => ap.s === 'g' ? 'g:' + ap.name : [ap.s, ap.d, ap.w, ap.h, ap.r, ap.c, ap.n, ap.a, ap.hole].map(v => v === undefined ? '' : num(v)).join(':');
  // Corner points of the shapes an outline primitive can say exactly (local, unrotated).
  function shapePts(ap) {
    const x = ap.w / 2, y = ap.h / 2;
    if (ap.s === 'di') return [x, 0, 0, y, -x, 0, 0, -y];
    if (ap.s === 'ch') { const c = Math.min(ap.c, x, y); return [x - c, -y, x, -y + c, x, y - c, x - c, y, -x + c, y, -x, y - c, -x, -y + c, -x + c, -y]; }
    if (ap.s === 'r') return [-x, -y, x, -y, x, y, -x, y];
    if (ap.s === 'p') { const p = []; for (let i = 0; i < ap.n; i++) { const a = (ap.a + i * 360 / ap.n) * Math.PI / 180; p.push(ap.d / 2 * Math.cos(a), ap.d / 2 * Math.sin(a)); } return p; }
    return null;
  }
  // The shape as objects (local mm), for user symbols and groups: exact (arcs for round parts).
  function shapeObjs(ap) {
    const hole = ap.hole > 0 ? [circleLoop(0, 0, ap.hole / 2).map(p => Object.assign({}, p, { cw: true, x0: p.x, y0: p.y, x: p.x0, y: p.y0 }))] : [];
    const surf = outer => ({ t: 'surf', islands: [{ outer, holes: hole }], neg: false });
    if (ap.s === 'c') return [surf(circleLoop(0, 0, ap.d / 2))];
    if (ap.s === 'o') {
      const w = ap.w, h = ap.h;
      if (Math.abs(w - h) < EPS) return [surf(circleLoop(0, 0, w / 2))];
      if (w > h) { const r = h / 2, c = w / 2 - r; return [surf([lnP(-c, -r, c, -r), { k: 'arc', x0: c, y0: -r, x: c, y: r, cx: c, cy: 0, cw: false }, lnP(c, r, -c, r), { k: 'arc', x0: -c, y0: r, x: -c, y: -r, cx: -c, cy: 0, cw: false }])]; }
      const r = w / 2, c = h / 2 - r;
      return [surf([lnP(r, -c, r, c), { k: 'arc', x0: r, y0: c, x: -r, y: c, cx: 0, cy: c, cw: false }, lnP(-r, c, -r, -c), { k: 'arc', x0: -r, y0: -c, x: r, y: -c, cx: 0, cy: -c, cw: false }])];
    }
    if (ap.s === 'rr') {
      const x = ap.w / 2, y = ap.h / 2, r = Math.min(ap.r, x, y);
      return [surf([lnP(-x + r, -y, x - r, -y), { k: 'arc', x0: x - r, y0: -y, x, y: -y + r, cx: x - r, cy: -y + r, cw: false }, lnP(x, -y + r, x, y - r), { k: 'arc', x0: x, y0: y - r, x: x - r, y, cx: x - r, cy: y - r, cw: false },
        lnP(x - r, y, -x + r, y), { k: 'arc', x0: -x + r, y0: y, x: -x, y: y - r, cx: -x + r, cy: y - r, cw: false }, lnP(-x, y - r, -x, -y + r), { k: 'arc', x0: -x, y0: -y + r, x: -x + r, y: -y, cx: -x + r, cy: -y + r, cw: false }].filter(p => p.k === 'arc' || Math.hypot(p.x - p.x0, p.y - p.y0) > EPS))];
    }
    if (ap.s === 'g') return ap.objs;
    return [surf(polyLoop(shapePts(ap)))];
  }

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
        let info = G.classifyFile(e.name, attrs, jobMap[b.toLowerCase()] || jobMap[String(e.name).replace(/\\/g, '/').toLowerCase()]);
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
    for (const l of mx.layers) {
      const n = String(l.NAME).toLowerCase(), text = get('steps/' + step + '/layers/' + n + '/features');
      const isCu = copper.includes(l);
      if (l.CONTEXT !== 'BOARD' || !(isCu || KIND[l.TYPE] || l.TYPE === 'DRILL')) {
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
      const L = { name: n, kind: isCu ? 'copper' : KIND[l.TYPE], side: isCu ? null : sideOfRow(l), objs };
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
    return copperCount(B);
  }

  // ---------- Gerber out ----------
  // Cut-ins: a surface island with holes as one Gerber contour. Each hole,
  // rightmost first, is joined to the contour by a line from its rightmost
  // point to the first edge to its right (that line is walked both ways).
  function fracture(I) {
    let outer = I.outer.slice();
    if (PM.area(outer) < 0) outer = outer.slice().reverse().map(PM.reverse);
    if (!I.holes.length) return outer;
    const prep = I.holes.map(h => {
      let loop = PM.area(h) > 0 ? h.slice().reverse().map(PM.reverse) : h.slice();
      // rightmost point: an end point, or the rightmost point of an arc
      let best = -Infinity, at = 0, split = null;
      loop.forEach((p, i) => {
        if (p.x0 > best) { best = p.x0; at = i; split = null; }
        if (p.k === 'arc') {
          const r = Math.hypot(p.x0 - p.cx, p.y0 - p.cy), x = p.cx + r, y = p.cy, t = PM.arcParam(p, x, y);
          if (t > 1e-9 && t < Math.abs(PM.sweepOf(p)) - 1e-9 && x > best + 1e-12) { best = x; at = i; split = { x, y, t }; }
        }
      });
      if (split) { const parts = PM.splitAt(loop[at], [split]); loop.splice(at, 1, ...parts); at++; }
      loop = loop.slice(at).concat(loop.slice(0, at));
      return { loop, x: loop[0].x0, y: loop[0].y0 };
    }).sort((a, b) => b.x - a.x);
    for (const H of prep) {
      let bestV = Infinity, bi = -1, bt = null;
      outer.forEach((p, i) => {
        for (const c of PM.crossLine(p, 'y', H.y)) if (c.v >= H.x - 1e-12 && c.v < bestV) { bestV = c.v; bi = i; bt = c.t; }
        // end points exactly on the ray (crossLine counts a line's end once; take a vertex directly)
        if (Math.abs(p.y - H.y) < 1e-12 && p.x >= H.x - 1e-12 && p.x < bestV) { bestV = p.x; bi = i; bt = 'end'; }
      });
      if (bi < 0) { outer = outer.concat(H.loop); continue; } // should not happen for a hole inside its island
      const p = outer[bi];
      let before, after;
      if (bt === 'end') { before = outer.slice(0, bi + 1); after = outer.slice(bi + 1); }
      else {
        const parts = PM.splitAt(p, [{ x: bestV, y: H.y, t: bt }]);
        before = outer.slice(0, bi).concat(parts.slice(0, parts.length > 1 ? 1 : parts.length));
        after = (parts.length > 1 ? parts.slice(1) : []).concat(outer.slice(bi + 1));
      }
      const Q = before.length ? [before[before.length - 1].x, before[before.length - 1].y] : [p.x0, p.y0];
      const bridge = Math.hypot(Q[0] - H.x, Q[1] - H.y) > 1e-12;
      outer = before.concat(bridge ? [lnP(Q[0], Q[1], H.x, H.y)] : [], H.loop, bridge ? [lnP(H.x, H.y, Q[0], Q[1])] : [], after);
    }
    return outer;
  }
  // A Gerber image writer: apertures on demand, polarity and net attributes as objects need them.
  function gerberImage() {
    const defs = [], body = [], apIds = new Map(), macros = new Map();
    let nextD = 10, curD = null, pol = 'D', net, pos = null;
    const XY = (x, y) => 'X' + ci(x) + 'Y' + ci(y);
    const macro = lines => {
      const key = lines.join('*');
      if (!macros.has(key)) { const n = 'CV' + (macros.size + 1); macros.set(key, n); defs.push('%AM' + n + '*\n' + lines.join('*\n') + '*%'); }
      return macros.get(key);
    };
    const define = (spec, fn) => {
      const key = spec + '|' + (fn || '');
      if (!apIds.has(key)) {
        const d = nextD++;
        defs.push((fn ? '%TA.AperFunction,' + fn + '*%\n' : '') + '%ADD' + d + spec + '*%' + (fn ? '\n%TD*%' : ''));
        apIds.set(key, d);
      }
      return apIds.get(key);
    };
    const use = d => { if (curD !== d) { body.push('D' + d + '*'); curD = d; } };
    const setPol = neg => { const p = neg ? 'C' : 'D'; if (p !== pol) { body.push('%LP' + p + '*%'); pol = p; } };
    const setNet = n => { if (n !== net) { body.push(n ? '%TO.N,' + n.replace(/[*%]/g, '_') + '*%' : '%TD*%'); net = n; } };
    const rotPts = (pts, r) => { const a = r * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), o = []; for (let i = 0; i < pts.length; i += 2) o.push(pts[i] * c - pts[i + 1] * s, pts[i] * s + pts[i + 1] * c); return o; };
    const holeTail = ap => (ap.hole > 0 ? '*1,0,' + num(ap.hole) + ',0,0' : '');
    // the aperture for a pad shape at an angle (counter-clockwise degrees)
    function padAperture(ap, rot, fn) {
      rot = norm360(rot);
      const q = Math.abs(rot % 90) < 1e-9 || Math.abs(rot % 90 - 90) < 1e-9, odd = q && Math.round(rot / 90) % 2 === 1;
      const hx = ap.hole > 0 ? 'X' + num(ap.hole) : '';
      switch (ap.s) {
        case 'c': return define('C,' + num(ap.d) + hx, fn);
        case 'r': case 'o':
          if (q) return define((ap.s === 'r' ? 'R,' : 'O,') + (odd ? num(ap.h) + 'X' + num(ap.w) : num(ap.w) + 'X' + num(ap.h)) + hx, fn);
          if (ap.s === 'r') return define(macro(['21,1,' + num(ap.w) + ',' + num(ap.h) + ',0,0,' + num(rot) + holeTail(ap)]), fn);
          {
            const long = ap.w >= ap.h, L = long ? ap.w : ap.h, S = long ? ap.h : ap.w, off = (L - S) / 2;
            const dx = long ? off : 0, dy = long ? 0 : off;
            return define(macro([(long ? '21,1,' + num(L - S) + ',' + num(S) : '21,1,' + num(S) + ',' + num(L - S)) + ',0,0,' + num(rot),
              '1,1,' + num(S) + ',' + num(dx) + ',' + num(dy) + ',' + num(rot), '1,1,' + num(S) + ',' + num(-dx) + ',' + num(-dy) + ',' + num(rot) + holeTail(ap)]), fn);
          }
        case 'p': return define('P,' + num(ap.d) + 'X' + ap.n + 'X' + num(norm360(ap.a + rot)) + hx, fn);
        case 'rr': {
          const x = ap.w / 2, y = ap.h / 2, r = Math.min(ap.r, x, y), lines = [];
          if (ap.h - 2 * r > EPS) lines.push('21,1,' + num(ap.w) + ',' + num(ap.h - 2 * r) + ',0,0,' + num(rot));
          if (ap.w - 2 * r > EPS) lines.push('21,1,' + num(ap.w - 2 * r) + ',' + num(ap.h) + ',0,0,' + num(rot));
          for (const [sx, sy] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) lines.push('1,1,' + num(2 * r) + ',' + num(sx * (x - r)) + ',' + num(sy * (y - r)) + ',' + num(rot));
          return define(macro(lines), fn);
        }
        case 'ch': case 'di': {
          const pts = shapePts(ap), n = pts.length / 2, f = [];
          for (let i = 0; i <= n; i++) f.push(num(pts[(i % n) * 2]), num(pts[(i % n) * 2 + 1]));
          return define(macro(['4,1,' + n + ',' + f.join(',') + ',' + num(rot)]), fn);
        }
      }
      return null;
    }
    // a region of one contour (lines and arcs)
    function contour(loop) {
      body.push('G36*', XY(loop[0].x0, loop[0].y0) + 'D02*');
      for (const p of loop) body.push(p.k === 'arc' ? (p.cw ? 'G02*' : 'G03*') + XY(p.x, p.y) + 'I' + (ci(p.cx) - ci(p.x0)) + 'J' + (ci(p.cy) - ci(p.y0)) + 'D01*' : 'G01*' + XY(p.x, p.y) + 'D01*');
      body.push('G37*');
      pos = null;
    }
    const stroke = (p, w, sq) => {
      use(define(sq ? 'R,' + num(w) + 'X' + num(w) : 'C,' + num(w)));
      const a = XY(p.x0, p.y0);
      if (pos !== a) body.push(a + 'D02*');
      body.push(p.k === 'arc' ? (p.cw ? 'G02*' : 'G03*') + XY(p.x, p.y) + 'I' + (ci(p.cx) - ci(p.x0)) + 'J' + (ci(p.cy) - ci(p.y0)) + 'D01*' : 'G01*' + XY(p.x, p.y) + 'D01*');
      pos = XY(p.x, p.y);
    };
    function add(o) {
      if (o.t === 'pad' && o.ap.s === 'g') { for (const q of expand(o)) add(q); return; }
      setPol(!!o.neg); setNet(o.net);
      if (o.t === 'pad') {
        const d = padAperture(o.ap, o.rot, o.fn);
        if (d === null) return;
        use(d); body.push(XY(o.x, o.y) + 'D03*'); pos = null;
      } else if (o.t === 'ln') {
        // a square-ended line off the axes: its rectangle as a region (a square aperture would sweep wider)
        if (o.sq && Math.abs(o.x - o.x0) > EPS && Math.abs(o.y - o.y0) > EPS) {
          const L = Math.hypot(o.x - o.x0, o.y - o.y0), ux = (o.x - o.x0) / L * o.w / 2, uy = (o.y - o.y0) / L * o.w / 2;
          contour(polyLoop([o.x0 - ux + uy, o.y0 - uy - ux, o.x + ux + uy, o.y + uy - ux, o.x + ux - uy, o.y + uy + ux, o.x0 - ux - uy, o.y0 - uy + ux]));
        } else stroke({ k: 'ln', x0: o.x0, y0: o.y0, x: o.x, y: o.y }, o.w, o.sq);
      } else if (o.t === 'arc') stroke({ k: 'arc', x0: o.x0, y0: o.y0, x: o.x, y: o.y, cx: o.cx, cy: o.cy, cw: o.cw }, o.w, false);
      else if (o.t === 'surf') for (const I of o.islands) { const c = fracture(I); if (c.length) contour(c); }
    }
    function text(fn, note) {
      if (net) body.push('%TD*%');
      return ['G04 ' + note + ', written by CAMView*', '%TF.GenerationSoftware,CAMView,Convert,1*%', '%TF.CreationDate,' + nowIso() + '*%',
        '%TF.FileFunction,' + fn + '*%', '%TF.FilePolarity,Positive*%', '%FSLAX46Y46*%', '%MOMM*%', ...defs, '%LPD*%', 'G75*', 'G01*', ...body, 'M02*'].join('\n') + '\n';
    }
    return { add, text, stroke: (p, w) => { setPol(false); setNet(undefined); stroke(p, w, false); } };
  }
  const SIDE = { top: 'Top', bottom: 'Bot', inner: 'Inr' };
  const KICAD = { mask: 'Mask', paste: 'Paste', silk: 'Silkscreen' };
  // The board as a Gerber + Excellon set: [{ name, text }] (no folder), ready for route A.
  function toGerber(B, opts = {}) {
    const base = String(opts.name || B.name || 'board').replace(/[^\w.-]+/g, '_') || 'board';
    const out = [], n = B.copper || B.layers.filter(l => l.kind === 'copper').length;
    for (const L of B.layers) {
      const img = gerberImage();
      for (const o of L.objs) img.add(o);
      let fn, nm;
      if (L.kind === 'copper') {
        const side = L.side || 'top';
        fn = 'Copper,L' + L.order + ',' + SIDE[side];
        nm = side === 'top' ? 'F_Cu' : side === 'bottom' ? 'B_Cu' : 'In' + (L.order - 1) + '_Cu';
      } else {
        const s = L.side === 'bottom' ? 'Bot' : 'Top';
        fn = { mask: 'Soldermask', paste: 'Paste', silk: 'Legend' }[L.kind] + ',' + s;
        nm = (L.side === 'bottom' ? 'B_' : 'F_') + KICAD[L.kind];
      }
      let name = base + '-' + nm + '.gbr', i = 2;
      while (out.some(f => f.name === name)) name = base + '-' + nm + '-' + (i++) + '.gbr';
      out.push({ name, text: img.text(fn, 'Layer ' + L.name), layer: L });
    }
    // the profile
    if (B.profile && B.profile.length) {
      const img = gerberImage();
      for (const I of B.profile) for (const loop of [I.outer, ...I.holes]) for (const p of loop) img.stroke(p, 0.1);
      out.push({ name: base + '-Edge_Cuts.gbr', text: img.text('Profile,NP', 'Board profile') });
    }
    // drills: plated and non-plated, one file each
    for (const plated of [true, false]) {
      const items = [];
      for (const D of B.drills.filter(x => x.plated === plated)) {
        for (const h of D.holes) items.push({ t: 'circ', cx: h.x, cy: h.y, r: h.d / 2, w: 0, fill: true, drill: h.d });
        for (const s of D.slots) items.push({ t: 'poly', pts: [s.x0, s.y0, s.x, s.y], w: s.d, drill: s.d });
        for (const r of D.routs) items.push({ t: 'poly', pts: r.pts.slice(), w: r.d, drill: r.d });
      }
      if (!items.length) continue;
      const fn = plated ? 'Plated,1,' + Math.max(1, n) + ',PTH' : 'NonPlated,1,' + Math.max(1, n) + ',NPTH';
      const t = PE.writeExcellon(items, [{ m: [1, 0, 0, 1, 0, 0] }], { fn, plated }).text.replace('; Panel written by CAMView', '; Written by CAMView').replace('; #@! TF.Part,Array\n', '; #@! TF.Part,Single\n');
      out.push({ name: base + (plated ? '-PTH.drl' : '-NPTH.drl'), text: t });
    }
    return out;
  }

  // ---------- ODB++ out ----------
  // A features file of objects; symbols are named and user symbols collected in `user` (name -> features text).
  function odbFeaturesOf(objs, user, opts = {}) {
    const syms = [], symIx = {}, attrs = [], attrIx = {}, body = [];
    const symOf = name => { if (!(name in symIx)) { symIx[name] = syms.length; syms.push(name); } return symIx[name]; };
    const att = a => {
      const parts = [];
      for (const [k, v] of Object.entries(a || {})) { if (!(k in attrIx)) { attrIx[k] = attrs.length; attrs.push(k); } parts.push(v === true ? String(attrIx[k]) : attrIx[k] + '=' + v); }
      return parts.length ? ' ;' + parts.join(',') : '';
    };
    const symName = ap => {
      switch (ap.s) {
        case 'c': return ap.hole > 0 ? 'donut_r' + um(ap.d) + 'x' + um(ap.hole) : 'r' + um(ap.d);
        case 'r': if (!(ap.hole > 0)) return Math.abs(ap.w - ap.h) < EPS ? 's' + um(ap.w) : 'rect' + um(ap.w) + 'x' + um(ap.h); break;
        case 'o': if (!(ap.hole > 0)) return Math.abs(ap.w - ap.h) < EPS ? 'r' + um(ap.w) : 'oval' + um(ap.w) + 'x' + um(ap.h); break;
        case 'rr': return 'rect' + um(ap.w) + 'x' + um(ap.h) + 'xr' + um(ap.r);
        case 'ch': return 'rect' + um(ap.w) + 'x' + um(ap.h) + 'xc' + um(ap.c);
        case 'di': return 'di' + um(ap.w) + 'x' + um(ap.h);
      }
      // a user symbol (polygons, shapes with a hole, groups), named by its content: equal shapes share one
      if (user.byAp.has(ap)) return user.byAp.get(ap);
      const text = odbFeaturesOf(shapeObjs(ap), user);
      let name = user.byText.get(text);
      if (!name) { name = 'cv_sym_' + (user.byText.size + 1); user.byText.set(text, name); user.files.set(name, text); }
      user.byAp.set(ap, name);
      return name;
    };
    const P = o => (o.neg ? ' N' : ' P');
    const lineSym = o => (o.sq ? 's' : 'r') + um(o.w);
    let fi = 0;
    for (const o of objs) {
      const a = Object.assign({}, o.attrs);
      if (o.fn === 'ViaPad') a['.pad_usage'] = 1; else if (/^FiducialPad/.test(o.fn || '')) a['.pad_usage'] = 2;
      if (o.t === 'pad') {
        const cw = norm360(-o.rot);
        body.push('P ' + num(o.x) + ' ' + num(o.y) + ' ' + symOf(symName(o.ap)) + P(o) + ' 0 ' + (cw ? '8 ' + num(cw) : '0') + att(a));
      } else if (o.t === 'ln') body.push('L ' + num(o.x0) + ' ' + num(o.y0) + ' ' + num(o.x) + ' ' + num(o.y) + ' ' + symOf(lineSym(o)) + P(o) + ' 0' + att(a));
      else if (o.t === 'arc') body.push('A ' + num(o.x0) + ' ' + num(o.y0) + ' ' + num(o.x) + ' ' + num(o.y) + ' ' + num(o.cx) + ' ' + num(o.cy) + ' ' + symOf('r' + um(o.w)) + P(o) + ' 0 ' + (o.cw ? 'Y' : 'N') + att(a));
      else if (o.t === 'surf') {
        body.push('S' + P(o) + ' 0' + att(a));
        for (const I of o.islands) for (const [loop, hole] of [[I.outer, false], ...I.holes.map(h => [h, true])]) {
          if (!loop.length) continue;
          // islands clockwise, holes counter-clockwise (as KiCad writes them)
          const ccw = PM.area(loop) > 0, Lp = ccw === hole ? loop : loop.slice().reverse().map(PM.reverse);
          body.push('OB ' + num(Lp[0].x0) + ' ' + num(Lp[0].y0) + (hole ? ' H' : ' I'));
          for (const p of Lp) body.push(p.k === 'arc' ? 'OC ' + num(p.x) + ' ' + num(p.y) + ' ' + num(p.cx) + ' ' + num(p.cy) + (p.cw ? ' Y' : ' N') : 'OS ' + num(p.x) + ' ' + num(p.y));
          body.push('OE');
        }
        body.push('SE');
      } else continue;
      if (opts.index) opts.index.push(o);
      fi++;
    }
    return ['UNITS=MM', '#', '#Num Features', '#', 'F ' + fi, '', '#', '#Feature symbol names', '#', ...syms.map((s, i) => '$' + i + ' ' + s),
      '', '#', '#Feature attribute names', '#', ...attrs.map((s, i) => '@' + i + ' ' + s), '', '#', '#Feature attribute text strings', '#',
      '#', '#Layer features', '#', ...body].join('\n') + '\n';
  }
  const block = (kind, o) => kind + ' {\n' + Object.entries(o).map(([k, v]) => '    ' + k + '=' + v).join('\n') + '\n}\n';
  // fonts/standard from the plotter font the panel texts use (the job must carry a font).
  function odbFont() {
    const out = ['XSIZE 0.302000', 'YSIZE 0.302000', 'OFFSET 0.000000', ''];
    const k = 0.3 / 6;
    for (const [ch, g] of Object.entries(Panel.GLYPH)) {
      if (ch === ' ') continue;
      out.push('CHAR ' + ch);
      for (const l of g) for (let i = 2; i < l.length; i += 2) out.push('LINE ' + [l[i - 2], l[i - 1], l[i], l[i + 1]].map(v => (v * k).toFixed(6)).join(' ') + ' P R 0.012000');
      out.push('ECHAR');
    }
    return out.join('\n') + '\n';
  }
  // The board as an ODB++ job: Map(lower-case path -> text) under `<name>/`, ready for route B.
  function toOdb(B, opts = {}) {
    const job = (String(opts.name || B.name || 'board').replace(/[^\w.-]+/g, '_') || 'board').toLowerCase();
    const files = new Map(), put = (p, t) => files.set(job + '/' + p, t);
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/^(\d{8})T(\d{6}).*$/, '$1.$2');
    put('misc/info', ['JOB_NAME=' + job, 'UNITS=MM', 'ODB_VERSION_MAJOR=8', 'ODB_VERSION_MINOR=1', 'ODB_SOURCE=CAMView', 'CREATION_DATE=' + stamp, 'SAVE_DATE=' + stamp, 'SAVE_APP=CAMView Convert', 'SAVE_USER=', 'MAX_UID=0'].join('\n') + '\n');
    put('fonts/standard', odbFont());
    // layers in stack order: top silk, paste, mask, copper…, bottom mask, paste, silk, drills
    const names = new Set(), uniq = n => { let c = n, i = 2; while (names.has(c)) c = n + '_' + (i++); names.add(c); return c; };
    const cu = B.layers.filter(l => l.kind === 'copper').sort((a, b) => a.order - b.order);
    const others = side => ['silk', 'paste', 'mask'].flatMap(k => B.layers.filter(l => l.kind === k && (l.side || 'top') === side));
    const stack = [...others('top'), ...cu, ...others('bottom').reverse()];
    const rowsOut = [];
    const cuName = l => (l.side === 'top' ? 'top' : l.side === 'bottom' ? 'bottom' : 'in' + (l.order - 1));
    const TYPE = { copper: 'SIGNAL', mask: 'SOLDER_MASK', paste: 'SOLDER_PASTE', silk: 'SILK_SCREEN' };
    const layerOut = [];
    for (const l of stack) {
      const name = uniq(l.kind === 'copper' ? cuName(l) : (l.side === 'bottom' ? 'bottom_' : 'top_') + l.kind);
      layerOut.push({ l, name, type: TYPE[l.kind] });
    }
    const topCu = layerOut.find(x => x.l === cu[0]), botCu = layerOut.find(x => x.l === cu[cu.length - 1]);
    const drills = [];
    for (const plated of [true, false]) {
      const list = B.drills.filter(x => x.plated === plated);
      if (list.some(x => x.holes.length || x.slots.length || x.routs.length)) drills.push({ plated, list, name: uniq(plated ? 'drill_plated' : 'drill_npth') });
    }
    let row = 0;
    const matrix = [block('STEP', { COL: 1, NAME: 'PCB' })];
    for (const x of layerOut) matrix.push(block('LAYER', { ROW: ++row, CONTEXT: 'BOARD', TYPE: x.type, NAME: x.name.toUpperCase(), OLD_NAME: '', POLARITY: 'POSITIVE', COLOR: 0 }));
    for (const d of drills) matrix.push(block('LAYER', { ROW: ++row, CONTEXT: 'BOARD', TYPE: 'DRILL', NAME: d.name.toUpperCase(), OLD_NAME: '', POLARITY: 'POSITIVE', START_NAME: topCu ? topCu.name.toUpperCase() : '', END_NAME: botCu ? botCu.name.toUpperCase() : '', COLOR: 0 }));
    put('matrix/matrix', matrix.join('\n'));
    const sp = 'steps/pcb/';
    put(sp + 'stephdr', ['UNITS=MM', 'X_DATUM=0', 'Y_DATUM=0', 'X_ORIGIN=0', 'Y_ORIGIN=0', 'TOP_ACTIVE=0', 'BOTTOM_ACTIVE=0', 'RIGHT_ACTIVE=0', 'LEFT_ACTIVE=0', 'AFFECTING_BOM=', 'AFFECTING_BOM_CHANGED=0'].join('\n') + '\n');
    const user = { byAp: new WeakMap(), byText: new Map(), files: new Map() };
    put(sp + 'profile', odbFeaturesOf(B.profile && B.profile.length ? [{ t: 'surf', islands: B.profile, neg: false }] : [], user));
    const netFeats = []; // [layer name, feature index, net]
    for (const x of layerOut) {
      const index = [];
      put(sp + 'layers/' + x.name + '/features', odbFeaturesOf(x.l.objs, user, { index }));
      if (x.l.kind === 'copper') index.forEach((o, i) => { if (o.net) netFeats.push([x.name, i, o.net]); });
    }
    for (const d of drills) {
      const objs = [], tools = new Map();
      const tool = dia => { const k = Math.round(dia * 1000) / 1000; if (!tools.has(k)) tools.set(k, tools.size + 1); };
      for (const D of d.list) {
        const a = { '.drill': d.plated ? 0 : 1 };
        for (const h of D.holes) { tool(h.d); objs.push({ t: 'pad', x: h.x, y: h.y, ap: { s: 'c', d: h.d }, rot: 0, net: h.net, attrs: a }); }
        for (const s of D.slots) { tool(s.d); objs.push({ t: 'ln', x0: s.x0, y0: s.y0, x: s.x, y: s.y, w: s.d, attrs: a }); }
        for (const r of D.routs) { tool(r.d); for (let i = 2; i < r.pts.length; i += 2) objs.push({ t: 'ln', x0: r.pts[i - 2], y0: r.pts[i - 1], x: r.pts[i], y: r.pts[i + 1], w: r.d, attrs: a }); }
      }
      const index = [];
      put(sp + 'layers/' + d.name + '/features', odbFeaturesOf(objs, user, { index }));
      index.forEach((o, i) => { if (o.net) netFeats.push([d.name, i, o.net]); });
      put(sp + 'layers/' + d.name + '/tools', ['UNITS=MM', 'THICKNESS=0', 'USER_PARAMS=', ...[...tools.keys()].map((dia, i) => block('TOOLS', { NUM: i + 1, TYPE: d.plated ? 'PLATED' : 'NON_PLATED', TYPE2: 'STANDARD', MIN_TOL: 0, MAX_TOL: 0, BIT: '', FINISH_SIZE: num(dia * 1000), DRILL_SIZE: num(dia * 1000) }))].join('\n'));
    }
    for (const [name, text] of user.files) put('symbols/' + name + '/features', text);
    // nets: one trace subnet per net, its features linked by FID
    if (netFeats.length) {
      const lyr = [...new Set(netFeats.map(f => f[0]))], li = new Map(lyr.map((n, i) => [n, i])), byNet = new Map();
      for (const [l, i, n] of netFeats) { if (!byNet.has(n)) byNet.set(n, []); byNet.get(n).push([l, i]); }
      const holeLayers = new Set(drills.map(d => d.name));
      const eda = ['HDR CAMView', 'UNITS=MM', 'LYR ' + lyr.join(' '), '', '#', '#Feature attribute names', '#', '', '#', '#Feature attribute text strings', '#'];
      let k = 0;
      for (const [n, list] of byNet) {
        eda.push('#NET ' + (k++), 'NET ' + n.replace(/\s+/g, '_'), 'SNT TRC');
        for (const [l, i] of list) eda.push('FID ' + (holeLayers.has(l) ? 'H' : 'C') + ' ' + li.get(l) + ' ' + i);
      }
      put(sp + 'eda/data', eda.join('\n') + '\n');
    }
    return { files, job, step: 'pcb', layers: layerOut.map(x => x.name), drills: drills.map(d => d.name) };
  }

  // ---------- checks ----------
  // Every arc of a board, as [layer, cx, cy, r, x0, y0, x, y, cw] in mm (strokes, surface edges, profile).
  function arcsOf(B) {
    const out = [];
    // radius: the mean of the two ends' (a source arc's ends may sit at slightly different radii)
    const put = (L, p) => out.push([L, p.cx, p.cy, (Math.hypot(p.x0 - p.cx, p.y0 - p.cy) + Math.hypot(p.x - p.cx, p.y - p.cy)) / 2, p.x0, p.y0, p.x, p.y, !!p.cw]);
    for (const L of B.layers) for (const o of flatObjs(L.objs)) {
      if (o.t === 'arc') put(L.kind + (L.side ? ':' + L.side : ''), o);
      else if (o.t === 'surf') for (const I of o.islands) for (const loop of [I.outer, ...I.holes]) for (const p of loop) if (p.k === 'arc') put(L.kind + (L.side ? ':' + L.side : '') + ':surf', p);
    }
    for (const I of B.profile || []) for (const loop of [I.outer, ...I.holes]) for (const p of loop) if (p.k === 'arc') put('profile', p);
    return out;
  }
  // How far each arc of board `a` is from being in board `b` (mm): an arc of `b` with the same centre and
  // the same ends (either way round), else pieces on the same circle that cover it end to end (a writer
  // may split an arc, as a cut-in does). Infinity when an arc has nothing on its circle.
  function arcError(a, b) {
    const A = arcsOf(a), Bs = arcsOf(b), grid = new Map();
    const key = (x, y) => Math.round(x * 100) + ',' + Math.round(y * 100);
    for (const q of Bs) { const k = key(q[1], q[2]); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(q); }
    const prim = q => ({ k: 'arc', x0: q[4], y0: q[5], x: q[6], y: q[7], cx: q[1], cy: q[2], cw: q[8] });
    const ends = (p, q) => p[8] === q[8] ? Math.max(Math.hypot(p[4] - q[4], p[5] - q[5]), Math.hypot(p[6] - q[6], p[7] - q[7]))
      : Math.max(Math.hypot(p[4] - q[6], p[5] - q[7]), Math.hypot(p[6] - q[4], p[7] - q[5]));
    let worst = 0;
    for (const p of A) {
      const near = [];
      const cx = Math.round(p[1] * 100), cy = Math.round(p[2] * 100);
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const q of grid.get((cx + i) + ',' + (cy + j)) || [])
        if (q[0].split(':')[0] === p[0].split(':')[0] && Math.hypot(p[1] - q[1], p[2] - q[2]) < 1e-3 && Math.abs(p[3] - q[3]) < 1e-3) near.push(q);
      if (!near.length) { worst = Infinity; continue; }
      // the same arc
      let best = Infinity;
      for (const q of near) best = Math.min(best, Math.max(Math.hypot(p[1] - q[1], p[2] - q[2]), ends(p, q)));
      if (best < 1e-6) { worst = Math.max(worst, best); continue; }
      // pieces of it: their union, as parameters along the source arc
      const P0 = prim(p), sw = Math.abs(PM.sweepOf(P0)), r = p[3], iv = [];
      let geo = 0;
      for (const q of near) {
        const Q = q[8] === p[8] ? prim(q) : PM.reverse(prim(q));
        const t0 = Math.hypot(Q.x0 - P0.x0, Q.y0 - P0.y0) < 1e-6 ? 0 : PM.arcParam(P0, Q.x0, Q.y0), t1 = t0 + Math.abs(PM.sweepOf(Q));
        if (t1 > sw + 1e-6 / Math.max(r, 1e-9)) continue;
        iv.push([t0, t1]); geo = Math.max(geo, Math.hypot(p[1] - q[1], p[2] - q[2]), Math.abs(p[3] - q[3]));
      }
      iv.sort((u, v) => u[0] - v[0]);
      let cover = 0, end = -Infinity;
      for (const [u, v] of iv) if (v > end) { cover += v - Math.max(u, end); end = v; }
      worst = Math.max(worst, iv.length ? Math.max(geo, Math.abs(cover - sw) * r) : best);
    }
    return { worst, arcs: A.length, against: Bs.length };
  }

  return { dropOffBoard, objBB, fromGerber, fromOdb, fromPads, textObjs, toGerber, toOdb, odbSymbol, odbObjs, gerberObjs, fracture, flatObjs, expand, moveObj, shapeObjs, arcsOf, arcError, profileOf, odbFont, newBoard, polyLoop, circleLoop };
});
