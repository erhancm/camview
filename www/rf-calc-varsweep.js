/* CAMView — rf-calc-varsweep: sweep one microstrip parameter over a range.
 *
 * Sweeps substrate height h (mm), permittivity er, trace width w (mm) or
 * frequency f0 (GHz) through the microstrip width->Z0/εeff model, or lets the
 * studio sweep any shared variable through the width/frequency fields (via
 * sampleValues + rowFor). Rows feed a table and an inline SVG chart of Z0 and
 * εeff versus the swept value. Pure; no DOM. Classic script and require().
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./rf-calc-microstrip.js'));
  else root.RfCalcVarSweep = factory(root.RfCalcMicrostrip);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (M) {
  'use strict';

  // Built-in parameters that map to the microstrip model; any other name is
  // a shared calculator variable evaluated through the field expressions.
  const SWEEP_VARS = {
    h: { key: 'hMm', label: 'h (mm)', unit: 'mm', title: 'substrate height' },
    er: { key: 'er', label: 'εr', unit: '', title: 'relative permittivity' },
    w: { key: 'widthMm', label: 'W (mm)', unit: 'mm', title: 'trace width' },
    f0: { key: 'f0GHz', label: 'f₀ (GHz)', unit: 'GHz', title: 'frequency' },
  };
  const ALIASES = {
    height: 'h', epsr: 'er', 'εr': 'er', er_r: 'er',
    width: 'w', f: 'f0', freq: 'f0', frequency: 'f0',
  };

  // Canonical built-in name (h/er/w/f0), or '' when the name is a user
  // variable / unknown label.
  function normalizeName(raw) {
    const s = String(raw == null ? '' : raw).trim().toLowerCase().replace(/\s+/g, '');
    if (!s) return '';
    const n = ALIASES[s] || s;
    return Object.prototype.hasOwnProperty.call(SWEEP_VARS, n) ? n : '';
  }

  function labelFor(name) {
    const n = normalizeName(name);
    return n ? SWEEP_VARS[n].label : String(name == null ? '' : name);
  }

  // Evenly spaced sample values from..to inclusive (2–101 points).
  function sampleValues(from, to, n) {
    const a = +from, b = +to, count = Math.round(+n);
    if (!Number.isFinite(a) || !Number.isFinite(b)) throw new Error('Sweep range must be numbers.');
    if (!(b > a)) throw new Error('Sweep range must satisfy from < to.');
    if (!Number.isFinite(count) || count < 2 || count > 101) throw new Error('Sweep needs 2 to 101 points.');
    const out = [];
    for (let i = 0; i < count; i++) out.push(a + (b - a) * i / (count - 1));
    return out;
  }

  // One microstrip row for a fixed width/substrate/frequency and the swept value.
  function rowFor(o) {
    if (!M || !M.fromWidth) throw new Error('Microstrip helper module not loaded.');
    const value = +o.value;
    const r = M.fromWidth({ widthMm: +o.widthMm, f0GHz: +o.f0GHz, er: +o.er, hMm: +o.hMm });
    return {
      value, widthMm: r.widthMm, z0: r.z0, epsEff: r.epsEff,
      wOverH: r.uOverH, lambdaGMm: r.lambdaGMm, quarterMm: r.quarterMm,
    };
  }

  // Sweep a built-in model parameter through the microstrip model.
  function sweepVariation(opts) {
    const o = opts || {};
    const name = normalizeName(o.name);
    if (!name) throw new Error('Sweep variable must be one of h, er, w or f0.');
    const base = { er: +o.er, hMm: +o.hMm, widthMm: +o.widthMm, f0GHz: +o.f0GHz };
    if (!(base.er >= 1)) throw new Error('Relative permittivity must be at least 1.');
    if (!(base.hMm > 0)) throw new Error('Substrate height must be greater than zero.');
    if (!(base.widthMm > 0)) throw new Error('Trace width must be greater than zero.');
    if (!(base.f0GHz > 0)) throw new Error('Frequency must be greater than zero.');
    const values = sampleValues(o.from, o.to, o.n == null ? 13 : o.n);
    const key = SWEEP_VARS[name].key;
    return values.map(v => {
      const args = Object.assign({}, base, { [key]: v });
      try {
        return rowFor(Object.assign({ value: v }, args));
      } catch (e) {
        throw new Error(v + ': ' + (e && e.message ? e.message : e));
      }
    });
  }

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function fmt(v, digits) {
    if (!Number.isFinite(v)) throw new Error('Sweep chart received a non-finite value.');
    return v.toFixed(digits == null ? 2 : digits);
  }

  // Inline SVG: two panels sharing the swept-value x-axis — Z0 (Ω) and εeff.
  function chartSvg(opts) {
    const o = opts || {};
    const rows = o.rows;
    if (!Array.isArray(rows) || rows.length < 2) throw new Error('Variable sweep chart needs at least two points.');
    const label = o.label || labelFor(o.name);
    const W = +o.width || 264, H = +o.height || 128;
    const gap = 14, padL = 24, padR = 7, padT = 17, padB = 16;
    const pw = (W - gap) / 2;
    const panels = [
      { key: 'z0', name: 'Z₀ (Ω)', color: '#5ad1ff' },
      { key: 'epsEff', name: 'εeff', color: '#f0b429' },
    ];
    const v0 = +rows[0].value, v1 = +rows[rows.length - 1].value;
    if (!(v1 > v0)) throw new Error('Variable sweep chart x range must increase.');
    let svg = `<svg class="st-sweep-chart" viewBox="0 0 ${fmt(W, 0)} ${fmt(H, 0)}" role="img" aria-label="Microstrip impedance and effective permittivity versus ${esc(label)}">`;
    panels.forEach((p, pi) => {
      const x0 = pi * (pw + gap);
      const plotW = pw - padL - padR, plotH = H - padT - padB;
      let lo = Infinity, hi = -Infinity;
      for (const pt of rows) {
        const v = +pt[p.key];
        if (!Number.isFinite(v)) throw new Error('Sweep chart received a non-finite value.');
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      if (!(hi > lo)) hi = lo + 1;
      const pad = (hi - lo) * 0.08;
      lo -= pad; hi += pad;
      const px = v => x0 + padL + (v - v0) / (v1 - v0) * plotW;
      const py = v => padT + (hi - v) / (hi - lo) * plotH;
      svg += `<rect x="${fmt(x0, 1)}" y="0.5" width="${fmt(pw, 1)}" height="${fmt(H - 1, 1)}" rx="3" fill="#0c1119" stroke="#1f2939"/>`;
      svg += `<text x="${fmt(x0 + padL, 1)}" y="11" font-size="8.5" fill="#cfe0f5" font-family="system-ui,sans-serif">${p.name}</text>`;
      for (let g = 0; g <= 2; g++) {
        const y = padT + plotH * g / 2;
        svg += `<line x1="${fmt(x0 + padL, 1)}" y1="${fmt(y, 1)}" x2="${fmt(x0 + padL + plotW, 1)}" y2="${fmt(y, 1)}" stroke="#1a2433" stroke-width="0.7"/>`;
      }
      const pts = rows.map(pt => `${fmt(px(+pt.value), 1)},${fmt(py(+pt[p.key]), 1)}`).join(' ');
      svg += `<polyline data-series="${p.key}" fill="none" stroke="${p.color}" stroke-width="1.5" stroke-linejoin="round" points="${pts}"/>`;
      svg += `<text x="${fmt(x0 + padL, 1)}" y="${fmt(H - 3, 1)}" font-size="7.5" fill="#7f8fa6" font-family="system-ui,sans-serif">${esc(fmt(v0, 2))}</text>`;
      svg += `<text x="${fmt(x0 + padL + plotW, 1)}" y="${fmt(H - 3, 1)}" text-anchor="end" font-size="7.5" fill="#7f8fa6" font-family="system-ui,sans-serif">${esc(fmt(v1, 2))}</text>`;
      svg += `<text x="${fmt(x0 + padL + plotW, 1)}" y="${fmt(padT + 2, 1)}" text-anchor="end" font-size="7.5" fill="${p.color}" font-family="system-ui,sans-serif">${fmt(hi, 1)}</text>`;
      svg += `<text x="${fmt(x0 + padL + plotW, 1)}" y="${fmt(padT + plotH, 1)}" text-anchor="end" font-size="7.5" fill="${p.color}" font-family="system-ui,sans-serif">${fmt(lo, 1)}</text>`;
    });
    svg += '</svg>';
    return svg;
  }

  return { SWEEP_VARS, normalizeName, labelFor, sampleValues, rowFor, sweepVariation, chartSvg };
});
