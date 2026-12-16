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

test('the panel row name is named for its layer and for both actions', () => {
  const a = L.layerNameButton({ num: '5', name: 'F.Cu' });
  assert.match(a.label, /^5: F\.Cu — /);
  assert.match(a.label, /draw on top of all layers/i);
  assert.match(a.label, /Shift\+Enter shows only this layer/);
  assert.equal(a.label, a.label.trim());
  // The tooltip repeats the keys but not the layer id (the row shows it).
  assert.match(a.title, /Enter: draw on top/);
  assert.match(a.title, /Shift\+Enter: show only this layer/);
  assert.notEqual(a.label, L.layerNameButton({ num: '6', name: 'B.Cu' }).label);
});

test('Enter/Space draw on top, Shift+Enter/Space show only this layer', () => {
  assert.equal(L.nameAction('Enter', false), 'top');
  assert.equal(L.nameAction(' ', false), 'top');
  assert.equal(L.nameAction('Spacebar', false), 'top');
  assert.equal(L.nameAction('Enter', true), 'only');
  assert.equal(L.nameAction(' ', true), 'only');
  // Unrelated keys are left to the browser (Tab, arrows, letters).
  assert.equal(L.nameAction('Tab', false), null);
  assert.equal(L.nameAction('a', false), null);
  assert.equal(L.nameAction('Enter', undefined), 'top');
});

test('the layer panel name is a keyboard-operable button', () => {
  assert.match(layers, /<button type="button" class="ln" aria-pressed="false">/);
  assert.match(layers, /LayerLabels\.layerNameButton\(l\)/);
  assert.match(layers, /name\.setAttribute\('aria-label', nameInfo\.label\)/);
  assert.match(layers, /name\.onkeydown = e => \{[\s\S]{0,160}LayerLabels\.nameAction\(e\.key, e\.shiftKey\)/);
  // The old pointer-only span must be gone.
  assert.doesNotMatch(layers, /<span class="ln">/);
  // The press state follows the "top" highlight on rebuild.
  assert.match(layers, /\.ln\[aria-pressed\]/);
  // Visible keyboard focus for the new button.
  const css = fs.readFileSync(path.join(WWW, 'assets', 'styles.css'), 'utf8');
  assert.match(css, /\.lrow button\.ln:focus-visible \{[^}]*outline: 2px solid/);
});
