'use strict';
// Plain-language descriptions of simulation charts (2D trace report, differential
// pair check, 3D full-wave). Used as aria-label on live canvases and as alt text
// in exported HTML reports. Pure data in, string out — no DOM access.
(function (root) {
  const num = v => Number.isFinite(+v) ? +v : NaN;
  const f = (v, d = 3) => Number.isFinite(+v) ? (+v).toFixed(d) : '–';
  const list = a => (a ? Array.from(a) : []);
  const span = arr => {
    const v = list(arr).map(Number).filter(Number.isFinite);
    return v.length ? [Math.min.apply(null, v), Math.max.apply(null, v)] : null;
  };
  const magDb = (re, im) => 20 * Math.log10(Math.max(1e-12, Math.hypot(re || 0, im || 0)));

  // ----- classic 2D transmission-line report (app-sim.js) -----
  function sweep2d(r, kind) {
    const sw = r && r.sweep;
    if (!sw || !list(sw.freq).length) return 'Chart unavailable: the 2D sweep returned no frequency points.';
    const freq = list(sw.freq), n = freq.length;
    const range = `${f(freq[0] / 1e9, 2)} to ${f(freq[n - 1] / 1e9, 2)} GHz`;
    const at = (fn, i) => f(fn(i), 2);
    if (kind === 'sparam') {
      const s21 = i => magDb(sw.s21r[i], sw.s21i[i]);
      const s11 = i => Math.max(-80, magDb(sw.s11r[i], sw.s11i[i]));
      const s11s = span(freq.map((_, i) => s11(i)));
      const worstRl = s11s ? Math.min(-s11s[0], -s11s[1]) : 0;
      return `S-parameter chart from ${range}: S21 runs from ${at(s21, 0)} to ${at(s21, n - 1)} dB, ` +
        `S11 from ${at(s11, 0)} to ${at(s11, n - 1)} dB, worst return loss ${f(worstRl, 1)} dB.`;
    }
    if (kind === 'smith') {
      const re = list(sw.s11r), im = list(sw.s11i);
      const m0 = Math.hypot(re[0] || 0, im[0] || 0), m1 = Math.hypot(re[n - 1] || 0, im[n - 1] || 0);
      return `Smith chart of S11 over ${n} points from ${range}, normalized to ${f(r.portZ, 0)} ohm; the trace runs from magnitude ${f(m0, 2)} to ${f(m1, 2)}.`;
    }
    if (kind === 'loss') {
      const cu = span(sw.lossCuDb), di = span(sw.lossDiDb);
      const a = r.lossAt1GHz, b = r.lossAtFmax;
      if (a && b) {
        return `Loss breakdown from ${range}: at 1 GHz conductor ${f(a.cuDb, 2)} dB and dielectric ${f(a.diDb, 2)} dB; ` +
          `at ${f(r.fmax / 1e9, 2)} GHz conductor ${f(b.cuDb, 2)} dB and dielectric ${f(b.diDb, 2)} dB.`;
      }
      return `Loss breakdown from ${range}: conductor loss ${cu ? `${f(cu[0], 2)} to ${f(cu[1], 2)}` : '–'} dB, dielectric ${di ? `${f(di[0], 2)} to ${f(di[1], 2)}` : '–'} dB.`;
    }
    if (kind === 'tdr') {
      const t = r.tdr || {}, z = span(t.z), dist = span(t.distanceMm);
      if (!z) return 'TDR impedance chart unavailable: no impedance profile was reconstructed.';
      return `TDR impedance profile over ${dist ? `${f(dist[0], 1)} to ${f(dist[1], 1)} mm` : 'the routed length'}, ` +
        `spanning ${f(z[0], 1)} to ${f(z[1], 1)} ohm against a ${f(r.portZ, 0)} ohm port; the dashed line marks the port impedance.`;
    }
    if (kind === 'gd') {
      const g = span(sw.gdPs);
      if (!g) return 'Group delay chart unavailable: no delay values in the sweep.';
      return `Group delay chart from ${range}: delay starts at ${at(i => sw.gdPs[i], 0)} ps and ends at ${at(i => sw.gdPs[i], n - 1)} ps, ranging ${f(g[0], 1)} to ${f(g[1], 1)} ps.`;
    }
    if (kind === 'xtalk') {
      const c = r.coupling || {}, nx = list(c.nextDb), fx = list(c.fextDb);
      if (!nx.length && !fx.length) return 'Crosstalk chart unavailable: the coupled solve returned no NEXT/FEXT data.';
      const nxS = span(nx), fxS = span(fx);
      return `Crosstalk chart for the pair at ${f(c.gapMm, 2)} mm gap: NEXT ` +
        `${nxS ? `${f(nxS[0], 1)} to ${f(nxS[1], 1)} dB` : 'not available'}, FEXT ${fxS ? `${f(fxS[0], 1)} to ${f(fxS[1], 1)} dB` : 'not available'}.`;
    }
    return `Chart from ${range}.`;
  }

  function path2d(r) {
    const segs = (r && Array.isArray(r.segments)) ? r.segments : [];
    if (!segs.length) return 'Routed path sketch unavailable: no path geometry was found.';
    const layers = [...new Set(segs.map(s => 'L' + s.layer))];
    return `Routed path sketch with ${segs.length} segment${segs.length === 1 ? '' : 's'} on ${layers.join(', ')} ` +
      `overlaid, total copper length ${f(r.lengthMm, 2)} mm; each colour matches a numbered row in the path table.`;
  }

  // ----- differential pair check (app-sim-diff.js) -----
  function diff(r, key) {
    if (!r) return 'Chart unavailable: no check result.';
    if (key === 'path') {
      const a = (r.paths && r.paths.a) || [], b = (r.paths && r.paths.b) || [];
      if (!a.length && !b.length) return 'Routed pair sketch unavailable: no path geometry was found.';
      return `Routed pair sketch of ${r.netA} and ${r.netB} on all copper layers: A is ${f(r.lengthA, 2)} mm long, ` +
        `B is ${f(r.lengthB, 2)} mm long, length mismatch ${r.lengthMismatchMm >= 0 ? '+' : ''}${f(r.lengthMismatchMm, 3)} mm; ` +
        'dots mark coupled samples, green inside the gap tolerance and amber outside.';
    }
    if (key === 'gap') {
      const nom = r.gap && num(r.gap.nominalMm), p5 = r.gap && num(r.gap.p5Mm), p95 = r.gap && num(r.gap.p95Mm);
      const tol = num(r.gapTolerancePct) || 0;
      const prof = (r.profile || []).filter(q => q.coupled && q.gapMm != null);
      if (!prof.length) return `Edge gap chart for ${r.netA} unavailable: no parallel coupled samples were found.`;
      const gaps = prof.map(q => +q.gapMm).filter(Number.isFinite);
      const out = Number.isFinite(nom) && tol > 0 ? gaps.filter(g => Math.abs(g - nom) / nom * 100 > tol).length : 0;
      return `Edge gap along ${r.netA} over ${prof.length} coupled samples: median ${f(nom, 3)} mm, ` +
        `p5 to p95 ${f(p5, 3)} to ${f(p95, 3)} mm, measured spread ${f(Math.min.apply(null, gaps), 3)} to ${f(Math.max.apply(null, gaps), 3)} mm, ` +
        `${out} sample${out === 1 ? '' : 's'} outside the ±${f(tol, 0)}% tolerance band.`;
    }
    return 'Chart unavailable.';
  }

  // ----- 3D full-wave report (app-sim-3d.js) -----
  function sComplex(r) {
    const s = r && r.s;
    if (!s || !s.re || !list(s.fGHz).length) return null;
    const freq = list(s.fGHz), n = freq.length;
    const pick = (i, j) => {
      const re = s.re[i] && s.re[i][j], im = s.im && s.im[i] && s.im[i][j];
      if (!re) return null;
      return Array.from({ length: n }, (_, m) => ({ re: +re[m] || 0, im: im ? +im[m] || 0 : 0 }));
    };
    const ports = list(r.portIds).length;
    return { freq, s11: pick(0, 0), s21: ports >= 2 ? pick(1, 0) : null };
  }

  function fullwave(r, kind, opts) {
    const o = opts || {};
    const names = list(o.names);
    if (kind === '3d-sparam') {
      const c = sComplex(r);
      if (!c) return 'S-parameter chart unavailable: the 3D full-wave solve returned no S-parameter data.';
      const n = c.freq.length, spanTxt = `${f(c.freq[0], 2)} to ${f(c.freq[n - 1], 2)} GHz`;
      const bits = [];
      if (c.s21) {
        const v = c.s21.map(s => magDb(s.re, s.im));
        bits.push(`S21 from ${f(v[0], 2)} to ${f(v[n - 1], 2)} dB`);
      }
      if (c.s11) {
        const v = c.s11.map(s => Math.max(-80, magDb(s.re, s.im)));
        const worstRl = -Math.max.apply(null, v);
        bits.push(`S11 from ${f(v[0], 2)} to ${f(v[n - 1], 2)} dB, worst return loss ${f(worstRl, 1)} dB`);
      }
      let text = `Full-wave S-parameter chart from ${spanTxt}: ${bits.join('; ') || 'no port data'}.`;
      if (names.some(x => /2D/.test(x))) text += ' The 2D transmission-line result is overlaid for comparison.';
      if (o.measuredName) text += ` Overlaid with measured file ${o.measuredName}.`;
      return text;
    }
    if (kind === '3d-smith') {
      const c = sComplex(r);
      if (!c || !c.s11) return 'Smith chart unavailable: the 3D solve has no S11 data.';
      const z0 = (Array.isArray(r.z0) && Number.isFinite(+r.z0[0])) ? +r.z0[0] : 50;
      const m0 = Math.hypot(c.s11[0].re, c.s11[0].im), m1 = Math.hypot(c.s11[c.freq.length - 1].re, c.s11[c.freq.length - 1].im);
      return `Smith chart of the full-wave S11 over ${c.freq.length} points from ${f(c.freq[0], 2)} to ${f(c.freq[c.freq.length - 1], 2)} GHz, ` +
        `normalized to ${f(z0, 0)} ohm; the trace runs from magnitude ${f(m0, 2)} to ${f(m1, 2)} with a dashed −10 dB matching circle.`;
    }
    if (kind === '3d-zin') {
      const run = (r.runs || [])[0], spec = run && run.spectrum;
      if (!spec || !spec.fGHz || !spec.fGHz.length) return 'Input impedance chart unavailable: the solver did not return a spectrum.';
      const fr = list(spec.fGHz), re = span(spec.zRe), im = span(spec.zIm);
      return `Input impedance at port 1 from ${f(fr[0], 2)} to ${f(fr[fr.length - 1], 2)} GHz: ` +
        `real part ${re ? `${f(re[0], 1)} to ${f(re[1], 1)}` : '–'} ohm, imaginary part ${im ? `${f(im[0], 1)} to ${f(im[1], 1)}` : '–'} ohm.`;
    }
    if (kind === '3d-farfield') {
      const e = o.entry;
      if (!e) return 'Far-field chart unavailable: the solver did not return a far field for this project.';
      return `Far-field polar cuts at ${f(e.frequencyGHz, 3)} GHz (E-plane and H-plane, co-polar solid and cross-polar dashed): ` +
        `peak directivity ${f(e.peakDirectivityDbi, 2)} dBi at theta ${f(e.peakThetaDeg, 0)} degrees, phi ${f(e.peakPhiDeg, 0)} degrees, ` +
        `half-power beamwidth E-plane ${f(e.beamwidthEPlaneDeg, 1)} degrees and H-plane ${f(e.beamwidthHPlaneDeg, 1)} degrees, front-to-back ${f(e.frontToBackDb, 1)} dB.`;
    }
    return 'Chart unavailable.';
  }

  const api = { sweep2d, path2d, diff, fullwave };
  root.SimAltText = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
