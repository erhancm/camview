/* CAMView — rf-calc-vartable: Name/Value/Min/Max variable rows for the RF
 * calculator (RayRF Variable Studio parity). Rows serialise to the same
 * "name=expr; ..." syntax the old single-line box used, and optional Min/Max
 * bounds are evaluated with the shared expression grammar so they can seed
 * sweep ranges and reject out-of-range values.
 *
 * Pure, DOM-free; classic script (window.RfCalcVarTable) and require().
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RfCalcVarTable = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MAX_ROWS = 32;
  const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
  const clean = v => String(v == null ? '' : v).trim();

  function normalizeRows(rows) {
    const out = [];
    if (!Array.isArray(rows)) return out;
    for (const r of rows) {
      if (!r || typeof r !== 'object') continue;
      out.push({ name: clean(r.name), value: clean(r.value), min: clean(r.min), max: clean(r.max) });
      if (out.length >= MAX_ROWS) break;
    }
    return out;
  }

  function activeRows(rows) {
    return normalizeRows(rows).filter(r => r.name || r.value || r.min || r.max);
  }

  // Split legacy "a=1; b=2*a" text back into editable rows without evaluating
  // (so expressions such as 2*a stay intact).
  function rowsFromText(text) {
    const out = [];
    for (const part of String(text == null ? '' : text).split(/[;\n]/)) {
      const item = part.trim();
      if (!item) continue;
      const eq = item.indexOf('=');
      if (eq < 0) out.push({ name: item, value: '', min: '', max: '' });
      else out.push({ name: item.slice(0, eq).trim(), value: item.slice(eq + 1).trim(), min: '', max: '' });
      if (out.length >= MAX_ROWS) break;
    }
    return out;
  }

  function textFromRows(rows) {
    const parts = [];
    for (const r of normalizeRows(rows)) {
      if (!r.name && !r.value) continue;
      parts.push(r.name + '=' + r.value);
    }
    return parts.join('; ');
  }

  // Validate rows and resolve their values and bounds. Returns
  // { vars, error, bounds, fieldErrors, rows }; on any error vars is empty so
  // calculator fields fail loudly instead of silently using bad inputs.
  function parse(rows, V) {
    const list = normalizeRows(rows);
    if (!V || typeof V.parse !== 'function' || typeof V.evalField !== 'function') {
      return { vars: {}, error: 'Variable parser not loaded.', bounds: {}, fieldErrors: [], rows: list };
    }
    const base = V.parse(textFromRows(list));
    if (base.error) {
      return { vars: {}, error: base.error, bounds: {}, fieldErrors: [], rows: list };
    }
    const vars = base.vars;
    const bounds = {};
    const fieldErrors = [];
    const active = list.map((r, i) => Object.assign({ i }, r))
      .filter(r => r.name || r.value || r.min || r.max);
    for (const r of active) {
      let boundError = false;
      const push = (field, message) => {
        fieldErrors.push({ row: r.i, field, message });
        if (field === 'min' || field === 'max') boundError = true;
      };
      if (!r.name) { push('name', 'Variable needs a name.'); continue; }
      if (!NAME_RE.test(r.name)) { push('name', `Invalid variable name "${r.name}".`); continue; }
      if (!r.value) push('value', `Variable "${r.name}" needs a value.`);
      const b = { min: null, max: null };
      for (const key of ['min', 'max']) {
        if (!r[key]) continue;
        try {
          const v = V.evalField(r[key], vars);
          if (!Number.isFinite(v)) throw new Error('Not a finite number');
          b[key] = v;
        } catch (e) {
          push(key, `"${r.name}" ${key}: ${e.message || e}`);
        }
      }
      if (b.min != null && b.max != null && b.min > b.max) {
        push('min', `"${r.name}" min ${b.min} is greater than max ${b.max}.`);
      } else if (Object.prototype.hasOwnProperty.call(vars, r.name)) {
        const val = vars[r.name];
        if (b.min != null && val < b.min) push('value', `"${r.name}" value ${val} is below min ${b.min}.`);
        else if (b.max != null && val > b.max) push('value', `"${r.name}" value ${val} is above max ${b.max}.`);
      }
      if (!boundError && (b.min != null || b.max != null)) bounds[r.name] = b;
    }
    if (fieldErrors.length) {
      return { vars: {}, error: fieldErrors[0].message, bounds, fieldErrors, rows: list };
    }
    return { vars, error: '', bounds, fieldErrors: [], rows: list };
  }

  return { MAX_ROWS, normalizeRows, activeRows, rowsFromText, textFromRows, parse };
});
