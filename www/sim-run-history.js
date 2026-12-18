/* CAMView — sim-run-history: stored RF 2D analysis runs and comparison helpers.
 *
 * Pure (no DOM): snapshot a solved 2D result into a compact, persistable record,
 * keep the last few runs (deduplicating identical ones), and compare two runs
 * (metric deltas, shared-band sweep overlay and max S-parameter deviation).
 * The UI wiring lives in app-sim-studio.js and sim-run-panel.js.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SimRunHistory = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MAX_RUNS = 8;
  const MAX_SWEEP = 64;
  const MAX_ID = 80;

  const METRICS = [
    { key: 'z0', label: 'Z₀ (first section)', unit: 'Ω', digits: 2 },
    { key: 'epsEff', label: 'εeff', unit: '', digits: 3 },
    { key: 'lengthMm', label: 'Routed length', unit: 'mm', digits: 2 },
    { key: 'ilDb', label: 'Insertion loss @ fmax', unit: 'dB', digits: 2, lowerBetter: true },
    { key: 'rlDb', label: 'Return loss @ fmax', unit: 'dB', digits: 1, higherBetter: true },
    { key: 'delayPs', label: 'Ideal delay', unit: 'ps', digits: 1 },
    { key: 'zDiff', label: 'Differential Z', unit: 'Ω', digits: 1 },
  ];

  function num(v) { return Number.isFinite(+v) ? +v : null; }
  function r6(v) { return v == null ? '' : (+v).toPrecision(6); }
  function hash(s) {
    let h = 0x811c9dc5;
    const t = String(s == null ? '' : s);
    for (let i = 0; i < t.length; i++) {
      h ^= t.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  }
  function dbOf(re, im) {
    const a = num(re), b = num(im);
    if (a == null || b == null) return null;
    return 20 * Math.log10(Math.max(Math.hypot(a, b), 1e-12));
  }

  function signature(entry) {
    if (!entry) return '';
    const metrics = METRICS.map(m => m.key + '=' + r6(entry[m.key])).join(',');
    return [entry.label || '', entry.lineName || '', entry.stack || '',
      r6(entry.fmin), r6(entry.fmax), r6(entry.points), r6(entry.portZ),
      r6(entry.roughUm), r6(entry.tempC), metrics, entry.verdict || ''].join('|');
  }

  function downsampleIndices(n, max) {
    if (n <= max) return Array.from({ length: n }, (_, i) => i);
    const out = [];
    for (let i = 0; i < max; i++) out.push(Math.round(i * (n - 1) / (max - 1)));
    return out;
  }

  function compactSweep(r) {
    const sw = r && r.sweep;
    if (!sw || !Array.isArray(sw.freq) || !sw.freq.length) return null;
    const idx = downsampleIndices(sw.freq.length, MAX_SWEEP);
    const freq = idx.map(i => num(sw.freq[i]));
    if (freq.some(v => v == null)) return null;
    const s21r = Array.isArray(sw.s21r) ? sw.s21r : null;
    const s21i = Array.isArray(sw.s21i) ? sw.s21i : null;
    const s11r = Array.isArray(sw.s11r) ? sw.s11r : null;
    const s11i = Array.isArray(sw.s11i) ? sw.s11i : null;
    const s21 = s21r && s21i ? idx.map(i => dbOf(s21r[i], s21i[i])) : null;
    const s11 = s11r && s11i ? idx.map(i => dbOf(s11r[i], s11i[i])) : null;
    return { freq, s21, s11 };
  }

  function sanitizeSweep(sw) {
    if (!sw || typeof sw !== 'object') return null;
    if (!Array.isArray(sw.freq) || sw.freq.length < 2) return null;
    const clean = arr => {
      if (!Array.isArray(arr) || arr.length !== sw.freq.length) return null;
      const out = arr.map(v => num(v));
      return out.some(v => v != null) ? out : null;
    };
    const s21 = clean(sw.s21), s11 = clean(sw.s11);
    const freq = sw.freq.map(v => num(v));
    if (freq.some(v => v == null || v <= 0)) return null;
    // keep only strictly increasing frequencies so interpolation is well defined
    const keep = [];
    for (let i = 0; i < freq.length; i++) if (!keep.length || freq[i] > freq[keep[keep.length - 1]]) keep.push(i);
    if (keep.length < 2) return null;
    const pick = (arr, i) => (arr ? (arr[i] == null ? null : arr[i]) : null);
    let idx = keep;
    if (idx.length > MAX_SWEEP) idx = downsampleIndices(idx.length, MAX_SWEEP).map(i => idx[i]);
    return {
      freq: idx.map(i => freq[i]),
      s21: s21 ? idx.map(i => pick(s21, i)) : null,
      s11: s11 ? idx.map(i => pick(s11, i)) : null,
    };
  }

  function sanitizeEntry(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const at = num(raw.at);
    if (at == null || at <= 0) return null;
    const entry = {
      id: typeof raw.id === 'string' && raw.id && raw.id.length <= MAX_ID ? raw.id : '',
      at,
      kind: '2d',
      label: String(raw.label == null ? '' : raw.label).replace(/\s+/g, ' ').trim().slice(0, 80) || 'trace',
      lineName: String(raw.lineName == null ? '' : raw.lineName).slice(0, 60),
      stack: String(raw.stack == null ? '' : raw.stack).slice(0, 80),
      fmin: num(raw.fmin), fmax: num(raw.fmax), points: num(raw.points),
      portZ: num(raw.portZ), roughUm: num(raw.roughUm), tempC: num(raw.tempC),
      verdict: raw.verdict === 'review' ? 'review' : 'pass',
      warns: Number.isFinite(+raw.warns) && +raw.warns > 0 ? Math.floor(+raw.warns) : 0,
      sweep: sanitizeSweep(raw.sweep),
    };
    for (const m of METRICS) entry[m.key] = num(raw[m.key]);
    if (!entry.id) entry.id = 'run-' + at.toString(36) + '-' + hash(signature(entry) + '|' + at);
    return entry;
  }

  function normalize(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    const seenId = new Set();
    for (const item of raw) {
      const e = sanitizeEntry(item);
      if (!e || seenId.has(e.id)) continue;
      seenId.add(e.id);
      out.push(e);
      if (out.length >= MAX_RUNS) break;
    }
    return out;
  }

  function snapshot(r, meta) {
    if (!r || typeof r !== 'object') return null;
    const m = meta || {};
    const at = Number.isFinite(+m.at) && +m.at > 0 ? +m.at : Date.now();
    const cs0 = (r.crossSections && r.crossSections[0]) || {};
    const validity = r.validity;
    const fmax = num(r.fmax);
    const valBad = !!(validity && (validity.valid === false ||
      (Number.isFinite(+validity.fValidGHz) && fmax != null && fmax / 1e9 > +validity.fValidGHz + 1e-9)));
    const warns = (r.checks || []).filter(c => c && c.level === 'warn').length;
    const rec = {
      id: '',
      at,
      kind: '2d',
      label: String(m.label || r.net || 'trace').replace(/\s+/g, ' ').trim().slice(0, 80) || 'trace',
      lineName: String(m.lineName || '').slice(0, 60),
      stack: String((r.stackup && r.stackup.name) || '').slice(0, 80),
      fmin: num(r.fmin), fmax, points: num(r.points),
      portZ: num(r.portZ), roughUm: num(r.roughUm), tempC: num(r.tempC),
      z0: num(cs0.z0), epsEff: num(r.epsEff), lengthMm: num(r.lengthMm),
      ilDb: num(r.insertionLossDb), rlDb: num(r.returnLossDb), delayPs: num(r.delayPs),
      zDiff: num(r.coupling && r.coupling.zDiff),
      verdict: (warns || valBad) ? 'review' : 'pass',
      warns,
      sweep: compactSweep(r),
    };
    rec.id = 'run-' + at.toString(36) + '-' + hash(signature(rec) + '|' + at);
    return sanitizeEntry(rec);
  }

  function add(entries, entry) {
    const list = Array.isArray(entries) ? entries.slice() : [];
    const clean = sanitizeEntry(entry);
    if (!clean) return list;
    const sig = signature(clean);
    const rest = list.filter(e => signature(e) !== sig);
    rest.unshift(clean);
    return rest.slice(0, MAX_RUNS);
  }

  function remove(entries, id) {
    if (!Array.isArray(entries)) return [];
    return entries.filter(e => e && e.id !== id);
  }

  function compare(a, b) {
    if (!a || !b) return { rows: [] };
    const rows = [];
    for (const m of METRICS) {
      const av = num(a[m.key]), bv = num(b[m.key]);
      if (av == null || bv == null) continue;
      const delta = bv - av;
      const pct = av !== 0 ? delta / Math.abs(av) * 100 : null;
      let better = null;
      if (Math.abs(delta) > 1e-9) {
        if (m.lowerBetter) better = delta < 0;
        else if (m.higherBetter) better = delta > 0;
      }
      rows.push({ key: m.key, label: m.label, unit: m.unit, digits: m.digits, a: av, b: bv, delta, pct, better });
    }
    return { rows };
  }

  function sweepBounds(sw) {
    if (!sw || !Array.isArray(sw.freq) || !sw.freq.length) return null;
    return { lo: sw.freq[0], hi: sw.freq[sw.freq.length - 1] };
  }

  function interpSeries(sw, key, x) {
    if (!sw || !Array.isArray(sw.freq) || !Array.isArray(sw[key])) return null;
    const xs = sw.freq, ys = sw[key];
    if (!xs.length || x < xs[0] || x > xs[xs.length - 1]) return null;
    let lo = 0, hi = xs.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (xs[mid] <= x) lo = mid; else hi = mid;
    }
    const y0 = ys[lo], y1 = ys[hi];
    if (y0 == null || y1 == null) return null;
    if (xs[hi] === xs[lo]) return y0;
    // Sweeps are log-spaced in frequency: interpolate against log10(f).
    const u = (Math.log10(x) - Math.log10(xs[lo])) / (Math.log10(xs[hi]) - Math.log10(xs[lo]));
    return y0 + (y1 - y0) * u;
  }

  function overlapGrid(a, b, count) {
    const sa = sweepBounds(a && a.sweep), sb = sweepBounds(b && b.sweep);
    if (!sa || !sb) return null;
    const lo = Math.max(sa.lo, sb.lo), hi = Math.min(sa.hi, sb.hi);
    if (!(lo > 0) || hi < lo) return null;
    const n = Math.max(2, Math.min(MAX_SWEEP, count || MAX_SWEEP));
    const freq = [];
    if (hi === lo) return [lo];
    for (let i = 0; i < n; i++) freq.push(Math.pow(10, Math.log10(lo) + (Math.log10(hi) - Math.log10(lo)) * i / (n - 1)));
    return freq;
  }

  function resample(sw, freq) {
    const s21 = freq.map(f => interpSeries(sw, 's21', f));
    const s11 = freq.map(f => interpSeries(sw, 's11', f));
    const any = arr => arr.some(v => v != null);
    return { s21: any(s21) ? s21 : null, s11: any(s11) ? s11 : null };
  }

  function overlay(a, b) {
    const freq = overlapGrid(a, b, MAX_SWEEP);
    if (!freq) return null;
    const ra = resample(a.sweep, freq), rb = resample(b.sweep, freq);
    if (!ra.s21 && !ra.s11 && !rb.s21 && !rb.s11) return null;
    return { freqHz: freq, a: ra, b: rb };
  }

  function sweepDiff(a, b) {
    const ov = overlay(a, b);
    if (!ov) return null;
    const diff = (x, y) => {
      let maxAbs = 0, sumAbs = 0, n = 0, atHz = null;
      for (let i = 0; i < ov.freqHz.length; i++) {
        if (x[i] == null || y[i] == null) continue;
        const d = Math.abs(y[i] - x[i]);
        if (!Number.isFinite(d)) continue;
        if (d > maxAbs) { maxAbs = d; atHz = ov.freqHz[i]; }
        sumAbs += d; n++;
      }
      return n ? { maxAbsDb: maxAbs, meanAbsDb: sumAbs / n, atHz } : null;
    };
    const s21 = ov.a.s21 && ov.b.s21 ? diff(ov.a.s21, ov.b.s21) : null;
    const s11 = ov.a.s11 && ov.b.s11 ? diff(ov.a.s11, ov.b.s11) : null;
    if (!s21 && !s11) return null;
    return { s21, s11 };
  }

  return {
    MAX_RUNS, MAX_SWEEP, METRICS,
    signature, snapshot, add, remove, normalize, compare, overlay, sweepDiff,
    interpSeries, sanitizeEntry,
  };
});
