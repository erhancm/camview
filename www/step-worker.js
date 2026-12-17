// Builds a STEP file off the page's thread (board3d-step.js buildStep) with
// OpenCascade (vendor/opencascade). Started per export by board3d.js as a
// module worker with board3d-step.js's version as the query, and ended after.
// Copper, soldermask and silkscreen layers are first merged into polygons
// (board3d-step-layers.js, Clipper in vendor/clipper).
//
// OpenCascade's loader needs `new Function`; nginx serves this one script with
// a CSP that allows it (deploy/nginx.conf). The page's own CSP stays strict.
// The handler is set before anything loads, so the page's message is not lost.
const q = self.location.search;
const loaded = Promise.all([
  import('./board3d-step.js' + q),
  import('./vendor/opencascade/replicad_single.js'),
]);
// Clipper and the layer merge set globals (self.ClipperLib, self.Board3DStepLayers); the merge needs Clipper first
const layersLoaded = import('./vendor/clipper/clipper.js' + q).then(() => import('./board3d-step-layers.js' + q));

self.onmessage = async e => {
  const say = (p, msg) => self.postMessage({ progress: p, msg });
  try {
    const plan = e.data.plan, layers = plan.layers || [];
    // the share of the bar before the modeller: merging, weighted by how many objects each layer has
    const pre = layers.length ? 0.3 : 0;
    say(0, 'Loading the solid modeller…');
    if (layers.length) {
      await layersLoaded;
      const SL = self.Board3DStepLayers;
      // the mask openings first: outer copper is clipped to what the coat exposes
      const openings = {};
      for (const l of layers) if (l.kind === 'mask') openings[l.side] = SL.paint(l.prims);
      const total = layers.reduce((n, l) => n + l.prims.length + (l.open ? l.open.length : 0) + 50, 0);
      let done = 0;
      for (const l of layers) {
        say(pre * done / total, `${l.name}: merging ${l.prims.length.toLocaleString('en')} objects…`);
        const clip = l.kind === 'copper' && l.clipMask ? (openings[l.side] || []) : null;
        l.polys = SL.merge(l, plan.mergeBoard, clip);
        done += l.prims.length + (l.open ? l.open.length : 0) + 50;
        l.prims = l.open = null;
      }
    }
    say(pre, 'Loading the solid modeller…');
    const [, occt] = await loaded;
    const oc = await occt.default();
    const t0 = performance.now();
    const out = self.Board3DStep.buildStep(oc, plan, (p, msg) => say(pre + (1 - pre) * p, msg));
    const solids = layers.map(l => ({ name: l.name, n: l.polys.length }));
    if (plan.split) self.postMessage({ files: out, ms: performance.now() - t0, solids }, out.map(f => f.bytes.buffer));
    else self.postMessage({ bytes: out, ms: performance.now() - t0, solids }, [out.buffer]);
  } catch (err) {
    self.postMessage({ error: String(err && err.message || err) });
  }
};
