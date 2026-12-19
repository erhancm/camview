// Section selection for the 3D view and STEP export.
//
// A section is an axis-aligned rectangle in the design's own millimetres,
// {x0, y0, x1, y1}. The 3D view clips its scene to it (four clipping planes in
// board-local model units) and the STEP export cuts every solid to the same
// rectangle, keeping the design coordinates so the section lines up in CAD.

// The rectangle through two corner points (any order), or null when it is
// degenerate or not finite. minSize is in millimetres.
export function sectionRect(a, b, minSize = 0.05) {
  if (!a || !b || !['x', 'y'].every(k => Number.isFinite(a[k]) && Number.isFinite(b[k]))) return null;
  const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x);
  const y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y);
  if (x1 - x0 < minSize || y1 - y0 < minSize) return null;
  return { x0, y0, x1, y1 };
}

// Outcome of a mouse/touch drag from point a to point b: the accepted section
// rectangle, or a plain-language message when both points are valid but the
// dragged area is below the minimum size (a tap-like drag). A missing point
// gives neither, since the ray missed the board plane.
export function sectionDragOutcome(a, b, minSize = 0.05) {
  const rect = sectionRect(a, b, minSize);
  if (rect) return { rect, message: '' };
  if (!a || !b || !['x', 'y'].every(k => Number.isFinite(a[k]) && Number.isFinite(b[k]))) return { rect: null, message: '' };
  const ms = Number.isFinite(minSize) && minSize > 0 ? minSize : 0.05;
  return { rect: null, message: `The selected area is too small (minimum ${ms} mm in both directions); drag a larger rectangle over the board.` };
}

// Board-local model coordinates for a section in design mm: the board is
// centred at (cx, cy) design mm and 1 design mm is k model units.
export function sectionLocal(rect, k, cx, cy) {
  return {
    x0: (rect.x0 - cx) * k, y0: (rect.y0 - cy) * k,
    x1: (rect.x1 - cx) * k, y1: (rect.y1 - cy) * k,
  };
}

// Four clipping planes (three.js Plane form: normal + constant, distance >= 0
// is kept) bounding the section in board-local coordinates.
export function sectionPlanes(rect, k, cx, cy) {
  const r = sectionLocal(rect, k, cx, cy), n = (x, y, c) => ({ normal: [x, y, 0], constant: c });
  return [n(1, 0, -r.x0), n(-1, 0, r.x1), n(0, 1, -r.y0), n(0, -1, r.y1)];
}

// A section as the STEP plan's clip rectangle, normalised and finite, or null.
export function sectionClip(sec) {
  if (!sec || !['x0', 'y0', 'x1', 'y1'].every(k => Number.isFinite(sec[k]))) return null;
  const x0 = Math.min(sec.x0, sec.x1), x1 = Math.max(sec.x0, sec.x1);
  const y0 = Math.min(sec.y0, sec.y1), y1 = Math.max(sec.y0, sec.y1);
  if (!(x1 > x0) || !(y1 > y0)) return null;
  return { x0, y0, x1, y1 };
}

// Editable form of a section: position of the lower-left corner and size, in
// design millimetres, or null for a missing/invalid rectangle. Inverse of
// sectionFromFields().
export function sectionFields(rect) {
  if (!rect || !['x0', 'y0', 'x1', 'y1'].every(k => Number.isFinite(rect[k]))) return null;
  if (!(rect.x1 > rect.x0) || !(rect.y1 > rect.y0)) return null;
  return { x: rect.x0, y: rect.y0, w: rect.x1 - rect.x0, h: rect.y1 - rect.y0 };
}

// Section rectangle from typed x, y, width and height (millimetres), or null
// when a value is missing/non-finite or the size is under minSize. Negative
// positions are allowed: the design origin need not be inside the board.
export function sectionFromFields(f, minSize = 0.05) {
  if (!f || !['x', 'y', 'w', 'h'].every(k => Number.isFinite(f[k]))) return null;
  const ms = Number.isFinite(minSize) && minSize > 0 ? minSize : 0;
  if (!(f.w >= ms && f.h >= ms) || !(f.w > 0 && f.h > 0)) return null;
  const x1 = f.x + f.w, y1 = f.y + f.h;
  if (!Number.isFinite(x1) || !Number.isFinite(y1)) return null;
  return { x0: f.x, y0: f.y, x1, y1 };
}

// One keyboard step of an editable section field: kind is 'x'|'y'|'w'|'h',
// dir is +1 (ArrowUp) or -1 (ArrowDown), step in millimetres. Width and height
// never drop below minSize; the result is rounded to 3 decimals (the fields'
// display precision) to drop float noise (0.1 + 0.2). Returns null for
// non-finite or invalid input.
export function stepSectionValue(kind, value, dir, step = 0.1, minSize = 0.05) {
  if (!Number.isFinite(value) || !Number.isFinite(step) || step <= 0) return null;
  if (dir !== 1 && dir !== -1) return null;
  if (!['x', 'y', 'w', 'h'].includes(kind)) return null;
  let v = Math.round((value + dir * step) * 1e3) / 1e3;
  if ((kind === 'w' || kind === 'h') && Number.isFinite(minSize) && minSize > 0 && v < minSize) v = minSize;
  return Number.isFinite(v) ? v : null;
}

// Plain-language position and size for a screen reader, in design
// millimetres. Empty string when there is no valid section to describe.
export function sectionStatusText(rect) {
  const f = sectionFields(rect);
  if (!f) return '';
  const n = v => String(Math.round(v * 1000) / 1000);
  return `Section X ${n(f.x)}, Y ${n(f.y)}, width ${n(f.w)}, height ${n(f.h)} millimetres.`;
}

// Announcement when the section is removed, so the live region no longer
// repeats the rectangle that is no longer selected.
export const SECTION_CLEARED_TEXT = 'Section cleared.';

// The eight resize grips of a section rectangle: four corners and four edge
// midpoints, placed by fraction of the rectangle (0 = min edge, 1 = max edge).
export const SECTION_HANDLES = Object.freeze({
  nw: { fx: 0, fy: 1 }, n: { fx: 0.5, fy: 1 }, ne: { fx: 1, fy: 1 }, e: { fx: 1, fy: 0.5 },
  se: { fx: 1, fy: 0 }, s: { fx: 0.5, fy: 0 }, sw: { fx: 0, fy: 0 }, w: { fx: 0, fy: 0.5 },
});

// Design-mm positions of the resize grips for a section rectangle.
export function sectionHandlePoints(rect) {
  return Object.keys(SECTION_HANDLES).map(id => {
    const { fx, fy } = SECTION_HANDLES[id];
    return { id, x: rect.x0 + fx * (rect.x1 - rect.x0), y: rect.y0 + fy * (rect.y1 - rect.y0) };
  });
}

// Drag one grip to design-mm point pt: the edges that grip owns follow the
// pointer while the opposite edges stay put; the rectangle keeps at least
// minSize in both directions (a grip dragged past the far edge stops there).
export function resizeSection(rect, handle, pt, minSize = 0.05) {
  const h = typeof handle === 'string' ? SECTION_HANDLES[handle] : handle;
  if (!rect || !h || !pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) return null;
  let x0 = Math.min(rect.x0, rect.x1), x1 = Math.max(rect.x0, rect.x1);
  let y0 = Math.min(rect.y0, rect.y1), y1 = Math.max(rect.y0, rect.y1);
  if (![x0, y0, x1, y1].every(Number.isFinite)) return null;
  if (h.fx === 0) x0 = Math.min(pt.x, x1 - minSize);
  else if (h.fx === 1) x1 = Math.max(pt.x, x0 + minSize);
  if (h.fy === 0) y0 = Math.min(pt.y, y1 - minSize);
  else if (h.fy === 1) y1 = Math.max(pt.y, y0 + minSize);
  if (!(x1 - x0 >= minSize - 1e-9 && y1 - y0 >= minSize - 1e-9)) return null;
  return { x0, y0, x1, y1 };
}
