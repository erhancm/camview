/* CAMView — sim-calc-cards: RF calculator card wiring for the Simulation
 * Studio rail — shared variable table, single-group picker, session history
 * recall and dismissible notices. DOM-facing; settings, persistence and the
 * calculator actions are supplied by the studio through `env`. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SimCalcCards = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const CALC_FIELD_IDS = ['stCalcVswr', 'stCalcZ', 'stCalcPatchF', 'stCalcIfaF', 'stCalcIfaWt',
    'stCalcIfaH', 'stCalcQwtZ1', 'stCalcQwtZ2', 'stCalcQwtF', 'stCalcMsW', 'stCalcMsF',
    'stCalcEmbW', 'stCalcEmbH2', 'stCalcEmbEr2', 'stCalcVarSweepMin', 'stCalcVarSweepMax', 'stCalcVarSweepN',
    'stCalcSolveZ', 'stCalcFieldGap', 'stCalcFieldGw'];

  function create(env) {
    const doc = env.document || (typeof document !== 'undefined' ? document : null);
    const el = id => (doc ? doc.getElementById(id) : null);
    const settings = () => env.getSettings();
    const varTable = () => env.getVarTable();
    const varMod = () => env.getVarMod();

    // ---------- notices ----------
    // Each notice is shown once: analysis warnings in the Overview check list
    // (app-sim-studio.js stRenderOverview, with their own dismiss buttons), the
    // calculator's notice in the rail card beside the calculator.
    function checkNotices() {
      const last = env.getLast();
      const lastMod = env.getNoticesMod();
      return (last && lastMod) ? lastMod.noticesFromChecks(last.checks || []) : [];
    }
    function calcNoticeList() {
      const pick = el('stCalcPick');
      const group = pick && pick.value ? pick.value : 'impedance';
      return env.calcNotices[group] ? [env.calcNotices[group]] : [];
    }
    function noticeList() { return checkNotices().concat(calcNoticeList()); }
    function renderNotices() {
      const host = el('stNotices'), count = el('stNoticeCount'), empty = el('stNoticesEmpty');
      if (!host) return;
      const all = calcNoticeList();
      const mod = env.getNoticesMod();
      const active = mod ? mod.filterNotices(all, settings().notices) : all;
      host.textContent = '';
      for (const n of active) {
        const li = doc.createElement('li');
        li.className = 'st-notice';
        li.dataset.noticeId = n.id;
        const body = doc.createElement('div');
        body.className = 'st-notice-text';
        const b = doc.createElement('b');
        b.textContent = n.title;
        body.appendChild(b);
        if (n.text) body.appendChild(doc.createTextNode(' — ' + n.text));
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = 'st-notice-x';
        btn.textContent = '×';
        btn.title = 'Dismiss this notice until its value changes';
        btn.setAttribute('aria-label', 'Dismiss notice: ' + n.title);
        btn.addEventListener('click', () => dismissNotice(n.id));
        li.appendChild(body);
        li.appendChild(btn);
        host.appendChild(li);
      }
      if (count) count.textContent = String(active.length);
      if (empty) empty.hidden = active.length > 0;
      const card = el('stNoticesCard');
      if (card) card.hidden = active.length === 0;
    }
    function dismissNotice(id) {
      const n = noticeList().find(x => x.id === id);
      const mod = env.getNoticesMod();
      if (!n || !mod) return;
      settings().notices = mod.dismiss(settings().notices, n);
      env.save();
      env.refreshResults();
      renderNotices();
      // keyboard focus moves to the next dismiss button in the same list
      const inCalc = calcNoticeList().some(x => x.id === id);
      const hostEl = el(inCalc ? 'stNotices' : 'stOvChecks');
      const next = hostEl && hostEl.querySelector('.st-notice-x');
      const fallback = el(inCalc ? 'stCalcPick' : 'stOvChecks');
      if (next) { try { next.focus({ preventScroll: true }); } catch (e) { /* older browsers */ } }
      else if (fallback) { try { fallback.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }
    }
    function setCalcNotice(group, notice) {
      if (notice) env.calcNotices[group] = notice;
      else delete env.calcNotices[group];
      renderNotices();
    }

    // ---------- variables (RayRF Variable Studio parity) ----------
    // Each row is Name / Value / optional Min / Max. Rows serialise to
    // "name=expr; ..." (kept in the hidden stCalcVars input for history recall)
    // and validate through RfCalcVars + RfCalcVarTable.
    function rowEls() {
      return Array.from(doc.querySelectorAll('#stCalcVarRows .st-var-row'));
    }
    function readRows() {
      return rowEls().map(row => ({
        name: (row.querySelector('.st-var-name') || {}).value || '',
        value: (row.querySelector('.st-var-value') || {}).value || '',
        min: (row.querySelector('.st-var-min') || {}).value || '',
        max: (row.querySelector('.st-var-max') || {}).value || '',
      }));
    }
    function rowNode(r) {
      const row = doc.createElement('div');
      row.className = 'st-var-row';
      row.dataset.varRow = '1';
      const defs = [
        ['name', 'st-var-name', 'Variable name', 'name', r.name],
        ['value', 'st-var-value', 'Value or formula', 'value/expr', r.value],
        ['min', 'st-var-min', 'Minimum', 'min', r.min],
        ['max', 'st-var-max', 'Maximum', 'max', r.max],
      ];
      for (const [field, cls, label, ph, val] of defs) {
        const inp = doc.createElement('input');
        inp.type = 'text'; inp.className = cls;
        inp.value = val == null ? '' : String(val);
        inp.placeholder = ph; inp.autocomplete = 'off'; inp.spellcheck = false;
        inp.setAttribute('aria-label', label); inp.dataset.varField = field;
        if (field === 'min' || field === 'max') inp.inputMode = 'decimal';
        row.appendChild(inp);
      }
      const del = doc.createElement('button');
      del.type = 'button'; del.className = 'st-var-del'; del.textContent = '×';
      del.title = 'Remove this variable'; del.setAttribute('aria-label', 'Remove variable');
      row.appendChild(del);
      return row;
    }
    function writeRows(rows) {
      const host = el('stCalcVarRows'); if (!host) return;
      const table = varTable();
      const list = (table && table.normalizeRows) ? table.normalizeRows(rows) : [];
      host.textContent = '';
      const shown = list.length ? list : [{ name: '', value: '', min: '', max: '' }];
      for (const r of shown) host.appendChild(rowNode(r));
    }
    function text() {
      const rows = readRows();
      const table = varTable();
      return (table && table.textFromRows) ? table.textFromRows(rows) : '';
    }
    // Parse errors are shown inline under the table; a plain field still
    // evaluates while a row is mid-edit, only references to broken variables fail.
    function state() {
      const errBox = el('stCalcVarsErr');
      const rows = readRows();
      const table = varTable();
      const mod = varMod();
      const res = (table && table.parse) ? table.parse(rows, mod)
        : { vars: {}, error: '', bounds: {}, fieldErrors: [] };
      const hidden = el('stCalcVars');
      if (hidden) {
        hidden.value = table ? table.textFromRows(rows) : '';
        hidden.setAttribute('aria-invalid', res.error ? 'true' : 'false');
      }
      if (errBox) errBox.textContent = res.error || '';
      const els = rowEls();
      for (const rowEl of els) {
        for (const inp of rowEl.querySelectorAll('input')) {
          inp.removeAttribute('aria-invalid'); inp.removeAttribute('title');
        }
      }
      for (const fe of (res.fieldErrors || [])) {
        const rowEl = els[fe.row]; if (!rowEl) continue;
        const inp = rowEl.querySelector('.st-var-' + fe.field) || rowEl.querySelector('input');
        if (inp) { inp.setAttribute('aria-invalid', 'true'); inp.title = fe.message; }
      }
      return { vars: res.vars, error: res.error, bounds: res.bounds || {}, rows };
    }
    function sync(editedInput) {
      const st = state();
      const table = varTable();
      if (table && table.activeRows) {
        settings().calcVars = table.activeRows(st.rows);
        env.save();
      }
      validateFields(); env.updateCalc();
      if (editedInput && editedInput.closest) {
        const rowEl = editedInput.closest('.st-var-row');
        const nameInp = rowEl ? rowEl.querySelector('.st-var-name') : null;
        const name = nameInp ? nameInp.value.trim() : '';
        const sw = el('stCalcVarSweepName');
        if (name && sw && sw.value.trim() === name) sweepFill(st.bounds);
      }
      return st;
    }
    function add() {
      const host = el('stCalcVarRows'); if (!host) return;
      const rows = Array.from(host.querySelectorAll('.st-var-row'));
      for (const row of rows) {
        const blank = Array.from(row.querySelectorAll('input')).every(i => !String(i.value || '').trim());
        if (blank) { const inp = row.querySelector('.st-var-name'); if (inp) inp.focus(); return; }
      }
      const table = varTable();
      if (rows.length >= ((table && table.MAX_ROWS) || 32)) return;
      const row = rowNode({ name: '', value: '', min: '', max: '' });
      host.appendChild(row);
      const inp = row.querySelector('.st-var-name'); if (inp) inp.focus();
    }
    function remove(rowEl) {
      const host = el('stCalcVarRows'); if (!host || !rowEl) return;
      rowEl.remove();
      if (!host.querySelector('.st-var-row')) host.appendChild(rowNode({ name: '', value: '', min: '', max: '' }));
      sync();
      const inp = host.querySelector('.st-var-name'); if (inp) inp.focus();
    }
    // Optional Min/Max bounds feed the sweep range when the sweep variable matches.
    function sweepFill(bounds) {
      const nameEl = el('stCalcVarSweepName'), minEl = el('stCalcVarSweepMin'), maxEl = el('stCalcVarSweepMax');
      if (!nameEl) return false;
      const b = (bounds || state().bounds || {})[nameEl.value.trim()];
      if (!b) return false;
      let hit = false;
      if (b.min != null && minEl) { minEl.value = String(b.min); hit = true; }
      if (b.max != null && maxEl) { maxEl.value = String(b.max); hit = true; }
      return hit;
    }
    // Re-validate every field against the current variables so inline errors
    // follow variable edits without discarding the last result.
    function validateFields() {
      const vars = state().vars;
      const mod = varMod();
      for (const id of CALC_FIELD_IDS) {
        const field = el(id);
        if (!field) continue;
        const src = String(field.value == null ? '' : field.value).trim();
        if (!src) continue;
        try {
          if (mod && mod.evalField) mod.evalField(src, vars);
          field.removeAttribute('aria-invalid'); field.title = '';
        } catch (e) {
          field.setAttribute('aria-invalid', 'true'); field.title = e.message || String(e);
        }
      }
    }

    // ---------- one calculator group at a time (RayRF parity) ----------
    // Hidden groups keep their inputs and results, so switching back restores
    // the last answer; the shared Variables box and the history card live
    // outside the groups.
    function showGroup(id, persist) {
      const mod = env.getGroups();
      const gid = mod && mod.isGroup && mod.isGroup(id) ? id : 'impedance';
      const pick = el('stCalcPick');
      if (pick && pick.value !== gid) pick.value = gid;
      for (const box of doc.querySelectorAll('#simStudio .st-calc-group')) {
        box.hidden = box.dataset.calcGroup !== gid;
      }
      if (persist !== false && settings().calcGroup !== gid) { settings().calcGroup = gid; env.save(); }
      renderNotices();
      return gid;
    }

    // ---------- calculator history (session-only) ----------
    let histStore = null;
    let replaying = false;

    function store() {
      const mod = env.getHistoryMod();
      if (!histStore && mod && mod.createHistory) {
        histStore = mod.createHistory({ limit: 6 });
      }
      return histStore;
    }
    function histFields(ids) {
      const out = {};
      for (const id of ids) {
        const field = el(id);
        if (field) out[id] = String(field.value == null ? '' : field.value).trim();
      }
      return out;
    }
    function record(kind, ids, summary) {
      if (replaying) return;
      const s = store();
      if (!s) return;
      const fields = histFields(ids);
      const varsText = text();
      if (varsText) fields.stCalcVars = varsText;
      s.add({ kind, fields, summary });
      renderHistory();
    }
    function renderHistory() {
      const listEl = el('stCalcHistList'), empty = el('stCalcHistEmpty'),
        countEl = el('stCalcHistCount'), clearBtn = el('stCalcHistClear');
      if (!listEl) return;
      const s = store();
      const rows = s ? s.list() : [];
      listEl.textContent = '';
      for (let i = 0; i < rows.length; i++) {
        const e = rows[i];
        const li = doc.createElement('li');
        const b = doc.createElement('button');
        b.type = 'button';
        b.className = 'st-hist-item';
        b.dataset.histIndex = String(i);
        b.title = 'Recall these inputs and recalculate';
        const kind = doc.createElement('span');
        kind.className = 'st-hist-kind';
        kind.textContent = e.label + (e.fields.stCalcLayer ? ' · L' + e.fields.stCalcLayer : '');
        const sum = doc.createElement('span');
        sum.className = 'st-hist-sum';
        sum.textContent = e.summary;
        b.appendChild(kind); b.appendChild(sum);
        li.appendChild(b);
        listEl.appendChild(li);
      }
      if (empty) empty.hidden = rows.length > 0;
      if (countEl) countEl.textContent = String(rows.length);
      if (clearBtn) clearBtn.disabled = rows.length === 0;
    }
    function recall(index) {
      const s = store();
      const rows = s ? s.list() : [];
      const e = rows[index];
      if (!e) return;
      const gmod = env.getGroups();
      if (gmod && gmod.groupForKind) {
        const grp = gmod.groupForKind(e.kind);
        if (grp) showGroup(grp, true);
      }
      for (const id of Object.keys(e.fields)) {
        const field = el(id);
        if (!field) continue;
        if (field.tagName === 'SELECT' && ![...field.options].some(o => o.value === e.fields[id])) continue;
        field.value = e.fields[id];
      }
      restoreVars(e.fields);
      if (!env.hasCalculator || !env.hasCalculator(e.kind)) return;
      replaying = true;
      try { env.runCalculator(e.kind); } finally { replaying = false; }
      renderHistory();
    }
    // Recall restores the expression values from history while keeping any
    // Min/Max bounds already configured for the same variable name.
    function restoreVars(fields) {
      if (!fields || fields.stCalcVars == null) return;
      const keep = {};
      for (const r of readRows()) if (r.name) keep[r.name] = r;
      const table = varTable();
      const base = (table && table.rowsFromText) ? table.rowsFromText(fields.stCalcVars) : [];
      const rows = base.map(r => {
        const old = keep[r.name] || { min: '', max: '' };
        return { name: r.name, value: r.value, min: old.min || '', max: old.max || '' };
      });
      writeRows(rows);
      state();
    }
    function clearHistory() {
      const s = store();
      if (s) s.clear();
      renderHistory();
    }

    return {
      notices: { list: noticeList, render: renderNotices, dismiss: dismissNotice, setCalcNotice },
      vars: { rowEls, readRows, rowNode, writeRows, text, state, sync, add, remove, sweepFill, validateFields },
      groups: { show: showGroup },
      hist: { store, fields: histFields, record, render: renderHistory, recall, restoreVars, clear: clearHistory },
    };
  }

  return { create, CALC_FIELD_IDS };
});
