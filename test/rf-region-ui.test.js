'use strict';
// RF structure (area) workflow: UI wiring + end-to-end export of the bundled
// 22 GHz coupled-line filter as a region project on an RF laminate.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const G = require('../www/gerber.js');
const SU = require('../www/board3d-stackup.js');
const NB = require('../www/trace-sim-noburf.js');

const WWW = path.join(__dirname, '..', 'www');
const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
const simJs = fs.readFileSync(path.join(WWW, 'app-sim.js'), 'utf8');
const sim3dJs = fs.readFileSync(path.join(WWW, 'app-sim-3d.js'), 'utf8');
const regionJs = fs.readFileSync(path.join(WWW, 'app-sim-region.js'), 'utf8');

test('RF area controls exist and are wired', () => {
  for (const id of ['btnSimArea', 'simDrawArea', 'simP1Pick', 'simP2Pick']) {
    assert.match(html, new RegExp(`id="${id}"`), `${id} missing from index.html`);
  }
  assert.match(html, /app-sim-region\.js\?v=/);
  assert.match(regionJs, /simPickOverlay/);
  assert.match(regionJs, /simStartRegionDraw/);
  assert.match(regionJs, /simStartPortPick/);
  assert.match(simJs, /simAutoRegionPorts/);
  assert.match(simJs, /type === 'region'/);
  assert.match(simJs, /simSetPort/);
  assert.match(sim3dJs, /region: t\.type === 'region'/);
  assert.match(html, /trace-sim-filter\.js\?v=/);
  assert.match(sim3dJs, /TraceSimFilter\.filterMetrics/);
  assert.match(sim3dJs, /TraceSimFilter\.parseTouchstone/);
});

test('RF laminate fab and presets are available', () => {
  assert.ok(SU.FABS.rf, 'rf fab present');
  const list = SU.presets('rf');
  assert.ok(list.length >= 3);
  assert.ok(list.some(s => s.material === 'RO4350B' || /RO4350B/.test(s.name)));
  assert.equal(SU.rfStackup('ro4350b').copper, 2);
});

test('22 GHz demo exports as a region project with a bottom ground plane', () => {
  const dir = path.join(WWW, 'demos', 'f-teray-22g');
  const model = G.buildDesign(fs.readdirSync(dir).map(f => ({ name: f, text: fs.readFileSync(path.join(dir, f), 'latin1') })));
  const stack = SU.rfStackup('ro4350b');
  const def = NB.buildProject({
    model,
    stackup: stack,
    region: { x0: 0, y0: 5.5, x1: 23.7, y1: 8 },
    options: {
      name: 'teray 22g region',
      cellMm: 0.1,
      fmin: 8e9,
      fmax: 30e9,
      nFreq: 41,
      ports: [
        { x: 0.35, y: 6.8, layer: 1, ref: 2, z: 50 },
        { x: 23.35, y: 6.5, layer: 1, ref: 2, z: 50 },
      ],
    },
  });
  const p = def.project;
  assert.equal(p.name, 'teray 22g region');
  assert.ok(p.geometry.L1.length >= 5, 'five copper strips on L1: ' + p.geometry.L1.length);
  assert.equal(p.geometry.L2.length, 1, 'full bottom ground');
  assert.equal(p.ports.length, 2);
  assert.deepEqual(p.ports[0].between, ['L2', 'L1']);
  assert.equal(p.mesh.conformal, undefined, 'conformal is opt-in');
  assert.equal(def.warnings.filter(w => /routed trace/i.test(w)).length, 0);
});

test('region export narrows a coarse cell to resolve the coupling gap', () => {
  const dir = path.join(WWW, 'demos', 'f-teray-22g');
  const model = G.buildDesign(fs.readdirSync(dir).map(f => ({ name: f, text: fs.readFileSync(path.join(dir, f), 'latin1') })));
  const def = NB.buildProject({
    model, stackup: SU.rfStackup('ro4350b'), region: { x0: 0, y0: 5.5, x1: 23.7, y1: 8 },
    options: { cellMm: 0.2, fmin: 8e9, fmax: 30e9, nFreq: 41,
      ports: [{ x: 0.35, y: 6.8, layer: 1, ref: 2, z: 50 }, { x: 23.35, y: 6.5, layer: 1, ref: 2, z: 50 }] },
  });
  const cell = parseFloat(def.project.mesh.cell);
  assert.ok(cell <= 0.13, 'cell narrowed for the 0.107 mm gap: ' + cell);
  assert.ok(def.warnings.some(w => /Mesh cell narrowed.*copper gap/.test(w)), 'narrow warning present');
  const diel = 0.254 / cell;
  assert.ok(Math.abs(diel - Math.round(diel)) < 0.02, 'dielectric thickness is a whole number of cells: ' + diel);
});
