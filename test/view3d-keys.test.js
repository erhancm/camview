'use strict';
// Keyboard look controls for the 3D view: the key map (www/view3d-keys.js),
// its 15° steps and the markup and wiring that expose it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const WWW = path.join(ROOT, 'www');
const K = require(path.join(WWW, 'view3d-keys.js'));
const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
const b3d = fs.readFileSync(path.join(WWW, 'board3d.js'), 'utf8');
const css = fs.readFileSync(path.join(WWW, 'assets', 'styles.css'), 'utf8');
const help = fs.readFileSync(path.join(WWW, 'app-help.js'), 'utf8');

test('arrows swing the camera 15° a step around the board', () => {
  // axis in camera coordinates: right = +X, up = +Y, towards the viewer = +Z
  assert.deepEqual(K.keyAction('ArrowLeft', false), { type: 'turn', axis: [0, 1, 0], angleDeg: -15 });
  assert.deepEqual(K.keyAction('ArrowRight', false), { type: 'turn', axis: [0, 1, 0], angleDeg: 15 });
  // Up lifts the camera (a negative turn about the camera's right axis), Down lowers it
  assert.deepEqual(K.keyAction('ArrowUp', false), { type: 'turn', axis: [1, 0, 0], angleDeg: -15 });
  assert.deepEqual(K.keyAction('ArrowDown', false), { type: 'turn', axis: [1, 0, 0], angleDeg: 15 });
});

test('Shift with an arrow rolls about the line of sight', () => {
  // an angle about +Z turns the picture clockwise: Right/Up clockwise, Left/Down anticlockwise
  for (const k of ['ArrowRight', 'ArrowUp']) assert.deepEqual(K.keyAction(k, true), { type: 'turn', axis: [0, 0, 1], angleDeg: 15 });
  for (const k of ['ArrowLeft', 'ArrowDown']) assert.deepEqual(K.keyAction(k, true), { type: 'turn', axis: [0, 0, 1], angleDeg: -15 });
});

test('X and Y look straight from the board’s +X / +Y end, Shift from the other end', () => {
  assert.deepEqual(K.keyAction('x', false), { type: 'axis', axis: 'x', sign: 1 });
  assert.deepEqual(K.keyAction('y', false), { type: 'axis', axis: 'y', sign: 1 });
  assert.deepEqual(K.keyAction('x', true), { type: 'axis', axis: 'x', sign: -1 });
  assert.deepEqual(K.keyAction('y', true), { type: 'axis', axis: 'y', sign: -1 });
  // Shift is read from the event, not from the key's case
  assert.deepEqual(K.keyAction('X', false), { type: 'axis', axis: 'x', sign: 1 });
});

test('every other key is left to the existing shortcuts', () => {
  for (const k of ['t', 'b', 'a', 'h', 'p', 'e', 'r', 'Escape', 'Enter', ' ', '1']) {
    assert.equal(K.keyAction(k, false), null, k);
    assert.equal(K.keyAction(k, true), null, `Shift+${k}`);
  }
});

test('the 3D canvas is an interactive application, not a picture', () => {
  const tag = html.match(/<canvas id="view"[^>]*>/);
  assert.ok(tag, 'the canvas is present');
  assert.match(tag[0], /role="application"/);
  assert.match(tag[0], /tabindex="0"/);
  assert.match(tag[0], /aria-roledescription="3D board viewer"/);
  assert.match(tag[0], /aria-label="3D view of the board"/);
  assert.match(tag[0], /aria-describedby="view3dKeys"/);
  assert.match(tag[0], /aria-keyshortcuts="[^"]*ArrowLeft[^"]*Shift\+ArrowLeft[^"]*X Y[^"]*"/);
  const keys = html.match(/<p id="view3dKeys"[^>]*>([^<]*)<\/p>/);
  assert.ok(keys, 'the key help paragraph is present');
  assert.match(keys[0], /class="sr-only"/);
  assert.match(keys[1], /15°/);
  assert.match(keys[1], /Shift/);
  assert.match(keys[1], /\+X/);
  assert.ok(html.indexOf('view3d-keys.js?v=') > 0, 'the key map is loaded by the page');
});

test('board3d.js turns the camera for those keys and shows the focus ring', () => {
  assert.match(b3d, /window\.View3dKeys/);
  assert.match(b3d, /K\.keyAction\(e\.key, e\.shiftKey\)/);
  assert.match(b3d, /canvas\.addEventListener\('keydown'/);
  assert.match(b3d, /controls\.turn\(new THREE\.Vector3\(a\.axis\[0\], a\.axis\[1\], a\.axis\[2\]\)\.applyQuaternion\(camera\.quaternion\), THREE\.MathUtils\.degToRad\(a\.angleDeg\)\)/);
  assert.match(b3d, /if \(applyKeyLook\(e\)\) e\.preventDefault\(\)/);
  assert.match(b3d, /if \(a\.type === 'turn'\) \{\s+if \(controls\.rotLocked\) return false;/);
  assert.match(b3d, /function lookAxis\(axis, sign\)/);
  assert.match(b3d, /const dir = a\.v\.clone\(\)\.multiplyScalar\(sign\)\.applyQuaternion\(_gq\)/);
  assert.match(b3d, /lookAxis: lookAxis|\blookAxis,/);
  // the canvas no longer hides its focus outline without a replacement
  assert.match(css, /#view:focus-visible \{ outline: 2px solid var\(--accent\); outline-offset: -3px; \}/);
  assert.match(css, /\.sr-only \{ position: absolute; width: 1px; height: 1px;/);
  // the help entry names the keyboard path
  assert.match(help, /the arrows swing it around the board in 15° steps, Shift\+arrows turns it about the line of sight/);
});

test('a polite live region speaks the settled view after a look key', () => {
  const live = html.match(/<p id="view3dLive"[^>]*><\/p>/);
  assert.ok(live, 'the live region is present and starts empty');
  assert.match(live[0], /class="sr-only"/);
  assert.match(live[0], /role="status"/);
  assert.match(live[0], /aria-live="polite"/);
  assert.match(live[0], /aria-atomic="true"/);
  // it sits outside the aria-hidden overlays
  assert.ok(html.indexOf('id="view3dLive"') < html.indexOf('<div id="labels" aria-hidden="true">'));

  // the same facts that feed the canvas label feed the announcement
  assert.match(b3d, /function viewAltState\(\)/);
  assert.match(b3d, /const text = V\.view3dText\(viewAltState\(\)\);/);
  // only a look key schedules it, both turn and axis steps
  assert.match(b3d, /else if \(a\.type === 'axis'\) lookAxis\(a\.axis, a\.sign\);\n  scheduleViewAnnounce\(\);\n  return true;/);
  // debounced: a fresh key replaces the pending timer, so a held key speaks once
  assert.match(b3d, /const VIEW_LIVE_DELAY = 600;/);
  assert.match(b3d, /if \(viewLiveTimer\) clearTimeout\(viewLiveTimer\);\s+viewLiveTimer = setTimeout\(announceView, VIEW_LIVE_DELAY\);/);
  // a tweened jump waits for the tween, and an unchanged view is not repeated
  assert.match(b3d, /if \(tween\) \{ viewLiveTimer = setTimeout\(announceView, 120\); return; \}/);
  assert.match(b3d, /if \(text === viewLiveText\) return;/);
  assert.match(b3d, /el\.textContent = text;/);
});

test('every view change speaks, not only the look keys', () => {
  // goTo covers T / B / A / H and the Top / Bottom / Angled buttons
  assert.match(b3d, /setCamera\(new THREE\.Vector3\(\), q, d, 1\); updateViewButtons\(\); scheduleViewAnnounce\(\); return;/);
  assert.match(b3d, /animateTo\(\{ target: new THREE\.Vector3\(\), q, dist: d, zoom: 1, flip: to \}\);\n  scheduleViewAnnounce\(\);/);
  // a gizmo axis click, and the roll button / shift-click
  assert.match(b3d, /animateTo\(\{ target: controls\.target\.clone\(\), q: quatFrom\(dir, up\), dist: camera\.position\.distanceTo\(controls\.target\), zoom: camera\.zoom, flip: flipTo \}\);\n  scheduleViewAnnounce\(\);/);
  assert.match(b3d, /animateTo\(\{ target: tween \? tween\.to\.target : controls\.target\.clone\(\), q, dist: camera\.position\.distanceTo\(controls\.target\), zoom: camera\.zoom, flip: flipTo \}\);\n  scheduleViewAnnounce\(\);/);
});

// ---- Explode slider: its value text, and the E key speaking the settled stack ----
const A = require(path.join(WWW, 'view-alt-text.js'));

test('explode value text gives the percent and the assembled/exploded state', () => {
  assert.equal(A.explodeValueText(0), '0%, assembled');
  assert.equal(A.explodeValueText(137), '137%, exploded');
  assert.equal(A.explodeValueText('400'), '400%, exploded');
  // clamped to the slider's range, and junk reads as the assembled end
  assert.equal(A.explodeValueText(999), '400%, exploded');
  assert.equal(A.explodeValueText(-5), '0%, assembled');
  assert.equal(A.explodeValueText(undefined), '0%, assembled');
  assert.equal(A.explodeValueText(12.6), '13%, exploded');
});

test('the explode slider is labelled, its output is tied to it and its value is spoken', () => {
  const rng = html.match(/<input type="range" id="rngExplode"[^>]*>/);
  assert.ok(rng, 'the slider is present');
  assert.match(rng[0], /aria-valuetext="0%, assembled"/, 'starts with the value text its label would show');
  assert.match(html, /<label class="rb-field" for="rngExplode"/, 'has a real label');
  // the visible read-out belongs to the slider, as the other range outputs do
  assert.match(html, /<output id="outExplode" for="rngExplode">0%<\/output>/);
  // setExplode keeps value, value text and read-out in step from one number
  assert.match(b3d, /const pct = Math\.round\(explodeTarget \* 100\);/);
  assert.match(b3d, /rng\.value = pct;/);
  assert.match(b3d, /rng\.setAttribute\('aria-valuetext', V\.explodeValueText\(pct\)\);/);
  assert.match(b3d, /\$\('outExplode'\)\.textContent = pct \+ '%';/);
  // the help entry names both ways to change it
  assert.match(help, /press E on the view to open and close the stack/);
  // the page loads the helper that supplies it
  assert.match(html, /<script src="view-alt-text\.js\?v=20261216ev1"><\/script>/);
});

test('E speaks the settled stack, but a focused slider is not repeated', () => {
  // the settle branch of the explode animation announces the final state
  assert.match(b3d, /if \(Math\.abs\(explodeTarget - explode\) <= 1e-3\) \{\s+explode = explodeTarget;\s+[\s\S]{0,400}?if \(document\.activeElement !== \$\('rngExplode'\)\) scheduleViewAnnounce\(\);/);
  // an instant set (no animation) speaks too
  assert.match(b3d, /if \(!animate\) \{ explode = explodeTarget; layoutExplode\(\); scheduleViewAnnounce\(\); \}/);
  // the cached module version is a date stamp, so a changed board3d.js is not served stale
  const app3d = fs.readFileSync(path.join(WWW, 'app-3d.js'), 'utf8');
  assert.match(app3d, /const BOARD3D_VERSION = '\d{8}[a-z]+';/);
});
