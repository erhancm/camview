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
