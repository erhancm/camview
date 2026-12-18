'use strict';
// Variable sweep: sweep h, er, w or f0 through the microstrip model and render
// a table-ready row list plus a two-panel SVG chart. Checked against the
// single-point microstrip calculator and monotonicity/scaling laws.
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../www/rf-calc-microstrip.js');
const V = require('../www/rf-calc-varsweep.js');

function near(actual, expected, tol, label) {
  assert.ok(Math.abs(actual - expected) <= tol, `${label}: expected ${expected} ± ${tol}, got ${actual}`);
}

test('h sweep spans 0.8–2.0 mm and each row matches fromWidth', () => {
  const base = { er: 4.4, hMm: 1.6, widthMm: 1.0, f0GHz: 2.45 };
  const rows = V.sweepVariation({ ...base, name: 'h', from: 0.8, to: 2.0, n: 7 });
  assert.equal(rows.length, 7);
  near(rows[0].value, 0.8, 1e-12, 'first value');
  near(rows[6].value, 2.0, 1e-12, 'last value');
  near(rows[3].value, 1.4, 1e-12, 'midpoint');
  rows.forEach((r, i) => {
    near(r.value, 0.8 + 1.2 * i / 6, 1e-12, `sample ${i}`);
    const m = M.fromWidth({ ...base, hMm: r.value });
    near(r.widthMm, m.widthMm, 1e-12, 'width preserved');
    near(r.z0, m.z0, 1e-12, `z0 ${i}`);
    near(r.epsEff, m.epsEff, 1e-12, `epsEff ${i}`);
    near(r.lambdaGMm, m.lambdaGMm, 1e-12, `lambdaG ${i}`);
    near(r.quarterMm, m.quarterMm, 1e-12, `quarter ${i}`);
    near(r.wOverH, r.widthMm / r.value, 1e-12, `w/h ${i}`);
  });
  assert.ok(rows[6].z0 > rows[0].z0, 'Z0 rises with substrate height at fixed width');
  assert.ok(rows[6].epsEff < rows[0].epsEff, 'epsEff falls as the strip gets narrower relative to h');
});

test('er sweep raises permittivity and drops Z0; w sweep widens the trace and drops Z0', () => {
  const base = { er: 4.4, hMm: 1.6, widthMm: 1.0, f0GHz: 2.45 };
  const ers = V.sweepVariation({ ...base, name: 'er', from: 2, to: 6, n: 5 });
  assert.ok(ers[4].z0 < ers[0].z0, 'Z0 falls with er');
  assert.ok(ers[4].epsEff > ers[0].epsEff, 'epsEff rises with er');
  assert.ok(ers[4].lambdaGMm < ers[0].lambdaGMm, 'λg shrinks with er');
  const ws = V.sweepVariation({ ...base, name: 'w', from: 0.4, to: 3, n: 5 });
  assert.ok(ws[4].z0 < ws[0].z0, 'Z0 falls with width');
  assert.ok(ws[4].epsEff > ws[0].epsEff, 'epsEff rises with width');
  near(ws[3].z0, M.fromWidth({ ...base, widthMm: ws[3].value }).z0, 1e-12, 'w sweep row');
});

test('f0 sweep leaves Z0 and epsEff unchanged and scales λg inversely', () => {
  const base = { er: 4.4, hMm: 1.6, widthMm: 1.0, f0GHz: 2.45 };
  const rows = V.sweepVariation({ ...base, name: 'f0', from: 1, to: 10, n: 4 });
  assert.equal(rows.length, 4);
  for (const r of rows) {
    near(r.z0, rows[0].z0, 1e-12, 'Z0 static');
    near(r.epsEff, rows[0].epsEff, 1e-12, 'epsEff static');
    near(r.lambdaGMm * r.value, rows[0].lambdaGMm * rows[0].value, 1e-9, 'λg × f0 constant');
    near(r.quarterMm, r.lambdaGMm / 4, 1e-12, 'quarter λg');
  }
});

test('names normalize and aliases map to the built-in parameters', () => {
  for (const [raw, canon] of [['h', 'h'], [' H ', 'h'], ['height', 'h'], ['er', 'er'], ['εr', 'er'], ['epsr', 'er'],
    ['w', 'w'], ['width', 'w'], ['f0', 'f0'], ['f', 'f0'], ['freq', 'f0'], ['FOO', ''], ['', '']]) {
    assert.equal(V.normalizeName(raw), canon, `normalize ${raw}`);
  }
  assert.equal(V.labelFor('h'), 'h (mm)');
  assert.equal(V.labelFor('er'), 'εr');
  assert.equal(V.labelFor('custom'), 'custom');
  assert.deepEqual(V.sampleValues(1, 2, 3), [1, 1.5, 2]);
});

test('invalid sweep inputs are rejected with clear messages', () => {
  const base = { er: 4.4, hMm: 1.6, widthMm: 1.0, f0GHz: 2.45, from: 1, to: 2, n: 3 };
  assert.throws(() => V.sweepVariation({ ...base, name: 'nope' }), /must be one of/);
  assert.throws(() => V.sweepVariation({ ...base, name: 'h', er: 0.5 }), /permittivity/);
  assert.throws(() => V.sweepVariation({ ...base, name: 'h', hMm: 0 }), /Substrate height/);
  assert.throws(() => V.sweepVariation({ ...base, name: 'h', widthMm: 0 }), /Trace width/);
  assert.throws(() => V.sweepVariation({ ...base, name: 'h', f0GHz: 0 }), /Frequency/);
  assert.throws(() => V.sweepVariation({ ...base, name: 'h', from: 3, to: 2 }), /from < to/);
  assert.throws(() => V.sampleValues('x', 2, 3), /must be numbers/);
  assert.throws(() => V.sampleValues(1, 2, 1), /2 to 101/);
  assert.throws(() => V.sampleValues(1, 2, 102), /2 to 101/);
  assert.throws(() => V.sweepVariation({ ...base, name: 'er', from: 0.5, to: 2 }), /0.5: .*permittivity/);
});

test('chartSvg draws Z0 and epsEff polylines with finite coordinates', () => {
  const rows = V.sweepVariation({ er: 4.4, hMm: 1.6, widthMm: 1.0, f0GHz: 2.45, name: 'h', from: 0.8, to: 2.0, n: 9 });
  const svg = V.chartSvg({ rows, name: 'h' });
  assert.match(svg, /^<svg [^>]*viewBox="0 0 264 128"/);
  assert.ok(svg.endsWith('</svg>'));
  assert.ok(!/NaN|undefined|Infinity/.test(svg), 'no non-finite output');
  assert.match(svg, /aria-label="Microstrip impedance and effective permittivity versus h \(mm\)"/);
  const lines = svg.match(/data-series="(z0|epsEff)"/g) || [];
  assert.deepEqual(lines, ['data-series="z0"', 'data-series="epsEff"']);
  assert.match(svg, /points="[^"]+ [^"]+"|points="[^"]+\.[0-9]+,[0-9.]+ [0-9.]+,[0-9.]+/);
  assert.throws(() => V.chartSvg({ rows: rows.slice(0, 1) }), /two points/);
});

test('index.html loads varsweep before steps and the studio wires the sweep', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const www = path.join(__dirname, '..', 'www');
  const html = fs.readFileSync(path.join(www, 'index.html'), 'utf8');
  const studio = fs.readFileSync(path.join(www, 'app-sim-studio.js'), 'utf8');
  const sweep = html.indexOf('<script src="rf-calc-sweep.js');
  const varsweep = html.indexOf('<script src="rf-calc-varsweep.js');
  const steps = html.indexOf('<script src="rf-calc-steps.js');
  assert.ok(sweep > 0 && varsweep > sweep && steps > varsweep, 'rf-calc-varsweep.js loads after sweep and before steps');
  assert.ok(studio.includes('id="stCalcVarSweep"'), 'variable sweep button present');
  assert.match(studio, /RfCalcVarSweep\.sweepVariation/);
  assert.match(studio, /RfCalcVarSweep\.chartSvg/);
  assert.match(studio, /varsweep: \(\) => stCalcVarSweep\(\)/);
});
