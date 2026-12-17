#!/usr/bin/env node
'use strict';
// CAMView performance baseline — Node side.
//
// Runs the Gerber/ODB++/trace workload once per fresh child process so peak
// RSS and JIT state do not leak between samples, then reports medians across
// --runs runs (default 3). Samples come from test/perf/fetch-samples.sh.
//
// Usage:
//   node test/perf/bench-node.js                 # available samples, 3 runs
//   node test/perf/bench-node.js --runs=1
//   node test/perf/bench-node.js --only=stars,region --json=out.json
//
// Phases: read (file text), parse (parseGerber alone), build (buildDesign with
// connectivity off — includes its own parse), nets (deriveNets), or for ODB++
// decode (archive unpack), build (buildOdbDesign), materialize (copper items).
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const os = require('node:os');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const PERF = path.join(ROOT, '.testdata', 'perf');
const ODB = path.join(ROOT, '.testdata', 'odb-samples');

const SAMPLES = [
  { id: 'stars-1K', group: 'stars', file: 'performance-test-stars-1K.gbr' },
  { id: 'stars-10K', group: 'stars', file: 'performance-test-stars-10K.gbr' },
  { id: 'stars-100K', group: 'stars', file: 'performance-test-stars-100K.gbr' },
  { id: 'stars-1M', group: 'stars', file: 'performance-test-stars-1M.gbr' },
  { id: 'stars-5M', group: 'stars-repeat', file: 'performance-test-stars-5M.gbr' },
  { id: 'stars-10M', group: 'stars-repeat', file: 'performance-test-stars-10M.gbr' },
  { id: 'stars-20M', group: 'stars-repeat', file: 'performance-test-stars-20M.gbr' },
  { id: 'stars-50M', group: 'stars-repeat', file: 'performance-test-stars-50M.gbr' },
  { id: 'region-72K', group: 'region', file: 'performance-test-region-72K.gbr' },
  { id: 'region-648K', group: 'region', file: 'performance-test-region-648K.gbr' },
  { id: 'region-1.8M', group: 'region', file: 'performance-test-region-1.8M.gbr' },
  { id: 'arc-1.3M', group: 'arc', file: 'performance-test-arc-region-1.3M.gbr' },
  { id: 'pads-24M', group: 'pads', file: 'memory64-test-pads-24M.gbr' },
  { id: 'odb-rigidflex', group: 'odb', file: 'rigidflex.tgz', odb: true, dir: ODB },
  { id: 'odb-zaius-plain', group: 'odb', file: 'zaius-plain.tgz', odb: true, dir: ODB },
  { id: 'trace-1024', group: 'trace', trace: true },
];

function samplePath(s) {
  return s.trace ? null : path.join(s.dir || PERF, s.file);
}
function contextOdb() {
  const W = path.join(ROOT, 'www');
  const OF = require(path.join(W, 'odb-features.js'));
  const PE = require(path.join(W, 'panel-export-odb-read.js'));
  const ctx = { console, performance, Math, Date, Set, Map, Object, Array, Number, String, JSON, Error, setTimeout };
  vm.createContext(ctx);
  ctx.OdbFeatures = OF;
  ctx.PanelExport = PE;
  vm.runInContext(fs.readFileSync(path.join(W, 'pads.js'), 'utf8'), ctx, { filename: 'pads.js' });
  vm.runInContext(fs.readFileSync(path.join(W, 'app-odb.js'), 'utf8'), ctx, { filename: 'app-odb.js' });
  return ctx;
}
const now = () => performance.now();
const round = n => +n.toFixed(1);

async function runOne(s) {
  const out = { id: s.id, file: s.file || null, status: 'ok' };
  if (s.trace) {
    const T = require(path.join(__dirname, '..', '..', 'www', 'board3d-trace.js'));
    const W = require(path.join(__dirname, 'trace-workload.js'));
    const r = W.measure(T);
    out.trace = round(r.ms); out.chains = r.chains; out.pts = r.pts;
  } else if (s.odb) {
    const A = require(path.join(ROOT, 'www', 'archive.js'));
    const p = samplePath(s);
    let t = now();
    const u8 = new Uint8Array(fs.readFileSync(p));
    const raw = await A.read(u8, path.basename(p), {});
    const files = A.asText(raw);
    out.decode = round(now() - t);
    out.files = files.size;
    t = now();
    const ctx = contextOdb();
    let model;
    try {
      model = vm.runInContext('buildOdbDesign(__f)', Object.assign(ctx, { __f: files }));
    } catch (e) { out.status = 'error'; out.error = String(e && e.message || e); return finish(out); }
    out.build = round(now() - t);
    out.itemsBefore = model.items.length;
    t = now();
    vm.runInContext('odbMaterializeCopper(__m)', Object.assign(ctx, { __m: model }));
    out.materialize = round(now() - t);
    out.items = model.items.length;
    out.total = round(out.decode + out.build + out.materialize);
  } else {
    const G = require(path.join(ROOT, 'www', 'gerber.js'));
    const p = samplePath(s);
    let t = now();
    const text = fs.readFileSync(p, 'utf8');
    out.read = round(now() - t);
    out.mb = +(text.length / 1e6).toFixed(2);
    t = now();
    try {
      const g = G.parseGerber(text, path.basename(p));
      out.parse = round(now() - t);
      out.items = g.items.length;
    } catch (e) {
      out.parse = round(now() - t);
      out.status = 'capped';
      out.error = String(e && e.message || e);
      return finish(out);
    }
    t = now();
    let model;
    try {
      model = G.buildDesign([{ name: path.basename(p), text }], { connectivity: false });
    } catch (e) { out.status = 'error'; out.error = String(e && e.message || e); return finish(out); }
    out.build = round(now() - t);
    t = now();
    try { G.deriveNets(model); } catch (e) { out.netsError = String(e && e.message || e); }
    out.nets = round(now() - t);
    out.total = round(out.read + out.build + out.nets);
  }
  return finish(out);
}
function finish(out) {
  if (typeof global.gc === 'function') { try { global.gc(); } catch (e) {} }
  const mu = process.memoryUsage();
  out.heapMB = +(mu.heapUsed / 1e6).toFixed(0);
  out.rssMB = +(mu.rss / 1e6).toFixed(0);
  const ru = process.resourceUsage();
  out.peakRSSMB = +(ru.maxRSS / 1000).toFixed(0);
  return out;
}

const args = process.argv.slice(2);
const oneArg = args.find(a => a.startsWith('--one='));
if (oneArg) {
  const id = oneArg.slice('--one='.length);
  const s = SAMPLES.find(x => x.id === id);
  if (!s) { console.error('unknown sample ' + id); process.exit(0); }
  runOne(s).then(o => { process.stdout.write(JSON.stringify(o) + '\n'); }).catch(e => {
    process.stdout.write(JSON.stringify({ id, status: 'error', error: String(e && e.message || e) }) + '\n');
  });
} else {
  const getArg = (name, def) => { const a = args.find(x => x.startsWith('--' + name + '=')); return a ? a.slice(name.length + 3) : def; };
  const runs = Math.max(1, parseInt(getArg('runs', '3'), 10) || 3);
  const only = getArg('only', '').split(',').filter(Boolean);
  const jsonOut = getArg('json', '');
  const timeout = parseInt(getArg('timeout', '300000'), 10) || 300000;
  const chosen = SAMPLES.filter(s => {
    if (!s.trace && !fs.existsSync(samplePath(s))) return false;
    if (!only.length) return true;
    return only.some(k => s.id === k || s.group === k || s.id.startsWith(k));
  });
  if (!chosen.length) {
    console.error('No samples found. Run: bash test/perf/fetch-samples.sh');
    process.exit(0);
  }
  const median = vals => { const v = vals.filter(Number.isFinite).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : null; };
  const fields = ['read', 'parse', 'build', 'nets', 'total', 'decode', 'materialize', 'trace', 'peakRSSMB', 'heapMB'];
  const results = [];
  for (const s of chosen) {
    const rows = [];
    let last = null;
    for (let r = 0; r < runs; r++) {
      const cp = spawnSync(process.execPath, ['--expose-gc', __filename, '--one=' + s.id], { encoding: 'utf8', timeout, maxBuffer: 1024 * 1024 });
      let o;
      try { o = JSON.parse((cp.stdout || '').trim().split('\n').pop()); }
      catch (e) { o = { id: s.id, status: 'error', error: (cp.stderr || cp.error || 'no output').toString().slice(0, 200) }; }
      rows.push(o); last = o;
      if (o.status === 'capped' || o.status === 'error') break;
    }
    const summary = { id: s.id, group: s.group, file: s.file, status: last.status, runs: rows.length };
    if (last.error) summary.error = last.error;
    if (last.items != null) summary.items = last.items;
    if (last.itemsBefore != null) summary.itemsBefore = last.itemsBefore;
    if (last.mb != null) summary.mb = last.mb;
    if (last.files != null) summary.files = last.files;
    for (const f of fields) if (rows.some(o => Number.isFinite(o[f]))) summary[f] = median(rows.map(o => o[f]));
    if (last.peakRSSMB != null) summary.peakRSSMB = median(rows.map(o => o.peakRSSMB));
    results.push(summary);
    const cols = ['id', 'status', 'mb', 'read', 'parse', 'build', 'nets', 'total', 'decode', 'materialize', 'trace', 'items', 'peakRSSMB', 'heapMB'];
    const parts = cols.filter(c => summary[c] !== undefined).map(c => c + '=' + summary[c]);
    console.log(parts.join(' '));
  }
  if (jsonOut) {
    const meta = {
      date: new Date().toISOString(), node: process.version, platform: process.platform + ' ' + process.arch,
      cpu: (os.cpus()[0] || {}).model || '', cpus: os.cpus().length, memGB: +(os.totalmem() / 1e9).toFixed(1), runs,
    };
    fs.mkdirSync(path.dirname(path.resolve(jsonOut)), { recursive: true });
    fs.writeFileSync(jsonOut, JSON.stringify({ meta, samples: results }, null, 2) + '\n');
    console.log('wrote ' + jsonOut);
  }
}
