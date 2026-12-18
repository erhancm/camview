'use strict';
// Microstrip impedance sweep: target Z0 list → width/εeff/λg rows and a
// dense curve that renders an inline SVG chart. Checked against the
// single-point calculators and scaling/monotonicity laws.
const test = require('node:test');
const assert = require('node:assert/strict');
const Q = require('../www/rf-calc-qwt.js');
const M = require('../www/rf-calc-microstrip.js');
const S = require('../www/rf-calc-sweep.js');

function near(actual, expected, tol, label) {
  assert.ok(Math.abs(actual - expected) <= tol, `${label}: expected ${expected} ± ${tol}, got ${actual}`);
}

test('default sweep covers 25–150 ohm and rows round-trip through fromWidth', () => {
  const er = 3.66, hMm = 0.508, f0GHz = 2.45;
  const rows = S.sweepTargets({ er, hMm, f0GHz });
  assert.deepEqual(rows.map(r => r.targetZ), S.DEFAULT_TARGETS);
  assert.equal(rows[0].targetZ, 25);
  assert.equal(rows[rows.length - 1].targetZ, 150);
  for (const r of rows) {
    const m = M.fromWidth({ widthMm: r.widthMm, f0GHz, er, hMm });
    near(r.widthMm, Q.widthForZ(r.targetZ, er, hMm), 1e-9, `width ${r.targetZ}`);
    near(m.z0, r.targetZ, r.targetZ * 0.005, `round-trip Z0 ${r.targetZ}`);
    near(r.epsEff, m.epsEff, 1e-12, `epsEff ${r.targetZ}`);
    near(r.lambdaGMm, m.lambdaGMm, 1e-12, `lambdaG ${r.targetZ}`);
    near(r.quarterMm, r.lambdaGMm / 4, 1e-12, `quarter ${r.targetZ}`);
    near(r.wOverH, r.widthMm / hMm, 1e-12, `w/h ${r.targetZ}`);
  }
  const r50 = rows.find(r => r.targetZ === 50);
  near(r50.widthMm, 1.112, 0.005, '50 ohm width on 0.508 mm Rogers 4350B');
  near(r50.z0, 50, 0.3, '50 ohm Z0');
});

test('width decreases while epsEff, λg and λg/4 increase with target impedance', () => {
  const rows = S.sweepTargets({ er: 4.4, hMm: 1.6, f0GHz: 2.45 });
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1], b = rows[i];
    assert.ok(b.widthMm < a.widthMm, `width drops ${a.targetZ}->${b.targetZ}`);
    assert.ok(b.epsEff < a.epsEff, `epsEff drops ${a.targetZ}->${b.targetZ}`);
    assert.ok(b.lambdaGMm > a.lambdaGMm, `lambdaG grows ${a.targetZ}->${b.targetZ}`);
    assert.ok(b.quarterMm > a.quarterMm, `quarter grows ${a.targetZ}->${b.targetZ}`);
  }
  const wide = rows[0], narrow = rows[rows.length - 1];
  assert.ok(wide.widthMm > narrow.widthMm * 10, '25 Ω is over 10x wider than 150 Ω');
});

test('substrate scaling leaves impedances and λg unchanged, frequency scales λg', () => {
  const base = { er: 4.4, hMm: 0.8, f0GHz: 2.45 };
  const a = S.sweepTargets(base);
  const scaled = S.sweepTargets({ ...base, hMm: 3.2 });
  for (let i = 0; i < a.length; i++) {
    near(scaled[i].widthMm, a[i].widthMm * 4, 1e-9, `width scales with h at ${a[i].targetZ}`);
    near(scaled[i].z0, a[i].z0, 1e-6, `Z0 invariant at ${a[i].targetZ}`);
    near(scaled[i].lambdaGMm, a[i].lambdaGMm, 1e-12, `λg invariant at ${a[i].targetZ}`);
  }
  const doubled = S.sweepTargets({ ...base, f0GHz: 4.9 });
  for (let i = 0; i < a.length; i++) near(doubled[i].lambdaGMm, a[i].lambdaGMm / 2, 1e-12, 'f doubles halves λg');
});

test('curve has requested sample count, increasing Z, and is consistent with the table', () => {
  const base = { er: 3.66, hMm: 0.508, f0GHz: 2.45 };
  const curve = S.sweepCurve({ ...base, zMin: 25, zMax: 150, n: 11 });
  assert.equal(curve.length, 11);
  near(curve[0].targetZ, 25, 1e-12, 'curve start');
  near(curve[curve.length - 1].targetZ, 150, 1e-12, 'curve end');
  const row50 = S.sweepTargets(base).find(r => r.targetZ === 50);
  const c50 = curve.find(r => Math.abs(r.targetZ - 50) < 1e-9);
  assert.ok(c50, 'curve samples 50 ohm');
  near(c50.widthMm, row50.widthMm, 1e-9, 'curve width at 50 Ω');
  near(c50.lambdaGMm, row50.lambdaGMm, 1e-12, 'curve λg at 50 Ω');
  for (let i = 1; i < curve.length; i++) assert.ok(curve[i].targetZ > curve[i - 1].targetZ, 'x increases');
});

test('chartSvg renders both series with valid finite coordinates', () => {
  const curve = S.sweepCurve({ er: 4.4, hMm: 1.6, f0GHz: 2.45, n: 9 });
  const svg = S.chartSvg({ curve });
  assert.match(svg, /^<svg [^>]*viewBox="0 0 264 128"/);
  assert.ok(svg.endsWith('</svg>'));
  assert.ok(!/NaN|undefined|Infinity/.test(svg), 'no non-finite output');
  assert.match(svg, /data-series="widthMm"/);
  assert.match(svg, /data-series="lambdaGMm"/);
  assert.equal((svg.match(/<polyline /g) || []).length, 2);
  const pts = svg.match(/points="([^"]+)"/g) || [];
  assert.equal(pts.length, 2);
  for (const p of pts) {
    const coords = p.slice(8, -1).trim().split(/\s+/);
    assert.equal(coords.length, 9, '9 curve points plotted');
    for (const xy of coords) assert.match(xy, /^\d+\.\d,\d+\.\d$/);
  }
  assert.match(svg, /Width \(mm\)/);
  assert.match(svg, /λg \(mm\)/);
  assert.match(svg, />25 Ω</);
  assert.match(svg, />150 Ω</);
});

test('invalid inputs are rejected', () => {
  assert.throws(() => S.sweepTargets({ er: 0.5, hMm: 1, f0GHz: 2.45 }), /permittivity/);
  assert.throws(() => S.sweepTargets({ er: 4.4, hMm: 0, f0GHz: 2.45 }), /Substrate height/);
  assert.throws(() => S.sweepTargets({ er: 4.4, hMm: 1, f0GHz: 0 }), /Frequency/);
  assert.throws(() => S.sweepTargets({ er: 4.4, hMm: 1, f0GHz: 2.45, targets: [0] }), /Target impedance/);
  assert.throws(() => S.sweepCurve({ er: 4.4, hMm: 1, f0GHz: 2.45, zMin: 60, zMax: 50 }), /Sweep range/);
  assert.throws(() => S.sweepCurve({ er: 4.4, hMm: 1, f0GHz: 2.45, n: 1 }), /two points/);
  assert.throws(() => S.chartSvg({ curve: [] }), /two points/);
});

test('index.html loads the sweep module after embedded and wires the studio button', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const www = path.join(__dirname, '..', 'www');
  const html = fs.readFileSync(path.join(www, 'index.html'), 'utf8');
  const studio = fs.readFileSync(path.join(www, 'app-sim-studio.js'), 'utf8');
  const emb = html.indexOf('<script src="rf-calc-embedded.js');
  const sweep = html.indexOf('<script src="rf-calc-sweep.js');
  const steps = html.indexOf('<script src="rf-calc-steps.js');
  assert.ok(emb > 0 && sweep > emb && steps > sweep, 'rf-calc-sweep.js loads after embedded and before steps');
  assert.ok(studio.includes('id="stCalcSweep"'), 'sweep button present');
  assert.match(studio, /RfCalcSweep\.sweepTargets/);
  assert.match(studio, /RfCalcSweep\.chartSvg/);
});
