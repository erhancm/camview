/* CAMView — sim-viz-radiation: far-field normalisation + canvas-2D radiation plots.
 *
 * Zero dependencies. UMD: window.SimVizRadiation or require('./sim-viz-radiation.js').
 * Accepts either the solver far-field entry shape
 *   { frequencyGHz, peakDirectivityDbi, ..., cuts:{ ePlane:{angleDeg,coDb,crossDb}, hPlane:{...} } }
 * or a generic grid { thetaDeg, phiDeg, gainDbi[][] }.
 *
 * Public API:
 *   normalizeFarField(entry) -> ff
 *   cut(ff, plane, angleDeg) -> { thetaDeg[], gainDbi[] }
 *   radiationMetrics(ff) -> { peakDirectivityDbi, peakGainDbi, peakThetaDeg, peakPhiDeg,
 *                             hpbwEPlaneDeg, hpbwHPlaneDeg, frontToBackDb, sidelobeDb, beamAreaSr }
 *   drawPolarCuts(canvas, { ff, planes, title }, opts)
 *   drawPattern3D(canvas, ff, opts)
 *   startPattern3D(canvas, ff, opts) -> stop()
 *   beamHeatColor(t)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SimVizRadiation = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif';
  const COLORS = {
    bg: '#14141c',
    panel: '#181a24',
    grid: '#2a2f3a',
    gridSoft: '#20242e',
    text: '#c9d1d9',
    muted: '#7d8590',
    gold: '#f0b429',
    blue: '#4cc2ff',
    cross: '#98a2b3',
  };

  const DEG = Math.PI / 180;
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const clamp01 = v => clamp(v, 0, 1);
  const num = (v, d) => (typeof v === 'number' && Number.isFinite(v)) ? v : d;
  const finiteOrNull = v => (typeof v === 'number' && Number.isFinite(v)) ? v : null;
  const numOrNull = v => (v === null || v === undefined || v === '') ? null : finiteOrNull(Number(v));
  const round = (v, p = 3) => Math.round(v * Math.pow(10, p)) / Math.pow(10, p);

  // ------------------------------------------------------------------ helpers
  function wrap180(a) {
    let x = ((a + 180) % 360 + 360) % 360 - 180;
    return x;
  }

  /** Sorted angle/value sampler over a cut, with out-of-range clamping. */
  function cutSampler(cut, key) {
    const angles = (cut && cut.angleDeg || []).map(Number).filter(Number.isFinite);
    const vals = (cut && cut[key] || []).map(Number);
    const n = Math.min(angles.length, vals.length);
    if (!n) return null;
    const pairs = [];
    for (let i = 0; i < n; i++) if (Number.isFinite(vals[i])) pairs.push([angles[i], vals[i]]);
    if (!pairs.length) return null;
    pairs.sort((a, b) => a[0] - b[0]);
    let lo = pairs[0][0], hi = pairs[pairs.length - 1][0];
    let peak = -Infinity;
    for (const p of pairs) if (p[1] > peak) peak = p[1];
    const spans360 = (hi - lo) > 190;
    return {
      angles: pairs.map(p => p[0]),
      vals: pairs.map(p => p[1]),
      lo, hi, peak, spans360,
      at(angle) {
        let a = angle;
        if (!spans360) {
          // A 0..180 cut is the half-profile of a rotationally mirrored pattern.
          if (a >= 270) a = 360 - a;
          else if (a > 180) a = a - 180;
          else if (a < 0) a = Math.abs(a);
        } else {
          a = ((a - lo) % 360 + 360) % 360 + lo;
        }
        if (a <= pairs[0][0]) return pairs[0][1];
        if (a >= pairs[pairs.length - 1][0]) return pairs[pairs.length - 1][1];
        let j = 1;
        while (j < pairs.length && pairs[j][0] < a) j++;
        const A = pairs[j - 1], B = pairs[j];
        const t = (a - A[0]) / Math.max(1e-9, B[0] - A[0]);
        return A[1] + (B[1] - A[1]) * t;
      },
    };
  }

  function normalizeCut(cut) {
    if (!cut) return null;
    const angleDeg = (cut.angleDeg || []).map(Number);
    const coDb = (cut.coDb || []).map(v => finiteOrNull(Number(v)));
    const crossDb = (cut.crossDb || []).map(v => finiteOrNull(Number(v)));
    return { angleDeg, coDb, crossDb };
  }

  function gridCut(ff, phiDeg) {
    const theta = ff.thetaDeg, phi = ff.phiDeg, gain = ff.gain;
    if (!gain || !gain.length) return null;
    let best = 0, bestD = Infinity;
    for (let j = 0; j < phi.length; j++) {
      const d = Math.abs(wrap180(phi[j] - phiDeg));
      if (d < bestD) { bestD = d; best = j; }
    }
    const co = [];
    for (let i = 0; i < theta.length; i++) {
      const row = gain[i] || [];
      co.push(finiteOrNull(row[best]));
    }
    return { angleDeg: theta.slice(), coDb: co, crossDb: co.map(() => null) };
  }

  function peakOfGrid(gain, thetaDeg, phiDeg) {
    let best = -Infinity, ti = 0, pi = 0;
    for (let i = 0; i < gain.length; i++) {
      const row = gain[i] || [];
      for (let j = 0; j < row.length; j++) {
        const v = Number(row[j]);
        if (Number.isFinite(v) && v > best) { best = v; ti = i; pi = j; }
      }
    }
    return {
      value: best,
      theta: thetaDeg[ti] ?? 0,
      phi: phiDeg[pi] ?? 0,
      ti, pi,
    };
  }

  // ------------------------------------------------------------ normalisation
  /**
   * Normalise a solver far-field entry (cuts only) or a generic grid
   * ({thetaDeg, phiDeg, gainDbi[][]}) into a canonical far-field object.
   * The returned gain grid is in dB (dBi), theta 0..180, phi 0..360.
   */
  function normalizeFarField(entry) {
    if (!entry || typeof entry !== 'object') {
      return {
        thetaDeg: [], phiDeg: [], gain: [], cuts: { ePlane: null, hPlane: null },
        directivityDbi: null, peak: { theta: 0, phi: 0 }, freqGHz: null, synthetic: false,
      };
    }
    const freqGHz = numOrNull(entry.frequencyGHz);

    // ---- generic grid input ------------------------------------------------
    const hasGrid = Array.isArray(entry.gainDbi) || (Array.isArray(entry.gain) && Array.isArray(entry.gain[0]));
    if (hasGrid) {
      const thetaDeg = (entry.thetaDeg || entry.theta || []).map(Number);
      const phiDeg = (entry.phiDeg || entry.phi || []).map(Number);
      const src = entry.gainDbi || entry.gain;
      const gain = (src || []).map(row => (row || []).map(v => {
        const n = Number(v);
        return Number.isFinite(n) ? n : -120;
      }));
      if (!thetaDeg.length || !phiDeg.length || !gain.length) {
        return {
          thetaDeg: [], phiDeg: [], gain: [], cuts: { ePlane: null, hPlane: null },
          directivityDbi: finiteOrNull(entry.peakDirectivityDbi), peak: { theta: 0, phi: 0 }, freqGHz, synthetic: false,
        };
      }
      const pk = peakOfGrid(gain, thetaDeg, phiDeg);
      const eAng = entry.peakPhiDeg !== undefined && entry.peakPhiDeg !== null ? Number(entry.peakPhiDeg) : 0;
      const hAng = entry.peakPhiDeg !== undefined && entry.peakPhiDeg !== null ? Number(entry.peakPhiDeg) + 90 : 90;
      const ff = {
        thetaDeg, phiDeg, gain,
        cuts: {
          ePlane: gridCut({ thetaDeg, phiDeg, gain }, eAng),
          hPlane: gridCut({ thetaDeg, phiDeg, gain }, hAng),
        },
        directivityDbi: numOrNull(entry.peakDirectivityDbi) ?? pk.value,
        peak: { theta: pk.theta, phi: pk.phi },
        freqGHz,
        synthetic: !!entry.synthetic,
        figures: pickFigures(entry),
        _entry: entry,
      };
      return ff;
    }

    // ---- cuts-only input: synthesise a 3D grid ------------------------------
    const rawE = entry.cuts && entry.cuts.ePlane;
    const rawH = entry.cuts && entry.cuts.hPlane;
    const cuts = { ePlane: normalizeCut(rawE), hPlane: normalizeCut(rawH) };
    const eS = cutSampler(rawE, 'coDb');
    const hS = cutSampler(rawH, 'coDb');
    if (!eS && !hS) {
      return {
        thetaDeg: [], phiDeg: [], gain: [], cuts,
        directivityDbi: numOrNull(entry.peakDirectivityDbi),
        peak: { theta: numOrNull(entry.peakThetaDeg) ?? 0, phi: numOrNull(entry.peakPhiDeg) ?? 0 },
        freqGHz, synthetic: true, figures: pickFigures(entry), _entry: entry,
      };
    }
    const useE = eS || hS;
    const useH = hS || eS;

    const thetaDeg = [];
    for (let t = 0; t <= 180 + 1e-9; t += 5) thetaDeg.push(round(t, 6));
    const phiDeg = [];
    for (let p = 0; p <= 360 + 1e-9; p += 10) phiDeg.push(round(p, 6));

    const peakDbi = numOrNull(entry.peakDirectivityDbi);
    const ePeak = useE.peak;
    const hPeak = useH.peak;
    const basePeak = peakDbi !== null ? peakDbi : ePeak;
    // A full 0..360 H cut is treated as an azimuth pattern factor (separable
    // model). Otherwise both cuts are theta profiles and are blended smoothly
    // between the E plane (phi=0/180) and H plane (phi=90/270).
    const hIsAzimuth = useH.spans360;

    const gain = [];
    for (let i = 0; i < thetaDeg.length; i++) {
      const th = thetaDeg[i];
      const eNorm = useE.at(th) - ePeak;
      const hNorm = useH.at(th) - hPeak;
      const row = [];
      for (let j = 0; j < phiDeg.length; j++) {
        const ph = phiDeg[j];
        let g;
        if (hIsAzimuth) {
          g = basePeak + eNorm + (useH.at(ph) - hPeak);
        } else {
          const s = Math.sin(ph * DEG) ** 2;
          g = basePeak + (1 - s) * eNorm + s * hNorm;
        }
        row.push(round(clamp(g, basePeak - 60, basePeak), 3));
      }
      gain.push(row);
    }

    let peak = { theta: numOrNull(entry.peakThetaDeg) ?? 0, phi: numOrNull(entry.peakPhiDeg) ?? 0 };
    if (!Number.isFinite(peak.theta)) peak.theta = 0;
    if (!Number.isFinite(peak.phi)) peak.phi = 0;
    if (entry.peakThetaDeg === undefined || entry.peakThetaDeg === null) {
      const pk = peakOfGrid(gain, thetaDeg, phiDeg);
      peak = { theta: pk.theta, phi: pk.phi };
    }

    return {
      thetaDeg, phiDeg, gain, cuts,
      directivityDbi: peakDbi !== null ? peakDbi : ePeak,
      peak,
      freqGHz,
      synthetic: true,
      figures: pickFigures(entry),
      _entry: entry,
    };
  }

  function pickFigures(entry) {
    return {
      frequencyGHz: numOrNull(entry.frequencyGHz),
      peakDirectivityDbi: numOrNull(entry.peakDirectivityDbi),
      peakGainDbi: numOrNull(entry.peakGainDbi),
      peakRealisedGainDbi: numOrNull(entry.peakRealisedGainDbi),
      efficiency: numOrNull(entry.efficiency),
      peakThetaDeg: numOrNull(entry.peakThetaDeg),
      peakPhiDeg: numOrNull(entry.peakPhiDeg),
      beamwidthEPlaneDeg: numOrNull(entry.beamwidthEPlaneDeg),
      beamwidthHPlaneDeg: numOrNull(entry.beamwidthHPlaneDeg),
      frontToBackDb: numOrNull(entry.frontToBackDb),
      crossPolarDb: numOrNull(entry.crossPolarDb),
      polarisation: entry.polarisation,
    };
  }

  // ------------------------------------------------------------------ cuts
  /**
   * Extract a planar cut from a normalised far field.
   * plane: 'ePlane' | 'hPlane' (aliases 'e'/'h', 'E'/'H', or an azimuth number).
   * angleDeg: azimuth φ fixing the cut; defaults to 0 for ePlane, 90 for hPlane
   *           (the figure-8 theta profile of the synthetic grid reproduces the
   *           original E/H cuts exactly at those planes).
   */
  function cut(ff, plane, angleDeg) {
    if (!ff) return { thetaDeg: [], gainDbi: [] };
    const p = typeof plane === 'string' ? plane.toLowerCase() : plane;
    let phi = angleDeg;
    if (typeof p === 'number' && Number.isFinite(p)) phi = p;
    if (phi === undefined || phi === null || !Number.isFinite(Number(phi))) {
      if (p === 'hplane' || p === 'h') phi = 90;
      else phi = 0;
    }
    phi = Number(phi);

    // Prefer the canonical grid when available so extracted cuts are consistent.
    if (ff.gain && ff.gain.length && ff.phiDeg && ff.phiDeg.length) {
      // For the exact E/H principal planes, return the stored solver cut when
      // one exists (it may carry cross-polar data and finer sampling).
      const isE = p === 'eplane' || p === 'e';
      const isH = p === 'hplane' || p === 'h';
      const defaultE = isE && Math.abs(wrap180(phi - 0)) < 1e-6;
      const defaultH = isH && Math.abs(wrap180(phi - 90)) < 1e-6;
      if (defaultE && ff.cuts && ff.cuts.ePlane && ff.cuts.ePlane.coDb && ff.cuts.ePlane.coDb.length && !ff.synthetic) {
        return { thetaDeg: ff.cuts.ePlane.angleDeg.slice(), gainDbi: ff.cuts.ePlane.coDb.slice(), crossDb: (ff.cuts.ePlane.crossDb || []).slice() };
      }
      if (defaultH && ff.cuts && ff.cuts.hPlane && ff.cuts.hPlane.coDb && ff.cuts.hPlane.coDb.length && !ff.synthetic) {
        return { thetaDeg: ff.cuts.hPlane.angleDeg.slice(), gainDbi: ff.cuts.hPlane.coDb.slice(), crossDb: (ff.cuts.hPlane.crossDb || []).slice() };
      }
      // Nearest phi column, linear interpolation between adjacent columns.
      const phiDeg = ff.phiDeg;
      let best = 0, bestD = Infinity;
      for (let j = 0; j < phiDeg.length; j++) {
        const d = Math.abs(wrap180(phiDeg[j] - phi));
        if (d < bestD) { bestD = d; best = j; }
      }
      const gainDbi = [];
      for (let i = 0; i < ff.thetaDeg.length; i++) {
        const row = ff.gain[i] || [];
        const v = Number(row[best]);
        gainDbi.push(Number.isFinite(v) ? v : -120);
      }
      return { thetaDeg: ff.thetaDeg.slice(), gainDbi };
    }

    // Grid-free fallback: serve the stored solver cut.
    const isH = p === 'hplane' || p === 'h';
    const c = ff.cuts && (isH ? ff.cuts.hPlane : ff.cuts.ePlane);
    if (c && c.coDb) return { thetaDeg: c.angleDeg.slice(), gainDbi: c.coDb.slice(), crossDb: (c.crossDb || []).slice() };
    return { thetaDeg: [], gainDbi: [] };
  }

  // --------------------------------------------------------------- metrics
  function hpbwFromCut(angles, vals) {
    const n = Math.min(angles.length, vals.length);
    let peak = -Infinity, pk = 0;
    for (let i = 0; i < n; i++) {
      const v = Number(vals[i]);
      if (Number.isFinite(v) && v > peak) { peak = v; pk = i; }
    }
    if (!Number.isFinite(peak)) return null;
    const th = peak - 3;
    const findCross = (from, dir) => {
      let i = from;
      while (i + dir >= 0 && i + dir < n) {
        const a = Number(vals[i]), b = Number(vals[i + dir]);
        if (Number.isFinite(a) && Number.isFinite(b) && a >= th && b < th) {
          const t = (a - th) / Math.max(1e-9, a - b);
          return angles[i] + (angles[i + dir] - angles[i]) * t;
        }
        i += dir;
      }
      return null;
    };
    const right = findCross(pk, 1);
    const left = findCross(pk, -1);
    if (left !== null && right !== null) return right - left;
    if (right !== null) {
      // peak at the edge of a half cut: mirror the half-width
      const isEdge = pk === 0 || pk === n - 1;
      return isEdge ? 2 * Math.abs(right - angles[pk]) : Math.abs(right - angles[pk]);
    }
    if (left !== null) {
      const isEdge = pk === 0 || pk === n - 1;
      return isEdge ? 2 * Math.abs(angles[pk] - left) : Math.abs(angles[pk] - left);
    }
    return null;
  }

  function sidelobeOfCut(angles, vals) {
    let peak = -Infinity, pk = 0;
    for (let i = 0; i < vals.length; i++) {
      const v = Number(vals[i]);
      if (Number.isFinite(v) && v > peak) { peak = v; pk = i; }
    }
    if (!Number.isFinite(peak)) return 0;
    let sl = -Infinity;
    for (let i = 1; i < vals.length - 1; i++) {
      const a = Number(vals[i - 1]), b = Number(vals[i]), c = Number(vals[i + 1]);
      if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(c)) continue;
      if (Math.abs((angles[i] || 0) - (angles[pk] || 0)) < 4) continue;
      if (b >= a && b >= c && b < peak - 0.5) sl = Math.max(sl, b);
    }
    if (sl === -Infinity) return 0;
    return Math.min(0, round(sl - peak, 2));
  }

  function beamAreaSr(ff) {
    const gain = ff.gain, theta = ff.thetaDeg, phi = ff.phiDeg;
    if (!gain || !gain.length || !theta.length || !phi.length) return null;
    let gmax = -Infinity;
    for (const row of gain) for (const v of row) if (Number.isFinite(v) && v > gmax) gmax = v;
    if (!Number.isFinite(gmax)) return null;
    const dTh = theta.length > 1 ? (theta[1] - theta[0]) * DEG : 0;
    const dPh = phi.length > 1 ? (phi[1] - phi[0]) * DEG : 0;
    let area = 0;
    for (let i = 0; i < theta.length; i++) {
      const s = Math.sin(clamp(theta[i], 0, 180) * DEG);
      let ring = 0;
      for (let j = 0; j < phi.length; j++) {
        const v = Number((gain[i] || [])[j]);
        if (!Number.isFinite(v)) continue;
        ring += Math.pow(10, (v - gmax) / 10);
      }
      area += ring * s * dPh * dTh;
    }
    return area;
  }

  function radiationMetrics(ff) {
    const fig = (ff && ff.figures) || {};
    const eCut = (ff && ff.cuts && ff.cuts.ePlane) || null;
    const hCut = (ff && ff.cuts && ff.cuts.hPlane) || null;

    let peakDbi = fig.peakDirectivityDbi;
    if (peakDbi === undefined || peakDbi === null) peakDbi = ff && ff.directivityDbi;
    if (peakDbi === null || peakDbi === undefined) {
      const pk = ff && ff.gain && ff.gain.length ? peakOfGrid(ff.gain, ff.thetaDeg, ff.phiDeg) : null;
      peakDbi = pk ? pk.value : null;
    }

    let peakGain = fig.peakGainDbi;
    if (peakGain === undefined || peakGain === null) {
      if (fig.peakDirectivityDbi !== null && fig.peakDirectivityDbi !== undefined && fig.efficiency !== null && fig.efficiency !== undefined) {
        peakGain = fig.peakDirectivityDbi + 10 * Math.log10(Math.max(1e-6, fig.efficiency));
      } else {
        peakGain = peakDbi;
      }
    }

    let peakTheta = fig.peakThetaDeg, peakPhi = fig.peakPhiDeg;
    if (peakTheta === null || peakTheta === undefined || peakPhi === null || peakPhi === undefined) {
      const pk = ff && ff.gain && ff.gain.length ? peakOfGrid(ff.gain, ff.thetaDeg, ff.phiDeg) : (ff && ff.peak) || { theta: 0, phi: 0 };
      if (peakTheta === null || peakTheta === undefined) peakTheta = pk.theta;
      if (peakPhi === null || peakPhi === undefined) peakPhi = pk.phi;
    }

    let hpbwE = fig.beamwidthEPlaneDeg, hpbwH = fig.beamwidthHPlaneDeg;
    if (hpbwE === null || hpbwE === undefined) {
      const c = eCut || cut(ff, 'ePlane', 0);
      hpbwE = c && ((c.angleDeg || c.thetaDeg || []).length) ? hpbwFromCut(c.angleDeg || c.thetaDeg, c.coDb || c.gainDbi) : null;
    }
    if (hpbwH === null || hpbwH === undefined) {
      const c = hCut || cut(ff, 'hPlane', 90);
      hpbwH = c && ((c.angleDeg || c.thetaDeg || []).length) ? hpbwFromCut(c.angleDeg || c.thetaDeg, c.coDb || c.gainDbi) : null;
    }

    let ftb = fig.frontToBackDb;
    if (ftb === null || ftb === undefined) {
      if (eCut && eCut.angleDeg && eCut.angleDeg.length) {
        let pv = -Infinity, back = null, backD = Infinity;
        for (let i = 0; i < eCut.angleDeg.length; i++) {
          const v = Number(eCut.coDb[i]);
          if (!Number.isFinite(v)) continue;
          if (v > pv) pv = v;
          const d = Math.abs(wrap180(eCut.angleDeg[i] - 180));
          if (d < backD) { backD = d; back = v; }
        }
        if (Number.isFinite(pv) && back !== null) ftb = round(pv - back, 2);
      }
    }

    let sl = null;
    const sourceCut = eCut || (ff && ff.cuts && ff.cuts.ePlane);
    if (sourceCut && sourceCut.coDb && sourceCut.angleDeg) sl = sidelobeOfCut(sourceCut.angleDeg, sourceCut.coDb);

    const area = beamAreaSr(ff);

    return {
      peakDirectivityDbi: finiteOrNull(peakDbi),
      peakGainDbi: finiteOrNull(peakGain),
      peakThetaDeg: finiteOrNull(peakTheta),
      peakPhiDeg: finiteOrNull(peakPhi),
      hpbwEPlaneDeg: finiteOrNull(hpbwE),
      hpbwHPlaneDeg: finiteOrNull(hpbwH),
      frontToBackDb: finiteOrNull(ftb),
      sidelobeDb: finiteOrNull(sl),
      beamAreaSr: finiteOrNull(area),
    };
  }

  // ---------------------------------------------------------------- colours
  const HEAT = [
    [0.00, [11, 16, 32]],
    [0.20, [22, 42, 92]],
    [0.40, [18, 104, 164]],
    [0.55, [34, 190, 225]],
    [0.70, [250, 204, 21]],
    [0.85, [255, 120, 48]],
    [1.00, [255, 247, 214]],
  ];
  function beamHeatColor(t) {
    const x = clamp01(Number.isFinite(Number(t)) ? Number(t) : 0);
    for (let i = 1; i < HEAT.length; i++) {
      if (x <= HEAT[i][0]) {
        const a = HEAT[i - 1], b = HEAT[i];
        const u = (x - a[0]) / Math.max(1e-9, b[0] - a[0]);
        const c = [0, 1, 2].map(k => Math.round(a[1][k] + (b[1][k] - a[1][k]) * u));
        return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
      }
    }
    const c = HEAT[HEAT.length - 1][1];
    return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
  }

  // --------------------------------------------------------------- canvas
  function setupCanvas(canvas, opts) {
    if (!canvas || typeof canvas.getContext !== 'function') return null;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const W = Math.max(220, Math.round((opts && opts.width) || canvas.clientWidth || 720));
    const H = Math.max(180, Math.round((opts && opts.height) || canvas.clientHeight || 360));
    const dpr = Math.min(2, (typeof globalThis !== 'undefined' && globalThis.devicePixelRatio) || 1);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    if (typeof ctx.setTransform === 'function') ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    else if (typeof ctx.scale === 'function') ctx.scale(dpr, dpr);
    if (ctx.fillStyle !== undefined) { ctx.fillStyle = COLORS.bg; }
    if (typeof ctx.fillRect === 'function') ctx.fillRect(0, 0, W, H);
    return { ctx, W, H, dpr };
  }

  function cutPanel(ff, plane) {
    if (plane === 'hPlane') {
      if (ff.cuts && ff.cuts.hPlane) return { cut: ff.cuts.hPlane, title: 'H-plane', phi: 90, color: COLORS.blue };
      const c = cut(ff, 'hPlane', 90);
      return { cut: { angleDeg: c.thetaDeg, coDb: c.gainDbi, crossDb: c.crossDb || [] }, title: 'H-plane', phi: 90, color: COLORS.blue };
    }
    if (ff.cuts && ff.cuts.ePlane) return { cut: ff.cuts.ePlane, title: 'E-plane', phi: 0, color: COLORS.gold };
    const c = cut(ff, 'ePlane', 0);
    return { cut: { angleDeg: c.thetaDeg, coDb: c.gainDbi, crossDb: c.crossDb || [] }, title: 'E-plane', phi: 0, color: COLORS.gold };
  }

  /**
   * Two polar panels (E / H plane), 40 dB radial scale, 10 dB rings,
   * spokes every 30°, co-polar solid and cross-polar dashed.
   */
  function drawPolarCuts(canvas, spec, opts) {
    spec = spec || {};
    const ff = spec.ff;
    const s = setupCanvas(canvas, opts);
    if (!s) return;
    const { ctx: g, W, H } = s;

    if (g.fillStyle !== undefined) g.fillStyle = COLORS.bg;
    if (typeof g.fillRect === 'function') g.fillRect(0, 0, W, H);
    if (g.fillStyle !== undefined) g.fillStyle = COLORS.gold;
    if (g.font !== undefined) g.font = `600 13px ${FONT}`;
    if (g.textAlign !== undefined) g.textAlign = 'left';
    if (g.textBaseline !== undefined) g.textBaseline = 'alphabetic';
    const freq = ff && ff.freqGHz !== null && ff.freqGHz !== undefined ? ` at ${Number(ff.freqGHz).toFixed(3)} GHz` : '';
    const title = (spec.title || `Far-field polar cuts${freq}`) + (spec.title && freq ? freq : '');
    if (typeof g.fillText === 'function') g.fillText(title, 14, 20);

    if (!ff) {
      if (typeof g.fillText === 'function') { g.fillStyle = COLORS.muted; g.font = `12px ${FONT}`; g.fillText('No far-field data', 14, 44); }
      return;
    }
    const planes = Array.isArray(spec.planes) && spec.planes.length ? spec.planes : ['ePlane', 'hPlane'];
    const panels = planes.slice(0, 2).map(p => cutPanel(ff, p === 'h' ? 'hPlane' : p));
    if (!panels.length) return;

    let maxDb = -Infinity;
    for (const p of panels) {
      const c = p.cut || {};
      for (const arr of [c.coDb || [], c.crossDb || []]) {
        for (const v of arr) { const n = Number(v); if (Number.isFinite(n) && n > maxDb) maxDb = n; }
      }
    }
    if (!Number.isFinite(maxDb)) maxDb = ff.directivityDbi || 0;
    const top = Math.ceil(maxDb / 5) * 5;
    const floor = top - 40;

    const areaTop = 28, areaBottom = H - 26;
    const panelW = (W - 24) / panels.length;

    for (let n = 0; n < panels.length; n++) {
      const p = panels[n];
      const cx = 12 + panelW * n + panelW / 2;
      const cy = areaTop + (areaBottom - areaTop) / 2;
      const radius = Math.max(30, Math.min(panelW, areaBottom - areaTop) / 2 - 22);
      const c = p.cut || {};
      const angles = (c.angleDeg || []).map(Number);
      const co = c.coDb || [];
      const cross = c.crossDb || [];
      if (!angles.length) continue;

      // radial rings (10 dB steps, 40 dB span) + dB labels
      for (let db = top; db >= floor - 1e-9; db -= 10) {
        const rr = radius * (db - floor) / 40;
        if (typeof g.strokeStyle !== 'undefined') g.strokeStyle = db === top ? '#3b4352' : COLORS.grid;
        if (g.lineWidth !== undefined) g.lineWidth = 1;
        if (typeof g.beginPath === 'function') g.beginPath();
        if (typeof g.arc === 'function') g.arc(cx, cy, rr, 0, Math.PI * 2);
        if (typeof g.stroke === 'function') g.stroke();
        if (db !== top && typeof g.fillText === 'function') {
          g.fillStyle = COLORS.muted;
          g.font = `10px ${FONT}`;
          g.textAlign = 'left';
          g.textBaseline = 'middle';
          g.fillText(`${db} dB`, cx + 5, cy - rr + 4);
        }
      }
      // spokes every 30°
      for (let a = -150; a <= 180; a += 30) {
        const rad = a * DEG;
        if (typeof g.strokeStyle !== 'undefined') g.strokeStyle = COLORS.gridSoft;
        g.lineWidth = 1;
        if (typeof g.beginPath === 'function') g.beginPath();
        if (typeof g.moveTo === 'function') g.moveTo(cx, cy);
        if (typeof g.lineTo === 'function') g.lineTo(cx + radius * Math.sin(rad), cy - radius * Math.cos(rad));
        if (typeof g.stroke === 'function') g.stroke();
        if (a % 60 === 0 && typeof g.fillText === 'function') {
          g.fillStyle = COLORS.muted;
          g.font = `10px ${FONT}`;
          g.textAlign = 'center';
          g.textBaseline = 'middle';
          const lx = cx + (radius + 11) * Math.sin(rad);
          const ly = cy - (radius + 11) * Math.cos(rad);
          g.fillText(`${a}°`, lx, ly);
        }
      }

      const tracePath = (vals, maps) => {
        if (typeof g.beginPath === 'function') g.beginPath();
        let started = false;
        for (let i = 0; i < angles.length; i++) {
          const db = Number(vals[i]);
          const v = Number.isFinite(db) ? clamp(db, floor, top) : floor;
          const rr = radius * (v - floor) / 40;
          const rad = (Number(angles[i]) || 0) * DEG;
          const x = cx + rr * Math.sin(rad);
          const y = cy - rr * Math.cos(rad);
          if (!started) { if (typeof g.moveTo === 'function') g.moveTo(x, y); started = true; }
          else if (typeof g.lineTo === 'function') g.lineTo(x, y);
        }
        return started;
      };

      // co-polar fill (radial gradient) + solid stroke
      const hasCo = angles.some((_, i) => Number.isFinite(Number(co[i])));
      if (hasCo) {
        if (typeof g.beginPath === 'function') g.beginPath();
        let first = true;
        for (let i = 0; i < angles.length; i++) {
          const db = Number(co[i]);
          const v = Number.isFinite(db) ? clamp(db, floor, top) : floor;
          const rr = radius * (v - floor) / 40;
          const rad = (Number(angles[i]) || 0) * DEG;
          const x = cx + rr * Math.sin(rad), y = cy - rr * Math.cos(rad);
          if (first) { if (typeof g.moveTo === 'function') g.moveTo(x, y); first = false; }
          else if (typeof g.lineTo === 'function') g.lineTo(x, y);
        }
        if (typeof g.lineTo === 'function') g.lineTo(cx, cy);
        if (typeof g.closePath === 'function') g.closePath();
        if (typeof g.createRadialGradient === 'function') {
          const grad = g.createRadialGradient(cx, cy, 0, cx, cy, radius);
          if (grad && typeof grad.addColorStop === 'function') {
            grad.addColorStop(0, 'rgba(240,180,41,0.28)');
            grad.addColorStop(0.65, 'rgba(240,180,41,0.10)');
            grad.addColorStop(1, 'rgba(240,180,41,0.01)');
            g.fillStyle = grad;
            if (typeof g.fill === 'function') g.fill();
          }
        }
        if (tracePath(co)) {
          g.strokeStyle = p.color;
          g.lineWidth = 2;
          if (typeof g.setLineDash === 'function') g.setLineDash([]);
          if (typeof g.stroke === 'function') g.stroke();
        }
      }

      // cross-polar dashed
      const hasCross = angles.some((_, i) => Number.isFinite(Number(cross[i])));
      if (hasCross && tracePath(cross)) {
        g.strokeStyle = COLORS.cross;
        g.lineWidth = 1.2;
        if (typeof g.setLineDash === 'function') g.setLineDash([4, 4]);
        if (typeof g.stroke === 'function') g.stroke();
        if (typeof g.setLineDash === 'function') g.setLineDash([]);
      }

      if (typeof g.fillText === 'function') {
        g.fillStyle = COLORS.text;
        g.font = `600 11px ${FONT}`;
        g.textAlign = 'center';
        g.textBaseline = 'top';
        const planePhi = p.phi;
        g.fillText(`${p.title} (φ = ${planePhi}° / ${(planePhi + 180) % 360}°)`, cx, Math.min(H - 20, cy + radius + 9));
      }
    }

    if (typeof g.fillText === 'function') {
      g.fillStyle = COLORS.muted;
      g.font = `11px ${FONT}`;
      g.textAlign = 'left';
      g.textBaseline = 'bottom';
      g.fillText('solid: co-polar · dashed: cross-polar · 40 dB radial, 10 dB/ring, 30°/spoke', 14, H - 7);
    }
  }

  function project3D(thetaDeg, phiDeg, r, yaw, pitch, cx, cy, scale) {
    const th = thetaDeg * DEG, ph = phiDeg * DEG;
    const st = Math.sin(th), ct = Math.cos(th);
    // world: x right, y up, z toward viewer
    let x = r * st * Math.cos(ph);
    let y = r * ct;
    let z = r * st * Math.sin(ph);
    const cyaw = Math.cos(yaw), syaw = Math.sin(yaw);
    let x1 = x * cyaw + z * syaw;
    let z1 = -x * syaw + z * cyaw;
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    // pitch about x: raise the viewer (tilt the pattern forward)
    const y2 = y * cp - z1 * sp;
    const z2 = y * sp + z1 * cp;
    return { x: cx + x1 * scale, y: cy - y2 * scale, depth: z2 };
  }

  /**
   * Software-rendered 3D radiation pattern on canvas 2D.
   * Spherical grid default theta 0..180 / phi 0..360 at 6° steps, radius from
   * normalised linear gain, painter-sorted triangles, heat colormap by gain.
   */
  function drawPattern3D(canvas, ff, opts) {
    opts = opts || {};
    const s = setupCanvas(canvas, opts);
    if (!s) return null;
    const { ctx: g, W, H } = s;

    if (g.fillStyle !== undefined) g.fillStyle = COLORS.bg;
    if (typeof g.fillRect === 'function') g.fillRect(0, 0, W, H);

    if (!ff || !ff.gain || !ff.gain.length || !ff.thetaDeg || !ff.thetaDeg.length) {
      if (typeof g.fillText === 'function') {
        g.fillStyle = COLORS.muted; g.font = `12px ${FONT}`;
        g.fillText('No far-field data', 14, 30);
      }
      return null;
    }

    const thStep = Math.max(3, Number(opts.thetaStep) || 6);
    const phStep = Math.max(3, Number(opts.phiStep) || 6);
    const yaw = Number.isFinite(Number(opts.yaw)) ? Number(opts.yaw)
      : (Number.isFinite(Number(opts.phase)) ? Number(opts.phase) : 0.6);
    const pitch = 20 * DEG;
    const floorRelDb = Number.isFinite(Number(opts.floorDb)) ? Number(opts.floorDb) : -30;
    const floorLin = Math.pow(10, floorRelDb / 10);

    // gain stats
    let gmax = -Infinity;
    for (const row of ff.gain) for (const v of row) if (Number.isFinite(Number(v)) && Number(v) > gmax) gmax = Number(v);
    if (!Number.isFinite(gmax)) gmax = 0;

    const cx = W * 0.5;
    const cy = H * 0.52;
    const scale = Math.max(30, Math.min(W, H) * 0.42);

    // sample grid
    const ths = [];
    for (let t = 0; t <= 180 + 1e-9; t += thStep) ths.push(t);
    const phs = [];
    for (let p = 0; p <= 360 + 1e-9; p += phStep) phs.push(p);
    const nt = ths.length, np = phs.length;

    // sampler over ff grid
    const thetaDeg = ff.thetaDeg, phiDeg = ff.phiDeg, gain = ff.gain;
    const gainAt = (th, ph) => {
      // nearest theta row, linear phi interpolation helper
      let ti = 0, td = Infinity;
      for (let i = 0; i < thetaDeg.length; i++) {
        const d = Math.abs(thetaDeg[i] - th);
        if (d < td) { td = d; ti = i; }
      }
      const row = gain[ti] || [];
      let p0 = 0, p1 = 0, t = 0;
      if (phiDeg.length > 1) {
        const stepPhi = phiDeg.length > 1 ? (phiDeg[phiDeg.length - 1] - phiDeg[0]) / (phiDeg.length - 1) : 1;
        const idx = (ph - phiDeg[0]) / (stepPhi || 1);
        const i0 = clamp(Math.floor(idx), 0, phiDeg.length - 1);
        const i1 = clamp(i0 + 1, 0, phiDeg.length - 1);
        t = clamp(idx - i0, 0, 1);
        p0 = Number(row[i0]); p1 = Number(row[i1]);
      } else {
        p0 = Number(row[0]);
      }
      if (!Number.isFinite(p0)) p0 = gmax;
      if (!Number.isFinite(p1)) p1 = p0;
      return p0 + (p1 - p0) * t;
    };

    const verts = [];
    for (let i = 0; i < nt; i++) {
      const row = [];
      for (let j = 0; j < np; j++) {
        const gdb = gainAt(ths[i], phs[j]);
        const rel = clamp((gdb - gmax) / Math.abs(floorRelDb || 30), -1, 0);
        const lin = Math.pow(10, (gdb - gmax) / 10);
        const r = Math.max(floorLin, lin);
        const pr = project3D(ths[i], phs[j], r, yaw, pitch, cx, cy, scale);
        row.push({
          x: pr.x, y: pr.y, depth: pr.depth,
          lin: clamp01(lin > 1 ? 1 : lin),
          t: Math.pow(clamp01(lin), 0.45),
          gdb,
        });
      }
      verts.push(row);
    }

    const tris = [];
    for (let i = 0; i < nt - 1; i++) {
      for (let j = 0; j < np - 1; j++) {
        const a = verts[i][j], b = verts[i + 1][j], c = verts[i + 1][j + 1], d = verts[i][j + 1];
        tris.push({ v: [a, b, c], depth: (a.depth + b.depth + c.depth) / 3, t: (a.t + b.t + c.t) / 3 });
        tris.push({ v: [a, c, d], depth: (a.depth + c.depth + d.depth) / 3, t: (a.t + c.t + d.t) / 3 });
      }
    }
    tris.sort((p, q) => p.depth - q.depth);

    // faint reference rings and axes behind the lobe
    drawReferenceSphere(g, { cx, cy, scale, yaw, pitch });

    for (const tri of tris) {
      const v = tri.v;
      if (g.fillStyle !== undefined) g.fillStyle = beamHeatColor(clamp01(tri.t));
      if (g.strokeStyle !== undefined) g.strokeStyle = beamHeatColor(clamp01(tri.t * 0.8));
      if (g.lineWidth !== undefined) g.lineWidth = 0.35;
      if (typeof g.beginPath === 'function') g.beginPath();
      if (typeof g.moveTo === 'function') g.moveTo(v[0].x, v[0].y);
      if (typeof g.lineTo === 'function') {
        g.lineTo(v[1].x, v[1].y);
        g.lineTo(v[2].x, v[2].y);
      }
      if (typeof g.closePath === 'function') g.closePath();
      if (typeof g.fill === 'function') g.fill();
      if (typeof g.stroke === 'function') g.stroke();
    }

    // peak annotation
    const peakTheta = ff.peak && Number.isFinite(Number(ff.peak.theta)) ? Number(ff.peak.theta) : 0;
    const peakPhi = ff.peak && Number.isFinite(Number(ff.peak.phi)) ? Number(ff.peak.phi) : 0;
    const pr = project3D(peakTheta, peakPhi, Math.max(floorLin, 1), yaw, pitch, cx, cy, scale);
    if (typeof g.beginPath === 'function' && typeof g.arc === 'function') {
      g.beginPath();
      g.arc(pr.x, pr.y, 4, 0, Math.PI * 2);
      g.fillStyle = '#fff7d6';
      if (typeof g.fill === 'function') g.fill();
      g.strokeStyle = '#1b1b25';
      g.lineWidth = 1.5;
      if (typeof g.stroke === 'function') g.stroke();
    }
    if (typeof g.fillText === 'function') {
      g.fillStyle = '#fff7d6';
      g.font = `600 11px ${FONT}`;
      g.textAlign = 'left';
      g.textBaseline = 'middle';
      const peakDbi = ff.directivityDbi !== null && ff.directivityDbi !== undefined
        ? ff.directivityDbi
        : (ff.figures && ff.figures.peakDirectivityDbi !== null ? ff.figures.peakDirectivityDbi : gmax);
      g.fillText(`peak ${Number(peakDbi).toFixed(1)} dBi @ θ ${Number(peakTheta).toFixed(0)}°, φ ${Number(peakPhi).toFixed(0)}°`,
        clamp(pr.x + 8, 8, W - 140), clamp(pr.y - 10, 34, H - 12));
    }

    // title & legend
    if (typeof g.fillText === 'function') {
      g.fillStyle = COLORS.gold;
      g.font = `600 13px ${FONT}`;
      g.textAlign = 'left';
      g.textBaseline = 'alphabetic';
      const freq = ff.freqGHz !== null && ff.freqGHz !== undefined ? ` · ${Number(ff.freqGHz).toFixed(3)} GHz` : '';
      g.fillText(`Radiation pattern 3D${freq}${ff.synthetic ? ' (synthesised)' : ''}`, 14, 20);
      g.fillStyle = COLORS.muted;
      g.font = `10px ${FONT}`;
      g.textAlign = 'left';
      g.textBaseline = 'bottom';
      g.fillText(`${floorRelDb} dB floor · ${ths.length}×${phs.length} grid · drag-free software render`, 14, H - 7);
    }
    return { width: W, height: H, tris: tris.length, peak: { x: pr.x, y: pr.y } };
  }

  function drawReferenceSphere(g, { cx, cy, scale, yaw, pitch }) {
    const circle = freq => {
      const n = 72;
      if (typeof g.beginPath === 'function') g.beginPath();
      for (let i = 0; i <= n; i++) {
        const a = (i / n) * Math.PI * 2;
        const pr = project3D(90, a / DEG, 1, yaw, pitch, cx, cy, scale);
        if (i === 0) { if (typeof g.moveTo === 'function') g.moveTo(pr.x, pr.y); }
        else if (typeof g.lineTo === 'function') g.lineTo(pr.x, pr.y);
      }
      if (typeof g.strokeStyle !== 'undefined') g.strokeStyle = '#262633';
      if (g.lineWidth !== undefined) g.lineWidth = 1;
      if (typeof g.stroke === 'function') g.stroke();
    };
    // equator
    circle();
    // meridian rings
    for (const ph of [0, 90]) {
      if (typeof g.beginPath === 'function') g.beginPath();
      for (let t = 0; t <= 180; t += 6) {
        const pr = project3D(t, ph, 1, yaw, pitch, cx, cy, scale);
        if (t === 0) { if (typeof g.moveTo === 'function') g.moveTo(pr.x, pr.y); }
        else if (typeof g.lineTo === 'function') g.lineTo(pr.x, pr.y);
      }
      if (typeof g.strokeStyle !== 'undefined') g.strokeStyle = '#20202c';
      if (g.lineWidth !== undefined) g.lineWidth = 1;
      if (typeof g.stroke === 'function') g.stroke();
    }
    // z / vertical axis
    if (typeof g.beginPath === 'function') g.beginPath();
    const up = project3D(0, 0, 1.15, yaw, pitch, cx, cy, scale);
    const dn = project3D(180, 0, 1.15, yaw, pitch, cx, cy, scale);
    if (typeof g.moveTo === 'function') g.moveTo(up.x, up.y);
    if (typeof g.lineTo === 'function') g.lineTo(dn.x, dn.y);
    if (typeof g.strokeStyle !== 'undefined') g.strokeStyle = '#2d2d3a';
    if (g.lineWidth !== undefined) g.lineWidth = 1;
    if (typeof g.stroke === 'function') g.stroke();
  }

  /**
   * Animate the 3D pattern by sweeping yaw via requestAnimationFrame.
   * Returns a stop() function. Draws once and returns a no-op when there is no
   * window/requestAnimationFrame (e.g. node tests).
   */
  function startPattern3D(canvas, ff, opts) {
    opts = Object.assign({}, opts || {});
    const raf = (typeof globalThis !== 'undefined' && typeof globalThis.requestAnimationFrame === 'function')
      ? globalThis.requestAnimationFrame.bind(globalThis)
      : (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function'
        ? window.requestAnimationFrame.bind(window) : null);
    const caf = (typeof globalThis !== 'undefined' && typeof globalThis.cancelAnimationFrame === 'function')
      ? globalThis.cancelAnimationFrame.bind(globalThis)
      : (typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function'
        ? window.cancelAnimationFrame.bind(window) : null);
    if (!raf) {
      drawPattern3D(canvas, ff, opts);
      return function stop() {};
    }
    let stopped = false;
    let id = null;
    let phase = Number.isFinite(Number(opts.phase)) ? Number(opts.phase)
      : (Number.isFinite(Number(opts.yaw)) ? Number(opts.yaw) : 0.6);
    const speed = Number.isFinite(Number(opts.speed)) ? Number(opts.speed) : 0.012;
    const last = { t: null };
    const frame = now => {
      if (stopped) return;
      if (last.t === null) last.t = now;
      const dt = Math.min(0.1, Math.max(0, (now - last.t) / 1000));
      last.t = now;
      phase += speed * dt * 60;
      const o = Object.assign({}, opts, { phase, yaw: phase });
      drawPattern3D(canvas, ff, o);
      id = raf(frame);
    };
    id = raf(frame);
    return function stop() {
      stopped = true;
      if (id !== null && caf) caf(id);
      id = null;
    };
  }

  return {
    version: '1.0.0',
    normalizeFarField,
    cut,
    radiationMetrics,
    drawPolarCuts,
    drawPattern3D,
    startPattern3D,
    beamHeatColor,
  };
});
