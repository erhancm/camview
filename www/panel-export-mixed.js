/* CAMView — multi-board panel export: one board set from mixed members.
 *
 * A mixed panel holds different designs, each with its own copies, rotation
 * and position. The file writers (panel-export.js) step ONE board set by the
 * copies of P.boards; they cannot hold several designs at once. So each
 * design is read into one true-geometry board (panel-convert.js, mm), its
 * copies are moved into the panel frame, and the designs are combined into
 * one board in panel coordinates. That combined board is written as a Gerber
 * set or an ODB++ job and passed to the normal panel writers as a single
 * copy with the identity transform (flatPanel).
 *
 * Pure data in / data out: no DOM. Loaded as a classic script
 * (window.PanelExportMixed) and via require() in the Node tests.
 */
(function (root, factory) {
  const req = n => (typeof require === 'function' ? require(n) : null);
  const api = factory(
    root.Panel || req('./panel.js'),
    root.PanelMill || req('./panel-mill.js'),
    root.PanelConvert || req('./panel-convert.js')
  );
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PanelExportMixed = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Panel, PM, PC) {
  'use strict';
  const { objBB, flatObjs, newBoard } = PC;

  // The P the existing panel writers expect for a board already in panel
  // coordinates: one identity copy covering the panel, no cut clipping.
  function flatPanel(P) {
    const box = [0, 0, P.w, P.h];
    return Object.assign({}, P, {
      boards: [{ m: [1, 0, 0, 1, 0, 0], rot: 0, row: 0, col: 0, bb: box.slice(), cell: box.slice(), member: 0, design: 'mixed' }],
      srcBB: box, cut: null,
      // the original copy list stays for the assembly XY (parts per design, copy numbers in panel order)
      assemblyBoards: P.boards,
    });
  }

  // One design source as a PanelConvert board (mm). Mirrors exportData's route C readers.
  function designBoard(d, name) {
    const src = d.source, M = d.model;
    if (src.kind === 'gerber') return PC.fromGerber(src.entries, { name });
    if (src.kind === 'odb') return PC.fromOdb(src.files, { name, step: M && M.step });
    const u = String(M && M.units || 'mm').toLowerCase();
    const k = u === 'mm' ? 1 : (u === 'in' || u === 'inch' || u === 'inches') ? 25.4 : (u === 'mil' || u === 'mils') ? 0.0254 : 1;
    return PC.fromPads(M, { name, k, odb: src.odb && M.odb ? PC.fromOdb(src.odb.files, { name, step: M.odb.step }) : null });
  }

  const layerKey = L => L.kind === 'copper'
    ? (L.side === 'top' ? 'copper:top' : L.side === 'bottom' ? 'copper:bottom' : 'copper:inner:' + L.order)
    : L.kind + ':' + (L.side || 'top');
  const tr = (p, m) => PM.transform(p, m);

  // designs: { [id]: { source, model } } · P: Panel.layout(...) with settings.members.
  // Returns { board, notes, skipped } — board in panel mm, every member copy placed.
  function mergeDesigns(designs, P, opts = {}) {
    const B = newBoard(opts.name || 'panel');
    const notes = [], skipped = [], cache = new Map();
    const layers = new Map();
    const tol = 1e-3, mill = P.settings && P.settings.method === 'milling';
    const onBoard = (bb, box) => bb[2] >= box[0] - tol && bb[0] <= box[2] + tol && bb[3] >= box[1] - tol && bb[1] <= box[3] + tol;
    const omitted = {}; let drillOff = 0;
    for (const b of P.boards) {
      if (!designs[b.design]) { skipped.push([b.design, 'design not available for export']); continue; }
      let S = cache.get(b.design);
      if (!S) {
        const d = designs[b.design];
        S = { B: designBoard(d, b.design), bb: (P.members[b.member] && P.members[b.member].bb) || null };
        cache.set(b.design, S);
        for (const n of S.B.notes || []) notes.push(b.design + ': ' + n);
        for (const s of S.B.skipped || []) skipped.push([b.design + '/' + s[0], s[1]]);
      }
      const src = S.B, box = S.bb;
      for (const L of src.layers) {
        const k = layerKey(L);
        let T = layers.get(k);
        if (!T) { T = { name: L.name, kind: L.kind, side: L.side, order: L.order, objs: [] }; layers.set(k, T); B.layers.push(T); }
        for (const o of L.objs) {
          if (box && !onBoard(objBB(o), box)) { omitted[L.name] = (omitted[L.name] || 0) + 1; continue; }
          T.objs.push(PC.moveObj(o, b.m));
        }
      }
      // a milled panel gets its routed contour from the panel layout, not the member profiles
      if (src.profile && !mill) {
        B.profile = B.profile || [];
        for (const I of src.profile) B.profile.push({
          outer: I.outer.map(p => tr(p, b.m)),
          holes: I.holes.map(h => h.map(p => tr(p, b.m))),
        });
      }
      for (const D of src.drills) {
        let T = B.drills.find(x => x.plated === D.plated);
        if (!T) { T = { plated: D.plated, holes: [], slots: [], routs: [] }; B.drills.push(T); }
        for (const h of D.holes) {
          if (box && !onBoard([h.x - h.d / 2, h.y - h.d / 2, h.x + h.d / 2, h.y + h.d / 2], box)) { drillOff++; continue; }
          const [x, y] = Panel.apply(b.m, h.x, h.y); T.holes.push(Object.assign({}, h, { x, y }));
        }
        // slots and routs off the member's board (a coupon, a fab-note rout)
        // would be milled at every copy, on a neighbour or the frame
        const offBox = (xs, ys, d) => box && !onBoard([Math.min(...xs) - d / 2, Math.min(...ys) - d / 2, Math.max(...xs) + d / 2, Math.max(...ys) + d / 2], box);
        for (const s of D.slots) {
          if (offBox([s.x0, s.x], [s.y0, s.y], +s.d || 0)) { drillOff++; continue; }
          const [x0, y0] = Panel.apply(b.m, s.x0, s.y0), [x, y] = Panel.apply(b.m, s.x, s.y);
          T.slots.push(Object.assign({}, s, { x0, y0, x, y }));
        }
        for (const r of D.routs) {
          if (r.pts.length >= 2 && offBox(r.pts.filter((_, i) => i % 2 === 0), r.pts.filter((_, i) => i % 2 === 1), +r.d || 0)) { drillOff++; continue; }
          const pts = r.pts.slice();
          for (let i = 0; i + 1 < pts.length; i += 2) { const [x, y] = Panel.apply(b.m, pts[i], pts[i + 1]); pts[i] = x; pts[i + 1] = y; }
          T.routs.push({ d: r.d, pts });
        }
      }
    }
    const dropped = Object.values(omitted).reduce((a, b) => a + b, 0);
    if (dropped) notes.push(dropped + ' object(s) outside their own board box left out of the mixed panel.');
    if (drillOff) notes.push(drillOff + ' drill hole(s), slot(s) or rout(s) outside their own board box left out of the mixed panel.');
    for (const [, L] of layers) L.objs = flatObjs(L.objs);
    return { board: B, notes, skipped, layers };
  }

  // One local-coordinate board per distinct member design, cut to that member's
  // board box, for ODB++ export: each becomes a child step that the panel step
  // repeats per copy (with its rotation and mirror), instead of flattening all
  // designs into one panel-coordinate step.
  function memberBoards(designs, P, opts = {}) {
    const out = [], seen = new Set();
    for (const b of P.boards) {
      if (seen.has(b.design)) continue;
      const d = designs[b.design];
      if (!d) continue;
      seen.add(b.design);
      const B = designBoard(d, b.design);
      const box = P.members[b.member] && P.members[b.member].bb;
      const dropped = box ? PC.dropOffBoard(B, box) : {};
      // the flattened route carries no design documents; keep the steps to the stack
      B.docs = []; B.extra = [];
      for (const L of B.layers) L.objs = flatObjs(L.objs);
      out.push({ design: b.design, board: B, dropped, boxes: Object.values(dropped).reduce((a, n) => a + n, 0) });
    }
    return out;
  }

  // Each member design board as its own ODB++ job (PC.toOdb), with custom
  // symbols tagged per design so two steps never share the same cv_sym name.
  function memberStepJobs(designs, P, opts = {}) {
    const name = String(opts.name || 'board').replace(/[^\w.-]+/g, '_') || 'board';
    return memberBoards(designs, P, opts).map((m, i) => {
      const C = PC.toOdb(m.board, { name: name + '_' + (i + 1) });
      const tag = 'b' + (i + 1), files = new Map();
      for (const [p, v] of C.files) {
        const np = String(p).replace(/\/symbols\/cv_sym_/g, '/symbols/' + tag + '_cv_sym_');
        files.set(np, typeof v === 'string' ? v.replace(/\bcv_sym_/g, tag + '_cv_sym_') : v);
      }
      return { design: m.design, files, step: C.step };
    });
  }

  return { flatPanel, designBoard, mergeDesigns, memberBoards, memberStepJobs };
});
