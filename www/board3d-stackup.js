// Board stackups for the 3D view: manufacturer presets and a nominal
// generator, as layer lists from top to bottom.
//
// A stackup is { id, fab, name, copper, thickness, verified, note, erFreq,
// mask, check, layers }, where layers are { kind: 'copper' | 'prepreg' | 'core',
// t (mm), name, material?, er?, tand? }. `er` and `tand` are the dielectric
// constant and loss tangent at `erFreq` GHz (1 GHz for the presets here).
// `mask` is the solder mask model on the outer faces (or null when the fab
// publishes none); `check` holds the fab's impedance reference points.
// `thickness` is the fab's nominal finished thickness; the sum of the layers
// is the laminate before plating, mask and finish, so it is a little less.
//
// Only builds a fab publishes layer by layer are marked verified, with their
// source in `note`. Everything else is a nominal build (copper at the usual
// weights, dielectric sharing out the rest of the nominal thickness), for
// seeing the construction, not for impedance work. Dielectric values come
// from the fabs' own impedance/stackup pages; where a fab does not publish
// tan delta, the generic FR-4 value 0.02 is used and said so in the note.
// Values as published in December 2026; fabs change their builds, so check
// theirs before ordering.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Board3DStackup = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const OZ = { '0.5 oz': 0.0175, '1 oz': 0.035, '2 oz': 0.07 };
  const FR4 = { er: 4.4, tand: 0.02 };
  const MASK = { t: 0.0152, er: 3.8, tand: 0.02 };
  const cu = (t, weight) => ({ kind: 'copper', t, weight });
  const pp = (t, material = 'FR-4 prepreg', er = FR4.er, tand = FR4.tand) => ({ kind: 'prepreg', t, material, er, tand });
  const core = (t, material = 'FR-4 core', er = FR4.er, tand = FR4.tand) => ({ kind: 'core', t, material, er, tand });

  // Name the copper layers L1..Ln and number them, top to bottom.
  function finish(s) {
    let n = 0;
    for (const l of s.layers) if (l.kind === 'copper') { l.index = ++n; l.name = 'L' + n + (n === 1 ? ' top' : '') ; }
    const last = s.layers.filter(l => l.kind === 'copper').pop();
    if (last && n > 1) last.name = 'L' + n + ' bottom';
    for (const l of s.layers) if (l.kind !== 'copper') l.name = l.kind === 'core' ? 'Core' : 'Prepreg';
    s.copper = n;
    s.erFreq = s.erFreq ?? 1;
    if (s.mask === undefined) s.mask = { ...MASK };
    return s;
  }

  // A nominal build for any copper count: outer and inner copper at the usual
  // weights, prepreg next to the outer layers and between cores, cores in
  // between, the dielectric sharing out what the copper leaves of `thickness`.
  function nominal(copper, thickness = 1.6, opts = {}) {
    const outer = opts.outer ?? OZ['1 oz'], inner = opts.inner ?? OZ['0.5 oz'];
    const d = opts.dielectric || {};
    const er = d.er ?? FR4.er, tand = d.tand ?? FR4.tand;
    const layers = [];
    if (copper <= 1) {
      layers.push(cu(outer, '1 oz'), core(Math.max(0.1, thickness - outer), 'FR-4 core', er, tand));
    } else if (copper === 2) {
      layers.push(cu(outer, '1 oz'), core(Math.max(0.1, thickness - 2 * outer), 'FR-4 core', er, tand), cu(outer, '1 oz'));
    } else {
      // dielectrics between n copper layers: prepreg, core, prepreg, ..., prepreg
      const nd = copper - 1, kinds = Array.from({ length: nd }, (_, i) => (i % 2 === 0 ? 'prepreg' : 'core'));
      if (kinds[nd - 1] !== 'prepreg') kinds[nd - 1] = 'prepreg'; // odd counts: keep the build symmetric at the outside
      const nPP = kinds.filter(k => k === 'prepreg').length, nCore = nd - nPP;
      const left = Math.max(0.1 * nd, thickness - 2 * outer - (copper - 2) * inner);
      const ppT = nCore ? Math.min(0.2, left * 0.6 / nPP) : left / nPP;
      const coreT = nCore ? (left - ppT * nPP) / nCore : 0;
      for (let i = 0; i < copper; i++) {
        const outerLayer = i === 0 || i === copper - 1;
        layers.push(cu(outerLayer ? outer : inner, outerLayer ? '1 oz' : '0.5 oz'));
        if (i < nd) layers.push(kinds[i] === 'prepreg' ? pp(ppT, undefined, er, tand) : core(coreT, undefined, er, tand));
      }
    }
    return finish({
      id: 'nominal-' + copper + '-' + thickness, fab: opts.fab || 'generic',
      name: (opts.label || 'Nominal') + ' ' + copper + '-layer ' + thickness + ' mm',
      thickness, verified: false,
      note: opts.note || 'Nominal build: copper at the usual weights, dielectric sharing out the rest of the thickness. For seeing the construction, not for impedance.',
      erFreq: 1,
      layers,
    });
  }

  const thicknesses2 = [0.6, 0.8, 1.0, 1.2, 1.6, 2.0];
  const twoLayer = (fab, label, list = thicknesses2, def = 1.6) => list.map(t => nominal(2, t, { fab, label: label + (t === def ? ' standard' : ''), note: 'Double-sided FR-4, 1 oz copper: the fab\'s standard 2-layer board. Layer split is nominal.' }));

  const FABS = {
    jlcpcb: {
      name: 'JLCPCB', thickness: 1.6,
      presets: () => [
        nominal(1, 1.6, { fab: 'jlcpcb', label: 'JLCPCB', note: 'Single-sided FR-4, 1 oz copper. Layer split is nominal.' }),
        ...twoLayer('jlcpcb', 'JLCPCB'),
        finish({
          id: 'JLC04161H-7628', fab: 'jlcpcb', name: 'JLC04161H-7628 (4-layer 1.6 mm)', thickness: 1.6, verified: true,
          note: 'JLCPCB impedance stackup JLC04161H-7628: 7628 prepreg 0.2104 mm (Dk 4.4), core 1.065 mm (Dk 4.6), inner copper 0.5 oz; mask C1 1.2 / C2 0.6 / C3 1.2 mil, Dk 3.8 (jlcpcb.com/impedance). JLCPCB does not publish tan delta: 0.02 is the FR-4 assumption. Its impedance guidance uses 7.1 mil of 7628 under an outer track (8.1 mil inner).',
          mask: { t: 0.0152, c1: 0.0305, c2: 0.0152, c3: 0.0305, er: 3.8, tand: 0.02 },
          check: {
            freqGHz: 1, mask: true, layer: 'L1', height: 0.18034,
            single: [{ z: 50, width: 0.296 }],
            diff: [{ z: 90, width: 0.190, gap: 0.127 }, { z: 100, width: 0.138, gap: 0.127 }],
            source: 'JLCPCB stackup data, 2-D field solve at 1 GHz with mask (indierf.com/tools/stackups/jlc04161h-7628)',
          },
          layers: [cu(0.035, '1 oz'), pp(0.2104, '7628 prepreg', 4.4, 0.02), cu(0.0152, '0.5 oz'), core(1.065, 'FR-4 core', 4.6, 0.02), cu(0.0152, '0.5 oz'), pp(0.2104, '7628 prepreg', 4.4, 0.02), cu(0.035, '1 oz')],
        }),
        finish({
          id: 'JLC06161H-2116', fab: 'jlcpcb', name: 'JLC06161H-2116 (6-layer 1.6 mm)', thickness: 1.6, verified: false,
          note: 'JLCPCB stackup JLC06161H-2116: outer prepreg 2116 + 2313 (0.127 + 0.0964 mm), cores 0.3 mm (jlcpcb.com/impedance). The centre prepreg is derived here to make up 1.6 mm. 2116 is Dk 4.16; 2313 is not listed, 4.1 is used for the pair.',
          layers: [cu(0.035, '1 oz'), pp(0.2234, '2116 + 2313 prepreg', 4.1, 0.02), cu(0.0152, '0.5 oz'), core(0.3, 'FR-4 core', 4.6, 0.02), cu(0.0152, '0.5 oz'),
            pp(0.4148, 'prepreg (derived)', 4.4, 0.02), cu(0.0152, '0.5 oz'), core(0.3, 'FR-4 core', 4.6, 0.02), cu(0.0152, '0.5 oz'), pp(0.2234, '2116 + 2313 prepreg', 4.1, 0.02), cu(0.035, '1 oz')],
        }),
        nominal(8, 1.6, { fab: 'jlcpcb', label: 'JLCPCB (nominal)' }),
      ],
    },
    pcbway: {
      name: 'PCBWay', thickness: 1.6,
      presets: () => [
        nominal(1, 1.6, { fab: 'pcbway', label: 'PCBWay', note: 'Single-sided FR-4, 1 oz copper. Layer split is nominal.' }),
        ...twoLayer('pcbway', 'PCBWay'),
        finish({
          id: 'pcbway-4-1.6-1oz', fab: 'pcbway', name: 'PCBWay 4-layer 1.6 mm, 1 oz (table entry 1)', thickness: 1.6, verified: true,
          note: 'PCBWay multilayer laminated structure, 4 layers 1.6 mm, entry 1: 7628 prepreg 0.1855 mm after lamination (Dk 4.74, RC46%), core 1.03 mm (Dk 4.6), 1 oz inner (pcbway.com/multi-layer-laminated-structure.html). PCBWay does not publish tan delta (0.02 assumed) and its impedance calculator leaves the solder mask out.',
          mask: null,
          check: {
            freqGHz: 1, mask: false, layer: 'L1', height: 0.1855,
            single: [{ z: 50, width: 0.307 }],
            diff: [],
            source: 'PCBWay stackup data, 2-D field solve at 1 GHz, mask off (indierf.com/tools/stackups/pcbw-4l-1p6-70)',
          },
          layers: [cu(0.035, '1 oz'), pp(0.1855, '7628 RC46% prepreg', 4.74, 0.02), cu(0.035, '1 oz'), core(1.03, 'FR-4 core', 4.6, 0.02), cu(0.035, '1 oz'), pp(0.1855, '7628 RC46% prepreg', 4.74, 0.02), cu(0.035, '1 oz')],
        }),
        finish({
          id: 'pcbway-4-1.6-2oz', fab: 'pcbway', name: 'PCBWay 4-layer 1.6 mm, 2 oz outer (table entry 4)', thickness: 1.6, verified: true,
          note: 'PCBWay multilayer laminated structure, 4 layers 1.6 mm, entry 4: 2 oz outer, 7628 prepreg 0.1855 mm (Dk 4.74, RC46%), core 0.93 mm (Dk 4.6), 1 oz inner. tan delta 0.02 assumed; no mask in PCBWay\'s calculator.',
          mask: null,
          layers: [cu(0.07, '2 oz'), pp(0.1855, '7628 RC46% prepreg', 4.74, 0.02), cu(0.035, '1 oz'), core(0.93, 'FR-4 core', 4.6, 0.02), cu(0.035, '1 oz'), pp(0.1855, '7628 RC46% prepreg', 4.74, 0.02), cu(0.07, '2 oz')],
        }),
        nominal(6, 1.6, { fab: 'pcbway', label: 'PCBWay (nominal)' }),
        nominal(8, 1.6, { fab: 'pcbway', label: 'PCBWay (nominal)' }),
      ],
    },
    eurocircuits: {
      name: 'Eurocircuits', thickness: 1.55,
      presets: () => {
        const note = 'Eurocircuits pools at 1.55 mm. Their layer builds are only in the Buildup Editor, so this split is nominal. Standard FR-4 IS400: Dk 4.0, Df 0.02 (Eurocircuits DEFINED IMPEDANCE pool, 120 um outer prepreg).';
        const dielectric = { er: 4.0, tand: 0.02 };
        return [1, 2, 4, 6, 8].map(n => nominal(n, 1.55, { fab: 'eurocircuits', label: 'Eurocircuits pool (nominal)', note, dielectric }));
      },
    },
    oshpark: {
      name: 'OSH Park', thickness: 1.6,
      presets: () => [
        nominal(2, 1.6, { fab: 'oshpark', label: 'OSH Park', note: 'OSH Park 2-layer: 1.6 mm FR-4, 1 oz copper. Layer split is nominal.' }),
        finish({
          id: 'oshpark-4', fab: 'oshpark', name: 'OSH Park 4-layer 1.6 mm (FR408HR)', thickness: 1.6, verified: true,
          note: 'OSH Park 4-layer service: FR408HR prepreg 7.87 mil (0.1999 mm), Dk 3.61 at 1 GHz, core 39 mil (0.9906 mm), Dk 3.66, Df about 0.0095 at 1 GHz; 1 oz outer, 0.5 oz inner; mask 0.6 mil, Dk 3.9 (docs.oshpark.com/services/four-layer, Isola FR408HR tables).',
          mask: { t: 0.0152, er: 3.9, tand: 0.02 },
          check: {
            freqGHz: 1, mask: true, layer: 'L1', height: 0.1999,
            single: [{ z: 50, width: 0.386 }],
            diff: [],
            source: 'OSH Park stackup data, 2-D field solve at 1 GHz with mask (indierf.com/tools/stackups/oshpark-4l)',
          },
          layers: [cu(0.035, '1 oz'), pp(0.1999, 'FR408HR prepreg', 3.61, 0.0095), cu(0.0175, '0.5 oz'), core(0.9906, 'FR408HR core', 3.66, 0.0095), cu(0.0175, '0.5 oz'), pp(0.1999, 'FR408HR prepreg', 3.61, 0.0095), cu(0.035, '1 oz')],
        }),
      ],
    },
    generic: {
      name: 'Generic (nominal)', thickness: 1.6,
      presets: () => [1, 2, 4, 6, 8, 10, 12].flatMap(n => (n <= 2 ? [0.8, 1.6] : [1.6, 2.0]).map(t => nominal(n, t))),
    },
  };

  const presets = fab => (FABS[fab] || FABS.generic).presets();
  const total = s => s.layers.reduce((a, l) => a + l.t, 0);

  // The usual build for a design with `copper` layers at this fab: its
  // published build when there is one, its standard thickness first; else a
  // nominal build of that layer count at the fab's standard thickness.
  function pick(fab, copper) {
    const f = FABS[fab] || FABS.generic;
    const n = Math.max(1, copper | 0);
    const list = f.presets().filter(s => s.copper === n);
    list.sort((a, b) => (Math.abs(a.thickness - f.thickness) - Math.abs(b.thickness - f.thickness)) || (b.verified - a.verified));
    return list[0] || nominal(n, f.thickness, { fab, label: f.name + ' (nominal)' });
  }

  return { FABS, OZ, FR4, MASK, presets, pick, nominal, total };
});
