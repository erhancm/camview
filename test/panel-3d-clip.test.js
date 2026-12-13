'use strict';
// A panel copy's image (copper, mask, silkscreen) stops at its cut line in the
// 3D view too, as it already does in the 2D preview: silkscreen that reaches
// past the board edge was painted onto the neighbouring board (V-cut panels
// butt, so a 20 mm overhang landed well inside the next copy).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const WWW = path.join(__dirname, '..', 'www');
const read = f => fs.readFileSync(path.join(WWW, f), 'utf8');

test('the 3D snapshot hands the cut line to the viewer', () => {
  const app3d = read('app-3d.js');
  assert.match(app3d, /copies: F\.panel\.insts, srcBB: F\.panel\.srcBB, keepOff: F\.panel\.keepOffBoard, clip: F\.panel\.clip/);
});

test('the raster clips every copy at the cut line, even-odd for cut-outs', () => {
  const raster = read('board3d-raster.js');
  assert.match(raster, /const clipCopy = \(c, snap\) => \{/);
  assert.match(raster, /c\.clip\(p, 'evenodd'\)/);
  assert.match(raster, /clipCopy\(c, snap\);\n    COPY = snap\.keepOff/, 'the clip is applied inside the copy transform, before its objects are drawn');
});
