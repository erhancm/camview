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
  const api = factory(root.PanelProfiles || (typeof require === 'function' ? require('./panel-profiles.js') : null));
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Panel = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (PP) {
  'use strict';

  const ROTATIONS = [0, 90, 180, 270];
  const FRAMES = { none: 'No rails', tb: 'Rails top and bottom', lr: 'Rails left and right', frame: 'Full frame' };
  const METHODS = { vcut: 'V-cut', milling: 'Milling (tabs and mouse bites)' };

  // Settings a new panel starts from. null = take the value from the fab profile.
  function defaults() {
    return {
      v: 1, profile: 'jlcpcb', method: 'vcut',
      rows: 2, cols: 2, rot: 0, altRot: false,
      gapX: null, gapY: null,
      frame: 'tb', rail: { t: null, b: null, l: null, r: null },
      // V-cut: angle (°), residual web (mm), board thickness (mm), score extension past the panel edge (mm); null = profile/default
      vcut: { angle: null, web: null, thickness: null, ext: null },
      // hand edits of the automatic scores, by anchor: 'off' (removed) or a shift in mm
      vedit: {},
    };
  }
  // Fill in anything missing or invalid (settings come from storage or a file).
  function normalize(s) {
    const d = defaults(), o = Object.assign({}, d, s || {});
    o.rail = Object.assign({}, d.rail, (s && s.rail) || {});
    if (!PP.PROFILES.some(p => p.id === o.profile)) o.profile = d.profile;
    if (!METHODS[o.method]) o.method = d.method;
    if (!FRAMES[o.frame]) o.frame = d.frame;
    o.rows = clampInt(o.rows, 1, 50, d.rows); o.cols = clampInt(o.cols, 1, 50, d.cols);
    o.rot = ROTATIONS.includes(+o.rot) ? +o.rot : 0;
    o.altRot = !!o.altRot;
    for (const k of ['gapX', 'gapY']) o[k] = num(o[k]);
    for (const k of ['t', 'b', 'l', 'r']) o.rail[k] = num(o.rail[k]);
    o.vcut = Object.assign({}, d.vcut, (s && s.vcut) || {});
    for (const k of Object.keys(d.vcut)) o.vcut[k] = num(o.vcut[k]);
    const ve = (s && s.vedit && typeof s.vedit === 'object') ? s.vedit : {};
    o.vedit = {};
    for (const [k, v] of Object.entries(ve)) if (/^(l|r|b|t|c\d+[ab]?|r\d+[ab]?)$/.test(k) && (v === 'off' || (Number.isFinite(+v) && v !== null && v !== ''))) o.vedit[k] = v === 'off' ? 'off' : +v;
    return o;
  }
  const num = v => (v === null || v === undefined || v === '' || !Number.isFinite(+v) || +v < 0 ? null : +v);
  const clampInt = (v, lo, hi, def) => (Number.isFinite(+v) ? Math.min(hi, Math.max(lo, Math.round(+v))) : def);

  // Gap and rail widths in effect (settings override, else the profile).
  function effective(s, rules) {
    const gapDef = s.method === 'vcut' ? rules.vcutGap : rules.millGap;
    const gapX = s.gapX ?? gapDef, gapY = s.gapY ?? gapDef;
    const has = { t: s.frame === 'tb' || s.frame === 'frame', b: s.frame === 'tb' || s.frame === 'frame', l: s.frame === 'lr' || s.frame === 'frame', r: s.frame === 'lr' || s.frame === 'frame' };
    const rail = {};
    for (const k of ['t', 'b', 'l', 'r']) rail[k] = has[k] ? (s.rail[k] ?? rules.railWidth) : 0;
    // milled panels have a routed slot between the boards and the rails too; V-cut rails butt against the boards
    const railGap = s.method === 'milling' ? Math.max(gapX, gapY) : 0;
    return { gapX, gapY, rail, railGap };
  }

  // Rotation of the copy in row `row`: alternate rows turn 180° more.
  const rotOf = (s, row) => (s.rot + (s.altRot && row % 2 ? 180 : 0)) % 360;

  // Affine transform of one copy, board mm -> panel mm, as [a, b, c, d, e, f]
  // (x' = a x + c y + e, y' = b x + d y + f; the Canvas2D order). The board's
  // bounding-box centre lands on the cell centre, turned counter-clockwise by rot.
  function transformOf(bb, rot, cx, cy) {
    const t = rot * Math.PI / 180;
    // exact for the right angles the layout uses
    const c = rot % 90 === 0 ? [1, 0, -1, 0][rot / 90 % 4] : Math.cos(t), s = rot % 90 === 0 ? [0, 1, 0, -1][rot / 90 % 4] : Math.sin(t);
    const bx = (bb[0] + bb[2]) / 2, by = (bb[1] + bb[3]) / 2;
    return [c, s, -s, c, cx - (c * bx - s * by), cy - (s * bx + c * by)];
  }
  const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  function invert(m) {
    const det = m[0] * m[3] - m[1] * m[2];
    const a = m[3] / det, b = -m[1] / det, c = -m[2] / det, d = m[0] / det;
    return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
  }
  function mapBB(m, bb) {
    const p = [apply(m, bb[0], bb[1]), apply(m, bb[2], bb[1]), apply(m, bb[0], bb[3]), apply(m, bb[2], bb[3])];
    return [Math.min(...p.map(q => q[0])), Math.min(...p.map(q => q[1])), Math.max(...p.map(q => q[0])), Math.max(...p.map(q => q[1]))];
  }

  // Lay out the panel. bb: the board's outline bounding box in mm.
  // Returns { settings, rules, w, h, boards: [{ row, col, rot, m, bb }], rails: [[x0,y0,x1,y1]], gaps, findings }.
  // board (optional): the copper and outline the V-cut checks need (see vcutDrc).
  function layout(bb, settings, board) {
    const s = normalize(settings), rules = PP.values(s.profile);
    const e = effective(s, rules);
    const bw = bb[2] - bb[0], bh = bb[3] - bb[1];
    const quarter = r => r === 90 || r === 270;
    // every copy in a row has the same footprint; alternate rows only add 180°
    const cw = quarter(s.rot) ? bh : bw, ch = quarter(s.rot) ? bw : bh;
    const x0 = e.rail.l + (e.rail.l ? e.railGap : 0), y0 = e.rail.b + (e.rail.b ? e.railGap : 0);
    const arrayW = s.cols * cw + (s.cols - 1) * e.gapX, arrayH = s.rows * ch + (s.rows - 1) * e.gapY;
    const w = x0 + arrayW + (e.rail.r ? e.railGap : 0) + e.rail.r;
    const h = y0 + arrayH + (e.rail.t ? e.railGap : 0) + e.rail.t;
    const boards = [];
    for (let row = 0; row < s.rows; row++) for (let col = 0; col < s.cols; col++) {
      const rot = rotOf(s, row);
      const cx = x0 + col * (cw + e.gapX) + cw / 2, cy = y0 + row * (ch + e.gapY) + ch / 2;
      const m = transformOf(bb, rot, cx, cy);
      boards.push({ row, col, rot, m, bb: mapBB(m, bb) });
    }
    const rails = [];
    if (e.rail.b) rails.push([0, 0, w, e.rail.b]);
    if (e.rail.t) rails.push([0, h - e.rail.t, w, h]);
    if (e.rail.l) rails.push([0, e.rail.b, e.rail.l, h - e.rail.t]);
    if (e.rail.r) rails.push([w - e.rail.r, e.rail.b, w, h - e.rail.t]);
    const P = { settings: s, rules, w, h, srcBB: bb.slice(), board: { w: bw, h: bh }, cell: { w: cw, h: ch }, boards, rails, gaps: e, array: [x0, y0, x0 + arrayW, y0 + arrayH] };
    P.vcut = vcutParams(P);
    P.vscores = vscores(P);
    P.findings = check(P);
    if (s.method === 'vcut') {
      // two scores on one line would report the same thing twice
      const seen = new Set(P.findings.map(f => f.text));
      for (const f of vcutDrc(P, board || null)) if (!seen.has(f.text)) { seen.add(f.text); P.findings.push(f); }
    }
    return P;
  }

  // ---- V-cut ----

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
    const g = P.gaps, n = axis === 'x' ? P.settings.cols : P.settings.rows;
    const size = axis === 'x' ? P.cell.w : P.cell.h, gap = axis === 'x' ? g.gapX : g.gapY;
    const a0 = axis === 'x' ? P.array[0] : P.array[1];
    const out = [];
    for (let i = 0; i < n; i++) {
      const lo = a0 + i * (size + gap);
      out.push(lo, lo + size);
      if (i < n - 1 && gap > 0) out.push(lo + size + gap / 2);
    }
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
    for (const [axis, n, size, gap, lo, hi, a0] of [['x', s.cols, P.cell.w, g.gapX, 'l', 'r', P.array[0]], ['y', s.rows, P.cell.h, g.gapY, 'b', 't', P.array[1]]]) {
      const pre = axis === 'x' ? 'c' : 'r';
      if (g.rail[lo] > 0) add(axis, lo, a0);
      for (let i = 0; i < n - 1; i++) {
        const edge = a0 + (i + 1) * size + i * gap;
        if (gap > 0) { add(axis, pre + i + 'a', edge); add(axis, pre + i + 'b', edge + gap); }
        else add(axis, pre + i, edge);
      }
      if (g.rail[hi] > 0) add(axis, hi, a0 + n * size + (n - 1) * gap);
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
    // a score through the middle of a copy cuts the board in two
    for (const v of live) {
      const hit = P.boards.findIndex(b => v.axis === 'x' ? v.at > b.bb[0] + 0.01 && v.at < b.bb[2] - 0.01 : v.at > b.bb[1] + 0.01 && v.at < b.bb[3] - 0.01);
      if (hit >= 0) { const b = P.boards[hit]; out.push({ level: 'error', text: `The score at ${where(v)} runs through copy ${hit + 1} (column ${b.col + 1}, row ${b.row + 1}) and would cut it in two.`, bb: b.bb.slice() }); }
    }
    if (!board) return out;

    // copper clearance, per score: the closest copper of any copy. Only copper
    // on the board counts: drawings or coupons outside its outline are not
    // panelized copper (and an item crossing the edge is 0 mm from it).
    const sb = P.srcBB, onBoard = q => q[2] >= sb[0] - EPS && q[0] <= sb[2] + EPS && q[3] >= sb[1] - EPS && q[1] <= sb[3] + EPS;
    const copper = board.copper.filter(onBoard);
    if (copper.length < board.copper.length) out.push({ level: 'info', text: `${board.copper.length - copper.length} copper object${board.copper.length - copper.length === 1 ? '' : 's'} lie outside the board outline and are left out of the V-cut checks.` });
    const lim = r.vcutCopper, rec = r.vcutCopperRec;
    const reach = Math.max(lim, rec || 0);
    const cache = new Map(); // board-frame line -> { d, box }
    const nearest = (bax, c) => {
      const key = bax + ':' + c.toFixed(6);
      if (cache.has(key)) return cache.get(key);
      let best = { d: Infinity, box: null };
      for (const q of copper) {
        const lo = bax === 'x' ? q[0] : q[1], hi = bax === 'x' ? q[2] : q[3];
        const d = Math.max(0, lo - c, c - hi);
        if (d < best.d) best = { d, box: q };
      }
      cache.set(key, best);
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
        const n = nearest(bax, c);
        if (n.box && (!worst || n.d < worst.d - 1e-9)) {
          // mark only the strip of that copper next to the score, not all of a plane
          const q = n.box.slice(), band = n.d + 1;
          if (bax === 'x') { q[0] = Math.max(q[0], c - band); q[2] = Math.min(q[2], c + band); } else { q[1] = Math.max(q[1], c - band); q[3] = Math.min(q[3], c + band); }
          worst = { d: n.d, i, box: mapBB(b.m, q) };
        }
      });
      if (!worst) continue;
      const b = P.boards[worst.i], copy = `copy ${worst.i + 1} (column ${b.col + 1}, row ${b.row + 1})`;
      if (worst.d < lim - 1e-6) out.push({ level: 'error', text: `Copper ${fmt(worst.d)} mm from the score at ${where(v)}, in ${copy}; ${name} needs at least ${fmt(lim)} mm.`, bb: worst.box });
      else if (rec && worst.d < rec - 1e-6) out.push({ level: 'warn', text: `Copper ${fmt(worst.d)} mm from the score at ${where(v)}, in ${copy}: allowed, ${name} recommends ${fmt(rec)} mm.`, bb: worst.box });
    }

    // the board's edges along a score must be straight from end to end
    const O = board.outline && board.outline.length ? outlineSides(board.outline) : null;
    if (!O) { out.push({ level: 'info', text: 'The design has no board outline: whether its edges are straight along the scores is not checked.' }); return out; }
    const bad = new Map(); // board side -> { score, copy }
    for (const v of live) P.boards.forEach((b, i) => {
      const inv = invert(b.m);
      for (const [k, sd] of Object.entries(O.sides)) {
        // this board side in the panel: an axis-parallel line
        const p = sd.ax === 'x' ? apply(b.m, sd.c, sd.lo) : apply(b.m, sd.lo, sd.c), q = sd.ax === 'x' ? apply(b.m, sd.c, sd.hi) : apply(b.m, sd.hi, sd.c);
        const vertical = Math.abs(p[0] - q[0]) < 1e-9;
        if ((v.axis === 'x') !== vertical) continue;
        if (Math.abs((vertical ? p[0] : p[1]) - v.at) > 0.05) continue;
        if (sd.covered >= sd.len - 0.05 && sd.runs.length === 1) continue;
        if (!bad.has(k)) bad.set(k, { v, i, sd, inv });
      }
    });
    const sideName = { l: 'left', r: 'right', b: 'bottom', t: 'top' };
    for (const [k, { v, i, sd }] of bad) {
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
          const P = layout(bb, Object.assign({}, s, { rows, cols: c, rot }));
          if (P.findings.some(f => /larger than/.test(f.text))) break;
          cols = c;
        }
        if (!cols) break;
        const P = layout(bb, Object.assign({}, s, { rows, cols, rot }));
        if (P.findings.some(f => /smaller than/.test(f.text))) continue;
        const count = rows * cols;
        // more copies first, then the squarer panel
        const sq = Math.abs(P.w - P.h);
        if (!best || count > best.count || (count === best.count && sq < best.sq)) best = { rows, cols, rot, count, sq };
      }
    }
    return best && { rows: best.rows, cols: best.cols, rot: best.rot, count: best.count };
  }

  // Score edits: remove/restore by anchor, or move a score to `at` (mm).
  function editScore(settings, anchor, change) {
    const s = normalize(settings), ve = Object.assign({}, s.vedit);
    if (change === 'toggle') { if (ve[anchor] === 'off') delete ve[anchor]; else ve[anchor] = 'off'; }
    else if (change === 'reset') delete ve[anchor];
    else if (typeof change === 'object' && Number.isFinite(change.shift)) { if (Math.abs(change.shift) < 1e-9) delete ve[anchor]; else ve[anchor] = change.shift; }
    return normalize(Object.assign({}, s, { vedit: ve }));
  }

  return { ROTATIONS, FRAMES, METHODS, defaults, normalize, effective, layout, fill, transformOf, apply, invert, mapBB, vscores, scoreTargets, editScore, outlineSides, vcutDrc };
});
