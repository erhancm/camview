/* CAMView — rf-calc-field: cross-section field view for the RF calculator.
 *
 * Wraps the existing SimVizFields finite-difference 2D solver for a
 * microstrip or grounded coplanar waveguide (CPWG) cross-section at the
 * calculator's W / h / er / f0, then derives display helpers: log-scaled
 * field shading, strip and ground return surface-current profiles (thin-strip
 * edge singularities and the ground-plane spread), and a compact caption.
 * Pure; no DOM. Classic script (window.RfCalcField) and require() in Node.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./sim-viz-fields.js'), require('./rf-calc-microstrip.js'));
  } else {
    root.RfCalcField = factory(root.SimVizFields, root.RfCalcMicrostrip);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (SF, MS) {
  'use strict';

  const C0_MM_GHZ = 299.792458;
  const TYPES = ['microstrip', 'cpwg', 'covered-microstrip', 'stripline'];
  const FIELD_GAIN = 9;
  const STOPS = [
    [0.00, [8, 24, 68]],
    [0.25, [0, 176, 214]],
    [0.50, [46, 214, 122]],
    [0.75, [255, 210, 63]],
    [1.00, [255, 59, 48]],
  ];

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function num(v) { return Number(v); }

  function normalizeType(value) {
    const s = String(value == null ? '' : value).trim().toLowerCase();
    if (s === 'cpwg' || s === 'grounded-cpw' || s === 'grounded-cpw' || s === 'gcpw' || s === 'cpw-g') return 'cpwg';
    if (s === 'microstrip' || s === 'ms' || s === 'microstrip-line') return 'microstrip';
    if (s === 'covered-microstrip' || s === 'covered' || s === 'coated-microstrip' || s === 'coated' || s === 'embedded-microstrip') return 'covered-microstrip';
    if (s === 'stripline' || s === 'inner-stripline' || s === 'sl') return 'stripline';
    return '';
  }

  function buildGeometry(opts) {
    const o = opts || {};
    const type = normalizeType(o.lineType || o.type || 'microstrip');
    if (!type) throw new Error('Line type must be microstrip, cpwg, covered-microstrip or stripline.');
    const w = num(o.widthMm), h = num(o.hMm), er = num(o.er), f0 = num(o.f0GHz);
    if (!(w > 0)) throw new Error('Trace width must be greater than zero.');
    if (!(h > 0)) throw new Error('Substrate height must be greater than zero.');
    if (!(er >= 1)) throw new Error('Relative permittivity must be at least 1.');
    if (!(f0 > 0)) throw new Error('Frequency must be greater than zero.');
    const t = o.thicknessMm == null ? 0.035 : num(o.thicknessMm);
    if (!(t > 0)) throw new Error('Copper thickness must be greater than zero.');
    const gap = o.gapMm == null ? 0.2 : num(o.gapMm);
    const gw = o.gwMm == null ? 1.2 : num(o.gwMm);
    if (type === 'cpwg') {
      if (!(gap > 0)) throw new Error('CPWG gap must be greater than zero.');
      if (!(gw > 0)) throw new Error('CPWG ground width must be greater than zero.');
    }
    if (!SF || !SF.buildSection || !SF.solveSection) {
      throw new Error('Field solver module not loaded.');
    }
    const hAbove = o.hAboveMm == null ? Math.max(3 * h, 0.5) : num(o.hAboveMm);
    if (!(hAbove > 0)) throw new Error('Air height above the trace must be greater than zero.');
    if (type === 'stripline') {
      let hTop = h / 2, hBot = h / 2, H = h;
      if (o.hAboveMm != null || o.hBelowMm != null) {
        hTop = num(o.hAboveMm); hBot = num(o.hBelowMm);
        if (!(hTop > 0) || !(hBot > 0)) throw new Error('Stripline heights above and below must be greater than zero.');
        H = hTop + hBot;
      }
      const erAbove = o.erAbove == null ? er : num(o.erAbove);
      const erBelow = o.erBelow == null ? er : num(o.erBelow);
      if (!(erAbove >= 1) || !(erBelow >= 1)) throw new Error('Relative permittivity must be at least 1.');
      const asym = Math.abs(hTop - hBot) > 1e-9;
      const params = { w: w, h: H, er: er, t: t, gap: gap, gw: gw, hAbove: hTop, hBelow: hBot, erAbove: erAbove, erBelow: erBelow };
      const geom = SF.buildSection(asym ? 'asymmetric-stripline' : 'stripline',
        { w: w, h: H, t: t, er: er, hAbove: hTop, hBelow: hBot, erAbove: erAbove, erBelow: erBelow }, {});
      return { type: type, params: params, geom: geom };
    }
    let coverMm = 0, coverEr = 1;
    if (type === 'covered-microstrip') {
      coverMm = o.coverMm != null ? num(o.coverMm) : (o.maskThickMm != null ? num(o.maskThickMm) : 0.04);
      coverEr = o.coverEr != null ? num(o.coverEr) : (o.maskEr != null ? num(o.maskEr) : 3.5);
      if (!(coverMm >= 0)) throw new Error('Cover thickness cannot be negative.');
      if (!(coverEr >= 1)) throw new Error('Cover permittivity must be at least 1.');
    }
    const params = { w: w, h: h, er: er, t: t, gap: gap, gw: gw, hAbove: hAbove, coverMm: coverMm, coverEr: coverEr };
    const geom = type === 'covered-microstrip'
      ? SF.buildSection('coated-microstrip', { w: w, h: h, er: er, t: t, maskThick: coverMm, maskEr: coverEr, hAbove: hAbove }, {})
      : SF.buildSection(type, params, {});
    return { type: type, params: params, geom: geom };
  }

  // Thin-strip surface current density across x: 1/sqrt(1 - u^2) with u=x/(W/2),
  // normalized to 1 at the centre (edges carry the singularity).
  function stripCurrentDensity(u) {
    const uu = clamp(num(u), -0.9995, 0.9995);
    return 1 / Math.sqrt(1 - uu * uu);
  }

  function signalCurrentProfile(widthMm, n) {
    const w = num(widthMm);
    if (!(w > 0)) throw new Error('Trace width must be greater than zero.');
    const m = Math.max(3, Math.min(41, Math.floor(num(n) || 9)));
    const maxU = 0.975;
    const out = [];
    for (let i = 0; i < m; i++) {
      const u = -maxU + 2 * maxU * i / (m - 1);
      out.push({ xMm: u * w / 2, u: u, density: stripCurrentDensity(u) });
    }
    return out;
  }

  // Ground-plane return current under a uniformly fed strip of width W at
  // height h: I/W * (1/pi) [atan((x+W/2)/h) - atan((x-W/2)/h)], normalized to 1
  // directly under the centre.
  function groundCurrentDensity(x, widthMm, hMm) {
    const w = num(widthMm), h = num(hMm), xx = num(x);
    if (!(w > 0) || !(h > 0)) throw new Error('Width and height must be greater than zero.');
    const centre = 2 * Math.atan(w / (2 * h));
    if (!(centre > 0)) return 0;
    return (Math.atan((xx + w / 2) / h) - Math.atan((xx - w / 2) / h)) / centre;
  }

  function groundCurrentProfile(widthMm, hMm, n, spanMm) {
    const w = num(widthMm), h = num(hMm);
    const m = Math.max(3, Math.min(81, Math.floor(num(n) || 17)));
    const span = spanMm == null ? Math.max(w + 4 * h, 2 * h) : num(spanMm);
    if (!(span > 0)) throw new Error('Ground span must be greater than zero.');
    const out = [];
    for (let i = 0; i < m; i++) {
      const x = -span / 2 + span * i / (m - 1);
      out.push({ xMm: x, density: groundCurrentDensity(x, w, h) });
    }
    return out;
  }

  function displayLevel(value, vmax, gain) {
    const g = gain == null ? FIELD_GAIN : num(gain);
    const v = num(value), m = num(vmax);
    if (!(m > 0) || !Number.isFinite(v) || v <= 0) return 0;
    const ratio = clamp(v / m, 0, 1);
    const gg = Math.max(g, 1);
    if (gg <= 1) return ratio;
    return clamp(Math.log1p(gg * ratio) / Math.log1p(gg), 0, 1);
  }

  function fieldColor(t) {
    const x = clamp(Number.isFinite(num(t)) ? num(t) : 0, 0, 1);
    let a = STOPS[0], b = STOPS[STOPS.length - 1];
    for (let i = 0; i < STOPS.length - 1; i++) {
      if (x >= STOPS[i][0] && x <= STOPS[i + 1][0]) { a = STOPS[i]; b = STOPS[i + 1]; break; }
    }
    const span = b[0] - a[0] || 1;
    const f = (x - a[0]) / span;
    const r = Math.round(a[1][0] + (b[1][0] - a[1][0]) * f);
    const g = Math.round(a[1][1] + (b[1][1] - a[1][1]) * f);
    const bl = Math.round(a[1][2] + (b[1][2] - a[1][2]) * f);
    return 'rgb(' + r + ',' + g + ',' + bl + ')';
  }

  function fieldStats(sol) {
    let sum = 0, count = 0, peak = 0, finite = 0;
    const rows = (sol && sol.Emag) || [];
    for (let j = 0; j < rows.length; j++) {
      const row = rows[j] || [];
      for (let i = 0; i < row.length; i++) {
        const v = row[i];
        if (!Number.isFinite(v)) continue;
        finite++;
        sum += Math.abs(v);
        if (Math.abs(v) > peak) peak = Math.abs(v);
        count++;
      }
    }
    return { peak: peak, mean: count ? sum / count : 0, finite: finite, points: count };
  }

  // Fractional index of v in a monotonic (usually graded) axis, clamped.
  function axisIndex(axis, v) {
    const n = axis.length;
    if (n < 2) return 0;
    const asc = axis[n - 1] >= axis[0];
    let lo = 0, hi = n - 1;
    if ((asc && v <= axis[0]) || (!asc && v >= axis[0])) return 0;
    if ((asc && v >= axis[n - 1]) || (!asc && v <= axis[n - 1])) return n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if ((asc ? axis[mid] <= v : axis[mid] >= v)) lo = mid; else hi = mid;
    }
    const span = axis[hi] - axis[lo];
    return span ? lo + clamp((v - axis[lo]) / span, 0, 1) : lo;
  }

  function sampleGrid(grid, axis, v) {
    if (!grid || !grid.length) return NaN;
    const fi = axisIndex(axis, v);
    const i0 = Math.min(grid.length - 1, Math.floor(fi));
    const i1 = Math.min(grid.length - 1, i0 + 1);
    const f = fi - i0;
    const a = grid[i0], b = grid[i1];
    if (!Number.isFinite(a) || !Number.isFinite(b)) return NaN;
    return a + (b - a) * f;
  }

  // Bilinear interpolation of a solver field at (xMm, yMm); NaN outside.
  function sampleField(sol, xMm, yMm) {
    if (!sol || !sol.xs || !sol.ys || !sol.Emag || !sol.nx || !sol.ny) return NaN;
    const xs = sol.xs, ys = sol.ys;
    if (xMm < xs[0] || xMm > xs[xs.length - 1] || yMm < ys[0] || yMm > ys[ys.length - 1]) return NaN;
    const column = function (row) { return sampleGrid(row, xs, xMm); };
    const fiy = axisIndex(ys, yMm);
    const j0 = Math.min(ys.length - 1, Math.floor(fiy));
    const j1 = Math.min(ys.length - 1, j0 + 1);
    const fy = fiy - j0;
    const a = column(sol.Emag[j0] || []);
    const b = column(sol.Emag[j1] || []);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return NaN;
    return a + (b - a) * fy;
  }

  function regionAt(view, xMm, yMm) {
    const cons = (view.geom && view.geom.conductors) || [];
    for (let i = 0; i < cons.length; i++) {
      const c = cons[i];
      if (xMm >= c.x0 && xMm <= c.x1 && yMm >= c.y0 && yMm <= c.y1) {
        return c.kind === 'signal' ? 'signal copper' : 'ground copper';
      }
    }
    const layers = (view.geom && view.geom.layers) || [];
    for (let i = layers.length - 1; i >= 0; i--) {
      const L = layers[i];
      if (xMm >= L.x0 && xMm <= L.x1 && yMm >= L.y0 && yMm <= L.y1) {
        if (L.kind === 'mask') return 'mask';
        if (L.kind === 'substrate') return 'substrate';
        if (L.kind === 'air') return 'air';
        return L.kind || 'outside';
      }
    }
    return 'outside';
  }

  // Probe the solved cross-section: local |E| (remembered solver units,
  // 1 V excitation), its log-shading level and the surface-current density
  // normalized to 1 at the strip centre.
  function probeAt(view, xMm, yMm) {
    if (!view || !view.sol) throw new Error('Field view is required.');
    const x = num(xMm), y = num(yMm);
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('Probe position must be finite.');
    const b = view.geomBounds || (view.geom && view.geom.bounds) || null;
    const inside = !b || (x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1);
    const e = sampleField(view.sol, x, y);
    const vmax = view.sol.vmax || 1;
    const level = Number.isFinite(e) ? displayLevel(e, vmax, FIELD_GAIN) : 0;
    let jzSignal = null, jzGround = null, jzGroundTop = null, jzGroundBottom = null;
    if (Math.abs(x) <= view.widthMm / 2) {
      jzSignal = stripCurrentDensity(x / (view.widthMm / 2));
    }
    if (view.groundSpanMm > 0 && Math.abs(x) <= view.groundSpanMm / 2) {
      if (view.groundPlanes && view.groundPlanes.length > 1) {
        const a = view.groundPlanes[0], b = view.groundPlanes[1];
        const da = a.weight * groundCurrentDensity(x, view.widthMm, a.hMm);
        const db = b.weight * groundCurrentDensity(x, view.widthMm, b.hMm);
        jzGroundTop = da; jzGroundBottom = db; jzGround = da + db;
      } else {
        jzGround = groundCurrentDensity(x, view.widthMm, view.hMm);
      }
    }
    return {
      xMm: x, yMm: y, inside: inside,
      region: inside ? regionAt(view, x, y) : 'outside view',
      e: e, eLevel: level, level: level,
      jzSignal: jzSignal, jzGround: jzGround,
      jzGroundTop: jzGroundTop, jzGroundBottom: jzGroundBottom,
    };
  }

  function probeText(p) {
    if (!p) return '';
    const f = function (v, d) { return v == null || !Number.isFinite(v) ? '—' : v.toFixed(d); };
    const sign = function (v) { return (v >= 0 ? '+' : '') + v.toFixed(3); };
    const line1 = `x ${sign(p.xMm)} · y ${sign(p.yMm)} mm · ${p.region}`;
    if (!Number.isFinite(p.e)) return line1 + '\n|E| — (outside solver grid)';
    const gnd = p.jzGroundTop != null
      ? `gnd top ${f(p.jzGroundTop, 2)}× / bot ${f(p.jzGroundBottom, 2)}×`
      : `gnd ${f(p.jzGround, 2)}×`;
    const line2 = `|E| ${p.e.toPrecision(4)} V/mm (shading ${Math.round(p.eLevel * 100)}%) · Jz sig ${f(p.jzSignal, 2)}× · ${gnd}`;
    return line1 + '\n' + line2;
  }

  function computeView(opts) {
    const o = opts || {};
    const g = buildGeometry(o);
    const f0 = num(o.f0GHz);
    const quality = o.quality == null ? 0.6 : num(o.quality);
    if (!(quality > 0)) throw new Error('Solver quality must be greater than zero.');
    const sol = SF.solveSection(g.geom, { quality: quality });
    if (sol.error) throw new Error('Field solver failed: ' + sol.error);
    if (!(sol.nx > 1) || !(sol.ny > 1)) throw new Error('Field solver produced an empty grid.');
    if (!(sol.z0 > 0) || !(sol.epsEff > 0)) throw new Error('Field solver did not produce a line impedance.');
    const z0 = sol.z0, epsEff = sol.epsEff;
    const lambda0 = C0_MM_GHZ / f0;
    const lambdaG = lambda0 / Math.sqrt(epsEff);
    const w = g.params.w, h = g.params.h;
    let groundSpan, groundProfile, groundPlanes = null;
    if (g.type === 'stripline') {
      const H = g.params.h, hT = g.params.hAbove, hB = g.params.hBelow;
      groundSpan = o.groundSpanMm == null ? Math.max(w + 2.4 * H, 1.8 * H) : num(o.groundSpanMm);
      if (!(groundSpan > 0)) throw new Error('Ground span must be greater than zero.');
      const invT = 1 / hT, invB = 1 / hB, invSum = invT + invB;
      const wT = invT / invSum, wB = invB / invSum;
      const m = Math.max(3, Math.min(81, Math.floor(num(o.groundSamples) || 17)));
      const mkPlane = function (label, yMm, hMm, weight) {
        const profile = [];
        for (let i = 0; i < m; i++) {
          const x = -groundSpan / 2 + groundSpan * i / (m - 1);
          profile.push({ xMm: x, density: weight * groundCurrentDensity(x, w, hMm) });
        }
        return { label: label, yMm: yMm, hMm: hMm, weight: weight, profile: profile };
      };
      const top = mkPlane('top', hT, hT, wT);
      const bot = mkPlane('bottom', -hB, hB, wB);
      groundPlanes = [top, bot];
      groundProfile = top.profile.map(function (p, i) {
        return { xMm: p.xMm, density: p.density + bot.profile[i].density };
      });
    } else {
      groundSpan = o.groundSpanMm == null ? Math.max(w + 4 * h, 2 * h) : num(o.groundSpanMm);
      groundProfile = groundCurrentProfile(w, h, o.groundSamples || 17, groundSpan);
    }
    const signalProfile = signalCurrentProfile(w, o.signalSamples || 9);
    let model = null;
    if (g.type === 'microstrip' && MS && MS.fromWidth) {
      try {
        model = MS.fromWidth({ widthMm: w, f0GHz: f0, er: g.params.er, hMm: h });
      } catch (e) { model = null; }
    }
    return {
      lineType: g.type,
      widthMm: w, hMm: h, er: g.params.er, f0GHz: f0,
      thicknessMm: g.params.t, gapMm: g.params.gap, gwMm: g.params.gw,
      geom: g.geom,
      sol: sol,
      z0: z0, epsEff: epsEff,
      lambda0Mm: lambda0, lambdaGMm: lambdaG, quarterMm: lambdaG / 4,
      modelZ0: model ? model.z0 : NaN,
      modelEpsEff: model ? model.epsEff : NaN,
      fieldStats: fieldStats(sol),
      signalProfile: signalProfile,
      groundProfile: groundProfile,
      groundPlanes: groundPlanes,
      groundSpanMm: groundSpan,
      coverMm: g.params.coverMm, coverEr: g.params.coverEr,
      hAboveMm: g.params.hAbove, hBelowMm: g.params.hBelow,
      erAbove: g.params.erAbove, erBelow: g.params.erBelow,
      geomBounds: g.geom.bounds,
    };
  }

  function caption(view) {
    if (!view) return '';
    const kind = view.lineType === 'cpwg' ? 'CPWG'
      : view.lineType === 'covered-microstrip' ? 'Covered microstrip'
        : view.lineType === 'stripline' ? 'Stripline' : 'Microstrip';
    const lines = [];
    lines.push(`${kind} · Z₀ ${view.z0.toFixed(2)} Ω · εeff ${view.epsEff.toFixed(3)} · λg ${view.lambdaGMm.toFixed(2)} mm`);
    let dims = `W ${view.widthMm.toFixed(3)} · ${view.lineType === 'stripline' ? 'H' : 'h'} ${view.hMm.toFixed(3)} mm · εr ${view.er.toFixed(2)} · f₀ ${view.f0GHz.toFixed(3)} GHz · t ${view.thicknessMm.toFixed(3)} mm`;
    if (view.lineType === 'cpwg') dims += ` · gap ${view.gapMm.toFixed(3)} · gnd ${view.gwMm.toFixed(3)} mm`;
    if (view.lineType === 'covered-microstrip') dims += ` · cover ${view.coverMm.toFixed(3)} mm εr ${view.coverEr.toFixed(2)}`;
    if (view.lineType === 'stripline' && Math.abs(view.hAboveMm - view.hBelowMm) > 1e-9) {
      dims += ` · hTop ${view.hAboveMm.toFixed(3)} · hBot ${view.hBelowMm.toFixed(3)} mm`;
    }
    lines.push(dims);
    const peak = view.fieldStats && view.fieldStats.peak ? view.fieldStats.peak.toPrecision(3) : '—';
    lines.push(`Peak |E| ${peak} V/mm (1 V) · shading log-scaled · arrows ∝ surface current Jz`);
    if (view.groundPlanes && view.groundPlanes.length > 1) {
      const t = view.groundPlanes[0].weight, b = view.groundPlanes[1].weight;
      lines.push(`Return current split top ${Math.round(t * 100)}% / bottom ${Math.round(b * 100)}% · buried trace between two ground planes`);
    }
    if (Number.isFinite(view.modelZ0)) {
      lines.push(`Microstrip closed form: Z₀ ${view.modelZ0.toFixed(2)} Ω · εeff ${view.modelEpsEff.toFixed(3)}`);
    }
    return lines.join('\n');
  }

  return {
    TYPES: TYPES.slice(),
    FIELD_GAIN: FIELD_GAIN,
    normalizeType: normalizeType,
    buildGeometry: buildGeometry,
    stripCurrentDensity: stripCurrentDensity,
    signalCurrentProfile: signalCurrentProfile,
    groundCurrentDensity: groundCurrentDensity,
    groundCurrentProfile: groundCurrentProfile,
    displayLevel: displayLevel,
    fieldColor: fieldColor,
    fieldStats: fieldStats,
    sampleField: sampleField,
    probeAt: probeAt,
    probeText: probeText,
    computeView: computeView,
    caption: caption,
  };
});
