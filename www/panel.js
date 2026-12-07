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
  function layout(bb, settings) {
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
    const P = { settings: s, rules, w, h, board: { w: bw, h: bh }, boards, rails, gaps: e, array: [x0, y0, x0 + arrayW, y0 + arrayH] };
    P.findings = check(P);
    return P;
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

  return { ROTATIONS, FRAMES, METHODS, defaults, normalize, effective, layout, fill, transformOf, apply, invert, mapBB };
});
