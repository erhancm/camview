'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const SIM = require('../www/trace-sim.js');
const SU = require('../www/board3d-stackup.js');
const NB = require('../www/trace-sim-noburf.js');
const G = require('../www/gerber.js');

const demosDir = path.join(__dirname, '..', 'www', 'demos');
function buildDemo(id) {
  const manifest = JSON.parse(fs.readFileSync(path.join(demosDir, 'demos.json'), 'utf8'));
  const p = manifest.projects.find(x => x.id === id);
  assert.ok(p, 'demo ' + id + ' is listed');
  return G.buildDesign(p.files.map(f => ({
    name: f,
    text: fs.readFileSync(path.join(demosDir, id, f), 'latin1'),
  })));
}

function traceItem(L, pts, w, net, cls = 'trace') {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < pts.length; i += 2) {
    x0 = Math.min(x0, pts[i]); x1 = Math.max(x1, pts[i]);
    y0 = Math.min(y0, pts[i + 1]); y1 = Math.max(y1, pts[i + 1]);
  }
  const h = w / 2;
  return { t: 'poly', L, pts, w, cls, net, fill: false, bb: [x0 - h, y0 - h, x1 + h, y1 + h] };
}
function model4(items, extra = {}) {
  const layers = {};
  for (let k = 1; k <= 4; k++) layers[k] = { num: k, copper: true, name: 'L' + k, type: 'ROUTING' };
  layers.BOARD = { num: 'BOARD', pseudo: true };
  layers.DRILL = { num: 'DRILL', pseudo: true };
  const nets = { N1: { name: 'N1', pins: new Set(), bb: [0, 0, 50, 50] } };
  return Object.assign({ units: 1, unit: 'mm', maxLayer: 4, layers, items, nets, parts: {} }, extra);
}
function reportFor(model, stack, net, extra = {}) {
  SIM.clearCache();
  return SIM.simulate(Object.assign({ model, stackup: stack, net, points: 10, fmax: 1e9, quality: 0.4 }, extra));
}
function lengthNumbers(project) {
  const vals = [];
  for (const l of project.stackup) if (l.type === 'dielectric' || l.thickness !== undefined) vals.push(l.thickness);
  vals.push(project.mesh.cell);
  for (const p of project.ports) {
    vals.push(p.x, p.y);
    if (p.deembed) vals.push(p.deembed.length);
  }
  for (const [lx, ly] of project.board.outline) vals.push(lx, ly);
  for (const shapes of Object.values(project.geometry)) {
    for (const s of shapes) for (const [x, y] of s.polygon) vals.push(x, y);
  }
  return vals;
}
function parseLength(s) {
  return parseFloat(s);
}
function schemaProjectKeys() {
  const file = path.join(__dirname, '..', 'third_party', 'noburf', 'src', 'project', 'schema.ts');
  const text = fs.readFileSync(file, 'utf8');
  const m = text.match(/export interface Project \{([\s\S]*?)\n\}/);
  assert.ok(m, 'Project interface found in schema.ts');
  const keys = [];
  const required = [];
  for (const line of m[1].split('\n')) {
    const mm = line.match(/^  ([A-Za-z_][A-Za-z0-9_]*)(\?)?:/);
    if (!mm) continue;
    keys.push(mm[1]);
    if (!mm[2]) required.push(mm[1]);
  }
  return { keys, required };
}

test('buildProject converts a selected trace and stackup into a NobuRF project', () => {
  const t = traceItem(1, [0, 0, 50, 0], 0.296, 'N1');
  const M = model4([t]);
  const stack = SU.pick('jlcpcb', 4);
  const report = reportFor(M, stack, 'N1');
  const { project, warnings } = NB.buildProject({ model: M, net: 'N1', stackup: stack, report });
  assert.ok(Array.isArray(warnings));

  assert.equal(project.noburf_project, 1);
  assert.equal(project.name, 'camview N1');

  // Top-level keys match the schema interface: no unknown keys, all required present.
  const schema = schemaProjectKeys();
  for (const k of Object.keys(project)) assert.ok(schema.keys.includes(k), `unknown top-level key ${k}`);
  for (const k of schema.required) assert.ok(Object.prototype.hasOwnProperty.call(project, k), `missing required key ${k}`);

  // Stackup: bottom to top, one layer per preset layer, copper named L1..L4.
  assert.equal(project.stackup.length, stack.layers.length);
  const copper = project.stackup.filter(l => l.type === 'copper');
  const dielectrics = project.stackup.filter(l => l.type === 'dielectric');
  assert.equal(copper.length, 4);
  assert.deepEqual(copper.map(l => l.name), ['L4', 'L3', 'L2', 'L1']);
  assert.ok(dielectrics.every(l => l.thickness && / mm$/.test(l.thickness)));
  assert.equal(project.stackup[0].type, 'copper');
  assert.equal(project.stackup[project.stackup.length - 1].type, 'copper');
  for (let i = 1; i < project.stackup.length; i++) {
    assert.notEqual(project.stackup[i].type, project.stackup[i - 1].type, 'copper and dielectric alternate');
  }
  for (const d of dielectrics) {
    const mat = project.materials[d.material];
    assert.ok(mat, `material ${d.material} is declared`);
    assert.equal(typeof mat.eps_r, 'number');
    assert.equal(typeof mat.tan_delta, 'number');
  }
  for (const c of copper) assert.equal(c.material, 'copper');

  // Geometry: every copper layer has an entry; trace on L1, ground on L2.
  assert.deepEqual(Object.keys(project.geometry).sort(), ['L1', 'L2', 'L3', 'L4']);
  assert.ok(project.geometry.L1.length >= 1, 'trace copper on L1');
  assert.ok(project.geometry.L1.every(s => s.op === 'add'));
  assert.ok(project.geometry.L1.some(s => s.polygon.length >= 4));
  assert.ok(project.geometry.L2.length >= 1, 'reference plane on L2');
  const allShapes = Object.values(project.geometry).flat();
  const ids = allShapes.map(s => s.id);
  assert.equal(new Set(ids).size, ids.length, 'shape ids are unique');
  for (const id of ids) assert.match(id, /^[A-Za-z0-9_-]{1,32}$/);

  // Board outline is a rectangle around the trace plus the 3 mm margin.
  assert.equal(project.board.outline.length, 4);
  const xs = project.board.outline.map(p => parseLength(p[0]));
  const ys = project.board.outline.map(p => parseLength(p[1]));
  assert.ok(Math.min(...xs) <= -3, 'left margin');
  assert.ok(Math.max(...xs) >= 53, 'right margin');
  assert.ok(Math.min(...ys) <= -3, 'bottom margin');
  assert.ok(Math.max(...ys) >= 3, 'top margin');

  // Ports: one at each end, between layers that exist in the stackup.
  const copperNames = copper.map(l => l.name);
  assert.equal(project.ports.length, 2);
  assert.deepEqual(project.ports.map(p => p.id), ['p1', 'p2']);
  assert.deepEqual(project.ports[0].between, ['L2', 'L1']);
  for (const p of project.ports) {
    assert.equal(p.between.length, 2);
    assert.notEqual(p.between[0], p.between[1]);
    for (const name of p.between) assert.ok(copperNames.includes(name), `${name} is a stackup copper layer`);
    assert.equal(p.reference_impedance_ohm, 50);
    assert.equal(p.deembed, undefined);
  }
  assert.ok(Math.abs(parseLength(project.ports[0].x)) < 1e-9);
  assert.ok(Math.abs(parseLength(project.ports[0].y)) < 1e-9);
  assert.ok(Math.abs(parseLength(project.ports[1].x) - 50) < 1e-9);
  assert.ok(Math.abs(parseLength(project.ports[1].y)) < 1e-9);

  // Mesh, boundaries and analysis defaults.
  assert.equal(project.mesh.cell, '0.2 mm');
  assert.deepEqual(project.mesh.air_margin_cells, { xy: 6, below: 12, above: 20 });
  for (const f of ['x_min', 'x_max', 'y_min', 'y_max', 'z_min', 'z_max']) {
    assert.deepEqual(project.boundaries[f], { type: 'pml', cells: 8 });
  }
  assert.equal(project.analysis.f_min_ghz, 0.1);
  assert.equal(project.analysis.f_max_ghz, 3);
  assert.equal(project.analysis.n_freq, 41);
  assert.equal(project.analysis.loss_reference_ghz, 1);
  assert.equal(project.analysis.stop.energy_decay_db, 40);
  assert.equal(project.analysis.stop.max_steps, 20000);
  assert.deepEqual(project.outputs.zin_at_ghz, []);

  // Every length in the project is a string with a unit.
  for (const s of lengthNumbers(project)) {
    assert.equal(typeof s, 'string');
    assert.match(s, /^-?\d+(\.\d+)? mm$/);
  }
});

test('inner-layer traces get ground planes on both neighbouring copper layers', () => {
  const t = traceItem(2, [0, 0, 30, 0], 0.2, 'N1');
  const M = model4([t]);
  const stack = SU.pick('jlcpcb', 4);
  const report = reportFor(M, stack, 'N1');
  const { project } = NB.buildProject({ model: M, net: 'N1', stackup: stack, report });
  assert.ok(project.geometry.L2.length >= 1, 'trace on L2');
  assert.ok(project.geometry.L1.length >= 1, 'ground on L1');
  assert.ok(project.geometry.L3.length >= 1, 'ground on L3');
  assert.equal(project.geometry.L4.length, 0, 'L4 is a bare layer');
  assert.deepEqual(project.ports[0].between, ['L2', 'L1']);
  for (const p of project.ports) {
    for (const name of p.between) assert.ok(['L1', 'L2', 'L3', 'L4'].includes(name));
  }
});

test('options control margin, mesh, ports, band and stop criteria', () => {
  const t = traceItem(1, [10, 20, 40, 20], 0.15, 'N1');
  const M = model4([t]);
  const stack = SU.pick('jlcpcb', 4);
  const { project, warnings } = NB.buildProject({
    model: M, net: 'N1', stackup: stack,
    options: {
      name: 'Trace X', marginMm: 5, cellMm: 0.1, portZ: 75, deembedMm: 2,
      fmin: 100e6, fmax: 1e9, nFreq: 21,
      airMarginCells: { xy: 2, below: 3, above: 4 },
      stop: { energy_decay_db: 50, max_steps: 5000 },
      zinAtGhz: [0.5, 5],
      pmlCells: 6,
    },
  });
  assert.equal(project.name, 'Trace X');
  assert.equal(project.mesh.cell, '0.1 mm');
  assert.deepEqual(project.mesh.air_margin_cells, { xy: 2, below: 3, above: 4 });
  assert.deepEqual(project.boundaries.x_min, { type: 'pml', cells: 6 });
  assert.equal(project.ports.length, 2);
  assert.equal(project.ports[0].reference_impedance_ohm, 75);
  assert.deepEqual(project.ports[0].deembed, { length: '2 mm' });
  assert.equal(project.analysis.f_min_ghz, 0.1);
  assert.equal(project.analysis.f_max_ghz, 1);
  assert.equal(project.analysis.n_freq, 21);
  assert.equal(project.analysis.stop.energy_decay_db, 50);
  assert.equal(project.analysis.stop.max_steps, 5000);
  assert.deepEqual(project.outputs.zin_at_ghz, [0.5], 'out-of-band zin frequency is dropped');
  assert.ok(warnings.some(w => /outside the .* GHz band/.test(w)));
  const xs = project.board.outline.map(p => parseLength(p[0]));
  assert.ok(Math.min(...xs) < 10 - 5, '5 mm margin on the left');

  // A narrow trace narrows the default 0.2 mm cell to half its width.
  const narrow = NB.buildProject({ model: model4([traceItem(1, [0, 0, 10, 0], 0.1, 'N1')]), net: 'N1', stackup: stack });
  assert.equal(narrow.project.mesh.cell, '0.05 mm');
  assert.ok(narrow.warnings.some(w => /narrowed/i.test(w)));

  // A sub-micron trace sliver rounds to zero width in the document; it must
  // be left out rather than produce a zero-area polygon the schema rejects.
  const sliver = NB.buildProject({ model: model4([traceItem(1, [0, 0, 10, 0], 0.00001, 'N1')]), net: 'N1', stackup: stack });
  for (const shapes of Object.values(sliver.project.geometry)) {
    for (const shape of shapes) {
      let a = 0;
      const pts = shape.polygon.map(p => [parseLength(p[0]), parseLength(p[1])]);
      for (let i = 0; i < pts.length; i++) {
        const p0 = pts[i], p1 = pts[(i + 1) % pts.length];
        a += p0[0] * p1[1] - p1[0] * p0[1];
      }
      assert.ok(Math.abs(a / 2) > 0, `zero-area polygon ${shape.id} in the project`);
    }
  }
});

test('other copper items are included inside the crop box and capped', () => {
  const t = traceItem(1, [0, 0, 20, 0], 0.296, 'N1');
  const pour = { t: 'poly', L: 1, pts: [5, -1, 15, -1, 15, 1, 5, 1], w: 0, cls: 'copper', net: 'GND', fill: true, bb: [5, -1, 15, 1] };
  const outside = { t: 'poly', L: 1, pts: [500, 500, 520, 500, 520, 520], w: 0, fill: true, bb: [500, 500, 520, 520] };
  const M = model4([t, pour, outside]);
  const stack = SU.pick('jlcpcb', 4);
  const { project } = NB.buildProject({ model: M, net: 'N1', stackup: stack });
  const shapes = project.geometry.L1;
  assert.ok(shapes.length >= 2, 'trace plus the nearby pour');
  assert.ok(shapes.some(s => {
    const xs = s.polygon.map(p => parseLength(p[0]));
    return Math.min(...xs) >= 4.9 && Math.max(...xs) <= 15.1;
  }), 'the nearby pour is present');
  assert.ok(!shapes.some(s => s.polygon.some(p => parseLength(p[0]) > 100)), 'far away copper is outside the crop box');

  const capped = NB.buildProject({ model: M, net: 'N1', stackup: stack, options: { maxShapes: 1 } });
  assert.equal(capped.project.geometry.L1.filter(s => s.id).length + capped.project.geometry.L2.filter(s => s.id).length, 1);
  assert.ok(capped.warnings.some(w => /capped at 1 shapes/i.test(w)));
});

test('handoff is safe in Node and stores the workbench autosave entry with localStorage', () => {
  const t = traceItem(1, [0, 0, 20, 0], 0.296, 'N1');
  const M = model4([t]);
  const stack = SU.pick('jlcpcb', 4);
  const { project } = NB.buildProject({ model: M, net: 'N1', stackup: stack });

  assert.equal(NB.handoff(project, 'trace.noburf.json'), false, 'Node without localStorage returns false');

  const map = new Map();
  const previous = Object.prototype.hasOwnProperty.call(globalThis, 'localStorage') ? globalThis.localStorage : undefined;
  globalThis.localStorage = {
    setItem(k, v) { map.set(k, String(v)); },
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    removeItem(k) { map.delete(k); },
  };
  try {
    assert.equal(NB.handoff(project, 'trace.noburf.json'), true);
    assert.ok(map.has(NB.HANDOFF_KEY));
    assert.equal(NB.HANDOFF_KEY, 'noburf.workbench.project');
    const entry = JSON.parse(map.get(NB.HANDOFF_KEY));
    assert.equal(entry.fileName, 'trace.noburf.json');
    assert.deepEqual(entry.doc, project);
    assert.deepEqual(entry.saved, project);

    // Default file name comes from the project name.
    map.clear();
    assert.equal(NB.handoff(project), true);
    const entry2 = JSON.parse(map.get(NB.HANDOFF_KEY));
    assert.equal(entry2.fileName, project.name + '.noburf.json');
  } finally {
    if (previous !== undefined) globalThis.localStorage = previous;
    else delete globalThis.localStorage;
  }
  assert.equal(NB.handoff(project, 'x'), false, 'restored Node state has no localStorage');
});

test('projectText is pretty JSON and round-trips without cycles', () => {
  const t = traceItem(1, [0, 0, 20, 0], 0.296, 'N1');
  const M = model4([t]);
  const stack = SU.pick('jlcpcb', 4);
  const { project } = NB.buildProject({ model: M, net: 'N1', stackup: stack });
  const text = NB.projectText(project);
  assert.equal(typeof text, 'string');
  assert.ok(text.includes('\n  "noburf_project": 1'), 'pretty printed');
  const parsed = JSON.parse(text);
  assert.deepEqual(parsed, project);
  assert.equal(JSON.stringify(project).length > 0, true);
});


test('manual P1/P2 ports override the auto path endpoints', () => {
  const M = model4([traceItem(1, [0, 0, 10, 0], 0.3, 'N1')]);
  const stack = SU.pick('jlcpcb', 4);
  const out = NB.buildProject({
    model: M, net: 'N1', stackup: stack,
    options: { ports: [
      { x: 0.5, y: 0.25, layer: 1, ref: 2, z: 50 },
      { x: 9.5, y: 0, layer: 1, ref: 2, z: 75 },
    ] },
  });
  assert.equal(out.project.ports.length, 2);
  assert.equal(out.project.ports[0].id, 'p1');
  assert.equal(parseFloat(out.project.ports[0].x), 0.5);
  assert.equal(parseFloat(out.project.ports[0].y), 0.25);
  assert.deepEqual(out.project.ports[1].between, ['L2', 'L1']);
  assert.equal(out.project.ports[1].reference_impedance_ohm, 75);

  // An explicit reference layer changes the port span; a single enabled port is a 1-port project.
  const single = NB.buildProject({
    model: M, net: 'N1', stackup: stack,
    options: { ports: [{ x: 1, y: 0, layer: 1, ref: 4, z: 50 }] },
  });
  assert.equal(single.project.ports.length, 1);
  assert.deepEqual(single.project.ports[0].between, ['L4', 'L1']);

  // A port outside the cut-out is still placed (the outline expands) with a warning if beyond.
  const far = NB.buildProject({
    model: M, net: 'N1', stackup: stack,
    options: { ports: [
      { x: 1, y: 0, layer: 1, ref: 2, z: 50 },
      { x: 100, y: 0, layer: 1, ref: 2, z: 50 },
    ] },
  });
  const xs = far.project.board.outline.map(p => parseFloat(p[0]));
  assert.ok(Math.max(...xs) > 100, 'outline includes the manual port');
});

test('a stackup with two dielectric materials in one gap is kept per layer and combined for 2D', () => {
  const base = SU.pick('jlcpcb', 4);
  const stack = JSON.parse(JSON.stringify(base));
  // replace the first prepreg with two different substrates
  const i = stack.layers.findIndex(l => l.kind === 'prepreg');
  const t = stack.layers[i];
  stack.layers.splice(i, 1,
    { kind: 'prepreg', name: 'Prepreg A', t: 0.1, material: 'Rogers 4350B', er: 3.48, tand: 0.0037 },
    { kind: 'prepreg', name: 'Prepreg B', t: t.t - 0.1, material: 'FR-4', er: 4.6, tand: 0.02 });
  stack.id = 'custom-test';
  const M = model4([traceItem(1, [0, 0, 10, 0], 0.3, 'N1')]);
  const { project } = NB.buildProject({ model: M, net: 'N1', stackup: stack, options: { cellMm: 0.15 } });
  const diels = project.stackup.filter(l => l.type === 'dielectric');
  assert.equal(diels.length, 4, 'the two prepregs are separate stack layers');
  const mats = Object.values(project.materials).map(m => m.eps_r);
  assert.ok(mats.includes(3.48) && mats.includes(4.6), 'each substrate keeps its own material');
  const spec = SIM.layerSpec(stack, 1, 4, 0.3);
  const er = (0.1 * 3.48 + (t.t - 0.1) * 4.6) / t.t;
  assert.ok(Math.abs(spec.er - er) < 0.01, `thickness-weighted Dk ${spec.er} vs ${er}`);
  assert.ok(Math.abs(spec.h - t.t) < 1e-9);
});

test('region export builds the 22 GHz microstrip filter demo from Gerber regions', () => {
  const M = buildDemo('f-teray-22g');
  assert.equal(Object.values(M.layers).filter(l => l && l.copper && !l.pseudo).length, 1, 'single copper layer');
  const stack = SU.nominal(2, 0.508, { dielectric: { er: 3.48, tand: 0.0037 } });
  const region = { x0: M.bb[0], y0: M.bb[1], x1: M.bb[2], y1: M.bb[3] };
  const out = NB.buildProject({
    model: M, stackup: stack, region,
    options: {
      name: 'Teray 22 GHz filter',
      // layer omitted: the single used signal layer is the default.
      ports: [{ x: 2.5, y: 11, z: 50 }, { x: 21, y: 11, z: 50 }],
    },
  });
  const { project, warnings } = out;
  assert.equal(project.name, 'Teray 22 GHz filter');

  // Board cut-out is exactly the requested region (default margin 0).
  assert.equal(project.board.outline.length, 4);
  const ox = project.board.outline.map(p => parseLength(p[0]));
  const oy = project.board.outline.map(p => parseLength(p[1]));
  assert.ok(Math.abs(Math.min(...ox) - region.x0) < 1e-3);
  assert.ok(Math.abs(Math.max(...ox) - region.x1) < 1e-3);
  assert.ok(Math.abs(Math.min(...oy) - region.y0) < 1e-3);
  assert.ok(Math.abs(Math.max(...oy) - region.y1) < 1e-3);

  // Top copper from the Gerber filled regions (the filter strips + launches),
  // bottom copper is one generated full-board reference plane.
  assert.ok(project.geometry.L1.length >= 5, project.geometry.L1.length + ' shapes on L1');
  assert.equal(project.geometry.L2.length, 1, 'one ground polygon on L2');
  const gnd = project.geometry.L2[0].polygon.map(p => [parseLength(p[0]), parseLength(p[1])]);
  const gx = gnd.map(p => p[0]), gy = gnd.map(p => p[1]);
  assert.ok(Math.abs(Math.min(...gx) - region.x0) < 1e-3 && Math.abs(Math.max(...gx) - region.x1) < 1e-3);
  assert.ok(Math.abs(Math.min(...gy) - region.y0) < 1e-3 && Math.abs(Math.max(...gy) - region.y1) < 1e-3);
  const cu = project.stackup.filter(l => l.type === 'copper');
  assert.deepEqual(cu.map(l => l.name), ['L2', 'L1']);
  const diel = project.stackup.find(l => l.type === 'dielectric');
  assert.equal(project.materials[diel.material].eps_r, 3.48);

  // Both ports sit between the ground and the top copper.
  assert.equal(project.ports.length, 2);
  for (const p of project.ports) assert.deepEqual(p.between, ['L2', 'L1']);
  assert.deepEqual(project.ports.map(p => p.id), ['p1', 'p2']);

  // Region mode never walks a routed net/trace path.
  assert.ok(!warnings.some(w => /routed trace geometry/i.test(w)));
  assert.ok(!warnings.some(w => /no routed/i.test(w)));
  // The requested cell is kept (not narrowed to a trace width).
  assert.equal(project.mesh.cell, '0.2 mm');
  assert.ok(!warnings.some(w => /narrowed/i.test(w)));
  // Returned stats describe what was emitted.
  assert.ok(out.stats && out.stats.copperShapes >= 6);
  assert.deepEqual(out.stats.layers, ['L1', 'L2']);
});

test('region export throws a clear error without two enabled ports', () => {
  const pour = { t: 'poly', L: 1, pts: [0, 0, 10, 0, 10, 10, 0, 10], w: 0, fill: true, cls: 'copper', net: null, bb: [0, 0, 10, 10] };
  const M = model4([pour]);
  const stack = SU.pick('jlcpcb', 4);
  const region = { x0: 0, y0: 0, x1: 10, y1: 10 };
  assert.throws(
    () => NB.buildProject({ model: M, stackup: stack, region }),
    /at least two enabled ports/i,
  );
  assert.throws(
    () => NB.buildProject({
      model: M, stackup: stack, region,
      options: { ports: [{ x: 1, y: 1, z: 50 }, { x: 9, y: 9, z: 50, enabled: false }] },
    }),
    /at least two enabled ports/i,
  );
});

test('region export warns when the mesh cell is too coarse for the copper feature', () => {
  const strip = { t: 'poly', L: 1, pts: [0, 0, 10, 0, 10, 0.4, 0, 0.4], w: 0, fill: true, cls: 'copper', net: null, bb: [0, 0, 10, 0.4] };
  const M = model4([strip]);
  const stack = SU.pick('jlcpcb', 2);
  const region = { x0: -1, y0: -1, x1: 11, y1: 2 };
  const ports = [{ x: 1, y: 0.2, z: 50 }, { x: 9, y: 0.2, z: 50 }];
  const coarse = NB.buildProject({ model: M, stackup: stack, region, options: { cellMm: 0.4, ports } });
  assert.equal(coarse.project.mesh.cell, '0.4 mm', 'cellMm is used as given');
  assert.ok(coarse.warnings.some(w => /too coarse/i.test(w) && /0\.4 mm/.test(w) && /half/i.test(w)),
    'coarse cell warning: ' + coarse.warnings.join(' | '));
  const fine = NB.buildProject({ model: M, stackup: stack, region, options: { cellMm: 0.1, ports } });
  assert.ok(!fine.warnings.some(w => /too coarse/i.test(w)));
});
