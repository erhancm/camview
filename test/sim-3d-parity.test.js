'use strict';
// 3D full-wave workbench parity: pure helpers (field cuts, CSVs, colour
// scales) and static wiring invariants for the dialog, the 3D view module and
// the NobuRF bridge message fields.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const U = require('../www/sim-3d-util.js');

const WWW = path.join(__dirname, '..', 'www');
const read = f => fs.readFileSync(path.join(WWW, f), 'utf8');
const html = read('index.html');
const app3d = read('app-sim-3d.js');
const view = read('sim-3d-view.js');
const bridge = fs.readFileSync(path.join(__dirname, '..', 'deploy', 'noburf-bridge', 'camview_solver.ts'), 'utf8');

test('length parser handles mm, mil and inch', () => {
  assert.equal(U.parseLen('0.296 mm'), 0.296);
  assert.equal(U.parseLen('10 mil'), 0.254);
  assert.equal(U.parseLen('1 in'), 25.4);
  assert.equal(U.parseLen(undefined, 7), 7);
});

test('colour scales and percentile', () => {
  assert.equal(U.linearLut(U.MAGNITUDE_STOPS).length, 256 * 3);
  assert.match(U.scaleCss(U.MAGNITUDE_STOPS), /^linear-gradient\(to top, rgb\(/);
  assert.equal(U.percentile([1, 2, 3, 4, 5], 0.5), 3);
  assert.equal(U.percentile([], 0.98), 1);
});

function syntheticVolume() {
  const nx = 3, ny = 3, nz = 3;
  const data = {};
  for (const c of U.CUT_COMPONENTS) {
    const re = new Float32Array(nx * ny * nz), im = new Float32Array(nx * ny * nz);
    for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const idx = i + nx * (j + ny * k);
      // Encode the node coordinate in the component so the cut indices are checkable.
      const base = (c === 'ez' || c === 'ex' ? 100 : 200) + i * 10 + j + k * 0.1;
      re[idx] = base; im[idx] = base / 10;
    }
    data[c] = { re, im };
  }
  return {
    frequencies: 1, components: [...U.CUT_COMPONENTS], shape: [nx, ny, nz],
    xMm: Float32Array.from([0, 1, 2]), yMm: Float32Array.from([10, 11, 12]), zMm: Float32Array.from([0.5, 0.6, 0.7]),
    cutRange: { x: [0, 2], y: [10, 12], z: [0.5, 0.7] },
    data: [data],
  };
}

test('field cut extracts the nearest plane and maps in-plane axes', () => {
  const vol = syntheticVolume();
  const zCut = U.fieldCut(vol, 0, 'z', 0.61, 'ez');
  assert.ok(zCut);
  assert.equal(zCut.cols, 3);
  assert.equal(zCut.rows, 3);
  assert.equal(zCut.uAxis, 'x');
  assert.equal(zCut.vAxis, 'y');
  assert.equal(zCut.axis, 'z');
  assert.ok(Math.abs(zCut.atMm - 0.6) < 1e-6);
  // k=1, u=i=0..2, v=j=0..2: re = 100 + 10*i + j + 0.1*k
  assert.ok(Math.abs(zCut.phasor.re[0] - (100 + 0 + 0 + 0.1)) < 1e-4);
  assert.ok(Math.abs(zCut.phasor.re[1] - (100 + 10 + 0 + 0.1)) < 1e-4);
  assert.ok(Math.abs(zCut.phasor.re[3] - (100 + 0 + 1 + 0.1)) < 1e-4);

  // A YZ cut at x=2: u = y, v = z, so the first row steps in y at k=0.
  const xCut = U.fieldCut(vol, 0, 'x', 2, 'ex');
  assert.equal(xCut.uAxis, 'y');
  assert.equal(xCut.vAxis, 'z');
  assert.equal(xCut.atMm, 2);
  assert.equal(xCut.phasor.re[0], 100 + 20 + 0 + 0);
  assert.equal(xCut.phasor.re[1], 100 + 20 + 1 + 0);

  const mag = U.fieldCut(vol, 0, 'z', 0.6, 'e');
  assert.ok(mag.magnitude);
  assert.equal(mag.magnitude.length, 9);
  assert.ok(mag.magnitude[0] > 0);
  assert.equal(U.cutQuantityLabel('e'), '|E|');
  assert.equal(U.cutAxisLabel('z'), 'XY');
});

test('S-parameter and field CSV exports have the expected columns and rows', () => {
  const r = {
    portIds: ['p1', 'p2'], z0: [50, 50],
    s: {
      fGHz: [1, 2],
      re: [[[0.1, 0.2], [0.9, 0.8]], [[0.9, 0.8], [0.3, 0.4]]],
      im: [[[0.05, -0.02], [-0.1, 0.02]], [[-0.1, 0.02], [0.01, -0.01]]],
    },
    runs: [{
      portId: 'p1', spectrum: { zRe: [50, 55], zIm: [1, -2] },
    }, {
      portId: 'p2', spectrum: { zRe: [50, 54], zIm: [2, -1] },
    }],
    fields: {
      xMm: [0, 1], yMm: [0, 2],
      pml: { xLow: 0, xHigh: 0, yLow: 0, yHigh: 0 },
      copperMask: new Uint8Array([1, 0, 0, 1]),
      planes: [{
        frequencyGHz: 1.5,
        ez: { re: [1, 2, 3, 4], im: [0.5, 0, -0.5, 1] },
        jx: { re: [10, 20, 30, 40], im: [0, 1, 0, 1] },
        jy: { re: [0, 0, 5, 5], im: [0, 0, 0, 0] },
      }],
    },
  };
  const csv = U.csvSParams(r);
  const lines = csv.trim().split('\n');
  assert.match(lines[0], /^f GHz,S11 dB \(50 ohm\),S11 deg/);
  assert.match(lines[0], /S21 dB/);
  assert.match(lines[0], /Re Z p1 ohm/);
  assert.equal(lines.length, 3);
  assert.match(lines[1], /^1\.000000,/);
  assert.equal(lines[1].split(',').length, lines[0].split(',').length);

  const fields = U.csvFields(r, 0);
  const fl = fields.trim().split('\n');
  assert.equal(fl[0], 'x_mm,y_mm,ez_re,ez_im,ez_mag,jx_re,jx_im,jy_re,jy_im,j_mag,copper');
  assert.equal(fl.length, 1 + 4);
  assert.equal(+fl[1].split(',')[0], 0);
  assert.equal(fl[1].split(',')[10], '1');
  assert.equal(fl[4].split(',')[10], '1');
});

test('far-field CSV flattens co/cross E and H cuts', () => {
  const txt = U.csvFarField({
    cuts: {
      ePlane: { angleDeg: [0, 10], coDb: [5, 4], crossDb: [-20, -21] },
      hPlane: { angleDeg: [0, 10], coDb: [3, 2], crossDb: [-18, -19] },
    },
  });
  const lines = txt.trim().split('\n');
  assert.equal(lines[0], 'angle_deg,E_co_dbi,E_cross_dbi,H_co_dbi,H_cross_dbi');
  assert.equal(lines.length, 3);
  assert.match(lines[1], /^0\.00,5\.000,-20\.000,3\.000,-18\.000$/);
});

test('dialog has the field, frequency, phase, cut and export controls', () => {
  for (const id of ['sim3dCuts', 'sim3dFarField', 'sim3dFarFieldFreq']) {
    assert.match(html, new RegExp(`id="${id}"`), `${id} missing from index.html`);
    assert.match(app3d, new RegExp(`'${id}'`), `${id} not wired in app-sim-3d.js`);
  }
  assert.match(html, /sim-3d-util\.js\?v=/);
  assert.ok(html.indexOf('sim-3d-util.js') < html.indexOf('app-sim-3d.js'), 'util loads before the dialog script');
  for (const id of ['sim3dField', 'sim3dFieldFreq', 'sim3dCutAxis', 'sim3dCutPos', 'sim3dCutQty',
    'sim3dPlay', 'sim3dPhase', 'sim3dViewReset', 'sim3dViewPng', 'sim3dLegend', 'sim3dViewMount',
    'sim3dExportCsv', 'sim3dExportFieldsCsv', 'sim3dExportFarCsv', 'sim3dFarFreq']) {
    assert.match(app3d, new RegExp(`id="${id}"`), `${id} missing from the dialog markup`);
  }
  assert.match(app3d, /import\('\.\/sim-3d-view\.js/);
  assert.match(app3d, /fieldVolume: !!s3d\.cuts/);
  assert.match(app3d, /far_field_ghz/);
  assert.match(app3d, /zinAtGhz: bandFreqs/);
  assert.match(app3d, /csvSParams\(r\)/);
  assert.match(app3d, /csvFields\(r, viewFreq\)/);
  assert.match(app3d, /snapshotPng\(/);
  assert.match(app3d, /3d-smith/);
  assert.match(app3d, /3d-farfield/);
  assert.match(app3d, /sim3dDrawSmith/);
});

test('the 3D view module is self-contained and CSP-safe', () => {
  assert.match(view, /from '\.\/vendor\/three-r187\.min\.js'/);
  assert.match(view, /from '\.\/board3d-controls\.js/);
  assert.match(view, /export class Sim3DView/);
  for (const m of ['setModel', 'setResult', 'setFieldMode', 'setFieldFrequency', 'setCut', 'setPhase',
    'setPlaying', 'resetView', 'resize', 'snapshotPng', 'legend', 'fieldHasPhase']) {
    assert.match(view, new RegExp(`\\b${m}\\(`), `${m} missing from sim-3d-view.js`);
  }
  assert.doesNotMatch(view, /\beval\s*\(|new Function|https?:\/\//);
  assert.match(view, /THREE\.WebGLRenderer/);
  assert.match(view, /TrackControls/);
  assert.match(view, /Surface current \|J\|/);
  assert.match(view, /Ghost|setGhosted/);
});

test('bridge compacts field planes, volume, far field and transfers buffers', () => {
  assert.match(bridge, /compactFields/);
  assert.match(bridge, /compactVolume/);
  assert.match(bridge, /compactFarField/);
  assert.match(bridge, /FIELD|fields: compactFields/);
  assert.match(bridge, /copperMask/);
  assert.match(bridge, /volumeSkipped/);
  assert.match(bridge, /planes/);
  assert.match(bridge, /fields\.volume/);
  assert.match(bridge, /cutRange/);
  assert.match(bridge, /new Float32Array/);
  assert.match(bridge, /weighted|weightsPerRun|weights\[r\]/);
  assert.match(bridge, /Transfers/);
  assert.match(bridge, /post\(\{ type: 'done', id, result: compacted \}, transfers\.list\(\)\)/);
  assert.match(bridge, /window\.location\.origin, transfer/);
  assert.match(bridge, /planeCut|polarisedDirectivity/);
  assert.match(bridge, /farField: compactFarField/);
  assert.match(bridge, /fieldVolume: boolean|!!msg\.fieldVolume/);
});

test('near-field and far-field absence is explained in the result', () => {
  assert.match(app3d, /Near field \/ emissions/);
  assert.match(app3d, /not requested by the CAMView 3D project builder/);
  assert.match(app3d, /enable "Far field" in the sidebar/);
  assert.match(app3d, /Record 3D cuts/);
});
