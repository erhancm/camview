/* CAMView — Gerber job-file (.gbrjob) parser, split out of gerber-parse.js.
 *
 * Pure data in / data out: no DOM, no network. Loaded as a classic script
 * (window.GerberJob) and via require() in Node. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.GerberJob = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function parseJob(text) {
    const out = { map: {}, warnings: [] };
    let j;
    try { j = JSON.parse(text); } catch (e) { out.warnings.push('Invalid Gerber job file: ' + e.message); return out; }
    const base = s => String(s || '').replace(/\\/g, '/').split('/').pop().toLowerCase();
    if (Array.isArray(j.FilesAttributes)) {
      for (const f of j.FilesAttributes) {
        if (!f || !f.Path) continue;
        out.map[base(f.Path)] = f.FileFunction;
        out.map[String(f.Path).replace(/\\/g, '/').toLowerCase()] = f.FileFunction;
      }
    }
    if (j.GeneralSpecs && j.GeneralSpecs.ProjectId) out.project = j.GeneralSpecs.ProjectId.Name || '';
    return out;
  }

  return { parseJob };
});
