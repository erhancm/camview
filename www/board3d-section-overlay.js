// Screen-space overlay for the 3D section: a thick two-tone outline, eight
// resize grips and a live mm size badge. Everything is positioned in CSS
// pixels from projected board points, so the outline stays the same visual
// thickness at any zoom and the grips are grabbable from any camera angle.
import { SECTION_HANDLES, sectionHandlePoints, resizeSection } from './board3d-section.js?v=20261217b';

const HANDLE_TITLES = { nw: 'top left', n: 'top', ne: 'top right', e: 'right', se: 'bottom right', s: 'bottom', sw: 'bottom left', w: 'left' };

export function createSectionOverlay({ host, canvas, project, toBoard, getRect, setRect }) {
  const root = document.createElement('div');
  root.id = 'secOverlay'; root.hidden = true; root.setAttribute('aria-hidden', 'true');
  root.innerHTML =
    '<svg id="secSvg" aria-hidden="true">' +
      '<polygon id="secCase" points=""/><polygon id="secLine" points=""/></svg>' +
    '<div id="secSize"></div>' +
    Object.keys(SECTION_HANDLES).map(id => `<div class="secH h-${id}" data-h="${id}" title="${HANDLE_TITLES[id]}"></div>`).join('');
  host.appendChild(root);
  const svg = root.querySelector('#secSvg'), caseP = root.querySelector('#secCase'), lineP = root.querySelector('#secLine');
  const badge = root.querySelector('#secSize');
  const handles = Array.from(root.querySelectorAll('.secH'));
  let drag = null, shown = false;

  const origin = () => {
    const c = canvas.getBoundingClientRect(), h = host.getBoundingClientRect();
    return { ox: c.left - h.left, oy: c.top - h.top, w: c.width, h: c.height };
  };

  function hide() {
    if (shown) { root.hidden = true; shown = false; }
  }

  function place() {
    const rect = getRect();
    if (!rect) { hide(); return; }
    const o = origin();
    if (o.w < 2 || o.h < 2) { hide(); return; }
    const corners = [[rect.x0, rect.y0], [rect.x1, rect.y0], [rect.x1, rect.y1], [rect.x0, rect.y1]].map(([x, y]) => project(x, y));
    if (corners.some(p => !p || !Number.isFinite(p.x) || !Number.isFinite(p.y))) { hide(); return; }
    const pts = corners.map(p => `${(o.ox + p.x).toFixed(1)},${(o.oy + p.y).toFixed(1)}`).join(' ');
    caseP.setAttribute('points', pts); lineP.setAttribute('points', pts);
    svg.setAttribute('width', o.w); svg.setAttribute('height', o.h);
    svg.style.left = o.ox + 'px'; svg.style.top = o.oy + 'px';
    for (const h of handles) {
      const def = SECTION_HANDLES[h.dataset.h];
      const p = project(rect.x0 + def.fx * (rect.x1 - rect.x0), rect.y0 + def.fy * (rect.y1 - rect.y0));
      if (!p) continue;
      h.style.left = (o.ox + p.x) + 'px'; h.style.top = (o.oy + p.y) + 'px';
    }
    badge.textContent = `${(rect.x1 - rect.x0).toFixed(1)} × ${(rect.y1 - rect.y0).toFixed(1)} mm`;
    const meanX = corners.reduce((s, p) => s + p.x, 0) / 4 + o.ox;
    const topY = Math.min(...corners.map(p => p.y)) + o.oy;
    const bw = badge.offsetWidth || 90;
    badge.style.left = Math.max(4, Math.min(o.ox + o.w - bw - 4, meanX - bw / 2)) + 'px';
    badge.style.top = Math.max(4, topY - 26) + 'px';
    if (!shown) { root.hidden = false; shown = true; }
  }

  host.addEventListener('pointerdown', e => {
    const h = e.target && e.target.closest ? e.target.closest('.secH') : null;
    if (!h || e.button !== 0) return;
    const rect = getRect(); if (!rect) return;
    e.preventDefault(); e.stopPropagation();
    drag = { id: h.dataset.h, el: h, pointerId: e.pointerId };
    try { h.setPointerCapture(e.pointerId); } catch (err) { /* older pointer events */ }
  }, true);
  host.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    e.preventDefault();
    const p = toBoard(e.clientX, e.clientY), cur = getRect();
    if (!p || !cur) return;
    const next = resizeSection(cur, drag.id, p);
    if (!next) return;
    if (next.x0 !== cur.x0 || next.y0 !== cur.y0 || next.x1 !== cur.x1 || next.y1 !== cur.y1) setRect(next);
  });
  const end = e => {
    if (!drag || (e.pointerId != null && e.pointerId !== drag.pointerId)) return;
    try { drag.el.releasePointerCapture(drag.pointerId); } catch (err) { /* not captured */ }
    drag = null;
  };
  host.addEventListener('pointerup', end);
  host.addEventListener('pointercancel', end);

  return { place, hide, visible: () => shown, dragging: () => !!drag };
}
