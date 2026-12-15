'use strict';
// Studio dialog accessibility invariants: both dialogs must be usable from the
// keyboard and announce their structure (tabs/panels, pressed state, labels).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const WWW = path.join(__dirname, '..', 'www');
const sim = fs.readFileSync(path.join(WWW, 'app-sim-studio.js'), 'utf8');
const sss = fs.readFileSync(path.join(WWW, 'app-stackup-studio.js'), 'utf8');
const css = fs.readFileSync(path.join(WWW, 'assets', 'sim-studio.css'), 'utf8');
const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');

test('RF studio tabs are wired to tabpanels and support Home/End', () => {
  assert.match(sim, /b\.setAttribute\('aria-controls', sec\.id\)/);
  assert.match(sim, /sec\.setAttribute\('role', 'tabpanel'\)/);
  assert.match(sim, /sec\.setAttribute\('aria-labelledby', b\.id\)/);
  assert.match(sim, /stWireTabSemantics\(\);/);
  assert.match(sim, /'ArrowLeft', 'ArrowRight', 'Home', 'End'/);
  assert.match(sim, /aria-label="RF Simulation Studio"/);
});

test('RF studio returns keyboard focus to its opener after closing', () => {
  assert.match(sim, /stOpener = document\.activeElement/);
  assert.match(sim, /addEventListener\('close', stRestoreOpener\)/);
  assert.match(sim, /function stRestoreOpener\(\)/);
});

test('Stackup Studio layer rows are keyboard-selectable', () => {
  assert.match(sss, /data-sss-pick="\$\{i\}" aria-pressed="\$\{sel\}"/);
  assert.match(sss, /const pick = e\.target\.closest\('\[data-sss-pick\]'\)/);
  assert.match(sss, /querySelector\('\[data-sss-pick="' \+ i \+ '"\]'\)/);
  assert.match(css, /#stackupStudio \.sss-table \.sss-pick/);
});

test('Stackup Studio material cards and row action buttons have accessible names/states', () => {
  assert.match(sss, /<button type="button" class="sss-mat[^`]*aria-pressed="\$\{m\.id === st\.matId\}"/);
  for (const op of ['up', 'down', 'addDiel', 'del']) {
    assert.match(sss, new RegExp(`data-op="${op}"[^>]*aria-label=`), `${op} button needs an aria-label`);
  }
  assert.match(css, /#stackupStudio \.sss-mat \{[^}]*display: block; width: 100%/);
});

test('Stackup Studio returns keyboard focus to its opener after closing', () => {
  assert.match(sss, /st_opener = document\.activeElement/);
  assert.match(sss, /dlg\.addEventListener\('close'/);
});

test('studio dialogs draw a visible focus ring', () => {
  assert.match(css, /#simStudio :is\(button, select, input, summary, \[tabindex\]\):focus-visible/);
  assert.match(css, /outline: 2px solid var\(--st-cyan\)/);
});

test('RF studio setup and calculator controls have programmatic labels', () => {
  for (const id of ['stCutMargin', 'stFab', 'stStack', 'stLineType', 'stCalcVswr', 'stCalcZ', 'stCalcLayer']) {
    assert.match(sim, new RegExp(`<label for="${id}">[^<]+</label>`), `${id} needs an associated label`);
  }
});

test('RF studio preview canvases have text alternatives', () => {
  assert.match(sim, /<canvas id="stOvMini" class="st-canvas" style="height:260px" role="img" aria-label="[^"]+"/);
  assert.match(sim, /<canvas id="stStackMini" class="st-canvas" style="height:190px" role="img" aria-label="[^"]+"/);
  assert.match(sim, /cv\.setAttribute\('aria-label', 'Stackup preview: '/);
});

test('RF studio announces solver status politely without per-second tick spam', () => {
  assert.match(sim, /id="stStatusLive" class="st-sr" role="status" aria-live="polite" aria-atomic="true"/);
  assert.match(sim, /!\/\^Solving… \\d\+ s\$\/\.test\(text\)/);
  assert.match(css, /\.st-sr \{[^}]*position: absolute/);
});

test('studio assets are cache-busted', () => {
  assert.match(html, /sim-studio\.css\?v=20261215ss4/);
  assert.match(html, /app-sim-studio\.js\?v=20261215pp3/);
  assert.match(html, /app-stackup-studio\.js\?v=20261215st5/);
});
