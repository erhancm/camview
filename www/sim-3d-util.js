/* CAMView — sim-3d-util: pure helpers for the 3D full-wave result view.
 *
 * No DOM and no dependencies: the browser module (sim-3d-view.js), the dialog
 * (app-sim-3d.js) and the Node unit tests all share these. They cover length
 * parsing, the field colour scales (the same sRGB stops the bundled workbench
 * uses), field-map / cut-plane extraction from the compacted bridge result,
 * and the CSV exports.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Sim3DUtil = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // ---------- units / formatting ----------
  const LEN_RE = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*([a-zA-Z]*)\s*$/i;
  // mm, mil, inch; a unitless length is read as mm (the project builder writes mm).
  function parseLen(value, fallback = 0) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : fallback;
    if (typeof value !== 'string') return fallback;
    const m = value.match(LEN_RE);
    if (!m) return fallback;
    const x = +m[1];
    if (!Number.isFinite(x)) return fallback;
    const u = (m[2] || 'mm').toLowerCase();
    if (u === 'mm' || u === '') return x;
    if (u === 'mil' || u === 'mils') return x * 0.0254;
    if (u === 'in' || u === 'inch' || u === 'inches') return x * 25.4;
    if (u === 'cm') return x * 10;
    if (u === 'um' || u === 'µm') return x / 1000;
    return x;
  }

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const dbOf = (re, im) => 20 * Math.log10(Math.max(1e-12, Math.hypot(re || 0, im || 0)));
  const degOf = (re, im) => (Math.atan2(im || 0, re || 0) * 180) / Math.PI;

  // ---------- colour scales ----------
  // |E|, |J| and directivity: blue to red through cyan, green and yellow.
  const MAGNITUDE_STOPS = [
    [0.0, [0.16, 0.25, 0.78]],
    [0.25, [0.13, 0.62, 0.87]],
    [0.5, [0.27, 0.76, 0.4]],
    [0.75, [0.96, 0.83, 0.26]],
    [1.0, [0.9, 0.24, 0.18]],
  ];
  // Signed fields (Ez or a field component at an instant): blue negative,
  // dark at zero, red positive.
  const SIGNED_STOPS = [
    [0.0, [0.3, 0.55, 1.0]],
    [0.5, [0.1, 0.11, 0.13]],
    [1.0, [1.0, 0.36, 0.25]],
  ];
  const MAGNITUDE_RANGE_DB = 30;
  const NORMALISE_PERCENTILE = 0.98;
  const srgbToLinear = c => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

  function sampleStops(stops, x) {
    let s = 1;
    while (s < stops.length - 1 && x > stops[s][0]) s++;
    const [p0, c0] = stops[s - 1];
    const [p1, c1] = stops[s];
    const w = clamp((x - p0) / (p1 - p0), 0, 1);
    return [0, 1, 2].map(k => c0[k] + (c1[k] - c0[k]) * w);
  }
  function linearLut(stops) {
    const lut = new Float32Array(256 * 3);
    for (let n = 0; n < 256; n++) {
      const rgb = sampleStops(stops, n / 255);
      for (let k = 0; k < 3; k++) lut[n * 3 + k] = srgbToLinear(rgb[k]);
    }
    return lut;
  }
  function scaleCss(stops) {
    const parts = stops.map(([p, [r, g, b]]) => `rgb(${Math.round(r * 255)} ${Math.round(g * 255)} ${Math.round(b * 255)}) ${p * 100}%`);
    return `linear-gradient(to top, ${parts.join(', ')})`;
  }

  /** The `p` percentile of values (0..1), ignoring non-finite entries. */
  function percentile(values, p) {
    const a = [];
    for (let n = 0; n < values.length; n++) {
      const v = values[n];
      if (Number.isFinite(v)) a.push(Math.abs(v));
    }
    if (!a.length) return 1;
    a.sort((x, y) => x - y);
    const idx = clamp(Math.round(p * (a.length - 1)), 0, a.length - 1);
    return a[idx] || 1;
  }

  // ---------- field planes (Ez / surface current) ----------
  /** The field plane at `index` from a compacted result, or null. */
  function fieldPlane(fields, index) {
    const planes = fields && fields.planes;
    if (!planes || !planes.length) return null;
    return planes[clamp(Math.round(index || 0), 0, planes.length - 1)] || null;
  }
  /** Grid bounds inside the CPML, in node indices, for the full field plane grid. */
  function planeRange(fields) {
    const nx = (fields.xMm || []).length, ny = (fields.yMm || []).length;
    const p = fields.pml || { xLow: 0, xHigh: 0, yLow: 0, yHigh: 0 };
    return {
      i0: clamp(p.xLow || 0, 0, Math.max(0, nx - 1)),
      i1: clamp(nx - 1 - (p.xHigh || 0), 0, Math.max(0, nx - 1)),
      j0: clamp(p.yLow || 0, 0, Math.max(0, ny - 1)),
      j1: clamp(ny - 1 - (p.yHigh || 0), 0, Math.max(0, ny - 1)),
    };
  }

  // ---------- field volume cuts (compact, downsampled) ----------
  const CUT_COMPONENTS = ['ex', 'ey', 'ez', 'hx', 'hy', 'hz'];
  const CUT_IN_PLANE = { x: ['y', 'z'], y: ['x', 'z'], z: ['x', 'y'] };
  const CUT_AXES = ['x', 'y', 'z'];

  function cutRange(volume, axis) {
    const coords = axis === 'x' ? volume.xMm : axis === 'y' ? volume.yMm : volume.zMm;
    const r = volume.cutRange && volume.cutRange[axis];
    if (!coords || !coords.length) return { coords: [], minMm: 0, maxMm: 0 };
    if (!r) return { coords, minMm: coords[0], maxMm: coords[coords.length - 1] };
    const [lo, hi] = r;
    const keep = [];
    for (let n = 0; n < coords.length; n++) if (coords[n] >= lo - 1e-9 && coords[n] <= hi + 1e-9) keep.push(n);
    const use = keep.length ? keep : coords.map((_, n) => n);
    return {
      coords: Float32Array.from(use, n => coords[n]),
      indices: Int32Array.from(use),
      minMm: coords[use[0]],
      maxMm: coords[use[use.length - 1]],
    };
  }
  function nearestCutIndex(volume, axis, mm) {
    const r = cutRange(volume, axis);
    if (!r.coords.length) return { ...r, index: 0, atMm: 0 };
    let best = 0;
    for (let n = 1; n < r.coords.length; n++) if (Math.abs(r.coords[n] - mm) < Math.abs(r.coords[best] - mm)) best = n;
    return { ...r, index: best, atMm: r.coords[best] };
  }

  /**
   * A cut through the compacted field volume. Returns a grid with either a
   * magnitude (|E|, |H|) or a complex phasor (a single component), plus the
   * in-plane coordinates. `atMm` snaps to the nearest kept node.
   */
  function fieldCut(volume, frequencyIndex, axis, atMm, quantity) {
    if (!volume || !volume.data || !volume.data.length) return null;
    if (axis !== 'x' && axis !== 'y' && axis !== 'z') return null;
    const fi = clamp(Math.round(frequencyIndex || 0), 0, Math.min(volume.data.length, volume.frequencies || volume.data.length) - 1);
    const data = volume.data[fi];
    if (!data) return null;
    const pick = axis === 'x' ? nearestCutIndex(volume, 'x', atMm)
      : axis === 'y' ? nearestCutIndex(volume, 'y', atMm) : nearestCutIndex(volume, 'z', atMm);
    if (!pick.coords.length) return null;
    const [uAxis, vAxis] = CUT_IN_PLANE[axis];
    const uRange = cutRange(volume, uAxis), vRange = cutRange(volume, vAxis);
    const uCoords = uRange.coords, vCoords = vRange.coords;
    const uIdx = uRange.indices || uCoords.map((_, n) => n);
    const vIdx = vRange.indices || vCoords.map((_, n) => n);
    const nAxis = pick.indices ? pick.indices[pick.index] : pick.index;
    const cols = uCoords.length, rows = vCoords.length;
    const dims = volume.shape || [volume.xMm.length, volume.yMm.length, volume.zMm.length];
    const [nx, ny] = dims;
    const out = {
      axis, atMm: pick.atMm, uAxis, vAxis,
      uMm: Float32Array.from(uCoords), vMm: Float32Array.from(vCoords),
      cols, rows, quantity, magnitude: null, phasor: null,
      signed: quantity !== 'e' && quantity !== 'h',
    };
    const q = quantity || 'e';
    if (q === 'e' || q === 'h') {
      const bits = q === 'e' ? ['ex', 'ey', 'ez'] : ['hx', 'hy', 'hz'];
      const mag = new Float32Array(cols * rows);
      for (let b = 0; b < rows; b++) {
        for (let a = 0; a < cols; a++) {
          const n = { x: 0, y: 0, z: 0 };
          n[axis] = nAxis; n[uAxis] = uIdx[a]; n[vAxis] = vIdx[b];
          const flat = n.x + nx * (n.y + ny * n.z);
          let s2 = 0;
          for (const name of bits) {
            const c = data[name];
            if (!c) continue;
            const re = c.re[flat] || 0, im = c.im[flat] || 0;
            s2 += re * re + im * im;
          }
          mag[a + cols * b] = Math.sqrt(s2);
        }
      }
      out.magnitude = mag;
      return out;
    }
    if (!CUT_COMPONENTS.includes(q)) return null;
    const comp = data[q];
    if (!comp) return null;
    const re = new Float32Array(cols * rows), im = new Float32Array(cols * rows);
    for (let b = 0; b < rows; b++) {
      for (let a = 0; a < cols; a++) {
        const n = { x: 0, y: 0, z: 0 };
        n[axis] = nAxis; n[uAxis] = uIdx[a]; n[vAxis] = vIdx[b];
        const flat = n.x + nx * (n.y + ny * n.z);
        re[a + cols * b] = comp.re[flat] || 0;
        im[a + cols * b] = comp.im[flat] || 0;
      }
    }
    out.phasor = { re, im };
    return out;
  }

  function cutQuantityLabel(q) {
    return q === 'e' ? '|E|' : q === 'h' ? '|H|' : q ? q[0].toUpperCase() + q.slice(1) : '';
  }
  function cutAxisLabel(axis) {
    return (CUT_IN_PLANE[axis] || ['x', 'y']).join('').toUpperCase();
  }

  // ---------- CSV exports ----------
  function csvSParams(r) {
    if (!r || !r.s || !r.s.fGHz) return '';
    const s = r.s, n = (r.portIds || []).length;
    const cols = [];
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const re = s.re && s.re[i] && s.re[i][j], im = s.im && s.im[i] && s.im[i][j];
        if (!re || !im) continue;
        const z0 = Array.isArray(r.z0) ? r.z0 : [];
        const reference = z0[i] === z0[j] ? `${z0[i]} ohm` : `${z0[i]}/${z0[j]} ohm`;
        const name = `S${i + 1}${j + 1}`;
        cols.push({ name: `${name} dB (${reference})`, values: Array.from(re, (x, m) => dbOf(x, im[m])) });
        cols.push({ name: `${name} deg (${reference})`, values: Array.from(re, (x, m) => degOf(x, im[m])) });
      }
    }
    for (const run of r.runs || []) {
      const suffix = (r.runs || []).length > 1 ? ` ${run.portId}` : '';
      if (run.spectrum && run.spectrum.zRe) cols.push({ name: `Re Z${suffix} ohm`, values: run.spectrum.zRe });
      if (run.spectrum && run.spectrum.zIm) cols.push({ name: `Im Z${suffix} ohm`, values: run.spectrum.zIm });
    }
    const quote = x => (/[",\n]/.test(x) ? `"${String(x).replace(/"/g, '""')}"` : x);
    const lines = [['f GHz', ...cols.map(c => c.name)].map(quote).join(',')];
    for (let m = 0; m < s.fGHz.length; m++) {
      lines.push([Number(s.fGHz[m]).toFixed(6), ...cols.map(c => Number(c.values[m]).toPrecision(8))].join(','));
    }
    return lines.join('\n') + '\n';
  }

  /** Node-by-node field table for one field frequency: Ez, Jx/Jy and the copper mask. */
  function csvFields(r, frequencyIndex) {
    const fields = r && r.fields;
    const plane = fieldPlane(fields, frequencyIndex);
    if (!plane) return '';
    const x = fields.xMm || [], y = fields.yMm || [];
    const nx = x.length, ny = y.length;
    const ez = plane.ez || { re: [], im: [] }, jx = plane.jx || { re: [], im: [] }, jy = plane.jy || { re: [], im: [] };
    const mask = fields.copperMask || [];
    const header = `x_mm,y_mm,ez_re,ez_im,ez_mag,jx_re,jx_im,jy_re,jy_im,j_mag,copper`;
    const num = v => (Number.isFinite(+v) ? (+v).toPrecision(8) : '0');
    const lines = [header];
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const c = i + nx * j;
        const ezr = ez.re ? ez.re[c] || 0 : 0, ezi = ez.im ? ez.im[c] || 0 : 0;
        const jxr = jx.re ? jx.re[c] || 0 : 0, jxi = jx.im ? jx.im[c] || 0 : 0;
        const jyr = jy.re ? jy.re[c] || 0 : 0, jyi = jy.im ? jy.im[c] || 0 : 0;
        lines.push([
          num(x[i]), num(y[j]), num(ezr), num(ezi), num(Math.hypot(ezr, ezi)),
          num(jxr), num(jxi), num(jyr), num(jyi), num(Math.hypot(jxr, jxi, jyr, jyi)),
          mask[c] ? 1 : 0,
        ].join(','));
      }
    }
    return lines.join('\n') + '\n';
  }

  /** CSV of a far-field entry's E/H plane cuts (co and cross polar directivity, dBi). */
  function csvFarField(entry) {
    if (!entry || !entry.cuts) return '';
    const e = entry.cuts.ePlane, h = entry.cuts.hPlane;
    const rows = Math.max(e ? e.angleDeg.length : 0, h ? h.angleDeg.length : 0);
    const get = (cut, key, i) => (cut && cut[key] && i < cut[key].length ? cut[key][i] : '');
    const lines = ['angle_deg,E_co_dbi,E_cross_dbi,H_co_dbi,H_cross_dbi'];
    for (let i = 0; i < rows; i++) {
      const angle = get(e, 'angleDeg', i) !== '' ? get(e, 'angleDeg', i) : get(h, 'angleDeg', i);
      lines.push([
        Number(angle).toFixed(2),
        get(e, 'coDb', i) === '' ? '' : Number(get(e, 'coDb', i)).toFixed(3),
        get(e, 'crossDb', i) === '' ? '' : Number(get(e, 'crossDb', i)).toFixed(3),
        get(h, 'coDb', i) === '' ? '' : Number(get(h, 'coDb', i)).toFixed(3),
        get(h, 'crossDb', i) === '' ? '' : Number(get(h, 'crossDb', i)).toFixed(3),
      ].join(','));
    }
    return lines.join('\n') + '\n';
  }

  return {
    parseLen, clamp, dbOf, degOf,
    MAGNITUDE_STOPS, SIGNED_STOPS, MAGNITUDE_RANGE_DB, NORMALISE_PERCENTILE,
    linearLut, scaleCss, srgbToLinear, percentile,
    fieldPlane, planeRange,
    CUT_COMPONENTS, CUT_IN_PLANE, cutRange, nearestCutIndex, fieldCut, cutQuantityLabel, cutAxisLabel,
    csvSParams, csvFields, csvFarField,
  };
});
