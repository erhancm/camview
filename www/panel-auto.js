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

  // Real copies of every placed member block, with the board they belong to.
  function expandCopies(placed, gapX, gapY) {
    const copies = [];
    for (const p of placed) {
      if (p.cols && p.fw) {
        const n = p.count || p.cols * p.rows;
        for (let r = 0; r < p.rows; r++) for (let c = 0; c < p.cols; c++) {
          if (r * p.cols + c >= n) continue;
          copies.push({ id: p.id, rot: p.rot, x: p.x + c * (p.fw + gapX), y: p.y + r * (p.fh + gapY), w: p.fw, h: p.fh });
        }
      } else copies.push({ id: p.id, rot: p.rot, x: p.x, y: p.y, w: p.w, h: p.h });
    }
    return copies;
  }

  // Board-frame overhang reach rotated with its copy (counter-clockwise).
  function mapOverhang(o, rot) {
    const r = ((Math.round((+rot || 0) / 90) * 90) % 360 + 360) % 360;
    const v = k => Math.max(0, +o[k] || 0);
    const l = v('l'), b = v('b'), rr = v('r'), t = v('t');
    if (r === 90) return { l: t, b: l, r: b, t: rr };
    if (r === 180) return { l: rr, b: t, r: l, t: b };
    if (r === 270) return { l: b, b: rr, r: t, t: l };
    return { l, b, r: rr, t };
  }

  // Count edge-overhang collisions with a neighbouring copy and runs off the
  // panel, using the same 1 mm threshold and shapes as panel.js overhangDrc.
  // padL/padB/padR/padT are rails + rail gaps in content coordinates.
  function overhangIssues(placed, ctx, overhangs, cw, ch) {
    const copies = expandCopies(placed, ctx.gapX, ctx.gapY);
    let collisions = 0, offPanel = 0;
    const tol = 0.05;
    for (const c of copies) {
      const o = overhangs && overhangs[c.id];
      if (!o) continue;
      const m = mapOverhang(o, c.rot);
      if (Math.max(m.l, m.b, m.r, m.t) < 1) continue;
      const q = [
        c.x - (m.l >= 1 ? m.l : 0), c.y - (m.b >= 1 ? m.b : 0),
        c.x + c.w + (m.r >= 1 ? m.r : 0), c.y + c.h + (m.t >= 1 ? m.t : 0),
      ];
      for (const d of copies) {
        if (d === c) continue;
        if (q[2] > d.x + tol && q[0] < d.x + d.w - tol && q[3] > d.y + tol && q[1] < d.y + d.h - tol) { collisions++; break; }
      }
      if (q[0] < -ctx.padL - tol || q[1] < -ctx.padB - tol || q[2] > cw + ctx.padR + tol || q[3] > ch + ctx.padT + tol) offPanel++;
    }
    return { collisions, offPanel, total: collisions + offPanel };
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
    const copies = expandCopies(placed, gapX, gapY);
    const xMap = new Map(), yMap = new Map();
    const addEdge = (map, v, id) => {
      const k = v.toFixed(6);
      let e = map.get(k);
      if (!e) { e = { v, ids: new Set() }; map.set(k, e); }
      if (id != null) e.ids.add(id);
    };
    for (const p of copies) {
      for (const x of [p.x, p.x + p.w]) if (x > EPS && x < cw - EPS) addEdge(xMap, x, p.id);
      for (const y of [p.y, p.y + p.h]) if (y > EPS && y < ch - EPS) addEdge(yMap, y, p.id);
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
    const validX = xEdges.filter(c => validLine(c.v, 'x'));
    const validY = yEdges.filter(c => validLine(c.v, 'y'));
    // A shared score line lines up edges of two or more different member
    // types: one cut separates all of them instead of a line per stagger.
    const sharedLines = validX.filter(e => e.ids.size >= 2).length + validY.filter(e => e.ids.size >= 2).length;
    const unsharedLines = validX.length + validY.length - sharedLines;
    // Sides that do not lie on a full-panel score line need a router slot
    // (like vcutRoutes' automatic slots): a staggered edge that another copy
    // blocks cannot be scored end to end. Count them as routed edges.
    const xAt = new Set(validX.map(e => e.v.toFixed(6))), yAt = new Set(validY.map(e => e.v.toFixed(6)));
    let routedSides = 0, routedLen = 0;
    const routeSide = len => { routedSides++; routedLen += len; };
    for (const p of copies) {
      if (p.x > EPS && !xAt.has(p.x.toFixed(6))) routeSide(p.h);
      if (p.x + p.w < cw - EPS && !xAt.has((p.x + p.w).toFixed(6))) routeSide(p.h);
      if (p.y > EPS && !yAt.has(p.y.toFixed(6))) routeSide(p.w);
      if (p.y + p.h < ch - EPS && !yAt.has((p.y + p.h).toFixed(6))) routeSide(p.w);
    }
    const xLines = validX.length + (padX > EPS ? 2 : 0);
    const yLines = validY.length + (padY > EPS ? 2 : 0);
    const scoreLines = method === 'vcut' ? { x: xLines, y: yLines } : { x: 0, y: 0 };
    const cutLen = method === 'vcut'
      ? xLines * panelH + yLines * panelW + 2 * (panelW + panelH) + routedLen
      : 2 * (panelW + panelH);
    // Geometric mass balance: an off-centre layout bends and twists more in
    // reflow and assembly. 0 = centred, 1 = all weight at one edge.
    const cx = mass ? mx / mass : cw / 2, cy = mass ? my / mass : ch / 2;
    const bx = cw > 0 ? Math.abs(cx - cw / 2) / (cw / 2) : 0;
    const by = ch > 0 ? Math.abs(cy - ch / 2) / (ch / 2) : 0;
    const warp = (bx + by) / 2;
    const panelAspect = panelW > 0 && panelH > 0 ? Math.max(panelW, panelH) / Math.min(panelW, panelH) : 1;
    return {
      w: panelW, h: panelH, contentW: cw, contentH: ch,
      area: panelW * panelH,
      blockArea,
      blank: Math.max(0, cw * ch - blockArea) + (panelW * panelH - cw * ch),
      cutLen: +cutLen.toFixed(4), scoreLines, warp: +warp.toFixed(6),
      routedSides, routedLen: +routedLen.toFixed(4),
      aspect: ch > 0 ? cw / ch : 0,
      panelAspect: +panelAspect.toFixed(6),
      sharedLines, unsharedLines,
    };
  }

  function orientVariants(m) {
    const vs = m.variants && m.variants.length ? m.variants : [{ rot: m.rot || 0, w: m.w, h: m.h }];
    const out = [];
    for (const v of vs) if (!out.some(q => q.rot === v.rot && Math.abs(q.w - v.w) < EPS && Math.abs(q.h - v.h) < EPS)) out.push(v);
    return out;
  }

  // Orientation variants of one member. When the member carries its board box
  // and copy count, block sizes are recomputed for the option's gaps; older
  // callers can keep passing precomputed variants.
  function blockVariants(m, gapX, gapY, allowRot) {
    if (Array.isArray(m.bb) && m.bb.length === 4 && +m.copies > 0) {
      const base = ((+m.rot || 0) % 360 + 360) % 360, out = [];
      const rots = allowRot === false ? [base] : [base, (base + 90) % 360];
      for (const rot of rots) {
        const q = memberBlock(m.bb, +m.copies, rot, gapX, gapY);
        const v = { rot, w: q.w, h: q.h, cols: q.cols, rows: q.rows, fw: q.fw, fh: q.fh, count: q.count };
        if (!out.some(x => x.rot === v.rot && Math.abs(x.w - v.w) < EPS && Math.abs(x.h - v.h) < EPS)) out.push(v);
      }
      return out;
    }
    return orientVariants(m);
  }

  // Panel aspect penalty: long skinny panels twist, bow and jam the conveyor.
  // Up to 2:1 is free; beyond that the penalty grows, sharply past 3:1.
  function aspectPenalty(aspect) {
    return Math.max(0, aspect - 2) * 0.12 + Math.max(0, aspect - 3) * 0.45;
  }

  // Fab profile panel size limits, in the same long/short form as
  // Panel.layout: panelMin/panelMax are [width, height] in either orientation.
  function fitsPanel(m, pmin, pmax) {
    const long = Math.max(m.w, m.h), short = Math.min(m.w, m.h);
    if (pmin && (long < Math.max(...pmin) - EPS || short < Math.min(...pmin) - EPS)) return false;
    if (pmax && (long > Math.max(...pmax) + EPS || short > Math.min(...pmax) + EPS)) return false;
    return true;
  }

  function fitsMax(m, pmax) {
    const long = Math.max(m.w, m.h), short = Math.min(m.w, m.h);
    return long <= Math.max(...pmax) + EPS && short <= Math.min(...pmax) + EPS;
  }

  // Plan an arrangement. Input:
  // { members: [{ id, w, h, rot?, variants?: [{ rot, w, h }], bb?, copies?,
  //              overhang?: { l, b, r, t } }],
  //   gapX, gapY, padX, padY, method,
  //   options?: [{ gapX, gapY, padL, padB, padR, padT, frame, note }] }
  // options are alternate gap/rail setups (computed by the caller from the
  // profile); each is packed and scored so the cheapest valid setup wins.
  // Returns { placements: [{ id, x, y, rot, w, h }], metrics, base, compared,
  //   reason, option, gaps, overhang }.
  function arrange(input) {
    const members = (input.members || []).filter(m => m && (
      (m.w > 0 && m.h > 0) ||
      (Array.isArray(m.bb) && m.bb.length === 4 && m.bb[2] > m.bb[0] && m.bb[3] > m.bb[1] && +m.copies > 0)
    ));
    const gapDefault = { gapX: Math.max(0, +input.gapX || 0), gapY: Math.max(0, +input.gapY || 0), padX: Math.max(0, +input.padX || 0), padY: Math.max(0, +input.padY || 0) };
    const method = input.method === 'milling' ? 'milling' : 'vcut';
    if (!members.length) return null;
    const ctxOf = o => {
      const gapX = Math.max(0, +(o.gapX != null ? o.gapX : gapDefault.gapX) || 0);
      const gapY = Math.max(0, +(o.gapY != null ? o.gapY : gapDefault.gapY) || 0);
      let padL, padR, padB, padT, padX, padY;
      if (o.padL != null || o.padR != null || o.padB != null || o.padT != null) {
        padL = Math.max(0, +o.padL || 0); padR = Math.max(0, +o.padR || 0);
        padB = Math.max(0, +o.padB || 0); padT = Math.max(0, +o.padT || 0);
        padX = padL + padR; padY = padB + padT;
      } else {
        padX = Math.max(0, +(o.padX != null ? o.padX : gapDefault.padX) || 0);
        padY = Math.max(0, +(o.padY != null ? o.padY : gapDefault.padY) || 0);
        padL = padR = padX / 2; padB = padT = padY / 2;
      }
      return { gapX, gapY, padX, padY, padL, padR, padB, padT, method };
    };
    const rawOpts = Array.isArray(input.options) && input.options.length ? input.options : [gapDefault];
    const opts = [], optSeen = new Set();
    for (const o of rawOpts) {
      const ctx = ctxOf(o || {}), frame = o && o.frame != null ? o.frame : input.frame;
      const key = [ctx.gapX.toFixed(4), ctx.gapY.toFixed(4), ctx.padL.toFixed(4), ctx.padB.toFixed(4), ctx.padR.toFixed(4), ctx.padT.toFixed(4), frame || ''].join('|');
      if (optSeen.has(key)) continue;
      optSeen.add(key);
      opts.push({ src: o || {}, ctx, frame, key, note: o && o.note ? String(o.note) : '' });
    }
    const overhangs = {};
    // A mirrored member flips x before it turns (Panel transformOf), so its
    // left and right reach swap once here; mapOverhang then rotates them.
    for (const m of members) if (m.overhang) overhangs[m.id] = m.mir ? Object.assign({}, m.overhang, { l: m.overhang.r, r: m.overhang.l }) : m.overhang;

    const allowRot = input.allowRot !== false;
    const variantCache = new Map();
    const getVariants = ctx => {
      const k = ctx.gapX.toFixed(4) + ',' + ctx.gapY.toFixed(4) + ',' + (allowRot ? 'r' : 'n');
      if (!variantCache.has(k)) variantCache.set(k, members.map(m => blockVariants(m, ctx.gapX, ctx.gapY, allowRot)));
      return variantCache.get(k);
    };
    const n = members.length;
    const keys = [
      (a, b) => a.idx - b.idx,
      (a, b) => (b.w * b.h) - (a.w * a.h) || a.idx - b.idx,
      (a, b) => (a.w * a.h) - (b.w * b.h) || a.idx - b.idx,
      (a, b) => Math.max(b.w, b.h) - Math.max(a.w, a.h) || a.idx - b.idx,
      (a, b) => b.w - a.w || a.idx - b.idx,
      (a, b) => b.h - a.h || a.idx - b.idx,
      (a, b) => a.h - b.h || a.idx - b.idx,
    ];
    const quick = input._quick === true;
    const useKeys = quick ? keys.slice(0, 4) : keys;

    const optionData = opts.map((opt, oi) => {
      const variants = getVariants(opt.ctx), gapX = opt.ctx.gapX;
      const flow = [];
      let cursor = 0;
      for (let i = 0; i < n; i++) {
        const v = variants[i][0];
        flow.push(Object.assign({ id: members[i].id }, v, { x: cursor, y: 0 }));
        cursor += v.w + gapX;
      }
      const baseM = metrics(flow, opt.ctx);
      const baseIss = overhangIssues(flow, opt.ctx, overhangs, baseM.contentW, baseM.contentH);
      return { opt, oi, variants, flow, baseM, baseIss };
    });
    const base = optionData[0].baseM;

    const candidates = [];
    for (const od of optionData) {
      const { opt, oi, variants, baseIss } = od, ctx = opt.ctx;
      const combos = [];
      if (n <= 5) {
        const total = 1 << n;
        for (let mask = 0; mask < total; mask++) {
          const pick = [];
          for (let i = 0; i < n; i++) pick.push(variants[i][Math.min(mask & (1 << i) ? 1 : 0, variants[i].length - 1)]);
          const sig = pick.map(v => v.rot + ':' + v.w.toFixed(3) + ':' + v.h.toFixed(3)).join('|');
          if (combos.some(c => c.sig === sig)) continue;
          combos.push({ sig, pick });
        }
      } else {
        combos.push({ sig: 'current', pick: variants.map(v => v[0]) });
        combos.push({ sig: 'area', pick: variants.map(v => v.reduce((a, b) => (b.w * b.h < a.w * a.h ? b : a))) });
        combos.push({ sig: 'short', pick: variants.map(v => v.reduce((a, b) => (b.h < a.h - EPS ? b : a))) });
      }
      const firstRot = {};
      for (let i = 0; i < n; i++) firstRot[members[i].id] = variants[i][0].rot;
      for (const combo of combos) {
        const baseItems = members.map((m, i) => Object.assign({ id: m.id, idx: i }, combo.pick[i]));
        for (const key of useKeys) {
          const order = baseItems.slice().sort(key);
          const totalA = order.reduce((a, it) => a + it.w * it.h, 0);
          const totalW = order.reduce((a, it) => a + it.w + ctx.gapX, -ctx.gapX);
          const maxW = Math.max(...order.map(it => it.w));
          const widths = uniq((quick
            ? [maxW, totalW, Math.sqrt(totalA * 1.5), Math.sqrt(totalA * 2)]
            : [
              maxW, totalW, maxW + ctx.gapX,
              ...[0.5, 0.66, 0.75, 1, 1.25, 1.5, 2, 3].map(r => Math.sqrt(totalA * r)),
            ]).filter(w => w > 0));
          for (const W of widths) {
            const placed = skylinePack(order, W, ctx.gapX, ctx.gapY);
            if (!placed) continue;
            const m = metrics(placed, ctx);
            const iss = overhangIssues(placed, ctx, overhangs, m.contentW, m.contentH);
            const rotCount = placed.reduce((a, p) => a + (p.rot !== firstRot[p.id] ? 1 : 0), 0);
            candidates.push({ placed, metrics: m, rotCount, orderSig: order.map(o => o.idx).join(','), opt, optIndex: oi, baseIss, issues: iss });
          }
        }
      }
    }
    if (!candidates.length) return null;

    // Deduplicate identical layouts (same option, placements and orientations).
    const seen = new Set(), uniqC = [];
    for (const c of candidates) {
      const sig = c.opt.key + '|' + c.placed.slice().sort((a, b) => a.id.localeCompare(b.id)).map(p => `${p.id}@${p.x.toFixed(3)},${p.y.toFixed(3)}:${p.rot}:${p.w.toFixed(3)}x${p.h.toFixed(3)}`).join('|');
      if (seen.has(sig)) continue;
      seen.add(sig); uniqC.push(Object.assign({ sig }, c));
    }

    // Honour the fab profile's panel size range when a candidate can: a
    // too-narrow or too-tall packing is useless if a compliant one exists.
    const pmin = Array.isArray(input.panelMin) && input.panelMin.length === 2 ? input.panelMin.map(Number) : null;
    const pmax = Array.isArray(input.panelMax) && input.panelMax.length === 2 ? input.panelMax.map(Number) : null;
    const inRange = c => fitsPanel(c.metrics, pmin, pmax);
    const valid = uniqC.filter(inRange);
    const ranged = valid.length ? valid : uniqC;

    // Edge overhang (a connector or silk past the board edge) must not get
    // worse than the current flow arrangement: before accepting a quarter-turn
    // check that the reach fits its gap/rail and does not land on a neighbour.
    const safe = ranged.filter(c => c.issues.total <= c.baseIss.total);
    const pool = safe.length ? safe : ranged;

    // Normalize material, cutting, balance and shared-score alignment across
    // candidates; aspect is an additive penalty (see aspectPenalty).
    const mins = {}, maxs = {};
    for (const k of ['area', 'cutLen', 'routedLen', 'warp', 'unsharedLines']) {
      mins[k] = Math.min(...pool.map(c => c.metrics[k]));
      maxs[k] = Math.max(...pool.map(c => c.metrics[k]));
    }
    const norm = (v, k) => (maxs[k] - mins[k] < EPS ? 0 : (v - mins[k]) / (maxs[k] - mins[k]));
    const W = { area: 0.48, cutLen: 0.18, routedLen: 0.10, warp: 0.12, unsharedLines: 0.05 };
    for (const c of pool) {
      c.aspectPenalty = aspectPenalty(c.metrics.panelAspect);
      c.score = W.area * norm(c.metrics.area, 'area') + W.cutLen * norm(c.metrics.cutLen, 'cutLen')
        + W.routedLen * norm(c.metrics.routedLen, 'routedLen')
        + W.warp * norm(c.metrics.warp, 'warp') + W.unsharedLines * norm(c.metrics.unsharedLines, 'unsharedLines')
        + c.aspectPenalty;
    }
    pool.sort((a, b) => a.score - b.score
      || a.metrics.area - b.metrics.area
      || a.metrics.routedLen - b.metrics.routedLen
      || a.metrics.cutLen - b.metrics.cutLen
      || a.metrics.panelAspect - b.metrics.panelAspect
      || a.rotCount - b.rotCount
      || a.sig.localeCompare(b.sig));
    const planOf = best => {
      const bopt = best.opt, bctx = bopt.ctx;
      const areaPct = base.area > 0 ? Math.round((1 - best.metrics.area / base.area) * 1000) / 10 : 0;
      const parts = [];
      parts.push(`${best.metrics.w.toFixed(2)} × ${best.metrics.h.toFixed(2)} mm panel`);
      if (areaPct > 0.05) parts.push(`${areaPct}% less panel area than one row`);
      else if (areaPct < -0.05) parts.push(`${Math.abs(areaPct)}% more area but less cutting/better balance`);
      if (method === 'vcut') parts.push(`${best.metrics.scoreLines.x + best.metrics.scoreLines.y} score line${best.metrics.scoreLines.x + best.metrics.scoreLines.y === 1 ? '' : 's'}`);
      if (best.metrics.sharedLines > 0) parts.push(`${best.metrics.sharedLines} shared score line${best.metrics.sharedLines === 1 ? '' : 's'}`);
      if (method === 'vcut') parts.push(best.metrics.routedSides
        ? `${best.metrics.routedSides} routed board edge${best.metrics.routedSides === 1 ? '' : 's'}`
        : 'all edges V-scored');
      if (best.rotCount) parts.push(`${best.rotCount} board type${best.rotCount === 1 ? '' : 's'} turned a quarter`);
      if (bopt.key !== optionData[0].opt.key && bopt.note) parts.push(bopt.note);
      const aspect = best.metrics.panelAspect;
      const warpPct = Math.round(best.metrics.warp * 100);
      if (warpPct <= 2) parts.push('centred mass');
      if (aspect > 3) parts.push(`long ${aspect.toFixed(1)}:1 shape`);
      return {
        placements: best.placed.map(p => ({ id: p.id, x: +p.x.toFixed(6), y: +p.y.toFixed(6), rot: p.rot, w: +p.w.toFixed(6), h: +p.h.toFixed(6) })),
        metrics: best.metrics,
        base,
        compared: pool.length,
        rotated: best.rotCount,
        score: +best.score.toFixed(6),
        aspectPenalty: +best.aspectPenalty.toFixed(6),
        overhang: best.issues,
        option: Object.assign({}, bopt.src, {
          gapX: bctx.gapX, gapY: bctx.gapY,
          padL: bctx.padL, padB: bctx.padB, padR: bctx.padR, padT: bctx.padT,
          padX: bctx.padX, padY: bctx.padY, frame: bopt.frame,
        }),
        reason: parts.join(' · '),
      };
    };
    const out = planOf(pool[0]);
    const altCount = Math.max(0, Math.min(12, +(input.alternatives || 0) || 0));
    if (altCount) out.alternatives = pool.slice(1, 1 + altCount).map(planOf);
    return out;
  }

  // Fill the fab profile's largest panel with mixed members: pick how many
  // copies of each member to include. Starts at one copy per member and adds
  // the copy whose arrangement packs the most board area, while staying
  // inside panelMax, then re-runs arrange for the chosen counts so orders,
  // quarter-turns, gaps, cutting and balance are scored as usual.
  // Returns null when even one of each does not fit panelMax.
  function fill(input) {
    const pmax = Array.isArray(input.panelMax) && input.panelMax.length === 2 ? input.panelMax.map(Number) : null;
    const pmin = Array.isArray(input.panelMin) && input.panelMin.length === 2 ? input.panelMin.map(Number) : null;
    if (!pmax) return null;
    const members = [];
    for (const m of input.members || []) {
      if (!m) continue;
      let bb = Array.isArray(m.bb) && m.bb.length === 4 && m.bb[2] > m.bb[0] && m.bb[3] > m.bb[1] ? m.bb.slice() : null;
      if (!bb && m.w > 0 && m.h > 0) bb = [0, 0, +m.w, +m.h];
      if (bb) members.push(Object.assign({}, m, { bb }));
    }
    if (!members.length) return null;
    const boardArea = m => (m.bb[2] - m.bb[0]) * (m.bb[3] - m.bb[1]);
    const MAX = 100;

    const evalCounts = counts => {
      const ms = members.map((m, i) => Object.assign({}, m, { copies: counts[i], variants: undefined }));
      let plan;
      try { plan = arrange(Object.assign({}, input, { members: ms, panelMin: pmin, panelMax: pmax, _quick: true })); } catch (e) { return null; }
      if (!plan || !fitsMax(plan.metrics, pmax)) return null;
      const area = counts.reduce((a, c, i) => a + c * boardArea(members[i]), 0);
      const copies = counts.reduce((a, c) => a + c, 0);
      return { counts: counts.slice(), plan, area, copies };
    };
    const better = (a, b) => {
      if (!b) return true;
      if (Math.abs(a.area - b.area) > EPS) return a.area > b.area;
      if (a.plan.overhang.total !== b.plan.overhang.total) return a.plan.overhang.total < b.plan.overhang.total;
      if (a.copies !== b.copies) return a.copies > b.copies;
      if (Math.abs(a.plan.metrics.area - b.plan.metrics.area) > EPS) return a.plan.metrics.area < b.plan.metrics.area;
      if (Math.abs(a.plan.metrics.cutLen - b.plan.metrics.cutLen) > EPS) return a.plan.metrics.cutLen < b.plan.metrics.cutLen;
      if (Math.abs(a.plan.metrics.warp - b.plan.metrics.warp) > EPS) return a.plan.metrics.warp < b.plan.metrics.warp;
      return a.plan.aspectPenalty < b.plan.aspectPenalty;
    };

    let state = evalCounts(members.map(() => 1));
    if (!state) return null;
    for (let step = 0; step < 80; step++) {
      let next = null;
      for (let i = 0; i < members.length; i++) {
        if (state.counts[i] >= MAX) continue;
        const counts = state.counts.slice();
        counts[i]++;
        const c = evalCounts(counts);
        if (c && better(c, next)) next = c;
      }
      if (!next) break;
      state = next;
    }
    if (!fitsPanel(state.plan.metrics, pmin, pmax)) return null;
    // Re-run the full search for the chosen counts (the light pass above only
    // compares copy counts) so the final placements are the best scoring ones.
    let full = null;
    try {
      full = arrange(Object.assign({}, input, {
        members: members.map((m, i) => Object.assign({}, m, { copies: state.counts[i], variants: undefined })),
        panelMin: pmin, panelMax: pmax, _quick: false,
        alternatives: Math.max(0, +(input.alternatives || 0) || 0),
      }));
    } catch (e) { full = null; }
    if (!full || !fitsPanel(full.metrics, pmin, pmax)) return null;
    // Alternatives come from the same counts; each carries them too, so a
    // caller that falls back to one applies matching copies.
    const copyInfo = () => ({
      copies: members.map((m, i) => ({ id: m.id, copies: state.counts[i] })),
      totalArea: state.area,
      copyLabel: members.map((m, i) => `${state.counts[i]} × ${m.id}`).join(' + '),
    });
    const plan = Object.assign({}, full, copyInfo());
    if (Array.isArray(full.alternatives)) plan.alternatives = full.alternatives.map(a => Object.assign({}, a, copyInfo()));
    return plan;
  }

  return { EPS, memberBlock, skylinePack, metrics, arrange, fill };
});
