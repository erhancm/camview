/* CAMView — route B: ODB++ in, ODB++ out.
 *
 * Part of panel-export.js, split out by topic: panel-export.js re-exports the public API.
 * The job readers and board-step cut helpers live in panel-export-odb-read.js.
 * Loaded as a classic script (window.PanelExportOdb) and via require() in Node. */
(function (root, factory) {
  const req = n => (typeof require === 'function' ? require(n) : null);
  const api = factory(
    root.Panel || req('./panel.js'),
    root.PanelProfiles || req('./panel-profiles.js'),
    root.PanelMill || req('./panel-mill.js'),
    root.PanelExportRead || req('./panel-export-read.js'),
    root.PanelExportWrite || req('./panel-export-write.js'),
    root.PanelExportOdbRead || req('./panel-export-odb-read.js'),
    root.PanelPdf || req('./panel-pdf.js')
  );
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PanelExportOdb = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Panel, PP, PM, PanelExportRead, PanelExportWrite, PanelExportOdbRead, PanelPdf) {
  'use strict';
  const { MM, circleSummary, circleToolText, num } = PanelExportRead;
  const {
    addAssembly, bbInside, drawingSvg, mixedBoardsNote, millBits, millContourOf, millSummary, routSlots, routSummary
  } = PanelExportWrite;
  const {
    PAD_USAGE, DRILL_KIND, cutFeatures, odbBlock, odbDocRole, odbFeatures, odbLoops, odbMatrix,
    odbStepHeader, odbUnitsOf, profileWithoutCircles, renumberFids
  } = PanelExportOdbRead;

  // ---------- route B: ODB++ in, ODB++ out ----------
  // The source job is copied unchanged (its board step stays the child) and a
  // step `panel` is added: its stephdr places one STEP-REPEAT record per board
  // copy, its profile is the panel edge, and its own features carry the panel
  // marks. V-scores go on a new ROUT layer whose lines carry `.vcut`. See
  // docs/panelize-plan.md §5.2.
  // back to bytes: the viewer reads files with TextDecoder('latin1'), which is windows-1252 (0x80 -> U+20AC …)
  const CP1252 = (() => { const m = new Map(), d = new TextDecoder('latin1').decode(Uint8Array.from({ length: 256 }, (_, i) => i)); for (let i = 0; i < 256; i++) m.set(d.charCodeAt(i), i); return m; })();
  const latin1 = s => { const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); u[i] = c < 128 ? c : (CP1252.get(c) ?? c & 255); } return u; };

  function exportOdb(src, P, opts = {}) {
    const mill = P.settings.method === 'milling';
    if (mill && !P.mill) throw new Error('The milled panel has no tabs computed.');
    const base = String(opts.name || 'board').replace(/[^\w.-]+/g, '_') || 'board';
    const out = base.toLowerCase() + '-panel/';
    let root = null;
    for (const p of src.keys()) { const m = /^(.*?)matrix\/matrix$/.exec(p); if (m) { root = m[1]; break; } }
    if (root === null) throw new Error('No matrix/matrix found: not an ODB++ job.');
    const get = p => src.get(root + p);
    const report = { written: [], skipped: (opts.skipped || []).slice(), notes: (opts.notes || []).slice(), dropped: Object.assign({}, opts.dropped) };
    const mx = odbMatrix(get('matrix/matrix'));
    const info = odbStepHeader(get('misc/info'));
    // the board step: the one the viewer shows (a step with a profile, in matrix order)
    const stepDirs = new Set([...src.keys()].filter(p => p.startsWith(root + 'steps/')).map(p => p.slice(root.length + 6).split('/')[0]));
    const boardStep = (opts.step && mx.steps.find(s => String(s.NAME).toLowerCase() === String(opts.step).toLowerCase()))
      || mx.steps.find(s => stepDirs.has(String(s.NAME).toLowerCase()) && get('steps/' + String(s.NAME).toLowerCase() + '/profile') !== undefined) || mx.steps[0];
    if (!boardStep) throw new Error('The ODB++ job has no steps.');
    if (odbStepHeader(get('steps/' + boardStep.NAME.toLowerCase() + '/stephdr')).repeats.length) throw new Error('The ODB++ job is already a panel (step ' + boardStep.NAME + ' repeats other steps).');
    const names = new Set(mx.steps.map(s => String(s.NAME).toLowerCase()));
    let stepName = 'panel', i = 2;
    while (names.has(stepName)) stepName = 'panel' + (i++);
    const layerNames = new Set(mx.layers.map(l => String(l.NAME).toLowerCase()));
    const freeLayer = n => { let c = n, k = 2; while (layerNames.has(c)) c = n + '_' + (k++); layerNames.add(c); return c; };
    // Mixed panels: one child step per member design, repeated per member copy.
    // opts.memberSteps carries each design's own ODB++ job (PC.toOdb board).
    const childSteps = Array.isArray(opts.memberSteps) && opts.memberSteps.length ? (() => {
      let k = 1; const out = [];
      for (const m of opts.memberSteps) {
        let sn = 'board' + k++;
        while (names.has(sn)) sn = 'board' + k++;
        names.add(sn);
        const files = m.files, root2 = (() => { for (const p of files.keys()) { const q = /^(.*?)matrix\/matrix$/.exec(String(p)); if (q) return q[1]; } return null; })();
        if (root2 === null) throw new Error('A member design has no ODB++ matrix: not an ODB++ job.');
        const st = String(m.step || 'pcb').toLowerCase();
        const hdr = odbStepHeader(files.get(root2 + 'steps/' + st + '/stephdr'));
        const info2 = odbStepHeader(files.get(root2 + 'misc/info'));
        const k2 = odbUnitsOf(hdr, info2);
        out.push({ design: m.design, files, root: root2, step: st, stepName: sn, layers: new Set(), dropped: [], dx: (+hdr.X_DATUM || 0) * k2, dy: (+hdr.Y_DATUM || 0) * k2 });
      }
      return out;
    })() : null;
    const childByDesign = new Map((childSteps || []).map(c => [c.design, c]));

    // layer roles: copper by row (outer: top / bottom, the rest inner), mask/silk by their side of the copper
    const board = mx.layers.filter(l => l.CONTEXT === 'BOARD');
    const copper = board.filter(l => /^(SIGNAL|MIXED|POWER_GROUND)$/.test(l.TYPE));
    if (!copper.length) throw new Error('No copper layers in the ODB++ job.');
    const rows = copper.map(l => +l.ROW), first = Math.min(...rows), last = Math.max(...rows);
    const sideOfRow = l => (+l.ROW < first ? 'top' : +l.ROW > last ? 'bottom' : 'inner');
    const outer = { top: copper.find(l => +l.ROW === first), bottom: copper.length > 1 ? copper.find(l => +l.ROW === last) : null };
    const role = {}; // layer name (lower) -> [kind, side]
    for (const l of board) {
      const n = l.NAME.toLowerCase();
      if (l === outer.top) role[n] = ['copper', 'top'];
      else if (l === outer.bottom) role[n] = ['copper', 'bottom'];
      else if (copper.includes(l)) role[n] = ['copper', 'inner'];
      else if (l.TYPE === 'SOLDER_MASK') role[n] = ['mask', sideOfRow(l)];
      else if (l.TYPE === 'SILK_SCREEN') role[n] = ['silk', sideOfRow(l)];
    }
    // silkscreen/mask plots filed as documents: the panel marks go on them too
    const typed = new Set(Object.values(role).map(r => r[0] + r[1]));
    for (const l of mx.layers) { const r = odbDocRole(l); if (r && r[0] !== 'paste' && !typed.has(r[0] + r[1]) && !role[l.NAME.toLowerCase()]) role[l.NAME.toLowerCase()] = r; }
    // tooling holes: the first drill layer through the whole board, else a new one
    const through = board.filter(l => l.TYPE === 'DRILL' && (!l.START_NAME || !l.END_NAME || (l.START_NAME.toUpperCase() === outer.top.NAME.toUpperCase() && (!outer.bottom || l.END_NAME.toUpperCase() === outer.bottom.NAME.toUpperCase()))));
    const K = P.marks, M = K.params, plated = M.tool.plated, ring = 0.3, maskGrow = 0.05;
    // the board's exact round cut-outs: drilled with a new tool per diameter.
    // The child step's profile must stop drawing them, else the fab still routs
    // them; when that rewrite is not safe, they stay routed and no drill is added.
    const boardStepName = String(boardStep.NAME).toLowerCase();
    const boardK = odbUnitsOf(odbStepHeader(get('steps/' + boardStepName + '/stephdr')), info);
    const profRel = 'steps/' + boardStepName + '/profile';
    const profText = src.get(root + profRel);
    // the profile carries its own units (U MM / UNITS=MM), which can differ from the step's
    const profK = typeof profText === 'string'
      ? (/^\s*U(NITS)?\s*=?\s*MM\b/im.test(profText) ? 1 : /^\s*U(NITS)?\s*=?\s*INCH\b/im.test(profText) ? MM : boardK)
      : boardK;
    const globalEdges = P.edgeHolesGlobal || [], globalEdgeHits = P.edgeHitsGlobal || [];
    const stripped = typeof profText === 'string'
      ? profileWithoutCircles(profText, P.circles || [], profK, globalEdges)
      : { text: profText, removed: 0, failed: false, matched: [], edges: 0 };
    // only the circles actually taken out of the child profile are drilled:
    // anything left in it stays routed (failed rewrite included)
    const drillIdx = new Set();
    if (!stripped.failed) for (const q of stripped.matched || []) (P.circles || []).forEach((c, i) => {
      if (Math.abs(c.x - q.x) <= 0.05 && Math.abs(c.y - q.y) <= 0.05 && Math.abs(c.d - q.d) <= 0.05) drillIdx.add(i);
    });
    const fullHoles = (P.holes || []).filter(h => drillIdx.has(h.circle));
    const edgeHitsOut = stripped.failed || !stripped.edges ? [] : globalEdgeHits;
    const drillHoles = fullHoles.concat(edgeHitsOut);
    const circleTools = (P.circleTools || []).filter(t => drillHoles.some(h => Math.abs(h.d - t.d) < 1e-9));
    const newLayers = [];
    const bites = mill ? P.mill.bites : [];
    const needDrill = K.tools.length || bites.length || drillHoles.length;
    // opts.panel: the parts the export window switched away from their default per layer
    // ({ name: { fid, drill, text: bool } }; all are in by default but the inner-copper fiducials);
    // panel drills switched off on the through drill layers go into a drill layer of their own
    const has = (n, part) => !(opts.panel && opts.panel[n] && opts.panel[n][part] === false);
    const hasInner = (n, part) => !!(opts.panel && opts.panel[n] && opts.panel[n][part] === true);
    const drillTo = through.find(l => has(l.NAME.toLowerCase(), 'drill'));
    let drillLayer = needDrill ? (drillTo ? drillTo.NAME.toLowerCase() : null) : null;
    if (needDrill && !drillLayer) { drillLayer = freeLayer('drill_panel'); newLayers.push({ NAME: drillLayer.toUpperCase(), TYPE: 'DRILL', START_NAME: outer.top.NAME, END_NAME: (outer.bottom || outer.top).NAME }); }
    const scores = P.vscores.filter(s => !s.off);
    const vLayer = scores.length ? freeLayer('vscore') : null;
    if (vLayer) newLayers.push({ NAME: vLayer.toUpperCase(), TYPE: 'ROUT', START_NAME: outer.top.NAME, END_NAME: (outer.bottom || outer.top).NAME });
    const rSlots = routSlots(P), rLayer = rSlots.length ? freeLayer('mill') : null;
    if (rLayer) newLayers.push({ NAME: rLayer.toUpperCase(), TYPE: 'ROUT', START_NAME: outer.top.NAME, END_NAME: (outer.bottom || outer.top).NAME });

    // the panel step's own features, per layer
    const feats = {};
    const push = (n, f) => (feats[n] = feats[n] || []).push(f);
    // copper balancing / thieving: dots as round pads, the other patterns as
    // filled surfaces; the solder-mask openings are the same shapes, grown
    const BAL = P.balance && P.balance.on && P.balance.features.length ? P.balance : null;
    const balFeat = side => BAL ? BAL.features.filter(f => f.side === side) : [];
    const growPts = (p, x, y, q) => p.map((v, i) => (i % 2 ? y + (v - y) * q : x + (v - x) * q));
    const pushBal = (n, list, grow) => {
      for (const f of list) {
        if (f.w != null) {
          // a rib pattern: drawn lines at the feature width
          const d = f.w + (grow || 0), pts = f.pts;
          for (let j = 2; j < pts.length; j += 2) push(n, { rec: 'L', x0: pts[j - 2], y0: pts[j - 1], x1: pts[j], y1: pts[j + 1], d });
        } else if (f.shape === 'dot') push(n, { rec: 'P', x: f.x, y: f.y, d: f.size + (grow || 0) });
        else {
          const pts = grow ? growPts(f.pts, f.x, f.y, (f.size + grow) / f.size) : f.pts, pl = pts.slice(); pl.closed = true;
          push(n, { rec: 'S', polys: [{ hole: false, loop: PM.fromPolylines([pl]) }] });
        }
      }
    };
    if (BAL) report.notes.push(`Copper balance: ${BAL.features.length} thieving feature${BAL.features.length === 1 ? '' : 's'} added on the copper (${BAL.counts.top} top, ${BAL.counts.bottom} bottom${BAL.counts.inner ? `, ${BAL.counts.inner} inner` : ''})${(P.settings.balance.zones || []).some(z => z.mask) ? ', with solder-mask openings' : ', covered by the solder mask'}.`);
    // the fiducials of a side; inner copper: every fiducial position once
    const fids = side => K.fids.filter((f, i) => side === 'inner' ? K.fids.findIndex(g => Math.abs(g.x - f.x) < 1e-3 && Math.abs(g.y - f.y) < 1e-3) === i : f.side === side);
    for (const [n, [kind, side]] of Object.entries(role)) {
      const fidOn = has(n, 'fid'), drillOn = has(n, 'drill');
      if (kind === 'copper' && side === 'inner') {
        if (hasInner(n, 'fid')) for (const f of fids('inner')) push(n, { rec: 'P', x: f.x, y: f.y, d: M.fid.d, attrs: { '.pad_usage': PAD_USAGE.g_fiducial } });
        if (has(n, 'balance')) pushBal(n, balFeat('inner'), 0);
      } else if (kind === 'copper') {
        if (fidOn) for (const f of fids(side)) push(n, { rec: 'P', x: f.x, y: f.y, d: M.fid.d, attrs: { '.pad_usage': PAD_USAGE.g_fiducial } });
        if (has(n, 'balance')) pushBal(n, balFeat(side), 0);
        if (drillOn && plated) for (const t of K.tools) push(n, { rec: 'P', x: t.x, y: t.y, d: M.tool.d + 2 * ring, attrs: { '.pad_usage': PAD_USAGE.tooling_hole } });
        if (drillOn) for (const t of circleTools) if (t.plated) for (const h of drillHoles) if (h.plated && Math.abs(h.d - t.d) < 1e-9) push(n, { rec: 'P', x: h.x, y: h.y, d: t.d + 2 * ring, attrs: { '.pad_usage': PAD_USAGE.tooling_hole } });
      } else if (kind === 'mask' && side !== 'inner') {
        if (fidOn) for (const f of fids(side)) push(n, { rec: 'P', x: f.x, y: f.y, d: M.fid.mask, attrs: { '.pad_usage': PAD_USAGE.g_fiducial } });
        if (has(n, 'bmask')) pushBal(n, balFeat(side).filter(f => f.mask), 0.1);
        if (drillOn && plated) for (const t of K.tools) push(n, { rec: 'P', x: t.x, y: t.y, d: M.tool.d + 2 * ring + 2 * maskGrow, attrs: { '.pad_usage': PAD_USAGE.tooling_hole } });
        if (drillOn) for (const t of circleTools) if (t.plated) for (const h of drillHoles) if (h.plated && Math.abs(h.d - t.d) < 1e-9) push(n, { rec: 'P', x: h.x, y: h.y, d: t.d + 2 * ring + 2 * maskGrow, attrs: { '.pad_usage': PAD_USAGE.tooling_hole } });
      } else if (kind === 'silk' && side !== 'inner' && has(n, 'text')) {
        for (const t of K.texts) if (!t.missing && (t.side || 'top') === side) {
          const st = Panel.textStrokes(t, P, opts.source);
          for (const pl of st.lines) for (let j = 2; j < pl.length; j += 2) push(n, { rec: 'L', x0: pl[j - 2], y0: pl[j - 1], x1: pl[j], y1: pl[j + 1], d: st.w });
        }
      }
    }
    const silkSides = new Set(Object.values(role).filter(r => r[0] === 'silk').map(r => r[1]));
    const lostTexts = K.texts.filter(t => !t.missing && !silkSides.has(t.side || 'top')).length;
    if (lostTexts) report.notes.push(lostTexts + ' rail text' + (lostTexts === 1 ? '' : 's') + ' left out: the job has no silkscreen layer on that side.');
    for (const side of ['top', 'bottom']) if (fids(side).length && !Object.values(role).some(r => r[0] === 'copper' && r[1] === side)) report.notes.push('Fiducials on the ' + side + ' left out: the job has no ' + side + ' copper layer.');
    if (drillLayer) for (const t of K.tools) push(drillLayer, { rec: 'P', x: t.x, y: t.y, d: M.tool.d, attrs: { '.drill': plated ? DRILL_KIND.plated : DRILL_KIND.non_plated, '.pad_usage': PAD_USAGE.tooling_hole } });
    if (drillLayer) for (const b of bites) push(drillLayer, { rec: 'P', x: b.x, y: b.y, d: b.d, attrs: { '.drill': DRILL_KIND.non_plated } });
    if (drillLayer) for (const h of drillHoles) push(drillLayer, { rec: 'P', x: h.x, y: h.y, d: h.d, attrs: { '.drill': h.plated ? DRILL_KIND.plated : DRILL_KIND.non_plated, '.pad_usage': PAD_USAGE.tooling_hole } });
    if (rLayer) for (const q of rSlots) for (let j = 2; j < q.pts.length; j += 2) push(rLayer, { rec: 'L', x0: q.pts[j - 2], y0: q.pts[j - 1], x1: q.pts[j], y1: q.pts[j + 1], d: Number(q.bit) || P.routes.params.bit });
    if (vLayer) for (const s of scores) push(vLayer, s.axis === 'x' ? { rec: 'L', x0: s.at, y0: s.from, x1: s.at, y1: s.to, d: 0.1, attrs: { '.vcut': true } } : { rec: 'L', x0: s.from, y0: s.at, x1: s.to, y1: s.at, d: 0.1, attrs: { '.vcut': true } });

    // the board step's image layers cut at the cut line (copper, mask, silkscreen, paste and their
    // plots filed as documents): no copy reaches the rails, the gaps or the copy beside it
    const sb = opts.mixed ? [0, 0, P.w, P.h] : P.srcBB, ctol = 1e-3;
    const cutLoops = opts.mixed ? [[sb[0], sb[1], sb[2], sb[1], sb[2], sb[3], sb[0], sb[3]]] : (P.cut || [[sb[0], sb[1], sb[2], sb[1], sb[2], sb[3], sb[0], sb[3]]]);
    const cutRect = cutLoops.length === 1 && cutLoops[0].length === 8 && cutLoops[0][0] === sb[0] && cutLoops[0][1] === sb[1] && cutLoops[0][4] === sb[2] && cutLoops[0][5] === sb[3];
    const cut = {
      loops: cutLoops,
      crosses: b => cutRect ? b[0] < sb[0] - ctol || b[1] < sb[1] - ctol || b[2] > sb[2] + ctol || b[3] > sb[3] + ctol : !bbInside(b, cutLoops),
      outside: b => b[2] < sb[0] - ctol || b[0] > sb[2] + ctol || b[3] < sb[1] - ctol || b[1] > sb[3] + ctol,
      inside: (x, y) => x >= sb[0] - ctol && x <= sb[2] + ctol && y >= sb[1] - ctol && y <= sb[3] + ctol,
    };
    // every drawn layer, documentation too; not the drill, rout and component layers
    const imageLayers = mx.layers.filter(l => !/^(DRILL|ROUT|COMPONENT)/.test(l.TYPE || ''));
    const symText = name => { const t = get('symbols/' + name + '/features'); return typeof t === 'string' ? t : undefined; };
    const cutFiles = new Map(), fidMaps = new Map(), cutCount = { cut: 0, gone: 0, uncut: 0 }, cutWhere = [];
    for (const l of imageLayers) {
      const n = l.NAME.toLowerCase(), rel = 'steps/' + boardStepName + '/layers/' + n + '/features';
      const r = cutFeatures(get(rel), symText, cut);
      if (!r) continue;
      cutCount.uncut += r.uncut;
      if (!r.map) continue;
      cutFiles.set(rel, r.text); fidMaps.set(n, r.map);
      cutCount.cut += r.cut; cutCount.gone += r.gone;
      cutWhere.push(n + ' ' + (r.cut + r.gone));
    }
    const edaRel = 'steps/' + boardStepName + '/eda/data';
    if (fidMaps.size && typeof get(edaRel) === 'string') cutFiles.set(edaRel, renumberFids(get(edaRel), fidMaps));
    // member child steps replace the board step, which is not written: they
    // are repeated whole, so only say what actually happened to them
    if (childSteps) { if (cutCount.cut || cutCount.gone || cutCount.uncut) report.notes.push('Member steps ' + childSteps.map(c => c.stepName.toUpperCase()).join(', ') + ' are repeated whole: objects past the ' + (mill ? 'board edge' : 'V-score line') + ' are not cut there.'); }
    else {
      if (cutCount.cut || cutCount.gone) report.notes.push('Step ' + boardStep.NAME.toUpperCase() + ' cut at the ' + (mill ? 'board edge' : 'V-score line') + ': ' + (cutCount.cut ? cutCount.cut + ' object' + (cutCount.cut === 1 ? '' : 's') + ' crossing it cut there' : '') + (cutCount.cut && cutCount.gone ? ', ' : '') + (cutCount.gone ? cutCount.gone + ' outside it left out' : '') + ' (' + cutWhere.join(', ') + '), so no copy reaches the rails or the copy beside it.');
      if (cutCount.uncut) report.notes.push(cutCount.uncut + ' object' + (cutCount.uncut === 1 ? '' : 's') + ' crossing the cut line of step ' + boardStep.NAME.toUpperCase() + ' could not be cut and stay whole.');
    }

    // copy the job (the matrix and info are rewritten); stale checksums go
    const files = [];
    const rewritten = new Set(['matrix/matrix', 'misc/info']), stale = new Set(['matrix/.matrix.sum', 'misc/.info.sum']);
    for (const [p, text] of src) {
      if (!p.startsWith(root)) continue;
      const rel = p.slice(root.length);
      if (rewritten.has(rel) || stale.has(rel) || rel.startsWith('steps/' + stepName + '/')) continue;
      if (childSteps && rel.startsWith('steps/' + boardStepName + '/')) continue;
      if (rel === profRel && (stripped.removed || stripped.edges) && !stripped.failed) { files.push({ name: out + rel, data: latin1(stripped.text) }); continue; }
      if (cutFiles.has(rel)) { files.push({ name: out + rel, data: latin1(cutFiles.get(rel)) }); continue; }
      files.push({ name: out + rel, data: typeof text === 'string' ? latin1(text) : text });
    }
    if (childSteps) {
      const have = new Set(files.map(f => f.name));
      for (const ch of childSteps) {
        const pre = 'steps/' + ch.step + '/';
        for (const [p, text] of ch.files) {
          if (!p.startsWith(ch.root)) continue;
          const rel = p.slice(ch.root.length);
          if (rel.startsWith(pre)) {
            const sub = rel.slice(pre.length);
            const lm = /^layers\/([^/]+)\//.exec(sub);
            if (lm && !layerNames.has(lm[1])) { if (!ch.dropped.includes(lm[1])) ch.dropped.push(lm[1]); continue; }
            if (lm) ch.layers.add(lm[1]);
            files.push({ name: out + 'steps/' + ch.stepName + '/' + sub, data: typeof text === 'string' ? latin1(text) : text });
          } else if (rel.startsWith('symbols/')) {
            const name = out + rel;
            if (!have.has(name)) { files.push({ name, data: typeof text === 'string' ? latin1(text) : text }); have.add(name); }
          }
        }
      }
    }
    const copied = files.length;
    // matrix: the new step after the last one, the new layers at the end
    let mtext = get('matrix/matrix');
    const col = Math.max(0, ...mx.steps.map(s => +s.COL || 0)) + 1;
    if (childSteps) {
      const blocks = childSteps.map((c, n) => odbBlock('STEP', { COL: n + 1, NAME: c.stepName.toUpperCase() }));
      blocks.push(odbBlock('STEP', { COL: childSteps.length + 1, NAME: stepName.toUpperCase() }));
      const ms = [...mtext.matchAll(/\bSTEP\s*\{[^}]*\}/g)];
      if (ms.length) {
        const a0 = ms[0].index, a1 = ms[ms.length - 1].index + ms[ms.length - 1][0].length;
        mtext = mtext.slice(0, a0) + blocks.join('\n') + mtext.slice(a1);
      } else mtext = blocks.join('\n') + '\n' + mtext;
    } else {
      const stepBlock = odbBlock('STEP', { COL: col, NAME: stepName.toUpperCase() });
      const lastStep = [...mtext.matchAll(/\bSTEP\s*\{[^}]*\}/g)].pop();
      mtext = lastStep ? mtext.slice(0, lastStep.index + lastStep[0].length) + '\n\n' + stepBlock.trimEnd() + mtext.slice(lastStep.index + lastStep[0].length) : stepBlock + '\n' + mtext;
    }
    let row = Math.max(0, ...mx.layers.map(l => +l.ROW || 0));
    for (const l of newLayers) mtext = mtext.replace(/\s*$/, '\n\n') + odbBlock('LAYER', { ROW: ++row, CONTEXT: 'BOARD', TYPE: l.TYPE, NAME: l.NAME, OLD_NAME: '', POLARITY: 'POSITIVE', START_NAME: l.START_NAME, END_NAME: l.END_NAME, COLOR: 0 });
    files.push({ name: out + 'matrix/matrix', data: latin1(mtext) });
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/^(\d{8})T(\d{6}).*$/, '$1.$2');
    const infoText = String(get('misc/info') || 'UNITS=INCH\nODB_VERSION_MAJOR=8\nODB_VERSION_MINOR=1\n');
    const setKey = (t, k, v) => (new RegExp('^\\s*' + k + '\\s*=.*$', 'm').test(t) ? t.replace(new RegExp('^\\s*' + k + '\\s*=.*$', 'm'), k + '=' + v) : t.replace(/\s*$/, '\n') + k + '=' + v + '\n');
    let it = setKey(infoText, 'JOB_NAME', base.toLowerCase() + '-panel');
    it = setKey(setKey(it, 'SAVE_DATE', stamp), 'SAVE_APP', 'CAMView Panelize');
    files.push({ name: out + 'misc/info', data: latin1(it) });
    // new layers need a (blank) features file in every existing step
    if (!childSteps) for (const s of mx.steps.map(s => String(s.NAME).toLowerCase())) for (const l of newLayers) files.push({ name: out + 'steps/' + s + '/layers/' + l.NAME.toLowerCase() + '/features', data: odbFeatures([]) });
    // a member design without one of the panel's layers gets it blank in its
    // step, and a member layer the merged matrix lacks is reported
    else for (const ch of childSteps) {
      for (const l of mx.layers.map(l => String(l.NAME).toLowerCase()).concat(newLayers.map(l => l.NAME.toLowerCase())))
        if (!ch.layers.has(l)) files.push({ name: out + 'steps/' + ch.stepName + '/layers/' + l + '/features', data: odbFeatures([]) });
      if (ch.dropped.length) report.notes.push('Step ' + ch.stepName.toUpperCase() + ' (' + ch.design + '): layer' + (ch.dropped.length === 1 ? ' ' : 's ') + ch.dropped.join(', ') + ' not in the panel matrix, left out.');
    }

    // the panel step: header with one STEP-REPEAT per copy, profile, layers
    const child = boardStep.NAME.toLowerCase(), chdr = odbStepHeader(get('steps/' + child + '/stephdr'));
    const ck = odbUnitsOf(chdr, info), dx = (+chdr.X_DATUM || 0) * ck, dy = (+chdr.Y_DATUM || 0) * ck;
    const a = P.array || [0, 0, P.w, P.h];
    const hdr = ['UNITS=MM', 'X_DATUM=0', 'Y_DATUM=0', 'X_ORIGIN=0', 'Y_ORIGIN=0',
      'TOP_ACTIVE=' + num(P.h - a[3]), 'BOTTOM_ACTIVE=' + num(a[1]), 'RIGHT_ACTIVE=' + num(P.w - a[2]), 'LEFT_ACTIVE=' + num(a[0]),
      'AFFECTING_BOM=', 'AFFECTING_BOM_CHANGED=0', ''].join('\n') + '\n';
    // a mixed panel's child step is one board already in panel coordinates: repeat it once;
    // with child steps, every member copy repeats its design's step at its own transform.
    const repBoards = (childSteps ? (P.assemblyBoards || P.boards) : (opts.mixed ? [{ m: [1, 0, 0, 1, 0, 0], rot: 0 }] : P.boards));
    const reps = repBoards.map(b => {
      const ch = childSteps && childByDesign.get(b.design);
      if (childSteps && !ch) throw new Error('No ODB++ child step for member design ' + b.design + '.');
      const rname = (ch ? ch.stepName : boardStep.NAME).toUpperCase(), rdx = ch ? ch.dx : dx, rdy = ch ? ch.dy : dy;
      const m = b.m, x = m[0] * rdx + m[2] * rdy + m[4], y = m[1] * rdx + m[3] * rdy + m[5];
      const mir = !!(b.mir || (m && m[0] * m[3] - m[1] * m[2] < 0));
      return odbBlock('STEP-REPEAT', { NAME: rname, X: num(x), Y: num(y), DX: 0, DY: 0, NX: 1, NY: 1, ANGLE: num((360 - b.rot) % 360), FLIP: 'NO', MIRROR: mir ? 'YES' : 'NO' });
    });
    const sp = out + 'steps/' + stepName + '/';
    files.push({ name: sp + 'stephdr', data: hdr + '\n' + reps.join('\n') });
    // profile: the panel edge; milled, the routed contour (an island with the slots and cut-outs as holes)
    let prof0 = [{ rec: 'S', polys: [{ hole: false, loop: PM.rectPrims([0, 0, P.w, 0 + P.h]) }] }];
    const cpText = get('steps/' + child + '/profile'), cpUnits = /^\s*U(NITS)?\s*=?\s*MM\b/im.test(String(cpText || '')) ? 1 : /^\s*U(NITS)?\s*=?\s*INCH\b/im.test(String(cpText || '')) ? MM : ck;
    const boardLoops = odbLoops(cpText, cpUnits);
    if (mill) {
      let loops = boardLoops.slice();
      let C;
      if (opts.mixed && P.mill && P.mill.contour) C = P.mill.contour;
      else {
        if (!loops.length) { loops = [PM.rectPrims(P.srcBB)]; report.notes.push('Step ' + boardStep.NAME + ' has no closed profile: the routed contour follows the board\'s bounding box.'); }
        C = millContourOf(P, loops).C;
      }
      if (C.open.length) report.notes.push('The routed contour has ' + C.open.length + ' open piece(s): check the board profile for gaps.');
      prof0 = [{ rec: 'S', polys: C.loops.map((loop, i) => ({ hole: i !== C.outer, loop })) }];
    }
    files.push({ name: sp + 'profile', data: odbFeatures(prof0) });
    // drill tools of the panel step: tooling holes and mouse bites
    const toolList = [];
    if (K.tools.length) toolList.push({ d: M.tool.d, plated });
    if (bites.length && !toolList.some(t => Math.abs(t.d - bites[0].d) < 1e-9 && !t.plated)) toolList.push({ d: bites[0].d, plated: false });
    for (const t of circleTools) if (!toolList.some(q => Math.abs(q.d - t.d) < 1e-9 && q.plated === t.plated)) toolList.push({ d: t.d, plated: !!t.plated });
    for (const l of [...mx.layers, ...newLayers]) {
      const n = l.NAME.toLowerCase();
      files.push({ name: sp + 'layers/' + n + '/features', data: odbFeatures(feats[n] || []) });
      if (n === drillLayer) files.push({ name: sp + 'layers/' + n + '/tools', data: ['UNITS=MM', 'THICKNESS=0', 'USER_PARAMS=', ...toolList.map((t, i) => odbBlock('TOOLS', { NUM: i + 1, TYPE: t.plated ? 'PLATED' : 'NON_PLATED', TYPE2: 'STANDARD', MIN_TOL: 0, MAX_TOL: 0, BIT: '', FINISH_SIZE: num(t.d * 1000), DRILL_SIZE: num(t.d * 1000) }))].join('\n') });
    }
    for (const [n, list] of Object.entries(feats)) report.written.push([n, list.length + ' panel feature' + (list.length === 1 ? '' : 's')]);
    if (vLayer) report.written.push([vLayer, 'new ROUT layer: V-score lines (.vcut)']);
    if (rLayer) report.written.push([rLayer, 'new ROUT layer: router slots (' + rSlots.length + ', bit' + (millBits(P).length > 1 ? 's ' : ' ') + millBits(P).map(b => Math.round(b * 100) / 100).join(' / ') + ' mm)']);
    if (drillLayer && newLayers.some(l => l.NAME.toLowerCase() === drillLayer)) report.written.push([drillLayer, 'new drill layer: ' + [K.tools.length ? 'tooling holes' : '', bites.length ? 'mouse bites' : '', drillHoles.length ? 'round holes drilled' : ''].filter(Boolean).join(' + ')]);
    if (drillHoles.length && circleTools.length) report.notes.push(circleTools.length + ' new drill tool(s) for the board\'s exact round cut-outs: ' + circleToolText(circleTools) + ' (' + drillHoles.length + ' hole' + (drillHoles.length === 1 ? '' : 's') + ' on the panel).');
    if (stripped.removed && !childSteps) report.notes.push(stripped.removed + ' round cut-out(s) removed from the profile of step ' + boardStep.NAME.toUpperCase() + ': they are drilled, not routed.');
    if (stripped.edges) report.notes.push(stripped.edges + ' edge half-hole(s) replaced by a straight chord in the profile of step ' + boardStep.NAME.toUpperCase() + ': drilled on the panel drill layer.');
    if (stripped.failed && (P.circles || []).length) report.notes.push('The profile of step ' + boardStep.NAME.toUpperCase() + ' could not be rebuilt without its round cut-outs: they stay routed there and no drill hits were added for them.');
    if (stripped.failed && globalEdges.length) report.notes.push('The profile of step ' + boardStep.NAME.toUpperCase() + ' could not be rebuilt for its edge half-holes: they stay routed there and no drill hits were added for them.');
    const profChanged = (stripped.removed || stripped.edges) && !stripped.failed, layersCut = cutCount.cut || cutCount.gone;
    const changes = [profChanged ? 'profile without the drilled round cut-outs / edge half-holes' : '', layersCut ? 'image layers cut at the ' + (mill ? 'board edge' : 'V-score line') : ''].filter(Boolean);
    const repSummary = childSteps
      ? repBoards.length + ' × (' + childSteps.map(c => c.stepName.toUpperCase()).join(', ') + ') (STEP-REPEAT)'
      : (opts.mixed ? '1 ×' : P.boards.length + ' ×') + ' step ' + child + ' (STEP-REPEAT)';
    report.written.unshift(['steps/' + stepName, repSummary + ', ' + (mill ? 'routed contour as the profile' : 'panel edge') + ', panel marks'], ['(job)', copied + ' files copied' + (changes.length ? ', step ' + boardStep.NAME.toUpperCase() + ': ' + changes.join('; ') : ' unchanged')]);

    // drawing, settings, readme in the job's user folder
    const prof = PP.byId(P.settings.profile), vc = P.vcut, f2 = v => (Math.round(v * 100) / 100).toString();
    const boardCount = opts.mixed && P.assemblyBoards ? P.assemblyBoards.length : P.boards.length;
    const sum = [prof.name + ' profile', f2(P.w) + ' × ' + f2(P.h) + ' mm, ' + boardCount + ' boards (' + (opts.mixed ? P.settings.members.length + ' designs, mixed' : P.settings.cols + ' × ' + P.settings.rows) + ')',
      ...(mill ? millSummary(P) : ['V-cut ' + vc.angle + '°, web ' + f2(vc.web) + ' mm, board ' + f2(vc.thickness) + ' mm', ...routSummary(P)]), ...circleSummary(P)];
    files.push({ name: out + 'user/' + base + '-panel-drawing.svg', data: drawingSvg(P, sum) });
    files.push({ name: out + 'user/' + base + '-panel.json', data: JSON.stringify({ camview: 'panel', version: 1, source: opts.source || '', settings: P.settings }, null, 2) + '\n' });
    const errs = P.findings.filter(f => f.level === 'error'), warns = P.findings.filter(f => f.level === 'warn');
    const rd = ['Panel ODB++ job written by CAMView (camview.erhancm.com).', '',
      'Source: ' + (opts.source || base), ...(opts.preface ? [opts.preface] : []), ...sum, '',
      (changes.length ? 'The ' + (opts.preface ? 'converted' : 'source') + ' job is otherwise unchanged; in step ' + boardStep.NAME.toUpperCase() + (profChanged ? ' the profile no longer draws the drilled round cut-outs and edge half-holes' : '') + (profChanged && layersCut ? ', and' : '') + (layersCut ? ' nothing on the copper, mask, silkscreen or paste layers reaches past the ' + (mill ? 'board edge' : 'V-score line') + ' (crossing objects cut there, objects outside left out)' : '') + '.' : 'The ' + (opts.preface ? 'converted' : 'source') + ' job is unchanged;') + ' The panel is the new step ' + stepName.toUpperCase() + ', which repeats ' + (childSteps ? childSteps.length + ' design step' + (childSteps.length === 1 ? '' : 's') + ' (' + childSteps.map(c => c.stepName.toUpperCase()).join(', ') + ') ' + repBoards.length + ' time' + (repBoards.length === 1 ? '' : 's') + ' in all' : 'step ' + boardStep.NAME.toUpperCase() + (opts.mixed ? ' once (the child step holds all mixed designs in panel coordinates)' : ' ' + P.boards.length + ' times')) + ' (stephdr STEP-REPEAT).',
      'Panel layers written:', ...report.written.map(([n, r]) => '  ' + n + '  –  ' + r)];
    if (drillHoles.length) rd.push('', 'Round holes: ' + P.circles.length + ' exact circular cut-out' + (P.circles.length === 1 ? '' : 's') + ' and ' + (edgeHitsOut ? edgeHitsOut.length : 0) + ' semicircular edge half-hole' + ((edgeHitsOut ? edgeHitsOut.length : 0) === 1 ? '' : 's') + ' from the board outline were drilled: ' + circleToolText(circleTools) + '. Each diameter is a new tool on drill layer ' + String(drillLayer).toUpperCase() + '; the board step\'s profile draws a straight chord where a notch was.');
    if (P.edgeHolesSkipped && P.edgeHolesSkipped.size) rd.push('', P.edgeHolesSkippedCount + ' edge half-hole' + (P.edgeHolesSkippedCount === 1 ? '' : 's') + ' on a section that is routed anyway ' + (P.edgeHolesSkippedCount === 1 ? 'was' : 'were') + ' skipped as a drill: no drill tool, no extra operation.');
    if (vLayer) rd.push('', 'V-scores are on the ROUT layer ' + vLayer.toUpperCase() + ' (lines with the .vcut attribute), not on the profile.' + (/jlc/i.test(prof.id) ? ' JLCPCB: mention this layer in the order remarks.' : ''));
    if (rLayer) rd.push('', 'Router slots are on the ROUT layer ' + rLayer.toUpperCase() + ': where a board edge leaves the score lines (notches, rounded or chamfered corners, cut-outs), the cutter\'s centre line as lines of the bit in use (' + millBits(P).map(b => Math.round(b * 100) / 100).join(' / ') + ' mm; each line carries its section\'s bit), so the drawn area is the material removed.');
    if (mill) rd.push('', 'Milled panel: the profile of step ' + stepName.toUpperCase() + ' is the routed contour (boards, tabs and frame as one island; the routed slots and the other cut-outs as holes; board edges as lines and arcs from the board step\'s profile). Mouse-bite holes are non-plated holes on drill layer ' + String(drillLayer).toUpperCase() + '.');
    const dk = Object.entries(opts.dropped || {});
    if (opts.dropped && dk.length) rd.push('', 'Objects outside the board left out of every copy:', ...dk.map(([n, c]) => '  ' + n + ': ' + c));
    if (report.skipped.length) rd.push('', 'Not included:', ...report.skipped.map(([n, r]) => '  ' + n + '  –  ' + r));
    if (errs.length || warns.length) rd.push('', 'Open findings of the panel checks:', ...errs.map(f => '  error: ' + f.text), ...warns.map(f => '  warning: ' + f.text));
    if (report.notes.length) rd.push('', 'Notes:', ...report.notes.map(n => '  ' + n));
    if (opts.mixed) { const mb = mixedBoardsNote(P, opts.designNames); if (mb) rd.push('', mb); }
    addAssembly(files, report, rd, P, opts, out + 'user/' + base + '-panel-xy.csv', 'user/' + base + '-panel-xy.csv');
    const pdfName = 'user/' + base + '-panel-fab.pdf';
    rd.push('', 'Fabrication drawing: ' + pdfName + ' (A3): the panel with each operation (V-scoring, routing or milling, drilling, fiducials) on its own sheet, with coordinate tables and the instructions for the manufacturer.');
    files.push({ name: out + 'user/README.txt', data: rd.join('\n') + '\n' });
    files.push({ name: out + pdfName, data: PanelPdf.fabDrawing(P, { name: base, source: opts.source || base, format: 'ODB++', outline: boardLoops, layers: copper.length,
      files: [...report.written, ['user/' + base + '-panel-drawing.svg', 'panel drawing (SVG)'], ['user/' + base + '-panel.json', 'panel settings (CAMView)'], ['user/README.txt', 'read-me']],
      notes: report.notes.concat(opts.mixed ? [mixedBoardsNote(P, opts.designNames)].filter(Boolean) : []), designNames: opts.designNames, vcutFile: vLayer ? 'ROUT layer ' + vLayer.toUpperCase() : null, millFile: rLayer ? 'ROUT layer ' + rLayer.toUpperCase() : null, outlineFile: 'profile of step ' + stepName.toUpperCase(), date: opts.date }) });
    return { files, report, base, step: stepName };
  }

  return { exportOdb, odbDocRole, odbFeatures, odbLoops, odbMatrix, odbStepHeader, profileWithoutCircles };
});
