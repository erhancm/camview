'use strict';
// app-odb-build.js — buildOdb(): parsed ODB++ layers into ops for attaching to a PADS layout model.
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
    // buildOdbDesign already has these layers in model units with final
    // bboxes: reuse its array and bbox instead of copying and scanning again.
    if (pre && k === 1 && opts.layerBB && opts.layerBB.has(l.NAME)) {
      let allBB = true;
      for (const op of pre) if (!op.bb) { allBB = false; break; }
      if (allBB) {
        const pb = opts.layerBB.get(l.NAME);
        out.layers[L] = { name: l.NAME, ops: pre, bb: pb ? pb.slice() : null };
        return;
      }
    }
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
