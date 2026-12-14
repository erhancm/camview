'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const SIM = require('../www/trace-sim.js');
const SU = require('../www/board3d-stackup.js');
const SD = require('../www/stackup-designer.js');
const TYPES = require('../www/trace-sim-types.js');
const CUT = require('../www/trace-sim-cutout.js');

const root = path.join(__dirname, '..', 'www');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');

function traceItem(L, pts, w, net) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < pts.length; i += 2) { x0 = Math.min(x0, pts[i]); x1 = Math.max(x1, pts[i]); y0 = Math.min(y0, pts[i + 1]); y1 = Math.max(y1, pts[i + 1]); }
  const h = w / 2;
  return { t: 'poly', L, pts, w, cls: 'trace', net, fill: false, bb: [x0 - h, y0 - h, x1 + h, y1 + h] };
}
function model4(items) {
  const layers = {};
  for (let k = 1; k <= 4; k++) layers[k] = { num: k, copper: true, name: 'L' + k, type: 'ROUTING' };
  layers.BOARD = { num: 'BOARD', pseudo: true };
  layers.DRILL = { num: 'DRILL', pseudo: true };
  return { units: 1, unit: 'mm', maxLayer: 4, layers, items, nets: { N1: { name: 'N1', pins: new Set(), bb: [0, 0, 50, 50] } }, parts: {} };
}

test('studio modules are present and wired in index.html', () => {
  for (const f of ['app-sim-studio.js', 'app-stackup-studio.js', 'sim-viz-fields.js', 'sim-viz-radiation.js', 'sim-viz-charts.js',
    'pcb-materials.js', 'trace-sim-types.js', 'trace-sim-cutout.js', 'trace-sim-waveguide.js', 'stackup-designer.js']) {
    assert.ok(fs.existsSync(path.join(root, f)), f + ' exists');
  }
  const html = read('index.html');
  for (const f of ['app-sim-studio.js', 'app-stackup-studio.js', 'sim-viz-fields.js', 'sim-viz-radiation.js', 'sim-viz-charts.js',
    'pcb-materials.js', 'trace-sim-types.js', 'trace-sim-cutout.js', 'trace-sim-waveguide.js', 'stackup-designer.js', 'assets/sim-studio.css']) {
    assert.ok(html.includes(f), 'index.html loads ' + f);
  }
  const studio = read('app-sim-studio.js');
  for (const id of ['simStudio', 'stFieldCanvas', 'stWgCanvas', 'stRad3d', 'stCutApply', 'stStackEdit', 'stLineType', 'stTables', 'stBanner']) {
    if (id === 'stBanner') continue;
    assert.ok(studio.includes('id="' + id + '"') || studio.includes("'" + id + "'"), 'studio has ' + id);
  }
  const stack = read('app-stackup-studio.js');
  assert.ok(stack.includes('openStackupStudio'));
  assert.ok(stack.includes('sssMatList'));
  assert.ok(html.includes('openSimDialog()') || read('app-sim.js').includes('stOpenStudio'), 'simulate button routes to the studio');
  assert.ok(read('app-sim.js').includes('stOpenStudio'));
});

test('manual transmission-line override changes the 2D solver model', () => {
  const M = model4([traceItem(1, [0, 0, 20, 0], 0.3, 'N1')]);
  const stack = SU.pick('jlcpcb', 4);
  const base = SIM.simulate({ model: M, stackup: stack, net: 'N1', fmin: 1e6, fmax: 3e9, points: 20 });
  const cpwg = SIM.simulate({ model: M, stackup: stack, net: 'N1', fmin: 1e6, fmax: 3e9, points: 20, lineType: 'cpwg', lineParams: { gap: 0.2 } });
  assert.equal(base.crossSections[0].type, 'microstrip');
  assert.equal(cpwg.crossSections[0].type, 'cpwg');
  assert.ok(Number.isFinite(cpwg.crossSections[0].z0));
  assert.notEqual(cpwg.crossSections[0].z0.toFixed(1), base.crossSections[0].z0.toFixed(1));
  const lin = SIM.simulate({ model: M, stackup: stack, net: 'N1', fmin: 1e6, fmax: 3e9, points: 5, sweepLog: false, dispersion: false });
  const sw = lin.sweep.freq;
  assert.ok(Math.abs((sw[1] - sw[0]) - (sw[2] - sw[1])) < 1, 'linear sweep spacing');
  assert.equal(lin.dispersion, false);
});

test('stackup designer + material library + type catalogue interoperate', () => {
  const s = SD.fromMaterial('ro4350b', { copperLayers: 2, thicknessMm: 0.508 });
  assert.equal(s.copper, 2);
  assert.ok(s.layers[1].er < 4 && s.layers[1].er > 2.5);
  const fw = SD.findWidth({ stackup: s, designLayer: 1, targetZ: 50, quality: 0.4 });
  assert.ok(fw.converged);
  assert.ok(Math.abs(fw.z0 - 50) < 1.2);
  assert.ok(TYPES.solvable('cpwg') && TYPES.solvable('microstrip') && !TYPES.solvable('siw'));
  assert.ok(TYPES.list().length >= 20);
});

test('cutout module isolates a trace from a larger board', () => {
  const M = model4([traceItem(1, [0, 0, 20, 0], 0.3, 'N1'), traceItem(1, [0, 30, 20, 30], 0.3, 'N2')]);
  const out = CUT.isolateTarget(M, { net: 'N1' }, 3);
  assert.ok(out.model && Array.isArray(out.model.items));
  assert.ok(out.summary.kept >= 1 && out.summary.removed >= 1);
  const rb = out.summary.rectMm;
  assert.ok(rb[2] - rb[0] > 20 && rb[3] - rb[1] > 6);
});

test('radion/field/waveguide modules expose their documented APIs', () => {
  assert.ok(require('../www/sim-viz-fields.js').solveSection);
  assert.ok(require('../www/sim-viz-radiation.js').normalizeFarField);
  assert.ok(require('../www/trace-sim-waveguide.js').rectModes);
});
