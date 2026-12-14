/* CAMView — trace-sim-cutout: isolate a trace/net (or an arbitrary rectangle)
 * from a large board model so RF simulation can run on a small cut-out.
 *
 * Pure module (no DOM), classic script (window.TraceSimCutout) and require()
 * in Node.
 *
 * Units
 * -----
 * Internally everything is in MODEL units.  Public rects are in millimetres
 * (the unit the rest of trace-sim works in) and are converted with
 * unitMM(model.units) / k on the way in and out:
 *   modelRect = rectMm / k        (k = mm per model unit)
 *   rectMm    = modelRect * k
 * model.bb, item.bb, model.cutout.rect and model.cutout.sourceBBox are in
 * model units.  targetBBox()/isolateTarget() return `rect` in mm, matching the
 * rect argument of cropModel().
 *
 * Crop behaviour
 * --------------
 * - items whose bounding box is completely inside the rect: cloned untouched.
 * - open strokes (poly, !fill, w>0): centreline clipped with Liang-Barsky;
 *   a polyline that leaves and re-enters the rect is split into several items.
 * - filled polygons (poly, fill=true): outer ring and holes clipped with
 *   Sutherland-Hodgman (simple/even-odd rings; see caveat for concave
 *   polygons split by the rect).
 * - circles, arcs, text and unknown/pad item types: kept whole if their
 *   bounding box intersects the rect (conservative, never partially trimmed).
 * - DRILL layer items are filtered by a representative point (centre of a
 *   hit, bbox centre of a slot/route) inside the rect; kept drill items are
 *   not clipped.
 * Negative (clear) items are clipped like dark ones, so a clear shape only
 * erases copper inside the cut-out.
 */
(function (root, factory) {
  const req = n => (typeof require === 'function' ? require(n) : null);
  const api = factory(root, root.TraceSim || req('./trace-sim.js'), root.GerberNets || req('./gerber-nets.js'));
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TraceSimCutout = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root, TraceSim, GerberNets) {
  'use strict';

  const EPS = 1e-9;

  function unitMM(units) {
    if (typeof units === 'string') {
      const s = units.toLowerCase();
      if (s === 'mm') return 1;
      if (s === 'in' || s === 'inch' || s === 'inches') return 25.4;
      if (s === 'mil' || s === 'mils') return 0.0254;
    }
    if (units === 1) return 1;
    if (units === 2) return 25.4;
    if (units === 3) return 0.0254;
    return 1;
  }

  function validBB(bb) {
    if (!bb || bb.length !== 4) return false;
    for (let i = 0; i < 4; i++) if (!Number.isFinite(bb[i])) return false;
    return true;
  }
  function copyBB(bb) {
    return [bb[0], bb[1], bb[2], bb[3]];
  }
  function unionBB(list) {
    let b = null;
    for (const q of list) {
      if (!validBB(q)) continue;
      if (!b) b = copyBB(q);
      else {
        if (q[0] < b[0]) b[0] = q[0];
        if (q[1] < b[1]) b[1] = q[1];
        if (q[2] > b[2]) b[2] = q[2];
        if (q[3] > b[3]) b[3] = q[3];
      }
    }
    return b;
  }
  function bbOverlap(bb, r) {
    return bb[2] >= r[0] && bb[0] <= r[2] && bb[3] >= r[1] && bb[1] <= r[3];
  }
  function bbInside(bb, r) {
    return bb[0] >= r[0] - EPS && bb[1] >= r[1] - EPS && bb[2] <= r[2] + EPS && bb[3] <= r[3] + EPS;
  }

  // ---------- model / item bounding boxes ----------
  function itemGeomBB(it) {
    if (!it) return null;
    if (it.t === 'circ') {
      const cx = +it.cx, cy = +it.cy;
      if (Number.isFinite(cx) && Number.isFinite(cy)) {
        const w = Number.isFinite(+it.w) ? +it.w : 0;
        const r = Math.abs(Number.isFinite(+it.r) ? +it.r : 0) + (it.fill ? 0 : w / 2);
        return [cx - r, cy - r, cx + r, cy + r];
      }
    }
    if (it.t === 'poly' || Array.isArray(it.pts)) {
      const p = it.pts;
      if (p && p.length >= 2) {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, any = false;
        for (let i = 0; i + 1 < p.length; i += 2) {
          const x = +p[i], y = +p[i + 1];
          if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
          any = true;
          if (x < x0) x0 = x; if (x > x1) x1 = x;
          if (y < y0) y0 = y; if (y > y1) y1 = y;
        }
        if (any) {
          const h = (Number.isFinite(+it.w) ? +it.w : 0) / 2;
          return [x0 - h, y0 - h, x1 + h, y1 + h];
        }
      }
    }
    if (it.t === 'arc') {
      const cx = +it.cx, cy = +it.cy, w = Number.isFinite(+it.w) ? +it.w : 0;
      if (Number.isFinite(cx) && Number.isFinite(cy)) {
        const ax = +it.x0, ay = +it.y0, bx = +it.x, by = +it.y;
        let r = 0;
        if (Number.isFinite(ax) && Number.isFinite(ay)) r = Math.max(r, Math.hypot(ax - cx, ay - cy));
        if (Number.isFinite(bx) && Number.isFinite(by)) r = Math.max(r, Math.hypot(bx - cx, by - cy));
        if (r > 0) return [cx - r - w / 2, cy - r - w / 2, cx + r + w / 2, cy + r + w / 2];
      }
    }
    if (it.t === 'text' && it.m) {
      const m = it.m, sc = Math.max(1, Math.hypot(m[0], m[1]), Math.hypot(m[2], m[3]));
      const h = sc * (it.h || 0) * (2 + String(it.str || '').length);
      if (Number.isFinite(m[4]) && Number.isFinite(m[5])) return [m[4] - h, m[5] - h, m[4] + h, m[5] + h];
    }
    if (validBB(it.bb)) return copyBB(it.bb);
    if (Number.isFinite(+it.cx) && Number.isFinite(+it.cy)) {
      const r = Number.isFinite(+it.r) ? Math.abs(+it.r) : 0;
      return [it.cx - r, it.cy - r, it.cx + r, it.cy + r];
    }
    return null;
  }

  function itemBBox(it) {
    if (validBB(it && it.bb)) return copyBB(it.bb);
    return itemGeomBB(it);
  }

  function modelBBox(model) {
    if (!model) return null;
    if (validBB(model.bb)) return copyBB(model.bb);
    if (validBB(model.allBB)) return copyBB(model.allBB);
    const list = [];
    for (const it of model.items || []) {
      const b = itemBBox(it);
      if (b) list.push(b);
    }
    return unionBB(list);
  }

  // ---------- rectangle helpers ----------
  // bb and clipBb are in MODEL units; marginMm is in millimetres.  Returns the
  // expanded rect in model units, or null when margin / clip leaves it empty.
  function expandRect(bb, marginMm, units, clipBb) {
    if (!validBB(bb)) throw new TypeError('expandRect: bb must be [x0,y0,x1,y1]');
    const k = unitMM(units);
    const m = (Number.isFinite(+marginMm) ? +marginMm : 0) / k;
    let x0 = Math.min(bb[0], bb[2]) - m, x1 = Math.max(bb[0], bb[2]) + m;
    let y0 = Math.min(bb[1], bb[3]) - m, y1 = Math.max(bb[1], bb[3]) + m;
    if (clipBb !== undefined && clipBb !== null) {
      if (!validBB(clipBb)) throw new TypeError('expandRect: clipBb must be [x0,y0,x1,y1]');
      x0 = Math.max(x0, Math.min(clipBb[0], clipBb[2]));
      y0 = Math.max(y0, Math.min(clipBb[1], clipBb[3]));
      x1 = Math.min(x1, Math.max(clipBb[0], clipBb[2]));
      y1 = Math.min(y1, Math.max(clipBb[1], clipBb[3]));
    }
    if (x0 > x1 || y0 > y1) return null;
    return [x0, y0, x1, y1];
  }

  // ---------- clipping primitives ----------
  // Liang-Barsky segment clip against [x0,y0,x1,y1].
  function clipSeg(ax, ay, bx, by, r) {
    const xmin = r[0], ymin = r[1], xmax = r[2], ymax = r[3];
    let t0 = 0, t1 = 1;
    const dx = bx - ax, dy = by - ay;
    const p = [-dx, dx, -dy, dy];
    const q = [ax - xmin, xmax - ax, ay - ymin, ymax - ay];
    for (let i = 0; i < 4; i++) {
      if (p[i] === 0) {
        if (q[i] < 0) return null;
      } else {
        const t = q[i] / p[i];
        if (p[i] < 0) {
          if (t > t1) return null;
          if (t > t0) t0 = t;
        } else {
          if (t < t0) return null;
          if (t < t1) t1 = t;
        }
      }
    }
    return [ax + t0 * dx, ay + t0 * dy, ax + t1 * dx, ay + t1 * dy];
  }

  function dedupeRing(pts, closed) {
    const out = [];
    for (let i = 0; i + 1 < pts.length; i += 2) {
      const x = pts[i], y = pts[i + 1];
      if (out.length >= 2 && Math.abs(x - out[out.length - 2]) <= EPS && Math.abs(y - out[out.length - 1]) <= EPS) continue;
      out.push(x, y);
    }
    if (closed && out.length >= 4) {
      const n = out.length;
      if (Math.abs(out[0] - out[n - 2]) <= EPS && Math.abs(out[1] - out[n - 1]) <= EPS) out.length = n - 2;
    }
    return out;
  }
  function dedupeLine(pts) {
    return dedupeRing(pts, false);
  }
  function ringArea2(pts) {
    let a = 0;
    const n = pts.length;
    if (n < 6) return 0;
    for (let i = 0; i < n; i += 2) {
      const j = (i + 2) % n;
      a += pts[i] * pts[j + 1] - pts[j] * pts[i + 1];
    }
    return a;
  }
  function ringBB(pts) {
    if (!pts || pts.length < 2) return null;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, any = false;
    for (let i = 0; i + 1 < pts.length; i += 2) {
      const x = pts[i], y = pts[i + 1];
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      any = true;
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    return any ? [x0, y0, x1, y1] : null;
  }
  function samePts(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > EPS) return false;
    return true;
  }

  // One Sutherland-Hodgman half-plane pass.  edge: 0 left, 1 right, 2 bottom, 3 top.
  function clipHalf(pts, edge, v) {
    const n = pts.length;
    if (n < 2) return [];
    const out = [];
    const inside = (x, y) => edge === 0 ? x >= v : edge === 1 ? x <= v : edge === 2 ? y >= v : y <= v;
    const cross = (px, py, cx, cy) => {
      if (edge === 0 || edge === 1) {
        const d = cx - px;
        const t = Math.abs(d) > 1e-300 ? (v - px) / d : 0;
        return [v, py + (cy - py) * t];
      }
      const d = cy - py;
      const t = Math.abs(d) > 1e-300 ? (v - py) / d : 0;
      return [px + (cx - px) * t, v];
    };
    let px = pts[n - 2], py = pts[n - 1], pin = inside(px, py);
    for (let i = 0; i < n; i += 2) {
      const cx = pts[i], cy = pts[i + 1], cin = inside(cx, cy);
      if (cin) {
        if (!pin) { const q = cross(px, py, cx, cy); out.push(q[0], q[1]); }
        out.push(cx, cy);
      } else if (pin) {
        const q = cross(px, py, cx, cy); out.push(q[0], q[1]);
      }
      px = cx; py = cy; pin = cin;
    }
    return out;
  }
  function clipRingToRect(pts, r) {
    if (!pts || pts.length < 6) return [];
    let poly = pts.slice();
    poly = clipHalf(poly, 0, r[0]); if (poly.length < 6) return [];
    poly = clipHalf(poly, 1, r[2]); if (poly.length < 6) return [];
    poly = clipHalf(poly, 2, r[1]); if (poly.length < 6) return [];
    poly = clipHalf(poly, 3, r[3]); if (poly.length < 6) return [];
    poly = dedupeRing(poly, true);
    if (poly.length < 6) return [];
    if (Math.abs(ringArea2(poly)) <= 1e-18) return [];
    return poly;
  }

  // Clip an open/closed stroked polyline.  Returns { pieces: [flat pts...], changed }.
  function clipPolyline(it, r) {
    const src = it.pts;
    const pieces = [];
    let cur = [];
    let changed = false;
    const flush = () => {
      if (cur.length >= 4) {
        const p = dedupeLine(cur);
        if (p.length >= 4) pieces.push(p);
      }
      cur = [];
    };
    const add = (ax, ay, bx, by, origLen) => {
      const c = clipSeg(ax, ay, bx, by, r);
      if (!c) {
        if (origLen > EPS) changed = true;
        flush();
        return;
      }
      const clen = Math.hypot(c[2] - c[0], c[3] - c[1]);
      if (clen <= EPS && origLen > EPS) {
        changed = true;
        flush();
        return;
      }
      if (Math.abs(c[0] - ax) > EPS || Math.abs(c[1] - ay) > EPS ||
          Math.abs(c[2] - bx) > EPS || Math.abs(c[3] - by) > EPS) changed = true;
      if (!cur.length) cur.push(c[0], c[1], c[2], c[3]);
      else {
        const lx = cur[cur.length - 2], ly = cur[cur.length - 1];
        if (Math.hypot(c[0] - lx, c[1] - ly) <= EPS) {
          if (Math.hypot(c[2] - lx, c[3] - ly) > EPS) cur.push(c[2], c[3]);
        } else {
          flush();
          cur.push(c[0], c[1], c[2], c[3]);
        }
      }
    };
    const n = src.length;
    for (let i = 0; i + 3 < n; i += 2) {
      const ax = src[i], ay = src[i + 1], bx = src[i + 2], by = src[i + 3];
      const len = Math.hypot(bx - ax, by - ay);
      if (len <= EPS) continue;
      add(ax, ay, bx, by, len);
    }
    if (it.closed && n >= 4) {
      const ax = src[n - 2], ay = src[n - 1], bx = src[0], by = src[1];
      const len = Math.hypot(bx - ax, by - ay);
      if (len > EPS) add(ax, ay, bx, by, len);
    }
    flush();
    return { pieces, changed };
  }

  function clipPolygonItem(it, r) {
    const srcClean = dedupeRing(it.pts, true);
    const ring = clipRingToRect(it.pts, r);
    if (!ring.length) return { empty: true };
    const holes = [];
    let holesChanged = false;
    if (Array.isArray(it.holes)) {
      for (const h of it.holes) {
        if (!h || h.length < 6) continue;
        const clean = dedupeRing(h, true);
        const hb = ringBB(clean);
        if (hb && bbInside(hb, r)) { holes.push(clean.slice()); continue; }
        const hc = clipRingToRect(h, r);
        if (hc.length) { holes.push(hc); if (!samePts(hc, clean)) holesChanged = true; }
        else holesChanged = true;
      }
    }
    const changedRing = !samePts(ring, srcClean);
    const changed = changedRing || holesChanged || (Array.isArray(it.holes) && it.holes.length && holes.length !== it.holes.length);
    return { ring, holes, changed, hadHoles: Array.isArray(it.holes) && it.holes.length > 0 };
  }

  // ---------- cloning ----------
  function clonePlain(v) {
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) {
      const out = new Array(v.length);
      for (let i = 0; i < v.length; i++) out[i] = clonePlain(v[i]);
      return out;
    }
    if (v instanceof Set) return new Set(v);
    if (v instanceof Map) return new Map(v);
    if (ArrayBuffer.isView(v)) return v.slice ? v.slice() : v;
    if (v instanceof Date) return new Date(v.getTime());
    if (v instanceof RegExp) return new RegExp(v.source, v.flags);
    const o = {};
    for (const k of Object.keys(v)) o[k] = clonePlain(v[k]);
    return o;
  }

  function cloneItem(it, over) {
    const o = {};
    for (const k of Object.keys(it)) {
      if (over && Object.prototype.hasOwnProperty.call(over, k)) continue;
      const v = it[k];
      if (k === 'pts' || k === 'bb') {
        if (v && typeof v.slice === 'function') o[k] = Array.isArray(v) ? v.slice() : Array.prototype.slice.call(v);
        else o[k] = clonePlain(v);
      } else if (k === 'holes') {
        o[k] = Array.isArray(v) ? v.map(h => h && typeof h.slice === 'function' ? (Array.isArray(h) ? h.slice() : h.slice()) : clonePlain(h)) : clonePlain(v);
      } else if (v && typeof v === 'object') {
        o[k] = clonePlain(v);
      } else {
        o[k] = v;
      }
    }
    if (over) {
      for (const k of Object.keys(over)) {
        const v = over[k];
        if (v === undefined) { delete o[k]; continue; }
        if ((k === 'pts' || k === 'bb' || k === 'holes') && v && typeof v.slice === 'function') {
          o[k] = Array.isArray(v) ? (k === 'holes' ? v.map(h => h.slice ? h.slice() : clonePlain(h)) : v.slice()) : Array.prototype.slice.call(v);
        } else {
          o[k] = clonePlain(v);
        }
      }
    }
    return o;
  }

  function cloneModelShell(model) {
    const out = Object.assign({}, model);
    out.items = [];
    out.layers = model.layers && typeof model.layers === 'object' ? clonePlain(model.layers) : {};
    if (Array.isArray(model.bb)) out.bb = model.bb.slice();
    if (Array.isArray(model.allBB)) out.allBB = model.allBB.slice();
    if (Array.isArray(model.files)) out.files = model.files.slice();
    if (Array.isArray(model.warnings)) out.warnings = model.warnings.slice();
    if (model.layerSources) out.layerSources = clonePlain(model.layerSources);
    if (model.layerSourceIdx) out.layerSourceIdx = clonePlain(model.layerSourceIdx);
    if (model.flipMap) out.flipMap = clonePlain(model.flipMap);
    if (model.pinNet) out.pinNet = clonePlain(model.pinNet);
    if (model.R) out.R = clonePlain(model.R);
    delete out.cutout;
    return out;
  }

  function drillPoint(it) {
    if (it.t === 'circ') {
      if (Number.isFinite(+it.cx) && Number.isFinite(+it.cy)) return [+it.cx, +it.cy];
    }
    if (Array.isArray(it.pts) && it.pts.length >= 2) {
      const b = ringBB(it.pts);
      if (b) return [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
    }
    if (validBB(it.bb)) return [(it.bb[0] + it.bb[2]) / 2, (it.bb[1] + it.bb[3]) / 2];
    return null;
  }

  function pointInsideRect(pt, r) {
    return !!pt && pt[0] >= r[0] - EPS && pt[0] <= r[2] + EPS && pt[1] >= r[1] - EPS && pt[1] <= r[3] + EPS;
  }

  // ---------- target geometry ----------
  function resolveCollectPath(opts) {
    if (opts && typeof opts.collectPath === 'function') return opts.collectPath;
    if (root && root.TraceSim && typeof root.TraceSim.collectPath === 'function') return root.TraceSim.collectPath;
    if (TraceSim && typeof TraceSim.collectPath === 'function') return TraceSim.collectPath;
    return null;
  }
  function resolveDeriveNets() {
    if (root && root.GerberNets && typeof root.GerberNets.deriveNets === 'function') return root.GerberNets.deriveNets;
    if (GerberNets && typeof GerberNets.deriveNets === 'function') return GerberNets.deriveNets;
    return null;
  }

  function pathBBox(path) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, any = false;
    const add = (x, y, h) => {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      any = true;
      if (x - h < x0) x0 = x - h; if (x + h > x1) x1 = x + h;
      if (y - h < y0) y0 = y - h; if (y + h > y1) y1 = y + h;
    };
    const addSeg = seg => {
      if (!seg) return;
      const w = Number.isFinite(+seg.widthMm) ? +seg.widthMm : 0;
      const h = w / 2;
      if (Array.isArray(seg.parts)) {
        for (const pts of seg.parts) {
          if (!pts) continue;
          for (let i = 0; i + 1 < pts.length; i += 2) add(+pts[i], +pts[i + 1], h);
        }
      } else if (Array.isArray(seg.pts)) {
        for (let i = 0; i + 1 < seg.pts.length; i += 2) add(+seg.pts[i], +seg.pts[i + 1], h);
      }
      if (seg.a && seg.b) {
        add(+seg.a[0], +seg.a[1], h);
        add(+seg.b[0], +seg.b[1], h);
      }
    };
    if (Array.isArray(path)) {
      if (!path.length) return null;
      if (typeof path[0] === 'number') {
        for (let i = 0; i + 1 < path.length; i += 2) add(+path[i], +path[i + 1], 0);
      } else {
        for (const seg of path) addSeg(seg);
      }
    } else if (path && Array.isArray(path.segments)) {
      for (const seg of path.segments) addSeg(seg);
    } else if (path && Array.isArray(path.parts)) {
      addSeg(path);
    } else if (path && Array.isArray(path.pts)) {
      addSeg(path);
    }
    return any ? [x0, y0, x1, y1] : null;
  }

  function fallbackTargetBBox(model, target, k) {
    let items = null;
    if (target.item) items = [target.item];
    else if (target.net !== undefined && target.net !== null) items = (model.items || []).filter(it => it && it.net === target.net && !it.neg);
    if (!items || !items.length) return null;
    const bbs = [];
    for (const it of items) {
      const b = itemBBox(it);
      if (!b) continue;
      bbs.push([b[0] * k, b[1] * k, b[2] * k, b[3] * k]);
    }
    return unionBB(bbs);
  }

  function targetBBox(model, target, marginMm, opts) {
    if (!model) throw new Error('No design is open.');
    if (!target || typeof target !== 'object') throw new TypeError('target must be {net}, {item}, {path} or {rect}');
    opts = opts || {};
    const units = Number.isFinite(model.units) ? model.units : 1;
    const k = unitMM(units);
    let clipBb = opts.clipBb;
    if (!clipBb && opts.clip) clipBb = modelBBox(model);
    const finish = (baseMm, paths, warnings, targetType) => {
      if (!validBB(baseMm)) throw new Error('Target has no finite bounding box.');
      const baseM = [baseMm[0] / k, baseMm[1] / k, baseMm[2] / k, baseMm[3] / k];
      const exp = expandRect(baseM, marginMm, units, clipBb);
      if (!exp) throw new Error('The target rectangle is empty after clipping.');
      const rectMm = [exp[0] * k, exp[1] * k, exp[2] * k, exp[3] * k];
      return { rect: rectMm, units, paths, warnings: warnings || [], target: targetType, unitMM: k };
    };

    if (target.rect !== undefined) {
      const r = target.rect;
      if (!r || r.length !== 4 || !Array.from(r).every(Number.isFinite)) throw new TypeError('target.rect must be [x0,y0,x1,y1] in mm');
      const x0 = Math.min(+r[0], +r[2]), x1 = Math.max(+r[0], +r[2]);
      const y0 = Math.min(+r[1], +r[3]), y1 = Math.max(+r[1], +r[3]);
      return finish([x0, y0, x1, y1], null, [], 'rect');
    }

    if (target.path !== undefined) {
      const p = target.path;
      const bb = pathBBox(p);
      if (!bb) throw new Error('The target path has no geometry.');
      const warnings = p && Array.isArray(p.warnings) ? p.warnings.slice() : [];
      return finish(bb, p, warnings, 'path');
    }

    let pathOpts = null;
    if (target.item) pathOpts = { item: target.item, onlyItem: true };
    else if (target.net !== undefined && target.net !== null) pathOpts = { net: target.net };
    else throw new Error('Target must have net, item, path or rect.');

    const collectPath = resolveCollectPath(opts);
    let paths = null, bbMm = null, warnings = [];
    let collectErr = null;
    if (collectPath) {
      try {
        const p = collectPath(model, pathOpts);
        const b = pathBBox(p);
        if (!b) throw new Error('The target path has no geometry.');
        paths = p; bbMm = b;
        if (p && Array.isArray(p.warnings)) warnings = p.warnings.slice();
      } catch (e) {
        collectErr = e;
      }
    }
    if (!bbMm) {
      bbMm = fallbackTargetBBox(model, target, k);
      if (!bbMm) {
        if (collectErr) throw collectErr;
        throw new Error(target.item ? 'The selected object has no geometry.' : `Net ${target.net} has no geometry to isolate.`);
      }
      paths = paths || null;
    }
    return finish(bbMm, paths, warnings, target.item ? 'item' : 'net');
  }

  // ---------- crop ----------
  function cropModel(model, rect, opts) {
    if (!model || !Array.isArray(model.items)) throw new TypeError('cropModel: model with items is required.');
    opts = opts || {};
    if (!rect || rect.length !== 4) throw new TypeError('cropModel: rect must be [x0,y0,x1,y1] in mm');
    for (let i = 0; i < 4; i++) if (!Number.isFinite(+rect[i])) throw new TypeError('cropModel: rect must contain finite numbers');
    const units = Number.isFinite(model.units) ? model.units : 1;
    const k = unitMM(units);
    const r = [
      Math.min(+rect[0], +rect[2]) / k, Math.min(+rect[1], +rect[3]) / k,
      Math.max(+rect[0], +rect[2]) / k, Math.max(+rect[1], +rect[3]) / k,
    ];
    const sourceBB = modelBBox(model);
    const out = cloneModelShell(model);
    const outItems = [];
    const stats = { sources: 0, removed: 0, clipped: 0, untouched: 0, conservative: 0 };

    // Source item -> part key (in case the item itself has no `part` field).
    const partOfItem = new Map();
    if (model.parts && typeof model.parts === 'object') {
      for (const [ref, p] of Object.entries(model.parts)) {
        if (!p || !Array.isArray(p.items)) continue;
        for (const it of p.items) if (it && typeof it === 'object') partOfItem.set(it, ref);
      }
    }

    const pushOut = (arr, partKey) => {
      for (const o of arr) {
        if (partKey && !o.part) o.part = partKey;
        outItems.push(o);
      }
    };

    for (const it of model.items) {
      stats.sources++;
      if (!it) { stats.removed++; continue; }
      const partKey = it.part || partOfItem.get(it) || null;

      // DRILL: point-in-rect filter, never clipped.
      if (it.L !== undefined && String(it.L) === 'DRILL') {
        const pt = drillPoint(it);
        if (pointInsideRect(pt, r)) { pushOut([cloneItem(it)], partKey); stats.untouched++; }
        else stats.removed++;
        continue;
      }

      const bb = itemBBox(it);
      if (!bb) { stats.removed++; continue; }
      if (bbInside(bb, r)) {
        pushOut([cloneItem(it)], partKey);
        stats.untouched++;
        continue;
      }
      if (!bbOverlap(bb, r)) { stats.removed++; continue; }

      if (it.t === 'poly' && Array.isArray(it.pts) && it.pts.length >= 4) {
        if (it.fill) {
          const res = clipPolygonItem(it, r);
          if (res.empty) { stats.removed++; continue; }
          if (!res.changed) {
            pushOut([cloneItem(it)], partKey);
            stats.conservative++;
            continue;
          }
          stats.clipped++;
          const over = { pts: res.ring, closed: true, islands: undefined };
          if (res.holes.length) over.holes = res.holes;
          else if (it.holes) over.holes = undefined;
          const o = cloneItem(it, over);
          o.bb = itemGeomBB(o);
          if (!validBB(o.bb)) { stats.removed++; stats.clipped--; continue; }
          pushOut([o], partKey);
        } else {
          const res = clipPolyline(it, r);
          if (!res.pieces.length) { stats.removed++; continue; }
          if (!res.changed) {
            pushOut([cloneItem(it)], partKey);
            stats.conservative++;
            continue;
          }
          stats.clipped++;
          const arr = [];
          for (const pts of res.pieces) {
            const o = cloneItem(it, { pts, closed: false, islands: undefined });
            o.bb = itemGeomBB(o);
            if (validBB(o.bb)) arr.push(o);
          }
          if (!arr.length) { stats.removed++; stats.clipped--; continue; }
          pushOut(arr, partKey);
        }
      } else {
        // circ / arc / text / pads / unknown: conservative keep-whole.
        pushOut([cloneItem(it)], partKey);
        stats.conservative++;
      }
    }

    out.items = outItems;

    // parts: keep definitions, filter their item lists, recompute bboxes.
    const partsOut = {};
    if (model.parts && typeof model.parts === 'object') {
      for (const [ref, p] of Object.entries(model.parts)) {
        if (!p || typeof p !== 'object') continue;
        const q = {};
        for (const key of Object.keys(p)) if (key !== 'items' && key !== 'bb') q[key] = clonePlain(p[key]);
        q.items = [];
        q.bb = null;
        partsOut[ref] = q;
      }
    }
    for (const o of outItems) if (o.part && partsOut[o.part]) partsOut[o.part].items.push(o);
    for (const q of Object.values(partsOut)) q.bb = unionBB(q.items.map(x => x.bb));
    out.parts = partsOut;

    // nets: keep all net definitions, recompute bboxes from kept items.
    const netsOut = {};
    if (model.nets && typeof model.nets === 'object') {
      for (const [name, n] of Object.entries(model.nets)) {
        if (!n || typeof n !== 'object') { netsOut[name] = n; continue; }
        const q = clonePlain(n);
        q.bb = null;
        netsOut[name] = q;
      }
    }
    for (const o of outItems) {
      if (!o.net || !validBB(o.bb)) continue;
      let n = netsOut[o.net];
      if (!n) n = netsOut[o.net] = { name: o.net, pins: new Set(), bb: null };
      n.bb = unionBB([n.bb, o.bb]);
    }
    out.nets = netsOut;

    if (opts.recomputeNets) {
      const derive = resolveDeriveNets();
      if (!derive) throw new Error('recomputeNets requires GerberNets.deriveNets.');
      out.nets = {};
      delete out.derivedNets;
      for (const o of outItems) { delete o.net; delete o.islands; }
      derive(out, opts.deriveOpts || opts.netsOpts || {});
      out.connectivityPending = false;
    }

    // model extent from what survived; allBB mirrors bb when present.
    const bb = unionBB(outItems.map(x => x.bb));
    out.bb = bb;
    if (Object.prototype.hasOwnProperty.call(model, 'allBB')) out.allBB = bb ? copyBB(bb) : null;

    // Counts:
    //   kept        = number of items in the cropped model (split pieces count)
    //   clipped     = source items whose geometry was trimmed (1 per source)
    //   conservative= source items kept whole though only partly inside
    //                 (circles/arcs/pads/text/unknown types)
    //   untouched   = source items kept unchanged (fully inside, or DRILL kept)
    //   removed     = source items dropped
    //   sources     = untouched + clipped + conservative + removed
    out.cutout = {
      rect: r.slice(),                                   // model units
      rectMm: r.map(v => v * k),                        // input rect, mm
      sourceBBox: sourceBB ? copyBB(sourceBB) : null,   // model units
      sourceBBoxMm: sourceBB ? sourceBB.map(v => v * k) : null,
      units,
      marginMm: Number.isFinite(+opts.marginMm) ? +opts.marginMm : null,
      kept: outItems.length,
      removed: stats.removed,
      clipped: stats.clipped,
      untouched: stats.untouched,
      conservative: stats.conservative,
      sources: stats.sources,
    };
    return out;
  }

  // ---------- one-call isolation ----------
  function isolateTarget(model, target, marginMm, opts) {
    const tb = targetBBox(model, target, marginMm, opts);
    const cOpts = Object.assign({}, opts, { marginMm });
    const cropped = cropModel(model, tb.rect, cOpts);
    const summary = Object.assign({}, cropped.cutout, {
      targetType: tb.target,
      paths: tb.paths,
      warnings: tb.warnings,
      targetRectMm: tb.rect.slice(),
    });
    return { model: cropped, rect: tb.rect.slice(), summary };
  }

  return {
    expandRect, modelBBox, targetBBox, cropModel, isolateTarget, unitMM,
  };
});
