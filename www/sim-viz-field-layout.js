/* CAMView — layout helpers for the field-map canvas annotations: fitting a
 * title to its width and choosing a label position that does not overlap the
 * labels already drawn. Pure geometry over a measureText callback, so it runs
 * unchanged in the browser and under node:test. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SimVizFieldLayout = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function boxAt(cx, cy, w, h) {
    return { x0: cx - w / 2, y0: cy - h / 2, x1: cx + w / 2, y1: cy + h / 2 };
  }

  function overlaps(a, b, gap) {
    const g = gap || 0;
    return !(a.x1 + g <= b.x0 || b.x1 + g <= a.x0 || a.y1 + g <= b.y0 || b.y1 + g <= a.y0);
  }

  function inside(box, bounds) {
    return box.x0 >= bounds.x0 && box.y0 >= bounds.y0 && box.x1 <= bounds.x1 && box.y1 <= bounds.y1;
  }

  // First candidate centre whose w x h box fits the bounds and misses every
  // label in `placed`, or null when every candidate collides.
  function pickLabel(candidates, w, h, placed, bounds, gap) {
    for (const c of candidates || []) {
      const box = boxAt(c[0], c[1], w, h);
      if (!inside(box, bounds)) continue;
      if ((placed || []).some(p => overlaps(box, p, gap == null ? 2 : gap))) continue;
      return { x: c[0], y: c[1], box: box };
    }
    return null;
  }

  // Largest font size in [minSize, maxSize] whose text fits maxWidth; if even
  // the minimum size is too wide, truncate with a single ellipsis. fontFor(size)
  // returns the CSS font string.
  function fitFont(ctx, text, maxWidth, fontFor, maxSize, minSize) {
    const str = String(text == null ? '' : text);
    let size = maxSize;
    const widthAt = (t, s) => {
      ctx.font = fontFor(s);
      const m = typeof ctx.measureText === 'function' ? ctx.measureText(t) : null;
      return m && Number.isFinite(m.width) ? m.width : 0;
    };
    while (size > minSize && widthAt(str, size) > maxWidth) size = Math.max(minSize, size - 0.5);
    if (widthAt(str, size) <= maxWidth) return { text: str, size: size };
    let lo = 0, hi = str.length;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (widthAt(str.slice(0, mid) + '\u2026', size) <= maxWidth) lo = mid; else hi = mid - 1;
    }
    return { text: lo > 0 ? str.slice(0, lo) + '\u2026' : '', size: size };
  }

  return { boxAt: boxAt, overlaps: overlaps, inside: inside, pickLabel: pickLabel, fitFont: fitFont };
});
