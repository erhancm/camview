'use strict';
// CAMView — integrated RF Simulation Studio window.
// Replaces the old scattered setup/results dialog with a full-window workbench:
// setup on the left, visualisation tabs in the middle, live insights on the right.

const ST_KEY = 'camview.simStudio.v1';
const ST_DEFAULTS = {
  tab: 'overview',
  calcGroup: 'impedance',
  calcVars: [],
  notices: {},
  cutMarginMm: 5, isolate: false,
  lineAuto: true, lineType: '', lineParams: {},
  fieldQty: 'E', fieldEqui: true, fieldVec: true, fieldMask: true,
  tempC: 20, dispersion: true, sweepLog: true,
  wgPreset: 'wr90', wgFreqGHz: 10, wgMode: 0, wgEr: 1, wgA: 22.86, wgB: 10.16,
  radFreqIdx: 0,
  custom: {},
};
let stSettings = JSON.parse(JSON.stringify(ST_DEFAULTS));
const stRaw = (typeof loadPrefSetting === 'function' ? loadPrefSetting(ST_KEY, {}) : {}) || {};
stSettings = Object.assign(stSettings, stRaw);
stSettings.lineParams = stRaw.lineParams && typeof stRaw.lineParams === 'object' ? stRaw.lineParams : {};
stSettings.calcVars = (typeof RfCalcVarTable !== 'undefined' && RfCalcVarTable.activeRows) ? RfCalcVarTable.activeRows(stRaw.calcVars) : [];
stSettings.notices = (typeof SimNotices !== 'undefined' && SimNotices.normalizeDismissed) ? SimNotices.normalizeDismissed(stRaw.notices) : {};
function stSave() { savePrefSetting(ST_KEY, JSON.stringify(stSettings)); }
const ST_RUNS_KEY = 'camview.simRuns.v1';
let stRuns = (typeof SimRunHistory !== 'undefined' ? SimRunHistory.normalize(loadPrefSetting(ST_RUNS_KEY, [])) : []);
let stRunSel = { a: '', b: '' };

let stLast = null, stLastKey = '', stBusy = false, stOpening = false;
const stRunQueue = SimRunQueue.create();
let stCalcNotices = {};           // calculator notice per calculator group
const stCards = SimCalcCards.create({
  document: typeof document !== 'undefined' ? document : null,
  getSettings: () => stSettings,
  save: stSave,
  getVarTable: () => (typeof RfCalcVarTable !== 'undefined' ? RfCalcVarTable : null),
  getVarMod: () => (typeof RfCalcVars !== 'undefined' ? RfCalcVars : null),
  getGroups: () => (typeof RfCalcGroups !== 'undefined' ? RfCalcGroups : null),
  getHistoryMod: () => (typeof RfCalcHistory !== 'undefined' ? RfCalcHistory : null),
  getNoticesMod: () => (typeof SimNotices !== 'undefined' ? SimNotices : null),
  getLast: () => stLast,
  calcNotices: stCalcNotices,
  refreshResults: () => { if (stLast) { stRenderOverview(stLast); stRenderRail(stLast); } },
  updateCalc: () => stUpdateCalc(),
  hasCalculator: kind => !!ST_CALC_RECALL[kind],
  runCalculator: kind => ST_CALC_RECALL[kind] ? ST_CALC_RECALL[kind]() : null,
});
let stCutout = null;              // { model, rect, summary }
let stModel = null;               // detected / solved line type info
let stGeom = null, stFieldSol = null;
let stDetectInfo = null;
let stAnim = null, stRadAnim = null, stWgAnim = null;
let stPortsCache = '';
let st3dMoved = false;
let stOpener = null;              // element focused before the dialog opened (focus returns there)

const stEsc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const stF = (v, d = 2) => Number.isFinite(+v) ? (+v).toFixed(d) : '–';
const stEl = id => document.getElementById(id);
const stQ = (sel, root) => (root || document).querySelector(sel);
// Chart canvases are images to assistive tech: keep the alt text in sync with the data drawn.
function stChartA11y(cv, text) { if (cv) cv.setAttribute('aria-label', text); }
function stFieldQtyName(q) { return q === 'Ex' ? 'Ex component' : q === 'Ey' ? 'Ey component' : q === 'V' ? 'electric potential' : 'field magnitude |E|'; }

// ---------- markup ----------
function stMarkup() {
  const opt = (v, l) => `<option value="${stEsc(v)}">${stEsc(l)}</option>`;
  const portBlock = (n) => `
    <div class="st-port" style="border:1px solid #263042;border-radius:7px;padding:7px;margin:6px 0">
      <div style="display:flex;align-items:center;gap:6px;margin-bottom:5px">
        ${n === 2 ? '<label style="display:flex;align-items:center;gap:5px;margin:0"><input type="checkbox" id="stP2On" checked> <b>P' + n + '</b></label>' : '<b>P1</b>'}
        <button type="button" id="stP${n}Pick" title="Click copper on the board">Pick…</button>
        <span id="stP${n}Mode" style="margin-left:auto;color:#8c98ab;font-size:10.5px">auto</span>
      </div>
      <div class="st-grid2">
        <label>X <input id="stP${n}X" type="number" step="0.01"></label>
        <label>Y <input id="stP${n}Y" type="number" step="0.01"></label>
        <label style="grid-column:1/-1">Layer <select id="stP${n}Layer"></select></label>
        <label style="grid-column:1/-1">Ref <select id="stP${n}Ref"></select></label>
        <label>Z (Ω) <input id="stP${n}Z" type="number" min="1" max="500" step="1"></label>
      </div>
    </div>`;
  return `<dialog id="simStudio" aria-label="RF Simulation Studio">
  <header class="st-top">
    <div class="st-brand"><span class="st-logo">⚡</span><div style="display:flex;flex-direction:column;line-height:1.15">RF Simulation Studio<small id="stTitle">Trace · Stackup · Fields · Waves · 3D</small></div></div>
    <div class="st-top-target">
      <span style="color:#8c98ab;font-size:11px;white-space:nowrap">Target</span>
      <select id="stTarget" title="Trace, net, or RF area to analyse"></select>
    </div>
    <div class="st-status" id="stStatus"><span class="dot"></span><span id="stStatusText">Ready</span><span id="stStatusLive" class="st-sr" role="status" aria-live="polite" aria-atomic="true"></span></div>
    <div class="st-top-actions">
      <button type="button" id="stSetupToggle" class="st-setup-btn" aria-expanded="false" aria-controls="stSetupPanel" title="Target, stackup, transmission line and sweep settings">Setup</button>
      <button type="button" id="stRun" class="st-primary" title="Run the 2D transmission-line analysis">▶ Run analysis</button>
      <button type="button" id="stRun3d" class="st-run3d" title="Open and run the full-wave 3D solver">3D full-wave</button>
      <button type="button" id="stExportS2p" disabled title="Download Touchstone .s2p">.s2p</button>
      <button type="button" id="stExportHtml" disabled title="Download the HTML report">HTML</button>
      <button type="button" id="stExportPng" disabled title="Download the current view as PNG">PNG</button>
      <button type="button" id="stPrint" disabled title="Open the report in a print window; choose Save as PDF there">PDF</button>
      <button type="button" id="stClose" class="st-close" aria-label="Close RF Simulation Studio">Close</button>
    </div>
  </header>
  <div class="st-body">
    <div class="st-sheet-scrim" id="stSheetScrim"></div>
    <aside class="st-left" id="stSetupPanel" aria-label="Simulation setup">
      <div class="st-sheet-bar"><b>Simulation setup</b><button type="button" id="stSheetClose" aria-label="Close setup">Done</button></div>
      ${typeof rfnMarkup === 'function' ? rfnMarkup() : ''}
      <details class="st-sec-box" open><summary>Target &amp; cut-out <span class="badge" id="stTargetBadge">trace</span></summary>
        <div class="st-sec-in">
          <div class="st-target-card"><span class="ic">🎯</span><div><b id="stTargetName">No target</b><span id="stTargetInfo">Select a trace or net on the board.</span></div></div>
          <p class="st-note warn" id="stTargetWarn" hidden></p>
          <div class="st-btnrow"><button type="button" id="stDrawArea">Draw RF area…</button><button type="button" id="stPickTrace" title="Use the trace currently selected on the board">Use selection</button></div>
          <div style="margin-top:9px;padding-top:8px;border-top:1px solid #263042">
            <div style="font-size:11px;color:#9fb0c7;font-weight:600;margin-bottom:5px">Cut-out around the target</div>
            <div class="st-row"><label for="stCutMargin">Margin X (mm)</label><input id="stCutMargin" type="number" min="0.1" max="100" step="0.5" value="5"></div>
            <div class="st-row"><label style="display:flex;align-items:center;gap:6px"><input type="checkbox" id="stIsolate"> Simulate the cut-out only</label></div>
            <div class="st-btnrow"><button type="button" id="stCutApply">Make cut-out</button><button type="button" id="stCutClear" disabled>Clear</button></div>
            <p class="st-note" id="stCutInfo">Cut out the board around the selected trace, keeping every layer and drill inside the margin — used by the 2D solver and the 3D full-wave model.</p>
          </div>
        </div>
      </details>
      <details class="st-sec-box" open><summary>Stackup <span class="badge" id="stStackBadge">build</span></summary>
        <div class="st-sec-in">
          <div class="st-row"><label for="stFab">Fab</label><select id="stFab"></select></div>
          <div class="st-row"><label for="stStack">Build</label><select id="stStack"></select></div>
          <div class="st-btnrow"><button type="button" id="stStackEdit" class="primary">Stackup Studio…</button><button type="button" id="stStackEditQuick" title="Quick per-layer editor">Edit layers</button></div>
          <div class="st-row" style="margin-top:6px"><label>Laminate</label><span class="st-val" id="stStackTotal">–</span></div>
          <p class="st-note" id="stStackInfo"></p>
        </div>
      </details>
      <details class="st-sec-box" open><summary>Transmission line <span class="badge" id="stLineBadge">auto</span></summary>
        <div class="st-sec-in">
          <div class="st-linecard">
            <div class="name"><span>📡</span><span id="stLineName">Detecting…</span><span class="conf" id="stLineConf"></span></div>
            <p id="stLineDesc"></p>
            <ul class="st-reasons" id="stLineReasons"></ul>
          </div>
          <div class="st-row" style="margin-top:8px"><label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="stLineAuto" checked> Auto-detect type</label></div>
          <div class="st-row"><label for="stLineType">Type</label><select id="stLineType" disabled></select></div>
          <div id="stLineParams"></div>
          <p class="st-note" id="stLineNote"></p>
        </div>
      </details>
      <details class="st-sec-box" open><summary>Sweep &amp; model</summary>
        <div class="st-sec-in">
          <div class="st-grid2">
            <label>Port Z (Ω) <input id="stPortZ" type="number" min="1" max="500" step="1" value="50"></label>
            <label>Target Z (Ω) <input id="stTargetZ" type="number" min="1" max="500" step="1" value="50"></label>
            <label>Tolerance (%) <input id="stTol" type="number" min="0" max="100" step="1" value="10"></label>
            <p class="st-note" id="stRfTargetNote" hidden style="grid-column:1/-1"></p>
            <label>Points <input id="stPoints" type="number" min="2" max="2000" step="10" value="200"></label>
            <label>Start (MHz) <input id="stFmin" type="number" min="0.001" step="0.1" value="1"></label>
            <label>Stop (GHz) <input id="stFmax" type="number" min="0.01" step="0.1" value="3"></label>
            <label>Roughness (µm) <input id="stRough" type="number" min="0" max="20" step="0.5" value="0"></label>
            <label>Temp (°C) <input id="stTemp" type="number" min="-55" max="200" step="5" value="20"></label>
            <label>De-embed (mm) <input id="stDeembed" type="number" min="0" step="0.1" value="0"></label>
            <label>Coupled gap (mm) <input id="stGap" type="number" min="0.01" step="0.01" value="0.18"></label>
          </div>
          <div class="st-row"><label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="stCouple"> Edge-coupled pair (Zdiff / NEXT)</label></div>
          <div class="st-row"><label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="stSweepLog" checked> Logarithmic frequency sweep</label></div>
          <div class="st-row"><label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="stDispersion" checked> Wideband Debye dispersion</label></div>
        </div>
      </details>
      <details class="st-sec-box"><summary>Ports</summary>
        <div class="st-sec-in">
          ${portBlock(1)}${portBlock(2)}
          <div class="st-btnrow"><button type="button" id="stPortsAuto">Auto from path</button></div>
          <p class="st-note" id="stPortsNote"></p>
        </div>
      </details>
      <details class="st-sec-box"><summary>3D full-wave setup</summary>
        <div class="st-sec-in">
          <div class="st-grid2">
            <label>Solver <select id="st3dSolver"><option value="auto">GPU else CPU</option><option value="cpu">CPU only</option></select></label>
            <label>Mesh (mm) <input id="st3dCell" type="number" min="0.02" max="5" step="0.05" value="0.2"></label>
            <label>Air XY <input id="st3dAirXy" type="number" min="1" max="200" step="1" value="6"></label>
            <label>Air below <input id="st3dAirBelow" type="number" min="1" max="200" step="1" value="12"></label>
            <label>Air above <input id="st3dAirAbove" type="number" min="1" max="200" step="1" value="20"></label>
            <label>Mesh check <select id="st3dAccuracy"><option value="off">Off</option><option value="check">Finer mesh</option><option value="refine">Two refinements</option></select></label>
            <label>Excitation <select id="st3dExcite" title="Excite every port (full S matrix) or only P1 (S11/S21; S22 unavailable; faster)"><option value="all">All ports</option><option value="p1">P1 only</option></select></label>
            <label>Energy decay (dB) <input id="st3dDecay" type="number" min="5" max="80" step="1" value="40" title="Stop each run once the energy has decayed by this many dB; lower is faster, less accurate"></label>
            <label>Max steps <input id="st3dMaxSteps" type="number" min="100" max="2000000" step="1000" value="20000" title="Hard cap on FDTD time steps per run; lower is faster"></label>
            <label class="st-check" style="grid-column:1/-1;display:flex;gap:6px;align-items:center"><input type="checkbox" id="st3dCuts"> Record 3D field cuts</label>
            <label class="st-check" style="grid-column:1/-1;display:flex;gap:6px;align-items:center"><input type="checkbox" id="st3dFarField"> Far field pattern &amp; gain</label>
            <label style="grid-column:1/-1">Far-field freq (GHz) <input id="st3dFarFieldFreq" type="number" min="0.01" step="0.05" style="width:100%"></label>
          </div>
          <p class="st-note" id="st3dMeshNote"></p>
          <p class="st-note" id="st3dExciteNote">P1 only excites P1 and is for S11/S21 verification; S22 is unavailable (S12 = S21 by reciprocity) — use All ports when S22 is needed. Lower decay or max steps cut the solve time at some accuracy cost.</p>
        </div>
      </details>
    </aside>
    <main class="st-main">
      <nav class="st-tabs" role="tablist" aria-label="Simulation views">
        <button type="button" class="st-tab" role="tab" data-st-tab="overview" aria-selected="true">Overview</button>
        <button type="button" class="st-tab" role="tab" data-st-tab="fields" aria-selected="false">Fields</button>
        <button type="button" class="st-tab" role="tab" data-st-tab="sparams" aria-selected="false">S-parameters</button>
        <button type="button" class="st-tab" role="tab" data-st-tab="reflection" aria-selected="false">Reflection</button>
        <button type="button" class="st-tab" role="tab" data-st-tab="loss" aria-selected="false">Loss &amp; delay</button>
        <button type="button" class="st-tab" role="tab" data-st-tab="waveguide" aria-selected="false">Waveguide</button>
        <button type="button" class="st-tab" role="tab" data-st-tab="radiation" aria-selected="false">Radiation</button>
        <button type="button" class="st-tab" role="tab" data-st-tab="tables" aria-selected="false">Tables</button>
        <button type="button" class="st-tab" role="tab" data-st-tab="runs" aria-selected="false">Runs</button>
        <button type="button" class="st-tab" role="tab" data-st-tab="fullwave" aria-selected="false">3D full-wave</button>
      </nav>
      <div class="st-content" id="stContent">
        <section class="st-sec on" data-st-sec="overview" id="stSecOverview">
          <div class="st-hero">
            <div>
              <h3 id="stOvTitle">No result yet</h3>
              <p class="st-sub" id="stOvSub">Pick a trace or net and press Run analysis. The studio solves the 2D cross-section from the real Gerber geometry and your stackup.</p>
              <div class="st-cards" id="stOvCards"></div>
              <ul class="st-checks" id="stOvChecks" tabindex="-1" aria-label="Checks and notices"></ul>
            </div>
            <div class="st-panelbox"><h3>Cross-section <small id="stOvSecNote"></small></h3><canvas id="stOvMini" class="st-canvas" style="height:260px" role="img" aria-label="Cross-section of the solved transmission line showing E-field intensity"></canvas></div>
          </div>
        </section>
        <section class="st-sec" data-st-sec="fields" id="stSecFields">
          <div class="st-fieldbar">
            <label>Quantity <select id="stFieldQty"><option value="E">|E| field</option><option value="Ex">Ex</option><option value="Ey">Ey</option><option value="V">Potential</option></select></label>
            <label><input type="checkbox" id="stFieldEqui" checked> Equipotentials</label>
            <label><input type="checkbox" id="stFieldVec" checked> Field vectors</label>
            <label><input type="checkbox" id="stFieldMask" checked> Solder mask</label>
            <button type="button" id="stFieldRefresh">Re-solve</button>
            <span class="st-note" id="stFieldInfo" style="margin:0"></span>
          </div>
          <div class="st-field-wrap">
            <canvas id="stFieldCanvas" class="st-canvas" style="height:440px" role="img" aria-label="Cross-section field map around the simulated trace"></canvas>
            <div class="st-panelbox"><h3>Mode / line parameters</h3><div id="stFieldParams" class="st-kv-list"></div><p class="st-note" id="stFieldNote"></p></div>
          </div>
        </section>
        <section class="st-sec" data-st-sec="sparams" id="stSecSparams">
          <h3>S-parameters <small>return loss, insertion loss, Smith chart</small></h3>
          <div class="st-charts">
            <figure class="st-chart-box"><canvas id="stBode" class="st-chart" role="img" aria-label="S21 insertion loss and S11 return loss vs frequency in dB"></canvas></figure>
            <figure class="st-chart-box"><canvas id="stSmith" class="st-chart" role="img" aria-label="S11 plotted on a Smith chart"></canvas></figure>
          </div>
          <p class="st-foot" id="stSParamsFoot"></p>
        </section>
        <section class="st-sec" data-st-sec="reflection" id="stSecReflection">
          <h3>Reflection <small>TDR profile, polar S11, VSWR</small></h3>
          <div class="st-chips" id="stReflChips"></div>
          <div class="st-charts">
            <figure class="st-chart-box"><canvas id="stTdr" class="st-chart" role="img" aria-label="TDR impedance profile along the line"></canvas></figure>
            <figure class="st-chart-box"><canvas id="stPolar" class="st-chart" role="img" aria-label="Polar plot of the S11 reflection coefficient"></canvas></figure>
          </div>
          <p class="st-foot" id="stReflFoot">TDR is reconstructed from S11; the polar plot shows the reflection coefficient from the start to the end of the sweep.</p>
        </section>
        <section class="st-sec" data-st-sec="loss" id="stSecLoss">
          <h3>Loss &amp; delay <small>conductor vs dielectric, group delay</small></h3>
          <div class="st-charts">
            <figure class="st-chart-box"><canvas id="stLoss" class="st-chart" role="img" aria-label="Conductor and dielectric loss vs frequency in dB"></canvas></figure>
            <figure class="st-chart-box"><canvas id="stGd" class="st-chart" role="img" aria-label="Group delay vs frequency in picoseconds"></canvas></figure>
          </div>
          <p class="st-foot" id="stLossFoot"></p>
        </section>
        <section class="st-sec" data-st-sec="waveguide" id="stSecWaveguide">
          <h3>Waveguide &amp; guided waves <small>modes, dispersion, reflection</small></h3>
          <div class="st-fieldbar">
            <label>Preset <select id="stWgPreset"></select></label>
            <label>a (mm) <input id="stWgA" type="number" step="0.01"></label>
            <label>b (mm) <input id="stWgB" type="number" step="0.01"></label>
            <label>Freq (GHz) <input id="stWgF" type="number" step="0.05"></label>
            <label>Mode <select id="stWgMode"></select></label>
            <button type="button" id="stWgPlay">▶ Animate</button>
            <button type="button" id="stWgUseLine" title="Use the simulated line's cut-off / band">Use my line</button>
          </div>
          <div class="st-charts">
            <figure class="st-chart-box" style="grid-column:1/-1"><canvas id="stWgCanvas" class="st-chart wide" role="img" aria-label="3D view of the rectangular waveguide with its propagating mode"></canvas></figure>
            <figure class="st-chart-box"><canvas id="stWgDisp" class="st-chart" role="img" aria-label="Waveguide dispersion: guided wavelength and wave impedance vs frequency"></canvas></figure>
            <figure class="st-chart-box"><canvas id="stWgField" class="st-chart" role="img" aria-label="Field pattern of the selected waveguide mode"></canvas></figure>
            <figure class="st-chart-box" style="grid-column:1/-1"><canvas id="stWgWave" class="st-chart" role="img" aria-label="Standing-wave profile along the simulated line"></canvas></figure>
          </div>
          <p class="st-foot" id="stWgInfo"></p>
        </section>
        <section class="st-sec" data-st-sec="radiation" id="stSecRadiation">
          <h3>Radiation <small>3D far-field pattern, polar cuts, beam metrics</small></h3>
          <div class="st-charts">
            <figure class="st-chart-box"><canvas id="stRad3d" class="st-chart tall" role="img" aria-label="3D far-field radiation pattern coloured by gain"></canvas></figure>
            <figure class="st-chart-box"><canvas id="stRadPolar" class="st-chart tall" role="img" aria-label="Polar E-plane and H-plane far-field cuts"></canvas></figure>
          </div>
          <div class="st-cards" id="stRadCards"></div>
          <p class="st-foot" id="stRadNote">Radiation patterns come from the 3D full-wave solve. Enable "Far field" in the 3D setup and run the 3D solver for this target.</p>
        </section>
        <section class="st-sec" data-st-sec="tables" id="stSecTables">
          <h3>Tables &amp; routed path</h3>
          <div id="stTables"></div>
        </section>
        <section class="st-sec" data-st-sec="runs" id="stSecRuns">
          <h3>Run history <small>compare stored analyses</small></h3>
          <p class="st-sub">Every completed 2D analysis and 3D full-wave solve is saved here (last 8). Pick A and B to compare metrics, overlay their S-parameters, and cross-check a 2D prediction against a 3D solve. ↻ re-solves a stored run with its saved inputs.</p>
          <div id="stRerunBar" hidden role="status" aria-live="polite" style="display:flex;gap:8px;align-items:center;margin:6px 0;font-size:12px;color:#a9b7cb">
            <span id="stRerunText"></span>
            <button type="button" id="stRerunCancel" class="st-mini" hidden>Cancel</button>
          </div>
          <div id="stRunsList"></div>
          <figure class="st-chart-box" style="margin-top:10px"><canvas id="stRunsBode" class="st-chart wide" role="img" aria-label="No stored runs selected to overlay"></canvas></figure>
          <div id="stRunsCompare"></div>
        </section>
        <section class="st-sec" data-st-sec="fullwave" id="stSecFullwave">
          <div id="st3dHost"></div>
        </section>
      </div>
    </main>
    <aside class="st-right" aria-label="Live insights">
      <div class="st-rail-card">
        <h4>Verdict</h4>
        <div class="st-verdict"><span class="badge none" id="stVerdictBadge">NO RESULT</span><span id="stVerdictText" style="font-weight:500;font-size:11px;color:#a9b7cb"></span></div>
      </div>
      <div class="st-rail-card" id="stNoticesCard" tabindex="-1" hidden>
        <h4>Calculator notices <span class="st-notice-count" id="stNoticeCount">0</span></h4>
        <ul class="st-notices" id="stNotices" aria-label="Warning notices"></ul>
        <p class="st-mini-note" id="stNoticesEmpty">No notices.</p>
        <p class="st-mini-note st-notice-hint">Dismiss a warning to hide it for this value; it returns if the value changes.</p>
      </div>
      <div class="st-rail-card"><h4>Key figures</h4><div id="stRailStats"></div></div>
      <div class="st-rail-card"><h4>Stackup preview</h4><canvas id="stStackMini" class="st-canvas" style="height:190px" role="img" aria-label="Stackup layer preview"></canvas><div class="st-mini-note" id="stStackMiniNote"></div></div>
      <div class="st-rail-card st-calc">
        <h4>RF calculator</h4>
        <div class="st-vars" role="group" aria-labelledby="stCalcVarsLabel">
          <div class="st-var-head"><span id="stCalcVarsLabel">Variables</span><button type="button" id="stCalcVarAdd" class="st-var-add" title="Add a named variable row">Add variable</button></div>
          <div class="st-var-cols" aria-hidden="true"><span>Name</span><span>Value</span><span>Min</span><span>Max</span><span></span></div>
          <div id="stCalcVarRows" role="group" aria-label="Variables: name, value and optional minimum and maximum" aria-describedby="stCalcVarsErr"></div>
          <input id="stCalcVars" type="hidden" value="" aria-describedby="stCalcVarsErr">
        </div>
        <div class="st-verr" id="stCalcVarsErr" role="status"></div>
        <div class="st-row stack st-calc-pick"><label for="stCalcPick">Calculator</label><select id="stCalcPick" title="Choose which RF calculator to show"><option value="impedance">Impedance &amp; wavelength</option><option value="antenna">Antennas</option><option value="match">Quarter-wave match</option><option value="microstrip">Microstrip</option><option value="sweep">Sweeps</option><option value="solve">Z₀ solver</option><option value="field">Field view</option></select></div>
        <div class="st-calc-group" data-calc-group="impedance" role="group" aria-label="Impedance and wavelength">
        <div class="st-row"><label for="stCalcVswr">VSWR ↔ return loss (Γ, dB)</label><input id="stCalcVswr" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" value="1.5" style="width:80px" title="Number or formula, e.g. 1.5 or 10**(2/20)"></div>
        <div class="out" id="stCalcVswrOut"></div>
        <div class="st-row" style="margin-top:8px"><label for="stCalcZ">Width for Z₀ using stack</label><input id="stCalcZ" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" value="50" style="width:80px" title="Number or formula, e.g. 50 or 2*25"></div>
        <div class="st-row"><label for="stCalcLayer">Layer</label><select id="stCalcLayer"></select></div>
        <button type="button" id="stCalcWidth" style="width:100%">Solve width</button>
        <div class="out" id="stCalcWidthOut"></div>
        <div class="st-row" style="margin-top:8px"><label>Guided wavelength</label><button type="button" id="stCalcLambda" style="flex:1">From current result</button></div>
        <div class="out" id="stCalcLambdaOut"></div>
        </div>
        <div class="st-calc-group" data-calc-group="antenna" role="group" aria-label="Antennas" hidden>
        <div class="st-row" style="margin-top:8px"><label for="stCalcPatchF">Patch antenna f₀ (GHz)</label><input id="stCalcPatchF" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" value="2.45" style="width:80px" title="Number or formula, e.g. 2.45 or 2.4+0.05"></div>
        <button type="button" id="stCalcPatch" style="width:100%">Design patch on layer</button>
        <div class="out" id="stCalcPatchOut"></div>
        <div class="st-row" style="margin-top:8px"><label for="stCalcIfaF">IFA f₀ (GHz)</label><input id="stCalcIfaF" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" value="2.45" style="width:80px" title="Number or formula, e.g. 2.45 or 2.4+0.05"></div>
        <div class="st-row"><label for="stCalcIfaWt">IFA trace width Wt (mm)</label><input id="stCalcIfaWt" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" value="1" style="width:80px" title="Number or formula, e.g. 1 or 0.5*2"></div>
        <div class="st-row"><label for="stCalcIfaH">IFA gap to ground H (mm)</label><input id="stCalcIfaH" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" value="3" style="width:80px" title="Number or formula, e.g. 3 or 1.5*2"></div>
        <button type="button" id="stCalcIfa" style="width:100%">Design IFA on layer</button>
        <div class="out" id="stCalcIfaOut"></div>
        </div>
        <div class="st-calc-group" data-calc-group="match" role="group" aria-label="Quarter-wave match" hidden>
        <div class="st-row" style="margin-top:8px"><label for="stCalcQwtZ1">QWT Z1 source (Ω)</label><input id="stCalcQwtZ1" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" value="50" style="width:80px" title="Number or formula, e.g. 50 or 2*25"></div>
        <div class="st-row"><label for="stCalcQwtZ2">QWT Z2 load (Ω)</label><input id="stCalcQwtZ2" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" value="200" style="width:80px" title="Number or formula, e.g. 200 or 4*50"></div>
        <div class="st-row"><label for="stCalcQwtF">QWT f₀ (GHz)</label><input id="stCalcQwtF" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" value="2.45" style="width:80px" title="Number or formula, e.g. 2.45 or 2.4+0.05"></div>
        <button type="button" id="stCalcQwt" style="width:100%">Design quarter-wave match on layer</button>
        <div class="out" id="stCalcQwtOut"></div>
        </div>
        <div class="st-calc-group" data-calc-group="microstrip" role="group" aria-label="Microstrip" hidden>
        <div class="st-row" style="margin-top:8px"><label for="stCalcMsW">Microstrip width W (mm)</label><input id="stCalcMsW" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" value="1.112" style="width:80px" title="Number or formula, e.g. 1.112 or 0.508*2"></div>
        <div class="st-row"><label for="stCalcMsF">Microstrip f₀ (GHz)</label><input id="stCalcMsF" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" value="2.45" style="width:80px" title="Number or formula, e.g. 2.45 or 2.4+0.05"></div>
        <button type="button" id="stCalcMs" style="width:100%">Design microstrip from width</button>
        <div class="out" id="stCalcMsOut"></div>
        <div class="st-row" style="margin-top:8px"><label for="stCalcEmbW">Covered trace width W (mm)</label><input id="stCalcEmbW" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" value="0.5" style="width:80px" title="Number or formula, e.g. 0.5 or 0.25*2"></div>
        <div class="st-row"><label for="stCalcEmbH2">Cover thickness h₂ (mm)</label><input id="stCalcEmbH2" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" value="0.05" style="width:80px" title="Soldermask or prepreg above the trace, e.g. 0.05"></div>
        <div class="st-row"><label for="stCalcEmbEr2">Cover εr</label><input id="stCalcEmbEr2" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" value="3.4" style="width:80px" title="Cover permittivity, e.g. 3.4 for soldermask"></div>
        <button type="button" id="stCalcEmb" style="width:100%">Design covered microstrip</button>
        <div class="out" id="stCalcEmbOut"></div>
        </div>
        <div class="st-calc-group" data-calc-group="sweep" role="group" aria-label="Sweeps" hidden>
        <div class="st-row" style="margin-top:8px"><label>Sweep widths 25–150 Ω</label><button type="button" id="stCalcSweep" style="flex:1">Sweep on layer</button></div>
        <div class="out st-sweep-out" id="stCalcSweepOut"></div>
        <div class="st-row" style="margin-top:8px"><label for="stCalcVarSweepName">Sweep variable</label><input id="stCalcVarSweepName" type="text" autocomplete="off" spellcheck="false" value="h" style="width:56px" title="h substrate height (mm), er permittivity, w trace width (mm), f0 GHz, or a variable from the Variables table used by a calculator field" aria-describedby="stCalcVarSweepHint"></div>
        <div class="st-row"><label for="stCalcVarSweepMin">From → to</label><input id="stCalcVarSweepMin" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" value="0.8" style="width:48px" title="Range start (number or formula)"> <input id="stCalcVarSweepMax" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" value="2.0" style="width:48px" title="Range end (number or formula)"></div>
        <div class="st-row"><label for="stCalcVarSweepN">Points</label><input id="stCalcVarSweepN" type="text" inputmode="numeric" autocomplete="off" spellcheck="false" value="13" style="width:48px" title="Number of sample points (2–101)"></div>
        <button type="button" id="stCalcVarSweep" style="width:100%">Sweep variable</button>
        <div class="out st-sweep-out" id="stCalcVarSweepOut"></div>
        <div class="st-mini-note" id="stCalcVarSweepHint">Sweeps h, εr, W or f₀ through the microstrip model; other names sweep a variable from the Variables table through the W or f₀ field; a row with Min/Max fills the range.</div>
        </div>
        <div class="st-calc-group" data-calc-group="solve" role="group" aria-label="Z₀ solver" hidden>
        <div class="st-row" style="margin-top:8px"><label for="stCalcSolveZ">Solve Z₀ target (Ω)</label><input id="stCalcSolveZ" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" value="50" style="width:80px" title="Target impedance for the solver, number or formula"></div>
        <div class="st-row"><label for="stCalcSolveVar">Unknown</label><select id="stCalcSolveVar"><option value="w">W — trace width (mm)</option><option value="h">h — substrate height (mm)</option></select></div>
        <button type="button" id="stCalcSolve" style="width:100%">Solve W/h for Z₀</button>
        <div class="out" id="stCalcSolveOut"></div>
        <div class="st-mini-note" id="stCalcSolveHint">Bracketed bisection on the microstrip model: W uses the layer's εr and h, h uses the layer's εr and the W field. Shows the bracket, iterations and final εeff/λg.</div>
        </div>
        <div class="st-calc-group" data-calc-group="field" role="group" aria-label="Field view" hidden>
        <div class="st-row" style="margin-top:8px"><label for="stCalcFieldType">Field view</label><select id="stCalcFieldType"><option value="microstrip">Microstrip</option><option value="cpwg">CPWG</option><option value="covered-microstrip">Covered microstrip</option><option value="stripline">Stripline</option></select></div>
        <div class="st-row"><label for="stCalcFieldGap">CPWG gap / gnd (mm)</label><input id="stCalcFieldGap" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" value="0.2" style="width:42px" title="Gap between signal and coplanar ground (CPWG)"> <input id="stCalcFieldGw" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" value="1.2" style="width:42px" title="Coplanar ground strip width (CPWG)"></div>
        <button type="button" id="stCalcField" style="width:100%">Show field view</button>
        <div class="out st-field-out" id="stCalcFieldOut"></div>
        <div class="st-mini-note" id="stCalcFieldHint">2D cross-section solved from W, f₀ and the selected layer: log-scaled |E| shading, E arrows and surface-current arrows (signal +z, ground −z). Gap / ground width apply to CPWG; covered microstrip uses the layer mask (or the cover fields above) and stripline needs an inner layer between two ground planes.</div>
        </div>
      </div>
      <div class="st-rail-card" id="stCalcHistCard">
        <div class="st-hist-head">
          <h4>RF history <span class="st-hist-count" id="stCalcHistCount">0</span></h4>
          <button type="button" id="stCalcHistClear" class="st-hist-clear" disabled>Clear</button>
        </div>
        <div class="st-mini-note st-hist-empty" id="stCalcHistEmpty">Results you calculate appear here for one-click recall. This list lasts for the browser session.</div>
        <ol class="st-hist-list" id="stCalcHistList" aria-label="Recent RF calculator results"></ol>
      </div>
      <div class="st-rail-card"><h4>Actions</h4>
        <div class="st-btnrow"><button type="button" id="stBatchBtn" title="Check every RF net (single-ended and differential pairs) against its own target; results open beside the board">Check RF nets</button></div>
        <p class="st-mini-note">All calculations run locally in this browser. The 3D solver uses the bundled NobuRF engine.</p>
      </div>
    </aside>
  </div>
</dialog>`;
}

// ---------- open / close ----------
function stOpen(pref) {
  if (!D) { updateSimRibbonNote(); return; }
  const dlg = stEl('simStudio');
  if (!dlg) return;
  stOpening = true;
  try { stOpenDialog(pref, dlg); }
  finally { stOpening = false; }
}
function stOpenDialog(pref, dlg) {
  // target list lives in app-sim.js (hidden #simState inputs)
  const targetPref = pref || (typeof simTargetSpec === 'function' ? (simTargetSpec() || {}) : {});
  try { simBuildTargets(Object.assign({ clearRegion: false }, targetPref)); } catch (e) { /* keep going */ }
  try { if (typeof simRefreshPorts === 'function') simRefreshPorts(false); } catch (e) { /* no ports */ }
  stLast = null;
  // Open on the net the caller or the board selection names, else the first
  // RF net; with neither the Studio opens with no target (nothing auto-picked).
  const named = !!(targetPref && (targetPref.net || targetPref.item || targetPref.region));
  let pick = named ? +(stEl('simTarget') ? stEl('simTarget').value : -1) : -1;
  if (!named && typeof rfnList === 'function') {
    const rf = rfnList();
    pick = simTargets.findIndex(t => t.type === 'net' && !t.pour && RfNets.find(rf, t.net));
  }
  stFillTargets(pick);
  stSyncFromSettings();
  if (typeof rfnApplyTarget === 'function') rfnApplyTarget();
  if (typeof rfnRender === 'function') { rfnRender(); rfnMsg(''); }
  stFillFabs();
  stSyncPortsFromState(true);
  stSync3dFromOld();
  stDetectLine();
  stRenderStackMini();
  stUpdateCalc();
  stCalcShowGroup(stSettings.calcGroup || 'impedance', false);
  stRenderCalcHist();
  stRenderNotices();
  stSheet(false);
  if (!dlg.open) {
    stOpener = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
    if (typeof stDockShow === 'function') { stDockShow(dlg); stDockWatch(dlg); } else dlg.showModal();
  }
  stSelectTab(stSettings.tab || 'overview', true);
  stFieldCompute(true);
  const tp = stCurrentTarget();
  if (tp && tp.type === 'net' && tp.pour) stRenderOverviewPlaceholder(stPourNote(tp));
  else if (!tp) stRenderOverviewPlaceholder(null, true);
  // auto-run a 2D analysis for trace/net targets so the studio opens with data
  const t = tp;
  if (t && t.type !== 'region' && !t.pour && !stLast) setTimeout(() => stRun2D(), 120);
}
function stClose() {
  const dlg = stEl('simStudio');
  if (stAnim) { cancelAnimationFrame(stAnim); stAnim = null; }
  if (stRadAnim) { try { stRadAnim(); } catch (e) { /* ignore */ } stRadAnim = null; }
  if (stWgAnim) { stWgAnim(); stWgAnim = null; }
  stReturn3dPanel();
  stRunQueue.clear();
  if (stSimPending) stSimCancel();
  stSheet(false);
  if (dlg && dlg.open) dlg.close();
  if (typeof stDockHide === 'function') stDockHide();
  stRestoreOpener();
}

// keyboard users land back on the control that opened the studio; the browser
// moves focus to <body> when a modal dialog closes, so restore it after that
function stRestoreOpener() {
  const o = stOpener; stOpener = null;
  if (o && o.isConnected && typeof o.focus === 'function') { try { o.focus(); } catch (e) { /* ignore */ } }
}

// ---------- setup sheet (phones) ----------
// Below 860 px the setup panel leaves the layout and becomes a slide-up sheet
// behind the "Setup" button in the top bar.
function stSheet(on) {
  const dlg = stEl('simStudio');
  if (!dlg) return;
  const was = dlg.classList.contains('setupOpen');
  dlg.classList.toggle('setupOpen', !!on);
  const btn = stEl('stSetupToggle');
  if (btn) btn.setAttribute('aria-expanded', on ? 'true' : 'false');
  if (was && !on && btn && btn.offsetParent) btn.focus();
}

// ---------- target / stackup helpers ----------
function stCurrentTarget() {
  const sel = stEl('stTarget');
  return sel && simTargets[+sel.value] ? simTargets[+sel.value] : null;
}
function stActiveModel() {
  if (stSettings.isolate && stCutout && stCutout.model) return stCutout.model;
  return D;
}
// Target list: "no target" first, then the RF nets, then every other target.
// `pick` is an index into simTargets (-1: no target).
function stFillTargets(pick) {
  const sel = stEl('stTarget');
  if (!sel) return;
  const rf = typeof rfnList === 'function' ? rfnList() : [];
  const isRf = t => t.type === 'net' && !!RfNets.find(rf, t.net);
  const opt = i => `<option value="${i}">${stEsc(simTargets[i].label)}</option>`;
  const all = simTargets.map((_, i) => i);
  const rfIdx = all.filter(i => isRf(simTargets[i])), rest = all.filter(i => !isRf(simTargets[i]));
  let h = `<option value="-1">${simTargets.length ? 'No target — choose a net' : 'No routed traces'}</option>`;
  h += rfIdx.length
    ? `<optgroup label="RF nets">${rfIdx.map(opt).join('')}</optgroup><optgroup label="Other targets">${rest.map(opt).join('')}</optgroup>`
    : rest.map(opt).join('');
  sel.innerHTML = h;
  sel.value = Number.isInteger(pick) && simTargets[pick] ? String(pick) : '-1';
  // keep the hidden #simTarget (read by the 3D solver) on the same target
  const old = stEl('simTarget');
  if (old) {
    if (![...old.options].some(o => o.value === '-1')) old.insertAdjacentHTML('afterbegin', '<option value="-1">No target</option>');
    old.value = sel.value;
  }
  stUpdateTargetCard();
}
// Rebuild the list after the RF nets changed, keeping the current target.
function stRefillTargets() {
  const sel = stEl('stTarget');
  stFillTargets(sel ? +sel.value : -1);
  if (typeof rfnRender === 'function') rfnRender();
}
function stUpdateTargetCard() {
  const t = stCurrentTarget();
  const name = stEl('stTargetName'), info = stEl('stTargetInfo'), badge = stEl('stTargetBadge');
  if (!t) {
    if (name) name.textContent = 'No target';
    if (info) info.textContent = D ? 'Choose an RF net above, or a net in the Target list.' : 'Open a design and select a trace or net.';
    if (badge) badge.textContent = 'none';
    const warn = stEl('stTargetWarn'); if (warn) warn.hidden = true;
    const run = stEl('stRun'); if (run && !stBusy) { run.disabled = true; run.title = 'Choose a target first'; }
    return;
  }
  const pour = !!(t.type === 'net' && t.pour);
  if (badge) badge.textContent = t.type === 'region' ? 'RF area' : pour ? 'pour' : t.type === 'net' ? 'net' : 'trace';
  if (name) name.textContent = t.label;
  if (info) {
    if (t.type === 'region') info.textContent = `Box ${stF(Math.min(t.region.x0, t.region.x1))}–${stF(Math.max(t.region.x0, t.region.x1))} × ${stF(Math.min(t.region.y0, t.region.y1))}–${stF(Math.max(t.region.y0, t.region.y1))} mm`;
    else if (pour) info.textContent = 'Plane-like copper — not a routed trace.';
    else {
      const old = stEl('simTargetInfo');
      info.textContent = old ? old.textContent : '';
    }
  }
  const warn = stEl('stTargetWarn');
  if (warn) {
    warn.hidden = !pour;
    warn.textContent = pour ? stPourNote(t) : '';
  }
  const run = stEl('stRun');
  if (run && !stBusy) {
    run.disabled = pour;
    run.title = pour
      ? 'A copper pour is not a single transmission line; pick a signal net or use 3D full-wave.'
      : 'Run the 2D transmission-line analysis';
  }
}
function stPourNote(t) {
  return `${t.net} is a copper pour (${t.pieces} hatch segments, ${stF(t.lenMm / 1000, 1)} m of strokes). A single-line 2D model does not apply — pick a signal net, or model an area with the 3D full-wave solver.`;
}
function stFillFabs(selectedFab) {
  const sel = stEl('stFab');
  if (!sel) return;
  sel.innerHTML = Object.entries(Board3DStackup.FABS).map(([k, v]) => `<option value="${stEsc(k)}">${stEsc(v.name)}</option>`).join('');
  const fab = Board3DStackup.FABS[selectedFab] ? selectedFab : (Board3DStackup.FABS[simSettings.fab] ? simSettings.fab : 'generic');
  sel.value = fab;
  stFillStacks(fab, null);
}
function stFillStacks(fab, selectedId) {
  const sel = stEl('stStack');
  if (!sel) return;
  const n = simCopperCount(), all = simStackList(fab);
  const prefId = selectedId || (simSettings.stackPref || {})[fab + ':' + n];
  const rfSingle = fab === 'rf' && n === 1;
  const def = all.find(s => s.id === prefId) || (rfSingle ? all[0] : Board3DStackup.pick(fab, n));
  sel.innerHTML = '';
  const group = (label, list) => {
    if (!list.length) return;
    const g = document.createElement('optgroup'); g.label = label;
    for (const s of list) {
      const o = document.createElement('option'); o.value = s.id;
      o.textContent = s.name + (/^custom-/.test(String(s.id)) ? ' · custom' : s.verified ? '' : ' · nominal');
      g.appendChild(o);
    }
    sel.appendChild(g);
  };
  const custom = all.filter(s => /^custom-/.test(String(s.id)));
  group('Custom', custom);
  if (!all.some(s => s.id === def.id)) group('For this board', [def]);
  if (rfSingle) group('RF laminate + bottom ground', all.filter(s => s.copper >= 2 && !/^custom-/.test(String(s.id))));
  else group(`For this board (${n} copper layer${n === 1 ? '' : 's'})`, all.filter(s => s.copper === n && !/^custom-/.test(String(s.id))));
  group('Other layer counts', all.filter(s => s.copper !== n && !/^custom-/.test(String(s.id))));
  sel.value = def.id;
  stUpdateStackInfo();
}
function stSelectedStack() {
  const fab = stEl('stFab') ? stEl('stFab').value : simSettings.fab;
  const id = stEl('stStack') ? stEl('stStack').value : '';
  return simStackList(fab).find(s => s.id === id) || Board3DStackup.pick(fab, simCopperCount());
}
function stUpdateStackInfo() {
  const s = stSelectedStack(), n = simCopperCount();
  const info = stEl('stStackInfo'), tot = stEl('stStackTotal'), badge = stEl('stStackBadge');
  if (!info) return;
  const mismatch = s.copper !== n;
  const total = Board3DStackup.total(s);
  info.className = 'st-note' + (mismatch ? ' warn' : '');
  info.textContent = (s.note || '') + (mismatch
    ? (n === 1 && s.copper >= 2 ? ' This Gerber has one copper layer: the build adds bottom ground for the 3D model.' : ` This build has ${s.copper} copper layers; the design has ${n}.`)
    : '');
  if (tot) tot.textContent = `${total.toFixed(2)} mm` + (s.mask ? ' + mask' : '') + ' · ' + s.layers.filter(l => l.kind === 'copper').length + ' Cu';
  if (badge) badge.textContent = s.verified ? 'published' : /^custom-/.test(String(s.id)) ? 'custom' : 'nominal';
  if (stEl('stStackMiniNote')) stEl('stStackMiniNote').textContent = s.name;
  stRenderStackMini();
  stUpdateCalcLayers();
}
function stSyncFromSettings() {
  const set = (id, v) => { const el = stEl(id); if (el) el.value = v; };
  const chk = (id, v) => { const el = stEl(id); if (el) el.checked = !!v; };
  set('stPortZ', simSettings.portZ); set('stTargetZ', simSettings.targetZ); set('stTol', simSettings.tolPct);
  set('stFmin', simSettings.fminMHz); set('stFmax', simSettings.fmaxGHz); set('stPoints', simSettings.points);
  set('stRough', simSettings.roughUm); chk('stCouple', simSettings.couplePair); set('stGap', simSettings.coupleGapMm);
  set('stDeembed', simSettings.deembedMm);
  set('stCutMargin', stSettings.cutMarginMm); chk('stIsolate', stSettings.isolate);
  set('stTemp', stSettings.tempC); chk('stSweepLog', stSettings.sweepLog !== false); chk('stDispersion', stSettings.dispersion !== false);
  chk('stLineAuto', stSettings.lineAuto !== false);
  set('stFieldQty', stSettings.fieldQty || 'E');
  chk('stFieldEqui', stSettings.fieldEqui !== false); chk('stFieldVec', stSettings.fieldVec !== false); chk('stFieldMask', stSettings.fieldMask !== false);
  const cutClear = stEl('stCutClear'); if (cutClear) cutClear.disabled = !stCutout;
  const cutInfo = stEl('stCutInfo');
  if (cutInfo && !stCutout) cutInfo.textContent = 'Cut out the board around the selected trace, keeping every layer and drill inside the margin — used by the 2D solver and the 3D full-wave model.';
  if (cutInfo && stCutout) stUpdateCutInfo();
}

// ---------- ports sync ----------
function stSyncPortsFromState(force) {
  if (typeof simPorts === 'undefined') return;
  const fields = [['1', 'stP1'], ['2', 'stP2']];
  for (const [n, pre] of fields) {
    const p = simPorts && simPorts['p' + n];
    const mode = stEl(pre + 'Mode');
    if (mode) mode.textContent = p ? (p.auto ? 'auto' : 'manual') : '–';
    const setV = (id, v) => { const el = stEl(id); if (el && document.activeElement !== el) el.value = v; };
    setV(pre + 'X', p ? (+p.x).toFixed(3) : '');
    setV(pre + 'Y', p ? (+p.y).toFixed(3) : '');
    setV(pre + 'Z', p ? p.z : '');
    stFillPortSelect(stEl(pre + 'Layer'), p ? p.layer : '');
    stFillPortSelect(stEl(pre + 'Ref'), p ? p.ref : '');
  }
  const on = stEl('stP2On'); if (on) on.checked = !simPorts || simPorts.p2.enabled !== false;
  const note = stEl('stPortsNote');
  if (note && simPorts) note.textContent = `P1 → ref ${simLayerName(simPorts.p1.ref)} (${simPorts.p1.auto ? 'auto' : 'manual'}) · P2 ${simPorts.p2.enabled === false ? 'off' : '→ ref ' + simLayerName(simPorts.p2.ref)}. Used by the 3D full-wave solve; the 2D model uses the routed path.`;
}
function stFillPortSelect(sel, value) {
  if (!sel) return;
  const nums = simDesignCopperNums();
  sel.innerHTML = nums.map(n => `<option value="${n}">${stEsc(simLayerName(n))}</option>`).join('');
  if (nums.includes(+value)) sel.value = String(value);
}
function stReadPortInputs(which) {
  if (typeof simPorts === 'undefined' || !simPorts) return;
  const n = String(which);
  const p = simPorts['p' + n]; if (!p) return;
  const num = id => { const el = stEl(id); return el ? +el.value : NaN; };
  p.x = num('stP' + n + 'X'); p.y = num('stP' + n + 'Y'); p.z = num('stP' + n + 'Z');
  p.layer = num('stP' + n + 'Layer'); p.ref = num('stP' + n + 'Ref'); p.auto = false;
  if (n === '2') p.enabled = stEl('stP2On') ? stEl('stP2On').checked : true;
  if (simSettings.ports) simSettings.ports[simPorts.key] = { p1: simPorts.p1, p2: simPorts.p2 };
  simSaveSettings();
  stSyncPortsFromState();
  if (typeof sim3dRefreshNote === 'function') sim3dRefreshNote();
}

// ---------- 3D setup mirror ----------
function stSync3dFromOld() {
  const s3d = simSettings.s3d || {};
  const set = (id, v) => { const el = stEl(id); if (el) el.value = v; };
  const chk = (id, v) => { const el = stEl(id); if (el) el.checked = !!v; };
  set('st3dSolver', s3d.solver || 'auto'); set('st3dCell', s3d.cellMm ?? 0.2); set('st3dAirXy', s3d.airXy ?? 6);
  set('st3dAirBelow', s3d.airBelow ?? 12); set('st3dAirAbove', s3d.airAbove ?? 20); set('st3dAccuracy', s3d.accuracy || 'off');
  set('st3dExcite', s3d.excite === 'p1' ? 'p1' : 'all');
  set('st3dDecay', s3d.energyDecayDb ?? 40); set('st3dMaxSteps', s3d.maxSteps ?? 20000);
  chk('st3dCuts', s3d.cuts); chk('st3dFarField', s3d.farField); set('st3dFarFieldFreq', s3d.farFieldGHz ?? '');
  const note = stEl('st3dMeshNote');
  if (note && stEl('sim3dMeshNote')) note.textContent = stEl('sim3dMeshNote').textContent;
  stUpdateMeshHint();
}
function stPush3dToOld() {
  const map = { st3dSolver: 'sim3dSolver', st3dCell: 'sim3dCell', st3dAirXy: 'sim3dAirXy', st3dAirBelow: 'sim3dAirBelow', st3dAirAbove: 'sim3dAirAbove', st3dAccuracy: 'sim3dAccuracy', st3dExcite: 'sim3dExcite', st3dDecay: 'sim3dDecay', st3dMaxSteps: 'sim3dMaxSteps', st3dCuts: 'sim3dCuts', st3dFarField: 'sim3dFarField', st3dFarFieldFreq: 'sim3dFarFieldFreq' };
  for (const [a, b] of Object.entries(map)) {
    const src = stEl(a), dst = stEl(b);
    if (!src || !dst) continue;
    if (src.type === 'checkbox') dst.checked = src.checked; else dst.value = src.value;
    dst.dispatchEvent(new Event('change'));
  }
  stUpdateMeshHint();
}
function stUpdateMeshHint() {
  const el = stEl('st3dMeshNote');
  if (!el) return;
  if (stEl('sim3dMeshNote') && stEl('sim3dMeshNote').textContent) { el.textContent = stEl('sim3dMeshNote').textContent; return; }
  el.textContent = `Mesh ${stEl('st3dCell') ? stEl('st3dCell').value : '–'} mm · air ${stEl('st3dAirXy') ? stEl('st3dAirXy').value : '–'} cells XY, ${stEl('st3dAirBelow') ? stEl('st3dAirBelow').value : '–'} below, ${stEl('st3dAirAbove') ? stEl('st3dAirAbove').value : '–'} above. Far field needs ≥ 4 air cells on every side.`;
}
function stMove3dPanel() {
  const host = stEl('st3dHost'), panel = stEl('sim3dPanel');
  if (host && panel && panel.parentElement !== host) { host.appendChild(panel); st3dMoved = true; }
  if (panel) panel.hidden = false;
  if (typeof sim3dSyncSettings === 'function') sim3dSyncSettings();
  if (typeof sim3dOnShow === 'function') sim3dOnShow();
}
function stReturn3dPanel() {
  if (!st3dMoved) return;
  const panel = stEl('sim3dPanel'), park = stEl('simState');
  if (panel && park) { park.appendChild(panel); panel.hidden = true; }
  st3dMoved = false;
}

// ---------- tabs ----------
// Tabs are roving-tabindex buttons; give each one a matching tabpanel so screen
// readers announce "tab 3 of 9, S-parameters" and know which panel it controls.
function stWireTabSemantics() {
  const dlg = stEl('simStudio');
  if (!dlg) return;
  for (const b of dlg.querySelectorAll('.st-tab')) {
    const name = b.dataset.stTab;
    const sec = dlg.querySelector('.st-sec[data-st-sec="' + name + '"]');
    if (!sec) continue;
    if (!b.id) b.id = 'stTab-' + name;
    if (!sec.id) sec.id = 'stSec-' + name;
    b.setAttribute('aria-controls', sec.id);
    sec.setAttribute('role', 'tabpanel');
    sec.setAttribute('aria-labelledby', b.id);
  }
}
function stSelectTab(name, force) {
  if (!force && stSettings.tab === name) { /* still re-render */ }
  stSettings.tab = name; stSave();
  for (const b of document.querySelectorAll('#simStudio .st-tab')) {
    const on = b.dataset.stTab === name;
    b.setAttribute('aria-selected', on); b.tabIndex = on ? 0 : -1;
  }
  for (const sec of document.querySelectorAll('#simStudio .st-sec')) sec.classList.toggle('on', sec.dataset.stSec === name);
  if (name === 'fields') { if (!stFieldSol) stFieldCompute(true); else stDrawField(); }
  if (name === 'sparams') stRenderSParams();
  if (name === 'reflection') stRenderReflection();
  if (name === 'loss') stRenderLoss();
  if (name === 'waveguide') stRenderWaveguide();
  if (name === 'radiation') stRenderRadiation();
  if (name === 'tables') stRenderTables();
  if (name === 'runs') stRenderRuns();
  if (name === 'fullwave') stMove3dPanel();
}

// ---------- transmission-line detection ----------
const ST_FALLBACK_TYPES = [
  { id: 'microstrip', name: 'Microstrip', family: 'microstrip', description: 'Outer-layer trace over one reference plane; fields half in air, half in substrate.' },
  { id: 'coated-microstrip', name: 'Coated microstrip', family: 'microstrip', description: 'Microstrip covered by solder mask or coating.' },
  { id: 'stripline', name: 'Stripline', family: 'stripline', description: 'Inner-layer trace between two reference planes.' },
  { id: 'asymmetric-stripline', name: 'Asymmetric stripline', family: 'stripline', description: 'Offset inner trace with different heights above and below.' },
  { id: 'cpwg', name: 'Grounded coplanar waveguide', family: 'coplanar', description: 'Centre strip flanked by same-layer ground with a lower ground plane.' },
  { id: 'cpw', name: 'Coplanar waveguide', family: 'coplanar', description: 'Centre strip flanked by same-layer ground.' },
  { id: 'edge-coupled-microstrip', name: 'Edge-coupled microstrip pair', family: 'coupled', description: 'Two microstrips at a controlled gap (differential pair or coupler).' },
];
function stTypeList() {
  if (typeof TraceSimTypes !== 'undefined' && TraceSimTypes.list) {
    try { const l = TraceSimTypes.list(); if (Array.isArray(l) && l.length) return l; } catch (e) { /* fallback */ }
  }
  return ST_FALLBACK_TYPES;
}
function stTypeById(id) {
  const l = stTypeList();
  if (typeof TraceSimTypes !== 'undefined' && TraceSimTypes.byId) { try { const t = TraceSimTypes.byId(id); if (t) return t; } catch (e) { /* fallback */ } }
  return l.find(t => t.id === id) || null;
}
function stFillLineTypes() {
  const sel = stEl('stLineType');
  if (!sel) return;
  const list = stTypeList();
  const fam = (t) => t.family || 'other';
  const groups = new Map();
  for (const t of list) {
    const k = fam(t);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(t);
  }
  sel.innerHTML = [...groups.entries()].map(([k, arr]) => `<optgroup label="${stEsc(k[0].toUpperCase() + k.slice(1))}">${arr.map(t => `<option value="${stEsc(t.id)}">${stEsc(t.name)}</option>`).join('')}</optgroup>`).join('');
}
function stEffectiveLineType() {
  const info = stDetectInfo;
  if (stSettings.lineAuto !== false && info && info.primary) return info.primary.type;
  if (!stSettings.lineAuto && stSettings.lineType) return stSettings.lineType;
  if (info && info.primary) return info.primary.type;
  return 'microstrip';
}
function stResolvedLine() {
  const eff = stEffectiveLineType();
  const auto = stSettings.lineAuto !== false;
  let type = eff;
  const params = stLineParams();
  if (auto) {
    const info = stDetectInfo && stDetectInfo.primary;
    const solvable = typeof TraceSimTypes !== 'undefined' && TraceSimTypes.solvable ? TraceSimTypes.solvable(type) : ['microstrip', 'coated-microstrip', 'stripline', 'cpwg'].includes(type);
    if (!solvable) type = 'microstrip';
    if (type === 'cpwg' || type === 'conductor-backed-cpw' || type === 'cpw') {
      const reasons = (info && info.reasons) || [];
      const m = reasons.map(r => /same-layer ground ([0-9.]+) mm/.exec(r)).find(Boolean);
      if (!(params.gap > 0)) params.gap = m ? Math.max(0.05, +m[1]) : 0.2;
    }
  }
  return { type, params, auto };
}
function stDetectLine() {
  const name = stEl('stLineName'), conf = stEl('stLineConf'), desc = stEl('stLineDesc'), reasons = stEl('stLineReasons');
  const typeSel = stEl('stLineType'), auto = stEl('stLineAuto');
  const t = stCurrentTarget(), stack = stSelectedStack();
  stDetectInfo = null;
  if (!stEl('stLineType').options.length) stFillLineTypes();
  if (!t) {
    if (name) name.textContent = 'No target';
    if (conf) conf.textContent = '';
    if (desc) desc.textContent = '';
    if (reasons) reasons.innerHTML = '';
    return;
  }
  if (t.type === 'region') {
    if (name) name.textContent = 'RF structure (area)';
    if (conf) conf.textContent = '';
    if (desc) desc.textContent = 'An RF area is a multi-conductor structure (filter, antenna, coupled resonators). Use the 3D full-wave solver; the 2D line model applies to routed traces only.';
    if (reasons) reasons.innerHTML = '';
    if (typeSel) typeSel.disabled = true;
    stModel = null;
    return;
  }
  if (t.type === 'net' && t.pour) {
    if (name) name.textContent = 'Copper pour';
    if (conf) conf.textContent = '';
    if (desc) desc.textContent = 'A copper pour is a plane, not a single conductor over a reference. Use the 3D full-wave solver on an RF area.';
    if (reasons) reasons.innerHTML = '';
    if (typeSel) typeSel.disabled = true;
    stModel = null;
    return;
  }
  const model = stActiveModel();
  let path = null;
  try {
    path = TraceSim.collectPath(model, t.type === 'net' ? { net: t.net } : { item: t.item, onlyItem: true });
  } catch (e) { /* path may fail */ }
  if (typeof TraceSimTypes !== 'undefined' && TraceSimTypes.detect) {
    try { stDetectInfo = TraceSimTypes.detect({ model, stackup: stack, target: t, path }); } catch (e) { stDetectInfo = null; }
  }
  const primary = stDetectInfo && stDetectInfo.primary ? stDetectInfo.primary : null;
  const eff = stEffectiveLineType();
  const ty = stTypeById(eff);
  stModel = { type: eff, def: ty, primary };
  if (typeSel) { typeSel.disabled = stSettings.lineAuto !== false; typeSel.value = eff; }
  if (name) name.textContent = ty ? ty.name : eff;
  if (conf) conf.textContent = primary ? Math.round((+primary.confidence || 0) * 100) + '% match' : '';
  if (desc) desc.textContent = ty ? (ty.description || ty.short || '') : '';
  if (reasons) {
    const list = primary && Array.isArray(primary.reasons) ? primary.reasons : [];
    reasons.innerHTML = list.slice(0, 6).map(r => `<li>${stEsc(r)}</li>`).join('');
  }
  const others = stDetectInfo && Array.isArray(stDetectInfo.candidates) ? stDetectInfo.candidates.filter(c => c.type !== eff).slice(0, 3) : [];
  const note = stEl('stLineNote');
  if (note) note.textContent = others.length
    ? 'Other candidates: ' + others.map(c => (stTypeById(c.type) ? stTypeById(c.type).name : c.type) + ' (' + Math.round((+c.confidence || 0) * 100) + '%)').join(', ') + '. Switch off auto-detect to force a type.'
    : (t.type === 'region' ? '' : 'Auto-detected from the layer stack, reference planes and neighbouring copper. Switch off auto-detect to force a type.');
  stRenderLineParams(ty);
}
function stRenderLineParams(ty) {
  const box = stEl('stLineParams');
  if (!box) return;
  let spec = null, model = stActiveModel(), t = stCurrentTarget();
  try {
    const stack = stSelectedStack();
    const p = TraceSim.collectPath(model, t.type === 'net' ? { net: t.net } : { item: t.item, onlyItem: true });
    const seg = p.segments[0];
    if (seg) {
      spec = TraceSim.layerSpec(stack, seg.layer, simCopperCount(), seg.widthMm);
      if (stSettings.lineAuto === false && stSettings.lineType) spec = TraceSim.applyLineOverride(spec, { lineType: stSettings.lineType });
    }
  } catch (e) { /* no spec */ }
  if (!spec) { box.innerHTML = '<p class="st-note">No cross-section available for this target.</p>'; return; }
  const lp = stSettings.lineParams || {};
  const val = (k, d) => lp[k] != null ? lp[k] : d;
  const row = (k, label, v, step, unit) => `<label>${stEsc(label)}${unit ? ' (' + unit + ')' : ''}<input type="number" data-st-lp="${k}" step="${step}" value="${stF(v, 3)}"></label>`;
  box.innerHTML = `<div class="st-param-grid" style="margin-top:8px">
    ${row('w', 'Width', val('w', spec.w), '0.001', 'mm')}
    ${row('h', spec.type === 'stripline' ? 'h above' : 'Height h', val('h', spec.type === 'stripline' ? spec.hAbove : spec.h), '0.001', 'mm')}
    ${row('er', 'Dk (εr)', val('er', spec.er), '0.01', '')}
    ${row('gap', 'Gap s', val('gap', spec.gap != null ? spec.gap : 0.2), '0.01', 'mm')}
  </div>`;
}
function stLineParams() {
  const lp = Object.assign({}, stSettings.lineParams || {});
  const box = stEl('stLineParams');
  if (box) for (const inp of box.querySelectorAll('[data-st-lp]')) {
    const v = +inp.value;
    if (Number.isFinite(v)) lp[inp.dataset.stLp] = v;
  }
  return lp;
}

// ---------- field cross-section ----------
function stSectionSpec() {
  const t = stCurrentTarget();
  if (!t || t.type === 'region' || (t.type === 'net' && t.pour)) return null;
  const model = stActiveModel();
  let path;
  try { path = TraceSim.collectPath(model, t.type === 'net' ? { net: t.net } : { item: t.item, onlyItem: true }); } catch (e) { return null; }
  const seg = path.segments && path.segments[0];
  if (!seg) return null;
  try {
    let spec = TraceSim.layerSpec(stSelectedStack(), seg.layer, simCopperCount(), seg.widthMm);
    const rl = stResolvedLine();
    if (rl.auto || rl.type) spec = TraceSim.applyLineOverride(spec, { lineType: rl.type, lineParams: rl.params });
    const lp = stLineParams();
    if (lp.w > 0) spec.w = lp.w;
    if (lp.h > 0) { if (spec.type === 'stripline') { spec.hAbove = lp.h; spec.hBelow = lp.h; } else spec.h = lp.h; }
    if (lp.er > 1) { spec.er = lp.er; if (spec.type === 'stripline') { spec.erAbove = lp.er; spec.erBelow = lp.er; } }
    if (lp.gap > 0) spec.gap = lp.gap;
    return { spec, path, seg };
  } catch (e) { return null; }
}
function stFieldCompute(force) {
  const cv = stEl('stFieldCanvas'), info = stEl('stFieldInfo');
  const sec = stSectionSpec();
  stGeom = null; stFieldSol = null;
  if (!sec) {
    if (info) info.textContent = 'The field view needs a routed trace target.';
    stChartA11y(cv, 'Field map unavailable: no routed trace target is selected.');
    if (cv) { const g = cv.getContext('2d'); const W = cv.clientWidth || 640, H = cv.clientHeight || 400; cv.width = W; cv.height = H; g.fillStyle = '#0c1017'; g.fillRect(0, 0, W, H); g.fillStyle = '#8c98ab'; g.font = '13px Segoe UI, Arial'; g.textAlign = 'center'; g.fillText('Select a trace or net for cross-section fields.', W / 2, H / 2); }
    return;
  }
  if (typeof SimVizFields === 'undefined' || !SimVizFields.buildSection) {
    if (info) info.textContent = 'Field visualisation module not loaded.';
    return;
  }
  try {
    const spec = sec.spec;
    const type = spec.type === 'stripline' ? (spec.hAbove && spec.hBelow && Math.abs(spec.hAbove - spec.hBelow) > 1e-6 ? 'asymmetric-stripline' : 'stripline')
      : spec.type === 'cpwg' ? 'cpwg' : 'microstrip';
    const params = type === 'stripline' || type === 'asymmetric-stripline'
      ? { w: spec.w, t: spec.t, hAbove: spec.hAbove, hBelow: spec.hBelow, erAbove: spec.erAbove, erBelow: spec.erBelow, er: spec.er, tand: spec.tand }
      : type === 'cpwg'
        ? { w: spec.w, gap: spec.gap ?? 0.2, h: spec.h, t: spec.t, er: spec.er, tand: spec.tand, mask: stSettings.fieldMask !== false ? spec.mask : null }
        : { w: spec.w, h: spec.h, t: spec.t, er: spec.er, tand: spec.tand, mask: stSettings.fieldMask !== false ? spec.mask : null };
    stGeom = SimVizFields.buildSection(type, params, { stackup: stSelectedStack(), label: 'L' + sec.seg.layer });
    stFieldSol = SimVizFields.solveSection(stGeom, { quality: 0.85 });
    if (info) info.textContent = `${type} · w ${stF(spec.w, 3)} mm · h ${stF(spec.h ?? spec.hAbove, 3)} mm · εr ${stF(spec.er, 2)} · Z₀ ${stF(stFieldSol.z0, 1)} Ω`;
    const qty = stEl('stFieldQty') ? stEl('stFieldQty').value : 'E';
    stChartA11y(cv, `${type} cross-section field map of ${stFieldQtyName(qty)} around a ${stF(spec.w, 3)} mm wide conductor, dielectric height ${stF(spec.h ?? spec.hAbove, 3)} mm, εr ${stF(spec.er, 2)}, Z0 ${stF(stFieldSol.z0, 1)} ohm.`);
    stDrawField();
    stDrawMini();
    stRenderFieldParams(spec, stFieldSol);
  } catch (e) {
    if (info) info.textContent = 'Field solve failed: ' + (e.message || e);
    stChartA11y(cv, 'Field map unavailable: the cross-section solve failed.');
  }
}
function stDrawField() {
  const cv = stEl('stFieldCanvas');
  if (!cv || !stGeom || !stFieldSol || typeof SimVizFields === 'undefined') return;
  try {
    SimVizFields.drawSection(cv, stGeom, stFieldSol, {
      quantity: stEl('stFieldQty') ? stEl('stFieldQty').value : 'E',
      equipotentials: stEl('stFieldEqui') ? stEl('stFieldEqui').checked : true,
      vectors: stEl('stFieldVec') ? stEl('stFieldVec').checked : true,
      showMask: stEl('stFieldMask') ? stEl('stFieldMask').checked : true,
      phase: 0,
    });
  } catch (e) { /* canvas fallback */ }
}
function stDrawMini() {
  const cv = stEl('stOvMini');
  if (!cv || !stGeom || !stFieldSol || typeof SimVizFields === 'undefined') return;
  try {
    SimVizFields.drawSection(cv, stGeom, stFieldSol, { quantity: 'E', equipotentials: true, vectors: false, showMask: true, compact: true });
  } catch (e) { /* ignore */ }
}
function stRenderFieldParams(spec, sol) {
  const box = stEl('stFieldParams'), note = stEl('stFieldNote');
  if (!box) return;
  const kv = (k, v, wrap) => `<div class="st-kv${wrap ? ' st-kv-wrap' : ''}"><span>${stEsc(k)}</span><span>${stEsc(v)}</span></div>`;
  box.innerHTML = kv('Type', stTypeById(stEffectiveLineType()) ? stTypeById(stEffectiveLineType()).name : spec.type, true) +
    kv('Width w', stF(spec.w, 3) + ' mm') +
    kv('Height h', stF(spec.h ?? spec.hAbove, 3) + ' mm') +
    kv('Copper t', stF(spec.t, 3) + ' mm') +
    kv('Dk (εr)', stF(spec.er, 3)) +
    kv('Df (tanδ)', stF(spec.tand, 4)) +
    kv('Gap s', spec.type === 'cpwg' ? stF(spec.gap, 3) + ' mm' : '–') +
    kv('Z₀ (2D solve)', stF(sol && sol.z0, 2) + ' Ω') +
    kv('εeff', stF(sol && sol.epsEff, 3)) +
    kv('Delay', stF(sol && sol.delayPsMm, 3) + ' ps/mm') +
    kv('Mask', spec.mask ? 'Dk ' + stF(spec.mask.er, 1) + ', ' + stF(spec.mask.t * 1000, 0) + ' µm' : 'none');
  if (note) note.textContent = 'The 2D field solve gives the quasi-TEM mode of this cross-section. Equipotentials are drawn at equal potential steps; vectors show the transverse E-field direction.';
}

// ---------- options + run ----------
function stReadOpts() {
  const num = (id, d) => { const el = stEl(id); const v = el ? +el.value : NaN; return Number.isFinite(v) ? v : d; };
  return {
    portZ: num('stPortZ', 50), targetZ: num('stTargetZ', 50), tolPct: num('stTol', 10),
    fminMHz: num('stFmin', 1), fmaxGHz: num('stFmax', 3), points: num('stPoints', 200),
    roughUm: num('stRough', 0), tempC: num('stTemp', 20), deembedMm: num('stDeembed', 0),
    couplePair: !!(stEl('stCouple') && stEl('stCouple').checked), coupleGapMm: num('stGap', 0.18),
    sweepLog: !!(stEl('stSweepLog') && stEl('stSweepLog').checked),
    dispersion: !!(stEl('stDispersion') && stEl('stDispersion').checked),
  };
}
function stSaveOpts(o) {
  Object.assign(simSettings, {
    portZ: o.portZ, targetZ: o.targetZ, tolPct: o.tolPct, fminMHz: o.fminMHz, fmaxGHz: o.fmaxGHz,
    points: o.points, roughUm: o.roughUm, couplePair: o.couplePair, coupleGapMm: o.coupleGapMm, deembedMm: o.deembedMm,
  });
  simSaveSettings();
  Object.assign(stSettings, { tempC: o.tempC, sweepLog: o.sweepLog, dispersion: o.dispersion });
  stSave();
}
function stStatus(state, text) {
  const el = stEl('stStatus'), t = stEl('stStatusText'), live = stEl('stStatusLive');
  if (el) el.className = 'st-status' + (state ? ' ' + state : '');
  if (t) t.textContent = text;
  // Announce milestones (Solving…, Solved, Failed) but not every elapsed-second
  // tick, which would flood a screen reader during a long sweep.
  if (live && text !== live.textContent && !/^Solving… \d+ s$/.test(text)) live.textContent = text;
}
// The 2D sweep takes tens of seconds on a dense board, so it runs in
// sim-worker.js (same TraceSim modules) and the page stays interactive. A
// missing or broken worker falls back to solving on the page as before.
let stSimWorker = null, stSimJob = 0, stSimPending = null;
function stSimWorkerUrl() {
  const tag = document.querySelector('script[src^="trace-sim.js"]');
  const q = tag ? String(tag.getAttribute('src')).split('?')[1] : '';
  return 'sim-worker.js' + (q ? '?' + q : '');
}
function stSimDropWorker(err) {
  const p = stSimPending;
  stSimPending = null;
  if (stSimWorker) { try { stSimWorker.terminate(); } catch (e) { /* gone */ } stSimWorker = null; }
  if (p) { p.finish(); p.reject(err); }
}
function stSimWorkerGet() {
  if (stSimWorker) return stSimWorker;
  if (typeof Worker === 'undefined') return null;
  let w;
  try { w = new Worker(stSimWorkerUrl()); }
  catch (e) { console.warn('Simulation worker unavailable:', e); return null; }
  w.onmessage = e => {
    const m = e.data || {}, p = stSimPending;
    if (!p || m.id !== p.id) return;
    stSimPending = null;
    p.finish();
    if (m.ok) p.resolve(m.result); else p.reject(new Error(m.error || 'Simulation failed'));
  };
  w.onerror = e => {
    const err = new Error((e && e.message) || 'Simulation worker failed');
    err.simWorker = true;
    stSimDropWorker(err);
  };
  stSimWorker = w;
  return w;
}
function stSimModel(model) {
  if (typeof odbMaterializeCopper === 'function') odbMaterializeCopper(model);
  // The live model carries colour pickers on its layer records, which cannot
  // cross a worker boundary. TraceSim only reads geometry, units and layer
  // roles, so hand the worker a plain copy of those.
  const layers = {};
  for (const k of Object.keys(model.layers || {})) {
    const src = model.layers[k] || {}, out = {};
    for (const f of Object.keys(src)) {
      const v = src[f];
      if (typeof v === 'object' || typeof v === 'function') continue;
      out[f] = v;
    }
    layers[k] = out;
  }
  return { units: model.units, maxLayer: model.maxLayer, layers, items: model.items, nets: model.nets, bb: model.bb };
}
function stSimStart(args, onTick) {
  const w = stSimWorkerGet();
  if (!w) return null;
  const id = ++stSimJob;
  return new Promise((resolve, reject) => {
    const timer = setInterval(onTick, 500);
    stSimPending = { id, resolve, reject, finish() { clearInterval(timer); } };
    try { w.postMessage({ cmd: 'simulate', id, args: Object.assign({}, args, { model: stSimModel(args.model) }) }); }
    catch (e) {
      // A model the worker cannot receive: fall back to the page thread.
      const err = new Error(e && e.message ? e.message : 'Simulation worker post failed');
      err.simWorker = true;
      stSimDropWorker(err);
    }
  });
}
function stSimCancel() {
  const err = new Error('cancelled');
  err.simCancelled = true;
  stSimDropWorker(err);
}
function stItemSig(it) {
  const pts = it && Array.isArray(it.pts) ? it.pts : [];
  const n = pts.length;
  return {
    net: String((it && it.net) || ''), layer: +(it && it.L), w: +(it && it.w), n,
    x0: n ? +pts[0] : null, y0: n ? +pts[1] : null,
    x1: n ? +pts[n - 2] : null, y1: n ? +pts[n - 1] : null,
  };
}
function stItemMatches(it, sig) {
  if (!it || !sig) return false;
  const s = stItemSig(it);
  return s.net === sig.net && s.layer === sig.layer && s.w === sig.w && s.n === sig.n
    && s.x0 === sig.x0 && s.y0 === sig.y0 && s.x1 === sig.x1 && s.y1 === sig.y1;
}
function stRecipe2d(args, t) {
  const fab = stEl('stFab') ? stEl('stFab').value : (simSettings.fab || 'generic');
  const stack = args.stackup || stSelectedStack();
  const target = t.type === 'net' ? { type: 'net', net: t.net } : { type: 'item', item: stItemSig(t.item) };
  return {
    v: 1, target,
    lineType: args.lineType, lineParams: args.lineParams,
    opts: {
      portZ: args.portZ, targetZ: args.targetZ, tolPct: args.tolerancePct,
      fmin: args.fmin, fmax: args.fmax, points: args.points, roughUm: args.roughUm,
      tempC: args.tempC, coupleGapMm: args.coupleGapMm, deembedMm: args.deembedMm,
      dispersion: args.dispersion, sweepLog: args.sweepLog,
    },
    fab, stackId: stack.id, stackName: stack.name,
    isolate: !!(stSettings.isolate && stCutout),
    cutSig: typeof window.stStudioCutoutSig === 'function' ? window.stStudioCutoutSig() : 'no-cut',
  };
}
function stRerunBar(show, text, canCancel) {
  const bar = stEl('stRerunBar'), txt = stEl('stRerunText'), btn = stEl('stRerunCancel');
  if (bar) bar.hidden = !show;
  if (txt) txt.textContent = text || '';
  if (btn) btn.hidden = !canCancel;
}
// Apply a stored run's inputs to the studio so the controls match what will be solved.
function stApplyRecipe(recipe) {
  if (!recipe) throw new Error('No saved inputs for this run.');
  if (recipe.isolate) {
    if (!stCutout || !stCutout.model) throw new Error('This run used a cut-out model; make that cut-out again first.');
    if (recipe.cutSig && recipe.cutSig !== 'no-cut' && window.stStudioCutoutSig() !== recipe.cutSig) {
      throw new Error('This run used a different cut-out; make it again or clear it first.');
    }
  }
  const fab = Board3DStackup.FABS[recipe.fab] ? recipe.fab : (simSettings.fab || 'generic');
  const stack = simStackList(fab).find(s => s.id === recipe.stackId);
  if (!stack) throw new Error('The stackup saved with this run is no longer available.');
  if (stEl('stFab')) stEl('stFab').value = fab;
  simSettings.fab = fab; simSaveSettings();
  stFillStacks(fab, stack.id);
  stUpdateStackInfo();
  const tg = recipe.target || {};
  let idx = -1;
  if (tg.type === 'net') idx = simTargets.findIndex(t => t.type === 'net' && t.net === tg.net);
  else if (tg.type === 'item') idx = simTargets.findIndex(t => t.type === 'item' && stItemMatches(t.item, tg.item));
  else if (tg.type === 'region' && tg.region) idx = simTargets.findIndex(t => t.type === 'region' && t.region && ['x0', 'y0', 'x1', 'y1'].every(k => Math.abs(+t.region[k] - +tg.region[k]) < 1e-6));
  if (idx < 0) throw new Error('The target saved with this run is not in the current design.');
  if (stEl('stTarget')) stEl('stTarget').value = String(idx);
  if (stEl('simTarget')) stEl('simTarget').value = String(idx);
  const o = recipe.opts || {};
  const set = (id, v) => { const el = stEl(id); if (el && v != null && Number.isFinite(+v)) el.value = v; };
  set('stPortZ', o.portZ); set('stTargetZ', o.targetZ); set('stTol', o.tolPct);
  if (o.fmin != null) set('stFmin', +(o.fmin / 1e6).toPrecision(8));
  if (o.fmax != null) set('stFmax', +(o.fmax / 1e9).toPrecision(8));
  set('stPoints', o.points); set('stRough', o.roughUm); set('stTemp', o.tempC);
  set('stDeembed', o.deembedMm); set('stGap', o.coupleGapMm);
  const chk = (id, v) => { const el = stEl(id); if (el) el.checked = !!v; };
  chk('stCouple', o.coupleGapMm > 0); chk('stSweepLog', o.sweepLog); chk('stDispersion', o.dispersion);
  if (stEl('stGap')) stEl('stGap').disabled = !(o.coupleGapMm > 0);
  stSaveOpts(stReadOpts());
  stSettings.isolate = !!recipe.isolate; chk('stIsolate', recipe.isolate); stSave();
  if (recipe.s3d) {
    if (recipe.ports && typeof simPorts !== 'undefined' && simPorts) {
      for (let i = 0; i < 2; i++) {
        const src = recipe.ports[i], id = i === 0 ? 'p1' : 'p2';
        if (!src || !simPorts[id]) continue;
        Object.assign(simPorts[id], { x: src.x, y: src.y, z: src.z, layer: src.layer, ref: src.ref, auto: !!src.auto });
        if (id === 'p2') simPorts.p2.enabled = src.enabled !== false;
      }
      if (simSettings.ports) simSettings.ports[simPorts.key] = { p1: simPorts.p1, p2: simPorts.p2 };
      simSaveSettings();
    }
  } else {
    stSettings.lineAuto = false;
    stSettings.lineType = recipe.lineType || stSettings.lineType;
    stSettings.lineParams = Object.assign({}, recipe.lineParams || {});
    if (stEl('stLineAuto')) stEl('stLineAuto').checked = false;
    stSave();
  }
  stUpdateTargetCard();
  if (typeof simUpdateTargetInfo === 'function') simUpdateTargetInfo();
  if (recipe.s3d && recipe.ports) stSyncPortsFromState(true);
  stLast = null;
  stDetectLine();
  stFieldCompute(true);
  stRenderOverviewPlaceholder();
  return stCurrentTarget();
}
let stRerunBusy = false;
async function stRerunRun(id) {
  const entry = stRuns.find(e => e.id === id);
  if (!entry) return;
  if (stRerunBusy || stBusy) { stRerunBar(true, 'A solve is already running.', false); return; }
  if (!entry.recipe) { stRerunBar(true, 'This stored run has no saved inputs to re-run.', false); return; }
  let t = null;
  try { t = stApplyRecipe(entry.recipe); }
  catch (e) { stRerunBar(true, 'Cannot re-run: ' + (e && e.message ? e.message : e), false); return; }
  if (entry.kind === '3d') {
    if (typeof window.sim3dStart !== 'function') { stRerunBar(true, 'The 3D solver module is not loaded.', false); return; }
    if (typeof window.sim3dIsRunning === 'function' && window.sim3dIsRunning()) { stRerunBar(true, 'A 3D solve is already running.', false); return; }
    if (typeof window.sim3dApplySettings === 'function') window.sim3dApplySettings(entry.recipe.s3d);
    stSync3dFromOld();
    stSelectTab('fullwave');
    stRerunBar(false);
    await window.sim3dStart();
    if (typeof window.sim3dIsRunning === 'function' && window.sim3dIsRunning()) {
      stStatus('busy', '3D re-run started — progress and Stop are on the Full-wave tab');
    } else {
      const err = typeof window.sim3dError === 'function' ? window.sim3dError() : '';
      stStatus('err', '3D re-run did not start' + (err ? ': ' + err : ''));
    }
    return;
  }
  stRerunBusy = true;
  stRerunBar(true, 'Re-solving ' + entry.label + '…', true);
  const model = stActiveModel();
  const stack = stSelectedStack();
  const o = entry.recipe.opts;
  const args = {
    model, stackup: stack, portZ: o.portZ, targetZ: o.targetZ, tolerancePct: o.tolPct,
    fmin: o.fmin, fmax: o.fmax, points: o.points, roughUm: o.roughUm, tempC: o.tempC,
    coupleGapMm: o.coupleGapMm, deembedMm: o.deembedMm, dispersion: o.dispersion, sweepLog: o.sweepLog,
    lineType: entry.recipe.lineType, lineParams: entry.recipe.lineParams,
  };
  if (t.type === 'net') args.net = t.net; else { args.item = t.item; args.onlyItem = true; }
  const t0 = performance.now();
  const tick = () => stRerunBar(true, `Re-solving ${entry.label}… ${Math.round((performance.now() - t0) / 1000)} s`, true);
  try {
    const job = stSimStart(args, tick);
    let r = null;
    if (job) {
      try { r = await job; }
      catch (e) {
        if (e && e.simCancelled) { stRerunBar(true, 'Re-run cancelled.', false); return; }
        if (!(e && e.simWorker)) throw e;
        console.warn('Simulation worker failed, solving on the page:', e);
      }
    }
    if (!r) r = TraceSim.simulate(args);
    stLast = r;
    try { simLast = r; } catch (e) { /* shared var */ }
    const ms = Math.round(performance.now() - t0);
    stStatus('pass', `Re-solved ${entry.label} in ${ms} ms`);
    stRenderAll();
    stRunHistoryAdd(r, t, stRecipe2d(args, t));
    stRerunBar(true, `Re-solved ${entry.label} in ${ms} ms — new run added to history.`, false);
  } catch (e) {
    console.error('Re-run failed:', e);
    const msg = e && e.message ? e.message : String(e);
    stStatus('err', 'Re-run failed: ' + msg);
    stRerunBar(true, 'Re-run failed: ' + msg, false);
  } finally {
    stRerunBusy = false;
    if (stRunQueue.clear()) stRun2D();
  }
}
async function stRun2D() {
  // One solve at a time. A request that arrives while a solve or a stored-run
  // re-run is active is collapsed into one pending re-solve with the latest
  // inputs, instead of being dropped and leaving a stale result on screen.
  if (!stRunQueue.start(stRerunBusy)) return;
  const btn = stEl('stRun');
  try {
    const t = stCurrentTarget();
    if (!t) { stStatus('warn', 'No target'); return; }
    if (t.type === 'region') {
      stStatus('warn', 'RF area — use 3D');
      stSelectTab('fullwave');
      return;
    }
    if (t.type === 'net' && t.pour) {
      stStatus('warn', 'Copper pour — pick a signal net');
      return;
    }
    const o = stReadOpts();
    if (!(o.fmaxGHz > 0) || !(o.fminMHz > 0) || o.fminMHz / 1000 >= o.fmaxGHz) { stStatus('err', 'Check frequency range'); return; }
    if (!(o.points >= 2 && o.points <= 2000)) { stStatus('err', 'Check point count'); return; }
    stSaveOpts(o);
    const model = stActiveModel();
    const stack = stSelectedStack();
    const args = {
      model, stackup: stack, portZ: o.portZ, targetZ: o.targetZ, tolerancePct: o.tolPct,
      fmin: o.fminMHz * 1e6, fmax: o.fmaxGHz * 1e9, points: o.points, roughUm: o.roughUm,
      tempC: o.tempC, coupleGapMm: o.couplePair ? o.coupleGapMm : 0, deembedMm: o.deembedMm,
      dispersion: o.dispersion, sweepLog: o.sweepLog,
    };
    const rl = stResolvedLine();
    args.lineType = rl.type;
    args.lineParams = rl.params;
    if (t.type === 'net') args.net = t.net; else { args.item = t.item; args.onlyItem = true; }
    const recipe = stRecipe2d(args, t);
    stBusy = true;
    stStatus('busy', 'Solving…');
    if (btn) btn.disabled = true;
    const t0 = performance.now();
    await new Promise(r => setTimeout(r, 20));
    const tick = () => stStatus('busy', `Solving… ${Math.round((performance.now() - t0) / 1000)} s`);
    try {
      const job = stSimStart(args, tick);
      let r = null;
      if (job) {
        try { r = await job; }
        catch (e) {
          if (e && e.simCancelled) return;
          if (!(e && e.simWorker)) throw e;
          console.warn('Simulation worker failed, solving on the page:', e);
        }
      }
      if (!r) r = TraceSim.simulate(args);
      // Inputs changed while this solve ran: skip publishing a result that is
      // already stale; the finally block starts the pending solve with them.
      if (stRunQueue.pending) return;
      stLast = r;
      try { simLast = r; } catch (e) { /* shared var */ }
      stLastKey = stKeyFor(t);
      stStatus('pass', `Solved in ${Math.round(performance.now() - t0)} ms`);
      stRenderAll();
      stRunHistoryAdd(r, t, recipe);
      for (const id of ['stExportS2p', 'stExportHtml', 'stExportPng', 'stPrint']) { const b = stEl(id); if (b) b.disabled = false; }
    } catch (e) {
      console.error('Studio simulation failed:', e);
      stStatus('err', 'Failed: ' + (e.message || e));
    }
  } finally {
    stBusy = false;
    if (btn) btn.disabled = false;
    if (stRunQueue.end()) stRun2D();
  }
}
function stKeyFor(t) {
  const stack = stSelectedStack();
  return [t.type, t.net || '', t.item ? (t.item.L + ':' + (t.item.w || 0) + ':' + (t.item.pts ? t.item.pts.length : 0)) : '', stack.id, stSettings.isolate ? (stCutout ? 'cut' : '') : '', stSettings.lineAuto === false ? stSettings.lineType : 'auto'].join('|');
}

// ---------- results rendering ----------
function stDb(re, im) { return 20 * Math.log10(Math.max(Math.hypot(re, im), 1e-12)); }
function stRenderAll() {
  const r = stLast;
  if (!r) return;
  stRenderOverview(r);
  stRenderRail(r);
  stRenderNotices();
  if (stSettings.tab === 'sparams') stRenderSParams();
  if (stSettings.tab === 'reflection') stRenderReflection();
  if (stSettings.tab === 'loss') stRenderLoss();
  if (stSettings.tab === 'tables') stRenderTables();
  if (stSettings.tab === 'waveguide') stRenderWaveguide();
  if (stSettings.tab === 'radiation') stRenderRadiation();
  if (stSettings.tab === 'fields') stDrawField();
}
function stRenderOverview(r) {
  const title = stEl('stOvTitle'), sub = stEl('stOvSub'), cards = stEl('stOvCards'), checks = stEl('stOvChecks');
  if (!title) return;
  const t = stCurrentTarget();
  const ty = stTypeById(stEffectiveLineType());
  title.textContent = (r.net ? (/^net\b/i.test(r.net) ? r.net : 'Net ' + r.net) : 'Selected trace') + ' · ' + (ty ? ty.name : 'transmission line');
  const st = r.stackup || {};
  sub.textContent = `${st.name || 'stackup'}${st.verified ? ' (published build)' : ''} · port ${stF(r.portZ, 0)} Ω · ${stF(r.fmin / 1e6, 3)} MHz – ${stF(r.fmax / 1e9, 3)} GHz (${r.points} pts) · roughness ${stF(r.roughUm, 1)} µm`;
  const cs = r.crossSections || [];
  const z0 = cs[0] ? cs[0].z0 : NaN;
  const zmin = cs.length ? Math.min(...cs.map(c => +c.z0)) : NaN, zmax = cs.length ? Math.max(...cs.map(c => +c.z0)) : NaN;
  const card = (accent, val, unit, label, sub2) => `<div class="st-card" style="--accent:${accent}"><b>${val}<small>${unit || ''}</small></b><span class="lbl">${label}</span>${sub2 ? `<span class="sub">${stEsc(sub2)}</span>` : ''}</div>`;
  let html = card('#4cc2ff', stF(z0, 1), ' Ω', 'Z₀ (first section)', `εeff ${stF(r.epsEff, 3)}`) +
    card('#8bd450', stF(r.lengthMm, 2), ' mm', 'routed length', `${r.segments.length} segment${r.segments.length > 1 ? 's' : ''}`) +
    card('#f0b429', stF(r.insertionLossDb, 2), ' dB', `insertion loss @ ${stF(r.fmax / 1e9, 2)} GHz`, `return loss ${stF(r.returnLossDb, 1)} dB`) +
    card('#c79bff', stF(r.delayPs, 1), ' ps', 'ideal delay', `${stF(r.delayPs / Math.max(r.lengthMm, 1e-9), 3)} ps/mm`);
  if (cs.length > 1) html += card('#ff9b6a', stF(zmin, 1) + '–' + stF(zmax, 1), ' Ω', 'Z₀ across sections', `${cs.length} cross-sections`);
  if (r.coupling && r.coupling.zDiff !== undefined) html += card('#4cc2ff', stF(r.coupling.zDiff, 1), ' Ω', 'Z differential', `Zcommon ${stF(r.coupling.zCommon, 1)} Ω · k ${stF(r.coupling.kCoupling, 3)}`);
  cards.innerHTML = html;
  const val = r.validity;
  const dismissed = stSettings.notices;
  const rows = [];
  if (val) {
    const fv = +val.fValidGHz;
    const valWarn = val.valid === false || (Number.isFinite(fv) && r.fmax / 1e9 > fv);
    if (!valWarn) rows.push({ level: 'ok', title: `Quasi-TEM model valid to ${Number.isFinite(fv) ? stF(fv, 2) + ' GHz' : '—'}`, text: val.note || '' });
  }
  const checkNotices = new Map((typeof SimNotices !== 'undefined' ? SimNotices.noticesFromChecks(r.checks || []) : []).map(n => [n.title + '\0' + n.text, n]));
  for (const c of (r.checks || [])) {
    if (c.level === 'warn') {
      const n = checkNotices.get(String(c.title || 'Notice') + '\0' + String(c.text || ''));
      if (n && typeof SimNotices !== 'undefined' && SimNotices.isDismissed(dismissed, n)) continue;
      rows.push({ level: 'warn', title: c.title, text: c.text, id: n && n.id });
      continue;
    }
    rows.push({ level: c.level || 'info', title: c.title, text: c.text });
  }
  // warnings carry the dismiss button here, the one place they are shown
  checks.innerHTML = rows.map(c => `<li class="${stEsc(c.level)}"><div class="st-notice-text"><b>${stEsc(c.title)}</b>${c.text ? ' — ' + stEsc(c.text) : ''}</div>` +
    (c.id ? `<button type="button" class="st-notice-x" data-notice-id="${stEsc(c.id)}" title="Dismiss this notice until its value changes" aria-label="Dismiss notice: ${stEsc(c.title)}">×</button>` : '') + '</li>').join('');
  const conf = stEl('stLineConf');
  if (conf && stModel && stModel.primary) conf.textContent = Math.round((+stModel.primary.confidence || 0) * 100) + '% match';
  stDrawMini();
}
function stRenderRail(r) {
  const badge = stEl('stVerdictBadge'), text = stEl('stVerdictText'), stats = stEl('stRailStats');
  if (!badge) return;
  const checks = r.checks || [];
  const dismissed = stSettings.notices;
  const notices = (typeof SimNotices !== 'undefined' ? SimNotices.noticesFromChecks(checks) : []);
  const activeNotices = (typeof SimNotices !== 'undefined' ? SimNotices.filterNotices(notices, dismissed) : notices);
  const activeWarnKeys = new Set(activeNotices.map(n => n.title + '\0' + n.text));
  const warns = checks.filter(c => c.level === 'warn' && activeWarnKeys.has(String(c.title || 'Notice') + '\0' + String(c.text || '')));
  const val = r.validity;
  const fv = val ? +val.fValidGHz : NaN;
  const valNotice = notices.find(n => /^Sweep exceeds quasi-TEM validity/i.test(n.title));
  const valDismissed = !!(valNotice && typeof SimNotices !== 'undefined' && SimNotices.isDismissed(dismissed, valNotice));
  const valBad = !valDismissed && !!(val && (val.valid === false || (Number.isFinite(fv) && fv > 0 && r.fmax / 1e9 > fv + 1e-9)));
  const pass = warns.length === 0 && !valBad;
  badge.className = 'badge ' + (pass ? 'pass' : 'warn');
  badge.textContent = pass ? 'PASS' : 'REVIEW';
  text.textContent = pass ? 'Impedance, loss and model checks within limits' : (warns.length ? warns.length + ' check' + (warns.length > 1 ? 's' : '') + ' need review' : 'Outside quasi-TEM validity range');
  const cs = r.crossSections || [];
  const kv = (k, v) => `<div class="st-kv"><span>${stEsc(k)}</span><span>${stEsc(v)}</span></div>`;
  let zmax = NaN, zmin = NaN;
  if (cs.length) { zmin = Math.min(...cs.map(c => +c.z0)); zmax = Math.max(...cs.map(c => +c.z0)); }
  stats.innerHTML = kv('Z₀', stF(cs[0] ? cs[0].z0 : NaN, 2) + ' Ω') +
    (cs.length > 1 ? kv('Z₀ range', stF(zmin, 1) + ' – ' + stF(zmax, 1) + ' Ω') : '') +
    kv('εeff', stF(r.epsEff, 3)) +
    kv('Delay', stF(r.delayPs, 1) + ' ps') +
    kv('Length', stF(r.lengthMm, 2) + ' mm') +
    kv('IL @ fmax', stF(r.insertionLossDb, 2) + ' dB') +
    kv('RL @ fmax', stF(r.returnLossDb, 1) + ' dB') +
    (r.coupling ? kv('Zdiff', stF(r.coupling.zDiff, 1) + ' Ω') : '') +
    kv('Model valid', Number.isFinite(fv) ? 'to ' + stF(fv, 2) + ' GHz' : '—');
}
function stNoticeList() { return stCards.notices.list(); }
function stRenderNotices() { stCards.notices.render(); }
function stDismissNotice(id) { stCards.notices.dismiss(id); }
function stSetCalcNotice(group, notice) { stCards.notices.setCalcNotice(group, notice); }
function stChart(kind, cv, r) {
  if (!cv) return;
  const sw = r.sweep;
  if (typeof SimVizCharts !== 'undefined') {
    try {
      if (kind === 'bode') {
        SimVizCharts.bode(cv, {
          freqHz: sw.freq, title: 'S-parameters', xlabel: 'Frequency', ylabel: 'dB',
          series: [
            { name: '|S21| dB', y: sw.freq.map((_, i) => stDb(sw.s21r[i], sw.s21i[i])), color: '#4cc2ff', unit: 'dB' },
            { name: '|S11| dB', y: sw.freq.map((_, i) => Math.max(-80, stDb(sw.s11r[i], sw.s11i[i]))), color: '#f0b429', unit: 'dB' },
          ],
        });
        return;
      }
      if (kind === 'smith') {
        SimVizCharts.smith(cv, {
          freq: sw.freq, s11: sw.freq.map((_, i) => ({ re: sw.s11r[i], im: sw.s11i[i] })), z0: r.portZ, title: 'S11 — Smith chart',
        });
        return;
      }
      if (kind === 'tdr') {
        SimVizCharts.tdr(cv, { distMm: r.tdr.distanceMm, zOhm: r.tdr.z, portZ: r.portZ, title: 'TDR from S11' });
        return;
      }
      if (kind === 'polar') {
        const theta = sw.freq.map((_, i) => Math.atan2(sw.s11i[i], sw.s11r[i]) * 180 / Math.PI);
        const mag = sw.freq.map((_, i) => Math.hypot(sw.s11r[i], sw.s11i[i]));
        SimVizCharts.polar(cv, { thetaDeg: theta, values: mag, title: 'S11 polar — magnitude & phase', unit: 'dB', minDb: -60 });
        return;
      }
      if (kind === 'loss') {
        SimVizCharts.bode(cv, {
          freqHz: sw.freq, title: 'Loss breakdown', xlabel: 'Frequency', ylabel: 'dB',
          series: [
            { name: 'Conductor dB', y: sw.lossCuDb, color: '#ff9b6a', unit: 'dB' },
            { name: 'Dielectric dB', y: sw.lossDiDb, color: '#8bd450', unit: 'dB' },
          ],
        });
        return;
      }
      if (kind === 'gd') {
        SimVizCharts.bode(cv, {
          freqHz: sw.freq, title: 'Group delay', xlabel: 'Frequency', ylabel: 'ps',
          series: [{ name: 'Group delay ps', y: sw.gdPs, color: '#ffd166', unit: 'ps' }],
        });
        return;
      }
    } catch (e) { /* fall through to the built-in charts */ }
  }
  // fallback to app-sim.js's chart renderer
  try {
    const map = { bode: 'sparam', smith: 'smith', tdr: 'tdr', polar: null, loss: 'loss', gd: 'gd' };
    const c = map[kind];
    if (c) { cv.dataset.chart = c; try { simLast = r; } catch (e) { /* shared */ } simDrawChart(cv, r); }
  } catch (e) { /* ignore */ }
}
function stRenderSParams() {
  const r = stLast;
  if (!r) return;
  stChart('bode', stEl('stBode'), r);
  stChart('smith', stEl('stSmith'), r);
  const sw = r.sweep, last = sw.freq.length - 1;
  const s21 = sw.freq.map((_, i) => stDb(sw.s21r[i], sw.s21i[i]));
  const s11 = sw.freq.map((_, i) => Math.max(-80, stDb(sw.s11r[i], sw.s11i[i])));
  const best = Math.min.apply(null, s11), bestI = s11.indexOf(best);
  stChartA11y(stEl('stBode'), `S-parameters from ${stF(sw.freq[0] / 1e9, 2)} to ${stF(sw.freq[last] / 1e9, 2)} GHz: S21 from ${stF(s21[0], 2)} to ${stF(s21[last], 2)} dB, S11 from ${stF(s11[0], 2)} to ${stF(s11[last], 2)} dB, best return loss ${stF(best, 1)} dB at ${stF(sw.freq[bestI] / 1e9, 2)} GHz.`);
  stChartA11y(stEl('stSmith'), `Smith chart of S11 over ${sw.freq.length} frequency points, normalised to ${stF(r.portZ, 0)} ohm; the trace runs from ${stF(sw.freq[0] / 1e9, 2)} to ${stF(sw.freq[last] / 1e9, 2)} GHz.`);
  const foot = stEl('stSParamsFoot');
  if (foot) foot.textContent = `S21 and S11 in dB on the left; the same S11 on a Smith chart normalised to ${stF(r.portZ, 0)} Ω on the right, coloured from the start to the end of the sweep.`;
}
function stRenderReflection() {
  const r = stLast;
  if (!r) return;
  stChart('tdr', stEl('stTdr'), r);
  stChart('polar', stEl('stPolar'), r);
  const sw = r.sweep;
  const db = r.returnLossDb;
  const gamma = Math.pow(10, -db / 20);
  const vswr = (1 + gamma) / Math.max(1e-9, 1 - gamma);
  const mismatch = -10 * Math.log10(Math.max(1e-12, 1 - gamma * gamma));
  const chips = stEl('stReflChips');
  if (chips) chips.innerHTML = [
    `<span class="st-chip"><b>${stF(db, 1)} dB</b> return loss</span>`,
    `<span class="st-chip"><b>${stF(vswr, 2)}</b> VSWR</span>`,
    `<span class="st-chip"><b>${stF(gamma, 3)}</b> |Γ|</span>`,
    `<span class="st-chip"><b>${stF(mismatch, 3)} dB</b> mismatch loss</span>`,
  ].join('');
  const zd = (r.tdr && Array.isArray(r.tdr.z)) ? r.tdr.z.filter(Number.isFinite) : [];
  const zMin = zd.length ? Math.min.apply(null, zd) : NaN, zMax = zd.length ? Math.max.apply(null, zd) : NaN;
  const dist = (r.tdr && Array.isArray(r.tdr.distanceMm) && r.tdr.distanceMm.length) ? r.tdr.distanceMm[r.tdr.distanceMm.length - 1] : NaN;
  stChartA11y(stEl('stTdr'), `TDR impedance profile over ${stF(dist, 1)} mm, spanning ${stF(zMin, 1)} to ${stF(zMax, 1)} ohm against a ${stF(r.portZ, 0)} ohm port.`);
  stChartA11y(stEl('stPolar'), `Polar plot of S11 over the sweep: magnitude ${stF(gamma, 3)} (${stF(db, 1)} dB return loss) and ${stF(vswr, 2)} VSWR.`);
  const foot = stEl('stReflFoot');
  if (foot) foot.textContent = `TDR is reconstructed from S11 and spans ${stF(zMin, 1)}–${stF(zMax, 1)} Ω over ${stF(dist, 1)} mm; the polar plot shows the reflection coefficient from the start to the end of the sweep.`;
}
function stRenderLoss() {
  const r = stLast;
  if (!r) return;
  stChart('loss', stEl('stLoss'), r);
  stChart('gd', stEl('stGd'), r);
  const foot = stEl('stLossFoot');
  if (foot && r.lossAt1GHz && r.lossAtFmax) {
    foot.textContent = `At 1 GHz: conductor ${stF(r.lossAt1GHz.cuDb, 2)} dB, dielectric ${stF(r.lossAt1GHz.diDb, 2)} dB. At ${stF(r.fmax / 1e9, 2)} GHz: conductor ${stF(r.lossAtFmax.cuDb, 2)} dB, dielectric ${stF(r.lossAtFmax.diDb, 2)} dB.`;
  }
  const gd = Array.isArray(r.sweep.gdPs) ? r.sweep.gdPs.filter(Number.isFinite) : [];
  stChartA11y(stEl('stLoss'), r.lossAt1GHz && r.lossAtFmax
    ? `Conductor and dielectric loss vs frequency. At 1 GHz conductor ${stF(r.lossAt1GHz.cuDb, 2)} dB and dielectric ${stF(r.lossAt1GHz.diDb, 2)} dB; at ${stF(r.fmax / 1e9, 2)} GHz ${stF(r.lossAtFmax.cuDb, 2)} dB and ${stF(r.lossAtFmax.diDb, 2)} dB.`
    : 'Conductor and dielectric loss vs frequency in dB.');
  stChartA11y(stEl('stGd'), gd.length ? `Group delay vs frequency from ${stF(gd[0], 1)} to ${stF(gd[gd.length - 1], 1)} ps, ranging ${stF(Math.min.apply(null, gd), 1)} to ${stF(Math.max.apply(null, gd), 1)} ps.` : 'Group delay vs frequency in picoseconds.');
}
function stRenderRuns() {
  const list = stEl('stRunsList'); if (!list) return;
  const ids = new Set(stRuns.map(e => e.id));
  if (!ids.has(stRunSel.b)) stRunSel.b = stRuns[0] ? stRuns[0].id : '';
  if (!ids.has(stRunSel.a)) stRunSel.a = stRuns[1] ? stRuns[1].id : stRunSel.b;
  list.innerHTML = SimRunPanel.listHtml(stRuns, stRunSel);
  const cmpEl = stEl('stRunsCompare');
  const a = stRuns.find(e => e.id === stRunSel.a), b = stRuns.find(e => e.id === stRunSel.b);
  if (cmpEl) cmpEl.innerHTML = SimRunPanel.compareHtml(SimRunHistory.compare(a, b), a, b, SimRunHistory.sweepDiff(a, b));
  const cv = stEl('stRunsBode');
  if (!cv) return;
  const ov = SimRunHistory.overlay(a, b);
  if (ov && typeof SimVizCharts !== 'undefined' && SimVizCharts.bode) {
    SimVizCharts.bode(cv, SimRunPanel.overlayChart(ov, a, b), {});
    cv.setAttribute('aria-label', SimRunPanel.overlayAlt(ov, a, b));
  } else {
    const ctx = cv.getContext && cv.getContext('2d');
    if (ctx) ctx.clearRect(0, 0, cv.width, cv.height);
    cv.setAttribute('aria-label', 'No stored runs selected to overlay');
  }
}
function stRunHistoryAdd(r, t, recipe) {
  if (typeof SimRunHistory === 'undefined' || typeof SimRunPanel === 'undefined') return;
  const ty = stTypeById(stEffectiveLineType());
  const rec = SimRunHistory.snapshot(r, { label: (t && t.label) || r.net || 'trace', lineName: ty ? ty.name : '', at: Date.now(), recipe });
  if (!rec) return;
  stRuns = SimRunHistory.add(stRuns, rec);
  const other = stRuns.find(e => e.id !== rec.id);
  stRunSel = { a: other ? other.id : rec.id, b: rec.id };
  savePrefSetting(ST_RUNS_KEY, JSON.stringify(stRuns));
  if (stSettings.tab === 'runs') stRenderRuns();
}
function stRunHistoryAdd3d(r, recipe) {
  if (typeof SimRunHistory === 'undefined' || typeof SimRunPanel === 'undefined' || !r) return;
  const st = typeof stSelectedStack === 'function' ? stSelectedStack() : null;
  const rec = SimRunHistory.snapshot3d(r, {
    label: r.projectName || '3D solve',
    stack: st && st.name ? st.name : '',
    at: Date.now(),
    recipe,
  });
  if (!rec) return;
  stRuns = SimRunHistory.add(stRuns, rec);
  const other = stRuns.find(e => e.id !== rec.id);
  stRunSel = { a: other ? other.id : rec.id, b: rec.id };
  savePrefSetting(ST_RUNS_KEY, JSON.stringify(stRuns));
  if (stSettings.tab === 'runs') stRenderRuns();
}
window.stRunHistoryAdd3d = stRunHistoryAdd3d;
function stRenderTables() {
  const r = stLast, box = stEl('stTables');
  if (!box) return;
  if (!r) { box.innerHTML = '<div class="st-empty"><b>No result yet</b>Press Run analysis to solve the target.</div>'; return; }
  const csRows = (r.crossSections || []).map(c => `<tr><td>L${c.layer}</td><td>${stF(c.widthMm, 3)}</td><td>${stEsc(c.type)}${c.requestedType && c.requestedType !== c.type ? ' (req ' + stEsc(c.requestedType) + ')' : ''}</td><td>${stF(c.h, 3)}</td><td>${stF(c.er, 2)}</td><td>${stF(c.tand, 4)}</td><td>${c.referenceLayer ? 'L' + c.referenceLayer : '—'}</td><td>${stF(c.z0, 2)}</td><td>${stF(c.epsEff, 3)}</td><td>${stF(c.delayPsMm, 3)}</td><td>${stF(c.lengthMm, 2)}</td></tr>`).join('');
  const segRows = (r.segments || []).map((s, i) => {
    const c = (r.crossSections || []).find(q => q.layer === s.layer && Math.abs(q.widthMm - s.widthMm) < 1e-4);
    return `<tr><td>${i + 1}</td><td><span class="st-swatch" style="background:${simSegColor(i)}"></span></td><td>L${s.layer}</td><td>${stF(s.widthMm, 3)}</td><td>${stF(s.lengthMm, 2)}</td><td>${c ? stF(c.z0, 2) : '—'}</td></tr>`;
  }).join('');
  const vias = (r.vias || []).map(v => `<tr><td>${stF(v.drillMm, 2)}</td><td>${stF(v.lengthMm, 2)}</td><td>${stF(v.stubMm, 2)}</td><td>${stF(v.resonanceGHz, 2)}${v.stubInBand ? ' ⚠ in band' : ''}</td><td>${stF(v.lossAtFmaxDb, 2)}</td></tr>`).join('');
  box.innerHTML = `
    <h3>Cross-sections</h3>
    <div class="st-table-wrap"><table class="st-table"><thead><tr><th>Layer</th><th>Width mm</th><th>Type</th><th>h mm</th><th>εr</th><th>tanδ</th><th>Ref</th><th>Z₀ Ω</th><th>εeff</th><th>Delay ps/mm</th><th>Length mm</th></tr></thead><tbody>${csRows}</tbody></table></div>
    <h3>Path segments</h3>
    <div class="st-table-wrap"><table class="st-table"><thead><tr><th>#</th><th>Colour</th><th>Layer</th><th>Width mm</th><th>Length mm</th><th>Z₀ Ω</th></tr></thead><tbody>${segRows}</tbody></table></div>
    ${vias ? `<h3>Vias</h3><div class="st-table-wrap"><table class="st-table"><thead><tr><th>Drill mm</th><th>Length mm</th><th>Stub mm</th><th>Resonance GHz</th><th>Loss @ fmax dB</th></tr></thead><tbody>${vias}</tbody></table></div>` : ''}
    <h3>Routed path</h3>
    <canvas id="stPathChart" class="st-chart" data-chart="path" style="height:320px" role="img" aria-label="Routed path sketch across layers"></canvas>
    <p class="st-foot">${stEsc((r.stackup && r.stackup.note) || '')}</p>`;
  const pc = stEl('stPathChart');
  if (pc) {
    const segs = r.segments || [];
    const zs = (r.crossSections || []).map(c => +c.z0).filter(Number.isFinite);
    stChartA11y(pc, `Routed path sketch with ${segs.length} segment${segs.length === 1 ? '' : 's'} on ${[...new Set(segs.map(s => 'L' + s.layer))].join(', ') || 'copper'}` + (zs.length ? `, ${stF(Math.min.apply(null, zs), 1)} to ${stF(Math.max.apply(null, zs), 1)} ohm.` : '.'));
    try { simLast = r; simDrawChart(pc, r); } catch (e) { /* ignore */ }
  }
}

// ---------- waveguide tab ----------
const ST_WG_PRESETS = [
  { id: 'wr90', name: 'WR-90 / X-band', a: 22.86, b: 10.16 },
  { id: 'wr75', name: 'WR-75 / Ku', a: 19.05, b: 9.525 },
  { id: 'wr62', name: 'WR-62 / Ku', a: 15.799, b: 7.899 },
  { id: 'wr42', name: 'WR-42 / K', a: 10.668, b: 4.318 },
  { id: 'wr28', name: 'WR-28 / Ka', a: 7.112, b: 3.556 },
  { id: 'wr15', name: 'WR-15 / V', a: 3.759, b: 1.88 },
  { id: 'wr10', name: 'WR-10 / W', a: 2.54, b: 1.27 },
];
function stWgFill() {
  const pre = stEl('stWgPreset');
  if (pre && !pre.options.length) {
    pre.innerHTML = ST_WG_PRESETS.map(p => `<option value="${p.id}">${p.name}</option>`).join('');
    const cur = ST_WG_PRESETS.find(p => p.id === stSettings.wgPreset) || ST_WG_PRESETS[0];
    pre.value = cur.id;
    if (stEl('stWgA')) stEl('stWgA').value = stSettings.wgA || cur.a;
    if (stEl('stWgB')) stEl('stWgB').value = stSettings.wgB || cur.b;
    if (stEl('stWgF')) stEl('stWgF').value = stSettings.wgFreqGHz || 10;
  }
}
function stWgParams() {
  const a = +(stEl('stWgA') ? stEl('stWgA').value : 22.86) || 22.86;
  const b = +(stEl('stWgB') ? stEl('stWgB').value : 10.16) || 10.16;
  const f = +(stEl('stWgF') ? stEl('stWgF').value : 10) || 10;
  const mode = stEl('stWgMode') ? +stEl('stWgMode').value : 0;
  return { a, b, f, mode };
}
function stRenderWaveguide() {
  stWgFill();
  if (typeof TraceSimWaveguide === 'undefined' || !TraceSimWaveguide.rectModes) return;
  const { a, b, f, mode } = stWgParams();
  let modes = [];
  try { modes = TraceSimWaveguide.rectModes(a, b, { fGHz: f, er: 1, maxModes: 12 }); } catch (e) { modes = []; }
  const modeSel = stEl('stWgMode');
  if (modeSel) {
    const cur = Math.min(mode, Math.max(0, modes.length - 1));
    if (modeSel.options.length !== modes.length) modeSel.innerHTML = modes.map((m, i) => `<option value="${i}">${stEsc(m.label || m.name || ('TE' + m.m + m.n))} · fc ${stF(m.fcGHz, 2)} GHz</option>`).join('');
    modeSel.value = String(cur);
  }
  const m = modes[Math.min(mode, Math.max(0, modes.length - 1))] || null;
  const wgCv = stEl('stWgCanvas'), dispCv = stEl('stWgDisp'), fieldCv = stEl('stWgField'), waveCv = stEl('stWgWave');
  const info = stEl('stWgInfo');
  let phase = 0;
  const draw = () => {
    if (wgCv && TraceSimWaveguide.drawWaveguide3D) {
      try { TraceSimWaveguide.drawWaveguide3D(wgCv, { a, b, lengthMm: 60, fGHz: f, er: 1, mode: m ? m.label : 'TE10', phase }); } catch (e) { /* ignore */ }
    }
    if (fieldCv && m && TraceSimWaveguide.rectModeField && TraceSimWaveguide.drawModeField) {
      try {
        const fld = TraceSimWaveguide.rectModeField(m, a, b, 120, 60, phase * 0.8);
        TraceSimWaveguide.drawModeField(fieldCv, fld, { title: (m.label || 'mode') + ' — |E| slice at ' + stF(f, 2) + ' GHz' });
      } catch (e) { /* ignore */ }
    }
  };
  draw();
  if (dispCv) {
    try {
      const f0 = Math.max(0.2, (m ? m.fcGHz : 1) * 0.55), f1 = Math.max(f * 1.5, (m ? m.fcGHz : 1) * 2.2);
      const freqs = []; for (let i = 0; i < 46; i++) freqs.push(f0 + (f1 - f0) * i / 45);
      const curve = TraceSimWaveguide.waveguideCurve({ kind: 'rect', a, b, er: 1, mode: m ? m.label : 'TE10', freqs });
      if (curve && typeof SimVizCharts !== 'undefined') {
        SimVizCharts.bode(dispCv, {
          freqHz: curve.freqsGHz.map(v => v * 1e9), title: 'Dispersion — λg and wave impedance', xlabel: 'Frequency', ylabel: 'λg mm',
          series: [
            { name: 'λg mm', y: curve.lambdaG, color: '#4cc2ff', unit: 'mm' },
            { name: 'Zwave Ω', y: curve.Zwave, color: '#f0b429', unit: 'Ω', axis: 'right' },
          ],
        });
      }
    } catch (e) { /* ignore */ }
  }
  // standing wave from the last 2D result
  if (waveCv && TraceSimWaveguide.drawWaveProfile && stLast) {
    try {
      const sw = stLast.sweep;
      const re = sw.s11r[sw.s11r.length - 1], im = sw.s11i[sw.s11i.length - 1];
      TraceSimWaveguide.drawWaveProfile(waveCv, {
        gamma: { re, im }, z0: stLast.crossSections[0] ? stLast.crossSections[0].z0 : 50,
        freqGHz: stLast.fmax / 1e9, lengthMm: Math.max(stLast.lengthMm, 10), er: stLast.epsEff, phase: 0,
      });
    } catch (e) { /* ignore */ }
  }
  if (m) {
    const lg = m.lambdaG_mm != null ? m.lambdaG_mm : NaN;
    if (info) info.textContent = `${m.label || 'mode'} · fc ${stF(m.fcGHz, 3)} GHz · λc ${stF(m.lambdaC_mm, 2)} mm · at ${stF(f, 2)} GHz: λg ${stF(lg, 2)} mm · Zwave ${stF(m.Zwave, 1)} Ω · ${m.evanescent ? 'below cut-off (evanescent)' : 'propagating'}`;
    const mName = m.label || 'mode';
    stChartA11y(wgCv, `3D view of a ${stF(a, 2)} by ${stF(b, 2)} mm rectangular waveguide carrying ${mName} at ${stF(f, 2)} GHz, ${m.evanescent ? 'below cut-off' : 'propagating'}.`);
    stChartA11y(dispCv, `Dispersion for ${mName}: guided wavelength ${stF(lg, 2)} mm and wave impedance ${stF(m.Zwave, 1)} ohm at ${stF(f, 2)} GHz, cut-off ${stF(m.fcGHz, 3)} GHz.`);
    stChartA11y(fieldCv, `Cross-section field pattern of the ${mName} mode at ${stF(f, 2)} GHz.`);
    stChartA11y(waveCv, stLast
      ? `Standing-wave profile along the line at ${stF(stLast.fmax / 1e9, 2)} GHz, reflection coefficient from the last 2D sweep.`
      : 'Standing-wave profile unavailable: run the 2D analysis for a target first.');
  }
  const play = stEl('stWgPlay');
  if (play) {
    play.onclick = () => {
      if (stWgAnim) { if (stWgAnimStop) stWgAnimStop(); else { cancelAnimationFrame(stWgAnim); stWgAnim = null; } play.textContent = '▶ Animate'; return; }
      play.textContent = '⏸ Pause';
      const t0 = performance.now();
      const tick = (now) => {
        phase = ((now - t0) / 1000) * 2 * Math.PI * 0.35;
        draw();
        stWgAnim = requestAnimationFrame(tick);
      };
      stWgAnim = requestAnimationFrame(tick);
      stWgAnimStop = () => { if (stWgAnim) { cancelAnimationFrame(stWgAnim); stWgAnim = null; } play.textContent = '▶ Animate'; stWgAnimStop = null; };
    };
  }
}
let stWgAnimStop = null;

// ---------- radiation tab ----------
function stRadEntry() {
  const r3 = typeof window.sim3dGetResult === 'function' ? window.sim3dGetResult() : null;
  const ff = r3 && r3.farField;
  if (!ff || !ff.entries || !ff.entries.length) return null;
  return { r3, ff, entry: ff.entries[Math.min(stSettings.radFreqIdx || 0, ff.entries.length - 1)] };
}
function stRenderRadiation() {
  const cv = stEl('stRad3d'), pol = stEl('stRadPolar'), cards = stEl('stRadCards'), note = stEl('stRadNote');
  const got = stRadEntry();
  if (stRadAnim) { try { stRadAnim(); } catch (e) { /* ignore */ } stRadAnim = null; }
  if (!got) {
    if (cards) cards.innerHTML = '';
    if (note) note.innerHTML = 'No far-field data yet. In the <b>3D full-wave</b> tab, tick <b>Far field pattern &amp; gain</b> and run the solve; the 3D lobe and polar cuts appear here.';
    stChartA11y(cv, 'Far-field pattern not computed yet.');
    stChartA11y(pol, 'Far-field polar cuts not computed yet.');
    [cv, pol].forEach(c => { if (!c) return; const g = c.getContext('2d'); const W = c.clientWidth || 500, H = c.clientHeight || 300; c.width = W; c.height = H; g.fillStyle = '#0c1017'; g.fillRect(0, 0, W, H); g.fillStyle = '#8c98ab'; g.font = '13px Segoe UI, Arial'; g.textAlign = 'center'; g.fillText('Far field not computed', W / 2, H / 2); });
    return;
  }
  if (typeof SimVizRadiation === 'undefined') return;
  const { entry } = got;
  try {
    const ff = SimVizRadiation.normalizeFarField(entry);
    if (cv && SimVizRadiation.drawPattern3D) { try { SimVizRadiation.drawPattern3D(cv, ff, { phase: 0.6 }); } catch (e) { /* ignore */ } }
    if (pol && SimVizRadiation.drawPolarCuts) { try { SimVizRadiation.drawPolarCuts(pol, { ff, planes: ['ePlane', 'hPlane'], title: 'Far-field cuts' }); } catch (e) { /* ignore */ } }
    const met = SimVizRadiation.radiationMetrics ? SimVizRadiation.radiationMetrics(ff) : {};
    const card = (v, u, l, s) => `<div class="st-card"><b>${v}<small>${u}</small></b><span class="lbl">${l}</span><span class="sub">${stEsc(s || '')}</span></div>`;
    if (cards) cards.innerHTML = card(stF(met.peakDirectivityDbi, 2), ' dBi', 'peak directivity', `θ ${stF(met.peakThetaDeg, 0)}°, φ ${stF(met.peakPhiDeg, 0)}°`) +
      card(stF(met.hpbwEPlaneDeg, 1), '°', 'E-plane HPBW', '') + card(stF(met.hpbwHPlaneDeg, 1), '°', 'H-plane HPBW', '') +
      card(stF(met.frontToBackDb, 1), ' dB', 'front-to-back', '');
    const at = `at ${stF(entry.frequencyGHz, 3)} GHz`;
    stChartA11y(cv, `3D far-field pattern ${at}: peak directivity ${stF(met.peakDirectivityDbi, 2)} dBi at theta ${stF(met.peakThetaDeg, 0)} degrees, phi ${stF(met.peakPhiDeg, 0)} degrees, front-to-back ${stF(met.frontToBackDb, 1)} dB.`);
    stChartA11y(pol, `Polar far-field cuts ${at}: E-plane half-power beamwidth ${stF(met.hpbwEPlaneDeg, 1)} degrees, H-plane ${stF(met.hpbwHPlaneDeg, 1)} degrees, peak ${stF(met.peakDirectivityDbi, 2)} dBi.`);
  } catch (e) {
    if (note) note.textContent = 'Radiation visualisation failed: ' + (e.message || e);
  }
  if (note) note.textContent = `Far field at ${stF(entry.frequencyGHz, 3)} GHz from the 3D full-wave solve. Ridge/co-polar pattern is coloured by gain; the polar panel shows the E-plane and H-plane cuts.`;
}

// ---------- stackup preview + calculator ----------
function stRenderStackMini() {
  const cv = stEl('stStackMini');
  if (!cv) return;
  let stack; try { stack = stSelectedStack(); } catch (e) { return; }
  const layers = stack.layers || [];
  cv.setAttribute('aria-label', 'Stackup preview: ' + (stack.name || 'selected build') + ', ' + layers.length + ' layers');
  const total = layers.reduce((a, l) => a + (+l.t || 0), 0) || 1;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = Math.max(200, Math.round(cv.clientWidth || 240)), H = Math.max(120, Math.round(cv.clientHeight || 190));
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = '#0c1017'; g.fillRect(0, 0, W, H);
  const padT = 10, padB = 10, left = 12, right = 92;
  const scale = (H - padT - padB) / total;
  let y = padT;
  for (const l of layers) {
    const h = Math.max(2, (+l.t || 0) * scale);
    if (l.kind === 'copper') g.fillStyle = '#c9772e';
    else if (l.kind === 'core') g.fillStyle = '#3d6d8c';
    else g.fillStyle = '#4f7f5a';
    g.fillRect(left, y, W - left - right, h);
    g.strokeStyle = '#0c1017'; g.lineWidth = 0.7; g.strokeRect(left, y, W - left - right, h);
    if (h > 9) {
      g.fillStyle = '#dbe3ef'; g.font = '9px Segoe UI, Arial'; g.textAlign = 'left'; g.textBaseline = 'middle';
      const lbl = l.kind === 'copper' ? (l.name || 'Cu') + ' · ' + stF(l.t, 3) : (l.material || l.kind) + ' · ' + stF(l.t, 3);
      g.fillText(lbl, left + 4, y + h / 2, W - left - right - 8);
    }
    g.fillStyle = '#8c98ab'; g.font = '9px ui-monospace, monospace'; g.textAlign = 'left'; g.textBaseline = 'middle';
    g.fillText(l.kind === 'copper' ? stF(l.t, 3) + ' mm' : (l.er != null ? 'εr ' + stF(l.er, 2) : ''), W - right + 6, y + h / 2);
    y += h;
  }
}

// ---------- calculator (card wiring lives in sim-calc-cards.js) ----------
function stCalcVarRowEls() { return stCards.vars.rowEls(); }
function stCalcVarReadRows() { return stCards.vars.readRows(); }
function stCalcVarRowNode(r) { return stCards.vars.rowNode(r); }
function stCalcVarWriteRows(rows) { stCards.vars.writeRows(rows); }
function stCalcVarText() { return stCards.vars.text(); }
function stCalcVarsState() { return stCards.vars.state(); }
function stCalcVarSync(editedInput) { return stCards.vars.sync(editedInput); }
function stCalcVarAdd() { stCards.vars.add(); }
function stCalcVarRemove(rowEl) { stCards.vars.remove(rowEl); }
function stCalcVarSweepFill(bounds) { return stCards.vars.sweepFill(bounds); }
function stCalcShowGroup(id, persist) { return stCards.groups.show(id, persist); }
function stCalcValidateFields() { stCards.vars.validateFields(); }
// Evaluate a calculator field that may hold a number or a safe expression.
function stCalcVal(id, fallback) {
  const el = stEl(id);
  if (!el) return fallback;
  const src = String(el.value == null ? '' : el.value).trim();
  try {
    if (!src) throw new Error('Empty expression');
    const vars = stCalcVarsState().vars;
    const v = (typeof RfCalcVars !== 'undefined' && RfCalcVars.evalField)
      ? RfCalcVars.evalField(src, vars)
      : ((typeof ExprEval !== 'undefined' && ExprEval.evaluate) ? ExprEval.evaluate(src, {}) : +src);
    el.removeAttribute('aria-invalid'); el.title = '';
    return v;
  } catch (e) {
    el.setAttribute('aria-invalid', 'true'); el.title = e.message || String(e);
    throw e;
  }
}
function stCalcErr(id, label, e) {
  const el = stEl(id);
  if (el) el.textContent = label + ': ' + (e && e.message ? e.message : e);
}
// "Analytical calculation" breakdown for a calculator result: steps are plain
// { name, formula, sub, out } records from RfCalcSteps.
function stCalcSteps(name, args) {
  return (typeof RfCalcSteps !== 'undefined' && RfCalcSteps[name]) ? RfCalcSteps[name](args) : [];
}
function stCalcShow(out, text, steps, figure) {
  if (!out) return;
  out.textContent = text;
  if (figure && typeof document !== 'undefined') {
    const fw = document.createElement('div');
    fw.className = 'st-fig-wrap';
    fw.innerHTML = figure;
    out.appendChild(fw);
  }
  if (!steps || !steps.length || typeof document === 'undefined') return;
  const d = document.createElement('details');
  d.className = 'st-steps';
  const sm = document.createElement('summary');
  sm.textContent = 'Analytical calculation';
  d.appendChild(sm);
  const ol = document.createElement('ol');
  ol.className = 'st-steps-list';
  for (const s of steps) {
    const li = document.createElement('li');
    const nm = document.createElement('span'); nm.className = 'st-step-name'; nm.textContent = s.name;
    const fm = document.createElement('code'); fm.className = 'st-step-formula'; fm.textContent = s.formula;
    const sb = document.createElement('code'); sb.className = 'st-step-sub'; sb.textContent = '= ' + s.sub;
    const ov = document.createElement('b'); ov.className = 'st-step-out'; ov.textContent = '= ' + s.out;
    li.appendChild(nm); li.appendChild(document.createTextNode(' ')); li.appendChild(fm);
    li.appendChild(document.createTextNode(' ')); li.appendChild(sb);
    li.appendChild(document.createTextNode(' ')); li.appendChild(ov);
    ol.appendChild(li);
  }
  d.appendChild(ol);
  out.appendChild(d);
}
// ---------- calculator history (session-only; wiring in sim-calc-cards.js) ----------
const ST_CALC_RECALL = {
  vswr: () => stUpdateCalc(true),
  width: () => stCalcWidth(),
  lambda: () => stCalcLambda(),
  patch: () => stCalcPatch(),
  ifa: () => stCalcIfa(),
  qwt: () => stCalcQwt(),
  ms: () => stCalcMs(),
  embedded: () => stCalcEmb(),
  sweep: () => stCalcSweep(),
  varsweep: () => stCalcVarSweep(),
  solve: () => stCalcSolve(),
  field: () => stCalcField(),
};
function stCalcHistStore() { return stCards.hist.store(); }
function stCalcHistFields(ids) { return stCards.hist.fields(ids); }
function stCalcHistRecord(kind, ids, summary) { stCards.hist.record(kind, ids, summary); }
function stRenderCalcHist() { stCards.hist.render(); }
function stCalcHistRecall(index) { stCards.hist.recall(index); }
function stCalcVarRestoreFromHistory(fields) { stCards.hist.restoreVars(fields); }
function stCalcHistClear() { stCards.hist.clear(); }
function stUpdateCalc(record) {
  const inp = stEl('stCalcVswr'), out = stEl('stCalcVswrOut');
  if (inp && out) {
    try {
      const s = stCalcVal('stCalcVswr', NaN);
      if (Number.isFinite(s) && s >= 1) {
        const g = (s - 1) / (s + 1);
        const rl = g > 0 ? -20 * Math.log10(g) : Infinity;
        const ml = -10 * Math.log10(Math.max(1e-12, 1 - g * g));
        stCalcShow(out, `Γ = ${g.toFixed(4)}   RL = ${Number.isFinite(rl) ? rl.toFixed(2) + ' dB' : '∞ dB'}\nmismatch loss = ${ml.toFixed(4)} dB`,
          stCalcSteps('vswrSteps', { vswr: s }));
        if (record === true) stCalcHistRecord('vswr', ['stCalcVswr'], `RL ${Number.isFinite(rl) ? rl.toFixed(2) + ' dB' : '∞ dB'} · Γ ${g.toFixed(4)}`);
      } else out.textContent = 'VSWR must be a number ≥ 1.';
    } catch (e) { stCalcErr('stCalcVswrOut', 'VSWR', e); }
  }
  stUpdateCalcLayers();
}
function stUpdateCalcLayers() {
  const sel = stEl('stCalcLayer');
  if (!sel) return;
  const nums = simDesignCopperNums();
  if (sel.options.length !== nums.length) sel.innerHTML = nums.map(n => `<option value="${n}">${stEsc(simLayerName(n))}</option>`).join('');
}
function stCalcWidth() {
  const out = stEl('stCalcWidthOut');
  if (!out) return;
  if (typeof StackupDesigner === 'undefined' || !StackupDesigner.findWidth) { out.textContent = 'Stackup designer module not loaded.'; return; }
  let z;
  try { z = stCalcVal('stCalcZ', 50); } catch (e) { stCalcErr('stCalcWidthOut', 'Target Z', e); return; }
  if (!(z > 0)) { out.textContent = 'Target Z must be greater than zero.'; return; }
  const layer = +(stEl('stCalcLayer') ? stEl('stCalcLayer').value : 1) || 1;
  try {
    const res = StackupDesigner.findWidth({ stackup: stSelectedStack(), designLayer: layer, targetZ: z });
    if (res && Number.isFinite(+res.widthMm)) {
      stCalcShow(out, `w = ${(+res.widthMm).toFixed(4)} mm\nZ₀ = ${(+res.z0).toFixed(2)} Ω (${res.iterations || '–'} it)`,
        stCalcSteps('widthSteps', { targetZ: z, layer, result: res }));
      stCalcHistRecord('width', ['stCalcZ', 'stCalcLayer'], `w ${stF(res.widthMm, 4)} mm · Z₀ ${stF(res.z0, 2)} Ω`);
    } else out.textContent = 'Could not solve for a width on this layer.';
  } catch (e) { out.textContent = 'Width solve failed: ' + (e.message || e); }
}
function stCalcLambda() {
  const out = stEl('stCalcLambdaOut');
  if (!out) return;
  if (!stLast) { out.textContent = 'Run an analysis first.'; return; }
  const f = stLast.fmax;
  const eps = stLast.epsEff || 1;
  const lam0 = 299792458 / f * 1000;
  const lamG = lam0 / Math.sqrt(eps);
  stCalcShow(out, `free space λ₀ = ${lam0.toFixed(2)} mm\nλg = ${lamG.toFixed(2)} mm (εeff ${eps.toFixed(3)})\nλg/4 = ${(lamG / 4).toFixed(2)} mm`,
    stCalcSteps('wavelengthSteps', { fmaxHz: f, epsEff: eps }));
  stCalcHistRecord('lambda', [], `λg/4 ${stF(lamG / 4, 3)} mm @ ${stF(f / 1e9, 3)} GHz`);
}
function stCalcPatch() {
  const out = stEl('stCalcPatchOut');
  if (!out) return;
  if (typeof RfCalcPatch === 'undefined' || !RfCalcPatch.patchAntenna) { out.textContent = 'Patch calculator module not loaded.'; return; }
  let f0GHz;
  try { f0GHz = stCalcVal('stCalcPatchF', 2.45); } catch (e) { stCalcErr('stCalcPatchOut', 'Frequency', e); return; }
  const layer = +(stEl('stCalcLayer') ? stEl('stCalcLayer').value : 1) || 1;
  let spec;
  try { spec = TraceSim.layerSpec(stSelectedStack(), layer, simCopperCount(), 1); }
  catch (e) { out.textContent = 'Substrate unavailable: ' + (e.message || e); return; }
  if (spec.type !== 'microstrip') { out.textContent = `Patch antenna needs an outer layer (top or bottom); layer ${layer} is an inner stripline layer.`; return; }
  try {
    const r = RfCalcPatch.patchAntenna({ f0GHz, er: spec.er, hMm: spec.h });
    const fig = typeof RfCalcDiagram !== 'undefined' ? RfCalcDiagram.patchTopView(r) : '';
    stCalcShow(out, `W ${stF(r.Wmm, 3)}  L ${stF(r.Lmm, 3)} mm\n` +
      `εeff ${stF(r.epsEff, 3)}  ΔL ${stF(r.dLmm, 3)} mm\n` +
      `Rin ${stF(r.rinOhm, 1)} Ω  BW ${stF(r.bwPct, 2)} %\n` +
      `λ0 ${stF(r.lambda0Mm, 2)}  λg ${stF(r.lambdaGmm, 2)} mm\n` +
      `εr ${stF(spec.er, 2)}, h ${stF(spec.h, 3)} mm (L${layer})`,
      stCalcSteps('patchSteps', { f0GHz, er: spec.er, hMm: spec.h, result: r }), fig);
    stCalcHistRecord('patch', ['stCalcPatchF', 'stCalcLayer'], `W ${stF(r.Wmm, 3)} · L ${stF(r.Lmm, 3)} mm`);
  } catch (e) { out.textContent = 'Patch solve failed: ' + (e.message || e); }
}

function stCalcIfa() {
  const out = stEl('stCalcIfaOut');
  if (!out) return;
  if (typeof RfCalcIfa === 'undefined' || !RfCalcIfa.ifaAntenna) { out.textContent = 'IFA calculator module not loaded.'; return; }
  let f0GHz, traceWidthMm, heightMm;
  try {
    f0GHz = stCalcVal('stCalcIfaF', 2.45);
    traceWidthMm = stCalcVal('stCalcIfaWt', 1);
    heightMm = stCalcVal('stCalcIfaH', 3);
  } catch (e) { stCalcErr('stCalcIfaOut', 'Input', e); return; }
  const layer = +(stEl('stCalcLayer') ? stEl('stCalcLayer').value : 1) || 1;
  let spec;
  try { spec = TraceSim.layerSpec(stSelectedStack(), layer, simCopperCount(), 1); }
  catch (e) { out.textContent = 'Substrate unavailable: ' + (e.message || e); return; }
  if (spec.type !== 'microstrip') { out.textContent = `IFA needs an outer layer (top or bottom); layer ${layer} is an inner stripline layer.`; return; }
  try {
    const r = RfCalcIfa.ifaAntenna({ f0GHz, er: spec.er, hSubMm: spec.h, heightMm, traceWidthMm });
    const fig = typeof RfCalcDiagram !== 'undefined'
      ? RfCalcDiagram.ifaTopView(Object.assign({}, r, { heightMm, traceWidthMm })) : '';
    stCalcShow(out, `L ${stF(r.Lmm, 3)}  feed ${stF(r.feedOffsetMm, 3)} mm\n` +
      `εeff ${stF(r.epsEff, 3)}  radiating ${stF(r.radiatingMm, 3)} mm\n` +
      `cutout ${stF(r.cutoutLengthMm, 2)} × ${stF(r.cutoutWidthMm, 2)} mm\n` +
      `ground ≥ ${stF(r.minGroundMm, 2)} (λ0/2 ${stF(r.recGroundMm, 2)}) mm\n` +
      `λ0 ${stF(r.lambda0Mm, 2)}  H/λ0 ${stF(r.heightOverLambda, 4)}\n` +
      `εr ${stF(spec.er, 2)}, h ${stF(spec.h, 3)} mm (L${layer})`,
      stCalcSteps('ifaSteps', { f0GHz, er: spec.er, hSubMm: spec.h, heightMm, traceWidthMm, result: r }), fig);
    stCalcHistRecord('ifa', ['stCalcIfaF', 'stCalcIfaWt', 'stCalcIfaH', 'stCalcLayer'], `L ${stF(r.Lmm, 3)} · feed ${stF(r.feedOffsetMm, 3)} mm`);
  } catch (e) { out.textContent = 'IFA solve failed: ' + (e.message || e); }
}

function stCalcQwt() {
  const out = stEl('stCalcQwtOut');
  if (!out) return;
  if (typeof RfCalcQwt === 'undefined' || !RfCalcQwt.quarterWave) { out.textContent = 'Quarter-wave calculator module not loaded.'; return; }
  let zSource, zLoad, f0GHz;
  try {
    zSource = stCalcVal('stCalcQwtZ1', 50);
    zLoad = stCalcVal('stCalcQwtZ2', 200);
    f0GHz = stCalcVal('stCalcQwtF', 2.45);
  } catch (e) { stCalcErr('stCalcQwtOut', 'Input', e); return; }
  const layer = +(stEl('stCalcLayer') ? stEl('stCalcLayer').value : 1) || 1;
  let spec;
  try { spec = TraceSim.layerSpec(stSelectedStack(), layer, simCopperCount(), 1); }
  catch (e) { out.textContent = 'Substrate unavailable: ' + (e.message || e); return; }
  if (spec.type !== 'microstrip') { out.textContent = `Quarter-wave match needs an outer layer (top or bottom); layer ${layer} is an inner stripline layer.`; return; }
  try {
    const r = RfCalcQwt.quarterWave({ zSource, zLoad, f0GHz, er: spec.er, hMm: spec.h });
    stCalcShow(out, `Zt ${stF(r.zt, 2)} Ω  Γ₀ ${stF(Math.abs(r.gamma0), 3)} (RL ${Number.isFinite(r.rl0Db) ? stF(r.rl0Db, 2) + ' dB' : '∞ dB'})\n` +
      `W1 ${stF(r.wSourceMm, 3)}  Wt ${stF(r.wTransMm, 3)}  W2 ${stF(r.wLoadMm, 3)} mm\n` +
      `ℓ ${stF(r.lengthMm, 3)} mm (${stF(r.lengthMil, 1)} mil)\n` +
      `εeff ${stF(r.epsEff, 3)}  λg ${stF(r.lambdaGMm, 2)} mm\n` +
      `εr ${stF(spec.er, 2)}, h ${stF(spec.h, 3)} mm (L${layer})`,
      stCalcSteps('qwtSteps', { zSource, zLoad, f0GHz, er: spec.er, hMm: spec.h, result: r }));
    stCalcHistRecord('qwt', ['stCalcQwtZ1', 'stCalcQwtZ2', 'stCalcQwtF', 'stCalcLayer'], `Zt ${stF(r.zt, 2)} Ω · ℓ ${stF(r.lengthMm, 3)} mm`);
  } catch (e) { out.textContent = 'Quarter-wave solve failed: ' + (e.message || e); }
}

function stCalcMs() {
  const out = stEl('stCalcMsOut');
  if (!out) return;
  if (typeof RfCalcMicrostrip === 'undefined' || !RfCalcMicrostrip.fromWidth) { out.textContent = 'Microstrip calculator module not loaded.'; return; }
  let widthMm, f0GHz;
  try {
    widthMm = stCalcVal('stCalcMsW', 1.112);
    f0GHz = stCalcVal('stCalcMsF', 2.45);
  } catch (e) { stCalcErr('stCalcMsOut', 'Input', e); return; }
  const layer = +(stEl('stCalcLayer') ? stEl('stCalcLayer').value : 1) || 1;
  let spec;
  try { spec = TraceSim.layerSpec(stSelectedStack(), layer, simCopperCount(), 1); }
  catch (e) { out.textContent = 'Substrate unavailable: ' + (e.message || e); return; }
  if (spec.type !== 'microstrip') { out.textContent = `Microstrip design needs an outer layer (top or bottom); layer ${layer} is an inner stripline layer.`; return; }
  try {
    const r = RfCalcMicrostrip.fromWidth({ widthMm, f0GHz, er: spec.er, hMm: spec.h });
    stCalcShow(out, `Z₀ ${stF(r.z0, 2)} Ω  εeff ${stF(r.epsEff, 3)}\n` +
      `λ0 ${stF(r.lambda0Mm, 2)}  λg ${stF(r.lambdaGMm, 2)} mm\n` +
      `λg/4 ${stF(r.quarterMm, 3)} mm (${stF(r.quarterMil, 1)} mil)\n` +
      `w/h ${stF(r.uOverH, 3)}  ·  εr ${stF(spec.er, 2)}, h ${stF(spec.h, 3)} mm (L${layer})`,
      stCalcSteps('msSteps', { widthMm, f0GHz, er: spec.er, hMm: spec.h, result: r }));
    stCalcHistRecord('ms', ['stCalcMsW', 'stCalcMsF', 'stCalcLayer'], `Z₀ ${stF(r.z0, 2)} Ω · εeff ${stF(r.epsEff, 3)}`);
  } catch (e) { out.textContent = 'Microstrip solve failed: ' + (e.message || e); }
}

function stCalcEmb() {
  const out = stEl('stCalcEmbOut');
  if (!out) return;
  stSetCalcNotice('microstrip', null);
  if (typeof RfCalcEmbedded === 'undefined' || !RfCalcEmbedded.embeddedMicrostrip) { out.textContent = 'Covered microstrip module not loaded.'; return; }
  let widthMm, coverMm, erCover, f0GHz;
  try {
    widthMm = stCalcVal('stCalcEmbW', 0.5);
    coverMm = stCalcVal('stCalcEmbH2', 0.05);
    erCover = stCalcVal('stCalcEmbEr2', 3.4);
    f0GHz = stCalcVal('stCalcMsF', 2.45);
  } catch (e) { stCalcErr('stCalcEmbOut', 'Input', e); return; }
  const layer = +(stEl('stCalcLayer') ? stEl('stCalcLayer').value : 1) || 1;
  let spec;
  try { spec = TraceSim.layerSpec(stSelectedStack(), layer, simCopperCount(), 1); }
  catch (e) { out.textContent = 'Substrate unavailable: ' + (e.message || e); return; }
  if (spec.type !== 'microstrip') { out.textContent = `Covered microstrip needs an outer layer (top or bottom); layer ${layer} is an inner stripline layer.`; return; }
  try {
    const r = RfCalcEmbedded.embeddedMicrostrip({ widthMm, hMm: spec.h, coverMm, er: spec.er, erCover, f0GHz });
    stCalcShow(out, `Z₀ ${stF(r.z0, 2)} Ω (open ${stF(r.z0Open, 2)} Ω)\n` +
      `εeff ${stF(r.epsEff, 3)} (open ${stF(r.epsEffOpen, 3)}), α ${stF(r.alpha, 4)}\n` +
      `λ0 ${stF(r.lambda0Mm, 2)}  λg ${stF(r.lambdaGMm, 2)} mm\n` +
      `h₂/h ${stF(r.h2OverH, 3)}  ·  εr ${stF(spec.er, 2)}, h ${stF(spec.h, 3)} mm (L${layer}), cover εr ${stF(r.erCover, 2)}`,
      stCalcSteps('embeddedSteps', { widthMm, coverMm, erCover, f0GHz, er: spec.er, hMm: spec.h, result: r }));
    if (r.warning && typeof SimNotices !== 'undefined') {
      // Keyed by the two permittivities that trigger the >50% warning: changing
      // either value makes the dismissed warning appear again.
      const n = SimNotices.calcNotice('embedded', 'Covered microstrip', r.warning, `${stF(spec.er, 3)}|${stF(r.erCover, 3)}`);
      if (n) stSetCalcNotice('microstrip', n);
    }
    stCalcHistRecord('embedded', ['stCalcEmbW', 'stCalcEmbH2', 'stCalcEmbEr2', 'stCalcMsF', 'stCalcLayer'], `Z₀ ${stF(r.z0, 2)} Ω · εeff ${stF(r.epsEff, 3)}`);
  } catch (e) { out.textContent = 'Covered microstrip solve failed: ' + (e.message || e); }
}

function stCalcSweep() {
  const out = stEl('stCalcSweepOut');
  if (!out) return;
  if (typeof RfCalcSweep === 'undefined' || !RfCalcSweep.sweepTargets || !RfCalcSweep.chartSvg) {
    out.textContent = 'Sweep calculator module not loaded.'; return;
  }
  out.textContent = '';
  let f0GHz;
  try { f0GHz = stCalcVal('stCalcMsF', 2.45); } catch (e) { stCalcErr('stCalcSweepOut', 'Frequency', e); return; }
  const layer = +(stEl('stCalcLayer') ? stEl('stCalcLayer').value : 1) || 1;
  let spec;
  try { spec = TraceSim.layerSpec(stSelectedStack(), layer, simCopperCount(), 1); }
  catch (e) { out.textContent = 'Substrate unavailable: ' + (e.message || e); return; }
  if (spec.type !== 'microstrip') { out.textContent = `Width sweep needs an outer layer (top or bottom); layer ${layer} is an inner stripline layer.`; return; }
  try {
    const rows = RfCalcSweep.sweepTargets({ er: spec.er, hMm: spec.h, f0GHz });
    const curve = RfCalcSweep.sweepCurve({ er: spec.er, hMm: spec.h, f0GHz, zMin: 25, zMax: 150, n: 41 });
    const tbl = document.createElement('table');
    tbl.className = 'st-sweep-table';
    const head = tbl.insertRow();
    for (const h of ['Z₀ Ω', 'W mm', 'w/h', 'εeff', 'λg mm', 'λg/4 mm']) {
      const th = document.createElement('th'); th.textContent = h; head.appendChild(th);
    }
    for (const r of rows) {
      const tr = tbl.insertRow();
      const cells = [r.targetZ.toFixed(0), r.widthMm.toFixed(3), r.wOverH.toFixed(3),
        r.epsEff.toFixed(3), r.lambdaGMm.toFixed(2), r.quarterMm.toFixed(2)];
      for (const v of cells) { tr.insertCell().textContent = v; }
    }
    out.appendChild(tbl);
    const chart = document.createElement('div');
    chart.innerHTML = RfCalcSweep.chartSvg({ curve });
    out.appendChild(chart);
    const note = document.createElement('div');
    note.className = 'st-mini-note';
    note.textContent = `εr ${spec.er}, h ${spec.h} mm (L${layer}), f₀ ${f0GHz} GHz`;
    out.appendChild(note);
    stCalcHistRecord('sweep', ['stCalcMsF', 'stCalcLayer'], `${rows.length} targets ${rows[0].targetZ}–${rows[rows.length - 1].targetZ} Ω @ ${stF(f0GHz, 3)} GHz`);
  } catch (e) { out.textContent = 'Width sweep failed: ' + (e.message || e); }
}

function stCalcVarSweep() {
  const out = stEl('stCalcVarSweepOut');
  if (!out) return;
  if (typeof RfCalcVarSweep === 'undefined' || !RfCalcVarSweep.sweepVariation) {
    out.textContent = 'Variable sweep module not loaded.'; return;
  }
  out.textContent = '';
  const nameEl = stEl('stCalcVarSweepName');
  const rawName = String(nameEl ? nameEl.value == null ? '' : nameEl.value : '').trim();
  let from, to, n, widthMm, f0GHz;
  try {
    from = stCalcVal('stCalcVarSweepMin', 0.8);
    to = stCalcVal('stCalcVarSweepMax', 2.0);
    n = stCalcVal('stCalcVarSweepN', 13);
    widthMm = stCalcVal('stCalcMsW', 1.112);
    f0GHz = stCalcVal('stCalcMsF', 2.45);
  } catch (e) { stCalcErr('stCalcVarSweepOut', 'Input', e); return; }
  const layer = +(stEl('stCalcLayer') ? stEl('stCalcLayer').value : 1) || 1;
  let spec;
  try { spec = TraceSim.layerSpec(stSelectedStack(), layer, simCopperCount(), 1); }
  catch (e) { out.textContent = 'Substrate unavailable: ' + (e.message || e); return; }
  if (spec.type !== 'microstrip') { out.textContent = `Variable sweep needs an outer layer (top or bottom); layer ${layer} is an inner stripline layer.`; return; }
  try {
    const canon = RfCalcVarSweep.normalizeName(rawName);
    let rows;
    if (canon) {
      rows = RfCalcVarSweep.sweepVariation({ name: canon, from, to, n, er: spec.er, hMm: spec.h, widthMm, f0GHz });
    } else {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(rawName)) throw new Error('Enter a variable name such as h, er, w, f0, or a name from the Variables table.');
      const vars = stCalcVarsState().vars;
      const wEl = stEl('stCalcMsW'), fEl = stEl('stCalcMsF');
      const wSrc = String(wEl && wEl.value != null ? wEl.value : '').trim();
      const fSrc = String(fEl && fEl.value != null ? fEl.value : '').trim();
      const ref = new RegExp('(^|[^A-Za-z0-9_])' + rawName + '([^A-Za-z0-9_]|$)');
      const used = Object.prototype.hasOwnProperty.call(vars, rawName) || ref.test(wSrc) || ref.test(fSrc);
      if (!used) throw new Error(`Variable "${rawName}" is not used by the W or f₀ field, nor defined in Variables.`);
      if (!wSrc || !fSrc) throw new Error('The microstrip width and frequency fields must both hold values.');
      const values = RfCalcVarSweep.sampleValues(from, to, n);
      rows = values.map(v => {
        const vv = Object.assign({}, vars); vv[rawName] = v;
        const w = RfCalcVars.evalField(wSrc, vv);
        const f = RfCalcVars.evalField(fSrc, vv);
        return RfCalcVarSweep.rowFor({ value: v, widthMm: w, f0GHz: f, er: spec.er, hMm: spec.h });
      });
    }
    const label = canon ? RfCalcVarSweep.labelFor(canon) : rawName;
    const tbl = document.createElement('table');
    tbl.className = 'st-sweep-table';
    const head = tbl.insertRow();
    for (const h of [label, 'W mm', 'Z₀ Ω', 'εeff', 'λg mm', 'λg/4 mm']) {
      const th = document.createElement('th'); th.textContent = h; head.appendChild(th);
    }
    for (const r of rows) {
      const tr = tbl.insertRow();
      const cells = [r.value.toFixed(canon === 'er' ? 2 : 3), r.widthMm.toFixed(3), r.z0.toFixed(2),
        r.epsEff.toFixed(3), r.lambdaGMm.toFixed(2), r.quarterMm.toFixed(2)];
      for (const v of cells) tr.insertCell().textContent = v;
    }
    out.appendChild(tbl);
    const chart = document.createElement('div');
    chart.innerHTML = RfCalcVarSweep.chartSvg({ rows, name: canon || rawName, label });
    out.appendChild(chart);
    const note = document.createElement('div');
    note.className = 'st-mini-note';
    note.textContent = `Swept ${label} from ${stF(from, 2)} to ${stF(to, 2)} in ${rows.length} points · εr ${stF(spec.er, 2)}, h ${stF(spec.h, 3)} mm, W ${stF(widthMm, 3)} mm, f₀ ${stF(f0GHz, 3)} GHz (L${layer})`;
    out.appendChild(note);
    const zs = rows.map(r => r.z0);
    stCalcHistRecord('varsweep', ['stCalcVarSweepName', 'stCalcVarSweepMin', 'stCalcVarSweepMax', 'stCalcVarSweepN', 'stCalcMsW', 'stCalcMsF', 'stCalcLayer'],
      `${label} ${stF(from, 2)}–${stF(to, 2)} · Z₀ ${stF(Math.min(...zs), 1)}–${stF(Math.max(...zs), 1)} Ω`);
  } catch (e) { out.textContent = 'Variable sweep failed: ' + (e.message || e); }
}

function stCalcSolve() {
  const out = stEl('stCalcSolveOut');
  if (!out) return;
  if (typeof RfCalcSolve === 'undefined' || !RfCalcSolve.solveTarget) {
    out.textContent = 'Constraint solver module not loaded.'; return;
  }
  let targetZ, widthMm, f0GHz;
  try {
    targetZ = stCalcVal('stCalcSolveZ', 50);
    widthMm = stCalcVal('stCalcMsW', 1.112);
    f0GHz = stCalcVal('stCalcMsF', 2.45);
  } catch (e) { stCalcErr('stCalcSolveOut', 'Input', e); return; }
  const layer = +(stEl('stCalcLayer') ? stEl('stCalcLayer').value : 1) || 1;
  let spec;
  try { spec = TraceSim.layerSpec(stSelectedStack(), layer, simCopperCount(), 1); }
  catch (e) { out.textContent = 'Substrate unavailable: ' + (e.message || e); return; }
  if (spec.type !== 'microstrip') { out.textContent = `The solver needs an outer layer (top or bottom); layer ${layer} is an inner stripline layer.`; return; }
  const variable = stEl('stCalcSolveVar') ? stEl('stCalcSolveVar').value : 'w';
  let r;
  try {
    r = RfCalcSolve.solveTarget({ variable, targetZ0: targetZ, er: spec.er, hMm: spec.h, widthMm, f0GHz });
  } catch (e) { out.textContent = 'Solve failed: ' + (e.message || e); return; }
  const fixed = r.variable === 'w'
    ? `h ${stF(spec.h, 3)} mm (L${layer})`
    : `W ${stF(r.widthMm, 4)} mm`;
  out.textContent = `${r.variable === 'w' ? 'W' : 'h'} = ${stF(r.value, 4)} mm → Z₀ ${stF(r.z0, 3)} Ω` +
    ` (target ${stF(r.targetZ0, 2)} Ω, error ${stF(r.errorOhm, 4)} Ω)\n` +
    `εeff ${stF(r.epsEff, 4)} · λg ${stF(r.lambdaGMm, 3)} mm · λg/4 ${stF(r.quarterMm, 3)} mm\n` +
    `Bracket ${stF(r.bracket[0], 3)}–${stF(r.bracket[1], 3)} mm · ${r.iterations} iterations · ${r.converged ? 'converged' : 'not converged'}\n` +
    `Fixed: ${fixed} · εr ${stF(spec.er, 2)} · f₀ ${stF(f0GHz, 3)} GHz`;
  stCalcHistRecord('solve', ['stCalcSolveZ', 'stCalcSolveVar', 'stCalcMsW', 'stCalcMsF', 'stCalcLayer'],
    `${r.variable === 'w' ? 'W' : 'h'} ${stF(r.value, 3)} mm · Z₀ ${stF(r.z0, 2)} Ω (${r.iterations} it)`);
}

function stCalcField() {
  const out = stEl('stCalcFieldOut');
  if (!out) return;
  if (typeof RfCalcField === 'undefined' || !RfCalcField.computeView) {
    out.textContent = 'Field view module not loaded.'; return;
  }
  let widthMm, f0GHz, gapMm, gwMm;
  try {
    widthMm = stCalcVal('stCalcMsW', 1.112);
    f0GHz = stCalcVal('stCalcMsF', 2.45);
    gapMm = stCalcVal('stCalcFieldGap', 0.2);
    gwMm = stCalcVal('stCalcFieldGw', 1.2);
  } catch (e) { stCalcErr('stCalcFieldOut', 'Input', e); return; }
  const layer = +(stEl('stCalcLayer') ? stEl('stCalcLayer').value : 1) || 1;
  let spec;
  try { spec = TraceSim.layerSpec(stSelectedStack(), layer, simCopperCount(), 1); }
  catch (e) { out.textContent = 'Substrate unavailable: ' + (e.message || e); return; }
  const lineType = stEl('stCalcFieldType') ? stEl('stCalcFieldType').value : 'microstrip';
  const thicknessMm = (Number.isFinite(+spec.t) && +spec.t > 0) ? +spec.t : 0.035;
  const viewOpts = { lineType, widthMm, f0GHz, gapMm, gwMm, thicknessMm, quality: 0.6 };
  if (lineType === 'stripline') {
    if (spec.type !== 'stripline') {
      out.textContent = `Stripline field view needs an inner layer between two reference planes; layer ${layer} is an outer layer.`; return;
    }
    viewOpts.hMm = spec.hAbove + spec.hBelow;
    viewOpts.hAboveMm = spec.hAbove;
    viewOpts.hBelowMm = spec.hBelow;
    viewOpts.er = spec.er;
    viewOpts.erAbove = spec.erAbove;
    viewOpts.erBelow = spec.erBelow;
  } else {
    if (spec.type !== 'microstrip') {
      out.textContent = `${lineType === 'covered-microstrip' ? 'Covered microstrip' : 'Field view'} needs an outer layer (top or bottom); layer ${layer} is an inner stripline layer.`; return;
    }
    viewOpts.hMm = spec.h;
    viewOpts.er = spec.er;
    if (lineType === 'covered-microstrip') {
      try {
        if (spec.mask && spec.mask.t > 0) {
          viewOpts.coverMm = spec.mask.t; viewOpts.coverEr = spec.mask.er;
        } else {
          viewOpts.coverMm = stCalcVal('stCalcEmbH2', 0.05);
          viewOpts.coverEr = stCalcVal('stCalcEmbEr2', 3.4);
        }
      } catch (e) { stCalcErr('stCalcFieldOut', 'Cover', e); return; }
    }
  }
  let view;
  try {
    view = RfCalcField.computeView(viewOpts);
  } catch (e) { out.textContent = 'Field view failed: ' + (e.message || e); return; }
  out.textContent = '';
  const caption = RfCalcField.caption(view);
  const canvas = document.createElement('canvas');
  canvas.className = 'st-field-canvas';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', caption.split('\n')[0] + ' field magnitude shading and surface-current arrows');
  canvas.tabIndex = 0;
  canvas.title = 'Hover to probe |E| and surface current; focus and use arrow keys (Shift = coarser step).';
  out.appendChild(canvas);
  if (typeof RfCalcFieldView !== 'undefined' && RfCalcFieldView.draw) {
    RfCalcFieldView.draw(canvas, view, { height: 258 });
  }
  const tools = document.createElement('div');
  tools.className = 'st-field-tools';
  const pngBtn = document.createElement('button');
  pngBtn.type = 'button'; pngBtn.id = 'stCalcFieldPng'; pngBtn.textContent = 'Export PNG';
  pngBtn.title = 'Save the solved section, current arrows and caption as a PNG image';
  tools.appendChild(pngBtn);
  const toolNote = document.createElement('span');
  toolNote.className = 'st-mini-note';
  toolNote.textContent = 'Hover the section or focus it and use arrow keys to probe local |E| and Jz (Shift = coarser step).';
  tools.appendChild(toolNote);
  out.appendChild(tools);
  const probeOut = document.createElement('div');
  probeOut.className = 'st-field-probe';
  probeOut.id = 'stCalcFieldProbe';
  probeOut.setAttribute('aria-live', 'polite');
  probeOut.textContent = 'Probe: hover the section or use arrow keys on the canvas.';
  out.appendChild(probeOut);
  const cap = document.createElement('div');
  cap.className = 'st-field-cap';
  cap.textContent = caption;
  out.appendChild(cap);
  stWireFieldProbe(view, canvas, probeOut, pngBtn, caption);
  const kindLabel = view.lineType === 'cpwg' ? 'CPWG'
    : view.lineType === 'covered-microstrip' ? 'Covered microstrip'
      : view.lineType === 'stripline' ? 'Stripline' : 'Microstrip';
  stCalcHistRecord('field',
    ['stCalcFieldType', 'stCalcMsW', 'stCalcMsF', 'stCalcFieldGap', 'stCalcFieldGw', 'stCalcEmbH2', 'stCalcEmbEr2', 'stCalcLayer'],
    `${kindLabel} Z₀ ${stF(view.z0, 1)} Ω · εeff ${stF(view.epsEff, 2)} · field view`);
}

let stFieldProbeState = null;

function stFieldProbeOpts(canvas) {
  const w = Math.max(220, Math.round(canvas.clientWidth || 340));
  return { width: w, height: 258 };
}

// Pointer + keyboard probing and PNG export for the field-view canvas.
function stWireFieldProbe(view, canvas, probeOut, pngBtn, caption) {
  if (typeof RfCalcFieldView === 'undefined' || !RfCalcFieldView.hit) return;
  const state = { view: view, canvas: canvas, probe: null, caption: caption };
  stFieldProbeState = state;
  const b = view.geomBounds;
  const opts = function () { return stFieldProbeOpts(canvas); };
  const render = function () {
    RfCalcFieldView.draw(canvas, view, Object.assign(opts(), { probe: state.probe }));
  };
  const apply = function (px, py) {
    const o = opts();
    const p = RfCalcFieldView.hit(view, o, px, py);
    if (!p.inFace) return;
    state.probe = { xMm: p.xMm, yMm: p.yMm };
    probeOut.textContent = RfCalcField.probeText(p).replace(/\n/g, ' · ');
    render();
  };
  const localPoint = function (ev) {
    const r = canvas.getBoundingClientRect();
    const sx = r.width ? opts().width / r.width : 1, sy = r.height ? 258 / r.height : 1;
    return { x: (ev.clientX - r.left) * sx, y: (ev.clientY - r.top) * sy };
  };
  canvas.addEventListener('pointermove', function (ev) { const q = localPoint(ev); apply(q.x, q.y); });
  canvas.addEventListener('pointerdown', function (ev) { const q = localPoint(ev); apply(q.x, q.y); });
  canvas.addEventListener('keydown', function (ev) {
    const key = ev.key;
    if (key !== 'ArrowLeft' && key !== 'ArrowRight' && key !== 'ArrowUp' && key !== 'ArrowDown' && key !== 'Escape') return;
    ev.preventDefault();
    if (key === 'Escape') {
      state.probe = null;
      probeOut.textContent = 'Probe: hover the section or use arrow keys on the canvas.';
      render();
      return;
    }
    const step = Math.max(view.hMm / 12, 0.01) * (ev.shiftKey ? 3 : 1);
    const cur = state.probe || { xMm: 0, yMm: view.hMm * 0.5 };
    const clampMm = function (v, lo, hi) { return Math.min(hi, Math.max(lo, v)); };
    const x = clampMm(cur.xMm + (key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0), b.x0, b.x1);
    const y = clampMm(cur.yMm + (key === 'ArrowDown' ? -step : key === 'ArrowUp' ? step : 0), b.y0, b.y1);
    const p = RfCalcFieldView.project(view, opts(), x, y);
    apply(p.x, p.y);
  });
  pngBtn.addEventListener('click', function () {
    if (!RfCalcFieldView.drawExport) return;
    const o = opts();
    const lines = [caption];
    if (state.probe) {
      const p = RfCalcField.probeAt(view, state.probe.xMm, state.probe.yMm);
      lines.push(RfCalcField.probeText(p).replace(/\n/g, ' · '));
    }
    const ex = document.createElement('canvas');
    RfCalcFieldView.drawExport(ex, view, { width: 760, height: 440, probe: state.probe }, lines);
    const name = 'camview-field-' + view.lineType + '-' + view.widthMm.toFixed(3).replace('.', 'p') + 'mm.png';
    const save = function (blob) { if (blob) stDownload(name, blob); };
    if (ex.toBlob) ex.toBlob(save, 'image/png'); else if (ex.toDataURL) save(new Blob([ex.toDataURL('image/png')]));
  });
}

// ---------- cut-out isolation ----------
function stUpdateCutInfo() {
  const el = stEl('stCutInfo');
  if (!el) return;
  if (!stCutout) { el.className = 'st-note'; el.textContent = 'Cut out the board around the selected trace, keeping every layer and drill inside the margin — used by the 2D solver and the 3D full-wave model.'; return; }
  const s = stCutout.summary || {};
  el.className = 'st-note ok';
  el.textContent = `Cut-out ${stF(s.rectMm ? (s.rectMm[2] - s.rectMm[0]) : 0, 2)} × ${stF(s.rectMm ? (s.rectMm[3] - s.rectMm[1]) : 0, 2)} mm · ${s.kept} item${s.kept === 1 ? '' : 's'} kept (${s.clipped || 0} clipped, ${s.removed || 0} removed). ` +
    (stSettings.isolate ? 'The cut-out is the active simulation model.' : 'Tick "Simulate the cut-out only" to use it for analysis.');
}
function stApplyCutout() {
  const t = stCurrentTarget();
  const info = stEl('stCutInfo');
  if (!t || t.type === 'region') { if (info) { info.className = 'st-note warn'; info.textContent = 'The cut-out is built around a routed trace or net.'; } return; }
  if (typeof TraceSimCutout === 'undefined') { if (info) info.textContent = 'Cut-out module not loaded.'; return; }
  const margin = +(stEl('stCutMargin') ? stEl('stCutMargin').value : 5);
  if (!(margin > 0)) { if (info) info.textContent = 'Margin must be positive.'; return; }
  try {
    const target = t.type === 'net' ? { net: t.net } : { item: t.item, onlyItem: true };
    const res = TraceSimCutout.isolateTarget(D, target, margin);
    stCutout = res;
    stSettings.isolate = true; stSettings.cutMarginMm = margin; stSave();
    const iso = stEl('stIsolate'); if (iso) iso.checked = true;
    const clr = stEl('stCutClear'); if (clr) clr.disabled = false;
    stUpdateCutInfo();
    if (typeof sim3dClearCache === 'function') sim3dClearCache();
    stDetectLine(); stFieldCompute(true); stLast = null;
    if (typeof window.sim3dInputsChanged === 'function') window.sim3dInputsChanged();
    stStatus('busy', 'Cut-out applied'); stRun2D();
  } catch (e) {
    if (info) { info.className = 'st-note warn'; info.textContent = 'Cut-out failed: ' + (e.message || e); }
  }
}
function stClearCutout() {
  stCutout = null; stSettings.isolate = false; stSave();
  const iso = stEl('stIsolate'); if (iso) iso.checked = false;
  const clr = stEl('stCutClear'); if (clr) clr.disabled = true;
  stUpdateCutInfo();
  if (typeof sim3dClearCache === 'function') sim3dClearCache();
  stDetectLine(); stFieldCompute(true); stLast = null;
  if (typeof window.sim3dInputsChanged === 'function') window.sim3dInputsChanged();
  if (stCurrentTarget() && stCurrentTarget().type !== 'region') stRun2D();
}

// ---------- picking (area / ports) ----------
function stPick(mode, which) {
  if (typeof window.simPickThen !== 'function') return;
  stClose();
  window.simPickThen(mode, (next) => {
    if (mode === 'region') {
      if (next && next.region) {
        try { simBuildTargets({ region: next.region, clearRegion: false }); } catch (e) { /* ignore */ }
      }
    }
    stOpen();
    if (mode === 'port1' || mode === 'port2') {
      setTimeout(() => { stSyncPortsFromState(true); }, 20);
    }
  });
}

// ---------- exports ----------
function stDownload(name, blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}
function stBaseName() { return String((stLast && stLast.net) || 'trace').replace(/[^\w.-]+/g, '_'); }
function stExportS2p() {
  if (!stLast) return;
  stDownload(stBaseName() + '-sim.s2p', new Blob([TraceSim.touchstone(stLast)], { type: 'text/plain;charset=utf-8' }));
}
function stHtmlReport() {
  const r = stLast;
  if (!r) return '';
  const imgs = [];
  const grab = (id) => { const cv = stEl(id); if (cv && cv.width > 1) imgs.push(`<figure><img src="${cv.toDataURL('image/png')}" alt=""></figure>`); };
  // render charts off-screen? Use the current canvases if they have content
  ['stOvMini', 'stBode', 'stSmith', 'stTdr', 'stPolar', 'stLoss', 'stGd'].forEach(grab);
  const cs = (r.crossSections || []).map(c => `<tr><td>L${c.layer}</td><td>${stF(c.widthMm, 3)}</td><td>${stEsc(c.type)}</td><td>${stF(c.h, 3)}</td><td>${stF(c.er, 2)}</td><td>${stF(c.tand, 4)}</td><td>${stF(c.z0, 2)}</td><td>${stF(c.epsEff, 3)}</td><td>${stF(c.delayPsMm, 3)}</td><td>${stF(c.lengthMm, 2)}</td></tr>`).join('');
  const checks = (r.checks || []).map(c => `<li class="${c.level}"><b>${stEsc(c.title)}</b> — ${stEsc(c.text || '')}</li>`).join('');
  return `<!DOCTYPE html><html lang="en"><meta charset="utf-8"><title>${stEsc(stBaseName())} — RF simulation report</title>
<style>body{font:14px/1.5 system-ui,Segoe UI,Arial;margin:28px;background:#0f131a;color:#dbe3ef}h1,h2{color:#f0b429}table{border-collapse:collapse;width:100%;margin:8px 0}td,th{border:1px solid #33405a;padding:5px 7px;font-size:12px;text-align:left}th{background:#1a2230}figure{margin:10px 0}img{max-width:100%;border:1px solid #33405a;border-radius:6px}.cards{display:flex;flex-wrap:wrap;gap:10px;margin:12px 0}.card{flex:1 1 160px;background:#161d2a;border-left:4px solid #4cc2ff;padding:8px 10px}.card b{display:block;font-size:20px}.checks{padding-left:20px}.checks .warn{color:#ffcf6a}.checks .ok{color:#8bd450}</style>
<h1>${stEsc(stBaseName())} — RF simulation report</h1>
<p>${stEsc(r.stackup && r.stackup.name || '')} · port ${stF(r.portZ, 0)} Ω · ${stF(r.fmin / 1e6, 3)} MHz – ${stF(r.fmax / 1e9, 3)} GHz · length ${stF(r.lengthMm, 2)} mm · Z₀ ${stF(r.crossSections && r.crossSections[0] ? r.crossSections[0].z0 : NaN, 2)} Ω · εeff ${stF(r.epsEff, 3)}</p>
<div class="cards"><div class="card"><b>${stF(r.insertionLossDb, 2)} dB</b>insertion loss @ fmax</div><div class="card"><b>${stF(r.returnLossDb, 1)} dB</b>return loss</div><div class="card"><b>${stF(r.delayPs, 1)} ps</b>ideal delay</div><div class="card"><b>${stF(r.crossSections && r.crossSections[0] ? r.crossSections[0].z0 : NaN, 1)} Ω</b>Z₀</div></div>
<h2>Checks</h2><ul class="checks">${checks}</ul>
<h2>Charts</h2>${imgs.join('')}
<h2>Cross-sections</h2><table><thead><tr><th>Layer</th><th>Width mm</th><th>Type</th><th>h mm</th><th>εr</th><th>tanδ</th><th>Z₀ Ω</th><th>εeff</th><th>Delay ps/mm</th><th>Length mm</th></tr></thead><tbody>${cs}</tbody></table>
</html>`;
}
function stExportHtml() {
  if (!stLast) return;
  stDownload(stBaseName() + '-sim-report.html', new Blob([stHtmlReport()], { type: 'text/html;charset=utf-8' }));
}
function stPrintReport() {
  if (!stLast) return;
  const w = window.open('', '_blank');
  if (!w) { stStatus('err', 'The browser blocked the print window; use HTML instead.'); return; }
  w.document.open(); w.document.write(stHtmlReport()); w.document.close();
  setTimeout(() => { try { w.focus(); w.print(); } catch (e) { /* the user can print from the window */ } }, 300);
}
function stExportPng() {
  const sec = document.querySelector('#simStudio .st-sec.on');
  if (!sec) return;
  const cvs = [...sec.querySelectorAll('canvas')].filter(c => c.width > 1 && c.height > 1);
  if (!cvs.length) return;
  const W = 1400, pad = 24;
  const heights = cvs.map(c => Math.round((W - 2 * pad) * c.height / Math.max(1, c.width)));
  const H = pad * 2 + heights.reduce((a, b) => a + b + 14, 0);
  const out = document.createElement('canvas'); out.width = W; out.height = H;
  const g = out.getContext('2d');
  g.fillStyle = '#0f131a'; g.fillRect(0, 0, W, H);
  let y = pad;
  for (let i = 0; i < cvs.length; i++) {
    g.drawImage(cvs[i], pad, y, W - 2 * pad, heights[i]);
    y += heights[i] + 14;
  }
  out.toBlob(b => { if (b) stDownload(stBaseName() + '-' + (stSettings.tab || 'sim') + '.png', b); }, 'image/png');
}

// ---------- wiring ----------
function stWire() {
  const $ = stEl;
  if (typeof rfnWire === 'function') rfnWire();
  // top
  $('stClose').addEventListener('click', stClose);
  $('stSetupToggle').addEventListener('click', () => {
    const dlg = $('simStudio');
    stSheet(!(dlg && dlg.classList.contains('setupOpen')));
  });
  $('stSheetClose').addEventListener('click', () => stSheet(false));
  $('stSheetScrim').addEventListener('click', () => stSheet(false));
  $('simStudio').addEventListener('cancel', e => { e.preventDefault(); stClose(); });
  // the native close event fires after the browser has reset focus to <body>
  $('simStudio').addEventListener('close', () => { if (typeof stDockHide === 'function') stDockHide(); stRestoreOpener(); });
  $('simStudio').addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    const dlg = $('simStudio');
    if (dlg && dlg.classList.contains('setupOpen')) { e.preventDefault(); stSheet(false); }
    // a docked (non-modal) studio gets no native cancel event: Escape closes it here
    else if (dlg && dlg.classList.contains('st-docked') && !e.defaultPrevented) { e.preventDefault(); stClose(); }
  });
  $('stOvChecks').addEventListener('click', e => {
    const x = e.target.closest('.st-notice-x[data-notice-id]');
    if (x) stDismissNotice(x.dataset.noticeId);
  });
  $('stRun').addEventListener('click', stRun2D);
  $('stRun3d').addEventListener('click', () => { stSelectTab('fullwave'); stMove3dPanel(); });
  $('stExportS2p').addEventListener('click', stExportS2p);
  $('stExportHtml').addEventListener('click', stExportHtml);
  $('stExportPng').addEventListener('click', stExportPng);
  $('stPrint').addEventListener('click', stPrintReport);

  // target
  $('stTarget').addEventListener('change', () => {
    const old = $('simTarget');
    if (old) { old.value = $('stTarget').value; if (typeof simUpdateTargetInfo === 'function') simUpdateTargetInfo(); }
    stUpdateTargetCard();
    const t = stCurrentTarget();
    stLast = null;
    if (typeof rfnApplyTarget === 'function' && rfnApplyTarget()) stSaveOpts(stReadOpts());
    if (typeof rfnRender === 'function') rfnRender();
    stDetectLine(); stFieldCompute(true);
    if (t && t.type === 'net' && t.pour) {
      stRenderOverviewPlaceholder(stPourNote(t));
      stStatus('warn', 'Copper pour — pick a signal net');
      return;
    }
    stRenderOverviewPlaceholder(null, !t);
    if (t && t.type !== 'region' && !t.pour) stRun2D();
  });
  $('stPickTrace').addEventListener('click', () => {
    const spec = typeof simTargetSpec === 'function' ? simTargetSpec() : null;
    if (!spec) return;
    stClose();
    stOpen(Object.assign({ clearRegion: true }, spec));
  });
  $('stDrawArea').addEventListener('click', () => stPick('region'));

  // cut-out
  $('stCutMargin').addEventListener('input', () => { stSettings.cutMarginMm = +$('stCutMargin').value || 5; stSave(); });
  $('stCutApply').addEventListener('click', stApplyCutout);
  $('stCutClear').addEventListener('click', stClearCutout);
  $('stIsolate').addEventListener('change', () => {
    if ($('stIsolate').checked && !stCutout) { stApplyCutout(); return; }
    stSettings.isolate = $('stIsolate').checked; stSave(); stUpdateCutInfo();
    stDetectLine(); stFieldCompute(true); stLast = null;
    if (stCurrentTarget() && stCurrentTarget().type !== 'region') stRun2D();
  });

  // stackup
  $('stFab').addEventListener('change', () => {
    simSettings.fab = $('stFab').value; simSaveSettings();
    stFillStacks(simSettings.fab, null);
    try { if ($('simFab')) { simFillFabs(simSettings.fab); } } catch (e) { /* ignore */ }
    stDetectLine(); stFieldCompute(true); stLast = null;
    if (stCurrentTarget() && stCurrentTarget().type !== 'region') stRun2D();
  });
  $('stStack').addEventListener('change', () => {
    const fab = $('stFab').value, id = $('stStack').value, n = simCopperCount();
    simSettings.stackPref = Object.assign({}, simSettings.stackPref, { [fab + ':' + n]: id });
    simSaveSettings();
    try {
      if ($('simFab') && $('simFab').value !== fab) simFillFabs(fab);
      if ($('simStack')) { $('simStack').value = id; }
    } catch (e) { /* ignore */ }
    stUpdateStackInfo();
    stDetectLine(); stFieldCompute(true); stLast = null;
    if (stCurrentTarget() && stCurrentTarget().type !== 'region') stRun2D();
  });
  $('stStackEdit').addEventListener('click', () => {
    if (typeof window.openStackupStudio === 'function') window.openStackupStudio();
    else if (typeof openSimStackEditor === 'function') openSimStackEditor();
  });
  $('stStackEditQuick').addEventListener('click', () => { if (typeof openSimStackEditor === 'function') openSimStackEditor(); });

  // line type
  $('stLineAuto').addEventListener('change', () => {
    stSettings.lineAuto = $('stLineAuto').checked; stSave();
    stDetectLine(); stFieldCompute(true); stLast = null;
    if (stCurrentTarget() && stCurrentTarget().type !== 'region') stRun2D();
  });
  $('stLineType').addEventListener('change', () => {
    stSettings.lineType = $('stLineType').value; stSettings.lineAuto = false;
    if ($('stLineAuto')) $('stLineAuto').checked = false;
    stSave(); stDetectLine(); stFieldCompute(true); stLast = null;
    if (stCurrentTarget() && stCurrentTarget().type !== 'region') stRun2D();
  });
  $('stLineParams').addEventListener('change', () => {
    stSettings.lineParams = stLineParams(); stSave();
    stDetectLine(); stFieldCompute(true); stLast = null;
    if (stCurrentTarget() && stCurrentTarget().type !== 'region') stRun2D();
  });

  // sweep & model
  for (const id of ['stPortZ', 'stTargetZ', 'stTol', 'stFmin', 'stFmax', 'stPoints', 'stRough', 'stTemp', 'stDeembed', 'stGap']) {
    $(id).addEventListener('change', () => {
      const o = stReadOpts(); stSaveOpts(o);
      if ((id === 'stTargetZ' || id === 'stTol') && typeof rfnTargetEdited === 'function') rfnTargetEdited();
      if (stCurrentTarget() && stCurrentTarget().type !== 'region') stRun2D();
    });
  }
  for (const id of ['stCouple', 'stSweepLog', 'stDispersion']) {
    $(id).addEventListener('change', () => {
      const o = stReadOpts(); stSaveOpts(o);
      if (id === 'stCouple') { $('stGap').disabled = !$('stCouple').checked; }
      if (stCurrentTarget() && stCurrentTarget().type !== 'region') { stLast = null; stRun2D(); }
    });
  }

  // ports
  for (const n of ['1', '2']) {
    for (const f of ['X', 'Y', 'Layer', 'Ref', 'Z']) $(`stP${n}${f}`).addEventListener('change', () => stReadPortInputs(n));
    $(`stP${n}Pick`).addEventListener('click', () => stPick(n === '1' ? 'port1' : 'port2'));
  }
  $('stP2On').addEventListener('change', () => stReadPortInputs('2'));
  $('stPortsAuto').addEventListener('click', () => {
    if (typeof simPortsAuto === 'function') simPortsAuto();
    stSyncPortsFromState(true);
  });

  // 3D setup
  for (const id of ['st3dSolver', 'st3dCell', 'st3dAirXy', 'st3dAirBelow', 'st3dAirAbove', 'st3dAccuracy', 'st3dExcite', 'st3dDecay', 'st3dMaxSteps', 'st3dCuts', 'st3dFarField', 'st3dFarFieldFreq']) {
    $(id).addEventListener('change', () => { stPush3dToOld(); stSync3dFromOld(); });
  }

  // tabs
  document.querySelectorAll('#simStudio .st-tab').forEach(b => b.addEventListener('click', () => stSelectTab(b.dataset.stTab)));
  const runsSec = stEl('stSecRuns');
  if (runsSec) {
    runsSec.addEventListener('change', e => {
      const t = e.target;
      if (!t || !t.dataset) return;
      if (t.dataset.runA !== undefined) { stRunSel.a = t.value; stRenderRuns(); }
      else if (t.dataset.runB !== undefined) { stRunSel.b = t.value; stRenderRuns(); }
    });
    runsSec.addEventListener('click', e => {
      if (!e.target || !e.target.closest) return;
      const rr = e.target.closest('[data-run-rerun]');
      if (rr) { stRerunRun(rr.getAttribute('data-run-rerun')); return; }
      const btn = e.target.closest('[data-run-del]');
      if (!btn) return;
      stRuns = SimRunHistory.remove(stRuns, btn.getAttribute('data-run-del'));
      savePrefSetting(ST_RUNS_KEY, JSON.stringify(stRuns));
      stRenderRuns();
    });
    const rerunCancel = stEl('stRerunCancel');
    if (rerunCancel) rerunCancel.addEventListener('click', () => { if (stSimPending) stSimCancel(); });
  }
  document.querySelectorAll('#simStudio .st-tab').forEach(b => b.addEventListener('click', () => stSelectTab(b.dataset.stTab)));
  document.querySelectorAll('#simStudio .st-tab').forEach(b => b.addEventListener('keydown', e => {
    const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
    if (!keys.includes(e.key)) return;
    const all = [...document.querySelectorAll('#simStudio .st-tab:not([hidden])')];
    const i = all.indexOf(b);
    const n = e.key === 'Home' ? all[0] : e.key === 'End' ? all[all.length - 1]
      : all[(i + (e.key === 'ArrowRight' ? 1 : all.length - 1)) % all.length];
    n.focus(); stSelectTab(n.dataset.stTab); e.preventDefault();
  }));

  // fields
  for (const id of ['stFieldQty', 'stFieldEqui', 'stFieldVec', 'stFieldMask']) {
    $(id).addEventListener('change', () => {
      stSettings.fieldQty = $('stFieldQty').value;
      stSettings.fieldEqui = $('stFieldEqui').checked; stSettings.fieldVec = $('stFieldVec').checked; stSettings.fieldMask = $('stFieldMask').checked;
      stSave(); stFieldCompute(true);
    });
  }
  $('stFieldRefresh').addEventListener('click', () => stFieldCompute(true));

  // waveguide
  $('stWgPreset').addEventListener('change', () => {
    const p = ST_WG_PRESETS.find(x => x.id === $('stWgPreset').value);
    if (p) { $('stWgA').value = p.a; $('stWgB').value = p.b; stSettings.wgA = p.a; stSettings.wgB = p.b; stSettings.wgPreset = p.id; stSave(); stRenderWaveguide(); }
  });
  for (const id of ['stWgA', 'stWgB', 'stWgF', 'stWgMode']) {
    $(id).addEventListener('change', () => {
      stSettings.wgA = +$('stWgA').value; stSettings.wgB = +$('stWgB').value; stSettings.wgFreqGHz = +$('stWgF').value;
      stSettings.wgMode = +$('stWgMode').value; stSave(); stRenderWaveguide();
    });
  }
  $('stWgUseLine').addEventListener('click', () => {
    if (!stLast) return;
    $('stWgF').value = +(stLast.fmax / 1e9).toFixed(3);
    stSettings.wgFreqGHz = +$('stWgF').value; stSave(); stRenderWaveguide();
  });

  // calculator
  $('stCalcVarAdd').addEventListener('click', stCalcVarAdd);
  $('stCalcVarRows').addEventListener('input', e => {
    const t = e.target;
    if (t && t.closest && t.closest('.st-var-row')) stCalcVarSync(t);
  });
  $('stCalcVarRows').addEventListener('click', e => {
    const b = e.target && e.target.closest ? e.target.closest('.st-var-del') : null;
    if (b) stCalcVarRemove(b.closest('.st-var-row'));
  });
  $('stCalcVarSweepName').addEventListener('change', () => stCalcVarSweepFill());
  $('stCalcPick').addEventListener('change', () => stCalcShowGroup($('stCalcPick').value));
  $('stCalcVswr').addEventListener('input', () => stUpdateCalc());
  $('stCalcVswr').addEventListener('change', () => stUpdateCalc(true));
  $('stCalcWidth').addEventListener('click', stCalcWidth);
  $('stCalcLambda').addEventListener('click', stCalcLambda);
  $('stCalcPatch').addEventListener('click', stCalcPatch);
  $('stCalcIfa').addEventListener('click', stCalcIfa);
  $('stCalcQwt').addEventListener('click', stCalcQwt);
  $('stCalcMs').addEventListener('click', stCalcMs);
  $('stCalcEmb').addEventListener('click', stCalcEmb);
  $('stCalcSweep').addEventListener('click', stCalcSweep);
  $('stCalcVarSweep').addEventListener('click', stCalcVarSweep);
  $('stCalcSolve').addEventListener('click', stCalcSolve);
  $('stCalcField').addEventListener('click', stCalcField);
  $('stCalcLayer').addEventListener('change', () => { /* value read on click */ });
  $('stCalcHistClear').addEventListener('click', stCalcHistClear);
  $('stCalcHistList').addEventListener('click', e => {
    const b = e.target && e.target.closest ? e.target.closest('.st-hist-item') : null;
    if (b && $('stCalcHistList').contains(b)) stCalcHistRecall(+b.dataset.histIndex);
  });

  // actions
  $('stBatchBtn').addEventListener('click', () => { if (typeof rfcCheckAll === 'function') rfcCheckAll(); });
}
function stRenderOverviewPlaceholder(note, empty) {
  const title = stEl('stOvTitle'), sub = stEl('stOvSub'), cards = stEl('stOvCards'), checks = stEl('stOvChecks');
  if (title) title.textContent = note ? 'Not a transmission line' : empty ? 'No target yet' : 'Analysing…';
  if (sub) sub.textContent = note || (empty ? 'Add the nets that carry RF signals under RF nets, with the impedance each must meet, then pick one to analyse.' : '') || 'Pick a trace or net and press Run analysis. The studio solves the 2D cross-section from the real Gerber geometry and your stackup.';
  if (cards) cards.innerHTML = '';
  if (checks) checks.innerHTML = '';
  const badge = stEl('stVerdictBadge'), vtext = stEl('stVerdictText'), stats = stEl('stRailStats');
  if (badge) { badge.className = 'badge none'; badge.textContent = 'NO RESULT'; }
  if (vtext) vtext.textContent = '';
  if (stats) stats.innerHTML = '';
  stRenderNotices();
  const cv = stEl('stOvMini');
  if (cv) {
    const g = cv.getContext('2d');
    cv.width = cv.clientWidth || 400; cv.height = cv.clientHeight || 260;
    if (g) { g.fillStyle = '#0c1017'; g.fillRect(0, 0, cv.width, cv.height); }
  }
}

// ---------- init ----------
let stInited = false;
function stInit() {
  if (stInited) return;
  stInited = true;
  const host = document.body;
  if (!stEl('simStudio')) {
    const wrap = document.createElement('div');
    wrap.innerHTML = stMarkup();
    host.appendChild(wrap.firstElementChild);
  }
  stFillLineTypes();
  stWire();
  stCalcVarWriteRows(stSettings.calcVars);
  stCalcVarsState();
  stRenderCalcHist();
  stWireTabSemantics();
  window.stOpenStudio = stOpen;
  window.stOpenStudioTab = function (pref, tab) {
    stOpen(pref);
    if (tab) setTimeout(() => stSelectTab(tab), 30);
  };
  window.stCloseStudio = stClose;
  window.stToggleStudio = () => { const d = stEl('simStudio'); if (d && d.open) stClose(); else stOpen(); };
  window.stStudioModel = () => (stCutout && stSettings.isolate ? stCutout.model : null);
  window.stStudioCutoutSig = () => (stCutout && stSettings.isolate ? JSON.stringify(stCutout.summary && stCutout.summary.rectMm || stCutout.rect) : 'no-cut');
  window.stRefreshStackup = function (fab, id) {
    const dl = stEl('simStudio');
    if (!dl || !dl.open) return;
    stFillFabs(fab || (stEl('stFab') ? stEl('stFab').value : simSettings.fab));
    if (id) { const sel = stEl('stStack'); if (sel && [...sel.options].some(o => o.value === id)) sel.value = id; }
    stUpdateStackInfo();
    stDetectLine(); stFieldCompute(true); stLast = null;
    if (typeof window.sim3dInputsChanged === 'function') window.sim3dInputsChanged();
    const t = stCurrentTarget();
    if (t && t.type !== 'region' && !t.pour) stRun2D();
  };
  window.stStudio = { open: stOpen, close: stClose, run: stRun2D, get result() { return stLast; }, get cutout() { return stCutout; }, detect: () => stDetectInfo, fields: () => ({ geom: stGeom, sol: stFieldSol }) };
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', stInit); else stInit();
