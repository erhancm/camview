'use strict';
// CAMView — "Check RF nets": every RF net against its own target, results in
// the RF tab of the right sidebar (beside the board, so a row click shows the
// failing section). Checker: www/rf-check.js (RfCheck). RF net list:
// www/app-sim-rfnets.js.

// Results for one design: { key, sig, rows, stack, at }.
let rfcResults = null, rfcRunning = false, rfcCancel = false;

const rfcEl = id => document.getElementById(id);
const rfcSig = list => JSON.stringify(list);

// Show the RF tab when the open design has RF nets or results.
function rfcSync() {
  const tab = rfcEl('tabRf');
  if (!tab) return;
  const on = !!D && (rfnList().length > 0 || rfcMine());
  tab.hidden = !on;
  rfcEl('right').classList.toggle('hasRf', on);
  if (!on && curTab === 'rf') selectTab('nets');
  if (curTab === 'rf') rfcRender();
}
function rfcMine() { return !!(rfcResults && D && rfcResults.key === rfnKeyFor(D)); }
function rfcHasResults() { return rfcMine() && rfcResults.rows.length > 0; }

function rfcMsg(text) { const el = rfcEl('rfcMsg'); if (el) el.textContent = text || ''; }

function rfcRender() {
  const body = rfcEl('rfcBody'), wrap = rfcEl('rfcWrap'), run = rfcEl('rfcRun');
  if (!body) return;
  const list = D ? rfnList() : [];
  if (run) { run.textContent = rfcRunning ? 'Stop' : 'Check RF nets'; run.disabled = !rfcRunning && !list.length; }
  const mine = rfcMine();
  const rows = mine ? RfCheck.sortRows(rfcResults.rows) : [];
  wrap.hidden = !rows.length;
  const csv = rfcEl('rfcCsv');
  if (csv) csv.hidden = !rows.length || rfcRunning;
  const rep = rfcEl('rfcReport');
  if (rep) rep.disabled = rfcRunning || !list.length;
  const stale = rfcEl('rfcStale');
  if (stale) stale.hidden = !mine || rfcRunning || rfcResults.sig === rfcSig(list);
  if (!rfcRunning) {
    if (!list.length) rfcMsg('No RF nets on this design. Add them in RF Studio.');
    else if (!mine) rfcMsg(`${list.length} RF net${list.length === 1 ? '' : 's'} to check against ${list.length === 1 ? 'its' : 'their'} own targets.`);
    else rfcMsg(RfCheck.summaryText(rfcResults.rows) + (rfcResults.stack ? ` Stackup: ${rfcResults.stack}.` : ''));
  }
  const fmtZ = v => v == null ? '—' : v.toFixed(1);
  body.innerHTML = rows.map(r => {
    const i = rfcResults.rows.indexOf(r);
    const who = r.pair ? `${esc(r.net)}<span class="rfc-pair"> / ${esc(r.pair)}</span>` : esc(r.net);
    const word = r.status === 'pass' ? 'Pass' : r.status === 'fail' ? 'Fail' : 'Error';
    const devTxt = r.worstPct == null ? '—' : (r.worstPct >= 0 ? '+' : '−') + Math.abs(r.worstPct).toFixed(1);
    return `<tr data-i="${i}" class="rfc-${r.status}" title="${esc(r.message)}">
      <td><button type="button" class="rfc-net" data-act="go"${r.bbMm ? '' : ' disabled'} aria-label="Show ${esc(r.net)} on the board: ${esc(r.message)}">${who}</button></td>
      <td>${r.kind === 'diff' ? 'Diff ' : ''}${+r.z0.toFixed(2)}</td>
      <td>${fmtZ(r.worstZ)}</td>
      <td>${devTxt}</td>
      <td><span class="rfc-st">${word}</span></td>
      <td><button type="button" class="mini" data-act="studio" aria-label="Analyse ${esc(r.net)} in RF Studio" title="Analyse in RF Studio">…</button></td>
    </tr>${r.issues && r.issues.length ? `
    <tr class="rfc-issues"><td colspan="6"><ul aria-label="Pair issues of ${esc(r.net)}">${r.issues.map(x => `<li title="${esc(x.text)}">${esc(x.title)}</li>`).join('')}</ul></td></tr>` : ''}`;
  }).join('');
}

function rfcDownloadCsv() {
  if (!rfcMine() || !rfcResults.rows.length) return;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([RfCheck.csvText(rfcResults.rows)], { type: 'text/csv;charset=utf-8' }));
  a.download = 'rf-check.csv';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}

// Solver settings from RF Studio (stackup, frequency); the targets come from each net.
function rfcContext() {
  const o = stReadOpts();
  return {
    model: D, stackup: stSelectedStack(), TraceSim, TraceSimDiff,
    simOpts: { portZ: o.portZ, fmin: o.fminMHz * 1e6, fmax: o.fmaxGHz * 1e9, points: 21, roughUm: o.roughUm, tempC: o.tempC, dispersion: o.dispersion },
    diffOpts: { freqHz: o.fmaxGHz * 1e9 },
  };
}

async function rfcRun() {
  if (rfcRunning) { rfcCancel = true; return; }
  if (!D) return;
  const list = rfnList();
  if (!list.length) { rfcRender(); return; }
  if (typeof odbMaterializeCopper === 'function') odbMaterializeCopper(D);
  const model = D, ctx = rfcContext();
  rfcResults = { key: rfnKeyFor(D), sig: rfcSig(list), rows: [], stack: ctx.stackup ? ctx.stackup.name : '', at: Date.now() };
  rfcRunning = true; rfcCancel = false;
  rfcRender();
  for (let i = 0; i < list.length; i++) {
    if (rfcCancel || D !== model) break;
    rfcMsg(`Checking ${list[i].net} (${i + 1} of ${list.length})…`);
    await new Promise(res => setTimeout(res, 0));
    rfcResults.rows.push(RfCheck.checkEntry(list[i], ctx));
    if (curTab === 'rf') rfcRender();
  }
  const stopped = rfcCancel || D !== model;
  rfcRunning = false; rfcCancel = false;
  rfcRender();
  if (stopped && D === model) rfcMsg(`Stopped after ${rfcResults.rows.length} of ${list.length}. ` + RfCheck.summaryText(rfcResults.rows));
}

// Zoom the board to a row's worst section and select that piece of copper.
function rfcGo(r) {
  if (!r || !D) return;
  const k = unitMM(D.units);
  const nets = r.pair ? [r.net, r.pair] : [r.net];
  if (!D.nets[r.net]) return;
  highlightNet(r.net, false);
  if (r.pair && D.nets[r.pair]) highlightNet(r.pair, false, true);
  if (!r.bbMm) return;
  const bb = r.bbMm.map(v => v / k);
  // the longest trace of the net inside the box on the worst layer
  const eps = 0.01 / k;
  let best = null, bestLen = -1;
  for (const it of D.items) {
    if (it.cls !== 'trace' || it.L !== r.layer || !nets.includes(it.net) || !it.bb) continue;
    if (it.bb[0] < bb[0] - eps || it.bb[1] < bb[1] - eps || it.bb[2] > bb[2] + eps || it.bb[3] > bb[3] + eps) continue;
    const len = Math.hypot(it.bb[2] - it.bb[0], it.bb[3] - it.bb[1]);
    if (len > bestLen) { best = it; bestLen = len; }
  }
  if (best) { state.selItem = best; showItem(best, best.net); }
  zoomTo(bb, 2);
  requestDraw();
}

// The sign-off report: checks first when there are no current results for
// this design (the window opens at once so the browser does not block it).
async function rfcReport() {
  if (!D) return;
  if (!rfnList().length) { rfcCheckAll(); return; }
  if (rfcRunning) { rfcMsg('A check is running: open the report when it ends.'); return; }
  const w = window.open('', '_blank');
  if (!w) { rfcSync(); selectTab('rf'); rfcMsg('The browser blocked the report window: allow pop-ups for this site.'); return; }
  const model = D;
  const need = () => !rfcMine() || rfcResults.sig !== rfcSig(rfnList())
    || rfcResults.stack !== ((stSelectedStack() || {}).name || '') || rfcResults.rows.length < rfnList().length;
  if (need()) {
    w.document.title = 'RF sign-off';
    w.document.body.textContent = 'Checking RF nets…';
    rfcSync(); selectTab('rf');
    await rfcRun();
    if (D !== model || w.closed) { if (!w.closed) w.close(); return; }
  }
  const o = stReadOpts();
  const list = rfnList();
  w.document.open();
  w.document.write(RfSignoff.html({
    design: typeof tabTitle === 'function' && typeof tabSet !== 'undefined' ? tabTitle(tabSet.active) : '',
    when: new Date(), stack: stSelectedStack(),
    settings: { fminMHz: o.fminMHz, fmaxGHz: o.fmaxGHz, portZ: o.portZ, roughUm: o.roughUm, tempC: o.tempC, dispersion: o.dispersion },
    entries: list, rows: rfcMine() ? rfcResults.rows : [],
    stale: rfcMine() && (rfcResults.sig !== rfcSig(list) || rfcResults.stack !== ((stSelectedStack() || {}).name || '')),
  }));
  w.document.close();
  const btn = w.document.getElementById('rsoPrint');
  if (btn) btn.addEventListener('click', () => w.print());
  w.focus();
}

function rfcWire() {
  const run = rfcEl('rfcRun');
  if (!run || run._rfcWired) return;
  run._rfcWired = true;
  run.addEventListener('click', rfcRun);
  rfcEl('rfcStudio').addEventListener('click', () => stOpen());
  rfcEl('rfcCsv').addEventListener('click', rfcDownloadCsv);
  rfcEl('rfcReport').addEventListener('click', rfcReport);
  rfcEl('rfcBody').addEventListener('click', ev => {
    const btn = ev.target.closest('button[data-act]');
    const tr = btn && btn.closest('tr[data-i]');
    if (!tr || !rfcMine()) return;
    const r = rfcResults.rows[+tr.dataset.i];
    if (!r) return;
    if (btn.dataset.act === 'go') rfcGo(r);
    else stOpen({ net: r.net });
  });
}

// Ribbon and RF Studio "Check RF nets". With no RF nets yet, open the RF net
// list in RF Studio instead and say why.
function rfcCheckAll() {
  if (!D) return;
  if (!rfnList().length) {
    stOpen();
    const box = rfcEl('stRfNetsBox');
    if (box) box.open = true;
    rfnMsg('Add the nets that carry RF signals first, each with its target; Check RF nets then checks every one.', true);
    const add = rfcEl('stRfAddNet');
    if (add) add.focus();
    return;
  }
  rfcFromStudio();
}

// RF Studio's "Check all RF nets": the results go to the RF tab beside the
// board. A docked Studio stays open next to them; a modal one (narrow window)
// closes so the board and the results can be seen.
function rfcFromStudio() {
  if (!(typeof stDocked === 'function' && stDocked())) stClose();
  rfcSync();
  selectTab('rf');
  rfcRun();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', rfcWire); else rfcWire();
