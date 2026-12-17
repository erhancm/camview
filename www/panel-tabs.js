/* CAMView — breakaway tabs, frame shapes, milled contour and their checks.
 *
 * Part of panel.js, split out by topic: panel.js re-exports the public API.
 * Loaded as a classic script (window.PanelTabs) and via require() in Node. */
(function (root, factory) {
  const req = n => (typeof require === 'function' ? require(n) : null);
  const api = factory(
    root.PanelProfiles || req('./panel-profiles.js'),
    root.PanelMill || req('./panel-mill.js'),
    root.PanelGeom || req('./panel-geom.js'),
    root.PanelVcut || req('./panel-vcut.js'),
    root.PanelMembers || req('./panel-members.js')
  );
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PanelTabs = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (PP, PM, PanelGeom, PanelVcut, PanelMembers) {
  'use strict';
  const { apply, invert, loopDrilled, normalize } = PanelGeom;
  const { fmt } = PanelVcut;

  // Tab and mouse-bite sizes in effect (settings, else the profile).
  function millParams(P) {
    const m = P.settings.mill, r = P.rules;
    const n = m.n ?? r.bitesPerTab, d = m.d ?? r.biteDia, spacing = m.spacing ?? r.biteSpacing;
    const span = n > 0 ? n * d + (n - 1) * spacing : 0;
    // A tab is a bridge across the routed channel: if it were narrower than the
    // gap, the strips left beside it would be thinner than the bit and could
    // never be cut away. So it is at least as wide as the wider gap, whatever
    // the tab width setting says.
    const gap = Math.max(P.gaps.gapX, P.gaps.gapY);
    const wSet = m.tabW ?? Math.max(r.tabWidth, span), w = Math.max(wSet, gap);
    return { n, d, spacing, inset: m.inset ?? r.biteInset, w, wSet, span, every: r.tabEvery, tabs: m.tabs, cutter: Math.min(P.gaps.gapX, P.gaps.gapY), gap, overlap: 0.5, flat: 0.25 };
  }
  // The board's edge as closed loops of primitives in its own frame, indexed
  // (the sampled outline the viewer has; the bounding box when it has none).
  function boardGeom(P, board) {
    const key = board && board.outline;
    if (key && key._millGeom) return key._millGeom;
    const b = (board && Array.isArray(board.bb) && board.bb.length === 4) ? board.bb : P.srcBB;
    const E = PM.edgeLoops(key && key.length ? PM.fromPolylines(key) : [], b);
    let loops = E.loops;
    const rect = !loops.length;
    if (rect) loops = [PM.rectPrims(b)];
    const prims = [].concat(...loops);
    const G = { loops, prims, ix: PM.index(prims), rect, bridges: E.bridges };
    if (key) Object.defineProperty(key, '_millGeom', { value: G, enumerable: false, configurable: true });
    return G;
  }
  // Crossings of a copy's edge with the panel line `axis` = c ('y': y = c,
  // returns panel x values; 'x': x = c, returns panel y values). The copy turns
  // by right angles, so the line is axis-parallel in the board's frame too.
  function copyHits(G, m, axis, c) {
    const inv = invert(m), p = axis === 'y' ? apply(inv, 0, c) : apply(inv, c, 0);
    const dir = axis === 'y' ? [inv[0], inv[1]] : [inv[2], inv[3]];
    const bAxis = Math.abs(dir[0]) > 0.5 ? 'y' : 'x'; // board line runs along x: it is y = const
    const vals = PM.hits(G.ix, bAxis, bAxis === 'y' ? p[1] : p[0]);
    return vals.map(v => { const q = bAxis === 'y' ? apply(m, v, p[1]) : apply(m, p[0], v); return axis === 'y' ? q[0] : q[1]; }).sort((a, b) => a - b);
  }

  // Tabs between each copy and its neighbour (next column / next row) or the
  // rail beside it, spread along the side (one per `every` mm, at least two on
  // a side that fits them) and moved, where needed, to a stretch where both
  // edges are straight across the tab. Mouse bites sit across each tab's
  // board end(s), into the board by inset × d. Then the routed contour
  // (boards ∪ frame ∪ tabs) for the preview, and the milling checks.
  function millTabs(P, board, lite) {
    const s = P.settings, MP = millParams(P), g = P.gaps;
    const geomFor = i => {
      const b = P.boards[i];
      let bd = board;
      if (P.memberBoards) bd = P.memberBoards[b.member];
      else if (P.members && board && b.member != null) bd = board[P.members[b.member].design] || board;
      return boardGeom(P, bd || board);
    };
    const uniqG = [...new Set(P.boards.map((_, i) => geomFor(i)))];
    const N = PanelMembers.memberNeighbours(P);
    const tabs = [];
    const railEdge = { r: P.w - g.rail.r, t: P.h - g.rail.t, l: g.rail.l, b: g.rail.b };
    const W = MP.w, spanOf = a => Math.max(...a) - Math.min(...a);
    for (let i = 0; i < P.boards.length; i++) {
      const A = P.boards[i];
      for (const dir of ['R', 'T', 'L', 'B']) {
        let other = -1, rail = null;
        const j = N[i] && N[i][dir];
        if (dir === 'R' || dir === 'T') {
          if (j >= 0) other = j;
          else if (g.rail[dir.toLowerCase()] > 0) rail = dir.toLowerCase();
          else continue;
        } else {
          if (j >= 0) continue; // the neighbour side creates the shared tab
          if (g.rail[dir.toLowerCase()] > 0) rail = dir.toLowerCase();
          else continue;
        }
        const axis = dir === 'R' || dir === 'L' ? 'y' : 'x', sgn = dir === 'R' || dir === 'T' ? 1 : -1;
        // along the side, the stretch shared with the neighbour (copies of mixed turns differ in size)
        const Bb = other >= 0 ? P.boards[other].bb : null;
        const lo = Math.max(axis === 'y' ? A.bb[1] : A.bb[0], Bb ? (axis === 'y' ? Bb[1] : Bb[0]) : -Infinity);
        const hi = Math.min(axis === 'y' ? A.bb[3] : A.bb[2], Bb ? (axis === 'y' ? Bb[3] : Bb[2]) : Infinity), len = hi - lo;
        const n = MP.tabs ?? (len < 2.5 * W ? 1 : Math.max(2, Math.ceil(len / MP.every)));
        const Bm = other >= 0 ? P.boards[other].m : null;
        const GA = geomFor(i), GB = other >= 0 ? geomFor(other) : null;
        // the edges across the band [v - W/2, v + W/2], sampled, plus just outside it (a step there would make a tab side run along an edge)
        const probe = v => {
          const us = [v - W / 2 - 0.01, v + W / 2 + 0.01];
          for (let k = 0; k <= 6; k++) us.push(v - W / 2 + 0.02 + (W - 0.04) * k / 6);
          const fa = [], fb = [];
          for (const u of us) {
            const ha = copyHits(GA, A.m, axis, u);
            if (!ha.length) return { missing: true };
            fa.push(sgn > 0 ? ha[ha.length - 1] : ha[0]);
            if (Bm) { const hb = copyHits(GB, Bm, axis, u); if (!hb.length) return { missing: true }; fb.push(sgn > 0 ? hb[0] : hb[hb.length - 1]); }
            else fb.push(railEdge[rail]);
          }
          const gapOk = fa.every((x, k) => sgn * (fb[k] - x) > 0.05);
          return { fa, fb, uneven: spanOf(fa) > MP.flat || spanOf(fb) > MP.flat || !gapOk, gapOk };
        };
        for (let k = 0; k < n; k++) {
          const id = dir + (P.members ? (A.member || 0) + '_' : '') + A.row + '_' + A.col + '_' + k, e = s.tedit[id];
          const rlo = lo + len * k / n, rhi = lo + len * (k + 1) / n, nominal = (rlo + rhi) / 2;
          const vmin = Math.min(nominal, rlo + W / 2 + 0.5), vmax = Math.max(nominal, rhi - W / 2 - 0.5);
          const t = { id, a: i, b: other, rail, dir, axis, sgn, nominal, w: W, lo: lo + W / 2, hi: hi - W / 2, off: e === 'off', shift: typeof e === 'number' ? e : 0, moved: typeof e === 'number', len };
          let v = nominal + t.shift, pr = probe(v);
          if (!t.moved && (pr.missing || pr.uneven)) {
            // nearest straight stretch within this tab's share of the side; failing
            // that, the least uneven spot there (still reported)
            const badness = q => (q.missing ? Infinity : q.gapOk ? Math.max(spanOf(q.fa), spanOf(q.fb)) : 1e6);
            let least = pr.missing ? null : [v, pr, badness(pr)], found = null;
            for (let step = 1; step * 0.25 <= (vmax - vmin) / 2 + 0.25 && !found; step++) {
              for (const c of [nominal - step * 0.25, nominal + step * 0.25]) {
                if (c < vmin - 1e-9 || c > vmax + 1e-9) continue;
                const q = probe(c);
                if (!q.missing && !q.uneven) { found = [c, q]; break; }
                if (!q.missing && (!least || badness(q) < least[2] - 1e-9)) least = [c, q, badness(q)];
              }
            }
            const pick = found || least;
            if (pick) { [v, pr] = pick; t.shift = v - nominal; }
          }
          t.v = v; t.missing = !!pr.missing; t.uneven = !pr.missing && pr.uneven;
          if (!pr.missing) {
            const fa = pr.fa.slice(2), fb = pr.fb.slice(2), ov = MP.overlap;
            // from inside A to inside the neighbour (or the rail)
            const ends = sgn > 0 ? [Math.min(...fa) - ov, Math.max(...fb) + (rail ? Math.min(ov, g.rail[rail] / 2) : ov)] : [Math.min(...fb) - (rail ? Math.min(ov, g.rail[rail] / 2) : ov), Math.max(...fa) + ov];
            t.rect = axis === 'y' ? [ends[0], v - W / 2, ends[1], v + W / 2] : [v - W / 2, ends[0], v + W / 2, ends[1]];
            t.gap = Math.min(...fa.map((x, q) => sgn * (fb[q] - x)));
          } else {
            // nothing to join here: a box across the gap, so the tab can still be seen and dragged
            const near = { R: A.bb[2], T: A.bb[3], L: A.bb[0], B: A.bb[1] }[dir];
            const far = other >= 0 ? { R: P.boards[other].bb[0], T: P.boards[other].bb[1] }[dir] : railEdge[rail];
            const e0 = Math.min(near, far) - 0.5, e1 = Math.max(near, far) + 0.5;
            t.hitRect = axis === 'y' ? [e0, v - W / 2, e1, v + W / 2] : [v - W / 2, e0, v + W / 2, e1];
          }
          tabs.push(t);
        }
      }
    }
    // mouse bites across the board end(s) of each tab
    const bites = [];
    if (MP.n > 0) for (const t of tabs) {
      if (t.off || t.missing) continue;
      t.bites = [];
      const pitch = MP.d + MP.spacing;
      for (const [ci, into] of [[t.a, -t.sgn], [t.b, t.sgn]]) {
        if (ci < 0) continue;
        const m = P.boards[ci].m, Gc = geomFor(ci);
        for (let q = 0; q < MP.n; q++) {
          const u = t.v - (MP.n - 1) * pitch / 2 + q * pitch, h = copyHits(Gc, m, t.axis, u);
          if (!h.length) continue;
          const face = into < 0 ? h[h.length - 1] : h[0], c = face + into * MP.inset * MP.d;
          const hole = t.axis === 'y' ? { x: c, y: u, d: MP.d, copy: ci, tab: t.id } : { x: u, y: c, d: MP.d, copy: ci, tab: t.id };
          t.bites.push(hole); bites.push(hole);
        }
      }
    }
    const out = { params: MP, tabs, bites, rect: uniqG.some(gm => gm.rect), bridges: [].concat(...uniqG.map(gm => gm.bridges || [])), contour: null, findings: [] };
    if (lite) return out;
    out.contour = millContour(P, P.boards.map((_, i) => geomFor(i).loops), tabs);
    out.findings = millDrc(P, out, board);
    return out;
  }

  // The frame as shapes: one ring for a full frame, else each rail.
  function frameShapes(P) {
    const g = P.gaps.rail;
    if (g.t > 0 && g.b > 0 && g.l > 0 && g.r > 0) return [PM.index([...PM.rectPrims([0, 0, P.w, P.h]), ...PM.rectPrims([g.l, g.b, P.w - g.r, P.h - g.t])])];
    return P.rails.map(r => PM.index(PM.rectPrims(r)));
  }
  // The routed contour: boundary of copies ∪ frame ∪ tabs that are on.
  // loops: the board's edge loops in its own frame (lines and arcs).
  function millContour(P, loops, tabs) {
    // loops: one loop list for every copy, or one list per copy (mixed members)
    const per = Array.isArray(loops[0]) && Array.isArray(loops[0][0]);
    // a round cut-out that is drilled is not routed: the material stays until the drill takes it
    const shapes = P.boards.map((b, i) => {
      const ls = per ? loops[i] : loops;
      const routed = ls.filter(l => !loopDrilled(P, l));
      return { ix: PM.index([].concat(...routed).map(p => PM.transform(p, b.m))) };
    });
    for (const ix of frameShapes(P)) shapes.push({ ix });
    const C = PM.contour(shapes, tabs.filter(t => !t.off && t.rect).map(t => t.rect));
    // the largest loop is the panel's outside; the rest are routed slots and cut-outs
    let outer = -1, best = -Infinity;
    C.loops.forEach((l, i) => { const a = Math.abs(PM.area(l)); if (a > best) { best = a; outer = i; } });
    C.outer = outer;
    return C;
  }

  function millDrc(P, Mi, board) {
    const out = [], r = P.rules, MP = Mi.params, name = PP.byId(P.settings.profile).name;
    const near = (x, y, rad) => [x - rad, y - rad, x + rad, y + rad];
    if (MP.wSet < r.tabWidth - 1e-6) out.push({ level: 'warn', text: `Tabs are ${fmt(MP.wSet)} mm wide; ${name} wants at least ${fmt(r.tabWidth)} mm.` });
    if (MP.w > MP.wSet + 1e-6) out.push({ level: 'warn', text: `Tabs are drawn ${fmt(MP.w)} mm wide, not ${fmt(MP.wSet)} mm: a tab narrower than the ${fmt(MP.gap)} mm gap would leave strips the bit cannot cut.` });
    if (MP.n > 0) {
      if (MP.d < r.biteDiaMin - 1e-6) out.push({ level: 'warn', text: `Mouse-bite holes of ${fmt(MP.d)} mm are below ${name}'s minimum ${fmt(r.biteDiaMin)} mm.` });
      if (MP.spacing < r.biteSpacingMin - 1e-6) out.push({ level: 'warn', text: `Mouse-bite spacing ${fmt(MP.spacing)} mm (hole edge to edge) is below ${name}'s minimum ${fmt(r.biteSpacingMin)} mm.` });
      if (MP.n < r.bitesPerTab) out.push({ level: 'warn', text: `${MP.n} mouse-bite hole${MP.n === 1 ? '' : 's'} per tab; ${name} asks for ${r.bitesPerTab}.` });
      if (MP.span > MP.w + 1e-6) out.push({ level: 'warn', text: `The ${MP.n} mouse-bite holes span ${fmt(MP.span)} mm, wider than the ${fmt(MP.w)} mm tab.` });
    } else out.push({ level: 'info', text: 'No mouse bites: the tabs have to be cut or broken without perforation.' });
    if (MP.cutter < P.rules.millGapMin - 1e-6 && P.boards.length === 1) out.push({ level: 'error', text: `The routed slot (${fmt(MP.cutter)} mm) is below ${name}'s minimum ${r.millGapMin} mm.` });
    // The router cuts the gap with one bit: a gap wider than the bit leaves a
    // strip of panel standing in the channel, which is the classic "piece left
    // in the toolpath". Say so instead of letting the preview look plausible.
    if (MP.gap > MP.cutter + 1e-6) out.push({ level: 'error', text: `The gaps are ${fmt(MP.gap)} mm wide but the router bit is ${fmt(MP.cutter)} mm: ${fmt((MP.gap - MP.cutter) / 2)} mm on each side of the slot cannot be cut away. Make the gaps equal or use a ${fmt(MP.gap)} mm bit.` });
    if (Mi.rect) out.push({ level: 'info', text: 'The board has no closed outline: tabs and the routed contour follow its bounding box.' });
    if (Mi.bridges && Mi.bridges.length) out.push({ level: 'warn', text: `The board outline has ${Mi.bridges.length} gap${Mi.bridges.length === 1 ? '' : 's'} (largest ${fmt(Math.max(...Mi.bridges))} mm): the routed contour closes ${Mi.bridges.length === 1 ? 'it' : 'them'} with straight lines. Check the outline.` });
    const sideName = { R: 'right', L: 'left', T: 'top', B: 'bottom' };
    // per copy: held at all, and enough tabs per side
    P.boards.forEach((b, i) => {
      const mine = Mi.tabs.filter(t => (t.a === i || t.b === i) && !t.off && !t.missing);
      if (!mine.length) out.push({ level: 'error', text: `Copy ${i + 1} is held by no tab: it would fall out when the panel is routed.`, bb: b.bb });
    });
    const groups = new Map();
    for (const t of Mi.tabs) { const k = t.a + t.dir; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(t); }
    for (const list of groups.values()) {
      const t0 = list[0], on = list.filter(t => !t.off && !t.missing).length, len = t0.len;
      const need = len < 2.5 * MP.w ? 1 : Math.max(2, Math.ceil(len / MP.every));
      if (on && on < need) out.push({ level: 'warn', text: `Copy ${t0.a + 1} has ${on} tab${on === 1 ? '' : 's'} on its ${sideName[t0.dir]} side (${fmt(len)} mm); ${name} asks for one every ${fmt(MP.every)} mm and at least two on a side.`, bb: P.boards[t0.a].bb });
    }
    for (const t of Mi.tabs) {
      if (t.off) continue;
      const where = `copy ${t.a + 1}, ${sideName[t.dir]} side`;
      if (t.missing) { out.push({ level: 'error', text: `No board edge under the tab on ${where} at ${fmt(t.v)} mm: move it along the edge.`, bb: t.axis === 'y' ? near((P.boards[t.a].bb[0] + P.boards[t.a].bb[2]) / 2, t.v, MP.w) : near(t.v, (P.boards[t.a].bb[1] + P.boards[t.a].bb[3]) / 2, MP.w) }); continue; }
      if (t.uneven) out.push({ level: 'warn', text: `The tab on ${where} at ${t.axis === 'y' ? 'y' : 'x'} = ${fmt(t.v)} mm sits on an edge that is not straight across it: the break will be ragged. Drag it to a straight stretch.`, bb: t.rect });
      // a copy turned a quarter against its neighbours leaves a wider slot: the tab has to bridge it
      const slot = t.axis === 'y' ? P.gaps.gapX : P.gaps.gapY;
      if (t.gap != null && t.gap > slot + 1 && t.gap > 3) out.push({ level: 'warn', text: `The tab on ${where} bridges ${fmt(t.gap)} mm (the slot is ${fmt(slot)} mm): a copy smaller than its cell leaves a long, weak tab.`, bb: t.rect });
    }
    // copper near the mouse-bite holes, per tab end (the worst hole)
    const rule = r.biteCopper;
    const geomFor = i => {
      const b = P.boards[i];
      let bd = board;
      if (P.memberBoards) bd = P.memberBoards[b.member];
      else if (P.members && board && b.member != null) bd = board[P.members[b.member].design] || board;
      return bd;
    };
    if (Mi.bites.length && rule > 0 && P.boards.some((_, i) => { const gd = geomFor(i); return gd && (gd.copperDist || (gd.copper && gd.copper.length)); })) {
      const worst = new Map();
      for (const h of Mi.bites) {
        const gd = geomFor(h.copy);
        if (!gd || !(gd.copperDist || (gd.copper && gd.copper.length))) continue;
        const boxDist = (x, y) => { let d = Infinity; for (const q of gd.copper) { const dx = Math.max(q[0] - x, 0, x - q[2]), dy = Math.max(q[1] - y, 0, y - q[3]); d = Math.min(d, Math.hypot(dx, dy)); } return d; };
        const dist = gd.copperDist || boxDist;
        const [bx, by] = apply(invert(P.boards[h.copy].m), h.x, h.y), d = dist(bx, by) - h.d / 2;
        const k = h.tab + ':' + h.copy;
        if (d < rule - 1e-6 && (!worst.has(k) || d < worst.get(k).d)) worst.set(k, { d, h });
      }
      for (const { d, h } of worst.values()) out.push({ level: 'warn', text: `Copper ${d <= 0 ? 'under' : fmt(d) + ' mm from'} a mouse-bite hole of copy ${h.copy + 1} at (${fmt(h.x)}, ${fmt(h.y)}); ${name}: keep ${fmt(rule)} mm.`, bb: near(h.x, h.y, h.d) });
    }
    if (Mi.contour && Mi.contour.open.length) out.push({ level: 'error', text: `The routed contour does not close (${Mi.contour.open.length} open piece${Mi.contour.open.length === 1 ? '' : 's'}): the board outline may have gaps.` });
    return out;
  }

  // Tab edits: 'toggle' removes / restores, { shift } moves it along its edge, 'reset' undoes both.
  function editTab(settings, id, change) {
    const s = normalize(settings), te = Object.assign({}, s.tedit);
    if (change === 'toggle') { if (te[id] === 'off') delete te[id]; else te[id] = 'off'; }
    else if (change === 'reset') delete te[id];
    else if (change && Number.isFinite(change.shift)) te[id] = Math.round(change.shift * 1000) / 1000;
    return normalize(Object.assign({}, s, { tedit: te }));
  }

  return { boardGeom, copyHits, editTab, millContour, millParams, millTabs };
});
