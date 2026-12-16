// Traces one layer channel's outlines for the 3D view (board3d-trace.js) off
// the page's thread; board3d.js traces on the page when workers are
// unavailable. The page passes its board3d-trace.js version as the query.
importScripts('board3d-trace.js' + self.location.search);
self.onmessage = e => {
  const { v, W, H, tol, region } = e.data;
  self.postMessage(Board3DTrace.traceChannel(v, W, H, tol, region));
};
