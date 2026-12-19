/* CAMView — route A writers: assembly XY, Gerber, Excellon, V-score/mill files, the panel drawing.
 *
 * Part of panel-export.js, split out by topic: panel-export.js re-exports the public API.
 * Loaded as a classic script (window.PanelExportWrite) and via require() in Node. */
(function (root, factory) {
  const req = n => (typeof require === 'function' ? require(n) : null);
  const api = factory(
    root.Gerber || req('./gerber.js'),
    root.Panel || req('./panel.js'),
    root.PanelMill || req('./panel-mill.js'),
    root.PanelExportRead || req('./panel-export-read.js'),
    root.PanelClip || req('./panel-clip.js'),
    root.CsvCell || req('./csv-cell.js')
  );
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PanelExportWrite = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (G, Panel, PM, PanelExportRead, PanelClip, CsvCell) {
  'use strict';
  const { apRadius, ci, macroBody, nowIso, num, tagAttr, turned } = PanelExportRead;

  // ---------- assembly XY ----------
  // Pick-and-place rows for the panel: one per part per copy, named R12_3 (R12
  // on board 3), plus the panel fiducials (FID_P1 …). parts: [{ ref, value, pkg,
  // x, y (board mm), rot, side: 'top'|'bottom' }]; rot in degrees counter-
  // clockwise seen from the top, the footprint's board angle as KiCad's
  // position file gives it, so a copy turned by r adds r on both sides.
  // Coordinates are panel mm from the panel's lower-left corner, the same as
  // the panel files. The first seven columns are KiCad's position file.
  function assemblyXY(P, parts) {
    const rows = [], nat = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true });
    const list = parts.slice().sort((a, b) => nat(a.ref, b.ref));
    const tagged = list.some(p => p.design), boards = P.assemblyBoards || P.boards;
    boards.forEach((b, i) => {
      // a mixed panel carries the parts of each design; each board takes its own design's parts
      const use = tagged ? list.filter(p => p.design === b.design) : list;
      for (const p of use) {
        const m = b.m, ang = Math.atan2(m[1], m[0]) * 180 / Math.PI, flip = m[0] * m[3] - m[1] * m[2] < 0;
        // a mirrored copy reflects the footprint's angle about its axis (ang = b.rot + 180)
        const rot = flip ? ang - (p.rot || 0) : ang + (p.rot || 0);
        rows.push({ ref: p.ref + '_' + (i + 1), value: p.value || '', pkg: p.pkg || '', x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5],
          rot: ((rot % 360) + 360) % 360, side: p.side === 'bottom' ? 'bottom' : 'top', board: i + 1, src: p.ref, design: b.design || '' });
      }
    });
    const placements = rows.length;
    const K = P.marks, ids = [...new Set(K.fids.map(f => f.id))];
    for (const f of K.fids) rows.push({ ref: 'FID_P' + (ids.indexOf(f.id) + 1), value: 'Fiducial', pkg: 'Fiducial_' + num(K.params.fid.d) + 'mm', x: f.x, y: f.y, rot: 0, side: f.side, board: '', src: 'panel' });
    const q = v => CsvCell.quoted(v), f6 = v => (Math.abs(v) < 5e-7 ? 0 : v).toFixed(6);
    const csv = ['Ref,Val,Package,PosX,PosY,Rot,Side,Board,SourceRef',
      ...rows.map(r => [q(r.ref), q(r.value), q(r.pkg), f6(r.x), f6(r.y), f6(r.rot), r.side, r.board, q(r.src)].join(','))].join('\n') + '\n';
    return { csv, rows, parts: list.length, copies: boards.length, fids: K.fids.length, placements, mixed: tagged };
  }
  // Adds the assembly XY file and its README lines to an export.
  function addAssembly(files, report, rd, P, opts, path, label) {
    if (!opts.parts || !opts.parts.length) return;
    const A = assemblyXY(P, opts.parts);
    files.push({ name: path, data: A.csv });
    const what = A.mixed
      ? A.placements + ' placement' + (A.placements === 1 ? '' : 's') + ' on ' + A.copies + ' board' + (A.copies === 1 ? '' : 's')
      : A.parts + ' part' + (A.parts === 1 ? '' : 's') + ' × ' + A.copies + ' cop' + (A.copies === 1 ? 'y' : 'ies');
    report.written.push([label, 'assembly XY: ' + what + (A.fids ? ' + ' + A.fids + ' panel fiducial' + (A.fids === 1 ? '' : 's') : '')]);
    report.assembly = { parts: A.parts, copies: A.copies, fids: A.fids, file: label };
    if (A.mixed) report.assembly.placements = A.placements;
    rd.push('', 'Assembly XY (pick and place) is in ' + label + ': one row per part per copy (R12_3 is R12 on board 3), positions in panel mm from the panel\'s lower-left corner, rotation in degrees counter-clockwise seen from the top (as in KiCad\'s position file), side top or bottom; panel fiducials as FID_P1 …' + (A.mixed ? ' Each board carries only the parts of its own design (the boards and their designs are listed above).' : '') + (opts.partsNote ? ' ' + opts.partsNote : ''));
  }

  // One README sentence for a mixed panel: which designs are on it and
  // which board numbers in the panel belong to each (board 1 .. N in order).
  function mixedBoardsNote(P, names) {
    const bs = P.assemblyBoards || [], order = [], groups = new Map();
    if (!bs.length || !bs.some(b => b.design)) return '';
    bs.forEach((b, i) => {
      const id = b.design || '';
      if (!groups.has(id)) { groups.set(id, []); order.push(id); }
      groups.get(id).push(i + 1);
    });
    const range = a => {
      const out = [];
      for (let i = 0; i < a.length;) {
        let j = i;
        while (j + 1 < a.length && a[j + 1] === a[j] + 1) j++;
        out.push(i === j ? String(a[i]) : a[i] + '-' + a[j]);
        i = j + 1;
      }
      return out.join(', ');
    };
    return 'Mixed panel: ' + order.length + ' design' + (order.length === 1 ? '' : 's') + '; boards are numbered in panel order: ' +
      order.map(id => ((names && names[id]) || id) + ' (board' + (groups.get(id).length === 1 ? ' ' : 's ') + range(groups.get(id)) + ')').join(', ') + '.';
  }

  // ---------- writer ----------
  // copies: [{ m, rot }] (Panel layout boards). opts:
  //   keep(obj, copy) -> bool: obj { k: 'draw'|'flash'|'region', bb (board mm), op }
  //   tf: { key: value } replacing/adding file attributes (FileFunction, …)
  //   extra: [{ flash: { d, pts: [[x, y]], fn } } | { lines: { w, polys: [[x0, y0, …]], fn } }] in panel mm
  // Returns { text, dropped }.
  // ---------- clipping at the cut line ----------
  // A copy's objects that cross its cut line are cut there exactly, so nothing
  // reaches the rails, the gaps or the copy beside it: each is turned into
  // filled polygons and clipped to the convex trapezoids that tile the inside
  // of the cut line (Panel.insideCut).
  const EPS_SAG = 0.002; // mm: largest gap between a circle and its polygon
  function ngon(cx, cy, r) {
    const n = Math.min(128, Math.max(8, Math.ceil(Math.PI / Math.acos(Math.max(-1, 1 - EPS_SAG / Math.max(r, 1e-6))))));
    const R = r / Math.cos(Math.PI / n), pts = []; // circumscribed: the polygon covers the circle
    for (let i = 0; i < n; i++) { const a = 2 * Math.PI * i / n; pts.push(cx + R * Math.cos(a), cy + R * Math.sin(a)); }
    return pts;
  }
  function hull(pts) { // flat [x, y, …] -> convex hull, counter-clockwise
    const p = [];
    for (let i = 0; i + 1 < pts.length; i += 2) p.push([pts[i], pts[i + 1]]);
    p.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    if (p.length < 3) return p.flat();
    const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo = [], up = [];
    for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
    for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
    return lo.slice(0, -1).concat(up.slice(0, -1)).flat();
  }
  const capsule = (ax, ay, bx, by, r) => hull(ngon(ax, ay, r).concat(ngon(bx, by, r)));
  const STD_PARAMS = { C: 1, R: 2, O: 2, P: 3 };
  // One source object (an op, or a region contour) as the viewer's parser
  // draws it from a small Gerber file (items, board frame, mm), or { hull }
  // for a rectangle drawn along a line; null when that is not exact enough:
  // a rectangle drawn along an arc, and (without holes) an aperture with a hole.
  function objItems(R, o, contour, holes) {
    const c = v => ci(v), xy = (x, y) => 'X' + c(x) + 'Y' + c(y);
    const segTxt = s => s.k === 'arc' ? 'G0' + (s.cw ? 2 : 3) + '*' + xy(s.x, s.y) + 'I' + c(s.cx - s.x0) + 'J' + c(s.cy - s.y0) + 'D01*' : 'G01*' + xy(s.x, s.y) + 'D01*';
    let ad = '', body;
    if (contour) body = 'G36*' + xy(contour.start[0], contour.start[1]) + 'D02*' + contour.segs.map(segTxt).join('') + 'G37*';
    else {
      const ap = R.aps[o.a];
      if (!ap) return null;
      if (ap.macro) {
        if (!R.macros[ap.macro]) return null;
        ad = '%AMM*' + macroBody(R.macros[ap.macro], 0, ap.k).join('*') + '*%%ADD10M' + (ap.params.length ? ',' + ap.params.join('X') : '') + '*%';
      } else {
        if (!(ap.type in STD_PARAMS) || ap.params.length > STD_PARAMS[ap.type] + (holes ? 2 : 0)) return null;
        if (o.k !== 'fl' && ap.type !== 'C') {
          // a rectangle drawn along a line: the hull of its corners at both ends
          if (o.k !== 'ln' || ap.type !== 'R') return null;
          const w = ap.params[0] / 2, h = (ap.params[1] ?? ap.params[0]) / 2;
          return { hull: hull([o.x0 - w, o.y0 - h, o.x0 + w, o.y0 - h, o.x0 + w, o.y0 + h, o.x0 - w, o.y0 + h, o.x - w, o.y - h, o.x + w, o.y - h, o.x + w, o.y + h, o.x - w, o.y + h]) };
        }
        ad = '%ADD10' + ap.type + (ap.params.length ? ',' + ap.params.map(num).join('X') : '') + '*%';
      }
      body = 'D10*' + (o.k === 'fl' ? xy(o.x, o.y) + 'D03*' : xy(o.x0, o.y0) + 'D02*' + segTxt(o));
    }
    try { return { items: G.parseGerber('%FSLAX46Y46*%%MOMM*%' + ad + 'G75*' + body + 'M02*', 'clip').items }; } catch (e) { return null; }
  }
  // one parsed item as filled polygons (non-zero), its holes left out; null if it is not a shape
  function itemPolys(it) {
    if (it.t === 'circ') return it.fill ? [ngon(it.cx, it.cy, it.r + (it.w || 0) / 2)] : null;
    if (it.t === 'poly' && it.closed && it.fill) {
      const polys = [it.pts];
      if (it.w > 0) for (let i = 0, n = it.pts.length >> 1; i < n; i++) { const j = (i + 1) % n; polys.push(capsule(it.pts[2 * i], it.pts[2 * i + 1], it.pts[2 * j], it.pts[2 * j + 1], it.w / 2)); }
      return polys;
    }
    if (it.t === 'poly' && !it.closed && it.w > 0) {
      const polys = [];
      for (let i = 0; i + 3 < it.pts.length; i += 2) polys.push(capsule(it.pts[i], it.pts[i + 1], it.pts[i + 2], it.pts[i + 3], it.w / 2));
      return polys;
    }
    return null;
  }
  // The object as filled polygons in the board frame, mm, for the trapezoid
  // clip; null when it has clear parts or holes (objParts takes those).
  function objPolys(R, o, contour) {
    const r = objItems(R, o, contour, false);
    if (!r) return null;
    if (r.hull) return [r.hull];
    const polys = [];
    for (const it of r.items) {
      if (it.neg || (it.holes && it.holes.length)) return null;
      const p = itemPolys(it);
      if (!p) return null;
      polys.push(...p);
    }
    return polys;
  }
  // The object as parts painted in order ([{ neg, polys }], PanelClip.cut): holes and clear parts too
  function objParts(R, o, contour) {
    const r = objItems(R, o, contour, true);
    if (!r) return null;
    if (r.hull) return [{ neg: false, polys: [r.hull] }];
    const parts = [];
    for (const it of r.items) {
      const p = itemPolys(it);
      if (!p) return null;
      parts.push({ neg: !!it.neg, polys: p });
      if (it.holes && it.holes.length) parts.push({ neg: !it.neg, polys: it.holes });
    }
    return parts;
  }
  // Sutherland–Hodgman: polygon pl clipped to the convex trapezoid q (counter-clockwise).
  function clipToTrap(pl, q) {
    let cur = [];
    for (let i = 0; i + 1 < pl.length; i += 2) cur.push([pl[i], pl[i + 1]]);
    for (let e = 0; e < 4 && cur.length; e++) {
      const ax = q[2 * e], ay = q[2 * e + 1], bx = q[(2 * e + 2) % 8], by = q[(2 * e + 3) % 8];
      if (Math.hypot(bx - ax, by - ay) < 1e-12) continue;
      const side = p => (bx - ax) * (p[1] - ay) - (by - ay) * (p[0] - ax);
      const next = [];
      for (let i = 0; i < cur.length; i++) {
        const P0 = cur[i], P1 = cur[(i + 1) % cur.length], s0 = side(P0), s1 = side(P1);
        if (s0 >= 0) next.push(P0);
        if ((s0 >= 0) !== (s1 >= 0)) { const t = s0 / (s0 - s1); next.push([P0[0] + (P1[0] - P0[0]) * t, P0[1] + (P1[1] - P0[1]) * t]); }
      }
      cur = next;
    }
    return cur.length >= 3 ? cur.flat() : null;
  }
  // bb wholly inside the cut loops (even-odd), no loop edge through it
  function bbInside(bb, loops) {
    const corners = [[bb[0], bb[1]], [bb[2], bb[1]], [bb[2], bb[3]], [bb[0], bb[3]]];
    const inside = (x, y) => { let c = false; for (const pl of loops) for (let i = 0, n = pl.length >> 1; i < n; i++) { const j = (i + 1) % n, yi = pl[2 * i + 1], yj = pl[2 * j + 1]; if ((yi > y) !== (yj > y) && x < pl[2 * i] + (pl[2 * j] - pl[2 * i]) * (y - yi) / (yj - yi)) c = !c; } return c; };
    if (!corners.every(p => inside(p[0], p[1]))) return false;
    for (const pl of loops) for (let i = 0, n = pl.length >> 1; i < n; i++) {
      const j = (i + 1) % n, x0 = pl[2 * i], y0 = pl[2 * i + 1], x1 = pl[2 * j], y1 = pl[2 * j + 1];
      if (Math.max(x0, x1) < bb[0] || Math.min(x0, x1) > bb[2] || Math.max(y0, y1) < bb[1] || Math.min(y0, y1) > bb[3]) continue;
      // the edge's line separates the corners: it passes through the box
      const sd = corners.map(p => (x1 - x0) * (p[1] - y0) - (y1 - y0) * (p[0] - x0));
      if (Math.min(...sd) < 0 && Math.max(...sd) > 0) return false;
    }
    return true;
  }

  function writeGerber(R, copies, opts = {}) {
    const out = [], keep = opts.keep || (() => true);
    const tf = R.tf.filter(([k]) => !/^(Part|MD5|GenerationSoftware|CreationDate)$/.test(k) && !(opts.tf && k in opts.tf));
    out.push('G04 Panel written by CAMView from ' + String(opts.source || 'a Gerber file').replace(/[*%]/g, '') + '*');
    out.push('%TF.GenerationSoftware,CAMView,Panelize,1*%', '%TF.CreationDate,' + nowIso() + '*%');
    for (const [k, v] of tf) out.push('%TF.' + k + (v !== '' ? ',' + v : '') + '*%');
    if (opts.tf) for (const [k, v] of Object.entries(opts.tf)) if (v != null) out.push('%TF.' + k + ',' + v + '*%');
    out.push('%TF.Part,Array*%', '%FSLAX46Y46*%', '%MOMM*%', '%LPD*%', 'G75*', 'G01*');
    // apertures: one D code per distinct (definition, attributes); turned copies of macros
    const defs = new Map(), use = {}, macrosOut = new Set();
    let nextD = 10;
    const rots = [...new Set(copies.map(c => ((c.rot % 360) + 360) % 360))];
    const adLines = [];
    const define = (type, params, ta) => {
      const taTxt = Object.entries(ta || {}).map(([k, v]) => '%TA.' + k + (v !== '' ? ',' + v : '') + '*%').join('');
      const def = type + (params.length ? ',' + params.map(p => typeof p === 'number' ? num(p) : p).join('X') : '');
      const key = taTxt + '|' + def;
      if (!defs.has(key)) { const d = nextD++; defs.set(key, d); adLines.push(taTxt + '%ADD' + d + def + '*%' + (taTxt ? '%TD*%' : '')); }
      return defs.get(key);
    };
    for (const [id, ap] of Object.entries(R.aps)) for (const rot of rots) {
      if (ap.macro) {
        if (!R.macros[ap.macro]) continue;
        const nm = rot || ap.k !== 1 ? ap.macro + '_' + (ap.k !== 1 ? 'MM' : '') + (rot ? 'R' + rot : '') : ap.macro;
        if (!macrosOut.has(nm)) { macrosOut.add(nm); out.push('%AM' + nm + '*\n' + macroBody(R.macros[ap.macro], rot, ap.k).join('*\n') + '*%'); }
        use[id + '@' + rot] = define(nm, ap.params, ap.ta);
      } else use[id + '@' + rot] = define(ap.type, turned(ap, rot), ap.ta);
    }
    out.push(...adLines);
    // state of the output stream
    let D = null, gi = 1, lp = 'D', pos = null, hasTO = false;
    const dropped = { draw: 0, flash: 0, region: 0 };
    const XY = (x, y) => 'X' + x + 'Y' + y;
    const moveTo = (p, force) => { if (force || !pos || pos[0] !== p[0] || pos[1] !== p[1]) out.push(XY(p[0], p[1]) + 'D02*'); pos = p; };
    const setG = g => { if (gi !== g) { out.push('G0' + g + '*'); gi = g; } };
    const setD = d => { if (D !== d) { out.push('D' + d + '*'); D = d; } };
    const setLP = v => { if (lp !== v) { out.push('%LP' + v + '*%'); lp = v; } };
    const segBB = (o, r) => {
      if (o.k === 'arc') { const R0 = Math.hypot(o.x0 - o.cx, o.y0 - o.cy) + r; return [o.cx - R0, o.cy - R0, o.cx + R0, o.cy + R0]; }
      return [Math.min(o.x0, o.x) - r, Math.min(o.y0, o.y) - r, Math.max(o.x0, o.x) + r, Math.max(o.y0, o.y) + r];
    };
    const rcache = {};
    // opts.clip: { traps (panel mm, Panel.outsideCut), inside (board mm, Panel.insideCut), loops (the cut
    // line, board mm), crosses(bb in board mm), always (the cut line is not the box) }: objects that cross
    // their copy's cut line are clipped to it (counted on the first copy); one that cannot be stays whole,
    // and then the area outside every copy is cleared after the copies, before the panel's own objects
    const clip = opts.clip || null;
    let crossed = 0, unclipped = 0;
    const needsCut = bb => !!clip && (clip.always ? !clip.loops || !bbInside(bb, clip.loops) : clip.crosses(bb));
    const cross = (bb, copy) => { if (copy === copies[0] && needsCut(bb)) crossed++; };
    // the object clipped to the inside of its copy's cut line, written as regions (inside an open
    // G36 when inRegion); false when it does not cross or cannot be clipped (then written as it is)
    const clipped = (bb, T, o, contour, inRegion) => {
      if (!clip || !clip.inside || !needsCut(bb)) return false;
      const polys = objPolys(R, o, contour);
      // with clear parts or holes: painted and cut exactly, each piece one contour (holes as cut-ins)
      let pieces = null;
      if (!polys) {
        const parts = objParts(R, o, contour), shapes = parts && PanelClip && PanelClip.cut(parts, clip.loops);
        pieces = shapes && shapes.map(s => PanelClip.keyhole(s.outer, s.holes));
        if (!pieces || pieces.some(q => !q)) { unclipped++; return false; }
      }
      if (!inRegion) out.push('G36*');
      setG(1);
      const rings = pieces ? pieces.map(c => [c]) : polys.map(pl => clip.inside.map(q => clipToTrap(pl, q)));
      for (const list of rings) for (const c of list) {
        if (!c) continue;
        const p = [];
        for (let i = 0; i + 1 < c.length; i += 2) { const t = T(c[i], c[i + 1]); if (!p.length || t[0] !== p[p.length - 1][0] || t[1] !== p[p.length - 1][1]) p.push(t); }
        while (p.length > 1 && p[0][0] === p[p.length - 1][0] && p[0][1] === p[p.length - 1][1]) p.pop();
        if (p.length < 3) continue;
        moveTo(p[0], true);
        for (const t of [...p.slice(1), p[0]]) { out.push(XY(t[0], t[1]) + 'D01*'); pos = t; }
      }
      if (!inRegion) out.push('G37*');
      return true;
    };
    for (const copy of copies) {
      const m = copy.m, rot = ((copy.rot % 360) + 360) % 360;
      const T = (x, y) => [ci(m[0] * x + m[2] * y + m[4]), ci(m[1] * x + m[3] * y + m[5])];
      const draw = o => {
        const a = T(o.x0, o.y0), b = T(o.x, o.y);
        if (o.k === 'arc') {
          const c = T(o.cx, o.cy);
          setG((o.cw !== (m[0] * m[3] - m[1] * m[2] < 0)) ? 2 : 3); moveTo(a);
          out.push(XY(b[0], b[1]) + 'I' + (c[0] - a[0]) + 'J' + (c[1] - a[1]) + 'D01*');
        } else { setG(1); moveTo(a); out.push(XY(b[0], b[1]) + 'D01*'); }
        pos = b;
      };
      setLP('D');
      let inReg = false, contour = null, open = false;
      const flush = () => {
        if (!contour || !contour.segs.length) { contour = null; return; }
        let bb = null;
        for (const s of contour.segs) { const q = segBB(s, 0); bb = bb ? [Math.min(bb[0], q[0]), Math.min(bb[1], q[1]), Math.max(bb[2], q[2]), Math.max(bb[3], q[3])] : q; }
        if (keep({ k: 'region', bb, op: contour }, copy)) {
          cross(bb, copy);
          if (!open) { out.push('G36*'); open = true; }
          if (!clipped(bb, T, null, contour, true)) {
            moveTo(T(contour.start[0], contour.start[1]), true);
            for (const s of contour.segs) draw(s);
          }
        } else dropped.region++;
        contour = null;
      };
      for (const o of R.ops) {
        switch (o.k) {
          case 'lp': setLP(o.v); break;
          case 'attr': out.push('%' + (copy.tag ? tagAttr(o.s, copy.tag) : o.s) + '*%'); if (/^TO/.test(o.s)) hasTO = true; break;
          case 'rs': inReg = true; open = false; contour = null; break;
          case 're': flush(); if (open) out.push('G37*'); inReg = false; open = false; break;
          case 'mv': if (inReg) { flush(); contour = { start: [o.x, o.y], segs: [] }; } break;
          case 'ln': case 'arc':
            if (inReg) { if (!contour) contour = { start: [o.x0, o.y0], segs: [] }; contour.segs.push(o); break; }
            if (!(o.a in R.aps) || use[o.a + '@' + rot] === undefined) break;
            { const bb = segBB(o, apRadius(R, o.a, rcache));
              if (!keep({ k: 'draw', bb, op: o }, copy)) { dropped.draw++; break; }
              cross(bb, copy);
              if (clipped(bb, T, o, null, false)) break; }
            setD(use[o.a + '@' + rot]); draw(o);
            break;
          case 'fl': {
            if (use[o.a + '@' + rot] === undefined) break;
            const r = apRadius(R, o.a, rcache);
            const fb = [o.x - r, o.y - r, o.x + r, o.y + r];
            if (!keep({ k: 'flash', bb: fb, op: o }, copy)) { dropped.flash++; break; }
            cross(fb, copy);
            if (clipped(fb, T, o, null, false)) break;
            setD(use[o.a + '@' + rot]);
            const p = T(o.x, o.y);
            out.push(XY(p[0], p[1]) + 'D03*'); pos = p;
            break;
          }
        }
      }
      if (inReg) { flush(); if (open) out.push('G37*'); }
      if (hasTO) { out.push('%TD*%'); hasTO = false; }
    }
    // nothing of a board past its cut line (V-score or routed edge): cleared, one region per trapezoid
    // (an object left whole is cut only where no other copy is: at the rails and the gaps)
    if (clip && clip.traps.length && (unclipped || !clip.inside && (crossed || clip.always))) {
      if (hasTO) { out.push('%TD*%'); hasTO = false; }
      setLP('C');
      out.push('G04 Board content past the cut line cleared*');
      setG(1);
      for (const q of clip.traps) {
        const p = [];
        for (let i = 0; i < 8; i += 2) { const c = [ci(q[i]), ci(q[i + 1])]; if (!p.length || c[0] !== p[p.length - 1][0] || c[1] !== p[p.length - 1][1]) p.push(c); }
        while (p.length > 1 && p[0][0] === p[p.length - 1][0] && p[0][1] === p[p.length - 1][1]) p.pop();
        if (p.length < 3) continue;
        out.push('G36*'); moveTo(p[0], true);
        for (const c of [...p.slice(1), p[0]]) { out.push(XY(c[0], c[1]) + 'D01*'); pos = c; }
        out.push('G37*');
      }
    }
    // the panel's own objects
    if (opts.extra && opts.extra.length) {
      setLP('D');
      for (const e of opts.extra) {
        if (e.flash && e.flash.pts.length) {
          const d = nextD++;
          out.push((e.flash.fn ? '%TA.AperFunction,' + e.flash.fn + '*%' : '') + '%ADD' + d + 'C,' + num(e.flash.d) + '*%' + (e.flash.fn ? '%TD*%' : ''));
          setD(d);
          for (const [x, y] of e.flash.pts) { const p = [ci(x), ci(y)]; out.push(XY(p[0], p[1]) + 'D03*'); pos = p; }
        } else if (e.prims && e.prims.list.length) {
          // lines and arcs (the routed contour)
          const d = nextD++;
          out.push((e.prims.fn ? '%TA.AperFunction,' + e.prims.fn + '*%' : '') + '%ADD' + d + 'C,' + num(e.prims.w) + '*%' + (e.prims.fn ? '%TD*%' : ''));
          setD(d);
          for (const o of e.prims.list) {
            const a = [ci(o.x0), ci(o.y0)], b = [ci(o.x), ci(o.y)];
            if (o.k === 'arc') { setG(o.cw ? 2 : 3); moveTo(a); out.push(XY(b[0], b[1]) + 'I' + (ci(o.cx) - a[0]) + 'J' + (ci(o.cy) - a[1]) + 'D01*'); }
            else { setG(1); moveTo(a); out.push(XY(b[0], b[1]) + 'D01*'); }
            pos = b;
          }
        } else if (e.regions && e.regions.length) {
          // filled shapes (copper thieving): one G36 region per outline
          setG(1);
          for (const pl of e.regions) {
            const p = [];
            for (let i = 0; i + 1 < pl.length; i += 2) { const c = [ci(pl[i]), ci(pl[i + 1])]; if (!p.length || c[0] !== p[p.length - 1][0] || c[1] !== p[p.length - 1][1]) p.push(c); }
            while (p.length > 1 && p[0][0] === p[p.length - 1][0] && p[0][1] === p[p.length - 1][1]) p.pop();
            if (p.length < 3) continue;
            out.push('G36*'); moveTo(p[0], true);
            for (const c of [...p.slice(1), p[0]]) { out.push(XY(c[0], c[1]) + 'D01*'); pos = c; }
            out.push('G37*');
          }
        } else if (e.lines && e.lines.polys.length) {
          const d = nextD++;
          out.push((e.lines.fn ? '%TA.AperFunction,' + e.lines.fn + '*%' : '') + '%ADD' + d + 'C,' + num(e.lines.w) + '*%' + (e.lines.fn ? '%TD*%' : ''));
          setD(d); setG(1);
          for (const pl of e.lines.polys) {
            moveTo([ci(pl[0]), ci(pl[1])], true);
            for (let i = 2; i < pl.length; i += 2) { const p = [ci(pl[i]), ci(pl[i + 1])]; out.push(XY(p[0], p[1]) + 'D01*'); pos = p; }
          }
        }
      }
    }
    setLP('D');
    out.push('M02*');
    return { text: out.join('\n') + '\n', dropped, crossed, unclipped };
  }

  // ---------- Excellon ----------
  // items: Gerber.parseExcellon(...).items in board mm. extra: [{ x, y, d }] in panel mm.
  function writeExcellon(items, copies, opts = {}) {
    const keep = opts.keep || (() => true), tools = new Map();
    const tool = d => { const k = Math.round(d * 1000) / 1000; if (!tools.has(k)) tools.set(k, { hits: [], slots: [], routes: [] }); return tools.get(k); };
    const f = v => { const s = (Math.round(v * 1000) / 1000).toFixed(3); return s === '-0.000' ? '0.000' : s; };
    let dropped = 0;
    for (const copy of copies) {
      const m = copy.m, T = (x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
      for (const it of items) {
        const bb = G.bboxOf(it);
        if (!keep({ k: 'drill', bb, op: it }, copy)) { dropped++; continue; }
        const t = tool(it.drill || (it.t === 'circ' ? it.r * 2 : it.w));
        if (it.t === 'circ') t.hits.push(T(it.cx, it.cy));
        else if (it.pts.length === 4) t.slots.push([...T(it.pts[0], it.pts[1]), ...T(it.pts[2], it.pts[3])]);
        else { const p = []; for (let i = 0; i < it.pts.length; i += 2) p.push(...T(it.pts[i], it.pts[i + 1])); t.routes.push(p); }
      }
    }
    for (const h of opts.extra || []) tool(h.d).hits.push([h.x, h.y]);
    const list = [...tools.entries()].sort((a, b) => a[0] - b[0]);
    const out = ['M48', '; Panel written by CAMView', '; #@! TF.GenerationSoftware,CAMView,Panelize,1', '; #@! TF.CreationDate,' + nowIso()];
    if (opts.fn) out.push('; #@! TF.FileFunction,' + opts.fn);
    out.push('; #@! TF.Part,Array', ';TYPE=' + (opts.plated === false ? 'NON_PLATED' : 'PLATED'), 'FMAT,2', 'METRIC,TZ');
    list.forEach(([d], i) => out.push('T' + (i + 1) + 'C' + d.toFixed(3)));
    out.push('%', 'G90', 'G05');
    list.forEach(([, t], i) => {
      out.push('T' + (i + 1));
      for (const [x, y] of t.hits) out.push('X' + f(x) + 'Y' + f(y));
      for (const s of t.slots) out.push('X' + f(s[0]) + 'Y' + f(s[1]) + 'G85X' + f(s[2]) + 'Y' + f(s[3]));
      for (const p of t.routes) {
        out.push('G00X' + f(p[0]) + 'Y' + f(p[1]), 'M15');
        for (let k = 2; k < p.length; k += 2) out.push('G01X' + f(p[k]) + 'Y' + f(p[k + 1]));
        out.push('M16', 'G05');
      }
    });
    out.push('M30');
    return { text: out.join('\n') + '\n', dropped, tools: list.length };
  }

  // ---------- panel-only files ----------
  function gerberFile(fn, lines, note) {
    const out = ['G04 ' + note + ', written by CAMView*', '%TF.GenerationSoftware,CAMView,Panelize,1*%', '%TF.CreationDate,' + nowIso() + '*%',
      '%TF.FileFunction,' + fn + '*%', '%TF.Part,Array*%', '%FSLAX46Y46*%', '%MOMM*%', '%LPD*%', 'G75*', 'G01*'];
    out.push(...lines, 'M02*');
    return out.join('\n') + '\n';
  }
  const seg = (x0, y0, x1, y1) => 'X' + ci(x0) + 'Y' + ci(y0) + 'D02*\nX' + ci(x1) + 'Y' + ci(y1) + 'D01*';
  // V-score lines are drawn this wide (mm), so they stand out as scores
  const VCUT_W = 0.5;
  // The score lines in use, edge to edge: [[x0, y0, x1, y1]] in panel mm.
  const vcutLines = P => P.vscores.filter(s => !s.off).map(s => (s.axis === 'x' ? [s.at, s.from, s.at, s.to] : [s.from, s.at, s.to, s.at]));
  // The panel edge as a profile stroke with aperture D<n>, for a V-score or mill file that shows it too.
  const edgeLines = (P, n) => ['%TA.AperFunction,Profile*%%ADD' + n + 'C,0.100000*%%TD*%', 'D' + n + '*', 'X0Y0D02*', 'X' + ci(P.w) + 'Y0D01*', 'X' + ci(P.w) + 'Y' + ci(P.h) + 'D01*', 'X0Y' + ci(P.h) + 'D01*', 'X0Y0D01*'];
  // The score lines, edge to edge, in a file of their own (FileFunction Vcut); opts.outline: with the panel edge.
  function writeVcut(P, opts = {}) {
    const lines = ['%TA.AperFunction,Other,V-score*%%ADD10C,' + VCUT_W.toFixed(6) + '*%%TD*%', 'D10*'];
    for (const l of vcutLines(P)) lines.push(seg(...l));
    if (opts.outline) lines.push(...edgeLines(P, 11));
    return gerberFile('Vcut', lines, 'V-score lines, ' + VCUT_W + ' mm wide' + (opts.outline ? ', with the panel edge' : ''));
  }
  // V-cut panels: the router slots in use (cutter centre lines, panel mm).
  const routSlots = P => (P.routes ? P.routes.slots.filter(q => !q.off && q.pts.length >= 4) : []);
  // The router slots in a file of their own: each slot's cutter centre line,
  // drawn with the bit's diameter, so the drawn area is the material removed.
  // One aperture per bit in use: a section can have a smaller tool than the rest.
  function millBits(P) {
    const slots = routSlots(P), def = P.routes.params.bit;
    return [...new Set(slots.map(q => Number(q.bit) || def))].sort((a, b) => a - b);
  }
  // The router slots as polylines per bit: [{ bit, polys: [[x0, y0, …]] }] (panel mm).
  function slotLines(P) {
    const slots = routSlots(P); if (!slots.length) return [];
    const def = P.routes.params.bit;
    return millBits(P).map(bit => ({ bit, polys: slots.filter(q => (Number(q.bit) || def) === bit).map(q => q.pts.slice()) }));
  }
  function writeMill(P, layers, opts = {}) {
    const slots = routSlots(P), bits = millBits(P), def = P.routes.params.bit;
    const ap = new Map(bits.map((bit, i) => [bit, 'D' + (10 + i)]));
    const lines = bits.map((bit, i) => '%ADD' + (10 + i) + 'C,' + bit.toFixed(6) + '*%');
    let cur = null;
    for (const q of slots) {
      const d = ap.get(Number(q.bit) || def);
      if (d !== cur) { lines.push(d + '*'); cur = d; }
      lines.push('X' + ci(q.pts[0]) + 'Y' + ci(q.pts[1]) + 'D02*');
      for (let i = 2; i < q.pts.length; i += 2) lines.push('X' + ci(q.pts[i]) + 'Y' + ci(q.pts[i + 1]) + 'D01*');
    }
    if (opts.outline) lines.push(...edgeLines(P, 10 + bits.length));
    return gerberFile(millFn(layers), lines, 'Router slots, cutter centre lines drawn at the bit diameters ' + bits.join(' / ') + ' mm' + (opts.outline ? ', with the panel edge' : ''));
  }
  // The boundary of a router slot (its cutter centre line widened by the bit):
  // the two offset sides and a half-circle cap at each end, as one closed polyline.
  function slotBoundary(pts, bit) {
    const r = bit / 2, L = Panel.offsetPath(pts, false, false, r), R = Panel.offsetPath(pts, false, true, r);
    if (L.length < 4 || R.length < 4) return [];
    const cap = (cx, cy, from, to) => {
      let a0 = Math.atan2(from[1] - cy, from[0] - cx), a1 = Math.atan2(to[1] - cy, to[0] - cx);
      // the cap goes round the outside (away from the slot), clockwise from the left side to the right
      while (a1 > a0) a1 -= 2 * Math.PI;
      const out = [], n = 12;
      for (let i = 1; i < n; i++) { const a = a0 + (a1 - a0) * i / n; out.push(cx + r * Math.cos(a), cy + r * Math.sin(a)); }
      return out;
    };
    const n = pts.length;
    const Rr = [];
    for (let i = R.length - 2; i >= 0; i -= 2) Rr.push(R[i], R[i + 1]);
    const out = [...L, ...cap(pts[n - 2], pts[n - 1], [L[L.length - 2], L[L.length - 1]], [Rr[0], Rr[1]]), ...Rr,
      ...cap(pts[0], pts[1], [Rr[Rr.length - 2], Rr[Rr.length - 1]], [L[0], L[1]])];
    out.push(out[0], out[1]);
    return out;
  }

  // Each router slot's boundary (closed polylines, panel mm), for the outline layer.
  const slotOutlines = P => routSlots(P).map(q => slotBoundary(q.pts, Number(q.bit) || P.routes.params.bit)).filter(p => p.length >= 8);
  const millFn = layers => 'NonPlated,1,' + Math.max(1, layers) + ',NPTH,Rout';
  function routSummary(P) {
    const n = routSlots(P).length;
    if (!n) return [];
    const bits = millBits(P).map(b => Math.round(b * 100) / 100).join(' / ');
    return ['Router slots: ' + n + ', bit' + (millBits(P).length === 1 ? ' ' : 's ') + bits + ' mm (where the board edge leaves the score lines)'];
  }
  const rectPoly = (w, h) => [0, 0, w, 0, w, h, 0, h, 0, 0];
  // Gerber lines drawing primitives (lines and arcs) with the current aperture.
  function primLines(list) {
    const out = [];
    let pos = null;
    for (const o of list) {
      const a = 'X' + ci(o.x0) + 'Y' + ci(o.y0);
      if (pos !== a) out.push(a + 'D02*');
      const b = 'X' + ci(o.x) + 'Y' + ci(o.y);
      out.push(o.k === 'arc' ? (o.cw ? 'G02*' : 'G03*') + b + 'I' + (ci(o.cx) - ci(o.x0)) + 'J' + (ci(o.cy) - ci(o.y0)) + 'D01*' : 'G01*' + b + 'D01*');
      pos = b;
    }
    return out;
  }
  // The milled panel's routed contour (boards ∪ frame ∪ tabs) from the board's
  // true edge: loops of lines and arcs in the board's frame (mm). Returns the
  // contour as drawing order (loops, then any open pieces) and its report.
  function millContourOf(P, loops) {
    const C = Panel.millContour(P, loops, P.mill.tabs);
    return { C, list: [].concat(...C.loops, ...C.open) };
  }
  // Closed loops of a source's lines and arcs (objects that form none come back as `rest`).
  const edgeLoops = (prims, bb) => PM.edgeLoops(prims, bb);
  // Text lines describing a milled panel.
  function millSummary(P) {
    const MP = P.mill.params, f2 = v => (Math.round(v * 100) / 100).toString(), on = P.mill.tabs.filter(t => !t.off && !t.missing).length;
    return ['Milled: ' + f2(MP.cutter) + ' mm routed slots, ' + on + ' tabs of ' + f2(MP.w) + ' mm', MP.n > 0 ? 'Mouse bites: ' + MP.n + ' holes Ø' + f2(MP.d) + ' mm, ' + f2(MP.spacing) + ' mm apart, per board end of a tab' : 'No mouse bites'];
  }

  // ---------- drawing ----------
  function drawingSvg(P, info) {
    const pad = 30, sc = Math.min(8, 900 / Math.max(P.w, P.h)), W = P.w * sc + 2 * pad + 340, H = P.h * sc + 2 * pad + 40;
    const X = x => pad + x * sc, Y = y => pad + (P.h - y) * sc, f = v => (Math.round(v * 100) / 100).toString();
    const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const o = [`<svg xmlns="http://www.w3.org/2000/svg" width="${W.toFixed(0)}" height="${H.toFixed(0)}" viewBox="0 0 ${W.toFixed(1)} ${H.toFixed(1)}" font-family="sans-serif" font-size="11">`,
      `<rect width="100%" height="100%" fill="#fff"/>`,
      `<rect x="${X(0)}" y="${Y(P.h)}" width="${P.w * sc}" height="${P.h * sc}" fill="#e8f0e0" stroke="#000" stroke-width="1.2"/>`];
    for (const r of P.rails) o.push(`<rect x="${X(r[0])}" y="${Y(r[3])}" width="${(r[2] - r[0]) * sc}" height="${(r[3] - r[1]) * sc}" fill="#d0d8c8"/>`);
    const milled = !!(P.mill && P.mill.contour);
    if (milled) {
      // the panel as it comes off the router: the contour, filled even-odd (slots and cut-outs open)
      let d = '';
      for (const l of P.mill.contour.loops) { const p = PM.sample(l, Math.PI / 36); d += 'M' + p.map((v, i) => (i % 2 ? Y(v) : X(v)).toFixed(2)).join(' ') + 'Z'; }
      o.push(`<path d="${d}" fill="#b8d0a8" fill-rule="evenodd" stroke="#a40" stroke-width="1"/>`);
    }
    P.boards.forEach((b, i) => {
      if (!milled) o.push(`<rect x="${X(b.bb[0])}" y="${Y(b.bb[3])}" width="${(b.bb[2] - b.bb[0]) * sc}" height="${(b.bb[3] - b.bb[1]) * sc}" fill="#b8d0a8" stroke="#355" stroke-width="0.8"/>`);
      o.push(`<text x="${X((b.bb[0] + b.bb[2]) / 2)}" y="${Y((b.bb[1] + b.bb[3]) / 2)}" text-anchor="middle">${i + 1}${b.rot ? ' (' + b.rot + '°)' : ''}${b.mir ? ' (mirror)' : ''}</text>`);
    });
    if (milled) {
      for (const t of P.mill.tabs) if (!t.off && t.rect) o.push(`<rect x="${X(t.rect[0])}" y="${Y(t.rect[3])}" width="${(t.rect[2] - t.rect[0]) * sc}" height="${(t.rect[3] - t.rect[1]) * sc}" fill="#e8c890" fill-opacity="0.6"/>`);
      for (const b of P.mill.bites) o.push(`<circle cx="${X(b.x)}" cy="${Y(b.y)}" r="${Math.max(0.8, b.d / 2 * sc)}" fill="#fff" stroke="#000" stroke-width="0.4"/>`);
    }
    if (P.routes) {
      for (const q of routSlots(P)) {
        const bw = Math.max(1, (Number(q.bit) || P.routes.params.bit) * sc);
        o.push(`<polyline points="${q.pts.map((v, i) => (i % 2 ? Y(v) : X(v)).toFixed(2)).join(' ')}" fill="none" stroke="#e07000" stroke-opacity="0.7" stroke-width="${bw.toFixed(2)}" stroke-linecap="round" stroke-linejoin="round"/>`);
      }
    }
    for (const s of P.vscores) if (!s.off) o.push(s.axis === 'x' ? `<line x1="${X(s.at)}" y1="${Y(0)}" x2="${X(s.at)}" y2="${Y(P.h)}" stroke="#c0c" stroke-dasharray="6 3"/>` : `<line x1="${X(0)}" y1="${Y(s.at)}" x2="${X(P.w)}" y2="${Y(s.at)}" stroke="#c0c" stroke-dasharray="6 3"/>`);
    const K = P.marks;
    for (const t of K.tools) o.push(`<circle cx="${X(t.x)}" cy="${Y(t.y)}" r="${Math.max(2, K.params.tool.d / 2 * sc)}" fill="#fff" stroke="#000"/>`);
    for (const h of P.holes || []) o.push(`<circle cx="${X(h.x)}" cy="${Y(h.y)}" r="${Math.max(2, h.d / 2 * sc)}" fill="#fff" stroke="${h.plated ? '#e8b04a' : '#567'}"/>`);
    for (const fd of K.fids) o.push(`<circle cx="${X(fd.x)}" cy="${Y(fd.y)}" r="${Math.max(1.5, K.params.fid.d / 2 * sc)}" fill="#c80"/>`);
    o.push(`<text x="${X(P.w / 2)}" y="${Y(0) + 20}" text-anchor="middle">${f(P.w)} mm</text>`);
    o.push(`<text x="${X(0) - 8}" y="${Y(P.h / 2)}" text-anchor="middle" transform="rotate(-90 ${X(0) - 8} ${Y(P.h / 2)})">${f(P.h)} mm</text>`);
    let ty = pad, tx = X(P.w) + 24;
    const line = s => { o.push(`<text x="${tx}" y="${ty}">${esc(s)}</text>`); ty += 14; };
    for (const s of info) line(s);
    if (P.vscores.length) {
      ty += 6; line('V-scores (from the lower-left corner):');
      for (const s of P.vscores) if (!s.off) line((s.axis === 'x' ? '  x = ' : '  y = ') + f(s.at) + ' mm');
    }
    if (P.mill) {
      ty += 6; line('Tabs (centre, from the lower-left corner):');
      for (const t of P.mill.tabs) if (!t.off && t.rect) line('  ' + f((t.rect[0] + t.rect[2]) / 2) + ', ' + f((t.rect[1] + t.rect[3]) / 2) + (t.axis === 'y' ? ' (joins left and right)' : ' (joins below and above)'));
    }
    if (routSlots(P).length) {
      const bits = millBits(P);
      ty += 6; line('Router slots, bit' + (bits.length === 1 ? ' Ø' + f(bits[0]) : 's Ø' + bits.map(f).join(' / ')) + ' (cutter centre, start – end):');
      const S = routSlots(P);
      for (const q of S.slice(0, 40)) line('  ' + f(q.pts[0]) + ', ' + f(q.pts[1]) + ' – ' + f(q.pts[q.pts.length - 2]) + ', ' + f(q.pts[q.pts.length - 1]) + (q.pts.length > 4 ? ' (' + (q.pts.length / 2 - 1) + ' segments)' : '') + (bits.length > 1 ? '  Ø' + f(Number(q.bit) || P.routes.params.bit) : ''));
      if (S.length > 40) line('  … ' + (S.length - 40) + ' more');
    }
    ty += 6; line('Fiducials:');
    for (const fd of K.fids) line('  ' + fd.side + ' ' + f(fd.x) + ', ' + f(fd.y));
    ty += 6; line('Tooling holes Ø' + f(K.params.tool.d) + (K.params.tool.plated ? ' plated' : ' non-plated') + ':');
    for (const t of K.tools) line('  ' + f(t.x) + ', ' + f(t.y));
    o.push('</svg>');
    return o.join('\n') + '\n';
  }

  return {
    addAssembly, assemblyXY, mixedBoardsNote, drawingSvg, edgeLoops, gerberFile, millBits, millContourOf, millFn, millSummary,
    bbInside, capsule, hull, primLines, rectPoly, routSlots, routSummary, slotBoundary, slotLines, slotOutlines, VCUT_W, vcutLines, writeExcellon, writeGerber, writeMill, writeVcut
  };
});
