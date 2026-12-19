/* CAMView — panel-expr: expressions and named variables for panel grid,
 * copy and gap fields. Thin, DOM-free rules on top of ExprEval: a field is a
 * plain number or an arithmetic formula, variables form a cycle-safe set.
 *
 * Classic script (window.PanelExpr) and require() in Node tests. */
(function (root, factory) {
  const EE = (root && root.ExprEval) || (typeof require === 'function' ? require('./expr-eval.js') : null);
  const api = factory(EE);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PanelExpr = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (ExprEval) {
  'use strict';

  // Parse "a=3; b=a*2" into resolved numbers. Unknown names, duplicates and
  // circular references throw (cycle detection lives in ExprEval).
  // Split on ';', newlines and commas outside parentheses, so "w=max(2, e/2)"
  // stays one binding.
  function splitBindings(text) {
    const parts = []; let depth = 0, cur = '';
    for (const ch of String(text == null ? '' : text)) {
      if (ch === '(') depth++;
      else if (ch === ')') depth = Math.max(0, depth - 1);
      if (ch === ';' || ch === '\n' || (ch === ',' && depth === 0)) { parts.push(cur); cur = ''; depth = 0; continue; }
      cur += ch;
    }
    parts.push(cur);
    return parts;
  }
  function parseBindings(text) {
    const out = {};
    for (const part of splitBindings(text)) {
      const s = part.trim();
      if (!s) continue;
      const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+)$/.exec(s);
      if (!m) throw new Error('Expected name=expression ("' + s + '")');
      if (Object.prototype.hasOwnProperty.call(out, m[1])) throw new Error('Duplicate variable "' + m[1] + '"');
      out[m[1]] = m[2].trim();
    }
    return ExprEval.resolveBindings(out);
  }

  // Evaluate one field. Options: vars, label, unit, integer, min, max, and
  // `blank` (value returned for empty text; without it empty is an error).
  function evalField(raw, opt) {
    opt = opt || {};
    const src = raw == null ? '' : String(raw).trim();
    if (!src) {
      if (Object.prototype.hasOwnProperty.call(opt, 'blank')) return opt.blank;
      throw new Error(opt.label ? opt.label + ': enter a number or expression' : 'Enter a number or expression');
    }
    const v = ExprEval.evaluate(src, opt.vars || {});
    if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error('Result is not a finite number');
    const x = opt.integer ? Math.round(v) : v;
    const unit = opt.unit || '';
    if (Number.isFinite(opt.min) && Number.isFinite(opt.max)) {
      if (x < opt.min || x > opt.max) throw new Error((opt.label || 'Value') + ' must be between ' + opt.min + ' and ' + opt.max + unit);
    } else if (Number.isFinite(opt.min) && x < opt.min) {
      throw new Error((opt.label || 'Value') + ' must be at least ' + opt.min + unit);
    } else if (Number.isFinite(opt.max) && x > opt.max) {
      throw new Error((opt.label || 'Value') + ' must be at most ' + opt.max + unit);
    }
    return x;
  }

  return { parseBindings, evalField };
});
