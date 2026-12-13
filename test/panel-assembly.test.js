'use strict';
// Assembly XY (P8): part placements from each reader in one rotation
// convention (degrees counter-clockwise seen from the top, the footprint's
// board angle as KiCad's position file gives it), and the panel's
// pick-and-place rows written by both exporters.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const G = require('../www/gerber.js');
const PADS = require('../www/pads.js');
const Panel = require('../www/panel.js');
const PE = require('../www/panel-export.js');

// An X3 component layer pair as KiCad writes it: the ComponentMain flash
// carries the placement, other objects of the refdes are its outline and pins.
const x3 = (side, parts) => `%TF.FileFunction,Component,L${side === 'Top' ? 1 : 2},${side}*%
%TF.FilePolarity,Positive*%
%FSLAX46Y46*%
%MOMM*%
%LPD*%
%TA.AperFunction,ComponentMain*%
%ADD10C,0.300000*%
%TD*%
%TA.AperFunction,ComponentOutline,Courtyard*%
%ADD11C,0.100000*%
%TD*%
D10*
${parts.map(([ref, x, y, rot]) => `%TO.C,${ref}*%
%TO.CFtp,R_0603*%
%TO.CVal,10k*%
%TO.CRot,${rot}*%
X${x * 1e6}Y${y * 1e6}D03*`).join('\n')}
D11*
%TO.C,${parts[0][0]}*%
X${(parts[0][1] - 1) * 1e6}Y${parts[0][2] * 1e6}D02*
X${(parts[0][1] + 1) * 1e6}Y${parts[0][2] * 1e6}D01*
%TD*%
M02*
`;
const outline = `%TF.FileFunction,Profile,NP*%
%FSLAX46Y46*%
%MOMM*%
%ADD10C,0.100000*%
D10*
X0Y0D02*
X40000000Y0D01*
X40000000Y30000000D01*
X0Y30000000D01*
X0Y0D01*
M02*
`;

test('Gerber X3 component layers become parts with the common rotation', () => {
  const M = G.buildDesign([
    { name: 'b-pnp_top.gbr', text: x3('Top', [['R1', 10, 5, 90], ['R2', 20, 5, 0]]) },
    { name: 'b-pnp_bottom.gbr', text: x3('Bot', [['R3', 30, 25, -90], ['R4', 35, 25, 180]]) },
    { name: 'b-Edge_Cuts.gbr', text: outline },
  ], { connectivity: false });
  const P = M.parts;
  assert.deepEqual(Object.keys(P).sort(), ['R1', 'R2', 'R3', 'R4']);
  assert.deepEqual([P.R1.x, P.R1.y, P.R1.rot, P.R1.mir], [10, 5, 90, false]);
  // X3 measures bottom parts mirrored about the Y axis, KiCad about the X axis: 180° apart
  // (KiCad's own video demo: position file 90 ↔ X3 −90, 0 ↔ 180 for every bottom part)
  assert.equal(P.R3.rot, 90); assert.equal(P.R3.mir, true);
  assert.equal(P.R4.rot, 0);
  assert.equal(P.R1.decal, 'R_0603'); assert.equal(P.R1.attrs.Value, '10k');
  // the layer's other objects of R1 are its items
  assert.equal(P.R1.items.length, 2);
  assert.ok(P.R1.items.every(it => it.part === 'R1'));
});

test('PADS part rotation puts every decal terminal where the board has the pin', () => {
  // the fixture with a mirrored part at an odd angle as well
  const text = fs.readFileSync(path.join(__dirname, 'fixtures', 'synthetic-pads.asc'), 'latin1').replace(/^U1 SMD 500 1000 0\.000 U M/m, 'U1 SMD 500 1000 37.000 U M');
  const R = PADS.parseLayout(text), M = PADS.buildModel(R);
  let n = 0;
  for (const p of Object.values(M.parts)) {
    const dec = R.decals[p.decal], a = p.rot * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    dec.terms.forEach((tm, i) => {
      const lx = tm.x, ly = p.mir ? -tm.y : tm.y; // the common convention: mirror about the X axis, then turn
      const pin = p.pins[i];
      assert.ok(Math.hypot(p.x + c * lx - s * ly - pin.x, p.y + s * lx + c * ly - pin.y) < 1e-9, p.ref + '.' + tm.pin);
      n++;
    });
  }
  assert.ok(n >= 6, 'terminals checked: ' + n);
  assert.ok(Object.values(M.parts).some(p => p.mir && p.ori === 37 && p.rot === 143));
});

test('assembly XY: one row per part per copy, turned with the copy, plus the panel fiducials', () => {
  const P = Panel.layout([0, 0, 40, 30], { profile: 'generic', method: 'vcut', rows: 2, cols: 1, rot: 90, altRot: true, frame: 'tb', fid: { sides: 'both' } });
  const parts = [{ ref: 'R10', value: '1k', pkg: 'R_0603', x: 10, y: 5, rot: 0, side: 'top' }, { ref: 'C2', value: '1u "x"', pkg: 'C_0402', x: 30, y: 25, rot: 350, side: 'bottom' }];
  const A = PE.assemblyXY(P, parts);
  assert.equal(A.rows.filter(r => r.board).length, 4);
  for (const r of A.rows.filter(r => r.board)) {
    const b = P.boards[r.board - 1], p = parts.find(q => q.ref === r.src);
    const [x, y] = [b.m[0] * p.x + b.m[2] * p.y + b.m[4], b.m[1] * p.x + b.m[3] * p.y + b.m[5]];
    assert.ok(Math.abs(r.x - x) < 1e-9 && Math.abs(r.y - y) < 1e-9);
    assert.equal(r.rot, (p.rot + b.rot) % 360);
    assert.equal(r.ref, p.ref + '_' + r.board);
    assert.equal(r.side, p.side);
    // inside the copy's box on the panel
    assert.ok(x >= b.bb[0] && x <= b.bb[2] && y >= b.bb[1] && y <= b.bb[3]);
  }
  assert.deepEqual(P.boards.map(b => b.rot), [90, 270]);
  assert.deepEqual(A.rows.filter(r => r.board).map(r => r.ref), ['C2_1', 'R10_1', 'C2_2', 'R10_2']);
  assert.equal(A.rows.find(r => r.ref === 'C2_1').rot, 80);
  const fids = A.rows.filter(r => r.src === 'panel');
  assert.equal(fids.length, P.marks.fids.length);
  assert.ok(fids.length >= 6 && fids.some(r => r.side === 'bottom') && fids.every(r => /^FID_P\d$/.test(r.ref)));
  const lines = A.csv.trim().split('\n');
  assert.equal(lines[0], 'Ref,Val,Package,PosX,PosY,Rot,Side,Board,SourceRef');
  assert.equal(lines.length, 1 + A.rows.length);
  assert.ok(lines.some(l => l.startsWith('"C2_1","1u ""x""","C_0402",') && l.endsWith(',80.000000,bottom,1,"C2"')));
});

test('both exporters write the assembly XY with the parts, and only then', () => {
  const P = Panel.layout([0, 0, 40, 30], { profile: 'jlcpcb', method: 'vcut', rows: 1, cols: 2 });
  const parts = [{ ref: 'R1', value: '1k', pkg: 'R_0603', x: 10, y: 5, rot: 90, side: 'top' }];
  const entries = [{ name: 'b-Edge_Cuts.gbr', text: outline }, { name: 'b-F_Cu.gbr', text: '%TF.FileFunction,Copper,L1,Top*%\n%FSLAX46Y46*%\n%MOMM*%\n%ADD10C,0.5*%\nD10*\nX10000000Y5000000D03*\nM02*\n' }];
  const g = PE.exportGerber(entries, P, { name: 'b', source: 'b', parts });
  const xy = g.files.find(f => /-panel-xy\.csv$/.test(f.name));
  assert.ok(xy, 'Gerber zip has the CSV');
  assert.equal(xy.data.trim().split('\n').filter(l => /^"R1_/.test(l)).length, 2);
  assert.match(g.files.find(f => /README\.txt$/.test(f.name)).data, /Assembly XY \(pick and place\) is in b-panel-xy\.csv/);
  assert.deepEqual(g.report.assembly, { parts: 1, copies: 2, fids: P.marks.fids.length, file: 'b-panel-xy.csv' });
  assert.ok(!PE.exportGerber(entries, P, { name: 'b', source: 'b' }).files.some(f => /xy\.csv$/.test(f.name)));
  const job = new Map([['job/matrix/matrix', 'STEP {\n    COL=1\n    NAME=PCB\n}\n\nLAYER {\n    ROW=1\n    CONTEXT=BOARD\n    TYPE=SIGNAL\n    NAME=TOP\n    POLARITY=POSITIVE\n}\n'],
    ['job/misc/info', 'UNITS=MM\n'], ['job/steps/pcb/stephdr', 'UNITS=MM\nX_DATUM=0\nY_DATUM=0\n'],
    ['job/steps/pcb/profile', 'U MM\nS P 0\nOB 0 0 I\nOS 40 0\nOS 40 30\nOS 0 30\nOS 0 0\nOE\nSE\n'], ['job/steps/pcb/layers/top/features', 'U MM\n$0 r500\nP 10 5 0 P 0 0\n']]);
  const o = PE.exportOdb(job, P, { name: 'b', source: 'b', parts });
  const oxy = o.files.find(f => /user\/b-panel-xy\.csv$/.test(f.name));
  assert.ok(oxy, 'ODB++ job has the CSV in its user folder');
  assert.equal(oxy.data, PE.assemblyXY(P, parts).csv);
  assert.match(o.files.find(f => /user\/README\.txt$/.test(f.name)).data, /Assembly XY \(pick and place\) is in user\/b-panel-xy\.csv/);
});

test('exportGerber leaves out the panel parts switched off per file; outline and drills move to files of their own', () => {
  const P = Panel.layout([0, 0, 40, 30], { profile: 'jlcpcb', method: 'vcut', rows: 1, cols: 2 });
  assert.ok(P.marks.fids.some(f => f.side === 'top') && P.marks.tools.length, 'the panel has fiducials and tooling holes');
  const cu = '%TF.FileFunction,Copper,L1,Top*%\n%FSLAX46Y46*%\n%MOMM*%\n%ADD10C,0.5*%\nD10*\nX10000000Y5000000D03*\nM02*\n';
  const mask = '%TF.FileFunction,Soldermask,Top*%\n%FSLAX46Y46*%\n%MOMM*%\n%ADD10C,0.6*%\nD10*\nX10000000Y5000000D03*\nM02*\n';
  const npth = 'M48\nMETRIC\nT1C1.0\n%\nT1\nX5.0Y5.0\nM30\n';
  const set = off => [
    { name: 'b-Edge_Cuts.gbr', text: outline, panel: off.e }, { name: 'b-F_Cu.gbr', text: cu, panel: off.c },
    { name: 'b-F_Mask.gbr', text: mask, panel: off.m }, { name: 'b-NPTH.drl', text: npth, role: { kind: 'drill', plated: false }, panel: off.d },
  ];
  const file = (x, re) => (x.files.find(f => re.test(f.name)) || {}).data || '';
  const on = PE.exportGerber(set({}), P, { name: 'b', source: 'b' });
  assert.match(file(on, /F_Cu\.gbr$/), /FiducialPad,Panel/);
  assert.match(file(on, /F_Cu\.gbr$/), /Profile/);
  assert.ok(!on.files.some(f => /-Profile\.gbr$|b-NPTH-2\.drl$/.test(f.name)));
  const off = PE.exportGerber(set({ c: { fid: false, outline: false }, m: { fid: false }, e: { outline: false }, d: { drill: false } }), P, { name: 'b', source: 'b' });
  assert.doesNotMatch(file(off, /F_Cu\.gbr$/), /FiducialPad|Profile/);
  assert.doesNotMatch(file(off, /F_Mask\.gbr$/), /FiducialPad/);
  assert.match(file(off, /F_Mask\.gbr$/), /Profile/, 'the mask keeps its panel edge');
  // the outline file holds only the board outlines; the panel edge is in a profile file of its own
  assert.doesNotMatch(file(off, /Edge_Cuts\.gbr$/), /AperFunction,Profile/);
  assert.match(file(off, /-Profile\.gbr$/), /Panel edge/);
  // the drill file holds only the board's holes; the tooling holes are in a drill file of their own
  const own = off.files.filter(f => /\.drl$/.test(f.name));
  assert.equal(own.length, 2);
  assert.equal((file(off, /b-NPTH\.drl$/).match(/^X/gm) || []).length, 2, 'two copies of the board hole');
  assert.match(file(off, /README\.txt$/), /except b-F_Cu\.gbr/);
  // the copper pad and the mask opening are separate files: one goes without the other
  const padOnly = PE.exportGerber(set({ m: { fid: false } }), P, { name: 'b', source: 'b' });
  assert.match(file(padOnly, /F_Cu\.gbr$/), /FiducialPad,Panel/);
  assert.doesNotMatch(file(padOnly, /F_Mask\.gbr$/), /FiducialPad/);
  const openOnly = PE.exportGerber(set({ c: { fid: false } }), P, { name: 'b', source: 'b' });
  assert.doesNotMatch(file(openOnly, /F_Cu\.gbr$/), /FiducialPad/);
  assert.match(file(openOnly, /F_Mask\.gbr$/), /FiducialPad,Panel/);
});

test('inner copper takes the panel fiducial pads only when switched on (Gerber and ODB++)', () => {
  const P = Panel.layout([0, 0, 40, 30], { profile: 'jlcpcb', method: 'vcut', rows: 1, cols: 2 });
  const cu = (fn, x) => '%TF.FileFunction,Copper,' + fn + '*%\n%FSLAX46Y46*%\n%MOMM*%\n%ADD10C,0.5*%\nD10*\nX' + x + 'Y5000000D03*\nM02*\n';
  const set = inner => [{ name: 'b-Edge_Cuts.gbr', text: outline }, { name: 'b-F_Cu.gbr', text: cu('L1,Top', 10000000) },
    { name: 'b-In1_Cu.gbr', text: cu('L2,Inr', 11000000), panel: inner }, { name: 'b-B_Cu.gbr', text: cu('L3,Bot', 12000000) }];
  const file = (x, re) => (x.files.find(f => re.test(f.name)) || {}).data || '';
  const flashes = t => (t.split('FiducialPad,Panel')[1] || '').split(/%TA|M02/)[0].split('D03').length - 1;
  assert.doesNotMatch(file(PE.exportGerber(set(undefined), P, { name: 'b', source: 'b' }), /In1_Cu\.gbr$/), /FiducialPad/);
  const g = PE.exportGerber(set({ fid: true }), P, { name: 'b', source: 'b' });
  const uniq = new Set(P.marks.fids.map(f => f.x.toFixed(3) + ',' + f.y.toFixed(3))).size;
  assert.match(file(g, /In1_Cu\.gbr$/), /FiducialPad,Panel/);
  assert.equal(flashes(file(g, /In1_Cu\.gbr$/)), uniq, 'every fiducial position once');
  const L = (row, name) => 'LAYER {\n    ROW=' + row + '\n    CONTEXT=BOARD\n    TYPE=SIGNAL\n    NAME=' + name + '\n    POLARITY=POSITIVE\n}\n';
  const job = () => new Map([['job/matrix/matrix', 'STEP {\n    COL=1\n    NAME=PCB\n}\n\n' + L(1, 'TOP') + L(2, 'IN1') + L(3, 'BOT')],
    ['job/misc/info', 'UNITS=MM\n'], ['job/steps/pcb/stephdr', 'UNITS=MM\nX_DATUM=0\nY_DATUM=0\n'],
    ['job/steps/pcb/profile', 'U MM\nS P 0\nOB 0 0 I\nOS 40 0\nOS 40 30\nOS 0 30\nOS 0 0\nOE\nSE\n'], ['job/steps/pcb/layers/top/features', 'U MM\n$0 r500\nP 10 5 0 P 0 0\n']]);
  const inner = x => (x.files.find(f => /steps\/panel\/layers\/in1\/features$/.test(f.name)) || {}).data || '';
  assert.doesNotMatch(inner(PE.exportOdb(job(), P, { name: 'b', source: 'b' })), /^P /m);
  const o = PE.exportOdb(job(), P, { name: 'b', source: 'b', panel: { in1: { fid: true } } });
  assert.equal((inner(o).match(/^P /gm) || []).length, uniq);
});

test('copper balancing: thieving goes on the copper files, its openings on the mask, and each file can switch it off', () => {
  const cu = side => '%TF.FileFunction,Copper,' + (side === 'top' ? 'L1,Top' : 'L2,Bot') + '*%\n%FSLAX46Y46*%\n%MOMM*%\n%ADD10C,0.5*%\nD10*\nX10000000Y5000000D03*\nM02*\n';
  const mask = '%TF.FileFunction,Soldermask,Top*%\n%FSLAX46Y46*%\n%MOMM*%\n%ADD10C,0.6*%\nD10*\nX10000000Y5000000D03*\nM02*\n';
  const entries = (panel) => [
    { name: 'b-Edge_Cuts.gbr', text: outline }, { name: 'b-F_Cu.gbr', text: cu('top'), panel },
    { name: 'b-B_Cu.gbr', text: cu('bottom'), panel }, { name: 'b-F_Mask.gbr', text: mask, panel },
  ];
  const file = (x, re) => (x.files.find(f => re.test(f.name)) || {}).data || '';
  const P = (patch) => Panel.layout([0, 0, 40, 30], { profile: 'jlcpcb', method: 'vcut', rows: 1, cols: 2, balance: Object.assign({ on: true, zones: [{ where: 'rails', pattern: 'dot', size: 1, pitchX: 3, pitchY: 3 }] }, patch) });
  const live = P({}), B = live.balance;
  assert.ok(B.counts.top > 0 && B.counts.bottom > 0);
  const g = PE.exportGerber(entries(undefined), live, { name: 'b', source: 'b' });
  const flashes = (t, fn) => (t.split(fn)[1] || '').split(/%TA|M02/)[0].split('D03').length - 1;
  assert.equal(flashes(file(g, /F_Cu\.gbr$/), 'AperFunction,ComponentPad'), B.counts.top, 'every top dot, once');
  assert.equal(flashes(file(g, /B_Cu\.gbr$/), 'AperFunction,ComponentPad'), B.counts.bottom, 'every bottom dot, once');
  assert.doesNotMatch(file(g, /F_Mask\.gbr$/), /ComponentPad/, 'the mask is not opened unless asked');
  assert.match(file(g, /README\.txt$/), /Copper balance: \d+ thieving features? added/);
  // the mask openings are a panel layer of their own
  const m = PE.exportGerber(entries(undefined), P({ zones: [{ where: 'rails', pattern: 'dot', size: 1, pitchX: 3, pitchY: 3, mask: true }] }), { name: 'b', source: 'b' });
  assert.equal(flashes(file(m, /F_Mask\.gbr$/), 'AperFunction,ComponentPad'), live.balance.counts.top);
  assert.match(file(m, /F_Mask\.gbr$/), /ADD\d+C,1\.1\*%/, 'the opening is 0.1 mm wider than the copper');
  // switched off for one file only
  const off = PE.exportGerber(entries({ balance: false }), live, { name: 'b', source: 'b' });
  for (const n of [/F_Cu\.gbr$/, /B_Cu\.gbr$/]) assert.doesNotMatch(file(off, n), /ComponentPad/);
  // square thieving is a filled region, not a flash
  const q = PE.exportGerber(entries(undefined), P({ zones: [{ where: 'rails', pattern: 'square', size: 1, pitchX: 3, pitchY: 3 }] }), { name: 'b', source: 'b' });
  assert.match(file(q, /F_Cu\.gbr$/), /G36\*/);
});

test('copper balancing in ODB++: the panel step copper gets the features, the mask its openings', () => {
  const L = (row, name, type) => 'LAYER {\n    ROW=' + row + '\n    CONTEXT=BOARD\n    TYPE=' + type + '\n    NAME=' + name + '\n    POLARITY=POSITIVE\n}\n';
  const job = () => new Map([['job/matrix/matrix', 'STEP {\n    COL=1\n    NAME=PCB\n}\n\n' + L(0, 'TSM', 'SOLDER_MASK') + L(1, 'TOP', 'SIGNAL') + L(2, 'BOT', 'SIGNAL')],
    ['job/misc/info', 'UNITS=MM\n'], ['job/steps/pcb/stephdr', 'UNITS=MM\nX_DATUM=0\nY_DATUM=0\n'],
    ['job/steps/pcb/profile', 'U MM\nS P 0\nOB 0 0 I\nOS 40 0\nOS 40 30\nOS 0 30\nOS 0 0\nOE\nSE\n'],
    ['job/steps/pcb/layers/top/features', 'U MM\n$0 r500\nP 10 5 0 P 0 0\n'],
    ['job/steps/pcb/layers/bot/features', 'U MM\n$0 r500\nP 10 5 0 P 0 0\n'],
    ['job/steps/pcb/layers/tsm/features', 'U MM\n$0 r600\nP 10 5 0 P 0 0\n']]);
  const P = Panel.layout([0, 0, 40, 30], { profile: 'jlcpcb', method: 'vcut', rows: 1, cols: 2, balance: { on: true, zones: [{ where: 'rails', pattern: 'square', size: 1, pitchX: 3, pitchY: 3, mask: true, sides: 'top' }] } });
  const txt = (x, n) => { const f = x.files.find(q => q.name.includes(n)); return typeof f.data === 'string' ? f.data : new TextDecoder().decode(f.data); };
  const o = PE.exportOdb(job(), P, { name: 'b', source: 'b' });
  assert.ok(P.balance.counts.top > 0);
  assert.equal((txt(o, 'steps/panel/layers/top/features').match(/^S /gm) || []).length, P.balance.counts.top, 'one filled square each');
  assert.equal((txt(o, 'steps/panel/layers/tsm/features').match(/^S /gm) || []).length, P.balance.counts.top, 'the same openings on the mask');
  const off = PE.exportOdb(job(), P, { name: 'b', source: 'b', panel: { top: { balance: false }, tsm: { bmask: false } } });
  assert.equal((txt(off, 'steps/panel/layers/top/features').match(/^S /gm) || []).length, 0);
  assert.equal((txt(off, 'steps/panel/layers/tsm/features').match(/^S /gm) || []).length, 0);
});
