/* CAMView — sim-run-history: stored RF 2D and 3D full-wave runs and comparison helpers.
 *
 * Pure (no DOM): snapshot a solved 2D or 3D full-wave result into a compact,
 * persistable record, keep the last few runs (deduplicating identical ones),
 * and compare two runs (metric deltas, 2D-vs-3D cross-check, shared-band sweep
 * overlay and max S-parameter deviation).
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
    { key: 'z0', label: 'Z₀ (first section)', unit: 'Ω', digits: 2, kinds: ['2d'] },
    { key: 'epsEff', label: 'εeff', unit: '', digits: 3, kinds: ['2d'] },
    { key: 'lengthMm', label: 'Routed length', unit: 'mm', digits: 2, kinds: ['2d'] },
    { key: 'ilDb', label: 'Insertion loss @ fmax', unit: 'dB', digits: 2, lowerBetter: true, kinds: ['2d', '3d'] },
    { key: 'rlDb', label: 'Return loss @ fmax', unit: 'dB', digits: 1, higherBetter: true, kinds: ['2d', '3d'] },
    { key: 'delayPs', label: 'Ideal delay', unit: 'ps', digits: 1, kinds: ['2d'] },
    { key: 'zDiff', label: 'Differential Z', unit: 'Ω', digits: 1, kinds: ['2d'] },
    { key: 'zinRe', label: 'Re Zin @ fmax', unit: 'Ω', digits: 2, kinds: ['3d'] },
    { key: 'zinIm', label: 'Im Zin @ fmax', unit: 'Ω', digits: 2, kinds: ['3d'] },
    { key: 'cells', label: 'Mesh cells', unit: '', digits: 0, kinds: ['3d'] },
    { key: 'solveS', label: 'Solve time', unit: 's', digits: 1, lowerBetter: true, kinds: ['3d'] },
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
    return [entry.kind || '2d', entry.label || '', entry.lineName || '', entry.stack || '',
      r6(entry.fmin), r6(entry.fmax), r6(entry.points), r6(entry.portZ),
      r6(entry.roughUm), r6(entry.tempC), metrics, entry.solver || '', r6(entry.nports),
      entry.verdict || ''].join('|');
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


  // ----- replay recipes -----
  // A stored run keeps the inputs needed to solve it again (target, solver
  // options, stackup and 2D line type or 3D solver settings). The board
  // geometry itself is not copied: a re-run rebuilds it from the open design.
  // Every field is schema-checked and bounded so tampered localStorage cannot
  // smuggle arbitrary data into the solver.
  function rstr(v, max) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max || 60); }

  function sanitizeLineParams(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out = {};
    let n = 0;
    for (const k of Object.keys(raw)) {
      if (!/^[a-zA-Z][a-zA-Z0-9_]{0,15}$/.test(k)) continue;
      if (k === 'constructor' || k === 'prototype') continue;
      const v = num(raw[k]);
      if (v == null) continue;
      out[k] = v;
      if (++n >= 16) break;
    }
    return out;
  }

  function sanitizeTarget(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    if (raw.type === 'net') {
      const net = rstr(raw.net, 60);
      return net ? { type: 'net', net } : null;
    }
    if (raw.type === 'region') {
      const r = raw.region && typeof raw.region === 'object' ? raw.region : null;
      if (!r) return null;
      const x0 = num(r.x0), y0 = num(r.y0), x1 = num(r.x1), y1 = num(r.y1);
      if (x0 == null || y0 == null || x1 == null || y1 == null) return null;
      return { type: 'region', region: { x0, y0, x1, y1 } };
    }
    if (raw.type === 'item') {
      const it = raw.item && typeof raw.item === 'object' ? raw.item : null;
      if (!it) return null;
      const layer = num(it.layer), w = num(it.w), n = num(it.n);
      if (layer == null || w == null || n == null || n < 2 || n > 20000) return null;
      return {
        type: 'item',
        item: {
          net: rstr(it.net, 60), layer, w, n: Math.floor(n),
          x0: num(it.x0), y0: num(it.y0), x1: num(it.x1), y1: num(it.y1),
        },
      };
    }
    return null;
  }

  function sanitizeOpts2d(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const o = {
      portZ: num(raw.portZ), targetZ: num(raw.targetZ), tolPct: num(raw.tolPct),
      fmin: num(raw.fmin), fmax: num(raw.fmax), points: num(raw.points),
      roughUm: num(raw.roughUm), tempC: num(raw.tempC), coupleGapMm: num(raw.coupleGapMm),
      deembedMm: num(raw.deembedMm),
      dispersion: !!raw.dispersion, sweepLog: !!raw.sweepLog,
    };
    if (!(o.fmin > 0) || !(o.fmax > o.fmin) || !(o.points >= 2) || o.points > 2000) return null;
    if (!(o.portZ > 0) || o.portZ > 1000) o.portZ = 50;
    if (o.targetZ == null) o.targetZ = o.portZ;
    if (o.tolPct == null) o.tolPct = 10;
    if (o.roughUm == null) o.roughUm = 0;
    if (o.tempC == null) o.tempC = 20;
    if (o.coupleGapMm == null) o.coupleGapMm = 0;
    if (o.deembedMm == null) o.deembedMm = 0;
    o.points = Math.round(o.points);
    return o;
  }

  function sanitizeOpts3d(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const o = {
      portZ: num(raw.portZ), fmin: num(raw.fmin), fmax: num(raw.fmax),
      points: num(raw.points), deembedMm: num(raw.deembedMm),
    };
    if (!(o.fmin > 0) || !(o.fmax > o.fmin) || !(o.points >= 2) || o.points > 2000) return null;
    if (!(o.portZ > 0) || o.portZ > 1000) o.portZ = 50;
    if (o.deembedMm == null) o.deembedMm = 0;
    o.points = Math.round(o.points);
    return o;
  }

  function sanitizeS3d(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const cell = num(raw.cellMm), airXy = num(raw.airXy), airB = num(raw.airBelow), airA = num(raw.airAbove);
    if (!(cell > 0 && cell <= 5)) return null;
    for (const [v, lo, hi] of [[airXy, 1, 200], [airB, 1, 200], [airA, 1, 200]]) {
      if (!(v >= lo && v <= hi)) return null;
    }
    const dec = num(raw.energyDecayDb), maxSteps = num(raw.maxSteps);
    const acc = ['off', 'check', 'refine'];
    return {
      solver: ['auto', 'cpu'].includes(raw.solver) ? raw.solver : 'auto',
      cellMm: cell,
      airXy: Math.round(airXy), airBelow: Math.round(airB), airAbove: Math.round(airA),
      accuracy: acc.includes(raw.accuracy) ? raw.accuracy : 'off',
      excite: raw.excite === 'p1' ? 'p1' : 'all',
      energyDecayDb: dec >= 5 && dec <= 80 ? Math.round(dec) : 40,
      maxSteps: maxSteps >= 100 && maxSteps <= 2000000 ? Math.round(maxSteps) : 20000,
      cuts: !!raw.cuts, farField: !!raw.farField,
      farFieldGHz: num(raw.farFieldGHz) > 0 ? num(raw.farFieldGHz) : null,
    };
  }

  function sanitizePort(p) {
    if (!p || typeof p !== 'object' || Array.isArray(p)) return null;
    const out = {
      x: num(p.x), y: num(p.y), z: num(p.z), layer: num(p.layer), ref: num(p.ref),
      enabled: p.enabled !== false, auto: !!p.auto,
    };
    if (out.x == null || out.y == null || out.layer == null || out.ref == null) return null;
    if (out.z == null) out.z = 50;
    return out;
  }

  function sanitizeRecipe(kind, raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    if (+raw.v !== 1) return null;
    const target = sanitizeTarget(raw.target);
    if (!target) return null;
    const fab = rstr(raw.fab, 20) || 'generic';
    const stackId = rstr(raw.stackId, 80), stackName = rstr(raw.stackName, 80);
    const isolate = !!raw.isolate;
    const cutSig = rstr(raw.cutSig, 200);
    if (kind === '3d') {
      const s3d = sanitizeS3d(raw.s3d), opts = sanitizeOpts3d(raw.opts);
      if (!s3d || !opts) return null;
      const ports = Array.isArray(raw.ports) ? raw.ports.slice(0, 2).map(sanitizePort).filter(Boolean) : null;
      return { v: 1, target, s3d, opts, ports, fab, stackId, stackName, isolate, cutSig };
    }
    const opts = sanitizeOpts2d(raw.opts);
    if (!opts) return null;
    return {
      v: 1, target, lineType: rstr(raw.lineType, 40), lineParams: sanitizeLineParams(raw.lineParams),
      opts, fab, stackId, stackName, isolate, cutSig,
    };
  }

  function sanitizeEntry(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const at = num(raw.at);
    if (at == null || at <= 0) return null;
    const kind = raw.kind === '3d' ? '3d' : '2d';
    const entry = {
      id: typeof raw.id === 'string' && raw.id && raw.id.length <= MAX_ID ? raw.id : '',
      at,
      kind,
      label: String(raw.label == null ? '' : raw.label).replace(/\s+/g, ' ').trim().slice(0, 80) || 'trace',
      lineName: String(raw.lineName == null ? '' : raw.lineName).slice(0, 60),
      stack: String(raw.stack == null ? '' : raw.stack).slice(0, 80),
      fmin: num(raw.fmin), fmax: num(raw.fmax), points: num(raw.points),
      portZ: num(raw.portZ), roughUm: num(raw.roughUm), tempC: num(raw.tempC),
      solver: kind === '3d' ? String(raw.solver == null ? '' : raw.solver).slice(0, 40) : '',
      nports: kind === '3d' ? num(raw.nports) : null,
      verdict: raw.verdict === 'review' ? 'review' : 'pass',
      warns: Number.isFinite(+raw.warns) && +raw.warns > 0 ? Math.floor(+raw.warns) : 0,
      sweep: sanitizeSweep(raw.sweep),
    };
    if (raw.recipe) {
      const recipe = sanitizeRecipe(kind, raw.recipe);
      if (recipe) entry.recipe = recipe;
    }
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
    if (m.recipe) {
      const recipe = sanitizeRecipe('2d', m.recipe);
      if (recipe) rec.recipe = recipe;
    }
    rec.id = 'run-' + at.toString(36) + '-' + hash(signature(rec) + '|' + at);
    return sanitizeEntry(rec);
  }

  // Complex S(p,q) magnitude in dB from the 3D result's nested [port][port][freq] arrays.
  function sDb(s, i, j, m) {
    const re = s.re && s.re[i] && s.re[i][j] && s.re[i][j][m];
    const im = s.im && s.im[i] && s.im[i][j] && s.im[i][j][m];
    return dbOf(re == null ? 0 : re, im == null ? 0 : im);
  }

  function compactSweepDb(freqHz, s21, s11) {
    const idx = downsampleIndices(freqHz.length, MAX_SWEEP);
    const pick = arr => arr ? idx.map(i => num(arr[i])) : null;
    const freq = pick(freqHz);
    if (freq.some(v => v == null)) return null;
    return { freq, s21: pick(s21), s11: pick(s11) };
  }

  // Input impedance at the top of the band: prefer the solver's Zin spectrum
  // (the same curve the 3D Zin chart draws), else derive it from S11 and port Z0.
  function zinAtTop(r) {
    const spec = r.runs && r.runs[0] && r.runs[0].spectrum;
    const s = r.s;
    const fghz = Array.from(s.fGHz, v => num(v));
    const topHz = fghz[fghz.length - 1] * 1e9;
    if (spec && spec.fGHz && spec.zRe && spec.zIm) {
      const fs = Array.from(spec.fGHz, v => num(v));
      let best = -1, dist = Infinity;
      for (let i = 0; i < fs.length; i++) {
        if (fs[i] == null) continue;
        const d = Math.abs(fs[i] * 1e9 - topHz);
        if (d < dist) { dist = d; best = i; }
      }
      if (best >= 0) {
        const re = num(spec.zRe[best]), im = num(spec.zIm[best]);
        if (re != null || im != null) return { re: re == null ? 0 : re, im: im == null ? 0 : im };
      }
    }
    const m = fghz.length - 1;
    const z0 = Array.isArray(r.z0) && Number.isFinite(+r.z0[0]) ? +r.z0[0] : 50;
    const sr = num(s.re[0] && s.re[0][0] && s.re[0][0][m]) || 0;
    const si = num(s.im[0] && s.im[0][0] && s.im[0][0][m]) || 0;
    const den = (1 - sr) * (1 - sr) + si * si;
    if (!(den > 1e-12)) return { re: null, im: null };
    return { re: z0 * (1 - sr * sr - si * si) / den, im: z0 * (2 * si) / den };
  }

  function lastNum(arr) {
    if (!Array.isArray(arr)) return null;
    for (let i = arr.length - 1; i >= 0; i--) if (arr[i] != null && Number.isFinite(arr[i])) return arr[i];
    return null;
  }

  function snapshot3d(r, meta) {
    if (!r || typeof r !== 'object') return null;
    const s = r.s;
    if (!s || !s.fGHz || !s.re) return null;
    const fghz = Array.from(s.fGHz, v => num(v));
    if (fghz.length < 2 || fghz.some(v => v == null || v < 0)) return null;
    const freq = fghz.map(v => v * 1e9);
    const n = (Array.isArray(r.portIds) && r.portIds.length) || (Array.isArray(s.re) ? s.re.length : 1);
    const s11 = fghz.map((_, m) => sDb(s, 0, 0, m));
    const s21 = n >= 2 ? fghz.map((_, m) => sDb(s, 1, 0, m)) : null;
    const sweep = compactSweepDb(freq, s21, s11);
    const zref = Array.isArray(r.z0) && Number.isFinite(+r.z0[0]) ? +r.z0[0] : 50;
    const zin = zinAtTop(r);
    const g = r.grid || {};
    const cells = Number.isFinite(+g.nx) && Number.isFinite(+g.ny) && Number.isFinite(+g.nz)
      ? Math.max(0, (+g.nx) * (+g.ny) * (+g.nz)) : null;
    const checks = (r.accuracy && r.accuracy.checks) || [];
    const warns = checks.filter(c => c && !(c.passed && !c.marginal)).length;
    const s21Top = lastNum(s21), s11Top = lastNum(s11);
    const m = meta || {};
    const at = Number.isFinite(+m.at) && +m.at > 0 ? +m.at : Date.now();
    const solveMs = +r.solveMs;
    const rec = {
      id: '',
      at,
      kind: '3d',
      label: String(m.label || r.projectName || '3D solve').replace(/\s+/g, ' ').trim().slice(0, 80) || '3D solve',
      lineName: String(m.lineName || r.solver || '').slice(0, 60),
      stack: String(m.stack || '').slice(0, 80),
      fmin: freq[0], fmax: freq[freq.length - 1], points: freq.length,
      portZ: zref, roughUm: null, tempC: null,
      solver: String(r.solver || '').slice(0, 40),
      nports: n,
      cells,
      solveS: Number.isFinite(solveMs) && solveMs > 0 ? +((solveMs / 1000).toFixed(3)) : null,
      ilDb: s21Top == null ? null : -s21Top,
      rlDb: s11Top == null ? null : -s11Top,
      zinRe: zin.re, zinIm: zin.im,
      verdict: warns ? 'review' : 'pass',
      warns,
      sweep,
    };
    if (m.recipe) {
      const recipe = sanitizeRecipe('3d', m.recipe);
      if (recipe) rec.recipe = recipe;
    }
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
    if (!a || !b) return { rows: [], cross: null };
    const rows = [];
    for (const m of METRICS) {
      if (m.kinds && (!m.kinds.includes(a.kind || '2d') || !m.kinds.includes(b.kind || '2d'))) continue;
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
    return { rows, cross: crossCheck(a, b) };
  }

  // Compare the 2D transmission-line prediction with a 3D full-wave solve of the
  // same geometry: insertion/return loss at fmax and Z0 vs Re Zin.
  function crossCheck(a, b) {
    if (!a || !b) return null;
    const ka = a.kind || '2d', kb = b.kind || '2d';
    if (ka === kb) return null;
    const two = ka === '3d' ? b : a;
    const three = ka === '3d' ? a : b;
    const rows = [];
    const add = (key, label, unit, digits, tv, fv, lowerBetter, higherBetter) => {
      if (tv == null || fv == null) return;
      const delta = fv - tv;
      const pct = tv !== 0 ? delta / Math.abs(tv) * 100 : null;
      let better = null;
      if (Math.abs(delta) > 1e-9) {
        if (lowerBetter) better = delta < 0;
        else if (higherBetter) better = delta > 0;
      }
      rows.push({ key, label, unit, digits, two: tv, three: fv, delta, pct, better });
    };
    add('ilDb', 'Insertion loss @ fmax', 'dB', 2, num(two.ilDb), num(three.ilDb), true, false);
    add('rlDb', 'Return loss @ fmax', 'dB', 1, num(two.rlDb), num(three.rlDb), false, true);
    add('zinRe', 'Z₀ vs Re Zin @ fmax', 'Ω', 2, num(two.z0), num(three.zinRe), null, null);
    if (!rows.length) return null;
    return { two, three, rows };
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
    signature, snapshot, snapshot3d, add, remove, normalize, compare, crossCheck, overlay, sweepDiff,
    interpSeries, sanitizeEntry, sanitizeRecipe,
  };
});
