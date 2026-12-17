/* CAMView — panel export, route A: Gerber in, Gerber out.
 *
 * The source files are not redrawn. Each Gerber file is read once into a
 * normalised command list (mm, absolute coordinates, multi-quadrant arcs,
 * step-and-repeat expanded) and written again once per copy, with the
 * coordinates, arc centres and apertures of that copy turned and moved.
 * Excellon files are written from their parsed hits, slots and routes. The
 * panel's own features (fiducials, tooling holes, rail texts, the panel edge,
 * the V-scores) are added by the same writers. See docs/panelize-plan.md §5.1.
 *
 * Pure data in / data out: no DOM. Loaded as a classic script
 * (window.PanelExport) and via require() in the Node tests.
 */
(function (root, factory) {
  const req = n => (typeof require === 'function' ? require(n) : null);
  const api = factory(
    root.Gerber || req('./gerber.js'),
    root.Panel || req('./panel.js'),
    root.PanelProfiles || req('./panel-profiles.js'),
    root.PanelMill || req('./panel-mill.js'),
    root.PanelExportRead || req('./panel-export-read.js'),
    root.PanelExportWrite || req('./panel-export-write.js'),
    root.PanelExportPack || req('./panel-export-pack.js'),
    root.PanelExportOdb || req('./panel-export-odb.js'),
    root.PanelPdf || req('./panel-pdf.js')
  );
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PanelExport = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (G, Panel, PP, PM, PanelExportRead, PanelExportWrite, PanelExportPack, PanelExportOdb, PanelPdf) {
  'use strict';
  const {
    ci, circleSummary, circleToolText, drilledOps, macroBody, nowIso, opInHole, readGerber, regionOnCircle,
    tagAttr, turned
  } = PanelExportRead;
  const {
    addAssembly, assemblyXY, mixedBoardsNote, drawingSvg, edgeLoops, gerberFile, millBits, millContourOf, millFn, millSummary,
    primLines, rectPoly, routSlots, routSummary, slotLines, VCUT_W, vcutLines, writeExcellon, writeGerber, writeMill, writeVcut
  } = PanelExportWrite;
  const { crc32, gzip, tar, tgz, zip } = PanelExportPack;
  // points [[x, y]] with the repeats (within 1 µm) left out
  const uniqPts = pts => pts.filter((p, i) => pts.findIndex(q => Math.abs(q[0] - p[0]) < 1e-3 && Math.abs(q[1] - p[1]) < 1e-3) === i);
  const {
    exportOdb, odbDocRole, odbFeatures, odbLoops, odbMatrix, odbStepHeader, profileWithoutCircles
  } = PanelExportOdb;

  // ---------- the package ----------
  const FN_DEFAULT = (kind, side, n, total) => kind === 'copper' ? 'Copper,L' + n + ',' + (side === 'top' ? 'Top' : side === 'bottom' ? 'Bot' : 'Inr')
    : kind === 'mask' ? 'Soldermask,' + (side === 'bottom' ? 'Bot' : 'Top') : kind === 'silk' ? 'Legend,' + (side === 'bottom' ? 'Bot' : 'Top')
      : kind === 'paste' ? 'Paste,' + (side === 'bottom' ? 'Bot' : 'Top') : kind === 'outline' ? 'Profile,NP' : null;
  const sideOf = (info, name) => info.side || (/(^|[\/_.-])b(ot|ottom)?[-_.]/.test(String(name).toLowerCase()) ? 'bottom' : 'top');

  // entries: the source files [{ name, text }]; P: Panel.layout(...) of the open board.
  // opts: { name (base name), source (for {source} texts), thickness, outName }
  // A documentation file or layer for the board's manufacturer (fab notes,
  // manufacturer info), by its name. KiCad's F.Fab/B.Fab are assembly layers.
  const isMfrInfo = name => /manufactur|fabricat|fab[-_ .]?notes?(?![a-z])/i.test(String(name || '').split('/').pop());

  // Returns { files: [{ name, data }], report: { written: [...], skipped: [...], notes: [...], dropped } }.
  function exportGerber(entries, P, opts = {}) {
    const mill = P.settings.method === 'milling';
    if (mill && !P.mill) throw new Error('The milled panel has no tabs computed.');
    const base = String(opts.name || 'board').replace(/[^\w.-]+/g, '_') || 'board';
    const dir = base + '-panel/';
    const report = { written: [], skipped: (opts.skipped || []).slice(), notes: (opts.notes || []).slice(), dropped: {} };
    const files = [], used = new Set();
    // opts.outName(source name): the name the user chose for that file in the export window
    const fileName = n => { let b = (opts.outName && opts.outName(n)) || String(n).replace(/\\/g, '/').split('/').pop() || 'file'; let c = b, i = 2; while (used.has(c.toLowerCase())) c = b.replace(/(\.[^.]*)?$/, '-' + (i++) + '$1'); used.add(c.toLowerCase()); return c; };
    const sb = opts.mixed ? [0, 0, P.w, P.h] : P.srcBB, tol = 1e-3;
    // off-board objects (a disclaimer below the board, a title block) stay out of the panel
    const onBoard = o => o.bb[2] >= sb[0] - tol && o.bb[0] <= sb[2] + tol && o.bb[3] >= sb[1] - tol && o.bb[1] <= sb[3] + tol;
    const scores = P.vscores.filter(s => !s.off);
    // nothing of a board past its cut line on the image layers (Panel.cutLoops): a rectangle
    // cut is crossed by what leaves the board's box; with a milled outline, by what is not inside it
    const cutLoops = opts.mixed ? [[sb[0], sb[1], sb[2], sb[1], sb[2], sb[3], sb[0], sb[3]]] : P.cut;
    const cutRect = !cutLoops || (cutLoops.length === 1 && cutLoops[0].length === 8 && cutLoops[0][0] === sb[0] && cutLoops[0][1] === sb[1] && cutLoops[0][4] === sb[2] && cutLoops[0][5] === sb[3]);
    let traps = null, inside = null;
    const cutP = () => Object.assign({}, P, { cut: cutLoops || [[sb[0], sb[1], sb[2], sb[1], sb[2], sb[3], sb[0], sb[3]]] });
    const clipFor = () => ({
      traps: traps || (traps = Panel.outsideCut(cutP())),
      inside: inside || (inside = Panel.insideCut(cutP())),
      loops: cutP().cut,
      always: !cutRect,
      crosses: b => b[0] < sb[0] - tol || b[1] < sb[1] - tol || b[2] > sb[2] + tol || b[3] > sb[3] + tol,
    });
    const cutNotes = [], uncutNotes = [];
    // classify like the viewer
    const jobMap = {};
    for (const e of entries) if (G.fileKind(e.name, e.text) === 'job') Object.assign(jobMap, G.parseJob(e.text).map);
    const src = [];
    // e.panel: the panel parts the export window switched away from their default for that file
    // ({ outline, fid, drill, text: bool }); all are in by default but the inner-copper fiducials
    const has = (s, part) => !(s.e.panel && s.e.panel[part] === false);
    const hasInner = (s, part) => !!(s.e.panel && s.e.panel[part] === true);
    for (const e of entries) {
      const kind = G.fileKind(e.name, e.text);
      if (kind === 'job') { report.skipped.push([e.name, 'job file: a new one is written for the panel']); continue; }
      if (kind === 'excellon') {
        // e.role: the role the export window's layer map gave the file
        const info = Object.assign(G.classifyFile(e.name, null, null), e.role && { plated: e.role.plated });
        const ex = G.parseExcellon(e.text, e.name, info.plated !== false);
        src.push({ e, kind: 'excellon', info, ex, plated: info.plated !== false });
      } else if (kind === 'gerber') {
        const R = readGerber(e.text), attrs = Object.assign({}, R.inner);
        for (const [k, v] of R.tf) attrs[k] = v;
        const b = String(e.name).replace(/\\/g, '/').split('/').pop().toLowerCase();
        let info = G.classifyFile(e.name, attrs, jobMap[b] || jobMap[String(e.name).replace(/\\/g, '/').toLowerCase()], e.text);
        if (info.kind === 'other' && Object.values(R.aps).some(a => /^profile/i.test(a.ta.AperFunction || ''))) info = Object.assign({}, info, { kind: 'outline' });
        if (e.role) info = Object.assign({}, info, e.role, { side: e.role.side || info.side });
        src.push({ e, kind: info.kind, info, R, attrs });
      } else report.skipped.push([e.name, 'not Gerber or Excellon']);
    }
    // outer copper sides, as buildDesign numbers them
    const copper = src.filter(s => s.kind === 'copper').sort((a, b) => (a.info.order || 0) - (b.info.order || 0) || String(a.e.name).localeCompare(String(b.e.name)));
    copper.forEach((s, i) => { s.side = copper.length === 1 ? (s.info.side || 'top') : i === 0 ? 'top' : i === copper.length - 1 ? 'bottom' : 'inner'; s.layer = i + 1; });
    for (const s of src) if (s.kind !== 'copper') s.side = sideOf(s.info, s.e.name);

    const K = P.marks, M = K.params;
    // a mixed panel's source is one board already in panel coordinates (panel-export-mixed.js)
    const copies = opts.mixed ? [{ m: [1, 0, 0, 1, 0, 0], rot: 0, idx: 0, tag: '' }]
      : P.boards.map((b, i) => Object.assign({}, b, { idx: i, tag: P.boards.length > 1 ? 'Board_' + (i + 1) + '-' : '' }));
    // copper balancing / thieving: the panel's own copper, by side
    const BAL = P.balance && P.balance.on && P.balance.features.length ? P.balance : null;
    const balOn = side => BAL ? BAL.features.filter(f => f.side === side) : [];
    // the same shapes with their solder-mask opening (0.05 mm to each side)
    const balMask = list => list.map(f => f.w != null ? Object.assign({}, f, { w: f.w + 0.1 })
      : f.shape === 'dot'
        ? Object.assign({}, f, { size: f.size + 0.1 })
        : Object.assign({}, f, { pts: growPts(f.pts, f.x, f.y, (f.size + 0.1) / f.size) }));
    const growPts = (p, x, y, q) => p.map((v, i) => (i % 2 ? y + (v - y) * q : x + (v - x) * q));
    const balExtra = (list, grow) => {
      const out = [];
      const dots = new Map();
      for (const f of list) if (f.w == null && f.shape === 'dot') { const d = Math.round((f.size + grow) * 1000) / 1000; (dots.get(d) || dots.set(d, []).get(d)).push([f.x, f.y]); }
      for (const [d, pts] of dots) out.push({ flash: { d, pts, fn: 'ComponentPad' } });
      const polys = list.filter(f => f.w == null && f.shape !== 'dot').map(f => grow ? growPts(f.pts, f.x, f.y, (f.size + grow) / f.size) : f.pts);
      if (polys.length) out.push({ regions: polys });
      // rib patterns: drawn lines as wide as the feature size
      const ribs = new Map();
      for (const f of list) if (f.w != null) { const d = Math.round((f.w + grow) * 1000) / 1000; (ribs.get(d) || ribs.set(d, []).get(d)).push(f.pts); }
      for (const [d, lines] of ribs) out.push({ lines: { w: d, polys: lines, fn: 'ComponentPad' } });
      return out;
    };
    if (BAL) report.notes.push(`Copper balance: ${BAL.features.length} thieving feature${BAL.features.length === 1 ? '' : 's'} added on the copper (${BAL.counts.top} top, ${BAL.counts.bottom} bottom${BAL.counts.inner ? `, ${BAL.counts.inner} inner` : ''})${(P.settings.balance.zones || []).some(z => z.mask) ? ', with solder-mask openings' : ', covered by the solder mask'}: ${BAL.features.length ? BAL.features[0].shape : ''}s ${(BAL.zones || []).filter(z => z.count).map(z => `${z.size} mm on a ${z.pitchX} × ${z.pitchY} mm pitch` + (z.target ? ` (${z.target}% target, ${z.fill}% achieved)` : '')).join(', ')}; kept clear of every board edge, score line, slot, tab, fiducial and hole.`);
    // the fiducials of a side; inner copper: every fiducial position once
    const fidsOn = side => uniqPts(K.fids.filter(f => side === 'inner' || f.side === side).map(f => [f.x, f.y]));
    const plated = M.tool.plated, tools = K.tools.map(t => ({ x: t.x, y: t.y, d: M.tool.d }));
    // the board's exact round cut-outs and edge half-holes that are drilled
    // instead of routed; each diameter is its own tool
    const circleTools = P.circleTools || [], circleHoles = P.holes || [];
    const edgeHoles = P.edgeHoles || [], edgeHits = P.edgeHits || [];
    const edgeHitCopy = new Map();
    for (const h of edgeHits) { if (!edgeHitCopy.has(h.copy)) edgeHitCopy.set(h.copy, new Set()); edgeHitCopy.get(h.copy).add(h.edge); }
    const holesOn = grow => circleTools.filter(t => t.plated).map(t => ({
      d: t.d + grow, pts: circleHoles.filter(h => h.plated && Math.abs(h.d - t.d) < 1e-9).map(h => [h.x, h.y]),
    })).filter(e => e.pts.length);
    const ring = 0.3, maskGrow = 0.05;
    const jobFiles = [];
    let profileDone = false, outlineName = null;
    const edgeOff = []; // the layers the panel edge was switched off for
    // milled: the routed contour from the outline's true lines and arcs; the
    // outline objects that make up the board's edge are replaced by it
    let millOut = null, edgeOps = new Set(), boardLoops = [], edgeUsed = new Set();
    const os = src.find(s => s.kind === 'outline');
    if (os) {
      const prims = [];
      let inReg = false;
      for (const o of os.R.ops) { if (o.k === 'rs') inReg = true; else if (o.k === 're') inReg = false; else if (!inReg && (o.k === 'ln' || o.k === 'arc')) prims.push(Object.assign({}, o, { src: o })); }
      const E = edgeLoops(prims, P.srcBB);
      boardLoops = E.loops; edgeUsed = E.used;
    }
    // an outline stroke that is no part of the board edge (an open line, such as a connector
    // overhang drawn there) and reaches more than 0.05 mm past the cut line: it would be routed
    // through the rails or the copy beside it, so the panel leaves it out
    const pastCut = (x, y) => {
      const t = 0.05, L = cutP().cut;
      if (cutRect) return x < sb[0] - t || x > sb[2] + t || y < sb[1] - t || y > sb[3] + t;
      let c = false, d = Infinity;
      for (const pl of L) for (let i = 0, n = pl.length >> 1; i < n; i++) {
        const j = (i + 1) % n, x0 = pl[2 * i], y0 = pl[2 * i + 1], x1 = pl[2 * j], y1 = pl[2 * j + 1];
        if ((y0 > y) !== (y1 > y) && x < x0 + (x1 - x0) * (y - y0) / (y1 - y0)) c = !c;
        const dx = x1 - x0, dy = y1 - y0, u = Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy || 1)));
        d = Math.min(d, Math.hypot(x - x0 - u * dx, y - y0 - u * dy));
      }
      return !c && d > t;
    };
    const strayPast = o => {
      if (o.k !== 'draw' || edgeUsed.has(o.op)) return false;
      const q = o.op, pts = [[q.x0, q.y0], [q.x, q.y]];
      if (q.k === 'arc') {
        const r = Math.hypot(q.x0 - q.cx, q.y0 - q.cy), a0 = Math.atan2(q.y0 - q.cy, q.x0 - q.cx);
        let sw = Math.atan2(q.y - q.cy, q.x - q.cx) - a0;
        if (q.cw) { while (sw >= -1e-9) sw -= 2 * Math.PI; } else { while (sw <= 1e-9) sw += 2 * Math.PI; }
        for (let i = 1; i < 32; i++) pts.push([q.cx + r * Math.cos(a0 + sw * i / 32), q.cy + r * Math.sin(a0 + sw * i / 32)]);
      } else pts.push([(q.x0 + q.x) / 2, (q.y0 + q.y) / 2]);
      return pts.some(p => pastCut(p[0], p[1]));
    };
    let strayOut = 0;
    if (mill) {
      let loops = [];
      if (opts.mixed && P.mill && P.mill.contour) {
        // the layout already built the routed contour of the mixed panel
        millOut = { C: P.mill.contour, list: [].concat(...P.mill.contour.loops, ...P.mill.contour.open) };
      } else if (os) {
        const prims = [];
        let inReg = false;
        for (const o of os.R.ops) { if (o.k === 'rs') inReg = true; else if (o.k === 're') inReg = false; else if (!inReg && (o.k === 'ln' || o.k === 'arc')) prims.push(Object.assign({}, o, { src: o })); }
        const E = edgeLoops(prims, P.srcBB);
        loops = E.loops; edgeOps = E.used;
        // round cut-outs that are drilled are no part of the routed contour
        const before = loops.length;
        loops = loops.filter(l => !Panel.loopDrilled(P, l));
        if (loops.length < before) report.notes.push((before - loops.length) + ' round cut-out loop(s) per copy are drilled, not routed, and are left out of the routed contour.');

        if (E.bridges.length) report.notes.push('The board outline has ' + E.bridges.length + ' gap(s), largest ' + (Math.round(Math.max(...E.bridges) * 100) / 100) + ' mm: the routed contour closes them with straight lines.');
      }
      if (!millOut) {
        if (!loops.length) { loops = [PM.rectPrims(P.srcBB)]; report.notes.push('No closed board outline in the outline file: the routed contour follows the board\'s bounding box.'); }
        millOut = millContourOf(P, loops);
      }
      if (millOut.C.open.length) report.notes.push('The routed contour has ' + millOut.C.open.length + ' open piece(s): check the board outline for gaps.');
    }
    for (const s of src) {
      if (s.kind === 'excellon') continue;
      const nm = fileName(s.e.name);
      if (s.kind === 'other' && (isMfrInfo(s.e.name) || s.info.doc)) {
        // the manufacturer's notes for one board: the source file, unchanged, beside the panel layers
        const dn = 'board-docs/' + nm;
        files.push({ name: dir + dn, data: s.e.text });
        report.written.push([dn, 'manufacturer information for one board, in its own coordinates (not a panel layer)']);
        used.delete(nm.toLowerCase()); continue;
      }
      // a drawing layer (assembly, custom) is a panel layer when the export window gave it a panel
      // part (edge, V-scores, router slots); otherwise it stays out, as before
      const drawn = ['assembly', 'other'].includes(s.kind) && s.e.panel && ['outline', 'vcut', 'mill'].some(p => s.e.panel[p] === true);
      if (!drawn && !['copper', 'mask', 'silk', 'paste', 'outline', 'drill'].includes(s.kind)) { report.skipped.push([s.e.name, (s.kind === 'other' ? 'documentation' : s.kind) + ' layer: not part of a fabrication panel']); used.delete(nm.toLowerCase()); continue; }
      const extra = [], tf = {};
      if (!s.attrs.FileFunction) { const fn = FN_DEFAULT(s.kind, s.side, s.layer, copper.length); if (fn) tf.FileFunction = fn; }
      let keep = (o, c) => onBoard(o, c);
      // the panel edge on every layer, so each one shows the panel it belongs to
      if (['copper', 'mask', 'silk', 'paste'].includes(s.kind) && !has(s, 'outline')) edgeOff.push(nm);
      if (['copper', 'mask', 'silk', 'paste'].includes(s.kind) && has(s, 'outline')) extra.push({ lines: { w: 0.1, polys: [rectPoly(P.w, P.h)], fn: 'Profile' } });
      if (s.kind === 'copper' && (s.side === 'top' || s.side === 'bottom')) {
        if (has(s, 'fid')) extra.push({ flash: { d: M.fid.d, pts: fidsOn(s.side), fn: 'FiducialPad,Panel' } });
        if (has(s, 'drill')) {
          if (plated && tools.length) extra.push({ flash: { d: M.tool.d + 2 * ring, pts: tools.map(t => [t.x, t.y]), fn: 'ComponentPad' } });
          for (const e of holesOn(2 * ring)) extra.push({ flash: { d: e.d, pts: e.pts, fn: 'ComponentPad' } });
        }
        if (has(s, 'balance')) extra.push(...balExtra(balOn(s.side), 0));
      } else if (s.kind === 'copper' && s.side === 'inner') {
        if (hasInner(s, 'fid') && K.fids.length) extra.push({ flash: { d: M.fid.d, pts: fidsOn('inner'), fn: 'FiducialPad,Panel' } });
        if (has(s, 'balance')) extra.push(...balExtra(balOn('inner'), 0));
      } else if (s.kind === 'mask') {
        if (has(s, 'fid')) extra.push({ flash: { d: M.fid.mask, pts: fidsOn(s.side), fn: 'FiducialPad,Panel' } });
        if (has(s, 'bmask')) extra.push(...balExtra(balMask(balOn(s.side).filter(f => f.mask)), 0));
        if (has(s, 'drill')) {
          if (plated && tools.length) extra.push({ flash: { d: M.tool.d + 2 * ring + 2 * maskGrow, pts: tools.map(t => [t.x, t.y]) } });
          for (const e of holesOn(2 * ring + 2 * maskGrow)) extra.push({ flash: { d: e.d, pts: e.pts } });
        }
      } else if (drawn) {
        if (s.e.panel.outline === true) extra.push({ lines: { w: 0.1, polys: [rectPoly(P.w, P.h)], fn: 'Profile' } });
        if (s.e.panel.vcut === true && scores.length) extra.push({ lines: { w: VCUT_W, polys: vcutLines(P) } });
        if (s.e.panel.mill === true && !mill) for (const b of slotLines(P)) extra.push({ lines: { w: b.bit, polys: b.polys } });
      } else if (s.kind === 'silk' && has(s, 'text')) {
        const polys = [];
        let w = 0;
        for (const t of K.texts) if (!t.missing && (t.side || 'top') === s.side) { const st = Panel.textStrokes(t, P, opts.source); polys.push(...st.lines); w = Math.max(w, st.w); }
        if (polys.length) extra.push({ lines: { w, polys } });
      } else if (s.kind === 'outline') {
        // the drilled round cut-outs and edge half-holes leave the outline: the drill file makes them
        const cOps = drilledOps(s.R, P.circles || []);
        // per edge hole, the outline arcs that draw its notch, and the copies
        // where the drill (so not the router) makes it
        const edgeArcOps = edgeHoles.map(e => {
          const set = new Set();
          for (const o of s.R.ops) if ((o.k === 'ln' || o.k === 'arc') && opInHole(o, e)) set.add(o);
          return set;
        });
        const edgeDropByCopy = new Map();
        for (const h of edgeHits) {
          if (!edgeDropByCopy.has(h.copy)) edgeDropByCopy.set(h.copy, new Set());
          for (const o of edgeArcOps[h.edge]) edgeDropByCopy.get(h.copy).add(o);
        }
        // the panel outline switched off for this file: it holds the board outlines only, and the
        // panel edge (or routed contour) goes into a profile file of its own
        const own = has(s, 'outline');
        if (mill && !own) {
          keep = o => !(o.k === 'region' && regionOnCircle(o.op, P.circles)) && !(o.k === 'draw' && cOps.has(o.op)) && !strayPast(o);
        } else if (mill) {
          keep = o => !(o.k === 'region' && regionOnCircle(o.op, P.circles)) && !(o.k === 'draw' && (edgeOps.has(o.op) || cOps.has(o.op))) && !strayPast(o);
          extra.push({ prims: { w: 0.1, list: millOut.list, fn: 'Profile' } });
        } else {
          // just the outlines: every board's full outline (also where a score
          // cuts it) and the panel edge; V-scores and router slots have their own files
          keep = (o, c) => !(o.k === 'region' && regionOnCircle(o.op, P.circles))
            && !(o.k === 'draw' && (cOps.has(o.op) || (edgeDropByCopy.get(c.idx) && edgeDropByCopy.get(c.idx).has(o.op)))) && !strayPast(o);
          if (own) extra.push({ lines: { w: 0.1, polys: [rectPoly(P.w, P.h)], fn: 'Profile' } });
        }
        // a straight chord on the board edge replaces each drilled notch; the
        // drill then takes the half-disc out of the board (and the rail)
        if (!mill && edgeHits.length) {
          const chords = [], cseen = new Set();
          for (const h of edgeHits) {
            const e = edgeHoles[h.edge], m = P.boards[h.copy].m;
            const a = Panel.apply(m, e.from[0], e.from[1]), b = Panel.apply(m, e.to[0], e.to[1]);
            const key = [Math.round(a[0] * 100), Math.round(a[1] * 100), Math.round(b[0] * 100), Math.round(b[1] * 100)].join(',');
            if (cseen.has(key)) continue;
            cseen.add(key); chords.push([a[0], a[1], b[0], b[1]]);
          }
          extra.push({ lines: { w: 0.1, polys: chords, fn: 'Profile' } });
        }
        const edgeDropped = edgeHits.reduce((n, h) => n + (edgeArcOps[h.edge] ? edgeArcOps[h.edge].size : 0), 0);
        { let reg = false; strayOut = 0; for (const o of s.R.ops) { if (o.k === 'rs') reg = true; else if (o.k === 're') reg = false; else if (!reg && (o.k === 'ln' || o.k === 'arc') && strayPast({ k: 'draw', op: o })) strayOut++; } }
        if (strayOut) report.notes.push(nm + ': ' + strayOut + ' outline object(s) per copy are no part of the board edge (open lines, such as a connector overhang) and reach past the ' + (mill ? 'board edge' : 'V-score line') + ': left out, so they are not routed through the rails or the copy beside them.');
        if (cOps.size) report.notes.push(cOps.size + ' outline object(s) per copy are the board\'s round cut-outs: drilled with a new tool, not routed.');
        if (edgeDropped) report.notes.push(edgeDropped + ' outline arc(s) for ' + edgeHits.length + ' edge half-hole placement(s): drilled, with a straight chord on the outline.');
        s._circleOps = cOps.size;
        s._edgeOps = edgeDropped;
        s._contour = mill && own;
        if (own) { profileDone = true; outlineName = nm; } else report.notes.push(nm + ': the panel outline is switched off for this file, so the ' + (mill ? 'routed contour' : 'panel edge') + ' is in a profile file of its own.');
      }
      // every drawn layer is cut at the cut line, documentation (assembly, drill drawing) too
      const image = !['outline', 'drill', 'component'].includes(s.kind);
      const w = writeGerber(s.R, copies, { keep, tf, extra, source: s.e.name, clip: image ? clipFor() : null });
      if (w.crossed) cutNotes.push(nm + ' ' + w.crossed);
      if (w.unclipped) uncutNotes.push(nm + ' ' + w.unclipped / copies.length);
      files.push({ name: dir + nm, data: w.text });
      // the board-edge strokes a milled outline replaces by the contour (the
      // drilled circles are already in edgeOps there) are not "left out"
      const n = w.dropped.draw + w.dropped.flash + w.dropped.region
        - (s.kind === 'outline' ? (s._contour ? edgeOps.size : (s._circleOps || 0)) * copies.length : 0)
        - (s.kind === 'outline' ? (s._edgeOps || 0) : 0);
      if (n) report.dropped[nm] = n;
      for (const t of s.R.notes) report.notes.push(nm + ': ' + t);
      report.written.push([nm, s.kind + (s.side && s.kind !== 'outline' && s.kind !== 'drill' ? ' ' + s.side : '')]);
      jobFiles.push({ Path: nm, FileFunction: tf.FileFunction || s.attrs.FileFunction || FN_DEFAULT(s.kind, s.side, s.layer) || 'Other,Unknown', FilePolarity: s.attrs.FilePolarity || 'Positive' });
    }
    if (cutNotes.length) report.notes.push('Board objects that cross the ' + (mill ? 'routed edge' : 'V-score line') + ' are cut there, so nothing of a board reaches the rails, the gaps or the copy beside it (objects per copy: ' + cutNotes.join(', ') + ').');
    if (uncutNotes.length) report.notes.push('Some crossing objects have a shape that cannot be cut exactly (an aperture with a hole, a macro with clear parts): they are cut only at the rails and the gaps and may still reach into the copy beside them (' + uncutNotes.join(', ') + ').');
    if (!profileDone) {
      const nm = fileName(base + '-Profile.gbr');
      const body = mill ? primLines(millOut.list) : ['X0Y0D02*', 'X' + ci(P.w) + 'Y0D01*', 'X' + ci(P.w) + 'Y' + ci(P.h) + 'D01*', 'X0Y' + ci(P.h) + 'D01*', 'X0Y0D01*'];
      files.push({ name: dir + nm, data: gerberFile('Profile,NP', ['%TA.AperFunction,Profile*%%ADD10C,0.100000*%%TD*%', 'D10*', ...body], mill ? 'Routed panel contour' : 'Panel edge') });
      outlineName = nm;
      report.written.push([nm, mill ? 'routed panel contour' : 'panel edge']); jobFiles.push({ Path: nm, FileFunction: 'Profile,NP', FilePolarity: 'Positive' });
    }
    // drills: tooling holes go into the NPTH file (the PTH file when plated), mouse bites into the NPTH file
    const ex = src.filter(s => s.kind === 'excellon');
    const bites = mill ? P.mill.bites.map(b => ({ x: b.x, y: b.y, d: b.d })) : [];
    const cutHoles = pl => circleHoles.filter(h => !!h.plated === pl).map(h => ({ x: h.x, y: h.y, d: h.d }));
    const extraFor = pl => [...(pl === plated ? tools : []), ...(pl ? [] : bites), ...cutHoles(pl)];
    const whatFor = pl => [pl === plated && tools.length ? 'tooling holes' : '', !pl && bites.length ? 'mouse bites' : '', cutHoles(pl).length ? `${cutHoles(pl).length} round cut-out${cutHoles(pl).length === 1 ? '' : 's'} drilled (new tool${(P.circleTools || []).length === 1 ? '' : 's'})` : ''].filter(Boolean).join(' + ');
    // a drill file with the panel drills switched off gets none: they go into a file of their own
    const target = { true: ex.find(s => s.plated && has(s, 'drill')) || null, false: ex.find(s => !s.plated && has(s, 'drill')) || null };
    for (const s of ex) {
      const nm = fileName(s.e.name), fn = s.plated ? 'Plated,1,' + Math.max(1, copper.length) + ',PTH' : 'NonPlated,1,' + Math.max(1, copper.length) + ',NPTH';
      const mine = s === target[s.plated];
      const w = writeExcellon(s.ex.items, copies, { keep: onBoard, fn, plated: s.plated, extra: mine ? extraFor(s.plated) : [] });
      files.push({ name: dir + nm, data: w.text });
      if (w.dropped) report.dropped[nm] = w.dropped;
      report.written.push([nm, (s.plated ? 'plated' : 'non-plated') + ' drill' + (mine && whatFor(s.plated) ? ' + ' + whatFor(s.plated) : '')]);
      jobFiles.push({ Path: nm, FileFunction: fn, FilePolarity: 'Positive' });
    }
    // no design file of that plating: a file of the panel's own (opts.own.pth / .npth: the export
    // window's name; null: unticked there, not written)
    for (const pl of [true, false]) {
      const mine = opts.own && opts.own[pl ? 'pth' : 'npth'];
      if (target[pl] || !extraFor(pl).length || mine === null) continue;
      const nm = fileName((mine && mine.name) || base + (pl ? '-PTH.drl' : '-NPTH.drl')), fn = pl ? 'Plated,1,' + Math.max(1, copper.length) + ',PTH' : 'NonPlated,1,' + Math.max(1, copper.length) + ',NPTH';
      files.push({ name: dir + nm, data: writeExcellon([], [], { fn, plated: pl, extra: extraFor(pl) }).text });
      report.written.push([nm, whatFor(pl)]); jobFiles.push({ Path: nm, FileFunction: fn, FilePolarity: 'Positive' });
    }
    // V-scores
    // opts.own: the export window's V-score and router-slot files ({ name, outline }), null when not written
    const own = opts.own || {};
    let vcutName = null;
    if (scores.length && own.vcut !== null) {
      vcutName = fileName((own.vcut && own.vcut.name) || base + '-Vcut.gbr');
      files.push({ name: dir + vcutName, data: writeVcut(P, own.vcut || {}) });
      report.written.push([vcutName, 'V-score lines']); jobFiles.push({ Path: vcutName, FileFunction: 'Vcut', FilePolarity: 'Positive' });
    }
    // router slots (V-cut)
    if (scores.length && !vcutName) report.notes.push('The V-score file is switched off in the export window: the score lines are only where they were ticked' + (entries.some(e => e.panel && e.panel.vcut === true) ? '' : ' (nowhere)') + '.');
    if (routSlots(P).length && own.mill === null) report.notes.push('The router-slot file is switched off in the export window: the slots are only where they were ticked' + (entries.some(e => e.panel && e.panel.mill === true) ? '' : ' (nowhere)') + '.');
    let millName = null;
    if (routSlots(P).length && own.mill !== null) {
      millName = fileName((own.mill && own.mill.name) || base + '-Mill.gbr');
      files.push({ name: dir + millName, data: writeMill(P, copper.length, own.mill || {}) });
      report.written.push([millName, 'router slots (' + routSlots(P).length + ', bit' + (millBits(P).length > 1 ? 's ' : ' ') + millBits(P).map(b => Math.round(b * 100) / 100).join(' / ') + ' mm)']); jobFiles.push({ Path: millName, FileFunction: millFn(copper.length), FilePolarity: 'Positive' });
    }
    // job, drawing, settings, readme
    const prof = PP.byId(P.settings.profile), vc = P.vcut;
    const job = {
      Header: { GenerationSoftware: { Vendor: 'CAMView', Application: 'Panelize', Version: '1' }, CreationDate: nowIso() },
      GeneralSpecs: { ProjectId: { Name: base + '-panel', GUID: opts.guid || '00000000-0000-4000-8000-000000000000', Revision: 'panel' }, Size: { X: +P.w.toFixed(3), Y: +P.h.toFixed(3) }, LayerNumber: Math.max(1, copper.length), BoardThickness: vc.thickness },
      FilesAttributes: jobFiles,
    };
    files.push({ name: dir + fileName(base + '-panel.gbrjob'), data: JSON.stringify(job, null, 2) + '\n' });
    const f2 = v => (Math.round(v * 100) / 100).toString();
    const info = [prof.name + ' profile', f2(P.w) + ' × ' + f2(P.h) + ' mm, ' + P.boards.length + ' boards (' + (opts.mixed ? P.settings.members.length + ' designs, mixed' : P.settings.cols + ' × ' + P.settings.rows) + ')',
      ...(mill ? millSummary(P) : ['V-cut ' + vc.angle + '°, web ' + f2(vc.web) + ' mm, board ' + f2(vc.thickness) + ' mm', ...routSummary(P)]), ...circleSummary(P)];
    files.push({ name: dir + fileName(base + '-panel-drawing.svg'), data: drawingSvg(P, info) });
    const pdfName = fileName(base + '-panel-fab.pdf');
    report.written.push([pdfName, 'fabrication drawing (PDF, A3): one sheet per operation']);
    files.push({ name: dir + fileName(base + '-panel.json'), data: JSON.stringify({ camview: 'panel', version: 1, source: opts.source || '', settings: P.settings }, null, 2) + '\n' });
    const errs = P.findings.filter(f => f.level === 'error'), warns = P.findings.filter(f => f.level === 'warn');
    const rd = ['Panel fabrication files written by CAMView (camview.erhancm.com).', '',
      'Source: ' + (opts.source || base), ...(opts.preface ? [opts.preface] : []), ...info, '',
      'Files:', ...report.written.map(([n, r]) => '  ' + n + '  –  ' + r)];
    if (circleHoles.length) rd.push('', 'Round holes: ' + P.circles.length + ' exact circular cut-out' + (P.circles.length === 1 ? '' : 's') + ' and ' + (P.edgeHolesDrilled || 0) + ' semicircular edge half-hole' + ((P.edgeHolesDrilled || 0) === 1 ? '' : 's') + ' in the board outline were drilled: ' + circleToolText(P.circleTools) + '. Each diameter is a new tool in the ' + (circleHoles.some(h => h.plated) ? 'plated or non-plated' : 'non-plated') + ' drill file; the outline draws a straight chord where a notch was.');
    if (P.edgeHolesSkipped && P.edgeHolesSkipped.size) rd.push('', P.edgeHolesSkippedCount + ' edge half-hole' + (P.edgeHolesSkippedCount === 1 ? '' : 's') + ' on a section that is routed anyway ' + (P.edgeHolesSkippedCount === 1 ? 'was' : 'were') + ' skipped as a drill: no drill tool, no extra operation.');
    rd.push('', 'Fabrication drawing: ' + pdfName + ' (A3): the panel with each operation (V-scoring, routing or milling, drilling, fiducials) on its own sheet, with coordinate tables and the instructions for the manufacturer.');
    rd.push('', 'Every copper, soldermask, silkscreen and paste layer' + (edgeOff.length ? ' except ' + edgeOff.join(', ') : '') + ' also draws the panel edge (' + f2(P.w) + ' × ' + f2(P.h) + ' mm, 0.1 mm line).');
    if (vcutName) rd.push('', 'V-scores are in ' + vcutName + ' (Gerber FileFunction Vcut), drawn ' + VCUT_W + ' mm wide. The outline layer holds only the outlines: every board\'s full outline (also where a score line cuts it) and the panel edge.' + (/jlc/i.test(prof.id) ? ' JLCPCB: mention the V-cut file in the order remarks.' : ''));
    if (millName) rd.push('', 'Router slots are in ' + millName + ' (Gerber FileFunction NonPlated…Rout): where a board edge leaves the score lines (notches, rounded or chamfered corners, cut-outs), the cutter\'s centre line drawn with the bit in use (' + millBits(P).map(b => Math.round(b * 100) / 100).join(' / ') + ' mm; each slot carries the bit of its section and has its own aperture), so the drawn area is the material removed. The outline layer still shows the finished board edges.');
    if (mill) rd.push('', 'Milled panel: the outline layer holds the routed contour (boards, tabs and frame as one shape; the board edges as lines and arcs from the source, cut where a tab joins). Mouse-bite holes are in the non-plated drill file.');
    if (report.written.some(([n]) => n.startsWith('board-docs/'))) rd.push('', 'board-docs/ holds the manufacturer information of the source board, in the board\'s own coordinates: it applies to every board in the panel and is not part of the panel image.');
    if (report.skipped.length) rd.push('', 'Not included:', ...report.skipped.map(([n, r]) => '  ' + n + '  –  ' + r));
    const dk = Object.entries(report.dropped);
    if (dk.length) rd.push('', 'Objects outside the board left out of every copy:', ...dk.map(([n, c]) => '  ' + n + ': ' + c));
    if (errs.length || warns.length) rd.push('', 'Open findings of the panel checks:', ...errs.map(f => '  error: ' + f.text), ...warns.map(f => '  warning: ' + f.text));
    if (report.notes.length) rd.push('', 'Notes:', ...report.notes.map(n => '  ' + n));
    if (opts.mixed) { const mb = mixedBoardsNote(P, opts.designNames); if (mb) rd.push('', mb); }
    if (opts.parts && opts.parts.length) { const xy = fileName(base + '-panel-xy.csv'); addAssembly(files, report, rd, P, opts, dir + xy, xy); }
    files.push({ name: dir + 'README.txt', data: rd.join('\n') + '\n' });
    files.push({ name: dir + pdfName, data: PanelPdf.fabDrawing(P, { name: base, source: opts.source || base, format: 'Gerber', outline: boardLoops, layers: copper.length,
      files: [...report.written.filter(([n]) => n !== pdfName), [base + '-panel.gbrjob', 'Gerber job file'], [base + '-panel-drawing.svg', 'panel drawing (SVG)'], [base + '-panel.json', 'panel settings (CAMView)'], ['README.txt', 'read-me']], notes: report.notes.concat(opts.mixed ? [mixedBoardsNote(P, opts.designNames)].filter(Boolean) : []), designNames: opts.designNames, vcutFile: vcutName, millFile: millName, outlineFile: outlineName, date: opts.date }) });
    return { files, report, base };
  }

  return { writeMill, assemblyXY, odbLoops, primLines, edgeLoops, tagAttr, readGerber, writeGerber, writeExcellon, writeVcut, macroBody, turned, drawingSvg, zip, crc32, exportGerber, exportOdb, isMfrInfo, profileWithoutCircles, circleSummary, odbDocRole, odbMatrix, odbStepHeader, odbFeatures, tar, gzip, tgz };
});
