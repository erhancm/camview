'use strict';
// The export window's layer list and output list were mouse-only: a layer could
// be dragged onto an output, and a link could be clicked away, but neither the
// rows nor the links had a focus or a key. They are buttons with a roving tab
// stop now, and Enter runs the same pick / link rule a click does.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const WWW = path.join(__dirname, '..', 'www');
const E = require(path.join(WWW, 'exp-rows.js'));
const exp = fs.readFileSync(path.join(WWW, 'app-export.js'), 'utf8');
const css = fs.readFileSync(path.join(WWW, 'assets', 'styles.css'), 'utf8');
const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');

test('a row is identified by its layer or its output file', () => {
  assert.equal(E.key({ in: 'L2' }), 'in:L2');
  assert.equal(E.key({ id: 'out-a1' }), 'out:out-a1');
  assert.equal(E.key({}), '');
  assert.equal(E.key(null), '');
  // A layer named like an output id keeps its own prefix.
  assert.notEqual(E.key({ in: 'x' }), E.key({ id: 'x' }));
});

test('a layer and an output link only when the other side is picked', () => {
  assert.deepEqual(E.linkFor({ t: 'out', id: 'o1' }, 'in', 'L2'), ['L2', 'o1']);
  assert.deepEqual(E.linkFor({ t: 'in', id: 'L2' }, 'out', 'o1'), ['L2', 'o1']);
  assert.equal(E.linkFor(null, 'in', 'L2'), null);
  assert.equal(E.linkFor({ t: 'in', id: 'L2' }, 'in', 'L3'), null);  // two layers do not link
  assert.equal(E.linkFor({ t: 'out', id: 'o1' }, 'out', 'o2'), null); // two files do not link
});

test('picking a row again puts it back down', () => {
  assert.deepEqual(E.nextPending(null, 'in', 'L2'), { t: 'in', id: 'L2' });
  assert.deepEqual(E.nextPending({ t: 'in', id: 'L3' }, 'in', 'L2'), { t: 'in', id: 'L2' });
  assert.equal(E.nextPending({ t: 'in', id: 'L2' }, 'in', 'L2'), null);
  assert.deepEqual(E.nextPending({ t: 'out', id: 'o1' }, 'in', 'L2'), { t: 'in', id: 'L2' });
});

test('the rows say what they are and what Enter does', () => {
  assert.equal(E.inLabel('Top copper', true), 'Top copper. Enter picks this layer; then pick an output file to link it.');
  assert.match(E.inLabel('Note', false), /^Note \(not exported\)\. Enter picks/);
  assert.equal(E.outLabel('gerber_top.gbr', 1, false), 'gerber_top.gbr: 1 layer linked. Enter links the picked layer, or shows this file on its own.');
  assert.equal(E.outLabel('gerber_top.gbr', 3, true), 'gerber_top.gbr (shown on its own): 3 layers linked. Enter links the picked layer, or shows this file on its own.');
  assert.equal(E.wireLabel('Top copper', 'gerber_top.gbr'), 'Remove the link from Top copper to gerber_top.gbr');
});

test('the list keys come from the shared list model', () => {
  assert.equal(E.stop(['in:a', 'in:b'], 'in:b'), 1);
  assert.equal(E.stop(['in:a', 'in:b'], 'in:gone'), 0);
  assert.equal(E.stop([], 'in:a'), -1);
  assert.equal(E.activates('Enter'), true);
  assert.equal(E.activates(' '), true);
  assert.equal(E.activates('a'), false);
  assert.equal(E.step('ArrowDown', 0, 3, 8), 1);
  assert.equal(E.step('End', 0, 3, 8), 2);
  assert.equal(E.step('Tab', 0, 3, 8), -1);
});

test('layer rows and output names are buttons with one tab stop each', () => {
  assert.match(exp, /const inStop = ExpRows\.stop\(d\.rows\.map\(r => ExpRows\.key\(\{ in: r\.id \}\)\), expStop\.in\);/);
  assert.match(exp, /const outStop = ExpRows\.stop\(O\.map\(o => ExpRows\.key\(\{ id: o\.id \}\)\), expStop\.out\);/);
  assert.match(exp, /class="expIn[^`]*?role="button" tabindex="\$\{ri === inStop \? 0 : -1\}" aria-label="\$\{escHtml\(ExpRows\.inLabel\(name, on\)\)\}"/);
  assert.match(exp, /class="lbl" role="button" tabindex="\$\{oi === outStop \? 0 : -1\}" aria-label="\$\{escHtml\(ExpRows\.outLabel\(o\.label, o\.ins\.length, o\.id === expSolo\)\)\}"/);
});

test('a link is a button too, so it can be removed without a mouse', () => {
  assert.match(exp, /role="button" tabindex="0" aria-label="\$\{escHtml\(ExpRows\.wireLabel\(nameIn\.get\(i\) \|\| i, nameOut\.get\(o\) \|\| o\)\)\}"/);
  assert.match(html, /<svg id="expWires" role="group" aria-label="Links between layers and output files">/);
  assert.doesNotMatch(html, /expWires" aria-hidden/);
  assert.match(exp, /box\.addEventListener\('keydown'/);
  assert.match(exp, /if \(wireG\) \{ if \(ExpRows\.activates\(e\.key\)\) \{ e\.preventDefault\(\); expUnlink\(/);
});

test('click and Enter run the same pick and link helpers', () => {
  assert.match(exp, /function expPickInput\(id\) \{\s*\n\s*const link = ExpRows\.linkFor\(expPending, 'in', id\);/);
  assert.match(exp, /function expPickOutput\(id\) \{\s*\n\s*const link = ExpRows\.linkFor\(expPending, 'out', id\);/);
  assert.match(exp, /if \(w\.t === 'in'\) \{ expPickInput\(w\.id\); return; \}/);
  assert.match(exp, /expPickOutput\(id\);\s*\n\s*\}\);/);
  // Typing in a name field is not row navigation.
  assert.match(exp, /if \(\(!inEl && !outEl\) \|\| e\.target\.closest\('input, select, textarea, button'\)\) return;/);
});

test('the focus stays on its row across a re-render', () => {
  assert.match(exp, /const keepFocus = expFocusKey\(\);/);
  assert.match(exp, /expFocusRow\(keepFocus\); \/\/ rows are rebuilt/);
  assert.match(exp, /box\.addEventListener\('focusin'/);
  assert.match(exp, /if \(r\) expStop\.in = ExpRows\.key\(r\.dataset\);/);
  assert.match(exp, /if \(o && e\.target\.classList\.contains\('lbl'\)\) expStop\.out = ExpRows\.key\(o\.dataset\);/);
  // Wires are redrawn often (hover, resize); the focused one is focused again.
  assert.match(exp, /const keepW = fw \? fw\.dataset\.in \+ '\\u0001' \+ fw\.dataset\.out : '';/);
});

test('rows and links show a gold focus ring', () => {
  assert.match(css, /#expRows \.expIn:focus-visible, #expRows \.expOut > \.lbl:focus-visible \{ outline: 2px solid #f0b429; outline-offset: -2px; background: #37373d; \}/);
  assert.match(css, /#expWires \.wire:focus-visible \.ln \{ stroke: #f0b429 !important; stroke-width: 3; opacity: 1; \}/);
});

test('the helper loads before the export window code', () => {
  const at = html.indexOf('exp-rows.js'), expAt = html.indexOf('app-export.js');
  assert.ok(at > 0 && at < expAt, 'exp-rows.js loads before app-export.js');
  assert.ok(html.indexOf('list-rows.js') < at, 'list-rows.js loads before exp-rows.js');
  assert.match(html, /<script src="exp-rows\.js\?v=20261216er1"><\/script>/);
  assert.match(html, /<script src="app-export\.js\?v=20261216er1"><\/script>/);
});
