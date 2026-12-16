// Traces one layer channel's outlines for the 3D view (board3d-trace.js) off
// the page's thread; board3d.js traces on the page when workers are
// unavailable. The page passes its board3d-trace.js version as the query.
// A raster job hands over a whole RGBA side: the worker splits out its
// channels itself (a walk over every pixel the page's thread must not do) and
// posts each as it is ready, so a sibling can start tracing straight away.
importScripts('board3d-trace.js' + self.location.search);
self.onmessage = e => {
  const d = e.data;
  if (d.raster) {
    const { px, W, H, chs } = d;
    chs.forEach((c, i) => {
      const v = Board3DTrace.channel(px, W, H, c, c === 1);
      self.postMessage({ split: c, last: i === chs.length - 1, v }, [v.buffer]);
    });
    return;
  }
  const { v, W, H, tol, region } = d;
  self.postMessage(Board3DTrace.traceChannel(v, W, H, tol, region));
};
