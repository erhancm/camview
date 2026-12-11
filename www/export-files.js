/* CAMView — the export window's file model: which layers go out, under what names.
 *
 * Gerber output: one row per output file (the source files, or the files a
 * conversion wrote), each classified like the viewer does (X2 FileFunction,
 * job file, filename). The user picks rows and renames them; autoNames()
 * proposes names in a common convention.
 * ODB++ output: one row per matrix layer; odbFilter() takes layers out of a job.
 *
 * Pure data in / data out: no DOM. Loaded as a classic script
 * (window.ExportFiles) and via require() in the Node tests.
 */
(function (root, factory) {
  const req = n => (typeof require === 'function' ? require(n) : null);
  const api = factory(root.Gerber || req('./gerber.js'), root.PanelExport || req('./panel-export.js'));
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ExportFiles = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (G, PE) {
  'use strict';
  const baseName = n => String(n || '').replace(/\\/g, '/').split('/').pop();
  const asText = d => (typeof d === 'string' ? d : d instanceof Uint8Array ? new TextDecoder().decode(d) : String(d || ''));
  const SIDE_WORD = { top: 'Top', bottom: 'Bottom', inner: 'Inner' };

  function label(r) {
    const s = SIDE_WORD[r.side] || '';
    switch (r.kind) {
      case 'copper': return r.side === 'inner' ? 'Inner ' + (r.idx - 1) + ' copper' : s + ' copper';
      case 'mask': return s + ' soldermask';
      case 'silk': return s + ' silkscreen';
      case 'paste': return s + ' paste';
      case 'outline': return 'Board outline';
      case 'drill': return r.plated === false ? 'Drill, non-plated' : r.plated === true ? 'Drill, plated' : 'Drill';
      case 'rout': return 'Rout / mill';
      case 'assembly': return s + ' assembly';
      case 'component': return s + ' components';
      default: return r.name || 'Other';
    }
  }

  // X2 file attributes from the header (%TF.FileFunction,…*%), enough to classify a file.
  function tfAttrs(text) {
    const a = {};
    for (const m of asText(text).slice(0, 40000).matchAll(/%TF\.?([A-Za-z]+),([^*%]*)\*?%/g)) if (!(m[1] in a)) a[m[1]] = m[2];
    return a;
  }

  // entries [{ name, text }] -> { rows, jobs }. rows: one per non-job file, copper numbered top to bottom.
  function gerberRows(entries) {
    const jobs = [], jobMap = {}, rows = [];
    for (const e of entries) if (typeof e.text === 'string' && G.fileKind(e.name, e.text) === 'job') { jobs.push(e); Object.assign(jobMap, G.parseJob(e.text).map); }
    for (const e of entries) {
      if (jobs.includes(e)) continue;
      const kind = typeof e.text === 'string' ? G.fileKind(e.name, e.text) : 'other';
      const r = { id: e.name, src: e.name, out: baseName(e.name) };
      if (kind === 'excellon') Object.assign(r, { kind: 'drill', plated: G.classifyFile(e.name, null, null).plated !== false });
      else if (kind === 'gerber') {
        const info = G.classifyFile(e.name, tfAttrs(e.text), jobMap[baseName(e.name).toLowerCase()] || jobMap[String(e.name).replace(/\\/g, '/').toLowerCase()], e.text);
        Object.assign(r, { kind: info.kind || 'other', side: info.side || '', order: info.order, name: info.kind === 'other' ? String(info.name || baseName(e.name)) : '' });
        if (r.kind === 'drill') r.plated = info.plated !== false;
      } else Object.assign(r, { kind: 'file', name: baseName(e.name) });
      rows.push(r);
    }
    const copper = rows.filter(r => r.kind === 'copper').sort((a, b) => (a.order || 0) - (b.order || 0) || String(a.src).localeCompare(String(b.src)));
    copper.forEach((r, i) => { r.idx = i + 1; r.side = copper.length === 1 ? (r.side === 'bottom' ? 'bottom' : 'top') : i === 0 ? 'top' : i === copper.length - 1 ? 'bottom' : 'inner'; });
    for (const r of rows) if (r.kind !== 'copper' && !['top', 'bottom'].includes(r.side)) r.side = /(^|[\/_.-])b(ot|ottom)?[-_.]/i.test(r.src) ? 'bottom' : ['mask', 'silk', 'paste', 'assembly', 'component'].includes(r.kind) ? 'top' : '';
    rows.forEach(r => { r.label = label(r); r.count = copper.length; });
    const rank = r => ({ copper: 0, mask: 1, silk: 2, paste: 3, outline: 4, drill: 5 }[r.kind] ?? 6);
    const sideRank = r => (r.side === 'top' ? 0 : r.side === 'inner' ? 1 : 2);
    rows.sort((a, b) => rank(a) - rank(b) || (a.kind === 'copper' ? a.idx - b.idx : sideRank(a) - sideRank(b)) || (b.plated === true) - (a.plated === true) || String(a.src).localeCompare(String(b.src)));
    return { rows, jobs };
  }

  // Name conventions for autoNames: Protel/Altium extensions, KiCad suffixes, plain words.
  const SCHEMES = {
    protel: { name: 'Protel / Altium (.GTL, .GBL…)', of(r) {
      const t = r.side === 'bottom' ? 'B' : 'T';
      switch (r.kind) {
        case 'copper': return r.side === 'inner' ? '.G' + (r.idx - 1) : r.side === 'bottom' ? '.GBL' : '.GTL';
        case 'mask': return '.G' + t + 'S';
        case 'silk': return '.G' + t + 'O';
        case 'paste': return '.G' + t + 'P';
        case 'outline': return '.GKO';
        case 'drill': return r.plated === false ? '-NPTH.DRL' : '-PTH.DRL';
        case 'assembly': return '-assembly-' + (r.side === 'bottom' ? 'bottom' : 'top') + '.gbr';
        case 'component': return '-components-' + (r.side === 'bottom' ? 'bottom' : 'top') + '.gbr';
        default: return null;
      }
    } },
    kicad: { name: 'KiCad (-F_Cu.gbr…)', of(r) {
      const f = r.side === 'bottom' ? 'B_' : 'F_';
      switch (r.kind) {
        case 'copper': return r.side === 'inner' ? '-In' + (r.idx - 1) + '_Cu.gbr' : '-' + f + 'Cu.gbr';
        case 'mask': return '-' + f + 'Mask.gbr';
        case 'silk': return '-' + f + 'Silkscreen.gbr';
        case 'paste': return '-' + f + 'Paste.gbr';
        case 'outline': return '-Edge_Cuts.gbr';
        case 'drill': return r.plated === false ? '-NPTH.drl' : '-PTH.drl';
        case 'assembly': return '-' + f + 'Fab.gbr';
        case 'component': return '-' + f + 'Components.gbr';
        default: return null;
      }
    } },
    plain: { name: 'Descriptive (-copper-top.gbr…)', of(r) {
      const s = r.side === 'bottom' ? 'bottom' : 'top';
      switch (r.kind) {
        case 'copper': return r.side === 'inner' ? '-copper-inner' + (r.idx - 1) + '.gbr' : '-copper-' + s + '.gbr';
        case 'mask': return '-soldermask-' + s + '.gbr';
        case 'silk': return '-silkscreen-' + s + '.gbr';
        case 'paste': return '-paste-' + s + '.gbr';
        case 'outline': return '-outline.gbr';
        case 'drill': return r.plated === false ? '-drill-nonplated.drl' : '-drill-plated.drl';
        case 'assembly': return '-assembly-' + s + '.gbr';
        case 'component': return '-components-' + s + '.gbr';
        default: return null;
      }
    } },
  };
  const safe = s => String(s || '').replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '');
  // The prefix every automatic name starts with: the base name made safe.
  const prefix = base => safe(base) || 'board';
  // A name stored as '*rest' is the prefix + rest, so it follows a new base name.
  const expandName = (n, base) => (typeof n === 'string' && n[0] === '*' ? prefix(base) + n.slice(1) : n);
  // rows -> { id: name } for every row; files without a role keep their name, prefixed with the base.
  function autoNames(rows, base, scheme) {
    const S = SCHEMES[scheme] || SCHEMES.protel, b = prefix(base), out = {}, used = new Set();
    // a source name that already starts with the base (a converted job's layers) is not prefixed twice
    const own = r => { let s = safe(String(r.name || r.out).replace(/\.[^.]*$/, '')); while (s.toLowerCase().startsWith(b.toLowerCase())) s = s.slice(b.length).replace(/^[-_.]+/, ''); return s || 'layer'; };
    for (const r of rows) {
      const suf = S.of(r);
      let n = suf ? b + suf : (r.kind === 'file' ? r.out : b + '-' + own(r) + (/\.[^.]+$/.exec(r.out) || ['.gbr'])[0]);
      let c = n, i = 2;
      while (used.has(c.toLowerCase())) c = n.replace(/(\.[^.]*)?$/, '-' + (i++) + '$1');
      used.add(c.toLowerCase());
      out[r.id] = c;
    }
    return out;
  }
  // A file name the user typed, made safe for an archive: no folders, no control or reserved characters.
  const cleanName = n => baseName(String(n || '').trim()).replace(/[\x00-\x1f<>:"|?*]+/g, '_');
  // rows + sel { off: { id: true }, names: { id: name } } -> the output name of each kept row, de-duplicated.
  function outNames(rows, sel) {
    const off = (sel && sel.off) || {}, names = (sel && sel.names) || {}, out = {}, used = new Set();
    for (const r of rows) {
      if (off[r.id]) continue;
      const n = cleanName(names[r.id]) || r.out;
      let c = n, i = 2;
      while (used.has(c.toLowerCase())) c = n.replace(/(\.[^.]*)?$/, '-' + (i++) + '$1');
      used.add(c.toLowerCase());
      out[r.id] = c;
    }
    return out;
  }
  // A Gerber job file for the files that go out, under their new names; null when it cannot be read.
  function rewriteJob(text, names) {
    let j;
    try { j = JSON.parse(text); } catch (e) { return null; }
    if (Array.isArray(j.FilesAttributes)) {
      const by = new Map(Object.entries(names).map(([id, n]) => [baseName(id).toLowerCase(), n]));
      j.FilesAttributes = j.FilesAttributes.filter(f => f && by.has(baseName(f.Path).toLowerCase())).map(f => Object.assign({}, f, { Path: by.get(baseName(f.Path).toLowerCase()) }));
    }
    return JSON.stringify(j, null, 2) + '\n';
  }
  // The board's Gerber files as chosen: [{ name, data }] under dir, with the job files rewritten to match.
  function gerberFiles(entries, sel, dir = '') {
    const { rows, jobs } = gerberRows(entries), names = outNames(rows, sel), by = new Map(entries.map(e => [e.name, e]));
    const files = rows.filter(r => names[r.id]).map(r => ({ name: dir + names[r.id], data: by.get(r.id).text }));
    for (const j of jobs) { const t = rewriteJob(j.text, names); if (t) files.push({ name: dir + baseName(j.name), data: t }); }
    return files;
  }

  // ---------- ODB++ ----------
  const odbRoot = files => { for (const p of files.keys()) { const m = /^(.*?)matrix\/matrix$/.exec(p); if (m) return m[1]; } return null; };
  const ODB_KIND = { SIGNAL: 'copper', POWER_GROUND: 'copper', MIXED: 'copper', SOLDER_MASK: 'mask', SILK_SCREEN: 'silk', SOLDER_PASTE: 'paste', DRILL: 'drill', ROUT: 'rout', COMPONENT: 'component' };
  // files: Map path -> text/bytes of an ODB++ job. One row per matrix layer, in matrix order.
  // Copper layers are fixed: drill spans and components refer to them by name.
  function odbRows(files) {
    const root = odbRoot(files);
    if (root === null) return [];
    const mx = PE.odbMatrix(asText(files.get(root + 'matrix/matrix')));
    const copper = mx.layers.filter(l => ODB_KIND[l.TYPE] === 'copper' && l.CONTEXT === 'BOARD');
    const rowsC = copper.map(l => +l.ROW), first = Math.min(...rowsC), last = Math.max(...rowsC);
    return mx.layers.map(l => {
      const doc = PE.odbDocRole(l);
      let kind = ODB_KIND[l.TYPE] || (doc ? doc[0] : l.TYPE === 'DOCUMENT' ? 'doc' : 'other');
      if (l.CONTEXT !== 'BOARD' && kind === 'copper') kind = 'doc';
      const idx = kind === 'copper' ? copper.indexOf(l) + 1 : 0;
      const side = doc ? doc[1] : kind === 'copper' ? (idx === 1 ? 'top' : idx === copper.length ? 'bottom' : 'inner')
        : /^comp_\+_bot/i.test(l.NAME) ? 'bottom' : /^comp_\+_top/i.test(l.NAME) ? 'top' : +l.ROW < first ? 'top' : +l.ROW > last ? 'bottom' : '';
      const r = { id: l.NAME, out: l.NAME, kind, side, idx, name: l.NAME, type: l.TYPE, context: l.CONTEXT, fixed: kind === 'copper', keepName: kind === 'copper' || kind === 'component', plated: kind === 'drill' ? !/np|non.?plat/i.test(l.NAME) : undefined };
      r.label = ['doc', 'other'].includes(kind) ? l.NAME : label(r);
      return r;
    });
  }
  // A copy of the job without the layers in off ({ NAME: true }): matrix entries and layer folders.
  function odbFilter(files, off) {
    const root = odbRoot(files), drop = new Set(Object.keys(off || {}).filter(k => off[k]).map(k => k.toLowerCase()));
    if (root === null || !drop.size) return files;
    const mxText = asText(files.get(root + 'matrix/matrix'));
    const kept = PE.odbMatrix(mxText).layers.filter(l => !drop.has(String(l.NAME).toLowerCase()));
    const rowOf = new Map(kept.map((l, i) => [String(l.NAME).toLowerCase(), i + 1]));
    const text = mxText.replace(/\bLAYER\s*\{[^}]*\}[ \t]*\r?\n?/g, b => {
      const nm = (/^\s*NAME\s*=\s*(.*?)\s*$/m.exec(b.slice(b.indexOf('{') + 1)) || [])[1];
      const k = String(nm || '').toLowerCase();
      if (drop.has(k)) return '';
      return b.replace(/^(\s*ROW\s*=\s*)\d+/m, (_, p) => p + rowOf.get(k));
    });
    const out = new Map();
    for (const [p, v] of files) {
      if (p === root + 'matrix/matrix') { out.set(p, text); continue; }
      const m = /^steps\/[^/]+\/layers\/([^/]+)\//.exec(p.slice(root.length));
      if (m && p.startsWith(root) && drop.has(m[1].toLowerCase())) continue;
      out.set(p, v);
    }
    return out;
  }

  // An ODB++ layer name: upper case in the matrix, lower case as a folder; letters, digits and _ + - . only.
  const odbName = s => String(s || '').trim().toLowerCase().replace(/[^a-z0-9_+.-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 64);
  // The names to use: { OLD: new } for the rows that may be renamed, without clashes
  // (a name already taken, or given twice, keeps the old one; the clashes are returned).
  function odbNames(rows, names) {
    const want = new Map(), out = {}, clash = [];
    for (const r of rows) { const nm = odbName(names && names[r.id]); if (!r.keepName && nm && nm !== String(r.name).toLowerCase()) want.set(r.id, nm); }
    const taken = new Set(rows.filter(r => !want.has(r.id)).map(r => String(r.name).toLowerCase()));
    for (const [id, nm] of want) { if (taken.has(nm)) clash.push(id); else { taken.add(nm); out[id] = nm; } }
    // a refused rename keeps its old name: undo a rename that took it
    for (const id of clash) for (const [k, v] of Object.entries(out)) if (v === String(id).toLowerCase()) { delete out[k]; clash.push(k); }
    return { names: out, clash };
  }
  // A copy of the job with layers renamed ({ OLD: new }): matrix NAME (and START/END_NAME) and layer folders.
  function odbRename(files, names) {
    const root = odbRoot(files), map = new Map(Object.entries(names || {}).filter(([, v]) => v).map(([k, v]) => [k.toLowerCase(), odbName(v)]));
    if (root === null || !map.size) return files;
    const mxText = asText(files.get(root + 'matrix/matrix'));
    // inside LAYER blocks only: a step of the same name keeps its name
    const text = mxText.replace(/\bLAYER\s*\{[^}]*\}/g, b => b.replace(/^(\s*(?:NAME|START_NAME|END_NAME)\s*=\s*)(.*?)(\s*)$/gm, (all, p, v, t) => {
      const n = map.get(v.toLowerCase());
      return n ? p + n.toUpperCase() + t : all;
    }));
    const out = new Map();
    for (const [p, v] of files) {
      if (p === root + 'matrix/matrix') { out.set(p, text); continue; }
      const m = p.startsWith(root) && /^(steps\/[^/]+\/layers\/)([^/]+)(\/.*)$/.exec(p.slice(root.length));
      const n = m && map.get(m[2].toLowerCase());
      out.set(n ? root + m[1] + n + m[3] : p, v);
    }
    return out;
  }

  return { odbName, odbNames, odbRename, gerberRows, prefix, expandName, autoNames, outNames, cleanName, rewriteJob, gerberFiles, odbRows, odbFilter, odbRoot, tfAttrs, label, SCHEMES };
});
