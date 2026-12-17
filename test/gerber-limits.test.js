'use strict';
// A tiny Gerber file must not be able to ask the parser for gigabytes of
// geometry: side counts, ring counts, step-and-repeat grids and macro vertex
// lists are all numbers taken from the file text.
const test = require('node:test');
const assert = require('node:assert/strict');
const G = require('../www/gerber.js');

const HEAD = '%FSLAX46Y46*%\n%MOMM*%\n';
const flash = extra => HEAD + extra + 'D10*\nX0Y0D03*\nM02*';

test('a flash at a non-numeric coordinate is dropped, not turned into NaN geometry', () => {
  const p = G.parseGerber(HEAD + '%ADD10C,1*%\nD10*\nX..Y..D03*\nX1000000Y0D03*\nM02*', 'nan.gbr');
  assert.equal(p.items.length, 1);
  assert.equal(p.items[0].t, 'circ');
  assert.ok(Number.isFinite(p.items[0].cx), 'the kept flash has a finite position');
  assert.ok(p.warnings.some(w => /non-finite coordinates ignored/.test(w)));
});

test('a polygon aperture with a billion sides is drawn with a bounded vertex count', () => {
  const p = G.parseGerber(flash('%ADD10P,1X1000000000*%\n'), 'poly.gbr');
  assert.equal(p.items.length, 1);
  assert.equal(p.items[0].pts.length, 4096 * 2);
  assert.equal(p.items[0].w, 0);
  assert.equal(p.items[0].closed, true);
  assert.ok(p.warnings.some(w => /1000000000 sides drawn with 4096/.test(w)));
});

test('a polygon aperture with an unreadable side count falls back to three sides', () => {
  const p = G.parseGerber(flash('%ADD10P,1XNAN*%\n'), 'polynan.gbr');
  assert.equal(p.items.length, 1);
  assert.equal(p.items[0].pts.length, 6);
});

test('a macro polygon primitive with a billion vertices is capped', () => {
  const p = G.parseGerber(flash('%AMMYP*5,1,1000000000,0,0,1,0*%\n%ADD10MYP*%\n'), 'mpoly.gbr');
  assert.equal(p.items.length, 1);
  assert.equal(p.items[0].pts.length, 4096 * 2);
  assert.ok(p.warnings.some(w => /1000000000 vertices drawn with 4096/.test(w)));
});

test('a macro outline cannot allocate a vertex list longer than its arguments', () => {
  const p = G.parseGerber(flash('%AMOUT*4,1,100000000,0,0*%\n%ADD10OUT*%\n'), 'mout.gbr');
  assert.equal(p.items.length, 0);
  assert.ok(p.warnings.some(w => /declares 100000000 vertices but has only 1/.test(w)));
});

test('a moire primitive with a billion rings is drawn with 256 rings', () => {
  const p = G.parseGerber(flash('%AMMOY*6,0,0,1e9,1,0,1e9,0,0,0*%\n%ADD10MOY*%\n'), 'moire.gbr');
  assert.equal(p.items.length, 256);
  assert.ok(p.warnings.some(w => /1000000000 rings drawn with 256/.test(w)));
});

test('a step-and-repeat grid larger than the object budget is refused before it is copied', () => {
  const txt = HEAD + '%ADD10C,1*%\nD10*\nX0Y0D03*\n%SRX100000Y100000I1J0*%\nM02*';
  const t0 = Date.now();
  assert.throws(() => G.parseGerber(txt, 'sr.gbr'), /step-and-repeat block 100000 × 100000 times.*more than 1,000,000 objects/);
  assert.ok(Date.now() - t0 < 2000, 'the refusal is immediate');
});

test('even an empty step-and-repeat grid cannot spin over a billion cells', () => {
  const txt = HEAD + '%SRX100000Y100000I1J0*%\n%SR*%\nM02*';
  assert.throws(() => G.parseGerber(txt, 'sr0.gbr'), /step-and-repeat/);
});

test('the object budget stops a moderately sized file early and names the limit', () => {
  const txt = HEAD + '%ADD10C,1*%\nD10*\n' + 'X1000000Y0D03*\n'.repeat(20) + 'M02*';
  assert.throws(() => G.parseGerber(txt, 'many.gbr', { maxItems: 5 }), /more than 5 objects/);
});

test('the design builder applies one shared budget across the files of a package', () => {
  const one = HEAD + '%ADD10C,1*%\nD10*\n' + 'X1000000Y0D03*\n'.repeat(4) + 'M02*';
  const entries = [
    { name: 'top.gtl', text: one },
    { name: 'bottom.gbl', text: one },
  ];
  assert.throws(() => G.buildDesign(entries, { maxItems: 5 }), /more than 5 objects across its files/);
});

// ---- Excellon object budget ----
const drill = lines => ['M48', 'METRIC,TZ', 'T1C0.3', '%', 'T1'].concat(lines, 'M30').join('\n');

test('an Excellon file cannot ask for more drill hits than the object budget', () => {
  const txt = drill(Array.from({ length: 20 }, (_, i) => 'X' + (1000 + i) + 'Y1000'));
  const t0 = Date.now();
  assert.throws(() => G.parseExcellon(txt, 'many.drl', true, { maxItems: 5 }),
    /This drill file would draw more than 5 objects/);
  assert.ok(Date.now() - t0 < 1000, 'the refusal is immediate');
});

test('a routed path cannot add more points than the point budget', () => {
  const moves = Array.from({ length: 10 }, (_, i) => 'G01X' + (1000 + i) + 'Y1000');
  const txt = drill(['M15', 'X1000Y1000'].concat(moves, 'M16'));
  assert.throws(() => G.parseExcellon(txt, 'route.drl', true, { maxPts: 10 }),
    /This drill file would draw more than 10 points/);
});

test('a route arc sampled into many points counts against the point budget', () => {
  const txt = drill(['G00X1000Y1000', 'M15', 'G02X1000Y1000I1000J0', 'M16']);
  assert.throws(() => G.parseExcellon(txt, 'arc.drl', true, { maxPts: 20 }),
    /This drill file would draw more than 20 points/);
});

test('G85 slots count against the Excellon point budget', () => {
  const txt = drill(['X1000Y1000G85X2000Y1000', 'X3000Y1000G85X4000Y1000']);
  assert.throws(() => G.parseExcellon(txt, 'slots.exc', true, { maxPts: 4 }),
    /This drill file would draw more than 4 points/);
});

test('Excellon and Gerber share one default object budget', () => {
  const EX = require('../www/gerber-excellon.js');
  assert.equal(G.MAX_ITEMS, 1000000);
  assert.equal(EX.MAX_ITEMS, G.MAX_ITEMS);
});

test('the design builder hands its object budget to the Excellon parser', () => {
  const txt = drill(Array.from({ length: 20 }, (_, i) => 'X' + (1000 + i) + 'Y1000'));
  assert.throws(() => G.buildDesign([{ name: 'board-PTH.drl', text: txt }], { maxItems: 5 }),
    /This drill file would draw more than 5 objects/);
});

// ---- PanelExport.readGerber step-and-repeat budget ----
const PE = require('../www/panel-export.js');

test('panel export reader refuses a huge step-and-repeat grid without copying it', () => {
  const txt = HEAD + '%ADD10C,1*%\nD10*\nX0Y0D03*\n%SRX100000Y100000I1J0*%\nM02*';
  const t0 = Date.now();
  assert.throws(() => PE.readGerber(txt),
    /repeats a step-and-repeat block 100000 × 100000 times.*more than 1,000,000 objects/);
  assert.ok(Date.now() - t0 < 2000, 'the refusal is immediate');
});

test('panel export reader refuses an empty huge step-and-repeat grid before iterating cells', () => {
  const txt = HEAD + '%SRX100000Y100000I1J0*%\n%SR*%\nM02*';
  const t0 = Date.now();
  assert.throws(() => PE.readGerber(txt), /step-and-repeat/);
  assert.ok(Date.now() - t0 < 2000, 'the refusal is immediate');
});

test('panel export reader counts expanded copies against the item budget', () => {
  const txt = HEAD + '%ADD10C,1*%\n%SRX10Y10I1J0*%\nD10*\nX0Y0D03*\n%SR*%\nM02*';
  assert.throws(() => PE.readGerber(txt, { maxItems: 50 }), /more than 50 objects/);
  assert.equal(PE.readGerber(txt, { maxItems: 100 }).ops.length, 100);
});

test('panel export reader bounds direct objects with the same budget', () => {
  const txt = HEAD + '%ADD10C,1*%\nD10*\n' + 'X1000000Y0D03*\n'.repeat(20) + 'M02*';
  assert.throws(() => PE.readGerber(txt, { maxItems: 5 }), /more than 5 objects/);
});
