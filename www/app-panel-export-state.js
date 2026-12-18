'use strict';
// Panelize export state and assembly parts (built on the panel export settings).
// ---- export ----
// route A: Gerber in, Gerber out; route B: ODB++ in, ODB++ out (both lossless, from the source files);
// route C: any other pair, through PanelConvert's model of true geometry (PADS, Gerber -> ODB++, ODB++ -> Gerber)
let panelExportReport = null, panelExportMsg = '', panelExporting = false;
let textStep = 0.5; // nudge interval for rail texts (mm), as last typed
const SRC_NAME = { gerber: 'Gerber', odb: 'ODB++', pads: 'PADS' };
function panelExportState() {
  const src = variants.primary.source;
  if (!src || !SRC_NAME[src.kind]) return { ok: false, why: 'Export needs a board opened from Gerber files, an ODB++ job or a PADS layout.' };
  const out = exportSettings().format; // chosen in the export window (app-export.js), kept per board
  // mixed boards: each design is converted and moved into one panel-coordinate board (panel-export-mixed.js)
  if (panelSettings && panelSettings.members.length) return { ok: true, kind: src.kind, out, route: 'C', mixed: true };
  const route = src.kind === out ? (out === 'gerber' ? 'A' : 'B') : 'C';
  if (src.kind === 'odb' && variants.primary.model && variants.primary.model.copies) return { ok: false, kind: src.kind, out, route, why: 'This ODB++ job is already a panel (step ' + variants.primary.model.step + ' repeats other steps); it cannot be panelized again.' };
  return { ok: true, kind: src.kind, out, route };
}
// Parts for the assembly XY, in board mm: those with a placement (PADS, ODB++, Gerber X3 component layers).
function panelPartsOf(M) {
  if (!M || !M.parts) return [];
  const k = unitMM(M.units);
  return Object.values(M.parts).filter(p => Number.isFinite(p.rot) && Number.isFinite(p.x) && Number.isFinite(p.y)).map(p => {
    const v = Object.entries(p.attrs || {}).find(([n]) => /^value$/i.test(n));
    return { ref: p.label || p.ref, value: (v && v[1]) || p.ptype || '', pkg: p.decal || '', x: p.x * k, y: p.y * k, rot: p.rot, side: p.mir ? 'bottom' : 'top' };
  });
}
function panelParts() { return panelPartsOf(variants.primary.model); }
// Mixed panels: every member design's parts, tagged with the design id so each
// board gets only the parts of its own design in the assembly XY.
function panelMixedParts() {
  const out = [], seen = new Set();
  for (const m of (panelSettings && panelSettings.members) || []) {
    if (seen.has(m.design)) continue;
    seen.add(m.design);
    const M = m.design === 'primary' ? variants.primary.model : panelDesignModel(m.design);
    for (const p of panelPartsOf(M)) out.push(Object.assign({ design: m.design }, p));
  }
  return out;
}
function panelMixedDesignNames() {
  const out = {};
  for (const m of (panelSettings && panelSettings.members) || []) {
    if (m.design in out) continue;
    const d = panelDesignById(m.design);
    if (d && d.title) out[m.design] = d.title;
  }
  return out;
}
