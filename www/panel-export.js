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
  const api = factory(root.Gerber || req('./gerber.js'), root.Panel || req('./panel.js'), root.PanelProfiles || req('./panel-profiles.js'));
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PanelExport = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (G, Panel, PP) {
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
  const rectPoly = (w, h) => [0, 0, w, 0, w, h, 0, h, 0, 0];

  // ---------- drawing ----------
  function drawingSvg(P, info) {
    const pad = 30, sc = Math.min(8, 900 / Math.max(P.w, P.h)), W = P.w * sc + 2 * pad + 260, H = P.h * sc + 2 * pad + 40;
    const X = x => pad + x * sc, Y = y => pad + (P.h - y) * sc, f = v => (Math.round(v * 100) / 100).toString();
    const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const o = [`<svg xmlns="http://www.w3.org/2000/svg" width="${W.toFixed(0)}" height="${H.toFixed(0)}" viewBox="0 0 ${W.toFixed(1)} ${H.toFixed(1)}" font-family="sans-serif" font-size="11">`,
      `<rect width="100%" height="100%" fill="#fff"/>`,
      `<rect x="${X(0)}" y="${Y(P.h)}" width="${P.w * sc}" height="${P.h * sc}" fill="#e8f0e0" stroke="#000" stroke-width="1.2"/>`];
    for (const r of P.rails) o.push(`<rect x="${X(r[0])}" y="${Y(r[3])}" width="${(r[2] - r[0]) * sc}" height="${(r[3] - r[1]) * sc}" fill="#d0d8c8"/>`);
    P.boards.forEach((b, i) => {
      o.push(`<rect x="${X(b.bb[0])}" y="${Y(b.bb[3])}" width="${(b.bb[2] - b.bb[0]) * sc}" height="${(b.bb[3] - b.bb[1]) * sc}" fill="#b8d0a8" stroke="#355" stroke-width="0.8"/>`);
      o.push(`<text x="${X((b.bb[0] + b.bb[2]) / 2)}" y="${Y((b.bb[1] + b.bb[3]) / 2)}" text-anchor="middle">${i + 1}${b.rot ? ' (' + b.rot + '°)' : ''}</text>`);
    });
    for (const s of P.vscores) if (!s.off) o.push(s.axis === 'x' ? `<line x1="${X(s.at)}" y1="${Y(0)}" x2="${X(s.at)}" y2="${Y(P.h)}" stroke="#c0c" stroke-dasharray="6 3"/>` : `<line x1="${X(0)}" y1="${Y(s.at)}" x2="${X(P.w)}" y2="${Y(s.at)}" stroke="#c0c" stroke-dasharray="6 3"/>`);
    const K = P.marks;
    for (const t of K.tools) o.push(`<circle cx="${X(t.x)}" cy="${Y(t.y)}" r="${Math.max(2, K.params.tool.d / 2 * sc)}" fill="#fff" stroke="#000"/>`);
    for (const fd of K.fids) o.push(`<circle cx="${X(fd.x)}" cy="${Y(fd.y)}" r="${Math.max(1.5, K.params.fid.d / 2 * sc)}" fill="#c80"/>`);
    o.push(`<text x="${X(P.w / 2)}" y="${Y(0) + 20}" text-anchor="middle">${f(P.w)} mm</text>`);
    o.push(`<text x="${X(0) - 8}" y="${Y(P.h / 2)}" text-anchor="middle" transform="rotate(-90 ${X(0) - 8} ${Y(P.h / 2)})">${f(P.h)} mm</text>`);
    let ty = pad, tx = X(P.w) + 24;
    const line = s => { o.push(`<text x="${tx}" y="${ty}">${esc(s)}</text>`); ty += 14; };
    for (const s of info) line(s);
    ty += 6; line('V-scores (from the lower-left corner):');
    for (const s of P.vscores) if (!s.off) line((s.axis === 'x' ? '  x = ' : '  y = ') + f(s.at) + ' mm');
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
    if (P.settings.method !== 'vcut') throw new Error('Only V-cut panels can be exported for now; milled panels (tabs and mouse bites) come later.');
    const base = String(opts.name || 'board').replace(/[^\w.-]+/g, '_') || 'board';
    const dir = base + '-panel/';
    const report = { written: [], skipped: [], notes: [], dropped: {} };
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

    const K = P.marks, M = K.params, copies = P.boards.map((b, i) => Object.assign({}, b, { tag: P.boards.length > 1 ? 'Board_' + (i + 1) + '-' : '' }));
    const fidsOn = side => K.fids.filter(f => f.side === side).map(f => [f.x, f.y]);
    const plated = M.tool.plated, tools = K.tools.map(t => ({ x: t.x, y: t.y, d: M.tool.d }));
    const ring = 0.3, maskGrow = 0.05;
    const jobFiles = [];
    let profileDone = false;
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
      } else if (s.kind === 'mask') {
        extra.push({ flash: { d: M.fid.mask, pts: fidsOn(s.side), fn: 'FiducialPad,Panel' } });
        if (plated && tools.length) extra.push({ flash: { d: M.tool.d + 2 * ring + 2 * maskGrow, pts: tools.map(t => [t.x, t.y]) } });
      } else if (s.kind === 'silk') {
        const polys = [];
        let w = 0;
        for (const t of K.texts) if (!t.missing && (t.side || 'top') === s.side) { const st = Panel.textStrokes(t, P, opts.source); polys.push(...st.lines); w = Math.max(w, st.w); }
        if (polys.length) extra.push({ lines: { w, polys } });
      } else if (s.kind === 'outline') {
        keep = (o, c) => !onScore(o, c);
        extra.push({ lines: { w: 0.1, polys: [rectPoly(P.w, P.h)], fn: 'Profile' } });
        profileDone = true;
      }
      const w = writeGerber(s.R, copies, { keep, tf, extra, source: s.e.name });
      files.push({ name: dir + nm, data: w.text });
      const n = w.dropped.draw + w.dropped.flash + w.dropped.region;
      if (n) report.dropped[nm] = n;
      for (const t of s.R.notes) report.notes.push(nm + ': ' + t);
      report.written.push([nm, s.kind + (s.side && s.kind !== 'outline' && s.kind !== 'drill' ? ' ' + s.side : '')]);
      jobFiles.push({ Path: nm, FileFunction: tf.FileFunction || s.attrs.FileFunction || FN_DEFAULT(s.kind, s.side, s.layer) || 'Other,Unknown', FilePolarity: s.attrs.FilePolarity || 'Positive' });
    }
    if (!profileDone) {
      const nm = fileName(base + '-Profile.gbr');
      files.push({ name: dir + nm, data: gerberFile('Profile,NP', ['%TA.AperFunction,Profile*%%ADD10C,0.100000*%%TD*%', 'D10*', 'X0Y0D02*', 'X' + ci(P.w) + 'Y0D01*', 'X' + ci(P.w) + 'Y' + ci(P.h) + 'D01*', 'X0Y' + ci(P.h) + 'D01*', 'X0Y0D01*'], 'Panel edge') });
      report.written.push([nm, 'panel edge']); jobFiles.push({ Path: nm, FileFunction: 'Profile,NP', FilePolarity: 'Positive' });
    }
    // drills: tooling holes go into the NPTH file (the PTH file when plated)
    const ex = src.filter(s => s.kind === 'excellon');
    let toolTarget = tools.length ? (ex.find(s => s.plated === plated) || null) : null;
    for (const s of ex) {
      const nm = fileName(s.e.name), fn = s.plated ? 'Plated,1,' + Math.max(1, copper.length) + ',PTH' : 'NonPlated,1,' + Math.max(1, copper.length) + ',NPTH';
      const w = writeExcellon(s.ex.items, copies, { keep: onBoard, fn, plated: s.plated, extra: s === toolTarget ? tools : [] });
      files.push({ name: dir + nm, data: w.text });
      if (w.dropped) report.dropped[nm] = w.dropped;
      report.written.push([nm, (s.plated ? 'plated' : 'non-plated') + ' drill' + (s === toolTarget ? ' + tooling holes' : '')]);
      jobFiles.push({ Path: nm, FileFunction: fn, FilePolarity: 'Positive' });
    }
    if (tools.length && !toolTarget) {
      const nm = fileName(base + (plated ? '-PTH.drl' : '-NPTH.drl')), fn = plated ? 'Plated,1,' + Math.max(1, copper.length) + ',PTH' : 'NonPlated,1,' + Math.max(1, copper.length) + ',NPTH';
      files.push({ name: dir + nm, data: writeExcellon([], [], { fn, plated, extra: tools }).text });
      report.written.push([nm, 'tooling holes']); jobFiles.push({ Path: nm, FileFunction: fn, FilePolarity: 'Positive' });
    }
    // V-scores
    let vcutName = null;
    if (scores.length) {
      vcutName = fileName(base + '-Vcut.gbr');
      files.push({ name: dir + vcutName, data: writeVcut(P) });
      report.written.push([vcutName, 'V-score lines']); jobFiles.push({ Path: vcutName, FileFunction: 'Vcut', FilePolarity: 'Positive' });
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
      'V-cut ' + vc.angle + '°, web ' + f2(vc.web) + ' mm, board ' + f2(vc.thickness) + ' mm'];
    files.push({ name: dir + fileName(base + '-panel-drawing.svg'), data: drawingSvg(P, info) });
    files.push({ name: dir + fileName(base + '-panel.json'), data: JSON.stringify({ camview: 'panel', version: 1, source: opts.source || '', settings: P.settings }, null, 2) + '\n' });
    const errs = P.findings.filter(f => f.level === 'error'), warns = P.findings.filter(f => f.level === 'warn');
    const rd = ['Panel fabrication files written by CAMView (camview.erhancm.com).', '',
      'Source: ' + (opts.source || base), ...info, '',
      'Files:', ...report.written.map(([n, r]) => '  ' + n + '  –  ' + r)];
    if (vcutName) rd.push('', 'V-scores are in ' + vcutName + ' (Gerber FileFunction Vcut), not on the outline.' + (/jlc/i.test(prof.id) ? ' JLCPCB: mention this file in the order remarks.' : ''));
    if (report.skipped.length) rd.push('', 'Not included:', ...report.skipped.map(([n, r]) => '  ' + n + '  –  ' + r));
    const dk = Object.entries(report.dropped);
    if (dk.length) rd.push('', 'Objects outside the board left out of every copy:', ...dk.map(([n, c]) => '  ' + n + ': ' + c));
    if (errs.length || warns.length) rd.push('', 'Open findings of the panel checks:', ...errs.map(f => '  error: ' + f.text), ...warns.map(f => '  warning: ' + f.text));
    if (report.notes.length) rd.push('', 'Notes:', ...report.notes.map(n => '  ' + n));
    files.push({ name: dir + 'README.txt', data: rd.join('\n') + '\n' });
    return { files, report, base };
  }

  return { tagAttr, readGerber, writeGerber, writeExcellon, writeVcut, macroBody, turned, drawingSvg, zip, crc32, exportGerber };
});
