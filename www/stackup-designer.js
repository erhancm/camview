/* CAMView — stackup-designer: pure logic for the RF stackup configurator.
 *
 * Builds and edits PCB stackups, keeps the Board3DStackup shape (layers top
 * to bottom, copper numbered L1..Ln), validates them, imports/exports JSON
 * and sizes traces against the 2D cross-section solver (TraceSimCross /
 * TraceSim).
 *
 * No DOM, no dependencies. Classic script (window.StackupDesigner) and
 * require() in Node.
 */
(function (root, factory) {
  const req = n => (typeof require === 'function' ? require(n) : null);
  const safe = fn => { try { return fn(); } catch (e) { return null; } };
  const cross = root.TraceSimCross || safe(() => req('./trace-sim-cross.js'));
  const traceSim = root.TraceSim || safe(() => req('./trace-sim.js'));
  const su = root.Board3DStackup || safe(() => req('./board3d-stackup.js'));
  const materials = root.PCBMaterials || safe(() => req('./pcb-materials.js'));
  const api = factory(cross, traceSim, su, materials);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.StackupDesigner = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Cross, TraceSim, SU, PCBMaterials) {
  'use strict';

  const SCHEMA = 'camview.stackup';
  const SCHEMA_VERSION = 1;
  const OZ = (SU && SU.OZ) || { '0.5 oz': 0.0175, '1 oz': 0.035, '2 oz': 0.07 };
  const FR4 = { er: 4.4, tand: 0.02 };
  const DEFAULT_MASK = (SU && SU.MASK) ? Object.assign({}, SU.MASK) : { t: 0.0152, er: 3.8, tand: 0.02 };
  // The cross-section solve is expensive (about 0.4 s per microstrip at 0.5).
  // 0.5 is within ~0.3 % of the quality-1 answer, plenty for sizing traces.
  const DEFAULT_QUALITY = 0.5;
  const MAX_CACHE = 500;

  const round6 = x => Math.round(x * 1e6) / 1e6;
  const numStr = x => String(round6(x));
  const num = (v, d) => {
    const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
    return typeof n === 'number' && Number.isFinite(n) ? n : d;
  };
  const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
  const clone = v => JSON.parse(JSON.stringify(v));
  const slug = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'stackup';

  function weightOf(t) {
    for (const [w, mm] of Object.entries(OZ)) if (Math.abs(mm - t) < 1e-6) return w;
    return numStr(t) + ' mm';
  }

  // ---------- small internal stackup helpers ----------
  function inferKind(l) {
    if (l && (l.kind === 'copper' || l.kind === 'prepreg' || l.kind === 'core')) return l.kind;
    if (l && (l.copper === true || l.type === 'copper')) return 'copper';
    if (l && (l.kind === 'dielectric' || l.type === 'dielectric')) {
      return /core/i.test(String(l.material || l.name || '')) ? 'core' : 'prepreg';
    }
    const txt = String((l && (l.material || l.name)) || '');
    if (/core/i.test(txt)) return 'core';
    return 'prepreg';
  }
  function normMask(m) {
    if (m === null || m === false) return null;
    if (m === undefined) return Object.assign({}, DEFAULT_MASK);
    if (typeof m === 'number') return Object.assign({}, DEFAULT_MASK, { t: m });
    if (isObj(m)) return Object.assign({}, m, {
      t: num(m.t, DEFAULT_MASK.t), er: num(m.er, DEFAULT_MASK.er), tand: num(m.tand, DEFAULT_MASK.tand),
    });
    return Object.assign({}, DEFAULT_MASK);
  }
  function normCoverlay(c) {
    if (c === undefined || c === null || c === false) return null;
    const o = c === true ? {} : (isObj(c) ? c : {});
    return Object.assign({}, o, {
      t: num(o.t, 0.05), er: num(o.er ?? o.dk, 3.5), tand: num(o.tand ?? o.df, 0.02),
      material: o.material || 'Coverlay',
    });
  }

  // Renumber copper layers L1..Ln and give every layer a stable id.
  function renumber(s) {
    let n = 0;
    const dcount = { prepreg: 0, core: 0 };
    for (const l of s.layers) {
      if (l.kind === 'copper') {
        n++;
        l.index = n;
        l.id = 'cu-' + n;
        l.name = 'L' + n;
        l.weight = weightOf(l.t);
      } else {
        l.id = l.kind + '-' + (++dcount[l.kind]);
        l.name = l.kind === 'core' ? 'Core' : 'Prepreg';
      }
    }
    const last = s.layers.filter(l => l.kind === 'copper').pop();
    if (last) last.name = 'L' + n + (n === 1 ? ' top' : ' bottom');
    if (n > 1) {
      const first = s.layers.find(l => l.kind === 'copper');
      if (first) first.name = 'L1 top';
    }
    s.copper = n;
    s.layerCount = s.layers.length;
  }

  // ---------- normalize ----------
  // A forgiving clone: missing kinds/names/numbers are filled in, copper is
  // numbered L1..Ln, ids are made unique and the totals are recomputed. The
  // declared finished thickness is kept as `nominalThickness` when the layer
  // sum differs, so validation can still compare the two.
  function normalize(stackup) {
    if (!isObj(stackup) || !Array.isArray(stackup.layers) || !stackup.layers.length) {
      throw new Error('A stackup needs a non-empty layers array.');
    }
    const src = clone(stackup);
    const declaredT = num(src.nominalThickness ?? src.thickness, NaN);
    const declaredNominal = num(src.nominalThickness, NaN);

    const layers = src.layers.map((l, i) => {
      if (!isObj(l)) throw new Error('Layer ' + (i + 1) + ' is not an object.');
      const out = Object.assign({}, l);
      const kind = inferKind(l);
      out.kind = kind;
      delete out.type;
      delete out.copper;
      if (kind === 'copper') {
        out.t = num(out.t ?? out.thickness ?? out.thicknessMm, 0.035);
        delete out.er; delete out.tand; delete out.material;
        delete out.erFreq;
      } else {
        out.t = num(out.t ?? out.thickness ?? out.thicknessMm, 0.2);
        out.er = num(out.er ?? out.dk, FR4.er);
        out.tand = num(out.tand ?? out.df, FR4.tand);
        out.material = out.material || (kind === 'core' ? 'FR-4 core' : 'FR-4 prepreg');
        delete out.weight;
        delete out.index;
      }
      delete out.thickness; delete out.thicknessMm;
      return out;
    });

    const s = src;
    s.layers = layers;
    s.id = s.id !== undefined && s.id !== null && String(s.id).trim() ? String(s.id) : slug(s.name || 'stackup');
    s.name = s.name || s.id;
    s.fab = s.fab || 'custom';
    s.verified = s.verified === true;
    s.note = typeof s.note === 'string' ? s.note : '';
    s.erFreq = num(s.erFreq, 1) > 0 ? num(s.erFreq, 1) : 1;
    s.mask = normMask(s.mask);
    if (src.coverlay !== undefined) s.coverlay = normCoverlay(src.coverlay);
    renumber(s);

    const tTotal = s.layers.reduce((a, l) => a + l.t, 0);
    const tCu = s.layers.reduce((a, l) => a + (l.kind === 'copper' ? l.t : 0), 0);
    s.thickness = round6(tTotal);
    s.copperThickness = round6(tCu);
    s.dielectricThickness = round6(tTotal - tCu);
    if (Number.isFinite(declaredNominal) && Math.abs(declaredNominal - tTotal) > 1e-9) {
      s.nominalThickness = round6(declaredNominal);
    } else if (Number.isFinite(declaredT) && Math.abs(declaredT - tTotal) > 1e-9) {
      s.nominalThickness = round6(declaredT);
    } else {
      delete s.nominalThickness;
    }
    return s;
  }

  // ---------- structure (used by edits and validation) ----------
  function structureErrors(s) {
    const errors = [];
    if (!s.layers.length) { errors.push('Stackup has no layers.'); return errors; }
    const cu = s.layers.filter(l => l.kind === 'copper');
    if (!cu.length) errors.push('Stackup has no copper layers.');
    for (let i = 0; i < s.layers.length; i++) {
      const l = s.layers[i], n = i + 1;
      if (!(l.t > 0)) errors.push('Layer ' + n + ' (' + (l.name || l.kind) + ') has a non-positive thickness.');
      if (l.kind !== 'copper' && !(l.er > 1)) errors.push('Layer ' + n + ' (' + (l.name || l.kind) + ') has an invalid dielectric constant.');
      if (l.kind !== 'copper' && l.tand < 0) errors.push('Layer ' + n + ' (' + (l.name || l.kind) + ') has a negative loss tangent.');
    }
    if (cu.length >= 2) {
      if (s.layers[0].kind !== 'copper') errors.push('The top layer must be copper for a multi-layer stackup.');
      if (s.layers[s.layers.length - 1].kind !== 'copper') errors.push('The bottom layer must be copper for a multi-layer stackup.');
    }
    for (let i = 0; i < s.layers.length - 1; i++) {
      const a = s.layers[i], b = s.layers[i + 1];
      if (a.kind === 'copper' && b.kind === 'copper') {
        errors.push('Copper layers ' + (a.name || a.index) + ' and ' + (b.name || b.index) + ' are adjacent (no dielectric between them).');
      }
    }
    return errors;
  }
  function assertStructure(s, what) {
    const errors = structureErrors(s);
    if (errors.length) throw new Error(what + ' would make the stackup invalid: ' + errors[0]);
  }

  // ---------- materials / fromMaterial ----------
  function materialFromCatalog(cat, key) {
    if (!cat) return null;
    if (typeof cat === 'function') {
      try { const r = cat(key); if (isObj(r)) return r; } catch (e) { /* ignore */ }
      return null;
    }
    if (Array.isArray(cat)) {
      const nameKeys = m => {
        const names = new Set();
        for (const raw of [m.id, m.key, m.slug, m.name, m.label]) {
          if (raw === undefined || raw === null) continue;
          const v = String(raw).toLowerCase();
          names.add(v);
          names.add(slug(v));
          const parts = v.split(/\s+/);
          if (parts.length > 1) {
            // "Rogers RO4350B" should also answer to ro4350b / rogers-ro4350b
            names.add(parts[parts.length - 1]);
            names.add(slug(parts.slice(1).join(' ')));
          }
        }
        return names;
      };
      for (const m of cat) {
        if (!isObj(m)) continue;
        if (nameKeys(m).has(key)) return m;
      }
      return null;
    }
    if (isObj(cat)) {
      if (Object.prototype.hasOwnProperty.call(cat, key)) {
        const v = cat[key];
        if (isObj(v)) return v;
      }
      for (const k of Object.keys(cat)) {
        if (k.toLowerCase() === key && isObj(cat[k])) return cat[k];
        const m = cat[k];
        if (isObj(m) && m.name && String(m.name).toLowerCase() === key) return m;
      }
      if (cat.materials && cat.materials !== cat) return materialFromCatalog(cat.materials, key);
      if (cat.MATERIALS && cat.MATERIALS !== cat) return materialFromCatalog(cat.MATERIALS, key);
    }
    return null;
  }
  function resolveMaterial(id) {
    if (isObj(id)) id = id.id || id.key || id.name;
    const rawKey = String(id === undefined || id === null ? '' : id).trim();
    if (!rawKey) throw new Error('A material id is required.');
    const key = rawKey.toLowerCase();
    const candidates = [];
    if (PCBMaterials) {
      candidates.push(PCBMaterials.MATERIALS, PCBMaterials.materials, PCBMaterials.catalog,
        PCBMaterials.default && PCBMaterials.default.MATERIALS, PCBMaterials);
      for (const fn of ['getMaterial', 'get', 'byId', 'material']) {
        if (typeof PCBMaterials[fn] === 'function') {
          try { const r = PCBMaterials[fn](rawKey) || PCBMaterials[fn](key); if (isObj(r)) candidates.unshift(r); } catch (e) { /* ignore */ }
        }
      }
    }
    if (SU && SU.MATERIALS) candidates.push(SU.MATERIALS);
    let m = null;
    for (const c of candidates) { m = materialFromCatalog(c, key); if (m) break; }
    if (!m) throw new Error('Unknown material: ' + rawKey);
    const name = String(m.name || m.label || m.id || rawKey);
    const er = num(m.er ?? m.dk ?? m.dielectricConstant ?? m.Dk ?? m.epsilonR, NaN);
    const tand = num(m.tand ?? m.df ?? m.lossTangent ?? m.Df, NaN);
    if (!(er > 1)) throw new Error('Material ' + rawKey + ' has no valid dielectric constant.');
    if (!(tand >= 0)) throw new Error('Material ' + rawKey + ' has no valid loss tangent.');
    return {
      key: String(m.id || m.key || key).toLowerCase(), name, er, tand,
      thicknessMm: num(m.thicknessMm ?? m.thickness ?? m.standardThicknessMm, NaN),
      erFreq: num(m.erFreq ?? m.testFreqGHz ?? m.frequencyGHz, NaN), raw: m,
    };
  }

  // A symmetric build: prepreg on the outside, core inside, alternating out
  // from the centre where the copper count allows it. The dielectric shares
  // out what the copper leaves of thicknessMm.
  function fromMaterial(materialId, opts) {
    opts = opts || {};
    const mat = resolveMaterial(materialId);
    const copperLayers = Math.trunc(num(opts.copperLayers, 4));
    if (!(copperLayers >= 1) || copperLayers > 64) throw new Error('copperLayers must be between 1 and 64.');
    const thicknessMm = num(opts.thicknessMm, 1.6);
    const copperMm = num(opts.copperMm, 0.035);
    const innerCopperMm = num(opts.innerCopperMm, 0.0175);
    if (!(thicknessMm > 0)) throw new Error('thicknessMm must be positive.');
    if (!(copperMm > 0) || !(innerCopperMm > 0)) throw new Error('Copper thicknesses must be positive.');
    const er = num(opts.er, mat.er);
    const tand = num(opts.tand, mat.tand);
    if (!(er > 1)) throw new Error('Dielectric constant must be greater than 1.');
    if (!(tand >= 0)) throw new Error('Loss tangent must not be negative.');

    const totalCu = copperLayers === 1 ? copperMm : 2 * copperMm + (copperLayers - 2) * innerCopperMm;
    const budget = thicknessMm - totalCu;
    const d = copperLayers - 1;
    if (d > 0 && !(budget > 0.01)) {
      throw new Error('thicknessMm (' + numStr(thicknessMm) + ' mm) leaves no room for ' + d + ' dielectric layer(s) after ' + numStr(totalCu) + ' mm of copper.');
    }

    // symmetric kinds, alternating prepreg/core from the outside in
    const kinds = [];
    if (d === 1) kinds.push('core');
    else for (let i = 0; i < d; i++) {
      const k = Math.min(i, d - 1 - i);
      kinds.push(k % 2 === 0 ? 'prepreg' : 'core');
    }
    const weights = kinds.map(k => (k === 'core' ? 3 : 1));
    const wSum = weights.reduce((a, b) => a + b, 0);
    const dT = kinds.map((k, i) => round6(budget * weights[i] / wSum));
    // keep the dielectric sum exact and the build symmetric
    let rem = round6(budget - dT.reduce((a, b) => a + b, 0));
    if (Math.abs(rem) > 0) {
      const midL = Math.floor((d - 1) / 2);
      if (d % 2 === 1) dT[midL] += rem;
      else { dT[midL] += rem / 2; dT[midL + 1] += rem / 2; }
    }

    const layers = [];
    if (copperLayers === 1) {
      layers.push({ kind: 'copper', t: copperMm, weight: weightOf(copperMm) });
      if (budget > 0) {
        layers.push({ kind: 'core', t: round6(budget), er, tand, material: mat.name + ' core' });
      }
    }
    for (let i = 0; i < copperLayers; i++) {
      if (copperLayers === 1) break;
      const outer = i === 0 || i === copperLayers - 1;
      const t = outer ? copperMm : innerCopperMm;
      layers.push({ kind: 'copper', t, weight: weightOf(t) });
      if (i < d) {
        const kind = kinds[i];
        layers.push({
          kind, t: dT[i], er, tand,
          material: mat.name + (kind === 'core' ? ' core' : ' prepreg'),
        });
      }
    }

    let mask;
    const coverlay = normCoverlay(opts.coverlay);
    if (opts.mask === undefined) {
      mask = coverlay ? null : Object.assign({}, DEFAULT_MASK);
    } else {
      mask = normMask(opts.mask);
    }

    const name = opts.name || (mat.name + ' ' + copperLayers + '-layer ' + numStr(thicknessMm) + ' mm');
    const s = {
      id: opts.id !== undefined ? String(opts.id) : ('mat-' + slug(mat.name) + '-' + copperLayers + 'l-' + numStr(thicknessMm)),
      fab: opts.fab || 'custom',
      name,
      copper: copperLayers,
      thickness: thicknessMm,
      verified: opts.verified === true,
      note: typeof opts.note === 'string' ? opts.note : (
        'Symmetric ' + mat.name + ' build: ' + copperLayers + ' copper layers, outer ' + numStr(copperMm)
        + ' mm, inner ' + numStr(innerCopperMm) + ' mm, dielectrics sharing ' + numStr(budget)
        + ' mm of the ' + numStr(thicknessMm) + ' mm laminate (Dk ' + er + ', Df ' + tand + ' at 1 GHz).'),
      erFreq: num(opts.erFreq, Number.isFinite(mat.erFreq) ? mat.erFreq : 1),
      mask,
      layers,
    };
    if (coverlay) s.coverlay = coverlay;
    if (opts.edgePlating !== undefined) s.edgePlating = opts.edgePlating === true;
    return normalize(s);
  }

  // ---------- layer editing (immutable) ----------
  function copperIndexOf(s, index) {
    // index is the copper number L1..Ln (1-based); also accept 'L2' / 'cu-2'.
    let n = index;
    if (typeof n === 'string') {
      const m = n.match(/(\d+)/);
      n = m ? Number(m[1]) : NaN;
    }
    n = Math.trunc(Number(n));
    if (!Number.isFinite(n) || n < 1 || n > s.copper) throw new Error('No copper layer ' + index + ' in a ' + s.copper + '-copper stackup.');
    let seen = 0;
    for (let i = 0; i < s.layers.length; i++) if (s.layers[i].kind === 'copper' && ++seen === n) return i;
    throw new Error('No copper layer ' + index + '.');
  }
  function defaultInnerCopper(s) {
    const cu = s.layers.filter(l => l.kind === 'copper');
    if (cu.length >= 3) {
      const inner = cu.slice(1, -1);
      return round6(inner.reduce((a, l) => a + l.t, 0) / inner.length);
    }
    return 0.0175;
  }
  function dielectricDefaults(prev, next, opts) {
    const src = (prev && prev.kind !== 'copper') ? prev : ((next && next.kind !== 'copper') ? next : null);
    const er = num(opts && opts.er, src ? src.er : FR4.er);
    const tand = num(opts && opts.tand, src ? src.tand : FR4.tand);
    const srcMat = src && src.material ? String(src.material) : '';
    let material = (opts && opts.material) || (srcMat
      ? srcMat.replace(/\b(core|prepreg)\b/gi, 'prepreg')
      : 'FR-4 prepreg');
    if (!/\bprepreg\b/i.test(material)) material = material + ' prepreg';
    return { er, tand, material };
  }

  function addCopper(stackup, at) {
    const s = normalize(stackup);
    let opts = {};
    if (isObj(at)) { opts = at; at = opts.at; }
    let pos = at === undefined || at === null ? s.layers.length : Math.trunc(Number(at));
    if (!Number.isFinite(pos)) pos = s.layers.length;
    pos = Math.max(0, Math.min(s.layers.length, pos));
    const prev = pos > 0 ? s.layers[pos - 1] : null;
    const next = pos < s.layers.length ? s.layers[pos] : null;
    const t = num(opts.t ?? opts.copperMm, defaultInnerCopper(s));
    if (!(t > 0)) throw new Error('Copper thickness must be positive.');
    const dd = dielectricDefaults(prev, next, opts.dielectric || opts);
    const dt = num((opts.dielectric && opts.dielectric.t) ?? opts.dielectricT, 0.1);
    if (!(dt > 0)) throw new Error('Dielectric thickness must be positive.');
    const mkDiel = () => ({ kind: 'prepreg', t: dt, er: dd.er, tand: dd.tand, material: dd.material });
    const ins = [];
    if (prev && prev.kind === 'copper') ins.push(mkDiel());
    ins.push({ kind: 'copper', t, weight: weightOf(t) });
    if (next && next.kind === 'copper') ins.push(mkDiel());
    s.layers.splice(pos, 0, ...ins);
    const out = normalize(s);
    assertStructure(out, 'addCopper');
    return out;
  }

  function removeCopper(stackup, index) {
    const s = normalize(stackup);
    const pos = copperIndexOf(s, index);
    if (s.copper <= 1) throw new Error('Cannot remove the last copper layer.');
    const before = s.copper;
    s.layers.splice(pos, 1);
    while (s.layers.length && s.layers[0].kind !== 'copper') s.layers.shift();
    if (before > 2) {
      while (s.layers.length && s.layers[s.layers.length - 1].kind !== 'copper') s.layers.pop();
    }
    const out = normalize(s);
    assertStructure(out, 'removeCopper');
    return out;
  }

  function addDielectric(stackup, at, patch) {
    const s = normalize(stackup);
    if (isObj(at)) { patch = at; at = patch.at; }
    patch = patch || {};
    const kind = patch.kind === 'core' ? 'core' : 'prepreg';
    const t = num(patch.t ?? patch.thicknessMm, 0.1);
    if (!(t > 0)) throw new Error('Dielectric thickness must be positive.');
    const er = num(patch.er ?? patch.dk, FR4.er);
    const tand = num(patch.tand ?? patch.df, FR4.tand);
    if (!(er > 1)) throw new Error('Dielectric constant must be greater than 1.');
    if (!(tand >= 0)) throw new Error('Loss tangent must not be negative.');
    const layer = {
      kind, t, er, tand,
      material: patch.material || (kind === 'core' ? 'FR-4 core' : 'FR-4 prepreg'),
    };
    let pos;
    if (at === undefined || at === null) {
      // insert next to the dielectric nearest the centre
      let best = -1, bd = Infinity;
      for (let i = 1; i < s.layers.length; i++) {
        if (s.layers[i].kind === 'copper') continue;
        if (s.layers[i - 1].kind === 'copper') {
          const dist = Math.abs(i - s.layers.length / 2);
          if (dist < bd) { bd = dist; best = i; }
        }
      }
      pos = best >= 0 ? best : s.layers.length;
    } else {
      pos = Math.trunc(Number(at));
      if (!Number.isFinite(pos)) pos = s.layers.length;
      pos = Math.max(0, Math.min(s.layers.length, pos));
    }
    if (s.copper >= 2) pos = Math.max(1, Math.min(s.layers.length - 1, pos));
    else if (s.layers.length && s.layers[0].kind === 'copper') pos = Math.max(1, pos);
    s.layers.splice(pos, 0, layer);
    const out = normalize(s);
    assertStructure(out, 'addDielectric');
    return out;
  }

  function removeDielectric(stackup, i) {
    const s = normalize(stackup);
    const idx = Math.trunc(Number(i));
    if (!Number.isFinite(idx) || idx < 0 || idx >= s.layers.length) return s;
    if (s.layers[idx].kind === 'copper') return s;
    const trial = clone(s);
    trial.layers.splice(idx, 1);
    // never leave two coppers face to face or a dielectric hanging outside
    if (structureErrors(normalize(trial)).length) return s;
    return normalize(trial);
  }

  function moveLayer(stackup, from, to) {
    const s = normalize(stackup);
    const n = s.layers.length;
    const a = Math.trunc(Number(from)), b = Math.trunc(Number(to));
    if (!Number.isFinite(a) || !Number.isFinite(b) || a < 0 || a >= n || b < 0 || b >= n) {
      throw new Error('moveLayer indices out of range (0..' + (n - 1) + ').');
    }
    if (a === b) return s;
    const [layer] = s.layers.splice(a, 1);
    s.layers.splice(b, 0, layer);
    // A raw reorder can put two coppers face to face; that is reported by
    // validate() rather than silently repaired here.
    return normalize(s);
  }

  function setLayer(stackup, i, patch) {
    const s = normalize(stackup);
    const idx = Math.trunc(Number(i));
    if (!Number.isFinite(idx) || idx < 0 || idx >= s.layers.length) throw new Error('Layer index out of range.');
    if (!isObj(patch)) throw new Error('setLayer needs a patch object.');
    const l = s.layers[idx];
    if (patch.t !== undefined && !(num(patch.t, NaN) > 0)) throw new Error('Layer thickness must be positive.');
    if (patch.er !== undefined && !(num(patch.er, NaN) > 1)) throw new Error('Dielectric constant must be greater than 1.');
    if (patch.tand !== undefined && !(num(patch.tand, NaN) >= 0)) throw new Error('Loss tangent must not be negative.');
    if (patch.kind !== undefined && !['copper', 'prepreg', 'core'].includes(patch.kind)) throw new Error('Unknown layer kind: ' + patch.kind);
    const kind = patch.kind || l.kind;
    const next = Object.assign({}, l, patch, { kind });
    if (kind === 'copper') { delete next.er; delete next.tand; delete next.material; }
    else { delete next.weight; delete next.index; }
    if (patch.weight && OZ[patch.weight] !== undefined && patch.t === undefined) next.t = OZ[patch.weight];
    s.layers[idx] = next;
    const out = normalize(s);
    assertStructure(out, 'setLayer');
    return out;
  }

  // Mirror the top half onto the bottom half. The layer count is kept (the
  // centre layer, when there is one, stays put); the total thickness follows
  // the layers actually present afterwards.
  function symmetric(stackup) {
    const s = normalize(stackup);
    const n = s.layers.length;
    if (n < 3) return s;
    const half = Math.floor(n / 2);
    const top = s.layers.slice(0, half);
    const rev = clone(top).reverse();
    if (n % 2 === 1) {
      s.layers = [...top, s.layers[half], ...rev];
    } else {
      s.layers = [...top, ...rev];
      // An even layer count can put two coppers face to face at the centre;
      // put a thin dielectric between them so the result is still a build.
      if (s.layers[half - 1].kind === 'copper' && s.layers[half].kind === 'copper') {
        const near = s.layers.find(l => l.kind !== 'copper') || { er: FR4.er, tand: FR4.tand, material: 'FR-4 prepreg' };
        const t = near.t > 0 ? Math.min(near.t, 0.1) : 0.1;
        s.layers.splice(half, 0, {
          kind: 'prepreg', t, er: near.er, tand: near.tand,
          material: String(near.material || 'FR-4 prepreg').replace(/\bcore\b/gi, 'prepreg'),
        });
      }
    }
    const out = normalize(s);
    assertStructure(out, 'symmetric');
    return out;
  }

  // ---------- symmetry / summary / validate ----------
  function isSymmetric(s, tTol, erTol) {
    tTol = tTol ?? 1e-6; erTol = erTol ?? 1e-3;
    const L = s.layers, n = L.length;
    for (let i = 0; i < Math.floor(n / 2); i++) {
      const a = L[i], b = L[n - 1 - i];
      if (a.kind !== b.kind) return false;
      if (Math.abs(a.t - b.t) > tTol) return false;
      if (a.kind !== 'copper') {
        if (Math.abs(a.er - b.er) > erTol) return false;
        if (Math.abs(a.tand - b.tand) > 1e-4) return false;
      }
    }
    return true;
  }

  function validate(stackup, opts) {
    opts = opts || {};
    const fr = opts.fabRules || opts;
    const errors = [], warnings = [];
    const errCodes = [], warnCodes = [];
    const err = (code, msg) => { errors.push(msg); errCodes.push(code); };
    const warn = (code, msg) => { warnings.push(msg); warnCodes.push(code); };
    let s;
    try { s = normalize(stackup); } catch (e) {
      err('layers', e.message);
      return { ok: false, valid: false, errors, warnings, symmetric: false, codes: { errors: errCodes, warnings: warnCodes } };
    }
    for (const e of structureErrors(s)) {
      const code = /adjacent/i.test(e) ? 'copper-adjacent' : /no copper/i.test(e) ? 'no-copper'
        : /thickness/i.test(e) ? 'thickness-positive' : /dielectric constant/i.test(e) ? 'er'
          : /loss tangent/i.test(e) ? 'tand' : /top layer|bottom layer/i.test(e) ? 'outer-copper' : 'structure';
      err(code, e);
    }
    if (s.copper < 2) {
      err('two-copper', 'At least two copper layers are needed for a reference plane.');
    }
    if (!isSymmetric(s)) warn('asymmetric', 'Stackup is not symmetrical about its centre; expect warpage and check the fab build.');

    // dielectric total against the nominal board thickness
    const nominal = num(fr.nominalThicknessMm, num(s.nominalThickness, s.thickness));
    if (nominal > 0) {
      const tol = num(fr.thicknessToleranceMm, Math.max(0.05, nominal * num(fr.thicknessTolerancePct, 0.01)));
      const diff = s.thickness - nominal;
      if (Math.abs(diff) > tol + 1e-9) {
        const msg = 'Layer total ' + numStr(s.thickness) + ' mm differs from the nominal ' + numStr(nominal)
          + ' mm by ' + numStr(Math.abs(diff)) + ' mm (tolerance ' + numStr(tol) + ' mm).';
        if (fr.strictThickness === true) err('thickness-mismatch', msg); else warn('thickness-mismatch', msg);
      }
    }

    const minPP = num(fr.minPrepregMm ?? fr.minPrepreg ?? fr.minPrePregMm, 0.1);
    const minDiel = num(fr.minDielectricMm, 0.05);
    const minCu = num(fr.minCopperMm, 0);
    s.layers.forEach((l, i) => {
      if (l.kind === 'copper') {
        if (minCu > 0 && l.t < minCu - 1e-9) {
          warn('thin-copper', 'Copper layer ' + l.name + ' (' + numStr(l.t) + ' mm) is below the fab minimum of ' + numStr(minCu) + ' mm.');
        }
        return;
      }
      if (l.t < minDiel - 1e-9) {
        warn('thin-dielectric', (l.kind === 'core' ? 'Core' : 'Prepreg') + ' at layer ' + (i + 1) + ' is only ' + numStr(l.t) + ' mm.');
      }
      if (l.kind === 'prepreg' && l.t < minPP - 1e-9) {
        warn('thin-prepreg', 'Prepreg at layer ' + (i + 1) + ' is ' + numStr(l.t) + ' mm, below the usual ' + numStr(minPP) + ' mm minimum; check for resin starvation.');
      }
    });

    if (s.mask) {
      if (!(s.mask.t > 0)) err('mask', 'Solder mask thickness must be positive.');
      if (!(s.mask.er > 1)) err('mask', 'Solder mask dielectric constant must be greater than 1.');
    }
    if (s.coverlay) {
      if (!(s.coverlay.t > 0)) err('coverlay', 'Coverlay thickness must be positive.');
      if (!(s.coverlay.er > 1)) err('coverlay', 'Coverlay dielectric constant must be greater than 1.');
    }
    // fabrication rules on layer count
    const minLayers = num(fr.minLayers, 0), maxLayers = num(fr.maxLayers, 0);
    if (minLayers > 0 && s.copper < minLayers) err('layer-count', 'Stackup has ' + s.copper + ' copper layers; the fab minimum is ' + minLayers + '.');
    if (maxLayers > 0 && s.copper > maxLayers) err('layer-count', 'Stackup has ' + s.copper + ' copper layers; the fab maximum is ' + maxLayers + '.');

    // edge plating: a build without it is fine, but flag that it is unspecified
    const edge = s.edgePlating === true || (s.plating && (s.plating.edge === true || s.plating.edgePlating === true));
    if (!edge && fr.edgePlating !== false && fr.requireEdgePlating !== false && fr.ignoreEdgePlating !== true) {
      warn('edge-plating', 'Edge plating is not specified; confirm castellated/edge-plated features with the fab before ordering.');
    }
    if (fr.requireEdgePlating === true && !edge) {
      err('edge-plating', 'This fab rule requires edge plating, but the stackup has none.');
    }

    return { ok: errors.length === 0, valid: errors.length === 0, errors, warnings, symmetric: isSymmetric(s), codes: { errors: errCodes, warnings: warnCodes } };
  }

  function stackupSummary(stackup) {
    const s = normalize(stackup);
    const v = validate(s);
    const sym = isSymmetric(s);
    const impedanceReady = s.copper >= 2 && v.errors.length === 0 && structureErrors(s).length === 0;
    return {
      id: s.id, name: s.name, fab: s.fab,
      thickness: s.thickness, nominalThickness: s.nominalThickness ?? s.thickness,
      copper: s.copper, layers: s.layers.length,
      symmetric: sym, impedanceReady,
      warnings: v.warnings.slice(), errors: v.errors.slice(),
    };
  }

  // ---------- JSON ----------
  function exportJson(stackup, opts) {
    opts = opts || {};
    const s = normalize(stackup);
    const v = validate(s, opts);
    if (!v.ok && !opts.allowInvalid) throw new Error('Cannot export an invalid stackup: ' + v.errors.join(' '));
    const payload = { schema: SCHEMA, schemaVersion: SCHEMA_VERSION, stackup: s };
    return opts.pretty === false ? JSON.stringify(payload) : JSON.stringify(payload, null, 2);
  }
  function importJson(text, opts) {
    opts = opts || {};
    let obj;
    try { obj = typeof text === 'string' ? JSON.parse(text) : clone(text); } catch (e) { throw new Error('Invalid stackup JSON: ' + e.message); }
    if (!isObj(obj)) throw new Error('Invalid stackup JSON: expected an object.');
    let raw, version = SCHEMA_VERSION;
    if (isObj(obj.stackup)) {
      raw = obj.stackup;
      version = num(obj.schemaVersion ?? obj.version, SCHEMA_VERSION);
    } else if (Array.isArray(obj.layers)) {
      raw = obj;
      version = num(obj.schemaVersion ?? obj.version, SCHEMA_VERSION);
    } else if (isObj(obj.stack)) {
      raw = obj.stack;
      version = num(obj.schemaVersion ?? obj.version, SCHEMA_VERSION);
    } else {
      throw new Error('Invalid stackup JSON: no stackup found.');
    }
    if (obj.schema !== undefined && obj.schema !== SCHEMA && obj.schema !== 'camview.stackup.v1') {
      throw new Error('Unsupported stackup schema: ' + obj.schema);
    }
    if (version > SCHEMA_VERSION) throw new Error('Unsupported stackup schema version: ' + version);
    const s = normalize(raw);
    const v = validate(s, opts);
    if ((!v.ok || opts.strict === true) && !opts.allowInvalid) {
      throw new Error('Invalid stackup JSON: ' + (v.errors.length ? v.errors.join(' ') : v.warnings.join(' ')));
    }
    return s;
  }

  // ---------- impedance: cross-section solve ----------
  const crossCache = new Map();
  const LINE_TYPES = {
    microstrip: 'microstrip', 'coated-microstrip': 'microstrip', 'embedded-microstrip': 'microstrip',
    'inverted-microstrip': 'microstrip', 'edge-coupled-microstrip': 'microstrip',
    'edge-coupled-coated-microstrip': 'microstrip', 'differential-microstrip': 'microstrip',
    stripline: 'stripline', 'asymmetric-stripline': 'stripline', 'offset-stripline': 'stripline',
    'edge-coupled-stripline': 'stripline', 'broadside-coupled-stripline': 'stripline',
    'differential-stripline': 'stripline',
    cpwg: 'cpwg', gcpw: 'cpwg', 'grounded-cpw': 'cpwg', 'conductor-backed-cpw': 'cpwg',
    cpw: 'cpwg', slotline: 'cpwg', auto: null,
  };
  function mapLineType(type) {
    if (type === undefined || type === null || type === '' || String(type).toLowerCase() === 'auto') return null;
    const t = String(type).toLowerCase();
    if (!Object.prototype.hasOwnProperty.call(LINE_TYPES, t)) {
      throw new Error('Unknown transmission-line type: ' + type + ' (use microstrip, stripline or cpwg).');
    }
    return LINE_TYPES[t];
  }
  function copperPositions(stack) {
    const out = [];
    stack.layers.forEach((l, i) => { if (l.kind === 'copper') out.push({ i, layer: l, index: l.index ?? out.length + 1 }); });
    return out;
  }
  function dielectricBetween(stack, posA, posB) {
    let t = 0, ert = 0, tt = 0;
    for (let i = posA + 1; i < posB; i++) {
      const l = stack.layers[i];
      if (l.kind === 'copper') continue;
      t += l.t; ert += l.t * (l.er ?? FR4.er); tt += l.t * (l.tand ?? FR4.tand);
    }
    if (!(t > 0)) return { t: 0.1, er: FR4.er, tand: FR4.tand };
    return { t, er: ert / t, tand: tt / t };
  }
  function designToStackIndex(designLayer, designMax, stackCu) {
    if (designMax <= 1) return 1;
    if (designLayer === 1) return 1;
    if (designLayer === designMax) return stackCu;
    return Math.min(Math.max(designLayer, 2), Math.max(2, stackCu - 1));
  }
  function designLayerFromStack(stackIndex, stackCu, designMax) {
    if (stackIndex === 1) return 1;
    if (stackIndex === stackCu && designMax > 1) return designMax;
    if (stackIndex < designMax) return stackIndex;
    return null;
  }
  // Fallback geometry builder when trace-sim is not loaded (same shape as
  // TraceSim.layerSpec) so the library still works with only TraceSimCross.
  function localLayerSpec(stackup, designLayer, designMax, widthMm) {
    const cu = copperPositions(stackup);
    if (!cu.length) throw new Error('The stackup has no copper layers.');
    if (designMax <= 1) throw new Error('A single-sided board has no reference plane to form a transmission line.');
    const si = designToStackIndex(designLayer, designMax, cu.length);
    const cur = cu[si - 1];
    if (!cur) throw new Error('The stackup has no copper layer for design layer ' + designLayer + '.');
    const t = cur.layer.t;
    const mask = stackup.mask && (designLayer === 1 || designLayer === designMax)
      ? { t: stackup.mask.t, er: stackup.mask.er } : undefined;
    const isTop = designLayer === 1, isBottom = designLayer === designMax && designMax > 1;
    const f0 = (stackup.erFreq ?? 1) * 1e9;
    if (isTop || isBottom) {
      const other = isTop ? cu[si] : cu[si - 2];
      if (!other) throw new Error('Design layer ' + designLayer + ' has no reference plane in the stackup.');
      const d = dielectricBetween(stackup, Math.min(cur.i, other.i), Math.max(cur.i, other.i));
      const refIdx = isTop ? si + 1 : si - 1;
      return {
        type: 'microstrip', designLayer, stackIndex: si, name: 'L' + designLayer,
        referenceLayer: designLayerFromStack(refIdx, cu.length, designMax),
        referenceName: other.layer.name || ('L' + refIdx),
        w: widthMm, h: d.t, t, er: d.er, tand: d.tand, f0, mask, side: isTop ? 'top' : 'bottom',
      };
    }
    const above = cu[si - 2], below = cu[si];
    if (!above || !below) throw new Error('Inner layer ' + designLayer + ' needs copper planes on both sides.');
    const dAbove = dielectricBetween(stackup, above.i, cur.i);
    const dBelow = dielectricBetween(stackup, cur.i, below.i);
    return {
      type: 'stripline', designLayer, stackIndex: si, name: 'L' + designLayer,
      referenceLayer: designLayerFromStack(si - 1, cu.length, designMax),
      referenceName: (above.layer.name || ('L' + (si - 1))) + ' / ' + (below.layer.name || ('L' + (si + 1))),
      w: widthMm, hBelow: dBelow.t, hAbove: dAbove.t, t,
      er: (dAbove.t * dAbove.er + dBelow.t * dBelow.er) / (dAbove.t + dBelow.t),
      erBelow: dBelow.er, erAbove: dAbove.er,
      tand: (dAbove.t * dAbove.tand + dBelow.t * dBelow.tand) / (dAbove.t + dBelow.t),
      f0, mask: undefined,
    };
  }
  function localApplyType(spec, mapped, gapMm) {
    const out = Object.assign({}, spec);
    if (!mapped) return out;
    if (mapped === 'stripline') {
      if (out.hAbove == null) { out.hAbove = out.h ?? 0.2; out.hBelow = out.h ?? 0.2; }
      out.erAbove = out.erAbove ?? out.er; out.erBelow = out.erBelow ?? out.er;
      out.type = 'stripline';
      delete out.mask;
    } else if (mapped === 'cpwg') {
      out.type = 'cpwg';
      out.h = out.h ?? out.hBelow ?? 0.2;
      const g = Number(gapMm);
      out.gap = Number.isFinite(g) && g > 0 ? g : (Number(out.gap) > 0 ? +out.gap : 0.2);
    } else {
      out.type = 'microstrip';
      out.h = out.h ?? out.hBelow ?? 0.2;
    }
    return out;
  }
  function makeSpec(s, designLayer, widthMm, type, gapMm) {
    const designMax = s.copper;
    if (!(designLayer >= 1) || designLayer > designMax) {
      throw new Error('designLayer must be between 1 and ' + designMax + '.');
    }
    if (!(widthMm > 0)) throw new Error('widthMm must be positive.');
    let spec;
    if (TraceSim && typeof TraceSim.layerSpec === 'function') spec = TraceSim.layerSpec(s, designLayer, designMax, widthMm);
    else spec = localLayerSpec(s, designLayer, designMax, widthMm);
    const mapped = mapLineType(type);
    const natural = spec.type;
    if (mapped && mapped !== natural) {
      if (TraceSim && typeof TraceSim.applyLineOverride === 'function') {
        spec = TraceSim.applyLineOverride(spec, { lineType: mapped, lineParams: { gap: gapMm } });
      } else {
        spec = localApplyType(spec, mapped, gapMm);
      }
    } else if (mapped === 'cpwg' && num(gapMm, 0) > 0) {
      spec = Object.assign({}, spec, { gap: gapMm });
    }
    return spec;
  }

  function geometryKey(spec, quality) {
    return JSON.stringify([
      spec.type, round6(spec.w), round6(spec.t),
      round6(spec.h ?? spec.hBelow ?? 0), round6(spec.hAbove ?? 0),
      round6(spec.er ?? 0), round6(spec.erBelow ?? spec.er ?? 0), round6(spec.erAbove ?? spec.er ?? 0),
      spec.mask ? [round6(spec.mask.t), round6(spec.mask.er)] : null,
      round6(spec.gap ?? 0), quality,
    ]);
  }

  function solveCross(s, designLayer, widthMm, gapMm, type, quality) {
    const q = num(quality, DEFAULT_QUALITY);
    const spec = makeSpec(s, designLayer, widthMm, type, gapMm);
    const key = geometryKey(spec, q);
    const hit = crossCache.get(key);
    if (hit) return Object.assign({}, hit);
    let cross;
    if (TraceSim && typeof TraceSim.crossSection === 'function') {
      cross = TraceSim.crossSection(spec, { quality: q });
    } else if (Cross) {
      if (spec.type === 'stripline') {
        cross = Cross.stripline({ w: spec.w, t: spec.t, hBelow: spec.hBelow, hAbove: spec.hAbove, erBelow: spec.erBelow ?? spec.er, erAbove: spec.erAbove ?? spec.er, quality: q });
      } else if (spec.type === 'cpwg') {
        cross = Cross.cpwg({ w: spec.w, gap: spec.gap ?? 0.2, h: spec.h, t: spec.t, er: spec.er, mask: spec.mask, quality: q });
      } else {
        cross = Cross.microstrip({ w: spec.w, h: spec.h, t: spec.t, er: spec.er, mask: spec.mask, quality: q });
      }
    } else {
      throw new Error('No cross-section solver available (TraceSimCross / TraceSim not loaded).');
    }
    if (!cross || !(cross.Z0 > 0)) throw new Error('The cross-section solve did not return an impedance.');
    const res = {
      z0: cross.Z0, Z0: cross.Z0, epsEff: cross.epsEff, delayPsMm: cross.delayPsMm,
      type: spec.type, widthMm, tMm: spec.t, er: spec.er, tand: spec.tand, f0: spec.f0,
      h: spec.type === 'stripline' ? (spec.hAbove + spec.t + spec.hBelow)
        : (spec.h ?? spec.hBelow ?? 0),
      gap: spec.gap ?? null,
      mask: spec.mask || null,
      designLayer, referenceLayer: spec.referenceLayer ?? null, referenceName: spec.referenceName ?? null,
      quality: q,
    };
    if (crossCache.size >= MAX_CACHE) crossCache.delete(crossCache.keys().next().value);
    crossCache.set(key, res);
    return Object.assign({}, res);
  }

  function impedanceSolve(opts) {
    opts = opts || {};
    const s = normalize(opts.stackup);
    const designLayer = Math.trunc(num(opts.designLayer, 1));
    const widthMm = num(opts.widthMm, NaN);
    if (!(widthMm > 0)) throw new Error('impedanceSolve needs a positive widthMm.');
    return solveCross(s, designLayer, widthMm, opts.gapMm, opts.type, opts.quality);
  }

  // Hammerstad-Jensen microstrip impedance, used only to seed the bisection
  // bracket so the expensive 2D solve is called a handful of times.
  function hammerstadZ(w, h, t, er) {
    const u = w / h;
    const a = 1 + Math.log((Math.pow(u, 4) + Math.pow(u / 52, 2)) / (Math.pow(u, 4) + 0.432)) / 49
      + Math.log(1 + Math.pow(u / 18.1, 3)) / 18.7;
    const b = 0.564 * Math.pow((er - 0.9) / (er + 3), 0.053);
    const ee = (er + 1) / 2 + (er - 1) / 2 * Math.pow(1 + 10 / u, -a * b);
    const we = u + (t / h) / Math.PI * Math.log(1 + 4 * Math.E / ((t / h) * Math.pow(Math.cosh(Math.sqrt(6.517 * u)), 2)));
    return 120 * Math.PI / (Math.sqrt(ee) * (we + 1.393 + 0.667 * Math.log(we + 1.444)));
  }
  function estimateWidth(spec, targetZ) {
    if (spec.type === 'microstrip' && spec.h > 0 && spec.t > 0) {
      let lo = 0.001, hi = Math.max(100 * spec.h, 20);
      for (let i = 0; i < 80; i++) {
        const mid = (lo + hi) / 2;
        const z = hammerstadZ(mid, spec.h, spec.t, spec.er);
        if (z > targetZ) lo = mid; else hi = mid;
      }
      return (lo + hi) / 2;
    }
    if (spec.type === 'stripline') {
      const b = (spec.hBelow + spec.hAbove + spec.t);
      return Math.max(0.02, b * 0.35);
    }
    if (spec.type === 'cpwg') {
      return Math.max(0.02, (spec.h ?? 0.2) * 0.8);
    }
    return Math.max(0.02, (spec.h ?? spec.hBelow ?? 0.2));
  }

  // Bisection for the width that gives targetZ, seeded with the Hammerstad
  // estimate. All 2D solves go through solveCross (and its cache).
  function findWidth(opts) {
    opts = opts || {};
    const s = normalize(opts.stackup);
    const designLayer = Math.trunc(num(opts.designLayer, 1));
    const targetZ = num(opts.targetZ, 50);
    const tol = num(opts.tol, 0.1);
    const q = num(opts.quality, DEFAULT_QUALITY);
    if (!(targetZ > 0)) throw new Error('targetZ must be positive.');
    if (!(tol > 0)) throw new Error('tol must be positive.');
    const gapMm = opts.gapMm, type = opts.type;
    const probe = makeSpec(s, designLayer, 1, type, gapMm);
    let calls = 0;
    const evalW = w => { calls++; return solveCross(s, designLayer, w, gapMm, type, q); };
    const est = estimateWidth(probe, targetZ);
    let low = Math.max(0.0005, est * 0.6);
    let high = Math.max(low * 1.2, est * 1.5);
    let rLow = evalW(low), rHigh = evalW(high);
    let guard = 0;
    while (rLow.z0 < targetZ && low > 0.0002 && guard++ < 24) {
      low = low * 0.5; rLow = evalW(low);
    }
    guard = 0;
    while (rHigh.z0 > targetZ && high < 400 && guard++ < 24) {
      high = high * 1.8; rHigh = evalW(high);
    }
    if (rLow.z0 < targetZ) {
      // even the narrowest trace is below the target impedance
      return { widthMm: low, z0: rLow.z0, epsEff: rLow.epsEff, delayPsMm: rLow.delayPsMm, iterations: 0, converged: false, targetZ, tol, calls, reason: 'targetZ too high for this stackup' };
    }
    if (rHigh.z0 > targetZ) {
      return { widthMm: high, z0: rHigh.z0, epsEff: rHigh.epsEff, delayPsMm: rHigh.delayPsMm, iterations: 0, converged: false, targetZ, tol, calls, reason: 'targetZ too low for this stackup' };
    }

    let iterations = 0, converged = false;
    let best = rLow, bestW = low, bestErr = Math.abs(rLow.z0 - targetZ);
    if (Math.abs(rHigh.z0 - targetZ) < bestErr) { best = rHigh; bestW = high; bestErr = Math.abs(rHigh.z0 - targetZ); }
    const MAX_ITER = 48;
    let a = low, b = high;
    while (iterations < MAX_ITER) {
      const mid = (a + b) / 2;
      const r = evalW(mid);
      iterations++;
      const e = Math.abs(r.z0 - targetZ);
      if (e < bestErr) { best = r; bestW = mid; bestErr = e; }
      if (e <= tol) { converged = true; break; }
      if (r.z0 > targetZ) a = mid; else b = mid;
      if (b - a < 1e-5) break;
    }
    return {
      widthMm: bestW, z0: best.z0, epsEff: best.epsEff, delayPsMm: best.delayPsMm,
      iterations, converged, targetZ, tol, calls, error: bestErr,
    };
  }

  // Chart data. By default the range is a width range in mm (wMin/wMax, or
  // zMin/zMax when they are plainly widths); if zMin/zMax are in ohms (both
  // >= 5) they are treated as an impedance range and each point is solved
  // with findWidth. Rows are always ordered by ascending width.
  function sweepWidth(opts) {
    opts = opts || {};
    const s = normalize(opts.stackup);
    const designLayer = Math.trunc(num(opts.designLayer, 1));
    const samples = Math.max(2, Math.trunc(num(opts.samples, 12)));
    const gapMm = opts.gapMm, type = opts.type, tol = opts.tol;
    const wMinOpt = opts.wMin ?? opts.minWidth ?? opts.widthMin;
    const wMaxOpt = opts.wMax ?? opts.maxWidth ?? opts.widthMax;
    let mode = 'width';
    let a, b;
    if (Number.isFinite(+wMinOpt) && Number.isFinite(+wMaxOpt)) {
      a = +wMinOpt; b = +wMaxOpt;
    } else if (Number.isFinite(+opts.zMin) && Number.isFinite(+opts.zMax)) {
      if (+opts.zMin >= 5 && +opts.zMax > +opts.zMin && (opts.zIsWidth !== true)) {
        mode = 'impedance';
        a = +opts.zMin; b = +opts.zMax;
      } else {
        a = +opts.zMin; b = +opts.zMax;
      }
    } else {
      a = 0.1; b = 3;
    }
    const rows = [];
    if (mode === 'impedance') {
      for (let i = 0; i < samples; i++) {
        const targetZ = a + (b - a) * i / (samples - 1);
        const r = findWidth({ stackup: s, designLayer, targetZ, type, gapMm, tol: tol ?? 0.1, quality: opts.quality });
        rows.push({
          targetZ, widthMm: r.widthMm, z0: r.z0, Z0: r.z0, epsEff: r.epsEff,
          delayPsMm: r.delayPsMm, iterations: r.iterations, converged: r.converged,
          x: r.widthMm, y: r.z0,
        });
      }
      rows.sort((p, q) => p.widthMm - q.widthMm);
      rows.forEach(r => { r.x = r.widthMm; r.y = r.z0; });
    } else {
      let lo = Math.min(a, b), hi = Math.max(a, b);
      if (!(lo > 0)) lo = 0.001;
      if (!(hi > lo)) hi = lo * 2;
      for (let i = 0; i < samples; i++) {
        const w = lo + (hi - lo) * i / (samples - 1);
        const r = solveCross(s, designLayer, w, gapMm, type, opts.quality);
        rows.push({
          widthMm: w, z0: r.z0, Z0: r.z0, epsEff: r.epsEff, delayPsMm: r.delayPsMm,
          type: r.type, x: w, y: r.z0,
        });
      }
    }
    const out = rows;
    out.points = out;
    out.widthMm = out.map(r => r.widthMm);
    out.z0 = out.map(r => r.z0);
    out.mode = mode;
    out.designLayer = designLayer;
    out.stackupId = s.id;
    return out;
  }

  // ---------- UI rows ----------
  function stackupVariants(input, opts) {
    opts = opts || {};
    let list;
    if (typeof input === 'string') {
      const counts = Array.isArray(opts.copperLayers) ? opts.copperLayers : [2, 4, 6];
      const base = Object.assign({}, opts); delete base.copperLayers;
      list = counts.map(n => fromMaterial(input, Object.assign({}, base, { copperLayers: n })));
    } else if (Array.isArray(input)) {
      list = input;
    } else if (input && Array.isArray(input.layers)) {
      list = [input];
    } else {
      throw new Error('stackupVariants needs a stackup, an array of stackups or a material id.');
    }
    return list.map(st => {
      const s = normalize(st);
      const sum = stackupSummary(s);
      return {
        id: s.id, name: s.name, fab: s.fab, verified: s.verified,
        copper: sum.copper, layers: sum.layers, layerCount: sum.layers,
        thickness: sum.thickness, nominalThickness: sum.nominalThickness,
        symmetric: sum.symmetric, impedanceReady: sum.impedanceReady,
        warnings: sum.warnings, designs: s.layers.filter(l => l.kind === 'copper').map(l => l.name),
        stackup: s,
      };
    });
  }

  function total(stackup) {
    if (!stackup || !Array.isArray(stackup.layers)) return 0;
    return round6(stackup.layers.reduce((a, l) => a + (Number(l.t) || 0), 0));
  }

  return {
    SCHEMA, SCHEMA_VERSION, DEFAULT_QUALITY,
    fromMaterial, normalize,
    addCopper, removeCopper, addDielectric, removeDielectric, moveLayer, setLayer, symmetric,
    stackupSummary, summary: stackupSummary, validate,
    importJson, exportJson,
    impedanceSolve, findWidth, sweepWidth,
    stackupVariants, total,
    // exposed for tests/UI
    isSymmetric, weightOf, resolveMaterial, hammerstadZ,
  };
});
