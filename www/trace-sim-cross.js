/* CAMView — trace-sim-cross: 2D quasi-static cross-section solver.
 *
 * Builds the cross-section of a single microstrip from the stackup numbers
 * (width, dielectric height, copper thickness, er, optional conformal solder
 * mask) and solves div(eps grad V) = 0 on a graded finite-volume grid.
 * Returns capacitance per unit length with the dielectric and with air, from
 * which Z0, eps_eff and delay follow (quasi-TEM).
 *
 * Loaded as a classic script (window.TraceSimCross) and via require() in Node.
 * No DOM, no dependencies.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TraceSimCross = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const EPS0 = 8.8541878128e-12, MU0 = 4e-7 * Math.PI, C0 = 299792458;

  // Graded edge list from a to b, starting at `h0`, growing by `g` up to `hmax`.
  function grow(a, b, h0, g, hmax, must) {
    const out = [a];
    let x = a, h = h0;
    while (x < b - 1e-12) {
      let nx = Math.min(b, x + h);
      // land exactly on the next required boundary when it is within reach
      if (must) for (const m of must) if (m > x + 1e-12 && m <= nx + 1e-12) nx = Math.min(nx, m);
      out.push(nx);
      x = nx; h = Math.min(hmax, h * g);
    }
    return out;
  }

  // Merge sorted, deduped grid edges.
  function edges(list) {
    const s = list.slice().sort((a, b) => a - b), out = [];
    for (const v of s) if (!out.length || v - out[out.length - 1] > 1e-9) out.push(v);
    return out;
  }

  // Graded x edges around a conductor of width w: fine near the two strip
  // edges (where the field is singular), growing quickly away from them.
  function xEdges(w, hRef, t, xHalf, q) {
    // uniform fine cells across the strip (the field is singular at both
    // edges), graded outwards from them
    const step = w / (128 * q);
    const inside = grow(-w / 2, w / 2, step, 1, step, [-w / 2, w / 2]);
    const outDist = xHalf - w / 2;
    const out = grow(0, outDist, step, 1.18, Math.max(outDist / 12, step));
    const xs = [...inside, ...out.slice(1).map(v => w / 2 + v)];
    for (let k = 1; k < out.length; k++) xs.push(-w / 2 - out[k]);
    return edges(xs);
  }

  // Build the cell grid for a microstrip over a ground plane at y = 0.
  // x: symmetry is NOT assumed (keeps the solver general for later coupled
  // lines), the box is wide on both sides and high above.
  function microstripGrid(g) {
    const { w, h, t } = g;
    const tm = g.mask ? g.mask.t : 0;
    const yTopCu = h + t, yTopMask = yTopCu + tm;
    const q = g.quality ?? 1;
    const fine = Math.min(w, h, t) / (24 * q);
    const fineX = Math.min(w, h) / (128 * q);
    const xHalf = w / 2 + 6 * Math.max(h + t + tm, w);
    // grade outwards from both strip edges, where the field is singular
    const out = grow(0, xHalf - w / 2, fineX * 2, 1.2, (xHalf - w / 2) / 10);
    const xs = edges([
      ...out.slice(1).map(v => -w / 2 - v).reverse(),
      ...grow(-w / 2, w / 2, fineX, 1, fineX),
      ...out.slice(1).map(v => w / 2 + v),
    ]);
    const cy = [0, h, h + t];
    if (tm) cy.push(yTopCu + tm);
    const yMax = (yTopMask || yTopCu) + 8 * Math.max(h + t, w);
    const ys = edges([
      ...grow(0, h, Math.max(h / (30 * q), fine), 1.05, h / 24, [h]),
      ...grow(h, h + t, Math.max(t / (6 * q), fine), 1.2, t / (3 * q), [h + t]),
      ...(tm ? grow(h + t, yTopCu + tm, Math.max(tm / 3, fine), 1.2, tm, [yTopCu + tm]) : []),
      ...grow(yTopMask || yTopCu, yMax, Math.max(fine * 2, (yTopMask || yTopCu) / 40), 1.12, yMax / 10),
    ]);
    const Nx = xs.length - 1, Ny = ys.length - 1;
    const xc = new Float64Array(Nx), yc = new Float64Array(Ny);
    const dx = new Float64Array(Nx), dy = new Float64Array(Ny);
    for (let i = 0; i < Nx; i++) { dx[i] = xs[i + 1] - xs[i]; xc[i] = (xs[i] + xs[i + 1]) / 2; }
    for (let j = 0; j < Ny; j++) { dy[j] = ys[j + 1] - ys[j]; yc[j] = (ys[j] + ys[j + 1]) / 2; }
    // material per cell: 0 air, 1 dielectric/mask, 2 copper
    const mat = new Uint8Array(Nx * Ny);
    const eps = new Float64Array(Nx * Ny);
    const maskEps = g.mask ? g.mask.er : 1;
    const copper = [];
    for (let j = 0; j < Ny; j++) {
      const y = yc[j];
      for (let i = 0; i < Nx; i++) {
        const x = xc[i], k = j * Nx + i;
        let m = 0, e = 1;
        if (y < h) { m = 1; e = g.er; }
        else if (y < h + t && Math.abs(x) <= w / 2) { m = 2; e = 0; copper.push(k); }
        else if (g.mask && y >= h && y < yTopMask) {
          // conformal mask: up over the copper, down beside it
          if (Math.abs(x) <= w / 2) { if (y >= h + t) { m = 1; e = maskEps; } }
          else { m = 1; e = maskEps; }
        }
        mat[k] = m; eps[k] = e;
      }
    }
    return { xs, ys, Nx, Ny, dx, dy, mat, eps, copper, topGround: false };
  }

  // Build the cell grid for a stripline: a trace between two ground planes,
  // centred in a dielectric of height hBelow + t + hAbove. The two dielectric
  // halves may differ (asymmetric stackup), as on inner layers.
  function striplineGrid(g) {
    const { w, t } = g;
    const hB = g.hBelow, hA = g.hAbove, H = hB + t + hA;
    const erB = g.erBelow ?? g.er, erA = g.erAbove ?? g.er;
    const q = g.quality ?? 1;
    const fine = Math.min(w, hB, hA, t) / (24 * q);
    const xHalf = w / 2 + 4 * Math.max(H, w);
    const xs = xEdges(w, H, t, xHalf, q);
    const ys = edges([
      ...grow(0, hB, Math.max(hB / (30 * q), fine), 1.05, hB / 8, [hB]),
      ...grow(hB, hB + t, Math.max(t / (6 * q), fine), 1.2, t / (3 * q), [hB + t]),
      ...grow(hB + t, H, Math.max(hA / (30 * q), fine), 1.05, hA / 8, [H]),
    ]);
    const Nx = xs.length - 1, Ny = ys.length - 1;
    const xc = new Float64Array(Nx), yc = new Float64Array(Ny);
    const dx = new Float64Array(Nx), dy = new Float64Array(Ny);
    for (let i = 0; i < Nx; i++) { dx[i] = xs[i + 1] - xs[i]; xc[i] = (xs[i] + xs[i + 1]) / 2; }
    for (let j = 0; j < Ny; j++) { dy[j] = ys[j + 1] - ys[j]; yc[j] = (ys[j] + ys[j + 1]) / 2; }
    const mat = new Uint8Array(Nx * Ny), eps = new Float64Array(Nx * Ny), copper = [];
    for (let j = 0; j < Ny; j++) {
      const y = yc[j];
      for (let i = 0; i < Nx; i++) {
        const x = xc[i], k = j * Nx + i;
        let m = 1, e = y < hB + t / 2 ? erB : erA;
        if (y >= hB && y < hB + t && Math.abs(x) <= w / 2) { m = 2; e = 0; copper.push(k); }
        mat[k] = m; eps[k] = e;
      }
    }
    return { xs, ys, Nx, Ny, dx, dy, mat, eps, copper, topGround: true };
  }

  // Build the cell grid for a grounded coplanar waveguide: the centre strip
  // and the two coplanar ground planes share the trace layer (y from h to
  // h+t), with a bottom ground plane at y = 0 through the dielectric of
  // height h.  `gap` is the dielectric slot between the centre strip and each
  // coplanar ground, edge to edge.
  function cpwgGrid(g) {
    const { w, gap, h, t } = g;
    const tm = g.mask ? g.mask.t : 0;
    const yTopCu = h + t, yTopMaskCu = yTopCu + tm;
    const q = g.quality ?? 1;
    const fineX = Math.min(w, gap, h) / (96 * q);
    const fineGap = gap / (32 * q);
    const gx = w / 2 + gap;
    const xHalf = gx + 6 * Math.max(h + t + tm, w + gap);
    const xs = edges([
      ...grow(-xHalf, -gx, Math.max(fineX * 2, xHalf / 60), 1.18, xHalf / 12, [-gx]),
      ...grow(-gx, -w / 2, fineGap, 1, fineGap, [-w / 2]),
      ...grow(-w / 2, w / 2, fineX, 1, fineX, [w / 2]),
      ...grow(w / 2, gx, fineGap, 1, fineGap, [gx]),
      ...grow(gx, xHalf, Math.max(fineX * 2, xHalf / 60), 1.18, xHalf / 12),
    ]);
    const cy = [0, h, h + t];
    if (tm) {
      if (h + tm > h + 1e-9 && h + tm < h + t - 1e-9) cy.push(h + tm);
      cy.push(yTopMaskCu);
    }
    const yMax = (tm ? yTopMaskCu : yTopCu) + 8 * Math.max(h + t, w);
    const ys = edges([
      ...grow(0, h, Math.max(h / (30 * q), fineX), 1.05, h / 8, [h]),
      ...grow(h, h + t, Math.max(t / (6 * q), fineX), 1.2, t / (3 * q), [h + t]),
      ...(tm ? grow(h, h + tm, Math.max(tm / 3, fineX), 1.2, tm, [h + tm]) : []),
      ...(tm ? grow(h + t, yTopMaskCu, Math.max(tm / 3, fineX), 1.2, tm, [yTopMaskCu]) : []),
      ...grow(tm ? yTopMaskCu : yTopCu, yMax, Math.max(fineX * 2, (tm ? yTopMaskCu : yTopCu) / 40), 1.12, yMax / 10),
    ]);
    const Nx = xs.length - 1, Ny = ys.length - 1;
    const xc = new Float64Array(Nx), yc = new Float64Array(Ny);
    const dx = new Float64Array(Nx), dy = new Float64Array(Ny);
    for (let i = 0; i < Nx; i++) { dx[i] = xs[i + 1] - xs[i]; xc[i] = (xs[i] + xs[i + 1]) / 2; }
    for (let j = 0; j < Ny; j++) { dy[j] = ys[j + 1] - ys[j]; yc[j] = (ys[j] + ys[j + 1]) / 2; }
    const mat = new Uint8Array(Nx * Ny), eps = new Float64Array(Nx * Ny);
    const copper = [], groundCopper = [];
    const maskEps = g.mask ? g.mask.er : 1;
    for (let j = 0; j < Ny; j++) {
      const y = yc[j];
      for (let i = 0; i < Nx; i++) {
        const x = xc[i], ax = Math.abs(x), k = j * Nx + i;
        let m = 0, e = 1;
        if (y < h) { m = 1; e = g.er; }
        else if (y < h + t && (ax <= w / 2 || ax >= gx)) {
          m = 2; e = 0;
          (ax <= w / 2 ? copper : groundCopper).push(k);
        } else if (g.mask && y < yTopMaskCu &&
                   ((ax <= w / 2 || ax >= gx) ? y >= h + t : y < h + tm)) {
          m = 1; e = maskEps;   // over copper, or filling the slots
        }
        mat[k] = m; eps[k] = e;
      }
    }
    return { xs, ys, Nx, Ny, dx, dy, mat, eps, copper, groundCopper, topGround: false };
  }

  // Solve the finite-volume Laplace problem for the fixed conductor geometry.
  // `useEps` = false replaces every dielectric by air (for the L' relation).
  function solveCap(g, useEps, opts = {}) {
    const gr = g.type === 'stripline' ? striplineGrid(g)
      : g.type === 'cpwg' ? cpwgGrid(g) : microstripGrid(g);
    const { Nx, Ny, dx, dy, mat, eps, copper } = gr;
    const N = Nx * Ny;
    const isCu = new Uint8Array(N), isGnd = new Uint8Array(N);
    for (const k of copper) isCu[k] = 1;
    if (gr.groundCopper) for (const k of gr.groundCopper) { isCu[k] = 1; isGnd[k] = 1; }
    const e = new Float64Array(N);
    for (let k = 0; k < N; k++) e[k] = isCu[k] ? 1 : (useEps ? eps[k] : 1);

    // Face conductance per unit depth: harmonic mean weighted by each
    // half-cell distance, so unequal cell sizes across a dielectric interface
    // keep the flux continuous. A conductor face has zero resistance on the
    // metal side (E = 0 inside the metal).
    const efx = new Float64Array(N), efy = new Float64Array(N);
    for (let j = 0; j < Ny; j++) for (let i = 0; i < Nx; i++) {
      const k = j * Nx + i, kb = k + 1, kr = k + Nx;
      if (i < Nx - 1) {
        const a = (isCu[k] ? 0 : dx[i] / e[k]) + (isCu[kb] ? 0 : dx[i + 1] / e[kb]);
        efx[k] = a > 0 ? 2 / a : 0;
      } else efx[k] = 0;
      if (j < Ny - 1) {
        const a = (isCu[k] ? 0 : dy[j] / e[k]) + (isCu[kr] ? 0 : dy[j + 1] / e[kr]);
        efy[k] = a > 0 ? 2 / a : 0;
      } else efy[k] = 0;
    }

    // fixed potentials: copper 1 V, outer box 0 V (ground plane below y=0
    // is the Dirichlet face at the bottom of row 0)
    const V = new Float64Array(N);
    const fixed = new Uint8Array(N);
    for (let j = 0; j < Ny; j++) for (let i = 0; i < Nx; i++) {
      const k = j * Nx + i;
      if (isCu[k]) { fixed[k] = 1; V[k] = isGnd[k] ? 0 : 1; continue; }
      if (i === 0 || i === Nx - 1 || (!gr.topGround && j === Ny - 1)) { fixed[k] = 2; V[k] = 0; }
    }

    // assemble the free-node matrix: diag and the four face couplings
    const cL = new Float64Array(N), cR = new Float64Array(N), cD = new Float64Array(N), cU = new Float64Array(N);
    const diag = new Float64Array(N), b = new Float64Array(N), free = new Uint8Array(N);
    for (let j = 0; j < Ny; j++) for (let i = 0; i < Nx; i++) {
      const k = j * Nx + i;
      if (fixed[k]) continue;
      free[k] = 1;
      if (i > 0) { const c = efx[k - 1] * dy[j]; cL[k] = c; diag[k] += c; if (fixed[k - 1]) b[k] += c * V[k - 1]; }
      else { const c = e[k] * dy[j] / (dx[i] / 2); diag[k] += c; }
      if (i < Nx - 1) { const c = efx[k] * dy[j]; cR[k] = c; diag[k] += c; if (fixed[k + 1]) b[k] += c * V[k + 1]; }
      else { const c = e[k] * dy[j] / (dx[i] / 2); diag[k] += c; }
      if (j > 0) { const c = efy[k - Nx] * dx[i]; cD[k] = c; diag[k] += c; if (fixed[k - Nx]) b[k] += c * V[k - Nx]; }
      else { const c = e[k] * dx[i] / (dy[j] / 2); diag[k] += c; }
      if (j < Ny - 1) { const c = efy[k] * dx[i]; cU[k] = c; diag[k] += c; if (fixed[k + Nx]) b[k] += c * V[k + Nx]; }
      else { const c = e[k] * dx[i] / (dy[j] / 2); diag[k] += c; }
    }

    // Jacobi-preconditioned conjugate gradient on the free nodes
    const r = new Float64Array(N), z = new Float64Array(N), pD = new Float64Array(N), Ap = new Float64Array(N);
    let res0 = 0, rho = 0;
    for (let k = 0; k < N; k++) {
      if (!free[k]) continue;
      r[k] = b[k];   // V = 0 on the free nodes is the starting point
      z[k] = r[k] / diag[k];
      pD[k] = z[k];
      rho += r[k] * z[k];
      res0 += r[k] * r[k];
    }
    res0 = Math.sqrt(res0);
    const tol = opts.tol ?? 1e-9;
    let used = 0, lastErr = 1;
    for (let it = 0; it < (opts.maxIt ?? 4000); it++) {
      used = it + 1;
      let pAp = 0;
      for (let k = 0; k < N; k++) {
        if (!free[k]) continue;
        const v = diag[k] * pD[k] - (cL[k] ? cL[k] * pD[k - 1] : 0) - (cR[k] ? cR[k] * pD[k + 1] : 0) - (cD[k] ? cD[k] * pD[k - Nx] : 0) - (cU[k] ? cU[k] * pD[k + Nx] : 0);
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
      if (Math.sqrt(rn) <= tol * Math.max(1, res0)) { lastErr = Math.sqrt(rn); break; }
      const bt = rhoNew / rho;
      for (let k = 0; k < N; k++) if (free[k]) pD[k] = z[k] + bt * pD[k];
      rho = rhoNew;
      lastErr = Math.sqrt(rn);
    }

    // energy over the faces: W = 1/2 eps0 sum eps_face |E|^2 (face length);
    // C = 2W / V^2 at V = 1
    let W = 0;
    for (let j = 0; j < Ny; j++) for (let i = 0; i < Nx; i++) {
      const k = j * Nx + i;
      if (i < Nx - 1) {
        const dv = V[k + 1] - V[k];
        W += 0.5 * EPS0 * efx[k] * dv * dv * dy[j];
      }
      if (j < Ny - 1) {
        const dv = V[k + Nx] - V[k];
        W += 0.5 * EPS0 * efy[k] * dv * dv * dx[i];
      }
      if (j === 0) {
        const dv = V[k];   // the ground plane face
        W += 0.5 * EPS0 * e[k] * dv * dv / (dy[0] / 2) * dx[i];
      }
      if (gr.topGround && j === Ny - 1) {
        const dv = V[k];   // the upper ground plane face of a stripline
        W += 0.5 * EPS0 * e[k] * dv * dv / (dy[Ny - 1] / 2) * dx[i];
      }
    }
    return { C: 2 * W, err: lastErr, cells: N, iters: used };
  }

  // Public: single microstrip cross-section.
  // g: { w, h, t, er, mask?: { t, er } } (mm)
  function microstrip(g) {
    const C = solveCap(g, true).C;   // F/m (the mm grid is scaled out)
    const Cair = solveCap(g, false).C;
    const L = MU0 * EPS0 / Cair;
    const Z0 = Math.sqrt(L / C);
    const epsEff = C / Cair;
    const v = 1 / Math.sqrt(L * C);
    return { C, Cair, L, Z0, epsEff, delayPsMm: 1e12 / v / 1e3, v };
  }

  // Public: stripline cross-section between two ground planes.
  // g: { w, t, hBelow, hAbove, erBelow, erAbove } (mm)
  function stripline(g) {
    const gg = Object.assign({ type: 'stripline' }, g);
    const C = solveCap(gg, true).C;
    const Cair = solveCap(gg, false).C;
    const L = MU0 * EPS0 / Cair;
    const Z0 = Math.sqrt(L / C);
    const epsEff = C / Cair;
    const v = 1 / Math.sqrt(L * C);
    return { C, Cair, L, Z0, epsEff, delayPsMm: 1e12 / v / 1e3, v };
  }

  // Public: grounded coplanar waveguide cross-section.  g:
  // { w, gap, h, t, er, mask?: { t, er } } (mm)
  function cpwg(g) {
    const gg = Object.assign({ type: 'cpwg' }, g);
    const C = solveCap(gg, true).C;
    const Cair = solveCap(gg, false).C;
    const L = MU0 * EPS0 / Cair;
    const Z0 = Math.sqrt(L / C);
    const epsEff = C / Cair;
    const v = 1 / Math.sqrt(L * C);
    return { C, Cair, L, Z0, epsEff, delayPsMm: 1e12 / v / 1e3, v, type: 'cpwg' };
  }

  return { microstrip, stripline, cpwg, solveCap, microstripGrid, striplineGrid, cpwgGrid, EPS0, MU0, C0 };
});
