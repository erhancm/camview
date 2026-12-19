/* CAMView — check every RF net against its own impedance target.
 * One row per RF net entry (www/rf-nets.js):
 *   { net, pair?, kind, z0, tolPct, status: 'pass' | 'fail' | 'error',
 *     zMin, zMax, worstZ, worstPct (signed %), lengthMm, layer, bbMm, message,
 *     skewPs?, maxSkewPs?, issues?: [{ title, text }] }
 * A differential pair also fails on the pair checks of TraceSimDiff.verifyPair
 * (skew over the entry's skewPs limit, gap spread, overlap, coupling): those
 * land in `issues`, the impedance stays in worstZ/worstPct.
 * bbMm is the box (in mm, board coordinates) of the worst section, so a
 * results row can zoom the board to where the net misses its target.
 * The solvers are passed in (TraceSim, TraceSimDiff), so this stays pure.
 * Classic script (window.RfCheck) and require(). */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RfCheck = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const fin = Number.isFinite;
  const DEFAULT_SKEW_PS = 10; // same as RfNets.DEFAULT_SKEW_PS
  const dev = (z, t) => (z - t) / t * 100;

  // Box of the path segments on `layer` (width `widthMm` when given), in mm.
  function partsBox(segs, layer, widthMm) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const s of segs || []) {
      if (s.layer !== layer) continue;
      if (widthMm != null && Math.abs(s.widthMm - widthMm) > 1e-3) continue;
      const h = (s.widthMm || 0) / 2;
      for (const pts of s.parts || []) {
        for (let i = 0; i + 1 < pts.length; i += 2) {
          x0 = Math.min(x0, pts[i] - h); x1 = Math.max(x1, pts[i] + h);
          y0 = Math.min(y0, pts[i + 1] - h); y1 = Math.max(y1, pts[i + 1] + h);
        }
      }
    }
    return fin(x0) ? [x0, y0, x1, y1] : null;
  }
  function unionBox(a, b) {
    if (!a) return b; if (!b) return a;
    return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
  }

  function baseRow(e) {
    const row = { net: e.net, kind: e.kind, z0: e.z0, tolPct: e.tolPct, status: 'error',
      zMin: null, zMax: null, worstZ: null, worstPct: null, lengthMm: null, layer: null, bbMm: null, message: '' };
    if (e.pair) row.pair = e.pair;
    return row;
  }

  // A single-ended net: every layer/width section's Z0 against the target.
  function checkSe(e, ctx) {
    const row = baseRow(e);
    const r = ctx.TraceSim.simulate(Object.assign({}, ctx.simOpts || {}, {
      model: ctx.model, stackup: ctx.stackup, net: e.net, targetZ: e.z0, tolerancePct: e.tolPct,
    }));
    row.lengthMm = r.lengthMm;
    let worst = null;
    for (const c of r.crossSections || []) {
      const z = +c.z0;
      if (!fin(z)) continue;
      row.zMin = row.zMin == null ? z : Math.min(row.zMin, z);
      row.zMax = row.zMax == null ? z : Math.max(row.zMax, z);
      if (!worst || Math.abs(dev(z, e.z0)) > Math.abs(dev(+worst.z0, e.z0))) worst = c;
    }
    if (!worst) { row.message = 'No cross-section could be solved.'; return row; }
    row.worstZ = +worst.z0;
    row.worstPct = dev(row.worstZ, e.z0);
    row.layer = worst.layer;
    row.bbMm = partsBox(r.segments, worst.layer, worst.widthMm) || partsBox(r.segments, worst.layer);
    const ok = Math.abs(row.worstPct) <= e.tolPct;
    row.status = ok ? 'pass' : 'fail';
    row.message = ok
      ? `Z₀ ${fmtZ(row.zMin, row.zMax)} within ±${e.tolPct} % of ${e.z0} Ω.`
      : `L${worst.layer}, ${(+worst.widthMm).toFixed(3)} mm wide: Z₀ ${row.worstZ.toFixed(1)} Ω (${sign(row.worstPct)} % from ${e.z0} Ω).`;
    return row;
  }

  // verifyPair's warnings other than the impedance ones (reported as Zdiff).
  const Z_CHECK = /impedance|zdiff/i;
  function pairIssues(r) {
    return (r.checks || []).filter(c => c && c.level === 'warn' && !Z_CHECK.test(c.title || ''))
      .map(c => ({ title: String(c.title || ''), text: String(c.text || '') }));
  }
  function withIssues(row, issues, zOk) {
    if (!issues.length) return row;
    row.issues = issues;
    row.status = 'fail';
    const more = issues.length - (zOk ? 1 : 0);
    if (zOk) row.message = issues[0].title + '.';
    if (more > 0) row.message += ` ${zOk ? 'And ' : 'Also '}${more} other pair issue${more === 1 ? '' : 's'}.`;
    return row;
  }

  // A differential pair: every coupled section's Zdiff against the target,
  // then the pair checks (skew, gap, coupling).
  function checkDiff(e, ctx) {
    const row = baseRow(e);
    if (!e.pair) { row.message = 'No partner net: set the pair before checking.'; return row; }
    row.maxSkewPs = fin(e.skewPs) ? e.skewPs : DEFAULT_SKEW_PS;
    const r = ctx.TraceSimDiff.verifyPair(Object.assign({}, ctx.diffOpts || {}, {
      model: ctx.model, stackup: ctx.stackup, netA: e.net, netB: e.pair, targetDiffZ: e.z0, tolerancePct: e.tolPct,
      maxSkewPs: row.maxSkewPs,
    }));
    row.lengthMm = fin(r.lengthA) && fin(r.lengthB) ? Math.max(r.lengthA, r.lengthB) : null;
    if (fin(r.skewPs)) row.skewPs = r.skewPs;
    const issues = pairIssues(r);
    let worst = null;
    for (const s of r.sections || []) {
      const z = +s.zDiff;
      if (!fin(z)) continue;
      row.zMin = row.zMin == null ? z : Math.min(row.zMin, z);
      row.zMax = row.zMax == null ? z : Math.max(row.zMax, z);
      if (!worst || Math.abs(dev(z, e.z0)) > Math.abs(dev(+worst.zDiff, e.z0))) worst = s;
    }
    if (!worst) {
      row.message = (r.sections || []).length ? 'The coupled cross-section could not be solved.' : 'No coupled run found between the two nets.';
      const paths = r.paths || {};
      row.bbMm = unionBox(partsBox(paths.a, firstLayer(paths.a)), partsBox(paths.b, firstLayer(paths.b)));
      row.status = 'fail';
      const rest = issues.filter(i => !/^No coupled run/i.test(i.title));
      if (rest.length) row.issues = rest;
      return row;
    }
    row.worstZ = +worst.zDiff;
    row.worstPct = dev(row.worstZ, e.z0);
    row.layer = worst.layer;
    const paths = r.paths || {};
    row.bbMm = unionBox(partsBox(paths.a, worst.layer), partsBox(paths.b, worst.layer));
    const ok = Math.abs(row.worstPct) <= e.tolPct;
    row.status = ok ? 'pass' : 'fail';
    row.message = ok
      ? `Zdiff ${fmtZ(row.zMin, row.zMax)} within ±${e.tolPct} % of ${e.z0} Ω.`
      : `L${worst.layer}, gap ${(+worst.gapMm).toFixed(3)} mm: Zdiff ${row.worstZ.toFixed(1)} Ω (${sign(row.worstPct)} % from ${e.z0} Ω).`;
    if (ok && !issues.length && fin(row.skewPs)) row.message += ` Skew ${row.skewPs.toFixed(1)} ps (limit ${row.maxSkewPs} ps).`;
    return withIssues(row, issues, ok);
  }
  function firstLayer(segs) { return segs && segs.length ? segs[0].layer : null; }
  function fmtZ(a, b) { return Math.abs(a - b) < 0.05 ? `${a.toFixed(1)} Ω` : `${a.toFixed(1)}–${b.toFixed(1)} Ω`; }
  function sign(p) { return (p >= 0 ? '+' : '−') + Math.abs(p).toFixed(1); }

  // Check one RF net entry; never throws (a solver error becomes an error row).
  function checkEntry(e, ctx) {
    try { return e.kind === 'diff' ? checkDiff(e, ctx) : checkSe(e, ctx); }
    catch (err) {
      const row = baseRow(e);
      row.message = err && err.message ? err.message : String(err);
      return row;
    }
  }

  // Failures first (worst deviation first), then errors, then passes by name.
  const RANK = { fail: 0, error: 1, pass: 2 };
  function sortRows(rows) {
    return rows.slice().sort((a, b) => (RANK[a.status] - RANK[b.status])
      || (Math.abs(b.worstPct || 0) - Math.abs(a.worstPct || 0))
      || String(a.net).localeCompare(String(b.net), undefined, { numeric: true }));
  }
  function summary(rows) {
    const s = { total: rows.length, pass: 0, fail: 0, error: 0 };
    for (const r of rows) s[r.status]++;
    return s;
  }
  function summaryText(rows) {
    const s = summary(rows);
    if (!s.total) return 'No RF nets checked.';
    const parts = [`${s.pass} of ${s.total} RF net${s.total === 1 ? '' : 's'} meet${s.pass === 1 ? 's' : ''} target`];
    if (s.fail) parts.push(`${s.fail} miss${s.fail === 1 ? 'es' : ''} it`);
    if (s.error) parts.push(`${s.error} could not be checked`);
    return parts.join(', ') + '.';
  }

  // Results as CSV, in table order. quote is CsvCell.quote (formula-safe);
  // net names come from untrusted design files.
  function csvText(rows, quote) {
    const q = quote || (typeof CsvCell !== 'undefined' ? CsvCell.quote : null);
    if (typeof q !== 'function') throw new Error('csvText needs CsvCell.quote');
    const n = (v, d) => (v == null || !Number.isFinite(+v) ? '' : (+v).toFixed(d));
    const head = ['Net', 'Pair', 'Kind', 'Target ohm', 'Tolerance %', 'Z min ohm', 'Z max ohm', 'Worst ohm',
      'Deviation %', 'Length mm', 'Layer', 'Skew ps', 'Result', 'Message', 'Issues'];
    const lines = [head.join(',')];
    for (const r of sortRows(rows)) {
      lines.push([
        q(r.net), q(r.pair || ''), r.kind === 'diff' ? 'diff' : 'se', n(r.z0, 2), n(r.tolPct, 1),
        n(r.zMin, 2), n(r.zMax, 2), n(r.worstZ, 2), n(r.worstPct, 2), n(r.lengthMm, 3),
        q(r.layer == null ? '' : r.layer), n(r.skewPs, 1), r.status, q(r.message || ''),
        q((r.issues || []).map(x => x.title).join('; ')),
      ].join(','));
    }
    return lines.join('\r\n') + '\r\n';
  }

  return { checkEntry, sortRows, summary, summaryText, partsBox, csvText };
});
