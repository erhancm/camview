'use strict';
// Panel dialog: Boards list (mixed members), add-board controls and wiring.
const PANEL_KIND_NAME = { gerber: 'Gerber', odb: 'ODB++', pads: 'PADS' };
function renderPanelBoards() {
  const box = $('pnBoards');
  if (!box || !panelP) return;
  const s = panelSettings, multi = s.members.length > 0;
  const aa = $('pnAutoArrange'), am = $('pnAutoMsg');
  if (aa) aa.disabled = s.members.length < 2;
  // one Fill panel button: a grid of this board, or with mixed boards the copies of each
  const fill = $('pnFill');
  if (fill) fill.title = multi ? 'Choose how many copies of each board fill the fab profile\'s largest panel, then pack them'
    : 'Fit as many copies as the fab profile\'s largest panel allows, with the current frame and gaps, in either orientation';
  if (am) am.textContent = panelAutoLayoutNote;
  for (const id of ['pnCols', 'pnRows', 'pnRot']) {
    const el = $(id);
    if (!el) continue;
    el.disabled = multi;
    el.title = multi ? 'Mixed boards: use the Boards list below' : (el.title || '');
  }
  if (!multi) {
    box.innerHTML = `<div class="hint" style="white-space:nowrap">This board · ${s.cols} × ${s.rows} grid</div>`;
    return;
  }
  const rows = s.members.map(m => {
    const d = panelDesignById(m.design), name = m.design === 'primary' ? 'This board' : panelDesignTitle(m.design);
    const kind = d && d.kind ? ` <span class="hint">${escHtml(PANEL_KIND_NAME[d.kind] || d.kind)}</span>` : '';
    const ck = 'm:' + m.id, craw = panelExprRaw(ck, m.copies), cerr = panelFieldErrors[ck] || '';
    const copies = `<input type="text" inputmode="decimal" autocomplete="off" spellcheck="false" value="${escHtml(craw)}" data-mem-copies="${escHtml(m.id)}" aria-label="${escHtml(name)}: copies" title="Copies of this board in the panel: a number or expression" aria-describedby="memErr-${escHtml(m.id)}"${cerr ? ' aria-invalid="true"' : ''} style="width:4.6em">` +
      `<span class="dflt${cerr ? ' exprerr' : ''}" id="memErr-${escHtml(m.id)}" data-mem-err="${escHtml(m.id)}" role="status">${escHtml(cerr)}</span>`;
    const rot = `<select data-mem-rot="${escHtml(m.id)}" aria-label="${escHtml(name)}: rotation" title="Turn every copy counter-clockwise">${Panel.ROTATIONS.map(r => `<option value="${r}"${r === m.rot ? ' selected' : ''}>${r}°</option>`).join('')}</select>`;
    const mir = `<button type="button" class="rb-btn sm${m.mir ? ' on' : ''}" data-mem-mir="${escHtml(m.id)}" aria-pressed="${m.mir ? 'true' : 'false'}" aria-label="${escHtml(name)}: mirror" title="Mirror every copy left ↔ right (before the rotation)">⇄</button>`;
    const auto = m.at ? `<button type="button" class="rb-btn sm" data-mem-auto="${escHtml(m.id)}" title="Back to automatic flow">Auto</button>` : '';
    const del = m.design === 'primary' ? '' : `<button type="button" class="rb-btn sm" data-mem-del="${escHtml(m.id)}" aria-label="Remove ${escHtml(name)}" title="Remove this board from the panel">✕</button>`;
    return `<div style="display:flex;align-items:center;gap:3px;white-space:nowrap" data-mem-row="${escHtml(m.id)}">` +
      `<span style="min-width:5.5em;max-width:9em;overflow:hidden;text-overflow:ellipsis" title="${escHtml(name + (d && d.kind ? ' · ' + (PANEL_KIND_NAME[d.kind] || d.kind) : ''))}">${escHtml(name)}${kind}</span>${copies}${rot}${mir}${auto}${del}</div>`;
  }).join('');
  box.innerHTML = rows;
}
function panelAddFromTab(tab) {
  const v = tab && tab.primary;
  if (!v || !v.model || !v.source) return;
  const design = { id: panelNewDesignId(), title: tabTitle(tab) || v.files.layout || 'Board', kind: v.source.kind, source: panelCloneSource(v.source), files: Object.assign({}, v.files), model: v.model };
  panelAddDesign(design);
}
function panelOpenTabPicker() {
  const tabs = tabSet.items.filter(t => t.id !== tabSet.activeId && t.restoreState === 'ready' && t.primary && t.primary.model && t.primary.source);
  if (!tabs.length) { alert('No other open design tab to add. Open the design in another tab first.'); return; }
  let dlg = $('pnTabDlg');
  if (!dlg) {
    dlg = document.createElement('dialog');
    dlg.id = 'pnTabDlg';
    dlg.setAttribute('aria-label', 'Add a board from an open tab');
    dlg.innerHTML = '<h3 style="margin:0 0 8px">Add a board from an open tab</h3><div id="pnTabList" style="display:flex;flex-direction:column;gap:6px;min-width:240px"></div><div style="margin-top:10px;text-align:right"><button type="button" id="pnTabCancel">Cancel</button></div>';
    document.body.append(dlg);
    dlg.querySelector('#pnTabCancel').onclick = () => dlg.close();
    dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
  }
  const host = dlg.querySelector('#pnTabList');
  host.innerHTML = '';
  for (const t of tabs) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = `${tabTitle(t)} · ${PANEL_KIND_NAME[t.primary.source.kind] || t.primary.source.kind}`;
    b.style.textAlign = 'left';
    b.onclick = () => { dlg.close(); panelAddFromTab(t); };
    host.append(b);
  }
  dlg.showModal();
}
async function panelImportFromFile(files) {
  if (!files || !files.length || panelImportFromFile.busy) return;
  panelImportFromFile.busy = true;
  const fromId = tabSet.activeId;
  try {
    await newTab({ skipImportsWait: true });
    const tmpId = tabSet.activeId;
    if (!tmpId || tmpId === fromId) return;
    await openFiles(files, 'primary', { replace: true, ask: false });
    const v = variants.primary;
    if (!v.model || !v.source) {
      await closeTab(tmpId);
      if (tabSet.activeId !== fromId) await switchToTab(fromId);
      alert('No supported design found in that file. Pick Gerber + drills, an ODB++ job or a PADS layout.');
      return;
    }
    const design = { title: v.files.layout || v.source.name || 'Board', kind: v.source.kind, source: panelCloneSource(v.source), files: Object.assign({}, v.files), model: v.model };
    await closeTab(tmpId);
    if (tabSet.activeId !== fromId) await switchToTab(fromId);
    design.id = panelNewDesignId();
    panelAddDesign(design);
  } catch (e) {
    console.error(e);
    if (tabSet.activeId !== fromId) { try { await switchToTab(fromId); } catch (err) { /* ignore */ } }
    alert('Could not add that design: ' + e.message);
  } finally {
    panelImportFromFile.busy = false;
  }
}

// ---- Boards list and add-board controls (Panel tab) ----
{
  const box = $('pnBoards');
  if (box) {
    box.addEventListener('change', e => {
      const c = e.target.closest('[data-mem-copies]');
      if (c) {
        setPanelExprField('m:' + c.dataset.memCopies, c.value);
        return;
      }
      const r = e.target.closest('[data-mem-rot]');
      if (r) panelUpdateMember(r.dataset.memRot, { rot: +r.value || 0 });
    });
    box.addEventListener('click', e => {
      const del = e.target.closest('[data-mem-del]');
      if (del) { panelRemoveMember(del.dataset.memDel); return; }
      const auto = e.target.closest('[data-mem-auto]');
      if (auto) { panelUpdateMember(auto.dataset.memAuto, { at: null }); return; }
      const mir = e.target.closest('[data-mem-mir]');
      if (mir) {
        const cur = panelSettings.members.find(m => m.id === mir.dataset.memMir);
        if (cur) panelUpdateMember(cur.id, { mir: !cur.mir });
      }
    });
  }
  const aa = $('pnAutoArrange');
  if (aa) aa.onclick = () => panelAutoArrange();

  const addFile = $('pnAddFile'), addTab = $('pnAddTab');
  if (addFile) {
    const input = document.createElement('input');
    input.type = 'file'; input.multiple = true; input.hidden = true;
    input.id = 'pnFileInput';
    const ref = $('file');
    if (ref && ref.accept) input.accept = ref.accept;
    document.body.append(input);
    addFile.onclick = () => { if (!panelP) return; input.click(); };
    input.onchange = () => {
      const files = [...input.files];
      input.value = '';
      if (files.length) panelImportFromFile(files);
    };
  }
  if (addTab) addTab.onclick = () => { if (panelP) panelOpenTabPicker(); };
}
