/* CAMView — panel fabrication drawing as a PDF (A3 landscape).
 *
 * One sheet per thing the manufacturer has to do, each with that thing
 * highlighted on the panel and everything else greyed: overview, V-scoring,
 * routing / milling, drilling, fiducials, then the instructions, the file list
 * and the open findings. Coordinates are mm from the panel's lower-left corner,
 * seen from the top, the same as the fabrication files.
 *
 * The PDF writer lives in panel-pdf-writer.js (fonts, Page, writePdf) and the
 * sheet chrome/drawing primitives in panel-pdf-draw.js; this file composes the
 * sheets, tables and instructions. Pure data in / data out: no DOM. Loaded as a
 * classic script (window.PanelPdf) and via require() in the Node tests.
 */
(function (root, factory) {
  const req = n => (typeof require === 'function' ? require(n) : null);
  const api = factory(
    root.Panel || req('./panel.js'),
    root.PanelMill || req('./panel-mill.js'),
    root.PanelProfiles || req('./panel-profiles.js'),
    root.PanelPdfWriter || req('./panel-pdf-writer.js'),
    root.PanelPdfDraw || req('./panel-pdf-draw.js')
  );
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PanelPdf = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Panel, PM, PP, W, Draw) {
  'use strict';
  const { Page, writePdf, widthOf } = W;
  const { f2, f2p, plural, wrap, routSlots, slotLen, A3, COL, box, tcol, fit, frame, titleBlock, scaleTxt, drawPanel, tag, dim, heading, kv, para, table, legendItem } = Draw;
  function fabDrawing(P, o = {}) {
    const date = o.date || new Date();
    const dateTxt = date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
    const mill = P.settings.method === 'milling';
    const prof = PP.byId(P.settings.profile), vc = P.vcut, K = P.marks, M = K.params;
    const scores = P.vscores.filter(s => !s.off).slice().sort((a, b) => (a.axis === b.axis ? a.at - b.at : a.axis === 'x' ? -1 : 1));
    const slots = routSlots(P), defBit = P.routes ? P.routes.params.bit : 0;
    const tabs = mill && P.mill ? P.mill.tabs.filter(t => !t.off && !t.missing && t.rect) : [];
    const bites = mill && P.mill ? P.mill.bites : [];
    const holes = P.holes || [], tools = K.tools;
    const fidPos = [];
    for (const f of K.fids) {
      const p = fidPos.find(q => Math.abs(q.x - f.x) < 1e-6 && Math.abs(q.y - f.y) < 1e-6);
      if (p) { if (!p.sides.includes(f.side)) p.sides.push(f.side); } else fidPos.push({ x: f.x, y: f.y, sides: [f.side] });
    }
    // a mixed panel is drawn as one flat board; P.assemblyBoards keeps the real
    // boards in panel order (the same numbering as the README and assembly XY)
    const mixedBoards = P.assemblyBoards && P.assemblyBoards.length && P.members && P.members.length ? P.assemblyBoards : null;
    const mixedInfo = mixedBoards ? (() => {
      const groups = new Map();
      mixedBoards.forEach((b, i) => {
        const id = b.design || '';
        if (!groups.has(id)) {
          const m = P.members[b.member], bd = m && m.board;
          groups.set(id, { id, name: (o.designNames && o.designNames[id]) || id || 'Board', nums: [], w: bd ? bd.w : 0, h: bd ? bd.h : 0 });
        }
        groups.get(id).nums.push(i + 1);
      });
      return { boards: mixedBoards, groups: [...groups.values()] };
    })() : null;
    const numRanges = arr => {
      const out = [];
      for (let i = 0; i < arr.length;) {
        let j = i;
        while (j + 1 < arr.length && arr[j + 1] === arr[j] + 1) j++;
        out.push(i === j ? String(arr[i]) : arr[i] + '-' + arr[j]);
        i = j + 1;
      }
      return out.join(', ');
    };
    // board outlines, per copy, as page-independent panel-mm polylines
    const loops = o.outline && o.outline.length ? o.outline : [PM.rectPrims(P.srcBB)];
    const boardPolys = [];
    for (const b of P.boards) for (const l of loops) {
      const p = PM.sample(l, Math.PI / 24), q = [];
      for (let i = 0; i < p.length; i += 2) { const a = Panel.apply(b.m, p[i], p[i + 1]); q.push(a[0], a[1]); }
      boardPolys.push(q);
    }
    const contour = mill && P.mill && P.mill.contour ? P.mill.contour.loops.map(l => PM.sample(l, Math.PI / 24)) : null;

    const D = { P, M, K, scores, slots, defBit, tabs, bites, holes, tools, fidPos, mixedInfo, contour, boardPolys };

    // ---- sheets ----

    const sheets = [];
    const sheet = (title, draw) => { const pg = new Page(); sheets.push({ pg, title }); draw(pg); return pg; };



    const contTables = [];
    // the rows that did not fit go to continuation sheets after the sheets
    function tableWithOverflow(pg, title, cols, rows, y, yMin) {
      const r = table(pg, tcol[0], y, tcol[1] - tcol[0], cols, rows, yMin);
      if (r.rest.length) {
        pg.text(tcol[0], r.y - 2.5, '… ' + r.rest.length + ' more on the continuation sheet', { size: 6.5, color: COL.mute });
        contTables.push({ title, cols, rows: r.rest, from: rows.length - r.rest.length });
      }
      return r.y - 4;
    }


    // ---- 1 overview ----
    const ops = [];
    sheet('Overview', pg => {
      const T = fit(P, [box[0] + 8, box[1] + 6, box[2], box[3]]);
      pg._scale = T.s;
      frame(pg, o.name || '', 'OVERVIEW');
      drawPanel(pg, T, 'all', D);
      // overall dimensions
      pg.stroke(COL.greyLine).lw(0.12).line(T.X(0), T.Y(0) - 1, T.X(0), T.Y(0) - 11).line(T.X(P.w), T.Y(0) - 1, T.X(P.w), T.Y(0) - 11)
        .line(T.X(0) - 1, T.Y(0), T.X(0) - 11, T.Y(0)).line(T.X(0) - 1, T.Y(P.h), T.X(0) - 11, T.Y(P.h));
      dim(pg, T.X(0), T.Y(0) - 9, T.X(P.w), T.Y(0) - 9, f2(P.w) + ' mm');
      dim(pg, T.X(0) - 9, T.Y(0), T.X(0) - 9, T.Y(P.h), f2(P.h) + ' mm');
      let y = heading(pg, tcol[0], 272, 'Panel');
      const rotSet = [...new Set((mixedInfo ? mixedInfo.boards : P.boards).map(b => b.rot))];
      const boardRows = mixedInfo
        ? [['Boards', mixedInfo.boards.length + ' (' + mixedInfo.groups.length + ' design' + (mixedInfo.groups.length === 1 ? '' : 's') + ')' + (rotSet.length > 1 || rotSet[0] ? ', turned ' + rotSet.map(r => r + '°').join(' / ') : '')],
          ...mixedInfo.groups.map((g, i) => ['Design ' + (i + 1), g.name + ': ' + f2(g.w) + ' × ' + f2(g.h) + ' mm, board' + (g.nums.length === 1 ? ' ' : 's ') + numRanges(g.nums)])]
        : [['Boards', P.boards.length + ' (' + P.settings.cols + ' columns × ' + P.settings.rows + ' rows)' + (rotSet.length > 1 || rotSet[0] ? ', turned ' + rotSet.map(r => r + '°').join(' / ') : '')],
          ['Board size', f2(P.board.w) + ' × ' + f2(P.board.h) + ' mm']];
      y = kv(pg, tcol[0], y, [
        ['Panel size', f2(P.w) + ' × ' + f2(P.h) + ' mm'],
        ...boardRows,
        ['Separation', mill ? 'milled (routed contour, tabs' + (bites.length ? ' with mouse bites' : '') + ')' : 'V-scored' + (slots.length ? ', with router slots' : '')],
        ['Thickness', f2(vc.thickness) + ' mm'],
        ...(o.layers ? [['Copper layers', String(o.layers)]] : []),
        ['Fab profile', prof.name],
        ['Data', (o.format || 'Gerber') + ', mm; origin (0,0) = panel lower-left corner, seen from the top'],
      ]);
      // operations
      y = heading(pg, tcol[0], y - 3, 'Operations');
      if (scores.length) ops.push(['V-scoring', plural(scores.length, 'score line') + ', ' + vc.angle + '°, residual web ' + f2(vc.web) + ' mm', 'V-SCORING']);
      if (slots.length) ops.push(['Routing', plural(slots.length, 'router slot') + ', bit Ø ' + [...new Set(slots.map(q => Number(q.bit) || defBit))].map(f2).join(' / ') + ' mm', 'ROUTING']);
      if (mill) ops.push(['Milling', 'routed contour, cutter Ø ' + f2(P.mill.params.cutter) + ' mm, ' + plural(tabs.length, 'tab') + (bites.length ? ', ' + bites.length + ' mouse-bite holes' : ''), 'MILLING']);
      if (tools.length || holes.length) ops.push(['Drilling', [tools.length ? plural(tools.length, 'tooling hole') + ' Ø ' + f2(M.tool.d) : '', holes.length ? plural(holes.length, 'drilled cut-out') : ''].filter(Boolean).join(', '), 'DRILLING']);
      if (fidPos.length) ops.push(['Fiducials', plural(fidPos.length, 'fiducial') + ' Ø ' + f2(M.fid.d) + ' mm, mask opening Ø ' + f2(M.fid.mask) + ' mm', 'FIDUCIALS']);
      const bal = P.balance && P.balance.on && P.balance.features.length ? P.balance : null;
      if (bal) ops.push(['Copper balancing', plural(bal.features.length, 'thieving feature') + ' on the copper (' + bal.counts.top + ' top, ' + bal.counts.bottom + ' bottom' + (bal.counts.inner ? ', ' + bal.counts.inner + ' inner' : '') + ')', '']);
      pg._ops = y;
      // legend
      pg._legend = true;
    });

    // ---- 2 V-scoring ----
    if (scores.length) sheet('V-scoring', pg => {
      const T = fit(P, [box[0] + 10, box[1] + 10, box[2] - 8, box[3] - 6]);
      pg._scale = T.s;
      frame(pg, o.name || '', 'V-SCORING');
      drawPanel(pg, T, 'vcut', D);
      // ordinates: x positions below the panel, y positions left of it, from the datum
      pg.stroke(COL.greyLine).lw(0.1);
      const xs = scores.filter(v => v.axis === 'x'), ys = scores.filter(v => v.axis === 'y');
      for (const v of xs) { pg.line(T.X(v.at), T.Y(0) - 0.8, T.X(v.at), T.Y(0) - 3); pg.text(T.X(v.at) + 1, T.Y(0) - 4, f2p(v.at), { size: 6.5, rot: -90, color: COL.v, bold: true }); }
      for (const v of ys) { pg.line(T.X(0) - 0.8, T.Y(v.at), T.X(0) - 3, T.Y(v.at)); pg.text(T.X(0) - 4, T.Y(v.at) - 0.9, f2p(v.at), { size: 6.5, align: 'r', color: COL.v, bold: true }); }
      pg.text(T.X(0) + 1, T.Y(0) - 4, '0.00', { size: 6.5, rot: -90, color: COL.mute });
      pg.text(T.X(P.w) + 1, T.Y(0) - 4, f2p(P.w), { size: 6.5, rot: -90, color: COL.mute });
      pg.text(T.X(0) - 4, T.Y(P.h) - 0.9, f2p(P.h), { size: 6.5, align: 'r', color: COL.mute });
      scores.forEach((v, i) => {
        if (v.axis === 'x') tag(pg, T.X(v.at), T.Y(v.to) + 3, 'V' + (i + 1), COL.v);
        else tag(pg, T.X(v.to) + 4, T.Y(v.at), 'V' + (i + 1), COL.v);
      });
      let y = heading(pg, tcol[0], 272, 'V-score specification');
      const depth = (vc.thickness - vc.web) / 2;
      y = kv(pg, tcol[0], y, [
        ['Score lines', scores.length + ' (' + xs.length + ' vertical, ' + ys.length + ' horizontal)'],
        ['Angle', vc.angle + '° (V-cut blade)'],
        ['Board', f2(vc.thickness) + ' mm thick'],
        ['Residual web', f2(vc.web) + ' mm (the material left between the grooves)'],
        ['Depth per side', '≈ ' + f2(depth) + ' mm, top and bottom'],
        ['Extent', 'every line runs edge to edge across the whole panel (no jump scoring)'],
        ['Data', (o.vcutFile ? o.vcutFile + ' (FileFunction Vcut), ' : '') + 'also drawn 0.5 mm wide on the outline layer'],
      ]);
      // groove cross-section
      y -= 2;
      const sx0 = tcol[0] + 6, sx1 = tcol[1] - 18, th = 13, yb = y - 22, k = th / vc.thickness, dd = depth * k;
      const half = Math.max(0.6, depth * Math.tan(vc.angle / 2 * Math.PI / 180) * k), mx = (sx0 + sx1) / 2;
      pg.text(tcol[0], y, 'Groove cross-section (not to scale)', { size: 7, bold: true });
      pg.fill(COL.board).stroke(COL.boardLine).lw(0.25)
        .poly([sx0, yb, mx - half, yb, mx, yb + dd, mx + half, yb, sx1, yb, sx1, yb + th, mx + half, yb + th, mx, yb + th - dd, mx - half, yb + th, sx0, yb + th], true).op('B');
      pg.stroke(COL.v).lw(0.2).dash([0.8, 0.5]).line(mx, yb - 3, mx, yb + th + 3).dash([]);
      dim(pg, sx1 + 6, yb, sx1 + 6, yb + th, f2(vc.thickness), { size: 6.5 });
      pg.text(mx + 2.2, yb + th / 2 - 0.9, 'web ' + f2(vc.web), { size: 6.5, bold: true, color: COL.v });
      pg.text(mx, yb + th + 4.2, vc.angle + '°', { size: 7, bold: true, align: 'c', color: COL.v });
      pg.text(mx - half - 1.5, yb + th - dd / 2 - 0.9, 'depth ≈ ' + f2(depth), { size: 6.5, align: 'r', color: COL.mute });
      y = yb - 7;
      y = heading(pg, tcol[0], y, 'Score lines (mm from 0,0)');
      tableWithOverflow(pg, 'V-score lines', [{ h: '#', w: 8 }, { h: 'Direction', w: 18 }, { h: 'At', w: 13, al: 'r' }, { h: 'From', w: 13, al: 'r' }, { h: 'To', w: 13, al: 'r' }, { h: 'Length', w: 14, al: 'r' }],
        scores.map((v, i) => ['V' + (i + 1), v.axis === 'x' ? 'vertical, x =' : 'horizontal, y =', f2p(v.at), f2p(v.from), f2p(v.to), f2p(Math.abs(v.to - v.from))]), y, 52);
    });

    // ---- 3 routing / milling ----
    if (slots.length || mill) sheet(mill ? 'Milling' : 'Routing', pg => {
      const T = fit(P, [box[0], box[1], box[2], box[3]]);
      pg._scale = T.s;
      frame(pg, o.name || '', mill ? 'MILLING' : 'ROUTING');
      drawPanel(pg, T, 'rout', D);
      let y = heading(pg, tcol[0], 272, mill ? 'Milling specification' : 'Routing specification');
      if (mill) {
        const MP = P.mill.params;
        y = kv(pg, tcol[0], y, [
          ['Cutter', 'Ø ' + f2(MP.cutter) + ' mm'],
          ['Contour', 'the outline layer' + (o.outlineFile ? ' (' + o.outlineFile + ')' : '') + ' is the routed contour: boards, tabs and frame as one shape; orange = material removed'],
          ['Tabs', plural(tabs.length, 'tab') + ', ' + f2(MP.w) + ' mm wide; leave them in place'],
          ['Mouse bites', MP.n > 0 ? MP.n + ' holes Ø ' + f2(MP.d) + ' mm, ' + f2(MP.spacing) + ' mm apart, per board end of a tab (' + bites.length + ' in total, non-plated drill file)' : 'none'],
        ]);
        tabs.forEach((t, i) => tag(pg, T.X((t.rect[0] + t.rect[2]) / 2), T.Y((t.rect[1] + t.rect[3]) / 2) + Math.max(2.5, (t.rect[3] - t.rect[1]) * T.s / 2 + 2.2), 'T' + (i + 1), COL.routLine, 5.5));
        y = heading(pg, tcol[0], y - 3, 'Tabs (centre, mm from 0,0)');
        tableWithOverflow(pg, 'Tabs', [{ h: '#', w: 8 }, { h: 'X', w: 14, al: 'r' }, { h: 'Y', w: 14, al: 'r' }, { h: 'Width', w: 12, al: 'r' }, { h: 'Joins', w: 26 }],
          tabs.map((t, i) => ['T' + (i + 1), f2p((t.rect[0] + t.rect[2]) / 2), f2p((t.rect[1] + t.rect[3]) / 2), f2p(t.axis === 'y' ? t.rect[3] - t.rect[1] : t.rect[2] - t.rect[0]), t.axis === 'y' ? 'left and right' : 'below and above']), y, 52);
      } else {
        const bits = [...new Set(slots.map(q => Number(q.bit) || defBit))].sort((a, b) => a - b);
        const total = slots.reduce((a, q) => a + slotLen(q), 0);
        y = kv(pg, tcol[0], y, [
          ['Router slots', slots.length + ', ' + f2(total) + ' mm of cutter path in total'],
          ['Bit', bits.map(b => 'Ø ' + f2(b)).join(' / ') + ' mm'],
          ['Why', 'where a board edge leaves the score lines (notches, rounded or chamfered corners, cut-outs) the V-score cannot separate it'],
          ['Data', (o.millFile ? o.millFile + ': ' : '') + 'cutter centre lines drawn at the bit diameter, so the drawn area is the material removed; the outline layer shows each slot\'s boundary'],
        ]);
        if (slots.length <= 120) slots.forEach((q, i) => {
          const k = Math.floor(q.pts.length / 4) * 2, mx = k + 2 < q.pts.length ? (q.pts[k] + q.pts[k + 2]) / 2 : q.pts[k], my = k + 2 < q.pts.length ? (q.pts[k + 1] + q.pts[k + 3]) / 2 : q.pts[k + 1];
          tag(pg, T.X(mx), T.Y(my), 'R' + (i + 1), COL.routLine, 5);
        });
        y = heading(pg, tcol[0], y - 3, 'Router slots (cutter centre, mm from 0,0)');
        tableWithOverflow(pg, 'Router slots', [{ h: '#', w: 9 }, { h: 'Bit', w: 9, al: 'r' }, { h: 'Start X', w: 13, al: 'r' }, { h: 'Start Y', w: 13, al: 'r' }, { h: 'End X', w: 13, al: 'r' }, { h: 'End Y', w: 13, al: 'r' }, { h: 'Length', w: 12, al: 'r' }],
          slots.map((q, i) => ['R' + (i + 1), f2(Number(q.bit) || defBit), f2p(q.pts[0]), f2p(q.pts[1]), f2p(q.pts[q.pts.length - 2]), f2p(q.pts[q.pts.length - 1]), f2p(slotLen(q))]), y, 52);
      }
    });

    // ---- 4 drilling ----
    if (tools.length || holes.length) sheet('Drilling', pg => {
      const T = fit(P, [box[0], box[1], box[2], box[3]]);
      pg._scale = T.s;
      frame(pg, o.name || '', 'DRILLING');
      drawPanel(pg, T, 'drill', D);
      const rows = [];
      tools.forEach((t, i) => { rows.push(['H' + (i + 1), 'tooling hole', f2(M.tool.d), M.tool.plated ? 'PTH' : 'NPTH', f2p(t.x), f2p(t.y)]); tag(pg, T.X(t.x), T.Y(t.y) + Math.max(0.9, M.tool.d / 2 * T.s) * 1.5 + 2.6, 'H' + (i + 1), COL.ink, 5.5); });
      const showHoleTags = holes.length <= 120;
      holes.forEach((h, i) => {
        rows.push(['C' + (i + 1), h.edge !== undefined ? 'edge half-hole' : 'round cut-out', f2(h.d), h.plated ? 'PTH' : 'NPTH', f2p(h.x), f2p(h.y)]);
        if (showHoleTags) tag(pg, T.X(h.x), T.Y(h.y) + Math.max(0.5, h.d / 2 * T.s) + 2.4, 'C' + (i + 1), COL.drill, 5);
      });
      let y = heading(pg, tcol[0], 272, 'Drilling specification');
      const kvRows = [];
      if (tools.length) kvRows.push(['Tooling holes', plural(tools.length, 'hole') + ' Ø ' + f2(M.tool.d) + ' mm, ' + (M.tool.plated ? 'plated' : 'non-plated') + ', in the rails']);
      if (holes.length) {
        const ds = [...new Set(holes.map(h => f2(h.d)))];
        const ec = holes.filter(h => h.edge !== undefined).length;
        kvRows.push(['Drilled cut-outs', plural(holes.length - ec, 'round cut-out') + (ec ? ' and ' + plural(ec, 'edge half-hole') : '') + ' from the board outline, drilled instead of routed: Ø ' + ds.join(' / ') + ' mm, each diameter its own tool']);
        if (ec) kvRows.push(['Edge half-holes', 'the drill centre sits on the board edge; the outline draws a straight chord there and the drill takes the half-disc out of the board and the rail']);
      }
      if (bites.length) kvRows.push(['Mouse bites', bites.length + ' non-plated holes Ø ' + f2(P.mill.params.d) + ' mm (see the milling sheet)']);
      kvRows.push(['Data', 'the panel\'s plated / non-plated drill files; the board\'s own holes are repeated per copy']);
      y = kv(pg, tcol[0], y, kvRows);
      y = heading(pg, tcol[0], y - 3, 'Panel holes (centre, mm from 0,0)');
      tableWithOverflow(pg, 'Panel holes', [{ h: '#', w: 8 }, { h: 'Type', w: 22 }, { h: 'Ø', w: 9, al: 'r' }, { h: 'Plating', w: 11 }, { h: 'X', w: 13, al: 'r' }, { h: 'Y', w: 13, al: 'r' }], rows, y, 52);
    });

    // ---- 5 fiducials ----
    if (fidPos.length) sheet('Fiducials', pg => {
      const T = fit(P, [box[0], box[1], box[2], box[3]]);
      pg._scale = T.s;
      frame(pg, o.name || '', 'FIDUCIALS');
      drawPanel(pg, T, 'fid', D);
      fidPos.forEach((f, i) => tag(pg, T.X(f.x), T.Y(f.y) + Math.max(0.85, M.fid.mask / 2 * T.s) + 2.6, 'F' + (i + 1), COL.fid, 5.5));
      let y = heading(pg, tcol[0], 272, 'Fiducial specification');
      y = kv(pg, tcol[0], y, [
        ['Fiducials', plural(fidPos.length, 'position') + ', ' + [...new Set(K.fids.map(f => f.side))].join(' and ') + ' side'],
        ['Copper pad', 'Ø ' + f2(M.fid.d) + ' mm, bare copper with the board\'s surface finish'],
        ['Mask opening', 'Ø ' + f2(M.fid.mask) + ' mm, no solder mask and no silkscreen inside'],
        ['Use', 'optical alignment for assembly: keep them where they are'],
      ]);
      y = heading(pg, tcol[0], y - 3, 'Fiducials (centre, mm from 0,0)');
      tableWithOverflow(pg, 'Fiducials', [{ h: '#', w: 8 }, { h: 'Side', w: 22 }, { h: 'X', w: 14, al: 'r' }, { h: 'Y', w: 14, al: 'r' }],
        fidPos.map((f, i) => ['F' + (i + 1), f.sides.join(' + '), f2p(f.x), f2p(f.y)]), y, 52);
    });

    // ---- overview: operations list and legend (now the sheet numbers are known) ----
    {
      const ov = sheets[0].pg;
      let y = ov._ops;
      const sheetNo = t => sheets.findIndex(s => s.title.toUpperCase() === t) + 1;
      ops.forEach(([k, v, t], i) => {
        const lines = wrap(v, tcol[1] - tcol[0] - 30, 7.5, false);
        ov.text(tcol[0], y, (i + 1) + '  ' + k, { size: 7.5, bold: true });
        lines.forEach((l, j) => ov.text(tcol[0] + 24, y - j * 3.4, l, { size: 7.5 }));
        const n = sheetNo(t);
        if (n) ov.text(tcol[1], y, 'sheet ' + n, { size: 7, align: 'r', color: COL.mute });
        y -= 3.4 * lines.length + 1.2;
      });
      if (!ops.length) y = para(ov, tcol[0], y, 'No panel operations beyond the board data.');
      y = heading(ov, tcol[0], y - 3, 'Legend');
      const x = tcol[0];
      y = legendItem(ov, x, y, (a, b) => ov.fill(COL.board).stroke(COL.boardLine).lw(0.2).rect(a - 2.5, b - 1.5, 5, 3).op('B'), 'board (outline from the data, number = copy)');
      if (P.rails.length && !contour) y = legendItem(ov, x, y, (a, b) => ov.fill(COL.rail).stroke(COL.ink).lw(0.2).rect(a - 2.5, b - 1.5, 5, 3).op('B'), 'rail / frame');
      if (scores.length) y = legendItem(ov, x, y, (a, b) => ov.stroke(COL.v).lw(0.5).line(a - 2.5, b, a + 2.5, b), 'V-score line');
      if (slots.length) y = legendItem(ov, x, y, (a, b) => ov.caps(1).stroke(COL.rout).lw(1.4).line(a - 2, b, a + 2, b), 'router slot (cutter path at bit width)');
      if (contour) y = legendItem(ov, x, y, (a, b) => ov.fill('#fbe2c4').stroke(COL.routLine).lw(0.2).rect(a - 2.5, b - 1.5, 5, 3).op('B'), 'routed away (milled panel)');
      if (tabs.length) y = legendItem(ov, x, y, (a, b) => ov.fill('#d79a3a').rect(a - 1.5, b - 1, 3, 2).op('f'), 'tab');
      if (tools.length) y = legendItem(ov, x, y, (a, b) => { ov.fill('#ffffff').stroke(COL.ink).lw(0.25).circle(a, b, 1.2).op('B'); ov.lw(0.15).line(a - 1.8, b, a + 1.8, b).line(a, b - 1.8, a, b + 1.8); }, 'tooling hole');
      if (holes.length) y = legendItem(ov, x, y, (a, b) => ov.fill('#ffffff').stroke(COL.drill).lw(0.25).circle(a, b, 1.2).op('B'), 'drilled cut-out / edge half-hole');
      if (fidPos.length) y = legendItem(ov, x, y, (a, b) => ov.fill(COL.fid).circle(a, b, 0.9).op('f'), 'fiducial');
      y = legendItem(ov, x, y, (a, b) => ov.fill('#d01010').circle(a - 1.5, b, 0.7).op('f'), 'datum 0,0: all coordinates are from here');
    }

    // ---- continuation tables ----
    for (const ct of contTables) {
      let rows = ct.rows, part = 1;
      while (rows.length) {
        sheet(ct.title + ' (continued' + (part > 1 ? ' ' + part : '') + ')', pg => {
          frame(pg, o.name || '', (ct.title + ' (continued)').toUpperCase());
          const cw = 126, gap = 8;
          for (let c = 0; c < 3 && rows.length; c++) {
            const x = 14 + c * (cw + gap);
            rows = table(pg, x, 272, cw, ct.cols, rows, c === 2 ? 52 : 16).rest;
          }
        });
        part++;
      }
    }

    // ---- instructions, files, findings, notes ----
    const instr = [];
    instr.push(mixedInfo
      ? 'Manufacture as one panel of ' + f2(P.w) + ' × ' + f2(P.h) + ' mm holding ' + mixedInfo.boards.length + ' boards of ' + mixedInfo.groups.length + ' design' + (mixedInfo.groups.length === 1 ? '' : 's') + ' (numbered 1 to ' + mixedInfo.boards.length + ' in panel order: ' + mixedInfo.groups.map((g, i) => 'design ' + (i + 1) + ' is ' + g.name + ', board' + (g.nums.length === 1 ? ' ' : 's ') + numRanges(g.nums)).join('; ') + '). Keep the layout, spacing, mirroring and rotation as drawn.'
      : 'Manufacture as one panel of ' + f2(P.w) + ' × ' + f2(P.h) + ' mm holding ' + P.boards.length + ' boards (' + P.settings.cols + ' × ' + P.settings.rows + '). Keep the layout, spacing and rotation as drawn.');
    instr.push('All coordinates are in mm from the panel\'s lower-left corner (0,0), seen from the top side. The panel edge is drawn on every layer.');
    if (scores.length) instr.push('V-score the ' + plural(scores.length, 'line') + ' of the V-scoring sheet on both sides: ' + vc.angle + '°, residual web ' + f2(vc.web) + ' mm in ' + f2(vc.thickness) + ' mm material. Every line runs across the whole panel.' + (o.vcutFile ? ' Data: ' + o.vcutFile + ' (not on the outline layer).' : ''));
    if (slots.length) instr.push('Rout the ' + plural(slots.length, 'router slot') + ' of the routing sheet with a Ø ' + [...new Set(slots.map(q => Number(q.bit) || defBit))].map(f2).join(' / ') + ' mm bit.' + (o.millFile ? ' Data: ' + o.millFile + ' (cutter centre lines).' : ''));
    if (mill) instr.push('Rout the panel contour on the outline layer with a Ø ' + f2(P.mill.params.cutter) + ' mm cutter; leave the ' + plural(tabs.length, 'tab') + ' of the milling sheet in place' + (bites.length ? ' and drill the ' + bites.length + ' mouse-bite holes (non-plated drill file)' : '') + '.');
    if (tools.length) instr.push('Drill the ' + plural(tools.length, 'tooling hole') + ' Ø ' + f2(M.tool.d) + ' mm ' + (M.tool.plated ? 'plated' : 'non-plated') + ' in the rails (drilling sheet).');
    if (holes.length) instr.push('The ' + plural(holes.length, 'round cut-out / edge half-hole', 'round cut-outs / edge half-holes') + ' of the drilling sheet are drilled, not routed: their tools are in the drill files.');
    if (fidPos.length) instr.push('Fiducials: ' + plural(fidPos.length, 'pad') + ' Ø ' + f2(M.fid.d) + ' mm with a Ø ' + f2(M.fid.mask) + ' mm solder-mask opening; keep them free of mask and silkscreen.');
    {
      const bal = P.balance && P.balance.on && P.balance.features.length ? P.balance : null;
      if (bal) {
        const pats = [...new Set(bal.features.map(f => f.shape))].join(', ');
        const zm = (P.settings.balance.zones || []).filter(z => z.mask);
        instr.push('Copper balancing: ' + plural(bal.features.length, 'disconnected copper feature') + ' (' + pats + ') is already in the copper files of its side, on the rails and the free panel area, ' + f2(bal.area.top + bal.area.bottom + bal.area.inner) + ' mm² in all' + (zm.length ? ', with a solder-mask opening 0.05 mm to each side' : ', covered by the solder mask') + '. Plate it as it is; do not connect it to any net and do not remove it.');
      }
    }
    if (/jlc/i.test(prof.id) && scores.length) instr.push('JLCPCB: state in the order remarks that the V-cut lines are in ' + (o.vcutFile || 'the V-cut file') + ' and on the outline layer.');
    instr.push('Rail texts and marks belong to the panel: leave them on.');
    const errs = P.findings.filter(f => f.level === 'error'), warns = P.findings.filter(f => f.level === 'warn');
    {
      // flow over two columns, then onto further sheets
      const blocks = [];
      blocks.push({ h: 'Instructions to the manufacturer' });
      instr.forEach((t, i) => blocks.push({ t, n: i + 1 }));
      if (o.files && o.files.length) { blocks.push({ h: 'Files in this package' }); // one key column for the list, as wide as its longest name (columns are 188 mm)
        const kw = Math.min(110, Math.max(56, ...o.files.map(([nm]) => widthOf(nm, 7, true) + 3)));
        for (const [nm, what] of o.files) blocks.push({ t: what, k: nm, kw }); }
      if (errs.length || warns.length) { blocks.push({ h: 'Open findings of the panel checks' }); for (const f of errs) blocks.push({ t: f.text, k: 'error' }); for (const f of warns) blocks.push({ t: f.text, k: 'warning' }); }
      if (o.notes && o.notes.length) { blocks.push({ h: 'Notes' }); for (const t of o.notes) blocks.push({ t, b: true }); }
      let bi = 0;
      while (bi < blocks.length) {
        const start = bi;
        sheet(bi ? 'Instructions (continued)' : 'Instructions', pg => {
          frame(pg, o.name || '', bi ? 'INSTRUCTIONS AND FILES (CONTINUED)' : 'INSTRUCTIONS AND FILES');
          const cols = [[14, 202, 16], [214, 406, 52]];
          for (const [x0, x1, yMin] of cols) {
            let y = 272;
            while (bi < blocks.length) {
              const B = blocks[bi], w = x1 - x0;
              let need, lines;
              if (B.h) need = 9;
              else if (B.k) {
                // a name wider than the key column puts its description on the next line
                B.kx = B.kw || 56; B.below = widthOf(B.k, 7, true) + 2 > B.kx;
                lines = wrap(B.t, w - B.kx, 7.5); need = (Math.max(1, lines.length) + (B.below ? 1 : 0)) * 3.4 + 1.2;
              }
              else { lines = wrap(B.t, w - (B.n ? 7 : 4), 8); need = lines.length * 3.7 + 1.8; }
              if (y - need < yMin) break;
              if (B.h) y = heading(pg, x0, y - (y < 271 ? 3 : 0), B.h, w);
              else if (B.k) {
                pg.text(x0, y, B.k, { size: 7, bold: true, color: B.k === 'error' ? '#c00000' : B.k === 'warning' ? '#b06000' : COL.ink });
                const y1 = B.below ? y - 3.4 : y;
                lines.forEach((l, j) => pg.text(x0 + B.kx, y1 - j * 3.4, l, { size: 7.5 }));
                y -= need;
              } else {
                if (B.n) pg.text(x0, y, B.n + '.', { size: 8, bold: true });
                else pg.text(x0, y, '•', { size: 8 });
                lines.forEach((l, j) => pg.text(x0 + (B.n ? 7 : 4), y - j * 3.7, l, { size: 8 }));
                y -= need;
              }
              bi++;
            }
          }
        });
        // a block too tall for an empty column: cut it, rather than loop forever
        if (bi === start) blocks[bi].t = String(blocks[bi].t || '').slice(0, 2000) + ' …';
      }
    }

    // title blocks, now that the count is known
    sheets.forEach((S, i) => titleBlock(S.pg, S.title, i + 1, sheets.length, S.pg._scale ? scaleTxt(S.pg._scale) : '', { name: o.name, source: o.source, dateTxt, P }));
    return writePdf(sheets.map(S => S.pg), A3.W, A3.H, { title: 'Panel fabrication drawing ' + (o.name || ''), date });
  }

  return { fabDrawing, widthOf, writePdf, Page };
});
