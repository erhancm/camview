/* CAMView — automatic layout of mixed panel members (board blocks).
 *
 * Pure geometry, no DOM: works on member blocks (w × h in mm, including the
 * gaps between their copies). Compares a few packing orders, quarter-turn
 * orientations and width budgets, and scores each panel by area, cut length
 * and left/right + top/bottom mass balance. The caller applies at/rot and
 * re-runs the normal layout/DRC checks.
 *
 * Classic script (window.PanelAuto) and require() in the Node tests. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PanelAuto = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const EPS = 1e-6;

  // Size of one member block: its copies in a near-square grid, each copy
  // turned by rot, with gapX/gapY between copies. Same formula as
  // panel.js layoutMembers.
  function memberBlock(bb, copies, rot, gapX, gapY) {
    const bw = bb[2] - bb[0], bh = bb[3] - bb[1];
    const quarter = rot === 90 || rot === 270;
    const fw = quarter ? bh : bw, fh = quarter ? bw : bh;
    const cols = Math.ceil(Math.sqrt(copies)), rows = Math.ceil(copies / cols);
    return {
      bw, bh, fw, fh, cols, rows, count: copies,
      w: cols * fw + (cols - 1) * gapX,
      h: rows * fh + (rows - 1) * gapY,
    };
  }

  // Put a rectangle on a skyline profile. Skyline segments hold the height
  // already used between x0 and x1; a rectangle spans [x0, x1] at height y.
  function skylinePut(sky, x0, x1, y) {
    const out = [];
    for (const s of sky) {
      if (s.x1 <= x0 + EPS || s.x0 >= x1 - EPS) { out.push(s); continue; }
      if (s.x0 < x0 - EPS) out.push({ x0: s.x0, x1: x0, y: s.y });
      if (s.x1 > x1 + EPS) out.push({ x0: x1, x1: s.x1, y: s.y });
    }
    out.push({ x0, x1, y });
    out.sort((a, b) => a.x0 - b.x0);
    const merged = [];
    for (const s of out) {
      const last = merged[merged.length - 1];
      if (last && Math.abs(last.y - s.y) < EPS && Math.abs(last.x1 - s.x0) < EPS) last.x1 = s.x1;
      else merged.push({ x0: s.x0, x1: s.x1, y: s.y });
    }
    return merged;
  }

  // Bottom-left skyline packer with a width cap. Rectangles are inflated by
  // gapX/gapY on the right/top so neighbours keep the configured gaps; the
  // placed coordinates and the reported content size use the real sizes.
  function skylinePack(items, W, gapX, gapY) {
    const placed = [];
    const span = W === Infinity ? items.reduce((a, it) => a + it.w + gapX, gapX) : W;
    let sky = [{ x0: 0, x1: span, y: 0 }];
    for (const it of items) {
      const wi = it.w + gapX, hi = it.h + gapY;
      const xs = new Set([0]);
      for (const s of sky) {
        xs.add(s.x0);
        if (s.x1 < span - EPS) xs.add(Math.max(0, s.x1 - wi));
      }
      let best = null;
      for (const x of xs) {
        if (x < -EPS) continue;
        if (x + it.w > W + EPS) continue;
        const xe = x + wi;
        let y = 0;
        for (const s of sky) if (s.x0 < xe - EPS && s.x1 > x + EPS) y = Math.max(y, s.y);
        if (!best || y < best.y - EPS || (Math.abs(y - best.y) <= EPS && x < best.x - EPS)) best = { x, y };
      }
      if (!best) return null;
      sky = skylinePut(sky, best.x, best.x + wi, best.y + hi);
      placed.push(Object.assign({}, it, { x: best.x, y: best.y }));
    }
    return placed;
  }

  function uniq(list) {
    const seen = new Set(), out = [];
    for (const v of list) {
      const k = v.toFixed(4);
      if (!seen.has(k)) { seen.add(k); out.push(v); }
    }
    return out;
  }

  // Metrics of one arrangement. padX/padY are the rails plus rail gaps around
  // the content; they are part of the real panel size.
  function metrics(placed, ctx) {
    const { gapX, gapY, padX, padY, method } = ctx;
    let cw = 0, ch = 0, mass = 0, mx = 0, my = 0, blockArea = 0;
    for (const p of placed) {
      cw = Math.max(cw, p.x + p.w);
      ch = Math.max(ch, p.y + p.h);
      const a = p.w * p.h;
      blockArea += a; mass += a;
      mx += a * (p.x + p.w / 2);
      my += a * (p.y + p.h / 2);
    }
    if (cw <= 0) cw = 0;
    if (ch <= 0) ch = 0;
    const panelW = cw + padX, panelH = ch + padY;
    // Cut length: V-cut lines run edge to edge, one per distinct board edge
    // coordinate inside the panel where material lies on both sides and the
    // line does not cut through another placed block (same rule as the
    // V-score generator); milled panels pay for the routed outer contour (the
    // copies' own contours are fixed by the board).
    // Copies are the real boxes a score must not cut through; a member with
    // copy-grid metadata is expanded to its placed copies, otherwise its
    // block is treated as one copy.
    const copies = [];
    for (const p of placed) {
      if (p.cols && p.fw) {
        const n = p.count || p.cols * p.rows;
        for (let r = 0; r < p.rows; r++) for (let c = 0; c < p.cols; c++) {
          if (r * p.cols + c >= n) continue;
          copies.push({ x: p.x + c * (p.fw + gapX), y: p.y + r * (p.fh + gapY), w: p.fw, h: p.fh });
        }
      } else copies.push({ x: p.x, y: p.y, w: p.w, h: p.h });
    }
    const xMap = new Map(), yMap = new Map();
    const addEdge = (map, v) => { const k = v.toFixed(6); if (!map.has(k)) map.set(k, v); };
    for (const p of copies) {
      for (const x of [p.x, p.x + p.w]) if (x > EPS && x < cw - EPS) addEdge(xMap, x);
      for (const y of [p.y, p.y + p.h]) if (y > EPS && y < ch - EPS) addEdge(yMap, y);
    }
    const xEdges = [...xMap.values()], yEdges = [...yMap.values()];
    const validLine = (c, axis) => {
      for (const p of copies) {
        if (axis === 'x' ? (p.x + EPS < c && c < p.x + p.w - EPS) : (p.y + EPS < c && c < p.y + p.h - EPS)) return false;
      }
      let low = false, high = false;
      for (const p of copies) {
        if (axis === 'x' ? p.x + p.w <= c + EPS : p.y + p.h <= c + EPS) low = true;
        if (axis === 'x' ? p.x >= c - EPS : p.y >= c - EPS) high = true;
      }
      return low && high;
    };
    const xLines = xEdges.filter(c => validLine(c, 'x')).length + (padX > EPS ? 2 : 0);
    const yLines = yEdges.filter(c => validLine(c, 'y')).length + (padY > EPS ? 2 : 0);
    const scoreLines = method === 'vcut' ? { x: xLines, y: yLines } : { x: 0, y: 0 };
    const cutLen = method === 'vcut'
      ? xLines * panelH + yLines * panelW + 2 * (panelW + panelH)
      : 2 * (panelW + panelH);
    // Geometric mass balance: an off-centre layout bends and twists more in
    // reflow and assembly. 0 = centred, 1 = all weight at one edge.
    const cx = mass ? mx / mass : cw / 2, cy = mass ? my / mass : ch / 2;
    const bx = cw > 0 ? Math.abs(cx - cw / 2) / (cw / 2) : 0;
    const by = ch > 0 ? Math.abs(cy - ch / 2) / (ch / 2) : 0;
    const warp = (bx + by) / 2;
    return {
      w: panelW, h: panelH, contentW: cw, contentH: ch,
      area: panelW * panelH,
      blockArea,
      blank: Math.max(0, cw * ch - blockArea) + (panelW * panelH - cw * ch),
      cutLen: +cutLen.toFixed(4), scoreLines, warp: +warp.toFixed(6),
      aspect: ch > 0 ? cw / ch : 0,
    };
  }

  function orientVariants(m) {
    const vs = m.variants && m.variants.length ? m.variants : [{ rot: m.rot || 0, w: m.w, h: m.h }];
    const out = [];
    for (const v of vs) if (!out.some(q => q.rot === v.rot && Math.abs(q.w - v.w) < EPS && Math.abs(q.h - v.h) < EPS)) out.push(v);
    return out;
  }

  // Plan an arrangement. Input:
  // { members: [{ id, w, h, rot?, variants?: [{ rot, w, h }] }],
  //   gapX, gapY, padX, padY, method }
  // Returns { placements: [{ id, x, y, rot, w, h }], metrics, base, compared, reason }.
  function arrange(input) {
    const members = (input.members || []).filter(m => m && m.w > 0 && m.h > 0);
    const ctx = {
      gapX: Math.max(0, +input.gapX || 0), gapY: Math.max(0, +input.gapY || 0),
      padX: Math.max(0, +input.padX || 0), padY: Math.max(0, +input.padY || 0),
      method: input.method === 'milling' ? 'milling' : 'vcut',
    };
    if (!members.length) return null;
    const n = members.length;
    const variants = members.map(orientVariants);
    const copy = items => items.map(it => Object.assign({}, it));

    // Baseline: the previous automatic flow (left to right, bottom aligned,
    // in member order, current orientation).
    const flow = [];
    let cursor = 0;
    for (let i = 0; i < n; i++) {
      const v = variants[i][0];
      flow.push(Object.assign({ id: members[i].id }, v, { x: cursor, y: 0 }));
      cursor += v.w + ctx.gapX;
    }
    const base = metrics(flow, ctx);

    // Candidate orderings: input, area/side/height sizes, both directions.
    const keys = [
      (a, b) => a.idx - b.idx,
      (a, b) => (b.w * b.h) - (a.w * a.h) || a.idx - b.idx,
      (a, b) => (a.w * a.h) - (b.w * b.h) || a.idx - b.idx,
      (a, b) => Math.max(b.w, b.h) - Math.max(a.w, a.h) || a.idx - b.idx,
      (a, b) => b.w - a.w || a.idx - b.idx,
      (a, b) => b.h - a.h || a.idx - b.idx,
      (a, b) => a.h - b.h || a.idx - b.idx,
    ];
    const combos = [];
    if (n <= 5) {
      const total = 1 << n;
      for (let mask = 0; mask < total; mask++) {
        const pick = [];
        for (let i = 0; i < n; i++) pick.push(variants[i][Math.min(mask & (1 << i) ? 1 : 0, variants[i].length - 1)]);
        // ignore masks that only differ on members with a single variant
        const sig = pick.map(v => v.rot + ':' + v.w.toFixed(3) + ':' + v.h.toFixed(3)).join('|');
        if (combos.some(c => c.sig === sig)) continue;
        combos.push({ sig, pick });
      }
    } else {
      const cur = variants.map(v => v[0]);
      combos.push({ sig: 'current', pick: cur });
      const fit = variants.map(v => v.reduce((a, b) => (b.w * b.h < a.w * a.h ? b : a)));
      combos.push({ sig: 'area', pick: fit });
      const short = variants.map(v => v.reduce((a, b) => (b.h < a.h - EPS ? b : a)));
      combos.push({ sig: 'short', pick: short });
    }

    const candidates = [];
    for (const combo of combos) {
      const baseItems = members.map((m, i) => Object.assign({ id: m.id, idx: i }, combo.pick[i]));
      for (const key of keys) {
        const order = baseItems.slice().sort(key);
        const totalA = order.reduce((a, it) => a + it.w * it.h, 0);
        const totalW = order.reduce((a, it) => a + it.w + ctx.gapX, -ctx.gapX);
        const maxW = Math.max(...order.map(it => it.w));
        const widths = uniq([
          maxW, totalW, maxW + ctx.gapX,
          ...[0.5, 0.66, 0.75, 1, 1.25, 1.5, 2, 3].map(r => Math.sqrt(totalA * r)),
        ].filter(w => w > 0));
        for (const W of widths) {
          const placed = skylinePack(order, W, ctx.gapX, ctx.gapY);
          if (!placed) continue;
          // Normalize to the content origin (the packer starts at 0 anyway).
          const m = metrics(placed, ctx);
          const rotCount = placed.reduce((a, p, i) => a + (p.rot !== variants[members.findIndex(q => q.id === p.id)][0].rot ? 1 : 0), 0);
          candidates.push({ placed, metrics: m, rotCount, orderSig: order.map(o => o.idx).join(',') });
        }
      }
    }
    // Deduplicate identical layouts (same placements and orientations).
    const seen = new Set(), uniqC = [];
    for (const c of candidates) {
      const sig = c.placed.slice().sort((a, b) => a.id.localeCompare(b.id)).map(p => `${p.id}@${p.x.toFixed(3)},${p.y.toFixed(3)}:${p.rot}:${p.w.toFixed(3)}x${p.h.toFixed(3)}`).join('|');
      if (seen.has(sig)) continue;
      seen.add(sig); uniqC.push(Object.assign({ sig }, c));
    }
    if (!uniqC.length) return null;
    // Honour the fab profile's panel size range when a candidate can: a
    // too-narrow or too-tall packing is useless if a compliant one exists.
    const pmin = Array.isArray(input.panelMin) && input.panelMin.length === 2 ? input.panelMin.map(Number) : null;
    const pmax = Array.isArray(input.panelMax) && input.panelMax.length === 2 ? input.panelMax.map(Number) : null;
    const inRange = c => {
      const long = Math.max(c.metrics.w, c.metrics.h), short = Math.min(c.metrics.w, c.metrics.h);
      if (pmin && (long < Math.max(...pmin) - EPS || short < Math.min(...pmin) - EPS)) return false;
      if (pmax && (long > Math.max(...pmax) + EPS || short > Math.min(...pmax) + EPS)) return false;
      return true;
    };
    const valid = uniqC.filter(inRange);
    const pool = valid.length ? valid : uniqC;

    // Normalize area, cut length and balance across candidates and combine:
    // 60% material (panel area), 25% cutting, 15% geometric balance.
    const mins = {}, maxs = {};
    for (const k of ['area', 'cutLen', 'warp']) {
      mins[k] = Math.min(...pool.map(c => c.metrics[k]));
      maxs[k] = Math.max(...pool.map(c => c.metrics[k]));
    }
    const norm = (v, k) => (maxs[k] - mins[k] < EPS ? 0 : (v - mins[k]) / (maxs[k] - mins[k]));
    const W = { area: 0.60, cutLen: 0.25, warp: 0.15 };
    for (const c of pool) {
      c.score = W.area * norm(c.metrics.area, 'area') + W.cutLen * norm(c.metrics.cutLen, 'cutLen') + W.warp * norm(c.metrics.warp, 'warp');
    }
    pool.sort((a, b) => a.score - b.score
      || a.metrics.area - b.metrics.area
      || a.metrics.cutLen - b.metrics.cutLen
      || a.rotCount - b.rotCount
      || a.sig.localeCompare(b.sig));
    const best = pool[0];
    const areaPct = base.area > 0 ? Math.round((1 - best.metrics.area / base.area) * 1000) / 10 : 0;
    const parts = [];
    parts.push(`${best.metrics.w.toFixed(2)} × ${best.metrics.h.toFixed(2)} mm panel`);
    if (areaPct > 0.05) parts.push(`${areaPct}% less panel area than one row`);
    else if (areaPct < -0.05) parts.push(`${Math.abs(areaPct)}% more area but less cutting/better balance`);
    if (ctx.method === 'vcut') parts.push(`${best.metrics.scoreLines.x + best.metrics.scoreLines.y} score line${best.metrics.scoreLines.x + best.metrics.scoreLines.y === 1 ? '' : 's'}`);
    if (best.rotCount) parts.push(`${best.rotCount} board type${best.rotCount === 1 ? '' : 's'} turned a quarter`);
    const warpPct = Math.round(best.metrics.warp * 100);
    if (warpPct <= 2) parts.push('centred mass');
    return {
      placements: best.placed.map(p => ({ id: p.id, x: +p.x.toFixed(6), y: +p.y.toFixed(6), rot: p.rot, w: +p.w.toFixed(6), h: +p.h.toFixed(6) })),
      metrics: best.metrics,
      base,
      compared: pool.length,
      rotated: best.rotCount,
      score: +best.score.toFixed(6),
      reason: parts.join(' · '),
    };
  }

  return { EPS, memberBlock, skylinePack, metrics, arrange };
});
