'use strict';
// Structural checks over the downloaded real-project corpus.
// Skipped when .testdata/ has not been fetched: ./test/fetch-corpus.sh
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const G = require('../www/gerber.js');

const root = path.join(__dirname, '..', '.testdata');
const exts = new Set(['.gbr', '.gbx', '.gtl', '.gbl', '.gts', '.gbs', '.gto', '.gbo', '.gtp', '.gbp', '.gko', '.gm1', '.gm2', '.cmp', '.sol', '.plc', '.pls', '.stc', '.sts', '.drd', '.drl', '.xln', '.exc', '.nc', '.gbrjob', '.cnc']);
function entries(dir) {
  return fs.readdirSync(dir)
    .filter(f => exts.has(path.extname(f).toLowerCase()))
    .map(f => ({ name: f, text: fs.readFileSync(path.join(dir, f), 'latin1') }))
    .filter(e => e.text.length > 40 && !/^404: Not Found/.test(e.text));
}
const have = name => fs.existsSync(path.join(root, name));

test('real corpus: Arduino Uno (Eagle X1 + Excellon)', { skip: !have('arduino-uno') }, () => {
  const M = G.buildDesign(entries(path.join(root, 'arduino-uno')));
  assert.equal(M.maxLayer, 2);
  assert.equal(M.layers[1].side, 'top');
  assert.equal(M.layers[2].side, 'bottom');
  assert.ok(M.items.length > 15000, `items ${M.items.length}`);
  assert.ok(M.items.some(it => it.L === 'BOARD'));
  assert.ok(M.items.some(it => it.L === 'DRILL'));
  assert.ok(M.bb.every(Number.isFinite));
  assert.equal(M.warnings.length, 0);
});

test('real corpus: Ucamco X2 example 1 (4 copper + Gerber drills)', { skip: !have('ucamco1') }, () => {
  const dir = path.join(root, 'ucamco1', 'pcb_fabrication_data_in_gerber_example_1');
  const M = G.buildDesign(entries(dir));
  assert.equal(M.maxLayer, 4);
  assert.ok(M.items.length > 9000, `items ${M.items.length}`);
  assert.ok(M.items.filter(it => it.L === 'DRILL').length > 500);
  assert.ok(M.layers[101]);
  assert.ok(M.warnings.every(w => /Clear .*aperture-macro/.test(w)));
});

test('real corpus: Ucamco X3 StickHub (job file + X3 attributes)', { skip: !have('ucamco3') }, () => {
  const M = G.buildDesign(entries(path.join(root, 'ucamco3')));
  assert.equal(M.maxLayer, 2);
  assert.ok(M.items.length > 12000, `items ${M.items.length}`);
  assert.ok(M.items.some(it => it.L === 'DRILL'));
  assert.ok(Object.values(M.layers).some(l => l.type === 'COMPONENT'));
  assert.ok(Object.values(M.layers).some(l => l.type === 'PASTE_MASK'));
});

test('real corpus: gerbv hellboard (4 copper, regions, Excellon)', { skip: !have('hellboard') }, () => {
  const M = G.buildDesign(entries(path.join(root, 'hellboard')));
  assert.equal(M.maxLayer, 4);
  assert.ok(M.items.length > 8000, `items ${M.items.length}`);
  assert.ok(Math.abs((M.bb[2] - M.bb[0]) - 101.6) < 0.5, `width ${M.bb[2] - M.bb[0]}`);
  assert.ok(M.items.some(it => it.L === 'DRILL'));
});

test('real corpus: Bus Pirate (Eagle X1, both silk sides)', { skip: !have('bus-pirate') }, () => {
  const M = G.buildDesign(entries(path.join(root, 'bus-pirate')));
  assert.equal(M.maxLayer, 2);
  assert.ok(M.items.length > 25000, `items ${M.items.length}`);
  assert.ok(Object.values(M.layers).filter(l => l.type === 'SILK_SCREEN').length === 2);
  assert.equal(M.warnings.length, 0);
});

test('real corpus: pcb-tools (Protel extensions + Excellon)', { skip: !have('pcb-tools') }, () => {
  const M = G.buildDesign(entries(path.join(root, 'pcb-tools')));
  assert.equal(M.maxLayer, 2);
  assert.ok(M.items.length > 8000, `items ${M.items.length}`);
  assert.ok(M.items.some(it => it.L === 'DRILL'));
  assert.ok(M.items.some(it => it.L === 'BOARD'));
});
