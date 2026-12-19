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

test('3D full-wave is part of the dialog, not a separate NobuRF window', () => {
  assert.match(html, /id="sim3dPanel"/);
  assert.match(html, /data-sim-tab="fullwave"/);
  for (const id of ['sim3dSolver', 'sim3dCell', 'sim3dAirXy', 'sim3dAirBelow', 'sim3dAirAbove', 'sim3dAccuracy']) {
    assert.match(html, new RegExp(`id="${id}"`), `${id} missing from index.html`);
  }
  const js3 = fs.readFileSync(path.join(WWW, 'app-sim-3d.js'), 'utf8');
  assert.doesNotMatch(js, /window\.open\('\/noburf\//, 'app-sim.js must not open the NobuRF workbench');
  assert.match(js3, /id="sim3dRun"/);
  assert.match(js3, /\/noburf\/camview\.html/, 'the bridge page is embedded in CAMView');
  assert.match(js3, /TraceSimNoburf\.buildProject/);
  assert.match(js3, /sim3dTouchstone/);
  assert.match(html, /app-sim-3d\.js\?v=/);
});

test('stackup editor, manual ports and topology controls exist', () => {
  for (const id of ['simStackEdit', 'simStackDialog', 'ssTable', 'ssApply', 'simP1X', 'simP1Y', 'simP1Layer', 'simP1Ref', 'simP1Z', 'simP2X', 'simP2Y', 'simP2Layer', 'simP2Ref', 'simP2Z', 'simP2On', 'simPortsAuto', 'simPortsNote', 'simTopologyNote', 'simStackTotal']) {
    assert.match(html, new RegExp(`id="${id}"`), `${id} missing from index.html`);
    if (!['simStackDialog', 'ssTable', 'ssApply'].includes(id)) assert.match(js, new RegExp(`['"]${id}['"]`), `${id} not referenced in app-sim.js`);
  }
  assert.match(js, /customStacks/);
  assert.match(js, /simPortsForBuild/);
  assert.match(js, /openSimStackEditor/);
  assert.match(js, /simUpdateTopology/);
  const js3 = fs.readFileSync(path.join(WWW, 'app-sim-3d.js'), 'utf8');
  assert.match(js3, /ports: typeof simPortsForBuild/);
});

test('the bridge build and iframe policy are wired', () => {
  const docker = fs.readFileSync(path.join(__dirname, '..', 'Dockerfile'), 'utf8');
  const nginx = fs.readFileSync(path.join(__dirname, '..', 'deploy', 'nginx.conf'), 'utf8');
  const base = path.join(__dirname, '..', 'deploy', 'noburf-bridge');
  for (const f of ['camview.html', 'camview_solver.ts', 'camview.vite.config.ts']) {
    assert.ok(fs.existsSync(path.join(base, f)), `${f} missing from deploy/noburf-bridge`);
  }
  assert.match(docker, /noburf-bridge\/camview\.html/);
  assert.match(docker, /camview\.vite\.config\.ts/);
  assert.match(nginx, /frame-src 'self'/);
  assert.match(nginx, /frame-ancestors 'self'/);
  const bridge = fs.readFileSync(path.join(base, 'camview_solver.ts'), 'utf8');
  assert.match(bridge, /startSolve/);
  assert.match(bridge, /postMessage/);
});

test('script tags still load trace-sim before app-sim with cache-bust tokens', () => {
  const ts = html.match(/trace-sim\.js\?v=([\w]+)/);
  const sim = html.match(/app-sim\.js\?v=([\w]+)/);
  const help = html.match(/app-help\.js\?v=([\w]+)/);
  assert.ok(ts && sim && help, 'missing ?v= tokens');
  assert.ok(html.indexOf('trace-sim.js') < html.indexOf('app-sim.js'));
});

test('RF ribbon commands are all described, searchable and consolidated into the guide', () => {
  const help = fs.readFileSync(path.join(WWW, 'app-help.js'), 'utf8');
  const ribbon = fs.readFileSync(path.join(WWW, 'app-ribbon.js'), 'utf8');
  for (const [id, key] of [['btnSimBatch', 'simbatch'], ['btnNoburf', 'noburf'], ['btnSimHow', 'simhow']]) {
    assert.match(html, new RegExp(`id="${id}"[^>]*data-help="${key}"`), `${id} needs data-help=${key} for tips, F1 and Tell me`);
    assert.match(help, new RegExp(`\\b${key}: \\{`), `HELP.${key} missing`);
  }
  assert.match(ribbon, /\$\('btnSimHow'\)\.onclick = \(\) => openHelp\('simhow'\)/);
  assert.doesNotMatch(html, /class="rb-note wide"/, 'the long RFC paragraph belongs in the feature guide, not the ribbon');
});

test('Fields tab mode/line parameters is a single aligned key/value list', () => {
  const css = fs.readFileSync(path.join(WWW, 'assets', 'sim-studio.css'), 'utf8');
  const studio = fs.readFileSync(path.join(WWW, 'app-sim-studio.js'), 'utf8');
  assert.match(studio, /id="stFieldParams" class="st-kv-list"/);
  assert.doesNotMatch(studio, /id="stFieldParams" class="st-param-grid"/);
  assert.match(studio, /const kv = \(k, v, wrap\) =>/);
  assert.match(css, /#simStudio \.st-kv-list \{ display: block;/);
  assert.match(css, /#simStudio \.st-kv-list \.st-kv span:last-child \{[^}]*text-align: right;[^}]*white-space: nowrap;/);
  assert.match(css, /#simStudio \.st-kv-list \.st-kv\.st-kv-wrap span:last-child \{ white-space: normal; overflow-wrap: anywhere; \}/);
});
