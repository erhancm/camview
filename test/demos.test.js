'use strict';
// The bundled demo projects must be complete and parse like any other import:
// every file named in demos.json exists, and the set builds one board.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const G = require('../www/gerber.js');

const dir = path.join(__dirname, '..', 'www', 'demos');
const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'demos.json'), 'utf8'));

test('demo manifest: ids are unique and every listed file exists', () => {
  const projects = manifest.projects;
  assert.ok(Array.isArray(projects) && projects.length >= 2, 'at least two demo projects');
  const ids = new Set();
  for (const p of projects) {
    assert.match(p.id, /^[a-z0-9-]+$/);
    assert.ok(!ids.has(p.id), 'duplicate demo id ' + p.id);
    ids.add(p.id);
    assert.ok(p.name && p.meta && p.license && p.source, p.id + ' has name, meta, licence and source');
    assert.ok(Array.isArray(p.files) && p.files.length > 1, p.id + ' lists its files');
    for (const f of p.files) {
      const file = path.join(dir, p.id, f);
      assert.ok(fs.existsSync(file), p.id + '/' + f + ' exists');
      assert.ok(fs.statSync(file).size > 100, p.id + '/' + f + ' is not empty');
    }
  }
});

test('RF section: at least 50 filter and antenna boards with published characteristics', () => {
  const filters = manifest.projects.filter(p => p.section === 'filters');
  const antennas = manifest.projects.filter(p => p.section === 'antennas');
  assert.ok(filters.length + antennas.length >= 50, 'RF boards: ' + (filters.length + antennas.length));
  assert.ok(filters.length >= 1 && antennas.length >= 1, 'both filters and antennas are present');
  for (const p of filters.concat(antennas)) {
    assert.ok(p.specs && p.specs.length > 8, p.id + ' has characteristics');
  }
});

for (const p of manifest.projects) {
  const rf = p.section === 'filters' || p.section === 'antennas';
  test('demo project: ' + p.name + ' builds one board', () => {
    const entries = p.files.map(f => ({
      name: f,
      text: fs.readFileSync(path.join(dir, p.id, f), 'latin1'),
    }));
    const M = G.buildDesign(entries);
    // Full demo boards are dense; small RF filter/antenna PCBs can be a handful of polygons.
    assert.ok(M.items.length > (rf ? 1 : 1000), p.id + ': ' + M.items.length + ' items');
    assert.ok(M.bb.every(Number.isFinite), p.id + ': finite bounds');
    assert.ok(M.layers[1], p.id + ': a top copper layer');
    if (!rf) {
      assert.ok(Object.values(M.layers).some(l => l.role === 'drill') || M.items.some(it => it.L === 'DRILL'), p.id + ': drill data');
    }
  });
}
