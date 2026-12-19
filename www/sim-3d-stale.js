/* CAMView — sim-3d-stale: whether a 3D full-wave result still matches its inputs.
 *
 * Pure (no DOM) so the 3D panel and the unit tests share one rule. A stored
 * solve key is compared with the key built from the current target, design,
 * stackup, ports, band and solver settings; a result is stale when they differ.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Sim3DStale = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const STALE_TEXT = 'The target, stackup, ports or solver settings no longer match the 3D result below.';

  function keyOf(parts) {
    if (!Array.isArray(parts)) return '';
    return parts.map(v => (v == null ? '' : String(v))).join('|');
  }

  function isStale(hasResult, solvedKey, currentKey) {
    if (!hasResult) return false;
    if (!solvedKey || !currentKey) return true;
    return solvedKey !== currentKey;
  }

  return { STALE_TEXT, keyOf, isStale };
});
