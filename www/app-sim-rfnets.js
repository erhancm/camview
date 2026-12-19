'use strict';
// CAMView — RF net list in RF Studio. The engineer marks the nets that carry
// RF signals and gives each one its target impedance (single-ended or
// differential, with a tolerance). The list is kept per design in the browser
// (RFN_KEY) and travels with the tab into a .camview project.
// Model helpers: www/rf-nets.js (RfNets).

const RFN_KEY = 'camview.rfNets.v1';

function rfnStore() { return RfNets.normalizeStore(loadPrefSetting(RFN_KEY, {})); }
function rfnKeyFor(M) { return M ? RfNets.designKey(M, unitMM(M.units)) : ''; }
// The RF nets of a design (the one RF Studio analyses by default).
function rfnList(M) { return RfNets.getFor(rfnStore(), rfnKeyFor(M === undefined ? D : M)); }
function rfnSave(list, M) {
  const model = M === undefined ? D : M, key = rfnKeyFor(model);
  if (!key) return;
  savePrefSetting(RFN_KEY, JSON.stringify(RfNets.setFor(rfnStore(), key, list)));
  if (model && typeof variants !== 'undefined' && model === variants.primary.model && tabSet && tabSet.active)
    tabSet.active.rfNets = RfNets.normalizeList(list);
  if (typeof rfcSync === 'function') rfcSync();
}
// For a project file: the RF nets of a tab's primary design.
function rfnForTab(t) {
  if (!t) return [];
  if (t._rfNetsFromProject && Array.isArray(t.rfNets)) return t.rfNets;
  const M = t.primary && t.primary.model;
  if (M) return rfnList(M);
  return Array.isArray(t.rfNets) ? t.rfNets : [];
}
// A tab opened from a project carries its RF nets: file them under the design
// so RF Studio finds them (called once the design is built).
function rfnAdoptTab(t) {
  const M = t && t.primary && t.primary.model;
  if (!M || !Array.isArray(t.rfNets) || !t._rfNetsFromProject) return;
  t._rfNetsFromProject = false;
  rfnSave(t.rfNets, M);
}

function rfnNetNames() {
  if (!D) return [];
  return Object.keys(D.nets || {});
}

// ---------- RF Studio section ----------
function rfnMarkup() {
  return `<details class="st-sec-box" open id="stRfNetsBox"><summary>RF nets <span class="badge" id="stRfCount">0</span></summary>
        <div class="st-sec-in">
          <p class="st-note" id="stRfEmpty">No RF nets yet. Add each net that carries an RF signal and give it the impedance it must meet.</p>
          <div class="st-table-wrap" id="stRfWrap" hidden>
            <table class="st-table st-rf-table">
              <caption class="st-sr">RF nets and their impedance targets</caption>
              <thead><tr><th scope="col">Net</th><th scope="col">Type</th><th scope="col">Z (Ω)</th><th scope="col">± %</th><th scope="col"><span class="st-sr">Remove</span></th></tr></thead>
              <tbody id="stRfBody"></tbody>
            </table>
          </div>
          <div class="st-rf-add">
            <label for="stRfAddNet">Add net</label>
            <input id="stRfAddNet" list="stRfNetNames" autocomplete="off" spellcheck="false" placeholder="Net name">
            <datalist id="stRfNetNames"></datalist>
            <button type="button" id="stRfAdd">Add</button>
          </div>
          <div class="st-btnrow"><button type="button" id="stRfAddSel" title="Add the net of the trace selected on the board">Add selected net</button><button type="button" id="stRfCheckAll" title="Check every RF net against its own target; results open beside the board">Check all RF nets</button></div>
          <p class="st-note" id="stRfMsg" role="status" aria-live="polite"></p>
        </div>
      </details>`;
}

function rfnMsg(text, warn) {
  const el = stEl('stRfMsg');
  if (!el) return;
  el.textContent = text || '';
  el.classList.toggle('warn', !!warn);
}

function rfnRender() {
  const list = rfnList();
  const body = stEl('stRfBody'), wrap = stEl('stRfWrap'), empty = stEl('stRfEmpty'), count = stEl('stRfCount');
  if (!body) return;
  if (count) count.textContent = String(list.length);
  if (wrap) wrap.hidden = !list.length;
  if (empty) empty.hidden = !!list.length;
  const t = stCurrentTarget();
  const cur = t && t.type === 'net' ? RfNets.find(list, t.net) : null;
  body.innerHTML = list.map((e, i) => {
    const who = e.pair ? `${stEsc(e.net)}<span class="st-rf-pair"> / ${stEsc(e.pair)}</span>` : stEsc(e.net);
    const on = cur && cur.net === e.net;
    return `<tr data-i="${i}"${on ? ' class="on"' : ''}>
      <td><button type="button" class="st-rf-net" data-act="pick"${on ? ' aria-current="true"' : ''} title="Analyse ${stEsc(e.net)}">${who}</button></td>
      <td><select data-act="kind" aria-label="Type of ${stEsc(e.net)}"><option value="se"${e.kind === 'se' ? ' selected' : ''}>SE</option><option value="diff"${e.kind === 'diff' ? ' selected' : ''}>Diff</option></select></td>
      <td><input data-act="z0" type="number" min="1" max="500" step="0.1" value="${e.z0}" aria-label="Target impedance of ${stEsc(e.net)} in ohms"></td>
      <td><input data-act="tol" type="number" min="0.1" max="100" step="0.5" value="${e.tolPct}" aria-label="Tolerance of ${stEsc(e.net)} in percent"></td>
      <td><button type="button" data-act="del" class="st-rf-del" aria-label="Remove ${stEsc(e.net)} from the RF nets" title="Remove">×</button></td>
    </tr>${e.kind === 'diff' ? `
    <tr data-i="${i}" class="st-rf-sub${on ? ' on' : ''}"><td colspan="5"><label title="Check RF nets fails the pair when its intra-pair skew is over this limit">Max skew <input data-act="skew" type="number" min="0" max="1000" step="1" value="${e.skewPs ?? RfNets.DEFAULT_SKEW_PS}" aria-label="Max intra-pair skew of ${stEsc(e.net)} in picoseconds"> ps</label></td></tr>` : ''}`;
  }).join('');
  const dl = stEl('stRfNetNames');
  if (dl) {
    const listed = new Set(list.flatMap(e => e.pair ? [e.net, e.pair] : [e.net]));
    const names = (typeof simListNetTargets === 'function' ? simListNetTargets() : []).filter(n => !n.pour && !listed.has(n.net)).map(n => n.net);
    dl.innerHTML = names.slice(0, 2000).map(n => `<option value="${stEsc(n)}"></option>`).join('');
  }
}

// Add a net and make it the Studio target.
function rfnAdd(net) {
  const n = String(net || '').trim();
  if (!n) { rfnMsg('Type or pick a net name first.', true); return; }
  if (!D || !D.nets || !D.nets[n]) { rfnMsg(`There is no net called "${n}" on this board.`, true); return; }
  const before = rfnList();
  if (RfNets.find(before, n)) { rfnMsg(`${n} is already in the list.`); rfnPick(n); return; }
  const names = rfnNetNames();
  const partner = RfNets.pairPartner(n, names);
  const list = RfNets.add(before, n, partner ? { kind: 'diff', pair: partner, names } : {});
  if (list.length === before.length) { rfnMsg(`The RF list is full (${RfNets.MAX_NETS} nets).`, true); return; }
  rfnSave(list);
  const added = RfNets.find(list, n);
  rfnMsg(added.pair ? `Added ${n} as a differential pair with ${added.pair}.` : `Added ${n}.`);
  const inp = stEl('stRfAddNet'); if (inp) inp.value = '';
  stRefillTargets();
  rfnPick(n);
}

// Make a listed net the Studio target (the target select fires the rest).
function rfnPick(net) {
  const sel = stEl('stTarget');
  if (!sel) return;
  const i = simTargets.findIndex(t => t.type === 'net' && t.net === net);
  if (i < 0) { rfnMsg(`${net} has no routed traces to analyse.`, true); rfnRender(); return; }
  if (sel.value === String(i)) { rfnRender(); return; }
  sel.value = String(i);
  sel.dispatchEvent(new Event('change'));
}

// Copy the current RF net's target into the Studio's target fields, so the 2D
// verdict is judged against that net's own impedance. A differential entry's
// target is a pair impedance; the single-line check keeps its own fields.
function rfnApplyTarget() {
  const t = stCurrentTarget();
  const e = t && t.type === 'net' ? RfNets.find(rfnList(), t.net) : null;
  const note = stEl('stRfTargetNote');
  if (note) {
    note.hidden = !e;
    note.textContent = e ? (e.kind === 'diff'
      ? `RF net target: ${RfNets.describe(e)} (differential impedance; the single-line check below uses its own target).`
      : `RF net target: ${RfNets.describe(e)}. Editing the target here updates the RF net.`) : '';
  }
  if (!e || e.kind !== 'se') return false;
  const z = stEl('stTargetZ'), tol = stEl('stTol');
  let changed = false;
  if (z && +z.value !== e.z0) { z.value = e.z0; changed = true; }
  if (tol && +tol.value !== e.tolPct) { tol.value = e.tolPct; changed = true; }
  return changed;
}
// The target fields were edited while an RF net is the target: keep the net's entry in step.
function rfnTargetEdited() {
  const t = stCurrentTarget();
  const list = rfnList();
  const e = t && t.type === 'net' ? RfNets.find(list, t.net) : null;
  if (!e || e.kind !== 'se') return;
  const z = +stEl('stTargetZ').value, tol = +stEl('stTol').value;
  const patch = {};
  if (Number.isFinite(z) && z > 0) patch.z0 = z;
  if (Number.isFinite(tol) && tol > 0) patch.tolPct = tol;
  rfnSave(RfNets.update(list, e.net, patch));
  rfnRender();
  rfnApplyTarget(); // refresh the target note
}

function rfnWire() {
  const body = stEl('stRfBody');
  if (!body || body._rfnWired) return;
  body._rfnWired = true;
  body.addEventListener('click', ev => {
    const btn = ev.target.closest('button[data-act]');
    const tr = btn && btn.closest('tr[data-i]');
    if (!tr) return;
    const e = rfnList()[+tr.dataset.i];
    if (!e) return;
    if (btn.dataset.act === 'pick') rfnPick(e.net);
    else if (btn.dataset.act === 'del') {
      rfnSave(RfNets.remove(rfnList(), e.net));
      rfnMsg(`Removed ${e.net}.`);
      stRefillTargets();
      rfnApplyTarget();
      const next = stEl('stRfBody').querySelector('button[data-act="del"]') || stEl('stRfAddNet');
      if (next) next.focus();
    }
  });
  body.addEventListener('change', ev => {
    const el = ev.target.closest('[data-act]');
    const tr = el && el.closest('tr[data-i]');
    if (!tr) return;
    const list = rfnList(), e = list[+tr.dataset.i];
    if (!e) return;
    const act = el.dataset.act;
    let patch = null;
    if (act === 'kind') patch = { kind: el.value };
    else if (act === 'z0' && +el.value > 0) patch = { z0: +el.value };
    else if (act === 'tol' && +el.value > 0) patch = { tolPct: +el.value };
    else if (act === 'skew' && el.value !== '' && +el.value >= 0) patch = { skewPs: +el.value };
    if (!patch) { rfnRender(); return; }
    const next = RfNets.update(list, e.net, patch, rfnNetNames());
    rfnSave(next);
    if (act === 'kind') {
      const ne = RfNets.find(next, e.net);
      rfnMsg(ne.kind === 'diff' ? (ne.pair ? `${e.net} is now a differential pair with ${ne.pair}.` : `${e.net} is now differential; no partner net was found by name.`) : `${e.net} is now single-ended.`);
      stRefillTargets();
    }
    const t = stCurrentTarget();
    const isCur = t && t.type === 'net' && RfNets.find(next, t.net) === RfNets.find(next, e.net);
    rfnRender();
    if (isCur && rfnApplyTarget()) { stSaveOpts(stReadOpts()); stRun2D(); }
    const again = stEl('stRfBody').querySelector(`tr[data-i="${tr.dataset.i}"] [data-act="${act}"]`);
    if (again && document.activeElement === document.body) again.focus();
  });
  stEl('stRfAdd').addEventListener('click', () => rfnAdd(stEl('stRfAddNet').value));
  stEl('stRfAddNet').addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); rfnAdd(ev.target.value); } });
  stEl('stRfCheckAll').addEventListener('click', () => {
    if (!rfnList().length) { rfnMsg('Add an RF net first.', true); return; }
    rfcFromStudio();
  });
  stEl('stRfAddSel').addEventListener('click', () => {
    const item = state.selItem;
    const net = (item && item.net) || state.selNet || null;
    if (!net) { rfnMsg('Select a trace on the board first.', true); return; }
    rfnAdd(net);
  });
}
