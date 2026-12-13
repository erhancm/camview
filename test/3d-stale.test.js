'use strict';
// The 3D view is built on demand and kept while hidden. Any workspace change
// made while it is off (panelize, close the panel, another design) must mark
// the kept scene stale, or re-entering 3D shows the old board: one board after
// panelizing was the reported symptom (2026-12-13).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const WWW = path.join(__dirname, '..', 'www');
const read = f => fs.readFileSync(path.join(WWW, f), 'utf8');
const panel = read('app-panel.js');
const app3d = read('app-3d.js');
const board3d = read('board3d.js');

test('panel changes notify the 3D view even while it is hidden', () => {
  assert.doesNotMatch(panel, /if \(mode3d && view3d\) view3d\.panelChanged\(\)/);
  assert.doesNotMatch(panel, /if \(mode3d && view3d\) view3d\.designChanged\(\)/);
  assert.match(panel, /if \(view3d\) view3d\.panelChanged\(\)/);
  assert.match(panel, /if \(view3d\) view3d\.designChanged\(\)/);
});

test('the 3D view exposes what it built and a way to invalidate it', () => {
  assert.match(board3d, /builtModel: \(\) => board && board\.snap\.model/);
  assert.match(board3d, /markStale: \(\) => \{ stale = true; \}/);
});

test('entering 3D rebuilds when the current model is not the built one', () => {
  assert.match(app3d, /const want = panelFlat\(\) \|\| variants\.primary\.model;/);
  assert.match(app3d, /if \(view3d\.builtModel && view3d\.builtModel\(\) !== want\) view3d\.markStale\(\);/);
});
