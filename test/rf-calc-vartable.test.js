'use strict';
// RF calculator Variable Studio table: Name/Value/Min/Max rows, bounds parsed
// into sweep ranges, row-level validation errors, and studio wiring.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const T = require('../www/rf-calc-vartable.js');
const V = require('../www/rf-calc-vars.js');

const WWW = path.join(__dirname, '..', 'www');
const read = f => fs.readFileSync(path.join(WWW, f), 'utf8');
const row = (name, value, min = '', max = '') => ({ name, value, min, max });

test('rows serialise to the shared expression syntax and parse back without evaluating', () => {
  const rows = [row('f0', '2.45', '2.4', '2.5'), row('z2', '4*z0'), row('', '', '', ''), row('h', '1.53')];
  assert.equal(T.textFromRows(rows), 'f0=2.45; z2=4*z0; h=1.53');
  assert.deepEqual(T.rowsFromText('f0=2.45; z2=4*z0\nh=1.53'), [row('f0', '2.45'), row('z2', '4*z0'), row('h', '1.53')]);
  assert.deepEqual(T.rowsFromText(''), []);
  assert.deepEqual(T.activeRows(rows).map(r => r.name), ['f0', 'z2', 'h']);
  assert.deepEqual(T.normalizeRows(null), []);
  assert.deepEqual(T.normalizeRows([null, 3, { name: ' a ', value: ' 1 ' }]), [row('a', '1')]);
});

test('parse resolves values and optional Min/Max bounds, including formulas', () => {
  const res = T.parse([
    row('z0', '50'),
    row('z2', '4*z0', 'z0', '10*z0'),
    row('f0', '2.45', '2.4', '2.5'),
    row('', '', '', ''),
  ], V);
  assert.equal(res.error, '');
  assert.deepEqual(res.vars, { z0: 50, z2: 200, f0: 2.45 });
  assert.deepEqual(res.bounds.z2, { min: 50, max: 500 });
  assert.deepEqual(res.bounds.f0, { min: 2.4, max: 2.5 });
  assert.equal(res.bounds.z0, undefined, 'rows without bounds are not in the bounds map');
  assert.deepEqual(res.fieldErrors, []);
});

test('parse rejects bad names, missing values, bad bounds and out-of-range values', () => {
  const cases = [
    [[row('f0', '2.6', '2.4', '2.5')], /above max 2.5/, 'value'],
    [[row('h', '0.5', '', '0.4')], /above max 0.4/, 'value'],
    [[row('h', '1', '2')], /below min 2/, 'value'],
    [[row('h', '1', '2', '1')], /greater than max/, 'min'],
    [[row('h', '1', 'nope+1')], /Unknown variable/, 'min'],
    [[row('', '', '1')], /needs a name/, 'name'],
  ];
  for (const [rows, re, field] of cases) {
    const res = T.parse(rows, V);
    assert.ok(res.error, 'error set for ' + JSON.stringify(rows));
    assert.match(res.error, re);
    assert.deepEqual(res.vars, {}, 'invalid rows yield no vars');
    assert.equal(res.fieldErrors[0].field, field);
    assert.equal(res.fieldErrors[0].row, 0);
  }
  const emptyVal = T.parse([row('h', '')], V);
  assert.match(emptyVal.error, /Expected name=expression/);
  assert.deepEqual(emptyVal.vars, {});
  const badName = T.parse([row('bad name', '1')], V);
  assert.match(badName.error, /Expected name=expression/);
  assert.deepEqual(badName.vars, {});
  const dup = T.parse([row('a', '1'), row('a', '2')], V);
  assert.match(dup.error, /Duplicate variable "a"/);
  const cyc = T.parse([row('a', 'b'), row('b', 'a')], V);
  assert.match(cyc.error, /Circular reference/);
});

test('bounds stay available for sweeps even when a value is out of range', () => {
  const res = T.parse([row('h', '3', '0.8', '2.0')], V);
  assert.match(res.error, /above max 2/);
  assert.deepEqual(res.bounds.h, { min: 0.8, max: 2 });
  assert.equal(res.fieldErrors[0].row, 0);
});

test('no variables is valid and empty, missing parser is reported', () => {
  const empty = T.parse([row('', '', '', '')], V);
  assert.deepEqual(empty.vars, {});
  assert.equal(empty.error, '');
  assert.deepEqual(empty.bounds, {});
  assert.match(T.parse([], null).error, /parser not loaded/);
});

test('studio renders the table, persists rows and feeds bounds into the sweep range', () => {
  const html = read('index.html');
  const studio = read('app-sim-studio.js');
  const css = read('assets/sim-studio.css');
  for (const id of ['stCalcVarsLabel', 'stCalcVarAdd', 'stCalcVarRows', 'stCalcVarsErr', 'stCalcVars']) {
    assert.ok(studio.includes('id="' + id + '"'), 'markup has ' + id);
  }
  assert.match(studio, />Add variable<\/button>/);
  assert.match(studio, /<span>Name<\/span><span>Value<\/span><span>Min<\/span><span>Max<\/span>/);
  assert.match(studio, /calcVars: \[\]/);
  assert.match(studio, /stSettings\.calcVars = RfCalcVarTable\.activeRows\(st\.rows\)/);
  assert.match(studio, /function stCalcVarRowNode\(/);
  assert.match(studio, /classList|className = 'st-var-row'/);
  assert.match(studio, /st-var-name/); assert.match(studio, /st-var-value/); assert.match(studio, /st-var-min/); assert.match(studio, /st-var-max/);
  assert.match(studio, /\$\('stCalcVarAdd'\)\.addEventListener\('click', stCalcVarAdd\)/);
  assert.match(studio, /\$\('stCalcVarRows'\)\.addEventListener\('input'/);
  assert.match(studio, /\$\('stCalcVarRows'\)\.addEventListener\('click'/);
  assert.match(studio, /st-var-del/);
  assert.match(studio, /\$\('stCalcVarSweepName'\)\.addEventListener\('change', \(\) => stCalcVarSweepFill\(\)\)/);
  assert.match(studio, /function stCalcVarSweepFill\(bounds\)/);
  assert.match(studio, /minEl\.value = String\(b\.min\)/);
  assert.match(studio, /maxEl\.value = String\(b\.max\)/);
  assert.match(studio, /function stCalcVarRestoreFromHistory\(fields\)/);
  assert.match(studio, /stCalcVarRestoreFromHistory\(e\.fields\)/);
  assert.match(studio, /stCalcVarWriteRows\(stSettings\.calcVars\)/);
  assert.match(studio, /inp\.setAttribute\('aria-label', label\)/);
  assert.match(css, /\.st-calc \.st-var-cols, #simStudio \.st-calc \.st-var-row \{ display: grid/);
  assert.match(css, /\.st-calc \.st-var-row input \{ width: 100%/);
  assert.ok(html.includes('<script src="rf-calc-vartable.js?v=20261218a"></script>'));
  assert.ok(html.indexOf('rf-calc-vars.js') < html.indexOf('rf-calc-vartable.js'));
  assert.ok(html.indexOf('rf-calc-vartable.js') < html.indexOf('app-sim-studio.js'));
});
