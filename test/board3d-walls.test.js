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

// Reference oracle: the original per-vertex window walk (two directions, stop
// at >40° turns, at most one lap). Returns the four normal components each
// edge's quad gets (start x,y and end x,y), in edge order.
function refEdgeNormals(chain, sm) {
  const r = chain.pts, closed = chain.closed, n = r.length / 2, ne = closed ? n : n - 1;
  const enX = new Float64Array(n), enY = new Float64Array(n), el = new Float64Array(n);
  for (let i = 0; i < ne; i++) {
    const j = (i + 1) % n, dx = r[2 * j] - r[2 * i], dy = r[2 * j + 1] - r[2 * i + 1], d = dx * dx + dy * dy, l = Math.sqrt(d) || 1;
    enX[i] = dy / l; enY[i] = -dx / l; el[i] = Math.sqrt(d);
  }
  const cosSmooth = Math.cos(40 * Math.PI / 180), smMin = Math.max(sm, 1e-9);
  const vx = new Float64Array(n), vy = new Float64Array(n), vs = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    let pi = i - 1, qi = i;
    if (closed) { if (pi < 0) pi += ne; if (qi >= ne) qi -= ne; }
    if (pi < 0 || qi >= ne || enX[pi] * enX[qi] + enY[pi] * enY[qi] < cosSmooth) continue;
    let x = 0, y = 0;
    for (let pass = 0; pass < 2; pass++) {
      let left = smMin, k = pass ? qi : pi, prev = -1, seen = 0;
      const step = pass ? 1 : -1;
      while (left > 0 && seen < ne) {
        if (closed) { if (k < 0) k += ne; else if (k >= ne) k -= ne; }
        else if (k < 0 || k >= ne) break;
        if (prev >= 0 && enX[prev] * enX[k] + enY[prev] * enY[k] < cosSmooth) break;
        const w = Math.min(el[k], left);
        x += enX[k] * w; y += enY[k] * w;
        left -= el[k]; prev = k; k += step; seen++;
      }
    }
    const l = Math.sqrt(x * x + y * y);
    if (l > 1e-12) { vx[i] = x / l; vy[i] = y / l; vs[i] = 1; }
  }
  const out = new Float64Array(ne * 4);
  for (let i = 0; i < ne; i++) {
    const j = (i + 1) % n;
    out[i * 4] = vs[i] ? vx[i] : enX[i];
    out[i * 4 + 1] = vs[i] ? vy[i] : enY[i];
    out[i * 4 + 2] = vs[j] ? vx[j] : enX[i];
    out[i * 4 + 3] = vs[j] ? vy[j] : enY[i];
  }
  return out;
}
test('prefix-sum smoothing matches the per-vertex walk on random and wrapped outlines', () => {
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const cases = [];
  for (let t = 0; t < 120; t++) {
    const chains = [], nc = 1 + Math.floor(rnd() * 2);
    for (let c = 0; c < nc; c++) {
      const closed = rnd() < 0.6, n = 2 + Math.floor(rnd() * (rnd() < 0.15 ? 3 : 24)), pts = [];
      let x = 0, y = 0, a = rnd() * 6.28;
      for (let i = 0; i < n; i++) {
        pts.push(x, y);
        a += rnd() < 0.18 ? (rnd() - 0.5) * 2 : (rnd() - 0.5) * 0.3;
        const len = rnd() < 0.06 ? 0 : rnd() * 3 + 0.001;
        x += Math.cos(a) * len; y += Math.sin(a) * len;
      }
      chains.push({ pts, closed, ch: c });
    }
    cases.push({ chains, sm: [0, 0.001, 0.2, 1, 5, 100][Math.floor(rnd() * 6)] });
  }
  // rings: fully smooth with and without wrap, a tiny ring shorter than sm, and
  // a smooth arc closed by a sharp corner
  for (const n of [1, 2, 3, 12, 64]) for (const sm of [0, 0.01, 1, 5, 100]) {
    const pts = [];
    for (let k = 0; k < n; k++) { const a = k / n * 2 * Math.PI; pts.push(10 * Math.cos(a), 10 * Math.sin(a)); }
    cases.push({ chains: [{ pts, closed: true, ch: 0 }], sm });
  }
  {
    const pts = [0, 0, 1, 0, 0, 1];
    cases.push({ chains: [{ pts, closed: true, ch: 0 }], sm: 100 });
    const arc = [];
    for (let k = 0; k <= 12; k++) { const a = (k / 12) * Math.PI / 2; arc.push(10 * Math.cos(a), 10 * Math.sin(a)); }
    const ring = { pts: [arc[0], arc[1], ...arc.slice(4), arc[2], arc[3]], closed: true, ch: 0 };
    cases.push({ chains: [ring], sm: 3 });
  }
  for (const { chains, sm } of cases) {
    const g = chainWalls(chains, 0, 1, sm);
    let edgeOffset = 0;
    for (const c of chains) {
      const ne = c.closed ? c.pts.length / 2 : c.pts.length / 2 - 1;
      const ref = refEdgeNormals(c, sm), nrm = g.attrs.normal;
      for (let e = 0; e < ne; e++) {
        const base = (edgeOffset + e) * 18;
        for (const k of [0, 9]) { // start vertex appears at quad vertices 0 and 3
          assert.ok(Math.abs(nrm[base + k] - ref[e * 4]) < 2e-7 && Math.abs(nrm[base + k + 1] - ref[e * 4 + 1]) < 2e-7, `start normal edge ${e}`);
        }
        for (const k of [3, 12]) { // end vertex appears at quad vertices 1 and 2
          assert.ok(Math.abs(nrm[base + k] - ref[e * 4 + 2]) < 2e-7 && Math.abs(nrm[base + k + 1] - ref[e * 4 + 3]) < 2e-7, `end normal edge ${e}`);
        }
      }
      edgeOffset += ne;
    }
  }
});
