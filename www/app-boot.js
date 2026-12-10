'use strict';
// Startup: runs last, after every app-*.js is loaded.
$('btnCloseAll').onclick = async () => {
  if (!confirm('Close all open designs and forget them in this browser?')) return;
  sessionCleared = true;
  try { await sessionWrite; await sessionTx('readwrite', st => { st.delete(SESSION_TABS_KEY); st.delete(SESSION_KEY); }); } catch (e) { console.warn(e); }
  try { localStorage.removeItem(SESSION_TABS_VIEW_KEY); localStorage.removeItem(SESSION_VIEW_KEY); } catch (e) { /* storage unavailable */ }
  location.reload();
};
window.addEventListener('pagehide', saveSessionView);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveSessionView(); });

initTabs();
updateVariantControls();
updatePresetButtons();
resize();
renderList();
sessionRestore = restoreSession().catch(e => console.error('Could not restore the session:', e)).finally(() => { sessionRestored = true; });
