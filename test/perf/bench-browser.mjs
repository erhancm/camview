#!/usr/bin/env node
// CAMView performance baseline — Chromium side.
//
// Serves www/ locally, runs the app in Chromium with the repository's fixed
// software-WebGL flags, opens each sample through the real file input, and
// measures: load (import to model installed), 2D first paint, hit-grid build,
// hit-test queries, 2D redraw at zoom, 3D view first ready, standalone outline
// trace workload, and JS heap from CDP. Medians across --runs runs.
//
// Usage:
//   node test/perf/bench-browser.mjs
//   node test/perf/bench-browser.mjs --samples=stars-1K,stars-100K,region-72K
//   PLAYWRIGHT_PATH=... node test/perf/bench-browser.mjs --json=out.json
//
// Prerequisite: Playwright (found via PLAYWRIGHT_PATH or an installed
// `playwright` package) and /usr/bin/chromium; samples from test/perf/fetch-samples.sh.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
const WWW = path.join(ROOT, 'www');
const PERF = path.join(ROOT, '.testdata', 'perf');
const ODB = path.join(ROOT, '.testdata', 'odb-samples');

const SAMPLES = [
  { id: 'stars-1K', group: 'stars', file: 'performance-test-stars-1K.gbr' },
  { id: 'stars-10K', group: 'stars', file: 'performance-test-stars-10K.gbr' },
  { id: 'stars-100K', group: 'stars', file: 'performance-test-stars-100K.gbr' },
  { id: 'stars-1M', group: 'stars', file: 'performance-test-stars-1M.gbr' },
  { id: 'region-72K', group: 'region', file: 'performance-test-region-72K.gbr' },
  { id: 'region-648K', group: 'region', file: 'performance-test-region-648K.gbr' },
  { id: 'region-1.8M', group: 'region', file: 'performance-test-region-1.8M.gbr' },
  { id: 'arc-1.3M', group: 'arc', file: 'performance-test-arc-region-1.3M.gbr' },
  { id: 'pads-24M', group: 'pads', file: 'memory64-test-pads-24M.gbr' },
  { id: 'odb-rigidflex', group: 'odb', file: 'rigidflex.tgz', odb: true, dir: ODB },
  { id: 'odb-zaius-plain', group: 'odb', file: 'zaius-plain.tgz', odb: true, dir: ODB },
];

const args = process.argv.slice(2);
const getArg = (name, def) => { const a = args.find(x => x.startsWith('--' + name + '=')); return a ? a.slice(name.length + 3) : def; };
const runs = Math.max(1, parseInt(getArg('runs', '1'), 10) || 1);
const only = getArg('samples', '').split(',').filter(Boolean);
const jsonOut = getArg('json', '');
const timeout = parseInt(getArg('timeout', '240000'), 10) || 240000;
const max3dItems = parseInt(getArg('max3d-items', '200000'), 10);
const no3d = getArg('no3d', '') === '1';
const debug = getArg('debug', '') === '1';
let dbg = (...a) => {};
const maxPts3d = parseInt(getArg('maxpts-3d', '20000'), 10);
const skipZoom = getArg('skip-zoom', '') === '1';

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.wasm': 'application/wasm' };
function serve() {
  const srv = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    let p = decodeURIComponent(url.pathname);
    if (p === '/') p = '/index.html';
    const file = path.join(WWW, path.normalize(p).replace(/^\/+/, ''));
    if (!file.startsWith(WWW) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise(ok => srv.listen(0, '127.0.0.1', () => ok(srv)));
}

async function loadPlaywright() {
  const candidates = [];
  if (process.env.PLAYWRIGHT_PATH) candidates.push(process.env.PLAYWRIGHT_PATH);
  candidates.push('playwright');
  for (const c of candidates) {
    try {
      const spec = c.startsWith('/') ? pathToFileURL(c).href : c;
      const m = await import(spec);
      return m.chromium || (m.default && m.default.chromium);
    } catch (e) { /* try next */ }
  }
  throw new Error('Playwright not found; set PLAYWRIGHT_PATH or install playwright');
}

const median = vals => { const v = vals.filter(Number.isFinite).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : null; };
const round = n => n == null || !Number.isFinite(n) ? null : +n.toFixed(1);

async function measureSample(browser, base, s, traceSrc, workloadSrc) {
  dbg = (...a) => { if (debug) console.error('[perf ' + s.id + ']', ...a); };
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e && e.message || e).slice(0, 200)));
  page.on('dialog', d => d.accept().catch(() => {}));
  await page.goto(base + '/index.html', { waitUntil: 'load', timeout });
  await page.waitForFunction(() => typeof variants !== 'undefined' && document.getElementById('file'), null, { timeout });
  const cdp = await context.newCDPSession(page);
  await cdp.send('Performance.enable');

  const file = path.join(s.dir || PERF, s.file);
  dbg('loaded page');
  const t0 = Date.now();
  await page.setInputFiles('#file', file);
  await page.waitForFunction(() => typeof variants !== 'undefined' && variants.primary.model && document.getElementById('drop').style.display === 'none', null, { timeout });
  const load = Date.now() - t0;
  dbg('model loaded', load);
  const tPaint = Date.now();
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  const paint = Date.now() - tPaint;
  dbg('paint', paint);
  const info = await page.evaluate(() => {
    const M = variants.primary.model;
    let maxPts = 0;
    if (M.items.length <= 2000) for (const it of M.items) if (it.pts && it.pts.length > maxPts) maxPts = it.pts.length;
    return { items: M.items.length, layers: Object.keys(M.layers).length, maxPts };
  });

  dbg('hit start');
  const hit = await page.evaluate((skipZoom) => {
    const M = variants.primary.model, b = M.bb;
    const tg = performance.now(); hitGrid(M); const gridBuild = performance.now() - tg;
    const N = 9; let hits = 0;
    const t = performance.now();
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const x = b[0] + (i + 0.5) / N * (b[2] - b[0]);
      const y = b[1] + (j + 0.5) / N * (b[3] - b[1]);
      if (hitTestModel(M, x, y, Math.max(b[2] - b[0], b[3] - b[1]) / 300)) hits++;
    }
    const hitMs = performance.now() - t;
    let zoom = null;
    if (!skipZoom) {
      const z = [];
      for (let k = 0; k < 3; k++) {
        view.s *= 1.25;
        const tz = performance.now(); draw(); z.push(performance.now() - tz);
      }
      zoom = z.sort((a, b) => a - b)[1];
    }
    return { gridBuild, hitMs, queries: N * N, hits, zoom };
  }, skipZoom);

  dbg('hit done', JSON.stringify(hit));
  let threeD = null, threeDErr = null;
  if (no3d) threeDErr = 'skipped: --no3d';
  else if (info.items > max3dItems) threeDErr = 'skipped: ' + info.items + ' items > ' + max3dItems;
  else if (info.maxPts > maxPts3d) threeDErr = 'skipped: polygon ' + info.maxPts + ' pts > ' + maxPts3d;
  else try {
    const t3 = Date.now();
    await page.click('#btn3d');
    await page.waitForFunction(() => window.CAMView3DView && window.CAMView3DView.ready(), null, { timeout });
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    threeD = Date.now() - t3;
  } catch (e) {
    threeDErr = String(e && e.message || e).slice(0, 120);
  }

  dbg('3d done', threeD, threeDErr);
  // Standalone outline-trace workload (same raster as bench-node).
  await page.addScriptTag({ content: traceSrc });
  await page.addScriptTag({ content: workloadSrc });
  await page.evaluate(() => window.PerfTraceWorkload.measure(window.Board3DTrace));
  const trace = await page.evaluate(() => window.PerfTraceWorkload.measure(window.Board3DTrace));

  await cdp.send('HeapProfiler.collectGarbage').catch(() => {});
  const metrics = await cdp.send('Performance.getMetrics');
  const metric = name => { const m = metrics.metrics.find(x => x.name === name); return m ? m.value : null; };
  const heapMB = metric('JSHeapUsedSize') != null ? round(metric('JSHeapUsedSize') / 1e6) : null;

  await context.close();
  return {
    id: s.id, status: threeDErr && !threeDErr.startsWith('skipped') ? 'partial' : 'ok', items: info.items, load, paint,
    gridBuild: round(hit.gridBuild), hitMs: round(hit.hitMs), queries: hit.queries, hits: hit.hits,
    zoom: round(hit.zoom), threeD, traceMs: round(trace.ms), chains: trace.chains, heapMB,
    errors: errors.length ? errors.slice(0, 3) : undefined, threeDErr: threeDErr || undefined,
  };
}

(async () => {
  const chosen = SAMPLES.filter(s => {
    if (!fs.existsSync(path.join(s.dir || PERF, s.file))) return false;
    if (!only.length) return true;
    return only.some(k => s.id === k || s.group === k || s.id.startsWith(k));
  });
  if (!chosen.length) { console.error('No samples found. Run: bash test/perf/fetch-samples.sh'); process.exit(0); }
  const chromium = await loadPlaywright();
  const srv = await serve();
  const base = 'http://127.0.0.1:' + srv.address().port;
  const traceSrc = fs.readFileSync(path.join(ROOT, 'www', 'board3d-trace.js'), 'utf8');
  const workloadSrc = fs.readFileSync(path.join(__dirname, 'trace-workload.js'), 'utf8');
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', headless: true,
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'],
  });
  const results = [];
  try {
    for (const s of chosen) {
      const rows = [];
      for (let r = 0; r < runs; r++) {
        const row = await measureSample(browser, base, s, traceSrc, workloadSrc);
        rows.push(row);
        if (row.status !== 'ok') break;
      }
      const last = rows[rows.length - 1];
      const summary = { id: s.id, group: s.group, status: last.status, runs: rows.length, items: last.items };
      for (const f of ['load', 'paint', 'gridBuild', 'hitMs', 'zoom', 'threeD', 'traceMs', 'heapMB']) {
        if (rows.some(r => Number.isFinite(r[f]))) summary[f] = median(rows.map(r => r[f]));
      }
      if (last.queries != null) summary.queries = last.queries;
      if (last.hits != null) summary.hits = last.hits;
      if (last.errors) summary.errors = last.errors;
      if (last.threeDErr) summary.threeDErr = last.threeDErr;
      results.push(summary);
      console.log(Object.entries(summary).filter(([, v]) => v !== undefined && v !== null && typeof v !== 'object').map(([k, v]) => k + '=' + v).join(' '));
    }
  } finally {
    await browser.close();
    srv.close();
  }
  if (jsonOut) {
    fs.mkdirSync(path.dirname(path.resolve(jsonOut)), { recursive: true });
    fs.writeFileSync(jsonOut, JSON.stringify({ meta: { date: new Date().toISOString(), node: process.version, chromium: process.env.CHROMIUM_PATH || '/usr/bin/chromium', flags: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'], runs }, samples: results }, null, 2) + '\n');
    console.log('wrote ' + jsonOut);
  }
})().catch(e => { console.error(e && e.stack || e); process.exitCode = 0; });
