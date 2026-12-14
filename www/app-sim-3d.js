'use strict';
// 3D full-wave check inside the RF simulation dialog.
//
// CAMView builds the NobuRF project (outline, copper, stackup, ports, mesh,
// band) from the selected trace/net and stackup, then runs the bundled NobuRF
// FDTD engine in a hidden same-origin bridge page (/noburf/camview.html). The
// engine's own workbench UI is never shown: setup, progress and results live
// in this dialog, in CAMView's own look.

(function () {
  const DEFAULTS = { solver: 'auto', cellMm: 0.2, airXy: 6, airBelow: 12, airAbove: 20, accuracy: 'off', compare: true };
  window.SIM3D_DEFAULTS = DEFAULTS;

  let s3d = Object.assign({}, DEFAULTS);
  try { s3d = Object.assign({}, DEFAULTS, (simSettings && simSettings.s3d) || {}); } catch (e) { /* storage unavailable */ }
  if (typeof simSettings !== 'undefined' && simSettings) simSettings.s3d = s3d;

  let frame = null, readyPromise = null;
  let requestId = 0, running = null;
  let result = null, error = '', progress = null, startInfo = null, building = false;
  let builtWarnings = [];
  let measured = null; // { name, data } loaded Touchstone overlay for the filter metrics

  const $3 = id => document.getElementById(id);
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
    set('sim3dSolver', s3d.solver);
    set('sim3dCell', s3d.cellMm);
    set('sim3dAirXy', s3d.airXy);
    set('sim3dAirBelow', s3d.airBelow);
    set('sim3dAirAbove', s3d.airAbove);
    set('sim3dAccuracy', s3d.accuracy);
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
    save();
    clearProjectCache();
    updateMeshNote();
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
      running = null; progress = null; startInfo = null; error = '';
      renderResult();
      renderProgress();
      setRunningUI(false);
    } else if (m.type === 'error') {
      error = m.message || 'The 3D solve failed.';
      running = null; progress = null; startInfo = null;
      renderResult();
      renderProgress();
      setRunningUI(false);
    } else if (m.type === 'cancelled') {
      running = null; progress = null; startInfo = null;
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
  function buildProject(t) {
    if (typeof TraceSimNoburf === 'undefined') throw new Error('trace-sim-noburf.js is not loaded.');
    if (!D) throw new Error('No design is open.');
    const opts = simReadOptions();
    const stack = simSelectedStack();
    const def = TraceSimNoburf.buildProject({
      model: D,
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
      },
    });
    return def;
  }

  const MESH_WARN = 1e6, MESH_BLOCK = 6e6;
  let cachedDef = null, cachedKey = '';
  function projectKey(t) {
    const o = simReadOptions();
    let stackSig = '';
    try { const st = simSelectedStack(); stackSig = st.id + ':' + JSON.stringify(st.layers); } catch (e) { /* no stack yet */ }
    let portSig = '';
    try { portSig = JSON.stringify(typeof simPortsForBuild === 'function' ? simPortsForBuild() : null); } catch (e) { /* no ports yet */ }
    const regionSig = t.type === 'region' && t.region ? [t.region.x0, t.region.y0, t.region.x1, t.region.y1].join(':') : '';
    return [t.type, t.net || '', regionSig, t.item ? (t.item.L + ':' + t.item.w + ':' + (t.item.pts ? t.item.pts.length : 0)) : '',
      simSettings.fab, $3('simStack') ? $3('simStack').value : '', stackSig, portSig,
      o.portZ, o.deembedMm, o.fminMHz, o.fmaxGHz, o.points,
      s3d.cellMm, s3d.airXy, s3d.airBelow, s3d.airAbove].join('|');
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
    const t = currentTarget();
    if (!D || !t) { el.textContent = ''; el.className = 'sim-note'; return; }
    try {
      const def = getProject(t);
      const est = estimateProject(def.project);
      const m = est.total;
      const size = m >= 1e7 ? (m / 1e6).toFixed(0) : (m / 1e6).toFixed(1);
      const cellTxt = Number.isFinite(+String(def.project.mesh.cell).split(' ')[0]) ? String(def.project.mesh.cell) : '';
      el.className = 'sim-note' + (m > MESH_WARN ? ' warn' : '');
      el.textContent = `Mesh about ${size} M cells (${est.nx}×${est.ny}×${est.nz}) at ${cellTxt}. ` +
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

  async function start() {
    if (running || building) return;
    const t = currentTarget();
    if (!t) { error = 'Select a trace, net or RF area first.'; renderResult(); return; }
    readSettings();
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
      try {
        await ensureBridge();
      } catch (e) {
        error = e.message || String(e);
        return;
      }
      const id = ++requestId;
      running = id;
      const method = 'fdtd';
      const choice = s3d.solver === 'cpu' ? 'cpu' : 'auto';
      const accuracy = s3d.accuracy || 'off';
      setRunningUI(true);
      progress = { run: 0, runs: 1, step: 0, maxSteps: 0, decayDb: null, targetDb: 40, stage: 'solving' };
      renderProgress();
      post({ type: 'solve', id, projectText: JSON.stringify(def.project), method, choice, accuracy, fieldVolume: false });
    } finally {
      building = false;
      renderResult();
    }
  }
  function cancel() {
    if (!running) return;
    try { post({ type: 'cancel', id: running }); } catch (e) { /* frame gone */ }
  }

  // ---------- panel rendering ----------
  function panelHtml() {
    return `<div class="sim3d-head">
        <div><h3>3D full-wave check</h3>
        <p class="sim-sub">FDTD on the same routed path, stackup and ports, with the bundled NobuRF engine (WebGPU when available, else CPU). Shows vias, stubs, bends and plane effects the 2D quasi-TEM path cannot see.</p></div>
        <div class="sim3d-actions"><button type="button" id="sim3dRun" class="sim-primary">Run 3D solve</button><button type="button" id="sim3dStop" hidden>Stop</button></div>
      </div>
      <div id="sim3dProgress" class="sim3d-progress" hidden><div class="sim3d-bar"><span id="sim3dBarFill"></span></div><span id="sim3dProgressText"></span></div>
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
    }
  }
  window.sim3dOnShow = function () {
    ensurePanel();
    updateMeshNote();
    renderResult();
    renderProgress();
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
    const el = $3('sim3dResultArea');
    if (!el) return;
    if (error) {
      el.innerHTML = `<div class="sim3d-msg error"><b>The 3D solve did not finish.</b> ${s3Esc(error)}</div>${builtWarningsHtml()}`;
      return;
    }
    if (!result) {
      el.innerHTML = (running || building)
        ? `<div class="sim3d-msg"><b>Solving…</b> The mesh is built and stepped in time; large boards can take minutes, and the first GPU run compiles the kernels.</div>`
        : `<div class="sim-placeholder"><b>No 3D result yet.</b> Press <i>Run 3D solve</i> to build a small board cut-out around the target (outline, copper, stackup, two lumped ports, mesh and band) and solve it with the full-wave FDTD engine. The 2D analysis stays available on its tabs.</div>` + builtWarningsHtml();
      return;
    }
    const r = result;
    const n = (r.portIds || []).length;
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
      <div class="sim3d-charts">
        <figure class="sim-chart-box"><canvas class="sim-chart" data-chart="3d-sparam"></canvas></figure>
        <figure class="sim-chart-box"><canvas class="sim-chart" data-chart="3d-zin"></canvas></figure>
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
      <div class="sim3d-tools">
        <label class="sim3d-check"><input type="checkbox" id="sim3dCompare" ${s3d.compare ? 'checked' : ''}> Overlay the 2D transmission-line result</label>
        <span class="grow"></span>
        <button type="button" id="sim3dExportS2p">Download 3D .s2p</button>
      </div>
      ${checks.length ? `<h3>Full-wave checks</h3><ul class="sim-checks">${checks.map(c => `<li class="sim-check ${c.passed && !c.marginal ? 'ok' : 'warn'}"><b>${s3Esc(c.name)}</b> — ${s3Esc(c.detail)}</li>`).join('')}</ul>` : ''}
      ${warnings.length ? `<h3>Notes</h3><ul class="sim-checks">${warnings.concat(builtWarnings).map(w => `<li class="sim-check info">${s3Esc(w)}</li>`).join('')}</ul>` : (builtWarnings.length ? `<h3>Notes</h3><ul class="sim-checks">${builtWarnings.map(w => `<li class="sim-check info">${s3Esc(w)}</li>`).join('')}</ul>` : '')}
      <p class="sim-foot">Full-wave FDTD over ${fmt(fmin, 3)}–${fmt(fmax, 3)} GHz on the cut-out around the target. The engine solves in this tab; nothing is uploaded. Mesh cell and air margins are in the setup sidebar under <i>3D full-wave</i>.</p>`;
    const cmp = $3('sim3dCompare');
    if (cmp) cmp.addEventListener('change', () => { s3d.compare = cmp.checked; save(); renderResult(); });
    const exp = $3('sim3dExportS2p');
    if (exp) exp.addEventListener('click', () => {
      const text = sim3dTouchstone(r);
      if (!text) return;
      simDownload(((r.projectName || 'trace').replace(/[^\w.-]+/g, '_')) + '-3d.s2p', new Blob([text], { type: 'text/plain;charset=utf-8' }));
    });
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
          const cmp = sim && data.s21 ? TraceSimFilter.compareTouchstones(sim, data) : null;
          measured = { name: file.name, data, cmp };
        } catch (e) {
          measured = null;
          error = '';
          window.alert('Could not read ' + file.name + ': ' + (e.message || e));
        }
        renderResult();
      };
      rd.readAsText(file);
    });
    for (const cv of el.querySelectorAll('canvas[data-chart]')) {
      if (cv.dataset.chart === '3d-sparam') sim3dDrawSparam(cv, r);
      else if (cv.dataset.chart === '3d-zin') sim3dDrawZin(cv, r);
    }
  }

  function builtWarningsHtml() {
    if (!builtWarnings.length) return '';
    return `<h3>Export notes</h3><ul class="sim-checks">${builtWarnings.map(w => `<li class="sim-check info">${s3Esc(w)}</li>`).join('')}</ul>`;
  }

  // ---------- 3D charts ----------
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
      const mf = measured.data.freq.map(v => v / 1e9);
      const mdb = (arr) => arr ? arr.map(c => 20 * Math.log10(Math.max(1e-12, Math.hypot(c.re || 0, c.im || 0)))) : null;
      if (measured.data.s11) out.push({ name: 'S11 measured', color: '#ff8f6b', x: mf, y: mdb(measured.data.s11) });
      if (measured.data.s21) out.push({ name: 'S21 measured', color: '#9fe3ff', x: mf, y: mdb(measured.data.s21) });
    }
    return out.filter(s => s.y && s.y.some(Number.isFinite));
  }
  function trimSeries(ser) {
    // keep the part of the 2D trace inside the 3D band
    return ser;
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

  // Touchstone from the full-wave S matrix (GHz, real/imaginary, 50 Ω).
  function sim3dTouchstone(r) {
    const s = r && r.s;
    if (!s || !s.fGHz || !s.re) return '';
    const n = Math.min(2, (r.portIds || []).length);
    const lines = [`! ${r.projectName || 'CAMView 3D'} — NobuRF full-wave`, `# GHz S RI R 50`];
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

  // ---------- settings wiring ----------
  for (const id of ['sim3dSolver', 'sim3dCell', 'sim3dAirXy', 'sim3dAirBelow', 'sim3dAirAbove', 'sim3dAccuracy']) {
    const el = $3(id);
    if (el) el.addEventListener('change', readSettings);
  }
  ensurePanel();
  syncSettings();
})();
