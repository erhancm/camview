/* CAMView — panel fabrication drawing: layout grid, sheet chrome and drawing primitives.
 *
 * Extracted from panel-pdf.js (item 165): colours, fit-to-box, frame/title block,
 * the highlighted panel drawing, tags, dimensions, headings, key/value lines,
 * paragraphs, tables and the legend. Pure drawing on a PanelPdfWriter Page.
 * Classic script (window.PanelPdfDraw) and require() in Node.
 */
(function (root, factory) {
  const req = n => (typeof require === 'function' ? require(n) : null);
  const api = factory(root.PanelPdfWriter || req('./panel-pdf-writer.js'));
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PanelPdfDraw = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (W) {
  'use strict';
  const { widthOf, n2 } = W;

  // ---------- helpers ----------
  const f2 = v => { const r = Math.round(v * 100) / 100; return (Object.is(r, -0) ? 0 : r).toString(); };
  const f2p = v => (Math.round(v * 100) / 100).toFixed(2);
  const plural = (n, a, b) => n + ' ' + (n === 1 ? a : (b || a + 's'));
  function wrap(s, w, size, bold) {
    const out = [];
    for (const para of String(s).split('\n')) {
      let cur = '';
      for (const word of para.split(/ +/)) {
        const t = cur ? cur + ' ' + word : word;
        if (cur && widthOf(t, size, bold) > w) { out.push(cur); cur = word; } else cur = t;
      }
      out.push(cur);
    }
    return out;
  }
  const routSlots = P => (P.routes ? P.routes.slots.filter(q => !q.off && q.pts.length >= 4) : []);
  const slotLen = q => { let l = 0; for (let i = 2; i < q.pts.length; i += 2) l += Math.hypot(q.pts[i] - q.pts[i - 2], q.pts[i + 1] - q.pts[i - 1]); return l; };

  // ---------- the drawing ----------
  const A3 = { W: 420, H: 297 };
  const COL = {
    sub: '#f3f6f0', subGrey: '#f6f6f6', rail: '#e4ebdd', board: '#cfe3c4', boardLine: '#2d5a27', grey: '#dcdcdc', greyLine: '#a8a8a8',
    v: '#c0129a', vGrey: '#e6c3dd', rout: '#f0962e', routGrey: '#eadfd2', routLine: '#b45f00', drill: '#1f5fbf', fid: '#c88a1a', ink: '#1a1a1a', mute: '#666666',
  };
  const box = [26, 30, 288, 268], tcol = [300, 408];
  // Lays the panel into box [x0, y0, x1, y1] (page mm): { s, X, Y }.
  function fit(P, box) {
    const s = Math.min((box[2] - box[0]) / P.w, (box[3] - box[1]) / P.h);
    const ox = box[0] + ((box[2] - box[0]) - P.w * s) / 2, oy = box[1] + ((box[3] - box[1]) - P.h * s) / 2;
    return { s, ox, oy, X: x => ox + x * s, Y: y => oy + y * s };
  }

  // fabDrawing(P, o) → PDF text. o: { name, source, format ('Gerber' | 'ODB++'),
  //   outline: loops of { k: 'ln'|'arc', x0, y0, x, y, cx, cy, cw } in the board's frame,
  //   files: [[name, what]], notes: [text], vcutFile, millFile, outlineFile, layers, date }

  function frame(pg, name, title) {
    pg.stroke(COL.ink).lw(0.5).rect(10, 10, 400, 277).op('S');
    pg.lw(0.25).line(10, 278, 410, 278);
    pg.text(13, 280.8, 'PANEL FABRICATION DRAWING', { size: 11, bold: true });
    pg.text(13 + widthOf('PANEL FABRICATION DRAWING', 11, true) + 4, 280.8, name, { size: 11, color: COL.mute });
    pg.text(407, 280.8, title, { size: 11, bold: true, align: 'r' });
  }
  function titleBlock(pg, title, n, N, scale, D) {
    const x0 = 298, x1 = 410, y0 = 10, rows = [
      [['CAMView panel fabrication drawing', true]],
      [['Project', false], [D.name || '', true]],
      [['Source', false], [String(D.source || D.name || '').slice(0, 60), false]],
      [['Sheet', false], [title, true], ['Sheet ' + n + ' / ' + N, true]],
      [['Date', false], [D.dateTxt, false], ['Units: mm, view from top', false]],
      [['Panel', false], [f2(D.P.w) + ' × ' + f2(D.P.h) + ' mm', false], [scale ? 'Scale ' + scale + ' (A3)' : 'A3', false]],
    ], rh = 6;
    const y1 = y0 + rows.length * rh;
    pg.fill('#ffffff').stroke(COL.ink).lw(0.35).rect(x0, y0, x1 - x0, y1 - y0).op('B');
    rows.forEach((r, i) => {
      const y = y1 - (i + 1) * rh;
      if (i) pg.lw(0.15).line(x0, y + rh, x1, y + rh);
      if (r.length === 1) { pg.text(x0 + 2, y + 1.9, r[0][0], { size: 8, bold: true }); return; }
      pg.text(x0 + 2, y + 2, r[0][0], { size: 6, color: COL.mute });
      pg.text(x0 + 15, y + 1.9, r[1][0], { size: 7.5, bold: r[1][1] });
      if (r[2]) pg.text(x1 - 2, y + 1.9, r[2][0], { size: 7, bold: r[2][1], align: 'r' });
    });
    return y1;
  }
  const scaleTxt = s => (s >= 1 ? f2(s) + ':1' : '1:' + f2(1 / s));
  // the panel with one thing highlighted: hl is 'all', 'vcut', 'rout', 'drill' or 'fid'
  function drawPanel(pg, T, hl, D) {
  const { P, M, scores, slots, tabs, bites, holes, tools, fidPos, mixedInfo, defBit, contour, boardPolys } = D;
    const { X, Y, s } = T, on = k => hl === 'all' || hl === k;
    const tp = p => p.map((v, i) => (i % 2 ? Y(v) : X(v)));
    // substrate and rails
    if (contour) {
      pg.fill(on('rout') ? '#fbe2c4' : '#efefef').stroke(COL.greyLine).lw(0.2).rect(X(0), Y(0), P.w * s, P.h * s).op('B');
      pg.fill(hl === 'all' ? COL.sub : COL.subGrey);
      for (const l of contour) pg.poly(tp(l), true);
      pg.op('f*');
    } else {
      pg.fill(hl === 'all' ? COL.sub : COL.subGrey).stroke(COL.ink).lw(0.3).rect(X(0), Y(0), P.w * s, P.h * s).op('B');
      pg.fill(hl === 'all' ? COL.rail : '#eeeeee');
      for (const r of P.rails) pg.rect(X(r[0]), Y(r[1]), (r[2] - r[0]) * s, (r[3] - r[1]) * s);
      if (P.rails.length) pg.op('f');
    }
    // boards
    pg.fill(hl === 'all' ? COL.board : COL.grey).stroke(hl === 'all' ? COL.boardLine : COL.greyLine).lw(0.18);
    for (const q of boardPolys) pg.poly(tp(q), true);
    pg.op('B*');
    if (contour) { pg.stroke(on('rout') ? COL.routLine : COL.greyLine).lw(on('rout') ? 0.3 : 0.15); for (const l of contour) pg.poly(tp(l), true); pg.op('S'); }
    else pg.stroke(COL.ink).lw(0.3).rect(X(0), Y(0), P.w * s, P.h * s).op('S');
    (mixedInfo ? mixedInfo.boards : P.boards).forEach((b, i) => {
      const cx = X((b.bb[0] + b.bb[2]) / 2), cy = Y((b.bb[1] + b.bb[3]) / 2), sz = Math.max(5, Math.min(14, (b.bb[2] - b.bb[0]) * s / 4));
      pg.text(cx, cy - sz * 0.13, String(i + 1) + (b.rot ? ' (' + b.rot + '°)' : '') + (b.mir ? ' (mirror)' : ''), { size: sz, bold: true, align: 'c', color: hl === 'all' ? '#5f7f57' : '#bdbdbd' });
    });
    // tabs and mouse bites
    if (tabs.length) { pg.fill(on('rout') ? '#d79a3a' : '#cfcfcf'); for (const t of tabs) pg.rect(X(t.rect[0]), Y(t.rect[1]), (t.rect[2] - t.rect[0]) * s, (t.rect[3] - t.rect[1]) * s); pg.op('f'); }
    if (bites.length) {
      pg.fill('#ffffff').stroke(on('rout') || on('drill') ? COL.ink : COL.greyLine).lw(0.08);
      for (const b of bites) pg.circle(X(b.x), Y(b.y), Math.max(0.15, b.d / 2 * s));
      pg.op('B');
    }
    // router slots: the cutter path at the bit's width
    if (slots.length) {
      pg.caps(1).stroke(on('rout') ? COL.rout : COL.routGrey);
      for (const q of slots) { pg.lw(Math.max(0.3, (Number(q.bit) || defBit) * s)).poly(tp(q.pts)).op('S'); }
      if (on('rout')) { pg.stroke(COL.routLine).lw(0.12).dash([0.8, 0.6]); for (const q of slots) pg.poly(tp(q.pts)).op('S'); pg.dash([]); }
    }
    // V-scores
    if (scores.length) {
      const hi = hl === 'vcut';
      pg.stroke(on('vcut') ? COL.v : COL.vGrey).lw(hi ? 0.6 : on('vcut') ? 0.35 : 0.2).dash(hi ? [] : [2, 1.2]);
      for (const v of scores) v.axis === 'x' ? pg.line(X(v.at), Y(v.from), X(v.at), Y(v.to)) : pg.line(X(v.from), Y(v.at), X(v.to), Y(v.at));
      pg.dash([]);
    }
    // drilled holes, tooling holes, fiducials
    if (holes.length) {
      pg.fill('#ffffff').stroke(on('drill') ? COL.drill : COL.greyLine).lw(on('drill') ? 0.25 : 0.12);
      for (const h of holes) pg.circle(X(h.x), Y(h.y), Math.max(0.5, h.d / 2 * s));
      pg.op('B');
    }
    if (tools.length) {
      const r = Math.max(0.9, M.tool.d / 2 * s), c = on('drill') ? COL.ink : COL.greyLine;
      pg.fill('#ffffff').stroke(c).lw(0.25);
      for (const t of tools) pg.circle(X(t.x), Y(t.y), r);
      pg.op('B');
      pg.lw(0.15);
      for (const t of tools) { pg.line(X(t.x) - r * 1.5, Y(t.y), X(t.x) + r * 1.5, Y(t.y)); pg.line(X(t.x), Y(t.y) - r * 1.5, X(t.x), Y(t.y) + r * 1.5); }
    }
    if (fidPos.length) {
      const r = Math.max(0.5, M.fid.d / 2 * s), rm = Math.max(r + 0.35, M.fid.mask / 2 * s);
      pg.stroke(on('fid') ? COL.fid : COL.greyLine).lw(0.15).dash([0.5, 0.4]);
      for (const f of fidPos) pg.circle(X(f.x), Y(f.y), rm);
      pg.op('S').dash([]);
      pg.fill(on('fid') ? COL.fid : COL.greyLine);
      for (const f of fidPos) pg.circle(X(f.x), Y(f.y), r);
      pg.op('f');
    }
    // datum
    const ax = Math.min(12, P.w * s / 4);
    pg.stroke('#d01010').lw(0.3).line(X(0), Y(0), X(0) + ax, Y(0)).line(X(0), Y(0), X(0), Y(0) + ax);
    pg.fill('#d01010').poly([X(0) + ax, Y(0), X(0) + ax - 1.6, Y(0) + 0.6, X(0) + ax - 1.6, Y(0) - 0.6], true).op('f')
      .poly([X(0), Y(0) + ax, X(0) - 0.6, Y(0) + ax - 1.6, X(0) + 0.6, Y(0) + ax - 1.6], true).op('f');
    pg.circle(X(0), Y(0), 0.7).op('f');
    pg.text(X(0) + ax + 1, Y(0) - 0.9, 'X', { size: 6.5, bold: true, color: '#d01010' });
    pg.text(X(0) - 0.9, Y(0) + ax + 1.2, 'Y', { size: 6.5, bold: true, color: '#d01010' });
    pg.text(X(0) - 1.2, Y(0) - 3.2, '0,0', { size: 6.5, bold: true, color: '#d01010', align: 'r' });
  }
  // a tag on the drawing: white box, coloured border and text
  function tag(pg, x, y, s, color, size = 6) {
    const w = widthOf(s, size, true) + 1.6, h = size * 0.3528 + 1.4;
    pg.fill('#ffffff').stroke(color).lw(0.2).rect(x - w / 2, y - h / 2, w, h).op('B');
    pg.text(x, y - size * 0.3528 * 0.36, s, { size, bold: true, align: 'c', color });
  }
  // dimension line with arrows between (x0, y0) and (x1, y1), label in the middle
  function dim(pg, x0, y0, x1, y1, label, o2 = {}) {
    const a = Math.atan2(y1 - y0, x1 - x0), L = 1.8, Wd = 0.55, c = Math.cos(a), sn = Math.sin(a);
    pg.stroke(COL.ink).fill(COL.ink).lw(0.15).line(x0, y0, x1, y1);
    pg.poly([x0, y0, x0 + L * c - Wd * sn, y0 + L * sn + Wd * c, x0 + L * c + Wd * sn, y0 + L * sn - Wd * c], true).op('f');
    pg.poly([x1, y1, x1 - L * c - Wd * sn, y1 - L * sn + Wd * c, x1 - L * c + Wd * sn, y1 - L * sn - Wd * c], true).op('f');
    const mx = (x0 + x1) / 2, my = (y0 + y1) / 2, rot = a * 180 / Math.PI, w = widthOf(label, 7.5, true) + 2;
    pg.fill('#ffffff').save().op([c, sn, -sn, c].map(v => v.toFixed(5)).join(' ') + ' ' + n2(mx) + ' ' + n2(my) + ' cm').rect(-w / 2, -1.6, w, 3.2).op('f').restore();
    pg.text(mx - (-sn) * 1.0, my - c * 1.0, label, { size: o2.size || 7.5, bold: true, align: 'c', rot });
  }
  function heading(pg, x, y, s, w) {
    pg.text(x, y, s.toUpperCase(), { size: 8.5, bold: true });
    pg.stroke(COL.ink).lw(0.25).line(x, y - 1.3, x + (w || tcol[1] - tcol[0]), y - 1.3);
    return y - 5.5;
  }
  // key/value lines; returns the next y
  function kv(pg, x, y, rows, w) {
    const kw = 32;
    for (const [k, v] of rows) {
      const lines = wrap(v, (w || tcol[1] - tcol[0]) - kw, 7.5, false);
      pg.text(x, y, k, { size: 7, color: COL.mute });
      lines.forEach((l, i) => pg.text(x + kw, y - i * 3.4, l, { size: 7.5 }));
      y -= 3.4 * lines.length + 0.8;
    }
    return y;
  }
  function para(pg, x, y, s, w, o2 = {}) {
    const size = o2.size || 7.5;
    for (const l of wrap(s, w || tcol[1] - tcol[0], size, o2.bold)) { pg.text(x, y, l, { size, bold: o2.bold, color: o2.color }); y -= size * 0.3528 * 1.35; }
    return y - 1;
  }
  // a table from y down to yMin in column [x, x + w]; returns the rows left over
  function table(pg, x, y, w, cols, rows, yMin) {
    const rh = 3.5, tot = cols.reduce((a, c) => a + c.w, 0), cx = [];
    let acc = x;
    for (const c of cols) { cx.push(acc); acc += c.w / tot * w; }
    const cellX = (i, al) => al === 'r' ? cx[i] + cols[i].w / tot * w - 1 : cx[i] + 1;
    pg.fill('#e8e8e8').rect(x, y - rh + 0.9, w, rh).op('f');
    cols.forEach((c, i) => pg.text(cellX(i, c.al), y - 1.6, c.h, { size: 6.5, bold: true, align: c.al === 'r' ? 'r' : 'l' }));
    y -= rh;
    let k = 0;
    for (; k < rows.length; k++) {
      if (y - rh < yMin) break;
      if (k % 2) pg.fill('#f4f4f4').rect(x, y - rh + 0.9, w, rh).op('f');
      rows[k].forEach((v, i) => pg.text(cellX(i, cols[i].al), y - 1.6, String(v), { size: 6.5, align: cols[i].al === 'r' ? 'r' : 'l', bold: i === 0 }));
      y -= rh;
    }
    pg.stroke(COL.greyLine).lw(0.15).line(x, y + 0.9, x + w, y + 0.9);
    return { rest: rows.slice(k), y };
  }
  const legendItem = (pg, x, y, draw, label) => { draw(x + 3, y + 1); pg.text(x + 8, y, label, { size: 7 }); return y - 4.2; };

  return { f2, f2p, plural, wrap, routSlots, slotLen, A3, COL, box, tcol, fit, frame, titleBlock, scaleTxt, drawPanel, tag, dim, heading, kv, para, table, legendItem };
});
