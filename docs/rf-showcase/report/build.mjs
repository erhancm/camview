#!/usr/bin/env node
/* ============================================================================
   CAMView RF Showcase — report build
   Reads data/designs.json + data/sim-results.json, resolves screenshots and
   plots, renders one A4 page per <section>, prints the PDF with Chromium
   (Playwright-core), then verifies page count and TOC targets with poppler.

   Usage (from this directory, or anywhere):
     node build.mjs
     node build.mjs --previews cover,foreword,scorecard,design-f-teray-5g
     node build.mjs --previews all --data ../data/sim-results.json
     node build.mjs --strict          # exit non-zero on overflow/TOC warnings
   ========================================================================== */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { createCtx, renderPage } from './src/core.mjs';
import { buildPages, TOC_GROUPS } from './src/content.mjs';

const ROOT = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (name, def = null) => {
  const i = args.indexOf('--' + name);
  if (i === -1) return def;
  const v = args[i + 1];
  if (v === undefined || v.startsWith('--')) return true;
  return v;
};
const flag = name => args.includes('--' + name);
const rel = p => (p ? resolve(ROOT, p) : null);

const DATA_FILE = rel(opt('data', 'data/sim-results.json'));
const DESIGNS_FILE = rel(opt('designs', 'data/designs.json'));
const ASSETS_DIR = rel(opt('assets', 'assets'));
const DEFAULTS = opt('defaults', 'data/designs.json'); // unused; kept for clarity
const OUT_PDF = rel(opt('out', 'CAMView-RF-Showcase.pdf'));
const OUT_HTML = rel(opt('html', 'report.html'));
const PREVIEWS = opt('previews', null);
const PREVIEW_DIR = rel(opt('preview-dir', '.preview'));
const STRICT = flag('strict');
const QUIET = flag('quiet');
const log = (...a) => { if (!QUIET) console.log(...a); };

/* ------------------------------ load data ------------------------------ */
function readJson(file, label) {
  if (!existsSync(file)) {
    console.error(`\n[build] ${label} not found: ${file}\n        Run from docs/rf-showcase/report/ or pass --data / --designs.`);
    process.exit(2);
  }
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    console.error(`\n[build] ${label} is not valid JSON: ${file}\n        ${e.message}`);
    process.exit(2);
  }
}
const designsData = readJson(DESIGNS_FILE, 'designs file');
const resultsData = readJson(DATA_FILE, 'results file');
if (!Array.isArray(designsData.designs) || !designsData.designs.length) {
  console.error('[build] designs file has no "designs" array.');
  process.exit(2);
}
const ids = designsData.designs.map(d => d.id);
const dup = ids.filter((id, i) => ids.indexOf(id) !== i);
if (dup.length) { console.error(`[build] duplicate design ids: ${dup.join(', ')}`); process.exit(2); }
const runs = resultsData.runs || {};
const missingRuns = ids.filter(id => !runs[id]);
if (missingRuns.length) log(`[build] note: ${missingRuns.length} design(s) have no entry in runs — treated as pending: ${missingRuns.join(', ')}`);
const extraRuns = Object.keys(runs).filter(id => !ids.includes(id));
if (extraRuns.length) log(`[build] note: runs has unknown design id(s): ${extraRuns.join(', ')}`);

/* ------------------------------ context & pages ------------------------------ */
const altAssets = [resolve(ROOT, '..', 'assets')].filter(p => existsSync(p));
const ctx = createCtx({
  root: ROOT,
  assetsDir: ASSETS_DIR,
  altAssets,
  data: resultsData,
  designsData,
});
const specs = buildPages(ctx);
const numOf = new Map(specs.map((s, i) => [s.id, i + 1]));
const env = { specs, numOf, groups: TOC_GROUPS };
const problems = [];

const pagesHtml = specs.map((spec, i) => {
  const num = i + 1;
  try {
    spec.html = spec.render(env);
  } catch (e) {
    console.error(`[build] page "${spec.id}" failed to render: ${e.stack || e}`);
    process.exit(2);
  }
  return renderPage(spec, num);
}).join('\n');

const css = readFileSync(join(ROOT, 'styles', 'report.css'), 'utf8');
const baseHref = dirname(OUT_HTML) === ROOT ? '' : `<base href="${pathToFileURL(ROOT + '/').href}">`;
const docTitle = 'CAMView RF Showcase — Two filters. Four antennas. One browser tab.';
const description = 'A field report, step-by-step tutorial and capability tour of CAMView’s RF Simulation Studio: two filters, four antennas, 2D quasi-TEM and 3D FDTD in the browser.';
const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${docTitle}</title>
<meta name="author" content="${ctx.meta.author || 'CAMView · Erhan'}">
<meta name="description" content="${description}">
<meta name="keywords" content="CAMView, RF simulation, PCB, Gerber, S-parameters, FDTD, filter, antenna, Touchstone, far field">
<meta name="generator" content="CAMView RF Showcase build (HTML/CSS → Chromium print)">
<meta name="color-scheme" content="light only">
${baseHref}
<style>
${css}
</style>
</head>
<body>
<main class="doc">
${pagesHtml}
</main>
</body>
</html>`;
writeFileSync(OUT_HTML, html);
log(`[build] wrote ${OUT_HTML} (${(html.length / 1024).toFixed(0)} KB, ${specs.length} pages)`);
log(`[build] edition: ${ctx.meta.edition || (ctx.isSample ? 'Sample' : 'Final')} · ${ctx.doneCount}/${ctx.designs.length} runs complete · ${ctx.provenanceSummary || ''}`.replace(/ · $/, ''));

/* ------------------------------ Chromium ------------------------------ */
async function loadPlaywright() {
  const candidates = [
    process.env.PLAYWRIGHT_CORE,
    'playwright-core',
  ].filter(Boolean);
  let lastErr = null;
  for (const c of candidates) {
    try { return await import(c); } catch (e) { lastErr = e; }
  }
  console.error(`\n[build] Could not load playwright-core. Set PLAYWRIGHT_CORE=/path/to/playwright-core/index.mjs\n        ${lastErr && lastErr.message}`);
  process.exit(2);
}
function chromiumPath() {
  for (const p of [process.env.CHROMIUM_PATH, '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable']) {
    if (p && existsSync(p)) return p;
  }
  return null;
}

const { chromium } = await loadPlaywright();
const exe = chromiumPath();
if (!exe) { console.error('[build] Chromium not found. Set CHROMIUM_PATH.'); process.exit(2); }
log(`[build] printing with ${exe}`);
const browser = await chromium.launch({ executablePath: exe, args: ['--no-sandbox', '--disable-dev-shm-usage', '--force-color-profile=srgb'] });
let pdfInfo = null;
let qa = { overflow: [], images: [], toc: [], pages: { expected: specs.length, actual: null }, pdf: null };
try {
  const page = await browser.newPage({ viewport: { width: 1100, height: 1400 }, deviceScaleFactor: 1 });
  page.on('console', m => { if (m.type() === 'error') console.error('[page] ' + m.text()); });
  page.on('pageerror', e => console.error('[pageerror] ' + e.message));
  await page.goto(pathToFileURL(OUT_HTML).href, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => Promise.all(Array.from(document.images).map(img => (img.complete && img.naturalWidth > 0) ? Promise.resolve() : new Promise(res => { img.addEventListener('load', res, { once: true }); img.addEventListener('error', res, { once: true }); setTimeout(res, 4000); }))));
  await page.waitForTimeout(120);

  /* ---------- layout QA: overflow & image loading ---------- */
  const layout = await page.evaluate(() => {
    const out = { overflow: [], images: [], pages: { expected: 0, actual: document.querySelectorAll('.page').length } };
    for (const img of document.querySelectorAll('img')) {
      if (!img.complete || img.naturalWidth === 0) {
        const pg = img.closest('.page');
        out.images.push({ page: pg ? pg.dataset.pageId : '?', src: img.getAttribute('src'), raw: img.getAttribute('data-raw') || '' });
      }
    }
    for (const pg of document.querySelectorAll('.page')) {
      const id = pg.dataset.pageId || '?';
      const pr = pg.getBoundingClientRect();
      const issues = [];
      const deco = el => !!(el.closest && (el.closest('.cover-art') || el.closest('.back-art') || el.closest('.divider-art')));
      for (const el of pg.querySelectorAll('*')) {
        if (el.tagName === 'IMG' || deco(el)) continue;
        if (el.closest('svg') && el.tagName.toLowerCase() !== 'svg') continue;
        if (el.closest('.shot-frame') && el.tagName.toLowerCase() !== 'figure') { /* frame content clipped by design */ }
        const r = el.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) continue;
        // Only check elements whose own box escapes the page; children of an
        // escaped clipped container are reported through their parent.
        if (el.closest('.shot-frame')) continue;
        const over = [];
        if (r.bottom > pr.bottom + 1.5) over.push('bottom+' + Math.round(r.bottom - pr.bottom));
        if (r.right > pr.right + 1.5) over.push('right+' + Math.round(r.right - pr.right));
        if (r.left < pr.left - 1.5) over.push('left' + Math.round(pr.left - r.left));
        if (r.top < pr.top - 1.5) over.push('top' + Math.round(pr.top - r.top));
        if (!over.length) continue;
        issues.push({
          tag: el.tagName.toLowerCase(),
          cls: String(el.className && el.className.baseVal !== undefined ? el.className.baseVal : el.className || '').slice(0, 46),
          over,
          text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 52),
        });
      }
      if (pg.scrollHeight > pg.clientHeight + 2) issues.unshift({ tag: 'page', cls: 'scroll', over: ['scroll+' + (pg.scrollHeight - pg.clientHeight)], text: '' });
      const inner = pg.querySelector('.page-inner');
      if (inner && inner.scrollHeight > inner.clientHeight + 2) issues.unshift({ tag: 'page-inner', cls: 'scroll', over: ['scroll+' + (inner.scrollHeight - inner.clientHeight)], text: '' });
      if (!issues.length) continue;
      const seen = new Set(); const uniq = [];
      for (const it of issues) {
        const k = it.tag + '|' + it.cls + '|' + it.over.join(',');
        if (seen.has(k)) continue;
        seen.add(k); uniq.push(it);
        if (uniq.length >= 8) break;
      }
      out.overflow.push({ id, page: pg.dataset.page, issues: uniq });
    }
    return out;
  });
  qa.overflow = layout.overflow;
  qa.images = layout.images;
  qa.pages.actual = layout.pages.actual;

  /* ---------- PDF ---------- */
  const pdfOpts = { path: OUT_PDF, format: 'A4', printBackground: true, preferCSSPageSize: true, margin: { top: 0, right: 0, bottom: 0, left: 0 }, displayHeaderFooter: false };
  await page.pdf(pdfOpts);
  await page.close();
} finally {
  await browser.close();
}

/* ------------------------------ poppler checks ------------------------------ */
function hasCmd(cmd) {
  try { execFileSync(cmd, ['-v'], { stdio: 'ignore' }); return true; } catch { return false; }
}
const havePoppler = hasCmd('pdfinfo') && hasCmd('pdftotext');
const norm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[—–]/g, '-').replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();

if (existsSync(OUT_PDF)) {
  const bytes = statSync(OUT_PDF).size;
  qa.pdf = { path: OUT_PDF, bytes, pages: null, pageSize: null };
  if (havePoppler) {
    try {
      const info = execFileSync('pdfinfo', [OUT_PDF], { encoding: 'utf8', maxBuffer: 4e6 });
      const pm = info.match(/^Pages:\s+(\d+)/m); if (pm) qa.pdf.pages = Number(pm[1]);
      const sm = info.match(/^Page size:\s+(.+)$/m); if (sm) qa.pdf.pageSize = sm[1].trim();
    } catch (e) { problems.push('pdfinfo failed: ' + e.message); }
    qa.pages.actual = qa.pdf.pages;
    if (qa.pdf.pages !== specs.length) problems.push(`PDF page count ${qa.pdf.pages} != HTML page count ${specs.length}`);

    // TOC verification: the page listed in the TOC must carry its verify text.
    const tocEntries = specs.filter(s => s.toc);
    for (const s of tocEntries) {
      const n = numOf.get(s.id);
      let text = '';
      try { text = execFileSync('pdftotext', ['-f', String(n), '-l', String(n), '-layout', OUT_PDF, '-'], { encoding: 'utf8', maxBuffer: 16e6 }); } catch { /* ignore */ }
      const hay = norm(text);
      let needle = norm(s.verify || '');
      let ok = !!needle && hay.includes(needle);
      if (!ok && needle) {
        // fall back to the first 5 words (titles can wrap or use different punctuation)
        const short = needle.split(' ').slice(0, 5).join(' ');
        ok = short.length > 8 && hay.includes(short);
        if (ok) needle = short + ' (prefix)';
      }
      qa.toc.push({ id: s.id, page: n, verify: s.verify || '', ok, needle });
      if (!ok) problems.push(`TOC target failed: "${s.verify}" not found on page ${n} (${s.id})`);
    }
    // Footer page number check for every non-cover/back page.
    for (let n = 2; n < specs.length; n++) {
      let text = '';
      try { text = execFileSync('pdftotext', ['-f', String(n), '-l', String(n), '-layout', OUT_PDF, '-'], { encoding: 'utf8', maxBuffer: 8e6 }); } catch { /* ignore */ }
      const want = String(n).padStart(2, '0');
      if (!text) continue;
      if (!new RegExp('(^|\\s)' + want + '(\\s|$)').test(text)) problems.push(`Footer page number ${want} not found on page ${n}`);
    }
  } else {
    problems.push('poppler (pdfinfo/pdftotext) not available — skipped PDF/TOC verification');
  }

  /* ---------- previews ---------- */
  if (PREVIEWS) {
    const mutoolFree = hasCmd('pdftoppm');
    if (!mutoolFree) log('[build] pdftoppm not found — skipping previews');
    else {
      mkdirSync(PREVIEW_DIR, { recursive: true });
      const want = PREVIEWS === true || PREVIEWS === 'all'
        ? specs.map((s, i) => ({ id: s.id, num: i + 1 }))
        : String(PREVIEWS).split(',').map(x => x.trim()).filter(Boolean).map(x => {
            if (/^\d+$/.test(x)) return { id: `page-${x}`, num: Number(x) };
            const n = numOf.get(x);
            return n ? { id: x, num: n } : null;
          }).filter(Boolean);
      for (const w of want) {
        if (w.num < 1 || w.num > specs.length) continue;
        const base = join(PREVIEW_DIR, `page-${String(w.num).padStart(2, '0')}-${w.id}`);
        try {
          execFileSync('pdftoppm', ['-png', '-r', '84', '-f', String(w.num), '-l', String(w.num), '-singlefile', OUT_PDF, base], { stdio: 'ignore' });
          log(`[build] preview page ${String(w.num).padStart(2, '0')} → ${base}.png`);
        } catch (e) { log(`[build] preview failed for ${w.id}: ${e.message}`); }
      }
    }
  }
} else {
  problems.push(`PDF was not written: ${OUT_PDF}`);
}

/* ------------------------------ report ------------------------------ */
mkdirSync(join(ROOT, 'build'), { recursive: true });
writeFileSync(join(ROOT, 'build', 'qa.json'), JSON.stringify({ at: new Date().toISOString(), data: DATA_FILE, designs: DESIGNS_FILE, pages: specs.length, qa, problems }, null, 2));

log('');
if (qa.pdf && qa.pdf.pages) {
  log(`[build] PDF: ${qa.pdf.pages} pages · ${(qa.pdf.bytes / 1024 / 1024).toFixed(2)} MB · ${qa.pdf.pageSize || 'A4'} → ${OUT_PDF}`);
} else if (existsSync(OUT_PDF)) {
  log(`[build] PDF: ${(statSync(OUT_PDF).size / 1024 / 1024).toFixed(2)} MB → ${OUT_PDF}`);
}
if (qa.overflow.length) {
  log(`[build] ⚠ layout overflow on ${qa.overflow.length} page(s):`);
  for (const p of qa.overflow) log(`        ${String(p.page).padStart(2, '0')} ${p.id}: ` + p.issues.map(i => `${i.tag}.${i.cls}[${i.over.join(' ')}]${i.text ? ' “' + i.text + '”' : ''}`).join('; '));
} else log('[build] layout QA: no page overflow detected');
if (qa.images.length) log(`[build] ⚠ images failed to load: ${qa.images.map(i => `${i.page}:${i.src}`).join(', ')}`);
if (havePoppler) {
  const okToc = qa.toc.filter(t => t.ok).length;
  log(`[build] TOC verification: ${okToc}/${qa.toc.length} entries found on their printed pages`);
  if (qa.toc.some(t => !t.ok)) for (const t of qa.toc.filter(x => !x.ok)) log(`        ✗ p.${t.page} ${t.id}: "${t.verify}"`);
}
if (problems.length) {
  log(`[build] ${problems.length} problem(s):`);
  for (const p of problems) log('        - ' + p);
} else log('[build] verification: OK');
log(`[build] QA written to build/qa.json`);
if (STRICT && (problems.length || qa.overflow.length || qa.images.length)) process.exit(1);
