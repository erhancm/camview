/* CAMView — the export window's layer map: which design layers go into which output file.
 *
 * Inputs are the design's layers (export-files.js rows: Gerber files, or the
 * matrix layers of an ODB++ job). Outputs are the files (Gerber) or layers
 * (ODB++) that are written, each with a role: top copper, bottom paste,
 * plated drill, a custom layer… Links join them: an input may go to several
 * outputs, an output may combine several inputs; an input without a link is
 * not exported, an output without one is not written.
 *
 * The automatic map has one output per recognised input, in its own role;
 * an input whose role is not known stays unassigned (the operator assigns it).
 *
 * map = { outs: [{ id, kind, side, plated, ord, name }], links: [[inputId, outputId]], known: [inputId] }
 *
 * Writing: an output from one input in the same kind of file is that file,
 * unchanged, or with its role (X2 FileFunction, job file entry, ODB++ matrix
 * type and side) set to the output's; an output that combines inputs, or
 * crosses Gerber and drill, is written anew from their objects.
 *
 * Pure data in / data out: no DOM. Loaded as a classic script
 * (window.ExportMap) and via require() in the Node tests.
 */
(function (root, factory) {
  const req = n => (typeof require === 'function' ? require(n) : null);
  const api = factory(root.Gerber || req('./gerber.js'), root.PanelExport || req('./panel-export.js'), root.PanelConvert || req('./panel-convert.js'), root.ExportFiles || req('./export-files.js'));
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ExportMap = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (G, PE, PC, EF) {
  'use strict';
  const baseName = n => String(n || '').replace(/\\/g, '/').split('/').pop();
  const lc = s => String(s || '').toLowerCase();
  const SIDE_RANK = { top: 0, inner: 1, bottom: 2 };
  const FAB = ['copper', 'mask', 'silk', 'paste', 'outline', 'drill', 'rout', 'assembly', 'component', 'file'];

  // ---------- roles ----------
  // The role an input has on its own, or null when it is not recognised.
  function roleOf(r) {
    if (FAB.includes(r.kind)) {
      const o = { kind: r.kind, side: r.side || '' };
      if (r.kind === 'copper') o.ord = r.idx;
      if (r.kind === 'drill') o.plated = r.plated !== false;
      if (r.kind === 'file') o.name = r.name || baseName(r.id);
      return o;
    }
    if (PE.isMfrInfo(r.name || r.id)) return { kind: 'doc', side: '', name: r.name || baseName(r.id) };
    return null;
  }
  const sameRole = (r, o) => {
    const a = roleOf(r);
    if (!a || a.kind !== o.kind) return false;
    if (o.kind === 'copper') return r.idx === o.idx;
    if (o.kind === 'drill') return a.plated === (o.plated !== false);
    if (['doc', 'other', 'file', 'outline', 'rout'].includes(o.kind)) return true;
    return (a.side || 'top') === (o.side || 'top');
  };
  const roleKey = o => [o.kind, o.side || '', o.kind === 'drill' ? (o.plated !== false ? 'p' : 'n') : '', o.kind === 'copper' && o.side === 'inner' ? o.ord : '', ['other', 'doc'].includes(o.kind) ? lc(o.name) : ''].join(':');

  function label(o) {
    if (o.kind === 'other') return o.name || 'Custom layer';
    if (o.kind === 'doc') return 'Fabrication notes' + (o.name && !/^fab/i.test(o.name) ? ' (' + o.name + ')' : '');
    if (o.kind === 'file') return o.name || 'File';
    if (o.kind === 'copper' && o.side === 'inner' && !o.idx) return 'Inner copper';
    const own = OWN[o.own] || OWN[o.kind];
    if (own) return own.label;
    return EF.label(o);
  }

  // The roles offered for a new output: the usual fabrication set, those not yet present first.
  function catalog(format, outs) {
    const S = ['top', 'bottom'], list = [];
    if (format === 'gerber') {
      list.push({ kind: 'copper', side: 'top' }, { kind: 'copper', side: 'inner' }, { kind: 'copper', side: 'bottom' });
    }
    for (const k of ['mask', 'silk', 'paste']) for (const s of S) list.push({ kind: k, side: s });
    if (format === 'gerber') {
      list.push({ kind: 'outline', side: '' }, { kind: 'drill', side: '', plated: true }, { kind: 'drill', side: '', plated: false });
      for (const s of S) list.push({ kind: 'assembly', side: s });
    }
    list.push({ kind: 'doc', side: '', name: 'Fabrication notes' });
    const has = new Set((outs || []).map(o => roleKey(Object.assign({}, o, { ord: undefined }))));
    return list.map(o => Object.assign(o, {
      label: o.kind === 'copper' && o.side === 'inner' ? 'Inner copper (one more)' : label(o),
      missing: !(o.kind === 'copper' && o.side === 'inner') && o.kind !== 'doc' && !has.has(roleKey(o)),
    }));
  }

  // ---------- the map ----------
  function defaultMap(rows, off) {
    const outs = [], links = [];
    for (const r of rows) {
      const ro = roleOf(r);
      if (!ro || (off && off[r.id] && !r.fixed)) continue;
      outs.push(Object.assign({ id: r.id }, ro));
      links.push([r.id, r.id]);
    }
    return { outs, links, known: rows.map(r => r.id) };
  }
  // The stored map, brought up to date with the rows: links to inputs that are gone dropped,
  // new recognised inputs given their own output, fixed inputs (ODB++ copper) always in place.
  function resolve(rows, stored, off) {
    if (!stored || !Array.isArray(stored.outs)) return defaultMap(rows, off);
    const ids = new Set(rows.map(r => r.id)), known = new Set(stored.known || []);
    const outs = stored.outs.map(o => Object.assign({}, o)), oid = new Set(outs.map(o => o.id));
    const links = (stored.links || []).filter(([i, o]) => ids.has(i) && oid.has(o));
    const add = r => {
      const ro = roleOf(r);
      if (!ro) return;
      let id = r.id; while (oid.has(id)) id += '+';
      outs.push(Object.assign({ id }, ro)); oid.add(id); links.push([r.id, id]);
    };
    for (const r of rows) {
      if (!known.has(r.id)) { add(r); continue; }
      if (r.fixed && !links.some(([i, o]) => i === r.id && outs.find(q => q.id === o && q.kind === r.kind))) add(r);
    }
    return { outs, links, known: rows.map(r => r.id) };
  }
  // The outputs with their inputs (rows), copper numbered top to bottom, labels and default names.
  function outputs(rows, map) {
    const byId = new Map(rows.map(r => [r.id, r]));
    const O = map.outs.map(o => Object.assign({}, o, { ins: map.links.filter(l => l[1] === o.id).map(l => byId.get(l[0])).filter(Boolean) }));
    const cu = O.filter(o => o.kind === 'copper').sort((a, b) => SIDE_RANK[a.side || 'top'] - SIDE_RANK[b.side || 'top'] || (a.ord || 0) - (b.ord || 0));
    cu.forEach((o, i) => { o.idx = i + 1; });
    for (const o of O) {
      o.count = cu.length;
      o.label = label(o);
      // its own name: a single input in its own role keeps the input's name
      const one = o.ins.length === 1 ? o.ins[0] : null;
      o.out = one && (o.kind === 'file' || sameRole(one, o)) ? one.out : '';
    }
    return O;
  }
  // The links an input has, and whether a link may be made (ODB++ copper and the like stay as they are).
  function canLink(format, row, out) {
    if (format !== 'odb') return true;
    const fixed = k => ['copper', 'drill', 'rout', 'component'].includes(k);
    if (fixed(out.kind) || fixed(row.kind)) return row.id === out.id;
    return true;
  }

  // ---------- panel parts ----------
  // What a panel export adds to the output files, as panel layers of their own: each one is one kind
  // of thing in one kind of file, and goes to the files of that kind it is linked to.
  // outline: the panel edge on every fabrication file (the routed contour on the outline of a milled
  // panel); fidpad: the fiducials' copper pads; fidmask: their solder-mask openings; hole: the panel's
  // own holes in the drill files (tooling holes, mouse bites, drilled cut-outs); holepad: the copper
  // pads of its plated holes (outer copper); holemask: their mask openings; text: the panel texts on
  // silkscreen; balance: the copper thieving on the copper layers; bmask: its solder-mask openings;
  // vcut: the V-score lines; mill: the router slots of a V-cut panel.
  // V-scores and router slots have files of their own (ownOutputs), and drawing layers (assembly,
  // custom) may take them and the panel outline too, never pads, openings or holes (unlinked by default).
  // A pad and its opening are separate layers, as Gerber and ODB++ keep them: unlinking one never
  // unlinks the other. Inner copper may take the fiducial pads (lamination / X-ray registration),
  // unlinked by default.
  // fmt 'odb': the panel edge is the panel step's profile, not a feature of any layer, so no outline.
  const PANEL_PARTS = ['outline', 'fidpad', 'fidmask', 'hole', 'holepad', 'holemask', 'balance', 'bmask', 'text', 'vcut', 'mill'];
  // What the exporters call each part (exportGerber entry.panel, exportOdb opts.panel): they know
  // the file's role, so a pad and an opening are both its 'fid' / 'drill'.
  const EXPORT_PART = { outline: 'outline', fidpad: 'fid', fidmask: 'fid', hole: 'drill', holepad: 'drill', holemask: 'drill', balance: 'balance', bmask: 'bmask', text: 'text', vcut: 'vcut', mill: 'mill' };
  // The kind of file each part goes to (outline: any fabrication file).
  const PART_KIND = { fidpad: 'copper', fidmask: 'mask', hole: 'drill', holepad: 'copper', holemask: 'mask', balance: 'copper', bmask: 'mask', text: 'silk' };
  const outer = o => o.side === 'top' || o.side === 'bottom';
  // Drawing layers: no fabrication role, so they take only what is drawn (edge, scores, slots).
  const DRAWING = ['assembly', 'other'];
  // ODB++ keeps V-scores and router slots on ROUT layers of their own, and the edge in the step profile.
  function panelPartsOf(o, fmt) {
    return fmt === 'odb' ? gerberPanelParts(o).filter(p => !['outline', 'vcut', 'mill'].includes(p)) : gerberPanelParts(o);
  }
  function gerberPanelParts(o) {
    switch (o.kind) {
      case 'copper': return outer(o) ? ['outline', 'fidpad', 'holepad', 'balance'] : ['outline', 'fidpad', 'balance'];
      case 'mask': return ['outline', 'fidmask', 'holemask', 'bmask'];
      case 'silk': return ['outline', 'text'];
      case 'paste': case 'outline': return ['outline'];
      case 'drill': return ['hole'];
      case 'vcut': return ['vcut', 'outline'];
      case 'mill': return ['mill', 'outline'];
      case 'assembly': case 'other': return o.doc ? [] : ['outline', 'vcut', 'mill'];
      default: return [];
    }
  }
  // Whether a panel part may be linked to an output (a file of its kind).
  const partFits = (o, part, fmt) => panelPartsOf(o, fmt).includes(part);
  // Whether a part is in a file when nobody switched it: everything but the inner-copper fiducials.
  // A drawing layer takes nothing by default; a V-score or router-slot file holds just its own.
  const partDefault = (o, part) => OWN[o.kind] ? part === o.kind : DRAWING.includes(o.kind) ? false : !(part === 'fidpad' && o.kind === 'copper' && !outer(o));
  // The panel's own output files (Gerber): written from the panel, with no design layer in them.
  // pth / npth: a drill file for the panel holes of a plating the design has no drill output for
  // (a board with one plated drill file still gets its non-plated tooling holes and mouse bites
  // in a file of their own, never in the plated one). part: the panel layer that fills the file.
  const OWN = {
    vcut: { label: 'V-scores', suffix: '-Vcut.gbr', part: 'vcut' },
    mill: { label: 'Router slots', suffix: '-Mill.gbr', part: 'mill' },
    pth: { label: 'Drill, plated', suffix: '-PTH.drl', part: 'hole', kind: 'drill', plated: true },
    npth: { label: 'Drill, non-plated', suffix: '-NPTH.drl', part: 'hole', kind: 'drill', plated: false },
  };
  const ownId = key => 'panel:' + key;
  // keys ['vcut', 'mill', 'pth', 'npth'] (those the panel has) -> outputs as outputs() gives them;
  // o.own is the key (o.kind the file's kind: 'drill' for pth / npth)
  const ownOutputs = keys => (keys || []).filter(k => OWN[k]).map(k => Object.assign({ id: ownId(k), kind: OWN[k].kind || k, side: '', ins: [], own: k, label: OWN[k].label, out: '' }, OWN[k].kind === 'drill' && { plated: OWN[k].plated }));
  // O: outputs(); set: { outputId: { part: bool } } (the parts switched away from their default) ->
  // { outputId: [{ part, on }] }
  function panelParts(O, set, fmt) {
    set = set || {};
    const res = {};
    for (const o of O) res[o.id] = panelPartsOf(o, fmt).map(part => {
      const v = set[o.id] && set[o.id][part];
      return { part, on: typeof v === 'boolean' ? v : partDefault(o, part) };
    });
    return res;
  }
  // The parts of one output that differ from their default, as the exporters take them
  // (exportGerber entry.panel, exportOdb opts.panel): { fid | drill | outline | text: bool }, or undefined.
  function panelSetOf(o, list) {
    const r = {}, own = panelOffOf(o, list) || {};
    for (const part in own) r[EXPORT_PART[part]] = own[part];
    return Object.keys(r).length ? r : undefined;
  }
  // The same under the panel layers' own names, as the window stores them (sel.panelOff[outputId]).
  function panelOffOf(o, list) {
    const r = {};
    for (const p of list || []) if (p.on !== partDefault(o, p.part)) r[p.part] = p.on;
    return Object.keys(r).length ? r : undefined;
  }
  // Settings saved under older rules, brought to the panel layers (the export stays the same):
  // - before PR #97 a mask's fiducial / tooling openings followed the copper of their side: a mask
  //   with no setting of its own takes the state its copper had (only when !own);
  // - until the panel layers, a file's part was 'fid' / 'drill' whatever the file: renamed after
  //   what it is in that file (pad, opening, hole).
  function migratePanelSet(O, set, own) {
    if (!set) return set;
    if (!own) for (const m of O) if (m.kind === 'mask') for (const part of ['fid', 'drill']) {
      if (set[m.id] && part in set[m.id]) continue;
      const cu = O.filter(q => q.kind === 'copper' && q.ins.length && (q.side || 'top') === (m.side || 'top'));
      if (cu.length && cu.every(q => set[q.id] && set[q.id][part] === false)) (set[m.id] = set[m.id] || {})[part] = false;
    }
    const kindOf = new Map(O.map(o => [o.id, o.kind]));
    for (const id of Object.keys(set)) {
      const s = set[id], k = kindOf.get(id);
      const to = { fid: k === 'mask' ? 'fidmask' : 'fidpad', drill: k === 'mask' ? 'holemask' : k === 'drill' ? 'hole' : 'holepad' };
      for (const old of ['fid', 'drill']) if (old in s) { if (!(to[old] in s)) s[to[old]] = s[old]; delete s[old]; }
    }
    return set;
  }
  // Pads and openings that do not match across one side: [{ side, part: 'fid' | 'hole', copper: [ids], mask: [ids] }]
  // for each outer side where the copper and the mask disagree (pads without openings, or the reverse).
  function panelMismatch(O, parts) {
    const res = [];
    for (const side of ['top', 'bottom']) for (const [part, pad, open] of [['fid', 'fidpad', 'fidmask'], ['hole', 'holepad', 'holemask']]) {
      const of = (kind, p) => O.filter(o => o.kind === kind && o.ins.length && (o.side || 'top') === side && (parts[o.id] || []).some(q => q.part === p));
      const on = (L, p) => L.filter(o => parts[o.id].some(q => q.part === p && q.on)).map(o => o.id);
      const cu = of('copper', pad), mk = of('mask', open);
      if (!cu.length || !mk.length) continue;
      const c = on(cu, pad), m = on(mk, open);
      if (!c.length !== !m.length) res.push({ side, part, copper: c, mask: m });
    }
    return res;
  }

  // ---------- Gerber ----------
  const SIDE = { top: 'Top', bottom: 'Bot', inner: 'Inr' };
  const TB = s => (s === 'bottom' ? 'Bot' : 'Top');
  function fileFunction(o) {
    switch (o.kind) {
      case 'copper': return 'Copper,L' + o.idx + ',' + SIDE[o.side || 'top'];
      case 'mask': return 'Soldermask,' + TB(o.side);
      case 'silk': return 'Legend,' + TB(o.side);
      case 'paste': return 'Paste,' + TB(o.side);
      case 'outline': return 'Profile,NP';
      case 'drill': return o.plated !== false ? 'Plated,1,' + Math.max(2, o.count) + ',PTH' : 'NonPlated,1,' + Math.max(2, o.count) + ',NPTH';
      case 'assembly': return 'AssemblyDrawing,' + TB(o.side);
      case 'component': return 'Component,L' + (o.side === 'bottom' ? Math.max(2, o.count) : 1) + ',' + TB(o.side);
      case 'doc': return 'FabricationDrawing';
      case 'other': return 'Other,' + String(o.name || 'Custom').replace(/[,*%]/g, ' ');
      default: return null;
    }
  }
  // A Gerber file with its X2 FileFunction set (replaced, or added at the top).
  function setGerberFn(text, fn) {
    const re = /%TF\.FileFunction,[^*%]*\*%/;
    return re.test(text) ? text.replace(re, '%TF.FileFunction,' + fn + '*%') : '%TF.FileFunction,' + fn + '*%\n' + text;
  }
  function setDrillFn(text, fn) {
    const re = /^;\s*#@!\s*TF\.FileFunction,.*$/m;
    if (re.test(text)) return text.replace(re, '; #@! TF.FileFunction,' + fn);
    return /^M48\s*$/m.test(text) ? text.replace(/^M48\s*$/m, m => m + '\n; #@! TF.FileFunction,' + fn) : text;
  }
  const isExcellon = e => G.fileKind(e.name, e.text) === 'excellon';
  // A file's objects in the route C model (mm): Gerber objects, or drill hits as round pads and slots as lines.
  function objsOf(e, B) {
    if (isExcellon(e)) {
      const out = [];
      for (const it of G.parseExcellon(e.text, e.name, true).items) {
        if (it.t === 'circ') out.push({ t: 'pad', x: it.cx, y: it.cy, ap: { s: 'c', d: it.drill || it.r * 2 }, rot: 0 });
        else for (let i = 2; i < it.pts.length; i += 2) out.push({ t: 'ln', x0: it.pts[i - 2], y0: it.pts[i - 1], x: it.pts[i], y: it.pts[i + 1], w: it.drill || it.w });
      }
      return out;
    }
    return PC.gerberObjs(PE.readGerber(e.text), B, baseName(e.name));
  }
  // Drill items (gerber-parse shape) of a file: Excellon as read, Gerber flashes as holes and strokes as slots.
  function drillItemsOf(e, B) {
    if (isExcellon(e)) return G.parseExcellon(e.text, e.name, true).items;
    const out = [];
    for (const o of objsOf(e, B)) {
      if (o.neg) continue;
      if (o.t === 'pad') { const d = o.ap.d || Math.min(o.ap.w || 0, o.ap.h || 0); if (d > 0) out.push({ t: 'circ', cx: o.x, cy: o.y, r: d / 2, w: 0, fill: true, drill: d }); }
      else if (o.t === 'ln' && o.w > 0) out.push({ t: 'poly', pts: [o.x0, o.y0, o.x, o.y], w: o.w, drill: o.w });
    }
    return out;
  }
  const outRole = o => ({ kind: ['doc', 'other'].includes(o.kind) ? 'other' : o.kind, side: o.side || '', plated: o.kind === 'drill' ? o.plated !== false : undefined, order: o.kind === 'copper' ? o.idx : undefined, name: o.name, doc: o.kind === 'doc' || undefined });

  // The Gerber file names of outputs (those with inputs): { outputId: name }; outputs without a name of their own get the scheme's.
  function gerberNamesFor(O, opts = {}) {
    O = O.filter(o => o.ins.length || o.own);
    const auto = EF.autoNames(O.filter(o => !o.own), opts.base || 'board', opts.scheme || 'protel');
    for (const o of O) if (!o.out) o.out = o.own ? EF.prefix(opts.base || 'board') + OWN[o.own].suffix : auto[o.id];
    const names = {}; for (const [k, v] of Object.entries(opts.names || {})) names[k] = EF.expandName(v, opts.base || 'board');
    return EF.outNames(O, { names });
  }
  // entries [{ name, text }] + map + { names: { outputId: name }, base, scheme } ->
  // { entries: [{ name, text, role }] (the job files rewritten last), names: { outputId: name }, notes, unused: [inputId] }
  function applyGerber(entries, map, opts = {}) {
    const { rows, jobs } = EF.gerberRows(entries), by = new Map(entries.map(e => [e.name, e]));
    const O = outputs(rows, map).filter(o => o.ins.length);
    // opts.own: the panel's own files (['vcut', 'mill', 'pth', 'npth']), named and ticked like the others
    const own = ownOutputs(opts.own);
    const parts = panelParts(O.concat(own), opts.panelOff);
    const names = gerberNamesFor(O.concat(own), opts);
    const B = PC.newBoard('map'), notes = [], out = [];
    for (const o of O) {
      const name = names[o.id], fn = fileFunction(o), one = o.ins.length === 1 ? by.get(o.ins[0].id) : null;
      let text;
      if (o.kind === 'file') text = one ? one.text : null;
      else if (one && o.kind === 'drill' && isExcellon(one)) text = sameRole(o.ins[0], o) ? one.text : setDrillFn(one.text, fn);
      else if (one && o.kind !== 'drill' && !isExcellon(one)) text = sameRole(o.ins[0], o) ? one.text : setGerberFn(one.text, fn);
      else if (o.kind === 'drill') {
        const items = o.ins.flatMap(r => drillItemsOf(by.get(r.id), B));
        text = PE.writeExcellon(items, [{ m: [1, 0, 0, 1, 0, 0] }], { fn, plated: o.plated !== false }).text.replace('; Panel written by CAMView', '; Written by CAMView').replace('; #@! TF.Part,Array\n', '; #@! TF.Part,Single\n');
        if (o.ins.length > 1) notes.push(name + ': ' + o.ins.map(r => baseName(r.id)).join(' + ') + ', combined.');
      } else {
        const img = PC.gerberImage();
        for (const r of o.ins) for (const q of objsOf(by.get(r.id), B)) img.add(q);
        text = img.text(fn, o.label + ' from ' + o.ins.map(r => baseName(r.id)).join(' + '));
        if (o.ins.length > 1) notes.push(name + ': ' + o.ins.map(r => baseName(r.id)).join(' + ') + ', combined.');
      }
      if (text == null) continue;
      out.push({ name, text, role: o.kind === 'file' ? undefined : outRole(o), output: o.id, panel: panelSetOf(o, parts[o.id]) });
    }
    for (const n of B.notes) notes.push(n);
    // the job files: one entry per output, from its first input's entry where it had one
    for (const j of jobs) {
      let J;
      try { J = JSON.parse(j.text); } catch (e) { continue; }
      if (Array.isArray(J.FilesAttributes)) {
        const at = new Map(J.FilesAttributes.filter(f => f && f.Path).map(f => [lc(baseName(f.Path)), f]));
        J.FilesAttributes = O.filter(o => o.kind !== 'file' && names[o.id]).map(o => {
          const was = o.ins.map(r => at.get(lc(baseName(r.id)))).find(Boolean), fn = fileFunction(o);
          if (!was && !fn) return null;
          const f = Object.assign({}, was || {}, { Path: names[o.id] });
          if (fn) f.FileFunction = fn;
          if (!f.FilePolarity) f.FilePolarity = o.kind === 'mask' ? 'Negative' : 'Positive';
          return f;
        }).filter(Boolean);
      }
      out.push({ name: baseName(j.name), text: JSON.stringify(J, null, 2) + '\n' });
    }
    const used = new Set(map.links.filter(l => O.some(o => o.id === l[1])).map(l => l[0]));
    // the panel's own files: { vcut | mill | pth | npth: { name, outline } }, or null when unticked there (not written)
    const ownSet = {};
    for (const o of own) {
      const on = p => (parts[o.id] || []).some(q => q.part === p && q.on);
      ownSet[o.own] = on(OWN[o.own].part) ? { name: names[o.id], outline: on('outline') } : null;
    }
    return { entries: out, names, notes, own: ownSet, unused: rows.filter(r => !used.has(r.id)).map(r => r.id) };
  }

  // ---------- ODB++ ----------
  const ODB_TYPE = { mask: 'SOLDER_MASK', silk: 'SILK_SCREEN', paste: 'SOLDER_PASTE' };
  // The ODB++ layer name an output gets by default: the input layer's, or one from its role.
  const odbDefault = o => o.out || EF.odbName(o.kind === 'other' || o.kind === 'doc' ? o.name || o.kind : (o.side === 'bottom' ? 'bottom_' : 'top_') + o.kind);
  // The names to write: { outputId: name }, unique; layers that keep their name (copper, components) first.
  function odbOutNames(O, names) {
    const out = {}, used = new Set();
    for (const o of O.filter(o => o.keepName).concat(O.filter(o => !o.keepName))) {
      const want = o.keepName ? lc(o.ins[0].name) : EF.odbName((names && names[o.id]) || odbDefault(o)) || 'layer';
      let c = want, i = 2;
      while (used.has(c)) c = want + '_' + (i++);
      used.add(c); out[o.id] = c;
    }
    return out;
  }
  // The ODB++ layer names of outputs (those with inputs): { outputId: name }.
  function odbNamesFor(O, names) {
    O = O.filter(o => o.ins.length);
    for (const o of O) { o.keepName = o.ins.length === 1 && !!o.ins[0].keepName && o.ins[0].id === o.id; if (o.ins.length === 1 && !o.out) o.out = lc(o.ins[0].name); }
    return odbOutNames(O, names);
  }
  // files: Map path -> text/bytes of a job -> { files, names, notes, unused }.
  // opts.panelOff (a panel export): the parts switched off per output; returned as
  // panel: { layer name (lower case): { part: false } }, as exportOdb takes them.
  function applyOdb(files, map, opts = {}) {
    const root = EF.odbRoot(files);
    if (root === null) return { files, names: {}, notes: [], unused: [], panel: {} };
    const asText = d => (typeof d === 'string' ? d : d instanceof Uint8Array ? new TextDecoder().decode(d) : String(d || ''));
    const rows = EF.odbRows(files), O = outputs(rows, map).filter(o => o.ins.length);
    const names = odbNamesFor(O, opts.names), notes = [];
    const mxPath = root + 'matrix/matrix', mxText = asText(files.get(mxPath));
    const mx = PE.odbMatrix(mxText);
    // the plan: each output carried by its first input's layer, or a copy of it when that layer already carries one
    const claimed = new Set(), plan = [];
    for (const o of O) {
      const src = lc(o.ins[0].name), copy = claimed.has(src);
      claimed.add(src);
      const retype = copy || !sameRole(o.ins[0], o);
      plan.push({ o, src, copy, name: names[o.id], retype, combine: o.ins.length > 1 });
    }
    // matrix: the layers in their order, copies after their source, a layer moved to a side next to that side's copper
    const blocks = [];
    mxText.replace(/\bLAYER\s*\{[^}]*\}[ \t]*\r?\n?/g, b => { const nm = (/^\s*NAME\s*=\s*(.*?)\s*$/m.exec(b.slice(b.indexOf('{') + 1)) || [])[1]; blocks.push({ b, name: lc(nm) }); return b; });
    const rowOf = new Map(rows.map(r => [lc(r.name), r]));
    let seq = [];
    for (const B of blocks) for (const p of plan) if (p.src === B.name) seq.push(Object.assign({ block: B.b }, p));
    const isCu = p => !p.retype && rowOf.get(p.src) && rowOf.get(p.src).kind === 'copper';
    const moving = p => p.retype && ODB_TYPE[p.o.kind] && (rowOf.get(p.src) || {}).side !== (p.o.side || 'top') || p.retype && ODB_TYPE[p.o.kind] && rowOf.get(p.src).context !== 'BOARD';
    const movers = seq.filter(moving);
    seq = seq.filter(p => !movers.includes(p));
    for (const p of movers) {
      const cu = seq.map((q, i) => (isCu(q) ? i : -1)).filter(i => i >= 0);
      if (!cu.length) { seq.push(p); continue; }
      if ((p.o.side || 'top') === 'bottom') seq.splice(cu[cu.length - 1] + 1, 0, p); else seq.splice(cu[0], 0, p);
    }
    const rename = new Map(plan.filter(p => !p.copy).map(p => [p.src, p.name]));
    const field = (b, k, v) => (new RegExp('^\\s*' + k + '\\s*=', 'm').test(b) ? b.replace(new RegExp('^(\\s*' + k + '\\s*=\\s*).*?(\\s*)$', 'm'), (_, a, t) => a + v + t) : b.replace(/\}\s*$/, m => '    ' + k + '=' + v + '\n' + m));
    const newBlocks = seq.map((p, i) => {
      let b = field(p.block, 'ROW', i + 1);
      b = field(b, 'NAME', p.name.toUpperCase());
      for (const k of ['START_NAME', 'END_NAME']) { const m = new RegExp('^\\s*' + k + '\\s*=\\s*(.*?)\\s*$', 'm').exec(b); if (m && rename.has(lc(m[1]))) b = field(b, k, rename.get(lc(m[1])).toUpperCase()); }
      if (p.retype) {
        const T = ODB_TYPE[p.o.kind];
        b = field(b, 'TYPE', T || 'DOCUMENT');
        b = field(b, 'CONTEXT', T ? 'BOARD' : 'MISC');
        if (T) b = field(b, 'POLARITY', 'POSITIVE');
      }
      return b.replace(/\s*$/, '\n');
    });
    let first = true;
    const text = mxText.replace(/\bLAYER\s*\{[^}]*\}[ \t]*\r?\n?/g, () => (first ? (first = false, newBlocks.join('')) : ''));
    // combined outputs: their features written anew, per step, from the inputs' features
    const steps = mx.steps.map(s => lc(s.NAME)), out = new Map();
    const user = { byAp: new WeakMap(), byText: new Map(), files: new Map() };
    for (const p of files.keys()) { const m = /symbols\/cv_sym_(\d+)\//.exec(p); if (m) for (let i = user.byText.size; i < +m[1]; i++) user.byText.set('\0' + i, ''); }
    const symCache = new Map(), Bn = PC.newBoard('map');
    const sym = (name, k) => {
      const std = PC.odbSymbol(name, k);
      if (std) return std;
      if (symCache.has(name)) return symCache.get(name);
      symCache.set(name, null);
      const t = files.get(root + 'symbols/' + name + '/features');
      const g = t === undefined ? null : { s: 'g', name: 'u_' + name, objs: PC.odbObjs(asText(t), sym, Bn, 'symbol ' + name).map(o => { delete o.fi; delete o.attrs; return o; }) };
      symCache.set(name, g && g.objs.length ? g : null);
      return symCache.get(name);
    };
    const combined = new Map(); // step/name -> features text
    for (const p of plan) if (p.combine) for (const s of steps) {
      const objs = [];
      let any = false;
      for (const r of p.o.ins) {
        const t = files.get(root + 'steps/' + s + '/layers/' + lc(r.name) + '/features');
        if (t === undefined) { if (files.get(root + 'steps/' + s + '/layers/' + lc(r.name) + '/features.z') !== undefined) notes.push(r.name + ': compressed features.z cannot be combined; left out of ' + p.name + '.'); continue; }
        any = true;
        for (const o of PC.odbObjs(asText(t), sym, Bn, r.name)) { delete o.fi; delete o.attrs; objs.push(o); }
      }
      if (any) combined.set(s + '/' + p.name, PC.odbFeaturesOf(objs, user));
    }
    for (const p of plan) if (p.combine) notes.push(p.name + ': ' + p.o.ins.map(r => lc(r.name)).join(' + ') + ', combined.');
    for (const [path, v] of files) {
      if (path === mxPath) { out.set(path, text); continue; }
      const m = path.startsWith(root) && /^steps\/([^/]+)\/layers\/([^/]+)\/(.*)$/.exec(path.slice(root.length));
      if (!m) { out.set(path, v); continue; }
      const [, s, L, rest] = m, lL = lc(L);
      for (const p of plan) {
        if (p.src !== lL) continue;
        if (p.combine && /^features(\.z)?$/.test(rest)) continue;
        out.set(root + 'steps/' + s + '/layers/' + p.name + '/' + rest, v);
      }
    }
    for (const [k, t] of combined) { const [s, n] = k.split('/'); out.set(root + 'steps/' + s + '/layers/' + n + '/features', t); }
    for (const [n, t] of user.files) out.set(root + 'symbols/' + n + '/features', t);
    for (const n of Bn.notes) notes.push(n);
    const used = new Set(plan.flatMap(p => p.o.ins.map(r => r.id)));
    const parts = panelParts(O, opts.panelOff, 'odb'), panel = {};
    for (const o of O) { const set = panelSetOf(o, parts[o.id]); if (set && names[o.id]) panel[lc(names[o.id])] = set; }
    return { files: out, names, notes, unused: rows.filter(r => !used.has(r.id)).map(r => r.id), panel };
  }

  return { PANEL_PARTS, PART_KIND, OWN, ownOutputs, panelPartsOf, partFits, panelParts, panelSetOf, panelOffOf, migratePanelSet, panelMismatch, roleOf, sameRole, roleKey, label, catalog, defaultMap, resolve, outputs, canLink, fileFunction, setGerberFn, setDrillFn, applyGerber, applyOdb, odbOutNames, odbDefault, odbNamesFor, gerberNamesFor };
});
