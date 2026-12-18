#!/usr/bin/env node
'use strict';
// Round-trip cost of the copper-connectivity delta on stars-1M: build the
// delta, structuredClone it (what postMessage / IndexedDB do), measure the
// serialized payload and apply it to a stripped model.
//   node --expose-gc test/perf/bench-nets-delta.js
const fs = require('node:fs'), v8 = require('node:v8'), path = require('node:path');
const G = require('../../www/gerber.js');
const file = path.resolve(__dirname, '..', '..', '.testdata', 'perf', 'performance-test-stars-1M.gbr');
const now = () => Number(process.hrtime.bigint()) / 1e6;
const median = a => a.sort((x, y) => x - y)[Math.floor(a.length / 2)];
const gc = () => { if (typeof global.gc === 'function') global.gc(); };
if (!fs.existsSync(file)) { console.error('missing ' + file + ' — run test/perf/fetch-samples.sh'); process.exit(0); }
const text = fs.readFileSync(file, 'utf8');
const m = G.buildDesign([{ name: path.basename(file), text }], { connectivity: false });
G.deriveNets(m);
const tDelta = [], tClone = [], tSize = [], tApply = [];
let bytes = 0;
for (let i = 0; i < 3; i++) {
  let t = now(); gc(); t = now(); const d = G.netsDelta(m); tDelta.push(now() - t);
  gc(); t = now(); const c = structuredClone(d); tClone.push(now() - t);
  gc(); t = now(); bytes = v8.serialize(c).length; tSize.push(now() - t);
  m.nets = {};
  for (const it of m.items) { delete it.net; delete it.islands; }
  gc(); t = now(); G.applyNetsDelta(m, c); tApply.push(now() - t);
}
const r = x => Math.round(median(x));
console.log(JSON.stringify({
  items: m.items.length, keys: Object.keys(G.netsDelta(m)),
  deltaMs: r(tDelta), cloneMs: r(tClone), serializeMs: r(tSize), sizeMB: +(bytes / 1e6).toFixed(1), applyMs: r(tApply),
}));
