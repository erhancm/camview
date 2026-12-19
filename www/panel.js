/* CAMView — panel layout (panelization).
 *
 * A panel is a description: where copies of the source board sit, and the
 * frame around them. It never modifies the board. Everything here is in mm,
 * with the panel's lower-left corner at (0, 0) and y up, like the board data.
 *
 * Pure data in / data out: no DOM. Loaded as a classic script (window.Panel)
 * and via require() in the Node tests.
 */
(function (root, factory) {
  const req = n => (typeof require === 'function' ? require(n) : null);
  const api = factory(
    root.PanelProfiles || req('./panel-profiles.js'),
    root.PanelMill || req('./panel-mill.js'),
    root.PanelGeom || req('./panel-geom.js'),
    root.PanelVcut || req('./panel-vcut.js'),
    root.PanelTabs || req('./panel-tabs.js'),
    root.PanelRoute || req('./panel-route.js'),
    root.PanelMarks || req('./panel-marks.js'),
    root.PanelBalance || req('./panel-balance.js'),
    root.PanelMembers || req('./panel-members.js'),
    root.PanelAuto || req('./panel-auto.js')
  );
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Panel = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (PP, PM, PanelGeom, PanelVcut, PanelTabs, PanelRoute, PanelMarks, PanelBalance, PanelMembers, PanelAuto) {
  'use strict';
  const {
    FID_SIDES, FRAMES, METHODS, PATTERNS, ROTATIONS, apply, carry, circleKey, circleOfLoop, copySide,
    defaults, detectCircles, detectEdgeHoles, edgeOtherHalfSafe, editTurn, effective, fitCircle, GRID_MAX, gridShape, hitKey, MAX_COPIES,
    invert, loopDrilled, mapBB, normalize, outlineLoops, pruneMembers, rotOf, sameCircle, transformOf
  } = PanelGeom;
  const { EPS, fmt, outlineSides, scoreTargets, vcutDrc, vcutParams, vscores } = PanelVcut;
  const { boardGeom, copyHits, editTab, millContour, millParams, millTabs } = PanelTabs;
  const {
    addRoute, editRoute, editSectionBit, offsetPath, routParams, routeSection, scoreGive, sectionGapLen,
    sectionRuns, vcutRoutes
  } = PanelRoute;
  const {
    FACES, GLYPH, editMark, expandText, findFiducials, markParams, marks, marksDrc, moveMark, symmetric,
    textStrokes, textWidth
  } = PanelMarks;

  // Resolve one member's geometry: array of bboxes/boards by index, a map
  // keyed by design id, or a single value shared by every member.
  function pickGeom(g, i, design) {
    if (!g) return undefined;
    if (Array.isArray(g)) return typeof g[0] === 'number' ? g : g[i];
    if (typeof g === 'object' && design && Object.prototype.hasOwnProperty.call(g, design)) return g[design];
    return g;
  }

  // Multi-board layout (settings.members): each member holds its own design,
  // copies (near-square grid), rotation and optional block position. Auto
  // members flow left to right, bottom-aligned; the panel outline wraps all
  // placed boxes plus the rails and gaps. Panel marks (fiducials, tooling
  // holes, texts) and the geometry checks cover every placed copy through a
  // per-design geometry map; milling tabs and V-cut router slots follow the
  // placed boxes. Mixed-member exports come later.
  function layoutMembers(bb, s, board, rules, e, opts) {
    const gapX = e.gapX, gapY = e.gapY, place = [], errors = [];
    let cursor = 0, minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const memberBoards = [];
    s.members.forEach((m, i) => {
      const b = pickGeom(bb, i, m.design);
      const bd = pickGeom(board, i, m.design);
      if (!Array.isArray(b) || b.length !== 4 || !b.every(Number.isFinite) || b[2] <= b[0] || b[3] <= b[1]) {
        errors.push({ level: 'error', text: `Member ${m.id} (${m.design}): no board outline available, skipped.` });
        return;
      }
      const blk = PanelAuto.memberBlock(b, m.copies, m.rot, gapX, gapY);
      const { bw, bh, fw, fh, cols, rows, w, h } = blk;
      const x = m.at ? m.at.x : cursor, y = m.at ? m.at.y : 0;
      cursor = Math.max(cursor, x + w + gapX);
      place.push({ m, bd, b: b.slice(), bw, bh, fw, fh, cols, rows, w, h, x, y });
      minX = Math.min(minX, x); maxX = Math.max(maxX, x + w);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y + h);
    });
    if (!place.length) { minX = maxX = minY = maxY = 0; }
    const sx = -minX, sy = -minY, contentW = maxX - minX, contentH = maxY - minY;
    const ox = e.rail.l + (e.rail.l ? e.railGap : 0), oy = e.rail.b + (e.rail.b ? e.railGap : 0);
    const w = ox + contentW + (e.rail.r ? e.railGap : 0) + e.rail.r;
    const h = oy + contentH + (e.rail.t ? e.railGap : 0) + e.rail.t;
    const boards = [], members = [];
    for (const pl of place) {
      const mi = members.length, bx = pl.x + sx + ox, by = pl.y + sy + oy, first = boards.length;
      memberBoards.push(pl.bd || null);
      for (let r = 0; r < pl.rows; r++) for (let c = 0; c < pl.cols; c++) {
        if (r * pl.cols + c >= pl.m.copies) continue;
        const x = bx + c * (pl.fw + gapX), y = by + r * (pl.fh + gapY);
        const m = transformOf(pl.b, pl.m.rot, x + pl.fw / 2, y + pl.fh / 2, pl.m.mir);
        boards.push({ member: mi, id: pl.m.id, design: pl.m.design, row: r, col: c, rot: pl.m.rot, mir: !!pl.m.mir, m, bb: mapBB(m, pl.b), cell: [x, y, x + pl.fw, y + pl.fh] });
      }
      members.push({ id: pl.m.id, design: pl.m.design, bb: pl.b, board: { w: pl.bw, h: pl.bh }, copies: pl.m.copies, rot: pl.m.rot, mir: !!pl.m.mir,
        cols: pl.cols, rows: pl.rows, w: pl.w, h: pl.h, x: bx, y: by, atX: pl.x, atY: pl.y,
        cell: { w: pl.fw, h: pl.fh }, first, count: boards.length - first });
    }
    const rails = [];
    if (e.rail.b) rails.push([0, 0, w, e.rail.b]);
    if (e.rail.t) rails.push([0, h - e.rail.t, w, h]);
    if (e.rail.l) rails.push([0, e.rail.b, e.rail.l, h - e.rail.t]);
    if (e.rail.r) rails.push([w - e.rail.r, e.rail.b, w, h - e.rail.t]);
    const f = members[0];
    const P = {
      settings: s, rules, w, h, srcBB: f ? f.bb.slice() : [0, 0, 0, 0], board: f ? { w: f.board.w, h: f.board.h } : { w: 0, h: 0 },
      cell: f ? f.cell : { w: 0, h: 0 }, cols: [], rows: [], uniform: false, boards, rails, gaps: e,
      array: [ox, oy, ox + contentW, oy + contentH], members,
      circlesFound: [], circles: [], edgeHolesFound: [], edgeHoles: [], holes: [], edgeHits: [],
      edgeHolesGlobal: [], edgeHitsGlobal: [], edgeHolesDrilled: 0, edgeHolesSkipped: new Set(), edgeHolesSkippedCount: 0,
      circleTools: [], vcut: null, vscores: [], marks: null, mill: null, routes: null, cut: [],
      balance: { on: false, zones: [], features: [], counts: { top: 0, bottom: 0, inner: 0 }, area: { top: 0, bottom: 0, inner: 0 }, findings: [] },
      findings: errors,
    };
    if (memberBoards.some(Boolean)) P.memberBoards = memberBoards;
    P.vcut = vcutParams(P);
    P.vscores = PanelMembers.memberScores(P);
    const fbd = pickGeom(board, 0, s.members[0].design);
    P.marks = marks(P, (fbd && fbd.fiducial) || null);
    if (!(opts && opts.lite)) {
      if (s.method === 'milling') P.mill = millTabs(P, board);
      else if (s.method === 'vcut') P.routes = vcutRoutes(P, board);
    }
    // copper balancing / thieving: each copy keeps clear of its own member's
    // outline when milled; the rails, scores, tabs and marks cover every member
    P.balance = !(opts && opts.lite) ? PanelBalance.generate(P, s, {
      geom: s.method === 'milling' && P.memberBoards ? (i => boardGeom(P, P.memberBoards[P.boards[i].member] || null)) : null,
    }) : { on: false, zones: [], features: [], counts: { top: 0, bottom: 0, inner: 0 }, area: { top: 0, bottom: 0, inner: 0 }, findings: [] };
    P.findings = check(P).concat(errors);
    P.findings.push(...marksDrc(P));
    P.findings.push(...PanelMembers.memberDrc(P));
    P.findings.push(...PanelMembers.stackDrc(P));
    P.findings.push(...overhangDrc(P, board));
    if (P.mill) P.findings.push(...P.mill.findings);
    if (P.routes) P.findings.push(...P.routes.findings);
    if (P.balance && P.balance.findings) P.findings.push(...P.balance.findings);
    if (s.method === 'vcut' && P.vcut) {
      const seen = new Set(P.findings.map(f => f.text));
      for (const f of vcutDrc(P, board)) if (!seen.has(f.text)) { seen.add(f.text); P.findings.push(f); }
    }
    return P;
  }

  // Lay out the panel. bb: the board's outline bounding box in mm.
  // Returns { settings, rules, w, h, boards: [{ row, col, rot, m, bb }], rails: [[x0,y0,x1,y1]], gaps, findings }.
  // board (optional): the copper and outline the V-cut checks need (see vcutDrc).
  function layout(bb, settings, board, opts) {
    const s = normalize(settings), rules = PP.values(s.profile);
    const e = effective(s, rules);
    // a profile-width rail that carries fiducials grows (to the whole mm) until a
    // fiducial sits at the edge distance with its clear area on the panel;
    // a width typed in stays as it is
    const fidBoard = s.members.length ? pickGeom(board, 0, s.members[0].design) : board;
    const FM = markParams({ settings: s, rules }, (fidBoard && fidBoard.fiducial) || null).fid;
    if (FM.sides !== 'none') {
      const fidRails = e.rail.t > 0 && e.rail.b > 0 ? ['t', 'b'] : e.rail.l > 0 && e.rail.r > 0 ? ['l', 'r'] : [];
      const need = Math.ceil(FM.edge + FM.clear / 2 - 1e-6);
      for (const k of fidRails) if (s.rail[k] == null && e.rail[k] < need) e.rail[k] = need;
      e.railAuto = fidRails.some(k => s.rail[k] == null && e.rail[k] > rules.railWidth) ? need : 0;
    }
    if (s.members.length) return layoutMembers(bb, s, board, rules, e, opts);
    const bw = bb[2] - bb[0], bh = bb[3] - bb[1];
    const quarter = r => r === 90 || r === 270;
    // a copy turned a quarter takes the board's height as its width; each column
    // is as wide as its widest copy, each row as tall as its tallest, and every
    // copy sits in the middle of its cell
    const rots = [];
    for (let row = 0; row < s.rows; row++) for (let col = 0; col < s.cols; col++) rots.push(rotOf(s, row, col));
    const fw = r => (quarter(r) ? bh : bw), fh = r => (quarter(r) ? bw : bh);
    const colW = [], rowH = [];
    for (let col = 0; col < s.cols; col++) colW.push(Math.max(...rots.filter((_, i) => i % s.cols === col).map(fw)));
    for (let row = 0; row < s.rows; row++) rowH.push(Math.max(...rots.slice(row * s.cols, (row + 1) * s.cols).map(fh)));
    const x0 = e.rail.l + (e.rail.l ? e.railGap : 0), y0 = e.rail.b + (e.rail.b ? e.railGap : 0);
    const cols = [], rowsY = [];
    for (let c = 0, x = x0; c < s.cols; c++) { cols.push([x, x + colW[c]]); x += colW[c] + e.gapX; }
    for (let r = 0, y = y0; r < s.rows; r++) { rowsY.push([y, y + rowH[r]]); y += rowH[r] + e.gapY; }
    const arrayW = cols[s.cols - 1][1] - x0, arrayH = rowsY[s.rows - 1][1] - y0;
    const cw = colW[0], ch = rowH[0];
    const w = x0 + arrayW + (e.rail.r ? e.railGap : 0) + e.rail.r;
    const h = y0 + arrayH + (e.rail.t ? e.railGap : 0) + e.rail.t;
    const boards = [];
    for (let row = 0; row < s.rows; row++) for (let col = 0; col < s.cols; col++) {
      const rot = rots[row * s.cols + col];
      const cx = (cols[col][0] + cols[col][1]) / 2, cy = (rowsY[row][0] + rowsY[row][1]) / 2;
      const m = transformOf(bb, rot, cx, cy);
      boards.push({ row, col, rot, m, bb: mapBB(m, bb), cell: [cols[col][0], rowsY[row][0], cols[col][1], rowsY[row][1]] });
    }
    const rails = [];
    if (e.rail.b) rails.push([0, 0, w, e.rail.b]);
    if (e.rail.t) rails.push([0, h - e.rail.t, w, h]);
    if (e.rail.l) rails.push([0, e.rail.b, e.rail.l, h - e.rail.t]);
    if (e.rail.r) rails.push([w - e.rail.r, e.rail.b, w, h - e.rail.t]);
    const P = { settings: s, rules, w, h, srcBB: bb.slice(), board: { w: bw, h: bh }, cell: { w: cw, h: ch }, cols, rows: rowsY, uniform: colW.every(v => Math.abs(v - cw) < EPS) && rowH.every(v => Math.abs(v - ch) < EPS), boards, rails, gaps: e, array: [x0, y0, x0 + arrayW, y0 + arrayH] };
    // exact circular cut-outs in the board outline: drilled with a tool of
    // their own instead of routed. Per diameter a new tool, not plated unless
    // the operator says so.
    P.circlesFound = detectCircles(board);
    P.circles = s.tool.circles === false ? [] : P.circlesFound;
    // semicircular notches on a board edge can be drilled too, where the half
    // outside the board is free: a rail, the panel edge, or a neighbour's own
    // notch. Milled panels are not covered (their routed contour is per copy).
    P.edgeHolesFound = s.method === 'vcut' ? detectEdgeHoles(board) : [];
    P.edgeHoles = s.tool.circles === false ? [] : P.edgeHolesFound;
    const platedTool = d => !!s.tool.tools[circleKey(d)];
    P.holes = [];
    for (let i = 0; i < boards.length; i++) for (let j = 0; j < P.circles.length; j++) {
      const c = P.circles[j], [x, y] = apply(boards[i].m, c.x, c.y);
      P.holes.push({ x, y, d: +circleKey(c.d), plated: platedTool(c.d), copy: i, circle: j });
    }
    P.edgeHits = [];
    P.edgeHolesGlobal = [];
    P.edgeHitsGlobal = [];
    if (P.edgeHoles.length) {
      const G = boardGeom(P, board);
      for (let j = 0; j < P.edgeHoles.length; j++) {
        const e = P.edgeHoles[j];
        for (let i = 0; i < boards.length; i++) {
          const b = boards[i], [hx, hy] = apply(b.m, e.x, e.y), side = copySide(b, hx, hy);
          if (!side || !edgeOtherHalfSafe(P, G, e, i)) continue;
          P.edgeHits.push({ x: hx, y: hy, d: +circleKey(e.d), plated: platedTool(e.d), copy: i, edge: j, side });
        }
      }
      // For an ODB++ panel the board step is shared by every copy, so an edge
      // half-hole can only be drilled there when the other half is free for
      // every copy. Milled panels are not covered.
      P.edgeHolesGlobal = P.edgeHoles.filter(e => boards.every((b, i) => edgeOtherHalfSafe(P, G, e, i)));
      const gseen = new Set();
      for (const e of P.edgeHolesGlobal) for (let i = 0; i < boards.length; i++) {
        const [x, y] = apply(boards[i].m, e.x, e.y), h = { x, y, d: +circleKey(e.d), plated: platedTool(e.d), copy: i, edge: P.edgeHoles.indexOf(e) };
        const key = hitKey(h);
        if (gseen.has(key)) continue;
        gseen.add(key); P.edgeHitsGlobal.push(h);
      }
    }
    // one physical drill per position: the two copies either side of a seam
    // share their matching edge half-hole
    const hseen = new Set();
    for (const h of P.edgeHits) {
      const key = hitKey(h);
      if (hseen.has(key)) continue;
      hseen.add(key); P.holes.push(h);
    }
    P.edgeHolesDrilled = Math.max(0, P.holes.length - P.circles.length * boards.length);
    P.edgeHolesSkipped = new Set();
    P.edgeHolesSkippedCount = 0;
    // one drill tool per diameter, whatever the hole is
    const tools = new Map();
    for (const h of P.holes) if (!tools.has(circleKey(h.d))) tools.set(circleKey(h.d), { d: +circleKey(h.d), plated: platedTool(h.d) });
    P.circleTools = [...tools.values()].sort((a, b) => a.d - b.d);
    P.vcut = vcutParams(P);
    P.vscores = vscores(P);
    P.marks = marks(P, (board && board.fiducial) || null);
    P.mill = s.method === 'milling' && !(opts && opts.lite) ? millTabs(P, board || null) : null;
    P.routes = s.method === 'vcut' && !(opts && opts.lite) ? vcutRoutes(P, board || null) : null;
    P.cut = cutLoops(P, board || null);
    // copper balancing / thieving: placed after the marks and scores it has to
    // keep clear of; skipped in the light layouts (typing, fill, auto-route)
    P.balance = !(opts && opts.lite) ? PanelBalance.generate(P, s, {
      geom: s.method === 'milling' && board ? boardGeom(P, board) : null,
      sourceName: opts && opts.sourceName,
    }) : { on: false, zones: [], features: [], counts: { top: 0, bottom: 0, inner: 0 }, area: { top: 0, bottom: 0, inner: 0 }, findings: [] };
    // an edge half-hole that sits on a section the router still has to cut is
    // routed with it: drop it from the drill hits, keep its arc, and let the
    // router do the notch. Only holes with no connected route are drilled.
    if (P.routes && P.routes.edgeSkipped && P.routes.edgeSkipped.size) {
      const skippedHits = P.routes.edgeSkipped, skippedEdge = new Set();
      for (const h of P.edgeHits) if (skippedHits.has(hitKey(h))) skippedEdge.add(h.edge);
      P.edgeHolesSkipped = skippedEdge;
      P.edgeHolesSkippedCount = skippedHits.size;
      P.edgeHits = P.edgeHits.filter(h => !skippedHits.has(hitKey(h)));
      P.holes = P.holes.filter(h => !(h.edge !== undefined && skippedHits.has(hitKey(h))));
      P.edgeHolesGlobal = P.edgeHolesGlobal.filter(e => !skippedEdge.has(P.edgeHoles.indexOf(e)));
      P.edgeHitsGlobal = P.edgeHitsGlobal.filter(h => !skippedEdge.has(h.edge));
      P.edgeHolesDrilled = Math.max(0, P.holes.length - P.circles.length * P.boards.length);
      const tools = new Map();
      for (const h of P.holes) if (!tools.has(circleKey(h.d))) tools.set(circleKey(h.d), { d: +circleKey(h.d), plated: !!h.plated });
      P.circleTools = [...tools.values()].sort((a, b) => a.d - b.d);
    }
    P.findings = check(P);
    P.findings.push(...marksDrc(P));
    P.findings.push(...overhangDrc(P, board || null));
    if (P.mill) P.findings.push(...P.mill.findings);
    if (P.routes) P.findings.push(...P.routes.findings);
    if (P.balance && P.balance.findings) P.findings.push(...P.balance.findings);
    if (s.method === 'vcut') {
      // two scores on one line would report the same thing twice
      const seen = new Set(P.findings.map(f => f.text));
      for (const f of vcutDrc(P, board || null)) if (!seen.has(f.text)) { seen.add(f.text); P.findings.push(f); }
    }
    return P;
  }

  // ---- the cut line ----

  // Nothing of a board reaches past the line it is cut out along: the V-score
  // (the board's box) or, when milled, the routed edge (its outline). The
  // panel writers and the preview erase every image layer (copper, mask,
  // silkscreen, paste) outside it. Returns that line as closed polygons in
  // the board's own frame (flat [x, y, …], mm); inner loops are cut-outs.
  function cutLoops(P, board) {
    const b = P.srcBB, rect = [b[0], b[1], b[2], b[1], b[2], b[3], b[0], b[3]];
    if (P.settings.method !== 'milling') return [rect];
    const G = boardGeom(P, board);
    if (G.rect) return [rect];
    // arcs as chords of at most 1°: inside a 50 mm radius by under 2 µm
    const loops = G.loops.map(l => PM.sample(l, Math.PI / 180)).filter(pl => pl.length >= 6);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const pl of loops) for (let i = 0; i + 1 < pl.length; i += 2) { x0 = Math.min(x0, pl[i]); x1 = Math.max(x1, pl[i]); y0 = Math.min(y0, pl[i + 1]); y1 = Math.max(y1, pl[i + 1]); }
    // the loops have to make up the whole board, or the box stands in for them
    const tol = 0.05;
    if (!loops.length || Math.abs(x0 - b[0]) > tol || Math.abs(y0 - b[1]) > tol || Math.abs(x1 - b[2]) > tol || Math.abs(y1 - b[3]) > tol) return [rect];
    return loops;
  }

  // The panel area outside every copy's cut line (even-odd: a cut-out counts
  // as outside), split into trapezoids [x0, y0, x1, y0, x2, y1, x3, y1] in
  // panel mm, each a simple region a Gerber clear can draw. The area reaches
  // `margin` mm past the panel edge.
  function outsideCut(P, margin) {
    const M = margin == null ? Math.max(P.w, P.h) + 10 : margin;
    const W = [-M, -M, P.w + M, P.h + M];
    const polys = [[W[0], W[1], W[2], W[1], W[2], W[3], W[0], W[3]]];
    for (const b of P.boards) for (const pl of P.cut || []) {
      const q = [];
      for (let i = 0; i + 1 < pl.length; i += 2) { const [x, y] = apply(b.m, pl[i], pl[i + 1]); q.push(x, Math.min(W[3], Math.max(W[1], y))); }
      polys.push(q);
    }
    return trapezoids(polys);
  }
  // The area inside one copy's cut line, in the board's own frame: convex
  // trapezoids that tile it (the Gerber writer clips crossing objects to them).
  function insideCut(P) {
    const b = P.srcBB;
    return trapezoids(P.cut || [[b[0], b[1], b[2], b[1], b[2], b[3], b[0], b[3]]]);
  }
  // Copies drawn together in the preview: no copy's image (ext, board frame,
  // the cut layers' extent) reaches into another copy's box in the same group,
  // so erasing outside the group's cut lines leaves each copy only its own.
  // Returns lists of indices into P.boards; one list when nothing reaches over.
  function cutGroups(P, ext) {
    const n = P.boards.length, t = 1e-3;
    const box = P.boards.map(b => mapBB(b.m, P.srcBB)), img = P.boards.map(b => mapBB(b.m, ext || P.srcBB));
    const hit = (a, c) => a[0] < c[2] - t && a[2] > c[0] + t && a[1] < c[3] - t && a[3] > c[1] + t;
    const groups = [];
    for (let i = 0; i < n; i++) {
      const g = groups.find(g => g.every(j => !hit(img[i], box[j]) && !hit(img[j], box[i])));
      if (g) g.push(i); else groups.push([i]);
    }
    return groups;
  }
  // Even-odd interior of closed polygons (flat [x, y, …]) as trapezoids:
  // horizontal slabs between every vertex height; a trapezoid grows upward
  // while the same two edges bound it.
  function trapezoids(polys) {
    const edges = [], ys = new Set();
    const addEdge = (ax, ay, bx, by) => {
      if (Math.abs(ay - by) < 1e-9) return;
      if (ay > by) [ax, ay, bx, by] = [bx, by, ax, ay];
      edges.push({ ax, ay, bx, by, id: edges.length });
    };
    for (const q of polys) {
      const n = q.length >> 1;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        ys.add(q[2 * i + 1]);
        addEdge(q[2 * i], q[2 * i + 1], q[2 * j], q[2 * j + 1]);
      }
    }
    const Y = [...ys].sort((a, b) => a - b);
    edges.sort((a, b) => a.ay - b.ay);
    const xAt = (e, y) => e.ax + (e.bx - e.ax) * (y - e.ay) / (e.by - e.ay);
    const out = [];
    let active = [], next = 0, open = new Map();
    for (let s = 0; s + 1 < Y.length; s++) {
      const ya = Y[s], yb = Y[s + 1];
      if (yb - ya < 1e-12) continue;
      while (next < edges.length && edges[next].ay <= ya + 1e-12) active.push(edges[next++]);
      active = active.filter(e => e.by >= yb - 1e-12);
      const ym = (ya + yb) / 2;
      const xs = active.map(e => ({ e, x: xAt(e, ym) })).sort((a, b) => a.x - b.x);
      const now = new Map();
      for (let i = 0; i + 1 < xs.length; i += 2) {
        const l = xs[i].e, r = xs[i + 1].e;
        const la = xAt(l, ya), lb = xAt(l, yb), ra = xAt(r, ya), rb = xAt(r, yb);
        if (ra - la < 1e-9 && rb - lb < 1e-9) continue; // two copies' edges on one line
        const key = l.id + ',' + r.id, t = open.get(key);
        if (t) { t.y1 = yb; t.lb = lb; t.rb = rb; now.set(key, t); open.delete(key); }
        else now.set(key, { y0: ya, y1: yb, la, ra, lb, rb });
      }
      for (const t of open.values()) out.push(t);
      open = now;
    }
    for (const t of open.values()) out.push(t);
    return out.map(t => [t.la, t.y0, t.ra, t.y0, t.rb, t.y1, t.lb, t.y1]);
  }

  // ---- overhang ----

  // Silkscreen or assembly drawings that reach past the board edge (a USB or
  // power jack hanging over it) take that room on the panel too: into the copy
  // beside it, the part would collide there at assembly and the silkscreen
  // prints onto that copy; past the panel edge, the part hangs off the panel.
  // board.overhang: { l, b, r, t } mm past the outline's box, board frame.
  function overhangDrc(P, board) {
    const out = [];
    const MIN = 1; // silk drawn on or just over the edge pokes out a little; a part hanging over it is more
    const TOL = 0.05;
    const groups = new Map();
    P.boards.forEach((b, i) => {
      let gd = board, key = 'one';
      if (P.memberBoards) { gd = P.memberBoards[b.member]; key = b.member; }
      else if (P.members && board && b.member != null) { const d = board[P.members[b.member].design]; if (d) gd = d; key = b.member; }
      if (!gd) return;
      if (!groups.has(key)) groups.set(key, { gd, list: [] });
      groups.get(key).list.push([b, i]);
    });
    for (const { gd, list } of groups.values()) {
      const o = gd.overhang;
      if (!o) continue;
      const sb = Array.isArray(gd.bb) && gd.bb.length === 4 ? gd.bb : (P.members && list.length ? P.members[P.boards[list[0][1]].member].bb : P.srcBB);
      if (!sb) continue;
      const side = { l: Math.max(0, o.l), b: Math.max(0, o.b), r: Math.max(0, o.r), t: Math.max(0, o.t) };
      if (!Object.values(side).some(v => v >= MIN)) continue;
      const fmt = n => (Math.round(n * 100) / 100).toString();
      const ext = [sb[0] - (side.l >= MIN ? side.l : 0), sb[1] - (side.b >= MIN ? side.b : 0), sb[2] + (side.r >= MIN ? side.r : 0), sb[3] + (side.t >= MIN ? side.t : 0)];
      const reach = Object.entries(side).filter(([, v]) => v >= MIN).map(([k, v]) => `${{ l: 'left', b: 'bottom', r: 'right', t: 'top' }[k]} ${fmt(v)} mm`).join(', ');
      const into = [], off = [];
      for (const [b, i] of list) {
        const e = mapBB(b.m, ext);
        P.boards.forEach((c, j) => {
          if (i === j) return;
          const q = c.bb;
          if (e[2] > q[0] + TOL && e[0] < q[2] - TOL && e[3] > q[1] + TOL && e[1] < q[3] - TOL) into.push([i, j, [Math.max(e[0], q[0]), Math.max(e[1], q[1]), Math.min(e[2], q[2]), Math.min(e[3], q[3])]]);
        });
        if (e[0] < -TOL || e[1] < -TOL || e[2] > P.w + TOL || e[3] > P.h + TOL) off.push([i, e]);
      }
      const listStr = a => a.slice(0, 4).join('; ') + (a.length > 4 ? `; …and ${a.length - 4} more` : '');
      if (into.length) {
        out.push({ level: 'warn', text: `Silkscreen or part outlines reach past the board edge (${reach}), and on this panel into the copy beside them (${listStr(into.map(([i, j]) => `copy ${i + 1} into copy ${j + 1}`))}): a part hanging over the edge, such as a connector, would collide there at assembly, and the silkscreen prints onto that copy. Leave that much room on that side (a gap, or a rail), or turn the copies so it faces outward.`, bb: into[0][2] });
      }
      if (off.length) {
        out.push({ level: 'info', text: `Silkscreen or part outlines reach past the board edge (${reach}) and off the panel at copies ${off.slice(0, 6).map(([i]) => i + 1).join(', ')}${off.length > 6 ? ', …' : ''}: a part hanging over the panel edge can catch in the assembly line's conveyor. A rail on that side gives it room.`, bb: off[0][1] });
      }
    }
    return out;
  }

  // ---- V-cut ----

  // Choose a bit for every section: the largest tool that routes it with at
  // most 1 mm left (a sliver the score covers), else the tool with the least
  // unmilled edge; ties go to the larger bit, so tool changes stay few.
  function autoRoute(bb, settings, board) {
    const s0 = normalize(settings), P = layout(bb, s0, board, { lite: true });
    const live = P.vscores.filter(v => !v.off);
    const def = s0.rout.bit ?? P.rules.millGap;
    const tools = [...new Set([def, ...(s0.rout.tools || [])])].map(Number).filter(v => Number.isFinite(v) && v >= 0.1).sort((a, b) => b - a);
    if (!tools.length) return { settings: s0, report: null };
    const d0 = board && board.primary ? board.primary.drills : board && board.drills;
    const { sections } = sectionRuns(P, board, live, d0, Math.min(...tools) / 2, Math.max(...tools) / 2);
    const sectBits = {}, report = { tools, sections: 0, byBit: {}, totalGap: 0, rows: [] };
    for (const sec of sections) {
      let best = null;
      for (const bit of tools) {
        const paths = routeSection(P, board, sec, bit / 2), gap = sectionGapLen(sec, paths, bit / 2, live, scoreGive(P));
        const ok = gap <= 1 + 1e-9;
        const key = [ok ? 0 : 1, gap, -bit];
        if (!best || key[0] < best.key[0] || (key[0] === best.key[0] && (key[1] < best.key[1] - 1e-9 || (Math.abs(key[1] - best.key[1]) <= 1e-9 && key[2] < best.key[2])))) best = { bit, gap, key };
      }
      sectBits[sec.id] = best.bit;
      report.sections++; report.totalGap += best.gap;
      report.byBit[best.bit] = (report.byBit[best.bit] || 0) + 1;
      report.rows.push({ id: sec.id, copy: sec.copy, bit: best.bit, gap: +best.gap.toFixed(2) });
    }
    report.totalGap = +report.totalGap.toFixed(1);
    return { settings: normalize(Object.assign({}, s0, { routEnds: {}, rout: Object.assign({}, s0.rout, { sectBits }) })), report };
  }

  // Layout rules the panel can already be checked against (more come with
  // V-cut, fiducials and milling). { level: 'error'|'warn'|'info', text, bb? }
  function check(P) {
    const s = P.settings, r = P.rules, out = [];
    const fmt = n => (Math.round(n * 100) / 100).toString();
    const long = Math.max(P.w, P.h), short = Math.min(P.w, P.h);
    const maxL = Math.max(...r.panelMax), maxS = Math.min(...r.panelMax), minL = Math.max(...r.panelMin), minS = Math.min(...r.panelMin);
    const name = PP.byId(s.profile).name;
    if (long > maxL + 1e-9 || short > maxS + 1e-9) out.push({ level: 'error', text: `Panel ${fmt(P.w)} × ${fmt(P.h)} mm is larger than ${name}'s maximum ${r.panelMax[0]} × ${r.panelMax[1]} mm.` });
    if (long < minL - 1e-9 || short < minS - 1e-9) out.push({ level: 'error', text: `Panel ${fmt(P.w)} × ${fmt(P.h)} mm is smaller than ${name}'s minimum ${r.panelMin[0]} × ${r.panelMin[1]} mm.` });
    const g = P.gaps;
    if (s.method === 'vcut' && (g.gapX > 0 || g.gapY > 0)) out.push({ level: 'warn', text: `V-cut panels normally have no gap between boards (gap ${fmt(g.gapX)} / ${fmt(g.gapY)} mm).` });
    if (s.method === 'milling' && Math.min(g.gapX, g.gapY) < r.millGapMin - 1e-9 && P.boards.length > 1) out.push({ level: 'error', text: `Milling gap ${fmt(Math.min(g.gapX, g.gapY))} mm is below ${name}'s minimum ${r.millGapMin} mm.` });
    for (const [k, side] of [['t', 'top'], ['b', 'bottom'], ['l', 'left'], ['r', 'right']]) {
      const w = g.rail[k];
      if (w && w < r.railMin - 1e-9) out.push({ level: 'error', text: `The ${side} rail (${fmt(w)} mm) is narrower than ${name}'s minimum ${r.railMin} mm.` });
    }
    if (s.frame === 'none') out.push({ level: 'info', text: 'No rails: fiducials and tooling holes then have to fit on the boards.' });
    // exact circular cut-outs and edge half-holes are drilled with a tool of
    // their own; say which
    const nc = P.circles ? P.circles.length : 0, ne = P.edgeHoles ? P.edgeHoles.length : 0;
    const foundE = P.edgeHolesFound ? P.edgeHolesFound.length : 0;
    if (nc || ne) {
      const holes = P.holes ? P.holes.length : 0, edge = P.edgeHolesDrilled || 0;
      const ts = (P.circleTools || []).map(t => 'Ø' + fmt(t.d) + ' mm' + (t.plated ? ' plated' : ' non-plated')).join(', ');
      const what = [nc ? `${nc} exact circular cut-out${nc === 1 ? '' : 's'}` : '', ne ? `${ne} semicircular edge half-hole${ne === 1 ? '' : 's'}` : ''].filter(Boolean).join(' and ');
      const sk = P.edgeHolesSkippedCount || 0;
      const skipText = sk ? `; ${sk} half-hole${sk === 1 ? '' : 's'} skipped because the edge section ${sk === 1 ? 'it sits' : 'they sit'} on is routed anyway` : '';
      if (holes) out.push({ level: 'info', text: `${what} in the board outline: ${holes} hole${holes === 1 ? '' : 's'} drilled on the panel${ts ? '; new drill tool' + ((P.circleTools || []).length === 1 ? ' ' : 's ') + ts : ''}${skipText}.` });
      else out.push({ level: 'info', text: `${what} in the board outline ${nc + ne === 1 ? 'is' : 'are'} found but not drilled${sk ? '' : ': the other half is not free or the rail is too narrow'}; the router still cuts ${nc + ne === 1 ? 'it' : 'them'}${skipText}.` });
    } else if (foundE) {
      out.push({ level: 'info', text: `${foundE} semicircular edge half-hole${foundE === 1 ? '' : 's'} in the board outline ${foundE === 1 ? 'is' : 'are'} not drilled (drilling round cut-outs is off); routed as before.` });
    }
    return out;
  }

  // Most copies that fit the profile's maximum panel with the current frame,
  // gaps and either orientation. Returns { rows, cols, rot, count } or null.
  function fill(bb, settings) {
    const s = normalize(settings);
    let best = null;
    for (const rot of [0, 90]) {
      for (let rows = 1; rows <= 50; rows++) {
        let cols = 0;
        for (let c = 1; c <= 50; c++) {
          const P = layout(bb, Object.assign({}, s, { rows, cols: c, rot }), null, { lite: true });
          if (P.findings.some(f => /larger than/.test(f.text))) break;
          cols = c;
        }
        if (!cols) break;
        const P = layout(bb, Object.assign({}, s, { rows, cols, rot }), null, { lite: true });
        if (P.findings.some(f => /smaller than/.test(f.text))) continue;
        const count = rows * cols;
        // more copies first, then the squarer panel
        const sq = Math.abs(P.w - P.h);
        if (!best || count > best.count || (count === best.count && sq < best.sq)) best = { rows, cols, rot, count, sq };
      }
    }
    return best && { rows: best.rows, cols: best.cols, rot: best.rot, count: best.count };
  }

  // ---- Fiducials, tooling holes, texts ----

  // Score edits: remove/restore by anchor, or move a score to `at` (mm).
  function editScore(settings, anchor, change) {
    const s = normalize(settings), ve = Object.assign({}, s.vedit);
    if (change === 'toggle') { if (ve[anchor] === 'off') delete ve[anchor]; else ve[anchor] = 'off'; }
    else if (change === 'reset') delete ve[anchor];
    else if (typeof change === 'object' && Number.isFinite(change.shift)) { if (Math.abs(change.shift) < 1e-9) delete ve[anchor]; else ve[anchor] = change.shift; }
    return normalize(Object.assign({}, s, { vedit: ve }));
  }

  return { cutLoops, outsideCut, insideCut, cutGroups, trapezoids, circleOfLoop, sameCircle, fitCircle, outlineLoops, detectCircles, detectEdgeHoles, loopDrilled, circleKey, routParams, vcutRoutes, autoRoute, editSectionBit, editRoute, addRoute, offsetPath, moveMark, PATTERNS, rotOf, editTurn, carry, vcutParams, FACES, GLYPH, textWidth, millParams, millTabs, millContour, boardGeom, copyHits, editTab, textStrokes, FID_SIDES, findFiducials, markParams, marks, marksDrc, symmetric, expandText, editMark, ROTATIONS, FRAMES, METHODS, defaults, normalize, pruneMembers, GRID_MAX, gridShape, MAX_COPIES, effective, layout, fill, transformOf, apply, invert, mapBB, vscores, scoreTargets, editScore, outlineSides, vcutDrc, memberNeighbours: PanelMembers.memberNeighbours, memberScores: PanelMembers.memberScores, memberDrc: PanelMembers.memberDrc, stackDrc: PanelMembers.stackDrc };
});
