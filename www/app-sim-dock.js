// CAMView — RF Studio docked beside the board.
/* On a wide window RF Studio opens as a pane of #main, between the board and
 * the right panel, so the board stays visible and clickable while the Studio
 * is open (RF tab row click → board zooms → Studio deep dive). A splitter in
 * front of it sets the width, remembered in this browser. Below ST_DOCK_MIN
 * window width (phones, small tablets) it stays a full-window modal dialog.
 * Classic script: shares the app-*.js global scope (resize, loadPrefSetting). */

const ST_DOCK_KEY = 'camview.rfDock.v1';
const ST_DOCK_MIN = 1000;        // narrower windows get the modal studio
const ST_DOCK_MIN_W = 460;       // narrowest docked studio
const ST_DOCK_MIN_BOARD = 240;   // board width the studio leaves at least
const ST_DOCK_GOOD_W = 740;      // keeps the setup column (RF net list) beside the results
const ST_DOCK_TIGHT = 1100;      // board + studio narrower than this: fold the layers pane
let stDockFoldedLeft = false;    // we folded it, so closing unfolds it

function stDockable() { return window.innerWidth >= ST_DOCK_MIN; }
function stDocked() { const d = document.getElementById('simStudio'); return !!(d && d.open && d.classList.contains('st-docked')); }

function stDockPrefs() {
  const p = typeof loadPrefSetting === 'function' ? loadPrefSetting(ST_DOCK_KEY, {}) : {};
  return p && typeof p === 'object' ? p : {};
}

// Width the board and a docked studio share (the board's width before docking).
function stDockAvail() {
  const board = document.getElementById('canvasWrap'), dlg = document.getElementById('simStudio');
  if (!board) return 1200;
  const cur = dlg && dlg.classList.contains('st-docked') ? dlg.getBoundingClientRect().width : 0;
  return board.getBoundingClientRect().width + cur;
}
// Largest width that still leaves the board ST_DOCK_MIN_BOARD px.
function stDockMax() { return Math.max(ST_DOCK_MIN_W, stDockAvail() - ST_DOCK_MIN_BOARD); }

function stDockApplyWidth(w) {
  const dlg = document.getElementById('simStudio');
  if (!dlg) return;
  // default: 60 % of the board area, so the board keeps a useful 40 %, but
  // wide enough for the two-column studio where that fits
  const want = w || stDockPrefs().w || Math.max(ST_DOCK_GOOD_W, Math.round(stDockAvail() * 0.6));
  const px = Math.round(Math.min(stDockMax(), Math.max(ST_DOCK_MIN_W, want)));
  dlg.style.setProperty('--stDockW', px + 'px');
}

function stDockSplitter() {
  let sp = document.getElementById('stDockSplit');
  if (sp) return sp;
  sp = document.createElement('div');
  sp.id = 'stDockSplit'; sp.className = 'splitter'; sp.hidden = true;
  sp.setAttribute('role', 'separator'); sp.setAttribute('aria-orientation', 'vertical');
  sp.setAttribute('aria-label', 'Resize RF Studio');
  sp.title = 'Drag to resize RF Studio · double-click to reset';
  sp.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    e.preventDefault();
    const dlg = document.getElementById('simStudio');
    try { sp.setPointerCapture(e.pointerId); } catch (err) { /* window still hears the moves */ }
    const x0 = e.clientX, w0 = dlg.getBoundingClientRect().width, max = stDockMax();
    sp.classList.add('drag'); document.body.classList.add('resizing');
    let w = w0;
    const mv = ev => {
      w = Math.round(Math.min(max, Math.max(ST_DOCK_MIN_W, w0 - (ev.clientX - x0))));
      dlg.style.setProperty('--stDockW', w + 'px');
      stDockBoardResized();
    };
    const up = () => {
      window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up);
      sp.classList.remove('drag'); document.body.classList.remove('resizing');
      if (typeof savePrefSetting === 'function') savePrefSetting(ST_DOCK_KEY, JSON.stringify(Object.assign(stDockPrefs(), { w })));
    };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
  });
  sp.addEventListener('dblclick', () => {
    const p = stDockPrefs(); delete p.w;
    if (typeof savePrefSetting === 'function') savePrefSetting(ST_DOCK_KEY, JSON.stringify(p));
    stDockApplyWidth(); stDockBoardResized();
  });
  return sp;
}

// The board canvases (2D and 3D) size themselves on window resize.
function stDockBoardResized() { window.dispatchEvent(new Event('resize')); }

// Open the studio: docked on a wide window, else a centred modal.
function stDockShow(dlg) {
  if (dlg.open) return;
  const main = document.getElementById('main'), board = document.getElementById('canvasWrap');
  if (stDockable() && main && board) {
    // Tight window: fold the layers pane to its rail while docked (not saved;
    // the user can unfold it, and closing the studio unfolds it again).
    const left = document.getElementById('left');
    if (stDockAvail() < ST_DOCK_TIGHT && left && left.style.display !== 'none' && !left.classList.contains('collapsed') && typeof paneCollapse === 'function') {
      paneCollapse('left', true, false); stDockFoldedLeft = true;
    }
    const sp = stDockSplitter();
    board.after(sp); sp.after(dlg);
    dlg.classList.add('st-docked'); sp.hidden = false;
    document.body.classList.add('rf-docked');
    stDockApplyWidth();
    dlg.show();
    stDockBoardResized();
  } else {
    if (dlg.parentElement !== document.body) document.body.appendChild(dlg);
    dlg.classList.remove('st-docked');
    dlg.showModal();
  }
}

// Called after the dialog closed.
function stDockHide() {
  const sp = document.getElementById('stDockSplit');
  const dlg = document.getElementById('simStudio');
  if (sp) sp.hidden = true;
  const was = document.body.classList.contains('rf-docked');
  document.body.classList.remove('rf-docked');
  if (dlg) dlg.classList.remove('st-docked');
  if (stDockFoldedLeft) {
    stDockFoldedLeft = false;
    const left = document.getElementById('left');
    if (left && left.classList.contains('collapsed') && typeof paneCollapse === 'function') paneCollapse('left', false, false);
  }
  if (was) stDockBoardResized();
}

// Charts and field maps draw at the size they had; redraw after the docked
// width changes (splitter, window resize).
let stDockRO = null, stDockTimer = 0;
function stDockWatch(dlg) {
  if (stDockRO || !window.ResizeObserver || !dlg) return;
  let lastW = 0;
  stDockRO = new ResizeObserver(entries => {
    const w = Math.round(entries[0].contentRect.width);
    if (!w || w === lastW) return;
    lastW = w;
    clearTimeout(stDockTimer);
    stDockTimer = setTimeout(() => { if (dlg.open && typeof stRenderAll === 'function') stRenderAll(); }, 160);
  });
  stDockRO.observe(dlg);
}

window.addEventListener('resize', e => {
  if (!e.isTrusted || !stDocked()) return;
  stDockApplyWidth();
});
