/* CAMView — trace-sim-types: catalogue of transmission-line types and a
 * deterministic recogniser that suggests which type a routed trace is.
 *
 * Pure data + geometry helpers, no DOM and no dependencies. Loaded as a
 * classic script (window.TraceSimTypes) and via require() in Node.
 *
 *   list()                    -> every type definition
 *   byId(id)                  -> one definition, or null
 *   recognizeSimple(features) -> { type, confidence, reasons }
 *   detect({ model, stackup, target, path })
 *                             -> { primary, candidates }
 *   validate(typeId, params)  -> issues [{ key, level, message }]
 *   solvable(typeId)          -> true when trace-sim has a closed-form solver
 *
 * The catalogue is deliberately descriptive: a type may be recognised from
 * the layout (copper order, reference planes, mask, coplanar gaps, coupling,
 * via fences) without the simulator having a solver for it yet.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TraceSimTypes = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // ---------- parameter shorthands ----------
  const P = (key, label, unit, def) => ({ key, label, unit, default: def });

  const W = () => P('width', 'Trace width', 'mm', 0.2);
  const T = () => P('thickness', 'Copper thickness', 'mm', 0.035);
  const H = () => P('height', 'Substrate height', 'mm', 0.2);
  const ER = () => P('er', 'Dielectric constant', '', 4.4);
  const TAND = () => P('tanD', 'Loss tangent', '', 0.02);
  const GAP = () => P('gap', 'Edge gap', 'mm', 0.15);
  const MASK_T = () => P('maskThickness', 'Solder mask thickness', 'mm', 0.0152);
  const MASK_ER = () => P('maskEr', 'Solder mask Dk', '', 3.8);
  const GND_GAP = () => P('groundGap', 'Gap to coplanar ground', 'mm', 0.2);
  const VIA_D = () => P('viaDiameter', 'Via drill diameter', 'mm', 0.3);
  const VIA_PITCH = () => P('viaPitch', 'Via pitch', 'mm', 0.8);
  const FENCE_OFF = () => P('fenceOffset', 'Fence offset from trace', 'mm', 0.5);

  const microstripParams = () => [W(), H(), T(), ER(), TAND()];
  const coatedParams = () => [W(), H(), T(), ER(), TAND(), MASK_T(), MASK_ER()];
  const striplineParams = () => [W(), H(), T(), ER(), TAND()];
  const coupledParams = () => [W(), GAP(), H(), T(), ER(), TAND()];
  const cpwParams = () => [W(), GND_GAP(), H(), T(), ER(), TAND()];

  // ---------- catalogue ----------
  const TYPES = [
    {
      id: 'microstrip', name: 'Microstrip', family: 'microstrip',
      description: 'Surface trace over a single reference plane with air above.',
      solver: 'microstrip', params: microstripParams(), differential: false,
    },
    {
      id: 'coated-microstrip', name: 'Coated (solder-mask) microstrip', family: 'microstrip',
      description: 'Surface trace over a reference plane, covered by solder mask.',
      solver: 'microstrip', params: coatedParams(), differential: false,
    },
    {
      id: 'embedded-microstrip', name: 'Embedded microstrip', family: 'microstrip',
      description: 'Trace buried under a dielectric overcoat with one reference plane below.',
      solver: 'microstrip', params: coatedParams(), differential: false,
    },
    {
      id: 'inverted-microstrip', name: 'Inverted microstrip', family: 'microstrip',
      description: 'Trace on the underside of the substrate with the reference plane above.',
      solver: 'microstrip', params: microstripParams(), differential: false,
    },
    {
      id: 'stripline', name: 'Stripline', family: 'stripline',
      description: 'Inner trace centered between two reference planes in homogeneous dielectric.',
      solver: 'stripline', params: striplineParams(), differential: false,
    },
    {
      id: 'asymmetric-stripline', name: 'Asymmetric stripline', family: 'stripline',
      description: 'Inner trace off-center between two reference planes at unequal heights.',
      solver: 'stripline',
      params: [W(), P('h1', 'Upper dielectric height', 'mm', 0.2), P('h2', 'Lower dielectric height', 'mm', 0.4), T(), ER(), TAND()],
      differential: false,
    },
    {
      id: 'offset-stripline', name: 'Offset stripline', family: 'stripline',
      description: 'Stripline whose reference planes are at different potentials or offset laterally.',
      solver: 'stripline',
      params: [W(), H(), P('offset', 'Offset from center', 'mm', 0.0), T(), ER(), TAND()],
      differential: false,
    },
    {
      id: 'edge-coupled-microstrip', name: 'Edge-coupled microstrip', family: 'coupled',
      description: 'Two adjacent surface traces coupled across a narrow edge gap.',
      solver: 'coupled-microstrip', params: coupledParams(), differential: false,
    },
    {
      id: 'edge-coupled-coated-microstrip', name: 'Edge-coupled coated microstrip', family: 'coupled',
      description: 'Edge-coupled microstrip pair under solder mask.',
      solver: 'coupled-microstrip',
      params: [W(), GAP(), H(), T(), ER(), TAND(), MASK_T(), MASK_ER()],
      differential: false,
    },
    {
      id: 'edge-coupled-stripline', name: 'Edge-coupled stripline', family: 'coupled',
      description: 'Two inner traces side by side between reference planes.',
      solver: 'coupled-stripline', params: coupledParams(), differential: false,
    },
    {
      id: 'broadside-coupled-stripline', name: 'Broadside-coupled stripline', family: 'coupled',
      description: 'Two inner traces stacked vertically, coupled through a thin dielectric.',
      solver: 'coupled-stripline',
      params: [W(), P('verticalGap', 'Vertical gap between traces', 'mm', 0.2), H(), T(), ER(), TAND()],
      differential: false,
    },
    {
      id: 'cpw', name: 'Coplanar waveguide', family: 'coplanar',
      description: 'Trace with coplanar ground planes on the same layer, no backside plane.',
      solver: 'cpw', params: cpwParams(), differential: false,
    },
    {
      id: 'cpwg', name: 'Coplanar waveguide with ground', family: 'coplanar',
      description: 'Trace with coplanar grounds on the same layer and a reference plane below.',
      solver: 'cpwg', params: cpwParams(), differential: false,
    },
    {
      id: 'conductor-backed-cpw', name: 'Conductor-backed CPW', family: 'coplanar',
      description: 'Coplanar waveguide over a bottom conductor plane (CPWG construction).',
      solver: 'cpwg', params: cpwParams(), differential: false,
    },
    {
      id: 'slotline', name: 'Slotline', family: 'slotline',
      description: 'Two coplanar conductors separated by a slot, no backside plane required.',
      solver: 'slotline',
      params: [P('slotWidth', 'Slot width', 'mm', 0.2), H(), T(), ER(), TAND()],
      differential: false,
    },
    {
      id: 'finline', name: 'Finline', family: 'waveguide',
      description: 'Slot etched between fins inside a rectangular waveguide.',
      solver: 'waveguide',
      params: [P('slotWidth', 'Slot width', 'mm', 0.2), P('waveguideHeight', 'Waveguide height', 'mm', 3.5), T(), ER(), TAND()],
      differential: false,
    },
    {
      id: 'microstrip-via-fence', name: 'Microstrip with via fence', family: 'microstrip',
      description: 'Surface trace flanked by rows of stitching vias to the reference plane.',
      solver: 'microstrip',
      params: [W(), H(), T(), ER(), TAND(), VIA_D(), VIA_PITCH(), FENCE_OFF()],
      differential: false,
    },
    {
      id: 'siw', name: 'Substrate integrated waveguide', family: 'waveguide',
      description: 'Waveguide formed by two rows of vias through the substrate.',
      solver: 'waveguide',
      params: [P('waveguideWidth', 'SIW width', 'mm', 5), VIA_D(), VIA_PITCH(), H(), T(), ER(), TAND()],
      differential: false,
    },
    {
      id: 'differential-microstrip', name: 'Differential microstrip', family: 'coupled',
      description: 'Balanced pair of surface traces driven differentially.',
      solver: 'coupled-microstrip', params: coupledParams(), differential: true,
    },
    {
      id: 'differential-stripline', name: 'Differential stripline', family: 'coupled',
      description: 'Balanced pair of inner traces between reference planes.',
      solver: 'coupled-stripline', params: coupledParams(), differential: true,
    },
    {
      id: 'via-transition', name: 'Via transition', family: 'via',
      description: 'Layer-changing via barrel plus pads and antipad discontinuity.',
      solver: 'via',
      params: [VIA_D(), P('padDiameter', 'Via pad diameter', 'mm', 0.6), P('viaLength', 'Via barrel length', 'mm', 1.6), ER(), TAND()],
      differential: false,
    },
    {
      id: 'twinax-pair', name: 'Twinax pair', family: 'coupled',
      description: 'Balanced pair of conductors inside a common cylindrical shield.',
      solver: 'twinax',
      params: [W(), GAP(), P('shieldDiameter', 'Shield inner diameter', 'mm', 1.6), ER(), TAND()],
      differential: true,
    },
  ];

  const BY_ID = new Map(TYPES.map(t => [t.id, t]));

  function cloneType(t) {
    return Object.assign({}, t, { params: t.params.map(p => Object.assign({}, p)) });
  }

  function list() { return TYPES.map(cloneType); }

  function byId(id) { return BY_ID.get(id) || null; }

  // ---------- small numeric / geometry helpers ----------
  function num(v, d) {
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (typeof v === 'string' && v.trim() !== '') {
      const n = Number(v);
      if (Number.isFinite(n)) return n;
    }
    return d;
  }
  function round2(v) { return Math.round(v * 100) / 100; }
  function isFiniteNum(v) { return typeof v === 'number' && Number.isFinite(v); }
  function isGndNet(v) {
    if (v == null) return false;
    return /(^|[_\-\s])(gnd|agnd|dgnd|pgnd|ground|earth|vss|0)([_\-\s0-9]|$)|gnd|ground|vss/i.test(String(v).trim());
  }
  function looksDifferentialName(v) {
    if (v == null) return false;
    const s = String(v);
    if (/diff/i.test(s)) return true;
    if (/[+-]$/.test(s) && s.length > 1) return true;
    if (/(^|[^a-z])(d[pm][0-9]*)([^a-z]|$)/i.test(s)) return true;
    if (/_(p|n)$/i.test(s)) return true;
    return false;
  }

  // A pure decision from the handful of features the layout can supply.
  function recognizeSimple(features) {
    const f = features || {};
    const copperCount = Math.max(1, Math.round(num(f.copperCount, 2)));
    const layer = Math.round(num(f.layer, 1));
    const outer = copperCount <= 1 || layer === 1 || layer === copperCount;
    const refAbove = !!f.refAbove;
    const refBelow = !!f.refBelow;
    const hasMask = !!f.hasMask;
    const diff = !!f.isDifferential;
    const viaCount = Math.max(0, Math.round(num(f.viaCount, 0)));
    const gapMm = isFiniteNum(f.gapMm) && f.gapMm >= 0 ? f.gapMm : null;
    const groundGapMm = isFiniteNum(f.groundGapMm) && f.groundGapMm >= 0 ? f.groundGapMm : null;
    const reasons = [];

    let type, confidence;

    if (outer) {
      reasons.push(copperCount <= 1 ? 'single copper layer' : `outer copper layer ${layer}`);
      if (refBelow) reasons.push('reference plane below');
      else if (refAbove) reasons.push('reference plane above');
      else reasons.push('no reference plane found');

      if (groundGapMm !== null && groundGapMm <= 0.5) {
        type = 'cpwg';
        confidence = groundGapMm <= 0.25 ? 0.88 : 0.8;
        if (!refBelow && !refAbove) confidence -= 0.15;
        reasons.push(`coplanar ground ${groundGapMm} mm from the trace`);
        if (hasMask) reasons.push('solder mask present');
      }
      else if (diff) {
        type = 'differential-microstrip';
        confidence = 0.86;
        if (gapMm !== null) reasons.push(`edge gap ${gapMm} mm between the pair`);
        reasons.push('balanced (differential) routing');
        if (hasMask) reasons.push('solder mask present');
      }
      else if (gapMm !== null && gapMm <= 0.5) {
        type = hasMask ? 'edge-coupled-coated-microstrip' : 'edge-coupled-microstrip';
        confidence = 0.84;
        reasons.push(`parallel neighbour ${gapMm} mm away`);
        if (hasMask) reasons.push('solder mask present');
      }
      else if (hasMask) {
        type = 'coated-microstrip';
        confidence = 0.78;
        reasons.push('solder mask present on the outer face');
      }
      else {
        type = 'microstrip';
        confidence = 0.72;
        reasons.push('no solder mask on the outer face');
      }

      if (viaCount >= 8 && !(groundGapMm !== null && groundGapMm <= 0.5) && !(gapMm !== null && gapMm <= 0.5)) {
        type = 'microstrip-via-fence';
        confidence = 0.82;
        reasons.push(`${viaCount} vias near the path suggest a via fence`);
      }
      else if (viaCount > 0) {
        reasons.push(`${viaCount} vias near the path`);
      }
    }
    else {
      reasons.push(`inner copper layer ${layer}`);
      if (refAbove && refBelow) {
        reasons.push('reference planes above and below');
        if (diff) {
          type = 'differential-stripline';
          confidence = 0.85;
          reasons.push('balanced (differential) routing');
          if (gapMm !== null) reasons.push(`edge gap ${gapMm} mm between the pair`);
        }
        else if (gapMm !== null && gapMm <= 0.5) {
          type = 'edge-coupled-stripline';
          confidence = 0.84;
          reasons.push(`parallel neighbour trace ${gapMm} mm away`);
        }
        else {
          type = 'stripline';
          confidence = 0.82;
        }
      }
      else if (refAbove) {
        type = 'inverted-microstrip';
        confidence = 0.58;
        reasons.push('only the plane above is present');
      }
      else if (refBelow) {
        type = 'embedded-microstrip';
        confidence = 0.58;
        reasons.push('only the plane below is present');
      }
      else {
        type = diff ? 'differential-microstrip' : 'microstrip';
        confidence = 0.3;
        reasons.push('no reference plane found');
      }

      if (viaCount >= 12 && !(gapMm !== null && gapMm <= 0.5)) {
        type = 'siw';
        confidence = 0.7;
        reasons.push(`${viaCount} vias near the path suggest substrate integrated waveguide walls`);
      }
      else if (viaCount > 0) {
        reasons.push(`${viaCount} vias near the path`);
      }
    }

    confidence = Math.max(0.05, Math.min(0.98, round2(confidence)));
    return { type, confidence, reasons };
  }

  // ---------- layout inspection for detect() ----------
  function unitMm(u) {
    if (typeof u === 'number') return u === 1 ? 1 : u === 2 ? 25.4 : u === 3 ? 0.0254 : 1;
    const s = String(u || '').toLowerCase();
    if (s === 'inch' || s === 'in' || s === 'inches') return 25.4;
    if (s === 'mil' || s === 'thou') return 0.0254;
    return 1;
  }
  function itemLayer(it) { return it && (it.L != null ? it.L : it.layer); }
  function isDrillItem(it) {
    if (!it) return false;
    const L = itemLayer(it);
    return L === 'DRILL' || String(L) === 'DRILL' || it.cls === 'drill';
  }
  function sameLayer(it, layer) {
    const L = itemLayer(it);
    if (L == null) return false;
    return L === layer || String(L) === String(layer);
  }
  function bboxOf(it, k) {
    if (!it) return null;
    const kk = k || 1;
    const bb = it.bb;
    if (Array.isArray(bb) && bb.length >= 4 && bb.every(v => Number.isFinite(v))) {
      return { x0: Math.min(bb[0], bb[2]) * kk, y0: Math.min(bb[1], bb[3]) * kk, x1: Math.max(bb[0], bb[2]) * kk, y1: Math.max(bb[1], bb[3]) * kk };
    }
    if (Array.isArray(it.pts) && it.pts.length >= 4) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let i = 0; i + 1 < it.pts.length; i += 2) {
        x0 = Math.min(x0, it.pts[i]); x1 = Math.max(x1, it.pts[i]);
        y0 = Math.min(y0, it.pts[i + 1]); y1 = Math.max(y1, it.pts[i + 1]);
      }
      if (Number.isFinite(x0)) return { x0: x0 * kk, y0: y0 * kk, x1: x1 * kk, y1: y1 * kk };
    }
    if (Number.isFinite(it.cx) && Number.isFinite(it.cy)) {
      const r = Math.max(0, num(it.r, 0));
      const hw = Math.max(r, num(it.w, 0) / 2);
      return { x0: (it.cx - hw) * kk, y0: (it.cy - hw) * kk, x1: (it.cx + hw) * kk, y1: (it.cy + hw) * kk };
    }
    return null;
  }
  function bboxFromParts(parts, k) {
    if (!Array.isArray(parts)) return null;
    const kk = k || 1;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const part of parts) {
      if (!Array.isArray(part)) continue;
      for (let i = 0; i + 1 < part.length; i += 2) {
        x0 = Math.min(x0, part[i]); x1 = Math.max(x1, part[i]);
        y0 = Math.min(y0, part[i + 1]); y1 = Math.max(y1, part[i + 1]);
      }
    }
    if (!Number.isFinite(x0)) return null;
    return { x0: x0 * kk, y0: y0 * kk, x1: x1 * kk, y1: y1 * kk };
  }
  // Distance from our trace (sample points along its parts) to another item's
  // real edges (not its bounding box, which overlaps for every pour).
  function itemEdgeDistance(it, partsMm, k, fallback) {
    if (!Array.isArray(it.pts) || it.pts.length < 4) return fallback;
    const P = it.pts;
    let dmin = Infinity;
    const samples = [];
    if (Array.isArray(partsMm) && partsMm.length) {
      for (const part of partsMm) {
        if (!Array.isArray(part) || part.length < 4) continue;
        for (let i = 0; i + 1 < part.length; i += 2) {
          samples.push(part[i] * k, part[i + 1] * k);
          if (i + 3 < part.length) samples.push((part[i] + part[i + 2]) / 2 * k, (part[i + 1] + part[i + 3]) / 2 * k);
        }
      }
    }
    if (!samples.length) return fallback;
    const closed = it.fill || it.closed !== false;
    const n = P.length / 2;
    const segs = closed ? n : n - 1;
    const maxEdgeChecks = 4000;
    let checks = 0;
    for (let s = 0; s + 8 < samples.length + 2 && s < 120; s += 2) {
      const sx = samples[s], sy = samples[s + 1];
      for (let e = 0; e < segs && checks < maxEdgeChecks; e++, checks++) {
        const a = (e % n) * 2, b = ((e + 1) % n) * 2;
        const d = pointSegDist(sx, sy, P[a] * k, P[a + 1] * k, P[b] * k, P[b + 1] * k);
        if (d < dmin) dmin = d;
      }
    }
    if (!Number.isFinite(dmin)) return fallback;
    const halfW = it.w ? Math.abs(it.w) * k / 2 : 0;
    return Math.max(0, dmin - halfW);
  }
  function bboxDist(a, b) {
    const dx = Math.max(0, a.x0 - b.x1, b.x0 - a.x1);
    const dy = Math.max(0, a.y0 - b.y1, b.y0 - a.y1);
    return Math.hypot(dx, dy);
  }
  function pointSegDist(px, py, ax, ay, bx, by) {
    const vx = bx - ax, vy = by - ay;
    const len2 = vx * vx + vy * vy;
    let t = len2 > 0 ? ((px - ax) * vx + (py - ay) * vy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
  }
  function pointTraceDist(px, py, parts, bbox) {
    if (Array.isArray(parts) && parts.length) {
      let d = Infinity;
      for (const part of parts) {
        if (!Array.isArray(part) || part.length < 4) continue;
        for (let i = 0; i + 3 < part.length; i += 2) {
          d = Math.min(d, pointSegDist(px, py, part[i], part[i + 1], part[i + 2], part[i + 3]));
        }
      }
      if (Number.isFinite(d)) return d;
    }
    return bbox ? bboxDist({ x0: px, y0: py, x1: px, y1: py }, bbox) : Infinity;
  }
  function inBox(px, py, b) { return px >= b.x0 && px <= b.x1 && py >= b.y0 && py <= b.y1; }

  function modelCopperCount(model) {
    if (!model || !model.layers) return 0;
    let max = 0, count = 0;
    for (const k of Object.keys(model.layers)) {
      const l = model.layers[k];
      if (!l || l.pseudo) continue;
      if (l.copper === true || l.type === 'ROUTING' || l.type === 'SIGNAL') {
        count++;
        const n = Number(l.num != null ? l.num : k);
        if (Number.isFinite(n)) max = Math.max(max, n);
      }
    }
    return Math.max(count, max);
  }

  function stackCopperCount(stackup) {
    if (!stackup || !Array.isArray(stackup.layers)) return 0;
    return stackup.layers.filter(l => l && l.kind === 'copper').length;
  }

  // Reference planes around a design layer, following trace-sim's mapping:
  // design layer 1 is the top, design maxLayer the bottom, inner layers sit
  // between the neighbouring stackup copper layers.
  function referencePlanes(stackup, layer, designMax) {
    const n = stackCopperCount(stackup);
    if (!n) {
      const max = Math.max(1, designMax || 1);
      if (max <= 1) return { above: false, below: false, copper: 1 };
      if (layer === 1) return { above: false, below: true, copper: max };
      if (layer === max) return { above: true, below: false, copper: max };
      return { above: true, below: true, copper: max };
    }
    if (n <= 1) return { above: false, below: false, copper: n };
    const max = Math.max(1, designMax || n);
    let si;
    if (max <= 1) si = 1;
    else if (layer === 1) si = 1;
    else if (layer === max) si = n;
    else si = Math.min(Math.max(layer, 2), Math.max(2, n - 1));
    return { above: si > 1, below: si < n, copper: n, stackIndex: si };
  }

  function traceWidth(item) {
    if (!item) return null;
    if (isFiniteNum(item.w) && item.w > 0) return item.w;
    if (isFiniteNum(item.width) && item.width > 0) return item.width;
    const b = bboxOf(item);
    if (b) {
      const dx = b.x1 - b.x0, dy = b.y1 - b.y0;
      const w = Math.min(dx, dy);
      if (w > 0 && w < 20) return w;
    }
    return null;
  }

  function detect(options) {
    const o = options || {};
    const model = o.model || null;
    const stackup = o.stackup || null;
    const path = o.path || null;
    const target = o.target || null;
    const items = model && Array.isArray(model.items) ? model.items : [];
    const reasons = [];

    const designMax = Math.max(1, Math.round(num(model && model.maxLayer, modelCopperCount(model) || stackCopperCount(stackup) || 1)));
    const k = unitMm(model && (model.units != null ? model.units : model.unit));

    // --- locate the geometry of the path / target ---
    let layer = 1;
    let width = null;
    let bbox = null;
    let parts = null;
    let netName = null;
    let targetItem = null;

    if (path && Array.isArray(path.segments) && path.segments.length) {
      const seg = path.segments[0];
      const L = seg.layer;
      layer = Number.isFinite(Number(L)) ? Number(L) : (L != null ? L : 1);
      width = isFiniteNum(seg.widthMm) && seg.widthMm > 0 ? seg.widthMm : null;
      netName = path.net != null ? path.net : null;
      const sameLayerSegs = path.segments.filter(s => String(s.layer) === String(seg.layer));
      const collected = [];
      for (const s of sameLayerSegs) {
        if (Array.isArray(s.parts)) for (const p of s.parts) collected.push(p);
      }
      if (collected.length) { parts = collected; bbox = bboxFromParts(collected, k); }
      if (path.layers && path.layers.length > 1) reasons.push(`path spans ${path.layers.length} layers; using layer ${seg.layer}`);
    }
    if (!bbox) {
      if (target && target.item) targetItem = target.item;
      else if (target && target.type === 'item' && target.item) targetItem = target.item;
      if (!targetItem && target && target.net != null) {
        targetItem = items.find(it => !isDrillItem(it) && it.net === target.net && (it.cls === 'trace' || it.w > 0));
      }
      if (!targetItem) {
        targetItem = items.find(it => !isDrillItem(it) && (it.cls === 'trace' || (it.t === 'poly' && isFiniteNum(it.w))));
      }
      if (targetItem) {
        const L = itemLayer(targetItem);
        layer = Number.isFinite(Number(L)) ? Number(L) : (L != null ? L : 1);
        width = traceWidth(targetItem);
        bbox = bboxOf(targetItem, k);
        netName = netName != null ? netName : (targetItem.net != null ? targetItem.net : null);
      }
      else {
        reasons.push('no routed geometry found; assuming an outer layer');
      }
    }
    if (width == null) {
      if (bbox) {
        const dx = bbox.x1 - bbox.x0, dy = bbox.y1 - bbox.y0;
        const w = Math.min(dx, dy);
        if (w > 0 && w < 20) width = w;
      }
      if (width == null) width = 0.2;
    }

    // --- stackup facts ---
    const refs = referencePlanes(stackup, layer, designMax);
    const copperCount = refs.copper || designMax;
    const outer = copperCount <= 1 || layer === 1 || layer === designMax;
    const hasMask = !!(outer && stackup && stackup.mask && (stackup.mask.t === undefined || stackup.mask.t > 0));
    if (hasMask) reasons.push('solder mask present on the outer faces');

    // --- same-layer neighbourhood: coplanar grounds and coupled traces ---
    const threshold = Math.max(3 * width, 0.5);
    let groundGap = null, groundBoth = false, groundOneSide = false;
    let groundFlank = false, groundPourBit = false;
    let coupledGap = null;
    let coupledNeighbour = null;
    let neighbourIsDiff = false;

    if (bbox && items.length) {
      const traceCenter = { x: (bbox.x0 + bbox.x1) / 2, y: (bbox.y0 + bbox.y1) / 2 };
      const horizontal = (bbox.x1 - bbox.x0) >= (bbox.y1 - bbox.y0);
      const sideGaps = { a: Infinity, b: Infinity };
      let groundMin = Infinity;
      const traceArea = Math.max(1e-6, (bbox.x1 - bbox.x0 + (width || 0)) * (bbox.y1 - bbox.y0 + (width || 0)));

      for (const it of items) {
        if (!it || isDrillItem(it)) continue;
        if (!sameLayer(it, layer)) continue;
        if (it === targetItem) continue;
        if (netName != null && it.net != null && String(it.net) === String(netName)) continue;
        const cls = String(it.cls || '').toLowerCase();
        if (cls === 'via' || cls === 'pad' || cls === 'drill') continue;
        const cb = bboxOf(it, k);
        if (!cb) continue;
        if (netName != null && it.net != null && String(it.net) === String(netName)) continue;
        const bboxGap = bboxDist(bbox, cb);
        if (!(bboxGap - (width || 0) <= threshold)) continue;
        const gap = itemEdgeDistance(it, parts, k, bboxGap);

        const crossDim = horizontal ? (cb.y1 - cb.y0) : (cb.x1 - cb.x0);
        const isWide = crossDim >= Math.max(2 * width, 0.4);
        const itemArea = Math.max(1e-6, (cb.x1 - cb.x0) * (cb.y1 - cb.y0));
        const isPour = !!it.fill && itemArea > 40 * traceArea;
        const isGnd = isGndNet(it.net) || isGndNet(it.name) || (isWide && !isPour) || isPour ||
          (it.fill === true && cls !== 'trace') || /ground|gnd|pour|plane/.test(cls);
        const candCenter = { x: (cb.x0 + cb.x1) / 2, y: (cb.y0 + cb.y1) / 2 };

        if (isGnd) {
          const side = horizontal ? (candCenter.y < traceCenter.y ? 'a' : 'b')
            : (candCenter.x < traceCenter.x ? 'a' : 'b');
          if (gap < sideGaps[side]) sideGaps[side] = gap;
          if (gap < groundMin) groundMin = gap;
          if (isPour) groundPourBit = true; else groundFlank = true;
        }
        else if (gap < (coupledGap == null ? Infinity : coupledGap)) {
          coupledGap = gap;
          coupledNeighbour = it;
        }
      }

      const sideA = sideGaps.a <= threshold ? sideGaps.a : null;
      const sideB = sideGaps.b <= threshold ? sideGaps.b : null;
      if (sideA != null && sideB != null) {
        groundGap = Math.max(sideA, sideB);
        groundBoth = true;
      }
      else if (sideA != null || sideB != null) {
        groundGap = sideA != null ? sideA : sideB;
        groundOneSide = true;
      }
      if (groundMin < threshold) groundGap = groundBoth ? groundGap : groundMin;

      if (coupledNeighbour) {
        const neighbourNet = coupledNeighbour.net != null ? coupledNeighbour.net : null;
        neighbourIsDiff = looksDifferentialName(netName) || looksDifferentialName(neighbourNet);
        reasons.push(`parallel same-layer trace ${round2(coupledGap)} mm from the path`);
      }
      if (groundGap != null) {
        reasons.push(`same-layer ground ${round2(groundGap)} mm from the path${groundBoth ? ' on both sides' : ' on one side'}`);
      }
    }

    // --- via count near the path (DRILL items) ---
    let viaCount = 0;
    if (items.length && bbox) {
      const radius = Math.max(2.5, 3 * (width || 0.2));
      const scaledParts = parts ? parts.map(p => p.map(v => v * k)) : null;
      for (const it of items) {
        if (!isDrillItem(it)) continue;
        if (bbox && it.cx != null && it.cy != null) {
          const d = pointTraceDist(it.cx * k, it.cy * k, scaledParts, bbox);
          if (d <= radius) viaCount++;
        }
        else {
          const ib = bboxOf(it, k);
          if (ib && bboxDist(bbox, ib) <= radius) viaCount++;
        }
      }
      if (viaCount) reasons.push(`${viaCount} vias near the path`);
    }

    const diffFlag = neighbourIsDiff || looksDifferentialName(netName) || !!(target && target.type === 'differential');
    const base = recognizeSimple({
      copperCount,
      layer,
      refAbove: refs.above,
      refBelow: refs.below,
      hasMask,
      groundGapMm: groundGap,
      gapMm: coupledGap,
      isDifferential: diffFlag && coupledGap != null ? true : (diffFlag && target && target.type === 'differential'),
      viaCount,
    });

    if (outer && (base.type === 'cpwg' || base.type === 'conductor-backed-cpw') && groundFlank === false && groundPourBit) {
      const chk = base.reasons.find(r => /coplanar ground/.test(r));
      base.type = hasMask ? 'coated-microstrip' : 'microstrip';
      base.confidence = hasMask ? 0.68 : 0.62;
      base.reasons = base.reasons.filter(r => !/coplanar ground/.test(r));
      base.reasons.push('a large ground pour is nearby; the trace is modelled as a microstrip (the pour may act as coplanar ground — see candidates)');
    }
    const primary = { type: base.type, confidence: base.confidence, reasons: base.reasons.slice() };
    for (const r of reasons) if (!primary.reasons.includes(r)) primary.reasons.push(r);

    const candidates = [primary];
    const seen = new Set([primary.type]);
    function add(type, confidence, why) {
      if (!BY_ID.has(type) || seen.has(type)) return;
      let c = round2(confidence);
      if (c >= primary.confidence) c = Math.max(0.05, round2(primary.confidence - 0.06));
      if (c <= 0.04) return;
      seen.add(type);
      candidates.push({ type, confidence: c, reasons: [why] });
    }

    if (outer) {
      if (groundGap != null) {
        if (groundPourBit && !groundFlank) {
          add('cpwg', Math.max(primary.confidence, 0.56), 'large same-layer ground pour nearby may act as a coplanar ground');
          add('conductor-backed-cpw', Math.max(primary.confidence, 0.5) - 0.04, 'coplanar pour with a backside reference plane');
        }
        add('conductor-backed-cpw', primary.confidence - 0.18, 'coplanar grounds with a backside reference plane');
        add('cpw', primary.confidence - 0.32, 'coplanar grounds without a confirmed backside plane');
        add(hasMask ? 'coated-microstrip' : 'microstrip', primary.confidence - 0.4, 'ignoring the coplanar grounds');
      }
      else if (coupledGap != null) {
        if (diffFlag) {
          add('differential-microstrip', primary.confidence - 0.12, 'balanced pair between reference planes');
          add('edge-coupled-microstrip', primary.confidence - 0.2, 'geometrically an edge-coupled pair');
        }
        else {
          add('edge-coupled-microstrip', primary.confidence - 0.14, 'two parallel traces with a narrow gap');
          add(hasMask ? 'edge-coupled-coated-microstrip' : 'edge-coupled-microstrip', primary.confidence - 0.18, 'coupled pair on the outer layer');
        }
      }
      else {
        if (primary.type === 'microstrip') add('coated-microstrip', 0.55, 'solder mask may be thin or absent');
        else if (primary.type === 'coated-microstrip') add('microstrip', 0.5, 'the mask model may not be populated');
        if (primary.type !== 'cpwg') add('cpwg', 0.35, 'if coplanar ground copper is nearby');
      }
      if (viaCount >= 4 && primary.type !== 'microstrip-via-fence') {
        add('microstrip-via-fence', 0.4 + Math.min(0.25, viaCount * 0.02), `${viaCount} vias near the path`);
      }
    }
    else {
      if (refs.above && refs.below) {
        if (primary.type !== 'stripline') add('stripline', primary.confidence - 0.12, 'inner trace between two reference planes');
        if (coupledGap != null) {
          add(diffFlag ? 'differential-stripline' : 'edge-coupled-stripline', primary.confidence - 0.1, 'coupled inner pair');
        }
        else {
          add('asymmetric-stripline', primary.confidence - 0.22, 'reference planes may be at unequal heights');
          add('offset-stripline', primary.confidence - 0.28, 'the trace may be offset from the center');
        }
      }
      if (viaCount >= 10) add('siw', 0.5, `${viaCount} vias near the path`);
    }

    candidates.sort((a, b) => (b.confidence - a.confidence) || a.type.localeCompare(b.type));
    const top = candidates[0];
    // primary should be the top-ranked candidate; keep the original object
    // when it is first so its reason list stays together.
    const outPrimary = top.type === primary.type ? primary : top;

    return {
      primary: { type: outPrimary.type, confidence: outPrimary.confidence, reasons: outPrimary.reasons.slice() },
      candidates: candidates.map(c => ({ type: c.type, confidence: c.confidence, reasons: c.reasons.slice() })),
    };
  }

  // ---------- validation ----------
  function validate(typeId, params) {
    const issues = [];
    const type = byId(typeId);
    if (!type) {
      issues.push({ key: null, level: 'error', message: `Unknown transmission-line type "${typeId}".` });
      return issues;
    }
    const p = params && typeof params === 'object' ? params : {};
    for (const def of type.params) {
      const raw = Object.prototype.hasOwnProperty.call(p, def.key) ? p[def.key] : def.default;
      if (raw === undefined || raw === null || raw === '') {
        issues.push({ key: def.key, level: 'error', message: `${def.label} (${def.key}) is required for ${type.name}.` });
        continue;
      }
      const v = typeof raw === 'number' ? raw : Number(raw);
      if (!Number.isFinite(v)) {
        issues.push({ key: def.key, level: 'error', message: `${def.label} (${def.key}) must be a finite number.` });
        continue;
      }
      if (def.key === 'tanD') {
        if (v < 0) issues.push({ key: def.key, level: 'error', message: `${def.label} (${def.key}) cannot be negative.` });
      }
      else if (def.key === 'er') {
        if (v <= 0) issues.push({ key: def.key, level: 'error', message: `${def.label} (${def.key}) must be greater than 0.` });
      }
      else if (def.key === 'offset') {
        // an offset may legitimately be zero
      }
      else if (def.unit === 'mm' && v <= 0) {
        issues.push({ key: def.key, level: 'error', message: `${def.label} (${def.key}) must be greater than 0 mm.` });
      }
    }
    return issues;
  }

  const SOLVABLE_SOLVERS = new Set(['microstrip', 'stripline', 'cpwg']);
  function solvable(typeId) {
    const t = byId(typeId);
    return !!(t && SOLVABLE_SOLVERS.has(t.solver));
  }

  return { list, byId, recognizeSimple, detect, validate, solvable, TYPES };
});
