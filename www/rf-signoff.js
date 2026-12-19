/* CAMView — the RF sign-off report: one printable page that says whether the
 * board's RF nets are ready to sign off, and on what basis.
 *
 *   RfSignoff.verdict({ entries, rows, stale }) -> { ready, reasons[], summary }
 *   RfSignoff.html(data) -> a self-contained HTML document (no script)
 *
 * data: { design, when (Date), version, stack (Board3DStackup build or null),
 *         settings: { fminMHz, fmaxGHz, portZ, roughUm, tempC, dispersion },
 *         entries (RfNets list), rows (RfCheck rows), stale (bool) }
 *
 * Ready means: every RF net in the list was checked against the current list
 * and stackup, and every one passed. Anything else lists why not.
 * Net and design names come from untrusted design files: all text is escaped.
 * Classic script (window.RfSignoff) and require(). */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RfSignoff = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const fin = Number.isFinite;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (v, d) => (v == null || !fin(+v) ? '—' : (+v).toFixed(d));
  const signed = p => (p == null || !fin(p) ? '—' : (p >= 0 ? '+' : '−') + Math.abs(p).toFixed(1));
  const plural = (n, one, many) => `${n} ${n === 1 ? one : (many || one + 's')}`;
  const keyOf = (net, pair) => String(net) + '\u0000' + String(pair || '');

  // Which RF nets have a result row (matched on net and pair).
  function coverage(entries, rows) {
    const seen = new Set((rows || []).map(r => keyOf(r.net, r.pair)));
    return (entries || []).filter(e => !seen.has(keyOf(e.net, e.pair)));
  }

  function verdict(data) {
    const entries = data.entries || [], rows = data.rows || [];
    const s = { total: entries.length, pass: 0, fail: 0, error: 0, unchecked: 0 };
    for (const r of rows) if (s[r.status] != null) s[r.status]++;
    const missing = coverage(entries, rows);
    s.unchecked = missing.length;
    const reasons = [];
    if (!entries.length) reasons.push('No RF nets are marked on this design.');
    if (s.fail) reasons.push(`${plural(s.fail, 'RF net')} miss${s.fail === 1 ? 'es' : ''} target.`);
    if (s.error) reasons.push(`${plural(s.error, 'RF net')} could not be checked.`);
    if (s.unchecked) reasons.push(`${plural(s.unchecked, 'RF net')} ${s.unchecked === 1 ? 'was' : 'were'} not checked: ${missing.slice(0, 5).map(e => e.pair ? e.net + ' / ' + e.pair : e.net).join(', ')}${missing.length > 5 ? ', …' : ''}.`);
    if (data.stale) reasons.push('The RF net list or targets changed after the check: run Check RF nets again.');
    if (!data.stack) reasons.push('No stackup was set for the check.');
    return { ready: reasons.length === 0, reasons, summary: s };
  }

  function stackTable(stack) {
    if (!stack) return '<p class="muted">No stackup.</p>';
    let cu = 0;
    const rows = (stack.layers || []).map(l => {
      const isCu = l.kind === 'copper';
      const name = isCu ? `L${++cu}` : (l.kind === 'core' ? 'Core' : 'Prepreg');
      return `<tr${isCu ? ' class="cu"' : ''}><td>${name}</td><td>${esc(isCu ? (l.weight || l.name || 'Copper') : (l.material || l.name || ''))}</td><td class="n">${num(l.t, 4)}</td><td class="n">${isCu ? '' : num(l.er, 2)}</td><td class="n">${isCu ? '' : num(l.tand, 4)}</td></tr>`;
    }).join('');
    const total = (stack.layers || []).reduce((a, l) => a + (fin(+l.t) ? +l.t : 0), 0);
    return `<p><b>${esc(stack.name || 'Stackup')}</b>${stack.verified ? ' · published by the fab' : ' · nominal build'}${fin(+stack.thickness) ? ` · ${num(stack.thickness, 2)} mm finished` : ''} · ${num(total, 3)} mm laminate${fin(+stack.erFreq) ? ` · εr and tanδ at ${num(stack.erFreq, 0)} GHz` : ''}</p>
<table><thead><tr><th>Layer</th><th>Material</th><th class="n">Thickness mm</th><th class="n">εr</th><th class="n">tanδ</th></tr></thead><tbody>${rows}</tbody></table>`;
  }

  function resultRow(r) {
    const word = r.status === 'pass' ? 'Pass' : r.status === 'fail' ? 'Fail' : 'Error';
    const issues = (r.issues || []).map(x => `<li><b>${esc(x.title)}</b>${x.text ? ' — ' + esc(x.text) : ''}</li>`).join('');
    return `<tr class="${esc(r.status)}"><td>${esc(r.net)}${r.pair ? ' / ' + esc(r.pair) : ''}</td><td>${r.kind === 'diff' ? 'Diff' : 'SE'}</td><td class="n">${num(r.z0, 1)} ±${num(r.tolPct, 0)} %</td><td class="n">${r.zMin == null ? '—' : num(r.zMin, 1) + '–' + num(r.zMax, 1)}</td><td class="n">${signed(r.worstPct)}</td><td class="n">${num(r.lengthMm, 2)}</td><td class="n">${r.layer == null ? '—' : 'L' + esc(r.layer)}</td><td class="n">${r.skewPs == null ? '—' : num(r.skewPs, 1) + ' / ' + num(r.maxSkewPs, 0)}</td><td><span class="st">${word}</span></td></tr>
<tr class="msg ${esc(r.status)}"><td colspan="9">${esc(r.message || '')}${issues ? `<ul>${issues}</ul>` : ''}</td></tr>`;
  }

  function html(data) {
    const v = verdict(data);
    const s = v.summary;
    const rows = data.rows || [];
    const when = data.when instanceof Date ? data.when : new Date();
    const date = when.toISOString().slice(0, 10) + ' ' + when.toTimeString().slice(0, 5);
    const o = data.settings || {};
    const settings = [
      fin(o.fmaxGHz) ? `Loss and Zdiff at ${num(o.fmaxGHz, 3)} GHz (sweep ${num(o.fminMHz, 3)} MHz – ${num(o.fmaxGHz, 3)} GHz)` : '',
      fin(o.portZ) ? `ports ${num(o.portZ, 0)} Ω` : '',
      fin(o.roughUm) ? `copper roughness ${num(o.roughUm, 2)} µm` : '',
      fin(o.tempC) ? `${num(o.tempC, 0)} °C` : '',
      o.dispersion ? 'dielectric dispersion on' : '',
    ].filter(Boolean).join(' · ');
    const unchecked = coverage(data.entries, rows).map(e => `<tr class="unchecked"><td>${esc(e.net)}${e.pair ? ' / ' + esc(e.pair) : ''}</td><td>${e.kind === 'diff' ? 'Diff' : 'SE'}</td><td class="n">${num(e.z0, 1)} ±${num(e.tolPct, 0)} %</td><td colspan="5"></td><td><span class="st">Not checked</span></td></tr>`).join('');
    const sorted = rows.slice().sort((a, b) => ({ fail: 0, error: 1, pass: 2 }[a.status] - { fail: 0, error: 1, pass: 2 }[b.status])
      || (Math.abs(b.worstPct || 0) - Math.abs(a.worstPct || 0)) || String(a.net).localeCompare(String(b.net), undefined, { numeric: true }));
    const title = `${data.design || 'Design'} — RF sign-off`;
    return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>
:root{color-scheme:light}
body{font:13px/1.45 "Segoe UI",system-ui,Arial,sans-serif;margin:0;background:#f5f5f5;color:#242424}
main{max-width:960px;margin:0 auto;padding:28px 32px 40px;background:#fff}
h1{font-size:22px;font-weight:600;margin:0 0 2px}h2{font-size:15px;font-weight:600;margin:24px 0 6px;padding-bottom:4px;border-bottom:1px solid #e0e0e0}
.muted,.meta{color:#616161}.meta{margin:0 0 16px}
.bar{display:flex;gap:8px;justify-content:flex-end;margin:0 0 12px}
.bar button{font:inherit;padding:5px 14px;border:1px solid #d1d1d1;border-radius:4px;background:#fff;color:#242424;cursor:pointer}
.bar button.primary{background:#0f6cbd;border-color:#0f6cbd;color:#fff}
.verdict{border:1px solid #d1d1d1;border-left:6px solid #c50f1f;border-radius:4px;padding:12px 16px;margin:8px 0 4px}
.verdict.ready{border-left-color:#107c10}
.verdict h2{border:0;margin:0 0 4px;padding:0;font-size:18px}
.verdict ul{margin:4px 0 0;padding-left:20px}
.counts{display:flex;gap:24px;margin:10px 0 0}.counts b{display:block;font-size:20px;font-weight:600}
table{border-collapse:collapse;width:100%;margin:6px 0}
th,td{border-bottom:1px solid #e0e0e0;padding:4px 6px;text-align:left;vertical-align:top}
th{font-weight:600;background:#fafafa}td.n,th.n{text-align:right;font-variant-numeric:tabular-nums}
tr.cu td{background:#fbf6ee}
tr.msg td{color:#616161;font-size:12px;padding-top:0;border-bottom:1px solid #e0e0e0}
tr.msg ul{margin:2px 0 0;padding-left:18px}
tbody tr:not(.msg){border-top:1px solid #e0e0e0}
.results tr:not(.msg) td{border-bottom:0}
.st{display:inline-block;padding:0 8px;border-radius:10px;font-size:12px;font-weight:600;background:#f0f0f0}
tr.pass .st{background:#dff6dd;color:#0e700e}tr.fail .st{background:#fde7e9;color:#b10e1c}tr.error .st,tr.unchecked .st{background:#fff4ce;color:#835b00}
.sign{display:grid;grid-template-columns:repeat(3,1fr);gap:24px;margin-top:12px}
.sign div{border-top:1px solid #616161;padding-top:4px;color:#616161;margin-top:36px}
.notes{border:1px solid #e0e0e0;border-radius:4px;min-height:60px;margin-top:8px}
footer{margin-top:28px;color:#8a8a8a;font-size:11px}
@media print{body{background:#fff}main{padding:0;max-width:none}.bar{display:none}tr,.verdict{break-inside:avoid}}
</style></head><body><main>
<div class="bar"><button type="button" id="rsoPrint" class="primary">Print or save as PDF</button></div>
<h1>${esc(title)}</h1>
<p class="meta">${esc(date)}${data.version ? ' · CAMView ' + esc(data.version) : ''}</p>
<section class="verdict${v.ready ? ' ready' : ''}" aria-label="Verdict">
<h2>${v.ready ? 'Ready to sign off' : 'Not ready to sign off'}</h2>
${v.ready ? `<p>All ${plural(s.total, 'RF net')} meet their own impedance target${s.total === 1 ? '' : 's'} on this stackup.</p>` : `<ul>${v.reasons.map(t => `<li>${esc(t)}</li>`).join('')}</ul>`}
<div class="counts"><span><b>${s.total}</b>RF nets</span><span><b>${s.pass}</b>pass</span><span><b>${s.fail}</b>fail</span><span><b>${s.error + s.unchecked}</b>not checked</span></div>
</section>
<h2>RF nets</h2>
<table class="results"><thead><tr><th>Net</th><th>Kind</th><th class="n">Target Ω</th><th class="n">Z range Ω</th><th class="n">Worst %</th><th class="n">Length mm</th><th class="n">Worst on</th><th class="n">Skew / limit ps</th><th>Result</th></tr></thead>
<tbody>${sorted.map(resultRow).join('')}${unchecked}</tbody></table>
<p class="muted">Single-ended nets: Z₀ of every layer and width section against the target. Differential pairs: Zdiff of every coupled section, plus skew, gap and coupling. Worst % is the section furthest from target.</p>
<h2>Stackup</h2>
${stackTable(data.stack)}
<h2>Check settings</h2>
<p>${esc(settings || '—')}. Impedances are 2D cross-section solves of the actual copper; vias, stubs and plane gaps need a 3D full-wave check.</p>
<h2>Sign-off</h2>
<div class="notes" aria-label="Notes"></div>
<div class="sign"><div>Checked by</div><div>Approved by</div><div>Date</div></div>
<footer>Generated by CAMView from the board's copper and the stackup above.</footer>
</main></body></html>`;
  }

  return { verdict, html, coverage };
});
