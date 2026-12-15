'use strict';
// Accessible names for the Display Colors grid: every per-layer on/off
// checkbox used to be called just "Layer on/off", so a screen reader user
// heard the same name dozens of times and could not tell rows apart.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const WWW = path.join(__dirname, '..', 'www');
const L = require(path.join(WWW, 'layer-labels.js'));
const layers = fs.readFileSync(path.join(WWW, 'app-layers.js'), 'utf8');
const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');

test('layer names carry the number and the name', () => {
  assert.equal(L.layerName({ num: '5', name: 'F.Cu' }), '5: F.Cu');
  assert.equal(L.layerName({ num: ' 5 ', name: ' F.Cu ' }), '5: F.Cu');
  // A pseudo layer whose name is its number must not read "BOARD: BOARD".
  assert.equal(L.layerName({ num: 'BOARD', name: 'BOARD' }), 'BOARD');
  // No number, no name, or both missing still yields something spoken.
  assert.equal(L.layerName({ name: 'F.Cu' }), 'F.Cu');
  assert.equal(L.layerName({ num: '5' }), '5');
  assert.equal(L.layerName({}), 'layer');
});

test('each grid row checkbox is named for its own layer', () => {
  const a = L.layerCheckbox({ num: '5', name: 'F.Cu' });
  const b = L.layerCheckbox({ num: '6', name: 'B.Cu' });
  assert.equal(a.label, 'Layer 5: F.Cu');
  assert.equal(a.title, 'Show or hide layer 5: F.Cu');
  assert.notEqual(a.label, b.label);
  // Checkbox names state the thing, never the checked state.
  assert.doesNotMatch(a.label, /on\/off|checked|visible/i);
});

test('object-type header checkboxes say what they switch on', () => {
  assert.deepEqual(L.typeCheckbox({ k: 'c', name: 'Copper' }), {
    label: 'Show Copper on all layers', title: 'Show Copper on all layers',
  });
  assert.equal(L.typeCheckbox({}).label, 'Show object type on all layers');
});

test('the colour grid uses the helpers for every checkbox it builds', () => {
  // No unnamed duplicates left behind.
  assert.doesNotMatch(layers, /title="Layer on\/off"/);
  assert.match(layers, /LayerLabels\.layerCheckbox\(l\)/);
  assert.match(layers, /aria-label="\$\{esc\(lc\.label\)\}"/);
  assert.match(layers, /LayerLabels\.typeCheckbox\(t\)/);
  assert.match(layers, /id="dcVisOnly"[^>]*aria-label="List only enabled layers"/);
});

test('the helper loads before the grid script', () => {
  const iHelper = html.indexOf('layer-labels.js');
  const iGrid = html.indexOf('app-layers.js');
  assert.ok(iHelper > 0, 'layer-labels.js is loaded by index.html');
  assert.ok(iHelper < iGrid, 'layer-labels.js loads before app-layers.js');
});
