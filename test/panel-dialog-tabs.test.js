'use strict';
// The Panel settings dialog tab strip is an ARIA tablist: tabs expose role=tab,
// selection state, one roving tab stop, arrow-key switching and a labelled
// tabpanel, so screen readers announce the chosen settings section.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const WWW = path.join(__dirname, '..', 'www');
const Tabs = require(path.join(WWW, 'panel-dialog-tabs.js'));
const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
const ui = fs.readFileSync(path.join(WWW, 'app-panel-ui.js'), 'utf8');
const panel = fs.readFileSync(path.join(WWW, 'app-panel.js'), 'utf8');

test('arrow keys, Home and End choose the next panel settings tab', () => {
  assert.equal(Tabs.step('ArrowRight', 0, 4), 1);
  assert.equal(Tabs.step('ArrowRight', 3, 4), 0);
  assert.equal(Tabs.step('ArrowLeft', 0, 4), 3);
  assert.equal(Tabs.step('ArrowLeft', 2, 4), 1);
  assert.equal(Tabs.step('Home', 2, 4), 0);
  assert.equal(Tabs.step('End', 1, 4), 3);
  assert.equal(Tabs.step('Enter', 1, 4), -1);
  assert.equal(Tabs.step('ArrowRight', -1, 4), -1);
  assert.equal(Tabs.step('ArrowRight', 0, 0), -1);
});

test('the panel dialog tab strip is a full ARIA tablist', () => {
  assert.match(html, /<div class="dtabs" role="tablist" aria-label="Panel settings sections">/);
  const start = html.indexOf('<div class="dtabs" role="tablist"');
  const strip = html.slice(start, html.indexOf('</div>', start));
  const tabs = strip.match(/<button\b[^>]*role="tab"[^>]*>/g) || [];
  assert.equal(tabs.length, 11, 'all panel settings buttons are tabs');
  assert.equal((strip.match(/aria-selected="true"/g) || []).length, 1, 'one tab is selected');
  assert.equal((strip.match(/tabindex="0"/g) || []).length, 1, 'one tab is in the Tab order');
  for (const tag of tabs) {
    assert.match(tag, /type="button"/);
    assert.match(tag, /id="pnTab-[a-z]+"/);
    assert.match(tag, /aria-controls="dpBody"/);
    assert.match(tag, /aria-selected="(true|false)"/);
    assert.match(tag, /tabindex="-?[01]"/);
  }
  assert.match(html, /<div class="db" id="dpBody" role="tabpanel" aria-labelledby="pnTab-profile"><\/div>/);
});

test('panel settings tabs keep selection, roving tab stop and label in sync', () => {
  assert.match(ui, /function syncPanelTabs\(\)/);
  assert.match(ui, /b\.setAttribute\('aria-selected', String\(on\)\)/);
  assert.match(ui, /b\.tabIndex = on \? 0 : -1/);
  assert.match(ui, /setAttribute\('aria-labelledby', active\.id\)/);
  assert.ok((ui.match(/syncPanelTabs\(\);/g) || []).length >= 2, 'called on both render paths');
});

test('arrow keys move focus and switch the panel settings tab', () => {
  assert.match(html, /<script src="panel-dialog-tabs\.js[^"]*"><\/script>\s*<script src="app-panel\.js/);
  assert.match(panel, /PanelDialogTabs\.step\(e\.key, i, panelTabButtons\.length\)/);
  assert.match(panel, /panelTabButtons\[n\]\.focus\(\)/);
  assert.match(panel, /aria-labelledby|panelTabShown = panelTabButtons\[n\]\.dataset\.ptab/);
});
