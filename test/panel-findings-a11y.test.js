'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const WWW = path.join(__dirname, '..', 'www');
const P = require(path.join(WWW, 'panel-findings.js'));
const panel = fs.readFileSync(path.join(WWW, 'app-panel.js'), 'utf8');
const css = fs.readFileSync(path.join(WWW, 'assets', 'styles.css'), 'utf8');
const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');

test('a spot finding is announced as activatable', () => {
  assert.equal(P.label({ text: 'Overlap', bb: [0, 0, 1, 1] }), 'Overlap. Enter shows where on the panel.');
  assert.equal(P.label({ text: 'Overlap' }), 'Overlap');
  assert.equal(P.label(null), 'finding');
});

test('Enter and Space activate a finding, other keys do not', () => {
  assert.equal(P.activates('Enter'), true);
  assert.equal(P.activates(' '), true);
  assert.equal(P.activates('Spacebar'), true);
  assert.equal(P.activates('ArrowDown'), false);
  assert.equal(P.activates('a'), false);
});

test('spot findings are focusable buttons in the markup', () => {
  assert.match(panel, /role="button" tabindex="0" aria-label="\$\{escHtml\(PanelFindings\.label\(f\)\)\}"/);
  assert.match(panel, /PanelFindings\.activates\(e\.key\)/);
  assert.match(panel, /panelFindingKey/);
});

test('the helper loads before the panel code and spot findings get a focus ring', () => {
  const at = html.indexOf('panel-findings.js?v=20261216pf1');
  assert.ok(at > 0 && at < html.indexOf('app-panel.js?v=20261217mb3'));
  assert.match(css, /#pnFindings li\.spot:focus-visible/);
});