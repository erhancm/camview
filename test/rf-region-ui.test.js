'use strict';
// RF structure (area) workflow: UI wiring + end-to-end export of the bundled
// 22 GHz coupled-line filter as a region project on an RF laminate.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const G = require('../www/gerber.js');
const SU = require('../www/board3d-stackup.js');
const NB = require('../www/trace-sim-noburf.js');

const WWW = path.join(__dirname, '..', 'www');
const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
const simJs = fs.readFileSync(path.join(WWW, 'app-sim.js'), 'utf8');
const sim3dJs = fs.readFileSync(path.join(WWW, 'app-sim-3d.js'), 'utf8');
const regionJs = fs.readFileSync(path.join(WWW, 'app-sim-region.js'), 'utf8');

test('RF area controls exist and are wired', () => {
  assert.match(html, /id="btnSimArea"/);
  const studio = fs.readFileSync(path.join(__dirname, '..', 'www', 'app-sim-studio.js'), 'utf8');
  assert.match(studio, /id="stDrawArea"/);
  assert.match(regionJs, /window\.stOpenStudio\(\{ region: next\.region \}\)/, 'a drawn area opens RF Studio');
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

// ---------- region auto ports & single-port RF areas ----------

function demoModel(id) {
  const dir = path.join(WWW, 'demos', id);
  return G.buildDesign(fs.readdirSync(dir).map(f => ({ name: f, text: fs.readFileSync(path.join(dir, f), 'latin1') })));
}

// A synthetic 2.4 GHz edge-coupled band-pass filter: five staggered strips on
// L1 over a solid L2 ground plane on a 94.19 x 24.17 mm board.
function coupledLineFilterModel() {
  const head = fn => `%TF.FileFunction,${fn}*%\n%FSLAX46Y46*%\n%MOMM*%\n%LPD*%\n`;
  const um = v => Math.round(v * 1e6);
  const rect = ([x0, y0, x1, y1]) => `G36*\nX${um(x0)}Y${um(y0)}D02*\nG01*\n` +
    `X${um(x1)}Y${um(y0)}D01*\nX${um(x1)}Y${um(y1)}D01*\nX${um(x0)}Y${um(y1)}D01*\nX${um(x0)}Y${um(y0)}D01*\nG37*\n`;
  const strips = [
    [0.5, 6.0, 28.72, 7.79], [10.0, 8.04, 47.1, 9.81], [28.72, 11.2, 65.47, 12.97],
    [47.1, 14.36, 84.19, 16.12], [65.47, 16.37, 93.69, 18.17],
  ];
  const board = [0, 0, 94.19, 24.17];
  const outline = `%ADD10C,0.100000*%\nD10*\nG01*\nX0Y0D02*\nX${um(board[2])}Y0D01*\n` +
    `X${um(board[2])}Y${um(board[3])}D01*\nX0Y${um(board[3])}D01*\nX0Y0D01*\n`;
  return G.buildDesign([
    { name: 'bpf-F_Cu.gtl', text: head('Copper,L1,Top,Signal') + strips.map(rect).join('') + 'M02*\n' },
    { name: 'bpf-B_Cu.gbl', text: head('Copper,L2,Bot,Plane') + rect(board) + 'M02*\n' },
    { name: 'bpf-Edge_Cuts.gm1', text: head('Profile,NP') + outline + 'M02*\n' },
  ]);
}

// app-sim.js is a classic browser script. Its pure logic lives before the DOM
// wiring marker, so evaluate that part in a VM context with the browser globals
// it expects; the test then runs the real simAutoRegionPorts code.
function simRegionContext(model) {
  const src = fs.readFileSync(path.join(WWW, 'app-sim.js'), 'utf8');
  const cut = src.indexOf('// ---------- wiring ----------');
  assert.ok(cut > 0, 'app-sim.js wiring marker found');
  const ctx = { console };
  vm.createContext(ctx);
  vm.runInContext(src.slice(0, cut), ctx);
  ctx.D = model;
  ctx.unitMM = units => units === 1 ? 1 : units === 2 ? 25.4 : 0.0254;
  ctx.$ = () => null;
  ctx.TraceSimNoburf = NB;
  return ctx;
}

test('region auto ports pick the signal strips, not the L2 ground plane', () => {
  const filter = coupledLineFilterModel();
  const ctx = simRegionContext(filter);
  const stack = SU.rfStackup('ro4003c', { thicknessMm: 0.813 });
  const strips = filter.items
    .filter(it => it.t === 'poly' && it.L === 1 && Array.isArray(it.bb))
    .sort((a, b) => a.bb[0] - b.bb[0]);
  assert.equal(strips.length, 5, 'five coupled strips on L1');
  const leftStrip = strips[0].bb, rightStrip = strips[strips.length - 1].bb;
  const regions = [
    { x0: 0, y0: 0, x1: 94.19, y1: 24.17 },     // board-sized area
    { x0: 0.5, y0: 5.5, x1: 93.69, y1: 18.5 },   // tight around the strips
    { x0: -10, y0: -10, x1: 110, y1: 35 },       // loose, larger than the board
  ];
  for (const region of regions) {
    const ap = ctx.simAutoRegionPorts({ type: 'region', region }, stack);
    assert.equal(ap.p1.layer, 1, `P1 on L1 for ${JSON.stringify(region)}`);
    assert.equal(ap.p2.layer, 1, `P2 on L1 for ${JSON.stringify(region)}`);
    assert.equal(ap.p1.ref, 2);
    assert.equal(ap.p2.ref, 2);
    // P1 sits just inside the left end of the leftmost strip, P2 just inside
    // the right end of the rightmost strip; the L2 ground edges are 0.25 and 93.94.
    assert.ok(ap.p1.x > leftStrip[0] && ap.p1.x < leftStrip[0] + 0.5, `P1 near left strip start: ${ap.p1.x}`);
    assert.ok(ap.p1.y > leftStrip[1] && ap.p1.y < leftStrip[3], `P1 on left strip: ${ap.p1.y}`);
    assert.ok(ap.p2.x < rightStrip[2] && ap.p2.x > rightStrip[2] - 0.5, `P2 near right strip end: ${ap.p2.x}`);
    assert.ok(ap.p2.y > rightStrip[1] && ap.p2.y < rightStrip[3], `P2 on right strip: ${ap.p2.y}`);
    assert.ok(ap.p1.x > 0.6 && ap.p2.x < 93.7, 'ports are not the full-board ground edges');
  }

  // The auto ports feed the real builder: two ports on L1 over the L2 ground.
  const region = { x0: 0.5, y0: 5.5, x1: 93.69, y1: 18.5 };
  const auto = ctx.simAutoRegionPorts({ type: 'region', region }, stack);
  const def = NB.buildProject({
    model: filter, stackup: stack, region,
    options: { name: 'coupled-line 2-port', cellMm: 0.2, fmin: 1e9, fmax: 4e9, nFreq: 41, ports: [auto.p1, auto.p2] },
  });
  const p = def.project;
  assert.equal(p.ports.length, 2, '2-port filter still builds two ports');
  assert.deepEqual(p.ports.map(x => x.id), ['p1', 'p2']);
  for (const port of p.ports) assert.deepEqual(port.between, ['L2', 'L1']);
  assert.equal(p.geometry.L1.length, 5, 'all five strips exported');
  assert.equal(p.geometry.L2.length, 1, 'bottom ground exported');
  assert.equal(p.outputs.far_field_ghz, undefined, 'no far field unless requested');
});

test('region auto ports keep a patch off its ground plane and build a 1-port far-field project', () => {
  const patch = demoModel('a-sadrash-28p5');
  const ctx = simRegionContext(patch);
  const stack = SU.rfStackup('fr4', { thicknessMm: 1.6 });
  const regions = [
    { x0: 0, y0: 0, x1: 70, y1: 70 },             // whole board
    { x0: 10, y0: 0, x1: 60, y1: 50 },            // around the patch
    { x0: 16.4, y0: 20.75, x1: 53.6, y1: 49.25 }, // tightly around the patch only
  ];
  for (const region of regions) {
    const ap = ctx.simAutoRegionPorts({ type: 'region', region }, stack);
    assert.equal(ap.p1.layer, 1, `P1 on the patch layer for ${JSON.stringify(region)}`);
    assert.equal(ap.p2.layer, 1, `P2 on the patch layer for ${JSON.stringify(region)}`);
    assert.equal(ap.p1.ref, 2);
    // The patch occupies x 16.4..53.6 on L1; the ground spans the whole board.
    assert.ok(Math.abs(ap.p1.x - 16.65) < 0.05, `P1 at the patch left edge: ${ap.p1.x}`);
    assert.ok(Math.abs(ap.p2.x - 53.35) < 0.05, `P2 at the patch right edge: ${ap.p2.x}`);
    assert.ok(ap.p1.x > 1 && ap.p2.x < 69, 'ports are not the ground-plane edges');
    // The 1.2 mm launch pads at x 31.85..38.15 must not host a port.
    assert.ok(ap.p1.x < 31.8 && ap.p2.x > 38.2, 'ports are not on the launch pads');
  }

  // Studio flow with P2 off: one enabled port and far field requested.
  const region = { x0: 0, y0: 0, x1: 70, y1: 70 };
  const auto = ctx.simAutoRegionPorts({ type: 'region', region }, stack);
  const def = NB.buildProject({
    model: patch, stackup: stack, region,
    options: {
      name: 'patch 1-port', cellMm: 0.5, fmin: 2e9, fmax: 3e9, nFreq: 21,
      far_field_ghz: [2.45],
      ports: [
        Object.assign({}, auto.p1, { enabled: true }),
        Object.assign({}, auto.p2, { enabled: false }),
      ],
    },
  });
  const p = def.project;
  assert.equal(p.ports.length, 1, 'P2 off leaves a single port');
  assert.equal(p.ports[0].id, 'p1');
  assert.deepEqual(p.ports[0].between, ['L2', 'L1']);
  assert.deepEqual(p.outputs.far_field_ghz, [2.45], '1-port project carries far_field_ghz');
  assert.ok(p.geometry.L1.length >= 1, 'patch copper on L1');
  const px = parseFloat(p.ports[0].x);
  assert.ok(px > 16.4 && px < 53.6, 'port sits on patch copper: ' + p.ports[0].x);
});

test('region auto ports use the board outline to reject a ground plane under a patch', () => {
  const model = demoModel('a-icl-conformal');
  const ctx = simRegionContext(model);
  const stack = SU.rfStackup('fr4', { thicknessMm: 1.6 });
  const bb = model.bb.map(Number);
  const region = { x0: Math.min(bb[0], bb[2]), y0: Math.min(bb[1], bb[3]), x1: Math.max(bb[0], bb[2]), y1: Math.max(bb[1], bb[3]) };
  const ap = ctx.simAutoRegionPorts({ type: 'region', region }, stack);
  assert.equal(ap.p1.layer, 1, 'P1 on the L1 patch, not the L2 ground');
  assert.equal(ap.p2.layer, 1, 'P2 on the L1 patch, not the L2 ground');
  assert.ok(ap.p1.x > 56.9 && ap.p1.x < 57.6, 'P1 at the L1 patch left edge: ' + ap.p1.x);
  assert.ok(ap.p2.x > 158.8 && ap.p2.x < 159.5, 'P2 at the L1 patch right edge: ' + ap.p2.x);
});

test('one stackup per board: Stackup Studio picks through simStackPick, the 3D view follows', () => {
  const studioJs = fs.readFileSync(path.join(WWW, 'app-sim-studio.js'), 'utf8');
  const sssJs = fs.readFileSync(path.join(WWW, 'app-stackup-studio.js'), 'utf8');
  const b3 = fs.readFileSync(path.join(WWW, 'board3d.js'), 'utf8');
  assert.match(studioJs, /window\.stRefreshStackup = function/, 'Studio exposes stRefreshStackup');
  assert.match(studioJs, /function stSelectedStack\(\) \{ return simSelectedStack\(\); \}/, 'Studio reads the shared pick');
  assert.doesNotMatch(studioJs, /stStackEditQuick|openSimStackEditor/, 'quick editor button gone');
  assert.match(sssJs, /simStackPick\(s\.fab, s\.id\)/, 'Use for this board picks the custom build');
  assert.match(sssJs, /StackupDesigner\.findWidth\(/, 'Stackup Studio uses the shared width solver');
  assert.doesNotMatch(sssJs, /for \(let it = 0; it < 18/, 'old bisection gone');
  assert.match(studioJs, /StackupDesigner\.findWidth\(/, 'RF Studio uses the same solver');
  assert.match(simJs, /window\.dispatchEvent\(new CustomEvent\('camview:stack'\)\)/);
  assert.match(b3, /addEventListener\('camview:stack'/, '3D view follows the shared build');
  assert.match(b3, /stackHost\(\)\.current\(\)/);
  assert.doesNotMatch(b3, /stackEdited|btnStackReset/, '3D thickness editing gone');
});

test('simStackPick saves the pick per fab and copper count; simSelectedStack returns it', () => {
  const ctx = simRegionContext(demoModel('f-teray-22g'));
  ctx.Board3DStackup = SU; ctx.savePrefSetting = () => {};
  ctx.simRefreshPorts = () => {}; ctx.simUpdateTopology = () => {}; ctx.sim3dRefreshNote = () => {};
  vm.runInContext('simSettings.customStacks = []; simSettings.stackPref = {};', ctx);
  const n = vm.runInContext('simCopperCount()', ctx);
  const other = SU.presets('jlcpcb').find(s => s.copper === n && s.id !== SU.pick('jlcpcb', n).id) || SU.presets('jlcpcb')[0];
  vm.runInContext(`simStackPick('jlcpcb', ${JSON.stringify(other.id)})`, ctx);
  assert.equal(vm.runInContext('simSelectedStack().id', ctx), other.id);
  assert.equal(vm.runInContext(`simSettings.stackPref['jlcpcb:${n}']`, ctx), other.id);
  vm.runInContext("simStackPick('nope', 'missing')", ctx);
  assert.equal(vm.runInContext('simSettings.fab', ctx), 'generic', 'unknown fab falls back to generic');
  assert.equal(vm.runInContext('simSelectedStack().id', ctx), SU.pick('generic', n).id);
  const custom = Object.assign(JSON.parse(JSON.stringify(other)), { id: 'custom-t1', fab: 'jlcpcb', name: 'Custom — t' });
  vm.runInContext(`simSettings.customStacks = [${JSON.stringify(custom)}]; simStackPick('jlcpcb', 'custom-t1')`, ctx);
  assert.equal(vm.runInContext('simSelectedStack().id', ctx), 'custom-t1', 'custom builds are picked like presets');
});
