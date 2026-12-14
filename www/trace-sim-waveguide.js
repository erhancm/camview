/* CAMView — trace-sim-waveguide: waveguide / mode physics and wave views.
 *
 * Pure RF helpers plus canvas visualisations for the CAMView RF studio:
 *   - rectangular waveguide modes (TE_mn / TM_mn): cutoff, dispersion,
 *     wave impedance, phase/group velocity and cross-section field patterns
 *   - circular waveguide modes from the tabulated Bessel zeros
 *   - substrate integrated waveguide (SIW) cutoff from an equivalent width
 *   - dispersion curves, standing-wave / VSWR envelope sampling
 *   - dark-theme 3D waveguide, 2D wave profile and mode-field heatmap views
 *
 * Loaded as a classic script (window.TraceSimWaveguide) and via require() in
 * Node. The drawing routines accept a minimal stub canvas: no DOM or external
 * dependencies are required.
 *
 * Frequency convention: all frequency arguments are GHz unless an explicit
 * `freqUnit` / `unit` option says otherwise (values >= 1e5 are auto-detected
 * as Hz for convenience). Dimensions are mm, cutoffs are returned in GHz,
 * wavelengths in mm, velocities in m/s and wave impedance in ohms.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TraceSimWaveguide = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const C0 = 299792458;              // m/s
  const C_MM_NS = 299.792458;        // mm/ns == GHz*mm
  const ETA0 = 376.730313668;        // ohms, free-space impedance
  const MU0 = 4e-7 * Math.PI;
  const EPS0 = 8.8541878128e-12;
  const PI2 = Math.PI * 2;
  const DEG = Math.PI / 180;
  const GLOBAL = typeof globalThis !== 'undefined'
    ? globalThis
    : (typeof window !== 'undefined' ? window : {});

  // ---------- small math / unit helpers ----------
  const clamp = (v, lo, hi) => (v < lo ? lo : (v > hi ? hi : v));
  const finiteOr = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);

  function toGHz(v, opts) {
    const n = Number(v);
    if (!Number.isFinite(n)) return NaN;
    const unit = opts && (opts.freqUnit || opts.unit);
    if (unit) {
      const u = String(unit).toLowerCase();
      if (u === 'ghz') return n;
      if (u === 'mhz') return n / 1e3;
      if (u === 'khz') return n / 1e6;
      if (u === 'hz') return n / 1e9;
    }
    // Auto-detect obvious Hz values (GHz values in this studio stay < 1e5).
    if (Math.abs(n) >= 1e5) return n / 1e9;
    return n;
  }

  function pickFreq(opts) {
    opts = opts || {};
    let v;
    if (opts.fGHz != null) v = Number(opts.fGHz);
    else if (opts.freqGHz != null) v = Number(opts.freqGHz);
    else if (opts.f != null) v = toGHz(opts.f, opts);
    else if (opts.freq != null) v = toGHz(opts.freq, opts);
    else v = NaN;
    return Number.isFinite(v) ? v : NaN;
  }

  function toComplex(v) {
    if (v == null) return null;
    if (Array.isArray(v)) {
      const re = Number(v[0]), im = Number(v[1] || 0);
      return Number.isFinite(re) && Number.isFinite(im) ? { re, im } : null;
    }
    if (typeof v === 'number') return Number.isFinite(v) ? { re: v, im: 0 } : null;
    if (typeof v === 'object') {
      const re = Number(v.re != null ? v.re : (v.real != null ? v.real : 0));
      const im = Number(v.im != null ? v.im : (v.imag != null ? v.imag : 0));
      return Number.isFinite(re) && Number.isFinite(im) ? { re, im } : null;
    }
    return null;
  }

  function reflectionFromZl(zl, z0) {
    const z = toComplex(zl);
    const r0 = Number(z0) || 50;
    if (!z) return { re: 0, im: 0 };
    const numRe = z.re - r0, numIm = z.im;
    const denRe = z.re + r0, denIm = z.im;
    const den = denRe * denRe + denIm * denIm;
    if (!(den > 0)) return { re: 1, im: 0 }; // zl = -z0 (pathological)
    return {
      re: (numRe * denRe + numIm * denIm) / den,
      im: (numIm * denRe - numRe * denIm) / den
    };
  }

  function gammaInfo(g) {
    const re = g ? Number(g.re) || 0 : 0;
    const im = g ? Number(g.im) || 0 : 0;
    const mag = Math.hypot(re, im);
    const angleRad = Math.atan2(im, re);
    const vswr = mag >= 1 - 1e-12 ? Infinity : (1 + mag) / (1 - mag);
    const returnLossDb = mag > 1e-12 ? ((-20 * Math.log10(mag)) || 0) : Infinity;
    return {
      re, im, mag, angleRad, angleDeg: angleRad / DEG, vswr, returnLossDb
    };
  }

  /** Reflection coefficient of a load zl on a z0 line. */
  function reflectionCoefficient(zl, z0) {
    z0 = z0 == null ? 50 : Number(z0);
    const g = reflectionFromZl(zl, z0);
    return Object.assign(g, gammaInfo(g));
  }

  // ---------- propagation in a (possibly dielectric-filled) guide ----------
  function propagation(fcGHz, fGHz, er) {
    const erV = Number(er) > 0 ? Number(er) : 1;
    const sq = Math.sqrt(erV);
    const fc = Number(fcGHz);
    const f = Number(fGHz);
    const valid = Number.isFinite(f) && f > 0;
    const ratio = valid ? fc / f : Infinity;
    const under = !valid || ratio >= 1;
    const q2 = 1 - ratio * ratio;
    const q = q2 > 0 ? Math.sqrt(q2) : 0;
    const lambda0 = valid ? C_MM_NS / (f * sq) : Infinity;
    const lambdaG = q > 0 ? lambda0 / q : Infinity;
    const beta = q > 0 ? PI2 / lambdaG : 0;             // rad/mm
    const vpOverC = q > 0 ? 1 / (sq * q) : Infinity;
    const vgOverC = q > 0 ? q / sq : 0;
    const etaD = ETA0 / sq;
    const alpha = under && valid
      ? (PI2 * f * sq / C_MM_NS) * Math.sqrt(Math.max(0, ratio * ratio - 1))
      : 0;                                               // Np/mm
    return {
      q,
      lambda0Mm: lambda0,
      lambdaGMm: lambdaG,
      beta: beta,
      neff: sq * q,
      vp: vpOverC * C0,
      vg: vgOverC * C0,
      vpOverC,
      vgOverC,
      zTE: q > 0 ? etaD / q : Infinity,
      zTM: q > 0 ? etaD * q : 0,
      etaD,
      evanescent: under,
      alphaNpPerMm: alpha
    };
  }

  // ---------- rectangular waveguide modes ----------
  function rectCutoff(type, m, n, a, b, er) {
    const erV = Number(er) > 0 ? Number(er) : 1;
    const kc = Math.PI * Math.hypot(m / a, n / b); // rad/mm
    const fcGHz = (C_MM_NS * kc / PI2) / Math.sqrt(erV);
    return { fcGHz, kc, lambdaC_mm: kc > 0 ? PI2 / kc : Infinity };
  }

  function rectModeObject(type, m, n, a, b, fGHz, er, kind) {
    const erV = Number(er) > 0 ? Number(er) : 1;
    const cut = rectCutoff(type, m, n, a, b, erV);
    let f = Number(fGHz);
    if (!Number.isFinite(f) || f <= 0) f = cut.fcGHz * 1.5;
    const p = propagation(cut.fcGHz, f, erV);
    const label = type + String(m) + String(n);
    const mode = {
      kind: kind || 'rect',
      type, m, n, label,
      a, b, fGHz: f, er: erV,
      fcGHz: cut.fcGHz, fc: cut.fcGHz, fcHz: cut.fcGHz * 1e9,
      lambdaC_mm: cut.lambdaC_mm, lambdaC: cut.lambdaC_mm,
      kcRadPerMm: cut.kc, kc: cut.kc,
      lambda0_mm: p.lambda0Mm, lambda0: p.lambda0Mm,
      lambdaG_mm: p.lambdaGMm, lambdaG: p.lambdaGMm,
      betaRadPerMm: p.beta, beta: p.beta,
      Zwave: type === 'TE' ? p.zTE : p.zTM,
      zwave: type === 'TE' ? p.zTE : p.zTM,
      zTE: p.zTE, zTM: p.zTM,
      vp: p.vp, vg: p.vg,
      phaseVelocity: p.vp, groupVelocity: p.vg,
      vpOverC: p.vpOverC, vgOverC: p.vgOverC,
      neff: p.neff,
      evanescent: p.evanescent,
      alphaNpPerMm: p.alphaNpPerMm
    };
    mode.fieldPattern = function (nx, ny, zPhase) {
      return rectModeField(mode, a, b, nx, ny, zPhase);
    };
    mode.fieldGrid = mode.fieldPattern;
    mode.fieldAt = function (xMm, yMm, zPhase) {
      return rectFieldAt(mode, xMm, yMm, zPhase);
    };
    return mode;
  }

  function buildRectModes(a, b, er, fGHz, maxOrder, kind, includeTM) {
    const modes = [];
    const M = Math.max(1, Math.floor(maxOrder));
    for (let m = 0; m <= M; m++) {
      for (let n = 0; n <= M; n++) {
        if (m === 0 && n === 0) continue;
        modes.push(rectModeObject('TE', m, n, a, b, fGHz, er, kind));
      }
    }
    if (includeTM !== false) {
      for (let m = 1; m <= M; m++) {
        for (let n = 1; n <= M; n++) {
          modes.push(rectModeObject('TM', m, n, a, b, fGHz, er, kind));
        }
      }
    }
    modes.sort((p, q) => {
      if (p.fcGHz !== q.fcGHz) return p.fcGHz - q.fcGHz;
      if (p.type !== q.type) return p.type === 'TE' ? -1 : 1;
      if (p.m !== q.m) return p.m - q.m;
      return p.n - q.n;
    });
    return modes;
  }

  function attachDominant(modes, label) {
    let dom = null;
    for (let i = 0; i < modes.length; i++) {
      if (modes[i].label === label) { dom = modes[i]; break; }
    }
    try {
      Object.defineProperty(modes, 'dominant', { value: dom, enumerable: false, configurable: true });
    } catch (e) { /* ignore */ }
    return modes;
  }

  /**
   * All rectangular modes up to opts.maxOrder (default 3), sorted by cutoff.
   * opts: f/fGHz/freq, er, maxOrder, maxModes, includeTM.
   * Default f (when omitted) is 1.5 * fc(TE10).
   */
  function rectModes(a, b, opts) {
    opts = opts || {};
    a = Number(a); b = Number(b);
    if (!(a > 0) || !(b > 0)) throw new Error('rectModes: a and b must be > 0 mm');
    const er = Number(opts.er) > 0 ? Number(opts.er) : 1;
    const fc10 = rectCutoff('TE', 1, 0, a, b, er).fcGHz;
    let f = pickFreq(opts);
    if (!Number.isFinite(f)) f = fc10 * 1.5;
    const maxOrder = opts.maxOrder != null ? opts.maxOrder : 3;
    let modes = buildRectModes(a, b, er, f, maxOrder, 'rect', opts.includeTM);
    if (opts.maxModes > 0) modes = modes.slice(0, opts.maxModes);
    return attachDominant(modes, 'TE10');
  }

  /** Find a mode by label (e.g. 'TE10') in a mode list. */
  function findMode(modes, label) {
    if (!Array.isArray(modes)) return null;
    for (let i = 0; i < modes.length; i++) {
      if (modes[i] && modes[i].label === label) return modes[i];
    }
    return null;
  }

  function parseModeLabel(label) {
    if (label == null) return null;
    const s = String(label).trim().toUpperCase().replace(/[\s_-]+/g, '');
    const mt = /^(TE|TM)(\d)(\d)$/.exec(s);
    if (!mt) return null;
    return { type: mt[1], m: Number(mt[2]), n: Number(mt[3]) };
  }

  function resolveModeSpec(cfg, defType, defM, defN) {
    let type = defType || 'TE';
    let m = defM != null ? defM : 1;
    let n = defN != null ? defN : 0;
    if (cfg) {
      if (typeof cfg.mode === 'string') {
        const p = parseModeLabel(cfg.mode);
        if (p) { type = p.type; m = p.m; n = p.n; }
      } else if (cfg.mode && typeof cfg.mode === 'object') {
        if (cfg.mode.type) type = String(cfg.mode.type).toUpperCase();
        else {
          const p = parseModeLabel(cfg.mode.label);
          if (p) { type = p.type; m = p.m; n = p.n; }
        }
        if (cfg.mode.m != null) m = Number(cfg.mode.m);
        if (cfg.mode.n != null) n = Number(cfg.mode.n);
      }
      if (cfg.type != null) type = String(cfg.type).toUpperCase();
      if (cfg.m != null) m = Number(cfg.m);
      if (cfg.n != null) n = Number(cfg.n);
    }
    if (type !== 'TM') type = 'TE';
    if (!Number.isFinite(m)) m = 1;
    if (!Number.isFinite(n)) n = 0;
    return { type, m, n };
  }

  // ---------- rectangular mode field pattern ----------
  function rectFieldCore(mode, a, b) {
    const type = String(mode.type || 'TE').toUpperCase() === 'TM' ? 'TM' : 'TE';
    const m = Number(mode.m), n = Number(mode.n);
    const aV = Number(a), bV = Number(b);
    const er = Number(mode.er) > 0 ? Number(mode.er) : 1;
    const kc = Math.PI * Math.hypot(m / aV, n / bV); // rad/mm
    const kcM = kc * 1000;                          // rad/m
    const kc2 = kcM * kcM;
    const aM = aV / 1000, bM = bV / 1000;
    const cut = rectCutoff(type, m, n, aV, bV, er);
    const f0 = Number(mode.fGHz);
    const fGHz = Number.isFinite(f0) && f0 > 0 ? f0 : cut.fcGHz * 1.5;
    const omega = PI2 * fGHz * 1e9;
    const betaM = propagation(cut.fcGHz, fGHz, er).beta * 1000;
    const kx = m * Math.PI / aM;
    const ky = n * Math.PI / bM;
    const ce = omega * MU0 / kc2;
    const ceTM = omega * EPS0 * er / kc2;
    const ch = betaM / kc2;

    function rawAt(xMm, yMm) {
      const px = m * Math.PI * xMm / aV;
      const py = n * Math.PI * yMm / bV;
      const sx = Math.sin(px), cx = Math.cos(px);
      const sy = Math.sin(py), cy = Math.cos(py);
      if (type === 'TE') {
        return {
          Ex: -ce * ky * cx * sy,
          Ey: ce * kx * sx * cy,
          Ez: 0,
          Hx: -ch * kx * sx * cy,
          Hy: -ch * ky * cx * sy,
          Hz: cx * cy
        };
      }
      return {
        Ex: -ch * kx * cx * sy,
        Ey: -ch * ky * sx * cy,
        Ez: sx * sy,
        Hx: ceTM * ky * sx * cy,
        Hy: -ceTM * kx * cx * sy,
        Hz: 0
      };
    }
    return { type, m, n, a: aV, b: bV, er, fGHz, fcGHz: cut.fcGHz, rawAt };
  }

  function rectNorm(mode, core) {
    const key = [core.a, core.b, core.type, core.m, core.n, core.er, core.fGHz].join(',');
    if (mode && mode.__wgNorm && mode.__wgNorm.key === key) {
      return mode.__wgNorm;
    }
    const nx = 17, ny = 9;
    const raws = [];
    let maxE = 0, maxH = 0;
    for (let iy = 0; iy < ny; iy++) {
      const y = ny > 1 ? core.b * iy / (ny - 1) : core.b / 2;
      for (let ix = 0; ix < nx; ix++) {
        const x = nx > 1 ? core.a * ix / (nx - 1) : core.a / 2;
        const r = core.rawAt(x, y);
        raws.push(r);
        const em = Math.hypot(r.Ex, r.Ey, r.Ez);
        const hm = Math.hypot(r.Hx, r.Hy, r.Hz);
        if (em > maxE) maxE = em;
        if (hm > maxH) maxH = hm;
      }
    }
    if (!(maxE > 0)) maxE = 1;
    if (!(maxH > 0)) maxH = 1;
    const eS = 1 / maxE, hS = 1 / maxH;
    let maxMag = 0;
    for (let i = 0; i < raws.length; i++) {
      const r = raws[i];
      const mag = Math.hypot(r.Ex * eS, r.Ey * eS, r.Ez * eS, r.Hx * hS, r.Hy * hS, r.Hz * hS);
      if (mag > maxMag) maxMag = mag;
    }
    const fin = maxMag > 0 ? 1 / maxMag : 1;
    const rec = {
      key,
      eScale: eS * fin,
      hScale: hS * fin,
      maxMag
    };
    try { mode.__wgNorm = rec; } catch (e) { /* frozen mode object */ }
    return rec;
  }

  function normalizedPoint(raw, norm, type, zPhase) {
    const c = Math.cos(zPhase), s = Math.sin(zPhase);
    const ExP = raw.Ex * norm.eScale, EyP = raw.Ey * norm.eScale, EzP = raw.Ez * norm.eScale;
    const HxP = raw.Hx * norm.hScale, HyP = raw.Hy * norm.hScale, HzP = raw.Hz * norm.hScale;
    const mag = Math.hypot(ExP, EyP, EzP, HxP, HyP, HzP);
    return {
      Ex: ExP * c,
      Ey: EyP * c,
      Ez: type === 'TM' ? -EzP * s : 0,
      Hx: HxP * c,
      Hy: HyP * c,
      Hz: type === 'TE' ? -HzP * s : 0,
      mag
    };
  }

  /**
   * Cross-section field pattern of a rectangular mode on an nx*ny grid.
   * Rows are y (0..b), columns are x (0..a), index = iy * nx + ix.
   * Returns { Ex,Ey,Ez,Hx,Hy,Hz,mag, nx,ny, ... }.
   * E and H groups are each normalised to their own peak and then jointly
   * scaled so max(mag) == 1. At zPhase = 0 the transverse fields peak; the
   * longitudinal component (Hz for TE, Ez for TM) is in quadrature.
   */
  function rectModeField(mode, a, b, nx, ny, zPhase, opts) {
    if (!mode || typeof mode !== 'object') throw new Error('rectModeField: mode required');
    opts = opts || {};
    if (a == null) a = mode.a;
    if (b == null) b = mode.b;
    if (a == null || b == null) throw new Error('rectModeField: a and b required');
    nx = nx != null ? Math.max(1, Math.floor(nx)) : (opts.nx || 41);
    ny = ny != null ? Math.max(1, Math.floor(ny)) : (opts.ny || 21);
    zPhase = zPhase != null ? Number(zPhase) || 0 : 0;
    const core = rectFieldCore(mode, a, b);
    const norm = rectNorm(mode, core);
    const Ex = new Array(nx * ny), Ey = new Array(nx * ny), Ez = new Array(nx * ny);
    const Hx = new Array(nx * ny), Hy = new Array(nx * ny), Hz = new Array(nx * ny);
    const mag = new Array(nx * ny);
    let k = 0;
    for (let iy = 0; iy < ny; iy++) {
      const y = ny > 1 ? b * iy / (ny - 1) : b / 2;
      for (let ix = 0; ix < nx; ix++, k++) {
        const x = nx > 1 ? a * ix / (nx - 1) : a / 2;
        const pt = normalizedPoint(core.rawAt(x, y), norm, core.type, zPhase);
        Ex[k] = pt.Ex; Ey[k] = pt.Ey; Ez[k] = pt.Ez;
        Hx[k] = pt.Hx; Hy[k] = pt.Hy; Hz[k] = pt.Hz;
        mag[k] = pt.mag;
      }
    }
    return {
      Ex, Ey, Ez, Hx, Hy, Hz, mag,
      nx, ny, zPhase,
      a: core.a, b: core.b,
      label: mode.label || (core.type + core.m + core.n),
      type: core.type, m: core.m, n: core.n,
      fGHz: core.fGHz, fcGHz: core.fcGHz
    };
  }

  function rectFieldAt(mode, xMm, yMm, zPhase) {
    const a = mode.a, b = mode.b;
    if (a == null || b == null) throw new Error('rectFieldAt: mode needs a and b');
    const core = rectFieldCore(mode, a, b);
    const norm = rectNorm(mode, core);
    return normalizedPoint(core.rawAt(Number(xMm), Number(yMm)), norm, core.type, Number(zPhase) || 0);
  }

  // ---------- circular waveguide modes ----------
  // Tabulated zeros: TE -> nth zero of J'_m, TM -> nth zero of J_m.
  const CIRC_MODES = [
    { type: 'TE', m: 1, n: 1, p: 1.84118 },
    { type: 'TM', m: 0, n: 1, p: 2.40483 },
    { type: 'TE', m: 2, n: 1, p: 3.05424 },
    { type: 'TE', m: 0, n: 1, p: 3.83171 },
    { type: 'TM', m: 1, n: 1, p: 3.83171 },
    { type: 'TE', m: 3, n: 1, p: 4.20119 },
    { type: 'TM', m: 2, n: 1, p: 5.13562 },
    { type: 'TE', m: 4, n: 1, p: 5.31755 },
    { type: 'TE', m: 1, n: 2, p: 5.33144 },
    { type: 'TM', m: 0, n: 2, p: 5.52008 },
    { type: 'TM', m: 3, n: 1, p: 6.38016 },
    { type: 'TE', m: 5, n: 1, p: 6.41562 },
    { type: 'TE', m: 2, n: 2, p: 6.70613 },
    { type: 'TE', m: 0, n: 2, p: 7.01559 },
    { type: 'TM', m: 1, n: 2, p: 7.01559 },
    { type: 'TE', m: 6, n: 1, p: 7.50127 },
    { type: 'TM', m: 4, n: 1, p: 7.58834 },
    { type: 'TE', m: 3, n: 2, p: 8.01524 },
    { type: 'TM', m: 2, n: 2, p: 8.41724 },
    { type: 'TE', m: 1, n: 3, p: 8.53632 },
    { type: 'TM', m: 0, n: 3, p: 8.65373 }
  ];

  function circZero(type, m, n) {
    for (let i = 0; i < CIRC_MODES.length; i++) {
      const z = CIRC_MODES[i];
      if (z.type === type && z.m === m && z.n === n) return z.p;
    }
    return null;
  }

  function circModeObject(type, m, n, p, radius, fGHz, er) {
    const erV = Number(er) > 0 ? Number(er) : 1;
    const fcGHz = (C_MM_NS * p / (PI2 * radius)) / Math.sqrt(erV);
    let f = Number(fGHz);
    if (!Number.isFinite(f) || f <= 0) f = fcGHz * 1.5;
    const pr = propagation(fcGHz, f, erV);
    const label = type + String(m) + String(n);
    return {
      kind: 'circ', type, m, n, p, label,
      radius, fGHz: f, er: erV,
      fcGHz, fc: fcGHz, fcHz: fcGHz * 1e9,
      lambdaC_mm: PI2 * radius / p, lambdaC: PI2 * radius / p,
      kcRadPerMm: p / radius, kc: p / radius,
      lambda0_mm: pr.lambda0Mm, lambda0: pr.lambda0Mm,
      lambdaG_mm: pr.lambdaGMm, lambdaG: pr.lambdaGMm,
      betaRadPerMm: pr.beta, beta: pr.beta,
      Zwave: type === 'TE' ? pr.zTE : pr.zTM,
      zwave: type === 'TE' ? pr.zTE : pr.zTM,
      zTE: pr.zTE, zTM: pr.zTM,
      vp: pr.vp, vg: pr.vg,
      phaseVelocity: pr.vp, groupVelocity: pr.vg,
      vpOverC: pr.vpOverC, vgOverC: pr.vgOverC,
      neff: pr.neff,
      evanescent: pr.evanescent,
      alphaNpPerMm: pr.alphaNpPerMm
    };
  }

  /**
   * Circular waveguide modes from tabulated Bessel zeros, sorted by cutoff.
   * radius in mm. opts: f/fGHz/freq, er, maxOrder (default 3), maxModes.
   */
  function circModes(radius, opts) {
    opts = opts || {};
    radius = Number(radius);
    if (!(radius > 0)) throw new Error('circModes: radius must be > 0 mm');
    const er = Number(opts.er) > 0 ? Number(opts.er) : 1;
    const maxOrder = opts.maxOrder != null ? opts.maxOrder : 3;
    let f = pickFreq(opts);
    if (!Number.isFinite(f)) {
      f = (C_MM_NS * 1.84118 / (PI2 * radius)) / Math.sqrt(er) * 1.5;
    }
    const modes = [];
    for (let i = 0; i < CIRC_MODES.length; i++) {
      const c = CIRC_MODES[i];
      if (c.m > maxOrder || c.n > maxOrder) continue;
      modes.push(circModeObject(c.type, c.m, c.n, c.p, radius, f, er));
    }
    modes.sort((p, q) => {
      if (p.fcGHz !== q.fcGHz) return p.fcGHz - q.fcGHz;
      if (p.type !== q.type) return p.type === 'TE' ? -1 : 1;
      if (p.m !== q.m) return p.m - q.m;
      return p.n - q.n;
    });
    let out = modes;
    if (opts.maxModes > 0) out = modes.slice(0, opts.maxModes);
    return attachDominant(out, 'TE11');
  }

  // ---------- substrate integrated waveguide (SIW) ----------
  function siwGeometry(a, b, er, opts) {
    opts = opts || {};
    const aV = Number(a), bV = Number(b);
    if (!(aV > 0) || !(bV > 0)) throw new Error('substrateWaveguide: a and b must be > 0 mm');
    const erV = Number(er) > 0 ? Number(er) : 1;
    const viaDia = opts.viaDia != null ? Number(opts.viaDia) : 0.5;
    const viaPitch = opts.viaPitch != null ? Number(opts.viaPitch) : 1.0;
    let aEff;
    if (opts.effectiveWidth != null) aEff = Number(opts.effectiveWidth);
    else if (opts.aEff != null) aEff = Number(opts.aEff);
    else if (opts.siwCorrection === false) aEff = aV;
    else if (viaDia > 0 && viaPitch > 0) aEff = aV - viaDia * viaDia / (0.95 * viaPitch);
    else aEff = aV;
    if (!(aEff > 0)) aEff = aV;
    return { a: aV, b: bV, er: erV, viaDia, viaPitch, aEff };
  }

  /**
   * SIW: dielectric-filled guide of effective width
   *   a_eff = a - d^2 / (0.95 * p)
   * (Cassivi). opts.viaDia (0.5 mm) and opts.viaPitch (1.0 mm) default to a
   * typical via fence; pass opts.effectiveWidth to override, or viaDia: 0 to
   * disable the width correction.
   */
  function substrateWaveguide(a, b, er, opts) {
    opts = opts || {};
    const g = siwGeometry(a, b, er, opts);
    const fc10 = rectCutoff('TE', 1, 0, g.aEff, g.b, g.er).fcGHz;
    let f = pickFreq(opts);
    if (!Number.isFinite(f)) f = fc10 * 1.5;
    const maxOrder = opts.maxOrder != null ? opts.maxOrder : 3;
    const modes = attachDominant(
      buildRectModes(g.aEff, g.b, g.er, f, maxOrder, 'siw', opts.includeTM),
      'TE10'
    );
    const dom = modes.dominant;
    const siw = {
      kind: 'siw',
      a: g.a, b: g.b, er: g.er,
      viaDia: g.viaDia, viaPitch: g.viaPitch,
      aEff: g.aEff, effectiveWidth: g.aEff,
      aeff: g.aEff, a_eff: g.aEff, weff: g.aEff,
      fGHz: f,
      modes, mode: dom, dominant: dom,
      fcGHz: dom.fcGHz, fc: dom.fcGHz, fcHz: dom.fcGHz * 1e9,
      lambdaG_mm: dom.lambdaG_mm, lambdaG: dom.lambdaG_mm,
      Zwave: dom.Zwave, zwave: dom.Zwave,
      neff: dom.neff, betaRadPerMm: dom.betaRadPerMm,
      vp: dom.vp, vg: dom.vg,
      evanescent: dom.evanescent
    };
    siw.curve = function (freqs) {
      return waveguideCurve({
        kind: 'siw', a: g.a, b: g.b, er: g.er,
        viaDia: g.viaDia, viaPitch: g.viaPitch,
        effectiveWidth: g.aEff, freqs
      });
    };
    return siw;
  }

  // ---------- dispersion curves ----------
  /**
   * fc, lambdaG, Zwave, neff vs frequency for kind 'rect' | 'circ' | 'siw'.
   * cfg: {kind, a, b, er, radius, mode|type/m/n, freqs, effectiveWidth, ...}
   */
  function waveguideCurve(cfg, opts) {
    cfg = cfg || {};
    opts = opts || {};
    const kindRaw = String(cfg.kind || 'rect').toLowerCase();
    const isCirc = kindRaw === 'circ' || kindRaw === 'circular';
    const isSiw = kindRaw === 'siw' || kindRaw === 'substrate';
    const kind = isCirc ? 'circ' : (isSiw ? 'siw' : 'rect');
    const er = Number(cfg.er) > 0 ? Number(cfg.er) : 1;
    let fcGHz, radius, a, b, aEff, spec, p, label;

    if (isCirc) {
      radius = Number(cfg.radius != null ? cfg.radius : cfg.a);
      if (!(radius > 0)) radius = 10;
      spec = resolveModeSpec(cfg, 'TE', 1, 1);
      if (spec.type === 'TE' && spec.m === 1 && spec.n === 1 && cfg.m == null && cfg.n == null && cfg.mode == null) {
        spec = { type: 'TE', m: 1, n: 1 };
      }
      p = circZero(spec.type, spec.m, spec.n);
      if (p == null) throw new Error('waveguideCurve: unknown circular mode ' + spec.type + spec.m + spec.n);
      fcGHz = (C_MM_NS * p / (PI2 * radius)) / Math.sqrt(er);
      label = spec.type + String(spec.m) + String(spec.n);
    } else if (isSiw) {
      const g = siwGeometry(cfg.a, cfg.b, er, cfg);
      a = g.a; b = g.b; aEff = g.aEff;
      spec = resolveModeSpec(cfg, 'TE', 1, 0);
      fcGHz = rectCutoff(spec.type, spec.m, spec.n, aEff, b, er).fcGHz;
      label = spec.type + String(spec.m) + String(spec.n);
    } else {
      a = Number(cfg.a);
      b = cfg.b != null ? Number(cfg.b) : a / 2;
      if (!(a > 0) || !(b > 0)) throw new Error('waveguideCurve: a and b must be > 0 mm');
      spec = resolveModeSpec(cfg, 'TE', 1, 0);
      fcGHz = rectCutoff(spec.type, spec.m, spec.n, a, b, er).fcGHz;
      label = spec.type + String(spec.m) + String(spec.n);
    }

    let rawFreqs = cfg.freqs != null ? cfg.freqs
      : (cfg.freq != null ? cfg.freq
        : (cfg.freqGHz != null ? cfg.freqGHz : opts.freqs));
    if (rawFreqs == null) {
      const nPts = Math.max(5, Math.floor(cfg.nPoints || opts.nPoints || 51));
      const f0 = fcGHz * 0.5, f1 = fcGHz * 2.0;
      rawFreqs = [];
      for (let i = 0; i < nPts; i++) rawFreqs.push(f0 + (f1 - f0) * i / (nPts - 1));
    } else if (!Array.isArray(rawFreqs)) {
      rawFreqs = [rawFreqs];
    }
    const freqOpts = { freqUnit: cfg.freqUnit || opts.freqUnit, unit: cfg.unit || opts.unit };
    const freqs = rawFreqs.map(v => toGHz(v, freqOpts));

    const lambdaG = [], lambda0 = [], ZwaveArr = [], neffArr = [];
    const betaArr = [], alphaArr = [], vpArr = [], vgArr = [];
    const zTEArr = [], zTMArr = [], below = [];
    for (let i = 0; i < freqs.length; i++) {
      const pr = propagation(fcGHz, freqs[i], er);
      lambda0.push(pr.lambda0Mm);
      lambdaG.push(pr.lambdaGMm);
      const z = spec.type === 'TE' ? pr.zTE : pr.zTM;
      ZwaveArr.push(z);
      neffArr.push(pr.neff);
      betaArr.push(pr.beta);
      alphaArr.push(pr.alphaNpPerMm);
      vpArr.push(pr.vp);
      vgArr.push(pr.vg);
      zTEArr.push(pr.zTE);
      zTMArr.push(pr.zTM);
      below.push(pr.evanescent);
    }
    return {
      kind, mode: label, type: spec.type, m: spec.m, n: spec.n,
      fcGHz, fc: fcGHz, fcHz: fcGHz * 1e9,
      er, a, b, radius, aEff,
      freqs, freqsGHz: freqs,
      lambda0, lambda0_mm: lambda0,
      lambdaG, lambdaG_mm: lambdaG,
      Zwave: ZwaveArr, zwave: ZwaveArr,
      zTE: zTEArr, zTM: zTMArr,
      neff: neffArr,
      beta: betaArr, betaRadPerMm: betaArr,
      alpha: alphaArr, alphaNpPerMm: alphaArr,
      vp: vpArr, vg: vgArr,
      belowCutoff: below
    };
  }

  // ---------- standing wave / VSWR line ----------
  function linePositions(beta, theta, L, limit) {
    if (!(beta > 0) || !(L >= 0)) {
      return { vMaxMm: [], vMinMm: [], iMaxMm: [], iMinMm: [] };
    }
    const half = Math.PI / beta; // lambda/2 in mm
    const eps = 1e-9;
    const mod = (v, p) => {
      let r = v % p;
      if (r < 0) r += p;
      if (r < eps || r > p - eps) return 0;
      return r;
    };
    const firstMax = mod(theta / (2 * beta), half);
    const firstMin = mod((theta - Math.PI) / (2 * beta), half);
    const lm = limit > 0 ? limit : 500;
    const collect = first => {
      const out = [];
      for (let k = 0; k < lm; k++) {
        const z = first + k * half;
        if (z > L + 1e-7) break;
        out.push(z);
      }
      return out;
    };
    const vMax = collect(firstMax);
    const vMin = collect(firstMin);
    return {
      vMaxMm: vMax, vMinMm: vMin,
      iMaxMm: vMin.slice(), iMinMm: vMax.slice(),
      vMax, vMin,
      iMax: vMin.slice(), iMin: vMax.slice(),
      voltageMaxMm: vMax, voltageMinMm: vMin,
      currentMaxMm: vMin.slice(), currentMinMm: vMax
    };
  }

  /**
   * Standing-wave voltage/current envelope on a line of lengthMm.
   * data: { vswr | zl | gamma, z0, freqs, lengthMm, er, gammaAngleDeg }
   * zMm is distance from the load (0 at load, lengthMm at the generator).
   * Returns per-frequency samples plus gamma, SWR, return loss and positions
   * of voltage/current maxima and minima.
   */
  function standingWave(data, opts) {
    data = data || {};
    opts = opts || {};
    const z0 = finiteOr(data.z0 != null ? data.z0 : opts.z0, 50);
    const lengthMm = Math.max(0, finiteOr(
      data.lengthMm != null ? data.lengthMm : opts.lengthMm, 100));
    const er = Number(data.er != null ? data.er : opts.er) > 0
      ? Number(data.er != null ? data.er : opts.er) : 1;

    let gamma = null;
    if (data.gamma != null) gamma = toComplex(data.gamma);
    if (!gamma && data.zl != null) gamma = reflectionFromZl(data.zl, z0);
    if (!gamma && opts.zl != null) gamma = reflectionFromZl(opts.zl, z0);
    if (!gamma && data.gammaMag != null) {
      const gm = Math.max(0, Number(data.gammaMag) || 0);
      const ang = finiteOr(data.gammaAngleDeg != null ? data.gammaAngleDeg : opts.gammaAngleDeg, 0) * DEG;
      gamma = { re: gm * Math.cos(ang), im: gm * Math.sin(ang) };
    }
    if (!gamma && data.vswr != null) {
      const s = Number(data.vswr);
      const gm = s > 1 ? (s - 1) / (s + 1) : 0;
      const ang = finiteOr(data.gammaAngleDeg != null ? data.gammaAngleDeg : opts.gammaAngleDeg, 0) * DEG;
      gamma = { re: gm * Math.cos(ang), im: gm * Math.sin(ang) };
    }
    if (!gamma && (data.returnLossDb != null || data.returnLoss != null)) {
      const rl = Number(data.returnLossDb != null ? data.returnLossDb : data.returnLoss);
      const gm = Number.isFinite(rl) ? Math.pow(10, -Math.abs(rl) / 20) : 0;
      const ang = finiteOr(data.gammaAngleDeg != null ? data.gammaAngleDeg : opts.gammaAngleDeg, 0) * DEG;
      gamma = { re: gm * Math.cos(ang), im: gm * Math.sin(ang) };
    }
    if (!gamma) gamma = { re: 0, im: 0 };

    const gi = gammaInfo(gamma);
    let rawFreqs = data.freqs != null ? data.freqs
      : (data.freqGHz != null ? data.freqGHz
        : (data.freq != null ? data.freq
          : (opts.freqs != null ? opts.freqs
            : (opts.f != null ? opts.f : [1]))));
    if (!Array.isArray(rawFreqs)) rawFreqs = [rawFreqs];
    const freqOpts = {
      freqUnit: data.freqUnit || opts.freqUnit || data.unit,
      unit: data.freqUnit || opts.freqUnit || data.unit
    };
    const freqs = rawFreqs.map(v => toGHz(v, freqOpts));
    const nSamples = Math.max(2, Math.floor(
      opts.samples != null ? opts.samples
        : (typeof data.samples === 'number' ? data.samples : 256)));
    const phase = finiteOr(opts.phase != null ? opts.phase : data.phase, 0);
    const maxPositions = opts.maxPositions != null ? opts.maxPositions : 500;

    const samples = [];
    for (let fi = 0; fi < freqs.length; fi++) {
      const f = freqs[fi];
      const sq = Math.sqrt(er);
      const lambdaMm = f > 0 ? C_MM_NS / (f * sq) : Infinity;
      const beta = Number.isFinite(lambdaMm) && lambdaMm > 0 ? PI2 / lambdaMm : 0;
      const theta = gi.angleRad;
      const zMm = [], voltage = [], current = [], vEnv = [], iEnv = [];
      for (let i = 0; i < nSamples; i++) {
        const z = lengthMm * i / (nSamples - 1);
        zMm.push(z);
        const c2 = Math.cos(2 * beta * z), s2 = Math.sin(2 * beta * z);
        // Gamma(z) = Gamma_L * exp(-2j beta z)
        const gr = gamma.re * c2 + gamma.im * s2;
        const gim = gamma.im * c2 - gamma.re * s2;
        const v = Math.hypot(1 + gr, gim);
        const cur = Math.hypot(1 - gr, gim);
        vEnv.push(v);
        iEnv.push(cur);
        const denom = 1 + gi.mag;
        voltage.push(denom > 0 ? v / denom : v);
        current.push(denom > 0 ? cur / denom : cur);
      }
      const positions = linePositions(beta, theta, lengthMm, maxPositions);
      samples.push({
        freqGHz: f, fGHz: f, f,
        er, lambdaMm, lambda0Mm: lambdaMm, betaRadPerMm: beta,
        gamma: { re: gamma.re, im: gamma.im },
        gammaMag: gi.mag, gammaAngleRad: gi.angleRad, gammaAngleDeg: gi.angleDeg,
        vswr: gi.vswr, returnLossDb: gi.returnLossDb,
        lengthMm, phase,
        zMm, voltage, current, vEnv, iEnv,
        positions
      });
    }
    return {
      z0, zl: data.zl != null ? data.zl : null,
      lengthMm, er,
      gamma: { re: gamma.re, im: gamma.im },
      gammaMag: gi.mag, gammaAngleRad: gi.angleRad, gammaAngleDeg: gi.angleDeg,
      vswr: gi.vswr, swr: gi.vswr,
      returnLossDb: gi.returnLossDb, returnLoss: gi.returnLossDb,
      freqs, freqsGHz: freqs,
      samples,
      positions: samples.length ? samples[0].positions : linePositions(0, 0, lengthMm, maxPositions)
    };
  }

  // ============================================================
  // canvas helpers (dark theme, HiDPI aware, stub-safe)
  // ============================================================
  const COL = {
    bg: '#0e1116',
    panel: '#14141c',
    panel2: '#0f131a',
    text: '#e8e3d8',
    muted: '#8b93a7',
    grid: 'rgba(255,255,255,0.08)',
    axis: 'rgba(255,255,255,0.18)',
    gold: '#f0b429',
    cyan: '#4fd1c5',
    orange: '#ff8a4c',
    red: '#ff6b6b',
    blue: '#5a9bff',
    wall: '#2a3547'
  };

  function safeCtx(ctx) {
    if (!ctx) return null;
    if (typeof Proxy !== 'function') return ctx;
    return new Proxy(ctx, {
      get(target, prop) {
        if (prop === 'canvas') return target.canvas;
        let val;
        try { val = target[prop]; } catch (e) { val = undefined; }
        if (typeof val === 'function') {
          return function () { return val.apply(target, arguments); };
        }
        if (val === undefined) {
          if (prop === 'measureText') return function () { return { width: 0 }; };
          if (prop === 'createLinearGradient' || prop === 'createRadialGradient' || prop === 'createPattern') {
            return function () { return { addColorStop: function () {} }; };
          }
          if (prop === 'getImageData') {
            return function (x, y, w, h) {
              return { data: new Uint8ClampedArray(Math.max(1, (w | 0) * (h | 0) * 4)) };
            };
          }
          return function () {};
        }
        return val;
      },
      set(target, prop, value) { target[prop] = value; return true; }
    });
  }

  function begin(canvas, opts) {
    if (!canvas || typeof canvas.getContext !== 'function') return null;
    opts = opts || {};
    let raw;
    try { raw = canvas.getContext('2d'); } catch (e) { return null; }
    if (!raw) return null;
    const ctx = safeCtx(raw);
    const gdpr = Number(GLOBAL.devicePixelRatio);
    const dpr = opts.hidpi === false ? 1 : (Number.isFinite(gdpr) && gdpr > 0 ? gdpr : 1);
    let W, H;
    const stored = canvas.__tsWaveSize;
    if (!opts.width && !opts.height && stored && stored.dpr === dpr) {
      W = stored.W; H = stored.H;
    } else {
      const cw = Number(canvas.clientWidth) || 0;
      const ch = Number(canvas.clientHeight) || 0;
      W = opts.width ? Number(opts.width) : (cw > 0 ? cw : Math.max(1, Math.round((Number(canvas.width) || 800) / dpr)));
      H = opts.height ? Number(opts.height) : (ch > 0 ? ch : Math.max(1, Math.round((Number(canvas.height) || 600) / dpr)));
    }
    if (!(W > 0)) W = 800;
    if (!(H > 0)) H = 600;
    const bw = Math.max(1, Math.round(W * dpr));
    const bh = Math.max(1, Math.round(H * dpr));
    try {
      if (Number(canvas.width) !== bw) canvas.width = bw;
      if (Number(canvas.height) !== bh) canvas.height = bh;
      canvas.__tsWaveSize = { W, H, dpr };
    } catch (e) { /* read-only stub canvas */ }
    if (typeof ctx.setTransform === 'function') ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, W, H, dpr };
  }

  function txt(ctx, str, x, y, size, color, align, baseline, weight) {
    ctx.font = (weight || 'normal') + ' ' + size + 'px system-ui, -apple-system, "Segoe UI", sans-serif';
    ctx.fillStyle = color || COL.text;
    ctx.textAlign = align || 'left';
    ctx.textBaseline = baseline || 'alphabetic';
    ctx.fillText(String(str), x, y);
  }

  function line(ctx, x1, y1, x2, y2, color, width, alpha, dash) {
    ctx.globalAlpha = alpha == null ? 1 : alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = width == null ? 1 : width;
    if (dash && typeof ctx.setLineDash === 'function') ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    if (dash && typeof ctx.setLineDash === 'function') ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }

  function polyline(ctx, pts, color, width, alpha, close, dash) {
    if (!pts || pts.length < 2) return;
    ctx.globalAlpha = alpha == null ? 1 : alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = width == null ? 1 : width;
    if (dash && typeof ctx.setLineDash === 'function') ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    if (close) ctx.closePath();
    ctx.stroke();
    if (dash && typeof ctx.setLineDash === 'function') ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }

  function fillPoly(ctx, pts, color, alpha) {
    if (!pts || pts.length < 3) return;
    ctx.globalAlpha = alpha == null ? 1 : alpha;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  function arrow(ctx, x1, y1, x2, y2, color, width, alpha) {
    const dx = x2 - x1, dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    if (!(len > 0.6)) return;
    const a = alpha == null ? 1 : alpha;
    ctx.globalAlpha = a;
    ctx.strokeStyle = color;
    ctx.lineWidth = width == null ? 1 : width;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    const hs = Math.min(9, Math.max(2.5, len * 0.38));
    const ux = dx / len, uy = dy / len;
    const hx = x2 - ux * hs, hy = y2 - uy * hs;
    const px = -uy * hs * 0.55, py = ux * hs * 0.55;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(hx + px, hy + py);
    ctx.lineTo(hx - px, hy - py);
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  function linearGradient(ctx, x0, y0, x1, y1, stops, fallback) {
    if (typeof ctx.createLinearGradient === 'function') {
      try {
        const g = ctx.createLinearGradient(x0, y0, x1, y1);
        if (g && typeof g.addColorStop === 'function') {
          for (let i = 0; i < stops.length; i++) g.addColorStop(stops[i][0], stops[i][1]);
          return g;
        }
      } catch (e) { /* fall through */ }
    }
    return fallback;
  }

  // Precomputed LUTs for field heatmaps.
  function makeLut(stops, n) {
    const lut = new Array(n);
    const rgb = (c) => 'rgb(' + Math.round(c[0]) + ',' + Math.round(c[1]) + ',' + Math.round(c[2]) + ')';
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      let a = stops[0], b = stops[stops.length - 1];
      for (let k = 0; k < stops.length - 1; k++) {
        if (t >= stops[k][0] && t <= stops[k + 1][0]) { a = stops[k]; b = stops[k + 1]; break; }
      }
      const span = b[0] - a[0] || 1;
      const u = clamp((t - a[0]) / span, 0, 1);
      lut[i] = rgb([
        a[1][0] + (b[1][0] - a[1][0]) * u,
        a[1][1] + (b[1][1] - a[1][1]) * u,
        a[1][2] + (b[1][2] - a[1][2]) * u
      ]);
    }
    return lut;
  }

  const HEAT_LUT = makeLut([
    [0.00, [10, 13, 20]],
    [0.22, [19, 48, 75]],
    [0.48, [30, 126, 143]],
    [0.72, [239, 179, 41]],
    [1.00, [255, 244, 201]]
  ], 256);
  const DIV_LUT = makeLut([
    [0.00, [79, 209, 197]],
    [0.30, [28, 92, 122]],
    [0.50, [14, 17, 24]],
    [0.70, [146, 104, 32]],
    [1.00, [240, 180, 41]]
  ], 257);

  // ---------- 2D mode-field heatmap ----------
  /**
   * drawModeField(canvas, field, opts)
   * field: result of rectModeField (or {nx,ny,mag/…}), or a mode with
   * fieldPattern(). opts.component: 'mag' (default) or Ex,Ey,Ez,Hx,Hy,Hz.
   */
  function drawModeField(canvas, field, opts) {
    opts = opts || {};
    if (typeof field === 'object' && field && typeof field.fieldPattern === 'function' && !field.mag) {
      field = field.fieldPattern(opts.nx || 61, opts.ny || 41, opts.zPhase || 0);
    }
    const b = begin(canvas, opts);
    if (!b || !field || typeof field !== 'object') return;
    const ctx = b.ctx, W = b.W, H = b.H;
    ctx.fillStyle = COL.bg;
    ctx.fillRect(0, 0, W, H);

    const nx = Math.max(1, Math.floor(field.nx || opts.nx || 0)) || 1;
    const ny = Math.max(1, Math.floor(field.ny || opts.ny || 0)) || 1;
    const comp = opts.component || 'mag';
    let arr = field[comp];
    if (!arr && comp === 'mag') arr = field[opts.component] || field.mag;
    if (!Array.isArray(arr) && !ArrayBuffer.isView(arr)) {
      arr = field.mag;
      if (!arr) return;
    }
    const count = Math.min(arr.length, nx * ny);
    if (!count) return;

    let min = Infinity, max = -Infinity;
    for (let i = 0; i < count; i++) {
      const v = Number(arr[i]);
      if (!Number.isFinite(v)) continue;
      if (v < min) min = v;
      if (v > max) max = v;
    }
    if (!Number.isFinite(min) || !Number.isFinite(max)) return;
    const isMag = comp === 'mag' || (min >= 0 && Math.abs(min) < 1e-12);
    const maxAbs = Math.max(Math.abs(min), Math.abs(max), 1e-12);

    const small = W < 380 || H < 240;
    const m = clamp(Math.min(W, H) * 0.045, small ? 8 : 12, 24);
    const titleSize = small ? 12 : 15;
    const subSize = small ? 9 : 11;
    const title = opts.title || (
      (field.label ? field.label + ' · ' : '') +
      (comp === 'mag' ? 'field magnitude' : comp)
    );
    txt(ctx, title, m, m + titleSize, titleSize, COL.gold, 'left', 'alphabetic', 'bold');
    const sub = (field.fGHz ? field.fGHz.toFixed(3) + ' GHz' : '') +
      (field.a != null && field.b != null ? '  ·  ' + field.a.toFixed(2) + ' × ' + field.b.toFixed(2) + ' mm' : '');
    if (sub) txt(ctx, sub, m, m + titleSize + subSize + 4, subSize, COL.muted);

    const left = m + (small ? 22 : 34);
    const top = m + titleSize + (sub ? subSize : 0) + (small ? 16 : 22);
    const cbW = small ? 10 : 13;
    const right = W - m - cbW - (small ? 18 : 30);
    const bottom = H - m - (small ? 14 : 24);
    const pw = right - left, ph = bottom - top;
    if (!(pw > 8) || !(ph > 8)) return;

    // panel
    ctx.fillStyle = COL.panel2;
    ctx.fillRect(left, top, pw, ph);
    const cw = pw / nx, ch = ph / ny;
    // heatmap: row iy=0 is y=0 (bottom)
    for (let iy = 0; iy < ny; iy++) {
      const yTop = top + ph - (iy + 1) * ch;
      for (let ix = 0; ix < nx; ix++) {
        const idx = iy * nx + ix;
        if (idx >= count) continue;
        const v = Number(arr[idx]);
        if (!Number.isFinite(v)) continue;
        let color;
        if (isMag) {
          const t = clamp((v - Math.min(0, min)) / Math.max(max - Math.min(0, min), 1e-12), 0, 1);
          color = HEAT_LUT[Math.round(t * (HEAT_LUT.length - 1))];
        } else {
          const t = clamp((v / maxAbs + 1) / 2, 0, 1);
          color = DIV_LUT[Math.round(t * (DIV_LUT.length - 1))];
        }
        ctx.fillStyle = color;
        ctx.fillRect(left + ix * cw, yTop, cw + 0.6, ch + 0.6);
      }
    }
    // border
    ctx.strokeStyle = COL.axis;
    ctx.lineWidth = 1;
    ctx.strokeRect(left, top, pw, ph);

    // colorbar
    const cbx = left + pw + (small ? 6 : 10);
    const cbh = ph * 0.74;
    const cby = top;
    const bins = 64;
    for (let i = 0; i < bins; i++) {
      const t = i / (bins - 1); // 0 bottom, 1 top
      let color;
      if (isMag) color = HEAT_LUT[Math.round(t * (HEAT_LUT.length - 1))];
      else color = DIV_LUT[Math.round(t * (DIV_LUT.length - 1))];
      ctx.fillStyle = color;
      const yy = cby + cbh - (i + 1) * (cbh / bins);
      ctx.fillRect(cbx, yy, cbW, cbh / bins + 0.6);
    }
    ctx.strokeStyle = COL.axis;
    ctx.strokeRect(cbx, cby, cbW, cbh);
    if (!small) {
      if (isMag) {
        txt(ctx, max.toFixed(2), cbx + cbW + 4, cby + 4, 9, COL.muted, 'left', 'top');
        txt(ctx, Math.min(0, min).toFixed(2), cbx + cbW + 4, cby + cbh, 9, COL.muted, 'left', 'bottom');
      } else {
        txt(ctx, '+' + maxAbs.toFixed(2), cbx + cbW + 4, cby + 4, 9, COL.muted, 'left', 'top');
        txt(ctx, '-' + maxAbs.toFixed(2), cbx + cbW + 4, cby + cbh, 9, COL.muted, 'left', 'bottom');
      }
    }

    // axis ticks / labels
    if (!small) {
      txt(ctx, '0', left, bottom + 15, 9, COL.muted, 'center');
      txt(ctx, 'x (mm)', left + pw / 2, bottom + 15, 9, COL.muted, 'center');
      if (field.a != null) txt(ctx, String(field.a), right, bottom + 15, 9, COL.muted, 'center');
      txt(ctx, '0', left - 7, bottom, 9, COL.muted, 'right', 'bottom');
      txt(ctx, 'y', left - 7, top, 9, COL.muted, 'right', 'top');
      if (field.b != null) txt(ctx, String(field.b), left - 7, top, 9, COL.muted, 'right', 'top');
    }
  }

  // ---------- 2D wave profile / standing wave ----------
  function pickSampleSet(data, opts) {
    if (!data) return null;
    let s = data.samples;
    if (Array.isArray(s)) {
      if (s.length && s[0] && Array.isArray(s[0].zMm)) {
        const idx = opts.freqIndex != null ? opts.freqIndex : 0;
        return s[idx] || s[0];
      }
      return null;
    }
    if (s && Array.isArray(s.zMm)) return s;
    if (Array.isArray(data.zMm)) return data;
    return null;
  }

  /**
   * drawWaveProfile(canvas, data, opts)
   * data can be the result of standingWave() (uses its samples), a single
   * sample set ({zMm,vEnv,iEnv,freqGHz,…}), or standing-wave parameters
   * ({vswr|zl, z0, freqs, lengthMm}) which are sampled on the fly.
   * opts.phase animates the wave, opts.freqIndex selects a frequency.
   */
  function drawWaveProfile(canvas, data, opts) {
    data = data || {};
    opts = opts || {};
    const b = begin(canvas, opts);
    if (!b) return;
    const ctx = b.ctx, W = b.W, H = b.H;
    ctx.fillStyle = COL.bg;
    ctx.fillRect(0, 0, W, H);

    let ss = pickSampleSet(data, opts);
    if (!ss) {
      const sw = standingWave(data, opts);
      const idx = opts.freqIndex != null ? opts.freqIndex : 0;
      ss = sw.samples[idx] || sw.samples[0];
    }
    if (!ss || !ss.zMm || !ss.zMm.length) return;

    const M = ss.zMm.length;
    const L = Number(ss.lengthMm != null ? ss.lengthMm
      : (data.lengthMm != null ? data.lengthMm : ss.zMm[M - 1])) || 1;
    const g = Number.isFinite(Number(ss.gammaMag)) ? Number(ss.gammaMag)
      : (Number.isFinite(Number(data.gammaMag)) ? Number(data.gammaMag) : 0);
    const theta = Number.isFinite(Number(ss.gammaAngleRad)) ? Number(ss.gammaAngleRad) * DEG
      : Number(data.gammaAngleDeg || 0) * DEG;
    const beta = Number.isFinite(Number(ss.betaRadPerMm)) ? Number(ss.betaRadPerMm) : 0;
    const phase = Number.isFinite(Number(opts.phase)) ? Number(opts.phase)
      : (Number.isFinite(Number(data.phase)) ? Number(data.phase) : 0);
    const freqGHz = Number.isFinite(Number(ss.freqGHz)) ? Number(ss.freqGHz)
      : (Number.isFinite(Number(data.freqGHz)) ? Number(data.freqGHz) : 0);
    const vswr = Number.isFinite(Number(ss.vswr)) ? Number(ss.vswr)
      : (Number.isFinite(Number(data.vswr)) ? Number(data.vswr)
        : (g < 1 - 1e-12 ? (1 + g) / (1 - g) : Infinity));
    const rl = Number.isFinite(Number(ss.returnLossDb)) ? Number(ss.returnLossDb)
      : (Number.isFinite(Number(data.returnLossDb)) ? Number(data.returnLossDb)
        : (g > 1e-12 ? -20 * Math.log10(g) : Infinity));

    // Display x runs from source (0) to load (L): reverse the z-from-load samples.
    const N = M;
    const sArr = new Array(N), incArr = new Array(N), refArr = new Array(N);
    const totArr = new Array(N), envArr = new Array(N), curArr = new Array(N);
    const denom = 1 + g;
    for (let i = 0; i < N; i++) {
      const j = N - 1 - i;
      const z = Number(ss.zMm[j]) || 0;
      const s = clamp(L - z, 0, L);
      sArr[i] = s;
      const inc = Math.cos(phase - beta * s);
      const ref = g * Math.cos(phase + beta * s + theta - 2 * beta * L);
      incArr[i] = inc / denom;
      refArr[i] = ref / denom;
      totArr[i] = (inc + ref) / denom;
      if (ss.vEnv && ss.vEnv[j] != null) envArr[i] = ss.vEnv[j] / denom;
      else if (ss.voltage && ss.voltage[j] != null) envArr[i] = ss.voltage[j];
      else envArr[i] = Math.abs(totArr[i]);
      if (ss.iEnv && ss.iEnv[j] != null) curArr[i] = ss.iEnv[j] / denom;
      else if (ss.current && ss.current[j] != null) curArr[i] = ss.current[j];
      else curArr[i] = 1;
    }

    const small = W < 420 || H < 240;
    const m = clamp(Math.min(W, H) * 0.045, small ? 8 : 12, 24);
    const titleSize = small ? 12 : 15;
    const subSize = small ? 9 : 11;
    const title = opts.title || ('Standing wave' + (freqGHz ? ' · ' + freqGHz.toFixed(3) + ' GHz' : ''));
    txt(ctx, title, m, m + titleSize, titleSize, COL.gold, 'left', 'alphabetic', 'bold');
    const sub = 'VSWR ' + (Number.isFinite(vswr) ? vswr.toFixed(2) : '∞') +
      '  ·  |Γ| ' + g.toFixed(3) +
      '  ·  RL ' + (Number.isFinite(rl) ? rl.toFixed(2) + ' dB' : '∞ dB') +
      '  ·  L ' + L.toFixed(1) + ' mm';
    txt(ctx, sub, m, m + titleSize + subSize + 4, subSize, COL.muted);

    const showPanel = W >= 470 && H >= 250;
    const panelW = showPanel ? Math.min(144, Math.max(110, W * 0.17)) : 0;
    const left = m + (small ? 30 : 44);
    const top = m + titleSize + subSize + (small ? 16 : 24);
    const right = W - m - (showPanel ? panelW + 12 : 0);
    const bottom = H - m - (small ? 20 : 30);
    const pw = right - left, ph = bottom - top;
    if (!(pw > 10) || !(ph > 10)) return;

    ctx.fillStyle = COL.panel2;
    ctx.fillRect(left, top, pw, ph);
    ctx.strokeStyle = COL.axis;
    ctx.lineWidth = 1;
    ctx.strokeRect(left, top, pw, ph);

    const yc = top + ph / 2;
    const mapX = s => left + (L > 0 ? s / L : 0) * pw;
    const mapY = v => yc - clamp(v, -1, 1) * (ph * 0.46);

    // grid
    for (let k = -2; k <= 2; k++) {
      const v = k / 2;
      const yy = mapY(v);
      line(ctx, left, yy, right, yy, k === 0 ? COL.axis : COL.grid, 1, 1);
    }
    for (let k = 0; k <= 4; k++) {
      const xx = left + pw * k / 4;
      line(ctx, xx, top, xx, bottom, COL.grid, 1, 1);
    }
    // axis labels
    txt(ctx, '0', left, bottom + 15, 9, COL.muted, 'center');
    txt(ctx, 'position (mm)', left + pw / 2, bottom + 15, 9, COL.muted, 'center');
    txt(ctx, L.toFixed(0), right, bottom + 15, 9, COL.muted, 'center');
    if (!small) {
      txt(ctx, '+1', left - 6, mapY(1), 9, COL.muted, 'right', 'middle');
      txt(ctx, '0', left - 6, mapY(0), 9, COL.muted, 'right', 'middle');
      txt(ctx, '-1', left - 6, mapY(-1), 9, COL.muted, 'right', 'middle');
    }
    txt(ctx, 'load →', right - 2, top + 12, 9, COL.muted, 'right');

    // envelope band
    const envPtsTop = [], envPtsBot = [];
    for (let i = 0; i < N; i++) {
      envPtsTop.push([mapX(sArr[i]), mapY(envArr[i])]);
      envPtsBot.push([mapX(sArr[i]), mapY(-envArr[i])]);
    }
    if (envPtsTop.length > 1) {
      ctx.globalAlpha = 0.08;
      ctx.fillStyle = COL.gold;
      ctx.beginPath();
      ctx.moveTo(envPtsTop[0][0], envPtsTop[0][1]);
      for (let i = 1; i < N; i++) ctx.lineTo(envPtsTop[i][0], envPtsTop[i][1]);
      for (let i = N - 1; i >= 0; i--) ctx.lineTo(envPtsBot[i][0], envPtsBot[i][1]);
      ctx.closePath();
      ctx.fill();
      ctx.globalAlpha = 1;
      polyline(ctx, envPtsTop, COL.text, 1, 0.5, false, [4, 4]);
      polyline(ctx, envPtsBot, COL.text, 1, 0.5, false, [4, 4]);
    }

    // wave traces
    const incPts = [], refPts = [], totPts = [], curPts = [];
    for (let i = 0; i < N; i++) {
      const x = mapX(sArr[i]);
      incPts.push([x, mapY(incArr[i])]);
      refPts.push([x, mapY(refArr[i])]);
      totPts.push([x, mapY(totArr[i])]);
      curPts.push([x, mapY(curArr[i])]);
    }
    polyline(ctx, incPts, COL.cyan, 1.3, 0.75, false, [5, 4]);
    if (g > 1e-6) polyline(ctx, refPts, COL.orange, 1.3, 0.85, false, [5, 4]);
    if (opts.showCurrent) polyline(ctx, curPts, COL.cyan, 1, 0.35, false, [2, 3]);
    polyline(ctx, totPts, COL.gold, 2.2, 1, false);

    // legend (inside plot, top-left)
    const lx = left + 10, ly = top + 14;
    const leg = [['V total', COL.gold], ['incident', COL.cyan], ['reflected', COL.orange], ['envelope', COL.text]];
    for (let i = 0; i < leg.length; i++) {
      const yy = ly + i * 13;
      line(ctx, lx, yy, lx + 14, yy, leg[i][1], 1.5, 0.9, i === 0 || i === 3 ? null : [4, 3]);
      txt(ctx, leg[i][0], lx + 19, yy + 3, 9, COL.muted);
    }

    // reflection coefficient gauge
    if (showPanel) {
      const px = W - m - panelW;
      const py = top;
      const pH = Math.min(ph, 190);
      ctx.fillStyle = COL.panel;
      ctx.fillRect(px, py, panelW, pH);
      ctx.strokeStyle = COL.axis;
      ctx.strokeRect(px, py, panelW, pH);
      txt(ctx, 'Reflection', px + 10, py + 16, 11, COL.text, 'left', 'alphabetic', 'bold');
      // polar dial
      const rr = Math.min(36, (panelW - 34) / 2);
      const cx0 = px + panelW / 2, cy0 = py + 34 + rr;
      ctx.strokeStyle = COL.grid;
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(cx0, cy0, rr, 0, PI2); ctx.stroke();
      line(ctx, cx0 - rr, cy0, cx0 + rr, cy0, COL.grid, 1, 1);
      line(ctx, cx0, cy0 - rr, cx0, cy0 + rr, COL.grid, 1, 1);
      const gx = cx0 + Math.cos(theta) * rr * clamp(g, 0, 1);
      const gy = cy0 - Math.sin(theta) * rr * clamp(g, 0, 1);
      line(ctx, cx0, cy0, gx, gy, COL.gold, 2, 1);
      ctx.fillStyle = COL.gold;
      ctx.beginPath(); ctx.arc(gx, gy, 3, 0, PI2); ctx.fill();
      txt(ctx, 'Γ', cx0 + 4, cy0 - rr - 3, 9, COL.muted, 'left', 'bottom');
      // magnitude bar
      const barX = px + 10, barY = cy0 + rr + 16, barW = panelW - 20;
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.fillRect(barX, barY, barW, 7);
      ctx.fillStyle = COL.gold;
      ctx.fillRect(barX, barY, barW * clamp(g, 0, 1), 7);
      ctx.strokeStyle = COL.axis;
      ctx.strokeRect(barX, barY, barW, 7);
      txt(ctx, '|Γ| = ' + g.toFixed(3), px + 10, barY + 23, 10, COL.text);
      txt(ctx, 'SWR = ' + (Number.isFinite(vswr) ? vswr.toFixed(2) : '∞'), px + 10, barY + 37, 10, COL.text);
      txt(ctx, 'RL = ' + (Number.isFinite(rl) ? rl.toFixed(2) + ' dB' : '∞'), px + 10, barY + 51, 10, COL.text);
      txt(ctx, '∠Γ = ' + (theta / DEG).toFixed(1) + '°', px + 10, barY + 65, 10, COL.muted);
    } else {
      txt(ctx, '|Γ| ' + g.toFixed(2) + '  SWR ' + (Number.isFinite(vswr) ? vswr.toFixed(1) : '∞') +
        '  RL ' + (Number.isFinite(rl) ? rl.toFixed(1) : '∞') + ' dB',
      right - 8, top + 12, 9, COL.muted, 'right');
    }
  }

  // ---------- 3D waveguide view ----------
  function makeProjector(a, b, L, W, H, opts) {
    const yaw = opts.yaw != null ? Number(opts.yaw) : -0.58;
    const pitch = opts.pitch != null ? Number(opts.pitch) : 0.32;
    const span = Math.hypot(a, b, L) || 1;
    const zoom = opts.zoom != null ? Number(opts.zoom) : 1;
    const fit = Math.min(W * 0.68, H * 0.62) * zoom;
    const scale = fit / span;
    const camDist = 3.6 * span;
    const cx = W / 2, cy = H * 0.55;
    const cyaw = Math.cos(yaw), syaw = Math.sin(yaw);
    const cpit = Math.cos(pitch), spit = Math.sin(pitch);
    return function project(x, y, z) {
      const X = x - a / 2, Y = y - b / 2, Z = z - L / 2;
      const x1 = X * cyaw + Z * syaw;
      const z1 = -X * syaw + Z * cyaw;
      const y2 = Y * cpit - z1 * spit;
      const z2 = Y * spit + z1 * cpit;
      const persp = camDist / (camDist + z2);
      return {
        x: cx + x1 * scale * persp,
        y: cy - y2 * scale * persp,
        z: z2,
        scale: scale * persp
      };
    };
  }

  /**
   * drawWaveguide3D(canvas, {a,b,lengthMm,fGHz,mode,phase,er}, opts)
   * Perspective rectangular waveguide with a mode-field far face, E-field
   * arrows, and travelling phase-front rings. `phase` is a deterministic
   * animation phase in radians.
   */
  function drawWaveguide3D(canvas, data, opts) {
    data = data || {};
    opts = opts || {};
    const b = begin(canvas, opts);
    if (!b) return;
    const ctx = b.ctx, W = b.W, H = b.H;
    ctx.fillStyle = COL.bg;
    ctx.fillRect(0, 0, W, H);

    const a = Math.max(0.1, finiteOr(data.a != null ? data.a : opts.a, 22.86));
    const bg = Math.max(0.1, finiteOr(data.b != null ? data.b : opts.b, 10.16));
    const L = Math.max(0.1, finiteOr(
      data.lengthMm != null ? data.lengthMm : (data.length != null ? data.length : opts.lengthMm), 60));
    const er = Number(data.er) > 0 ? Number(data.er) : 1;
    let fGHz = data.fGHz != null ? toGHz(data.fGHz, data)
      : (data.f != null ? toGHz(data.f, data)
        : (opts.fGHz != null ? Number(opts.fGHz) : 10));
    if (!Number.isFinite(fGHz) || fGHz <= 0) fGHz = 10;
    const phase = finiteOr(data.phase != null ? data.phase : opts.phase, 0);
    const spec = resolveModeSpec(data, 'TE', 1, 0);
    const mode = rectModeObject(spec.type, spec.m, spec.n, a, bg, fGHz, er, 'rect');
    const fc = mode.fcGHz, lambdaG = mode.lambdaG_mm, beta = mode.betaRadPerMm;

    const project = makeProjector(a, bg, L, W, H, opts);
    const P = (x, y, z) => project(x, y, z);

    // background glow
    const glow = linearGradient(ctx, 0, 0, 0, H,
      [[0, '#10151d'], [0.55, '#0e1116'], [1, '#0a0d12']], COL.bg);
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);

    const pat = rectModeField(mode, a, bg, 25, 13, 0);

    // far face (z = L): fill then mode-field heatmap
    const far = [P(0, 0, L), P(a, 0, L), P(a, bg, L), P(0, bg, L)];
    fillPoly(ctx, far, '#0c121a', 1);
    const fnx = pat.nx, fny = pat.ny;
    for (let iy = 0; iy < fny - 1; iy++) {
      const y0 = bg * iy / (fny - 1), y1 = bg * (iy + 1) / (fny - 1);
      for (let ix = 0; ix < fnx - 1; ix++) {
        const x0 = a * ix / (fnx - 1), x1 = a * (ix + 1) / (fnx - 1);
        const v = pat.mag[iy * fnx + ix];
        if (!(v > 0.02)) continue;
        const col = HEAT_LUT[Math.round(clamp(v, 0, 1) * (HEAT_LUT.length - 1))];
        fillPoly(ctx, [P(x0, y0, L), P(x1, y0, L), P(x1, y1, L), P(x0, y1, L)], col, 0.72);
      }
    }
    // faint far face re-tint to sit back in depth
    fillPoly(ctx, far, '#0b1118', 0.25);

    // side walls (semi-transparent, so the interior stays readable)
    fillPoly(ctx, [P(0, bg, 0), P(a, bg, 0), P(a, bg, L), P(0, bg, L)], COL.wall, 0.28); // top
    fillPoly(ctx, [P(a, 0, 0), P(a, bg, 0), P(a, bg, L), P(a, 0, L)], COL.wall, 0.22);  // right
    fillPoly(ctx, [P(0, 0, 0), P(0, bg, 0), P(0, bg, L), P(0, 0, L)], '#1b2433', 0.16);  // left
    fillPoly(ctx, [P(0, 0, 0), P(a, 0, 0), P(a, 0, L), P(0, 0, L)], '#1b2433', 0.20);     // bottom

    // travelling phase-front rings inside the guide
    if (beta > 0) {
      const drawFronts = (offset, color, aFill, aStroke) => {
        const nMin = Math.ceil((phase - offset - beta * L) / PI2);
        const nMax = Math.floor((phase - offset) / PI2);
        const total = nMax - nMin + 1;
        const step = total > 40 ? Math.ceil(total / 40) : 1;
        for (let n = nMin; n <= nMax; n += step) {
          const z = (phase - offset - PI2 * n) / beta;
          if (z < 0 || z > L) continue;
          const ring = [P(0, 0, z), P(a, 0, z), P(a, bg, z), P(0, bg, z)];
          fillPoly(ctx, ring, color, aFill);
          polyline(ctx, ring, color, 1, aStroke, true);
        }
      };
      drawFronts(0, COL.gold, 0.055, 0.42);
      drawFronts(Math.PI, COL.cyan, 0.025, 0.22);
    }

    // E-field arrows: stations along z, sample the mode pattern on x/y
    const nStations = opts.stations != null ? Math.max(1, Math.floor(opts.stations))
      : (Math.hypot(a, bg) < 16 ? 6 : 5);
    const nAx = Math.min(11, opts.arrowsX != null ? Math.max(3, Math.floor(opts.arrowsX)) : 9);
    const nAy = spec.n === 0 ? 3 : Math.min(7, opts.arrowsY != null ? Math.max(2, Math.floor(opts.arrowsY)) : 5);
    const arrowScale = Math.min(a, bg) * 0.66;
    for (let s = 0; s < nStations; s++) {
      const z = L * (s + 0.5) / nStations;
      const phi = phase - beta * z;
      const cs = Math.cos(phi);
      if (Math.abs(cs) < 0.04) continue;
      const color = cs >= 0 ? COL.gold : COL.cyan;
      for (let iy = 0; iy < nAy; iy++) {
        const y = bg * (iy + 0.5) / nAy;
        const fy = y / bg * (fny - 1);
        const iy0 = clamp(Math.floor(fy), 0, fny - 2);
        const wy = fy - iy0;
        for (let ix = 0; ix < nAx; ix++) {
          const x = a * (ix + 0.5) / nAx;
          const fx = x / a * (fnx - 1);
          const ix0 = clamp(Math.floor(fx), 0, fnx - 2);
          const wx = fx - ix0;
          // bilinear sample of the peak (zPhase=0) transverse field
          const i00 = iy0 * fnx + ix0, i10 = i00 + 1;
          const i01 = i00 + fnx, i11 = i01 + 1;
          const ex = (pat.Ex[i00] * (1 - wx) + pat.Ex[i10] * wx) * (1 - wy) +
                     (pat.Ex[i01] * (1 - wx) + pat.Ex[i11] * wx) * wy;
          const ey = (pat.Ey[i00] * (1 - wx) + pat.Ey[i10] * wx) * (1 - wy) +
                     (pat.Ey[i01] * (1 - wx) + pat.Ey[i11] * wx) * wy;
          const exI = ex * cs, eyI = ey * cs;
          const amp = Math.hypot(exI, eyI);
          if (amp < 0.035) continue;
          const dx = exI * arrowScale, dy = eyI * arrowScale;
          const p0 = P(x, y, z);
          const p1 = P(x + dx, y + dy, z);
          arrow(ctx, p0.x, p0.y, p1.x, p1.y, color,
            clamp(1 + amp * 1.8, 1, 2.3), clamp(0.22 + amp * 1.0, 0.2, 0.95));
        }
      }
    }

    // wireframe edges
    const edges = [
      [[0, 0, 0], [a, 0, 0]], [[a, 0, 0], [a, bg, 0]], [[a, bg, 0], [0, bg, 0]], [[0, bg, 0], [0, 0, 0]],
      [[0, 0, L], [a, 0, L]], [[a, 0, L], [a, bg, L]], [[a, bg, L], [0, bg, L]], [[0, bg, L], [0, 0, L]],
      [[0, 0, 0], [0, 0, L]], [[a, 0, 0], [a, 0, L]],
      [[a, bg, 0], [a, bg, L]], [[0, bg, 0], [0, bg, L]]
    ];
    for (let i = 0; i < edges.length; i++) {
      const p0 = P(edges[i][0][0], edges[i][0][1], edges[i][0][2]);
      const p1 = P(edges[i][1][0], edges[i][1][1], edges[i][1][2]);
      line(ctx, p0.x, p0.y, p1.x, p1.y, i < 8 ? COL.wall : '#1f2a3a', i < 8 ? 1.2 : 1, i < 8 ? 0.9 : 0.7);
    }
    // highlight the near aperture
    const near = [P(0, 0, 0), P(a, 0, 0), P(a, bg, 0), P(0, bg, 0)];
    polyline(ctx, near, COL.gold, 1.5, 0.7, true);

    // header
    const titleSize = W < 420 ? 13 : 15;
    txt(ctx, (opts.title || (spec.type + spec.m + spec.n + ' waveguide')), 16, 12 + titleSize,
      titleSize, COL.gold, 'left', 'alphabetic', 'bold');
    const sub = 'a ' + a.toFixed(2) + '  b ' + bg.toFixed(2) + ' mm  ·  L ' + L.toFixed(1) +
      ' mm  ·  f ' + fGHz.toFixed(3) + ' GHz  ·  fc ' + fc.toFixed(3) + ' GHz';
    txt(ctx, sub, 16, 12 + titleSize + 16, 11, COL.muted);
    const sub2 = mode.evanescent
      ? 'below cutoff (evanescent)'
      : ('λg ' + (Number.isFinite(lambdaG) ? lambdaG.toFixed(2) : '∞') + ' mm  ·  Z ' +
        (Number.isFinite(mode.Zwave) ? mode.Zwave.toFixed(1) : '∞') + ' Ω  ·  ' + mode.type + ' mode');
    txt(ctx, sub2, 16, 12 + titleSize + 31, 10, COL.muted);
  }

  // ---------- animation helper ----------
  /**
   * animateWaveguide(canvas, opts) -> stop()
   * Drives drawWaveguide3D (or drawWaveProfile with opts.view === 'profile')
   * with a phase that advances at opts.speed radians/second. Without
   * requestAnimationFrame (Node) it draws one frame and returns a no-op stop.
   */
  function animateWaveguide(canvas, opts) {
    opts = opts || {};
    let phase = finiteOr(opts.phase, 0);
    const speed = finiteOr(opts.speed, 2.0);
    const raf = typeof GLOBAL.requestAnimationFrame === 'function'
      ? GLOBAL.requestAnimationFrame.bind(GLOBAL) : null;
    const caf = typeof GLOBAL.cancelAnimationFrame === 'function'
      ? GLOBAL.cancelAnimationFrame.bind(GLOBAL) : null;
    const now = (typeof GLOBAL.performance !== 'undefined' && GLOBAL.performance && typeof GLOBAL.performance.now === 'function')
      ? () => GLOBAL.performance.now() : () => Date.now();

    function render(p) {
      const drawOpts = Object.assign({}, opts, { phase: p });
      if (opts.view === 'profile') drawWaveProfile(canvas, opts, drawOpts);
      else drawWaveguide3D(canvas, Object.assign({}, opts, { phase: p }), drawOpts);
    }

    let stopped = false, id = null, last = now();
    function stop() {
      stopped = true;
      if (id != null && caf) caf(id);
      id = null;
    }
    stop.stop = stop;
    stop.cancel = stop;
    if (!raf) {
      render(phase);
      return stop;
    }
    function step(ts) {
      if (stopped) return;
      const t = typeof ts === 'number' ? ts : now();
      const dt = clamp((t - last) / 1000, 0, 0.1);
      last = t;
      if (!opts.paused) phase += speed * dt;
      render(phase);
      id = raf(step);
    }
    id = raf(step);
    return stop;
  }

  return {
    rectModes,
    rectModeField,
    circModes,
    substrateWaveguide,
    waveguideCurve,
    standingWave,
    drawWaveguide3D,
    drawWaveProfile,
    drawModeField,
    animateWaveguide,
    findMode,
    parseModeLabel,
    reflectionCoefficient
  };
});
