'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const G = require('../www/gerber.js');
const SIM = require('../www/trace-sim.js');
const SU = require('../www/board3d-stackup.js');
const NB = require('../www/trace-sim-noburf.js');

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
  // Auto ports sit strictly inside the copper, ~1.5 mesh cells in from each
  // routed end (the trace is narrowed to 2 cells: 0.296 / 2 = 0.148 mm).
  assert.ok(Math.abs(parseLength(project.ports[0].x) - 0.222) < 1e-9);
  assert.ok(Math.abs(parseLength(project.ports[0].y)) < 1e-9);
  assert.ok(Math.abs(parseLength(project.ports[1].x) - 49.778) < 1e-9);
  assert.ok(Math.abs(parseLength(project.ports[1].y)) < 1e-9);

  // Mesh, boundaries and analysis defaults.
  assert.equal(project.mesh.cell, '0.148 mm');
  assert.ok(warnings.some(w => /Mesh cell narrowed/.test(w)));
  assert.ok(!warnings.some(w => /capped at/.test(w)), 'nothing essential is capped');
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
  const pour2 = { t: 'poly', L: 1, pts: [2, 2, 4, 2, 4, 4, 2, 4], w: 0, cls: 'copper', net: 'GND', fill: true, bb: [2, 2, 4, 4] };
  const outside = { t: 'poly', L: 1, pts: [500, 500, 520, 500, 520, 520], w: 0, fill: true, bb: [500, 500, 520, 520] };
  const M = model4([t, pour, pour2, outside]);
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
  assert.ok(capped.project.geometry.L2.length >= 1, 'ground plane survives the optional-copper cap');
  assert.ok(capped.project.geometry.L1.some(s => {
    const xs = s.polygon.map(p => parseLength(p[0]));
    return Math.min(...xs) <= 0.001 && Math.max(...xs) >= 19.999;
  }), 'the selected trace is complete under the cap');
  // The trace, one optional pour and the ground are present; the second pour is dropped.
  const l1 = capped.project.geometry.L1.filter(s => {
    const xs = s.polygon.map(p => parseLength(p[0]));
    return Math.min(...xs) >= 4.9 && Math.max(...xs) <= 15.1;
  });
  assert.equal(l1.length, 1, 'one optional pour fits the cap');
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

// ---------- bundled AnyLeaf ELRS 2.4 GHz receiver regression ----------
let elrsCache = null;
function elrsModel() {
  if (elrsCache) return elrsCache;
  const dir = path.join(__dirname, '..', 'www', 'demos');
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'demos.json'), 'utf8'));
  const p = manifest.projects.find(x => x.id === 'elrs-rx');
  assert.ok(p, 'elrs-rx demo is in the manifest');
  elrsCache = G.buildDesign(p.files.map(f => ({
    name: f,
    text: fs.readFileSync(path.join(dir, p.id, f), 'latin1'),
  })));
  return elrsCache;
}
function pointInPoly(poly, x, y, margin = 0) {
  let inside = false, dmin = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[j], [bx, by] = poly[i];
    if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0;
    dmin = Math.min(dmin, Math.hypot(x - (ax + t * dx), y - (ay + t * dy)));
  }
  return inside && dmin > margin;
}
function polyAreaAbs(poly) {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(s / 2);
}
function projectCopperAt(project, layer, x, y) {
  for (const s of project.geometry[layer] || []) {
    if (s.op !== 'add') continue;
    const poly = s.polygon.map(p => [parseLength(p[0]), parseLength(p[1])]);
    if (pointInPoly(poly, x, y, 1e-5)) return true;
  }
  return false;
}
function fullBoardLayers(project) {
  const outline = project.board.outline.map(p => [parseLength(p[0]), parseLength(p[1])]);
  const boardArea = polyAreaAbs(outline);
  const out = new Set();
  for (const [name, shapes] of Object.entries(project.geometry)) {
    for (const s of shapes) {
      const poly = s.polygon.map(p => [parseLength(p[0]), parseLength(p[1])]);
      if (Math.abs(polyAreaAbs(poly) - boardArea) < 1e-2) out.add(name);
    }
  }
  return out;
}

test('ELRS demo Net 1 and Net 20 build complete, port-safe 3D projects', () => {
  const M = elrsModel();
  const stack = SU.pick('jlcpcb', 4);
  for (const netName of ['Net 1', 'Net 20']) {
    const path = SIM.collectPath(M, { net: netName });
    const { project, warnings } = NB.buildProject({ model: M, net: netName, stackup: stack });
    const cell = parseLength(project.mesh.cell);

    // Both demo nets are two-port paths.
    assert.equal(project.ports.length, 2, `${netName}: two ports`);
    assert.ok(project.ports[0].x !== project.ports[1].x || project.ports[0].y !== project.ports[1].y,
      `${netName}: ports are distinct`);

    // Ports are not placed on the exact routed endpoints; they sit inward.
    const firstPart = path.segments[0].parts[0];
    const lastPart = path.segments[path.segments.length - 1].parts[path.segments[path.segments.length - 1].parts.length - 1];
    const endpoints = [
      [firstPart[0], firstPart[1]],
      [lastPart[lastPart.length - 2], lastPart[lastPart.length - 1]],
    ];
    for (const port of project.ports) {
      const x = parseLength(port.x), y = parseLength(port.y);
      const minEnd = Math.min(...endpoints.map(e => Math.hypot(x - e[0], y - e[1])));
      assert.ok(minEnd >= cell * 0.75, `${netName} ${port.id}: inward of the routed end (${minEnd.toFixed(3)} mm)`);
    }

    // Every port lies strictly inside copper on both layers it connects.
    const grounds = fullBoardLayers(project);
    assert.ok(grounds.size >= 1, `${netName}: at least one full-board ground plane`);
    for (const port of project.ports) {
      const x = parseLength(port.x), y = parseLength(port.y);
      assert.ok(port.between.some(l => grounds.has(l)), `${netName} ${port.id}: references a ground plane`);
      for (const layer of port.between) {
        assert.ok(projectCopperAt(project, layer, x, y),
          `${netName} ${port.id}: copper on ${layer} at (${x}, ${y})`);
      }
    }

    // The selected trace is complete even though ELRS Net 1 has > 400 trace
    // shapes; only optional other-net copper may be capped.
    const traceShapes = Object.entries(project.geometry)
      .filter(([name]) => !grounds.has(name))
      .reduce((n, [, shapes]) => n + shapes.length, 0);
    assert.ok(traceShapes > 0, `${netName}: selected trace shapes present`);
    if (netName === 'Net 1') {
      assert.ok(traceShapes > 400, `${netName}: selected trace not truncated at 400 shapes (${traceShapes})`);
      assert.ok(project.geometry.L4.length >= 100, `${netName}: L4 trace copper complete`);
    }
    assert.ok(!warnings.some(w => /Geometry was capped at .*some copper was left out/.test(w)),
      `${netName}: no bogus total-cap warning`);
    assert.ok(!warnings.some(w => /is not strictly inside|Could not place|no start point|no end point|ends where it starts/.test(w)),
      `${netName}: no port placement warnings`);

    // Layer transitions get vias; ELRS Net 20's L4 and L1 traces are joined
    // at the two through-vias of the design.
    const vias = project.vias || [];
    if (netName === 'Net 20') {
      assert.equal(vias.length, 2, 'Net 20: both layer transitions have vias');
      for (const v of vias) {
        assert.match(v.id, /^[A-Za-z0-9_-]+$/);
        assert.ok(parseLength(v.drill) > 0, 'via has a drill');
        assert.ok(v.between.includes('L4') && v.between.includes('L1'), 'via joins L4 and L1');
        assert.ok(parseLength(v.antipad) > parseLength(v.drill), 'via clears the intervening planes');
        for (const name of v.between) assert.ok(project.geometry[name], `${name} exists`);
      }
      const viaNear = (x, y) => vias.some(v =>
        Math.hypot(parseLength(v.x) - x, parseLength(v.y) - y) < 0.01);
      assert.ok(viaNear(143.75, -102.05), 'via at the L4/L1 transition near the start');
      assert.ok(viaNear(144.5, -96.5), 'via at the L4/L1 transition near the end');
      assert.ok(vias.every(v => Math.abs(parseLength(v.drill) - 0.2) < 0.01 || Math.abs(parseLength(v.drill) - 0.3) < 0.01),
        'existing design drill sizes are used');
      assert.ok(!warnings.some(w => /disconnected routed chains/.test(w)),
        'Net 20 is connected across layers after the vias');
    } else if (netName === 'Net 1') {
      assert.ok(vias.length >= 1, 'Net 1 layer transitions get vias');
      assert.ok(warnings.some(w => /disconnected routed chains.*component pads/i.test(w)),
        'Net 1 warns about chains that still need component pads');
    }

    // The project only uses keys the NobuRF schema declares.
    const schema = schemaProjectKeys();
    for (const k of Object.keys(project)) assert.ok(schema.keys.includes(k), `unknown key ${k}`);
    for (const k of schema.required) assert.ok(Object.prototype.hasOwnProperty.call(project, k), `missing ${k}`);
  }
});

test('path layer transitions emit vias with design or fallback drills and antipads', () => {
  const stack = SU.pick('jlcpcb', 4);
  // L1 trace ending at a via on L3; the design drill is present at the node.
  const a = traceItem(1, [0, 0, 10, 0], 0.3, 'N1');
  const b = traceItem(3, [10, 0, 10, 10], 0.3, 'N1');
  const drill = { t: 'circ', L: 'DRILL', cls: 'drill', net: 'N1', cx: 10, cy: 0, r: 0.15, drill: 0.3, w: 0, fill: true, bb: [9.85, -0.15, 10.15, 0.15] };
  const p = NB.buildProject({ model: model4([a, b, drill]), net: 'N1', stackup: stack });
  assert.equal(p.project.vias.length, 1);
  assert.deepEqual(p.project.vias[0].between, ['L3', 'L1']);
  assert.equal(parseLength(p.project.vias[0].drill), 0.3);
  assert.ok(parseLength(p.project.vias[0].antipad) > parseLength(p.project.vias[0].drill));
  assert.ok(Math.abs(parseLength(p.project.vias[0].x) - 10) < 1e-9);
  assert.ok(Math.abs(parseLength(p.project.vias[0].y)) < 1e-9);

  // Without design drill geometry the fallback drill is used; adjacent layers need no antipad.
  const c = traceItem(2, [10, 0, 10, 10], 0.3, 'N1');
  const fallback = NB.buildProject({ model: model4([a, c]), net: 'N1', stackup: stack });
  assert.equal(fallback.project.vias.length, 1);
  assert.deepEqual(fallback.project.vias[0].between, ['L2', 'L1']);
  assert.equal(parseLength(fallback.project.vias[0].drill), 0.4);
  assert.equal(fallback.project.vias[0].antipad, undefined);
});

test('ELRS 3D projects pass the bundled NobuRF parser and rasteriser when tsx is available', {
  skip: !process.env.NOBURF_TSX && !fs.existsSync(path.join(__dirname, '..', 'third_party', 'noburf', 'node_modules', '.bin', 'tsx')),
}, () => {
  const root = path.join(__dirname, '..', 'third_party', 'noburf');
  const schemaFile = path.join(root, 'src', 'project', 'schema.ts');
  const rasterFile = path.join(root, 'src', 'project', 'rasterise.ts');
  if (!fs.existsSync(schemaFile) || !fs.existsSync(rasterFile)) return; // submodule not checked out
  const tsx = process.env.NOBURF_TSX || path.join(root, 'node_modules', '.bin', 'tsx');
  const M = elrsModel();
  const stack = SU.pick('jlcpcb', 4);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'camview-noburf-'));
  const url = p => require('node:url').pathToFileURL(p).href;
  const script = path.join(tmp, 'check.ts');
  fs.writeFileSync(script, [
    "import { readFileSync } from 'node:fs';",
    `import { parseProject } from ${JSON.stringify(url(schemaFile))};`,
    `import { rasterise } from ${JSON.stringify(url(rasterFile))};`,
    "const doc = JSON.parse(readFileSync(process.argv[2], 'utf8'));",
    "const project = parseProject(doc);",
    "const out = rasterise(project);",
    "if (!out.model.ports.length) throw new Error('no ports placed');",
    "console.log('ok');",
  ].join('\n'));
  try {
    for (const netName of ['Net 1', 'Net 20']) {
      const { project } = NB.buildProject({ model: M, net: netName, stackup: stack });
      const json = path.join(tmp, netName.replace(/\s+/g, '') + '.json');
      fs.writeFileSync(json, JSON.stringify(project));
      const r = spawnSync(tsx, [script, json], { cwd: root, encoding: 'utf8', timeout: 180000 });
      assert.equal(r.status, 0, `${netName} NobuRF validation failed: ${r.stderr || r.stdout}`);
      assert.match(r.stdout, /ok/);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('auto UI ports at coincident path endpoints are re-placed at distinct open ends', () => {
  const stack = SU.pick('jlcpcb', 4);
  const M = elrsModel();
  const { project, warnings } = NB.buildProject({
    model: M, net: 'Net 20', stackup: stack,
    options: { ports: [
      { x: 143.75, y: -102.05, layer: 4, ref: 3, z: 50, enabled: true, auto: true },
      { x: 143.75, y: -102.05, layer: 1, ref: 2, z: 50, enabled: true, auto: true },
    ] },
  });
  assert.equal(project.ports.length, 2);
  const [p1, p2] = project.ports.map(p => [parseLength(p.x), parseLength(p.y)]);
  assert.ok(Math.hypot(p1[0] - p2[0], p1[1] - p2[1]) > 0.2, 'ports are on distinct open ends');
  assert.ok(!warnings.some(w => /not strictly inside|shares a point/.test(w)), 'no port placement warnings');
});

// ---------- region (RF area) projects: 1..4 ports, budget and outputs ----------
function regionModel() {
  // A single patch island on L1 of a 4-layer design; the builder supplies L2 ground.
  const patch = {
    t: 'poly', L: 1, cls: 'copper', fill: true, w: 0, neg: false,
    pts: [2, 2, 8, 2, 8, 8, 2, 8, 2, 2], bb: [2, 2, 8, 8],
  };
  return model4([patch]);
}
const regionBox = { x0: 0, y0: 0, x1: 10, y1: 10 };

test('region project accepts one enabled port and carries far-field, stop and budget options', () => {
  const stack = SU.pick('jlcpcb', 4);
  const def = NB.buildProject({
    model: regionModel(), stackup: stack, region: regionBox,
    options: {
      name: 'patch 1-port', cellMm: 0.5, fmin: 2e9, fmax: 3e9, nFreq: 21,
      stop: { energy_decay_db: 25, max_steps: 500 },
      far_field_ghz: [2.45],
      // P2 switched off in the Studio; only P1 is enabled.
      ports: [
        { x: 2.25, y: 5, layer: 1, ref: 2, z: 50, enabled: true },
        { x: 7.75, y: 5, layer: 1, ref: 2, z: 50, enabled: false },
      ],
    },
  });
  const p = def.project;
  assert.equal(p.ports.length, 1, 'one enabled port is a valid 1-port region project');
  assert.equal(p.ports[0].id, 'p1');
  assert.deepEqual(p.ports[0].between, ['L2', 'L1']);
  assert.deepEqual(p.outputs.far_field_ghz, [2.45], '1-port project carries far_field_ghz');
  assert.equal(p.outputs.zin_at_ghz.length, 0);
  assert.deepEqual(p.analysis.stop, { energy_decay_db: 25, max_steps: 500 });
  assert.equal(p.analysis.excite, undefined, 'excite is set by CAMView, not the region builder');
  assert.ok(p.geometry.L1.length >= 1, 'patch copper present');
  assert.equal(p.geometry.L2.length, 1, 'bottom ground supplied');

  // Without ports enabled the builder still reports the single-port minimum.
  assert.throws(() => NB.buildProject({
    model: regionModel(), stackup: stack, region: regionBox,
    options: { ports: [{ x: 2.25, y: 5, layer: 1, ref: 2, z: 50, enabled: false }] },
  }), /at least one enabled port/);

  // Far-field frequencies outside the analysis band are dropped with a warning.
  const band = NB.buildProject({
    model: regionModel(), stackup: stack, region: regionBox,
    options: {
      cellMm: 0.5, fmin: 2e9, fmax: 3e9, nFreq: 21,
      far_field_ghz: [2.45, 9.9],
      ports: [{ x: 2.25, y: 5, layer: 1, ref: 2, z: 50 }],
    },
  });
  assert.deepEqual(band.project.outputs.far_field_ghz, [2.45]);
  assert.ok(band.warnings.some(w => /Skipped far_field_ghz 9\.9: outside the 2\.\.3 GHz band/.test(w)));
});

test('region project accepts one to four ports with coherent warnings', () => {
  const stack = SU.pick('jlcpcb', 4);
  const mk = (x, y) => ({ x, y, layer: 1, ref: 2, z: 50, enabled: true });
  const build = ports => NB.buildProject({
    model: regionModel(), stackup: stack, region: regionBox,
    options: { cellMm: 0.5, fmin: 2e9, fmax: 3e9, nFreq: 21, ports },
  });

  // Four ports are exported; a fifth is ignored with a warning.
  const four = build([mk(2.25, 5), mk(7.75, 5), mk(2.25, 3), mk(7.75, 3)]);
  assert.equal(four.project.ports.length, 4);
  assert.deepEqual(four.project.ports.map(p => p.id), ['p1', 'p2', 'p3', 'p4']);
  assert.ok(!four.warnings.some(w => /at most four|same point/.test(w)));
  const five = build([mk(2.25, 5), mk(7.75, 5), mk(2.25, 3), mk(7.75, 3), mk(5, 5)]);
  assert.equal(five.project.ports.length, 4);
  assert.ok(five.warnings.some(w => /at most four enabled ports; 1 extra port was ignored/.test(w)));

  // One port alone produces no P1/P2 conflict warning; two ports on the same
  // point still do (the old warning is kept for the 2-port filter case).
  const one = build([mk(2.25, 5)]);
  assert.equal(one.project.ports.length, 1);
  assert.ok(!one.warnings.some(w => /same point/.test(w)));
  const dup = build([mk(2.25, 5), mk(2.25, 5)]);
  assert.equal(dup.project.ports.length, 2);
  assert.ok(dup.warnings.some(w => /^P1 and P2 are on the same point/.test(w)));
});

test('region gap scan ignores overlapping duplicate copper but keeps real coupling gaps', () => {
  const stack = SU.pick('jlcpcb', 4);
  const region = { x0: 0, y0: 0, x1: 10, y1: 10 };
  const ports = [{ x: 2.5, y: 5, layer: 1, ref: 2, z: 50 }, { x: 7.5, y: 5, layer: 1, ref: 2, z: 50 }];
  const options = cellMm => ({ cellMm, fmin: 1e9, fmax: 2e9, nFreq: 11, ports });

  // A filled region and a 0.254 mm stroke tracing its outline overlap: the
  // inner half of the stroke lies on the fill, which is not a 0.127 mm gap.
  const fill = { t: 'poly', L: 1, cls: 'copper', fill: true, w: 0, pts: [2, 2, 8, 2, 8, 8, 2, 8], bb: [2, 2, 8, 8] };
  const stroke = { t: 'poly', L: 1, cls: 'copper', fill: false, w: 0.254, pts: [2, 2, 8, 2, 8, 8, 2, 8, 2, 2], bb: [1.873, 1.873, 8.127, 8.127] };
  const overlap = NB.buildProject({ model: model4([fill, stroke]), stackup: stack, region, options: options(0.35) });
  assert.equal(parseFloat(overlap.project.mesh.cell), 0.35, 'overlapping fill+outline keeps the requested 0.35 mm cell');
  assert.ok(!overlap.warnings.some(w => /narrowed|copper gap|too coarse for the smallest copper feature/.test(w)),
    'no fake gap or coarse-feature warning: ' + overlap.warnings.join(' | '));

  // Two genuinely separate islands 0.2 mm apart still narrow a 0.5 mm cell.
  const s1 = { t: 'poly', L: 1, cls: 'copper', fill: true, w: 0, pts: [2, 2, 4, 2, 4, 4, 2, 4], bb: [2, 2, 4, 4] };
  const s2 = { t: 'poly', L: 1, cls: 'copper', fill: true, w: 0, pts: [4.2, 2, 6.2, 2, 6.2, 4, 4.2, 4], bb: [4.2, 2, 6.2, 4] };
  const coupled = NB.buildProject({ model: model4([s1, s2]), stackup: stack, region, options: options(0.5) });
  assert.ok(parseFloat(coupled.project.mesh.cell) < 0.4, 'cell narrowed for the 0.2 mm gap: ' + coupled.project.mesh.cell);
  assert.ok(coupled.warnings.some(w => /Mesh cell narrowed.*0\.2 mm copper gap/.test(w)));
});
