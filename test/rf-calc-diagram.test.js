'use strict';
// RF calculator footprint diagrams (RayRF parity): the patch and inverted-F
// results render an inline, dimensioned top view next to the numbers.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const D = require('../www/rf-calc-diagram.js');
const P = require('../www/rf-calc-patch.js');
const I = require('../www/rf-calc-ifa.js');

const root = path.join(__dirname, '..', 'www');

test('patch top view carries W and L dimensions and scales the copper rect to the patch ratio', () => {
  const r = P.patchAntenna({ f0GHz: 2.45, er: 3.66, hMm: 1.524 });
  const svg = D.patchTopView(r);
  assert.match(svg, /^<svg class="st-fig" viewBox="0 0 270 190" role="img" aria-label="/);
  assert.match(svg, /aria-label="Patch antenna top view: width 40\.08 mm, length 31\.58 mm/);
  assert.match(svg, />W 40\.08 mm</);
  assert.match(svg, />L 31\.58 mm</);
  assert.match(svg, /class="st-fig-copper-line"/, 'edge feed line present');
  assert.match(svg, />feed \(edge\)</);
  const m = svg.match(/<rect class="st-fig-copper"[^>]*width="([\d.]+)" height="([\d.]+)"/);
  assert.ok(m, 'patch rect present');
  assert.ok(Math.abs((+m[1] / +m[2]) - (r.Wmm / r.Lmm)) < 0.01, 'rect keeps the W/L aspect ratio');
  assert.match(svg, /<\/svg>$/);
});

test('patch top view keeps extreme patches inside its view box', () => {
  for (const [Wmm, Lmm] of [[100, 1], [1, 100], [40, 40]]) {
    const svg = D.patchTopView({ Wmm, Lmm });
    const m = svg.match(/<rect class="st-fig-copper" x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/);
    assert.ok(m, `rect for ${Wmm}x${Lmm}`);
    const [x, y, w, h] = m.slice(1).map(Number);
    assert.ok(x >= 0 && x + w <= 270, `rect inside width for ${Wmm}x${Lmm}`);
    assert.ok(y >= 0 && y + h <= 170, `rect above the feed label for ${Wmm}x${Lmm}`);
    assert.ok(w > 0 && h > 0, 'positive rect');
  }
});

test('inverted-F top view shows L, feed tap, cutout, H and Wt', () => {
  const r = I.ifaAntenna({ f0GHz: 2.45, er: 4.4, hSubMm: 1.6, heightMm: 3, traceWidthMm: 1 });
  const svg = D.ifaTopView(Object.assign({}, r, { heightMm: 3, traceWidthMm: 1 }));
  assert.match(svg, /^<svg class="st-fig" viewBox="0 0 270 160" role="img" aria-label="/);
  assert.match(svg, /aria-label="Inverted-F antenna top view: length 20\.73 mm, feed tap 3\.45 mm/);
  assert.match(svg, /length 20\.73 mm, feed tap 3\.45 mm from the shorted end, cutout 23\.73 by 7\.00 mm, trace width 1\.00 mm, gap to ground 3\.00 mm/);
  assert.match(svg, />L 20\.73 mm</);
  assert.match(svg, />feed 3\.45 mm</);
  assert.match(svg, />H 3\.00 mm · Wt 1\.00 mm</);
  assert.match(svg, />cutout 23\.73 × 7\.00 mm</);
  assert.match(svg, /class="st-fig-ground"/);
  assert.match(svg, /class="st-fig-cut"/);
  assert.equal((svg.match(/class="st-fig-copper"/g) || []).length, 2, 'arm and shorting strip');
  assert.match(svg, /class="st-fig-mark"/);
  assert.match(svg, /<\/svg>$/);
});

test('inverted-F top view works without the optional input-side H/Wt values', () => {
  const r = I.ifaAntenna({ f0GHz: 2.45, er: 4.4, hSubMm: 1.6, heightMm: 3, traceWidthMm: 1 });
  const svg = D.ifaTopView(r);
  assert.match(svg, />cutout 23\.73 × 7\.00 mm</);
  assert.ok(!svg.includes('H 3.00 mm · Wt'));
  assert.ok(!svg.includes('undefined') && !svg.includes('NaN'));
});

test('diagrams refuse missing or non-positive dimensions', () => {
  assert.equal(D.patchTopView({}), '');
  assert.equal(D.patchTopView({ Wmm: 0, Lmm: 5 }), '');
  assert.equal(D.patchTopView({ Wmm: 10, Lmm: NaN }), '');
  assert.equal(D.ifaTopView({}), '');
  assert.equal(D.ifaTopView({ Lmm: NaN, feedOffsetMm: 1, cutoutLengthMm: 23, cutoutWidthMm: 7 }), '');
  assert.equal(D.ifaTopView({ Lmm: 20, feedOffsetMm: 0, cutoutLengthMm: 23, cutoutWidthMm: 7 }), '');
});

test('the studio loads the diagram module and embeds the figures in both antenna outputs', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.ok(html.includes('<script src="rf-calc-diagram.js?v=20261218a"></script>'), 'index.html loads the diagram module');
  assert.ok(html.indexOf('rf-calc-diagram.js') < html.indexOf('app-sim-studio.js'), 'diagram module loads before the studio');
  const studio = fs.readFileSync(path.join(root, 'app-sim-studio.js'), 'utf8');
  assert.ok(studio.includes('RfCalcDiagram.patchTopView(r)'));
  assert.ok(studio.includes('RfCalcDiagram.ifaTopView(Object.assign({}, r, { heightMm, traceWidthMm }))'));
  assert.ok(studio.includes('fw.className = \'st-fig-wrap\''));
  const css = fs.readFileSync(path.join(root, 'assets', 'sim-studio.css'), 'utf8');
  assert.ok(css.includes(':is(#simStudio, #rfCalcWin) .st-calc .st-fig {'));
  assert.ok(css.includes(':is(#simStudio, #rfCalcWin) .st-fig-copper {'));
});
