// CAMView 3D view: the open design as a physical board.
//
// Loaded by app.js the first time the "3D view" button is pressed; the board
// is drawn in the canvas area and its settings live in the right column's 3D
// tab. It reads the primary design from window.CAMView3D (app.js) and
// rebuilds when app.js says the design changed. It only renders while shown.
// Nothing is uploaded or fetched: three.js is vendored.
//
// How the board is made:
//   * The outline regions (board3d-data.js) are extruded to the thickness of
//     the chosen stackup (board3d-stackup.js): two faces plus side walls.
//   * Each face is painted from one RGBA texture rasterised here from the
//     model: R = outer copper, G = soldermask opening, B = silkscreen. A
//     physically based material (three.js MeshPhysicalMaterial, patched in
//     onBeforeCompile) turns those masks into soldermask over laminate or over
//     copper, exposed surface finish, and silkscreen, and derives a normal from
//     the layer heights, so copper under the mask catches the light.
//   * Drill holes are cut analytically in the shaders (a hole grid in data
//     textures), so they stay round at any zoom; their walls are real geometry,
//     plated or bare laminate.
//   * Exploded, the board is drawn as one sheet per physical layer instead:
//     silkscreen, soldermask, every copper layer (inner ones rasterised on
//     first use, three to a texture) and each prepreg and core as a slab,
//     pulled apart along Z, with plated barrels stretched through the stack.
import * as THREE from './vendor/three-r187.min.js';

const D3 = window.Board3DData, SU = window.Board3DStackup, TR = window.Board3DTrace;
const $ = id => document.getElementById(id);

// ---------------------------------------------------------------- settings
// show: how much of the copper colour shows through the coating where it
// covers copper; lift: how much lighter the coating looks there.
const MASKS = {
  green: { name: 'Green', c: '#0d5a26', rough: 0.42, coat: 0.35, show: 0.08, lift: 1.45 },
  matteGreen: { name: 'Matte green', c: '#1b5e2b', rough: 0.75, coat: 0.0, show: 0.07, lift: 1.35 },
  black: { name: 'Black', c: '#141414', rough: 0.38, coat: 0.4, show: 0.012, lift: 1.5 },
  matteBlack: { name: 'Matte black', c: '#181818', rough: 0.8, coat: 0.0, show: 0.01, lift: 1.35 },
  blue: { name: 'Blue', c: '#123d8c', rough: 0.4, coat: 0.35, show: 0.05, lift: 1.4 },
  red: { name: 'Red', c: '#8a0f14', rough: 0.4, coat: 0.35, show: 0.05, lift: 1.3 },
  purple: { name: 'Purple', c: '#4a1d6e', rough: 0.4, coat: 0.35, show: 0.05, lift: 1.35 },
  yellow: { name: 'Yellow', c: '#d4ad0c', rough: 0.4, coat: 0.3, show: 0.03, lift: 1.08 },
  white: { name: 'White', c: '#e9e9e4', rough: 0.45, coat: 0.3, show: 0.03, lift: 1.0 },
  none: { name: 'None (bare board)', c: null },
};
const FINISHES = {
  enig: { name: 'ENIG (gold)', c: '#f0c46e', rough: 0.32 },
  hasl: { name: 'HASL (tin)', c: '#d6d8da', rough: 0.36 },
  copper: { name: 'Bare copper', c: '#e0956a', rough: 0.3 },
};
const SILKS = { auto: 'Auto', white: 'White', black: 'Black', yellow: 'Yellow', off: 'Off' };
const SILK_COLORS = { white: '#f2f2ec', black: '#181818', yellow: '#e8d23a' };
const QUALITY = { standard: { name: 'Standard', px: 4096 }, high: { name: 'High (more memory)', px: 8192 } };
const FR4 = { face: '#b9a36a', edge: '#cfc199', core: '#c4b27a', prepreg: '#ddd2a4' };
const COPPER = '#d98b5f';
const H_CU = 0.035, H_MASK = 0.02, H_SILK = 0.012; // surface relief in mm (1 oz copper)

// Lighting presets. type: directional | spot | uniform; place: camera (the
// light keeps its place relative to the view) | board (fixed in place, also when the board is turned over).
// az / el: direction in degrees (az 0 = from the front / from the viewer,
// el > 0 above, el < 0 below); intensity of the main light; ambient: even fill
// from every side; env: strength of the reflected studio; glare: clear-coat
// gloss on the mask; exposure: overall brightness.
const LIGHTS = {
  studio: { name: 'Studio', type: 'directional', place: 'camera', az: -35, el: 40, intensity: 1.5, color: '#ffffff', cone: 35, soft: 40, ambient: 0.35, env: 0.45, glare: 0.45, exposure: 1.0 },
  soft: { name: 'Soft, even', type: 'uniform', place: 'camera', az: 0, el: 45, intensity: 0, color: '#ffffff', cone: 35, soft: 40, ambient: 1.25, env: 0.55, glare: 0.2, exposure: 1.0 },
  spot: { name: 'Spotlight', type: 'spot', place: 'camera', az: -25, el: 35, intensity: 3.2, color: '#fff4e0', cone: 22, soft: 55, ambient: 0.12, env: 0.15, glare: 0.4, exposure: 1.0 },
  raking: { name: 'Low angle (inspection)', type: 'directional', place: 'board', az: -70, el: 10, intensity: 2.4, color: '#ffffff', cone: 35, soft: 40, ambient: 0.15, env: 0.2, glare: 0.3, exposure: 1.05 },
  headlight: { name: 'Headlight', type: 'directional', place: 'camera', az: 0, el: 0, intensity: 1.4, color: '#ffffff', cone: 35, soft: 40, ambient: 0.3, env: 0.3, glare: 0.25, exposure: 1.0 },
};
const LIGHT_KEYS = ['type', 'place', 'az', 'el', 'intensity', 'color', 'cone', 'soft', 'ambient', 'env', 'glare', 'exposure'];

const SETTINGS_KEY = 'camview.3d.v2';
const defaults = { mask: 'green', finish: 'enig', silk: 'auto', quality: 'standard', shadow: true, spin: false, projection: 'persp',
  fab: 'jlcpcb', stackPref: {}, envFollow: true, explodeTo: 0.7, lightPreset: 'studio', light: Object.assign({}, LIGHTS.studio) };
const settings = (() => {
  let s = {};
  try { s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}'); } catch (e) { s = {}; }
  const o = Object.assign({}, defaults, s);
  o.light = Object.assign({}, LIGHTS.studio, s.light || {});
  delete o.name;
  return o;
})();
const saveSettings = () => { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (e) { /* storage unavailable */ } };

// ---------------------------------------------------------------- renderer
const canvas = $('view');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: false });
} catch (e) {
  showOverlay('This browser could not start WebGL 2, which the 3D view needs.', true);
  throw e;
}
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.setClearColor(0x000000, 0);

const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new THREE.RoomEnvironment(), 0.04).texture;

// Two cameras share one set of controls; the projection buttons swap them.
const FOV = 35;
const perspCam = new THREE.PerspectiveCamera(FOV, 1, 0.1, 10000);
const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 10000);
for (const c of [perspCam, orthoCam]) c.up.set(0, 0, 1);
let camera = settings.projection === 'ortho' ? orthoCam : perspCam;
let orthoHalf = 50; // half the height orthoCam shows at zoom 1
// Camera controls: a drag turns the board freely around the target, like a
// trackball (no stop at the straight top or bottom view: keep dragging and it
// tumbles over); right-drag, middle-drag or Shift-drag pans; the wheel zooms
// at the cursor; two fingers pinch and pan. The camera keeps its own
// orientation, so every attitude can be reached. Same surface as three's
// OrbitControls where the view uses it: target, update(), autoRotate, limits.
class TrackControls extends THREE.EventDispatcher {
  constructor(object, dom) {
    super();
    this.object = object; this.dom = dom; this.target = new THREE.Vector3();
    this.minDistance = 0; this.maxDistance = Infinity; this.minZoom = 0; this.maxZoom = Infinity;
    // surface(raycaster): the nearest surface point the ray meets, or null;
    // the wheel zooms toward it and stops minSurface short of it.
    // constrain(): called after every move, to keep the camera out of solids.
    this.surface = null; this.minSurface = 0; this.constrain = null;
    this.rotateSpeed = 3.4; // radians for a drag across the canvas height
    this.autoRotate = false; this.autoRotateSpeed = 1.2; // as OrbitControls: 30 s a turn at 2
    this.inertia = 0.9;
    this._ptrs = new Map(); this._mode = null; this._spin = null; this._lastStep = null; this._ray = new THREE.Raycaster();
    dom.addEventListener('pointerdown', e => this._down(e));
    dom.addEventListener('pointermove', e => this._move(e));
    for (const t of ['pointerup', 'pointercancel']) dom.addEventListener(t, e => this._up(e));
    dom.addEventListener('wheel', e => this._wheel(e), { passive: false });
    dom.addEventListener('contextmenu', e => e.preventDefault());
  }
  _changed() { if (this.constrain) this.constrain(); this.dispatchEvent({ type: 'change' }); }
  // turn the camera about the target by `angle` around a world axis (the board turns the other way)
  turn(axis, angle) {
    const q = new THREE.Quaternion().setFromAxisAngle(axis, angle), o = this.object;
    o.position.sub(this.target).applyQuaternion(q).add(this.target);
    o.quaternion.premultiply(q);
    o.up.set(0, 1, 0).applyQuaternion(o.quaternion);
    this._changed();
  }
  rotate(dx, dy) {
    const len = Math.hypot(dx, dy);
    if (!len) return;
    const axis = new THREE.Vector3(dy / len, dx / len, 0).applyQuaternion(this.object.quaternion);
    const angle = -this.rotateSpeed * len / (this.dom.clientHeight || 1);
    this.turn(axis, angle);
    this._lastStep = { axis, angle, t: performance.now() };
  }
  // world size of one pixel at the target
  pixel() {
    const o = this.object, h = this.dom.clientHeight || 1;
    return o.isPerspectiveCamera ? o.position.distanceTo(this.target) * 2 * Math.tan(THREE.MathUtils.degToRad(o.fov / 2)) / h : (o.top - o.bottom) / o.zoom / h;
  }
  pan(dx, dy) {
    const px = this.pixel(), o = this.object;
    const d = new THREE.Vector3(1, 0, 0).applyQuaternion(o.quaternion).multiplyScalar(-dx * px)
      .add(new THREE.Vector3(0, 1, 0).applyQuaternion(o.quaternion).multiplyScalar(dy * px));
    o.position.add(d); this.target.add(d);
    this._changed();
  }
  // the point under the cursor on the plane through the target, facing the camera
  _cursorPoint(clientX, clientY) {
    const r = this.dom.getBoundingClientRect(), o = this.object;
    const ndc = new THREE.Vector2((clientX - r.left) / r.width * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this._ray.setFromCamera(ndc, o);
    const n = new THREE.Vector3(0, 0, 1).applyQuaternion(o.quaternion);
    const p = new THREE.Vector3();
    return this._ray.ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(n, this.target), p) ? p : this.target.clone();
  }
  // f > 1 zooms out; the point under the cursor stays put
  zoomAt(f, clientX, clientY) {
    const o = this.object;
    let P = this._cursorPoint(clientX, clientY), k;
    if (o.isPerspectiveCamera) {
      // toward the surface under the cursor: the camera never reaches it
      const hit = this.surface && this.surface(this._ray);
      if (hit) P = hit;
      const dist = o.position.distanceTo(this.target);
      k = Math.min(f, this.maxDistance / dist);
      if (hit) k = Math.max(k, Math.min(1, this.minSurface / o.position.distanceTo(P)));
      else k = Math.max(k, Math.min(1, this.minDistance / dist));
      // camera and target scale about P
      this.target.sub(P).multiplyScalar(k).add(P);
      o.position.sub(P).multiplyScalar(k).add(P);
      // turn about the surface in the middle of the view once it is nearer than the old pivot
      if (this.surface) {
        this._ray.setFromCamera(new THREE.Vector2(0, 0), o);
        const c = this.surface(this._ray);
        if (c && c.distanceTo(o.position) < o.position.distanceTo(this.target)) this.target.copy(c);
      }
    } else {
      const nz = THREE.MathUtils.clamp(o.zoom / f, this.minZoom, this.maxZoom);
      k = o.zoom / nz;
      const d = this.target.clone().sub(P).multiplyScalar(k).add(P).sub(this.target);
      this.target.add(d); o.position.add(d);
      o.zoom = nz; o.updateProjectionMatrix();
    }
    this._changed();
  }
  _down(e) {
    if (this._ptrs.size === 0) this.dispatchEvent({ type: 'start' });
    try { this.dom.setPointerCapture(e.pointerId); } catch (err) { /* not capturable */ }
    this._ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this._spin = null;
    if (this._ptrs.size === 1) this._mode = e.button === 2 || e.button === 1 || e.shiftKey ? 'pan' : 'rotate';
    else if (this._ptrs.size === 2) { this._mode = 'two'; this._two = this._pair(); }
  }
  _pair() {
    const [a, b] = [...this._ptrs.values()];
    return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }
  _move(e) {
    const p = this._ptrs.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    if (this._mode === 'rotate') this.rotate(dx, dy);
    else if (this._mode === 'pan') this.pan(dx, dy);
    else if (this._mode === 'two' && this._ptrs.size === 2) {
      const n = this._pair(), o = this._two;
      this.zoomAt(o.d / n.d, n.x, n.y);
      this.pan(n.x - o.x, n.y - o.y);
      this._two = n;
    }
  }
  _up(e) {
    if (!this._ptrs.delete(e.pointerId)) return;
    try { this.dom.releasePointerCapture(e.pointerId); } catch (err) { /* already released */ }
    if (this._ptrs.size === 1) { this._mode = 'rotate'; return; }
    if (this._ptrs.size) return;
    // a flick keeps turning and slows down
    const s = this._lastStep;
    if (this._mode === 'rotate' && s && performance.now() - s.t < 60 && Math.abs(s.angle) > 1e-3) this._spin = { axis: s.axis, angle: s.angle };
    this._mode = null; this._lastStep = null;
    this.dispatchEvent({ type: 'end' });
  }
  _wheel(e) {
    e.preventDefault();
    this._spin = null;
    this.dispatchEvent({ type: 'start' });
    this.zoomAt(Math.exp(e.deltaY * 0.0012 * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1)), e.clientX, e.clientY);
    this.dispatchEvent({ type: 'end' });
  }
  stop() { this._spin = null; }
  // inertia and auto-rotation; true when the view moved
  update() {
    let moved = false;
    if (this._spin && !this._mode) {
      this.turn(this._spin.axis, this._spin.angle);
      this._spin.angle *= this.inertia;
      if (Math.abs(this._spin.angle) < 2e-4) this._spin = null;
      moved = true;
    }
    if (this.autoRotate && !this._mode) { this.turn(new THREE.Vector3(0, 0, 1), -2 * Math.PI / 3600 * this.autoRotateSpeed); moved = true; }
    return moved;
  }
}
const controls = new TrackControls(camera, canvas);

// lights: one main light (directional or spot), an even fill, the studio reflections
const key = new THREE.DirectionalLight(0xffffff, 1.5);
key.shadow.mapSize.set(2048, 2048);
key.shadow.bias = -0.0005;
const spot = new THREE.SpotLight(0xffffff, 3, 0, Math.PI / 6, 0.4, 0);
spot.shadow.mapSize.set(2048, 2048);
spot.shadow.bias = -0.0005;
const ambient = new THREE.AmbientLight(0xffffff, 0.35);
scene.add(key, key.target, spot, spot.target, ambient);

const ground = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ opacity: 0.32 }));
ground.receiveShadow = true;
scene.add(ground);

const boardGroup = new THREE.Group();     // the assembled board
const barrelGroup = new THREE.Group();    // plated barrels, shown assembled and exploded
const explodeGroup = new THREE.Group();   // one sheet per physical layer
explodeGroup.visible = false;
// The board turns over on this pivot (Bottom view): the camera, the lights and
// the shadow stay where they are, so both sides are seen in the same light.
const boardRoot = new THREE.Group();
boardRoot.add(boardGroup, barrelGroup, explodeGroup);
scene.add(boardRoot);
let flipNow = 0, flipTo = 0; // 0: top side up, 1: turned over (about the board's Y axis, mirrored left-right as in 2D)
function setFlip(v) {
  flipNow = v;
  boardRoot.rotation.y = v * Math.PI;
  boardRoot.updateMatrixWorld(true);
  U.pcbBoardRot.value.setFromMatrix4(boardRoot.matrixWorld);
  requestRender();
}

// ---------------------------------------------------------------- state
let board = null;     // the design on screen: data, geometry inputs, textures, stackup
let building = null;  // promise of the build in progress
let dirty = true;
// 0 assembled .. 1 apart by explodeHeight() .. EXPLODE_MAX: further apart, the same way
const EXPLODE_MAX = 4;
let explode = 0, explodeTarget = 0;
const requestRender = () => { dirty = true; };
controls.addEventListener('change', requestRender);
// grabbing the view ends an animation where it is, with the board settled on a side
controls.addEventListener('start', () => { if (tween) { tween = null; flipTo = Math.round(flipNow); setFlip(flipTo); updateViewButtons(); } });
// The wheel zooms toward the board's surface (or the exploded sheet) under the cursor.
// Assembled, that is the highest the surface stands (the top of copper, coat
// and ink), so the camera stops short of the tallest copper too.
controls.surface = ray => {
  if (!board) return null;
  if (explode > 0.001 && board.explodeBuilt) { const hit = ray.intersectObjects(explodeGroup.children, true)[0]; return hit ? hit.point : null; }
  const o = boardRoot.worldToLocal(ray.ray.origin.clone()), d = boardRoot.worldToLocal(ray.ray.origin.clone().add(ray.ray.direction)).sub(o);
  const zf = (o.z >= 0 ? 1 : -1) * surfaceTopZ();
  if (Math.abs(d.z) < 1e-9) return null;
  const t = (zf - o.z) / d.z;
  if (!(t > 0)) return null;
  o.addScaledVector(d, t);
  return insideOutline(o.x, o.y) ? boardRoot.localToWorld(o) : null;
};
controls.minSurface = 0.04; // mm: the camera stays this far off the surface
// A pan or turn close to the board must not take the camera into it: it backs
// out along its line of sight, to whichever face that leads (or past the edge).
const _ko = new THREE.Vector3(), _kt = new THREE.Vector3();
function insideOutline(x, y) {
  let inside = false;
  for (const r of board.regions) for (const ring of [r.outer, ...r.holes]) {
    for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
      const yi = ring[i + 1], yj = ring[j + 1];
      if ((yi > y) !== (yj > y) && x < (ring[j] - ring[i]) * (y - yi) / (yj - yi) + ring[i]) inside = !inside;
    }
  }
  return inside;
}
controls.constrain = () => {
  if (!board || explode > 0.001 || !camera.isPerspectiveCamera) return;
  const hz = surfaceTopZ() + controls.minSurface;
  const p = boardRoot.worldToLocal(_ko.copy(camera.position));
  if (Math.abs(p.z) >= hz || !insideOutline(p.x, p.y)) return;
  const b = p.clone().sub(boardRoot.worldToLocal(_kt.copy(controls.target)));
  if (b.lengthSq() < 1e-12) b.set(0, 0, 1); else b.normalize();
  let t;
  if (Math.abs(b.z) > 0.05) t = (Math.sign(b.z) * hz - p.z) / b.z;
  else { // looking along the board: back out past its edge
    t = 0.05;
    while (t < boardRadius() * 4 && insideOutline(p.x + b.x * t, p.y + b.y * t)) t *= 1.4;
  }
  camera.position.copy(boardRoot.localToWorld(p.addScaledVector(b, t)));
};

// ---------------------------------------------------------------- overlay / status
function showOverlay(msg, isError, progress) {
  const o = $('overlay');
  o.hidden = !msg;
  $('overlayMsg').textContent = msg || '';
  o.classList.toggle('error', !!isError);
  $('overlayBar').hidden = progress == null;
  if (progress != null) $('overlayBarFill').style.width = Math.round(progress * 100) + '%';
}
const nextFrame = () => new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));
async function step(msg, p) { showOverlay(msg, false, p); await nextFrame(); }

// ---------------------------------------------------------------- source
const source = () => window.CAMView3D || null;

// ---------------------------------------------------------------- rasterising
// Draw objects as white on a transparent canvas, in model units through the
// canvas transform; clear-polarity objects erase.
// A close-up is painted about its own corner (RO: origin, model units) so a
// path's single-precision points stay exact at any magnification, and only
// what reaches its area (RO.bb) is drawn.
const RO = { x: 0, y: 0, bb: null, cache: null };
const pathCache = new WeakMap(), bbCache = new WeakMap();
function pathOf(it) {
  const cache = RO.cache || pathCache;
  let p = cache.get(it);
  if (p) return p;
  const ox = RO.x, oy = RO.y;
  p = new Path2D();
  if (it.t === 'circ') p.arc(it.cx - ox, it.cy - oy, it.r, 0, Math.PI * 2);
  else {
    const q = it.pts;
    p.moveTo(q[0] - ox, q[1] - oy);
    for (let k = 2; k < q.length; k += 2) p.lineTo(q[k] - ox, q[k + 1] - oy);
    if (it.closed) p.closePath();
    if (it.holes) for (const h of it.holes) {
      p.moveTo(h[0] - ox, h[1] - oy);
      for (let k = 2; k < h.length; k += 2) p.lineTo(h[k] - ox, h[k + 1] - oy);
      p.closePath();
    }
  }
  cache.set(it, p);
  return p;
}
// an object's extent (model units, stroke included), for leaving out what a close-up does not reach
function bbOf(it, rings) {
  let b = bbCache.get(it);
  if (b) return b;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = q => { for (let k = 0; k + 1 < q.length; k += 2) { const x = q[k], y = q[k + 1]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } };
  if (it.t === 'circ') { x0 = it.cx - it.r; x1 = it.cx + it.r; y0 = it.cy - it.r; y1 = it.cy + it.r; }
  else if (it.t === 'text' && it.m) { const m = it.m, sc = Math.max(1, Math.hypot(m[0], m[1]), Math.hypot(m[2], m[3])), h = sc * (it.h || 0) * (2 + String(it.str || '').length); x0 = it.m[4] - h; x1 = it.m[4] + h; y0 = it.m[5] - h; y1 = it.m[5] + h; }
  else for (const q of rings || [it.pts]) if (q) add(q);
  const w = (it.w || 0) / 2;
  b = [x0 - w, y0 - w, x1 + w, y1 + w];
  bbCache.set(it, b);
  return b;
}
const outsideRO = (it, rings) => { if (!RO.bb) return false; const b = bbOf(it, rings); return b[2] < RO.bb[0] || b[0] > RO.bb[2] || b[3] < RO.bb[1] || b[1] > RO.bb[3]; };
// ---- a panel: the board drawn once per copy, through the copy's transform ----
// The snapshot of a panel holds `model` (the panel's own objects and every
// copy's drill holes), `source` (the board) and `copies` (affine transforms,
// board -> panel, model units). Objects wholly outside the board's box
// (`srcBB`) are left out of each copy unless `keepOff` (ODB++ to ODB++ repeats
// the board step whole).
let COPY = null; // the board box while a copy is drawn: objects wholly outside it are skipped
const offCopy = (it, rings) => { if (!COPY) return false; const b = bbOf(it, rings); return b[2] < COPY[0] || b[0] > COPY[2] || b[3] < COPY[1] || b[1] > COPY[3]; };
const mInv = m => { const d = m[0] * m[3] - m[1] * m[2], a = m[3] / d, b = -m[1] / d, c = -m[2] / d, e = m[0] / d; return [a, b, c, e, -(a * m[4] + c * m[5]), -(b * m[4] + e * m[5])]; };
const mApply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const mBB = (m, b) => { const p = [mApply(m, b[0], b[1]), mApply(m, b[2], b[1]), mApply(m, b[0], b[3]), mApply(m, b[2], b[3])]; return [Math.min(...p.map(q => q[0])), Math.min(...p.map(q => q[1])), Math.max(...p.map(q => q[0])), Math.max(...p.map(q => q[1]))]; };
// a close-up level's path cache, one per copy (each copy has its own origin there)
const copyStores = new WeakMap();
const copyCache = (cache, i) => { let st = copyStores.get(cache); if (!st) copyStores.set(cache, st = new Map()); let c = st.get(i); if (!c) st.set(i, c = new WeakMap()); return c; };
// fn(model) draws one model's objects on c (in its current transform); for a
// panel: the panel's own objects, then the board once per copy (or copy `only`).
// True when any call drew (fn returning false means it drew nothing).
function eachModel(c, snap, fn, only = null) {
  const src = snap.source;
  if (!src) return fn(snap.model) !== false;
  let any = false;
  if (only == null && fn(snap.model) !== false) any = true;
  const saved = { x: RO.x, y: RO.y, bb: RO.bb, cache: RO.cache }, detail = !!saved.cache;
  const ext = src.allBB || src.bb;
  snap.copies.forEach((m, i) => {
    if (only != null && i !== only) return;
    const inv = mInv(m), bb = saved.bb && mBB(inv, saved.bb);
    if (bb && (bb[2] < ext[0] || bb[0] > ext[2] || bb[3] < ext[1] || bb[1] > ext[3])) return; // the close-up does not reach this copy
    c.save();
    if (detail) {
      // paths relative to the close-up's origin as this copy sees it: exact at any magnification
      const [ox, oy] = mApply(inv, saved.x, saved.y);
      c.transform(m[0], m[1], m[2], m[3], 0, 0);
      Object.assign(RO, { x: ox, y: oy, bb, cache: copyCache(saved.cache, i) });
    } else { c.transform(m[0], m[1], m[2], m[3], m[4], m[5]); RO.bb = bb; }
    COPY = snap.keepOff ? null : snap.srcBB;
    try { if (fn(src) !== false) any = true; }
    finally { c.restore(); COPY = null; Object.assign(RO, saved); }
  });
  return any;
}
const HJ = { LEFT: 'left', CENTER: 'center', RIGHT: 'right' }, VJ = { UP: 1, CENTER: 0.5, DOWN: 0 };
const CAP = 7.16, CAP_RATIO = 0.7; // as in app.js drawText: Arial 10px cap height, PADS caps ~0.7 x height
// readFrom: for drawings, the side the text must read from (texts are
// mirrored about their anchor when placed the other way round); mirrored: the
// whole drawing is drawn mirrored
function drawText(c, it, readFrom, mirrored) {
  if (!it.str || !it.m) return;
  c.save();
  c.transform(it.m[0], it.m[1], it.m[2], it.m[3], it.m[4] - RO.x, it.m[5] - RO.y);
  const k = it.h * CAP_RATIO / CAP;
  c.scale(k, -k); // the text as placed on the board, mirrored on the bottom: this is the copper/ink, not a screen label
  const m = it.m, flip = !!readFrom && ((m[0] * m[3] - m[1] * m[2] > 0) !== !!mirrored) !== (readFrom === 'top');
  if (flip) c.scale(-1, 1);
  c.textAlign = flip ? ({ LEFT: 'right', RIGHT: 'left' }[it.hj] || HJ[it.hj] || 'right') : HJ[it.hj] || 'left'; c.textBaseline = 'alphabetic';
  c.font = '10px Arial, sans-serif';
  c.fillText(it.str, 0, (VJ[it.vj] ?? 0) * CAP);
  c.restore();
}
function drawItem(c, it, minW, readFrom, mirrored) {
  if (it.t === 'text') return drawText(c, it, readFrom, mirrored);
  if (it.t !== 'circ' && !(it.pts && it.pts.length >= 2)) return;
  const p = pathOf(it);
  if (it.fill) { c.fill(p, 'evenodd'); if (it.w > 0) { c.lineWidth = it.w; c.stroke(p); } }
  else { c.lineWidth = Math.max(it.w || 0, minW); c.stroke(p); }
}
function drawItems(c, list, minW, pred) {
  c.fillStyle = c.strokeStyle = '#fff'; c.lineCap = 'round'; c.lineJoin = 'round';
  for (const it of list) {
    if (pred && !pred(it)) continue;
    if ((RO.bb && outsideRO(it)) || offCopy(it)) continue;
    c.globalCompositeOperation = it.neg ? 'destination-out' : 'source-over';
    drawItem(c, it, minW);
  }
  c.globalCompositeOperation = 'source-over';
}
function drawOdb(c, ol, minW) {
  c.fillStyle = c.strokeStyle = '#fff'; c.lineJoin = 'round';
  const cache = RO.cache || pathCache, ox = RO.x, oy = RO.y;
  for (const op of ol.ops) {
    if ((RO.bb && outsideRO(op, op.rings || [op.pts])) || offCopy(op, op.rings || [op.pts])) continue;
    c.globalCompositeOperation = op.neg ? 'destination-out' : 'source-over';
    let p = cache.get(op);
    if (!p) {
      p = new Path2D();
      for (const r of op.rings || [op.pts]) {
        p.moveTo(r[0] - ox, r[1] - oy);
        for (let k = 2; k < r.length; k += 2) p.lineTo(r[k] - ox, r[k + 1] - oy);
        if (op.rings) p.closePath();
      }
      cache.set(op, p);
    }
    if (op.rings) c.fill(p, 'evenodd');
    else { c.lineCap = op.cap || 'round'; c.lineWidth = Math.max(op.w, minW); c.stroke(p); }
  }
  c.globalCompositeOperation = 'source-over';
}
const ODB_REPLACES = new Set(['pad', 'trace', 'via', 'copper']);
// One copper layer: the ODB++ export where there is one (as the 2D view's copper source), else the objects.
function drawCopper(c, snap, L, minW, model = snap.model) {
  const odbMode = model.odbDesign ? 'odb' : snap.odbMode;
  const ol = odbMode !== 'asc' && model.odb && model.odb.layers[L];
  const replace = ol && odbMode === 'odb';
  if (ol) drawOdb(c, ol, minW);
  drawItems(c, (model.byLayer || {})[L] || [], minW, it => D3.isCopperMetal(it) && !(replace && ODB_REPLACES.has(it.ot)));
}

// Paint layers into the channels of one texture: each paint() draws white,
// which is tinted to its channel colour and added. Software canvases: at
// texture size a GPU-backed canvas spends ~0.5 s per layer flushing.
function rasterChannels(tex, paints) {
  const { W, H, s, bb } = tex;
  const out = document.createElement('canvas'); out.width = W; out.height = H;
  const oc = out.getContext('2d', { willReadFrequently: true });
  oc.fillStyle = '#000'; oc.fillRect(0, 0, W, H);
  const scratch = tex.scratch || (tex.scratch = document.createElement('canvas'));
  if (scratch.width !== W || scratch.height !== H) { scratch.width = W; scratch.height = H; }
  const sc = scratch.getContext('2d', { willReadFrequently: true });
  const minW = 1 / s;
  const used = paints.map(([color, paint]) => {
    if (!paint) return false;
    sc.setTransform(1, 0, 0, 1, 0, 0); sc.globalCompositeOperation = 'source-over'; sc.clearRect(0, 0, W, H);
    sc.setTransform(s, 0, 0, -s, -(bb[0] - RO.x) * s, (bb[3] - RO.y) * s);
    if (paint(sc, minW) === false) return false;
    sc.setTransform(1, 0, 0, 1, 0, 0);
    sc.globalCompositeOperation = 'source-in'; sc.fillStyle = color; sc.fillRect(0, 0, W, H);
    sc.globalCompositeOperation = 'source-over';
    oc.globalCompositeOperation = 'lighter'; oc.drawImage(scratch, 0, 0); oc.globalCompositeOperation = 'source-over';
    return true;
  });
  return { canvas: out, used };
}
// One face texture: copper in red, mask openings in green, silkscreen in blue.
function rasterSide(snap, sideInfo, tex) {
  const r = rasterChannels(tex, [
    ['#f00', sideInfo.copper != null && ((c, minW) => eachModel(c, snap, M => drawCopper(c, snap, sideInfo.copper, minW, M)))],
    // soldermask openings: the mask layers, or the pads when the design has none
    ['#0f0', (c, minW) => {
      if (!sideInfo.mask.length && sideInfo.copper == null) return false;
      eachModel(c, snap, M => {
        const byLayer = M.byLayer || {};
        if (sideInfo.mask.length) for (const n of sideInfo.mask) drawItems(c, byLayer[n] || [], minW);
        else drawItems(c, byLayer[sideInfo.copper] || [], minW, D3.isPad);
      });
      return true;
    }],
    ['#00f', sideInfo.silkFrom === 'parts' ? ((c, minW) => eachModel(c, snap, M => drawItems(c, D3.silkPartItems(M, sideInfo.side), minW)))
      : sideInfo.silk.length && ((c, minW) => eachModel(c, snap, M => { for (const n of sideInfo.silk) drawItems(c, (M.byLayer || {})[n] || [], minW); }))],
  ]);
  return { canvas: r.canvas, stats: { copper: r.used[0], mask: r.used[1], silk: r.used[2] } };
}
function mkTex(c) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  t.anisotropy = renderer.capabilities.getMaxAnisotropy();
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  return t;
}

// ---------------------------------------------------------------- shaders
// Shared uniforms (values are shared objects, so a colour change needs no
// recompilation): texture placement, look, and the hole grid.
const U = {
  pcbUvMin: { value: new THREE.Vector2() }, pcbUvSize: { value: new THREE.Vector2(1, 1) },
  pcbTexel: { value: new THREE.Vector2(1 / 4096, 1 / 4096) },
  pcbMaskOnSub: { value: new THREE.Color() }, pcbMaskOnCu: { value: new THREE.Color() },
  pcbMaskRough: { value: 0.4 }, pcbMaskCoat: { value: 0.5 }, pcbHasMask: { value: 1 }, pcbGlare: { value: 0.45 },
  pcbFinish: { value: new THREE.Color() }, pcbFinishRough: { value: 0.25 },
  pcbFr4: { value: new THREE.Color(FR4.face) },
  pcbSilk: { value: new THREE.Color() }, pcbSilkOn: { value: 1 },
  pcbRelief: { value: 1.0 },
  pcbHoles: { value: null }, pcbCells: { value: null }, pcbIndex: { value: null },
  pcbGridO: { value: new THREE.Vector2() }, pcbGridCell: { value: new THREE.Vector2(1, 1) }, pcbGridN: { value: new THREE.Vector2(1, 1) },
  pcbHoleCount: { value: 0 },
  // a panel's V-scores, cut into both faces: (axis: 0 a line x = at, 1 a line y = at; at; from; to), mm
  pcbGrooves: { value: Array.from({ length: 64 }, () => new THREE.Vector4()) }, pcbGrooveN: { value: 0 }, pcbGrooveHalf: { value: 0 },
  pcbDim: { value: 1 }, pcbDecalGlow: { value: 0.45 },
  pcbBoardRot: { value: new THREE.Matrix3() }, // the board's turn (Bottom view): board to scene directions
  // a V-cut panel's substrate beyond the boards: scrap the router cuts off, so it
  // is not drawn (1 in the mask = hide)
  pcbOff: { value: null }, pcbOffOn: { value: 0 }, pcbOffMin: { value: new THREE.Vector2() }, pcbOffSize: { value: new THREE.Vector2(1, 1) },
};
const GRID_MAX = 48;
const MAX_GROOVES = 64;
const TEXW = 2048; // width of the hole data textures

const HOLE_PARS = /* glsl */`
varying vec2 vPcbXY;
uniform vec2 pcbUvMin, pcbUvSize, pcbTexel;
uniform highp sampler2D pcbHoles, pcbCells, pcbIndex;
uniform vec2 pcbGridO, pcbGridCell, pcbGridN;
uniform float pcbHoleCount;
uniform vec4 pcbGrooves[${MAX_GROOVES}];
uniform float pcbGrooveN, pcbGrooveHalf;
uniform highp sampler2D pcbOff;
uniform vec2 pcbOffMin, pcbOffSize;
uniform float pcbOffOn;
float pcbRough, pcbMetal, pcbCoat;
// a V-cut panel: the substrate outside the boards and rails is scrap the router
// cuts off along the board edges, so it is not drawn (nor are its walls)
bool pcbOffAt(vec2 p) {
  if (pcbOffOn < 0.5) return false;
  vec2 uv = (p - pcbOffMin) / pcbOffSize;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return false;
  return texture2D(pcbOff, uv).r > 0.5;
}
vec4 pcbTexel4(highp sampler2D t, int i) { return texelFetch(t, ivec2(i % ${TEXW}, i / ${TEXW}), 0); }
// signed distance (mm) from p to the nearest drill hole, negative inside
// signed distance (mm) from p to the nearest V-score groove's opening on the faces
float pcbGrooveDist(vec2 p) {
  float d = 1e6;
  for (int i = 0; i < ${MAX_GROOVES}; i++) {
    if (float(i) >= pcbGrooveN) break;
    vec4 g = pcbGrooves[i];
    float along = g.x < 0.5 ? p.y : p.x, across = g.x < 0.5 ? p.x : p.y;
    if (along < g.z || along > g.w) continue;
    d = min(d, abs(across - g.y) - pcbGrooveHalf);
  }
  return d;
}
float pcbHoleDist(vec2 p) {
  float gd = pcbGrooveN > 0.5 ? pcbGrooveDist(p) : 1e6;
  if (pcbHoleCount < 0.5) return gd;
  vec2 g = floor((p - pcbGridO) / pcbGridCell);
  if (g.x < 0.0 || g.y < 0.0 || g.x >= pcbGridN.x || g.y >= pcbGridN.y) return gd;
  vec4 cell = pcbTexel4(pcbCells, int(g.y * pcbGridN.x + g.x));
  int start = int(cell.x), count = int(cell.y);
  float d = 1e6;
  for (int k = 0; k < ${GRID_MAX}; k++) {
    if (k >= count) break;
    int h = int(pcbTexel4(pcbIndex, start + k).x);
    vec4 seg = pcbTexel4(pcbHoles, h * 2);
    float r = pcbTexel4(pcbHoles, h * 2 + 1).x;
    vec2 a = seg.xy, ab = seg.zw - seg.xy;
    float t = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-12), 0.0, 1.0);
    d = min(d, length(p - a - ab * t) - r);
  }
  return min(d, gd);
}
// coverage of this pixel by board material (holes cut, edges anti-aliased)
float pcbHoleAlpha() {
  if (pcbOffAt(vPcbXY)) return 0.0;
  float hd = pcbHoleDist(vPcbXY);
  float px = max(length(fwidth(vPcbXY)) * 0.7, 1e-6);
  return clamp(hd / px + 0.5, 0.0, 1.0);
}
`;

// The layer masks (pcbMask) have their own placement (pcbM*): the whole face
// for the board, a small area at high resolution for the close-up patch.
//
// The surface is made of real steps: flat levels (laminate, soldermask,
// copper, silkscreen ink in their combinations), each drawn where the layers
// put that combination, and walls along the outlines between them. pcbHCu is
// this side's outer copper thickness (mm), from the stackup.
const HEIGHT_PARS = /* glsl */`
uniform sampler2D pcbMask, pcbSoftTex;
uniform vec2 pcbMUvMin, pcbMUvSize, pcbMTexel;
uniform float pcbCuOn, pcbMaskOn, pcbSilkSide, pcbHasMask, pcbSilkOn, pcbHCu, pcbSoft, pcbUseSoftTex;
// how much of copper, soldermask coat and silkscreen ink the layers draw here
vec3 pcbPresence(vec4 m) { return vec3(m.r, 1.0 - m.g, m.b); }
// what is on the surface, with the layers switched on and off; ink goes on the
// coat (or on the bare board when there is no coat)
vec3 pcbClassOf(vec3 p) {
  float mOn = pcbHasMask * pcbMaskOn, mk = mOn * p.y;
  return vec3(p.x * pcbCuOn, mk, pcbSilkOn * pcbSilkSide * p.z * mix(1.0 - mOn, 1.0, mk));
}
// height (mm) above the laminate of a surface made of those
float pcbLevelHeight(vec3 k) { return k.x * pcbHCu + k.y * ${H_MASK} + k.z * ${H_SILK}; }
// shading relief only (the steps themselves are geometry): copper at its usual
// thickness, its edges softened under the coat as the coating levels them
float pcbHeightOf(vec4 m, vec4 mb) {
  float mask = pcbHasMask * pcbMaskOn * (1.0 - m.g);
  float cu = mix(m.r, mb.r, mask) * pcbCuOn;
  float silk = pcbSilkOn * pcbSilkSide * m.b * mix(1.0 - pcbHasMask * pcbMaskOn, 1.0, mask);
  return cu * ${H_CU} + mask * ${H_MASK} + silk * ${H_SILK};
}
`;
const FACE_PARS = HOLE_PARS + HEIGHT_PARS + /* glsl */`
uniform sampler2D pcbDecal;
uniform mat3 pcbBoardRot;
uniform float pcbSide, pcbDecalOn, pcbDim, pcbDecalGlow, pcbPatch, pcbCutOn;
uniform vec4 pcbCut;
vec3 pcbGlow = vec3(0.0);
uniform vec3 pcbMaskOnSub, pcbMaskOnCu, pcbFinish, pcbFr4, pcbSilk;
uniform float pcbMaskRough, pcbMaskCoat, pcbFinishRough, pcbRelief, pcbGlare;
uniform vec3 pcbLevel;
// the softened copper: a coarser mip of the layer masks, or (close-up patch) a blurred copy
float pcbHeight(vec2 uv) { return pcbHeightOf(texture2D(pcbMask, uv), pcbUseSoftTex > 0.5 ? texture2D(pcbSoftTex, uv) : texture(pcbMask, uv, pcbSoft)); }
`;

const FACE_MAP = /* glsl */`
// the board's face gives way to the close-up patch where that lies
if (pcbCutOn > 0.5 && all(greaterThan(vPcbXY, pcbCut.xy)) && all(lessThan(vPcbXY, pcbCut.zw))) discard;
vec2 pcbUv = (vPcbXY - pcbUvMin) / pcbUvSize;
vec2 pcbMUv = (vPcbXY - pcbMUvMin) / pcbMUvSize;
// PLANE (a level away from its combination is dropped before any other work)
{
  float ha = pcbHoleAlpha();
  if (ha <= 0.0) discard;
  diffuseColor.a = ha;
}
vec4 pcbM = texture2D(pcbMask, pcbMUv);
// the patch's texture carries the board outline in alpha
if (pcbPatch > 0.5 && pcbM.a < 0.5) discard;
float pcbCu = pcbM.r * pcbCuOn;
float pcbMaskA = pcbHasMask * pcbMaskOn * (1.0 - pcbM.g);
// silkscreen is printed on the soldermask: where the mask is open the ink is not applied
float pcbSilkA = pcbSilkOn * pcbSilkSide * pcbM.b * mix(1.0 - pcbHasMask * pcbMaskOn, 1.0, pcbMaskA);
vec3 pcbExposed = mix(pcbFr4, pcbFinish, pcbCu);
vec3 pcbCoated = mix(pcbMaskOnSub, pcbMaskOnCu, pcbCu);
vec3 pcbColor = mix(pcbExposed, pcbCoated, pcbMaskA);
pcbRough = mix(mix(0.65, pcbFinishRough, pcbCu), pcbMaskRough, pcbMaskA);
pcbMetal = (1.0 - pcbMaskA) * pcbCu;
pcbCoat = pcbMaskA * pcbMaskCoat * pcbGlare * 2.0;
pcbColor = mix(pcbColor, pcbSilk, pcbSilkA);
pcbRough = mix(pcbRough, 0.85, pcbSilkA);
pcbMetal *= 1.0 - pcbSilkA;
pcbCoat *= 1.0 - pcbSilkA;
// drawings and the selection, painted over everything; a net highlight dims the rest
pcbColor *= pcbDim;
if (pcbDecalOn > 0.5) {
  vec4 pcbD = texture2D(pcbDecal, pcbUv);
  pcbColor = mix(pcbColor, pcbD.rgb, pcbD.a);
  pcbRough = mix(pcbRough, 0.8, pcbD.a);
  pcbMetal *= 1.0 - pcbD.a;
  pcbCoat *= 1.0 - pcbD.a;
  pcbGlow = pcbD.rgb * pcbD.a * pcbDecalGlow;
}
diffuseColor.rgb *= pcbColor;
`;

const FACE_NORMAL = /* glsl */`
{
  // height gradient in mm per mm, from central differences on the layer texture
  float hx = pcbHeight(pcbMUv + vec2(pcbMTexel.x, 0.0)) - pcbHeight(pcbMUv - vec2(pcbMTexel.x, 0.0));
  float hy = pcbHeight(pcbMUv + vec2(0.0, pcbMTexel.y)) - pcbHeight(pcbMUv - vec2(0.0, pcbMTexel.y));
  vec2 grad = vec2(hx / (2.0 * pcbMTexel.x * pcbMUvSize.x), hy / (2.0 * pcbMTexel.y * pcbMUvSize.y)) * pcbRelief;
  vec3 nObj = normalize(vec3(-grad, 1.0) * vec3(1.0, 1.0, pcbSide));
  normal = normalize((viewMatrix * vec4(pcbBoardRot * nObj, 0.0)).xyz);
}
`;

// One layer sheet of the exploded board: coverage from one channel of a
// layer texture (or solid), holes cut, one colour and finish.
const SHEET_PARS = HOLE_PARS + /* glsl */`
uniform sampler2D pcbSheetTex;
uniform vec4 pcbChan;
uniform float pcbInvert, pcbSolid, pcbSheetRough, pcbSheetMetal, pcbSelOn, pcbDim, pcbDecalGlow, pcbFade;
uniform vec3 pcbSheetColor;
uniform sampler2D pcbSel;
vec3 pcbGlow = vec3(0.0);
`;
const SHEET_MAP = /* glsl */`
vec2 pcbUv = (vPcbXY - pcbUvMin) / pcbUvSize;
{
  float a = pcbSolid > 0.5 ? 1.0 : dot(texture2D(pcbSheetTex, pcbUv), pcbChan);
  if (pcbInvert > 0.5) a = 1.0 - a;
  float cov = min(pcbHoleAlpha(), smoothstep(0.3, 0.7, a));
  if (cov <= 0.02) discard;
  // with nets highlighted, the soldermask and silkscreen sheets thin out so the copper under them shows
  diffuseColor.a = cov * mix(1.0, pcbDim * 0.6, pcbFade);
  vec3 pcbC = pcbSheetColor * pcbDim;
  pcbRough = pcbSheetRough; pcbMetal = pcbSheetMetal; pcbCoat = 0.0;
  // highlighted nets on a copper sheet, as on the board's faces
  if (pcbSelOn > 0.5) {
    vec4 pcbD = texture2D(pcbSel, pcbUv);
    pcbC = mix(pcbC, pcbD.rgb, pcbD.a);
    pcbRough = mix(pcbRough, 0.8, pcbD.a);
    pcbMetal *= 1.0 - pcbD.a;
    pcbGlow = pcbD.rgb * pcbD.a * pcbDecalGlow;
  }
  diffuseColor.rgb *= pcbC;
}
`;

function patchShader(m, cacheKey, uniforms, pars, map, normal, extra = [], vert = null) {
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vPcbXY;' + (vert ? vert.pars : ''))
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPcbXY = position.xy;' + (vert ? vert.main : '') +
        // a panel's copies are instances of one copy: the board point is where this instance puts it
        '\n#ifdef USE_INSTANCING\nvPcbXY = (instanceMatrix * vec4(vPcbXY, 0.0, 1.0)).xy;\n#endif')
      .replace('#include <project_vertex>', '#include <project_vertex>\n' + (vert && vert.post || ''));
    // lights_physical_fragment is pulled in by an #include, so expand it before patching the clearcoat line
    const frag = sh.fragmentShader.replace('#include <lights_physical_fragment>', THREE.ShaderChunk.lights_physical_fragment);
    sh.fragmentShader = [
      ['#include <common>', '#include <common>\n' + pars],
      ['#include <map_fragment>', map],
      ['#include <roughnessmap_fragment>', 'float roughnessFactor = pcbRough;'],
      ['#include <metalnessmap_fragment>', 'float metalnessFactor = pcbMetal;'],
      ...(normal ? [['#include <normal_fragment_maps>', normal]] : []),
      ['material.clearcoat = clearcoat;', 'material.clearcoat = clearcoat * pcbCoat;'],
      ...extra,
    ].reduce((src, [from, to]) => {
      if (!src.includes(from)) throw new Error('3D view: three.js shader has no "' + from + '" to patch');
      return src.replace(from, to);
    }, frag);
  };
  m.customProgramCacheKey = () => cacheKey;
  return m;
}

// A level of the surface shows where the layers put its combination, read at
// full resolution as the walls are traced. Neighbouring levels overlap by a
// fraction of a pixel at their outline, under the wall: no ray can pass
// between a level, the wall and the next level.
const PLANE_CLASS = /* glsl */`
{
  vec3 p = pcbPresence(textureLod(pcbMask, pcbMUv, 0.0));
  vec3 kMin = pcbClassOf(step(vec3(0.85), p)), kMax = pcbClassOf(step(vec3(0.15), p));
  if (any(lessThan(pcbLevel, kMin - 0.5)) || any(greaterThan(pcbLevel, kMax + 0.5))) discard;
}
`;
// Walls along the outlines (board3d's contour tracing): one unit tall, the
// region they bound on the side away from their normal. Each end is lifted to
// the level on its side; the wall is shaded as the region it bounds.
const WALL_VERT = {
  pars: HEIGHT_PARS + /* glsl */`
uniform float pcbSide;
attribute float pcbStep;
float pcbBehind = 0.0;
vec3 pcbPAt(vec2 xy) { return step(0.5, pcbPresence(textureLod(pcbMask, (xy - pcbMUvMin) / pcbMUvSize, 0.0))); }
`,
  // A wall steps the layer it was traced from (pcbStep 0 copper, 1 coat, 2
  // ink) from absent to present, the other layers as they are half a pixel
  // inside (its top) and outside (its foot): read on the outline itself, a
  // layer whose edge lies there too (a mask opening the size of its pad) would
  // flip from vertex to vertex. A skirt (3) runs from the laminate up to the
  // surface inside it.
  main: /* glsl */`
{
  float e = pcbMTexel.x * pcbMUvSize.x;
  vec2 n = normal.xy;
  vec3 pIn = pcbPAt(position.xy - n * e), pOut = vec3(0.0);
  if (pcbStep < 2.5) {
    vec3 c = vec3(equal(vec3(pcbStep), vec3(0.0, 1.0, 2.0)));
    pIn = max(pcbPAt(position.xy - n * (0.5 * e)), c); pOut = pcbPAt(position.xy + n * (0.5 * e)) * (1.0 - c);
  }
  float hIn = pcbLevelHeight(pcbClassOf(pIn)), hOut = pcbStep > 2.5 ? 0.0 : pcbLevelHeight(pcbClassOf(pOut));
  // the side of a step is the higher region's: where this wall's own region is
  // the lower one (its edge shared with another layer's, as a pad's with its
  // mask opening), it takes the look of the other side, and stands a hair
  // behind the wall of that layer in the same place, which shows instead
  float lookSide = hIn < hOut ? -1.0 : 1.0;
  pcbBehind = 1.0 - step(0.0, lookSide);
  transformed.z = pcbSide * (position.z > 0.5 ? hIn : hOut);
  vPcbXY = position.xy - n * (0.5 * e * lookSide);
}
`,
  post: /* glsl */`gl_Position.z += pcbBehind * 2e-5 * gl_Position.w;`,
};
const GLOW = [['#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += pcbGlow;']];
// kind: 'plane' (one level, at its height) or 'wall'; patch: the close-up's textures
function boardFaceMaterial(face, patch, kind, level) {
  const m = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 1, metalness: 1, clearcoat: 1, clearcoatRoughness: 0.12, alphaToCoverage: true });
  const own = patch
    ? { pcbMask: patch.mask, pcbSoftTex: patch.softTex, pcbUseSoftTex: { value: 1 }, pcbMUvMin: patch.uvMin, pcbMUvSize: patch.uvSize, pcbMTexel: patch.texel, pcbSoft: { value: 0 }, pcbPatch: { value: 1 }, pcbCutOn: patch.cutOn, pcbCut: patch.cut }
    : { pcbMask: face.maskUniform, pcbSoftTex: face.maskUniform, pcbUseSoftTex: { value: 0 }, pcbMUvMin: U.pcbUvMin, pcbMUvSize: U.pcbUvSize, pcbMTexel: U.pcbTexel, pcbSoft: { value: 2 }, pcbPatch: { value: 0 } };
  const u = Object.assign({}, U, face.u, { pcbSide: { value: face.sign }, pcbLevel: { value: level || new THREE.Vector3() } }, own);
  const plane = kind === 'plane';
  if (!plane) m.side = THREE.DoubleSide; // a step can face either way (copper thinner than the coat)
  // a wall takes the look of the region it bounds, read just inside its
  // outline: as present or absent, not the edge's anti-aliased blend, which
  // changes from pixel to pixel along the outline and streaks the wall
  const map = plane ? FACE_MAP.replace(/\/\/ PLANE.*/, PLANE_CLASS)
    : FACE_MAP.replace(/\/\/ PLANE.*/, '').replace('vec4 pcbM = texture2D(pcbMask, pcbMUv);', 'vec4 pcbM = textureLod(pcbMask, pcbMUv, 0.0);\npcbM.rgb = step(vec3(0.5), pcbM.rgb);');
  return patchShader(m, 'pcb-' + kind, u, FACE_PARS, map, plane ? FACE_NORMAL : null, GLOW, plane ? null : WALL_VERT);
}
// opts: { tex, chan: [r, g, b, a], invert, solid, color, rough, metal }
function sheetMaterial(opts) {
  const m = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 1, metalness: 0, clearcoat: 0, alphaToCoverage: true, side: THREE.DoubleSide });
  m.userData.u = {
    pcbSheetTex: { value: opts.tex || null }, pcbChan: { value: new THREE.Vector4(...(opts.chan || [1, 0, 0, 0])) },
    pcbInvert: { value: opts.invert ? 1 : 0 }, pcbSolid: { value: opts.solid ? 1 : 0 },
    pcbSheetColor: { value: new THREE.Color(opts.color || '#ffffff') }, pcbSheetRough: { value: opts.rough ?? 0.6 }, pcbSheetMetal: { value: opts.metal ?? 0 },
    pcbSel: { value: opts.sel || null }, pcbSelOn: { value: 0 }, pcbFade: { value: opts.fade ? 1 : 0 },
    pcbGrooveN: { value: 0 }, // an exploded layer is shown whole: the grooves are a cut through the assembled panel
  };
  return patchShader(m, 'pcb-sheet', Object.assign({}, U, m.userData.u), SHEET_PARS, SHEET_MAP, null,
    [['#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += pcbGlow;']]);
}
// The board's edge as a cross-section: the soldermask coat, then the stackup
// between the outer copper layers (which are etched back from the edge), a
// band per layer read from a texture by height; the wall is one unit tall,
// moved and stretched to that span by placeStack().
const STACK_ROWS = 2048;
const stackTex = new THREE.DataTexture(new Uint8Array(4 * STACK_ROWS), 1, STACK_ROWS, THREE.RGBAFormat);
stackTex.colorSpace = THREE.SRGBColorSpace; stackTex.magFilter = THREE.NearestFilter; stackTex.minFilter = THREE.LinearFilter;
// A panel's V-score grooves: V-shaped, from each face down to the web left in
// the middle (board z = ±web / 2), as wide at the face as the angle makes them.
// The edge walls give way inside a groove (the notch where it leaves the panel);
// the groove's own sloped walls use this material too, so they show the stackup.
const grooveU = { pcbEdgeSpan: { value: new THREE.Vector2(-0.8, 0.8) }, pcbWeb: { value: 0 }, pcbVTan: { value: 0 } };
const edgeMaterial = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.75, metalness: 0, side: THREE.DoubleSide });
edgeMaterial.onBeforeCompile = sh => {
  Object.assign(sh.uniforms, grooveU, { pcbStack: { value: stackTex }, pcbGrooves: U.pcbGrooves, pcbGrooveN: U.pcbGrooveN,
    pcbHoles: U.pcbHoles, pcbCells: U.pcbCells, pcbIndex: U.pcbIndex, pcbGridO: U.pcbGridO, pcbGridCell: U.pcbGridCell, pcbGridN: U.pcbGridN, pcbHoleCount: U.pcbHoleCount,
    pcbOff: U.pcbOff, pcbOffOn: U.pcbOffOn, pcbOffMin: U.pcbOffMin, pcbOffSize: U.pcbOffSize });
  sh.vertexShader = sh.vertexShader
    .replace('#include <common>', '#include <common>\nvarying float vPcbZ;\nvarying vec2 vPcbXY;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPcbZ = position.z + 0.5;\nvPcbXY = position.xy;');
  sh.fragmentShader = sh.fragmentShader
    .replace('#include <common>', `#include <common>
varying float vPcbZ;
varying vec2 vPcbXY;
uniform sampler2D pcbStack;
uniform vec4 pcbGrooves[${MAX_GROOVES}];
uniform float pcbGrooveN, pcbWeb, pcbVTan;
uniform vec2 pcbEdgeSpan;
uniform highp sampler2D pcbHoles, pcbCells, pcbIndex;
uniform vec2 pcbGridO, pcbGridCell, pcbGridN;
uniform float pcbHoleCount;
uniform highp sampler2D pcbOff;
uniform vec2 pcbOffMin, pcbOffSize;
uniform float pcbOffOn;
vec4 pcbBand;
bool pcbOffAt(vec2 p) {
  if (pcbOffOn < 0.5) return false;
  vec2 uv = (p - pcbOffMin) / pcbOffSize;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return false;
  return texture2D(pcbOff, uv).r > 0.5;
}
vec4 pcbEdgeT4(highp sampler2D t, int i) { return texelFetch(t, ivec2(i % ${TEXW}, i / ${TEXW}), 0); }
// signed distance (mm) to the nearest hole or router slot, negative inside
float pcbCutDist(vec2 p) {
  vec2 g = floor((p - pcbGridO) / pcbGridCell);
  if (g.x < 0.0 || g.y < 0.0 || g.x >= pcbGridN.x || g.y >= pcbGridN.y) return 1e6;
  vec4 cell = pcbEdgeT4(pcbCells, int(g.y * pcbGridN.x + g.x));
  int start = int(cell.x), count = int(cell.y);
  float d = 1e6;
  for (int k = 0; k < ${GRID_MAX}; k++) {
    if (k >= count) break;
    int h = int(pcbEdgeT4(pcbIndex, start + k).x);
    vec4 seg = pcbEdgeT4(pcbHoles, h * 2);
    float r = pcbEdgeT4(pcbHoles, h * 2 + 1).x;
    vec2 a = seg.xy, ab = seg.zw - seg.xy;
    float t = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-12), 0.0, 1.0);
    d = min(d, length(p - a - ab * t) - r);
  }
  return d;
}`)
    .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
{
  float z = mix(pcbEdgeSpan.x, pcbEdgeSpan.y, vPcbZ), e = 1e-4;
  for (int i = 0; i < ${MAX_GROOVES}; i++) {
    if (float(i) >= pcbGrooveN) break;
    vec4 g = pcbGrooves[i];
    float along = g.x < 0.5 ? vPcbXY.y : vPcbXY.x, across = abs((g.x < 0.5 ? vPcbXY.x : vPcbXY.y) - g.y);
    if (along < g.z - e || along > g.w + e) continue;
    float lift = max(z - pcbWeb * 0.5, -pcbWeb * 0.5 - z); // height into the groove from its tip
    if (lift > 0.0 && across < lift * pcbVTan - e) discard;
  }
  // the edge and the grooves' walls give way where a router slot (or a hole) cuts through them
  if (pcbHoleCount > 0.5 && pcbCutDist(vPcbXY) < -0.004) discard;
  // and they are not drawn for the scrap outside the panel's boards
  if (pcbOffAt(vPcbXY)) discard;
}`)
    .replace('#include <map_fragment>', 'pcbBand = texture2D(pcbStack, vec2(0.5, clamp(vPcbZ, 0.0, 1.0)));\ndiffuseColor.rgb *= pcbBand.rgb;')
    .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(roughness, 0.35, pcbBand.a);')
    .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = pcbBand.a;');
};
edgeMaterial.customProgramCacheKey = () => 'pcb-edge';
// The edge's span (board z, bottom and top) and its bands, top first: [thickness, colour, copper]
function edgeBands() {
  const L = board.stack.layers, T = stackTotal(), mk = MASKS[settings.mask] || MASKS.green, hm = mk.c ? H_MASK : 0;
  const i0 = L[0].kind === 'copper' ? 1 : 0, i1 = L.length > 1 && L[L.length - 1].kind === 'copper' ? L.length - 1 : L.length;
  const bands = [];
  if (hm) bands.push([hm, mk.c, false]);
  for (const l of L.slice(i0, i1)) bands.push([l.t, l.kind === 'copper' ? COPPER : l.kind === 'core' ? FR4.core : FR4.edge, l.kind === 'copper']);
  if (hm) bands.push([hm, mk.c, false]);
  return { top: T / 2 - faces.top.u.pcbHCu.value + hm, bottom: -(T / 2 - faces.bottom.u.pcbHCu.value + hm), bands };
}
// Paint the bands into the edge texture, top row = top of the edge; alpha marks copper (metallic).
function paintStackTex() {
  const d = stackTex.image.data, e = edgeBands(), H = e.top - e.bottom;
  let z = H;
  const spans = e.bands.map(([t, c, cu]) => { const b = [z - t, z, c, cu]; z -= t; return b; });
  for (let r = 0; r < STACK_ROWS; r++) {
    const zz = (r + 0.5) / STACK_ROWS * H;
    const b = spans.find(b => zz >= b[0] && zz <= b[1]) || spans[spans.length - 1];
    const v = parseInt(b[2].slice(1), 16);
    d.set([v >> 16, (v >> 8) & 255, v & 255, b[3] ? 255 : 0], r * 4);
  }
  stackTex.needsUpdate = true;
  return e;
}
const platedMaterial = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.3, metalness: 1 });
const barrelMaterial = new THREE.MeshPhysicalMaterial({ color: FR4.edge, roughness: 0.85, metalness: 0 });
// Assembled, a hole's wall runs from laminate to laminate and each end is
// lifted to the surface around the hole: the ring of copper (and the coat, if
// the via is tented) at that side's thickness. The barrels are one unit tall,
// stretched by pcbBarrelScale; the close-up patch's texture is used where it lies.
const barrelU = { pcbDetSide: { value: 0 }, pcbBarrelScale: { value: 1 }, pcbBarrelOn: { value: 1 } };
// The close-up: up to DETAIL_LEVELS nested patches on the side facing the
// camera, finest first, each with its own textures, placement and the cut-out
// where the next finer one lies.
const DETAIL_LEVELS = 8;
const patchU = Array.from({ length: DETAIL_LEVELS }, () => ({ mask: { value: null }, softTex: { value: null }, uvMin: { value: new THREE.Vector2() }, uvSize: { value: new THREE.Vector2(1, 1) },
  texel: { value: new THREE.Vector2(1, 1) }, cutOn: { value: 0 }, cut: { value: new THREE.Vector4() } }));
const barrelRects = { value: Array.from({ length: DETAIL_LEVELS }, () => new THREE.Vector4()) };
for (const [m, key] of [[platedMaterial, 'pcb-plated'], [barrelMaterial, 'pcb-bare']]) {
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, barrelU, {
      pcbOff: U.pcbOff, pcbOffOn: U.pcbOffOn, pcbOffMin: U.pcbOffMin, pcbOffSize: U.pcbOffSize,
      pcbMaskT: faces.top.maskUniform, pcbMaskB: faces.bottom.maskUniform,
      ...Object.fromEntries(patchU.map((p, i) => ['pcbMaskP' + i, p.mask])), pcbPRect: barrelRects,
      pcbUvMin: U.pcbUvMin, pcbUvSize: U.pcbUvSize, pcbHasMask: U.pcbHasMask,
      pcbCuOnT: faces.top.u.pcbCuOn, pcbCuOnB: faces.bottom.u.pcbCuOn, pcbMaskOnT: faces.top.u.pcbMaskOn, pcbMaskOnB: faces.bottom.u.pcbMaskOn,
      pcbHCuT: faces.top.u.pcbHCu, pcbHCuB: faces.bottom.u.pcbHCu,
    });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
varying vec2 vPcbXY;
uniform sampler2D pcbMaskT, pcbMaskB, ${patchU.map((p, i) => 'pcbMaskP' + i).join(', ')};
uniform vec2 pcbUvMin, pcbUvSize;
uniform vec4 pcbPRect[${DETAIL_LEVELS}]; // each close-up level: uv min, 1 / size (size 0: none)
uniform float pcbDetSide, pcbBarrelScale, pcbBarrelOn, pcbHasMask, pcbCuOnT, pcbCuOnB, pcbMaskOnT, pcbMaskOnB, pcbHCuT, pcbHCuB;
float pcbRimH(vec4 m, float cuOn, float maskOn, float hcu) { return step(0.5, m.r) * cuOn * hcu + pcbHasMask * maskOn * step(0.5, 1.0 - m.g) * ${H_MASK}; }`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
if (pcbBarrelOn > 0.5) {
  float s = position.z > 0.0 ? 1.0 : -1.0;
  // the surface just outside the wall (wall normals point into the hole)
  vec2 xy = position.xy - normal.xy * 0.004, uv, uvP;
#ifdef USE_INSTANCING
  xy = (instanceMatrix * vec4(xy, 0.0, 1.0)).xy;
#endif
  uv = (xy - pcbUvMin) / pcbUvSize;
  vec4 m = s > 0.0 ? textureLod(pcbMaskT, uv, 0.0) : textureLod(pcbMaskB, uv, 0.0);
  // the finest close-up level that holds this point, on the side it is on
  bool found = pcbDetSide != s;
${patchU.map((p, i) => `  uvP = (xy - pcbPRect[${i}].xy) * pcbPRect[${i}].zw;
  if (!found && pcbPRect[${i}].z > 0.0 && all(greaterThan(uvP, vec2(0.0))) && all(lessThan(uvP, vec2(1.0)))) { m = textureLod(pcbMaskP${i}, uvP, 0.0); found = true; }`).join('\n')}
  float h = s > 0.0 ? pcbRimH(m, pcbCuOnT, pcbMaskOnT, pcbHCuT) : pcbRimH(m, pcbCuOnB, pcbMaskOnB, pcbHCuB);
  transformed.z += s * h / pcbBarrelScale;
}
vPcbXY = position.xy;
#ifdef USE_INSTANCING
vPcbXY = (instanceMatrix * vec4(vPcbXY, 0.0, 1.0)).xy;
#endif`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec2 vPcbXY;
uniform highp sampler2D pcbOff;
uniform vec2 pcbOffMin, pcbOffSize;
uniform float pcbOffOn;
bool pcbOffAt(vec2 p) {
  if (pcbOffOn < 0.5) return false;
  vec2 uv = (p - pcbOffMin) / pcbOffSize;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return false;
  return texture2D(pcbOff, uv).r > 0.5;
}`)
      .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif (pcbOffAt(vPcbXY)) discard;');
  };
  m.customProgramCacheKey = () => key;
}
// per side: which of its layers are shown, and its drawing / selection texture
// pcbHCu: the outer copper's thickness on that side; pcbCut: the area the close-up patch covers
const faceUniforms = () => ({ pcbCuOn: { value: 1 }, pcbMaskOn: { value: 1 }, pcbSilkSide: { value: 1 }, pcbDecal: { value: null }, pcbDecalOn: { value: 0 },
  pcbHCu: { value: H_CU }, pcbCutOn: { value: 0 }, pcbCut: { value: new THREE.Vector4() } });
const faces = {
  top: { sign: 1, maskUniform: { value: null }, u: faceUniforms() },
  bottom: { sign: -1, maskUniform: { value: null }, u: faceUniforms() },
};
// the levels: copper, coat, ink (0 or 1 each)
const LEVELS = [];
for (let c = 0; c < 2; c++) for (let k = 0; k < 2; k++) for (let i = 0; i < 2; i++) LEVELS.push(new THREE.Vector3(c, k, i));
const levelHeight = (l, hcu) => l.x * hcu + l.y * H_MASK + l.z * H_SILK;
for (const f of Object.values(faces)) {
  f.planeMats = LEVELS.map(l => boardFaceMaterial(f, null, 'plane', l));
  f.wallMat = boardFaceMaterial(f, null, 'wall');
  // where the patch overlaps the face, the patch wins
  const off = { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 };
  // per close-up level: the finer a level, the more it wins where levels overlap
  f.patch = patchU.map((p, i) => {
    const o = { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 - 2 * (DETAIL_LEVELS - i) };
    return { planes: LEVELS.map(l => Object.assign(boardFaceMaterial(f, p, 'plane', l), o)), wall: Object.assign(boardFaceMaterial(f, p, 'wall'), o) };
  });
}

const silkColor = () => {
  const s = settings.silk === 'auto' ? (settings.mask === 'white' || settings.mask === 'yellow' ? 'black' : 'white') : settings.silk;
  return s === 'off' ? null : SILK_COLORS[s];
};
function applyLook() {
  const mk = MASKS[settings.mask] || MASKS.green, fin = FINISHES[settings.finish] || FINISHES.enig;
  const fr4 = new THREE.Color(FR4.face);
  U.pcbHasMask.value = mk.c ? 1 : 0;
  if (mk.c) {
    const base = new THREE.Color(mk.c);
    // the coating is translucent: over bare laminate it darkens toward the
    // laminate, over copper it lifts toward the copper beneath
    U.pcbMaskOnSub.value.copy(base).lerp(fr4, 0.08).multiplyScalar(0.85);
    U.pcbMaskOnCu.value.copy(base).lerp(new THREE.Color('#b88a4a'), mk.show).multiplyScalar(mk.lift);
    U.pcbMaskRough.value = mk.rough; U.pcbMaskCoat.value = mk.coat;
  }
  U.pcbFinish.value.set(fin.c); U.pcbFinishRough.value = fin.rough;
  platedMaterial.color.set(fin.c).multiplyScalar(0.75); platedMaterial.userData.base = platedMaterial.color.clone(); platedMaterial.userData.dim = 1; platedMaterial.roughness = fin.rough + 0.15;
  const silk = silkColor();
  U.pcbSilkOn.value = silk ? 1 : 0;
  if (silk) U.pcbSilk.value.set(silk);
  if (board && board.edgeMesh) placeEdge(); // the coat on the edge
  if (board && board.explodeBuilt) buildExplode(); // sheet colours follow the look
  requestRender();
}

// ---------------------------------------------------------------- lighting
function applyLighting() {
  const L = settings.light;
  const col = new THREE.Color(L.color);
  key.color.copy(col); spot.color.copy(col);
  key.intensity = L.intensity; spot.intensity = L.intensity * 1.6;
  key.visible = L.type === 'directional' && L.intensity > 0;
  spot.visible = L.type === 'spot' && L.intensity > 0;
  spot.angle = THREE.MathUtils.degToRad(L.cone); spot.penumbra = L.soft / 100;
  ambient.intensity = L.ambient;
  scene.environmentIntensity = L.env;
  U.pcbGlare.value = L.glare;
  renderer.toneMappingExposure = L.exposure;
  updateShadows();
  placeLights();
  requestRender();
}
// Direction of the main light: fixed in place (az around the vertical, 0 =
// from the front; it stays put when the board is turned over), or relative to
// the view (az 0 = from the viewer, el up the screen).
const _v = new THREE.Vector3();
function placeLights() {
  const L = settings.light, R = boardRadius();
  const az = THREE.MathUtils.degToRad(L.az), el = THREE.MathUtils.degToRad(L.el);
  if (L.place === 'board') _v.set(Math.cos(el) * Math.sin(az), -Math.cos(el) * Math.cos(az), Math.sin(el));
  else _v.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).applyQuaternion(camera.quaternion);
  const t = controls.target;
  key.position.copy(_v).multiplyScalar(R * 4).add(t); key.target.position.copy(t);
  spot.position.copy(_v).multiplyScalar(R * 3).add(t); spot.target.position.copy(t);
  key.target.updateMatrixWorld(); spot.target.updateMatrixWorld();
}
function updateShadows() {
  const on = settings.shadow && settings.light.type !== 'uniform';
  key.castShadow = on && key.visible; spot.castShadow = on && spot.visible;
  ground.visible = on;
  const R = boardRadius(), sc = key.shadow.camera;
  sc.left = -R * 1.3; sc.right = R * 1.3; sc.top = R * 1.3; sc.bottom = -R * 1.3; sc.near = 0.1; sc.far = R * 10; sc.updateProjectionMatrix();
  spot.shadow.camera.near = R * 0.5; spot.shadow.camera.far = R * 8;
}
// Reflections that follow the view: turn the studio with the camera, so every
// side of the board sees it as the angled overview does.
const refQuat = (() => {
  const c = new THREE.PerspectiveCamera(); c.up.set(0, 0, 1);
  c.position.copy(viewDir('angled')); c.lookAt(0, 0, 0);
  return c.quaternion.clone().invert();
})();
const _q = new THREE.Quaternion();
function placeEnvironment() {
  if (settings.envFollow) scene.environmentRotation.setFromQuaternion(_q.copy(camera.quaternion).multiply(refQuat));
  else scene.environmentRotation.set(0, 0, 0);
}

// ---------------------------------------------------------------- geometry (mm, board centred)
function faceGeometry(regions, z, up) {
  const pos = [], nrm = [], idx = [];
  for (const r of regions) {
    const toV = ring => { const o = []; for (let i = 0; i < ring.length; i += 2) o.push(new THREE.Vector2(ring[i], ring[i + 1])); return o; };
    const contour = toV(r.outer), holes = r.holes.map(toV);
    const tris = THREE.ShapeUtils.triangulateShape(contour, holes);
    const base = pos.length / 3;
    for (const v of contour.concat(...holes)) { pos.push(v.x, v.y, z); nrm.push(0, 0, up ? 1 : -1); }
    for (const [a, b, c] of tris) {
      // triangulateShape winds like the contour (counter-clockwise): flip for the bottom face
      if (up) idx.push(base + a, base + b, base + c); else idx.push(base + a, base + c, base + b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setIndex(idx);
  return g;
}
// Vertical walls along rings, facing away from the material: outer rings come
// counter-clockwise and holes clockwise, so the right-hand normal of each edge
// points out of the board. Normals are smoothed across shallow corners only.
function wallGeometry(rings, z0, z1) {
  let quads = 0;
  for (const r of rings) quads += r.length / 2;
  const pos = new Float32Array(quads * 18), nrm = new Float32Array(quads * 18);
  const cosSmooth = Math.cos(35 * Math.PI / 180);
  let o = 0;
  for (const r of rings) {
    // r.open: a piece of wall, not a closed ring (no edge from the last point back to the first)
    const n = r.length / 2, open = !!r.open;
    if (n < (open ? 2 : 3)) continue;
    const en = []; // edge normals
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, dx = r[2 * j] - r[2 * i], dy = r[2 * j + 1] - r[2 * i + 1], l = Math.hypot(dx, dy) || 1;
      en.push([dy / l, -dx / l]);
    }
    const vn = (i, e) => { // normal at vertex i for edge e (e = i or i-1)
      if (open && (i === 0 || i === n - 1)) return en[Math.min(e, n - 2)];
      const p = en[(i - 1 + n) % n], q = en[i % n];
      if (p[0] * q[0] + p[1] * q[1] < cosSmooth) return en[e];
      const x = p[0] + q[0], y = p[1] + q[1], l = Math.hypot(x, y) || 1;
      return [x / l, y / l];
    };
    for (let i = 0; i < (open ? n - 1 : n); i++) {
      const j = (i + 1) % n;
      const ax = r[2 * i], ay = r[2 * i + 1], bx = r[2 * j], by = r[2 * j + 1];
      const na = vn(i, i), nb = vn(j, i);
      const V = [[ax, ay, z0, na], [bx, by, z0, nb], [bx, by, z1, nb], [ax, ay, z0, na], [bx, by, z1, nb], [ax, ay, z1, na]];
      for (const [x, y, z, nn] of V) { pos[o] = x; pos[o + 1] = y; pos[o + 2] = z; nrm[o] = nn[0]; nrm[o + 1] = nn[1]; nrm[o + 2] = 0; o += 3; }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos.subarray(0, o), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm.subarray(0, o), 3));
  return g;
}
// A V-cut panel's router slots: the walls they leave. Each slot capsule's
// outline (clockwise, the cut on its right) where it faces panel material:
// inside the panel, outside the board's cut-outs and outside the other
// capsules. Open pieces, or the whole ring when all of it stands.
function routeWallLines(caps, regions) {
  if (!caps.length) return [];
  const CELL = 2, grid = new Map(), key = (a, b) => a + ',' + b;
  caps.forEach((c, i) => {
    for (let a = Math.floor((Math.min(c.x1, c.x2) - c.r) / CELL); a <= Math.floor((Math.max(c.x1, c.x2) + c.r) / CELL); a++)
      for (let b = Math.floor((Math.min(c.y1, c.y2) - c.r) / CELL); b <= Math.floor((Math.max(c.y1, c.y2) + c.r) / CELL); b++) {
        const kk = key(a, b); if (!grid.has(kk)) grid.set(kk, []); grid.get(kk).push(i);
      }
  });
  const capDist = (c, x, y) => {
    const dx = c.x2 - c.x1, dy = c.y2 - c.y1, l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - c.x1) * dx + (y - c.y1) * dy) / l2)) : 0;
    return Math.hypot(x - c.x1 - t * dx, y - c.y1 - t * dy) - c.r;
  };
  const inOther = (x, y, self) => (grid.get(key(Math.floor(x / CELL), Math.floor(y / CELL))) || []).some(i => i !== self && capDist(caps[i], x, y) < 0);
  const rings = regions.map(r => ({ outer: r.outer, ob: D3.ringBB(r.outer), holes: r.holes.map(h => ({ r: h, bb: D3.ringBB(h) })) }));
  const inBB = (b, x, y) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3];
  const material = (x, y) => rings.some(R => inBB(R.ob, x, y) && D3.inRing(x, y, R.outer) && !R.holes.some(h => inBB(h.bb, x, y) && D3.inRing(x, y, h.r)));
  const out = [];
  caps.forEach((c, ci) => {
    const ring = holeRing(c), n = ring.length / 2, pts = [];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, ax = ring[2 * i], ay = ring[2 * i + 1], bx = ring[2 * j], by = ring[2 * j + 1];
      const m = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 0.1));
      for (let q = 0; q < m; q++) pts.push(ax + (bx - ax) * q / m, ay + (by - ay) * q / m);
    }
    const N = pts.length / 2, keep = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N, ax = pts[2 * i], ay = pts[2 * i + 1], bx = pts[2 * j], by = pts[2 * j + 1], l = Math.hypot(bx - ax, by - ay) || 1;
      // a step off the wall, away from the cut (whose side is on the right)
      const x = (ax + bx) / 2 - (by - ay) / l * 0.02, y = (ay + by) / 2 + (bx - ax) / l * 0.02;
      keep[i] = material(x, y) && !inOther(x, y, ci) ? 1 : 0;
    }
    if (keep.every(v => v)) { out.push(pts); return; }
    const s0 = keep.indexOf(0);
    let cur = null;
    for (let k = 1; k <= N; k++) {
      const i = (s0 + k) % N;
      if (!keep[i]) { if (cur) { out.push(cur); cur = null; } continue; }
      if (!cur) { cur = [pts[2 * i], pts[2 * i + 1]]; cur.open = true; }
      const j = (i + 1) % N; cur.push(pts[2 * j], pts[2 * j + 1]);
    }
    if (cur) out.push(cur);
  });
  return out;
}
// A hole's wall as a clockwise ring (a circle, or a stadium for a slot).
function holeRing(h) {
  const n = Math.max(12, Math.min(48, Math.round(2 * Math.PI * h.r / 0.05)));
  const dx = h.x2 - h.x1, dy = h.y2 - h.y1, len = Math.hypot(dx, dy);
  const out = [];
  if (len < 1e-9) {
    for (let i = 0; i < n; i++) { const a = -i / n * 2 * Math.PI; out.push(h.x1 + h.r * Math.cos(a), h.y1 + h.r * Math.sin(a)); }
    return out;
  }
  const a0 = Math.atan2(dy, dx), half = Math.max(6, n >> 1);
  // clockwise: around the end cap at (x2, y2), then back around (x1, y1)
  for (let i = 0; i <= half; i++) { const a = a0 + Math.PI / 2 - i / half * Math.PI; out.push(h.x2 + h.r * Math.cos(a), h.y2 + h.r * Math.sin(a)); }
  for (let i = 0; i <= half; i++) { const a = a0 - Math.PI / 2 - i / half * Math.PI; out.push(h.x1 + h.r * Math.cos(a), h.y1 + h.r * Math.sin(a)); }
  return out;
}
// A panel's holes split into the first copy's (own) and the panel's own (rest),
// with each copy's transform in the holes' space (mm about cx, cy): T_i = m_i · m_0⁻¹.
// Null when a copy does not hold the same number of holes as the first (then every hole is built).
function copyBarrels(holes, snap, k, cx, cy) {
  if (!snap.source || !snap.copies || snap.copies.length < 2) return null;
  const sb = snap.srcBB, inv = snap.copies.map(mInv), t = 1e-6 * Math.max(sb[2] - sb[0], sb[3] - sb[1]);
  const count = new Array(snap.copies.length).fill(0), own = [], rest = [];
  for (const h of holes) {
    const x = h.x1 / k + cx, y = h.y1 / k + cy;
    let c = -1;
    for (let i = 0; i < inv.length && c < 0; i++) {
      const [u, v] = mApply(inv[i], x, y);
      if (u >= sb[0] - t && u <= sb[2] + t && v >= sb[1] - t && v <= sb[3] + t) c = i;
    }
    if (c < 0) rest.push(h); else { count[c]++; if (c === 0) own.push(h); }
  }
  if (!own.length || count.some(n => n !== count[0])) return null;
  return { own, rest, mats: copyMats(snap, k, cx, cy) };
}
// each copy's transform relative to the first, in the 3D view's board space (mm about cx, cy)
function copyMats(snap, k, cx, cy) {
  const m0i = mInv(snap.copies[0]);
  return snap.copies.map(m => {
    // T = m · m0⁻¹ in model units; in hole space X = k (x - c): X' = L X + k (L c + t - c)
    const T = [m[0] * m0i[0] + m[2] * m0i[1], m[1] * m0i[0] + m[3] * m0i[1], m[0] * m0i[2] + m[2] * m0i[3], m[1] * m0i[2] + m[3] * m0i[3],
      m[0] * m0i[4] + m[2] * m0i[5] + m[4], m[1] * m0i[4] + m[3] * m0i[5] + m[5]];
    const tx = k * (T[0] * cx + T[2] * cy + T[4] - cx), ty = k * (T[1] * cx + T[3] * cy + T[5] - cy);
    return new THREE.Matrix4().set(T[0], T[2], 0, tx, T[1], T[3], 0, ty, 0, 0, 1, 0, 0, 0, 0, 1);
  });
}
// A panel's copies in the side rasters' pixels ([x, y, w, h], whole pixels around each),
// when every copy is turned by a multiple of 90° (then one copy's traced walls serve all).
function copyRects(snap, tex) {
  if (!snap.source || !snap.copies || snap.copies.length < 2) return null;
  if (!snap.copies.every(m => [m[0], m[1], m[2], m[3]].every(v => Math.abs(v) < 1e-9 || Math.abs(Math.abs(v) - 1) < 1e-9))) return null;
  return snap.copies.map(m => {
    const b = mBB(m, snap.srcBB);
    const x0 = Math.max(0, Math.floor((b[0] - tex.bb[0]) * tex.s)), x1 = Math.min(tex.W, Math.ceil((b[2] - tex.bb[0]) * tex.s));
    const y0 = Math.max(0, Math.floor((tex.bb[3] - b[3]) * tex.s)), y1 = Math.min(tex.H, Math.ceil((tex.bb[3] - b[1]) * tex.s));
    return [x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0)];
  });
}
// ---------------------------------------------------------------- outlines of the layers
// Walls along chains, one unit tall (z0 at the outer end, z1 at the region's),
// facing away from the region. A vertex's normal averages the edges within
// `sm` along the outline (by length), stopping at corners sharper than 40°:
// a traced straight line wobbles by a fraction of a pixel, and shiny copper
// would show every wobble as a stripe.
function chainWalls(chains, z0, z1, sm = 0) {
  let quads = 0;
  for (const c of chains) quads += c.pts.length / 2 - (c.closed ? 0 : 1);
  const pos = new Float32Array(quads * 18), nrm = new Float32Array(quads * 18), stepCh = new Float32Array(quads * 6);
  const cosSmooth = Math.cos(40 * Math.PI / 180);
  let o = 0;
  for (const { pts: r, closed, ch } of chains) {
    const n = r.length / 2, ne = closed ? n : n - 1;
    const en = [];
    for (let i = 0; i < ne; i++) {
      const j = (i + 1) % n, dx = r[2 * j] - r[2 * i], dy = r[2 * j + 1] - r[2 * i + 1], l = Math.hypot(dx, dy) || 1;
      en.push([dy / l, -dx / l]);
    }
    const el = [];
    for (let i = 0; i < ne; i++) { const j = (i + 1) % n; el.push(Math.hypot(r[2 * j] - r[2 * i], r[2 * j + 1] - r[2 * i + 1])); }
    const at = e => closed ? (e % ne + ne) % ne : e;
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
    const vn = (i, e) => { // normal at vertex i for edge e
      const pi = at(i - 1), qi = at(i);
      if (pi < 0 || qi >= ne || dot(en[pi], en[qi]) < cosSmooth) return en[e];
      let x = 0, y = 0;
      // backwards from the vertex, then forwards: edges until `sm` is covered
      for (const [first, stepE] of [[pi, -1], [qi, 1]]) {
        let left = Math.max(sm, 1e-9), k = first, prev = null, seen = 0;
        while (left > 0 && seen < ne) {
          const kk = at(k);
          if (kk < 0 || kk >= ne || (prev !== null && dot(en[prev], en[kk]) < cosSmooth)) break;
          const w = Math.min(el[kk], left);
          x += en[kk][0] * w; y += en[kk][1] * w;
          left -= el[kk]; prev = kk; k += stepE; seen++;
        }
      }
      const l = Math.hypot(x, y);
      return l > 1e-12 ? [x / l, y / l] : en[e];
    };
    for (let i = 0; i < ne; i++) {
      const j = (i + 1) % n;
      const ax = r[2 * i], ay = r[2 * i + 1], bx = r[2 * j], by = r[2 * j + 1];
      const na = vn(i, i), nb = vn(j, i);
      const V = [[ax, ay, z0, na], [bx, by, z0, nb], [bx, by, z1, nb], [ax, ay, z0, na], [bx, by, z1, nb], [ax, ay, z1, na]];
      for (const [x, y, z, nn] of V) { stepCh[o / 3] = ch || 0; pos[o] = x; pos[o + 1] = y; pos[o + 2] = z; nrm[o] = nn[0]; nrm[o + 1] = nn[1]; nrm[o + 2] = 0; o += 3; }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos.subarray(0, o), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm.subarray(0, o), 3));
  g.setAttribute('pcbStep', new THREE.BufferAttribute(stepCh.subarray(0, o / 3), 1));
  return g;
}
// Skirts along a rectangle (the close-up's border), points every `step` mm:
// counter-clockwise it bounds the inside (facing out), clockwise the outside.
// Their outer end is the laminate.
function skirtWalls(x0, y0, x1, y1, step, ccw, top) {
  const pts = [];
  const edge = (ax, ay, bx, by) => { const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / step)); for (let i = 0; i < n; i++) pts.push(ax + (bx - ax) * i / n, ay + (by - ay) * i / n); };
  edge(x0, y0, x1, y0); edge(x1, y0, x1, y1); edge(x1, y1, x0, y1); edge(x0, y1, x0, y0);
  if (!ccw) { const r = []; for (let i = pts.length - 2; i >= 0; i -= 2) r.push(pts[i], pts[i + 1]); pts.splice(0, pts.length, ...r); }
  return top ? chainWalls([{ pts, closed: true, ch: 3 }], 0, 1) : chainWalls([{ pts, closed: true, ch: 3 }], 1, 0);
}
// The walls of one side from its layer raster (canvas, with tex = { W, H,
// s px per model unit, bb }): copper, soldermask coat and silkscreen outlines.
// The bottom side's walls hang down: their ends are swapped so they still face out.
// Traced in workers, one per layer (layerWallsAsync), or here if they fail.
const WALL_TOL = 0.2; // pixels: a fifth
function wallsFromOutlines(perCh, tex, top, k, cx, cy, px) {
  const { s, bb, W, H } = tex, sm = 6 / s * k; // normals smoothed over six pixels: a traced outline is stepped at the pixel
  const toMM = (x, y) => [(bb[0] + (x + 0.5) / s - cx) * k, (bb[3] - (y + 0.5) / s - cy) * k];
  const t0 = performance.now(), chains = [], state = TR.layerState(px, W, H);
  perCh.forEach((cs, ch) => { for (const c of cs) { const p = TR.splitAtLayers(c.pts, c.closed, state, ch, 0.5, 0.5); for (let i = 0; i < p.length; i += 2) { const m = toMM(p[i], p[i + 1]); p[i] = m[0]; p[i + 1] = m[1]; } chains.push({ pts: p, closed: c.closed, ch }); } });
  const g = top ? chainWalls(chains, 0, 1, sm) : chainWalls(chains, 1, 0, sm);
  g.userData.chains = chains.length; g.userData.ms = performance.now() - t0;
  return g;
}
function layerPixels(canvas, tex) { return canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, tex.W, tex.H).data; }
let traceWorkers = null; // false once workers have failed: trace on the page
// make() gives the channel's bytes; called again if the worker fails, since
// the first copy went to it
function traceOff(make, W, H) {
  const here = () => TR.traceChannel(make(), W, H, WALL_TOL);
  if (traceWorkers === false || typeof Worker === 'undefined') return Promise.resolve(here());
  return new Promise(resolve => {
    let w;
    try {
      // the worker loads the same board3d-trace.js as the page
      const tag = document.querySelector('script[src^="board3d-trace.js"]'), q = tag ? tag.getAttribute('src').split('?')[1] : '';
      w = new Worker('board3d-trace-worker.js' + (q ? '?' + q : ''));
    }
    catch (e) { console.warn('3D view: trace worker unavailable:', e); traceWorkers = false; resolve(here()); return; }
    const done = r => { w.terminate(); resolve(r); };
    w.onmessage = e => done(e.data);
    w.onerror = e => { e.preventDefault(); console.warn('3D view: trace worker failed:', e.message); traceWorkers = false; done(here()); };
    const v = make();
    w.postMessage({ v, W, H, tol: WALL_TOL }, [v.buffer]);
  });
}
// cut: { rect: [x, y, w, h] } traces only that part of the canvas (pixels);
// { blank: [[x, y, w, h], …] } traces the canvas with those parts left empty
async function layerWallsAsync(canvas, tex, top, k, cx, cy, cut = null) {
  let T = tex, px;
  if (cut && cut.rect) {
    const [x, y, w, h] = cut.rect;
    px = canvas.getContext('2d', { willReadFrequently: true }).getImageData(x, y, w, h).data;
    T = { W: w, H: h, s: tex.s, bb: [tex.bb[0] + x / tex.s, tex.bb[3] - (y + h) / tex.s, tex.bb[0] + (x + w) / tex.s, tex.bb[3] - y / tex.s] };
  } else px = layerPixels(canvas, tex);
  if (cut && cut.blank) for (const [x, y, w, h] of cut.blank) for (let j = y; j < y + h; j++) px.fill(0, (j * tex.W + x) * 4, (j * tex.W + x + w) * 4);
  const { W, H } = T;
  const perCh = await Promise.all([0, 1, 2].map(ch => traceOff(() => TR.channel(px, W, H, ch, ch === 1), W, H)));
  return wallsFromOutlines(perCh, T, top, k, cx, cy, px);
}
function dataTexture(arr, rows) {
  const t = new THREE.DataTexture(arr, TEXW, rows, THREE.RGBAFormat, THREE.FloatType);
  t.minFilter = t.magFilter = THREE.NearestFilter; t.generateMipmaps = false; t.needsUpdate = true;
  return t;
}
// Point the shaders at the mask of panel substrate that is not PCB material (the
// scrap the router cuts off along the board edges), or clear it.
function useOffTex(off) {
  if (U.pcbOff.value) { U.pcbOff.value.dispose(); U.pcbOff.value = null; }
  U.pcbOffOn.value = 0;
  if (!off) return null;
  const data = new Uint8Array(off.nx * off.ny);
  for (let i = 0; i < data.length; i++) data[i] = off.masked[i] ? 255 : 0;
  const t = new THREE.DataTexture(data, off.nx, off.ny, THREE.RedFormat, THREE.UnsignedByteType);
  t.unpackAlignment = 1; t.minFilter = t.magFilter = THREE.NearestFilter; t.generateMipmaps = false; t.needsUpdate = true;
  U.pcbOff.value = t; U.pcbOffOn.value = 1;
  U.pcbOffMin.value.set(off.x0, off.y0);
  U.pcbOffSize.value.set(off.nx * off.cw, off.ny * off.ch);
  return { count: off.count, area: off.area, nx: off.nx, ny: off.ny, tex: t };
}
// Point the shaders at a set of hole textures (drills and router slots, or the slots alone).
function useHoleTex(t, grid, n) {
  U.pcbHoles.value = t.holes; U.pcbCells.value = t.cells; U.pcbIndex.value = t.index;
  U.pcbGridO.value.set(grid.x0, grid.y0); U.pcbGridCell.value.set(grid.cw, grid.ch); U.pcbGridN.value.set(grid.nx, grid.ny);
  U.pcbHoleCount.value = n;
}
function holeTextures(holes, grid) {
  const hr = Math.max(1, Math.ceil(holes.length * 2 / TEXW));
  const H = new Float32Array(TEXW * hr * 4);
  holes.forEach((h, i) => { H.set([h.x1, h.y1, h.x2, h.y2], i * 8); H[i * 8 + 4] = h.r; });
  const cells = grid.nx * grid.ny, cr = Math.max(1, Math.ceil(cells / TEXW));
  const C = new Float32Array(TEXW * cr * 4);
  for (let k = 0; k < cells; k++) { C[k * 4] = grid.start[k]; C[k * 4 + 1] = grid.count[k]; }
  const ir = Math.max(1, Math.ceil(grid.index.length / TEXW));
  const I = new Float32Array(TEXW * ir * 4);
  grid.index.forEach((v, k) => { I[k * 4] = v; });
  return { holes: dataTexture(H, hr), cells: dataTexture(C, cr), index: dataTexture(I, ir) };
}
function clearGroup(g) {
  for (const o of g.children.slice()) {
    g.remove(o);
    o.traverse(x => { if (x.geometry) x.geometry.dispose(); if (x.material && x.material.userData.u) x.material.dispose(); });
  }
}

// ---------------------------------------------------------------- stackup
const designCopper = model => Object.values(model.layers).filter(l => l.copper && !l.pseudo).length || model.maxLayer || 1;
const stackTotal = () => SU.total(board.stack);
function chooseStack(copper) {
  const pref = (settings.stackPref || {})[settings.fab + ':' + copper];
  const list = SU.presets(settings.fab);
  return clone(list.find(s => s.id === pref) || SU.pick(settings.fab, copper));
}
const clone = s => JSON.parse(JSON.stringify(s));
// The design copper layer that a stackup copper layer shows: outer to outer,
// inner layers in order; none when the stackup has more layers than the design.
function designLayerFor(stackIndex, stackCopper, designMax) {
  if (stackIndex === 1) return 1;
  if (stackIndex === stackCopper) return designMax > 1 ? designMax : null;
  return stackIndex < designMax ? stackIndex : null;
}

// ---------------------------------------------------------------- build
function disposeBoard() {
  dropDetail();
  clearGroup(boardGroup); clearGroup(barrelGroup); clearGroup(explodeGroup);
  if (!board) return;
  const t = new Set([board.tex.top, board.tex.bottom, U.pcbOff.value, ...Object.values(board.holeTex || {}), ...Object.values((board.routeTex && board.routeTex.tex) || {}), ...Object.values((board.drillTex && board.drillTex.tex) || {}), ...(board.innerTex || []).map(p => p.tex), ...Object.values(board.decal || {}).map(d => d.tex)]);
  for (const x of t) if (x) x.dispose();
}

async function build(reason) {
  const src = source();
  const snap = src && src.snapshot();
  if (!snap) {
    disposeBoard(); board = null; requestRender();
    showOverlay('Open a design to see it in 3D.', true);
    return;
  }
  const t0 = performance.now();
  const model = snap.model;
  await step('Reading the board outline and drill data…', 0.05);
  const data = D3.extract(model);
  // a panel: the layers' roles come from the board (the panel model holds only its own objects and the drills)
  if (snap.source) { data.top = D3.sideLayers(snap.source, 'top'); data.bottom = D3.sideLayers(snap.source, 'bottom'); }
  const k = data.mmPerUnit;
  const [bx0, by0, bx1, by1] = data.bb;
  const cx = (bx0 + bx1) / 2, cy = (by0 + by1) / 2;
  const toMM = r => { const o = new Array(r.length); for (let i = 0; i < r.length; i += 2) { o[i] = (r[i] - cx) * k; o[i + 1] = (r[i + 1] - cy) * k; } return o; };
  const regions = data.regions.map(r => ({ outer: toMM(r.outer), holes: r.holes.map(toMM) }));
  const holes = data.holes.map(h => ({ x1: (h.x1 - cx) * k, y1: (h.y1 - cy) * k, x2: (h.x2 - cx) * k, y2: (h.y2 - cy) * k, r: h.r * k, plated: h.plated }));
  // a V-cut panel's router slots (model units, panel frame): one capsule per segment, mm about the centre.
  // They are part of the board's shape, cut with the drill layer on or off.
  const rt = snap.panel && snap.panel.routes, routeCaps = [];
  if (rt && rt.paths) rt.paths.forEach((p, pi) => {
    const rr = (rt.radii && rt.radii[pi] != null ? rt.radii[pi] : rt.r) * k;
    for (let i = 2; i < p.length; i += 2)
      routeCaps.push({ x1: (p[i - 2] - cx) * k, y1: (p[i - 1] - cy) * k, x2: (p[i] - cx) * k, y2: (p[i + 1] - cy) * k, r: rr, plated: false, route: true });
  });
  // a V-cut panel: the PCB is the copies and the rails/frame; the substrate
  // beyond them is scrap the router cuts off along the board edges, so it is hidden
  const pso = snap.panel && snap.panel.solid;
  let off = null;
  if (pso) {
    const toMMA = r => { const o = new Array(r.length); for (let i = 0; i < r.length; i += 2) { o[i] = (r[i] - cx) * k; o[i + 1] = (r[i + 1] - cy) * k; } return o; };
    const rings = (pso.rings || []).map(toMMA);
    const rects = (pso.rects || []).map(b => [(b[0] - cx) * k, (b[1] - cy) * k, (b[2] - cx) * k, (b[3] - cy) * k]);
    off = D3.offPanelMask({ rings, rects }, [(bx0 - cx) * k, (by0 - cy) * k, (bx1 - cx) * k, (by1 - cy) * k]);
  }
  const Wmm = (bx1 - bx0) * k, Hmm = (by1 - by0) * k;

  // texture covering the board's extent, longest side at the chosen detail
  const maxTex = Math.min(renderer.capabilities.maxTextureSize, (QUALITY[settings.quality] || QUALITY.standard).px);
  const pad = Math.max(bx1 - bx0, by1 - by0) * 0.002;
  const tbb = [bx0 - pad, by0 - pad, bx1 + pad, by1 + pad];
  const s = Math.min(maxTex / (tbb[2] - tbb[0]), maxTex / (tbb[3] - tbb[1]), 80 / k); // at most 80 px per mm
  const W = Math.max(2, Math.ceil((tbb[2] - tbb[0]) * s)), H = Math.max(2, Math.ceil((tbb[3] - tbb[1]) * s));
  const texInfo = { W, H, s, bb: tbb };

  const tm = { extract: performance.now() - t0 };
  await step('Painting the top side…', 0.15);
  let t1 = performance.now();
  data.top.side = 'top'; data.bottom.side = 'bottom';
  const top = rasterSide(snap, data.top, texInfo);
  tm.top = performance.now() - t1;
  await step('Painting the bottom side…', 0.5);
  t1 = performance.now();
  const bottom = rasterSide(snap, data.bottom, texInfo);
  tm.bottom = performance.now() - t1;

  await step('Raising copper, soldermask and silkscreen…', 0.7);
  t1 = performance.now();
  // a panel: one copy's walls (drawn once per copy) and the rails' own
  const rects = copyRects(snap, texInfo);
  const trace = (cv, top) => rects
    ? Promise.all([layerWallsAsync(cv, texInfo, top, k, cx, cy, { rect: rects[0] }), layerWallsAsync(cv, texInfo, top, k, cx, cy, { blank: rects })])
    : layerWallsAsync(cv, texInfo, top, k, cx, cy);
  const [wTop, wBottom] = await Promise.all([trace(top.canvas, true), trace(bottom.canvas, false)]);
  const walls = { top: wTop, bottom: wBottom };
  tm.walls = performance.now() - t1;
  await step('Building the board…', 0.8);
  t1 = performance.now();
  disposeBoard();
  const offTex = useOffTex(off);
  const texTop = mkTex(top.canvas), texBot = mkTex(bottom.canvas);
  faces.top.maskUniform.value = texTop; faces.bottom.maskUniform.value = texBot;
  U.pcbUvMin.value.set((tbb[0] - cx) * k, (tbb[1] - cy) * k);
  U.pcbUvSize.value.set(W / s * k, H / s * k);
  U.pcbTexel.value.set(1 / W, 1 / H);

  const gbb = [-Wmm / 2 - 1, -Hmm / 2 - 1, Wmm / 2 + 1, Hmm / 2 + 1];
  const cutAll = holes.concat(routeCaps);
  const grid = D3.holeGrid(cutAll, gbb, { maxPerCell: GRID_MAX });
  const holeTex = holeTextures(cutAll, grid);
  let routeTex = null, drillTex = null;
  if (routeCaps.length) {
    const g2 = D3.holeGrid(routeCaps, gbb, { maxPerCell: GRID_MAX }); routeTex = { tex: holeTextures(routeCaps, g2), grid: g2 };
    const g0 = D3.holeGrid(holes, gbb, { maxPerCell: GRID_MAX }); drillTex = { tex: holeTextures(holes, g0), grid: g0 };
  }
  useHoleTex(holeTex, grid, cutAll.length);
  // a panel's V-scores (model units, panel frame) -> board mm about the centre
  const pnl = snap.panel || null;
  const grooves = pnl ? pnl.grooves.slice(0, MAX_GROOVES).map(g => {
    const [ca, cb] = g.axis === 'x' ? [cx, cy] : [cy, cx];
    return { axis: g.axis, at: (g.at - ca) * k, from: (g.from - cb) * k, to: (g.to - cb) * k };
  }) : [];
  grooves.forEach((g, i) => U.pcbGrooves.value[i].set(g.axis === 'x' ? 0 : 1, g.at, g.from, g.to));
  U.pcbGrooveN.value = grooves.length;

  const copper = designCopper(model);
  board = { snap, data, regions, holes, grooves, vcut: pnl ? { angle: pnl.angle, web: pnl.web } : null, Wmm, Hmm, k, cx, cy, texInfo, tex: { top: texTop, bottom: texBot }, holeTex, grid, drillTex, routeCaps, routeTex, holeMode: 'all', panelLayers: (snap.panel && snap.panel.layers) || { vcut: true, mill: true }, routeWalls: routeWallLines(routeCaps, regions),
    off: offTex, stats: { top: top.stats, bottom: bottom.stats }, walls, copper, maxLayer: model.maxLayer || copper, stack: chooseStack(copper), stackEdited: false, innerTex: null, explodeBuilt: false };
  buildMeshes();
  setupDecals();
  applyLayers(true);
  tm.meshes = performance.now() - t1;
  t1 = performance.now();
  if (reason !== 'refresh') goTo('angled', true);
  updateShadows(); placeLights(); placeEnvironment();
  renderer.compile(scene, camera);
  renderer.render(scene, camera); // first frame: texture upload and shader compile
  tm.firstFrame = performance.now() - t1;
  console.log(`3D view: ${snap.name}: ${W}x${H} texture, ${holes.length} holes, ${copper} copper layers, stackup ${board.stack.id}` +
    (offTex ? `, ${offTex.area} mm² of off-board substrate hidden` : '') +
    '; ' + Object.entries(tm).map(([k, v]) => `${k} ${v.toFixed(0)} ms`).join(', '));
  showOverlay(null);
  renderStackPanel();
  if (explodeTarget > 0) await ensureExplode();
  updateStatus(performance.now() - t0);
}

// The assembled board and the barrels, built once per design: the faces sit
// at z = 0 and the edge is one unit tall, and placeStack() moves and stretches
// them to the stackup, so a change of thickness needs no new geometry.
function buildMeshes() {
  clearGroup(boardGroup); clearGroup(barrelGroup);
  dropDetail();
  const { regions, holes } = board;
  for (const side of ['top', 'bottom']) {
    const f = faces[side], geo = faceGeometry(regions, 0, side === 'top');
    // one face per level, each showing where the layers put that level
    f.planes = LEVELS.map((l, i) => {
      const m = new THREE.Mesh(geo, f.planeMats[i]);
      m.userData.level = l; m.userData.side = side;
      boardGroup.add(m);
      return m;
    });
    f.planes[0].castShadow = true;
    const w = board.walls[side];
    if (Array.isArray(w)) {
      // a panel: the first copy's walls, once per copy, and the rails' own
      const mats = copyMats(board.snap, board.k, board.cx, board.cy);
      f.walls = new THREE.InstancedMesh(w[0], f.wallMat, mats.length);
      mats.forEach((t, i) => f.walls.setMatrixAt(i, t));
      f.walls.frustumCulled = false;
      f.railWalls = new THREE.Mesh(w[1], f.wallMat);
      boardGroup.add(f.walls, f.railWalls);
    } else {
      f.walls = new THREE.Mesh(w, f.wallMat); f.railWalls = null;
      boardGroup.add(f.walls);
    }
  }
  const edges = new THREE.Mesh(wallGeometry(regions.flatMap(r => [r.outer, ...r.holes]), -0.5, 0.5), edgeMaterial);
  edges.castShadow = true; boardGroup.add(edges);
  // the router slots' walls in their own mesh: the Milling layer hides them
  let routeEdge = null;
  if ((board.routeWalls || []).length) { routeEdge = new THREE.Mesh(wallGeometry(board.routeWalls, -0.5, 0.5), edgeMaterial); routeEdge.castShadow = true; boardGroup.add(routeEdge); }
  board.routeEdgeMesh = routeEdge;
  // the bare laminate's faces: clicks and the camera's distance are measured on them
  board.faceMeshes = [faces.top.planes[0], faces.bottom.planes[0]]; board.edgeMesh = edges;
  const plated = holes.filter(h => h.plated), bare = holes.filter(h => !h.plated);
  // barrels are built one unit tall around z = 0 and stretched to the stack they pass through
  const inst = copyBarrels(holes, board.snap, board.k, board.cx, board.cy);
  const barrels = (list, mat, name) => {
    if (!list.length) return;
    const geo = wallGeometry(list.map(holeRing), -0.5, 0.5);
    let m;
    if (inst && name !== 'panel') {
      // a panel: one copy's barrels, drawn once per copy (a 10 x 10 panel would otherwise hold 100 sets of walls)
      m = new THREE.InstancedMesh(geo, mat, inst.mats.length);
      inst.mats.forEach((t, i) => m.setMatrixAt(i, t));
      m.frustumCulled = false;
    } else m = new THREE.Mesh(geo, mat);
    m.name = name; barrelGroup.add(m);
  };
  if (inst) {
    barrels(inst.own.filter(h => h.plated), platedMaterial, 'plated');
    barrels(inst.own.filter(h => !h.plated), barrelMaterial, 'bare');
    barrels(inst.rest, barrelMaterial, 'panel');
  } else {
    barrels(plated, platedMaterial, 'plated');
    barrels(bare, barrelMaterial, 'bare');
  }
  placeStack();
}
// Each side's outer copper thickness, and the laminate's surface (board z, >= 0) under it.
const sideCu = side => faces[side].u.pcbHCu.value;
const laminateZ = side => stackTotal() / 2 - sideCu(side);
// the highest the surface can stand (copper, coat and ink), above the board's centre
const surfaceTopZ = () => Math.max(laminateZ('top') + sideCu('top'), laminateZ('bottom') + sideCu('bottom')) + H_MASK + H_SILK;
function placeEdge() {
  const e = paintStackTex();
  board.edgeMesh.position.z = (e.top + e.bottom) / 2;
  board.edgeMesh.scale.z = Math.max(e.top - e.bottom, 1e-4);
  placeGrooves(e);
}
// The V-score grooves' sloped walls, for the edge's span e: two per face per
// score, from the face (as wide as the angle makes it there) down to the web.
// Built in the edge's unit height, placed and stretched as the edge is.
function placeGrooves(e) {
  const old = boardGroup.getObjectByName('grooves');
  if (old) { boardGroup.remove(old); old.geometry.dispose(); }
  grooveU.pcbEdgeSpan.value.set(e.bottom, e.top);
  const G = board.grooves || [];
  if (!G.length) { U.pcbGrooveHalf.value = 0; return; }
  const T = Math.max(e.top - e.bottom, 1e-4), mid = (e.top + e.bottom) / 2;
  const web = Math.min(Math.max(board.vcut.web || 0, 0), stackTotal() * 0.95);
  const tan = Math.tan(Math.max(1, Math.min(170, board.vcut.angle || 30)) / 2 * Math.PI / 180);
  grooveU.pcbWeb.value = web; grooveU.pcbVTan.value = tan;
  U.pcbGrooveHalf.value = Math.max(0, (e.top - web / 2) * tan);
  const pos = [], zu = z => (z - mid) / T;
  const quad = (a, b, c, d) => pos.push(...a, ...b, ...c, ...a, ...c, ...d);
  for (const g of G) {
    const P = (along, across, z) => g.axis === 'x' ? [g.at + across, along, zu(z)] : [along, g.at + across, zu(z)];
    for (const [zs, zt] of [[e.top, web / 2], [e.bottom, -web / 2]]) {
      const h = Math.max(0, Math.abs(zs - zt)) * tan;
      for (const sg of [-1, 1]) quad(P(g.from, sg * h, zs), P(g.to, sg * h, zs), P(g.to, 0, zt), P(g.from, 0, zt));
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  const m = new THREE.Mesh(geo, edgeMaterial);
  m.name = 'grooves'; m.position.z = mid; m.scale.z = T; m.castShadow = true;
  m.visible = !board.panelLayers || board.panelLayers.vcut !== false;
  U.pcbGrooveN.value = m.visible ? G.length : 0;
  boardGroup.add(m);
}
// Fit the board to the stackup: the levels' heights, each side's copper
// thickness, the edge's span and bands, the close-up patch, the exploded sheets.
function placeStack() {
  const L = board.stack.layers;
  faces.top.u.pcbHCu.value = L[0].kind === 'copper' ? L[0].t : 0;
  faces.bottom.u.pcbHCu.value = L.length > 1 && L[L.length - 1].kind === 'copper' ? L[L.length - 1].t : 0;
  for (const side of ['top', 'bottom']) {
    const f = faces[side], z = laminateZ(side), hcu = sideCu(side);
    for (const m of f.planes) m.position.z = f.sign * (z + levelHeight(m.userData.level, hcu));
    f.walls.position.z = f.sign * z;
    if (f.railWalls) f.railWalls.position.z = f.sign * z;
    if (detail && detail.side === side) {
      for (const m of detail.planes) m.position.z = f.sign * (z + levelHeight(m.userData.level, hcu));
      for (const m of detail.flat) m.position.z = f.sign * z;
    }
  }
  placeEdge();
  if (board.explodeBuilt) buildExplode();
  layoutExplode();
  requestRender();
}

// ---------------------------------------------------------------- explode
// Sheets top to bottom: silkscreen, soldermask, the stackup, soldermask, silkscreen.
function explodeLayers() {
  const out = [], T = stackTotal(), silk = silkColor(), mask = MASKS[settings.mask] || MASKS.green;
  const surface = (side, z, dir) => {
    const face = side === 'top' ? board.tex.top : board.tex.bottom, st = board.stats[side], on = sideOn(side);
    const list = [];
    if (mask.c && on.mask) list.push({ kind: 'mask', name: (side === 'top' ? 'Top' : 'Bottom') + ' soldermask', detail: '≈0.02 mm', t: H_MASK, sheet: { tex: face, chan: [0, 1, 0, 0], invert: true, color: mask.c, rough: mask.rough, fade: true }, swatch: mask.c });
    if (silk && st.silk && on.silk) list.push({ kind: 'silk', name: (side === 'top' ? 'Top' : 'Bottom') + ' silkscreen', detail: 'ink', t: H_SILK, sheet: { tex: face, chan: [0, 0, 1, 0], color: silk, rough: 0.85, fade: true }, swatch: silk });
    if (dir > 0) list.reverse(); // top: silkscreen above the mask
    let zz = z;
    for (const l of (dir > 0 ? list.slice().reverse() : list)) { l.z = zz + dir * l.t / 2; zz += dir * l.t; }
    return list;
  };
  out.push(...surface('top', T / 2, 1));
  let z = T / 2;
  const nStack = board.stack.copper;
  for (const l of board.stack.layers) {
    const e = { kind: l.kind, name: l.name, detail: `${l.t.toFixed(3)} mm` + (l.kind === 'copper' ? ` · ${l.weight}` : l.material ? ` · ${l.material}` : ''), t: l.t, z: z - l.t / 2 };
    if (l.kind === 'copper') {
      const L = designLayerFor(l.index, nStack, board.maxLayer);
      const src = L === 1 ? { tex: board.tex.top, chan: [1, 0, 0, 0] } : L === board.maxLayer && L > 1 ? { tex: board.tex.bottom, chan: [1, 0, 0, 0] } : L != null && board.innerTex ? board.innerTex.find(p => p.L === L) : null;
      e.L = L;
      if (L == null) e.detail += ' · not in the design';
      else if (!layerVis(L)) e.detail += ' · hidden';
      e.sheet = src && layerVis(L) ? { tex: src.tex, chan: src.chan, color: COPPER, rough: 0.33, metal: 1 } : null;
      e.swatch = COPPER;
    } else {
      e.slab = { color: l.kind === 'core' ? FR4.core : FR4.prepreg };
      e.swatch = e.slab.color;
    }
    out.push(e);
    z -= l.t;
  }
  out.push(...surface('bottom', -T / 2, -1));
  return out;
}
// Inner copper layers, three to a texture (red, green, blue), painted on first use.
async function ensureExplode() {
  if (!board) return;
  const inner = [];
  for (let L = 2; L < board.maxLayer; L++) inner.push(L);
  if (!board.innerTex && inner.length) {
    board.innerTex = [];
    for (let i = 0; i < inner.length; i += 3) {
      await step(`Painting inner copper layers ${inner[i]}–${inner[Math.min(i + 2, inner.length - 1)]}…`, i / inner.length);
      const group = inner.slice(i, i + 3);
      const r = rasterChannels(board.texInfo, group.map((L, j) => [['#f00', '#0f0', '#00f'][j], (c, minW) => eachModel(c, board.snap, M => drawCopper(c, board.snap, L, minW, M))]));
      const tex = mkTex(r.canvas);
      group.forEach((L, j) => board.innerTex.push({ L, tex, chan: [j === 0 ? 1 : 0, j === 1 ? 1 : 0, j === 2 ? 1 : 0, 0] }));
    }
    if (board.texInfo.scratch) board.texInfo.scratch.width = board.texInfo.scratch.height = 1;
    showOverlay(null);
  } else if (!board.innerTex) board.innerTex = [];
  if (!board.explodeBuilt) { board.explodeBuilt = true; buildExplode(); }
}
function buildExplode() {
  clearGroup(explodeGroup);
  const rings = board.regions.flatMap(r => [r.outer, ...r.holes]); // exploded layers are shown whole
  board.layers = explodeLayers();
  for (const l of board.layers) {
    const g = new THREE.Group();
    if (l.sheet) {
      const m = new THREE.Mesh(faceGeometry(board.regions, 0, true), sheetMaterial(l.sheet));
      m.castShadow = true;
      g.add(m);
      if (l.kind === 'copper' && l.L != null) g.userData.sheetU = m.material.userData.u;
    } else if (l.slab) {
      const mat = sheetMaterial({ solid: true, color: l.slab.color, rough: 0.7 });
      const top = new THREE.Mesh(faceGeometry(board.regions, l.t / 2, true), mat);
      const bot = new THREE.Mesh(faceGeometry(board.regions, -l.t / 2, false), mat);
      const wall = new THREE.Mesh(wallGeometry(rings, -l.t / 2, l.t / 2), new THREE.MeshPhysicalMaterial({ color: l.slab.color, roughness: 0.75 }));
      wall.material.userData.u = {}; // disposed with the group
      for (const m of [top, bot, wall]) { m.castShadow = true; g.add(m); }
    }
    g.userData.layer = l;
    explodeGroup.add(g);
  }
  buildLabels();
  layoutExplode();
  selKey = null; paintDecal();
}
// Spread the sheets evenly over a height comparable to the board, at the
// explode fraction; the barrels stretch from the top to the bottom copper.
function layoutExplode() {
  if (!board) return;
  const e = explode, exploded = e > 0.001 && board.explodeBuilt;
  boardGroup.visible = !exploded;
  explodeGroup.visible = exploded;
  const T = stackTotal();
  const bare = barrelGroup.getObjectByName('bare');
  if (bare) bare.visible = !exploded;
  const pnlB = barrelGroup.getObjectByName('panel');
  if (pnlB) pnlB.visible = !exploded;
  let zTop = laminateZ('top'), zBot = -laminateZ('bottom');
  barrelU.pcbBarrelOn.value = exploded ? 0 : 1;
  if (exploded) {
    const layers = explodeGroup.children, n = layers.length;
    const spacing = Math.max(explodeHeight() / Math.max(1, n - 1), T * 1.5);
    const zc = []; // exploded centres
    layers.forEach((g, i) => {
      const l = g.userData.layer, zE = ((n - 1) / 2 - i) * spacing;
      g.position.z = l.z + (zE - l.z) * e;
      zc.push(g.position.z);
    });
    const cu = layers.filter(g => g.userData.layer.kind === 'copper');
    if (cu.length) { zTop = cu[0].position.z; zBot = cu[cu.length - 1].position.z; }
  }
  const plated = barrelGroup.getObjectByName('plated');
  for (const m of [plated, bare, barrelGroup.getObjectByName('panel'), barrelGroup.getObjectByName('sel')]) if (m) { m.position.z = (zTop + zBot) / 2; m.scale.z = Math.max(1e-4, zTop - zBot); }
  barrelU.pcbBarrelScale.value = Math.max(1e-4, zTop - zBot);
  // shadow catcher under whatever is lowest
  // under whatever is lowest, with the board either way up
  let zExt = T / 2;
  if (exploded) for (const g of explodeGroup.children) zExt = Math.max(zExt, Math.abs(g.position.z) + g.userData.layer.t);
  ground.position.set(0, 0, -zExt - Math.max(2, Math.max(board.Wmm, board.Hmm) * 0.06));
  const size = Math.max(board.Wmm, board.Hmm);
  ground.scale.set(size * 4, size * 4, 1);
  $('labels').hidden = !exploded || e < 0.15;
  requestRender();
}
// Layer names beside the exploded stack, kept next to the board's right-hand edge on screen.
function buildLabels() {
  const box = $('labels');
  box.innerHTML = '';
  for (const g of explodeGroup.children) {
    const l = g.userData.layer, d = document.createElement('div');
    d.className = 'lbl';
    d.innerHTML = '<span class="sw"></span><span></span><i></i>';
    d.children[0].style.background = l.swatch;
    d.children[1].textContent = l.name;
    d.children[2].textContent = l.detail;
    g.userData.label = d;
    box.appendChild(d);
  }
}
const _p = new THREE.Vector3();
function placeLabels() {
  if ($('labels').hidden || !board) return;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  // anchor at the board corner that is furthest right on screen, or furthest
  // left when the names would not fit on the right
  const corners = [[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([sx, sy]) => [sx * board.Wmm / 2, sy * board.Hmm / 2]);
  let right = corners[0], left = corners[0], rx = -Infinity, lx = Infinity;
  for (const c of corners) { _p.set(c[0], c[1], 0).applyMatrix4(boardRoot.matrixWorld).project(camera); if (_p.x > rx) { rx = _p.x; right = c; } if (_p.x < lx) { lx = _p.x; left = c; } }
  const box = $('labels'), need = Math.max(0, ...explodeGroup.children.map(g => (g.userData.label && g.userData.label.offsetWidth) || 0)) + 16;
  const roomR = w - (rx + 1) / 2 * w, roomL = (lx + 1) / 2 * w;
  const onLeft = roomR < need && (roomL >= need || roomL > roomR);
  box.classList.toggle('left', onLeft);
  const best = onLeft ? left : right;
  // where neither side has room, the names overlap the board rather than leave the view
  const clampX = x => (onLeft ? Math.max(x, need) : Math.min(x, w - need));
  for (const g of explodeGroup.children) {
    const d = g.userData.label;
    if (!d) continue;
    _p.set(best[0], best[1], g.position.z).applyMatrix4(boardRoot.matrixWorld).project(camera);
    d.style.left = clampX((_p.x + 1) / 2 * w) + 'px';
    d.style.top = ((1 - _p.y) / 2 * h) + 'px';
    d.style.display = _p.z > 1 ? 'none' : '';
  }
}
async function setExplode(v, animate) {
  explodeTarget = Math.max(0, Math.min(EXPLODE_MAX, v));
  $('rngExplode').value = Math.round(explodeTarget * 100);
  $('outExplode').textContent = Math.round(explodeTarget * 100) + '%';
  if (explodeTarget > 0) await ensureExplode();
  if (!animate) { explode = explodeTarget; layoutExplode(); }
}

// ---------------------------------------------------------------- status
function updateStatus(ms) {
  const b = board;
  if (!b) { $('st3d').textContent = ''; return; }
  const notes = [];
  notes.push(`${b.Wmm.toFixed(2)} × ${b.Hmm.toFixed(2)} × ${stackTotal().toFixed(2)} mm`);
  notes.push(`${b.copper} copper layer${b.copper === 1 ? '' : 's'}`);
  notes.push(`${b.holes.length} hole${b.holes.length === 1 ? '' : 's'}`);
  if (!b.data.outlineFound) notes.push('no closed board outline: showing the bounding box');
  for (const side of ['top', 'bottom']) {
    const info = b.data[side];
    if (info.copper != null && info.maskFromPads && MASKS[settings.mask].c) notes.push(`no ${side} soldermask layer: openings taken from the pads`);
    if (info.silkFrom === 'named') notes.push(`${side} silkscreen from ${info.silk.map(n => b.snap.model.layers[n].name).join(', ')}`);
    else if (info.silkFrom === 'parts') notes.push(`no ${side} silkscreen layer: printed from the part outlines and reference designators`);
  }
  if (b.data.edgeRoutes) notes.push(`${b.data.edgeRoutes} routing stroke${b.data.edgeRoutes === 1 ? '' : 's'} along the edge taken as the outline`);
  if (b.data.skippedDrills) notes.push(`${b.data.skippedDrills} drill shape${b.data.skippedDrills === 1 ? '' : 's'} not cut`);
  if (b.grid.overflow) notes.push('some holes in very dense areas are not cut');
  if (ms != null) b.buildMs = ms;
  if (b.buildMs != null) notes.push(`built in ${(b.buildMs / 1000).toFixed(1)} s`);
  $('st3d').textContent = notes.join(' · ');
}

// ---------------------------------------------------------------- camera
function boardRadius() { return board ? Math.hypot(board.Wmm, board.Hmm) / 2 : 50; }
// height of the fully exploded stack, and the radius that frames it at the current explode
const explodeHeight = () => boardRadius() * 0.6;
const frameRadius = (e = explodeTarget) => Math.hypot(boardRadius(), explodeHeight() / 2 * e);
// unit direction from the board centre to the camera for a named view
function viewDir(name) {
  const eps = 1e-4;
  // spherical about +Z: polar from +Z, azimuth from -Y (front) toward +X
  const at = (polar, az) => new THREE.Vector3(Math.sin(polar) * Math.sin(az), -Math.sin(polar) * Math.cos(az), Math.cos(polar));
  switch (name) {
    case 'top': return at(eps, 0);
    default: return at(THREE.MathUtils.degToRad(55), THREE.MathUtils.degToRad(-28));
  }
}
const aspect = () => (canvas.clientWidth || 1) / (canvas.clientHeight || 1);
function fitDistance(name) {
  const R = frameRadius() * (name === 'angled' ? 0.92 : 1);
  return R / Math.sin(THREE.MathUtils.degToRad(FOV / 2)) * (aspect() < 1 ? 1.15 / aspect() : 1.05);
}
function setOrthoFrustum() {
  const a = aspect();
  orthoCam.left = -orthoHalf * a; orthoCam.right = orthoHalf * a; orthoCam.top = orthoHalf; orthoCam.bottom = -orthoHalf;
  orthoCam.updateProjectionMatrix();
}
let tween = null;
const Z = new THREE.Vector3(0, 0, 1), Y = new THREE.Vector3(0, 1, 0), _m4 = new THREE.Matrix4();
// camera orientation looking at the origin from `dir`
const quatFrom = (dir, up) => new THREE.Quaternion().setFromRotationMatrix(_m4.lookAt(dir, new THREE.Vector3(), up));
function setCamera(target, q, dist, zoom) {
  controls.target.copy(target);
  camera.quaternion.copy(q);
  camera.up.set(0, 1, 0).applyQuaternion(q);
  camera.position.set(0, 0, dist).applyQuaternion(q).add(target);
  if (camera.isOrthographicCamera && zoom != null) { camera.zoom = zoom; camera.updateProjectionMatrix(); }
  requestRender();
}
function updateViewButtons() {
  $('v_top').classList.toggle('on', flipTo === 0);
  $('v_bottom').classList.toggle('on', flipTo === 1);
}
// Top: straight down on the top side. Bottom: the board turned over, seen the
// same way. Angled: the overview, whichever side is up. Home: the overview with
// the top side up, as the view opens.
function goTo(name, instant) {
  const to = name === 'bottom' ? 1 : name === 'top' || name === 'home' ? 0 : flipTo;
  if (name === 'home') name = 'angled';
  const d = fitDistance(name === 'angled' ? 'angled' : 'top');
  orthoHalf = d * Math.tan(THREE.MathUtils.degToRad(FOV / 2));
  setOrthoFrustum();
  controls.minDistance = 0.05;
  controls.maxDistance = boardRadius() * 12;
  controls.minZoom = 0.08; controls.maxZoom = Math.max(400, orthoHalf / 0.03); // down to 0.06 mm across
  const q = name === 'angled' ? quatFrom(viewDir('angled'), Z) : quatFrom(Z, Y);
  if (instant) { tween = null; controls.stop(); flipTo = to; setFlip(to); setCamera(new THREE.Vector3(), q, d, 1); updateViewButtons(); return; }
  animateTo({ target: new THREE.Vector3(), q, dist: d, zoom: 1, flip: to });
}
// Animate the camera (target, orientation, distance, orthographic zoom) and
// the board's side. Turning the board over pulls back first, turns it in the
// middle and comes back in.
function animateTo(to) {
  controls.stop();
  const turning = to.flip !== flipNow;
  flipTo = to.flip; updateViewButtons();
  tween = {
    t0: performance.now(), dur: turning ? 1600 : 700, bulge: turning ? 0.85 : 0,
    from: { target: controls.target.clone(), q: camera.quaternion.clone(), dist: camera.position.distanceTo(controls.target), zoom: camera.zoom, flip: flipNow }, to,
  };
}
const ease = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
function stepTween(now) {
  if (!tween) return;
  const { from, to, bulge } = tween, t = Math.min(1, (now - tween.t0) / tween.dur), e = ease(t);
  const out = 1 + bulge * Math.sin(Math.PI * t); // pulled back in the middle
  const fe = ease(THREE.MathUtils.clamp((t - 0.2) / 0.6, 0, 1)); // the board turns in the middle part
  setFlip(from.flip + (to.flip - from.flip) * fe);
  const q = new THREE.Quaternion().slerpQuaternions(from.q, to.q, e);
  setCamera(new THREE.Vector3().lerpVectors(from.target, to.target, e), q, (from.dist + (to.dist - from.dist) * e) * out,
    camera.isOrthographicCamera ? (from.zoom + ((to.zoom ?? from.zoom) - from.zoom) * e) / out : null);
  if (t >= 1) tween = null;
}
// Swap cameras keeping what is on screen: the same direction, and the same
// visible height at the target.
function setProjection(p) {
  const next = p === 'ortho' ? orthoCam : perspCam;
  settings.projection = p; saveSettings();
  $('p_persp').classList.toggle('on', p !== 'ortho'); $('p_ortho').classList.toggle('on', p === 'ortho');
  if (next === camera) return;
  tween = null;
  const t = controls.target, dir = camera.position.clone().sub(t), dist = dir.length(), tanH = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
  dir.normalize();
  if (next === orthoCam) {
    const half = dist * tanH; // visible half-height now
    const d = Math.max(dist, fitDistance('angled'));
    orthoCam.position.copy(dir).multiplyScalar(d).add(t);
    orthoHalf = d * tanH; setOrthoFrustum();
    orthoCam.zoom = orthoHalf / half;
  } else {
    const half = orthoHalf / orthoCam.zoom;
    perspCam.position.copy(dir).multiplyScalar(half / tanH).add(t);
  }
  next.quaternion.copy(camera.quaternion);
  next.up.copy(camera.up);
  next.updateProjectionMatrix();
  camera = next;
  controls.object = camera;
  requestRender();
}

// ---------------------------------------------------------------- axis selector
// Top right of the view: the board's own axes as seen now (X red, Y green,
// Z blue, the hollow ends the negative directions; Z points out of the top
// side). Click an end to look along that axis at the board as it lies, from
// that side; click the end already facing you to look from the opposite side.
// Drag it to turn the view like the board. Above it: Home and a 90° turn about
// the line of sight.
const gz = $('gizmo'), gctx = gz.getContext('2d');
const GZ = { S: 120, r: 38, ball: 10, nball: 7.5 }; // CSS pixels
const AXES = [
  { n: 'X', v: new THREE.Vector3(1, 0, 0), c: '#e5484d' },
  { n: 'Y', v: new THREE.Vector3(0, 1, 0), c: '#3fae58' },
  { n: 'Z', v: new THREE.Vector3(0, 0, 1), c: '#3b6fe0' },
];
let gzHover = null, gzPress = null, gzEnds = [];
const _gq = new THREE.Quaternion(), _gi = new THREE.Quaternion();
function gizmoEnds() {
  boardRoot.getWorldQuaternion(_gq);
  _gi.copy(camera.quaternion).invert();
  const c = GZ.S / 2, ends = [];
  for (const a of AXES) for (const sgn of [1, -1]) {
    const w = a.v.clone().multiplyScalar(sgn).applyQuaternion(_gq); // world direction
    const v = w.clone().applyQuaternion(_gi);                       // as seen
    ends.push({ a, sgn, w, key: (sgn > 0 ? '' : '-') + a.n, x: c + v.x * GZ.r, y: c - v.y * GZ.r, z: v.z });
  }
  return ends.sort((p, q) => p.z - q.z); // far ends first
}
function drawGizmo() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2), S = GZ.S, c = S / 2, g = gctx;
  if (gz.width !== Math.round(S * dpr)) gz.width = gz.height = Math.round(S * dpr);
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, S, S);
  gzEnds = gizmoEnds();
  if (gzHover || gzPress) { g.fillStyle = 'rgba(255,255,255,.09)'; g.beginPath(); g.arc(c, c, GZ.r + GZ.ball + 3, 0, Math.PI * 2); g.fill(); }
  g.font = 'bold 11px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  for (const e of gzEnds) {
    const hot = gzHover === e.key, back = e.z < -0.05;
    g.globalAlpha = back && !hot ? 0.72 : 1;
    g.strokeStyle = e.a.c; g.lineWidth = e.sgn > 0 ? 2.5 : 1.8; g.lineCap = 'round';
    const len = Math.hypot(e.x - c, e.y - c), rr = e.sgn > 0 ? GZ.ball : GZ.nball, k = len > rr ? (len - rr) / len : 0;
    g.beginPath(); g.moveTo(c, c); g.lineTo(c + (e.x - c) * k, c + (e.y - c) * k); g.stroke();
    g.beginPath(); g.arc(e.x, e.y, rr, 0, Math.PI * 2);
    if (e.sgn > 0 || hot) {
      g.fillStyle = e.a.c; g.fill();
      if (hot) { g.lineWidth = 2; g.strokeStyle = '#fff'; g.stroke(); }
      g.fillStyle = '#fff'; g.fillText(e.key, e.x, e.y + 0.5);
    } else { g.fillStyle = 'rgba(30,32,36,.65)'; g.fill(); g.lineWidth = 2; g.stroke(); }
  }
  g.globalAlpha = 1;
  g.fillStyle = '#dfe3ea'; g.beginPath(); g.arc(c, c, 2.5, 0, Math.PI * 2); g.fill();
}
function gizmoHit(ev) {
  const r = gz.getBoundingClientRect(), x = ev.clientX - r.left, y = ev.clientY - r.top;
  for (let i = gzEnds.length - 1; i >= 0; i--) { // nearest to the viewer first
    const e = gzEnds[i], rr = (e.sgn > 0 ? GZ.ball : GZ.nball) + 2;
    if ((x - e.x) ** 2 + (y - e.y) ** 2 <= rr * rr) return e;
  }
  return null;
}
// look along a board axis end from its side, keeping the target and distance
function lookAlong(e) {
  if (!e) return;
  const back = new THREE.Vector3(0, 0, 1).applyQuaternion(camera.quaternion); // from the target towards the camera
  const dir = back.dot(e.w) > 0.999 ? e.w.clone().negate() : e.w.clone();
  boardRoot.getWorldQuaternion(_gq);
  // Z ends: board Y up the screen; X and Y ends: the top side up
  const up = (e.a.n === 'Z' ? AXES[1].v : AXES[2].v).clone().applyQuaternion(_gq);
  animateTo({ target: controls.target.clone(), q: quatFrom(dir, up), dist: camera.position.distanceTo(controls.target), zoom: camera.zoom, flip: flipTo });
}
// turn the view a quarter about the line of sight, clockwise on screen
function rollView(ccw) {
  const base = tween ? tween.to.q : camera.quaternion;
  const q = base.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), (ccw ? -1 : 1) * Math.PI / 2));
  animateTo({ target: tween ? tween.to.target : controls.target.clone(), q, dist: camera.position.distanceTo(controls.target), zoom: camera.zoom, flip: flipTo });
}
gz.addEventListener('pointerdown', e => {
  if (e.button !== 0) return;
  try { gz.setPointerCapture(e.pointerId); } catch (err) { /* not capturable */ }
  gzPress = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false, hit: gizmoHit(e) };
  requestRender();
});
gz.addEventListener('pointermove', e => {
  if (gzPress && gzPress.id === e.pointerId) {
    const dx = e.clientX - gzPress.x, dy = e.clientY - gzPress.y;
    if (!gzPress.moved && Math.hypot(dx, dy) < 3) return;
    if (!gzPress.moved) { gzPress.moved = true; gz.classList.add('drag'); controls.dispatchEvent({ type: 'start' }); controls.stop(); }
    gzPress.x = e.clientX; gzPress.y = e.clientY;
    // half a turn across the selector
    const k = Math.PI * (canvas.clientHeight || 1) / (controls.rotateSpeed * GZ.S);
    controls.rotate(dx * k, dy * k);
    controls._lastStep = null; // no fling from the selector
    return;
  }
  const h = gizmoHit(e), key = h ? h.key : null;
  gz.style.cursor = h ? 'pointer' : '';
  if (key !== gzHover) { gzHover = key; requestRender(); }
});
const gzEnd = e => {
  if (!gzPress || gzPress.id !== e.pointerId) return;
  const p = gzPress; gzPress = null; gz.classList.remove('drag');
  if (p.moved) controls.dispatchEvent({ type: 'end' });
  else if (e.type === 'pointerup') { const h = gizmoHit(e); if (h && p.hit && h.key === p.hit.key) lookAlong(h); }
  requestRender();
};
gz.addEventListener('pointerup', gzEnd);
gz.addEventListener('pointercancel', gzEnd);
gz.addEventListener('pointerleave', () => { if (!gzPress && gzHover) { gzHover = null; requestRender(); } });
$('g_home').addEventListener('click', () => goTo('home'));
$('g_roll').addEventListener('click', e => rollView(e.shiftKey));

// ---------------------------------------------------------------- close-up
// Close up, the face textures (at most 80 px/mm, less on a large board) run
// out of resolution. Once the view rests, what is in view is painted again as
// nested patches built the same way as the board's faces (levels and traced
// walls): the finest where the view is closest, each next one half as dense
// and holding the one before, so that everywhere in view a texel is no larger
// than a screen pixel. The faces, and each coarser patch, give way to the
// finer one where it lies.
const DETAIL_WAIT = 180; // ms the view must rest
const DETAIL_MARGIN = 1.15; // texels per screen pixel where a level is stretched most
const DETAIL_TEX = Math.min(4096, renderer.capabilities.maxTextureSize); // a level's longest side
const DETAIL_BUDGET = 36e6; // texels over all levels
let detail = null;   // { side, levels: [{ x0, y0, x1, y1 (mm), pxmm, ... }] finest first, group, planes, flat }
let detailSig = '', detailMoved = 0, detailDone = true;
const detailScratch = {};
function disposeLevels(levels) {
  for (const l of levels) { if (l.geo) l.geo.dispose(); if (l.walls) l.walls.dispose(); for (const g of l.skirts || []) g.dispose(); l.tex.dispose(); l.softTex.dispose(); }
}
function dropDetail() {
  detailJob++; // a close-up still being made is not wanted any more
  if (!detail) return;
  detail.group.removeFromParent();
  disposeLevels(detail.levels);
  detail.faceSkirt.dispose();
  faces[detail.side].u.pcbCutOn.value = 0;
  barrelU.pcbDetSide.value = 0;
  for (const p of patchU) { p.mask.value = p.softTex.value = null; p.cutOn.value = 0; }
  for (const r of barrelRects.value) r.set(0, 0, 0, 0);
  detail = null;
  requestRender();
}
const _dc = new THREE.Vector3();
// The face as the screen sees it: on a grid of screen points, where the ray
// meets the face (board mm) and the texture density that point needs, px/mm:
// the inverse of the shortest extent of one screen pixel's footprint there,
// so a texel is never larger than a pixel in any direction.
const _sr = new THREE.Raycaster(), _sv = new THREE.Vector2(), _so = new THREE.Vector3(), _sq = new THREE.Vector3();
function faceNeeds(side, nx = 40, ny = 28) {
  const zf = (side === 'top' ? 1 : -1) * (laminateZ(side) + sideCu(side));
  const cw = renderer.domElement.width || 1, ch = renderer.domElement.height || 1;
  const hit = (u, v) => {
    _sr.setFromCamera(_sv.set(u, v), camera);
    const o = boardRoot.worldToLocal(_so.copy(_sr.ray.origin)), q = boardRoot.worldToLocal(_sq.copy(_sr.ray.origin).add(_sr.ray.direction)).sub(o);
    const t = Math.abs(q.z) > 1e-9 ? (zf - o.z) / q.z : -1;
    return t > 0 ? [o.x + q.x * t, o.y + q.y * t] : null;
  };
  const out = [], du = 2 / cw, dv = 2 / ch, X = board.Wmm / 2, Y = board.Hmm / 2;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const u = -1 + (2 * i + 1) / nx, v = -1 + (2 * j + 1) / ny;
    const p = hit(u, v);
    if (!p || Math.abs(p[0]) > X || Math.abs(p[1]) > Y) continue;
    const a = hit(u + du, v), b = hit(u, v + dv);
    if (!a || !b) continue;
    // the pixel's footprint: columns a-p, b-p (mm); its smallest singular value
    const ax = a[0] - p[0], ay = a[1] - p[1], bx = b[0] - p[0], by = b[1] - p[1];
    const s1 = ax * ax + ay * ay + bx * bx + by * by, det = Math.abs(ax * by - ay * bx);
    const smin = Math.sqrt(Math.max(1e-30, (s1 - Math.sqrt(Math.max(0, s1 * s1 - 4 * det * det))) / 2));
    const smax = Math.sqrt(Math.max(1e-30, s1 - smin * smin));
    out.push({ x: p[0], y: p[1], need: 1 / smin, smax });
  }
  return out;
}
// The texture density shown at a point of the face: the finest level holding it, else the face's.
function shownAt(x, y, side) {
  if (detail && detail.side === side) for (const l of detail.levels) if (x > l.x0 && x < l.x1 && y > l.y0 && y < l.y1) return l.pxmm;
  return board.texInfo.s / board.k;
}
const worstOf = (pts, side) => pts.reduce((m, p) => Math.min(m, shownAt(p.x, p.y, side) / p.need), Infinity);
// What the view needs: per level its density (px/mm) and area (mm); null when the face texture is enough.
function planDetail() {
  if (!board || explode > 0.001 || !boardGroup.visible) return null;
  const side = boardRoot.worldToLocal(_dc.copy(camera.position)).z >= 0 ? 'top' : 'bottom';
  const base = board.texInfo.s / board.k, NX = 40, NY = 28;
  const pts = faceNeeds(side, NX, NY).filter(p => p.need > base);
  if (!pts.length) return null;
  // a sample stands for the screen around it: its cell, in mm where it lies
  const cell = Math.max(renderer.domElement.width / NX, renderer.domElement.height / NY) * 0.75;
  const p0 = Math.max(...pts.map(p => p.need)) * DETAIL_MARGIN;
  // each point to the coarsest level dense enough for it
  const byLv = [];
  for (const p of pts) { const i = Math.min(DETAIL_LEVELS - 1, Math.max(0, Math.floor(Math.log2(p0 / (p.need * DETAIL_MARGIN))))); (byLv[i] = byLv[i] || []).push(p); }
  const X = board.Wmm / 2 + 0.5, Y = board.Hmm / 2 + 0.5, levels = [];
  let r = null, short = 1;
  for (let i = 0; i < byLv.length; i++) {
    if (!byLv[i]) continue;
    for (const p of byLv[i]) {
      const d = cell * p.smax;
      r = r ? [Math.min(r[0], p.x - d), Math.min(r[1], p.y - d), Math.max(r[2], p.x + d), Math.max(r[3], p.y + d)] : [p.x - d, p.y - d, p.x + d, p.y + d];
    }
    const x0 = Math.max(r[0], -X), y0 = Math.max(r[1], -Y), x1 = Math.min(r[2], X), y1 = Math.min(r[3], Y);
    if (x1 <= x0 || y1 <= y0) continue;
    let pxmm = p0 / 2 ** i;
    const fit = DETAIL_TEX / Math.max(x1 - x0, y1 - y0) / pxmm;
    if (fit < 1) { pxmm *= fit; short = Math.min(short, fit); }
    levels.push({ x0, y0, x1, y1, pxmm });
  }
  const texels = levels.reduce((a, l) => a + (l.x1 - l.x0) * (l.y1 - l.y0) * l.pxmm ** 2, 0);
  if (texels > DETAIL_BUDGET) { const f = Math.sqrt(DETAIL_BUDGET / texels); for (const l of levels) l.pxmm *= f; short = Math.min(short, f); }
  return levels.length ? { side, levels, pts, short } : null;
}
// For the checks: texture density shown over need, across the face in view.
function clarity() {
  if (!board) return null;
  const side = boardRoot.worldToLocal(camera.position.clone()).z >= 0 ? 'top' : 'bottom', pts = faceNeeds(side);
  const r = pts.map(p => shownAt(p.x, p.y, side) / p.need).sort((a, b) => a - b);
  const q = f => r.length ? +r[Math.min(r.length - 1, Math.floor(f * r.length))].toFixed(3) : null;
  return { n: r.length, min: q(0), p05: q(0.05), median: q(0.5), under: r.filter(x => x < 1).length, maxNeed: Math.round(Math.max(0, ...pts.map(p => p.need))), base: Math.round(board.texInfo.s / board.k) };
}
// Each frame: note whether the view moved; once it has rested, fit the close-up to it.
function detailTick(now) {
  if (!board || building) return;
  const e = camera.matrixWorld.elements;
  const sig = e.map(v => v.toFixed(5)).join() + camera.zoom + flipNow + explode + canvas.width + 'x' + canvas.height;
  if (sig !== detailSig) { detailSig = sig; detailMoved = now; detailDone = false; return; }
  if (detailDone || detailBusy || now - detailMoved < DETAIL_WAIT) return;
  detailDone = true;
  const plan = planDetail();
  if (!plan) { dropDetail(); return; }
  if (detail && detail.side === plan.side && worstOf(plan.pts, plan.side) >= 1) return; // still sharp everywhere
  makeDetail(plan);
}
let detailJob = 0, detailBusy = false;
// The levels are painted here, their walls traced in workers; they replace
// the last ones when all are done, unless the view has asked for others since.
async function makeDetail(plan) {
  const job = ++detailJob;
  detailBusy = true;
  try { await buildDetail(plan, job); } finally { detailBusy = false; }
}
async function buildDetail(plan, job) {
  const t0 = performance.now(), { k } = board, side = plan.side, top = side === 'top', f = faces[side];
  const built = [];
  // given up when the view moves on: its painting would hold up the frames
  const sig = detailSig, stale = () => job !== detailJob || !board || detailSig !== sig;
  for (const L of plan.levels) {
    const tL = performance.now();
    const W = Math.max(2, Math.ceil((L.x1 - L.x0) * L.pxmm)), H = Math.max(2, Math.ceil((L.y1 - L.y0) * L.pxmm));
    const x0 = L.x0, y0 = L.y0, sizeX = W / L.pxmm, sizeY = H / L.pxmm;
    // the same area in model units, painted about its own corner
    const s = L.pxmm * k, mx0 = x0 / k + board.cx, my0 = y0 / k + board.cy;
    const info = { W, H, s, bb: [mx0, my0, mx0 + W / s, my0 + H / s], scratch: detailScratch.scratch };
    const m = 2 / s;
    Object.assign(RO, { x: mx0, y: my0, bb: [info.bb[0] - m, info.bb[1] - m, info.bb[2] + m, info.bb[3] + m], cache: new WeakMap() });
    let r;
    try { r = rasterSide(board.snap, board.data[side], info); } finally { Object.assign(RO, { x: 0, y: 0, bb: null, cache: null }); }
    detailScratch.scratch = info.scratch;
    // copper softened as the soldermask over it levels its edges (~0.05 mm), at a quarter of the size
    const sc = document.createElement('canvas');
    sc.width = Math.max(2, Math.ceil(W / 4)); sc.height = Math.max(2, Math.ceil(H / 4));
    const sx = sc.getContext('2d');
    sx.filter = `blur(${(0.02 * L.pxmm / 4).toFixed(2)}px)`;
    sx.drawImage(r.canvas, 0, 0, sc.width, sc.height);
    const softTex = new THREE.CanvasTexture(sc);
    softTex.colorSpace = THREE.NoColorSpace; softTex.minFilter = THREE.LinearFilter; softTex.generateMipmaps = false;
    const wallsP = layerWallsAsync(r.canvas, info, top, k, board.cx, board.cy); // reads the canvas now
    // the board outline into alpha: the patch shows nothing beyond the edge
    const c = r.canvas.getContext('2d');
    c.setTransform(s, 0, 0, -s, -(info.bb[0] - mx0) * s, (info.bb[3] - my0) * s);
    c.globalCompositeOperation = 'destination-in';
    c.fillStyle = '#fff';
    c.fill(outlinePath(mx0, my0), 'evenodd');
    c.globalCompositeOperation = 'source-over';
    const tex = mkTex(r.canvas);
    tex.onUpdate = () => { r.canvas.width = r.canvas.height = 1; }; // on the GPU now: free the page's copy
    built.push({ x0, y0, x1: x0 + sizeX, y1: y0 + sizeY, pxmm: L.pxmm, W, H, tex, softTex, wallsP, ms: performance.now() - tL });
    await new Promise(res => setTimeout(res, 0)); // let the page breathe between levels
    if (stale()) break;
  }
  if (detailScratch.scratch) detailScratch.scratch.width = detailScratch.scratch.height = 1; // up to 64 MB
  const walls = await Promise.all(built.map(b => b.wallsP));
  built.forEach((b, i) => { b.walls = walls[i]; delete b.wallsP; });
  if (stale()) { disposeLevels(built); return; }
  const tA = performance.now();
  dropDetail();
  const sign = f.sign, z = laminateZ(side), hcu = sideCu(side);
  const group = new THREE.Group();
  group.name = 'closeup';
  const planes = [], flat = [];
  const inset = b => { const ix = 2 / b.pxmm; return [b.x0 + ix, b.y0 + ix, b.x1 - ix, b.y1 - ix]; };
  built.forEach((b, i) => {
    const mats = f.patch[i], u = patchU[i];
    b.geo = new THREE.BufferGeometry();
    b.geo.setAttribute('position', new THREE.Float32BufferAttribute([b.x0, b.y0, 0, b.x1, b.y0, 0, b.x1, b.y1, 0, b.x0, b.y1, 0], 3));
    b.geo.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, sign, 0, 0, sign, 0, 0, sign, 0, 0, sign], 3));
    b.geo.setIndex(sign > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]);
    for (const [j, l] of LEVELS.entries()) { const me = new THREE.Mesh(b.geo, mats.planes[j]); me.userData.level = l; me.position.z = sign * (z + levelHeight(l, hcu)); group.add(me); planes.push(me); }
    // walls, and skirts where this level meets what is outside it and the finer level inside it
    b.skirts = [skirtWalls(b.x0, b.y0, b.x1, b.y1, 1 / b.pxmm, true, top)];
    if (i > 0) b.skirts.push(skirtWalls(...inset(built[i - 1]), 1 / b.pxmm, false, top));
    for (const g of [b.walls, ...b.skirts]) { const me = new THREE.Mesh(g, mats.wall); me.position.z = sign * z; group.add(me); flat.push(me); }
    u.mask.value = b.tex; u.softTex.value = b.softTex;
    u.uvMin.value.set(b.x0, b.y0); u.uvSize.value.set(b.x1 - b.x0, b.y1 - b.y0); u.texel.value.set(1 / b.W, 1 / b.H);
    u.cutOn.value = i > 0 ? 1 : 0;
    if (i > 0) u.cut.value.set(...inset(built[i - 1]));
    barrelRects.value[i].set(b.x0, b.y0, 1 / (b.x1 - b.x0), 1 / (b.y1 - b.y0));
  });
  // the face gives way inside the outermost level, two of its pixels in from its border
  const out = built[built.length - 1], cut = inset(out);
  const faceSkirt = skirtWalls(...cut, 1 / out.pxmm, false, top), fs = new THREE.Mesh(faceSkirt, f.wallMat);
  fs.position.z = sign * z; group.add(fs); flat.push(fs);
  boardGroup.add(group);
  f.u.pcbCut.value.set(...cut);
  f.u.pcbCutOn.value = 1;
  barrelU.pcbDetSide.value = sign;
  detail = { side, levels: built, group, planes, flat, faceSkirt, short: plan.short, ms: performance.now() - t0, place: performance.now() - tA };
  requestRender();
}
// The board outline (model units, less an origin), as the faces are cut.
function outlinePath(ox = 0, oy = 0) {
  if (!ox && !oy && board.outlinePath) return board.outlinePath;
  const p = new Path2D();
  for (const r of board.data.regions) for (const ring of [r.outer, ...r.holes]) {
    p.moveTo(ring[0] - ox, ring[1] - oy);
    for (let i = 2; i < ring.length; i += 2) p.lineTo(ring[i] - ox, ring[i + 1] - oy);
    p.closePath();
  }
  if (!ox && !oy) board.outlinePath = p;
  return p;
}

// ---------------------------------------------------------------- loop
function resize() {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  if (canvas.width !== Math.round(w * renderer.getPixelRatio()) || canvas.height !== Math.round(h * renderer.getPixelRatio())) {
    renderer.setSize(w, h, false);
    perspCam.aspect = w / h; perspCam.updateProjectionMatrix();
    setOrthoFrustum();
    requestRender();
  }
}
let active = false, looping = false, stale = true;
function loop(now) {
  if (!active) { looping = false; return; }
  requestAnimationFrame(loop);
  resize();
  stepTween(now);
  if (Math.abs(explodeTarget - explode) > 1e-3) {
    const r0 = frameRadius(explode);
    explode += (explodeTarget - explode) * 0.18;
    if (Math.abs(explodeTarget - explode) <= 1e-3) explode = explodeTarget;
    layoutExplode();
    // the camera backs off as the stack grows (and comes back as it closes), so it stays framed as it was
    if (!tween) {
      const k = frameRadius(explode) / r0;
      if (camera.isPerspectiveCamera) camera.position.sub(controls.target).multiplyScalar(k).add(controls.target);
      else { camera.zoom /= k; camera.updateProjectionMatrix(); }
      dirty = true;
    }
  }
  controls.autoRotate = settings.spin && !tween;
  if (!tween && controls.update()) dirty = true;
  if (controls.autoRotate) dirty = true;
  detailTick(now);
  if (!dirty || !board) return;
  dirty = false;
  const dist = camera.position.distanceTo(controls.target);
  // close to the board the near plane must come closer than the target's distance suggests
  const gap = Math.abs(boardRoot.worldToLocal(_dc.copy(camera.position)).z) - surfaceTopZ() - 0.02;
  if (camera.isPerspectiveCamera) { camera.near = Math.max(0.0005, Math.min(dist * 0.01, Math.max(gap, 0.001) * 0.5)); camera.far = dist + boardRadius() * 20; }
  else { camera.near = 0.01; camera.far = dist + boardRadius() * 20; }
  camera.updateProjectionMatrix();
  placeLights();
  placeEnvironment();
  renderer.render(scene, camera);
  placeLabels();
  drawGizmo();
}

// ---------------------------------------------------------------- layers, drawings and selection
// The layer list in CAMView drives the board: the outer copper, soldermask and
// silkscreen of each side switch on and off in the shader, inner copper in the
// exploded stack, the drill layer cuts the holes. Every other checked layer
// (documentation, assembly, paste, ...) is a drawing: printed in its layer
// colours on the side chosen for it, like silkscreen. The selection in
// CAMView is painted over the same texture, the way the 2D view shows it.
const layerVis = n => { const l = board.snap.model.layers[n]; return !!(l && l.vis); };
function boardRoles() {
  const r = new Set();
  for (const side of ['top', 'bottom']) {
    const i = board.data[side];
    if (i.copper != null) r.add(String(i.copper));
    for (const n of [...i.mask, ...i.silk]) r.add(String(n));
  }
  return r;
}
function sideOn(side) {
  const i = board.data[side];
  return {
    cu: i.copper != null && layerVis(i.copper),
    mask: !i.mask.length || i.mask.some(layerVis),
    silk: i.silkFrom === 'parts' || i.silk.some(layerVis),
  };
}
const drawingSide = l => l.side3d || (l.side === 'bottom' ? 'bottom' : 'top');
function drawingLayers() {
  const M = board.snap.source || board.snap.model, roles = boardRoles();
  return Object.values(M.layers).filter(l => !l.copper && !l.pseudo && !roles.has(String(l.num)) && (M.byLayer[l.num] || []).length);
}
function setupDecals() {
  const { W, H, s, bb } = board.texInfo, f = settings.quality === 'high' ? 1 : 0.5;
  const info = board.decalInfo = { W: Math.max(2, Math.round(W * f)), H: Math.max(2, Math.round(H * f)), s: s * f, bb };
  board.decal = {};
  for (const side of ['top', 'bottom']) {
    const cv = document.createElement('canvas'); cv.width = info.W; cv.height = info.H;
    const overlay = document.createElement('canvas'); overlay.width = info.W; overlay.height = info.H;
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    board.decal[side] = { cv, ctx: cv.getContext('2d'), overlay, tex, hasOverlay: false };
    faces[side].u.pcbDecal.value = tex;
    faces[side].u.pcbDecalOn.value = 0;
  }
  board.drawSig = board.explodeSig = null;
}
const toDecal = c => { const i = board.decalInfo; c.setTransform(i.s, 0, 0, -i.s, -i.bb[0] * i.s, i.bb[3] * i.s); c.lineCap = 'round'; c.lineJoin = 'round'; };
// the drawings of each side, kept apart so a selection change only repaints the selection
function paintOverlay() {
  const info = board.decalInfo, colorOf = board.snap.colorOf || (() => '#ffffff');
  const list = drawingLayers().filter(l => l.vis);
  for (const side of ['top', 'bottom']) {
    const d = board.decal[side], c = d.overlay.getContext('2d');
    c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, info.W, info.H);
    toDecal(c);
    let any = false;
    for (const l of list) {
      if (drawingSide(l) !== side) continue;
      // mirrored left-right about the board's centre line, for drawings plotted to read from the other side
      c.save();
      if (l.mirror3d) c.transform(-1, 0, 0, 1, 2 * board.cx, 0);
      eachModel(c, board.snap, MM => {
        for (const it of MM.byLayer[l.num] || []) {
          const col = colorOf(it);
          if (!col || offCopy(it)) continue;
          c.fillStyle = c.strokeStyle = col;
          c.globalCompositeOperation = it.neg ? 'destination-out' : 'source-over';
          drawItem(c, it, 1 / info.s, side, l.mirror3d);
          any = true;
        }
      });
      c.restore();
    }
    c.globalCompositeOperation = 'source-over';
    d.hasOverlay = any;
  }
}
function paintSelection(c, side, sel) {
  if (!sel) return false;
  // a panel: the selection is in the board's terms, on copy sel.copy
  const snap = board.snap, M = snap.source || snap.model, only = snap.source ? (sel.copy || 0) : null;
  const info = board.decalInfo, outer = board.data[side].copper, roles = boardRoles();
  const lw = Math.max(2.5 / info.s, 0.05 / board.k);
  const onSide = it => {
    const l = M.layers[it.L];
    if (!l || l.pseudo) return false;
    if (l.copper) return outer != null && String(l.num) === String(outer);
    return roles.has(String(l.num)) ? l.side === side : !!l.vis && !l.mirror3d && drawingSide(l) === side;
  };
  toDecal(c);
  let any = false;
  // highlighted nets: their copper on this side, brightened as in 2D
  if (sel.nets.size && outer != null && layerVis(outer)) {
    const col = sel.lighten(sel.layerColor(outer));
    c.fillStyle = c.strokeStyle = col;
    if (eachModel(c, snap, MM => drawNetItems(c, MM.byLayer[outer] || [], sel.nets, lw), only)) any = true;
  }
  // the selected part: its objects outlined in white and its extent dashed, on its own side
  const p = sel.part && M.parts[sel.part];
  if (p && !!p.mir === (side === 'bottom')) {
    eachModel(c, snap, () => {
      c.strokeStyle = '#ffffff'; c.lineWidth = lw;
      for (const it of p.items) if (it.t !== 'text' && onSide(it)) c.stroke(pathOf(it));
      if (p.bb) { c.setLineDash([lw * 4, lw * 3]); c.strokeRect(p.bb[0] - RO.x, p.bb[1] - RO.y, p.bb[2] - p.bb[0], p.bb[3] - p.bb[1]); c.setLineDash([]); }
    }, only);
    any = true;
  }
  // the selected object, in cyan, unless its net is already lit
  if (ownOutline(sel) && onSide(sel.item)) { eachModel(c, snap, () => { c.strokeStyle = '#00ffff'; c.lineWidth = lw * 1.4; c.stroke(pathOf(sel.item)); }, only); any = true; }
  return any;
}
// The selected object gets a cyan outline of its own only when nothing else
// shows it: an item on a highlighted net is shown by the net.
const ownOutline = sel => !!(sel && sel.item && sel.item.t !== 'text' && !litBy(sel.item, sel.nets));
function paintDecal() {
  if (!board || !board.decal) return;
  const src = source(), sel = src && src.selection ? src.selection() : null, info = board.decalInfo;
  const dim = !!(sel && sel.nets.size);
  U.pcbDim.value = dim ? 0.4 : 1;
  for (const side of ['top', 'bottom']) {
    const d = board.decal[side], c = d.ctx;
    c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, info.W, info.H);
    if (d.hasOverlay) { c.globalAlpha = dim ? 0.4 : 1; c.drawImage(d.overlay, 0, 0); c.globalAlpha = 1; }
    const any = paintSelection(c, side, sel) || d.hasOverlay;
    faces[side].u.pcbDecalOn.value = any ? 1 : 0;
    d.tex.needsUpdate = true;
  }
  if (board.explodeBuilt) paintSheets(sel);
  paintBarrels(sel);
  // the other barrels step back, as the rest of the copper does
  if (platedMaterial.userData.base) platedMaterial.color.copy(platedMaterial.userData.base).multiplyScalar(dim ? 0.3 : 1);
  requestRender();
}
// The highlighted nets on each copper sheet of the exploded stack, and a
// selected object outside them in cyan on its own sheet.
// The lit nets' copper of one layer onto c, in c's colour. On a layer with
// clear polarity the clears after each object are applied too (in a scratch
// canvas, so they do not erase what c already holds). True when it drew.
let litCanvas = null;
// lit by the selected nets: its net, or one of its islands (a split pour)
const litBy = (it, nets) => it.t !== 'text' && (it.net ? nets.has(it.net) : !!(it.islands && it.islands.some(i => nets.has(i.net))));
function drawNetItems(c, all, nets, lw) {
  const lit = it => litBy(it, nets) && !offCopy(it);
  if (!all.some(lit)) return false;
  if (!all.some(it => it.neg)) { for (const it of all) if (lit(it)) drawItem(c, it, lw); return true; }
  const t = litCanvas || (litCanvas = document.createElement('canvas'));
  if (t.width !== c.canvas.width || t.height !== c.canvas.height) { t.width = c.canvas.width; t.height = c.canvas.height; }
  const tc = t.getContext('2d');
  tc.setTransform(1, 0, 0, 1, 0, 0); tc.clearRect(0, 0, t.width, t.height);
  tc.setTransform(c.getTransform()); tc.lineCap = c.lineCap; tc.lineJoin = c.lineJoin;
  tc.fillStyle = tc.strokeStyle = c.fillStyle;
  for (const it of all) {
    if (!it.neg && !lit(it)) continue;
    tc.globalCompositeOperation = it.neg ? 'destination-out' : 'source-over';
    drawItem(tc, it, lw);
  }
  // a lit split pour: its other islands erased again
  tc.globalCompositeOperation = 'destination-out';
  const cut = new Path2D(); // one path: separate fills leave seams between the rectangles
  for (const it of all) if (it.islands && lit(it)) for (const isl of it.islands) {
    if (nets.has(isl.net)) continue;
    const R = isl.rects;
    for (let k = 0; k < R.length; k += 4) cut.rect(R[k], R[k + 1], R[k + 2] - R[k], R[k + 3] - R[k + 1]);
  }
  tc.fill(cut);
  tc.globalCompositeOperation = 'source-over';
  c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.drawImage(t, 0, 0); c.restore();
  return true;
}
function paintSheets(sel) {
  const snap = board.snap, M = snap.source || snap.model, only = snap.source && sel ? (sel.copy || 0) : null;
  const info = board.decalInfo, lw = Math.max(2.5 / info.s, 0.05 / board.k);
  board.sheetSel = board.sheetSel || {};
  for (const g of explodeGroup.children) {
    const u = g.userData.sheetU, L = g.userData.layer.L;
    if (!u) continue;
    const items = M.byLayer[L] || [];
    const nets = sel && sel.nets.size ? items.filter(it => litBy(it, sel.nets)) : [];
    const item = ownOutline(sel) && String(sel.item.L) === String(L) ? sel.item : null;
    if (!nets.length && !item) { u.pcbSelOn.value = 0; continue; }
    let d = board.sheetSel[L];
    if (!d) {
      const cv = document.createElement('canvas'); cv.width = info.W; cv.height = info.H;
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
      d = board.sheetSel[L] = { cv, tex };
    }
    const c = d.cv.getContext('2d');
    c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, info.W, info.H);
    toDecal(c);
    eachModel(c, snap, MM => {
      c.fillStyle = c.strokeStyle = sel.lighten(sel.layerColor(L));
      if (MM === M) drawNetItems(c, items, sel.nets, lw);
      if (item && MM === M) { c.strokeStyle = '#00ffff'; c.lineWidth = lw * 1.4; c.stroke(pathOf(item)); }
    }, only);
    d.tex.needsUpdate = true;
    u.pcbSel.value = d.tex; u.pcbSelOn.value = 1;
  }
}
// The net of each plated hole: a copper pad or via with a net around its centre.
// A panel: each hole is taken back to its copy (board.holeCopy) and looked up on the board.
function holeNets() {
  if (board.holeNets) return board.holeNets;
  const snap = board.snap, M = snap.source || snap.model, out = board.holeNets = new Array(board.data.holes.length).fill(null);
  const copyOf = board.holeCopy = new Array(out.length).fill(null);
  const hs = board.data.holes.map((h, n) => {
    if (!snap.source) return h;
    const sb = snap.srcBB;
    for (let i = 0; i < snap.copies.length; i++) {
      const [x, y] = mApply(mInv(snap.copies[i]), h.x1, h.y1);
      if (x >= sb[0] && x <= sb[2] && y >= sb[1] && y <= sb[3]) { copyOf[n] = i; return { x1: x, y1: y, plated: h.plated }; }
    }
    return { x1: NaN, y1: NaN, plated: false }; // a panel hole (tooling, mouse bite)
  });
  const ext = M.allBB || M.bb, span = Math.max(ext[2] - ext[0], ext[3] - ext[1]);
  const cell = Math.max(1e-9, (snap.source ? span : Math.max(board.Wmm, board.Hmm) / board.k) / 256), grid = new Map(), key = (i, j) => i + ',' + j;
  hs.forEach((h, n) => { if (h.plated) { const k = key(Math.floor(h.x1 / cell), Math.floor(h.y1 / cell)); (grid.get(k) || grid.set(k, []).get(k)).push(n); } });
  for (const l of Object.values(M.layers)) {
    if (!l.copper || l.pseudo) continue;
    for (const it of M.byLayer[l.num] || []) {
      const b = it.bb;
      if (!it.net || !b || it.t === 'text' || (it.cls !== 'via' && it.cls !== 'pad' && it.t !== 'circ' && it.t !== 'flash')) continue;
      if ((b[2] - b[0]) > cell * 40 || (b[3] - b[1]) > cell * 40) continue;
      for (let i = Math.floor(b[0] / cell); i <= Math.floor(b[2] / cell); i++) for (let j = Math.floor(b[1] / cell); j <= Math.floor(b[3] / cell); j++) {
        for (const n of grid.get(key(i, j)) || []) {
          const h = hs[n];
          if (out[n] == null && h.x1 >= b[0] && h.x1 <= b[2] && h.y1 >= b[1] && h.y1 <= b[3]) out[n] = it.net;
        }
      }
    }
  }
  return out;
}
// The barrels of the highlighted nets' vias and plated holes, lit in the net colour.
const selBarrelMaterial = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.4, metalness: 0.2, emissive: 0xffffff, emissiveIntensity: 0.55 });
function paintBarrels(sel) {
  const old = barrelGroup.getObjectByName('sel');
  if (old) { barrelGroup.remove(old); old.geometry.dispose(); }
  if (!sel || !sel.nets.size || !board.holes.length) return;
  const nets = holeNets(), cp = board.holeCopy || [], only = board.snap.source ? (sel.copy || 0) : null;
  const list = board.holes.filter((h, i) => h.plated && nets[i] && sel.nets.has(nets[i]) && (only == null || cp[i] === only));
  if (!list.length) return;
  const outer = board.data.top.copper ?? board.data.bottom.copper;
  const col = new THREE.Color(sel.lighten(sel.layerColor(outer)));
  selBarrelMaterial.color.copy(col); selBarrelMaterial.emissive.copy(col);
  // a hair inside the plated barrel: its walls face into the hole, so the nearer surface wins from any side
  const m = new THREE.Mesh(wallGeometry(list.map(h => holeRing({ ...h, r: Math.max(h.r * 0.5, h.r * 0.96 - 0.005) })), -0.5, 0.5), selBarrelMaterial);
  m.name = 'sel';
  barrelGroup.add(m);
  layoutExplode();
}
let selQueued = false, selKey = null;
function selectionChanged() {
  if (!board || selQueued) return;
  selQueued = true;
  requestAnimationFrame(() => {
    selQueued = false;
    const src = source(), sel = src && src.selection ? src.selection() : null;
    const key = sel ? [sel.copy, sel.part, sel.item, [...sel.nets].join('\u0001')] : [];
    if (selKey && key.length === selKey.length && key.every((v, i) => v === selKey[i])) return;
    selKey = key;
    paintDecal();
  });
}
// Bring the layer list's state onto the board.
function applyLayers(force) {
  if (!board) return;
  for (const side of ['top', 'bottom']) {
    const on = sideOn(side), u = faces[side].u;
    u.pcbCuOn.value = on.cu ? 1 : 0; u.pcbMaskOn.value = on.mask ? 1 : 0; u.pcbSilkSide.value = on.silk ? 1 : 0;
  }
  const drill = layerVis('DRILL'), PL = board.panelLayers || { vcut: true, mill: true };
  // the V-score grooves and the router slots are layers of the panel
  U.pcbGrooveN.value = PL.vcut ? board.grooves.length : 0;
  const gm = boardGroup.getObjectByName('grooves');
  if (gm) gm.visible = PL.vcut;
  if (board.routeEdgeMesh) board.routeEdgeMesh.visible = PL.mill;
  if (board.routeTex) {
    // the router slots stay cut with the drill layer off; the Milling layer hides them
    const want = drill ? (PL.mill ? 'all' : 'drill') : (PL.mill ? 'routes' : 'none');
    if (board.holeMode !== want) {
      board.holeMode = want;
      if (want === 'all') useHoleTex(board.holeTex, board.grid, board.holes.length + board.routeCaps.length);
      else if (want === 'drill') useHoleTex(board.drillTex.tex, board.drillTex.grid, board.holes.length);
      else if (want === 'routes') useHoleTex(board.routeTex.tex, board.routeTex.grid, board.routeCaps.length);
      else U.pcbHoleCount.value = 0;
    }
  } else U.pcbHoleCount.value = drill ? board.holes.length : 0;
  barrelGroup.visible = drill;
  const draw = drawingLayers();
  const drawSig = JSON.stringify(draw.filter(l => l.vis).map(l => [l.num, drawingSide(l), !!l.mirror3d, l.color, l.oc])) + JSON.stringify(board.snap.typeVis || {});
  if (force || drawSig !== board.drawSig) { board.drawSig = drawSig; paintOverlay(); selKey = null; paintDecal(); }
  const exSig = JSON.stringify([sideOn('top'), sideOn('bottom'), Object.values(board.snap.model.layers).filter(l => l.copper).map(l => !!l.vis)]);
  if (board.explodeBuilt && exSig !== board.explodeSig) buildExplode();
  board.explodeSig = exSig;
  renderDrawingsPanel(draw);
  requestRender();
}
function renderDrawingsPanel(draw) {
  const box = $('drawList');
  if (!box) return;
  box.innerHTML = '';
  const shown = draw.filter(l => l.vis);
  $('drawNote').textContent = shown.length ? 'Printed on the board in their layer colours, on the side you choose. Mirror a drawing that was plotted to be read from the other side.'
    : draw.length ? 'Check a layer in the layer list on the left (documentation, assembly, paste, ...) to print it on the board like silkscreen.'
      : 'This design has no documentation or other drawing layers.';
  for (const l of shown) {
    const row = document.createElement('div'); row.className = 'drawRow';
    row.innerHTML = '<span class="sw"></span><span class="nm"></span><span class="seg"><button data-s="top">Top</button><button data-s="bottom">Bottom</button></span><button class="mir">Mirror</button>';
    row.children[0].style.background = /^#[0-9a-f]{6}$/i.test(l.color) ? l.color : '#888';
    row.children[1].textContent = l.name; row.children[1].title = l.name;
    for (const b of row.querySelectorAll('button')) {
      b.classList.toggle('on', drawingSide(l) === b.dataset.s);
      b.title = 'Print ' + l.name + ' on the ' + b.dataset.s + ' side; its texts read from that side';
      b.onclick = () => { l.side3d = b.dataset.s; applyLayers(); };
    }
    const mir = row.querySelector('.mir');
    mir.classList.toggle('on', !!l.mirror3d);
    mir.setAttribute('aria-pressed', String(!!l.mirror3d));
    mir.title = 'Mirror ' + l.name + ' left to right about the board centre, so a drawing plotted to be read from the other side reads from this one (it then no longer lines up with the board, and cannot be clicked)';
    mir.onclick = () => { l.mirror3d = !l.mirror3d; applyLayers(); };
    box.appendChild(row);
  }
}
// Frame a model-unit box on the given side of the board, turning the board
// over if that side is down.
function focus(bb, side) {
  if (!board || !bb || !bb.every(Number.isFinite)) return;
  const k = board.k, T = stackTotal(), to = side === 'bottom' ? 1 : side === 'top' ? 0 : flipTo;
  const local = new THREE.Vector3(((bb[0] + bb[2]) / 2 - board.cx) * k, ((bb[1] + bb[3]) / 2 - board.cy) * k, (side || (to ? 'bottom' : 'top')) === 'bottom' ? -T / 2 : T / 2);
  const target = local.applyMatrix4(new THREE.Matrix4().makeRotationY(to * Math.PI));
  let half = Math.max((bb[2] - bb[0]) * k, (bb[3] - bb[1]) * k, 3) / 2 * 1.6;
  if (explode > 0.001 && board.explodeBuilt) {
    // exploded: the middle of the stack, high enough to take in every sheet
    const zs = explodeGroup.children.map(g => g.position.z);
    target.z = 0; half = Math.max(half, (Math.max(...zs) - Math.min(...zs)) / 2 * 1.3);
  }
  // keep the way the view is turned if it looks down on the board, else look straight down
  const look = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
  const q = look.z < -0.3 ? camera.quaternion.clone() : quatFrom(Z, Y);
  const tanH = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
  const dist = camera.isPerspectiveCamera ? half / tanH * (aspect() < 1 ? 1 / aspect() : 1) : camera.position.distanceTo(controls.target);
  animateTo({ target, q, dist, zoom: camera.isOrthographicCamera ? orthoHalf / half : camera.zoom, flip: to });
}
// A click on the board (not a drag) selects in CAMView, as a click in 2D does.
const raycaster = new THREE.Raycaster(), _ndc = new THREE.Vector2();
let downAt = null;
canvas.addEventListener('pointerdown', e => { downAt = { x: e.clientX, y: e.clientY, t: performance.now(), b: e.button }; });
canvas.addEventListener('pointerup', e => {
  const d = downAt; downAt = null;
  if (!d || d.b !== 0 || e.button !== 0 || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4 || performance.now() - d.t > 800) return;
  pickAt(e.clientX, e.clientY, e.ctrlKey || e.metaKey);
});
canvas.addEventListener('dblclick', () => { const src = source(); if (src && src.focusSelection) src.focusSelection(); });
function pickAt(clientX, clientY, add) {
  const src = source();
  if (!board || !src || !src.pick) return;
  const r = canvas.getBoundingClientRect();
  _ndc.set((clientX - r.left) / r.width * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(_ndc, camera);
  const pxAt = d => camera.isPerspectiveCamera ? d * 2 * Math.tan(THREE.MathUtils.degToRad(FOV / 2)) / r.height : (camera.top - camera.bottom) / camera.zoom / r.height;
  if (explode > 0.001 && board.explodeBuilt) {
    // exploded: the copper sheets the ray passes, nearest first, until a solid
    // core or prepreg; nets and copper objects only, no parts
    for (const hit of raycaster.intersectObjects(explodeGroup.children, true)) {
      const l = hit.object.parent.userData.layer;
      if (!l) continue;
      if (l.slab) break;
      if (l.kind !== 'copper' || !l.sheet || l.L == null) continue;
      const p = hit.object.worldToLocal(hit.point.clone());
      if (src.pick({ x: p.x / board.k + board.cx, y: p.y / board.k + board.cy, L: l.L, tol: 4 * pxAt(hit.distance) / board.k, add, miss: false })) return;
    }
    src.pick(null);
    return;
  }
  const hit = raycaster.intersectObjects(board.faceMeshes, false)[0];
  if (!hit) { src.pick(null); return; }
  const p = hit.object.worldToLocal(hit.point.clone());
  const pxMM = pxAt(hit.distance);
  src.pick({ x: p.x / board.k + board.cx, y: p.y / board.k + board.cy, side: hit.object.userData.side, tol: 4 * pxMM / board.k, add });
}

// ---------------------------------------------------------------- UI
function fillSelect(sel, entries, value) {
  sel.innerHTML = '';
  for (const [v, label] of entries) { const o = document.createElement('option'); o.value = v; o.textContent = label; sel.appendChild(o); }
  if (value != null) sel.value = String(value);
}
fillSelect($('selMask'), Object.entries(MASKS).map(([k, v]) => [k, v.name]), settings.mask);
fillSelect($('selFinish'), Object.entries(FINISHES).map(([k, v]) => [k, v.name]), settings.finish);
fillSelect($('selSilk'), Object.entries(SILKS), settings.silk);
fillSelect($('selQuality'), Object.entries(QUALITY).map(([k, v]) => [k, v.name]), settings.quality);
fillSelect($('selFab'), Object.entries(SU.FABS).map(([k, v]) => [k, v.name]), settings.fab);
$('chkShadow').checked = settings.shadow; $('chkSpin').checked = settings.spin; $('chkEnvFollow').checked = settings.envFollow;
const onSet = (id, keyName, after, conv = v => v) => $(id).addEventListener('change', e => {
  settings[keyName] = e.target.type === 'checkbox' ? e.target.checked : conv(e.target.value);
  saveSettings(); after();
});
onSet('selMask', 'mask', () => { applyLook(); updateStatus(); });
onSet('selFinish', 'finish', applyLook);
onSet('selSilk', 'silk', applyLook);
onSet('selQuality', 'quality', () => rebuild('refresh'));
onSet('chkShadow', 'shadow', applyLighting);
onSet('chkSpin', 'spin', requestRender);
onSet('chkEnvFollow', 'envFollow', requestRender);
for (const v of ['top', 'bottom', 'angled']) $('v_' + v).addEventListener('click', () => goTo(v));
$('p_persp').addEventListener('click', () => setProjection('persp'));
$('p_ortho').addEventListener('click', () => setProjection('ortho'));
// the last amount set on the slider is where E explodes to (kept between visits)
$('rngExplode').addEventListener('input', e => {
  const v = e.target.value / 100;
  if (v > 0) { settings.explodeTo = Math.min(EXPLODE_MAX, v); saveSettings(); }
  setExplode(v, true);
});
$('btnShot').addEventListener('click', screenshot);
addEventListener('keydown', e => {
  if (!active || e.target.closest?.('select, input:not([type=checkbox]), dialog') || e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k === 't') goTo('top'); else if (k === 'b') goTo('bottom'); else if (k === 'a' || k === 'f') goTo('angled'); else if (k === 'h') goTo('home');
  else if (k === 'p') setProjection(settings.projection === 'ortho' ? 'persp' : 'ortho');
  else if (k === 'e') setExplode(explodeTarget > 0 ? 0 : (settings.explodeTo > 0 ? settings.explodeTo : 0.7), true);
  else if (k === 'r') { settings.spin = !settings.spin; $('chkSpin').checked = settings.spin; saveSettings(); requestRender(); }
});

// lighting panel
fillSelect($('selLightPreset'), [...Object.entries(LIGHTS).map(([k, v]) => [k, v.name]), ['custom', 'Custom']], settings.lightPreset);
const LIGHT_UI = {
  az: ['rngAz', v => v + '°'], el: ['rngEl', v => v + '°'], intensity: ['rngIntensity', v => (v / 100).toFixed(2), 100],
  cone: ['rngCone', v => v + '°'], soft: ['rngSoft', v => v + '%'], ambient: ['rngAmbient', v => (v / 100).toFixed(2), 100],
  env: ['rngEnv', v => v + '%', 100], glare: ['rngGlare', v => v + '%', 100], exposure: ['rngExposure', v => (v / 100).toFixed(2), 100],
};
function syncLightUI() {
  const L = settings.light;
  $('selLightPreset').value = settings.lightPreset;
  $('selLightType').value = L.type; $('selLightPlace').value = L.place; $('inpColor').value = L.color;
  for (const [k, [id, fmt, scale]] of Object.entries(LIGHT_UI)) {
    const raw = Math.round(L[k] * (scale || 1));
    $(id).value = raw;
    $(id).nextElementSibling.textContent = fmt(raw);
  }
  const uniform = L.type === 'uniform';
  for (const el of document.querySelectorAll('.spotOnly')) el.classList.toggle('hide', L.type !== 'spot');
  for (const id of ['selLightPlace', 'rngAz', 'rngEl', 'rngIntensity', 'inpColor']) $(id).disabled = uniform;
}
function lightChanged() {
  // a preset stays named only while it is untouched
  const p = LIGHTS[settings.lightPreset];
  if (p && LIGHT_KEYS.some(k => p[k] !== settings.light[k])) settings.lightPreset = 'custom';
  saveSettings(); syncLightUI(); applyLighting();
}
$('selLightPreset').addEventListener('change', e => {
  settings.lightPreset = e.target.value;
  if (LIGHTS[e.target.value]) settings.light = Object.assign({}, LIGHTS[e.target.value]);
  lightChanged();
});
$('selLightType').addEventListener('change', e => { settings.light.type = e.target.value; lightChanged(); });
$('selLightPlace').addEventListener('change', e => { settings.light.place = e.target.value; lightChanged(); });
$('inpColor').addEventListener('input', e => { settings.light.color = e.target.value; lightChanged(); });
$('btnWhite').addEventListener('click', () => { settings.light.color = '#ffffff'; lightChanged(); });
for (const [k, [id, , scale]] of Object.entries(LIGHT_UI)) $(id).addEventListener('input', e => { settings.light[k] = e.target.value / (scale || 1); lightChanged(); });

// stackup panel
const KIND_COLOR = { copper: COPPER, prepreg: FR4.prepreg, core: FR4.core };
function renderStackPanel() {
  if (!board) return;
  const n = board.copper, all = SU.presets(settings.fab);
  const sel = $('selStack');
  sel.innerHTML = '';
  const group = (label, list) => {
    if (!list.length) return;
    const g = document.createElement('optgroup'); g.label = label;
    for (const s of list) { const o = document.createElement('option'); o.value = s.id; o.textContent = s.name + (s.verified ? '' : ' · nominal'); g.appendChild(o); }
    sel.appendChild(g);
  };
  const fits = all.filter(s => s.copper === n);
  if (!all.some(s => s.id === board.stack.id) && !board.stackEdited) group('For this board', [board.stack]);
  group(`For this board (${n} copper layer${n === 1 ? '' : 's'})`, fits);
  group('Other layer counts', all.filter(s => s.copper !== n));
  if (board.stackEdited) { const o = document.createElement('option'); o.value = '__custom'; o.textContent = 'Custom (edited)'; sel.prepend(o); }
  sel.value = board.stackEdited ? '__custom' : board.stack.id;
  const s = board.stack;
  const note = $('stackNote');
  note.textContent = s.note + (s.copper !== n ? ` This build has ${s.copper} copper layers; the design has ${n}.` : '');
  note.className = 'note' + (s.copper !== n ? ' warn' : '');
  const tb = $('stackTable');
  tb.innerHTML = '';
  for (const [i, l] of s.layers.entries()) {
    const tr = tb.insertRow();
    tr.className = l.kind;
    tr.insertCell().innerHTML = `<span style="background:${KIND_COLOR[l.kind]}"></span>`;
    tr.cells[0].className = 'sw';
    tr.insertCell().textContent = l.name;
    const m = tr.insertCell(); m.className = 'mat'; m.textContent = l.kind === 'copper' ? l.weight : (l.material || l.kind); m.title = m.textContent + (l.er ? `, εr ${l.er}` : '');
    const inp = document.createElement('input');
    inp.type = 'number'; inp.min = '0.005'; inp.max = '5'; inp.step = l.kind === 'copper' ? '0.0005' : '0.005'; inp.value = +l.t.toFixed(4);
    inp.title = 'Thickness in mm';
    const valid = v => v > 0 && v < 10;
    inp.addEventListener('input', () => {
      const v = parseFloat(inp.value);
      if (!valid(v) || board.stack.layers[i].t === v) return;
      board.stack.layers[i].t = v;
      stackEditing();
    });
    inp.addEventListener('change', () => {
      const v = parseFloat(inp.value);
      if (!valid(v)) { inp.value = +board.stack.layers[i].t.toFixed(4); return; }
      board.stack.layers[i].t = v; board.stackEdited = true;
      stackChanged();
    });
    tr.insertCell().appendChild(inp);
  }
  stackSummary();
}
// the total under the table, and the "Custom (edited)" entry once a thickness is changed
function stackSummary() {
  const s = board.stack, T = SU.total(s), sel = $('selStack');
  $('stackTotal').textContent = `Laminate ${T.toFixed(3)} mm, about ${(T + 2 * H_MASK).toFixed(2)} mm with soldermask · ${s.verified ? 'published build' : 'nominal build'}, sold as ${s.thickness} mm`;
  $('btnStackReset').hidden = !board.stackEdited;
  if (board.stackEdited && !sel.querySelector('option[value="__custom"]')) {
    const o = document.createElement('option'); o.value = '__custom'; o.textContent = 'Custom (edited)'; sel.prepend(o);
  }
  if (board.stackEdited) sel.value = '__custom';
}
function stackChanged() {
  renderStackPanel();
  placeStack();
  updateShadows();
  updateStatus();
}
// While a thickness is being typed or stepped: the board follows at once (at
// most once a frame), the table is left alone so the field keeps its focus.
let stackFrame = 0;
function stackEditing() {
  board.stackEdited = true;
  stackSummary();
  if (stackFrame) return;
  stackFrame = requestAnimationFrame(() => { stackFrame = 0; if (board) { placeStack(); updateStatus(); } });
}
$('selFab').addEventListener('change', e => {
  settings.fab = e.target.value; saveSettings();
  if (!board) return;
  board.stack = chooseStack(board.copper); board.stackEdited = false;
  stackChanged();
});
$('selStack').addEventListener('change', e => {
  const s = SU.presets(settings.fab).find(x => x.id === e.target.value);
  if (!s || !board) return;
  board.stack = clone(s); board.stackEdited = false;
  if (s.copper === board.copper) { settings.stackPref = Object.assign({}, settings.stackPref, { [settings.fab + ':' + board.copper]: s.id }); saveSettings(); }
  stackChanged();
});
$('btnStackReset').addEventListener('click', () => {
  const s = SU.presets(settings.fab).find(x => x.id === board.stack.id);
  board.stack = clone(s || chooseStack(board.copper)); board.stackEdited = false;
  stackChanged();
});

function screenshot() {
  if (!board) return;
  renderer.render(scene, camera); // the drawing buffer is not preserved: read it in the same task
  canvas.toBlob(b => {
    if (!b) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(b);
    a.download = (board.snap.name || 'board').replace(/\.[^.]+$/, '').replace(/[^\w.-]+/g, '_') + '-3d.png';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }, 'image/png');
}

function rebuild(reason) {
  if (building) { building.again = reason; return building; }
  const run = async r => {
    try { await build(r); }
    catch (e) { console.error(e); showOverlay('Could not build the 3D board: ' + (e && e.message || e), true); }
  };
  building = (async () => {
    let r = reason;
    for (;;) { await run(r); if (!building.again) break; r = building.again; building.again = null; }
  })();
  building.again = null;
  building.finally(() => { building = null; });
  return building;
}

syncLightUI();
setProjection(settings.projection);
applyLook();
applyLighting();

// Shown and hidden by app.js; a design change while hidden is built on the next show.
export function show() {
  active = true;
  if (stale) { stale = false; rebuild(board ? 'design' : 'open'); }
  requestRender();
  if (!looping) { looping = true; requestAnimationFrame(loop); }
}
export function hide() { active = false; tween = null; }
export function layersChanged() { if (board) applyLayers(); }
export { selectionChanged, focus, goTo };
export function designChanged() {
  if (active) rebuild('design'); else stale = true;
}
// the panel's layout changed: build it again where the camera is
export function panelChanged() {
  if (active) rebuild('refresh'); else stale = true;
}
// the panel's V-score or Milling layer was shown / hidden in the layer list
export function panelLayersChanged(show) {
  if (!board) return;
  board.panelLayers = Object.assign({ vcut: true, mill: true }, board.panelLayers, show || {});
  applyLayers(true);
}

// for tests: the scene state, without exposing internals to app.js
window.CAMView3DView = {
  ready: () => !building && !!board,
  capture: (type = 'image/png') => { placeLights(); placeEnvironment(); renderer.render(scene, camera); placeLabels(); return canvas.toDataURL(type); },
  look: (p, t) => { tween = null; camera.position.set(...p); controls.target.set(...t); camera.up.set(0, 0, 1); camera.lookAt(controls.target); requestRender(); },
  flip: () => flipNow, controls, tweening: () => !!tween,
  grooves: () => board && { n: (board.grooves || []).length, half: U.pcbGrooveHalf.value, web: grooveU.pcbWeb.value, tan: grooveU.pcbVTan.value, span: grooveU.pcbEdgeSpan.value.toArray(), list: board.grooves },
  // a V-cut panel's router slots in the board's shape: capsules, wall pieces, which set of cut textures is live
  routes: () => board && { caps: (board.routeCaps || []).length, off: board.off ? board.off.area : 0, offBox: board.off ? [board.off.nx, board.off.ny] : null, walls: (board.routeWalls || []).length, wallPts: (board.routeWalls || []).reduce((a, r) => a + r.length / 2, 0), mode: board.holeMode, tex: !!board.routeTex, cut: U.pcbHoleCount.value, layers: board.panelLayers, grooves: U.pcbGrooveN.value,
    wallVis: board.routeEdgeMesh ? board.routeEdgeMesh.visible : null, grooveVis: (() => { const g = boardGroup.getObjectByName('grooves'); return g ? g.visible : null; })(), radii: [...new Set((board.routeCaps || []).map(c => +c.r.toFixed(3)))].sort((a, b) => a - b) },
  // bytes held by the scene's geometry, by mesh name (diagnostics for memory checks)
  geoBytes: () => { const out = {}; scene.traverse(o => { if (!o.geometry) return; let n = 0; for (const a of Object.values(o.geometry.attributes)) n += a.array.byteLength; if (o.geometry.index) n += o.geometry.index.array.byteLength; const key = o.name || (o.userData.level != null ? 'plane:' + o.userData.side : o === board.edgeMesh ? 'edge' : o === faces.top.walls ? 'walls:top' : o === faces.bottom.walls ? 'walls:bottom' : o.type); out[key] = (out[key] || 0) + n; }); return out; },
  stats: () => board && { W: board.Wmm, H: board.Hmm, holes: board.holes.length, regions: board.regions.length, outline: board.data.outlineFound, sides: board.stats, tex: [board.tex.top.image.width, board.tex.top.image.height], copper: board.copper, stack: board.stack.id, thickness: stackTotal() },
  goTo, settings, applyLook, gizmo: () => (drawGizmo(), gzEnds.map(e => ({ key: e.key, x: e.x, y: e.y, z: +e.z.toFixed(3) }))), lookAlong: key => lookAlong(gizmoEnds().find(e => e.key === key)), rollView, rebuild, setProjection, setExplode,
  setLight: (preset, over = {}) => { settings.lightPreset = preset; settings.light = Object.assign({}, LIGHTS[preset] || settings.light, over); lightChanged(); },
  // screen position of a model point on a copper sheet of the exploded stack
  projectSheet: (x, y, L) => { const g = explodeGroup.children.find(g => String(g.userData.layer.L) === String(L)); if (!g) return null; const v = new THREE.Vector3((x - board.cx) * board.k, (y - board.cy) * board.k, 0).applyMatrix4(g.matrixWorld).project(camera); const r = canvas.getBoundingClientRect(); return [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height]; },
  boardHoles: () => board && board.holes,
  pickAt, focus, applyLayers, holeNets: () => board && holeNets(), selBarrels: () => { const m = barrelGroup.getObjectByName('sel'); return m ? m.geometry.attributes.position.count : 0; },
  selBarrelInfo: () => { const m = barrelGroup.getObjectByName('sel'), p = barrelGroup.getObjectByName('plated'); return m && { vis: barrelGroup.visible && m.visible, z: m.position.z, sz: m.scale.z, pz: p.scale.z, col: m.material.color.getHexString(), bb: (m.geometry.computeBoundingBox(), m.geometry.boundingBox) }; },
  sheetSel: () => board && explodeGroup.children.filter(g => g.userData.sheetU).map(g => [g.userData.layer.L, g.userData.sheetU.pcbSelOn.value]), decalOn: () => board && [faces.top.u.pcbDecalOn.value, faces.bottom.u.pcbDecalOn.value],
  sideOn: s => board && sideOn(s), drawings: () => board && drawingLayers().filter(l => l.vis).map(l => [l.name, drawingSide(l)]),
  project: (x, y, side) => { const v = new THREE.Vector3((x - board.cx) * board.k, (y - board.cy) * board.k, (side === 'bottom' ? -1 : 1) * stackTotal() / 2).applyMatrix4(boardRoot.matrixWorld).project(camera); const r = canvas.getBoundingClientRect(); return [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height]; },
  setFab: fab => { $('selFab').value = fab; $('selFab').dispatchEvent(new Event('change')); },
  clarity, detailIdle: () => !detailBusy && detailDone,
  closeup: () => detail && { side: detail.side, ms: Math.round(detail.ms), short: +detail.short.toFixed(3), levels: detail.levels.map(l => [Math.round(l.pxmm), l.W, l.H, Math.round(l.ms)]) },
  // the camera in board coordinates (mm), and the board's half thickness
  camLocal: () => { const p = boardRoot.worldToLocal(camera.position.clone()); return { x: p.x, y: p.y, z: p.z, half: stackTotal() / 2, inside: Math.abs(p.z) < stackTotal() / 2 && insideOutline(p.x, p.y), near: camera.near }; },
  world: (x, y, z) => boardRoot.localToWorld(new THREE.Vector3(x, y, z)).toArray(),
  local: (x, y) => [(x - board.cx) * board.k, (y - board.cy) * board.k],
  edgeZ: () => board && [board.faceMeshes[0].position.z, board.faceMeshes[1].position.z, board.edgeMesh.scale.z, faces.top.u.pcbHCu.value],
  scene: () => scene, // for the checks: hide parts of the board to find gaps
  layers: () => board && board.layers && board.layers.map(l => ({ kind: l.kind, name: l.name, t: l.t, z: l.z, hasSheet: !!(l.sheet || l.slab) })),
};
