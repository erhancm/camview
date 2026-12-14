'use strict';
// RF simulation UI markup invariants: the new ribbon/dialog controls exist in
// index.html and the ids match the wiring in app-sim.js (string checks only).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const WWW = path.join(__dirname, '..', 'www');
const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
const js = fs.readFileSync(path.join(WWW, 'app-sim.js'), 'utf8');

test('ribbon has the all-nets batch button and options note', () => {
  assert.match(html, /id="btnSimBatch"/);
  assert.match(html, /id="simOptsNote"/);
  assert.match(html, /id="btnSimulate"/);
  assert.match(html, /id="btnNoburf"/);
  assert.match(js, /\$\('btnSimBatch'\)/);
  assert.match(js, /\$\('simOptsNote'\)/);
});

test('dialog options have coupled-pair and de-embed controls', () => {
  for (const id of ['simCouple', 'simGap', 'simDeembed']) {
    assert.match(html, new RegExp(`id="${id}"`), `${id} missing from index.html`);
    assert.match(js, new RegExp(`\\$\\('${id}'\\)`), `${id} not wired in app-sim.js`);
  }
  assert.match(html, /id="simCouple"[^>]*>/);
  assert.match(js, /coupleGapMm/);
  assert.match(js, /deembedMm/);
  assert.match(js, /couplePair/);
});

test('batch results panel controls exist and are wired', () => {
  for (const id of ['simBatch', 'simBatchPanel', 'simBatchMsg', 'simBatchSort', 'simBatchCsv', 'simBatchCancel', 'simBatchTable']) {
    assert.match(html, new RegExp(`id="${id}"`), `${id} missing from index.html`);
    assert.match(js, new RegExp(`\\$\\('${id}'\\)`), `${id} not wired in app-sim.js`);
  }
  assert.match(js, /simBatchCsvText/);
  assert.match(js, /simBatchLoadNet/);
  assert.match(js, /TraceSim\.simulate/);
});

test('report supports optional validity, coupling, via and discontinuity sections', () => {
  assert.match(js, /r\.validity/);
  assert.match(js, /r\.coupling/);
  assert.match(js, /r\.vias/);
  assert.match(js, /r\.discontinuities/);
  assert.match(js, /r\.deembedMm/);
  assert.match(js, /kind === 'xtalk'/);
  assert.match(js, /simChartKeys/);
});

test('script tags still load trace-sim before app-sim with cache-bust tokens', () => {
  const ts = html.match(/trace-sim\.js\?v=([\w]+)/);
  const sim = html.match(/app-sim\.js\?v=([\w]+)/);
  const help = html.match(/app-help\.js\?v=([\w]+)/);
  assert.ok(ts && sim && help, 'missing ?v= tokens');
  assert.ok(html.indexOf('trace-sim.js') < html.indexOf('app-sim.js'));
});
