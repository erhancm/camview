'use strict';
// Keyboard look controls for the 3D view (board3d.js): which key asks for which
// view change, and the turn it makes. Pure data — no DOM, no three.js.
//
//   * Arrows swing the camera around the board in 15° steps: Left / Right move
//     it left / right, Up / Down raise / lower it.
//   * Shift with an arrow turns the view about the line of sight in 15° steps:
//     Left and Down anticlockwise, Right and Up clockwise.
//   * X and Y look straight at the board from its +X and +Y ends; Shift+X and
//     Shift+Y from the -X and -Y ends.
//
// A turn's axis is in camera coordinates (right = +X, up = +Y, towards the
// viewer = +Z) and is applied about the camera itself, so it needs no board
// frame: an angle about +Z rotates the picture clockwise on screen.
(function (root) {
  const ORBIT_DEG = 15, ROLL_DEG = 15;
  const turn = (axis, angleDeg) => ({ type: 'turn', axis, angleDeg });
  const swing = {
    ArrowLeft: turn([0, 1, 0], -ORBIT_DEG), ArrowRight: turn([0, 1, 0], ORBIT_DEG),
    ArrowUp: turn([1, 0, 0], -ORBIT_DEG), ArrowDown: turn([1, 0, 0], ORBIT_DEG),
  };
  const roll = {
    ArrowLeft: turn([0, 0, 1], -ROLL_DEG), ArrowDown: turn([0, 0, 1], -ROLL_DEG),
    ArrowRight: turn([0, 0, 1], ROLL_DEG), ArrowUp: turn([0, 0, 1], ROLL_DEG),
  };
  // key name (case-insensitive) + Shift -> action, or null for any other key
  function keyAction(key, shift) {
    const k = String(key);
    if (swing[k]) return shift ? roll[k] : swing[k];
    const lower = k.toLowerCase();
    if (lower === 'x' || lower === 'y') return { type: 'axis', axis: lower, sign: shift ? -1 : 1 };
    return null;
  }

  const api = { ORBIT_DEG, ROLL_DEG, keyAction };
  root.View3dKeys = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
