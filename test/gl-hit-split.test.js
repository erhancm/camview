'use strict';
// app-gl.js used to hold both the WebGL2 renderer and the click/pick code (629
// lines). The picking code (item shapes, spatial grid, model hit test) now lives
// in app-gl-hit.js; it shares globals with app-gl.js and must load right after it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const WWW = path.join(__dirname, '..', 'www');
const read = f => fs.readFileSync(path.join(WWW, f), 'utf8');

test('app-gl scripts stay small and split render from picking', () => {
  for (const f of ['app-gl.js', 'app-gl-hit.js']) {
    const lines = read(f).split('\n').length;
    assert.ok(lines < 500, `${f} is ${lines} lines`);
  }
  const gl = read('app-gl.js'), hit = read('app-gl-hit.js');
  assert.ok(!/function (hitTest|hitGrid|nearItems|hitItem)\b/.test(gl), 'picking lives in app-gl-hit.js');
  assert.ok(/function hitTestModel\(/.test(hit) && /function hitGrid\(/.test(hit));
});

test('app-gl-hit.js loads right after app-gl.js and before its callers', () => {
  const html = read('index.html');
  const order = ['app-gl.js', 'app-gl-hit.js', 'app-open.js', 'app-3d.js', 'app-panel.js'];
  let last = -1;
  for (const f of order) {
    const at = html.indexOf('<script src="' + f);
    assert.ok(at > 0, `${f} is loaded`);
    assert.ok(at > last, `${f} is loaded after the previous script`);
    last = at;
  }
});

test('picking works from the extracted script with shared globals', () => {
  const ctx = vm.createContext({
    console, Math, Object, Number, String, Array, Map, Set, Int32Array, Uint32Array, Infinity,
    state: { hiNets: new Set(['GND']) },
    layerOrder: () => [{ num: 1, vis: true }],
    itemColor: () => '#c8a000',
  });
  vm.runInContext(read('app-gl-hit.js'), ctx, { filename: 'app-gl-hit.js' });
  const pad = { t: 'rect', cls: 'pad', bb: [0, 0, 10, 10], pts: [0, 0, 10, 0, 10, 10, 0, 10], w: 0.5, closed: true, fill: true, net: 'GND', L: 1 };
  const M = { byLayer: { '1': [pad] }, bb: [0, 0, 10, 10], parts: {} };
  const r = vm.runInContext('hitTestModel', ctx)(M, 5, 5, 0.1);
  assert.equal(r && r.item, pad);
  assert.equal(r.net, 'GND');
  assert.equal(vm.runInContext('hitTestModel', ctx)(M, 20, 20, 0.1), null);
  assert.equal(vm.runInContext('inPoly', ctx)([0, 0, 10, 0, 10, 10, 0, 10], 5, 5), true);
  assert.equal(vm.runInContext('inPoly', ctx)([0, 0, 10, 0, 10, 10, 0, 10], 15, 5), false);
});
