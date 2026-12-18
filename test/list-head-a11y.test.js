'use strict';
// Parts/nets list group headers (one per board variant) were click-only divs.
// Keyboard and screen-reader users could not collapse or expand a variant's
// rows. They are now real disclosure buttons with aria-expanded and an
// aria-controls target, and focus survives the re-render.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const WWW = path.join(__dirname, '..', 'www');
const L = require(path.join(WWW, 'list-head.js'));
const ui = fs.readFileSync(path.join(WWW, 'app-ui.js'), 'utf8');
const css = fs.readFileSync(path.join(WWW, 'assets', 'styles.css'), 'utf8');
const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');

const base = { id: 'comparison', cls: 'comparison', label: 'Comparison', layout: 'panel.gko', count: 7, unit: 'parts', unitOne: 'part' };

test('ids are stable and safe for aria-controls', () => {
  assert.equal(L.rowsId('primary'), 'listRows-primary');
  assert.equal(L.rowsId('a b/c'), 'listRows-a_b_c');
  assert.equal(L.headId('primary'), 'listHead-primary');
  // The header and its rows never share an id.
  assert.notEqual(L.rowsId('x'), L.headId('x'));
});

test('spoken label carries variant, file and row count', () => {
  assert.equal(L.headLabel(base), 'Comparison: panel.gko, 7 parts');
  assert.equal(L.headLabel({ ...base, count: 1 }), 'Comparison: panel.gko, 1 part');
  assert.equal(L.headLabel({ ...base, unit: 'nets', unitOne: 'net', count: 0 }), 'Comparison: panel.gko, 0 nets');
  assert.equal(L.headLabel({ ...base, count: null }), 'Comparison: panel.gko');
  // State is aria-expanded's job; the name must not repeat "collapsed".
  const h = L.head({ ...base, collapsed: true });
  assert.doesNotMatch(h.match(/aria-label="([^"]*)"/)[1], /collaps|expand|click/i);
});

test('header is a button with expanded state and a controls target', () => {
  const open = L.head({ ...base, collapsed: false, active: true });
  assert.match(open, /^<button type="button" class="listHead comparison active"/);
  assert.match(open, /id="listHead-comparison"/);
  assert.match(open, /data-toggle="comparison"/);
  assert.match(open, /aria-expanded="true"/);
  assert.match(open, /aria-controls="listRows-comparison"/);
  assert.match(open, /aria-label="Comparison: panel\.gko, 7 parts"/);
  assert.match(open, /title="Comparison: panel\.gko - click to collapse"/);
  assert.match(open, /aria-hidden="true">▾</);

  const shut = L.head({ ...base, collapsed: true });
  assert.match(shut, /aria-expanded="false"/);
  assert.match(shut, /title="Comparison: panel\.gko - click to expand"/);
  assert.match(shut, /▸</);
});

test('header markup escapes labels and layout names', () => {
  const h = L.head({ ...base, label: 'A & B', layout: 'x"><script>' });
  assert.doesNotMatch(h, /<script>/);
  assert.match(h, /A &amp; B: x&quot;&gt;&lt;script&gt;/);
});

test('rows wrapper is the aria-controls target and hides when collapsed', () => {
  const o = { ...base, collapsed: false };
  const open = L.rows(o, '<div class="row">r</div>', false);
  assert.match(open, /^<div class="listRows" id="listRows-comparison" role="group" aria-label="Comparison: panel\.gko, 7 parts">/);
  assert.match(open, /<div class="row">r<\/div><\/div>$/);
  assert.doesNotMatch(open, / hidden/);

  const shut = L.rows({ ...base, collapsed: true }, '', true);
  assert.match(shut, /id="listRows-comparison"/);
  assert.match(shut, / hidden>/);
});

test('the list builds headers via ListHead and keeps aria-controls valid', () => {
  assert.match(ui, /h \+= ListHead\.head\(o\);/);
  assert.match(ui, /ListHead\.rows\(o, !collapsed &&/);
  // Both the header and the rows wrapper are emitted for every variant, so
  // aria-controls never points at a missing element.
  assert.match(ui, /ListHead\.rows\(o, !collapsed && \(rows \|\| '<i class="listEmpty">No matches\.<\/i>'\), collapsed\)/);
  assert.doesNotMatch(ui, /<div class="listHead /);
});

test('focus returns to the header after the list re-renders', () => {
  assert.match(ui, /renderList\(\);\s*\n\s*const again = document\.getElementById\(ListHead\.headId\(id\)\);/);
  assert.match(ui, /if \(again\) again\.focus\(\);/);
});

test('styles reset the button and show a keyboard focus ring', () => {
  assert.match(css, /button\.listHead \{ width: 100%; border: 0; border-left: 3px solid #9cdcfe; font: inherit; font-weight: 600; text-align: left; color: #9cdcfe; \}/);
  assert.match(css, /button\.listHead\.comparison \{ border-left-color: #74e9ff; color: #74e9ff; \}/);
  assert.match(css, /\.listHead:focus-visible \{ outline: 2px solid #f0b429; outline-offset: -2px; \}/);
  assert.match(html, /<script src="list-head\.js\?v=[^"]+"><\/script>\s*(?:<script src="session-status\.js\?v=[^"]+"><\/script>\s*)?<script src="app-ui\.js/);
});
