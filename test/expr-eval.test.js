'use strict';
// Safe expression evaluator: arithmetic, degree trig, variables, cycles and
// non-finite rejection, and rejection of arbitrary code.
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../www/expr-eval.js');

const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `expected ${b}, got ${a}`);
const throws = (fn, re) => assert.throws(fn, err => {
  assert.equal(err.name, 'ExprError');
  assert.match(err.message, re);
  return true;
});

test('arithmetic precedence, associativity and unary signs', () => {
  assert.equal(E.evaluate('1+2*3'), 7);
  assert.equal(E.evaluate('(1+2)*3'), 9);
  assert.equal(E.evaluate('10-4-3'), 3);
  assert.equal(E.evaluate('8/2/2'), 2);
  assert.equal(E.evaluate('2**3**2'), 512);
  assert.equal(E.evaluate('-2**2'), -4);
  assert.equal(E.evaluate('(-2)**2'), 4);
  assert.equal(E.evaluate('2**-3'), 0.125);
  assert.equal(E.evaluate('7//2'), 3);
  assert.equal(E.evaluate('-7//2'), -4);
  assert.equal(E.evaluate('7%4'), 3);
  near(E.evaluate('1/4 + .5'), 0.75);
  assert.equal(E.evaluate('1.5e2'), 150);
});

test('constants and math functions in degrees', () => {
  near(E.evaluate('pi'), Math.PI);
  near(E.evaluate('2*pi'), 2 * Math.PI);
  near(E.evaluate('sqrt(2)'), Math.SQRT2);
  assert.equal(E.evaluate('abs(-3.5)+max(1,5,2)+min(4,2)'), 10.5);
  assert.equal(E.evaluate('floor(2.9)+ceil(2.1)+round(2.5)'), 8);
  near(E.evaluate('log(e)'), 1);
  near(E.evaluate('log10(1000)'), 3);
  near(E.evaluate('exp(0)'), 1);
  near(E.evaluate('sin(30)'), 0.5);
  near(E.evaluate('cos(60)'), 0.5);
  near(E.evaluate('tan(45)'), 1);
  near(E.evaluate('asin(0.5)'), 30);
  near(E.evaluate('acos(0.5)'), 60);
  near(E.evaluate('atan(1)'), 45);
  near(E.evaluate('sin(30)+cos(60)+sqrt(16)'), 5);
});

test('variables and constants resolve from scope; unknown names name the token', () => {
  assert.equal(E.evaluate('h*2 + w', { h: 0.8, w: 1 }), 2.6);
  assert.equal(E.evaluate('pi*r*r', { r: 2 }), 4 * Math.PI);
  assert.throws(() => E.evaluate('h + missing', { h: 1 }), /Unknown variable \("missing"\)/);
  assert.throws(() => E.evaluate('foo(1)'), /Unknown function \("foo"\)/);
  assert.equal(E.CONSTANTS.pi, Math.PI);
});

test('binding graph resolves dependencies and reports cycles', () => {
  const vals = E.resolveBindings({
    h: 0.2,
    core: 'h/2',
    prepreg: 'h - core',
    total: 'core*2 + prepreg*2',
  });
  near(vals.core, 0.1);
  near(vals.prepreg, 0.1);
  near(vals.total, 0.4);
  throws(() => E.resolveBindings({ a: 'b+1', b: 'c+1', c: 'a+1' }), /Circular reference: a -> b -> c -> a/);
  throws(() => E.resolveBindings({ a: 'a' }), /Circular reference: a -> a/);
  throws(() => E.resolveBindings({ a: 'b' }), /Unknown variable \("b"\)/);
  throws(() => E.resolveBindings({ pi: '3' }), /Reserved name/);
  throws(() => E.resolveBindings({ 'bad name': '1' }), /Invalid variable name/);
});

test('NaN, infinity and division by zero are rejected with the offending token', () => {
  throws(() => E.evaluate('1/0'), /Division by zero \("\/"\)/);
  throws(() => E.evaluate('1//0'), /Division by zero \("\/\/"\)/);
  throws(() => E.evaluate('1%0'), /Division by zero \("%"\)/);
  throws(() => E.evaluate('sqrt(-1)'), /sqrt\(\) result is not a finite number \("sqrt"\)/);
  throws(() => E.evaluate('log(0)'), /log\(\) result is not a finite number \("log"\)/);
  throws(() => E.evaluate('10**999'), /Result of "\*\*" is not a finite number/);
  throws(() => E.evaluate('1e999'), /Number is not finite \("1e999"\)/);
  throws(() => E.evaluate('x', { x: Infinity }), /Value of "x" is not a finite number \("x"\)/);
  throws(() => E.resolveBindings({ a: '1/0', b: 'a' }), /Division by zero/);
});

test('malformed input and arbitrary code are rejected, never executed', () => {
  throws(() => E.evaluate(''), /Empty expression/);
  throws(() => E.evaluate('   '), /Empty expression/);
  throws(() => E.evaluate('1+'), /Unexpected end of expression/);
  throws(() => E.evaluate('(1+2'), /Missing closing parenthesis/);
  throws(() => E.evaluate('1 2'), /Unexpected token after end of expression/);
  throws(() => E.evaluate('1;2'), /Unexpected character \(";"\)/);
  throws(() => E.evaluate('process.exit(1)'), /Unexpected character \("\."\)/);
  throws(() => E.evaluate('constructor'), /Unknown variable/);
  throws(() => E.evaluate('sqrt(1,2)'), /sqrt\(\) takes 1 argument/);
  throws(() => E.evaluate('min()'), /min\(\) needs at least one argument/);
  throws(() => E.evaluate('1'.repeat(260)), /too long/);
  let deep = '1';
  for (let i = 0; i < 60; i++) deep = '(' + deep + ')';
  throws(() => E.evaluate(deep), /nested too deeply/);
  throws(() => E.evaluate('-'.repeat(50) + '1'), /nested too deeply/);
});

test('compile returns a reusable function', () => {
  const f = E.compile('2*h + 1');
  assert.equal(f({ h: 1 }), 3);
  assert.equal(f({ h: 2.5 }), 6);
  assert.throws(() => f({}), /Unknown variable/);
});
