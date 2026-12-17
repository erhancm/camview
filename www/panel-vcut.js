/* CAMView — V-score lines and their design-rule checks.
 *
 * Part of panel.js, split out by topic: panel.js re-exports the public API.
 * Loaded as a classic script (window.PanelVcut) and via require() in Node. */
(function (root, factory) {
  const req = n => (typeof require === 'function' ? require(n) : null);
  const api = factory(
    root.PanelProfiles || req('./panel-profiles.js'),
    root.PanelGeom || req('./panel-geom.js')
  );
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PanelVcut = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (PP, PanelGeom) {
  'use strict';
  const { apply, invert, mapBB } = PanelGeom;

  // Groove parameters in effect: angle, board thickness, residual web, extension.
  function vcutParams(P) {
    const s = P.settings, r = P.rules, v = s.vcut;
    const thickness = v.thickness ?? 1.6;
    const web = v.web ?? Math.max(r.vcutWeb * thickness, r.vcutWebMin || 0);
    return { angle: v.angle ?? r.vcutAngle, thickness, web, ext: v.ext ?? 0, thicknessSet: v.thickness != null };
  }

  // Lines a score can sit on, per axis ('x': vertical lines at x = at;
  // 'y': horizontal lines at y = at): every board edge, every gap centre and
  // every board-rail boundary. Dragged scores snap to these.
  function scoreTargets(P, axis) {
    const g = P.gaps, cells = axis === 'x' ? P.cols : P.rows, gap = axis === 'x' ? g.gapX : g.gapY;
    const out = [];
    cells.forEach(([lo, hi], i) => {
      out.push(lo, hi);
      if (i < cells.length - 1 && gap > 0) out.push(hi + gap / 2);
    });
    // the edges of copies narrower than their column / lower than their row
    for (const b of P.boards) out.push(...(axis === 'x' ? [b.bb[0], b.bb[2]] : [b.bb[1], b.bb[3]]));
    return [...new Set(out.map(v => Math.round(v * 1e6) / 1e6))].sort((a, b) => a - b);
  }

  // The automatic scores and their hand edits. One score on every shared
  // boundary between columns / rows (two, one per board edge, when there is a
  // gap) and one on every boundary between the boards and a rail. Each runs
  // edge to edge across the panel, ext past it. Milled panels have none.
  // [{ axis, at, anchor, auto, off, shift, from, to }]
  function vscores(P) {
    const s = P.settings;
    if (s.method !== 'vcut') return [];
    const g = P.gaps, ext = P.vcut.ext, out = [];
    const add = (axis, anchor, at) => {
      const e = s.vedit[anchor], off = e === 'off', shift = typeof e === 'number' ? e : 0;
      const len = axis === 'x' ? P.h : P.w;
      out.push({ axis, anchor, auto: at, at: at + shift, shift, off, from: -ext, to: len + ext });
    };
    for (const [axis, cells, gap, lo, hi] of [['x', P.cols, g.gapX, 'l', 'r'], ['y', P.rows, g.gapY, 'b', 't']]) {
      const pre = axis === 'x' ? 'c' : 'r', n = cells.length;
      if (g.rail[lo] > 0) add(axis, lo, cells[0][0]);
      for (let i = 0; i < n - 1; i++) {
        if (gap > 0) { add(axis, pre + i + 'a', cells[i][1]); add(axis, pre + i + 'b', cells[i + 1][0]); }
        else add(axis, pre + i, cells[i][1]);
      }
      if (g.rail[hi] > 0) add(axis, hi, cells[n - 1][1]);
    }
    return out;
  }

  const fmt = n => (Math.round(n * 100) / 100).toString();
  const EPS = 1e-6;

  // How much of each side of the board outline is one straight line. sides:
  // { l, r, b, t: { len, covered, runs } } in the board's own frame. A V-score
  // can only separate a board along a side that is straight edge to edge.
  function outlineSides(outline) {
    const pts = [];
    for (const pl of outline) for (let i = 0; i + 1 < pl.length; i += 2) pts.push(pl[i], pl[i + 1]);
    if (!pts.length) return null;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < pts.length; i += 2) { x0 = Math.min(x0, pts[i]); x1 = Math.max(x1, pts[i]); y0 = Math.min(y0, pts[i + 1]); y1 = Math.max(y1, pts[i + 1]); }
    const tol = 0.02;
    const sides = { l: { c: x0, ax: 'x', lo: y0, hi: y1 }, r: { c: x1, ax: 'x', lo: y0, hi: y1 }, b: { c: y0, ax: 'y', lo: x0, hi: x1 }, t: { c: y1, ax: 'y', lo: x0, hi: x1 } };
    for (const sd of Object.values(sides)) sd.iv = [];
    for (const pl of outline) {
      const closed = pl.closed;
      const n = pl.length / 2, m = closed ? n : n - 1;
      for (let i = 0; i < m; i++) {
        const j = (i + 1) % n, ax = pl[2 * i], ay = pl[2 * i + 1], bx = pl[2 * j], by = pl[2 * j + 1];
        for (const sd of Object.values(sides)) {
          if (sd.ax === 'x' && Math.abs(ax - sd.c) <= tol && Math.abs(bx - sd.c) <= tol) sd.iv.push([Math.min(ay, by), Math.max(ay, by)]);
          if (sd.ax === 'y' && Math.abs(ay - sd.c) <= tol && Math.abs(by - sd.c) <= tol) sd.iv.push([Math.min(ax, bx), Math.max(ax, bx)]);
        }
      }
    }
    for (const sd of Object.values(sides)) {
      sd.iv.sort((a, b) => a[0] - b[0]);
      const runs = [];
      for (const v of sd.iv) { const last = runs[runs.length - 1]; if (last && v[0] <= last[1] + tol) last[1] = Math.max(last[1], v[1]); else runs.push(v.slice()); }
      sd.runs = runs; sd.len = sd.hi - sd.lo; sd.covered = runs.reduce((a, v) => a + v[1] - v[0], 0);
      delete sd.iv;
    }
    return { bb: [x0, y0, x1, y1], sides };
  }

  // V-cut checks. board (optional): { copper: [[x0,y0,x1,y1], …] boxes of the
  // copper items in the board's own frame (mm), outline: [flat point lists
  // with .closed], name } — without it only the geometric checks run.
  // Distances from copper to an axis-parallel line are exact from the items'
  // boxes (a shape's distance to such a line is its extent's).
  function vcutDrc(P, board) {
    const out = [], r = P.rules, name = PP.byId(P.settings.profile).name, V = P.vcut;
    const live = P.vscores.filter(v => !v.off);
    const where = v => `${v.axis === 'x' ? 'x' : 'y'} = ${fmt(v.at)} mm`;
    const lineBB = (v, a, b) => v.axis === 'x' ? [v.at - 1, a, v.at + 1, b] : [a, v.at - 1, b, v.at + 1];
    // board thickness
    if (V.thickness < r.vcutThicknessMin - EPS || V.thickness > r.vcutThicknessMax + EPS)
      out.push({ level: 'error', text: `Board thickness ${fmt(V.thickness)} mm is outside ${name}'s V-cut range ${fmt(r.vcutThicknessMin)}–${fmt(r.vcutThicknessMax)} mm.` });
    if (V.web < (r.vcutWebMin || 0) - EPS) out.push({ level: 'warn', text: `Residual web ${fmt(V.web)} mm is thinner than ${name}'s minimum ${fmt(r.vcutWebMin)} mm.` });
    if (V.web >= V.thickness - EPS) out.push({ level: 'error', text: `Residual web ${fmt(V.web)} mm leaves no groove in a ${fmt(V.thickness)} mm board.` });
    // spacing between parallel scores
    for (const ax of ['x', 'y']) {
      const at = live.filter(v => v.axis === ax).sort((a, b) => a.at - b.at);
      for (let i = 1; i < at.length; i++) {
        const d = at[i].at - at[i - 1].at;
        if (d < EPS) out.push({ level: 'warn', text: `Two scores lie on top of each other at ${where(at[i])}.`, bb: lineBB(at[i], 0, ax === 'x' ? P.h : P.w) });
        else if (d < r.vcutSpacing - EPS) out.push({ level: 'warn', text: `Scores at ${where(at[i - 1])} and ${fmt(at[i].at)} mm are ${fmt(d)} mm apart; ${name} wants at least ${fmt(r.vcutSpacing)} mm.`, bb: ax === 'x' ? [at[i - 1].at, 0, at[i].at, P.h] : [0, at[i - 1].at, P.w, at[i].at] });
      }
    }
    // copies smaller than their cell (turned a quarter against their column or
    // row): a score on the cell's edge leaves a strip of panel on the board
    const R = P.routes;
    P.boards.forEach((b, i) => {
      const sideName = ['left', 'bottom', 'right', 'top'], short = [], routed = [];
      for (let k = 0; k < 4; k++) {
        if (Math.abs(b.bb[k] - b.cell[k]) < 0.01) continue;
        const ax = k % 2 ? 'y' : 'x', c = b.bb[k];
        // a hand-moved score on the copy's edge separates it there
        if (live.some(v => v.axis === ax && Math.abs(v.at - c) < 0.05)) continue;
        // so does a router slot along the whole side
        const lo = ax === 'x' ? 0 : 1;
        if (R && !R.gaps.some(g => g.copy === i && g.bb[lo] <= c + 0.5 && g.bb[lo + 2] >= c - 0.5) && !R.slots.some(q => q.auto && q.off && q.copy === i)) routed.push(sideName[k]);
        else short.push(sideName[k]);
      }
      if (routed.length) out.push({ level: 'info', text: `Copy ${i + 1} (column ${b.col + 1}, row ${b.row + 1}) is set back from the scores on its ${routed.join(', ')} side${routed.length === 1 ? '' : 's'}: the router cuts it free there.`, bb: b.bb.slice() });
      if (short.length) out.push({ level: 'error', text: `Copy ${i + 1} (column ${b.col + 1}, row ${b.row + 1}, turned ${b.rot}°) does not reach the scores on its ${short.join(', ')} side${short.length === 1 ? '' : 's'}: V-cut would leave panel material on it. Turn the copies of its row and column alike, or use milling.`, bb: b.bb.slice() });
    });
    // a score through the middle of a copy cuts the board in two
    for (const v of live) {
      const hit = P.boards.findIndex(b => v.axis === 'x' ? v.at > b.bb[0] + 0.01 && v.at < b.bb[2] - 0.01 : v.at > b.bb[1] + 0.01 && v.at < b.bb[3] - 0.01);
      if (hit >= 0) { const b = P.boards[hit]; out.push({ level: 'error', text: `The score at ${where(v)} runs through copy ${hit + 1} (column ${b.col + 1}, row ${b.row + 1}) and would cut it in two.`, bb: b.bb.slice() }); }
    }
    if (!board) return out;

    // copper clearance, per score: the closest copper of any copy. Only copper
    // on the board counts: drawings or coupons outside its outline are not
    // panelized copper (and an item crossing the edge is 0 mm from it).
    // Mixed members each keep their own copper list and board box.
    const keyOf = b => (P.memberBoards && b.member != null) ? b.member : (P.members && b.member != null ? P.members[b.member].design : 'one');
    const geomOf = b => {
      if (P.memberBoards && b.member != null) return P.memberBoards[b.member] || board;
      if (P.members && b.member != null && P.members[b.member]) return board[P.members[b.member].design] || board;
      return board;
    };
    const geos = new Map();
    for (const b of P.boards) {
      const key = keyOf(b);
      if (geos.has(key)) continue;
      const gd = geomOf(b) || board;
      const sb = Array.isArray(gd.bb) && gd.bb.length === 4 ? gd.bb : P.srcBB;
      const onBoard = q => q[2] >= sb[0] - EPS && q[0] <= sb[2] + EPS && q[3] >= sb[1] - EPS && q[1] <= sb[3] + EPS;
      const all = gd.copper || [];
      const copper = all.filter(onBoard);
      if (copper.length < all.length) out.push({ level: 'info', text: `${all.length - copper.length} copper object${all.length - copper.length === 1 ? '' : 's'} lie outside the board outline and are left out of the V-cut checks.` });
      geos.set(key, { copper, silk: gd.silk || [], cache: new Map() }); // board-frame line -> { d, box, cross }
    }
    const lim = r.vcutCopper, rec = r.vcutCopperRec;
    const reach = Math.max(lim, rec || 0);
    const nearest = (entry, bax, c) => {
      const key = bax + ':' + c.toFixed(6);
      if (entry.cache.has(key)) return entry.cache.get(key);
      let best = { d: Infinity, box: null, cross: false };
      for (const q of entry.copper) {
        const lo = bax === 'x' ? q[0] : q[1], hi = bax === 'x' ? q[2] : q[3];
        const d = Math.max(0, lo - c, c - hi);
        const cross = lo < c - 1e-6 && hi > c + 1e-6;
        if (d < best.d || (d === best.d && cross && !best.cross)) best = { d, box: q, cross };
      }
      entry.cache.set(key, best);
      return best;
    };
    for (const v of live) {
      let worst = null;
      P.boards.forEach((b, i) => {
        const lo = v.axis === 'x' ? b.bb[0] : b.bb[1], hi = v.axis === 'x' ? b.bb[2] : b.bb[3];
        if (v.at < lo - reach - 1 || v.at > hi + reach + 1) return;
        // the score line in this copy's own frame (copies turn by right angles)
        const inv = invert(b.m), p = v.axis === 'x' ? [v.at, 0] : [0, v.at], q = v.axis === 'x' ? [v.at, 1] : [1, v.at];
        const [ax, ay] = apply(inv, p[0], p[1]), [bx2] = apply(inv, q[0], q[1]);
        const bax = Math.abs(bx2 - ax) < 1e-9 ? 'x' : 'y', c = bax === 'x' ? ax : ay;
        const n = nearest(geos.get(keyOf(b)), bax, c);
        if (n.box && (!worst || n.d < worst.d - 1e-9 || (Math.abs(n.d - worst.d) <= 1e-9 && n.cross && !worst.cross))) {
          // mark only the strip of that copper next to the score, not all of a plane
          const q = n.box.slice(), band = n.d + 1;
          if (bax === 'x') { q[0] = Math.max(q[0], c - band); q[2] = Math.min(q[2], c + band); } else { q[1] = Math.max(q[1], c - band); q[3] = Math.min(q[3], c + band); }
          worst = { d: n.d, i, box: mapBB(b.m, q), cross: n.cross };
        }
      });
      if (!worst) continue;
      const b = P.boards[worst.i], copy = `copy ${worst.i + 1} (column ${b.col + 1}, row ${b.row + 1})`;
      if (worst.cross) out.push({ level: 'error', text: `Copper crosses the score at ${where(v)}, in ${copy}: the V-score cuts through the copper. Keep the copper inside the board edge or move the score.`, bb: worst.box });
      else if (worst.d < lim - 1e-6) out.push({ level: 'error', text: `Copper ${fmt(worst.d)} mm from the score at ${where(v)}, in ${copy}; ${name} needs at least ${fmt(lim)} mm.`, bb: worst.box });
      else if (rec && worst.d < rec - 1e-6) out.push({ level: 'warn', text: `Copper ${fmt(worst.d)} mm from the score at ${where(v)}, in ${copy}: allowed, ${name} recommends ${fmt(rec)} mm.`, bb: worst.box });
    }

    // silkscreen that crosses a score: the V-score cuts the printed legend
    // (and a V-score through a legend line is a layout mistake, not a fab rule)
    for (const v of live) {
      const hits = [];
      P.boards.forEach((b, i) => {
        const entry = geos.get(keyOf(b));
        if (!entry || !entry.silk.length) return;
        const inv = invert(b.m), p = v.axis === 'x' ? [v.at, 0] : [0, v.at], q = v.axis === 'x' ? [v.at, 1] : [1, v.at];
        const [ax, ay] = apply(inv, p[0], p[1]), [bx2] = apply(inv, q[0], q[1]);
        const bax = Math.abs(bx2 - ax) < 1e-9 ? 'x' : 'y', c = bax === 'x' ? ax : ay;
        let box = null;
        for (const s of entry.silk) {
          const lo = bax === 'x' ? s[0] : s[1], hi = bax === 'x' ? s[2] : s[3];
          if (lo < c - 1e-4 && hi > c + 1e-4) {
            const q2 = s.slice(), band = 1;
            if (bax === 'x') { q2[0] = Math.max(q2[0], c - band); q2[2] = Math.min(q2[2], c + band); } else { q2[1] = Math.max(q2[1], c - band); q2[3] = Math.min(q2[3], c + band); }
            box = mapBB(b.m, q2);
            break;
          }
        }
        if (box) hits.push({ i, box });
      });
      if (!hits.length) continue;
      const list = hits.slice(0, 4).map(h => `copy ${h.i + 1}`).join(', ') + (hits.length > 4 ? ` and ${hits.length - 4} more` : '');
      out.push({ level: 'warn', text: `Silkscreen crosses the score at ${where(v)} in ${list}: the V-score cuts the printed legend. Keep the silkscreen inside the board edge or move the score.`, bb: hits[0].box });
    }

    // the board's edges along a score must be straight from end to end; with
    // router slots computed, the stretches off the scores are routed and the
    // router checks name what it cannot reach
    if (P.routes) return out;
    const outs = new Map();
    for (const b of P.boards) {
      const key = keyOf(b);
      if (outs.has(key)) continue;
      const gd = geomOf(b);
      const O = gd && gd.outline && gd.outline.length ? outlineSides(gd.outline) : null;
      if (!O) out.push({ level: 'info', text: 'The design has no board outline: whether its edges are straight along the scores is not checked.' });
      outs.set(key, O);
    }
    if ([...outs.values()].every(O => !O)) return out;
    const bad = new Map(); // board side -> { score, copy }
    for (const v of live) P.boards.forEach((b, i) => {
      const O = outs.get(keyOf(b));
      if (!O) return;
      const inv = invert(b.m);
      for (const [k, sd] of Object.entries(O.sides)) {
        // this board side in the panel: an axis-parallel line
        const p = sd.ax === 'x' ? apply(b.m, sd.c, sd.lo) : apply(b.m, sd.lo, sd.c), q = sd.ax === 'x' ? apply(b.m, sd.c, sd.hi) : apply(b.m, sd.hi, sd.c);
        const vertical = Math.abs(p[0] - q[0]) < 1e-9;
        if ((v.axis === 'x') !== vertical) continue;
        if (Math.abs((vertical ? p[0] : p[1]) - v.at) > 0.05) continue;
        if (sd.covered >= sd.len - 0.05 && sd.runs.length === 1) continue;
        const bk = keyOf(b) + ':' + k;
        if (!bad.has(bk)) bad.set(bk, { v, i, sd, inv, side: k });
      }
    });
    const sideName = { l: 'left', r: 'right', b: 'bottom', t: 'top' };
    for (const { v, i, sd, side: k } of bad.values()) {
      const runs = sd.runs, b = P.boards[i];
      const sbb = mapBB(b.m, sd.ax === 'x' ? [sd.c - 0.5, sd.lo, sd.c + 0.5, sd.hi] : [sd.lo, sd.c - 0.5, sd.hi, sd.c + 0.5]);
      if (runs.length === 1) {
        const a = runs[0][0] - sd.lo, z = sd.hi - runs[0][1];
        const corners = Math.max(a, z) <= 3;
        out.push({ level: corners ? 'info' : 'warn', text: corners
          ? `The board's ${sideName[k]} edge is straight except ${fmt(a)} / ${fmt(z)} mm at its ends (rounded or chamfered corners): the V-score at ${where(v)} leaves the corners square.`
          : `Only ${fmt(runs[0][1] - runs[0][0])} of the ${fmt(sd.len)} mm ${sideName[k]} edge is straight along the score at ${where(v)}: a V-score cuts straight through; consider milling.`, bb: sbb });
      } else {
        out.push({ level: 'warn', text: `The board's ${sideName[k]} edge along the score at ${where(v)} is not one straight line (${runs.length ? fmt(sd.covered) + ' of ' + fmt(sd.len) + ' mm straight, in ' + runs.length + ' pieces' : 'it is curved or slanted'}): V-cut needs a rectangular board there; consider milling.`, bb: sbb });
      }
    }
    return out;
  }

  // ---- V-cut panels: router slots ----
  // A V-score cuts only straight through, edge to edge. Wherever a copy's edge
  // leaves the live score lines and the panel edge (notches, rounded or
  // chamfered corners, cut-outs, a side set back from its score) a router has
  // to cut it free. The automatic slots follow those stretches at the bit's
  // radius: each slot is the cutter's centre line, so drawn at the bit's width
  // it is the material removed. They stop where the bit would touch another
  // copy (or cut back into the board, in an inside corner). The operator can
  // remove automatic slots and add straight ones.

  return { EPS, fmt, outlineSides, scoreTargets, vcutDrc, vcutParams, vscores };
});
