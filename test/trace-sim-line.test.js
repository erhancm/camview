'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../www/trace-sim-line.js');
const T = require('../www/trace-sim-cross.js');

const cross = T.microstrip({ w: 0.296, h: 0.18034, t: 0.035, er: 4.4, mask: { t: 0.0152, er: 3.8 } });
const seg = len => ({ lengthMm: len, widthMm: 0.296, tMm: 0.035, cross, er: 4.4, tand: 0.02, f0: 1e9 });

test('a 10 cm line is near 50 ohm, reciprocal and passive', () => {
  const freqs = [1e6, 1e8, 1e9, 3e9];
  const sw = L.sweep([seg(100)], freqs, { portZ: 50 });
  for (let i = 0; i < freqs.length; i++) {
    const s21 = Math.hypot(sw.s21r[i], sw.s21i[i]);
    assert.ok(s21 <= 1 + 1e-9, 'passive at ' + freqs[i]);
    assert.ok(Math.abs(s21 - Math.hypot(sw.s12r[i], sw.s12i[i])) < 1e-9, 'reciprocal S21=S12');
    assert.ok(Math.abs(sw.s11r[i] - sw.s22r[i]) < 1e-9 && Math.abs(sw.s11i[i] - sw.s22i[i]) < 1e-9, 'symmetric S11=S22');
  }
  assert.ok(Math.hypot(sw.s21r[0], sw.s21i[0]) > 0.99, 'almost lossless at 1 MHz');
  const il3 = -L.db(sw.s21r[3], sw.s21i[3]);
  assert.ok(il3 > 0.4 && il3 < 4, 'insertion loss at 3 GHz: ' + il3);
});

test('conductor loss follows the skin effect and Hammerstad roughness', () => {
  const f1 = L.conductorR(0.2, 0.035, 1e9, { roughUm: 0 });
  const f2 = L.conductorR(0.2, 0.035, 4e9, { roughUm: 0 });
  assert.ok(Math.abs(f2.rskin / f1.rskin - 2) < 0.05, 'skin resistance ~ sqrt(f)');
  const rough = L.conductorR(0.2, 0.035, 1e9, { roughUm: 1.5 });
  assert.ok(rough.rskin > f1.rskin * 1.05, 'roughness increases resistance');
  const dc = L.conductorR(0.2, 0.035, 0, {});
  assert.ok(dc.r > 0 && dc.rskin === 0);
});

test('wideband Debye fits er and tan delta at the anchor frequency', () => {
  const at = L.makeDielectric(4.4, 0.02, 1e9);
  const f0 = at(1e9);
  assert.ok(Math.abs(f0.er - 4.4) < 1e-6);
  assert.ok(Math.abs(f0.tand - 0.02) < 1e-6);
  const hi = at(3e9), lo = at(1e8);
  assert.ok(hi.er < 4.4 && hi.er > 3.5, 'er falls slowly with frequency');
  assert.ok(lo.er > 4.4 && lo.er < 5.0, 'er rises slowly below anchor');
  assert.ok(hi.tand > 0.015 && hi.tand < 0.03, 'tand stays near the anchor');
});

test('cascading two segments equals one segment', () => {
  const a = L.solveAt([seg(100)], 1e9, { portZ: 50 });
  const b = L.solveAt([seg(40), seg(60)], 1e9, { portZ: 50 });
  assert.ok(Math.hypot(a.s21[0] - b.s21[0], a.s21[1] - b.s21[1]) < 1e-7, 'S21 cascade');
  assert.ok(Math.hypot(a.s11[0] - b.s11[0], a.s11[1] - b.s11[1]) < 1e-7, 'S11 cascade');
});

test('group delay and loss split are physically consistent', () => {
  const f = [];
  for (let i = 0; i < 120; i++) f.push(1e6 * Math.pow(3000, i / 119));
  const sw = L.sweep([seg(100)], f, { portZ: 50 });
  const i1 = f.findIndex(x => x >= 1e9);
  assert.ok(Math.abs(sw.gdPs[i1] - 100 * (1e12 / cross.v) / 1e3) / (100 * cross.delayPsMm) < 0.08, 'group delay ~ delay ps/mm');
  const iMax = f.length - 1;
  assert.ok(sw.lossCuDb[iMax] > sw.lossCuDb[0] && sw.lossDiDb[iMax] > sw.lossDiDb[0]);
  const il = -L.db(sw.s21r[iMax], sw.s21i[iMax]);
  assert.ok(Math.abs(il - (sw.lossCuDb[iMax] + sw.lossDiDb[iMax])) < 0.25 * Math.max(il, 0.2), 'dB loss adds up');
  const rough = L.sweep([Object.assign({}, seg(100), { roughUm: 2 })], [1e9, 3e9], { portZ: 50 });
  const smooth = L.sweep([seg(100)], [1e9, 3e9], { portZ: 50 });
  assert.ok(rough.lossCuDb[1] > smooth.lossCuDb[1] * 1.2, 'roughness raises conductor loss');
});

test('TDR shows the line impedance and returns distance in mm', () => {
  const td = L.tdr([seg(150)], { portZ: 50, fmax: 10e9, points: 256, nfft: 1024, epsEff: cross.epsEff });
  let sum = 0, n = 0;
  for (let i = 0; i < td.z.length; i++) {
    if (td.distanceMm[i] >= 15 && td.distanceMm[i] <= 100) { sum += td.z[i]; n++; }
  }
  const avg = sum / n;
  assert.ok(Math.abs(avg - 50) < 4, 'TDR plateau near 50 Ω: ' + avg.toFixed(1));
  assert.ok(td.distanceMm[td.distanceMm.length - 1] > 100, 'TDR covers the line length');
});
