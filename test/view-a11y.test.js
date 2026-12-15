'use strict';
// Accessible names for the board view and its previews: the main 2D canvas now
// says what it shows (size, layers, side, zoom, selection), and the export and
// Stackup Studio drawings are labelled from the same data they draw.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const WWW = path.join(__dirname, '..', 'www');
const V = require(path.join(WWW, 'view-alt-text.js'));
const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
const gl = fs.readFileSync(path.join(WWW, 'app-gl.js'), 'utf8');
const exp = fs.readFileSync(path.join(WWW, 'app-export.js'), 'utf8');
const sss = fs.readFileSync(path.join(WWW, 'app-stackup-studio.js'), 'utf8');
const b3d = fs.readFileSync(path.join(WWW, 'board3d.js'), 'utf8');

const board = {
  hasDesign: true, widthMm: 100, heightMm: 80,
  layers: ['F.Cu', 'B.Cu', 'Edge.Cuts', 'Drill'], side: 'top', zoom: 5, unit: 'mm',
  selection: { part: 'R1' },
};

test('board view description names size, layers, side, zoom and selection', () => {
  const s = V.viewText(board);
  assert.match(s, /100\.0 by 80\.0 mm board/);
  assert.match(s, /4 layers shown: F\.Cu, B\.Cu, Edge\.Cuts, Drill/);
  assert.match(s, /top side/);
  assert.match(s, /zoom 5\.0 px per mm/);
  assert.match(s, /part R1 selected/);
});

test('board view description covers the empty and edge states', () => {
  assert.match(V.viewText({}), /no board is open/);
  const empty = V.viewText(Object.assign({}, board, { layers: [], selection: {}, side: 'bottom', flipped: true }));
  assert.match(empty, /no layers are shown/);
  assert.match(empty, /bottom side, mirrored/);
  assert.match(empty, /nothing selected/);
  const oneLayer = V.viewText(Object.assign({}, board, { layers: ['F.Cu'], selection: { net: 'GND' } }));
  assert.match(oneLayer, /1 layer shown: F\.Cu/);
  assert.match(oneLayer, /net GND selected/);
});

test('long layer lists are cut off and the count stays exact', () => {
  const s = V.viewText(Object.assign({}, board, {
    layers: ['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7'], selection: { item: true },
  }));
  assert.match(s, /7 layers shown: L1, L2, L3, L4, L5 and 2 more/);
  assert.match(s, /one item selected/);
});

test('board view reports panel copies and highlighted nets', () => {
  const s = V.viewText(Object.assign({}, board, { panelCopies: 4, selection: { nets: 3 } }));
  assert.match(s, /shown on a panel of 4 copies/);
  assert.match(s, /3 nets highlighted/);
});

test('export preview description follows the layer mode and zoom', () => {
  const solo = V.exportText({ hasData: true, solo: 'F.Cu', layerCount: 1, format: 'Gerber and Excellon', zoomPct: 150 });
  assert.match(solo, /one layer on its own, F\.Cu/);
  assert.match(solo, /1 layer drawn/);
  assert.match(solo, /Gerber and Excellon output/);
  assert.match(solo, /zoomed to 150 %/);
  const panel = V.exportText({ hasData: true, panel: true, layerCount: 6, format: 'ODB++', zoomPct: 100, note: '2 outputs not drawn here (no matching layer in the view).' });
  assert.match(panel, /panel layers stacked, bottom side first/);
  assert.match(panel, /6 layers drawn/);
  assert.doesNotMatch(panel, /zoomed/);
  assert.match(panel, /2 outputs not drawn here \(no matching layer in the view\)\.$/);
  assert.match(V.exportText({}), /nothing to show/);
});

test('stackup drawing description states layers, thickness, warnings and the selected row', () => {
  const s = V.stackupText({
    layerCount: 6, copperCount: 4, thicknessMm: 1.6, maskMm: 0.02,
    symmetric: true, selected: 2, warnings: 0,
  });
  assert.match(s, /6 layers \(4 copper\), 1\.600 mm laminate/);
  assert.match(s, /1\.640 mm including solder mask/);
  assert.match(s, /row 3 selected/);
  assert.doesNotMatch(s, /warning/);
  const bad = V.stackupText({ layerCount: 3, copperCount: 3, thicknessMm: 0.8, symmetric: false, selected: -1, warnings: 2 });
  assert.match(bad, /3 layers \(3 copper\)/);
  assert.match(bad, /not symmetric/);
  assert.match(bad, /2 warnings/);
});

test('width sweep description gives the impedance and width span', () => {
  assert.match(V.sweepText({}), /press "Solve trace width"/);
  const s = V.sweepText({ points: 17, layer: 2, target: 50, wMin: 0.05, wMax: 1.97, zMin: 31.2, zMax: 82.4 });
  assert.match(s, /L2/);
  assert.match(s, /Z₀ from 31\.2 to 82\.4 ohm/);
  assert.match(s, /0\.05 to 1\.97 mm trace width/);
  assert.match(s, /50 ohm target/);
});

test('the canvases are marked up and wired to the module', () => {
  assert.match(html, /<canvas id="cv" role="img" aria-label="Board view"><\/canvas>/);
  assert.match(html, /<canvas id="expPreview" role="img" aria-label="Export preview" aria-describedby="expPrevNote"/);
  const at = html.indexOf('view-alt-text.js');
  assert.ok(at > 0 && at < html.indexOf('app-gl.js'), 'view-alt-text.js loads before app-gl.js');
  assert.match(gl, /function updateBoardAltText/);
  assert.match(gl, /cv\.setAttribute\('aria-label', text\)/);
  assert.match(gl, /scheduleBoardAltText\(\);/);
  assert.match(exp, /ViewAltText\.exportText\(/);
  assert.match(sss, /<canvas id="sssPreview" role="img"/);
  assert.match(sss, /<canvas id="sssSweep" role="img"/);
  assert.match(sss, /ViewAltText\.stackupText\(/);
  assert.match(sss, /ViewAltText\.sweepText\(/);
});

test('3D view description names size, stack, side, angle, explode and spin', () => {
  const s = V.view3dText({
    hasBoard: true, widthMm: 100, heightMm: 80, thicknessMm: 1.6, copperCount: 4,
    side: 'top', viewPolar: 35, explode: 0.7, spin: true,
    layers: ['F.Cu', 'B.Cu', 'F.Mask', 'B.Mask', 'F.SilkS'], layerTotal: 9,
  });
  assert.match(s, /3D view of a 100\.0 by 80\.0 mm board/);
  assert.match(s, /1\.60 mm thick, 4 copper layers/);
  assert.match(s, /top side up/);
  assert.match(s, /seen from above at about 35° off vertical/);
  assert.match(s, /exploded to 70 %/);
  assert.match(s, /spinning slowly/);
  assert.match(s, /5 of 9 layers shown: F\.Cu, B\.Cu, F\.Mask, B\.Mask, F\.SilkS/);
});

test('3D view description covers empty, assembled and angle edge cases', () => {
  assert.match(V.view3dText({}), /no board is open/);
  assert.match(V.view3dText({ hasBoard: true, widthMm: 50, heightMm: 50, thicknessMm: 1, copperCount: 2, side: 'bottom', viewPolar: 0, explode: 0, layers: ['F.Cu'] }),
    /bottom side up; seen straight down; assembled/);
  assert.match(V.view3dText({ hasBoard: true, widthMm: 50, heightMm: 50, side: 'top', viewPolar: 90, explode: 0, layers: [] }),
    /seen edge-on/);
  assert.match(V.view3dText({ hasBoard: true, widthMm: 50, heightMm: 50, side: 'top', viewPolar: 180, explode: 0, layers: [] }),
    /seen straight up from underneath/);
  assert.match(V.view3dText({ hasBoard: true, widthMm: 50, heightMm: 50, side: 'top', viewPolar: 130, explode: 0, layers: ['F.Cu'] }),
    /seen from below at about 50° off vertical/);
  const none = V.view3dText({ hasBoard: true, widthMm: 50, heightMm: 50, side: 'top', viewPolar: 20, explode: 0, layers: [], layerTotal: 3 });
  assert.match(none, /no layers are shown/);
  assert.doesNotMatch(none, /spinning|exploded/);
});

test('3D view description names panel copies and reports angle degrees in fives', () => {
  const s = V.view3dText({ hasBoard: true, widthMm: 100, heightMm: 80, panelCopies: 4, side: 'top', viewPolar: 58, explode: 0, layers: ['F.Cu'] });
  assert.match(s, /shown on a panel of 4 copies/);
  assert.match(s, /about 60° off vertical/);
});

test('3D canvas is marked up and its label refreshed by board3d.js', () => {
  // interactive since item 028 (arrow-key look controls): application, not img
  assert.match(html, /<canvas id="view" role="application" tabindex="0" aria-label="3D view of the board" aria-roledescription="3D board viewer" aria-describedby="view3dKeys"/);
  assert.match(b3d, /window\.ViewAltText/);
  assert.match(b3d, /view3dText\(viewAltState\(\)\)/);
  assert.match(b3d, /canvas\.setAttribute\('aria-label', text\)/);
  assert.match(b3d, /scheduleViewAltText\(\);/);
  assert.match(b3d, /function updateViewAltText/);
});

test('axis gizmo canvas is decorative and the view keys cover it', () => {
  const gizmo = html.match(/<canvas id="gizmo"[^>]*>/);
  assert.ok(gizmo, 'gizmo canvas is present');
  assert.match(gizmo[0], /aria-hidden="true"/);
  assert.doesNotMatch(gizmo[0], /aria-label=|tabindex=/, 'pointer-only canvas is neither named nor a keyboard stop');
  // The labelled buttons beside it and the T/B/A/H keys are the accessible path.
  assert.match(html, /id="g_home"[^>]*aria-label="Home view"/);
  assert.match(html, /id="g_roll"[^>]*aria-label="Turn the view 90 degrees"/);
  assert.match(b3d, /if \(k === 't'\) goTo\('top'\); else if \(k === 'b'\) goTo\('bottom'\); else if \(k === 'a' \|\| k === 'f'\) goTo\('angled'\); else if \(k === 'h'\) goTo\('home'\);/);
  assert.match(b3d, /\$\('g_home'\)\.addEventListener\('click', \(\) => goTo\('home'\)\)/);
});
