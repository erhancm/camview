/* CAMView — `.camview` project file: a versioned, self-contained JSON container.
 *
 * One file holds a whole project: every tab's designs (Gerber / Excellon sets,
 * ODB++ jobs, PADS layouts and schematics), extra panel boards, the panel
 * settings and members, and the view / 3D section / check summary of each tab.
 * File text is embedded as plain JSON strings — nothing is ever executed.
 *
 * Opening a project is strict about the envelope and design sources (so a
 * broken or hostile file fails with a clear code) and sanitises optional view
 * data (numbers clamped, known keys only, colours checked). Every string,
 * count and the total text size is capped so a malformed or oversized file
 * cannot exhaust memory or hang the browser.
 *
 * Pure data in / data out: no DOM, no IndexedDB, no eval. Classic script
 * (window.ProjectFile) and require() in the Node tests.
 */
(function (root, factory) {
  const req = n => (typeof require === 'function' ? require(n) : null);
  const api = factory(root.Panel || req('./panel.js'), root.RfNets || req('./rf-nets.js'));
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ProjectFile = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Panel, RfNets) {
  'use strict';

  const FORMAT = 'camview-project', VERSION = 1, EXT = '.camview', MIME = 'application/json';
  const LIMITS = {
    fileBytes: 64 * 1024 * 1024,   // raw JSON size cap (checked before parsing)
    depth: 32,                     // JSON nesting cap (checked before parsing)
    tabs: 32,
    designs: 12,                   // extra panel boards per tab
    files: 4096,                   // files in one Gerber / ODB++ / archive source
    fileChars: 16 * 1024 * 1024,   // one embedded file's text
    totalChars: 60 * 1024 * 1024,  // all embedded file text in the project
    name: 260, title: 120, path: 1024,
    layers: 400,                   // layer keys in one view map
    findings: 50, findingText: 300,
  };
  const DANGEROUS = new Set(['__proto__', 'constructor', 'prototype']);
  const KINDS = new Set(['gerber', 'odb', 'pads']);
  const OBJ_MODES = new Set(['odb', 'both', 'asc']);
  const LEVELS = new Set(['error', 'warning', 'info']);

  class ProjectFileError extends Error {
    constructor(code, message, path) {
      super(message);
      this.name = 'ProjectFileError';
      this.code = code;
      this.path = path || '';
    }
  }
  const fail = (code, message, path) => { throw new ProjectFileError(code, message, path); };

  // True only for a plain JSON object: not null, not an array, not a Map.
  function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Map); }
  function isFiniteNum(v) { return typeof v === 'number' && Number.isFinite(v); }
  function clampNum(v, min, max) { return Math.min(max, Math.max(min, v)); }

  // Trim and strip control characters from labels / names; null when not a string.
  function label(v, max, p) {
    if (typeof v !== 'string') return null;
    const s = v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!s) return null;
    return s.length > max ? s.slice(0, max) : s;
  }
  // File text: kept byte-for-byte (tabs, newlines, CRLF) — only the length is checked.
  function fileText(v, p, ctx, what) {
    if (typeof v !== 'string') fail('INVALID_SOURCE', `${what} must be a string`, p);
    if (v.length > ctx.lim.fileChars) fail('FILE_TOO_LARGE', `${what} is too large (${v.length} chars)`, p);
    ctx.chars += v.length;
    if (ctx.chars > ctx.lim.totalChars) fail('TOO_LARGE', 'The project text is too large', p);
    return v;
  }
  // A relative path inside a multi-file source: no absolute paths, no "..", no controls.
  function relPath(v, p, what) {
    if (typeof v !== 'string') fail('INVALID_SOURCE', `${what} path must be a string`, p);
    if (!v || v.length > LIMITS.path) fail('INVALID_SOURCE', `${what} path is empty or too long`, p);
    if (/[\u0000-\u001f\u007f\\]/.test(v)) fail('INVALID_SOURCE', `${what} path has control characters`, p);
    if (v.startsWith('/') || v.split('/').includes('..')) fail('INVALID_SOURCE', `${what} path must stay relative`, p);
    if (DANGEROUS.has(v)) fail('INVALID_SOURCE', `${what} path is not allowed`, p);
    return v;
  }
  const TOKEN_RE = /^[A-Za-z0-9_.-]{1,64}$/;
  // Identifiers double as plain-object keys elsewhere (panel design boxes,
  // per-tab maps), so the prototype keys are never accepted as ids.
  function token(v, fallback) {
    return typeof v === 'string' && TOKEN_RE.test(v) && !DANGEROUS.has(v) ? v : fallback;
  }
  const HEX_RE = /^#[0-9a-f]{6}$/i;
  function hex(v) { return typeof v === 'string' && HEX_RE.test(v) ? v.toLowerCase() : null; }

  // --- sources (the same shapes the session store keeps) --------------------
  function normFiles(src, p, ctx) {
    const out = {};
    let n = 0;
    const put = (k, v) => {
      if (DANGEROUS.has(k)) fail('INVALID_SOURCE', `File path "${k}" is not allowed`, p);
      if (++n > ctx.lim.files) fail('TOO_MANY_FILES', `More than ${ctx.lim.files} files in one design`, p);
      out[relPath(k, p, 'ODB++')] = fileText(v, p, ctx, `ODB++ file "${k}"`);
    };
    if (src instanceof Map) {
      for (const [k, v] of src) put(k, v);
    } else if (isObj(src)) {
      for (const k of Object.keys(src)) put(k, src[k]);
    } else fail('INVALID_SOURCE', 'ODB++ files must be an object or Map', p);
    if (!n) fail('INVALID_SOURCE', 'ODB++ source has no files', p);
    return out;
  }
  function normSource(src, p, ctx) {
    if (!isObj(src)) fail('INVALID_SOURCE', 'Design source must be an object', p);
    if (!KINDS.has(src.kind)) fail('UNKNOWN_KIND', `Unknown design kind "${String(src.kind).slice(0, 40)}"`, p);
    const name = label(src.name, ctx.lim.name, p);
    if (!name) fail('INVALID_SOURCE', 'Design source needs a name', p);
    if (src.kind === 'gerber') {
      if (!Array.isArray(src.entries) || !src.entries.length) fail('INVALID_SOURCE', 'Gerber source needs entries', p);
      if (src.entries.length > ctx.lim.files) fail('TOO_MANY_FILES', `More than ${ctx.lim.files} files in one design`, p);
      const entries = src.entries.map((e, i) => {
        const ep = `${p}.entries[${i}]`;
        if (!isObj(e)) fail('INVALID_SOURCE', 'Gerber entry must be an object', ep);
        const en = label(e.name, ctx.lim.name, ep);
        if (!en) fail('INVALID_SOURCE', 'Gerber entry needs a name', ep);
        return { name: en, text: fileText(e.text, ep, ctx, `Gerber file "${en}"`) };
      });
      return { kind: 'gerber', name, entries };
    }
    if (src.kind === 'odb') {
      return { kind: 'odb', name, files: normFiles(src.files, p, ctx) };
    }
    // pads
    if (typeof src.text !== 'string') fail('INVALID_SOURCE', 'PADS source needs layout text', p);
    if (!src.text.length) fail('INVALID_SOURCE', 'PADS layout text is empty', p);
    const out = { kind: 'pads', name, text: fileText(src.text, p, ctx, 'PADS layout') };
    if (src.odb !== undefined && src.odb !== null) {
      if (!isObj(src.odb)) fail('INVALID_SOURCE', 'PADS ODB++ attachment must be an object', p);
      out.odb = { name: label(src.odb.name, ctx.lim.name, p) || 'odb', files: normFiles(src.odb.files, p, ctx) };
    }
    return out;
  }
  function normDesign(d, p, ctx) {
    if (d === null || d === undefined) return null;
    if (!isObj(d)) fail('INVALID_DESIGN', 'Design must be an object or null', p);
    const source = normSource(d.source, `${p}.source`, ctx);
    let sch = null;
    if (d.sch !== null && d.sch !== undefined) {
      if (!isObj(d.sch)) fail('INVALID_DESIGN', 'Schematic must be an object or null', `${p}.sch`);
      const sn = label(d.sch.name, ctx.lim.name, `${p}.sch`) || 'schematic';
      sch = { name: sn, text: fileText(d.sch.text, `${p}.sch`, ctx, 'Schematic') };
    }
    return { source, sch };
  }
  function normPanelDesign(d, p, ctx, used) {
    if (!isObj(d)) fail('INVALID_DESIGN', 'Panel design must be an object', p);
    const design = normDesign({ source: d.source, sch: d.sch }, p, ctx);
    if (!design || !design.source) fail('INVALID_DESIGN', 'Panel design needs a source', p);
    let id = token(d.id, '');
    if (!id || id === 'primary' || id === 'comparison' || used.has(id)) {
      let n = 1;
      while (used.has('d' + n) || ('d' + n) === 'primary' || ('d' + n) === 'comparison') n++;
      id = 'd' + n;
    }
    used.add(id);
    let files = {};
    if (d.files !== undefined) {
      if (!isObj(d.files)) fail('INVALID_DESIGN', 'Panel design files must be an object', `${p}.files`);
      for (const k of Object.keys(d.files).slice(0, 16)) {
        if (!/^[A-Za-z0-9_-]{1,32}$/.test(k) || DANGEROUS.has(k)) continue;
        const v = label(d.files[k], ctx.lim.name, `${p}.files.${k}`);
        if (v) files[k] = v;
      }
    }
    const out = { id, title: label(d.title, ctx.lim.title, p) || design.source.name, kind: design.source.kind, files, source: design.source };
    if (design.sch) out.sch = design.sch;
    return out;
  }

  // --- view, section and checks (optional: sanitised, never fatal) ----------
  function normVisible(v, ctx) {
    const out = {};
    if (!isObj(v)) return out;
    for (const el of ['primary', 'comparison']) {
      const m = v[el];
      if (!isObj(m)) continue;
      const o = {};
      for (const k of Object.keys(m).slice(0, ctx.lim.layers)) {
        const key = label(k, 80);
        if (key) o[key] = !!m[k];
      }
      out[el] = o;
    }
    return out;
  }
  function normOc(v, ctx) {
    const o = {};
    if (!isObj(v)) return o;
    for (const k of Object.keys(v).slice(0, 64)) {
      const key = label(k, 32);
      if (!key) continue;
      const c = hex(v[k]);
      o[key] = c === null ? null : c;
    }
    return o;
  }
  function normLayers(v, ctx) {
    const out = {};
    if (!isObj(v)) return out;
    for (const el of ['primary', 'comparison']) {
      const m = v[el];
      if (!isObj(m)) continue;
      const o = {};
      for (const k of Object.keys(m).slice(0, ctx.lim.layers)) {
        const key = label(k, 80);
        const st = m[k];
        if (!key || !isObj(st)) continue;
        const e = { vis: !!st.vis };
        const c = hex(st.color);
        if (c) e.color = c;
        if (isObj(st.oc)) e.oc = normOc(st.oc, ctx);
        o[key] = e;
      }
      out[el] = o;
    }
    return out;
  }
  function normView(v, ctx) {
    if (!isObj(v)) return null;
    const active = v.active === 'comparison' ? 'comparison' : 'primary';
    const side = v.side === 'bottom' ? 'bottom' : 'top';
    let center = null;
    if (Array.isArray(v.center) && v.center.length === 2 && v.center.every(isFiniteNum))
      center = v.center.map(n => clampNum(n, -1e7, 1e7));
    return {
      active, side,
      s: isFiniteNum(v.s) ? clampNum(v.s, 0, 1e7) : 0,
      rot: isFiniteNum(v.rot) ? clampNum(v.rot, -3600, 3600) : 0,
      center,
      mirrorBottom: v.mirrorBottom === undefined ? true : !!v.mirrorBottom,
      opacity: isFiniteNum(v.opacity) ? clampNum(v.opacity, 0, 1) : 0.55,
      odbMode: OBJ_MODES.has(v.odbMode) ? v.odbMode : 'odb',
      dimFar: !!v.dimFar,
      visible: normVisible(v.visible, ctx),
      layers: normLayers(v.layers, ctx),
      mode3d: !!v.mode3d,
      panelOn: !!v.panelOn,
    };
  }
  function normSection(v) {
    if (!isObj(v)) return null;
    const r = [v.x0, v.y0, v.x1, v.y1];
    if (!r.every(isFiniteNum)) return null;
    const c = r.map(n => clampNum(n, -1e7, 1e7));
    if (!(c[2] > c[0] && c[3] > c[1])) return null;
    const out = { x0: c[0], y0: c[1], x1: c[2], y1: c[3] };
    if (v.preview === false) out.preview = false;
    return out;
  }
  function normChecks(v, ctx) {
    if (!isObj(v)) return null;
    const findings = [];
    if (Array.isArray(v.findings)) for (const f of v.findings.slice(0, ctx.lim.findings)) {
      if (!isObj(f)) continue;
      const text = label(f.text, ctx.lim.findingText);
      if (!text) continue;
      const out = { level: LEVELS.has(f.level) ? f.level : 'info', text };
      if (Array.isArray(f.bb) && f.bb.length === 4 && f.bb.every(isFiniteNum)) out.bb = f.bb.map(n => clampNum(n, -1e7, 1e7));
      findings.push(out);
    }
    return { findings };
  }
  function normPanel(v, ctx) {
    if (v === null || v === undefined) return null;
    if (!isObj(v)) fail('INVALID_PANEL', 'Panel settings must be an object or null');
    const raw = v.settings !== undefined ? v.settings : v;
    if (!isObj(raw)) fail('INVALID_PANEL', 'Panel settings must be an object');
    // Panel.normalize validates every field and clamps numbers; keep only keys
    // from its own defaults so unknown/crafted keys never reach the app.
    const allowed = Object.keys(Panel.defaults());
    const normalized = Panel.normalize(raw);
    const settings = {};
    for (const k of allowed) if (Object.prototype.hasOwnProperty.call(normalized, k)) settings[k] = normalized[k];
    const key = label(v.key, 200);
    return key ? { key, settings } : { settings };
  }

  function normGlobals(v) {
    const out = {};
    if (!isObj(v)) return out;
    if (isObj(v.typeVis)) {
      const tv = {};
      for (const k of Object.keys(v.typeVis).slice(0, 32)) {
        const key = label(k, 32);
        if (key) tv[key] = !!v.typeVis[k];
      }
      out.typeVis = tv;
    }
    const bg = hex(v.bg), sel = hex(v.selColor);
    if (bg) out.bg = bg;
    if (sel) out.selColor = sel;
    return out;
  }

  // --- tabs and the project envelope ---------------------------------------
  function normTab(t, i, ctx, ids) {
    const p = `tabs[${i}]`;
    if (!isObj(t)) fail('INVALID_TAB', 'Tab must be an object', p);
    let id = token(t.id, '');
    if (!id) {
      let n = i + 1;
      while (ids.has('tab' + n)) n++;
      id = 'tab' + n;
    }
    if (ids.has(id)) fail('DUPLICATE_TAB', `Duplicate tab id "${id}"`, p);
    ids.add(id);
    const used = new Set();
    let panelDesigns = [];
    if (Array.isArray(t.panelDesigns)) {
      if (t.panelDesigns.length > ctx.lim.designs) fail('TOO_MANY_DESIGNS', `More than ${ctx.lim.designs} panel boards in a tab`, p);
      panelDesigns = t.panelDesigns.map((d, j) => normPanelDesign(d, `${p}.panelDesigns[${j}]`, ctx, used));
    } else if (t.panelDesigns !== undefined && t.panelDesigns !== null) {
      fail('INVALID_TAB', 'panelDesigns must be an array', p);
    }
    const out = {
      id,
      title: label(t.title, ctx.lim.title) || 'New design',
      primary: normDesign(t.primary, `${p}.primary`, ctx),
      comparison: normDesign(t.comparison, `${p}.comparison`, ctx),
      panelDesigns,
      view: normView(t.view, ctx),
      section: normSection(t.section),
      panel: normPanel(t.panel, ctx),
      checks: normChecks(t.checks, ctx),
      // RF nets and their impedance targets (older projects have none)
      rfNets: RfNets ? RfNets.normalizeList(t.rfNets) : [],
    };
    return out;
  }

  // Validate and clean a project object into its canonical shape.
  function normalize(src, opts) {
    const lim = Object.assign({}, LIMITS, (opts && opts.limits) || {});
    const ctx = { lim, chars: 0 };
    if (!isObj(src)) fail('BAD_FORMAT', 'Project must be a JSON object');
    if (src.format !== FORMAT) fail('BAD_FORMAT', 'Not a CAMView project file');
    if (src.version !== VERSION) {
      if (Number.isInteger(src.version) && src.version > VERSION)
        fail('UNSUPPORTED_VERSION', `Project version ${src.version} is newer than this CAMView supports (${VERSION})`);
      fail('UNSUPPORTED_VERSION', `Unsupported project version ${JSON.stringify(src.version)}`);
    }
    if (!Array.isArray(src.tabs)) fail('INVALID_TAB', 'tabs must be an array');
    if (src.tabs.length > lim.tabs) fail('TOO_MANY_TABS', `A project can hold at most ${lim.tabs} tabs`);
    const ids = new Set();
    const tabs = src.tabs.map((t, i) => normTab(t, i, ctx, ids));
    let activeTab = typeof src.activeTab === 'string' && ids.has(src.activeTab) ? src.activeTab : (tabs[0] ? tabs[0].id : null);
    if (src.activeTab !== null && src.activeTab !== undefined && typeof src.activeTab !== 'string') activeTab = tabs[0] ? tabs[0].id : null;
    const out = { format: FORMAT, version: VERSION };
    if (typeof src.savedAt === 'string' && /^\d{4}-\d{2}-\d{2}T[\d:.+-]+Z?$/.test(src.savedAt) && src.savedAt.length <= 40) out.savedAt = src.savedAt;
    out.activeTab = activeTab;
    out.globals = normGlobals(src.globals);
    out.tabs = tabs;
    return out;
  }

  // Pre-parse guards: raw size and nesting depth. Returns nothing; throws on abuse.
  function guardText(text, lim) {
    if (typeof text !== 'string') fail('BAD_FORMAT', 'Project file content must be text');
    if (text.length > lim.fileBytes) fail('TOO_LARGE', `Project file is too large (${text.length} chars, limit ${lim.fileBytes})`);
    let depth = 0, inStr = false, esc = false;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (inStr) {
        if (esc) esc = false;
        else if (c === 92) esc = true;
        else if (c === 34) inStr = false;
      } else if (c === 34) inStr = true;
      else if (c === 123 || c === 91) {
        if (++depth > lim.depth) fail('TOO_DEEP', `Project JSON is nested deeper than ${lim.depth} levels`);
      } else if (c === 125 || c === 93) depth = Math.max(0, depth - 1);
    }
  }

  // Parse `.camview` text -> canonical project. Never evaluates code.
  function parse(text, opts) {
    const lim = Object.assign({}, LIMITS, (opts && opts.limits) || {});
    guardText(text, lim);
    let obj;
    try {
      obj = JSON.parse(text, (key, value) => {
        if (DANGEROUS.has(key)) fail('PROTO_KEY', `Key "${key}" is not allowed in a project file`);
        return value;
      });
    } catch (e) {
      if (e instanceof ProjectFileError) throw e;
      fail('BAD_JSON', 'The file is not valid JSON: ' + (e && e.message ? e.message : 'parse error'));
    }
    return normalize(obj, opts);
  }

  // Canonical JSON text for saving.
  function serialize(project, opts) {
    return JSON.stringify(normalize(project, opts));
  }

  // Build a project from the session store's tab payload shape (+ per-tab extras).
  function tabFromPayload(p, extra = {}) {
    if (!isObj(p)) fail('INVALID_TAB', 'Tab payload must be an object');
    return {
      id: p.id, title: p.title || 'New design',
      primary: p.primary ? { source: p.primary.source, sch: p.primary.sch || null } : null,
      comparison: p.comparison ? { source: p.comparison.source, sch: p.comparison.sch || null } : null,
      panelDesigns: Array.isArray(p.panelDesigns) ? p.panelDesigns : [],
      view: extra.view !== undefined ? extra.view : (p.view !== undefined ? p.view : null),
      section: extra.section !== undefined ? extra.section : (p.section !== undefined ? p.section : null),
      panel: extra.panel !== undefined ? extra.panel : (p.panel !== undefined ? p.panel : null),
      checks: extra.checks !== undefined ? extra.checks : (p.checks !== undefined ? p.checks : null),
      rfNets: extra.rfNets !== undefined ? extra.rfNets : (p.rfNets !== undefined ? p.rfNets : []),
    };
  }
  // Turn a project tab back into the payload shape the restore/load code expects.
  function payloadFromTab(t) {
    const n = normalize({ format: FORMAT, version: VERSION, tabs: [t] }).tabs[0];
    return {
      id: n.id, title: n.title,
      primary: n.primary ? { source: n.primary.source, sch: n.primary.sch || null } : null,
      comparison: n.comparison ? { source: n.comparison.source, sch: n.comparison.sch || null } : null,
      panelDesigns: n.panelDesigns.map(d => ({ id: d.id, title: d.title, kind: d.kind, files: d.files, source: d.source })),
      view: n.view, section: n.section, panel: n.panel, checks: n.checks, rfNets: n.rfNets,
    };
  }

  return {
    FORMAT, VERSION, EXT, MIME, LIMITS, ProjectFileError,
    normalize, parse, serialize, tabFromPayload, payloadFromTab, normalizeSection: normSection,
  };
});
