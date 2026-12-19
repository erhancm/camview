'use strict';
// Panel expression fields: arithmetic and cycle-safe variables for the
// columns, rows, member copies and gap boxes (panel-expr.js + UI wiring).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const PX = require('../www/panel-expr.js');
const E = require('../www/expr-eval.js');

const WWW = path.join(__dirname, '..', 'www');
const read = f => fs.readFileSync(path.join(WWW, f), 'utf8');

test('panel expressions: arithmetic, variables and nested bindings', () => {
  assert.equal(PX.evalField('2*2', { label: 'Columns', integer: true, min: 1, max: 100 }), 4);
  assert.equal(PX.evalField('sqrt(2)*0.8', { label: 'Gap', min: 0 }), Math.SQRT2 * 0.8);
  assert.equal(PX.evalField('', { label: 'Gap', min: 0, blank: null }), null);
  assert.equal(PX.evalField('  ', { label: 'Gap', min: 0, blank: null }), null);
  const vars = PX.parseBindings('n=3; gap=n*0.5; pads=gap*2');
  assert.deepEqual(vars, { n: 3, gap: 1.5, pads: 3 });
  assert.equal(PX.evalField('cols*2', { label: 'Columns', integer: true, min: 1, max: 100, vars: { cols: 3 } }), 6);
});

test('panel expressions: integer rounding, bounds and blank rules', () => {
  assert.equal(PX.evalField('2.6', { label: 'Rows', integer: true, min: 1, max: 100 }), 3);
  assert.throws(() => PX.evalField('0', { label: 'Columns', integer: true, min: 1, max: 100 }), /Columns must be between 1 and 100/);
  assert.throws(() => PX.evalField('101', { label: 'Rows', integer: true, min: 1, max: 100 }), /Rows must be between 1 and 100/);
  assert.throws(() => PX.evalField('10001', { label: 'Copies', integer: true, min: 1, max: 10000 }), /Copies must be between 1 and 10000/);
  assert.throws(() => PX.evalField('-1', { label: 'Gap between columns', min: 0, unit: ' mm' }), /at least 0 mm/);
  assert.throws(() => PX.evalField('', { label: 'Columns', integer: true, min: 1, max: 100 }), /Columns: enter a number or expression/);
  assert.throws(() => PX.evalField('1/0', { label: 'Gap', min: 0 }), /finite|zero/i);
});

test('panel expressions: variable errors and cycles are detected', () => {
  assert.throws(() => PX.parseBindings('a=b; b=a'), /Circular reference: a -> b -> a/);
  assert.throws(() => PX.parseBindings('a=a+1'), /Circular reference/);
  assert.throws(() => PX.parseBindings('a=2; a=3'), /Duplicate variable "a"/);
  assert.throws(() => PX.parseBindings('a=missing+1'), /Unknown variable/);
  assert.throws(() => PX.parseBindings('noequals'), /Expected name=expression/);
  // A name in the variables box resolves from the bindings, not globals.
  assert.throws(() => E.evaluate('n', {}), /Unknown variable/);
});

test('panel expression fields are wired into the dialog, boards list and strip', () => {
  const html = read('index.html');
  const exprAt = html.indexOf('<script src="panel-expr.js');
  const eeAt = html.indexOf('<script src="expr-eval.js');
  const panelAt = html.indexOf('<script src="app-panel.js');
  assert.ok(eeAt > 0 && exprAt > eeAt && panelAt > exprAt, 'panel-expr.js loads after expr-eval.js and before app-panel.js');
  assert.match(html, /id="pnCols"[^>]*>/);
  assert.match(html, /type="text" inputmode="decimal"[^>]*id="pnCols"/);
  assert.match(html, /<label for="pnCols"[^>]*>[\s\S]*?<\/label><input type="text" inputmode="decimal"/);
  const dlgHtml = read('app-panel-dialog-html.js');
  assert.match(dlgHtml, /id="dpVars"/);
  for (const id of ['dpCols', 'dpRows', 'dpGapX', 'dpGapY']) assert.match(dlgHtml, new RegExp("exprRow\\('" + id + "'"));
  const parts = read('app-panel-dialog-parts.js');
  assert.match(parts, /function exprRow\(/);
  const ui = read('app-panel-ui.js');
  for (const id of ['dpCols', 'dpRows', 'dpGapX', 'dpGapY', 'dpVars']) assert.match(ui, new RegExp("on\\('" + id + "'"));
  const boards = read('app-panel-boards-ui.js');
  assert.match(boards, /data-mem-copies/);
  assert.match(boards, /data-mem-err/);
  assert.match(boards, /setPanelExprField\('m:'/);
  const app = read('app-panel.js');
  assert.match(app, /function setPanelExprField\(/);
  assert.match(app, /function setPanelVars\(/);
  assert.match(app, /Panel\.GRID_MAX/);
  assert.match(app, /Panel\.MAX_COPIES/);
});

test('variables keep commas inside function calls', () => {
  assert.deepStrictEqual(PX.parseBindings('edge=6, gap=max(2, edge/2); w=min(10,20)\nn=3'), { edge: 6, gap: 3, w: 10, n: 3 });
});
