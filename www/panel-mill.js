/* CAMView — milling geometry for panels (tabs, mouse bites, the routed contour).
 *
 * Works on primitives in mm:
 *   { k: 'ln', x0, y0, x, y } | { k: 'arc', x0, y0, x, y, cx, cy, cw }
 * the same shape panel-export.js reads from Gerber, so the export can run the
 * contour on the source's true lines and arcs while the preview runs it on the
 * viewer's sampled outline.
 *
 * The routed contour is the boundary of boards ∪ frame ∪ tabs. Boards and the
 * frame never overlap each other (the layout keeps a gap), so only the tabs,
 * axis-parallel rectangles, cut anything: every primitive is split where a tab
 * edge crosses it, and a piece is kept when it is not inside anything else.
 * Pure data in / data out: no DOM; window.PanelMill and require() in Node.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PanelMill = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const TAU = 2 * Math.PI;
  // query lines are nudged off the exact value so they do not run through a vertex
  const NUDGE = 3.7e-8;

  const radius = p => Math.hypot(p.x0 - p.cx, p.y0 - p.cy);
  // Signed sweep of an arc, start to end (counter-clockwise positive); a closed arc is a full turn.
  function sweepOf(p) {
    let d = Math.atan2(p.y - p.cy, p.x - p.cx) - Math.atan2(p.y0 - p.cy, p.x0 - p.cx);
    if (p.cw) { if (d >= -1e-12) d -= TAU; } else if (d <= 1e-12) d += TAU;
    return d;
  }
  // Angle parameter of a point on an arc: 0 at the start, |sweep| at the end.
  function arcParam(p, x, y) {
    const a0 = Math.atan2(p.y0 - p.cy, p.x0 - p.cx), a = Math.atan2(y - p.cy, x - p.cx);
    let t = p.cw ? a0 - a : a - a0;
    t %= TAU; if (t < 0) t += TAU;
    return t;
  }
  // (src: the object a primitive was read from, kept so a caller can tell which source objects a loop used)
  const reverse = p => { const q = p.k === 'arc' ? { k: 'arc', x0: p.x, y0: p.y, x: p.x0, y: p.y0, cx: p.cx, cy: p.cy, cw: !p.cw } : { k: 'ln', x0: p.x, y0: p.y, x: p.x0, y: p.y0 }; if (p.src !== undefined) q.src = p.src; return q; };
  function bboxOf(p) {
    if (p.k !== 'arc') return [Math.min(p.x0, p.x), Math.min(p.y0, p.y), Math.max(p.x0, p.x), Math.max(p.y0, p.y)];
    const r = radius(p), sw = Math.abs(sweepOf(p));
    const b = [Math.min(p.x0, p.x), Math.min(p.y0, p.y), Math.max(p.x0, p.x), Math.max(p.y0, p.y)];
    for (const [ang, dx, dy] of [[0, 1, 0], [Math.PI / 2, 0, 1], [Math.PI, -1, 0], [3 * Math.PI / 2, 0, -1]]) {
      const x = p.cx + r * Math.cos(ang), y = p.cy + r * Math.sin(ang);
      if (arcParam(p, x, y) <= sw + 1e-12) { if (dx) b[dx > 0 ? 2 : 0] = dx > 0 ? Math.max(b[2], x) : Math.min(b[0], x); if (dy) b[dy > 0 ? 3 : 1] = dy > 0 ? Math.max(b[3], y) : Math.min(b[1], y); }
    }
    return b;
  }
  const midOf = p => {
    if (p.k !== 'arc') return [(p.x0 + p.x) / 2, (p.y0 + p.y) / 2];
    const a = Math.atan2(p.y0 - p.cy, p.x0 - p.cx) + sweepOf(p) / 2, r = radius(p);
    return [p.cx + r * Math.cos(a), p.cy + r * Math.sin(a)];
  };
  // Affine map [a, b, c, d, e, f] (the Canvas2D order) of a primitive; a mirror flips arcs.
  function transform(p, m) {
    const T = (x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
    const [x0, y0] = T(p.x0, p.y0), [x, y] = T(p.x, p.y);
    if (p.k !== 'arc') return { k: 'ln', x0, y0, x, y };
    const [cx, cy] = T(p.cx, p.cy);
    return { k: 'arc', x0, y0, x, y, cx, cy, cw: (m[0] * m[3] - m[1] * m[2] < 0) ? !p.cw : p.cw };
  }
  // Flat point lists (the viewer's outline: [x0, y0, x1, y1, …], .closed) to line primitives.
  function fromPolylines(list) {
    const out = [];
    for (const pl of list) {
      const n = pl.length >> 1;
      for (let i = 0; i + 1 < n; i++) if (pl[2 * i] !== pl[2 * i + 2] || pl[2 * i + 1] !== pl[2 * i + 3]) out.push({ k: 'ln', x0: pl[2 * i], y0: pl[2 * i + 1], x: pl[2 * i + 2], y: pl[2 * i + 3] });
      if (pl.closed && n > 2 && (pl[0] !== pl[2 * n - 2] || pl[1] !== pl[2 * n - 1])) out.push({ k: 'ln', x0: pl[2 * n - 2], y0: pl[2 * n - 1], x: pl[0], y: pl[1] });
    }
    return out;
  }
  const rectPrims = r => [
    { k: 'ln', x0: r[0], y0: r[1], x: r[2], y: r[1] }, { k: 'ln', x0: r[2], y0: r[1], x: r[2], y: r[3] },
    { k: 'ln', x0: r[2], y0: r[3], x: r[0], y: r[3] }, { k: 'ln', x0: r[0], y0: r[3], x: r[0], y: r[1] }];

  // Join primitives end to end into closed loops (each loop in walking order,
  // pieces turned round where needed). Pieces that close no loop come back in `open`.
  function chain(prims, tol = 1e-3) {
    const cell = tol * 4, grid = new Map(), used = new Uint8Array(prims.length);
    const key = (x, y) => Math.round(x / cell) + ',' + Math.round(y / cell);
    const put = (x, y, i, end) => { const k = key(x, y); if (!grid.has(k)) grid.set(k, []); grid.get(k).push([i, end]); };
    prims.forEach((p, i) => { put(p.x0, p.y0, i, 0); put(p.x, p.y, i, 1); });
    const find = (x, y) => {
      const cx = Math.round(x / cell), cy = Math.round(y / cell);
      let best = null, bd = tol;
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const [i, end] of grid.get((cx + a) + ',' + (cy + b)) || []) {
        if (used[i]) continue;
        const p = prims[i], d = end ? Math.hypot(p.x - x, p.y - y) : Math.hypot(p.x0 - x, p.y0 - y);
        if (d <= bd) { bd = d; best = [i, end]; }
      }
      return best;
    };
    const loops = [], open = [];
    for (let s = 0; s < prims.length; s++) {
      if (used[s]) continue;
      used[s] = 1;
      const run = [prims[s]];
      // forwards from the end, then backwards from the start
      for (;;) { const l = run[run.length - 1], f = find(l.x, l.y); if (!f) break; used[f[0]] = 1; run.push(f[1] ? reverse(prims[f[0]]) : prims[f[0]]); }
      for (;;) { const h = run[0], f = find(h.x0, h.y0); if (!f) break; used[f[0]] = 1; run.unshift(f[1] ? prims[f[0]] : reverse(prims[f[0]])); }
      const h = run[0], l = run[run.length - 1];
      const closed = Math.hypot(h.x0 - l.x, h.y0 - l.y) <= tol && (run.length > 2 || run.some(p => p.k === 'arc'));
      (closed ? loops : open).push(run);
    }
    return { loops, open };
  }

  // Close an outline that has gaps: join the open runs end to end with straight
  // lines no longer than maxGap, nearest ends first. Returns { loops, bridges:
  // [length of each added line], open: runs still open }.
  function closeGaps(runs, maxGap, minArea = 0) {
    const left = runs.map(r => r.slice()), loops = [], bridges = [], open = [];
    const line = (a, b) => ({ k: 'ln', x0: a[0], y0: a[1], x: b[0], y: b[1] });
    while (left.length) {
      let cur = left.shift();
      for (;;) {
        const h = cur[0], t = cur[cur.length - 1], end = [t.x, t.y];
        const dSelf = Math.hypot(h.x0 - end[0], h.y0 - end[1]);
        let best = null;
        left.forEach((r, i) => {
          const a = r[0], z = r[r.length - 1];
          const d0 = Math.hypot(a.x0 - end[0], a.y0 - end[1]), d1 = Math.hypot(z.x - end[0], z.y - end[1]);
          if (!best || Math.min(d0, d1) < best.d) best = { i, d: Math.min(d0, d1), rev: d1 < d0 };
        });
        // closing a run on itself must give a real shape (a corner arc and its chord is not one)
        const selfOk = dSelf <= maxGap && (dSelf <= 1e-9 || Math.abs(area(cur.concat([line(end, [h.x0, h.y0])]))) >= minArea);
        if (selfOk && (!best || dSelf <= best.d)) {
          if (dSelf > 1e-9) { cur.push(line(end, [h.x0, h.y0])); bridges.push(dSelf); }
          loops.push(cur); break;
        }
        if (!best || best.d > maxGap) { open.push(cur); break; }
        let r = left.splice(best.i, 1)[0];
        if (best.rev) r = r.slice().reverse().map(reverse);
        if (best.d > 1e-9) { cur.push(line(end, [r[0].x0, r[0].y0])); bridges.push(best.d); }
        cur = cur.concat(r);
      }
    }
    return { loops, bridges, open };
  }

  // A board's edge from its outline primitives: the closed loops (5 µm), and
  // the open runs joined across gaps up to a quarter of the board's short side.
  // Loops without area (a line drawn twice) are dropped. bb: the board's box.
  function edgeLoops(prims, bb) {
    // a stroke drawn twice (either way round) counts once
    const seen = new Map(), twins = [], q = v => Math.round(v * 1000);
    const uniq = prims.filter(p => {
      if (p.k !== 'arc' && Math.hypot(p.x - p.x0, p.y - p.y0) <= 1e-9) return false;
      const a = [q(p.x0), q(p.y0)].join(), b = [q(p.x), q(p.y)].join(), c = p.k === 'arc' ? [q(p.cx), q(p.cy)].join() : '';
      const k1 = a + '|' + b + '|' + c + (p.k === 'arc' ? (p.cw ? 'w' : 'c') : ''), k2 = b + '|' + a + '|' + c + (p.k === 'arc' ? (p.cw ? 'c' : 'w') : '');
      const first = seen.get(k1) || seen.get(k2);
      if (first) { twins.push([p, first]); return false; }
      seen.set(k1, p); return true;
    });
    const ch = chain(uniq, 0.005);
    let loops = ch.loops, bridges = [];
    if (ch.open.length && bb) {
      const g = closeGaps(ch.open, Math.min(bb[2] - bb[0], bb[3] - bb[1]) / 4, (bb[2] - bb[0]) * (bb[3] - bb[1]) / 4);
      loops = loops.concat(g.loops); bridges = g.bridges;
    }
    loops = loops.filter(l => Math.abs(area(l)) > 1e-6);
    // the source objects the loops replace, a stroke's duplicates included
    const used = new Set([].concat(...loops).map(p => p.src).filter(x => x !== undefined));
    for (const [p, first] of twins) if (p.src !== undefined && used.has(first.src)) used.add(p.src);
    return { loops, bridges, used };
  }

  // A grid over primitives for line and box queries.
  function index(prims) {
    let b = [Infinity, Infinity, -Infinity, -Infinity];
    const boxes = prims.map(p => { const q = bboxOf(p); b = [Math.min(b[0], q[0]), Math.min(b[1], q[1]), Math.max(b[2], q[2]), Math.max(b[3], q[3])]; return q; });
    if (!prims.length) b = [0, 0, 1, 1];
    const n = Math.max(1, Math.min(128, Math.ceil(Math.sqrt(prims.length)))), cw = Math.max((b[2] - b[0]) / n, 1e-6), ch = Math.max((b[3] - b[1]) / n, 1e-6);
    const cells = Array.from({ length: n * n }, () => []);
    const cix = x => Math.min(n - 1, Math.max(0, Math.floor((x - b[0]) / cw))), ciy = y => Math.min(n - 1, Math.max(0, Math.floor((y - b[1]) / ch)));
    boxes.forEach((q, i) => { for (let a = cix(q[0]); a <= cix(q[2]); a++) for (let c = ciy(q[1]); c <= ciy(q[3]); c++) cells[c * n + a].push(i); });
    let stamp = 1;
    const seen = new Uint32Array(prims.length);
    const query = q => {
      const out = [];
      if (q[2] < b[0] || q[0] > b[2] || q[3] < b[1] || q[1] > b[3]) return out;
      stamp++;
      for (let a = cix(q[0]); a <= cix(q[2]); a++) for (let c = ciy(q[1]); c <= ciy(q[3]); c++) for (const i of cells[c * n + a]) {
        if (seen[i] === stamp) continue; seen[i] = stamp;
        const r = boxes[i];
        if (r[2] >= q[0] && r[0] <= q[2] && r[3] >= q[1] && r[1] <= q[3]) out.push(i);
      }
      return out;
    };
    return { prims, boxes, bb: b, query };
  }

  // Where a primitive crosses the axis-parallel line (axis 'y': y = c, returns
  // x values; axis 'x': x = c, returns y values), each with its parameter.
  function crossLine(p, axis, c) {
    const out = [];
    const u0 = axis === 'y' ? p.y0 : p.x0, u1 = axis === 'y' ? p.y : p.x;
    if (p.k !== 'arc') {
      if ((u0 > c) === (u1 > c)) return out;
      const t = (c - u0) / (u1 - u0);
      out.push({ v: axis === 'y' ? p.x0 + t * (p.x - p.x0) : p.y0 + t * (p.y - p.y0), t });
      return out;
    }
    const r = radius(p), d = c - (axis === 'y' ? p.cy : p.cx);
    if (Math.abs(d) >= r) return out;
    const h = Math.sqrt(r * r - d * d), sw = Math.abs(sweepOf(p));
    for (const s of [-1, 1]) {
      const x = axis === 'y' ? p.cx + s * h : p.cx + d, y = axis === 'y' ? p.cy + d : p.cy + s * h;
      const t = arcParam(p, x, y);
      if (t > 1e-12 && t < sw - 1e-12) out.push({ v: axis === 'y' ? x : y, t });
    }
    return out;
  }
  // Every crossing of an indexed outline with an axis-parallel line, sorted.
  function hits(ix, axis, c) {
    c += NUDGE;
    const q = axis === 'y' ? [-Infinity, c, Infinity, c] : [c, -Infinity, c, Infinity];
    const out = [];
    for (const i of ix.query(q)) for (const h of crossLine(ix.prims[i], axis, c)) out.push(h.v);
    return out.sort((a, b) => a - b);
  }
  // Even-odd: inside the region the indexed loops bound.
  function inside(ix, x, y) {
    let n = 0;
    for (const v of hits(ix, 'y', y)) if (v > x) n++;
    return n % 2 === 1;
  }

  // Split a primitive at sorted parameters, using the given points as the cut points.
  function splitAt(p, cuts) {
    if (!cuts.length) return [p];
    cuts.sort((a, b) => a.t - b.t);
    const out = [];
    let x0 = p.x0, y0 = p.y0;
    for (const c of cuts) {
      if (Math.hypot(c.x - x0, c.y - y0) > 1e-9) out.push(p.k === 'arc' ? { k: 'arc', x0, y0, x: c.x, y: c.y, cx: p.cx, cy: p.cy, cw: p.cw } : { k: 'ln', x0, y0, x: c.x, y: c.y });
      x0 = c.x; y0 = c.y;
    }
    if (Math.hypot(p.x - x0, p.y - y0) > 1e-9) out.push(p.k === 'arc' ? { k: 'arc', x0, y0, x: p.x, y: p.y, cx: p.cx, cy: p.cy, cw: p.cw } : { k: 'ln', x0, y0, x: p.x, y: p.y });
    return out;
  }
  const inRect = (r, x, y, e = 1e-9) => x > r[0] + e && x < r[2] - e && y > r[1] + e && y < r[3] - e;

  // The boundary of shapes ∪ rects. shapes: [{ ix }] (index() of each shape's
  // closed loops; even-odd, so holes work), mutually disjoint; rects: the tabs,
  // [x0, y0, x1, y1]. Returns { pieces: [prim], loops: [[prim]], open: [[prim]] }:
  // the pieces as written (source primitives where no tab touches them), and the same chained.
  function contour(shapes, rects) {
    const pieces = [];
    const edges = rects.map(r => rectPrims(r).map(p => ({ p, cuts: [] })));
    for (const S of shapes) {
      const cuts = new Map();
      for (let ri = 0; ri < rects.length; ri++) {
        const r = rects[ri];
        for (const i of S.ix.query(r)) {
          const p = S.ix.prims[i];
          edges[ri].forEach((E, ei) => {
            const e = E.p, axis = ei % 2 ? 'x' : 'y', c = axis === 'y' ? e.y0 : e.x0;
            const lo = axis === 'y' ? Math.min(e.x0, e.x) : Math.min(e.y0, e.y), hi = axis === 'y' ? Math.max(e.x0, e.x) : Math.max(e.y0, e.y);
            for (const h of crossLine(p, axis, c)) {
              if (h.v <= lo || h.v >= hi) continue;
              const x = axis === 'y' ? h.v : c, y = axis === 'y' ? c : h.v;
              if (!cuts.has(i)) cuts.set(i, []);
              cuts.get(i).push({ t: h.t, x, y });
              E.cuts.push({ t: axis === 'y' ? (x - e.x0) / (e.x - e.x0) : (y - e.y0) / (e.y - e.y0), x, y });
            }
          });
        }
      }
      S.ix.prims.forEach((p, i) => {
        const near = rects.filter(r => { const b = S.ix.boxes[i]; return b[2] >= r[0] && b[0] <= r[2] && b[3] >= r[1] && b[1] <= r[3]; });
        if (!near.length) { pieces.push(p); return; }
        for (const q of splitAt(p, cuts.get(i) || [])) { const [mx, my] = midOf(q); if (!near.some(r => inRect(r, mx, my))) pieces.push(q); }
      });
    }
    // tab against tab: perpendicular edges cross at a point
    for (let a = 0; a < rects.length; a++) for (let b = a + 1; b < rects.length; b++) {
      for (let ea = 0; ea < 4; ea++) for (let eb = 0; eb < 4; eb++) {
        if (ea % 2 === eb % 2) continue;
        const H = ea % 2 ? edges[b][eb] : edges[a][ea], V = ea % 2 ? edges[a][ea] : edges[b][eb];
        const y = H.p.y0, x = V.p.x0;
        if (x > Math.min(H.p.x0, H.p.x) && x < Math.max(H.p.x0, H.p.x) && y > Math.min(V.p.y0, V.p.y) && y < Math.max(V.p.y0, V.p.y)) {
          H.cuts.push({ t: (x - H.p.x0) / (H.p.x - H.p.x0), x, y });
          V.cuts.push({ t: (y - V.p.y0) / (V.p.y - V.p.y0), x, y });
        }
      }
    }
    edges.forEach((list, ri) => {
      for (const E of list) for (const q of splitAt(E.p, E.cuts)) {
        const [mx, my] = midOf(q);
        if (rects.some((r, j) => j !== ri && inRect(r, mx, my))) continue;
        if (shapes.some(S => mx >= S.ix.bb[0] && mx <= S.ix.bb[2] && my >= S.ix.bb[1] && my <= S.ix.bb[3] && inside(S.ix, mx, my))) continue;
        pieces.push(q);
      }
    });
    // the same tolerance the outline was chained with: source strokes may meet only within a few µm
    const { loops, open } = chain(pieces, 0.005);
    return { pieces, loops, open };
  }

  // Signed area of a loop (counter-clockwise positive), arcs included.
  function area(loop) {
    let a = 0;
    for (const p of loop) {
      a += (p.x0 * p.y - p.x * p.y0) / 2;
      if (p.k === 'arc') { const r = radius(p), s = sweepOf(p); a += r * r * (s - Math.sin(s)) / 2; }
    }
    return a;
  }
  // A loop as a flat point list (arcs sampled at most `step` radians apart).
  function sample(loop, step = Math.PI / 36) {
    const out = [];
    for (const p of loop) {
      if (!out.length) out.push(p.x0, p.y0);
      if (p.k === 'arc') {
        const sw = sweepOf(p), n = Math.max(1, Math.ceil(Math.abs(sw) / step)), r = radius(p), a0 = Math.atan2(p.y0 - p.cy, p.x0 - p.cx);
        for (let i = 1; i < n; i++) out.push(p.cx + r * Math.cos(a0 + sw * i / n), p.cy + r * Math.sin(a0 + sw * i / n));
      }
      out.push(p.x, p.y);
    }
    return out;
  }

  return { edgeLoops, closeGaps, TAU, sweepOf, arcParam, reverse, bboxOf, midOf, transform, fromPolylines, rectPrims, chain, index, crossLine, hits, inside, splitAt, contour, area, sample };
});
