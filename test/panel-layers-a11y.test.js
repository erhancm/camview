'use strict';
// The panel's own layer list (Panelize): its row name used to be a click-only
// <span> that flipped the checkbox by script. It is now a real <label for>
// the checkbox, so the name is the control's label, a bigger hit target, and
// the count ("2 scores") is read out with it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const WWW = path.join(__dirname, '..', 'www');
const L = require(path.join(WWW, 'layer-labels.js'));
const panel = fs.readFileSync(path.join(WWW, 'app-panel.js'), 'utf8');
const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(WWW, 'assets', 'styles.css'), 'utf8');

test('panel layer control names the checkbox and gives the label its for id', () => {
  const c = L.panelLayerControl({ key: 'vcut', name: 'V-scores', count: '2 scores', note: 'V-score lines' });
  assert.equal(c.id, 'pnLayVis-vcut');
  assert.equal(c.label, 'V-scores, 2 scores');
  assert.equal(c.title, 'V-score lines');
  // No count (e.g. an empty drill row) still yields a spoken name.
  assert.equal(L.panelLayerControl({ key: 'drill', name: 'Panel drills', count: '' }).label, 'Panel drills');
  assert.equal(L.panelLayerControl({ name: 'Fiducials' }).label, 'Fiducials');
  // Missing fields never produce an empty name or an unsafe id.
  const bare = L.panelLayerControl({});
  assert.equal(bare.label, 'panel layer');
  assert.equal(bare.id, 'pnLayVis-row');
  assert.match(L.panelLayerControl({ key: 'a b"c' }).id, /^pnLayVis-[a-z0-9_-]+$/i);
});

test('the panel row name is a label tied to its checkbox, not a script click target', () => {
  assert.match(panel, /createElement\('label'\);\s*ln\.className = 'ln'/);
  assert.match(panel, /cb\.id = ctl\.id/);
  assert.match(panel, /ln\.htmlFor = ctl\.id/);
  assert.match(panel, /LayerLabels\.panelLayerControl\(\{ key, name, count, note \}\)/);
  // The old pointer-only pattern is gone.
  assert.doesNotMatch(panel, /createElement\('span'\);\s*ln\.className = 'ln'/);
  assert.doesNotMatch(panel, /ln\.onclick\s*=/);
});

test('the helper loads before the panel script', () => {
  const iHelper = html.indexOf('layer-labels.js');
  const iPanel = html.indexOf('app-panel.js');
  assert.ok(iHelper > 0, 'layer-labels.js is loaded by index.html');
  assert.ok(iHelper < iPanel, 'layer-labels.js loads before app-panel.js');
});

test('panel layer checkboxes have a visible keyboard focus ring', () => {
  assert.match(css, /#panelLayers \.lrow input\[type=checkbox\]:focus-visible[^{]*\{[^}]*outline: 2px solid #f0b429/);
});
