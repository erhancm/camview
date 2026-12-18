/* CAMView — sim-run-panel: pure HTML builders for the RF studio's Runs tab
 * (stored 2D / 3D full-wave run list, A/B metric comparison, 2D-vs-3D
 * cross-check and overlay chart data). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SimRunPanel = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const pad = n => String(n).padStart(2, '0');

  function timeLabel(at) {
    const d = new Date(at);
    if (!Number.isFinite(d.getTime())) return '—';
    return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  }

  function num(v, digits) {
    return Number.isFinite(+v) ? (+v).toFixed(digits) : '—';
  }

  function signed(v, digits, unit) {
    if (!Number.isFinite(+v)) return '—';
    const s = (+v).toFixed(digits);
    return (v > 0 ? '+' : '') + s + (unit ? ' ' + unit : '');
  }

  function listHtml(entries, sel) {
    const list = Array.isArray(entries) ? entries : [];
    if (!list.length) {
      return '<div class="st-empty"><b>No stored runs</b>Press Run analysis — each solved 2D result, and each 3D full-wave solve, is kept here (last 8) for side-by-side comparison.</div>';
    }
    const s = sel || {};
    const rows = list.map(e => {
      const id = esc(e.id);
      const isA = s.a === e.id, isB = s.b === e.id;
      const is3d = e.kind === '3d';
      const badge = e.verdict === 'review'
        ? `<span class="badge warn">REVIEW</span>` : `<span class="badge pass">PASS</span>`;
      const meta = [is3d ? '3D full-wave' : '2D', e.lineName, e.stack].filter(Boolean).join(' · ');
      const zVal = is3d ? e.zinRe : e.z0;
      const sweepSub = is3d
        ? (Number.isFinite(+e.cells) ? e.cells + ' cells' : '—')
        : (e.points == null ? '—' : e.points + ' pts');
      const rerun = e.recipe
        ? `<button type="button" class="st-mini" data-run-rerun="${id}" aria-label="Re-run ${is3d ? '3D solve' : '2D analysis'} ${esc(e.label)}" title="Re-solve with the saved inputs">↻</button>`
        : `<button type="button" class="st-mini" disabled aria-label="Re-run unavailable for ${esc(e.label)}" title="Stored before re-run inputs were saved">↻</button>`;
      return `<tr>
        <td><input type="radio" name="stRunA" value="${id}" data-run-a ${isA ? 'checked' : ''} aria-label="Baseline A: ${esc(e.label)}"></td>
        <td><input type="radio" name="stRunB" value="${id}" data-run-b ${isB ? 'checked' : ''} aria-label="Candidate B: ${esc(e.label)}"></td>
        <td>${esc(timeLabel(e.at))}</td>
        <td><b>${esc(e.label)}</b>${meta ? `<small style="display:block;color:#8c98ab">${esc(meta)}</small>` : ''}</td>
        <td>${num(e.fmin / 1e6, 2)}–${num(e.fmax / 1e9, 2)} GHz<small style="display:block;color:#8c98ab">${sweepSub}</small></td>
        <td>${num(zVal, 2)}</td>
        <td>${num(e.ilDb, 2)}</td>
        <td>${num(e.rlDb, 1)}</td>
        <td>${badge}</td>
        <td style="white-space:nowrap">${rerun} <button type="button" class="st-mini" data-run-del="${id}" aria-label="Remove stored run ${esc(e.label)}">×</button></td>
      </tr>`;
    }).join('');
    return `<div class="st-table-wrap"><table class="st-table">
      <thead><tr><th>A</th><th>B</th><th>When</th><th>Target / line</th><th>Sweep</th><th>Z Ω</th><th>IL dB</th><th>RL dB</th><th>Verdict</th><th></th></tr></thead>
      <tbody>${rows}</tbody></table></div>`;
  }

  function crossHtml(cross) {
    if (!cross || !cross.rows || !cross.rows.length) return '';
    const twoLabel = esc(cross.two.label), threeLabel = esc(cross.three.label);
    const body = cross.rows.map(r => `<tr>
        <td>${esc(r.label)}</td>
        <td>${num(r.two, r.digits)}${r.unit ? ' ' + esc(r.unit) : ''}</td>
        <td>${num(r.three, r.digits)}${r.unit ? ' ' + esc(r.unit) : ''}</td>
        <td>${signed(r.delta, r.digits, r.unit)}</td>
        <td>${r.pct == null ? '—' : signed(r.pct, 2, '%')}</td>
      </tr>`).join('');
    return `<h4>2D vs 3D cross-check</h4>
      <p class="st-note"><b>2D:</b> ${twoLabel} · <b>3D:</b> ${threeLabel} — the quasi-TEM prediction against the full-wave solve of the same line (Δ = 3D − 2D).</p>
      <div class="st-table-wrap"><table class="st-table">
        <thead><tr><th>Metric</th><th>2D</th><th>3D</th><th>Δ (3D − 2D)</th><th>Δ %</th></tr></thead>
        <tbody>${body}</tbody></table></div>`;
  }

  function compareHtml(cmp, a, b, diff) {
    if (!a || !b) {
      return '<p class="st-note">Select runs A (baseline) and B (candidate) above to compare metrics and overlay their S-parameters.</p>';
    }
    const rows = (cmp && cmp.rows) || [];
    if (!rows.length) return '<p class="st-note">No shared numeric metrics to compare between these runs.</p>';
    const body = rows.map(r => {
      const cls = r.better === true ? 'ok' : r.better === false ? 'warn' : '';
      const pct = r.pct == null ? '—' : signed(r.pct, 2, '%');
      return `<tr>
        <td>${esc(r.label)}</td>
        <td>${num(r.a, r.digits)}${r.unit ? ' ' + esc(r.unit) : ''}</td>
        <td>${num(r.b, r.digits)}${r.unit ? ' ' + esc(r.unit) : ''}</td>
        <td class="${cls}">${signed(r.delta, r.digits, r.unit)}</td>
        <td class="${cls}">${pct}</td>
      </tr>`;
    }).join('');
    const aLabel = esc(a.label) + (a.kind === '3d' ? ' (3D)' : ' (2D)');
    const bLabel = esc(b.label) + (b.kind === '3d' ? ' (3D)' : ' (2D)');
    let diffHtml = '';
    if (diff) {
      const part = (name, d) => d
        ? `<li><b>${name}</b>: max |Δ| ${num(d.maxAbsDb, 2)} dB${d.atHz != null ? ' @ ' + num(d.atHz / 1e9, 3) + ' GHz' : ''} · mean |Δ| ${num(d.meanAbsDb, 2)} dB</li>` : '';
      const both = part('|S21|', diff.s21) + part('|S11|', diff.s11);
      if (both) diffHtml = `<ul class="st-checks">${both}</ul>`;
    }
    return `<p class="st-note"><b>A:</b> ${aLabel} · <b>B:</b> ${bLabel} — delta is B − A; green is an improvement for loss/return-loss rows.</p>
      ${diffHtml}
      <div class="st-table-wrap"><table class="st-table">
        <thead><tr><th>Metric</th><th>A</th><th>B</th><th>Δ (B − A)</th><th>Δ %</th></tr></thead>
        <tbody>${body}</tbody></table></div>
      ${crossHtml(cmp && cmp.cross ? Object.assign({}, cmp.cross, {
        rows: cmp.cross.rows.filter(r => !rows.some(m => m.key === r.key)),
      }) : null)}`;
  }

  function overlayChart(ov, a, b) {
    if (!ov) return null;
    const series = [];
    const add = (side, s21, s11, color) => {
      if (s21) series.push({ name: side + ' |S21|', y: s21, color, unit: 'dB' });
      if (s11) series.push({ name: side + ' |S11|', y: s11, color: color + 'aa', unit: 'dB' });
    };
    add('A', ov.a.s21, ov.a.s11, '#4cc2ff');
    add('B', ov.b.s21, ov.b.s11, '#f0b429');
    return { freqHz: ov.freqHz, xlabel: 'Frequency', ylabel: 'dB', series };
  }

  function overlayAlt(ov, a, b) {
    if (!ov || !ov.freqHz.length) return 'No stored runs selected to overlay';
    const lo = ov.freqHz[0] / 1e9, hi = ov.freqHz[ov.freqHz.length - 1] / 1e9;
    return `S-parameter overlay of run A ${a ? a.label : ''} and run B ${b ? b.label : ''} from ${lo.toFixed(3)} to ${hi.toFixed(2)} GHz`;
  }

  return { listHtml, compareHtml, crossHtml, overlayChart, overlayAlt, timeLabel };
});
