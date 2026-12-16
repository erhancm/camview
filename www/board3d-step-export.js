// STEP export: which layers are modelled, at what heights in the stackup.
//
// board3d.js collects each side's objects as vector primitives and hands them
// here (through `objects` and `vectorize`); step-worker.js then merges the
// primitives and extrudes the solids. This file is the decision half: what is
// selected, what the file has, and where each layer sits.
//
// A side's soldermask is modelled only where the file has a soldermask layer.
// The 3D view invents a coat opened at the pads when the file has none, so the
// board looks finished; the STEP export must not invent one: the coat would
// hide the traces and pours, and the copper is clipped to the coat's openings.
//
// The copper of a side is clipped to the coat's openings (the merge does it),
// so the copper layer is only as thick as the stackup says where the coat
// opens; the coat fills the copper layer's own height so no gap is left. The
// board body is the laminate between the two outer copper layers.
export function stepLayers(o) {
  const { T, hMask, hSilk } = o, pick = o.pick, sides = o.sides, layers = [];
  let skipped = 0;
  const prims = objs => { const v = o.vectorize(objs); skipped += v.skipped || 0; return v.prims; };
  const on = k => pick[k] !== false;
  // the file's own coat on that side, and the option to model it
  const coat = side => on('mask' + (side === 'top' ? 'Top' : 'Bottom')) && !!sides[side].mask;

  // a copper layer the feature choice or the file leaves empty makes no solid,
  // and the body keeps its full thickness where no copper is modelled
  const cu = (side, where) => {
    if (!where || !on(side === 'top' ? 'cuTop' : 'cuBottom')) return null;
    const p = prims(o.objects.copper(side));
    return p.length ? { name: side + ' copper', kind: 'copper', z0: where.z0, t: where.t, color: o.colors.copper, prims: p, side, clipMask: coat(side) } : null;
  };
  const mTop = coat('top'), mBot = coat('bottom');
  const top = cu('top', o.stack.top), bottom = cu('bottom', o.stack.bottom);
  const cuT = top ? top.t : 0, cuB = bottom ? bottom.t : 0;
  if (top) layers.push(top);
  if (on('cuInner')) for (const w of o.stack.inner || []) {
    const p = prims(o.objects.copper(w.L));
    if (p.length) layers.push({ name: `inner copper L${w.L}`, kind: 'copper', z0: w.z0, t: w.t, color: o.colors.copper, prims: p });
  }
  if (bottom) layers.push(bottom);
  // the coat fills the copper layer's height: the copper is only where the coat
  // opens, so no gap is left round it
  if (mTop) layers.push({ name: 'top soldermask', kind: 'mask', z0: T - cuT, t: hMask + cuT, color: o.colors.mask, prims: prims(o.objects.mask('top')), side: 'top' });
  if (mBot) layers.push({ name: 'bottom soldermask', kind: 'mask', z0: -hMask, t: hMask + cuB, color: o.colors.mask, prims: prims(o.objects.mask('bottom')), side: 'bottom' });
  // the print is cut where the coat opens, or at the pads when the file has no
  // coat (the same guess the 3D view makes), so ink never lies on a pad
  const silk = (side, z0) => {
    const p = prims(o.objects.silk(side));
    if (!p.length) return;
    const cut = sides[side].mask || sides[side].copper ? prims(o.objects.mask(side)) : null;
    layers.push({ name: side + ' silkscreen', kind: 'silk', z0, t: hSilk, color: o.colors.silk, prims: p, open: cut });
  };
  if (on('silkTop')) silk('top', T + (mTop ? hMask : 0));
  if (on('silkBottom')) silk('bottom', -(mBot ? hMask : 0) - hSilk);
  return { layers, bodyZ: [cuB, T - cuT], skipped };
}

// The design copper layer a stackup copper layer shows: the top is L1, the
// stackup's bottom is the design's bottom, inner layers keep their order.
// null when the design has no such layer (a stackup with more copper than the
// design has slots for).
export function designLayerFor(stackIndex, stackCopper, designMax) {
  if (stackIndex === 1) return 1;
  if (stackIndex === stackCopper) return designMax > 1 ? designMax : null;
  return stackIndex < designMax ? stackIndex : null;
}

// A stackup's copper layers with their z range (laminate bottom = 0) and the
// design layer each shows. `which`: 'top', 'bottom', or 'inner' (the first
// inner one, or the one that shows design layer `designL`).
export function stackCopperOf(stack, T, designMax, which, designL) {
  const nStack = stack.copper;
  let z = T;
  for (const l of stack.layers) {
    const r = { t: l.t, z0: z - l.t, L: l.kind === 'copper' ? designLayerFor(l.index, nStack, designMax) : null };
    z -= l.t;
    if (l.kind !== 'copper') continue;
    if (which === 'top' && l.index === 1) return r;
    if (which === 'bottom' && l.index === nStack && nStack > 1) return r;
    if (which === 'inner' && l.index > 1 && l.index < nStack && (designL == null || r.L === designL)) return r;
  }
  return null;
}

// The design's inner copper layers a stackup can show, in stack order, and the
// ones it drops: a build with fewer copper layers than the design has no slot
// for them, so they are neither drawn nor exported.
export function innerMap(stack, T, designMax) {
  const layers = [], dropped = [];
  for (let L = 2; L < designMax; L++) {
    const s = stackCopperOf(stack, T, designMax, 'inner', L);
    if (s) layers.push({ L, z0: s.z0, t: s.t }); else dropped.push(L);
  }
  return { layers, dropped };
}
