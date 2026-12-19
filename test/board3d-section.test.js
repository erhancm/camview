'use strict';
// 3D section selection: rectangle normalisation and clipping planes.
const test = require('node:test');
const assert = require('node:assert');
const load = () => import('../www/board3d-section.js');

test('sectionRect: normalises two corners, rejects degenerate and non-finite input', async () => {
  const { sectionRect } = await load();
  assert.deepStrictEqual(sectionRect({ x: 30, y: 25 }, { x: 10, y: 5 }), { x0: 10, y0: 5, x1: 30, y1: 25 });
  assert.strictEqual(sectionRect({ x: 10, y: 10 }, { x: 10.01, y: 20 }), null);
  assert.strictEqual(sectionRect({ x: NaN, y: 0 }, { x: 10, y: 10 }), null);
  assert.strictEqual(sectionRect(null, { x: 1, y: 1 }), null);
});

test('sectionDragOutcome: accepts a real rectangle and explains a too-small drag', async () => {
  const { sectionDragOutcome } = await load();
  assert.deepStrictEqual(sectionDragOutcome({ x: 30, y: 25 }, { x: 10, y: 5 }), { rect: { x0: 10, y0: 5, x1: 30, y1: 25 }, message: '' });
  const tiny = sectionDragOutcome({ x: 10, y: 10 }, { x: 10.02, y: 10.03 });
  assert.strictEqual(tiny.rect, null);
  assert.match(tiny.message, /too small/);
  assert.match(tiny.message, /0\.05 mm/);
  // a drag that missed the board plane has no message: there was no area to measure
  assert.deepStrictEqual(sectionDragOutcome(null, { x: 1, y: 1 }), { rect: null, message: '' });
  assert.deepStrictEqual(sectionDragOutcome({ x: 1, y: 1 }, { x: NaN, y: 2 }), { rect: null, message: '' });
  assert.match(sectionDragOutcome({ x: 0, y: 0 }, { x: 0.2, y: 0.2 }, 0.5).message, /0\.5 mm/);
});

test('sectionPlanes: four local planes that keep the section and clip outside points', async () => {
  const { sectionPlanes, sectionLocal } = await load();
  const rect = { x0: 10, y0: 20, x1: 30, y1: 50 }, k = 2, cx = 20, cy = 35;
  const loc = sectionLocal(rect, k, cx, cy);
  assert.deepStrictEqual(loc, { x0: -20, y0: -30, x1: 20, y1: 30 });
  const ps = sectionPlanes(rect, k, cx, cy);
  assert.strictEqual(ps.length, 4);
  const dist = (p, x, y) => p.normal[0] * x + p.normal[1] * y + p.normal[2] * 0 + p.constant;
  for (const [x, y] of [[-20, -30], [20, 30], [0, 0]]) assert.ok(ps.every(p => dist(p, x, y) >= -1e-9), `inside ${x},${y}`);
  assert.ok(ps.some(p => dist(p, -20.1, 0) < 0), 'left outside');
  assert.ok(ps.some(p => dist(p, 20.1, 0) < 0), 'right outside');
  assert.ok(ps.some(p => dist(p, 0, -30.1) < 0), 'bottom outside');
  assert.ok(ps.some(p => dist(p, 0, 30.1) < 0), 'top outside');
});

test('sectionClip: normalises and rejects empty rectangles', async () => {
  const { sectionClip } = await load();
  assert.deepStrictEqual(sectionClip({ x0: 12, y0: 8, x1: 2, y1: 1 }), { x0: 2, y0: 1, x1: 12, y1: 8 });
  assert.strictEqual(sectionClip({ x0: 2, y0: 1, x1: 2, y1: 3 }), null);
  assert.strictEqual(sectionClip({ x0: 2, y0: Infinity, x1: 5, y1: 3 }), null);
  assert.strictEqual(sectionClip(null), null);
});

test('sectionHandlePoints: eight grips at the corners and edge midpoints', async () => {
  const { sectionHandlePoints } = await load();
  const pts = sectionHandlePoints({ x0: 10, y0: 20, x1: 30, y1: 60 });
  assert.strictEqual(pts.length, 8);
  const at = Object.fromEntries(pts.map(p => [p.id, [p.x, p.y]]));
  assert.deepStrictEqual(at.nw, [10, 60]);
  assert.deepStrictEqual(at.n, [20, 60]);
  assert.deepStrictEqual(at.ne, [30, 60]);
  assert.deepStrictEqual(at.e, [30, 40]);
  assert.deepStrictEqual(at.se, [30, 20]);
  assert.deepStrictEqual(at.s, [20, 20]);
  assert.deepStrictEqual(at.sw, [10, 20]);
  assert.deepStrictEqual(at.w, [10, 40]);
});

test('resizeSection: corner moves two edges, edge grip moves one, opposite edges stay', async () => {
  const { resizeSection } = await load();
  const r = { x0: 10, y0: 20, x1: 30, y1: 60 };
  // east midpoint drags only the right edge; y stays untouched
  assert.deepStrictEqual(resizeSection(r, 'e', { x: 45, y: 999 }), { x0: 10, y0: 20, x1: 45, y1: 60 });
  // south midpoint drags only the bottom edge
  assert.deepStrictEqual(resizeSection(r, 's', { x: 999, y: 5 }), { x0: 10, y0: 5, x1: 30, y1: 60 });
  // north-west corner moves left and top edges
  assert.deepStrictEqual(resizeSection(r, 'nw', { x: 4, y: 70 }), { x0: 4, y0: 20, x1: 30, y1: 70 });
  // dragging a grip past the far side clamps at minSize instead of flipping
  assert.deepStrictEqual(resizeSection(r, 'w', { x: 100, y: 0 }, 0.05), { x0: 29.95, y0: 20, x1: 30, y1: 60 });
  assert.deepStrictEqual(resizeSection(r, 'ne', { x: -50, y: -50 }), { x0: 10, y0: 20, x1: 10.05, y1: 20.05 });
  // invalid input leaves the rectangle alone
  assert.strictEqual(resizeSection(r, 'bogus', { x: 1, y: 1 }), null);
  assert.strictEqual(resizeSection(null, 'n', { x: 1, y: 1 }), null);
  assert.strictEqual(resizeSection(r, 'n', { x: NaN, y: 1 }), null);
});

test('sectionFields / sectionFromFields: round-trip and reject bad numbers or tiny sizes', async () => {
  const { sectionFields, sectionFromFields } = await load();
  const rect = { x0: -3.5, y0: 12, x1: 20.25, y1: 40 };
  assert.deepStrictEqual(sectionFields(rect), { x: -3.5, y: 12, w: 23.75, h: 28 });
  assert.deepStrictEqual(sectionFromFields(sectionFields(rect)), rect);
  assert.deepStrictEqual(sectionFromFields({ x: 1, y: 2, w: 0.05, h: 0.05 }), { x0: 1, y0: 2, x1: 1.05, y1: 2.05 });
  assert.strictEqual(sectionFromFields({ x: 1, y: 2, w: 0.049, h: 5 }), null);
  assert.strictEqual(sectionFromFields({ x: 1, y: 2, w: -5, h: 5 }), null);
  assert.strictEqual(sectionFromFields({ x: 1, y: 2, w: NaN, h: 5 }), null);
  assert.strictEqual(sectionFromFields({ x: 1, y: 2, w: '10', h: 5 }), null);
  assert.strictEqual(sectionFromFields({ x: 1e308, y: 2, w: 1e308, h: 5 }), null);
  assert.strictEqual(sectionFields({ x0: 5, y0: 2, x1: 5, y1: 8 }), null);
  assert.strictEqual(sectionFields(null), null);
});

test('3D section panel exposes X/Y/W/H fields wired to the section rectangle', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const html = fs.readFileSync(path.join(__dirname, '..', 'www', 'index.html'), 'utf8');
  const js = fs.readFileSync(path.join(__dirname, '..', 'www', 'board3d.js'), 'utf8');
  for (const id of ['secFields', 'secX', 'secY', 'secW', 'secH', 'secErr', 'secWarn']) assert.match(html, new RegExp('id="' + id + '"'));
  assert.match(html, /<fieldset id="secFields"[^>]*disabled[^>]*hidden/);
  assert.match(js, /from '\.\/board3d-section\.js\?v=[^']+'/);
  assert.match(js, /function syncSectionFields\(\)/);
  assert.match(js, /function applySectionFields\(\)/);
  assert.match(js, /sectionFromFields\(vals\)/);
  assert.match(js, /sectionDragOutcome\(a, b\)/);
  assert.match(js, /if \(message\) \{ const err = \$\('secErr'\)/);
  assert.match(js, /sectionHasMaterial\(sectionLocal\(section/);
});

test('section edits keep the preview checkbox setting: only the checkbox turns the preview on or off', () => {
  const fs = require('node:fs'), path = require('node:path');
  const js = fs.readFileSync(path.join(__dirname, '..', 'www', 'board3d.js'), 'utf8');
  // the checkbox handler is the runtime writer of sectionPreview
  assert.match(js, /\$\('chkSectionPreview'\)\.addEventListener\('change', e => \{ sectionPreview = e\.target\.checked; requestRender\(\);/);
  // drawing, dragging a handle, typing X/Y/W/H and Clear keep whatever the checkbox says
  for (const re of [
    /section\s*=\s*rect;\s*sectionPreview\s*=\s*true/,
    /section\s*=\s*r;\s*sectionPreview\s*=\s*true/,
    /section\s*=\s*out\.rect;\s*sectionPreview\s*=\s*true/,
    /section\s*=\s*null;\s*sectionPreview\s*=\s*true;\s*stopSectionDraw/,
  ]) assert.doesNotMatch(js, re);
});

test('stepSectionValue: Arrow steps by 0.1/1 mm, clamps W/H and rejects bad input', async () => {
  const { stepSectionValue } = await import('../www/board3d-section.js');
  assert.strictEqual(stepSectionValue('x', 1, 1), 1.1);
  assert.strictEqual(stepSectionValue('x', 1, 1, 1), 2);
  assert.strictEqual(stepSectionValue('y', -2.5, -1), -2.6);
  assert.strictEqual(stepSectionValue('x', 0.2, 1), 0.3); // no float noise
  assert.strictEqual(stepSectionValue('w', 0.1, -1), 0.05); // stops at minimum
  assert.strictEqual(stepSectionValue('h', 0.05, -1, 1, 0.2), 0.2);
  assert.strictEqual(stepSectionValue('w', 10, 1), 10.1);
  assert.strictEqual(stepSectionValue('x', 1, 0), null);
  assert.strictEqual(stepSectionValue('x', NaN, 1), null);
  assert.strictEqual(stepSectionValue('x', 1, 1, 0), null);
  assert.strictEqual(stepSectionValue('z', 1, 1), null);
});

test('section fields step with ArrowUp/ArrowDown and apply live', () => {
  const fs = require('node:fs'), path = require('node:path');
  const js = fs.readFileSync(path.join(__dirname, '..', 'www', 'board3d.js'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, '..', 'www', 'index.html'), 'utf8');
  assert.match(js, /import \{[^}]*stepSectionValue, sectionStatusText[^}]*\} from '\.\/board3d-section\.js\?v=[^']+'/);
  assert.match(js, /e\.key === 'ArrowUp' \|\| e\.key === 'ArrowDown'/);
  assert.match(js, /e\.shiftKey \? 1 : 0\.1/);
  assert.match(js, /stepSectionValue\(k, Number\.isFinite\(typed\) \? typed : cur\[k\], dir, step\)/);
  assert.match(js, /function stepSectionField\(el, k, dir, step\)/);
  assert.match(html, /id="secFields"[^>]*title="Arrow keys: 0\.1 mm; Shift\+Arrow: 1 mm"/);
});

test('sectionStatusText: plain-language position and size for screen readers', async () => {
  const { sectionStatusText } = await import('../www/board3d-section.js');
  assert.strictEqual(sectionStatusText({ x0: 10, y0: 10, x1: 40, y1: 30 }),
    'Section X 10, Y 10, width 30, height 20 millimetres.');
  assert.strictEqual(sectionStatusText({ x0: 0.30000000000000004, y0: -2.5, x1: 1.1, y1: 0.55 }),
    'Section X 0.3, Y -2.5, width 0.8, height 3.05 millimetres.');
  assert.strictEqual(sectionStatusText(null), '');
});

test('section keyboard edits announce the position and size once after settling', () => {
  const fs = require('node:fs'), path = require('node:path');
  const js = fs.readFileSync(path.join(__dirname, '..', 'www', 'board3d.js'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, '..', 'www', 'index.html'), 'utf8');
  assert.match(html, /<p id="secLive" class="sr-only" role="status" aria-live="polite" aria-atomic="true"><\/p>/);
  assert.match(js, /import \{[^}]*sectionStatusText[^}]*\} from '\.\/board3d-section\.js\?v=[^']+'/);
  assert.match(js, /const SECTION_LIVE_DELAY = 600;/);
  assert.match(js, /function scheduleSectionAnnounce\(\)/);
  assert.match(js, /const el = \$\('secLive'\)/);
  assert.match(js, /section = rect; stopSectionDraw\(\); updateSectionUI\(\); scheduleSectionAnnounce\(\);/);
});

test('drawing and clearing a section update the live status immediately', async () => {
  const fs = require('node:fs'), path = require('node:path');
  const js = fs.readFileSync(path.join(__dirname, '..', 'www', 'board3d.js'), 'utf8');
  const { SECTION_CLEARED_TEXT } = await import('../www/board3d-section.js');
  assert.strictEqual(SECTION_CLEARED_TEXT, 'Section cleared.');
  assert.match(js, /import \{[^}]*SECTION_CLEARED_TEXT[^}]*\} from '\.\/board3d-section\.js\?v=[^']+'/);
  assert.match(js, /if \(drawn\) announceSectionText\(sectionStatusText\(drawn\), true\);/);
  assert.match(js, /announceSectionText\(SECTION_CLEARED_TEXT, true\);/);
  assert.match(js, /function announceSectionText\(text, force = false\)/);
  assert.match(js, /sectionLiveText = text;\n\s+el\.textContent = text;/);
  // a redraw of the same rectangle must still be announced (force flag)
  assert.match(js, /function cancelSectionAnnounce\(\)/);
});

test('switching the design clears the section live status instead of keeping the old rectangle', () => {
  const fs = require('node:fs'), path = require('node:path');
  const js = fs.readFileSync(path.join(__dirname, '..', 'www', 'board3d.js'), 'utf8');
  assert.match(js, /if \(sectionModel !== snap\.model\) \{\n\s+sectionModel = snap\.model; section = null; sectionPreview = true;\n\s+clearSectionAnnouncement\(\);/);
  assert.match(js, /function clearSectionAnnouncement\(\) \{\n\s+cancelSectionAnnounce\(\);\n\s+sectionLiveText = '';\n\s+const el = \$\('secLive'\);\n\s+if \(el && el\.textContent\) el\.textContent = '';/);
});

test('closing the last design drops the stored section and clears its live status', () => {
  const fs = require('node:fs'), path = require('node:path');
  const js = fs.readFileSync(path.join(__dirname, '..', 'www', 'board3d.js'), 'utf8');
  const app = fs.readFileSync(path.join(__dirname, '..', 'www', 'app.js'), 'utf8');
  const app3d = fs.readFileSync(path.join(__dirname, '..', 'www', 'app-3d.js'), 'utf8');
  // the no-snapshot build clears the scene through one helper
  assert.match(js, /if \(!snap\) \{\n\s+clearDesignScene\(\);\n\s+showOverlay\('Open a design to see it in 3D\.', true\);\n\s+return;/);
  assert.match(js, /function clearDesignScene\(\) \{\n\s+disposeBoard\(\); board = null;\n\s+section = null; sectionPreview = true; sectionModel = null;\n\s+stopSectionDraw\(\);\n\s+renderer\.clippingPlanes = \[\];\n\s+clearSectionAnnouncement\(\);\n\s+updateSectionUI\(\);/);
  assert.match(js, /export function forgetDesign\(\) \{/);
  // a tab switch to an empty workspace forgets the hidden view as well
  assert.match(app, /if \(!variants\.primary\.model && view3d && typeof view3d\.forgetDesign === 'function'\) view3d\.forgetDesign\(\);/);
  assert.match(app3d, /if \(view3d\) \{\n\s+if \(!variants\.primary\.model && typeof view3d\.forgetDesign === 'function'\) view3d\.forgetDesign\(\);/);
});
