/* CAMView — panel export, route C: one format in, the other out.
 *
 * A board is read into one model of true geometry (mm): pads with their shape
 * (circle, rectangle, obround, rounded or chamfered rectangle, polygon, or a
 * group of objects for macros and user symbols), strokes as lines and arcs,
 * surfaces as islands of lines and arcs with their holes, drill holes and
 * slots, the board profile, nets. Readers: Gerber + Excellon (through route A's
 * normalised command list), ODB++ (features, symbols, eda/data), PADS (the
 * viewer's model, whose items keep their arcs and pad shapes). Writers: a
 * Gerber + Excellon set and an ODB++ job of the single board, which the
 * panel writers of routes A and B then step into the panel. Nothing is
 * flattened that the target format can say exactly; what is approximated is
 * listed in the report. See docs/panelize-plan.md §5.3.
 *
 * Pure data in / data out: no DOM. Loaded as a classic script
 * (window.PanelConvert) and via require() in the Node tests.
 */
(function (root, factory) {
  const req = n => (typeof require === 'function' ? require(n) : null);
  const api = factory(
    root.Gerber || req('./gerber.js'),
    root.PanelExport || req('./panel-export.js'),
    root.PanelMill || req('./panel-mill.js'),
    root.Panel || req('./panel.js'),
    root.PanelConvertModel || req('./panel-convert-model.js'),
    root.PanelConvertIn || req('./panel-convert-in.js'),
    root.PanelConvertOut || req('./panel-convert-out.js')
  );
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PanelConvert = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (G, PE, PM, Panel, PanelConvertModel, PanelConvertIn, PanelConvertOut) {
  'use strict';
  const {
    circleLoop, dropOffBoard, expand, flatObjs, moveObj, newBoard, objBB, polyLoop, shapeObjs
  } = PanelConvertModel;
  const {
    fromGerber, fromOdb, fromPads, gerberObjs, odbObjs, odbSymbol, profileOf, textObjs
  } = PanelConvertIn;
  const { fracture, odbFont, toGerber, toOdb, gerberImage, odbFeaturesOf } = PanelConvertOut;

  // ---------- checks ----------
  // Every arc of a board, as [layer, cx, cy, r, x0, y0, x, y, cw] in mm (strokes, surface edges, profile).
  function arcsOf(B) {
    const out = [];
    // radius: the mean of the two ends' (a source arc's ends may sit at slightly different radii)
    const put = (L, p) => out.push([L, p.cx, p.cy, (Math.hypot(p.x0 - p.cx, p.y0 - p.cy) + Math.hypot(p.x - p.cx, p.y - p.cy)) / 2, p.x0, p.y0, p.x, p.y, !!p.cw]);
    for (const L of B.layers) for (const o of flatObjs(L.objs)) {
      if (o.t === 'arc') put(L.kind + (L.side ? ':' + L.side : ''), o);
      else if (o.t === 'surf') for (const I of o.islands) for (const loop of [I.outer, ...I.holes]) for (const p of loop) if (p.k === 'arc') put(L.kind + (L.side ? ':' + L.side : '') + ':surf', p);
    }
    for (const I of B.profile || []) for (const loop of [I.outer, ...I.holes]) for (const p of loop) if (p.k === 'arc') put('profile', p);
    return out;
  }
  // How far each arc of board `a` is from being in board `b` (mm): an arc of `b` with the same centre and
  // the same ends (either way round), else pieces on the same circle that cover it end to end (a writer
  // may split an arc, as a cut-in does). Infinity when an arc has nothing on its circle.
  function arcError(a, b) {
    const A = arcsOf(a), Bs = arcsOf(b), grid = new Map();
    const key = (x, y) => Math.round(x * 100) + ',' + Math.round(y * 100);
    for (const q of Bs) { const k = key(q[1], q[2]); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(q); }
    const prim = q => ({ k: 'arc', x0: q[4], y0: q[5], x: q[6], y: q[7], cx: q[1], cy: q[2], cw: q[8] });
    const ends = (p, q) => p[8] === q[8] ? Math.max(Math.hypot(p[4] - q[4], p[5] - q[5]), Math.hypot(p[6] - q[6], p[7] - q[7]))
      : Math.max(Math.hypot(p[4] - q[6], p[5] - q[7]), Math.hypot(p[6] - q[4], p[7] - q[5]));
    let worst = 0;
    for (const p of A) {
      const near = [];
      const cx = Math.round(p[1] * 100), cy = Math.round(p[2] * 100);
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const q of grid.get((cx + i) + ',' + (cy + j)) || [])
        if (q[0].split(':')[0] === p[0].split(':')[0] && Math.hypot(p[1] - q[1], p[2] - q[2]) < 1e-3 && Math.abs(p[3] - q[3]) < 1e-3) near.push(q);
      if (!near.length) { worst = Infinity; continue; }
      // the same arc
      let best = Infinity;
      for (const q of near) best = Math.min(best, Math.max(Math.hypot(p[1] - q[1], p[2] - q[2]), ends(p, q)));
      if (best < 1e-6) { worst = Math.max(worst, best); continue; }
      // pieces of it: their union, as parameters along the source arc
      const P0 = prim(p), sw = Math.abs(PM.sweepOf(P0)), r = p[3], iv = [];
      let geo = 0;
      for (const q of near) {
        const Q = q[8] === p[8] ? prim(q) : PM.reverse(prim(q));
        const t0 = Math.hypot(Q.x0 - P0.x0, Q.y0 - P0.y0) < 1e-6 ? 0 : PM.arcParam(P0, Q.x0, Q.y0), t1 = t0 + Math.abs(PM.sweepOf(Q));
        if (t1 > sw + 1e-6 / Math.max(r, 1e-9)) continue;
        iv.push([t0, t1]); geo = Math.max(geo, Math.hypot(p[1] - q[1], p[2] - q[2]), Math.abs(p[3] - q[3]));
      }
      iv.sort((u, v) => u[0] - v[0]);
      let cover = 0, end = -Infinity;
      for (const [u, v] of iv) if (v > end) { cover += v - Math.max(u, end); end = v; }
      worst = Math.max(worst, iv.length ? Math.max(geo, Math.abs(cover - sw) * r) : best);
    }
    return { worst, arcs: A.length, against: Bs.length };
  }

  return { dropOffBoard, objBB, fromGerber, fromOdb, fromPads, textObjs, toGerber, toOdb, odbSymbol, odbObjs, gerberObjs, fracture, flatObjs, expand, moveObj, shapeObjs, arcsOf, arcError, profileOf, odbFont, newBoard, polyLoop, circleLoop, gerberImage, odbFeaturesOf };
});
