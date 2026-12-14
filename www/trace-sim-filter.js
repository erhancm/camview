/* CAMView — trace-sim-filter: Touchstone parsing and filter measurement.
 *
 * Pure helpers for comparing a simulated or modelled 2-port with a VNA
 * measurement: parse Touchstone v1 .s1p/.s2p, compute group delay from an
 * unwrapped S21 phase, extract filter metrics (centre, 3 dB bandwidth,
 * insertion/return loss) and compare two Touchstone files in dB.
 *
 * Uses no DOM or dependencies; classic script (window.TraceSimFilter) and
 * require() in Node.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TraceSimFilter = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DEG = Math.PI / 180;
  const UNITS = { hz: 1, khz: 1e3, mhz: 1e6, ghz: 1e9 };

  function toComplex(v) {
    if (!v) return null;
    if (Array.isArray(v)) {
      const re = Number(v[0]), im = Number(v[1]);
      return Number.isFinite(re) && Number.isFinite(im) ? { re, im } : null;
    }
    if (typeof v === 'object') {
      const re = Number(v.re ?? v.real), im = Number(v.im ?? v.imag);
      return Number.isFinite(re) && Number.isFinite(im) ? { re, im } : null;
    }
    return null;
  }

  const magOf = c => c ? Math.hypot(c.re, c.im) : NaN;
  const dbOfMag = m => (Number.isFinite(m) ? 20 * Math.log10(Math.max(m, 1e-12)) : NaN);

  // ---------- Touchstone v1 ----------
  function parsePair(tokens, k, fmt) {
    const a = Number(tokens[k]), b = Number(tokens[k + 1]);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
    if (fmt === 'RI') return { re: a, im: b };
    let mag;
    if (fmt === 'DB') mag = Math.pow(10, a / 20);
    else mag = a; // S and MA carry a linear magnitude
    const ang = b * DEG;
    return { re: mag * Math.cos(ang), im: mag * Math.sin(ang) };
  }

  function parseTouchstone(text, opts = {}) {
    if (typeof text !== 'string') throw new Error('Touchstone data must be a string');
    const src = text.replace(/^\uFEFF/, '');
    let unit = 'GHZ', fmt = 'MA', z0 = 50;
    const dataLines = [];
    const lines = src.split(/\r?\n/);
    for (let ln = 0; ln < lines.length; ln++) {
      let line = lines[ln];
      const bang = line.indexOf('!');
      if (bang >= 0) line = line.slice(0, bang);
      line = line.trim();
      if (!line) continue;
      if (line[0] === '#') {
        const toks = line.slice(1).trim().split(/\s+/).filter(Boolean);
        for (let i = 0; i < toks.length; i++) {
          const t = toks[i], lo = t.toLowerCase();
          if (UNITS[lo] != null && /^(hz|khz|mhz|ghz)$/i.test(t)) unit = t;
          else if (t === 'S' || t === 's') { /* S-parameter data */ }
          else if (/^(MA|RI|DB)$/i.test(t)) fmt = t.toUpperCase();
          else if (/^R$/i.test(t)) {
            if (i + 1 >= toks.length) throw new Error('Touchstone option line: R needs a value (line ' + (ln + 1) + ')');
            const r = Number(toks[++i]);
            if (!Number.isFinite(r) || r <= 0) throw new Error('Touchstone option line: bad reference impedance (line ' + (ln + 1) + ')');
            z0 = r;
          } else throw new Error('Touchstone option line: unknown token "' + t + '" (line ' + (ln + 1) + ')');
        }
        continue;
      }
      dataLines.push({ line: ln + 1, text: line });
    }
    if (!dataLines.length) throw new Error('Touchstone file has no data');

    const tokens = [];
    let firstLineCount = 0;
    for (const dl of dataLines) {
      const ts = dl.text.split(/\s+/).filter(Boolean);
      if (!firstLineCount) firstLineCount = ts.length;
      for (const t of ts) {
        const n = Number(t);
        if (!Number.isFinite(n)) throw new Error('Touchstone data: non-numeric value "' + t + '" (line ' + dl.line + ')');
        tokens.push(n);
      }
    }
    if (!tokens.length) throw new Error('Touchstone file has no data');

    let perPoint;
    if (opts.ports === 1 || opts.ports === 2) perPoint = opts.ports === 1 ? 3 : 9;
    else if (firstLineCount % 9 === 0) perPoint = 9;
    else if (firstLineCount % 3 === 0) perPoint = 3;
    else if (tokens.length % 9 === 0) perPoint = 9;
    else if (tokens.length % 3 === 0) perPoint = 3;
    else perPoint = 0;
    if (!perPoint) throw new Error('Touchstone data: cannot tell the port count (expected 3 or 9 values per frequency point)');
    if (tokens.length % perPoint !== 0) {
      throw new Error('Touchstone data: ' + tokens.length + ' values is not a whole number of ' + perPoint + '-value frequency rows');
    }

    const scale = UNITS[unit.toLowerCase()] || 1;
    const freq = [], s11 = [], s21 = [], s12 = [], s22 = [];
    const ports = perPoint === 3 ? 1 : 2;
    for (let p = 0; p < tokens.length; p += perPoint) {
      const f = tokens[p] * scale;
      if (!Number.isFinite(f)) throw new Error('Touchstone data: bad frequency value');
      freq.push(f);
      const pairs = [];
      for (let k = 1; k < perPoint; k += 2) {
        const c = parsePair(tokens, p + k, fmt);
        if (!c) throw new Error('Touchstone data: bad S-parameter value near frequency ' + f);
        pairs.push(c);
      }
      if (ports === 1) {
        s11.push(pairs[0]);
      } else {
        // Touchstone 2-port order: S11, S21, S12, S22
        s11.push(pairs[0]); s21.push(pairs[1]); s12.push(pairs[2]); s22.push(pairs[3]);
      }
    }
    if (ports === 1) return { freq, z0, s11, s21: null, s12: null, s22: null };
    return { freq, z0, s11, s21, s12, s22 };
  }

  // ---------- group delay ----------
  // Phase of S21 unwrapped across the sweep, then -dphi/domega by central
  // differences (one-sided at the ends). Points with a missing/non-finite
  // S21 (or frequency) get NaN and are skipped; the rest stay finite.
  function groupDelay(freqHz, s21) {
    if (!Array.isArray(freqHz) || !Array.isArray(s21)) throw new Error('groupDelay needs freqHz and s21 arrays');
    if (freqHz.length !== s21.length) throw new Error('groupDelay: frequency and S21 arrays differ in length');
    const n = freqHz.length;
    const out = new Array(n).fill(NaN);
    const idx = [], f = [], ph = [];
    let prev = null;
    for (let i = 0; i < n; i++) {
      const fi = Number(freqHz[i]), c = toComplex(s21[i]);
      if (!Number.isFinite(fi) || !c) continue;
      let p = Math.atan2(c.im, c.re);
      if (prev != null) {
        while (p - prev > Math.PI) p -= 2 * Math.PI;
        while (p - prev < -Math.PI) p += 2 * Math.PI;
      }
      idx.push(i); f.push(fi); ph.push(p); prev = p;
    }
    if (idx.length < 2) return out;
    for (let k = 0; k < idx.length; k++) {
      let tau = NaN;
      if (k > 0 && k < idx.length - 1) {
        const df = f[k + 1] - f[k - 1];
        if (df !== 0) tau = -(ph[k + 1] - ph[k - 1]) / (2 * Math.PI * df);
      } else if (k === 0) {
        const df = f[1] - f[0];
        if (df !== 0) tau = -(ph[1] - ph[0]) / (2 * Math.PI * df);
      } else {
        const df = f[k] - f[k - 1];
        if (df !== 0) tau = -(ph[k] - ph[k - 1]) / (2 * Math.PI * df);
      }
      out[idx[k]] = tau;
    }
    return out;
  }

  // ---------- filter metrics ----------
  function bandRange(band) {
    if (!band) return null;
    let lo, hi;
    if (Array.isArray(band)) { lo = band[0]; hi = band[1]; }
    else {
      lo = band.fLow ?? band.low ?? band.min ?? band.from;
      hi = band.fHigh ?? band.high ?? band.max ?? band.to;
    }
    lo = lo == null ? -Infinity : Number(lo);
    hi = hi == null ? Infinity : Number(hi);
    if (Number.isNaN(lo) || Number.isNaN(hi) || hi < lo) return null;
    return [lo, hi];
  }

  function emptyMetrics() {
    return {
      f0Hz: null, peakS21Db: null, bw3dBHz: null, fLowHz: null, fHighHz: null,
      ilDb: null, rlDb: null, rlDbWorst: null, groupDelayS: null,
      passband: { fLow: null, fHigh: null },
    };
  }

  function filterMetrics(freqHz, s11, s21, opts = {}) {
    if (!Array.isArray(freqHz) || !Array.isArray(s21)) throw new Error('filterMetrics needs freqHz and s21 arrays');
    const n = freqHz.length;
    if (s21.length !== n) throw new Error('filterMetrics: frequency and S21 arrays differ in length');
    if (s11 && s11.length !== n) throw new Error('filterMetrics: frequency and S11 arrays differ in length');
    if (!n) return emptyMetrics();

    const f = new Array(n), db21 = new Array(n), db11 = new Array(n);
    for (let i = 0; i < n; i++) {
      f[i] = Number(freqHz[i]);
      db21[i] = dbOfMag(magOf(toComplex(s21[i])));
      db11[i] = s11 ? dbOfMag(magOf(toComplex(s11[i]))) : NaN;
    }

    const band = bandRange(opts.band);
    const valid = [];
    for (let i = 0; i < n; i++) {
      if (!Number.isFinite(f[i]) || !Number.isFinite(db21[i])) continue;
      if (band && (f[i] < band[0] || f[i] > band[1])) continue;
      valid.push(i);
    }
    const pool = valid.length ? valid
      : Array.from({ length: n }, (_, i) => i).filter(i => Number.isFinite(f[i]) && Number.isFinite(db21[i]));
    if (!pool.length) return emptyMetrics();

    // Centre = highest |S21| (highest dB) inside the requested band.
    let peak = pool[0];
    for (const i of pool) if (db21[i] > db21[peak]) peak = i;
    const f0Hz = f[peak], peakS21Db = db21[peak];
    const level = peakS21Db - 3;

    const crossing = dir => {
      let inside = peak;
      for (let i = peak + dir; i >= 0 && i < n; i += dir) {
        if (!Number.isFinite(f[i]) || !Number.isFinite(db21[i])) continue;
        if (db21[i] <= level) {
          const d = db21[i] - db21[inside];
          let frac = d !== 0 ? (level - db21[inside]) / d : 0;
          frac = Math.max(0, Math.min(1, frac));
          return f[inside] + frac * (f[i] - f[inside]);
        }
        inside = i;
      }
      return null;
    };
    const fLowHz = crossing(-1), fHighHz = crossing(1);
    const bw3dBHz = fLowHz != null && fHighHz != null ? fHighHz - fLowHz : null;

    const ilDb = peakS21Db;
    const rlDb = Number.isFinite(db11[peak]) ? -db11[peak] : null;

    // Worst in-band return loss: over the -3 dB passband when known, else
    // the requested band, else the full sweep.
    let lo = fLowHz, hi = fHighHz;
    if (lo == null || hi == null) {
      lo = lo != null ? lo : (band ? band[0] : -Infinity);
      hi = hi != null ? hi : (band ? band[1] : Infinity);
    }
    let rlDbWorst = null;
    for (let i = 0; i < n; i++) {
      if (!Number.isFinite(f[i]) || !Number.isFinite(db11[i])) continue;
      if (f[i] < lo || f[i] > hi) continue;
      const rl = -db11[i];
      if (rlDbWorst == null || rl < rlDbWorst) rlDbWorst = rl;
    }

    const gd = groupDelay(freqHz, s21);
    const groupDelayS = Number.isFinite(gd[peak]) ? gd[peak] : null;

    return {
      f0Hz, peakS21Db, bw3dBHz, fLowHz, fHighHz, ilDb, rlDb, rlDbWorst, groupDelayS,
      passband: { fLow: fLowHz, fHigh: fHighHz },
    };
  }

  // ---------- compare two Touchstones ----------
  // Interpolate the measured magnitude (dB, linear over frequency) onto the
  // simulated frequency grid. Points outside the measured span are skipped.
  function sortedPoints(freq, s) {
    const pts = [];
    for (let i = 0; i < freq.length; i++) {
      const f = Number(freq[i]), c = toComplex(s[i]);
      if (!Number.isFinite(f) || !c) continue;
      const db = dbOfMag(magOf(c));
      if (Number.isFinite(db)) pts.push([f, db]);
    }
    pts.sort((a, b) => a[0] - b[0]);
    return pts;
  }

  function interpDb(pts, f) {
    if (!pts.length || f < pts[0][0] || f > pts[pts.length - 1][0]) return null;
    let lo = 0, hi = pts.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (pts[mid][0] <= f) lo = mid; else hi = mid;
    }
    if (pts[lo][0] === f) return pts[lo][1];
    if (pts[hi][0] === f) return pts[hi][1];
    const d = pts[hi][0] - pts[lo][0];
    if (!(d > 0)) return pts[lo][1];
    return pts[lo][1] + (f - pts[lo][0]) / d * (pts[hi][1] - pts[lo][1]);
  }

  function compareTouchstones(sim, meas, opts = {}) {
    if (!sim || !Array.isArray(sim.freq) || !sim.freq.length) throw new Error('compareTouchstones requires sim.freq');
    if (!meas || !Array.isArray(meas.freq) || !meas.freq.length) throw new Error('compareTouchstones requires meas.freq');
    const params = [];
    for (const k of ['s21', 's11']) {
      if (Array.isArray(sim[k]) && Array.isArray(meas[k])) params.push(k);
    }
    if (!params.length) throw new Error('compareTouchstones: no common S-parameters (need s21 or s11)');

    const measPts = {};
    for (const k of params) measPts[k] = sortedPoints(meas.freq, meas[k]);

    const errors = [];
    let n = 0, maxDb = null, atHz = null;
    for (let i = 0; i < sim.freq.length; i++) {
      const f = Number(sim.freq[i]);
      if (!Number.isFinite(f)) continue;
      let used = false;
      for (const k of params) {
        const pts = measPts[k];
        if (!pts.length) continue;
        // skip points outside the measured sweep
        if (f < pts[0][0] || f > pts[pts.length - 1][0]) continue;
        const c = toComplex(sim[k][i]);
        if (!c) continue;
        const simDb = dbOfMag(magOf(c));
        const mDb = interpDb(pts, f);
        if (!Number.isFinite(simDb) || mDb == null) continue;
        const e = simDb - mDb;
        errors.push(e);
        used = true;
        if (maxDb == null || Math.abs(e) > maxDb) { maxDb = Math.abs(e); atHz = f; }
      }
      if (used) n++;
    }

    const out = { rmsDb: null, maxDb: null, atHz: null, n: 0 };
    if (errors.length) {
      let sum = 0;
      for (const e of errors) sum += e * e;
      out.rmsDb = Math.sqrt(sum / errors.length);
      out.maxDb = maxDb;
      out.atHz = atHz;
      out.n = n;
    }

    // Passband shift from the two -3 dB passbands (or centre peak) when the
    // response has a usable peak on both sides.
    let shift = null;
    if (Array.isArray(sim.s21) && Array.isArray(meas.s21)) {
      const ms = filterMetrics(sim.freq, sim.s11, sim.s21, opts);
      const mm = filterMetrics(meas.freq, meas.s11, meas.s21, opts);
      if (ms.fLowHz != null && ms.fHighHz != null && mm.fLowHz != null && mm.fHighHz != null) {
        shift = ((mm.fLowHz - ms.fLowHz) + (mm.fHighHz - ms.fHighHz)) / 2;
      } else if (ms.f0Hz != null && mm.f0Hz != null) {
        shift = mm.f0Hz - ms.f0Hz;
      }
    }
    if (shift != null && Number.isFinite(shift)) out.passbandShiftHz = shift;
    return out;
  }

  return { parseTouchstone, groupDelay, filterMetrics, compareTouchstones };
});
