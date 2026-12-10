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
  const api = factory(root.PanelProfiles || req('./panel-profiles.js'), root.PanelMill || req('./panel-mill.js'));
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Panel = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (PP, PM) {
  'use strict';

  const ROTATIONS = [0, 90, 180, 270];
  const FRAMES = { none: 'No rails', tb: 'Rails top and bottom', lr: 'Rails left and right', frame: 'Full frame' };
  const METHODS = { vcut: 'V-cut', milling: 'Milling (tabs and mouse bites)' };
  const PATTERNS = { none: 'None', rows: 'Every second row 180°', cols: 'Every second column 180°', checker: 'Checkerboard 180°' };
  const FID_SIDES = { auto: 'As on the board', top: 'Top', bottom: 'Bottom', both: 'Top and bottom', none: 'None' };

  // Settings a new panel starts from. null = take the value from the fab profile.
  function defaults() {
    return {
      v: 1, profile: 'jlcpcb', method: 'vcut',
      rows: 2, cols: 2, rot: 0,
      // extra turns, added to rot: a pattern of 180° turns ('none' | 'rows' |
      // 'cols' | 'checker'), per row and per column (by index from the bottom /
      // left) and per copy ('row_col'); each 0 / 90 / 180 / 270
      pattern: 'none', rowRot: {}, colRot: {}, cellRot: {},
      gapX: null, gapY: null,
      frame: 'tb', rail: { t: null, b: null, l: null, r: null },
      // V-cut: angle (°), residual web (mm), board thickness (mm), score extension past the panel edge (mm); null = profile/default
      vcut: { angle: null, web: null, thickness: null, ext: null },
      // hand edits of the automatic scores, by anchor: 'off' (removed) or a shift in mm
      vedit: {},
      // panel fiducials: sides 'top'|'bottom'|'both'|'none'; size from the board's
      // own fiducial (template) or the values here; null = profile
      fid: { sides: 'auto', source: 'board', pick: 0, d: null, mask: null, clear: null, count: null, edge: null },
      // tooling holes: count 0/2/3/4 (null = profile), diameter, plated, centre to the panel's side edge.
      // circles: turn the board outline's exact circular cut-outs into drilled holes (not routed);
      // tools: per diameter found, plated through or not (absent = not plated)
      tool: { count: null, d: null, plated: null, inset: null, circles: true, tools: {} },
      // hand edits of marks by id (f0…, t0…, x0…): 'off' or { x, y } in panel mm; added fiducials
      medit: {}, fidAdd: [],
      // free texts on the rails: { text, side, size, rail: 'b'|'t'|'l'|'r', align: 'l'|'c'|'r' }
      texts: [],
      // milling: tab width, tabs per board side (null = by length), mouse-bite hole
      // diameter, spacing (edge to edge), holes per tab, centre into the board (× d)
      mill: { tabW: null, tabs: null, d: null, spacing: null, n: null, inset: null },
      // hand edits of tabs by id (R0_1_0 …): 'off' or a shift along the edge in mm
      tedit: {},
      // V-cut router slots: bit diameter (null = the profile's routing width);
      // hand edits of the automatic slots by id (s<row>_<col>_<n>): 'off';
      // the operator's own straight slots { x0, y0, x1, y1 } (cutter centre line, panel mm)
      rout: { bit: null, tools: [1.2, 1.5, 2], sectBits: {} }, redit: {}, routEnds: {}, routAdd: [],
      // output format: 'gerber' | 'odb'; null = the source's own (Gerber for PADS)
      out: null,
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
    // the old 'alternate rows' checkbox is the 'rows' pattern
    if (!PATTERNS[o.pattern] || (s && s.altRot && s.pattern === undefined)) o.pattern = s && s.altRot ? 'rows' : 'none';
    delete o.altRot;
    const turns = (v, re) => {
      const out = {};
      if (v && typeof v === 'object') for (const [k, r] of Object.entries(v)) if (re.test(k) && ROTATIONS.includes(+r) && +r) out[k] = +r;
      return out;
    };
    o.rowRot = turns(o.rowRot, /^\d{1,2}$/); o.colRot = turns(o.colRot, /^\d{1,2}$/); o.cellRot = turns(o.cellRot, /^\d{1,2}_\d{1,2}$/);
    o.out = o.out === 'gerber' || o.out === 'odb' ? o.out : null;
    // hand-edited ends of the automatic router slots, by id: [x0, y0, x1, y1] in panel mm
    o.routEnds = {};
    if (s && s.routEnds && typeof s.routEnds === 'object') for (const [k, v] of Object.entries(s.routEnds)) {
      if (!/^s\d+_\d+_\d+$/.test(k) || !Array.isArray(v) || v.length !== 4 || !v.every(n => Number.isFinite(+n))) continue;
      o.routEnds[k] = v.map(n => Math.round(+n * 1000) / 1000);
    }
    for (const k of ['gapX', 'gapY']) o[k] = num(o[k]);
    for (const k of ['t', 'b', 'l', 'r']) o.rail[k] = num(o.rail[k]);
    o.vcut = Object.assign({}, d.vcut, (s && s.vcut) || {});
    for (const k of Object.keys(d.vcut)) o.vcut[k] = num(o.vcut[k]);
    o.fid = Object.assign({}, d.fid, (s && s.fid) || {});
    if (!FID_SIDES[o.fid.sides]) o.fid.sides = d.fid.sides;
    o.fid.source = o.fid.source === 'custom' ? 'custom' : 'board';
    for (const k of ['d', 'mask', 'clear', 'edge']) o.fid[k] = num(o.fid[k]);
    o.fid.count = [3, 4].includes(+o.fid.count) ? +o.fid.count : null;
    o.fid.pick = Number.isInteger(+o.fid.pick) && +o.fid.pick >= 0 ? +o.fid.pick : 0;
    o.tool = Object.assign({}, d.tool, (s && s.tool) || {});
    o.tool.count = [0, 2, 3, 4].includes(+o.tool.count) && o.tool.count !== null && o.tool.count !== '' ? +o.tool.count : null;
    for (const k of ['d', 'inset']) o.tool[k] = num(o.tool[k]);
    o.tool.plated = typeof o.tool.plated === 'boolean' ? o.tool.plated : null;
    o.tool.circles = typeof o.tool.circles === 'boolean' ? o.tool.circles : true;
    // plated flags of the drill tools found for the board's round cut-outs, by diameter (mm, 3 decimals)
    o.tool.tools = {};
    const tt = s && s.tool && s.tool.tools;
    if (tt && typeof tt === 'object') for (const [k, v] of Object.entries(tt)) {
      const d = Math.round(+k * 1000) / 1000;
      if (Number.isFinite(d) && d >= 0.1 && d <= 10 && v === true) o.tool.tools[String(d)] = true;
    }
    const me = (s && s.medit && typeof s.medit === 'object') ? s.medit : {};
    o.medit = {};
    for (const [k, v] of Object.entries(me)) {
      if (!/^[ftx]\d+$/.test(k)) continue;
      if (v === 'off') o.medit[k] = 'off';
      else if (v && Number.isFinite(+v.x) && Number.isFinite(+v.y)) o.medit[k] = { x: +v.x, y: +v.y };
    }
    o.fidAdd = Array.isArray(s && s.fidAdd) ? s.fidAdd.filter(q => q && Number.isFinite(+q.x) && Number.isFinite(+q.y)).slice(0, 20).map(q => ({ x: +q.x, y: +q.y })) : [];
    o.texts = Array.isArray(s && s.texts) ? s.texts.slice(0, 10).map(t => ({
      text: String((t && t.text) || '').slice(0, 120), side: t && t.side === 'bottom' ? 'bottom' : 'top',
      size: Number.isFinite(+(t && t.size)) && +t.size > 0 ? Math.min(10, +t.size) : 1.5,
      rail: ['b', 't', 'l', 'r'].includes(t && t.rail) ? t.rail : 'b', align: ['l', 'c', 'r'].includes(t && t.align) ? t.align : 'c',
    })) : [];
    o.mill = Object.assign({}, d.mill, (s && s.mill) || {});
    for (const k of ['tabW', 'd', 'spacing']) o.mill[k] = num(o.mill[k]);
    o.mill.tabs = Number.isFinite(+o.mill.tabs) && o.mill.tabs !== null && o.mill.tabs !== '' && +o.mill.tabs >= 1 ? Math.min(10, Math.round(+o.mill.tabs)) : null;
    o.mill.n = Number.isFinite(+o.mill.n) && o.mill.n !== null && o.mill.n !== '' && +o.mill.n >= 0 ? Math.min(20, Math.round(+o.mill.n)) : null;
    o.mill.inset = o.mill.inset === null || o.mill.inset === '' || !Number.isFinite(+o.mill.inset) ? null : Math.max(-1, Math.min(1, +o.mill.inset));
    const te = (s && s.tedit && typeof s.tedit === 'object') ? s.tedit : {};
    o.tedit = {};
    for (const [k, v] of Object.entries(te)) if (/^[RTLB]\d+_\d+_\d+$/.test(k) && (v === 'off' || (v !== null && v !== '' && Number.isFinite(+v)))) o.tedit[k] = v === 'off' ? 'off' : +v;
    const rr = (s && s.rout) || {};
    o.rout = { bit: num(rr.bit), tools: d.rout.tools.slice(), sectBits: {} };
    if (o.rout.bit !== null && o.rout.bit < 0.1) o.rout.bit = null;
    if (Array.isArray(rr.tools)) {
      const t = [...new Set(rr.tools.map(Number).filter(v => Number.isFinite(v) && v >= 0.1 && v <= 10))].sort((a, b) => a - b);
      if (t.length) o.rout.tools = t;
    }
    if (rr.sectBits && typeof rr.sectBits === 'object') for (const [k, v] of Object.entries(rr.sectBits)) {
      if (/^r\d+_\d+$/.test(k) && Number.isFinite(+v) && +v >= 0.1 && +v <= 10) o.rout.sectBits[k] = Math.round(+v * 100) / 100;
    }
    const re = (s && s.redit && typeof s.redit === 'object') ? s.redit : {};
    o.redit = {};
    for (const [k, v] of Object.entries(re)) if (/^s\d+_\d+_\d+$/.test(k) && v === 'off') o.redit[k] = 'off';
    const fin = v => Number.isFinite(+v) && v !== null && v !== '';
    o.routAdd = Array.isArray(s && s.routAdd) ? s.routAdd.filter(q => q && fin(q.x0) && fin(q.y0) && fin(q.x1) && fin(q.y1)).slice(0, 50).map(q => ({ x0: +q.x0, y0: +q.y0, x1: +q.x1, y1: +q.y1 })) : [];
    const ve = (s && s.vedit && typeof s.vedit === 'object') ? s.vedit : {};
    o.vedit = {};
    for (const [k, v] of Object.entries(ve)) if (/^(l|r|b|t|c\d+[ab]?|r\d+[ab]?)$/.test(k) && (v === 'off' || (Number.isFinite(+v) && v !== null && v !== ''))) o.vedit[k] = v === 'off' ? 'off' : +v;
    return o;
  }
  // What a new design takes over from the last one panelized: the general
  // choices (fab, separation, frame, V-cut angle and web, fiducial / tooling /
  // milling parameters, rail texts, output format). The layout and every hand
  // edit (scores, tabs, marks, the board fiducial picked as template) belong to
  // the board they were made on and start fresh; so does the board thickness.
  function carry(s) {
    const o = normalize(s), d = defaults();
    return normalize({
      profile: o.profile, method: o.method, frame: o.frame, rail: o.rail,
      vcut: Object.assign({}, o.vcut, { thickness: null }),
      fid: Object.assign({}, o.fid, { pick: 0 }), tool: o.tool, mill: o.mill, rout: { bit: o.rout.bit, tools: o.rout.tools.slice() },
      texts: o.texts, out: o.out,
      rows: d.rows, cols: d.cols, rot: d.rot, pattern: d.pattern, rowRot: d.rowRot, colRot: d.colRot, cellRot: d.cellRot, gapX: d.gapX, gapY: d.gapY,
    });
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

  // Rotation of the copy at (row, col): the panel's rotation plus the pattern,
  // its row's, its column's and its own extra turn.
  function rotOf(s, row, col) {
    const odd = { none: 0, rows: row % 2, cols: col % 2, checker: (row + col) % 2 }[s.pattern] || 0;
    return (s.rot + 180 * odd + (s.rowRot[row] || 0) + (s.colRot[col] || 0) + (s.cellRot[row + '_' + col] || 0)) % 360;
  }
  // Extra turn of one row ('row'), column ('col') or copy ('cell', at 'row_col'):
  // a rotation sets it, 'reset' clears every extra turn and the pattern.
  function editTurn(settings, kind, at, rot) {
    const s = normalize(settings);
    if (kind === 'reset') return normalize(Object.assign({}, s, { pattern: 'none', rowRot: {}, colRot: {}, cellRot: {} }));
    const key = { row: 'rowRot', col: 'colRot', cell: 'cellRot' }[kind];
    if (!key) return s;
    const t = Object.assign({}, s[key]), r = ((Math.round(+rot / 90) * 90) % 360 + 360) % 360;
    if (r) t[at] = r; else delete t[at];
    return normalize(Object.assign({}, s, { [key]: t }));
  }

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

  // ---- exact circular cut-outs ----
  // Diameter of a drill tool, as the settings key it (mm, 3 decimals).
  const circleKey = d => String(Math.round(d * 1000) / 1000);
  // a drill hit's identity on the panel (two copies can share one edge hole)
  const hitKey = h => [Math.round(h.x * 100), Math.round(h.y * 100), Math.round(h.d * 1000), h.plated ? 1 : 0].join(',');

  // Least-squares circle through n flat points (Kåsa), radius from the fitted
  // centre: a small circle far from the origin loses r² to cancellation if it
  // is taken from the normal equations instead.
  function fitCircle(flat, n) {
    if (n < 3) return null;
    let sx = 0, sy = 0, sxx = 0, sxy = 0, syy = 0, sxz = 0, syz = 0, sz = 0;
    for (let i = 0; i < n; i++) {
      const x = flat[2 * i], y = flat[2 * i + 1], z = x * x + y * y;
      sx += x; sy += y; sxx += x * x; sxy += x * y; syy += y * y; sxz += x * z; syz += y * z; sz += z;
    }
    const det = sxx * (syy * n - sy * sy) - sxy * (sxy * n - sy * sx) + sx * (sxy * sy - syy * sx);
    if (Math.abs(det) < 1e-12) return null;
    const a = (sxz * (syy * n - sy * sy) - sxy * (syz * n - sy * sz) + sx * (syz * sy - syy * sz)) / det;
    const b = (sxx * (syz * n - sy * sz) - sxz * (sxy * n - sy * sx) + sx * (sxy * sz - syz * sx)) / det;
    const cx = a / 2, cy = b / 2;
    let r = 0;
    for (let i = 0; i < n; i++) r += Math.hypot(flat[2 * i] - cx, flat[2 * i + 1] - cy);
    r /= n;
    return r > 0.05 ? { x: cx, y: cy, r } : null;
  }

  // A closed loop that is an exact circle: every vertex and every chord's
  // midpoint on one circle, and the polygon filling it (a 48-segment sampled
  // circle passes; a hexagon, a rounded rectangle or a slot does not).
  // loop: a flat point list (the outline the viewer hands over) or true
  // primitives (the writers). Returns { x, y, r } in the loop's own frame, or null.
  function circleOfLoop(loop) {
    if (!loop || loop.length < 3) return null;
    const flat = typeof loop[0] === 'number' ? loop : PM.sample(loop, Math.PI / 36);
    const n0 = flat.length >> 1;
    if (n0 < 12) return null;
    // a closing point repeated at the end is not a vertex of its own
    const n = n0 > 2 && Math.hypot(flat[0] - flat[2 * n0 - 2], flat[1] - flat[2 * n0 - 1]) < 1e-9 ? n0 - 1 : n0;
    if (n < 12) return null;
    const c = fitCircle(flat, n);
    if (!c) return null;
    const { x: cx, y: cy, r } = c;
    const tol = Math.max(0.01, 0.003 * r), mid = Math.max(0.02, 0.006 * r);
    let area = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, x = flat[2 * i], y = flat[2 * i + 1], x2 = flat[2 * j], y2 = flat[2 * j + 1];
      if (Math.abs(Math.hypot(x - cx, y - cy) - r) > tol) return null;
      if (Math.abs(Math.hypot((x + x2) / 2 - cx, (y + y2) / 2 - cy) - r) > mid) return null;
      area += x * y2 - x2 * y;
    }
    // coarse polygons have vertices on a circle too; their area gives them away
    if (Math.abs(area / 2) / (Math.PI * r * r) < 0.99) return null;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < n; i++) {
      const x = flat[2 * i], y = flat[2 * i + 1];
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    if (Math.abs((x1 - x0) - (y1 - y0)) > Math.max(0.01, 0.005 * r)) return null;
    if (Math.abs((x0 + x1) / 2 - cx) > 0.02 || Math.abs((y0 + y1) / 2 - cy) > 0.02) return null;
    return { x: cx, y: cy, r };
  }
  const sameCircle = (a, b, tol = 0.05) => !!a && !!b
    && Math.abs(a.x - b.x) <= tol && Math.abs(a.y - b.y) <= tol
    && Math.abs((a.r ?? a.d / 2) - (b.r ?? b.d / 2)) <= tol;

  // The viewer hands the outline over as its objects, one stroke at a time:
  // chain them into closed edge loops and sample them (mm, board frame).
  function outlineLoops(raw, bb) {
    try {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const pl of raw) for (let i = 0; i + 1 < pl.length; i += 2) {
        x0 = Math.min(x0, pl[i]); x1 = Math.max(x1, pl[i]); y0 = Math.min(y0, pl[i + 1]); y1 = Math.max(y1, pl[i + 1]);
      }
      const box = bb || [x0, y0, x1, y1];
      const E = PM.edgeLoops(PM.fromPolylines(raw.map(pl => { const p = pl.slice(0); p.closed = !!pl.closed; return p; })), box);
      if (E.loops.length) return E.loops.map(l => PM.sample(l, Math.PI / 36));
    } catch (e) { /* keep the raw loops */ }
    return raw;
  }

  // The exact circular holes in the board outline that no drill file makes yet:
  // [{ x, y, d }] in the board's own frame (mm). Only inner loops (cut-outs).
  function detectCircles(board) {
    const raw = (board && board.outline) || [];
    if (!raw.length) return [];
    const loops = outlineLoops(raw, board.bb);
    const inPoly = (pl, x, y) => {
      let c = false;
      for (let i = 0, n = pl.length / 2, j = n - 1; i < n; j = i++) {
        const xi = pl[2 * i], yi = pl[2 * i + 1], xj = pl[2 * j], yj = pl[2 * j + 1];
        if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
      }
      return c;
    };
    const out = [];
    for (let i = 0; i < loops.length; i++) {
      const c = circleOfLoop(loops[i]);
      if (!c) continue;
      // a hole: a point of its boundary lies inside another loop
      let depth = 0;
      for (let j = 0; j < loops.length; j++) if (j !== i && inPoly(loops[j], loops[i][0], loops[i][1])) depth++;
      if (depth % 2 === 0) continue;
      const d = 2 * c.r;
      if ((board.drills || []).some(h => Math.hypot(h.x - c.x, h.y - c.y) < 0.1 && Math.abs(h.d - d) < 0.15)) continue;
      if (out.some(q => sameCircle(q, c))) continue;
      out.push({ x: c.x, y: c.y, d });
    }
    return out.sort((a, b) => a.d - b.d || a.x - b.x || a.y - b.y);
  }

  // Exact semicircular notches on a board's outer edges: a 180° arc whose
  // chord lies on one side of the board's box and which bulges into the board.
  // [{ x, y, d, side, from: [x, y], to: [x, y] }] in the board's own frame.
  // A rail beside that edge takes the other half of the drill, so the router
  // no longer has to cut the notch (see layout).
  function detectEdgeHoles(board) {
    const raw = (board && board.outline) || [];
    if (!raw.length) return [];
    const loops = outlineLoops(raw, board.bb);
    // the board's box: the four sides a notch can sit on
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const pl of loops) for (let i = 0; i + 1 < pl.length; i += 2) {
      x0 = Math.min(x0, pl[i]); x1 = Math.max(x1, pl[i]); y0 = Math.min(y0, pl[i + 1]); y1 = Math.max(y1, pl[i + 1]);
    }
    const sides = [
      { side: 'l', axis: 'x', at: x0, inward: 1 }, { side: 'r', axis: 'x', at: x1, inward: -1 },
      { side: 'b', axis: 'y', at: y0, inward: 1 }, { side: 't', axis: 'y', at: y1, inward: -1 },
    ];
    const out = [];
    for (const src of loops) {
      let pts = src;
      const n0 = pts.length >> 1;
      if (n0 > 2 && Math.hypot(pts[0] - pts[2 * n0 - 2], pts[1] - pts[2 * n0 - 1]) < 1e-9) pts = pts.slice(0, 2 * n0 - 2);
      const n = pts.length >> 1;
      if (n < 20) continue;
      for (const sd of sides) {
        const on = i => Math.abs(pts[2 * (i % n) + (sd.axis === 'x' ? 0 : 1)] - sd.at) < 0.02;
        for (let i = 0; i < n; i++) {
          // the last point before the edge leaves the side, and the first back on it
          if (!on(i) || on(i + 1)) continue;
          let j = i + 1;
          while (j < i + n && !on(j)) j++;
          if (j >= i + n) continue;
          const J = j % n, run = [];
          for (let q = i; q <= j; q++) run.push(q % n);
          if (run.length < 8) continue;
          const runFlat = [];
          for (const q of run) runFlat.push(pts[2 * q], pts[2 * q + 1]);
          const c = fitCircle(runFlat, run.length);
          if (!c) continue;
          const tol = Math.max(0.01, 0.003 * c.r);
          if (run.some(q => Math.abs(Math.hypot(pts[2 * q] - c.x, pts[2 * q + 1] - c.y) - c.r) > tol)) continue;
          if (Math.abs((sd.axis === 'x' ? c.x : c.y) - sd.at) > 0.02) continue;
          if (c.r < 0.3 || c.r > 5) continue;
          // the whole run is one half turn; a rounded corner (90°) is not a hole
          const a0 = Math.atan2(pts[2 * i + 1] - c.y, pts[2 * i] - c.x);
          let span = 0, prev = a0;
          for (const q of run.slice(1)) {
            const a = Math.atan2(pts[2 * q + 1] - c.y, pts[2 * q] - c.x);
            let d = a - prev;
            while (d > Math.PI) d -= 2 * Math.PI;
            while (d < -Math.PI) d += 2 * Math.PI;
            span += d; prev = a;
          }
          if (Math.abs(Math.abs(span) - Math.PI) > 0.12) continue;
          // it must cut into the board, not bulge out of it
          const am = a0 + span / 2, mx = c.x + c.r * Math.cos(am), my = c.y + c.r * Math.sin(am);
          if (sd.axis === 'x' ? (sd.inward > 0 ? mx <= sd.at + 0.05 : mx >= sd.at - 0.05) : (sd.inward > 0 ? my <= sd.at + 0.05 : my >= sd.at - 0.05)) continue;
          const from = [pts[2 * i], pts[2 * i + 1]], to = [pts[2 * J], pts[2 * J + 1]];
          if (out.some(q => q.side === sd.side && Math.abs(q.x - c.x) <= 0.05 && Math.abs(q.y - c.y) <= 0.05 && Math.abs(q.d - 2 * c.r) <= 0.05)) continue;
          out.push({ x: c.x, y: c.y, d: 2 * c.r, side: sd.side, from, to });
          i = j; // the next run starts after this notch
        }
      }
    }
    return out.sort((a, b) => (a.side < b.side ? -1 : a.side > b.side ? 1 : a.y - b.y || a.x - b.x));
  }

  // The panel side of a copy's edge a board-frame point sits on.
  function copySide(b, x, y) {
    const d = [['l', Math.abs(x - b.bb[0])], ['r', Math.abs(x - b.bb[2])], ['b', Math.abs(y - b.bb[1])], ['t', Math.abs(y - b.bb[3])]].sort((a, b) => a[1] - b[1]);
    return d[0][1] <= 0.02 ? d[0][0] : null;
  }
  // Is the half of an edge notch outside its board free of another copy's
  // material? A rail (scrap), the panel edge (air) and a neighbour's own notch
  // or cut-out are fine; a neighbour's solid board is not.
  function edgeOtherHalfSafe(P, G, e, i) {
    const b = P.boards[i], [hx, hy] = apply(b.m, e.x, e.y), side = copySide(b, hx, hy);
    if (!side) return false;
    const rail = P.gaps.rail[side];
    const outer = side === 'l' ? b.col === 0 : side === 'r' ? b.col === P.settings.cols - 1 : side === 'b' ? b.row === 0 : b.row === P.settings.rows - 1;
    if (outer && rail > 0) return rail >= e.d / 2 + 0.1;
    // the neighbour on that side of the cell, if any
    let j = -1;
    if (side === 'l' && b.col > 0) j = P.boards.findIndex(q => q.row === b.row && q.col === b.col - 1);
    if (side === 'r' && b.col < P.settings.cols - 1) j = P.boards.findIndex(q => q.row === b.row && q.col === b.col + 1);
    if (side === 'b' && b.row > 0) j = P.boards.findIndex(q => q.col === b.col && q.row === b.row - 1);
    if (side === 't' && b.row < P.settings.rows - 1) j = P.boards.findIndex(q => q.col === b.col && q.row === b.row + 1);
    if (j < 0) return true; // panel edge / air
    const inv = invert(P.boards[j].m), r = e.d / 2;
    // sample the outside half disc; any of the neighbour's material there is cut
    for (let a = -Math.PI / 2 + 0.08; a <= Math.PI / 2 - 0.08; a += Math.PI / 12) {
      for (const rho of [0.35, 0.7, 0.92]) {
        const u = rho * r * Math.cos(a), v = rho * r * Math.sin(a);
        const px = side === 'l' ? hx - u : side === 'r' ? hx + u : hx + v;
        const py = side === 'b' ? hy - u : side === 't' ? hy + u : hy + v;
        if (copyDist(G, inv, px, py, r + 0.5) < 0.05) return false;
      }
    }
    return true;
  }

  // Is this edge loop one of the board's round cut-outs that are drilled instead?
  function loopDrilled(P, loop) {
    if (!P || !P.circles || !P.circles.length) return false;
    const c = circleOfLoop(loop);
    return !!c && P.circles.some(q => sameCircle(q, c));
  }

  // Lay out the panel. bb: the board's outline bounding box in mm.
  // Returns { settings, rules, w, h, boards: [{ row, col, rot, m, bb }], rails: [[x0,y0,x1,y1]], gaps, findings }.
  // board (optional): the copper and outline the V-cut checks need (see vcutDrc).
  function layout(bb, settings, board, opts) {
    const s = normalize(settings), rules = PP.values(s.profile);
    const e = effective(s, rules);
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
    if (s.method === 'vcut') {
      // two scores on one line would report the same thing twice
      const seen = new Set(P.findings.map(f => f.text));
      for (const f of vcutDrc(P, board || null)) if (!seen.has(f.text)) { seen.add(f.text); P.findings.push(f); }
    }
    return P;
  }

  // ---- overhang ----

  // Silkscreen or assembly drawings that reach past the board edge (a USB or
  // power jack hanging over it) take that room on the panel too: into the copy
  // beside it, the part would collide there at assembly and the silkscreen
  // prints onto that copy; past the panel edge, the part hangs off the panel.
  // board.overhang: { l, b, r, t } mm past the outline's box, board frame.
  function overhangDrc(P, board) {
    const out = [], o = board && board.overhang, sb = P.srcBB;
    if (!o || !sb) return out;
    const MIN = 1; // silk drawn on or just over the edge pokes out a little; a part hanging over it is more
    const side = { l: Math.max(0, o.l), b: Math.max(0, o.b), r: Math.max(0, o.r), t: Math.max(0, o.t) };
    if (!Object.values(side).some(v => v >= MIN)) return out;
    const fmt = n => (Math.round(n * 100) / 100).toString();
    const ext = [sb[0] - (side.l >= MIN ? side.l : 0), sb[1] - (side.b >= MIN ? side.b : 0), sb[2] + (side.r >= MIN ? side.r : 0), sb[3] + (side.t >= MIN ? side.t : 0)];
    const reach = Object.entries(side).filter(([, v]) => v >= MIN).map(([k, v]) => `${{ l: 'left', b: 'bottom', r: 'right', t: 'top' }[k]} ${fmt(v)} mm`).join(', ');
    const into = [], off = [];
    const TOL = 0.05;
    P.boards.forEach((b, i) => {
      const e = mapBB(b.m, ext);
      P.boards.forEach((c, j) => {
        if (i === j) return;
        const q = c.bb;
        if (e[2] > q[0] + TOL && e[0] < q[2] - TOL && e[3] > q[1] + TOL && e[1] < q[3] - TOL) into.push([i, j, [Math.max(e[0], q[0]), Math.max(e[1], q[1]), Math.min(e[2], q[2]), Math.min(e[3], q[3])]]);
      });
      if (e[0] < -TOL || e[1] < -TOL || e[2] > P.w + TOL || e[3] > P.h + TOL) off.push([i, e]);
    });
    const list = a => a.slice(0, 4).join('; ') + (a.length > 4 ? `; …and ${a.length - 4} more` : '');
    if (into.length) {
      out.push({ level: 'warn', text: `Silkscreen or part outlines reach past the board edge (${reach}), and on this panel into the copy beside them (${list(into.map(([i, j]) => `copy ${i + 1} into copy ${j + 1}`))}): a part hanging over the edge, such as a connector, would collide there at assembly, and the silkscreen prints onto that copy. Leave that much room on that side (a gap, or a rail), or turn the copies so it faces outward.`, bb: into[0][2] });
    }
    if (off.length) {
      out.push({ level: 'info', text: `Silkscreen or part outlines reach past the board edge (${reach}) and off the panel at copies ${off.slice(0, 6).map(([i]) => i + 1).join(', ')}${off.length > 6 ? ', …' : ''}: a part hanging over the panel edge can catch in the assembly line's conveyor. A rail on that side gives it room.`, bb: off[0][1] });
    }
    return out;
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

    // the board's edges along a score must be straight from end to end; with
    // router slots computed, the stretches off the scores are routed and the
    // router checks name what it cannot reach
    if (P.routes) return out;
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

  // ---- V-cut panels: router slots ----
  // A V-score cuts only straight through, edge to edge. Wherever a copy's edge
  // leaves the live score lines and the panel edge (notches, rounded or
  // chamfered corners, cut-outs, a side set back from its score) a router has
  // to cut it free. The automatic slots follow those stretches at the bit's
  // radius: each slot is the cutter's centre line, so drawn at the bit's width
  // it is the material removed. They stop where the bit would touch another
  // copy (or cut back into the board, in an inside corner). The operator can
  // remove automatic slots and add straight ones.

  // Router bit in effect: the settings, else the profile's routing width.
  function routParams(P) {
    const s = P.settings, r = P.rules;
    return { bit: s.rout.bit ?? r.millGap, profileBit: r.millGap, min: r.millGapMin || 0, custom: s.rout.bit != null };
  }
  // Half the width of a live V-score's groove at the face. Material this close
  // to a score is taken away by the scoring saw, so a router bit may run into
  // it there and still leave the board whole: that is how a slot reaches a
  // notch or corner that sits on a score line. Without it a slot whose edge is
  // meant to touch the score falls foul of the nominal 0.01 mm clearance to the
  // next copy and is trimmed, leaving a strip of PCB held only by the score.
  function scoreGive(P) {
    const v = P.vcut;
    if (!v) return 0;
    const deep = Math.max(0, (v.thickness - v.web) / 2);
    return Math.max(0.02, deep * Math.tan((v.angle || 30) * Math.PI / 360));
  }
  // Distance from a point to the nearest live V-score line (mm).
  function scoreDist(live, x, y) {
    let d = Infinity;
    for (const v of live) d = Math.min(d, v.axis === 'x' ? Math.abs(x - v.at) : Math.abs(y - v.at));
    return d;
  }
  // The board's edge loops as point lists, each knowing which side is off the
  // board: right = the right-hand normal of its walking direction points away
  // from the board (an outer loop counter-clockwise, a cut-out clockwise).
  function routLoops(G) {
    if (G._routLoops) return G._routLoops;
    const polys = G.loops.map(l => {
      const p = PM.sample(l, Math.PI / 36), n = p.length;
      if (n > 4 && Math.hypot(p[0] - p[n - 2], p[1] - p[n - 1]) < 1e-9) p.length = n - 2;
      return p;
    });
    const inPoly = (pl, x, y) => {
      let c = false;
      for (let i = 0, n = pl.length / 2, j = n - 1; i < n; j = i++) {
        const xi = pl[2 * i], yi = pl[2 * i + 1], xj = pl[2 * j], yj = pl[2 * j + 1];
        if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
      }
      return c;
    };
    const out = polys.map((pl, i) => {
      let depth = 0;
      for (let j = 0; j < polys.length; j++) if (j !== i && inPoly(polys[j], pl[0], pl[1])) depth++;
      let b = [Infinity, Infinity, -Infinity, -Infinity];
      for (let k = 0; k < pl.length; k += 2) b = [Math.min(b[0], pl[k]), Math.min(b[1], pl[k + 1]), Math.max(b[2], pl[k]), Math.max(b[3], pl[k + 1])];
      return { pts: pl, hole: depth % 2 === 1, bb: b, right: (PM.area(G.loops[i]) > 0) !== (depth % 2 === 1) };
    });
    Object.defineProperty(G, '_routLoops', { value: out, enumerable: false, configurable: true });
    return out;
  }
  function primDist(p, x, y) {
    if (p.k === 'arc') {
      const r = Math.hypot(p.x0 - p.cx, p.y0 - p.cy);
      if (PM.arcParam(p, x, y) <= Math.abs(PM.sweepOf(p)) + 1e-12) return Math.abs(Math.hypot(x - p.cx, y - p.cy) - r);
      return Math.min(Math.hypot(x - p.x0, y - p.y0), Math.hypot(x - p.x, y - p.y));
    }
    const dx = p.x - p.x0, dy = p.y - p.y0, L = dx * dx + dy * dy;
    const t = L ? Math.max(0, Math.min(1, ((x - p.x0) * dx + (y - p.y0) * dy) / L)) : 0;
    return Math.hypot(x - p.x0 - t * dx, y - p.y0 - t * dy);
  }
  // Distance from a panel point to one copy's edge, looked at up to `reach`
  // (Infinity beyond it); 0 inside the board. inv: the copy's panel -> board map.
  function copyDist(G, inv, x, y, reach) {
    const [u, v] = apply(inv, x, y), b = G.ix.bb;
    if (u < b[0] - reach || u > b[2] + reach || v < b[1] - reach || v > b[3] + reach) return Infinity;
    if (u > b[0] && u < b[2] && v > b[1] && v < b[3] && PM.inside(G.ix, u, v)) return 0;
    let d = Infinity;
    for (const i of G.ix.query([u - reach, v - reach, u + reach, v + reach])) d = Math.min(d, primDist(G.ix.prims[i], u, v));
    return d;
  }
  const polyLen = pts => { let l = 0; for (let i = 2; i < pts.length; i += 2) l += Math.hypot(pts[i] - pts[i - 2], pts[i + 1] - pts[i - 1]); return l; };
  // Is (x, y) within d of the polyline pts (point-to-segment, so a two-point hand slot counts along its length)?
  function nearPath(pts, x, y, d) {
    if (pts.length < 4) return pts.length >= 2 && Math.hypot(pts[0] - x, pts[1] - y) <= d;
    for (let i = 2; i < pts.length; i += 2) {
      const ax = pts[i - 2], ay = pts[i - 1], dx = pts[i] - ax, dy = pts[i + 1] - ay, l2 = dx * dx + dy * dy;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0;
      if (Math.hypot(x - ax - t * dx, y - ay - t * dy) <= d) return true;
    }
    return false;
  }
  // Douglas-Peucker on a flat point list.
  function simplify(pts, tol) {
    const n = pts.length / 2;
    if (n < 3) return pts.slice();
    const keep = new Uint8Array(n); keep[0] = keep[n - 1] = 1;
    const stack = [[0, n - 1]];
    while (stack.length) {
      const [a, b] = stack.pop();
      const ax = pts[2 * a], ay = pts[2 * a + 1], bx = pts[2 * b], by = pts[2 * b + 1], L = Math.hypot(bx - ax, by - ay);
      let worst = -1, wd = tol;
      for (let i = a + 1; i < b; i++) {
        const x = pts[2 * i], y = pts[2 * i + 1];
        const d = L < 1e-12 ? Math.hypot(x - ax, y - ay) : Math.abs((bx - ax) * (ay - y) - (ax - x) * (by - ay)) / L;
        if (d > wd) { wd = d; worst = i; }
      }
      if (worst >= 0) { keep[worst] = 1; stack.push([a, worst], [worst, b]); }
    }
    const out = [];
    for (let i = 0; i < n; i++) if (keep[i]) out.push(pts[2 * i], pts[2 * i + 1]);
    return out;
  }

  // Every stretch of board edge that leaves the score lines, in panel mm,
  // with its sampled edge: { id, copy, index, pts, closed, right, samples, bb }.
  // The section list does not depend on the bit: each section can be routed
  // with a tool of its own.
  function sectionRuns(P, G, live, drills, minRad, maxRad = minRad) {
    // cut-outs: a round one a drill makes (the source drill file's or one this
    // panel adds) is not routed; one no selected bit fits in is left to the fab
    const skipped = { drilled: 0, newDrilled: 0, small: 0, drilledBB: [], smallBB: [] };
    const L = routLoops(G).filter(lp => {
      if (!lp.hole) return true;
      const w = lp.bb[2] - lp.bb[0], h = lp.bb[3] - lp.bb[1], cx = (lp.bb[0] + lp.bb[2]) / 2, cy = (lp.bb[1] + lp.bb[3]) / 2;
      const round = Math.abs(w - h) < 0.05;
      if (round && (P.circles || []).some(c => Math.hypot(c.x - cx, c.y - cy) < 0.1 && Math.abs(c.d - w) < 0.15)) { skipped.newDrilled++; skipped.drilledBB.push(mapBB(P.boards[0].m, lp.bb)); return false; }
      if (round && (drills || []).some(d => Math.hypot(d.x - cx, d.y - cy) < 0.1 && Math.abs(d.d - w) < 0.15)) { skipped.drilled++; skipped.drilledBB.push(mapBB(P.boards[0].m, lp.bb)); return false; }
      if (Math.min(w, h) < 2 * minRad + 0.01) { skipped.small++; skipped.smallBB.push(mapBB(P.boards[0].m, lp.bb)); return false; }
      return true;
    }), tol = 0.02;
    const onCut = (ax, ay, bx, by) => {
      if (Math.abs(ax - bx) < tol) { const x = (ax + bx) / 2; return Math.abs(x) < tol || Math.abs(x - P.w) < tol || live.some(v => v.axis === 'x' && Math.abs(v.at - x) < tol); }
      if (Math.abs(ay - by) < tol) { const y = (ay + by) / 2; return Math.abs(y) < tol || Math.abs(y - P.h) < tol || live.some(v => v.axis === 'y' && Math.abs(v.at - y) < tol); }
      return false;
    };
    const sections = [];
    P.boards.forEach((B, ci) => {
      const runs = [];
      for (const lp of L) {
        const src = lp.pts, n = src.length / 2, pts = new Array(src.length);
        for (let i = 0; i < n; i++) { const [x, y] = apply(B.m, src[2 * i], src[2 * i + 1]); pts[2 * i] = x; pts[2 * i + 1] = y; }
        const cut = [];
        for (let i = 0; i < n; i++) { const j = (i + 1) % n; cut.push(onCut(pts[2 * i], pts[2 * i + 1], pts[2 * j], pts[2 * j + 1])); }
        const P2 = i => [pts[2 * (i % n)], pts[2 * (i % n) + 1]];
        if (!cut.some(c => c)) { runs.push({ pts, closed: true, right: lp.right }); continue; }
        if (cut.every(c => c)) continue;
        const s0 = cut.indexOf(true);
        let cur = null;
        for (let k = 1; k <= n; k++) {
          const i = (s0 + k) % n;
          if (cut[i]) { if (cur) { runs.push(cur); cur = null; } continue; }
          if (!cur) cur = { pts: [...P2(i)], closed: false, right: lp.right };
          cur.pts.push(...P2(i + 1));
        }
        if (cur) runs.push(cur);
      }
      let si = 0;
      for (const run of runs) {
        const ep = run.closed ? run.pts.concat(run.pts.slice(0, 2)) : run.pts, samples = [];
        for (let i = 0; i + 1 < ep.length / 2; i++) {
          const ax = ep[2 * i], ay = ep[2 * i + 1], bx = ep[2 * i + 2], by = ep[2 * i + 3], sl = Math.hypot(bx - ax, by - ay);
          const m = Math.max(1, Math.ceil(sl / 0.25));
          for (let q = 0; q < m; q++) samples.push([ax + (bx - ax) * (q + 0.5) / m, ay + (by - ay) * (q + 0.5) / m, sl / m]);
        }
        let bb = [Infinity, Infinity, -Infinity, -Infinity];
        for (let i = 0; i < run.pts.length; i += 2) bb = [Math.min(bb[0], run.pts[i]), Math.min(bb[1], run.pts[i + 1]), Math.max(bb[2], run.pts[i]), Math.max(bb[3], run.pts[i + 1])];
        sections.push({ id: 'r' + ci + '_' + si, copy: ci, index: si++, pts: run.pts, closed: run.closed, right: run.right, samples, bb });
      }
    });
    // A section that still has to be routed makes its connected automatic
    // holes pointless as drills: skip them (the router is there anyway). A
    // hole whose whole edge section is inside it is drilled, and that section
    // is dropped; a hole on a section that remains routed gets no drill at all.
    const edgeSkipped = new Set();
    if (P.edgeHits && P.edgeHits.length) {
      const all = sections.slice(), fullOf = new Map();
      for (const sec of all) {
        const full = P.edgeHits.find(h => h.copy === sec.copy && sec.samples.every(([x, y]) => Math.hypot(x - h.x, y - h.y) <= h.d / 2 + 0.25));
        fullOf.set(sec, full || null);
        if (full) continue;
        for (const h of P.edgeHits) {
          // a section on the other side of a seam is the same physical edge
          const r = h.d / 2 + maxRad + 0.1;
          if (sec.samples.some(([x, y]) => Math.hypot(x - h.x, y - h.y) <= r)) edgeSkipped.add(hitKey(h));
        }
      }
      const kept = [];
      for (const sec of all) {
        const full = fullOf.get(sec);
        if (full && !edgeSkipped.has(hitKey(full))) {
          if (skipped.edgeHoles === undefined) skipped.edgeHoles = 0;
          skipped.edgeHoles++;
          continue;
        }
        kept.push(sec);
      }
      sections.length = 0;
      for (const sec of kept) sections.push(sec);
    }
    return { sections, skipped, edgeSkipped };
  }
  // Route one section with a cutter of radius rad: the cutter-centre paths
  // where the bit fits, as point lists (closed for a cut-out loop).
  function routeSection(P, G, sec, rad) {
    const STEP = 0.2, B = P.boards[sec.copy], bb = B.bb, reach = 2 * rad + 0.5;
    const near = P.boards.map((C, j) => j).filter(j => { const c = P.boards[j].bb; return c[2] >= bb[0] - reach && c[0] <= bb[2] + reach && c[3] >= bb[1] - reach && c[1] <= bb[3] + reach; });
    const invs = P._routInv || Object.defineProperty(P, '_routInv', { value: P.boards.map(b => invert(b.m)), enumerable: false, configurable: true })._routInv;
    // a live V-score between the boards gives the bit the score's own width:
    // a slot that runs into a notch or a corner sitting on the score line still
    // clears it, and the scoring saw takes the last sliver away
    const live = (P.vscores || []).filter(v => !v.off), give = scoreGive(P);
    const ok = (x, y) => {
      if (x < -rad || y < -rad || x > P.w + rad || y > P.h + rad) return false;
      for (const j of near) {
        const d = copyDist(G, invs[j], x, y, rad + 0.05);
        if (j === sec.copy) { if (d < rad - 0.002) return false; continue; }
        if (d >= rad + 0.01) continue;
        // the bit would bite into another copy: only by the score's width and
        // only right on a live score line
        if (give > 0 && rad + 0.01 - d <= give + 0.002 && scoreDist(live, x, y) <= rad + give) continue;
        return false;
      }
      return true;
    };
    const path = offsetPath(sec.pts, sec.closed, sec.right, rad);
    const dense = [];
    for (let i = 0; i + 1 < path.length / 2; i++) {
      const ax = path[2 * i], ay = path[2 * i + 1], bx = path[2 * i + 2], by = path[2 * i + 3];
      const m = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / STEP));
      for (let q = 0; q < m; q++) dense.push([ax + (bx - ax) * q / m, ay + (by - ay) * q / m]);
    }
    if (path.length) dense.push([path[path.length - 2], path[path.length - 1]]);
    const good = dense.map(p => ok(p[0], p[1]));
    const edge = (a, b) => {
      let lo = a, hi = b;
      for (let it = 0; it < 14; it++) { const m = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2]; if (ok(m[0], m[1])) lo = m; else hi = m; }
      return lo;
    };
    const pieces = [];
    let cur = null;
    for (let i = 0; i < dense.length; i++) {
      if (good[i]) {
        if (!cur) { cur = []; if (i > 0) cur.push(...edge(dense[i], dense[i - 1])); }
        cur.push(dense[i][0], dense[i][1]);
      } else if (cur) { cur.push(...edge(dense[i - 1], dense[i])); pieces.push(cur); cur = null; }
    }
    if (cur) pieces.push(cur);
    if (sec.closed && pieces.length > 1 && good[0] && good[good.length - 1]) { const last = pieces.pop(); pieces[0] = last.concat(pieces[0].slice(2)); }
    const joined = [];
    for (const pc of pieces) {
      const prev = joined[joined.length - 1];
      if (prev && Math.hypot(pc[0] - prev[prev.length - 2], pc[1] - prev[prev.length - 1]) < 0.05) prev.push(...pc.slice(2));
      else joined.push(pc);
    }
    // a slot that cuts less than 1 mm of the edge frees nothing (a sliver beside a corner)
    return joined.filter(pc => polyLen(pc) >= 0.3 && sec.samples.reduce((a, q) => a + (nearPath(pc, q[0], q[1], rad + 0.05) ? q[2] : 0), 0) >= 1).map(pc => simplify(pc, 0.002));
  }
  // The length of a section's edge no path of that section reaches. A stretch
  // inside a live V-score's groove is the score's own: it is not left unmilled.
  function sectionGapLen(sec, paths, rad, live, give) {
    const reachD = rad * Math.SQRT2 + 0.05;
    let len = 0;
    for (const [x, y, sl] of sec.samples) {
      if (give > 0 && scoreDist(live, x, y) <= give) continue;
      if (!paths.some(pc => nearPath(pc, x, y, reachD))) len += sl;
    }
    return len;
  }
  // The automatic slots of every copy: each section routed with its own bit
  // (sectBits by section id, else the default). { sections, slots, edge, skipped }
  function autoRoutes(P, G, live, defaultRad, drills, sectBits) {
    const given = Object.values(sectBits || {}).map(Number).filter(n => Number.isFinite(n) && n > 0.1);
    const minRad = Math.min(defaultRad, ...given.map(b => b / 2));
    const maxRad = Math.max(defaultRad, ...given.map(b => b / 2));
    const { sections: base, skipped, edgeSkipped } = sectionRuns(P, G, live, drills, minRad, maxRad);
    const slots = [], edge = [], sections = [], counters = new Map();
    for (const sec of base) {
      const bit = Number((sectBits || {})[sec.id]) || defaultRad * 2;
      const rad = bit / 2, paths = routeSection(P, G, sec, rad), B = P.boards[sec.copy];
      let k = counters.get(sec.copy) || 0;
      for (const pc of paths) slots.push({ id: 's' + B.row + '_' + B.col + '_' + (k++), copy: sec.copy, auto: true, bit, section: sec.id, pts: pc });
      counters.set(sec.copy, k);
      edge.push({ copy: sec.copy, run: sec.id, bit, samples: sec.samples });
      sections.push({ id: sec.id, copy: sec.copy, index: sec.index, bb: sec.bb, len: polyLen(sec.pts), bit, slots: paths.length, closed: sec.closed });
    }
    return { sections, slots, edge, skipped, minBit: minRad * 2, edgeSkipped };
  }
  // Choose a bit for every section: the largest tool that routes it with at
  // most 1 mm left (a sliver the score covers), else the tool with the least
  // unmilled edge; ties go to the larger bit, so tool changes stay few.
  function autoRoute(bb, settings, board) {
    const s0 = normalize(settings), P = layout(bb, s0, board, { lite: true });
    const G = boardGeom(P, board), live = P.vscores.filter(v => !v.off);
    const def = s0.rout.bit ?? P.rules.millGap;
    const tools = [...new Set([def, ...(s0.rout.tools || [])])].map(Number).filter(v => Number.isFinite(v) && v >= 0.1).sort((a, b) => b - a);
    if (!tools.length) return { settings: s0, report: null };
    const { sections } = sectionRuns(P, G, live, board && board.drills, Math.min(...tools) / 2, Math.max(...tools) / 2);
    const sectBits = {}, report = { tools, sections: 0, byBit: {}, totalGap: 0, rows: [] };
    for (const sec of sections) {
      let best = null;
      for (const bit of tools) {
        const paths = routeSection(P, G, sec, bit / 2), gap = sectionGapLen(sec, paths, bit / 2, live, scoreGive(P));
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
  // The cutter-centre path along an edge polyline, `rad` off it on its
  // outward side (right: the right-hand normal): round outside corners, a
  // mitre in inside corners (exact for a sampled concave curve). Where an
  // inside corner is too tight for the bit the mitre falls outside the two
  // segments; the path is left crossed there and the clearance check trims it.
  function offsetPath(pts, closed, right, rad) {
    const n = pts.length / 2, segs = closed ? n : n - 1;
    const S = [];
    for (let k = 0; k < segs; k++) {
      const a = k % n, b = (k + 1) % n, dx = pts[2 * b] - pts[2 * a], dy = pts[2 * b + 1] - pts[2 * a + 1], l = Math.hypot(dx, dy) || 1;
      const N = right ? [dy / l, -dx / l] : [-dy / l, dx / l];
      S.push({ N, v: [pts[2 * a], pts[2 * a + 1]], s: [pts[2 * a] + rad * N[0], pts[2 * a + 1] + rad * N[1]], e: [pts[2 * b] + rad * N[0], pts[2 * b + 1] + rad * N[1]] });
    }
    // how segment p joins segment q at their shared vertex: arc points, a mitre point, or nothing (crossed)
    const join = (p, q) => {
      const ang = Math.atan2(p.N[0] * q.N[1] - p.N[1] * q.N[0], p.N[0] * q.N[0] + p.N[1] * q.N[1]);
      if (Math.abs(ang) < 1e-9) return { k: 'flat' };
      if (right ? ang > 0 : ang < 0) {
        const a0 = Math.atan2(p.N[1], p.N[0]), m = Math.max(1, Math.ceil(Math.abs(ang) / (Math.PI / 36))), arc = [];
        for (let i = 1; i < m; i++) arc.push(q.v[0] + rad * Math.cos(a0 + ang * i / m), q.v[1] + rad * Math.sin(a0 + ang * i / m));
        return { k: 'arc', arc };
      }
      // inside: where the two offset lines cross, if on both
      const d1 = [p.e[0] - p.s[0], p.e[1] - p.s[1]], d2 = [q.e[0] - q.s[0], q.e[1] - q.s[1]], den = d1[0] * d2[1] - d1[1] * d2[0];
      if (Math.abs(den) < 1e-15) return { k: 'cross' };
      const wx = q.s[0] - p.s[0], wy = q.s[1] - p.s[1], t = (wx * d2[1] - wy * d2[0]) / den, u = (wx * d1[1] - wy * d1[0]) / den;
      if (t < 0 || t > 1 || u < 0 || u > 1) return { k: 'cross' };
      return { k: 'mitre', x: [p.s[0] + t * d1[0], p.s[1] + t * d1[1]] };
    };
    const J = S.map((q, k) => (k > 0 ? join(S[k - 1], q) : closed ? join(S[segs - 1], q) : null));
    const out = [];
    for (let k = 0; k < segs; k++) {
      const q = S[k], j = J[k], jn = k + 1 < segs ? J[k + 1] : closed ? J[0] : null;
      const start = j && j.k === 'mitre' ? j.x : q.s, end = jn && jn.k === 'mitre' ? jn.x : q.e;
      if (j && j.k === 'arc') out.push(...(k === 0 ? S[segs - 1].e : []), ...j.arc);
      out.push(start[0], start[1], end[0], end[1]);
    }
    if (closed && out.length) out.push(out[0], out[1]);
    return out;
  }

  // The panel's router slots: the automatic ones (cached per outline and
  // layout, so editing marks does not recompute them) with their edits, and
  // the operator's. { params, slots: [{ id, auto, off, pts }], gaps, findings }
  function vcutRoutes(P, board) {
    const s = P.settings, RP = routParams(P), rad = RP.bit / 2, G = boardGeom(P, board);
    const live = P.vscores.filter(v => !v.off), sectBits = s.rout.sectBits || {};
    const key = JSON.stringify([rad, P.w, P.h, P.boards.map(b => b.m), live.map(v => v.axis + v.at), sectBits, (P.circles || []).map(c => [c.x, c.y, c.d]), (P.edgeHits || []).map(h => [h.x, h.y, h.d])]);
    let A = G._routCache && G._routCache.key === key ? G._routCache.A : null;
    if (!A) {
      A = autoRoutes(P, G, live, rad, board && board.drills, sectBits);
      Object.defineProperty(G, '_routCache', { value: { key, A }, enumerable: false, configurable: true, writable: true });
    }
    const ends = s.routEnds || {};
    const slots = A.slots.map(q => {
      const pts = q.pts.slice(), n = pts.length, e = ends[q.id];
      // a closed slot (a cut-out loop) keeps its shape: only its ends are editable
      const closed = n >= 6 && Math.hypot(pts[0] - pts[n - 2], pts[1] - pts[n - 1]) < 1e-6;
      if (e && !closed) { pts[0] = e[0]; pts[1] = e[1]; pts[n - 2] = e[2]; pts[n - 1] = e[3]; }
      return { id: q.id, copy: q.copy, auto: true, bit: q.bit, section: q.section, off: s.redit[q.id] === 'off', pts, edited: !!(e && !closed) };
    });
    s.routAdd.forEach((q, i) => slots.push({ id: 'h' + i, auto: false, bit: RP.bit, section: null, off: false, pts: [q.x0, q.y0, q.x1, q.y1] }));
    const gaps = routeGaps(slots, A.edge, rad, live, scoreGive(P));
    const usedBits = [...new Set(slots.filter(q => !q.off).map(q => q.bit || RP.bit))].sort((a, b) => a - b);
    const sections = A.sections.map(sec => {
      const gs = gaps.filter(g => g.section === sec.id);
      return Object.assign({}, sec, { gaps: gs.length, gapLen: +gs.reduce((a, g) => a + g.len, 0).toFixed(3) });
    });
    const R = { params: RP, slots, sections, gaps, skipped: A.skipped, edgeSkipped: A.edgeSkipped || new Set(), minBit: A.minBit || RP.bit, usedBits: usedBits.length ? usedBits : [RP.bit], findings: [] };
    R.findings = routDrc(P, R, G);
    return R;
  }
  // The stretches of board edge that no slot on the panel reaches (an edge
  // point cut by the bit is at most √2 × its radius from the centre line): the
  // board stays joined there. The fillet a round bit leaves in an inside
  // corner is not a stretch. Hand slots and hand-edited slot ends count.
  function routeGaps(slots, edge, defaultRad, live, give) {
    const on = slots.filter(q => !q.off), radOf = q => (Number(q.bit) || defaultRad * 2) / 2;
    // each slot's own reach: a 1.2 mm bit covers less than a 2 mm one
    const boxes = on.map(q => {
      const r = radOf(q), reach = r * Math.SQRT2 + 0.05;
      let b = [Infinity, Infinity, -Infinity, -Infinity];
      for (let i = 0; i < q.pts.length; i += 2) b = [Math.min(b[0], q.pts[i]), Math.min(b[1], q.pts[i + 1]), Math.max(b[2], q.pts[i]), Math.max(b[3], q.pts[i + 1])];
      return { q, b, reach };
    });
    const maxReach = Math.max(defaultRad * Math.SQRT2 + 0.05, ...boxes.map(b => b.reach));
    const out = [];
    for (const run of edge) {
      let rb = [Infinity, Infinity, -Infinity, -Infinity];
      for (const [x, y] of run.samples) rb = [Math.min(rb[0], x), Math.min(rb[1], y), Math.max(rb[2], x), Math.max(rb[3], y)];
      const cand = boxes.filter(({ b }) => b[2] >= rb[0] - maxReach && b[0] <= rb[2] + maxReach && b[3] >= rb[1] - maxReach && b[1] <= rb[3] + maxReach);
      let gap = null;
      const flush = () => { if (gap && gap.len >= 0.25) out.push(gap); gap = null; };
      for (const [x, y, sl] of run.samples) {
        // the stretch a live V-score runs along is the score's: not left unmilled
        if (give > 0 && scoreDist(live, x, y) <= give) { flush(); continue; }
        if (cand.some(({ q, reach }) => nearPath(q.pts, x, y, reach))) { flush(); continue; }
        if (!gap) gap = { copy: run.copy, run: run.run, section: run.run, bit: run.bit, len: 0, bb: [x, y, x, y], pts: [] };
        gap.len += sl;
        gap.bb = [Math.min(gap.bb[0], x), Math.min(gap.bb[1], y), Math.max(gap.bb[2], x), Math.max(gap.bb[3], y)];
        gap.pts.push(x, y);
      }
      flush();
    }
    return out;
  }
  // Router checks: the bit against the profile, stretches it cannot reach,
  // hand slots that cut a board, slots through panel marks.
  function routDrc(P, R, G) {
    const out = [], RP = R.params, rad = RP.bit / 2, name = PP.byId(P.settings.profile).name;
    const on = R.slots.filter(q => !q.off);
    const used = R.usedBits && R.usedBits.length ? R.usedBits : [RP.bit];
    const low = used.filter(b => b < RP.min - EPS);
    if (low.length) out.push({ level: 'warn', text: `Router bit${low.length === 1 ? '' : 's'} ${low.map(fmt).join(' / ')} mm ${low.length === 1 ? 'is' : 'are'} below ${name}'s smallest ${fmt(RP.min)} mm.` });
    const pad = (b, d) => [b[0] - d, b[1] - d, b[2] + d, b[3] + d];
    // every stretch the bit cannot reach is a warning: the board stays joined
    // there, whatever its length. Sorted longest first, up to eight places.
    const gaps = R.gaps.slice().sort((a, b) => b.len - a.len);
    for (const g of gaps.slice(0, 8)) {
      const b = P.boards[g.copy], short = g.len <= 3;
      out.push({ level: 'warn', text: `${fmt(g.len)} mm of the board edge of copy ${g.copy + 1} (column ${b.col + 1}, row ${b.row + 1}) near (${fmt((g.bb[0] + g.bb[2]) / 2)}, ${fmt((g.bb[1] + g.bb[3]) / 2)}) ${short ? 'is too tight for' : 'cannot be reached by'} the Ø${fmt(g.bit || RP.bit)} mm router bit: the board stays joined to the panel there. Use a smaller bit, or extend or add a router slot by hand.`, bb: pad(g.bb, 1) });
    }
    if (gaps.length > 8) out.push({ level: 'warn', text: `…and ${gaps.length - 8} more stretch${gaps.length - 8 === 1 ? '' : 'es'} of board edge the router cannot reach.` });
    const sk = R.skipped || {}, minBit = R.minBit || RP.bit;
    if (sk.drilled) out.push({ level: 'info', text: `${sk.drilled} round cut-out${sk.drilled === 1 ? '' : 's'} in the board outline ${sk.drilled === 1 ? 'is a hole' : 'are holes'} the drill file already makes: not routed.` });
    const smallBB = (sk.smallBB || []).slice(0, 4);
    for (const bb of smallBB) out.push({ level: 'warn', text: `A cut-out in the board outline is narrower than the Ø${fmt(minBit)} mm router bit: it cannot be routed, in every copy. Use a smaller bit or have the fab mill it another way.`, bb: pad(bb, 1) });
    if (sk.small > smallBB.length) out.push({ level: 'warn', text: `${sk.small - smallBB.length} more cut-out${sk.small - smallBB.length === 1 ? '' : 's'} in the board outline ${sk.small - smallBB.length === 1 ? 'is' : 'are'} narrower than the Ø${fmt(minBit)} mm router bit and cannot be routed.` });
    const offN = R.slots.filter(q => q.auto && q.off).length;
    if (offN && gaps.length) out.push({ level: 'warn', text: `${offN} automatic router slot${offN === 1 ? '' : 's'} removed by hand; ${fmt(gaps.reduce((a, g) => a + g.len, 0))} mm of board edge is still unreached.` });
    const invs = P.boards.map(b => invert(b.m));
    const where = q => `(${fmt(q.pts[0])}, ${fmt(q.pts[1])})–(${fmt(q.pts[q.pts.length - 2])}, ${fmt(q.pts[q.pts.length - 1])})`;
    const sbb = q => { const r = (Number(q.bit) || RP.bit) / 2; let b = [Infinity, Infinity, -Infinity, -Infinity]; for (let i = 0; i < q.pts.length; i += 2) b = [Math.min(b[0], q.pts[i]), Math.min(b[1], q.pts[i + 1]), Math.max(b[2], q.pts[i]), Math.max(b[3], q.pts[i + 1])]; return pad(b, r); };
    // distance from a point to a slot's centre line
    const dist = (q, x, y) => { let d = Infinity; for (let i = 2; i < q.pts.length; i += 2) d = Math.min(d, primDist({ k: 'ln', x0: q.pts[i - 2], y0: q.pts[i - 1], x: q.pts[i], y: q.pts[i + 1] }, x, y)); return q.pts.length === 2 ? Math.hypot(q.pts[0] - x, q.pts[1] - y) : d; };
    // a hand slot, or an automatic one whose ends were dragged by hand, may cut a board
    for (const q of on.filter(q => !q.auto || q.edited)) {
      const hit = new Set(), r = (Number(q.bit) || RP.bit) / 2;
      for (let i = 2; i < q.pts.length; i += 2) {
        const ax = q.pts[i - 2], ay = q.pts[i - 1], len = Math.hypot(q.pts[i] - ax, q.pts[i + 1] - ay), m = Math.max(1, Math.ceil(len / 0.2));
        for (let s = 0; s <= m; s++) {
          const x = ax + (q.pts[i] - ax) * s / m, y = ay + (q.pts[i + 1] - ay) * s / m;
          P.boards.forEach((b, j) => { if (!hit.has(j) && x >= b.bb[0] - r - 1 && x <= b.bb[2] + r + 1 && y >= b.bb[1] - r - 1 && y <= b.bb[3] + r + 1 && copyDist(G, invs[j], x, y, r) < r - 0.01) hit.add(j); });
        }
      }
      for (const j of hit) out.push({ level: 'error', text: `The slot ${where(q)} cuts into copy ${j + 1} (column ${P.boards[j].col + 1}, row ${P.boards[j].row + 1}).`, bb: sbb(q) });
      const B = sbb(q);
      if (B[2] < 0 || B[0] > P.w || B[3] < 0 || B[1] > P.h) out.push({ level: 'warn', text: `The slot ${where(q)} lies outside the panel.`, bb: B });
    }
    const K = P.marks, M = K.params;
    for (const q of on) {
      const r = (Number(q.bit) || RP.bit) / 2;
      for (const t of K.tools) if (dist(q, t.x, t.y) < r + M.tool.d / 2 + 0.5 - 1e-6) out.push({ level: 'warn', text: `A router slot passes ${fmt(Math.max(0, dist(q, t.x, t.y) - r - M.tool.d / 2))} mm from the tooling hole at (${fmt(t.x)}, ${fmt(t.y)}).`, bb: sbb(q) });
      const seen = new Set();
      for (const f of K.fids) { if (seen.has(f.id)) continue; seen.add(f.id); if (dist(q, f.x, f.y) < r + M.fid.clear / 2 - 1e-6) out.push({ level: 'warn', text: `A router slot runs through the clear area of the fiducial at (${fmt(f.x)}, ${fmt(f.y)}).`, bb: sbb(q) }); }
    }
    return out;
  }
  // Set the bit for one routed section (section id 'r<copy>_<index>'); the
  // slot ids can shift, so the hand-edited slot ends start fresh.
  function editSectionBit(settings, id, bit) {
    const s = normalize(settings);
    if (!/^r\d+_\d+$/.test(id)) return s;
    const sb = Object.assign({}, s.rout.sectBits), b = num(bit);
    if (b === null || b < 0.1) delete sb[id]; else sb[id] = Math.round(b * 100) / 100;
    return normalize(Object.assign({}, s, { routEnds: {}, rout: Object.assign({}, s.rout, { sectBits: sb }) }));
  }
  // Edit a slot: 'toggle' / 'off' / 'reset' an automatic one; a hand slot
  // ('h<i>') is removed by 'off' and moved by { x0, y0, x1, y1 }.
  function editRoute(settings, id, change) {
    const s = normalize(settings);
    if (/^s\d+_\d+_\d+$/.test(id) && change && (change.a || change.b)) {
      // drag one end of an automatic slot: { a: [x,y], b: [x,y] } (the other end as it stands)
      const re = Object.assign({}, s.routEnds), a = change.a || change.b, b = change.b || change.a;
      if (!Array.isArray(a) || !Array.isArray(b) || ![a[0], a[1], b[0], b[1]].every(n => Number.isFinite(+n))) return s;
      const q = v => Math.round(+v * 1000) / 1000;
      re[id] = [q(a[0]), q(a[1]), q(b[0]), q(b[1])];
      return normalize(Object.assign({}, s, { routEnds: re }));
    }
    if (/^s\d+_\d+_\d+$/.test(id) && change === 'resetEnds') {
      const re = Object.assign({}, s.routEnds); delete re[id];
      return normalize(Object.assign({}, s, { routEnds: re }));
    }
    if (/^h\d+$/.test(id)) {
      const i = +id.slice(1), list = s.routAdd.slice();
      if (i >= list.length) return s;
      if (change === 'off') list.splice(i, 1);
      else if (change && ['x0', 'y0', 'x1', 'y1'].every(k => Number.isFinite(+change[k]))) { const q = v => Math.round(+v * 1000) / 1000; list[i] = { x0: q(change.x0), y0: q(change.y0), x1: q(change.x1), y1: q(change.y1) }; }
      return normalize(Object.assign({}, s, { routAdd: list }));
    }
    const re = Object.assign({}, s.redit);
    if (change === 'toggle') { if (re[id] === 'off') delete re[id]; else re[id] = 'off'; }
    else if (change === 'off') re[id] = 'off';
    else if (change === 'reset') delete re[id];
    return normalize(Object.assign({}, s, { redit: re }));
  }
  // Add a straight slot (cutter centre line, panel mm).
  function addRoute(settings, seg) {
    const s = normalize(settings), q = v => Math.round(+v * 1000) / 1000;
    if (!seg || !['x0', 'y0', 'x1', 'y1'].every(k => Number.isFinite(+seg[k]))) return s;
    return normalize(Object.assign({}, s, { routAdd: s.routAdd.concat([{ x0: q(seg.x0), y0: q(seg.y0), x1: q(seg.x1), y1: q(seg.y1) }]) }));
  }

  // ---- Milling: tabs, mouse bites, the routed contour ----

  // Tab and mouse-bite sizes in effect (settings, else the profile).
  function millParams(P) {
    const m = P.settings.mill, r = P.rules;
    const n = m.n ?? r.bitesPerTab, d = m.d ?? r.biteDia, spacing = m.spacing ?? r.biteSpacing;
    const span = n > 0 ? n * d + (n - 1) * spacing : 0;
    return { n, d, spacing, inset: m.inset ?? r.biteInset, w: m.tabW ?? Math.max(r.tabWidth, span), span, every: r.tabEvery, tabs: m.tabs, cutter: Math.min(P.gaps.gapX, P.gaps.gapY), overlap: 0.5, flat: 0.25 };
  }
  // The board's edge as closed loops of primitives in its own frame, indexed
  // (the sampled outline the viewer has; the bounding box when it has none).
  function boardGeom(P, board) {
    const key = board && board.outline;
    if (key && key._millGeom) return key._millGeom;
    const b = P.srcBB;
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
    const s = P.settings, MP = millParams(P), g = P.gaps, G = boardGeom(P, board);
    const tabs = [], byRC = new Map(P.boards.map((b, i) => [b.row + ',' + b.col, i]));
    const railEdge = { r: P.w - g.rail.r, t: P.h - g.rail.t, l: g.rail.l, b: g.rail.b };
    const W = MP.w, spanOf = a => Math.max(...a) - Math.min(...a);
    for (let i = 0; i < P.boards.length; i++) {
      const A = P.boards[i];
      for (const dir of ['R', 'T', 'L', 'B']) {
        let other = -1, rail = null;
        if (dir === 'R') { const j = byRC.get(A.row + ',' + (A.col + 1)); if (j !== undefined) other = j; else if (g.rail.r > 0) rail = 'r'; else continue; }
        else if (dir === 'T') { const j = byRC.get((A.row + 1) + ',' + A.col); if (j !== undefined) other = j; else if (g.rail.t > 0) rail = 't'; else continue; }
        else if (dir === 'L') { if (A.col !== 0 || !(g.rail.l > 0)) continue; rail = 'l'; }
        else { if (A.row !== 0 || !(g.rail.b > 0)) continue; rail = 'b'; }
        const axis = dir === 'R' || dir === 'L' ? 'y' : 'x', sgn = dir === 'R' || dir === 'T' ? 1 : -1;
        // along the side, the stretch shared with the neighbour (copies of mixed turns differ in size)
        const Bb = other >= 0 ? P.boards[other].bb : null;
        const lo = Math.max(axis === 'y' ? A.bb[1] : A.bb[0], Bb ? (axis === 'y' ? Bb[1] : Bb[0]) : -Infinity);
        const hi = Math.min(axis === 'y' ? A.bb[3] : A.bb[2], Bb ? (axis === 'y' ? Bb[3] : Bb[2]) : Infinity), len = hi - lo;
        const n = MP.tabs ?? (len < 2.5 * W ? 1 : Math.max(2, Math.ceil(len / MP.every)));
        const Bm = other >= 0 ? P.boards[other].m : null;
        // the edges across the band [v - W/2, v + W/2], sampled, plus just outside it (a step there would make a tab side run along an edge)
        const probe = v => {
          const us = [v - W / 2 - 0.01, v + W / 2 + 0.01];
          for (let k = 0; k <= 6; k++) us.push(v - W / 2 + 0.02 + (W - 0.04) * k / 6);
          const fa = [], fb = [];
          for (const u of us) {
            const ha = copyHits(G, A.m, axis, u);
            if (!ha.length) return { missing: true };
            fa.push(sgn > 0 ? ha[ha.length - 1] : ha[0]);
            if (Bm) { const hb = copyHits(G, Bm, axis, u); if (!hb.length) return { missing: true }; fb.push(sgn > 0 ? hb[0] : hb[hb.length - 1]); }
            else fb.push(railEdge[rail]);
          }
          const gapOk = fa.every((x, k) => sgn * (fb[k] - x) > 0.05);
          return { fa, fb, uneven: spanOf(fa) > MP.flat || spanOf(fb) > MP.flat || !gapOk, gapOk };
        };
        for (let k = 0; k < n; k++) {
          const id = dir + A.row + '_' + A.col + '_' + k, e = s.tedit[id];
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
        const m = P.boards[ci].m;
        for (let q = 0; q < MP.n; q++) {
          const u = t.v - (MP.n - 1) * pitch / 2 + q * pitch, h = copyHits(G, m, t.axis, u);
          if (!h.length) continue;
          const face = into < 0 ? h[h.length - 1] : h[0], c = face + into * MP.inset * MP.d;
          const hole = t.axis === 'y' ? { x: c, y: u, d: MP.d, copy: ci, tab: t.id } : { x: u, y: c, d: MP.d, copy: ci, tab: t.id };
          t.bites.push(hole); bites.push(hole);
        }
      }
    }
    const out = { params: MP, tabs, bites, rect: G.rect, bridges: G.bridges, contour: null, findings: [] };
    if (lite) return out;
    out.contour = millContour(P, G.loops, tabs);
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
    // a round cut-out that is drilled is not routed: the material stays until the drill takes it
    const routed = loops.filter(l => !loopDrilled(P, l));
    const shapes = P.boards.map(b => ({ ix: PM.index([].concat(...routed).map(p => PM.transform(p, b.m))) }));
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
    if (MP.w < r.tabWidth - 1e-6) out.push({ level: 'warn', text: `Tabs are ${fmt(MP.w)} mm wide; ${name} wants at least ${fmt(r.tabWidth)} mm.` });
    if (MP.n > 0) {
      if (MP.d < r.biteDiaMin - 1e-6) out.push({ level: 'warn', text: `Mouse-bite holes of ${fmt(MP.d)} mm are below ${name}'s minimum ${fmt(r.biteDiaMin)} mm.` });
      if (MP.spacing < r.biteSpacingMin - 1e-6) out.push({ level: 'warn', text: `Mouse-bite spacing ${fmt(MP.spacing)} mm (hole edge to edge) is below ${name}'s minimum ${fmt(r.biteSpacingMin)} mm.` });
      if (MP.n < r.bitesPerTab) out.push({ level: 'warn', text: `${MP.n} mouse-bite hole${MP.n === 1 ? '' : 's'} per tab; ${name} asks for ${r.bitesPerTab}.` });
      if (MP.span > MP.w + 1e-6) out.push({ level: 'warn', text: `The ${MP.n} mouse-bite holes span ${fmt(MP.span)} mm, wider than the ${fmt(MP.w)} mm tab.` });
    } else out.push({ level: 'info', text: 'No mouse bites: the tabs have to be cut or broken without perforation.' });
    if (MP.cutter < P.rules.millGapMin - 1e-6 && P.boards.length === 1) out.push({ level: 'error', text: `The routed slot (${fmt(MP.cutter)} mm) is below ${name}'s minimum ${r.millGapMin} mm.` });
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
    if (board && (board.copperDist || (board.copper && board.copper.length)) && Mi.bites.length && rule > 0) {
      const boxDist = (x, y) => { let d = Infinity; for (const q of board.copper) { const dx = Math.max(q[0] - x, 0, x - q[2]), dy = Math.max(q[1] - y, 0, y - q[3]); d = Math.min(d, Math.hypot(dx, dy)); } return d; };
      const dist = board.copperDist || boxDist;
      const worst = new Map();
      for (const h of Mi.bites) {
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

  // The board's own fiducials, best evidence first. input (board frame, mm):
  //   pads:   round copper flashes on the outer layers { x, y, d, side, fn, gap }
  //           gap = distance to the nearest other copper on that layer (clears applied)
  //   masks:  round mask openings { x, y, d, side };  pastes: likewise
  //   drills: { x, y, d };  parts: { ref, decal, x, y, side }
  //   hasMask: { top, bottom } whether the design has mask layers
  // Returns [{ x, y, d, side, mask, clear, declared, why, score, ref }].
  function findFiducials(input) {
    const out = [], near = (a, b, t) => Math.hypot(a.x - b.x, a.y - b.y) <= t;
    const fidPart = p => /^(FID\w*|FD\d+)$/i.test(p.ref || '') || /fiducial/i.test(p.decal || '');
    const parts = (input.parts || []).filter(fidPart);
    for (const pad of input.pads || []) {
      if (!(pad.d > 0)) continue;
      const masks = (input.masks || []).filter(m => m.side === pad.side && near(m, pad, 0.05));
      const mask = masks.length ? Math.max(...masks.map(m => m.d)) : null;
      const part = parts.find(p => p.side === pad.side && near(p, pad, Math.max(0.3, pad.d / 2)));
      const why = [];
      let declared = false;
      if (/FiducialPad/i.test(pad.fn || '')) { declared = true; why.push('declared as a fiducial pad (' + pad.fn + ')'); }
      if (part) { declared = true; why.push('part ' + part.ref + (part.decal ? ' (' + part.decal + ')' : '')); }
      const drilled = (input.drills || []).some(h => near(h, pad, pad.d / 2));
      const paste = (input.pastes || []).filter(q => q.side === pad.side && near(q, pad, Math.max(0.05, pad.d / 2)));
      const pasteOk = !paste.length || paste.every(q => Math.abs(q.d - pad.d) <= 0.05);
      const clearR = pad.d / 2 + (pad.gap ?? 0); // copper-free radius around the centre
      let score = 0;
      if (!declared) {
        // geometric: a lone round pad in a wide mask opening
        if (pad.d < 0.5 - 1e-9 || pad.d > 3 + 1e-9 || drilled || !pasteOk) continue;
        const hasMask = input.hasMask && input.hasMask[pad.side];
        if (hasMask) {
          if (!mask || mask < 1.5 * pad.d - 1e-9) continue;
          // nothing else inside the opening, or at least a copper-free ring one pad wide
          if (clearR < Math.min(mask / 2 - 0.05, 1.5 * pad.d - 1e-9)) continue;
          why.push(`round ${fmt(pad.d)} mm pad, ${fmt(mask)} mm mask opening, ${clearR >= mask / 2 - 0.05 ? 'nothing else inside' : fmt(2 * clearR) + ' mm free of copper'}`);
        } else {
          if (clearR < 1.5 * pad.d - 1e-9) continue;
          why.push(`round ${fmt(pad.d)} mm pad with ${fmt(2 * clearR)} mm free of copper (no mask layer)`);
        }
        if (paste.length) why.push('paste opening (stencil fiducial)');
        score = 0.6 + (mask ? Math.min(0.2, (mask / pad.d - 1.5) * 0.2) : 0) + Math.min(0.2, (clearR / pad.d - 1) * 0.1);
      } else score = 1;
      out.push({ x: pad.x, y: pad.y, d: pad.d, side: pad.side, mask, clear: 2 * clearR, declared, why: why.join('; '), score: Math.round(score * 100) / 100, ref: part ? part.ref : null });
    }
    // a declared part without a round pad under it (odd package): still list it
    for (const p of parts) if (!out.some(c => c.side === p.side && near(c, p, 0.5)) && p.d > 0)
      out.push({ x: p.x, y: p.y, d: p.d, side: p.side, mask: null, clear: null, declared: true, why: 'part ' + p.ref + (p.decal ? ' (' + p.decal + ')' : '') + ', no round pad found under it', score: 0.9, ref: p.ref });
    out.sort((a, b) => b.score - a.score || (a.side < b.side ? -1 : 1));
    return out;
  }

  // Mark sizes in effect: fiducial copper / mask / clear area, tooling holes.
  function markParams(P, fiducial) {
    const s = P.settings, r = P.rules, F = s.fid, T = s.tool;
    const tpl = F.source === 'board' && fiducial && fiducial.template ? fiducial.template : null;
    const d = F.d ?? (tpl ? tpl.d : r.fidDia);
    const mask = F.mask ?? (tpl && tpl.mask ? tpl.mask : Math.max(r.fidMask, 2 * d));
    const clear = F.clear ?? Math.max(r.fidClear, mask);
    // 'auto': the sides the board has fiducials on (top when it has none)
    const bs = (fiducial && fiducial.sides) || [];
    const sides = F.sides !== 'auto' ? F.sides : bs.includes('top') && bs.includes('bottom') ? 'both' : bs.includes('bottom') ? 'bottom' : 'top';
    return {
      fid: { d, mask, clear, count: F.count ?? (r.fidCount >= 4 ? 4 : 3), edge: F.edge ?? r.fidEdge, sides, tpl },
      tool: { count: T.count ?? r.toolCount, d: T.d ?? r.toolDia, plated: T.plated ?? !!r.toolPlated, inset: T.inset ?? 5 },
    };
  }

  // Where the fiducials, tooling holes and texts go. On the long rails (top and
  // bottom; left and right when only those exist): tooling holes in the
  // corners, fiducials beside them, three of them leaving one corner empty (the
  // fourth, if asked for, shifted 5 mm) so the pattern has no 180° twin. Bottom
  // fiducials sit on the same spots as the top ones.
  // { params, fids: [{ id, x, y, side, auto }], tools: [{ id, x, y, auto }], texts: [{ …, x, y, rot, w, h }] }
  function marks(P, fiducial) {
    const s = P.settings, M = markParams(P, fiducial), g = P.gaps.rail;
    const out = { params: M, fids: [], tools: [], texts: [], rails: null };
    const horiz = g.b > 0 && g.t > 0, vert = !horiz && g.l > 0 && g.r > 0;
    if (!horiz && !vert) return out;
    out.rails = horiz ? 'tb' : 'lr';
    // across: centre line of each rail, pushed out to the edge distance when the clear area still fits
    const across = w => Math.max(w / 2, Math.min(M.fid.edge, w - M.fid.clear / 2));
    const L = horiz ? P.w : P.h; // length along the rails
    const lo = horiz ? g.b : g.l, hi = horiz ? g.t : g.r;
    const pt = (along, rail) => {
      const a = rail === 'lo' ? across(lo) : (horiz ? P.h : P.w) - across(hi);
      return horiz ? { x: along, y: a } : { x: a, y: along };
    };
    const toolPt = (along, rail) => { const w = rail === 'lo' ? lo : hi, a = rail === 'lo' ? w / 2 : (horiz ? P.h : P.w) - w / 2; return horiz ? { x: along, y: a } : { x: a, y: along }; };
    const ti = M.tool.inset;
    const toolCorners = { 4: [[ti, 'lo'], [L - ti, 'lo'], [ti, 'hi'], [L - ti, 'hi']], 3: [[ti, 'lo'], [L - ti, 'lo'], [ti, 'hi']], 2: [[ti, 'lo'], [L - ti, 'hi']], 0: [] }[M.tool.count] || [];
    toolCorners.forEach(([a, rail], i) => out.tools.push(Object.assign({ id: 't' + i, auto: true, d: M.tool.d }, toolPt(a, rail))));
    // fiducials clear of the tooling holes in the same corner
    const fa = Math.max(M.fid.edge, M.fid.clear / 2 + 1, M.tool.count ? ti + M.tool.d / 2 + M.fid.clear / 2 + 1 : 0);
    const spots = [[fa, 'lo'], [L - fa, 'lo'], [fa, 'hi']];
    if (M.fid.count === 4) spots.push([L - fa - 5, 'hi']);
    const sides = M.fid.sides === 'both' ? ['top', 'bottom'] : M.fid.sides === 'none' ? [] : [M.fid.sides];
    spots.forEach(([a, rail], i) => { for (const side of sides) out.fids.push(Object.assign({ id: 'f' + i, auto: true, side }, pt(a, rail))); });
    s.fidAdd.forEach((q, i) => { for (const side of sides) out.fids.push({ id: 'x' + i, auto: false, side, x: q.x, y: q.y }); });
    // hand edits: removed or moved (both sides of a spot move together)
    const edit = list => list.filter(m => s.medit[m.id] !== 'off').map(m => { const e = s.medit[m.id]; return e && e !== 'off' ? Object.assign({}, m, { x: e.x, y: e.y, moved: true }) : m; });
    out.fids = edit(out.fids); out.tools = edit(out.tools);
    // texts: a line along a rail, its height `size`, a rough 0.6 × size per character
    for (const t of s.texts) {
      if (!t.text) continue;
      const rw = g[t.rail];
      if (!(rw > 0)) { out.texts.push(Object.assign({}, t, { x: null, y: null, missing: true })); continue; }
      const len = 0.6 * t.size * t.text.length, alongLen = t.rail === 'b' || t.rail === 't' ? P.w : P.h;
      const start = t.align === 'l' ? fa + M.fid.clear / 2 + 2 : t.align === 'r' ? alongLen - fa - M.fid.clear / 2 - 2 - len : (alongLen - len) / 2;
      const c = t.rail === 'b' ? rw / 2 : t.rail === 't' ? P.h - rw / 2 : t.rail === 'l' ? rw / 2 : P.w - rw / 2;
      const r = t.rail === 'b' || t.rail === 't' ? { x: start, y: c - t.size / 2, rot: 0, bb: [start, c - t.size / 2, start + len, c + t.size / 2] } : { x: c + t.size / 2, y: start, rot: 90, bb: [c - t.size / 2, start, c + t.size / 2, start + len] };
      out.texts.push(Object.assign({}, t, r));
    }
    return out;
  }

  // Text variables: {date} {boards} {panel_w} {panel_h} {source}
  function expandText(t, P, source) {
    const d = new Date(), pad = n => String(n).padStart(2, '0');
    return String(t).replace(/\{(date|boards|panel_w|panel_h|source)\}/g, (_, k) => k === 'date' ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` : k === 'boards' ? String(P.boards.length) : k === 'panel_w' ? fmt(P.w) : k === 'panel_h' ? fmt(P.h) : (source || ''));
  }

  // ---- stroke font for rail texts ----
  // One plotter-style font so the preview and the exported silkscreen are the
  // same strokes. Glyphs on a 3 × 6 grid (cap height 6), advance 3.6: a line
  // is 0.6 × size per character, the length marks() reserves. Lower case is
  // drawn as upper case; anything else as '?'.
  const FONT = {
    '0': '0,0 3,0 3,6 0,6 0,0|0,1 3,5', '1': '0.5,5 1.5,6 1.5,0|0.5,0 2.5,0',
    '2': '0,5 1,6 2,6 3,5 3,4 0,0 3,0', '3': '0,6 3,6 1.5,3.6 2,3.6 3,2.6 3,1 2,0 1,0 0,1',
    '4': '2.5,0 2.5,6 0,2 3,2', '5': '3,6 0,6 0,3.6 2,3.6 3,2.6 3,1 2,0 0,0',
    '6': '2.5,6 1,6 0,5 0,1 1,0 2,0 3,1 3,2.5 2,3.5 0,3.5', '7': '0,6 3,6 1,0',
    '8': '1,3.2 0,4.2 0,5 1,6 2,6 3,5 3,4.2 2,3.2 1,3.2 0,2.2 0,1 1,0 2,0 3,1 3,2.2 2,3.2',
    '9': '3,2.5 1,2.5 0,3.5 0,5 1,6 2,6 3,5 3,1 2,0 0.5,0',
    A: '0,0 0,4.5 1.5,6 3,4.5 3,0|0,3 3,3', B: '0,0 0,6 2,6 3,5 3,4.2 2,3.2 0,3.2|2,3.2 3,2.2 3,1 2,0 0,0',
    C: '3,5 2,6 1,6 0,5 0,1 1,0 2,0 3,1', D: '0,0 0,6 2,6 3,5 3,1 2,0 0,0',
    E: '3,0 0,0 0,6 3,6|0,3.2 2.2,3.2', F: '0,0 0,6 3,6|0,3.2 2.2,3.2',
    G: '3,5 2,6 1,6 0,5 0,1 1,0 2,0 3,1 3,2.8 1.8,2.8', H: '0,0 0,6|3,0 3,6|0,3.2 3,3.2',
    I: '0.5,6 2.5,6|1.5,6 1.5,0|0.5,0 2.5,0', J: '1,6 3,6|2.5,6 2.5,1 1.5,0 1,0 0,1',
    K: '0,0 0,6|3,6 0,2|1,3.2 3,0', L: '0,6 0,0 3,0', M: '0,0 0,6 1.5,3.5 3,6 3,0', N: '0,0 0,6 3,0 3,6',
    O: '1,0 0,1 0,5 1,6 2,6 3,5 3,1 2,0 1,0', P: '0,0 0,6 2,6 3,5 3,4 2,3 0,3',
    Q: '1,0 0,1 0,5 1,6 2,6 3,5 3,1 2,0 1,0|1.8,1.4 3,0', R: '0,0 0,6 2,6 3,5 3,4 2,3 0,3|1.5,3 3,0',
    S: '3,5 2,6 1,6 0,5 0,4.2 1,3.2 2,3.2 3,2.2 3,1 2,0 1,0 0,1', T: '0,6 3,6|1.5,6 1.5,0',
    U: '0,6 0,1 1,0 2,0 3,1 3,6', V: '0,6 1.5,0 3,6', W: '0,6 0.5,0 1.5,3 2.5,0 3,6',
    X: '0,0 3,6|0,6 3,0', Y: '0,6 1.5,3 3,6|1.5,3 1.5,0', Z: '0,6 3,6 0,0 3,0',
    ' ': '', '-': '0.5,3 2.5,3', '_': '0,-0.6 3,-0.6', '.': '1.5,0 1.5,0.3', ',': '1.7,0.4 1.7,0 1.2,-1',
    ':': '1.5,1 1.5,1.3|1.5,4 1.5,4.3', ';': '1.5,4 1.5,4.3|1.7,1.2 1.7,0.8 1.2,-0.2', '/': '0,0 3,6', '\\': '0,6 3,0',
    '(': '2,6 1,4.5 1,1.5 2,0', ')': '1,6 2,4.5 2,1.5 1,0', '[': '2,6 1,6 1,0 2,0', ']': '1,6 2,6 2,0 1,0',
    '+': '0.5,3 2.5,3|1.5,2 1.5,4', '=': '0.5,2 2.5,2|0.5,4 2.5,4', '#': '1,0 1,6|2,0 2,6|0,2 3,2|0,4 3,4',
    '*': '0.5,1.5 2.5,4.5|0.5,4.5 2.5,1.5|1.5,1 1.5,5', '%': '0,0 3,6|0.3,5 0.8,5.5|2.2,0.5 2.7,1',
    '<': '3,5 0,3 3,1', '>': '0,5 3,3 0,1', "'": '1.5,6 1.5,4.5', '"': '1,6 1,4.5|2,6 2,4.5',
    '!': '1.5,6 1.5,2|1.5,0 1.5,0.3', '?': '0,5 1,6 2,6 3,5 3,4 1.5,3 1.5,2|1.5,0 1.5,0.3',
  };
  const GLYPH = {};
  for (const [c, s] of Object.entries(FONT)) GLYPH[c] = s ? s.split('|').map(l => l.split(' ').flatMap(p => p.split(',').map(Number))) : [];
  const textWidth = size => Math.max(0.15, size * 0.12);
  // The strokes of a rail text (marks().texts entry) in panel mm:
  // { w, lines: [[x0, y0, x1, y1, …], …] }. Bottom texts are mirrored, as a
  // bottom layer is drawn seen from the top.
  function textStrokes(t, P, source) {
    if (t.missing || t.x == null) return { w: 0, lines: [] };
    const str = expandText(t.text, P, source), u = t.size / 6, lines = [];
    // mirror about the middle of the text as written ({boards} → 4)
    const cx = t.rot ? (t.bb[0] + t.bb[2]) / 2 : t.x + 0.3 * t.size * [...str].length, mirror = t.side === 'bottom';
    [...str].forEach((ch, i) => {
      const g = GLYPH[ch] ?? GLYPH[ch.toUpperCase()] ?? GLYPH['?'];
      for (const l of g) {
        const out = [];
        for (let k = 0; k < l.length; k += 2) {
          const a = (i * 3.6 + l[k]) * u, b = l[k + 1] * u;
          let x = t.rot ? t.x - b : t.x + a, y = t.rot ? t.y + a : t.y + b;
          if (mirror) x = 2 * cx - x;
          out.push(x, y);
        }
        lines.push(out);
      }
    });
    return { w: textWidth(t.size), lines };
  }

  // Is a point set its own image under a turn of 180° or a mirror about the panel centre?
  function symmetric(pts, P, tol = 0.5) {
    if (pts.length < 2) return null;
    const cx = P.w / 2, cy = P.h / 2;
    const has = (x, y) => pts.some(p => Math.hypot(p.x - x, p.y - y) <= tol);
    const all = f => pts.every(p => has(...f(p)));
    if (all(p => [2 * cx - p.x, 2 * cy - p.y])) return 'turned 180°';
    if (all(p => [2 * cx - p.x, p.y])) return 'mirrored left to right';
    if (all(p => [p.x, 2 * cy - p.y])) return 'mirrored top to bottom';
    return null;
  }

  function marksDrc(P) {
    const out = [], K = P.marks, M = K.params, r = P.rules, name = PP.byId(P.settings.profile).name;
    const bb = (x, y, rad) => [x - rad, y - rad, x + rad, y + rad];
    const boxHit = (q, b) => q[2] > b[0] + EPS && q[0] < b[2] - EPS && q[3] > b[1] + EPS && q[1] < b[3] - EPS;
    const edgeDist = p => Math.min(p.x, p.y, P.w - p.x, P.h - p.y);
    if (!K.rails) {
      if (M.fid.sides !== 'none' || M.tool.count) out.push({ level: 'info', text: 'Fiducials and tooling holes go on the rails: choose a frame with rails top and bottom (or left and right).' });
    }
    const sides = M.fid.sides === 'both' ? ['top', 'bottom'] : M.fid.sides === 'none' ? [] : [M.fid.sides];
    for (const side of sides) {
      const f = K.fids.filter(q => q.side === side);
      if (K.rails && f.length < 3) out.push({ level: 'warn', text: `Only ${f.length} fiducial${f.length === 1 ? '' : 's'} on the ${side}: assembly needs 3 per side.` });
      const sym = symmetric(f, P);
      if (sym) out.push({ level: 'error', text: `The ${side} fiducials look the same ${sym}: the machine cannot tell the panel's orientation. Move or remove one.` });
    }
    const seen = new Set();
    for (const f of K.fids) {
      if (seen.has(f.id)) continue; seen.add(f.id); // both sides share a spot
      const e = edgeDist(f), at = `(${fmt(f.x)}, ${fmt(f.y)})`;
      if (e < M.fid.edge - 1e-6) {
        const need = M.fid.edge + M.fid.clear / 2;
        out.push({ level: 'warn', text: `Fiducial at ${at} is ${fmt(e)} mm from the panel edge; ${name} wants at least ${fmt(M.fid.edge)} mm${need > 0 ? ` (a rail of ${fmt(need)} mm fits it with its clear area)` : ''}.`, bb: bb(f.x, f.y, M.fid.clear / 2) });
      }
      if (e < M.fid.clear / 2 - 1e-6) out.push({ level: 'warn', text: `The clear area of the fiducial at ${at} runs off the panel.`, bb: bb(f.x, f.y, M.fid.clear / 2) });
      const c = bb(f.x, f.y, M.fid.clear / 2);
      const hit = P.boards.findIndex(b => boxHit(c, b.bb));
      if (hit >= 0) out.push({ level: 'error', text: `The fiducial at ${at} (clear area ${fmt(M.fid.clear)} mm) reaches into copy ${hit + 1}.`, bb: c });
      const sc = P.vscores.find(v => !v.off && Math.abs((v.axis === 'x' ? f.x : f.y) - v.at) < M.fid.clear / 2);
      if (sc) out.push({ level: 'warn', text: `The V-score at ${sc.axis} = ${fmt(sc.at)} mm runs through the clear area of the fiducial at ${at}.`, bb: c });
      for (const t of K.tools) if (Math.hypot(t.x - f.x, t.y - f.y) < M.fid.clear / 2 + M.tool.d / 2 + 1 - 1e-6) out.push({ level: 'warn', text: `Tooling hole at (${fmt(t.x)}, ${fmt(t.y)}) is within the clear area of the fiducial at ${at}.`, bb: c });
    }
    // template against the profile
    if (sides.length) {
      if (Math.abs(M.fid.d - r.fidDia) > 1e-6) out.push({ level: 'info', text: `Panel fiducials are ${fmt(M.fid.d)} mm${M.fid.tpl ? ' (as the board\'s own)' : ''}; ${name} names ${fmt(r.fidDia)} mm.` });
      if (M.fid.mask < r.fidMask - 1e-6) out.push({ level: 'warn', text: `Fiducial mask opening ${fmt(M.fid.mask)} mm is smaller than ${name}'s ${fmt(r.fidMask)} mm.` });
      if (M.fid.mask <= M.fid.d + 1e-6) out.push({ level: 'error', text: `Fiducial mask opening ${fmt(M.fid.mask)} mm does not clear its ${fmt(M.fid.d)} mm copper.` });
    }
    for (const t of K.tools) {
      const at = `(${fmt(t.x)}, ${fmt(t.y)})`, e = edgeDist(t) - M.tool.d / 2;
      if (e < 1 - 1e-6) out.push({ level: 'warn', text: `Tooling hole at ${at} is ${fmt(Math.max(0, e))} mm from the panel edge (at least 1 mm of material is usual).`, bb: bb(t.x, t.y, M.tool.d) });
      const q = bb(t.x, t.y, M.tool.d / 2 + 0.5), hit = P.boards.findIndex(b => boxHit(q, b.bb));
      if (hit >= 0) out.push({ level: 'error', text: `Tooling hole at ${at} cuts into copy ${hit + 1}.`, bb: q });
      const sc = P.vscores.find(v => !v.off && Math.abs((v.axis === 'x' ? t.x : t.y) - v.at) < M.tool.d / 2 + 0.5);
      if (sc) out.push({ level: 'warn', text: `Tooling hole at ${at} sits on the V-score at ${sc.axis} = ${fmt(sc.at)} mm.`, bb: q });
    }
    // typed or dragged marks on top of each other
    for (let i = 0; i < K.tools.length; i++) for (let j = i + 1; j < K.tools.length; j++) {
      const a = K.tools[i], b = K.tools[j], d = Math.hypot(a.x - b.x, a.y - b.y);
      if (d < M.tool.d + 1 - 1e-6) out.push({ level: 'warn', text: `Tooling holes at (${fmt(a.x)}, ${fmt(a.y)}) and (${fmt(b.x)}, ${fmt(b.y)}) are ${fmt(d)} mm apart (centre to centre): they need at least ${fmt(M.tool.d + 1)} mm.`, bb: [Math.min(a.x, b.x) - M.tool.d, Math.min(a.y, b.y) - M.tool.d, Math.max(a.x, b.x) + M.tool.d, Math.max(a.y, b.y) + M.tool.d] });
    }
    const spots = [...new Map(K.fids.map(f => [f.id, f])).values()];
    for (let i = 0; i < spots.length; i++) for (let j = i + 1; j < spots.length; j++) {
      const a = spots[i], b = spots[j], d = Math.hypot(a.x - b.x, a.y - b.y);
      if (d < M.fid.clear - 1e-6) out.push({ level: 'warn', text: `Fiducials at (${fmt(a.x)}, ${fmt(a.y)}) and (${fmt(b.x)}, ${fmt(b.y)}) are ${fmt(d)} mm apart: their ${fmt(M.fid.clear)} mm clear areas overlap.`, bb: [Math.min(a.x, b.x) - M.fid.clear / 2, Math.min(a.y, b.y) - M.fid.clear / 2, Math.max(a.x, b.x) + M.fid.clear / 2, Math.max(a.y, b.y) + M.fid.clear / 2] });
    }
    if (K.tools.length >= 2) { const sym = symmetric(K.tools, P); if (sym) out.push({ level: 'info', text: `The tooling holes are symmetric (${sym}): fine for pinning, but they cannot key the orientation.` }); }
    for (const t of K.texts) {
      if (t.missing) { out.push({ level: 'warn', text: `Text "${t.text}" is set on the ${({ b: 'bottom', t: 'top', l: 'left', r: 'right' })[t.rail]} rail, which this frame does not have.` }); continue; }
      if (t.bb[0] < -EPS || t.bb[1] < -EPS || t.bb[2] > P.w + EPS || t.bb[3] > P.h + EPS) out.push({ level: 'warn', text: `Text "${t.text}" does not fit on its rail.`, bb: t.bb });
      const hit = P.boards.findIndex(b => boxHit(t.bb, b.bb));
      if (hit >= 0) out.push({ level: 'warn', text: `Text "${t.text}" overlaps copy ${hit + 1}.`, bb: t.bb });
      const sc = P.vscores.find(v => !v.off && (v.axis === 'x' ? v.at > t.bb[0] && v.at < t.bb[2] : v.at > t.bb[1] && v.at < t.bb[3]));
      if (sc) out.push({ level: 'warn', text: `The V-score at ${sc.axis} = ${fmt(sc.at)} mm cuts through the text "${t.text}"; align it left or right.`, bb: t.bb });
      const fh = K.fids.find(f => boxHit(t.bb, bb(f.x, f.y, M.fid.clear / 2)));
      if (fh) out.push({ level: 'warn', text: `Text "${t.text}" overlaps the clear area of the fiducial at (${fmt(fh.x)}, ${fmt(fh.y)}).`, bb: t.bb });
    }
    return out;
  }

  // Edit a mark: 'off' removes it, { x, y } moves it, 'reset' undoes both.
  function editMark(settings, id, change) {
    const s = normalize(settings), me = Object.assign({}, s.medit);
    if (change === 'reset') delete me[id];
    else if (change === 'off') {
      if (/^x\d+$/.test(id)) { const fa = s.fidAdd.slice(); fa.splice(+id.slice(1), 1); const m2 = {}; for (const [k, v] of Object.entries(me)) { if (!/^x\d+$/.test(k)) m2[k] = v; else if (+k.slice(1) < +id.slice(1)) m2[k] = v; else if (+k.slice(1) > +id.slice(1)) m2['x' + (+k.slice(1) - 1)] = v; } return normalize(Object.assign({}, s, { fidAdd: fa, medit: m2 })); }
      me[id] = 'off';
    } else if (change && Number.isFinite(change.x) && Number.isFinite(change.y)) me[id] = { x: change.x, y: change.y };
    return normalize(Object.assign({}, s, { medit: me }));
  }

  // Put a mark at { x, y } (panel mm, origin the panel's lower-left corner):
  // an added fiducial (x…) moves itself, an automatic mark gets a hand edit.
  // Positions round to 0.001 mm.
  function moveMark(settings, id, at) {
    const s = normalize(settings), q = v => Math.round(+v * 1000) / 1000;
    if (!at || !Number.isFinite(+at.x) || !Number.isFinite(+at.y)) return s;
    const p = { x: q(at.x), y: q(at.y) };
    if (/^x\d+$/.test(id)) {
      const i = +id.slice(1);
      if (i >= s.fidAdd.length) return s;
      const fa = s.fidAdd.slice(); fa[i] = p;
      return normalize(Object.assign({}, s, { fidAdd: fa }));
    }
    return editMark(s, id, p);
  }

  // Score edits: remove/restore by anchor, or move a score to `at` (mm).
  function editScore(settings, anchor, change) {
    const s = normalize(settings), ve = Object.assign({}, s.vedit);
    if (change === 'toggle') { if (ve[anchor] === 'off') delete ve[anchor]; else ve[anchor] = 'off'; }
    else if (change === 'reset') delete ve[anchor];
    else if (typeof change === 'object' && Number.isFinite(change.shift)) { if (Math.abs(change.shift) < 1e-9) delete ve[anchor]; else ve[anchor] = change.shift; }
    return normalize(Object.assign({}, s, { vedit: ve }));
  }

  return { circleOfLoop, sameCircle, fitCircle, outlineLoops, detectCircles, detectEdgeHoles, loopDrilled, circleKey, routParams, vcutRoutes, autoRoute, editSectionBit, editRoute, addRoute, offsetPath, moveMark, PATTERNS, rotOf, editTurn, carry, vcutParams, GLYPH, textWidth, millParams, millTabs, millContour, boardGeom, copyHits, editTab, textStrokes, FID_SIDES, findFiducials, markParams, marks, marksDrc, symmetric, expandText, editMark, ROTATIONS, FRAMES, METHODS, defaults, normalize, effective, layout, fill, transformOf, apply, invert, mapBB, vscores, scoreTargets, editScore, outlineSides, vcutDrc };
});
