'use strict';
// The two dialog close controls (display colors and panel settings) used to be
// <span> elements that only reacted to the mouse. They are now real <button>s,
// so Enter/Space activate them, they take focus, and they announce as buttons.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const WWW = path.join(__dirname, '..', 'www');
const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(WWW, 'assets', 'styles.css'), 'utf8');

test('display-colors close control is a real button', () => {
  assert.match(html, /<button type="button" id="dcClose"[^>]*aria-label="Close"/);
});

test('panel-settings close control is a real button', () => {
  assert.match(html, /<button type="button" id="dpClose"[^>]*aria-label="Close"/);
});

test('close buttons keep the gold focus ring styling hook', () => {
  assert.match(css, /\.fl-dlg :focus-visible \{ outline: 2px solid #f0b429/);
  assert.match(css, /#dlgPanel \.dt button/);
});
