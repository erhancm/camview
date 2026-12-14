'use strict';
const test = require('node:test');
const assert = require('node:assert');
const T = require('../www/trace-sim-cross.js');
const SU = require('../www/board3d-stackup.js');

// Hammerstad-Jensen (1980) microstrip with the thickness correction, used as
// an independent reference for the 2D solve.
function hammerstad(w, h, t, er) {
  const u = w / h;
  const a = 1 + Math.log((u ** 4 + (u / 52) ** 2) / (u ** 4 + 0.432)) / 49 + Math.log(1 + (u / 18.1) ** 3) / 18.7;
  const b = 0.564 * ((er - 0.9) / (er + 3)) ** 0.053;
  const ee = (er + 1) / 2 + (er - 1) / 2 * (1 + 10 / u) ** (-a * b);
  const we = u + (t / h) / Math.PI * Math.log(1 + 4 * Math.E / ((t / h) * Math.cosh(Math.sqrt(6.517 * u)) ** 2));
  return 120 * Math.PI / (Math.sqrt(ee) * (we + 1.393 + 0.667 * Math.log(we + 1.444)));
}

test('the 2D solve follows the microstrip formula within 2 %', () => {
  for (const [w, h, t, er] of [[0.313, 0.18034, 0.035, 4.4], [0.2, 0.2, 0.035, 4.3]]) {
    const z = T.microstrip({ w, h, t, er });
    const ref = hammerstad(w, h, t, er);
    assert.ok(Math.abs(z.Z0 - ref) / ref < 0.02, `${w}/${h}: ${z.Z0.toFixed(2)} vs ${ref.toFixed(2)}`);
    assert.ok(z.epsEff > 1 && z.epsEff < er, 'eps_eff inside the dielectrics');
    assert.ok(z.delayPsMm > 4 && z.delayPsMm < 9, 'delay ps/mm');
  }
});

test('the fab check points reproduce within 6 %', () => {
  for (const fab of Object.keys(SU.FABS)) {
    for (const s of SU.presets(fab)) {
      if (!s.check) continue;
      for (const c of s.check.single) {
        const z = T.microstrip({
          w: c.width,
          h: s.check.height ?? s.layers[1].t,
          t: s.layers[0].t,
          er: s.layers[1].er,
          mask: s.check.mask && s.mask ? { t: s.mask.t, er: s.mask.er } : undefined,
        });
        assert.ok(Math.abs(z.Z0 - c.z) / c.z < 0.06, `${s.id} ${c.z} ohm: got ${z.Z0.toFixed(1)}`);
      }
    }
  }
});
