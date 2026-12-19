'use strict';
// Focus management for the floating dialogs (Display Colors, Panel settings):
// opening moves focus inside, Tab cycles within the dialog, Escape closes it
// from any field, and closing restores the opener.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const WWW = path.join(__dirname, '..', 'www');
const DF = require(path.join(WWW, 'dialog-focus.js'));
const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
const layers = fs.readFileSync(path.join(WWW, 'app-layers.js'), 'utf8');
const panel = fs.readFileSync(path.join(WWW, 'app-panel.js'), 'utf8');
const css = fs.readFileSync(path.join(WWW, 'assets', 'styles.css'), 'utf8');

test('Tab and Shift+Tab wrap around the dialog focus stops', () => {
  assert.equal(DF.wrapTab(3, 0, false), 1);
  assert.equal(DF.wrapTab(3, 2, false), 0);
  assert.equal(DF.wrapTab(3, 0, true), 2);
  assert.equal(DF.wrapTab(3, 1, true), 0);
});

test('Tab from the dialog container goes to the first or last stop', () => {
  assert.equal(DF.wrapTab(4, -1, false), 0);
  assert.equal(DF.wrapTab(4, -1, true), 3);
  assert.equal(DF.wrapTab(1, 0, false), 0);
  assert.equal(DF.wrapTab(1, 0, true), 0);
});

test('a dialog with no focusable controls has no tab target', () => {
  assert.equal(DF.wrapTab(0, 0, false), null);
  assert.equal(DF.wrapTab(0, -1, true), null);
});

test('dialog-focus.js loads before the scripts that bind the dialogs', () => {
  const focusAt = html.indexOf('dialog-focus.js');
  assert.ok(focusAt > 0, 'dialog-focus.js script tag exists');
  assert.ok(focusAt < html.indexOf('app-layers.js'), 'loaded before app-layers.js');
  assert.ok(focusAt < html.indexOf('app-panel.js'), 'loaded before app-panel.js');
});

test('panel settings is a focusable dialog container; colors is a native modal dialog', () => {
  assert.match(html, /<dialog id="dlgColors" class="fl-dlg" aria-labelledby="dcHeading">/);
  assert.match(html, /<div id="dlgPanel" hidden role="dialog" aria-labelledby="dpHeading" tabindex="-1">/);
  assert.match(css, /#dlgColors:focus, #dlgPanel:focus \{ outline: none; \}/);
});

test('the panel dialog uses the shared focus manager; colors opens modal', () => {
  assert.match(layers, /\$\('dlgColors'\)\.showModal\(\)/);
  assert.doesNotMatch(layers, /DialogFocus\.bind\(\$\('dlgColors'\)/);
  assert.match(panel, /DialogFocus\.bind\(\$\('dlgPanel'\), \{ trigger: \$\('pnAdvanced'\) \}\);/);
});
