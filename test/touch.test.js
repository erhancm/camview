'use strict';
// Touch plumbing that lives in the markup and CSS: the viewport, the drawer
// buttons, and the rules that keep the page from stealing canvas gestures.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const WWW = path.join(__dirname, '..', 'www');
const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(WWW, 'assets', 'styles.css'), 'utf8');
const ribbonCss = fs.readFileSync(path.join(WWW, 'assets', 'ribbon.css'), 'utf8');
const studioCss = fs.readFileSync(path.join(WWW, 'assets', 'sim-studio.css'), 'utf8');
const exportJs = fs.readFileSync(path.join(WWW, 'app-export.js'), 'utf8');

test('the page declares a mobile viewport', () => {
  assert.match(html, /<meta name="viewport" content="width=device-width, initial-scale=1/);
});

test('the 2D canvas owns its gestures', () => {
  assert.match(css, /#cv \{[^}]*touch-action: none/);
  assert.match(css, /#glcv \{[^}]*touch-action: none/);
});

test('the side panes have drawer buttons and a backdrop', () => {
  assert.match(html, /id="mobLeft"/);
  assert.match(html, /id="mobRight"/);
  assert.match(html, /id="drawerBackdrop"/);
});

test('the gesture module loads before the canvas code', () => {
  const g = html.indexOf('gestures.js');
  const ui = html.indexOf('app-ui.js');
  assert.ok(g > 0 && ui > 0 && g < ui, 'gestures.js must come before app-ui.js');
});

test('finger-size rules exist for touch screens', () => {
  assert.match(css, /@media \(pointer: coarse\)/);
  assert.match(css, /@media \(max-width: 900px\)/);
  assert.match(css, /\.drawerOpen/);
});

test('an open side drawer hides the Layers / Properties buttons it covers', () => {
  assert.match(css, /#main:has\(\.drawerOpen\) \.mobPane \{ display: none; \}/);
});

test('phone-width ribbon panels wrap instead of overflowing the peek panel', () => {
  assert.match(ribbonCss, /#ribbon\.peek \.rb-panel\.on \.rb-items \{ flex-wrap: wrap; \}/);
  assert.match(ribbonCss, /#ribbon\.peek \.rb-panel\.on \.rb-group \{[^}]*max-width: 100%/);
});

test('phone-width ribbon tabs wrap so the contextual 3D / Panel tabs stay reachable', () => {
  const block = ribbonCss.slice(ribbonCss.indexOf('@media (max-width: 900px) {\n  /* Wrap the tabs'));
  assert.match(block, /\.rb-tabs \{[^}]*flex-wrap: wrap/);
  assert.match(block, /\.rb-tablist \{[^}]*flex-wrap: wrap/);
  assert.match(block, /#ribbon\.peek \.rb-body \{[^}]*top: var\(--rbTabsH, 44px\)/);
  const ribbonJs = fs.readFileSync(path.join(WWW, 'app-ribbon.js'), 'utf8');
  assert.match(ribbonJs, /ribbon\.style\.setProperty\('--rbTabsH', tabs\.offsetHeight \+ 'px'\)/);
});

test('visible file inputs use the dark dialog button style and fit the status hints', () => {
  assert.match(css, /input\[type=file\]::file-selector-button \{[^}]*background: #3c3c3c/);
  assert.match(css, /#help, #help3d \{[^}]*text-overflow: ellipsis/);
});

test('the feature guide stacks its topic list above the text on a phone', () => {
  assert.match(ribbonCss, /@media \(max-width: 700px\) \{\s*\.hd-main \{ flex-direction: column; \}/);
  assert.match(ribbonCss, /\.hd-nav \{[^}]*max-height: 34%/);
});

test('the export dialog body scrolls on a phone instead of clipping the layer rows', () => {
  const block = css.slice(css.indexOf('@media (max-width: 760px) {\n  /* the export dialog on a phone'));
  assert.match(block, /#exportDialog \.expBody \{ overflow-y: auto; \}/);
});

test('the colour dialog is labelled as a dialog for assistive tech', () => {
  assert.match(html, /<div id="dlgColors"[^>]*role="dialog"[^>]*aria-labelledby="dcHeading"/);
});

test('the export layer rows fit on a phone: two equal columns, no source-file column', () => {
  const block = css.slice(css.indexOf('@media (max-width: 760px) {\n  /* the export dialog on a phone'));
  assert.match(block, /#expRows \{ grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1fr\); column-gap: 10px; \}/);
  assert.match(block, /#expRows \.expIn \.src \{ display: none; \}/);
  // the output label track can shrink, so the file-name field stays in the dialog
  assert.match(exportJs, /gridTemplateColumns = '10px 10px minmax\(0, 1fr\)'/);
});

test('the RF studio header wraps and its results stack on a phone', () => {
  assert.match(studioCss, /#simStudio \.st-top \{ height: auto; flex-wrap: wrap; padding: 8px 10px; gap: 6px 10px; \}/);
  assert.match(studioCss, /#simStudio \.st-top-target \{ order: 3; flex: 1 1 220px; \}/);
  assert.match(studioCss, /@container st \(max-width: 600px\) \{[\s\S]*?#simStudio \.st-hero \{ grid-template-columns: minmax\(0, 1fr\); \}/);
});

test('phone users can open the studio setup as a slide-up sheet', () => {
  assert.match(studioCss, /#simStudio \.st-setup-btn, #simStudio \.st-sheet-bar, #simStudio \.st-sheet-scrim \{ display: none; \}/);
  const block = studioCss.slice(studioCss.indexOf('@container st (max-width: 720px) {\n  #simStudio .st-body'));
  assert.match(block, /#simStudio \.st-setup-btn \{ display: inline-flex/);
  assert.match(block, /#simStudio \.st-left \{[\s\S]*?transform: translateY\(102%\); visibility: hidden;/);
  assert.match(studioCss, /#simStudio\.setupOpen \.st-left \{ transform: none; visibility: visible; \}/);
  assert.match(studioCss, /#simStudio\.setupOpen \.st-sheet-scrim \{ display: block; \}/);
  const studio = fs.readFileSync(path.join(WWW, 'app-sim-studio.js'), 'utf8');
  assert.ok(studio.includes('id="stSetupToggle"'), 'top bar has the setup button');
  assert.ok(studio.includes('id="stSetupPanel"'), 'setup panel has an id for aria-controls');
  assert.match(studio, /function stSheet\(on\) \{/);
});

test('the 3D full-wave Run button is not squeezed beside its description', () => {
  assert.match(css, /\.sim3d-actions \{[^}]*flex: 0 0 auto;/);
  const block = studioCss.slice(studioCss.indexOf('@container st (max-width: 600px) {'));
  assert.match(block, /#simStudio \.sim3d-head \{ flex-direction: column;/);
  assert.match(block, /#simStudio \.sim3d-actions \{ width: 100%; padding-top: 0; \}/);
  assert.match(block, /#simStudio \.sim3d-actions \.sim-primary \{ flex: 1 1 auto; \}/);
});

test('the one-time gesture hint is in the canvas and can be dismissed', () => {
  assert.match(html, /id="touchHint"[^>]*hidden/);
  assert.match(html, /id="touchHintX"/);
  assert.match(css, /#touchHint \{[^}]*pointer-events: none/);
  assert.match(css, /#touchHint button \{[^}]*pointer-events: auto/);
});

test('onLongPress fires once, and a moving finger or a mouse cancels it', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const G = (() => {
    const context = vm.createContext({ window: {}, performance, setTimeout, clearTimeout });
    vm.runInContext(fs.readFileSync(path.join(WWW, 'gestures.js'), 'utf8'), context);
    return context.window.Gestures;
  })();
  const handlers = {};
  const el = { addEventListener: (name, fn) => { (handlers[name] = handlers[name] || []).push(fn); } };
  const fire = (name, event) => (handlers[name] || []).forEach(fn => fn(event));
  let fired = 0;
  G.onLongPress(el, () => fired++, { delay: 500, slop: 8 });

  fire('pointerdown', { pointerType: 'touch', clientX: 10, clientY: 10, target: 'cell' });
  t.mock.timers.tick(499);
  assert.equal(fired, 0);
  t.mock.timers.tick(1);
  assert.equal(fired, 1);

  fire('pointerdown', { pointerType: 'touch', clientX: 10, clientY: 10 });
  fire('pointermove', { clientX: 40, clientY: 10 });
  t.mock.timers.tick(600);
  assert.equal(fired, 1, 'a moving finger is a drag, not a long press');

  fire('pointerdown', { pointerType: 'mouse', clientX: 0, clientY: 0 });
  t.mock.timers.tick(600);
  assert.equal(fired, 1, 'the mouse uses the context menu instead');
});
