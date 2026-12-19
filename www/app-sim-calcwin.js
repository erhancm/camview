// CAMView — RF calculators in their own window.
/* The calculator cards (variables, the seven calculators, their notices and
 * the result history) used to sit in RF Studio's right rail, where a docked
 * Studio narrower than ~1264 px hid them. They now live in a small
 * non-modal window that opens from the ribbon (RF › Design tools) or from
 * the Studio, and stays open beside the board and the Studio.
 * The cards keep their ids, so sim-calc-cards.js and the stCalc* functions
 * in app-sim-studio.js work on them unchanged; the window only moves the
 * nodes out of the Studio markup once at load.
 * Classic script after app-sim-studio.js (needs stInit to have built #simStudio). */

const RF_CALC_KEY = 'camview.rfCalcWin.v1';

function rfCalcBuild() {
  let win = document.getElementById('rfCalcWin');
  if (win) return win;
  win = document.createElement('dialog');
  win.id = 'rfCalcWin';
  win.setAttribute('aria-labelledby', 'rfCalcTitle');
  win.innerHTML = '<div class="rfc-head" id="rfCalcHead"><h3 id="rfCalcTitle">RF calculators</h3>' +
    '<button type="button" id="rfCalcClose" class="rfc-x" title="Close the calculators" aria-label="Close the calculators">×</button></div>' +
    '<div class="rfc-body" id="rfCalcBody"></div>';
  document.body.appendChild(win);
  const body = win.querySelector('#rfCalcBody');
  // move the calculator cards out of the Studio rail (ids and listeners stay)
  const calc = document.querySelector('#simStudio .st-calc');
  for (const node of [document.getElementById('stNoticesCard'), calc, document.getElementById('stCalcHistCard')]) {
    if (node) body.appendChild(node);
  }
  if (calc) { const h = calc.querySelector('h4'); if (h) h.textContent = 'Calculator'; }
  win.querySelector('#rfCalcClose').addEventListener('click', () => rfCalcClose());
  win.addEventListener('cancel', e => { e.preventDefault(); rfCalcClose(); });
  win.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); rfCalcClose(); } });
  rfCalcWireDrag(win);
  return win;
}

// drag the window by its title bar; the position is remembered in this browser
function rfCalcWireDrag(win) {
  const head = win.querySelector('#rfCalcHead');
  let drag = null;
  head.addEventListener('pointerdown', e => {
    if (e.button !== 0 || e.target.closest('button')) return;
    const r = win.getBoundingClientRect();
    drag = { dx: e.clientX - r.left, dy: e.clientY - r.top };
    head.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  head.addEventListener('pointermove', e => {
    if (!drag) return;
    rfCalcPlace(win, e.clientX - drag.dx, e.clientY - drag.dy);
  });
  const end = () => {
    if (!drag) return;
    drag = null;
    const r = win.getBoundingClientRect();
    if (typeof savePrefSetting === 'function') savePrefSetting(RF_CALC_KEY, JSON.stringify({ x: Math.round(r.left), y: Math.round(r.top) }));
  };
  head.addEventListener('pointerup', end);
  head.addEventListener('pointercancel', end);
}

function rfCalcPlace(win, x, y) {
  const w = win.offsetWidth || 360, h = win.offsetHeight || 400;
  x = Math.max(0, Math.min(x, innerWidth - w));
  y = Math.max(0, Math.min(y, innerHeight - Math.min(h, 60)));
  win.style.left = Math.round(x) + 'px';
  win.style.top = Math.round(y) + 'px';
  win.style.right = 'auto';
}

function rfCalcOpen(group) {
  const win = rfCalcBuild();
  if (!win.open) {
    win.show();
    const p = typeof loadPrefSetting === 'function' ? loadPrefSetting(RF_CALC_KEY, null) : null;
    if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) rfCalcPlace(win, p.x, p.y);
    else rfCalcPlace(win, innerWidth - (win.offsetWidth || 360) - 24, 150);
  }
  try {
    stUpdateCalc();
    stCalcShowGroup(group || stSettings.calcGroup || 'impedance', false);
    stRenderCalcHist();
    stRenderNotices();
  } catch (e) { /* studio not ready: cards still usable */ }
  const pick = document.getElementById('stCalcPick');
  if (pick) pick.focus();
}

function rfCalcClose() {
  const win = document.getElementById('rfCalcWin');
  if (win && win.open) win.close();
}

function rfCalcToggle() {
  const win = document.getElementById('rfCalcWin');
  if (win && win.open) rfCalcClose(); else rfCalcOpen();
}

window.rfCalcOpen = rfCalcOpen;
window.rfCalcClose = rfCalcClose;
window.rfCalcToggle = rfCalcToggle;
// after stInit (same DOMContentLoaded queue, registered later) has built #simStudio
function rfCalcInit() {
  rfCalcBuild();
  const b = document.getElementById('stCalcOpenBtn');
  if (b) b.addEventListener('click', () => rfCalcOpen());
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', rfCalcInit); else rfCalcInit();
