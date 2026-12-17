'use strict';
// RF structure picking for the simulation dialog: draw an area on the board
// and click ports onto copper. Lives in its own overlay over the canvas so the
// normal select/pan gestures are untouched while picking.
(function () {
  let ov = null, rect = null, badge = null, active = null;
  let start = null, moved = false, dialogWasOpen = false;
  let prevTarget = null;
  let pickHook = null;

  function unit() { return (typeof D !== 'undefined' && D) ? unitMM(D.units) : 1; }
  function ensure() {
    if (ov) return ov;
    const wrap = document.getElementById('canvasWrap');
    if (!wrap) return null;
    ov = document.createElement('div');
    ov.id = 'simPickOverlay';
    ov.hidden = true;
    ov.innerHTML = '<div id="simPickRect"></div><div id="simPickBadge"></div>';
    wrap.appendChild(ov);
    rect = ov.querySelector('#simPickRect');
    badge = ov.querySelector('#simPickBadge');
    ov.addEventListener('pointerdown', down);
    ov.addEventListener('pointermove', move);
    ov.addEventListener('pointerup', up);
    ov.addEventListener('pointercancel', cancel);
    return ov;
  }
  function local(e) {
    const r = cv.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }
  function mmAt(sx, sy) {
    const [wx, wy] = s2w(sx, sy);
    const k = unit();
    return [wx * k, wy * k];
  }
  function begin(mode) {
    if (!D || typeof s2w !== 'function') return;
    ensure();
    active = mode;
    start = null; moved = false;
    dialogWasOpen = !!(document.getElementById('simDialog') && document.getElementById('simDialog').open);
    prevTarget = null;
    try {
      const sel = document.getElementById('simTarget');
      if (sel && typeof simTargets !== 'undefined' && simTargets[+sel.value]) prevTarget = simTargets[+sel.value];
    } catch (err) { /* no dialog state */ }
    if (dialogWasOpen) document.getElementById('simDialog').close();
    ov.hidden = false;
    rect.hidden = true;
    badge.hidden = mode === 'region';
    badge.textContent = mode === 'port1' ? 'Click P1 on copper' : 'Click P2 on copper';
    if (mode === 'region') badge.hidden = true;
    cv.style.visibility = 'visible';
    requestAnimationFrame(() => { if (requestDraw) requestDraw(); });
  }
  function end(next) {
    if (!ov) return;
    ov.hidden = true;
    rect.hidden = true;
    active = null;
    if (pickHook) {
      const cb = pickHook; pickHook = null;
      try { cb(next || null); } catch (err) { /* the picker must not break the page */ }
      dialogWasOpen = false;
      return;
    }
    const shouldOpen = dialogWasOpen || !!(next && next.region);
    if (shouldOpen) {
      const dlg = document.getElementById('simDialog');
      if (dlg && !dlg.open) {
        const t = next || (prevTarget && prevTarget.type === 'region' ? { region: prevTarget.region }
          : prevTarget ? { net: prevTarget.net || null, item: prevTarget.item || null } : {});
        if (typeof openSimDialog === 'function') openSimDialog(t);
        else dlg.showModal();
      }
    }
    dialogWasOpen = false;
  }
  function cancel() { end(null); }
  function down(e) {
    if (!active) return;
    e.preventDefault(); e.stopPropagation();
    const [sx, sy] = local(e);
    start = [sx, sy, e.clientX, e.clientY];
    moved = false;
    if (active === 'region') {
      rect.style.left = sx + 'px'; rect.style.top = sy + 'px';
      rect.style.width = '0px'; rect.style.height = '0px';
      rect.hidden = false;
    }
    try { ov.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
  }
  function move(e) {
    if (!active || !start) return;
    const [sx, sy] = local(e);
    if (active === 'region') {
      const x0 = Math.min(start[0], sx), y0 = Math.min(start[1], sy);
      const w = Math.abs(sx - start[0]), h = Math.abs(sy - start[1]);
      rect.style.left = x0 + 'px'; rect.style.top = y0 + 'px';
      rect.style.width = w + 'px'; rect.style.height = h + 'px';
      if (w > 4 || h > 4) moved = true;
      const [ax, ay] = mmAt(start[0], start[1]), [bx, by] = mmAt(sx, sy);
      badge.hidden = false;
      badge.textContent = `RF area ${Math.abs(bx - ax).toFixed(2)} × ${Math.abs(by - ay).toFixed(2)} mm`;
      badge.style.left = Math.min(Math.max(8, e.clientX - ov.getBoundingClientRect().left + 8), 400) + 'px';
      badge.style.top = Math.max(8, e.clientY - ov.getBoundingClientRect().top + 8) + 'px';
    }
    return;
  }
  function snapPort(mmX, mmY) {
    const k = unit();
    const tol = Math.max(0.05, 14 / (view && view.s ? view.s : 5) * k);
    let best = null;
    const clampProj = (px, py, ax, ay, bx, by) => {
      const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
      let t = L2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / L2 : 0;
      t = Math.max(0, Math.min(1, t));
      const qx = ax + t * dx, qy = ay + t * dy;
      return { x: qx, y: qy, d: Math.hypot(px - qx, py - qy) };
    };
    if (typeof odbMaterializeCopper === 'function' && D._odbCu) odbMaterializeCopper(D);
    for (const it of D.items || []) {
      if (!it || it.t !== 'poly' || it.neg || !it.pts || it.pts.length < 4) continue;
      const L = D.layers && D.layers[it.L];
      if (!L || !L.copper || L.pseudo) continue;
      const bb = it.bb;
      if (!Array.isArray(bb) || bb.length !== 4 || !bb.every(Number.isFinite)) continue;
      // quick reject in mm
      const e = tol + 2;
      if (mmX < bb[0] * k - e || mmX > bb[2] * k + e || mmY < bb[1] * k - e || mmY > bb[3] * k + e) continue;
      const pts = [];
      for (let i = 0; i + 1 < it.pts.length; i += 2) pts.push([it.pts[i] * k, it.pts[i + 1] * k]);
      if (it.fill || !(it.w > 0)) {
        if (pts.length < 3) continue;
        const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length;
        const cy = pts.reduce((a, p) => a + p[1], 0) / pts.length;
        let near = null;
        for (let i = 0; i < pts.length; i++) {
          const a = pts[i], b = pts[(i + 1) % pts.length];
          const q = clampProj(mmX, mmY, a[0], a[1], b[0], b[1]);
          if (!near || q.d < near.d) near = q;
        }
        if (near && near.d <= tol) {
          // step into the copper from the boundary so the port sits on metal
          const vx = cx - near.x, vy = cy - near.y, vl = Math.hypot(vx, vy);
          const step = Math.min(0.2, vl);
          const ix = vl > 1e-9 ? near.x + vx / vl * step : near.x;
          const iy = vl > 1e-9 ? near.y + vy / vl * step : near.y;
          if (!best || near.d < best.d) best = { x: ix, y: iy, d: near.d, layer: +it.L };
        }
      } else {
        const w = it.w * k;
        let near = null;
        for (let i = 0; i + 1 < pts.length; i++) {
          const q = clampProj(mmX, mmY, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
          if (!near || q.d < near.d) near = q;
        }
        if (near && near.d - w / 2 <= tol) {
          const d = Math.max(0, near.d - w / 2);
          if (!best || d < best.d) best = { x: near.x, y: near.y, d, layer: +it.L };
        }
      }
    }
    return best;
  }
  function up(e) {
    if (!active) return;
    e.preventDefault(); e.stopPropagation();
    const [sx, sy] = local(e);
    if (active === 'region') {
      if (!start) { end(); return; }
      const [ax, ay] = mmAt(start[0], start[1]);
      const [bx, by] = mmAt(sx, sy);
      if (!moved || Math.abs(bx - ax) < 0.05 || Math.abs(by - ay) < 0.05) { end(); return; }
      const region = { x0: Math.min(ax, bx), y0: Math.min(ay, by), x1: Math.max(ax, bx), y1: Math.max(ay, by) };
      window.simRegion = region;
      end({ region });
      return;
    }
    // port pick: single click, snap to copper
    const [mx, my] = mmAt(sx, sy);
    const hit = snapPort(mx, my);
    if (!hit) {
      if (badge) badge.textContent = 'No copper near that click — try again (Esc to cancel)';
      return;
    }
    const idx = active === 'port1' ? 1 : 2;
    if (typeof simSetPort === 'function') simSetPort(idx, { x: +hit.x.toFixed(4), y: +hit.y.toFixed(4), layer: hit.layer });
    end(null);
  }
  function key(e) {
    if (e.key === 'Escape' && active) { e.preventDefault(); e.stopPropagation(); end(); }
  }
  document.addEventListener('keydown', key, true);

  function wire() {
    for (const id of ['simDrawArea', 'btnSimArea']) {
      const el = document.getElementById(id);
      if (el) el.addEventListener('click', () => { if (typeof closeSimContext === 'function') closeSimContext(); begin('region'); });
    }
    const p1 = document.getElementById('simP1Pick'), p2 = document.getElementById('simP2Pick');
    if (p1) p1.addEventListener('click', () => begin('port1'));
    if (p2) p2.addEventListener('click', () => begin('port2'));
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire); else wire();
  window.simStartRegionDraw = function () { begin('region'); };
  window.simStartPortPick = function (which) { begin(which === 2 ? 'port2' : 'port1'); };
  // Pick with a caller-owned completion callback (used by the RF studio, which
  // reopens itself instead of the classic dialog).
  window.simPickThen = function (mode, cb) {
    pickHook = typeof cb === 'function' ? cb : null;
    begin(mode === 'region' ? 'region' : mode === 'port2' || mode === 2 ? 'port2' : 'port1');
  };
  window.simPickActive = function () { return active; };
})();
