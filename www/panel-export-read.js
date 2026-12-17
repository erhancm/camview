/* CAMView — route A reader: Gerber/Excellon source files as exact primitives; circular cut-outs; apertures.
 *
 * Part of panel-export.js, split out by topic: panel-export.js re-exports the public API.
 * Loaded as a classic script (window.PanelExportRead) and via require() in Node. */
(function (root, factory) {
  const req = n => (typeof require === 'function' ? require(n) : null);
  const api = factory(root.Gerber || req('./gerber.js'), root.PanelMill || req('./panel-mill.js'));
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PanelExportRead = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (G, PM) {
  'use strict';

  const MM = 25.4, TAU = Math.PI * 2;
  // numbers: up to 6 decimals, no trailing zeros; coordinates: FSLAX46Y46 integers
  const num = v => { const s = (Math.round(v * 1e6) / 1e6).toFixed(6).replace(/\.?0+$/, ''); return s === '-0' ? '0' : s; };
  const ci = v => { const n = Math.round(v * 1e6); return n === 0 ? 0 : n; };
  const nowIso = () => new Date().toISOString().replace(/\.\d+Z$/, '+00:00');

  // ---------- reader ----------
  // { tf: [[key, value]], macros: { name: [lines] }, aps: { id: { type, params, ta, macro } },
  //   ops: [...], notes: [], units } with ops
  //   { k: 'ln', a, x0, y0, x, y } | { k: 'arc', a, x0, y0, x, y, cx, cy, cw } | { k: 'fl', a, x, y }
  //   { k: 'mv', x, y } | { k: 'rs' } | { k: 're' } | { k: 'lp', v: 'D'|'C' } | { k: 'attr', s }
  // a: an aperture id (a D code may be defined twice; ids never are).
  // %IPNEG inverts the whole image: the viewer paints every object clear on a dark
  // box over the drawn area. Export the same: that box, then every object's polarity swapped.
  function applyNegativeImage(R) {
    const cache = {};
    let bb = null;
    for (const o of R.ops) {
      const r = o.k === 'ln' || o.k === 'arc' || o.k === 'fl' ? apRadius(R, o.a, cache) : 0;
      if (o.k === 'fl') bb = G.unionBB([bb, [o.x - r, o.y - r, o.x + r, o.y + r]]);
      else if (o.k === 'ln' || o.k === 'arc') { const q = PM.bboxOf(o); bb = G.unionBB([bb, [q[0] - r, q[1] - r, q[2] + r, q[3] + r]]); }
    }
    if (!bb || !bb.every(Number.isFinite)) return R;
    const [x0, y0, x1, y1] = bb;
    const ops = [
      { k: 'lp', v: 'D' }, { k: 'rs' }, { k: 'mv', x: x0, y: y0 },
      { k: 'ln', a: 0, x0, y0, x: x1, y: y0 },
      { k: 'ln', a: 0, x0: x1, y0, x: x1, y: y1 },
      { k: 'ln', a: 0, x0: x1, y0: y1, x: x0, y: y1 },
      { k: 'ln', a: 0, x0, y0: y1, x: x0, y: y0 },
      { k: 're' }, { k: 'lp', v: 'C' },
    ];
    for (const o of R.ops) ops.push(o.k === 'lp' ? { k: 'lp', v: o.v === 'D' ? 'C' : 'D' } : o);
    R.ops = ops;
    return R;
  }
  function readGerber(text, opts) {
    const maxItems = opts && opts.maxItems > 0 ? opts.maxItems : (G.MAX_ITEMS || 1000000);
    const tooMany = () => new Error('This file would draw more than ' + maxItems.toLocaleString('en-US') + ' objects. CAMView stopped there instead of running out of memory.');
    text = String(text).replace(/^﻿/, '');
    const R = { tf: [], macros: {}, aps: {}, ops: [], notes: [], units: null, inner: {} };
    const note = m => { if (R.notes.length < 40 && !R.notes.includes(m)) R.notes.push(m); };
    let unit = null, fmt = null, absolute = true, imageNeg = false;
    let x = 0, y = 0, op = null, interp = 1, quad = 'multi', region = false, cur = null;
    let ta = {}, sr = null, inBlock = 0, nextId = 1, lpCur = 'D';
    const dmap = {};
    const K = () => unit || MM;
    const ops = R.ops;
    const coord = (s, axis) => {
      const sign = s[0] === '-' ? -1 : 1, raw = s.replace(/^[+-]/, '');
      if (raw.includes('.')) return sign * parseFloat(raw) * K();
      if (!fmt) return sign * parseInt(raw, 10) * K();
      let d = raw;
      const total = fmt[axis + 'i'] + fmt[axis + 'd'];
      d = fmt.zero === 'T' ? d.padEnd(total, '0') : d.padStart(total, '0');
      return sign * parseInt(d || '0', 10) / Math.pow(10, fmt[axis + 'd']) * K();
    };
    // G74: the sign of I/J is not given; the same choice as the viewer
    function quadCentre(x0, y0, x1, y1, i, j, cw) {
      let best = null;
      for (const [si, sj] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
        const cx = x0 + Math.abs(i) * si, cy = y0 + Math.abs(j) * sj;
        const r0 = Math.hypot(x0 - cx, y0 - cy), r1 = Math.hypot(x1 - cx, y1 - cy);
        if (r0 < 1e-9) continue;
        let d = Math.atan2(y1 - cy, x1 - cx) - Math.atan2(y0 - cy, x0 - cx);
        if (cw) { while (d >= 0) d -= TAU; } else { while (d <= 0) d += TAU; }
        const err = Math.abs(r0 - r1) / r0 + (Math.abs(d) > Math.PI / 2 + 1e-6 ? 1 : 0);
        if (!best || err < best.err) best = { cx, cy, err };
      }
      return best;
    }
    const push = (...os) => {
      if (inBlock) return;
      if (ops.length + os.length > maxItems) throw tooMany();
      ops.push(...os);
    };
    function attr(body) {
      const c = body.indexOf(','), key = (c < 0 ? body : body.slice(0, c)).trim(), val = c < 0 ? '' : body.slice(c + 1).trim();
      if (/^TF\./.test(key)) R.tf.push([key.slice(3), val]);
      else if (/^TA\./.test(key)) ta[key.slice(3)] = val;
      else if (/^TO\./.test(key)) push({ k: 'attr', s: key + (c < 0 ? '' : ',' + val) });
      else if (key === 'TD') { ta = {}; push({ k: 'attr', s: 'TD' }); }
      else if (/^TD\./.test(key)) { delete ta[key.slice(3)]; push({ k: 'attr', s: key }); }
    }
    function closeSR() {
      if (!sr) return;
      const block = ops.slice(sr.start);
      const copies = sr.nx * sr.ny;
      if (!Number.isFinite(copies) || copies > maxItems) {
        throw new Error('This file repeats a step-and-repeat block ' + sr.nx + ' × ' + sr.ny + ' times. ' + tooMany().message);
      }
      if (ops.length + (copies - 1) * block.length > maxItems) throw tooMany();
      for (let iy = 0; iy < sr.ny; iy++) for (let ix = 0; ix < sr.nx; ix++) {
        if (!ix && !iy) continue;
        const dx = ix * sr.dx, dy = iy * sr.dy;
        for (const o of block) {
          const c = Object.assign({}, o);
          for (const [a, b] of [['x', 'y'], ['x0', 'y0'], ['cx', 'cy']]) if (c[a] !== undefined) { c[a] += dx; c[b] += dy; }
          ops.push(c);
        }
      }
      sr = null;
    }
    const LEN = { C: [0, 1], R: [0, 1, 2], O: [0, 1, 2], P: [0, 3] };

    for (const tok of G.tokens(text)) {
      const body = tok.body.trim();
      if (!body) continue;
      if (tok.ext) {
        if (/^AM/.test(body)) {
          const parts = body.split('*').map(s => s.trim()).filter(Boolean);
          const name = (parts.shift() || '').replace(/^AM/, '');
          if (name) R.macros[name] = parts.filter(l => !/^0(\s|,|$)/.test(l));
          continue;
        }
        for (const part of body.split('*')) {
          const b = part.trim();
          if (!b) continue;
          if (/^FS/.test(b)) {
            const m = /^FS([LT])([AI])X(\d)(\d)Y(\d)(\d)/.exec(b);
            if (m) { fmt = { zero: m[1], xi: +m[3], xd: +m[4], yi: +m[5], yd: +m[6] }; absolute = m[2] === 'A'; }
          } else if (/^LN/.test(b)) R.inner.LN = b.slice(2);
          else if (/^IN/.test(b)) R.inner.IN = b.slice(2);
          else if (/^MO/.test(b)) { unit = /^MOMM/.test(b) ? 1 : MM; R.units = unit === 1 ? 'mm' : 'inch'; }
          else if (/^AD/.test(b)) {
            const m = /^ADD(\d+)([A-Za-z0-9_$.]+)(?:,(.*))?$/.exec(b);
            if (!m) { note('Unrecognised aperture definition skipped: ' + b.slice(0, 30)); continue; }
            const type = m[2], raw = m[3] === undefined || m[3] === '' ? [] : m[3].split('X');
            const std = LEN[type];
            const params = std ? raw.map((v, i) => (+v || 0) * (std.includes(i) ? K() : 1)) : raw.map(v => v.trim());
            if (!std && !R.macros[type]) note('Aperture macro ' + type + ' is not defined; its objects are skipped.');
            const id = nextId++;
            R.aps[id] = { type, params, ta: Object.assign({}, ta), macro: std ? null : type, k: K() };
            dmap[+m[1]] = id;
          } else if (/^LP/.test(b)) { lpCur = /^LPC/.test(b) ? 'C' : 'D'; push({ k: 'lp', v: lpCur }); }
          else if (/^KO/.test(b)) {
            // Knockout (%KO[C]X<x>Y<y>I<w>J<h>*%): a rectangle cleared from the image, whatever the
            // polarity. Written as a clear region so copies, rotation and the panel clip apply to it.
            const m = /^KOC?X([+-]?[0-9.]+)Y([+-]?[0-9.]+)I([0-9.]+)J([0-9.]+)/.exec(b);
            if (!m) note('Unrecognised knockout command skipped: ' + b.slice(0, 30));
            else {
              // KO parameters are plain numbers in the file unit (as the viewer reads them), not FS digits
              const k = K(), x0 = +m[1] * k, y0 = +m[2] * k, w = +m[3] * k, h = +m[4] * k;
              if (![x0, y0, w, h].every(Number.isFinite) || !(w > 0) || !(h > 0)) note('Knockout with non-finite or non-positive size skipped.');
              else if (region) note('Knockout inside a region skipped.');
              else {
                const pts = [[x0, y0], [x0 + w, y0], [x0 + w, y0 + h], [x0, y0 + h]];
                push({ k: 'lp', v: 'C' }, { k: 'rs' }, { k: 'mv', x: pts[0][0], y: pts[0][1] });
                for (let i = 0; i < 4; i++) {
                  const p = pts[i], q = pts[(i + 1) % 4];
                  push({ k: 'ln', a: 0, x0: p[0], y0: p[1], x: q[0], y: q[1] });
                }
                push({ k: 're' }, { k: 'lp', v: lpCur });
              }
            }
          }
          else if (/^T[FAOD]/.test(b)) attr(b);
          else if (/^SR/.test(b)) {
            closeSR();
            const m = /^SRX(\d+)Y(\d+)I([0-9.+-]+)J([0-9.+-]+)/.exec(b);
            if (m && (+m[1] > 1 || +m[2] > 1)) sr = { nx: +m[1], ny: +m[2], dx: +m[3] * K(), dy: +m[4] * K(), start: ops.length };
          } else if (/^AB/.test(b)) {
            if (/^AB(D\d+)?$/.test(b) && b !== 'AB') { inBlock++; note('Block apertures (AB) are not supported; their objects are skipped.'); }
            else if (inBlock) inBlock--;
          } else if (/^(LM|LR|LS)/.test(b)) {
            const v = b.slice(2);
            if (!(b.startsWith('LM') && v === 'N') && !(b.startsWith('LR') && Math.abs(+v) < 1e-9) && !(b.startsWith('LS') && Math.abs(+v - 1) < 1e-9)) note(b.slice(0, 2) + ' (layer mirror/rotate/scale) is not applied, as in the viewer.');
          } else if (/^IPNEG/.test(b)) imageNeg = true;
          else if (/^(IP|OF|SF|MI|IR|AS)/.test(b)) {
            if (/^OFA[+-]?0*[1-9]|^OFA[^B]*B[+-]?0*[1-9]|^SFA(?!1(\.0*)?B1(\.0*)?$)|^MIA1|^MIA[01]B1|^IR(?!0)|^ASA1|^ASA0B1/.test(b)) note('Image command ' + b + ' is not applied, as in the viewer.');
          }
        }
        continue;
      }
      if (/^G0?4(\D|$)/.test(body)) {
        const c = body.replace(/^G0?4\s*/, '');
        const a = /^#@!\s*(T[FAOD].*)$/.exec(c);
        if (a) attr(a[1]);
        else {
          // a layer name in a header comment, as the viewer reads it
          const n = /^(?:layer(?:\s*\d+)?|layer[\s_]*name|file[\s_]*name|film|artwork)\s*[:=]\s*(.+?)\s*$/i.exec(c);
          if (n && !/^(layer_)?(color|physical_order)/i.test(c)) (R.inner.commentNames ||= []).push(n[1]);
        }
        continue;
      }
      if (/^M0?[02]$/.test(body)) break;
      let rest = body.replace(/\s+/g, '');
      const gs = [];
      rest = rest.replace(/G(\d+)/g, (_, g) => { gs.push(+g); return ''; });
      let dcode = null;
      const dm = /D(\d+)$/.exec(rest);
      if (dm) { dcode = +dm[1]; rest = rest.slice(0, -dm[0].length); }
      for (const g of gs) {
        if (g >= 1 && g <= 3) interp = g;
        else if (g === 36) { if (!region) { region = true; push({ k: 'rs' }); } }
        else if (g === 37) { if (region) { region = false; push({ k: 're' }); } }
        else if (g === 70) unit = MM;
        else if (g === 71) unit = 1;
        else if (g === 74) quad = 'single';
        else if (g === 75) quad = 'multi';
        else if (g === 90) absolute = true;
        else if (g === 91) absolute = false;
      }
      if (dcode !== null) {
        if (dcode >= 10) cur = dmap[dcode] || null;
        else if (dcode >= 1 && dcode <= 3) op = dcode;
      }
      const xm = /X([+-]?[0-9.]+)/.exec(rest), ym = /Y([+-]?[0-9.]+)/.exec(rest);
      const im = /I([+-]?[0-9.]+)/.exec(rest), jm = /J([+-]?[0-9.]+)/.exec(rest);
      if (!xm && !ym && !im && !jm) continue;
      if (!unit) { unit = MM; R.units = 'inch (assumed)'; }
      const px = x, py = y;
      if (absolute) { if (xm) x = coord(xm[1], 'x'); if (ym) y = coord(ym[1], 'y'); }
      else { if (xm) x += coord(xm[1], 'x'); if (ym) y += coord(ym[1], 'y'); }
      if (!op && !region) continue;
      if (op === 2) { push({ k: 'mv', x, y }); continue; }
      if (op === 3) { if (region) note('A flash inside a region was skipped, as in the viewer.'); else if (cur) push({ k: 'fl', a: cur, x, y }); continue; }
      // D01
      if (!region && !cur) continue;
      const a = region ? 0 : cur;
      if ((interp === 2 || interp === 3) && (im || jm)) {
        const i = im ? coord(im[1], 'x') : 0, j = jm ? coord(jm[1], 'y') : 0, cw = interp === 2;
        if (quad === 'single') {
          if (Math.hypot(x - px, y - py) < 1e-9) { push({ k: 'ln', a, x0: px, y0: py, x, y }); continue; }
          const c = quadCentre(px, py, x, y, i, j, cw);
          if (c) push({ k: 'arc', a, x0: px, y0: py, x, y, cx: c.cx, cy: c.cy, cw });
        } else if (Math.hypot(i, j) > 1e-9) push({ k: 'arc', a, x0: px, y0: py, x, y, cx: px + i, cy: py + j, cw });
        else push({ k: 'ln', a, x0: px, y0: py, x, y });
      } else push({ k: 'ln', a, x0: px, y0: py, x, y });
    }
    closeSR();
    if (region) ops.push({ k: 're' });
    return imageNeg ? applyNegativeImage(R) : R;
  }

  // ---------- exact circular cut-outs ----------
  // True if every point of a drawing op (board frame) lies on one of the
  // circles [{ x, y, d }] (the drilled round cut-outs): its two ends and the
  // middle, so a polygon edge on the circle counts but a chord across the hole
  // does not.
  function opOnCircle(op, circles) {
    if (!circles || !circles.length || (op.k !== 'ln' && op.k !== 'arc')) return false;
    for (const c of circles) {
      const r = c.r ?? c.d / 2, tol = Math.max(0.02, 0.003 * r);
      const on = (x, y) => Math.abs(Math.hypot(x - c.x, y - c.y) - r) <= tol;
      if (!on(op.x0, op.y0)) continue;
      if (op.k === 'arc') {
        if (Math.abs(Math.hypot(op.x0 - op.cx, op.y0 - op.cy) - r) > tol) continue;
        if (!on(op.x, op.y)) continue;
        const a0 = Math.atan2(op.y0 - op.cy, op.x0 - op.cx), sw = PM.sweepOf(op);
        const am = a0 + sw / 2;
        if (!on(op.cx + r * Math.cos(am), op.cy + r * Math.sin(am))) continue;
      } else {
        if (!on(op.x, op.y)) continue;
        if (!on((op.x0 + op.x) / 2, (op.y0 + op.y) / 2)) continue;
      }
      return true;
    }
    return false;
  }
  // The drawing ops of one source that make up a drilled round cut-out.
  function drilledOps(R, circles) {
    const out = new Set();
    for (const o of R.ops) if (opOnCircle(o, circles)) out.add(o);
    return out;
  }
  // A region drawn along a circle (a filled approximation of a cut-out).
  function regionOnCircle(contour, circles) {
    if (!contour || !contour.segs || !contour.segs.length || !circles || !circles.length) return false;
    return circles.some(c => contour.segs.every(s => opOnCircle(s, [c])));
  }
  // Every point of a drawing op on a hole's circle and inside its box: the
  // arcs of a semicircular edge notch (not another arc elsewhere on the circle).
  function opInHole(op, c) {
    if (!opOnCircle(op, [c])) return false;
    const r = c.d / 2, b = [c.x - r - 0.2, c.y - r - 0.2, c.x + r + 0.2, c.y + r + 0.2];
    const pts = [op.x0, op.y0, op.x, op.y];
    if (op.k === 'arc') {
      const a0 = Math.atan2(op.y0 - op.cy, op.x0 - op.cx), am = a0 + PM.sweepOf(op) / 2;
      pts.push(op.cx + r * Math.cos(am), op.cy + r * Math.sin(am));
    }
    for (let i = 0; i < pts.length; i += 2) if (pts[i] < b[0] || pts[i] > b[2] || pts[i + 1] < b[1] || pts[i + 1] > b[3]) return false;
    return true;
  }
  const circleToolText = T => T.map(t => 'Ø' + (Math.round(t.d * 100) / 100) + ' mm' + (t.plated ? ' plated' : ' non-plated')).join(', ');
  // A README/drawing line for the round cut-outs that became drill hits.
  function circleSummary(P) {
    const nc = P.circles ? P.circles.length : 0, ne = P.edgeHolesDrilled || 0;
    if (!nc && !ne) return [];
    const T = P.circleTools || [], n = P.holes ? P.holes.length : nc;
    const what = [nc ? nc + ' exact circular cut-out' + (nc === 1 ? '' : 's') : '', ne ? ne + ' semicircular edge half-hole' + (ne === 1 ? '' : 's') : ''].filter(Boolean).join(' and ');
    return ['Round holes: ' + what + ' in the board outline (' + n + ' hole' + (n === 1 ? '' : 's') + ' on the panel) drilled with new tool' + (T.length === 1 ? '' : 's') + ' ' + circleToolText(T) + ', not routed'];
  }

  // ---------- apertures ----------
  // Per macro primitive code: the argument indices that are lengths, and the
  // rotation's index (code 4: the last argument).
  const PRIM = { 1: [[1, 2, 3], 4], 2: [[1, 2, 3, 4, 5], 6], 20: [[1, 2, 3, 4, 5], 6], 21: [[1, 2, 3, 4], 5], 22: [[1, 2, 3, 4], 5], 5: [[2, 3, 4], 5], 6: [[0, 1, 2, 3, 4, 6, 7], 8], 7: [[0, 1, 2, 3, 4], 5] };
  // The macro body in mm (inch files: lengths × 25.4) turned rot degrees.
  function macroBody(lines, rot, k) {
    return lines.map(line => {
      if (/^\$/.test(line)) return line;
      const f = line.split(',').map(s => s.trim()), code = +f[0], args = f.slice(1);
      let spec = PRIM[code];
      if (code === 4) spec = [args.map((_, i) => i).filter(i => i >= 2 && i < args.length - 1), args.length - 1];
      if (!spec) return line;
      const [lens, ri] = spec;
      if (k !== 1) for (const i of lens) if (args[i] !== undefined && args[i] !== '') args[i] = '(' + args[i] + ')x' + num(k);
      if (rot) {
        while (args.length < ri) args.push('0');
        args[ri] = args[ri] === undefined || args[ri] === '' ? String(rot) : '(' + args[ri] + ')+' + rot;
      }
      return [f[0], ...args].join(',');
    });
  }
  // A standard aperture turned rot degrees (multiples of 90).
  function turned(ap, rot) {
    const p = ap.params.slice();
    if ((ap.type === 'R' || ap.type === 'O') && rot % 180 && p.length >= 2) [p[0], p[1]] = [p[1], p[0]];
    if (ap.type === 'P' && rot) { while (p.length < 2) p.push(3); p[2] = (((+p[2] || 0) + rot) % 360 + 360) % 360; }
    return p;
  }
  // Largest distance from the flash point to the aperture's image (for the off-board test).
  function apRadius(R, id, cache) {
    if (cache[id] !== undefined) return cache[id];
    const ap = R.aps[id];
    let r = 0;
    if (!ap) r = 0;
    else if (ap.type === 'C' || ap.type === 'P') r = (ap.params[0] || 0) / 2;
    else if (ap.type === 'R' || ap.type === 'O') r = Math.hypot(ap.params[0] || 0, ap.params[1] ?? ap.params[0] ?? 0) / 2;
    else if (R.macros[ap.type]) {
      const t = '%FSLAX46Y46*%%MOMM*%%AMM*' + macroBody(R.macros[ap.type], 0, ap.k).join('*') + '*%%ADD10M' + (ap.params.length ? ',' + ap.params.join('X') : '') + '*%D10*X0Y0D03*M02*';
      try { const b = G.parseGerber(t, 'm').bounds; r = b ? Math.max(...b.map(Math.abs)) * Math.SQRT2 : 0; } catch (e) { r = 0; }
    }
    return (cache[id] = r);
  }

  // Object attributes of one copy: its nets, components and pins get the copy's
  // tag (Board_2-GND), so the copies do not share a netlist. N/C stays N/C.
  function tagAttr(s, tag) {
    let m = /^TO\.N,(.*)$/.exec(s);
    if (m) return 'TO.N,' + m[1].split(',').map(n => (n === '' || n === 'N/C' ? n : tag + n)).join(',');
    if ((m = /^TO\.C,(.*)$/.exec(s))) return 'TO.C,' + tag + m[1];
    if ((m = /^TO\.P,([^,]*)(,.*)?$/.exec(s))) return 'TO.P,' + tag + m[1] + (m[2] || '');
    return s;
  }

  return {
    MM, apRadius, ci, circleSummary, circleToolText, drilledOps, macroBody, nowIso, num, opInHole,
    opOnCircle, readGerber, regionOnCircle, tagAttr, turned
  };
});
