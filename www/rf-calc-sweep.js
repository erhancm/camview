/* CAMView — rf-calc-sweep: microstrip impedance sweep table + inline SVG chart.
 *
 * For a stackup substrate (er, h) at f0, solve the trace width for a range of
 * target impedances (default 25–150 Ω) with the Hammerstad-Jensen width
 * formula (RfCalcQwt.widthForZ), then report Z0, w/h, εeff, λg and λg/4 per
 * row. A densely sampled curve feeds a pure inline SVG chart (width and λg
 * vs impedance) for the RF calculator card.
 *
 * Pure; no DOM. Classic script (window.RfCalcSweep) and require() in Node.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./rf-calc-qwt.js'));
  else root.RfCalcSweep = factory(root.RfCalcQwt);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Q) {
  'use strict';

  const C0_MM_GHZ = 299.792458; // speed of light in mm*GHz
  const DEFAULT_TARGETS = [25, 30, 40, 50, 60, 75, 90, 100, 120, 150];
  const DEFAULT_Z_MIN = 25;
  const DEFAULT_Z_MAX = 150;

  function checkSubstrate(er, hMm, f0GHz) {
    if (!(er >= 1)) throw new Error('Relative permittivity must be at least 1.');
    if (!(hMm > 0)) throw new Error('Substrate height must be greater than zero.');
    if (!(f0GHz > 0)) throw new Error('Frequency must be greater than zero.');
    if (!Q || !Q.widthForZ || !Q.microstripZ0 || !Q.microstripEpsEff) {
      throw new Error('Microstrip helper module not loaded.');
    }
  }

  function rowForZ(z0, er, hMm, f0GHz) {
    const widthMm = Q.widthForZ(z0, er, hMm);
    const epsEff = Q.microstripEpsEff(widthMm, hMm, er);
    const actualZ0 = Q.microstripZ0(widthMm, hMm, er);
    const lambda0Mm = C0_MM_GHZ / f0GHz;
    const lambdaGMm = lambda0Mm / Math.sqrt(epsEff);
    return {
      targetZ: z0, z0: actualZ0, widthMm,
      wOverH: widthMm / hMm, epsEff,
      lambda0Mm, lambdaGMm, quarterMm: lambdaGMm / 4,
    };
  }

  // Table rows at a list of target impedances (Ω).
  function sweepTargets(opts) {
    const o = opts || {};
    const er = +o.er, hMm = +o.hMm, f0GHz = +o.f0GHz;
    checkSubstrate(er, hMm, f0GHz);
    const targets = Array.isArray(o.targets) && o.targets.length ? o.targets : DEFAULT_TARGETS;
    const rows = [];
    for (const t of targets) {
      const z = +t;
      if (!(z > 0)) throw new Error('Target impedance must be greater than zero.');
      rows.push(rowForZ(z, er, hMm, f0GHz));
    }
    return rows;
  }

  // Dense curve from zMin to zMax (Ω), n points, for the chart.
  function sweepCurve(opts) {
    const o = opts || {};
    const er = +o.er, hMm = +o.hMm, f0GHz = +o.f0GHz;
    checkSubstrate(er, hMm, f0GHz);
    const zMin = o.zMin == null ? DEFAULT_Z_MIN : +o.zMin;
    const zMax = o.zMax == null ? DEFAULT_Z_MAX : +o.zMax;
    const n = o.n == null ? 26 : Math.round(+o.n);
    if (!(zMin > 0) || !(zMax > zMin)) throw new Error('Sweep range must satisfy 0 < zMin < zMax.');
    if (!(n >= 2)) throw new Error('Sweep needs at least two points.');
    const pts = [];
    for (let i = 0; i < n; i++) {
      const z = zMin + (zMax - zMin) * i / (n - 1);
      pts.push(rowForZ(z, er, hMm, f0GHz));
    }
    return pts;
  }

  function fmt(v, digits) {
    if (!Number.isFinite(v)) throw new Error('Sweep chart received a non-finite value.');
    return v.toFixed(digits == null ? 2 : digits);
  }

  // Inline SVG: two small panels sharing the impedance x-axis — width (mm)
  // and guided wavelength λg (mm).
  function chartSvg(opts) {
    const o = opts || {};
    const curve = o.curve;
    if (!Array.isArray(curve) || curve.length < 2) throw new Error('Sweep chart needs at least two points.');
    const W = +o.width || 264, H = +o.height || 128;
    const gap = 14, padL = 24, padR = 7, padT = 17, padB = 16;
    const pw = (W - gap) / 2;
    const panels = [
      { key: 'widthMm', name: 'Width (mm)', color: '#5ad1ff' },
      { key: 'lambdaGMm', name: 'λg (mm)', color: '#f0b429' },
    ];
    const z0 = curve[0].targetZ, z1 = curve[curve.length - 1].targetZ;
    if (!(z1 > z0)) throw new Error('Sweep chart x range must increase.');
    let svg = `<svg class="st-sweep-chart" viewBox="0 0 ${fmt(W, 0)} ${fmt(H, 0)}" role="img" aria-label="Microstrip width and guided wavelength versus impedance">`;

    panels.forEach((p, pi) => {
      const x0 = pi * (pw + gap);
      const plotW = pw - padL - padR, plotH = H - padT - padB;
      let lo = Infinity, hi = -Infinity;
      for (const pt of curve) {
        const v = +pt[p.key];
        if (!Number.isFinite(v)) throw new Error('Sweep chart received a non-finite value.');
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      if (!(hi > lo)) hi = lo + 1;
      const pad = (hi - lo) * 0.08;
      lo -= pad; hi += pad;
      const px = z => x0 + padL + (z - z0) / (z1 - z0) * plotW;
      const py = v => padT + (hi - v) / (hi - lo) * plotH;

      svg += `<rect x="${fmt(x0, 1)}" y="0.5" width="${fmt(pw, 1)}" height="${fmt(H - 1, 1)}" rx="3" fill="#0c1119" stroke="#1f2939"/>`;
      svg += `<text x="${fmt(x0 + padL, 1)}" y="11" font-size="8.5" fill="#cfe0f5" font-family="system-ui,sans-serif">${p.name}</text>`;
      for (let g = 0; g <= 2; g++) {
        const y = padT + plotH * g / 2;
        svg += `<line x1="${fmt(x0 + padL, 1)}" y1="${fmt(y, 1)}" x2="${fmt(x0 + padL + plotW, 1)}" y2="${fmt(y, 1)}" stroke="#1a2433" stroke-width="0.7"/>`;
      }
      const pts = curve.map(pt => `${fmt(px(+pt.targetZ), 1)},${fmt(py(+pt[p.key]), 1)}`).join(' ');
      svg += `<polyline data-series="${p.key}" fill="none" stroke="${p.color}" stroke-width="1.5" stroke-linejoin="round" points="${pts}"/>`;
      svg += `<text x="${fmt(x0 + padL, 1)}" y="${fmt(H - 3, 1)}" font-size="7.5" fill="#7f8fa6" font-family="system-ui,sans-serif">${fmt(z0, 0)} Ω</text>`;
      svg += `<text x="${fmt(x0 + padL + plotW, 1)}" y="${fmt(H - 3, 1)}" text-anchor="end" font-size="7.5" fill="#7f8fa6" font-family="system-ui,sans-serif">${fmt(z1, 0)} Ω</text>`;
      svg += `<text x="${fmt(x0 + padL + plotW, 1)}" y="${fmt(padT + 2, 1)}" text-anchor="end" font-size="7.5" fill="${p.color}" font-family="system-ui,sans-serif">${fmt(hi, 1)}</text>`;
      svg += `<text x="${fmt(x0 + padL + plotW, 1)}" y="${fmt(padT + plotH, 1)}" text-anchor="end" font-size="7.5" fill="${p.color}" font-family="system-ui,sans-serif">${fmt(lo, 1)}</text>`;
    });

    svg += '</svg>';
    return svg;
  }

  return {
    DEFAULT_TARGETS, DEFAULT_Z_MIN, DEFAULT_Z_MAX,
    sweepTargets, sweepCurve, chartSvg,
  };
});
