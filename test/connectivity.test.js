'use strict';
// Nets worked out from copper connectivity, for Gerber sets without X2 nets.
const test = require('node:test');
const assert = require('node:assert/strict');
const G = require('../www/gerber.js');

function model(items) {
  for (const it of items) it.bb = G.bboxOf(it);
  return {
    layers: { 1: { num: 1, copper: true }, 2: { num: 2, copper: true }, DRILL: { num: 'DRILL', pseudo: true } },
    items, nets: {},
  };
}
const pad = (L, cx, cy, r = 0.5) => ({ t: 'circ', L, cx, cy, r, w: 0, fill: true, cls: 'pad' });
const trace = (L, ...pts) => ({ t: 'poly', L, pts, w: 0.2, closed: false, fill: false, cls: 'trace' });
const rect = (L, x0, y0, x1, y1, neg) => ({ t: 'poly', L, pts: [x0, y0, x1, y0, x1, y1, x0, y1], w: 0, closed: true, fill: true, cls: 'copper', neg });
const hole = (cx, cy, plated = true) => ({ t: 'circ', L: 'DRILL', cx, cy, r: 0.3, w: 0, fill: true, cls: 'drill', drill: 0.6, plated });

test('traces join pads; plated holes join layers; unplated ones do not', () => {
  const a = pad(1, 0, 0), b = pad(1, 10, 0), t = trace(1, 0, 0, 5, 5, 10, 0);
  const via = pad(2, 10, 0), bt = trace(2, 10, 0, 10, 10), c = pad(2, 10, 10);
  const lone = pad(1, 20, 20), npth = hole(20, 20, false), lone2 = pad(2, 20, 20);
  const M = model([a, b, t, via, bt, c, lone, lone2, hole(10, 0), npth]);
  G.deriveNets(M);
  assert.ok(a.net);
  for (const it of [b, t, via, bt, c]) assert.equal(it.net, a.net);
  assert.notEqual(lone.net, a.net);
  assert.notEqual(lone.net, lone2.net, 'a non-plated hole joins nothing');
  assert.equal(npth.net, undefined);
  assert.equal(a.net, 'Net 1', 'the largest net comes first');
  assert.equal(M.derivedNets, 3);
  assert.deepEqual(M.nets['Net 1'].bb.map(v => +v.toFixed(2)), [-0.5, -0.5, 10.5, 10.5]);
});

test('derived nets share one empty pin set and never alias an item bounding box', () => {
  const a = pad(1, 0, 0), b = pad(1, 0.5, 0);
  const M = model([a, b]);
  const a0 = a.bb.slice(), b0 = b.bb.slice();
  G.deriveNets(M);
  assert.equal(a.net, b.net);
  const n = M.nets[a.net];
  assert.deepEqual(n.bb, [-0.5, -0.5, 1, 0.5], 'the net box covers both pads');
  assert.deepEqual(a.bb, a0, 'widening the net must not rewrite the first item box');
  assert.deepEqual(b.bb, b0);
  assert.ok(n.pins instanceof Set);
  assert.equal(n.pins.size, 0);
});

test('clear polarity cuts copper apart; a gap wider than a scanline separates', () => {
  // a pour split down the middle by a clear strip, a pad on each half
  const pour = rect(1, 0, 0, 10, 10), cut = rect(1, 4.9, -1, 5.1, 11, true);
  const left = pad(1, 2, 5), right = pad(1, 8, 5);
  // two traces 0.1 mm apart (well above the 20 µm scanline) stay separate
  const t1 = trace(1, 20, 0, 30, 0), t2 = trace(1, 20, 0.3, 30, 0.3);
  const M = model([pour, cut, left, right, t1, t2]);
  G.deriveNets(M);
  assert.equal(cut.net, undefined, 'clear objects carry no net');
  assert.ok(left.net && right.net);
  assert.notEqual(left.net, right.net);
  // the pour is split: no single net, one island per half, each with its mask
  assert.equal(pour.net, undefined);
  assert.deepEqual(pour.islands.map(i => i.net).sort(), [left.net, right.net].sort());
  const isl = n => pour.islands.find(i => i.net === n);
  assert.ok(isl(left.net).bb[2] < 4.95 && isl(right.net).bb[0] > 5.05, 'masks stay on their side of the 0.2 mm cut');
  assert.ok(isl(left.net).bb[0] <= 0 && isl(right.net).bb[2] >= 10, 'masks cover their half');
  assert.notEqual(t1.net, t2.net);
});

test('a Gerber set with X2 nets keeps them', () => {
  const g = ['%FSLAX46Y46*%', '%MOMM*%', '%TF.FileFunction,Copper,L1,Top*%', '%ADD10C,0.2*%',
    '%TO.N,GND*%', 'D10*', 'X0Y0D02*', 'X10000000Y0D01*', '%TD*%', 'M02*'].join('\n');
  const M = G.buildDesign([{ name: 'top.gbr', text: g }]);
  assert.deepEqual(Object.keys(M.nets), ['GND']);
  assert.equal(M.derivedNets, undefined);
});

test('a tall comb pour fills across its rows: teeth join at the spine, gaps and holes stay open', () => {
  // 10 teeth on a base bar, 12 mm tall (about 600 scanlines), so the fill scan
  // takes its row-sweep path instead of the small-shape path.
  const pts = [0, 0, 20, 0, 20, 1];
  for (let k = 9; k >= 0; k--) { const a = 1 + 2 * k, b = a + 0.8; pts.push(b, 1, b, 12, a, 12, a, 1); }
  pts.push(0, 1);
  const comb = { t: 'poly', L: 1, pts, w: 0, closed: true, fill: true, cls: 'copper', holes: [] };
  // a clear square in the middle of tooth 5 near its top cuts the prong off
  const cut = rect(1, 10.8, 9, 12, 10, true);
  const top = pad(1, 11.4, 11, 0.1), root = pad(1, 11.4, 5, 0.1), t0 = pad(1, 1.4, 11, 0.1), t9 = pad(1, 19.4, 11, 0.1);
  const gap = pad(1, 10.4, 5, 0.1);
  const M = model([comb, cut, top, root, t0, t9, gap]);
  G.deriveNets(M);
  assert.equal(t0.net, root.net, 'separate teeth join through the base bar');
  assert.equal(t9.net, root.net);
  assert.notEqual(gap.net, root.net, 'the gap between teeth is not copper');
  assert.notEqual(top.net, root.net, 'the clear cut splits the tooth top');
});

test('thermal macro: exposure-off parts cut the plane relief, spokes keep the pad on the plane', () => {
  // a dark plane, a clear-flashed thermal (outer on, inner and cross off), then the pad
  const g = ['%FSLAX46Y46*%', '%MOMM*%', '%TF.FileFunction,Copper,L2,Inr*%',
    '%AMTH*1,1,2.0,0,0*1,0,1.2,0,0*21,0,0.3,2.2,0,0,0*21,0,2.2,0.3,0,0,0*%', '%ADD10TH*%', '%ADD11C,1.0*%', '%ADD12C,0.8*%',
    'G36*', 'X-5000000Y-5000000D02*', 'X5000000Y-5000000D01*', 'X5000000Y5000000D01*', 'X-5000000Y5000000D01*', 'X-5000000Y-5000000D01*', 'G37*',
    '%LPC*%', 'D10*', 'X0Y0D03*', '%LPD*%', 'D11*', 'X0Y0D03*',
    // a second pad inside a plain clearance: not on the plane
    '%LPC*%', 'D11*', 'X3000000Y0D03*', '%LPD*%', 'D12*', 'X3000000Y0D03*', 'M02*'].join('\n');
  const M = G.buildDesign([{ name: 'in1.gbr', text: g }]);
  assert.deepEqual(M.warnings, []);
  const plane = M.items.find(it => it.cls === 'copper'), pad = (x, r) => M.items.find(it => it.t === 'circ' && !it.neg && it.cx === x && Math.abs(it.r - r) < 1e-9);
  const onPlane = pad(0, 0.5), isolated = pad(3, 0.4);
  assert.equal(onPlane.net, plane.net, 'the spokes connect the pad to the plane');
  assert.notEqual(isolated.net, plane.net);
});

test('thermal primitive 7 has gaps and no exposure parameter', () => {
  const g = ['%FSLAX46Y46*%', '%MOMM*%', '%TF.FileFunction,Copper,L1,Top*%', '%AMT7*7,1,0,2.0,1.0,0.4,0*%', '%ADD10T7*%', 'D10*', 'X0Y0D03*', 'M02*'].join('\n');
  const M = G.buildDesign([{ name: 'top.gbr', text: g }]);
  const q = M.items.filter(it => it.cls === 'pad');
  assert.equal(q.length, 4, 'four ring pieces');
  const bb = G.unionBB(q.map(it => it.bb)).map(v => +v.toFixed(3));
  // centred on (1, 0), outer diameter 2; the extremes lie at the 0.4 gaps: sqrt(1 - 0.2^2) = 0.98
  assert.deepEqual(bb, [0.02, -0.98, 1.98, 0.98]);
  assert.equal(new Set(q.map(it => it.net)).size, 4, 'the gaps separate the pieces');
});

test('a build can defer connectivity; deriveNets fills the same model later', () => {
  const copper = (x1, y1, x2, y2) => [
    '%FSLAX46Y46*%', '%MOMM*%', '%ADD10C,0.5*%', 'D10*',
    'X0Y0D03*', `X${x1}Y${y1}D03*`, `X${x2}Y${y2}D03*`, 'M02*',
  ].join('\n') + '\n';
  const entries = [{ name: 'board-F_Cu.gbr', text: copper(2000000, 0, 4000000, 0) }];
  const direct = G.buildDesign(entries);
  assert.equal(direct.connectivityPending, undefined, 'the default build still derives the nets');
  assert.ok(direct.derivedNets > 0);

  const deferred = G.buildDesign(entries, { connectivity: false });
  assert.equal(deferred.connectivityPending, true, 'a deferred build marks the model pending');
  assert.equal(Object.keys(deferred.nets).length, 0, 'and leaves the net list empty');
  assert.equal(deferred.items.some(it => it.net), false, 'no item has a net yet');
  G.deriveNets(deferred);
  assert.equal(deferred.derivedNets, direct.derivedNets);
  assert.deepEqual(
    deferred.items.map(it => it.net),
    direct.items.map(it => it.net),
    'the deferred model ends up with the same net assignment',
  );
});

test('buildDesign reports progress per layer file and a final complete call', () => {
  const file = (name, body) => ({ name, text: '%FSLAX46Y46*%\n%MOMM*%\n%ADD10C,0.5*%\nD10*\n' + body + '\nM02*\n' });
  const entries = [
    file('board-F_Cu.gbr', 'X0Y0D03*'),
    file('board-B_Cu.gbr', 'X1000000Y0D03*'),
    file('board-Edge_Cuts.gbr', 'X0Y0D02*X2000000Y0D02*'),
  ];
  const calls = [];
  G.buildDesign(entries, { onProgress: (done, total, name) => calls.push({ done, total, name }) });
  assert.deepEqual(calls.map(c => [c.done, c.total]), [[0, 3], [1, 3], [2, 3], [3, 3]]);
  assert.equal(calls[0].name, 'board-F_Cu.gbr');
  assert.equal(calls[2].name, 'board-Edge_Cuts.gbr');
});

test('a kept nets delta, applied to a fresh build of the same items, gives the same nets (split pours too)', () => {
  const build = () => model([
    rect(1, 0, 0, 10, 4), rect(1, 4.9, -1, 5.1, 5, true),
    pad(1, 2, 2), pad(1, 8, 2), trace(2, 2, 2, 2, 8), hole(2, 2), hole(8, 2),
  ]);
  const solved = build();
  G.deriveNets(solved);
  // a structured clone stands in for IndexedDB / postMessage
  const delta = structuredClone(G.netsDelta(solved));
  const fresh = build();
  fresh.connectivityPending = true;
  G.applyNetsDelta(fresh, delta);
  assert.equal(fresh.connectivityPending, false);
  assert.equal(fresh.derivedNets, solved.derivedNets);
  assert.deepEqual(fresh.items.map(it => it.net), solved.items.map(it => it.net));
  assert.deepEqual(Object.keys(fresh.nets).sort(), Object.keys(solved.nets).sort());
  for (const [n, net] of Object.entries(solved.nets)) assert.deepEqual(fresh.nets[n].bb, net.bb);
  for (const net of Object.values(fresh.nets)) {
    assert.equal(net.pins.size, 0, 'an applied derived net has an empty pin set');
  }
  const applied = Object.values(fresh.nets);
  assert.ok(applied.length > 1 && applied.every(n => n.pins === applied[0].pins), 'the applied derived nets share one empty pin set');
  const isl = m => m.items[0].islands.map(i => [i.net, i.bb, Array.from(i.rects)]);
  assert.ok(solved.items[0].islands && solved.items[0].islands.length === 2, 'the pour is split');
  assert.deepEqual(isl(fresh), isl(solved));
});

test('nets delta carries non-sequential net names and drops unknown ones', () => {
  const M = model([pad(1, 0, 0), pad(1, 5, 0)]);
  M.nets = {
    GND: { name: 'GND', pins: new Set(['U1.1']), bb: [0, 0, 1, 1], derived: true },
    VCC: { name: 'VCC', pins: new Set(), bb: [4, 0, 5, 1], derived: true },
  };
  M.items[0].net = 'GND';
  M.items[1].net = 'Net 999';
  const d = G.netsDelta(M);
  assert.deepEqual(d.names, ['GND', 'VCC']);
  assert.deepEqual(Array.from(d.idx), [0], 'a name not in the net list is left out of the delta');
  const fresh = model([pad(1, 0, 0), pad(1, 5, 0)]);
  G.applyNetsDelta(fresh, d);
  assert.equal(fresh.items[0].net, 'GND');
  assert.equal(fresh.items[1].net, undefined);
  assert.deepEqual(fresh.nets.GND.bb, [0, 0, 1, 1]);
});

test('nets delta packs sequential names and bboxes compactly, and legacy deltas still apply', () => {
  const mk = () => model([pad(1, 0, 0), pad(1, 5, 0), pad(1, 20, 20)]);
  const solved = mk();
  G.deriveNets(solved);
  const names = Object.keys(solved.nets);
  const d = G.netsDelta(solved);
  assert.equal(d.v, 2);
  assert.equal(d.seq, names.length, 'sequential names are counted, not stored');
  assert.equal(d.names, undefined);
  assert.ok(d.bb instanceof Float64Array && d.bb.length === names.length * 4, 'one flat bbox buffer');
  const clone = structuredClone(d);
  assert.ok(clone.bb instanceof Float64Array, 'a structured clone keeps the typed buffer');
  const fresh = mk();
  fresh.connectivityPending = true;
  G.applyNetsDelta(fresh, clone);
  assert.equal(fresh.connectivityPending, false);
  assert.deepEqual(Object.keys(fresh.nets), names);
  for (const n of names) assert.deepEqual(fresh.nets[n].bb, solved.nets[n].bb);
  assert.deepEqual(fresh.items.map(it => it.net), solved.items.map(it => it.net));

  // A v1 delta (explicit name strings and per-net bbox arrays) is still read.
  const legacy = {
    names, netBB: names.map(n => solved.nets[n].bb),
    idx: d.idx, ids: d.ids, split: [], derivedNets: solved.derivedNets,
  };
  const old = mk();
  old.connectivityPending = true;
  G.applyNetsDelta(old, structuredClone(legacy));
  assert.deepEqual(Object.keys(old.nets), names);
  for (const n of names) assert.deepEqual(old.nets[n].bb, solved.nets[n].bb);
  assert.deepEqual(old.items.map(it => it.net), solved.items.map(it => it.net));
});

test('paint order across polarity batches: dark after a clear fills it back; hatched strokes join as one plane', () => {
  // a pour cut in two by a clear strip, then a dark bridge drawn over the strip
  const pour = rect(1, 0, 0, 10, 10), cut = rect(1, 4.9, -1, 5.1, 11, true), bridge = trace(1, 4, 5, 6, 5);
  const left = pad(1, 2, 2), right = pad(1, 8, 2);
  // the same, with no bridge: stays two
  const pour2 = rect(1, 20, 0, 30, 10), cut2 = rect(1, 24.9, -1, 25.1, 11, true);
  const left2 = pad(1, 22, 2), right2 = pad(1, 28, 2);
  // a plane hatched from side-by-side 10 µm vertical strokes at 9 µm pitch,
  // pads at either end; a second hatch with a gap in the middle stays two
  const hatch = (x0, x1, y0, y1, skip) => {
    const out = [];
    for (let x = x0; x <= x1 + 1e-9; x += 0.009) if (!skip || Math.abs(x - (x0 + x1) / 2) > 0.1) out.push({ t: 'poly', L: 2, pts: [x, y0, x, y1], w: 0.01, closed: false, fill: false, cls: 'copper' });
    return out;
  };
  const h1 = hatch(0, 3, 0, 2), ha = pad(2, 0.2, 1), hb = pad(2, 2.8, 1);
  const h2 = hatch(10, 13, 0, 2, true), hc = pad(2, 10.2, 1), hd = pad(2, 12.8, 1);
  const M = model([pour, cut, bridge, left, right, pour2, cut2, left2, right2, ...h1, ha, hb, ...h2, hc, hd]);
  G.deriveNets(M);
  assert.equal(left.net, right.net, 'the bridge drawn after the clear joins the halves');
  assert.notEqual(left2.net, right2.net);
  assert.equal(ha.net, hb.net, 'hatched strokes make one plane');
  assert.notEqual(hc.net, hd.net, 'a gap in the hatch separates');
});

test('hatch strokes swept together paint what they paint one by one, either way and either polarity', () => {
  // a V of 10 µm vertical strokes at a 9 µm step, ends moving every stroke, a
  // notch splitting the top into two prongs; a clear hatch cuts the pour on layer 1
  const stroke = (L, x, y0, y1, neg) => ({ t: 'poly', L, pts: [x, y0, x, y1], w: 0.01, closed: false, fill: false, cls: 'copper', neg });
  const build = order => {
    const v = [], cut = [];
    for (let k = 0; k <= 300; k++) {
      const x = k * 0.009, top = 3 - Math.abs(k - 150) * 0.013;
      v.push(stroke(2, x, 0.2 + Math.abs(k - 150) * 0.004, Math.abs(k - 150) < 20 ? 1.5 : top));
      cut.push(stroke(1, 20 + x * 0.5, -1 + (k % 7) * 0.003, 11, true));
    }
    const ord = a => order === 'rev' ? a.reverse() : order === 'split' ? a.filter((_, i) => i % 2 === 0).concat(a.filter((_, i) => i % 2)) : a;
    const pads = [pad(2, 0.4, 1.2, 0.1), pad(2, 2.3, 1.2, 0.1), pad(2, 1.1, 2.3, 0.1), pad(2, 1.6, 2.3, 0.1), pad(1, 18, 5), pad(1, 23, 5)];
    const M = model([rect(1, 15, 0, 25, 10), ...ord(cut), ...ord(v), ...pads]);
    const res = G.deriveNets(M);
    return { runs: res.runs, nets: pads.map(p => p.net) };
  };
  const fwd = build('fwd');
  assert.equal(fwd.nets[0], fwd.nets[2], 'the prongs join through the base');
  assert.equal(fwd.nets[0], fwd.nets[3]);
  assert.notEqual(fwd.nets[4], fwd.nets[5], 'the clear hatch cuts the pour');
  assert.deepEqual(build('rev'), fwd);
  assert.deepEqual(build('split'), fwd, 'painted one by one (no stroke touches the last)');
  // strokes that only just touch (step = width, as P-CAD hatches) sweep into one plane
  const touch = [];
  for (let k = 0; k <= 300; k++) touch.push(stroke(2, k * 0.01, 0, 1 + (k % 5) * 0.002));
  const ends = [pad(2, 0.2, 0.5, 0.1), pad(2, 2.8, 0.5, 0.1)];
  G.deriveNets(model([...touch, ...ends]));
  assert.ok(ends[0].net && ends[0].net === ends[1].net);
});
