/* CAMView — trace-sim: turns a selected trace/net and a fab stackup into a
 * transmission-line report.
 *
 *  selection -> path segments -> unique 2D cross-sections (trace-sim-cross)
 *  -> frequency sweep (trace-sim-line) -> report object + .s2p writer.
 *
 * Pure module (no DOM), classic script (window.TraceSim) and require() in Node.
 */
(function (root, factory) {
  const req = n => (typeof require === 'function' ? require(n) : null);
  const api = factory(root.TraceSimCross || req('./trace-sim-cross.js'),
    root.TraceSimLine || req('./trace-sim-line.js'),
    root.Board3DStackup || req('./board3d-stackup.js'),
    root.TraceSimVia || req('./trace-sim-via.js'));
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TraceSim = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Cross, Line, SU, Via) {
  'use strict';

  const mmPerUnit = units => units === 1 ? 1 : units === 2 ? 25.4 : 0.0254;
  const FR4 = { er: 4.4, tand: 0.02 };
  const round = (v, n = 5) => +(+v).toFixed(n);

  // ---------- path extraction ----------
  const copperLayer = (model, L) => !!(model.layers && model.layers[L] && model.layers[L].copper && !model.layers[L].pseudo);
  function isTraceLike(model, it) {
    if (!it || it.t !== 'poly' || !Array.isArray(it.pts) || it.pts.length < 4) return false;
    if (it.fill || it.neg || !(it.w > 0)) return false;
    if (!copperLayer(model, it.L)) return false;
    if (it.cls && !/^(trace|line|copper)$/.test(it.cls)) return false;
    return true;
  }

  function itemSegments(model, it, k) {
    const pts = it.pts, out = [];
    for (let i = 0; i + 3 < pts.length; i += 2) {
      const x1 = pts[i] * k, y1 = pts[i + 1] * k, x2 = pts[i + 2] * k, y2 = pts[i + 3] * k;
      const len = Math.hypot(x2 - x1, y2 - y1);
      if (len > 1e-9) out.push({ a: [x1, y1], b: [x2, y2], len });
    }
    if (!out.length) return null;
    return { item: it, layer: it.L, widthMm: it.w * k, pts: pts.map(v => v * k), lenMm: out.reduce((s, q) => s + q.len, 0) };
  }

  // Chain trace pieces end to end on a layer (endpoints within 0.01 mm).
  // Endpoints are indexed once, so a net with n pieces costs O(n) instead of
  // scanning every unused piece at every step (a 9k-piece pour net used to take
  // seconds per call and the studio collects the same path several times).
  function chainPieces(pieces) {
    const kp = (x, y) => Math.round(x * 100) + ',' + Math.round(y * 100);
    const n = pieces.length;
    const byStart = new Map(), byEnd = new Map();
    const push = (map, key, i) => {
      let list = map.get(key);
      if (!list) { list = { items: [], pos: 0 }; map.set(key, list); }
      list.items.push(i);
    };
    for (let i = 0; i < n; i++) {
      const q = pieces[i].pts;
      const sa = kp(q[0], q[1]), sb = kp(q[q.length - 2], q[q.length - 1]);
      push(byStart, sa, i);
      if (sb !== sa) push(byEnd, sb, i);
    }
    const used = new Uint8Array(n);
    // Next unused piece touching `key`, lowest index first; an index that
    // matches at both ends (closed loop) is consumed through byStart.
    const take = (key, preferStart) => {
      const A = byStart.get(key), B = byEnd.get(key);
      for (;;) {
        if (A) while (A.pos < A.items.length && used[A.items[A.pos]]) A.pos++;
        if (B) while (B.pos < B.items.length && used[B.items[B.pos]]) B.pos++;
        const av = A && A.pos < A.items.length ? A.items[A.pos] : Infinity;
        const bv = B && B.pos < B.items.length ? B.items[B.pos] : Infinity;
        if (av === Infinity && bv === Infinity) return null;
        if (av < bv || (av === bv && preferStart)) { A.pos++; return { j: av, fromStart: true }; }
        B.pos++;
        return { j: bv, fromStart: false };
      }
    };
    const chains = [];
    for (let s = 0; s < n; s++) {
      if (used[s]) continue;
      used[s] = 1;
      const chain = [pieces[s]];
      // grow forward from the chain end
      for (;;) {
        const q = chain[chain.length - 1].pts;
        const hit = take(kp(q[q.length - 2], q[q.length - 1]), true);
        if (!hit) break;
        used[hit.j] = 1;
        const p = pieces[hit.j];
        chain.push(hit.fromStart ? p : Object.assign({}, p, { pts: reversePts(p.pts) }));
      }
      // grow backward from the chain start
      for (;;) {
        const q = chain[0].pts;
        const hit = take(kp(q[0], q[1]), false);
        if (!hit) break;
        used[hit.j] = 1;
        const p = pieces[hit.j];
        chain.unshift(hit.fromStart ? Object.assign({}, p, { pts: reversePts(p.pts) }) : p);
      }
      chains.push(chain);
    }
    return chains;
  }
  function reversePts(pts) {
    const out = [];
    for (let i = pts.length - 2; i >= 0; i -= 2) out.push(pts[i], pts[i + 1]);
    return out;
  }

  // Find the ordered path of a net (or a single trace item) on the design.
  function collectPath(model, opts = {}) {
    if (!model) throw new Error('No design is open.');
    const k = mmPerUnit(model.units);
    const item = opts.item || null;
    const net = opts.net || (item && item.net) || null;
    const onlyItem = !!opts.onlyItem || (item && !net);
    let items;
    if (onlyItem) items = item && isTraceLike(model, item) ? [item] : [];
    else if (net) items = model.items.filter(it => it.net === net && isTraceLike(model, it));
    else items = [];
    if (!items.length) throw new Error(net ? `Net ${net} has no routed trace geometry to simulate.` : 'The selected object is not a routed trace.');
    const warnings = [];
    const pieces = items.map(it => itemSegments(model, it, k)).filter(Boolean);
    const byLayer = new Map();
    for (const p of pieces) { if (!byLayer.has(p.layer)) byLayer.set(p.layer, []); byLayer.get(p.layer).push(p); }
    const segments = [];
    for (const [layer, list] of byLayer) {
      const chains = chainPieces(list);
      if (chains.length > 1) warnings.push(`Layer ${layer}: the net has ${chains.length} separate copper chains; they are simulated as one series line.`);
      for (const chain of chains) {
        let run = null;
        for (const p of chain) {
          if (run && Math.abs(run.widthMm - p.widthMm) < 1e-6) {
            run.lengthMm += p.lenMm;
            run.parts.push(p.pts);
          }
          else {
            if (run && run.lengthMm > 0) segments.push(run);
            run = { layer, widthMm: p.widthMm, lengthMm: p.lenMm, chain: chains.indexOf(chain), parts: [p.pts] };
          }
        }
        if (run && run.lengthMm > 0) segments.push(run);
      }
    }
    return { net, onlyItem, layers: [...byLayer.keys()], segments, warnings, itemCount: items.length };
  }

  // ---------- stackup -> cross-section geometry ----------
  function copperPositions(stack) {
    const out = [];
    stack.layers.forEach((l, i) => { if (l.kind === 'copper') out.push({ i, layer: l, index: l.index ?? out.length + 1 }); });
    return out;
  }
  function dielectricBetween(stack, posA, posB) {
    let t = 0, ert = 0, tt = 0, material = [];
    for (let i = posA + 1; i < posB; i++) {
      const l = stack.layers[i];
      if (l.kind === 'copper') continue;
      t += l.t;
      ert += l.t * (l.er ?? FR4.er);
      tt += l.t * (l.tand ?? FR4.tand);
      if (l.material) material.push(l.material);
    }
    if (!(t > 0)) return { t: 0.1, er: FR4.er, tand: FR4.tand, material: material.join(' + ') };
    return { t, er: ert / t, tand: tt / t, material: material.join(' + ') };
  }
  // Which design copper layer a stackup copper index corresponds to.
  function designLayerFromStack(stackIndex, stackCu, designMax) {
    if (stackIndex === 1) return 1;
    if (stackIndex === stackCu && designMax > 1) return designMax;
    if (stackIndex < designMax) return stackIndex;
    return null;
  }
  function designToStackIndex(designLayer, designMax, stackCu) {
    if (designMax <= 1) return 1;
    if (designLayer === 1) return 1;
    if (designLayer === designMax) return stackCu;
    return Math.min(Math.max(designLayer, 2), Math.max(2, stackCu - 1));
  }

  // The cross-section description for one design copper layer.
  // Returns { type, designLayer, stackIndex, name, referenceLayer, referenceName,
  //           w, t, ...solver geometry, er, tand, f0, mask }
  function layerSpec(stackup, designLayer, designMax, widthMm) {
    const cu = copperPositions(stackup);
    if (!cu.length) throw new Error('The stackup has no copper layers.');
    if (designMax <= 1) throw new Error('A single-sided board has no reference plane to form a transmission line.');
    const si = designToStackIndex(designLayer, designMax, cu.length);
    const cur = cu[si - 1];
    if (!cur) throw new Error(`The stackup has no copper layer for design layer ${designLayer}.`);
    const t = cur.layer.t;
    const mask = stackup.mask && (designLayer === 1 || designLayer === designMax)
      ? { t: stackup.mask.t, er: stackup.mask.er } : undefined;
    const isTop = designLayer === 1, isBottom = designLayer === designMax && designMax > 1;
    const f0 = (stackup.erFreq ?? 1) * 1e9;
    if (isTop || isBottom) {
      const other = isTop ? cu[si] : cu[si - 2];
      if (!other) throw new Error(`Design layer ${designLayer} has no reference plane in the stackup.`);
      const d = dielectricBetween(stackup, Math.min(cur.i, other.i), Math.max(cur.i, other.i));
      const refIdx = isTop ? si + 1 : si - 1;
      return {
        type: 'microstrip', designLayer, stackIndex: si, name: `L${designLayer}`,
        referenceLayer: designLayerFromStack(refIdx, cu.length, designMax),
        referenceName: other.layer.name || `L${refIdx}`,
        w: widthMm, h: d.t, t, er: d.er, tand: d.tand, f0, mask, side: isTop ? 'top' : 'bottom',
      };
    }
    // inner layer: stripline between the copper above and below
    const above = cu[si - 2], below = cu[si];
    if (!above || !below) throw new Error(`Inner layer ${designLayer} needs copper planes on both sides.`);
    const dAbove = dielectricBetween(stackup, above.i, cur.i);
    const dBelow = dielectricBetween(stackup, cur.i, below.i);
    return {
      type: 'stripline', designLayer, stackIndex: si, name: `L${designLayer}`,
      referenceLayer: designLayerFromStack(si - 1, cu.length, designMax),
      referenceName: (above.layer.name || `L${si - 1}`) + ' / ' + (below.layer.name || `L${si + 1}`),
      w: widthMm, hBelow: dBelow.t, hAbove: dAbove.t, t,
      er: (dAbove.t * dAbove.er + dBelow.t * dBelow.er) / (dAbove.t + dBelow.t),
      erBelow: dBelow.er, erAbove: dAbove.er,
      tand: (dAbove.t * dAbove.tand + dBelow.t * dBelow.tand) / (dAbove.t + dBelow.t),
      f0, mask: undefined,
    };
  }

  // ---------- cross-section solve (cached) ----------
  const cache = new Map();
  function clearCache() { cache.clear(); }
  // Manual transmission-line override from the RF studio. The solver supports
  // microstrip (with optional mask), stripline and grounded coplanar; the other
  // catalogued types are mapped onto the closest supported model.
  const LINE_OVERRIDES = {
    microstrip: 'microstrip', 'coated-microstrip': 'microstrip', 'embedded-microstrip': 'microstrip',
    'inverted-microstrip': 'microstrip', 'edge-coupled-microstrip': 'microstrip',
    'edge-coupled-coated-microstrip': 'microstrip', 'differential-microstrip': 'microstrip',
    stripline: 'stripline', 'asymmetric-stripline': 'stripline', 'offset-stripline': 'stripline',
    'edge-coupled-stripline': 'stripline', 'broadside-coupled-stripline': 'stripline',
    'differential-stripline': 'stripline',
    cpwg: 'cpwg', gcpw: 'cpwg', 'grounded-cpw': 'cpwg', 'conductor-backed-cpw': 'cpwg',
    cpw: 'cpwg', slotline: 'cpwg',
  };
  function applyLineOverride(spec, opts) {
    const type = opts && opts.lineType ? String(opts.lineType) : '';
    if (!type) return spec;
    const mapped = LINE_OVERRIDES[type];
    if (!mapped) return spec;
    const p = (opts && opts.lineParams) || {};
    const out = Object.assign({}, spec);
    out.requestedType = type;
    if (mapped === 'stripline') {
      if (out.hAbove == null) { out.hAbove = out.h ?? 0.2; out.hBelow = out.h ?? 0.2; }
      out.erAbove = out.erAbove ?? out.er; out.erBelow = out.erBelow ?? out.er;
      out.type = 'stripline';
    } else if (mapped === 'cpwg') {
      out.type = 'cpwg';
      out.h = out.h ?? out.hBelow ?? 0.2;
      const g = Number(p.gap);
      out.gap = Number.isFinite(g) && g > 0 ? g : (Number(out.gap) > 0 ? +out.gap : 0.2);
    } else {
      out.type = 'microstrip';
      out.h = out.h ?? out.hBelow ?? 0.2;
    }
    if (Number.isFinite(+p.h) && +p.h > 0) {
      if (mapped === 'stripline') { out.hAbove = +p.h; out.hBelow = +p.h; } else out.h = +p.h;
    }
    if (Number.isFinite(+p.er) && +p.er > 1) { out.er = +p.er; if (mapped === 'stripline') { out.erAbove = +p.er; out.erBelow = +p.er; } }
    if (Number.isFinite(+p.gap) && +p.gap > 0) out.gap = +p.gap;
    if (Number.isFinite(+p.w) && +p.w > 0) out.w = +p.w;
    return out;
  }
  function crossSection(spec, opts = {}) {
    const quality = opts.quality ?? 1;
    const key = JSON.stringify([spec.type, round(spec.w, 6), round(spec.t, 6), round(spec.h ?? spec.hBelow ?? 0, 6),
      round(spec.hAbove ?? 0, 6), round(spec.er, 4), round(spec.erBelow ?? 0, 4), round(spec.erAbove ?? 0, 4),
      spec.mask ? [round(spec.mask.t, 6), round(spec.mask.er, 4)] : null, round(spec.gap ?? 0, 6), quality]);
    if (cache.has(key)) return cache.get(key);
    let res;
    if (spec.type === 'stripline') {
      res = Cross.stripline({ w: spec.w, t: spec.t, hBelow: spec.hBelow, hAbove: spec.hAbove, erBelow: spec.erBelow, erAbove: spec.erAbove, quality });
    } else if (spec.type === 'cpwg') {
      res = Cross.cpwg({ w: spec.w, gap: spec.gap ?? 0.2, h: spec.h, t: spec.t, er: spec.er, mask: spec.mask, quality });
    } else {
      res = Cross.microstrip({ w: spec.w, h: spec.h, t: spec.t, er: spec.er, mask: spec.mask, quality });
    }
    res = Object.assign({}, res, { tMm: spec.t, widthMm: spec.w, type: spec.type, er: spec.er, tand: spec.tand, f0: spec.f0 });
    cache.set(key, res);
    return res;
  }

  function logspace(fmin, fmax, n) {
    const out = new Array(n);
    const r = fmax / fmin;
    for (let i = 0; i < n; i++) out[i] = fmin * Math.pow(r, i / (n - 1));
    return out;
  }
  function linspace(fmin, fmax, n) {
    const out = new Array(n);
    for (let i = 0; i < n; i++) out[i] = fmin + (fmax - fmin) * i / Math.max(1, n - 1);
    return out;
  }
  const nearestIndex = (freq, f) => {
    let best = 0, bd = Infinity;
    for (let i = 0; i < freq.length; i++) { const d = Math.abs(freq[i] - f); if (d < bd) { bd = d; best = i; } }
    return best;
  };

  const db20 = (re, im) => 20 * Math.log10(Math.max(Math.hypot(re, im), 1e-12));

  // ---------- de-embedding: strip length from the start of the path ----------
  function polylineLen(pts) {
    let len = 0;
    for (let i = 0; i + 3 < pts.length; i += 2) len += Math.hypot(pts[i + 2] - pts[i], pts[i + 3] - pts[i + 1]);
    return len;
  }
  function trimPolyline(pts, strip) {
    const total = polylineLen(pts);
    if (strip >= total - 1e-12) return [];
    if (strip <= 1e-12) return pts.slice();
    const n = pts.length / 2;
    let acc = 0, segIdx = 0, segLen = 1, segT = 0;
    for (let i = 0; i + 1 < n; i++) {
      const len = Math.hypot(pts[2 * (i + 1)] - pts[2 * i], pts[2 * (i + 1) + 1] - pts[2 * i + 1]);
      if (acc + len >= strip) {
        segIdx = i; segLen = len || 1; segT = (strip - acc) / segLen;
        break;
      }
      acc += len;
    }
    const x = pts[2 * segIdx] + (pts[2 * (segIdx + 1)] - pts[2 * segIdx]) * segT;
    const y = pts[2 * segIdx + 1] + (pts[2 * (segIdx + 1) + 1] - pts[2 * segIdx + 1]) * segT;
    const out = [x, y];
    for (let j = segIdx + 1; j < n; j++) out.push(pts[2 * j], pts[2 * j + 1]);
    return out;
  }
  function trimPathStart(segs, strip) {
    const out = [];
    let rem = strip;
    for (const s of segs) {
      if (rem <= 1e-12) { out.push(s); continue; }
      if (rem >= s.lengthMm - 1e-12) { rem -= s.lengthMm; continue; }
      const newParts = [];
      let r = rem;
      for (const pts of (s.parts || [])) {
        if (r <= 1e-12) { newParts.push(pts); continue; }
        const plen = polylineLen(pts);
        if (r >= plen - 1e-12) { r -= plen; continue; }
        const trimmed = trimPolyline(pts, r);
        r = 0;
        if (trimmed.length >= 4) newParts.push(trimmed);
      }
      const newLen = s.lengthMm - rem;
      if (newLen > 1e-9) out.push(Object.assign({}, s, { lengthMm: newLen, parts: newParts.length ? newParts : (s.parts || []) }));
      rem = 0;
    }
    return out;
  }

  // ---------- vias present on the selected net ----------
  function stackupDielectric(stackup) {
    let t = 0, ert = 0, tt = 0;
    for (const l of stackup.layers) {
      if (l.kind === 'copper') continue;
      t += l.t; ert += l.t * (l.er ?? FR4.er); tt += l.t * (l.tand ?? FR4.tand);
    }
    if (!(t > 0)) return { er: FR4.er, tand: FR4.tand };
    return { er: ert / t, tand: tt / t };
  }
  function viaSpanLength(stackup, designMax, minL, maxL) {
    const cu = copperPositions(stackup);
    const fallback = stackup.thickness || 1.6;
    if (!cu.length || designMax <= 1) return fallback;
    if (minL == null || maxL == null) return fallback;
    let a = designToStackIndex(minL, designMax, cu.length);
    let b = designToStackIndex(maxL, designMax, cu.length);
    if (a > b) { const tmp = a; a = b; b = tmp; }
    if (a === b) return fallback;
    const ia = cu[a - 1].i, ib = cu[b - 1].i;
    let len = 0;
    for (let i = Math.min(ia, ib); i <= Math.max(ia, ib); i++) len += (stackup.layers[i] && stackup.layers[i].t) || 0;
    return len > 0 ? len : fallback;
  }

  function collectVias(model, path, stackup, designMax, opts, fmin, fmax) {
    const net = path.net;
    if (!net) return [];
    const k = mmPerUnit(model.units);
    const items = (model.items || []).filter(it => it && it.net === net &&
      (it.cls === 'via' || (it.cls === 'drill' && it.plated !== false)));
    if (!items.length) return [];
    // A via is usually several copper pad items at the same XY plus one
    // drill item. Group them by position so one via is modelled once.
    const groups = new Map();
    for (const it of items) {
      let cx = it.cx, cy = it.cy;
      if (!(Number.isFinite(cx) && Number.isFinite(cy)) && it.bb) { cx = (it.bb[0] + it.bb[2]) / 2; cy = (it.bb[1] + it.bb[3]) / 2; }
      if (!(Number.isFinite(cx) && Number.isFinite(cy))) { cx = 0; cy = 0; }
      const key = Math.round(cx * 100) + ',' + Math.round(cy * 100);
      let g = groups.get(key);
      if (!g) { g = { cx, cy, items: [] }; groups.set(key, g); }
      g.items.push(it);
    }
    const die = stackupDielectric(stackup);
    const f0 = (stackup.erFreq ?? 1) * 1e9;
    const out = [];
    for (const g of groups.values()) {
      const defaults = [];
      let rawDrill = 0;
      for (const it of g.items) {
        if (it.drill > 0) rawDrill = Math.max(rawDrill, it.drill);
        else if (it.cls === 'drill' && it.r > 0) rawDrill = Math.max(rawDrill, it.r * 2);
      }
      let drillMm;
      if (rawDrill > 0) drillMm = rawDrill * k;
      else { drillMm = opts.viaDrillMm > 0 ? opts.viaDrillMm : 0.3; defaults.push('drill'); }

      let rawPad = 0;
      for (const it of g.items) {
        if (it.size > 0) rawPad = Math.max(rawPad, it.size);
        else if (it.cls === 'via' && it.t === 'circ' && it.r > 0) rawPad = Math.max(rawPad, it.r * 2);
      }
      let padMm;
      if (rawPad > 0) padMm = rawPad * k;
      else { padMm = opts.viaPadMm > 0 ? opts.viaPadMm : drillMm * 2; defaults.push('pad'); }

      let rawAnti = 0;
      for (const it of g.items) if (it.antipad > 0) rawAnti = Math.max(rawAnti, it.antipad);
      let antipadMm;
      if (rawAnti > 0) antipadMm = rawAnti * k;
      else { antipadMm = opts.viaAntipadMm > 0 ? opts.viaAntipadMm : padMm + 0.5; defaults.push('antipad'); }

      const layerSet = new Set();
      for (const it of g.items) {
        if (it.L != null && model.layers && model.layers[it.L] && model.layers[it.L].copper && !model.layers[it.L].pseudo) layerSet.add(+it.L);
      }
      const layerList = [...layerSet].sort((a, b) => a - b);
      const layerFrom = layerList.length ? layerList[0] : null;
      const layerTo = layerList.length ? layerList[layerList.length - 1] : null;
      let lengthMm;
      if (opts.viaLengthMm > 0) lengthMm = opts.viaLengthMm;
      else if (layerFrom != null && layerTo != null && layerFrom !== layerTo) {
        lengthMm = viaSpanLength(stackup, designMax, layerFrom, layerTo);
      } else {
        lengthMm = stackup.thickness || 1.6;
        defaults.push('length');
      }
      const stubMm = opts.viaStubMm > 0 ? opts.viaStubMm : lengthMm;
      const vm = Via.viaModel({
        drillMm, lengthMm, padMm, antipadMm, stubMm,
        er: die.er, tand: die.tand, f0, tempC: opts.tempC ?? 20,
        platingMm: opts.viaPlatingUm > 0 ? opts.viaPlatingUm * 1e-3 : undefined,
      });
      const sMax = Via.viaS(vm, fmax, opts.portZ ?? 50);
      const lossAtFmaxDb = -db20(sMax.s21r, sMax.s21i);
      const returnLossDb = -db20(sMax.s11r, sMax.s11i);
      const resonanceGHz = vm.fStubGHz;
      out.push({
        id: out.length + 1,
        x: round(g.cx * k, 4), y: round(g.cy * k, 4),
        layerFrom, layerTo,
        drillMm: round(drillMm, 4), lengthMm: round(lengthMm, 4),
        padMm: round(padMm, 4), antipadMm: round(antipadMm, 4),
        stubMm: round(stubMm, 4),
        LnH: round(vm.LnH, 4), CpF: round(vm.CpF, 4),
        RdcOhm: round(vm.RdcOhm, 5), RskinOhm: round(vm.RskinOhm, 5),
        resonanceGHz: round(resonanceGHz, 3), fStubGHz: round(resonanceGHz, 3),
        stubResonanceGHz: round(resonanceGHz, 3), stubResonance: round(resonanceGHz, 3),
        lossAtFmaxDb: round(lossAtFmaxDb, 4), insertionLossDb: round(lossAtFmaxDb, 4),
        insertionLossAtFmaxDb: round(lossAtFmaxDb, 4),
        returnLossDb: round(returnLossDb, 2),
        stubInBand: resonanceGHz >= fmin / 1e9 && resonanceGHz <= fmax / 1e9,
        approximate: defaults.length > 0,
        defaults,
        position: null,
        _vm: vm,
      });
    }
    return out;
  }

  function buildElements(simSegs, vias) {
    const elements = [];
    let vi = 0;
    for (let i = 0; i < simSegs.length; i++) {
      if (i > 0 && simSegs[i].layer !== simSegs[i - 1].layer && vi < vias.length) {
        const v = vias[vi++];
        v.position = 'layer-transition';
        elements.push({ kind: 'via', via: v });
      }
      elements.push({ kind: 'line', seg: simSegs[i] });
    }
    while (vi < vias.length) {
      const v = vias[vi++];
      v.position = 'end';
      elements.push({ kind: 'via', via: v });
    }
    return elements;
  }

  // ---------- ABCD cascade including lumped via elements ----------
  const C2 = Line.complex;
  const cscale2 = (a, s) => [a[0] * s, a[1] * s];
  const IDENT2 = [[1, 0], [0, 0], [0, 0], [1, 0]];
  function mmul2(x, y) {
    return [
      C2.cadd(C2.cmul(x[0], y[0]), C2.cmul(x[1], y[2])),
      C2.cadd(C2.cmul(x[0], y[1]), C2.cmul(x[1], y[3])),
      C2.cadd(C2.cmul(x[2], y[0]), C2.cmul(x[3], y[2])),
      C2.cadd(C2.cmul(x[2], y[1]), C2.cmul(x[3], y[3])),
    ];
  }
  function solveElementsAt(elements, f, opts = {}) {
    const portZ = opts.portZ ?? 50;
    let abcd = IDENT2, lossCu = 0, lossDi = 0, totalLen = 0, zsum = 0;
    for (const el of elements) {
      if (el.kind === 'line') {
        const seg = el.seg, lenM = seg.lengthMm * 1e-3;
        if (!(lenM > 0)) continue;
        const rl = Line.rlgc(seg, f, opts);
        abcd = mmul2(abcd, Line.segmentABCD(rl, lenM, f));
        const alphaC = rl.R / (2 * rl.Z0) * lenM, alphaD = rl.G * rl.Z0 / 2 * lenM;
        lossCu += 20 / Math.LN10 * alphaC;
        lossDi += 20 / Math.LN10 * alphaD;
        totalLen += lenM; zsum += rl.Z0 * lenM;
      } else if (el.kind === 'via') {
        abcd = mmul2(abcd, Via.viaABCD(el.via._vm, f));
      }
    }
    const s = Line.solveS(abcd, portZ);
    return { s11: s.s11, s21: s.s21, s12: s.s12, s22: s.s22, lossCuDb: lossCu, lossDiDb: lossDi,
      z0: totalLen ? zsum / totalLen : 0, totalLen };
  }
  function sweepElements(elements, freqs, opts = {}) {
    const out = { freq: [], s11r: [], s11i: [], s21r: [], s21i: [], s12r: [], s12i: [], s22r: [], s22i: [],
      z0: [], lossCuDb: [], lossDiDb: [], gdPs: [] };
    let prevPhase = null, prevF = null;
    for (const f of freqs) {
      const r = solveElementsAt(elements, f, opts);
      out.freq.push(f);
      out.s11r.push(r.s11[0]); out.s11i.push(r.s11[1]);
      out.s21r.push(r.s21[0]); out.s21i.push(r.s21[1]);
      out.s12r.push(r.s12[0]); out.s12i.push(r.s12[1]);
      out.s22r.push(r.s22[0]); out.s22i.push(r.s22[1]);
      out.z0.push(r.z0); out.lossCuDb.push(r.lossCuDb); out.lossDiDb.push(r.lossDiDb);
      const mag = C2.cabs(r.s21), phase = C2.cangle(r.s21);
      let gd = 0;
      if (prevPhase !== null) {
        let dphi = phase - prevPhase;
        while (dphi > Math.PI) dphi -= 2 * Math.PI;
        while (dphi < -Math.PI) dphi += 2 * Math.PI;
        gd = -dphi / (2 * Math.PI * (f - prevF)) * 1e12;
      }
      out.gdPs.push(gd);
      prevPhase = phase; prevF = f;
    }
    if (out.gdPs.length > 1) out.gdPs[0] = out.gdPs[1];
    return out;
  }
  function tdrElements(elements, opts = {}) {
    const portZ = opts.portZ ?? 50, fmax = opts.fmax ?? 3e9, Nf = opts.points ?? 256, N = opts.nfft ?? 1024;
    const df = fmax / (Nf - 1);
    const H = new Array(N);
    const dc = solveElementsAt(elements, 0, opts);
    H[0] = [dc.s11[0], 0];
    for (let k = 1; k < Nf; k++) {
      const r = solveElementsAt(elements, k * df, opts);
      H[k] = r.s11;
      H[N - k] = [r.s11[0], -r.s11[1]];
    }
    const h = new Float64Array(N);
    for (let n = 0; n < N; n++) {
      let re = 0;
      const a = -2 * Math.PI * n / N;
      for (let k = 0; k < N; k++) {
        if (!H[k]) continue;
        const ang = a * k;
        re += H[k][0] * Math.cos(ang) - H[k][1] * Math.sin(ang);
      }
      h[n] = re / N;
    }
    const dt = 1 / (N * df);
    const epsEff = opts.epsEff ?? (elements[0] && elements[0].seg && elements[0].seg.cross ? elements[0].seg.cross.epsEff : 4);
    const v = Line.C0 / Math.sqrt(Math.max(1, epsEff));
    const timePs = [], distanceMm = [], z = [], gamma = [];
    let acc = 0;
    for (let n = 0; n < N; n++) {
      acc += h[n];
      timePs.push(n * dt * 1e12);
      distanceMm.push(n * dt * v / 2 * 1e3);
      const g = Math.max(-0.999, Math.min(0.999, acc));
      gamma.push(g);
      z.push(portZ * (1 + g) / (1 - g));
    }
    return { timePs, distanceMm, z, gamma, dt, df, fmax, nfft: N, points: Nf, portZ };
  }

  // ---------- quasi-TEM validity range ----------
  function computeValidity(crossRows, fmax) {
    let fv = Infinity, lim = null;
    for (const r of crossRows) {
      const dimM = Math.max(r.h ?? 0, r.widthMm ?? 0) * 1e-3;
      const er = Math.max(1, r.er ?? FR4.er);
      if (!(dimM > 0)) continue;
      const f = 299792458 / (20 * dimM * Math.sqrt(er));
      if (f < fv) { fv = f; lim = r; }
    }
    const has = Number.isFinite(fv);
    const valid = has ? fmax <= fv : true;
    const fValidGHz = has ? fv / 1e9 : null;
    let note;
    if (!has) note = 'No cross-section geometry to estimate the quasi-TEM limit.';
    else if (valid) note = `Quasi-TEM limit from L${lim.layer} (max(h,w) ${Math.max(lim.h ?? 0, lim.widthMm).toFixed(3)} mm, er ${(+lim.er).toFixed(2)}); the sweep stays below it.`;
    else note = `Sweep exceeds the quasi-TEM limit of ${fValidGHz.toFixed(2)} GHz (L${lim.layer}); results above it are extrapolated.`;
    return { fValidGHz, fmaxGHz: fmax / 1e9, valid, note, limitLayer: lim ? lim.layer : null };
  }

  // ---------- bends and width steps ----------
  function buildDiscontinuities(pathSegs, segMeta, ctx) {
    const fmax = ctx.fmax, portZ = ctx.portZ, bendMinDeg = ctx.bendMinDeg;
    const out = [];
    let cumBefore = 0;
    for (let si = 0; si < pathSegs.length; si++) {
      const s = pathSegs[si];
      const meta = segMeta[si];
      if (!meta) { cumBefore += s.lengthMm; continue; }
      const spec = meta.spec;
      const er = spec.er ?? FR4.er, tMm = spec.t ?? 0.035;
      const hMm = spec.type === 'stripline'
        ? ((spec.hAbove ?? 0) + tMm + (spec.hBelow ?? 0))
        : (spec.h ?? 0.2);
      let local = 0;
      let prevVec = null, lastEnd = null;
      for (const pts of (s.parts || [])) {
        if (!pts || pts.length < 4) continue;
        // continue the turn history across contiguous pieces of one run
        if (lastEnd && Math.hypot(pts[0] - lastEnd[0], pts[1] - lastEnd[1]) > 1e-6) prevVec = null;
        for (let i = 0; i + 3 < pts.length; i += 2) {
          const x1 = pts[i], y1 = pts[i + 1], x2 = pts[i + 2], y2 = pts[i + 3];
          const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy);
          if (!(len > 1e-9)) continue;
          if (prevVec) {
            const den = Math.hypot(prevVec[0], prevVec[1]) * len;
            if (den > 0) {
              const dot = (prevVec[0] * dx + prevVec[1] * dy) / den;
              const cr = (prevVec[0] * dy - prevVec[1] * dx) / den;
              const defl = Math.abs(Math.atan2(cr, dot)) * 180 / Math.PI;
              if (defl >= bendMinDeg && defl < 179.5) {
                const bm = Via.bendModel({ widthMm: s.widthMm, tMm, angleDeg: defl, er, hMm });
                const sm = Via.discontinuityS({ L_H: bm.LseriesH, C_F: bm.CshuntF }, fmax, portZ);
                const rl = -db20(sm.s11r, sm.s11i), il = -db20(sm.s21r, sm.s21i);
                out.push({
                  kind: 'bend', label: `${Math.round(defl)}° bend L${s.layer}`,
                  layer: s.layer, atMm: round(cumBefore + local, 3),
                  x: round(x1, 4), y: round(y1, 4),
                  angleDeg: round(defl, 2), widthMm: round(s.widthMm, 4),
                  excessLengthMm: round(bm.excessLengthMm, 5),
                  LseriesNH: round(bm.LseriesNH, 5), CshuntPF: round(bm.CshuntPF, 5),
                  returnLossDb: round(rl, 2), insertionLossDb: round(il, 4),
                  lossAtFmaxDb: round(il, 4), reflectionLossDb: round(rl, 2),
                  note: `${Math.round(defl)}° bend, +${bm.excessLengthMm.toFixed(3)} mm equivalent, RL ~${rl.toFixed(1)} dB at ${(fmax / 1e9).toFixed(2)} GHz`,
                });
              }
            }
          }
          prevVec = [dx, dy];
          lastEnd = [x2, y2];
          local += len;
        }
      }
      cumBefore += s.lengthMm;
    }
    for (let si = 1; si < pathSegs.length; si++) {
      const a = pathSegs[si - 1], b = pathSegs[si];
      if (a.layer !== b.layer) continue;
      if (Math.abs(a.widthMm - b.widthMm) < 1e-4) continue;
      const meta = segMeta[si];
      if (!meta) continue;
      const spec = meta.spec;
      const tMm = spec.t ?? 0.035, er = spec.er ?? FR4.er;
      const hMm = spec.type === 'stripline'
        ? ((spec.hAbove ?? 0) + tMm + (spec.hBelow ?? 0))
        : (spec.h ?? 0.2);
      const sm = Via.stepModel({ w1Mm: a.widthMm, w2Mm: b.widthMm, tMm, er, hMm });
      const sS = Via.discontinuityS({ L_H: sm.LseriesH, C_F: sm.CshuntF }, fmax, portZ);
      const rl = -db20(sS.s11r, sS.s11i), il = -db20(sS.s21r, sS.s21i);
      let atMm = 0;
      for (let q = 0; q < si; q++) atMm += pathSegs[q].lengthMm;
      out.push({
        kind: 'step', label: `L${b.layer} ${a.widthMm.toFixed(3)}→${b.widthMm.toFixed(3)} mm`,
        layer: b.layer, atMm: round(atMm, 3),
        widthMm: round(b.widthMm, 4), w1Mm: round(a.widthMm, 4), w2Mm: round(b.widthMm, 4),
        ratio: round(sm.ratio, 3),
        LseriesNH: round(sm.LseriesNH, 5), CshuntPF: round(sm.CshuntPF, 5),
        returnLossDb: round(rl, 2), insertionLossDb: round(il, 4),
        lossAtFmaxDb: round(il, 4), reflectionLossDb: round(rl, 2),
        note: `Width step ${a.widthMm.toFixed(3)}→${b.widthMm.toFixed(3)} mm (Z0 ${sm.Z0_1.toFixed(1)}→${sm.Z0_2.toFixed(1)} Ω), RL ~${rl.toFixed(1)} dB at ${(fmax / 1e9).toFixed(2)} GHz`,
      });
    }
    out.sort((p, q) => p.atMm - q.atMm);
    return out;
  }

  // ---------- return-path (reference plane) check ----------
  function pointInPoly(x, y, pts) {
    let inside = false;
    const n = pts.length / 2;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const xi = pts[2 * i], yi = pts[2 * i + 1], xj = pts[2 * j], yj = pts[2 * j + 1];
      if (((yi > y) !== (yj > y)) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  function itemCovers(it, x, y) {
    if (it.bb) {
      const p = 1e-6;
      if (x < it.bb[0] - p || x > it.bb[2] + p || y < it.bb[1] - p || y > it.bb[3] + p) return false;
    }
    if ((it.t === 'poly' || it.t === 'region' || Array.isArray(it.pts)) && it.pts && it.pts.length >= 6) {
      if (!pointInPoly(x, y, it.pts)) return false;
      if (Array.isArray(it.holes)) for (const h of it.holes) if (Array.isArray(h) && h.length >= 6 && pointInPoly(x, y, h)) return false;
      return true;
    }
    if (it.t === 'circ' && it.cx != null && it.cy != null) return Math.hypot(x - it.cx, y - it.cy) <= Math.max(it.r || 0, 1e-9);
    return true;
  }
  function isCutoutItem(it) {
    return !!(it.neg || it.cutout || it.hole || (it.cls && /cutout|void|keepout|slot|hole/i.test(it.cls)));
  }
  function isPlaneItem(it) {
    if (!it || it.t === 'text') return false;
    if (it.neg) return false;
    if (it.cls && /^(trace|line|via|drill|pad|text|refdes|attr)$/i.test(it.cls)) return false;
    if (it.cls && /cutout|void|keepout|slot|hole/i.test(it.cls)) return false;
    if (it.t === 'poly' || Array.isArray(it.pts)) {
      return !!(it.fill || (it.cls && /copper|pour|plane|polygon|region|shape/i.test(it.cls)));
    }
    return !!(it.cls && /copper|pour|plane|polygon|region/i.test(it.cls));
  }
  function referenceLayersForSpec(spec, stackup, designMax) {
    const cu = copperPositions(stackup);
    const out = [];
    if (spec.referenceLayer != null) out.push(spec.referenceLayer);
    if (spec.type === 'stripline' && spec.stackIndex != null) {
      const below = spec.stackIndex + 1;
      if (cu[below - 1]) {
        const dl = designLayerFromStack(below, cu.length, designMax);
        if (dl != null && out.indexOf(dl) < 0) out.push(dl);
      }
    }
    return out;
  }
  function checkReturnPath(model, pathSegs, segMeta, stackup, designMax, k) {
    const items = model.items || [];
    const refs = new Map();
    const ensure = L => {
      if (!refs.has(L)) {
        const onLayer = items.filter(it => it && it.L === L);
        refs.set(L, {
          layer: L,
          candidates: onLayer.filter(it => !isCutoutItem(it) && isPlaneItem(it)),
          cutouts: onLayer.filter(it => isCutoutItem(it)),
          total: 0, covered: 0, gapCount: 0,
        });
      }
      return refs.get(L);
    };
    const sampleCounts = new Map();
    let maxSamples = 0;
    for (let si = 0; si < pathSegs.length; si++) {
      const meta = segMeta[si];
      if (!meta) continue;
      const segRefs = referenceLayersForSpec(meta.spec, stackup, designMax);
      for (const L of segRefs) ensure(L);
      for (const pts of (pathSegs[si].parts || [])) {
        if (!pts || pts.length < 4) continue;
        let local = 0;
        for (let i = 0; i + 3 < pts.length; i += 2) {
          const x1 = pts[i], y1 = pts[i + 1], x2 = pts[i + 2], y2 = pts[i + 3];
          const len = Math.hypot(x2 - x1, y2 - y1);
          if (!(len > 1e-9)) continue;
          const n = Math.min(128, Math.max(1, Math.ceil(len / 0.5)));
          for (let q = 0; q <= n; q++) {
            const t = q / n;
            const x = x1 + (x2 - x1) * t, y = y1 + (y2 - y1) * t;
            const xm = x / k, ym = y / k;
            for (const L of segRefs) {
              const r = ensure(L);
              if (!r.candidates.length) continue;
              const coveredByPlane = r.candidates.some(it => itemCovers(it, xm, ym));
              const inCutout = coveredByPlane && r.cutouts.some(it => itemCovers(it, xm, ym));
              const ok = coveredByPlane && !inCutout;
              r.total++;
              if (ok) r.covered++;
              else {
                r.gapCount++;
                if (!r.gaps) r.gaps = [];
                if (r.gaps.length < 20) r.gaps.push({ layer: L, x: round(x, 3), y: round(y, 3), atMm: round(local, 3) });
              }
            }
            maxSamples++;
          }
          local += len;
        }
      }
    }
    const layers = [...refs.values()];
    const refLayers = layers.map(r => r.layer);
    const withGeom = layers.filter(r => r.candidates.length > 0);
    let total = 0, covered = 0, gapCount = 0;
    const gaps = [];
    for (const r of withGeom) {
      total += r.total; covered += r.covered; gapCount += r.gapCount;
      for (const g of (r.gaps || [])) if (gaps.length < 20) gaps.push(g);
    }
    const hasGeometry = withGeom.length > 0;
    return {
      referenceLayers: refLayers,
      hasGeometry,
      checked: hasGeometry,
      coverage: total ? round(covered / total, 4) : null,
      gapCount,
      gaps,
      layers: layers.map(r => ({
        layer: r.layer,
        hasGeometry: r.candidates.length > 0,
        planeItems: r.candidates.length,
        samples: r.total,
        covered: r.covered,
        gapCount: r.gapCount,
      })),
      note: !refLayers.length
        ? 'No reference layer for this path.'
        : hasGeometry
          ? (gapCount ? `${gapCount} of ${total} path samples have no reference-plane copper.` : `${total} path samples covered by reference-plane copper.`)
          : `Model has no copper polygon on reference layer(s) ${refLayers.join(', ')}; return path assumed continuous.`,
    };
  }

  // ---------- optional coupled-line companion (trace-sim-coupled.js) ----------
  function getCoupledModule() {
    try {
      if (typeof globalThis !== 'undefined' && globalThis.TraceSimCoupled) return globalThis.TraceSimCoupled;
    } catch (e) { /* ignore */ }
    try {
      if (typeof require === 'function') return require('./trace-sim-coupled.js');
    } catch (e) { /* companion not installed */ }
    return null;
  }
  function firstNum() {
    for (let i = 0; i < arguments.length; i++) {
      const v = arguments[i];
      if (typeof v === 'number' && Number.isFinite(v)) return v;
      if (v && Array.isArray(v) && v.length) return v[0];
    }
    return null;
  }
  function normalizeCrosstalk(res, fallbackFreq) {
    if (!res || typeof res !== 'object') return null;
    if (res.crosstalk && typeof res.crosstalk === 'object' && !res.nextDb && !res.next) res = res.crosstalk;
    const next = res.nextDb || res.next_db || res.next || res.NEXT;
    const fext = res.fextDb || res.fext_db || res.fext || res.FEXT;
    if (!Array.isArray(next) || !Array.isArray(fext)) return null;
    const f = res.freq || res.freqs || res.frequencies;
    return {
      nextDb: next.map(Number),
      fextDb: fext.map(Number),
      freq: Array.isArray(f) ? f.map(Number) : fallbackFreq,
    };
  }
  function callCrosstalk(fn, cp, g, totalLen, freq, opts) {
    const portZ = opts.portZ ?? 50;
    const base = {
      lengthMm: totalLen, lenMm: totalLen, length: totalLen,
      freq, freqs: freq, frequencies: freq, portZ, sourceZ: portZ, loadZ: portZ,
      gapMm: g.gapMm, z0: cp.z0, zEven: cp.zEven, zOdd: cp.zOdd,
      zDiff: cp.zDiff, zCommon: cp.zCommon, kCoupling: cp.kCoupling,
      model: cp, coupled: cp,
    };
    const attempts = [];
    if (fn.length >= 4) {
      attempts.push(() => fn(Object.assign({}, g, cp), totalLen, freq, { portZ }));
      attempts.push(() => fn(Object.assign({}, g, cp, base), totalLen, freq, { portZ }));
    }
    if (fn.length === 3) {
      attempts.push(() => fn(Object.assign({}, g, cp), totalLen, freq));
      attempts.push(() => fn(Object.assign({}, g, cp, base), totalLen, freq));
    }
    if (fn.length === 2) {
      attempts.push(() => fn(cp, base));
      attempts.push(() => fn(Object.assign({}, g, cp), base));
    }
    attempts.push(() => fn(Object.assign({}, g, cp, base)));
    attempts.push(() => fn(cp, base));
    attempts.push(() => fn(Object.assign({}, cp, base)));
    for (const run of attempts) {
      try {
        const out = normalizeCrosstalk(run(), freq);
        if (out) return out;
      } catch (e) { /* try next signature */ }
    }
    return null;
  }
  function buildCoupling(specs, pathSegs, segMeta, totalLen, sweep, opts) {
    const mod = getCoupledModule();
    if (!mod || !pathSegs.length || !segMeta[0]) return null;
    const spec = segMeta[0].spec;
    const gapMm = opts.coupleGapMm;
    const g = {
      w: pathSegs[0].widthMm, s: gapMm, gapMm, gap: gapMm, spacingMm: gapMm,
      h: spec.type === 'stripline' ? ((spec.hAbove ?? 0) + spec.t + (spec.hBelow ?? 0)) : spec.h,
      t: spec.t, er: spec.er, mask: spec.mask, tand: spec.tand,
      hBelow: spec.hBelow, hAbove: spec.hAbove, erBelow: spec.erBelow, erAbove: spec.erAbove,
      lengthMm: totalLen, portZ: opts.portZ ?? 50, quality: opts.quality,
    };
    const fn = spec.type === 'stripline'
      ? (mod.coupledStripline || mod.coupledLine)
      : (mod.coupledMicrostrip || mod.coupledLine);
    if (typeof fn !== 'function') return null;
    let cp = null;
    try { cp = fn(g); } catch (e) {
      try { cp = fn(Object.assign({}, g, { spacingMm: gapMm, spaceMm: gapMm })); } catch (e2) { cp = null; }
    }
    if (!cp || typeof cp !== 'object') return null;
    const zEven = firstNum(cp.zEven, cp.Zeven, cp.z0e, cp.Z0e, cp.zeven);
    const zOdd = firstNum(cp.zOdd, cp.Zodd, cp.z0o, cp.Z0o, cp.zodd);
    let zDiff = firstNum(cp.zDiff, cp.Zdiff, cp.zdiff, cp.ZdiffOhm);
    let zCommon = firstNum(cp.zCommon, cp.Zcommon, cp.zcommon, cp.ZcommonOhm, cp.zcomm);
    if (!(zDiff > 0) && zEven > 0 && zOdd > 0) zDiff = 2 * zOdd;
    if (!(zCommon > 0) && zEven > 0 && zOdd > 0) zCommon = zEven / 2;
    let kCoupling = firstNum(cp.kCoupling, cp.k, cp.coupling, cp.k_coupling);
    if (!(kCoupling > 0) && zEven > 0 && zOdd > 0) kCoupling = (zEven - zOdd) / (zEven + zOdd);
    const z0 = firstNum(cp.z0, cp.Z0, cp.Z0Ohm, cp.singleEndedZ0);
    const xt = typeof mod.crosstalk === 'function'
      ? callCrosstalk(mod.crosstalk, Object.assign({}, cp, { z0, zEven, zOdd, zDiff, zCommon, kCoupling }), g, totalLen, sweep.freq, opts)
      : null;
    return {
      gapMm,
      z0: z0 == null ? undefined : z0,
      zEven: zEven == null ? undefined : zEven,
      zOdd: zOdd == null ? undefined : zOdd,
      zDiff: zDiff == null ? undefined : zDiff,
      zCommon: zCommon == null ? undefined : zCommon,
      kCoupling: kCoupling == null ? undefined : kCoupling,
      freq: xt && Array.isArray(xt.freq) && xt.freq.length ? xt.freq : sweep.freq.slice(),
      nextDb: xt && Array.isArray(xt.nextDb) ? xt.nextDb : [],
      fextDb: xt && Array.isArray(xt.fextDb) ? xt.fextDb : [],
    };
  }

  // ---------- simulate ----------
  function simulate(opts = {}) {
    const model = opts.model;
    if (!model) throw new Error('No design to simulate.');
    const stackup = opts.stackup;
    if (!stackup) throw new Error('Choose a stackup for the simulation.');
    const designMax = Object.values(model.layers).filter(l => l.copper && !l.pseudo).length || model.maxLayer || 1;
    const portZ = opts.portZ ?? 50;
    const fmin = opts.fmin ?? 1e6, fmax = opts.fmax ?? 3e9, points = Math.max(2, Math.round(opts.points ?? 200));
    const roughUm = opts.roughUm ?? 0, tempC = opts.tempC ?? 20;
    const targetZ = opts.targetZ ?? portZ, tolerancePct = opts.tolerancePct ?? 10;

    const path = collectPath(model, opts);
    const specs = new Map(), crossRows = [];
    const simSegs = [], segMeta = [];
    // adjacent pieces of the same layer and width form one electrical segment
    let pathSegs = [];
    for (const s of path.segments) {
      const last = pathSegs[pathSegs.length - 1];
      if (last && last.layer === s.layer && Math.abs(last.widthMm - s.widthMm) < 1e-6) {
        last.lengthMm += s.lengthMm;
        if (s.parts) last.parts.push(...s.parts);
      } else pathSegs.push({ layer: s.layer, widthMm: s.widthMm, lengthMm: s.lengthMm, parts: (s.parts || []).slice() });
    }

    // De-embedding: strip the requested length from the start of the routed
    // path (the reference plane is shifted towards the DUT).
    const originalLengthMm = pathSegs.reduce((a, s) => a + s.lengthMm, 0);
    const deembedMm = Math.max(0, Number(opts.deembedMm) || 0);
    if (deembedMm > 0) {
      if (deembedMm >= originalLengthMm - 1e-9) {
        throw new Error(`De-embedding ${deembedMm} mm cannot exceed the routed path length (${originalLengthMm.toFixed(2)} mm).`);
      }
      pathSegs = trimPathStart(pathSegs, deembedMm);
    }

    for (const s of pathSegs) {
      const key = s.layer + '|' + round(s.widthMm, 4);
      let entry = specs.get(key);
      if (!entry) {
        const spec = applyLineOverride(layerSpec(stackup, s.layer, designMax, s.widthMm), opts);
        const cross = crossSection(spec, opts);
        const row = {
          key, layer: s.layer, type: spec.type, widthMm: s.widthMm, tMm: spec.t,
          z0: cross.Z0, epsEff: cross.epsEff, delayPsMm: cross.delayPsMm,
          er: spec.er, tand: spec.tand, f0: spec.f0,
          referenceLayer: spec.referenceLayer, referenceName: spec.referenceName,
          mask: spec.mask || null, lengthMm: 0,
          h: spec.type === 'microstrip' ? spec.h : spec.type === 'cpwg' ? spec.h : spec.hAbove + spec.t + spec.hBelow,
          gap: spec.gap,
          requestedType: spec.requestedType || spec.type,
        };
        entry = { spec, cross, row };
        specs.set(key, entry);
        crossRows.push(row);
      }
      entry.row.lengthMm += s.lengthMm;
      const seg = {
        lengthMm: s.lengthMm, widthMm: s.widthMm, tMm: entry.cross.tMm, layer: s.layer,
        cross: entry.cross, er: entry.spec.er, tand: entry.spec.tand, f0: entry.spec.f0,
        roughUm, tempC, dispersion: opts.dispersion !== false,
      };
      simSegs.push(seg);
      segMeta.push(entry);
    }

    const k = mmPerUnit(model.units);
    const vias = collectVias(model, path, stackup, designMax, opts, fmin, fmax);
    const elements = buildElements(simSegs, vias);

    const freqs = opts.sweepLog === false ? linspace(fmin, fmax, points) : logspace(fmin, fmax, points);
    const sweep = vias.length
      ? sweepElements(elements, freqs, { portZ, roughUm, tempC })
      : Line.sweep(simSegs, freqs, { portZ, roughUm, tempC });
    // effective permittivity weighted by length for TDR distance
    let epsEff = 0, totalLen = 0, delayPs = 0;
    for (const s of simSegs) { epsEff += s.lengthMm * s.cross.epsEff; totalLen += s.lengthMm; }
    for (const r of crossRows) delayPs += r.lengthMm * r.delayPsMm;
    epsEff = totalLen ? epsEff / totalLen : 1;
    const tdrObj = vias.length
      ? tdrElements(elements, { portZ, fmax, epsEff, points: opts.tdrPoints ?? 256, nfft: opts.tdrNfft ?? 1024 })
      : Line.tdr(simSegs, { portZ, fmax, epsEff, points: opts.tdrPoints ?? 256, nfft: opts.tdrNfft ?? 1024 });

    const validity = computeValidity(crossRows, fmax);
    const discontinuities = buildDiscontinuities(pathSegs, segMeta, { fmax, portZ, bendMinDeg: opts.bendMinDeg ?? 10 });
    const returnPath = checkReturnPath(model, pathSegs, segMeta, stackup, designMax, k);
    const viasReport = vias.map(v => { const o = Object.assign({}, v); delete o._vm; return o; });
    const coupling = opts.coupleGapMm > 0
      ? buildCoupling(specs, pathSegs, segMeta, totalLen, sweep, opts)
      : null;

    // checks
    const checks = [];
    if (!stackup.verified) {
      const customStack = /^custom-/.test(String(stackup.id || ''));
      checks.push(customStack
        ? { level: 'info', title: 'Custom stackup', text: 'This stackup was edited in CAMView (per-layer thickness, material, Dk and Df); the result follows the values entered.' }
        : { level: 'info', title: 'Nominal stackup', text: 'This build is nominal (not a published impedance stackup); its dielectric values are generic and the impedance result is indicative only.' });
    }
    if (stackup.copper && stackup.copper !== designMax) checks.push({ level: 'warn', title: 'Stackup layer count differs', text: `The build has ${stackup.copper} copper layers and the design has ${designMax}; top and bottom are matched to the outer copper and inner layers in order.` });
    for (const r of crossRows) {
      const dev = (r.z0 - targetZ) / targetZ * 100;
      const ok = Math.abs(dev) <= tolerancePct;
      checks.push({
        level: ok ? 'ok' : 'warn',
        title: `L${r.layer} ${r.widthMm.toFixed(3)} mm: ${r.z0.toFixed(1)} Ω`,
        text: `Nominal target ${targetZ} Ω (${tolerancePct}%): ${dev >= 0 ? '+' : ''}${dev.toFixed(1)}%${ok ? ' — within tolerance' : ' — outside tolerance'}`,
      });
    }
    for (let i = 1; i < simSegs.length; i++) {
      const a = simSegs[i - 1], b = simSegs[i];
      const za = a.cross.Z0, zb = b.cross.Z0;
      if (a.layer === b.layer && Math.abs(a.widthMm - b.widthMm) < 1e-4) continue;
      const jump = Math.abs(za - zb) / ((za + zb) / 2) * 100;
      if (jump > 10) checks.push({ level: 'warn', title: `Impedance step at segment ${i}`, text: `${za.toFixed(1)} → ${zb.toFixed(1)} Ω (${jump.toFixed(0)}% change) between L${a.layer} ${a.widthMm.toFixed(3)} mm and L${b.layer} ${b.widthMm.toFixed(3)} mm; the step itself is treated as an ideal junction.` });
    }
    if (viasReport.length) {
      const anyInBand = viasReport.some(v => v.stubInBand);
      const anyApprox = viasReport.some(v => v.approximate);
      const msgs = [];
      if (anyInBand) {
        msgs.push('stub resonance within the sweep (' + viasReport.filter(v => v.stubInBand).map(v => v.resonanceGHz + ' GHz').join(', ') + ')');
      }
      if (anyApprox) {
        const dflt = [];
        for (const v of viasReport) for (const d of (v.defaults || [])) if (dflt.indexOf(d) < 0) dflt.push(d);
        msgs.push('approximate model: default ' + dflt.join('/') + ' where the model has no value');
      }
      const worst = Math.max.apply(null, viasReport.map(v => v.lossAtFmaxDb || 0));
      const text = `Lumped pi model (barrel L/C, pad capacitance, quarter-wave stub notch); worst insertion loss at fmax ${worst.toFixed(3)} dB.` + (msgs.length ? ' ' + msgs.join('; ') + '.' : '');
      checks.push({ level: anyInBand || anyApprox ? 'warn' : 'ok', title: `${viasReport.length} via${viasReport.length > 1 ? 's' : ''} on the net`, text });
      if (viasReport.some(v => v.position === 'end')) {
        checks.push({ level: 'info', title: 'Via placement approximated', text: 'The routed path has no layer transition to anchor the via transition; it is lumped at the end of the line.' });
      }
    }
    for (const w of path.warnings) checks.push({ level: 'info', title: 'Path topology', text: w });
    if (roughUm === 0) checks.push({ level: 'info', title: 'Copper roughness', text: 'Copper surface is modelled smooth (0 µm). Typical HTE copper is 1–2 µm; set roughness to see its effect on insertion loss.' });

    // bends and width steps
    const poor = discontinuities.filter(d => d.returnLossDb < 15);
    if (poor.length) {
      checks.push({ level: 'warn', title: 'Discontinuity return loss below 15 dB', text: `${poor.length} bend/step discontinuit${poor.length > 1 ? 'ies' : 'y'} estimated below 15 dB return loss at ${(fmax / 1e9).toFixed(2)} GHz (worst ${Math.min.apply(null, poor.map(d => d.returnLossDb)).toFixed(1)} dB).` });
    }
    for (const v of viasReport) {
      if (v.stubInBand) checks.push({ level: 'warn', title: 'Via stub resonance in band', text: `Via at (${v.x}, ${v.y}) mm: quarter-wave stub resonance ${v.resonanceGHz} GHz lies inside the ${(fmin / 1e9).toFixed(3)}–${(fmax / 1e9).toFixed(2)} GHz sweep.` });
    }

    // return path / reference plane
    if (returnPath.checked) {
      for (const lr of returnPath.layers) {
        if (!lr.hasGeometry) {
          checks.push({ level: 'info', title: `No reference-plane geometry on L${lr.layer}`, text: `The stackup expects L${lr.layer} as the reference plane, but the model has no copper polygon on that layer; the return path is assumed continuous.` });
        } else if (lr.gapCount > 0) {
          const g = [...(returnPath.gaps || [])].find(q => q.layer === lr.layer);
          checks.push({ level: 'warn', title: `Reference-plane gap under the trace on L${lr.layer}`, text: `${lr.gapCount} of ${lr.samples} path samples are not covered by copper on L${lr.layer}${g ? ` (e.g. at ${g.x}, ${g.y} mm)` : ''}; the return path is interrupted there.` });
        } else {
          checks.push({ level: 'ok', title: `Reference plane continuous on L${lr.layer}`, text: `${lr.planeItems} copper item(s) on L${lr.layer} cover all ${lr.samples} path samples.` });
        }
      }
    } else if (returnPath.referenceLayers.length) {
      checks.push({ level: 'info', title: 'No reference-plane geometry in the model', text: `Reference layer(s) ${returnPath.referenceLayers.join(', ')} have no copper polygon geometry; the return path is assumed continuous.` });
    }

    // quasi-TEM validity range
    if (!validity.valid) {
      checks.push({ level: 'warn', title: 'Sweep exceeds quasi-TEM validity', text: `The quasi-TEM cross-section model is valid to about ${validity.fValidGHz.toFixed(2)} GHz; the sweep goes to ${validity.fmaxGHz.toFixed(2)} GHz and results above the limit are extrapolated.` });
    }
    if (deembedMm > 0) {
      checks.push({ level: 'info', title: 'De-embedded path start', text: `${deembedMm.toFixed(3)} mm removed from the start of the routed path; simulated length ${totalLen.toFixed(3)} mm (was ${originalLengthMm.toFixed(3)} mm).` });
    }

    const i1 = nearestIndex(sweep.freq, 1e9);
    const iMax = sweep.freq.length - 1;
    const lossAt = i => ({ freq: sweep.freq[i], cuDb: sweep.lossCuDb[i], diDb: sweep.lossDiDb[i], totalDb: sweep.lossCuDb[i] + sweep.lossDiDb[i] });
    const res = {
      net: path.net, onlyItem: path.onlyItem, itemCount: path.itemCount,
      lengthMm: totalLen, delayPs, epsEff,
      segments: pathSegs,
      crossSections: crossRows,
      sweep, tdr: tdrObj, checks,
      portZ, fmin, fmax, points, roughUm, tempC, targetZ, tolerancePct, dispersion: opts.dispersion !== false, sweepLog: opts.sweepLog !== false,
      stackup: { id: stackup.id, name: stackup.name, fab: stackup.fab, verified: stackup.verified, note: stackup.note, thickness: stackup.thickness },
      designCopper: designMax,
      lossAt1GHz: lossAt(i1), lossAtFmax: lossAt(iMax),
      insertionLossDb: -Line.db(sweep.s21r[iMax], sweep.s21i[iMax]),
      returnLossDb: -Line.db(sweep.s11r[iMax], sweep.s11i[iMax]),
      deembedMm,
      originalLengthMm,
      vias: viasReport,
      discontinuities,
      validity,
      returnPath,
    };
    if (coupling) res.coupling = coupling;
    return res;
  }

  // ---------- Touchstone .s2p ----------
  function touchstone(report, opts = {}) {
    const sw = report.sweep, portZ = report.portZ;
    const lines = ['! CAMView trace simulation',
      `! ${report.net ? 'Net ' + report.net : 'Trace'}; length ${report.lengthMm.toFixed(2)} mm; ${report.stackup ? report.stackup.name : ''}`,
      `# GHz S MA R ${portZ}`];
    const ang = (r, i) => [Math.hypot(r, i), Math.atan2(i, r) * 180 / Math.PI];
    for (let k = 0; k < sw.freq.length; k++) {
      const f = sw.freq[k] / 1e9;
      const [m11, a11] = ang(sw.s11r[k], sw.s11i[k]);
      const [m21, a21] = ang(sw.s21r[k], sw.s21i[k]);
      const [m12, a12] = ang(sw.s12r[k], sw.s12i[k]);
      const [m22, a22] = ang(sw.s22r[k], sw.s22i[k]);
      lines.push(`${f.toPrecision(9)} ${m11.toPrecision(7)} ${a11.toFixed(3)} ${m21.toPrecision(7)} ${a21.toFixed(3)} ${m12.toPrecision(7)} ${a12.toFixed(3)} ${m22.toPrecision(7)} ${a22.toFixed(3)}`);
    }
    return lines.join('\n') + '\n';
  }

  return { simulate, collectPath, layerSpec, applyLineOverride, crossSection, clearCache, touchstone, logspace, copperPositions, dielectricBetween };
});
