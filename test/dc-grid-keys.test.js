'use strict';
// Keyboard path for the Display Colors grid: the cells used to be click-only,
// so a keyboard or screen reader user could not paint or hide anything.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const WWW = path.join(__dirname, '..', 'www');
const K = require(path.join(WWW, 'dc-grid-keys.js'));
const layers = fs.readFileSync(path.join(WWW, 'app-layers.js'), 'utf8');
const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(WWW, 'assets', 'styles.css'), 'utf8');

test('grid coordinates map to column, row and cell targets', () => {
  assert.equal(K.targetType(0, 1), 'column');
  assert.equal(K.targetType(2, 0), 'row');
  assert.equal(K.targetType(2, 3), 'cell');
});

test('arrow keys walk the grid and stop at the edges', () => {
  // Header row has no row-label column: left stops at column 1.
  assert.deepEqual(K.move({ r: 0, c: 1 }, 'ArrowLeft', 3, 4), null);
  assert.deepEqual(K.move({ r: 0, c: 2 }, 'ArrowRight', 3, 4), { r: 0, c: 3 });
  // From a row label, right enters the first object type; up climbs to the header.
  assert.deepEqual(K.move({ r: 1, c: 0 }, 'ArrowRight', 3, 4), { r: 1, c: 1 });
  assert.deepEqual(K.move({ r: 1, c: 2 }, 'ArrowUp', 3, 4), { r: 0, c: 2 });
  assert.deepEqual(K.move({ r: 0, c: 1 }, 'ArrowUp', 3, 4), null);
  // Down from the header stays on a real column, never the corner.
  assert.deepEqual(K.move({ r: 0, c: 1 }, 'ArrowDown', 3, 4), { r: 1, c: 1 });
  assert.deepEqual(K.move({ r: 3, c: 1 }, 'ArrowDown', 3, 4), null);
  // Home/End span the first/last valid column of the current row.
  assert.deepEqual(K.move({ r: 2, c: 2 }, 'Home', 3, 4), { r: 2, c: 0 });
  assert.deepEqual(K.move({ r: 2, c: 0 }, 'End', 3, 4), { r: 2, c: 4 });
  assert.deepEqual(K.move({ r: 0, c: 2 }, 'Home', 3, 4), { r: 0, c: 1 });
  assert.deepEqual(K.move({ r: 0, c: 2 }, 'Tab', 3, 4), null);
});

test('remembered focus is clamped to the visible grid', () => {
  assert.deepEqual(K.clamp(5, 9, 2, 3), { r: 2, c: 3 });
  assert.deepEqual(K.clamp(0, 0, 2, 3), { r: 0, c: 1 });
  assert.deepEqual(K.clamp(-1, -1, 0, 3), { r: 0, c: 1 });
});

test('Enter/Space paint, Shift+Enter and Delete/Backspace hide', () => {
  assert.deepEqual(K.actionFor({ key: 'Enter' }), { type: 'paint' });
  assert.deepEqual(K.actionFor({ key: ' ' }), { type: 'paint' });
  assert.deepEqual(K.actionFor({ key: 'Enter', shiftKey: true }), { type: 'hide' });
  assert.deepEqual(K.actionFor({ key: 'Delete' }), { type: 'hide' });
  assert.deepEqual(K.actionFor({ key: 'Backspace' }), { type: 'hide' });
  assert.deepEqual(K.actionFor({ key: 'ArrowLeft' }), { type: 'move', key: 'ArrowLeft' });
  assert.equal(K.actionFor({ key: 'a' }), null);
});

test('status wording names the layer, object type and colour', () => {
  assert.equal(K.announce('cell', '5: F.Cu', 'Copper', '#ff0000'), 'Layer 5: F.Cu, Copper: painted #ff0000');
  assert.equal(K.announce('cell', '5: F.Cu', 'Copper', 'off'), 'Layer 5: F.Cu, Copper: hidden');
  assert.equal(K.announce('row', '5: F.Cu', '', '#00ff00'), 'Layer 5: F.Cu, all object types: painted #00ff00');
  assert.equal(K.announce('column', '', 'Copper', 'off'), 'All layers, Copper: hidden');
  assert.match(K.cellLabel('5: F.Cu', 'Copper', 12, '#ff0000'), /12 item\(s\), painted #ff0000/);
  assert.match(K.cellLabel('5: F.Cu', 'Copper', 0, null), /0 item\(s\), hidden/);
  assert.equal(K.rowLabel('5: F.Cu'), 'Layer 5: F.Cu, paint or hide all object types');
  assert.equal(K.columnLabel('Copper'), 'Copper, paint or hide on all layers');
});

test('grid markup wires roles, roving tabindex, key handler and focus ring', () => {
  assert.match(html, /<table id="dcGrid" role="grid" aria-label="[^"]+"/);
  assert.match(html, /<span id="dcMsg" aria-live="polite">/);
  assert.match(html, /<script src="dc-grid-keys\.js[^"]*"><\/script>\s*<script src="app-layers\.js/);
  assert.match(layers, /role="columnheader"[^>]*data-r="0" data-c="\$\{i \+ 1\}" tabindex="-1"/);
  assert.match(layers, /role="rowheader" data-r="\$\{r\}" data-c="0" tabindex="\$\{tab\(r, 0\)\}"/);
  assert.match(layers, /role="gridcell"[^>]*data-r="\$\{r\}" data-c="\$\{cc\}" tabindex="\$\{tab\(r, cc\)\}"/);
  assert.match(layers, /\$\('dcGrid'\)\.addEventListener\('keydown'/);
  assert.match(layers, /DCGridKeys\.move\(/);
  assert.match(layers, /dcMsg\(msg\)/);
  assert.match(css, /#dcGrid \[data-r\]:focus \{ outline: 2px solid #f0b429/);
});
