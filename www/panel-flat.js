/* CAMView — the panel as one design, for the 3D view (P8).
 *
 * flatten(model, P, opts) returns a model in the source's own units with the
 * items the 3D view draws: every object of the design once per copy (turned
 * and moved by the copy's transform), the panel's outline, its drill holes
 * (tooling holes, mouse bites), fiducials and rail texts, the V-scores as
 * grooves, and a V-cut panel's router slots as cutter centre lines with the
 * bit's radius (the 3D view cuts them out of the panel). Layers are shared
 * with the source model, so the layer list drives the panel as it drives the
 * board.
 *
 * Copies of nets and parts are named as the exports name them (Board_3-GND,
 * Board_3-R12). Each copied object keeps `src` (the source object) and `copy`
 * (0-based), so a selection in the source maps onto one copy (selection()).
 *
 * Pure data in / data out: no DOM. Loaded as a classic script
 * (window.PanelFlat) and via require() in the Node tests.
 */
(function (root, factory) {
  const req = n => (typeof require === 'function' ? require(n) : null);
  const api = factory(root.Panel || req('./panel.js'), root.PanelMill || req('./panel-mill.js'), root.Board3DData || req('./board3d-data.js'));
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PanelFlat = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Panel, PM, D3) {
  'use strict';

  const ap = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  function mapPts(m, p) {
    const o = new Array(p.length);
    for (let i = 0; i + 1 < p.length; i += 2) { o[i] = m[0] * p[i] + m[2] * p[i + 1] + m[4]; o[i + 1] = m[1] * p[i] + m[3] * p[i + 1] + m[5]; }
    return o;
  }
  function mapBB(m, b) {
    const p = [ap(m, b[0], b[1]), ap(m, b[2], b[1]), ap(m, b[0], b[3]), ap(m, b[2], b[3])];
    return [Math.min(p[0][0], p[1][0], p[2][0], p[3][0]), Math.min(p[0][1], p[1][1], p[2][1], p[3][1]), Math.max(p[0][0], p[1][0], p[2][0], p[3][0]), Math.max(p[0][1], p[1][1], p[2][1], p[3][1])];
  }
  // A ∘ B: first B, then A
  const mul = (A, B) => [A[0] * B[0] + A[2] * B[1], A[1] * B[0] + A[3] * B[1], A[0] * B[2] + A[2] * B[3], A[1] * B[2] + A[3] * B[3], A[0] * B[4] + A[2] * B[5] + A[4], A[1] * B[4] + A[3] * B[5] + A[5]];
  // axis-parallel rectangles [x0, y0, x1, y1, …] stay axis-parallel under the copies' right-angle turns
  function mapRects(m, R) {
    const o = new Array(R.length);
    for (let k = 0; k + 3 < R.length; k += 4) { const b = mapBB(m, [R[k], R[k + 1], R[k + 2], R[k + 3]]); o[k] = b[0]; o[k + 1] = b[1]; o[k + 2] = b[2]; o[k + 3] = b[3]; }
    return o;
  }
  function ringsBB(rings) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const r of rings) if (r) for (let i = 0; i + 1 < r.length; i += 2) { const x = r[i], y = r[i + 1]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    return [x0, y0, x1, y1];
  }
  const netName = (n, i) => 'Board_' + (i + 1) + '-' + n;
  const partName = netName;

  // Each copy's board geometry: a mixed panel's members have their own outlines.
  function geomFor(P, b, board, memo) {
    let gd = board;
    if (P.memberBoards && b && b.member != null && P.memberBoards[b.member]) gd = P.memberBoards[b.member];
    else if (P.members && board && b && b.member != null) { const d = board[P.members[b.member].design]; if (d) gd = d; }
    if (!gd) return Panel.boardGeom(P, board || null);
    if (!memo.has(gd)) memo.set(gd, Panel.boardGeom(P, gd));
    return memo.get(gd);
  }
  // A geometry's largest loop is its outline; the rest are cut-outs (or drilled circles).
  function geomParts(G) {
    const ring = G.loops.map(l => PM.sample(l, Math.PI / 36));
    const area = r => { let a = 0; for (let i = 0; i < r.length; i += 2) { const j = (i + 2) % r.length; a += r[i] * r[j + 1] - r[j] * r[i + 1]; } return Math.abs(a / 2); };
    let outer = 0;
    ring.forEach((r, i) => { if (area(r) > area(ring[outer])) outer = i; });
    return { ring, outer };
  }

  function copyItem(it, m, i) {
    const o = Object.assign({}, it);
    o.src = it; o.copy = i;
    if (it.pts) o.pts = mapPts(m, it.pts);
    if (it.holes) o.holes = it.holes.map(h => mapPts(m, h));
    if (it.rings) o.rings = it.rings.map(r => mapPts(m, r));
    if (it.t === 'circ') [o.cx, o.cy] = ap(m, it.cx, it.cy);
    if (it.m) o.m = mul(m, it.m);
    if (it.bb) o.bb = mapBB(m, it.bb);
    if (it.wx != null && it.wy != null) [o.wx, o.wy] = ap(m, it.wx, it.wy);
    if (it.net) o.net = netName(it.net, i);
    if (it.part) o.part = partName(it.part, i);
    if (it.islands) o.islands = it.islands.map(s => ({ net: s.net && netName(s.net, i), bb: s.bb && mapBB(m, s.bb), rects: s.rects ? mapRects(m, s.rects) : [] }));
    return o;
  }

  // The panel's own objects, in mm (panel frame): outline loops, holes,
  // fiducials (copper + soldermask opening per side) and rail text strokes.
  // opts.board: what panel.js's checks get from the board (outline polylines), for its cut-outs.
  function panelShapes(P, opts = {}) {
    const loops = [], holes = [], fids = [], texts = [];
    if (P.mill && P.mill.contour) {
      for (const l of P.mill.contour.loops) loops.push(PM.sample(l, Math.PI / 36));
    } else {
      loops.push([0, 0, P.w, 0, P.w, P.h, 0, P.h]);
      // the board's own cut-outs, in every copy: every edge loop but the largest
      const memo = new Map(), parts = new Map();
      for (const b of P.boards) {
        const G = geomFor(P, b, opts.board || null, memo);
        if (G.rect || G.loops.length <= 1) continue;
        let Q = parts.get(G);
        if (!Q) {
          const { ring, outer } = geomParts(G);
          // a round cut-out that is drilled is a hole of its own, not an outline loop
          const drilled = G.loops.map(l => Panel.loopDrilled(P, l));
          Q = { ring, outer, drilled };
          parts.set(G, Q);
        }
        Q.ring.forEach((r, i) => { if (i !== Q.outer && !Q.drilled[i]) loops.push(mapPts(b.m, r)); });
      }
    }
    if (P.mill) for (const b of P.mill.bites) holes.push({ x: b.x, y: b.y, d: b.d, plated: false });
    for (const h of P.holes || []) holes.push({ x: h.x, y: h.y, d: h.d, plated: !!h.plated });
    const K = P.marks;
    if (K) {
      const M = K.params;
      for (const t of K.tools) holes.push({ x: t.x, y: t.y, d: M.tool.d, plated: !!M.tool.plated });
      for (const f of K.fids) fids.push({ x: f.x, y: f.y, side: f.side, d: M.fid.d, mask: M.fid.mask });
      for (const t of K.texts) {
        if (t.missing) continue;
        const st = Panel.textStrokes(t, P, opts.sourceName || '');
        for (const l of st.lines) texts.push({ side: t.side, w: st.w, pts: l });
      }
    }
    const grooves = (P.vscores || []).filter(v => !v.off).map(v => {
      const len = v.axis === 'x' ? P.h : P.w;
      return { axis: v.axis, at: v.at, from: Math.max(0, v.from), to: Math.min(len, v.to) };
    }).filter(g => g.to > g.from);
    // V-cut router slots: the cutter's centre lines, the default radius and
    // one radius per path (sections can use different bits); the 3D view cuts them out
    const rq = P.routes ? P.routes.slots.filter(q => !q.off && q.pts.length >= 4) : [];
    const routes = P.routes
      ? { r: P.routes.params.bit / 2, paths: rq.map(q => q.pts), radii: rq.map(q => (Number(q.bit) || P.routes.params.bit) / 2) }
      : { r: 0, paths: [], radii: [] };
    const balance = P.balance && P.balance.on ? P.balance.features.slice() : [];
    return { loops, holes, fids, texts, grooves, routes, balance };
  }

  // The panel's PCB material for the 3D view, in model units: a V-cut panel is
  // one sheet of laminate, so the whole panel is material. The router slots cut
  // their channels out of it and the drills cut the holes; whatever the bit
  // cannot reach — a strip left in a gap wider than the bit, the tab a routed
  // edge leaves beside a V-score, the piece that stays joined at the panel edge
  // — is still laminate and must still be drawn.
  //
  // The earlier model here was the copies' outlines plus the rails and the web
  // between the copies. That is the *intended* shape, not the milled one: it
  // had no surface anywhere else, so every leftover stood outside it and the
  // 3D view, which hides what is outside, simply did not draw it. The preview
  // then showed a clean separation the router never makes (the 2D view, which
  // draws the bit's actual sweep, kept showing the leftover), and the 3D lost
  // the one thing it is there for: checking what the toolpath leaves behind.
  //
  // A board cut-out stays a hole: those come from the panel outline's own
  // loops (see panelShapes) and solidRegions fills them in as holes.
  function panelSolid(P, opts = {}) {
    const k = opts.k || 1;
    return { rings: [], rects: [[0, 0, P.w / k, P.h / k]] };
  }

  // The board copies' outer outlines and the rails, as the 3D view's seeds:
  // the panel material a router leaves standing is kept when it reaches one of
  // these, and dropped when the toolpath cut it loose (a sliver in a channel or
  // beside the panel edge is not part of the panel). A board cut-out is filled:
  // its own edge is PCB.
  function panelBoards(P, opts = {}) {
    const k = opts.k || 1;
    const out = [];
    const memo = new Map(), outerOf = new Map();
    for (const bd of P.boards) {
      const G = geomFor(P, bd, opts.board || null, memo);
      let outer = outerOf.get(G);
      if (!outer) {
        const rings = G.loops.map(l => PM.sample(l, Math.PI / 36));
        const bbs = rings.map(r => ringsBB([r]));
        const e = 1e-6;
        outer = rings.filter((r, i) => {
          let depth = 0;
          for (let j = 0; j < rings.length; j++) {
            if (j === i) continue;
            const b = bbs[j];
            if (b[0] <= bbs[i][0] + e && b[1] <= bbs[i][1] + e && b[2] >= bbs[i][2] - e && b[3] >= bbs[i][3] - e
              && (b[0] < bbs[i][0] - e || b[1] < bbs[i][1] - e || b[2] > bbs[i][2] + e || b[3] > bbs[i][3] + e)) depth++;
          }
          return depth % 2 === 0;
        });
        outerOf.set(G, outer);
      }
      for (const r of outer) {
        const p = mapPts(bd.m, r);
        for (let i = 0; i < p.length; i++) p[i] /= k;
        out.push(p);
      }
    }
    const rects = P.rails.map(r => [r[0] / k, r[1] / k, r[2] / k, r[3] / k]);
    return { rings: out, rects };
  }

  // The panel's own drawing objects: outline loops, holes, fiducials, rail
  // texts and copper balancing, in model units (u converts mm to them).
  function addPanelItems(add, S, sides, silk, u) {
    for (const l of S.loops) add({ t: 'poly', L: 'BOARD', pts: l.map(u), closed: true, w: 0, cls: 'board', panel: true, bb: ringsBB([l.map(u)]) });
    for (const h of S.holes) add({ t: 'circ', L: 'DRILL', cx: u(h.x), cy: u(h.y), r: u(h.d / 2), plated: h.plated, cls: 'drill', panel: true, bb: [u(h.x - h.d / 2), u(h.y - h.d / 2), u(h.x + h.d / 2), u(h.y + h.d / 2)] });
    for (const f of S.fids) {
      const s = sides[f.side] || {};
      if (s.copper != null) add({ t: 'circ', L: s.copper, cx: u(f.x), cy: u(f.y), r: u(f.d / 2), fill: true, w: 0, cls: 'pad', ot: 'pad', panel: true, bb: [u(f.x - f.d / 2), u(f.y - f.d / 2), u(f.x + f.d / 2), u(f.y + f.d / 2)] });
      if (s.mask && s.mask.length) add({ t: 'circ', L: s.mask[0], cx: u(f.x), cy: u(f.y), r: u(f.mask / 2), fill: true, w: 0, cls: 'pad', ot: 'pad', panel: true, bb: [u(f.x - f.mask / 2), u(f.y - f.mask / 2), u(f.x + f.mask / 2), u(f.y + f.mask / 2)] });
    }
    for (const t of S.texts) {
      const L = silk[t.side];
      if (L == null) continue;
      const pts = t.pts.map(u);
      add({ t: 'poly', L, pts, w: u(t.w), cls: 'text', panel: true, bb: ringsBB([pts]) });
    }
    // copper balancing / thieving: the panel's own copper on the outer layers
    // (inner ones have no single layer in the 3D view's side map)
    for (const f of S.balance) {
      const s = sides[f.side] || {};
      if (f.side === 'inner' || s.copper == null) continue;
      if (f.shape === 'dot') add({ t: 'circ', L: s.copper, cx: u(f.x), cy: u(f.y), r: u(f.size / 2), fill: true, w: 0, cls: 'pad', ot: 'pad', panel: true, bb: [u(f.x - f.size / 2), u(f.y - f.size / 2), u(f.x + f.size / 2), u(f.y + f.size / 2)] });
      else if (f.w != null) { const pts = f.pts.map(u); add({ t: 'poly', L: s.copper, pts, w: u(f.w), cls: 'pad', ot: 'pad', panel: true, bb: ringsBB([pts]) }); }
      else { const pts = f.pts.map(u); add({ t: 'poly', L: s.copper, pts, fill: true, closed: true, w: 0, cls: 'pad', ot: 'pad', panel: true, bb: ringsBB([pts]) }); }
    }
  }

  // A copy's *paint* (copper, soldermask, silkscreen, paste) is cut at the
  // board's own edge, not at its box. On a V-cut panel the cut line is the box
  // because that is where the score runs; but where the outline steps inside the
  // box (a notch, a rounded corner) the box is not an edge of anything: that
  // strip is panel material the router takes away. Painting a copy up to the box
  // there leaves specks of copper and silkscreen standing on the leftover strip
  // and in the routed channel — pieces attached to no board, which the operator
  // would never see on a real panel. Null when the box is the edge (a
  // rectangular board), which is the usual case.
  function paintCut(P, board, k) {
    if (!P.settings || P.settings.method !== 'vcut') return null;
    const G = Panel.boardGeom(P, board || null);
    if (G.rect) return null;
    // arcs as chords of at most 1°: inside a 50 mm radius by under 2 µm
    const loops = G.loops.map(l => PM.sample(l, Math.PI / 180)).filter(p => p.length >= 6);
    if (!loops.length) return null;
    const b = P.srcBB, tol = 0.05;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of loops) for (let i = 0; i + 1 < p.length; i += 2) {
      x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]);
      y0 = Math.min(y0, p[i + 1]); y1 = Math.max(y1, p[i + 1]);
    }
    // the loops have to make up the whole board, or the box stands in for them
    if (Math.abs(x0 - b[0]) > tol || Math.abs(y0 - b[1]) > tol || Math.abs(x1 - b[2]) > tol || Math.abs(y1 - b[3]) > tol) return null;
    return loops.map(p => p.map(v => v / k));
  }

  // ---- mixed members: several designs in one panel ------------------------
  // Each member design keeps its own layer numbers. For the 3D view and STEP
  // export they are folded into one layer set by role (outer copper, mask,
  // silkscreen …), so every copy's objects are painted by the shared model.
  const unitsMM = u => u === 1 ? 1 : u === 2 ? 25.4 : u === 3 ? 0.0254 :
    typeof u === 'string' ? (/^mm$/i.test(u) ? 1 : /^(in|inch|inches)$/i.test(u) ? 25.4 : /^(mil|mils)$/i.test(u) ? 0.0254 : 1) : (u == null ? 1 : 0.0254);

  function layerRoles(M) {
    const layers = M.layers || {}, map = new Map(), rl = new Map();
    const top = D3.sideLayers(M, 'top'), bot = D3.sideLayers(M, 'bottom');
    const cu = Object.values(layers).filter(l => l.copper && !l.pseudo).sort((a, b) => (Number(a.num) || 0) - (Number(b.num) || 0));
    const topL = cu.length ? String(top.copper != null ? top.copper : (cu.find(l => l.side === 'top') || cu[0]).num) : null;
    const botL = cu.length > 1 ? String(bot.copper != null ? bot.copper : (cu.find(l => l.side === 'bottom') || cu[cu.length - 1]).num) : null;
    const inner = cu.filter(l => { const L = String(l.num); return L !== topL && L !== botL; });
    const has = (arr, L) => (arr || []).some(n => String(n) === L);
    for (const l of Object.values(layers)) {
      if (l.pseudo) continue;
      const L = String(l.num);
      let role;
      if (l.copper) {
        if (L === topL) role = 'copper:top';
        else if (L === botL) role = 'copper:bottom';
        else role = 'copper:inner:' + Math.max(0, inner.findIndex(q => String(q.num) === L));
      } else if (has(top.mask, L)) role = 'mask:top';
      else if (has(bot.mask, L)) role = 'mask:bottom';
      else if (has(top.silk, L)) role = 'silk:top';
      else if (has(bot.silk, L)) role = 'silk:bottom';
      else role = (l.type || 'doc') + ':' + (l.side || 'top');
      map.set(L, role);
      if (!rl.has(role)) rl.set(role, L);
    }
    return { map, rl, top, bot, cu };
  }

  const roleName = role => role === 'copper:top' ? 'Top copper' : role === 'copper:bottom' ? 'Bottom copper'
    : role.indexOf('copper:inner:') === 0 ? 'Inner copper ' + (+role.slice(13) + 1) : role;

  function canonicalLayers(designs) {
    const entries = Object.entries(designs).filter(([, M]) => M);
    const primary = designs.primary || (entries[0] && entries[0][1]);
    const tables = new Map(entries.map(([, M]) => [M, layerRoles(M)]));
    const pt = tables.get(primary);
    let maxC = 1;
    for (const [, M] of entries) maxC = Math.max(maxC, tables.get(M).cu.length);
    let maxNum = 0;
    for (const [, M] of entries) for (const l of Object.values(M.layers || {})) if (typeof l.num === 'number' && l.num > maxNum) maxNum = l.num;
    let next = Math.max(101, maxNum + 1);
    const roleNum = new Map(), layers = {};
    const findLayer = role => {
      if (pt && pt.rl.has(role)) return primary.layers[pt.rl.get(role)];
      for (const [, M] of entries) { const t = tables.get(M); if (t.rl.has(role)) return M.layers[t.rl.get(role)]; }
      return null;
    };
    const putRole = (role, num, over, visDefault) => {
      const src = findLayer(role), ps = pt && pt.rl.has(role) ? primary.layers[pt.rl.get(role)] : null;
      const o = Object.assign({}, src || {}, over || {}, { num });
      if (ps) { if (ps.vis !== undefined) o.vis = ps.vis; else o.vis = visDefault; if (ps.color != null) o.color = ps.color; }
      else o.vis = visDefault;
      if (o.name == null) o.name = roleName(role);
      roleNum.set(role, num);
      layers[num] = o;
    };
    if (entries.some(([, M]) => tables.get(M).cu.length > 0)) {
      putRole('copper:top', 1, { copper: true, side: 'top', type: 'ROUTING' }, true);
      if (maxC > 1) putRole('copper:bottom', maxC, { copper: true, side: 'bottom', type: 'ROUTING' }, true);
      for (let i = 0; i < maxC - 2; i++) putRole('copper:inner:' + i, 2 + i, { copper: true, side: 'inner', type: 'ROUTING' }, true);
    }
    const addRoles = (t, M) => {
      for (const role of t.rl.keys()) {
        if (roleNum.has(role)) continue;
        let num = next++;
        if (M === primary) { const src = primary.layers[t.rl.get(role)]; if (typeof src.num === 'number' && !(src.num in layers)) num = src.num; }
        const vis = /^(mask|silk):/.test(role);
        putRole(role, num, role.indexOf('copper:') === 0 ? { copper: true } : { copper: false }, vis);
      }
    };
    if (pt) addRoles(pt, primary);
    for (const [, M] of entries) addRoles(tables.get(M), M);
    const addPseudo = M => {
      for (const l of Object.values(M.layers || {})) if (l.pseudo && !(String(l.num) in layers)) layers[l.num] = Object.assign({}, l);
    };
    addPseudo(primary);
    for (const [, M] of entries) addPseudo(M);
    if (!layers.BOARD) layers.BOARD = { num: 'BOARD', name: 'Board outline', pseudo: true };
    if (!layers.DRILL) layers.DRILL = { num: 'DRILL', name: 'Drill holes', pseudo: true };
    const maps = new Map();
    for (const [, M] of entries) {
      const t = tables.get(M), mp = new Map();
      for (const [L, role] of t.map) mp.set(L, roleNum.get(role));
      for (const l of Object.values(M.layers || {})) if (l.pseudo) mp.set(String(l.num), l.num);
      maps.set(M, mp);
    }
    return { layers, maxC, maps };
  }

  // designs: { [id]: model } (one includes 'primary'), P: Panel.layout with settings.members.
  // Flattens every member copy into one model already in panel coordinates.
  function flattenMixed(designs, P, opts = {}) {
    const primary = designs.primary || Object.values(designs).find(Boolean);
    const k = opts.k || unitsMM(primary && primary.units), u = v => v / k;
    const C = canonicalLayers(designs);
    const insts = [], copyInfo = [], maps = [];
    const items = [], byLayer = {}, parts = {};
    let dropped = 0;
    const add = it => { items.push(it); (byLayer[it.L] || (byLayer[it.L] = [])).push(it); };
    const seen = new Set();
    P.boards.forEach((b, i) => {
      const M = designs[b.design];
      if (!M) return;
      const kd = unitsMM(M.units), sc = kd / k;
      const m = [b.m[0] * sc, b.m[1] * sc, b.m[2] * sc, b.m[3] * sc, b.m[4] / k, b.m[5] / k];
      insts.push(m); maps[i] = new Map();
      const mem = P.members && P.members[b.member], bd = P.memberBoards && P.memberBoards[b.member];
      const bbmm = (bd && bd.bb) || (mem && mem.bb) || null;
      const sb = (bbmm && bbmm.length === 4 ? bbmm.map(v => v / kd) : (M.bb ? M.bb.slice() : null));
      const eps = sb ? Math.max(1e-9, Math.hypot(sb[2] - sb[0], sb[3] - sb[1]) * 1e-6) : 0;
      const off = bb => !opts.keepOffBoard && !!bb && !!sb && (bb[2] < sb[0] - eps || bb[0] > sb[2] + eps || bb[3] < sb[1] - eps || bb[1] > sb[3] + eps);
      copyInfo.push({ m, model: M, design: b.design, bb: sb || M.bb, kd });
      const mp = maps[i], cmap = C.maps.get(M) || new Map();
      const first = !seen.has(b.design);
      seen.add(b.design);
      for (const [L, list] of Object.entries(M.byLayer || {})) {
        if (L === 'BOARD') continue;
        for (const it of list) {
          let cL = cmap.get(String(it.L));
          if (cL == null) { if (it.L === 'BOARD' || it.L === 'DRILL') cL = it.L; else continue; }
          if (off(it.bb)) { if (first) dropped++; continue; }
          const c = copyItem(it, m, i);
          c.L = cL;
          mp.set(it, c);
          add(c);
        }
      }
      for (const p of Object.values(M.parts || {})) {
        const ref = partName(p.ref, i);
        const [x, y] = Number.isFinite(p.x) && Number.isFinite(p.y) ? ap(m, p.x, p.y) : [p.x, p.y];
        parts[ref] = Object.assign({}, p, { ref, label: p.label || p.ref, x, y, bb: p.bb && mapBB(m, p.bb), items: (p.items || []).map(it => mp.get(it)).filter(Boolean), pins: [], src: p, copy: i });
      }
    });
    // what the 3D view draws of the panel as a surface: its own layers
    const tmp = { layers: C.layers, byLayer, maxLayer: C.maxC, odb: null };
    const sides = {}, silk = {};
    for (const side of ['top', 'bottom']) {
      const i = D3.sideLayers(tmp, side);
      sides[side] = { copper: i.copper, mask: i.mask };
      silk[side] = i.silk.length ? i.silk[0] : null;
    }
    const o2 = Object.assign({}, opts, { k });
    const S = panelShapes(P, o2);
    addPanelItems(add, S, sides, silk, u);
    const v = P.vscores ? Panel.vcutParams(P) : null;
    const bb = [0, 0, u(P.w), u(P.h)];
    const sb0 = P.members && P.members[0] && P.members[0].bb ? P.members[0].bb.map(u) : (primary && primary.bb ? primary.bb.slice() : bb);
    const flat = Object.assign({}, primary, {
      units: primary.units, unit: primary.unit,
      items, byLayer, parts, nets: {}, pinNet: {}, odb: null,
      layers: C.layers, maxLayer: C.maxC,
      bb, allBB: bb.slice(),
      panel: { copies: insts.length, insts, srcBB: sb0, keepOffBoard: !!opts.keepOffBoard, instanced: false, dropped,
        grooves: S.grooves.map(g => ({ axis: g.axis, at: u(g.at), from: u(g.from), to: u(g.to) })),
        routes: { r: u(S.routes.r), paths: S.routes.paths.map(p => p.map(u)), radii: S.routes.radii.map(u) },
        angle: v ? v.angle : 90, web: v ? v.web : 0,
        solid: P.settings && P.settings.method === 'vcut' ? panelSolid(P, o2) : null,
        boards: P.settings && P.settings.method === 'vcut' ? panelBoards(P, o2) : null,
        clip: P.cut ? P.cut.map(r => r.map(u)) : null,
        paint: null, mixed: true },
    });
    Object.defineProperty(flat, 'copyMaps', { value: maps, enumerable: false });
    Object.defineProperty(flat, '_mixed', { value: true, enumerable: false });
    Object.defineProperty(flat, '_copyInfo', { value: copyInfo, enumerable: false });
    return flat;
  }

  // opts: { k: mm per model unit, keepOffBoard (route B: the board step is repeated whole),
  //   instanced (only the drill layer is copied: a viewer draws the board per copy, see board3d.js eachModel), sides: { top: { copper, mask: [] }, bottom: … }
  //   (Board3DData.sideLayers), silk: { top, bottom } (layer numbers or null),
  //   board, sourceName }
  function flatten(M, P, opts) {
    const k = opts.k || 1, u = v => v / k;
    const insts = P.boards.map(b => [b.m[0], b.m[1], b.m[2], b.m[3], b.m[4] / k, b.m[5] / k]);
    // objects wholly outside the board's box are left out of every copy, as in the exports
    const sb = P.srcBB.map(u), eps = Math.max(1e-9, Math.hypot(sb[2] - sb[0], sb[3] - sb[1]) * 1e-6);
    const off = b => !opts.keepOffBoard && !!b && (b[2] < sb[0] - eps || b[0] > sb[2] + eps || b[3] < sb[1] - eps || b[1] > sb[3] + eps);
    const byLayer0 = M.byLayer || M.items.reduce((o, it) => ((o[it.L] || (o[it.L] = [])).push(it), o), {});
    const maps = insts.map(() => new Map());
    const items = [], byLayer = {};
    let dropped = 0;
    const add = it => { items.push(it); (byLayer[it.L] || (byLayer[it.L] = [])).push(it); };
    for (const [L, list] of Object.entries(byLayer0)) {
      if (L === 'BOARD') continue;
      // instanced: the 3D view draws the board once per copy itself; only the drill holes are real geometry
      if (opts.instanced && L !== 'DRILL') continue;
      // copy by copy, each in the source's order: a clear object erases only within its copy
      insts.forEach((m, i) => {
        for (const it of list) {
          if (off(it.bb)) { if (i === 0) dropped++; continue; }
          const c = copyItem(it, m, i);
          maps[i].set(it, c);
          add(c);
        }
      });
    }
    let odb = null;
    if (M.odb && M.odb.layers && !opts.instanced) {
      odb = Object.assign({}, M.odb, { layers: {} });
      for (const [L, ol] of Object.entries(M.odb.layers)) {
        if (!ol || !ol.ops) { odb.layers[L] = ol; continue; }
        const ops = [];
        insts.forEach((m, i) => {
          for (const op of ol.ops) {
            if (off(op.bb || ringsBB(op.rings || [op.pts]))) continue;
            const c = copyItem(op, m, i);
            maps[i].set(op, c);
            ops.push(c);
          }
        });
        odb.layers[L] = Object.assign({}, ol, { ops });
      }
    }
    const parts = {};
    for (const p of opts.instanced ? [] : Object.values(M.parts || {})) {
      insts.forEach((m, i) => {
        const ref = partName(p.ref, i);
        const [x, y] = Number.isFinite(p.x) && Number.isFinite(p.y) ? ap(m, p.x, p.y) : [p.x, p.y];
        parts[ref] = Object.assign({}, p, { ref, label: p.label || p.ref, x, y, bb: p.bb && mapBB(m, p.bb), items: (p.items || []).map(it => maps[i].get(it)).filter(Boolean), pins: [], src: p, copy: i });
      });
    }

    // the panel's own objects
    const S = panelShapes(P, opts);
    const sides = opts.sides || {}, silk = opts.silk || {};
    addPanelItems(add, S, sides, silk, u);

    const v = P.vscores ? Panel.vcutParams(P) : null;
    const bb = [0, 0, u(P.w), u(P.h)];
    const flat = Object.assign({}, M, {
      items, byLayer, parts, nets: {}, pinNet: {}, odb, bb, allBB: bb.slice(),
      panel: { copies: insts.length, insts, srcBB: sb, keepOffBoard: !!opts.keepOffBoard, instanced: !!opts.instanced, dropped, grooves: S.grooves.map(g => ({ axis: g.axis, at: u(g.at), from: u(g.from), to: u(g.to) })), routes: { r: u(S.routes.r), paths: S.routes.paths.map(p => p.map(u)), radii: S.routes.radii.map(u) }, angle: v ? v.angle : 90, web: v ? v.web : 0,
        solid: P.settings && P.settings.method === 'vcut' ? panelSolid(P, opts) : null,
        // the board copies themselves, for the 3D view to tell panel material
        // from the pieces the toolpath cuts loose (strayMask)
        boards: P.settings && P.settings.method === 'vcut' ? panelBoards(P, opts) : null,
        // the cut line in the board's own frame (model units): a copy's image
        // (copper, mask, silk) stops there instead of running onto its neighbour
        clip: P.cut ? P.cut.map(r => r.map(u)) : null,
        // where the paint has to stop in the 3D view when the cut line is the
        // box but the board's edge is not (see paintCut): null when they agree
        paint: paintCut(P, opts.board || null, k) },
    });
    Object.defineProperty(flat, 'copyMaps', { value: maps, enumerable: false });
    return flat;
  }

  // A selection in the source design (items, part, nets) as it lies in copy i of the flat model.
  function selection(flat, i, sel) {
    const map = flat.copyMaps[i] || new Map();
    return {
      item: sel.item ? map.get(sel.item) || null : null,
      part: sel.part ? partName(sel.part, i) : null,
      nets: new Set([...(sel.nets || [])].map(n => netName(n, i))),
    };
  }
  // The copy under a point of the flat model and the point in the source's frame
  // (bb: the source board's box, model units; pad: slack around it).
  function locate(flat, bb, x, y, pad = 0) {
    const info = flat._copyInfo;
    if (info) {
      for (let i = 0; i < info.length; i++) {
        const c = info[i];
        if (!c.m || !c.bb) continue;
        const [sx, sy] = ap(Panel.invert(c.m), x, y);
        if (sx >= c.bb[0] - pad && sx <= c.bb[2] + pad && sy >= c.bb[1] - pad && sy <= c.bb[3] + pad) return { i, x: sx, y: sy, design: c.design, model: c.model };
      }
      return null;
    }
    const ins = flat.panel.insts;
    for (let i = 0; i < ins.length; i++) {
      const [sx, sy] = ap(Panel.invert(ins[i]), x, y);
      if (sx >= bb[0] - pad && sx <= bb[2] + pad && sy >= bb[1] - pad && sy <= bb[3] + pad) return { i, x: sx, y: sy };
    }
    return null;
  }

  return { flatten, flattenMixed, panelShapes, panelSolid, selection, locate, netName, partName, mapBB };
});
