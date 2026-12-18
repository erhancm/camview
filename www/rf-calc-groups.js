/* CAMView — rf-calc-groups: grouping for the RF calculator picker.
 * RayRF parity: the studio rail shows one calculator group at a time instead
 * of stacking every calculator in one tall column. Pure data + lookup so the
 * picker markup, visibility toggle and history recall share one source of
 * truth; classic script (window.RfCalcGroups) and require() in Node.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RfCalcGroups = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const GROUPS = [
    { id: 'impedance', label: 'Impedance & wavelength' },
    { id: 'antenna', label: 'Antennas' },
    { id: 'match', label: 'Quarter-wave match' },
    { id: 'microstrip', label: 'Microstrip' },
    { id: 'sweep', label: 'Sweeps' },
    { id: 'solve', label: 'Z₀ solver' },
    { id: 'field', label: 'Field view' },
  ];
  // History kinds (ST_CALC_RECALL keys) → group the result belongs to.
  const KIND_GROUP = {
    vswr: 'impedance', width: 'impedance', lambda: 'impedance',
    patch: 'antenna', ifa: 'antenna',
    qwt: 'match',
    ms: 'microstrip', embedded: 'microstrip',
    sweep: 'sweep', varsweep: 'sweep',
    solve: 'solve',
    field: 'field',
  };
  const isGroup = id => GROUPS.some(g => g.id === id);
  const groupForKind = kind => KIND_GROUP[kind] || '';
  return { GROUPS, KIND_GROUP, isGroup, groupForKind };
});
