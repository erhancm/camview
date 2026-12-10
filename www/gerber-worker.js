// Builds a Gerber design off the page's thread, so opening a large set does not
// freeze panning, zooming or the UI. app-open.js runs a small pool of these, one job
// at a time each; the progress messages let the page show which file is being
// parsed and the nets messages let it finish the copper connectivity after the
// board is already on screen. The page passes its gerber.js version as the query;
// gerber.js and its parts (gerber-*.js) share that one ?v= tag in index.html.
importScripts(...['gerber-util.js', 'gerber-parse.js', 'gerber-nets.js', 'gerber.js'].map(f => f + self.location.search));

// The net assignments deriveNets() made, as compact index arrays: the page's
// model is a clone of this one with the same items in the same order.
function netsDelta(model) {
  const names = [], ids = new Map(), netBB = [];
  for (const [name, net] of Object.entries(model.nets || {})) {
    ids.set(name, names.length);
    names.push(name);
    netBB.push(net.bb || null);
  }
  const idx = [], netId = [];
  for (let i = 0; i < model.items.length; i++) {
    const it = model.items[i], id = it.net === undefined ? undefined : ids.get(it.net);
    if (id !== undefined) { idx.push(i); netId.push(id); }
  }
  const split = [];
  for (let i = 0; i < model.items.length; i++) {
    const it = model.items[i];
    if (it.islands) split.push([i, it.islands.map(isl => [ids.has(isl.net) ? ids.get(isl.net) : -1, isl.bb, isl.rects])]);
  }
  return {
    names, netBB,
    idx: Int32Array.from(idx), ids: Int32Array.from(netId),
    split, derivedNets: model.derivedNets || names.length,
  };
}

self.onmessage = e => {
  const { id, entries, deferNets } = e.data;
  let model;
  try {
    model = Gerber.buildDesign(entries, {
      onProgress: (done, total, file) => self.postMessage({ id, progress: { done, total, file } }),
      connectivity: deferNets ? false : undefined,
    });
  } catch (err) {
    self.postMessage({ id, error: (err && err.message) || String(err) });
    return;
  }
  self.postMessage({ id, model });
  if (!deferNets || !model.connectivityPending) return;
  // The board is on the page now; work out the copper connectivity here, off its
  // thread, and send only the assignments. This is the expensive part on dense
  // boards, so it must not hold the first paint back.
  try {
    self.postMessage({ id, netsStart: true });
    Gerber.deriveNets(model);
    const delta = netsDelta(model);
    const transfer = [delta.idx.buffer, delta.ids.buffer];
    for (const [, list] of delta.split) for (const [, , rects] of list) if (rects && rects.buffer) transfer.push(rects.buffer);
    self.postMessage({ id, netsDelta: delta }, transfer);
  } catch (err) {
    self.postMessage({ id, netsError: (err && err.message) || String(err) });
  }
};
