// Runs TraceSim.simulate off the page's thread, so opening or running the RF
// Simulation Studio on a dense board does not freeze the board, the dialog or
// the surrounding UI. app-sim-studio.js posts { cmd, id, args } and gets back
// { id, ok, result } or { id, ok: false, error }. The page passes trace-sim.js's
// ?v= tag as the query so this worker and the page run the same module versions.
importScripts(...['trace-sim-cross.js', 'trace-sim-coupled.js', 'trace-sim-line.js', 'trace-sim-via.js',
  'board3d-stackup.js', 'trace-sim.js'].map(f => f + self.location.search));

self.onmessage = function (e) {
  const msg = e.data || {};
  if (msg.cmd !== 'simulate') return;
  try {
    const result = TraceSim.simulate(msg.args);
    self.postMessage({ id: msg.id, ok: true, result: result });
  } catch (err) {
    self.postMessage({ id: msg.id, ok: false, error: (err && err.message) || String(err) });
  }
};
