// CAMView — interactive 3D view of a solved full-wave cut-out.
//
// Loaded as an ES module by app-sim-3d.js after a solve. It draws the cut-out
// project (board outline and stackup, copper layers, lumped ports) with the
// vendored three.js and the same camera controls as the board 3D view, and
// overlays the engine's field maps: Ez in the substrate, surface current on
// the top copper, or a cut through the (downsampled) field volume. Signed
// fields animate at the current phase.
//
// Static, same-origin only: no eval, no external assets, CSP script-src 'self'.
import * as THREE from './vendor/three-r187.min.js';
import { TrackControls } from './board3d-controls.js?v=20261214a';

const U = window.Sim3DUtil;
const PHASE_CYCLE_S = 2;
const MAG_LUT = U ? U.linearLut(U.MAGNITUDE_STOPS) : new Float32Array(768);
const POSITIVE = new THREE.Color('#e85c3a');
const NEGATIVE = new THREE.Color('#4884e8');
const GHOST_OPACITY = 0.18;
const SHEET_LIFT_MM = 0.05;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function laminateColour(epsR) {
  if (epsR >= 3.9 && epsR <= 4.9) return 0x0a2616;
  if (epsR >= 2.8 && epsR < 3.9) return 0xb9ab8c;
  return 0x4a5058;
}

function materialEps(project, dielectric) {
  const mats = project.materials || {};
  const name = dielectric.material;
  const m = (name && mats[name]) || null;
  return m && Number.isFinite(m.eps_r) ? m.eps_r : 4.4;
}

function outlinePoints(project) {
  const raw = project.board && project.board.outline ? project.board.outline : [];
  const out = [];
  for (const p of raw) {
    const x = U.parseLen(p[0]), y = U.parseLen(p[1]);
    if (Number.isFinite(x) && Number.isFinite(y)) out.push([x, y]);
  }
  if (out.length > 1) {
    const a = out[0], b = out[out.length - 1];
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-9) out.pop();
  }
  return out;
}

function boundsOf(pts) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of pts) {
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY };
}

/** Copper mask texture: white copper on black, painted in file order, clipped to the board outline. */
function copperTexture(project, layerName, outline, bb) {
  const shapes = (project.geometry && project.geometry[layerName]) || [];
  if (!shapes.length) return null;
  const maxPx = 2048;
  const span = Math.max(bb.w, bb.h) || 1;
  const scale = Math.min(maxPx / span, 512);
  const W = Math.max(8, Math.round(bb.w * scale));
  const H = Math.max(8, Math.round(bb.h * scale));
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const g = canvas.getContext('2d');
  if (!g) return null;
  g.fillStyle = '#000';
  g.fillRect(0, 0, W, H);
  const px = (x) => (x - bb.minX) * scale;
  const py = (y) => H - (y - bb.minY) * scale;
  if (outline && outline.length >= 3) {
    g.save();
    g.beginPath();
    outline.forEach(([x, y], n) => (n ? g.lineTo(px(x), py(y)) : g.moveTo(px(x), py(y))));
    g.closePath();
    g.clip();
  }
  for (const shape of shapes) {
    const poly = shape && shape.polygon;
    if (!poly || poly.length < 3) continue;
    g.fillStyle = shape.op === 'cut' ? '#000' : '#fff';
    g.beginPath();
    poly.forEach((p, n) => {
      const x = px(U.parseLen(p[0])), y = py(U.parseLen(p[1]));
      if (n) g.lineTo(x, y); else g.moveTo(x, y);
    });
    g.closePath();
    g.fill();
  }
  g.restore();
  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 4;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  return tex;
}

function portLabelSprite(text) {
  const canvas = document.createElement('canvas');
  canvas.width = 96; canvas.height = 96;
  const g = canvas.getContext('2d');
  if (!g) return null;
  g.clearRect(0, 0, 96, 96);
  g.fillStyle = 'rgba(20,22,28,0.78)';
  g.beginPath(); g.arc(48, 48, 38, 0, Math.PI * 2); g.fill();
  g.strokeStyle = '#ffb3a8'; g.lineWidth = 5; g.stroke();
  g.fillStyle = '#ffe9e4';
  g.font = '600 44px Segoe UI, Arial, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(String(text), 48, 51);
  const tex = new THREE.CanvasTexture(canvas);
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false, toneMapped: false });
  const sprite = new THREE.Sprite(mat);
  return sprite;
}

export class Sim3DView {
  /**
   * @param host element that holds the canvas (persistent across dialog re-renders)
   * @param hooks { onPhaseChange(phase), onLegendChange(), onFieldStateChange() }
   */
  constructor(host, hooks = {}) {
    if (!U) throw new Error('sim-3d-util.js is not loaded.');
    this.host = host;
    this.hooks = hooks;
    this.disposed = false;
    this.dirty = true;
    this.project = null;
    this.result = null;
    this.stackTop = 0;
    this.copperZ = new Map();
    this.bb = null;
    this.sheet = null;
    this.ghosted = false;
    this.fieldMode = 'none';
    this.fieldIndex = 0;
    this.cut = { axis: 'z', mm: null, qty: 'e' };
    this.phase = 0;
    this.playing = !(typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
    this.lastFrameMs = 0;
    this.phaseDirty = false;

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'sim3d-canvas';
    this.canvas.setAttribute('aria-label', '3D view of the solved cut-out');
    this.host.appendChild(this.canvas);

    try {
      this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: false, preserveDrawingBuffer: true });
      this.renderer.setClearColor(0x14141c, 1);
      this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    } catch (e) {
      this.renderer = null;
      this.note = document.createElement('div');
      this.note.className = 'sim3d-view-unavailable';
      this.note.textContent = 'The 3D view needs WebGL 2, which this browser has turned off or does not support. The results, charts, CSV and Touchstone export still work.';
      this.host.appendChild(this.note);
    }

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(35, 1, 0.01, 5000);
    this.camera.up.set(0, 0, 1);
    this.scene.add(new THREE.HemisphereLight(0xeef3ff, 0x1a1c20, 1.05));
    const key = new THREE.DirectionalLight(0xfff2df, 2.0);
    key.position.set(30, -45, 70);
    const rim = new THREE.DirectionalLight(0xa8ccff, 0.9);
    rim.position.set(-40, 30, 45);
    this.scene.add(key, rim);

    this.boardGroup = new THREE.Group();
    this.overlay = new THREE.Group();
    this.scene.add(this.boardGroup, this.overlay);
    this.ghostables = [];
    this.portGroup = new THREE.Group();
    this.boardGroup.add(this.portGroup);
    this.textures = [];

    if (this.renderer) {
      this.controls = new TrackControls(this.camera, this.canvas);
      this.controls.rotateSpeed = 3.4;
      this.controls.addEventListener('change', () => { this.dirty = true; });
    } else {
      this.controls = null;
    }

    if (typeof ResizeObserver === 'function') {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(this.host);
    }
    this.resize();

    this.loop = (nowMs) => {
      if (this.disposed) return;
      this.raf = requestAnimationFrame(this.loop);
      const dt = this.lastFrameMs ? Math.min(0.1, (nowMs - this.lastFrameMs) / 1000) : 0;
      this.lastFrameMs = nowMs;
      if (this.controls && this.controls.update()) this.dirty = true;
      if (this.playing && this.fieldHasPhase() && !document.hidden && this.host.clientWidth > 0) {
        this.advancePhase(dt);
      }
      if (this.dirty && this.renderer && this.host.clientWidth > 0 && this.host.clientHeight > 0) {
        this.renderNow();
      }
    };
    this.raf = requestAnimationFrame(this.loop);
  }

  /* ---------------------------------------------------------------- model */
  setModel(project) {
    this.project = project;
    this.clearBoard();
    if (!project) { this.dirty = true; return; }
    const outline = outlinePoints(project);
    if (outline.length < 3) { this.dirty = true; return; }
    const bb = boundsOf(outline);
    this.bb = bb;
    const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
    const copperZ = new Map();
    const copperNames = [];
    let z = 0;
    const stackup = project.stackup || [];
    for (const layer of stackup) {
      if (!layer) continue;
      if (layer.type === 'copper') {
        copperZ.set(layer.name, z);
        copperNames.push(layer.name);
      } else if (layer.type === 'dielectric') {
        const thickness = U.parseLen(layer.thickness);
        if (thickness > 0) {
          const geom = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false, curveSegments: 1 });
          const mat = new THREE.MeshStandardMaterial({
            color: laminateColour(materialEps(project, layer)), roughness: 0.78, metalness: 0.0,
          });
          const slab = new THREE.Mesh(geom, mat);
          slab.position.z = z;
          this.boardGroup.add(slab);
          this.ghostables.push({ mat, transparent: false, opacity: 1, depthWrite: true });
        }
        z += Math.max(0, thickness);
      }
    }
    this.stackTop = z;
    this.copperZ = copperZ;
    this.copperNames = copperNames;

    copperNames.forEach((name, index) => {
      const tex = copperTexture(project, name, outline, bb);
      if (!tex) return;
      this.textures.push(tex);
      const top = index === copperNames.length - 1, bottom = index === 0;
      const mat = new THREE.MeshStandardMaterial({
        color: top || bottom ? 0xd9ad55 : 0xc77d4a, metalness: 0.9, roughness: 0.3,
        alphaMap: tex, alphaTest: 0.5, side: THREE.DoubleSide,
      });
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(bb.w, bb.h), mat);
      const lift = top ? 0.012 : bottom ? -0.012 : 0;
      plane.position.set((bb.minX + bb.maxX) / 2, (bb.minY + bb.maxY) / 2, z0(this, name) + lift);
      this.boardGroup.add(plane);
      this.ghostables.push({ mat, transparent: false, opacity: 1, depthWrite: true });
    });

    // The project's ports are the fallback; a solved result replaces them with the engine's positions.
    const ports = [];
    for (const p of project.ports || []) {
      const x = U.parseLen(p.x), y = U.parseLen(p.y);
      if (Number.isFinite(x) && Number.isFinite(y)) ports.push({ id: p.id, xMm: x, yMm: y, between: p.between || [] });
    }
    this.modelPorts = ports;
    this.applyPorts();
    this.resetView();
  }

  clearBoard() {
    for (const child of [...this.boardGroup.children]) {
      if (child === this.portGroup) continue;
      this.boardGroup.remove(child);
      disposeObject(child);
    }
    for (const tex of this.textures) tex.dispose();
    this.textures = [];
    this.ghostables = [];
    this.clearPorts();
    this.clearSheet();
    this.stackTop = 0;
    this.copperZ = new Map();
  }

  applyPorts() {
    this.clearPorts();
    const ports = this.result && this.result.ports && this.result.ports.length
      ? this.result.ports
      : (this.modelPorts || []);
    const bb = this.bb;
    if (!bb || !ports.length) return;
    const span = Math.min(bb.w, bb.h) || 1;
    const radius = Math.max(0.12, span / 100);
    ports.forEach((p, index) => {
      const [za, zb] = (p.between || []).map((name) => this.copperZ.has(name) ? this.copperZ.get(name) : 0).sort((a, b) => a - b);
      const height = Math.max(0.06, (zb || 0) - (za || 0));
      const mat = new THREE.MeshStandardMaterial({ color: 0xec6b62, emissive: 0x5a1410, roughness: 0.4, metalness: 0.2 });
      const pin = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, height, 20), mat);
      pin.rotation.x = Math.PI / 2;
      pin.position.set(p.xMm, p.yMm, (za + (zb || 0)) / 2 || 0.2);
      this.portGroup.add(pin);
      const label = portLabelSprite((p.id || String(index + 1)).replace(/^p/i, 'P'));
      if (label) {
        label.position.set(p.xMm, p.yMm, (zb || 0) + radius * 7);
        label.scale.setScalar(radius * 9);
        this.portGroup.add(label);
      }
    });
    this.dirty = true;
  }

  clearPorts() {
    for (const child of [...this.portGroup.children]) {
      this.portGroup.remove(child);
      disposeObject(child);
    }
  }

  /* ---------------------------------------------------------------- result */
  setResult(result) {
    this.result = result;
    this.fieldIndex = 0;
    this.cut = { axis: 'z', mm: null, qty: 'e' };
    this.phase = 0;
    if (!result) {
      this.fieldMode = 'none';
      this.clearSheet();
      this.applyPorts();
      this.notifyLegend();
      this.dirty = true;
      return;
    }
    this.fieldMode = this.hasFieldPlanes() ? 'ez' : 'none';
    this.applyPorts();
    this.rebuildSheet();
    this.notifyLegend();
    if (this.renderer && this.host.clientWidth) this.resize();
  }

  hasFields() { return !!(this.result && this.result.fields); }
  hasFieldPlanes() { return !!(this.result && this.result.fields && this.result.fields.planes && this.result.fields.planes.length); }
  fieldFrequencies() {
    return this.hasFieldPlanes() ? this.result.fields.planes.map((p) => p.frequencyGHz) : [];
  }
  hasVolume() { return !!(this.result && this.result.fields && this.result.fields.volume && this.result.fields.volume.data && this.result.fields.volume.data.length); }
  volumeInfo() {
    if (!this.result || !this.result.fields) return null;
    const f = this.result.fields;
    return {
      available: this.hasVolume(),
      asked: !!f.volumeAsked,
      skipped: f.volumeSkipped || null,
      frequencies: f.volume ? f.volume.frequencies : 0,
      shape: f.volume ? f.volume.shape : null,
    };
  }
  cutMeta() {
    if (!this.hasVolume()) return null;
    const vol = this.result.fields.volume;
    const axis = this.cut.axis;
    const range = U.cutRange(vol, axis);
    let mm = this.cut.mm;
    if (mm === null || !Number.isFinite(mm)) mm = (range.minMm + range.maxMm) / 2;
    const near = U.nearestCutIndex(vol, axis, mm);
    return { axis, axisLabel: U.cutAxisLabel(axis), minMm: range.minMm, maxMm: range.maxMm, atMm: near.atMm, slidMm: clamp(mm, range.minMm, range.maxMm) };
  }

  setFieldMode(mode) {
    this.fieldMode = mode || 'none';
    this.rebuildSheet();
    this.notifyLegend();
  }
  setFieldFrequency(index) {
    this.fieldIndex = clamp(Math.round(index || 0), 0, Math.max(0, this.fieldFrequencies().length - 1));
    this.rebuildSheet();
    this.notifyLegend();
  }
  setCut(patch) {
    this.cut = Object.assign({}, this.cut, patch || {});
    if (this.cut.mm !== null && this.cut.mm !== undefined) this.cut.mm = clamp(+this.cut.mm, -1e6, 1e6);
    if (this.fieldMode === 'cut') {
      this.rebuildSheet();
      this.notifyLegend();
    }
  }
  setPhase(phase) {
    const turn = 2 * Math.PI;
    this.phase = ((phase % turn) + turn) % turn;
    if (!this.fieldHasPhase()) return;
    this.colourSheet();
    if (this.hooks.onPhaseChange) this.hooks.onPhaseChange(this.phase);
  }
  advancePhase(dt) {
    if (!(dt > 0)) return;
    this.phase = (this.phase + (dt * 2 * Math.PI) / PHASE_CYCLE_S) % (2 * Math.PI);
    this.colourSheet();
    if (this.hooks.onPhaseChange) this.hooks.onPhaseChange(this.phase);
  }
  fieldHasPhase() {
    if (!this.result || !this.result.fields) return false;
    if (this.fieldMode === 'ez') return this.hasFieldPlanes();
    if (this.fieldMode === 'cut') return !!(this.hasVolume() && this.sheet && this.sheet.kind === 'signed' && this.fieldIndex < this.result.fields.volume.frequencies);
    return false;
  }
  get phaseRad() { return this.phase; }
  setPlaying(on) {
    this.playing = !!on;
    this.lastFrameMs = 0;
  }

  /* ---------------------------------------------------------------- field sheet */
  clearSheet() {
    if (this.sheet) {
      this.overlay.remove(this.sheet.mesh);
      disposeObject(this.sheet.mesh);
      this.sheet = null;
    }
    this.setGhosted(false);
    this.dirty = true;
  }

  setGhosted(on) {
    if (this.ghosted === on) return;
    this.ghosted = on;
    for (const g of this.ghostables) {
      g.mat.transparent = on ? true : g.transparent;
      g.mat.opacity = on ? GHOST_OPACITY : g.opacity;
      g.mat.depthWrite = on ? false : g.depthWrite;
      g.mat.needsUpdate = true;
    }
    this.dirty = true;
  }

  rebuildSheet() {
    this.clearSheet();
    if (!this.result || !this.result.fields || this.fieldMode === 'none') { this.dirty = true; return; }
    if (this.fieldMode === 'cut') {
      if (!this.hasVolume()) { this.dirty = true; return; }
      const vol = this.result.fields.volume;
      if (this.fieldIndex >= vol.frequencies) { this.dirty = true; return; }
      const meta = this.cutMeta();
      const grid = U.fieldCut(vol, this.fieldIndex, this.cut.axis, meta ? meta.atMm : 0, this.cut.qty);
      if (!grid) { this.dirty = true; return; }
      this.buildCutSheet(grid, meta);
      return;
    }
    if (!this.hasFieldPlanes()) { this.dirty = true; return; }
    const fields = this.result.fields;
    const plane = fields.planes[this.fieldIndex] || fields.planes[0];
    this.buildPlaneSheet(fields, plane);
  }

  makeSheetMesh(cols, rows, positions) {
    const index = [];
    for (let b = 0; b < rows - 1; b++) {
      for (let a = 0; a < cols - 1; a++) {
        const n = a + cols * b;
        index.push(n, n + 1, n + cols, n + 1, n + cols + 1, n + cols);
      }
    }
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geom.setAttribute('color', new THREE.BufferAttribute(new Float32Array(cols * rows * 4), 4));
    geom.setIndex(index);
    const mat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
    const mesh = new THREE.Mesh(geom, mat);
    mesh.renderOrder = 5;
    this.overlay.add(mesh);
    return { mesh, geom, mat };
  }

  buildPlaneSheet(fields, plane) {
    const nx = fields.xMm.length;
    const r = U.planeRange(fields);
    const i0 = r.i0, i1 = Math.max(r.i0, r.i1), j0 = r.j0, j1 = Math.max(r.j0, r.j1);
    const cols = i1 - i0 + 1, rows = j1 - j0 + 1;
    if (cols < 2 || rows < 2) { this.dirty = true; return; }
    const z = (this.stackTop || 0) + SHEET_LIFT_MM;
    const positions = new Float32Array(cols * rows * 3);
    for (let b = 0; b < rows; b++) {
      for (let a = 0; a < cols; a++) {
        const n = 3 * (a + cols * b);
        positions[n] = fields.xMm[i0 + a];
        positions[n + 1] = fields.yMm[j0 + b];
        positions[n + 2] = z;
      }
    }
    const pick = (fn) => {
      const out = new Float32Array(cols * rows);
      for (let b = 0; b < rows; b++) for (let a = 0; a < cols; a++) out[a + cols * b] = fn(i0 + a + nx * (j0 + b));
      return out;
    };
    const parts = this.makeSheetMesh(cols, rows, positions);
    if (this.fieldMode === 'current') {
      const mag = pick((c) => Math.hypot(plane.jx.re[c] || 0, plane.jx.im[c] || 0, plane.jy.re[c] || 0, plane.jy.im[c] || 0));
      const ref = U.percentile(mag, U.NORMALISE_PERCENTILE) || 1;
      this.sheet = Object.assign(parts, { cols, rows, kind: 'magnitude', magnitude: mag, ref, frequencyGHz: plane.frequencyGHz });
    } else {
      const re = pick((c) => plane.ez.re[c] || 0), im = pick((c) => plane.ez.im[c] || 0);
      const levels = Float32Array.from(re, (v, n) => Math.hypot(v, im[n]));
      const ref = U.percentile(levels, U.NORMALISE_PERCENTILE) || 1;
      this.sheet = Object.assign(parts, { cols, rows, kind: 'signed', phasor: { re, im }, ref, frequencyGHz: plane.frequencyGHz });
    }
    this.colourSheet();
  }

  buildCutSheet(grid, meta) {
    const cols = grid.cols, rows = grid.rows;
    const positions = new Float32Array(cols * rows * 3);
    for (let b = 0; b < rows; b++) {
      for (let a = 0; a < cols; a++) {
        const p = { x: 0, y: 0, z: 0 };
        p[grid.axis] = grid.atMm;
        p[grid.uAxis] = grid.uMm[a];
        p[grid.vAxis] = grid.vMm[b];
        const n = 3 * (a + cols * b);
        positions[n] = p.x; positions[n + 1] = p.y; positions[n + 2] = p.z;
      }
    }
    const parts = this.makeSheetMesh(cols, rows, positions);
    if (grid.magnitude) {
      const ref = U.percentile(grid.magnitude, U.NORMALISE_PERCENTILE) || 1;
      this.sheet = Object.assign(parts, { cols, rows, kind: 'magnitude', magnitude: grid.magnitude, ref, frequencyGHz: meta ? meta.frequencyGHz : null });
    } else {
      const ref = U.percentile(Float32Array.from(grid.phasor.re, (v, n) => Math.hypot(v, grid.phasor.im[n])), U.NORMALISE_PERCENTILE) || 1;
      this.sheet = Object.assign(parts, { cols, rows, kind: 'signed', phasor: grid.phasor, ref, frequencyGHz: meta ? meta.frequencyGHz : null });
    }
    this.setGhosted(true);
    this.colourSheet();
  }

  colourSheet() {
    const sheet = this.sheet;
    if (!sheet) return;
    const attr = sheet.mesh.geometry.getAttribute('color');
    const out = attr.array;
    if (sheet.kind === 'magnitude') {
      const range = U.MAGNITUDE_RANGE_DB;
      const ref = sheet.ref || 1;
      for (let v = 0; v < sheet.magnitude.length; v++) {
        const m = sheet.magnitude[v];
        const db = 20 * Math.log10(Math.max(m, 1e-30) / ref);
        const level = clamp(1 + db / range, 0, 1);
        const lut = 3 * Math.round(level * 255);
        out[4 * v] = MAG_LUT[lut]; out[4 * v + 1] = MAG_LUT[lut + 1]; out[4 * v + 2] = MAG_LUT[lut + 2];
        out[4 * v + 3] = level > 0 ? 0.92 : 0;
      }
    } else {
      const { re, im } = sheet.phasor;
      const ref = sheet.ref || 1;
      const cs = Math.cos(this.phase), sn = Math.sin(this.phase);
      for (let v = 0; v < re.length; v++) {
        const value = clamp((re[v] * cs - im[v] * sn) / ref, -1, 1);
        const col = value >= 0 ? POSITIVE : NEGATIVE;
        out[4 * v] = col.r; out[4 * v + 1] = col.g; out[4 * v + 2] = col.b;
        out[4 * v + 3] = Math.min(1, 1.25 * Math.pow(Math.abs(value), 0.8));
      }
    }
    attr.needsUpdate = true;
    this.dirty = true;
  }

  /* ---------------------------------------------------------------- legend */
  legend() {
    const r = this.result, f = r && r.fields;
    if (!f || this.fieldMode === 'none') return null;
    const drive = f.shownDrive ? `, ${f.shownDrive}` : '';
    const mag = { scaleCss: U.scaleCss(U.MAGNITUDE_STOPS), low: `−${U.MAGNITUDE_RANGE_DB} dB`, high: '0 dB = 98th percentile' };
    const signed = { scaleCss: `linear-gradient(to top, rgb(72 132 232), #1a1c20 50%, rgb(232 92 58))`, low: '−', high: '+' };
    if (this.fieldMode === 'ez') {
      const plane = f.planes[this.fieldIndex] || f.planes[0];
      if (!plane) return null;
      return { title: `Ez in ${f.ezLayer}, ${plane.frequencyGHz} GHz, drawn above the board${drive}`, ...signed, hasPhase: true };
    }
    if (this.fieldMode === 'current') {
      const plane = f.planes[this.fieldIndex] || f.planes[0];
      if (!plane) return null;
      return { title: `Surface current |J| on ${f.copperLayer}, ${plane.frequencyGHz} GHz${drive}`, ...mag, hasPhase: false };
    }
    if (this.fieldMode === 'cut') {
      const vol = f.volume;
      if (!vol || !this.hasVolume()) {
        return { title: f.volumeSkipped || 'This solve kept no field volume for cuts.', scaleCss: 'none', low: '', high: '', hasPhase: false };
      }
      if (this.fieldIndex >= vol.frequencies) {
        return { title: `Cuts cover only the first ${vol.frequencies} field frequenc${vol.frequencies === 1 ? 'y' : 'ies'}: ${f.volumeSkipped || 'the grid was too large for more'}.`, scaleCss: 'none', low: '', high: '', hasPhase: false };
      }
      const meta = this.cutMeta();
      if (!meta) return null;
      const plane = f.planes[this.fieldIndex] || f.planes[0];
      const qty = U.cutQuantityLabel(this.cut.qty);
      const title = `${qty} on the ${meta.axisLabel} cut at ${this.cut.axis} = ${meta.atMm.toFixed(2)} mm, ${plane ? plane.frequencyGHz : '?'} GHz${drive}`;
      const magnitude = this.cut.qty === 'e' || this.cut.qty === 'h';
      return { title, ...(magnitude ? mag : signed), hasPhase: !magnitude };
    }
    return null;
  }
  notifyLegend() {
    if (this.hooks.onLegendChange) this.hooks.onLegendChange(this.legend());
  }

  /* ---------------------------------------------------------------- camera */
  resetView() {
    if (!this.bb) return;
    const bb = this.bb;
    const cx = (bb.minX + bb.maxX) / 2, cy = (bb.minY + bb.maxY) / 2;
    const thickness = this.stackTop || 0.2;
    const radius = 0.5 * Math.hypot(bb.w, bb.h, thickness) || 1;
    const target = new THREE.Vector3(cx, cy, thickness / 2);
    const az = (35 * Math.PI) / 180, el = (32 * Math.PI) / 180;
    const dir = new THREE.Vector3(Math.sin(az) * Math.cos(el), -Math.cos(az) * Math.cos(el), Math.sin(el)).normalize();
    const fov = (this.camera.fov * Math.PI) / 180;
    const aspect = this.camera.aspect || 1;
    const dist = (radius / Math.tan(fov / 2)) * (aspect < 1 ? 1 / aspect : 1) * 0.95;
    this.camera.position.copy(target).addScaledVector(dir, dist);
    this.camera.up.set(0, 0, 1);
    this.camera.lookAt(target);
    if (this.controls) {
      this.controls.target.copy(target);
      this.controls.stop();
    }
    this.camera.updateProjectionMatrix();
    this.dirty = true;
    if (this.renderer && this.host.clientWidth) this.renderNow();
  }

  resize() {
    if (!this.renderer) return;
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h) return;
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }

  renderNow() {
    if (!this.renderer) return;
    this.renderer.render(this.scene, this.camera);
    this.dirty = false;
  }

  /** PNG of the current 3D view, with optional caption lines at the bottom left. */
  snapshotPng(lines = []) {
    if (!this.renderer) return Promise.reject(new Error('The 3D view needs WebGL 2.'));
    this.renderNow();
    const src = this.canvas;
    const out = document.createElement('canvas');
    out.width = src.width; out.height = src.height;
    const g = out.getContext('2d');
    g.fillStyle = '#14141c';
    g.fillRect(0, 0, out.width, out.height);
    g.drawImage(src, 0, 0);
    const scale = out.width / Math.max(1, this.host.clientWidth || src.width);
    const size = 13 * scale, pad = 16 * scale;
    g.font = `${size}px Segoe UI, Arial, sans-serif`;
    g.textBaseline = 'alphabetic';
    g.fillStyle = 'rgba(232,227,216,0.94)';
    const text = lines.filter(Boolean);
    text.forEach((line, n) => g.fillText(String(line), pad, out.height - pad - (text.length - 1 - n) * size * 1.55));
    return new Promise((resolve, reject) => out.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The browser could not encode the image.'))), 'image/png'));
  }

  dispose() {
    this.disposed = true;
    if (this.raf) cancelAnimationFrame(this.raf);
    if (this.resizeObserver) this.resizeObserver.disconnect();
    this.clearSheet();
    this.clearBoard();
    if (this.controls) this.controls.stop();
    if (this.renderer) this.renderer.dispose();
    if (this.canvas.parentElement) this.canvas.parentElement.removeChild(this.canvas);
    if (this.note && this.note.parentElement) this.note.parentElement.removeChild(this.note);
  }
}

function z0(view, name) {
  return view.copperZ.has(name) ? view.copperZ.get(name) : 0;
}

function disposeObject(obj) {
  if (!obj) return;
  if (obj.traverse) obj.traverse((child) => {
    if (child.geometry) child.geometry.dispose();
    const mat = child.material;
    if (Array.isArray(mat)) mat.forEach((m) => disposeMaterial(m));
    else if (mat) disposeMaterial(mat);
  });
  else {
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material) disposeMaterial(obj.material);
  }
}
function disposeMaterial(mat) {
  if (!mat) return;
  if (mat.map && mat.map.dispose) mat.map.dispose();
  if (mat.alphaMap && mat.alphaMap.dispose) mat.alphaMap.dispose();
  mat.dispose();
}
