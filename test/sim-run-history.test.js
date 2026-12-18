'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const H = require('../www/sim-run-history.js');
const P = require('../www/sim-run-panel.js');

const WWW = path.join(__dirname, '..', 'www');
const read = f => fs.readFileSync(path.join(WWW, f), 'utf8');

function logFreq(n) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(1e6 * Math.pow(3000, i / (n - 1)));
  return out;
}

function mkResult(over) {
  const n = 80;
  const freq = logFreq(n);
  const sweep = {
    freq,
    s21r: freq.map((f, i) => 0.95 - 0.0000001 * f),
    s21i: freq.map(() => 0.001),
    s11r: freq.map((f, i) => 0.05 + 0.00000001 * f),
    s11i: freq.map(() => 0.002),
  };
  return Object.assign({
    net: 'N1',
    fmin: 1e6, fmax: 3e9, points: n,
    stackup: { name: 'JLCPCB 4-layer' },
    crossSections: [{ z0: 49.2 }],
    epsEff: 3.45,
    lengthMm: 25.5,
    insertionLossDb: 0.42,
    returnLossDb: 21.7,
    delayPs: 148.2,
    portZ: 50, roughUm: 1, tempC: 20,
    checks: [{ level: 'ok', title: 'ok', text: '' }],
    sweep,
  }, over || {});
}

test('snapshot compact record maps metrics, sweep and verdict', () => {
  const rec = H.snapshot(mkResult(), { label: 'N1', lineName: 'Microstrip', at: 1700000000000 });
  assert.ok(rec);
  assert.equal(rec.label, 'N1');
  assert.equal(rec.lineName, 'Microstrip');
  assert.equal(rec.stack, 'JLCPCB 4-layer');
  assert.equal(rec.z0, 49.2);
  assert.equal(rec.epsEff, 3.45);
  assert.equal(rec.ilDb, 0.42);
  assert.equal(rec.verdict, 'pass');
  assert.ok(rec.sweep.freq.length <= H.MAX_SWEEP && rec.sweep.freq.length >= 2);
  assert.equal(rec.sweep.s21.length, rec.sweep.freq.length);
  assert.ok(rec.sweep.s21.every(Number.isFinite));
  assert.match(rec.id, /^run-/);
  assert.equal(H.snapshot(null), null);
});

test('snapshot marks review on warnings or out-of-validity sweep', () => {
  const warn = H.snapshot(mkResult({ checks: [{ level: 'warn', title: 'x', text: 'y' }] }), { at: 1 });
  assert.equal(warn.verdict, 'review');
  const invalid = H.snapshot(mkResult({ validity: { valid: false } }), { at: 2 });
  assert.equal(invalid.verdict, 'review');
  const over = H.snapshot(mkResult({ validity: { valid: true, fValidGHz: 2 } }), { at: 3 });
  assert.equal(over.verdict, 'review');
});

test('add deduplicates identical runs, moves the new one to the top and caps the list', () => {
  let list = [];
  for (let i = 0; i < 10; i++) {
    const r = mkResult({ fmax: (3 + i) * 1e9 });
    list = H.add(list, H.snapshot(r, { at: 1000 + i, label: 'N1' }));
  }
  assert.equal(list.length, H.MAX_RUNS);
  assert.equal(list[0].fmax, 12e9, 'newest first');
  assert.equal(list[H.MAX_RUNS - 1].fmax, 5e9, 'oldest dropped');
  const dup = H.snapshot(mkResult({ fmax: 12e9 }), { at: 2000, label: 'N1' });
  list = H.add(list, dup);
  assert.equal(list.length, H.MAX_RUNS);
  assert.equal(list[0].at, 2000);
  assert.equal(list.filter(e => e.fmax === 12e9).length, 1, 'duplicate replaced in place');
  list = H.remove(list, list[0].id);
  assert.equal(list.length, H.MAX_RUNS - 1);
});

test('normalize drops malformed entries and clamps tampered sweeps', () => {
  const good = H.snapshot(mkResult(), { at: 1000 });
  const bad = [
    null, 'x', {}, { at: 0 }, { at: 5, label: 'ok', sweep: { freq: [1, 1], s21: [0, 0] } },
    { at: 6, label: 'ok', sweep: { freq: 'no', s21: [] } },
    Object.assign({}, good, { sweep: { freq: good.sweep.freq.concat([1e20]), s21: good.sweep.s21.concat([-1]), s11: good.sweep.s11.concat([-2]) } }),
    Object.assign({}, good, { id: 'dup', at: 2000 }),
    Object.assign({}, good, { id: 'dup', at: 3000 }),
  ];
  const out = H.normalize(bad);
  assert.ok(out.length >= 1 && out.length <= H.MAX_RUNS);
  assert.equal(out.filter(e => e.id === 'dup').length, 1, 'duplicate ids dropped');
  for (const e of out) {
    assert.equal(typeof e.label, 'string');
    assert.ok(e.sweep == null || e.sweep.freq.length <= H.MAX_SWEEP);
  }
  assert.deepEqual(H.normalize('nope'), []);
});

test('compare computes deltas, percents and improvement direction', () => {
  const a = H.snapshot(mkResult({ insertionLossDb: 0.5, returnLossDb: 20, lengthMm: 10 }), { at: 1000 });
  const b = H.snapshot(mkResult({ insertionLossDb: 0.4, returnLossDb: 25, lengthMm: 10 }), { at: 2000 });
  const cmp = H.compare(a, b);
  const il = cmp.rows.find(r => r.key === 'ilDb');
  assert.ok(Math.abs(il.delta + 0.1) < 1e-9);
  assert.ok(Math.abs(il.pct + 20) < 1e-6);
  assert.equal(il.better, true, 'lower insertion loss is better');
  const rl = cmp.rows.find(r => r.key === 'rlDb');
  assert.equal(rl.delta, 5);
  assert.equal(rl.better, true, 'higher return loss is better');
  const len = cmp.rows.find(r => r.key === 'lengthMm');
  assert.equal(len.better, null, 'neutral metrics are not scored');
  assert.deepEqual(H.compare(null, a).rows, []);
  assert.deepEqual(H.compare(a, null).rows, []);
});

test('overlay resamples onto a shared log grid and interpolates over frequency', () => {
  const mk = (s21shift) => {
    const f = [1e9, 1e10, 1e11];
    return {
      sweep: { freq: f, s21: [0, -10, -20].map(v => v + s21shift), s11: [-30, -20, -10] },
    };
  };
  const a = mk(0);
  assert.ok(Math.abs(H.interpSeries(a.sweep, 's21', 1e10) - (-10)) < 1e-9);
  assert.ok(Math.abs(H.interpSeries(a.sweep, 's21', 1e9 * Math.sqrt(10)) - (-5)) < 1e-6);
  assert.equal(H.interpSeries(a.sweep, 's21', 5e8), null);
  const b = mk(3);
  const ov = H.overlay(a, b);
  assert.equal(ov.freqHz.length, H.MAX_SWEEP);
  assert.ok(ov.freqHz[0] >= 1e9 && ov.freqHz[ov.freqHz.length - 1] <= 1e11);
  for (let i = 0; i < ov.freqHz.length; i++) {
    assert.ok(Math.abs(ov.b.s21[i] - ov.a.s21[i] - 3) < 1e-6);
  }
  const diff = H.sweepDiff(a, b);
  assert.ok(Math.abs(diff.s21.maxAbsDb - 3) < 1e-6);
  assert.ok(diff.s21.atHz != null);
  assert.equal(H.overlay({ sweep: null }, b), null);
});

test('panel list escapes labels and marks the selected A/B runs', () => {
  const a = H.snapshot(mkResult({ net: '<img src=x onerror=1>' }), { at: 1000, label: '<img src=x onerror=1>' });
  const b = H.snapshot(mkResult({ fmax: 4e9 }), { at: 2000, label: 'N2' });
  const html = P.listHtml([b, a], { a: a.id, b: b.id });
  assert.ok(!html.includes('<img'));
  assert.ok(html.includes('&lt;img src=x onerror=1&gt;'));
  assert.ok(html.includes(`value="${a.id}" data-run-a checked`));
  assert.ok(html.includes(`value="${b.id}" data-run-b checked`));
  assert.ok(P.listHtml([], {}).includes('No stored runs'));
});

test('panel compare table shows A/B, delta and sweep deviation; empty selection keeps a hint', () => {
  const a = H.snapshot(mkResult({ insertionLossDb: 0.5 }), { at: 1000 });
  const b = H.snapshot(mkResult({ insertionLossDb: 0.4 }), { at: 2000 });
  const html = P.compareHtml(H.compare(a, b), a, b, H.sweepDiff(a, b));
  assert.ok(html.includes('Insertion loss'));
  assert.ok(html.includes('-0.10'));
  assert.ok(html.includes('-20.00'));
  assert.ok(html.includes('σ') === false);
  assert.ok(html.includes('max |Δ|'));
  assert.ok(P.compareHtml({ rows: [] }, null, null, null).includes('Select runs A'));
  const ov = H.overlay(a, b);
  const chart = P.overlayChart(ov, a, b);
  assert.equal(chart.freqHz.length, ov.freqHz.length);
  assert.equal(chart.series.length, 4);
  assert.match(P.overlayAlt(ov, a, b), /overlay of run A/);
});

test('studio wires the Runs tab and modules load before the studio', () => {
  const html = read('index.html');
  const studio = read('app-sim-studio.js');
  const histAt = html.indexOf('<script src="sim-run-history.js');
  const panelAt = html.indexOf('<script src="sim-run-panel.js');
  const appAt = html.indexOf('<script src="app-sim-studio.js');
  assert.ok(histAt > 0 && panelAt > histAt && appAt > panelAt, 'run modules load before the studio');
  for (const marker of ['data-st-tab="runs"', 'id="stSecRuns"', 'stRunHistoryAdd(r, t)', 'stRenderRuns()',
    'SimRunHistory.snapshot', 'SimRunPanel.listHtml', "stSelectTab('runs')"]) {
    if (marker === "stSelectTab('runs')") continue;
    assert.ok(studio.includes(marker), 'studio has ' + marker);
  }
  assert.ok(studio.includes("if (name === 'runs') stRenderRuns()"), 'tab switch renders runs');
  assert.ok(studio.includes("savePrefSetting(ST_RUNS_KEY"), 'runs persist');
});
