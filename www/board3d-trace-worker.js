// Traces one layer channel's outlines for the 3D view (board3d-trace.js) off
// the page's thread; board3d.js traces on the page when workers are
// unavailable. The page passes its board3d-trace.js version as the query.
// A raster job hands over a whole RGBA side: the worker splits out its
// channels itself (one walk over the pixels the page's thread must not do)
// and posts them, one message each, for siblings to trace.
importScripts('board3d-trace.js' + self.location.search);
self.onmessage = e => {
  const d = e.data;
  if (d.raster) {
    const { px, W, H, chs } = d;
    const vs = Board3DTrace.channels(px, W, H, chs);
    vs.forEach((v, i) => {
      self.postMessage({ split: chs[i], last: i === vs.length - 1, v }, [v.buffer]);
    });
    return;
  }
  const { v, W, H, tol, region } = d;
  self.postMessage(Board3DTrace.traceChannel(v, W, H, tol, region));
};
