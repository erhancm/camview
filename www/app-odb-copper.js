'use strict';
// app-odb-copper.js — ODB++ copper deferred-item metadata, materialization and lazy hidden layers.
// Classic script; loaded after app-odb-job.js (uses odbOpBB, odbOpMove, parseOdbFeatures).
const ODB_CU_RE = /^r[\d.]+$/;
// Round-pad symbol names repeat across tens of thousands of pads; cache the
// name check instead of running the regex on every op.
const ODB_CU_ROUND = new Map();
function odbCuRound(sym) {
  const key = sym || '';
  let v = ODB_CU_ROUND.get(key);
  if (v === undefined) ODB_CU_ROUND.set(key, v = ODB_CU_RE.test(key));
  return v;
}
// items of one feature: round pads as circles, surfaces as one filled polygon per island (with its holes), lines/arcs stroked
function odbOpItems(op, L) {
  if (op.rings) {
    if (op.rec === 'P' && odbCuRound(op.sym) && op.rings.length === 1) return [{ t: 'circ', L, cx: op.x, cy: op.y, r: op.size / 2, w: 0, fill: true }];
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
// Bounding box (set on op.bb) and item count of one copper op, in one pass:
// a single-ring round pad is one circle, a surface is one polygon per island
// (rings marked as holes belong to the preceding island), a stroked path is one item.
function odbCuOpBox(op) {
  const rings = op.rings;
  if (!rings) { if (!op.bb) op.bb = odbOpBB(op); return 1; }
  if (op.rec === 'P' && rings.length === 1 && odbCuRound(op.sym)) {
    const r = op.size / 2;
    op.bb = [op.x - r, op.y - r, op.x + r, op.y + r];
    return 1;
  }
  if (!op.bb) op.bb = odbOpBB(op);
  if (rings.length === 1) return 1;
  let n = 0; const holes = op.holes;
  for (let k = 0; k < rings.length; k++) if (!(holes && holes[k] && n)) n++;
  return n;
}
// Pad link for one copper op. Builds keep them in sorted parallel arrays
// (index, part, pin, pin x, pin y); hand-built test metadata uses a Map.
function odbCuPadInfo(meta, i) {
  if (meta.pads) return meta.pads.get(i);
  const ids = meta.padIdx;
  if (!ids || !ids.length) return undefined;
  let lo = 0, hi = ids.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1, k = ids[mid];
    if (k === i) return { part: meta.padPart[mid], pin: meta.padPin[mid], wx: meta.padWx[mid], wy: meta.padWy[mid] };
    if (k < i) lo = mid + 1; else hi = mid - 1;
  }
  return undefined;
}
function odbCuFillItem(meta, i, it) {
  const id = meta.cls[i], op = meta.ops[i], net = meta.net[i] >= 0 ? meta.nets[meta.net[i]] : undefined;
  it.cls = ODB_CU_CLS[id]; it.net = net;
  if (id === 1) {
    const info = odbCuPadInfo(meta, i);
    it.shape = op.sym; it.size = op.size; it.wx = info ? info.wx : op.x; it.wy = info ? info.wy : op.y; it.drill = meta.drill[i];
    if (info) { it.part = info.part.ref; it.pin = info.pin.name; }
  } else if (id === 3) { it.via = op.sym; it.size = op.size; it.drill = meta.drill[i]; }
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
// Item registration is inlined per shape so a large job (hundreds of
// thousands of pads/traces) avoids a helper call and repeated pad lookups;
// the printed object type per class matches objType() for copper classes.
function odbMaterializeCopper(model) {
  if (!model || !model._odbCu) return false;
  const cu = model._odbCu, hasType = typeof globalThis.objType === 'function';
  model._odbCu = null;
  const byLayer = model.byLayer, items = model.items;
  let any = false;
  for (const [L, meta] of Object.entries(cu)) {
    const num = +L, layer = model.layers[num], ops = meta.ops, cls = meta.cls;
    const byL = byLayer ? (byLayer[num] || (byLayer[num] = [])) : null;
    const tc = hasType && !meta.tcDone ? (layer.tc || (layer.tc = {})) : null;
    const netIdx = meta.net, nets = meta.nets, pads = meta.pads, drill = meta.drill;
    const padIdx = meta.padIdx, padPart = meta.padPart, padPin = meta.padPin, padWx = meta.padWx, padWy = meta.padWy;
    let padPos = 0;
    let kinds = meta.kind;
    if (!kinds) {
      kinds = new Uint8Array(ops.length);
      for (let i = 0; i < ops.length; i++) {
        const op = ops[i], rings = op.rings;
        kinds[i] = !rings ? 1 : (op.rec === 'P' && rings.length === 1 && odbCuRound(op.sym) ? 2 : 3);
      }
    }
    for (let i = 0; i < ops.length; i++) {
      const cid = cls[i];
      if (!cid) continue;
      const ni = netIdx[i], op = ops[i], net = ni >= 0 ? nets[ni] : undefined, c = ODB_CU_CLS[cid], ob = op.bb;
      const ot = ODB_CU_OT[cid], kind = kinds[i];
      let part, pin, pwx, pwy, hasPad = false;
      if (cid === 1) {
        if (padIdx) {
          if (padPos < padIdx.length && padIdx[padPos] === i) {
            part = padPart[padPos]; pin = padPin[padPos]; pwx = padWx[padPos]; pwy = padWy[padPos];
            padPos++; hasPad = true;
          }
        } else {
          const info = pads && pads.get(i);
          if (info) { part = info.part; pin = info.pin; pwx = info.wx; pwy = info.wy; hasPad = true; }
        }
      }
      let it;
      if (kind === 1) {
        const bb = ob && ob.slice();
        if (cid === 1) {
          const wx = hasPad ? pwx : op.x, wy = hasPad ? pwy : op.y;
          it = { t: 'poly', L: num, pts: op.pts, w: op.w, closed: false, fill: false, cls: c, net, bb, shape: op.sym, size: op.size, wx, wy, drill: drill[i] };
          if (hasPad) { it.part = part.ref; it.pin = pin.name; }
        } else if (cid === 3) {
          it = { t: 'poly', L: num, pts: op.pts, w: op.w, closed: false, fill: false, cls: c, net, bb, via: op.sym, size: op.size, drill: drill[i] };
        } else if (cid === 4) {
          it = { t: 'poly', L: num, pts: op.pts, w: op.w, closed: false, fill: false, cls: c, net, bb, name: net || '' };
        } else {
          it = { t: 'poly', L: num, pts: op.pts, w: op.w, closed: false, fill: false, cls: c, net, bb };
        }
      } else if (kind === 2) {
        const bb = ob && ob.slice(), cx = op.x, cy = op.y, r = op.size / 2;
        if (cid === 1) {
          const wx = hasPad ? pwx : op.x, wy = hasPad ? pwy : op.y;
          it = { t: 'circ', L: num, cx, cy, r, w: 0, fill: true, cls: c, net, bb, shape: op.sym, size: op.size, wx, wy, drill: drill[i] };
          if (hasPad) { it.part = part.ref; it.pin = pin.name; }
        } else if (cid === 3) {
          it = { t: 'circ', L: num, cx, cy, r, w: 0, fill: true, cls: c, net, bb, via: op.sym, size: op.size, drill: drill[i] };
        } else if (cid === 4) {
          it = { t: 'circ', L: num, cx, cy, r, w: 0, fill: true, cls: c, net, bb, name: net || '' };
        } else {
          it = { t: 'circ', L: num, cx, cy, r, w: 0, fill: true, cls: c, net, bb };
        }
      } else {
        const rings = op.rings, opHoles = op.holes, single = rings.length === 1;
        let last = null;
        for (let k = 0; k < rings.length; k++) {
          const ring = rings[k];
          if (opHoles && opHoles[k] && last) { (last.holes || (last.holes = [])).push(ring); continue; }
          it = { t: 'poly', L: num, pts: ring, closed: true, fill: true, w: 0, cls: c, net, bb: single && ob ? ob.slice() : null };
          if (opHoles && opHoles[k]) it.holes = [];
          if (cid === 1) {
            it.shape = op.sym; it.size = op.size; it.wx = hasPad ? pwx : op.x; it.wy = hasPad ? pwy : op.y; it.drill = drill[i];
            if (hasPad) { it.part = part.ref; it.pin = pin.name; }
          } else if (cid === 3) { it.via = op.sym; it.size = op.size; it.drill = drill[i]; }
          else if (cid === 4) it.name = net || '';
          if (!it.bb) it.bb = bboxOf(it);
          if (hasType) { it.ot = ot; if (tc) tc[ot] = (tc[ot] || 0) + 1; }
          items.push(it); if (byL) byL.push(it);
          if (hasPad) { part.items.push(it); pin.items.push(it); }
          last = it;
          any = true;
        }
        continue;
      }
      if (!it.bb) it.bb = bboxOf(it);
      if (hasType) { it.ot = ot; if (tc) tc[ot] = (tc[ot] || 0) + 1; }
      items.push(it); if (byL) byL.push(it);
      if (hasPad) { part.items.push(it); pin.items.push(it); }
      any = true;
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
