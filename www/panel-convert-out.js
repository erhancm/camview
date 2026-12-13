/* CAMView — route C writers: the board model out as Gerber or ODB++.
 *
 * Part of panel-convert.js, split out by topic: panel-convert.js re-exports the public API.
 * Loaded as a classic script (window.PanelConvertOut) and via require() in Node. */
(function (root, factory) {
  const req = n => (typeof require === 'function' ? require(n) : null);
  const api = factory(
    root.PanelExport || req('./panel-export.js'),
    root.PanelMill || req('./panel-mill.js'),
    root.Panel || req('./panel.js'),
    root.PanelConvertModel || req('./panel-convert-model.js')
  );
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PanelConvertOut = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (PE, PM, Panel, PanelConvertModel) {
  'use strict';
  const { EPS, ci, expand, lnP, norm360, nowIso, num, polyLoop, shapeObjs, shapePts, um } = PanelConvertModel;

  // ---------- Gerber out ----------
  // Cut-ins: a surface island with holes as one Gerber contour. Each hole,
  // rightmost first, is joined to the contour by a line from its rightmost
  // point to the first edge to its right (that line is walked both ways).
  function fracture(I) {
    let outer = I.outer.slice();
    if (PM.area(outer) < 0) outer = outer.slice().reverse().map(PM.reverse);
    if (!I.holes.length) return outer;
    const prep = I.holes.map(h => {
      let loop = PM.area(h) > 0 ? h.slice().reverse().map(PM.reverse) : h.slice();
      // rightmost point: an end point, or the rightmost point of an arc
      let best = -Infinity, at = 0, split = null;
      loop.forEach((p, i) => {
        if (p.x0 > best) { best = p.x0; at = i; split = null; }
        if (p.k === 'arc') {
          const r = Math.hypot(p.x0 - p.cx, p.y0 - p.cy), x = p.cx + r, y = p.cy, t = PM.arcParam(p, x, y);
          if (t > 1e-9 && t < Math.abs(PM.sweepOf(p)) - 1e-9 && x > best + 1e-12) { best = x; at = i; split = { x, y, t }; }
        }
      });
      if (split) { const parts = PM.splitAt(loop[at], [split]); loop.splice(at, 1, ...parts); at++; }
      loop = loop.slice(at).concat(loop.slice(0, at));
      return { loop, x: loop[0].x0, y: loop[0].y0 };
    }).sort((a, b) => b.x - a.x);
    for (const H of prep) {
      let bestV = Infinity, bi = -1, bt = null;
      outer.forEach((p, i) => {
        for (const c of PM.crossLine(p, 'y', H.y)) if (c.v >= H.x - 1e-12 && c.v < bestV) { bestV = c.v; bi = i; bt = c.t; }
        // end points exactly on the ray (crossLine counts a line's end once; take a vertex directly)
        if (Math.abs(p.y - H.y) < 1e-12 && p.x >= H.x - 1e-12 && p.x < bestV) { bestV = p.x; bi = i; bt = 'end'; }
      });
      if (bi < 0) { outer = outer.concat(H.loop); continue; } // should not happen for a hole inside its island
      const p = outer[bi];
      let before, after;
      if (bt === 'end') { before = outer.slice(0, bi + 1); after = outer.slice(bi + 1); }
      else {
        const parts = PM.splitAt(p, [{ x: bestV, y: H.y, t: bt }]);
        before = outer.slice(0, bi).concat(parts.slice(0, parts.length > 1 ? 1 : parts.length));
        after = (parts.length > 1 ? parts.slice(1) : []).concat(outer.slice(bi + 1));
      }
      const Q = before.length ? [before[before.length - 1].x, before[before.length - 1].y] : [p.x0, p.y0];
      const bridge = Math.hypot(Q[0] - H.x, Q[1] - H.y) > 1e-12;
      outer = before.concat(bridge ? [lnP(Q[0], Q[1], H.x, H.y)] : [], H.loop, bridge ? [lnP(H.x, H.y, Q[0], Q[1])] : [], after);
    }
    return outer;
  }
  // A Gerber image writer: apertures on demand, polarity and net attributes as objects need them.
  function gerberImage() {
    const defs = [], body = [], apIds = new Map(), macros = new Map();
    let nextD = 10, curD = null, pol = 'D', net, pos = null;
    const XY = (x, y) => 'X' + ci(x) + 'Y' + ci(y);
    const macro = lines => {
      const key = lines.join('*');
      if (!macros.has(key)) { const n = 'CV' + (macros.size + 1); macros.set(key, n); defs.push('%AM' + n + '*\n' + lines.join('*\n') + '*%'); }
      return macros.get(key);
    };
    const define = (spec, fn) => {
      const key = spec + '|' + (fn || '');
      if (!apIds.has(key)) {
        const d = nextD++;
        defs.push((fn ? '%TA.AperFunction,' + fn + '*%\n' : '') + '%ADD' + d + spec + '*%' + (fn ? '\n%TD*%' : ''));
        apIds.set(key, d);
      }
      return apIds.get(key);
    };
    const use = d => { if (curD !== d) { body.push('D' + d + '*'); curD = d; } };
    const setPol = neg => { const p = neg ? 'C' : 'D'; if (p !== pol) { body.push('%LP' + p + '*%'); pol = p; } };
    const setNet = n => { if (n !== net) { body.push(n ? '%TO.N,' + n.replace(/[*%]/g, '_') + '*%' : '%TD*%'); net = n; } };
    const rotPts = (pts, r) => { const a = r * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), o = []; for (let i = 0; i < pts.length; i += 2) o.push(pts[i] * c - pts[i + 1] * s, pts[i] * s + pts[i + 1] * c); return o; };
    const holeTail = ap => (ap.hole > 0 ? '*1,0,' + num(ap.hole) + ',0,0' : '');
    // the aperture for a pad shape at an angle (counter-clockwise degrees)
    function padAperture(ap, rot, fn) {
      rot = norm360(rot);
      const q = Math.abs(rot % 90) < 1e-9 || Math.abs(rot % 90 - 90) < 1e-9, odd = q && Math.round(rot / 90) % 2 === 1;
      const hx = ap.hole > 0 ? 'X' + num(ap.hole) : '';
      switch (ap.s) {
        case 'c': return define('C,' + num(ap.d) + hx, fn);
        case 'r': case 'o':
          if (q) return define((ap.s === 'r' ? 'R,' : 'O,') + (odd ? num(ap.h) + 'X' + num(ap.w) : num(ap.w) + 'X' + num(ap.h)) + hx, fn);
          if (ap.s === 'r') return define(macro(['21,1,' + num(ap.w) + ',' + num(ap.h) + ',0,0,' + num(rot) + holeTail(ap)]), fn);
          {
            const long = ap.w >= ap.h, L = long ? ap.w : ap.h, S = long ? ap.h : ap.w, off = (L - S) / 2;
            const dx = long ? off : 0, dy = long ? 0 : off;
            return define(macro([(long ? '21,1,' + num(L - S) + ',' + num(S) : '21,1,' + num(S) + ',' + num(L - S)) + ',0,0,' + num(rot),
              '1,1,' + num(S) + ',' + num(dx) + ',' + num(dy) + ',' + num(rot), '1,1,' + num(S) + ',' + num(-dx) + ',' + num(-dy) + ',' + num(rot) + holeTail(ap)]), fn);
          }
        case 'p': return define('P,' + num(ap.d) + 'X' + ap.n + 'X' + num(norm360(ap.a + rot)) + hx, fn);
        case 'rr': {
          const x = ap.w / 2, y = ap.h / 2, r = Math.min(ap.r, x, y), lines = [];
          if (ap.h - 2 * r > EPS) lines.push('21,1,' + num(ap.w) + ',' + num(ap.h - 2 * r) + ',0,0,' + num(rot));
          if (ap.w - 2 * r > EPS) lines.push('21,1,' + num(ap.w - 2 * r) + ',' + num(ap.h) + ',0,0,' + num(rot));
          for (const [sx, sy] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) lines.push('1,1,' + num(2 * r) + ',' + num(sx * (x - r)) + ',' + num(sy * (y - r)) + ',' + num(rot));
          return define(macro(lines), fn);
        }
        case 'ch': case 'di': {
          const pts = shapePts(ap), n = pts.length / 2, f = [];
          for (let i = 0; i <= n; i++) f.push(num(pts[(i % n) * 2]), num(pts[(i % n) * 2 + 1]));
          return define(macro(['4,1,' + n + ',' + f.join(',') + ',' + num(rot)]), fn);
        }
      }
      return null;
    }
    // a region of one contour (lines and arcs)
    function contour(loop) {
      body.push('G36*', XY(loop[0].x0, loop[0].y0) + 'D02*');
      for (const p of loop) body.push(p.k === 'arc' ? (p.cw ? 'G02*' : 'G03*') + XY(p.x, p.y) + 'I' + (ci(p.cx) - ci(p.x0)) + 'J' + (ci(p.cy) - ci(p.y0)) + 'D01*' : 'G01*' + XY(p.x, p.y) + 'D01*');
      body.push('G37*');
      pos = null;
    }
    const stroke = (p, w, sq) => {
      use(define(sq ? 'R,' + num(w) + 'X' + num(w) : 'C,' + num(w)));
      const a = XY(p.x0, p.y0);
      if (pos !== a) body.push(a + 'D02*');
      body.push(p.k === 'arc' ? (p.cw ? 'G02*' : 'G03*') + XY(p.x, p.y) + 'I' + (ci(p.cx) - ci(p.x0)) + 'J' + (ci(p.cy) - ci(p.y0)) + 'D01*' : 'G01*' + XY(p.x, p.y) + 'D01*');
      pos = XY(p.x, p.y);
    };
    function add(o) {
      if (o.t === 'pad' && o.ap.s === 'g') { for (const q of expand(o)) add(q); return; }
      setPol(!!o.neg); setNet(o.net);
      if (o.t === 'pad') {
        const d = padAperture(o.ap, o.rot, o.fn);
        if (d === null) return;
        use(d); body.push(XY(o.x, o.y) + 'D03*'); pos = null;
      } else if (o.t === 'ln') {
        // a square-ended line off the axes: its rectangle as a region (a square aperture would sweep wider)
        if (o.sq && Math.abs(o.x - o.x0) > EPS && Math.abs(o.y - o.y0) > EPS) {
          const L = Math.hypot(o.x - o.x0, o.y - o.y0), ux = (o.x - o.x0) / L * o.w / 2, uy = (o.y - o.y0) / L * o.w / 2;
          contour(polyLoop([o.x0 - ux + uy, o.y0 - uy - ux, o.x + ux + uy, o.y + uy - ux, o.x + ux - uy, o.y + uy + ux, o.x0 - ux - uy, o.y0 - uy + ux]));
        } else stroke({ k: 'ln', x0: o.x0, y0: o.y0, x: o.x, y: o.y }, o.w, o.sq);
      } else if (o.t === 'arc') stroke({ k: 'arc', x0: o.x0, y0: o.y0, x: o.x, y: o.y, cx: o.cx, cy: o.cy, cw: o.cw }, o.w, false);
      else if (o.t === 'surf') for (const I of o.islands) { const c = fracture(I); if (c.length) contour(c); }
    }
    function text(fn, note) {
      if (net) body.push('%TD*%');
      return ['G04 ' + note + ', written by CAMView*', '%TF.GenerationSoftware,CAMView,Convert,1*%', '%TF.CreationDate,' + nowIso() + '*%',
        '%TF.FileFunction,' + fn + '*%', '%TF.FilePolarity,Positive*%', '%FSLAX46Y46*%', '%MOMM*%', ...defs, '%LPD*%', 'G75*', 'G01*', ...body, 'M02*'].join('\n') + '\n';
    }
    return { add, text, stroke: (p, w) => { setPol(false); setNet(undefined); stroke(p, w, false); } };
  }
  const SIDE = { top: 'Top', bottom: 'Bot', inner: 'Inr' };
  const KICAD = { mask: 'Mask', paste: 'Paste', silk: 'Silkscreen' };
  // The board as a Gerber + Excellon set: [{ name, text }] (no folder), ready for route A.
  function toGerber(B, opts = {}) {
    const base = String(opts.name || B.name || 'board').replace(/[^\w.-]+/g, '_') || 'board';
    const out = [], n = B.copper || B.layers.filter(l => l.kind === 'copper').length;
    for (const L of B.layers) {
      const img = gerberImage();
      for (const o of L.objs) img.add(o);
      let fn, nm;
      if (L.kind === 'copper') {
        const side = L.side || 'top';
        fn = 'Copper,L' + L.order + ',' + SIDE[side];
        nm = side === 'top' ? 'F_Cu' : side === 'bottom' ? 'B_Cu' : 'In' + (L.order - 1) + '_Cu';
      } else {
        const s = L.side === 'bottom' ? 'Bot' : 'Top';
        fn = { mask: 'Soldermask', paste: 'Paste', silk: 'Legend' }[L.kind] + ',' + s;
        nm = (L.side === 'bottom' ? 'B_' : 'F_') + KICAD[L.kind];
      }
      let name = base + '-' + nm + '.gbr', i = 2;
      while (out.some(f => f.name === name)) name = base + '-' + nm + '-' + (i++) + '.gbr';
      out.push({ name, text: img.text(fn, 'Layer ' + L.name), layer: L });
    }
    // layers without a fabrication role (opts.keepAll on the reader): their own name, FileFunction Other
    for (const X of B.extra || []) {
      const img = gerberImage();
      for (const o of X.objs) img.add(o);
      const nm = String(X.name).replace(/[^\w.-]+/g, '_');
      let name = base + '-' + nm + '.gbr', i = 2;
      while (out.some(f => f.name === name)) name = base + '-' + nm + '-' + (i++) + '.gbr';
      out.push({ name, text: img.text('Other,' + String(X.name).replace(/[,*%]/g, ' '), 'Layer ' + X.name), layer: X });
    }
    // the manufacturer's notes, one board (route A copies them unchanged into board-docs/)
    for (const D of B.docs || []) {
      const img = gerberImage();
      for (const o of D.objs) img.add(o);
      const nm = String(D.name).replace(/\.doc$/i, '').replace(/[^\w.-]+/g, '_');
      let name = base + '-' + nm + '.gbr', i = 2;
      while (out.some(f => f.name === name)) name = base + '-' + nm + '-' + (i++) + '.gbr';
      out.push({ name, text: img.text('Other,Manufacturer information', 'Layer ' + D.name), layer: D });
    }
    // the profile
    if (B.profile && B.profile.length) {
      const img = gerberImage();
      for (const I of B.profile) for (const loop of [I.outer, ...I.holes]) for (const p of loop) img.stroke(p, 0.1);
      out.push({ name: base + '-Edge_Cuts.gbr', text: img.text('Profile,NP', 'Board profile') });
    }
    // drills: plated and non-plated, one file each
    for (const plated of [true, false]) {
      const items = [];
      for (const D of B.drills.filter(x => x.plated === plated)) {
        for (const h of D.holes) items.push({ t: 'circ', cx: h.x, cy: h.y, r: h.d / 2, w: 0, fill: true, drill: h.d });
        for (const s of D.slots) items.push({ t: 'poly', pts: [s.x0, s.y0, s.x, s.y], w: s.d, drill: s.d });
        for (const r of D.routs) items.push({ t: 'poly', pts: r.pts.slice(), w: r.d, drill: r.d });
      }
      if (!items.length) continue;
      const fn = plated ? 'Plated,1,' + Math.max(1, n) + ',PTH' : 'NonPlated,1,' + Math.max(1, n) + ',NPTH';
      const t = PE.writeExcellon(items, [{ m: [1, 0, 0, 1, 0, 0] }], { fn, plated }).text.replace('; Panel written by CAMView', '; Written by CAMView').replace('; #@! TF.Part,Array\n', '; #@! TF.Part,Single\n');
      out.push({ name: base + (plated ? '-PTH.drl' : '-NPTH.drl'), text: t });
    }
    return out;
  }

  // ---------- ODB++ out ----------
  // A features file of objects; symbols are named and user symbols collected in `user` (name -> features text).
  function odbFeaturesOf(objs, user, opts = {}) {
    const syms = [], symIx = {}, attrs = [], attrIx = {}, body = [];
    const symOf = name => { if (!(name in symIx)) { symIx[name] = syms.length; syms.push(name); } return symIx[name]; };
    const att = a => {
      const parts = [];
      for (const [k, v] of Object.entries(a || {})) { if (!(k in attrIx)) { attrIx[k] = attrs.length; attrs.push(k); } parts.push(v === true ? String(attrIx[k]) : attrIx[k] + '=' + v); }
      return parts.length ? ' ;' + parts.join(',') : '';
    };
    const symName = ap => {
      switch (ap.s) {
        case 'c': return ap.hole > 0 ? 'donut_r' + um(ap.d) + 'x' + um(ap.hole) : 'r' + um(ap.d);
        case 'r': if (!(ap.hole > 0)) return Math.abs(ap.w - ap.h) < EPS ? 's' + um(ap.w) : 'rect' + um(ap.w) + 'x' + um(ap.h); break;
        case 'o': if (!(ap.hole > 0)) return Math.abs(ap.w - ap.h) < EPS ? 'r' + um(ap.w) : 'oval' + um(ap.w) + 'x' + um(ap.h); break;
        case 'rr': return 'rect' + um(ap.w) + 'x' + um(ap.h) + 'xr' + um(ap.r);
        case 'ch': return 'rect' + um(ap.w) + 'x' + um(ap.h) + 'xc' + um(ap.c);
        case 'di': return 'di' + um(ap.w) + 'x' + um(ap.h);
      }
      // a user symbol (polygons, shapes with a hole, groups), named by its content: equal shapes share one
      if (user.byAp.has(ap)) return user.byAp.get(ap);
      const text = odbFeaturesOf(shapeObjs(ap), user);
      let name = user.byText.get(text);
      if (!name) { name = 'cv_sym_' + (user.byText.size + 1); user.byText.set(text, name); user.files.set(name, text); }
      user.byAp.set(ap, name);
      return name;
    };
    const P = o => (o.neg ? ' N' : ' P');
    const lineSym = o => (o.sq ? 's' : 'r') + um(o.w);
    let fi = 0;
    for (const o of objs) {
      const a = Object.assign({}, o.attrs);
      if (o.fn === 'ViaPad') a['.pad_usage'] = 1; else if (/^FiducialPad/.test(o.fn || '')) a['.pad_usage'] = 2;
      if (o.t === 'pad') {
        const cw = norm360(-o.rot);
        body.push('P ' + num(o.x) + ' ' + num(o.y) + ' ' + symOf(symName(o.ap)) + P(o) + ' 0 ' + (cw ? '8 ' + num(cw) : '0') + att(a));
      } else if (o.t === 'ln') body.push('L ' + num(o.x0) + ' ' + num(o.y0) + ' ' + num(o.x) + ' ' + num(o.y) + ' ' + symOf(lineSym(o)) + P(o) + ' 0' + att(a));
      else if (o.t === 'arc') body.push('A ' + num(o.x0) + ' ' + num(o.y0) + ' ' + num(o.x) + ' ' + num(o.y) + ' ' + num(o.cx) + ' ' + num(o.cy) + ' ' + symOf('r' + um(o.w)) + P(o) + ' 0 ' + (o.cw ? 'Y' : 'N') + att(a));
      else if (o.t === 'surf') {
        body.push('S' + P(o) + ' 0' + att(a));
        for (const I of o.islands) for (const [loop, hole] of [[I.outer, false], ...I.holes.map(h => [h, true])]) {
          if (!loop.length) continue;
          // islands clockwise, holes counter-clockwise (as KiCad writes them)
          const ccw = PM.area(loop) > 0, Lp = ccw === hole ? loop : loop.slice().reverse().map(PM.reverse);
          body.push('OB ' + num(Lp[0].x0) + ' ' + num(Lp[0].y0) + (hole ? ' H' : ' I'));
          for (const p of Lp) body.push(p.k === 'arc' ? 'OC ' + num(p.x) + ' ' + num(p.y) + ' ' + num(p.cx) + ' ' + num(p.cy) + (p.cw ? ' Y' : ' N') : 'OS ' + num(p.x) + ' ' + num(p.y));
          body.push('OE');
        }
        body.push('SE');
      } else continue;
      if (opts.index) opts.index.push(o);
      fi++;
    }
    return ['UNITS=MM', '#', '#Num Features', '#', 'F ' + fi, '', '#', '#Feature symbol names', '#', ...syms.map((s, i) => '$' + i + ' ' + s),
      '', '#', '#Feature attribute names', '#', ...attrs.map((s, i) => '@' + i + ' ' + s), '', '#', '#Feature attribute text strings', '#',
      '#', '#Layer features', '#', ...body].join('\n') + '\n';
  }
  const block = (kind, o) => kind + ' {\n' + Object.entries(o).map(([k, v]) => '    ' + k + '=' + v).join('\n') + '\n}\n';
  // fonts/standard from the plotter font the panel texts use (the job must carry a font).
  function odbFont() {
    const out = ['XSIZE 0.302000', 'YSIZE 0.302000', 'OFFSET 0.000000', ''];
    const k = 0.3 / 6;
    for (const [ch, g] of Object.entries(Panel.GLYPH)) {
      // ODB++ fonts are plain ASCII: non-ASCII glyphs (·, °, Ø) stay client-side.
      if (ch === ' ' || ch.charCodeAt(0) > 126) continue;
      out.push('CHAR ' + ch);
      for (const l of g) for (let i = 2; i < l.length; i += 2) out.push('LINE ' + [l[i - 2], l[i - 1], l[i], l[i + 1]].map(v => (v * k).toFixed(6)).join(' ') + ' P R 0.012000');
      out.push('ECHAR');
    }
    return out.join('\n') + '\n';
  }
  // The board as an ODB++ job: Map(lower-case path -> text) under `<name>/`, ready for route B.
  function toOdb(B, opts = {}) {
    const job = (String(opts.name || B.name || 'board').replace(/[^\w.-]+/g, '_') || 'board').toLowerCase();
    const files = new Map(), put = (p, t) => files.set(job + '/' + p, t);
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/^(\d{8})T(\d{6}).*$/, '$1.$2');
    put('misc/info', ['JOB_NAME=' + job, 'UNITS=MM', 'ODB_VERSION_MAJOR=8', 'ODB_VERSION_MINOR=1', 'ODB_SOURCE=CAMView', 'CREATION_DATE=' + stamp, 'SAVE_DATE=' + stamp, 'SAVE_APP=CAMView Convert', 'SAVE_USER=', 'MAX_UID=0'].join('\n') + '\n');
    put('fonts/standard', odbFont());
    // layers in stack order: top silk, paste, mask, copper…, bottom mask, paste, silk, drills
    const names = new Set(), uniq = n => { let c = n, i = 2; while (names.has(c)) c = n + '_' + (i++); names.add(c); return c; };
    const cu = B.layers.filter(l => l.kind === 'copper').sort((a, b) => a.order - b.order);
    const others = side => ['silk', 'paste', 'mask'].flatMap(k => B.layers.filter(l => l.kind === k && (l.side || 'top') === side));
    const stack = [...others('top'), ...cu, ...others('bottom').reverse()];
    const rowsOut = [];
    const cuName = l => (l.side === 'top' ? 'top' : l.side === 'bottom' ? 'bottom' : 'in' + (l.order - 1));
    const TYPE = { copper: 'SIGNAL', mask: 'SOLDER_MASK', paste: 'SOLDER_PASTE', silk: 'SILK_SCREEN' };
    const layerOut = [];
    for (const l of stack) {
      const name = uniq(l.kind === 'copper' ? cuName(l) : (l.side === 'bottom' ? 'bottom_' : 'top_') + l.kind);
      layerOut.push({ l, name, type: TYPE[l.kind] });
    }
    const topCu = layerOut.find(x => x.l === cu[0]), botCu = layerOut.find(x => x.l === cu[cu.length - 1]);
    const drills = [];
    for (const plated of [true, false]) {
      const list = B.drills.filter(x => x.plated === plated);
      if (list.some(x => x.holes.length || x.slots.length || x.routs.length)) drills.push({ plated, list, name: uniq(plated ? 'drill_plated' : 'drill_npth') });
    }
    let row = 0;
    const matrix = [block('STEP', { COL: 1, NAME: 'PCB' })];
    for (const x of layerOut) matrix.push(block('LAYER', { ROW: ++row, CONTEXT: 'BOARD', TYPE: x.type, NAME: x.name.toUpperCase(), OLD_NAME: '', POLARITY: 'POSITIVE', COLOR: 0 }));
    const docs = (B.docs || []).concat(B.extra || []).map(D => ({ D, name: uniq(String(D.name).toLowerCase().replace(/[^a-z0-9_.+-]+/g, '_')) }));
    for (const d of drills) matrix.push(block('LAYER', { ROW: ++row, CONTEXT: 'BOARD', TYPE: 'DRILL', NAME: d.name.toUpperCase(), OLD_NAME: '', POLARITY: 'POSITIVE', START_NAME: topCu ? topCu.name.toUpperCase() : '', END_NAME: botCu ? botCu.name.toUpperCase() : '', COLOR: 0 }));
    for (const x of docs) matrix.push(block('LAYER', { ROW: ++row, CONTEXT: 'MISC', TYPE: 'DOCUMENT', NAME: x.name.toUpperCase(), OLD_NAME: '', POLARITY: 'POSITIVE', COLOR: 0 }));
    put('matrix/matrix', matrix.join('\n'));
    const sp = 'steps/pcb/';
    put(sp + 'stephdr', ['UNITS=MM', 'X_DATUM=0', 'Y_DATUM=0', 'X_ORIGIN=0', 'Y_ORIGIN=0', 'TOP_ACTIVE=0', 'BOTTOM_ACTIVE=0', 'RIGHT_ACTIVE=0', 'LEFT_ACTIVE=0', 'AFFECTING_BOM=', 'AFFECTING_BOM_CHANGED=0'].join('\n') + '\n');
    const user = { byAp: new WeakMap(), byText: new Map(), files: new Map() };
    put(sp + 'profile', odbFeaturesOf(B.profile && B.profile.length ? [{ t: 'surf', islands: B.profile, neg: false }] : [], user));
    const netFeats = []; // [layer name, feature index, net]
    for (const x of layerOut) {
      const index = [];
      put(sp + 'layers/' + x.name + '/features', odbFeaturesOf(x.l.objs, user, { index }));
      if (x.l.kind === 'copper') index.forEach((o, i) => { if (o.net) netFeats.push([x.name, i, o.net]); });
    }
    for (const x of docs) put(sp + 'layers/' + x.name + '/features', odbFeaturesOf(x.D.objs, user));
    for (const d of drills) {
      const objs = [], tools = new Map();
      const tool = dia => { const k = Math.round(dia * 1000) / 1000; if (!tools.has(k)) tools.set(k, tools.size + 1); };
      for (const D of d.list) {
        const a = { '.drill': d.plated ? 0 : 1 };
        for (const h of D.holes) { tool(h.d); objs.push({ t: 'pad', x: h.x, y: h.y, ap: { s: 'c', d: h.d }, rot: 0, net: h.net, attrs: a }); }
        for (const s of D.slots) { tool(s.d); objs.push({ t: 'ln', x0: s.x0, y0: s.y0, x: s.x, y: s.y, w: s.d, attrs: a }); }
        for (const r of D.routs) { tool(r.d); for (let i = 2; i < r.pts.length; i += 2) objs.push({ t: 'ln', x0: r.pts[i - 2], y0: r.pts[i - 1], x: r.pts[i], y: r.pts[i + 1], w: r.d, attrs: a }); }
      }
      const index = [];
      put(sp + 'layers/' + d.name + '/features', odbFeaturesOf(objs, user, { index }));
      index.forEach((o, i) => { if (o.net) netFeats.push([d.name, i, o.net]); });
      put(sp + 'layers/' + d.name + '/tools', ['UNITS=MM', 'THICKNESS=0', 'USER_PARAMS=', ...[...tools.keys()].map((dia, i) => block('TOOLS', { NUM: i + 1, TYPE: d.plated ? 'PLATED' : 'NON_PLATED', TYPE2: 'STANDARD', MIN_TOL: 0, MAX_TOL: 0, BIT: '', FINISH_SIZE: num(dia * 1000), DRILL_SIZE: num(dia * 1000) }))].join('\n'));
    }
    for (const [name, text] of user.files) put('symbols/' + name + '/features', text);
    // nets: one trace subnet per net, its features linked by FID
    if (netFeats.length) {
      const lyr = [...new Set(netFeats.map(f => f[0]))], li = new Map(lyr.map((n, i) => [n, i])), byNet = new Map();
      for (const [l, i, n] of netFeats) { if (!byNet.has(n)) byNet.set(n, []); byNet.get(n).push([l, i]); }
      const holeLayers = new Set(drills.map(d => d.name));
      const eda = ['HDR CAMView', 'UNITS=MM', 'LYR ' + lyr.join(' '), '', '#', '#Feature attribute names', '#', '', '#', '#Feature attribute text strings', '#'];
      let k = 0;
      for (const [n, list] of byNet) {
        eda.push('#NET ' + (k++), 'NET ' + n.replace(/\s+/g, '_'), 'SNT TRC');
        for (const [l, i] of list) eda.push('FID ' + (holeLayers.has(l) ? 'H' : 'C') + ' ' + li.get(l) + ' ' + i);
      }
      put(sp + 'eda/data', eda.join('\n') + '\n');
    }
    return { files, job, step: 'pcb', layers: layerOut.map(x => x.name), drills: drills.map(d => d.name) };
  }

  return { fracture, odbFont, toGerber, toOdb, gerberImage, odbFeaturesOf };
});
