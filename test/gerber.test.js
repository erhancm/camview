'use strict';
// Unit tests for the Gerber/Excellon parser: node --test test/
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

test('warns about unsupported step-and-repeat but keeps the image', () => {
  const text = [
    '%FSLAX46Y46*%', '%MOMM*%', '%ADD10C,1.0*%',
    '%SRX2Y2I2.0J2.0*%', 'D10*', 'X0Y0D03*', '%SR*%', 'M02*',
  ].join('\n');
  const g = G.parseGerber(text, 'sr.gbr');
  assert.equal(g.items.length, 1);
  assert.ok(g.warnings.some(w => /Step-and-repeat/.test(w)));
});

test('shows a lone, anonymous .gbr as copper', () => {
  const text = ['%FSLAX46Y46*%', '%MOMM*%', '%ADD10C,1.0*%', 'D10*', 'X0Y0D03*', 'M02*'].join('\n');
  const M = G.buildDesign([{ name: 'board.gbr', text }]);
  assert.equal(M.maxLayer, 1);
  assert.equal(M.layers[1].side, 'top');
});
