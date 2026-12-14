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
  function buildProject(input = {}) {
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

    const warnings = [];
    const k = mmPerUnit(model.units);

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

    // Region export: input.region is {x0,y0,x1,y1} in millimetres. Convert
    // it to the model's units with mmPerUnit (item geometry is scaled to mm
    // below with the same k, so the rectangle ends up in mm either way).
    let region = null;
    if (input.region !== undefined && input.region !== null) {
      const r = input.region;
      const vals = r && typeof r === 'object'
        ? [num(r.x0), num(r.y0), num(r.x1), num(r.y1)]
        : [NaN, NaN, NaN, NaN];
      if (!vals.every(Number.isFinite)) {
        throw new Error('Region export needs input.region = {x0, y0, x1, y1} in millimetres.');
      }
      const x0 = Math.min(vals[0], vals[2]), y0 = Math.min(vals[1], vals[3]);
      const x1 = Math.max(vals[0], vals[2]), y1 = Math.max(vals[1], vals[3]);
      if (!(x1 - x0 > 1e-9) || !(y1 - y0 > 1e-9)) {
        throw new Error('Region export needs a non-empty rectangle.');
      }
      const rModel = { x0: x0 / k, y0: y0 / k, x1: x1 / k, y1: y1 / k };
      region = { x0: rModel.x0 * k, y0: rModel.y0 * k, x1: rModel.x1 * k, y1: rModel.y1 * k };
    }
    const regionMode = !!region;

    // Manual ports (CAMView's P1/P2): expand the cut-out so a port placed
    // a little off the trace still lies inside the board rectangle.
    const customPorts = Array.isArray(options.ports)
      ? options.ports.filter(p => p && p.enabled !== false && Number.isFinite(num(p.x)) && Number.isFinite(num(p.y)))
      : null;
    if (regionMode && (!customPorts || customPorts.length < 2)) {
      throw new Error('Region export needs at least two enabled ports in options.ports (x, y, layer, ref, z).');
    }

    let segments = null;
    if (!regionMode) {
      const SIM = getSim();
      segments = normalizeSegments(input, report, SIM, model, net, item, onlyItem, warnings);
    }

    // Board outline: rectangle around the trace bbox plus margin.
    let rect;
    if (regionMode) {
      const marginMm = Number.isFinite(num(options.marginMm)) && num(options.marginMm) >= 0 ? num(options.marginMm) : 0;
      rect = {
        x0: region.x0 - marginMm, y0: region.y0 - marginMm,
        x1: region.x1 + marginMm, y1: region.y1 + marginMm,
      };
    } else {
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
      rect = {
        x0: minX - maxHalf - marginMm, y0: minY - maxHalf - marginMm,
        x1: maxX + maxHalf + marginMm, y1: maxY + maxHalf + marginMm,
      };
    }
    const boardPoly = [[rect.x0, rect.y0], [rect.x1, rect.y0], [rect.x1, rect.y1], [rect.x0, rect.y1]];
    const outline = boardPoly.map(p => [fmtLen(p[0]), fmtLen(p[1])]);

    // Geometry, one entry per copper layer (NobuRF requires every copper layer).
    const geometry = {};
    for (const n of copperNames) geometry[n] = [];
    const maxShapes = Number.isFinite(num(options.maxShapes)) && num(options.maxShapes) >= 0
      ? Math.floor(num(options.maxShapes))
      : (regionMode ? DEFAULT_MAX_SHAPES_REGION : DEFAULT_MAX_SHAPES);
    let shapeSeq = 0, shapeCount = 0, truncated = false;
    const pushShape = (layer, poly, op = 'add') => {
      if (!geometry[layer]) return false;
      if (shapeCount >= maxShapes) { truncated = true; return false; }
      const clean = cleanPoly(poly);
      if (clean.length < 3 || Math.abs(polyArea(clean)) < 1e-12) return false;
      // Lengths are written with 4 decimals; a sliver that has area before
      // rounding can collapse to a zero-area polygon in the document. Check
      // the area of the rounded points so the schema never rejects it.
      const rounded = clean.map(p => [round(p[0], 4), round(p[1], 4)]);
      if (Math.abs(polyArea(rounded)) < 1e-9) return false;
      geometry[layer].push({
        id: 's' + (++shapeSeq),
        op,
        polygon: rounded.map(p => [fmtLen(p[0]), fmtLen(p[1])]),
      });
      shapeCount++;
      return true;
    };

    const usedTraceLayers = new Map();  // design layer -> { si, name }
    let minFeatureMm = Infinity;
    if (regionMode) {
      // Region export: every copper item in the rectangle (netted or
      // floating), with design copper layers mapped to stack copper.
      const warnedLayers = new Set();
      for (const it of (Array.isArray(model.items) ? model.items : [])) {
        if (!it || !copperOf(it.L)) continue;
        if (it.neg) {
          warnings.push(`Negative copper on design layer ${it.L} was skipped; the region export does not subtract knockout regions.`);
          continue;
        }
        if (it.t !== 'poly') continue;
        const info = traceLayerOf(it.L);
        if (!info) {
          if (!warnedLayers.has(it.L)) {
            warnedLayers.add(it.L);
            warnings.push(`Copper on design layer ${it.L} has no matching stackup copper layer; skipped.`);
          }
          continue;
        }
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
          if (shapeCount >= maxShapes) { truncated = true; break; }
          const clipped = clipPolyRect(poly, rect);
          if (clipped.length >= 3 && pushShape(info.name, clipped)) {
            usedTraceLayers.set(it.L, info);
            let fx0 = Infinity, fy0 = Infinity, fx1 = -Infinity, fy1 = -Infinity;
            for (const p of clipped) {
              fx0 = Math.min(fx0, p[0]); fx1 = Math.max(fx1, p[0]);
              fy0 = Math.min(fy0, p[1]); fy1 = Math.max(fy1, p[1]);
            }
            const fullBoard = fx0 <= rect.x0 + 1e-9 && fx1 >= rect.x1 - 1e-9 &&
              fy0 <= rect.y0 + 1e-9 && fy1 >= rect.y1 - 1e-9;
            if (!fullBoard) {
              const short = Math.min(fx1 - fx0, fy1 - fy0);
              if (short > 0 && short < minFeatureMm) minFeatureMm = short;
            }
          }
        }
        if (truncated && shapeCount >= maxShapes) break;
      }
      if (!usedTraceLayers.size) throw new Error('The region contains no copper to export.');
    } else {
      for (const s of segments) {
        const info = traceLayerOf(s.layer);
        if (!info) {
          warnings.push(`Trace on design layer ${s.layer} has no matching stackup copper layer; skipped.`);
          continue;
        }
        usedTraceLayers.set(s.layer, info);
        for (const part of s.parts) {
          for (let i = 0; i + 3 < part.length; i += 2) {
            const a = [part[i], part[i + 1]], b = [part[i + 2], part[i + 3]];
            const r = strokeRect(a, b, s.widthMm);
            if (!r.length) continue;
            const clipped = clipPolyRect(r, rect);
            if (clipped.length >= 3) pushShape(info.name, clipped);
          }
        }
      }
      if (!usedTraceLayers.size) throw new Error('The selected trace does not map to any copper layer in the stackup.');
    }
    if (truncated && shapeCount >= maxShapes) {
      warnings.push(`Geometry was capped at ${maxShapes} shapes.`);
    }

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
    for (const name of groundLayers.keys()) {
      pushShape(name, boardPoly);
      if (truncated && shapeCount >= maxShapes) break;
    }

    // Ports: one lumped port at each end of the routed path.
    const ports = [];
    const portZ = Number.isFinite(num(options.portZ)) && num(options.portZ) > 0 ? num(options.portZ) : 50;
    const deembedMm = Number.isFinite(num(options.deembedMm)) && num(options.deembedMm) > 0 ? num(options.deembedMm) : 0;
    const segPoint = (seg, first) => {
      const part = first ? seg.parts[0] : seg.parts[seg.parts.length - 1];
      if (!part || part.length < 2) return null;
      return first ? [part[0], part[1]] : [part[part.length - 2], part[part.length - 1]];
    };
    const addPort = (id, x, y, designLayer, refDesignLayer, zOhm) => {
      const info = traceLayerOf(designLayer);
      if (!info) return false;
      const si = info.si;
      let refSi;
      // A single-layer Gerber has no bottom design layer to name; its
      // reference plane is always the adjacent stack copper layer.
      if (designMax <= 1) refSi = si === 1 ? 2 : 1;
      else if (Number.isFinite(num(refDesignLayer))) refSi = dToStack(refDesignLayer);
      else refSi = si === 1 ? 2 : si - 1;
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
      const signalDesignLayers = [...usedTraceLayers.keys()];
      used.forEach((cp, i) => {
        const id = 'p' + (i + 1);
        const x = num(cp.x), y = num(cp.y);
        let portLayer = cp.layer;
        if ((portLayer === undefined || portLayer === null || portLayer === '' || !Number.isFinite(num(portLayer)))
          && regionMode && signalDesignLayers.length === 1) {
          portLayer = signalDesignLayers[0];
        }
        if (x < rect.x0 || x > rect.x1 || y < rect.y0 || y > rect.y1) {
          warnings.push(`Port ${id} (${fmtLen(x)}, ${fmtLen(y)}) lies outside the board cut-out.`);
        }
        if (!addPort(id, x, y, portLayer, cp.ref, cp.z)) {
          const layerLabel = portLayer === undefined || portLayer === null || portLayer === '' ? 'auto' : portLayer;
          warnings.push(`Port ${id} could not be placed on design layer ${layerLabel} over reference ${cp.ref == null ? 'auto' : cp.ref}; skipped.`);
        }
      });
      if (ports.length > 1 && ports[0].x === ports[1].x && ports[0].y === ports[1].y) {
        warnings.push('P1 and P2 are on the same point; two ports may not share a grid node.');
      }
      if (regionMode && ports.length < 2) {
        throw new Error('Region export needs at least two ports on a valid signal copper layer with a reference plane.');
      }
    } else {
      const p0 = segPoint(segments[0], true);
      const p1 = segPoint(segments[segments.length - 1], false);
      if (p0) {
        if (!addPort('p1', p0[0], p0[1], segments[0].layer)) warnings.push('Could not place the start port.');
      } else warnings.push('The routed path has no start point; the start port was skipped.');
      if (p1) {
        const sameAsFirst = p0 && Math.abs(p0[0] - p1[0]) < 1e-6 && Math.abs(p0[1] - p1[1]) < 1e-6;
        if (sameAsFirst) warnings.push('The routed path ends where it starts; the second port was skipped (two ports may not share a grid node).');
        else if (!addPort('p2', p1[0], p1[1], segments[segments.length - 1].layer)) warnings.push('Could not place the end port.');
      } else warnings.push('The routed path has no end point; the end port was skipped.');
    }
    if (!ports.length) throw new Error('The routed path has no endpoints to place a NobuRF port.');

    // Other copper items inside the crop box (other nets, pours), capped.
    const selectedNet = onlyItem ? null : net;
    const groundSet = new Set(groundLayers.keys());
    if (!regionMode && !truncated && Array.isArray(model.items)) {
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
          if (shapeCount >= maxShapes) { truncated = true; break; }
          const clipped = clipPolyRect(poly, rect);
          if (clipped.length >= 3) pushShape(info.name, clipped);
        }
        if (truncated && shapeCount >= maxShapes) break;
      }
    }
    if (truncated && shapeCount >= maxShapes) {
      const msg = `Geometry was capped at ${maxShapes} shapes; some copper was left out.`;
      if (!warnings.includes(msg) && !warnings.some(w => /capped at/.test(w))) warnings.push(msg);
    }

    // Mesh cell: default 0.2 mm, narrowed for narrow traces so copper is at
    // least a cell wide. Region exports keep the requested cell and only warn
    // when it is too coarse for the smallest copper feature.
    let cellMm = Number.isFinite(num(options.cellMm)) && num(options.cellMm) > 0 ? num(options.cellMm) : 0.2;
    if (!regionMode) {
      const minWidth = Math.min(...segments.map(s => s.widthMm));
      if (minWidth > 0 && cellMm > minWidth) {
        const narrowed = Math.max(0.01, minWidth / 2);
        if (narrowed < cellMm) cellMm = narrowed;
        warnings.push(`Mesh cell narrowed from ${fmtLen(options.cellMm != null ? options.cellMm : 0.2)} to ${fmtLen(cellMm)} for the ${fmtLen(minWidth)} trace width.`);
      }
    } else if (Number.isFinite(minFeatureMm) && minFeatureMm > 0 && cellMm > 0.5 * minFeatureMm) {
      const half = Math.max(0.01, minFeatureMm / 2);
      warnings.push(`Mesh cell ${fmtLen(cellMm)} is too coarse for the smallest copper feature ${fmtLen(minFeatureMm)} on the signal layers; use ${fmtLen(half)} (half the feature) or finer.`);
    }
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

    const rawName = String(options.name != null ? options.name
      : (net ? 'camview ' + net : (regionMode ? 'camview region' : 'camview trace')))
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
      boundaries: {
        x_min: boundary(), x_max: boundary(),
        y_min: boundary(), y_max: boundary(),
        z_min: boundary(), z_max: boundary(),
      },
      mesh: {
        cell: fmtLen(cellMm),
        ...(options.conformal ? { conformal: true } : {}),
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
    const stats = {
      copperShapes: shapeCount,
      layers: copperNames.filter(n => geometry[n] && geometry[n].length > 0),
    };
    return { project, warnings, stats };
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
