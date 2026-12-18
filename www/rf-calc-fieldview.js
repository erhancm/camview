/* CAMView — rf-calc-fieldview: canvas renderer for the RF calculator field view.
 *
 * Draws the solved cross-section as a shallow 3D slab: field-magnitude
 * shading (log-scaled) with equipotential lines and E-direction arrows on the
 * front face, plus a surface-current panel below with arrows whose length is
 * proportional to the strip / ground return current density across the width.
 * Browser canvas (window.RfCalcFieldView); require() in Node with a stub ctx.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./rf-calc-field.js'), require('./sim-viz-fields.js'));
  } else {
    root.RfCalcFieldView = factory(root.RfCalcField, root.SimVizFields);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (F, SF) {
  'use strict';

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  function displayBounds(view) {
    const b = view.geomBounds;
    const h = view.hMm, w = view.widthMm, t = view.thicknessMm;
    let hRef = h, yTop;
    if (view.lineType === 'stripline') {
      hRef = h / 2;
      yTop = b.y1;
    } else if (view.lineType === 'covered-microstrip') {
      yTop = Math.min(b.y1, Math.max(t + (view.coverMm || 0) + 0.9 * h, 0.85 * h));
    } else {
      yTop = Math.min(b.y1, Math.max(t + 0.95 * h, 0.85 * h));
    }
    let half = Math.max(w / 2 + 2.2 * hRef, 1.8 * hRef);
    if (view.lineType === 'cpwg') {
      half = Math.max(half, w / 2 + view.gapMm + view.gwMm + 1.3 * h);
    }
    half = Math.min(half, b.x1);
    return { x0: -half, x1: half, y0: b.y0, y1: yTop };
  }

  function typeLabel(view) {
    if (view.lineType === 'cpwg') return 'CPWG';
    if (view.lineType === 'covered-microstrip') return 'Covered microstrip';
    if (view.lineType === 'stripline') return 'Stripline';
    return 'Microstrip';
  }

  function substrateSpan(view) {
    let top = -Infinity, bot = Infinity;
    const layers = (view.geom && view.geom.layers) || [];
    for (let i = 0; i < layers.length; i++) {
      if (layers[i].kind !== 'substrate') continue;
      top = Math.max(top, layers[i].y1);
      bot = Math.min(bot, layers[i].y0);
    }
    if (!Number.isFinite(top) || !Number.isFinite(bot)) return { top: 0, bot: -view.hMm };
    return { top: top, bot: bot };
  }

  function layout(view, opts) {
    const o = opts || {};
    const W = Math.max(220, Math.round(o.width || 340));
    const H = Math.max(190, Math.round(o.height || 258));
    const ex = clamp(Math.round(W * 0.075), 16, 30);
    const ey = clamp(Math.round(H * 0.075), 12, 22);
    const padL = 10, padR = 10, padB = 8;
    const titleH = 18;
    const twoGnd = !!(view.groundPlanes && view.groundPlanes.length > 1);
    const panelH = twoGnd ? clamp(Math.round(H * 0.34), 76, 96) : clamp(Math.round(H * 0.23), 48, 64);
    const panelGap = 8;
    const face = {
      x: padL,
      y: titleH + ey + 3,
      w: Math.max(40, W - padL - padR - ex),
      h: Math.max(40, H - (titleH + ey + 3) - panelGap - panelH - padB),
    };
    const panel = { x: padL, y: face.y + face.h + panelGap, w: W - padL - padR, h: panelH };
    const b = displayBounds(view);
    const bw = b.x1 - b.x0, bh = b.y1 - b.y0;
    const scale = Math.min(face.w / bw, face.h / bh);
    const ox = face.x + (face.w - bw * scale) / 2;
    const oy = face.y + (face.h - bh * scale) / 2;
    return { W: W, H: H, ex: ex, ey: ey, face: face, panel: panel, bounds: b, scale: scale, ox: ox, oy: oy };
  }

  function projector(lay) {
    const b = lay.bounds, s = lay.scale, ox = lay.ox, oy = lay.oy;
    return {
      x: function (mx) { return ox + (mx - b.x0) * s; },
      y: function (my) { return oy + (b.y1 - my) * s; },
    };
  }

  function layoutFor(view, opts) {
    const o = opts || {};
    const W = Math.max(220, Math.round(Number(o.width) || 340));
    const H = Math.max(190, Math.round(Number(o.height) || 258));
    return layout(view, { width: W, height: H });
  }

  // Pixel (CSS px) -> cross-section millimetres and probe data.
  function hit(view, opts, px, py) {
    const lay = layoutFor(view, opts);
    const b = lay.bounds;
    const inFace = px >= lay.face.x && px <= lay.face.x + lay.face.w &&
      py >= lay.face.y && py <= lay.face.y + lay.face.h;
    const xMm = b.x0 + (px - lay.ox) / lay.scale;
    const yMm = b.y1 - (py - lay.oy) / lay.scale;
    const p = F.probeAt(view, xMm, yMm);
    p.px = px; p.py = py; p.inFace = inFace;
    return p;
  }

  function project(view, opts, xMm, yMm) {
    const lay = layoutFor(view, opts);
    const P = projector(lay);
    return { x: P.x(xMm), y: P.y(yMm), layout: lay };
  }

  function poly(ctx, pts, fill, stroke) {
    if (!pts.length) return;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke(); }
  }

  function arrow(ctx, x1, y1, x2, y2, color, alpha, width) {
    const dx = x2 - x1, dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    if (!(len > 0.5)) return;
    const ux = dx / len, uy = dy / len;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = width || 1;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    const head = clamp(len * 0.38, 2.2, 4.5);
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - ux * head - uy * head * 0.55, y2 - uy * head + ux * head * 0.55);
    ctx.lineTo(x2 - ux * head + uy * head * 0.55, y2 - uy * head - ux * head * 0.55);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function drawHeat(ctx, view, lay, P) {
    const sol = view.sol;
    if (!sol || !sol.xs || !sol.ys || !sol.Emag) return;
    const b = lay.bounds, f = lay.face;
    const vmax = sol.vmax || 1;
    const gain = (F && F.FIELD_GAIN) || 9;
    const xs = sol.xs, ys = sol.ys;
    for (let j = 0; j < sol.ny - 1; j++) {
      const ya = ys[j], yb = ys[j + 1];
      if (yb < b.y0 || ya > b.y1) continue;
      const y0 = P.y(Math.min(ya, b.y1)), y1 = P.y(Math.max(yb, b.y0));
      const row = sol.Emag[j] || [];
      for (let i = 0; i < sol.nx - 1; i++) {
        const xa = xs[i], xb = xs[i + 1];
        if (xb < b.x0 || xa > b.x1) continue;
        const val = row[i];
        const t = F ? F.displayLevel(val, vmax, gain) : clamp(Math.abs(val) / vmax, 0, 1);
        if (t < 0.012) continue;
        const x0 = Math.max(f.x, P.x(Math.max(xa, b.x0)));
        const x1 = Math.min(f.x + f.w, P.x(Math.min(xb, b.x1)));
        const yy0 = Math.max(f.y, y0), yy1 = Math.min(f.y + f.h, y1);
        if (!(x1 > x0) || !(yy1 > yy0)) continue;
        ctx.fillStyle = F.fieldColor(t);
        ctx.fillRect(x0, yy0, Math.max(0.5, x1 - x0 + 0.35), Math.max(0.5, yy1 - yy0 + 0.35));
      }
    }
  }

  function drawVectors(ctx, view, lay, P) {
    const sol = view.sol;
    if (!sol || !sol.Ex || !sol.Ey || !sol.Emag) return;
    const b = lay.bounds, f = lay.face;
    const vmax = sol.vmax || 1;
    const si = Math.max(4, Math.round(sol.nx / 13));
    const sj = Math.max(3, Math.round(sol.ny / 9));
    ctx.save();
    for (let j = 1; j < sol.ny - 1; j += sj) {
      const y = sol.ys[j];
      if (y < b.y0 || y > b.y1) continue;
      for (let i = 1; i < sol.nx - 1; i += si) {
        const x = sol.xs[i];
        if (x < b.x0 || x > b.x1) continue;
        const ex = sol.Ex[j][i], ey = sol.Ey[j][i];
        const m = Math.hypot(ex, ey);
        if (!(m > vmax * 0.055)) continue;
        const ux = ex / m, uy = -ey / m;
        const len = 4.4 * clamp(m / vmax, 0.3, 1);
        const x0 = P.x(x), y0 = P.y(y);
        if (x0 < f.x + 2 || x0 > f.x + f.w - 2 || y0 < f.y + 2 || y0 > f.y + f.h - 2) continue;
        arrow(ctx, x0, y0, x0 + ux * len, y0 + uy * len, '#eaf4ff', 0.5, 0.7);
      }
    }
    ctx.restore();
  }

  function drawSlab(ctx, view, lay, P) {
    const b = lay.bounds, ex = lay.ex, ey = lay.ey;
    const xL = P.x(b.x0), xR = P.x(b.x1);
    const span = substrateSpan(view);
    const ySubTop = P.y(span.top);
    const ySubBot = P.y(span.bot);
    // right side face of the substrate slab
    poly(ctx,
      [[xR, ySubBot], [xR, ySubTop], [xR + ex, ySubTop - ey], [xR + ex, ySubBot - ey]],
      '#0d2a22', 'rgba(120,190,165,0.35)');
    // substrate top face
    poly(ctx,
      [[xL, ySubTop], [xR, ySubTop], [xR + ex, ySubTop - ey], [xL + ex, ySubTop - ey]],
      '#143a30', 'rgba(120,200,170,0.35)');
    // top faces of conductors sitting on the substrate surface
    for (const c of view.geom.conductors) {
      if (c.y0 < span.top - 1e-6) continue;
      const xa = P.x(Math.max(c.x0, b.x0)), xb = P.x(Math.min(c.x1, b.x1));
      if (!(xb > xa)) continue;
      const yt = P.y(c.y1);
      const fill = c.kind === 'signal' ? 'rgba(226,183,96,0.72)' : 'rgba(165,178,197,0.55)';
      const stroke = c.kind === 'signal' ? 'rgba(255,228,160,0.8)' : 'rgba(205,218,235,0.6)';
      poly(ctx,
        [[xa, yt], [xb, yt], [xb + ex, yt - ey], [xa + ex, yt - ey]],
        fill, stroke);
    }
    // cover / mask slab above the substrate
    for (const L of view.geom.layers) {
      if (L.kind !== 'mask') continue;
      const xa = P.x(Math.max(L.x0, b.x0)), xb = P.x(Math.min(L.x1, b.x1));
      if (!(xb > xa)) continue;
      const yt = P.y(L.y1);
      poly(ctx,
        [[xa, yt], [xb, yt], [xb + ex, yt - ey], [xa + ex, yt - ey]],
        'rgba(120,150,175,0.32)', 'rgba(180,210,235,0.4)');
    }
  }

  function drawFront(ctx, view, lay, P) {
    const f = lay.face, b = lay.bounds;
    const x0 = f.x, y0 = f.y, w = f.w, h = f.h;
    ctx.fillStyle = '#071019';
    ctx.fillRect(x0, y0, w, h);
    drawHeat(ctx, view, lay, P);

    // dielectric layers (substrate and cover/mask tint and interfaces)
    for (const L of view.geom.layers) {
      if (L.kind !== 'substrate' && L.kind !== 'mask') continue;
      const xa = clamp(P.x(Math.max(L.x0, b.x0)), x0, x0 + w);
      const xb = clamp(P.x(Math.min(L.x1, b.x1)), x0, x0 + w);
      const ya = clamp(P.y(Math.min(L.y1, b.y1)), y0, y0 + h);
      const yb = clamp(P.y(Math.max(L.y0, b.y0)), y0, y0 + h);
      if (!(xb > xa) || !(yb > ya)) continue;
      ctx.save();
      ctx.globalAlpha = L.kind === 'mask' ? 0.18 : 0.22;
      ctx.fillStyle = L.kind === 'mask' ? '#7c9cb5' : '#135a44';
      ctx.fillRect(xa, ya, xb - xa, yb - ya);
      ctx.restore();
      ctx.strokeStyle = L.kind === 'mask' ? 'rgba(185,215,240,0.35)' : 'rgba(150,225,190,0.35)';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(x0, ya); ctx.lineTo(x0 + w, ya);
      ctx.moveTo(x0, yb); ctx.lineTo(x0 + w, yb);
      ctx.stroke();
    }

    // equipotential contours
    if (SF && SF.equipotentials) {
      try {
        const segs = SF.equipotentials(view.sol, 7);
        ctx.save();
        ctx.strokeStyle = 'rgba(235,245,255,0.20)';
        ctx.lineWidth = 0.65;
        ctx.beginPath();
        for (let s = 0; s < segs.length; s++) {
          const g = segs[s];
          if (g[0] < b.x0 || g[0] > b.x1 || g[2] < b.x0 || g[2] > b.x1) continue;
          if (g[1] < b.y0 || g[1] > b.y1 || g[3] < b.y0 || g[3] > b.y1) continue;
          ctx.moveTo(P.x(g[0]), P.y(g[1]));
          ctx.lineTo(P.x(g[2]), P.y(g[3]));
        }
        ctx.stroke();
        ctx.restore();
      } catch (e) { /* contours are optional decoration */ }
    }
    drawVectors(ctx, view, lay, P);

    // conductors on the front face
    for (const c of view.geom.conductors) {
      const xa = P.x(Math.max(c.x0, b.x0)), xb = P.x(Math.min(c.x1, b.x1));
      const ya = P.y(Math.min(c.y1, b.y1)), yb = P.y(Math.max(c.y0, b.y0));
      if (!(xb > xa) || !(yb > ya)) continue;
      ctx.fillStyle = c.kind === 'signal' ? '#e9bd62' : '#98a6ba';
      ctx.fillRect(xa, ya, Math.max(1, xb - xa), Math.max(1, yb - ya));
      ctx.strokeStyle = c.kind === 'signal' ? 'rgba(255,238,190,0.9)' : 'rgba(220,230,245,0.7)';
      ctx.lineWidth = 0.8;
      ctx.strokeRect(xa + 0.4, ya + 0.4, Math.max(0.5, xb - xa - 0.8), Math.max(0.5, yb - ya - 0.8));
    }

    // frame
    ctx.strokeStyle = 'rgba(120,140,170,0.28)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x0 + 0.5, y0 + 0.5, w - 1, h - 1);

    // labels
    const span = substrateSpan(view);
    const subTop = P.y(span.top);
    let hasAir = false, maskLayer = null;
    for (const L of view.geom.layers) {
      if (L.kind === 'air') hasAir = true;
      if (L.kind === 'mask') maskLayer = L;
    }
    ctx.save();
    ctx.font = '500 8.5px ui-sans-serif, system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = 'rgba(190,215,240,0.85)';
    ctx.fillText(hasAir ? 'Air' : 'GND', x0 + 5, y0 + 4);
    ctx.fillStyle = 'rgba(180,230,205,0.92)';
    ctx.fillText('εr=' + view.er.toFixed(2), x0 + 5, clamp(Math.max(y0 + 12, subTop + 4), y0 + 12, y0 + h - 12));
    if (maskLayer) {
      ctx.fillStyle = 'rgba(200,225,245,0.9)';
      const my = clamp(P.y(maskLayer.y1) - 10, y0 + 12, y0 + h - 12);
      ctx.fillText('mask εr=' + view.coverEr.toFixed(2), x0 + 5, my);
    }
    ctx.fillStyle = 'rgba(205,215,230,0.9)';
    ctx.textAlign = 'right';
    ctx.fillText('W=' + view.widthMm.toFixed(3) + ' mm', x0 + w - 5, y0 + 4);
    ctx.fillStyle = 'rgba(175,200,225,0.75)';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText((view.lineType === 'stripline' ? 'H=' : 'h=') + view.hMm.toFixed(3) + ' mm', x0 + 5, y0 + h - 4);
    ctx.restore();
  }

  function drawCurrents(ctx, view, lay) {
    const p = lay.panel;
    ctx.fillStyle = '#0b111a';
    ctx.fillRect(p.x, p.y, p.w, p.h);
    ctx.strokeStyle = 'rgba(120,140,170,0.28)';
    ctx.lineWidth = 1;
    ctx.strokeRect(p.x + 0.5, p.y + 0.5, p.w - 1, p.h - 1);

    ctx.save();
    ctx.font = '500 8px ui-sans-serif, system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = 'rgba(160,185,210,0.9)';
    ctx.fillText('Surface current Jz · arrows ∝ density', p.x + 6, p.y + 4);

    const two = !!(view.groundPlanes && view.groundPlanes.length > 1);
    const areaX = p.x + 3, areaW = p.w - 6;
    const rowSignal = p.y + Math.round(p.h * (two ? 0.30 : 0.42));
    const rowTop = p.y + Math.round(p.h * 0.56), rowBot = p.y + Math.round(p.h * 0.82);
    const rowGround = p.y + p.h - 11;
    const maxLen = Math.min(two ? 22 : 24, areaW * 0.2);

    ctx.textBaseline = 'middle';
    ctx.font = '600 8px ui-sans-serif, system-ui, sans-serif';
    ctx.fillStyle = 'rgba(240,190,105,0.95)';
    ctx.fillText('signal +z', p.x + 6, rowSignal);
    if (two) {
      ctx.fillStyle = 'rgba(150,215,240,0.95)';
      ctx.fillText('ground top −z', p.x + 6, rowTop);
      ctx.fillStyle = 'rgba(95,185,220,0.95)';
      ctx.fillText('ground bot −z', p.x + 6, rowBot);
    } else {
      ctx.fillStyle = 'rgba(120,205,235,0.95)';
      ctx.fillText('ground −z', p.x + 6, rowGround);
    }
    ctx.restore();

    const sig = view.signalProfile || [];
    let maxSig = 0;
    for (const s of sig) maxSig = Math.max(maxSig, s.density);
    if (maxSig > 0 && sig.length) {
      const ax0 = p.x + 52, ax1 = p.x + p.w - 10;
      for (const s of sig) {
        const u = sig.length > 1 ? (s.xMm / (view.widthMm / 2) + 1) / 2 : 0.5;
        const xx = ax0 + clamp(u, 0, 1) * (ax1 - ax0);
        const norm = Math.pow(s.density / maxSig, 0.75);
        const len = 3 + maxLen * norm;
        arrow(ctx, xx, rowSignal, xx + len, rowSignal, '#f2c46c', 0.35 + 0.65 * norm, 1.1);
      }
    }

    const ax0 = p.x + (two ? 64 : 52), ax1 = p.x + p.w - 10;
    const drawProfile = function (prof, row, color) {
      if (!prof || !prof.length) return;
      for (const g of prof) {
        const u = (g.xMm / view.groundSpanMm + 0.5);
        const xx = ax0 + clamp(u, 0, 1) * (ax1 - ax0);
        const norm = Math.pow(clamp(g.density, 0, 1), 0.8);
        const len = 2.5 + maxLen * norm;
        arrow(ctx, xx, row, xx - len, row, color, 0.25 + 0.7 * norm, 0.9);
      }
    };
    if (two) {
      const planes = view.groundPlanes;
      const topProf = planes[0].profile, botProf = planes[1].profile;
      drawProfile(topProf, rowTop, '#96d7f0');
      drawProfile(botProf, rowBot, '#5fb9dc');
    } else {
      const gnd = view.groundProfile || [];
      let maxGnd = 0;
      for (const g of gnd) maxGnd = Math.max(maxGnd, g.density);
      if (maxGnd > 0) {
        for (const g of gnd) {
          const u = (g.xMm / view.groundSpanMm + 0.5);
          const xx = ax0 + clamp(u, 0, 1) * (ax1 - ax0);
          const norm = Math.pow(g.density / maxGnd, 0.8);
          const len = 2.5 + maxLen * norm;
          arrow(ctx, xx, rowGround, xx - len, rowGround, '#63bfe0', 0.25 + 0.7 * norm, 0.9);
        }
      }
    }
  }

  function drawProbe(ctx, view, lay, P, probe) {
    if (!probe || !Number.isFinite(probe.xMm) || !Number.isFinite(probe.yMm)) return;
    const f = lay.face;
    const x = clamp(P.x(probe.xMm), f.x + 1, f.x + f.w - 1);
    const y = clamp(P.y(probe.yMm), f.y + 1, f.y + f.h - 1);
    ctx.save();
    ctx.beginPath();
    ctx.rect(f.x, f.y, f.w, f.h);
    ctx.clip();
    ctx.strokeStyle = 'rgba(8,14,22,0.75)';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(f.x, y); ctx.lineTo(f.x + f.w, y);
    ctx.moveTo(x, f.y); ctx.lineTo(x, f.y + f.h);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(f.x, y); ctx.lineTo(f.x + f.w, y);
    ctx.moveTo(x, f.y); ctx.lineTo(x, f.y + f.h);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, 4.2, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(10,16,24,0.55)';
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.restore();
  }

  function draw(canvas, view, opts) {
    if (!canvas || typeof canvas.getContext !== 'function') return null;
    let ctx;
    try { ctx = canvas.getContext('2d'); } catch (e) { return null; }
    if (!ctx) return null;
    const o = opts || {};
    if (!view) return null;

    const baseW = Number(o.width) || Number(canvas.clientWidth) || 340;
    const baseH = Number(o.height) || Number(canvas.clientHeight) || 258;
    const dpr = clamp(typeof window !== 'undefined' && window.devicePixelRatio ? window.devicePixelRatio : 1, 1, 2);
    if (typeof canvas.width === 'number') canvas.width = Math.max(1, Math.round(baseW * dpr));
    if (typeof canvas.height === 'number') canvas.height = Math.max(1, Math.round(baseH * dpr));
    if (typeof ctx.setTransform === 'function') ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const lay = layout(view, { width: baseW, height: baseH });
    const P = projector(lay);

    ctx.fillStyle = '#0a0e14';
    ctx.fillRect(0, 0, lay.W, lay.H);

    // title
    ctx.save();
    ctx.font = '600 ' + (lay.W < 300 ? 9.5 : 10.5) + 'px ui-sans-serif, system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#e8e3d8';
    ctx.fillText(typeLabel(view) + ' field · |E| log-scale', 10, 3);
    ctx.restore();

    drawSlab(ctx, view, lay, P);
    drawFront(ctx, view, lay, P);
    drawProbe(ctx, view, lay, P, o.probe);
    drawCurrents(ctx, view, lay);

    return { width: lay.W, height: lay.H };
  }

  // Render a standalone PNG-ready canvas: field view at a larger size with a
  // footer of caption lines, all drawn on the canvas (no DOM text).
  function drawExport(canvas, view, opts, footerLines) {
    if (!canvas || typeof document === 'undefined') return null;
    const o = opts || {};
    const raw = [];
    for (const s of (footerLines || [])) {
      for (const part of String(s).split(/\r?\n/)) raw.push(part);
    }
    const W = Math.max(320, Math.round(Number(o.width) || 760));
    const H = Math.max(220, Math.round(Number(o.height) || 440));
    const lineH = 14;
    // Wrap footer lines to the canvas width (monospace 11px ≈ 6.6 px/char).
    const maxChars = Math.max(24, Math.floor((W - 20) / 6.6));
    const lines = [];
    for (const text of raw) {
      let rest = text;
      if (!rest.length) { lines.push(''); continue; }
      while (rest.length > maxChars) {
        let cut = rest.lastIndexOf(' ', maxChars);
        if (cut < maxChars * 0.6) cut = maxChars;
        lines.push(rest.slice(0, cut));
        rest = rest.slice(cut).replace(/^ /, '');
      }
      if (rest.length) lines.push(rest);
    }
    const footH = lines.length ? lines.length * lineH + 12 : 0;
    const scratch = document.createElement('canvas');
    draw(scratch, view, { width: W, height: H, probe: o.probe });
    const dpr = clamp(typeof window !== 'undefined' && window.devicePixelRatio ? window.devicePixelRatio : 1, 1, 2);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round((H + footH) * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    if (typeof ctx.setTransform === 'function') ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#0a0e14';
    ctx.fillRect(0, 0, W, H + footH);
    ctx.drawImage(scratch, 0, 0, scratch.width, scratch.height, 0, 0, W, H);
    if (lines.length) {
      ctx.fillStyle = '#9fb0c7';
      ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      for (let i = 0; i < lines.length; i++) ctx.fillText(lines[i], 10, H + 5 + i * lineH);
    }
    return { width: W, height: H + footH, pxWidth: canvas.width, pxHeight: canvas.height };
  }

  return {
    layout: layout, displayBounds: displayBounds, draw: draw,
    hit: hit, project: project, drawExport: drawExport,
  };
});
