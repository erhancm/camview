/* CAMView — copper balancing / thieving for panels.
 *
 * Copper thieving adds small disconnected copper features to the empty parts of
 * a panel so the plating current spreads evenly over the panel: without it the
 * rails and the gaps plate faster than the boards, and the copper thickness on
 * the boards comes out uneven. The patterns here are the usual thieving shapes
 * (dots, squares, diamonds, crosses, hexagons, triangles) placed on a pitch
 * (with an optional half-step stagger), plus rib patterns borrowed from
 * 3D-printing slicers: lines, grid, zig zag, gyroid waves, honeycomb and
 * concentric rings. A zone can also be given a target copper fill %: the pitch
 * is then solved from the pattern's area so the lattice covers that share of
 * the zone's free area, and the achieved % is reported.
 *
 * A feature is placed only where it clears the panel edge by the zone's margin
 * and every board edge, score line, router slot, tab, fiducial clear area,
 * tooling hole and drill hit by its clearance. Rail texts are not an obstacle:
 * copper under silkscreen is normal, and on a narrow rail a text would otherwise
 * block the whole rail. Nothing of a board is changed: the thieving is the
 * panel's own copper, added on export.
 *
 * Pure data in / data out: no DOM. Loaded as a classic script
 * (window.PanelBalance) and via require() in the Node tests.
 */
(function (root, factory) {
  const req = n => (typeof require === 'function' ? require(n) : null);
  const api = factory(
    root.PanelProfiles || req('./panel-profiles.js'),
    root.PanelGeom || req('./panel-geom.js'),
    root.PanelBalanceRibs || req('./panel-balance-ribs.js')
  );
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PanelBalance = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (PP, PanelGeom, Ribs) {
  'use strict';
  const { copyDist, invert } = PanelGeom;
  const { RIB, polyLen, ribPaths, sampleRuns } = Ribs;

  const PATTERNS = {
    dot: 'Dots', square: 'Squares', diamond: 'Diamonds', cross: 'Crosses', hex: 'Hexagons', tri: 'Triangles',
    line: 'Lines', grid: 'Grid', zig: 'Zig Zag', wave: 'Gyroid waves', honey: 'Honeycomb', ring: 'Concentric',
  };

  const WHERES = { rails: 'The rails', gaps: 'The gaps', panel: 'The whole free panel' };
  const SIDES = { top: 'Top', bottom: 'Bottom', both: 'Top and bottom', inner: 'Inner layers' };
  const ZONE_MAX = 4, FEATURE_MAX = 30000, RIB_SAMPLES = 220000, AREA_SAMPLES = 40000;
  const SQRT2 = Math.SQRT2, SQRT3 = Math.sqrt(3);

  function zoneDefaults(where) {
    return {
      id: '', on: true, where: where || 'rails', sides: 'both',
      pattern: 'dot', size: 1, pitchX: 2.5, pitchY: 2.5, angle: 0, stagger: false, fill: 0,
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
      q.fill = fin(q.fill) ? Math.min(90, Math.max(0, +q.fill)) : 0;
      q.clearance = fin(q.clearance) ? Math.min(5, Math.max(0, +q.clearance)) : d.clearance;
      q.margin = fin(q.margin) ? Math.min(20, Math.max(0, +q.margin)) : d.margin;
      q.mask = !!q.mask;
      zones.push(q);
    }
    o.zones = zones.length ? zones : defaults().zones;
    return o;
  }

  // The outline of one feature around (x, y), flat [x, y, …], or null for a dot.
  // A triangle points up, or down when `flip` is set (alternate rows nest).
  function outline(pattern, x, y, size, angle, flip) {
    const a = (angle || 0) * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a);
    const put = (p, px, py) => { p.push(x + px * ca - py * sa, y + px * sa + py * ca); };
    const p = [], h = size / 2;
    if (pattern === 'dot') return null;
    if (pattern === 'tri') {
      const r = size / SQRT3, s = flip ? -1 : 1;
      for (const [px, py] of [[0, r], [-h, -r / 2], [h, -r / 2]]) put(p, px, py * s);
      return p;
    }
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
    if (pattern === 'tri') return Math.sqrt(3) / 4 * size * size;
    if (pattern === 'cross') return 5 / 9 * size * size;
    return size * size;
  }
  // The radius of the circle that holds the feature: clearances are kept from it.
  const radiusOf = (pattern, size) => (pattern === 'dot' || pattern === 'hex' ? size / 2
    : pattern === 'tri' ? size / SQRT3 : size * SQRT2 / 2);

  // Share of the plane the infinite pattern covers at a given size and pitch
  // (for the fill % solve). Rib patterns: exact for lines, grid and zig; wave,
  // honeycomb and rings are close approximations (the achieved % is measured).
  function density(pattern, size, px, py) {
    if (RIB[pattern]) {
      if (pattern === 'line') return Math.min(1, size / py);
      if (pattern === 'zig') { const hx = px / 2; return Math.min(1, size * Math.hypot(hx, py) / (hx * py)); }
      if (pattern === 'wave') { const A = 0.32 * py, L = 2 * px; return Math.min(1, size * Math.sqrt(1 + Math.pow(2 * Math.PI * A / L, 2)) / py); }
      if (pattern === 'honey') { const p = (px + py) / 2; return Math.min(1, 3 * 0.6204032394 * p * size / (p * p)); }
      return Math.min(1, 1 - Math.max(0, 1 - size / px) * Math.max(0, 1 - size / py)); // grid, ring
    }
    return Math.min(1, areaOf(pattern, size) / (px * py));
  }
  // The square pitch that lands on a target fill (fraction 0–1) for a feature
  // size, or the tightest pitch some pitch/feature allows when it cannot.
  function solvePitch(pattern, size, target) {
    const pMin = size + 0.02;
    if (density(pattern, size, pMin, pMin) <= target) return pMin;
    let lo = pMin, hi = pMin;
    while (hi < 20 && density(pattern, size, hi, hi) > target) hi *= 2;
    for (let k = 0; k < 28; k++) { const m = (lo + hi) / 2; if (density(pattern, size, m, m) > target) lo = m; else hi = m; }
    return hi;
  }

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
  // milled panel (its true outline), or (i) -> geom for a mixed panel whose
  // boards have their own outlines; P carries the rest (rails, scores, slots,
  // tabs, marks). Returns { on, zones, features, counts, area, findings }.
  function generate(P, settings, opts) {
    const b = normalize(settings.balance);
    const out = { on: !!b.on, zones: [], features: [], counts: { top: 0, bottom: 0, inner: 0 }, area: { top: 0, bottom: 0, inner: 0 }, findings: [] };
    if (!b.on) return out;
    const gOpt = opts && opts.geom, milled = P.settings.method === 'milling';
    const G = typeof gOpt === 'function' ? null : gOpt;
    const geoms = typeof gOpt === 'function' ? P.boards.map((_, i) => gOpt(i)) : null;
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
    // `zi` is the zone asking: its own features are on its pitch and must not
    // block each other (clearance is from the boards and the other zones)
    const nearPlace = (sk, x, y, R, clear, zi) => {
      const q = place[sk], qr = R + 3.6 + clear;
      for (let i = Math.floor((x - qr) / CELL); i <= Math.floor((x + qr) / CELL); i++)
        for (let j = Math.floor((y - qr) / CELL); j <= Math.floor((y + qr) / CELL); j++)
          for (const f of q.grid.get(i + ',' + j) || []) if (f.zone !== zi && Math.hypot(x - f.x, y - f.y) < R + f.r + clear) return true;
      return false;
    };
    const sideKeys = z => z.sides === 'both' ? ['top', 'bottom'] : [z.sides];

    for (const [zi, z] of b.zones.entries()) {
      const zr = { id: z.id, where: z.where, count: 0, area: 0, sides: {} };
      out.zones.push(zr);
      if (!z.on) continue;
      const rib = !!RIB[z.pattern], clear = z.clearance, margin = z.margin;
      const R = rib ? z.size / 2 : radiusOf(z.pattern, z.size);
      let px = z.pitchX, py = z.pitchY;
      // the box the zone can reach: the panel, narrowed to the rails
      let box = [0, 0, P.w, P.h];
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
      const free = (x, y, R) => {
        // inside the panel, the zone and its own margin
        if (x < margin || y < margin || x > P.w - margin || y > P.h - margin) return false;
        if (z.where === 'rails') { if (!P.rails.some(q => inRect(q, x, y, -margin))) return false; }
        else if (z.where === 'gaps') { if (P.rails.some(q => inRect(q, x, y, clear + R))) return false; }
        // clear of every board at its cut line (the score's box or the routed outline)
        for (let i = 0; i < P.boards.length; i++) {
          const bd = P.boards[i], reach = R + clear;
          if (x < bd.bb[0] - reach || x > bd.bb[2] + reach || y < bd.bb[1] - reach || y > bd.bb[3] + reach) continue;
          if (!milled) { if (rectDist(bd.bb, x, y) < reach) return false; }
          else { const Gi = geoms ? geoms[i] : G; if (Gi && copyDist(Gi, inv[i], x, y, reach) < reach) return false; }
        }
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
        return true;
      };
      // the zone's free area where copper may sit (RR = 0) or where a feature's
      // centre may sit (RR = R), sampled on a grid: the achieved fill is placed
      // copper over the first, and their ratio is how much the edges cost
      const sampleArea = RR => {
        const boxArea = (box[2] - box[0]) * (box[3] - box[1]);
        if (!(boxArea > 0)) return 0;
        const h = Math.max(0.2, Math.sqrt(boxArea / AREA_SAMPLES));
        let c = 0;
        for (let x = box[0] + h / 2; x < box[2]; x += h)
          for (let y = box[1] + h / 2; y < box[3]; y += h) if (free(x, y, RR)) c++;
        return c * h * h;
      };
      const avail = sampleArea(0);
      if (z.fill > 0) {
        // a target fill % solves the pitch from the pattern's area, corrected by
        // the share of the free area a feature's centre can use; the size and
        // the gap stay the user's, as a slicer picks spacing from a density
        const ratio = avail > 0 ? Math.max(0.05, Math.min(1, sampleArea(R) / avail)) : 1;
        const eff = Math.min(0.98, z.fill / 100 / ratio);
        const p = solvePitch(z.pattern, z.size, eff);
        px = py = p; zr.target = z.fill;
        const nominal = density(z.pattern, z.size, px, py);
        if (nominal < eff - 0.005) out.findings.push({ level: 'warn', text: `Copper balance zone ${zi + 1} asks for ${z.fill}% fill, but ${z.size} mm ${PATTERNS[z.pattern].toLowerCase()} cover at most ${r3(nominal * ratio * 100)}% of its free area on the tightest spacing (${r3(px)} mm pitch). Make the feature smaller or lower the target.` });
      }
      const pmin = z.pattern === 'line' ? py : Math.min(px, py);
      if (z.size >= pmin - 1e-9) {
        zr.why = `The ${r3(z.size)} mm ${rib ? 'lines' : 'features'} would touch on a ${r3(pmin)} mm pitch: make them smaller or the pitch wider.`;
        out.findings.push({ level: 'error', text: `Copper balance zone ${zi + 1}: ${r3(z.size)} mm ${rib ? 'lines' : 'features'} on a ${r3(pmin)} mm pitch would touch their neighbours. Make the feature smaller or the pitch wider.` });
        continue;
      }
      const sides = sideKeys(z);
      // other zones' features, on a side they share
      const fitted = (x, y) => free(x, y, R) && !sides.some(sk => nearPlace(sk, x, y, R, clear, zi));
      // place the zone on a given pitch: features (not yet committed) and area
      const attempt = (px, py) => {
        const fs = [];
        let n = 0, area = 0, gH = 0, gV = 0;
        if (rib) {
          // ribs: sample each raw run and keep the stretches that fit
          const paths = ribPaths(z.pattern, z, px, py, box);
          let rawLen = 0;
          for (const pl of paths) rawLen += polyLen(pl);
          let step = Math.min(0.25, Math.max(0.1, Math.min(px, py) / 8));
          if (rawLen / step > RIB_SAMPLES) step = rawLen / RIB_SAMPLES;
          const minLen = Math.max(step, 0.2);
          for (const pl of paths) {
            if (n >= FEATURE_MAX) break;
            for (const run of sampleRuns(pl, step, fitted, minLen)) {
              if (n >= FEATURE_MAX) break;
              const pts = run.pts.map(r3);
              if (z.pattern === 'grid') {
                if (Math.abs(pts[pts.length - 2] - pts[0]) >= Math.abs(pts[pts.length - 1] - pts[1])) gH += run.len; else gV += run.len;
              }
              for (const sk of sides) {
                fs.push({ x: pts[0], y: pts[1], side: sk, shape: z.pattern, size: z.size, angle: z.angle, zone: zi, r: r3(R), w: z.size, mask: !!z.mask, pts });
                n++; area += run.len * z.size;
              }
            }
          }
        } else {
          // the lattice starts at the panel's corner and steps by the pitch; an
          // odd row can shift half a step, so the dots nest instead of lining up
          const i0 = Math.max(0, Math.floor(box[0] / px)), i1 = Math.ceil(box[2] / px);
          const j0 = Math.max(0, Math.floor(box[1] / py)), j1 = Math.ceil(box[3] / py);
          for (let j = j0; j <= j1 && n < FEATURE_MAX; j++) {
            const off = z.stagger && j % 2 ? px / 2 : 0;
            for (let i = i0; i <= i1 && n < FEATURE_MAX; i++) {
              const x = i * px + px / 2 + off, y = j * py + py / 2;
              if (x < box[0] || x > box[2] || y < box[1] || y > box[3]) continue;
              if (!fitted(x, y)) continue;
              const fa = areaOf(z.pattern, z.size);
              for (const sk of sides) {
                const f = { x: r3(x), y: r3(y), side: sk, shape: z.pattern, size: z.size, angle: z.angle, zone: zi, r: R, mask: !!z.mask };
                if (z.pattern !== 'dot') f.pts = outline(z.pattern, x, y, z.size, z.angle, z.pattern === 'tri' && (j & 1)).map(r3);
                fs.push(f); n++; area += fa;
              }
            }
          }
        }
        // a grid's crossings are covered by both directions: take the overlap out
        if (rib && z.pattern === 'grid' && avail > 0) {
          const w = z.size;
          area = Math.max(0, (gH + gV) * w - gH * gV * w * w / avail) * sides.length;
        }
        return { fs, n, area };
      };
      let best = null, bestPx = px, bestPy = py, bestErr = Infinity;
      for (let pass = 0; pass < (z.fill > 0 ? 3 : 1); pass++) {
        const a = attempt(bestPx, bestPy), got = avail > 0 ? a.area / sides.length / avail : 0;
        const err = Math.abs(got - z.fill / 100);
        if (err < bestErr) { best = a; bestErr = err; px = bestPx; py = bestPy; }
        if (!(z.fill > 0 && avail > 0 && got > 0.003 && err > 0.012 && got < 0.97)) break;
        // land closer: scale the effective density by how far off we were
        const eff = Math.min(0.98, density(z.pattern, z.size, bestPx, bestPy) * (z.fill / 100) / got);
        bestPx = bestPy = solvePitch(z.pattern, z.size, eff);
      }
      for (const f of best.fs) {
        out.features.push(f); zr.count++;
        zr.sides[f.side] = (zr.sides[f.side] || 0) + 1;
        const fa = f.w != null ? polyLen(f.pts) * f.size : areaOf(z.pattern, z.size);
        out.counts[f.side]++; out.area[f.side] += fa;
      }
      // only later zones need to keep clear of what this one placed
      if (b.zones.slice(zi + 1).some(q => q.on)) {
        for (const f of best.fs) {
          if (f.w != null) for (let i = 0; i < f.pts.length; i += 2) addPlace(f.side, { x: f.pts[i], y: f.pts[i + 1], r: R, zone: zi });
          else addPlace(f.side, { x: f.x, y: f.y, r: R, zone: zi });
        }
      }
      const n = best.n, placed = best.area;
      if (!zr.count && !zr.why) zr.why = 'No spot fits a ' + z.size + ' mm ' + (z.pattern === 'dot' ? 'dot' : z.pattern) + ' with ' + z.clearance + ' mm clearance and ' + z.margin + ' mm margin here'
        + (z.where === 'rails' ? ': the rails are too narrow or too full of fiducials, holes and slots. Try the whole free panel, a smaller feature or less margin.' : z.where === 'gaps' ? ': a V-cut panel without a gap has no gap area. Use the rails or the whole free panel.' : ': the free panel area is too small for the feature, clearance and margin.');
      zr.area = r3(placed);
      zr.features = zr.count;
      zr.size = z.size; zr.pitchX = r3(px); zr.pitchY = r3(py);
      zr.avail = r3(avail);
      zr.fill = avail > 0 ? Math.round(placed / sides.length / avail * 1000) / 10 : 0;
      if (n >= FEATURE_MAX) out.findings.push({ level: 'warn', text: `Copper balance zone ${zi + 1} has more than ${FEATURE_MAX} features: the rest of the area is left empty. Widen the pitch or make the zone smaller.` });
    }
    const total = out.features.length;
    if (!total) out.findings.push({ level: 'warn', text: 'Copper balance is on, but no feature fits: the zones are too small for the feature and its clearance, or the clearance leaves no room.' });
    else out.findings.push({ level: 'info', text: `Copper balance: ${out.counts.top} on the top, ${out.counts.bottom} on the bottom${out.counts.inner ? `, ${out.counts.inner} on inner layers` : ''}; ${r3(out.area.top + out.area.bottom + out.area.inner)} mm² of copper added.` });
    for (const k of ['top', 'bottom', 'inner']) out.area[k] = r3(out.area[k]);
    return out;
  }

  return { PATTERNS, WHERES, SIDES, RIB, defaults, normalize, generate, outline, areaOf, radiusOf, density, solvePitch, zoneDefaults };
});
