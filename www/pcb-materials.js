// PCB substrate material library: dielectric properties, physical data and
// stackup helpers. Classic-script UMD (module.exports in Node, root.PCBMaterials
// in the browser), same loading pattern as board3d-stackup.js.
//
// `er` is Dk at `testFreqGHz`; `tand` is Df at the same frequency. Optional
// `erRange` is [minDk, maxDk] across frequency: maxDk is the 1 GHz end and
// minDk the 10 GHz end (dielectric constant falls with frequency). Materials
// tested at 10 GHz therefore carry er === erRange[0]; ones tested at 1 GHz
// carry er === erRange[1]. Values are typical published datasheet numbers;
// where a datasheet is vague, or only gives one frequency, the note in
// `source` says so. This is a design aid, not a vendor guarantee: order-time
// datasheets and the fab's impedance stackup always win.
//
// Dispersive behaviour is the usual engineering approximation to the wideband
// Debye (Djordjevic-Sarkar) response over 1-10 GHz: log-linear interpolation of
// Dk between the 1 GHz and 10 GHz anchors, and a gentle power law for Df
// (Df rises with frequency on thermosets). Outside 1-10 GHz the Dk anchor is
// held, so Dk stays monotonic and physical instead of running off.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PCBMaterials = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const FAMILY_NAMES = {
    fr4: 'FR-4 / epoxy glass',
    'high-speed': 'High-speed thermosets',
    polyimide: 'Polyimide',
    bt: 'BT-epoxy',
    ptfe: 'PTFE / ceramic-filled PTFE',
    hydrocarbon: 'Hydrocarbon ceramic',
    'low-cost': 'Low-cost composites',
  };

  const MATERIALS = [
    // ---------- FR-4 / epoxy glass ----------
    {
      id: 'fr4-standard', name: 'FR-4 standard', family: 'fr4', manufacturer: 'Generic',
      er: 4.4, tand: 0.02, testFreqGHz: 1, erRange: [4.2, 4.4],
      tgC: 135, cteZ: 60, moisturePct: 0.2, costTier: 1,
      use: 'General-purpose rigid boards, 1-16 layers',
      source: 'IPC-4101/21-class FR-4 typicals: Dk 4.4, Df 0.02 at 1 GHz; Dk 4.2 at 10 GHz typical.',
      color: '#3f7d4f',
    },
    {
      id: 'fr4-high-tg', name: 'FR-4 high-Tg', family: 'fr4', manufacturer: 'Generic',
      er: 4.35, tand: 0.018, testFreqGHz: 1, erRange: [4.15, 4.35],
      tgC: 170, cteZ: 50, moisturePct: 0.2, costTier: 2,
      use: 'Lead-free reflow, high layer count, industrial',
      source: 'IPC-4101/126-class high-Tg FR-4 typicals; Df 0.018 at 1 GHz, varies by resin.',
      color: '#356e46',
    },
    {
      id: 'fr4-halogen-free', name: 'Halogen-free FR-4', family: 'fr4', manufacturer: 'Generic',
      er: 4.3, tand: 0.012, testFreqGHz: 1, erRange: [4.1, 4.3],
      tgC: 150, cteZ: 55, moisturePct: 0.25, costTier: 2,
      use: 'Halogen-free consumer and industrial boards',
      source: 'Halogen-free FR-4 typicals (phosphorus/novolac resin): Dk 4.3, Df 0.012 at 1 GHz.',
      color: '#4c8a5a',
    },

    // ---------- High-speed thermosets ----------
    {
      id: 'isola-fr408hr', name: 'Isola FR408HR', family: 'high-speed', manufacturer: 'Isola',
      er: 3.66, tand: 0.0095, testFreqGHz: 1, erRange: [3.45, 3.66],
      tgC: 190, cteZ: 50, moisturePct: 0.15, costTier: 3,
      use: 'High-speed digital, backplanes, 4-20 layers',
      source: 'Isola FR408HR datasheet: Dk 3.61-3.66, Df 0.0095 at 1 GHz, Tg 190 C; 10 GHz Dk estimated.',
      color: '#4a7fa6',
    },
    {
      id: 'isola-i-speed', name: 'Isola I-Speed', family: 'high-speed', manufacturer: 'Isola',
      er: 3.55, tand: 0.005, testFreqGHz: 1, erRange: [3.38, 3.55],
      tgC: 180, cteZ: 55, moisturePct: 0.15, costTier: 3,
      use: 'Low-loss high-speed digital and server boards',
      source: 'Isola I-Speed datasheet: Dk 3.55, Df 0.005 at 1 GHz, Tg 180 C; 10 GHz endpoint estimated.',
      color: '#3f6f9e',
    },
    {
      id: 'isola-is680', name: 'Isola IS680', family: 'high-speed', manufacturer: 'Isola',
      er: 3.6, tand: 0.003, testFreqGHz: 1, erRange: [3.42, 3.6],
      tgC: 200, cteZ: 45, moisturePct: 0.1, costTier: 3,
      use: 'High-speed digital, low skew, 25-56 Gbps',
      source: 'Isola IS680 published typicals: Dk ~3.6, Df ~0.003 at 1 GHz; 10 GHz endpoint assumed.',
      color: '#5a8fb0',
    },
    {
      id: 'panasonic-megtron-4', name: 'Panasonic Megtron 4', family: 'high-speed', manufacturer: 'Panasonic',
      er: 3.7, tand: 0.005, testFreqGHz: 1, erRange: [3.5, 3.7],
      tgC: 170, cteZ: 55, moisturePct: 0.15, costTier: 4,
      use: 'High-speed digital, 25-56 Gbps backplanes',
      source: 'Panasonic MEGTRON 4 (R-5725/R-5775) typicals: Dk 3.7, Df 0.005 at 1 GHz, Tg 170 C.',
      color: '#6b9bb8',
    },
    {
      id: 'panasonic-megtron-6', name: 'Panasonic Megtron 6', family: 'high-speed', manufacturer: 'Panasonic',
      er: 3.6, tand: 0.002, testFreqGHz: 1, erRange: [3.4, 3.6],
      tgC: 185, cteZ: 45, moisturePct: 0.1, costTier: 5,
      use: 'Very low loss digital, 56-112 Gbps, base stations',
      source: 'Panasonic MEGTRON 6 (R-5775) typicals: Dk 3.6, Df 0.002 at 1 GHz, Tg 185 C; 10 GHz Dk ~3.4.',
      color: '#4d86a8',
    },
    {
      id: 'panasonic-megtron-7', name: 'Panasonic Megtron 7', family: 'high-speed', manufacturer: 'Panasonic',
      er: 3.4, tand: 0.0015, testFreqGHz: 1, erRange: [3.25, 3.4],
      tgC: 200, cteZ: 40, moisturePct: 0.08, costTier: 5,
      use: '112 Gbps+ links, millimeter-wave modules',
      source: 'Panasonic MEGTRON 7 (R-5785) typicals: Dk 3.4, Df 0.0015 at 1 GHz; 10 GHz Dk ~3.25; Tg 200 C.',
      color: '#2f6f96',
    },
    {
      id: 'nelco-n7000-2', name: 'Nelco N7000-2', family: 'high-speed', manufacturer: 'Nelco',
      er: 3.5, tand: 0.005, testFreqGHz: 1, erRange: [3.4, 3.5],
      tgC: 250, cteZ: 45, moisturePct: 0.1, costTier: 4,
      use: 'High-Tg low-loss digital, thermal cycling',
      source: 'Nelco N7000-2 published typicals: Dk ~3.5, Df ~0.005 at 1 GHz, Tg 250 C; 10 GHz endpoint assumed.',
      color: '#8b7fa8',
    },

    // ---------- Polyimide / BT-epoxy ----------
    {
      id: 'polyimide', name: 'Polyimide', family: 'polyimide', manufacturer: 'Generic',
      er: 4.2, tand: 0.01, testFreqGHz: 1, erRange: [4.0, 4.2],
      tgC: 260, cteZ: 45, moisturePct: 1.5, costTier: 4,
      use: 'High-temperature, flex-rigid, burn-in boards',
      source: 'Kapton-class polyimide laminate typicals: Dk 4.2, Df 0.01 at 1 GHz, Tg 250-260 C; high moisture uptake.',
      color: '#c98a2b',
    },
    {
      id: 'bt-epoxy', name: 'BT-epoxy', family: 'bt', manufacturer: 'Generic',
      er: 4.1, tand: 0.012, testFreqGHz: 1,
      tgC: 180, cteZ: 40, moisturePct: 0.8, costTier: 4,
      use: 'High-Tg chip-scale packages, thermal boards',
      source: 'Generic bismaleimide-triazine (BT) epoxy typicals: Dk 4.1, Df 0.012 at 1 GHz, Tg 180 C; no 10 GHz data (er fallback used).',
      color: '#8a6fb0',
    },

    // ---------- PTFE / ceramic-filled PTFE ----------
    {
      id: 'rogers-ro3003', name: 'Rogers RO3003', family: 'ptfe', manufacturer: 'Rogers',
      er: 3.0, tand: 0.0013, testFreqGHz: 10, erRange: [3.0, 3.02],
      tgC: 280, cteZ: 25, moisturePct: 0.04, costTier: 4,
      use: 'RF/microwave, low-Dk antennas and feed networks',
      source: 'Rogers RO3003 datasheet: Dk 3.0 at 10 GHz, Df 0.0013; Tg >280 C.',
      color: '#b7a06a',
    },
    {
      id: 'rogers-ro3006', name: 'Rogers RO3006', family: 'ptfe', manufacturer: 'Rogers',
      er: 6.5, tand: 0.002, testFreqGHz: 10, erRange: [6.5, 6.7],
      tgC: 280, cteZ: 24, moisturePct: 0.04, costTier: 4,
      use: 'RF/microwave filters, couplers, small antennas',
      source: 'Rogers RO3006 datasheet: Dk 6.5 at 10 GHz, Df 0.0020; Tg >280 C.',
      color: '#a89258',
    },
    {
      id: 'rogers-ro3010', name: 'Rogers RO3010', family: 'ptfe', manufacturer: 'Rogers',
      er: 10.2, tand: 0.0022, testFreqGHz: 10, erRange: [10.2, 10.7],
      tgC: 280, cteZ: 20, moisturePct: 0.04, costTier: 4,
      use: 'RF/microwave, compact high-Dk circuits and antennas',
      source: 'Rogers RO3010 datasheet: Dk 10.2 at 10 GHz, Df 0.0022; Tg >280 C.',
      color: '#99844a',
    },
    {
      id: 'rogers-rt5880', name: 'Rogers RT/duroid 5880', family: 'ptfe', manufacturer: 'Rogers',
      er: 2.2, tand: 0.0009, testFreqGHz: 10, erRange: [2.2, 2.24],
      tgC: -100, cteZ: 24, moisturePct: 0.02, costTier: 4,
      use: 'Microwave, high-frequency, low-loss substrates',
      source: 'Rogers RT/duroid 5880 datasheet: Dk 2.2 at 10 GHz, Df 0.0009; PTFE, no Tg (reference value -100 C used).',
      color: '#d6c8a8',
    },
    {
      id: 'rogers-rt5870', name: 'Rogers RT/duroid 5870', family: 'ptfe', manufacturer: 'Rogers',
      er: 2.33, tand: 0.0012, testFreqGHz: 10, erRange: [2.33, 2.35],
      tgC: -100, cteZ: 24, moisturePct: 0.02, costTier: 4,
      use: 'Microwave, low-Dk, low-loss, phase-sensitive circuits',
      source: 'Rogers RT/duroid 5870 datasheet: Dk 2.33 at 10 GHz, Df 0.0012; PTFE.',
      color: '#cbbd9a',
    },
    {
      id: 'rogers-rt6002', name: 'Rogers RT/duroid 6002', family: 'ptfe', manufacturer: 'Rogers',
      er: 2.94, tand: 0.0012, testFreqGHz: 10, erRange: [2.94, 3.0],
      tgC: -100, cteZ: 24, moisturePct: 0.02, costTier: 4,
      use: 'RF/microwave with good dimensional stability',
      source: 'Rogers RT/duroid 6002 datasheet: Dk 2.94 at 10 GHz, Df 0.0012; ceramic-filled PTFE.',
      color: '#c2b28b',
    },
    {
      id: 'rogers-rt6010-2', name: 'Rogers RT/duroid 6010.2LM', family: 'ptfe', manufacturer: 'Rogers',
      er: 10.2, tand: 0.0023, testFreqGHz: 10, erRange: [10.2, 10.7],
      tgC: -100, cteZ: 24, moisturePct: 0.02, costTier: 4,
      use: 'Microwave, high-Dk, low-loss patches and filters',
      source: 'Rogers RT/duroid 6010.2LM datasheet: Dk 10.2 at 10 GHz, Df 0.0023; ceramic-filled PTFE.',
      color: '#a99972',
    },
    {
      id: 'taconic-tly5', name: 'Taconic TLY-5', family: 'ptfe', manufacturer: 'Taconic',
      er: 2.2, tand: 0.0009, testFreqGHz: 10, erRange: [2.2, 2.24],
      tgC: -100, cteZ: 24, moisturePct: 0.02, costTier: 4,
      use: 'Microwave, low-loss, phase-stable laminates',
      source: 'Taconic TLY-5 datasheet: Dk 2.2, Df 0.0009 at 10 GHz; PTFE/fiberglass.',
      color: '#ddd2b8',
    },
    {
      id: 'taconic-tsm-ds3', name: 'Taconic TSM-DS3', family: 'ptfe', manufacturer: 'Taconic',
      er: 3.0, tand: 0.0011, testFreqGHz: 10, erRange: [3.0, 3.1],
      tgC: -100, cteZ: 25, moisturePct: 0.02, costTier: 4,
      use: 'Microwave, low-loss, phase-stable antennas',
      source: 'Taconic TSM-DS3 datasheet typicals: Dk 3.0, Df 0.0011 at 10 GHz; ceramic-filled PTFE.',
      color: '#c7b993',
    },
    {
      id: 'taconic-rf35', name: 'Taconic RF-35', family: 'ptfe', manufacturer: 'Taconic',
      er: 3.5, tand: 0.0018, testFreqGHz: 1, erRange: [3.45, 3.5],
      tgC: -100, cteZ: 25, moisturePct: 0.05, costTier: 3,
      use: 'RF/microwave, cost-effective commercial antennas',
      source: 'Taconic RF-35 datasheet: Dk 3.5, Df 0.0018 at 1 GHz; ceramic-filled PTFE.',
      color: '#bfae85',
    },
    {
      id: 'arlon-25n', name: 'Arlon 25N', family: 'ptfe', manufacturer: 'Arlon',
      er: 3.25, tand: 0.0015, testFreqGHz: 10, erRange: [3.25, 3.3],
      tgC: -100, cteZ: 25, moisturePct: 0.05, costTier: 4,
      use: 'RF/microwave, low-loss antennas and radar',
      source: 'Arlon 25N datasheet typicals: Dk 3.25, Df 0.0015 at 10 GHz; ceramic-filled PTFE.',
      color: '#b3a679',
    },
    {
      id: 'arlon-35n', name: 'Arlon 35N', family: 'ptfe', manufacturer: 'Arlon',
      er: 3.5, tand: 0.0015, testFreqGHz: 10, erRange: [3.5, 3.55],
      tgC: -100, cteZ: 25, moisturePct: 0.05, costTier: 4,
      use: 'RF/microwave, low-Dk, low-loss base stations',
      source: 'Arlon 35N datasheet typicals: Dk 3.5, Df 0.0015 at 10 GHz; ceramic-filled PTFE.',
      color: '#a89b6f',
    },
    {
      id: 'ceramic-filled-ptfe', name: 'Ceramic-filled PTFE', family: 'ptfe', manufacturer: 'Generic',
      er: 6.15, tand: 0.0015, testFreqGHz: 10, erRange: [6.15, 6.3],
      tgC: -100, cteZ: 25, moisturePct: 0.02, costTier: 3,
      use: 'RF/microwave, filters and compact antennas',
      source: 'Generic ceramic-filled PTFE (RO3006-class) typicals: Dk 6.15, Df 0.0015 at 10 GHz.',
      color: '#9c8f6f',
    },
    {
      id: 'glass-reinforced-ptfe', name: 'Glass-reinforced PTFE', family: 'ptfe', manufacturer: 'Generic',
      er: 2.55, tand: 0.0015, testFreqGHz: 10, erRange: [2.55, 2.6],
      tgC: -100, cteZ: 25, moisturePct: 0.05, costTier: 3,
      use: 'RF/microwave, general-purpose low-Dk boards',
      source: 'Generic glass-reinforced PTFE (TLY-5-class) typicals: Dk 2.55, Df 0.0015 at 10 GHz.',
      color: '#cfc3a3',
    },
    {
      id: 'ptfe-pure', name: 'Pure PTFE', family: 'ptfe', manufacturer: 'Generic',
      er: 2.1, tand: 0.0002, testFreqGHz: 10, erRange: [2.1, 2.1],
      tgC: -100, cteZ: 100, moisturePct: 0.01, costTier: 4,
      use: 'RF/microwave, laboratory and high-Q resonators',
      source: 'PTFE resin typicals: Dk 2.1, Df 0.0002 at 10 GHz; CTE z ~100 ppm/C.',
      color: '#e8e2d2',
    },

    // ---------- Hydrocarbon ceramic ----------
    {
      id: 'rogers-ro4003c', name: 'Rogers RO4003C', family: 'hydrocarbon', manufacturer: 'Rogers',
      er: 3.55, tand: 0.0027, testFreqGHz: 1, erRange: [3.38, 3.55],
      tgC: 280, cteZ: 46, moisturePct: 0.06, costTier: 4,
      use: 'RF/microwave, antennas, power amplifiers',
      source: 'Rogers RO4003C datasheet: Dk 3.55 at 1 GHz, 3.38 at 10 GHz; Df 0.0027 (10 GHz datasheet value used at 1 GHz); Tg >280 C.',
      color: '#c9a227',
    },
    {
      id: 'rogers-ro4350b', name: 'Rogers RO4350B', family: 'hydrocarbon', manufacturer: 'Rogers',
      er: 3.66, tand: 0.0037, testFreqGHz: 1, erRange: [3.48, 3.66],
      tgC: 280, cteZ: 32, moisturePct: 0.06, costTier: 4,
      use: 'RF/microwave, base stations, low-cost RF boards',
      source: 'Rogers RO4350B datasheet: Dk 3.66 at 1 GHz, 3.48 at 10 GHz; Df 0.0037 (10 GHz datasheet value used at 1 GHz); Tg >280 C.',
      color: '#b8912a',
    },
    {
      id: 'hydrocarbon-ceramic', name: 'Hydrocarbon ceramic', family: 'hydrocarbon', manufacturer: 'Generic',
      er: 3.5, tand: 0.0035, testFreqGHz: 1, erRange: [3.35, 3.5],
      tgC: 280, cteZ: 35, moisturePct: 0.06, costTier: 3,
      use: 'RF/microwave, general-purpose low-loss boards',
      source: 'Generic hydrocarbon ceramic (RO4350B-class) typicals: Dk 3.5, Df 0.0035 at 1 GHz.',
      color: '#b5a15c',
    },

    // ---------- Low-cost composites ----------
    {
      id: 'fr1', name: 'FR-1', family: 'low-cost', manufacturer: 'Generic',
      er: 4.4, tand: 0.029, testFreqGHz: 1, erRange: [4.3, 4.4],
      tgC: 105, cteZ: 75, moisturePct: 0.35, costTier: 1,
      use: 'Low-cost single-sided consumer boards',
      source: 'Generic FR-1 paper-phenolic typicals: Dk 4.4, Df 0.029 at 1 GHz; values approximate.',
      color: '#9b7b4a',
    },
    {
      id: 'fr2', name: 'FR-2', family: 'low-cost', manufacturer: 'Generic',
      er: 4.6, tand: 0.029, testFreqGHz: 1,
      tgC: 110, cteZ: 80, moisturePct: 0.35, costTier: 1,
      use: 'Low-cost single-sided consumer boards',
      source: 'Generic FR-2 paper-phenolic typicals: Dk 4.6, Df 0.029 at 1 GHz; no erRange data, fallback used.',
      color: '#8d7042',
    },
    {
      id: 'cem1', name: 'CEM-1', family: 'low-cost', manufacturer: 'Generic',
      er: 4.5, tand: 0.028, testFreqGHz: 1, erRange: [4.4, 4.5],
      tgC: 110, cteZ: 80, moisturePct: 0.3, costTier: 1,
      use: 'Low-cost consumer boards, 1-2 layers',
      source: 'Generic CEM-1 composite typicals: Dk 4.5, Df 0.028 at 1 GHz; values approximate.',
      color: '#a68a5b',
    },
    {
      id: 'cem3', name: 'CEM-3', family: 'low-cost', manufacturer: 'Generic',
      er: 4.6, tand: 0.025, testFreqGHz: 1, erRange: [4.45, 4.6],
      tgC: 130, cteZ: 65, moisturePct: 0.25, costTier: 1,
      use: 'Cost-effective consumer boards, 1-2 layers',
      source: 'Generic CEM-3 composite typicals: Dk 4.6, Df 0.025 at 1 GHz; values approximate.',
      color: '#95794d',
    },
  ];

  // The catalog is read-only: consumers that need different values pass
  // options to toStackup or use the returned copies, not mutate shared rows.
  for (const m of MATERIALS) {
    if (m.erRange) Object.freeze(m.erRange);
    Object.freeze(m);
  }
  Object.freeze(MATERIALS);

  const OZ = { '0.5 oz': 0.0175, '1 oz': 0.035, '2 oz': 0.07 };
  const DF_BETA = 0.2; // Df growth per decade, typical thermoset trend
  const round6 = x => Math.round(x * 1e6) / 1e6;
  const numStr = x => String(round6(x));

  // Material row by id (case-insensitive), or null.
  function byId(id) {
    if (id == null) return null;
    const key = String(id).toLowerCase();
    return MATERIALS.find(m => m.id === key) || null;
  }

  // Material families in display order; each group lists its materials.
  function families() {
    const out = [];
    for (const id of Object.keys(FAMILY_NAMES)) {
      const materials = MATERIALS.filter(m => m.family === id);
      if (materials.length) out.push({ id, name: FAMILY_NAMES[id], materials });
    }
    return out;
  }

  // Case-insensitive substring search. Every whitespace-separated term must
  // appear somewhere in the material's searchable text. Empty query = all.
  function search(query) {
    const q = String(query == null ? '' : query).trim().toLowerCase();
    if (!q) return MATERIALS.slice();
    const terms = q.split(/\s+/).filter(Boolean);
    return MATERIALS.filter(m => {
      const hay = [
        m.id, m.name, m.family, FAMILY_NAMES[m.family] || '',
        m.manufacturer, m.use, m.source, m.color,
      ].join(' ').toLowerCase();
      return terms.every(t => hay.includes(t));
    });
  }

  // Dk anchors at 1 GHz and 10 GHz. erRange is [minDk, maxDk] (max at 1 GHz).
  // Without erRange, assume a 3% Dk drop per decade of frequency.
  function dkAnchors(m) {
    if (m.erRange && m.erRange.length === 2) {
      const lo = Math.min(m.erRange[0], m.erRange[1]);
      const hi = Math.max(m.erRange[0], m.erRange[1]);
      return { at1: hi, at10: lo };
    }
    const tf = m.testFreqGHz > 0 ? m.testFreqGHz : 1;
    return {
      at1: m.er * (1 + 0.03 * Math.log10(tf)),
      at10: m.er * (1 - 0.03 * Math.log10(10 / tf)),
    };
  }

  // Dielectric constant and loss tangent at fGHz. Accepts a material object
  // or an id. Dk is log-linear between the 1 and 10 GHz anchors and held
  // outside them; Df follows a gentle power law from its reference frequency.
  function dispersive(mat, fGHz) {
    const m = typeof mat === 'string' ? byId(mat) : mat;
    if (!m || typeof m.er !== 'number' || typeof m.tand !== 'number') {
      throw new Error('Unknown PCB material: ' + mat);
    }
    const tf = m.testFreqGHz > 0 ? m.testFreqGHz : 1;
    const f = (typeof fGHz === 'number' && isFinite(fGHz) && fGHz > 0) ? fGHz : tf;
    const a = dkAnchors(m);
    let er;
    if (f <= 1) er = a.at1;
    else if (f >= 10) er = a.at10;
    else er = a.at1 + (a.at10 - a.at1) * (Math.log10(f) / Math.log10(10));
    const tandAt1 = m.tand / Math.pow(tf, DF_BETA);
    const tand = tandAt1 * Math.pow(Math.max(f, 1e-12), DF_BETA);
    return { er, tand };
  }

  // Standard dielectric sheet thickness for a material family (mm).
  function defaultThicknessMm(mat) {
    return (mat.family === 'ptfe' || mat.family === 'hydrocarbon') ? 0.508 : 1.6;
  }

  function weightOf(t) {
    for (const [w, mm] of Object.entries(OZ)) if (Math.abs(mm - t) < 1e-9) return w;
    return numStr(t) + ' mm';
  }

  // Two-layer stackup in Board3DStackup shape: copper, core, copper.
  // opts: thicknessMm (dielectric core), copperMm (each side), name, id,
  // freqGHz (evaluates the dielectric at that frequency), er/tand overrides.
  function toStackup(materialId, opts = {}) {
    const mat = byId(materialId);
    if (!mat) throw new Error('Unknown PCB material: ' + materialId);
    const thicknessMm = opts.thicknessMm ?? defaultThicknessMm(mat);
    const copperMm = opts.copperMm ?? 0.035;
    if (!(thicknessMm > 0) || !(copperMm > 0)) {
      throw new Error('Stackup thicknesses must be positive');
    }
    const freqGHz = opts.freqGHz ?? mat.testFreqGHz;
    if (!(freqGHz > 0)) throw new Error('Frequency must be positive');
    const d = freqGHz === mat.testFreqGHz
      ? { er: mat.er, tand: mat.tand }
      : dispersive(mat, freqGHz);
    const er = opts.er ?? d.er;
    const tand = opts.tand ?? d.tand;
    const name = opts.name || (mat.name + ' ' + numStr(thicknessMm) + ' mm');
    const id = opts.id || ('custom-' + mat.id + '-' + numStr(thicknessMm));
    const thickness = round6(thicknessMm + 2 * copperMm);
    const layers = [
      { kind: 'copper', t: copperMm, weight: weightOf(copperMm), name: 'L1 top', index: 1 },
      { kind: 'core', t: thicknessMm, material: mat.name, name: 'Core', er, tand },
      { kind: 'copper', t: copperMm, weight: weightOf(copperMm), name: 'L2 bottom', index: 2 },
    ];
    const note = 'Custom 2-layer stackup: ' + mat.name + ' core ' + numStr(thicknessMm)
      + ' mm, Dk ' + er + ', Df ' + tand + ' at ' + numStr(freqGHz) + ' GHz, '
      + numStr(copperMm) + ' mm copper each side. Source: ' + mat.source;
    return {
      id, fab: 'custom', name, copper: 2, thickness, verified: false, erFreq: freqGHz,
      note,
      mask: opts.mask === undefined ? null : opts.mask,
      layers,
    };
  }

  return { MATERIALS, byId, families, search, dispersive, toStackup };
});
