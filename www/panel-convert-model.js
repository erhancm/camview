/* CAMView — route C board model: objects, transforms, pad shapes.
 *
 * Part of panel-convert.js, split out by topic: panel-convert.js re-exports the public API.
 * Loaded as a classic script (window.PanelConvertModel) and via require() in Node. */
(function (root, factory) {
  const req = n => (typeof require === 'function' ? require(n) : null);
  const api = factory(root.PanelMill || req('./panel-mill.js'));
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PanelConvertModel = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (PM) {
  'use strict';

  const MM = 25.4, TAU = Math.PI * 2, EPS = 1e-9;
  const num = v => { const s = (Math.round(v * 1e6) / 1e6).toFixed(6).replace(/\.?0+$/, ''); return s === '-0' ? '0' : s; };
  const ci = v => { const n = Math.round(v * 1e6); return n === 0 ? 0 : n; };
  const um = v => num(v * 1000); // ODB symbol sizes: microns
  const nowIso = () => new Date().toISOString().replace(/\.\d+Z$/, '+00:00');
  const norm360 = a => { a = a % 360; if (a < 0) a += 360; return Math.abs(a - 360) < 1e-9 ? 0 : a; };

  // ---------- the model ----------
  // B = { name, layers: [L], drills: [Dr], profile: [{ outer, holes }] | null, notes: [], skipped: [[name, why]], docs: [{ name, objs }] }
  // docs: the manufacturer's notes for one board (PanelExport.isMfrInfo), carried beside the panel, never panelized
  // L = { name, kind: copper|mask|paste|silk, side: top|bottom|inner, order (copper: 1..n), objs }
  // Dr = { plated, holes: [{ x, y, d, net }], slots: [{ x0, y0, x, y, d }], routs: [{ d, pts: [x0, y0, …] }] }
  // objs: { t: 'pad', x, y, ap, rot (deg, counter-clockwise), neg, net, fn }
  //       { t: 'ln', x0, y0, x, y, w, sq, neg, net } | { t: 'arc', x0, y0, x, y, cx, cy, cw, w, neg, net }
  //       { t: 'surf', islands: [{ outer: loop, holes: [loop] }], neg, net }   loop: [{ k: 'ln'|'arc', x0, y0, x, y, cx, cy, cw }]
  // ap: { s: 'c', d, hole } | { s: 'r', w, h, hole } | { s: 'o', w, h, hole } | { s: 'rr', w, h, r } | { s: 'ch', w, h, c }
  //     | { s: 'di', w, h } | { s: 'p', d, n, a, hole } (regular polygon, a: first vertex angle) | { s: 'g', objs, name } (a group, local mm)
  const newBoard = name => ({ name: name || 'board', layers: [], drills: [], profile: null, notes: [], skipped: [], docs: [] });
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

  return {
    EPS, MM, TAU, ci, circleLoop, closeLoop, dropOffBoard, expand, flatObjs, lnP, moveObj, newBoard, norm360,
    noteOnce, nowIso, num, objBB, polyLoop, shapeObjs, shapePts, um
  };
});
