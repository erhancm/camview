'use strict';
// 3D full-wave check inside the RF simulation dialog.
//
// CAMView builds the NobuRF project (outline, copper, stackup, ports, mesh,
// band) from the selected trace/net and stackup, then runs the bundled NobuRF
// FDTD engine in a hidden same-origin bridge page (/noburf/camview.html). The
// engine's workbench UI is never shown: setup, progress, results, charts,
// exports and the interactive 3D view live in this dialog, in CAMView's look.

(function () {
  const DEFAULTS = {
    solver: 'auto', cellMm: 0.2, airXy: 6, airBelow: 12, airAbove: 20, accuracy: 'off', compare: true,
    cuts: false, farField: false, farFieldGHz: null,
    energyDecayDb: 40, maxSteps: 20000, excite: 'all',
  };
  window.SIM3D_DEFAULTS = DEFAULTS;

  let s3d = Object.assign({}, DEFAULTS);
  try { s3d = Object.assign({}, DEFAULTS, (simSettings && simSettings.s3d) || {}); } catch (e) { /* storage unavailable */ }
  if (typeof simSettings !== 'undefined' && simSettings) simSettings.s3d = s3d;

  let frame = null, readyPromise = null;
  let requestId = 0, running = null, runningRecipe = null;
  let result = null, error = '', progress = null, startInfo = null, building = false;
  let solvedKey = '';
  let builtWarnings = [];
  let measured = null; // { name, data, cmp } loaded Touchstone for filter comparison
  let solvedProject = null;

  // Interactive 3D view state (kept across re-renders of the result HTML).
  let view = null, viewPromise = null, viewHost = null, viewError = '';
  let viewBoundResult = null;
  let viewMode = 'none', viewFreq = 0, viewCut = { axis: 'z', mm: null, qty: 'e' };
  let viewPlaying = false, viewPhase = 0;
  let farFieldIndex = 0;

  const $3 = id => document.getElementById(id);
  const U = () => window.Sim3DUtil;
  const s3Esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const s3Db = (re, im) => 20 * Math.log10(Math.max(1e-12, Math.hypot(re || 0, im || 0)));
  const fmt = (v, d) => Number.isFinite(+v) ? (+v).toFixed(d) : '–';

  function save() {
    if (!simSettings) return;
    simSettings.s3d = s3d;
    if (typeof simSaveSettings === 'function') simSaveSettings();
  }

  // ---------- controls in the setup sidebar ----------
  function syncSettings() {
    const set = (id, v) => { const el = $3(id); if (el) el.value = v; };
    const check = (id, v) => { const el = $3(id); if (el) el.checked = !!v; };
    set('sim3dSolver', s3d.solver);
    set('sim3dCell', s3d.cellMm);
    set('sim3dAirXy', s3d.airXy);
    set('sim3dAirBelow', s3d.airBelow);
    set('sim3dAirAbove', s3d.airAbove);
    set('sim3dAccuracy', s3d.accuracy);
    set('sim3dExcite', s3d.excite === 'p1' ? 'p1' : 'all');
    set('sim3dDecay', s3d.energyDecayDb);
    set('sim3dMaxSteps', s3d.maxSteps);
    check('sim3dCuts', s3d.cuts);
    check('sim3dFarField', s3d.farField);
    const ff = $3('sim3dFarFieldFreq');
    if (ff) ff.value = s3d.farFieldGHz === null || s3d.farFieldGHz === undefined ? '' : s3d.farFieldGHz;
  }
  function readSettings() {
    const num = (id, d, lo, hi) => {
      const el = $3(id); if (!el) return d;
      const v = +el.value;
      if (!Number.isFinite(v)) return d;
      return Math.min(hi, Math.max(lo, v));
    };
    s3d.solver = $3('sim3dSolver') ? $3('sim3dSolver').value : 'auto';
    s3d.cellMm = num('sim3dCell', DEFAULTS.cellMm, 0.02, 5);
    s3d.airXy = Math.round(num('sim3dAirXy', DEFAULTS.airXy, 1, 200));
    s3d.airBelow = Math.round(num('sim3dAirBelow', DEFAULTS.airBelow, 1, 200));
    s3d.airAbove = Math.round(num('sim3dAirAbove', DEFAULTS.airAbove, 1, 200));
    s3d.accuracy = $3('sim3dAccuracy') ? $3('sim3dAccuracy').value : 'off';
    s3d.excite = $3('sim3dExcite') && $3('sim3dExcite').value === 'p1' ? 'p1' : 'all';
    s3d.energyDecayDb = Math.round(num('sim3dDecay', DEFAULTS.energyDecayDb, 5, 80));
    s3d.maxSteps = Math.round(num('sim3dMaxSteps', DEFAULTS.maxSteps, 100, 2000000));
    s3d.cuts = !!($3('sim3dCuts') && $3('sim3dCuts').checked);
    s3d.farField = !!($3('sim3dFarField') && $3('sim3dFarField').checked);
    const ff = $3('sim3dFarFieldFreq');
    const fv = ff && ff.value !== '' ? +ff.value : NaN;
    s3d.farFieldGHz = Number.isFinite(fv) && fv > 0 ? fv : null;
    save();
    clearProjectCache();
    updateMeshNote();
    updateStaleBanner();
    return s3d;
  }
  window.sim3dSyncSettings = function () { ensurePanel(); syncSettings(); updateMeshNote(); };

  // ---------- bridge page ----------
  function ensureBridge() {
    if (readyPromise) return readyPromise;
    readyPromise = new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new Error('The 3D solver page did not start. Is the bundled NobuRF bridge built into /noburf/?'));
      }, 15000);
      const onReady = ev => {
        if (!frame || ev.source !== frame.contentWindow) return;
        if (!ev.data || ev.data.type !== 'ready') return;
        settled = true;
        clearTimeout(timer);
        window.removeEventListener('message', onReady);
        resolve();
      };
      window.addEventListener('message', onReady);
      frame = document.createElement('iframe');
      frame.id = 'sim3dFrame';
      frame.src = '/noburf/camview.html';
      frame.title = '3D solver engine';
      frame.setAttribute('aria-hidden', 'true');
      frame.tabIndex = -1;
      frame.style.display = 'none';
      document.body.appendChild(frame);
    });
    return readyPromise;
  }
  function post(msg) {
    if (!frame || !frame.contentWindow) throw new Error('The 3D solver bridge is not loaded.');
    frame.contentWindow.postMessage(msg, location.origin);
  }

  window.addEventListener('message', ev => {
    if (!frame || ev.source !== frame.contentWindow || !ev.data) return;
    const m = ev.data;
    if (m.id !== running) return;
    if (m.type === 'start') {
      startInfo = m.start;
      renderProgress();
    } else if (m.type === 'progress') {
      progress = m.progress;
      renderProgress();
    } else if (m.type === 'done') {
      result = m.result;
      farFieldIndex = 0;
      const rec = runningRecipe;
      running = null; runningRecipe = null; progress = null; startInfo = null; error = '';
      // Store the full-wave result in the RF studio run history (same list as 2D runs).
      if (typeof window.stRunHistoryAdd3d === 'function') {
        try { window.stRunHistoryAdd3d(result, rec); } catch (e) { /* history is optional */ }
      }
      renderResult();
      renderProgress();
      setRunningUI(false);
    } else if (m.type === 'error') {
      error = m.message || 'The 3D solve failed.';
      running = null; runningRecipe = null; progress = null; startInfo = null;
      renderResult();
      renderProgress();
      setRunningUI(false);
    } else if (m.type === 'cancelled') {
      running = null; runningRecipe = null; progress = null; startInfo = null;
      error = '';
      renderResult();
      renderProgress();
      setRunningUI(false);
    }
  });

  function setRunningUI(on) {
    const run = $3('sim3dRun'), stop = $3('sim3dStop');
    if (run) { run.disabled = on; run.hidden = on; }
    if (stop && !on) stop.hidden = true;
    if (stop) { stop.hidden = !on; stop.disabled = !on; }
    const msg = $3('simMsg');
    if (msg && on) msg.textContent = '3D full-wave solve running…';
  }

  // ---------- target + project ----------
  function currentTarget() {
    if (typeof simTargets === 'undefined' || !$3('simTarget')) return null;
    const t = simTargets[+$3('simTarget').value];
    return t || null;
  }
  function bandFreqs(opts) {
    // The project builder clamps its analysis band to at least 0.01 GHz.
    const fmin = Math.max(0.01, (+opts.fminMHz || 0) / 1000);
    const fmax = Math.max(fmin + 1e-6, +opts.fmaxGHz || 0);
    const raw = [fmin, (fmin + fmax) / 2, fmax];
    const out = [];
    for (const v of raw) {
      const f = +v.toFixed(6);
      if (f >= fmin && f <= fmax && !out.includes(f)) out.push(f);
    }
    return out;
  }
  function farFieldFreq(opts) {
    const fmin = Math.max(0.01, (+opts.fminMHz || 0) / 1000);
    const fmax = Math.max(fmin + 1e-6, +opts.fmaxGHz || 0);
    const v = +s3d.farFieldGHz;
    const f = Number.isFinite(v) && v > 0 ? v : fmax;
    return +Math.min(fmax, Math.max(fmin, f)).toFixed(6);
  }
  function studioOpen() {
    if (typeof document === 'undefined') return false;
    const dlg = document.getElementById('simStudio');
    return !!(dlg && dlg.open);
  }
  // The 3D panel is shared by the classic dialog and the RF Studio. Studio has
  // its own Sweep & model and stackup controls; read those while it is open,
  // otherwise the classic dialog's hidden inputs would silently supply 1–3 GHz.
  function sweepOptions() {
    if (studioOpen() && typeof stReadOpts === 'function') return stReadOpts();
    return simReadOptions();
  }
  function activeStack() {
    if (studioOpen() && typeof stSelectedStack === 'function') return stSelectedStack();
    return simSelectedStack();
  }
  function buildProject(t) {
    if (typeof TraceSimNoburf === 'undefined') throw new Error('trace-sim-noburf.js is not loaded.');
    if (!D) throw new Error('No design is open.');
    const opts = sweepOptions();
    const stack = activeStack();
    const model = (typeof window.stStudioModel === 'function' && window.stStudioModel()) || D;
    const farFieldGhz = s3d.farField ? farFieldFreq(opts) : null;
    const def = TraceSimNoburf.buildProject({
      model,
      region: t.type === 'region' ? t.region : undefined,
      net: t.type === 'net' ? t.net : (t.item && t.item.net),
      item: t.type === 'item' ? t.item : null,
      stackup: stack,
      report: null,
      options: {
        portZ: opts.portZ,
        deembedMm: opts.deembedMm,
        fmin: opts.fminMHz * 1e6,
        fmax: opts.fmaxGHz * 1e9,
        nFreq: Math.max(21, Math.min(81, opts.points || 41)),
        name: ((t.type === 'region' ? 'RF area' : (t.net || 'trace')) + ' 3D'),
        cellMm: s3d.cellMm,
        conformal: t.type === 'region' ? true : undefined,
        airMarginCells: { xy: s3d.airXy, below: s3d.airBelow, above: s3d.airAbove },
        ports: typeof simPortsForBuild === 'function' ? simPortsForBuild() : null,
        // Field maps and Z_in are reported at up to three frequencies across the band.
        zinAtGhz: bandFreqs(opts),
        // A 1-port region (antenna) asks for far field just like a 2-port one.
        far_field_ghz: farFieldGhz !== null ? [farFieldGhz] : undefined,
        // Solver budget: lower decay/steps cut the solve time at some accuracy cost.
        stop: { energy_decay_db: s3d.energyDecayDb, max_steps: s3d.maxSteps },
      },
    });
    // The region builder carries far_field_ghz from options; path projects do
    // not know about it, so add the optional output there as before.
    if (farFieldGhz !== null) {
      if (!def.project.outputs || typeof def.project.outputs !== 'object') def.project.outputs = {};
      if (!Array.isArray(def.project.outputs.far_field_ghz)) def.project.outputs.far_field_ghz = [farFieldGhz];
    }
    // Exciting only P1 still measures S21 at P2 (and S12 = S21 by reciprocity),
    // but the S22 column is unavailable; All ports keeps the full matrix.
    if (s3d.excite === 'p1' && def.project.ports && def.project.ports.length > 1) {
      def.project.analysis = def.project.analysis || {};
      def.project.analysis.excite = [def.project.ports[0].id];
    }
    return def;
  }

  const MESH_WARN = 1e6, MESH_BLOCK = 6e6;
  let cachedDef = null, cachedKey = '';
  const designIds = new WeakMap();
  let nextDesignId = 1;
  function designSig() {
    if (!D) return 'no-design';
    if (typeof D !== 'object' && typeof D !== 'function') return 'design-' + String(D);
    let id = designIds.get(D);
    if (!id) { id = nextDesignId++; designIds.set(D, id); }
    return 'd' + id;
  }
  function projectKey(t) {
    const o = sweepOptions();
    let stackSig = '', stackId = '';
    try { const st = activeStack(); stackSig = st.id + ':' + JSON.stringify(st.layers); stackId = st.id; } catch (e) { /* no stack yet */ }
    let portSig = '';
    try { portSig = JSON.stringify(typeof simPortsForBuild === 'function' ? simPortsForBuild() : null); } catch (e) { /* no ports yet */ }
    const regionSig = t.type === 'region' && t.region ? [t.region.x0, t.region.y0, t.region.x1, t.region.y1].join(':') : '';
    return [designSig(), t.type, t.net || '', regionSig, t.item ? (t.item.L + ':' + t.item.w + ':' + (t.item.pts ? t.item.pts.length : 0)) : '',
      simSettings.fab, stackId, stackSig, portSig,
      o.portZ, o.deembedMm, o.fminMHz, o.fmaxGHz, o.points,
      s3d.solver, s3d.accuracy, s3d.cuts ? 'cuts' : 'nocuts',
      s3d.cellMm, s3d.airXy, s3d.airBelow, s3d.airAbove,
      s3d.energyDecayDb, s3d.maxSteps, s3d.excite,
      (typeof window.stStudioCutoutSig === 'function' ? window.stStudioCutoutSig() : ''),
      s3d.farField ? ('ff:' + farFieldFreq(o)) : 'noff'].join('|');
  }
  function estimateProject(p) {
    const cell = Math.max(1e-4, parseFloat(p.mesh.cell) || 0.2);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const pt of p.board.outline) {
      const x = parseFloat(pt[0]), y = parseFloat(pt[1]);
      if (Number.isFinite(x) && Number.isFinite(y)) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    }
    const air = p.mesh.air_margin_cells || {};
    const pml = p.boundaries && p.boundaries.x_min ? (p.boundaries.x_min.cells || 8) : 8;
    const nx = Math.max(1, Math.ceil((x1 - x0) / cell)) + 2 * ((air.xy || 0) + pml);
    const ny = Math.max(1, Math.ceil((y1 - y0) / cell)) + 2 * ((air.xy || 0) + pml);
    let z = 0;
    for (const l of p.stackup) z += parseFloat(l.thickness) || 0;
    const nz = Math.max(1, Math.ceil(z / cell)) + (air.below || 0) + (air.above || 0) + 2 * pml;
    return { cell, nx, ny, nz, total: nx * ny * nz };
  }
  function getProject(t) {
    const key = projectKey(t);
    if (!cachedDef || key !== cachedKey) { cachedDef = buildProject(t); cachedKey = key; }
    return cachedDef;
  }
  function clearProjectCache() { cachedDef = null; cachedKey = ''; }
  function updateMeshNote() {
    const el = $3('sim3dMeshNote');
    if (!el) return;
    // Building the full-wave project costs seconds on a dense board. While the
    // studio is opening on a 2D tab the mesh estimate is not on screen; the
    // full-wave tab recomputes it through sim3dOnShow when it is shown.
    if (typeof stOpening !== 'undefined' && stOpening &&
        (typeof stSettings === 'undefined' || stSettings.tab !== 'fullwave')) return;
    const t = currentTarget();
    if (!D || !t) { el.textContent = ''; el.className = 'sim-note'; return; }
    try {
      const def = getProject(t);
      const est = estimateProject(def.project);
      const m = est.total;
      const size = m >= 1e7 ? (m / 1e6).toFixed(0) : (m / 1e6).toFixed(1);
      const cellTxt = Number.isFinite(+String(def.project.mesh.cell).split(' ')[0]) ? String(def.project.mesh.cell) : '';
      el.className = 'sim-note' + (m > MESH_WARN ? ' warn' : '');
      const narrowed = (def.warnings || []).find(w => /^Mesh cell narrowed/.test(w));
      el.textContent = `Mesh about ${size} M cells (${est.nx}×${est.ny}×${est.nz}) at ${cellTxt}. ` +
        (narrowed ? narrowed + ' ' : '') +
        (m > MESH_BLOCK
          ? 'Too large for a browser solve: choose a single trace item as the target, or raise the mesh cell toward the trace width.'
          : m > MESH_WARN ? 'Large: expect a long solve; a shorter trace item or a cell near the trace width is faster.' : '');
    } catch (e) {
      el.className = 'sim-note warn';
      el.textContent = e && e.message ? e.message : '';
    }
  }
  window.sim3dUpdateNote = updateMeshNote;
  window.sim3dClearCache = clearProjectCache;

  // ----- replay recipe -----
  // Compact record of the inputs of a 3D solve, kept with the stored run so
  // the Runs tab can apply them again and re-solve. Board geometry, stackup
  // layers and ports are restored from the live design/session state.
  function itemSig(it) {
    const pts = it && Array.isArray(it.pts) ? it.pts : [];
    const n = pts.length;
    return {
      net: String((it && it.net) || ''), layer: +(it && it.L), w: +(it && it.w), n,
      x0: n ? +pts[0] : null, y0: n ? +pts[1] : null, x1: n ? +pts[n - 2] : null, y1: n ? +pts[n - 1] : null,
    };
  }
  function targetRecipe(t) {
    if (t.type === 'region' && t.region) {
      return { type: 'region', region: { x0: +t.region.x0, y0: +t.region.y0, x1: +t.region.x1, y1: +t.region.y1 } };
    }
    if (t.type === 'item' && t.item) return { type: 'item', item: itemSig(t.item) };
    return { type: 'net', net: t.net };
  }
  function replayRecipe(t, o) {
    let stack = null;
    try { stack = activeStack(); } catch (e) { stack = null; }
    const fabEl = $3('stFab') || $3('simFab');
    let ports = null;
    try { ports = typeof simPortsForBuild === 'function' ? simPortsForBuild() : null; } catch (e) { ports = null; }
    const iso = !!(typeof stSettings !== 'undefined' && stSettings && stSettings.isolate && typeof window.stStudioModel === 'function' && window.stStudioModel());
    return {
      v: 1, target: targetRecipe(t),
      s3d: {
        solver: s3d.solver, cellMm: s3d.cellMm, airXy: s3d.airXy, airBelow: s3d.airBelow, airAbove: s3d.airAbove,
        accuracy: s3d.accuracy, excite: s3d.excite, energyDecayDb: s3d.energyDecayDb, maxSteps: s3d.maxSteps,
        cuts: s3d.cuts, farField: s3d.farField, farFieldGHz: s3d.farFieldGHz,
      },
      opts: { portZ: o.portZ, deembedMm: o.deembedMm, fmin: o.fminMHz * 1e6, fmax: o.fmaxGHz * 1e9, points: o.points },
      ports,
      fab: fabEl && fabEl.value ? fabEl.value : 'generic',
      stackId: stack ? stack.id : '', stackName: stack ? stack.name : '',
      isolate: iso,
      cutSig: typeof window.stStudioCutoutSig === 'function' ? window.stStudioCutoutSig() : 'no-cut',
    };
  }

  async function start() {
    if (running || building) return;
    const t = currentTarget();
    if (!t) { error = 'Select a trace, net or RF area first.'; renderResult(); return; }
    readSettings();
    const recipe = replayRecipe(t, sweepOptions());
    let key = '';
    try { key = projectKey(t); } catch (e) { key = ''; }
    solvedKey = key;
    result = null; error = ''; progress = null; startInfo = null; builtWarnings = [];
    building = true;
    renderResult();
    try {
      let def;
      try {
        def = getProject(t);
      } catch (e) {
        error = e.message || String(e);
        return;
      }
      const est = estimateProject(def.project);
      if (est.total > MESH_BLOCK) {
        error = `The full-wave mesh would be about ${(est.total / 1e6).toFixed(0)} million cells (${est.nx}×${est.ny}×${est.nz} at ${def.project.mesh.cell}). Draw a smaller RF area, or raise the mesh cell.`;
        return;
      }
      builtWarnings = def.warnings || [];
      if (s3d.cuts && s3d.accuracy !== 'off') {
        builtWarnings.push('Field volume cuts are recorded only with Mesh check off; this solve will not keep 3D cuts.');
      }
      try {
        await ensureBridge();
      } catch (e) {
        error = e.message || String(e);
        return;
      }
      const id = ++requestId;
      running = id;
      runningRecipe = recipe;
      solvedProject = def.project;
      const method = 'fdtd';
      const choice = s3d.solver === 'cpu' ? 'cpu' : 'auto';
      const accuracy = s3d.accuracy || 'off';
      setRunningUI(true);
      progress = { run: 0, runs: 1, step: 0, maxSteps: 0, decayDb: null, targetDb: s3d.energyDecayDb, stage: 'solving' };
      renderProgress();
      post({
        type: 'solve', id, projectText: JSON.stringify(def.project), method, choice, accuracy,
        fieldVolume: !!s3d.cuts,
      });
    } finally {
      building = false;
      renderResult();
    }
  }
  function cancel() {
    if (!running) return;
    try { post({ type: 'cancel', id: running }); } catch (e) { /* frame gone */ }
  }

  // ---------- interactive 3D view ----------
  function ensureViewHost() {
    if (!viewHost) {
      viewHost = document.createElement('div');
      viewHost.id = 'sim3dView';
      viewHost.className = 'sim3d-view';
    }
    return viewHost;
  }
  function ensureView() {
    if (view) return Promise.resolve(view);
    if (viewPromise) return viewPromise;
    viewPromise = import('./sim-3d-view.js?v=20261214a').then(mod => {
      const host = ensureViewHost();
      view = new mod.Sim3DView(host, {
        onPhaseChange: p => { viewPhase = p; syncPhaseUI(); },
        onLegendChange: leg => renderLegend(leg),
      });
      viewError = '';
      return view;
    }).catch(e => {
      viewPromise = null;
      viewError = e && e.message ? e.message : String(e);
      throw e;
    });
    return viewPromise;
  }
  function initViewState() {
    viewMode = result && result.fields && result.fields.planes && result.fields.planes.length ? 'ez' : 'none';
    viewFreq = 0;
    viewCut = { axis: 'z', mm: null, qty: 'e' };
    viewPhase = 0;
    viewPlaying = !(typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
    farFieldIndex = 0;
  }
  function mountView() {
    const mount = $3('sim3dViewMount');
    if (!mount || !result) return;
    mount.appendChild(ensureViewHost());
    ensureView().then(v => {
      if (!result) return;
      if (viewBoundResult !== result) {
        viewBoundResult = result;
        initViewState();
        v.setModel(solvedProject);
        v.setResult(result);
      }
      v.setFieldMode(viewMode);
      v.setFieldFrequency(viewFreq);
      v.setCut(viewCut);
      v.setPhase(viewPhase);
      v.setPlaying(viewPlaying);
      v.resize();
      requestAnimationFrame(() => { if (view) { v.resize(); v.renderNow(); } });
      updateFieldControls();
      syncPhaseUI();
      renderLegend(v.legend());
    }).catch(e => {
      const m = $3('sim3dViewMount');
      if (m) {
        const note = document.createElement('div');
        note.className = 'sim3d-msg error';
        note.textContent = 'Could not start the interactive 3D view: ' + (e && e.message ? e.message : String(e));
        m.appendChild(note);
      }
    });
  }
  function renderLegend(leg) {
    const el = $3('sim3dLegend');
    if (!el) return;
    if (!leg) { el.hidden = true; el.innerHTML = ''; return; }
    el.hidden = false;
    const hasBar = leg.scaleCss && leg.scaleCss !== 'none';
    el.innerHTML = `<div class="sim3d-legend-title">${s3Esc(leg.title)}</div>` +
      (hasBar ? `<div class="sim3d-legend-row">
        <div class="sim3d-legend-bar" style="background:${leg.scaleCss}"></div>
        <div class="sim3d-legend-ticks"><span>${s3Esc(leg.high)}</span><span>${s3Esc(leg.low)}</span></div>
      </div>` : '');
  }
  function syncPhaseUI() {
    const sl = $3('sim3dPhase'), lab = $3('sim3dPhaseVal'), play = $3('sim3dPlay');
    const hasPhase = !!(view && view.fieldHasPhase());
    if (sl) {
      sl.disabled = !hasPhase;
      const deg = Math.round(((viewPhase * 180) / Math.PI) % 360);
      if (document.activeElement !== sl) sl.value = String(deg);
    }
    if (lab) lab.textContent = hasPhase ? `${Math.round(((viewPhase * 180) / Math.PI) % 360)}°` : 'magnitude';
    if (play) {
      play.disabled = !hasPhase;
      play.textContent = viewPlaying && hasPhase ? 'Pause' : 'Play';
    }
  }
  function updateFieldControls() {
    const fieldSel = $3('sim3dField'), freqSel = $3('sim3dFieldFreq');
    const cutWrap = $3('sim3dCutWrap'), cutAxis = $3('sim3dCutAxis'), cutPos = $3('sim3dCutPos');
    const cutQty = $3('sim3dCutQty'), cutVal = $3('sim3dCutPosVal'), note = $3('sim3dFieldNote');
    if (!view || !result || !result.fields) {
      if (fieldSel) fieldSel.disabled = true;
      if (freqSel) freqSel.disabled = true;
      if (cutWrap) cutWrap.hidden = true;
      if (note) note.textContent = 'This result has no field maps to draw.';
      syncPhaseUI();
      return;
    }
    const hasPlanes = view.hasFieldPlanes();
    const volInfo = view.volumeInfo();
    const hasVol = !!(volInfo && volInfo.available);
    if (fieldSel) {
      fieldSel.disabled = !hasPlanes && !hasVol;
      fieldSel.value = viewMode;
      for (const opt of fieldSel.options) {
        if (opt.value === 'ez' || opt.value === 'current') opt.disabled = !hasPlanes;
        if (opt.value === 'cut') opt.disabled = !hasVol;
      }
    }
    const freqs = view.fieldFrequencies();
    if (freqSel) {
      freqSel.disabled = !freqs.length;
      freqSel.innerHTML = freqs.map((f, i) => `<option value="${i}"${i === viewFreq ? ' selected' : ''}>${Number(f).toFixed(3)} GHz</option>`).join('');
    }
    const showCut = viewMode === 'cut' && hasVol;
    if (cutWrap) cutWrap.hidden = !showCut;
    if (showCut) {
      if (cutAxis) cutAxis.value = viewCut.axis;
      if (cutQty) cutQty.value = viewCut.qty;
      const meta = view.cutMeta();
      if (meta && cutPos) {
        cutPos.min = String(meta.minMm);
        cutPos.max = String(meta.maxMm);
        cutPos.step = String(Math.max(0.001, (meta.maxMm - meta.minMm) / 400));
        cutPos.value = String(meta.slidMm);
        if (cutVal) cutVal.textContent = `${meta.atMm.toFixed(2)} mm`;
      }
    }
    if (note) {
      let text = '';
      if (!hasPlanes) text = 'No Ez/current field planes in this result.';
      else if (!hasVol) {
        text = volInfo && volInfo.asked
          ? (volInfo.skipped || 'No 3D cuts were kept for this solve.')
          : 'Ez and surface-current maps are available. 3D cuts through the solve box need the "Record 3D cuts" option in the sidebar before solving.';
      } else if (volInfo.skipped) {
        text = volInfo.skipped;
      } else if (volInfo.frequencies < freqs.length) {
        text = `Cuts cover the first ${volInfo.frequencies} field frequenc${volInfo.frequencies === 1 ? 'y' : 'ies'} (the whole-grid volume has a memory budget) and are downsampled for display.`;
      }
      note.textContent = text;
    }
    syncPhaseUI();
  }

  // ---------- panel rendering ----------
  function currentKey() {
    if (!D) return '';
    const t = currentTarget();
    if (!t) return '';
    try { return projectKey(t); } catch (e) { return ''; }
  }
  function resultIsStale() {
    if (!result) return false;
    if (typeof Sim3DStale !== 'undefined') return Sim3DStale.isStale(true, solvedKey, currentKey());
    return !solvedKey || solvedKey !== currentKey();
  }
  function updateStaleBanner() {
    const box = $3('sim3dStale');
    if (!box) return;
    const stale = resultIsStale();
    if (box.hidden === !stale) return;
    box.hidden = !stale;
  }
  function panelHtml() {
    return `<div class="sim3d-head">
        <div><h3>3D full-wave check</h3>
        <p class="sim-sub">FDTD on the same routed path, stackup and ports, with the bundled NobuRF engine (WebGPU when available, else CPU). Shows vias, stubs, bends and plane effects the 2D quasi-TEM path cannot see.</p></div>
        <div class="sim3d-actions"><button type="button" id="sim3dRun" class="sim-primary">Run 3D solve</button><button type="button" id="sim3dStop" hidden>Stop</button></div>
      </div>
      <div id="sim3dProgress" class="sim3d-progress" hidden><div class="sim3d-bar"><span id="sim3dBarFill"></span></div><span id="sim3dProgressText"></span></div>
      <div id="sim3dStale" class="sim3d-msg stale" role="status" hidden><b>Inputs changed since this solve.</b> <span>${s3Esc(typeof Sim3DStale !== 'undefined' ? Sim3DStale.STALE_TEXT : 'The target, stackup, ports or solver settings no longer match the 3D result below.')}</span><button type="button" id="sim3dStaleRun" class="sim-primary">Run 3D solve again</button></div>
      <div id="sim3dResultArea"></div>`;
  }
  function ensurePanel() {
    const el = $3('sim3dPanel');
    if (!el) return;
    if (!el.dataset.built) { el.innerHTML = panelHtml(); el.dataset.built = '1'; }
    const run = $3('sim3dRun');
    if (run && !run.dataset.wired) {
      run.dataset.wired = '1';
      run.addEventListener('click', start);
      const stop = $3('sim3dStop');
      if (stop) stop.addEventListener('click', cancel);
      const again = $3('sim3dStaleRun');
      if (again) again.addEventListener('click', start);
    }
  }
  window.sim3dOnShow = function () {
    ensurePanel();
    updateMeshNote();
    renderResult();
    renderProgress();
    setTimeout(() => {
      if (view) { view.resize(); view.renderNow(); }
    }, 0);
  };

  function renderProgress() {
    ensurePanel();
    const box = $3('sim3dProgress'), fill = $3('sim3dBarFill'), txt = $3('sim3dProgressText');
    if (!box) return;
    if (!running && !progress) { box.hidden = true; return; }
    box.hidden = false;
    let frac = null, label = 'Starting…';
    if (startInfo) label = `${startInfo.solver} · ${startInfo.nx}×${startInfo.ny}×${startInfo.nz} cells`;
    if (progress) {
      const p = progress;
      if (p.stage === 'solving' && p.maxSteps > 0) frac = Math.min(1, (p.run + p.step / p.maxSteps) / Math.max(1, p.runs));
      const decay = p.decayDb === null || p.decayDb === undefined ? '' : ` · decay ${fmt(p.decayDb, 1)}/${fmt(p.targetDb, 0)} dB`;
      const runTxt = p.runs > 1 ? `run ${p.run + 1}/${p.runs} · ` : '';
      label = p.stage === 'reading-fields' ? 'Reading fields…'
        : p.stage === 'far-field' ? 'Computing far field…'
          : `${runTxt}step ${p.step}/${p.maxSteps}${decay}`;
    }
    if (fill) fill.style.width = frac === null ? '35%' : Math.max(2, Math.round(frac * 100)) + '%';
    if (fill) fill.parentElement.classList.toggle('indeterminate', frac === null);
    if (txt) txt.textContent = label;
  }

  function factsRows(r) {
    const g = r.grid || {};
    const runs = r.runs || [];
    const steps = runs.map(x => Number(x.steps || 0).toLocaleString('en-US')).join(' + ');
    const decay = runs.length ? Math.min(...runs.map(x => x.energyDecayDb)) : NaN;
    const ports = (r.ports || []).map((p, i) =>
      `${p.id || ('p' + (i + 1))} (${fmt(p.xMm, 2)}, ${fmt(p.yMm, 2)}) mm between ${(p.between || []).join('/')}`).join('; ');
    const freqs = (r.fields && r.fields.planes || []).map(p => `${Number(p.frequencyGHz).toFixed(3)} GHz`).join(', ');
    const vol = r.fields ? r.fields.volume : null;
    const rows = [
      ['Solver', r.solver || '–'],
      ['Mesh', `${g.nx || '–'} × ${g.ny || '–'} × ${g.nz || '–'} cells, ${fmt(g.smallestCellMm, 3)}–${fmt(g.largestCellMm, 3)} mm`],
      ['Steps', runs.length ? `${steps}${Number.isFinite(decay) ? `, energy down ${decay.toFixed(1)} dB` : ''}` : '–'],
      ['Solve time', `${fmt((r.solveMs || 0) / 1000, 1)} s`],
      ['Ports', ports || ((r.portIds || []).join(', ') || '–')],
      ['Port Z0', (r.z0 || []).map(v => `${v} Ω`).join(', ') || '–'],
      ['Excited', (r.excited || []).map(i => (r.portIds || [])[i] || i).join(', ') || '–'],
      ['Field frequencies', freqs || 'none'],
      ['Field volume', vol ? `${vol.frequencies} frequenc${vol.frequencies === 1 ? 'y' : 'ies'}, ${vol.shape ? vol.shape.join('×') + ' display nodes' : 'compact'}` : (r.fields && r.fields.volumeSkipped ? r.fields.volumeSkipped : 'not recorded')],
      ['Far field', r.farField && r.farField.entries && r.farField.entries.length ? `${r.farField.entries.length} frequenc${r.farField.entries.length === 1 ? 'y' : 'ies'}` : (s3d.farField ? 'not returned by the solver' : 'not requested')],
      ['Near field / emissions', r.nearField ? 'returned by the solver (not plotted)' : 'not requested by the CAMView 3D project builder (no parameters set); Ez and current maps are shown instead'],
    ];
    if (r.deembedding && r.deembedding.length) {
      rows.splice(4, 0, ['De-embedded', r.deembedding.map(d => `${d.feed.portId}: ${d.feed.lengthMm} mm of feed, line ${Number(d.zLineOhm).toFixed(1)} Ω`).join('; ')]);
    }
    return rows;
  }
  function factsHtml(rows) {
    return `<dl class="sim3d-facts">${rows.map(([k, v]) => `<dt>${s3Esc(k)}</dt><dd>${s3Esc(v)}</dd>`).join('')}</dl>`;
  }

  function farFieldEntry(r) {
    const entries = r && r.farField && r.farField.entries;
    if (!entries || !entries.length) return null;
    return entries[Math.min(farFieldIndex, entries.length - 1)];
  }
  function farFieldFactsRows(entry, r) {
    if (!entry) return [];
    const deg = x => x === null || x === undefined ? 'not reached' : `${Number(x).toFixed(0)}°`;
    const eff = Number(entry.efficiency) * 100;
    const effTxt = eff > 100 && eff <= 101 ? '100 % (within solver numerical error)' : `${fmt(eff, 1)} %`;
    return [
      ['Frequency', `${Number(entry.frequencyGHz).toFixed(3)} GHz`],
      ['Peak directivity', `${fmt(entry.peakDirectivityDbi, 2)} dBi at θ ${entry.peakThetaDeg}°, φ ${entry.peakPhiDeg}°`],
      ['Peak gain', `${fmt(entry.peakGainDbi, 2)} dBi`],
      ['Realized gain', `${fmt(entry.peakRealisedGainDbi, 2)} dBi`],
      ['Radiation efficiency', effTxt],
      ['Half-power beamwidth', `E-plane ${deg(entry.beamwidthEPlaneDeg)}, H-plane ${deg(entry.beamwidthHPlaneDeg)}`],
      ['Front to back', `${fmt(entry.frontToBackDb, 1)} dB`],
      ['Cross-polar at broadside', `${fmt(entry.crossPolarDb, 1)} dB`],
      ['Field at 3 m / 10 m', `${Number(entry.fieldAt3mVPerM).toPrecision(3)} / ${Number(entry.fieldAt10mVPerM).toPrecision(3)} V/m (per 1 V source)`],
    ];
  }
  function farFieldHtml(r) {
    const ff = r.farField;
    if (!ff || !ff.entries || !ff.entries.length) {
      const why = s3d.farField
        ? 'the solver did not return a far field for this project.'
        : 'enable "Far field" in the sidebar (3D full-wave) and solve again; CAMView does not request it by default.';
      return `<div class="sim3d-farfield"><h3>Far field</h3><p class="sim-note">Not available for this solve: ${s3Esc(why)}</p></div>`;
    }
    const entry = farFieldEntry(r);
    const pick = ff.entries.length > 1
      ? `<label class="sim3d-far-pick">Frequency <select id="sim3dFarFreq">${ff.entries.map((e, n) => `<option value="${n}"${n === farFieldIndex ? ' selected' : ''}>${Number(e.frequencyGHz).toFixed(3)} GHz</option>`).join('')}</select></label>`
      : '';
    const caveat = ff.caveat ? `<p class="sim-note">${s3Esc(ff.caveat)}</p>` : '';
    return `<div class="sim3d-farfield">
      <div class="sim3d-farhead"><h3>Far field</h3>${pick}</div>
      ${caveat}
      <div class="sim3d-charts"><figure class="sim-chart-box sim3d-wide"><canvas class="sim-chart" data-chart="3d-farfield" role="img" aria-label="Far-field E-plane and H-plane polar cuts"></canvas></figure></div>
      <div id="sim3dFarFacts">${factsHtml(farFieldFactsRows(entry, r))}</div>
      <div class="sim3d-farfoot"><button type="button" id="sim3dExportFarCsv">Download far-field CSV</button></div>
    </div>`;
  }

  // Complex S-parameters of the 3D result as arrays of {re,im} at frequency in Hz.
  function resultComplex(r) {
    const s = r && r.s;
    if (!s || !s.fGHz || !s.re) return null;
    const f = Array.from(s.fGHz, v => +v * 1e9);
    const pick = (i, j) => Array.from(f, (_, m) => ({
      re: (s.re && s.re[i] && s.re[i][j] && s.re[i][j][m]) || 0,
      im: (s.im && s.im[i] && s.im[i][j] && s.im[i][j][m]) || 0,
    }));
    const n = (r.portIds || []).length;
    return { freq: f, s11: pick(0, 0), s21: n >= 2 ? pick(1, 0) : null };
  }
  function filterMetricsOf(r) {
    if (typeof TraceSimFilter === 'undefined') return null;
    const c = resultComplex(r);
    if (!c || !c.s21) return null;
    try {
      const m = TraceSimFilter.filterMetrics(c.freq, c.s11, c.s21);
      return m && m.f0Hz ? m : null;
    } catch (e) { return null; }
  }

  function renderResult() {
    ensurePanel();
    updateStaleBanner();
    const el = $3('sim3dResultArea');
    if (!el) return;
    if (error) {
      el.innerHTML = `<div class="sim3d-msg error"><b>The 3D solve did not finish.</b> ${s3Esc(error)}</div>${builtWarningsHtml()}`;
      return;
    }
    if (!result) {
      el.innerHTML = (running || building)
        ? `<div class="sim3d-msg"><b>Solving…</b> The mesh is built and stepped in time; large boards can take minutes, and the first GPU run compiles the kernels.</div>`
        : `<div class="sim-placeholder"><b>No 3D result yet.</b> Press <i>Run 3D solve</i> to build a small board cut-out around the target (outline, copper, stackup, one or two lumped ports, mesh and band) and solve it with the full-wave FDTD engine. The 2D analysis stays available on its tabs.</div>` + builtWarningsHtml();
      return;
    }
    const r = result;
    const n = (r.portIds || []).length;
    const tsExt = sim3dTouchstoneExt(r);
    const freqs = (r.s && r.s.fGHz) || [];
    const fmin = freqs.length ? freqs[0] : 0, fmax = freqs.length ? freqs[freqs.length - 1] : 1;
    const warnings = (r.warnings || []);
    const checks = (r.accuracy && r.accuracy.checks) || [];
    const g = r.grid || {};
    const fm = filterMetricsOf(r);
    el.innerHTML = `
      <div class="sim-cards">
        <div class="sim-card" style="border-left-color:#8bd450"><b>${s3Esc(/CPU/i.test(r.solver || '') ? 'CPU' : /GPU/i.test(r.solver || '') ? 'GPU' : (r.solver || '–'))}</b>solver<small>${s3Esc(r.solver || '')} · ${fmt((r.solveMs || 0) / 1000, 1)} s</small></div>
        <div class="sim-card"><b>${g.nx || '–'}×${g.ny || '–'}×${g.nz || '–'}</b>mesh cells<small>${fmt(g.smallestCellMm, 3)}–${fmt(g.largestCellMm, 3)} mm</small></div>
        <div class="sim-card"><b>${n} port${n === 1 ? '' : 's'}</b>excited<small>${s3Esc((r.portIds || []).join(', '))}</small></div>
        <div class="sim-card" style="border-left-color:#f0b429"><b>${checks.length ? checks.filter(c => c.passed && !c.marginal).length + '/' + checks.length : '–'}</b>solver checks<small>${r.accuracy && r.accuracy.mode ? 'mesh check: ' + s3Esc(r.accuracy.mode) : ''}</small></div>
      </div>
      <div class="sim3d-view-block">
        <div class="sim3d-viewtools">
          <label>View <select id="sim3dField" title="Field overlay drawn over the cut-out">
            <option value="none">Board only</option>
            <option value="ez">Ez in substrate</option>
            <option value="current">Current on copper</option>
            <option value="cut">Cut through box</option>
          </select></label>
          <label>Freq <select id="sim3dFieldFreq" title="Field map frequency"></select></label>
          <span id="sim3dCutWrap" class="sim3d-cutwrap" hidden>
            <label>Cut <select id="sim3dCutAxis" title="Plane normal"><option value="z">XY</option><option value="x">YZ</option><option value="y">XZ</option></select></label>
            <label class="sim3d-slider-label">at <input id="sim3dCutPos" type="range" step="0.01"> <span id="sim3dCutPosVal">–</span></label>
            <label>Field <select id="sim3dCutQty" title="Quantity on the cut">
              <option value="e">|E|</option><option value="h">|H|</option>
              <option value="ez">Ez</option><option value="ex">Ex</option><option value="ey">Ey</option>
              <option value="hx">Hx</option><option value="hy">Hy</option><option value="hz">Hz</option>
            </select></label>
          </span>
          <span class="grow"></span>
          <button type="button" id="sim3dPlay" title="Play or pause the signed-field phase">Play</button>
          <label class="sim3d-slider-label">Phase <input id="sim3dPhase" type="range" min="0" max="359" step="1" value="0"> <span id="sim3dPhaseVal">0°</span></label>
          <button type="button" id="sim3dViewReset" title="Reset the 3D camera">Reset view</button>
          <button type="button" id="sim3dViewPng" title="Save the 3D view as a PNG image">PNG</button>
        </div>
        <div class="sim3d-view-wrap">
          <div id="sim3dViewMount" class="sim3d-view-mount"></div>
          <div id="sim3dLegend" class="sim3d-legend" hidden></div>
        </div>
        <p id="sim3dFieldNote" class="sim-note"></p>
        <p class="sim-note sim3d-viewhint">Drag to orbit · right-drag or Shift-drag to pan · wheel zooms at the cursor.</p>
      </div>
      <div class="sim3d-charts">
        <figure class="sim-chart-box sim3d-wide"><canvas class="sim-chart" data-chart="3d-sparam" role="img" aria-label="Full-wave S-parameters"></canvas></figure>
        <figure class="sim-chart-box"><canvas class="sim-chart" data-chart="3d-smith" role="img" aria-label="Full-wave S11 Smith chart"></canvas></figure>
        <figure class="sim-chart-box"><canvas class="sim-chart" data-chart="3d-zin" role="img" aria-label="Input impedance at port 1"></canvas></figure>
      </div>
      ${fm ? `<h3>Filter metrics</h3>
      <div class="sim-cards" id="sim3dFilterCards">
        <div class="sim-card" style="border-left-color:#8bd450"><b>${fmt(fm.f0Hz / 1e9, 3)} GHz</b>centre (f0)<small>peak S21 ${fmt(fm.peakS21Db, 1)} dB</small></div>
        <div class="sim-card"><b>${fm.bw3dBHz != null ? fmt(fm.bw3dBHz / 1e6, 0) + ' MHz' : '–'}</b>−3 dB bandwidth<small>${fm.fLowHz != null ? fmt(fm.fLowHz / 1e9, 3) + '–' + fmt(fm.fHighHz / 1e9, 3) + ' GHz' : 'no clear peak'}</small></div>
        <div class="sim-card"><b>${fmt(fm.ilDb, 2)} dB</b>insertion loss<small>at f0</small></div>
        <div class="sim-card"><b>${fmt(fm.rlDb, 1)} dB</b>return loss<small>worst in band ${fmt(fm.rlDbWorst, 1)} dB</small></div>
      </div>
      <div class="sim3d-tools" id="sim3dFilterOverlayRow">
        <label class="sim3d-check">Overlay measured Touchstone <input type="file" id="sim3dMeasFile" accept=".s1p,.s2p,.txt"></label>
        <span class="sim-note">${measured ? s3Esc(measured.name) + (measured.cmp ? ` · S21 RMS ${fmt(measured.cmp.rmsDb, 2)} dB, max ${fmt(measured.cmp.maxDb, 2)} dB at ${fmt(measured.cmp.atHz / 1e9, 3)} GHz` : '') : 'Optional: compare S11/S21 with a VNA file.'}</span>
        <span class="grow"></span>
      </div>` : ''}
      ${farFieldHtml(r)}
      <div class="sim3d-tools">
        <label class="sim3d-check"><input type="checkbox" id="sim3dCompare" ${s3d.compare ? 'checked' : ''}> Overlay the 2D transmission-line result</label>
        <span class="grow"></span>
        <button type="button" id="sim3dExportS2p" title="Download the full-wave Touchstone file (.${tsExt})">Download 3D .${tsExt}</button>
        <button type="button" id="sim3dExportCsv">Download CSV</button>
        <button type="button" id="sim3dExportFieldsCsv">Download fields CSV</button>
      </div>
      <h3>Solver &amp; model facts</h3>
      ${factsHtml(factsRows(r))}
      ${checks.length ? `<h3>Full-wave checks</h3><ul class="sim-checks">${checks.map(c => `<li class="sim-check ${c.passed && !c.marginal ? 'ok' : 'warn'}"><b>${s3Esc(c.name)}</b> — ${s3Esc(c.detail)}</li>`).join('')}</ul>` : ''}
      ${warnings.length ? `<h3>Notes</h3><ul class="sim-checks">${warnings.concat(builtWarnings).map(w => `<li class="sim-check info">${s3Esc(w)}</li>`).join('')}</ul>` : (builtWarnings.length ? `<h3>Notes</h3><ul class="sim-checks">${builtWarnings.map(w => `<li class="sim-check info">${s3Esc(w)}</li>`).join('')}</ul>` : '')}
      <p class="sim-foot">Full-wave FDTD over ${fmt(fmin, 3)}–${fmt(fmax, 3)} GHz on the cut-out around the target. The engine solves in this tab; nothing is uploaded. Mesh cell, air margins, cuts and far field are in the setup sidebar under <i>3D full-wave</i>.</p>`;

    // Chart canvases first (independent of the 3D view mounting).
    for (const cv of el.querySelectorAll('canvas[data-chart]')) {
      if (cv.dataset.chart === '3d-sparam') sim3dDrawSparam(cv, r);
      else if (cv.dataset.chart === '3d-zin') sim3dDrawZin(cv, r);
      else if (cv.dataset.chart === '3d-smith') sim3dDrawSmith(cv, r);
      else if (cv.dataset.chart === '3d-farfield') sim3dDrawFarField(cv, r);
      labelChart(cv, r);
    }

    // Wire result controls.
    const cmp = $3('sim3dCompare');
    if (cmp) cmp.addEventListener('change', () => { s3d.compare = cmp.checked; save(); renderResult(); });
    const mf = $3('sim3dMeasFile');
    if (mf) mf.addEventListener('change', () => {
      const file = mf.files && mf.files[0];
      if (!file) return;
      const rd = new FileReader();
      rd.onload = () => {
        try {
          if (typeof TraceSimFilter === 'undefined') throw new Error('trace-sim-filter.js is not loaded.');
          const data = TraceSimFilter.parseTouchstone(String(rd.result || ''));
          const sim = resultComplex(result);
          const c = sim && data.s21 ? TraceSimFilter.compareTouchstones(sim, data) : null;
          measured = { name: file.name, data, cmp: c };
        } catch (e) {
          measured = null;
          window.alert('Could not read ' + file.name + ': ' + (e.message || e));
        }
        renderResult();
      };
      rd.readAsText(file);
    });
    const exp = $3('sim3dExportS2p');
    if (exp) exp.addEventListener('click', () => {
      const text = sim3dTouchstone(r);
      if (!text) return;
      const ext = sim3dTouchstoneExt(r);
      simDownload(((r.projectName || 'trace').replace(/[^\w.-]+/g, '_')) + '-3d.' + ext, new Blob([text], { type: 'text/plain;charset=utf-8' }));
    });
    const csvB = $3('sim3dExportCsv');
    if (csvB) csvB.addEventListener('click', () => {
      const text = U() ? U().csvSParams(r) : '';
      if (!text) return;
      simDownload(((r.projectName || 'trace').replace(/[^\w.-]+/g, '_')) + '-3d.csv', new Blob([text], { type: 'text/csv;charset=utf-8' }));
    });
    const fcsv = $3('sim3dExportFieldsCsv');
    if (fcsv) {
      fcsv.disabled = !(r.fields && r.fields.planes && r.fields.planes.length);
      fcsv.addEventListener('click', () => {
        if (!U()) return;
        const text = U().csvFields(r, viewFreq);
        if (!text) return;
        const pf = r.fields && r.fields.planes && r.fields.planes[viewFreq];
        const fTxt = pf ? `-${Number(pf.frequencyGHz).toFixed(3)}GHz` : '';
        simDownload(((r.projectName || 'trace').replace(/[^\w.-]+/g, '_')) + '-fields' + fTxt + '.csv', new Blob([text], { type: 'text/csv;charset=utf-8' }));
      });
    }
    const fc = $3('sim3dExportFarCsv');
    if (fc) fc.addEventListener('click', () => {
      if (!U()) return;
      const entry = farFieldEntry(r);
      const text = U().csvFarField(entry);
      if (!text) return;
      simDownload(((r.projectName || 'trace').replace(/[^\w.-]+/g, '_')) + '-farfield.csv', new Blob([text], { type: 'text/csv;charset=utf-8' }));
    });
    const farSel = $3('sim3dFarFreq');
    if (farSel) farSel.addEventListener('change', () => {
      farFieldIndex = +farSel.value || 0;
      const entry = farFieldEntry(r);
      const facts = $3('sim3dFarFacts');
      if (facts) facts.innerHTML = factsHtml(farFieldFactsRows(entry, r));
      const cv = el.querySelector('canvas[data-chart="3d-farfield"]');
      if (cv) { sim3dDrawFarField(cv, r); labelChart(cv, r); }
    });

    bindViewControls(r);
    mountView();
  }

  function bindViewControls(r) {
    const fieldSel = $3('sim3dField'), freqSel = $3('sim3dFieldFreq');
    const cutAxis = $3('sim3dCutAxis'), cutPos = $3('sim3dCutPos'), cutQty = $3('sim3dCutQty');
    const play = $3('sim3dPlay'), phase = $3('sim3dPhase');
    const reset = $3('sim3dViewReset'), png = $3('sim3dViewPng');
    if (fieldSel) fieldSel.addEventListener('change', () => {
      viewMode = fieldSel.value;
      if (view) { view.setFieldMode(viewMode); updateFieldControls(); renderLegend(view.legend()); }
    });
    if (freqSel) freqSel.addEventListener('change', () => {
      viewFreq = +freqSel.value || 0;
      if (view) { view.setFieldFrequency(viewFreq); updateFieldControls(); renderLegend(view.legend()); }
    });
    if (cutAxis) cutAxis.addEventListener('change', () => {
      viewCut.axis = cutAxis.value;
      viewCut.mm = null;
      if (view) { view.setCut({ axis: viewCut.axis, mm: null }); updateFieldControls(); renderLegend(view.legend()); }
    });
    if (cutQty) cutQty.addEventListener('change', () => {
      viewCut.qty = cutQty.value;
      if (view) { view.setCut({ qty: viewCut.qty }); updateFieldControls(); renderLegend(view.legend()); }
    });
    if (cutPos) cutPos.addEventListener('input', () => {
      viewCut.mm = +cutPos.value;
      if (view) {
        view.setCut({ mm: viewCut.mm });
        const meta = view.cutMeta();
        const lab = $3('sim3dCutPosVal');
        if (lab && meta) lab.textContent = `${meta.atMm.toFixed(2)} mm`;
        renderLegend(view.legend());
      }
    });
    if (phase) phase.addEventListener('input', () => {
      viewPlaying = false;
      viewPhase = ((+phase.value || 0) * Math.PI) / 180;
      if (view) { view.setPlaying(false); view.setPhase(viewPhase); }
      syncPhaseUI();
    });
    if (play) play.addEventListener('click', () => {
      viewPlaying = !viewPlaying;
      if (view) view.setPlaying(viewPlaying);
      syncPhaseUI();
    });
    if (reset) reset.addEventListener('click', () => { if (view) view.resetView(); });
    if (png) png.addEventListener('click', () => {
      if (!view) return;
      const leg = view.legend();
      const lines = [(r.projectName || 'CAMView') + ' — 3D full-wave'];
      if (leg) lines.push(leg.title);
      if (leg && leg.hasPhase) lines.push(`Phase ${Math.round(((viewPhase * 180) / Math.PI) % 360)}°`);
      view.snapshotPng(lines).then(blob => {
        simDownload(((r.projectName || 'trace').replace(/[^\w.-]+/g, '_')) + '-3d.png', blob);
      }).catch(e => {
        const msg = $3('simMsg');
        if (msg) msg.textContent = e && e.message ? e.message : String(e);
      });
    });
  }

  function builtWarningsHtml() {
    if (!builtWarnings.length) return '';
    return `<h3>Export notes</h3><ul class="sim-checks">${builtWarnings.map(w => `<li class="sim-check info">${s3Esc(w)}</li>`).join('')}</ul>`;
  }

  // ---------- 2D charts (S-parameters, Smith, Zin, far field) ----------
  function sParams(r) {
    const s = r.s || {}, f = Array.from(s.fGHz || []);
    const val = (i, j) => {
      if (!s.re || !s.re.length) return null;
      const row = s.re[i];
      if (!row) return null;
      const re = row[j], im = s.im && s.im[i] ? s.im[i][j] : null;
      if (!re) return null;
      return Array.from(f, (_, m) => s3Db(re[m], im ? im[m] : 0));
    };
    const out = [];
    const n = (r.portIds || []).length;
    if (n >= 1) out.push({ name: 'S11 (3D)', color: '#f0b429', x: f, y: val(0, 0) });
    if (n >= 2) out.push({ name: 'S21 (3D)', color: '#4cc2ff', x: f, y: val(1, 0) });
    if (s3d.compare && typeof simLast !== 'undefined' && simLast && simLast.sweep) {
      const sw = simLast.sweep, f2 = sw.freq.map(v => v / 1e9);
      const db = typeof TraceSimLine !== 'undefined' ? TraceSimLine.db : (re, im) => 20 * Math.log10(Math.max(1e-12, Math.hypot(re, im)));
      const band = (x, y) => {
        const ix = [], iy = [];
        for (let k = 0; k < x.length; k++) if (x[k] >= f[0] - 1e-9 && x[k] <= f[f.length - 1] + 1e-9) { ix.push(x[k]); iy.push(y[k]); }
        return { x: ix, y: iy };
      };
      if (sw.s11r) { const b = band(f2, sw.freq.map((_, i) => Math.max(-80, db(sw.s11r[i], sw.s11i[i])))); out.push({ name: 'S11 (2D)', color: '#f0b42988', x: b.x, y: b.y }); }
      if (n >= 2 && sw.s21r) { const b = band(f2, sw.freq.map((_, i) => db(sw.s21r[i], sw.s21i[i]))); out.push({ name: 'S21 (2D)', color: '#4cc2ff88', x: b.x, y: b.y }); }
    }
    if (measured && measured.data && measured.data.freq && measured.data.freq.length) {
      const mf2 = measured.data.freq.map(v => v / 1e9);
      const mdb = arr => arr ? arr.map(c => 20 * Math.log10(Math.max(1e-12, Math.hypot(c.re || 0, c.im || 0)))) : null;
      if (measured.data.s11) out.push({ name: 'S11 measured', color: '#ff8f6b', x: mf2, y: mdb(measured.data.s11) });
      if (measured.data.s21) out.push({ name: 'S21 measured', color: '#9fe3ff', x: mf2, y: mdb(measured.data.s21) });
    }
    return out.filter(s => s.y && s.y.some(Number.isFinite));
  }
  function drawSeriesChart(cv, title, yLabel, xmin, xmax, series) {
    let lo = 0, hi = -120;
    for (const s of series) for (const v of s.y || []) if (Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    if (hi <= lo) { hi = 0; }
    const ymin = Math.max(-100, Math.floor(lo / 10) * 10), ymax = Math.min(10, Math.ceil((hi + 1) / 10) * 10);
    const fr = simChartFrame(cv, title, 'Frequency (GHz)', yLabel, xmin, xmax, ymin === ymax ? ymin - 1 : ymin, ymax === ymin ? ymax + 1 : ymax, false);
    fr.ymin = ymin === ymax ? ymin - 1 : ymin; fr.ymax = ymax === ymin ? ymax + 1 : ymax;
    simDrawSeries(fr, series);
  }
  /** Mirror the drawn chart's figures into its aria-label; called after every redraw. */
  function labelChart(cv, r) {
    if (!cv || typeof SimAltText === 'undefined') return;
    const kind = cv.dataset.chart || '';
    const names = kind === '3d-sparam' ? sParams(r).map(s => s.name) : [];
    const entry = kind === '3d-farfield' ? farFieldEntry(r) : null;
    const measuredName = measured && names.some(n => /measured/i.test(n)) ? measured.name : '';
    cv.setAttribute('aria-label', SimAltText.fullwave(r, kind, { names, entry, measuredName }));
  }
  function sim3dDrawSparam(cv, r) {
    const f = Array.from((r.s && r.s.fGHz) || []);
    const series = sParams(r);
    if (!series.length) {
      const g = cv.getContext('2d'); cv.width = 600; cv.height = 230; g.fillStyle = '#14141c'; g.fillRect(0, 0, 600, 230);
      return;
    }
    drawSeriesChart(cv, 'S-parameters — 3D full-wave', 'dB', f[0], f[f.length - 1], series);
  }
  function sim3dDrawZin(cv, r) {
    const run = (r.runs || [])[0];
    const spec = run && run.spectrum;
    if (!spec || !spec.zRe || !spec.fGHz || !spec.fGHz.length) {
      const g = cv.getContext('2d'); cv.width = 600; cv.height = 230; g.fillStyle = '#14141c'; g.fillRect(0, 0, 600, 230);
      return;
    }
    const f = Array.from(spec.fGHz);
    const series = [
      { name: 'Re Zin Ω', color: '#c79bff', x: f, y: Array.from(spec.zRe) },
      { name: 'Im Zin Ω', color: '#ffd166', x: f, y: Array.from(spec.zIm) },
    ];
    let lo = Infinity, hi = -Infinity;
    for (const s of series) for (const v of s.y) if (Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    if (!Number.isFinite(lo)) { lo = 0; hi = 1; }
    const pad = Math.max(1, (hi - lo) * 0.08 + 2);
    const fr = simChartFrame(cv, 'Input impedance at port 1', 'Frequency (GHz)', 'Ω', f[0], f[f.length - 1], lo - pad, hi + pad, false);
    simDrawSeries(fr, series);
  }
  /** Smith chart of the full-wave S11, normalized to the port reference impedance. */
  function sim3dDrawSmith(cv, r) {
    const s = r.s || {};
    const f = Array.from(s.fGHz || []);
    const re = (s.re && s.re[0] && s.re[0][0]) || null;
    const im = (s.im && s.im[0] && s.im[0][0]) || null;
    const g = cv.getContext('2d');
    if (!re || !im || !f.length) {
      cv.width = 600; cv.height = 230;
      if (g) { g.fillStyle = '#14141c'; g.fillRect(0, 0, 600, 230); g.fillStyle = '#9aa0aa'; g.font = '12px Segoe UI, Arial, sans-serif'; g.fillText('No S11 data for a Smith chart', 20, 30); }
      return;
    }
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = Math.max(240, Math.round(cv.clientWidth || 420)), H = Math.max(190, Math.round(cv.clientHeight || 230));
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#14141c'; g.fillRect(0, 0, W, H);
    const z0 = Array.isArray(r.z0) && Number.isFinite(+r.z0[0]) ? +r.z0[0] : 50;
    g.fillStyle = '#f0b429'; g.font = '600 13px Segoe UI, Arial, sans-serif'; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    g.fillText(`S11 — Smith chart (${z0} Ω)`, 12, 19);
    const R = Math.max(36, Math.min(H - 72, W - 60) / 2);
    const cx = 18 + R + Math.max(0, (W - 36 - 2 * R) / 2), cy = 34 + R;
    const X = gr => cx + gr * R, Y = gi => cy - gi * R;
    g.save();
    g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.clip();
    g.strokeStyle = '#2d2d38'; g.lineWidth = 1;
    for (const rr of [0.2, 0.5, 1, 2, 5]) {
      g.beginPath(); g.arc(X(rr / (1 + rr)), Y(0), R / (1 + rr), 0, Math.PI * 2); g.stroke();
    }
    for (const xx of [0.2, 0.5, 1, 2, 5]) {
      for (const sgn of [1, -1]) {
        g.beginPath(); g.arc(X(1), Y(sgn / xx), R / Math.abs(xx), 0, Math.PI * 2); g.stroke();
      }
    }
    g.restore();
    g.strokeStyle = '#60606a'; g.lineWidth = 1.2; g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.stroke();
    g.beginPath(); g.moveTo(cx - R, cy); g.lineTo(cx + R, cy); g.stroke();
    // |S11| = -10 dB match circle.
    g.setLineDash([3, 4]); g.strokeStyle = '#9aa0aa';
    g.beginPath(); g.arc(cx, cy, R * Math.pow(10, -10 / 20), 0, Math.PI * 2); g.stroke(); g.setLineDash([]);
    g.fillStyle = '#9aa0aa'; g.font = '10px Segoe UI, Arial, sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'top';
    for (const [lbl, gr] of [['0', -1], ['0.5', -1 / 3], ['1', 0], ['2', 1 / 3], ['∞', 1]]) g.fillText(lbl, cx + gr * R, cy + 6);
    g.fillText(`real part, normalized to ${z0} Ω`, cx, cy + R + 10);
    let prev = null;
    for (let i = 0; i < f.length; i++) {
      let gr = re[i] || 0, gi = im[i] || 0;
      const mag = Math.hypot(gr, gi);
      if (mag > 0.995) { gr *= 0.995 / mag; gi *= 0.995 / mag; }
      const x = X(gr), y = Y(gi);
      if (prev) {
        const t = i / Math.max(1, f.length - 1);
        g.strokeStyle = `hsl(${205 - 40 * t}, 80%, ${58 - 14 * t}%)`;
        g.lineWidth = 2; g.beginPath(); g.moveTo(prev[0], prev[1]); g.lineTo(x, y); g.stroke();
      }
      prev = [x, y];
    }
    if (prev) { g.fillStyle = '#f0b429'; g.beginPath(); g.arc(prev[0], prev[1], 3.2, 0, Math.PI * 2); g.fill(); }
    g.fillStyle = '#9aa0aa'; g.font = '11px Segoe UI, Arial, sans-serif'; g.textAlign = 'left'; g.textBaseline = 'bottom';
    g.fillText('start (blue) → end (amber) · dashed |S11| = −10 dB', 12, H - 8);
  }
  /** E-plane and H-plane polar cuts of the far field, co-polar solid and cross-polar dashed. */
  function sim3dDrawFarField(cv, r) {
    const entry = farFieldEntry(r);
    const g = cv.getContext('2d');
    if (!g) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = Math.max(320, Math.round(cv.clientWidth || 760)), H = Math.max(230, Math.round(cv.clientHeight || 260));
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#14141c'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#f0b429'; g.font = '600 13px Segoe UI, Arial, sans-serif'; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    g.fillText(`Far field — E-plane and H-plane cuts${entry ? ` at ${Number(entry.frequencyGHz).toFixed(3)} GHz` : ''}`, 14, 19);
    if (!entry || !entry.cuts) return;
    const ePhi = entry.polarisation === 'y' ? 90 : 0, hPhi = entry.polarisation === 'y' ? 0 : 90;
    const panels = [
      { title: 'E-plane', cut: entry.cuts.ePlane, color: '#f0b429', phi: ePhi },
      { title: 'H-plane', cut: entry.cuts.hPlane, color: '#4cc2ff', phi: hPhi },
    ];
    const top = Math.ceil(Math.max(0, ...panels.flatMap(p => [...Array.from(p.cut.coDb || []), ...Array.from(p.cut.crossDb || [])])) / 5) * 5;
    const floor = top - 40;
    const panelW = (W - 30) / 2;
    panels.forEach((p, n) => {
      // Leave one row above the polar for the 0° label (under the title) and
      // one below for the 180° label before the caption at H - 36, so the
      // bottom angle tick never paints over the plane caption.
      const radius = Math.max(36, Math.min(panelW / 2 - 20, (H - 100) / 2));
      const cx = 15 + panelW * n + panelW / 2, cy = 24 + radius + 16;
      g.save();
      g.strokeStyle = '#2d2d38'; g.lineWidth = 1;
      for (let db = top; db >= floor - 1e-9; db -= 10) {
        const rr = radius * (db - floor) / 40;
        g.beginPath(); g.arc(cx, cy, rr, 0, Math.PI * 2); g.stroke();
        if (db !== top) {
          g.fillStyle = '#9aa0aa'; g.font = '10px Segoe UI, Arial, sans-serif'; g.textAlign = 'left'; g.textBaseline = 'middle';
          g.fillText(`${db}`, cx + 4, cy - rr + 3);
        }
      }
      for (let a = -150; a <= 180; a += 30) {
        const rad = (a * Math.PI) / 180;
        const x = cx + radius * Math.sin(rad), y = cy - radius * Math.cos(rad);
        g.strokeStyle = '#23232e';
        g.beginPath(); g.moveTo(cx, cy); g.lineTo(x, y); g.stroke();
        if (a % 60 === 0) {
          g.fillStyle = '#9aa0aa'; g.font = '10px Segoe UI, Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
          const lx = cx + (radius + 12) * Math.sin(rad), ly = cy - (radius + 12) * Math.cos(rad);
          g.fillText(`${a === 180 ? 180 : a}°`, lx, ly);
        }
      }
      const drawCut = (cut, key, color, dashed) => {
        const angles = cut.angleDeg || [];
        const vals = cut[key] || [];
        if (!angles.length) return;
        g.strokeStyle = color; g.lineWidth = dashed ? 1.2 : 2;
        g.setLineDash(dashed ? [4, 4] : []);
        g.beginPath();
        for (let i = 0; i < angles.length; i++) {
          const db = Number(vals[i]);
          const v = Number.isFinite(db) ? Math.max(floor, Math.min(top, db)) : floor;
          const rr = radius * (v - floor) / 40;
          const rad = (Number(angles[i]) * Math.PI) / 180;
          const x = cx + rr * Math.sin(rad), y = cy - rr * Math.cos(rad);
          if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
        }
        g.stroke();
        g.setLineDash([]);
      };
      drawCut(p.cut, 'coDb', p.color, false);
      drawCut(p.cut, 'crossDb', '#98a2b3', true);
      g.fillStyle = '#b9bdc4'; g.font = '11px Segoe UI, Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'top';
      g.fillText(`${p.title} (φ = ${p.phi}°/${(p.phi + 180) % 360}°)`, cx, H - 36);
      g.restore();
    });
    g.fillStyle = '#9aa0aa'; g.font = '11px Segoe UI, Arial, sans-serif'; g.textAlign = 'left'; g.textBaseline = 'bottom';
    g.fillText('solid: co-polar · dashed: cross-polar (Ludwig 3) · dBi', 14, H - 8);
  }

  // Touchstone from the full-wave S matrix (GHz, real/imaginary, 50 Ω from the port Z0).
  function sim3dPortCount(r) {
    const ids = (r && r.portIds) || [];
    if (ids.length) return Math.min(2, Math.max(1, ids.length));
    const re = r && r.s && r.s.re;
    return Array.isArray(re) && re.length ? Math.min(2, Math.max(1, re.length)) : 1;
  }
  // 1-port results (antennas) are .s1p Touchstone files; 2-port filters stay .s2p.
  function sim3dTouchstoneExt(r) { return sim3dPortCount(r) === 1 ? 's1p' : 's2p'; }
  function sim3dTouchstone(r) {
    const s = r && r.s;
    if (!s || !s.fGHz || !s.re) return '';
    const n = sim3dPortCount(r);
    const z0 = Array.isArray(r.z0) && Number.isFinite(+r.z0[0]) ? +r.z0[0] : 50;
    const lines = [`! ${r.projectName || 'CAMView 3D'} — NobuRF full-wave`, `# GHz S RI R ${z0}`];
    for (let m = 0; m < s.fGHz.length; m++) {
      const f = (+s.fGHz[m]).toFixed(6);
      if (n === 1) {
        const re = s.re[0] && s.re[0][0] ? s.re[0][0][m] : 0, im = s.im[0] && s.im[0][0] ? s.im[0][0][m] : 0;
        lines.push(`${f} ${(+re).toFixed(6)} ${(+im).toFixed(6)}`);
      } else {
        const get = (i, j) => [
          s.re[i] && s.re[i][j] ? +s.re[i][j][m] : 0,
          s.im[i] && s.im[i][j] ? +s.im[i][j][m] : 0,
        ];
        const [s11r, s11i] = get(0, 0), [s21r, s21i] = get(1, 0), [s12r, s12i] = get(0, 1), [s22r, s22i] = get(1, 1);
        lines.push(`${f} ${s11r.toFixed(6)} ${s11i.toFixed(6)} ${s21r.toFixed(6)} ${s21i.toFixed(6)} ${s12r.toFixed(6)} ${s12i.toFixed(6)} ${s22r.toFixed(6)} ${s22i.toFixed(6)}`);
      }
    }
    return lines.join('\n') + '\n';
  }
  window.sim3dTouchstone = sim3dTouchstone;
  window.sim3dTouchstoneExt = sim3dTouchstoneExt;
  window.sim3dGetResult = () => result;
  window.sim3dDrawFarField = sim3dDrawFarField;
  window.sim3dStart = start;
  window.sim3dIsRunning = () => !!running;
  window.sim3dError = () => error || '';
  window.sim3dInputsChanged = updateStaleBanner;
  window.sim3dResultStale = resultIsStale;
  window.sim3dApplySettings = function (settings) {
    Object.assign(s3d, DEFAULTS, settings || {});
    save();
    syncSettings();
    clearProjectCache();
    updateMeshNote();
    updateStaleBanner();
  };

  // ---------- settings wiring ----------
  for (const id of ['sim3dSolver', 'sim3dCell', 'sim3dAirXy', 'sim3dAirBelow', 'sim3dAirAbove', 'sim3dAccuracy', 'sim3dExcite', 'sim3dDecay', 'sim3dMaxSteps', 'sim3dCuts', 'sim3dFarField', 'sim3dFarFieldFreq']) {
    const el = $3(id);
    if (el) el.addEventListener('change', readSettings);
  }
  // Any control edit in either simulation dialog can change the 3D inputs; the
  // event bubbles after the control's own handler has updated the state.
  if (typeof document !== 'undefined') {
    const refresh = e => {
      const t = e && e.target;
      if (t && t.closest && t.closest('#simStudio, #simDialog')) updateStaleBanner();
    };
    document.addEventListener('change', refresh);
    document.addEventListener('input', refresh);
  }
  ensurePanel();
  syncSettings();
})();
