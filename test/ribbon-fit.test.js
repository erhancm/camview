'use strict';
// With a design open, the contextual 3D View and Panel ribbons have more command
// groups than a desktop window fits: their last groups (Save / Close) were cut
// off behind a horizontal scroll, and tab names wrapped onto two lines. The
// panel now wraps to rows when its groups do not fit, and tabs stay single-line
// and scroll within their row.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const WWW = path.join(__dirname, '..', 'www');
const css = fs.readFileSync(path.join(WWW, 'assets', 'ribbon.css'), 'utf8');
const js = fs.readFileSync(path.join(WWW, 'app-ribbon.js'), 'utf8');

test('tab labels stay on one line and the tab list can scroll', () => {
  const tab = css.match(/\.rb-tab\s*\{[^}]*\}/)[0];
  assert.match(tab, /white-space:\s*nowrap/);
  assert.match(tab, /flex:\s*none/);
  const list = css.match(/\.rb-tablist\s*\{[^}]*\}/)[0];
  assert.match(list, /min-width:\s*0/);
  assert.match(list, /overflow-x:\s*auto/);
  // The 1180px row gives the tabs room by hiding the brand text and widening less.
  assert.match(css, /@media \(max-width: 1180px\)[^\n]*\.rb-brand \{ font-size: 0/);
});

test('a desktop panel that does not fit wraps instead of clipping commands', () => {
  const wrap = css.match(/#ribbon\.rb-wrap \.rb-panel\.on\s*\{[^}]*\}/);
  assert.ok(wrap, 'rb-wrap panel rule exists');
  assert.match(wrap[0], /flex-wrap:\s*wrap/);
  assert.match(wrap[0], /height:\s*auto/);
  assert.match(css, /#ribbon\.rb-wrap \.rb-body\s*\{\s*height:\s*auto/);
  assert.match(css, /#ribbon\.rb-wrap \.rb-panel\.on \.rb-items\s*\{\s*flex-wrap:\s*wrap/);
});

test('ribbonFit measures the active panel on tab change, resize and mode change', () => {
  assert.match(js, /function ribbonFit\(\)/);
  assert.match(js, /ribbon\.classList\.toggle\('rb-wrap', need\)/);
  assert.match(js, /function ribbonSelectTab[\s\S]*?ribbonFit\(\);\s*\}/);
  assert.match(js, /window\.addEventListener\('resize', \(\) => ribbonFit\(\)\)/);
  assert.match(js, /new ResizeObserver\(\(\) => \{\s*ribbonFit\(\);/);
  assert.match(js, /rbMode = now;\s*ribbonFit\(\);/);
});

test('selecting a tab scrolls it into view inside the tab row', () => {
  assert.match(js, /function ribbonSelectTab[\s\S]*?\.rb-tablist[\s\S]*?list\.scrollLeft/);
});
