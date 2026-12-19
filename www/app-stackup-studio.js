'use strict';
// CAMView — Stackup Studio window.
// A full stackup configurator: material library, layer editor, symmetric
// build tools, validation, impedance width solver and width sweep.

(function () {
  let dlg = null, st = null, inited = false, st_opener = null;
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const f3 = v => Number.isFinite(+v) ? (+v).toFixed(3) : '–';
  // app-help.js (loaded later) owns the icon sprite URL; rows render after load.
  const sssIcon = n => typeof icon === 'function' ? icon(n) : '';

  // Numeric fields accept plain numbers or expressions (ExprEval). Raw text is
  // kept per field so a re-render shows the formula, not just its result.
  function clearExprs() { if (st) { st.exprs = {}; st.errors = {}; } }
  function parseVarText(text) {
    const out = {};
    for (const part of String(text || '').split(/[;,\n]+/)) {
      const s = part.trim(); if (!s) continue;
      const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+)$/.exec(s);
      if (!m) throw Object.assign(new Error('Expected name=expression ("' + s + '")'), { name: 'ExprError' });
      if (Object.prototype.hasOwnProperty.call(out, m[1])) throw Object.assign(new Error('Duplicate variable "' + m[1] + '"'), { name: 'ExprError' });
      out[m[1]] = m[2].trim();
    }
    return out;
  }
  function evalFieldValue(f, raw, vars) {
    if (typeof ExprEval === 'undefined' || !ExprEval.evaluate) throw new Error('Expression module not loaded.');
    if (!String(raw).trim()) throw Object.assign(new Error('Empty expression'), { name: 'ExprError' });
    const v = ExprEval.evaluate(String(raw), vars || {});
    if (f === 't') return Math.max(0.0005, v);
    return v;
  }
  // Re-evaluate variables and every expression field; inline errors per cell.
  function recalcExprs() {
    const varsBox = $('sssVars'), varsErrBox = $('sssVarsErr');
    let vars = {};
    let varsError = '';
    try {
      vars = ExprEval.resolveBindings(parseVarText(varsBox ? varsBox.value : ''));
    } catch (e) { varsError = e.message || String(e); }
    if (varsBox) varsBox.setAttribute('aria-invalid', varsError ? 'true' : 'false');
    if (varsErrBox) varsErrBox.textContent = varsError;
    for (const key of Object.keys(st.exprs)) {
      const sp = key.indexOf(':');
      const i = +key.slice(0, sp), f = key.slice(sp + 1);
      const layer = st.stack && st.stack.layers ? st.stack.layers[i] : null;
      try {
        if (!layer) throw new Error('Layer no longer exists');
        const v = evalFieldValue(f, st.exprs[key], vars);
        layer[f] = v;
        delete st.errors[key];
        const inp = $('sssTable') && $('sssTable').querySelector('[data-sss-idx="' + i + '"][data-f="' + f + '"]');
        if (inp) {
          inp.removeAttribute('aria-invalid');
          inp.title = '= ' + (Number.isFinite(v) ? ''.concat(+v.toFixed(6)) : v);
        }
      } catch (e) {
        st.errors[key] = e.message || String(e);
        const inp = $('sssTable') && $('sssTable').querySelector('[data-sss-idx="' + i + '"][data-f="' + f + '"]');
        if (inp) { inp.setAttribute('aria-invalid', 'true'); inp.title = st.errors[key]; }
      }
      const errBox = $('sssTable') && $('sssTable').querySelector('[data-sss-err="' + key + '"]');
      if (errBox) errBox.textContent = st.errors[key] || '';
    }
    return !varsError && !Object.keys(st.errors).length;
  }

  function norm(stack) {
    const s = JSON.parse(JSON.stringify(stack || {}));
    s.layers = Array.isArray(s.layers) ? s.layers : [];
    let ci = 0;
    for (const l of s.layers) {
      l.t = +l.t > 0 ? +l.t : 0.001;
      if (l.kind === 'copper') { l.index = ++ci; l.name = 'L' + ci + (ci === 1 ? ' top' : ''); }
      else { if (!l.kind) l.kind = 'core'; if (!l.name) l.name = l.kind === 'core' ? 'Core' : 'Prepreg'; if (l.er == null) l.er = 4.4; if (l.tand == null) l.tand = 0.02; if (!l.material) l.material = l.kind === 'core' ? 'FR-4 core' : 'FR-4 prepreg'; }
    }
    const last = s.layers.filter(l => l.kind === 'copper').pop();
    if (last && ci > 1) last.name = 'L' + ci + ' bottom';
    s.copper = ci;
    s.erFreq = s.erFreq ?? 1;
    if (!s.name) s.name = 'Custom stackup';
    if (!s.id) s.id = 'custom-' + Date.now().toString(36);
    return s;
  }
  function total(s) { return (s.layers || []).reduce((a, l) => a + (+l.t || 0), 0); }
  function cuNums(s) { return (s.layers || []).filter(l => l.kind === 'copper').length; }
  function summary(s) {
    const tot = total(s), n = cuNums(s), warnings = [];
    const L = s.layers || [];
    if (n < 2) warnings.push('At least two copper layers are needed for a reference plane.');
    for (let i = 1; i < L.length; i++) if (L[i].kind === 'copper' && L[i - 1].kind === 'copper') warnings.push(`L${L[i].index}: two copper layers are adjacent (no dielectric between).`);
    for (let i = 0; i < L.length; i++) if (L[i].kind !== 'copper') {
      const above = L.slice(0, i).some(x => x.kind === 'copper'), below = L.slice(i + 1).some(x => x.kind === 'copper');
      if (!above || !below) warnings.push(`Dielectric at row ${i + 1} is outside the copper stack.`);
    }
    const half = Math.floor(L.length / 2);
    let sym = L.length % 2 === 1 || L.length % 2 === 0;
    if (L.length % 2 === 1) sym = L[0].kind === 'copper';
    else { sym = true; for (let i = 0; i < half; i++) { const a = L[i], b = L[L.length - 1 - i]; if (a.kind !== b.kind) { sym = false; break; } } }
    if (!sym) warnings.push('The build is not symmetric (top vs bottom layer kinds differ) — can cause board warpage.');
    return { tot, n, warnings, symmetric: sym };
  }
  function matById(id) { return typeof PCBMaterials !== 'undefined' && PCBMaterials.byId ? PCBMaterials.byId(id) : null; }
  function materialList() {
    if (typeof PCBMaterials === 'undefined') return [];
    const q = (st.matQuery || '').trim().toLowerCase();
    const fam = st.matFamily || 'all';
    let list = PCBMaterials.MATERIALS || [];
    if (fam !== 'all') list = list.filter(m => m.family === fam);
    if (q) list = list.filter(m => (m.name + ' ' + m.manufacturer + ' ' + (m.use || '') + ' ' + m.family).toLowerCase().includes(q));
    return list;
  }
  function fromMaterial(matId, copperLayers = 4, thicknessMm = 1.6) {
    const mat = matById(matId) || (typeof PCBMaterials !== 'undefined' ? PCBMaterials.MATERIALS[0] : null);
    if (!mat) return null;
    const n = Math.max(2, Math.min(16, Math.round(copperLayers)));
    const outer = 0.035, inner = 0.0175;
    const cuTotal = 2 * outer + (n - 2) * inner;
    const dl = Math.max(0.05, (thicknessMm - cuTotal) / (n - 1));
    const layers = [];
    for (let i = 0; i < n; i++) {
      const outerL = i === 0 || i === n - 1;
      layers.push({ kind: 'copper', t: outerL ? outer : inner, weight: outerL ? '1 oz' : '0.5 oz' });
      if (i < n - 1) {
        const core = (i % 2 === 0);
        layers.push({ kind: core ? 'core' : 'prepreg', t: dl, material: mat.name, er: mat.er, tand: mat.tand });
      }
    }
    return norm({
      id: 'custom-' + mat.id + '-' + n + 'L', fab: (typeof simSettings !== 'undefined' && simSettings.fab) || 'custom',
      name: mat.name + ' ' + n + '-layer ' + thicknessMm + ' mm', thickness: thicknessMm, verified: false,
      erFreq: mat.testFreqGHz || 1, mask: { t: 0.0152, er: 3.8, tand: 0.02 },
      note: `Custom ${n}-layer stackup on ${mat.name} (Dk ${mat.er}, Df ${mat.tand} at ${mat.testFreqGHz || 1} GHz). Built in Stackup Studio; layer split is a starting point — edit thicknesses below.`,
      layers,
    });
  }
  function makeSymmetric(s0) {
    const s = JSON.parse(JSON.stringify(s0));
    const L = s.layers;
    const cuIdx = L.map((l, i) => l.kind === 'copper' ? i : -1).filter(i => i >= 0);
    if (cuIdx.length < 3) return s;
    // Mirror the upper half around the centre copper (odd count) or the middle dielectric (even).
    const cut = Math.ceil(L.length / 2);
    const top = L.slice(0, cut);
    let bottom = top.slice().reverse().map(l => Object.assign({}, l));
    if (L.length % 2 === 0 && top[top.length - 1].kind === 'copper') {
      // even length and middle is between copper layers: mirror top excluding the last copper
      const half = top.slice(0, -1);
      bottom = top.slice().reverse().concat(half.slice().reverse());
    }
    s.layers = top.concat(bottom);
    // For even copper counts the mirror must not duplicate the centre copper.
    if (s.layers.filter(l => l.kind === 'copper').length !== cuIdx.length && cuIdx.length % 2 === 0) {
      const mid = Math.floor(s.layers.length / 2);
      if (s.layers[mid].kind === 'copper') s.layers.splice(mid, 1);
    }
    return norm(s);
  }
  function ops(s, op, idx) {
    const x = JSON.parse(JSON.stringify(s));
    if (op === 'up' && idx > 0) { [x.layers[idx - 1], x.layers[idx]] = [x.layers[idx], x.layers[idx - 1]]; }
    else if (op === 'down' && idx < x.layers.length - 1) { [x.layers[idx + 1], x.layers[idx]] = [x.layers[idx], x.layers[idx + 1]]; }
    else if (op === 'del') {
      if (x.layers[idx].kind === 'copper' && cuNums(x) <= 2) return x;
      x.layers.splice(idx, 1);
    } else if (op === 'addDiel') {
      const ref = x.layers[idx] && x.layers[idx].kind !== 'copper' ? x.layers[idx] : { material: 'FR-4', er: 4.4, tand: 0.02 };
      x.layers.splice(idx + 1, 0, { kind: 'prepreg', t: 0.05, material: ref.material || 'FR-4', er: ref.er ?? 4.4, tand: ref.tand ?? 0.02, name: 'Prepreg' });
    } else if (op === 'addCu') {
      const last = x.layers[x.layers.length - 1];
      if (last && last.kind === 'copper') {
        x.layers.push({ kind: 'core', t: 0.2, material: 'FR-4 core', er: 4.4, tand: 0.02, name: 'Core' });
        x.layers.push({ kind: 'copper', t: 0.035, weight: '1 oz' });
      }
    }
    return norm(x);
  }

  function markup() {
    return `<dialog id="stackupStudio" aria-labelledby="sssTitle">
      <header class="sss-top">
        <h2 id="sssTitle">Stackup Studio</h2>
        <small>Material library · layer editor · impedance solver</small>
        <span class="grow"></span>
        <button type="button" id="sssApply" class="primary">Use for this board</button>
        <button type="button" id="sssClose">Close</button>
      </header>
      <div class="sss-body">
        <aside class="sss-pane" aria-label="Material library">
          <h3>Material library</h3>
          <div class="sss-filters"><input id="sssMatSearch" type="search" placeholder="Search Dk, Df, name, vendor…"></div>
          <select id="sssMatFamily" style="width:100%;margin-bottom:6px"></select>
          <p class="sss-note" id="sssMatHint">Click a material to apply it to the selected dielectric layer (or choose the default for new layers).</p>
          <div class="sss-mat-list" id="sssMatList"></div>
        </aside>
        <section class="sss-center">
          <div class="sss-toolbar">
            <select id="sssBuildCu" title="Copper count for the quick build"><option value="2">2-layer</option><option value="4" selected>4-layer</option><option value="6">6-layer</option><option value="8">8-layer</option><option value="10">10-layer</option></select>
            <input id="sssBuildT" type="number" step="0.05" min="0.2" max="10" value="1.6" title="Finished thickness mm" style="width:78px">
            <button type="button" id="sssBuild" title="Build a symmetric stackup from the selected material">Build from material</button>
            <span style="flex:1"></span>
            <button type="button" id="sssAddDiel">+ dielectric</button>
            <button type="button" id="sssAddCu">+ copper</button>
            <button type="button" id="sssSym" title="Mirror the upper half onto the lower half">Make symmetric</button>
            <button type="button" id="sssImport">Import…</button>
            <button type="button" id="sssExport">Export</button>
            <input id="sssFile" type="file" accept=".json,application/json" hidden>
          </div>
          <div style="display:flex;gap:8px;align-items:center;margin-bottom:6px">
            <span style="color:#8c98ab;font-size:11px">Name</span>
            <input id="sssName" type="text" style="flex:1;min-width:180px">
            <span id="sssBadge" style="font-size:10.5px;color:#8c98ab"></span>
          </div>
          <div class="sss-varsbar">
            <span class="sss-varslabel" title="Named values usable in thickness, Dk and Df fields, e.g. h=0.2">Variables</span>
            <input id="sssVars" type="text" placeholder="e.g. h=0.2; core=h/2" aria-label="Expression variables" aria-describedby="sssVarsErr" autocomplete="off" spellcheck="false">
            <span class="sss-verr" id="sssVarsErr" role="status"></span>
          </div>
          <div class="sss-table-wrap">
            <table class="sss-table" id="sssTable"></table>
          </div>
          <p class="sss-note">Thickness, Dk and Df accept numbers or formulas (e.g. <code>h/2</code>, <code>sqrt(2)*1.6</code>; trig in degrees) with optional Variables above. Click a dielectric row to select it, then pick a material from the library. Edits apply to the 2D field solver and the 3D model.</p>
        </section>
        <aside class="sss-pane" aria-label="Stackup summary and impedance">
          <h3>Stackup</h3>
          <canvas id="sssPreview" role="img" aria-label="Stackup drawing"></canvas>
          <div id="sssSummary" style="margin-top:9px"></div>
          <div id="sssWarnings"></div>
          <div class="sss-zbox">
            <h3 style="margin-bottom:6px">Impedance solver</h3>
            <div class="row"><span>Layer</span><select id="sssZLayer"></select></div>
            <div class="row"><span>Type</span><select id="sssZType"><option value="auto">Auto (stack position)</option><option value="microstrip">Microstrip</option><option value="stripline">Stripline</option><option value="cpwg">Grounded CPW</option></select></div>
            <div class="row"><span>Target Z₀</span><input id="sssZZ" type="number" value="50" min="10" max="200" step="1"><span>Ω</span></div>
            <div class="row"><span>Gap s</span><input id="sssZGap" type="number" value="0.2" min="0.02" max="5" step="0.01"><span>mm</span></div>
            <button type="button" id="sssZSolve" class="primary" style="width:100%;margin-top:5px">Solve trace width</button>
            <div class="sss-zres" id="sssZRes">—</div>
            <canvas id="sssSweep" role="img" aria-label="Width sweep chart"></canvas>
            <p class="sss-note">Width sweep: Z₀ vs trace width on the selected layer. Uses the same 2D cross-section solver as the RF studio.</p>
          </div>
        </aside>
      </div>
    </dialog>`;
  }

  function open(opts) {
    if (!inited) init();
    let base = null;
    try { base = typeof simSelectedStack === 'function' ? simSelectedStack() : null; } catch (e) { base = null; }
    if (!base && typeof simSettings !== 'undefined' && window.Board3DStackup) base = Board3DStackup.pick(simSettings.fab || 'jlcpcb', typeof simCopperCount === 'function' ? simCopperCount() : 4);
    st.stack = norm(base || { layers: [] });
    st.selected = -1;
    clearExprs();
    if ($('sssVars')) $('sssVars').value = '';
    if ($('sssVarsErr')) $('sssVarsErr').textContent = '';
    st.matId = (PCBMaterials && PCBMaterials.MATERIALS[0] ? PCBMaterials.MATERIALS[0].id : '');
    fillFamilies();
    if (!dlg.open) {
      st_opener = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
      dlg.showModal();
    }
    renderAll();
  }
  function init() {
    inited = true;
    if (!dlg) {
      const wrap = document.createElement('div');
      wrap.innerHTML = markup();
      dlg = wrap.firstElementChild;
      document.body.appendChild(dlg);
    }
    st = { stack: null, selected: -1, matQuery: '', matFamily: 'all', matId: '', exprs: {}, errors: {} };
    $('sssClose').addEventListener('click', () => dlg.close());
    dlg.addEventListener('cancel', e => { e.preventDefault(); dlg.close(); });
    // return keyboard focus to whatever opened the dialog (the studio's Stackup button)
    dlg.addEventListener('close', () => {
      const o = st_opener; st_opener = null;
      if (o && o.isConnected && typeof o.focus === 'function') { try { o.focus(); } catch (e) { /* ignore */ } }
    });
    $('sssMatSearch').addEventListener('input', () => { st.matQuery = $('sssMatSearch').value; renderMaterials(); });
    $('sssMatFamily').addEventListener('change', () => { st.matFamily = $('sssMatFamily').value; renderMaterials(); });
    $('sssMatList').addEventListener('click', e => {
      const row = e.target.closest('[data-mat]');
      if (!row) return;
      const keyboard = !!(document.activeElement && document.activeElement.closest && document.activeElement.closest('#sssMatList .sss-mat'));
      const id = row.dataset.mat; const mat = matById(id);
      st.matId = id;
      if (mat) {
        let idx = st.selected;
        if (idx < 0 || !st.stack.layers[idx] || st.stack.layers[idx].kind === 'copper') {
          idx = st.stack.layers.findIndex(l => l.kind !== 'copper');
          st.selected = idx;
        }
        if (idx >= 0 && st.stack.layers[idx] && st.stack.layers[idx].kind !== 'copper') {
          const l = st.stack.layers[idx];
          l.material = mat.name; l.er = mat.er; l.tand = mat.tand;
          delete st.exprs[idx + ':er']; delete st.exprs[idx + ':tand'];
          delete st.errors[idx + ':er']; delete st.errors[idx + ':tand'];
          st.stack = norm(st.stack);
          renderTable(); renderSummary(); renderPreview(); renderMaterials();
          const hint = $('sssMatHint'); if (hint) hint.textContent = `Applied ${mat.name} to ${l.name || 'dielectric'} (Dk ${mat.er}, Df ${mat.tand}).`;
        } else {
          const hint = $('sssMatHint'); if (hint) hint.textContent = `Selected ${mat.name} — used by "Build from material" and new dielectric layers. Click a dielectric row to apply it directly.`;
          renderMaterials(); if (st.selected < 0) renderSummary();
        }
        // the list is re-rendered: keep keyboard focus on the card that was activated
        if (keyboard) {
          const again = [...$('sssMatList').children].find(el => el.dataset && el.dataset.mat === id);
          if (again) again.focus();
        }
      }
    });
    $('sssBuild').addEventListener('click', () => {
      const n = +$('sssBuildCu').value || 4, t = +$('sssBuildT').value || 1.6;
      const built = fromMaterial(st.matId, n, t);
      if (built) { st.stack = built; st.selected = -1; clearExprs(); renderAll(); }
    });
    $('sssAddDiel').addEventListener('click', () => {
      let idx = st.selected;
      if (idx < 0) { idx = Math.max(0, st.stack.layers.length - 2); }
      st.stack = ops(st.stack, 'addDiel', idx); st.selected = Math.min(idx + 1, st.stack.layers.length - 1); clearExprs(); renderAll();
    });
    $('sssAddCu').addEventListener('click', () => { st.stack = ops(st.stack, 'addCu', 0); clearExprs(); renderAll(); });
    $('sssSym').addEventListener('click', () => { st.stack = makeSymmetric(st.stack); clearExprs(); renderAll(); });
    $('sssImport').addEventListener('click', () => $('sssFile').click());
    $('sssFile').addEventListener('change', e => {
      const f = e.target.files && e.target.files[0]; if (!f) return;
      const rd = new FileReader();
      rd.onload = () => {
        try {
          const obj = JSON.parse(String(rd.result));
          const s = obj.stackup || obj.stack || obj;
          if (!s || !Array.isArray(s.layers)) throw new Error('Not a stackup JSON file');
          st.stack = norm(s); st.selected = -1; clearExprs(); renderAll();
        } catch (err) { alert('Could not import: ' + (err.message || err)); }
      };
      rd.readAsText(f); e.target.value = '';
    });
    $('sssExport').addEventListener('click', () => {
      const payload = JSON.stringify({ schema: 'camview.stackup.v1', stackup: st.stack }, null, 2);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([payload], { type: 'application/json' }));
      a.download = String(st.stack.id || 'stackup').replace(/[^\w.-]+/g, '_') + '.json';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1200);
    });
    $('sssName').addEventListener('input', () => { st.stack.name = $('sssName').value; renderSummary(); });
    $('sssTable').addEventListener('input', e => {
      const t = e.target;
      if (t.dataset.sssIdx === undefined) return;
      const i = +t.dataset.sssIdx, f = t.dataset.f;
      if (!st.stack.layers[i]) return;
      if (f === 'material') {
        const mat = materialList().find(m => m.name === t.value) || matById(t.value);
        st.stack.layers[i].material = t.value;
        if (mat) { st.stack.layers[i].er = mat.er; st.stack.layers[i].tand = mat.tand; }
        delete st.exprs[i + ':er']; delete st.exprs[i + ':tand'];
        delete st.errors[i + ':er']; delete st.errors[i + ':tand'];
        renderTable(); renderPreview(); renderSummary();
        return;
      }
      if (f !== 't' && f !== 'er' && f !== 'tand') return;
      st.exprs[i + ':' + f] = t.value;
      recalcExprs();
      renderSummary(); renderPreview();
    });
    $('sssTable').addEventListener('change', e => {
      const t = e.target;
      if (t.dataset.sssIdx === undefined) return;
      const i = +t.dataset.sssIdx;
      if (t.dataset.f === 'weight') {
        const map = { '0.5 oz': 0.0175, '1 oz': 0.035, '2 oz': 0.07, '3 oz': 0.105 };
        if (map[t.value] != null) st.stack.layers[i].t = map[t.value];
        st.stack.layers[i].weight = t.value;
        delete st.exprs[i + ':t']; delete st.errors[i + ':t'];
        renderTable(); renderSummary(); renderPreview();
      }
    });
    $('sssTable').addEventListener('click', e => {
      const pick = e.target.closest('[data-sss-pick]');
      if (pick) {
        const i = +pick.dataset.sssPick;
        st.selected = i; renderTable(); renderSummary();
        const again = $('sssTable').querySelector('[data-sss-pick="' + i + '"]');
        if (again) again.focus();
        return;
      }
      const op = e.target.closest('[data-sss-op]');
      if (op) {
        const i = +op.dataset.sssOp;
        st.stack = ops(st.stack, op.dataset.sssOp2 || op.dataset.op, i);
        clearExprs();
        renderAll(); return;
      }
      const row = e.target.closest('tr[data-sss-row]');
      if (row && !e.target.closest('input,select,button')) {
        st.selected = +row.dataset.sssRow; renderTable(); renderSummary();
      }
    });
    $('sssVars').addEventListener('input', () => { recalcExprs(); renderSummary(); renderPreview(); });
    $('sssApply').addEventListener('click', applyToStudio);
    $('sssZSolve').addEventListener('click', solveWidth);
    $('sssZLayer').addEventListener('change', () => { solveWidth(); });
    $('sssZType').addEventListener('change', () => { solveWidth(); });
    $('sssZZ').addEventListener('change', () => { solveWidth(); });
    $('sssZGap').addEventListener('change', () => { solveWidth(); });
    window.openStackupStudio = open;
    window.getStackupStudio = () => st && st.stack;
  }

  function fillFamilies() {
    const sel = $('sssMatFamily');
    if (!sel || typeof PCBMaterials === 'undefined') return;
    const fams = PCBMaterials.families ? PCBMaterials.families() : [];
    sel.innerHTML = '<option value="all">All families</option>' + fams.map(f => `<option value="${esc(f.id)}">${esc(f.name)} (${f.materials.length})</option>`).join('');
    sel.value = st.matFamily || 'all';
  }
  function renderMaterials() {
    const box = $('sssMatList');
    if (!box || typeof PCBMaterials === 'undefined') { if (box) box.innerHTML = '<p class="sss-note">Material library not loaded.</p>'; return; }
    const list = materialList();
    box.innerHTML = list.map(m => `<button type="button" class="sss-mat${m.id === st.matId ? ' on' : ''}" data-mat="${esc(m.id)}" aria-pressed="${m.id === st.matId}">
      <b><span class="sw" style="background:${esc(m.color || '#4a7fa6')}"></span>${esc(m.name)}</b>
      <span>${esc(m.manufacturer || '')} · ${esc(m.use || '')}</span>
      <span class="nums">Dk ${m.er} · Df ${m.tand} @ ${m.testFreqGHz || 1} GHz · Tg ${m.tgC != null ? m.tgC + '°C' : '–'} · ${'$'.repeat(Math.max(1, Math.min(5, m.costTier || 1)))}</span>
    </button>`).join('') || '<p class="sss-note">No materials match that filter.</p>';
  }
  function renderTable() {
    const tb = $('sssTable');
    if (!tb) return;
    const L = st.stack.layers || [];
    const mats = typeof PCBMaterials !== 'undefined' ? PCBMaterials.MATERIALS : [];
    const head = '<thead><tr><th>#</th><th>Kind</th><th>Material</th><th>t (mm)</th><th>Dk εr</th><th>Df tanδ</th><th>Cu</th><th></th></tr></thead>';
    const rows = L.map((l, i) => {
      const cu = l.kind === 'copper';
      const sel = st.selected === i;
      const color = cu ? '#c9772e' : l.kind === 'core' ? '#3d6d8c' : '#4f7f5a';
      const label = cu ? (l.name || 'L' + l.index) : (l.kind === 'core' ? 'Core' : 'Prepreg');
      // dielectric rows are selectable from the keyboard too: the layer name is a
      // toggle button, so Enter/Space selects the row without a mouse
      const nameCell = cu
        ? `<td><span class="dot" style="background:${color}"></span>${label}</td>`
        : `<td><span class="dot" style="background:${color}"></span><button type="button" class="sss-pick" data-sss-pick="${i}" aria-pressed="${sel}" aria-label="Select dielectric layer ${i + 1}${sel ? ' (selected)' : ''}">${label}</button></td>`;
      const matCell = cu ? '<span style="color:#b9bdc4">copper</span>'
        : `<select data-sss-idx="${i}" data-f="material" title="Substrate material">
             ${mats.map(m => `<option value="${esc(m.name)}"${m.name === l.material ? ' selected' : ''}>${esc(m.name)}</option>`).join('')}
             ${mats.some(m => m.name === l.material) ? '' : `<option value="${esc(l.material || '')}" selected>${esc(l.material || 'custom')}</option>`}
           </select>`;
      const num = (f, v) => {
        const key = i + ':' + f;
        const raw = Object.prototype.hasOwnProperty.call(st.exprs, key) ? st.exprs[key] : v;
        const err = st.errors[key] || '';
        return `<input type="text" inputmode="decimal" autocomplete="off" spellcheck="false" data-sss-idx="${i}" data-f="${f}" value="${esc(raw)}"${err ? ' aria-invalid="true" title="' + esc(err) + '"' : ''}><div class="sss-err" data-sss-err="${key}" role="status">${esc(err)}</div>`;
      };
      const weightSel = cu ? `<select data-sss-idx="${i}" data-f="weight">${['0.5 oz', '1 oz', '2 oz', '3 oz'].map(w => `<option${w === l.weight ? ' selected' : ''}>${w}</option>`).join('')}</select>` : '–';
      return `<tr data-sss-row="${i}" class="${cu ? 'cu' : (sel ? 'sel' : '')}" style="${sel ? 'background:rgba(76, 194, 255, .16)' : ''}">
        ${nameCell}
        <td>${esc(l.kind)}</td>
        <td>${matCell}</td>
        <td>${num('t', (+l.t).toFixed(4))}</td>
        <td>${cu ? '–' : num('er', l.er ?? 4.4)}</td>
        <td>${cu ? '–' : num('tand', l.tand ?? 0.02)}</td>
        <td>${weightSel}</td>
        <td class="ops">
          <button type="button" data-sss-op="${i}" data-op="up" title="Move up" aria-label="Move layer ${i + 1} up">${sssIcon('arrowUp')}</button>
          <button type="button" data-sss-op="${i}" data-op="down" title="Move down" aria-label="Move layer ${i + 1} down">${sssIcon('arrowDown')}</button>
          ${cu ? '' : `<button type="button" data-sss-op="${i}" data-op="addDiel" title="Add dielectric after" aria-label="Add dielectric after layer ${i + 1}">+</button>`}
          <button type="button" data-sss-op="${i}" data-op="del" title="Delete" aria-label="Delete layer ${i + 1}">${sssIcon('delete')}</button>
        </td></tr>`;
    }).join('');
    tb.innerHTML = head + `<tbody>${rows}</tbody>`;
  }
  function renderSummary() {
    const s = st.stack, sm = summary(s);
    const box = $('sssSummary'), warn = $('sssWarnings'), badge = $('sssBadge');
    if ($('sssName')) $('sssName').value = s.name || '';
    if (badge) badge.textContent = /^custom-/.test(String(s.id)) ? 'custom stackup' : (s.verified ? 'published build' : 'nominal build');
    if (box) {
      const kv = (k, v) => `<div class="sss-kv"><span>${esc(k)}</span><span>${esc(v)}</span></div>`;
      box.innerHTML = kv('Copper layers', sm.n) + kv('Laminate', sm.tot.toFixed(3) + ' mm') +
        kv('With mask', (sm.tot + (s.mask ? 2 * s.mask.t : 0)).toFixed(3) + ' mm') +
        kv('Symmetric', sm.symmetric ? 'yes' : 'no') + kv('Dielectric layers', s.layers.filter(l => l.kind !== 'copper').length) +
        kv('Dk range', (() => { const e = s.layers.filter(l => l.kind !== 'copper').map(l => +l.er); return e.length ? Math.min(...e).toFixed(2) + ' – ' + Math.max(...e).toFixed(2) : '–'; })());
    }
    if (warn) warn.innerHTML = sm.warnings.map(w => `<p class="sss-warn">${esc(w)}</p>`).join('');
    const zl = $('sssZLayer');
    if (zl) {
      const n = sm.n, cur = zl.value;
      zl.innerHTML = Array.from({ length: n }, (_, i) => `<option value="${i + 1}">L${i + 1}${i === 0 ? ' top' : i === n - 1 ? ' bottom' : ''}</option>`).join('');
      if (cur && +cur <= n) zl.value = cur;
    }
    if (st.sweep) renderSweep();
  }
  function renderPreview() {
    const cv = $('sssPreview');
    if (!cv) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = Math.max(220, Math.round(cv.clientWidth || 250)), H = Math.max(180, Math.round(cv.clientHeight || 300));
    cv.width = W * dpr; cv.height = H * dpr;
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#0b0f16'; g.fillRect(0, 0, W, H);
    const L = st.stack.layers || [];
    const tot = Math.max(0.01, total(st.stack));
    const pad = 12, labelW = 96;
    const scale = (H - 2 * pad) / tot;
    let y = pad;
    L.forEach((l, i) => {
      const h = Math.max(2, (+l.t || 0) * scale);
      const col = l.kind === 'copper' ? '#c9772e' : l.kind === 'core' ? '#3d6d8c' : '#4f7f5a';
      const grad = g.createLinearGradient(pad, 0, W - labelW, 0);
      grad.addColorStop(0, col); grad.addColorStop(1, l.kind === 'copper' ? '#e2a15f' : col);
      g.fillStyle = grad;
      g.fillRect(pad, y, W - pad - labelW, h);
      if (st.selected === i) { g.strokeStyle = '#4cc2ff'; g.lineWidth = 1.5; g.strokeRect(pad - 1, y - 1, W - pad - labelW + 2, h + 2); }
      g.fillStyle = '#a8a8a8'; g.font = '9px ui-monospace, monospace'; g.textAlign = 'left'; g.textBaseline = 'middle';
      g.fillText((l.kind === 'copper' ? (l.name || 'Cu') : (l.material || l.kind)).slice(0, 14), W - labelW + 5, y + h / 2);
      y += h;
    });
    g.strokeStyle = '#35435c'; g.lineWidth = 1; g.strokeRect(pad, pad, W - pad - labelW, H - 2 * pad);
    if (typeof ViewAltText !== 'undefined') {
      const sm = summary(st.stack);
      const label = ViewAltText.stackupText({
        layerCount: L.length, copperCount: sm.n, thicknessMm: sm.tot,
        maskMm: st.stack.mask ? +st.stack.mask.t || 0 : 0, symmetric: sm.symmetric,
        selected: st.selected, warnings: sm.warnings.length,
      });
      if (cv.getAttribute('aria-label') !== label) cv.setAttribute('aria-label', label);
    }
  }
  function stackSpec(layer) {
    if (typeof TraceSim === 'undefined') return null;
    try {
      let spec = TraceSim.layerSpec(st.stack, layer, cuNums(st.stack), 0.2);
      const type = $('sssZType') ? $('sssZType').value : 'auto';
      if (type !== 'auto') spec = TraceSim.applyLineOverride(spec, { lineType: type, lineParams: { gap: +(($('sssZGap') || {}).value || 0.2) } });
      return spec;
    } catch (e) { return null; }
  }
  function zAt(layer, width) {
    const spec = stackSpec(layer); if (!spec) return null;
    spec.w = width;
    try { return TraceSim.crossSection(spec, { quality: 0.45 }); } catch (e) { return null; }
  }
  // The one stack width solver (StackupDesigner.findWidth); RF Studio's
  // "Width for Z₀ using stack" calls the same function.
  function solveWidth() {
    const layer = +($('sssZLayer') ? $('sssZLayer').value : 1) || 1;
    const target = +($('sssZZ') ? $('sssZZ').value : 50) || 50;
    const type = $('sssZType') ? $('sssZType').value : 'auto';
    const out = $('sssZRes');
    if (typeof StackupDesigner === 'undefined' || !StackupDesigner.findWidth) { if (out) out.textContent = 'Solver not loaded.'; return; }
    if (out) out.textContent = 'Solving…';
    try {
      const r = StackupDesigner.findWidth({ stackup: st.stack, designLayer: layer, targetZ: target,
        type: type === 'auto' ? undefined : type, gapMm: +(($('sssZGap') || {}).value || 0.2) });
      if (r && Number.isFinite(+r.widthMm) && !r.reason && out) {
        out.innerHTML = `w = <b>${(+r.widthMm).toFixed(4)} mm</b><br>Z₀ = ${stF(r.z0, 2)} Ω · εeff = ${stF(r.epsEff, 3)}<br>delay = ${stF(r.delayPsMm, 3)} ps/mm`;
      } else if (out) out.textContent = r && r.reason ? `${stF(target, 1)} Ω is out of reach on this layer (${/high/.test(r.reason) ? 'even the narrowest trace is lower' : 'even a very wide trace is higher'}).` : 'Could not solve on this layer (needs reference planes).';
    } catch (e) { if (out) out.textContent = 'Failed: ' + (e.message || e); }
    st.sweepDirty = true;
    renderSweep();
  }
  function renderSweep() {
    const cv = $('sssSweep');
    if (!cv || typeof TraceSim === 'undefined') return;
    const g0 = cv.getContext('2d');
    const W0 = cv.clientWidth || 250, H0 = cv.clientHeight || 170;
    if (!g0 || W0 < 2 || H0 < 2) return;
    if (st.sweepDirty) {
      const layer = +($('sssZLayer') ? $('sssZLayer').value : 1) || 1;
      const ws = [], zs = [];
      try {
        for (let i = 0; i < 17; i++) {
          const w = 0.05 + i * 0.12;
          const r = zAt(layer, w);
          if (r && Number.isFinite(r.Z0)) { ws.push(w); zs.push(r.Z0); }
        }
      } catch (e) { /* skip */ }
      st.sweep = ws.length ? { ws, zs, target: +($('sssZZ') ? $('sssZZ').value : 50) || 50 } : null;
      st.sweepDirty = false;
    }
    if (!st.sweep) {
      cv.width = W0; cv.height = H0; g0.fillStyle = '#0c1017'; g0.fillRect(0, 0, W0, H0);
      g0.fillStyle = '#8c98ab'; g0.font = '11px Segoe UI, Arial'; g0.textAlign = 'center';
      g0.fillText('Press "Solve trace width" for the sweep', W0 / 2, H0 / 2);
      if (typeof ViewAltText !== 'undefined') cv.setAttribute('aria-label', ViewAltText.sweepText({}));
      return;
    }
    const { ws, zs, target } = st.sweep;
    if (typeof ViewAltText !== 'undefined') {
      const label = ViewAltText.sweepText({
        points: ws.length, layer: +(($('sssZLayer') || {}).value || 1) || 1, target,
        wMin: ws[0], wMax: ws[ws.length - 1], zMin: Math.min(...zs), zMax: Math.max(...zs),
      });
      if (cv.getAttribute('aria-label') !== label) cv.setAttribute('aria-label', label);
    }
    if (typeof SimVizCharts !== 'undefined') {
      try {
        SimVizCharts.sweep(cv, { x: ws, y: zs, xLabel: 'Width mm', yLabel: 'Z₀ Ω', series: [{ name: 'Z₀', y: zs, color: '#4cc2ff' }, { name: 'Target', y: ws.map(() => target), color: '#f0b429', dashed: true }] });
        return;
      } catch (e) { /* fallback */ }
    }
    cv.width = W0; cv.height = H0; g0.fillStyle = '#0c1017'; g0.fillRect(0, 0, W0, H0);
    const zmin = Math.min(...zs), zmax = Math.max(...zs);
    g0.strokeStyle = '#4cc2ff'; g0.lineWidth = 1.6; g0.beginPath();
    ws.forEach((w, i) => { const x = 12 + (W0 - 24) * i / (ws.length - 1); const y = 12 + (H0 - 24) * (1 - (zs[i] - zmin) / Math.max(1e-6, zmax - zmin)); if (!i) g0.moveTo(x, y); else g0.lineTo(x, y); });
    g0.stroke();
  }
  function renderAll() { renderMaterials(); renderTable(); renderSummary(); renderPreview(); }

  function applyToStudio() {
    const s = norm(st.stack);
    s.id = /^custom-/.test(String(s.id)) ? s.id : 'custom-' + Date.now().toString(36);
    s.fab = (typeof simSettings !== 'undefined' && simSettings.fab) || s.fab || 'custom';
    if (!/^Custom/.test(String(s.name || ''))) s.name = 'Custom — ' + (s.name || 'stackup');
    s.verified = false;
    s.thickness = Math.round((total(s) + (s.mask ? 2 * s.mask.t : 0)) * 1000) / 1000;
    s.note = `Custom stackup from Stackup Studio: ${s.copper} copper layers, ${s.layers.length} layers, ${total(s).toFixed(2)} mm laminate. Per-layer material, Dk and Df as edited; accuracy depends on the values entered.`;
    if (typeof simSettings !== 'undefined') {
      const list = Array.isArray(simSettings.customStacks) ? simSettings.customStacks.slice() : [];
      const at = list.findIndex(x => x.id === s.id);
      if (at >= 0) list[at] = s; else list.push(s);
      simSettings.customStacks = list;
      simSettings.stackPref = Object.assign({}, simSettings.stackPref, { [s.fab + ':' + s.copper]: s.id });
      if (typeof simSaveSettings === 'function') simSaveSettings();
    }
    // pick it: RF Studio, the RF check and the 3D view follow
    if (typeof simStackPick === 'function') simStackPick(s.fab, s.id);
    dlg.close();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
