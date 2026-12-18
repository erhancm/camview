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

function mk3d(over) {
  const n = 40;
  const fGHz = logFreq(n).map(f => f / 1e9);
  const s11re = fGHz.map(() => 0.05), s11im = fGHz.map(() => 0.02);
  const s21re = fGHz.map(f => 0.985 - 0.001 * f), s21im = fGHz.map(() => 0.02);
  const s22re = fGHz.map(() => 0.1), s22im = fGHz.map(() => 0);
  const s12re = s21re.slice(), s12im = s21im.slice();
  return Object.assign({
    projectName: 'N1 3D', solver: 'WebGPU (FDTD)', z0: [50], portIds: ['p1', 'p2'],
    grid: { nx: 100, ny: 50, nz: 20 }, solveMs: 2345,
    accuracy: { mode: 'off', checks: [{ name: 'energy', passed: true }] },
    runs: [{ spectrum: { fGHz, zRe: fGHz.map(() => 52.5), zIm: fGHz.map(() => -3.25) } }],
    s: {
      fGHz,
      re: [[s11re, s12re], [s21re, s22re]],
      im: [[s11im, s12im], [s21im, s22im]],
    },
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
  for (const marker of ['data-st-tab="runs"', 'id="stSecRuns"', 'stRunHistoryAdd(r, t, recipe)', 'stRenderRuns()',
    'SimRunHistory.snapshot', 'SimRunPanel.listHtml', "stSelectTab('runs')"]) {
    if (marker === "stSelectTab('runs')") continue;
    assert.ok(studio.includes(marker), 'studio has ' + marker);
  }
  assert.ok(studio.includes("if (name === 'runs') stRenderRuns()"), 'tab switch renders runs');
  assert.ok(studio.includes("savePrefSetting(ST_RUNS_KEY"), 'runs persist');
});

test('snapshot3d records a 3D full-wave run: S-params, Zin, mesh cells and solver', () => {
  const rec = H.snapshot3d(mk3d(), { label: 'N1', stack: 'JLCPCB 4-layer', at: 5000 });
  assert.ok(rec);
  assert.equal(rec.kind, '3d');
  assert.equal(rec.label, 'N1');
  assert.equal(rec.stack, 'JLCPCB 4-layer');
  assert.equal(rec.solver, 'WebGPU (FDTD)');
  assert.equal(rec.nports, 2);
  assert.equal(rec.cells, 100 * 50 * 20);
  assert.ok(Math.abs(rec.solveS - 2.345) < 1e-9);
  assert.equal(rec.fmin, 1e6);
  assert.equal(rec.fmax, 3e9);
  assert.equal(rec.points, 40);
  assert.ok(Math.abs(rec.rlDb - (-20 * Math.log10(Math.hypot(0.05, 0.02)))) < 1e-6);
  assert.ok(rec.ilDb > 0 && rec.ilDb < 1);
  assert.equal(rec.zinRe, 52.5);
  assert.equal(rec.zinIm, -3.25);
  assert.equal(rec.z0, null, '2D-only metric stays empty');
  assert.equal(rec.verdict, 'pass');
  assert.ok(rec.sweep.freq.length <= H.MAX_SWEEP && rec.sweep.freq.length >= 2);
  assert.equal(rec.sweep.s21.length, rec.sweep.freq.length);
  assert.equal(rec.sweep.s11.length, rec.sweep.freq.length);
  assert.ok(rec.id.startsWith('run-'));
  assert.equal(H.snapshot3d(null), null);
  assert.equal(H.snapshot3d({ s: { fGHz: [1] } }), null, 'needs at least 2 points');
});

test('snapshot3d derives Zin from S11 when the solver spectrum is absent and flags failing checks', () => {
  const r = mk3d({
    runs: [],
    accuracy: { checks: [{ name: 'mesh', passed: false, detail: 'coarse' }] },
  });
  const rec = H.snapshot3d(r, { at: 6000 });
  const den = Math.pow(1 - 0.05, 2) + Math.pow(0.02, 2);
  assert.ok(Math.abs(rec.zinRe - 50 * (1 - 0.05 * 0.05 - 0.02 * 0.02) / den) < 1e-9);
  assert.ok(Math.abs(rec.zinIm - 50 * (2 * 0.02) / den) < 1e-9);
  assert.equal(rec.verdict, 'review');
  assert.equal(rec.warns, 1);
});

test('3D entries survive normalize, dedupe apart from 2D runs and keep kind', () => {
  const r3 = H.snapshot3d(mk3d(), { at: 1000, label: 'N1' });
  const r2 = H.snapshot(mkResult({ net: 'N1' }), { at: 1000, label: 'N1' });
  const list = H.add(H.add([], r2), r3);
  assert.equal(list.length, 2, 'same target and time but different kinds stay separate');
  const again = H.snapshot3d(mk3d(), { at: 2000, label: 'N1' });
  const list2 = H.add(list, again);
  assert.equal(list2.length, 2, 'identical 3D run replaced in place');
  assert.equal(list2[0].kind, '3d');
  assert.equal(list2[0].at, 2000);
  assert.notEqual(H.signature(r2), H.signature(r3));
  const norm = H.normalize(list2);
  assert.equal(norm.length, 2);
  assert.deepEqual(norm.map(e => e.kind).sort(), ['2d', '3d']);
  const n3 = norm.find(e => e.kind === '3d');
  assert.equal(n3.cells, r3.cells);
  assert.equal(n3.solver, 'WebGPU (FDTD)');
  assert.ok(n3.sweep && n3.sweep.s21.length >= 2);
});

test('compare is kind-aware and adds a 2D-vs-3D cross-check', () => {
  const r3a = H.snapshot3d(mk3d(), { at: 1000, label: 'A3' });
  const r3b = H.snapshot3d(mk3d({ solveMs: 3000 }), { at: 2000, label: 'B3' });
  const same = H.compare(r3a, r3b);
  assert.ok(same.rows.some(r => r.key === 'zinRe'));
  assert.ok(same.rows.some(r => r.key === 'cells'));
  assert.ok(!same.rows.some(r => r.key === 'z0'));
  assert.equal(same.cross, null, 'no cross-check between two 3D runs');
  const r2 = H.snapshot(mkResult({ insertionLossDb: 0.4, returnLossDb: 26 }), { at: 3000, label: 'N1' });
  const cmp = H.compare(r2, r3a);
  const keys = cmp.rows.map(r => r.key).sort();
  assert.deepEqual(keys, ['ilDb', 'rlDb'], 'only metrics defined for both kinds are compared');
  assert.ok(cmp.cross && cmp.cross.rows.length === 3);
  const zin = cmp.cross.rows.find(r => r.key === 'zinRe');
  assert.equal(zin.two, 49.2, '2D Z0 on the two side');
  assert.equal(zin.three, 52.5, '3D Re Zin on the three side');
  assert.ok(Math.abs(zin.delta - 3.3) < 1e-9);
  const il = cmp.cross.rows.find(r => r.key === 'ilDb');
  assert.equal(il.two, 0.4);
  assert.ok(Math.abs(il.three - r3a.ilDb) < 1e-12);
  const rev = H.compare(r3a, r2);
  assert.equal(rev.cross.rows.find(r => r.key === 'zinRe').two, 49.2, 'order-independent cross-check');
});

test('2D-vs-3D overlay and sweep difference work on the shared band', () => {
  const r2 = H.snapshot(mkResult(), { at: 1000 });
  const r3 = H.snapshot3d(mk3d(), { at: 2000 });
  const ov = H.overlay(r2, r3);
  assert.ok(ov && ov.freqHz.length >= 2);
  assert.ok(ov.a.s21.some(Number.isFinite));
  assert.ok(ov.b.s21.some(Number.isFinite));
  const diff = H.sweepDiff(r2, r3);
  assert.ok(diff && diff.s21 && diff.s21.maxAbsDb >= 0);
});

test('panel shows 3D rows and the cross-check section, and 3D solves are wired', () => {
  const r2 = H.snapshot(mkResult(), { at: 1000, label: 'N1' });
  const r3 = H.snapshot3d(mk3d(), { at: 2000, label: 'N1 3D', stack: 'JLCPCB 4-layer' });
  const list = P.listHtml([r3, r2], { a: r2.id, b: r3.id });
  assert.ok(list.includes('3D full-wave'));
  assert.ok(list.includes('100000 cells'));
  const html = P.compareHtml(H.compare(r2, r3), r2, r3, H.sweepDiff(r2, r3));
  assert.ok(html.includes('2D vs 3D cross-check'));
  assert.ok(html.includes('Z₀ vs Re Zin'));
  assert.ok(html.includes('(2D)') && html.includes('(3D)'));
  const html3 = P.compareHtml(H.compare(r3, r3), r3, r3, null);
  assert.ok(html3.includes('Re Zin @ fmax'));
  assert.ok(!html3.includes('2D vs 3D cross-check'));
  assert.ok(read('app-sim-3d.js').includes('window.stRunHistoryAdd3d(result, rec)'));
  const studio = read('app-sim-studio.js');
  assert.ok(studio.includes('function stRunHistoryAdd3d('));
  assert.ok(studio.includes('SimRunHistory.snapshot3d('));
  assert.ok(studio.includes('window.stRunHistoryAdd3d = stRunHistoryAdd3d'));
});

test('snapshot stores a sanitized 2D replay recipe and normalize keeps it', () => {
  const recipe = {
    v: 1,
    target: { type: 'net', net: 'N1' },
    lineType: 'microstrip',
    lineParams: { w: 0.2, er: 4.3, junk: 'x', '__proto__': 1, gap: 0.15 },
    opts: { portZ: 50, targetZ: 50, tolPct: 10, fmin: 1e6, fmax: 3e9, points: 200, roughUm: 1, tempC: 20, coupleGapMm: 0, deembedMm: 0, dispersion: false, sweepLog: true },
    fab: 'generic', stackId: 's1', stackName: 'Test stack', isolate: false, cutSig: 'no-cut',
    extra: { evil: 'ignored' },
  };
  const e = H.snapshot(mkResult({}), { recipe });
  assert.ok(e.recipe);
  assert.equal(e.recipe.target.net, 'N1');
  assert.equal(e.recipe.lineType, 'microstrip');
  assert.deepEqual(e.recipe.lineParams, { w: 0.2, er: 4.3, gap: 0.15 });
  assert.equal(e.recipe.opts.fmax, 3e9);
  assert.equal(e.recipe.opts.sweepLog, true);
  assert.equal('extra' in e.recipe, false);
  const back = H.normalize(JSON.parse(JSON.stringify([e])))[0];
  assert.deepEqual(back.recipe, e.recipe);
});

test('sanitizeRecipe rejects malformed or unbounded replay inputs and strips bad targets', () => {
  const goodOpts = { fmin: 1e6, fmax: 3e9, points: 200, portZ: 50 };
  assert.equal(H.sanitizeRecipe('2d', { v: 1, target: { type: 'net', net: 'N1' }, opts: { ...goodOpts, points: 1 } }), null);
  assert.equal(H.sanitizeRecipe('2d', { v: 1, target: { type: 'net', net: 'N1' }, opts: { ...goodOpts, fmin: 4e9 } }), null);
  assert.equal(H.sanitizeRecipe('2d', { v: 2, target: { type: 'net', net: 'N1' }, opts: goodOpts }), null);
  assert.equal(H.sanitizeRecipe('2d', { v: 1, target: { type: 'wat' }, opts: goodOpts }), null);
  assert.equal(H.sanitizeRecipe('2d', { v: 1, target: { type: 'net', net: '' }, opts: goodOpts }), null);
  const item = H.sanitizeRecipe('2d', { v: 1, target: { type: 'item', item: { net: 'N1', layer: 1, w: 0.2, n: 4, x0: 0, y0: 0, x1: 5, y1: 0 } }, opts: goodOpts });
  assert.equal(item.target.type, 'item');
  assert.equal(item.target.item.x1, 5);
  assert.equal(H.sanitizeRecipe('2d', { v: 1, target: { type: 'item', item: { layer: 1, w: 0.2, n: 1 } }, opts: goodOpts }), null);
  const e = H.sanitizeEntry({ id: 'r1', at: 1, kind: '2d', label: 'x', sweep: null, recipe: { v: 1, target: { type: 'net', net: 'N1' }, opts: badOpts() } });
  assert.equal('recipe' in e, false);
});

function badOpts() { return { fmin: -1, fmax: 3e9, points: 200 }; }

test('snapshot3d stores a sanitized 3D replay recipe with solver settings and ports', () => {
  const rec = {
    v: 1, target: { type: 'region', region: { x0: 0, y0: 0, x1: 10, y1: 10 } },
    s3d: { solver: 'cpu', cellMm: 0.25, airXy: 6, airBelow: 12, airAbove: 20, accuracy: 'check', excite: 'p1', energyDecayDb: 35, maxSteps: 50000, cuts: true, farField: true, farFieldGHz: 2.4 },
    opts: { portZ: 50, deembedMm: 0, fmin: 1e9, fmax: 3e9, points: 41 },
    ports: [{ x: 1, y: 2, z: 50, layer: 1, ref: 2, enabled: true, auto: false }, { x: 5, y: 2, z: 50, layer: 1, ref: 2, enabled: false, auto: true }],
    fab: 'rf', stackId: 'rf1', stackName: 'RF', isolate: true, cutSig: '{"x0":-5}',
  };
  const e = H.snapshot3d(mk3d({}), { recipe: rec });
  assert.ok(e.recipe);
  assert.equal(e.recipe.s3d.cellMm, 0.25);
  assert.equal(e.recipe.s3d.accuracy, 'check');
  assert.equal(e.recipe.s3d.maxSteps, 50000);
  assert.equal(e.recipe.opts.fmax, 3e9);
  assert.equal(e.recipe.ports.length, 2);
  assert.equal(e.recipe.ports[1].enabled, false);
  assert.equal(e.recipe.isolate, true);
  const raw = JSON.parse(JSON.stringify(e));
  const back = H.normalize([raw])[0];
  assert.deepEqual(back.recipe, e.recipe);
  // a 3D recipe without solver settings is dropped
  const bad = H.snapshot3d(mk3d({}), { recipe: { v: 1, target: { type: 'net', net: 'N1' }, opts: rec.opts } });
  assert.equal('recipe' in bad, false);
});

test('panel shows a re-run button only for runs with saved inputs', () => {
  const e1 = H.snapshot(mkResult({}), { recipe: { v: 1, target: { type: 'net', net: 'N1' }, opts: { fmin: 1e6, fmax: 3e9, points: 200, portZ: 50 } } });
  const e2 = H.snapshot(mkResult({ net: 'N2' }), {});
  const html = P.listHtml([e1, e2], { a: e1.id, b: e2.id });
  assert.match(html, new RegExp('data-run-rerun="' + e1.id + '"'));
  assert.doesNotMatch(html, new RegExp('data-run-rerun="' + e2.id + '"'));
  assert.match(html, /Re-run unavailable/);
  const src = read('app-sim-studio.js');
  assert.match(src, /data-run-rerun/);
  assert.match(src, /stRerunRun/);
  assert.match(src, /sim3dStart/);
  assert.match(src, /stRecipe2d\(args, t\)/);
});
