'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const SIM = require('../www/trace-sim.js');
const SU = require('../www/board3d-stackup.js');
const SD = require('../www/stackup-designer.js');
const TYPES = require('../www/trace-sim-types.js');
const CUT = require('../www/trace-sim-cutout.js');

const root = path.join(__dirname, '..', 'www');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');

function traceItem(L, pts, w, net) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < pts.length; i += 2) { x0 = Math.min(x0, pts[i]); x1 = Math.max(x1, pts[i]); y0 = Math.min(y0, pts[i + 1]); y1 = Math.max(y1, pts[i + 1]); }
  const h = w / 2;
  return { t: 'poly', L, pts, w, cls: 'trace', net, fill: false, bb: [x0 - h, y0 - h, x1 + h, y1 + h] };
}
function model4(items) {
  const layers = {};
  for (let k = 1; k <= 4; k++) layers[k] = { num: k, copper: true, name: 'L' + k, type: 'ROUTING' };
  layers.BOARD = { num: 'BOARD', pseudo: true };
  layers.DRILL = { num: 'DRILL', pseudo: true };
  return { units: 1, unit: 'mm', maxLayer: 4, layers, items, nets: { N1: { name: 'N1', pins: new Set(), bb: [0, 0, 50, 50] } }, parts: {} };
}

test('studio modules are present and wired in index.html', () => {
  for (const f of ['app-sim-studio.js', 'app-stackup-studio.js', 'sim-viz-fields.js', 'sim-viz-radiation.js', 'sim-viz-charts.js',
    'pcb-materials.js', 'trace-sim-types.js', 'trace-sim-cutout.js', 'trace-sim-waveguide.js', 'stackup-designer.js', 'sim-notices.js']) {
    assert.ok(fs.existsSync(path.join(root, f)), f + ' exists');
  }
  const html = read('index.html');
  for (const f of ['app-sim-studio.js', 'app-stackup-studio.js', 'sim-viz-fields.js', 'sim-viz-radiation.js', 'sim-viz-charts.js',
    'pcb-materials.js', 'trace-sim-types.js', 'trace-sim-cutout.js', 'trace-sim-waveguide.js', 'stackup-designer.js', 'sim-notices.js', 'assets/sim-studio.css']) {
    assert.ok(html.includes(f), 'index.html loads ' + f);
  }
  const studio = read('app-sim-studio.js');
  assert.ok(html.indexOf('sim-notices.js') < html.indexOf('app-sim-studio.js'), 'notices module loads before the studio');
  assert.ok(studio.includes('id="stNotices"') && studio.includes('stDismissNotice'), 'studio renders dismissible notices');
  for (const id of ['simStudio', 'stFieldCanvas', 'stWgCanvas', 'stRad3d', 'stCutApply', 'stStackEdit', 'stLineType', 'stTables', 'stBanner']) {
    if (id === 'stBanner') continue;
    assert.ok(studio.includes('id="' + id + '"') || studio.includes("'" + id + "'"), 'studio has ' + id);
  }
  const stack = read('app-stackup-studio.js');
  assert.ok(stack.includes('openStackupStudio'));
  assert.ok(stack.includes('sssMatList'));
  assert.ok(html.includes('openSimDialog()') || read('app-sim.js').includes('stOpenStudio'), 'simulate button routes to the studio');
  assert.ok(read('app-sim.js').includes('stOpenStudio'));
});

test('manual transmission-line override changes the 2D solver model', () => {
  const M = model4([traceItem(1, [0, 0, 20, 0], 0.3, 'N1')]);
  const stack = SU.pick('jlcpcb', 4);
  const base = SIM.simulate({ model: M, stackup: stack, net: 'N1', fmin: 1e6, fmax: 3e9, points: 20 });
  const cpwg = SIM.simulate({ model: M, stackup: stack, net: 'N1', fmin: 1e6, fmax: 3e9, points: 20, lineType: 'cpwg', lineParams: { gap: 0.2 } });
  assert.equal(base.crossSections[0].type, 'microstrip');
  assert.equal(cpwg.crossSections[0].type, 'cpwg');
  assert.ok(Number.isFinite(cpwg.crossSections[0].z0));
  assert.notEqual(cpwg.crossSections[0].z0.toFixed(1), base.crossSections[0].z0.toFixed(1));
  const lin = SIM.simulate({ model: M, stackup: stack, net: 'N1', fmin: 1e6, fmax: 3e9, points: 5, sweepLog: false, dispersion: false });
  const sw = lin.sweep.freq;
  assert.ok(Math.abs((sw[1] - sw[0]) - (sw[2] - sw[1])) < 1, 'linear sweep spacing');
  assert.equal(lin.dispersion, false);
});

test('stackup designer + material library + type catalogue interoperate', () => {
  const s = SD.fromMaterial('ro4350b', { copperLayers: 2, thicknessMm: 0.508 });
  assert.equal(s.copper, 2);
  assert.ok(s.layers[1].er < 4 && s.layers[1].er > 2.5);
  const fw = SD.findWidth({ stackup: s, designLayer: 1, targetZ: 50, quality: 0.4 });
  assert.ok(fw.converged);
  assert.ok(Math.abs(fw.z0 - 50) < 1.2);
  assert.ok(TYPES.solvable('cpwg') && TYPES.solvable('microstrip') && !TYPES.solvable('siw'));
  assert.ok(TYPES.list().length >= 20);
});

test('cutout module isolates a trace from a larger board', () => {
  const M = model4([traceItem(1, [0, 0, 20, 0], 0.3, 'N1'), traceItem(1, [0, 30, 20, 30], 0.3, 'N2')]);
  const out = CUT.isolateTarget(M, { net: 'N1' }, 3);
  assert.ok(out.model && Array.isArray(out.model.items));
  assert.ok(out.summary.kept >= 1 && out.summary.removed >= 1);
  const rb = out.summary.rectMm;
  assert.ok(rb[2] - rb[0] > 20 && rb[3] - rb[1] > 6);
});

test('radion/field/waveguide modules expose their documented APIs', () => {
  assert.ok(require('../www/sim-viz-fields.js').solveSection);
  assert.ok(require('../www/sim-viz-radiation.js').normalizeFarField);
  assert.ok(require('../www/trace-sim-waveguide.js').rectModes);
});

test('sim-worker runs TraceSim.simulate and reports errors back', () => {
  const vm = require('node:vm');
  const received = [];
  const ctx = {
    console, performance,
    self: { location: { search: '' }, postMessage: m => received.push(m) },
  };
  ctx.importScripts = (...files) => {
    const api = {
      'trace-sim-cross.js': 'TraceSimCross', 'trace-sim-coupled.js': 'TraceSimCoupled',
      'trace-sim-line.js': 'TraceSimLine', 'trace-sim-via.js': 'TraceSimVia',
      'board3d-stackup.js': 'Board3DStackup', 'trace-sim.js': 'TraceSim',
    };
    for (const f of files) {
      const name = String(f).split('?')[0];
      assert.ok(api[name], 'worker imports ' + name);
      ctx[api[name]] = require(path.join(root, name));
    }
  };
  vm.runInNewContext(read('sim-worker.js'), ctx);
  const M = model4([traceItem(1, [0, 0, 10, 0], 0.3, 'N1')]);
  const stack = SU.pick('generic', 4);
  ctx.self.onmessage({ data: { cmd: 'simulate', id: 11, args: { model: M, stackup: stack, net: 'N1', fmin: 1e6, fmax: 1e9, points: 3 } } });
  assert.equal(received.length, 1);
  assert.equal(received[0].id, 11);
  assert.equal(received[0].ok, true);
  assert.equal(received[0].result.net, 'N1');
  ctx.self.onmessage({ data: { cmd: 'simulate', id: 12, args: { model: M, stackup: stack, net: 'missing', fmin: 1e6, fmax: 1e9, points: 3 } } });
  assert.equal(received.length, 2);
  assert.equal(received[1].ok, false);
  assert.match(received[1].error, /no routed trace/i);
  ctx.self.onmessage({ data: { cmd: 'other', id: 13 } });
  assert.equal(received.length, 2, 'unknown commands are ignored');
});

test('studio posts the solve to the worker and keeps a synchronous fallback', () => {
  const studio = read('app-sim-studio.js');
  assert.ok(studio.includes("new Worker(stSimWorkerUrl())"), 'studio starts the worker');
  assert.ok(studio.includes('stSimModel('), 'studio strips layer DOM refs before posting');
  assert.ok(studio.includes('TraceSim.simulate(args)'), 'page-thread fallback is kept');
  assert.ok(studio.includes('simCancelled'), 'closing the dialog cancels the job');
  const three = read('app-sim-3d.js');
  assert.ok(three.includes('stOpening'), '3D mesh estimate is skipped while the studio opens on a 2D tab');
});

test('studio tables scroll sideways on phones instead of clipping their right columns', () => {
  const studio = read('app-sim-studio.js');
  const css = read('assets/sim-studio.css');
  const tables = studio.split('<table class="st-table">').length - 1;
  assert.ok(tables >= 3, 'studio renders the result tables');
  const wrapped = studio.split('<div class="st-table-wrap"><table class="st-table">').length - 1;
  assert.equal(wrapped, tables, 'every result table sits in a scroll wrapper');
  assert.ok(css.includes('#simStudio .st-table-wrap { max-width: 100%; overflow-x: auto;'), 'wrapper scrolls horizontally');
});

test('Stackup Studio stacks its panes before the layer table clips and never hides the impedance solver', () => {
  const css = read('assets/sim-studio.css');
  assert.ok(!css.includes('#stackupStudio .sss-pane:last-child { display: none; }'), 'summary/solver pane is not removed at tablet widths');
  assert.ok(css.includes('#stackupStudio .sss-body { grid-template-columns: 210px minmax(0, 1fr) 250px; }'), 'tablet keeps all three panes');
  assert.ok(css.includes('#stackupStudio .sss-body {\n    display: flex; flex-direction: column; flex: 1 1 auto; height: auto;'), 'phone stacks the panes in one scroll column');
  assert.ok(css.includes('#stackupStudio .sss-center { order: 1; }'), 'layer editor first on a phone');
  assert.ok(css.includes('#stackupStudio .sss-pane:last-child { order: 3; border-left: 0; }'), 'impedance solver reachable last');
  assert.ok(css.includes('#stackupStudio .sss-table .ops button { min-width: 26px; min-height: 26px;'), 'row buttons are touch sized');
  const markup = read('app-stackup-studio.js');
  assert.ok(markup.includes('aria-label="Stackup summary and impedance"'), 'solver pane stays in the dialog markup');
});

test('narrow studio keeps the 3D full-wave cards and tab strip readable', () => {
  const css = read('assets/sim-studio.css');
  assert.ok(css.includes('@container st (min-width: 721px) and (max-width: 1060px)'), 'two-column studio range gets its own breakpoint');
  assert.ok(css.includes('#simStudio .sim-cards { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }'), 'four result cards become an even 2×2 grid instead of wrapping 3 + 1');
  assert.ok(css.includes('#simStudio .sim-card { min-width: 0; }'), 'cards may shrink in the grid');
  assert.ok(css.includes('@container st (max-width: 1280px)'), 'tab strip breakpoint above the width where ten tabs fit');
  assert.ok(css.includes('#simStudio .st-tabs { height: auto; min-height: 42px; flex-wrap: wrap; padding-top: 4px; overflow-x: visible; }'), 'studio tabs wrap into view instead of scrolling invisibly');
});

test('narrow studio header gives the target picker a full row and the overview preview fits', () => {
  const css = read('assets/sim-studio.css');
  assert.ok(css.includes('@container st (max-width: 1160px)'), 'header wraps where the target label no longer fits');
  const start = css.indexOf('@container st (max-width: 1160px)');
  const block = css.slice(start, css.indexOf('@container st (max-width: 720px)', start));
  assert.match(block, /\.st-top \.st-top-target \{ order: 4; flex: 1 1 100%; \}/, 'target picker gets its own full row');
  assert.match(css, /#simStudio\[open\] \{ display: flex; flex-direction: column; container: st \/ inline-size; \}/, 'the open studio is a flex column and the container the breakpoints query');
  assert.match(css, /#simStudio \.st-body \{[^}]*flex: 1 1 auto; min-height: 0; \}/, 'body takes the height left by the (wrapped) header');
  assert.ok(css.includes('#simStudio .st-hero > .st-panelbox { align-self: start; position: sticky; top: 0; }'), 'cross-section preview hugs its content and stays in view');
});

test('setup sidebar fields stack their labels above full-width controls', () => {
  const css = read('assets/sim-studio.css');
  assert.match(css, /#simStudio \.st-grid2 \{ display: grid; grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/);
  assert.match(css, /#simStudio \.st-left \.st-grid2 > label \{ flex-direction: column; align-items: stretch; justify-content: flex-start; gap: 3px; min-width: 0; \}/);
  assert.match(css, /#simStudio \.st-left \.st-grid2 > label\.st-check \{ flex-direction: row; align-items: center; \}/);
  assert.match(css, /#simStudio \.st-left \.st-grid2 > label > input:not\(\[type=checkbox\]\),\n#simStudio \.st-left \.st-grid2 > label > select \{ width: 100%; min-width: 0; flex: 0 0 auto; \}/);
  assert.ok(read('app-sim-studio.js').includes('class="st-check"'), 'checkbox rows opt out of the stacked layout');
});

test('Stackup Studio desktop table fits its wrapper without horizontal scrolling', () => {
  const css = read('assets/sim-studio.css');
  const markup = read('app-stackup-studio.js');
  assert.ok(markup.includes('<div class="sss-table-wrap">'), 'layer table has a named scroll wrapper');
  assert.ok(css.includes('#stackupStudio .sss-table-wrap { overflow: auto; }'));
  assert.ok(css.includes('@media (max-width: 1264px)'), 'three compact panes only where the table fits');
  assert.ok(css.includes('@media (max-width: 1179px)'), 'narrower desktops stack the panes instead of clipping the delete button');
  assert.ok(css.includes('#stackupStudio .sss-table select { max-width: 140px; padding: 3px 4px; }'));
  assert.ok(css.includes('#stackupStudio .sss-table input[type=number] { width: 60px; padding: 3px 5px; }'));
});

test('RF Studio docks beside the board and shows each notice once (RF UX 3c)', () => {
  const dock = read('app-sim-dock.js');
  const studio = read('app-sim-studio.js');
  const cards = read('sim-calc-cards.js');
  const html = read('index.html');
  assert.ok(html.indexOf('app-sim-dock.js') > 0 && html.indexOf('app-sim-dock.js') < html.indexOf('app-sim-studio.js'), 'dock module loads before the studio');
  assert.match(dock, /dlg\.show\(\)/, 'docked studio is non-modal');
  assert.match(dock, /dlg\.showModal\(\)/, 'narrow windows keep the modal');
  assert.match(studio, /stDockShow\(dlg\)/);
  assert.match(studio, /class="st-notice-x" data-notice-id=/, 'overview warnings carry their dismiss button');
  assert.match(cards, /const all = calcNoticeList\(\);/, 'rail card lists calculator notices only');
  assert.ok(!/Isolate cut-out|Target &amp; isolation/.test(studio), 'one name: cut-out');
  assert.ok(studio.includes('>Make cut-out</button>'));
});
