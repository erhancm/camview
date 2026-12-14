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
    root.Board3DStackup || req('./board3d-stackup.js'));
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TraceSim = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Cross, Line, SU) {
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
  function chainPieces(pieces) {
    const kp = (x, y) => Math.round(x * 100) + ',' + Math.round(y * 100);
    const used = new Set(), chains = [];
    for (let s = 0; s < pieces.length; s++) {
      if (used.has(s)) continue;
      used.add(s);
      const chain = [pieces[s]];
      // grow forward from the chain end
      for (;;) {
        const last = chain[chain.length - 1];
        const end = last.pts.length >= 2 ? [last.pts[last.pts.length - 2], last.pts[last.pts.length - 1]] : last.b;
        const key = kp(end[0], end[1]);
        let next = -1, rev = false;
        for (let j = 0; j < pieces.length; j++) {
          if (used.has(j)) continue;
          const p = pieces[j], a = [p.pts[0], p.pts[1]], b = [p.pts[p.pts.length - 2], p.pts[p.pts.length - 1]];
          if (kp(a[0], a[1]) === key) { next = j; rev = false; break; }
          if (kp(b[0], b[1]) === key) { next = j; rev = true; break; }
        }
        if (next < 0) break;
        used.add(next);
        const p = pieces[next];
        chain.push(rev ? Object.assign({}, p, { pts: reversePts(p.pts) }) : p);
      }
      // grow backward from the chain start
      for (;;) {
        const first = chain[0];
        const start = [first.pts[0], first.pts[1]];
        const key = kp(start[0], start[1]);
        let prev = -1, rev = false;
        for (let j = 0; j < pieces.length; j++) {
          if (used.has(j)) continue;
          const p = pieces[j], a = [p.pts[0], p.pts[1]], b = [p.pts[p.pts.length - 2], p.pts[p.pts.length - 1]];
          if (kp(b[0], b[1]) === key) { prev = j; rev = false; break; }
          if (kp(a[0], a[1]) === key) { prev = j; rev = true; break; }
        }
        if (prev < 0) break;
        used.add(prev);
        const p = pieces[prev];
        chain.unshift(rev ? Object.assign({}, p, { pts: reversePts(p.pts) }) : p);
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
  function crossSection(spec, opts = {}) {
    const quality = opts.quality ?? 1;
    const key = JSON.stringify([spec.type, round(spec.w, 6), round(spec.t, 6), round(spec.h ?? spec.hBelow ?? 0, 6),
      round(spec.hAbove ?? 0, 6), round(spec.er, 4), round(spec.erBelow ?? 0, 4), round(spec.erAbove ?? 0, 4),
      spec.mask ? [round(spec.mask.t, 6), round(spec.mask.er, 4)] : null, quality]);
    if (cache.has(key)) return cache.get(key);
    let res;
    if (spec.type === 'stripline') {
      res = Cross.stripline({ w: spec.w, t: spec.t, hBelow: spec.hBelow, hAbove: spec.hAbove, erBelow: spec.erBelow, erAbove: spec.erAbove, quality });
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
  const nearestIndex = (freq, f) => {
    let best = 0, bd = Infinity;
    for (let i = 0; i < freq.length; i++) { const d = Math.abs(freq[i] - f); if (d < bd) { bd = d; best = i; } }
    return best;
  };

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
    const simSegs = [];
    // adjacent pieces of the same layer and width form one electrical segment
    const pathSegs = [];
    for (const s of path.segments) {
      const last = pathSegs[pathSegs.length - 1];
      if (last && last.layer === s.layer && Math.abs(last.widthMm - s.widthMm) < 1e-6) {
        last.lengthMm += s.lengthMm;
        if (s.parts) last.parts.push(...s.parts);
      } else pathSegs.push({ layer: s.layer, widthMm: s.widthMm, lengthMm: s.lengthMm, parts: (s.parts || []).slice() });
    }
    for (const s of pathSegs) {
      const key = s.layer + '|' + round(s.widthMm, 4);
      let spec = specs.get(key);
      if (!spec) {
        spec = layerSpec(stackup, s.layer, designMax, s.widthMm);
        const cross = crossSection(spec, opts);
        const row = {
          key, layer: s.layer, type: spec.type, widthMm: s.widthMm, tMm: spec.t,
          z0: cross.Z0, epsEff: cross.epsEff, delayPsMm: cross.delayPsMm,
          er: spec.er, tand: spec.tand, f0: spec.f0,
          referenceLayer: spec.referenceLayer, referenceName: spec.referenceName,
          mask: spec.mask || null, lengthMm: 0,
          h: spec.type === 'microstrip' ? spec.h : spec.hAbove + spec.t + spec.hBelow,
        };
        specs.set(key, { spec, cross, row });
        crossRows.push(row);
      }
      const entry = specs.get(key);
      entry.row.lengthMm += s.lengthMm;
      simSegs.push({
        lengthMm: s.lengthMm, widthMm: s.widthMm, tMm: entry.cross.tMm, layer: s.layer,
        cross: entry.cross, er: entry.spec.er, tand: entry.spec.tand, f0: entry.spec.f0,
        roughUm, tempC,
      });
    }
    const freqs = logspace(fmin, fmax, points);
    const sweep = Line.sweep(simSegs, freqs, { portZ, roughUm, tempC });
    // effective permittivity weighted by length for TDR distance
    let epsEff = 0, totalLen = 0, delayPs = 0;
    for (const s of simSegs) { epsEff += s.lengthMm * s.cross.epsEff; totalLen += s.lengthMm; }
    for (const r of crossRows) delayPs += r.lengthMm * r.delayPsMm;
    epsEff = totalLen ? epsEff / totalLen : 1;
    const tdrObj = Line.tdr(simSegs, { portZ, fmax, epsEff, points: opts.tdrPoints ?? 256, nfft: opts.tdrNfft ?? 1024 });

    // checks
    const checks = [];
    if (!stackup.verified) checks.push({ level: 'info', title: 'Nominal stackup', text: 'This build is nominal (not a published impedance stackup); its dielectric values are generic and the impedance result is indicative only.' });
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
    // via stubs (flagged, not modelled in v1)
    let vias = 0;
    const viaNet = path.net;
    if (viaNet) for (const it of model.items) {
      if (it.net !== viaNet) continue;
      if (it.cls === 'via' || (it.cls === 'drill' && it.plated !== false)) vias++;
    }
    if (vias) checks.push({ level: 'warn', title: `${vias} via${vias > 1 ? 's' : ''} on the net`, text: 'Via barrel inductance, pad capacitance and unused via stubs are not modelled in v1; a long unused stub can add a quarter-wave notch at gigahertz frequencies.' });
    for (const w of path.warnings) checks.push({ level: 'info', title: 'Path topology', text: w });
    if (roughUm === 0) checks.push({ level: 'info', title: 'Copper roughness', text: 'Copper surface is modelled smooth (0 µm). Typical HTE copper is 1–2 µm; set roughness to see its effect on insertion loss.' });

    const i1 = nearestIndex(sweep.freq, 1e9);
    const iMax = sweep.freq.length - 1;
    const lossAt = i => ({ freq: sweep.freq[i], cuDb: sweep.lossCuDb[i], diDb: sweep.lossDiDb[i], totalDb: sweep.lossCuDb[i] + sweep.lossDiDb[i] });
    const res = {
      net: path.net, onlyItem: path.onlyItem, itemCount: path.itemCount,
      lengthMm: totalLen, delayPs, epsEff,
      segments: pathSegs,
      crossSections: crossRows,
      sweep, tdr: tdrObj, checks,
      portZ, fmin, fmax, points, roughUm, tempC, targetZ, tolerancePct,
      stackup: { id: stackup.id, name: stackup.name, fab: stackup.fab, verified: stackup.verified, note: stackup.note, thickness: stackup.thickness },
      designCopper: designMax,
      lossAt1GHz: lossAt(i1), lossAtFmax: lossAt(iMax),
      insertionLossDb: -Line.db(sweep.s21r[iMax], sweep.s21i[iMax]),
      returnLossDb: -Line.db(sweep.s11r[iMax], sweep.s11i[iMax]),
    };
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

  return { simulate, collectPath, layerSpec, crossSection, clearCache, touchstone, logspace, copperPositions, dielectricBetween };
});
