/* CAMView — expr-eval: small safe arithmetic expression evaluator.
 *
 * Used by numeric fields in Stackup Studio and the RF calculator so a value
 * can be a plain number or a formula such as "50", "1.6/4" or
 * "2*sqrt(2)+sin(30)". Supports named variables (with cycle detection),
 * degree-based trig, + - * / // % **, parentheses and math functions.
 *
 * Deliberately not eval/Function: a hand-written tokenizer + recursive-descent
 * parser over a fixed grammar. Errors are ExprError objects naming the
 * offending token; NaN and Infinity results are rejected.
 *
 * No DOM or dependencies; classic script (window.ExprEval) and require().
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ExprEval = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MAX_LEN = 240;
  const MAX_DEPTH = 48;
  const MAX_TOKENS = 512;
  const DEG = Math.PI / 180;

  const CONSTANTS = { pi: Math.PI, e: Math.E };
  const FUNCS = {
    sqrt: { arity: 1, f: x => Math.sqrt(x) },
    abs: { arity: 1, f: x => Math.abs(x) },
    floor: { arity: 1, f: x => Math.floor(x) },
    ceil: { arity: 1, f: x => Math.ceil(x) },
    round: { arity: 1, f: x => Math.round(x) },
    exp: { arity: 1, f: x => Math.exp(x) },
    log: { arity: 1, f: x => Math.log(x) },
    log10: { arity: 1, f: x => Math.log10(x) },
    sin: { arity: 1, f: x => Math.sin(x * DEG) }, // arguments in degrees
    cos: { arity: 1, f: x => Math.cos(x * DEG) },
    tan: { arity: 1, f: x => Math.tan(x * DEG) },
    asin: { arity: 1, f: x => Math.asin(x) / DEG }, // result in degrees
    acos: { arity: 1, f: x => Math.acos(x) / DEG },
    atan: { arity: 1, f: x => Math.atan(x) / DEG },
    min: { arity: -1, f: xs => Math.min.apply(null, xs) },
    max: { arity: -1, f: xs => Math.max.apply(null, xs) },
  };

  function exprError(message, token, pos) {
    const e = new Error(token != null ? `${message} ("${token}")` : message);
    e.name = 'ExprError';
    if (token != null) e.token = token;
    if (pos != null) e.pos = pos;
    return e;
  }

  function isName(s) {
    return /^[A-Za-z_][A-Za-z0-9_]*$/.test(s);
  }

  function isReserved(name) {
    return Object.prototype.hasOwnProperty.call(CONSTANTS, name) ||
      Object.prototype.hasOwnProperty.call(FUNCS, name);
  }

  function tokenize(src) {
    const tokens = [];
    let i = 0;
    const n = src.length;
    while (i < n) {
      const ch = src[i];
      if (/\s/.test(ch)) { i++; continue; }
      const two = src.slice(i, i + 2);
      if (two === '**' || two === '//') {
        tokens.push({ t: 'op', v: two, pos: i });
        i += 2;
        continue;
      }
      if ('+-*/%(),'.indexOf(ch) >= 0) {
        tokens.push({ t: ch === '(' || ch === ')' || ch === ',' ? ch : 'op', v: ch, pos: i });
        i++;
        continue;
      }
      const num = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(src.slice(i));
      if (num) {
        if (/^[A-Za-z0-9_.]/.test(src.slice(i + num[0].length))) {
          throw exprError('Unexpected character after number', src[i + num[0].length], i + num[0].length);
        }
        tokens.push({ t: 'num', v: num[0], pos: i });
        i += num[0].length;
        continue;
      }
      const id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i));
      if (id) {
        tokens.push({ t: 'id', v: id[0], pos: i });
        i += id[0].length;
        continue;
      }
      throw exprError('Unexpected character', ch, i);
    }
    if (tokens.length > MAX_TOKENS) throw exprError(`Expression has too many tokens (max ${MAX_TOKENS})`);
    return tokens;
  }

  function parse(src) {
    if (typeof src !== 'string') throw exprError('Expression must be text');
    const text = src.trim();
    if (!text) throw exprError('Empty expression');
    if (text.length > MAX_LEN) throw exprError(`Expression is too long (max ${MAX_LEN} characters)`);
    const tokens = tokenize(text);
    let p = 0;
    let depth = 0;

    const peek = () => tokens[p];
    const next = () => tokens[p++];
    const atOp = (...ops) => { const tk = peek(); return !!tk && tk.t === 'op' && ops.indexOf(tk.v) >= 0; };

    function enter() {
      if (++depth > MAX_DEPTH) throw exprError(`Expression is nested too deeply (max ${MAX_DEPTH})`);
    }

    function primary() {
      const tk = peek();
      if (!tk) throw exprError('Unexpected end of expression');
      if (tk.t === 'num') {
        next();
        const v = Number(tk.v);
        if (!Number.isFinite(v)) throw exprError('Number is not finite', tk.v, tk.pos);
        return { t: 'num', v, pos: tk.pos };
      }
      if (tk.t === 'id') {
        next();
        if (peek() && peek().t === '(') {
          const fn = FUNCS[tk.v];
          if (!fn) throw exprError('Unknown function', tk.v, tk.pos);
          next(); // (
          enter();
          const args = [];
          if (peek() && peek().t !== ')') {
            for (;;) {
              args.push(expr());
              if (peek() && peek().t === ',') { next(); continue; }
              break;
            }
          }
          depth--;
          const close = next();
          if (!close || close.t !== ')') throw exprError('Missing closing parenthesis for call to', tk.v, tk.pos);
          if (fn.arity >= 0 && args.length !== fn.arity) {
            throw exprError(`${tk.v}() takes ${fn.arity} argument${fn.arity === 1 ? '' : 's'}`, tk.v, tk.pos);
          }
          if (fn.arity < 0 && args.length < 1) throw exprError(`${tk.v}() needs at least one argument`, tk.v, tk.pos);
          return { t: 'call', name: tk.v, args, pos: tk.pos };
        }
        return { t: 'var', name: tk.v, pos: tk.pos };
      }
      if (tk.t === '(') {
        next();
        enter();
        const e = expr();
        depth--;
        const close = next();
        if (!close || close.t !== ')') throw exprError('Missing closing parenthesis', tk.v, tk.pos);
        return e;
      }
      throw exprError('Unexpected token', tk.v, tk.pos);
    }

    function power() {
      const left = primary();
      if (atOp('**')) {
        next();
        enter();
        const right = unary();
        depth--;
        return { t: 'bin', op: '**', a: left, b: right, pos: left.pos };
      }
      return left;
    }

    function unary() {
      if (atOp('+', '-')) {
        const op = next();
        enter();
        const a = unary();
        depth--;
        return { t: 'unary', op: op.v, a, pos: op.pos };
      }
      return power();
    }

    function mul() {
      let left = unary();
      while (atOp('*', '/', '//', '%')) {
        const op = next();
        enter();
        const right = unary();
        depth--;
        left = { t: 'bin', op: op.v, a: left, b: right, pos: op.pos };
      }
      return left;
    }

    function add() {
      let left = mul();
      while (atOp('+', '-')) {
        const op = next();
        enter();
        const right = mul();
        depth--;
        left = { t: 'bin', op: op.v, a: left, b: right, pos: op.pos };
      }
      return left;
    }

    function expr() { return add(); }

    const ast = expr();
    if (p < tokens.length) {
      const tk = tokens[p];
      throw exprError('Unexpected token after end of expression', tk.v, tk.pos);
    }
    return ast;
  }

  function finite(v, label, token, pos) {
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      throw exprError(`${label} is not a finite number`, token, pos);
    }
    return v;
  }

  function evalAst(node, lookup) {
    switch (node.t) {
      case 'num': return node.v;
      case 'var': {
        const v = lookup(node.name, node.pos);
        return finite(v, `Value of "${node.name}"`, node.name, node.pos);
      }
      case 'unary': {
        const a = evalAst(node.a, lookup);
        return node.op === '-' ? -a : a;
      }
      case 'call': {
        const fn = FUNCS[node.name];
        const xs = node.args.map(a => evalAst(a, lookup));
        const r = fn.f(xs);
        return finite(r, `${node.name}() result`, node.name, node.pos);
      }
      case 'bin': {
        const a = evalAst(node.a, lookup);
        const b = evalAst(node.b, lookup);
        let r;
        switch (node.op) {
          case '+': r = a + b; break;
          case '-': r = a - b; break;
          case '*': r = a * b; break;
          case '/':
            if (b === 0) throw exprError('Division by zero', '/', node.pos);
            r = a / b; break;
          case '//':
            if (b === 0) throw exprError('Division by zero', '//', node.pos);
            r = Math.floor(a / b); break;
          case '%':
            if (b === 0) throw exprError('Division by zero', '%', node.pos);
            r = a % b; break;
          case '**': r = Math.pow(a, b); break;
          default: throw exprError('Unknown operator', node.op, node.pos);
        }
        return finite(r, `Result of "${node.op}"`, node.op, node.pos);
      }
      default:
        throw exprError('Unsupported expression node');
    }
  }

  function makeLookup(scope) {
    const own = scope && typeof scope === 'object' ? scope : {};
    return function lookup(name, pos) {
      if (Object.prototype.hasOwnProperty.call(own, name)) return own[name];
      if (Object.prototype.hasOwnProperty.call(CONSTANTS, name)) return CONSTANTS[name];
      throw exprError('Unknown variable', name, pos);
    };
  }

  function evaluate(src, scope) {
    const ast = parse(src);
    return evalAst(ast, makeLookup(scope));
  }

  function compile(src) {
    const ast = parse(src);
    return function (scope) { return evalAst(ast, makeLookup(scope)); };
  }

  // Resolve a set of named bindings where each value is a number or an
  // expression string that may reference the other names. Detects unknown
  // names, cycles and non-finite results; returns { name: number }.
  function resolveBindings(bindings) {
    const b = bindings && typeof bindings === 'object' ? bindings : {};
    const asts = {};
    const values = {};
    const names = Object.keys(b);
    for (const name of names) {
      if (!isName(name)) throw exprError('Invalid variable name', name);
      if (isReserved(name)) throw exprError('Reserved name cannot be used as a variable', name);
      const v = b[name];
      if (typeof v === 'number') {
        asts[name] = { t: 'num', v: finite(v, `Value of "${name}"`, name) };
      } else if (typeof v === 'string') {
        asts[name] = parse(v);
      } else {
        throw exprError(`Variable "${name}" must be a number or expression`);
      }
    }
    const state = {}; // 1 = visiting, 2 = done
    const stack = [];
    function resolve(name) {
      if (state[name] === 2) return values[name];
      if (state[name] === 1) {
        const at = stack.indexOf(name);
        const chain = stack.slice(at).concat(name).join(' -> ');
        throw exprError(`Circular reference: ${chain}`);
      }
      state[name] = 1; stack.push(name);
      const node = asts[name];
      const r = evalAst(node, (dep, pos) => {
        if (Object.prototype.hasOwnProperty.call(asts, dep)) return resolve(dep);
        if (Object.prototype.hasOwnProperty.call(CONSTANTS, dep)) return CONSTANTS[dep];
        throw exprError('Unknown variable', dep, pos);
      });
      finite(r, `Value of "${name}"`, name);
      values[name] = r;
      state[name] = 2; stack.pop();
      return r;
    }
    for (const name of names) resolve(name);
    return values;
  }

  return { parse, evaluate, compile, resolveBindings, CONSTANTS, FUNCS, MAX_LEN };
});
