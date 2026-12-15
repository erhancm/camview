/* CAMView — keyboard navigation model for the Display Colors grid.
 * Pure helpers: map a focused cell coordinate (r = 0 for the column-header
 * row, 1..N for layer rows; c = 0 for the layer-name cell, 1..M for object
 * types) plus a key event to a move target or a paint/hide action. Loaded as
 * a classic script (window.DCGridKeys) and via require(). */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DCGridKeys = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const TYPES = ['column', 'row', 'cell'];

  // What a coordinate addresses: a column header, a row label, or one cell.
  function targetType(r, c) {
    if (r === 0) return 'column';
    if (c === 0) return 'row';
    return 'cell';
  }

  function minCol(r) { return r === 0 ? 1 : 0; }

  // Clamp a remembered coordinate into a grid with `rows` layer rows and
  // `cols` object-type columns.
  function clamp(r, c, rows, cols) {
    r = r < 0 || rows < 0 ? 0 : Math.min(r, rows);
    c = c < 0 ? minCol(r) : Math.min(c, cols);
    return { r, c: Math.max(c, minCol(r)) };
  }

  // One arrow / Home / End step. Returns the new coordinate, or null when the
  // edge is reached (the grid stays put, focus does not wrap around).
  function move(pos, key, rows, cols) {
    const r = pos.r, c = pos.c;
    let nr = r, nc = c;
    if (key === 'ArrowRight') nc = Math.min(c + 1, cols);
    else if (key === 'ArrowLeft') nc = Math.max(c - 1, minCol(r));
    else if (key === 'ArrowDown') nr = Math.min(r + 1, rows);
    else if (key === 'ArrowUp') nr = Math.max(r - 1, 0);
    else if (key === 'Home') nc = minCol(r);
    else if (key === 'End') nc = cols;
    else return null;
    nc = Math.max(nc, minCol(nr));
    if (nr === r && nc === c) return null;
    return { r: nr, c: nc };
  }

  // Translate a keydown into a grid action. Enter/Space paint with the selected
  // colour, Shift+Enter and Delete/Backspace hide, arrows/Home/End move.
  function actionFor(event) {
    const key = event && event.key;
    if (key === 'Enter' || key === ' ' || key === 'Spacebar') {
      return { type: event.shiftKey ? 'hide' : 'paint' };
    }
    if (key === 'Delete' || key === 'Backspace') return { type: 'hide' };
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(key)) {
      return { type: 'move', key };
    }
    return null;
  }

  // Spoken / status-line wording after a keyboard paint or hide.
  function announce(kind, layerName, typeName, colour) {
    const hidden = !colour || colour === 'off';
    const state = hidden ? 'hidden' : 'painted ' + colour;
    if (kind === 'column') return 'All layers, ' + typeName + ': ' + state;
    if (kind === 'row') return 'Layer ' + layerName + ', all object types: ' + state;
    return 'Layer ' + layerName + ', ' + typeName + ': ' + state;
  }

  // Accessible names for focusable grid cells.
  function cellLabel(layerName, typeName, count, colour) {
    const state = colour ? 'painted ' + colour : 'hidden';
    return 'Layer ' + layerName + ', ' + typeName + ': ' + (count || 0) + ' item(s), ' + state;
  }
  function rowLabel(layerName) {
    return 'Layer ' + layerName + ', paint or hide all object types';
  }
  function columnLabel(typeName) {
    return typeName + ', paint or hide on all layers';
  }

  return { targetType, clamp, move, actionFor, announce, cellLabel, rowLabel, columnLabel, TYPES };
});
