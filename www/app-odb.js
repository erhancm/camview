'use strict';
// app-*.js are one program split by topic (classic scripts sharing globals, loaded in index.html order). ODB++ reader.
// ======================= ODB++ =======================
// Reads the copper exactly as the CAD tool exported it (pours flooded, with clearances and thermals).
// files: Map of lower-case path inside the archive -> text. Coordinates are converted to the model units (mm per unit = unitMM).
function odbJobRoot(files) {
  for (const p of files.keys()) { const m = p.match(/^(.*?)matrix\/matrix$/); if (m) return m[1]; }
  throw new Error('No matrix/matrix found: not an ODB++ job.');
}
function parseOdbMatrix(text) {
  const layers = [], steps = [];
  for (const m of text.matchAll(/\b(LAYER|STEP)\s*\{([^}]*)\}/g)) {
    const o = {};
    for (const line of m[2].split(/\r?\n/)) { const kv = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/); if (kv) o[kv[1]] = kv[2]; }
    (m[1] === 'LAYER' ? layers : steps).push(o);
  }
  layers.sort((a, b) => (+a.ROW || 0) - (+b.ROW || 0));
  return { layers, steps };
}
// Standard symbol -> shapes in mm; k = mm per symbol unit (microns or mils)
function odbStdSymbol(name, k) {
  const n = s => +s * k;
  const circle = (cx, cy, r, seg) => { const p = []; seg = seg || Math.max(24, Math.min(96, Math.ceil(r * 40))); for (let i = 0; i < seg; i++) { const a = i / seg * 2 * Math.PI; p.push(cx + r * Math.cos(a), cy + r * Math.sin(a)); } return p; };
  const rrect = (w, h, r, chamfer) => {
    const x = w / 2, y = h / 2;
    r = Math.min(r || 0, x, y);
    if (!(r > 0)) return [-x, -y, x, -y, x, y, -x, y];
    if (chamfer) return [-x + r, -y, x - r, -y, x, -y + r, x, y - r, x - r, y, -x + r, y, -x, y - r, -x, -y + r];
    const p = [];
    for (const [cx, cy, a0] of [[x - r, -y + r, -90], [x - r, y - r, 0], [-x + r, y - r, 90], [-x + r, -y + r, 180]])
      for (let i = 0; i <= 6; i++) { const a = (a0 + i * 15) * Math.PI / 180; p.push(cx + r * Math.cos(a), cy + r * Math.sin(a)); }
    return p;
  };
  let m;
  if ((m = name.match(/^r([\d.]+)$/))) return { rings: [circle(0, 0, n(m[1]) / 2)], d: n(m[1]), cap: 'round' };
  if ((m = name.match(/^s([\d.]+)$/))) { const s = n(m[1]); return { rings: [rrect(s, s)], d: s, cap: 'square' }; }
  if ((m = name.match(/^rect([\d.]+)x([\d.]+)(?:x(r|c)([\d.]+))?/))) {
    const w = n(m[1]), h = n(m[2]);
    return { rings: [rrect(w, h, m[4] ? n(m[4]) : 0, m[3] === 'c')], d: Math.min(w, h), cap: 'square' };
  }
  if ((m = name.match(/^oval([\d.]+)x([\d.]+)$/))) { const w = n(m[1]), h = n(m[2]); return { rings: [rrect(w, h, Math.min(w, h) / 2)], d: Math.min(w, h), cap: 'round' }; }
  if ((m = name.match(/^di([\d.]+)x([\d.]+)$/))) { const w = n(m[1]) / 2, h = n(m[2]) / 2; return { rings: [[w, 0, 0, h, -w, 0, 0, -h]], d: Math.min(w, h) * 2, cap: 'round' }; }
  if ((m = name.match(/^oct([\d.]+)x([\d.]+)x([\d.]+)$/))) return { rings: [rrect(n(m[1]), n(m[2]), n(m[3]), true)], d: Math.min(n(m[1]), n(m[2])), cap: 'round' };
  if ((m = name.match(/^donut_r([\d.]+)x([\d.]+)$/))) return { rings: [circle(0, 0, n(m[1]) / 2), circle(0, 0, n(m[2]) / 2)], d: n(m[1]), cap: 'round' };
  if ((m = name.match(/^el([\d.]+)x([\d.]+)$/))) {
    const a = n(m[1]) / 2, b = n(m[2]) / 2, p = [];
    for (let i = 0; i < 48; i++) { const t = i / 48 * 2 * Math.PI; p.push(a * Math.cos(t), b * Math.sin(t)); }
    return { rings: [p], d: Math.min(a, b) * 2, cap: 'round' };
  }
  return null;
}
// Tessellated arc from (xs,ys) to (xe,ye) around (xc,yc); returns points after the start point
function odbArc(xs, ys, xe, ye, xc, yc, cw) {
  const r = Math.hypot(xs - xc, ys - yc), a0 = Math.atan2(ys - yc, xs - xc);
  let sweep = Math.atan2(ye - yc, xe - xc) - a0;
  if (cw) { while (sweep >= -1e-9) sweep -= 2 * Math.PI; } else { while (sweep <= 1e-9) sweep += 2 * Math.PI; }
  const seg = Math.max(2, Math.ceil(Math.abs(sweep) / (Math.PI / 32)));
  const p = [];
  for (let i = 1; i < seg; i++) { const a = a0 + sweep * i / seg; p.push(xc + r * Math.cos(a), yc + r * Math.sin(a)); }
  p.push(xe, ye);
  return p;
}
// Parses one features file into ops: { neg, rings } (filled, even-odd) or { neg, pts, w, cap } (stroked). Coordinates in mm.
// Each op also carries its feature: fi (index used by eda/data FID records), rec (L/A/P/S), attrs; pads add x, y, sym, size;
// surfaces add holes (per ring: true for a hole of the preceding island).
// symbolFeatures(name) returns the text of symbols/<name>/features or undefined.
function parseOdbFeatures(text, symbolFeatures, cache = {}, warn = () => {}) {
  const lines = text.split(/\r?\n/);
  let mm = 1, fi = -1;
  const syms = [], ops = [], attrNames = [];
  const attrsOf = s => { const o = {}; if (s) for (const kv of s.split(',')) { const [i, v] = kv.trim().split('='); if (attrNames[+i]) o[attrNames[+i]] = v === undefined ? true : v; } return o; };
  for (const raw of lines) { const u = raw.match(/^\s*(?:U\s+|UNITS\s*=\s*)(MM|INCH)/i); if (u) { mm = /MM/i.test(u[1]) ? 1 : 25.4; break; } }
  const symUnit = mm === 1 ? 0.001 : 0.0254;
  const symbol = idx => {
    const s = syms[idx];
    if (!s) return null;
    const key = s.name + '|' + s.k;
    if (key in cache) return cache[key];
    cache[key] = null; // guards recursive user symbols
    let shape = odbStdSymbol(s.name, s.k);
    if (!shape) {
      const t = symbolFeatures(s.name);
      if (t !== undefined) shape = { ops: parseOdbFeatures(t, symbolFeatures, cache, warn), cap: 'round', d: 0 };
      else warn('Unknown ODB++ symbol: ' + s.name);
    }
    return (cache[key] = shape);
  };
  let surf = null, ring = null;
  const P = s => +s * mm;
  for (const raw of lines) {
    const semi = raw.indexOf(';');
    const line = (semi < 0 ? raw : raw.slice(0, semi)).trim();
    if (!line || line[0] === '#') continue;
    const f = line.split(/\s+/);
    const attrs = () => attrsOf(semi < 0 ? '' : raw.slice(semi + 1));
    switch (f[0]) {
      case '$': break;
      case 'L': {
        fi++;
        const sh = symbol(+f[5]);
        if (sh) ops.push({ neg: f[6] === 'N', pts: [P(f[1]), P(f[2]), P(f[3]), P(f[4])], w: sh.d, cap: sh.cap, fi, rec: 'L', attrs: attrs() });
        break;
      }
      case 'A': {
        fi++;
        const sh = symbol(+f[7]);
        const [xs, ys, xe, ye, xc, yc] = f.slice(1, 7).map(P);
        if (sh) ops.push({ neg: f[8] === 'N', pts: [xs, ys, ...odbArc(xs, ys, xe, ye, xc, yc, f[10] === 'Y')], w: sh.d, cap: sh.cap, fi, rec: 'A', attrs: attrs() });
        break;
      }
      case 'P': {
        fi++;
        let si = +f[3], i = 4, resize = 1;
        if (si === -1) { si = +f[4]; resize = +f[5] || 1; i = 6; }
        const sh = symbol(si);
        if (!sh) break;
        const neg = f[i] === 'N', orient = +f[i + 2] || 0;
        const mir = orient >= 4 && orient <= 7 || orient === 9;
        const ang = (orient >= 8 ? +f[i + 3] || 0 : (orient % 4) * 90) * Math.PI / 180;
        const c = Math.cos(ang), s = Math.sin(ang), x0 = P(f[1]), y0 = P(f[2]), k = resize !== 1 && resize > 0 ? resize : 1;
        // mirror in X first, then rotate clockwise
        const tf = pts => { const o = new Array(pts.length); for (let j = 0; j < pts.length; j += 2) { const x = (mir ? -pts[j] : pts[j]) * k, y = pts[j + 1] * k; o[j] = x0 + x * c + y * s; o[j + 1] = y0 - x * s + y * c; } return o; };
        const pad = { fi, rec: 'P', attrs: attrs(), x: x0, y: y0, sym: syms[si].name, size: (sh.d || 0) * k };
        if (sh.rings) ops.push(Object.assign({ neg, rings: sh.rings.map(tf) }, pad));
        else for (const op of sh.ops) ops.push(Object.assign(op.rings ? { neg: neg !== op.neg, rings: op.rings.map(tf) } : { neg: neg !== op.neg, pts: tf(op.pts), w: op.w * k, cap: op.cap }, pad));
        break;
      }
      case 'T': case 'B': fi++; break;
      case 'S': fi++; surf = { neg: f[1] === 'N', rings: [], holes: [], fi, rec: 'S', attrs: attrs() }; break;
      case 'OB': if (surf) { ring = [P(f[1]), P(f[2])]; surf.rings.push(ring); surf.holes.push(f[3] === 'H'); } break;
      case 'OS': if (ring) ring.push(P(f[1]), P(f[2])); break;
      case 'OC': if (ring) { const n = ring.length; ring.push(...odbArc(ring[n - 2], ring[n - 1], P(f[1]), P(f[2]), P(f[3]), P(f[4]), f[5] === 'Y')); } break;
      case 'OE': ring = null; break;
      case 'SE': if (surf && surf.rings.length) ops.push(surf); surf = null; ring = null; break;
      default:
        if (f[0][0] === '$') { const n = +f[0].slice(1); syms[n] = { name: f[1].toLowerCase(), k: f[2] === 'M' ? 0.001 : f[2] === 'I' ? 0.0254 : symUnit }; }
        else if (f[0][0] === '@') attrNames[+f[0].slice(1)] = f[1];
    }
  }
  return ops;
}
function odbOpBB(op) {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  const add = (p, e) => { for (let i = 0; i < p.length; i += 2) { if (p[i] - e < b[0]) b[0] = p[i] - e; if (p[i + 1] - e < b[1]) b[1] = p[i + 1] - e; if (p[i] + e > b[2]) b[2] = p[i] + e; if (p[i + 1] + e > b[3]) b[3] = p[i + 1] + e; } };
  if (op.rings) for (const r of op.rings) add(r, 0); else add(op.pts, op.w / 2);
  return b;
}
// The step to show. With panel (the default), a panel step (one that repeats other steps and that no
// step repeats) wins; otherwise the first step that has a profile.
const odbStepHdr = (files, root, s) => PanelExport.odbStepHeader(files.get(root + 'steps/' + s + '/stephdr'));
function odbStep(files, root, matrix, panel = true) {
  const stepNames = [...new Set([...files.keys()].filter(p => p.startsWith(root + 'steps/')).map(p => p.slice(root.length + 6).split('/')[0]))];
  if (panel) {
    const kids = new Set(), panels = [];
    for (const s of stepNames) { const r = odbStepHdr(files, root, s).repeats; if (r.length) { panels.push(s); for (const x of r) kids.add(String(x.NAME || '').toLowerCase()); } }
    const top = panels.find(s => !kids.has(s));
    if (top) return top;
  }
  const step = stepNames.find(s => matrix.steps.some(m => (m.NAME || '').toLowerCase() === s) && files.has(root + 'steps/' + s + '/profile')) || stepNames[0];
  if (!step) throw new Error('ODB++ job has no steps.');
  return step;
}
// The step and every copy of the steps it repeats (stephdr STEP-REPEAT: X/Y place the child's datum,
// ANGLE turns clockwise, MIRROR flips x first), depth first. Each: { step, m (child mm -> shown step mm,
// null for the step itself), tag (prefix for the copy's net and part names), leaf, angle (deg, ccw) }.
function odbInstances(files, root, step) {
  const info = PanelExport.odbStepHeader(files.get(root + 'misc/info'));
  const unitsOf = h => /^MM$/i.test(h.UNITS || info.UNITS || 'INCH') ? 1 : 25.4;
  const has = s => [...files.keys()].some(p => p.startsWith(root + 'steps/' + s + '/'));
  const out = [];
  const walk = (s, m, tag, angle, depth) => {
    const h = odbStepHdr(files, root, s);
    out.push({ step: s, m, tag, angle, leaf: !h.repeats.length });
    if (depth > 3) return;
    const k = unitsOf(h);
    let n = 0;
    for (const r of h.repeats) {
      const c = String(r.NAME || '').toLowerCase();
      if (!c || c === s || !has(c)) continue;
      const ch = odbStepHdr(files, root, c), ck = unitsOf(ch);
      const turn = mMul(mMul(mR(-(+r.ANGLE || 0)), mS(/^YES$/i.test(r.MIRROR || '') ? -1 : 1, 1)), mT(-(+ch.X_DATUM || 0) * ck, -(+ch.Y_DATUM || 0) * ck));
      for (let j = 0; j < (+r.NY || 1); j++) for (let i = 0; i < (+r.NX || 1); i++) {
        const local = mMul(mT(((+r.X || 0) + i * (+r.DX || 0)) * k, ((+r.Y || 0) + j * (+r.DY || 0)) * k), turn);
        walk(c, m ? mMul(m, local) : local, tag + 'Board_' + (++n) + '-', angle - (+r.ANGLE || 0), depth + 1);
      }
    }
  };
  walk(step, null, '', 0, 0);
  return out;
}
// A parsed feature moved into the shown step (a copy; the parse is shared by every copy)
function odbOpMove(op, m) {
  if (!m) return Object.assign({}, op);
  const o = Object.assign({}, op);
  if (op.rings) o.rings = op.rings.map(r => mPts(m, r));
  if (op.pts) o.pts = mPts(m, op.pts);
  if (op.x !== undefined) [o.x, o.y] = mApply(m, op.x, op.y);
  return o;
}
const odbCopperLayers = matrix => matrix.layers.filter(l => l.CONTEXT === 'BOARD' && /^(SIGNAL|MIXED|POWER_GROUND)$/.test(l.TYPE));
// opts: { step, insts } (the design's own); without them the board step (not a panel), for attaching to a layout
function buildOdb(files, model, opts = {}) {
  const root = odbJobRoot(files);
  const get = p => files.get(root + p);
  const matrix = parseOdbMatrix(get('matrix/matrix'));
  const step = opts.step || odbStep(files, root, matrix, false);
  const insts = opts.insts || [{ step, m: null, tag: '', leaf: true }];
  const copper = odbCopperLayers(matrix);
  const warnings = new Set(), cache = {}, parsed = new Map();
  const symbolFeatures = name => get('symbols/' + name + '/features');
  const parse = (s, rel) => {
    const key = s + '/' + rel;
    if (!parsed.has(key)) {
      const text = get('steps/' + key);
      if (text === undefined && get('steps/' + key + '.z') !== undefined) warnings.add(rel.split('/')[1] + ': compressed features.z files are not supported; export ODB++ without compression.');
      parsed.set(key, text === undefined ? null : parseOdbFeatures(text, symbolFeatures, cache, w => warnings.add(w)));
    }
    return parsed.get(key);
  };
  const k = 1 / unitMM(model.units);
  const toModel = ops => { for (const op of ops) { if (op.rings) op.rings = op.rings.map(r => r.map(v => v * k)); else { op.pts = op.pts.map(v => v * k); op.w *= k; } op.bb = odbOpBB(op); } return ops; };
  const max = model.maxLayer, out = { step, layers: {}, warnings: [], bb: null };
  if (copper.length !== max) warnings.add(`ODB++ has ${copper.length} copper layers, the layout has ${max}.`);
  copper.forEach((l, i) => {
    const L = i === copper.length - 1 ? max : Math.min(i + 1, max);
    const ops = [];
    let any = false;
    for (const inst of insts) {
      const own = parse(inst.step, 'layers/' + l.NAME.toLowerCase() + '/features');
      if (own) any = true;
      let list = (own || []).map(op => odbOpMove(op, inst.m));
      if (l.POLARITY === 'NEGATIVE') {
        const base = inst.leaf ? (parse(inst.step, 'profile') || []).filter(op => op.rings).map(op => ({ neg: false, rings: odbOpMove(op, inst.m).rings })) : [];
        list = base.concat(list.map(op => ({ ...op, neg: !op.neg })));
      }
      for (const op of list) ops.push(op);
    }
    if (!any) return;
    out.layers[L] = { name: l.NAME, ops: toModel(ops), bb: unionBB(ops.map(op => op.bb)) };
  });
  out.bb = unionBB(Object.values(out.layers).map(l => l.bb));
  out.warnings = [...warnings];
  return out;
}
// ---------- ODB++ as a design on its own (no PADS layout) ----------
// Units given by a "U MM|INCH" / "UNITS=MM|INCH" line, in mm per file unit; ODB++ files without one are in inches.
const odbFileUnits = (text, def = 25.4) => { const m = /^\s*(?:U\s+|UNITS\s*=\s*)(MM|INCH)\b/im.exec(text || ''); return m ? (m[1].toUpperCase() === 'MM' ? 1 : 25.4) : def; };
const odbCircle = (cx, cy, r, seg = 48) => { const p = []; for (let i = 0; i < seg; i++) { const a = i / seg * 2 * Math.PI; p.push(cx + r * Math.cos(a), cy + r * Math.sin(a)); } return p; };
// eda/data: net names, packages (outline + pin centres, mm) and the FID links of features to nets / component pins
function parseOdbEda(text) {
  const k = odbFileUnits(text), n = s => +s * k;
  const out = { layers: [], nets: [], pkgs: [], fids: new Map() };
  let snt = null, pkg = null, pin = null, ring = null;
  const outline = pts => { if (pkg && !pin) pkg.outline.push(pts); };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.split(';')[0].trim();
    if (!line || line[0] === '#') continue;
    const f = line.split(/\s+/);
    switch (f[0]) {
      case 'LYR': out.layers = f.slice(1).map(s => s.toLowerCase()); break;
      case 'NET': out.nets.push(f[1]); snt = null; break;
      // SNT TOP <T|B> <component> <toeprint> | SNT TRC | SNT VIA | SNT PLN ...
      case 'SNT': snt = { net: out.nets.length - 1, kind: f[1], side: f[2], comp: +f[3], toe: +f[4] }; break;
      case 'FID': {
        const L = snt && out.layers[+f[2]];
        if (!L) break;
        if (!out.fids.has(L)) out.fids.set(L, new Map());
        out.fids.get(L).set(+f[3], snt);
        break;
      }
      case 'PKG': pkg = { name: f[1], bb: [n(f[3]), n(f[4]), n(f[5]), n(f[6])], outline: [], pins: [] }; out.pkgs.push(pkg); pin = null; snt = null; break;
      case 'PIN': if (pkg) { pin = { name: f[1], x: n(f[3]), y: n(f[4]) }; pkg.pins.push(pin); } break;
      case 'RC': { const x = n(f[1]), y = n(f[2]), w = n(f[3]), h = n(f[4]); outline([x, y, x + w, y, x + w, y + h, x, y + h]); break; }
      case 'CR': outline(odbCircle(n(f[1]), n(f[2]), n(f[3]))); break;
      case 'SQ': { const x = n(f[1]), y = n(f[2]), h = n(f[3]); outline([x - h, y - h, x + h, y - h, x + h, y + h, x - h, y + h]); break; }
      case 'OB': ring = [n(f[1]), n(f[2])]; break;
      case 'OS': if (ring) ring.push(n(f[1]), n(f[2])); break;
      case 'OC': if (ring) { const m = ring.length; ring.push(...odbArc(ring[m - 2], ring[m - 1], n(f[1]), n(f[2]), n(f[3]), n(f[4]), f[5] === 'Y')); } break;
      case 'OE': if (ring) outline(ring); ring = null; break;
    }
  }
  return out;
}
// components file of comp_+_top / comp_+_bot: placement, properties and toeprints (pin positions, net numbers), mm
function parseOdbComponents(text) {
  const k = odbFileUnits(text), comps = [];
  let c = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.split(';')[0].trim();
    if (!line || line[0] === '#') continue;
    const f = line.split(/\s+/);
    if (f[0] === 'CMP') { c = { pkg: +f[1], x: +f[2] * k, y: +f[3] * k, rot: +f[4] || 0, mir: f[5] === 'M', ref: f[6], ptype: f[7] || '', props: {}, toes: [] }; comps.push(c); }
    else if (f[0] === 'PRP' && c) { const m = /^\s*PRP\s+(\S+)\s+'(.*)'/.exec(raw); if (m) c.props[m[1]] = m[2].trim(); }
    else if (f[0] === 'TOP' && c) c.toes[+f[1]] = { x: +f[2] * k, y: +f[3] * k, net: +f[6], name: f.slice(8).join(' ') || String(+f[1] + 1) };
  }
  return comps;
}
// Package -> board transform; mirror/rotation order differs between exporters, so take the one that puts the package pins on the toeprints
function odbPlacement(c, pkg) {
  const cands = [];
  for (const mir of [c.mir, !c.mir]) for (const mirFirst of [true, false]) {
    const R = mR(-c.rot), S = mS(mir ? -1 : 1, 1);
    cands.push(mMul(mT(c.x, c.y), mirFirst ? mMul(R, S) : mMul(S, R)));
  }
  if (!pkg || !pkg.pins.length) return cands[0];
  const err = m => pkg.pins.reduce((e, p, i) => { const t = c.toes[i]; if (!t) return e; const [x, y] = mApply(m, p.x, p.y); return e + Math.hypot(x - t.x, y - t.y); }, 0);
  let best = cands[0], bestErr = err(best);
  for (const m of cands.slice(1)) { const e = err(m); if (e < bestErr - 1e-6) { best = m; bestErr = e; } }
  return best;
}
// files: Map like readArchiveText. Builds a model like buildModel (in mm) with the exported copper attached as model.odb.
function buildOdbDesign(files) {
  const root = odbJobRoot(files), get = p => files.get(root + p);
  const matrix = parseOdbMatrix(get('matrix/matrix'));
  const step = odbStep(files, root, matrix);
  const insts = odbInstances(files, root, step);
  const copper = odbCopperLayers(matrix);
  if (!copper.length) throw new Error('No copper layers in the ODB++ job.');
  const max = copper.length, warnings = new Set(), cache = {};
  const warn = w => warnings.add(w);
  const symbolFeatures = name => get('symbols/' + name + '/features');
  const parsed = new Map();
  const parse = (s, rel) => {
    const key = s + '/' + rel;
    if (!parsed.has(key)) {
      const text = get('steps/' + key);
      if (text === undefined && get('steps/' + key + '.z') !== undefined) warn(rel.split('/')[1] + ': compressed features.z files are not supported; export ODB++ without compression.');
      parsed.set(key, text ? parseOdbFeatures(text, symbolFeatures, cache, warn) : []);
    }
    return parsed.get(key);
  };
  // every copy's features of a layer, in the shown step's coordinates, each with its copy (inst)
  const featuresOf = l => {
    const out = [];
    for (const inst of insts) for (const op of parse(inst.step, 'layers/' + l.NAME.toLowerCase() + '/features')) { const o = odbOpMove(op, inst.m); o.inst = inst; out.push(o); }
    return out;
  };
  const M = { R: { header: 'ODB++', units: 1, maxLayer: max }, odbDesign: true, step, copies: insts.filter(i => i.m).length, items: [], layers: {}, parts: {}, nets: {}, pinNet: {}, maxLayer: max, units: 1, unit: 'mm' };

  // ---- layers: copper 1..max in stack order, the other layers from 101 on in matrix order
  const rows = copper.map(l => +l.ROW || 0), firstRow = Math.min(...rows), lastRow = Math.max(...rows);
  copper.forEach((l, i) => { const num = i + 1; M.layers[num] = { num, name: l.NAME, type: 'ROUTING', copper: true, side: num === 1 ? 'top' : num === max ? 'bottom' : 'inner', assoc: {} }; });
  const TYPES = { SOLDER_MASK: 'SOLDER_MASK', SOLDER_PASTE: 'PASTE_MASK', SILK_SCREEN: 'SILK_SCREEN' };
  const others = [], drills = [];
  let next = 101;
  for (const l of matrix.layers) {
    if (copper.includes(l)) continue;
    if (l.TYPE === 'DRILL') { drills.push(l); continue; }
    const row = +l.ROW || 0, nm = l.NAME.toLowerCase();
    const side = l.CONTEXT === 'BOARD' && l.TYPE !== 'ROUT' ? (row < firstRow ? 'top' : row > lastRow ? 'bottom' : 'none') : /bot/.test(nm) ? 'bottom' : /top/.test(nm) ? 'top' : 'none';
    const num = next++;
    M.layers[num] = { num, name: l.NAME, type: TYPES[l.TYPE] || (/assembl/.test(nm) ? 'ASSEMBLY' : l.TYPE || ''), side, copper: false, synthetic: true, assoc: {} };
    others.push([l, num]);
  }
  const compLayer = {};
  for (const [side, nm, label] of [['T', 'comp_+_top', 'Components top'], ['B', 'comp_+_bot', 'Components bottom']]) {
    const o = others.find(([l]) => l.NAME.toLowerCase() === nm);
    compLayer[side] = o ? o[1] : next;
    if (!o) M.layers[next++] = { num: compLayer[side], name: label, type: 'COMPONENT', side: side === 'T' ? 'top' : 'bottom', copper: false, synthetic: true, assoc: {} };
  }
  const flipMap = {};
  for (let k = 1; k <= max; k++) flipMap[k] = max + 1 - k;
  for (const t of new Set(Object.values(M.layers).map(l => l.type))) {
    const top = Object.values(M.layers).find(l => !l.copper && l.type === t && l.side === 'top'), bot = Object.values(M.layers).find(l => !l.copper && l.type === t && l.side === 'bottom');
    if (top && bot) { flipMap[top.num] = bot.num; flipMap[bot.num] = top.num; }
  }
  M.flipMap = flipMap;
  M.layers.BOARD = { num: 'BOARD', name: 'Board outline', pseudo: true };
  M.layers.DRILL = { num: 'DRILL', name: 'Drill holes', pseudo: true };
  M.layers.KEEPOUT = { num: 'KEEPOUT', name: 'Keepouts', pseudo: true };
  const add = it => { it.bb = bboxOf(it); M.items.push(it); return it; };
  // items of one feature: round pads as circles, surfaces as one filled polygon per island (with its holes), lines/arcs stroked
  const opItems = (op, L) => {
    if (op.rings) {
      if (op.rec === 'P' && /^r[\d.]+$/.test(op.sym) && op.rings.length === 1) return [{ t: 'circ', L, cx: op.x, cy: op.y, r: op.size / 2, w: 0, fill: true }];
      const out = [];
      op.rings.forEach((r, i) => { if (op.holes && op.holes[i] && out.length) out[out.length - 1].holes.push(r); else out.push({ t: 'poly', L, pts: r, closed: true, fill: true, w: 0, holes: [] }); });
      return out;
    }
    return [{ t: 'poly', L, pts: op.pts, w: op.w, closed: false, fill: false }];
  };

  // ---- nets, parts and pins (eda/data + components), per copy: names get the copy's tag
  const edas = new Map();
  const edaOf = st => {
    if (!edas.has(st)) { const t = get('steps/' + st + '/eda/data'); edas.set(st, t ? parseOdbEda(t) : null); }
    return edas.get(st);
  };
  if (!insts.some(i => edaOf(i.step))) warn('No eda/data in the ODB++ job: nets, packages and pin links are not available.');
  const netName = (inst, i) => { const e = edaOf(inst.step), n = e && e.nets[i]; return n && n !== '$NONE$' ? inst.tag + n : undefined; };
  const netOf = name => M.nets[name] || (M.nets[name] = { name, pins: new Set(), bb: null });
  for (const inst of insts) { const e = edaOf(inst.step); if (e) for (const n of e.nets) if (n !== '$NONE$') netOf(inst.tag + n); }
  const rawComps = new Map(), comps = new Map(); // step|side -> parsed; inst -> { T, B } placed copies
  for (const inst of insts) {
    const e = edaOf(inst.step), mine = {};
    comps.set(inst, mine);
    for (const [side, nm] of [['T', 'comp_+_top'], ['B', 'comp_+_bot']]) {
      const key = inst.step + '|' + side;
      if (!rawComps.has(key)) { const text = get('steps/' + inst.step + '/layers/' + nm + '/components'); rawComps.set(key, text ? parseOdbComponents(text) : []); }
      mine[side] = rawComps.get(key).map(c0 => {
        const c = { ...c0, ref: inst.tag + c0.ref };
        if (M.parts[c.ref]) { warn('Duplicate component ' + c.ref + ' ignored.'); return c; }
        const pkg = e && e.pkgs[c0.pkg];
        const [x, y] = inst.m ? mApply(inst.m, c0.x, c0.y) : [c0.x, c0.y];
        const part = c.part = M.parts[c.ref] = { ref: c.ref, label: c0.ref, ptype: c.ptype, decal: pkg ? pkg.name : '', x, y, ori: ((c0.rot - inst.angle) % 360 + 360) % 360, rot: ((inst.angle - c0.rot) % 360 + 360) % 360, mir: side === 'B', glue: '', attrs: c.props, items: [], pins: [], bb: null };
        c.pins = c0.toes.map(t => {
          if (!t) return null;
          const full = c.ref + '.' + t.name, net = netName(inst, t.net);
          const [px, py] = inst.m ? mApply(inst.m, t.x, t.y) : [t.x, t.y];
          const pin = { name: t.name, full, net, items: [], x: px, y: py, drill: 0 };
          part.pins.push(pin);
          if (net) { netOf(net).pins.add(full); M.pinNet[full] = net; }
          return pin;
        });
        if (pkg) {
          const m0 = odbPlacement(c0, pkg), m = inst.m ? mMul(inst.m, m0) : m0, [x0, y0, x1, y1] = pkg.bb;
          for (const pts of pkg.outline.length ? pkg.outline : [[x0, y0, x1, y0, x1, y1, x0, y1]])
            part.items.push(add({ t: 'poly', L: compLayer[side], pts: mPts(m, pts), w: 0, closed: true, cls: 'outline', part: c.ref }));
        }
        return c;
      });
    }
  }
  const linkOf = (l, op) => { const e = edaOf(op.inst.step), m = e && e.fids.get(l.NAME.toLowerCase()); return m && m.get(op.fi); };
  const pinOf = (s, inst) => { const c = s && s.kind === 'TOP' && (comps.get(inst)[s.side] || [])[s.comp]; return c && c.part && c.pins[s.toe] ? [c.part, c.pins[s.toe]] : []; };

  // ---- drill holes (before copper so via pads get their drill)
  const viaDrill = new Map(), key = (x, y) => x.toFixed(3) + ',' + y.toFixed(3);
  for (const l of drills) for (const op of featuresOf(l)) {
    if (op.neg) continue;
    const s = linkOf(l, op), [part, pin] = pinOf(s, op.inst);
    const size = op.rec === 'P' ? op.size : op.w;
    const plated = op.attrs['.drill'] !== '1'; // .drill options: plated, non_plated, via
    for (const it of opItems(op, 'DRILL')) {
      Object.assign(it, { cls: 'drill', net: s ? netName(op.inst, s.net) : undefined, drill: size, plated });
      if (part) { Object.assign(it, { part: part.ref, pin: pin.name }); part.items.push(it); pin.drill = size; }
      else if (op.rec === 'P') { it.via = op.sym; viaDrill.set(key(op.x, op.y), size); }
      add(it);
    }
  }

  // ---- copper: classified by the eda/data links (pin pad, via, trace, plane), else by feature type
  copper.forEach((l, i) => {
    const L = i + 1;
    if (l.POLARITY === 'NEGATIVE') { warn(l.NAME + ': negative plane layer is shown as exported but its copper cannot be selected.'); return; }
    for (const op of featuresOf(l)) {
      if (op.neg) continue;
      const s = linkOf(l, op), kind = s && s.kind, [part, pin] = pinOf(s, op.inst), net = s ? netName(op.inst, s.net) : undefined;
      const cls = kind === 'TOP' ? 'pad' : kind === 'VIA' ? 'via'
        : op.rec === 'P' ? (op.attrs['.pad_usage'] === '1' ? 'via' : 'pad')
        : op.rec === 'S' ? (kind === 'PLN' ? 'pour' : 'copper') : kind === 'PLN' ? 'copper' : 'trace';
      for (const it of opItems(op, L)) {
        Object.assign(it, { cls, net });
        if (cls === 'pad') {
          Object.assign(it, { shape: op.sym, size: op.size, wx: pin ? pin.x : op.x, wy: pin ? pin.y : op.y, drill: pin ? pin.drill : 0 });
          if (part) { Object.assign(it, { part: part.ref, pin: pin.name }); part.items.push(it); pin.items.push(it); }
        } else if (cls === 'via') Object.assign(it, { via: op.sym, size: op.size, drill: viaDrill.get(key(op.x, op.y)) || 0 });
        else if (cls === 'pour') it.name = net || '';
        add(it);
      }
    }
  });

  // ---- other layers (mask, paste, documentation, rout) and the board outline
  for (const [l, num] of others) for (const op of featuresOf(l)) if (!op.neg) for (const it of opItems(op, num)) add(Object.assign(it, { cls: 'line' }));
  for (const inst of insts) for (const op0 of parse(inst.step, 'profile')) if (op0.rings) for (const r of odbOpMove(op0, inst.m).rings) add({ t: 'poly', L: 'BOARD', pts: r, w: 0, closed: true, cls: 'board' });

  // ---- part outlines, reference designators and bookkeeping
  for (const part of Object.values(M.parts)) {
    part.bb = unionBB(part.items.map(it => it.bb)) || unionBB(part.pins.map(p => [p.x, p.y, p.x, p.y]));
    if (!part.bb) continue;
    const h = Math.min(1.5, Math.max(0.4, Math.min(part.bb[2] - part.bb[0], part.bb[3] - part.bb[1]) * 0.3));
    part.items.push(add({ t: 'text', L: compLayer[part.mir ? 'B' : 'T'], m: mT((part.bb[0] + part.bb[2]) / 2, (part.bb[1] + part.bb[3]) / 2), h, hj: 'CENTER', vj: 'CENTER', str: part.label || part.ref, cls: 'label', ref: true, part: part.ref }));
  }
  for (const it of M.items) {
    if (it.net) { const n = netOf(it.net); n.bb = unionBB([n.bb, it.bb]); }
    const l = M.layers[it.L]; l.count = (l.count || 0) + 1;
  }
  const board = M.items.filter(it => it.L === 'BOARD');
  M.bb = unionBB((board.length ? board : M.items).map(it => it.bb));
  M.allBB = unionBB(M.items.map(it => it.bb));
  M.odb = buildOdb(files, M, { step, insts });
  M.warnings = [...new Set([...warnings, ...M.odb.warnings])];
  return M;
}
