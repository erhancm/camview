'use strict';
// Accessible names and arrow navigation for the colour dialog's swatches.
// Before: palette and "Other" swatches were plain divs with only onclick —
// no role, no tab stop, no name. Now they are named buttons.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const WWW = path.join(__dirname, '..', 'www');
const S = require(path.join(WWW, 'swatch-a11y.js'));
const layers = fs.readFileSync(path.join(WWW, 'app-layers.js'), 'utf8');
const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(WWW, 'assets', 'styles.css'), 'utf8');

test('palette swatches are named by colour name and hex', () => {
  assert.equal(S.paletteLabel('off'), 'Hidden, no colour');
  assert.equal(S.paletteLabel('#ff0000'), 'Colour Red, #ff0000');
  assert.equal(S.paletteLabel('#FF0000'), 'Colour Red, #ff0000');
  assert.equal(S.paletteLabel('#123456'), 'Colour #123456');
  assert.equal(S.paletteLabel(''), 'Colour, not set');
  assert.equal(S.colourName('#000080'), 'Navy');
  assert.equal(S.colourName('#abcdef'), null);
});

test('"Other" swatches say what they paint and the current colour', () => {
  assert.equal(S.otherLabel('Background', '#ffffff'), 'Background colour, currently #ffffff');
  assert.equal(S.otherLabel('Selection', '#00FF00'), 'Selection colour, currently #00ff00');
  assert.equal(S.otherLabel('BOARD', null), 'BOARD colour, currently not set');
  assert.equal(S.otherTitle('BOARD'), 'Apply the selected colour to BOARD');
});

test('arrow navigation walks the 17-column palette without wrapping', () => {
  const n = 33, cols = 17;
  assert.equal(S.nextPalIndex(0, 'ArrowRight', n, cols), 1);
  assert.equal(S.nextPalIndex(0, 'ArrowLeft', n, cols), null);
  assert.equal(S.nextPalIndex(n - 1, 'ArrowRight', n, cols), null);
  assert.equal(S.nextPalIndex(3, 'ArrowDown', n, cols), 20);
  assert.equal(S.nextPalIndex(20, 'ArrowUp', n, cols), 3);
  assert.equal(S.nextPalIndex(30, 'ArrowDown', n, cols), n - 1);
  assert.equal(S.nextPalIndex(5, 'Home', n, cols), 0);
  assert.equal(S.nextPalIndex(5, 'End', n, cols), n - 1);
  assert.equal(S.nextPalIndex(5, 'Enter', n, cols), null);
  assert.equal(S.nextPalIndex(0, 'Home', n, cols), null);
  assert.equal(S.nextPalIndex(-1, 'ArrowRight', n, cols), null);
});

test('app-layers builds real named buttons for both swatch groups', () => {
  assert.match(layers, /SwatchA11y\.paletteLabel\(c\)/);
  assert.match(layers, /setAttribute\('aria-pressed', c === palSel \? 'true' : 'false'\)/);
  assert.match(layers, /SwatchA11y\.otherLabel\(label, c\)/);
  assert.match(layers, /SwatchA11y\.otherTitle\(label\)/);
  assert.match(layers, /\$\('pal'\)\.addEventListener\('keydown'/);
  assert.match(layers, /SwatchA11y\.nextPalIndex\(i, e\.key, kids\.length, 17\)/);
  // No click-only div swatches left in either builder.
  assert.doesNotMatch(layers, /className = 'sw ' \+ cls/);
  assert.doesNotMatch(layers, /createElement\('div'\);\s*sw\.className = 'sw'/);
});

test('swatch helper loads before the layers script and focus ring is styled', () => {
  const iHelper = html.indexOf('swatch-a11y.js');
  const iLayers = html.indexOf('app-layers.js');
  assert.ok(iHelper > 0, 'swatch-a11y.js is loaded by index.html');
  assert.ok(iHelper < iLayers, 'swatch-a11y.js loads before app-layers.js');
  assert.match(css, /#pal \.sw:focus-visible, #dcOther \.sw:focus-visible \{ outline: 2px solid #f0b429/);
});
