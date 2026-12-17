// Board data for the 3D view (board3d.js).
//
// Turns a CAMView design model (Gerber, PADS ASCII or ODB++, after
// installModel) into what a physical board is made of:
//   * outline regions: closed outer contours with their cutouts, chained from
//     the board-outline objects, whatever form the format left them in
//     (closed polygons, or loose segments and arcs as in most Gerber profiles);
//   * drill holes and slots as capsules (a segment plus a radius), plated or not;
//   * per side, the layers that make up the surface: outer copper, soldermask
//     openings and silkscreen;
//   * a uniform grid over the holes, so the board shader can cut every hole
//     exactly while testing only the few near each pixel.
//
// Everything here is pure and runs in Node for the unit tests; the
// rasterising and the WebGL scene live in board3d.js.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Board3DData = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const mmPerUnit = units => units === 1 ? 1 : units === 2 ? 25.4 : 0.0254;

  function ringArea(r) {
    let a = 0;
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) a += (r[j] - r[i]) * (r[j + 1] + r[i + 1]);
    return a / 2; // > 0 counter-clockwise
  }

  function inRing(x, y, r) {
    let c = false;
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
      const xi = r[i], yi = r[i + 1], xj = r[j], yj = r[j + 1];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
    }
    return c;
  }

  function ringBB(r) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < r.length; i += 2) {
      if (r[i] < x0) x0 = r[i]; if (r[i] > x1) x1 = r[i];
      if (r[i + 1] < y0) y0 = r[i + 1]; if (r[i + 1] > y1) y1 = r[i + 1];
    }
    return [x0, y0, x1, y1];
  }

  function circleRing(cx, cy, r, n = 64) {
    const p = [];
    for (let i = 0; i < n; i++) { const a = i / n * 2 * Math.PI; p.push(cx + r * Math.cos(a), cy + r * Math.sin(a)); }
    return p;
  }

  // A ring without the repeated closing vertex, and without consecutive duplicates.
  function cleanRing(pts, tol) {
    const out = [];
    for (let i = 0; i < pts.length; i += 2) {
      const n = out.length;
      if (n && Math.abs(out[n - 2] - pts[i]) <= tol && Math.abs(out[n - 1] - pts[i + 1]) <= tol) continue;
      out.push(pts[i], pts[i + 1]);
    }
    while (out.length >= 4 && Math.abs(out[0] - out[out.length - 2]) <= tol && Math.abs(out[1] - out[out.length - 1]) <= tol) out.length -= 2;
    return out;
  }

  // Join open polylines end to end (in either direction, nearest end first)
  // until each comes back to its start; a chain that cannot grow at its end is
  // turned round once and grown from its start. Polylines drawn twice (Eagle
  // exports draw rounded corners twice) are joined once: a duplicate would
  // send the chain back the way it came. Returns the closed loops and the
  // chains that stayed open.
  function chainPolylines(input, tol) {
    const loops = [], left = [];
    const q = Math.max(tol, 1e-9), sig = p => { let f = ''; for (let i = 0; i < p.length; i++) f += Math.round(p[i] / q) + ','; return f; };
    const seen = new Set(), open = [];
    for (const p of input) {
      const f = sig(p), r = sig(reverseRing(p));
      if (seen.has(f) || seen.has(r)) continue;
      seen.add(f);
      open.push(p);
    }
    const d2 = (ax, ay, bx, by) => (ax - bx) * (ax - bx) + (ay - by) * (ay - by);
    const t2 = tol * tol;
    // endpoint index on a grid of cells one tolerance wide, so joining stays fast on long outlines
    const cell = Math.max(tol, 1e-9), grid = new Map();
    const key = (i, j) => i + ',' + j;
    const index = (k, x, y) => { const g = key(Math.floor(x / cell), Math.floor(y / cell)); (grid.get(g) || grid.set(g, []).get(g)).push(k); };
    open.forEach((p, k) => { index(k, p[0], p[1]); index(k, p[p.length - 2], p[p.length - 1]); });
    const used = new Uint8Array(open.length);
    const find = (x, y) => {
      const cx = Math.floor(x / cell), cy = Math.floor(y / cell);
      let best = null, bd = t2;
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        for (const k of grid.get(key(cx + dx, cy + dy)) || []) {
          if (used[k]) continue;
          const p = open[k], n = p.length;
          const a = d2(p[0], p[1], x, y), b = d2(p[n - 2], p[n - 1], x, y);
          if (a <= bd) { bd = a; best = [k, false]; }
          if (b < bd) { bd = b; best = [k, true]; }
        }
      }
      return best;
    };
    for (let s = 0; s < open.length; s++) {
      if (used[s]) continue;
      used[s] = 1;
      let chain = open[s].slice(), turned = false;
      for (;;) {
        const n = chain.length;
        const hit = find(chain[n - 2], chain[n - 1]);
        // close when the start is at least as near as any piece left to join
        const home = d2(chain[0], chain[1], chain[n - 2], chain[n - 1]);
        if (n >= 6 && home <= t2) {
          if (!hit) { loops.push(chain); break; }
          const p = open[hit[0]], q = hit[1] ? [p[p.length - 2], p[p.length - 1]] : [p[0], p[1]];
          if (home <= d2(q[0], q[1], chain[n - 2], chain[n - 1])) { loops.push(chain); break; }
        }
        if (!hit) {
          if (!turned) { turned = true; chain = reverseRing(chain); continue; }
          left.push(chain); break;
        }
        const [k, rev] = hit, p = open[k];
        used[k] = 1;
        if (rev) for (let i = p.length - 4; i >= 0; i -= 2) chain.push(p[i], p[i + 1]);
        else for (let i = 2; i < p.length; i += 2) chain.push(p[i], p[i + 1]);
      }
    }
    return { loops, open: left };
  }

  // Closed loops from the board-outline objects. Closed polygons and circles
  // are loops as they stand; open polylines are chained, first with the tight
  // tolerance, then whatever stayed open with `looseTol`: CAD exports often
  // approximate rounded corners with arcs that stop a fraction of a millimetre
  // short of the straight edges. Chains that still never close are dropped:
  // they are dimension marks or a broken outline, not an edge.
  function outlineLoops(items, tol, looseTol = tol) {
    const loops = [], open = [];
    for (const it of items) {
      if (it.t === 'circ') { if (it.r > 0) loops.push(circleRing(it.cx, it.cy, it.r)); continue; }
      if (it.t !== 'poly' || !it.pts || it.pts.length < 4) continue;
      const p = it.pts, n = p.length;
      const _sx = p[0] - p[n - 2], _sy = p[1] - p[n - 1]; const shut = _sx * _sx + _sy * _sy <= tol * tol;
      if ((it.closed || it.fill || shut) && n >= 6) {
        loops.push(p.slice());
        if (it.holes) for (const h of it.holes) if (h && h.length >= 6) loops.push(h.slice());
      } else open.push(p.slice());
    }
    const strict = chainPolylines(open, tol);
    loops.push(...strict.loops);
    if (looseTol > tol && strict.open.length) loops.push(...chainPolylines(strict.open, looseTol).loops);
    // clean, drop slivers and duplicates (an outline drawn twice, or on two layers)
    const out = [], seen = [];
    for (const l of loops) {
      const r = cleanRing(l, tol / 4);
      if (r.length < 6) continue;
      const a = Math.abs(ringArea(r));
      if (a <= tol * tol * 4) continue;
      const b = ringBB(r);
      if (seen.some(([sa, sb]) => Math.abs(sa - a) <= a * 1e-4 && sb.every((v, i) => Math.abs(v - b[i]) <= tol))) continue;
      seen.push([a, b]);
      out.push(r);
    }
    return out;
  }

  // Loops nested by containment: even depth is solid board, odd depth a cutout
  // of the board loop around it. Outer rings come back counter-clockwise and
  // cutouts clockwise, as earcut and the side walls expect.
  function boardRegions(loops) {
    const L = loops.map(r => ({ r, a: Math.abs(ringArea(r)), bb: ringBB(r) })).sort((p, q) => q.a - p.a);
    const regions = [];
    L.forEach((l, i) => {
      // a vertex can sit on a shared edge, so test the midpoint of the first edge too
      const px = (l.r[0] + l.r[2]) / 2, py = (l.r[1] + l.r[3]) / 2;
      let depth = 0, parent = null;
      for (let j = 0; j < i; j++) {
        const o = L[j];
        if (px < o.bb[0] || px > o.bb[2] || py < o.bb[1] || py > o.bb[3]) continue;
        if (inRing(px, py, o.r)) { depth++; if (!parent || o.a < parent.a) parent = o; }
      }
      l.depth = depth;
      if (depth % 2 === 0) { l.region = { outer: orient(l.r, true), holes: [] }; regions.push(l.region); }
      else if (parent && parent.region) parent.region.holes.push(orient(l.r, false));
    });
    return regions;
  }
  const orient = (r, ccw) => ((ringArea(r) > 0) === ccw ? r : reverseRing(r));
  function reverseRing(r) {
    const o = new Array(r.length);
    for (let i = 0; i < r.length; i += 2) { o[r.length - 2 - i] = r[i]; o[r.length - 1 - i] = r[i + 1]; }
    return o;
  }

  // Drill holes and slots as capsules { x1, y1, x2, y2, r, plated }. A round
  // hit is a capsule of zero length. Filled drill polygons (rare ODB++ routs)
  // are not cut: they are counted so the view can say so.
  function drillHoles(items, tol) {
    const holes = [], seen = new Set();
    let skipped = 0;
    const add = (x1, y1, x2, y2, r, plated) => {
      if (!(r > tol)) return;
      const k = [x1, y1, x2, y2, r].map(v => Math.round(v / tol)).join(',');
      if (seen.has(k)) return;
      seen.add(k);
      holes.push({ x1, y1, x2, y2, r, plated });
    };
    for (const it of items) {
      const plated = it.plated !== false;
      if (it.t === 'circ') add(it.cx, it.cy, it.cx, it.cy, it.r, plated);
      else if (it.t === 'poly' && it.pts && it.pts.length >= 4 && !it.fill && it.w > 0) {
        const p = it.pts, n = it.closed ? p.length : p.length - 2;
        for (let i = 0; i < n; i += 2) { const j = (i + 2) % p.length; add(p[i], p[i + 1], p[j], p[j + 1], it.w / 2, plated); }
      } else skipped++;
    }
    return { holes, skipped };
  }

  // A routing path along the outline (an NPTH "Route" file) is the board edge
  // itself, not a slot in the board: cutting it would trim the faces back from
  // the edge walls. Drop unplated slot strokes whose ends both lie within the
  // cutter radius of an outline or cutout edge; round hits always stay.
  function dropEdgeRoutes(holes, rings, tol) {
    const segDist2 = (px, py, ax, ay, bx, by) => {
      const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
      const ddx = px - ax - dx * t, ddy = py - ay - dy * t;
      return ddx * ddx + ddy * ddy;
    };
    const nearEdge = (x, y, lim) => {
      const lim2 = lim * lim;
      for (const r of rings) for (let i = 0; i < r.length; i += 2) {
        const j = (i + 2) % r.length;
        if (segDist2(x, y, r[i], r[i + 1], r[j], r[j + 1]) <= lim2) return true;
      }
      return false;
    };
    return holes.filter(h => h.plated || (h.x1 === h.x2 && h.y1 === h.y2) || !(nearEdge(h.x1, h.y1, h.r + tol) && nearEdge(h.x2, h.y2, h.r + tol)));
  }

  // Which layers form each surface. Copper is the outer layer of that side;
  // soldermask and silkscreen are the layers typed so on that side. Without a
  // soldermask layer the openings are taken from the pads (`maskFromPads`).
  // Without a silkscreen layer (`silkFrom`): a layer of that side named as
  // silkscreen ('named', e.g. an ODB++ document layer "silkscreen_top.doc"),
  // else what a fab prints by default, the part outlines and reference
  // designators of the parts on that side ('parts', see silkPartItems).
  const SILK_NAME = /silk|legend|overlay|nomenclature/i;
  function sideLayers(model, side) {
    const byLayer = model.byLayer || {};
    const has = n => (byLayer[n] || []).length > 0;
    const max = model.maxLayer || 1;
    const copperNum = side === 'top' ? 1 : (max > 1 ? max : null);
    const typed = t => Object.values(model.layers).filter(l => !l.copper && !l.pseudo && (l.type || '').toUpperCase() === t && l.side === side && has(l.num)).map(l => l.num);
    const copper = copperNum != null && model.layers[copperNum] && (has(copperNum) || (model.odb && model.odb.layers[copperNum])) ? copperNum : null;
    const mask = typed('SOLDER_MASK');
    const own = silkLayers(model, side);
    // the parts stand in only for a design with no silkscreen at all: one with
    // silkscreen on the other side only has none printed on this one
    const silkFrom = own.from || (!silkLayers(model, side === 'top' ? 'bottom' : 'top').from && silkPartItems(model, side).length ? 'parts' : null);
    return { copper, mask, silk: own.silk, silkFrom, maskFromPads: !mask.length };
  }
  function silkLayers(model, side) {
    const byLayer = model.byLayer || {};
    const ok = l => !l.copper && !l.pseudo && l.side === side && (byLayer[l.num] || []).length > 0;
    const typed = Object.values(model.layers).filter(l => ok(l) && (l.type || '').toUpperCase() === 'SILK_SCREEN').map(l => l.num);
    if (typed.length) return { silk: typed, from: 'layer' };
    const named = Object.values(model.layers).filter(l => ok(l) && SILK_NAME.test(l.name || '') && !/assembl/i.test(l.name || '')).map(l => l.num);
    return { silk: named, from: named.length ? 'named' : null };
  }

  // The default silkscreen of one side: outlines, texts and reference
  // designators of the parts on that side, on the outer copper, the
  // component or an untyped layer (not assembly, documentation, mask or paste).
  const NOT_SILK = new Set(['ASSEMBLY', 'DOCUMENT', 'SOLDER_MASK', 'PASTE_MASK', 'DRILL', 'ROUT']);
  function silkPartItems(model, side) {
    const parts = model.parts || {}, max = model.maxLayer || 1, outer = side === 'top' ? 1 : max;
    return (model.items || []).filter(it => {
      const p = it.part && parts[it.part];
      if (!p || !!p.mir !== (side === 'bottom')) return false;
      if (!(it.cls === 'outline' || it.cls === 'text' || (it.cls === 'label' && it.ref))) return false;
      const l = model.layers[it.L];
      if (!l || l.pseudo) return false;
      if (l.copper) return l.num === outer;
      return !NOT_SILK.has((l.type || '').toUpperCase());
    });
  }

  // Objects of a copper layer that are metal on the board: not pour
  // boundaries, void or keepout areas, and not part labels (PADS keeps a part's
  // labels with the part, whichever layer they name).
  const COPPER_SKIP = new Set(['pourout', 'void', 'keepout', 'label']);
  const isCopperMetal = it => !COPPER_SKIP.has(it.cls) && !(it.t === 'text' && it.part);
  // Pads that open the soldermask when no mask layer exists.
  const isPad = it => it.cls === 'pad' || it.ot === 'pad';
  // Feature group of a copper object: pad, via, trace or pour (filled copper).
  function copperKind(it) {
    const c = it.cls, o = it.ot;
    if (c === 'pad' || o === 'pad') return 'pad';
    if (c === 'via' || o === 'via') return 'via';
    if (c === 'copper' || c === 'pour' || c === 'pourout' || o === 'copper') return 'pour';
    return 'trace';
  }
  // Feature group of one ODB++ feature operation.
  function copperOpKind(op) {
    if (op.rec === 'P') return op.attrs && op.attrs['.pad_usage'] === '1' ? 'via' : 'pad';
    if (op.rec === 'S') return 'pour';
    return 'trace';
  }

  // Uniform grid over the holes for the board shader: cell -> list of hole
  // indices. A cell keeps at most maxPerCell holes (the shader's loop bound);
  // `overflow` counts holes that did not fit in some cell.
  function holeGrid(holes, bb, opts = {}) {
    const maxCells = opts.maxCells || 256, maxPerCell = opts.maxPerCell || 48;
    const W = Math.max(bb[2] - bb[0], 1e-9), H = Math.max(bb[3] - bb[1], 1e-9);
    // about perCell holes per cell on average (4), never more than maxCells across
    const target = Math.max(1, Math.sqrt(holes.length / (opts.perCell || 4)));
    const baseX = Math.max(1, Math.min(maxCells, Math.ceil(target * Math.sqrt(W / H))));
    const baseY = Math.max(1, Math.min(maxCells, Math.ceil(target * Math.sqrt(H / W))));
    // A uniform grid sized by the average hole density cannot hold a dense
    // cluster (a header, four copies' mounting holes meeting at a panel's
    // centre) within the shader's per-cell loop bound, and a hole that does
    // not fit is simply not cut in 3D. Split the grid and try again until
    // every hole fits, up to a size that still keeps the cell work sane.
    const MAX_CELLS = 1 << 20;
    for (let pass = 0; pass <= 12; pass++) {
      const nx = baseX << pass, ny = baseY << pass;
      if (nx * ny > MAX_CELLS) break;
      const cw = W / nx, ch = H / ny;
      const cells = Array.from({ length: nx * ny }, () => []);
      let overflow = 0;
      holes.forEach((h, i) => {
        const x0 = Math.min(h.x1, h.x2) - h.r, x1 = Math.max(h.x1, h.x2) + h.r;
        const y0 = Math.min(h.y1, h.y2) - h.r, y1 = Math.max(h.y1, h.y2) + h.r;
        const i0 = Math.max(0, Math.floor((x0 - bb[0]) / cw)), i1 = Math.min(nx - 1, Math.floor((x1 - bb[0]) / cw));
        const j0 = Math.max(0, Math.floor((y0 - bb[1]) / ch)), j1 = Math.min(ny - 1, Math.floor((y1 - bb[1]) / ch));
        for (let j = j0; j <= j1; j++) for (let k = i0; k <= i1; k++) {
          const c = cells[j * nx + k];
          if (c.length < maxPerCell) c.push(i); else overflow++;
        }
      });
      if (overflow && (baseX << (pass + 1)) * (baseY << (pass + 1)) <= MAX_CELLS) continue;
      const start = new Uint32Array(nx * ny), count = new Uint32Array(nx * ny);
      let total = 0;
      cells.forEach((c, k) => { start[k] = total; count[k] = c.length; total += c.length; });
      const index = new Uint32Array(Math.max(total, 1));
      cells.forEach((c, k) => index.set(c, start[k]));
      return { nx, ny, x0: bb[0], y0: bb[1], cw, ch, start, count, index, overflow, maxPerCell };
    }
    return { nx: baseX, ny: baseY, x0: bb[0], y0: bb[1], cw: W / baseX, ch: H / baseY,
      start: new Uint32Array(baseX * baseY), count: new Uint32Array(baseX * baseY),
      index: new Uint32Array(1), overflow: holes.length, maxPerCell };
  }

  // The part of the 3D panel that is not its PCB material: the panel is the
  // board copies (and the rails/frame), and the substrate beyond them is scrap
  // the router cuts off along the board edges, so it is not drawn. `solid`
  // holds the PCB filled solid — { rings: [[x, y, …]], rects: [[x0, y0, x1, y1]] }
  // — in mm about the panel's centre, and `bb` is the panel's box there. The
  // mask is the complement of the solid grown by `margin`; the growth puts the
  // mask's edge inside the milled void (a bit is a whole diameter outside a
  // board edge), never on PCB material, so the raster edge cannot show in 3D.
  // 1 = hide. Returns null when the solid covers the panel.
  // A V-cut panel's PCB as face regions (the scrap between the boards is in
  // none): each copy's outer ring and each rail rect, counter-clockwise, each
  // holding the panel outline's holes (the boards' cut-outs) that lie inside it.
  function solidRegions(solid, regions) {
    const rev = r => { const o = []; for (let i = r.length - 2; i >= 0; i -= 2) o.push(r[i], r[i + 1]); return o; };
    const outers = (solid.rings || []).filter(r => r.length >= 6).map(r => (ringArea(r) >= 0 ? r : rev(r)))
      .concat((solid.rects || []).map(b => [b[0], b[1], b[2], b[1], b[2], b[3], b[0], b[3]]));
    const cuts = regions.flatMap(r => r.holes).map(h => ({ r: ringArea(h) <= 0 ? h : rev(h), bb: ringBB(h) }));
    return outers.map(o => {
      const b = ringBB(o);
      const holes = cuts.filter(h => h.bb[0] >= b[0] && h.bb[2] <= b[2] && h.bb[1] >= b[1] && h.bb[3] <= b[3] && inRing(h.r[0], h.r[1], o)).map(h => h.r);
      return { outer: o, holes };
    });
  }

  // Is (x, y) inside one of the regions (in an outer ring, not in its holes)?
  function regionTest(regions) {
    const R = regions.map(r => ({ outer: r.outer, ob: ringBB(r.outer), holes: r.holes.map(h => ({ r: h, bb: ringBB(h) })) }));
    const inBB = (b, x, y) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3];
    return (x, y) => R.some(q => inBB(q.ob, x, y) && inRing(x, y, q.outer) && !q.holes.some(h => inBB(h.bb, x, y) && inRing(x, y, h.r)));
  }

  // A ring's edges sorted into pieces by what lies just off them, to their
  // right (outside a counter-clockwise outer ring or a clockwise hole):
  // cls(x, y) gives 0 (no wall there) or a class number. Each edge is sampled
  // every `step` mm and a change of class is found to 1e-4 of the edge.
  // Returns { [cls]: [pieces] }; a piece is the whole ring when all of it is
  // one class, else an open chain (pts.open = true).
  function ringPieces(r, cls, opts = {}) {
    const off = opts.off || 0.02, n = r.length / 2, out = {};
    if (n < 3) return out;
    // A non-finite vertex makes no wall. A huge edge (or a hairline step) is
    // sampled at most MAX_PTS times: past that the step is coarsened, so a
    // malformed outline cannot keep this loop running for hours. 65536 samples
    // is 6.5 km of edge at the 0.1 mm default.
    const MAX_PTS = 1 << 16;
    for (let i = 0; i < r.length; i++) if (!Number.isFinite(r[i])) return out;
    const step0 = opts.step > 0 && Number.isFinite(opts.step) ? opts.step : 0.1;
    let total = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, ax = r[2 * i], ay = r[2 * i + 1], bx = r[2 * j], by = r[2 * j + 1];
      const l = Math.hypot(bx - ax, by - ay);
      if (l > 0 && Number.isFinite(l)) total = Math.min(Number.MAX_VALUE, total + l);
    }
    const step = Math.max(step0, total / MAX_PTS);
    const at = (ax, ay, bx, by, t, nx, ny) => cls(ax + (bx - ax) * t + nx * off, ay + (by - ay) * t + ny * off);
    // runs: [class, x, y] at each change, along the ring from vertex 0
    const runs = [];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, ax = r[2 * i], ay = r[2 * i + 1], bx = r[2 * j], by = r[2 * j + 1];
      const l = Math.hypot(bx - ax, by - ay);
      if (!(l > 0) || !Number.isFinite(l)) continue;
      const nx = (by - ay) / l, ny = -(bx - ax) / l, m = Math.max(1, Math.ceil(l / step));
      let prevT = 0, prev = null;
      for (let q = 0; q < m; q++) {
        const t = (q + 0.5) / m, c = at(ax, ay, bx, by, t, nx, ny);
        if (prev === null) {
          if (!runs.length || runs[runs.length - 1][0] !== c) runs.push([c, ax, ay]);
          else runs[runs.length - 1].push(ax, ay);
        } else if (c !== prev) {
          let lo = prevT, hi = t;
          for (let it = 0; it < 14; it++) { const md = (lo + hi) / 2; if (at(ax, ay, bx, by, md, nx, ny) === prev) lo = md; else hi = md; }
          const x = ax + (bx - ax) * (lo + hi) / 2, y = ay + (by - ay) * (lo + hi) / 2;
          runs[runs.length - 1].push(x, y);
          runs.push([c, x, y]);
        }
        prev = c; prevT = t;
      }
    }
    if (!runs.length) return out;
    // close: every run ends where the next starts
    for (let k = 0; k < runs.length; k++) { const nx = runs[(k + 1) % runs.length]; runs[k].push(nx[1], nx[2]); }
    if (runs.length > 1 && runs[0][0] === runs[runs.length - 1][0]) {
      const last = runs.pop();
      runs[0] = [last[0], ...last.slice(1, -2), ...runs[0].slice(1)];
    }
    if (runs.length === 1) {
      const c = runs[0][0];
      if (c) (out[c] || (out[c] = [])).push(r);
      return out;
    }
    for (const run of runs) {
      if (!run[0]) continue;
      const pts = run.slice(1);
      if (pts.length < 4) continue;
      pts.open = true;
      (out[run[0]] || (out[run[0]] = [])).push(pts);
    }
    return out;
  }

  function offPanelMask(solid, bb, opts = {}) {
    const rings = solid.rings || [], rects = solid.rects || [];
    if (!rings.length && !rects.length) return null;
    const x0 = bb[0], y0 = bb[1];
    const step = Math.max(opts.step || 0.1, Math.max(bb[2] - x0, bb[3] - y0) / (opts.maxCells || 2048));
    const nx = Math.max(1, Math.ceil((bb[2] - x0) / step)), ny = Math.max(1, Math.ceil((bb[3] - y0) / step));
    const keep = new Uint8Array(nx * ny);
    // even-odd fill of the outer rings: they do not overlap (copies are butted)
    const rows = Array.from({ length: ny }, () => []);
    for (const ring of rings) {
      const n = ring.length / 2;
      if (n < 3) continue;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n, ax = ring[2 * i], ay = ring[2 * i + 1], bx = ring[2 * j], by = ring[2 * j + 1];
        if (ay === by) continue;
        const r0 = Math.max(0, Math.ceil((Math.min(ay, by) - y0) / step - 0.5)), r1 = Math.min(ny - 1, Math.floor((Math.max(ay, by) - y0) / step - 0.5));
        for (let r = r0; r <= r1; r++) rows[r].push(ax, ay, bx, by);
      }
    }
    const xs = [];
    for (let r = 0; r < ny; r++) {
      const y = y0 + (r + 0.5) * step, e = rows[r];
      xs.length = 0;
      for (let k = 0; k < e.length; k += 4) {
        const ax = e[k], ay = e[k + 1], bx = e[k + 2], by = e[k + 3];
        if ((ay > y) !== (by > y)) xs.push(ax + (y - ay) * (bx - ax) / (by - ay));
      }
      xs.sort((a, b) => a - b);
      const row = r * nx;
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const i0 = Math.max(0, Math.ceil((xs[k] - x0) / step - 0.5)), i1 = Math.min(nx - 1, Math.floor((xs[k + 1] - x0) / step - 0.5));
        for (let i = i0; i <= i1; i++) keep[row + i] = 1;
      }
    }
    for (const b of rects) {
      const i0 = Math.max(0, Math.ceil((b[0] - x0) / step - 0.5)), i1 = Math.min(nx - 1, Math.floor((b[2] - x0) / step - 0.5));
      const j0 = Math.max(0, Math.ceil((b[1] - y0) / step - 0.5)), j1 = Math.min(ny - 1, Math.floor((b[3] - y0) / step - 0.5));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) keep[j * nx + i] = 1;
    }
    // the solid grown by `margin` (a square of that radius, run-length per row and column)
    const m = Math.max(1, Math.ceil((opts.margin || 0.4) / step));
    const cov = new Uint8Array(nx * ny);
    for (let r = 0; r < ny; r++) {
      const row = r * nx;
      for (let i = 0; i < nx;) {
        if (!keep[row + i]) { i++; continue; }
        let j = i; while (j + 1 < nx && keep[row + j + 1]) j++;
        cov.fill(1, row + Math.max(0, i - m), row + Math.min(nx - 1, j + m) + 1);
        i = j + 1;
      }
    }
    const masked = new Uint8Array(nx * ny).fill(1);
    let count = 0;
    for (let i = 0; i < nx; i++) {
      for (let r = 0; r < ny;) {
        if (!cov[r * nx + i]) { r++; continue; }
        let j = r; while (j + 1 < ny && cov[(j + 1) * nx + i]) j++;
        const a = Math.max(0, r - m), b = Math.min(ny - 1, j + m);
        for (let q = a; q <= b; q++) masked[q * nx + i] = 0;
        r = j + 1;
      }
    }
    for (let k = 0; k < masked.length; k++) if (masked[k]) count++;
    if (!count) return null;
    return { nx, ny, x0, y0, cw: step, ch: step, masked, count, area: +(count * step * step).toFixed(1) };
  }

  // A panel's material that is not connected to any board: a sliver the router
  // leaves standing in a channel or beside the panel edge, cut loose by the
  // toolpath. It is not part of the panel — on a real panel it has already
  // fallen out — so the 3D view does not draw it. Returns the same mask shape as
  // offPanelMask (1 = hide), or null when nothing is loose.
  //
  // `solid`: { rings, rects } the material (the panel sheet), `cuts`: capsules
  // [{ x1, y1, x2, y2, r }] the router slots and drills, `seeds`: rings of the
  // boards — a piece of material is kept when it reaches one of them. A sliver
  // the toolpath only *clips* stays: it is still attached, and the point of the
  // 3D view is to show what the router leaves behind.
  function strayMask(solid, cuts, seeds, bb, opts = {}) {
    const rings = solid.rings || [], rects = solid.rects || [];
    if (!rings.length && !rects.length) return null;
    const x0 = bb[0], y0 = bb[1];
    const step = Math.max(opts.step || 0.1, Math.max(bb[2] - x0, bb[3] - y0) / (opts.maxCells || 2048));
    const nx = Math.max(1, Math.ceil((bb[2] - x0) / step)), ny = Math.max(1, Math.ceil((bb[3] - y0) / step));
    const at = (x, y) => {
      const i = Math.floor((x - x0) / step), j = Math.floor((y - y0) / step);
      return i < 0 || j < 0 || i >= nx || j >= ny ? -1 : j * nx + i;
    };
    const cell = new Uint8Array(nx * ny); // 1 = material
    // even-odd fill of the solid, as offPanelMask
    const rows = Array.from({ length: ny }, () => []);
    for (const ring of rings) {
      const n = ring.length / 2;
      if (n < 3) continue;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n, ax = ring[2 * i], ay = ring[2 * i + 1], bx = ring[2 * j], by = ring[2 * j + 1];
        if (ay === by) continue;
        const r0 = Math.max(0, Math.ceil((Math.min(ay, by) - y0) / step - 0.5)), r1 = Math.min(ny - 1, Math.floor((Math.max(ay, by) - y0) / step - 0.5));
        for (let r = r0; r <= r1; r++) rows[r].push(ax, ay, bx, by);
      }
    }
    const xs = [];
    for (let r = 0; r < ny; r++) {
      const y = y0 + (r + 0.5) * step, e = rows[r];
      xs.length = 0;
      for (let k = 0; k < e.length; k += 4) {
        const ax = e[k], ay = e[k + 1], bx = e[k + 2], by = e[k + 3];
        if ((ay > y) !== (by > y)) xs.push(ax + (y - ay) * (bx - ax) / (by - ay));
      }
      xs.sort((a, b) => a - b);
      const row = r * nx;
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const i0 = Math.max(0, Math.ceil((xs[k] - x0) / step - 0.5)), i1 = Math.min(nx - 1, Math.floor((xs[k + 1] - x0) / step - 0.5));
        for (let i = i0; i <= i1; i++) cell[row + i] = 1;
      }
    }
    for (const b of rects) {
      const i0 = Math.max(0, Math.ceil((b[0] - x0) / step - 0.5)), i1 = Math.min(nx - 1, Math.floor((b[2] - x0) / step - 0.5));
      const j0 = Math.max(0, Math.ceil((b[1] - y0) / step - 0.5)), j1 = Math.min(ny - 1, Math.floor((b[3] - y0) / step - 0.5));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) cell[j * nx + i] = 1;
    }
    // the toolpath: a cell inside a capsule is gone
    for (const c of cuts) {
      const rr = c.r + step * 0.5;
      const i0 = Math.max(0, Math.floor((Math.min(c.x1, c.x2) - rr - x0) / step)), i1 = Math.min(nx - 1, Math.floor((Math.max(c.x1, c.x2) + rr - x0) / step));
      const j0 = Math.max(0, Math.floor((Math.min(c.y1, c.y2) - rr - y0) / step)), j1 = Math.min(ny - 1, Math.floor((Math.max(c.y1, c.y2) + rr - y0) / step));
      const dx = c.x2 - c.x1, dy = c.y2 - c.y1, l2 = dx * dx + dy * dy;
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const x = x0 + (i + 0.5) * step, y = y0 + (j + 0.5) * step;
        const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - c.x1) * dx + (y - c.y1) * dy) / l2)) : 0;
        { const _dx = x - c.x1 - t * dx, _dy = y - c.y1 - t * dy; if (_dx * _dx + _dy * _dy <= c.r * c.r) cell[j * nx + i] = 0; }
      }
    }
    // flood from every cell inside a board: what is reached is the panel.
    // A board ring is a thousand points and its box a million cells: rather
    // than test every cell against every edge, the ring's crossings are taken
    // at the centre of each row it spans (the same even-odd test inRing makes,
    // the same arithmetic) and the cells between a pair are the seeds. The
    // flood then fills runs of cells instead of visiting each cell and its
    // eight neighbours: `keep` is 1 for a seed, 2 for a cell a run has filled.
    const keep = new Uint8Array(nx * ny), stack = [];
    for (const ring of seeds) {
      if (ring.length < 6) continue;
      const b = ringBB(ring);
      const j0 = Math.max(0, Math.floor((b[1] - y0) / step)), j1 = Math.min(ny - 1, Math.floor((b[3] - y0) / step));
      const rows = Array.from({ length: j1 - j0 + 1 }, () => []);
      for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
        const ax = ring[i], ay = ring[i + 1], bx = ring[j], by = ring[j + 1];
        if (ay === by) continue;
        const r0 = Math.max(j0, Math.ceil((Math.min(ay, by) - y0) / step - 0.5)), r1 = Math.min(j1, Math.floor((Math.max(ay, by) - y0) / step - 0.5));
        for (let r = r0; r <= r1; r++) rows[r - j0].push(ax, ay, bx, by);
      }
      for (let r = j0; r <= j1; r++) {
        const e = rows[r - j0];
        if (!e.length) continue;
        const y = y0 + (r + 0.5) * step, xs = [];
        for (let k = 0; k < e.length; k += 4) {
          const ax = e[k], ay = e[k + 1], bx = e[k + 2], by = e[k + 3];
          if ((ay > y) !== (by > y)) xs.push((bx - ax) * (y - ay) / (by - ay) + ax);
        }
        xs.sort((p, q) => p - q);
        const row = r * nx;
        for (let k = 0; k + 1 < xs.length; k += 2) {
          const i0 = Math.max(0, Math.ceil((xs[k] - x0) / step - 0.5)), i1 = Math.min(nx - 1, Math.ceil((xs[k + 1] - x0) / step - 0.5) - 1);
          for (let i = i0; i <= i1; i++) if (cell[row + i] && keep[row + i] !== 1) { keep[row + i] = 1; stack.push(row + i); }
        }
      }
    }
    while (stack.length) {
      const q0 = stack.pop();
      if (keep[q0] === 2) continue;
      const j = (q0 / nx) | 0, row = j * nx;
      let l = q0 - row, r = l;
      while (l > 0 && cell[row + l - 1] && keep[row + l - 1] !== 2) l--;
      while (r < nx - 1 && cell[row + r + 1] && keep[row + r + 1] !== 2) r++;
      for (let x = l; x <= r; x++) keep[row + x] = 2;
      for (let jj = j - 1; jj <= j + 1; jj += 2) {
        if (jj < 0 || jj >= ny) continue;
        const ro = jj * nx, a = Math.max(0, l - 1), b = Math.min(nx - 1, r + 1);
        let on = false;
        for (let x = a; x <= b; x++) {
          const yes = cell[ro + x] && keep[ro + x] !== 2;
          if (yes && !on) stack.push(ro + x);
          on = yes;
        }
      }
    }
    // what was not reached is loose: hide it, grown by `margin` so the edge of
    // the mask stays inside the cut that freed the piece
    const masked = new Uint8Array(nx * ny);
    let count = 0;
    for (let k = 0; k < cell.length; k++) if (cell[k] && !keep[k]) { masked[k] = 1; count++; }
    if (!count) return null;
    const m = Math.max(1, Math.ceil((opts.margin || 0.4) / step));
    const grown = new Uint8Array(masked);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      if (!masked[j * nx + i]) continue;
      for (let jj = Math.max(0, j - m); jj <= Math.min(ny - 1, j + m); jj++)
        for (let ii = Math.max(0, i - m); ii <= Math.min(nx - 1, i + m); ii++) grown[jj * nx + ii] = 1;
    }
    let hide = 0;
    for (let k = 0; k < grown.length; k++) if (grown[k]) hide++;
    return { nx, ny, x0, y0, cw: step, ch: step, masked: grown, count: hide, area: +(count * step * step).toFixed(1) };
  }

  // Everything the scene needs from a model, in model units. `tol` is the
  // joining tolerance: a micrometre, or 1e-6 of the board size if larger.
  function extract(model) {
    const k = mmPerUnit(model.units);
    const byLayer = model.byLayer || {};
    const bb0 = model.bb || model.allBB;
    const tol = Math.max(0.001 / k, Math.hypot(bb0[2] - bb0[0], bb0[3] - bb0[1]) * 1e-6);
    const diag = Math.hypot(bb0[2] - bb0[0], bb0[3] - bb0[1]);
    const loops = outlineLoops(byLayer.BOARD || [], tol, Math.max(tol, Math.min(0.5 / k, diag * 0.005)));
    let regions = boardRegions(loops);
    // Loops that cover only a small part of the design are holes or marks
    // drawn on the outline layer (mounting holes, slots), not the board edge:
    // keep them as cutouts of a board the size of the design.
    const bbArea = (bb0[2] - bb0[0]) * (bb0[3] - bb0[1]);
    const largest = regions.reduce((m, r) => Math.max(m, Math.abs(ringArea(r.outer))), 0);
    const outlineFound = largest >= bbArea * 0.25;
    if (!outlineFound) {
      const [x0, y0, x1, y1] = bb0;
      const outer = [x0, y0, x1, y0, x1, y1, x0, y1];
      const holes = loops.filter(l => { const b = ringBB(l); return b[0] > x0 && b[1] > y0 && b[2] < x1 && b[3] < y1; }).map(l => orient(l, false));
      regions = [{ outer, holes }];
    }
    const bb = ringBB([].concat(...regions.map(r => r.outer)));
    const drills = drillHoles(byLayer.DRILL || [], tol);
    let holes = dropEdgeRoutes(drills.holes, regions.flatMap(r => [r.outer, ...r.holes]), tol);
    const edgeRoutes = drills.holes.length - holes.length;
    // A V-cut panel: each copy's own routed outline is not a cut in the panel —
    // the panel's V-scores and its own router slots separate the boards. A copy's
    // edge strokes would otherwise mill a channel all around every board, so the
    // board reads as a loose piece floating in the sheet instead of a panel.
    const copyRings = model.panel && model.panel.boards && model.panel.boards.rings;
    if (copyRings && copyRings.length) holes = dropEdgeRoutes(holes, copyRings, tol);
    return { mmPerUnit: k, tol, regions, outlineFound, bb, holes, edgeRoutes, skippedDrills: drills.skipped, top: sideLayers(model, 'top'), bottom: sideLayers(model, 'bottom') };
  }

  // Is (x, y) inside one of the cuts besides cuts[self]? `cuts` are capsules
  // { x1, y1, x2, y2, r } in mm and `grid` the holeGrid over them: a cell lookup
  // and a few capsule distances, so a wall's material side is cheap to test.
  function cutInside(cuts, grid) {
    return (x, y, self = -1) => {
      const i = Math.floor((x - grid.x0) / grid.cw), j = Math.floor((y - grid.y0) / grid.ch);
      if (i < 0 || j < 0 || i >= grid.nx || j >= grid.ny) return false;
      const k = j * grid.nx + i, s = grid.start[k], n = grid.count[k];
      for (let q = 0; q < n; q++) {
        const idx = grid.index[s + q];
        if (idx === self) continue;
        const c = cuts[idx], dx = c.x2 - c.x1, dy = c.y2 - c.y1, l2 = dx * dx + dy * dy;
        const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - c.x1) * dx + (y - c.y1) * dy) / l2)) : 0;
        { const _dx = x - c.x1 - t * dx, _dy = y - c.y1 - t * dy; if (_dx * _dx + _dy * _dy < c.r * c.r) return true; }
      }
      return false;
    };
  }

  // A wall ring split by which of its edges stand: all of them, the ring as
  // given; some, open chains of the runs (pts.open = true); none, nothing.
  // Runs are cut at a dropped edge so none of them wraps around the ring.
  function keepRuns(ring, keep) {
    const n = keep.length;
    if (keep.every(v => v)) return [ring];
    if (!keep.some(v => v)) return [];
    let s0 = 0;
    while (keep[s0]) s0++;
    const out = [];
    let cur = null;
    for (let k = 1; k <= n; k++) {
      const i = (s0 + k) % n, j = (i + 1) % n;
      if (!keep[i]) { if (cur) { out.push(cur); cur = null; } continue; }
      if (!cur) { cur = [ring[2 * i], ring[2 * i + 1]]; cur.open = true; }
      cur.push(ring[2 * j], ring[2 * j + 1]);
    }
    if (cur) out.push(cur);
    return out;
  }

  return { mmPerUnit, ringArea, inRing, ringBB, circleRing, chainPolylines, outlineLoops, boardRegions, drillHoles, dropEdgeRoutes, sideLayers, silkPartItems, holeGrid, isCopperMetal, isPad, copperKind, copperOpKind, offPanelMask, strayMask, solidRegions, regionTest, ringPieces, cutInside, keepRuns, extract };
});
