'use strict';
// Board data for the 3D view (www/board3d-data.js): outline chaining, cutout
// nesting, drill capsules, the surface layers of each side and the hole grid.
const test = require('node:test');
const assert = require('node:assert/strict');
const B = require('../www/board3d-data.js');

const seg = (x1, y1, x2, y2) => ({ t: 'poly', pts: [x1, y1, x2, y2], w: 0.1, closed: false, fill: false });
const rect = (x0, y0, x1, y1, extra = {}) => Object.assign({ t: 'poly', pts: [x0, y0, x1, y0, x1, y1, x0, y1], closed: true, w: 0 }, extra);
const area = r => Math.abs(B.ringArea(r));

test('loose outline segments in any order and direction join into one loop', () => {
  // a 40 x 30 rectangle drawn as four segments, shuffled, two of them reversed
  const items = [seg(40, 0, 40, 30), seg(0, 0, 40, 0), seg(0, 0, 0, 30), seg(40, 30, 0, 30)];
  const loops = B.outlineLoops(items, 1e-3);
  assert.equal(loops.length, 1);
  assert.equal(loops[0].length, 8, 'four corners, no repeated closing point');
  assert.ok(Math.abs(area(loops[0]) - 1200) < 1e-9);
});

test('endpoints a little apart still join; a chain that never closes is dropped', () => {
  const items = [seg(0, 0, 10, 0), seg(10.0004, 0, 10, 10), seg(10, 10, 0, 10.0003), seg(0, 10, 0, 0), seg(50, 50, 60, 50)];
  const loops = B.outlineLoops(items, 1e-3);
  assert.equal(loops.length, 1);
  assert.ok(Math.abs(area(loops[0]) - 100) < 0.01);
});

test('rounded corners that stop short of the edges close in the loose pass only', () => {
  // a 10 x 10 square: four straight edges, and four corner pieces that stop 0.2 short of them, as an Eagle export does
  const g = 0.2;
  const pieces = [
    seg(1, 0, 9, 0), seg(10, 1, 10, 9), seg(9, 10, 1, 10), seg(0, 9, 0, 1),
    seg(9 + g, 0, 10, 1 - g), seg(10, 9 + g, 9 + g, 10), seg(1 - g, 10, 0, 9 + g), seg(0, 1 - g, 1 - g, 0),
  ];
  assert.equal(B.outlineLoops(pieces, 0.001).length, 0, 'the strict pass leaves it open');
  const loops = B.outlineLoops(pieces, 0.001, 0.5);
  assert.equal(loops.length, 1);
  assert.ok(Math.abs(area(loops[0]) - 98) < 1, 'the square less its four corners');
});

test('extract: loops far smaller than the design (mounting holes on the outline layer) become cutouts, not boards', () => {
  const circ = (cx, cy) => ({ t: 'circ', cx, cy, r: 1.5 });
  const model = { units: 1, maxLayer: 1, bb: [0, 0, 80, 60], layers: { 1: { num: 1, copper: true, side: 'top' } },
    byLayer: { BOARD: [seg(0, 0, 80, 0), circ(5, 5), circ(75, 5), circ(5, 55), circ(75, 55)], 1: [{}] } };
  const d = B.extract(model);
  assert.equal(d.outlineFound, false);
  assert.equal(d.regions.length, 1);
  assert.equal(d.regions[0].holes.length, 4);
  for (const h of d.regions[0].holes) assert.ok(B.ringArea(h) < 0, 'cutouts clockwise');
});

test('segments drawn twice, and a chain started mid-path, still make one loop', () => {
  // the square's bottom edge and one corner are drawn twice, and the first piece listed is mid-way along an edge
  const items = [seg(10, 3, 10, 7), seg(0, 0, 10, 0), seg(10, 0, 0, 0), seg(10, 0, 10, 3), seg(10, 3, 10, 0), seg(10, 7, 10, 10), seg(10, 10, 0, 10), seg(0, 10, 0, 0)];
  const loops = B.outlineLoops(items, 1e-3);
  assert.equal(loops.length, 1);
  assert.ok(Math.abs(area(loops[0]) - 100) < 1e-9);
});

test('an outline drawn twice counts once; circles are loops', () => {
  const loops = B.outlineLoops([rect(0, 0, 10, 10), rect(0, 0, 10, 10), { t: 'circ', cx: 5, cy: 5, r: 1 }], 1e-3);
  assert.equal(loops.length, 2);
});

test('nesting: cutouts belong to the board around them, an island inside a cutout is board again', () => {
  const loops = [[0, 0, 100, 0, 100, 100, 0, 100], [10, 10, 40, 10, 40, 40, 10, 40], [20, 20, 30, 20, 30, 30, 20, 30], [60, 60, 70, 60, 70, 70, 60, 70]];
  const regions = B.boardRegions(loops);
  assert.equal(regions.length, 2, 'the board, and the island in the first cutout');
  const big = regions.find(r => area(r.outer) === 10000);
  assert.equal(big.holes.length, 2);
  assert.ok(B.ringArea(big.outer) > 0, 'outer rings counter-clockwise');
  for (const h of big.holes) assert.ok(B.ringArea(h) < 0, 'cutouts clockwise');
  const island = regions.find(r => area(r.outer) === 100);
  assert.equal(island.holes.length, 0);
});

test('drills: hits are zero-length capsules, slots one capsule per stroke, duplicates merged, plating kept', () => {
  const items = [
    { t: 'circ', cx: 1, cy: 2, r: 0.4, plated: true },
    { t: 'circ', cx: 1, cy: 2, r: 0.4, plated: true },
    { t: 'circ', cx: 5, cy: 5, r: 1.6, plated: false },
    { t: 'poly', pts: [0, 0, 3, 0], w: 1, closed: false, fill: false },
    { t: 'poly', pts: [0, 0, 1, 0, 1, 1], closed: true, fill: true, w: 0 },
  ];
  const { holes, skipped } = B.drillHoles(items, 1e-4);
  assert.equal(holes.length, 3);
  assert.deepEqual(holes[0], { x1: 1, y1: 2, x2: 1, y2: 2, r: 0.4, plated: true });
  assert.equal(holes[1].plated, false);
  assert.deepEqual(holes[2], { x1: 0, y1: 0, x2: 3, y2: 0, r: 0.5, plated: true });
  assert.equal(skipped, 1, 'the filled drill polygon is reported, not cut');
});

test('routing strokes along the outline are the edge, not slots; slots inside and round hits stay', () => {
  const ring = [0, 0, 50, 0, 50, 40, 0, 40];
  const holes = [
    { x1: 0, y1: 10, x2: 0, y2: 30, r: 1.2, plated: false },    // route along the left edge
    { x1: 20, y1: 20, x2: 30, y2: 20, r: 0.5, plated: false },  // a milled slot inside the board
    { x1: 50, y1: 20, x2: 50, y2: 20, r: 0.6, plated: true },   // castellated hole on the edge: a hit
    { x1: 0, y1: 5, x2: 10, y2: 5, r: 0.5, plated: false },     // slot starting at the edge and running inward
  ];
  const kept = B.dropEdgeRoutes(holes, [ring], 1e-3);
  assert.deepEqual(kept, holes.slice(1));
});

test('side layers: outer copper, mask and silk of that side; no mask layer means openings from pads', () => {
  const layers = {
    1: { num: 1, copper: true, side: 'top' }, 2: { num: 2, copper: true, side: 'inner' }, 3: { num: 3, copper: true, side: 'bottom' },
    101: { num: 101, type: 'SOLDER_MASK', side: 'top' }, 102: { num: 102, type: 'SILK_SCREEN', side: 'top' },
    103: { num: 103, type: 'SILK_SCREEN', side: 'bottom' }, 104: { num: 104, type: 'SOLDER_MASK', side: 'bottom' },
    BOARD: { num: 'BOARD', pseudo: true },
  };
  const x = [{}];
  const model = { maxLayer: 3, layers, byLayer: { 1: x, 2: x, 3: x, 101: x, 102: x, 103: x } }; // 104 is empty
  assert.deepEqual(B.sideLayers(model, 'top'), { copper: 1, mask: [101], silk: [102], silkFrom: 'layer', maskFromPads: false });
  assert.deepEqual(B.sideLayers(model, 'bottom'), { copper: 3, mask: [], silk: [103], silkFrom: 'layer', maskFromPads: true });
  const single = { maxLayer: 1, layers: { 1: layers[1] }, byLayer: { 1: x } };
  assert.equal(B.sideLayers(single, 'bottom').copper, null, 'a single-sided board has no bottom copper');
});

test('silkscreen without a silkscreen layer: a layer named so, else the parts of that side', () => {
  const x = [{}];
  // an ODB++ export whose only silkscreen is a documentation layer
  const odb = {
    maxLayer: 2, byLayer: { 1: x, 2: x, 101: x, 102: x, 103: x },
    layers: { 1: { num: 1, copper: true, side: 'top' }, 2: { num: 2, copper: true, side: 'bottom' },
      101: { num: 101, name: 'silkscreen_top.doc', type: 'DOCUMENT', side: 'top' },
      102: { num: 102, name: 'assembly_top.doc', type: 'DOCUMENT', side: 'top' },
      103: { num: 103, name: 'silkscreen_assembly_bot.doc', type: 'DOCUMENT', side: 'bottom' } },
  };
  assert.deepEqual(B.sideLayers(odb, 'top').silk, [101]);
  assert.equal(B.sideLayers(odb, 'top').silkFrom, 'named');
  assert.equal(B.sideLayers(odb, 'bottom').silkFrom, null, 'an assembly drawing is not silkscreen');
  // with silkscreen on the top only, a bottom part prints nothing
  odb.items = [{ L: 2, cls: 'outline', part: 'R1' }]; odb.parts = { R1: { mir: true } };
  assert.equal(B.sideLayers(odb, 'bottom').silkFrom, null, 'silkscreen on the other side only: none here');

  // a layout with part outlines on the outer copper and labels on an assembly layer
  const layers = { 1: { num: 1, copper: true, side: 'top' }, 2: { num: 2, copper: true, side: 'inner' }, 3: { num: 3, copper: true, side: 'bottom' },
    0: { num: 0, name: 'Layer 0', type: '' }, 120: { num: 120, name: 'Assembly top', type: 'ASSEMBLY', side: 'top' } };
  const items = [
    { L: 1, cls: 'outline', part: 'U1' }, { L: 0, cls: 'outline', part: 'U1' }, { L: 1, cls: 'label', ref: true, part: 'U1' },
    { L: 1, cls: 'label', ref: false, part: 'U1' },  // a value label: not printed
    { L: 120, cls: 'outline', part: 'U1' },           // assembly outline
    { L: 2, cls: 'outline', part: 'U1' },             // inner copper
    { L: 1, cls: 'pad', part: 'U1' }, { L: 1, cls: 'trace' },
    { L: 3, cls: 'outline', part: 'R1' }, { L: 1, cls: 'outline', part: 'R1' },
  ];
  const pads = { maxLayer: 3, layers, items, parts: { U1: { mir: false }, R1: { mir: true } }, byLayer: { 1: x, 2: x, 3: x } };
  assert.equal(B.sideLayers(pads, 'top').silkFrom, 'parts');
  assert.deepEqual(B.silkPartItems(pads, 'top'), items.slice(0, 3));
  assert.deepEqual(B.silkPartItems(pads, 'bottom'), [items[8]], 'a bottom part prints on the bottom copper side only');
});

test('hole grid: every hole is listed in each cell it touches, and only there', () => {
  const holes = [{ x1: 1, y1: 1, x2: 1, y2: 1, r: 0.3 }, { x1: 9, y1: 9, x2: 9, y2: 9, r: 0.3 }, { x1: 0.5, y1: 5, x2: 9.5, y2: 5, r: 0.5 }];
  const g = B.holeGrid(holes, [0, 0, 10, 10], { maxCells: 4, perCell: 0.1 });
  assert.equal(g.nx, 4);
  const at = (x, y) => { const i = Math.floor(x / g.cw), j = Math.floor(y / g.ch), k = j * g.nx + i; return Array.from(g.index.subarray(g.start[k], g.start[k] + g.count[k])); };
  assert.ok(at(1, 1).includes(0));
  assert.ok(!at(1, 1).includes(1));
  assert.ok(at(9, 9).includes(1));
  for (let x = 0.5; x < 10; x += g.cw) assert.ok(at(x, 5).includes(2), 'the slot is in every cell along it');
  assert.equal(g.overflow, 0);
});

test('hole grid: a dense cluster is split until every hole is cut', () => {
  // 120 holes in 4 mm² (five mouse bites on each of 24 tabs' ends in a panel
  // corner): the average density says one cell, the shader can hold 48.
  const holes = [];
  for (let i = 0; i < 120; i++) holes.push({ x1: 50 + (i % 12) * 0.35, y1: 50 + Math.floor(i / 12) * 0.35, x2: 50 + (i % 12) * 0.35, y2: 50 + Math.floor(i / 12) * 0.35, r: 0.3 });
  const g = B.holeGrid(holes, [0, 0, 100, 100], { maxPerCell: 48 });
  assert.equal(g.overflow, 0, 'no hole is left out');
  const at = (x, y) => { const i = Math.min(g.nx - 1, Math.floor((x - g.x0) / g.cw)), j = Math.min(g.ny - 1, Math.floor((y - g.y0) / g.ch)), k = j * g.nx + i; return Array.from(g.index.subarray(g.start[k], g.start[k] + g.count[k])); };
  const seen = new Set();
  for (const h of holes) for (const i of at(h.x1, h.y1)) seen.add(i);
  assert.equal(seen.size, holes.length, 'each hole sits in the cell under it');
});

test('extract: a Gerber-like model with a loose outline, in mm', () => {
  const items = [seg(0, 0, 20, 0), seg(20, 0, 20, 10), seg(20, 10, 0, 10), seg(0, 10, 0, 0)];
  const model = { units: 1, maxLayer: 2, bb: [0, 0, 20, 10], layers: { 1: { num: 1, copper: true, side: 'top' }, 2: { num: 2, copper: true, side: 'bottom' } },
    byLayer: { BOARD: items, DRILL: [{ t: 'circ', cx: 5, cy: 5, r: 0.5 }], 1: [{}], 2: [{}] } };
  const d = B.extract(model);
  assert.equal(d.outlineFound, true);
  assert.equal(d.regions.length, 1);
  assert.deepEqual(d.bb, [0, 0, 20, 10]);
  assert.equal(d.holes.length, 1);
  assert.equal(d.mmPerUnit, 1);
});

test('extract: a V-cut panel drops its copies\' own edge routes, keeping the sheet under them', () => {
  // a 120 x 80 panel with one 40 x 40 copy at (10, 10); the copy's routed edge
  // strokes are its outline, not cuts in the panel: its V-scores and the panel's
  // own router slots separate boards. A slot inside the copy stays a cut.
  const copyRing = [10, 10, 50, 10, 50, 50, 10, 50];
  const model = { units: 1, maxLayer: 1, bb: [0, 0, 120, 80], layers: { 1: { num: 1, copper: true, side: 'top' } },
    byLayer: { BOARD: [rect(0, 0, 120, 80)], DRILL: [
      { t: 'poly', pts: [10, 20, 10, 40], w: 2.4, closed: false, fill: false, plated: false },
      { t: 'poly', pts: [25, 25, 35, 25], w: 1, closed: false, fill: false, plated: false },
      { t: 'circ', cx: 60, cy: 40, r: 1, plated: false },
    ], 1: [{}] }, panel: { boards: { rings: [copyRing], rects: [] } } };
  const d = B.extract(model);
  assert.equal(d.holes.length, 2, 'the edge route is dropped; the inner slot and drill stay');
  assert.ok(d.holes.some(h => h.x1 === 25 && h.x2 === 35));
  assert.ok(d.holes.some(h => h.x1 === 60 && h.y1 === 40));
});

test('extract: no outline falls back to the design bounds', () => {
  const model = { units: 0, maxLayer: 1, bb: [0, 0, 1000, 500], layers: { 1: { num: 1, copper: true, side: 'top' } }, byLayer: { 1: [{}] } };
  const d = B.extract(model);
  assert.equal(d.outlineFound, false);
  assert.deepEqual(d.regions[0].outer, [0, 0, 1000, 0, 1000, 500, 0, 500]);
  assert.equal(d.mmPerUnit, 0.0254, 'PADS mils');
});

// ---- offPanelMask: the V-cut panel's substrate beyond the boards is not drawn

test('offPanelMask: a solid that fills the panel hides nothing', () => {
  const g = B.offPanelMask({ rings: [[0, 0, 20, 0, 20, 10, 0, 10]], rects: [] }, [0, 0, 20, 10], { step: 0.2 });
  assert.equal(g, null);
});

test('offPanelMask: the substrate outside an inset board is hidden, the board is not', () => {
  // a 15 x 7 board in a 20 x 10 panel: 5 mm of scrap on the right, 3 mm above
  const g = B.offPanelMask({ rings: [[0, 0, 15, 0, 15, 7, 0, 7]], rects: [] }, [0, 0, 20, 10], { step: 0.2, margin: 0.4 });
  assert.ok(g && g.count > 0);
  const at = (x, y) => { const i = Math.floor((x - g.x0) / g.cw), j = Math.floor((y - g.y0) / g.ch); return g.masked[j * g.nx + i]; };
  assert.equal(at(7, 3), 0, 'inside the board: drawn');
  assert.equal(at(18, 3), 1, 'right of it: hidden');
  assert.equal(at(2, 9), 1, 'above it: hidden');
  // the mask is grown by `margin` so its edge is inside the milled void, off the board edge
  assert.equal(at(15.2, 3), 0, 'just outside the board edge: not hidden (the void there)');
  assert.equal(at(16.5, 3), 1, 'clear of the edge: hidden');
});

test('offPanelMask: the rails/frame are panel material and keep their substrate', () => {
  // a 14 x 6 board on a 20 x 10 panel, top and bottom rails 2 mm high
  const solid = { rings: [[3, 2, 17, 2, 17, 8, 3, 8]], rects: [[0, 0, 20, 2], [0, 8, 20, 10]] };
  const g = B.offPanelMask(solid, [0, 0, 20, 10], { step: 0.2, margin: 0.4 });
  assert.ok(g);
  const at = (x, y) => { const i = Math.floor((x - g.x0) / g.cw), j = Math.floor((y - g.y0) / g.ch); return g.masked[j * g.nx + i]; };
  assert.equal(at(10, 1), 0, 'the rail is drawn');
  assert.equal(at(10, 5), 0, 'the board is drawn');
  assert.equal(at(1, 5), 1, 'scrap beside the board is hidden');
});

test('solidRegions: a V-cut panel sheet keeps the panel outline\'s cut-outs as holes', () => {
  // the whole panel is one sheet; the boards' cut-outs come from the panel
  // outline's loops and are the only holes in it
  const regs = B.solidRegions({ rings: [], rects: [[0, 0, 20, 10]] },
    [{ outer: [0, 0, 20, 0, 20, 10, 0, 10], holes: [[2, 2, 4, 2, 4, 4, 2, 4], [12, 2, 14, 2, 14, 4, 12, 4]] }]);
  assert.equal(regs.length, 1);
  assert.ok(Math.abs(B.ringArea(regs[0].outer) - 200) < 1e-9);
  assert.equal(regs[0].holes.length, 2, 'every cut-out inside the sheet is a hole');
  const at = B.regionTest(regs);
  assert.ok(at(10, 5), 'the sheet is material between the copies');
  assert.ok(!at(3, 3), 'a cut-out is not');
});

test('strayMask: a piece the toolpath cuts loose is hidden; one it leaves attached stays', () => {
  const bb = [0, 0, 100, 20];
  const solid = { rings: [], rects: [[0, 0, 100, 20]] };
  const seed = [[0, 0, 30, 0, 30, 20, 0, 20]];
  const slot = y2 => [{ x1: 50, y1: 0, x2: 50, y2, r: 1 }];
  // a slot right across the sheet: the half with no board in it is loose
  const m = B.strayMask(solid, slot(20), seed, bb, { step: 0.2, margin: 0.2 });
  assert.ok(m, 'there is something to hide');
  const at = (x, y) => m.masked[Math.floor((y - m.y0) / m.ch) * m.nx + Math.floor((x - m.x0) / m.cw)];
  assert.equal(at(90, 10), 1, 'the loose half is hidden');
  assert.equal(at(10, 10), 0, 'the panel with the board in it stays');
  // the slot stops 5 mm short: the strip is still attached at that end
  assert.equal(B.strayMask(solid, slot(14), seed, bb, { step: 0.2, margin: 0.2 }), null);
  // a sliver between two slots that reach the same edge: loose, so hidden
  const two = [{ x1: 50, y1: 0, x2: 50, y2: 90, r: 1 }, { x1: 70, y1: 0, x2: 70, y2: 90, r: 1 }];
  const n = B.strayMask(solid, two, seed, bb, { step: 0.2, margin: 0.2 });
  assert.ok(n);
  const at2 = (x, y) => n.masked[Math.floor((y - n.y0) / n.ch) * n.nx + Math.floor((x - n.x0) / n.cw)];
  assert.equal(at2(60, 10), 1, 'the sliver between the slots is hidden');
  assert.equal(at2(20, 10), 0, 'the board side stays');
});

test('strayMask: a seed ring with slanted edges seeds the cells inside it', () => {
  // a triangular board (no edge on a cell boundary) inside a sheet that a slot
  // cuts in two: the half with the triangle stays, the empty half is hidden.
  // The seed is marked row by row from the ring's crossings, so a slanted edge
  // that crosses a row between two cell centres must still find its cells.
  const bb = [0, 0, 60, 40];
  const solid = { rings: [], rects: [[0, 0, 60, 40]] };
  const seed = [[5, 2, 45, 2, 25, 36]];
  const cuts = [{ x1: 50, y1: 0, x2: 50, y2: 40, r: 1 }];
  const m = B.strayMask(solid, cuts, seed, bb, { step: 0.2, margin: 0.2 });
  const at = (x, y) => m.masked[Math.floor((y - m.y0) / m.ch) * m.nx + Math.floor((x - m.x0) / m.cw)];
  assert.ok(m, 'the half without a board is loose');
  assert.equal(at(55, 20), 1, 'the empty half is hidden');
  assert.equal(at(4, 20), 0, 'the half with the triangle in it stays');
  assert.equal(at(20, 30), 0, 'and stays right up to the slot');
});

// ---- solidRegions / ringPieces: a V-cut panel's faces and edge walls follow the PCB

const pieceLen = ps => (ps || []).reduce((a, q) => {
  let L = 0;
  for (let i = 2; i < q.length; i += 2) L += Math.hypot(q[i] - q[i - 2], q[i + 1] - q[i - 1]);
  if (!q.open) L += Math.hypot(q[0] - q[q.length - 2], q[1] - q[q.length - 1]);
  return a + L;
}, 0);

test('solidRegions: copies and rails, counter-clockwise, each with the cut-outs inside it', () => {
  // two butted 10 x 10 copies (the second drawn clockwise), a rail below, a cut-out in the first copy
  const regs = B.solidRegions({ rings: [[0, 0, 10, 0, 10, 10, 0, 10], [10, 10, 20, 10, 20, 0, 10, 0]], rects: [[0, -3, 20, 0]] },
    [{ outer: [-1, -4, 21, -4, 21, 11, -1, 11], holes: [[2, 2, 4, 2, 4, 4, 2, 4]] }]);
  assert.deepEqual(regs.map(r => [B.ringArea(r.outer), r.holes.length]), [[100, 1], [100, 0], [60, 0]]);
  assert.ok(B.ringArea(regs[0].holes[0]) < 0, 'the hole runs clockwise');
});

test('ringPieces: no wall where regions butt; a wall where the edge faces scrap or a slot', () => {
  const regs = B.solidRegions({ rings: [[0, 0, 10, 0, 10, 10, 0, 10], [10, 0, 20, 0, 20, 10, 10, 10]], rects: [[0, -3, 25, 0]] },
    [{ outer: [], holes: [[2, 2, 4, 2, 4, 4, 2, 4]] }]);
  const pcb = B.regionTest(regs);
  // a slot standing on the top edge of the second copy, x 12..18
  const slot = (x, y) => x > 12 && x < 18 && y > 10 && y < 12;
  const cls = (x, y) => (pcb(x, y) ? 0 : slot(x, y) ? 2 : 1);
  const all = { 1: [], 2: [] };
  for (const r of regs) for (const ring of [r.outer, ...r.holes]) { const p = B.ringPieces(ring, cls); for (const c of [1, 2]) if (p[c]) all[c].push(...p[c]); }
  // outside: copies 20 + 2 x 10 sides + top 20 (6 under the slot) + rail 25 + 2 x 3 + the rail's top past the copies (5); the cut-out 8
  assert.ok(Math.abs(pieceLen(all[1]) - (14 + 20 + 25 + 6 + 5 + 8)) < 1e-3, pieceLen(all[1]));
  assert.ok(Math.abs(pieceLen(all[2]) - 6) < 1e-3, pieceLen(all[2]));
  assert.ok(all[1].some(q => !q.open), 'the cut-out is a whole ring');
});

test('strayMask seeds: a rail cut free of the array is still panel, not a sliver', () => {
  const bb = [0, 0, 100, 40];
  const solid = { rings: [], rects: [[0, 0, 100, 40]] };
  // the array on the left, a rail along the top right; a slot separates the rail from the array
  const board = [0, 0, 40, 0, 40, 20, 0, 20];
  const rail = [40, 20, 100, 20, 100, 40, 40, 40];
  const cut = [{ x1: 40, y1: 0, x2: 40, y2: 40, r: 1 }];
  const m = B.strayMask(solid, cut, [board, rail], bb, { step: 0.2, margin: 0.2 });
  assert.ok(m === null, 'both pieces hold a seed: nothing is loose');
});

// ---- the walls of overlapping cuts: a routed slot's capsule chain has no caps inside itself

test('keepRuns: a ring split by which edges stand', () => {
  const ring = [0, 0, 1, 0, 1, 1, 0, 1];
  assert.deepEqual(B.keepRuns(ring, [1, 1, 1, 1]), [ring], 'all edges stand: the ring itself');
  assert.deepEqual(B.keepRuns(ring, [0, 0, 0, 0]), [], 'none stand: nothing');
  // edges 0 and 1 stand (bottom and right): one open chain, 0,0 -> 1,0 -> 1,1
  const p = B.keepRuns(ring, [1, 1, 0, 0]);
  assert.equal(p.length, 1);
  assert.ok(p[0].open);
  assert.deepEqual(p[0].slice(), [0, 0, 1, 0, 1, 1]);
  // edges 2 and 3 stand: the last run does not wrap round onto the first
  const q = B.keepRuns(ring, [0, 0, 1, 1]);
  assert.equal(q.length, 1);
  assert.deepEqual(q[0].slice(), [1, 1, 0, 1, 0, 0]);
  // two separate runs
  assert.equal(B.keepRuns(ring, [1, 0, 1, 0]).length, 2);
});

test('cutInside: a point in another cut, not in the cut itself', () => {
  const cuts = [{ x1: 0, y1: 0, x2: 10, y2: 0, r: 1 }, { x1: 0, y1: 0.5, x2: 0, y2: 0.5, r: 1 }];
  const grid = B.holeGrid(cuts, [-5, -5, 15, 5], { maxPerCell: 8 });
  const inside = B.cutInside(cuts, grid);
  assert.ok(inside(0, 1.2, -1), 'inside the second capsule, clear of the first');
  assert.ok(!inside(0, 1.2, 1), 'self is ignored');
  assert.ok(!inside(20, 0, -1), 'outside every cut');
});

test('3D: a wall stands only where it faces material — hole barrels and router slots alike', () => {
  const fs = require('node:fs'), path = require('node:path');
  const src = fs.readFileSync(path.join(__dirname, '..', 'www', 'board3d.js'), 'utf8');
  assert.match(src, /const holeWalls = holeWallRings\(holes, cutIn, D3\.regionTest\(regions\)\)/);
  assert.match(src, /routeWalls: routeWallLines\(routeCaps, regions, cutIn, holes\.length\)/);
  assert.match(src, /list\.flatMap\(h => board\.holeWalls\.get\(h\) \|\| \[holeRing\(h\)\]\)/);
});

test('3D: the trace workers are spawned before the rasters are painted', () => {
  // a cold worker's load and compile is what the first build paid at the walls:
  // the pool has to be filled while the rasters are still being painted, with
  // one worker per channel job the build will post (a panel's twelve included)
  const fs = require('node:fs'), path = require('node:path');
  const src = fs.readFileSync(path.join(__dirname, '..', 'www', 'board3d.js'), 'utf8');
  const warm = src.indexOf('warmTraceWorkers(traceChannels(snap) + 2)');
  assert.ok(warm > 0, 'build asks for the workers up front');
  assert.ok(warm < src.indexOf('const top = rasterSide(snap'), 'before the top raster');
  assert.ok(warm < src.indexOf('const bottom = rasterSide(snap'), 'before the bottom raster');
  assert.match(src, /function traceOff\(make, W, H, region = null, ready = null\) \{[\s\S]{0,300}tracePool\.pop\(\);[\s\S]{0,200}spawnTraceWorker\(\)/);
  assert.match(src, /function warmTraceWorkers\(n\) \{[\s\S]{0,200}tracePool\.push\(spawnTraceWorker\(\)\)/);
  assert.match(src, /import \{ TRACE_POOL_MAX, panelTraceable, railRects, traceChannels \} from '\.\/board3d-trace-plan\.js\?v=/);
  assert.match(src, /if \(!panelTraceable\(snap\)\) return null;/);
  // the rails pass reads the rail strips only, never the blanked copies beside them:
  // their pixels are read rect by rect, not as one full-canvas getImageData
  assert.match(src, /function railStrips\(canvas, tex, blank\) \{[^}]*rects = railRects\(blank, tex\.W, tex\.H\)/);
  assert.match(src, /TR\.channelStrips\(strips\.pieces, rails, W, H, ch, ch === 1\)/);
  assert.match(src, /TR\.layerStatePieces\(strips\.pieces, W, H\)/);
  assert.match(src, /\{ rects: rails, out: ch === 1 \? 255 : 0, packed: true \}/);
  // no full-canvas readback on the rails pass (the blanked copies stay in the canvas)
  assert.doesNotMatch(src, /if \(cut && cut\.blank\) \{\s*for \(const \[x, y, w, h\] of cut\.blank\)/);
});

test('3D: the side rasters are split into channels in a worker, one post per channel', () => {
  // walking 13 M pixels for three channels blocked the page for ~0.6 s a build;
  // the worker walks them once for all three channels and posts each, keeping
  // traceOff's per-channel readiness for the siblings that trace them
  const fs = require('node:fs'), path = require('node:path');
  const src = fs.readFileSync(path.join(__dirname, '..', 'www', 'board3d.js'), 'utf8');
  const wsrc = fs.readFileSync(path.join(__dirname, '..', 'www', 'board3d-trace-worker.js'), 'utf8');
  assert.match(src, /: await traceRaster\(px, W, H\);/);
  assert.match(src, /w\.postMessage\(\{ raster: true, px: copy, W, H, chs: \[0, 1, 2\] \}, \[copy\.buffer\]\)/);
  assert.match(src, /if \(d && d\.split !== undefined\) \{[\s\S]{0,200}if \(d\.last\)/);
  assert.match(wsrc, /Board3DTrace\.channels\(px, W, H, chs\)/);
  assert.match(wsrc, /vs\.forEach\(\(v, i\) => \{[\s\S]{0,120}self\.postMessage\(\{ split: chs\[i\], last: i === vs\.length - 1, v \}, \[v\.buffer\]\)/);
  assert.doesNotMatch(wsrc, /Board3DTrace\.channel\(px, W, H, c/);
});
