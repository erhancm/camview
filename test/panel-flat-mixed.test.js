'use strict';
// Mixed-board panels in the 3D view and STEP export (www/panel-flat.js
// flattenMixed): every member design's own geometry is flattened onto its
// copies, layers are folded by role, and the panel outline carries each
// member's cut-outs. Before this, the primary design was drawn on every copy.
const test = require('node:test');
const assert = require('node:assert/strict');
const Panel = require('../www/panel.js');
const G = require('../www/gerber.js');
const PF = require('../www/panel-flat.js');
const D3 = require('../www/board3d-data.js');
const S = require('../www/board3d-step.js');

const A = [
  { name: 'a-F_Cu.gbr', text: '%TF.FileFunction,Copper,L1,Top*%%FSLAX46Y46*%%MOMM*%%ADD10C,1*%D10*X5000000Y5000000D03*X25000000Y15000000D03*M02*' },
  { name: 'a-B_Cu.gbr', text: '%TF.FileFunction,Copper,L2,Bot*%%FSLAX46Y46*%%MOMM*%%ADD10C,1*%D10*X5000000Y5000000D03*M02*' },
  { name: 'a-F_Mask.gbr', text: '%TF.FileFunction,Soldermask,Top*%%FSLAX46Y46*%%MOMM*%%ADD10C,1.1*%D10*X5000000Y5000000D03*M02*' },
  { name: 'a-F_SilkS.gbr', text: '%TF.FileFunction,Legend,Top*%%FSLAX46Y46*%%MOMM*%%ADD10C,0.2*%D10*X2Y2D02*X10Y2D01*M02*' },
  { name: 'a-Edge_Cuts.gbr', text: '%TF.FileFunction,Profile,NP*%%FSLAX46Y46*%%MOMM*%%ADD10C,0.1*%D10*X0Y0D02*X30000000Y0D01*X30000000Y20000000D01*X0Y20000000D01*X0Y0D01*M02*' },
  { name: 'a-PTH.drl', text: 'M48\nMETRIC,TZ\nT1C0.800\n%\nG90\nT1\nX5.0Y5.0\nM30\n' },
];
const B = [
  { name: 'b-F_Cu.gbr', text: '%TF.FileFunction,Copper,L1,Top*%%FSLAX46Y46*%%MOMM*%%ADD10C,0.8*%D10*X4000000Y4000000D03*X16000000Y11000000D03*M02*' },
  { name: 'b-B_Cu.gbr', text: '%TF.FileFunction,Copper,L2,Bot*%%FSLAX46Y46*%%MOMM*%%ADD10C,0.8*%D10*X6000000Y6000000D03*M02*' },
  { name: 'b-Edge_Cuts.gbr', text: '%TF.FileFunction,Profile,NP*%%FSLAX46Y46*%%MOMM*%%ADD10C,0.1*%D10*X0Y0D02*X20000000Y0D01*X20000000Y15000000D01*X0Y15000000D01*X0Y0D01*X5000000Y5000000D02*X10000000Y5000000D01*X10000000Y10000000D01*X5000000Y10000000D01*X5000000Y5000000D01*M02*' },
  { name: 'b-PTH.drl', text: 'M48\nMETRIC,TZ\nT1C0.600\n%\nG90\nT1\nX4.0Y4.0\nM30\n' },
];
// a 4-layer design, for the mixed-stackup fold (one design cannot hold both stacks)
const C4 = [
  { name: 'c-F_Cu.gbr', text: '%TF.FileFunction,Copper,L1,Top*%%FSLAX46Y46*%%MOMM*%%ADD10C,1*%D10*X5000000Y5000000D03*M02*' },
  { name: 'c-In1_Cu.gbr', text: '%TF.FileFunction,Copper,L2,Inr*%%FSLAX46Y46*%%MOMM*%%ADD10C,1*%D10*X6000000Y5000000D03*M02*' },
  { name: 'c-In2_Cu.gbr', text: '%TF.FileFunction,Copper,L3,Inr*%%FSLAX46Y46*%%MOMM*%%ADD10C,1*%D10*X7000000Y5000000D03*M02*' },
  { name: 'c-B_Cu.gbr', text: '%TF.FileFunction,Copper,L4,Bot*%%FSLAX46Y46*%%MOMM*%%ADD10C,1*%D10*X8000000Y5000000D03*M02*' },
  { name: 'c-Edge_Cuts.gbr', text: '%TF.FileFunction,Profile,NP*%%FSLAX46Y46*%%MOMM*%%ADD10C,0.1*%D10*X0Y0D02*X20000000Y0D01*X20000000Y15000000D01*X0Y15000000D01*X0Y0D01*M02*' },
];
function model(entries) {
  const M = G.buildDesign(entries), by = {};
  for (const it of M.items) (by[it.L] || (by[it.L] = [])).push(it);
  M.byLayer = by;
  return M;
}
const outlineOf = M => M.items.filter(it => it.L === 'BOARD').map(it => it.pts);
const outlineB = outlineOf(model(B));
const board = (bb, outline) => ({ bb, outline, fids: [] });
function panel() {
  return Panel.layout({ primary: [0, 0, 30, 20], b: [0, 0, 20, 15] }, {
    profile: 'generic', method: 'vcut', frame: 'frame', gapX: 2, gapY: 2, rail: { t: 3, b: 3, l: 3, r: 3 }, fid: { sides: 'none' },
    members: [{ id: 'm0', design: 'primary', copies: 2, rot: 0 }, { id: 'm1', design: 'b', copies: 1, rot: 90 }],
  }, { primary: board([0, 0, 30, 20], null), b: board([0, 0, 20, 15], outlineB) });
}
const flat = () => {
  const P = panel();
  return { P, F: PF.flattenMixed({ primary: model(A), b: model(B) }, P, { k: 1 }) };
};

test('mixed flatten: each copy carries its own design\'s copper, drills and layers', () => {
  const { P, F } = flat();
  assert.equal(F._mixed, true);
  assert.equal(F.panel.copies, 3);
  assert.equal(P.boards.length, 3);
  // layers folded by role: top/bottom copper stay 1/2; primary's mask and silk follow
  assert.equal(F.maxLayer, 2);
  assert.equal(D3.sideLayers(F, 'top').copper, 1);
  assert.equal(D3.sideLayers(F, 'bottom').copper, 2);
  assert.deepEqual(D3.sideLayers(F, 'top').mask, [101]);
  assert.deepEqual(D3.sideLayers(F, 'top').silk, [102]);
  // primary pads on its two copies, B pads on the rotated copy (x,y -> 82-y, x-3... as placed)
  const pads = (F.byLayer[1] || []).filter(it => it.src && it.t === 'circ').map(it => [Math.round(it.cx * 10) / 10, Math.round(it.cy * 10) / 10, it.copy]);
  assert.deepEqual(pads.sort((p, q) => p[0] - q[0]), [[8, 8, 0], [28, 18, 0], [40, 8, 1], [60, 18, 1], [71, 19, 2], [78, 7, 2]]);
  // bottom copper: primary one pad per copy, B one pad on its copy
  const bot = F.byLayer[2].filter(it => it.src && it.t === 'circ');
  assert.equal(bot.length, 3);
  assert.ok(bot.some(it => it.copy === 2 && Math.abs(it.cx - 76) < 1e-6 && Math.abs(it.cy - 9) < 1e-6));
  // drilled holes: primary 0.8 mm at (8,8),(40,8); B 0.6 mm at (78,7)
  const drills = F.byLayer.DRILL.filter(it => it.src && it.t === 'circ');
  assert.deepEqual(drills.map(it => [Math.round(it.cx * 10) / 10, Math.round(it.cy * 10) / 10, +(it.r * 2).toFixed(1)]).sort((a, b) => a[0] - b[0]),
    [[8, 8, 0.8], [40, 8, 0.8], [78, 7, 0.6]]);
  // the panel outline carries B's own cut-out (not the primary's rectangular board only)
  const loops = F.byLayer.BOARD.filter(it => it.panel);
  assert.equal(loops.length, 2, 'panel edge plus B member cut-out');
  const cut = loops[1].bb;
  assert.ok(Math.abs((cut[0] + cut[2]) / 2 - 74.5) < 1e-6 && Math.abs((cut[1] + cut[3]) / 2 - 10.5) < 1e-6);
});

test('mixed flatten: 3D extract sees every member side and hole; locate maps copies to their design', () => {
  const { F } = flat();
  const e = D3.extract(F);
  assert.equal(e.regions.length, 1);
  assert.equal(e.regions[0].holes.length, 1, 'B cut-out is a hole in the panel sheet');
  assert.deepEqual(e.top.mask, [101]);
  assert.deepEqual(e.bottom.silk, []);
  // three design drills sit inside the panel; the four panel tooling holes are in the rails
  const designHoles = e.holes.filter(h => h.r < 0.5).map(h => [Math.round(h.x1 * 10) / 10, Math.round(h.y1 * 10) / 10]).sort((p, q) => p[0] - q[0]);
  assert.deepEqual(designHoles, [[8, 8], [40, 8], [78, 7]]);
  const at0 = PF.locate(F, [0, 0, 1, 1], 10, 10), at2 = PF.locate(F, [0, 0, 1, 1], 74.5, 10.5);
  assert.equal(at0.i, 0); assert.equal(at0.design, 'primary');
  assert.equal(at2.i, 2); assert.equal(at2.design, 'b');
  assert.ok(Math.abs(at2.x - 7.5) < 1e-6 && Math.abs(at2.y - 7.5) < 1e-6, 'copy 2 taken back to B\'s own frame');
});

test('mixed flatten: a thinner design folds onto the deepest member stack', () => {
  const P = Panel.layout({ primary: [0, 0, 30, 20], c: [0, 0, 20, 15] }, {
    profile: 'generic', method: 'vcut', frame: 'none', fid: { sides: 'none' },
    members: [{ id: 'm0', design: 'primary', copies: 1 }, { id: 'm1', design: 'c', copies: 1 }],
  }, { primary: board([0, 0, 30, 20], null), c: board([0, 0, 20, 15], null) });
  const F = PF.flattenMixed({ primary: model(A), c: model(C4) }, P, { k: 1 });
  assert.equal(F.maxLayer, 4, 'the panel is one 4-layer stack');
  assert.equal(D3.sideLayers(F, 'bottom').copper, 4);
  const n = L => (F.byLayer[L] || []).filter(it => it.src && it.t === 'circ').length;
  assert.deepEqual([n(1), n(2), n(3), n(4)], [3, 1, 1, 2], '2-layer top/bottom land on L1/L4; inner layers hold only the 4-layer design');
});

test('mixed STEP: copper primitives and OCCT readback include both designs', { timeout: 120000 }, async () => {
  const { F } = flat();
  globalThis.window = { Board3DData: D3 };
  const R = require('../www/board3d-raster.js');
  const snap = { model: F, odbMode: 'asc' };
  const prims = R.vectorLayer(snap, 1, R.copperObjects(snap, 1)).prims;
  const circles = prims.filter(p => p.c).map(p => [Math.round(p.c[0] * 10) / 10, Math.round(p.c[1] * 10) / 10]).sort((p, q) => p[0] - q[0]);
  for (const p of [[8, 8], [28, 18], [40, 8], [60, 18], [71, 19], [78, 7]]) assert.ok(circles.some(q => q[0] === p[0] && q[1] === p[1]), 'copper pad at ' + p);
  // the STEP body: panel regions from the mixed flatten, with the drills of both boards
  const e = D3.extract(F);
  const plan = S.stepPlan({
    name: 'mix', thickness: 1.6, plating: 0.025,
    regions: e.regions, holes: e.holes, grooves: F.panel.grooves,
    vcut: { angle: F.panel.angle, web: F.panel.web },
    colors: { board: '#0d5a26', plating: '#f0c46e' },
  });
  let solids = null;
  const oc = await occt();
  const bytes = S.buildStep(oc, plan, () => {}, s => { solids = s; });
  assert.equal(plan.bodies.length, 1);
  assert.ok(new oc.BRepCheck_Analyzer(solids.body, true, false).IsValid(), 'the panel body is a valid solid');
  // the three design holes are all modelled (two in the face, one or more cut)
  const allHoles = plan.bodies[0].holes.concat(plan.cuts).map(h => [Math.round(h.x1 * 10) / 10, Math.round(h.y1 * 10) / 10]);
  for (const p of [[8, 8], [40, 8], [78, 7]]) assert.ok(allHoles.some(q => q[0] === p[0] && q[1] === p[1]), 'STEP hole at ' + p);
  // the cut-out from B is in the body outline: the body's area is less than the full panel
  const v = s => { const p = new oc.GProp_GProps(); oc.BRepGProp.VolumeProperties(s, p, false, false, false); return p.Mass(); };
  const vol = v(solids.body);
  assert.ok(vol > 0 && vol < 85 * 26 * 1.6, 'volume ' + vol);
  oc.FS.writeFile('/mix-back.step', bytes);
  const rd = new oc.STEPControl_Reader();
  assert.equal(rd.ReadFile('/mix-back.step'), oc.IFSelect_ReturnStatus.IFSelect_RetDone);
  rd.TransferRoots(new oc.Message_ProgressRange());
  assert.ok(Math.abs(v(rd.OneShape()) - vol) / vol < 3e-3, 'STEP readback volume matches');
});
let ocMod = null;
async function occt() {
  if (!ocMod) ocMod = await (await import(require('node:path').join(__dirname, '../www/vendor/opencascade/replicad_single.js'))).default();
  return ocMod;
}

test('mixed flatten: a mirrored member copy carries reflected copper and a negative-determinant matrix', () => {
  const P = Panel.layout({ primary: [0, 0, 30, 20], b: [0, 0, 20, 15] }, {
    profile: 'generic', method: 'vcut', frame: 'frame', gapX: 2, gapY: 2, rail: { t: 3, b: 3, l: 3, r: 3 }, fid: { sides: 'none' },
    members: [{ id: 'm0', design: 'primary', copies: 1, rot: 0 }, { id: 'm1', design: 'b', copies: 1, rot: 0, mir: true }],
  }, { primary: board([0, 0, 30, 20], null), b: board([0, 0, 20, 15], outlineB) });
  const F = PF.flattenMixed({ primary: model(A), b: model(B) }, P, { k: 1 });
  const m = F.panel.insts[1];
  assert.ok(m[0] * m[3] - m[1] * m[2] < 0, 'mirrored copy matrix');
  // b sits in x 35..55: its pads (4,4) and (16,11) land at (51,7) and (39,14)
  const pads = (F.byLayer[1] || []).filter(it => it.src && it.t === 'circ' && it.copy === 1).map(it => [it.cx, it.cy]);
  assert.deepEqual(pads, [[51, 7], [39, 14]]);
  // the board outline of the mirrored copy still closes around the same box
  assert.deepEqual(P.boards[1].bb, [35, 3, 55, 18]);
});
