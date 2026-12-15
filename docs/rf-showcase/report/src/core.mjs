// Shared helpers for the CAMView RF Showcase report build.
import { existsSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SRC_DIR = dirname(fileURLToPath(import.meta.url));
export const REPORT_ROOT = resolve(SRC_DIR, '..');

/* ------------------------------ escaping ------------------------------ */
export const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const escAttr = esc;
export const raw = s => String(s ?? '');
export const cx = (...parts) => parts.filter(Boolean).join(' ');

/* ------------------------------ numbers ------------------------------ */
export const has = v => v !== null && v !== undefined && v !== '' && !Number.isNaN(Number(v));
export const num = v => (has(v) ? Number(v) : null);
export function nf(v, digits = 2) {
  const n = num(v);
  if (n === null) return null;
  return n.toFixed(digits);
}
export function sgn(v, digits = 1) {
  const n = num(v);
  if (n === null) return null;
  const s = Math.abs(n).toFixed(digits);
  return (n > 0 ? '+' : n < 0 ? '−' : '±') + s;
}
export function pct(pub, cam) {
  const p = num(pub), c = num(cam);
  if (p === null || c === null || p === 0) return null;
  return ((c - p) / Math.abs(p)) * 100;
}
export function diff(pub, cam) {
  const p = num(pub), c = num(cam);
  if (p === null || c === null) return null;
  return c - p;
}
export function fmtCells(v) {
  const n = num(v);
  if (n === null) return null;
  if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)} M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)} k`;
  return String(Math.round(n));
}
export function fmtSolve(v) {
  const n = num(v);
  if (n === null) return null;
  if (n >= 120) return `${(n / 60).toFixed(1)} min`;
  return `${n < 10 ? n.toFixed(1) : Math.round(n)} s`;
}

/* ------------------------------ verdicts ------------------------------ */
export const VSTATUS = {
  pass: { label: 'PASS', cls: 'pass' },
  near: { label: 'NEAR', cls: 'near' },
  investigate: { label: 'INVESTIGATE', cls: 'inv' },
  pending: { label: 'AWAITING RUN', cls: 'pending' },
  na: { label: 'N/A', cls: 'na' },
};

export function verdictInfo(run, opts = {}) {
  const v = (run && run.verdict) || {};
  let status = v.status || (run && run.status === 'done' ? 'na' : 'pending');
  if (!VSTATUS[status]) status = status === 'pass' ? 'pass' : 'pending';
  const meta = VSTATUS[status];
  const pending = status === 'pending';
  const label = v.label || meta.label;
  const lg = opts.large ? ' vbadge--lg' : '';
  return {
    status,
    pending,
    cls: meta.cls,
    label,
    note: v.note || '',
    badge: `<span class="vbadge vbadge--${meta.cls}${lg}">${esc(label)}</span>`,
  };
}

/* ------------------------------ text helpers ------------------------------ */
export function joinParts(parts, sep = ' · ') {
  return parts.filter(v => v !== null && v !== undefined && v !== '').join(sep);
}
export function provClass(design) {
  return { measured: 'pass', simulated: 'near', design: 'soft', untested: 'inv' }[design.provenance] || 'soft';
}
export function provShort(design) {
  return { measured: 'Measured', simulated: 'Simulated', design: 'Design report', untested: 'Untested' }[design.provenance] || design.provenance || '—';
}

/* ------------------------------ context ------------------------------ */
const VISUAL_DEFAULTS = {
  studio_hero: { path: 'screens/studio-overview.png', ph: 'hero' },
  tutorial_demo: { path: 'screens/tutorial-01-demo-chooser.png', ph: 'tutorial' },
  tutorial_area: { path: 'screens/tutorial-02-rf-area.png', ph: 'board' },
  tutorial_stackup: { path: 'screens/tutorial-03-stackup-studio.png', ph: 'setup' },
  tutorial_setup: { path: 'screens/tutorial-04-ports-3d-setup.png', ph: 'setup' },
  tutorial_results: { path: 'screens/tutorial-05-results-metrics.png', ph: 'results' },
  tutorial_farfield: { path: 'screens/tutorial-06-far-field.png', ph: 'pattern' },
  tutorial_export: { path: 'screens/tutorial-07-exports.png', ph: 'tutorial' },
  showcase_batch: { path: 'screens/showcase-all-nets.png', ph: 'results' },
  showcase_fields: { path: 'screens/showcase-fields.png', ph: 'tutorial' },
  showcase_waveguide: { path: 'screens/showcase-waveguide.png', ph: 'tutorial' },
};

const IMG_EXTS = ['.png', '.jpg', '.jpeg', '.webp', '.svg'];
const SLOT_PLACEHOLDER = { board: 'board', setup: 'setup', results: 'results', overlay: 'overlay', pattern: 'pattern' };
const DEFAULT_CAPTIONS = {
  board: 'Board view with the RF area drawn around the structure.',
  setup: 'RF Simulation Studio setup: target, stackup, ports and 3D settings.',
  results: 'CAMView 3D full-wave result, including the filter metrics or far-field read-out.',
  overlay: 'Simulated response with the measured Touchstone overlay.',
  pattern: 'Far-field pattern: 3D lobe and E/H polar cuts.',
};

export function createCtx({ root = REPORT_ROOT, assetsDir = join(REPORT_ROOT, 'assets'), data, designsData, altAssets = [] }) {
  const designs = designsData.designs.slice().sort((a, b) => (a.kind === b.kind ? a.ordinal - b.ordinal : a.kind === 'filter' ? -1 : 1));
  const byId = new Map(designs.map(d => [d.id, d]));
  const runs = (data && data.runs) || {};
  const meta = (data && data.meta) || {};
  const assetsRoots = [assetsDir, ...altAssets, resolve(root, '..', 'assets')].filter(p => existsSync(p));

  const ctx = {
    root,
    assetsDir,
    assetsRoots,
    data,
    meta,
    designs,
    byId,
    runs,
    visualCfg: Object.assign({}, VISUAL_DEFAULTS, data.visuals || {}),
    figCount: 0,
    nextFig() {
      ctx.figCount += 1;
      return `FIG. ${String(ctx.figCount).padStart(2, '0')}`;
    },
  };

  ctx.run = id => runs[id] || { status: 'pending', camview: {}, verdict: { status: 'pending' } };
  ctx.cv = (id, key) => {
    const r = ctx.run(id);
    return r && r.camview ? r.camview[key] : null;
  };
  ctx.verdict = (id, opts) => verdictInfo(ctx.run(id), opts);

  /* ---------- asset resolution ---------- */
  function toWeb(absPath) {
    let rel = relative(root, absPath).split('\\').join('/');
    if (!rel.startsWith('.')) rel = './' + rel;
    return rel.replace(/^\.\//, '');
  }
  function resolveAsset(relPath) {
    if (!relPath) return { found: false, expected: '', src: '' };
    let clean = String(relPath).replace(/^\.?\//, '');
    if (clean.startsWith('assets/')) clean = clean.slice(7);
    if (isAbsolute(relPath)) {
      if (existsSync(relPath) && statSync(relPath).isFile()) return { found: true, src: toWeb(relPath), abs: relPath, expected: clean, name: basename(relPath) };
      return { found: false, expected: clean, src: '' };
    }
    const ext = extname(clean);
    const stem = ext ? clean.slice(0, -ext.length) : clean;
    const base = basename(clean);
    const baseStem = basename(stem);
    const cands = [];
    const add = p => { if (p && !cands.includes(p)) cands.push(p); };
    // exact path first
    const exts = ext ? [ext, ...IMG_EXTS.filter(e => e !== ext)] : IMG_EXTS;
    for (const e of exts) add(stem + e);
    // same basename in the usual asset folders and at the root
    for (const folder of ['screens', 'plots', 'raw', '']) {
      for (const e of exts) add(folder ? `${folder}/${baseStem}${e}` : `${baseStem}${e}`);
    }
    for (const rootDir of assetsRoots) {
      for (const c of cands) {
        const p = join(rootDir, c);
        if (existsSync(p) && statSync(p).isFile()) {
          return { found: true, src: toWeb(p), abs: p, expected: clean, name: basename(p) };
        }
      }
    }
    return { found: false, expected: clean, src: '' };
  }
  function placeholderSrc(kind) {
    const ph = SLOT_PLACEHOLDER[kind] || kind || 'tutorial';
    const abs = join(root, 'assets', 'placeholders', `${ph}.svg`);
    return toWeb(abs);
  }
  ctx.asset = resolveAsset;
  ctx.placeholderSrc = placeholderSrc;

  ctx.visual = key => {
    const cfg = ctx.visualCfg[key] || VISUAL_DEFAULTS[key] || { path: `screens/${key}.png`, ph: 'tutorial' };
    const rel = typeof cfg === 'string' ? cfg : cfg.path;
    const ph = typeof cfg === 'string' ? (VISUAL_DEFAULTS[key]?.ph || 'tutorial') : (cfg.ph || VISUAL_DEFAULTS[key]?.ph || 'tutorial');
    const res = resolveAsset(rel);
    return Object.assign({ key, ph }, res);
  };

  ctx.designAsset = (design, slot, run) => {
    run = run || ctx.run(design.id);
    const previews = run.images || {};
    let rel;
    if (previews[slot]) rel = previews[slot];
    else if (slot === 'board') rel = `screens/${design.id}-board.png`;
    else if (slot === 'results') rel = `screens/${design.id}-results.png`;
    else if (slot === 'setup') rel = `screens/${design.id}-setup.png`;
    else if (slot === 'extra') rel = design.kind === 'filter' ? `plots/${design.id}-overlay.png` : `plots/${design.id}-farfield.png`;
    else rel = `screens/${design.id}-${slot}.png`;
    const ph = slot === 'extra' ? (design.kind === 'filter' ? 'overlay' : 'pattern') : (SLOT_PLACEHOLDER[slot] || 'tutorial');
    const res = resolveAsset(rel);
    return Object.assign({ key: `${design.id}:${slot}`, ph, slot }, res);
  };

  /* ---------- figure component ---------- */
  ctx.figure = (img, opts = {}) => {
    const { tag = '', caption = '', ratio = '16x10', fig = true, missingNote = true, extraClass = '' } = opts;
    const figNo = fig ? ctx.nextFig() : '';
    const expected = img.expected || '';
    const src = img.found ? img.src : placeholderSrc(img.ph || 'tutorial');
    const cap = esc(caption);
    const pending = img.found ? '' : `<span class="pending-file">AWAITING ASSET${expected ? ' · ' + esc(expected) : ''}</span>`;
    return `<figure class="shot ${extraClass}">
      <div class="shot-frame ratio-${ratio}">${tag ? `<span class="frame-tag">${esc(tag)}</span>` : ''}<img src="${escAttr(src)}" alt="${escAttr(caption || tag || 'Screenshot')}"></div>
      <figcaption class="shot-cap"><span class="fig">${figNo}</span><span class="cap-txt">${cap}</span>${pending}</figcaption>
    </figure>`;
  };

  ctx.visualShot = (key, opts = {}) => {
    const img = ctx.visual(key);
    return ctx.figure(img, opts);
  };

  ctx.designShot = (design, slot, opts = {}) => {
    const run = ctx.run(design.id);
    const img = ctx.designAsset(design, slot, run);
    const caps = Object.assign({}, design.captions || {}, run.captions || {});
    const capKey = slot === 'extra' ? (design.kind === 'filter' ? 'extra' : 'extra') : slot;
    const defaultCap = slot === 'extra'
      ? (design.kind === 'filter' ? DEFAULT_CAPTIONS.overlay : DEFAULT_CAPTIONS.pattern)
      : (DEFAULT_CAPTIONS[slot] || '');
    const caption = opts.caption || caps[capKey] || defaultCap;
    return ctx.figure(img, Object.assign({ ratio: '16x10', caption }, opts));
  };

  /* ---------- status & summary ---------- */
  const verdictList = designs.map(d => ({ design: d, run: ctx.run(d.id), v: ctx.verdict(d.id) }));
  ctx.verdictList = verdictList;
  const counts = { pass: 0, near: 0, investigate: 0, pending: 0, na: 0 };
  for (const it of verdictList) counts[it.v.status] = (counts[it.v.status] || 0) + 1;
  ctx.counts = counts;
  ctx.pendingCount = counts.pending;
  ctx.isSample = counts.pending > 0 || meta.results_status === 'pending';
  ctx.doneCount = designs.length - counts.pending;
  ctx.provCounts = designs.reduce((acc, d) => { acc[d.provenance] = (acc[d.provenance] || 0) + 1; return acc; }, {});
  ctx.measuredN = designs.filter(d => d.measured && d.measured.available).length;
  ctx.measuredTouchstoneN = designs.filter(d => d.provenance === 'measured' && d.measured && d.measured.available).length;
  ctx.filters = designs.filter(d => d.kind === 'filter');
  ctx.antennas = designs.filter(d => d.kind === 'antenna');

  /* ---------- delta / result summary helpers ---------- */
  ctx.pub = (design, key) => {
    const p = design.published || {};
    return has(p[key]) ? Number(p[key]) : null;
  };
  ctx.pubText = (design, key) => {
    const p = design.published || {};
    const aliases = {
      f0_ghz: ['f0_text'], bw_mhz: ['bw_text'], gain_dbi: ['gain_text'], il_db: ['il_text', 's21_ref_text'],
      s21_ref_db: ['s21_ref_text'], cutoff_ghz: ['cutoff_text'], stopband_db: ['stopband_text'], rl_db: ['rl_text'],
    }[key] || [];
    for (const k of [key + '_text', ...aliases]) if (p[k]) return p[k];
    return null;
  };

  ctx.camSummary = design => {
    const c = ctx.run(design.id).camview || {};
    const out = [];
    if (design.metric_set === 'lpf') {
      if (has(c.cutoff_ghz)) out.push(`cut-off ${(+c.cutoff_ghz).toFixed(2)} GHz`);
      if (has(c.s21_ref_db)) out.push(`S21@ref ${sgn(c.s21_ref_db, 1)} dB`);
      if (has(c.stopband_db)) out.push(`stopband ${(+c.stopband_db).toFixed(1)} dB`);
      if (has(c.rl_db)) out.push(`RL ${(+c.rl_db).toFixed(1)} dB`);
    } else if (design.metric_set === 'bpf') {
      if (has(c.f0_ghz)) out.push(`f0 ${(+c.f0_ghz).toFixed(2)} GHz`);
      if (has(c.il_db)) out.push(`IL ${sgn(c.il_db, 1)} dB`);
      if (has(c.rl_db)) out.push(`RL ${(+c.rl_db).toFixed(1)} dB`);
      if (has(c.bw_mhz)) out.push(`BW ${Math.round(+c.bw_mhz)} MHz`);
      else if (has(c.bw_pct)) out.push(`BW ${(+c.bw_pct).toFixed(1)}%`);
    } else {
      if (has(c.f0_ghz)) out.push(`f0 ${(+c.f0_ghz).toFixed(2)} GHz`);
      if (has(c.s11_db)) out.push(`S11 ${sgn(c.s11_db, 1)} dB`);
      if (has(c.gain_dbi)) out.push(`gain ${sgn(c.gain_dbi, 1)} dBi`);
      if (has(c.bw_mhz)) out.push(`BW ${Math.round(+c.bw_mhz)} MHz`);
    }
    return out.length ? out.slice(0, 3).join(' · ') : null;
  };

  ctx.deltaSummary = design => {
    const c = ctx.run(design.id).camview || {};
    const P = design.published || {};
    const out = [];
    const add = (k, pubKey, camKey, kind) => {
      const p = ctx.pub(design, pubKey);
      if (p === null || !has(c[camKey])) return;
      if (kind === 'pct') {
        const d = pct(p, c[camKey]);
        if (d !== null) out.push(`${k} ${sgn(d, 1)}%`);
      } else if (kind === 'db') {
        out.push(`${k} ${sgn(diff(p, c[camKey]), 1)} dB`);
      } else if (kind === 'pp') {
        out.push(`${k} ${sgn(diff(p, c[camKey]), 1)} pp`);
      }
    };
    if (design.metric_set === 'lpf') {
      add('cut-off', 'cutoff_ghz', 'cutoff_ghz', 'pct');
      add('S21@ref', 's21_ref_db', 's21_ref_db', 'db');
      add('stopband', 'stopband_db', 'stopband_db', 'db');
      add('RL', 'rl_db', 'rl_db', 'db');
    } else if (design.metric_set === 'bpf') {
      add('f0', 'f0_ghz', 'f0_ghz', 'pct');
      add('IL', 'il_db', 'il_db', 'db');
      add('RL', 'rl_db', 'rl_db', 'db');
    } else {
      add('f0', 'f0_ghz', 'f0_ghz', 'pct');
      add('S11', 's11_db', 's11_db', 'db');
      add('gain', 'gain_dbi', 'gain_dbi', 'db');
      add('BW', 'bw_mhz', 'bw_mhz', 'pct');
    }
    return out.length ? out.slice(0, 3).join(' · ') : null;
  };

  /* ---------- run meta ---------- */
  ctx.runMeta = run => {
    const c = (run && run.camview) || {};
    return {
      solver: c.solver || null,
      cells: fmtCells(c.mesh_cells),
      solve: fmtSolve(c.solve_s),
      checks: has(c.checks_passed) && has(c.checks_total) ? `${c.checks_passed}/${c.checks_total}` : null,
    };
  };

  /* ---------- comparison table rows ---------- */
  ctx.metricRows = design => {
    const run = ctx.run(design.id);
    const c = run.camview || {};
    const pendingRun = ctx.verdict(design.id).pending;
    const P = design.published || {};
    const rows = [];
    const numCell = (key, digits = 2, opts = {}) => {
      if (!has(c[key])) return null;
      const n = Number(c[key]);
      const txt = `${opts.plus && n > 0 ? '+' : ''}${n.toFixed(digits)}`;
      return txt;
    };
    const deltaCell = (d, unit = '', digits = 1) => (d === null ? null : `${sgn(d, digits)}${unit}`);

    if (design.metric_set === 'lpf') {
      const sf = design.metrics && design.metrics.stopband_freq_ghz;
      const rf = design.metrics && design.metrics.ref_freq_ghz;
      rows.push({
        label: '−3 dB cut-off',
        sub: 'relative to the passband',
        pub: ctx.pubText(design, 'cutoff_ghz') || (has(P.cutoff_ghz) ? `${Number(P.cutoff_ghz).toFixed(2)} GHz` : '—'),
        cam: has(c.cutoff_ghz) ? `${Number(c.cutoff_ghz).toFixed(2)} GHz` : null,
        delta: deltaCell(pct(P.cutoff_ghz, c.cutoff_ghz), '%'),
      });
      rows.push({
        label: `S21 at ${rf ?? 1} GHz`,
        sub: 'insertion loss at the reference frequency',
        pub: ctx.pubText(design, 's21_ref_db') || (has(P.s21_ref_db) ? `${Number(P.s21_ref_db).toFixed(2)} dB` : '—'),
        cam: has(c.s21_ref_db) ? `${Number(c.s21_ref_db).toFixed(2)} dB` : null,
        delta: deltaCell(diff(P.s21_ref_db, c.s21_ref_db), ' dB'),
      });
      rows.push({
        label: `Stopband rejection${sf ? ` @ ${sf} GHz` : ''}`,
        sub: sf ? `out of band at ${sf} GHz` : 'out of band',
        pub: ctx.pubText(design, 'stopband_db') || (has(P.stopband_db) ? `${Number(P.stopband_db).toFixed(0)} dB` : '—'),
        cam: has(c.stopband_db) ? `${Number(c.stopband_db).toFixed(1)} dB` : null,
        delta: deltaCell(diff(P.stopband_db, c.stopband_db), ' dB'),
      });
      rows.push({
        label: 'Passband return loss',
        sub: 'worst in the passband, positive dB',
        pub: ctx.pubText(design, 'rl_db') || (has(P.rl_db) ? `${Number(P.rl_db).toFixed(1)} dB` : '—'),
        cam: has(c.rl_db) ? `${Number(c.rl_db).toFixed(1)} dB` : null,
        delta: deltaCell(diff(P.rl_db, c.rl_db), ' dB'),
      });
    } else if (design.metric_set === 'bpf') {
      if (has(c.f0_ghz)) out.push(`f0 ${(+c.f0_ghz).toFixed(2)} GHz`);
      if (has(c.il_db)) out.push(`IL ${sgn(c.il_db, 1)} dB`);
      if (has(c.rl_db)) out.push(`RL ${(+c.rl_db).toFixed(1)} dB`);
      if (has(c.bw_mhz)) out.push(`BW ${Math.round(+c.bw_mhz)} MHz`);
      else if (has(c.bw_pct)) out.push(`BW ${(+c.bw_pct).toFixed(1)}%`);
    } else {
      if (has(c.f0_ghz)) out.push(`f0 ${(+c.f0_ghz).toFixed(2)} GHz`);
      if (has(c.s11_db)) out.push(`S11 ${sgn(c.s11_db, 1)} dB`);
      if (has(c.gain_dbi)) out.push(`gain ${sgn(c.gain_dbi, 1)} dBi`);
      if (has(c.bw_mhz)) out.push(`BW ${Math.round(+c.bw_mhz)} MHz`);
    }
    return out.length ? out.slice(0, 3).join(' · ') : null;
  };

  ctx.deltaSummary = design => {
    const c = ctx.run(design.id).camview || {};
    const P = design.published || {};
    const out = [];
    const add = (k, pubKey, camKey, kind) => {
      const p = ctx.pub(design, pubKey);
      if (p === null || !has(c[camKey])) return;
      if (kind === 'pct') {
        const d = pct(p, c[camKey]);
        if (d !== null) out.push(`${k} ${sgn(d, 1)}%`);
      } else if (kind === 'db') {
        out.push(`${k} ${sgn(diff(p, c[camKey]), 1)} dB`);
      } else if (kind === 'pp') {
        out.push(`${k} ${sgn(diff(p, c[camKey]), 1)} pp`);
      }
    };
    if (design.metric_set === 'lpf') {
      add('cut-off', 'cutoff_ghz', 'cutoff_ghz', 'pct');
      add('S21@ref', 's21_ref_db', 's21_ref_db', 'db');
      add('stopband', 'stopband_db', 'stopband_db', 'db');
      add('RL', 'rl_db', 'rl_db', 'db');
    } else if (design.metric_set === 'bpf') {
      add('f0', 'f0_ghz', 'f0_ghz', 'pct');
      add('IL', 'il_db', 'il_db', 'db');
      add('RL', 'rl_db', 'rl_db', 'db');
    } else {
      add('f0', 'f0_ghz', 'f0_ghz', 'pct');
      add('S11', 's11_db', 's11_db', 'db');
      add('gain', 'gain_dbi', 'gain_dbi', 'db');
      add('BW', 'bw_mhz', 'bw_mhz', 'pct');
    }
    return out.length ? out.slice(0, 3).join(' · ') : null;
  };

  /* ---------- run meta ---------- */
  ctx.runMeta = run => {
    const c = (run && run.camview) || {};
    return {
      solver: c.solver || null,
      cells: fmtCells(c.mesh_cells),
      solve: fmtSolve(c.solve_s),
      checks: has(c.checks_passed) && has(c.checks_total) ? `${c.checks_passed}/${c.checks_total}` : null,
    };
  };

  /* ---------- comparison table rows ---------- */
  ctx.metricRows = design => {
    const run = ctx.run(design.id);
    const c = run.camview || {};
    const pendingRun = ctx.verdict(design.id).pending;
    const P = design.published || {};
    const rows = [];
    const numCell = (key, digits = 2, opts = {}) => {
      if (!has(c[key])) return null;
      const n = Number(c[key]);
      const txt = `${opts.plus && n > 0 ? '+' : ''}${n.toFixed(digits)}`;
      return txt;
    };
    const deltaCell = (d, unit = '', digits = 1) => (d === null ? null : `${sgn(d, digits)}${unit}`);

    if (design.metric_set === 'lpf') {
      const sf = design.metrics && design.metrics.stopband_freq_ghz;
      const pIl = has(P.il_db) ? Number(P.il_db) : (has(P.s21_ref_db) ? Number(P.s21_ref_db) : null);
      const cIl = has(c.il_db) ? Number(c.il_db) : (has(c.s21_ref_db) ? Number(c.s21_ref_db) : null);
      rows.push({
        label: 'S21 at reference frequency',
        sub: 'insertion loss at the reference frequency',
        pub: ctx.pubText(design, 'il_db') || ctx.pubText(design, 's21_ref_db') || (pIl !== null ? `${pIl.toFixed(2)} dB` : (design.provenance === 'design' ? 'not stated' : '—')),
        cam: cIl !== null ? `${cIl.toFixed(2)} dB` : null,
        delta: deltaCell(diff(pIl, cIl), ' dB'),
      });
      rows.push({
        label: '−3 dB cut-off',
        sub: 'relative to the passband',
        pub: ctx.pubText(design, 'cutoff_ghz') || (has(P.cutoff_ghz) ? `${Number(P.cutoff_ghz).toFixed(2)} GHz` : '—'),
        cam: has(c.cutoff_ghz) ? `${Number(c.cutoff_ghz).toFixed(2)} GHz` : null,
        delta: deltaCell(pct(P.cutoff_ghz, c.cutoff_ghz), '%'),
      });
      rows.push({
        label: `Stopband rejection${sf ? ` @ ${sf} GHz` : ''}`,
        sub: sf ? `target at ${sf} GHz` : 'out of band',
        pub: ctx.pubText(design, 'stopband_db') || (has(P.stopband_db) ? `${Number(P.stopband_db).toFixed(0)} dB` : '—'),
        cam: has(c.stopband_db) ? `${Number(c.stopband_db).toFixed(1)} dB` : null,
        delta: deltaCell(diff(P.stopband_db, c.stopband_db), ' dB'),
      });
      rows.push({
        label: 'Passband return loss',
        sub: 'S11, positive dB',
        pub: ctx.pubText(design, 'rl_db') || (has(P.rl_db) ? `${Number(P.rl_db).toFixed(1)} dB` : '—'),
        cam: has(c.rl_db) ? `${Number(c.rl_db).toFixed(1)} dB` : null,
        delta: deltaCell(diff(P.rl_db, c.rl_db), ' dB'),
      });
    } else if (design.metric_set === 'bpf') {
      rows.push({
        label: 'Centre frequency f0',
        sub: 'peak S21',
        pub: ctx.pubText(design, 'f0_ghz') || (has(P.f0_ghz) ? `${Number(P.f0_ghz).toFixed(2)} GHz` : '—'),
        cam: has(c.f0_ghz) ? `${Number(c.f0_ghz).toFixed(3)} GHz` : null,
        delta: deltaCell(pct(P.f0_ghz, c.f0_ghz), '%'),
      });
      rows.push({
        label: 'Insertion loss at f0',
        sub: 'S21 at f0',
        pub: has(P.il_db) ? `${Number(P.il_db).toFixed(1)} dB` : '—',
        cam: has(c.il_db) ? `${Number(c.il_db).toFixed(2)} dB` : null,
        delta: deltaCell(diff(P.il_db, c.il_db), ' dB'),
      });
      rows.push({
        label: 'Return loss at f0',
        sub: 'positive dB',
        pub: has(P.rl_db) ? `${Number(P.rl_db).toFixed(1)} dB` : '—',
        cam: has(c.rl_db) ? `${Number(c.rl_db).toFixed(1)} dB` : null,
        delta: deltaCell(diff(P.rl_db, c.rl_db), ' dB'),
      });
      rows.push({
        label: '−3 dB bandwidth',
        sub: 'fLow–fHigh',
        pub: ctx.pubText(design, 'bw_pct') || ctx.pubText(design, 'bw_mhz') || (has(P.bw_pct) ? `${Number(P.bw_pct).toFixed(1)}%` : has(P.bw_mhz) ? `${Math.round(Number(P.bw_mhz))} MHz` : '—'),
        cam: has(c.bw_mhz) ? `${Math.round(Number(c.bw_mhz))} MHz${has(c.bw_pct) ? ` · ${Number(c.bw_pct).toFixed(1)}%` : ''}` : has(c.bw_pct) ? `${Number(c.bw_pct).toFixed(1)}%` : null,
        delta: null,
      });
      if (has(c.rl_db_worst) || has(P.rl_db_worst)) {
        rows.push({
          label: 'Worst in-band return loss',
          sub: 'across the passband',
          pub: has(P.rl_db_worst) ? `${Number(P.rl_db_worst).toFixed(1)} dB` : '—',
          cam: has(c.rl_db_worst) ? `${Number(c.rl_db_worst).toFixed(1)} dB` : null,
          delta: deltaCell(diff(P.rl_db_worst, c.rl_db_worst), ' dB'),
        });
      }
    } else {
      rows.push({
        label: 'Resonance f0',
        sub: 'S11 minimum',
        pub: ctx.pubText(design, 'f0_ghz') || (has(P.f0_ghz) ? `${Number(P.f0_ghz).toFixed(2)} GHz` : '—'),
        cam: has(c.f0_ghz) ? `${Number(c.f0_ghz).toFixed(3)} GHz` : null,
        delta: deltaCell(pct(P.f0_ghz, c.f0_ghz), '%'),
      });
      rows.push({
        label: 'S11 at resonance',
        sub: 'negative dB',
        pub: ctx.pubText(design, 's11_db') || (has(P.s11_db) ? `${Number(P.s11_db).toFixed(1)} dB` : '—'),
        cam: has(c.s11_db) ? `${Number(c.s11_db).toFixed(1)} dB` : null,
        delta: deltaCell(diff(P.s11_db, c.s11_db), ' dB'),
      });
      rows.push({
        label: '−10 dB bandwidth',
        sub: 'S11 below −10 dB',
        pub: ctx.pubText(design, 'bw_mhz') || (has(P.bw_mhz) ? `${Math.round(Number(P.bw_mhz))} MHz` : '—'),
        cam: has(c.bw_mhz) ? `${Math.round(Number(c.bw_mhz))} MHz` : null,
        delta: deltaCell(pct(P.bw_mhz, c.bw_mhz), '%'),
      });
      rows.push({
        label: 'Peak gain (realized)',
        sub: 'far field',
        pub: ctx.pubText(design, 'gain_dbi') || (has(P.gain_dbi) ? `${Number(P.gain_dbi).toFixed(1)} dBi` : '—'),
        cam: has(c.gain_dbi) ? `${Number(c.gain_dbi).toFixed(1)} dBi` : null,
        delta: deltaCell(diff(P.gain_dbi, c.gain_dbi), ' dB'),
      });
      if (has(P.directivity_dbi) || has(c.directivity_dbi) || has(P.efficiency_pct) || has(c.efficiency_pct)) {
        rows.push({
          label: 'Peak directivity',
          sub: 'far field',
          pub: has(P.directivity_dbi) ? `${Number(P.directivity_dbi).toFixed(1)} dBi` : '—',
          cam: has(c.directivity_dbi) ? `${Number(c.directivity_dbi).toFixed(1)} dBi` : null,
          delta: deltaCell(diff(P.directivity_dbi, c.directivity_dbi), ' dB'),
        });
        rows.push({
          label: 'Radiation efficiency',
          sub: 'far field',
          pub: has(P.efficiency_pct) ? `${Number(P.efficiency_pct).toFixed(0)}%` : '—',
          cam: has(c.efficiency_pct) ? `${Number(c.efficiency_pct).toFixed(0)}%` : null,
          delta: deltaCell(diff(P.efficiency_pct, c.efficiency_pct), ' pp', 0),
        });
      }
      if (ctx.pubText(design, 'hpbw') || has(c.hpbw_e_deg) || has(c.hpbw_h_deg)) {
        const camBw = (has(c.hpbw_e_deg) || has(c.hpbw_h_deg)) ? `${has(c.hpbw_e_deg) ? Math.round(c.hpbw_e_deg) + '°' : '—'} / ${has(c.hpbw_h_deg) ? Math.round(c.hpbw_h_deg) + '°' : '—'}` : null;
        rows.push({
          label: 'HPBW E / H',
          sub: 'half-power beamwidth',
          pub: ctx.pubText(design, 'hpbw') || '—',
          cam: camBw,
          delta: null,
        });
      }
      if (ctx.pubText(design, 'fbr') || has(c.fbr_db)) {
        rows.push({
          label: 'Front-to-back',
          sub: 'far field',
          pub: ctx.pubText(design, 'fbr') || '—',
          cam: has(c.fbr_db) ? `${Number(c.fbr_db).toFixed(1)} dB` : null,
          delta: null,
        });
      }
    }

    // Measured overlay row (filters with a measured Touchstone / figure)
    if (design.kind === 'filter' && design.measured && design.measured.available) {
      const mc = run.measured_cmp || {};
      const rms = has(mc.s21_rms_db) ? mc.s21_rms_db : c.s21_rms_db;
      const mx = has(mc.s21_max_db) ? mc.s21_max_db : c.s21_max_db;
      const at = has(mc.s21_max_at_ghz) ? mc.s21_max_at_ghz : c.s21_max_at_ghz;
      const shift = has(mc.passband_shift_mhz) ? mc.passband_shift_mhz : c.passband_shift_mhz;
      let camTxt = null;
      if (has(rms) || has(mx)) {
        const bits = [];
        if (has(rms)) bits.push(`RMS ${Number(rms).toFixed(2)} dB`);
        if (has(mx)) bits.push(`max ${Number(mx).toFixed(2)} dB${has(at) ? ` @ ${Number(at).toFixed(2)} GHz` : ''}`);
        if (has(shift)) bits.push(`shift ${sgn(shift, 0)} MHz`);
        camTxt = bits.join(' · ');
      }
      rows.push({
        label: 'S21 vs measured',
        sub: design.measured.file ? `${design.measured.file} overlay` : 'measured overlay',
        pub: design.measured.file || 'VNA file',
        cam: camTxt,
        delta: null,
      });
    }
    return { rows, pendingRun };
  };

  return ctx;
}

/* ------------------------------ page shell ------------------------------ */
export function renderPage(spec, num) {
  const id = `page-${spec.id}`;
  if (spec.kind === 'cover' || spec.kind === 'back') {
    return `<section class="page page--${spec.kind}" id="${id}" data-page="${num}" data-page-id="${spec.id}">${spec.html}</section>`;
  }
  const cls = spec.kind === 'divider' ? 'page page--divider' : spec.kind === 'dark' ? 'page page--dark' : 'page page--light';
  const foot = `<footer class="pfoot">
      <div class="pfoot-l"><span class="foot-brand">CAMView RF Showcase</span><span class="foot-dot">◆</span><span>${esc(spec.footLeft || '')}</span></div>
      <div class="pfoot-r"><span class="pfoot-sec">${esc(spec.footRight || '')}</span><span class="pfoot-num">${String(num).padStart(2, '0')}</span></div>
    </footer>`;
  return `<section class="${cls}" id="${id}" data-page="${num}" data-page-id="${esc(spec.id)}"><div class="page-inner">${spec.html}${foot}</div></section>`;
}

/* ------------------------------ TOC ------------------------------ */
export function buildToc(ctx, specs, numberById, groups, sideHtml) {
  const rows = [];
  for (const g of groups) {
    const entries = specs.filter(s => s.toc && s.toc.group === g.id);
    if (!entries.length) continue;
    const pages = entries.map(s => numberById.get(s.id)).filter(Boolean);
    const range = pages.length > 1 ? `${pages[0]}–${pages[pages.length - 1]}` : String(pages[0] ?? '');
    const groupHtml = entries.map(s => {
      const t = s.toc;
      const num = numberById.get(s.id);
      const isDesign = !!t.code;
      const code = t.code ? `<span class="tr-code${t.kind === 'antenna' ? ' tr-code--blue' : ''}">${esc(t.code)}</span>` : `<span class="tr-code"></span>`;
      const label = `<span class="tr-label">${esc(t.label)}</span>`;
      return `<a class="toc-row${isDesign ? ' toc-row--design' : ''}" href="#page-${esc(s.id)}">${code}${label}<span class="tr-dots"></span><span class="tr-page">${num}</span></a>`;
    }).join('');
    rows.push(`<div class="toc-group">
      <div class="toc-part">
        ${g.part ? `<span class="tp-num">${esc(g.part)}</span>` : ''}
        <span class="tp-title">${esc(g.title)}</span>
        <span class="tp-range">${esc(g.note || (range ? `pp. ${range}` : ''))}</span>
      </div>
      ${groupHtml}
    </div>`);
  }
  return `<div class="toc-layout">
    <div class="toc-main">${rows.join('')}</div>
    <aside class="toc-side">${sideHtml || ''}</aside>
  </div>`;
}

/* ------------------------------ misc ------------------------------ */
export function clampString(s, n = 120) {
  s = String(s || '').replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}
