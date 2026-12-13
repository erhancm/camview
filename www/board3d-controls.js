// Camera controls for the 3D view (board3d.js).
// An ES module imported by board3d.js; bump its ?v= tag there when this file changes.
import * as THREE from './vendor/three-r187.min.js';

// Camera controls: a drag turns the board freely around the target, like a
// trackball (no stop at the straight top or bottom view: keep dragging and it
// tumbles over); right-drag, middle-drag or Shift-drag pans; the wheel zooms
// at the cursor; two fingers pinch and pan. The camera keeps its own
// orientation, so every attitude can be reached. Same surface as three's
// OrbitControls where the view uses it: target, update(), autoRotate, limits.
export class TrackControls extends THREE.EventDispatcher {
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
    this.rotLocked = false; // stop gesturing from turning the board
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
    if (this.rotLocked) return;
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
    if (this._ptrs.size === 1) this._mode = this.rotLocked || e.button === 2 || e.button === 1 || e.shiftKey ? 'pan' : 'rotate';
    else { this._mode = 'two'; this._two = this._pair(); }
  }
  _pair() {
    const e = [...this._ptrs.entries()].slice(0, 2);
    const [ia, a] = e[0], [ib, b] = e[1];
    return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2,
      a: Math.atan2(b.y - a.y, b.x - a.x), ids: [ia, ib] };
  }
  _move(e) {
    const p = this._ptrs.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    if (this._mode === 'rotate') this.rotate(dx, dy);
    else if (this._mode === 'pan') this.pan(dx, dy);
    else if (this._mode === 'two' && this._ptrs.size >= 2) {
      const ids = [...this._ptrs.keys()].slice(0, 2);
      if (!this._two || this._two.ids[0] !== ids[0] || this._two.ids[1] !== ids[1]) { this._two = this._pair(); return; }
      const n = this._pair(), o = this._two;
      this.zoomAt(o.d / n.d, n.x, n.y);
      this.pan(n.x - o.x, n.y - o.y);
      // Two fingers turning together roll the view about the line of sight,
      // so the board follows the fingers instead of only zooming.
      let da = n.a - o.a;
      while (da > Math.PI) da -= 2 * Math.PI;
      while (da < -Math.PI) da += 2 * Math.PI;
      if (!this.rotLocked && Math.abs(da) > 1e-4) this.turn(new THREE.Vector3(0, 0, -1).applyQuaternion(this.object.quaternion), -da);
      this._two = n;
    }
  }
  _up(e) {
    if (!this._ptrs.delete(e.pointerId)) return;
    try { this.dom.releasePointerCapture(e.pointerId); } catch (err) { /* already released */ }
    if (this._ptrs.size === 1) { this._mode = 'rotate'; this._two = null; return; }
    if (this._ptrs.size) { this._mode = 'two'; this._two = this._pair(); return; }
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
    if (this._spin && !this._mode && !this.rotLocked) {
      this.turn(this._spin.axis, this._spin.angle);
      this._spin.angle *= this.inertia;
      if (Math.abs(this._spin.angle) < 2e-4) this._spin = null;
      moved = true;
    }
    if (this.autoRotate && !this._mode && !this.rotLocked) { this.turn(new THREE.Vector3(0, 0, 1), -2 * Math.PI / 3600 * this.autoRotateSpeed); moved = true; }
    return moved;
  }
}
