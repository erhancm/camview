'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const DIFF = require('../www/trace-sim-diff.js');
const SU = require('../www/board3d-stackup.js');

function traceItem(L, pts, w, net) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < pts.length; i += 2) {
    x0 = Math.min(x0, pts[i]); x1 = Math.max(x1, pts[i]);
    y0 = Math.min(y0, pts[i + 1]); y1 = Math.max(y1, pts[i + 1]);
  }
  const h = w / 2;
  return { t: 'poly', L, pts, w, cls: 'trace', net, fill: false, bb: [x0 - h, y0 - h, x1 + h, y1 + h] };
}
function model4(items) {
  const layers = {};
  for (let k = 1; k <= 4; k++) layers[k] = { num: k, copper: true, name: 'L' + k, type: 'ROUTING' };
  layers.BOARD = { num: 'BOARD', pseudo: true };
  layers.DRILL = { num: 'DRILL', pseudo: true };
  return { units: 1, unit: 'mm', maxLayer: 4, layers, items, nets: {}, parts: {} };
}
function twoTracePair(opts = {}) {
  const len = opts.lenA ?? 40, gap = opts.gap ?? 0.18, w = opts.w ?? 0.2;
  const sep = gap + w;
  const items = [
    traceItem(1, [0, 0, len, 0], w, opts.a || 'USB_D+'),
    traceItem(1, opts.bPts || [0, sep, opts.lenB ?? 40, sep], w, opts.b || 'USB_D-'),
  ];
  return model4(items);
}
const JLC4 = () => SU.pick('jlcpcb', 4);

test('diffName and detectPairs recognise common differential net names', () => {
  assert.deepEqual(DIFF.diffName('USB_D+'), { base: 'USB_D', side: '+' });
  assert.deepEqual(DIFF.diffName('USB_D-'), { base: 'USB_D', side: '-' });
  assert.deepEqual(DIFF.diffName('CLK_P'), { base: 'CLK', side: '+' });
  assert.deepEqual(DIFF.diffName('CLK_N'), { base: 'CLK', side: '-' });
  assert.deepEqual(DIFF.diffName('RX_DP'), { base: 'RX', side: '+' });
  assert.deepEqual(DIFF.diffName('RX_DN'), { base: 'RX', side: '-' });
  assert.deepEqual(DIFF.diffName('TX_DM'), { base: 'TX', side: '-' });
  assert.equal(DIFF.diffName('VDD_3V3'), null);
  assert.equal(DIFF.diffName('GND'), null);

  const items = [
    traceItem(1, [0, 0, 20, 0], 0.2, 'USB_D+'),
    traceItem(1, [0, 0.38, 20, 0.38], 0.2, 'USB_D-'),
    traceItem(1, [0, 5, 25, 5], 0.2, 'CLK_P'),
    traceItem(1, [0, 5.38, 25, 5.38], 0.2, 'CLK_N'),
    traceItem(1, [0, 10, 20, 10], 0.2, 'RX_DP'),
    traceItem(1, [0, 10.38, 20, 10.38], 0.2, 'RX_DN'),
    traceItem(1, [0, 15, 20, 15], 0.2, 'VDD'),
    traceItem(1, [0, 20, 20, 20], 0.2, 'GND'),
    traceItem(1, [0, 25, 20, 25], 0.2, 'Net 7'),
  ];
  const pairs = DIFF.detectPairs(model4(items));
  assert.equal(pairs.length, 3);
  assert.deepEqual(pairs.map(p => p.label), ['CLK_P / CLK_N', 'RX_DP / RX_DN', 'USB_D+ / USB_D-']);
  assert.ok(pairs.every(p => p.source === 'name' && p.reason));
  assert.ok(DIFF.routedNets(model4(items)).some(n => n.net === 'Net 7'));
});

test('verifyPair: a clean parallel pair passes with the measured gap and coupled Zdiff', () => {
  const M = twoTracePair();
  const r = DIFF.verifyPair({ model: M, stackup: JLC4(), netA: 'USB_D+', netB: 'USB_D-', quality: 0.35 });
  assert.equal(r.verdict, 'pass');
  assert.ok(Math.abs(r.lengthA - 40) < 1e-9 && Math.abs(r.lengthB - 40) < 1e-9);
  assert.ok(Math.abs(r.lengthMismatchMm) < 1e-9);
  assert.ok(Math.abs(r.skewPs) < 1e-6);
  assert.ok(Math.abs(r.gap.nominalMm - 0.18) < 1e-3, 'measured gap ' + r.gap.nominalMm);
  assert.ok(r.gap.minMm > 0.17 && r.gap.maxMm < 0.19, 'gap range ' + r.gap.minMm + '..' + r.gap.maxMm);
  assert.ok(r.gap.variationPct < 2, 'constant gap spread ' + r.gap.variationPct);
  assert.ok(Math.abs(r.gap.coupledLengthAMm - 40) < 0.1 && Math.abs(r.gap.coupledLengthBMm - 40) < 0.1);
  assert.ok(r.gap.coupledFractionA > 0.99 && r.gap.coupledFractionB > 0.99);
  assert.equal(r.sections.length, 1);
  assert.equal(r.sections[0].layer, 1);
  assert.equal(r.sections[0].type, 'microstrip');
  assert.ok(r.zDiff > 80 && r.zDiff < 130, 'Zdiff ' + r.zDiff);
  assert.ok(Math.abs(r.zDiff - r.sections[0].zDiff) < 1e-9);
  assert.ok(r.zCommon > 0 && r.zOdd > 0 && r.zEven > r.zOdd && r.kCoupling > 0 && r.kCoupling < 1);
  assert.ok(r.epsEffOdd > 1 && r.epsEffOdd < r.epsEffEven);
  assert.ok(r.delayA > 0 && Math.abs(r.delayA - r.delayB) < 1e-6);
  assert.ok(r.checks.some(c => c.level === 'ok' && /skew/i.test(c.title)));
  assert.ok(r.checks.some(c => c.level === 'ok' && /Differential impedance/i.test(c.title)));
  assert.ok(r.checks.some(c => c.level === 'ok' && /Gap constant/i.test(c.title)));
  assert.ok(r.checks.some(c => c.level === 'ok' && /widths match/i.test(c.title)));
  assert.ok(r.checks.some(c => c.level === 'ok' && /same copper layers/i.test(c.title)));
  assert.equal(r.layers.length, 1);
  assert.equal(r.layers[0].layer, 1);
  assert.ok(r.profile.length > 100);
  assert.ok(r.profile.every(p => p.coupled && p.gapMm != null));
  assert.ok(r.paths.a.length >= 1 && r.paths.b.length >= 1);
  const csv = DIFF.reportCsv(r);
  assert.match(csv, /net A,USB_D\+/);
  assert.match(csv, /verdict,pass/);
  assert.match(csv, /Zdiff \(ohm\)/);
});

test('verifyPair: length mismatch and varying gap raise review checks', () => {
  const M = twoTracePair({ lenA: 41, lenB: 40 });
  const r = DIFF.verifyPair({
    model: M, stackup: JLC4(), netA: 'USB_D+', netB: 'USB_D-',
    maxSkewPs: 3, quality: 0.35,
  });
  assert.equal(r.verdict, 'review');
  assert.ok(Math.abs(r.lengthMismatchMm - 1) < 1e-9);
  assert.ok(r.skewPs > 3, 'skew ' + r.skewPs);
  assert.ok(r.checks.some(c => c.level === 'warn' && /skew/i.test(c.title)));
  assert.ok(r.checks.some(c => c.level === 'ok' && /Gap constant/i.test(c.title)));
  assert.ok(r.gap.coupledFractionA > 0.9 && r.gap.coupledFractionB > 0.99);

  const bPts = [0, 0.38, 20, 0.38, 20.5, 0.55, 40, 0.55];
  const M2 = twoTracePair({ bPts });
  const r2 = DIFF.verifyPair({
    model: M2, stackup: JLC4(), netA: 'USB_D+', netB: 'USB_D-',
    gapTolerancePct: 10, tolerancePct: 25, quality: 0.35,
  });
  assert.equal(r2.verdict, 'review');
  assert.ok(r2.gap.variationPct > 10, 'gap variation ' + r2.gap.variationPct);
  assert.ok(r2.gap.worst && r2.gap.worst.deviationPct > 10);
  assert.ok(r2.checks.some(c => c.level === 'warn' && /Gap varies/i.test(c.title)));
  assert.ok(r2.gap.outOfToleranceLengthMm > 1);
});

test('verifyPair: unmatched vias and unequal widths are reported', () => {
  const M = twoTracePair();
  M.items.push({ t: 'circ', L: 'DRILL', cx: 10, cy: 0, r: 0.2, w: 0, fill: true, cls: 'via', net: 'USB_D+' });
  M.items.push(traceItem(1, [0, 0.38, 40, 0.38], 0.26, 'USB_D-'));
  // Remove the original narrower B trace, keeping the wider one.
  M.items.splice(1, 1);
  const r = DIFF.verifyPair({ model: M, stackup: JLC4(), netA: 'USB_D+', netB: 'USB_D-', quality: 0.35 });
  assert.equal(r.verdict, 'review');
  assert.ok(r.vias.a.length === 1 && r.vias.b.length === 0);
  assert.ok(r.checks.some(c => c.level === 'warn' && /Via asymmetry/i.test(c.title)));
  assert.ok(r.checks.some(c => c.level === 'warn' && /widths differ/i.test(c.title)));
  assert.ok(Math.abs(r.gap.nominalMm - 0.15) < 1e-3, 'edge gap uses both widths: ' + r.gap.nominalMm);
});

test('differential pair UI is wired in index.html, app-sim-diff.js and the studio', () => {
  const root = path.join(__dirname, '..', 'www');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(root, 'app-sim-diff.js'), 'utf8');
  const studio = fs.readFileSync(path.join(root, 'app-sim-studio.js'), 'utf8');
  const help = fs.readFileSync(path.join(root, 'app-help.js'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'assets', 'styles.css'), 'utf8');
  for (const id of ['btnSimDiff', 'simDiffDialog', 'sdPair', 'sdNetA', 'sdNetB', 'sdFab', 'sdStack', 'sdTargetZ', 'sdTol', 'sdMaxSkew', 'sdGapLimit', 'sdGapTol', 'sdFreq', 'sdRun', 'sdCsv', 'sdHtml', 'sdReport', 'sdMsg', 'sdVerdict']) {
    assert.match(html, new RegExp(`id="${id}"`), `${id} missing from index.html`);
  }
  assert.match(html, /trace-sim-diff\.js\?v=/);
  assert.match(html, /app-sim-diff\.js\?v=/);
  assert.ok(html.indexOf('trace-sim.js') < html.indexOf('trace-sim-diff.js'));
  assert.ok(html.indexOf('app-sim.js') < html.indexOf('app-sim-diff.js'));
  assert.match(app, /TraceSimDiff\.verifyPair/);
  assert.match(app, /TraceSimDiff\.detectPairs/);
  assert.match(app, /TraceSimDiff\.reportCsv/);
  assert.match(app, /sdDrawPath/);
  assert.match(app, /sdDrawGap/);
  assert.match(app, /btnSimDiff/);
  assert.match(app, /openSimDiffDialog/);
  assert.match(studio, /id="stDiffBtn"/);
  assert.match(studio, /openSimDiffDialog/);
  assert.match(help, /simdiff:/);
  assert.match(css, /#simDiffDialog/);
  assert.match(html, /data-help="simdiff"/);
});
