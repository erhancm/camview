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

test('1-port full-wave CSV export iterates the single port', () => {
  const r = {
    portIds: ['p1'], z0: [50],
    s: { fGHz: [2.4, 2.5], re: [[[0.2, 0.3]]], im: [[[-0.1, -0.05]]] },
    runs: [{ portId: 'p1', spectrum: { zRe: [50, 55], zIm: [1, -2] } }],
  };
  const csv = U.csvSParams(r);
  const lines = csv.trim().split('\n');
  assert.equal(lines[0], 'f GHz,S11 dB (50 ohm),S11 deg (50 ohm),Re Z ohm,Im Z ohm');
  assert.doesNotMatch(lines[0], /S21|S12|S22/, 'no two-port columns for a 1-port result');
  assert.equal(lines.length, 3);
  assert.equal(lines[1].split(',').length, 5);
  assert.match(lines[1], /^2\.400000,/);
  assert.equal(Number(lines[1].split(',')[3]), 50);
});

test('full-wave Touchstone exports as .s1p for one port and .s2p for two ports', () => {
  // The 3D module is an IIFE; evaluate its pure Touchstone helpers (between
  // the known source markers) to check the actual rows and extension.
  const start = app3d.indexOf('  // Touchstone from the full-wave S matrix');
  const end = app3d.indexOf('  window.sim3dTouchstone = sim3dTouchstone;');
  assert.ok(start > 0 && end > start, 'Touchstone helpers found in app-sim-3d.js');
  const helpers = new Function(app3d.slice(start, end) + '\nreturn { sim3dPortCount, sim3dTouchstoneExt, sim3dTouchstone };')();

  const r1 = {
    projectName: 'patch antenna', portIds: ['p1'], z0: [50],
    s: { fGHz: [2.4, 2.5], re: [[[0.2, 0.25]]], im: [[[-0.1, -0.05]]] },
  };
  assert.equal(helpers.sim3dTouchstoneExt(r1), 's1p');
  const t1 = helpers.sim3dTouchstone(r1).trim().split('\n');
  assert.match(t1[0], /patch antenna/);
  assert.equal(t1[1], '# GHz S RI R 50');
  assert.equal(t1.length, 4, 'two header lines and two frequency rows');
  for (const row of t1.slice(2)) assert.equal(row.trim().split(/\s+/).length, 3, '1-port row is f, re, im');
  assert.equal(t1[2], '2.400000 0.200000 -0.100000');

  const r2 = {
    projectName: 'coupled filter', portIds: ['p1', 'p2'], z0: [50, 50],
    s: {
      fGHz: [2.4],
      re: [[[0.1, 0.9], [0.9, 0.1]], [[0.2, 0.8], [0.8, 0.2]]],
      im: [[[0.01, -0.02], [-0.02, 0.01]], [[0.03, -0.04], [-0.04, 0.03]]],
    },
  };
  assert.equal(helpers.sim3dTouchstoneExt(r2), 's2p');
  const t2 = helpers.sim3dTouchstone(r2).trim().split('\n');
  assert.equal(t2.length, 3);
  assert.equal(t2[2].trim().split(/\s+/).length, 9, '2-port row is f + four complex pairs');
  assert.equal(t2[2], '2.400000 0.100000 0.010000 0.200000 0.030000 0.900000 -0.020000 0.800000 -0.040000');

  // Port count falls back to the S matrix when portIds are absent.
  assert.equal(helpers.sim3dTouchstoneExt({ s: { re: [[[0.1]]], im: [[[0]]] } }), 's1p');
  assert.equal(helpers.sim3dTouchstoneExt({ portIds: [], s: { re: [[[0.1]], [[0.2]]], im: [[[0]], [[0]]] } }), 's2p');

  // The result button and download filename follow the same extension.
  assert.match(app3d, /const tsExt = sim3dTouchstoneExt\(r\)/);
  assert.match(app3d, /Download 3D \.\$\{tsExt\}/);
  assert.match(app3d, /'-3d\.' \+ ext/);
  assert.match(app3d, /sim3dTouchstoneExt = sim3dTouchstoneExt/);
});

test('3D from Studio reads Studio sweep values and stackup, classic keeps its own', () => {
  const studio = read('app-sim-studio.js');
  // Studio's option reader must read the Studio fields.
  const readOptsSrc = studio.match(/function stReadOpts\(\) \{[\s\S]*?\n\}/);
  assert.ok(readOptsSrc, 'stReadOpts present in app-sim-studio.js');
  const studioVals = {
    stPortZ: '50', stTargetZ: '50', stTol: '10', stFmin: '5400', stFmax: '6.2', stPoints: '61',
    stRough: '0', stTemp: '20', stDeembed: '0', stGap: '0.18',
  };
  const readOpts = new Function('stEl', readOptsSrc[0] + '\nreturn stReadOpts();')(id => ({ value: studioVals[id], checked: id === 'stSweepLog' || id === 'stDispersion' }));
  assert.equal(readOpts.fminMHz, 5400);
  assert.equal(readOpts.fmaxGHz, 6.2);
  assert.equal(readOpts.points, 61);
  assert.equal(readOpts.portZ, 50);
  assert.equal(readOpts.deembedMm, 0);

  // The 3D module chooses Studio options/stack while Studio is open and the
  // classic dialog's inputs otherwise.
  const start = app3d.indexOf('  function studioOpen()');
  const end = app3d.indexOf('  function buildProject(t)');
  assert.ok(start > 0 && end > start, 'Studio-aware option helpers found in app-sim-3d.js');
  const block = app3d.slice(start, end);
  const makeHelpers = ({ studioOpen, stReadOpts, simReadOptions, stSelectedStack, simSelectedStack }) => {
    const doc = { getElementById: id => id === 'simStudio' ? { open: studioOpen } : null };
    return new Function('document', 'stReadOpts', 'simReadOptions', 'stSelectedStack', 'simSelectedStack',
      block + '\nreturn { studioOpen, sweepOptions, activeStack };')(doc, stReadOpts, simReadOptions, stSelectedStack, simSelectedStack);
  };
  const studioOpts = { fminMHz: 5400, fmaxGHz: 6.2, points: 61, portZ: 50, deembedMm: 0 };
  const classicOpts = { fminMHz: 1, fmaxGHz: 3, points: 200, portZ: 50, deembedMm: 0 };
  const studioStack = { id: 'rf-ro4003c-0.813' };
  const classicStack = { id: 'generic-2l-1.6' };
  const inStudio = makeHelpers({
    studioOpen: true, stReadOpts: () => studioOpts, simReadOptions: () => classicOpts,
    stSelectedStack: () => studioStack, simSelectedStack: () => classicStack,
  });
  assert.equal(inStudio.sweepOptions().fminMHz, 5400, 'Studio band start reaches buildProject');
  assert.equal(inStudio.sweepOptions().fmaxGHz, 6.2, 'Studio band stop reaches buildProject');
  assert.equal(inStudio.sweepOptions().points, 61, 'Studio point count reaches buildProject');
  assert.equal(inStudio.activeStack().id, 'rf-ro4003c-0.813', 'Studio stackup reaches buildProject');
  const inClassic = makeHelpers({
    studioOpen: false, stReadOpts: () => studioOpts, simReadOptions: () => classicOpts,
    stSelectedStack: () => studioStack, simSelectedStack: () => classicStack,
  });
  assert.equal(inClassic.sweepOptions().fminMHz, 1, 'classic dialog keeps its own band');
  assert.equal(inClassic.sweepOptions().fmaxGHz, 3);
  assert.equal(inClassic.activeStack().id, 'generic-2l-1.6');
  // If Studio has not loaded its readers, fall back to the classic inputs.
  const noStudioHelpers = makeHelpers({
    studioOpen: true, stReadOpts: undefined, simReadOptions: () => classicOpts,
    stSelectedStack: undefined, simSelectedStack: () => classicStack,
  });
  assert.equal(noStudioHelpers.sweepOptions().fminMHz, 1);
  assert.equal(noStudioHelpers.activeStack().id, 'generic-2l-1.6');

  // The Z_in band and far-field frequency follow the Studio band (5.4–6.2 GHz),
  // rather than the classic 1–3 GHz default that clamped far field to 3 GHz.
  const bandStart = app3d.indexOf('  function bandFreqs(opts)');
  const bandEnd = app3d.indexOf('  function studioOpen()');
  assert.ok(bandStart > 0 && bandEnd > bandStart, 'band helpers found in app-sim-3d.js');
  const bandBlock = app3d.slice(bandStart, bandEnd);
  const bandFns = new Function('s3d', bandBlock + '\nreturn { bandFreqs, farFieldFreq };')({ farFieldGHz: null });
  assert.deepEqual(bandFns.bandFreqs(studioOpts), [5.4, 5.8, 6.2], 'Z_in frequencies use the Studio band');
  assert.equal(bandFns.farFieldFreq(studioOpts), 6.2, 'far field defaults to the Studio stop frequency');
  const bandFns2 = new Function('s3d', bandBlock + '\nreturn { bandFreqs, farFieldFreq };')({ farFieldGHz: 6.0 });
  assert.equal(bandFns2.farFieldFreq(studioOpts), 6.0, 'an explicit far-field frequency inside the Studio band is kept');

  // buildProject and projectKey both use the shared helpers; far-field and
  // Z_in band selection receive the same Studio options.
  assert.match(app3d, /function buildProject\(t\) \{[\s\S]*?const opts = sweepOptions\(\);\s*\n\s*const stack = activeStack\(\);/);
  assert.match(app3d, /const farFieldGhz = s3d\.farField \? farFieldFreq\(opts\) : null;/);
  assert.match(app3d, /function projectKey\(t\) \{[\s\S]*?const o = sweepOptions\(\);/);
  assert.match(app3d, /s3d\.farField \? \('ff:' \+ farFieldFreq\(o\)\) : 'noff'/);
  assert.match(app3d, /function activeStack\(\) \{[\s\S]*?stSelectedStack\(\)[\s\S]*?simSelectedStack\(\)/);
});

test('3D full-wave budget, excitation and single-port far-field are wired end to end', () => {
  const studio = read('app-sim-studio.js');
  const simJs = read('app-sim.js');
  for (const id of ['sim3dExcite', 'sim3dDecay', 'sim3dMaxSteps']) {
    assert.match(html, new RegExp(`id="${id}"`), `${id} missing from index.html`);
    assert.match(app3d, new RegExp(`'${id}'`), `${id} not wired in app-sim-3d.js`);
    assert.match(studio, new RegExp(`'${id}'`), `${id} not mirrored by Studio`);
  }
  for (const id of ['st3dExcite', 'st3dDecay', 'st3dMaxSteps']) {
    assert.match(studio, new RegExp(`id="${id}"`), `${id} missing from Studio markup`);
  }
  assert.match(html, /id="sim3dExcite"[^>]*>[\s\S]*?<option value="all">All ports<\/option><option value="p1">P1 only<\/option>/);
  assert.match(html, /id="sim3dDecay"[^>]*value="40"/);
  assert.match(html, /id="sim3dMaxSteps"[^>]*value="20000"/);
  assert.match(html, /P1 only excites P1 and is for S11\/S21 verification; S22 is unavailable/);

  // Defaults match the builder defaults, so existing projects are unchanged.
  assert.match(app3d, /energyDecayDb:\s*40/);
  assert.match(app3d, /maxSteps:\s*20000/);
  assert.match(app3d, /excite:\s*'all'/);
  assert.match(simJs, /energyDecayDb: 40, maxSteps: 20000, excite: 'all'/);
  assert.match(app3d, /set\('sim3dExcite'[\s\S]*?set\('sim3dDecay'[\s\S]*?set\('sim3dMaxSteps'/);
  assert.match(app3d, /s3d\.energyDecayDb = Math\.round\(num\('sim3dDecay', DEFAULTS\.energyDecayDb, 5, 80\)\)/);
  assert.match(app3d, /s3d\.maxSteps = Math\.round\(num\('sim3dMaxSteps', DEFAULTS\.maxSteps, 100, 2000000\)\)/);

  // Project options: stop criteria, excitation and cache key.
  assert.match(app3d, /stop:\s*\{\s*energy_decay_db:\s*s3d\.energyDecayDb,\s*max_steps:\s*s3d\.maxSteps\s*\}/);
  assert.match(app3d, /s3d\.excite === 'p1' && def\.project\.ports && def\.project\.ports\.length > 1/);
  assert.match(app3d, /def\.project\.analysis\.excite = \[def\.project\.ports\[0\]\.id\]/);
  assert.match(app3d, /s3d\.cellMm, s3d\.airXy, s3d\.airBelow, s3d\.airAbove,\s*\n\s*s3d\.energyDecayDb, s3d\.maxSteps, s3d\.excite,/);
  // 1-port region far field passes through the 3D builder.
  assert.match(app3d, /far_field_ghz: farFieldGhz !== null \? \[farFieldGhz\] : undefined/);

  // Studio mirrors the three controls and explains P1-only excitation.
  assert.match(studio, /st3dExcite: 'sim3dExcite'/);
  assert.match(studio, /st3dDecay: 'sim3dDecay'/);
  assert.match(studio, /st3dMaxSteps: 'sim3dMaxSteps'/);
  assert.match(studio, /set\('st3dExcite'[\s\S]*?set\('st3dDecay'[\s\S]*?set\('st3dMaxSteps'/);
  assert.match(studio, /P1 only excites P1 and is for S11\/S21 verification; S22 is unavailable/);
});
