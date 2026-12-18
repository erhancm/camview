'use strict';
// app-odb-job.js — ODB++ job metadata: job root/units, layer types, matrix parsing/inference, step selection,
// step-and-repeat instances and transforms. Classic script; loaded before the other app-odb-*.js files.
// ======================= ODB++ =======================
// Reads the copper exactly as the CAD tool exported it (pours flooded, with clearances and thermals).
// files: Map of lower-case path inside the archive -> text. Coordinates are converted to the model units (mm per unit = unitMM).
function odbJobRoot(files) {
  for (const p of files.keys()) { const m = p.match(/^(.*?)matrix\/matrix$/); if (m) return m[1]; }
  for (const p of files.keys()) { const m = p.match(/^(.*?)steps\/[^/]+\//); if (m) return m[1]; }
  throw new Error('No ODB++ matrix or steps found: not an ODB++ job.');
}
// Features files omit UNITS in some exports (Cadence/Genesis jobs): take the
// job unit from misc/info or a step header, the ODB++ default being inches.
function odbJobUnits(files, root) {
  const grab = t => { const m = /^\s*UNITS\s*=\s*(MM|INCH)\b/im.exec(t || ''); return m ? (/^MM$/i.test(m[1]) ? 1 : 25.4) : 0; };
  const info = grab(files.get(root + 'misc/info'));
  if (info) return info;
  for (const p of files.keys()) if (p.startsWith(root + 'steps/') && /\/stephdr$/.test(p)) { const u = grab(files.get(p)); if (u) return u; }
  return 25.4;
}
// Layer TYPE of an ODB++ layer from its name, used only when matrix/matrix is absent.
function odbLayerType(name) {
  const n = String(name).toLowerCase();
  if (/^mb[-_]/.test(n)) return 'DOCUMENT';        // fabrication notes, drill charts
  if (/drill|(^|[^a-z])drl([^a-z]|$)/.test(n)) return 'DRILL';
  if (/^(smt|smb|f\.mask|b\.mask)$|solder_?mask|(^|_)mask(_|$)|mask_(top|bot)/.test(n)) return 'SOLDER_MASK';
  if (/^(spt|spb|f\.paste|b\.paste)$|solder_?paste|paste/.test(n)) return 'SOLDER_PASTE';
  if (/^(sst|ssb|f\.silkscreen|b\.silkscreen)$|silk/.test(n)) return 'SILK_SCREEN';
  if (/assy|assembly|^panel_/.test(n)) return 'ASSEMBLY';
  if (/^comp_|component/.test(n)) return 'COMPONENT';
  if (/rout|outline|edge\.cuts|(^|_)board(_|$)/.test(n)) return 'ROUT';
  if (/^(top|bottom|t|b)$|^(sig|signal|gnd|ground|pwr|power|mix|mixed|inner|in|l|layer)[_-]?\d+$/.test(n)) return 'SIGNAL';
  return 'DOCUMENT';
}
// Some exports ship every layer and EDA file but an empty/missing matrix. Infer
// the layer stack from steps/<step>/layers/*/features: numbered copper layers
// (sig3, gnd2, pwr11) sort by their number, top first and bottom last; other
// layers are placed above/below the copper by their name so their side is right.
function inferOdbMatrix(files, root) {
  const stepNames = [...new Set([...files.keys()].filter(p => p.startsWith(root + 'steps/')).map(p => p.slice(root.length + 6).split('/')[0]))].filter(Boolean);
  if (!stepNames.length) throw new Error('No steps/... files found: not an ODB++ job.');
  const layersOf = s => [...new Set([...files.keys()].filter(p => p.startsWith(root + 'steps/' + s + '/layers/') && p.endsWith('/features'))
    .map(p => p.slice((root + 'steps/' + s + '/layers/').length).split('/')[0]))];
  const step = stepNames.find(s => files.has(root + 'steps/' + s + '/profile')) || stepNames.find(s => files.has(root + 'steps/' + s + '/eda/data'))
    || stepNames.slice().sort((a, b) => layersOf(b).length - layersOf(a).length)[0];
  const names = layersOf(step);
  const cu = [], other = [];
  for (const n of names) { const type = odbLayerType(n); const l = { NAME: n.toUpperCase(), TYPE: type, CONTEXT: 'BOARD', POLARITY: 'POSITIVE' }; (type === 'SIGNAL' ? cu : other).push(l); }
  const num = n => { const m = /(\d+)$/.exec(n.NAME); return m ? +m[1] : null; };
  cu.sort((a, b) => {
    const rank = l => l.NAME.toLowerCase() === 'top' ? -1 : l.NAME.toLowerCase() === 'bottom' ? Infinity : (num(l) !== null ? num(l) : 1e6);
    return rank(a) - rank(b) || a.NAME.localeCompare(b.NAME);
  });
  for (const l of cu) if (/^(gnd|ground|pwr|power)/.test(l.NAME.toLowerCase())) l.TYPE = 'POWER_GROUND';
  const side = (l, re) => re.test(l.NAME.toLowerCase());
  const topOther = other.filter(l => side(l, /top$|^smt$|^spt$|^sst$|^f\./)), botOther = other.filter(l => !side(l, /top$|^smt$|^spt$|^sst$|^f\./) && side(l, /bot(?:tom)?$|^smb$|^spb$|^ssb$|^b\./));
  const rest = other.filter(l => !topOther.includes(l) && !botOther.includes(l));
  let row = 1;
  const layers = [];
  for (const l of [...topOther, ...cu, ...rest, ...botOther]) layers.push(Object.assign(l, { ROW: String(row++) }));
  return { layers, steps: [{ NAME: step }], inferred: true };
}
function parseOdbMatrix(text) {
  const layers = [], steps = [];
  for (const m of text.matchAll(/\b(LAYER|STEP)\s*\{([^}]*)\}/g)) {
    const o = {};
    for (const line of m[2].split(/\r?\n/)) { const kv = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/); if (kv) o[kv[1]] = kv[2]; }
    (m[1] === 'LAYER' ? layers : steps).push(o);
  }
  layers.sort((a, b) => (+a.ROW || 0) - (+b.ROW || 0));
  return { layers, steps };
}
// ODB++ symbols and features files: odb-features.js
const { odbStdSymbol, odbArc, odbArcInto, parseOdbFeatures } = OdbFeatures;
// Bounding box of one op. Called for every op of a large job: loops inline instead
// of an `add` closure per call.
function odbOpBB(op) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  if (op.rings) {
    const rings = op.rings;
    for (let k = 0; k < rings.length; k++) {
      const p = rings[k];
      for (let i = 0; i < p.length; i += 2) {
        const x = p[i], y = p[i + 1];
        if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y;
      }
    }
  } else {
    const p = op.pts, e = op.w / 2;
    for (let i = 0; i < p.length; i += 2) {
      const x = p[i], y = p[i + 1];
      if (x - e < x0) x0 = x - e; if (y - e < y0) y0 = y - e; if (x + e > x1) x1 = x + e; if (y + e > y1) y1 = y + e;
    }
  }
  return [x0, y0, x1, y1];
}
// Accumulate a bounding box into an existing one in place (null starts a copy).
function odbGrowBB(b, x) {
  if (!x) return b;
  if (!b) return x.slice();
  if (x[0] < b[0]) b[0] = x[0]; if (x[1] < b[1]) b[1] = x[1];
  if (x[2] > b[2]) b[2] = x[2]; if (x[3] > b[3]) b[3] = x[3];
  return b;
}
// The step to show. With panel (the default), a panel step (one that repeats other steps and that no
// step repeats) wins; otherwise the first step that has a profile.
const odbStepHdr = (files, root, s) => PanelExport.odbStepHeader(files.get(root + 'steps/' + s + '/stephdr'));
function odbStep(files, root, matrix, panel = true) {
  const stepNames = [...new Set([...files.keys()].filter(p => p.startsWith(root + 'steps/')).map(p => p.slice(root.length + 6).split('/')[0]))];
  if (panel) {
    const kids = new Set(), panels = [];
    for (const s of stepNames) { const r = odbStepHdr(files, root, s).repeats; if (r.length) { panels.push(s); for (const x of r) kids.add(String(x.NAME || '').toLowerCase()); } }
    const top = panels.find(s => !kids.has(s));
    if (top) return top;
  }
  if (matrix.inferred) return matrix.steps[0].NAME;
  const step = stepNames.find(s => matrix.steps.some(m => (m.NAME || '').toLowerCase() === s) && files.has(root + 'steps/' + s + '/profile')) || stepNames[0];
  if (!step) throw new Error('ODB++ job has no steps.');
  return step;
}
// The step and every copy of the steps it repeats (stephdr STEP-REPEAT: X/Y place the child's datum,
// ANGLE turns clockwise, MIRROR flips x first), depth first. Each: { step, m (child mm -> shown step mm,
// null for the step itself), tag (prefix for the copy's net and part names), leaf, angle (deg, ccw) }.
// A step-and-repeat grid comes straight from the stephdr text: NX and NY can each
// be a million, and every copy becomes an instance (plus a copy of its features).
// Real panels repeat tens of times; cap the total so a tiny job cannot hang or
// exhaust memory. Same idea as the Gerber parser's step-and-repeat refusal.
const ODB_MAX_COPIES = 4096;
const tooManyCopies = () => new Error('This ODB++ job repeats a step more than ' + ODB_MAX_COPIES.toLocaleString('en-US') + ' times. CAMView stopped there instead of running out of memory.');
function odbInstances(files, root, step) {
  const info = PanelExport.odbStepHeader(files.get(root + 'misc/info'));
  const unitsOf = h => /^MM$/i.test(h.UNITS || info.UNITS || 'INCH') ? 1 : 25.4;
  const has = s => [...files.keys()].some(p => p.startsWith(root + 'steps/' + s + '/'));
  // A hostile stephdr can put anything in a number field. Infinity or text
  // would turn every copy's transform into NaN (a blank panel); report it.
  const num = (v, d, field, stepName, where) => {
    if (v === undefined || String(v).trim() === '') return d;
    const x = +v;
    if (!Number.isFinite(x)) throw new Error('ODB++ step ' + String(stepName).toUpperCase() + ' has an invalid ' + field + (where ? ' in ' + where : '') + ': "' + String(v) + '".');
    return x;
  };
  const out = [];
  const walk = (s, m, tag, angle, depth) => {
    const h = odbStepHdr(files, root, s);
    out.push({ step: s, m, tag, angle, leaf: !h.repeats.length });
    if (depth > 3) return;
    const k = unitsOf(h);
    let n = 0;
    for (const r of h.repeats) {
      const c = String(r.NAME || '').toLowerCase();
      if (!c || c === s || !has(c)) continue;
      const ch = odbStepHdr(files, root, c), ck = unitsOf(ch);
      const rep = f => num(r[f], f === 'NX' || f === 'NY' ? 1 : 0, f, s, 'STEP-REPEAT');
      const nx = Math.max(1, Math.floor(rep('NX'))), ny = Math.max(1, Math.floor(rep('NY')));
      if (out.length + nx * ny > ODB_MAX_COPIES) throw tooManyCopies();
      const rx = rep('X'), ry = rep('Y'), rdx = rep('DX'), rdy = rep('DY'), ra = rep('ANGLE');
      const xd = num(ch.X_DATUM, 0, 'X_DATUM', c, 'stephdr'), yd = num(ch.Y_DATUM, 0, 'Y_DATUM', c, 'stephdr');
      const turn = mMul(mMul(mR(-ra), mS(/^YES$/i.test(r.MIRROR || '') ? -1 : 1, 1)), mT(-xd * ck, -yd * ck));
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const local = mMul(mT((rx + i * rdx) * k, (ry + j * rdy) * k), turn);
        walk(c, m ? mMul(m, local) : local, tag + 'Board_' + (++n) + '-', angle - ra, depth + 1);
      }
    }
  };
  walk(step, null, '', 0, 0);
  return out;
}
// A parsed feature moved into the shown step (a copy; the parse is shared by every copy)
function odbOpMove(op, m) {
  if (!m) return op;
  const o = Object.assign({}, op);
  o.bb = null; // transformed points need a fresh bounding box
  if (op.rings) o.rings = op.rings.map(r => mPts(m, r));
  if (op.pts) o.pts = mPts(m, op.pts);
  if (op.x !== undefined) [o.x, o.y] = mApply(m, op.x, op.y);
  return o;
}
const odbCopperLayers = matrix => matrix.layers.filter(l => l.CONTEXT === 'BOARD' && /^(SIGNAL|MIXED|POWER_GROUND)$/.test(l.TYPE));
