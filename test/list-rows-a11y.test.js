'use strict';
// The parts/nets list rows were click-only divs: a keyboard user could focus
// the group headers (item 037) but never reach a part or net to select it.
// Rows now carry the button role and share one roving tab stop, arrow/Home/End
// move between them and Enter/Space run the focused row.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const WWW = path.join(__dirname, '..', 'www');
const R = require(path.join(WWW, 'list-rows.js'));
const ui = fs.readFileSync(path.join(WWW, 'app-ui.js'), 'utf8');
const css = fs.readFileSync(path.join(WWW, 'assets', 'styles.css'), 'utf8');
const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');

test('a row is identified by the part or net it stands for', () => {
  assert.equal(R.key({ part: 'U1' }), 'part:U1');
  assert.equal(R.key({ net: 'GND' }), 'net:GND');
  assert.equal(R.key({ nets: 'GND\u0001VCC' }), 'nets:GND\u0001VCC');
  assert.equal(R.key({}), '');
  assert.equal(R.key(null), '');
  // Part and net names can collide; the prefix keeps the keys apart.
  assert.notEqual(R.key({ part: 'A' }), R.key({ net: 'A' }));
});

test('the remembered row keeps the tab stop while it is listed', () => {
  const keys = ['part:R1', 'part:R2', 'part:R3'];
  assert.equal(R.stop(keys, 'part:R2'), 1);
  assert.equal(R.stop(keys, 'part:R9'), 0); // gone after a filter or a load
  assert.equal(R.stop(keys, ''), 0);        // first visit
  assert.equal(R.stop([], 'part:R1'), -1);
});

test('Enter and Space activate a row', () => {
  assert.equal(R.activates('Enter'), true);
  assert.equal(R.activates(' '), true);
  assert.equal(R.activates('Spacebar'), true);
  assert.equal(R.activates('a'), false);
  assert.equal(R.activates('Tab'), false);
});

test('arrows, Home/End and Page keys move, clamped at the ends', () => {
  assert.equal(R.step('ArrowDown', 0, 5, 8), 1);
  assert.equal(R.step('ArrowDown', 4, 5, 8), 4);
  assert.equal(R.step('ArrowUp', 2, 5, 8), 1);
  assert.equal(R.step('ArrowUp', 0, 5, 8), 0);
  assert.equal(R.step('Home', 3, 5, 8), 0);
  assert.equal(R.step('End', 1, 5, 8), 4);
  assert.equal(R.step('PageDown', 0, 20, 8), 8);
  assert.equal(R.step('PageDown', 15, 20, 8), 19);
  assert.equal(R.step('PageUp', 10, 20, 8), 2);
  assert.equal(R.step('PageUp', 1, 20, 8), 0);
});

test('keys that are not navigation are left to the browser', () => {
  assert.equal(R.step('Tab', 1, 5, 8), -1);
  assert.equal(R.step('a', 1, 5, 8), -1);
  assert.equal(R.step('Escape', 1, 5, 8), -1);
  assert.equal(R.step('ArrowDown', 0, 0, 8), -1);
  assert.equal(R.step('ArrowDown', -1, 5, 8), -1);
});

test('the list decorates rows as buttons with one tab stop', () => {
  assert.match(ui, /if \(on\) \{ r\.setAttribute\('role', 'button'\); r\.tabIndex = r === stopRow \? 0 : -1; \}/);
  assert.match(ui, /const stopAt = ListRows\.stop\(live\.map\(r => ListRows\.key\(r\.dataset\)\), listRowKey\);/);
  assert.match(ui, /const live = rows\.filter\(r => !r\.closest\('\[hidden\]'\) && ListRows\.key\(r\.dataset\)\);/);
  // Every row list (parts, nets, schematic check) goes through renderList.
  assert.match(ui, /const rows = decorateRows\(box\);/);
});

test('row focus and the tab stop survive a re-render', () => {
  assert.match(ui, /const focusedRow = box\.contains\(document\.activeElement\) \? document\.activeElement\.closest\('\.row'\) : null;/);
  assert.match(ui, /if \(focusedRow\) listRowKey = ListRows\.key\(focusedRow\.dataset\);/);
  assert.match(ui, /if \(again\) again\.focus\(\);/);
});

test('Enter/Space run the row and arrows move focus inside the list', () => {
  assert.match(ui, /if \(ListRows\.activates\(e\.key\)\) \{ e\.preventDefault\(\); row\.click\(\); return; \}/);
  assert.match(ui, /const n = ListRows\.step\(e\.key, rows\.indexOf\(row\), rows\.length, 8\);/);
  assert.match(ui, /e\.preventDefault\(\); rows\[n\]\.focus\(\);/);
  // Moving focus updates the single tab stop.
  assert.match(ui, /\$\('list'\)\.addEventListener\('focusin', e => \{/);
  assert.match(ui, /for \(const r of listRows\(\)\) r\.tabIndex = r === row \? 0 : -1;/);
});

test('rows keep their click handler and show a keyboard focus ring', () => {
  assert.match(ui, /const a = e\.target\.closest\('\[data-net\],\[data-part\],\[data-nets\]'\);/);
  assert.match(css, /\.row:focus-visible \{ outline: 2px solid #f0b429; outline-offset: -2px; background: #37373d; \}/);
  // The helper must load before the list code that calls it.
  const at = html.indexOf('list-rows.js'), uiAt = html.indexOf('app-ui.js');
  assert.ok(at > 0 && at < uiAt, 'list-rows.js loads before app-ui.js');
});

test('rows inside a collapsed group are skipped by the tab stop and the arrows', () => {
  assert.match(ui, /const stopRow = stopAt < 0 \? null : live\[stopAt\];/);
  // a row that selects nothing keeps its plain-text markup
  assert.match(ui, /else \{ r\.removeAttribute\('role'\); r\.removeAttribute\('tabindex'\); \}/);
  assert.match(ui, /const listRows = \(\) => \[\.\.\.\$\('list'\)\.querySelectorAll\('\.row'\)\]\.filter\(r => !r\.closest\('\[hidden\]'\)\);/);
  assert.match(ui, /const rows = listRows\(\);/);
});
