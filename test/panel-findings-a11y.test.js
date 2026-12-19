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

test('the Show button names what it does and the finding, cut short', () => {
  assert.equal(P.label({ text: 'Overlap', bb: [0, 0, 1, 1] }), 'Show on the panel: Overlap');
  assert.equal(P.label(null), 'Show on the panel: finding');
  const long = P.label({ text: 'word '.repeat(40) });
  assert.ok(long.length < 110 && long.endsWith('…'));
});

test('a finding with a place gets a real Show button; rows sort errors first', () => {
  assert.match(panel, /<button type="button" class="fnd-go" data-f="\$\{i\}" aria-label="\$\{escHtml\(PanelFindings\.label\(f\)\)\}"/);
  assert.doesNotMatch(panel, /role="button" tabindex="0"/);
  assert.match(panel, /function findingsSorted/);
});

test('the helper loads before the panel code and rows have their styles', () => {
  const at = html.indexOf('panel-findings.js?v=');
  assert.ok(at > 0 && at < html.indexOf('<script src="app-panel.js'));
  assert.match(css, /#pnFindings li\.fnd/);
  assert.match(css, /\.fnd-go/);
});
