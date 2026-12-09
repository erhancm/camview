/* CAMView — panel export, route A: Gerber in, Gerber out.
 *
 * The source files are not redrawn. Each Gerber file is read once into a
 * normalised command list (mm, absolute coordinates, multi-quadrant arcs,
 * step-and-repeat expanded) and written again once per copy, with the
 * coordinates, arc centres and apertures of that copy turned and moved.
 * Excellon files are written from their parsed hits, slots and routes. The
 * panel's own features (fiducials, tooling holes, rail texts, the panel edge,
 * the V-scores) are added by the same writers. See docs/panelize-plan.md §5.1.
 *
 * Pure data in / data out: no DOM. Loaded as a classic script
 * (window.PanelExport) and via require() in the Node tests.
 */
(function (root, factory) {
  const req = n => (typeof require === 'function' ? require(n) : null);
  const api = factory(root.Gerber || req('./gerber.js'), root.Panel || req('./panel.js'), root.PanelProfiles || req('./panel-profiles.js'), root.PanelMill || req('./panel-mill.js'));
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PanelExport = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (G, Panel, PP, PM) {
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
  function readGerber(text) {
    text = String(text).replace(/^﻿/, '');
    const R = { tf: [], macros: {}, aps: {}, ops: [], notes: [], units: null, inner: {} };
    const note = m => { if (R.notes.length < 40 && !R.notes.includes(m)) R.notes.push(m); };
    let unit = null, fmt = null, absolute = true;
    let x = 0, y = 0, op = null, interp = 1, quad = 'multi', region = false, cur = null;
    let ta = {}, sr = null, inBlock = 0, nextId = 1;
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
    const push = o => { if (!inBlock) ops.push(o); };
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
          } else if (/^LP/.test(b)) push({ k: 'lp', v: /^LPC/.test(b) ? 'C' : 'D' });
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
          } else if (/^(IP|OF|SF|MI|IR|AS)/.test(b)) {
            if (/^IPNEG|^OFA[+-]?0*[1-9]|^OFA[^B]*B[+-]?0*[1-9]|^SFA(?!1(\.0*)?B1(\.0*)?$)|^MIA1|^MIA[01]B1|^IR(?!0)|^ASA1|^ASA0B1/.test(b)) note('Image command ' + b + ' is not applied, as in the viewer.');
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
    return R;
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

  // ---------- assembly XY ----------
  // Pick-and-place rows for the panel: one per part per copy, named R12_3 (R12
  // on board 3), plus the panel fiducials (FID_P1 …). parts: [{ ref, value, pkg,
  // x, y (board mm), rot, side: 'top'|'bottom' }]; rot in degrees counter-
  // clockwise seen from the top, the footprint's board angle as KiCad's
  // position file gives it, so a copy turned by r adds r on both sides.
  // Coordinates are panel mm from the panel's lower-left corner, the same as
  // the panel files. The first seven columns are KiCad's position file.
  function assemblyXY(P, parts) {
    const rows = [], nat = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true });
    const list = parts.slice().sort((a, b) => nat(a.ref, b.ref));
    P.boards.forEach((b, i) => {
      for (const p of list) {
        const m = b.m;
        rows.push({ ref: p.ref + '_' + (i + 1), value: p.value || '', pkg: p.pkg || '', x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5],
          rot: (((p.rot || 0) + b.rot) % 360 + 360) % 360, side: p.side === 'bottom' ? 'bottom' : 'top', board: i + 1, src: p.ref });
      }
    });
    const K = P.marks, ids = [...new Set(K.fids.map(f => f.id))];
    for (const f of K.fids) rows.push({ ref: 'FID_P' + (ids.indexOf(f.id) + 1), value: 'Fiducial', pkg: 'Fiducial_' + num(K.params.fid.d) + 'mm', x: f.x, y: f.y, rot: 0, side: f.side, board: '', src: 'panel' });
    const q = v => '"' + String(v).replace(/"/g, '""') + '"', f6 = v => (Math.abs(v) < 5e-7 ? 0 : v).toFixed(6);
    const csv = ['Ref,Val,Package,PosX,PosY,Rot,Side,Board,SourceRef',
      ...rows.map(r => [q(r.ref), q(r.value), q(r.pkg), f6(r.x), f6(r.y), f6(r.rot), r.side, r.board, q(r.src)].join(','))].join('\n') + '\n';
    return { csv, rows, parts: list.length, copies: P.boards.length, fids: K.fids.length };
  }
  // Adds the assembly XY file and its README lines to an export.
  function addAssembly(files, report, rd, P, opts, path, label) {
    if (!opts.parts || !opts.parts.length) return;
    const A = assemblyXY(P, opts.parts);
    files.push({ name: path, data: A.csv });
    report.written.push([label, 'assembly XY: ' + A.parts + ' part' + (A.parts === 1 ? '' : 's') + ' × ' + A.copies + ' cop' + (A.copies === 1 ? 'y' : 'ies') + (A.fids ? ' + ' + A.fids + ' panel fiducial' + (A.fids === 1 ? '' : 's') : '')]);
    report.assembly = { parts: A.parts, copies: A.copies, fids: A.fids, file: label };
    rd.push('', 'Assembly XY (pick and place) is in ' + label + ': one row per part per copy (R12_3 is R12 on board 3), positions in panel mm from the panel\'s lower-left corner, rotation in degrees counter-clockwise seen from the top (as in KiCad\'s position file), side top or bottom; panel fiducials as FID_P1 …' + (opts.partsNote ? ' ' + opts.partsNote : ''));
  }

  // ---------- writer ----------
  // copies: [{ m, rot }] (Panel layout boards). opts:
  //   keep(obj, copy) -> bool: obj { k: 'draw'|'flash'|'region', bb (board mm), op }
  //   tf: { key: value } replacing/adding file attributes (FileFunction, …)
  //   extra: [{ flash: { d, pts: [[x, y]], fn } } | { lines: { w, polys: [[x0, y0, …]], fn } }] in panel mm
  // Returns { text, dropped }.
  function writeGerber(R, copies, opts = {}) {
    const out = [], keep = opts.keep || (() => true);
    const tf = R.tf.filter(([k]) => !/^(Part|MD5|GenerationSoftware|CreationDate)$/.test(k) && !(opts.tf && k in opts.tf));
    out.push('G04 Panel written by CAMView from ' + String(opts.source || 'a Gerber file').replace(/[*%]/g, '') + '*');
    out.push('%TF.GenerationSoftware,CAMView,Panelize,1*%', '%TF.CreationDate,' + nowIso() + '*%');
    for (const [k, v] of tf) out.push('%TF.' + k + (v !== '' ? ',' + v : '') + '*%');
    if (opts.tf) for (const [k, v] of Object.entries(opts.tf)) if (v != null) out.push('%TF.' + k + ',' + v + '*%');
    out.push('%TF.Part,Array*%', '%FSLAX46Y46*%', '%MOMM*%', '%LPD*%', 'G75*', 'G01*');
    // apertures: one D code per distinct (definition, attributes); turned copies of macros
    const defs = new Map(), use = {}, macrosOut = new Set();
    let nextD = 10;
    const rots = [...new Set(copies.map(c => ((c.rot % 360) + 360) % 360))];
    const adLines = [];
    const define = (type, params, ta) => {
      const taTxt = Object.entries(ta || {}).map(([k, v]) => '%TA.' + k + (v !== '' ? ',' + v : '') + '*%').join('');
      const def = type + (params.length ? ',' + params.map(p => typeof p === 'number' ? num(p) : p).join('X') : '');
      const key = taTxt + '|' + def;
      if (!defs.has(key)) { const d = nextD++; defs.set(key, d); adLines.push(taTxt + '%ADD' + d + def + '*%' + (taTxt ? '%TD*%' : '')); }
      return defs.get(key);
    };
    for (const [id, ap] of Object.entries(R.aps)) for (const rot of rots) {
      if (ap.macro) {
        if (!R.macros[ap.macro]) continue;
        const nm = rot || ap.k !== 1 ? ap.macro + '_' + (ap.k !== 1 ? 'MM' : '') + (rot ? 'R' + rot : '') : ap.macro;
        if (!macrosOut.has(nm)) { macrosOut.add(nm); out.push('%AM' + nm + '*\n' + macroBody(R.macros[ap.macro], rot, ap.k).join('*\n') + '*%'); }
        use[id + '@' + rot] = define(nm, ap.params, ap.ta);
      } else use[id + '@' + rot] = define(ap.type, turned(ap, rot), ap.ta);
    }
    out.push(...adLines);
    // state of the output stream
    let D = null, gi = 1, lp = 'D', pos = null, hasTO = false;
    const dropped = { draw: 0, flash: 0, region: 0 };
    const XY = (x, y) => 'X' + x + 'Y' + y;
    const moveTo = (p, force) => { if (force || !pos || pos[0] !== p[0] || pos[1] !== p[1]) out.push(XY(p[0], p[1]) + 'D02*'); pos = p; };
    const setG = g => { if (gi !== g) { out.push('G0' + g + '*'); gi = g; } };
    const setD = d => { if (D !== d) { out.push('D' + d + '*'); D = d; } };
    const setLP = v => { if (lp !== v) { out.push('%LP' + v + '*%'); lp = v; } };
    const segBB = (o, r) => {
      if (o.k === 'arc') { const R0 = Math.hypot(o.x0 - o.cx, o.y0 - o.cy) + r; return [o.cx - R0, o.cy - R0, o.cx + R0, o.cy + R0]; }
      return [Math.min(o.x0, o.x) - r, Math.min(o.y0, o.y) - r, Math.max(o.x0, o.x) + r, Math.max(o.y0, o.y) + r];
    };
    const rcache = {};
    for (const copy of copies) {
      const m = copy.m, rot = ((copy.rot % 360) + 360) % 360;
      const T = (x, y) => [ci(m[0] * x + m[2] * y + m[4]), ci(m[1] * x + m[3] * y + m[5])];
      const draw = o => {
        const a = T(o.x0, o.y0), b = T(o.x, o.y);
        if (o.k === 'arc') {
          const c = T(o.cx, o.cy);
          setG(o.cw ? 2 : 3); moveTo(a);
          out.push(XY(b[0], b[1]) + 'I' + (c[0] - a[0]) + 'J' + (c[1] - a[1]) + 'D01*');
        } else { setG(1); moveTo(a); out.push(XY(b[0], b[1]) + 'D01*'); }
        pos = b;
      };
      setLP('D');
      let inReg = false, contour = null, open = false;
      const flush = () => {
        if (!contour || !contour.segs.length) { contour = null; return; }
        let bb = null;
        for (const s of contour.segs) { const q = segBB(s, 0); bb = bb ? [Math.min(bb[0], q[0]), Math.min(bb[1], q[1]), Math.max(bb[2], q[2]), Math.max(bb[3], q[3])] : q; }
        if (keep({ k: 'region', bb, op: contour }, copy)) {
          if (!open) { out.push('G36*'); open = true; }
          moveTo(T(contour.start[0], contour.start[1]), true);
          for (const s of contour.segs) draw(s);
        } else dropped.region++;
        contour = null;
      };
      for (const o of R.ops) {
        switch (o.k) {
          case 'lp': setLP(o.v); break;
          case 'attr': out.push('%' + (copy.tag ? tagAttr(o.s, copy.tag) : o.s) + '*%'); if (/^TO/.test(o.s)) hasTO = true; break;
          case 'rs': inReg = true; open = false; contour = null; break;
          case 're': flush(); if (open) out.push('G37*'); inReg = false; open = false; break;
          case 'mv': if (inReg) { flush(); contour = { start: [o.x, o.y], segs: [] }; } break;
          case 'ln': case 'arc':
            if (inReg) { if (!contour) contour = { start: [o.x0, o.y0], segs: [] }; contour.segs.push(o); break; }
            if (!(o.a in R.aps) || use[o.a + '@' + rot] === undefined) break;
            if (!keep({ k: 'draw', bb: segBB(o, apRadius(R, o.a, rcache)), op: o }, copy)) { dropped.draw++; break; }
            setD(use[o.a + '@' + rot]); draw(o);
            break;
          case 'fl': {
            if (use[o.a + '@' + rot] === undefined) break;
            const r = apRadius(R, o.a, rcache);
            if (!keep({ k: 'flash', bb: [o.x - r, o.y - r, o.x + r, o.y + r], op: o }, copy)) { dropped.flash++; break; }
            setD(use[o.a + '@' + rot]);
            const p = T(o.x, o.y);
            out.push(XY(p[0], p[1]) + 'D03*'); pos = p;
            break;
          }
        }
      }
      if (inReg) { flush(); if (open) out.push('G37*'); }
      if (hasTO) { out.push('%TD*%'); hasTO = false; }
    }
    // the panel's own objects
    if (opts.extra && opts.extra.length) {
      setLP('D');
      for (const e of opts.extra) {
        if (e.flash && e.flash.pts.length) {
          const d = nextD++;
          out.push((e.flash.fn ? '%TA.AperFunction,' + e.flash.fn + '*%' : '') + '%ADD' + d + 'C,' + num(e.flash.d) + '*%' + (e.flash.fn ? '%TD*%' : ''));
          setD(d);
          for (const [x, y] of e.flash.pts) { const p = [ci(x), ci(y)]; out.push(XY(p[0], p[1]) + 'D03*'); pos = p; }
        } else if (e.prims && e.prims.list.length) {
          // lines and arcs (the routed contour)
          const d = nextD++;
          out.push((e.prims.fn ? '%TA.AperFunction,' + e.prims.fn + '*%' : '') + '%ADD' + d + 'C,' + num(e.prims.w) + '*%' + (e.prims.fn ? '%TD*%' : ''));
          setD(d);
          for (const o of e.prims.list) {
            const a = [ci(o.x0), ci(o.y0)], b = [ci(o.x), ci(o.y)];
            if (o.k === 'arc') { setG(o.cw ? 2 : 3); moveTo(a); out.push(XY(b[0], b[1]) + 'I' + (ci(o.cx) - a[0]) + 'J' + (ci(o.cy) - a[1]) + 'D01*'); }
            else { setG(1); moveTo(a); out.push(XY(b[0], b[1]) + 'D01*'); }
            pos = b;
          }
        } else if (e.lines && e.lines.polys.length) {
          const d = nextD++;
          out.push((e.lines.fn ? '%TA.AperFunction,' + e.lines.fn + '*%' : '') + '%ADD' + d + 'C,' + num(e.lines.w) + '*%' + (e.lines.fn ? '%TD*%' : ''));
          setD(d); setG(1);
          for (const pl of e.lines.polys) {
            moveTo([ci(pl[0]), ci(pl[1])], true);
            for (let i = 2; i < pl.length; i += 2) { const p = [ci(pl[i]), ci(pl[i + 1])]; out.push(XY(p[0], p[1]) + 'D01*'); pos = p; }
          }
        }
      }
    }
    out.push('M02*');
    return { text: out.join('\n') + '\n', dropped };
  }

  // ---------- Excellon ----------
  // items: Gerber.parseExcellon(...).items in board mm. extra: [{ x, y, d }] in panel mm.
  function writeExcellon(items, copies, opts = {}) {
    const keep = opts.keep || (() => true), tools = new Map();
    const tool = d => { const k = Math.round(d * 1000) / 1000; if (!tools.has(k)) tools.set(k, { hits: [], slots: [], routes: [] }); return tools.get(k); };
    const f = v => { const s = (Math.round(v * 1000) / 1000).toFixed(3); return s === '-0.000' ? '0.000' : s; };
    let dropped = 0;
    for (const copy of copies) {
      const m = copy.m, T = (x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
      for (const it of items) {
        const bb = G.bboxOf(it);
        if (!keep({ k: 'drill', bb, op: it }, copy)) { dropped++; continue; }
        const t = tool(it.drill || (it.t === 'circ' ? it.r * 2 : it.w));
        if (it.t === 'circ') t.hits.push(T(it.cx, it.cy));
        else if (it.pts.length === 4) t.slots.push([...T(it.pts[0], it.pts[1]), ...T(it.pts[2], it.pts[3])]);
        else { const p = []; for (let i = 0; i < it.pts.length; i += 2) p.push(...T(it.pts[i], it.pts[i + 1])); t.routes.push(p); }
      }
    }
    for (const h of opts.extra || []) tool(h.d).hits.push([h.x, h.y]);
    const list = [...tools.entries()].sort((a, b) => a[0] - b[0]);
    const out = ['M48', '; Panel written by CAMView', '; #@! TF.GenerationSoftware,CAMView,Panelize,1', '; #@! TF.CreationDate,' + nowIso()];
    if (opts.fn) out.push('; #@! TF.FileFunction,' + opts.fn);
    out.push('; #@! TF.Part,Array', ';TYPE=' + (opts.plated === false ? 'NON_PLATED' : 'PLATED'), 'FMAT,2', 'METRIC,TZ');
    list.forEach(([d], i) => out.push('T' + (i + 1) + 'C' + d.toFixed(3)));
    out.push('%', 'G90', 'G05');
    list.forEach(([, t], i) => {
      out.push('T' + (i + 1));
      for (const [x, y] of t.hits) out.push('X' + f(x) + 'Y' + f(y));
      for (const s of t.slots) out.push('X' + f(s[0]) + 'Y' + f(s[1]) + 'G85X' + f(s[2]) + 'Y' + f(s[3]));
      for (const p of t.routes) {
        out.push('G00X' + f(p[0]) + 'Y' + f(p[1]), 'M15');
        for (let k = 2; k < p.length; k += 2) out.push('G01X' + f(p[k]) + 'Y' + f(p[k + 1]));
        out.push('M16', 'G05');
      }
    });
    out.push('M30');
    return { text: out.join('\n') + '\n', dropped, tools: list.length };
  }

  // ---------- panel-only files ----------
  function gerberFile(fn, lines, note) {
    const out = ['G04 ' + note + ', written by CAMView*', '%TF.GenerationSoftware,CAMView,Panelize,1*%', '%TF.CreationDate,' + nowIso() + '*%',
      '%TF.FileFunction,' + fn + '*%', '%TF.Part,Array*%', '%FSLAX46Y46*%', '%MOMM*%', '%LPD*%', 'G75*', 'G01*'];
    out.push(...lines, 'M02*');
    return out.join('\n') + '\n';
  }
  const seg = (x0, y0, x1, y1) => 'X' + ci(x0) + 'Y' + ci(y0) + 'D02*\nX' + ci(x1) + 'Y' + ci(y1) + 'D01*';
  // The score lines, edge to edge, in a file of their own (FileFunction Vcut).
  function writeVcut(P) {
    const lines = ['%ADD10C,0.100000*%', 'D10*'];
    for (const s of P.vscores) if (!s.off) lines.push(s.axis === 'x' ? seg(s.at, s.from, s.at, s.to) : seg(s.from, s.at, s.to, s.at));
    return gerberFile('Vcut', lines, 'V-score lines');
  }
  // V-cut panels: the router slots in use (cutter centre lines, panel mm).
  const routSlots = P => (P.routes ? P.routes.slots.filter(q => !q.off && q.pts.length >= 4) : []);
  // The router slots in a file of their own: each slot's cutter centre line,
  // drawn with the bit's diameter, so the drawn area is the material removed.
  // One aperture per bit in use: a section can have a smaller tool than the rest.
  function millBits(P) {
    const slots = routSlots(P), def = P.routes.params.bit;
    return [...new Set(slots.map(q => Number(q.bit) || def))].sort((a, b) => a - b);
  }
  function writeMill(P, layers) {
    const slots = routSlots(P), bits = millBits(P), def = P.routes.params.bit;
    const ap = new Map(bits.map((bit, i) => [bit, 'D' + (10 + i)]));
    const lines = bits.map((bit, i) => '%ADD' + (10 + i) + 'C,' + bit.toFixed(6) + '*%');
    let cur = null;
    for (const q of slots) {
      const d = ap.get(Number(q.bit) || def);
      if (d !== cur) { lines.push(d + '*'); cur = d; }
      lines.push('X' + ci(q.pts[0]) + 'Y' + ci(q.pts[1]) + 'D02*');
      for (let i = 2; i < q.pts.length; i += 2) lines.push('X' + ci(q.pts[i]) + 'Y' + ci(q.pts[i + 1]) + 'D01*');
    }
    return gerberFile(millFn(layers), lines, 'Router slots, cutter centre lines drawn at the bit diameters ' + bits.join(' / ') + ' mm');
  }
  const millFn = layers => 'NonPlated,1,' + Math.max(1, layers) + ',NPTH,Rout';
  function routSummary(P) {
    const n = routSlots(P).length;
    if (!n) return [];
    const bits = millBits(P).map(b => Math.round(b * 100) / 100).join(' / ');
    return ['Router slots: ' + n + ', bit' + (millBits(P).length === 1 ? ' ' : 's ') + bits + ' mm (where the board edge leaves the score lines)'];
  }
  const rectPoly = (w, h) => [0, 0, w, 0, w, h, 0, h, 0, 0];
  // Gerber lines drawing primitives (lines and arcs) with the current aperture.
  function primLines(list) {
    const out = [];
    let pos = null;
    for (const o of list) {
      const a = 'X' + ci(o.x0) + 'Y' + ci(o.y0);
      if (pos !== a) out.push(a + 'D02*');
      const b = 'X' + ci(o.x) + 'Y' + ci(o.y);
      out.push(o.k === 'arc' ? (o.cw ? 'G02*' : 'G03*') + b + 'I' + (ci(o.cx) - ci(o.x0)) + 'J' + (ci(o.cy) - ci(o.y0)) + 'D01*' : 'G01*' + b + 'D01*');
      pos = b;
    }
    return out;
  }
  // The milled panel's routed contour (boards ∪ frame ∪ tabs) from the board's
  // true edge: loops of lines and arcs in the board's frame (mm). Returns the
  // contour as drawing order (loops, then any open pieces) and its report.
  function millContourOf(P, loops) {
    const C = Panel.millContour(P, loops, P.mill.tabs);
    return { C, list: [].concat(...C.loops, ...C.open) };
  }
  // Closed loops of a source's lines and arcs (objects that form none come back as `rest`).
  const edgeLoops = (prims, bb) => PM.edgeLoops(prims, bb);
  // Text lines describing a milled panel.
  function millSummary(P) {
    const MP = P.mill.params, f2 = v => (Math.round(v * 100) / 100).toString(), on = P.mill.tabs.filter(t => !t.off && !t.missing).length;
    return ['Milled: ' + f2(MP.cutter) + ' mm routed slots, ' + on + ' tabs of ' + f2(MP.w) + ' mm', MP.n > 0 ? 'Mouse bites: ' + MP.n + ' holes Ø' + f2(MP.d) + ' mm, ' + f2(MP.spacing) + ' mm apart, per board end of a tab' : 'No mouse bites'];
  }

  // ---------- drawing ----------
  function drawingSvg(P, info) {
    const pad = 30, sc = Math.min(8, 900 / Math.max(P.w, P.h)), W = P.w * sc + 2 * pad + 340, H = P.h * sc + 2 * pad + 40;
    const X = x => pad + x * sc, Y = y => pad + (P.h - y) * sc, f = v => (Math.round(v * 100) / 100).toString();
    const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const o = [`<svg xmlns="http://www.w3.org/2000/svg" width="${W.toFixed(0)}" height="${H.toFixed(0)}" viewBox="0 0 ${W.toFixed(1)} ${H.toFixed(1)}" font-family="sans-serif" font-size="11">`,
      `<rect width="100%" height="100%" fill="#fff"/>`,
      `<rect x="${X(0)}" y="${Y(P.h)}" width="${P.w * sc}" height="${P.h * sc}" fill="#e8f0e0" stroke="#000" stroke-width="1.2"/>`];
    for (const r of P.rails) o.push(`<rect x="${X(r[0])}" y="${Y(r[3])}" width="${(r[2] - r[0]) * sc}" height="${(r[3] - r[1]) * sc}" fill="#d0d8c8"/>`);
    const milled = !!(P.mill && P.mill.contour);
    if (milled) {
      // the panel as it comes off the router: the contour, filled even-odd (slots and cut-outs open)
      let d = '';
      for (const l of P.mill.contour.loops) { const p = PM.sample(l, Math.PI / 36); d += 'M' + p.map((v, i) => (i % 2 ? Y(v) : X(v)).toFixed(2)).join(' ') + 'Z'; }
      o.push(`<path d="${d}" fill="#b8d0a8" fill-rule="evenodd" stroke="#a40" stroke-width="1"/>`);
    }
    P.boards.forEach((b, i) => {
      if (!milled) o.push(`<rect x="${X(b.bb[0])}" y="${Y(b.bb[3])}" width="${(b.bb[2] - b.bb[0]) * sc}" height="${(b.bb[3] - b.bb[1]) * sc}" fill="#b8d0a8" stroke="#355" stroke-width="0.8"/>`);
      o.push(`<text x="${X((b.bb[0] + b.bb[2]) / 2)}" y="${Y((b.bb[1] + b.bb[3]) / 2)}" text-anchor="middle">${i + 1}${b.rot ? ' (' + b.rot + '°)' : ''}</text>`);
    });
    if (milled) {
      for (const t of P.mill.tabs) if (!t.off && t.rect) o.push(`<rect x="${X(t.rect[0])}" y="${Y(t.rect[3])}" width="${(t.rect[2] - t.rect[0]) * sc}" height="${(t.rect[3] - t.rect[1]) * sc}" fill="#e8c890" fill-opacity="0.6"/>`);
      for (const b of P.mill.bites) o.push(`<circle cx="${X(b.x)}" cy="${Y(b.y)}" r="${Math.max(0.8, b.d / 2 * sc)}" fill="#fff" stroke="#000" stroke-width="0.4"/>`);
    }
    if (P.routes) {
      for (const q of routSlots(P)) {
        const bw = Math.max(1, (Number(q.bit) || P.routes.params.bit) * sc);
        o.push(`<polyline points="${q.pts.map((v, i) => (i % 2 ? Y(v) : X(v)).toFixed(2)).join(' ')}" fill="none" stroke="#e07000" stroke-opacity="0.7" stroke-width="${bw.toFixed(2)}" stroke-linecap="round" stroke-linejoin="round"/>`);
      }
    }
    for (const s of P.vscores) if (!s.off) o.push(s.axis === 'x' ? `<line x1="${X(s.at)}" y1="${Y(0)}" x2="${X(s.at)}" y2="${Y(P.h)}" stroke="#c0c" stroke-dasharray="6 3"/>` : `<line x1="${X(0)}" y1="${Y(s.at)}" x2="${X(P.w)}" y2="${Y(s.at)}" stroke="#c0c" stroke-dasharray="6 3"/>`);
    const K = P.marks;
    for (const t of K.tools) o.push(`<circle cx="${X(t.x)}" cy="${Y(t.y)}" r="${Math.max(2, K.params.tool.d / 2 * sc)}" fill="#fff" stroke="#000"/>`);
    for (const h of P.holes || []) o.push(`<circle cx="${X(h.x)}" cy="${Y(h.y)}" r="${Math.max(2, h.d / 2 * sc)}" fill="#fff" stroke="${h.plated ? '#e8b04a' : '#567'}"/>`);
    for (const fd of K.fids) o.push(`<circle cx="${X(fd.x)}" cy="${Y(fd.y)}" r="${Math.max(1.5, K.params.fid.d / 2 * sc)}" fill="#c80"/>`);
    o.push(`<text x="${X(P.w / 2)}" y="${Y(0) + 20}" text-anchor="middle">${f(P.w)} mm</text>`);
    o.push(`<text x="${X(0) - 8}" y="${Y(P.h / 2)}" text-anchor="middle" transform="rotate(-90 ${X(0) - 8} ${Y(P.h / 2)})">${f(P.h)} mm</text>`);
    let ty = pad, tx = X(P.w) + 24;
    const line = s => { o.push(`<text x="${tx}" y="${ty}">${esc(s)}</text>`); ty += 14; };
    for (const s of info) line(s);
    if (P.vscores.length) {
      ty += 6; line('V-scores (from the lower-left corner):');
      for (const s of P.vscores) if (!s.off) line((s.axis === 'x' ? '  x = ' : '  y = ') + f(s.at) + ' mm');
    }
    if (P.mill) {
      ty += 6; line('Tabs (centre, from the lower-left corner):');
      for (const t of P.mill.tabs) if (!t.off && t.rect) line('  ' + f((t.rect[0] + t.rect[2]) / 2) + ', ' + f((t.rect[1] + t.rect[3]) / 2) + (t.axis === 'y' ? ' (joins left and right)' : ' (joins below and above)'));
    }
    if (routSlots(P).length) {
      const bits = millBits(P);
      ty += 6; line('Router slots, bit' + (bits.length === 1 ? ' Ø' + f(bits[0]) : 's Ø' + bits.map(f).join(' / ')) + ' (cutter centre, start – end):');
      const S = routSlots(P);
      for (const q of S.slice(0, 40)) line('  ' + f(q.pts[0]) + ', ' + f(q.pts[1]) + ' – ' + f(q.pts[q.pts.length - 2]) + ', ' + f(q.pts[q.pts.length - 1]) + (q.pts.length > 4 ? ' (' + (q.pts.length / 2 - 1) + ' segments)' : '') + (bits.length > 1 ? '  Ø' + f(Number(q.bit) || P.routes.params.bit) : ''));
      if (S.length > 40) line('  … ' + (S.length - 40) + ' more');
    }
    ty += 6; line('Fiducials:');
    for (const fd of K.fids) line('  ' + fd.side + ' ' + f(fd.x) + ', ' + f(fd.y));
    ty += 6; line('Tooling holes Ø' + f(K.params.tool.d) + (K.params.tool.plated ? ' plated' : ' non-plated') + ':');
    for (const t of K.tools) line('  ' + f(t.x) + ', ' + f(t.y));
    o.push('</svg>');
    return o.join('\n') + '\n';
  }

  // ---------- zip (stored) ----------
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(u8) { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
  function zip(files, date = new Date()) {
    const enc = new TextEncoder(), parts = [], central = [];
    const dosT = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
    const dosD = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
    let off = 0;
    for (const f of files) {
      const name = enc.encode(f.name), data = typeof f.data === 'string' ? enc.encode(f.data) : f.data, crc = crc32(data);
      const h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
      h.setUint16(10, dosT, true); h.setUint16(12, dosD, true); h.setUint32(14, crc, true);
      h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
      parts.push(new Uint8Array(h.buffer), name, data);
      const c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
      c.setUint16(12, dosT, true); c.setUint16(14, dosD, true); c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true);
      c.setUint16(28, name.length, true); c.setUint32(42, off, true);
      central.push(new Uint8Array(c.buffer), name);
      off += 30 + name.length + data.length;
    }
    const cdSize = central.reduce((n, p) => n + p.length, 0);
    const e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
    e.setUint32(12, cdSize, true); e.setUint32(16, off, true);
    const all = [...parts, ...central, new Uint8Array(e.buffer)];
    const u8 = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
    let o = 0; for (const p of all) { u8.set(p, o); o += p.length; }
    return u8;
  }

  // ---------- the package ----------
  const FN_DEFAULT = (kind, side, n, total) => kind === 'copper' ? 'Copper,L' + n + ',' + (side === 'top' ? 'Top' : side === 'bottom' ? 'Bot' : 'Inr')
    : kind === 'mask' ? 'Soldermask,' + (side === 'bottom' ? 'Bot' : 'Top') : kind === 'silk' ? 'Legend,' + (side === 'bottom' ? 'Bot' : 'Top')
      : kind === 'paste' ? 'Paste,' + (side === 'bottom' ? 'Bot' : 'Top') : kind === 'outline' ? 'Profile,NP' : null;
  const sideOf = (info, name) => info.side || (/(^|[\/_.-])b(ot|ottom)?[-_.]/.test(String(name).toLowerCase()) ? 'bottom' : 'top');

  // entries: the source files [{ name, text }]; P: Panel.layout(...) of the open board.
  // opts: { name (base name), source (for {source} texts), thickness }
  // Returns { files: [{ name, data }], report: { written: [...], skipped: [...], notes: [...], dropped } }.
  function exportGerber(entries, P, opts = {}) {
    const mill = P.settings.method === 'milling';
    if (mill && !P.mill) throw new Error('The milled panel has no tabs computed.');
    const base = String(opts.name || 'board').replace(/[^\w.-]+/g, '_') || 'board';
    const dir = base + '-panel/';
    const report = { written: [], skipped: (opts.skipped || []).slice(), notes: (opts.notes || []).slice(), dropped: {} };
    const files = [], used = new Set();
    const fileName = n => { let b = String(n).replace(/\\/g, '/').split('/').pop() || 'file'; let c = b, i = 2; while (used.has(c.toLowerCase())) c = b.replace(/(\.[^.]*)?$/, '-' + (i++) + '$1'); used.add(c.toLowerCase()); return c; };
    const sb = P.srcBB, tol = 1e-3;
    // off-board objects (a disclaimer below the board, a title block) stay out of the panel
    const onBoard = o => o.bb[2] >= sb[0] - tol && o.bb[0] <= sb[2] + tol && o.bb[3] >= sb[1] - tol && o.bb[1] <= sb[3] + tol;
    // outline: a straight edge on a V-score or on the panel edge is cut by the score/edge, not milled
    const scores = P.vscores.filter(s => !s.off);
    const onScore = (o, copy) => {
      const op = o.op, m = copy.m;
      if (o.k !== 'draw' || op.k !== 'ln') return false;
      const x0 = m[0] * op.x0 + m[2] * op.y0 + m[4], y0 = m[1] * op.x0 + m[3] * op.y0 + m[5];
      const x1 = m[0] * op.x + m[2] * op.y + m[4], y1 = m[1] * op.x + m[3] * op.y + m[5], e = 0.01;
      if (Math.abs(x0 - x1) < e) return Math.abs(x0) < e || Math.abs(x0 - P.w) < e || scores.some(s => s.axis === 'x' && Math.abs(s.at - x0) < e);
      if (Math.abs(y0 - y1) < e) return Math.abs(y0) < e || Math.abs(y0 - P.h) < e || scores.some(s => s.axis === 'y' && Math.abs(s.at - y0) < e);
      return false;
    };
    // classify like the viewer
    const jobMap = {};
    for (const e of entries) if (G.fileKind(e.name, e.text) === 'job') Object.assign(jobMap, G.parseJob(e.text).map);
    const src = [];
    for (const e of entries) {
      const kind = G.fileKind(e.name, e.text);
      if (kind === 'job') { report.skipped.push([e.name, 'job file: a new one is written for the panel']); continue; }
      if (kind === 'excellon') {
        const info = G.classifyFile(e.name, null, null);
        const ex = G.parseExcellon(e.text, e.name, info.plated !== false);
        src.push({ e, kind: 'excellon', info, ex, plated: info.plated !== false });
      } else if (kind === 'gerber') {
        const R = readGerber(e.text), attrs = Object.assign({}, R.inner);
        for (const [k, v] of R.tf) attrs[k] = v;
        const b = String(e.name).replace(/\\/g, '/').split('/').pop().toLowerCase();
        let info = G.classifyFile(e.name, attrs, jobMap[b] || jobMap[String(e.name).replace(/\\/g, '/').toLowerCase()]);
        if (info.kind === 'other' && Object.values(R.aps).some(a => /^profile/i.test(a.ta.AperFunction || ''))) info = Object.assign({}, info, { kind: 'outline' });
        src.push({ e, kind: info.kind, info, R, attrs });
      } else report.skipped.push([e.name, 'not Gerber or Excellon']);
    }
    // outer copper sides, as buildDesign numbers them
    const copper = src.filter(s => s.kind === 'copper').sort((a, b) => (a.info.order || 0) - (b.info.order || 0) || String(a.e.name).localeCompare(String(b.e.name)));
    copper.forEach((s, i) => { s.side = copper.length === 1 ? (s.info.side || 'top') : i === 0 ? 'top' : i === copper.length - 1 ? 'bottom' : 'inner'; s.layer = i + 1; });
    for (const s of src) if (s.kind !== 'copper') s.side = sideOf(s.info, s.e.name);

    const K = P.marks, M = K.params, copies = P.boards.map((b, i) => Object.assign({}, b, { idx: i, tag: P.boards.length > 1 ? 'Board_' + (i + 1) + '-' : '' }));
    const fidsOn = side => K.fids.filter(f => f.side === side).map(f => [f.x, f.y]);
    const plated = M.tool.plated, tools = K.tools.map(t => ({ x: t.x, y: t.y, d: M.tool.d }));
    // the board's exact round cut-outs and edge half-holes that are drilled
    // instead of routed; each diameter is its own tool
    const circleTools = P.circleTools || [], circleHoles = P.holes || [];
    const edgeHoles = P.edgeHoles || [], edgeHits = P.edgeHits || [];
    const edgeHitCopy = new Map();
    for (const h of edgeHits) { if (!edgeHitCopy.has(h.copy)) edgeHitCopy.set(h.copy, new Set()); edgeHitCopy.get(h.copy).add(h.edge); }
    const holesOn = grow => circleTools.filter(t => t.plated).map(t => ({
      d: t.d + grow, pts: circleHoles.filter(h => h.plated && Math.abs(h.d - t.d) < 1e-9).map(h => [h.x, h.y]),
    })).filter(e => e.pts.length);
    const ring = 0.3, maskGrow = 0.05;
    const jobFiles = [];
    let profileDone = false;
    // milled: the routed contour from the outline's true lines and arcs; the
    // outline objects that make up the board's edge are replaced by it
    let millOut = null, edgeOps = new Set();
    if (mill) {
      const os = src.find(s => s.kind === 'outline');
      let loops = [];
      if (os) {
        const prims = [];
        let inReg = false;
        for (const o of os.R.ops) { if (o.k === 'rs') inReg = true; else if (o.k === 're') inReg = false; else if (!inReg && (o.k === 'ln' || o.k === 'arc')) prims.push(Object.assign({}, o, { src: o })); }
        const E = edgeLoops(prims, P.srcBB);
        loops = E.loops; edgeOps = E.used;
        // round cut-outs that are drilled are no part of the routed contour
        const before = loops.length;
        loops = loops.filter(l => !Panel.loopDrilled(P, l));
        if (loops.length < before) report.notes.push((before - loops.length) + ' round cut-out loop(s) per copy are drilled, not routed, and are left out of the routed contour.');
        const stray = prims.filter(p => !edgeOps.has(p.src) && (p.k === 'arc' || Math.hypot(p.x - p.x0, p.y - p.y0) > 1e-9)).length;
        if (stray && loops.length) report.notes.push(stray + ' outline object(s) per copy are not part of the board edge (open lines, such as a connector overhang) and are kept as drawn: on a milled panel they cross the routed slots; check that the fab does not rout them.');
        if (E.bridges.length) report.notes.push('The board outline has ' + E.bridges.length + ' gap(s), largest ' + (Math.round(Math.max(...E.bridges) * 100) / 100) + ' mm: the routed contour closes them with straight lines.');
      }
      if (!loops.length) { loops = [PM.rectPrims(P.srcBB)]; report.notes.push('No closed board outline in the outline file: the routed contour follows the board\'s bounding box.'); }
      millOut = millContourOf(P, loops);
      if (millOut.C.open.length) report.notes.push('The routed contour has ' + millOut.C.open.length + ' open piece(s): check the board outline for gaps.');
    }
    for (const s of src) {
      if (s.kind === 'excellon') continue;
      const nm = fileName(s.e.name);
      if (!['copper', 'mask', 'silk', 'paste', 'outline', 'drill'].includes(s.kind)) { report.skipped.push([s.e.name, (s.kind === 'other' ? 'documentation' : s.kind) + ' layer: not part of a fabrication panel']); used.delete(nm.toLowerCase()); continue; }
      const extra = [], tf = {};
      if (!s.attrs.FileFunction) { const fn = FN_DEFAULT(s.kind, s.side, s.layer, copper.length); if (fn) tf.FileFunction = fn; }
      let keep = (o, c) => onBoard(o, c);
      if (s.kind === 'copper' && (s.side === 'top' || s.side === 'bottom')) {
        extra.push({ flash: { d: M.fid.d, pts: fidsOn(s.side), fn: 'FiducialPad,Panel' } });
        if (plated && tools.length) extra.push({ flash: { d: M.tool.d + 2 * ring, pts: tools.map(t => [t.x, t.y]), fn: 'ComponentPad' } });
        for (const e of holesOn(2 * ring)) extra.push({ flash: { d: e.d, pts: e.pts, fn: 'ComponentPad' } });
      } else if (s.kind === 'mask') {
        extra.push({ flash: { d: M.fid.mask, pts: fidsOn(s.side), fn: 'FiducialPad,Panel' } });
        if (plated && tools.length) extra.push({ flash: { d: M.tool.d + 2 * ring + 2 * maskGrow, pts: tools.map(t => [t.x, t.y]) } });
        for (const e of holesOn(2 * ring + 2 * maskGrow)) extra.push({ flash: { d: e.d, pts: e.pts } });
      } else if (s.kind === 'silk') {
        const polys = [];
        let w = 0;
        for (const t of K.texts) if (!t.missing && (t.side || 'top') === s.side) { const st = Panel.textStrokes(t, P, opts.source); polys.push(...st.lines); w = Math.max(w, st.w); }
        if (polys.length) extra.push({ lines: { w, polys } });
      } else if (s.kind === 'outline') {
        // the drilled round cut-outs and edge half-holes leave the outline: the drill file makes them
        const cOps = drilledOps(s.R, P.circles || []);
        // per edge hole, the outline arcs that draw its notch, and the copies
        // where the drill (so not the router) makes it
        const edgeArcOps = edgeHoles.map(e => {
          const set = new Set();
          for (const o of s.R.ops) if ((o.k === 'ln' || o.k === 'arc') && opInHole(o, e)) set.add(o);
          return set;
        });
        const edgeDropByCopy = new Map();
        for (const h of edgeHits) {
          if (!edgeDropByCopy.has(h.copy)) edgeDropByCopy.set(h.copy, new Set());
          for (const o of edgeArcOps[h.edge]) edgeDropByCopy.get(h.copy).add(o);
        }
        if (mill) {
          keep = o => !(o.k === 'region' && regionOnCircle(o.op, P.circles)) && !(o.k === 'draw' && (edgeOps.has(o.op) || cOps.has(o.op)));
          extra.push({ prims: { w: 0.1, list: millOut.list, fn: 'Profile' } });
        } else {
          keep = (o, c) => !onScore(o, c) && !(o.k === 'region' && regionOnCircle(o.op, P.circles))
            && !(o.k === 'draw' && (cOps.has(o.op) || (edgeDropByCopy.get(c.idx) && edgeDropByCopy.get(c.idx).has(o.op))));
          extra.push({ lines: { w: 0.1, polys: [rectPoly(P.w, P.h)], fn: 'Profile' } });
        }
        // a straight chord on the board edge replaces each drilled notch; the
        // drill then takes the half-disc out of the board (and the rail)
        if (!mill && edgeHits.length) {
          const chords = [], cseen = new Set();
          for (const h of edgeHits) {
            const e = edgeHoles[h.edge], m = P.boards[h.copy].m;
            const a = Panel.apply(m, e.from[0], e.from[1]), b = Panel.apply(m, e.to[0], e.to[1]);
            const key = [Math.round(a[0] * 100), Math.round(a[1] * 100), Math.round(b[0] * 100), Math.round(b[1] * 100)].join(',');
            if (cseen.has(key)) continue;
            cseen.add(key); chords.push([a[0], a[1], b[0], b[1]]);
          }
          extra.push({ lines: { w: 0.1, polys: chords, fn: 'Profile' } });
        }
        const edgeDropped = edgeHits.reduce((n, h) => n + (edgeArcOps[h.edge] ? edgeArcOps[h.edge].size : 0), 0);
        if (cOps.size) report.notes.push(cOps.size + ' outline object(s) per copy are the board\'s round cut-outs: drilled with a new tool, not routed.');
        if (edgeDropped) report.notes.push(edgeDropped + ' outline arc(s) for ' + edgeHits.length + ' edge half-hole placement(s): drilled, with a straight chord on the outline.');
        s._circleOps = cOps.size;
        s._edgeOps = edgeDropped;
                profileDone = true;
      }
      const w = writeGerber(s.R, copies, { keep, tf, extra, source: s.e.name });
      files.push({ name: dir + nm, data: w.text });
      // the board-edge strokes a milled outline replaces by the contour (the
      // drilled circles are already in edgeOps there) are not "left out"
      const n = w.dropped.draw + w.dropped.flash + w.dropped.region
        - (s.kind === 'outline' ? (mill ? edgeOps.size : (s._circleOps || 0)) * copies.length : 0)
        - (s.kind === 'outline' ? (s._edgeOps || 0) : 0);
      if (n) report.dropped[nm] = n;
      for (const t of s.R.notes) report.notes.push(nm + ': ' + t);
      report.written.push([nm, s.kind + (s.side && s.kind !== 'outline' && s.kind !== 'drill' ? ' ' + s.side : '')]);
      jobFiles.push({ Path: nm, FileFunction: tf.FileFunction || s.attrs.FileFunction || FN_DEFAULT(s.kind, s.side, s.layer) || 'Other,Unknown', FilePolarity: s.attrs.FilePolarity || 'Positive' });
    }
    if (!profileDone) {
      const nm = fileName(base + '-Profile.gbr');
      const body = mill ? primLines(millOut.list) : ['X0Y0D02*', 'X' + ci(P.w) + 'Y0D01*', 'X' + ci(P.w) + 'Y' + ci(P.h) + 'D01*', 'X0Y' + ci(P.h) + 'D01*', 'X0Y0D01*'];
      files.push({ name: dir + nm, data: gerberFile('Profile,NP', ['%TA.AperFunction,Profile*%%ADD10C,0.100000*%%TD*%', 'D10*', ...body], mill ? 'Routed panel contour' : 'Panel edge') });
      report.written.push([nm, mill ? 'routed panel contour' : 'panel edge']); jobFiles.push({ Path: nm, FileFunction: 'Profile,NP', FilePolarity: 'Positive' });
    }
    // drills: tooling holes go into the NPTH file (the PTH file when plated), mouse bites into the NPTH file
    const ex = src.filter(s => s.kind === 'excellon');
    const bites = mill ? P.mill.bites.map(b => ({ x: b.x, y: b.y, d: b.d })) : [];
    const cutHoles = pl => circleHoles.filter(h => !!h.plated === pl).map(h => ({ x: h.x, y: h.y, d: h.d }));
    const extraFor = pl => [...(pl === plated ? tools : []), ...(pl ? [] : bites), ...cutHoles(pl)];
    const whatFor = pl => [pl === plated && tools.length ? 'tooling holes' : '', !pl && bites.length ? 'mouse bites' : '', cutHoles(pl).length ? `${cutHoles(pl).length} round cut-out${cutHoles(pl).length === 1 ? '' : 's'} drilled (new tool${(P.circleTools || []).length === 1 ? '' : 's'})` : ''].filter(Boolean).join(' + ');
    const target = { true: ex.find(s => s.plated) || null, false: ex.find(s => !s.plated) || null };
    for (const s of ex) {
      const nm = fileName(s.e.name), fn = s.plated ? 'Plated,1,' + Math.max(1, copper.length) + ',PTH' : 'NonPlated,1,' + Math.max(1, copper.length) + ',NPTH';
      const mine = s === target[s.plated];
      const w = writeExcellon(s.ex.items, copies, { keep: onBoard, fn, plated: s.plated, extra: mine ? extraFor(s.plated) : [] });
      files.push({ name: dir + nm, data: w.text });
      if (w.dropped) report.dropped[nm] = w.dropped;
      report.written.push([nm, (s.plated ? 'plated' : 'non-plated') + ' drill' + (mine && whatFor(s.plated) ? ' + ' + whatFor(s.plated) : '')]);
      jobFiles.push({ Path: nm, FileFunction: fn, FilePolarity: 'Positive' });
    }
    for (const pl of [true, false]) {
      if (target[pl] || !extraFor(pl).length) continue;
      const nm = fileName(base + (pl ? '-PTH.drl' : '-NPTH.drl')), fn = pl ? 'Plated,1,' + Math.max(1, copper.length) + ',PTH' : 'NonPlated,1,' + Math.max(1, copper.length) + ',NPTH';
      files.push({ name: dir + nm, data: writeExcellon([], [], { fn, plated: pl, extra: extraFor(pl) }).text });
      report.written.push([nm, whatFor(pl)]); jobFiles.push({ Path: nm, FileFunction: fn, FilePolarity: 'Positive' });
    }
    // V-scores
    let vcutName = null;
    if (scores.length) {
      vcutName = fileName(base + '-Vcut.gbr');
      files.push({ name: dir + vcutName, data: writeVcut(P) });
      report.written.push([vcutName, 'V-score lines']); jobFiles.push({ Path: vcutName, FileFunction: 'Vcut', FilePolarity: 'Positive' });
    }
    // router slots (V-cut)
    let millName = null;
    if (routSlots(P).length) {
      millName = fileName(base + '-Mill.gbr');
      files.push({ name: dir + millName, data: writeMill(P, copper.length) });
      report.written.push([millName, 'router slots (' + routSlots(P).length + ', bit' + (millBits(P).length > 1 ? 's ' : ' ') + millBits(P).map(b => Math.round(b * 100) / 100).join(' / ') + ' mm)']); jobFiles.push({ Path: millName, FileFunction: millFn(copper.length), FilePolarity: 'Positive' });
    }
    // job, drawing, settings, readme
    const prof = PP.byId(P.settings.profile), vc = P.vcut;
    const job = {
      Header: { GenerationSoftware: { Vendor: 'CAMView', Application: 'Panelize', Version: '1' }, CreationDate: nowIso() },
      GeneralSpecs: { ProjectId: { Name: base + '-panel', GUID: opts.guid || '00000000-0000-4000-8000-000000000000', Revision: 'panel' }, Size: { X: +P.w.toFixed(3), Y: +P.h.toFixed(3) }, LayerNumber: Math.max(1, copper.length), BoardThickness: vc.thickness },
      FilesAttributes: jobFiles,
    };
    files.push({ name: dir + fileName(base + '-panel.gbrjob'), data: JSON.stringify(job, null, 2) + '\n' });
    const f2 = v => (Math.round(v * 100) / 100).toString();
    const info = [prof.name + ' profile', f2(P.w) + ' × ' + f2(P.h) + ' mm, ' + P.boards.length + ' boards (' + P.settings.cols + ' × ' + P.settings.rows + ')',
      ...(mill ? millSummary(P) : ['V-cut ' + vc.angle + '°, web ' + f2(vc.web) + ' mm, board ' + f2(vc.thickness) + ' mm', ...routSummary(P)]), ...circleSummary(P)];
    files.push({ name: dir + fileName(base + '-panel-drawing.svg'), data: drawingSvg(P, info) });
    files.push({ name: dir + fileName(base + '-panel.json'), data: JSON.stringify({ camview: 'panel', version: 1, source: opts.source || '', settings: P.settings }, null, 2) + '\n' });
    const errs = P.findings.filter(f => f.level === 'error'), warns = P.findings.filter(f => f.level === 'warn');
    const rd = ['Panel fabrication files written by CAMView (camview.erhancm.com).', '',
      'Source: ' + (opts.source || base), ...(opts.preface ? [opts.preface] : []), ...info, '',
      'Files:', ...report.written.map(([n, r]) => '  ' + n + '  –  ' + r)];
    if (circleHoles.length) rd.push('', 'Round holes: ' + P.circles.length + ' exact circular cut-out' + (P.circles.length === 1 ? '' : 's') + ' and ' + (P.edgeHolesDrilled || 0) + ' semicircular edge half-hole' + ((P.edgeHolesDrilled || 0) === 1 ? '' : 's') + ' in the board outline were drilled: ' + circleToolText(P.circleTools) + '. Each diameter is a new tool in the ' + (circleHoles.some(h => h.plated) ? 'plated or non-plated' : 'non-plated') + ' drill file; the outline draws a straight chord where a notch was.');
    if (P.edgeHolesSkipped && P.edgeHolesSkipped.size) rd.push('', P.edgeHolesSkippedCount + ' edge half-hole' + (P.edgeHolesSkippedCount === 1 ? '' : 's') + ' on a section that is routed anyway ' + (P.edgeHolesSkippedCount === 1 ? 'was' : 'were') + ' skipped as a drill: no drill tool, no extra operation.');
    if (vcutName) rd.push('', 'V-scores are in ' + vcutName + ' (Gerber FileFunction Vcut), not on the outline.' + (/jlc/i.test(prof.id) ? ' JLCPCB: mention this file in the order remarks.' : ''));
    if (millName) rd.push('', 'Router slots are in ' + millName + ' (Gerber FileFunction NonPlated…Rout): where a board edge leaves the score lines (notches, rounded or chamfered corners, cut-outs), the cutter\'s centre line drawn with the bit in use (' + millBits(P).map(b => Math.round(b * 100) / 100).join(' / ') + ' mm; each slot carries the bit of its section and has its own aperture), so the drawn area is the material removed. The outline layer still shows the finished board edges.');
    if (mill) rd.push('', 'Milled panel: the outline layer holds the routed contour (boards, tabs and frame as one shape; the board edges as lines and arcs from the source, cut where a tab joins). Mouse-bite holes are in the non-plated drill file.');
    if (report.skipped.length) rd.push('', 'Not included:', ...report.skipped.map(([n, r]) => '  ' + n + '  –  ' + r));
    const dk = Object.entries(report.dropped);
    if (dk.length) rd.push('', 'Objects outside the board left out of every copy:', ...dk.map(([n, c]) => '  ' + n + ': ' + c));
    if (errs.length || warns.length) rd.push('', 'Open findings of the panel checks:', ...errs.map(f => '  error: ' + f.text), ...warns.map(f => '  warning: ' + f.text));
    if (report.notes.length) rd.push('', 'Notes:', ...report.notes.map(n => '  ' + n));
    if (opts.parts && opts.parts.length) { const xy = fileName(base + '-panel-xy.csv'); addAssembly(files, report, rd, P, opts, dir + xy, xy); }
    files.push({ name: dir + 'README.txt', data: rd.join('\n') + '\n' });
    return { files, report, base };
  }

  // ---------- route B: ODB++ in, ODB++ out ----------
  // The source job is copied unchanged (its board step stays the child) and a
  // step `panel` is added: its stephdr places one STEP-REPEAT record per board
  // copy, its profile is the panel edge, and its own features carry the panel
  // marks. V-scores go on a new ROUT layer whose lines carry `.vcut`. See
  // docs/panelize-plan.md §5.2.
  // back to bytes: the viewer reads files with TextDecoder('latin1'), which is windows-1252 (0x80 -> U+20AC …)
  const CP1252 = (() => { const m = new Map(), d = new TextDecoder('latin1').decode(Uint8Array.from({ length: 256 }, (_, i) => i)); for (let i = 0; i < 256; i++) m.set(d.charCodeAt(i), i); return m; })();
  const latin1 = s => { const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); u[i] = c < 128 ? c : (CP1252.get(c) ?? c & 255); } return u; };
  // matrix/matrix -> { steps: [{ COL, NAME }], layers: [{ ROW, NAME, TYPE, … }] } (keys upper case, values as written)
  function odbMatrix(text) {
    const steps = [], layers = [];
    for (const m of String(text).matchAll(/\b(LAYER|STEP)\s*\{([^}]*)\}/g)) {
      const o = {};
      for (const line of m[2].split(/\r?\n/)) { const kv = line.match(/^\s*([A-Z_0-9]+)\s*=\s*(.*?)\s*$/); if (kv) o[kv[1]] = kv[2]; }
      (m[1] === 'LAYER' ? layers : steps).push(o);
    }
    layers.sort((a, b) => (+a.ROW || 0) - (+b.ROW || 0));
    return { steps, layers };
  }
  // stephdr / info key=value lines and STEP-REPEAT blocks
  function odbStepHeader(text) {
    const o = { repeats: [] };
    const body = String(text || '').replace(/STEP-REPEAT\s*\{([^}]*)\}/g, (_, b) => {
      const r = {};
      for (const line of b.split(/\r?\n/)) { const kv = line.match(/^\s*([A-Z_0-9]+)\s*=\s*(.*?)\s*$/); if (kv) r[kv[1]] = kv[2]; }
      o.repeats.push(r);
      return '';
    });
    for (const line of body.split(/\r?\n/)) { const kv = line.match(/^\s*([A-Z_0-9]+)\s*=\s*(.*?)\s*$/); if (kv) o[kv[1]] = kv[2]; }
    return o;
  }
  const odbUnitsOf = (hdr, info) => { const u = (hdr && hdr.UNITS) || (info && info.UNITS) || 'INCH'; return /^MM$/i.test(u) ? 1 : MM; };
  // .pad_usage options (ODB++ 8.1 system attributes): toeprint, via, g_fiducial, l_fiducial, tooling_hole, bond_finger
  const PAD_USAGE = { toeprint: 0, via: 1, g_fiducial: 2, l_fiducial: 3, tooling_hole: 4, bond_finger: 5 };
  const DRILL_KIND = { plated: 0, non_plated: 1, via: 2 };
  // A features file in mm. feats: { rec: 'P', x, y, d, attrs } (round pad) | { rec: 'L', x0, y0, x1, y1, d, attrs } |
  // { rec: 'S', ring: [x0, y0, …] } (one island); attrs: { name: value | true }.
  function odbFeatures(feats) {
    const syms = [], symIx = {}, attrs = [], attrIx = {};
    const sym = d => { const n = 'r' + num(d * 1000); if (!(n in symIx)) { symIx[n] = syms.length; syms.push(n); } return symIx[n]; };
    const att = a => {
      if (!a) return '';
      const parts = [];
      for (const [k, v] of Object.entries(a)) { if (!(k in attrIx)) { attrIx[k] = attrs.length; attrs.push(k); } parts.push(v === true ? String(attrIx[k]) : attrIx[k] + '=' + v); }
      return parts.length ? ' ;' + parts.join(',') : '';
    };
    const body = [];
    for (const f of feats) {
      if (f.rec === 'P') body.push('P ' + num(f.x) + ' ' + num(f.y) + ' ' + sym(f.d) + ' P 0 0' + att(f.attrs));
      else if (f.rec === 'L') body.push('L ' + num(f.x0) + ' ' + num(f.y0) + ' ' + num(f.x1) + ' ' + num(f.y1) + ' ' + sym(f.d) + ' P 0' + att(f.attrs));
      else if (f.rec === 'S' && f.polys) {
        // islands clockwise, holes counter-clockwise (as KiCad writes them); lines and arcs
        body.push('S P 0' + att(f.attrs));
        for (const { hole, loop } of f.polys) {
          const ccw = PM.area(loop) > 0, L = ccw === !!hole ? loop : loop.slice().reverse().map(PM.reverse);
          body.push('OB ' + num(L[0].x0) + ' ' + num(L[0].y0) + (hole ? ' H' : ' I'));
          for (const o of L) body.push(o.k === 'arc' ? 'OC ' + num(o.x) + ' ' + num(o.y) + ' ' + num(o.cx) + ' ' + num(o.cy) + (o.cw ? ' Y' : ' N') : 'OS ' + num(o.x) + ' ' + num(o.y));
          body.push('OE');
        }
        body.push('SE');
      } else if (f.rec === 'S') {
        const r = f.ring;
        body.push('S P 0' + att(f.attrs), 'OB ' + num(r[0]) + ' ' + num(r[1]) + ' I');
        for (let i = 2; i < r.length; i += 2) body.push('OS ' + num(r[i]) + ' ' + num(r[i + 1]));
        if (r[r.length - 2] !== r[0] || r[r.length - 1] !== r[1]) body.push('OS ' + num(r[0]) + ' ' + num(r[1]));
        body.push('OE', 'SE');
      }
    }
    return ['UNITS=MM', '#', '#Num Features', '#', 'F ' + feats.length, '', '#', '#Feature symbol names', '#', ...syms.map((s, i) => '$' + i + ' ' + s),
      '', '#', '#Feature attribute names', '#', ...attrs.map((s, i) => '@' + i + ' ' + s), '', '#', '#Feature attribute text strings', '#',
      '#', '#Layer features', '#', ...body].join('\n') + '\n';
  }
  const odbBlock = (kind, o) => kind + ' {\n' + Object.entries(o).map(([k, v]) => '    ' + k + '=' + v).join('\n') + '\n}\n';

  // ---------- tar + gzip ----------
  // ustar with GNU long-name entries (names over 100 bytes), as Archive.untar reads them.
  function tar(files, date = new Date()) {
    const enc = new TextEncoder(), parts = [], mtime = Math.floor(date.getTime() / 1000).toString(8);
    const header = (name, size, type) => {
      const h = new Uint8Array(512), put = (s, o, n) => { const b = enc.encode(s); h.set(b.subarray(0, n), o); };
      put(name, 0, 100); put('0000644\0', 100, 8); put('0000000\0', 108, 8); put('0000000\0', 116, 8);
      put(size.toString(8).padStart(11, '0') + '\0', 124, 12); put(mtime.padStart(11, '0') + '\0', 136, 12);
      put('        ', 148, 8); h[156] = type.charCodeAt(0); put('ustar\0', 257, 6); put('00', 263, 2);
      let sum = 0; for (let i = 0; i < 512; i++) sum += h[i];
      put(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8);
      return h;
    };
    const pad = n => new Uint8Array((512 - n % 512) % 512);
    for (const f of files) {
      const name = enc.encode(f.name), data = typeof f.data === 'string' ? enc.encode(f.data) : f.data;
      if (name.length > 100) { const ln = new Uint8Array(name.length + 1); ln.set(name); parts.push(header('././@LongLink', ln.length, 'L'), ln, pad(ln.length)); }
      parts.push(header(f.name, data.length, '0'), data, pad(data.length));
    }
    parts.push(new Uint8Array(1024));
    const u8 = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0; for (const p of parts) { u8.set(p, o); o += p.length; }
    return u8;
  }
  async function gzip(u8) {
    const s = new Blob([u8]).stream().pipeThrough(new CompressionStream('gzip'));
    return new Uint8Array(await new Response(s).arrayBuffer());
  }
  const tgz = async files => gzip(tar(files));

  // files: Map(lower-case path -> latin-1 text) of the source job, as the viewer read it; P: Panel.layout(...)
  // of the open board (model mm = the board step's coordinates in mm). opts: { name, source, step (the step shown) }.
  // Returns { files: [{ name, data }], report, base, step } with every path under `<base>-panel/`.
  // A step's profile (or any surface features) as closed loops of lines and arcs in mm.
  function odbLoops(text, k) {
    const prims = [];
    let start = null, cur = null;
    const n = v => +v * k;
    for (const raw of String(text || '').split(/\r?\n/)) {
      const f = raw.trim().split(/\s+/);
      if (f[0] === 'OB') { start = cur = [n(f[1]), n(f[2])]; }
      else if (f[0] === 'OS' && cur) { const q = [n(f[1]), n(f[2])]; prims.push({ k: 'ln', x0: cur[0], y0: cur[1], x: q[0], y: q[1] }); cur = q; }
      else if (f[0] === 'OC' && cur) { const q = [n(f[1]), n(f[2])]; prims.push({ k: 'arc', x0: cur[0], y0: cur[1], x: q[0], y: q[1], cx: n(f[3]), cy: n(f[4]), cw: /^y/i.test(f[5] || '') }); cur = q; }
      else if (f[0] === 'OE') { if (cur && start && (cur[0] !== start[0] || cur[1] !== start[1])) prims.push({ k: 'ln', x0: cur[0], y0: cur[1], x: start[0], y: start[1] }); cur = start = null; }
    }
    return edgeLoops(prims, null).loops;
  }

  // Replace the arc run of one edge half-hole in a true-geometry loop by the
  // straight chord from its start to its end. Returns the new loop, or null
  // when this loop does not carry that notch.
  function replaceEdgeRun(loop, e) {
    const n = loop.length;
    for (let i = 0; i < n; i++) {
      for (const rev of [false, true]) {
        const from = rev ? e.to : e.from, to = rev ? e.from : e.to;
        const p = loop[i];
        if (Math.hypot(p.x0 - from[0], p.y0 - from[1]) > 0.1) continue;
        let q = i, ok = false, len = 0;
        for (let k = 0; k < n; k++) {
          const cur = loop[q];
          if (!opOnCircle(cur, [e])) break;
          len++;
          if (Math.hypot(cur.x - to[0], cur.y - to[1]) <= 0.1) { ok = true; break; }
          q = (q + 1) % n;
          if (q === i) break;
        }
        if (!ok) continue;
        const line = { k: 'ln', x0: from[0], y0: from[1], x: to[0], y: to[1] };
        if (i + len <= n) {
          const out = loop.slice(0, i).concat([line], loop.slice(i + len));
          return out;
        }
        const out = loop.slice(i).concat(loop.slice(0, i));
        out.splice(0, len, line);
        return out;
      }
    }
    return null;
  }

  // A board step's profile without its drilled round cut-outs. The child step
  // is repeated whole by every copy, so one rewrite covers them all; the holes
  // are added on the panel step's drill layer instead. Returns { text, removed,
  // failed } — failed leaves the profile as it was (and the caller keeps the
  // circles routed) when it cannot be rebuilt safely.
  function profileWithoutCircles(text, circles, k, edgeHoles = []) {
    if (!text || ((!circles || !circles.length) && (!edgeHoles || !edgeHoles.length))) return { text, removed: 0, failed: false, matched: [], edges: 0 };
    // only rebuild a plain profile (surfaces, lines/arcs, units): anything else
    // is left as it was rather than losing features
    const plain = String(text).split(/\r?\n/).every(line => {
      const s = line.trim(), f = s.split(/\s+/);
      return !s || s[0] === '#' || /^UNITS=/i.test(s) || /^U\s+(MM|INCH)$/i.test(s) || ['S', 'OB', 'OS', 'OC', 'OE', 'SE'].includes(f[0]);
    });
    if (!plain) return { text, removed: 0, failed: true, matched: [], edges: 0 };
    const loops = odbLoops(text, k);
    if (!loops.length) return { text, removed: 0, failed: false, matched: [], edges: 0 };
    const keep = [], matched = [];
    let removed = 0;
    for (const l of loops) {
      const c = Panel.circleOfLoop(l);
      const hit = c && circles.find(q => Math.abs(c.x - q.x) <= 0.05 && Math.abs(c.y - q.y) <= 0.05 && Math.abs(c.r - q.d / 2) <= 0.05);
      if (hit) { removed++; matched.push(hit); continue; }
      keep.push(l);
    }
    // edge half-holes: replace the arc run by the straight chord, so the
    // drill (not the router) makes the notch
    let edgeMatched = 0;
    if (edgeHoles && edgeHoles.length) {
      for (let li = 0; li < keep.length; li++) {
        let loop = keep[li];
        for (const e of edgeHoles) {
          const out = replaceEdgeRun(loop, e);
          if (out) { loop = out; edgeMatched++; }
        }
        keep[li] = loop;
      }
      if (edgeMatched < edgeHoles.length) return { text, removed, failed: true, matched, edges: edgeMatched };
    }
    const polys = keep.map(loop => ({ loop, pts: PM.sample(loop, Math.PI / 36) }));
    const inPoly = (pts, x, y) => {
      let c = false;
      for (let i = 0, n = pts.length / 2, j = n - 1; i < n; j = i++) {
        const xi = pts[2 * i], yi = pts[2 * i + 1], xj = pts[2 * j], yj = pts[2 * j + 1];
        if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
      }
      return c;
    };
    const areaOf = pts => { let a = 0; for (let i = 0; i < pts.length; i += 2) { const j = (i + 2) % pts.length; a += pts[i] * pts[j + 1] - pts[j] * pts[i + 1]; } return Math.abs(a / 2); };
    const centre = pts => { let x = 0, y = 0; for (let i = 0; i < pts.length; i += 2) { x += pts[i]; y += pts[i + 1]; } return [x / (pts.length / 2), y / (pts.length / 2)]; };
    const area = polys.map(p => areaOf(p.pts));
    // a point just outside each loop: its depth says island (even) or hole (odd)
    const outPt = polys.map(p => {
      const [cx, cy] = centre(p.pts);
      let k = 0, best = -1;
      for (let i = 0; i < p.pts.length; i += 2) { const d = Math.hypot(p.pts[i] - cx, p.pts[i + 1] - cy); if (d > best) { best = d; k = i; } }
      const dx = p.pts[k] - cx, dy = p.pts[k + 1] - cy, L = Math.hypot(dx, dy) || 1;
      return [p.pts[k] + dx / L * 0.05, p.pts[k + 1] + dy / L * 0.05];
    });
    const depth = polys.map((p, i) => {
      let n = 0;
      for (let j = 0; j < polys.length; j++) if (j !== i && inPoly(polys[j].pts, outPt[i][0], outPt[i][1])) n++;
      return n;
    });
    const islands = [], holes = [];
    polys.forEach((p, i) => (depth[i] % 2 ? holes : islands).push(i));
    const holesOf = new Map(islands.map(i => [i, []]));
    for (const h of holes) {
      let best = -1;
      for (const i of islands) if (inPoly(polys[i].pts, outPt[h][0], outPt[h][1]) && (best < 0 || area[i] < area[best])) best = i;
      if (best < 0) return { text, removed, failed: true, matched, edges: 0 };
      holesOf.get(best).push(h);
    }
    if (!islands.length) return { text, removed, failed: true, matched, edges: 0 };
    const feats = islands.map(i => ({ rec: 'S', polys: [{ hole: false, loop: polys[i].loop }, ...holesOf.get(i).map(h => ({ hole: true, loop: polys[h].loop }))] }));
    return { text: odbFeatures(feats), removed, failed: false, matched, edges: edgeMatched };
  }

  function exportOdb(src, P, opts = {}) {
    const mill = P.settings.method === 'milling';
    if (mill && !P.mill) throw new Error('The milled panel has no tabs computed.');
    const base = String(opts.name || 'board').replace(/[^\w.-]+/g, '_') || 'board';
    const out = base.toLowerCase() + '-panel/';
    let root = null;
    for (const p of src.keys()) { const m = /^(.*?)matrix\/matrix$/.exec(p); if (m) { root = m[1]; break; } }
    if (root === null) throw new Error('No matrix/matrix found: not an ODB++ job.');
    const get = p => src.get(root + p);
    const report = { written: [], skipped: (opts.skipped || []).slice(), notes: (opts.notes || []).slice(), dropped: Object.assign({}, opts.dropped) };
    const mx = odbMatrix(get('matrix/matrix'));
    const info = odbStepHeader(get('misc/info'));
    // the board step: the one the viewer shows (a step with a profile, in matrix order)
    const stepDirs = new Set([...src.keys()].filter(p => p.startsWith(root + 'steps/')).map(p => p.slice(root.length + 6).split('/')[0]));
    const boardStep = (opts.step && mx.steps.find(s => String(s.NAME).toLowerCase() === String(opts.step).toLowerCase()))
      || mx.steps.find(s => stepDirs.has(String(s.NAME).toLowerCase()) && get('steps/' + String(s.NAME).toLowerCase() + '/profile') !== undefined) || mx.steps[0];
    if (!boardStep) throw new Error('The ODB++ job has no steps.');
    if (odbStepHeader(get('steps/' + boardStep.NAME.toLowerCase() + '/stephdr')).repeats.length) throw new Error('The ODB++ job is already a panel (step ' + boardStep.NAME + ' repeats other steps).');
    const names = new Set(mx.steps.map(s => String(s.NAME).toLowerCase()));
    let stepName = 'panel', i = 2;
    while (names.has(stepName)) stepName = 'panel' + (i++);
    const layerNames = new Set(mx.layers.map(l => String(l.NAME).toLowerCase()));
    const freeLayer = n => { let c = n, k = 2; while (layerNames.has(c)) c = n + '_' + (k++); layerNames.add(c); return c; };

    // layer roles: outer copper by row, mask/silk by their side of the copper
    const board = mx.layers.filter(l => l.CONTEXT === 'BOARD');
    const copper = board.filter(l => /^(SIGNAL|MIXED|POWER_GROUND)$/.test(l.TYPE));
    if (!copper.length) throw new Error('No copper layers in the ODB++ job.');
    const rows = copper.map(l => +l.ROW), first = Math.min(...rows), last = Math.max(...rows);
    const sideOfRow = l => (+l.ROW < first ? 'top' : +l.ROW > last ? 'bottom' : 'inner');
    const outer = { top: copper.find(l => +l.ROW === first), bottom: copper.length > 1 ? copper.find(l => +l.ROW === last) : null };
    const role = {}; // layer name (lower) -> [kind, side]
    for (const l of board) {
      const n = l.NAME.toLowerCase();
      if (l === outer.top) role[n] = ['copper', 'top'];
      else if (l === outer.bottom) role[n] = ['copper', 'bottom'];
      else if (l.TYPE === 'SOLDER_MASK') role[n] = ['mask', sideOfRow(l)];
      else if (l.TYPE === 'SILK_SCREEN') role[n] = ['silk', sideOfRow(l)];
    }
    // tooling holes: the first drill layer through the whole board, else a new one
    const through = board.filter(l => l.TYPE === 'DRILL' && (!l.START_NAME || !l.END_NAME || (l.START_NAME.toUpperCase() === outer.top.NAME.toUpperCase() && (!outer.bottom || l.END_NAME.toUpperCase() === outer.bottom.NAME.toUpperCase()))));
    const K = P.marks, M = K.params, plated = M.tool.plated, ring = 0.3, maskGrow = 0.05;
    // the board's exact round cut-outs: drilled with a new tool per diameter.
    // The child step's profile must stop drawing them, else the fab still routs
    // them; when that rewrite is not safe, they stay routed and no drill is added.
    const boardStepName = String(boardStep.NAME).toLowerCase();
    const boardK = odbUnitsOf(odbStepHeader(get('steps/' + boardStepName + '/stephdr')), info);
    const profRel = 'steps/' + boardStepName + '/profile';
    const profText = src.get(root + profRel);
    // the profile carries its own units (U MM / UNITS=MM), which can differ from the step's
    const profK = typeof profText === 'string'
      ? (/^\s*U(NITS)?\s*=?\s*MM\b/im.test(profText) ? 1 : /^\s*U(NITS)?\s*=?\s*INCH\b/im.test(profText) ? MM : boardK)
      : boardK;
    const globalEdges = P.edgeHolesGlobal || [], globalEdgeHits = P.edgeHitsGlobal || [];
    const stripped = typeof profText === 'string'
      ? profileWithoutCircles(profText, P.circles || [], profK, globalEdges)
      : { text: profText, removed: 0, failed: false, matched: [], edges: 0 };
    // only the circles actually taken out of the child profile are drilled:
    // anything left in it stays routed (failed rewrite included)
    const drillIdx = new Set();
    if (!stripped.failed) for (const q of stripped.matched || []) (P.circles || []).forEach((c, i) => {
      if (Math.abs(c.x - q.x) <= 0.05 && Math.abs(c.y - q.y) <= 0.05 && Math.abs(c.d - q.d) <= 0.05) drillIdx.add(i);
    });
    const fullHoles = (P.holes || []).filter(h => drillIdx.has(h.circle));
    const edgeHitsOut = stripped.failed || !stripped.edges ? [] : globalEdgeHits;
    const drillHoles = fullHoles.concat(edgeHitsOut);
    const circleTools = (P.circleTools || []).filter(t => drillHoles.some(h => Math.abs(h.d - t.d) < 1e-9));
    const newLayers = [];
    const bites = mill ? P.mill.bites : [];
    const needDrill = K.tools.length || bites.length || drillHoles.length;
    let drillLayer = needDrill ? (through[0] ? through[0].NAME.toLowerCase() : null) : null;
    if (needDrill && !drillLayer) { drillLayer = freeLayer('drill_panel'); newLayers.push({ NAME: drillLayer.toUpperCase(), TYPE: 'DRILL', START_NAME: outer.top.NAME, END_NAME: (outer.bottom || outer.top).NAME }); }
    const scores = P.vscores.filter(s => !s.off);
    const vLayer = scores.length ? freeLayer('vscore') : null;
    if (vLayer) newLayers.push({ NAME: vLayer.toUpperCase(), TYPE: 'ROUT', START_NAME: outer.top.NAME, END_NAME: (outer.bottom || outer.top).NAME });
    const rSlots = routSlots(P), rLayer = rSlots.length ? freeLayer('mill') : null;
    if (rLayer) newLayers.push({ NAME: rLayer.toUpperCase(), TYPE: 'ROUT', START_NAME: outer.top.NAME, END_NAME: (outer.bottom || outer.top).NAME });

    // the panel step's own features, per layer
    const feats = {};
    const push = (n, f) => (feats[n] = feats[n] || []).push(f);
    const fids = side => K.fids.filter(f => f.side === side);
    for (const [n, [kind, side]] of Object.entries(role)) {
      if (kind === 'copper') {
        for (const f of fids(side)) push(n, { rec: 'P', x: f.x, y: f.y, d: M.fid.d, attrs: { '.pad_usage': PAD_USAGE.g_fiducial } });
        if (plated) for (const t of K.tools) push(n, { rec: 'P', x: t.x, y: t.y, d: M.tool.d + 2 * ring, attrs: { '.pad_usage': PAD_USAGE.tooling_hole } });
        for (const t of circleTools) if (t.plated) for (const h of drillHoles) if (h.plated && Math.abs(h.d - t.d) < 1e-9) push(n, { rec: 'P', x: h.x, y: h.y, d: t.d + 2 * ring, attrs: { '.pad_usage': PAD_USAGE.tooling_hole } });
      } else if (kind === 'mask' && side !== 'inner') {
        for (const f of fids(side)) push(n, { rec: 'P', x: f.x, y: f.y, d: M.fid.mask, attrs: { '.pad_usage': PAD_USAGE.g_fiducial } });
        if (plated) for (const t of K.tools) push(n, { rec: 'P', x: t.x, y: t.y, d: M.tool.d + 2 * ring + 2 * maskGrow, attrs: { '.pad_usage': PAD_USAGE.tooling_hole } });
        for (const t of circleTools) if (t.plated) for (const h of drillHoles) if (h.plated && Math.abs(h.d - t.d) < 1e-9) push(n, { rec: 'P', x: h.x, y: h.y, d: t.d + 2 * ring + 2 * maskGrow, attrs: { '.pad_usage': PAD_USAGE.tooling_hole } });
      } else if (kind === 'silk' && side !== 'inner') {
        for (const t of K.texts) if (!t.missing && (t.side || 'top') === side) {
          const st = Panel.textStrokes(t, P, opts.source);
          for (const pl of st.lines) for (let j = 2; j < pl.length; j += 2) push(n, { rec: 'L', x0: pl[j - 2], y0: pl[j - 1], x1: pl[j], y1: pl[j + 1], d: st.w });
        }
      }
    }
    const silkSides = new Set(Object.values(role).filter(r => r[0] === 'silk').map(r => r[1]));
    const lostTexts = K.texts.filter(t => !t.missing && !silkSides.has(t.side || 'top')).length;
    if (lostTexts) report.notes.push(lostTexts + ' rail text' + (lostTexts === 1 ? '' : 's') + ' left out: the job has no silkscreen layer on that side.');
    for (const side of ['top', 'bottom']) if (fids(side).length && !Object.values(role).some(r => r[0] === 'copper' && r[1] === side)) report.notes.push('Fiducials on the ' + side + ' left out: the job has no ' + side + ' copper layer.');
    if (drillLayer) for (const t of K.tools) push(drillLayer, { rec: 'P', x: t.x, y: t.y, d: M.tool.d, attrs: { '.drill': plated ? DRILL_KIND.plated : DRILL_KIND.non_plated, '.pad_usage': PAD_USAGE.tooling_hole } });
    if (drillLayer) for (const b of bites) push(drillLayer, { rec: 'P', x: b.x, y: b.y, d: b.d, attrs: { '.drill': DRILL_KIND.non_plated } });
    if (drillLayer) for (const h of drillHoles) push(drillLayer, { rec: 'P', x: h.x, y: h.y, d: h.d, attrs: { '.drill': h.plated ? DRILL_KIND.plated : DRILL_KIND.non_plated, '.pad_usage': PAD_USAGE.tooling_hole } });
    if (rLayer) for (const q of rSlots) for (let j = 2; j < q.pts.length; j += 2) push(rLayer, { rec: 'L', x0: q.pts[j - 2], y0: q.pts[j - 1], x1: q.pts[j], y1: q.pts[j + 1], d: Number(q.bit) || P.routes.params.bit });
    if (vLayer) for (const s of scores) push(vLayer, s.axis === 'x' ? { rec: 'L', x0: s.at, y0: s.from, x1: s.at, y1: s.to, d: 0.1, attrs: { '.vcut': true } } : { rec: 'L', x0: s.from, y0: s.at, x1: s.to, y1: s.at, d: 0.1, attrs: { '.vcut': true } });

    // copy the job (the matrix and info are rewritten); stale checksums go
    const files = [];
    const rewritten = new Set(['matrix/matrix', 'misc/info']), stale = new Set(['matrix/.matrix.sum', 'misc/.info.sum']);
    for (const [p, text] of src) {
      if (!p.startsWith(root)) continue;
      const rel = p.slice(root.length);
      if (rewritten.has(rel) || stale.has(rel) || rel.startsWith('steps/' + stepName + '/')) continue;
      if (rel === profRel && (stripped.removed || stripped.edges) && !stripped.failed) { files.push({ name: out + rel, data: latin1(stripped.text) }); continue; }
      files.push({ name: out + rel, data: typeof text === 'string' ? latin1(text) : text });
    }
    const copied = files.length;
    // matrix: the new step after the last one, the new layers at the end
    let mtext = get('matrix/matrix');
    const col = Math.max(0, ...mx.steps.map(s => +s.COL || 0)) + 1;
    const stepBlock = odbBlock('STEP', { COL: col, NAME: stepName.toUpperCase() });
    const lastStep = [...mtext.matchAll(/\bSTEP\s*\{[^}]*\}/g)].pop();
    mtext = lastStep ? mtext.slice(0, lastStep.index + lastStep[0].length) + '\n\n' + stepBlock.trimEnd() + mtext.slice(lastStep.index + lastStep[0].length) : stepBlock + '\n' + mtext;
    let row = Math.max(0, ...mx.layers.map(l => +l.ROW || 0));
    for (const l of newLayers) mtext = mtext.replace(/\s*$/, '\n\n') + odbBlock('LAYER', { ROW: ++row, CONTEXT: 'BOARD', TYPE: l.TYPE, NAME: l.NAME, OLD_NAME: '', POLARITY: 'POSITIVE', START_NAME: l.START_NAME, END_NAME: l.END_NAME, COLOR: 0 });
    files.push({ name: out + 'matrix/matrix', data: latin1(mtext) });
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/^(\d{8})T(\d{6}).*$/, '$1.$2');
    const infoText = String(get('misc/info') || 'UNITS=INCH\nODB_VERSION_MAJOR=8\nODB_VERSION_MINOR=1\n');
    const setKey = (t, k, v) => (new RegExp('^\\s*' + k + '\\s*=.*$', 'm').test(t) ? t.replace(new RegExp('^\\s*' + k + '\\s*=.*$', 'm'), k + '=' + v) : t.replace(/\s*$/, '\n') + k + '=' + v + '\n');
    let it = setKey(infoText, 'JOB_NAME', base.toLowerCase() + '-panel');
    it = setKey(setKey(it, 'SAVE_DATE', stamp), 'SAVE_APP', 'CAMView Panelize');
    files.push({ name: out + 'misc/info', data: latin1(it) });
    // new layers need a (blank) features file in every existing step
    for (const s of mx.steps) for (const l of newLayers) files.push({ name: out + 'steps/' + String(s.NAME).toLowerCase() + '/layers/' + l.NAME.toLowerCase() + '/features', data: odbFeatures([]) });

    // the panel step: header with one STEP-REPEAT per copy, profile, layers
    const child = boardStep.NAME.toLowerCase(), chdr = odbStepHeader(get('steps/' + child + '/stephdr'));
    const ck = odbUnitsOf(chdr, info), dx = (+chdr.X_DATUM || 0) * ck, dy = (+chdr.Y_DATUM || 0) * ck;
    const a = P.array || [0, 0, P.w, P.h];
    const hdr = ['UNITS=MM', 'X_DATUM=0', 'Y_DATUM=0', 'X_ORIGIN=0', 'Y_ORIGIN=0',
      'TOP_ACTIVE=' + num(P.h - a[3]), 'BOTTOM_ACTIVE=' + num(a[1]), 'RIGHT_ACTIVE=' + num(P.w - a[2]), 'LEFT_ACTIVE=' + num(a[0]),
      'AFFECTING_BOM=', 'AFFECTING_BOM_CHANGED=0', ''].join('\n') + '\n';
    const reps = P.boards.map(b => {
      const m = b.m, x = m[0] * dx + m[2] * dy + m[4], y = m[1] * dx + m[3] * dy + m[5];
      return odbBlock('STEP-REPEAT', { NAME: boardStep.NAME.toUpperCase(), X: num(x), Y: num(y), DX: 0, DY: 0, NX: 1, NY: 1, ANGLE: num((360 - b.rot) % 360), FLIP: 'NO', MIRROR: 'NO' });
    });
    const sp = out + 'steps/' + stepName + '/';
    files.push({ name: sp + 'stephdr', data: hdr + '\n' + reps.join('\n') });
    // profile: the panel edge; milled, the routed contour (an island with the slots and cut-outs as holes)
    let prof0 = [{ rec: 'S', polys: [{ hole: false, loop: PM.rectPrims([0, 0, P.w, 0 + P.h]) }] }];
    if (mill) {
      const cpText = get('steps/' + child + '/profile'), cpUnits = /^\s*U(NITS)?\s*=?\s*MM\b/im.test(String(cpText || '')) ? 1 : /^\s*U(NITS)?\s*=?\s*INCH\b/im.test(String(cpText || '')) ? MM : ck;
      let loops = odbLoops(cpText, cpUnits);
      if (!loops.length) { loops = [PM.rectPrims(P.srcBB)]; report.notes.push('Step ' + boardStep.NAME + ' has no closed profile: the routed contour follows the board\'s bounding box.'); }
      const { C } = millContourOf(P, loops);
      if (C.open.length) report.notes.push('The routed contour has ' + C.open.length + ' open piece(s): check the board profile for gaps.');
      prof0 = [{ rec: 'S', polys: C.loops.map((loop, i) => ({ hole: i !== C.outer, loop })) }];
    }
    files.push({ name: sp + 'profile', data: odbFeatures(prof0) });
    // drill tools of the panel step: tooling holes and mouse bites
    const toolList = [];
    if (K.tools.length) toolList.push({ d: M.tool.d, plated });
    if (bites.length && !toolList.some(t => Math.abs(t.d - bites[0].d) < 1e-9 && !t.plated)) toolList.push({ d: bites[0].d, plated: false });
    for (const t of circleTools) if (!toolList.some(q => Math.abs(q.d - t.d) < 1e-9 && q.plated === t.plated)) toolList.push({ d: t.d, plated: !!t.plated });
    for (const l of [...mx.layers, ...newLayers]) {
      const n = l.NAME.toLowerCase();
      files.push({ name: sp + 'layers/' + n + '/features', data: odbFeatures(feats[n] || []) });
      if (n === drillLayer) files.push({ name: sp + 'layers/' + n + '/tools', data: ['UNITS=MM', 'THICKNESS=0', 'USER_PARAMS=', ...toolList.map((t, i) => odbBlock('TOOLS', { NUM: i + 1, TYPE: t.plated ? 'PLATED' : 'NON_PLATED', TYPE2: 'STANDARD', MIN_TOL: 0, MAX_TOL: 0, BIT: '', FINISH_SIZE: num(t.d * 1000), DRILL_SIZE: num(t.d * 1000) }))].join('\n') });
    }
    for (const [n, list] of Object.entries(feats)) report.written.push([n, list.length + ' panel feature' + (list.length === 1 ? '' : 's')]);
    if (vLayer) report.written.push([vLayer, 'new ROUT layer: V-score lines (.vcut)']);
    if (rLayer) report.written.push([rLayer, 'new ROUT layer: router slots (' + rSlots.length + ', bit' + (millBits(P).length > 1 ? 's ' : ' ') + millBits(P).map(b => Math.round(b * 100) / 100).join(' / ') + ' mm)']);
    if (drillLayer && newLayers.some(l => l.NAME.toLowerCase() === drillLayer)) report.written.push([drillLayer, 'new drill layer: ' + [K.tools.length ? 'tooling holes' : '', bites.length ? 'mouse bites' : '', drillHoles.length ? 'round holes drilled' : ''].filter(Boolean).join(' + ')]);
    if (drillHoles.length && circleTools.length) report.notes.push(circleTools.length + ' new drill tool(s) for the board\'s exact round cut-outs: ' + circleToolText(circleTools) + ' (' + drillHoles.length + ' hole' + (drillHoles.length === 1 ? '' : 's') + ' on the panel).');
    if (stripped.removed) report.notes.push(stripped.removed + ' round cut-out(s) removed from the profile of step ' + boardStep.NAME.toUpperCase() + ': they are drilled, not routed.');
    if (stripped.edges) report.notes.push(stripped.edges + ' edge half-hole(s) replaced by a straight chord in the profile of step ' + boardStep.NAME.toUpperCase() + ': drilled on the panel drill layer.');
    if (stripped.failed && (P.circles || []).length) report.notes.push('The profile of step ' + boardStep.NAME.toUpperCase() + ' could not be rebuilt without its round cut-outs: they stay routed there and no drill hits were added for them.');
    if (stripped.failed && globalEdges.length) report.notes.push('The profile of step ' + boardStep.NAME.toUpperCase() + ' could not be rebuilt for its edge half-holes: they stay routed there and no drill hits were added for them.');
    report.written.unshift(['steps/' + stepName, P.boards.length + ' × step ' + child + ' (STEP-REPEAT), ' + (mill ? 'routed contour as the profile' : 'panel edge') + ', panel marks'], ['(job)', copied + ' files copied' + ((stripped.removed || stripped.edges) && !stripped.failed ? ', step ' + boardStep.NAME.toUpperCase() + ' profile without the drilled round cut-outs / edge half-holes' : ' unchanged')]);

    // drawing, settings, readme in the job's user folder
    const prof = PP.byId(P.settings.profile), vc = P.vcut, f2 = v => (Math.round(v * 100) / 100).toString();
    const sum = [prof.name + ' profile', f2(P.w) + ' × ' + f2(P.h) + ' mm, ' + P.boards.length + ' boards (' + P.settings.cols + ' × ' + P.settings.rows + ')',
      ...(mill ? millSummary(P) : ['V-cut ' + vc.angle + '°, web ' + f2(vc.web) + ' mm, board ' + f2(vc.thickness) + ' mm', ...routSummary(P)]), ...circleSummary(P)];
    files.push({ name: out + 'user/' + base + '-panel-drawing.svg', data: drawingSvg(P, sum) });
    files.push({ name: out + 'user/' + base + '-panel.json', data: JSON.stringify({ camview: 'panel', version: 1, source: opts.source || '', settings: P.settings }, null, 2) + '\n' });
    const errs = P.findings.filter(f => f.level === 'error'), warns = P.findings.filter(f => f.level === 'warn');
    const rd = ['Panel ODB++ job written by CAMView (camview.erhancm.com).', '',
      'Source: ' + (opts.source || base), ...(opts.preface ? [opts.preface] : []), ...sum, '',
      ((stripped.removed || stripped.edges) && !stripped.failed ? 'The ' + (opts.preface ? 'converted' : 'source') + ' job is otherwise unchanged; step ' + boardStep.NAME.toUpperCase() + '\'s profile no longer draws the drilled round cut-outs and edge half-holes.' : 'The ' + (opts.preface ? 'converted' : 'source') + ' job is unchanged;') + ' The panel is the new step ' + stepName.toUpperCase() + ', which repeats step ' + boardStep.NAME.toUpperCase() + ' ' + P.boards.length + ' times (stephdr STEP-REPEAT).',
      'Panel layers written:', ...report.written.map(([n, r]) => '  ' + n + '  –  ' + r)];
    if (drillHoles.length) rd.push('', 'Round holes: ' + P.circles.length + ' exact circular cut-out' + (P.circles.length === 1 ? '' : 's') + ' and ' + (edgeHitsOut ? edgeHitsOut.length : 0) + ' semicircular edge half-hole' + ((edgeHitsOut ? edgeHitsOut.length : 0) === 1 ? '' : 's') + ' from the board outline were drilled: ' + circleToolText(circleTools) + '. Each diameter is a new tool on drill layer ' + String(drillLayer).toUpperCase() + '; the board step\'s profile draws a straight chord where a notch was.');
    if (P.edgeHolesSkipped && P.edgeHolesSkipped.size) rd.push('', P.edgeHolesSkippedCount + ' edge half-hole' + (P.edgeHolesSkippedCount === 1 ? '' : 's') + ' on a section that is routed anyway ' + (P.edgeHolesSkippedCount === 1 ? 'was' : 'were') + ' skipped as a drill: no drill tool, no extra operation.');
    if (vLayer) rd.push('', 'V-scores are on the ROUT layer ' + vLayer.toUpperCase() + ' (lines with the .vcut attribute), not on the profile.' + (/jlc/i.test(prof.id) ? ' JLCPCB: mention this layer in the order remarks.' : ''));
    if (rLayer) rd.push('', 'Router slots are on the ROUT layer ' + rLayer.toUpperCase() + ': where a board edge leaves the score lines (notches, rounded or chamfered corners, cut-outs), the cutter\'s centre line as lines of the bit in use (' + millBits(P).map(b => Math.round(b * 100) / 100).join(' / ') + ' mm; each line carries its section\'s bit), so the drawn area is the material removed.');
    if (mill) rd.push('', 'Milled panel: the profile of step ' + stepName.toUpperCase() + ' is the routed contour (boards, tabs and frame as one island; the routed slots and the other cut-outs as holes; board edges as lines and arcs from the board step\'s profile). Mouse-bite holes are non-plated holes on drill layer ' + String(drillLayer).toUpperCase() + '.');
    const dk = Object.entries(opts.dropped || {});
    if (opts.dropped) { if (dk.length) rd.push('', 'Objects outside the board left out of every copy:', ...dk.map(([n, c]) => '  ' + n + ': ' + c)); }
    else rd.push('', 'Objects outside the board outline are part of the board step and so appear in every copy.');
    if (report.skipped.length) rd.push('', 'Not included:', ...report.skipped.map(([n, r]) => '  ' + n + '  –  ' + r));
    if (errs.length || warns.length) rd.push('', 'Open findings of the panel checks:', ...errs.map(f => '  error: ' + f.text), ...warns.map(f => '  warning: ' + f.text));
    if (report.notes.length) rd.push('', 'Notes:', ...report.notes.map(n => '  ' + n));
    addAssembly(files, report, rd, P, opts, out + 'user/' + base + '-panel-xy.csv', 'user/' + base + '-panel-xy.csv');
    files.push({ name: out + 'user/README.txt', data: rd.join('\n') + '\n' });
    return { files, report, base, step: stepName };
  }

  return { writeMill, assemblyXY, odbLoops, primLines, edgeLoops, tagAttr, readGerber, writeGerber, writeExcellon, writeVcut, macroBody, turned, drawingSvg, zip, crc32, exportGerber, exportOdb, profileWithoutCircles, circleSummary, odbMatrix, odbStepHeader, odbFeatures, tar, gzip, tgz };
});
