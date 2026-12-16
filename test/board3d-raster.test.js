'use strict';
// The 3D face raster (www/board3d-raster.js) paints each channel straight in
// its own colour. It used to paint white, tint the whole scratch layer with
// source-in, and add that to the face: a second full-texture read-and-write
// per channel. Painting in colour must produce the same picture, and it must
// not tint.
const test = require('node:test');
const assert = require('node:assert/strict');

const D3 = { isCopperMetal: () => true, silkPartItems: () => [], isPad: () => true };
globalThis.window = { Board3DData: D3 };

class Ctx {
  constructor() { this.ops = []; this.gco = []; }
  _rec(n) { this.ops.push(n); }
  setTransform() { this._rec('setTransform'); }
  clearRect() { this._rec('clearRect'); }
  fillRect() { this._rec('fillRect'); }
  drawImage() { this._rec('drawImage'); }
  fill() { this._rec('fill'); }
  stroke() { this._rec('stroke'); }
  save() {} restore() {} transform() {} scale() {}
  set globalCompositeOperation(v) { this.gco.push(v); }
  get globalCompositeOperation() { return this.gco[this.gco.length - 1]; }
}
class Canvas {
  constructor() { this.width = 0; this.height = 0; this.ctx = new Ctx(); }
  getContext() { return this.ctx; }
}
globalThis.document = { createElement: () => new Canvas() };
globalThis.Path2D = class { moveTo() {} lineTo() {} closePath() {} arc() {} };

const R = require('../www/board3d-raster.js');

const line = { t: 'poly', pts: [0, 0, 10, 0], w: 0.1, closed: false, fill: false };

test('a channel is painted in its own colour; the scratch layer is never tinted', () => {
  const seen = [];
  const tex = { W: 8, H: 6, s: 1, bb: [0, 0, 10, 6] };
  const r = R.rasterChannels(tex, [['#f00', (c, minW, color) => { seen.push(color); R.drawCopper(c, { byLayer: { 0: [line] } }, 0, minW, { byLayer: { 0: [line] } }, color); return true; }]]);
  assert.deepEqual(seen, ['#f00'], 'the paint gets the channel colour');
  const sc = tex.scratch.getContext();
  assert.ok(sc.gco.every(g => g !== 'source-in'), 'no full-texture source-in tint pass');
  assert.ok(r.used[0]);
});

test('the copper, mask and silk paints are handed their channel colour', async () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'www', 'board3d-raster.js'), 'utf8');
  assert.doesNotMatch(src, /source-in/);
  assert.match(src, /paint\(sc, minW, color\)/);
  assert.match(src, /drawCopper\(c, snap, sideInfo\.copper, minW, M, color\)/);
  assert.match(src, /drawItems\(c, byLayer\[n\] \|\| \[\], minW, null, color\)/);
  assert.match(src, /drawItems\(c, D3\.silkPartItems\(M, sideInfo\.side\), minW, null, color\)/);
});

test('drawCopper sets the drawing colour from the colour it is given', () => {
  const c = new Ctx();
  R.drawCopper(c, { byLayer: { 0: [line] } }, 0, 0.1, { byLayer: { 0: [line] } }, '#00f');
  assert.equal(c.fillStyle, '#00f');
  assert.equal(c.strokeStyle, '#00f');
  assert.ok(c.ops.includes('stroke'));
});
