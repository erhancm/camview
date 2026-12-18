'use strict';
// The panel dialog used to live in one 883-line script. Its export state,
// boards list, auto-arrange action and dialog markup now load as small modules.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const WWW = path.join(__dirname, '..', 'www');
const read = f => fs.readFileSync(path.join(WWW, f), 'utf8');
const MODULES = {
  'app-panel-export-state.js': ['panelExportState', 'panelPartsOf', 'panelMixedParts', 'panelMixedDesignNames'],
  'app-panel-boards-ui.js': ['renderPanelBoards', 'panelAddFromTab', 'panelOpenTabPicker', 'panelImportFromFile'],
  'app-panel-auto-ui.js': ['panelAutoArrange', 'panelAutoFill'],
  'app-panel-dialog-parts.js': ['numRow', 'panelChecksHtml', 'panelCheckBadge', 'panelClampNotes', 'panelBalanceHtml'],
  'app-panel-dialog-html.js': ['panelDialogBodyHtml'],
  'app-panel-ui.js': ['syncPanelUI', 'renderPanelDialog'],
};

test('panel UI modules stay small and focused', () => {
  for (const [file, fns] of Object.entries(MODULES)) {
    const src = read(file);
    const lines = src.split('\n').length;
    assert.ok(lines < 400, `${file} is ${lines} lines`);
    for (const fn of fns) assert.match(src, new RegExp('function ' + fn + '\\('), `${file} defines ${fn}`);
  }
});

test('panel UI scripts load in order before the export dialog script', () => {
  const html = read('index.html');
  const order = ['app-panel-export-state.js', 'app-panel-dialog-parts.js', 'app-panel-dialog-html.js', 'app-panel-auto-ui.js', 'app-panel-boards-ui.js', 'app-panel-ui.js'];
  let last = -1;
  for (const f of order) {
    const at = html.indexOf('<script src="' + f);
    assert.ok(at > 0, `${f} is loaded`);
    assert.ok(at > last, `${f} is loaded after the previous module`);
    last = at;
  }
  assert.ok(html.indexOf('<script src="app-panel-ui.js') < html.indexOf('<script src="app-export.js'));
});

test('dialog markup delegates to the module and keeps wiring local', () => {
  const ui = read('app-panel-ui.js');
  assert.match(ui, /let h = panelDialogBodyHtml\(s, P, prof\);/);
  assert.ok(!/function renderPanelBoards\(|function panelBalanceHtml\(|function panelAutoArrange\(/.test(ui));
  const htmlMod = read('app-panel-dialog-html.js');
  assert.match(htmlMod, /function panelDialogBodyHtml\(s, P, prof\)/);
  assert.match(htmlMod, /panelBalanceHtml\(s, P\)/);
});
