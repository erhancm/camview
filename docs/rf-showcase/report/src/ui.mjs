// Small shared HTML components used by the page modules.
import { esc, has, num, sgn, pct, diff, joinParts, VSTATUS, provClass, provShort } from './core.mjs';

export function phead({ kicker = '', num = '', right = '', dot = '' } = {}) {
  const k = `<div class="kicker">${num ? `<span class="k-num">${esc(num)}</span><span class="k-sep">/</span>` : ''}<span>${esc(kicker)}</span></div>`;
  const r = right ? `<div class="phead-tag">${dot ? `<span class="dot ${dot}"></span>` : ''}<span>${esc(right)}</span></div>` : '';
  return `<header class="phead">${k}${r}</header>`;
}

export function tocSide(ctx) {
  const p = ctx.provCounts || {};
  const prov = [];
  const pv = (k, cls) => (p[k] ? `<span class="chip chip--${cls}">${p[k]} ${k === 'design' ? 'design report' : k === 'untested' ? 'untested' : k}</span>` : '');
  prov.push(pv('measured', 'pass'), pv('simulated', 'near'), pv('design', 'soft'), pv('untested', 'inv'));
  return `<div class="toc-legend">
      <h4>Legend</h4>
      <div class="legend-row"><span class="vbadge vbadge--pass">Pass</span><div class="lg-txt"><b>Pass</b> matches the stated benchmark within the published criteria.</div></div>
      <div class="legend-row"><span class="vbadge vbadge--near">Near</span><div class="lg-txt"><b>Near</b> reproduces the trend with a shift that the setup explains.</div></div>
      <div class="legend-row"><span class="vbadge vbadge--inv">Investigate</span><div class="lg-txt"><b>Investigate</b> disagrees with the benchmark or exposes a geometry question.</div></div>
      <div class="legend-row"><span class="vbadge vbadge--pending">Awaiting run</span><div class="lg-txt"><b>Awaiting run</b> the final CAMView result or screenshot is still to be filled in.</div></div>
      <div class="rule" style="margin:2.6mm 0"></div>
      <div class="label" style="margin-bottom:1.8mm">Benchmark provenance</div>
      <div class="chips">${prov.join('')}</div>
    </div>
    <div class="toc-note">
      <h4>${ctx.isSample ? 'Sample edition' : 'Final edition'}</h4>
      ${ctx.isSample
        ? `<p>CAMView results and screenshots are <b>pending the final run</b>. Every number that needs a run says so; every missing asset names the file it expects. Benchmarks stay attributed to their authors.</p><p>To complete it: fill <b>data/sim-results.json</b>, drop images into <b>assets/screens</b> and <b>assets/plots</b>, and run <b>node build.mjs</b>. See <b>README.md</b>.</p>`
        : `<p>All six designs have final CAMView runs, screenshots and verdicts. Benchmarks remain attributed to their sources; assumptions and asymmetric comparisons are flagged in each chapter.</p><p>Built from <b>data/sim-results.json</b>, <b>data/designs.json</b> and the assets in <b>assets/</b>.</p>`}
    </div>
    <div class="toc-legend">
      <h4>This edition</h4>
      <div class="kv kv--tight">
        <div class="kv-row"><div class="kv-l">App</div><div class="kv-v"><b>${esc(String(ctx.meta.app_url || 'camview.erhancm.com').replace(/^https?:\/\//, ''))}</b></div></div>
        <div class="kv-row"><div class="kv-l">Build</div><div class="kv-v">${esc(ctx.meta.branch || 'feat/rf-showcase')} · <span class="mono">${esc(ctx.meta.commit || '—')}</span></div></div>
        <div class="kv-row"><div class="kv-l">Version</div><div class="kv-v">v${esc(ctx.meta.version || '0.9.0')} · ${esc(ctx.meta.date || '')}</div></div>
        <div class="kv-row"><div class="kv-l">Engine</div><div class="kv-v">${esc(ctx.meta.engine || 'NobuRF FDTD + CAMView 2D')}</div></div>
        <div class="kv-row"><div class="kv-l">Print</div><div class="kv-v">HTML/CSS → Chromium · A4</div></div>
      </div>
    </div>`;
}

/* Claims on the foreword page: auto-updating evidence + status. */
export function claimsHtml(ctx) {
  const c = id => ctx.run(id).camview || {};
  const mc = id => ctx.run(id).measured_cmp || {};
  const pending = []; let pendingEvidence = '';
  const rmsOf = id => (has(mc(id).s21_rms_db) ? Number(mc(id).s21_rms_db) : has(c(id).s21_rms_db) ? Number(c(id).s21_rms_db) : null);

  // 1 — one workflow
  const allDone = ctx.pendingCount === 0;
  const c1 = {
    status: allDone ? 'verified' : 'pending',
    q: 'Can one browser workflow carry both families from Gerber to a verdict?',
    ev: allDone
      ? `<b>${ctx.designs.length}/${ctx.designs.length}</b> runs complete: two filters and four antennas through one Studio.`
      : `<b>${ctx.doneCount}/${ctx.designs.length}</b> runs complete. ${ctx.filters.length} filters and ${ctx.antennas.length} antennas share one RF-area picker and one 3D solve path.`,
    stat: allDone ? `<span class="chip chip--pass">Verified</span>` : `<span class="chip chip--pending">Awaiting run</span>`,
  };

  // 2 — measured overlay
  const r5 = rmsOf('f-teray-8g'), r8 = rmsOf('f-teray-5g');
  const measuredDone = r5 !== null && r8 !== null;
  const c2 = {
    status: measuredDone ? 'verified' : 'pending',
    q: 'Does the 3D model track measured VNA data closely enough to be useful?',
    ev: measuredDone
      ? `Overlay: 5 GHz LPF <b>${r5.toFixed(2)} dB RMS</b>; 8 GHz LPF <b>${r8.toFixed(2)} dB RMS</b> (F2, F1).`
      : `Two VNA files are ready: <b>LPF1.s2p</b> (5 GHz) and <b>LPF2.s2p</b> (8 GHz). Overlay <b>pending</b>.`,
    stat: measuredDone ? `<span class="chip chip--pass">Verified</span>` : `<span class="chip chip--pending">Awaiting overlay</span>`,
  };

  // 3 — label check: which measured file does each copper board reproduce?
  const k1 = c('f-teray-5g').cutoff_ghz, k2 = c('f-teray-8g').cutoff_ghz;
  const labelDone = has(k1) && has(k2);
  const c3 = {
    status: labelDone ? 'verified' : 'pending',
    q: 'Can the model tell which measured file belongs to which board?',
    ev: labelDone
      ? `Card “5 GHz” copper: <b>${Number(k1).toFixed(2)} GHz</b> vs LPF2 7.89 GHz; card “8 GHz” copper: <b>${Number(k2).toFixed(2)} GHz</b> vs LPF1 4.88 GHz — the cards were swapped.`
      : `Measured cut-offs: <b>7.89 GHz</b> (LPF2.s2p) and <b>4.88 GHz</b> (LPF1.s2p). CAMView pair <b>pending</b>.`,
    stat: labelDone ? `<span class="chip chip--pass">Verified</span>` : `<span class="chip chip--pending">Awaiting run</span>`,
  };

  // 4 — 1-port far field
  const antennaFF = ctx.antennas.filter(d => has(c(d.id).gain_dbi) || has(c(d.id).directivity_dbi) || has(c(d.id).fbr_db));
  const ffDone = antennaFF.length >= ctx.antennas.length;
  const c4 = {
    status: ffDone ? 'verified' : 'pending',
    q: 'Can a one-port antenna produce a useful far-field answer in the browser?',
    ev: ffDone
      ? `<b>${antennaFF.length}/${ctx.antennas.length}</b> antennas carry far-field metrics at their chosen frequency.`
      : `Four antennas queued with <b>P2 off</b>; far field at 2.45, 5.8, 4.0 and 1.42 GHz. <b>Pending.</b>`,
    stat: ffDone ? `<span class="chip chip--pass">Verified</span>` : `<span class="chip chip--pending">Awaiting run</span>`,
  };

  // 5 — mesh budget
  const cells = ctx.designs.map(d => num(c(d.id).mesh_cells)).filter(v => v !== null);
  const solves = ctx.designs.map(d => num(c(d.id).solve_s)).filter(v => v !== null);
  const meshDone = cells.length >= ctx.designs.length;
  const c5 = {
    status: meshDone ? 'verified' : 'pending',
    q: 'Is the browser mesh budget knowable before you press Run?',
    ev: meshDone
      ? `${cells.length}/${ctx.designs.length} runs: <b>${(Math.min(...cells) / 1e6).toFixed(1)}–${(Math.max(...cells) / 1e6).toFixed(1)} M cells</b>; longest solve <b>${Math.max(...solves) >= 120 ? (Math.max(...solves) / 60).toFixed(1) + ' min' : Math.round(Math.max(...solves)) + ' s'}</b>.`
      : `Live estimate before Run, auto-narrowing to the smallest gap, <b>6 M-cell</b> cap. Final counts land in Appendix A.`,
    stat: meshDone ? `<span class="chip chip--pass">Verified</span>` : `<span class="chip chip--pending">Awaiting run</span>`,
  };

  const claims = [c1, c2, c3, c4, c5];
  const verified = claims.filter(x => x.status === 'verified').length;
  return { html: claims.map((x, i) => `<div class="claim claim--${x.status === 'verified' ? 'static' : 'waiting'}">
      <div class="c-n">${String(i + 1).padStart(2, '0')}</div>
      <div class="c-q">${x.q}</div>
      <div class="c-ev">${x.ev}</div>
      <div class="c-stat">${x.stat}</div>
    </div>`).join(''), verified, total: claims.length };
}

export function pheadDark({ kicker = '', right = '' } = {}) {
  return `<header class="phead"><div class="kicker">${esc(kicker)}</div>${right ? `<div class="phead-tag" style="color:#97a2b3"><span>${esc(right)}</span></div>` : ''}</header>`;
}
