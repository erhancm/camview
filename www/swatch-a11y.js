/* CAMView — accessible names and arrow navigation for colour swatches.
 * Pure helpers: palette swatch names ("Colour Red, #ff0000"), "Other"
 * swatch names that include the current value, and a next-index model for
 * the 17-column palette grid. Loaded as a classic script (window.SwatchA11y)
 * and via require() in tests. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SwatchA11y = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // The 16 classic palette colours people know by name.
  const NAMES = {
    '#000000': 'Black', '#000080': 'Navy', '#008000': 'Green', '#008080': 'Teal',
    '#800000': 'Maroon', '#800080': 'Purple', '#808000': 'Olive', '#808080': 'Gray',
    '#c0c0c0': 'Silver', '#0000ff': 'Blue', '#00ff00': 'Lime', '#00ffff': 'Aqua',
    '#ff0000': 'Red', '#ff00ff': 'Fuchsia', '#ffff00': 'Yellow', '#ffffff': 'White',
  };

  function norm(c) { return String(c == null ? '' : c).trim().toLowerCase(); }

  function colourName(hex) {
    return NAMES[norm(hex)] || null;
  }

  // Spoken name for one palette swatch. 'off' is the × swatch that makes the
  // active paint colour "hide" instead of a colour.
  function paletteLabel(c) {
    if (c === 'off') return 'Hidden, no colour';
    const hex = norm(c);
    if (!hex) return 'Colour, not set';
    const n = colourName(hex);
    return n ? 'Colour ' + n + ', ' + hex : 'Colour ' + hex;
  }

  // Spoken name for a swatch that paints one specific thing (background,
  // selection, BOARD/DRILL/KEEPOUT layer) with the selected colour. The
  // current value is included so the state is audible before pressing it.
  function otherLabel(name, colour) {
    const hex = norm(colour);
    return String(name || 'Item') + ' colour, currently ' + (hex || 'not set');
  }

  function otherTitle(name) {
    return 'Apply the selected colour to ' + String(name || 'this item');
  }

  // One arrow / Home / End step inside a palette laid out in `cols` columns.
  // Returns the new index, or null at an edge (focus stays put, no wrap).
  function nextPalIndex(index, key, count, cols) {
    if (!(count > 0) || index < 0 || index >= count) return null;
    let n = index;
    if (key === 'ArrowRight') n = Math.min(index + 1, count - 1);
    else if (key === 'ArrowLeft') n = Math.max(index - 1, 0);
    else if (key === 'ArrowDown') n = Math.min(index + (cols || 1), count - 1);
    else if (key === 'ArrowUp') n = Math.max(index - (cols || 1), 0);
    else if (key === 'Home') n = 0;
    else if (key === 'End') n = count - 1;
    else return null;
    return n === index ? null : n;
  }

  return { colourName, paletteLabel, otherLabel, otherTitle, nextPalIndex };
});
