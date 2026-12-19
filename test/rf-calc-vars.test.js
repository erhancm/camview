'use strict';
// RF calculator shared named variables: parse "f0=2.45; h=1.53", resolve
// dependent names, and evaluate fields over them; plus studio wiring checks.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const V = require('../www/rf-calc-vars.js');

const WWW = path.join(__dirname, '..', 'www');
const read = f => fs.readFileSync(path.join(WWW, f), 'utf8');

test('empty variables parse to an empty set with no error', () => {
  assert.deepEqual(V.parse(''), { vars: {}, error: '' });
  assert.deepEqual(V.parse('   '), { vars: {}, error: '' });
  assert.deepEqual(V.parse(null), { vars: {}, error: '' });
});

test('named variables parse, including dependent expressions', () => {
  assert.deepEqual(V.parse('f0=2.45; h=1.53').vars, { f0: 2.45, h: 1.53 });
  assert.deepEqual(V.parse('z0=50; z2=4*z0; half=z2/2').vars, { z0: 50, z2: 200, half: 100 });
  assert.deepEqual(V.parse('w=2*0.508\nl=43/sqrt(2.45)').vars.w, 1.016, 'newline separates variables');
});

test('bad, duplicate and cyclic variables return one inline error', () => {
  for (const [text, re] of [
    ['f0=2.45; oops', /Expected name=expression/],
    ['a=1; a=2', /Duplicate variable "a"/],
    ['a=b; b=a', /Circular reference/],
    ['a=1/0', /Division by zero/],
    ['h=2; y=unknown+1', /Unknown variable/],
  ]) {
    const r = V.parse(text);
    assert.deepEqual(r.vars, {}, text + ' resolves to no variables');
    assert.match(r.error, re, text);
  }
});

test('fields evaluate with shared variables, formulas and errors', () => {
  const { vars } = V.parse('f0=2.45; h=1.53; z0=50');
  assert.equal(V.evalField('f0', vars), 2.45);
  assert.equal(V.evalField('h*2', vars), 3.06);
  assert.equal(V.evalField('z0/2+10', vars), 35);
  assert.equal(V.evalField('50', vars), 50, 'plain numbers still work');
  assert.equal(V.evalField('42', {}), 42, 'no variables works');
  assert.throws(() => V.evalField('missing+1', vars), /Unknown variable/);
  assert.throws(() => V.evalField('', vars), /enter a number or expression/i);
  assert.throws(() => V.evalField('1/0', vars), /Division by zero/);
});

test('studio card has variables input, inline error, wiring and history capture', () => {
  const html = read('index.html');
  const studio = read('app-sim-studio.js');
  const cards = read('sim-calc-cards.js');
  const css = read('assets/sim-studio.css');
  const varsScript = html.indexOf('<script src="rf-calc-vars.js');
  const panelScript = html.indexOf('<script src="panel-expr.js');
  const appScript = html.indexOf('<script src="app-sim-studio.js');
  assert.ok(varsScript > panelScript && varsScript < appScript, 'rf-calc-vars loads after panel-expr and before app-sim-studio');
  assert.match(studio, /<span id="stCalcVarsLabel">Variables<\/span>/);
  assert.match(studio, /id="stCalcVars"[^>]*aria-describedby="stCalcVarsErr"/);
  assert.match(studio, /id="stCalcVarsErr" role="status"/);
  assert.match(cards, /table\.parse\(/);
  assert.match(cards, /env\.getVarMod\(\)|varMod\(\)/);
  assert.match(studio, /\$\('stCalcVarRows'\)\.addEventListener\('input'/);
  assert.match(cards, /fields\.stCalcVars = varsText/);
  assert.match(css, /:is\(#simStudio, #rfCalcWin\) \.st-calc \.st-verr/);
  assert.match(css, /:is\(#simStudio, #rfCalcWin\) \.st-calc input\[aria-invalid="true"\]/);
});
