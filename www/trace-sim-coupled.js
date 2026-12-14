/* CAMView — trace-sim-coupled: edge-coupled 2-conductor cross-section solver.
 *
 * Solves the quasi-static Laplace problem for a symmetric pair of identical
 * traces (coupled microstrip or coupled stripline) using the even/odd
 * decomposition on a half cross-section (the symmetry plane at x = 0 is a
 * magnetic wall for the even mode and an electric wall for the odd mode).
 * The two mode capacitances with and without dielectric give L, Z0, the mode
 * impedances, differential/common impedances and coupling coefficient.
 *
 * Also provides a lossless coupled-line crosstalk model (NEXT/FEXT from the
 * even/odd two-ports) and differential-pair skew metrics.
 *
 * Loaded as a classic script (window.TraceSimCoupled) and via require() in
 * Node. No DOM, no dependencies.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TraceSimCoupled = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const EPS0 = 8.8541878128e-12, MU0 = 4e-7 * Math.PI, C0 = 299792458;

  // ---------- small complex helpers (pairs [re, im]) ----------
  const cadd = (a, b) => [a[0] + b[0], a[1] + b[1]];
  const csub = (a, b) => [a[0] - b[0], a[1] - b[1]];
  const cmul = (a, b) => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
  const cdiv = (a, b) => {
    const d = b[0] * b[0] + b[1] * b[1];
    return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d];
  };
  const cabs = a => Math.hypot(a[0], a[1]);
  const cscale = (a, s) => [a[0] * s, a[1] * s];

  // ---------- graded grid helpers ----------
  function grow(a, b, h0, g, hmax, must) {
    const out = [a];
    let x = a, h = h0;
    while (x < b - 1e-12) {
      let nx = Math.min(b, x + h);
      if (must) for (const m of must) if (m > x + 1e-12 && m <= nx + 1e-12) nx = Math.min(nx, m);
      out.push(nx);
      x = nx; h = Math.min(hmax, h * g);
    }
    return out;
  }

  function edges(list) {
    const s = list.slice().sort((a, b) => a - b), out = [];
    for (const v of s) if (!out.length || v - out[out.length - 1] > 1e-9) out.push(v);
    return out;
  }

  // Half-domain y grid for a microstrip pair over a ground plane at y = 0.
  function microstripPairGrid(g) {
    const { w, s, h, t } = g;
    const tm = g.mask ? g.mask.t : 0;
    const q = g.quality ?? 1;
    const x0 = s / 2, x1 = s / 2 + w;
    const yTopCu = h + t, yTopMask = yTopCu + tm;
    const fineX = Math.min(w, s, h) / (72 * q);
    const fine = Math.min(w, h, t) / (24 * q);
    const xHalf = x1 + 6 * Math.max(h + t + tm, w);
    const gapEdges = grow(0, x0, fineX, 1.18, Math.max(x0 / 8, fineX))
      .map(v => x0 - v).reverse();
    const xs = edges([
      ...gapEdges,
      ...grow(x0, x1, fineX, 1, fineX, [x1]),
      ...grow(x1, xHalf, Math.max(fineX * 2, Math.min(h / 16, xHalf / 60)), 1.18, xHalf / 12),
    ]);
    const yMax = (tm ? yTopMask : yTopCu) + 8 * Math.max(h + t, w);
    const ys = edges([
      ...grow(0, h, Math.max(h / (30 * q), fine), 1.05, h / 8, [h]),
      ...grow(h, h + t, Math.max(t / (6 * q), fine), 1.2, t / (3 * q), [h + t]),
      ...(tm ? grow(h + t, yTopMask, Math.max(tm / 3, fine), 1.2, tm, [yTopMask]) : []),
      ...grow(tm ? yTopMask : yTopCu, yMax, Math.max(fine * 2, (tm ? yTopMask : yTopCu) / 40), 1.12, yMax / 10),
    ]);
    const Nx = xs.length - 1, Ny = ys.length - 1;
    const xc = new Float64Array(Nx), yc = new Float64Array(Ny);
    const dx = new Float64Array(Nx), dy = new Float64Array(Ny);
    for (let i = 0; i < Nx; i++) { dx[i] = xs[i + 1] - xs[i]; xc[i] = (xs[i] + xs[i + 1]) / 2; }
    for (let j = 0; j < Ny; j++) { dy[j] = ys[j + 1] - ys[j]; yc[j] = (ys[j] + ys[j + 1]) / 2; }
    const mat = new Uint8Array(Nx * Ny), eps = new Float64Array(Nx * Ny), copper = [];
    const xcStrip = (x0 + x1) / 2, maskEps = g.mask ? g.mask.er : 1;
    for (let j = 0; j < Ny; j++) {
      const y = yc[j];
      for (let i = 0; i < Nx; i++) {
        const x = xc[i], k = j * Nx + i;
        let m = 0, e = 1;
        if (y < h) { m = 1; e = g.er; }
        else if (y < h + t && Math.abs(x - xcStrip) <= w / 2) { m = 2; e = 0; copper.push(k); }
        else if (g.mask && y >= h && y < yTopMask) {
          if (Math.abs(x - xcStrip) <= w / 2) { if (y >= h + t) { m = 1; e = maskEps; } }
          else { m = 1; e = maskEps; }
        }
        mat[k] = m; eps[k] = e;
      }
    }
    return { xs, ys, Nx, Ny, dx, dy, mat, eps, copper, topGround: false };
  }

  // Half-domain grid for a coupled stripline.  `h` is the ground-plane to
  // ground-plane spacing; the copper is centred in the dielectric.
  function striplinePairGrid(g) {
    const { w, s, h, t } = g;
    const q = g.quality ?? 1;
    const x0 = s / 2, x1 = s / 2 + w;
    const yBot = (h - t) / 2, yTop = yBot + t;
    const fineX = Math.min(w, s, h) / (72 * q);
    const fine = Math.min(w, yBot, t) / (24 * q);
    const xHalf = x1 + 4 * Math.max(h, w);
    const gapEdges = grow(0, x0, fineX, 1.18, Math.max(x0 / 8, fineX))
      .map(v => x0 - v).reverse();
    const xs = edges([
      ...gapEdges,
      ...grow(x0, x1, fineX, 1, fineX, [x1]),
      ...grow(x1, xHalf, Math.max(fineX * 2, Math.min(h / 16, xHalf / 60)), 1.18, xHalf / 12),
    ]);
    const ys = edges([
      ...grow(0, yBot, Math.max(yBot / (30 * q), fine), 1.05, yBot / 8, [yBot]),
      ...grow(yBot, yTop, Math.max(t / (6 * q), fine), 1.2, t / (3 * q), [yTop]),
      ...grow(yTop, h, Math.max((h - yTop) / (30 * q), fine), 1.05, (h - yTop) / 8, [h]),
    ]);
    const Nx = xs.length - 1, Ny = ys.length - 1;
    const xc = new Float64Array(Nx), yc = new Float64Array(Ny);
    const dx = new Float64Array(Nx), dy = new Float64Array(Ny);
    for (let i = 0; i < Nx; i++) { dx[i] = xs[i + 1] - xs[i]; xc[i] = (xs[i] + xs[i + 1]) / 2; }
    for (let j = 0; j < Ny; j++) { dy[j] = ys[j + 1] - ys[j]; yc[j] = (ys[j] + ys[j + 1]) / 2; }
    const mat = new Uint8Array(Nx * Ny), eps = new Float64Array(Nx * Ny), copper = [];
    const xcStrip = (x0 + x1) / 2;
    for (let j = 0; j < Ny; j++) {
      const y = yc[j];
      for (let i = 0; i < Nx; i++) {
        const x = xc[i], k = j * Nx + i;
        let m = 1, e = g.er;
        if (y >= yBot && y < yTop && Math.abs(x - xcStrip) <= w / 2) { m = 2; e = 0; copper.push(k); }
        mat[k] = m; eps[k] = e;
      }
    }
    return { xs, ys, Nx, Ny, dx, dy, mat, eps, copper, topGround: true };
  }

  // Solve one half-domain mode.  sym = 'neumann' (even mode) or 'dirichlet'
  // (odd mode) is the condition on the symmetry plane x = 0.  The returned
  // C = 2W (V = 1) is the per-conductor mode capacitance C11 +/- C12.
  function solveMode(gr, useEps, sym, opts = {}) {
    const { Nx, Ny, dx, dy, eps, copper } = gr;
    const N = Nx * Ny;
    const isCu = new Uint8Array(N);
    for (const k of copper) isCu[k] = 1;
    const e = new Float64Array(N);
    for (let k = 0; k < N; k++) e[k] = isCu[k] ? 1 : (useEps ? eps[k] : 1);

    const efx = new Float64Array(N), efy = new Float64Array(N);
    for (let j = 0; j < Ny; j++) for (let i = 0; i < Nx; i++) {
      const k = j * Nx + i, kb = k + 1, kr = k + Nx;
      if (i < Nx - 1) efx[k] = isCu[k] ? e[kb] : isCu[kb] ? e[k] : 2 * e[k] * e[kb] / (e[k] + e[kb]);
      else efx[k] = 0;
      if (j < Ny - 1) efy[k] = isCu[k] ? e[kr] : isCu[kr] ? e[k] : 2 * e[k] * e[kr] / (e[k] + e[kr]);
      else efy[k] = 0;
    }

    const V = new Float64Array(N), fixed = new Uint8Array(N);
    for (const k of copper) { fixed[k] = 1; V[k] = 1; }

    const cL = new Float64Array(N), cR = new Float64Array(N), cD = new Float64Array(N), cU = new Float64Array(N);
    const diag = new Float64Array(N), b = new Float64Array(N), free = new Uint8Array(N);
    for (let j = 0; j < Ny; j++) for (let i = 0; i < Nx; i++) {
      const k = j * Nx + i;
      if (fixed[k]) continue;
      free[k] = 1;
      if (i > 0) {
        const c = efx[k - 1] * dy[j] / ((dx[i] + dx[i - 1]) / 2);
        cL[k] = c; diag[k] += c; if (fixed[k - 1]) b[k] += c * V[k - 1];
      } else if (sym === 'dirichlet') {
        const c = e[k] * dy[j] / (dx[i] / 2);
        diag[k] += c;
      }
      if (i < Nx - 1) {
        const c = efx[k] * dy[j] / ((dx[i] + dx[i + 1]) / 2);
        cR[k] = c; diag[k] += c; if (fixed[k + 1]) b[k] += c * V[k + 1];
      } else {
        diag[k] += e[k] * dy[j] / (dx[i] / 2);
      }
      if (j > 0) {
        const c = efy[k - Nx] * dx[i] / ((dy[j] + dy[j - 1]) / 2);
        cD[k] = c; diag[k] += c; if (fixed[k - Nx]) b[k] += c * V[k - Nx];
      } else {
        diag[k] += e[k] * dx[i] / (dy[j] / 2);
      }
      if (j < Ny - 1) {
        const c = efy[k] * dx[i] / ((dy[j] + dy[j + 1]) / 2);
        cU[k] = c; diag[k] += c; if (fixed[k + Nx]) b[k] += c * V[k + Nx];
      } else {
        diag[k] += e[k] * dx[i] / (dy[j] / 2);
      }
    }

    const r = new Float64Array(N), z = new Float64Array(N), pD = new Float64Array(N), Ap = new Float64Array(N);
    let res0 = 0, rho = 0;
    if (opts.initial && opts.initial.length === N) V.set(opts.initial);
    for (let k = 0; k < N; k++) {
      if (!free[k]) continue;
      if (opts.initial && opts.initial.length === N) {
        // Fixed-neighbour terms live in b; A_ff only couples free cells.
        const ax = diag[k] * V[k]
          - (cL[k] && free[k - 1] ? cL[k] * V[k - 1] : 0)
          - (cR[k] && free[k + 1] ? cR[k] * V[k + 1] : 0)
          - (cD[k] && free[k - Nx] ? cD[k] * V[k - Nx] : 0)
          - (cU[k] && free[k + Nx] ? cU[k] * V[k + Nx] : 0);
        r[k] = b[k] - ax;
      } else r[k] = b[k];
      z[k] = r[k] / diag[k]; pD[k] = z[k];
      rho += r[k] * z[k]; res0 += r[k] * r[k];
    }
    res0 = Math.sqrt(res0);
    const tol = opts.tol ?? 1e-6;
    let lastErr = 1, used = 0;
    for (let it = 0; it < (opts.maxIt ?? 4000); it++) {
      used = it + 1;
      let pAp = 0;
      for (let k = 0; k < N; k++) {
        if (!free[k]) continue;
        const v = diag[k] * pD[k]
          - (cL[k] ? cL[k] * pD[k - 1] : 0)
          - (cR[k] ? cR[k] * pD[k + 1] : 0)
          - (cD[k] ? cD[k] * pD[k - Nx] : 0)
          - (cU[k] ? cU[k] * pD[k + Nx] : 0);
        Ap[k] = v; pAp += pD[k] * v;
      }
      if (pAp <= 0) break;
      const al = rho / pAp;
      let rn = 0, rhoNew = 0;
      for (let k = 0; k < N; k++) {
        if (!free[k]) continue;
        V[k] += al * pD[k];
        r[k] -= al * Ap[k];
        z[k] = r[k] / diag[k];
        rhoNew += r[k] * z[k];
        rn += r[k] * r[k];
      }
      lastErr = Math.sqrt(rn);
      if (lastErr <= tol * Math.max(1, res0)) break;
      const bt = rhoNew / rho;
      for (let k = 0; k < N; k++) if (free[k]) pD[k] = z[k] + bt * pD[k];
      rho = rhoNew;
    }

    // Energy over faces + the half-cell ground/symmetry faces.  C = 2W at 1 V.
    let W = 0;
    for (let j = 0; j < Ny; j++) for (let i = 0; i < Nx; i++) {
      const k = j * Nx + i;
      if (i < Nx - 1) {
        const d = (dx[i] + dx[i + 1]) / 2, dv = V[k + 1] - V[k];
        W += 0.5 * EPS0 * efx[k] * dv * dv / d * dy[j];
      }
      if (j < Ny - 1) {
        const d = (dy[j] + dy[j + 1]) / 2, dv = V[k + Nx] - V[k];
        W += 0.5 * EPS0 * efy[k] * dv * dv / d * dx[i];
      }
      if (i === 0 && sym === 'dirichlet') W += 0.5 * EPS0 * e[k] * V[k] * V[k] / (dx[i] / 2) * dy[j];
      if (i === Nx - 1) W += 0.5 * EPS0 * e[k] * V[k] * V[k] / (dx[i] / 2) * dy[j];
      if (j === 0) W += 0.5 * EPS0 * e[k] * V[k] * V[k] / (dy[j] / 2) * dx[i];
      if (j === Ny - 1) W += 0.5 * EPS0 * e[k] * V[k] * V[k] / (dy[j] / 2) * dx[i];
    }
    return { C: 2 * W, err: lastErr, iters: used, V, res0 };
  }

  function solvePair(build, g, type) {
    const opts = { tol: g.tol ?? 1e-6, maxIt: g.maxIt ?? 4000 };
    const grid = build(g);
    const even = solveMode(grid, true, 'neumann', opts);
    const Ce = even.C;
    const odd = solveMode(grid, true, 'dirichlet', Object.assign({}, opts, { initial: even.V }));
    const Co = odd.C;
    const CeAir = solveMode(grid, false, 'neumann', Object.assign({}, opts, { initial: even.V })).C;
    const CoAir = solveMode(grid, false, 'dirichlet', Object.assign({}, opts, { initial: odd.V })).C;
    const Le = MU0 * EPS0 / CeAir;
    const Lo = MU0 * EPS0 / CoAir;
    const zeven = Math.sqrt(Le / Ce);
    const zodd = Math.sqrt(Lo / Co);
    const epsEffEven = Ce / CeAir;
    const epsEffOdd = Co / CoAir;
    const c11 = (Ce + Co) / 2;
    const c12 = (Ce - Co) / 2;
    const L11 = (Le + Lo) / 2;
    const z0 = Math.sqrt(L11 / c11);
    const kCoupling = (zeven - zodd) / (zeven + zodd);
    return {
      type,
      z0,
      zeven,
      zodd,
      zDiff: 2 * zodd,
      zCommon: zeven / 2,
      epsEffEven,
      epsEffOdd,
      epsEff: (epsEffEven + epsEffOdd) / 2,
      c11,
      c12,
      kCoupling,
    };
  }

  // Public: edge-coupled microstrip pair.
  // g: { w, s, h, t, er, mask?: { t, er }, quality?, tol?, maxIt? } (mm)
  // w is each trace width, s the edge-to-edge gap, h the height to ground.
  function coupledMicrostrip(g) {
    return solvePair(microstripPairGrid, g, 'coupledMicrostrip');
  }

  // Public: edge-coupled stripline pair.
  // g: { w, s, h, t, er, quality?, tol?, maxIt? } (mm)
  // w is each trace width, s the edge-to-edge gap, h the ground-plane spacing.
  function coupledStripline(g) {
    return solvePair(striplinePairGrid, g, 'coupledStripline');
  }

  // Resolve a section descriptor (either a solved pair result or a geometry
  // object) into the coupled-line parameters used by crosstalk()/metrics.
  function coupledLineParams(section) {
    if (!section || typeof section !== 'object') return null;
    if (section.zeven !== undefined && section.zodd !== undefined) {
      const zeven = section.zeven, zodd = section.zodd;
      return {
        z0: section.z0,
        zeven, zodd,
        zDiff: section.zDiff ?? 2 * zodd,
        zCommon: section.zCommon ?? zeven / 2,
        epsEffEven: section.epsEffEven,
        epsEffOdd: section.epsEffOdd,
        epsEff: section.epsEff,
        kCoupling: section.kCoupling ?? (zeven - zodd) / (zeven + zodd),
      };
    }
    if (section.type === 'coupledStripline' || section.type === 'stripline') return coupledStripline(section);
    return coupledMicrostrip(section);
  }

  // ---------- coupled-line crosstalk ----------
  // Lossless modal two-port: returns the near and far port voltages when the
  // near port is driven by a Thevenin source Vs with series Zs and the far
  // port is loaded by ZL.
  function modalTwoPort(Zm, theta, Vs, Zs, ZL) {
    const c = Math.cos(theta), sn = Math.sin(theta);
    // ABCD of a lossless line: A = D = cos, B = j Zm sin, C = j sin / Zm
    const A = [c, 0];
    const B = [0, Zm * sn];
    const Cc = [0, sn / Zm];
    const D = [c, 0];
    // Zin = (A ZL + B) / (C ZL + D)
    const numIn = cadd(cscale(A, ZL), B);
    const denIn = cadd(cscale(Cc, ZL), D);
    const Zin = cdiv(numIn, denIn);
    const Vnear = cscale(cdiv(cscale(Zin, Vs), cadd([Zs, 0], Zin)), 1);
    // Vfar = Vnear / (A + B / ZL)
    const denF = cadd(A, cscale(B, 1 / ZL));
    const Vfar = cdiv(Vnear, denF);
    return { Vnear, Vfar };
  }

  // Public: NEXT/FEXT of a length of coupled line terminated in sourceZ at
  // the near end and loadZ at the far end.  The driven line is excited by a
  // 1 V Thevenin source; nextDb/fextDb are 20 log10 of the near/far victim
  // voltage ratio to the incident wave (Vs/2).
  // p: { z0, zeven, zodd, lengthMm, freqs, sourceZ=50, loadZ=50,
  //      epsEff?, epsEffEven?, epsEffOdd? }
  function crosstalk(p) {
    const z0 = p.z0 ?? 50;
    const zeven = p.zeven, zodd = p.zodd;
    const Zs = p.sourceZ ?? 50, ZL = p.loadZ ?? 50;
    const lenMm = p.lengthMm ?? 0;
    const epsEven = p.epsEffEven ?? p.epsEff ?? 1;
    const epsOdd = p.epsEffOdd ?? p.epsEff ?? epsEven;
    const freqs = Array.isArray(p.freqs) ? p.freqs
      : (p.freqs != null ? [p.freqs] : Array.from({ length: 41 }, (_, k) => 1e6 * (1000 ** (k / 40))));
    const nextDb = [], fextDb = [];
    for (const f of freqs) {
      const omega = 2 * Math.PI * f;
      const thetaE = omega * (lenMm * 1e-3) * Math.sqrt(epsEven) / C0;
      const thetaO = omega * (lenMm * 1e-3) * Math.sqrt(epsOdd) / C0;
      // Decompose the 1 V aggressor source into even/odd halves.
      const se = modalTwoPort(zeven, thetaE, 0.5, Zs, ZL);
      const so = modalTwoPort(zodd, thetaO, 0.5, Zs, ZL);
      const vn = cabs(csub(se.Vnear, so.Vnear));
      const vf = cabs(csub(se.Vfar, so.Vfar));
      const toDb = r => 20 * Math.log10(Math.max(r, 1e-15));
      nextDb.push(toDb(2 * vn));
      fextDb.push(toDb(2 * vf));
    }
    // High-frequency NEXT plateau (envelope) from the even/odd mismatch.
    const zref = Math.abs(Zs - ZL) < 1e-9 ? Zs : Math.sqrt(Zs * ZL);
    const ge = (zeven - zref) / (zeven + zref);
    const go = (zodd - zref) / (zodd + zref);
    const sat = Math.abs(ge) / (1 + ge * ge) + Math.abs(go) / (1 + go * go);
    const satDb = 20 * Math.log10(Math.max(sat, 1e-15));
    return { freq: freqs.slice(), nextDb, fextDb, satDb };
  }

  // Public: differential-pair skew and delay-mismatch metrics.
  // p: { zDiff, lengthMismatchMm, epsEff, freqHz, epsEffOdd? }
  function diffPairMetrics(p) {
    const epsEff = p.epsEff ?? p.epsEffOdd ?? 1;
    const f = p.freqHz ?? 1e9;
    const mismatchMm = p.lengthMismatchMm ?? 0;
    const delayFsPerMm = 1e12 / C0 / 1e3;          // ~3.33564 ps/mm in air
    const delayPsMm = delayFsPerMm * Math.sqrt(epsEff);
    const delayMismatchPs = mismatchMm * delayPsMm;
    const phaseMismatchDeg = 360 * f * delayMismatchPs * 1e-12;
    const tanConv = Math.abs(Math.tan(Math.PI * f * delayMismatchPs * 1e-12));
    const cmrDb = -20 * Math.log10(Math.max(tanConv, 1e-12));
    return {
      skewPs: Math.abs(delayMismatchPs),
      delayMismatchPs,
      delayPsMm,
      phaseMismatchDeg,
      commonModeRejectionDb: Math.max(-300, Math.min(120, cmrDb)),
      zDiff: p.zDiff,
    };
  }

  return {
    coupledMicrostrip,
    coupledStripline,
    coupledLineParams,
    crosstalk,
    diffPairMetrics,
    // exposed for tests / callers that want the meshes or the modal solver
    microstripPairGrid,
    striplinePairGrid,
    solveMode,
    EPS0, MU0, C0,
  };
});
