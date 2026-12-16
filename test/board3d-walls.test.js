'use strict';
// Walls of the 3D outlines (chainWalls in www/board3d.js): flat-buffer quads with
// one normal per vertex, smoothed along a traced outline but not across corners.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'www', 'board3d.js'), 'utf8');
const at = src.indexOf('function chainWalls(');
let i = src.indexOf('{', at), depth = 0;
for (; i < src.length; i++) { const c = src[i]; if (c === '{') depth++; else if (c === '}') { depth--; if (!depth) break; } }
assert.ok(at > 0 && i > at, 'chainWalls found in board3d.js');

class Geo { constructor() { this.attrs = {}; } setAttribute(n, a) { this.attrs[n] = a.array; return this; } }
class Attr { constructor(arr) { this.array = arr; } }
const ctx = { THREE: { BufferGeometry: Geo, BufferAttribute: Attr }, Float32Array, Float64Array, Math };
vm.createContext(ctx);
vm.runInContext(src.slice(at, i + 1) + '\nthis.chainWalls = chainWalls;', ctx);
const chainWalls = ctx.chainWalls;

const quad = (x0, y0, x1, y1) => ({ pts: [x0, y0, x1, y0, x1, y1, x0, y1], closed: true, ch: 0 });

test('an open segment is one quad with its normal across the edge and the chain number on every vertex', () => {
  const g = chainWalls([{ pts: [0, 0, 10, 0], closed: false, ch: 2 }], 0, 1);
  assert.equal(g.attrs.position.length, 18, 'six vertices');
  assert.deepEqual([...g.attrs.position.slice(0, 9)], [0, 0, 0, 10, 0, 0, 10, 0, 1]);
  assert.deepEqual([...g.attrs.position.slice(9)], [0, 0, 0, 10, 0, 1, 0, 0, 1]);
  assert.deepEqual([...g.attrs.normal.slice(0, 6)], [0, -1, 0, 0, -1, 0]);
  assert.ok([...g.attrs.normal].every((v, k) => k % 3 === 2 ? v === 0 : true));
  assert.ok([...g.attrs.pcbStep].every(v => v === 2));
});

test('a closed square turns the quads at its corners even when smoothing is on', () => {
  const g = chainWalls([quad(0, 0, 4, 3)], 0, 1, 2);
  assert.equal(g.attrs.position.length, 4 * 18);
  const n = g.attrs.normal;
  // each edge keeps its own normal: bottom (0,-1), right (1,0), top (0,1), left (-1,0)
  for (let e = 0; e < 4; e++) {
    const x = e === 1 ? 1 : e === 3 ? -1 : 0, y = e === 0 ? -1 : e === 2 ? 1 : 0;
    for (let v = 0; v < 6; v++) {
      const o = e * 18 + v * 3;
      assert.ok(Math.abs(n[o] - x) < 1e-12 && Math.abs(n[o + 1] - y) < 1e-12 && n[o + 2] === 0, `edge ${e} vertex ${v}`);
    }
  }
  // the quad runs from the outer end to the inner one and back to close the face
  const p = g.attrs.position.slice(0, 18);
  assert.deepEqual([...p.slice(0, 3)], [0, 0, 0]);
  assert.deepEqual([...p.slice(15, 18)], [0, 0, 1]);
});

test('a traced ring is smoothed along the outline: normals turn away from their edge but stay unit length', () => {
  const pts = [];
  const n = 64;
  for (let k = 0; k < n; k++) { const a = k / n * 2 * Math.PI; pts.push(10 * Math.cos(a), 10 * Math.sin(a)); }
  const chain = [{ pts, closed: true, ch: 0 }];
  const raw = chainWalls(chain, 0, 1, 0), smooth = chainWalls(chain, 0, 1, 6);
  const moved = (a, b) => {
    let d = 0;
    for (let k = 0; k < a.length; k++) d = Math.max(d, Math.abs(a[k] - b[k]));
    return d;
  };
  // with no smoothing each vertex normal is still a unit normal in the plane
  for (let k = 0; k < raw.attrs.normal.length; k += 3) assert.ok(Math.abs(Math.hypot(raw.attrs.normal[k], raw.attrs.normal[k + 1]) - 1) < 1e-6);
  assert.ok(moved(raw.attrs.position, smooth.attrs.position) === 0, 'it moves no vertex');
  // a long straight edge meeting a short tilted one: with smoothing the shared
  // vertex barely turns, without it the two edge normals are averaged equally
  const kink = [{ pts: [0, 0, 20, 0, 21, 0.05], closed: false, ch: 0 }];
  const k0 = chainWalls(kink, 0, 1, 0), k1 = chainWalls(kink, 0, 1, 10);
  assert.ok(moved(k0.attrs.normal, k1.attrs.normal) > 0.01, 'smoothing changed the vertex normals');
  assert.ok(Math.abs(k1.attrs.normal[4] + 1) < 0.02, 'the long straight edge keeps the normal pointing across it');
  for (let k = 0; k < smooth.attrs.normal.length; k += 3) {
    assert.ok(Math.abs(Math.hypot(smooth.attrs.normal[k], smooth.attrs.normal[k + 1]) - 1) < 1e-6, 'unit normal');
    assert.equal(smooth.attrs.normal[k + 2], 0);
  }
  // a ring's smoothed normal still points outwards: along its radius there
  for (let e = 0; e < n; e++) {
    const v = smooth.attrs.position[e * 18 + 3 + 0], w = smooth.attrs.position[e * 18 + 3 + 1];
    const nx = smooth.attrs.normal[e * 18 + 3], ny = smooth.attrs.normal[e * 18 + 4];
    assert.ok((nx * v + ny * w) / Math.hypot(v, w) > 0.99, 'outward, smooth');
  }
});

test('each chain in one call gets its own channel and its own normals', () => {
  const a = { pts: [0, 0, 5, 0, 5, 5], closed: false, ch: 1 };
  const b = { pts: [0, 10, 0, 20, 3, 20, 3, 15], closed: false, ch: 3 };
  const g = chainWalls([a, b], 1, 0, 3);
  assert.equal(g.attrs.position.length, (2 + 3) * 18);
  assert.deepEqual([...g.attrs.pcbStep.slice(0, 12)], [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]);
  assert.deepEqual([...g.attrs.pcbStep.slice(12, 30)], new Array(18).fill(3));
  const n = g.attrs.normal;
  for (let v = 0; v < 12; v++) { const o = v * 3; assert.equal(n[o + 2], 0); }
  // edge 0 of chain a is (1,0) with the vertex on its start: the normal of the
  // first edge is (0,-1) mirrored at the chain's end vertex only
  assert.ok(Math.abs(n[1] + Math.abs(n[1])) < 1e-9 || n[1] < 0);
  // positions of the second chain start after the first chain's quads
  assert.deepEqual([...g.attrs.position.slice(36, 39)], [0, 10, 1]);
});
