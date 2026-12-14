'use strict';
const test = require('node:test');
const assert = require('node:assert');
const PM = require('../www/pcb-materials.js');

const total = s => s.layers.reduce((a, l) => a + Number(l.t || 0), 0);
const approx = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= (eps ?? 1e-9), msg || `${a} != ${b}`);

test('catalog carries at least 30 real substrates, including the named families', () => {
  assert.ok(Array.isArray(PM.MATERIALS));
  assert.ok(PM.MATERIALS.length >= 30, `only ${PM.MATERIALS.length} materials`);
  const names = PM.MATERIALS.map(m => m.name.toLowerCase()).join(' | ');
  const required = [
    'fr-4 standard', 'fr-4 high-tg', 'halogen-free fr-4', 'fr408hr', 'i-speed', 'is680',
    'megtron 4', 'megtron 6', 'megtron 7', 'ro4003c', 'ro4350b', 'ro3003', 'ro3006',
    'ro3010', '5880', '5870', '6002', '6010.2', 'tly-5', 'tsm-ds3', 'rf-35', '25n',
    '35n', 'n7000-2', 'polyimide', 'bt-epoxy', 'ceramic-filled ptfe', 'hydrocarbon ceramic',
    'glass-reinforced ptfe', 'fr-1', 'fr-2', 'cem-1', 'cem-3',
  ];
  for (const key of required) assert.ok(names.includes(key), `missing ${key}`);
});

test('every material is well formed, unique and in range', () => {
  const ids = new Set(), names = new Set();
  const familyIds = new Set(PM.families().map(f => f.id));
  for (const m of PM.MATERIALS) {
    assert.ok(typeof m.id === 'string' && m.id.length > 0, 'id');
    assert.ok(!ids.has(m.id), `duplicate id ${m.id}`);
    ids.add(m.id);
    assert.ok(typeof m.name === 'string' && m.name.length > 0, 'name');
    assert.ok(!names.has(m.name), `duplicate name ${m.name}`);
    names.add(m.name);
    assert.ok(typeof m.manufacturer === 'string' && m.manufacturer.length > 0, m.id + ' manufacturer');
    assert.ok(familyIds.has(m.family), m.id + ' unknown family ' + m.family);
    assert.ok(typeof m.use === 'string' && m.use.length > 0, m.id + ' use');
    assert.ok(typeof m.source === 'string' && m.source.length > 0, m.id + ' source');
    assert.match(m.color, /^#[0-9a-fA-F]{6}$/, m.id + ' color');
    assert.ok(Number.isFinite(m.er) && m.er >= 1.5 && m.er <= 12, `${m.id}: er ${m.er}`);
    assert.ok(Number.isFinite(m.tand) && m.tand >= 0 && m.tand <= 0.03, `${m.id}: tand ${m.tand}`);
    assert.ok(Number.isFinite(m.testFreqGHz) && m.testFreqGHz > 0 && m.testFreqGHz < 100, `${m.id}: testFreqGHz`);
    assert.ok(Number.isFinite(m.tgC) && m.tgC > -200 && m.tgC < 400, `${m.id}: tgC ${m.tgC}`);
    assert.ok(Number.isFinite(m.cteZ) && m.cteZ > 0 && m.cteZ < 200, `${m.id}: cteZ ${m.cteZ}`);
    assert.ok(Number.isFinite(m.moisturePct) && m.moisturePct >= 0 && m.moisturePct < 10, `${m.id}: moisturePct`);
    assert.ok(Number.isInteger(m.costTier) && m.costTier >= 1 && m.costTier <= 5, `${m.id}: costTier`);
  }
});

test('erRange is [min, max] and agrees with the test-frequency Dk', () => {
  let withRange = 0, withoutRange = 0;
  for (const m of PM.MATERIALS) {
    if (!m.erRange) { withoutRange++; continue; }
    withRange++;
    assert.strictEqual(m.erRange.length, 2, m.id + ' erRange length');
    const [lo, hi] = m.erRange;
    assert.ok(Number.isFinite(lo) && Number.isFinite(hi), m.id + ' erRange numbers');
    assert.ok(lo <= hi, m.id + ' erRange order');
    assert.ok(m.er >= lo && m.er <= hi, `${m.id}: er ${m.er} outside [${lo}, ${hi}]`);
    if (m.testFreqGHz === 1) approx(m.er, hi, 1e-12, m.id + ' 1 GHz end');
    if (m.testFreqGHz === 10) approx(m.er, lo, 1e-12, m.id + ' 10 GHz end');
  }
  assert.ok(withRange >= 30, `only ${withRange} materials have erRange`);
  assert.ok(withoutRange >= 1, 'the erRange fallback should be exercised');
});

test('families group every material exactly once', () => {
  const fams = PM.families();
  assert.ok(Array.isArray(fams) && fams.length >= 5);
  const seenFamilies = new Set();
  const seenMaterials = new Set();
  let sum = 0;
  for (const f of fams) {
    assert.ok(typeof f.id === 'string' && f.id.length > 0);
    assert.ok(typeof f.name === 'string' && f.name.length > 0);
    assert.ok(!seenFamilies.has(f.id), `duplicate family ${f.id}`);
    seenFamilies.add(f.id);
    assert.ok(Array.isArray(f.materials) && f.materials.length > 0, f.id + ' empty');
    for (const m of f.materials) {
      assert.strictEqual(m.family, f.id, m.id + ' in wrong family');
      assert.ok(!seenMaterials.has(m.id), `material ${m.id} listed twice`);
      seenMaterials.add(m.id);
    }
    sum += f.materials.length;
  }
  assert.strictEqual(sum, PM.MATERIALS.length, 'families sum');
  assert.strictEqual(seenMaterials.size, PM.MATERIALS.length, 'all materials reachable');
});

test('byId and search work case-insensitively and find by many fields', () => {
  assert.strictEqual(PM.byId('fr4-standard').name, 'FR-4 standard');
  assert.strictEqual(PM.byId('ROGERS-RO4350B').name, 'Rogers RO4350B');
  assert.strictEqual(PM.byId('no-such-material'), null);
  assert.strictEqual(PM.byId(null), null);

  assert.strictEqual(PM.search('').length, PM.MATERIALS.length);
  assert.strictEqual(PM.search('zzzz-no-match').length, 0);
  assert.strictEqual(PM.search('ROGERS').length, PM.search('rogers').length);
  assert.ok(PM.search('rogers').length >= 9, 'Rogers family');
  assert.ok(PM.search('megtron 6').some(m => m.id === 'panasonic-megtron-6'));
  assert.ok(PM.search('megtron 6').every(m => /megtron/i.test(m.name)));
  assert.ok(PM.search('isola').every(m => m.manufacturer === 'Isola'));
  assert.ok(PM.search('polyimide').some(m => m.id === 'polyimide'));
  assert.ok(PM.search('antenna').some(m => /antenna/i.test(m.use)));
});

test('dispersive returns the published values at the test frequency', () => {
  for (const m of PM.MATERIALS) {
    const d = PM.dispersive(m, m.testFreqGHz);
    approx(d.er, m.er, 1e-9, m.id + ' er');
    approx(d.tand, m.tand, 1e-12, m.id + ' tand');
    const byString = PM.dispersive(m.id, m.testFreqGHz);
    approx(byString.er, m.er, 1e-9, m.id + ' er by id');
    approx(byString.tand, m.tand, 1e-12, m.id + ' tand by id');
    const byDefault = PM.dispersive(m);
    approx(byDefault.er, m.er, 1e-9, m.id + ' default frequency');
  }
  assert.throws(() => PM.dispersive('no-such-material', 1), /Unknown PCB material/);
  assert.throws(() => PM.dispersive({ er: 4 }, 1), /Unknown PCB material/);
});

test('dispersive Dk falls monotonically and Df rises monotonically', () => {
  const freqs = [0.1, 0.5, 1, 2, Math.sqrt(10), 5, 10, 20, 100];
  for (const m of PM.MATERIALS) {
    let prevEr = Infinity, prevTand = -Infinity;
    for (const f of freqs) {
      const d = PM.dispersive(m, f);
      assert.ok(Number.isFinite(d.er) && d.er > 1, `${m.id}: er at ${f} GHz`);
      assert.ok(Number.isFinite(d.tand) && d.tand > 0, `${m.id}: tand at ${f} GHz`);
      assert.ok(d.er <= prevEr + 1e-9, `${m.id}: Dk rose at ${f} GHz`);
      assert.ok(d.tand >= prevTand - 1e-12, `${m.id}: Df fell at ${f} GHz`);
      prevEr = d.er;
      prevTand = d.tand;
    }
    // Dk is held outside the 1-10 GHz anchor window.
    approx(PM.dispersive(m, 0.1).er, PM.dispersive(m, 1).er, 1e-9, m.id + ' low-freq clamp');
    approx(PM.dispersive(m, 100).er, PM.dispersive(m, 10).er, 1e-9, m.id + ' high-freq clamp');

    if (m.erRange) {
      approx(PM.dispersive(m, 1).er, m.erRange[1], 1e-9, m.id + ' 1 GHz anchor');
      approx(PM.dispersive(m, 10).er, m.erRange[0], 1e-9, m.id + ' 10 GHz anchor');
      approx(PM.dispersive(m, Math.sqrt(10)).er, (m.erRange[0] + m.erRange[1]) / 2, 1e-9, m.id + ' log midpoint');
      for (const f of freqs) {
        const er = PM.dispersive(m, f).er;
        assert.ok(er >= m.erRange[0] - 1e-9 && er <= m.erRange[1] + 1e-9, `${m.id}: Dk leaves range at ${f} GHz`);
      }
    } else {
      assert.ok(PM.dispersive(m, 1).er > PM.dispersive(m, 10).er, m.id + ' fallback Dk slope');
    }
  }
});

test('toStackup produces a Board3DStackup-compatible two-layer build', () => {
  const s = PM.toStackup('fr4-standard');
  assert.strictEqual(s.id, 'custom-fr4-standard-1.6');
  assert.strictEqual(s.fab, 'custom');
  assert.strictEqual(s.copper, 2);
  assert.strictEqual(s.verified, false);
  assert.strictEqual(s.erFreq, 1);
  assert.strictEqual(s.mask, null);
  assert.ok(s.name.includes('FR-4 standard') && /\b1\.6 mm\b/.test(s.name), s.name);
  assert.ok(s.note.includes('FR-4 standard') && s.note.includes('Dk 4.4'), s.note);
  assert.strictEqual(s.layers.length, 3);
  assert.deepStrictEqual(s.layers.map(l => l.kind), ['copper', 'core', 'copper']);
  assert.strictEqual(s.layers[0].t, 0.035);
  assert.strictEqual(s.layers[1].t, 1.6);
  assert.strictEqual(s.layers[2].t, 0.035);
  assert.strictEqual(s.layers[0].weight, '1 oz');
  assert.strictEqual(s.layers[2].weight, '1 oz');
  assert.strictEqual(s.layers[0].name, 'L1 top');
  assert.strictEqual(s.layers[0].index, 1);
  assert.strictEqual(s.layers[1].name, 'Core');
  assert.strictEqual(s.layers[1].material, 'FR-4 standard');
  assert.strictEqual(s.layers[1].er, 4.4);
  assert.strictEqual(s.layers[1].tand, 0.02);
  assert.strictEqual(s.layers[2].name, 'L2 bottom');
  assert.strictEqual(s.layers[2].index, 2);
  approx(s.thickness, 1.67, 1e-9);
  approx(total(s), s.thickness, 1e-9);
  assert.ok(s.layers.every(l => l.t > 0), 'positive thicknesses');

  // RF families default to a standard 0.508 mm sheet; high-Dk at 10 GHz.
  const rf = PM.toStackup('rogers-ro4350b');
  assert.strictEqual(rf.id, 'custom-rogers-ro4350b-0.508');
  assert.strictEqual(rf.layers[1].t, 0.508);
  assert.strictEqual(rf.layers[1].er, 3.66);
  assert.strictEqual(rf.erFreq, 1);
  approx(rf.thickness, 0.578, 1e-9);

  const hi = PM.toStackup('rogers-ro3003');
  assert.strictEqual(hi.erFreq, 10);
  assert.strictEqual(hi.layers[1].er, 3.0);
  assert.strictEqual(hi.layers[1].tand, 0.0013);
  assert.strictEqual(hi.layers[1].t, 0.508);
});

test('toStackup honours thickness, copper, name and frequency options', () => {
  const s = PM.toStackup('isola-fr408hr', { thicknessMm: 0.8, copperMm: 0.07, name: 'My board' });
  assert.strictEqual(s.id, 'custom-isola-fr408hr-0.8');
  assert.strictEqual(s.name, 'My board');
  assert.strictEqual(s.layers[1].t, 0.8);
  assert.strictEqual(s.layers[1].er, 3.66);
  assert.strictEqual(s.layers[1].tand, 0.0095);
  assert.strictEqual(s.layers[0].t, 0.07);
  assert.strictEqual(s.layers[0].weight, '2 oz');
  assert.strictEqual(s.layers[2].t, 0.07);
  approx(s.thickness, 0.94, 1e-9);
  approx(total(s), s.thickness, 1e-9);

  const d = PM.dispersive('rogers-ro4350b', 10);
  const s10 = PM.toStackup('rogers-ro4350b', { freqGHz: 10 });
  assert.strictEqual(s10.erFreq, 10);
  approx(s10.layers[1].er, 3.48, 1e-9);
  approx(s10.layers[1].tand, d.tand, 1e-12);
  assert.ok(s10.layers[1].tand > 0.0037, 'Df rises at 10 GHz');

  assert.throws(() => PM.toStackup('no-such-material'), /Unknown PCB material/);
  assert.throws(() => PM.toStackup('fr4-standard', { thicknessMm: 0 }), /positive/);
  assert.throws(() => PM.toStackup('fr4-standard', { copperMm: -1 }), /positive/);
  assert.throws(() => PM.toStackup('fr4-standard', { freqGHz: 0 }), /positive/);
});

test('library calls do not mutate the catalog', () => {
  const before = JSON.stringify(PM.MATERIALS);
  PM.dispersive('rogers-ro4350b', 5.8);
  PM.toStackup('fr4-standard', { thicknessMm: 1.0, copperMm: 0.0175 });
  PM.families();
  PM.search('rogers');
  assert.strictEqual(JSON.stringify(PM.MATERIALS), before);
});
