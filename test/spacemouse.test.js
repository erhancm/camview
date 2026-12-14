'use strict';
// SpaceMouse reports and axis mapping for the 3D view (www/spacemouse.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const SM = require('../www/spacemouse.js');

function report(bytes) {
  const buf = new ArrayBuffer(bytes.length);
  const view = new DataView(buf);
  bytes.forEach((b, i) => view.setUint8(i, b & 0xff));
  return view;
}
function int16s(...vals) {
  const buf = new ArrayBuffer(vals.length * 2);
  const view = new DataView(buf);
  vals.forEach((v, i) => view.setInt16(i * 2, v, true));
  return view;
}
const WWW = path.join(__dirname, '..', 'www');
const read = f => fs.readFileSync(path.join(WWW, f), 'utf8');

test('translation and rotation reports are little-endian int16 triples', () => {
  assert.deepEqual(SM.parseReport(1, int16s(100, -200, 300)), { t: [100, -200, 300] });
  assert.deepEqual(SM.parseReport(2, int16s(-50, 60, -70)), { r: [-50, 60, -70] });
  // some models put rotation in the same 12-byte translation report
  assert.deepEqual(SM.parseReport(1, int16s(1, 2, 3, 4, 5, 6)), { t: [1, 2, 3], r: [4, 5, 6] });
  // buttons: bitmask, little-endian bytes
  assert.deepEqual(SM.parseReport(3, report([0x03])), { buttons: 3 });
  // unknown or short reports are ignored
  assert.equal(SM.parseReport(9, int16s(1, 2, 3)), null);
  assert.equal(SM.parseReport(1, report([0, 0])), null);
});

test('dead zone and full-scale normalisation', () => {
  assert.equal(SM.normalize(0, 350), 0);
  assert.equal(SM.normalize(10, 350), 0);          // inside the dead zone (6%)
  assert.equal(SM.normalize(350, 350), 1);
  assert.equal(SM.normalize(-350, 350), -1);
  assert.equal(SM.normalize(999, 350), 1);          // clamped
  assert.ok(SM.normalize(100, 350) > 0 && SM.normalize(100, 350) < 1);
});

test('device axes map to the camera frame: pan, zoom and rotation', () => {
  // device: X right, Y towards the user, Z down; camera: X right, Y up, Z towards the viewer
  const t = SM.frame({ tx: 350, ty: 0, tz: 0, rx: 0, ry: 0, rz: 0 }, 350);
  assert.deepEqual(t.pan.map(v => Math.round(v)), [1, 0]);
  assert.equal(t.zoom, 0);
  assert.deepEqual(t.rot, [0, 0, 0]);
  // sliding the cap down pans down; pushing towards the user zooms in
  assert.deepEqual(SM.frame({ tx: 0, ty: 0, tz: 350, rx: 0, ry: 0, rz: 0 }, 350).pan.map(v => Math.round(v)), [0, 1]);
  assert.equal(SM.frame({ tx: 0, ty: 350, tz: 0, rx: 0, ry: 0, rz: 0 }, 350).zoom, 1);
  // rotation: tilt forward/back is about camera X, tilt sideways about camera Z, twist about camera Y
  assert.deepEqual(SM.frame({ tx: 0, ty: 0, tz: 0, rx: 350, ry: 0, rz: 0 }, 350).rot.map(v => Math.round(v)), [1, 0, 0]);
  assert.deepEqual(SM.frame({ tx: 0, ty: 0, tz: 0, rx: 0, ry: 350, rz: 0 }, 350).rot.map(v => Math.round(v)), [0, 0, 1]);
  assert.deepEqual(SM.frame({ tx: 0, ty: 0, tz: 0, rx: 0, ry: 0, rz: 350 }, 350).rot.map(v => Math.round(v)), [0, -1, 0]);
});

test('Input turns reports into smoothed per-frame motion; idle returns null', () => {
  const inp = new SM.Input();
  assert.equal(inp.connected, false);
  assert.equal(inp.step(0.016), null);
  // a report with the cap pushed right and no WebHID device present still exercises parsing
  inp.device = { opened: true };
  inp._report({ reportId: 1, data: int16s(350, 0, 0) });
  assert.equal(inp.axes.tx, 350);
  let m = null;
  for (let i = 0; i < 20 && !m; i++) m = inp.step(0.016);
  assert.ok(m, 'motion after smoothing');
  assert.ok(m.pan[0] > 0 && m.pan[1] === 0);
  assert.equal(m.zoom, 1);
  // letting go of the cap stops the motion
  inp.axes = { tx: 0, ty: 0, tz: 0, rx: 0, ry: 0, rz: 0 };
  for (let i = 0; i < 400; i++) inp.step(0.05);
  assert.equal(inp.step(0.016), null);
});

test('device picker prefers the multi-axis controller interface', () => {
  const mouse = { vendorId: 0x046d, collections: [{ usagePage: 0x01, usage: 0x02 }], productName: 'Mouse' };
  const sm = { vendorId: 0x256f, collections: [{ usagePage: 0x01, usage: 0x08 }], productName: 'SpaceMouse Wireless' };
  assert.equal(SM.pickDevice([mouse, sm]), sm);
  assert.equal(SM.pickDevice([mouse]), mouse);
  assert.equal(SM.pickDevice([]), null);
});

test('wiring: button in the 3D tab, script before the app, module hooked into the loop', () => {
  const html = read('index.html');
  assert.match(html, /id="btnSpaceMouse"[^>]*data-help="spacemouse"/);
  assert.match(html, /<script src="spacemouse\.js\?v=[^"]+"><\/script>\s*<script src="app\.js/);
  const board = read('board3d.js');
  assert.match(board, /new TrackControls\(camera, canvas\);\n\/\/ 3Dconnexion SpaceMouse/);
  assert.match(board, /spaceMouse\.step\(dt\)/);
  assert.match(board, /controls\.pan\(m\.pan\[0\], m\.pan\[1\]\)/);
  assert.match(board, /controls\.zoomAt\(m\.zoom/);
  assert.match(board, /controls\.turn\(v, -angle\)/);
  assert.match(board, /btnSpaceMouse\.addEventListener\('click'/);
  assert.match(read('app-help.js'), /spacemouse: \{ t: 'SpaceMouse'/);
});
