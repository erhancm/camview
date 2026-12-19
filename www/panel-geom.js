/* CAMView — panel settings (defaults, normalize), copy transforms, board-hole detection.
 *
 * Part of panel.js, split out by topic: panel.js re-exports the public API.
 * Loaded as a classic script (window.PanelGeom) and via require() in Node. */
(function (root, factory) {
  const req = n => (typeof require === 'function' ? require(n) : null);
  const api = factory(
    root.PanelProfiles || req('./panel-profiles.js'),
    root.PanelMill || req('./panel-mill.js')
  );
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PanelGeom = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (PP, PM) {
  'use strict';

  const ROTATIONS = [0, 90, 180, 270];
  const FRAMES = { none: 'No rails', tb: 'Rails top and bottom', lr: 'Rails left and right', frame: 'Full frame' };
  const METHODS = { vcut: 'V-cut', milling: 'Milling (tabs and mouse bites)' };
  const PATTERNS = { none: 'None', rows: 'Every second row 180°', cols: 'Every second column 180°', checker: 'Checkerboard 180°' };
  const FID_SIDES = { auto: 'As on the board', top: 'Top', bottom: 'Bottom', both: 'Top and bottom', none: 'None' };
  // Member ids and design references are used as plain-object keys; never
  // accept the prototype keys for them.
  const DANGEROUS = new Set(['__proto__', 'constructor', 'prototype']);
  // Largest plain rows x cols grid per dimension: a single-board grid holds at
  // most 100 x 100 = 10,000 copies. Members use the same ceiling so adding a
  // second board type keeps every copy of a large single-board grid.
  const GRID_MAX = 100;
  const MAX_COPIES = GRID_MAX * GRID_MAX;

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
      // the operator's own straight slots { x0, y0, x1, y1 } (cutter centre line, panel mm);
      // overrun: how far an automatic slot runs on past the end of its board edge (null = 0.5 mm)
      rout: { bit: null, tools: [1.2, 1.5, 2], sectBits: {}, overrun: null }, redit: {}, routEnds: {}, routAdd: [],
      // copper balancing / thieving: zones with their own pattern (panel-balance.js)
      balance: { on: false, zones: [] },
      // output format: 'gerber' | 'odb'; null = the source's own (Gerber for PADS)
      out: null,
      // multi-board panel members: [{ id, design, copies, rot, at }]. Empty =
      // the single-design grid above (rows × cols). `at` places the member
      // block's lower-left in the panel content area; null = auto-flow.
      members: [],
    };
  }
  // Fill in anything missing or invalid (settings come from storage or a file).
  function normalize(s) {
    const d = defaults(), o = Object.assign({}, d, s || {});
    const q3 = v => (Number.isFinite(+(v === '' ? NaN : v)) ? Math.max(-200, Math.min(200, Math.round(+v * 1000) / 1000)) : 0);
    o.rail = Object.assign({}, d.rail, (s && s.rail) || {});
    if (!PP.PROFILES.some(p => p.id === o.profile)) o.profile = d.profile;
    if (!METHODS[o.method]) o.method = d.method;
    if (!FRAMES[o.frame]) o.frame = d.frame;
    o.rows = clampInt(o.rows, 1, GRID_MAX, d.rows); o.cols = clampInt(o.cols, 1, GRID_MAX, d.cols);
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
    // multi-board members: design references are kept as strings; geometry is
    // resolved by the caller (layout's bb map). Bad entries are dropped.
    o.members = [];
    const mm = s && Array.isArray(s.members) ? s.members : [];
    for (const m of mm) {
      if (o.members.length >= 12) break;
      if (!m || typeof m !== 'object') continue;
      const design = typeof m.design === 'string' ? m.design.trim().slice(0, 80) : '';
      if (!design || DANGEROUS.has(design)) continue;
      const copies = Number.isFinite(+m.copies) && +m.copies >= 1 ? Math.min(MAX_COPIES, Math.round(+m.copies)) : 1;
      const rot = ROTATIONS.includes(+m.rot) ? +m.rot : 0;
      const mir = m.mir === true || m.mir === 1 || m.mir === '1' || m.mir === 'true';
      let id = typeof m.id === 'string' && /^[A-Za-z0-9_-]{1,24}$/.test(m.id) && !DANGEROUS.has(m.id) ? m.id : 'm' + o.members.length;
      for (let k = o.members.length; o.members.some(q => q.id === id); k++) id = 'm' + k;
      let at = null;
      if (m.at && typeof m.at === 'object' && Number.isFinite(+m.at.x) && Number.isFinite(+m.at.y) && m.at.x !== null && m.at.y !== null && m.at.x !== '' && m.at.y !== '') {
        const cl = v => Math.max(-10000, Math.min(10000, Math.round(+v * 1e6) / 1e6));
        at = { x: cl(m.at.x), y: cl(m.at.y) };
      }
      o.members.push({ id, design, copies, rot, mir, at });
    }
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
      face: ['plotter', 'condensed', 'wide', 'bold'].includes(t && t.face) ? t.face : 'plotter',
      // a hand nudge away from the rail position, mm on the panel
      ox: q3(t && t.ox), oy: q3(t && t.oy),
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
    o.rout = { bit: num(rr.bit), tools: d.rout.tools.slice(), sectBits: {}, overrun: num(rr.overrun) };
    if (o.rout.bit !== null && o.rout.bit < 0.1) o.rout.bit = null;
    if (o.rout.overrun !== null) o.rout.overrun = Math.min(5, Math.max(0, o.rout.overrun));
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
    for (const [k, v] of Object.entries(ve)) if (/^(l|r|b|t|c\d+[ab]?|r\d+[ab]?|[xy]@-?\d+(?:\.\d+)?)$/.test(k) && (v === 'off' || (Number.isFinite(+v) && v !== null && v !== ''))) o.vedit[k] = v === 'off' ? 'off' : +v;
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
      fid: Object.assign({}, o.fid, { pick: 0 }), tool: o.tool, mill: o.mill, rout: { bit: o.rout.bit, tools: o.rout.tools.slice(), overrun: o.rout.overrun },
      texts: o.texts, balance: o.balance, out: o.out,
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
  // mir flips the board left <-> right (about its vertical centre line) before
  // the turn: the linear part's determinant is then -1 (rotation x mirror = all
  // four reflections as rot runs 0/90/180/270).
  function transformOf(bb, rot, cx, cy, mir) {
    const t = rot * Math.PI / 180;
    // exact for the right angles the layout uses
    const c = rot % 90 === 0 ? [1, 0, -1, 0][rot / 90 % 4] : Math.cos(t), s = rot % 90 === 0 ? [0, 1, 0, -1][rot / 90 % 4] : Math.sin(t);
    const bx = (bb[0] + bb[2]) / 2, by = (bb[1] + bb[3]) / 2;
    const f = mir ? -1 : 1, a = c * f, b = s * f;
    return [a, b, -s, c, cx - (a * bx - s * by), cy - (b * bx + c * by)];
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


  // Plain rows x cols grid holding exactly `copies` copies. The grid the
  // panel already had (prefCols x prefRows) is kept when it holds the same
  // count, so going to mixed boards and back keeps the layout's shape;
  // otherwise the exact factor pair closest to square is used. A count that
  // does not factor within the per-dimension limit falls back to the smallest
  // such grid (rows * cols >= copies), so callers must check exactness.
  function gridShape(copies, prefCols, prefRows) {
    copies = clampInt(copies, 1, MAX_COPIES, 1);
    const ok = (c, r) => Number.isFinite(+c) && Number.isFinite(+r) && +c >= 1 && +r >= 1 && +c <= GRID_MAX && +r <= GRID_MAX && +c * +r === copies;
    if (ok(prefCols, prefRows)) return { cols: +prefCols, rows: +prefRows };
    for (let r = Math.floor(Math.sqrt(copies)); r >= 1; r--) {
      if (copies % r) continue;
      const c = copies / r;
      if (c <= GRID_MAX) return { cols: c, rows: r };
    }
    return { cols: Math.min(copies, GRID_MAX), rows: Math.ceil(copies / GRID_MAX) };
  }
  // A saved panel may name member boards that are not open in this tab any
  // more (an extra design lives only in the tab's memory): drop those whose
  // outline box is missing, and when only the primary board is left go back
  // to its plain rows x cols grid instead of laying out an empty panel.
  // boxes: map design id -> [x0, y0, x1, y1] mm; primary is the tab's board.
  // opts.forceGrid: drop the mixed layout into the primary board's own grid
  // (used when the mixed layout itself fails to build).
  // Returns { settings, dropped, collapsed }.
  function pruneMembers(s, boxes, opts = {}) {
    const o = normalize(s);
    if (!o.members.length) return { settings: o, dropped: [], collapsed: false };
    const gridOf = m => {
      const copies = Math.max(1, Math.min(MAX_COPIES, +(m && m.copies) || Math.max(1, Math.min(MAX_COPIES, (o.cols || 1) * (o.rows || 1)))));
      // a plain grid cannot mirror: a mirrored board stays a one-member panel
      if (m && m.mir) return normalize(Object.assign({}, o, { members: [Object.assign({}, m, { copies, rot: m.rot || 0 })] }));
      const g = gridShape(copies, o.cols, o.rows);
      // a count no plain grid holds exactly (101 needs 100 x 2) stays a
      // one-member panel too, so collapsing never changes the board count
      if (m && g.cols * g.rows !== copies) return normalize(Object.assign({}, o, { members: [Object.assign({}, m, { copies, rot: m.rot || 0 })] }));
      return normalize(Object.assign({}, o, { members: [], cols: g.cols, rows: g.rows, rot: (m && m.rot) || 0 }));
    };
    if (opts.forceGrid) {
      const m = o.members.find(q => q.design === 'primary') || o.members[0] || null;
      return { settings: gridOf(m), dropped: o.members.filter(q => q !== m).map(q => q.id), collapsed: true };
    }
    const b = boxes || {}, ok = v => Array.isArray(v) && v.length === 4 && v.every(Number.isFinite) && v[2] > v[0] && v[3] > v[1];
    // the primary board is the tab's own design; without its box no member can
    // be placed against it, so treat every member as unresolvable
    if (!ok(b.primary)) return { settings: normalize(Object.assign({}, o, { members: [] })), dropped: o.members.map(m => m.id), collapsed: true };
    const dropped = [], kept = [];
    for (const m of o.members) {
      if (ok(m.design === 'primary' ? b.primary : b[m.design])) kept.push(m);
      else dropped.push(m.id);
    }
    if (!dropped.length) return { settings: o, dropped, collapsed: false };
    if (!kept.length) {
      return { settings: gridOf(kept[0] || null), dropped, collapsed: true };
    }
    if (kept.length === 1 && kept[0].design === 'primary') {
      const g = gridShape(kept[0].copies, o.cols, o.rows);
      // Only collapse when the plain grid holds the exact copy count: a
      // member count that needs more than GRID_MAX columns/rows stays a member.
      if (g.cols * g.rows === kept[0].copies) return { settings: gridOf(kept[0]), dropped, collapsed: true };
    }
    return { settings: normalize(Object.assign({}, o, { members: kept })), dropped, collapsed: false };
  }

  return {
    FID_SIDES, FRAMES, METHODS, PATTERNS, ROTATIONS, apply, carry, circleKey, circleOfLoop, copyDist,
    copySide, defaults, detectCircles, detectEdgeHoles, edgeOtherHalfSafe, editTurn, effective, fitCircle,
    GRID_MAX, gridShape, hitKey, invert, loopDrilled, mapBB, MAX_COPIES, normalize, num, outlineLoops, pruneMembers, primDist, rotOf, sameCircle,
    transformOf
  };
});
