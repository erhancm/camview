'use strict';
// Restore progress overlay and per-tab restore reporters (shown over the canvas during boot).
// ---------- restore progress (shown over the canvas while tabs come back) ----------
// A reload brings every kept tab back. The tab that was on screen is loaded first
// and the rest are built in the background, so the page is usable while several
// large designs are still being parsed. This overlay says what is happening and
// how far along it is; each tab also carries a small spinner in the tab bar.
const bootState = { shown: false, phase: '', total: 0, done: 0, failed: 0, nets: 0, detail: '', focus: null, fracs: new Map(), raf: 0, opening: 0, hide: 0, activeReady: false };
const netsWaiting = new Set(); // connectivity still being worked out in the workers
function bootRender() {
  if (bootState.raf) return;
  bootState.raf = requestAnimationFrame(() => {
    bootState.raf = 0;
    const root = $('bootProgress');
    if (!root) return;
    root.hidden = !bootState.shown;
    if (!bootState.shown) return;
    const { total, done, failed, phase } = bootState;
    let frac = 0;
    for (const v of bootState.fracs.values()) frac += v / Math.max(1, total);
    const pct = total ? Math.min(100, Math.round(100 * (done + frac) / total)) : 0;
    const focusTab = bootState.focus && tabSet.get(bootState.focus);
    $('bpTitle').textContent = focusTab ? `Opening ${TabsCore.shortTitle(focusTab.title || 'design', 32)}…`
      : phase === 'opening' ? 'Opening your saved designs…'
      : phase === 'done' ? (failed ? `Restored ${done - failed} of ${total} design${total === 1 ? '' : 's'}` : `All ${total} design${total === 1 ? '' : 's'} restored`)
        : bootState.activeReady ? (done < total ? `Restoring ${Math.max(0, total - done)} more design${total - done === 1 ? '' : 's'} in the background` : 'Working out copper connectivity…')
          : 'Restoring your designs…';
    $('bpPct').textContent = total ? `${pct}%` : '';
    $('bpFill').style.width = pct + '%';
    $('bpDetail').textContent = bootState.detail;
    root.classList.toggle('indeterminate', phase === 'opening' || !total);
    root.classList.toggle('done', phase === 'done');
    const bar = $('bpBar');
    if (bar) bar.setAttribute('aria-valuenow', String(pct));
  });
}
// Shown only when opening takes long enough to notice, so a first visit (no kept
// session) does not flash an overlay.
function bootOpening() {
  if (bootState.shown) return;
  clearTimeout(bootState.opening);
  bootState.opening = setTimeout(() => {
    if (bootState.shown) return;
    bootState.shown = true; bootState.phase = 'opening'; bootState.total = 0;
    bootState.detail = 'Reading the designs kept in this browser…';
    bootRender();
  }, 150);
}
function bootStart(total) {
  clearTimeout(bootState.opening);
  bootState.shown = true; bootState.phase = 'restoring';
  bootState.total = total; bootState.done = 0; bootState.failed = 0; bootState.nets = 0;
  bootState.detail = ''; bootState.fracs.clear(); bootState.activeReady = false;
  bootRender();
}
function bootHide() {
  clearTimeout(bootState.opening);
  bootState.shown = false; bootState.phase = ''; bootState.detail = ''; bootState.focus = null;
  bootState.fracs.clear();
  bootRender();
}
function bootActiveReady() {
  bootState.activeReady = true;
  if (bootState.phase === 'restoring') bootState.phase = 'background';
  bootRender();
}
function bootDone() {
  if (bootState.phase === 'done') return;
  bootState.phase = 'done';
  bootState.activeReady = true;
  bootState.detail = bootState.failed
    ? 'Designs that could not be read are kept in this browser and will be tried again next time.'
    : 'You can use them now.';
  bootRender();
  clearTimeout(bootState.hide);
  bootState.hide = setTimeout(bootHide, 2000);
}
function maybeBootDone() {
  if (bootState.total && bootState.done >= bootState.total && !bootState.nets) bootDone();
}
// A tab the user closed while it was still restoring is not a failure: take it
// out of the total instead, so the final message counts what is still open.
function bootCancel(rec) {
  if (!rec || rec._bootCounted) return;
  rec._bootCounted = true;
  bootState.fracs.delete(rec.id);
  bootState.total = Math.max(0, bootState.total - 1);
  maybeBootDone();
  bootRender();
}
function bootComplete(rec, ok) {
  // A tab can finish (or be closed) more than one way; count it exactly once,
  // or the overlay would wait for a tab that will never report again.
  if (rec && rec._bootCounted) return;
  if (rec) { rec._bootCounted = true; bootState.fracs.delete(rec.id); }
  bootState.done++;
  if (!ok) bootState.failed++;
  maybeBootDone();
  bootRender();
}
// Connectivity is derived after the board is on screen (see gerber-worker.js).
// Keep the restore overlay up until it is done, and let the automation surface
// wait for it too, without making a click on the tab wait.
function watchNets(rec, variant) {
  const model = variant && variant.model;
  if (!model || !model.netsReady || !model.connectivityPending) return;
  const ready = model.netsReady;
  delete model.netsReady;
  bootState.nets++;
  const settled = ready.then(() => {
    bootState.nets = Math.max(0, bootState.nets - 1);
    netsWaiting.delete(settled);
    bootRender(); maybeBootDone();
  }, () => {
    bootState.nets = Math.max(0, bootState.nets - 1);
    netsWaiting.delete(settled);
    bootRender(); maybeBootDone();
  });
  netsWaiting.add(settled);
  bootRender();
}
const netsSettled = () => Promise.allSettled([...netsWaiting]);
// Per-tab progress callbacks for the overlay.
function restoreReporter(rec) {
  const note = text => {
    if (!bootState.shown) return;
    // While a clicked tab is being opened, its own progress owns the overlay
    // instead of whichever background build finishes a file next.
    if (bootState.focus && rec && rec.id !== bootState.focus) return;
    bootState.detail = (rec && rec.title ? rec.title + ' · ' : '') + text;
    bootRender();
  };
  const frac = v => {
    if (!bootState.shown) return;
    bootState.fracs.set(rec.id, Math.max(0, Math.min(1, Number(v) || 0)));
    bootRender();
  };
  return {
    note, frac,
    files: p => {
      const total = (p && p.total) || 1, done = (p && p.done) || 0;
      frac(done / total);
      note(done >= total ? 'assembling layers'
        : `parsing file ${done + 1} of ${total}` + (p && p.file ? ' · ' + TabsCore.shortTitle(p.file, 34) : ''));
    },
  };
}

