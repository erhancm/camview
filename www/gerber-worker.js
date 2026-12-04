// Builds a Gerber design off the page's thread, so opening a large set does not
// freeze panning, zooming or the UI. app.js falls back to building it itself when
// workers are unavailable. The page passes its gerber.js version as the query.
importScripts('gerber.js' + self.location.search);
self.onmessage = e => {
  const { id, entries } = e.data;
  let msg;
  try { msg = { id, model: Gerber.buildDesign(entries) }; }
  catch (err) { msg = { id, error: (err && err.message) || String(err) }; }
  self.postMessage(msg);
};
