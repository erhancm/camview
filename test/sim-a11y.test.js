'use strict';
// Text alternatives for simulation result charts: every canvas in the 2D report,
// differential pair check and 3D full-wave report gets role=img with a label that
// states the key figures, and exported images keep the same text in alt.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const WWW = path.join(__dirname, '..', 'www');
const T = require(path.join(WWW, 'sim-alt-text.js'));
const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
const sim = fs.readFileSync(path.join(WWW, 'app-sim.js'), 'utf8');
const diff = fs.readFileSync(path.join(WWW, 'app-sim-diff.js'), 'utf8');
const s3d = fs.readFileSync(path.join(WWW, 'app-sim-3d.js'), 'utf8');

const sweep = {
  fmin: 1e9, fmax: 10e9, portZ: 50, lengthMm: 42.5,
  lossAt1GHz: { cuDb: 0.12, diDb: 0.03 }, lossAtFmax: { cuDb: 0.85, diDb: 0.42 },
  sweep: {
    freq: [1e9, 5e9, 10e9],
    s21r: [0.99, 0.9, 0.8], s21i: [0, 0, 0],
    s11r: [0.1, 0.2, 0.3], s11i: [0, 0, 0],
    lossCuDb: [0.01, 0.3, 0.84], lossDiDb: [0.01, 0.2, 0.4],
    gdPs: [50, 52, 54],
  },
  tdr: { distanceMm: [0, 20, 40], z: [50, 52, 48] },
  segments: [{ layer: 1 }, { layer: 2 }],
};

test('2D chart labels carry frequency range and key figures', () => {
  assert.match(T.sweep2d(sweep, 'sparam'), /1\.00 to 10\.00 GHz/);
  assert.match(T.sweep2d(sweep, 'sparam'), /S21 runs from -0\.09 to -1\.94 dB/);
  assert.match(T.sweep2d(sweep, 'sparam'), /worst return loss 10\.5 dB/);
  assert.match(T.sweep2d(sweep, 'loss'), /conductor 0\.12 dB and dielectric 0\.03 dB/);
  assert.match(T.sweep2d(sweep, 'loss'), /at 10\.00 GHz conductor 0\.85 dB/);
  assert.match(T.sweep2d(sweep, 'tdr'), /48\.0 to 52\.0 ohm against a 50 ohm port/);
  assert.match(T.sweep2d(sweep, 'gd'), /starts at 50\.00 ps and ends at 54\.00 ps/);
  assert.match(T.sweep2d(sweep, 'xtalk'), /no NEXT\/FEXT data/);
  assert.match(T.path2d(sweep), /2 segments on L1, L2/);
  const xt = Object.assign({}, sweep, { coupling: { gapMm: 0.15, nextDb: [-40, -30], fextDb: [-50, -35] } });
  assert.match(T.sweep2d(xt, 'xtalk'), /0\.15 mm gap: NEXT -40\.0 to -30\.0 dB, FEXT -50\.0 to -35\.0 dB/);
});

test('chart labels degrade to an explanation when data is missing', () => {
  assert.match(T.sweep2d(null, 'sparam'), /^Chart unavailable/);
  assert.match(T.path2d({}), /^Routed path sketch unavailable/);
  assert.match(T.diff(null, 'gap'), /^Chart unavailable/);
  assert.match(T.diff({ netA: 'CLK', gap: {}, profile: [] }, 'gap'), /unavailable: no parallel coupled samples/);
  assert.match(T.fullwave({}, '3d-sparam'), /^S-parameter chart unavailable/);
  assert.match(T.fullwave({}, '3d-farfield', {}), /^Far-field chart unavailable/);
});

test('differential pair labels state lengths, gap spread and out-of-tolerance count', () => {
  const r = {
    netA: 'CLK_P', netB: 'CLK_N', lengthA: 50, lengthB: 49.8, lengthMismatchMm: 0.2,
    paths: { a: [{ parts: [0, 0, 1, 0, 2, 0] }], b: [{ parts: [0, 0, 1, 0, 2, 0] }] },
    gapTolerancePct: 20, gap: { nominalMm: 0.15, p5Mm: 0.13, p95Mm: 0.18 },
    profile: [
      { coupled: true, gapMm: 0.15 }, { coupled: true, gapMm: 0.16 }, { coupled: true, gapMm: 0.21 },
      { coupled: false, gapMm: 9 },
    ],
  };
  assert.match(T.diff(r, 'path'), /A is 50\.00 mm long, B is 49\.80 mm long, length mismatch \+0\.200 mm/);
  const gap = T.diff(r, 'gap');
  assert.match(gap, /3 coupled samples/);
  assert.match(gap, /p5 to p95 0\.130 to 0\.180 mm/);
  assert.match(gap, /1 sample outside the ±20% tolerance band/);
});

test('full-wave labels describe S-parameters, Smith, impedance and far field', () => {
  const mk = (re, im) => ({ re, im });
  const r = {
    portIds: [1, 2], z0: [50],
    s: {
      fGHz: [1, 5, 10],
      re: [[[0.1, 0.2, 0.3]], [[0.95, 0.8, 0.7]]],
      im: [[[0, 0, 0]], [[0, 0, 0]]],
    },
    runs: [{ spectrum: { fGHz: [1, 10], zRe: [45, 55], zIm: [-10, 5] } }],
    farField: { entries: [{ frequencyGHz: 10, peakDirectivityDbi: 7.2, peakThetaDeg: 30, peakPhiDeg: 90, beamwidthEPlaneDeg: 42, beamwidthHPlaneDeg: 55, frontToBackDb: 12.5 }] },
  };
  assert.match(T.fullwave(r, '3d-sparam', { names: ['S11 (3D)', 'S21 (3D)', 'S11 (2D)'] }),
    /S21 from -0\.45 to -3\.10 dB; S11 from -20\.00 to -10\.46 dB, worst return loss 10\.5 dB\. The 2D transmission-line result is overlaid/);
  assert.match(T.fullwave(r, '3d-sparam', { names: ['S21 measured'], measuredName: 'vna.s2p' }), /Overlaid with measured file vna\.s2p/);
  assert.match(T.fullwave(r, '3d-smith', {}), /3 points from 1\.00 to 10\.00 GHz, normalized to 50 ohm/);
  assert.match(T.fullwave(r, '3d-zin', {}), /real part 45\.0 to 55\.0 ohm, imaginary part -10\.0 to 5\.0 ohm/);
  assert.match(T.fullwave(r, '3d-farfield', { entry: r.farField.entries[0] }),
    /at 10\.000 GHz.*peak directivity 7\.20 dBi at theta 30 degrees, phi 90 degrees/);
  assert.ok(Array.isArray(r.portIds));
  void mk;
});

test('report markup and export images carry the labels', () => {
  assert.match(sim, /function simChartLabel\(r, k\)/);
  assert.match(sim, /<canvas class="sim-chart" data-chart="\$\{k\}" role="img" aria-label="\$\{label\(k\)\}">/);
  assert.match(sim, /<img class="sim-chart-img" src="\$\{images\[k\] \|\| ''\}" alt="\$\{label\(k\)\}">/);
  assert.match(sim, /<canvas class="sim-chart sim-path-chart" data-chart="path" role="img" aria-label="\$\{label\('path'\)\}">/);
  assert.match(sim, /<img class="sim-chart-img sim-path-img" src="\$\{images\.path \|\| ''\}" alt="\$\{label\('path'\)\}">/);
  assert.match(diff, /function sdChartLabel\(r, key\)/);
  assert.match(diff, /data-sd-chart="\$\{key\}" role="img" aria-label="\$\{sdEsc\(sdChartLabel\(r, key\)\)\}"/);
  assert.match(diff, /<img class="sim-chart-img" src="\$\{images\[key\] \|\| ''\}" alt="\$\{sdEsc\(sdChartLabel\(r, key\)\)\}">/);
});

test('3D full-wave canvases are labelled and re-labelled after each draw', () => {
  for (const chart of ['3d-sparam', '3d-smith', '3d-zin', '3d-farfield']) {
    assert.match(s3d, new RegExp(`data-chart="${chart}" role="img" aria-label="[^"]+"`), `${chart} needs role=img`);
  }
  assert.match(s3d, /function labelChart\(cv, r\)/);
  assert.match(s3d, /cv\.setAttribute\('aria-label', SimAltText\.fullwave\(r, kind, \{ names, entry, measuredName \}\)\)/);
  assert.match(s3d, /else if \(cv\.dataset\.chart === '3d-farfield'\) sim3dDrawFarField\(cv, r\);\s*\n\s*labelChart\(cv, r\);/);
  assert.match(s3d, /if \(cv\) \{ sim3dDrawFarField\(cv, r\); labelChart\(cv, r\); \}/);
});

test('the alt-text helper loads before the report modules and assets are cache-busted', () => {
  const at = html.indexOf('sim-alt-text.js?v=20261215alt1');
  assert.ok(at > 0 && at < html.indexOf('app-sim.js?v=20261215alt1'));
  assert.match(html, /app-sim-diff\.js\?v=20261215alt1/);
  assert.match(html, /app-sim-3d\.js\?v=20261215alt1/);
});
