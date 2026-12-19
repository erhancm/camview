/* CAMView — `.camview` project file UI helpers (pure data in / data out).
 *
 * Turns the open tabs' session payloads plus their per-tab extras (view,
 * 3D section, panel settings, check findings) into a normalised project
 * object, suggests a file name, and maps ProjectFile validation errors to
 * plain-language messages a user can act on.
 *
 * No DOM, no storage: loaded as a classic script (global ProjectUI) after
 * project-file.js, and via require() in the Node tests.
 */
(function (root, factory) {
  const PF = (root && root.ProjectFile) || (typeof require === 'function' ? require('./project-file.js') : null);
  const api = factory(PF);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ProjectUI = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (ProjectFile) {
  'use strict';

  const LEVELS = { error: 'error', warning: 'warning', warn: 'warning', info: 'info' };

  // Panel check findings use `warn`; the project container speaks `warning`.
  function checksFromFindings(findings) {
    const list = Array.isArray(findings) ? findings : [];
    const out = [];
    for (const f of list) {
      if (!f || typeof f.text !== 'string') continue;
      const text = f.text.trim();
      if (!text) continue;
      out.push({ level: LEVELS[f.level] || 'info', text });
    }
    return { findings: out };
  }

  // The reverse: project check findings back to the panel's `warn` levels.
  function findingsFromChecks(checks) {
    const PANEL_LEVELS = { error: 'error', warning: 'warn', warn: 'warn', info: 'info' };
    const list = Array.isArray(checks && checks.findings) ? checks.findings : [];
    const out = [];
    for (const f of list) {
      if (!f || typeof f.text !== 'string') continue;
      const text = f.text.trim();
      if (!text) continue;
      out.push({ level: PANEL_LEVELS[f.level] || 'info', text });
    }
    return out;
  }

  // Whether two finding lists say the same thing (order-insensitive).
  function findingsMatch(a, b) {
    const norm = list => (Array.isArray(list) ? list : [])
      .filter(f => f && typeof f.text === 'string')
      .map(f => (f.level || 'info') + '\u0000' + f.text)
      .sort();
    const aa = norm(a), bb = norm(b);
    if (aa.length !== bb.length) return false;
    for (let i = 0; i < aa.length; i++) if (aa[i] !== bb[i]) return false;
    return true;
  }

  // A tab still restoring keeps its design payload either as its full record
  // (already read back from IndexedDB) or as a small index entry with a key
  // that has to be read first. Returns null when neither holds a design.
  async function restoringPayload(saved, loadByKey) {
    if (saved && saved.primary) return saved;
    const key = saved && saved.key;
    if (key && typeof loadByKey === 'function') {
      const full = await loadByKey(key);
      if (full && full.primary) return full;
    }
    return null;
  }

  // Assemble and normalise the project saved from the session's tabs.
  // tabs: [{ payload (session tab shape), view?, section?, panel?, checks? }].
  function buildProject(input) {
    if (!ProjectFile) throw new Error('ProjectFile is not loaded');
    const src = input || {};
    const list = Array.isArray(src.tabs) ? src.tabs : [];
    const tabs = list.map(t => {
      const p = t && t.payload ? t.payload : {};
      return ProjectFile.tabFromPayload(p, {
        view: t ? t.view : null,
        section: t ? t.section : null,
        panel: t ? t.panel : null,
        checks: t ? t.checks : null,
        rfNets: t && Array.isArray(t.rfNets) ? t.rfNets : [],
      });
    });
    return ProjectFile.normalize({
      format: ProjectFile.FORMAT,
      version: ProjectFile.VERSION,
      savedAt: src.savedAt || new Date().toISOString(),
      activeTab: src.activeId || (tabs[0] && tabs[0].id) || null,
      globals: src.globals || {},
      tabs,
    });
  }

  // A safe download name from the project's active (or first) tab title.
  function fileName(project) {
    const tabs = project && Array.isArray(project.tabs) ? project.tabs : [];
    const active = tabs.find(t => t && t.id === (project && project.activeTab)) || tabs[0];
    let base = String((active && active.title) || 'project')
      .replace(/\.[A-Za-z0-9]+$/, '')
      .replace(/[^\w.-]+/g, '_')
      .replace(/^[_.-]+|[_.-]+$/g, '');
    if (!base) base = 'project';
    return base.slice(0, 80) + '.camview';
  }

  // Plain-language explanation of a ProjectFile validation error.
  const ERROR_TEXT = {
    BAD_FORMAT: 'This is not a CAMView project file.',
    BAD_JSON: 'The file is damaged or incomplete — it is not valid JSON.',
    UNSUPPORTED_VERSION: 'This project was saved by a newer version of CAMView. Update CAMView and try again.',
    PROTO_KEY: 'The file contains a forbidden key and was not opened.',
    TOO_LARGE: 'The project is too large to open in the browser (the limit is 64 MB of text).',
    FILE_TOO_LARGE: 'One of the files inside the project is too large to open in the browser.',
    TOO_DEEP: 'The project file is malformed: its JSON is nested too deeply.',
    TOO_MANY_TABS: 'The project has more tabs than CAMView can open (32 at most).',
    TOO_MANY_FILES: 'A design in the project has too many files (4096 at most).',
    TOO_MANY_DESIGNS: 'A tab in the project has too many extra panel boards (12 at most).',
    DUPLICATE_TAB: 'The project has two tabs with the same id.',
    EMPTY_PROJECT: 'The project has no design tabs.',
    INVALID_TAB: 'The project file has missing or damaged tab data.',
    INVALID_DESIGN: 'A design in the project is missing or damaged.',
    INVALID_SOURCE: 'A design file in the project is damaged or unsafe.',
    INVALID_PANEL: 'The panel settings saved in the project are damaged.',
    UNKNOWN_KIND: 'The project mentions a design format CAMView does not know.',
  };

  function errorMessage(err, fileName, action) {
    const verb = action || 'open';
    const code = err && err.code;
    const plain = ERROR_TEXT[code] || (err && err.message ? String(err.message) : 'The file could not be read.');
    const head = fileName ? `Could not ${verb} "${fileName}".` : `Could not ${verb} the project.`;
    let out = head + '\n' + plain;
    if (err && code && err.message && err.message !== plain)
      out += '\nDetail: ' + err.message + (err.path ? ' (' + err.path + ')' : '');
    else if (err && err.path) out += '\nWhere: ' + err.path;
    return out;
  }

  return { buildProject, checksFromFindings, findingsFromChecks, findingsMatch, restoringPayload, fileName, errorMessage, ERROR_TEXT };
});
