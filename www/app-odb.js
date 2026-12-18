'use strict';
// app-odb.js — buildOdbDesign(): the whole ODB++ job as a standalone design model (layers, nets, parts,
// copper/deferred, lazy layers, board outline). Classic scripts share globals; load order: app-odb-job.js,
// app-odb-copper.js, app-odb-build.js, app-odb-eda.js, app-odb.js.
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
  const add = (it, bb) => { it.bb = bb || bboxOf(it); M.items.push(it); return it; };
  // A layer item whose points and width are the parsed feature's own can use
  // the feature's parsed bbox instead of scanning the points a second time.
  const opBB = (op, it) => (it.pts && it.w === op.w && (it.pts === op.pts || (op.rings && op.rings.length === 1 && op.rings[0] === it.pts))) ? op.bb : null;
  const opItems = odbOpItems;

  // ---- nets, parts and pins (eda/data + components), per copy: names get the copy's tag
  const edas = new Map();
  const edaOf = st => {
    if (!edas.has(st)) { const t = get('steps/' + st + '/eda/data'); edas.set(st, t ? parseOdbEda(t) : null); }
    return edas.get(st);
  };
  if (!insts.some(i => edaOf(i.step))) warn('No eda/data in the ODB++ job: nets, packages and pin links are not available.');
  const netNames = new Map(); // instance -> prefixed net name by eda net index (built once per net)
  const netName = (inst, i) => {
    let a = netNames.get(inst);
    if (a === undefined) netNames.set(inst, a = []);
    let v = a[i];
    if (v === undefined) {
      const e = edaOf(inst.step), n = e && e.nets[i];
      v = a[i] = n && n !== '$NONE$' ? (inst.tag ? inst.tag + n : n) : null;
    }
    return v || undefined;
  };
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
  // Feature links of one layer: its eda/data FID maps and placed components per
  // instance. A layer's features come instance by instance, so the current
  // instance's maps are kept and only its ops do the single FID lookup.
  const layerLinks = new Map();
  const linksOfLayer = l => {
    let s = layerLinks.get(l);
    if (!s) {
      const nm = l.NAME.toLowerCase(), fids = new Map(), compsByInst = new Map();
      for (const inst of insts) { const e = edaOf(inst.step); fids.set(inst, e && e.fids.get(nm) || null); compsByInst.set(inst, comps.get(inst) || null); }
      layerLinks.set(l, s = { fids, compsByInst, inst: undefined, map: null, comp: null });
    }
    return s;
  };
  const linkOf = (links, op) => {
    if (op.inst !== links.inst) { links.inst = op.inst; links.map = links.fids.get(op.inst) || null; links.comp = links.compsByInst.get(op.inst) || null; }
    return links.map ? links.map.get(op.fi) : undefined;
  };
  const NO_PIN = [];
  const pinOf = (s, links) => {
    if (!s || s.kind !== 'TOP') return NO_PIN;
    const c = links.comp && (links.comp[s.side] || [])[s.comp];
    return c && c.part && c.pins[s.toe] ? [c.part, c.pins[s.toe]] : NO_PIN;
  };

  // ---- drill holes (before copper so via pads get their drill)
  // Via drill lookup: rounded x (to 1e-3 mm) and y -> drill size. Common
  // coordinates use one flat numeric key; extreme values keep the nested maps.
  const viaDrill = new Map(), viaDrillWide = new Map();
  const VK = 4294967296, VIA_X = 2097151, VIA_Y = 2147483647;
  const setViaDrill = (x, y, d) => {
    const xq = Math.floor(x * 1000 + 0.5), yq = Math.floor(y * 1000 + 0.5);
    if (xq >= -VIA_X && xq <= VIA_X && yq >= -VIA_Y && yq <= VIA_Y) { viaDrill.set(xq * VK + yq, d); return; }
    let r = viaDrillWide.get(xq);
    if (!r) viaDrillWide.set(xq, r = new Map());
    r.set(yq, d);
  };
  for (const l of drills) {
    const links = linksOfLayer(l);
    for (const op of featuresOf(l)) {
      if (op.neg) continue;
      const s = linkOf(links, op), pp = s ? pinOf(s, links) : NO_PIN, part = pp[0], pin = pp[1];
      const size = op.rec === 'P' ? op.size : op.w;
      const plated = op.attrs['.drill'] !== '1'; // .drill options: plated, non_plated, via
      for (const it of opItems(op, 'DRILL')) {
        it.cls = 'drill'; it.net = s ? netName(op.inst, s.net) : undefined; it.drill = size; it.plated = plated;
        if (part) { it.part = part.ref; it.pin = pin.name; part.items.push(it); pin.drill = size; }
        else if (op.rec === 'P') { it.via = op.sym; setViaDrill(op.x, op.y, size); }
        add(it, opBB(op, it));
      }
    }
  }

  // ---- copper: classified by the eda/data links (pin pad, via, trace, plane), else by feature type
  const cuOps = new Map(), cuBB = new Map();
  M._odbCu = {};
  copper.forEach((l, i) => {
    const L = i + 1;
    if (l.POLARITY === 'NEGATIVE') { warn(l.NAME + ': negative plane layer is shown as exported but its copper cannot be selected.'); return; }
    const moved = featuresOf(l);
    cuOps.set(l.NAME, moved);
    cuBB.set(l.NAME, null);
    const m = moved.length;
    if (!m) return;
    let layerBB = null;
    // Flat per-layer metadata: typed arrays aligned with the op index, `kind`
    // holds the shape branch (1 stroke, 2 round pad, 3 surface), and pad links
    // sit in sorted parallel arrays instead of a Map entry and object per pad.
    const meta = { ops: new Array(m), cls: new Uint8Array(m), net: new Int32Array(m).fill(-1), nets: [], netMap: new Map(), drill: new Float32Array(m), kind: new Uint8Array(m), padIdx: [], padPart: [], padPin: [], padWx: [], padWy: [], count: 0 };
    const opsArr = meta.ops, clsArr = meta.cls, netArr = meta.net, drillArr = meta.drill;
    const kindArr = meta.kind, netMap = meta.netMap, metaNets = meta.nets;
    const padIdx = meta.padIdx, padPart = meta.padPart, padPin = meta.padPin, padWx = meta.padWx, padWy = meta.padWy;
    const links = linksOfLayer(l);
    let count = 0;
    let idx = 0, curInst, curMap = null, curComp = null, curNets = null;
    let lastNet, lastNid = -1, lastNetRec = null, lastNetBB = null;
    let allX0 = Infinity, allY0 = Infinity, allX1 = -Infinity, allY1 = -Infinity;
    for (const op of moved) {
      if (op.neg) {
        let nb = op.bb; if (!nb) op.bb = nb = odbOpBB(op);
        if (!layerBB) layerBB = nb.slice();
        else { if (nb[0] < layerBB[0]) layerBB[0] = nb[0]; if (nb[1] < layerBB[1]) layerBB[1] = nb[1]; if (nb[2] > layerBB[2]) layerBB[2] = nb[2]; if (nb[3] > layerBB[3]) layerBB[3] = nb[3]; }
        continue;
      }
      if (op.inst !== curInst) {
        curInst = op.inst;
        curMap = links.fids.get(curInst) || null;
        curComp = links.compsByInst.get(curInst) || null;
        curNets = netNames.get(curInst);
        if (curNets === undefined) netNames.set(curInst, curNets = []);
      }
      const s = curMap ? curMap.get(op.fi) : undefined;
      let kind, part, pin, net;
      if (s) {
        kind = s.kind;
        if (kind === 'TOP' && curComp) {
          const c = (curComp[s.side] || [])[s.comp];
          if (c && c.part && c.pins[s.toe]) { part = c.part; pin = c.pins[s.toe]; }
        }
        let v = curNets[s.net];
        if (v === undefined) {
          const e = edaOf(curInst.step), n = e && e.nets[s.net];
          v = curNets[s.net] = n && n !== '$NONE$' ? (curInst.tag ? curInst.tag + n : n) : null;
        }
        if (v) net = v;
      }
      const rec = op.rec;
      let id;
      if (kind === 'TOP') id = 1;
      else if (kind === 'VIA') id = 3;
      else if (rec === 'P') id = op.attrs['.pad_usage'] === '1' ? 3 : 1;
      else if (rec === 'S') id = kind === 'PLN' ? 4 : 5;
      else id = kind === 'PLN' ? 5 : 2;
      opsArr[idx] = op;
      clsArr[idx] = id;
      if (id === 1) {
        if (part) {
          padIdx.push(idx); padPart.push(part); padPin.push(pin);
          padWx.push(pin ? pin.x : op.x); padWy.push(pin ? pin.y : op.y);
        }
        drillArr[idx] = pin ? pin.drill : 0;
      } else if (id === 3) {
        const xq = Math.floor(op.x * 1000 + 0.5), yq = Math.floor(op.y * 1000 + 0.5);
        let vd;
        if (xq >= -VIA_X && xq <= VIA_X && yq >= -VIA_Y && yq <= VIA_Y) vd = viaDrill.get(xq * VK + yq);
        else { const vr = viaDrillWide.get(xq); vd = vr ? vr.get(yq) : undefined; }
        drillArr[idx] = vd || 0;
      }
      // Same bbox and item count as odbCuOpBox(), inline: most ops are
      // strokes without rings and already carry their parsed bbox.
      let bb = op.bb, cnt = 1;
      const rings = op.rings;
      let shapeKind;
      if (!rings) { shapeKind = 1; if (!bb) op.bb = bb = odbOpBB(op); }
      else if (rec === 'P' && rings.length === 1 && odbCuRound(op.sym)) {
        shapeKind = 2;
        const rr = op.size / 2;
        op.bb = bb = [op.x - rr, op.y - rr, op.x + rr, op.y + rr];
      } else {
        shapeKind = 3;
        if (!bb) op.bb = bb = odbOpBB(op);
        if (rings.length > 1) {
          let n = 0; const holes = op.holes;
          for (let k = 0; k < rings.length; k++) if (!(holes && holes[k] && n)) n++;
          cnt = n;
        }
      }
      kindArr[idx] = shapeKind;
      count += cnt;
      if (net !== undefined) {
        if (net !== lastNet) {
          let nid = netMap.get(net);
          if (nid === undefined) { nid = metaNets.length; netMap.set(net, nid); metaNets.push(net); }
          lastNet = net; lastNid = nid;
          const recN = netOf(net);
          lastNetRec = recN; lastNetBB = recN.bb;
        }
        netArr[idx] = lastNid;
        const nb = lastNetBB;
        if (!nb) {
          lastNetRec.bb = lastNetBB = bb.slice();
        } else {
          if (bb[0] < nb[0]) nb[0] = bb[0]; if (bb[1] < nb[1]) nb[1] = bb[1];
          if (bb[2] > nb[2]) nb[2] = bb[2]; if (bb[3] > nb[3]) nb[3] = bb[3];
        }
      }
      if (part) {
        const pb = part._cuBB;
        if (!pb) part._cuBB = bb.slice();
        else {
          if (bb[0] < pb[0]) pb[0] = bb[0]; if (bb[1] < pb[1]) pb[1] = bb[1];
          if (bb[2] > pb[2]) pb[2] = bb[2]; if (bb[3] > pb[3]) pb[3] = bb[3];
        }
      }
      if (bb[0] < allX0) allX0 = bb[0]; if (bb[1] < allY0) allY0 = bb[1];
      if (bb[2] > allX1) allX1 = bb[2]; if (bb[3] > allY1) allY1 = bb[3];
      if (!layerBB) layerBB = bb.slice();
      else { if (bb[0] < layerBB[0]) layerBB[0] = bb[0]; if (bb[1] < layerBB[1]) layerBB[1] = bb[1]; if (bb[2] > layerBB[2]) layerBB[2] = bb[2]; if (bb[3] > layerBB[3]) layerBB[3] = bb[3]; }
      idx++;
    }
    cuBB.set(l.NAME, layerBB);
    if (!idx) return;
    meta.count = count;
    if (idx < m) {
      meta.ops.length = idx;
      meta.cls = meta.cls.subarray(0, idx);
      meta.net = meta.net.subarray(0, idx);
      meta.drill = meta.drill.subarray(0, idx);
      meta.kind = meta.kind.subarray(0, idx);
    }
    const ab = M._cuAllBB;
    if (!ab) M._cuAllBB = [allX0, allY0, allX1, allY1];
    else { if (allX0 < ab[0]) ab[0] = allX0; if (allY0 < ab[1]) ab[1] = allY0; if (allX1 > ab[2]) ab[2] = allX1; if (allY1 > ab[3]) ab[3] = allY1; }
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
    for (const op of featuresOf(l)) if (!op.neg) for (const it of opItems(op, num)) { it.cls = 'line'; add(it, opBB(op, it)); }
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
    if (it.net) {
      const n = netOf(it.net), nb = it.bb;
      if (nb) {
        if (!n.bb) n.bb = nb.slice();
        else { if (nb[0] < n.bb[0]) n.bb[0] = nb[0]; if (nb[1] < n.bb[1]) n.bb[1] = nb[1]; if (nb[2] > n.bb[2]) n.bb[2] = nb[2]; if (nb[3] > n.bb[3]) n.bb[3] = nb[3]; }
      }
    }
    const l = M.layers[it.L]; l.count = (l.count || 0) + 1;
  }
  let cuItems = 0;
  for (const [L, meta] of Object.entries(M._odbCu)) { const l = M.layers[L]; l.count = (l.count || 0) + meta.count; cuItems += meta.count; }
  let boardBB = null, hasBoard = false;
  for (const it of M.items) if (it.L === 'BOARD') {
    hasBoard = true;
    const x = it.bb;
    if (!x) continue;
    if (!boardBB) boardBB = x.slice();
    else { if (x[0] < boardBB[0]) boardBB[0] = x[0]; if (x[1] < boardBB[1]) boardBB[1] = x[1]; if (x[2] > boardBB[2]) boardBB[2] = x[2]; if (x[3] > boardBB[3]) boardBB[3] = x[3]; }
  }
  if (!hasBoard) for (const it of M.items) if (it.bb) {
    const x = it.bb;
    if (!boardBB) boardBB = x.slice();
    else { if (x[0] < boardBB[0]) boardBB[0] = x[0]; if (x[1] < boardBB[1]) boardBB[1] = x[1]; if (x[2] > boardBB[2]) boardBB[2] = x[2]; if (x[3] > boardBB[3]) boardBB[3] = x[3]; }
  }
  M.bb = boardBB;
  let allBB = null;
  const growAll = x => {
    if (!x) return;
    if (!allBB) allBB = x.slice();
    else { if (x[0] < allBB[0]) allBB[0] = x[0]; if (x[1] < allBB[1]) allBB[1] = x[1]; if (x[2] > allBB[2]) allBB[2] = x[2]; if (x[3] > allBB[3]) allBB[3] = x[3]; }
  };
  for (const it of M.items) growAll(it.bb);
  growAll(M._cuAllBB);
  M.allBB = allBB;
  delete M._cuAllBB;
  M.odb = buildOdb(files, M, { step, insts, parsed, symbolCache: cache, layerOps: cuOps, layerBB: cuBB });
  M.warnings = [...new Set([...warnings, ...M.odb.warnings])];
  // a stable identity for panel/export settings: lazy layers must not change it when shown
  M._keyItems = M.items.length + cuItems;
  return M;
}
