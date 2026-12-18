'use strict';
// The fabrication-drawing PDF used to be one 695-line script. The PDF writer,
// the sheet/drawing primitives and the sheet composition are now separate
// modules; the drawing must stay byte-compatible with the old output.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const WWW = path.join(__dirname, '..', 'www');
const read = f => fs.readFileSync(path.join(WWW, f), 'utf8');
const W = require('../www/panel-pdf-writer.js');
const D = require('../www/panel-pdf-draw.js');
const Pdf = require('../www/panel-pdf.js');

test('panel PDF modules stay small and focused', () => {
  for (const f of ['panel-pdf-writer.js', 'panel-pdf-draw.js', 'panel-pdf.js']) {
    const lines = read(f).split('\n').length;
    assert.ok(lines < 450, `${f} is ${lines} lines`);
  }
  assert.ok(!/function drawPanel\(|function writePdf\(|class Page/.test(read('panel-pdf.js')), 'main module composes sheets only');
});

test('panel PDF modules expose their entry points', () => {
  for (const k of ['Page', 'writePdf', 'widthOf']) assert.equal(typeof W[k], 'function', 'writer.' + k);
  for (const k of ['frame', 'titleBlock', 'drawPanel', 'table', 'wrap']) assert.equal(typeof D[k], 'function', 'draw.' + k);
  assert.equal(typeof Pdf.fabDrawing, 'function');
  assert.equal(Pdf.widthOf, W.widthOf);
  assert.equal(Pdf.Page, W.Page);
});

test('PDF scripts load in order before the export writers', () => {
  const html = read('index.html');
  const order = ['panel-pdf-writer.js', 'panel-pdf-draw.js', 'panel-pdf.js', 'panel-export-odb.js', 'panel-export.js'];
  let last = -1;
  for (const f of order) {
    const at = html.indexOf('<script src="' + f);
    assert.ok(at > 0, `${f} is loaded`);
    assert.ok(at > last, `${f} is loaded after the previous module`);
    last = at;
  }
});
