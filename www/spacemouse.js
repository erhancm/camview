'use strict';
// 3Dconnexion SpaceMouse support for the 3D view, through the browser's
// WebHID API (desktop Chrome / Edge; no driver needed).
//
// A SpaceMouse sends HID input reports:
//   report 1: translation X, Y, Z as little-endian int16 (some models append
//             rotation X, Y, Z in the same report, 12 bytes);
//   report 2: rotation X, Y, Z as little-endian int16;
//   report 3: button bitmask.
// Axes are in the device frame: X right, Y towards the user, Z down (right
// handed), with about 350 counts at full deflection.
//
// This file is a classic script (loaded before board3d.js) so its maths can
// be tested without a browser (test/spacemouse.test.js).
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SpaceMouse = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  const VENDOR_NEW = 0x256f; // 3Dconnexion
  const VENDOR_OLD = 0x046d; // Logitech-branded models, multi-axis controller usage only
  const FILTERS = [
    { vendorId: VENDOR_NEW },
    { vendorId: VENDOR_OLD, usagePage: 0x01, usage: 0x08 },
  ];
  const FULL_SCALE = 350; // counts at full deflection; grows if the device reports more
  const DEAD = 0.06;      // fraction of full scale ignored around the centre
  const PAN_SPEED = 850;  // canvas pixels per second at full deflection
  const ZOOM_RATE = 1.8;  // e-fold per second at full deflection
  const ROT_RATE = 2.2;   // radians per second at full deflection
  const SMOOTH = 22;      // response (1/s) of the smoothed axis values
  const RELEASE_MS = 300; // no report for this long: the cap was let go

  const zeroAxes = () => ({ tx: 0, ty: 0, tz: 0, rx: 0, ry: 0, rz: 0 });
  const zeroCur = () => ({ panX: 0, panY: 0, zoom: 0, rx: 0, ry: 0, rz: 0 });

  // One raw input report, or null when it carries nothing we use.
  function parseReport(reportId, data) {
    if (!data) return null;
    const len = data.byteLength;
    if (reportId === 1 && len >= 6) {
      const out = { t: [data.getInt16(0, true), data.getInt16(2, true), data.getInt16(4, true)] };
      if (len >= 12) out.r = [data.getInt16(6, true), data.getInt16(8, true), data.getInt16(10, true)];
      return out;
    }
    if (reportId === 2 && len >= 6) {
      return { r: [data.getInt16(0, true), data.getInt16(2, true), data.getInt16(4, true)] };
    }
    if (reportId === 3 && len >= 1) {
      let buttons = 0;
      for (let i = 0; i < Math.min(4, len); i++) buttons |= data.getUint8(i) << (8 * i);
      return { buttons: buttons >>> 0 };
    }
    return null;
  }

  // Dead zone with a smooth start, normalised to -1..1.
  function normalize(v, fullScale) {
    const x = v / (fullScale || FULL_SCALE);
    if (Math.abs(x) <= DEAD) return 0;
    return Math.max(-1, Math.min(1, (x - Math.sign(x) * DEAD) / (1 - DEAD)));
  }

  // Device axes -> camera frame (three.js camera: X right, Y up, Z towards
  // the viewer). The board follows the cap: push/pull slides it along Z, tilt
  // and twist turn it. Returned values are normalised -1..1.
  function frame(axes, fullScale) {
    const tx = normalize(axes.tx || 0, fullScale), ty = normalize(axes.ty || 0, fullScale), tz = normalize(axes.tz || 0, fullScale);
    const rx = normalize(axes.rx || 0, fullScale), ry = normalize(axes.ry || 0, fullScale), rz = normalize(axes.rz || 0, fullScale);
    // device (X right, Y towards the viewer, Z down) -> camera (X right, Y up, Z towards):
    // X_dev = X_cam, Y_dev = Z_cam, Z_dev = -Y_cam
    return {
      pan: [tx, tz],          // right and down in screen pixels
      zoom: ty,               // towards the viewer: zoom in
      rot: [rx, -rz || 0, ry], // rotation vector in camera axes
      active: !!(tx || ty || tz || rx || ry || rz),
    };
  }

  function supported() {
    return typeof navigator !== 'undefined' && !!navigator.hid && typeof navigator.hid.requestDevice === 'function';
  }

  function isMultiAxis(d) {
    return !!(d && d.collections && d.collections.some(c => c.usagePage === 0x01 && c.usage === 0x08));
  }

  function pickDevice(list) {
    const ls = list || [];
    return ls.find(isMultiAxis) || ls.find(d => d.vendorId === VENDOR_NEW || d.vendorId === VENDOR_OLD) || ls[0] || null;
  }

  // The connection: request and open a device, parse its reports, and hand
  // the render loop normalised motion through step(dt).
  class Input {
    constructor(opts) {
      this.axes = zeroAxes();
      this.cur = zeroCur();
      this.fullScale = FULL_SCALE;
      this.device = null;
      this.name = '';
      this.lastReport = 0;
      this.onChange = (opts && opts.onChange) || (() => {});
      this._onReport = e => this._report(e);
      if (typeof navigator !== 'undefined' && navigator.hid && navigator.hid.addEventListener) {
        navigator.hid.addEventListener('disconnect', e => { if (e.device === this.device) this._closed(); });
      }
    }
    get connected() { return !!this.device && !!this.device.opened; }
    async _open(d) {
      if (!d) return false;
      const prev = this.device;
      if (prev && prev !== d) { try { await prev.close(); } catch (e) { /* already closed */ } }
      try { if (!d.opened) await d.open(); }
      catch (e) { this.onChange(); throw e; }
      this.device = d;
      this.name = d.productName || 'SpaceMouse';
      this.reset();
      d.addEventListener('inputreport', this._onReport);
      this.onChange();
      return true;
    }
    // Ask the browser to let us use a SpaceMouse (must be called from a click).
    async connect() {
      if (!supported()) throw new Error('WebHID is not available in this browser');
      const list = await navigator.hid.requestDevice({ filters: FILTERS });
      const d = pickDevice(list);
      if (!d) return false;
      return this._open(d);
    }
    // Reopen a device the user already granted on an earlier visit, without a prompt.
    async resume() {
      if (!supported()) return false;
      let list = [];
      try { list = await navigator.hid.getDevices(); } catch (e) { return false; }
      const d = pickDevice(list);
      if (!d) return false;
      try { return await this._open(d); } catch (e) { return false; }
    }
    async disconnect() {
      const d = this.device;
      this._closed();
      if (d) { try { await d.close(); } catch (e) { /* already closed */ } }
    }
    _closed() {
      if (this.device) {
        try { this.device.removeEventListener('inputreport', this._onReport); } catch (e) { /* gone */ }
      }
      this.device = null;
      this.name = '';
      this.reset();
      this.onChange();
    }
    reset() {
      this.axes = zeroAxes();
      this.cur = zeroCur();
      this.lastReport = 0;
    }
    _report(e) {
      const p = parseReport(e.reportId, e.data);
      if (!p) return;
      this.lastReport = performance.now();
      if (p.t) {
        this.axes.tx = p.t[0]; this.axes.ty = p.t[1]; this.axes.tz = p.t[2];
        for (const v of p.t) if (Math.abs(v) > this.fullScale) this.fullScale = Math.abs(v);
      }
      if (p.r) {
        this.axes.rx = p.r[0]; this.axes.ry = p.r[1]; this.axes.rz = p.r[2];
        for (const v of p.r) if (Math.abs(v) > this.fullScale) this.fullScale = Math.abs(v);
      }
    }
    // Advance smoothing and return the motion for this frame, or null when idle:
    // { pan: [dx, dy] px, zoom: factor, rot: [x, y, z] rotation vector (camera axes) }.
    step(dt) {
      if (!this.connected) return null;
      dt = Math.min(0.05, Math.max(0.001, dt || 0.016));
      const now = performance.now();
      if (this.lastReport && now - this.lastReport > RELEASE_MS) this.axes = zeroAxes();
      const t = frame(this.axes, this.fullScale);
      const k = 1 - Math.exp(-dt * SMOOTH);
      this.cur.panX += (t.pan[0] - this.cur.panX) * k;
      this.cur.panY += (t.pan[1] - this.cur.panY) * k;
      this.cur.zoom += (t.zoom - this.cur.zoom) * k;
      this.cur.rx += (t.rot[0] - this.cur.rx) * k;
      this.cur.ry += (t.rot[1] - this.cur.ry) * k;
      this.cur.rz += (t.rot[2] - this.cur.rz) * k;
      const c = this.cur;
      if (Math.abs(c.panX) + Math.abs(c.panY) + Math.abs(c.zoom) + Math.abs(c.rx) + Math.abs(c.ry) + Math.abs(c.rz) < 1e-4) {
        this.cur = zeroCur();
        return null;
      }
      return {
        pan: [c.panX * PAN_SPEED * dt, c.panY * PAN_SPEED * dt],
        zoom: Math.exp(-c.zoom * ZOOM_RATE * dt),
        rot: [c.rx * ROT_RATE * dt, c.ry * ROT_RATE * dt, c.rz * ROT_RATE * dt],
      };
    }
  }

  return { FILTERS, FULL_SCALE, PAN_SPEED, ZOOM_RATE, ROT_RATE, parseReport, normalize, frame, supported, pickDevice, Input };
});
