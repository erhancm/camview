// Builds a STEP file off the page's thread (board3d-step.js buildStep) with
// OpenCascade (vendor/opencascade). Started per export by board3d.js as a
// module worker with board3d-step.js's version as the query, and ended after.
//
// OpenCascade's loader needs `new Function`; nginx serves this one script with
// a CSP that allows it (deploy/nginx.conf). The page's own CSP stays strict.
// The handler is set before anything loads, so the page's message is not lost.
const loaded = Promise.all([
  import('./board3d-step.js' + self.location.search),
  import('./vendor/opencascade/replicad_single.js'),
]);

self.onmessage = async e => {
  const say = (p, msg) => self.postMessage({ progress: p, msg });
  try {
    say(0, 'Loading the solid modeller…');
    const [, occt] = await loaded;
    const oc = await occt.default();
    const t0 = performance.now();
    const bytes = self.Board3DStep.buildStep(oc, e.data.plan, say);
    self.postMessage({ bytes, ms: performance.now() - t0 }, [bytes.buffer]);
  } catch (err) {
    self.postMessage({ error: String(err && err.message || err) });
  }
};
