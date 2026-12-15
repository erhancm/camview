/* CAMView — accessible names for the Display Colors grid checkboxes.
 * A column of identical "Layer on/off" checkboxes gives a screen reader user
 * no way to tell the rows apart, so every name carries the layer's number and
 * name. Loaded as a classic script (window.LayerLabels) and via require(). */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.LayerLabels = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // "5: F.Cu" — the number is skipped when the name already is the number
  // (pseudo layers) or missing entirely.
  function layerName(layer) {
    const num = layer && layer.num != null ? String(layer.num).trim() : '';
    const name = layer && layer.name ? String(layer.name).trim() : '';
    if (!num) return name || 'layer';
    if (!name || name === num) return num;
    return num + ': ' + name;
  }

  // The row checkbox in the colour grid: the name is the thing it switches.
  function layerCheckbox(layer) {
    const id = layerName(layer);
    return { label: 'Layer ' + id, title: 'Show or hide layer ' + id };
  }

  // The header checkbox that shows one object type on every layer.
  function typeCheckbox(type) {
    const name = type && type.name ? String(type.name).trim() : 'object type';
    return { label: 'Show ' + name + ' on all layers', title: 'Show ' + name + ' on all layers' };
  }

  return { layerName, layerCheckbox, typeCheckbox };
});
