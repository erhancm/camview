'use strict';
// RF calculator field view: solver-backed microstrip/CPWG cross-section view,
// log field shading helpers, surface-current profiles and canvas renderer.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const F = require('../www/rf-calc-field.js');
const V = require('../www/rf-calc-fieldview.js');
const H = require('../www/rf-calc-history.js');
const www = path.join(__dirname, '..', 'www');
const read = f => fs.readFileSync(path.join(www, f), 'utf8');

function near(actual, expected, tol, label) {
  assert.ok(Math.abs(actual - expected) <= tol, `${label}: expected ${expected} ± ${tol}, got ${actual}`);
}

function stubCanvas() {
  const calls = [];
  const ctx = new Proxy({}, {
    get(o, p) {
      if (p in o) return o[p];
      if (p === 'createLinearGradient') return () => ({ addColorStop() {} });
      o[p] = (...args) => { calls.push([p, ...args]); };
      return o[p];
    },
    set(o, p, v) { o[p] = v; return true; },
  });
  return { canvas: { getContext: () => ctx, clientWidth: 340, clientHeight: 258 }, calls };
}

test('microstrip field view solves the cross-section and reports field/current data', () => {
  const v = F.computeView({ lineType: 'microstrip', widthMm: 2.95, hMm: 1.53, er: 4.4, f0GHz: 2.45, quality: 0.6 });
  assert.equal(v.lineType, 'microstrip');
  assert.ok(v.geom && v.geom.conductors.length === 2, 'signal + ground conductors');
  assert.ok(v.sol.nx > 50 && v.sol.ny > 50, 'solver grid');
  assert.ok(v.z0 > 20 && v.z0 < 120, 'line impedance in range');
  assert.ok(v.epsEff > 1 && v.epsEff < 4.4, 'epsEff between air and substrate');
  near(v.modelZ0, 49.97, 0.2, 'closed-form reference');
  assert.ok(Math.abs(v.z0 - v.modelZ0) / v.modelZ0 < 0.15, 'FD solver near closed form');
  assert.ok(v.lambdaGMm > 0 && v.lambdaGMm < v.lambda0Mm, 'guided wavelength shorter than free space');
  near(v.quarterMm, v.lambdaGMm / 4, 1e-12, 'quarter wavelength');
  assert.ok(v.fieldStats.peak > 0 && v.fieldStats.points > 1000, 'field stats');
  assert.ok(v.signalProfile.length >= 5 && v.groundProfile.length >= 5, 'current profiles');
  assert.ok(F.caption(v).includes('Microstrip') && F.caption(v).includes('Ω'));
});

test('CPWG field view solves coplanar grounds and gap widens impedance', () => {
  const a = F.computeView({ lineType: 'cpwg', widthMm: 0.5, hMm: 0.5, er: 4.4, gapMm: 0.1, gwMm: 1.2, f0GHz: 2.45, quality: 0.6 });
  const b = F.computeView({ lineType: 'cpwg', widthMm: 0.5, hMm: 0.5, er: 4.4, gapMm: 0.5, gwMm: 1.2, f0GHz: 2.45, quality: 0.6 });
  assert.equal(a.lineType, 'cpwg');
  assert.equal(a.geom.conductors.length, 4, 'signal + bottom ground + two coplanar grounds');
  assert.ok(a.z0 > 20 && a.z0 < 100, 'CPWG impedance in range');
  assert.ok(a.epsEff > 1 && a.epsEff < 4.4, 'CPWG epsEff in range');
  assert.ok(b.z0 > a.z0, 'wider gap raises CPWG impedance');
  assert.equal(F.normalizeType('GCPW'), 'cpwg');
  assert.equal(F.normalizeType('ms'), 'microstrip');
  assert.equal(F.normalizeType('stripline'), 'stripline');
  assert.equal(F.normalizeType('coated-microstrip'), 'covered-microstrip');
  assert.equal(F.normalizeType('slotline'), '');
});

test('covered microstrip field view adds the cover dielectric and lowers Z0', () => {
  const open = F.computeView({ lineType: 'microstrip', widthMm: 0.5, hMm: 0.5, er: 4.4, f0GHz: 2.45, quality: 0.6 });
  const cov = F.computeView({ lineType: 'covered-microstrip', widthMm: 0.5, hMm: 0.5, er: 4.4, coverMm: 0.05, coverEr: 3.4, f0GHz: 2.45, quality: 0.6 });
  assert.equal(cov.lineType, 'covered-microstrip');
  assert.ok(cov.geom.layers.some(l => l.kind === 'mask'), 'cover/mask layer present');
  assert.equal(cov.coverMm, 0.05);
  assert.equal(cov.coverEr, 3.4);
  near(cov.epsEff, 3.246, 0.02, 'cover raises effective permittivity');
  assert.ok(cov.epsEff > open.epsEff, 'covered epsEff above open microstrip');
  assert.ok(cov.z0 < open.z0, 'cover lowers impedance');
  const maskProbe = F.probeAt(cov, 0, 0.05);
  assert.equal(maskProbe.region, 'mask');
  assert.ok(Number.isFinite(maskProbe.e) && maskProbe.e > 0);
  const sub = F.probeAt(cov, 0, -0.25);
  assert.equal(sub.region, 'substrate');
  assert.match(F.caption(cov), /Covered microstrip/);
  assert.match(F.caption(cov), /cover 0\.050 mm/);
  assert.ok(!Number.isFinite(cov.modelZ0), 'open-line closed form not applied to covered line');
});

test('stripline field view solves a buried trace between two ground planes', () => {
  const st = F.computeView({ lineType: 'stripline', widthMm: 0.2, hMm: 0.4, er: 4.4, f0GHz: 2.45, quality: 0.6 });
  assert.equal(st.lineType, 'stripline');
  assert.equal(st.geom.conductors.length, 3, 'signal + two ground planes');
  assert.equal(st.groundPlanes.length, 2, 'two return planes');
  near(st.epsEff, 4.4, 0.02, 'all-dielectric effective permittivity');
  assert.ok(st.z0 > 25 && st.z0 < 70, 'stripline impedance in range');
  const top = F.probeAt(st, 0, 0.05);
  assert.equal(top.region, 'substrate');
  assert.ok(Number.isFinite(top.e) && top.e > 0);
  near(top.jzGroundTop + top.jzGroundBottom, top.jzGround, 1e-9, 'plane currents sum to total');
  near(top.jzGround, 1, 1e-9, 'total return current normalized to 1 at centre');
  const gnd = F.probeAt(st, 0, st.hMm / 2 + 0.005);
  assert.equal(gnd.region, 'ground copper');
  assert.match(F.probeText(top), /gnd top 0\.50× \/ bot 0\.50×/);
  assert.match(F.caption(st), /Stripline · Z₀/);
  assert.match(F.caption(st), /split top 50% \/ bottom 50%/);

  const asym = F.computeView({ lineType: 'stripline', widthMm: 0.2, hMm: 0.3, hAboveMm: 0.2, hBelowMm: 0.1, er: 4.4, f0GHz: 2.45, quality: 0.6 });
  assert.ok(asym.groundPlanes[1].weight > asym.groundPlanes[0].weight, 'closer plane carries more return current');
  assert.throws(() => F.computeView({ lineType: 'stripline', widthMm: 0.2, hMm: 0, er: 4.4, f0GHz: 2.45 }), /Substrate height/);
  assert.throws(() => F.computeView({ lineType: 'covered-microstrip', widthMm: 0.5, hMm: 0.5, er: 4.4, f0GHz: 2.45, coverEr: 0.5 }), /Cover permittivity/);
});

test('canvas renderer labels covered and stripline cross-sections', () => {
  const cov = F.computeView({ lineType: 'covered-microstrip', widthMm: 0.5, hMm: 0.5, er: 4.4, coverMm: 0.05, coverEr: 3.4, f0GHz: 2.45, quality: 0.5 });
  const c1 = stubCanvas();
  V.draw(c1.canvas, cov, { width: 340, height: 258 });
  const t1 = c1.calls.filter(c => c[0] === 'fillText').map(c => c[1]).join(' | ');
  assert.match(t1, /Covered microstrip field/);
  assert.match(t1, /mask εr=3\.40/);
  const st = F.computeView({ lineType: 'stripline', widthMm: 0.2, hMm: 0.4, er: 4.4, f0GHz: 2.45, quality: 0.5 });
  const c2 = stubCanvas();
  V.draw(c2.canvas, st, { width: 340, height: 258 });
  const t2 = c2.calls.filter(c => c[0] === 'fillText').map(c => c[1]).join(' | ');
  assert.match(t2, /Stripline field/);
  assert.match(t2, /ground top −z/);
  assert.match(t2, /ground bot −z/);
  assert.match(t2, /H=0\.400 mm/);
  const lay2 = V.layout(st, { width: 340, height: 258 });
  assert.ok(lay2.face.h > 40 && lay2.panel.h >= 76, 'taller current panel for two return planes');
  const p = V.hit(st, { width: 340, height: 258 }, lay2.face.x + lay2.face.w / 2, lay2.face.y + lay2.face.h / 2);
  assert.ok(p.inFace && Number.isFinite(p.e), 'stripline probe inside face');
});

test('log field scaling and colour palette are monotonic and bounded', () => {
  assert.equal(F.displayLevel(0, 2, 9), 0);
  assert.equal(F.displayLevel(2, 2, 9), 1);
  assert.ok(F.displayLevel(-1, 2, 9) === 0, 'negative clamps to zero');
  let prev = -1;
  for (let i = 0; i <= 20; i++) {
    const t = F.displayLevel(i / 20 * 2, 2, 9);
    assert.ok(t >= prev && t <= 1, 'monotonic 0..1');
    prev = t;
  }
  assert.ok(F.displayLevel(0.25, 1, 9) > 0.25, 'log gain lifts weak fields');
  const c0 = F.fieldColor(0), c1 = F.fieldColor(1), cm = F.fieldColor(0.5);
  assert.match(c0, /^rgb\(\d+,\d+,\d+\)$/);
  assert.notEqual(c0, c1);
  assert.notEqual(cm, c0);
});

test('surface-current profiles show strip edge crowding and ground return spread', () => {
  const sig = F.signalCurrentProfile(2, 9);
  assert.equal(sig.length, 9);
  assert.ok(sig[4].xMm === 0, 'centre sample');
  near(sig[4].density, 1, 1e-9, 'centre normalized to 1');
  assert.ok(sig[0].density > sig[3].density, 'edges carry more current than near-centre');
  near(sig[0].density, sig[8].density, 1e-9, 'symmetric edges');
  near(sig[2].density, sig[6].density, 1e-9, 'symmetric samples');

  const g = F.groundCurrentProfile(1, 1, 17, 8);
  near(g[8].density, 1, 1e-9, 'ground centre max');
  near(g[2].density, g[14].density, 1e-9, 'ground symmetric');
  assert.ok(g[0].density < g[4].density && g[4].density < g[8].density, 'decays away from strip');
  assert.ok(F.groundCurrentDensity(1, 1, 2) > F.groundCurrentDensity(1, 1, 1), 'higher substrate spreads ground current');
});

test('rejects bad field-view inputs', () => {
  const base = { lineType: 'microstrip', widthMm: 1, hMm: 1, er: 4.4, f0GHz: 2.45 };
  assert.throws(() => F.computeView({ ...base, lineType: 'slotline' }), /Line type/);
  assert.throws(() => F.computeView({ ...base, widthMm: 0 }), /Trace width/);
  assert.throws(() => F.computeView({ ...base, hMm: -1 }), /Substrate height/);
  assert.throws(() => F.computeView({ ...base, er: 0.5 }), /Relative permittivity/);
  assert.throws(() => F.computeView({ ...base, f0GHz: 0 }), /Frequency/);
  assert.throws(() => F.computeView({ ...base, lineType: 'cpwg', gapMm: 0 }), /CPWG gap/);
  assert.throws(() => F.signalCurrentProfile(0), /Trace width/);
});

test('canvas renderer lays out the slab and draws title, field and current arrows', () => {
  const v = F.computeView({ lineType: 'microstrip', widthMm: 2.95, hMm: 1.53, er: 4.4, f0GHz: 2.45, quality: 0.6 });
  const lay = V.layout(v, { width: 340, height: 258 });
  assert.ok(lay.face.w > 40 && lay.face.h > 40, 'face area');
  assert.ok(lay.panel.y >= lay.face.y + lay.face.h, 'current panel below face');
  assert.ok(lay.panel.y + lay.panel.h <= lay.H, 'panel fits inside canvas');
  assert.ok(lay.face.x + lay.face.w + lay.ex <= lay.W, 'extrusion fits');
  const stub = stubCanvas();
  const out = V.draw(stub.canvas, v, { height: 258 });
  assert.deepEqual(out, { width: 340, height: 258 });
  const texts = stub.calls.filter(c => c[0] === 'fillText').map(c => c[1]).join(' | ');
  assert.match(texts, /Microstrip field/);
  assert.match(texts, /signal \+z/);
  assert.match(texts, /ground −z/);
  assert.ok(stub.calls.some(c => c[0] === 'fillRect'), 'heatmap/slab painted');
  assert.ok(stub.calls.some(c => c[0] === 'lineTo'), 'arrows drawn');
});

test('probeAt interpolates |E|, identifies the region and current density', () => {
  const v = F.computeView({ lineType: 'microstrip', widthMm: 2.95, hMm: 1.53, er: 4.4, f0GHz: 2.45, quality: 0.5 });
  const centre = F.probeAt(v, 0, 0.05);
  assert.ok(centre.inside && Number.isFinite(centre.e) && centre.e > 0, 'positive field above the strip');
  assert.equal(centre.region, 'air');
  assert.ok(centre.eLevel > 0 && centre.eLevel <= 1, 'display level 0..1');
  near(centre.jzSignal, 1, 1e-9, 'centre strip current normalized to 1');
  assert.ok(centre.jzGround > 0, 'ground return under the strip');

  const edge = F.probeAt(v, v.widthMm / 2 * 0.98, 0.02);
  assert.ok(edge.jzSignal > 2, 'strip edge current rises');

  const sub = F.probeAt(v, 0, -v.hMm / 2);
  assert.equal(sub.region, 'substrate');
  assert.ok(Number.isFinite(sub.e) && sub.e > 0 && sub.e < v.fieldStats.peak, 'field inside the dielectric below peak');

  const cu = F.probeAt(v, 0, v.thicknessMm / 2);
  assert.equal(cu.region, 'signal copper');
  const gnd = F.probeAt(v, 0, -v.hMm - 0.01);
  assert.equal(gnd.region, 'ground copper');

  const away = F.probeAt(v, v.widthMm, 0.3);
  assert.ok(Number.isFinite(away.e) && away.e < centre.e, 'field falls off laterally');
  assert.equal(away.jzSignal, null, 'no strip current outside the trace');

  const text = F.probeText(centre);
  assert.match(text, /x \+0\.000 · y \+0\.050 mm · air/);
  assert.match(text, /\|E\| [\d.]+e?[-+]?\d* V\/mm \(shading \d+%\)/);
  assert.match(text, /Jz sig 1\.00×/);
  assert.match(F.probeText(F.probeAt(v, 0, 1e3)), /outside view/);
  assert.throws(() => F.probeAt(null, 0, 0), /Field view/);
});

test('field view hit-testing maps pixels to millimetres and draws the probe marker', () => {
  const v = F.computeView({ lineType: 'cpwg', widthMm: 0.5, hMm: 0.5, er: 4.4, gapMm: 0.2, gwMm: 1.2, f0GHz: 2.45, quality: 0.5 });
  const o = { width: 340, height: 258 };
  const lay = V.layout(v, o);
  const centrePix = { x: lay.face.x + lay.face.w / 2, y: lay.face.y + lay.face.h / 2 };
  const p = V.hit(v, o, centrePix.x, centrePix.y);
  assert.ok(p.inFace, 'center of face is inside');
  near(p.xMm, (v.geomBounds.x0 + v.geomBounds.x1) / 2, 1e-6, 'x mapping');
  const back = V.project(v, o, p.xMm, p.yMm);
  near(back.x, centrePix.x, 1e-6, 'x round trip');
  near(back.y, centrePix.y, 1e-6, 'y round trip');
  const edge = V.hit(v, o, lay.face.x - 5, lay.face.y - 5);
  assert.equal(edge.inFace, false, 'outside the face is flagged');

  const stub = stubCanvas();
  V.draw(stub.canvas, v, { height: 258, probe: { xMm: 0, yMm: 0.1 } });
  assert.ok(stub.calls.some(c => c[0] === 'arc'), 'probe ring drawn');
  const before = stub.calls.length;
  V.draw(stub.canvas, v, { height: 258 });
  assert.ok(!stub.calls.slice(before).some(c => c[0] === 'arc'), 'no marker without a probe');
});

test('drawExport renders the field view with a caption footer onto a standalone canvas', () => {
  const v = F.computeView({ lineType: 'microstrip', widthMm: 2.95, hMm: 1.53, er: 4.4, f0GHz: 2.45, quality: 0.4 });
  const made = [];
  const prevDoc = global.document;
  global.document = { createElement: () => { const s = stubCanvas(); made.push(s); return s.canvas; } };
  try {
    const out = stubCanvas();
    const res = V.drawExport(out.canvas, v, { width: 760, height: 440, probe: { xMm: 0, yMm: 0.2 } }, ['Microstrip Z0 50 ohm', 'probe line']);
    assert.ok(res && res.height > 440, 'footer adds height');
    assert.equal(out.canvas.width, 760);
    assert.equal(made.length, 1, 'scratch canvas rendered');
    assert.ok(out.calls.some(c => c[0] === 'drawImage'), 'field view copied in');
    const texts = out.calls.filter(c => c[0] === 'fillText').map(c => c[1]);
    assert.ok(texts.includes('Microstrip Z0 50 ohm') && texts.includes('probe line'), 'footer text drawn');
    const plain = V.drawExport(out.canvas, v, { width: 400, height: 260 }, []);
    assert.equal(plain.height, 260, 'no footer height without lines');
  } finally {
    if (prevDoc === undefined) delete global.document; else global.document = prevDoc;
  }
});

test('history label, load order and studio wiring are present', () => {
  assert.match(H.KINDS.field, /field/i);
  const html = read('index.html');
  const viz = html.indexOf('<script src="sim-viz-fields.js');
  const field = html.indexOf('<script src="rf-calc-field.js');
  const view = html.indexOf('<script src="rf-calc-fieldview.js');
  const app = html.indexOf('<script src="app-sim-studio.js');
  assert.ok(viz > 0 && field > viz && view > field && app > view, 'field modules load after solver and before studio');
  const studio = read('app-sim-studio.js');
  for (const id of ['stCalcField', 'stCalcFieldType', 'stCalcFieldGap', 'stCalcFieldGw', 'stCalcFieldOut']) {
    assert.ok(studio.includes(`id="${id}"`), `control ${id} present`);
  }
  assert.match(studio, /<option value="covered-microstrip">Covered microstrip<\/option>/);
  assert.match(studio, /<option value="stripline">Stripline<\/option>/);
  assert.match(studio, /Stripline field view needs an inner layer/);
  assert.match(studio, /function stCalcField\(\)/);
  assert.match(studio, /field: \(\) => stCalcField\(\)/);
  assert.match(studio, /RfCalcField\.computeView/);
  assert.match(studio, /RfCalcFieldView\.draw/);
  assert.match(studio, /\$\('stCalcField'\)\.addEventListener\('click', stCalcField\)/);
  const css = read('assets/sim-studio.css');
  assert.ok(css.includes('.st-field-canvas') && css.includes('.st-field-cap'));
  assert.match(studio, /stWireFieldProbe/);
  assert.match(studio, /stCalcFieldPng/);
  assert.ok(css.includes('.st-field-probe'), 'probe readout styled');
});
