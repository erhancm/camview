/* CAMView — trace-sim-noburf: export a selected trace/net and a stackup as a
 * NobuRF 3D FDTD project for the 3D full-wave tab of the RF simulation dialog
 * (app-sim-3d.js sends it to the headless bridge at /noburf/camview.html).
 *
 * A NobuRF project is a versioned JSON document; every length is a string with
 * a unit ("0.296 mm"), the stackup is listed bottom to top, and unknown keys
 * are errors. This module builds that document from the same path extraction
 * and stackup model that trace-sim uses. handoff/handoffText/openInWorkbench
 * remain for the standalone NobuRF workbench and its tests.
 *
 * Pure module (no DOM at require time), classic script (window.TraceSimNoburf)
 * and require() in Node.
 */
(function (root, factory) {
  const req = n => (typeof require === 'function' ? require(n) : null);
  const api = factory(root, req);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TraceSimNoburf = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root, req) {
  'use strict';

  const HANDOFF_KEY = 'noburf.workbench.project';
  const FR4 = { er: 4.4, tand: 0.02 };
  const DEFAULT_MAX_SHAPES = 400;
  const DEFAULT_MAX_SHAPES_REGION = 4000;
  // A trace narrower than ~1.5 mesh cells can fall between grid nodes after
  // NobuRF's nearest-line snap, and its copper may not span a port node. Keep
  // it at least two cells wide when the mesh budget allows.
  const MIN_TRACE_CELLS = 1.5;
  const BUILD_MESH_BUDGET = 5.5e6;

  // Same convention as trace-sim.js: 1 = mm, 2 = mil (1 mil = 0.0254 mm),
  // anything else is inches. trace-sim's mmPerUnit uses exactly this mapping.
  const mmPerUnit = units => units === 1 ? 1 : units === 2 ? 25.4 : 0.0254;
  const num = v => typeof v === 'number' ? v : (typeof v === 'string' ? parseFloat(v) : NaN);
  const round = (v, n = 6) => {
    const x = +v;
    if (!Number.isFinite(x)) return 0;
    const r = +x.toFixed(n);
    return Object.is(r, -0) ? 0 : r;
  };
  const fmtLen = (v, n = 4) => {
    let x = num(v);
    if (!Number.isFinite(x)) x = 0;
    if (Math.abs(x) < Math.pow(10, -n) / 2) x = 0;
    let s = x.toFixed(n);
    if (s.indexOf('.') >= 0) s = s.replace(/\.?0+$/, '');
    if (s === '-0' || s === '') s = '0';
    return s + ' mm';
  };

  function getSim() {
    const sim = (root && root.TraceSim) || req('./trace-sim.js');
    if (!sim) throw new Error('TraceSim is not loaded; load www/trace-sim.js first.');
    return sim;
  }

  // ---------- small geometry helpers ----------
  function polyArea(poly) {
    let s = 0;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      s += a[0] * b[1] - b[0] * a[1];
    }
    return s / 2;
  }
  function cleanPoly(poly) {
    const out = [];
    for (const p of poly) {
      if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
      const last = out[out.length - 1];
      if (last && Math.abs(last[0] - p[0]) < 1e-9 && Math.abs(last[1] - p[1]) < 1e-9) continue;
      out.push([p[0], p[1]]);
    }
    if (out.length > 1) {
      const a = out[0], b = out[out.length - 1];
      if (Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9) out.pop();
    }
    return out;
  }
  function clipHalfPlane(pts, axis, bound, keepGreater) {
    const out = [];
    const inside = p => keepGreater ? p[axis] >= bound - 1e-12 : p[axis] <= bound + 1e-12;
    for (let i = 0; i < pts.length; i++) {
      const cur = pts[i], prev = pts[(i - 1 + pts.length) % pts.length];
      const cin = inside(cur), pin = inside(prev);
      if (cin !== pin) {
        const den = cur[axis] - prev[axis];
        if (Math.abs(den) > 1e-15) {
          const t = (bound - prev[axis]) / den;
          const q = [prev[0] + t * (cur[0] - prev[0]), prev[1] + t * (cur[1] - prev[1])];
          q[axis] = bound;
          out.push(q);
        }
      }
      if (cin) out.push([cur[0], cur[1]]);
    }
    return out;
  }
  function clipPolyRect(poly, r) {
    let out = cleanPoly(poly);
    if (out.length < 3) return [];
    out = clipHalfPlane(out, 0, r.x0, true);
    if (out.length < 3) return [];
    out = clipHalfPlane(out, 0, r.x1, false);
    if (out.length < 3) return [];
    out = clipHalfPlane(out, 1, r.y0, true);
    if (out.length < 3) return [];
    out = clipHalfPlane(out, 1, r.y1, false);
    out = cleanPoly(out);
    return out;
  }
  function strokeRect(a, b, w) {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    if (!(len > 1e-12) || !(w > 0)) return [];
    const hx = -dy / len * w / 2, hy = dx / len * w / 2;
    return [
      [a[0] + hx, a[1] + hy],
      [b[0] + hx, b[1] + hy],
      [b[0] - hx, b[1] - hy],
      [a[0] - hx, a[1] - hy],
    ];
  }
  function flatPairs(pts, k) {
    const out = [];
    if (!Array.isArray(pts)) return out;
    if (pts.length && typeof pts[0] === 'object') {
      for (const p of pts) {
        if (Array.isArray(p) && p.length >= 2) out.push([num(p[0]) * k, num(p[1]) * k]);
        else if (p && typeof p === 'object') out.push([num(p.x) * k, num(p.y) * k]);
      }
    } else {
      for (let i = 0; i + 1 < pts.length; i += 2) out.push([num(pts[i]) * k, num(pts[i + 1]) * k]);
    }
    return out.filter(p => Number.isFinite(p[0]) && Number.isFinite(p[1]));
  }
  function pointInPolygon(poly, x, y, margin = 0) {
    if (!Array.isArray(poly) || poly.length < 3) return false;
    let inside = false;
    let edgeDist = Infinity;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const ax = poly[j][0], ay = poly[j][1], bx = poly[i][0], by = poly[i][1];
      if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
      const dx = bx - ax, dy = by - ay;
      const l2 = dx * dx + dy * dy;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0;
      edgeDist = Math.min(edgeDist, Math.hypot(x - (ax + t * dx), y - (ay + t * dy)));
    }
    return inside && edgeDist > margin;
  }

  // Split a routed polyline into stroke rectangles, merging consecutive
  // collinear edges on the same line into one rectangle (the union is exact).
  // This keeps long chains of small Gerber segments from consuming the shape
  // budget and makes the exported copper cleaner.
  function strokePolys(part, w) {
    const pts = [];
    for (let i = 0; i + 1 < part.length; i += 2) {
      const p = [part[i], part[i + 1]];
      if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
      const last = pts[pts.length - 1];
      if (last && Math.abs(last[0] - p[0]) < 1e-12 && Math.abs(last[1] - p[1]) < 1e-12) continue;
      pts.push(p);
    }
    if (pts.length < 2 || !(w > 0)) return [];
    const out = [];
    let i = 0;
    while (i + 1 < pts.length) {
      const a = pts[i], b = pts[i + 1];
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const len = Math.hypot(dx, dy);
      if (!(len > 1e-12)) { i++; continue; }
      const ux = dx / len, uy = dy / len;
      let ts = [0, len];
      let j = i + 1;
      while (j + 1 < pts.length) {
        const c = pts[j + 1];
        const vx = c[0] - a[0], vy = c[1] - a[1];
        if (Math.abs(vx * uy - vy * ux) > 1e-7) break;
        ts.push(vx * ux + vy * uy);
        j++;
      }
      const t0 = Math.min(...ts), t1 = Math.max(...ts);
      const r = strokeRect(
        [a[0] + ux * t0, a[1] + uy * t0],
        [a[0] + ux * t1, a[1] + uy * t1], w);
      if (r.length) out.push(r);
      i = j;
    }
    return out;
  }

  // A point at least `dist` along a routed polyline from its start (or end),
  // kept clear of bend vertices so the copper is locally straight around it.
  function pointInward(part, fromEnd, dist, clear) {
    const pts = [];
    for (let i = 0; i + 1 < part.length; i += 2) {
      pts.push([part[i], part[i + 1]]);
    }
    if (pts.length < 2) return pts.length ? pts[0] : null;
    if (fromEnd) pts.reverse();
    let cum = 0, fallback = null;
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i], b = pts[i + 1];
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const len = Math.hypot(dx, dy);
      if (!(len > 1e-12)) continue;
      const margin = Math.min(clear, len / 2);
      const lo = margin, hi = len - margin;
      if (hi >= lo) {
        const t = Math.max(lo, dist - cum);
        if (t <= hi + 1e-12) {
          const u = Math.min(1, Math.max(0, t / len));
          return [a[0] + dx * u, a[1] + dy * u];
        }
      }
      if (fallback === null && cum + len >= dist) {
        const t = Math.max(0, Math.min(len, dist - cum));
        const u = len > 0 ? t / len : 0;
        fallback = [a[0] + dx * u, a[1] + dy * u];
      }
      cum += len;
    }
    return fallback || pts[pts.length - 1];
  }

  // ---------- stackup -> NobuRF layers ----------
  // Copper numbering in the design is top to bottom (L1 top .. Ln bottom), and
  // so is the stackup preset's copper order. This mirrors trace-sim.js's
  // designToStackIndex.
  function designToStackIndex(designLayer, designMax, stackCu) {
    if (designMax <= 1) return 1;
    if (designLayer === 1) return 1;
    if (designLayer === designMax) return stackCu;
    return Math.min(Math.max(designLayer, 2), Math.max(2, stackCu - 1));
  }

  function buildStackup(stackup, options, warnings) {
    if (!stackup || !Array.isArray(stackup.layers) || !stackup.layers.length) {
      throw new Error('Choose a stackup for the NobuRF export.');
    }
    const materials = {};
    const matByKey = new Map();
    let matCount = 0, dielCount = 0, cuCount = 0;
    // Name the copper layers by their top-to-bottom index (L1 top .. Ln bottom);
    // the stackup array itself is reversed to NobuRF's bottom-to-top order.
    const cuNames = [];
    for (const l of stackup.layers) if (l && l.kind === 'copper') cuNames.push('L' + (++cuCount));
    const stack = [];
    const cuNameByLayer = new Map();
    let ci = 0;
    for (const l of stackup.layers) if (l && l.kind === 'copper') cuNameByLayer.set(l, cuNames[ci++]);
    for (let i = stackup.layers.length - 1; i >= 0; i--) {
      const l = stackup.layers[i];
      if (!l) continue;
      const rawT = num(l.t);
      const t = rawT > 0 ? rawT : (l.kind === 'copper' ? 0.035 : 0.1);
      if (l.kind === 'copper') {
        stack.push({
          type: 'copper',
          name: cuNameByLayer.get(l),
          material: options.copperMaterial || 'copper',
          thickness: fmtLen(t),
        });
      } else {
        const er = Number.isFinite(num(l.er)) ? num(l.er) : FR4.er;
        const tand = Number.isFinite(num(l.tand)) ? num(l.tand) : FR4.tand;
        const key = round(er, 6) + '|' + round(tand, 6);
        let matName = matByKey.get(key);
        if (!matName) {
          matName = 'diel' + (++matCount);
          matByKey.set(key, matName);
          materials[matName] = { eps_r: round(er, 6), tan_delta: round(tand, 6) };
        }
        stack.push({
          type: 'dielectric',
          name: 'd' + (++dielCount),
          material: matName,
          thickness: fmtLen(t),
        });
      }
    }
    if (cuCount < 2) throw new Error('The NobuRF export needs at least two copper layers (a signal layer and a reference plane).');
    warnings.push(`Stackup: copper layers are named L1 (top)..L${cuCount} (bottom); layers are listed bottom to top.`);
    return { stack, materials, copperNames: cuNames, stackCu: cuCount };
  }

  function normalizeSegments(input, report, SIM, model, net, item, onlyItem, warnings) {
    let raw = null;
    if (report && Array.isArray(report.segments) && report.segments.length) {
      raw = report.segments.map(s => {
        const parts = Array.isArray(s.parts) && s.parts.length ? s.parts
          : (Array.isArray(s.pts) ? [s.pts] : []);
        return { layer: num(s.layer), widthMm: num(s.widthMm), parts };
      });
    } else {
      const path = SIM.collectPath(model, { net: onlyItem ? null : net, item: item || undefined, onlyItem: onlyItem || undefined });
      warnings.push(...(path.warnings || []));
      raw = path.segments.map(s => ({ layer: num(s.layer), widthMm: num(s.widthMm), parts: s.parts || [] }));
    }
    const out = [];
    for (const s of raw) {
      if (!(s.widthMm > 0) || !Number.isFinite(s.widthMm) || !Number.isFinite(s.layer)) continue;
      const parts = [];
      for (const p of s.parts || []) {
        const arr = Array.isArray(p) ? p.map(num) : [];
        if (arr.length >= 4 && arr.every(Number.isFinite)) parts.push(arr);
      }
      if (parts.length) out.push({ layer: s.layer, widthMm: s.widthMm, parts });
    }
    if (!out.length) throw new Error('The selected trace has no routed segments to export.');
    return out;
  }

  // ---------- project builder ----------
  // ---------- region (RF structure) export ----------
  // A region target is a box around a piece of copper structure, typically
  // polygon-only Gerber copper with no netlist (coupled-line filters, printed
  // antennas). All copper inside the box is modelled, floating islands
  // included; the box is the board cut-out and adjacent stack layers become
  // full reference planes. One to four manual ports are required: a coupled
  // filter uses two, while a single-ended antenna uses one (P2 off).
  function buildRegionProject(input) {
    const model = input.model;
    const stackup = input.stackup;
    const options = input.options || {};
    if (!model) throw new Error('No design is open.');
    if (!stackup) throw new Error('Choose a stackup for the NobuRF export.');
    const warnings = [];
    const k = mmPerUnit(model.units);
    const r = input.region;
    const vals = r && typeof r === 'object' ? [num(r.x0), num(r.y0), num(r.x1), num(r.y1)] : [NaN, NaN, NaN, NaN];
    if (!vals.every(Number.isFinite)) throw new Error('Region export needs input.region = {x0, y0, x1, y1} in millimetres.');
    const rg = {
      x0: Math.min(vals[0], vals[2]), y0: Math.min(vals[1], vals[3]),
      x1: Math.max(vals[0], vals[2]), y1: Math.max(vals[1], vals[3]),
    };
    if (!(rg.x1 - rg.x0 > 1e-9) || !(rg.y1 - rg.y0 > 1e-9)) throw new Error('Region export needs a non-empty rectangle.');
    const rawPorts = Array.isArray(options.ports)
      ? options.ports.filter(p => p && p.enabled !== false && Number.isFinite(num(p.x)) && Number.isFinite(num(p.y)))
      : null;
    if (!rawPorts || rawPorts.length < 1) throw new Error('Region export needs at least one enabled port in options.ports (x, y, layer, ref, z).');

    const designMax = (Object.values(model.layers || {}).filter(l => l && l.copper && !l.pseudo).length || model.maxLayer || 1);
    const built = buildStackup(stackup, options, warnings);
    const { stack, materials, copperNames, stackCu } = built;
    const dToStack = d => {
      const n = num(d);
      if (!Number.isFinite(n)) return null;
      return designToStackIndex(n, designMax, stackCu);
    };
    const traceLayerOf = dl => {
      const si = dToStack(dl);
      return (si && si >= 1 && si <= stackCu) ? { si, name: 'L' + si } : null;
    };
    const marginMm = Number.isFinite(num(options.marginMm)) && num(options.marginMm) >= 0 ? num(options.marginMm) : 0;
    const rect = { x0: rg.x0 - marginMm, y0: rg.y0 - marginMm, x1: rg.x1 + marginMm, y1: rg.y1 + marginMm };
    const boardPoly = [[rect.x0, rect.y0], [rect.x1, rect.y0], [rect.x1, rect.y1], [rect.x0, rect.y1]];
    const outline = boardPoly.map(p => [fmtLen(p[0]), fmtLen(p[1])]);

    const air = options.airMarginCells || {};
    const airCell = (v, d) => {
      const n = num(v);
      return Number.isFinite(n) ? Math.max(1, Math.min(1000, Math.round(n))) : d;
    };
    const pmlCells = (() => {
      const n = num(options.pmlCells);
      return Number.isFinite(n) ? Math.max(1, Math.min(64, Math.round(n))) : 8;
    })();
    const boundary = () => ({ type: 'pml', cells: pmlCells });
    let cellMm = Number.isFinite(num(options.cellMm)) && num(options.cellMm) > 0 ? num(options.cellMm) : 0.2;

    const geometry = {};
    for (const cn of copperNames) geometry[cn] = [];
    const maxShapes = Number.isFinite(num(options.maxShapes)) && num(options.maxShapes) >= 0 ? Math.floor(num(options.maxShapes)) : 4000;
    let shapeSeq = 0, shapeCount = 0, truncated = false;
    const pushShape = (layer, poly) => {
      if (!geometry[layer]) return false;
      if (shapeCount >= maxShapes) { truncated = true; return false; }
      const clean = cleanPoly(poly);
      if (clean.length < 3 || Math.abs(polyArea(clean)) < 1e-12) return false;
      const rounded = clean.map(p => [round(p[0], 4), round(p[1], 4)]);
      if (Math.abs(polyArea(rounded)) < 1e-9) return false;
      geometry[layer].push({ id: 's' + (++shapeSeq), op: 'add', polygon: rounded.map(p => [fmtLen(p[0]), fmtLen(p[1])]) });
      shapeCount++;
      return true;
    };
    const copperOf = L => !!(model.layers && model.layers[L] && model.layers[L].copper && !model.layers[L].pseudo);
    const boxOf = it => {
      let x0, y0, x1, y1;
      if (Array.isArray(it.bb) && it.bb.length === 4 && it.bb.every(v => Number.isFinite(num(v)))) {
        x0 = num(it.bb[0]) * k; y0 = num(it.bb[1]) * k; x1 = num(it.bb[2]) * k; y1 = num(it.bb[3]) * k;
      } else {
        const pts = flatPairs(it.pts, k);
        if (!pts.length) return null;
        x0 = Infinity; y0 = Infinity; x1 = -Infinity; y1 = -Infinity;
        for (const p of pts) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
        const h = (num(it.w) > 0 ? num(it.w) * k : 0) / 2;
        x0 -= h; y0 -= h; x1 += h; y1 += h;
      }
      return { x0, y0, x1, y1 };
    };

    const usedTraceLayers = new Map();
    const regionShapes = new Map(); // layer name -> copper shapes in mm, for gap/feature checks
    const warnedLayers = new Set();
    for (const it of (Array.isArray(model.items) ? model.items : [])) {
      if (!it || !copperOf(it.L)) continue;
      if (it.neg) { warnings.push(`Negative copper on design layer ${it.L} was skipped; the region export does not subtract knockout regions.`); continue; }
      if (it.t !== 'poly') continue;
      const info = traceLayerOf(it.L);
      if (!info) {
        if (!warnedLayers.has(it.L)) { warnedLayers.add(it.L); warnings.push(`Copper on design layer ${it.L} has no matching stackup copper layer; skipped.`); }
        continue;
      }
      const bb = boxOf(it);
      if (!bb) continue;
      if (bb.x1 < rect.x0 || bb.x0 > rect.x1 || bb.y1 < rect.y0 || bb.y0 > rect.y1) continue;
      const pts = flatPairs(it.pts, k);
      if (pts.length < 2) continue;
      const w = num(it.w) * k;
      const polys = [];
      if (it.fill || !(w > 0)) { if (pts.length >= 3) polys.push(pts); }
      else { for (let i = 0; i + 1 < pts.length; i++) { const sr = strokeRect(pts[i], pts[i + 1], w); if (sr.length) polys.push(sr); } }
      for (const poly of polys) {
        const clipped = clipPolyRect(poly, rect);
        if (clipped.length < 3) continue;
        if (pushShape(info.name, clipped)) {
          usedTraceLayers.set(it.L, info);
          let fx0 = Infinity, fy0 = Infinity, fx1 = -Infinity, fy1 = -Infinity;
          for (const p of clipped) { fx0 = Math.min(fx0, p[0]); fx1 = Math.max(fx1, p[0]); fy0 = Math.min(fy0, p[1]); fy1 = Math.max(fy1, p[1]); }
          const fullBoard = fx0 <= rect.x0 + 1e-9 && fx1 >= rect.x1 - 1e-9 && fy0 <= rect.y0 + 1e-9 && fy1 >= rect.y1 - 1e-9;
          if (!regionShapes.has(info.name)) regionShapes.set(info.name, []);
          regionShapes.get(info.name).push({
            poly: clipped, bb: [fx0, fy0, fx1, fy1], fullBoard, redundant: false,
          });
        }
        if (truncated) break;
      }
      if (truncated) break;
    }
    if (!usedTraceLayers.size) throw new Error('The region contains no copper to export.');
    if (truncated) warnings.push(`Geometry was capped at ${maxShapes} shapes.`);
    // Smallest edge-to-edge gap between distinct copper islands on each signal
    // layer. Coupled filters live or die by this gap: a cell wider than about
    // one gap cannot represent the coupling, so narrow the cell automatically
    // (the same way the net path narrows for narrow traces). Copper that
    // touches, overlaps or contains another shape is one conductor, not a gap:
    // KiCad Gerbers often carry a filled region plus a stroke tracing its
    // outline, and a naive edge distance between those gives a fake 0.127 mm gap.
    const segDist = (a, b, c, d) => {
      const pt = (p, q, r) => {
        const vx = r[0] - q[0], vy = r[1] - q[1], wx = p[0] - q[0], wy = p[1] - q[1];
        const l2 = vx * vx + vy * vy;
        const t = l2 > 0 ? Math.max(0, Math.min(1, (wx * vx + wy * vy) / l2)) : 0;
        return Math.hypot(p[0] - (q[0] + t * vx), p[1] - (q[1] + t * vy));
      };
      return Math.min(pt(a, c, d), pt(b, c, d), pt(c, a, b), pt(d, a, b));
    };
    const ORIENT_EPS = 1e-7;
    const orient = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const onSegment = (a, b, p) =>
      p[0] >= Math.min(a[0], b[0]) - ORIENT_EPS && p[0] <= Math.max(a[0], b[0]) + ORIENT_EPS &&
      p[1] >= Math.min(a[1], b[1]) - ORIENT_EPS && p[1] <= Math.max(a[1], b[1]) + ORIENT_EPS;
    // 2 = proper crossing; 1 = touching/overlapping at edges or vertices; 0 = disjoint.
    const segRelation = (a, b, c, d) => {
      const o1 = orient(a, b, c), o2 = orient(a, b, d), o3 = orient(c, d, a), o4 = orient(c, d, b);
      if (((o1 > ORIENT_EPS && o2 < -ORIENT_EPS) || (o1 < -ORIENT_EPS && o2 > ORIENT_EPS)) &&
          ((o3 > ORIENT_EPS && o4 < -ORIENT_EPS) || (o3 < -ORIENT_EPS && o4 > ORIENT_EPS))) return 2;
      if (Math.abs(o1) <= ORIENT_EPS && onSegment(a, b, c)) return 1;
      if (Math.abs(o2) <= ORIENT_EPS && onSegment(a, b, d)) return 1;
      if (Math.abs(o3) <= ORIENT_EPS && onSegment(c, d, a)) return 1;
      if (Math.abs(o4) <= ORIENT_EPS && onSegment(c, d, b)) return 1;
      return 0;
    };
    const polyRelation = (p, q) => {
      let rel = 0;
      for (let i = 0; i < p.length; i++) {
        const a = p[i], b = p[(i + 1) % p.length];
        for (let j = 0; j < q.length; j++) {
          const c = q[j], d = q[(j + 1) % q.length];
          const r = segRelation(a, b, c, d);
          if (r === 2) return 2;
          if (r === 1) rel = 1;
        }
      }
      // No edge crossing: one polygon inside the other counts as overlap too.
      if (pointInPolygon(q, p[0][0], p[0][1], 0) || pointInPolygon(p, q[0][0], q[0][1], 0)) return 2;
      return rel;
    };
    const bboxGap = (a, b) => {
      const dx = Math.max(0, a[0] - b[2], b[0] - a[2]);
      const dy = Math.max(0, a[1] - b[3], b[1] - a[3]);
      return Math.hypot(dx, dy);
    };
    const bboxArea = bb => Math.max(0, bb[2] - bb[0]) * Math.max(0, bb[3] - bb[1]);
    const bboxOverlapFrac = (a, b) => {
      const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
      const h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
      if (!(w > 0) || !(h > 0)) return 0;
      const small = Math.min(bboxArea(a), bboxArea(b));
      return small > 0 ? (w * h) / small : 0;
    };
    let minGapMm = Infinity;
    for (const shapes of regionShapes.values()) {
      for (let i = 0; i < shapes.length; i++) {
        const si = shapes[i], p = si.poly;
        for (let j = i + 1; j < shapes.length; j++) {
          const sj = shapes[j], q = sj.poly;
          const bg = bboxGap(si.bb, sj.bb);
          if (bg <= 1e-9) {
            const rel = polyRelation(p, q);
            if (rel !== 0) {
              // Overlapping copper is one conductor. A small shape that sits
              // mostly on a much larger shape is duplicate copper (typically a
              // 0.254 mm outline stroke over a filled region); do not let its
              // thin dimension set the minimum feature size either.
              if (bboxOverlapFrac(si.bb, sj.bb) >= 0.25) {
                const ai = bboxArea(si.bb), aj = bboxArea(sj.bb);
                if (ai >= 2 * aj) sj.redundant = true;
                else if (aj >= 2 * ai) si.redundant = true;
              }
              continue;
            }
          } else if (bg >= minGapMm) {
            continue; // polygons are at least bbox-gap apart; cannot lower minGapMm
          }
          for (let a = 0; a < p.length; a++) {
            const p0 = p[a], p1 = p[(a + 1) % p.length];
            for (let c = 0; c < q.length; c++) {
              const q0 = q[c], q1 = q[(c + 1) % q.length];
              const d = segDist(p0, p1, q0, q1);
              if (d > 1e-4 && d < minGapMm) minGapMm = d;
            }
          }
        }
      }
    }
    let minFeatureMm = Infinity;
    for (const shapes of regionShapes.values()) {
      for (const s of shapes) {
        if (s.fullBoard || s.redundant) continue;
        const short = Math.min(s.bb[2] - s.bb[0], s.bb[3] - s.bb[1]);
        if (short > 0 && short < minFeatureMm) minFeatureMm = short;
      }
    }
    let autoNarrowed = false;
    if (Number.isFinite(minGapMm) && minGapMm > 0) {
      // A cell of about 1.5 gaps or less resolves the coupling; align it to a
      // whole number of dielectric layers so the substrate thickness is not
      // snapped (0.254 mm on a 0.2 mm grid became one 0.2 mm cell and broke
      // the response on the 22 GHz filter). Keep at least 2 cells in the dielectric.
      const target = Math.max(0.005, Math.min(cellMm, minGapMm * 1.5));
      if (target < cellMm - 1e-9) {
        let chosen = target;
        let dielMm = 0;
        for (const l of stack) if (l.type === 'dielectric') dielMm += parseFloat(String(l.thickness)) || 0;
        if (dielMm > 0) {
          const n = Math.max(2, Math.ceil(dielMm / target - 1e-9));
          const aligned = dielMm / n;
          if (aligned <= cellMm + 1e-9) chosen = aligned;
        }
        warnings.push(`Mesh cell narrowed from ${fmtLen(cellMm)} to ${fmtLen(chosen)} to resolve the ${fmtLen(minGapMm)} copper gap.`);
        cellMm = Math.round(chosen * 1e12) / 1e12;
        autoNarrowed = true;
      }
    }
    if (!autoNarrowed && Number.isFinite(minFeatureMm) && minFeatureMm > 0 && cellMm > 0.5 * minFeatureMm) {
      const half = Math.max(0.01, minFeatureMm / 2);
      warnings.push(`Mesh cell ${fmtLen(cellMm)} is too coarse for the smallest copper feature ${fmtLen(minFeatureMm)} on the signal layers; use ${fmtLen(half)} (half the feature) or finer.`);
    }
    if (!autoNarrowed && Number.isFinite(minGapMm) && minGapMm > 0 && cellMm > minGapMm * 1.5) {
      warnings.push(`Mesh cell ${fmtLen(cellMm)} is wider than the ${fmtLen(minGapMm)} copper gap; coupled lines may not couple correctly. Use about ${fmtLen(Math.max(0.005, minGapMm / 2))} mm.`);
    }

    const groundLayers = new Map();
    for (const info of usedTraceLayers.values()) {
      for (const adj of [info.si - 1, info.si + 1]) {
        if (adj < 1 || adj > stackCu) continue;
        const name = 'L' + adj;
        if (!groundLayers.has(name)) groundLayers.set(name, adj);
      }
    }
    for (const [d] of usedTraceLayers) {
      const info = traceLayerOf(d);
      if (info && groundLayers.has(info.name)) {
        warnings.push(`Copper layer ${info.name} carries both a trace and an adjacent reference plane; ground omitted there.`);
        groundLayers.delete(info.name);
      }
    }
    for (const name of groundLayers.keys()) pushShape(name, boardPoly);

    const ports = [];
    const portZ = Number.isFinite(num(options.portZ)) && num(options.portZ) > 0 ? num(options.portZ) : 50;
    const deembedMm = Number.isFinite(num(options.deembedMm)) && num(options.deembedMm) > 0 ? num(options.deembedMm) : 0;
    const signalDesignLayers = [...usedTraceLayers.keys()];
    const addPort = (id, x, y, designLayer, refDesignLayer, zOhm) => {
      const info = traceLayerOf(designLayer);
      if (!info) return false;
      const si = info.si;
      let refSi;
      if (designMax <= 1) refSi = si === 1 ? 2 : 1;
      else if (Number.isFinite(num(refDesignLayer))) refSi = dToStack(refDesignLayer);
      else refSi = si === 1 ? 2 : si - 1;
      if (!refSi || refSi === si || refSi < 1 || refSi > stackCu) return false;
      const traceName = 'L' + si, refName = 'L' + refSi;
      const between = si > refSi ? [traceName, refName] : [refName, traceName];
      const z = Number.isFinite(num(zOhm)) && num(zOhm) > 0 ? num(zOhm) : portZ;
      const p = { id, x: fmtLen(x), y: fmtLen(y), between, reference_impedance_ohm: round(z, 3) };
      if (deembedMm > 0) p.deembed = { length: fmtLen(deembedMm) };
      ports.push(p);
      return true;
    };
    if (rawPorts.length > 4) {
      const extra = rawPorts.length - 4;
      warnings.push(`Region export supports at most four enabled ports; ${extra} extra port${extra === 1 ? ' was' : 's were'} ignored.`);
    }
    rawPorts.slice(0, 4).forEach((cp, i) => {
      const id = 'p' + (i + 1);
      const x = num(cp.x), y = num(cp.y);
      let portLayer = cp.layer;
      if ((portLayer === undefined || portLayer === null || portLayer === '' || !Number.isFinite(num(portLayer))) && signalDesignLayers.length === 1) portLayer = signalDesignLayers[0];
      if (x < rect.x0 || x > rect.x1 || y < rect.y0 || y > rect.y1) warnings.push(`Port ${id} (${fmtLen(x)}, ${fmtLen(y)}) lies outside the board cut-out.`);
      if (!addPort(id, x, y, portLayer, cp.ref, cp.z)) warnings.push(`Port ${id} could not be placed on design layer ${portLayer == null || portLayer === '' ? 'auto' : portLayer} over reference ${cp.ref == null ? 'auto' : cp.ref}; skipped.`);
    });
    for (let i = 0; i < ports.length; i++) {
      for (let j = i + 1; j < ports.length; j++) {
        if (ports[i].x === ports[j].x && ports[i].y === ports[j].y) {
          warnings.push(`${ports[i].id.toUpperCase()} and ${ports[j].id.toUpperCase()} are on the same point; two ports may not share a grid node.`);
        }
      }
    }
    if (ports.length < 1) throw new Error('Region export needs at least one port on a valid signal copper layer with a reference plane.');

    const toGhz = (hz, d) => { const x = num(hz); return Number.isFinite(x) && x > 0 ? x / 1e9 : d; };
    let fMinGhz = options.f_min_ghz !== undefined ? num(options.f_min_ghz) : options.fmin !== undefined ? toGhz(options.fmin, 0.1) : options.fMinHz !== undefined ? toGhz(options.fMinHz, 0.1) : 0.1;
    let fMaxGhz = options.f_max_ghz !== undefined ? num(options.f_max_ghz) : options.fmax !== undefined ? toGhz(options.fmax, 3) : options.fMaxHz !== undefined ? toGhz(options.fMaxHz, 3) : 3;
    if (!Number.isFinite(fMinGhz)) fMinGhz = 0.1;
    if (!Number.isFinite(fMaxGhz)) fMaxGhz = 3;
    fMinGhz = Math.max(0.01, Math.min(1000, round(fMinGhz, 6)));
    fMaxGhz = Math.max(0.01, Math.min(1000, round(fMaxGhz, 6)));
    if (fMaxGhz <= fMinGhz) throw new Error(`f_max_ghz (${fMaxGhz}) must be above f_min_ghz (${fMinGhz}).`);
    // Far field is optional and only meaningful for an open structure such as
    // an antenna; a single port (P2 off) is enough. CAMView passes the
    // frequencies it wants in options.far_field_ghz.
    const ffRaw = options.far_field_ghz !== undefined ? options.far_field_ghz : options.farFieldGhz;
    const farFieldGhz = [];
    if (ffRaw !== undefined && ffRaw !== null) {
      for (const v of (Array.isArray(ffRaw) ? ffRaw : [ffRaw])) {
        const f = num(v);
        if (Number.isFinite(f) && f >= fMinGhz && f <= fMaxGhz) {
          const r6 = round(f, 6);
          if (!farFieldGhz.includes(r6)) farFieldGhz.push(r6);
        } else warnings.push(`Skipped far_field_ghz ${v}: outside the ${fMinGhz}..${fMaxGhz} GHz band.`);
      }
    }
    let nFreq = options.nFreq !== undefined ? options.nFreq : options.n_freq;
    nFreq = Number.isFinite(num(nFreq)) ? Math.round(num(nFreq)) : 41;
    nFreq = Math.max(2, Math.min(10000, nFreq));
    const stopIn = options.stop || {};
    const energy = (() => { const v = stopIn.energy_decay_db !== undefined ? stopIn.energy_decay_db : options.energyDecayDb; const n = num(v); return Number.isFinite(n) ? Math.max(1, Math.min(200, n)) : 40; })();
    const maxSteps = (() => { const v = stopIn.max_steps !== undefined ? stopIn.max_steps : options.maxSteps; const n = num(v); return Number.isFinite(n) ? Math.max(1, Math.min(10000000, Math.round(n))) : 20000; })();
    const lossRefRaw = options.lossReferenceGhz !== undefined ? options.lossReferenceGhz : stackup.erFreq;
    const lossRef = (() => { const n = num(lossRefRaw); return Number.isFinite(n) && n > 0 ? Math.max(0.01, Math.min(1000, round(n, 6))) : 1; })();
    const rawName = String(options.name != null ? options.name : 'camview region').replace(/[\u0000-\u001f\u007f]/g, ' ').trim() || 'camview region';
    const outputs = { zin_at_ghz: [] };
    if (farFieldGhz.length) outputs.far_field_ghz = farFieldGhz;

    const project = {
      noburf_project: 1,
      name: rawName,
      variables: {},
      materials,
      stackup: stack,
      board: { outline },
      geometry,
      ports,
      boundaries: { x_min: boundary(), x_max: boundary(), y_min: boundary(), y_max: boundary(), z_min: boundary(), z_max: boundary() },
      mesh: {
        cell: fmtLen(cellMm),
        ...(options.conformal ? { conformal: true } : {}),
        air_margin_cells: { xy: airCell(air.xy, 6), below: airCell(air.below, 12), above: airCell(air.above, 20) },
      },
      analysis: {
        f_min_ghz: fMinGhz, f_max_ghz: fMaxGhz, n_freq: nFreq, loss_reference_ghz: lossRef,
        stop: { energy_decay_db: round(energy, 3), max_steps: maxSteps },
      },
      outputs,
    };
    if (designMax !== stackCu) warnings.push(`Design has ${designMax} copper layers and the stackup has ${stackCu}; top and bottom design layers are mapped to the outer copper layers.`);
    return { project, warnings, stats: { copperShapes: shapeCount, layers: copperNames.filter(n => geometry[n] && geometry[n].length > 0) } };
  }

  function buildProject(input = {}) {
    if (input.region !== undefined && input.region !== null) return buildRegionProject(input);
    const model = input.model;
    const stackup = input.stackup;
    const report = input.report || null;
    const options = input.options || {};
    const item = input.item || null;
    const explicitNet = input.net !== undefined && input.net !== null ? input.net : null;
    const net = explicitNet || (item && item.net) || (report && report.net) || null;
    const onlyItem = !explicitNet && !!item;
    if (!model) throw new Error('No design is open.');
    if (!stackup) throw new Error('Choose a stackup for the NobuRF export.');

    const SIM = getSim();
    const warnings = [];
    const k = mmPerUnit(model.units);
    const segments = normalizeSegments(input, report, SIM, model, net, item, onlyItem, warnings);

    const designMax = report && report.designCopper
      ? report.designCopper
      : (Object.values(model.layers || {}).filter(l => l && l.copper && !l.pseudo).length || model.maxLayer || 2);
    const built = buildStackup(stackup, options, warnings);
    const { stack, materials, copperNames, stackCu } = built;

    const dToStack = d => {
      const n = num(d);
      if (!Number.isFinite(n)) return null;
      return designToStackIndex(n, designMax, stackCu);
    };
    const traceLayerOf = designLayer => {
      const si = dToStack(designLayer);
      if (!si || si < 1 || si > stackCu) return null;
      return { si, name: 'L' + si };
    };

    // Manual ports (CAMView's P1/P2): expand the cut-out so a port placed
    // a little off the trace still lies inside the board rectangle.
    const rawPorts = Array.isArray(options.ports)
      ? options.ports.filter(p => p && p.enabled !== false && Number.isFinite(num(p.x)) && Number.isFinite(num(p.y)))
      : null;
    // Auto ports come from CAMView's UI path endpoints. Let the builder place
    // them itself: it walks inward off the trace end and picks the open ends
    // of a looped/multi-chain net, so they land strictly on copper.
    const autoPortsOnly = !!(rawPorts && rawPorts.length && rawPorts.every(p => p.auto === true));
    const autoPortCount = autoPortsOnly ? rawPorts.length : null;
    const customPorts = autoPortsOnly ? null : rawPorts;

    // Board outline: rectangle around the trace bbox plus margin.
    const marginMm = Number.isFinite(num(options.marginMm)) && num(options.marginMm) >= 0 ? num(options.marginMm) : 3;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, maxHalf = 0;
    for (const s of segments) {
      maxHalf = Math.max(maxHalf, s.widthMm / 2);
      for (const part of s.parts) {
        for (let i = 0; i + 1 < part.length; i += 2) {
          const x = part[i], y = part[i + 1];
          if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (customPorts) {
      for (const p of customPorts) {
        const x = num(p.x), y = num(p.y);
        if (!Number.isFinite(minX)) { minX = maxX = x; minY = maxY = y; }
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    }
    if (!Number.isFinite(minX)) throw new Error('The routed trace has no usable coordinates.');
    const rect = {
      x0: minX - maxHalf - marginMm, y0: minY - maxHalf - marginMm,
      x1: maxX + maxHalf + marginMm, y1: maxY + maxHalf + marginMm,
    };
    const boardPoly = [[rect.x0, rect.y0], [rect.x1, rect.y0], [rect.x1, rect.y1], [rect.x0, rect.y1]];
    const outline = boardPoly.map(p => [fmtLen(p[0]), fmtLen(p[1])]);

    // Mesh options and cell: default 0.2 mm, narrowed when the trace would be
    // less than ~1.5 cells wide (so a port node has copper on both sides).
    const air = options.airMarginCells || {};
    const airCell = (v, d) => {
      const n = num(v);
      if (!Number.isFinite(n)) return d;
      return Math.max(1, Math.min(1000, Math.round(n)));
    };
    const pmlCells = (() => {
      const n = num(options.pmlCells);
      if (!Number.isFinite(n)) return 8;
      return Math.max(1, Math.min(64, Math.round(n)));
    })();
    const boundary = () => ({ type: 'pml', cells: pmlCells });
    const minWidth = Math.min(...segments.map(s => s.widthMm));
    const requestedCell = Number.isFinite(num(options.cellMm)) && num(options.cellMm) > 0 ? num(options.cellMm) : 0.2;
    const meshEstimate = cell => {
      let stackMm = 0;
      for (const l of stack) stackMm += parseFloat(String(l.thickness)) || 0;
      const nx = Math.max(1, Math.ceil((rect.x1 - rect.x0) / cell)) + 2 * (airCell(air.xy, 6) + pmlCells);
      const ny = Math.max(1, Math.ceil((rect.y1 - rect.y0) / cell)) + 2 * (airCell(air.xy, 6) + pmlCells);
      const nz = Math.max(1, Math.ceil(stackMm / cell)) + airCell(air.below, 12) + airCell(air.above, 20) + 2 * pmlCells;
      return nx * ny * nz;
    };
    let cellMm = requestedCell;
    if (minWidth > 0 && cellMm > minWidth / MIN_TRACE_CELLS + 1e-12) {
      const target = Math.max(0.01, minWidth / 2);
      if (target < cellMm) {
        let chosen = target;
        let guard = false;
        if (meshEstimate(target) > BUILD_MESH_BUDGET) {
          guard = true;
          const relaxed = [
            Math.max(0.01, minWidth / MIN_TRACE_CELLS),
            Math.max(0.01, minWidth / 1.25),
            cellMm,
          ];
          chosen = relaxed.find(c => meshEstimate(c) <= BUILD_MESH_BUDGET) || relaxed[relaxed.length - 1];
        }
        if (chosen < cellMm) {
          cellMm = chosen;
          warnings.push(`Mesh cell narrowed from ${fmtLen(requestedCell)} to ${fmtLen(cellMm)} for the ${fmtLen(minWidth)} trace width.`);
        }
        if (guard && chosen > target) {
          warnings.push(`Mesh cell kept at ${fmtLen(cellMm)} instead of ${fmtLen(target)} to stay within the ~${(BUILD_MESH_BUDGET / 1e6).toFixed(1)}M cell budget for a browser solve.`);
        }
      }
    }

    // Geometry, one entry per copper layer (NobuRF requires every copper layer).
    const geometry = {};
    for (const n of copperNames) geometry[n] = [];
    const maxShapes = Number.isFinite(num(options.maxShapes)) && num(options.maxShapes) >= 0
      ? Math.floor(num(options.maxShapes)) : DEFAULT_MAX_SHAPES;
    let shapeSeq = 0, optionalShapes = 0, optionalTruncated = false;
    const pushShape = (layer, poly, op = 'add', optional = false) => {
      if (!geometry[layer]) return false;
      const clean = cleanPoly(poly);
      if (clean.length < 3 || Math.abs(polyArea(clean)) < 1e-12) return false;
      // Lengths are written with 4 decimals; a sliver that has area before
      // rounding can collapse to a zero-area polygon in the document. Check
      // the area of the rounded points so the schema never rejects it.
      const rounded = clean.map(p => [round(p[0], 4), round(p[1], 4)]);
      if (Math.abs(polyArea(rounded)) < 1e-9) return false;
      if (optional && optionalShapes >= maxShapes) { optionalTruncated = true; return false; }
      geometry[layer].push({
        id: 's' + (++shapeSeq),
        op,
        polygon: rounded.map(p => [fmtLen(p[0]), fmtLen(p[1])]),
      });
      if (optional) optionalShapes++;
      return true;
    };

    const usedTraceLayers = new Map();  // design layer -> { si, name }
    const skippedTraceLayers = new Set();
    for (const s of segments) {
      const info = traceLayerOf(s.layer);
      if (!info) {
        if (!skippedTraceLayers.has(s.layer)) {
          skippedTraceLayers.add(s.layer);
          warnings.push(`Trace on design layer ${s.layer} has no matching stackup copper layer; skipped.`);
        }
        continue;
      }
      usedTraceLayers.set(s.layer, info);
    }
    if (!usedTraceLayers.size) throw new Error('The selected trace does not map to any copper layer in the stackup.');

    // Reference planes: a full-board ground on the copper layers adjacent to
    // the trace layer(s). Inner layers get both neighbours, outer layers one.
    const groundLayers = new Map();
    for (const info of usedTraceLayers.values()) {
      for (const adj of [info.si - 1, info.si + 1]) {
        if (adj < 1 || adj > stackCu) continue;
        const name = 'L' + adj;
        if (!groundLayers.has(name)) groundLayers.set(name, adj);
      }
    }
    for (const [d] of usedTraceLayers) {
      const info = traceLayerOf(d);
      if (info && groundLayers.has(info.name)) {
        warnings.push(`Copper layer ${info.name} carries both a trace and an adjacent reference plane; ground omitted there.`);
        groundLayers.delete(info.name);
      }
    }
    if (!groundLayers.size) {
      warnings.push('No adjacent copper layer is free to act as a reference plane for the selected net.');
    }

    // Selected trace copper: always complete, independent of the shape cap.
    for (const s of segments) {
      const info = traceLayerOf(s.layer);
      if (!info || skippedTraceLayers.has(s.layer)) continue;
      for (const part of s.parts) {
        for (const r of strokePolys(part, s.widthMm)) {
          const clipped = clipPolyRect(r, rect);
          if (clipped.length >= 3) pushShape(info.name, clipped);
        }
      }
    }
    // Ground planes are essential and always emitted.
    for (const name of groundLayers.keys()) {
      pushShape(name, boardPoly);
    }

    // Routed-path endpoints on different layers need a via to connect the
    // exported copper; NobuRF models each via as a metal barrel between two
    // copper layers. Cluster coincident endpoints across the selected path,
    // including chains whose segments are not consecutive in path order.
    const viaTol = Math.max(1e-4, cellMm * 0.5);
    const endpointParts = [];
    segments.forEach((seg, segIndex) => {
      const info = traceLayerOf(seg.layer);
      if (!info) return;
      seg.parts.forEach((part, partIndex) => {
        if (!part || part.length < 4) return;
        endpointParts.push({
          x: part[0], y: part[1], layer: seg.layer, si: info.si,
          part, fromEnd: false, segIndex, partIndex,
        });
        const n = part.length;
        endpointParts.push({
          x: part[n - 2], y: part[n - 1], layer: seg.layer, si: info.si,
          part, fromEnd: true, segIndex, partIndex,
        });
      });
    });
    const endpointClusters = [];
    for (const ep of endpointParts) {
      let cl = endpointClusters.find(c => Math.hypot(c.x - ep.x, c.y - ep.y) <= viaTol);
      if (!cl) {
        cl = { x: ep.x, y: ep.y, sis: new Set(), endpoints: [] };
        endpointClusters.push(cl);
      }
      cl.sis.add(ep.si);
      cl.endpoints.push(ep);
      ep.cluster = cl;
    }
    for (const cl of endpointClusters) {
      if (!cl.endpoints.length) continue;
      let sx = 0, sy = 0;
      for (const ep of cl.endpoints) { sx += ep.x; sy += ep.y; }
      cl.x = sx / cl.endpoints.length;
      cl.y = sy / cl.endpoints.length;
    }

    const findDesignDrill = (x, y) => {
      const searchTol = Math.max(0.05, Math.min(0.5, cellMm * 1.5));
      let bestNet = null, bestAny = null;
      const better = (cand, cur) => !cur || cand.rank < cur.rank || (cand.rank === cur.rank && cand.d < cur.d);
      for (const it of (Array.isArray(model.items) ? model.items : [])) {
        if (!it || it.t !== 'circ') continue;
        const isDrill = it.L === 'DRILL' || it.cls === 'drill';
        if (isDrill && it.plated === false) continue;
        const isViaPad = !isDrill && it.cls === 'via';
        if (!isDrill && !isViaPad) continue;
        let cx, cy;
        if (Number.isFinite(num(it.cx)) && Number.isFinite(num(it.cy))) {
          cx = num(it.cx) * k; cy = num(it.cy) * k;
        } else if (Array.isArray(it.bb) && it.bb.length === 4 && it.bb.every(v => Number.isFinite(num(v)))) {
          cx = (num(it.bb[0]) + num(it.bb[2])) / 2 * k;
          cy = (num(it.bb[1]) + num(it.bb[3])) / 2 * k;
        } else continue;
        const d = Math.hypot(cx - x, cy - y);
        if (d > searchTol) continue;
        let dia = Number.isFinite(num(it.drill)) ? num(it.drill) * k : 0;
        if (!(dia > 0) && Number.isFinite(num(it.r))) dia = num(it.r) * 2 * k;
        if (!(dia > 0)) continue;
        const cand = { d, dia, rank: isDrill ? 0 : 1 };
        if (net != null && it.net === net && better(cand, bestNet)) bestNet = cand;
        if (better(cand, bestAny)) bestAny = cand;
      }
      return bestNet || bestAny;
    };

    const vias = [];
    const viaInfo = [];
    let viaSeq = 0;
    for (const cl of endpointClusters) {
      if (cl.sis.size < 2) continue;
      const layers = [...cl.sis].sort((a, b) => a - b);
      const top = layers[0], bottom = layers[layers.length - 1];
      if (top === bottom) continue;
      const design = findDesignDrill(cl.x, cl.y);
      let drill = design && design.dia > 0 ? design.dia : 0.4;
      drill = Math.max(0.05, Math.min(2, round(drill, 4)));
      const via = {
        id: 'v' + (++viaSeq),
        x: fmtLen(cl.x),
        y: fmtLen(cl.y),
        drill: fmtLen(drill),
        between: ['L' + bottom, 'L' + top],
      };
      let antipadDia = 0;
      if (Math.abs(bottom - top) > 1) {
        // Clear any intervening plane/copper so the barrel does not short it.
        antipadDia = round(Math.max(drill * 2, drill + 4 * cellMm), 4);
        via.antipad = fmtLen(antipadDia);
      }
      vias.push(via);
      viaInfo.push({
        x: cl.x, y: cl.y, radius: drill / 2,
        clearRadius: (antipadDia > 0 ? antipadDia : drill) / 2,
      });
    }
    if (vias.length) warnings.push(`Added ${vias.length} via${vias.length === 1 ? '' : 's'} for routed layer transitions of the selected net.`);

    // If the routed path returns to its start, its first/last endpoints are the
    // same point; pick the two open ends of the endpoint graph instead.
    let openEnds = null;
    const rawStartPart = segments[0].parts[0];
    const rawEndPart = segments[segments.length - 1].parts[segments[segments.length - 1].parts.length - 1];
    const rawSame = rawStartPart && rawEndPart && rawStartPart.length >= 4 && rawEndPart.length >= 4 &&
      Math.hypot(rawStartPart[0] - rawEndPart[rawEndPart.length - 2], rawStartPart[1] - rawEndPart[rawEndPart.length - 1]) <= viaTol;
    const componentCount = (() => {
      const parent = new Map();
      const find = a => {
        while (parent.get(a) !== a) { parent.set(a, parent.get(parent.get(a))); a = parent.get(a); }
        return a;
      };
      const union = (a, b) => {
        const ra = find(a), rb = find(b);
        if (ra !== rb) parent.set(ra, rb);
      };
      for (const cl of endpointClusters) parent.set(cl, cl);
      const byPart = new Map();
      for (const ep of endpointParts) {
        const key = ep.segIndex + ':' + ep.partIndex;
        if (!byPart.has(key)) byPart.set(key, []);
        byPart.get(key).push(ep);
      }
      for (const eps of byPart.values()) {
        if (eps.length >= 2) union(eps[0].cluster, eps[eps.length - 1].cluster);
      }
      const roots = new Set(endpointClusters.map(c => find(c)));
      return roots.size;
    })();
    if (componentCount > 1 && segments.length > 1) {
      warnings.push(`The selected net has ${componentCount} disconnected routed chain${componentCount === 1 ? '' : 's'} after layer vias; connections through component pads are not modelled in the 3D export.`);
    }
    if (rawSame) {
      const open = endpointClusters
        .filter(c => c.endpoints.length === 1)
        .map(c => c.endpoints[0]);
      if (open.length >= 2) {
        let best = null, bestD = -1;
        for (let i = 0; i < open.length; i++) {
          for (let j = i + 1; j < open.length; j++) {
            const d = Math.hypot(open[i].x - open[j].x, open[i].y - open[j].y);
            if (d > bestD) { bestD = d; best = [open[i], open[j]]; }
          }
        }
        if (best) openEnds = best;
      }
    }

    // Ports: one lumped port at each end of the routed path, placed strictly
    // inside the trace copper, at least 1.5 mesh cells in from the end.
    const ports = [];
    const portZ = Number.isFinite(num(options.portZ)) && num(options.portZ) > 0 ? num(options.portZ) : 50;
    const deembedMm = Number.isFinite(num(options.deembedMm)) && num(options.deembedMm) > 0 ? num(options.deembedMm) : 0;
    const groundSet = new Set(groundLayers.keys());
    const traceCopperAt = (designLayer, x, y) => {
      for (const s of segments) {
        if (s.layer !== designLayer) continue;
        for (const part of s.parts) {
          for (const r of strokePolys(part, s.widthMm)) {
            if (pointInPolygon(r, x, y, 1e-6)) return true;
          }
        }
      }
      return false;
    };
    const autoRefLayer = si => {
      const cands = [];
      if (si - 1 >= 1 && groundSet.has('L' + (si - 1))) cands.push(si - 1);
      if (si + 1 <= stackCu && groundSet.has('L' + (si + 1))) cands.push(si + 1);
      if (cands.length) return cands[0];
      let best = null, bestDist = Infinity;
      for (const [, idx] of groundLayers) {
        const d = Math.abs(idx - si);
        if (d < bestDist) { bestDist = d; best = idx; }
      }
      return best;
    };
    const samePortPoint = (a, b) => Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6;
    const addPort = (id, x, y, designLayer, refDesignLayer, zOhm) => {
      const info = traceLayerOf(designLayer);
      if (!info) return false;
      const si = info.si;
      let refSi;
      if (Number.isFinite(num(refDesignLayer))) refSi = dToStack(refDesignLayer);
      else {
        refSi = autoRefLayer(si);
        if (refSi && Math.abs(refSi - si) > 1) {
          warnings.push(`Port ${id} has no adjacent reference plane to L${si}; using L${refSi}.`);
        }
      }
      if (!refSi || refSi === si || refSi < 1 || refSi > stackCu) return false;
      const traceName = 'L' + si, refName = 'L' + refSi;
      // between: [lower layer, upper layer]. Stack indices grow downward, so
      // the larger index is the lower layer (top microstrip: [gnd L2, top L1]).
      const between = si > refSi ? [traceName, refName] : [refName, traceName];
      const z = Number.isFinite(num(zOhm)) && num(zOhm) > 0 ? num(zOhm) : portZ;
      const p = {
        id,
        x: fmtLen(x),
        y: fmtLen(y),
        between,
        reference_impedance_ohm: round(z, 3),
      };
      if (deembedMm > 0) p.deembed = { length: fmtLen(deembedMm) };
      ports.push(p);
      return true;
    };
    if (customPorts && customPorts.length) {
      const used = customPorts.slice(0, 4);
      used.forEach((cp, i) => {
        const id = 'p' + (i + 1);
        const x = num(cp.x), y = num(cp.y);
        if (x < rect.x0 || x > rect.x1 || y < rect.y0 || y > rect.y1) {
          warnings.push(`Port ${id} (${fmtLen(x)}, ${fmtLen(y)}) lies outside the board cut-out.`);
        }
        if (!traceCopperAt(cp.layer, x, y)) {
          warnings.push(`Port ${id} (${fmtLen(x)}, ${fmtLen(y)}) is not strictly inside the selected trace copper on design layer ${cp.layer}; it may not drive copper in the FDTD grid.`);
        }
        for (const v of viaInfo) {
          if (Math.hypot(x - v.x, y - v.y) <= v.clearRadius + cellMm * 0.5) {
            warnings.push(`Port ${id} is within the clearance of a via at (${fmtLen(v.x)}, ${fmtLen(v.y)}); NobuRF may reject shared grid edges.`);
            break;
          }
        }
        const dup = ports.find(p => Math.abs(num(p.x) - x) < 1e-6 && Math.abs(num(p.y) - y) < 1e-6);
        if (dup) {
          warnings.push(`Port ${id} shares a point with port ${dup.id}; two ports may not share a grid node, so ${id} was skipped.`);
          return;
        }
        if (!addPort(id, x, y, cp.layer, cp.ref, cp.z)) {
          warnings.push(`Port ${id} could not be placed on design layer ${cp.layer} over reference ${cp.ref == null ? 'auto' : cp.ref}; skipped.`);
        }
      });
    } else {
      const bendClear = 0.75 * cellMm;
      const nearViaRadius = pt => {
        let r = 0;
        for (const v of viaInfo) {
          if (Math.hypot(v.x - pt[0], v.y - pt[1]) <= viaTol) r = Math.max(r, v.clearRadius);
        }
        return r;
      };
      const inwardCopper = end => {
        const baseDist = Math.max(1.5 * cellMm, nearViaRadius([end.x, end.y]) + 1.5 * cellMm);
        let pt = null;
        for (let k = 0; k <= 12; k++) {
          const q = pointInward(end.part, end.fromEnd, baseDist + k * 0.5 * cellMm, bendClear);
          if (!q) break;
          pt = q;
          if (traceCopperAt(end.layer, q[0], q[1])) return { pt: q, inside: true, baseDist };
        }
        return { pt, inside: false, baseDist };
      };
      const startSeg = segments[0];
      const endSeg = segments[segments.length - 1];
      const regularEnd = (seg, fromEnd) => {
        const part = fromEnd ? seg.parts[seg.parts.length - 1] : seg.parts[0];
        if (!part || part.length < 4) return null;
        const n = part.length;
        return {
          part, layer: seg.layer, fromEnd,
          x: fromEnd ? part[n - 2] : part[0],
          y: fromEnd ? part[n - 1] : part[1],
        };
      };
      const end1 = openEnds ? {
        part: openEnds[0].part, layer: openEnds[0].layer, fromEnd: openEnds[0].fromEnd,
        x: openEnds[0].x, y: openEnds[0].y,
      } : regularEnd(startSeg, false);
      const end2 = openEnds ? {
        part: openEnds[1].part, layer: openEnds[1].layer, fromEnd: openEnds[1].fromEnd,
        x: openEnds[1].x, y: openEnds[1].y,
      } : regularEnd(endSeg, true);
      let placedP1 = null;
      if (end1) {
        const r = inwardCopper(end1);
        if (!r.pt) warnings.push('The routed path has no start point; the start port was skipped.');
        else {
          if (!r.inside) {
            warnings.push(`Port p1 (${fmtLen(r.pt[0])}, ${fmtLen(r.pt[1])}) is not strictly inside the selected trace copper on design layer ${end1.layer}; it may not drive copper in the FDTD grid.`);
          }
          if (addPort('p1', r.pt[0], r.pt[1], end1.layer)) placedP1 = r.pt;
          else warnings.push('Could not place the start port.');
        }
      } else warnings.push('The routed path has no start point; the start port was skipped.');
      if (end2 && autoPortCount !== 1) {
        let r = inwardCopper(end2);
        if (r.pt && placedP1 && samePortPoint(r.pt, placedP1)) {
          // Distinct endpoints can still give one point (a path that returns
          // to its start); walk further along the end trace until distinct.
          for (let k = 1; k <= 12; k++) {
            const q = pointInward(end2.part, end2.fromEnd, r.baseDist + k * 0.5 * cellMm, bendClear);
            if (!q) break;
            if (!samePortPoint(q, placedP1)) {
              r = { pt: q, inside: traceCopperAt(end2.layer, q[0], q[1]), baseDist: r.baseDist };
              break;
            }
          }
        }
        if (!r.pt) warnings.push('The routed path has no end point; the end port was skipped.');
        else if (placedP1 && samePortPoint(r.pt, placedP1)) {
          warnings.push('The routed path ends where it starts; the second port was skipped (two ports may not share a grid node).');
        } else {
          if (!r.inside) {
            warnings.push(`Port p2 (${fmtLen(r.pt[0])}, ${fmtLen(r.pt[1])}) is not strictly inside the selected trace copper on design layer ${end2.layer}; it may not drive copper in the FDTD grid.`);
          }
          if (!addPort('p2', r.pt[0], r.pt[1], end2.layer)) warnings.push('Could not place the end port.');
        }
      } else warnings.push('The routed path has no end point; the end port was skipped.');
    }
    if (!ports.length) throw new Error('The routed path has no endpoints to place a NobuRF port.');

    // Other copper items inside the crop box (other nets, pours). Only this
    // optional copper is capped; the selected trace and ground planes above
    // are never dropped.
    const selectedNet = onlyItem ? null : net;
    const copperOf = L => !!(model.layers && model.layers[L] && model.layers[L].copper && !model.layers[L].pseudo);
    const boxOf = it => {
      let x0, y0, x1, y1;
      if (Array.isArray(it.bb) && it.bb.length === 4 && it.bb.every(v => Number.isFinite(num(v)))) {
        x0 = num(it.bb[0]) * k; y0 = num(it.bb[1]) * k;
        x1 = num(it.bb[2]) * k; y1 = num(it.bb[3]) * k;
      } else {
        const pts = flatPairs(it.pts, k);
        if (!pts.length) return null;
        x0 = Infinity; y0 = Infinity; x1 = -Infinity; y1 = -Infinity;
        for (const p of pts) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
        const h = (num(it.w) > 0 ? num(it.w) * k : 0) / 2;
        x0 -= h; y0 -= h; x1 += h; y1 += h;
      }
      return { x0, y0, x1, y1 };
    };
    if (Array.isArray(model.items)) {
      for (const it of model.items) {
        if (!it || it === item || it.t !== 'poly' || it.neg) continue;
        if (selectedNet && it.net === selectedNet) continue;
        if (!copperOf(it.L)) continue;
        const info = traceLayerOf(it.L);
        if (!info) continue;
        if (groundSet.has(info.name)) continue; // already a full ground plane
        const bb = boxOf(it);
        if (!bb) continue;
        if (bb.x1 < rect.x0 || bb.x0 > rect.x1 || bb.y1 < rect.y0 || bb.y0 > rect.y1) continue;
        const pts = flatPairs(it.pts, k);
        if (pts.length < 2) continue;
        const w = num(it.w) * k;
        const polys = [];
        if (it.fill || !(w > 0)) {
          if (pts.length >= 3) polys.push(pts);
        } else {
          for (let i = 0; i + 1 < pts.length; i++) {
            const r = strokeRect(pts[i], pts[i + 1], w);
            if (r.length) polys.push(r);
          }
        }
        for (const poly of polys) {
          const clipped = clipPolyRect(poly, rect);
          if (clipped.length >= 3) pushShape(info.name, clipped, 'add', true);
          if (optionalTruncated) break;
        }
        if (optionalTruncated) break;
      }
    }
    if (optionalTruncated) {
      warnings.push(`Geometry of other-net copper was capped at ${maxShapes} shapes; some optional copper was left out.`);
    }

    // Analysis band: options fmin/fmax are Hz (schema defaults 0.1/3 GHz).
    const toGhz = (hz, d) => {
      const x = num(hz);
      return Number.isFinite(x) && x > 0 ? x / 1e9 : d;
    };
    let fMinGhz;
    if (options.f_min_ghz !== undefined) fMinGhz = num(options.f_min_ghz);
    else if (options.fmin !== undefined) fMinGhz = toGhz(options.fmin, 0.1);
    else if (options.fMinHz !== undefined) fMinGhz = toGhz(options.fMinHz, 0.1);
    else fMinGhz = 0.1;
    let fMaxGhz;
    if (options.f_max_ghz !== undefined) fMaxGhz = num(options.f_max_ghz);
    else if (options.fmax !== undefined) fMaxGhz = toGhz(options.fmax, 3);
    else if (options.fMaxHz !== undefined) fMaxGhz = toGhz(options.fMaxHz, 3);
    else fMaxGhz = 3;
    if (!Number.isFinite(fMinGhz)) fMinGhz = 0.1;
    if (!Number.isFinite(fMaxGhz)) fMaxGhz = 3;
    fMinGhz = Math.max(0.01, Math.min(1000, round(fMinGhz, 6)));
    fMaxGhz = Math.max(0.01, Math.min(1000, round(fMaxGhz, 6)));
    if (fMaxGhz <= fMinGhz) throw new Error(`f_max_ghz (${fMaxGhz}) must be above f_min_ghz (${fMinGhz}).`);
    let nFreq = options.nFreq !== undefined ? options.nFreq : options.n_freq;
    nFreq = Number.isFinite(num(nFreq)) ? Math.round(num(nFreq)) : 41;
    nFreq = Math.max(2, Math.min(10000, nFreq));

    const stopIn = options.stop || {};
    const energy = (() => {
      const v = stopIn.energy_decay_db !== undefined ? stopIn.energy_decay_db : options.energyDecayDb;
      const n = num(v);
      if (!Number.isFinite(n)) return 40;
      return Math.max(1, Math.min(200, n));
    })();
    const maxSteps = (() => {
      const v = stopIn.max_steps !== undefined ? stopIn.max_steps : options.maxSteps;
      const n = num(v);
      if (!Number.isFinite(n)) return 20000;
      return Math.max(1, Math.min(10000000, Math.round(n)));
    })();
    const lossRefRaw = options.lossReferenceGhz !== undefined ? options.lossReferenceGhz
      : options.loss_reference_ghz !== undefined ? options.loss_reference_ghz
        : stackup.erFreq;
    const lossRef = (() => {
      const n = num(lossRefRaw);
      return Number.isFinite(n) && n > 0 ? Math.max(0.01, Math.min(1000, round(n, 6))) : 1;
    })();

    const zinAt = [];
    if (Array.isArray(options.zinAtGhz)) {
      for (const v of options.zinAtGhz) {
        const f = num(v);
        if (Number.isFinite(f) && f >= fMinGhz && f <= fMaxGhz) zinAt.push(round(f, 6));
        else warnings.push(`Skipped zin_at_ghz ${v}: outside the ${fMinGhz}..${fMaxGhz} GHz band.`);
      }
    }

    const rawName = String(options.name != null ? options.name : (net ? 'camview ' + net : 'camview trace'))
      .replace(/[\u0000-\u001f\u007f]/g, ' ').trim() || 'camview trace';

    const project = {
      noburf_project: 1,
      name: rawName,
      variables: {},
      materials,
      stackup: stack,
      board: { outline },
      geometry,
      ports,
      ...(vias.length ? { vias } : {}),
      boundaries: {
        x_min: boundary(), x_max: boundary(),
        y_min: boundary(), y_max: boundary(),
        z_min: boundary(), z_max: boundary(),
      },
      mesh: {
        cell: fmtLen(cellMm),
        air_margin_cells: {
          xy: airCell(air.xy, 6),
          below: airCell(air.below, 12),
          above: airCell(air.above, 20),
        },
      },
      analysis: {
        f_min_ghz: fMinGhz,
        f_max_ghz: fMaxGhz,
        n_freq: nFreq,
        loss_reference_ghz: lossRef,
        stop: { energy_decay_db: round(energy, 3), max_steps: maxSteps },
      },
      outputs: { zin_at_ghz: zinAt },
    };

    if (designMax !== stackCu) {
      warnings.push(`Design has ${designMax} copper layers and the stackup has ${stackCu}; top and bottom design layers are mapped to the outer copper layers.`);
    }
    return { project, warnings };
  }

  // ---------- workbench handoff ----------
  function handoffEntry(project, fileName) {
    if (!project) throw new Error('No project to hand off.');
    const name = fileName || String(project.name || 'project') + '.noburf.json';
    return { fileName: String(name), doc: project, saved: project };
  }

  function handoffText(project, fileName) {
    return JSON.stringify(handoffEntry(project, fileName));
  }

  // Writes the autosave entry the workbench reads on load. In Node (or a
  // browser with storage blocked) this returns false; it never throws.
  function handoff(project, fileName) {
    if (!project) return false;
    let storage = null;
    try {
      if (typeof localStorage !== 'undefined') storage = localStorage;
      else if (root && root.localStorage) storage = root.localStorage;
    } catch (e) {
      return false;
    }
    if (!storage || typeof storage.setItem !== 'function') return false;
    try {
      storage.setItem(HANDOFF_KEY, handoffText(project, fileName));
      return true;
    } catch (e) {
      return false;
    }
  }

  function projectText(project) {
    return JSON.stringify(project, null, 2);
  }

  function openInWorkbench(project, name) {
    const fileName = name ? (String(name).endsWith('.json') ? String(name) : String(name) + '.noburf.json') : undefined;
    if (!handoff(project, fileName)) return false;
    if (typeof window === 'undefined' || !window || typeof window.open !== 'function') return false;
    window.open('/noburf/', '_blank', 'noopener');
    return true;
  }

  return {
    buildProject,
    handoff,
    handoffText,
    handoffEntry,
    HANDOFF_KEY,
    projectText,
    openInWorkbench,
    mmPerUnit,
    designToStackIndex,
  };
});
