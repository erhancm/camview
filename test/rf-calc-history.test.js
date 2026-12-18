'use strict';
// RF calculator history: session-only recall store plus wiring checks in the
// studio card (history list, clear button, record/recall hooks, script order).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const H = require('../www/rf-calc-history.js');

const WWW = path.join(__dirname, '..', 'www');
const read = f => fs.readFileSync(path.join(WWW, f), 'utf8');

function entry(kind, fields, summary) {
  return { kind, fields, summary };
}

test('history records newest first, dedupes identical inputs and caps the list', () => {
  let clock = 1000;
  const h = H.createHistory({ limit: 3, now: () => ++clock });
  const a = h.add(entry('width', { stCalcZ: '50', stCalcLayer: '1' }, 'w 1.112 mm'));
  assert.equal(a.kind, 'width');
  assert.equal(a.label, 'Width for Z₀');
  assert.equal(h.count(), 1);
  h.add(entry('patch', { stCalcPatchF: '2.45', stCalcLayer: '1' }, 'W 3.2 mm'));
  h.add(entry('ms', { stCalcMsW: '1', stCalcMsF: '2.45', stCalcLayer: '1' }, 'Z₀ 50 Ω'));
  assert.deepEqual(h.list().map(e => e.kind), ['ms', 'patch', 'width']);
  h.add(entry('ifa', { stCalcIfaF: '2.45', stCalcLayer: '1' }, 'L 25 mm'));
  assert.deepEqual(h.list().map(e => e.kind), ['ifa', 'ms', 'patch'], 'oldest entry drops past the cap');
  // Re-running the patch recipe moves it to the top with the updated summary.
  h.add(entry('patch', { stCalcLayer: '1', stCalcPatchF: '2.45' }, 'W 3.18 mm'));
  assert.deepEqual(h.list().map(e => e.kind), ['patch', 'ifa', 'ms']);
  assert.equal(h.list()[0].summary, 'W 3.18 mm');
  assert.equal(h.count(), 3);
});

test('recall fields are copied, sanitized and isolated from the caller', () => {
  const h = H.createHistory({ now: () => 42 });
  const fields = { stCalcZ: '  50 ', stCalcLayer: 1 };
  const added = h.add(entry('width', fields, 'w  1.11\nmm'));
  assert.deepEqual(added.fields, { stCalcLayer: '1', stCalcZ: '50' });
  assert.equal(added.summary, 'w 1.11 mm');
  fields.stCalcZ = '99';
  added.fields.stCalcZ = '75';
  h.list()[0].fields.stCalcZ = '25';
  assert.equal(h.list()[0].fields.stCalcZ, '50', 'store is isolated from later mutations');
  h.add(entry('width', { stCalcZ: '50', stCalcLayer: '1' }, 'again'));
  assert.equal(h.count(), 1, 'same inputs collapse into one entry');
});

test('invalid entries are ignored and clear empties the session list', () => {
  const h = H.createHistory({ limit: 2 });
  assert.equal(h.add(null), null);
  assert.equal(h.add({ kind: '', summary: 'x' }), null);
  assert.equal(h.add({ kind: 'width', summary: '   ' }), null);
  assert.equal(h.count(), 0);
  h.add(entry('vswr', { stCalcVswr: '1.5' }, 'RL 13.98 dB'));
  h.add(entry('sweep', { stCalcLayer: '1' }, '10 targets'));
  h.clear();
  assert.equal(h.count(), 0);
  assert.deepEqual(h.list(), []);
  assert.equal(h.limit, 2);
  // Unknown kinds still recall with a readable label.
  h.add(entry('custom', { stCalcZ: '10' }, 'x'));
  assert.equal(h.list()[0].label, 'custom');
});

test('summary is capped and KINDS covers every calculator button', () => {
  const h = H.createHistory();
  const long = h.add(entry('ms', {}, 'x'.repeat(H.SUMMARY_MAX + 30)));
  assert.equal(long.summary.length, H.SUMMARY_MAX);
  assert.ok(long.summary.endsWith('…'));
  for (const k of ['vswr', 'width', 'lambda', 'patch', 'ifa', 'qwt', 'ms', 'embedded', 'sweep']) {
    assert.ok(H.KINDS[k], 'label for ' + k);
  }
  assert.equal(H.DEFAULT_LIMIT, 6);
});

test('studio card markup, module order, CSS and wiring are present', () => {
  const html = read('index.html');
  const studio = read('app-sim-studio.js');
  const cards = read('sim-calc-cards.js');
  const css = read('assets/sim-studio.css');
  const hist = html.indexOf('<script src="rf-calc-history.js');
  const steps = html.indexOf('<script src="rf-calc-steps.js');
  const app = html.indexOf('<script src="app-sim-studio.js');
  assert.ok(hist > 0 && hist > steps && app > hist, 'rf-calc-history.js loads after steps and before app-sim-studio.js');
  for (const id of ['stCalcHistCard', 'stCalcHistList', 'stCalcHistEmpty', 'stCalcHistCount', 'stCalcHistClear']) {
    assert.ok(studio.includes('id="' + id + '"'), 'history markup has ' + id);
  }
  for (const sel of ['.st-hist-head', '.st-hist-list', '.st-hist-item', '.st-hist-sum', '.st-hist-empty']) {
    assert.ok(css.includes(sel), 'history style ' + sel);
  }
  for (const k of ['vswr', 'width', 'lambda', 'patch', 'ifa', 'qwt', 'ms', 'embedded', 'sweep']) {
    assert.match(studio, new RegExp(`stCalcHistRecord\\('${k}'`), k + ' records to history');
    assert.match(studio, new RegExp(`^\\s*${k}: \\(\\) =>`, 'm'), k + ' has a recall action');
  }
  assert.match(cards, /RfCalcHistory\.createHistory|mod\.createHistory/);
  assert.match(studio, /\$\('stCalcHistClear'\)\.addEventListener\('click', stCalcHistClear\)/);
  assert.match(studio, /\$\('stCalcHistList'\)\.addEventListener\('click'/);
  assert.match(studio, /\$\('stCalcVswr'\)\.addEventListener\('change', \(\) => stUpdateCalc\(true\)\)/);
});
