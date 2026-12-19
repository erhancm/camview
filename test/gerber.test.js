'use strict';
// Unit tests for the Gerber/Excellon parser: node --test test/*.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const G = require('../www/gerber.js');

const MM = 25.4;
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

test('detects Gerber, Excellon and job files by content', () => {
  const g = '%FSLAX46Y46*%\n%MOMM*%\n%ADD10C,1*%\nD10*\nX0Y0D03*\nM02*';
  assert.equal(G.fileKind('x.gbr', g), 'gerber');
  const d = 'M48\nINCH,TZ\nT1C0.02\n%\nT1\nX0Y0\nM30\n';
  assert.equal(G.fileKind('x.drl', d), 'excellon');
  assert.equal(G.fileKind('x.gbrjob', '{"FilesAttributes":[]}'), 'job');
  assert.equal(G.fileKind('x.asc', '*PADS-PCB*\n'), 'other');
});

test('parses X2 file attributes and a flash', () => {
  const text = [
    '%TF.FileFunction,Copper,L1,Top,Signal*%',
    '%TF.FilePolarity,Positive*%',
    '%FSLAX46Y46*%',
    '%MOMM*%',
    '%ADD10C,1.000000*%',
    'D10*',
    'X1000000Y2000000D03*',
    'M02*',
  ].join('\n');
  const g = G.parseGerber(text, 'x.gbr');
  assert.equal(g.attrs.FileFunction, 'Copper,L1,Top,Signal');
  assert.equal(g.items.length, 1);
  assert.equal(g.items[0].t, 'circ');
  near(g.items[0].cx, 1);
  near(g.items[0].cy, 2);
  near(g.items[0].r, 0.5);
});

test('applies Gerber zero suppression and I/J arc scaling', () => {
  const text = [
    '%FSLAX24Y24*%',
    '%MOIN*%',
    '%ADD10C,0.0100*%',
    'G75*',
    'D10*',
    'X0Y0D02*',
    'G03X0Y10000I0J5000D01*',
    'M02*',
  ].join('\n');
  const g = G.parseGerber(text, 'arc.gbr');
  assert.equal(g.items.length, 1);
  const it = g.items[0];
  assert.equal(it.t, 'poly');
  assert.ok(it.pts.length / 2 > 10);
  // start (0,0), end (0,1in), centre (0,0.5in): a half-circle of radius 0.5in
  near((it.bb[2] - it.bb[0]) / MM, 0.5, 0.02);
  near(it.bb[3] / MM, 1.0, 0.01);
});

test('renders a region that mixes lines and arcs', () => {
  const text = [
    '%MOIN*%',
    '%FSLAX23Y23*%',
    '%ADD10C,0.050*%',
    'G36*',
    'G01X0Y0D02*',
    'X00200Y0D01*',
    'G75*',
    'G03X00200Y00200I0J00100D01*',
    'X0Y00200D01*',
    'G37*',
    'M02*',
  ].join('\n');
  const g = G.parseGerber(text, 'region.gbr');
  assert.equal(g.items.length, 1);
  assert.equal(g.items[0].fill, true);
  assert.ok(g.items[0].pts.length / 2 > 20);
  // the arc bulges the right side to 0.3in; the comment in the fixture says so
  near(g.items[0].bb[2] / MM, 0.3, 1e-3);
  near(g.items[0].bb[3] / MM, 0.2, 1e-3);
});

test('marks LPC objects as negative polarity', () => {
  const text = [
    '%FSLAX46Y46*%',
    '%MOMM*%',
    '%ADD10C,20.0*%',
    '%ADD11C,5.0*%',
    '%LPD*%',
    'D10*',
    'X0Y0D03*',
    '%LPC*%',
    'D11*',
    'X0Y0D03*',
    'M02*',
  ].join('\n');
  const g = G.parseGerber(text, 'polarity.gbr');
  assert.equal(g.items.length, 2);
  assert.ok(!g.items[0].neg);
  assert.equal(g.items[1].neg, true);
});

test('inverts an IPNEG image against a dark background', () => {
  const text = [
    '%MOIN*%',
    '%FSLAX23Y23*%',
    '%IPNEG*%',
    '%ADD10C,0.050*%',
    'X-1000Y0D02*',
    'D10*',
    'X1000Y0D01*',
    'X0Y-1000D02*',
    'X0Y1000D01*',
    'M02*',
  ].join('\n');
  const g = G.parseGerber(text, 'polarity.gbr');
  assert.equal(g.items.length, 3);
  const bg = g.items[0];
  assert.ok(!bg.neg);
  assert.equal(bg.fill, true);
  // crosses span +/-1in with a 0.05in stroke, so the inverted background matches that box
  near(bg.bb[0] / MM, -1.025, 1e-6);
  near(bg.bb[2] / MM, 1.025, 1e-6);
  assert.equal(g.items[1].neg, true);
  assert.equal(g.items[2].neg, true);
  assert.ok(!g.warnings.some(w => /IPNEG/.test(w)));
});

test('expands a standard octagon aperture macro', () => {
  const text = [
    '%MOIN*%',
    '%FSLAX24Y24*%',
    '%AMOC8*',
    '5,1,8,0,0,1.08239X$1,22.5*',
    '%',
    '%ADD12OC8,0.0610*%',
    'D12*',
    'X0Y0D03*',
    'M02*',
  ].join('\n');
  const g = G.parseGerber(text, 'macro.gbr');
  assert.equal(g.items.length, 1);
  assert.equal(g.items[0].pts.length, 16);
  const w = (g.items[0].bb[2] - g.items[0].bb[0]) / MM;
  // OC8 is an octagon with the parameter as across-flats size
  near(w, 0.0610, 0.002);
});

test('does not execute expressions; evaluates only arithmetic and $n', () => {
  near(G.evalExpr('$1+$1', { 1: 0.05 }), 0.1);
  near(G.evalExpr('1.08239X$1', { 1: 0.061 }), 1.08239 * 0.061);
  assert.equal(G.evalExpr('process.exit(1)', {}), 0);
});

test('parses Excellon inch drill hits with zero suppression', () => {
  const text = [
    '%',
    'M48',
    'M72',
    ';FILE_FORMAT=2:4',
    'INCH,TZ',
    'T01C0.0240',
    '%',
    'T01',
    'X16910Y10810',
    'X15010Y12410',
    'M30',
  ].join('\n');
  const d = G.parseExcellon(text, 'x.drd');
  assert.equal(d.items.length, 2);
  near(d.items[0].cx / MM, 1.691, 1e-6);
  near(d.items[0].cy / MM, 1.081, 1e-6);
  near(d.items[0].drill, 0.024 * MM, 1e-6);
});

test('Excellon parser drops drill hits with non-finite or zero-diameter tools', () => {
  const text = [
    'M48',
    'METRIC,TZ',
    'T1C0',
    '%',
    'T1',
    'X1Y2',
    'M30',
  ].join('\n');
  const d = G.parseExcellon(text, 'bad.drl');
  assert.equal(d.items.length, 0);
  assert.ok(Array.isArray(d.warnings));
});

test('Excellon parser drops routed slots with non-finite or zero-diameter tools', () => {
  const text = [
    'M48',
    'METRIC,TZ',
    'T1C0',
    '%',
    'T1',
    'M15',
    'X1Y1',
    'X2Y2',
    'M16',
    'M30',
  ].join('\n');
  const d = G.parseExcellon(text, 'route.drl');
  assert.equal(d.items.length, 0);
  assert.ok(Array.isArray(d.warnings));
});

test('parses an Excellon G85 slot', () => {
  const text = [
    'M48',
    'INCH',
    'T4C0.050',
    'G05',
    'T4',
    'X2.0872Y0.6494G85X2.1463Y0.6494',
    'M30',
  ].join('\n');
  const d = G.parseExcellon(text, 'slot.exc');
  assert.equal(d.items.length, 1);
  assert.equal(d.items[0].t, 'poly');
  near(d.items[0].w, 0.05 * MM, 1e-6);
  near(d.items[0].pts[0] / MM, 2.0872, 1e-6);
  near(d.items[0].pts[2] / MM, 2.1463, 1e-6);
});

test('Excellon route G02/G03 arcs sample around the I/J centre', () => {
  const head = ['M48', 'METRIC,TZ', 'T1C0.100', '%', 'T1'];
  const run = lines => G.parseExcellon([...head, ...lines, 'M30'].join('\n'), 'arc.exc');
  const ptsOf = d => { assert.equal(d.items.length, 1); assert.equal(d.items[0].t, 'poly'); return d.items[0].pts; };

  // CW quarter: (1,1) -> (1.5,1.5) about (1.5,1), bulging up-left.
  const cw = ptsOf(run(['G00X1.0Y1.0', 'M15', 'G02X1.5Y1.5I0.5J0.0', 'M16']));
  assert.ok(cw.length > 10, 'arc is sampled, not a chord');
  near(cw[0], 1, 1e-9); near(cw[1], 1, 1e-9);
  near(cw[cw.length - 2], 1.5, 1e-9); near(cw[cw.length - 1], 1.5, 1e-9);
  for (let k = 0; k < cw.length; k += 2) near(Math.hypot(cw[k] - 1.5, cw[k + 1] - 1), 0.5, 1e-9);
  let maxY = -Infinity; for (let k = 1; k < cw.length; k += 2) maxY = Math.max(maxY, cw[k]);
  near(maxY, 1.5, 1e-6);

  // CCW half: (2,1) -> (2,2) about (2,1.5), passing through (2.5,1.5).
  const ccw = ptsOf(run(['G00X2.0Y1.0', 'M15', 'G03X2.0Y2.0I0.0J0.5', 'M16']));
  let maxX = -Infinity; for (let k = 0; k < ccw.length; k += 2) maxX = Math.max(maxX, ccw[k]);
  near(maxX, 2.5, 1e-6);
  for (let k = 0; k < ccw.length; k += 2) near(Math.hypot(ccw[k] - 2, ccw[k + 1] - 1.5), 0.5, 1e-9);

  // Full circle: the start point is repeated as the endpoint.
  const full = ptsOf(run(['G00X3.0Y1.5', 'M15', 'G02X3.0Y1.5I0.5J0.0', 'M16']));
  assert.ok(full.length >= 140, 'a full circle gets the whole 72-segment loop');
  let minY = Infinity, hiY = -Infinity; for (let k = 1; k < full.length; k += 2) { minY = Math.min(minY, full[k]); hiY = Math.max(hiY, full[k]); }
  near(minY, 1.0, 1e-6); near(hiY, 2.0, 1e-6);
  near(full[full.length - 2], 3, 1e-6); near(full[full.length - 1], 1.5, 1e-6);

  // Offsets may sit in the block before the move (Excellon is modal).
  const modal = ptsOf(run(['G00X1.0Y1.0', 'M15', 'G02I0.5J0.0', 'X1.5Y1.5', 'M16']));
  assert.equal(modal.length, cw.length);
  for (let k = 0; k < cw.length; k++) near(modal[k], cw[k], 1e-9);
});

test('Excellon route A-radius arcs pick the minor arc in the commanded direction', () => {
  const head = ['M48', 'METRIC,TZ', 'T1C0.100', '%', 'T1'];
  const run = lines => G.parseExcellon([...head, ...lines, 'M30'].join('\n'), 'arc-a.exc');
  let maxY = d => { let m = -Infinity; const p = d.items[0].pts; for (let k = 1; k < p.length; k += 2) m = Math.max(m, p[k]); return m; };
  let minY = d => { let m = Infinity; const p = d.items[0].pts; for (let k = 1; k < p.length; k += 2) m = Math.min(m, p[k]); return m; };
  const cw = run(['G00X0.0Y0.0', 'M15', 'G02X1.0Y0.0A1.0', 'M16']);
  const ccw = run(['G00X0.0Y0.0', 'M15', 'G03X1.0Y0.0A1.0', 'M16']);
  assert.equal(cw.items.length, 1); assert.equal(ccw.items.length, 1);
  near(maxY(cw), 1 - Math.sqrt(3) / 2, 1e-6);
  near(minY(ccw), -(1 - Math.sqrt(3) / 2), 1e-6);
});

test('Excellon route arc reuses a standalone A setup block (radius for later arcs)', () => {
  const head = ['M48', 'METRIC,TZ', 'T1C0.100', '%', 'T1'];
  const run = lines => G.parseExcellon([...head, ...lines, 'M30'].join('\n'), 'arc-setup.exc');
  let maxY = d => { let m = -Infinity; const p = d.items[0].pts; for (let k = 1; k < p.length; k += 2) m = Math.max(m, p[k]); return m; };
  const d = run(['G00X0.0Y0.0', 'M15', 'G02 A1.0', 'G02 X1.0 Y0.0', 'M16']);
  assert.equal(d.items.length, 1);
  near(maxY(d), 1 - Math.sqrt(3) / 2, 1e-6);
  // and a second arc after it reuses the same radius
  const d2 = run(['G00X0.0Y0.0', 'M15', 'G02 A1.0', 'G02 X1.0 Y0.0', 'G02 X2.0 Y0.0', 'M16']);
  assert.equal(d2.items.length, 1);
});

test('Excellon G32/G33 routed circles draw the loop, reusing the last radius', () => {
  const head = ['M48', 'METRIC,TZ', 'T1C0.100', '%', 'T1'];
  const d = G.parseExcellon([...head, 'G00X0.0Y0.0', 'G32X1.0Y1.0A0.25', 'G33X2.0Y1.0', 'M30'].join('\n'), 'circ.exc');
  assert.equal(d.items.length, 2);
  for (const [i, cx] of [[0, 1], [1, 2]]) {
    const it = d.items[i];
    assert.equal(it.t, 'poly');
    assert.equal(it.closed, true);
    assert.equal(it.w, 0.1);
    assert.ok(!d.items[i].t.includes('circ'), 'the circle centre is not drilled');
    let minX = Infinity, maxX = -Infinity;
    for (let k = 0; k < it.pts.length; k += 2) {
      near(Math.hypot(it.pts[k] - cx, it.pts[k + 1] - 1), 0.25, 1e-9);
      minX = Math.min(minX, it.pts[k]); maxX = Math.max(maxX, it.pts[k]);
    }
    near(minX, cx - 0.25, 1e-6); near(maxX, cx + 0.25, 1e-6);
  }
});

test('Excellon route arc with a zero radius warns and stays a straight segment', () => {
  const text = ['M48', 'METRIC,TZ', 'T1C0.100', '%', 'T1', 'G00X1.0Y1.0', 'M15', 'G02X1.5Y1.5I0.0J0.0', 'M16', 'M30'].join('\n');
  const d = G.parseExcellon(text, 'arc-bad.exc');
  assert.equal(d.items.length, 1);
  assert.deepEqual(d.items[0].pts, [1, 1, 1.5, 1.5]);
  assert.ok(d.warnings.some(w => /radius/.test(w)));
});

test('parses CAM350/P-CAD tool select lines that repeat the diameter and feed', () => {
  const text = [
    'M48',
    ';FILE_FORMAT=3:3',
    'METRIC,TZ',
    ';TYPE=PLATED',
    'T1C.2',
    'T2C.35',
    '%',
    'M71',
    'G90',
    'G93X0Y0',
    'T1C.2F0S0',
    'X71950Y33350',
    'X89600Y29950',
    'T2C.35F95S300',
    'X10800Y27250',
    'M30',
  ].join('\n');
  const d = G.parseExcellon(text, 'ncdrill.drl', true);
  assert.equal(d.items.length, 3);
  assert.deepEqual(d.warnings, []);
  near(d.items[0].cx, 71.95, 1e-9);
  near(d.items[0].cy, 33.35, 1e-9);
  near(d.items[0].drill, 0.2, 1e-9);
  near(d.items[1].cx, 89.6, 1e-9);
  near(d.items[2].drill, 0.35, 1e-9);
  assert.ok(d.items.every(it => it.plated));
});

test('honours a NON-PLATED tool comment over the filename', () => {
  const text = [
    'M48',
    ';FILE_FORMAT=3:3',
    'METRIC,TZ',
    ';TYPE=NON-PLATED',
    'T1C.2',
    '%',
    'T1C.2F0S0',
    'X1000Y2000',
    'M30',
  ].join('\n');
  const d = G.parseExcellon(text, 'pth.drl', true);
  assert.equal(d.items.length, 1);
  assert.equal(d.items[0].plated, false);
});

test('reads Gerber X2 plating attributes from an Excellon header', () => {
  const text = [
    'M48',
    '; #@! TF.FileFunction,NonPlated,1,2,NPTH',
    'METRIC,TZ',
    '; #@! TA.AperFunction,NonPlated,NPTH,ComponentDrill',
    'T1C2.000',
    '%',
    'G90',
    'G05',
    'T1',
    'X1000Y2000',
    'M30',
  ].join('\n');
  // The filename says plated: the attributes inside the file decide.
  const d = G.parseExcellon(text, 'board-PTH.drl', true);
  assert.equal(d.attrs.FileFunction, 'NonPlated,1,2,NPTH');
  assert.equal(d.items.length, 1);
  assert.equal(d.items[0].plated, false);
});

test('flags mixed plating per tool in a single drill file', () => {
  const text = [
    'M48',
    '; #@! TF.FileFunction,MixedPlating,1,2',
    'METRIC,TZ',
    '; #@! TA.AperFunction,Plated,PTH,ComponentDrill',
    'T1C0.700',
    '; #@! TA.AperFunction,NonPlated,NPTH,ComponentDrill',
    'T2C2.000',
    '%',
    'G90',
    'G05',
    'T1',
    'X1000Y2000',
    'T2',
    'X3000Y4000',
    'T2',
    'X5000Y6000',
    'M30',
  ].join('\n');
  const d = G.parseExcellon(text, 'board.drl', true);
  assert.equal(d.items.length, 3);
  assert.deepEqual(d.items.map(it => it.plated), [true, false, false]);
  assert.deepEqual(d.warnings, []);
});

test('a mixed-plating drill file keeps its per-hole plating in the design', () => {
  const gerber = (x, y) => [
    '%FSLAX46Y46*%', '%MOMM*%', '%ADD10C,1.0*%', 'D10*',
    `X${x}Y${y}D03*`, 'M02*',
  ].join('\n');
  const entries = [
    { name: 'top.gtl', text: gerber(0, 0) },
    { name: 'holes.drl', text: [
      'M48', '; #@! TF.FileFunction,MixedPlating,1,2', 'METRIC,TZ',
      '; #@! TA.AperFunction,Plated,PTH,ComponentDrill', 'T1C0.700',
      '; #@! TA.AperFunction,NonPlated,NPTH,ComponentDrill', 'T2C2.000',
      '%', 'G90', 'G05', 'T1', 'X5000Y5000', 'T2', 'X9000Y9000', 'M30',
    ].join('\n') },
  ];
  const M = G.buildDesign(entries);
  const holes = M.items.filter(it => it.L === 'DRILL');
  assert.equal(holes.length, 2);
  assert.deepEqual(holes.map(h => h.plated), [true, false]);
});

test('builds a two-copper design with masks, outline and drill', () => {
  const gerber = (x, y) => [
    '%FSLAX46Y46*%', '%MOMM*%', '%ADD10C,1.0*%', 'D10*',
    `X${x}Y${y}D03*`, 'M02*',
  ].join('\n');
  const entries = [
    { name: 'top.gtl', text: gerber(0, 0) },
    { name: 'bottom.gbl', text: gerber(1000000, 0) },
    { name: 'mask.gts', text: gerber(0, 0) },
    { name: 'outline.gko', text: ['%FSLAX46Y46*%', '%MOMM*%', '%ADD10C,0.1*%', 'D10*', 'X0Y0D02*', 'X10000000Y0D01*', 'X10000000Y10000000D01*', 'X0Y10000000D01*', 'X0Y0D01*', 'M02*'].join('\n') },
    { name: 'holes.drl', text: 'M48\nMETRIC,TZ\nT1C1.0\n%\nT1\nX5000Y5000\nM30\n' },
  ];
  const M = G.buildDesign(entries);
  assert.equal(M.maxLayer, 2);
  assert.equal(M.layers[1].side, 'top');
  assert.equal(M.layers[2].side, 'bottom');
  assert.ok(M.layers.BOARD);
  assert.ok(M.layers.DRILL);
  assert.ok(M.byLayer === undefined); // installModel adds that in the app
  assert.ok(M.items.some(it => it.L === 'BOARD'));
  assert.ok(M.items.some(it => it.L === 'DRILL'));
  assert.ok(M.bb.every(Number.isFinite));
});

test('tracks the source file of every layer and removes exactly those entries', () => {
  const gerber = (x, y) => [
    '%FSLAX46Y46*%', '%MOMM*%', '%ADD10C,1.0*%', 'D10*',
    `X${x}Y${y}D03*`, 'M02*',
  ].join('\n');
  const entries = [
    { name: 'top.gtl', text: gerber(0, 0) },
    { name: 'bottom.gbl', text: gerber(1000000, 0) },
    { name: 'mask.gts', text: gerber(0, 0) },
    { name: 'outline.gko', text: ['%FSLAX46Y46*%', '%MOMM*%', '%ADD10C,0.1*%', 'D10*', 'X0Y0D02*', 'X10000000Y0D01*', 'X10000000Y10000000D01*', 'X0Y10000000D01*', 'X0Y0D01*', 'M02*'].join('\n') },
    { name: 'holes.drl', text: 'M48\nMETRIC,TZ\nT1C1.0\n%\nT1\nX5000Y5000\nM30\n' },
  ];
  const M = G.buildDesign(entries);
  assert.deepEqual(M.layerSources['1'], ['top.gtl']);
  assert.deepEqual(M.layerSources['2'], ['bottom.gbl']);
  assert.deepEqual(M.layerSources.BOARD, ['outline.gko']);
  assert.deepEqual(M.layerSources.DRILL, ['holes.drl']);
  const mask = Object.values(M.layers).find(l => l.type === 'SOLDER_MASK');
  assert.deepEqual(G.sourcesForLayers(M, [mask.num]), ['mask.gts']);
  assert.deepEqual(G.withoutLayers(entries, M, [mask.num]).map(e => e.name), ['top.gtl', 'bottom.gbl', 'outline.gko', 'holes.drl']);
  assert.deepEqual(G.withoutLayers(entries, M, [1]).map(e => e.name), ['bottom.gbl', 'mask.gts', 'outline.gko', 'holes.drl']);
  assert.deepEqual(G.withoutLayers(entries, M, ['BOARD']).map(e => e.name), ['top.gtl', 'bottom.gbl', 'mask.gts', 'holes.drl']);
  assert.deepEqual(G.sourcesForLayers(M, ['missing']), []);

  // The rebuild after a delete no longer has the layer or its geometry.
  const M2 = G.buildDesign(G.withoutLayers(entries, M, [mask.num]));
  assert.ok(!Object.values(M2.layers).some(l => l.type === 'SOLDER_MASK'));
  assert.ok(!M2.items.some(it => it.L === mask.num));
});

test('a layer delete removes only its own file when two files share a name', () => {
  // a folder drop of a/mask.gts and b/mask.gts: both entries are "mask.gts"
  const gerber = (x) => ['%FSLAX46Y46*%', '%MOMM*%', '%ADD10C,1.0*%', 'D10*', `X${x}Y0D03*`, 'M02*'].join('\n');
  const entries = [
    { name: 'top.gtl', text: gerber(0) },
    { name: 'mask.gts', text: gerber(1000000) },
    { name: 'mask.gts', text: gerber(2000000) },
  ];
  const M = G.buildDesign(entries);
  const masks = Object.values(M.layers).filter(l => l.type === 'SOLDER_MASK');
  assert.equal(masks.length, 2);
  const left = G.withoutLayers(entries, M, [masks[0].num]);
  assert.equal(left.length, 2);
  assert.ok(left.includes(entries[0]));
  // a different entry list (not the one the model came from) falls back to names
  assert.equal(G.withoutLayers(entries.slice(0, 2), M, [masks[0].num]).length, 1);
});

test('uses a .gbrjob to name otherwise anonymous layers', () => {
  const gerber = (x) => [
    '%FSLAX46Y46*%', '%MOMM*%', '%ADD10C,1.0*%', 'D10*',
    `X${x}Y0D03*`, 'M02*',
  ].join('\n');
  const job = JSON.stringify({
    FilesAttributes: [
      { Path: 'a.gbr', FileFunction: 'Copper,L1,Top' },
      { Path: 'b.gbr', FileFunction: 'Copper,L2,Bot' },
    ],
  });
  const M = G.buildDesign([
    { name: 'a.gbr', text: gerber(0) },
    { name: 'b.gbr', text: gerber(1000000) },
    { name: 'job.gbrjob', text: job },
  ]);
  assert.equal(M.maxLayer, 2);
  assert.equal(M.layers[1].side, 'top');
  assert.equal(M.layers[2].side, 'bottom');
});

test('step-and-repeat copies its block on the grid', () => {
  const text = [
    '%FSLAX46Y46*%', '%MOMM*%', '%ADD10C,1.0*%',
    '%SRX2Y2I2.0J2.0*%', 'D10*', 'X0Y0D03*', '%SR*%', 'M02*',
  ].join('\n');
  const g = G.parseGerber(text, 'sr.gbr');
  assert.deepEqual(g.items.map(it => [it.cx, it.cy].join()).sort(), ['0,0', '0,2', '2,0', '2,2']);
  assert.deepEqual(g.warnings, []);
});

test('translates a block aperture on each flash', () => {
  const text = [
    '%FSLAX46Y46*%', '%MOMM*%', '%ADD10C,1.0*%', '%ADD11C,0.5*%',
    '%ABD20*%', 'D10*', 'X1000000Y0D03*', 'X2000000Y0D03*', '%AB*%',
    'D20*', 'X5000000Y5000000D03*', 'M02*',
  ].join('\n');
  const g = G.parseGerber(text, 'ab.gbr');
  assert.deepEqual(g.warnings, []);
  assert.deepEqual(g.items.map(it => [it.cx, it.cy, it.r].join()).sort(), [
    [6, 5, 0.5].join(), [7, 5, 0.5].join(),
  ]);
});

test('draws with block and macro apertures sweep their convex parts', () => {
  const g = (body) => G.parseGerber(['%FSLAX33Y33*%', '%MOMM*%', ...body, 'M02*'].join('\n'), 'sweep.gbr');
  const flat = r => [r.items[0].bb[2] - r.items[0].bb[0], r.items[0].bb[3] - r.items[0].bb[1]];
  // block containing a 2x1 rectangle dragged 4 mm along x covers 6x1
  const blk = g([
    '%ADD10R,2.000X1.000*%', '%ABD20*%', 'D10*', 'X0Y0D03*', '%AB*%',
    'D20*', 'X0Y0D02*', 'G01X4000D01*',
  ]);
  assert.equal(blk.items.length, 1);
  assert.ok(blk.items[0].closed && blk.items[0].fill);
  let [w, h] = flat(blk); near(w, 6, 1e-6); near(h, 1, 1e-6);
  assert.ok(!blk.warnings.some(x => /Non-circular aperture used for a draw/.test(x)));
  // a macro with one 2x1 centre-line primitive sweeps the same way
  const mac = g([
    '%AMMYRECT*21,1,2.000,1.000,0,0,0*%', '%ADD20MYRECT*%',
    'D20*', 'X0Y0D02*', 'G01X4000D01*',
  ]);
  assert.equal(mac.items.length, 1);
  [w, h] = flat(mac); near(w, 6, 1e-6); near(h, 1, 1e-6);
  assert.ok(!mac.warnings.some(x => /Non-circular aperture used for a draw/.test(x)));
  // a macro with an exposure-off part cannot be swept as filled geometry: fall back
  const clr = g([
    '%AMMCLEAR*21,1,2.000,1.000,0,0,0*21,0,0.500,0.500,0,0,0*%', '%ADD20MCLEAR*%',
    'D20*', 'X0Y0D02*', 'G01X4000D01*',
  ]);
  assert.ok(clr.items.length >= 1);
  assert.ok(clr.warnings.some(x => /Non-circular aperture used for a draw/.test(x)));
});

test('shows a lone, anonymous .gbr as copper', () => {
  const text = ['%FSLAX46Y46*%', '%MOMM*%', '%ADD10C,1.0*%', 'D10*', 'X0Y0D03*', 'M02*'].join('\n');
  const M = G.buildDesign([{ name: 'board.gbr', text }]);
  assert.equal(M.maxLayer, 1);
  assert.equal(M.layers[1].side, 'top');
});

test('classifies P-CAD / CAM350 concatenated layer names', () => {
  const kind = (name) => G.classifyFile(name, null, null);
  assert.deepEqual([kind('Soldtop.pho').kind, kind('Soldtop.pho').side], ['mask', 'top']);
  assert.deepEqual([kind('Soldbot.pho').kind, kind('Soldbot.pho').side], ['mask', 'bottom']);
  assert.deepEqual([kind('Silktop.pho').kind, kind('Silktop.pho').side], ['silk', 'top']);
  assert.deepEqual([kind('Pastebot.pho').kind, kind('Pastebot.pho').side], ['paste', 'bottom']);
  assert.deepEqual([kind('TopAssyRef.pho').kind, kind('TopAssyRef.pho').side], ['assembly', 'top']);
  assert.deepEqual([kind('BotAssyRef.pho').kind, kind('BotAssyRef.pho').side], ['assembly', 'bottom']);
  assert.equal(kind('Plotrout.pho').kind, 'outline');
  assert.deepEqual([kind('Layer2.pho').kind, kind('Layer2.pho').order], ['copper', 2]);
  assert.deepEqual([kind('Top.pho').kind, kind('Top.pho').side], ['copper', 'top']);
  assert.deepEqual([kind('Bottom.pho').kind, kind('Bottom.pho').side], ['copper', 'bottom']);
  assert.equal(kind('Fabrication_Notes.pho').kind, 'other');
  assert.deepEqual([kind('b_paste.gbr').kind, kind('b_paste.gbr').side], ['paste', 'bottom']);
  assert.deepEqual([kind('b_silkscreen.gbr').kind, kind('b_silkscreen.gbr').side], ['silk', 'bottom']);
  assert.deepEqual([kind('f_mask.gbr').kind, kind('f_mask.gbr').side], ['mask', 'top']);
  assert.equal(kind('Fabrication_Notes.pho').name, 'Fabrication_Notes');
});

test('classifies variant silkscreen, assembly, mask and copper names', () => {
  const k = (name) => { const r = G.classifyFile(name, null, null); return r.kind + ':' + (r.side || ''); };
  const cases = {
    'Silk Top.pho': 'silk:top', 'TopSilk.gbr': 'silk:top', 'Silkscreen_Bot.gbr': 'silk:bottom', 'SilkBottom.pho': 'silk:bottom',
    'SST.pho': 'silk:top', 'SSB.pho': 'silk:bottom', 'Top Overlay.gbr': 'silk:top', 'Legend_Top.gbr': 'silk:top',
    'Assy_Top.pho': 'assembly:top', 'AssyBot.pho': 'assembly:bottom', 'Bottom Assy Ref.pho': 'assembly:bottom',
    'RefDesTop.pho': 'assembly:top', 'Top_Ref.pho': 'assembly:top', 'BotRef.pho': 'assembly:bottom', 'AssyDrawingTop.pho': 'assembly:top',
    'Topmask.pho': 'mask:top', 'Bottom Mask.gbr': 'mask:bottom', 'TopSolderResist.gbr': 'mask:top', 'SMB.pho': 'mask:bottom',
    'Paste Mask Top.gbr': 'paste:top', 'SolderPasteTop.gbr': 'paste:top',
    'TopLayer.gbr': 'copper:top', 'BottomLayer.gbr': 'copper:bottom', 'Inner1.gbr': 'copper:inner', 'Signal2.gbr': 'copper:inner',
    'Drill Drawing.pho': 'other:',
  };
  for (const [name, want] of Object.entries(cases)) assert.equal(k(name), want, name);
});

test('a renamed file is classified by the layer name written inside it', () => {
  const body = (head) => [...head, '%FSLAX33Y33*%', '%MOMM*%', '%ADD10C,0.2*%', 'D10*', 'X0Y0D02*', 'X1000Y0D01*', 'M02*'].join('\n');
  const cls = (name, head) => { const g = G.parseGerber(body(head), name); const r = G.classifyFile(name, g.attrs, null); return r.kind + ':' + (r.side || ''); };
  // CAM350 / P-CAD: %LN and "G04 Layer N: ..." both carry the original name
  assert.equal(cls('export_3.gbr', ['G04 Layer 3: Silktop.pho *', '%LNSilktop.pho*%']), 'silk:top');
  assert.equal(cls('export1.pho', ['G04 Layer 5: AssyBot.pho *']), 'assembly:bottom');
  assert.equal(cls('job.art', ['G04 Layer: Silkscreen Bottom*']), 'silk:bottom');
  assert.equal(cls('x.gbr', ['%INTOPASSY*%']), 'assembly:top');
  // a bare side word in the filename is only a guess; the inside name wins
  assert.equal(cls('Top_2.gbr', ['%LNAssyTop.pho*%']), 'assembly:top');
  // a descriptive filename still wins over the inside name
  assert.equal(cls('Soldtop.pho', ['%LNTop.pho*%']), 'mask:top');
  // documentation layers keep their own name, not the renamed file's
  const g = G.parseGerber(body(['%LNFabrication_Notes.pho*%']), 'export_7.gbr');
  assert.equal(G.classifyFile('export_7.gbr', g.attrs, null).name, 'Fabrication_Notes');
});

test('a drill drawing is documentation, not drill holes', () => {
  const ger = (lines, head = []) => [...head, '%FSLAX45Y45*%', '%MOMM*%', '%ADD27C,0.2032*%', 'D27*', ...lines, 'M02*'].join('\n');
  // Proteus "Drill.GBR": a cross at each hole and a legend, strokes only
  const drawing = ger(['X-2095500Y-2032000D02*', 'X-2095500Y-2159000D01*', 'X-2159000Y-2095500D02*', 'X-2032000Y-2095500D01*']);
  const holes = ger(['X100000Y100000D03*', 'X200000Y100000D03*']);
  const cls = (name, text) => G.classifyFile(name, G.parseGerber(text, name).attrs, null, text);
  assert.deepEqual([cls('B - CADCAM Drill.GBR', drawing).kind, cls('B - CADCAM Drill.GBR', drawing).name], ['other', 'Drill drawing']);
  // a Gerber drill file flashes its holes; without the text the name decides, as before
  assert.equal(cls('B - CADCAM Drill.GBR', holes).kind, 'drill');
  assert.equal(G.classifyFile('B - CADCAM Drill.GBR', null, null).kind, 'drill');
  // X2 Drillmap is a drawing whatever it draws; Plated stays drill even with strokes only (a routed slot)
  assert.equal(cls('x-drl_map.gbr', ger(['X0Y0D02*', 'X1000Y0D01*'], ['%TF.FileFunction,Drillmap*%'])).kind, 'other');
  assert.equal(cls('x-PTH-drl.gbr', ger(['X0Y0D02*', 'X1000Y0D01*'], ['%TF.FileFunction,Plated,1,2,PTH*%'])).kind, 'drill');
  // buildDesign: the drawing is its own document layer, the Excellon file alone makes the drill holes
  const exc = 'M48\nMETRIC,TZ\nT01C0.8\n%\nT01\nX1000Y1000\nM30\n';
  const d = G.buildDesign([{ name: 'B Top Copper.GBR', text: holes }, { name: 'B Drill.DRL', text: exc }, { name: 'B Drill.GBR', text: drawing }]);
  assert.deepEqual(d.layerSources.DRILL, ['B Drill.DRL']);
  assert.ok(Object.values(d.layers).some(L => L.type === 'DOCUMENT' && /Drill drawing/.test(L.name)), JSON.stringify(Object.values(d.layers).map(L => L.name)));
});

test('assembles a P-CAD layer set (4 copper, inner layers, outline, docs)', () => {
  const flash = (x) => [
    '%FSLAX33Y33*%', '%MOMM*%', '%SFA1.000B1.000*%', '%MIA0B0*%',
    '%ADD10C,0.50000*%', 'D10*', `X${x}Y0D03*`, 'M02*',
  ].join('\n');
  const outline = [
    '%FSLAX33Y33*%', '%MOMM*%', '%ADD61C,0.00100*%', 'D61*',
    'X0Y0D02*', 'G01X80000Y0D01*', 'Y120000D01*', 'X0D01*', 'X0Y0D01*', 'M02*',
  ].join('\n');
  const M = G.buildDesign([
    { name: 'Top.pho', text: flash(0) },
    { name: 'Bottom.pho', text: flash(10000) },
    { name: 'Layer2.pho', text: flash(5000) },
    { name: 'Layer3.pho', text: flash(6000) },
    { name: 'Silktop.pho', text: flash(1000) },
    { name: 'Soldtop.pho', text: flash(2000) },
    { name: 'Soldbot.pho', text: flash(3000) },
    { name: 'Pastebot.pho', text: flash(4000) },
    { name: 'TopAssyRef.pho', text: flash(7000) },
    { name: 'BotAssyRef.pho', text: flash(8000) },
    { name: 'Fabrication_Notes.pho', text: flash(9000) },
    { name: 'Plotrout.pho', text: outline },
  ]);
  assert.equal(M.maxLayer, 4);
  const copper = Object.values(M.layers).filter(l => l.copper).sort((a, b) => a.num - b.num);
  assert.deepEqual(copper.map(l => l.side), ['top', 'inner', 'inner', 'bottom']);
  assert.deepEqual(copper.map(l => l.name), ['Top copper', 'Inner 1 copper', 'Inner 2 copper', 'Bottom copper']);
  const types = Object.values(M.layers).map(l => l.type);
  for (const t of ['SOLDER_MASK', 'SILK_SCREEN', 'PASTE_MASK', 'ASSEMBLY', 'DOCUMENT']) assert.ok(types.includes(t), t);
  assert.ok(Object.values(M.layers).some(l => l.name === 'Fabrication_Notes'));
  assert.ok(M.layers.BOARD && M.items.some(it => it.L === 'BOARD'));
  assert.equal(M.warnings.length, 0);
});

test('applies deprecated image transforms in spec order (MI, SF, OF, IR, AS)', () => {
  const base = (xf, body) => ['%FSLAX33Y33*%', '%MOMM*%', ...xf, '%ADD10C,0.5*%', ...body, 'M02*'].join('\n');
  const flash = (x, y) => ['D10*', `X${x}Y${y}D03*`];
  const centre = g => { const it = g.items.find(i => i.t === 'circ'); return [it.cx, it.cy, it.r]; };
  // Commands given in reverse order still execute MI -> SF -> OF -> IR:
  // (1,0) -> mirror A (-1,0) -> scale 2 (-2,0) -> offset A1 (-1,0) -> rotate 90 (0,-1)
  const g = G.parseGerber(base(['%IR90*%', '%OFA1B0*%', '%SFA2B2*%', '%MIA1B0*%'], flash(1000, 0)), 'xf.gbr');
  let [cx, cy, r] = centre(g);
  near(cx, 0, 1e-6); near(cy, -1, 1e-6); near(r, 0.5, 1e-6); // SF also scales the pad
  assert.equal(g.warnings.length, 0);
  // AS AYBX swaps the axes
  const sw = G.parseGerber(base(['%ASAYBX*%'], flash(1000, 2000)), 'as.gbr');
  [cx, cy] = centre(sw); near(cx, 2, 1e-6); near(cy, 1, 1e-6);
  // OF alone moves without touching the pad size
  const of = G.parseGerber(base(['%OFA1.5B-2*%'], flash(0, 0)), 'of.gbr');
  [cx, cy, r] = centre(of); near(cx, 1.5, 1e-6); near(cy, -2, 1e-6); near(r, 0.25, 1e-6);
  // MI B flips top to bottom, A flips left to right
  const my = G.parseGerber(base(['%MIA0B1*%'], flash(1000, 2000)), 'mi.gbr');
  [cx, cy] = centre(my); near(cx, 1, 1e-6); near(cy, -2, 1e-6);
  assert.ok(!my.warnings.some(w => /not applied/.test(w)));
});

test('applies LM/LR/LS object transforms to flashes', () => {
  const g = (xf, body) => G.parseGerber(['%FSLAX33Y33*%', '%MOMM*%', ...xf, ...body, 'M02*'].join('\n'), 'obj.gbr');
  // a 2x1 rectangle rotated 90 degrees about its flash point becomes 1x2
  const rot = g(['%LR90*%'], ['%ADD10R,2.000X1.000*%', 'D10*', 'X0Y0D03*']);
  near(rot.items[0].bb[2] - rot.items[0].bb[0], 1, 1e-6);
  near(rot.items[0].bb[3] - rot.items[0].bb[1], 2, 1e-6);
  // scaled by 2, it becomes 4x2
  const scl = g(['%LS2*%'], ['%ADD10R,2.000X1.000*%', 'D10*', 'X0Y0D03*']);
  near(scl.items[0].bb[2] - scl.items[0].bb[0], 4, 1e-6);
  near(scl.items[0].bb[3] - scl.items[0].bb[1], 2, 1e-6);
  // LM Y mirrors an off-centre triangle top to bottom
  const mir = g(['%LMY*%'], ['%ADD10P,2.000X3X30*%', 'D10*', 'X0Y0D03*']);
  near(mir.items[0].bb[1], -0.5, 1e-6); near(mir.items[0].bb[3], 1, 1e-6);
  assert.ok(!rot.warnings.some(w => /not applied/.test(w)));
});

test('draws with non-circular apertures sweep the oriented aperture', () => {
  const g = (xf, body) => G.parseGerber(['%FSLAX33Y33*%', '%MOMM*%', ...xf, ...body, 'M02*'].join('\n'), 'draw.gbr');
  const bbox = r => [r[2] - r[0], r[3] - r[1]];
  // a 2x1 rectangle dragged 4 mm along x covers 6x1
  const flat = g([], ['%ADD10R,2.000X1.000*%', 'D10*', 'X0Y0D02*', 'G01X4000D01*']);
  assert.equal(flat.items.length, 1);
  assert.ok(flat.items[0].fill);
  let [w, h] = bbox(flat.items[0].bb); near(w, 6, 1e-6); near(h, 1, 1e-6);
  assert.ok(!flat.warnings.some(w2 => /Non-circular aperture used for a draw/.test(w2)));
  // LR90 turns the aperture band through 90 degrees: 5 wide, 2 tall
  const turned = g(['%LR90*%'], ['%ADD10R,2.000X1.000*%', 'D10*', 'X0Y0D02*', 'G01X4000D01*']);
  [w, h] = bbox(turned.items[0].bb); near(w, 5, 1e-6); near(h, 2, 1e-6);
  // LS2 doubles the band: a 1x0.5 rectangle draws 6x1
  const scaled = g(['%LS2*%'], ['%ADD10R,1.000X0.500*%', 'D10*', 'X0Y0D02*', 'G01X4000D01*']);
  [w, h] = bbox(scaled.items[0].bb); near(w, 6, 1e-6); near(h, 1, 1e-6);
  // a square polygon aperture (45° corner up, axis-aligned, side sqrt 2) swept along x
  const poly = g([], ['%ADD10P,2.000X4X45*%', 'D10*', 'X0Y0D02*', 'G01X4000D01*']);
  [w, h] = bbox(poly.items[0].bb); near(w, 4 + Math.SQRT2, 1e-6); near(h, Math.SQRT2, 1e-6);
  // a two-leg polyline sweeps each leg and keeps the corner covered
  const bend = g([], ['%ADD10R,1.000X1.000*%', 'D10*', 'X0Y0D02*', 'G01X4000D01*', 'Y3000D01*']);
  assert.equal(bend.items.length, 2);
  [w, h] = bbox(bend.items[0].bb); near(w, 5, 1e-6); near(h, 1, 1e-6);
  [w, h] = bbox(bend.items[1].bb); near(w, 1, 1e-6); near(h, 4, 1e-6);
});

test('bboxOf ignores non-finite coordinates and stroke widths', () => {
  const empty = [Infinity, Infinity, -Infinity, -Infinity];
  // A circle whose centre or radius is not finite has no bbox rather than NaN extents.
  assert.deepEqual(G.bboxOf({ t: 'circ', cx: NaN, cy: 1, r: 2 }), empty);
  assert.deepEqual(G.bboxOf({ t: 'circ', cx: 1, cy: 2, r: Infinity }), empty);
  // A non-finite stroke width is treated as no stroke, a finite one still pads.
  assert.deepEqual(G.bboxOf({ t: 'circ', cx: 1, cy: 2, r: 3, w: NaN }), [-2, -1, 4, 5]);
  assert.deepEqual(G.bboxOf({ t: 'circ', cx: 0, cy: 0, r: 1, w: 2 }), [-2, -2, 2, 2]);
  // Polyline: bad points are skipped, the rest still bound the shape.
  assert.deepEqual(G.bboxOf({ t: 'line', pts: [0, 0, NaN, 5, 10, Infinity, 4, 6], w: 2 }), [-1, -1, 5, 7]);
  // Odd-length point list does not read a phantom y coordinate.
  assert.deepEqual(G.bboxOf({ t: 'line', pts: [0, 0, 4], w: NaN }), [0, 0, 0, 0]);
  // unionBB drops the empty sentinel instead of poisoning the union.
  assert.deepEqual(G.unionBB([empty, [-1, -2, 3, 4]]), [-1, -2, 3, 4]);
});
