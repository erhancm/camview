'use strict';
// Touch gestures, shared by the 2D canvas, the export preview and the
// testpoint map. The geometry is pure, so it is tested without a browser
// (test/gestures.test.js); the DOM helper only binds pointer events.
(function (root) {
  function clamp(v, a, b) { return Math.min(Math.max(v, a), b); }

  // Zoom about a screen point: the world point under (cx, cy) stays put.
  function zoomAt(view, factor, cx, cy, min, max) {
    const s = clamp(view.s * factor, min, max), k = s / view.s;
    return { s, ox: cx - (cx - view.ox) * k, oy: cy - (cy - view.oy) * k };
  }

  // Two-finger pinch and pan in one step: the world point under the first
  // midpoint lands under the current midpoint, scaled by the finger spread.
  function pinchView(start, mid0, mid1, d0, d1, min, max) {
    const s = clamp(start.s * (d1 / Math.max(d0, 1)), min, max), k = s / start.s;
    return { s, ox: mid1[0] - (mid0[0] - start.ox) * k, oy: mid1[1] - (mid0[1] - start.oy) * k };
  }

  // Pinch, pan and twist in one step. Rotation is about the screen point, so
  // the world point under the first midpoint lands under the current one.
  function pinchViewRot(start, mid0, mid1, d0, d1, rot1, min, max) {
    const s = clamp(start.s * (d1 / Math.max(d0, 1)), min, max), k = s / start.s;
    let da = rot1 - (start.rot || 0);
    while (da > Math.PI) da -= 2 * Math.PI;
    while (da < -Math.PI) da += 2 * Math.PI;
    const c = Math.cos(da), si = Math.sin(da);
    const dx = mid0[0] - start.ox, dy = mid0[1] - start.oy;
    return { s, rot: rot1, ox: mid1[0] - k * (c * dx - si * dy), oy: mid1[1] - k * (si * dx + c * dy) };
  }

  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const midpoint = (a, b) => [(a.x + b.x) / 2, (a.y + b.y) / 2];
  const angleBetween = (a, b) => Math.atan2(b.y - a.y, b.x - a.x);
  function angleDelta(a, b) {
    let d = b - a;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    return d;
  }

  // Two taps close in time and place: the second one means "zoom to".
  class TapTracker {
    constructor(maxDelay = 350, maxDist = 32) { this.maxDelay = maxDelay; this.maxDist = maxDist; this.last = null; }
    tap(x, y, t = performance.now()) {
      const p = this.last;
      this.last = { x, y, t };
      return !!(p && t - p.t <= this.maxDelay && Math.hypot(x - p.x, y - p.y) <= this.maxDist);
    }
    reset() { this.last = null; }
  }

  // Long press on a touch surface: fires once when the finger stays put for
  // `delay` ms; moving past `slop` px cancels it. Mouse pointers are ignored.
  function onLongPress(el, handler, opts = {}) {
    const delay = opts.delay || 550, slop = opts.slop || 8;
    let timer = null, start = null;
    const clear = () => { clearTimeout(timer); timer = null; start = null; };
    const down = e => {
      if (e.pointerType === 'mouse' || (opts.button != null && e.button !== opts.button)) return;
      clear();
      start = { x: e.clientX, y: e.clientY, target: e.target };
      timer = setTimeout(() => { const s = start; clear(); if (s) handler(s.x, s.y, s.target); }, delay);
    };
    const move = e => {
      if (!start) return;
      if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > slop) clear();
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    for (const t of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(t, clear);
    return clear;
  }

  root.Gestures = { clamp, zoomAt, pinchView, pinchViewRot, distance, midpoint, angleBetween, angleDelta, TapTracker, onLongPress };
})(window);
