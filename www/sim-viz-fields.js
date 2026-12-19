/* CAMView — sim-viz-fields: 2D transmission-line cross-section geometry,
 * quasi-static finite-difference field solver and canvas renderer.
 *
 * UMD: `window.SimVizFields` in the browser, `require()` in Node.
 * No DOM dependencies except inside drawSection (which guards missing ctx).
 *
 * Geometry coordinates are in millimetres, x centred on the line, y up.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./sim-viz-field-layout.js'));
  else root.SimVizFields = factory(root.SimVizFieldLayout);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (FieldLayout) {
  'use strict';

  const EPS0 = 8.8541878128e-12;
  const MU0 = 4e-7 * Math.PI;
  const C0 = 299792458;

  function num(v, d) {
    const x = Number(v);
    return Number.isFinite(x) && x > 0 ? x : d;
  }
  function pos(v, d) {
    const x = Number(v);
    return Number.isFinite(x) && x >= 0 ? x : d;
  }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  // ---------------------------------------------------------------------------
  // Geometry
  // ---------------------------------------------------------------------------
  const TYPES = ['microstrip', 'coated-microstrip', 'embedded-microstrip', 'stripline',
    'asymmetric-stripline', 'cpwg', 'cpw', 'slotline', 'edge-coupled-microstrip',
    'broadside-coupled-stripline'];

  function buildSection(type, params, opts) {
    opts = opts || {};
    let t = String(type || 'microstrip').toLowerCase();
    if (TYPES.indexOf(t) < 0) t = 'microstrip';
    const p = params || {};

    const w = num(p.w, 0.3);
    const h = num(p.h, 0.2);
    const tcu = num(p.t, 0.035);
    const er = Math.max(1, num(p.er, 4.4));
    const gap = num(p.gap, 0.2);
    const erAbove = Math.max(1, num(p.erAbove, 1));
    const erBelow = Math.max(1, num(p.erBelow, er));
    const gt = 0.02; // ground plane visual/electrode thickness

    const layers = [];
    const conductors = [];
    const dims = [];
    let bounds = { x0: 0, y0: 0, x1: 1, y1: 1 };
    let hAbove = num(p.hAbove, 3 * h);
    let hBelow = num(p.hBelow, h);
    let gw = num(p.gw, Math.max(w, 0.2));

    function addLayer(kind, x0, y0, x1, y1, label, erk) {
      layers.push({ kind: kind, x0: x0, y0: y0, x1: x1, y1: y1, label: label || '', er: erk == null ? 1 : erk });
    }
    function addCond(kind, label, x0, y0, x1, y1) {
      conductors.push({
        kind: kind, label: label, x0: x0, y0: y0, x1: x1, y1: y1,
        fixed: kind === 'signal' ? 1 : 0,
      });
      addLayer(kind === 'signal' ? 'copper' : 'ground', x0, y0, x1, y1, label, 1);
    }

    if (t === 'microstrip' || t === 'coated-microstrip' || t === 'embedded-microstrip' ||
        t === 'cpwg' || t === 'cpw' || t === 'edge-coupled-microstrip' || t === 'slotline') {
      const coated = t === 'coated-microstrip' || (t === 'microstrip' && p.mask === true);
      const embedded = t === 'embedded-microstrip';
      const maskThick = pos(p.maskThick, 0.04);
      const maskEr = Math.max(1, num(p.maskEr, 3.5));
      const cover = pos(p.cover, Math.max(2 * tcu, 0.05));

      let bx;
      if (t === 'edge-coupled-microstrip') bx = w + gap / 2 + 3 * h;
      else if (t === 'cpwg' || t === 'cpw') bx = w / 2 + gap + gw + 3 * h;
      else if (t === 'slotline') bx = gap / 2 + gw + 3 * h;
      else bx = Math.max(w / 2 + 3 * h, 3 * h);

      let topSurface = tcu;
      if (coated) topSurface = tcu + maskThick;
      if (embedded) topSurface = tcu + cover;
      const yTop = topSurface + hAbove;
      const yBot = -h;

      // dielectric / air background (drawn bottom-up; copper added after)
      addLayer('air', -bx, 0, bx, yTop, 'Air', erAbove);
      addLayer('substrate', -bx, -h, bx, 0, 'Substrate \u03B5r=' + fmt(er), erBelow);
      if (embedded) addLayer('substrate', -bx, 0, bx, tcu + cover, 'Cover \u03B5r=' + fmt(er), erBelow);
      if (coated) addLayer('mask', -bx, 0, bx, tcu + maskThick, 'Mask \u03B5r=' + fmt(maskEr), maskEr);

      if (t === 'cpwg') {
        // grounded coplanar waveguide: bottom ground plus two coplanar grounds
        addCond('ground', 'GND', -bx, -h - gt, bx, -h);
        addCond('signal', 'SIGNAL', -w / 2, 0, w / 2, tcu);
        addCond('ground', 'GND', w / 2 + gap, 0, w / 2 + gap + gw, tcu);
        addCond('ground', 'GND', -w / 2 - gap - gw, 0, -w / 2 - gap, tcu);
      } else if (t === 'cpw') {
        addCond('signal', 'SIGNAL', -w / 2, 0, w / 2, tcu);
        addCond('ground', 'GND', w / 2 + gap, 0, w / 2 + gap + gw, tcu);
        addCond('ground', 'GND', -w / 2 - gap - gw, 0, -w / 2 - gap, tcu);
      } else if (t === 'slotline') {
        // slotline is balanced: drive one side to 1 V and the other to 0 V
        addCond('signal', 'SIGNAL', -gap / 2 - gw, 0, -gap / 2, tcu);
        addCond('ground', 'GND', gap / 2, 0, gap / 2 + gw, tcu);
      } else if (t === 'edge-coupled-microstrip') {
        addCond('ground', 'GND', -bx, -h - gt, bx, -h);
        addCond('signal', 'SIGNAL 1', -gap / 2 - w, 0, -gap / 2, tcu);
        addCond('signal', 'SIGNAL 2', gap / 2, 0, gap / 2 + w, tcu);
      } else {
        addCond('ground', 'GND', -bx, -h - gt, bx, -h);
        addCond('signal', 'SIGNAL', -w / 2, 0, w / 2, tcu);
      }

      bounds = { x0: -bx, y0: yBot - gt, x1: bx, y1: yTop };
      hAbove = yTop - topSurface;
      hBelow = h;

      if (t !== 'slotline') dims.push({ label: 'w', value: w, a: [-w / 2, topSurface + 0.02], b: [w / 2, topSurface + 0.02] });
      if (t === 'edge-coupled-microstrip' || t === 'cpwg' || t === 'cpw' || t === 'slotline') {
        dims.push({ label: 'gap', value: gap, a: [-gap / 2, tcu + 0.02], b: [gap / 2, tcu + 0.02] });
      }
      const xdim = -bx * 0.78;
      dims.push({ label: 'h', value: h, a: [xdim, -h], b: [xdim, 0] });
      dims.push({ label: 't', value: tcu, a: [w / 2 + 0.06, 0], b: [w / 2 + 0.06, tcu] });
    } else if (t === 'stripline' || t === 'broadside-coupled-stripline') {
      const H = t === 'broadside-coupled-stripline' ? Math.max(h, gap + 2 * tcu + 0.1) : h;
      const bx = w / 2 + Math.max(2 * H, 0.3);
      addLayer('substrate', -bx, -H / 2, bx, H / 2, 'Substrate \u03B5r=' + fmt(er), er);
      if (t === 'stripline') {
        addCond('ground', 'GND', -bx, H / 2, bx, H / 2 + gt);
        addCond('ground', 'GND', -bx, -H / 2 - gt, bx, -H / 2);
        addCond('signal', 'SIGNAL', -w / 2, -tcu / 2, w / 2, tcu / 2);
      } else {
        addCond('ground', 'GND', -bx, H / 2, bx, H / 2 + gt);
        addCond('ground', 'GND', -bx, -H / 2 - gt, bx, -H / 2);
        addCond('signal', 'SIGNAL 1', -w / 2, gap / 2, w / 2, gap / 2 + tcu);
        addCond('signal', 'SIGNAL 2', -w / 2, -gap / 2 - tcu, w / 2, -gap / 2);
      }
      bounds = { x0: -bx, y0: -H / 2 - gt, x1: bx, y1: H / 2 + gt };
      hAbove = H / 2; hBelow = H / 2;
      if (t === 'broadside-coupled-stripline') {
        dims.push({ label: 'gap', value: gap, a: [-bx * 0.6, -gap / 2], b: [-bx * 0.6, gap / 2] });
      }
      dims.push({ label: 'w', value: w, a: [-w / 2, (t === 'stripline' ? tcu / 2 : gap / 2 + tcu) + 0.03], b: [w / 2, (t === 'stripline' ? tcu / 2 : gap / 2 + tcu) + 0.03] });
      dims.push({ label: 't', value: tcu, a: [w / 2 + 0.06, -tcu / 2], b: [w / 2 + 0.06, tcu / 2] });
      dims.push({ label: 'h', value: H, a: [-bx * 0.78, -H / 2], b: [-bx * 0.78, H / 2] });
    } else {
      // asymmetric-stripline (and fallback)
      const top = num(p.hAbove, h / 2);
      const bot = num(p.hBelow, h / 2);
      const eA = Math.max(1, num(p.erAbove, er));
      const eB = Math.max(1, num(p.erBelow, er));
      const bx = w / 2 + Math.max(2 * Math.max(top, bot), 0.3);
      addLayer('substrate', -bx, 0, bx, top, 'Substrate \u03B5r=' + fmt(eA), eA);
      addLayer('substrate', -bx, -bot, bx, 0, 'Substrate \u03B5r=' + fmt(eB), eB);
      addCond('ground', 'GND', -bx, top, bx, top + gt);
      addCond('ground', 'GND', -bx, -bot - gt, bx, -bot);
      addCond('signal', 'SIGNAL', -w / 2, -tcu / 2, w / 2, tcu / 2);
      bounds = { x0: -bx, y0: -bot - gt, x1: bx, y1: top + gt };
      hAbove = top; hBelow = bot;
      dims.push({ label: 'w', value: w, a: [-w / 2, tcu / 2 + 0.03], b: [w / 2, tcu / 2 + 0.03] });
      dims.push({ label: 't', value: tcu, a: [w / 2 + 0.06, -tcu / 2], b: [w / 2 + 0.06, tcu / 2] });
      dims.push({ label: 'hAbove', value: top, a: [-bx * 0.78, 0], b: [-bx * 0.78, top] });
      dims.push({ label: 'hBelow', value: bot, a: [-bx * 0.78, -bot], b: [-bx * 0.78, 0] });
    }

    // stable drawing order: air, substrate, copper, ground, mask
    const prio = { air: 0, substrate: 1, copper: 2, ground: 3, mask: 4 };
    layers.sort(function (a, b) { return (prio[a.kind] || 0) - (prio[b.kind] || 0); });

    return {
      type: t, w: w, t: tcu, h: (t === 'asymmetric-stripline' ? hAbove + hBelow : h),
      hAbove: hAbove, hBelow: hBelow, er: er, erAbove: erAbove, erBelow: erBelow,
      gap: gap, mask: !!(t === 'coated-microstrip' || p.mask === true),
      layers: layers, conductors: conductors, bounds: bounds, dims: dims,
    };
  }

  function fmt(x) {
    if (!Number.isFinite(x)) return '?';
    return Math.abs(x - Math.round(x)) < 1e-9 ? String(Math.round(x)) : x.toFixed(2);
  }

  // ---------------------------------------------------------------------------
  // Grid
  // ---------------------------------------------------------------------------
  function uniqSorted(vals, tol) {
    vals.sort(function (a, b) { return a - b; });
    const out = [];
    for (let i = 0; i < vals.length; i++) {
      if (!out.length || vals[i] - out[out.length - 1] > tol) out.push(vals[i]);
    }
    return out;
  }

  // Graded axis: breaks merge with a budget of intervals weighted by length.
  function makeAxis(lo, hi, breaks, budget, minPer) {
    const tol = Math.max(1e-7, (hi - lo) * 1e-7);
    let pts = [lo, hi];
    for (let i = 0; i < breaks.length; i++) {
      const v = breaks[i];
      if (v > lo + tol && v < hi - tol) pts.push(v);
    }
    pts = uniqSorted(pts, tol);
    const m = pts.length - 1;
    if (m <= 0) return [lo, hi];
    budget = Math.max(budget, m * 2);
    const lens = [];
    let sumW = 0;
    for (let i = 0; i < m; i++) {
      const len = pts[i + 1] - pts[i];
      const wt = Math.pow(len, 0.55);
      lens.push({ len: len, wt: wt, cells: 0 });
      sumW += wt;
    }
    let base = Math.min(minPer, Math.max(1, Math.floor(budget / (2 * m))));
    let rem = budget - base * m;
    let used = base * m;
    for (let i = 0; i < m; i++) {
      const extra = Math.floor(rem * lens[i].wt / sumW);
      lens[i].cells = base + extra;
      used += extra;
    }
    // distribute leftover to largest fractional remainders
    while (used < budget) {
      let best = -1, bestScore = -1;
      for (let i = 0; i < m; i++) {
        const score = (lens[i].wt / sumW) * 1000 - (lens[i].cells - base);
        if (score > bestScore) { bestScore = score; best = i; }
      }
      if (best < 0) break;
      lens[best].cells++; used++;
    }
    const out = [lo];
    for (let i = 0; i < m; i++) {
      const n = Math.max(1, lens[i].cells);
      const a = pts[i], b = pts[i + 1];
      for (let k = 1; k <= n; k++) out.push(a + (b - a) * k / n);
    }
    out[out.length - 1] = hi;
    return out;
  }

  function buildGrid(geom, opts) {
    opts = opts || {};
    const b = geom.bounds;
    const xb = [b.x0, b.x1], yb = [b.y0, b.y1];
    for (const l of geom.layers) { xb.push(l.x0, l.x1); yb.push(l.y0, l.y1); }
    for (const c of geom.conductors) { xb.push(c.x0, c.x1); yb.push(c.y0, c.y1); }
    const bx = clamp(Math.round(num(opts.nx, 132)), 24, 180);
    const by = clamp(Math.round(num(opts.ny, 100)), 16, 120);
    const xs = makeAxis(b.x0, b.x1, xb, bx, 3);
    const ys = makeAxis(b.y0, b.y1, yb, by, 3);
    return { xs: xs, ys: ys, nx: xs.length, ny: ys.length };
  }

  // ---------------------------------------------------------------------------
  // Solver
  // ---------------------------------------------------------------------------
  function buildEps(geom, nx, ny, xs, ys) {
    const eps = new Float64Array(nx * ny);
    for (let j = 0; j < ny; j++) {
      const y = ys[j];
      for (let i = 0; i < nx; i++) {
        const x = xs[i];
        let e = 1;
        for (const l of geom.layers) {
          if (l.kind !== 'substrate' && l.kind !== 'mask') continue;
          if (x >= l.x0 - 1e-9 && x <= l.x1 + 1e-9 && y >= l.y0 - 1e-9 && y <= l.y1 + 1e-9) {
            e = l.er;
          }
        }
        eps[j * nx + i] = e;
      }
    }
    return eps;
  }

  function buildFixed(geom, nx, ny, xs, ys) {
    const fixed = new Int8Array(nx * ny); // -1 free, 0 ground, 1 signal
    fixed.fill(-1);
    for (let j = 0; j < ny; j++) {
      fixed[j * nx] = 0; fixed[j * nx + nx - 1] = 0;
    }
    for (let i = 0; i < nx; i++) {
      fixed[i] = 0; fixed[(ny - 1) * nx + i] = 0;
    }
    for (const c of geom.conductors) {
      const val = c.fixed ? 1 : 0;
      for (let j = 0; j < ny; j++) {
        const y = ys[j];
        if (y < c.y0 - 1e-9 || y > c.y1 + 1e-9) continue;
        for (let i = 0; i < nx; i++) {
          const x = xs[i];
          if (x >= c.x0 - 1e-9 && x <= c.x1 + 1e-9) fixed[j * nx + i] = val;
        }
      }
    }
    return fixed;
  }

  function solvePotential(xs, ys, fixed, eps, opts) {
    const nx = xs.length, ny = ys.length, n = nx * ny;
    opts = opts || {};
    const omega = clamp(Number(opts.omega) || 1.8, 1, 1.95);
    const tol = Number(opts.tol) || 1e-4;
    const maxIter = Math.round(Number(opts.maxIter) || 4000);
    const V = new Float64Array(n);
    for (let k = 0; k < n; k++) if (fixed[k] >= 0) V[k] = fixed[k];

    const cE = new Float64Array(n), cW = new Float64Array(n);
    const cN = new Float64Array(n), cS = new Float64Array(n);
    for (let j = 1; j < ny - 1; j++) {
      const dyU = ys[j + 1] - ys[j], dyD = ys[j] - ys[j - 1];
      const hy = 0.5 * (dyU + dyD);
      for (let i = 1; i < nx - 1; i++) {
        const k = j * nx + i;
        if (fixed[k] >= 0) continue;
        const dxR = xs[i + 1] - xs[i], dxL = xs[i] - xs[i - 1];
        const hx = 0.5 * (dxR + dxL);
        const e0 = eps[k];
        const aE = 0.5 * (e0 + eps[k + 1]) * hy / dxR;
        const aW = 0.5 * (e0 + eps[k - 1]) * hy / dxL;
        const aN = 0.5 * (e0 + eps[k + nx]) * hx / dyU;
        const aS = 0.5 * (e0 + eps[k - nx]) * hx / dyD;
        const sum = aE + aW + aN + aS;
        if (sum > 0) {
          cE[k] = aE / sum; cW[k] = aW / sum; cN[k] = aN / sum; cS[k] = aS / sum;
        }
      }
    }

    let iter = 0, converged = false;
    for (iter = 1; iter <= maxIter; iter++) {
      let maxDiff = 0;
      for (let j = 1; j < ny - 1; j++) {
        const row = j * nx;
        for (let i = 1; i < nx - 1; i++) {
          const k = row + i;
          if (fixed[k] >= 0) continue;
          const vnew = cE[k] * V[k + 1] + cW[k] * V[k - 1] + cN[k] * V[k + nx] + cS[k] * V[k - nx];
          const dv = vnew - V[k];
          const nv = V[k] + omega * dv;
          V[k] = nv;
          const ad = dv < 0 ? -dv : dv;
          if (ad > maxDiff) maxDiff = ad;
        }
      }
      if (!Number.isFinite(maxDiff)) break;
      if (maxDiff < tol) { converged = true; break; }
    }
    for (let k = 0; k < n; k++) if (!Number.isFinite(V[k])) V[k] = 0;
    return { V: V, iterations: Math.min(iter, maxIter), converged: converged };
  }

  function computeFields(xs, ys, V) {
    const nx = xs.length, ny = ys.length, n = nx * ny;
    const Ex = new Float64Array(n), Ey = new Float64Array(n), Em = new Float64Array(n);
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        let ex = 0, ey = 0;
        if (i > 0 && i < nx - 1) ex = -(V[k + 1] - V[k - 1]) / (xs[i + 1] - xs[i - 1]);
        else if (i === 0) ex = -(V[k + 1] - V[k]) / Math.max(1e-12, xs[1] - xs[0]);
        else ex = -(V[k] - V[k - 1]) / Math.max(1e-12, xs[i] - xs[i - 1]);
        if (j > 0 && j < ny - 1) ey = -(V[k + nx] - V[k - nx]) / (ys[j + 1] - ys[j - 1]);
        else if (j === 0) ey = -(V[k + nx] - V[k]) / Math.max(1e-12, ys[1] - ys[0]);
        else ey = -(V[k] - V[k - nx]) / Math.max(1e-12, ys[j] - ys[j - 1]);
        if (!Number.isFinite(ex)) ex = 0;
        if (!Number.isFinite(ey)) ey = 0;
        Ex[k] = ex; Ey[k] = ey; Em[k] = Math.hypot(ex, ey);
      }
    }
    return { Ex: Ex, Ey: Ey, Emag: Em };
  }

  function energyCap(xs, ys, V, eps) {
    let W = 0;
    const nx = xs.length, ny = ys.length;
    for (let j = 0; j < ny - 1; j++) {
      const dy = ys[j + 1] - ys[j];
      for (let i = 0; i < nx - 1; i++) {
        const dx = xs[i + 1] - xs[i];
        const k = j * nx + i;
        const v00 = V[k], v10 = V[k + 1], v01 = V[k + nx], v11 = V[k + nx + 1];
        const dVdx = 0.5 * ((v10 - v00) / dx + (v11 - v01) / dx);
        const dVdy = 0.5 * ((v01 - v00) / dy + (v11 - v10) / dy);
        const e = 0.25 * (eps[k] + eps[k + 1] + eps[k + nx] + eps[k + nx + 1]);
        W += e * (dVdx * dVdx + dVdy * dVdy) * dx * dy;
      }
    }
    return W; // integral eps_r |E|^2 dA; C = EPS0 * W (dimensionless mm factor cancels)
  }

  function toRows(arr, nx, ny) {
    const rows = [];
    for (let j = 0; j < ny; j++) {
      const row = [];
      for (let i = 0; i < nx; i++) row.push(arr[j * nx + i]);
      rows.push(row);
    }
    return rows;
  }

  function solveSection(geom, opts) {
    opts = opts || {};
    try {
      if (!geom || !geom.bounds || !geom.layers) geom = buildSection('microstrip', {}, opts);
      const grid = buildGrid(geom, opts);
      const nx = grid.nx, ny = grid.ny, xs = grid.xs, ys = grid.ys;
      const fixed = buildFixed(geom, nx, ny, xs, ys);
      const epsBase = buildEps(geom, nx, ny, xs, ys);
      const epsAir = new Float64Array(nx * ny);
      epsAir.fill(1);

      const s1 = solvePotential(xs, ys, fixed, epsBase, opts);
      const f1 = computeFields(xs, ys, s1.V);
      const wRel = energyCap(xs, ys, s1.V, epsBase);   // int epsr |E|^2 dA
      const C = EPS0 * wRel;                            // F/m (mm coords cancel)

      const s2 = solvePotential(xs, ys, fixed, epsAir, opts);
      const wAir = energyCap(xs, ys, s2.V, epsAir);
      const Cair = EPS0 * wAir;

      let z0 = NaN, epsEff = NaN, L = NaN, delay = NaN;
      if (Number.isFinite(C) && Number.isFinite(Cair) && C > 0 && Cair > 0) {
        L = MU0 * EPS0 / Cair;
        z0 = Math.sqrt(L / C);
        epsEff = C / Cair;
        delay = Math.sqrt(epsEff) * 3.3356409519815204; // ps/mm
      }

      let vmax = 0, cMax = 0;
      const em = f1.Emag;
      for (let k = 0; k < em.length; k++) {
        if (!Number.isFinite(em[k])) { em[k] = 0; f1.Ex[k] = 0; f1.Ey[k] = 0; }
        if (em[k] > vmax) vmax = em[k];
        const ax = Math.abs(f1.Ex[k]), ay = Math.abs(f1.Ey[k]);
        if (ax > cMax) cMax = ax;
        if (ay > cMax) cMax = ay;
      }
      if (!Number.isFinite(vmax)) vmax = 1;
      if (!Number.isFinite(cMax) || cMax <= 0) cMax = 1;

      return {
        nx: nx, ny: ny, xs: xs, ys: ys,
        V: toRows(s1.V, nx, ny), Ex: toRows(f1.Ex, nx, ny),
        Ey: toRows(f1.Ey, nx, ny), Emag: toRows(em, nx, ny),
        eps: toRows(epsBase, nx, ny),
        z0: Number.isFinite(z0) ? z0 : NaN,
        epsEff: Number.isFinite(epsEff) ? epsEff : NaN,
        delayPsMm: Number.isFinite(delay) ? delay : NaN,
        vmax: vmax, cMax: cMax,
        C: C, Cair: Cair, L: L,
        iterations: s1.iterations, converged: s1.converged,
      };
    } catch (e) {
      return { nx: 0, ny: 0, xs: [], ys: [], V: [], Ex: [], Ey: [], Emag: [], eps: [],
        z0: NaN, epsEff: NaN, delayPsMm: NaN, vmax: 1, cMax: 1, error: String(e && e.message || e) };
    }
  }

  // ---------------------------------------------------------------------------
  // Equipotentials (marching squares)
  // ---------------------------------------------------------------------------
  function equipotentials(sol, levels) {
    const segs = [];
    if (!sol || !sol.V || !sol.xs || !sol.ys || sol.nx < 2 || sol.ny < 2) return segs;
    const nx = sol.nx, ny = sol.ny, xs = sol.xs, ys = sol.ys, V = sol.V;
    let vmax = 0;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const v = V[j][i]; if (v > vmax) vmax = v;
    }
    if (!(vmax > 0)) vmax = 1;
    let lv;
    if (levels == null) {
      lv = []; for (let k = 1; k <= 9; k++) lv.push(vmax * k / 10);
    } else if (typeof levels === 'number') {
      lv = []; const n = Math.max(8, Math.round(levels));
      for (let k = 1; k <= n; k++) lv.push(vmax * k / (n + 1));
    } else if (Array.isArray(levels)) {
      lv = levels.map(function (v) { return (Math.abs(v) <= 1 && vmax > 1.0001) ? v * vmax : v; });
    } else lv = [];

    function interp(x0, y0, v0, x1, y1, v1, l) {
      const d = v1 - v0;
      const f = Math.abs(d) < 1e-12 ? 0.5 : clamp((l - v0) / d, 0, 1);
      return [x0 + (x1 - x0) * f, y0 + (y1 - y0) * f];
    }

    for (let li = 0; li < lv.length; li++) {
      const l = lv[li];
      for (let j = 0; j < ny - 1; j++) {
        for (let i = 0; i < nx - 1; i++) {
          const x0 = xs[i], x1 = xs[i + 1], y0 = ys[j], y1 = ys[j + 1];
          const va = V[j][i], vb = V[j][i + 1], vc = V[j + 1][i + 1], vd = V[j + 1][i];
          const pts = [];
          if ((va - l) * (vb - l) < 0) pts.push(interp(x0, y0, va, x1, y0, vb, l));
          if ((vb - l) * (vc - l) < 0) pts.push(interp(x1, y0, vb, x1, y1, vc, l));
          if ((vc - l) * (vd - l) < 0) pts.push(interp(x1, y1, vc, x0, y1, vd, l));
          if ((vd - l) * (va - l) < 0) pts.push(interp(x0, y1, vd, x0, y0, va, l));
          if (pts.length === 2) {
            segs.push([pts[0][0], pts[0][1], pts[1][0], pts[1][1]]);
          } else if (pts.length === 4) {
            // saddle: pair around the cell midpoint value
            segs.push([pts[0][0], pts[0][1], pts[1][0], pts[1][1]]);
            segs.push([pts[2][0], pts[2][1], pts[3][0], pts[3][1]]);
          }
        }
      }
    }
    return segs;
  }

  // ---------------------------------------------------------------------------
  // Colormap
  // ---------------------------------------------------------------------------
  const STOPS = [
    [0.00, [8, 24, 68]],
    [0.25, [0, 176, 214]],
    [0.50, [46, 214, 122]],
    [0.75, [255, 210, 63]],
    [1.00, [255, 59, 48]],
  ];

  function fieldColor(t) {
    t = Number(t);
    if (!Number.isFinite(t)) t = 0;
    t = clamp(t, 0, 1);
    let a = STOPS[0], b = STOPS[STOPS.length - 1];
    for (let i = 0; i < STOPS.length - 1; i++) {
      if (t >= STOPS[i][0] && t <= STOPS[i + 1][0]) { a = STOPS[i]; b = STOPS[i + 1]; break; }
    }
    const span = b[0] - a[0] || 1;
    const f = (t - a[0]) / span;
    const r = Math.round(a[1][0] + (b[1][0] - a[1][0]) * f);
    const g = Math.round(a[1][1] + (b[1][1] - a[1][1]) * f);
    const bl = Math.round(a[1][2] + (b[1][2] - a[1][2]) * f);
    return 'rgb(' + r + ',' + g + ',' + bl + ')';
  }

  // ---------------------------------------------------------------------------
  // Canvas renderer
  // ---------------------------------------------------------------------------
  function drawSection(canvas, geom, sol, opts) {
    opts = opts || {};
    if (!canvas || typeof canvas.getContext !== 'function') return;
    let ctx;
    try { ctx = canvas.getContext('2d'); } catch (e) { return; }
    if (!ctx) return;
    if (!geom || !geom.bounds) geom = buildSection('microstrip', {}, opts);

    const baseW = Number(canvas.clientWidth) || Number(opts.width) || 760;
    const baseH = Number(canvas.clientHeight) || Number(opts.height) || 440;
    const dpr = clamp(typeof window !== 'undefined' && window.devicePixelRatio ? window.devicePixelRatio : 1, 1, 2);
    if (typeof canvas.width === 'number') canvas.width = Math.max(1, Math.round(baseW * dpr));
    if (typeof canvas.height === 'number') canvas.height = Math.max(1, Math.round(baseH * dpr));
    if (typeof ctx.setTransform === 'function') ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const W = baseW, H = baseH;
    const compact = !!opts.compact;
    // Compact mode (the studio overview preview) draws no colour bar, axis or
    // dimension labels, so it keeps only a thin frame around the field plot
    // and two title lines at the top. The wide margins belong to the full map.
    const marginL = compact ? 10 : 54, marginR = compact ? 10 : 92;
    const marginT = compact ? 36 : 44, marginB = compact ? 10 : 46;
    const plot = { x: marginL, y: marginT, w: Math.max(20, W - marginL - marginR), h: Math.max(20, H - marginT - marginB) };
    const plotBounds = { x0: 4, y0: plot.y + 2, x1: W - 4, y1: plot.y + plot.h - 2 };
    // Boxes of the annotations already drawn, so the next label can step aside.
    const occupied = [];

    // background
    ctx.fillStyle = '#0c1017';
    ctx.fillRect(0, 0, W, H);

    const b = geom.bounds;
    const bw = Math.max(1e-6, b.x1 - b.x0), bh = Math.max(1e-6, b.y1 - b.y0);
    const scale = Math.min(plot.w / bw, plot.h / bh);
    const offX = plot.x + (plot.w - bw * scale) / 2;
    const offY = plot.y + (plot.h - bh * scale) / 2;
    function px(x) { return offX + (x - b.x0) * scale; }
    function py(y) { return offY + (b.y1 - y) * scale; }

    // plot background panel
    ctx.save();
    ctx.fillStyle = '#0a0e14';
    ctx.fillRect(plot.x, plot.y, plot.w, plot.h);
    ctx.strokeStyle = 'rgba(120,140,170,0.18)';
    ctx.lineWidth = 1;
    ctx.strokeRect(plot.x + 0.5, plot.y + 0.5, plot.w - 1, plot.h - 1);

    // layers
    const showMask = opts.showMask !== false;
    for (const l of geom.layers) {
      if (l.kind === 'mask' && !showMask) continue;
      const x = Math.min(px(l.x0), px(l.x1)), y = Math.min(py(l.y0), py(l.y1));
      const ww = Math.abs(px(l.x1) - px(l.x0)), hh = Math.abs(py(l.y1) - py(l.y0));
      if (ww <= 0 || hh <= 0) continue;
      if (l.kind === 'air') continue;
      ctx.save();
      if (l.kind === 'substrate') {
        const grad = ctx.createLinearGradient(x, y, x, y + hh);
        grad.addColorStop(0, '#173b31');
        grad.addColorStop(1, '#0e2620');
        ctx.fillStyle = grad;
        ctx.fillRect(x, y, ww, hh);
        ctx.strokeStyle = 'rgba(120,200,170,0.28)';
        ctx.lineWidth = 1;
        ctx.strokeRect(x + 0.5, y + 0.5, Math.max(0, ww - 1), Math.max(0, hh - 1));
      } else if (l.kind === 'copper') {
        const grad = ctx.createLinearGradient(x, y, x + ww, y + hh);
        grad.addColorStop(0, '#f5e7bd');
        grad.addColorStop(0.45, '#d9b46c');
        grad.addColorStop(1, '#9c7c3d');
        ctx.fillStyle = grad;
        ctx.fillRect(x, y, ww, hh);
        ctx.strokeStyle = 'rgba(255,240,200,0.75)';
        ctx.lineWidth = 1;
        ctx.strokeRect(x + 0.5, y + 0.5, Math.max(0, ww - 1), Math.max(0, hh - 1));
      } else if (l.kind === 'ground') {
        const grad = ctx.createLinearGradient(x, y, x + ww, y + hh);
        grad.addColorStop(0, '#c7d0de');
        grad.addColorStop(1, '#6f7b8d');
        ctx.fillStyle = grad;
        ctx.fillRect(x, y, ww, hh);
        ctx.strokeStyle = 'rgba(220,230,245,0.55)';
        ctx.lineWidth = 1;
        ctx.strokeRect(x + 0.5, y + 0.5, Math.max(0, ww - 1), Math.max(0, hh - 1));
      } else if (l.kind === 'mask') {
        ctx.globalAlpha = 0.42;
        ctx.fillStyle = '#c9922e';
        ctx.fillRect(x, y, ww, hh);
        ctx.globalAlpha = 0.85;
        ctx.strokeStyle = 'rgba(255,205,120,0.5)';
        ctx.setLineDash && ctx.setLineDash([4, 3]);
        ctx.lineWidth = 1;
        ctx.strokeRect(x + 0.5, y + 0.5, Math.max(0, ww - 1), Math.max(0, hh - 1));
        ctx.setLineDash && ctx.setLineDash([]);
      }
      ctx.restore();
    }

    const hasSol = !!(sol && sol.V && sol.xs && sol.ys && sol.nx > 1 && sol.ny > 1 && sol.V.length === sol.ny);

    // heatmap
    if (hasSol) {
      const qty = opts.quantity || 'E';
      let maxVal = 0;
      if (qty === 'V') maxVal = 1;
      else if (qty === 'Ex' || qty === 'Ey') maxVal = sol.cMax || 1;
      else maxVal = sol.vmax || 1;
      if (!(maxVal > 0)) maxVal = 1;
      ctx.save();
      ctx.globalAlpha = 0.72;
      for (let j = 0; j < sol.ny - 1; j++) {
        for (let i = 0; i < sol.nx - 1; i++) {
          let val;
          if (qty === 'V') val = Math.abs(sol.V[j][i]);
          else if (qty === 'Ex') val = Math.abs(sol.Ex[j][i]);
          else if (qty === 'Ey') val = Math.abs(sol.Ey[j][i]);
          else val = sol.Emag[j][i];
          const t = clamp(val / maxVal, 0, 1);
          if (t < 0.015) continue;
          ctx.fillStyle = fieldColor(t);
          const x0 = px(sol.xs[i]), x1 = px(sol.xs[i + 1]);
          const y1 = py(sol.ys[j]), y0 = py(sol.ys[j + 1]);
          ctx.fillRect(x0, y0, Math.max(0.5, x1 - x0 + 0.4), Math.max(0.5, y1 - y0 + 0.4));
        }
      }
      ctx.restore();
    }

    // equipotentials + vectors
    if (hasSol && opts.equipotentials !== false) {
      const segs = equipotentials(sol, 9);
      ctx.save();
      ctx.strokeStyle = 'rgba(255,255,255,0.4)';
      ctx.lineWidth = compact ? 0.7 : 0.9;
      ctx.beginPath();
      for (let s = 0; s < segs.length; s++) {
        const g = segs[s];
        ctx.moveTo(px(g[0]), py(g[1]));
        ctx.lineTo(px(g[2]), py(g[3]));
      }
      ctx.stroke();
      ctx.restore();
    }
    if (hasSol && opts.vectors) {
      const stride = Math.max(2, Math.floor(Math.max(sol.nx, sol.ny) / (compact ? 16 : 26)));
      const em = sol.vmax || 1;
      ctx.save();
      ctx.strokeStyle = 'rgba(235,245,255,0.55)';
      ctx.lineWidth = 0.8;
      for (let j = 1; j < sol.ny - 1; j += stride) {
        for (let i = 1; i < sol.nx - 1; i += stride) {
          const ex = sol.Ex[j][i], ey = sol.Ey[j][i];
          const m = Math.hypot(ex, ey);
          if (!(m > em * 0.02)) continue;
          const x = px(sol.xs[i]), y = py(sol.ys[j]);
          const len = (compact ? 5 : 8) * clamp(m / em, 0.25, 1);
          const ux = ex / m, uy = -ey / m;
          const x2 = x + ux * len, y2 = y + uy * len;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x2, y2);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(x2, y2);
          ctx.lineTo(x2 - ux * 3 - uy * 2, y2 - uy * 3 + ux * 2);
          ctx.lineTo(x2 - ux * 3 + uy * 2, y2 - uy * 3 - ux * 2);
          ctx.closePath();
          ctx.fillStyle = 'rgba(235,245,255,0.65)';
          ctx.fill();
        }
      }
      ctx.restore();
    }

    // conductor emphasis + labels
    ctx.save();
    for (const c of geom.conductors) {
      const x = Math.min(px(c.x0), px(c.x1)), y = Math.min(py(c.y0), py(c.y1));
      const ww = Math.abs(px(c.x1) - px(c.x0)), hh = Math.abs(py(c.y1) - py(c.y0));
      ctx.strokeStyle = c.kind === 'signal' ? 'rgba(255,214,120,0.9)' : 'rgba(190,205,225,0.8)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, y + 0.5, Math.max(0, ww - 1), Math.max(0, hh - 1));
      if (compact) continue;
      const cx = px((c.x0 + c.x1) / 2);
      const above = c.kind === 'signal';
      const ly = above ? Math.max(plot.y + 12, y - 7) : Math.min(plot.y + plot.h - 8, y + hh + 13);
      ctx.fillStyle = c.kind === 'signal' ? '#ffd678' : '#bfcce0';
      ctx.font = '600 10px ui-sans-serif, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const text = c.label || (c.kind === 'signal' ? 'SIGNAL' : 'GND');
      ctx.fillText(text, cx, ly);
      const tw = typeof ctx.measureText === 'function' ? ctx.measureText(text).width : 0;
      if (tw > 0) occupied.push(FieldLayout.boxAt(cx, ly, tw + 6, 14));
    }
    // dielectric labels
    for (const l of geom.layers) {
      if (compact) break;
      if (l.kind !== 'substrate' && l.kind !== 'mask') continue;
      if (l.kind === 'mask' && !showMask) continue;
      const x0 = Math.min(px(l.x0), px(l.x1)), x1 = Math.max(px(l.x0), px(l.x1));
      const y0 = Math.min(py(l.y0), py(l.y1)), y1 = Math.max(py(l.y0), py(l.y1));
      if (x1 - x0 < 150 || y1 - y0 < 14) continue;
      ctx.fillStyle = l.kind === 'mask' ? 'rgba(255,220,160,0.8)' : 'rgba(190,225,210,0.7)';
      ctx.font = '500 10px ui-sans-serif, system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const text = l.label || '';
      if (!text) continue;
      const tw = typeof ctx.measureText === 'function' ? ctx.measureText(text).width : 0;
      const lw = tw + 6, lh = 14;
      const mid = (y0 + y1) / 2, left = x0 + 8 + lw / 2, right = x1 - 8 - lw / 2;
      const spot = FieldLayout.pickLabel(
        [[left, mid], [left, y0 + 10], [left, y1 - 10], [right, mid], [right, y0 + 10], [right, y1 - 10]],
        lw, lh, occupied, { x0: x0 + 1, y0: y0 + 1, x1: x1 - 1, y1: y1 - 1 }, 2);
      if (!spot) continue;
      ctx.fillText(text, spot.box.x0 + 3, spot.y);
      occupied.push(spot.box);
    }
    ctx.restore();

    // dimensions
    if (!compact) {
      ctx.save();
      ctx.strokeStyle = 'rgba(150,200,255,0.85)';
      ctx.fillStyle = 'rgba(150,200,255,0.95)';
      ctx.lineWidth = 1;
      ctx.font = '500 10px ui-sans-serif, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const d of geom.dims) {
        if (!d || !d.a || !d.b) continue;
        const x1 = px(d.a[0]), y1 = py(d.a[1]);
        const x2 = px(d.b[0]), y2 = py(d.b[1]);
        ctx.beginPath();
        ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
        ctx.stroke();
        // end ticks
        const dx = x2 - x1, dy = y2 - y1;
        const len = Math.hypot(dx, dy) || 1;
        const nx2 = -dy / len * 3.5, ny2 = dx / len * 3.5;
        ctx.beginPath();
        ctx.moveTo(x1 - nx2, y1 - ny2); ctx.lineTo(x1 + nx2, y1 + ny2);
        ctx.moveTo(x2 - nx2, y2 - ny2); ctx.lineTo(x2 + nx2, y2 + ny2);
        ctx.stroke();
        // arrowheads
        for (const p of [[x1, y1, x2, y2], [x2, y2, x1, y1]]) {
          const ax = p[0], ay = p[1], bx2 = p[2], by2 = p[3];
          const ang = Math.atan2(by2 - ay, bx2 - ax);
          ctx.beginPath();
          ctx.moveTo(ax, ay);
          ctx.lineTo(ax + Math.cos(ang + 0.35) * 5, ay + Math.sin(ang + 0.35) * 5);
          ctx.lineTo(ax + Math.cos(ang - 0.35) * 5, ay + Math.sin(ang - 0.35) * 5);
          ctx.closePath();
          ctx.fill();
        }
        const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
        const label = d.label + '=' + fmt(d.value) + 'mm';
        const tw = typeof ctx.measureText === 'function' ? ctx.measureText(label).width : 0;
        const lw = tw + 6, lh = 14, half = lw / 2;
        const around = [
          [mx, my - 11], [mx, my + 11],
          [mx + half + 10, my], [mx - half - 10, my],
          [mx + half + 10, my - 15], [mx - half - 10, my - 15],
          [mx + half + 10, my + 15], [mx - half - 10, my + 15],
          [mx, my - 28], [mx, my + 28],
        ];
        const spot = FieldLayout.pickLabel(around, lw, lh, occupied, plotBounds, 2);
        if (spot) {
          ctx.fillStyle = '#0c1017';
          ctx.fillRect(spot.box.x0, spot.box.y0, lw, lh);
          ctx.fillStyle = 'rgba(170,215,255,0.95)';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(label, spot.x, spot.y);
          occupied.push(spot.box);
        }
        ctx.fillStyle = 'rgba(150,200,255,0.95)';
      }
      ctx.restore();
    }

    // colorbar
    if (!compact) {
      const cb = { x: W - marginR + 22, y: plot.y + 12, w: 12, h: Math.max(40, plot.h - 24) };
      ctx.save();
      for (let k = 0; k < 40; k++) {
        const t = k / 39;
        ctx.fillStyle = fieldColor(t);
        const y1 = cb.y + cb.h * (1 - (k + 1) / 40);
        ctx.fillRect(cb.x, y1, cb.w, cb.h / 40 + 0.5);
      }
      ctx.strokeStyle = 'rgba(160,180,205,0.5)';
      ctx.strokeRect(cb.x + 0.5, cb.y + 0.5, cb.w - 1, cb.h - 1);
      let label = '|E| V/mm', maxV = hasSol ? (sol.vmax || 1) : 1;
      const qty = opts.quantity || 'E';
      if (qty === 'V') { label = 'V'; maxV = 1; }
      else if (qty === 'Ex') { label = '|Ex|'; maxV = hasSol ? (sol.cMax || 1) : 1; }
      else if (qty === 'Ey') { label = '|Ey|'; maxV = hasSol ? (sol.cMax || 1) : 1; }
      ctx.fillStyle = 'rgba(190,210,230,0.85)';
      ctx.font = '500 9px ui-sans-serif, system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(label, cb.x - 2, cb.y - 14);
      ctx.fillText(fmt(maxV), cb.x + cb.w + 4, cb.y - 2);
      ctx.fillText('0', cb.x + cb.w + 4, cb.y + cb.h - 9);
      ctx.restore();
    }

    // title
    ctx.save();
    ctx.fillStyle = '#e8e3d8';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const parts = [String(geom.type || 'line').toUpperCase()];
    if (hasSol && Number.isFinite(sol.z0)) {
      parts.push('Z0 ' + sol.z0.toFixed(1) + ' \u03A9');
      parts.push('\u03B5eff ' + sol.epsEff.toFixed(2));
      if (Number.isFinite(sol.delayPsMm)) parts.push(sol.delayPsMm.toFixed(2) + ' ps/mm');
    }
    const fontFor = s => '600 ' + s + 'px ui-sans-serif, system-ui, sans-serif';
    const tx = marginL * 0.5;
    const maxTitleW = Math.max(40, W - tx - 10);
    if (compact && parts.length > 2) {
      // Small previews split the caption after Z0 instead of ending it with an
      // ellipsis: line 1 is the line type and Z0, line 2 is epsEff and delay.
      const lines = [parts.slice(0, 2).join('  \u00B7  '), parts.slice(2).join('  \u00B7  ')];
      const fitted = lines.map(l => FieldLayout.fitFont(ctx, l, maxTitleW, fontFor, 12, 9));
      const size = Math.min.apply(null, fitted.map(f => f.size));
      ctx.font = fontFor(size);
      fitted.forEach((f, i) => ctx.fillText(f.text, tx, 6 + i * (size + 3)));
    } else {
      const title = parts.join('  \u00B7  ');
      const fitted = FieldLayout.fitFont(ctx, title, maxTitleW, fontFor, compact ? 12 : 14, 9);
      ctx.fillText(fitted.text, tx, compact ? 8 : 12);
    }
    ctx.restore();
  }

  return {
    buildSection: buildSection,
    solveSection: solveSection,
    equipotentials: equipotentials,
    fieldColor: fieldColor,
    drawSection: drawSection,
    TYPES: TYPES.slice(),
    EPS0: EPS0, MU0: MU0,
  };
});
