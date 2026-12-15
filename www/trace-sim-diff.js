/* CAMView — trace-sim-diff: verify a routed differential pair.
 *
 * Works on the real copper geometry of two nets in the design:
 *   - length and propagation delay of each side (per layer, with the stackup)
 *   - actual edge-to-edge gap along the parallel run (min / median / p5-p95)
 *   - coupled differential / common impedance from the measured gap
 *   - width, layer, via and reference-plane symmetry
 *
 * Pure module (no DOM), classic script (window.TraceSimDiff) and require() in
 * Node. Depends on trace-sim.js and trace-sim-coupled.js.
 */
(function (root, factory) {
  const req = n => (typeof require === 'function' ? require(n) : null);
  const api = factory(root.TraceSim || req('./trace-sim.js'),
    root.TraceSimCoupled || req('./trace-sim-coupled.js'));
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TraceSimDiff = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (SIM, Coupled) {
  'use strict';

  const C0 = 299792458;
  const round = (v, n = 5) => Number.isFinite(+v) ? +(+v).toFixed(n) : null;
  const mmPerUnit = units => units === 1 ? 1 : units === 2 ? 25.4 : 0.0254;

  // ---------- net names & candidates ----------
  function normalizedBase(b) {
    const s = String(b || '').replace(/[\s._-]+$/, '').trim();
    return s ? s.toUpperCase() : '';
  }

  // Recognise common differential names: USB_D+/USB_D-, CLK_P/CLK_N,
  // RX_DP/RX_DN, TX_DP/TX_DM,_data_p/data_n.
  function diffName(name) {
    const s = String(name == null ? '' : name).trim();
    if (!s) return null;
    let m = /^(.*?)([+-])$/.exec(s);
    if (m) {
      const base = normalizedBase(m[1]);
      if (base) return { base, side: m[2] === '+' ? '+' : '-' };
    }
    m = /^(.*?)[\s._-]+(P|POS|POSITIVE|PLUS|N|NEG|NEGATIVE|MINUS)$/i.exec(s);
    if (m) {
      const base = normalizedBase(m[1]);
      if (base) return { base, side: /^(P|POS|POSITIVE|PLUS)$/i.test(m[2]) ? '+' : '-' };
    }
    m = /^(.*?)[\s._-]*(DP|DN|DM)$/i.exec(s);
    if (m) {
      const base = normalizedBase(m[1]);
      if (base) {
        const t = m[2].toUpperCase();
        return { base, side: t === 'DP' ? '+' : '-' };
      }
    }
    return null;
  }

  function isGroundName(name) {
    if (name == null) return false;
    return /(^|[_\-\s])(gnd|agnd|dgnd|pgnd|ground|earth|vss|vcc|vdd|vbat|vin|vout|0)([_\-\s0-9]|$)|gnd|ground/i.test(String(name));
  }

  function isTraceLike(model, it) {
    if (!it || it.t !== 'poly' || !Array.isArray(it.pts) || it.pts.length < 4) return false;
    if (it.fill || it.neg || !(it.w > 0)) return false;
    if (!model.layers || !model.layers[it.L] || !model.layers[it.L].copper || model.layers[it.L].pseudo) return false;
    if (it.cls && !/^(trace|line|copper)$/.test(it.cls)) return false;
    return true;
  }

  function naturalCmp(a, b) {
    try { return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' }); }
    catch (e) { return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0; }
  }

  // Routed nets in the design with their centreline length and copper layers.
  function routedNets(model) {
    if (!model) return [];
    const k = mmPerUnit(model.units), byNet = new Map();
    for (const it of model.items || []) {
      if (!it || !it.net || !isTraceLike(model, it)) continue;
      let e = byNet.get(it.net);
      if (!e) { e = { net: it.net, lengthMm: 0, layers: new Set(), items: 0 }; byNet.set(it.net, e); }
      const pts = it.pts;
      let len = 0;
      for (let i = 0; i + 3 < pts.length; i += 2) len += Math.hypot(pts[i + 2] - pts[i], pts[i + 3] - pts[i + 1]) * k;
      e.lengthMm += len;
      e.layers.add(it.L);
      e.items++;
    }
    return [...byNet.values()].map(e => ({
      net: e.net,
      lengthMm: round(e.lengthMm, 4),
      layers: [...e.layers].sort((a, b) => a - b),
      items: e.items,
    })).sort((a, b) => naturalCmp(a.net, b.net));
  }

  // Candidate pairs from net names, including both sides only when routed.
  function detectPairs(model, opts = {}) {
    const nets = routedNets(model);
    const byBase = new Map();
    for (const n of nets) {
      const d = diffName(n.net);
      if (!d) continue;
      let group = byBase.get(d.base);
      if (!group) { group = { base: d.base }; byBase.set(d.base, group); }
      if (!group[d.side]) group[d.side] = n;
    }
    const out = [];
    for (const group of byBase.values()) {
      if (!group['+'] || !group['-']) continue;
      const a = group['+'], b = group['-'];
      if (opts.skipGround && (isGroundName(a.net) || isGroundName(b.net))) continue;
      out.push({
        a: a.net,
        b: b.net,
        base: group.base,
        label: `${a.net} / ${b.net}`,
        source: 'name',
        reason: 'Net names match a differential pair',
        lengthA: a.lengthMm,
        lengthB: b.lengthMm,
        lengthMismatchMm: round(a.lengthMm - b.lengthMm, 4),
      });
    }
    return out.sort((x, y) => naturalCmp(x.label, y.label));
  }

  // ---------- geometry ----------
  function flattenPath(path) {
    const segs = [];
    let s = 0;
    for (const seg of (path && path.segments) || []) {
      for (const pts of seg.parts || []) {
        for (let i = 0; i + 3 < pts.length; i += 2) {
          const ax = +pts[i], ay = +pts[i + 1], bx = +pts[i + 2], by = +pts[i + 3];
          const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy);
          if (!(len > 1e-9)) continue;
          segs.push({ layer: seg.layer, w: seg.widthMm, ax, ay, bx, by, dx: dx / len, dy: dy / len, len, s0: s });
          s += len;
        }
      }
    }
    return { segs, lengthMm: s };
  }

  function buildGrid(segs, cell) {
    const cells = new Map();
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      const x0 = Math.floor(Math.min(s.ax, s.bx) / cell), x1 = Math.floor(Math.max(s.ax, s.bx) / cell);
      const y0 = Math.floor(Math.min(s.ay, s.by) / cell), y1 = Math.floor(Math.max(s.ay, s.by) / cell);
      for (let ix = x0; ix <= x1; ix++) {
        for (let iy = y0; iy <= y1; iy++) {
          const key = ix + ',' + iy;
          let list = cells.get(key);
          if (!list) { list = []; cells.set(key, list); }
          list.push(i);
        }
      }
    }
    return { segs, cells, cell };
  }

  function nearbySegments(grid, x, y, radius, out) {
    out.length = 0;
    const seen = new Set();
    const cell = grid.cell;
    const x0 = Math.floor((x - radius) / cell), x1 = Math.floor((x + radius) / cell);
    const y0 = Math.floor((y - radius) / cell), y1 = Math.floor((y + radius) / cell);
    for (let ix = x0; ix <= x1; ix++) {
      for (let iy = y0; iy <= y1; iy++) {
        const list = grid.cells.get(ix + ',' + iy);
        if (!list) continue;
        for (const j of list) {
          if (seen.has(j)) continue;
          seen.add(j);
          out.push(grid.segs[j]);
        }
      }
    }
    return out;
  }

  function closestOnSeg(s, px, py) {
    const ux = s.bx - s.ax, uy = s.by - s.ay;
    const t = Math.max(0, Math.min(1, ((px - s.ax) * ux + (py - s.ay) * uy) / (s.len * s.len)));
    const qx = s.ax + ux * t, qy = s.ay + uy * t;
    return { t, qx, qy, dist: Math.hypot(px - qx, py - qy) };
  }

  // Sample `side` along its centreline and find the nearest parallel segment
  // of `other` on the same layer.
  function sampleSide(sideGeo, otherGeo, opts) {
    const gapLimit = opts.gapLimitMm;
    const maxSearchGap = opts.maxSearchGapMm;
    const sinMax = Math.sin((opts.parallelDeg ?? 20) * Math.PI / 180);
    const maxSamples = opts.maxSamples ?? 4000;
    let step = opts.stepMm ?? 0.1;
    const sideLen = sideGeo.lengthMm;
    if (!(step > 0)) step = 0.1;
    if (sideLen / step > maxSamples) step = sideLen / maxSamples;
    if (!(step > 0)) step = 0.1;

    const otherByLayer = new Map();
    for (const s of otherGeo.segs) {
      let list = otherByLayer.get(s.layer);
      if (!list) { list = []; otherByLayer.set(s.layer, list); }
      list.push(s);
    }
    const maxWidthByLayer = new Map(), grids = new Map(), cell = Math.max(1, maxSearchGap + 1);
    for (const [layer, list] of otherByLayer) {
      let mw = 0;
      for (const s of list) if (s.w > mw) mw = s.w;
      maxWidthByLayer.set(layer, mw);
      grids.set(layer, buildGrid(list, cell));
    }

    const samples = [], candidates = [];
    for (const sa of sideGeo.segs) {
      const grid = grids.get(sa.layer);
      const maxWOther = maxWidthByLayer.get(sa.layer) || 0;
      const radius = maxSearchGap + (sa.w + maxWOther) / 2 + 0.05;
      const n = Math.max(1, Math.ceil(sa.len / step));
      const ds = sa.len / n;
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n;
        const px = sa.ax + (sa.bx - sa.ax) * t;
        const py = sa.ay + (sa.by - sa.ay) * t;
        let best = null;
        if (grid) {
          nearbySegments(grid, px, py, radius, candidates);
          for (const sb of candidates) {
            if (Math.abs(sa.dx * sb.dy - sa.dy * sb.dx) > sinMax) continue;
            const cl = closestOnSeg(sb, px, py);
            const gap = cl.dist - (sa.w + sb.w) / 2;
            if (gap > maxSearchGap) continue;
            if (!best || gap < best.gap) {
              best = { gap, wx: sb.w, qx: cl.qx, qy: cl.qy, sOther: sb.s0 + cl.t * sb.len };
            }
          }
        }
        samples.push({
          s: sa.s0 + t * sa.len, ds, x: px, y: py, layer: sa.layer, w: sa.w,
          gap: best ? best.gap : null,
          wOther: best ? best.wx : null,
          qx: best ? best.qx : null, qy: best ? best.qy : null,
          coupled: !!best && best.gap <= gapLimit,
        });
      }
    }
    return { samples, step };
  }

  function weightedQuantile(values, p) {
    if (!values.length) return null;
    const arr = values.slice().sort((a, b) => a.gap - b.gap);
    let total = 0;
    for (const q of arr) total += q.ds;
    if (!(total > 0)) return null;
    const target = p * total;
    let cum = 0;
    for (const q of arr) {
      cum += q.ds;
      if (cum >= target) return q.gap;
    }
    return arr[arr.length - 1].gap;
  }

  function weightedMean(samples, key) {
    let num = 0, den = 0;
    for (const q of samples) {
      const v = q[key];
      if (Number.isFinite(v)) { num += v * q.ds; den += q.ds; }
    }
    return den > 0 ? num / den : null;
  }

  function summarizeSamples(samples, gapLimit, gapTolPct, opts = {}) {
    const finite = samples.filter(q => q.gap != null);
    const coupled = samples.filter(q => q.coupled && q.gap != null);
    const gapCoupled = coupled.filter(q => Number.isFinite(q.gap));
    let totalLength = 0, coupledLength = 0, overlapLength = 0;
    for (const q of samples) totalLength += q.ds;
    for (const q of gapCoupled) {
      coupledLength += q.ds;
      if (q.gap < -1e-6) overlapLength += q.ds;
    }
    let minGap = null, maxGap = null, nearestGap = null;
    for (const q of finite) {
      if (nearestGap == null || q.gap < nearestGap) nearestGap = q.gap;
    }
    for (const q of gapCoupled) {
      if (minGap == null || q.gap < minGap) minGap = q.gap;
      if (maxGap == null || q.gap > maxGap) maxGap = q.gap;
    }
    const nominal = weightedQuantile(gapCoupled, 0.5);
    const p5 = weightedQuantile(gapCoupled, 0.05);
    const p95 = weightedQuantile(gapCoupled, 0.95);
    const mean = weightedMean(gapCoupled, 'gap');
    const variationPct = nominal > 0 && p5 != null && p95 != null ? (p95 - p5) / nominal * 100 : null;
    let worst = null, outOfToleranceLengthMm = 0;
    if (nominal > 0) {
      for (const q of gapCoupled) {
        const dev = Math.abs(q.gap - nominal) / nominal * 100;
        if (dev > gapTolPct) outOfToleranceLengthMm += q.ds;
        if (dev > 0 && (!worst || dev > worst.deviationPct)) {
          worst = {
            deviationPct: dev,
            gapMm: round(q.gap, 4),
            x: round(q.x, 4), y: round(q.y, 4), layer: q.layer,
            sMm: round(q.s, 3),
          };
        }
      }
    }
    const widthMean = weightedMean(samples, 'w');
    const otherWidthMean = weightedMean(finite, 'wOther');
    const layerSummary = {
      layer: opts.layer,
      totalLengthMm: totalLength,
      coupledLengthMm: coupledLength,
      coupledFraction: totalLength > 0 ? coupledLength / totalLength : 0,
      nominalMm: nominal,
      minMm: minGap,
      maxMm: maxGap,
      p5Mm: p5,
      p95Mm: p95,
      meanMm: mean,
      variationPct,
      overlapLengthMm: overlapLength,
      widthAMm: widthMean,
      widthBMm: otherWidthMean,
      outOfToleranceLengthMm,
      worst,
    };
    return layerSummary;
  }

  function summarizeLayers(samples, gapLimit, gapTolPct) {
    const byLayer = new Map();
    for (const q of samples) {
      let list = byLayer.get(q.layer);
      if (!list) { list = []; byLayer.set(q.layer, list); }
      list.push(q);
    }
    return [...byLayer.entries()].map(([layer, list]) =>
      summarizeSamples(list, gapLimit, gapTolPct, { layer }))
      .sort((a, b) => a.layer - b.layer);
  }

  // ---------- per-net line analysis ----------
  function layerWidthRows(path) {
    const map = new Map();
    for (const s of path.segments || []) {
      let e = map.get(s.layer);
      if (!e) { e = { layer: s.layer, lengthMm: 0, widths: new Map() }; map.set(s.layer, e); }
      e.lengthMm += s.lengthMm;
      e.widths.set(s.widthMm, (e.widths.get(s.widthMm) || 0) + s.lengthMm);
    }
    return map;
  }

  function analyzeNet(model, stackup, net, path, opts) {
    const geo = flattenPath(path);
    const info = {
      net,
      lengthMm: geo.lengthMm,
      path,
      geometry: geo,
      delayPs: null,
      epsEff: null,
      z0: null,
      crossSections: [],
      vias: [],
      returnPath: null,
      simError: null,
      layers: [],
    };
    let sim = null;
    try {
      sim = SIM.simulate({
        model,
        stackup,
        net,
        fmin: 1e6,
        fmax: Math.max(2e6, opts.freqHz ?? 1e9),
        points: 2,
        tdrPoints: 16,
        tdrNfft: 64,
        quality: opts.quality ?? 0.75,
        tolerancePct: 100000,
      });
    } catch (e) {
      info.simError = e && e.message ? e.message : String(e);
    }
    if (sim) {
      info.delayPs = sim.delayPs;
      info.epsEff = sim.epsEff;
      info.crossSections = sim.crossSections || [];
      info.vias = sim.vias || [];
      info.returnPath = sim.returnPath || null;
      let zNum = 0, zDen = 0;
      for (const c of info.crossSections) {
        if (Number.isFinite(c.z0) && c.lengthMm > 0) { zNum += c.z0 * c.lengthMm; zDen += c.lengthMm; }
      }
      info.z0 = zDen > 0 ? zNum / zDen : null;
    }
    const widthRows = layerWidthRows(path);
    const layers = [];
    for (const [layer, row] of [...widthRows.entries()].sort((a, b) => a[0] - b[0])) {
      const rows = info.crossSections.filter(c => c.layer === layer);
      let delayPs = null, z0 = null, epsEff = null;
      if (rows.length) {
        let dLen = 0, dSum = 0, zLen = 0, zSum = 0, eLen = 0, eSum = 0;
        for (const c of rows) {
          const len = c.lengthMm || 0;
          if (Number.isFinite(c.delayPsMm)) { dSum += c.delayPsMm * len; dLen += len; }
          if (Number.isFinite(c.z0)) { zSum += c.z0 * len; zLen += len; }
          if (Number.isFinite(c.epsEff)) { eSum += c.epsEff * len; eLen += len; }
        }
        delayPs = dLen > 0 ? dSum : null;
        z0 = zLen > 0 ? zSum / zLen : null;
        epsEff = eLen > 0 ? eSum / eLen : null;
      }
      let widthMm = null;
      if (row.widths.size) {
        let bestLen = -1;
        for (const [w, len] of row.widths) if (len > bestLen) { bestLen = len; widthMm = w; }
      }
      layers.push({
        layer,
        lengthMm: row.lengthMm,
        widthMm,
        widthListMm: [...row.widths.keys()].sort((a, b) => a - b),
        delayPs,
        z0,
        epsEff,
        referenceLayers: [...new Set(rows.map(c => c.referenceLayer).filter(v => v != null))],
      });
    }
    info.layers = layers;
    return info;
  }

  // ---------- coupled sections ----------
  function coupledGeometry(spec, widthMm, gapMm, quality) {
    return {
      w: widthMm,
      s: gapMm,
      gapMm,
      gap: gapMm,
      spacingMm: gapMm,
      h: spec.type === 'stripline' ? ((spec.hAbove ?? 0) + spec.t + (spec.hBelow ?? 0)) : spec.h,
      t: spec.t,
      er: spec.er,
      tand: spec.tand,
      mask: spec.mask,
      hBelow: spec.hBelow,
      hAbove: spec.hAbove,
      erBelow: spec.erBelow,
      erAbove: spec.erAbove,
      quality,
    };
  }

  function solveSection(stackup, designMax, layer, widthMm, gapMm, quality) {
    if (!Coupled || typeof Coupled.coupledMicrostrip !== 'function') throw new Error('Coupled-line solver is not available.');
    if (!(widthMm > 0)) throw new Error('Trace width is unknown.');
    if (!(gapMm > 0)) throw new Error('Measured gap is not positive.');
    const spec = SIM.layerSpec(stackup, layer, designMax, widthMm);
    const g = coupledGeometry(spec, widthMm, gapMm, quality);
    const fn = spec.type === 'stripline' ? Coupled.coupledStripline : Coupled.coupledMicrostrip;
    if (typeof fn !== 'function') throw new Error('No coupled solver for ' + spec.type + '.');
    return { spec, cp: fn(g) };
  }

  // ---------- vias ----------
  function pairVias(viasA, viasB, maxMm) {
    const pairs = [];
    for (let i = 0; i < viasA.length; i++) {
      for (let j = 0; j < viasB.length; j++) {
        const d = Math.hypot((viasA[i].x || 0) - (viasB[j].x || 0), (viasA[i].y || 0) - (viasB[j].y || 0));
        if (d <= maxMm) pairs.push({ i, j, d });
      }
    }
    pairs.sort((a, b) => a.d - b.d);
    const usedA = new Set(), usedB = new Set(), matched = [];
    for (const p of pairs) {
      if (usedA.has(p.i) || usedB.has(p.j)) continue;
      usedA.add(p.i); usedB.add(p.j);
      matched.push({ a: viasA[p.i], b: viasB[p.j], distMm: p.d });
    }
    return {
      matched,
      unpairedA: viasA.filter((_, i) => !usedA.has(i)),
      unpairedB: viasB.filter((_, j) => !usedB.has(j)),
    };
  }

  function sumSegLength(geo) {
    let n = 0;
    for (const s of geo.segs) n += s.len;
    return n;
  }

  // ---------- main verification ----------
  function verifyPair(opts = {}) {
    const model = opts.model;
    if (!model) throw new Error('No design is open.');
    const stackup = opts.stackup;
    if (!stackup) throw new Error('Choose a stackup for the check.');
    const netA = opts.netA, netB = opts.netB;
    if (!netA || !netB) throw new Error('Choose two nets for the differential pair.');
    if (String(netA) === String(netB)) throw new Error('Choose two different nets.');
    const targetDiffZ = opts.targetDiffZ ?? 100;
    if (!(targetDiffZ > 0)) throw new Error('Target differential impedance must be positive.');
    const tolerancePct = opts.tolerancePct ?? 10;
    const maxSkewPs = opts.maxSkewPs ?? 10;
    const gapLimitMm = opts.gapLimitMm ?? 1;
    if (!(gapLimitMm > 0)) throw new Error('Coupled gap limit must be positive.');
    const gapTolerancePct = opts.gapTolerancePct ?? 20;
    const freqHz = opts.freqHz ?? 1e9;
    if (!(freqHz > 0)) throw new Error('Check frequency must be positive.');
    const quality = opts.quality ?? 0.75;
    const designMax = Object.values(model.layers || {}).filter(l => l.copper && !l.pseudo).length || model.maxLayer || 1;

    let pathA, pathB;
    try { pathA = SIM.collectPath(model, { net: netA }); }
    catch (e) { throw new Error(`Net ${netA}: ${e.message}`); }
    try { pathB = SIM.collectPath(model, { net: netB }); }
    catch (e) { throw new Error(`Net ${netB}: ${e.message}`); }

    const infoA = analyzeNet(model, stackup, netA, pathA, { quality, freqHz });
    const infoB = analyzeNet(model, stackup, netB, pathB, { quality, freqHz });
    const geoA = infoA.geometry, geoB = infoB.geometry;

    const maxSearchGapMm = Math.max(gapLimitMm * 4, 2);
    const sampleOpts = {
      gapLimitMm,
      maxSearchGapMm,
      parallelDeg: opts.parallelDeg ?? 20,
      maxSamples: opts.maxSamples ?? 4000,
      stepMm: opts.stepMm ?? 0.1,
    };
    const passA = sampleSide(geoA, geoB, sampleOpts);
    const passB = sampleSide(geoB, geoA, sampleOpts);
    const sumA = summarizeSamples(passA.samples, gapLimitMm, gapTolerancePct, { layer: 'all' });
    const sumB = summarizeSamples(passB.samples, gapLimitMm, gapTolerancePct, { layer: 'all' });
    const layersA = summarizeLayers(passA.samples, gapLimitMm, gapTolerancePct);
    const layersB = summarizeLayers(passB.samples, gapLimitMm, gapTolerancePct);

    // Coupled solver per layer that actually has a coupled run.
    const sections = [];
    for (const ls of layersA) {
      if (!(ls.coupledLengthMm > 0) || ls.nominalMm == null) continue;
      const wA = ls.widthAMm, wB = ls.widthBMm;
      const wAvg = wA != null && wB != null ? (wA + wB) / 2 : (wA ?? wB);
      const sec = {
        layer: ls.layer,
        type: null,
        widthAMm: round(wA, 4),
        widthBMm: round(wB, 4),
        widthMm: round(wAvg, 4),
        gapMm: round(ls.nominalMm, 4),
        gapMinMm: round(ls.minMm, 4),
        gapMaxMm: round(ls.maxMm, 4),
        gapP5Mm: round(ls.p5Mm, 4),
        gapP95Mm: round(ls.p95Mm, 4),
        variationPct: round(ls.variationPct, 2),
        coupledLengthMm: round(ls.coupledLengthMm, 4),
        zDiff: null, zCommon: null, zEven: null, zOdd: null, kCoupling: null,
        epsEff: null, epsEffOdd: null, epsEffEven: null, z0: null,
        error: null,
      };
      try {
        const solved = solveSection(stackup, designMax, ls.layer, wAvg, ls.nominalMm, quality);
        const cp = solved.cp;
        sec.type = solved.spec.type;
        sec.zDiff = round(cp.zDiff, 3);
        sec.zCommon = round(cp.zCommon, 3);
        sec.zEven = round(cp.zeven, 3);
        sec.zOdd = round(cp.zodd, 3);
        sec.kCoupling = round(cp.kCoupling, 5);
        sec.epsEff = round(cp.epsEff, 4);
        sec.epsEffOdd = round(cp.epsEffOdd, 4);
        sec.epsEffEven = round(cp.epsEffEven, 4);
        sec.z0 = round(cp.z0, 3);
      } catch (e) {
        sec.error = e && e.message ? e.message : String(e);
      }
      sections.push(sec);
    }

    const wavgSec = (key) => {
      let num = 0, den = 0;
      for (const s of sections) {
        const v = s[key];
        if (Number.isFinite(v) && s.coupledLengthMm > 0) { num += v * s.coupledLengthMm; den += s.coupledLengthMm; }
      }
      return den > 0 ? num / den : null;
    };
    const zDiff = wavgSec('zDiff');
    const zCommon = wavgSec('zCommon');
    const zEven = wavgSec('zEven');
    const zOdd = wavgSec('zOdd');
    const kCoupling = wavgSec('kCoupling');
    const epsEffOdd = wavgSec('epsEffOdd');
    const epsEffEven = wavgSec('epsEffEven');
    const z0Coupled = wavgSec('z0');
    const zDiffDeviationPct = zDiff != null ? (zDiff - targetDiffZ) / targetDiffZ * 100 : null;
    let maxSectionDeviationPct = null;
    for (const s of sections) {
      if (!Number.isFinite(s.zDiff)) continue;
      const d = Math.abs((s.zDiff - targetDiffZ) / targetDiffZ * 100);
      if (maxSectionDeviationPct == null || d > maxSectionDeviationPct) maxSectionDeviationPct = d;
    }

    // Timing / skew.
    const lengthMismatchMm = infoA.lengthMm - infoB.lengthMm;
    const delayMismatchPs = Number.isFinite(infoA.delayPs) && Number.isFinite(infoB.delayPs)
      ? infoA.delayPs - infoB.delayPs : null;
    const skewPs = delayMismatchPs == null ? null : Math.abs(delayMismatchPs);
    let skewEstimated = false;
    let skewEstimatePs = null;
    if (skewPs == null) {
      // Fallback for a design without a solvable cross-section: use the
      // stackup's mean dielectric constant.
      let erSum = 0, erN = 0;
      for (const l of (stackup.layers || [])) {
        if (l.kind === 'copper') continue;
        const er = Number.isFinite(l.er) ? l.er : 4.4;
        erSum += er; erN++;
      }
      const er = erN ? erSum / erN : 4.4;
      skewEstimatePs = Math.abs(lengthMismatchMm) * (1e12 / C0 / 1e3) * Math.sqrt(er);
      skewEstimated = true;
    }
    const skewValue = skewPs != null ? skewPs : skewEstimatePs;
    let delayPsPerMm = null;
    let epsPair = epsEffOdd;
    if (!Number.isFinite(epsPair)) {
      const eA = infoA.epsEff, eB = infoB.epsEff;
      if (Number.isFinite(eA) && Number.isFinite(eB)) epsPair = (eA + eB) / 2;
      else if (Number.isFinite(eA)) epsPair = eA;
      else if (Number.isFinite(eB)) epsPair = eB;
    }
    if (Number.isFinite(epsPair) && epsPair > 0) {
      delayPsPerMm = (1e12 / C0 / 1e3) * Math.sqrt(epsPair);
    } else if (Number.isFinite(infoA.delayPs) && infoA.lengthMm > 0) {
      delayPsPerMm = infoA.delayPs / infoA.lengthMm;
    }
    const phaseMismatchDeg = skewValue != null ? 360 * freqHz * skewValue * 1e-12 : null;
    const tanConv = skewValue != null ? Math.abs(Math.tan(Math.PI * freqHz * skewValue * 1e-12)) : null;
    const commonModeRejectionDb = tanConv != null ? Math.max(-300, Math.min(120, -20 * Math.log10(Math.max(tanConv, 1e-12)))) : null;

    // Vias.
    const viasA = infoA.vias || [], viasB = infoB.vias || [];
    const viaPairMaxMm = opts.viaPairMaxMm ?? 2;
    const viaPairs = pairVias(viasA, viasB, viaPairMaxMm);
    let stubMismatchCount = 0, layerMismatchCount = 0;
    for (const p of viaPairs.matched) {
      const sa = p.a.stubMm ?? 0, sb = p.b.stubMm ?? 0;
      if (Math.abs(sa - sb) > Math.max(0.05, 0.1 * Math.max(sa, sb))) stubMismatchCount++;
      if (p.a.layerFrom !== p.b.layerFrom || p.a.layerTo !== p.b.layerTo) layerMismatchCount++;
    }

    // Layers used by each net.
    const layersAOnly = new Set((pathA.segments || []).map(s => s.layer));
    const layersBOnly = new Set((pathB.segments || []).map(s => s.layer));
    const layersUnion = [...new Set([...layersAOnly, ...layersBOnly])].sort((a, b) => a - b);
    const sameLayers = layersUnion.every(l => layersAOnly.has(l) && layersBOnly.has(l));

    // Per-layer table.
    const layerTable = layersUnion.map(layer => {
      const a = infoA.layers.find(x => x.layer === layer) || null;
      const b = infoB.layers.find(x => x.layer === layer) || null;
      const sec = sections.find(x => x.layer === layer) || null;
      const ls = layersA.find(x => x.layer === layer) || null;
      const widthA = a && a.widthMm != null ? a.widthMm : ls && ls.widthAMm;
      const widthB = b && b.widthMm != null ? b.widthMm : ls && ls.widthBMm;
      return {
        layer,
        lengthAMm: round(a ? a.lengthMm : 0, 4),
        lengthBMm: round(b ? b.lengthMm : 0, 4),
        widthAMm: round(widthA, 4),
        widthBMm: round(widthB, 4),
        delayAPs: round(a ? a.delayPs : null, 3),
        delayBPs: round(b ? b.delayPs : null, 3),
        z0A: round(a ? a.z0 : null, 3),
        z0B: round(b ? b.z0 : null, 3),
        epsEffA: round(a ? a.epsEff : null, 4),
        epsEffB: round(b ? b.epsEff : null, 4),
        coupledLengthMm: ls ? round(ls.coupledLengthMm, 4) : 0,
        coupledFraction: ls ? round(ls.coupledFraction, 4) : 0,
        gapMm: sec ? sec.gapMm : ls ? round(ls.nominalMm, 4) : null,
        gapMinMm: sec ? sec.gapMinMm : ls ? round(ls.minMm, 4) : null,
        gapMaxMm: sec ? sec.gapMaxMm : ls ? round(ls.maxMm, 4) : null,
        variationPct: ls ? round(ls.variationPct, 2) : null,
      };
    });

    // ---- checks ----
    const checks = [];
    const add = (level, title, text) => checks.push({ level, title, text: text || '' });

    if (!stackup.verified) {
      const customStack = /^custom-/.test(String(stackup.id || ''));
      add('info', customStack ? 'Custom stackup' : 'Nominal stackup',
        customStack
          ? 'This stackup was edited in CAMView; impedance and delay follow the values entered.'
          : 'This build is nominal (not a published impedance stackup); impedance values are indicative.');
    }

    // Length / skew.
    const skewLimit = maxSkewPs;
    if (skewValue != null) {
      const ok = skewValue <= skewLimit;
      const sign = delayMismatchPs != null && delayMismatchPs < 0 ? 'B longer by delay' : delayMismatchPs != null && delayMismatchPs > 0 ? 'A longer by delay' : '';
      const head = skewEstimated
        ? `Intra-pair skew ~${skewValue.toFixed(1)} ps (estimated)`
        : `Intra-pair skew ${skewValue.toFixed(1)} ps`;
      const extra = skewEstimated
        ? 'The 2D cross-section could not be solved for both nets, so the skew is estimated from length and the stackup average Dk.'
        : `Delay A ${infoA.delayPs.toFixed(1)} ps, B ${infoB.delayPs.toFixed(1)} ps${sign ? ' (' + sign + ')' : ''}`;
      add(skewEstimated ? 'warn' : ok ? 'ok' : 'warn',
        ok ? `${head} — within ${skewLimit} ps` : `${head} — exceeds ${skewLimit} ps`,
        `${extra}; length mismatch ${lengthMismatchMm >= 0 ? '+' : ''}${lengthMismatchMm.toFixed(3)} mm (A ${infoA.lengthMm.toFixed(3)} mm, B ${infoB.lengthMm.toFixed(3)} mm).` +
        (phaseMismatchDeg != null ? ` At ${(freqHz / 1e9).toFixed(3)} GHz: ${Math.abs(phaseMismatchDeg).toFixed(2)}° phase mismatch, CMRR ${commonModeRejectionDb.toFixed(1)} dB.` : ''));
    } else {
      add('warn', 'Intra-pair skew unavailable', 'Neither net had a solvable cross-section or measurable length mismatch.');
    }

    // Zdiff.
    if (sections.length && zDiff != null) {
      const worstDev = maxSectionDeviationPct != null ? maxSectionDeviationPct : Math.abs(zDiffDeviationPct);
      const ok = worstDev <= tolerancePct;
      const range = sections.length > 1
        ? ` across ${sections.length} coupled sections (${Math.min(...sections.map(s => s.zDiff).filter(Number.isFinite)).toFixed(1)}–${Math.max(...sections.map(s => s.zDiff).filter(Number.isFinite)).toFixed(1)} Ω)`
        : '';
      add(ok ? 'ok' : 'warn',
        `Differential impedance ${zDiff.toFixed(1)} Ω${ok ? ' — within' : ' — outside'} ${tolerancePct}% of ${targetDiffZ} Ω`,
        `Coupled Zdiff ${zDiff.toFixed(1)} Ω (${zDiffDeviationPct >= 0 ? '+' : ''}${zDiffDeviationPct.toFixed(1)}%)${range}; Zcommon ${zCommon != null ? zCommon.toFixed(1) : '—'} Ω, coupling k ${kCoupling != null ? kCoupling.toFixed(3) : '—'}.` +
        (worstDev > tolerancePct ? ` Worst section deviates ${worstDev.toFixed(1)}%.` : ''));
      for (const s of sections) {
        if (s.error) add('warn', `L${s.layer}: coupled impedance not solved`, s.error);
        else if (Number.isFinite(s.zDiff)) {
          const dev = (s.zDiff - targetDiffZ) / targetDiffZ * 100;
          if (Math.abs(dev) > tolerancePct) {
            add('warn', `L${s.layer} Zdiff ${s.zDiff.toFixed(1)} Ω outside tolerance`,
              `Gap ${s.gapMm.toFixed(3)} mm, width ${s.widthMm.toFixed(3)} mm: ${dev >= 0 ? '+' : ''}${dev.toFixed(1)}% from ${targetDiffZ} Ω over ${s.coupledLengthMm.toFixed(2)} mm coupled length.`);
          }
        }
      }
    } else if (sections.length) {
      add('warn', 'Differential impedance unavailable', 'The coupled cross-section could not be solved for the measured gap/width.');
    } else {
      add('warn', 'No coupled differential impedance', `No parallel coupled run was found within the ${gapLimitMm} mm gap limit.`);
    }

    // Gap.
    const gapNominal = sumA.nominalMm;
    const gapVariation = sumA.variationPct;
    const gapOk = gapNominal != null && gapNominal > 0 && gapVariation != null && gapVariation <= gapTolerancePct;
    if (sumA.coupledLengthMm > 0 && gapNominal != null) {
      const worstTxt = sumA.worst && sumA.worst.deviationPct > 0.05
        ? ` Worst deviation ${sumA.worst.deviationPct.toFixed(0)}% at (${sumA.worst.x.toFixed(2)}, ${sumA.worst.y.toFixed(2)}) mm on L${sumA.worst.layer}.`
        : '';
      add(gapOk ? 'ok' : 'warn',
        gapOk ? `Gap constant at ${gapNominal.toFixed(3)} mm — within ${gapTolerancePct}%` : `Gap varies around ${gapNominal.toFixed(3)} mm — outside ${gapTolerancePct}%`,
        `Edge-to-edge gap median ${gapNominal.toFixed(3)} mm, p5–p95 ${sumA.p5Mm != null ? sumA.p5Mm.toFixed(3) : '—'}–${sumA.p95Mm != null ? sumA.p95Mm.toFixed(3) : '—'} mm (${gapVariation != null ? gapVariation.toFixed(1) + '% spread' : '—'}); range ${sumA.minMm != null ? sumA.minMm.toFixed(3) : '—'}–${sumA.maxMm != null ? sumA.maxMm.toFixed(3) : '—'} mm over ${sumA.coupledLengthMm.toFixed(2)} mm coupled.${worstTxt}`);
      if (sumA.overlapLengthMm > 0) {
        add('warn', 'Traces overlap or touch', `${sumA.overlapLengthMm.toFixed(2)} mm of the pair has a non-positive edge gap (minimum ${sumA.minMm != null ? sumA.minMm.toFixed(3) : '—'} mm); check for a short or clearance violation.`);
      }
      if (gapNominal > 0 && sumA.outOfToleranceLengthMm > 0) {
        add('info', 'Gap out of tolerance length',
          `${sumA.outOfToleranceLengthMm.toFixed(2)} mm of the ${sumA.coupledLengthMm.toFixed(2)} mm coupled run (${(sumA.outOfToleranceLengthMm / sumA.coupledLengthMm * 100).toFixed(1)}%) is more than ${gapTolerancePct}% from the median gap.`);
      }
    } else if (sumA.coupledLengthMm <= 0) {
      add('warn', 'No coupled run found',
        `No parallel section closer than ${gapLimitMm} mm was found between the nets${sumA.nearestGap != null ? ` (closest parallel gap ${sumA.nearestGap.toFixed(3)} mm)` : ''}. Check that the two nets are the pair and raise the gap limit if needed.`);
    }

    // Coupled coverage.
    const fracA = sumA.totalLengthMm > 0 ? sumA.coupledLengthMm / sumA.totalLengthMm : 0;
    const fracB = sumB.totalLengthMm > 0 ? sumB.coupledLengthMm / sumB.totalLengthMm : 0;
    if (sumA.coupledLengthMm > 0) {
      const minFrac = Math.min(fracA, fracB);
      const covLevel = minFrac >= 0.8 ? 'ok' : minFrac >= 0.5 ? 'info' : 'warn';
      add(covLevel,
        covLevel === 'warn' ? `Only ${(minFrac * 100).toFixed(0)}% of the pair is coupled` : `Coupled for ${(minFrac * 100).toFixed(0)}% of the pair`,
        `A: ${sumA.coupledLengthMm.toFixed(2)} of ${sumA.totalLengthMm.toFixed(2)} mm (${(fracA * 100).toFixed(0)}%); B: ${sumB.coupledLengthMm.toFixed(2)} of ${sumB.totalLengthMm.toFixed(2)} mm (${(fracB * 100).toFixed(0)}%).` +
        (minFrac < 0.8 ? ' Uncoupled ends or breakouts contribute to mode conversion; compare with the layout intent.' : ''));
    }

    // Widths.
    if (sections.length) {
      const badWidths = [];
      for (const s of sections) {
        if (s.widthAMm > 0 && s.widthBMm > 0) {
          const diff = Math.abs(s.widthAMm - s.widthBMm) / ((s.widthAMm + s.widthBMm) / 2) * 100;
          if (diff > 5) badWidths.push({ layer: s.layer, a: s.widthAMm, b: s.widthBMm, diff });
        }
      }
      if (badWidths.length) {
        add('warn', 'Trace widths differ',
          badWidths.map(w => `L${w.layer}: A ${w.a.toFixed(3)} mm vs B ${w.b.toFixed(3)} mm (${w.diff.toFixed(0)}%)`).join('; ') + '.');
      } else {
        const w = sections[0];
        add('ok', 'Trace widths match', `Coupled widths: A ${w.widthAMm != null ? w.widthAMm.toFixed(3) : '—'} mm, B ${w.widthBMm != null ? w.widthBMm.toFixed(3) : '—'} mm.`);
      }
    }

    // Layers.
    if (sameLayers) {
      add('ok', 'Both nets use the same copper layers', `Layers: ${layersUnion.map(l => 'L' + l).join(', ')}.`);
    } else {
      add('warn', 'Nets use different copper layers',
        `${netA}: ${[...layersAOnly].sort((a, b) => a - b).map(l => 'L' + l).join(', ') || 'none'}; ${netB}: ${[...layersBOnly].sort((a, b) => a - b).map(l => 'L' + l).join(', ') || 'none'}.`);
    }

    // Vias.
    if (viasA.length || viasB.length) {
      const vOk = viasA.length === viasB.length && viaPairs.unpairedA.length === 0 && viaPairs.unpairedB.length === 0 && stubMismatchCount === 0 && layerMismatchCount === 0;
      let text = `${netA}: ${viasA.length} via${viasA.length === 1 ? '' : 's'}, ${netB}: ${viasB.length} via${viasB.length === 1 ? '' : 's'}; ${viaPairs.matched.length} paired within ${viaPairMaxMm} mm.`;
      if (viaPairs.unpairedA.length) text += ` Unpaired on ${netA}: ${viaPairs.unpairedA.slice(0, 3).map(v => `(${(+v.x).toFixed(2)}, ${(+v.y).toFixed(2)})`).join(', ')}${viaPairs.unpairedA.length > 3 ? '…' : ''}.`;
      if (viaPairs.unpairedB.length) text += ` Unpaired on ${netB}: ${viaPairs.unpairedB.slice(0, 3).map(v => `(${(+v.x).toFixed(2)}, ${(+v.y).toFixed(2)})`).join(', ')}${viaPairs.unpairedB.length > 3 ? '…' : ''}.`;
      if (stubMismatchCount) text += ` ${stubMismatchCount} pair${stubMismatchCount === 1 ? '' : 's'} have unequal via stub lengths.`;
      if (layerMismatchCount) text += ` ${layerMismatchCount} pair${layerMismatchCount === 1 ? '' : 's'} transition different layers.`;
      add(vOk ? 'ok' : 'warn', vOk ? 'Vias are symmetric' : 'Via asymmetry', text);
    } else {
      add('info', 'No vias on either net', 'Both nets stay on their copper layer(s).');
    }

    // Reference plane / return path.
    const rpA = infoA.returnPath, rpB = infoB.returnPath;
    const refA = rpA && Array.isArray(rpA.referenceLayers) ? rpA.referenceLayers.slice().sort((a, b) => a - b) : [];
    const refB = rpB && Array.isArray(rpB.referenceLayers) ? rpB.referenceLayers.slice().sort((a, b) => a - b) : [];
    const refKey = arr => arr.join(',');
    if (refA.length && refB.length && refKey(refA) !== refKey(refB)) {
      add('warn', 'Reference planes differ',
        `${netA} references ${refA.map(l => 'L' + l).join(', ')}; ${netB} references ${refB.map(l => 'L' + l).join(', ')}. A differential pair needs a shared, continuous reference.`);
    }
    let refChecked = false, refWarned = false;
    for (const [side, info, rp] of [[netA, infoA, rpA], [netB, infoB, rpB]]) {
      if (!rp || !Array.isArray(rp.layers)) continue;
      for (const lr of rp.layers) {
        if (!lr.hasGeometry) continue;
        refChecked = true;
        if (lr.gapCount > 0) {
          refWarned = true;
          const g = [...(rp.gaps || [])].find(q => q.layer === lr.layer);
          add('warn', `Reference-plane gap under ${side} on L${lr.layer}`,
            `${lr.gapCount} of ${lr.samples} path samples have no reference copper on L${lr.layer}${g ? ` (e.g. at ${g.x}, ${g.y} mm)` : ''}; the return path is interrupted.`);
        }
      }
    }
    if (!refWarned) {
      if (refChecked) add('ok', 'Reference plane continuous under both nets',
        `Covered by reference copper${refA.length ? ` on ${refA.map(l => 'L' + l).join(refA.length > 1 ? ', ' : '')}` : ''}.`);
      else if (refA.length || refB.length) add('info', 'No reference-plane geometry in the model',
        `Reference layer(s) ${[...new Set([...refA, ...refB])].sort((a, b) => a - b).map(l => 'L' + l).join(', ')} have no copper polygon geometry; the return path is assumed continuous.`);
    }
    if (infoA.simError || infoB.simError) {
      const parts = [];
      if (infoA.simError) parts.push(`${netA}: ${infoA.simError}`);
      if (infoB.simError) parts.push(`${netB}: ${infoB.simError}`);
      add('warn', 'Line model could not be solved', parts.join(' '));
    }
    for (const p of [pathA, pathB]) {
      for (const w of p.warnings || []) add('info', `Path topology (${p.net})`, w);
    }

    const warns = checks.filter(c => c.level === 'warn');
    const verdict = warns.length ? 'review' : 'pass';

    const roundPath = path => (path.segments || []).map(s => ({
      layer: s.layer,
      widthMm: round(s.widthMm, 4),
      lengthMm: round(s.lengthMm, 4),
      parts: (s.parts || []).map(pts => pts.map(v => round(v, 4))),
    }));
    const profile = passA.samples.map(q => ({
      s: round(q.s, 3),
      ds: round(q.ds, 4),
      x: round(q.x, 3),
      y: round(q.y, 3),
      layer: q.layer,
      gapMm: q.gap == null ? null : round(q.gap, 4),
      coupled: q.coupled,
    }));
    const layersDetail = layerTable.map(row => {
      const sec = sections.find(s => s.layer === row.layer) || null;
      const ls = layersA.find(x => x.layer === row.layer) || null;
      const lsb = layersB.find(x => x.layer === row.layer) || null;
      return Object.assign({}, row, {
        solvers: sec ? {
          type: sec.type, zDiff: sec.zDiff, zCommon: sec.zCommon,
          zEven: sec.zEven, zOdd: sec.zOdd, kCoupling: sec.kCoupling,
          epsEff: sec.epsEff, epsEffOdd: sec.epsEffOdd, z0: sec.z0,
          error: sec.error,
        } : null,
        coupledFractionB: lsb ? round(lsb.coupledFraction, 4) : 0,
        gapP5Mm: ls ? round(ls.p5Mm, 4) : null,
        gapP95Mm: ls ? round(ls.p95Mm, 4) : null,
        overlapLengthMm: ls ? round(ls.overlapLengthMm, 4) : 0,
      });
    });

    return {
      netA,
      netB,
      verdict,
      checks,
      stackup: { id: stackup.id, name: stackup.name, fab: stackup.fab, verified: stackup.verified, note: stackup.note },
      designCopper: designMax,
      targetDiffZ,
      tolerancePct,
      maxSkewPs,
      gapLimitMm,
      gapTolerancePct,
      freqHz,
      quality,
      lengthA: round(infoA.lengthMm, 4),
      lengthB: round(infoB.lengthMm, 4),
      lengthMismatchMm: round(lengthMismatchMm, 4),
      delayA: round(infoA.delayPs, 3),
      delayB: round(infoB.delayPs, 3),
      delayMismatchPs: round(delayMismatchPs, 3),
      skewPs: round(skewValue, 3),
      skewEstimated,
      phaseMismatchDeg: round(phaseMismatchDeg, 4),
      commonModeRejectionDb: round(commonModeRejectionDb, 3),
      epsEffA: round(infoA.epsEff, 4),
      epsEffB: round(infoB.epsEff, 4),
      epsEffPair: round(epsPair, 4),
      delayPsPerMm: round(delayPsPerMm, 4),
      z0A: round(infoA.z0, 3),
      z0B: round(infoB.z0, 3),
      z0Coupled: round(z0Coupled, 3),
      zDiff: round(zDiff, 3),
      zCommon: round(zCommon, 3),
      zEven: round(zEven, 3),
      zOdd: round(zOdd, 3),
      kCoupling: round(kCoupling, 5),
      epsEffOdd: round(epsEffOdd, 4),
      epsEffEven: round(epsEffEven, 4),
      zDiffDeviationPct: round(zDiffDeviationPct, 3),
      maxSectionDeviationPct: round(maxSectionDeviationPct, 3),
      gap: {
        nominalMm: round(sumA.nominalMm, 4),
        minMm: round(sumA.minMm, 4),
        maxMm: round(sumA.maxMm, 4),
        p5Mm: round(sumA.p5Mm, 4),
        p95Mm: round(sumA.p95Mm, 4),
        meanMm: round(sumA.meanMm, 4),
        variationPct: round(sumA.variationPct, 3),
        nearestGapMm: round(sumA.nearestGap, 4),
        coupledLengthMm: round(sumA.coupledLengthMm, 4),
        coupledLengthAMm: round(sumA.coupledLengthMm, 4),
        coupledLengthBMm: round(sumB.coupledLengthMm, 4),
        coupledFractionA: round(fracA, 4),
        coupledFractionB: round(fracB, 4),
        overlapLengthMm: round(sumA.overlapLengthMm, 4),
        outOfToleranceLengthMm: round(sumA.outOfToleranceLengthMm, 4),
        worst: sumA.worst || null,
        layers: layersDetail,
      },
      sections,
      layers: layersDetail,
      vias: {
        a: viasA.map(v => ({ x: v.x, y: v.y, layerFrom: v.layerFrom, layerTo: v.layerTo, stubMm: v.stubMm, drillMm: v.drillMm })),
        b: viasB.map(v => ({ x: v.x, y: v.y, layerFrom: v.layerFrom, layerTo: v.layerTo, stubMm: v.stubMm, drillMm: v.drillMm })),
        matched: viaPairs.matched.length,
        unpairedA: viaPairs.unpairedA.length,
        unpairedB: viaPairs.unpairedB.length,
        stubMismatchCount,
        layerMismatchCount,
      },
      paths: { a: roundPath(pathA), b: roundPath(pathB) },
      profile,
      warnings: { a: pathA.warnings || [], b: pathB.warnings || [] },
      errors: { a: infoA.simError || null, b: infoB.simError || null },
    };
  }

  // CSV of the summary, checks, coupled sections and per-layer table.
  function reportCsv(r) {
    if (!r) return '';
    const q = v => {
      const s = v == null ? '' : String(v);
      return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const lines = [];
    const row = arr => lines.push(arr.map(q).join(','));
    row(['metric', 'value']);
    row(['net A', r.netA]);
    row(['net B', r.netB]);
    row(['verdict', r.verdict]);
    row(['stackup', r.stackup && r.stackup.name]);
    row(['length A (mm)', r.lengthA]);
    row(['length B (mm)', r.lengthB]);
    row(['length mismatch (mm)', r.lengthMismatchMm]);
    row(['delay A (ps)', r.delayA]);
    row(['delay B (ps)', r.delayB]);
    row(['skew (ps)', r.skewPs]);
    row(['phase mismatch @ GHz (deg)', r.phaseMismatchDeg]);
    row(['CMRR @ GHz (dB)', r.commonModeRejectionDb]);
    row(['target Zdiff (ohm)', r.targetDiffZ]);
    row(['Zdiff (ohm)', r.zDiff]);
    row(['Zdiff deviation %', r.zDiffDeviationPct]);
    row(['Zcommon (ohm)', r.zCommon]);
    row(['k coupling', r.kCoupling]);
    row(['gap nominal (mm)', r.gap ? r.gap.nominalMm : '']);
    row(['gap p5 (mm)', r.gap ? r.gap.p5Mm : '']);
    row(['gap p95 (mm)', r.gap ? r.gap.p95Mm : '']);
    row(['gap variation %', r.gap ? r.gap.variationPct : '']);
    row(['coupled length A (mm)', r.gap ? r.gap.coupledLengthAMm : '']);
    row(['coupled length B (mm)', r.gap ? r.gap.coupledLengthBMm : '']);
    lines.push('');
    row(['level', 'title', 'detail']);
    for (const c of r.checks || []) row([c.level, c.title, c.text]);
    lines.push('');
    row(['layer', 'width A (mm)', 'width B (mm)', 'gap (mm)', 'gap p5 (mm)', 'gap p95 (mm)', 'coupled length (mm)', 'Zdiff (ohm)', 'Zcommon (ohm)', 'k', 'epsEff']);
    for (const s of r.sections || []) {
      row([s.layer, s.widthAMm, s.widthBMm, s.gapMm, s.gapP5Mm, s.gapP95Mm, s.coupledLengthMm, s.zDiff, s.zCommon, s.kCoupling, s.epsEff]);
    }
    return lines.join('\n') + '\n';
  }

  return { routedNets, detectPairs, diffName, verifyPair, reportCsv, sampleSide, summarizeSamples, flattenPath, isGroundName };
});
