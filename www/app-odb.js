'use strict';
// app-*.js are one program split by topic (classic scripts sharing globals, loaded in index.html order). ODB++ reader.
// ======================= ODB++ =======================
// Reads the copper exactly as the CAD tool exported it (pours flooded, with clearances and thermals).
// files: Map of lower-case path inside the archive -> text. Coordinates are converted to the model units (mm per unit = unitMM).
function odbJobRoot(files) {
  for (const p of files.keys()) { const m = p.match(/^(.*?)matrix\/matrix$/); if (m) return m[1]; }
  for (const p of files.keys()) { const m = p.match(/^(.*?)steps\/[^/]+\//); if (m) return m[1]; }
  throw new Error('No ODB++ matrix or steps found: not an ODB++ job.');
}
// Features files omit UNITS in some exports (Cadence/Genesis jobs): take the
// job unit from misc/info or a step header, the ODB++ default being inches.
function odbJobUnits(files, root) {
  const grab = t => { const m = /^\s*UNITS\s*=\s*(MM|INCH)\b/im.exec(t || ''); return m ? (/^MM$/i.test(m[1]) ? 1 : 25.4) : 0; };
  const info = grab(files.get(root + 'misc/info'));
  if (info) return info;
  for (const p of files.keys()) if (p.startsWith(root + 'steps/') && /\/stephdr$/.test(p)) { const u = grab(files.get(p)); if (u) return u; }
  return 25.4;
}
// Layer TYPE of an ODB++ layer from its name, used only when matrix/matrix is absent.
function odbLayerType(name) {
  const n = String(name).toLowerCase();
  if (/^mb[-_]/.test(n)) return 'DOCUMENT';        // fabrication notes, drill charts
  if (/drill|(^|[^a-z])drl([^a-z]|$)/.test(n)) return 'DRILL';
  if (/^(smt|smb|f\.mask|b\.mask)$|solder_?mask|(^|_)mask(_|$)|mask_(top|bot)/.test(n)) return 'SOLDER_MASK';
  if (/^(spt|spb|f\.paste|b\.paste)$|solder_?paste|paste/.test(n)) return 'SOLDER_PASTE';
  if (/^(sst|ssb|f\.silkscreen|b\.silkscreen)$|silk/.test(n)) return 'SILK_SCREEN';
  if (/assy|assembly|^panel_/.test(n)) return 'ASSEMBLY';
  if (/^comp_|component/.test(n)) return 'COMPONENT';
  if (/rout|outline|edge\.cuts|(^|_)board(_|$)/.test(n)) return 'ROUT';
  if (/^(top|bottom|t|b)$|^(sig|signal|gnd|ground|pwr|power|mix|mixed|inner|in|l|layer)[_-]?\d+$/.test(n)) return 'SIGNAL';
  return 'DOCUMENT';
}
// Some exports ship every layer and EDA file but an empty/missing matrix. Infer
// the layer stack from steps/<step>/layers/*/features: numbered copper layers
// (sig3, gnd2, pwr11) sort by their number, top first and bottom last; other
// layers are placed above/below the copper by their name so their side is right.
function inferOdbMatrix(files, root) {
  const stepNames = [...new Set([...files.keys()].filter(p => p.startsWith(root + 'steps/')).map(p => p.slice(root.length + 6).split('/')[0]))].filter(Boolean);
  if (!stepNames.length) throw new Error('No steps/... files found: not an ODB++ job.');
  const layersOf = s => [...new Set([...files.keys()].filter(p => p.startsWith(root + 'steps/' + s + '/layers/') && p.endsWith('/features'))
    .map(p => p.slice((root + 'steps/' + s + '/layers/').length).split('/')[0]))];
  const step = stepNames.find(s => files.has(root + 'steps/' + s + '/profile')) || stepNames.find(s => files.has(root + 'steps/' + s + '/eda/data'))
    || stepNames.slice().sort((a, b) => layersOf(b).length - layersOf(a).length)[0];
  const names = layersOf(step);
  const cu = [], other = [];
  for (const n of names) { const type = odbLayerType(n); const l = { NAME: n.toUpperCase(), TYPE: type, CONTEXT: 'BOARD', POLARITY: 'POSITIVE' }; (type === 'SIGNAL' ? cu : other).push(l); }
  const num = n => { const m = /(\d+)$/.exec(n.NAME); return m ? +m[1] : null; };
  cu.sort((a, b) => {
    const rank = l => l.NAME.toLowerCase() === 'top' ? -1 : l.NAME.toLowerCase() === 'bottom' ? Infinity : (num(l) !== null ? num(l) : 1e6);
    return rank(a) - rank(b) || a.NAME.localeCompare(b.NAME);
  });
  for (const l of cu) if (/^(gnd|ground|pwr|power)/.test(l.NAME.toLowerCase())) l.TYPE = 'POWER_GROUND';
  const side = (l, re) => re.test(l.NAME.toLowerCase());
  const topOther = other.filter(l => side(l, /top$|^smt$|^spt$|^sst$|^f\./)), botOther = other.filter(l => !side(l, /top$|^smt$|^spt$|^sst$|^f\./) && side(l, /bot(?:tom)?$|^smb$|^spb$|^ssb$|^b\./));
  const rest = other.filter(l => !topOther.includes(l) && !botOther.includes(l));
  let row = 1;
  const layers = [];
  for (const l of [...topOther, ...cu, ...rest, ...botOther]) layers.push(Object.assign(l, { ROW: String(row++) }));
  return { layers, steps: [{ NAME: step }], inferred: true };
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
// ODB++ symbols and features files: odb-features.js
const { odbStdSymbol, odbArc, parseOdbFeatures } = OdbFeatures;
function odbOpBB(op) {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  const add = (p, e) => { for (let i = 0; i < p.length; i += 2) { if (p[i] - e < b[0]) b[0] = p[i] - e; if (p[i + 1] - e < b[1]) b[1] = p[i + 1] - e; if (p[i] + e > b[2]) b[2] = p[i] + e; if (p[i + 1] + e > b[3]) b[3] = p[i + 1] + e; } };
  if (op.rings) for (const r of op.rings) add(r, 0); else add(op.pts, op.w / 2);
  return b;
}
// Accumulate a bounding box into an existing one in place (null starts a copy).
function odbGrowBB(b, x) {
  if (!x) return b;
  if (!b) return x.slice();
  if (x[0] < b[0]) b[0] = x[0]; if (x[1] < b[1]) b[1] = x[1];
  if (x[2] > b[2]) b[2] = x[2]; if (x[3] > b[3]) b[3] = x[3];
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
  if (matrix.inferred) return matrix.steps[0].NAME;
  const step = stepNames.find(s => matrix.steps.some(m => (m.NAME || '').toLowerCase() === s) && files.has(root + 'steps/' + s + '/profile')) || stepNames[0];
  if (!step) throw new Error('ODB++ job has no steps.');
  return step;
}
// The step and every copy of the steps it repeats (stephdr STEP-REPEAT: X/Y place the child's datum,
// ANGLE turns clockwise, MIRROR flips x first), depth first. Each: { step, m (child mm -> shown step mm,
// null for the step itself), tag (prefix for the copy's net and part names), leaf, angle (deg, ccw) }.
// A step-and-repeat grid comes straight from the stephdr text: NX and NY can each
// be a million, and every copy becomes an instance (plus a copy of its features).
// Real panels repeat tens of times; cap the total so a tiny job cannot hang or
// exhaust memory. Same idea as the Gerber parser's step-and-repeat refusal.
const ODB_MAX_COPIES = 4096;
const tooManyCopies = () => new Error('This ODB++ job repeats a step more than ' + ODB_MAX_COPIES.toLocaleString('en-US') + ' times. CAMView stopped there instead of running out of memory.');
function odbInstances(files, root, step) {
  const info = PanelExport.odbStepHeader(files.get(root + 'misc/info'));
  const unitsOf = h => /^MM$/i.test(h.UNITS || info.UNITS || 'INCH') ? 1 : 25.4;
  const has = s => [...files.keys()].some(p => p.startsWith(root + 'steps/' + s + '/'));
  // A hostile stephdr can put anything in a number field. Infinity or text
  // would turn every copy's transform into NaN (a blank panel); report it.
  const num = (v, d, field, stepName, where) => {
    if (v === undefined || String(v).trim() === '') return d;
    const x = +v;
    if (!Number.isFinite(x)) throw new Error('ODB++ step ' + String(stepName).toUpperCase() + ' has an invalid ' + field + (where ? ' in ' + where : '') + ': "' + String(v) + '".');
    return x;
  };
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
      const rep = f => num(r[f], f === 'NX' || f === 'NY' ? 1 : 0, f, s, 'STEP-REPEAT');
      const nx = Math.max(1, Math.floor(rep('NX'))), ny = Math.max(1, Math.floor(rep('NY')));
      if (out.length + nx * ny > ODB_MAX_COPIES) throw tooManyCopies();
      const rx = rep('X'), ry = rep('Y'), rdx = rep('DX'), rdy = rep('DY'), ra = rep('ANGLE');
      const xd = num(ch.X_DATUM, 0, 'X_DATUM', c, 'stephdr'), yd = num(ch.Y_DATUM, 0, 'Y_DATUM', c, 'stephdr');
      const turn = mMul(mMul(mR(-ra), mS(/^YES$/i.test(r.MIRROR || '') ? -1 : 1, 1)), mT(-xd * ck, -yd * ck));
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const local = mMul(mT((rx + i * rdx) * k, (ry + j * rdy) * k), turn);
        walk(c, m ? mMul(m, local) : local, tag + 'Board_' + (++n) + '-', angle - ra, depth + 1);
      }
    }
  };
  walk(step, null, '', 0, 0);
  return out;
}
// A parsed feature moved into the shown step (a copy; the parse is shared by every copy)
function odbOpMove(op, m) {
  if (!m) return op;
  const o = Object.assign({}, op);
  if (op.rings) o.rings = op.rings.map(r => mPts(m, r));
  if (op.pts) o.pts = mPts(m, op.pts);
  if (op.x !== undefined) [o.x, o.y] = mApply(m, op.x, op.y);
  return o;
}
const odbCopperLayers = matrix => matrix.layers.filter(l => l.CONTEXT === 'BOARD' && /^(SIGNAL|MIXED|POWER_GROUND)$/.test(l.TYPE));
// items of one feature: round pads as circles, surfaces as one filled polygon per island (with its holes), lines/arcs stroked
function odbOpItems(op, L) {
  if (op.rings) {
    if (op.rec === 'P' && /^r[\d.]+$/.test(op.sym) && op.rings.length === 1) return [{ t: 'circ', L, cx: op.x, cy: op.y, r: op.size / 2, w: 0, fill: true }];
    const out = [];
    op.rings.forEach((r, i) => { if (op.holes && op.holes[i] && out.length) out[out.length - 1].holes.push(r); else out.push({ t: 'poly', L, pts: r, closed: true, fill: true, w: 0, holes: [] }); });
    return out;
  }
  return [{ t: 'poly', L, pts: op.pts, w: op.w, closed: false, fill: false }];
}
// Copper items are kept as compact per-layer metadata instead of one wrapper
// object per op until a consumer needs them (panel, sim, export, testpoints).
// The ODB++ copper drawing already lives on model.odb; a large job has ~800k
// copper ops and built ~800k duplicate item objects on open.
const ODB_CU_CLS = [undefined, 'pad', 'trace', 'via', 'pour', 'copper'];
const ODB_CU_OT = [undefined, 'pad', 'trace', 'via', 'copper', 'copper'];
const odbCuItemBox = op => (op.rec === 'P' && /^r[\d.]+$/.test(op.sym || '') && op.rings && op.rings.length === 1)
  ? (() => { const r = op.size / 2; return [op.x - r, op.y - r, op.x + r, op.y + r]; })() : odbOpBB(op);
const odbOpItemCount = op => {
  if (!op.rings) return 1;
  if (op.rec === 'P' && /^r[\d.]+$/.test(op.sym || '') && op.rings.length === 1) return 1;
  let n = 0; op.rings.forEach((r, i) => { if (!(op.holes && op.holes[i] && n)) n++; }); return n;
};
function odbCuFillItem(meta, i, it) {
  const id = meta.cls[i], op = meta.ops[i], net = meta.net[i] >= 0 ? meta.nets[meta.net[i]] : undefined;
  Object.assign(it, { cls: ODB_CU_CLS[id], net });
  if (id === 1) {
    const info = meta.pads.get(i);
    Object.assign(it, { shape: op.sym, size: op.size, wx: info ? info.wx : op.x, wy: info ? info.wy : op.y, drill: meta.drill[i] });
    if (info) Object.assign(it, { part: info.part.ref, pin: info.pin.name });
  } else if (id === 3) Object.assign(it, { via: op.sym, size: op.size, drill: meta.drill[i] });
  else if (id === 4) it.name = net || '';
  return it;
}
// One copper op's item(s) for a hit-test candidate (relative to the hit grid).
function odbCuHitItems(meta, i, L) {
  return odbOpItems(meta.ops[i], L).map(it => {
    odbCuFillItem(meta, i, it);
    it.ot = ODB_CU_OT[meta.cls[i]];
    it.bb = bboxOf(it);
    return it;
  });
}
// Count copper object types in the layer (for colouring/type toggles) before
// any copper item exists.
function odbPrepareCopper(model) {
  if (!model || !model._odbCu) return false;
  for (const [L, meta] of Object.entries(model._odbCu)) {
    if (!model.byLayer[L]) model.byLayer[L] = [];
    if (meta.tcDone) continue;
    const l = model.layers[L]; l.tc = l.tc || {};
    for (let i = 0; i < meta.cls.length; i++) if (meta.cls[i]) { const ot = ODB_CU_OT[meta.cls[i]]; l.tc[ot] = (l.tc[ot] || 0) + 1; }
    meta.tcDone = true;
  }
  return true;
}
// Build the deferred copper items for consumers that iterate model.items or
// pin/part items. The model returns to the same state as a full build.
function odbMaterializeCopper(model) {
  if (!model || !model._odbCu) return false;
  const cu = model._odbCu, objType = typeof globalThis.objType === 'function' ? globalThis.objType : null;
  model._odbCu = null;
  const byLayer = model.byLayer;
  let any = false;
  for (const [L, meta] of Object.entries(cu)) {
    const num = +L, layer = model.layers[num];
    for (let i = 0; i < meta.ops.length; i++) {
      if (!meta.cls[i]) continue;
      for (const it of odbOpItems(meta.ops[i], num)) {
        odbCuFillItem(meta, i, it);
        any = true;
        it.bb = bboxOf(it);
        if (objType) it.ot = objType(it);
        model.items.push(it);
        if (byLayer) (byLayer[num] || (byLayer[num] = [])).push(it);
        if (objType && !meta.tcDone) { layer.tc = layer.tc || {}; layer.tc[it.ot] = (layer.tc[it.ot] || 0) + 1; }
        const info = meta.cls[i] === 1 ? meta.pads.get(i) : null;
        if (info) { info.part.items.push(it); info.pin.items.push(it); }
      }
    }
  }
  model._odbRev = (model._odbRev || 0) + 1;
  model._grid = null; model._panelBoard = null;
  return any;
}
// Layers the viewer hides by default (assembly/reference drawings, solder
// mask, paste, component outlines) can hold most of a large job's items. Keep
// their raw features on the model and build the items the first time the layer
// is shown (or a consumer such as the panel, 3D view or export asks for all).
const ODB_LAZY_TYPES = new Set(['DOCUMENT', 'ASSEMBLY', 'SOLDER_MASK', 'PASTE_MASK', 'COMPONENT']);
function odbMaterializeLayer(model, num) {
  const L = model && model.layers[num], src = model && model._odbLazy;
  if (!L || !L.lazy || !src) return false;
  const def = src.layers.get(num);
  if (!def) return false;
  src.layers.delete(num);
  delete L.lazy;
  const warnings = [], cache = {};
  const symbolFeatures = name => src.files.get(src.root + 'symbols/' + name + '/features');
  const parse = inst => {
    const rel = 'layers/' + def.NAME.toLowerCase() + '/features';
    const text = src.files.get(src.root + 'steps/' + inst.step + '/' + rel);
    if (text === undefined) {
      if (src.files.get(src.root + 'steps/' + inst.step + '/' + rel + '.z') !== undefined) warnings.push(def.NAME + ': compressed features.z files are not supported; export ODB++ without compression.');
      return [];
    }
    return parseOdbFeatures(text, symbolFeatures, cache, w => warnings.push(w), { units: src.units });
  };
  let byL = model.byLayer && model.byLayer[num];
  if (model.byLayer && !byL) byL = model.byLayer[num] = [];
  const objType = typeof globalThis.objType === 'function' ? globalThis.objType : null;
  for (const inst of src.insts) for (const op0 of parse(inst)) {
    const op = odbOpMove(op0, inst.m);
    if (op.neg) continue;
    for (const it of odbOpItems(op, num)) {
      Object.assign(it, { cls: 'line' });
      it.bb = bboxOf(it);
      if (objType) it.ot = objType(it);
      model.items.push(it);
      if (byL) byL.push(it);
      if (it.ot) { L.tc = L.tc || {}; L.tc[it.ot] = (L.tc[it.ot] || 0) + 1; }
      L.count = (L.count || 0) + 1;
    }
  }
  if (warnings.length) {
    const known = new Set(model.warnings || []);
    for (const w of warnings) if (!known.has(w)) { known.add(w); (model.warnings || (model.warnings = [])).push(w); }
  }
  model._odbRev = (model._odbRev || 0) + 1;
  model._grid = null;
  return true;
}
function odbMaterializeVisible(model) {
  if (!model || !model._odbLazy) return false;
  let any = false;
  for (const l of Object.values(model.layers)) if (l.lazy && l.vis && odbMaterializeLayer(model, l.num)) any = true;
  return any;
}
function odbMaterializeAll(model) {
  if (!model) return false;
  let any = odbMaterializeCopper(model);
  if (!model._odbLazy) return any;
  for (const l of Object.values(model.layers)) if (l.lazy && odbMaterializeLayer(model, l.num)) any = true;
  return any;
}
// opts: { step, insts } (the design's own); without them the board step (not a panel), for attaching to a layout
function buildOdb(files, model, opts = {}) {
  const root = odbJobRoot(files);
  const get = p => files.get(root + p);
  const warnings = new Set(), cache = opts.symbolCache || {}, parsed = opts.parsed || new Map();
  let matrix;
  if (get('matrix/matrix') !== undefined) matrix = parseOdbMatrix(get('matrix/matrix'));
  else { matrix = inferOdbMatrix(files, root); warnings.add('No matrix/matrix in this ODB++ job: the layer list was inferred from the step files.'); }
  const step = opts.step || odbStep(files, root, matrix, false);
  const insts = opts.insts || [{ step, m: null, tag: '', leaf: true }];
  const copper = odbCopperLayers(matrix);
  const units = odbJobUnits(files, root);
  const symbolFeatures = name => get('symbols/' + name + '/features');
  const parse = (s, rel) => {
    const key = s + '/' + rel;
    if (!parsed.has(key)) {
      const text = get('steps/' + key);
      if (text === undefined && get('steps/' + key + '.z') !== undefined) warnings.add(rel.split('/')[1] + ': compressed features.z files are not supported; export ODB++ without compression.');
      parsed.set(key, text === undefined ? null : parseOdbFeatures(text, symbolFeatures, cache, w => warnings.add(w), { units }));
    }
    return parsed.get(key);
  };
  const k = 1 / unitMM(model.units);
  const toModel = ops => { for (const op of ops) { if (k !== 1) { if (op.rings) op.rings = op.rings.map(r => r.map(v => v * k)); else { op.pts = op.pts.map(v => v * k); op.w *= k; } } if (k !== 1 || !op.bb) op.bb = odbOpBB(op); } return ops; };
  const max = model.maxLayer, out = { step, layers: {}, warnings: [], bb: null };
  if (copper.length !== max) warnings.add(`ODB++ has ${copper.length} copper layers, the layout has ${max}.`);
  copper.forEach((l, i) => {
    const L = i === copper.length - 1 ? max : Math.min(i + 1, max);
    const pre = opts.layerOps && opts.layerOps.get(l.NAME);
    const ops = [];
    let any = !!pre;
    if (pre) {
      for (const op of pre) ops.push(op);
    } else for (const inst of insts) {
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
    const modelOps = toModel(ops);
    let bb = null;
    for (const op of modelOps) bb = odbGrowBB(bb, op.bb);
    out.layers[L] = { name: l.NAME, ops: modelOps, bb };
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
  for (let pos = 0; pos < text.length;) {
    let nl = text.indexOf('\n', pos);
    if (nl < 0) nl = text.length;
    const end = nl > pos && text.charCodeAt(nl - 1) === 13 ? nl - 1 : nl;
    const raw = text.slice(pos, end);
    pos = nl + 1;
    // Most lines of a large eda/data are FIDs: avoid split/trim allocations for them.
    if (snt && raw.startsWith('FID ') && raw.indexOf(';') < 0) {
      let i = 4, e = raw.length;
      while (i < e && raw.charCodeAt(i) > 32) i++;
      while (i < e && raw.charCodeAt(i) <= 32) i++;
      let j = i; while (j < e && raw.charCodeAt(j) > 32) j++;
      const L = out.layers[+raw.slice(i, j)];
      if (L) {
        i = j; while (i < e && raw.charCodeAt(i) <= 32) i++;
        j = i; while (j < e && raw.charCodeAt(j) > 32) j++;
        const map = out.fids.get(L) || (out.fids.set(L, new Map()), out.fids.get(L));
        map.set(+raw.slice(i, j), snt);
      }
      continue;
    }
    const semi = raw.indexOf(';');
    const line = (semi < 0 ? raw : raw.slice(0, semi)).trim();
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
  const warnings = new Set(), warn = w => warnings.add(w);
  let matrix;
  if (get('matrix/matrix') !== undefined) matrix = parseOdbMatrix(get('matrix/matrix'));
  else { matrix = inferOdbMatrix(files, root); warn('No matrix/matrix in this ODB++ job: the layer list was inferred from the step files.'); }
  const step = odbStep(files, root, matrix);
  const insts = odbInstances(files, root, step);
  const copper = odbCopperLayers(matrix);
  if (!copper.length) throw new Error('No copper layers in the ODB++ job.');
  const max = copper.length, cache = {}, units = odbJobUnits(files, root);
  const symbolFeatures = name => get('symbols/' + name + '/features');
  const parsed = new Map();
  const parse = (s, rel) => {
    const key = s + '/' + rel;
    if (!parsed.has(key)) {
      const text = get('steps/' + key);
      if (text === undefined && get('steps/' + key + '.z') !== undefined) warn(rel.split('/')[1] + ': compressed features.z files are not supported; export ODB++ without compression.');
      parsed.set(key, text ? parseOdbFeatures(text, symbolFeatures, cache, warn, { units }) : []);
    }
    return parsed.get(key);
  };
  // every copy's features of a layer, in the shown step's coordinates, each with its copy (inst)
  const featuresOf = l => {
    if (insts.length === 1 && !insts[0].m) {
      const inst = insts[0], arr = parse(inst.step, 'layers/' + l.NAME.toLowerCase() + '/features');
      for (const op of arr) op.inst = inst;
      return arr;
    }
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
  const opItems = odbOpItems;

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
  const lnameCache = new Map();
  const linkOf = (l, op) => {
    let nm = lnameCache.get(l);
    if (nm === undefined) lnameCache.set(l, nm = l.NAME.toLowerCase());
    const e = edaOf(op.inst.step), m = e && e.fids.get(nm);
    return m && m.get(op.fi);
  };
  const NO_PIN = [];
  const pinOf = (s, inst) => {
    const c = s && s.kind === 'TOP' && (comps.get(inst)[s.side] || [])[s.comp];
    return c && c.part && c.pins[s.toe] ? [c.part, c.pins[s.toe]] : NO_PIN;
  };

  // ---- drill holes (before copper so via pads get their drill)
  const viaDrill = new Map(), key = (x, y) => x.toFixed(3) + ',' + y.toFixed(3);
  for (const l of drills) for (const op of featuresOf(l)) {
    if (op.neg) continue;
    const s = linkOf(l, op), pp = s ? pinOf(s, op.inst) : NO_PIN, part = pp[0], pin = pp[1];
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
  const cuOps = new Map();
  M._odbCu = {};
  copper.forEach((l, i) => {
    const L = i + 1;
    if (l.POLARITY === 'NEGATIVE') { warn(l.NAME + ': negative plane layer is shown as exported but its copper cannot be selected.'); return; }
    const moved = featuresOf(l);
    cuOps.set(l.NAME, moved);
    let m = 0;
    for (const op of moved) if (!op.neg) m++;
    if (!m) return;
    const meta = { ops: new Array(m), cls: new Uint8Array(m), net: new Int32Array(m).fill(-1), nets: [], netMap: new Map(), drill: new Float32Array(m), pads: new Map(), count: 0 };
    let idx = 0;
    for (const op of moved) {
      if (op.neg) continue;
      const s = linkOf(l, op), kind = s && s.kind, pp = s ? pinOf(s, op.inst) : NO_PIN;
      const part = pp[0], pin = pp[1], net = s ? netName(op.inst, s.net) : undefined;
      const cls = kind === 'TOP' ? 'pad' : kind === 'VIA' ? 'via'
        : op.rec === 'P' ? (op.attrs['.pad_usage'] === '1' ? 'via' : 'pad')
        : op.rec === 'S' ? (kind === 'PLN' ? 'pour' : 'copper') : kind === 'PLN' ? 'copper' : 'trace';
      meta.ops[idx] = op;
      const id = cls === 'pad' ? 1 : cls === 'trace' ? 2 : cls === 'via' ? 3 : cls === 'pour' ? 4 : 5;
      meta.cls[idx] = id;
      if (net) {
        let nid = meta.netMap.get(net);
        if (nid === undefined) { nid = meta.nets.length; meta.netMap.set(net, nid); meta.nets.push(net); }
        meta.net[idx] = nid;
      }
      if (cls === 'pad') {
        if (part) meta.pads.set(idx, { part, pin, wx: pin ? pin.x : op.x, wy: pin ? pin.y : op.y });
        meta.drill[idx] = pin ? pin.drill : 0;
      } else if (cls === 'via') meta.drill[idx] = viaDrill.get(key(op.x, op.y)) || 0;
      op.bb = odbCuItemBox(op);
      if (part) part._cuBB = odbGrowBB(part._cuBB, op.bb);
      if (net) { const n = netOf(net); n.bb = odbGrowBB(n.bb, op.bb); }
      M._cuAllBB = odbGrowBB(M._cuAllBB, op.bb);
      meta.count += odbOpItemCount(op);
      idx++;
    }
    M._odbCu[L] = meta;
  });

  // ---- other layers (mask, paste, documentation, rout) and the board outline
  // Default-hidden non-copper layers stay unparsed until shown or needed.
  const lazy = new Map();
  for (const [l, num] of others) {
    if (ODB_LAZY_TYPES.has(String(M.layers[num].type || '').toUpperCase())) {
      lazy.set(num, l);
      M.layers[num].lazy = true;
      continue;
    }
    for (const op of featuresOf(l)) if (!op.neg) for (const it of opItems(op, num)) add(Object.assign(it, { cls: 'line' }));
  }
  if (lazy.size) M._odbLazy = { files, root, insts, layers: lazy, units };
  for (const inst of insts) for (const op0 of parse(inst.step, 'profile')) if (op0.rings) for (const r of odbOpMove(op0, inst.m).rings) add({ t: 'poly', L: 'BOARD', pts: r, w: 0, closed: true, cls: 'board' });

  // ---- part outlines, reference designators and bookkeeping
  for (const part of Object.values(M.parts)) {
    part.bb = unionBB(part.items.map(it => it.bb).concat(part._cuBB ? [part._cuBB] : [])) || unionBB(part.pins.map(p => [p.x, p.y, p.x, p.y]));
    delete part._cuBB;
    if (!part.bb) continue;
    const h = Math.min(1.5, Math.max(0.4, Math.min(part.bb[2] - part.bb[0], part.bb[3] - part.bb[1]) * 0.3));
    part.items.push(add({ t: 'text', L: compLayer[part.mir ? 'B' : 'T'], m: mT((part.bb[0] + part.bb[2]) / 2, (part.bb[1] + part.bb[3]) / 2), h, hj: 'CENTER', vj: 'CENTER', str: part.label || part.ref, cls: 'label', ref: true, part: part.ref }));
  }
  for (const it of M.items) {
    if (it.net) { const n = netOf(it.net); n.bb = unionBB([n.bb, it.bb]); }
    const l = M.layers[it.L]; l.count = (l.count || 0) + 1;
  }
  let cuItems = 0;
  for (const [L, meta] of Object.entries(M._odbCu)) { const l = M.layers[L]; l.count = (l.count || 0) + meta.count; cuItems += meta.count; }
  const board = M.items.filter(it => it.L === 'BOARD');
  M.bb = unionBB((board.length ? board : M.items).map(it => it.bb));
  M.allBB = unionBB(M.items.map(it => it.bb).concat(M._cuAllBB ? [M._cuAllBB] : []));
  delete M._cuAllBB;
  M.odb = buildOdb(files, M, { step, insts, parsed, symbolCache: cache, layerOps: cuOps });
  M.warnings = [...new Set([...warnings, ...M.odb.warnings])];
  // a stable identity for panel/export settings: lazy layers must not change it when shown
  M._keyItems = M.items.length + cuItems;
  return M;
}
