'use strict';
// Board shortcut guard (www/board-keys.js): keys typed in a field or while a
// dialog covers the board never reach the 2D/3D board shortcuts behind it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const WWW = path.join(ROOT, 'www');
const K = require(path.join(WWW, 'board-keys.js'));
const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
const ui = fs.readFileSync(path.join(WWW, 'app-ui.js'), 'utf8');
const b3d = fs.readFileSync(path.join(WWW, 'board3d.js'), 'utf8');

// Minimal element stub: `matches` lists the selectors that match the node (or an ancestor).
function el(...selectors) {
  const node = { ownerDocument: null };
  node.closest = sel => (sel.split(',').some(s => selectors.includes(s.trim())) ? node : null);
  return node;
}
function docWith(dialog) {
  return { querySelector: sel => (dialog && sel.split(',').some(s => s.trim() === dialog) ? {} : null) };
}

test('typing fields keep their keys', () => {
  for (const sel of ['input:not([type=checkbox])', 'select', 'textarea', '[contenteditable=""]', '[contenteditable="true"]']) {
    assert.equal(K.blocked(el(sel), docWith(null)), true, sel);
  }
});

test('a checkbox is a toggle, not a text field', () => {
  assert.equal(K.blocked(el(), docWith(null)), false);
});

test('keys in a dialog or floating window belong to that dialog', () => {
  for (const sel of ['dialog[open]', '#dlgColors:not([hidden])', '#dlgPanel:not([hidden])']) {
    assert.equal(K.blocked(el(sel), docWith(null)), true, sel);
  }
});

test('an open dialog blocks the board even when focus escaped to the page', () => {
  for (const sel of ['dialog[open]:not(.st-docked)', '#dlgColors:not([hidden])', '#dlgPanel:not([hidden])']) {
    assert.equal(K.blocked(el(), docWith(sel)), true, sel);
  }
  // a closed dialog does not block the canvas
  assert.equal(K.blocked(el(), docWith(null)), false);
});

test('RF Studio docked beside the board keeps its own keys but not the board\'s', () => {
  // keys typed inside the docked studio stay there
  assert.equal(K.blocked(el('dialog[open]'), docWith(null)), true);
  // only the docked studio is open (it matches no cover selector) and focus
  // is on the board: board keys still work
  assert.equal(K.blocked(el(), docWith('#simStudio.st-docked')), false);
  const src = fs.readFileSync(path.join(WWW, 'board-keys.js'), 'utf8');
  assert.match(src, /dialog\[open\]:not\(\.st-docked\)/, 'the cover check skips the docked studio');
});

test('both the 2D and 3D key handlers use the shared guard', () => {
  assert.match(ui, /window\.addEventListener\('keydown', e => \{\s+if \(window\.BoardKeys && BoardKeys\.blocked\(e\.target, document\)\) return;/);
  assert.match(b3d, /addEventListener\('keydown', e => \{\s+if \(!active \|\| \(window\.BoardKeys && BoardKeys\.blocked\(e\.target, document\)\) \|\| e\.ctrlKey \|\| e\.metaKey \|\| e\.altKey\) return;/);
  const at = html.indexOf('board-keys.js?v=');
  assert.ok(at > 0 && at < html.indexOf('app-ui.js?v='), 'board-keys.js loads before app-ui.js');
});
