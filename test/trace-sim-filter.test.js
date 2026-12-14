'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../www/trace-sim-filter.js');

const F0 = 2.4e9, BW = 0.05 * F0, TAU = 1e-9;
const FREQ = Array.from({ length: 301 }, (_, i) => 1e9 + i * 10e6); // 1.0 .. 4.0 GHz

// Synthetic bandpass: 0.5 dB insertion loss, 5 % 3 dB bandwidth at 2.4 GHz,
// 20 dB return loss at the centre, constant 1 ns group delay (phase wraps).
function synthResponse(freq) {
  const s11 = [], s21 = [];
  for (const f of freq) {
    const x = (f - F0) / (BW / 2);
    const shapeDb = -0.5 - 10 * Math.log10(1 + Math.pow(x, 10));
    const mag21 = Math.pow(10, shapeDb / 20);
    const mag11 = Math.min(1, 0.1 + 0.03 * Math.min(1, Math.abs(x))
      + 0.9 * Math.min(1, Math.max(0, Math.abs(x) - 1) / 2));
    const ph = -2 * Math.PI * f * TAU;
    s21.push({ re: mag21 * Math.cos(ph), im: mag21 * Math.sin(ph) });
    s11.push({ re: mag11, im: 0 });
  }
  return { s11, s21 };
}

const magAng = c => [Math.hypot(c.re, c.im), Math.atan2(c.im, c.re) * 180 / Math.PI];

function makeS2p(freq, resp, { unit = 'GHz', fmt = 'MA', z0 = 50 } = {}) {
  const scale = { Hz: 1, MHz: 1e6, GHz: 1e9 }[unit];
  const rows = ['! synthetic 2-port', `# ${unit} S ${fmt} R ${z0}`];
  for (let i = 0; i < freq.length; i++) {
    const vals = [freq[i] / scale];
    for (const c of [resp.s11[i], resp.s21[i], resp.s21[i], resp.s11[i]]) {
      if (fmt === 'MA') vals.push(...magAng(c));
      else vals.push(c.re, c.im);
    }
    rows.push(vals.map(v => v.toPrecision(12)).join(' '));
  }
  return rows.join('\n') + '\n';
}

test('parseTouchstone reads a .s2p with GHz / S / MA', () => {
  const resp = synthResponse(FREQ);
  const p = F.parseTouchstone(makeS2p(FREQ, resp));
  assert.strictEqual(p.freq.length, FREQ.length);
  assert.ok(Math.abs(p.freq[0] - 1e9) < 1e-3);
  assert.ok(Math.abs(p.freq[140] - 2.4e9) < 1e-3);
  assert.strictEqual(p.z0, 50);
  for (const i of [0, 140, 300]) {
    assert.ok(Math.abs(p.s21[i].re - resp.s21[i].re) < 1e-8);
    assert.ok(Math.abs(p.s21[i].im - resp.s21[i].im) < 1e-8);
    assert.ok(Math.abs(p.s11[i].re - resp.s11[i].re) < 1e-8);
    assert.ok(Math.abs(p.s11[i].im - resp.s11[i].im) < 1e-8);
  }
  // S21 order in the file is S11, S21, S12, S22; S12 is the third pair.
  assert.ok(Math.abs(p.s12[50].re - resp.s21[50].re) < 1e-8);
  assert.ok(Math.abs(p.s22[50].re - resp.s11[50].re) < 1e-8);
});

test('parseTouchstone reads a .s2p with Hz / S / RI and a custom impedance', () => {
  const text = [
    '! Hz RI',
    '# Hz S RI R 75',
    '1000000 0.8 -0.1 0.6 -0.2 0.6 -0.2 0.8 -0.1',
    '2000000 0.5 0.25 0.4 0.3 0.4 0.3 0.5 0.25',
  ].join('\n');
  const p = F.parseTouchstone(text);
  assert.deepStrictEqual(p.freq, [1e6, 2e6]);
  assert.strictEqual(p.z0, 75);
  assert.deepStrictEqual(p.s11[0], { re: 0.8, im: -0.1 });
  assert.deepStrictEqual(p.s21[1], { re: 0.4, im: 0.3 });
  assert.deepStrictEqual(p.s12[1], { re: 0.4, im: 0.3 });
  assert.deepStrictEqual(p.s22[0], { re: 0.8, im: -0.1 });
});

test('parseTouchstone reads a .s1p with MHz / S / DB', () => {
  const text = '# MHz S DB R 50\n100 -3 0\n200 -6 90\n';
  const p = F.parseTouchstone(text);
  assert.deepStrictEqual(p.freq, [1e8, 2e8]);
  assert.strictEqual(p.s11.length, 2);
  assert.ok(Math.abs(Math.hypot(p.s11[0].re, p.s11[0].im) - Math.pow(10, -3 / 20)) < 1e-9);
  assert.ok(Math.abs(p.s11[1].im - Math.pow(10, -6 / 20)) < 1e-9);
  assert.ok(Math.abs(p.s11[1].re) < 1e-12);
  assert.strictEqual(p.s21, null);
  assert.strictEqual(p.s12, null);
  assert.strictEqual(p.s22, null);
});

test('parseTouchstone rejects empty, malformed and truncated input', () => {
  assert.throws(() => F.parseTouchstone(''), /no data/i);
  assert.throws(() => F.parseTouchstone('! only a comment\n'), /no data/i);
  assert.throws(() => F.parseTouchstone('# GHz S MA R 50\n2.4 0.5\n'), /port count|whole number|row/i);
  assert.throws(() => F.parseTouchstone('# GHz S MA R 50\n2.4 0.5 0 abc 0 0 0 0 0\n'), /non-numeric/i);
  assert.throws(() => F.parseTouchstone('# GHz S MA R\n2.4 0.5 0 0 0 0 0 0 0\n'), /R needs a value/i);
  assert.throws(() => F.parseTouchstone('# GHz S XX R 50\n2.4 0.5 0 0 0 0 0 0 0\n'), /unknown token/i);
  assert.throws(() => F.parseTouchstone(123), /must be a string/i);
});

test('groupDelay unwraps phase and returns -dphi/domega', () => {
  const freq = Array.from({ length: 121 }, (_, i) => 1e9 + i * 25e6);
  const s21 = freq.map(f => ({ re: Math.cos(-2 * Math.PI * f * TAU), im: Math.sin(-2 * Math.PI * f * TAU) }));
  const gd = F.groupDelay(freq, s21);
  assert.strictEqual(gd.length, freq.length);
  for (const d of gd) assert.ok(Math.abs(d - TAU) < 1e-12, 'delay ' + d);
});

test('groupDelay handles NaN ends and missing points without poisoning the rest', () => {
  const freq = Array.from({ length: 40 }, (_, i) => 1e9 + i * 50e6);
  const s21 = freq.map(f => ({ re: Math.cos(-2 * Math.PI * f * TAU), im: Math.sin(-2 * Math.PI * f * TAU) }));
  s21[0] = null;
  s21[1] = { re: NaN, im: 0 };
  s21[38] = { re: 0, im: NaN };
  s21[39] = null;
  const gd = F.groupDelay(freq, s21);
  assert.ok(Number.isNaN(gd[0]) && Number.isNaN(gd[1]));
  assert.ok(Number.isNaN(gd[38]) && Number.isNaN(gd[39]));
  for (let i = 2; i < 38; i++) assert.ok(Math.abs(gd[i] - TAU) < 1e-12, 'index ' + i);
  assert.throws(() => F.groupDelay([1, 2], [{ re: 1, im: 0 }]), /differ in length/);
});

test('filterMetrics extracts centre, 3 dB bandwidth, losses and delay', () => {
  const resp = synthResponse(FREQ);
  const m = F.filterMetrics(FREQ, resp.s11, resp.s21);
  assert.ok(Math.abs(m.f0Hz - F0) < 1e6, 'f0 ' + m.f0Hz);
  assert.ok(Math.abs(m.peakS21Db - (-0.5)) < 1e-6, 'peak ' + m.peakS21Db);
  assert.ok(Math.abs(m.ilDb - m.peakS21Db) < 1e-12);
  assert.ok(Math.abs(m.fLowHz - 2.34e9) < 2e6, 'fLow ' + m.fLowHz);
  assert.ok(Math.abs(m.fHighHz - 2.46e9) < 2e6, 'fHigh ' + m.fHighHz);
  assert.ok(Math.abs(m.bw3dBHz - BW) < 4e6, 'bw ' + m.bw3dBHz);
  assert.ok(Math.abs(m.rlDb - 20) < 0.01, 'rl ' + m.rlDb);
  // |S11| grows toward the band edges (0.13 at the exact -3 dB edge), so the
  // worst in-band return loss is lower than the 20 dB at the centre.
  assert.ok(m.rlDbWorst < m.rlDb - 1 && m.rlDbWorst > 17.5, 'worst rl ' + m.rlDbWorst);
  assert.ok(Math.abs(m.groupDelayS - TAU) < 1e-12, 'group delay ' + m.groupDelayS);
  assert.strictEqual(m.passband.fLow, m.fLowHz);
  assert.strictEqual(m.passband.fHigh, m.fHighHz);
});

test('filterMetrics prefers the peak inside opts.band', () => {
  // Two equal-ish peaks; the band picks the second one.
  const freq = Array.from({ length: 41 }, (_, i) => 1e9 + i * 25e6);
  const s21 = freq.map(f => {
    const a = Math.exp(-Math.pow((f - 1.5e9) / 0.08e9, 2)) * 0.8;
    const b = Math.exp(-Math.pow((f - 2.0e9) / 0.05e9, 2)) * 0.7;
    return { re: Math.max(a, b), im: 0 };
  });
  const s11 = freq.map(() => ({ re: 0.1, im: 0 }));
  const full = F.filterMetrics(freq, s11, s21);
  const band = F.filterMetrics(freq, s11, s21, { band: [1.85e9, 2.15e9] });
  assert.strictEqual(full.f0Hz, 1.5e9);
  assert.strictEqual(band.f0Hz, 2.0e9);
});

test('filterMetrics returns nulls when there is no usable peak', () => {
  const freq = [1e9, 2e9, 3e9];
  const bad = freq.map(() => ({ re: NaN, im: 0 }));
  const m = F.filterMetrics(freq, bad, bad);
  assert.strictEqual(m.f0Hz, null);
  assert.strictEqual(m.peakS21Db, null);
  assert.strictEqual(m.bw3dBHz, null);
  assert.strictEqual(m.ilDb, null);
  assert.strictEqual(m.rlDb, null);
  assert.strictEqual(m.rlDbWorst, null);
  assert.strictEqual(m.groupDelayS, null);
  assert.deepStrictEqual(m.passband, { fLow: null, fHigh: null });
  const empty = F.filterMetrics([], [], []);
  assert.strictEqual(empty.f0Hz, null);
  // A flat response with no -3 dB crossing gives a peak but no bandwidth.
  const flat = F.filterMetrics(freq, freq.map(() => ({ re: 0.1, im: 0 })), freq.map(() => ({ re: 0.9, im: 0 })));
  assert.strictEqual(flat.f0Hz, 1e9);
  assert.strictEqual(flat.fLowHz, null);
  assert.strictEqual(flat.fHighHz, null);
  assert.strictEqual(flat.bw3dBHz, null);
});

test('compareTouchstones is zero for identical files', () => {
  const resp = synthResponse(FREQ);
  const a = F.parseTouchstone(makeS2p(FREQ, resp));
  const b = F.parseTouchstone(makeS2p(FREQ, resp));
  const c = F.compareTouchstones(a, b);
  assert.ok(Math.abs(c.rmsDb) < 1e-9);
  assert.ok(Math.abs(c.maxDb) < 1e-9);
  assert.strictEqual(c.n, FREQ.length);
  const same = F.compareTouchstones(a, a);
  assert.strictEqual(same.rmsDb, 0);
  assert.strictEqual(same.maxDb, 0);
});

test('compareTouchstones measures a frequency shift and skips out-of-range points', () => {
  const simResp = synthResponse(FREQ);
  const sim = F.parseTouchstone(makeS2p(FREQ, simResp));
  const shift = 10e6;
  const measFreq = FREQ.map(f => f + shift);
  // Same filter response, centred `shift` higher in frequency.
  const meas = F.parseTouchstone(makeS2p(measFreq, synthResponse(FREQ)));
  const c = F.compareTouchstones(sim, meas);
  assert.strictEqual(c.n, FREQ.length - 1, 'the first sim point is below the measured sweep');
  assert.ok(c.maxDb > 0.5, 'max error ' + c.maxDb);
  assert.ok(c.rmsDb > 0 && c.rmsDb <= c.maxDb);
  assert.ok(c.atHz >= 1e9 && c.atHz <= 4e9);
  assert.ok(Math.abs(c.passbandShiftHz - shift) < 1e6, 'passband shift ' + c.passbandShiftHz);
});

test('compareTouchstones handles no overlap, missing S-params and missing freq', () => {
  const a = { freq: FREQ, s11: synthResponse(FREQ).s11, s21: synthResponse(FREQ).s21 };
  const low = { freq: [1e6, 2e6], s11: [{ re: 0.1, im: 0 }, { re: 0.1, im: 0 }], s21: [{ re: 0.9, im: 0 }, { re: 0.9, im: 0 }] };
  const none = F.compareTouchstones(a, low);
  assert.strictEqual(none.n, 0);
  assert.strictEqual(none.rmsDb, null);
  assert.strictEqual(none.maxDb, null);
  assert.strictEqual(none.atHz, null);

  assert.throws(() => F.compareTouchstones({ s11: [], s21: [] }, low), /sim\.freq/);
  assert.throws(() => F.compareTouchstones(a, { s11: [], s21: [] }), /meas\.freq/);
  assert.throws(() => F.compareTouchstones({ freq: FREQ }, low), /no common S-parameters/i);

  // s1p measured against a 2-port sim: only S11 is compared.
  const s1p = F.parseTouchstone('# GHz S MA R 50\n1 0.1 0\n4 0.1 0\n');
  const only11 = F.compareTouchstones(a, s1p);
  assert.ok(only11.n > 0);
  assert.ok(Number.isFinite(only11.rmsDb));
});
