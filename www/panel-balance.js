/* CAMView — copper balancing / thieving for panels.
 *
 * Copper thieving adds small disconnected copper features to the empty parts of
 * a panel so the plating current spreads evenly over the panel: without it the
 * rails and the gaps plate faster than the boards, and the copper thickness on
 * the boards comes out uneven. The patterns here are the usual ones: dots,
 * squares, diamonds, crosses and hexagons, placed on a pitch (with an optional
 * half-step stagger) in a zone: the rails, the gaps, the whole free panel, or a
 * rectangle of your own.
 *
 * A feature is placed only where it clears the panel edge by the zone's margin
 * and every board edge, score line, router slot, tab, fiducial clear area,
 * tooling hole, drill hit and rail text by its clearance. Nothing of a board is
 * changed: the thieving is the panel's own copper, added on export.
 *
 * Pure data in / data out: no DOM. Loaded as a classic script
 * (window.PanelBalance) and via require() in the Node tests.
 */
(function (root, factory) {
  const req = n => (typeof require === 'function' ? require(n) : null);
  const api = factory(
    root.PanelProfiles || req('./panel-profiles.js'),
    root.PanelGeom || req('./panel-geom.js')
  );
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PanelBalance = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (PP, PanelGeom) {
  'use strict';
  const { copyDist, invert, apply } = PanelGeom;

  const PATTERNS = { dot: 'Dots', square: 'Squares', diamond: 'Diamonds', cross: 'Crosses', hex: 'Hexagons' };
  const WHERES = { rails: 'The rails', gaps: 'The gaps', panel: 'The whole free panel', boards: 'The free areas of the boards', area: 'A rectangle' };
  const SIDES = { top: 'Top', bottom: 'Bottom', both: 'Top and bottom', inner: 'Inner layers' };
  const ZONE_MAX = 4, FEATURE_MAX = 30000;
  const SQRT2 = Math.SQRT2;

  function zoneDefaults(where) {
    return {
      id: '', on: true, where: where || 'rails', rect: [10, 10, 30, 30], sides: 'both',
      pattern: 'dot', size: 1, pitchX: 2.5, pitchY: 2.5, angle: 0, stagger: false,
      clearance: 0.5, margin: 1, mask: false,
    };
  }
  function defaults() { return { on: false, zones: [Object.assign(zoneDefaults('rails'), { id: 'z0' })] }; }
  const fin = v => v !== null && v !== undefined && v !== '' && Number.isFinite(+v);
  const r3 = v => Math.round(+v * 1000) / 1000;

  // Fill in anything missing or invalid (settings come from storage or a file).
  function normalize(b) {
    const o = defaults(), src = b && typeof b === 'object' ? b : {};
    o.on = !!src.on;
    const list = Array.isArray(src.zones) ? src.zones : [];
    const zones = [];
    for (const z of list.slice(0, ZONE_MAX)) {
      if (!z || typeof z !== 'object') continue;
      const d = zoneDefaults('rails'), q = Object.assign({}, d, z);
      q.id = 'z' + zones.length;
      q.on = z.on !== false;
      q.where = WHERES[q.where] ? q.where : d.where;
      q.sides = SIDES[q.sides] ? q.sides : d.sides;
      q.pattern = PATTERNS[q.pattern] ? q.pattern : d.pattern;
      q.size = fin(q.size) ? Math.min(5, Math.max(0.2, +q.size)) : d.size;
      q.pitchX = fin(q.pitchX) ? Math.min(20, Math.max(0.4, +q.pitchX)) : d.pitchX;
      q.pitchY = fin(q.pitchY) ? Math.min(20, Math.max(0.4, +q.pitchY)) : d.pitchY;
      q.angle = fin(q.angle) ? ((Math.round(+q.angle) % 360) + 360) % 360 : d.angle;
      q.stagger = !!q.stagger;
      q.clearance = fin(q.clearance) ? Math.min(5, Math.max(0, +q.clearance)) : d.clearance;
      q.margin = fin(q.margin) ? Math.min(20, Math.max(0, +q.margin)) : d.margin;
      q.mask = !!q.mask;
      const r = Array.isArray(q.rect) && q.rect.length === 4 && q.rect.every(fin) ? q.rect.map(r3) : d.rect.slice();
      q.rect = [Math.min(r[0], r[2]), Math.min(r[1], r[3]), Math.max(r[0], r[2]), Math.max(r[1], r[3])];
      zones.push(q);
    }
    o.zones = zones.length ? zones : defaults().zones;
    return o;
  }

  // The outline of one feature around (x, y), flat [x, y, …], or null for a dot.
  function outline(pattern, x, y, size, angle) {
    const a = (angle || 0) * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a);
    const put = (p, px, py) => { p.push(x + px * ca - py * sa, y + px * sa + py * ca); };
    const p = [], h = size / 2;
    if (pattern === 'dot') return null;
    if (pattern === 'hex') {
      for (let i = 0; i < 6; i++) { const t = a + i * Math.PI / 3; p.push(x + h * Math.cos(t), y + h * Math.sin(t)); }
      return p;
    }
    if (pattern === 'cross') {
      const m = size / 6;
      for (const [px, py] of [[m, h], [m, m], [h, m], [h, -m], [m, -m], [m, -h], [-m, -h], [-m, -m], [-h, -m], [-h, m], [-m, m], [-m, h]]) put(p, px, py);
      return p;
    }
    // square and diamond are one square, a diamond a quarter turn on
    const t = (pattern === 'diamond' ? a + Math.PI / 4 : a), c2 = Math.cos(t), s2 = Math.sin(t);
    for (const [px, py] of [[-h, -h], [h, -h], [h, h], [-h, h]]) p.push(x + px * c2 - py * s2, y + px * s2 + py * c2);
    return p;
  }
  // Copper area of one feature, mm².
  function areaOf(pattern, size) {
    if (pattern === 'dot') return Math.PI * size * size / 4;
    if (pattern === 'hex') return 3 * Math.sqrt(3) / 8 * size * size;
    if (pattern === 'cross') return 5 / 9 * size * size;
    return size * size;
  }
  // The radius of the circle that holds the feature: clearances are kept from it.
  const radiusOf = (pattern, size) => (pattern === 'dot' || pattern === 'hex' ? size / 2 : size * SQRT2 / 2);

  const segDist = (px, py, x0, y0, x1, y1) => {
    const dx = x1 - x0, dy = y1 - y0, l = dx * dx + dy * dy;
    const t = l ? Math.max(0, Math.min(1, ((px - x0) * dx + (py - y0) * dy) / l)) : 0;
    return Math.hypot(px - x0 - t * dx, py - y0 - t * dy);
  };
  const inRect = (q, x, y, pad = 0) => x >= q[0] - pad && x <= q[2] + pad && y >= q[1] - pad && y <= q[3] + pad;
  const rectDist = (q, x, y) => {
    if (inRect(q, x, y)) return 0;
    const dx = Math.max(q[0] - x, 0, x - q[2]), dy = Math.max(q[1] - y, 0, y - q[3]);
    return Math.hypot(dx, dy);
  };
  const polyDist = (pl, x, y) => {
    let d = Infinity;
    for (let i = 0; i + 3 < pl.length; i += 2) d = Math.min(d, segDist(x, y, pl[i], pl[i + 1], pl[i + 2], pl[i + 3]));
    if (pl.length >= 6) d = Math.min(d, segDist(x, y, pl[pl.length - 2], pl[pl.length - 1], pl[0], pl[1]));
    return d;
  };

  // Place the thieving of every zone. opts.geom: Panel.boardGeom(P, board) for a
  // milled panel (its true outline); P carries the rest (rails, scores, slots,
  // tabs, marks). Returns { on, zones, features, counts, area, findings }.
  function generate(P, settings, opts) {
    const b = normalize(settings.balance);
    const out = { on: !!b.on, zones: [], features: [], counts: { top: 0, bottom: 0, inner: 0 }, area: { top: 0, bottom: 0, inner: 0 }, findings: [] };
    if (!b.on) return out;
    const G = opts && opts.geom, milled = P.settings.method === 'milling';
    // the board's copper and drills, in the board's own frame, for a zone in
    // the free areas of the boards (app-panel.js measures to the real shapes)
    const boardCu = opts && opts.board && typeof opts.board.copperDist === 'function' ? opts.board.copperDist : null;
    const boardDrills = (opts && opts.board && opts.board.drills) || [];
    out.boardFree = !!boardCu;
    const inv = P.boards.map(bd => invert(bd.m));
    const clearanceToScore = Math.max(P.rules.vcutCopper || 0, 0.3);
    // the score lines, as segments in panel mm
    const scoreSegs = P.vscores.filter(v => !v.off).map(v => v.axis === 'x' ? [v.at, v.from, v.at, v.to] : [v.from, v.at, v.to, v.at]);
    // router slots: their centre lines and cutter radius
    const slots = P.routes ? P.routes.slots.filter(q => !q.off && q.pts.length >= 4).map(q => ({ pts: q.pts, r: (Number(q.bit) || P.routes.params.bit) / 2 })) : [];
    // milled: the tabs are board material in the gap, the bites holes
    const tabs = P.mill ? P.mill.tabs.filter(t => !t.off && !t.missing && (t.rect || t.hitRect)).map(t => t.rect || t.hitRect) : [];
    const bites = P.mill ? P.mill.bites : [];
    const K = P.marks;
    // placed features per side, in a coarse grid so a zone does not have to
    // look at every feature already placed to keep its distance
    const CELL = 5;
    const place = { top: { list: [], grid: new Map() }, bottom: { list: [], grid: new Map() }, inner: { list: [], grid: new Map() } };
    const addPlace = (sk, f) => {
      const q = place[sk]; q.list.push(f);
      const key = Math.floor(f.x / CELL) + ',' + Math.floor(f.y / CELL);
      (q.grid.get(key) || q.grid.set(key, []).get(key)).push(f);
    };
    const nearPlace = (sk, x, y, R, clear) => {
      const q = place[sk], qr = R + 3.6 + clear;
      for (let i = Math.floor((x - qr) / CELL); i <= Math.floor((x + qr) / CELL); i++)
        for (let j = Math.floor((y - qr) / CELL); j <= Math.floor((y + qr) / CELL); j++)
          for (const f of q.grid.get(i + ',' + j) || []) if (Math.hypot(x - f.x, y - f.y) < R + f.r + clear) return true;
      return false;
    };
    const sideKeys = z => z.sides === 'both' ? ['top', 'bottom'] : [z.sides];

    for (const [zi, z] of b.zones.entries()) {
      const zr = { id: z.id, where: z.where, count: 0, area: 0, sides: {} };
      out.zones.push(zr);
      if (!z.on) continue;
      const R = radiusOf(z.pattern, z.size), clear = z.clearance, margin = z.margin;
      if (z.size >= Math.min(z.pitchX, z.pitchY) - 1e-9) {
        zr.why = `The ${z.size} mm features would touch on a ${Math.min(z.pitchX, z.pitchY)} mm pitch: make them smaller or the pitch wider.`;
        out.findings.push({ level: 'error', text: `Copper balance zone ${zi + 1}: a ${z.size} mm feature on a ${Math.min(z.pitchX, z.pitchY)} mm pitch would touch its neighbours. Make the feature smaller or the pitch wider.` });
        continue;
      }
      // the box the zone can reach: the panel, narrowed to the rails or the rectangle
      let box = [0, 0, P.w, P.h];
      if (z.where === 'area') box = [Math.max(0, z.rect[0]), Math.max(0, z.rect[1]), Math.min(P.w, z.rect[2]), Math.min(P.h, z.rect[3])];
      if (z.where === 'rails') {
        const rs = P.rails;
        // the rails as boxes, and the box that holds them all for the loop
        if (!rs.length) {
          zr.why = 'This panel has no rails: Frame is None, or only rails on the other pair of sides. Pick the whole free panel or a rectangle here, or add rails on the Frame tab.';
          out.findings.push({ level: 'info', text: `Copper balance zone ${zi + 1} is on the rails, but this panel has no rails.` });
          continue;
        }
        box = [Math.min(...rs.map(q => q[0])), Math.min(...rs.map(q => q[1])), Math.max(...rs.map(q => q[2])), Math.max(...rs.map(q => q[3]))];
      }
      // rail text strokes as boxes to keep out of
      const textBoxes = [];
      if (K && K.texts.length) for (const t of K.texts) {
        if (t.missing) continue;
        const st = P.textStrokes(t, P, (opts && opts.sourceName) || '');
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const pl of st.lines) for (let i = 0; i + 1 < pl.length; i += 2) { x0 = Math.min(x0, pl[i]); x1 = Math.max(x1, pl[i]); y0 = Math.min(y0, pl[i + 1]); y1 = Math.max(y1, pl[i + 1]); }
        if (x1 > x0) textBoxes.push([x0, y0, x1, y1]);
      }
      const inBoard = z.where === 'boards';
      const fitted = (x, y) => {
        // inside the panel, the zone and its own margin
        if (x < margin || y < margin || x > P.w - margin || y > P.h - margin) return false;
        if (z.where === 'area') { if (x < box[0] + margin || x > box[2] - margin || y < box[1] + margin || y > box[3] - margin) return false; }
        else if (z.where === 'rails') { if (!P.rails.some(q => inRect(q, x, y, -margin))) return false; }
        else if (z.where === 'gaps') { if (P.rails.some(q => inRect(q, x, y, clear + R))) return false; }
        // clear of every board at its cut line (the score's box or the routed
        // outline) — or, for a board zone, inside one, in a copper-free spot
        let onBoard = false;
        for (let i = 0; i < P.boards.length; i++) {
          const bd = P.boards[i], reach = R + clear;
          if (x < bd.bb[0] - reach || x > bd.bb[2] + reach || y < bd.bb[1] - reach || y > bd.bb[3] + reach) continue;
          let inside, edge;
          if (!milled) { const d = rectDist(bd.bb, x, y); inside = d <= 0; edge = inside ? Math.min(x - bd.bb[0], bd.bb[2] - x, y - bd.bb[1], bd.bb[3] - y) : d; }
          else { const d = G ? copyDist(G, inv[i], x, y, reach) : Infinity; inside = d <= 0; edge = inside ? Math.min(x - bd.bb[0], bd.bb[2] - x, y - bd.bb[1], bd.bb[3] - y) : d; }
          if (inside) {
            if (!inBoard || edge < reach) return false;
            // the real copper and drills of the board, at this spot
            if (!boardCu) return false;
            const [bx, by] = apply(inv[i], x, y);
            if (boardCu(bx, by, reach) < reach) return false;
            for (const h of boardDrills) if (Math.hypot(bx - h.x, by - h.y) < reach + h.d / 2) return false;
            onBoard = true;
          } else if (inBoard) continue;
          else if (edge < reach) return false;
        }
        if (inBoard && !onBoard) return false;
        // score lines (copper may not come near a groove)
        const sc = Math.max(clear, clearanceToScore);
        for (const s of scoreSegs) if (segDist(x, y, s[0], s[1], s[2], s[3]) < R + sc) return false;
        // router slots and milled tabs / bites
        for (const q of slots) if (polyDist(q.pts, x, y) < R + q.r + clear) return false;
        for (const q of tabs) if (rectDist(q, x, y) < R + clear) return false;
        for (const h of bites) if (Math.hypot(x - h.x, y - h.y) < R + h.d / 2 + clear) return false;
        if (K) {
          // a fiducial's clear area stays free of copper
          for (const f of K.fids) if (Math.hypot(x - f.x, y - f.y) < R + K.params.fid.clear / 2 + clear) return false;
          for (const t of K.tools) if (Math.hypot(x - t.x, y - t.y) < R + K.params.tool.d / 2 + clear) return false;
        }
        for (const h of P.holes || []) if (Math.hypot(x - h.x, y - h.y) < R + h.d / 2 + clear) return false;
        for (const q of textBoxes) if (rectDist(q, x, y) < R + clear) return false;
        // other zones' features, on a side they share
        for (const sk of sideKeys(z)) if (nearPlace(sk, x, y, R, clear)) return false;
        return true;
      };
      // the lattice starts at the panel's corner and steps by the pitch; an odd
      // row can shift half a step, so the dots nest instead of lining up
      const px = z.pitchX, py = z.pitchY;
      const i0 = Math.max(0, Math.floor(box[0] / px)), i1 = Math.ceil(box[2] / px);
      const j0 = Math.max(0, Math.floor(box[1] / py)), j1 = Math.ceil(box[3] / py);
      let n = 0;
      for (let j = j0; j <= j1 && n < FEATURE_MAX; j++) {
        const off = z.stagger && j % 2 ? px / 2 : 0;
        for (let i = i0; i <= i1 && n < FEATURE_MAX; i++) {
          const x = i * px + px / 2 + off, y = j * py + py / 2;
          if (x < box[0] || x > box[2] || y < box[1] || y > box[3]) continue;
          if (!fitted(x, y)) continue;
          for (const sk of sideKeys(z)) {
            const f = { x: r3(x), y: r3(y), side: sk, shape: z.pattern, size: z.size, angle: z.angle, zone: zi, r: R, mask: !!z.mask };
            if (z.pattern !== 'dot') f.pts = outline(z.pattern, x, y, z.size, z.angle).map(r3);
            out.features.push(f); addPlace(sk, { x, y, r: R }); zr.count++; zr.sides[sk] = (zr.sides[sk] || 0) + 1;
            out.counts[sk]++; out.area[sk] += areaOf(z.pattern, z.size);
            n++;
          }
        }
      }
      if (inBoard && !boardCu) zr.why = 'The board\'s copper is not available for this design, so the free areas of the boards cannot be used.';
      if (!zr.count && !zr.why) zr.why = 'No spot fits a ' + z.size + ' mm ' + (z.pattern === 'dot' ? 'dot' : z.pattern) + ' with ' + z.clearance + ' mm clearance and ' + z.margin + ' mm margin here'
        + (z.where === 'rails' ? ': the rails are too narrow or too full of fiducials, holes and slots. Try the whole free panel, a smaller feature or less margin.' : z.where === 'gaps' ? ': a V-cut panel without a gap has no gap area. Use the rails or the whole free panel.' : z.where === 'boards' ? ': every free spot in the boards is smaller than the feature and its clearance, or the boards are fully covered by copper.' : ': the zone is too small for the feature, clearance and margin.');
      zr.area = r3(zr.count * areaOf(z.pattern, z.size));
      zr.features = zr.count;
      if (n >= FEATURE_MAX) out.findings.push({ level: 'warn', text: `Copper balance zone ${zi + 1} has more than ${FEATURE_MAX} features: the rest of the area is left empty. Widen the pitch or make the zone smaller.` });
    }
    const total = out.features.length;
    if (!total) out.findings.push({ level: 'warn', text: 'Copper balance is on, but no feature fits: the zones are too small for the feature and its clearance, or the clearance leaves no room.' });
    else out.findings.push({ level: 'info', text: `Copper balance: ${out.counts.top} on the top, ${out.counts.bottom} on the bottom${out.counts.inner ? `, ${out.counts.inner} on inner layers` : ''}; ${r3(out.area.top + out.area.bottom + out.area.inner)} mm² of copper added.` });
    for (const k of ['top', 'bottom', 'inner']) out.area[k] = r3(out.area[k]);
    return out;
  }

  return { PATTERNS, WHERES, SIDES, defaults, normalize, generate, outline, areaOf, radiusOf, zoneDefaults };
});
