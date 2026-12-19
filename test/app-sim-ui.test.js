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

test('RF ribbon follows the sign-off flow: RF nets, Stackup, Verify, Design tools, Report', () => {
  const panel = html.slice(html.indexOf('data-rpanel="simulate"'), html.indexOf('data-rpanel="thermal"'));
  const groups = [...panel.matchAll(/class="rb-glabel">([^<]+)</g)].map(m => m[1]);
  assert.deepEqual(groups, ['RF nets', 'Stackup', 'Verify', 'Design tools', 'Report', 'Help']);
  for (const id of ['btnSimulate', 'btnRfAddSel', 'btnRfNets', 'btnRfStackup', 'btnSimBatch', 'btnNoburf', 'btnRfCalc', 'btnRfSignoff', 'btnRfPdf', 'btnRfCsv']) {
    assert.match(panel, new RegExp(`id="${id}"`), id);
    assert.match(js, new RegExp(`\\$\\('${id}'\\)`), id + ' is wired');
  }
  assert.doesNotMatch(html, /id="simOptsNote"/);
  assert.match(html, />RF<\/button>/, 'tab is called RF');
});

test('Thermal tab is hidden until it does something', () => {
  assert.match(html, /data-rtab="thermal"[^>]*hidden/);
  assert.match(html, /data-rpanel="thermal"[^>]*hidden/);
});

test('board right-click: general items, with RF as its own section', () => {
  assert.match(html, /<div id="boardCtx" role="menu"/);
  assert.doesNotMatch(html, /id="simCtx"/);
  const vm = require('vm');
  const ctx = {
    $: () => null, cv: { addEventListener() {} }, document: { addEventListener() {} }, window: { addEventListener() {} },
    state: {}, view: { side: 'top' }, panelOn: false,
    D: { nets: { GND: {} }, layers: { 1: { num: 1, name: 'Top' } } },
    rfnList: () => [{ net: 'GND' }], RfNets: { find: (l, n) => l.find(x => x.net === n) }, simTraceLike: () => true,
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(WWW, 'app-ctx.js'), 'utf8') + ';this.items = boardContextItems;', ctx);
  const keys = h => Array.from(ctx.items(h), r => r[0]); // host-realm array for deepEqual
  assert.deepEqual(keys({ item: { L: 1, net: 'GND' } }), ['props', 'zoom', 'net', 'hide', 'measure', 'copy', '-', 'studio', 'add', 'check']);
  assert.equal(ctx.items({ item: { L: 1, net: 'GND' } }).find(r => r[0] === 'add')[2].disabled, true, 'a listed net cannot be added again');
  assert.deepEqual(keys(null), ['fit', 'flip', 'measure', 'copy', '-', 'check']);
  ctx.panelOn = true;
  assert.deepEqual(keys(null), ['fit', 'flip', 'measure', 'copy'], 'no RF items in Panel mode');
});

test('RF calculators live in their own window, not the Studio rail', () => {
  const win = fs.readFileSync(path.join(WWW, 'app-sim-calcwin.js'), 'utf8');
  assert.match(win, /id = 'rfCalcWin'/);
  for (const id of ['stNoticesCard', 'stCalcHistCard']) assert.match(win, new RegExp(id));
  assert.match(win, /#simStudio \.st-calc/);
  const order = [...html.matchAll(/<script src="(app-sim[^"?]*)/g)].map(m => m[1]);
  assert.ok(order.indexOf('app-sim-calcwin.js') > order.indexOf('app-sim-studio.js'), 'loads after the Studio builds its markup');
  const css = fs.readFileSync(path.join(WWW, 'assets', 'sim-studio.css'), 'utf8');
  assert.match(css, /:is\(#simStudio, #rfCalcWin\) \.st-calc \.out/);
});

test('classic RF dialog and its hidden state block are gone; RF Studio owns the controls', () => {
  assert.doesNotMatch(html, /id="simDialog"/);
  assert.doesNotMatch(js, /openSimDialog|simShowTab|simStartBatch|runSimulation/);
  assert.doesNotMatch(html, /id="simState"|id="simTarget"/);
  assert.match(js, /let simTargetIdx = -1/);
  assert.match(js, /coupleGapMm/);
  assert.match(js, /deembedMm/);
  assert.match(js, /couplePair/);
  const studio = fs.readFileSync(path.join(WWW, 'app-sim-studio.js'), 'utf8');
  assert.doesNotMatch(studio, /stOpenClassic|stClassicOpen/);
  assert.match(studio, /id="stPrint"/, 'RF Studio prints the report (PDF)');
  assert.match(studio, /<div id="st3dHost"><div id="sim3dPanel"><\/div><\/div>/, '3D panel lives in the Full-wave tab');
});

test('RF tab offers the check results as CSV', () => {
  assert.match(html, /id="rfcCsv"/);
  const rfc = fs.readFileSync(path.join(WWW, 'app-sim-rfcheck.js'), 'utf8');
  assert.match(rfc, /RfCheck\.csvText\(rfcResults\.rows\)/);
});

test('3D full-wave is part of RF Studio, not a separate NobuRF window', () => {
  const studio = fs.readFileSync(path.join(WWW, 'app-sim-studio.js'), 'utf8');
  const js3 = fs.readFileSync(path.join(WWW, 'app-sim-3d.js'), 'utf8');
  for (const id of ['st3dSolver', 'st3dCell', 'st3dAirXy', 'st3dAirBelow', 'st3dAirAbove', 'st3dAccuracy']) {
    assert.match(studio, new RegExp(`id="${id}"`), `${id} missing from RF Studio`);
    assert.match(js3, new RegExp(`'${id}'`), `${id} not read by app-sim-3d.js`);
  }
  assert.match(js3, /window\.sim3dReadSettings = readSettings/);
  assert.doesNotMatch(js, /window\.open\('\/noburf\//, 'app-sim.js must not open the NobuRF workbench');
  assert.match(js3, /id="sim3dRun"/);
  assert.match(js3, /\/noburf\/camview\.html/, 'the bridge page is embedded in CAMView');
  assert.match(js3, /TraceSimNoburf\.buildProject/);
  assert.match(js3, /sim3dTouchstone/);
  assert.match(html, /app-sim-3d\.js\?v=/);
});

test('manual ports and topology controls exist; the quick stackup editor is gone', () => {
  for (const id of ['simStackDialog', 'ssTable', 'ssApply', 'simFab', 'simStack']) assert.doesNotMatch(html, new RegExp(`id="${id}"`), `${id} should be gone`);
  const studio = fs.readFileSync(path.join(WWW, 'app-sim-studio.js'), 'utf8');
  for (const id of ['X', 'Y', 'Layer', 'Ref', 'Z']) assert.match(studio, new RegExp(`id="stP\\$\\{n\\}${id}"`), `port ${id} missing from RF Studio`);
  for (const id of ['stP2On', 'stPortsNote']) assert.match(studio, new RegExp(`id="${id}"`), `${id} missing from RF Studio`);
  assert.doesNotMatch(html, /id="simP1X"|id="simTopologyNote"/, 'the hidden port copy is gone');
  assert.match(js, /customStacks/);
  assert.match(js, /simPortsForBuild/);
  assert.doesNotMatch(js, /openSimStackEditor|ssApplyEdit/);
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
