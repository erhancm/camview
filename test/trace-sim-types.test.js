'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../www/trace-sim-types.js');
const SIM = require('../www/trace-sim.js');
const SU = require('../www/board3d-stackup.js');

const REQUIRED_IDS = [
  'microstrip', 'coated-microstrip', 'embedded-microstrip', 'inverted-microstrip',
  'stripline', 'asymmetric-stripline', 'offset-stripline',
  'edge-coupled-microstrip', 'edge-coupled-coated-microstrip', 'edge-coupled-stripline',
  'broadside-coupled-stripline', 'cpw', 'cpwg', 'conductor-backed-cpw',
  'slotline', 'finline', 'microstrip-via-fence', 'siw',
  'differential-microstrip', 'differential-stripline', 'via-transition', 'twinax-pair',
];

function traceItem(L, pts, w, net, cls = 'trace') {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < pts.length; i += 2) {
    x0 = Math.min(x0, pts[i]); x1 = Math.max(x1, pts[i]);
    y0 = Math.min(y0, pts[i + 1]); y1 = Math.max(y1, pts[i + 1]);
  }
  const h = w / 2;
  return { t: 'poly', L, pts, w, cls, net, fill: false, bb: [x0 - h, y0 - h, x1 + h, y1 + h] };
}
function groundRect(L, x0, y0, x1, y1, net = 'GND') {
  return {
    t: 'poly', L, pts: [x0, y0, x1, y0, x1, y1, x0, y1], cls: 'copper',
    fill: true, net, bb: [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)],
  };
}
function model4(items, extra = {}) {
  const layers = {};
  for (let k = 1; k <= 4; k++) layers[k] = { num: k, copper: true, name: 'L' + k, type: 'ROUTING' };
  layers.BOARD = { num: 'BOARD', pseudo: true };
  layers.DRILL = { num: 'DRILL', pseudo: true };
  const nets = { N1: { name: 'N1', pins: new Set(), bb: [0, 0, 50, 50] } };
  return Object.assign({ units: 1, unit: 'mm', maxLayer: 4, layers, items, nets, parts: {} }, extra);
}
const STACK4 = SU.pick('jlcpcb', 4);

test('catalogue has at least 20 types and every required id', () => {
  const list = T.list();
  assert.ok(Array.isArray(list));
  assert.ok(list.length >= 20, 'catalogue size ' + list.length);
  const ids = new Set(list.map(t => t.id));
  assert.equal(ids.size, list.length, 'ids are unique');
  for (const id of REQUIRED_IDS) assert.ok(ids.has(id), 'missing id ' + id);
  for (const t of list) {
    assert.equal(typeof t.name, 'string');
    assert.ok(t.name.length > 0, t.id + ' name');
    assert.equal(typeof t.family, 'string');
    assert.ok(t.family.length > 0, t.id + ' family');
    assert.equal(typeof t.description, 'string');
    assert.ok(t.description.length > 0, t.id + ' description');
    assert.equal(typeof t.solver, 'string');
    assert.ok(t.solver.length > 0, t.id + ' solver');
    assert.equal(typeof t.differential, 'boolean');
    assert.ok(Array.isArray(t.params) && t.params.length > 0, t.id + ' params');
    for (const p of t.params) {
      for (const k of ['key', 'label', 'unit', 'default']) assert.ok(k in p, `${t.id} param ${p.key} missing ${k}`);
      assert.equal(typeof p.key, 'string');
      assert.equal(typeof p.label, 'string');
      assert.equal(typeof p.unit, 'string');
      assert.ok(p.default !== undefined, `${t.id}.${p.key} default`);
    }
  }
  assert.ok(T.list().some(t => t.differential), 'differential types present');
  assert.ok(T.list().some(t => t.solver === 'waveguide'), 'waveguide solver used');
  assert.ok(T.list().some(t => t.solver === 'coupled-stripline'), 'coupled-stripline solver used');
});

test('list returns copies and byId looks definitions up', () => {
  const a = T.list()[0];
  a.name = 'mutated';
  assert.notEqual(T.byId(a.id).name, 'mutated');
  assert.equal(T.byId('cpwg').solver, 'cpwg');
  assert.equal(T.byId('microstrip').solver, 'microstrip');
  assert.equal(T.byId('stripline').solver, 'stripline');
  assert.equal(T.byId('edge-coupled-stripline').solver, 'coupled-stripline');
  assert.equal(T.byId('siw').solver, 'waveguide');
  assert.equal(T.byId('no-such-type'), null);
});

test('recognizeSimple: outer microstrip, mask and bottom side', () => {
  const bare = T.recognizeSimple({ copperCount: 4, layer: 1, refBelow: true, hasMask: false });
  assert.equal(bare.type, 'microstrip');
  assert.ok(bare.confidence > 0.5 && bare.confidence <= 1);
  assert.ok(bare.reasons.some(r => /outer/i.test(r)));
  assert.ok(bare.reasons.some(r => /reference plane below/i.test(r)));

  const masked = T.recognizeSimple({ copperCount: 4, layer: 1, refBelow: true, hasMask: true });
  assert.equal(masked.type, 'coated-microstrip');
  assert.ok(masked.confidence >= bare.confidence);
  assert.ok(masked.reasons.some(r => /mask/i.test(r)));

  const bottom = T.recognizeSimple({ copperCount: 4, layer: 4, refAbove: true, hasMask: true });
  assert.equal(bottom.type, 'coated-microstrip');
  assert.ok(bottom.reasons.some(r => /reference plane above/i.test(r)));
});

test('recognizeSimple: inner layers become stripline, one-sided planes are microstrip variants', () => {
  const inner = T.recognizeSimple({ copperCount: 4, layer: 2, refAbove: true, refBelow: true });
  assert.equal(inner.type, 'stripline');
  assert.ok(inner.confidence > 0.6);
  assert.ok(inner.reasons.some(r => /inner/i.test(r)));
  assert.ok(inner.reasons.some(r => /above and below/i.test(r)));

  const inv = T.recognizeSimple({ copperCount: 6, layer: 3, refAbove: true, refBelow: false });
  assert.equal(inv.type, 'inverted-microstrip');
  const emb = T.recognizeSimple({ copperCount: 6, layer: 3, refAbove: false, refBelow: true });
  assert.equal(emb.type, 'embedded-microstrip');
});

test('recognizeSimple: coplanar ground gap chooses CPWG', () => {
  const r = T.recognizeSimple({ copperCount: 4, layer: 1, refBelow: true, groundGapMm: 0.15 });
  assert.equal(r.type, 'cpwg');
  assert.ok(r.confidence > 0.8);
  assert.ok(r.reasons.some(rr => /coplanar ground/i.test(rr)));

  const wide = T.recognizeSimple({ copperCount: 4, layer: 1, refBelow: true, groundGapMm: 1.5 });
  assert.equal(wide.type, 'microstrip', 'a distant ground is not coplanar');

  const masked = T.recognizeSimple({ copperCount: 4, layer: 1, refBelow: true, hasMask: true, groundGapMm: 0.1 });
  assert.equal(masked.type, 'cpwg');
  assert.ok(masked.reasons.some(rr => /mask/i.test(rr)));
});

test('recognizeSimple: coupled pair uses the edge gap and differential flag', () => {
  const coupled = T.recognizeSimple({ copperCount: 4, layer: 1, refBelow: true, gapMm: 0.15 });
  assert.equal(coupled.type, 'edge-coupled-microstrip');
  assert.ok(coupled.confidence > 0.6);
  assert.ok(coupled.reasons.some(rr => /parallel neighbour/i.test(rr)));

  const coated = T.recognizeSimple({ copperCount: 4, layer: 1, refBelow: true, hasMask: true, gapMm: 0.12 });
  assert.equal(coated.type, 'edge-coupled-coated-microstrip');

  const diff = T.recognizeSimple({ copperCount: 4, layer: 1, refBelow: true, gapMm: 0.12, isDifferential: true });
  assert.equal(diff.type, 'differential-microstrip');
  assert.ok(diff.reasons.some(rr => /differential|balanced/i.test(rr)));

  const inner = T.recognizeSimple({ copperCount: 4, layer: 2, refAbove: true, refBelow: true, gapMm: 0.12 });
  assert.equal(inner.type, 'edge-coupled-stripline');
  const innerDiff = T.recognizeSimple({ copperCount: 4, layer: 2, refAbove: true, refBelow: true, gapMm: 0.12, isDifferential: true });
  assert.equal(innerDiff.type, 'differential-stripline');

  const far = T.recognizeSimple({ copperCount: 4, layer: 1, refBelow: true, gapMm: 2 });
  assert.equal(far.type, 'microstrip', 'a distant neighbour is not a coupled pair');
});

test('recognizeSimple: many nearby vias hint at a via fence or SIW', () => {
  const fence = T.recognizeSimple({ copperCount: 4, layer: 1, refBelow: true, viaCount: 12 });
  assert.equal(fence.type, 'microstrip-via-fence');
  assert.ok(fence.reasons.some(rr => /via fence/i.test(rr)));

  const siw = T.recognizeSimple({ copperCount: 4, layer: 2, refAbove: true, refBelow: true, viaCount: 20 });
  assert.equal(siw.type, 'siw');
  assert.ok(siw.reasons.some(rr => /substrate integrated waveguide/i.test(rr)));
});

test('detect: outer trace with adjacent ground shapes is CPWG', () => {
  const trace = traceItem(1, [0, 0, 30, 0], 0.25, 'N1');
  const gndAbove = groundRect(1, 0, 0.35, 30, 3);
  const gndBelow = groundRect(1, 0, -3, 30, -0.35);
  const M = model4([trace, gndAbove, gndBelow]);
  const p = SIM.collectPath(M, { net: 'N1' });
  const r = T.detect({ model: M, stackup: STACK4, target: { type: 'net', net: 'N1' }, path: p });
  assert.equal(r.primary.type, 'cpwg');
  assert.ok(r.primary.confidence > 0.6 && r.primary.confidence <= 1);
  assert.ok(r.primary.reasons.some(x => /coplanar ground/i.test(x)));
  assert.ok(r.primary.reasons.some(x => /both sides/i.test(x)));
  assert.ok(r.primary.reasons.some(x => /mask/i.test(x)));
  assert.ok(Array.isArray(r.candidates) && r.candidates.length >= 2);
  assert.equal(r.candidates[0].type, r.primary.type);
  assert.ok(r.candidates.some(c => c.type === 'conductor-backed-cpw'));
});

test('detect: plain outer trace respects the mask model', () => {
  const trace = traceItem(1, [0, 0, 40, 0], 0.296, 'N1');
  const M = model4([trace]);
  const p = SIM.collectPath(M, { net: 'N1' });
  const masked = T.detect({ model: M, stackup: STACK4, path: p });
  assert.equal(masked.primary.type, 'coated-microstrip');
  assert.ok(masked.primary.reasons.some(x => /outer/i.test(x)));
  assert.ok(masked.primary.reasons.some(x => /mask/i.test(x)));
  assert.ok(masked.candidates.some(c => c.type === 'microstrip'));

  const noMask = Object.assign({}, STACK4, { mask: null });
  const bare = T.detect({ model: M, stackup: noMask, path: p });
  assert.equal(bare.primary.type, 'microstrip');
});

test('detect: inner trace between planes is stripline; adjacent trace makes it coupled', () => {
  const inner = traceItem(2, [0, 0, 40, 0], 0.2, 'N1');
  const M1 = model4([inner]);
  const p1 = SIM.collectPath(M1, { net: 'N1' });
  const r1 = T.detect({ model: M1, stackup: STACK4, path: p1 });
  assert.equal(r1.primary.type, 'stripline');
  assert.ok(r1.primary.reasons.some(x => /inner/i.test(x)));
  assert.ok(r1.primary.reasons.some(x => /above and below/i.test(x)));

  const pair = traceItem(2, [0, 0.25, 40, 0.25], 0.2, 'N2');
  const M2 = model4([inner, pair]);
  const p2 = SIM.collectPath(M2, { net: 'N1' });
  const r2 = T.detect({ model: M2, stackup: STACK4, path: p2 });
  // 0.25 mm edge gap is 0.15 mm bbox-to-bbox for 0.2 mm traces
  assert.equal(r2.primary.type, 'edge-coupled-stripline');
  assert.ok(r2.primary.reasons.some(x => /parallel/i.test(x)));
});

test('detect: outer differential pair from net names', () => {
  const dp = traceItem(1, [0, 0.15, 40, 0.15], 0.2, 'D+');
  const dn = traceItem(1, [0, -0.15, 40, -0.15], 0.2, 'D-');
  const M = model4([dp, dn]);
  const p = SIM.collectPath(M, { net: 'D+' });
  const r = T.detect({ model: M, stackup: STACK4, path: p });
  assert.equal(r.primary.type, 'differential-microstrip');
  assert.ok(r.primary.reasons.some(x => /parallel|differential|balanced/i.test(x)));
});

test('detect: nearby DRILL items feed the via-fence hint', () => {
  const trace = traceItem(1, [0, 0, 40, 0], 0.25, 'N1');
  const items = [trace];
  for (let i = 0; i < 10; i++) {
    const x = 2 + i * 4;
    items.push({ t: 'circ', L: 'DRILL', cx: x, cy: 2.5, r: 0.15, cls: 'drill', net: 'GND' });
    items.push({ t: 'circ', L: 'DRILL', cx: x, cy: -2.5, r: 0.15, cls: 'drill', net: 'GND' });
  }
  const M = model4(items);
  const p = SIM.collectPath(M, { net: 'N1' });
  const r = T.detect({ model: M, stackup: STACK4, path: p });
  assert.equal(r.primary.type, 'microstrip-via-fence');
  assert.ok(r.primary.reasons.some(x => /vias near the path/i.test(x)));
  assert.ok(r.primary.reasons.some(x => /via fence/i.test(x)));
});

test('detect is deterministic and works without a path', () => {
  const trace = traceItem(1, [0, 0, 20, 0], 0.2, 'N1');
  const M = model4([trace]);
  const p = SIM.collectPath(M, { net: 'N1' });
  const a = T.detect({ model: M, stackup: STACK4, path: p });
  const b = T.detect({ model: M, stackup: STACK4, path: p });
  assert.deepEqual(a, b);

  const noPath = T.detect({ model: M, stackup: STACK4, target: { type: 'net', net: 'N1' } });
  assert.equal(noPath.primary.type, 'coated-microstrip');
  assert.ok(noPath.primary.confidence > 0.5);
});

test('validate accepts defaults and rejects bad or unknown input', () => {
  for (const t of T.list()) {
    const issues = T.validate(t.id, {});
    assert.deepEqual(issues, [], `${t.id} defaults should be valid: ${JSON.stringify(issues)}`);
  }
  const bad = T.validate('microstrip', { width: 0, height: -0.2 });
  assert.ok(bad.length >= 2);
  assert.ok(bad.some(i => i.key === 'width'));
  assert.ok(bad.some(i => i.key === 'height'));
  assert.ok(T.validate('cpwg', { groundGap: 0 }).some(i => i.key === 'groundGap'));
  assert.ok(T.validate('microstrip', { er: 0 }).some(i => i.key === 'er'));
  assert.ok(T.validate('microstrip', { tanD: -0.01 }).some(i => i.key === 'tanD'));
  assert.ok(T.validate('microstrip', { width: 'not-a-number' }).some(i => i.key === 'width'));
  assert.ok(T.validate('microstrip', { height: 0.2 }).length === 0, 'partial params fall back to defaults');

  const unknown = T.validate('not-a-type', {});
  assert.equal(unknown.length, 1);
  assert.equal(unknown[0].level, 'error');
  assert.match(unknown[0].message, /unknown/i);
});

test('solvable maps to the microstrip, stripline and CPWG solver families', () => {
  for (const id of ['microstrip', 'coated-microstrip', 'microstrip-via-fence', 'stripline', 'cpwg', 'conductor-backed-cpw']) {
    assert.equal(T.solvable(id), true, id);
  }
  for (const id of ['slotline', 'cpw', 'siw', 'via-transition', 'edge-coupled-microstrip', 'differential-stripline']) {
    assert.equal(T.solvable(id), false, id);
  }
  assert.equal(T.solvable('no-such-type'), false);
});
