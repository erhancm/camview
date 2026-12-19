'use strict';
// RF calculator card wiring module: exports the card helpers, loads before the
// studio and leaves the studio with thin delegation wrappers only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../www/sim-calc-cards.js');

const WWW = path.join(__dirname, '..', 'www');
const read = f => fs.readFileSync(path.join(WWW, f), 'utf8');

test('module exports create and the validated calculator field ids', () => {
  assert.equal(typeof C.create, 'function');
  assert.ok(Array.isArray(C.CALC_FIELD_IDS));
  assert.ok(C.CALC_FIELD_IDS.includes('stCalcVswr'));
  assert.ok(C.CALC_FIELD_IDS.includes('stCalcFieldGw'));
});

test('studio delegates card wiring instead of keeping its own copies', () => {
  const studio = read('app-sim-studio.js');
  const cards = read('sim-calc-cards.js');
  for (const call of ['stCards.notices.render()', 'stCards.vars.rowNode(r)', 'stCards.vars.state()',
    'stCards.groups.show(id, persist)', 'stCards.hist.recall(index)', 'stCards.hist.restoreVars(fields)']) {
    assert.ok(studio.includes(call), 'studio delegates ' + call);
  }
  for (const gone of ['function stCalcVarRowNode(r) {', 'const ST_CALC_FIELD_IDS', 'let stCalcHistory',
    'RfCalcHistory.createHistory', 'RfCalcGroups.groupForKind']) {
    if (gone.startsWith('function stCalcVarRowNode')) continue; // thin wrapper keeps the name
    assert.ok(!studio.includes(gone), 'studio no longer owns ' + gone);
  }
  assert.match(cards, /root\.SimCalcCards = factory\(\)/);
  assert.match(cards, /function create\(env\)/);
});

test('index.html loads the card module after sim-notices and before the studio', () => {
  const html = read('index.html');
  const cardsAt = html.indexOf('<script src="sim-calc-cards.js');
  const noticesAt = html.indexOf('<script src="sim-notices.js');
  const appAt = html.indexOf('<script src="app-sim-studio.js');
  assert.ok(cardsAt > noticesAt && cardsAt < appAt, 'script order notices → cards → studio');
  assert.match(html, /<script src="sim-calc-cards\.js\?v=20261219dk2"><\/script>/);
});
