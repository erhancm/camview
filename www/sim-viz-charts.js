/* CAMView — sim-viz-charts: premium canvas-2D RF charting for the simulation studio.
 *
 * Zero dependencies. UMD: window.SimVizCharts or require('./sim-viz-charts.js').
 * All charts take (canvas, data, opts) and draw in CSS pixels with HiDPI
 * backing stores (devicePixelRatio capped at 2). Every chart returns the
 * layout it used so callers can hit-test or export.
 *
 * Charts: smith, polar, tdr, bode, sweep, heatmap, waveform, eye, mini.
 * Helpers: gammaToZ, zToGamma, dB, vswr, niceTicks, smoothPath, withHiDPI,
 *          downloadPng, attachHover, smithArcPoints, smithResistanceCircle.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SimVizCharts = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const COLORS = {
    bg: '#14141c',
    panel: '#181a24',
    grid: '#2a2f3a',
    gridSoft: '#20242e',
    text: '#c9d1d9',
    muted: '#7d8590',
    blue: '#4cc2ff',
    gold: '#f0b429',
    red: '#ff6b6b',
    green: '#8bd450',
    purple: '#c79bff',
    teal: '#2dd4bf',
    orange: '#f97316',
  };
  const PALETTE = [COLORS.blue, COLORS.gold, COLORS.green, COLORS.purple, COLORS.red, COLORS.teal, COLORS.orange];
  const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif';

  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const clamp01 = v => clamp(v, 0, 1);
  const lerp = (a, b, t) => a + (b - a) * t;
  const finite = v => typeof v === 'number' && Number.isFinite(v);
  const safe = (v, d = 0) => finite(v) ? v : d;

  // ---------------------------------------------------------------- color
  function hexToRgb(hex) {
    const h = String(hex || '').replace('#', '');
    const s = h.length === 3 ? h.split('').map(c => c + c).join('') : h;
    const n = parseInt(s, 16);
    if (!Number.isFinite(n)) return [128, 128, 128];
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function rgba(hex, a) {
    const c = hexToRgb(hex);
    return `rgba(${c[0]},${c[1]},${c[2]},${a})`;
  }
  const HEAT_STOPS = [
    [0, '#0d1b2a'], [0.2, '#164e6b'], [0.4, '#1f7fa8'],
    [0.58, '#4cc2ff'], [0.72, '#8bd450'], [0.86, '#f0b429'], [1, '#ff6b6b'],
  ];
  function heatColor(t) {
    t = clamp01(finite(t) ? t : 0);
    for (let i = 0; i < HEAT_STOPS.length - 1; i++) {
      const [t0, c0] = HEAT_STOPS[i], [t1, c1] = HEAT_STOPS[i + 1];
      if (t <= t1) {
        const u = (t - t0) / (t1 - t0 || 1);
        const a = hexToRgb(c0), b = hexToRgb(c1);
        return `rgb(${Math.round(lerp(a[0], b[0], u))},${Math.round(lerp(a[1], b[1], u))},${Math.round(lerp(a[2], b[2], u))})`;
      }
    }
    return HEAT_STOPS[HEAT_STOPS.length - 1][1];
  }
  function freqColor(t) {
    t = clamp01(finite(t) ? t : 0);
    // blue -> gold -> coral, frequency increases along the trace
    const h = lerp(205, 8, t);
    return `hsl(${h.toFixed(1)}, 88%, 62%)`;
  }

  // ---------------------------------------------------------------- math
  // Reflection coefficient Gamma from impedance z (real/imag object or number).
  function zToGamma(z, z0) {
    z0 = finite(z0) && z0 > 0 ? z0 : 50;
    let r, x;
    if (typeof z === 'number') { r = z; x = 0; }
    else {
      z = z || {};
      r = finite(z.re) ? z.re : (finite(z.r) ? z.r : 0);
      x = finite(z.im) ? z.im : (finite(z.x) ? z.x : 0);
    }
    const nr = r / z0, nx = x / z0;
    const a = nr + 1, b = nx;
    const den = a * a + b * b || 1e-12;
    const cr = nr - 1;
    return { re: (cr * a + nx * b) / den, im: (nx * a - cr * b) / den };
  }
  // Impedance from Gamma (re/im or array/number complex).
  function gammaToZ(g, z0) {
    z0 = finite(z0) && z0 > 0 ? z0 : 50;
    let gr, gi;
    if (typeof g === 'number') { gr = g; gi = 0; }
    else if (Array.isArray(g)) { gr = safe(g[0]); gi = safe(g[1]); }
    else {
      g = g || {};
      gr = finite(g.re) ? g.re : (finite(g.r) ? g.r : 0);
      gi = finite(g.im) ? g.im : (finite(g.i) ? g.i : (finite(g.x) ? g.x : 0));
    }
    // z = (1 + Gamma) / (1 - Gamma)
    const nr = 1 + gr, ni = gi;
    const dr = 1 - gr, di = -gi;
    const den = dr * dr + di * di || 1e-12;
    return { re: z0 * (nr * dr + ni * di) / den, im: z0 * (ni * dr - nr * di) / den };
  }
  function dB(x, mult) {
    const m = finite(mult) ? mult : 20;
    const v = Math.max(Math.abs(typeof x === 'number' ? x : 0), 1e-12);
    return m * Math.log10(v);
  }
  function vswrFromGamma(g) {
    let gr = 0, gi = 0;
    if (typeof g === 'number') gr = g;
    else if (g) { gr = finite(g.re) ? g.re : 0; gi = finite(g.im) ? g.im : 0; }
    let mag = Math.hypot(gr, gi);
    if (!finite(mag)) return Infinity;
    if (mag >= 1) return Infinity;
    return (1 + mag) / (1 - mag);
  }
  // 1,2,5 x 10^k ticks covering [min, max].
  function niceTicks(min, max, n) {
    min = finite(min) ? min : 0;
    max = finite(max) ? max : 1;
    if (min > max) { const t = min; min = max; max = t; }
    if (min === max) {
      const d = Math.abs(min) > 1e-12 ? Math.abs(min) * 0.5 : 0.5;
      min -= d; max += d;
    }
    const count = Math.max(2, finite(n) ? Math.round(n) : 5);
    const raw = (max - min) / count;
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const norm = raw / mag;
    const mult = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10;
    const step = mult * mag;
    const start = Math.ceil((min - step * 1e-9) / step) * step;
    const out = [];
    for (let v = start; v <= max + step * 1e-7; v += step) {
      const r = Math.abs(v) < step * 1e-9 ? 0 : +v.toPrecision(12);
      if (!out.length || Math.abs(r - out[out.length - 1]) > step * 1e-6) out.push(r);
      if (out.length > 1000) break;
    }
    if (out.length < 2) out.push(min, max);
    return out;
  }
  function extent(arr) {
    let min = Infinity, max = -Infinity, any = false;
    for (let i = 0; i < (arr ? arr.length : 0); i++) {
      const v = arr[i];
      if (finite(v)) { any = true; if (v < min) min = v; if (v > max) max = v; }
    }
    if (!any) return { min: 0, max: 1 };
    return { min, max };
  }
  function padRange(min, max, pct) {
    const p = finite(pct) ? pct : 0.06;
    if (min === max) { const d = Math.abs(min) > 1e-12 ? Math.abs(min) * 0.1 : 1; return { min: min - d, max: max + d }; }
    const d = (max - min) * p;
    return { min: min - d, max: max + d };
  }
  function fmtNum(v, digits) {
    if (!finite(v)) return '–';
    const a = Math.abs(v);
    if (a >= 1e9) return (v / 1e9).toFixed(digits == null ? 2 : digits) + 'G';
    if (a >= 1e6) return (v / 1e6).toFixed(digits == null ? 2 : digits) + 'M';
    if (a >= 1e3) return (v / 1e3).toFixed(digits == null ? 2 : digits) + 'k';
    if (a === 0) return '0';
    if (a < 0.001) return v.toExponential(1);
    const d = a >= 100 ? 0 : a >= 10 ? 1 : a >= 1 ? 2 : 3;
    return (+v.toFixed(d)).toString();
  }
  function fmtFreq(v, unit) {
    if (!finite(v)) return '';
    if (unit) return fmtNum(v) + ' ' + unit;
    if (Math.abs(v) >= 1e9) return fmtNum(v / 1e9) + ' GHz';
    if (Math.abs(v) >= 1e6) return fmtNum(v / 1e6) + ' MHz';
    if (Math.abs(v) >= 1e3) return fmtNum(v / 1e3) + ' kHz';
    return fmtNum(v) + ' Hz';
  }
  function fmtDb(v) {
    if (!finite(v)) return '–';
    if (!isFinite(v)) return '∞';
    return (v >= 0 ? '+' : '') + v.toFixed(1);
  }

  // ---------------------------------------------------------------- canvas
  // Sets backing store to css pixels * dpr (capped 2), transforms ctx to CSS px.
  function withHiDPI(canvas, width, height, dprOpt) {
    const winDpr = (typeof devicePixelRatio === 'number' && devicePixelRatio > 0) ? devicePixelRatio : 1;
    const dpr = Math.min(2, finite(dprOpt) && dprOpt > 0 ? dprOpt : winDpr);
    const w = Math.max(1, finite(width) && width > 0 ? width : (canvas.clientWidth || canvas.width || 640));
    const h = Math.max(1, finite(height) && height > 0 ? height : (canvas.clientHeight || canvas.height || 360));
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    if (canvas.style) { canvas.style.width = w + 'px'; canvas.style.height = h + 'px'; }
    const ctx = canvas.getContext('2d');
    if (ctx.setTransform) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    else if (ctx.scale) ctx.scale(dpr, dpr);
    canvas.__simCssW = w;
    canvas.__simCssH = h;
    canvas.__simDpr = dpr;
    return ctx;
  }
  function begin(canvas, opts, defW, defH) {
    opts = opts || {};
    const w = opts.width || canvas.clientWidth || canvas.__simCssW || canvas.width || defW || 640;
    const h = opts.height || canvas.clientHeight || canvas.__simCssH || canvas.height || defH || 360;
    const ctx = withHiDPI(canvas, w, h, opts.dpr);
    ctx.clearRect(0, 0, w, h);
    const bg = opts.background != null ? opts.background : COLORS.bg;
    if (bg && bg !== 'transparent') {
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);
    }
    return { ctx, w, h };
  }
  function downloadPng(canvas, name) {
    if (!canvas || typeof canvas.toDataURL !== 'function') return null;
    let url;
    try { url = canvas.toDataURL('image/png'); } catch (e) { return null; }
    const filename = String(name || 'camview-chart') + (/\.[a-z0-9]+$/i.test(String(name || '')) ? '' : '.png');
    if (typeof document !== 'undefined' && document.createElement) {
      try {
        const a = document.createElement('a');
        a.href = url; a.download = filename;
        document.body && document.body.appendChild(a);
        a.click();
        a.remove && a.remove();
      } catch (e) { /* headless */ }
    }
    return url;
  }
  // Hover wiring: one listener per canvas, redraw callback replaced each call.
  function attachHover(canvas, redraw) {
    if (!canvas || typeof canvas.addEventListener !== 'function' || typeof redraw !== 'function') return function () {};
    canvas.__simHoverRedraw = redraw;
    if (!canvas.__simHoverBound) {
      canvas.__simHoverBound = true;
      const onMove = ev => {
        const r = typeof canvas.getBoundingClientRect === 'function' ? canvas.getBoundingClientRect() : { left: 0, top: 0 };
        const x = (ev.clientX != null ? ev.clientX : 0) - (r.left || 0);
        const y = (ev.clientY != null ? ev.clientY : 0) - (r.top || 0);
        canvas.__simHover = { x, y };
        if (typeof canvas.__simHoverRedraw === 'function') canvas.__simHoverRedraw(x, y, ev);
      };
      const onLeave = () => {
        canvas.__simHover = null;
        if (typeof canvas.__simHoverRedraw === 'function') canvas.__simHoverRedraw(null, null, null);
      };
      canvas.addEventListener('mousemove', onMove);
      canvas.addEventListener('mouseleave', onLeave);
    }
    return function detach() {
      canvas.__simHoverRedraw = null;
    };
  }

  // Catmull-Rom-ish smooth path through points [{x,y}] or [[x,y]].
  function smoothPath(ctx, points, tension, close) {
    const pts = [];
    for (let i = 0; i < (points ? points.length : 0); i++) {
      const p = points[i];
      let x, y;
      if (Array.isArray(p)) { x = p[0]; y = p[1]; } else if (p) { x = p.x; y = p.y; }
      if (finite(x) && finite(y)) pts.push({ x, y });
    }
    if (!pts.length) return;
    const t = finite(tension) ? tension : 0.8;
    ctx.moveTo(pts[0].x, pts[0].y);
    if (pts.length === 2) { ctx.lineTo(pts[1].x, pts[1].y); return; }
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i - 1] || pts[i];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = pts[i + 2] || p2;
      const c1x = p1.x + (p2.x - p0.x) * t / 6;
      const c1y = p1.y + (p2.y - p0.y) * t / 6;
      const c2x = p2.x - (p3.x - p1.x) * t / 6;
      const c2y = p2.y - (p3.y - p1.y) * t / 6;
      ctx.bezierCurveTo(c1x, c1y, c2x, c2y, p2.x, p2.y);
    }
    if (close) ctx.closePath();
  }

  function drawText(ctx, text, x, y, opts) {
    opts = opts || {};
    if (text == null || text === '') return;
    ctx.font = opts.font || `${opts.size || 11}px ${FONT}`;
    ctx.fillStyle = opts.color || COLORS.text;
    ctx.textAlign = opts.align || 'left';
    ctx.textBaseline = opts.baseline || 'alphabetic';
    if (finite(x) && finite(y)) ctx.fillText(String(text), x, y);
  }
  function measure(ctx, text, font) {
    try {
      if (font) ctx.font = font;
      const m = ctx.measureText ? ctx.measureText(String(text)) : null;
      return m && finite(m.width) ? m.width : String(text).length * 6;
    } catch (e) { return String(text).length * 6; }
  }
  function tag(ctx, text, x, y, color, align) {
    if (text == null || text === '') return;
    const font = `10px ${FONT}`;
    const w = measure(ctx, text, font) + 10;
    const h = 16;
    const left = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
    const top = y - h / 2;
    ctx.fillStyle = rgba('#0b0d13', 0.78);
    ctx.fillRect(left, top, w, h);
    ctx.strokeStyle = rgba(color || COLORS.text, 0.35);
    ctx.lineWidth = 1;
    ctx.strokeRect(left, top, w, h);
    drawText(ctx, text, left + 5, y + 3.5, { font, color: color || COLORS.text });
  }
  function axisFrame(ctx, w, h, pad, title, subtitle) {
    if (title) {
      drawText(ctx, title, pad.l, 20, { font: `600 13px ${FONT}`, color: COLORS.text });
      if (subtitle) drawText(ctx, subtitle, pad.l, 35, { size: 10.5, color: COLORS.muted });
    }
  }
  // Vertical y-axis title: rotate around its anchor so long labels
  // ("Impedance (Ω)") stay inside the margin instead of clipping off-canvas.
  function drawYAxisTitle(ctx, text, x, y, opts) {
    if (text == null || text === '') return;
    opts = opts || {};
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-Math.PI / 2);
    drawText(ctx, String(text), 0, 0, { size: opts.size || 11, color: opts.color || COLORS.muted, align: 'center', baseline: 'middle' });
    ctx.restore();
  }
  // Greedy x tick-label filter: keep a label only if its measured box clears
  // the previous kept label by `gap` px, so log-frequency ticks never collide.
  function fitXLabels(ctx, ticks, mapX, opts) {
    opts = opts || {};
    const size = opts.size || 10;
    const gap = opts.gap != null ? opts.gap : 10;
    const lo = opts.min != null ? opts.min : -Infinity;
    const hi = opts.max != null ? opts.max : Infinity;
    const out = [];
    let lastRight = -Infinity;
    for (let i = 0; i < ticks.length; i++) {
      const v = ticks[i];
      const x = mapX(v);
      if (!finite(x)) continue;
      const text = fmtNum(v);
      const w = measure(ctx, text, `${size}px ${FONT}`);
      const left = x - w / 2, right = x + w / 2;
      if (left < lo || right > hi) continue;
      if (left < lastRight + gap) continue;
      out.push({ x, text });
      lastRight = right;
    }
    return out;
  }
  function gridLines(ctx, x0, y0, x1, y1, xticks, yticks, mapX, mapY, labels) {
    ctx.strokeStyle = COLORS.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < xticks.length; i++) {
      const x = mapX(xticks[i]);
      if (finite(x)) { ctx.moveTo(x, y0); ctx.lineTo(x, y1); }
    }
    for (let i = 0; i < yticks.length; i++) {
      const y = mapY(yticks[i]);
      if (finite(y)) { ctx.moveTo(x0, y); ctx.lineTo(x1, y); }
    }
    ctx.stroke();
    if (labels !== false) {
      const xl = fitXLabels(ctx, xticks, mapX, { size: 10, gap: 10 });
      for (const l of xl) drawText(ctx, l.text, l.x, y1 + 16, { size: 10, color: COLORS.muted, align: 'center' });
      const yl = [];
      for (let i = 0; i < yticks.length; i++) {
        const y = mapY(yticks[i]);
        if (finite(y)) yl.push({ y, text: fmtNum(yticks[i]) });
      }
      yl.sort((a, b) => a.y - b.y);
      let lastBottom = -Infinity;
      for (const l of yl) {
        if (l.y - 6 < lastBottom + 4) continue;
        drawText(ctx, l.text, x0 - 8, l.y + 3, { size: 10, color: COLORS.muted, align: 'right' });
        lastBottom = l.y + 6;
      }
    }
  }
  function polyline(ctx, pts) {
    if (!pts || !pts.length) return;
    let started = false;
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (!p || !finite(p.x) || !finite(p.y)) continue;
      if (!started) { ctx.moveTo(p.x, p.y); started = true; } else ctx.lineTo(p.x, p.y);
    }
    if (started) ctx.stroke();
  }

  // ---------------------------------------------------------------- Smith geometry
  // Resistance circle in Gamma plane; always inside the unit disk.
  function smithResistanceCircle(r) {
    r = finite(r) && r >= 0 ? r : 1;
    const rad = 1 / (1 + r);
    const cx = r / (1 + r);
    return { re: cx, im: 0, radius: rad, cx, cy: 0 };
  }
  // Reactance arc inside |Gamma| <= 1, from Gamma=(1,0) to the unit circle.
  // Sampled polyline; every returned point is finite and clipped.
  function smithArcPoints(x, steps) {
    x = finite(x) ? x : 1;
    if (Math.abs(x) < 1e-9) return [{ re: 1, im: 0 }];
    const n = Math.max(8, finite(steps) ? Math.round(steps) : 48);
    const ax = Math.abs(x);
    const cx = 1, cy = 1 / ax, R = 1 / ax;
    // End angle on the circle centered at (1, 1/ax), measured in math coords.
    const a1 = Math.atan2((ax * ax - 1) / (ax * (ax * ax + 1)) || 0, -2 / (ax * ax + 1));
    // Start at Gamma=(1,0): angle -pi/2. Sweep clockwise to the unit-circle
    // intersection, choosing the branch that stays inside the disk.
    const start = -Math.PI / 2;
    let end = a1;
    while (end > start) end -= Math.PI * 2;
    const sweep = end - start;
    const out = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const a = start + sweep * t;
      let re = cx + R * Math.cos(a);
      let im = cy + R * Math.sin(a);
      if (x < 0) im = -im;
      // Guard against floating error at the boundary.
      const m = Math.hypot(re, im);
      if (m > 1 && m > 0) { re /= m; im /= m; }
      if (finite(re) && finite(im)) out.push({ re, im });
    }
    if (out.length < 2) return [{ re: 1, im: 0 }, { re: (x * x - 1) / (x * x + 1), im: 2 * x / (x * x + 1) }];
    return out;
  }
  function gammaPointFromSpec(p, z0) {
    if (p == null) return null;
    if (typeof p === 'number') return zToGamma(p, z0);
    const g = (p.gamma && typeof p.gamma === 'object') ? p.gamma :
      ((finite(p.re) && finite(p.im) && p.r == null) ? p : null);
    if (g) return { re: safe(g.re), im: safe(g.im) };
    if (finite(p.r)) return zToGamma({ re: p.r, im: finite(p.x) ? p.x : 0 }, z0);
    if (finite(p.re) && !finite(p.im)) return zToGamma({ re: p.re, im: finite(p.x) ? p.x : 0 }, z0);
    if (p.z != null) return gammaPointFromSpec(p.z, z0);
    return null;
  }

  // ---------------------------------------------------------------- Smith chart
  function smith(canvas, data, opts) {
    data = data || {};
    opts = opts || {};
    const { ctx, w, h } = begin(canvas, opts, 640, 560);
    const z0 = finite(data.z0) && data.z0 > 0 ? data.z0 : 50;
    const wide = w >= 520;
    const rightW = wide ? 168 : 0;
    const pad = { l: 18, r: 18 + rightW, t: data.title ? 44 : 16, b: 20 };
    const R = Math.max(20, Math.min((w - pad.l - pad.r) / 2, (h - pad.t - pad.b) / 2) * (canvas.__simSmithZoom || opts.zoom || 1));
    const cx = pad.l + (w - pad.l - pad.r) / 2;
    const cy = pad.t + (h - pad.t - pad.b) / 2;
    const map = (re, im) => ({ x: cx + re * R, y: cy - im * R });

    axisFrame(ctx, w, h, pad, data.title, data.subtitle);
    // Disc backdrop
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.fillStyle = rgba('#0f1119', 0.85);
    ctx.fill();

    // Grid clipped to unit circle
    const RES = [0.2, 0.5, 1, 2, 5, 10, 20];
    const REACT = [0.2, 0.5, 1, 2, 5, 10, 20];
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.clip();
    // Reactance arcs
    ctx.strokeStyle = COLORS.grid;
    ctx.lineWidth = 1;
    for (let s = -1; s <= 1; s += 2) {
      for (let i = 0; i < REACT.length; i++) {
        const pts = smithArcPoints(s * REACT[i]).map(p => map(p.re, p.im));
        polyline(ctx, pts);
      }
    }
    // Resistance circles
    for (let i = 0; i < RES.length; i++) {
      const c = smithResistanceCircle(RES[i]);
      ctx.beginPath();
      ctx.arc(cx + c.re * R, cy - c.im * R, c.radius * R, 0, Math.PI * 2);
      ctx.stroke();
    }
    // Real axis (purely real impedances)
    ctx.beginPath();
    ctx.moveTo(cx - R, cy);
    ctx.lineTo(cx + R, cy);
    ctx.strokeStyle = rgba(COLORS.text, 0.35);
    ctx.stroke();
    ctx.restore();

    // Outer circle
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.strokeStyle = rgba(COLORS.text, 0.65);
    ctx.lineWidth = 1.4;
    ctx.stroke();
    // Real-axis labels for resistance stops
    for (let i = 0; i < RES.length; i++) {
      const c = smithResistanceCircle(RES[i]);
      const left = cx + (c.re - c.radius) * R;
      if (left > cx + 2 && left < cx + R - 4) {
        drawText(ctx, String(RES[i]), left, cy - 4, { size: 9, color: COLORS.muted, align: 'center' });
      }
    }
    drawText(ctx, '0', cx - R - 4, cy + 3, { size: 9, color: COLORS.muted, align: 'right' });
    drawText(ctx, '∞', cx + R + 3, cy + 3, { size: 11, color: COLORS.muted });

    // Trace
    let s11 = Array.isArray(data.s11) ? data.s11 : null;
    if (!s11 && (Array.isArray(data.s11Re) || Array.isArray(data.s11Im))) {
      const re = data.s11Re || [], im = data.s11Im || [];
      const n = Math.max(re.length, im.length);
      s11 = [];
      for (let i = 0; i < n; i++) s11.push({ re: safe(re[i]), im: safe(im[i]) });
    }
    s11 = s11 || [];
    const freqs = Array.isArray(data.freq) ? data.freq : [];
    const gammaOf = p => Array.isArray(p) ? { re: safe(p[0]), im: safe(p[1]) } : { re: safe(p && p.re), im: safe(p && p.im) };
    const tracePts = [];
    for (let i = 0; i < s11.length; i++) {
      const g = gammaOf(s11[i]);
      if (!finite(g.re) || !finite(g.im)) continue;
      tracePts.push({ g, i, x: cx + g.re * R, y: cy - g.im * R });
    }
    if (tracePts.length) {
      ctx.lineWidth = 2.2;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (let i = 0; i < tracePts.length - 1; i++) {
        const a = tracePts[i], b = tracePts[i + 1];
        ctx.strokeStyle = freqColor(tracePts.length > 1 ? i / (tracePts.length - 2 || 1) : 0);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
      if (tracePts.length === 1) {
        ctx.fillStyle = COLORS.blue;
        ctx.beginPath();
        ctx.arc(tracePts[0].x, tracePts[0].y, 3, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Markers
    const markers = Array.isArray(data.markers) ? data.markers : [];
    for (let mi = 0; mi < markers.length; mi++) {
      const m = markers[mi] || {};
      let g = gammaPointFromSpec(m, z0);
      if (!g && finite(m.freq) && freqs.length) {
        let best = -1, bd = Infinity;
        for (let i = 0; i < freqs.length && i < s11.length; i++) {
          const d = Math.abs(freqs[i] - m.freq);
          if (d < bd) { bd = d; best = i; }
        }
        if (best >= 0) g = gammaOf(s11[best]);
      }
      if (!g && finite(m.index) && s11[m.index]) g = gammaOf(s11[m.index]);
      if (!g) continue;
      const p = map(g.re, g.im);
      const mc = m.color || COLORS.gold;
      ctx.strokeStyle = mc;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = rgba(mc, 0.25);
      ctx.fill();
      const label = m.label != null ? m.label : (finite(m.freq) ? fmtFreq(m.freq, data.freqUnit) : ('M' + (mi + 1)));
      tag(ctx, String(label), clamp(p.x + 8, 4, w - 70), clamp(p.y - 9, 12, h - 8), mc);
    }

    // Source / load points
    const src = gammaPointFromSpec(data.source || data.src, z0);
    const load = gammaPointFromSpec(data.load, z0);
    if (src) {
      const p = map(src.re, src.im);
      ctx.fillStyle = COLORS.gold;
      ctx.beginPath();
      ctx.moveTo(p.x + 7, p.y);
      ctx.lineTo(p.x - 5, p.y - 6);
      ctx.lineTo(p.x - 5, p.y + 6);
      ctx.closePath();
      ctx.fill();
      tag(ctx, 'Source', clamp(p.x + 9, 4, w - 70), clamp(p.y + 14, 12, h - 8), COLORS.gold);
    }
    if (load) {
      const p = map(load.re, load.im);
      ctx.fillStyle = COLORS.green;
      ctx.fillRect(p.x - 5, p.y - 5, 10, 10);
      tag(ctx, 'Load', clamp(p.x + 9, 4, w - 70), clamp(p.y - 12, 12, h - 8), COLORS.green);
    }

    // Readout: use first marker if present, else last trace point, else data.readout
    let readG = gammaPointFromSpec(data.readout, z0);
    if (!readG && markers.length) readG = gammaPointFromSpec(markers[0], z0);
    let readIdx = tracePts.length ? tracePts[tracePts.length - 1].i : -1;
    if (!readG && markers.length && finite(markers[0].freq) && freqs.length) {
      let best = -1, bd = Infinity;
      for (let i = 0; i < freqs.length && i < s11.length; i++) {
        const d = Math.abs(freqs[i] - markers[0].freq);
        if (d < bd) { bd = d; best = i; }
      }
      if (best >= 0) { readG = gammaOf(s11[best]); readIdx = best; }
    }
    if (!readG && tracePts.length) readG = tracePts[tracePts.length - 1].g;
    if (!readG) readG = { re: 0, im: 0 };

    const mag = Math.hypot(readG.re, readG.im);
    const rl = dB(Math.max(mag, 1e-6));
    const vs = vswrFromGamma(readG);
    const zAt = gammaToZ(readG, z0);
    const lines = [
      ['VSWR', isFinite(vs) ? vs.toFixed(2) : '∞'],
      ['Return loss', (-rl).toFixed(1) + ' dB'],
      ['|Γ|', mag.toFixed(3)],
      ['Z', zAt.re.toFixed(1) + (zAt.im >= 0 ? ' + j' : ' − j') + Math.abs(zAt.im).toFixed(1) + ' Ω'],
    ];
    const panelX = w - pad.r + 14;
    if (wide) {
      let py = pad.t + 6;
      drawText(ctx, 'READOUT', panelX, py, { size: 9.5, color: COLORS.muted });
      py += 8;
      if (freqs.length && readIdx >= 0 && finite(freqs[readIdx])) {
        drawText(ctx, fmtFreq(freqs[readIdx], data.freqUnit), panelX, py + 10, { size: 12, color: COLORS.blue });
        py += 12;
      }
      ctx.strokeStyle = COLORS.grid;
      ctx.beginPath();
      ctx.moveTo(panelX, py + 8); ctx.lineTo(w - 18, py + 8); ctx.stroke();
      py += 20;
      for (let i = 0; i < lines.length; i++) {
        drawText(ctx, lines[i][0], panelX, py, { size: 10, color: COLORS.muted });
        drawText(ctx, lines[i][1], panelX, py + 15, { size: 12.5, color: i === 1 ? COLORS.green : COLORS.text });
        py += 38;
      }
    } else {
      // Compact overlay at bottom
      const txt = `VSWR ${isFinite(vs) ? vs.toFixed(2) : '∞'}  ·  RL ${(-rl).toFixed(1)} dB`;
      drawText(ctx, txt, 12, h - 8, { size: 10.5, color: COLORS.text });
    }

    // Zoomable option (wheel)
    if ((opts.zoomable || data.zoomable) && typeof canvas.addEventListener === 'function') {
      canvas.__simSmithZoom = canvas.__simSmithZoom || 1;
      if (!canvas.__simSmithWheelBound) {
        canvas.__simSmithWheelBound = true;
        canvas.addEventListener('wheel', ev => {
          const dir = ev.deltaY > 0 ? -1 : 1;
          canvas.__simSmithZoom = clamp((canvas.__simSmithZoom || 1) * (dir > 0 ? 1.15 : 1 / 1.15), 0.6, 3);
          if (typeof canvas.__simSmithRedraw === 'function') canvas.__simSmithRedraw();
        }, { passive: true });
      }
      canvas.__simSmithRedraw = () => smith(canvas, data, opts);
    }
    return { cx, cy, radius: R, map };
  }

  // ---------------------------------------------------------------- Polar
  function polar(canvas, data, opts) {
    data = data || {};
    opts = opts || {};
    const { ctx, w, h } = begin(canvas, opts, 560, 520);
    const pad = { l: 46, r: 26, t: data.title ? 48 : 22, b: 44 };
    const cx = pad.l + Math.min(w - pad.l - pad.r, h - pad.t - pad.b) / 2;
    const cy = pad.t + Math.min(w - pad.l - pad.r, h - pad.t - pad.b) / 2;
    const R = Math.max(20, Math.min(w - pad.l - pad.r, h - pad.t - pad.b) / 2 - 14);
    const rings = Math.max(1, Math.round(data.rings || opts.rings || 4));
    const thetaAxis = Array.isArray(data.thetaDeg) ? data.thetaDeg : [];
    let series = Array.isArray(data.series) ? data.series : [];
    if (!series.length && (Array.isArray(data.values) || data.values)) {
      series = [{ name: data.name || 'S11', data: data.values, color: COLORS.blue }];
    }
    const useDb = data.minDb != null || opts.minDb != null || data.dbMarks === true;
    const minDb = finite(data.minDb) ? data.minDb : (finite(opts.minDb) ? opts.minDb : -30);
    const dbFloor = Math.min(-1, minDb);
    axisFrame(ctx, w, h, pad, data.title, data.subtitle);

    // Determine linear max
    let maxVal = finite(data.max) ? data.max : 0;
    for (const s of series) {
      const arr = s && (s.data || s.values) || [];
      for (const p of arr) {
        const v = (p && typeof p === 'object') ? (p.r != null ? p.r : p.value) : p;
        if (finite(v) && Math.abs(v) > maxVal) maxVal = Math.abs(v);
      }
    }
    if (!maxVal) maxVal = 1;

    const toNorm = v => {
      v = safe(v);
      if (useDb) {
        const d = dB(Math.abs(v));
        return clamp01((d - dbFloor) / (0 - dbFloor));
      }
      return clamp01(Math.abs(v) / maxVal);
    };

    // Grid: rings + spokes
    ctx.strokeStyle = COLORS.grid;
    ctx.lineWidth = 1;
    for (let r = 1; r <= rings; r++) {
      const rr = R * r / rings;
      ctx.beginPath();
      ctx.arc(cx, cy, rr, 0, Math.PI * 2);
      ctx.stroke();
      const val = useDb ? (dbFloor * r / rings) : (maxVal * r / rings);
      drawText(ctx, useDb ? val.toFixed(0) + ' dB' : fmtNum(val), cx + 3, cy - rr - 3, { size: 9, color: COLORS.muted });
    }
    for (let a = 0; a < 360; a += 30) {
      const rad = a * Math.PI / 180;
      const x2 = cx + Math.cos(rad) * R, y2 = cy - Math.sin(rad) * R;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(x2, y2);
      ctx.strokeStyle = a % 90 === 0 ? rgba(COLORS.text, 0.22) : COLORS.gridSoft;
      ctx.stroke();
      drawText(ctx, a + '°', cx + Math.cos(rad) * (R + 12), cy - Math.sin(rad) * (R + 12) + 3,
        { size: 9, color: COLORS.muted, align: a === 0 ? 'left' : a === 180 ? 'right' : 'center' });
    }
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.strokeStyle = rgba(COLORS.text, 0.5);
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Series
    for (let si = 0; si < series.length; si++) {
      const s = series[si] || {};
      const arr = s.data || s.values || [];
      const color = s.color || PALETTE[si % PALETTE.length];
      const pts = [];
      for (let i = 0; i < arr.length; i++) {
        const item = arr[i];
        let theta, val;
        if (item && typeof item === 'object') {
          theta = item.thetaDeg != null ? item.thetaDeg : item.deg;
          val = item.r != null ? item.r : item.value;
        } else {
          theta = thetaAxis[i] != null ? thetaAxis[i] : (arr.length > 1 ? i * 360 / (arr.length - 1) : 0);
          val = item;
        }
        if (!finite(theta) || !finite(val)) continue;
        const n = toNorm(val);
        const rad = theta * Math.PI / 180;
        pts.push({ x: cx + Math.cos(rad) * R * n, y: cy - Math.sin(rad) * R * n });
      }
      if (!pts.length) continue;
      ctx.strokeStyle = color;
      ctx.lineWidth = si === 0 ? 2 : 1.6;
      if (ctx.setLineDash) ctx.setLineDash(s.dashed ? [5, 4] : []);
      polyline(ctx, pts);
      if (ctx.setLineDash) ctx.setLineDash([]);
    }

    // Legend
    let lx = pad.l, ly = h - 16;
    for (let si = 0; si < series.length; si++) {
      const s = series[si] || {};
      const color = s.color || PALETTE[si % PALETTE.length];
      ctx.fillStyle = color;
      ctx.fillRect(lx, ly - 8, 14, 2.5);
      const label = s.name || ('Series ' + (si + 1));
      drawText(ctx, label, lx + 19, ly, { size: 10.5, color: COLORS.text });
      lx += 19 + measure(ctx, label, `10.5px ${FONT}`) + 18;
    }
    if (data.unit) drawText(ctx, data.unit, pad.l, pad.t - 6, { size: 10, color: COLORS.muted });
    return { cx, cy, radius: R };
  }

  // ---------------------------------------------------------------- TDR
  function tdr(canvas, data, opts) {
    data = data || {};
    opts = opts || {};
    const { ctx, w, h } = begin(canvas, opts, 640, 380);
    const pad = { l: 54, r: 22, t: data.title ? 46 : 18, b: 42 };
    const x0 = pad.l, y0 = pad.t, x1 = w - pad.r, y1 = h - pad.b;
    axisFrame(ctx, w, h, pad, data.title, data.subtitle);
    let dist = data.distMm || data.dist || [];
    let z = data.zOhm || data.z || [];
    const portZ = finite(data.portZ) && data.portZ > 0 ? data.portZ : 50;
    const tolPct = finite(data.tolPct) ? data.tolPct : (opts.tolPct != null ? opts.tolPct : 10);
    const xe = extent(dist);
    const ze = extent(z);
    const tolLo = portZ * (1 - tolPct / 100), tolHi = portZ * (1 + tolPct / 100);
    const yMinRaw = Math.min(ze.min, tolLo, portZ) - 2;
    const yMaxRaw = Math.max(ze.max, tolHi, portZ) + 2;
    const xr = x0 === x1 ? { min: 0, max: 1 } : (xe.min === xe.max ? { min: xe.min - 1, max: xe.max + 1 } : xe);
    const yr = yMinRaw === yMaxRaw ? { min: yMinRaw - 1, max: yMaxRaw + 1 } : { min: yMinRaw, max: yMaxRaw };
    const mapX = v => x0 + (safe(v) - xr.min) / (xr.max - xr.min || 1) * (x1 - x0);
    const mapY = v => y1 - (safe(v) - yr.min) / (yr.max - yr.min || 1) * (y1 - y0);

    // tolerance band
    ctx.fillStyle = rgba(COLORS.green, 0.10);
    ctx.fillRect(x0, mapY(tolHi), x1 - x0, Math.max(0, mapY(tolLo) - mapY(tolHi)));
    ctx.strokeStyle = rgba(COLORS.green, 0.38);
    if (ctx.setLineDash) ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(x0, mapY(tolHi)); ctx.lineTo(x1, mapY(tolHi));
    ctx.moveTo(x0, mapY(tolLo)); ctx.lineTo(x1, mapY(tolLo));
    ctx.stroke();
    if (ctx.setLineDash) ctx.setLineDash([]);
    const xt = niceTicks(xr.min, xr.max, 6);
    const yt = niceTicks(yr.min, yr.max, 5);
    gridLines(ctx, x0, y0, x1, y1, xt, yt, mapX, mapY);

    // plot impedance
    const pts = [];
    const n = Math.min(dist.length, z.length);
    for (let i = 0; i < n; i++) {
      if (!finite(dist[i]) || !finite(z[i])) continue;
      pts.push({ x: mapX(dist[i]), y: mapY(z[i]) });
    }
    ctx.strokeStyle = COLORS.blue;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    polyline(ctx, pts);

    // markers (steps/discontinuities)
    const markers = Array.isArray(data.markers) ? data.markers : [];
    for (let mi = 0; mi < markers.length; mi++) {
      const m = markers[mi] || {};
      const mv = m.distMm != null ? m.distMm : (m.x != null ? m.x : m.mm);
      if (!finite(mv)) continue;
      const mx = mapX(mv);
      ctx.strokeStyle = m.color || COLORS.gold;
      if (ctx.setLineDash) ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(mx, y0); ctx.lineTo(mx, y1);
      ctx.stroke();
      if (ctx.setLineDash) ctx.setLineDash([]);
      const label = m.label != null ? m.label : (fmtNum(mv) + ' mm');
      tag(ctx, String(label), clamp(mx + 5, x0 + 2, x1 - 60), y0 + 10, m.color || COLORS.gold);
    }

    // portZ reference
    ctx.strokeStyle = rgba(COLORS.text, 0.28);
    if (ctx.setLineDash) ctx.setLineDash([2, 4]);
    ctx.beginPath();
    ctx.moveTo(x0, mapY(portZ)); ctx.lineTo(x1, mapY(portZ));
    ctx.stroke();
    if (ctx.setLineDash) ctx.setLineDash([]);
    drawText(ctx, 'Z0 ' + fmtNum(portZ) + ' Ω', x1 - 4, mapY(portZ) - 4, { size: 9.5, color: COLORS.muted, align: 'right' });

    drawText(ctx, data.xlabel || 'Distance (mm)', (x0 + x1) / 2, h - 10, { size: 11, color: COLORS.muted, align: 'center' });
    drawYAxisTitle(ctx, data.ylabel || 'Impedance (Ω)', 12, (y0 + y1) / 2, { size: 11 });
    return { x0, y0, x1, y1, mapX, mapY };
  }

  // ---------------------------------------------------------------- Bode
  function bode(canvas, data, opts) {
    data = data || {};
    opts = opts || {};
    const hoverRedraw = !!canvas.__simBodeHoverCall;
    canvas.__simBodeHoverCall = false;
    if (!hoverRedraw) canvas.__simHover = null;
    const { ctx, w, h } = begin(canvas, opts, 680, 400);
    const freq = Array.isArray(data.freqHz) ? data.freqHz : (Array.isArray(data.freq) ? data.freq : []);
    const logX = data.xIsLog !== false;
    let series = Array.isArray(data.series) ? data.series : [];
    if (!series.length && Array.isArray(data.y)) series = [{ name: data.name || 'y', y: data.y, unit: data.unit }];
    // Title + subtitle sit at the top; reserve one more row below them for the
    // series legend so the two never paint over each other.
    const legendRow = series.length > 0;
    const rightSeries = series.some(s => s && (s.axis === 'right' || s.axis === 1 || s.axis === 'r'));
    const showRight = rightSeries || !!data.y2label;
    const pad = { l: 58, r: showRight ? 62 : 44, t: (data.title ? 46 : 18) + (legendRow ? 18 : 0), b: 46 };
    const x0 = pad.l, y0 = pad.t, x1 = w - pad.r, y1 = h - pad.b;
    axisFrame(ctx, w, h, pad, data.title, data.subtitle);

    const validFreq = freq.filter(finite);
    let fmin = validFreq.length ? Math.min(...validFreq) : 1;
    let fmax = validFreq.length ? Math.max(...validFreq) : 10;
    if (logX) {
      fmin = Math.max(fmin, 1e-12);
      if (!(fmin > 0)) fmin = 1e-6;
      if (fmax <= fmin) fmax = fmin * 10;
    } else if (fmax === fmin) { fmin -= 1; fmax += 1; }

    const axes = { left: { min: Infinity, max: -Infinity, unit: '', any: false }, right: { min: Infinity, max: -Infinity, unit: '', any: false } };
    for (let si = 0; si < series.length; si++) {
      const s = series[si] || {};
      const side = (s.axis === 'right' || s.axis === 1 || s.axis === 'r') ? 'right' : 'left';
      const ys = s.y || s.data || [];
      for (let i = 0; i < ys.length; i++) {
        const v = ys[i];
        if (!finite(v)) continue;
        const a = axes[side];
        a.any = true;
        if (v < a.min) a.min = v;
        if (v > a.max) a.max = v;
        if (s.unit && !a.unit) a.unit = s.unit;
      }
    }
    for (const side of ['left', 'right']) {
      const a = axes[side];
      if (!a.any) { a.min = 0; a.max = 1; } else {
        const r = padRange(a.min, a.max, 0.08);
        a.min = r.min; a.max = r.max;
      }
    }

    const mapXf = f => {
      let u;
      if (logX) {
        const lf = Math.log10(Math.max(f, 1e-12));
        const l0 = Math.log10(fmin), l1 = Math.log10(fmax);
        u = (lf - l0) / (l1 - l0 || 1);
      } else u = (f - fmin) / (fmax - fmin || 1);
      return x0 + clamp01(u) * (x1 - x0);
    };
    const invX = px => {
      const u = (px - x0) / (x1 - x0 || 1);
      if (logX) return Math.pow(10, lerp(Math.log10(fmin), Math.log10(fmax), clamp01(u)));
      return lerp(fmin, fmax, clamp01(u));
    };
    const mapY = (v, side) => {
      const a = axes[side];
      return y1 - (safe(v) - a.min) / (a.max - a.min || 1) * (y1 - y0);
    };

    // x ticks
    let xt = [];
    if (logX) {
      const d0 = Math.floor(Math.log10(fmin)), d1 = Math.ceil(Math.log10(fmax));
      for (let d = d0; d <= d1; d++) {
        const base = Math.pow(10, d);
        for (const m of [1, 2, 5]) {
          const v = base * m;
          if (v >= fmin * (1 - 1e-9) && v <= fmax * (1 + 1e-9)) xt.push(v);
        }
      }
      if (xt.length < 2) xt = [fmin, fmax];
    } else xt = niceTicks(fmin, fmax, 6);
    const ytL = niceTicks(axes.left.min, axes.left.max, 5);
    const ytR = niceTicks(axes.right.min, axes.right.max, 5);

    gridLines(ctx, x0, y0, x1, y1, xt, ytL, mapXf, v => mapY(v, 'left'), false);
    if (showRight) {
      ctx.strokeStyle = COLORS.gridSoft;
      ctx.beginPath();
      for (const v of ytR) { const y = mapY(v, 'right'); ctx.moveTo(x0, y); ctx.lineTo(x1, y); }
      ctx.stroke();
    }
    for (const l of fitXLabels(ctx, xt, mapXf, { size: 10, gap: 10, min: 4, max: w - 4 })) {
      drawText(ctx, l.text, l.x, y1 + 16, { size: 10, color: COLORS.muted, align: 'center' });
    }
    for (const v of ytL) drawText(ctx, fmtNum(v), x0 - 8, mapY(v, 'left') + 3, { size: 10, color: COLORS.muted, align: 'right' });
    if (showRight) for (const v of ytR) drawText(ctx, fmtNum(v), x1 + 8, mapY(v, 'right') + 3, { size: 10, color: COLORS.muted, align: 'left' });

    drawText(ctx, data.xlabel || 'Frequency (Hz)', (x0 + x1) / 2, h - 10, { size: 11, color: COLORS.muted, align: 'center' });
    const leftLabel = data.ylabel || (axes.left.unit ? axes.left.unit : '');
    const rightLabel = data.y2label || (axes.right.unit ? axes.right.unit : '');
    if (leftLabel) drawYAxisTitle(ctx, leftLabel, 12, (y0 + y1) / 2, { size: 11 });
    if (rightLabel && showRight) drawYAxisTitle(ctx, rightLabel, w - 12, (y0 + y1) / 2, { size: 11 });

    // Series
    for (let si = 0; si < series.length; si++) {
      const s = series[si] || {};
      const side = (s.axis === 'right' || s.axis === 1 || s.axis === 'r') ? 'right' : 'left';
      const ys = s.y || s.data || [];
      const color = s.color || PALETTE[si % PALETTE.length];
      const pts = [];
      const n = Math.min(freq.length, ys.length);
      for (let i = 0; i < n; i++) {
        if (!finite(freq[i]) || !finite(ys[i])) continue;
        pts.push({ x: mapXf(freq[i]), y: mapY(ys[i], side) });
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      if (ctx.setLineDash) ctx.setLineDash(s.dashed ? [5, 4] : []);
      polyline(ctx, pts);
      if (ctx.setLineDash) ctx.setLineDash([]);
    }

    // Legend on its own row below the title/subtitle.
    if (legendRow) {
      let lx = x0;
      const ly = pad.t - 10;
      for (let si = 0; si < series.length; si++) {
        const s = series[si] || {};
        const color = s.color || PALETTE[si % PALETTE.length];
        ctx.fillStyle = color;
        ctx.fillRect(lx, ly - 3.5, 14, 2.5);
        const name = s.name || ('Series ' + (si + 1));
        const unit = s.unit ? String(s.unit) : '';
        const label = name + (unit && name.indexOf(unit) < 0 ? ' (' + unit + ')' : '');
        drawText(ctx, label, lx + 19, ly, { size: 10.5, color: COLORS.text });
        lx += 19 + measure(ctx, label, `10.5px ${FONT}`) + 18;
      }
    }

    function drawHover(hx, hy) {
      if (!finite(hx) || hx < x0 || hx > x1 || !freq.length) return;
      const f = invX(hx);
      let best = -1, bd = Infinity;
      for (let i = 0; i < freq.length; i++) {
        if (!finite(freq[i])) continue;
        const d = Math.abs(freq[i] - f);
        if (d < bd) { bd = d; best = i; }
      }
      if (best < 0) return;
      const px = mapXf(freq[best]);
      ctx.strokeStyle = rgba(COLORS.text, 0.35);
      if (ctx.setLineDash) ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(px, y0); ctx.lineTo(px, y1);
      ctx.stroke();
      if (ctx.setLineDash) ctx.setLineDash([]);
      const rows = [];
      for (let si = 0; si < series.length; si++) {
        const s = series[si] || {};
        const side = (s.axis === 'right' || s.axis === 1 || s.axis === 'r') ? 'right' : 'left';
        const ys = s.y || s.data || [];
        const v = ys[best];
        const color = s.color || PALETTE[si % PALETTE.length];
        if (finite(v)) {
          const py = mapY(v, side);
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.arc(px, py, 3, 0, Math.PI * 2);
          ctx.fill();
          rows.push({ text: `${s.name || ('S' + (si + 1))}: ${fmtNum(v)}${s.unit ? ' ' + s.unit : ''}`, color, y: py });
        }
      }
      const title = fmtFreq(freq[best]);
      const bw = Math.max(120, ...rows.map(r => measure(ctx, r.text, `10.5px ${FONT}`) + 16), measure(ctx, title, `600 11px ${FONT}`) + 16);
      const bh = 20 + rows.length * 16 + 6;
      let bx = clamp(px + 10, x0 + 2, x1 - bw - 2);
      let by = clamp(y0 + 8, y0 + 2, y1 - bh - 2);
      ctx.fillStyle = rgba('#0b0d13', 0.92);
      ctx.fillRect(bx, by, bw, bh);
      ctx.strokeStyle = COLORS.grid;
      ctx.lineWidth = 1;
      ctx.strokeRect(bx, by, bw, bh);
      drawText(ctx, title, bx + 8, by + 14, { font: `600 11px ${FONT}`, color: COLORS.text });
      for (let i = 0; i < rows.length; i++) {
        drawText(ctx, rows[i].text, bx + 8, by + 31 + i * 16, { size: 10.5, color: rows[i].color });
      }
    }

    if (hoverRedraw && canvas.__simHover) drawHover(canvas.__simHover.x, canvas.__simHover.y);
    attachHover(canvas, () => {
      canvas.__simBodeHoverCall = true;
      bode(canvas, data, opts);
    });
    return { x0, y0, x1, y1, mapXf, invX, mapY, drawHover };
  }

  // ---------------------------------------------------------------- Sweep
  function sweep(canvas, data, opts) {
    data = data || {};
    opts = opts || {};
    const { ctx, w, h } = begin(canvas, opts, 620, 380);
    const xs = Array.isArray(data.x) ? data.x : [];
    let series = Array.isArray(data.series) ? data.series : [];
    if (!series.length && Array.isArray(data.y)) series = [{ name: data.name || '', y: data.y, color: data.color }];
    const hasLegend = series.length > 1 && series.some(s => s && s.name);
    const pad = { l: 58, r: 24, t: (data.title ? 46 : 18) + (hasLegend ? 18 : 0), b: 46 };
    const x0 = pad.l, y0 = pad.t, x1 = w - pad.r, y1 = h - pad.b;
    axisFrame(ctx, w, h, pad, data.title, data.subtitle);

    let xmin = Infinity, xmax = -Infinity, ymin = Infinity, ymax = -Infinity;
    for (const s of series) {
      const sx = s && Array.isArray(s.x) ? s.x : xs;
      const sy = s && (s.y || s.data) || [];
      for (let i = 0; i < sx.length; i++) if (finite(sx[i])) { xmin = Math.min(xmin, sx[i]); xmax = Math.max(xmax, sx[i]); }
      for (let i = 0; i < sy.length; i++) if (finite(sy[i])) { ymin = Math.min(ymin, sy[i]); ymax = Math.max(ymax, sy[i]); }
    }
    if (!finite(xmin)) { xmin = 0; xmax = 1; }
    if (!finite(ymin)) { ymin = 0; ymax = 1; }
    if (xmin === xmax) { xmin -= 1; xmax += 1; }
    if (ymin === ymax) { const d = Math.abs(ymin) > 1e-12 ? Math.abs(ymin) * 0.1 : 1; ymin -= d; ymax += d; }
    const yr = padRange(ymin, ymax, 0.08);
    ymin = yr.min; ymax = yr.max;
    const mapX = v => x0 + (safe(v) - xmin) / (xmax - xmin || 1) * (x1 - x0);
    const mapY = v => y1 - (safe(v) - ymin) / (ymax - ymin || 1) * (y1 - y0);
    const xt = niceTicks(xmin, xmax, 6);
    const yt = niceTicks(ymin, ymax, 5);
    gridLines(ctx, x0, y0, x1, y1, xt, yt, mapX, mapY);

    for (let si = 0; si < series.length; si++) {
      const s = series[si] || {};
      const sx = Array.isArray(s.x) ? s.x : xs;
      const sy = s.y || s.data || [];
      const color = s.color || PALETTE[si % PALETTE.length];
      const pts = [];
      for (let i = 0; i < sy.length; i++) {
        const xv = sx[i] != null ? sx[i] : i;
        if (!finite(xv) || !finite(sy[i])) continue;
        pts.push({ x: mapX(xv), y: mapY(sy[i]) });
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      if (ctx.setLineDash) ctx.setLineDash(s.dashed ? [5, 4] : []);
      polyline(ctx, pts);
      if (ctx.setLineDash) ctx.setLineDash([]);
      if (s.points) {
        ctx.fillStyle = color;
        for (const p of pts) { ctx.beginPath(); ctx.arc(p.x, p.y, 2.5, 0, Math.PI * 2); ctx.fill(); }
      }
    }
    drawText(ctx, data.xLabel || 'x', (x0 + x1) / 2, h - 10, { size: 11, color: COLORS.muted, align: 'center' });
    drawYAxisTitle(ctx, data.yLabel || 'y', 12, (y0 + y1) / 2, { size: 11 });
    if (hasLegend) {
      let lx = x0;
      const ly = pad.t - 10;
      for (let si = 0; si < series.length; si++) {
        const s = series[si] || {};
        if (!s.name) continue;
        const color = s.color || PALETTE[si % PALETTE.length];
        ctx.fillStyle = color;
        ctx.fillRect(lx, ly - 3.5, 14, 2.5);
        drawText(ctx, s.name, lx + 19, ly, { size: 10.5, color: COLORS.text });
        lx += 19 + measure(ctx, s.name, `10.5px ${FONT}`) + 18;
      }
    }
    return { x0, y0, x1, y1, mapX, mapY };
  }

  // ---------------------------------------------------------------- Heatmap
  function heatmap(canvas, data, opts) {
    data = data || {};
    opts = opts || {};
    const { ctx, w, h } = begin(canvas, opts, 620, 420);
    const showBar = data.colorbar !== false && opts.colorbar !== false;
    const pad = { l: 58, r: showBar ? 84 : 24, t: data.title ? 46 : 18, b: 46 };
    const x0 = pad.l, y0 = pad.t, x1 = w - pad.r, y1 = h - pad.b;
    axisFrame(ctx, w, h, pad, data.title, data.subtitle);
    const xs = Array.isArray(data.x) ? data.x : [];
    const ys = Array.isArray(data.y) ? data.y : [];
    let z = data.z || [];
    if (Array.isArray(z) && z.length && !Array.isArray(z[0])) {
      // flat row-major
      const nx = xs.length || 1, rows = [];
      for (let iy = 0; iy < (ys.length || Math.ceil(z.length / nx)); iy++) rows.push(z.slice(iy * nx, (iy + 1) * nx));
      z = rows;
    }
    const nx = xs.length || (z[0] ? z[0].length : 0);
    const ny = ys.length || z.length;
    const xmin = nx ? Math.min(...xs.filter(finite)) : 0, xmax = nx ? Math.max(...xs.filter(finite)) : 1;
    const ymin = ny ? Math.min(...ys.filter(finite)) : 0, ymax = ny ? Math.max(...ys.filter(finite)) : 1;
    const xr = xmin === xmax ? { min: xmin - 1, max: xmax + 1 } : { min: xmin, max: xmax };
    const yr = ymin === ymax ? { min: ymin - 1, max: ymax + 1 } : { min: ymin, max: ymax };
    let zmin = Infinity, zmax = -Infinity;
    for (let iy = 0; iy < z.length; iy++) {
      const row = z[iy] || [];
      for (let ix = 0; ix < row.length; ix++) {
        const v = row[ix];
        if (finite(v)) { if (v < zmin) zmin = v; if (v > zmax) zmax = v; }
      }
    }
    if (!finite(zmin)) { zmin = 0; zmax = 1; }
    if (zmin === zmax) zmax = zmin + 1;
    const mapX = v => x0 + (safe(v) - xr.min) / (xr.max - xr.min || 1) * (x1 - x0);
    const mapY = v => y1 - (safe(v) - yr.min) / (yr.max - yr.min || 1) * (y1 - y0);

    // cells: boundaries at midpoints between mapped coordinates
    const xb = [];
    for (let i = 0; i < nx; i++) {
      const a = i === 0 ? 0 : (mapX(xs[i - 1]) + mapX(xs[i])) / 2;
      const b = i === nx - 1 ? x1 : (mapX(xs[i]) + mapX(xs[i + 1])) / 2;
      xb.push([a, b]);
    }
    const yb = [];
    for (let i = 0; i < ny; i++) {
      // ys ascending typically; mapY descending
      const a = i === 0 ? y1 : (mapY(ys[i - 1]) + mapY(ys[i])) / 2;
      const b = i === ny - 1 ? y0 : (mapY(ys[i]) + mapY(ys[i + 1])) / 2;
      yb.push([Math.min(a, b), Math.max(a, b)]);
    }
    for (let iy = 0; iy < ny; iy++) {
      const row = z[iy] || [];
      for (let ix = 0; ix < nx; ix++) {
        const v = row[ix];
        if (!finite(v)) continue;
        const t = (v - zmin) / (zmax - zmin || 1);
        ctx.fillStyle = heatColor(t);
        const rx0 = xb[ix] ? xb[ix][0] : x0, rx1 = xb[ix] ? xb[ix][1] : x1;
        const ry0 = yb[iy] ? yb[iy][0] : y0, ry1 = yb[iy] ? yb[iy][1] : y1;
        ctx.fillRect(rx0, ry0, Math.max(0.5, rx1 - rx0), Math.max(0.5, ry1 - ry0));
      }
    }
    // axes
    const xt = niceTicks(xr.min, xr.max, 6);
    const yt = niceTicks(yr.min, yr.max, 5);
    ctx.strokeStyle = COLORS.grid;
    ctx.lineWidth = 1;
    ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
    for (const l of fitXLabels(ctx, xt, mapX, { size: 10, gap: 10, min: 4, max: w - 4 })) {
      drawText(ctx, l.text, l.x, y1 + 16, { size: 10, color: COLORS.muted, align: 'center' });
    }
    const yl = yt.map(v => ({ y: mapY(v), text: fmtNum(v) })).filter(l => finite(l.y)).sort((a, b) => a.y - b.y);
    let lastBottom = -Infinity;
    for (const l of yl) {
      if (l.y - 6 < lastBottom + 4) continue;
      drawText(ctx, l.text, x0 - 8, l.y + 3, { size: 10, color: COLORS.muted, align: 'right' });
      lastBottom = l.y + 6;
    }
    drawText(ctx, data.xLabel || 'x', (x0 + x1) / 2, h - 10, { size: 11, color: COLORS.muted, align: 'center' });
    drawYAxisTitle(ctx, data.yLabel || 'y', 12, (y0 + y1) / 2, { size: 11 });

    if (showBar) {
      const bx = w - pad.r + 18, bw = 12, by0 = y0, by1 = y1;
      const steps = 40;
      for (let i = 0; i < steps; i++) {
        ctx.fillStyle = heatColor(1 - i / (steps - 1));
        ctx.fillRect(bx, by0 + (by1 - by0) * i / steps, bw, (by1 - by0) / steps + 0.6);
      }
      ctx.strokeStyle = COLORS.grid;
      ctx.strokeRect(bx, by0, bw, by1 - by0);
      const bt = niceTicks(zmin, zmax, 4);
      for (const v of bt) {
        const y = by1 - (v - zmin) / (zmax - zmin || 1) * (by1 - by0);
        drawText(ctx, fmtNum(v), bx + bw + 5, y + 3, { size: 9, color: COLORS.muted });
        ctx.beginPath(); ctx.moveTo(bx + bw, y); ctx.lineTo(bx + bw + 3, y); ctx.stroke();
      }
      if (data.zLabel) drawText(ctx, data.zLabel, bx - 4, by0 - 8, { size: 9.5, color: COLORS.muted });
    }
    return { x0, y0, x1, y1, zmin, zmax, mapX, mapY };
  }

  // ---------------------------------------------------------------- Waveform
  function waveform(canvas, data, opts) {
    data = data || {};
    opts = opts || {};
    const { ctx, w, h } = begin(canvas, opts, 680, 360);
    const t = Array.isArray(data.t) ? data.t : [];
    let series = Array.isArray(data.series) ? data.series : [];
    if (!series.length && Array.isArray(data.y)) series = [{ name: data.name || '', y: data.y, color: data.color }];
    if (!series.length && Array.isArray(data.data)) series = [{ name: data.name || '', y: data.data }];
    const hasLegend = series.some(s => s && s.name);
    const pad = { l: 56, r: 22, t: (data.title ? 46 : 18) + (hasLegend ? 18 : 0), b: 44 };
    const x0 = pad.l, y0 = pad.t, x1 = w - pad.r, y1 = h - pad.b;
    axisFrame(ctx, w, h, pad, data.title, data.subtitle);

    let xmin = Infinity, xmax = -Infinity, ymin = Infinity, ymax = -Infinity;
    for (const s of series) {
      const sx = Array.isArray(s.t) ? s.t : t;
      const sy = s.y || s.data || [];
      for (let i = 0; i < sx.length; i++) if (finite(sx[i])) { xmin = Math.min(xmin, sx[i]); xmax = Math.max(xmax, sx[i]); }
      for (let i = 0; i < sy.length; i++) if (finite(sy[i])) { ymin = Math.min(ymin, sy[i]); ymax = Math.max(ymax, sy[i]); }
    }
    if (!finite(xmin)) { xmin = 0; xmax = 1; }
    if (!finite(ymin)) { ymin = -1; ymax = 1; }
    if (xmin === xmax) { xmin -= 0.5; xmax += 0.5; }
    if (ymin === ymax) { ymin -= 1; ymax += 1; }
    const yr = padRange(ymin, ymax, 0.1);
    ymin = yr.min; ymax = yr.max;
    const mapX = v => x0 + (safe(v) - xmin) / (xmax - xmin || 1) * (x1 - x0);
    const mapY = v => y1 - (safe(v) - ymin) / (ymax - ymin || 1) * (y1 - y0);
    const xt = niceTicks(xmin, xmax, 6);
    const yt = niceTicks(ymin, ymax, 5);
    gridLines(ctx, x0, y0, x1, y1, xt, yt, mapX, mapY);

    for (let si = 0; si < series.length; si++) {
      const s = series[si] || {};
      const sx = Array.isArray(s.t) ? s.t : t;
      const sy = s.y || s.data || [];
      const color = s.color || PALETTE[si % PALETTE.length];
      const pts = [];
      const n = Math.min(sx.length, sy.length);
      for (let i = 0; i < n; i++) {
        if (!finite(sx[i]) || !finite(sy[i])) continue;
        pts.push({ x: mapX(sx[i]), y: mapY(sy[i]) });
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = si === 0 ? 1.8 : 1.4;
      if (ctx.setLineDash) ctx.setLineDash(s.dashed ? [5, 4] : []);
      polyline(ctx, pts);
      if (ctx.setLineDash) ctx.setLineDash([]);
    }
    drawText(ctx, data.xlabel || 'Time', (x0 + x1) / 2, h - 10, { size: 11, color: COLORS.muted, align: 'center' });
    drawYAxisTitle(ctx, data.ylabel || (data.unit || 'Amplitude'), 12, (y0 + y1) / 2, { size: 11 });
    if (hasLegend) {
      let lx = x0;
      const ly = pad.t - 10;
      for (let si = 0; si < series.length; si++) {
        const s = series[si] || {};
        if (!s.name) continue;
        const color = s.color || PALETTE[si % PALETTE.length];
        ctx.fillStyle = color;
        ctx.fillRect(lx, ly - 3.5, 14, 2.5);
        drawText(ctx, s.name, lx + 19, ly, { size: 10.5, color: COLORS.text });
        lx += 19 + measure(ctx, s.name, `10.5px ${FONT}`) + 18;
      }
    }
    return { x0, y0, x1, y1, mapX, mapY };
  }

  // ---------------------------------------------------------------- Eye diagram
  function eye(canvas, data, opts) {
    data = data || {};
    opts = opts || {};
    const { ctx, w, h } = begin(canvas, opts, 560, 380);
    const pad = { l: 54, r: 22, t: data.title ? 46 : 18, b: 44 };
    const x0 = pad.l, y0 = pad.t, x1 = w - pad.r, y1 = h - pad.b;
    axisFrame(ctx, w, h, pad, data.title || 'Eye diagram', data.subtitle);
    let traces = Array.isArray(data.traces) ? data.traces : (Array.isArray(data.series) ? data.series : []);
    // normalize traces to arrays of numbers
    const lists = [];
    for (const tr of traces) {
      if (Array.isArray(tr)) lists.push(tr);
      else if (tr && Array.isArray(tr.y)) lists.push(tr.y);
      else if (tr && Array.isArray(tr.data)) lists.push(tr.data);
    }
    const t = Array.isArray(data.t) ? data.t : null;
    let n = t ? t.length : 0, ymin = Infinity, ymax = -Infinity;
    for (const l of lists) { n = Math.max(n, l.length); for (const v of l) if (finite(v)) { ymin = Math.min(ymin, v); ymax = Math.max(ymax, v); } }
    if (!n) n = 1;
    if (!finite(ymin)) { ymin = -1; ymax = 1; }
    if (ymin === ymax) { ymin -= 1; ymax += 1; }
    const yr = padRange(ymin, ymax, 0.12);
    ymin = yr.min; ymax = yr.max;
    const xmin = t && finite(t[0]) ? t[0] : 0;
    const xmax = t && finite(t[n - 1]) ? t[n - 1] : n - 1;
    const mapX = v => x0 + (safe(v) - xmin) / (xmax - xmin || 1) * (x1 - x0);
    const mapY = v => y1 - (safe(v) - ymin) / (ymax - ymin || 1) * (y1 - y0);
    const xt = niceTicks(xmin, xmax, 5);
    const yt = niceTicks(ymin, ymax, 5);
    gridLines(ctx, x0, y0, x1, y1, xt, yt, mapX, mapY);
    // zero line if visible
    if (ymin < 0 && ymax > 0) {
      ctx.strokeStyle = rgba(COLORS.text, 0.2);
      if (ctx.setLineDash) ctx.setLineDash([2, 4]);
      ctx.beginPath(); ctx.moveTo(x0, mapY(0)); ctx.lineTo(x1, mapY(0)); ctx.stroke();
      if (ctx.setLineDash) ctx.setLineDash([]);
    }
    for (let li = 0; li < lists.length; li++) {
      const l = lists[li];
      const pts = [];
      for (let i = 0; i < l.length; i++) {
        if (!finite(l[i])) continue;
        const xv = t && t[i] != null ? t[i] : i;
        pts.push({ x: mapX(xv), y: mapY(l[i]) });
      }
      ctx.strokeStyle = rgba(PALETTE[li % PALETTE.length], 0.45);
      ctx.lineWidth = 1;
      polyline(ctx, pts);
    }
    drawText(ctx, data.xlabel || 'Time', (x0 + x1) / 2, h - 10, { size: 11, color: COLORS.muted, align: 'center' });
    drawYAxisTitle(ctx, data.ylabel || data.unit || 'Amplitude', 12, (y0 + y1) / 2, { size: 11 });
    return { x0, y0, x1, y1, mapX, mapY };
  }

  // ---------------------------------------------------------------- Sparkline
  function mini(canvas, o) {
    o = o || {};
    const values = Array.isArray(o.values) ? o.values : (Array.isArray(o.data) ? o.data : []);
    const opts = Object.assign({ width: 120, height: 32, background: 'transparent', dpr: o.dpr }, o);
    const { ctx, w, h } = begin(canvas, opts, 120, 32);
    const pad = 3;
    const e = extent(values);
    const x0 = pad, x1 = w - pad, y0 = pad, y1 = h - pad;
    const color = o.color || COLORS.blue;
    if (!values.length) return { w, h };
    const mapX = i => x0 + (values.length > 1 ? i / (values.length - 1) : 0.5) * (x1 - x0);
    const mapY = v => y1 - (safe(v) - e.min) / (e.max - e.min || 1) * (y1 - y0);
    const pts = values.map((v, i) => ({ x: mapX(i), y: mapY(v) })).filter(p => finite(p.x) && finite(p.y));
    if (o.fill !== false && pts.length > 1) {
      ctx.beginPath();
      smoothPath(ctx, pts, 0.8, false);
      ctx.lineTo(pts[pts.length - 1].x, y1);
      ctx.lineTo(pts[0].x, y1);
      ctx.closePath();
      ctx.fillStyle = rgba(color, 0.14);
      ctx.fill();
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = o.lineWidth || 1.6;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    smoothPath(ctx, pts, 0.8, false);
    ctx.stroke();
    if (o.dot !== false && pts.length) {
      const last = pts[pts.length - 1];
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(last.x, last.y, 2, 0, Math.PI * 2);
      ctx.fill();
    }
    return { w, h };
  }

  return {
    colors: COLORS,
    palette: PALETTE,
    smith, polar, tdr, bode, sweep, heatmap, waveform, eye, mini,
    gammaToZ, zToGamma, dB, vswr: vswrFromGamma,
    niceTicks, smoothPath, withHiDPI, downloadPng, attachHover,
    smithArcPoints, smithResistanceCircle, freqColor, heatColor,
  };
});
