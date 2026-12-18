/* CAMView — rf-calc-vars: shared named variables for the RF calculator.
 * Parses "f0=2.45; h=1.53; z2=4*z0" into resolved numbers and evaluates
 * calculator fields as plain numbers or formulas over those variables.
 * Reuses the panel expression grammar (PanelExpr.parseBindings/evalField)
 * so panels and RF calculators accept the same syntax and error wording.
 *
 * No DOM or dependencies; classic script (window.RfCalcVars) and require().
 */
(function (root, factory) {
  const PE = (root && root.PanelExpr) || (typeof require === 'function' ? require('./panel-expr.js') : null);
  const api = factory(PE);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RfCalcVars = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (PanelExpr) {
  'use strict';

  // Parse a variable list. Returns { vars, error } and never throws, so the
  // UI can show one inline message while the user is still typing.
  function parse(text) {
    const src = String(text == null ? '' : text).trim();
    if (!src) return { vars: {}, error: '' };
    try {
      return { vars: PanelExpr.parseBindings(src), error: '' };
    } catch (e) {
      return { vars: {}, error: e && e.message ? e.message : String(e) };
    }
  }

  // Evaluate a field value with shared variables; throws on bad syntax,
  // unknown names or a non-finite result (message comes from PanelExpr).
  function evalField(raw, vars) {
    return PanelExpr.evalField(raw, { vars: vars || {} });
  }

  return { parse, evalField };
});
