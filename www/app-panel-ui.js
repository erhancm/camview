'use strict';
// Panelize: export, panel dialog markup and wiring.
// ---- export ----
// route A: Gerber in, Gerber out; route B: ODB++ in, ODB++ out (both lossless, from the source files);
// route C: any other pair, through PanelConvert's model of true geometry (PADS, Gerber -> ODB++, ODB++ -> Gerber)
let panelExportReport = null, panelExportMsg = '', panelExporting = false;
let textStep = 0.5; // nudge interval for rail texts (mm), as last typed
const SRC_NAME = { gerber: 'Gerber', odb: 'ODB++', pads: 'PADS' };
function panelExportState() {
  const src = variants.primary.source;
  if (!src || !SRC_NAME[src.kind]) return { ok: false, why: 'Export needs a board opened from Gerber files, an ODB++ job or a PADS layout.' };
  const out = exportSettings().format; // chosen in the export window (app-export.js), kept per board
  // mixed boards: each design is converted and moved into one panel-coordinate board (panel-export-mixed.js)
  if (panelSettings && panelSettings.members.length) return { ok: true, kind: src.kind, out, route: 'C', mixed: true };
  const route = src.kind === out ? (out === 'gerber' ? 'A' : 'B') : 'C';
  if (src.kind === 'odb' && variants.primary.model && variants.primary.model.copies) return { ok: false, kind: src.kind, out, route, why: 'This ODB++ job is already a panel (step ' + variants.primary.model.step + ' repeats other steps); it cannot be panelized again.' };
  return { ok: true, kind: src.kind, out, route };
}
// Parts for the assembly XY, in board mm: those with a placement (PADS, ODB++, Gerber X3 component layers).
function panelPartsOf(M) {
  if (!M || !M.parts) return [];
  const k = unitMM(M.units);
  return Object.values(M.parts).filter(p => Number.isFinite(p.rot) && Number.isFinite(p.x) && Number.isFinite(p.y)).map(p => {
    const v = Object.entries(p.attrs || {}).find(([n]) => /^value$/i.test(n));
    return { ref: p.label || p.ref, value: (v && v[1]) || p.ptype || '', pkg: p.decal || '', x: p.x * k, y: p.y * k, rot: p.rot, side: p.mir ? 'bottom' : 'top' };
  });
}
function panelParts() { return panelPartsOf(variants.primary.model); }
// Mixed panels: every member design's parts, tagged with the design id so each
// board gets only the parts of its own design in the assembly XY.
function panelMixedParts() {
  const out = [], seen = new Set();
  for (const m of (panelSettings && panelSettings.members) || []) {
    if (seen.has(m.design)) continue;
    seen.add(m.design);
    const M = m.design === 'primary' ? variants.primary.model : panelDesignModel(m.design);
    for (const p of panelPartsOf(M)) out.push(Object.assign({ design: m.design }, p));
  }
  return out;
}
function panelMixedDesignNames() {
  const out = {};
  for (const m of (panelSettings && panelSettings.members) || []) {
    if (m.design in out) continue;
    const d = panelDesignById(m.design);
    if (d && d.title) out[m.design] = d.title;
  }
  return out;
}
const PANEL_KIND_NAME = { gerber: 'Gerber', odb: 'ODB++', pads: 'PADS' };
function renderPanelBoards() {
  const box = $('pnBoards');
  if (!box || !panelP) return;
  const s = panelSettings, multi = s.members.length > 0;
  const aa = $('pnAutoArrange'), am = $('pnAutoMsg');
  if (aa) aa.disabled = s.members.length < 2;
  if (am) am.textContent = panelAutoLayoutNote;
  for (const id of ['pnCols', 'pnRows', 'pnRot', 'pnFill']) {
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
    const copies = `<input type="number" min="1" max="100" step="1" value="${m.copies}" data-mem-copies="${escHtml(m.id)}" aria-label="${escHtml(name)}: copies" title="Copies of this board in the panel" style="width:3.4em">`;
    const rot = `<select data-mem-rot="${escHtml(m.id)}" aria-label="${escHtml(name)}: rotation" title="Turn every copy counter-clockwise">${Panel.ROTATIONS.map(r => `<option value="${r}"${r === m.rot ? ' selected' : ''}>${r}°</option>`).join('')}</select>`;
    const auto = m.at ? `<button type="button" class="rb-btn sm" data-mem-auto="${escHtml(m.id)}" title="Back to automatic flow">Auto</button>` : '';
    const del = m.design === 'primary' ? '' : `<button type="button" class="rb-btn sm" data-mem-del="${escHtml(m.id)}" aria-label="Remove ${escHtml(name)}" title="Remove this board from the panel">✕</button>`;
    return `<div style="display:flex;align-items:center;gap:3px;white-space:nowrap" data-mem-row="${escHtml(m.id)}">` +
      `<span style="min-width:5.5em;max-width:9em;overflow:hidden;text-overflow:ellipsis" title="${escHtml(name + (d && d.kind ? ' · ' + (PANEL_KIND_NAME[d.kind] || d.kind) : ''))}">${escHtml(name)}${kind}</span>${copies}${rot}${auto}${del}</div>`;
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
function syncPanelUI() {
  if (!panelP) return;
  panelCutFinding();
  renderPanelLayers();
  renderPanelBoards();
  const s = panelSettings, P = panelP, prof = PanelProfiles.byId(s.profile);
  const setIf = (id, v) => { const el = $(id); if (document.activeElement !== el) el.value = v; };
  setIf('pnProfile', s.profile); setIf('pnFrame', s.frame); setIf('pnRot', String(s.rot));
  setIf('pnCols', s.cols); setIf('pnRows', s.rows);
  $('pnVcut').classList.toggle('on', s.method === 'vcut'); $('pnVcut').setAttribute('aria-pressed', String(s.method === 'vcut'));
  $('pnMill').classList.toggle('on', s.method === 'milling'); $('pnMill').setAttribute('aria-pressed', String(s.method === 'milling'));
  $('pnSummary').innerHTML = `<b>${fmtMM(P.w)} × ${fmtMM(P.h)} mm</b> · ${P.boards.length} board${P.boards.length === 1 ? '' : 's'} ${s.members.length ? `(${P.members.length} board type${P.members.length === 1 ? '' : 's'})` : `(${s.cols} × ${s.rows})`}<br>` +
    `Board ${fmtMM(P.board.w)} × ${fmtMM(P.board.h)} mm · gaps ${fmtMM(P.gaps.gapX)} / ${fmtMM(P.gaps.gapY)} mm · ${escHtml(prof.name)} limits ${P.rules.panelMin.join(' × ')} to ${P.rules.panelMax.join(' × ')} mm`;
  if (s.members.length) {
    $('pnSummary').innerHTML += '<br><span class="hint">Mixed boards: drag a board to place it; checks and marks run over every copy; export from Export panel…</span>';
    if (panelAutoLayoutNote) $('pnSummary').innerHTML += `<br><b class="hint">${escHtml(panelAutoLayoutNote)}</b>`;
  } else if (s.method === 'vcut') {
    const n = P.vscores.filter(v => !v.off).length, off = P.vscores.length - n, moved = P.vscores.filter(v => !v.off && v.shift).length;
    $('pnSummary').innerHTML += `<br>${n} V-score${n === 1 ? '' : 's'}${off ? `, ${off} removed` : ''}${moved ? `, ${moved} moved` : ''} · groove ${fmtMM(P.vcut.angle)}°, web ${fmtMM(P.vcut.web)} mm of ${fmtMM(P.vcut.thickness)} mm` +
      (n || off ? '<br><span class="hint">Click a score to remove or restore it; drag it to move it.</span>' : '');
    if (P.routes) {
      const rs = P.routes.slots, ron = rs.filter(q => !q.off).length, roff = rs.length - ron;
      if (rs.length) { const ub = P.routes.usedBits || [P.routes.params.bit]; $('pnSummary').innerHTML += `<br>${ron} router slot${ron === 1 ? '' : 's'}${roff ? `, ${roff} removed` : ''} · bit${ub.length === 1 ? '' : 's'} ${ub.map(fmtMM).join(' / ')} mm`; }
      const gaps = P.routes.gaps || [];
      if (gaps.length) {
        const total = gaps.reduce((a, g) => a + g.len, 0);
        const nSmall = (P.routes.skipped && P.routes.skipped.small) || 0;
        $('pnSummary').innerHTML += `<br><b class="bad">⚠ ${gaps.length} unmilled stretch${gaps.length === 1 ? '' : 'es'}, ${fmtMM(total)} mm: the board stays joined to the panel there.</b>` +
          (nSmall ? ` <b class="bad">${nSmall} cut-out${nSmall === 1 ? '' : 's'} too narrow for the bit.</b>` : '') +
          `<br><span class="hint">Click a warning below to see it; extend or add a slot by hand, or use a smaller bit.</span>`;
      } else if (P.routes.skipped && P.routes.skipped.small) {
        $('pnSummary').innerHTML += `<br><b class="bad">⚠ ${P.routes.skipped.small} cut-out${P.routes.skipped.small === 1 ? '' : 's'} in the board outline ${P.routes.skipped.small === 1 ? 'is' : 'are'} too narrow for the Ø${fmtMM(P.routes.params.bit)} mm bit and cannot be routed.</b>`;
      }
    }
  } else if (P.mill) {
    const T = P.mill.tabs, on = T.filter(t => !t.off && !t.missing).length, off = T.filter(t => t.off).length, moved = T.filter(t => !t.off && t.moved).length, MP = P.mill.params;
    $('pnSummary').innerHTML += `<br>${on} tab${on === 1 ? '' : 's'} of ${fmtMM(MP.w)} mm${off ? `, ${off} removed` : ''}${moved ? `, ${moved} moved` : ''} · ${P.mill.bites.length} mouse-bite holes Ø${fmtMM(MP.d)} mm · slots ${fmtMM(MP.cutter)} mm` +
      (T.length ? '<br><span class="hint">Click a tab to remove or restore it; drag it along its edge.</span>' : '');
  }
  if (P.marks) {
    const K = P.marks, nf = new Set(K.fids.map(f => f.id)).size, bf = panelBoardData().fids;
    const sides = (K.params.fid.sides === 'both' ? 'top and bottom' : K.params.fid.sides) + (panelSettings.fid.sides === 'auto' ? ', as on the board' : '');
    $('pnSummary').innerHTML += `<br>${K.params.fid.sides === 'none' ? 'No panel fiducials' : `${nf} fiducial${nf === 1 ? '' : 's'} (${escHtml(sides)}, ${fmtMM(K.params.fid.d)} mm)`} · ${K.tools.length} tooling hole${K.tools.length === 1 ? '' : 's'}` +
      ` · board fiducials: ${bf.length ? bf.length + ' found' : 'none found'}` + (P.holes && P.holes.length ? ` · ${P.holes.length} round hole${P.holes.length === 1 ? '' : 's'} drilled (${P.circleTools.map(t => 'Ø' + fmtMM(t.d)).join(', ')}${P.circleTools.every(t => !t.plated) ? ', non-plated' : ''})` : '') +
      (K.fids.length || K.tools.length ? '<br><span class="hint">Drag a fiducial or tooling hole to move it; right-click (or a long press) removes it.</span>' : '');
  }
  $('pnFindings').innerHTML = findingsHtml(P.findings);
  {
    const st = panelExportState();
    $('pnExport').disabled = !st.ok || panelExporting;
    const off = panelBoardData().offBoard;
    setLabel($('pnExport'), 'Export panel (' + (st.out === 'odb' ? 'ODB++' : 'Gerber') + ')…');
    const conv = st.route === 'C' ? ` Converted from ${SRC_NAME[st.kind]}: lines, arcs and pad shapes are kept; anything approximated is listed in the README.` : '';
    if (!panelExporting) $('pnExportNote').textContent = st.ok ? (panelExportMsg || conv.trim() && (st.out === 'odb'
      ? `An ODB++ job of the board (step PCB) with a panel step that repeats it, plus ${s.method === 'milling' ? 'the routed contour as its profile, mouse bites' : 'a V-score layer' + (P.routes && P.routes.slots.some(q => !q.off) ? ', a router-slot layer' : '')}, fiducials, tooling holes and texts.` + conv
      : `Gerber and Excellon, one copy per board, with ${s.method === 'milling' ? 'the routed contour on the outline, mouse bites' : 'the V-score file' + (P.routes && P.routes.slots.some(q => !q.off) ? ', the router slots in their own file' : '')}, fiducials, tooling holes and texts.` + conv) || (st.out === 'odb'
      ? `The ODB++ job with a panel step that repeats the board step, plus ${s.method === 'milling' ? 'the routed contour as its profile, mouse bites' : 'a V-score layer' + (P.routes && P.routes.slots.some(q => !q.off) ? ', a router-slot layer' : '')}, fiducials, tooling holes and texts. The Output tab in Advanced settings lists what goes in.`
      : `Gerber and Excellon, one copy per board, with ${s.method === 'milling' ? 'the routed contour on the outline, mouse bites' : 'the V-score file' + (P.routes && P.routes.slots.some(q => !q.off) ? ', the router slots in their own file' : '')}, fiducials, tooling holes and texts. The Output tab in Advanced settings lists what goes in.`) +
      (off ? ` ${off} object${off === 1 ? '' : 's'} outside the board outline ${off === 1 ? 'is' : 'are'} left out of the preview and the export.` : '')) : st.why;
  }
  if (!$('dlgPanel').hidden) renderPanelDialog();
}
// One numeric setting row of the settings window: empty = the profile's value.
function numRow(id, label, value, dflt, unit, title, dfltText = 'from profile') {
  return `<label for="${id}" title="${escHtml(title || '')}">${escHtml(label)}</label>` +
    `<input type="number" id="${id}" min="0" step="0.1" value="${value ?? ''}" placeholder="${fmtMM(dflt)}" title="${escHtml(title || '')}">` +
    `<span class="dflt">${value == null ? dfltText : unit}</span>`;
}
// Extra turns per column (top), per row (left) and per copy (the grid,
// arranged as on the panel: top row first). Each adds to the panel's rotation
// and the pattern.
const PANEL_TURN_GRID_MAX = 20;
function panelTurnsHtml(s, P) {
  const opt = v => Panel.ROTATIONS.map(r => `<option value="${r}"${r === (v || 0) ? ' selected' : ''}>+${r}°</option>`).join('');
  const edits = Object.keys(s.rowRot).length + Object.keys(s.colRot).length + Object.keys(s.cellRot).length;
  let h = '<h4>Turns per row, column and copy</h4>';
  if (s.rows > PANEL_TURN_GRID_MAX || s.cols > PANEL_TURN_GRID_MAX) {
    h += `<p class="note">The turn grid is shown up to ${PANEL_TURN_GRID_MAX} × ${PANEL_TURN_GRID_MAX} copies.</p>`;
    return h;
  }
  h += '<table class="turns"><thead><tr><th></th>';
  for (let c = 0; c < s.cols; c++) h += `<th><select data-turn="col:${c}" aria-label="Column ${c + 1}: extra turn" title="Column ${c + 1}: extra turn">${opt(s.colRot[c])}</select></th>`;
  h += '</tr></thead><tbody>';
  for (let r = s.rows - 1; r >= 0; r--) {
    h += `<tr><th><select data-turn="row:${r}" aria-label="Row ${r + 1} from the bottom: extra turn" title="Row ${r + 1} from the bottom: extra turn">${opt(s.rowRot[r])}</select></th>`;
    for (let c = 0; c < s.cols; c++) {
      const i = r * s.cols + c, b = P.boards[i], own = s.cellRot[r + '_' + c] || 0;
      const tip = `Copy ${i + 1} (column ${c + 1}, row ${r + 1} from the bottom): turned ${b.rot}°${own ? `, ${own}° of it its own` : ''}. Click: +90°, Shift+click: −90°.`;
      h += `<td><button data-turn="cell:${r}_${c}" data-i="${i}" class="${own ? 'own' : ''}${i === state.selInst ? ' sel' : ''}" title="${escHtml(tip)}" aria-label="${escHtml(tip)}"><span class="arw" style="transform: rotate(${-b.rot}deg)">▲</span> ${b.rot}°</button></td>`;
    }
    h += '</tr>';
  }
  h += '</tbody></table>';
  h += `<p class="note">The arrow shows where each copy's top points. A copy's turn is the rotation + pattern + its column + its row + its own; outlined copies have their own turn.${P.uniform ? '' : ' Copies turned a quarter against the others make their column wider or their row taller and sit centred in it.'}</p>`;
  if (edits || s.pattern !== 'none') h += '<p><button id="dpTurnReset">Clear the pattern and every extra turn</button></p>';
  return h;
}
// The panel's fiducials ('f') or tooling holes ('t') with their positions,
// editable: one row per spot (top and bottom fiducials share it), the removed
// automatic ones at the end to restore.
function panelMarkTableHtml(s, P, kind) {
  const K = P.marks, seen = new Set(), rows = [], fid = kind === 'f';
  for (const m of fid ? K.fids : K.tools) {
    if (seen.has(m.id)) { rows.find(r => r.id === m.id).sides.push(m.side); continue; }
    seen.add(m.id); rows.push({ id: m.id, x: m.x, y: m.y, sides: fid ? [m.side] : [], auto: m.auto, moved: !!m.moved });
  }
  const off = Object.keys(s.medit).filter(k => k[0] === kind && s.medit[k] === 'off').sort();
  if (!rows.length && !off.length) return '';
  const name = id => (id[0] === 'x' ? 'Added ' : fid ? 'Auto ' : 'Hole ') + (+id.slice(1) + 1);
  const xy = (id, a, v) => `<input type="number" step="0.01" id="dpM${a}_${id}" data-mxy="${id}" value="${+v.toFixed(3)}" style="width:6.5em" aria-label="${name(id)}: ${a} (mm)">`;
  let h = `<h4>${fid ? 'Panel fiducials' : 'Tooling holes'}</h4><table class="fidxy"><thead><tr><th>${fid ? 'Fiducial' : 'Hole'}</th><th>X (mm)</th><th>Y (mm)</th>${fid ? '<th>Side</th>' : ''}<th></th></tr></thead><tbody>`;
  for (const r of rows) {
    const state = r.auto && r.moved ? ' <span class="dflt">moved</span>' : '';
    const acts = (r.moved ? `<button data-mid="${r.id}" data-mact="reset" title="Back to its automatic place">Reset</button> ` : '') + `<button data-mid="${r.id}" data-mact="off" title="Remove this ${fid ? 'fiducial' : 'hole'}">✕</button>`;
    h += `<tr><td>${name(r.id)}${state}</td><td>${xy(r.id, 'X', r.x)}</td><td>${xy(r.id, 'Y', r.y)}</td>${fid ? `<td>${escHtml(r.sides.join(', '))}</td>` : ''}<td style="white-space:nowrap">${acts}</td></tr>`;
  }
  for (const id of off) h += `<tr class="off"><td>${name(id)} <span class="dflt">removed</span></td><td></td><td></td>${fid ? '<td></td>' : ''}<td><button data-mid="${id}" data-mact="reset" title="Put it back">Restore</button></td></tr>`;
  h += `</tbody></table><p class="note">Centres in panel mm, from the panel's lower-left corner (${fmtMM(P.w)} × ${fmtMM(P.h)} mm), as in the exported files. Typing a position or dragging on the canvas sets it; the checks below still apply.</p>`;
  return h;
}
// V-cut router slots: the tool table, per-section bits, the automatic routing
// and the operator's own slots.
const ROUTER_BITS = [0.8, 1, 1.2, 1.5, 1.6, 2, 2.4, 3];
let panelAutoReport = null;
function panelRoutesHtml(s, P) {
  const R = P.routes;
  if (!R) return '';
  const RP = R.params, auto = R.slots.filter(q => q.auto), off = auto.filter(q => q.off).length;
  const def = s.rout.bit ?? RP.bit, tools = s.rout.tools || [];
  const bits = [...new Set([...ROUTER_BITS, def, ...tools, ...R.sections.map(x => x.bit), ...R.usedBits].filter(v => Number.isFinite(v) && v >= 0.1))].sort((a, b) => a - b);
  let h = '<h4>Router tools</h4><div class="grid">';
  h += `<label for="dpRBit" title="The bit used for a section that has no bit of its own. The profile's routing width is the fallback.">Default bit</label>` +
    `<select id="dpRBit"><option value=""${s.rout.bit == null ? ' selected' : ''}>Profile (Ø${fmtMM(RP.profileBit)} mm)</option>` +
    bits.map(b => `<option value="${b}"${Math.abs((s.rout.bit ?? 0) - b) < 1e-9 ? ' selected' : ''}>Ø${b} mm</option>`).join('') + '</select><span class="dflt">mm</span>';
  h += `<span>Tools for auto-route</span><span class="toolChips">` +
    bits.map(b => `<label title="${b < RP.min ? 'Below ' + escHtml(PanelProfiles.byId(s.profile).name) + '\'s smallest router bit (' + fmtMM(RP.min) + ' mm)' : ''}"><input type="checkbox" data-rtool="${b}" value="${b}"${tools.includes(b) ? ' checked' : ''}>Ø${b}</label>`).join('') + '</span><span></span>';
  h += numRow('dpROver', 'Overrun past the edge', s.rout.overrun, RP.overrun, 'mm', 'How far an automatic slot runs on past the end of its board edge, so the bit clears the corner. Stops short where the bit would touch another copy. Empty: 0.5 mm', 'default, mm');
  h += '</div>';
  h += '<p><button id="dpRAuto" title="Use the largest tool that routes each section; a section with up to 1 mm left keeps its larger bit">Auto-route (most efficient)</button> ' +
    '<button id="dpRAll" title="Use the default bit for every section">Default for all sections</button> ' +
    (off || Object.keys(s.rout.sectBits || {}).length ? '<button id="dpRReset" title="Restore the automatic slots and their automatic bits">Reset the automatic slots</button>' : '') + '</p>';
  if (panelAutoReport) {
    const rep = panelAutoReport, parts = Object.entries(rep.byBit).sort((a, b) => b[0] - a[0]).map(([b, n]) => `Ø${fmtMM(+b)} mm on ${n} section${n === 1 ? '' : 's'}`);
    h += `<p class="note">Auto-route: ${parts.join(', ')}; ${fmtMM(rep.totalGap)} mm left unmilled in total (up to 1 mm per section is accepted).</p>`;
  }
  h += `<p class="note">Each section of board edge can use its own bit. Auto-route picks the largest tool that cuts the section (a sliver of up to 1 mm is accepted), so one bit need not do everything. Change a section's bit in the table; the slot's centre line and width follow it. Slots stop where the bit would touch another copy.</p>`;
  if (R.sections.length) {
    h += '<table class="fidxy sectable"><thead><tr><th>Section</th><th>Edge</th><th>Unmilled</th><th>Bit</th><th></th></tr></thead><tbody>';
    for (const sec of R.sections) {
      const own = s.rout.sectBits && s.rout.sectBits[sec.id];
      h += `<tr data-sec="${escHtml(sec.id)}"${sec.gapLen ? ' class="hasgap"' : ''}><td>Copy ${sec.copy + 1} · section ${sec.index + 1}</td><td>${fmtMM(sec.len)} mm</td>` +
        `<td class="${sec.gapLen ? 'bad' : sec.slots ? 'ok' : 'bad'}">${sec.slots ? (sec.gapLen ? fmtMM(sec.gapLen) + ' mm' : 'cut') : 'no slot'}</td><td>` +
        `<select data-secbit="${escHtml(sec.id)}" title="Bit for this section">` +
        `<option value=""${!own ? ' selected' : ''}>default · Ø${fmtMM(RP.bit)}</option>` +
        bits.map(b => `<option value="${b}"${Math.abs((own || 0) - b) < 1e-9 ? ' selected' : ''}>Ø${b} mm</option>`).join('') +
        `</select></td><td><button data-seclocate="${escHtml(sec.id)}" title="Show this section on the canvas">Show</button></td></tr>`;
    }
    h += '</tbody></table><p class="note">Unmilled is the stretch of that section no slot reaches. The canvas marks it red; click Show to zoom there, or change the bit in the row.</p>';
  }
  const editedEnds = Object.entries(s.routEnds).filter(([id]) => R.slots.some(q => q.id === id && !q.off));
  if (editedEnds.length) {
    h += '<table class="fidxy"><thead><tr><th>Slot extended by hand</th><th>From</th><th>To</th><th></th></tr></thead><tbody>';
    editedEnds.forEach(([id, e]) => { h += `<tr><td>${escHtml(id)}</td><td>(${fmtMM(e[0])}, ${fmtMM(e[1])})</td><td>(${fmtMM(e[2])}, ${fmtMM(e[3])})</td><td><button data-rreset="${escHtml(id)}" title="Back to the automatic ends">Reset</button></td></tr>`; });
    h += '</tbody></table>';
  }
  h += `<p class="note">${auto.length ? `${auto.length} slot${auto.length === 1 ? '' : 's'} placed where a board edge leaves the score lines (notches, rounded or chamfered corners, cut-outs, sides set back from their score)${off ? `, ${off} removed by hand` : ''}.` : 'No board edge leaves the score lines, so no slot is needed.'} ` +
    `Slots are the bit's centre line, drawn at its width: what the router removes. On the canvas, drag a slot's end to extend or trim it, click an automatic slot to remove or restore it, Shift+drag draws a slot of your own, right-click (or a long press) removes one. Slots go to their own file (Gerber …-Mill.gbr, or an ODB++ ROUT layer).</p>`;
  if (s.routAdd.length) {
    const inp = (i, k, v) => `<input type="number" step="0.01" id="dpR${k}_${i}" data-rxy="${i}" value="${+(+v).toFixed(3)}" style="width:5.5em" aria-label="Slot ${i + 1}: ${k} (mm)">`;
    h += '<table class="fidxy"><thead><tr><th>Your slot</th><th>X1</th><th>Y1</th><th>X2</th><th>Y2</th><th>Bit</th><th></th></tr></thead><tbody>';
    s.routAdd.forEach((q, i) => { h += `<tr><td>Slot ${i + 1}</td><td>${inp(i, 'x0', q.x0)}</td><td>${inp(i, 'y0', q.y0)}</td><td>${inp(i, 'x1', q.x1)}</td><td>${inp(i, 'y1', q.y1)}</td><td>Ø${fmtMM(def)}</td><td><button data-rdel="${i}" title="Remove this slot">✕</button></td></tr>`; });
    h += `</tbody></table><p class="note">Cutter centre line, start to end, in panel mm from the panel's lower-left corner (${fmtMM(P.w)} × ${fmtMM(P.h)} mm). Hand slots use the default bit.</p>`;
  }
  h += '<p><button id="dpRAdd">Add a slot</button></p>';
  return h;
}
function panelMillHtml(s, P) {
  if (s.method !== 'vcut') {
    return '<p class="note">This is a milled panel: the routed contour is the board shape, held by tabs with mouse bites. The cutter is the gap width (' + fmtMM(Math.min(P.gaps.gapX, P.gaps.gapY)) + ' mm); tab and mouse-bite settings are on the Separation tab. A separate router-slot layer is only used on V-cut panels.</p>';
  }
  return panelRoutesHtml(s, P);
}
function setPanelTurn(kind, at, rot) {
  panelSettings = Panel.editTurn(panelSettings, kind, at, rot);
  relayoutPanel(false);
}
// The Checks tab: findings grouped by level, worst first; data-f keeps the
// index into P.findings so a click still zooms to the spot.
function panelChecksHtml(list) {
  if (!list.length) return '<ul class="findings"><li class="ok">No problems found for this profile.</li></ul>';
  const groups = [['error', 'Errors'], ['warn', 'Warnings'], ['info', 'Notes']];
  let h = list.some(f => f.bb) ? '<p class="note">Click an underlined check to zoom the panel to it.</p>' : '';
  for (const [lv, title] of groups) {
    const items = list.map((f, i) => [f, i]).filter(([f]) => f.level === lv);
    if (!items.length) continue;
    h += `<h4>${title} (${items.length})</h4><ul class="findings">` + items.map(([f, i]) =>
      `<li class="${f.level}${f.bb ? ' spot' : ''}"${f.bb ? ` data-f="${i}" title="Show where on the panel"` : ''}>${escHtml(f.text)}</li>`).join('') + '</ul>';
  }
  return h;
}
// Count of errors / warnings on the Checks tab button.
function panelCheckBadge(list) {
  const nE = list.filter(f => f.level === 'error').length, nW = list.filter(f => f.level === 'warn').length;
  $('dpCheckBadge').innerHTML = (nE ? `<b class="e">${nE}</b>` : '') + (nW ? `<b class="w">${nW}</b>` : '');
}
// Long explanations show two lines; "more" opens the rest. What was opened
// stays open across re-renders (keyed by tab and note number).
const panelNotesOpen = new Set();
function panelClampNotes(body) {
  body.querySelectorAll('p.note').forEach((p, i) => {
    if (p.textContent.length < 220) return;
    const key = panelTabShown + ':' + i, b = document.createElement('a');
    b.href = '#'; b.className = 'more';
    const set = open => { p.classList.toggle('clamp', !open); b.textContent = open ? 'less' : 'more…'; };
    set(panelNotesOpen.has(key));
    b.onclick = e => { e.preventDefault(); const open = !panelNotesOpen.has(key); open ? panelNotesOpen.add(key) : panelNotesOpen.delete(key); set(open); };
    p.after(b);
  });
}
// Copper balancing / thieving: the zones, each with its own pattern.
function panelBalanceHtml(s, P) {
  const B = PanelBalance.normalize(s.balance), R = P.balance;
  let h = '<div class="grid"><label for="dpBalOn">Copper balance</label><label><input type="checkbox" id="dpBalOn"' + (B.on ? ' checked' : '') + '> add copper thieving to the panel</label><span></span></div>';
  if (!B.on) return h + '<p class="note">Off. Turn it on to add small disconnected copper features (thieving) to the rails and the empty panel area, so the plating current spreads evenly over the panel. Each zone has its own pattern, size, pitch and clearance.</p>';
  const total = R.features.length;
  h += `<p class="note">${total ? `${total} feature${total === 1 ? '' : 's'}: ${R.counts.top} on the top, ${R.counts.bottom} on the bottom${R.counts.inner ? `, ${R.counts.inner} on inner layers` : ''}; ${fmtMM(R.area.top + R.area.bottom + R.area.inner)} mm² of copper added.` : 'No feature fits the zones yet: see the notes under each zone.'} They are placed clear of every board edge, score line, router slot, tab, fiducial and hole, and never inside a board.</p>`;
  B.zones.forEach((z, i) => {
    const zr = (R.zones || [])[i] || {}, n = zr.count || 0;
    h += `<h4>Zone ${i + 1} <span class="dflt">${n ? `${n} placed` : 'nothing placed'}</span>` + (B.zones.length > 1 ? ` <button data-balrm="${i}" title="Remove this zone">✕</button>` : '') + '</h4>';
    h += '<div class="grid">';
    h += `<label for="dpBalW${i}">Where</label><select id="dpBalW${i}" title="The rails: the frame around the boards. The gaps: the free panel area outside the rails and the boards. The whole free panel: both. No zone places copper inside a board">${Object.entries(PanelBalance.WHERES).map(([k, v]) => `<option value="${k}"${k === z.where ? ' selected' : ''}>${escHtml(v)}</option>`).join('')}</select><span></span>`;
    h += `<label for="dpBalS${i}">Sides</label><select id="dpBalS${i}" title="The copper layers that get the thieving, and the solder-mask openings if they are on">${Object.entries(PanelBalance.SIDES).map(([k, v]) => `<option value="${k}"${k === z.sides ? ' selected' : ''}>${escHtml(v)}</option>`).join('')}</select><span class="dflt">copper layers</span>`;
    h += `<label for="dpBalP${i}">Pattern</label><select id="dpBalP${i}">${Object.entries(PanelBalance.PATTERNS).map(([k, v]) => `<option value="${k}"${k === z.pattern ? ' selected' : ''}>${escHtml(v)}</option>`).join('')}</select><span></span>`;
    h += numRow('dpBalF' + i, 'Copper fill', z.fill, 0, '%', 'Target share of this zone\'s free area to cover with copper: the pitch is solved to land on it, and the achieved % is shown below. 0 = set the pitch yourself', 'off, own pitch');
    h += numRow('dpBalZ' + i, 'Size', z.size, 1, 'mm', 'The width across one feature (a dot\'s diameter, a square\'s side) or the width of a line for the rib patterns');
    if (z.fill > 0) {
      h += `<label>Pitch</label><span>${zr.pitchX ? `${fmtMM(zr.pitchX)} × ${fmtMM(zr.pitchY)} mm` : '—'} <span class="dflt">solved for ${z.fill}%</span></span><span></span>`;
    } else {
      h += numRow('dpBalX' + i, 'Pitch across', z.pitchX, 2.5, 'mm', 'Centre to centre, left to right; for Lines the spacing of the lines is Pitch along');
      h += numRow('dpBalY' + i, 'Pitch along', z.pitchY, 2.5, 'mm', 'Centre to centre, bottom to top (the spacing between Lines and the rows of Zig Zag, Gyroid waves, Honeycomb and Concentric)');
    }
    h += numRow('dpBalA' + i, 'Turn of the shape', z.angle, 0, '°', 'Turns each feature in place; a diamond is a square 45° on, already. Rib patterns turn their lattice; concentric rings follow the zone');
    h += `<label for="dpBalSt${i}">Stagger</label><label><input type="checkbox" id="dpBalSt${i}"${z.stagger ? ' checked' : ''}> shift every other row half a pitch</label><span class="dflt">nesting dots</span>`;
    h += numRow('dpBalC' + i, 'Clearance', z.clearance, 0.5, 'mm', 'Kept from every board edge, score line, slot, tab, fiducial and hole, and from the panel edge (with the margin)');
    h += numRow('dpBalM' + i, 'Margin', z.margin, 1, 'mm', 'Kept from the panel edge and the zone\'s own edge', 'default, mm');
    h += `<label for="dpBalK${i}">Solder mask</label><label><input type="checkbox" id="dpBalK${i}"${z.mask ? ' checked' : ''}> open the mask over each feature</label><span class="dflt">covered by default</span>`;
    h += '</div>';
    const ns = zr.sides ? Object.keys(zr.sides).length || 1 : 1;
    h += `<p class="note">${n ? `${n} placed${zr.sides ? ' (' + Object.entries(zr.sides).map(([k, v]) => `${v} ${k}`).join(', ') + ')' : ''}, ${fmtMM((zr.area || 0) / ns)} mm² per side = ${zr.fill || 0}% of the ${fmtMM(zr.avail || 0)} mm² free area${zr.target ? ` (target ${zr.target}%)` : ''}.` : escHtml(zr.why || 'Nothing placed: the zone is too small for the feature, its clearance and the margin.')}</p>`;
    if (!n && z.where !== 'panel') h += `<p><button data-balfree="${i}" title="Put this zone over every free part of the panel instead: the rails, the gaps and any free strip">Use the whole free panel</button></p>`;
  });
  h += `<p><button id="dpBalAdd"${B.zones.length >= 4 ? ' disabled title="Four zones at most"' : ''}>Add a zone</button></p>`;
  h += '<p class="note">Features are added on export to the copper files of their side (and to the solder-mask files when the mask is opened), as flashes and filled shapes. The export window lists this panel layer with the others, so it can be switched off per file. Inner layers get them only for a zone set to inner sides. The rest of the panel, and every board, is left exactly as it is.</p>';
  return h;
}
function renderPanelDialog() {
  if (!panelP) return;
  const s = panelSettings, P = panelP, prof = PanelProfiles.byId(s.profile), body = $('dpBody');
  if (s.members.length && panelTabShown !== 'balance') {
    body.innerHTML = '<p class="note">This panel mixes boards. Edit the board types and their copies in the Boards list; use Export panel… for the output. The detailed panel settings below are for single-design panels.</p>';
    $('dpCheckBadge').innerHTML = '';
    for (const b of document.querySelectorAll('#dlgPanel .dtabs button')) { b.classList.toggle('on', b.dataset.ptab === panelTabShown); b.setAttribute('aria-selected', String(b.dataset.ptab === panelTabShown)); }
    return;
  }
  for (const b of document.querySelectorAll('#dlgPanel .dtabs button')) { b.classList.toggle('on', b.dataset.ptab === panelTabShown); b.setAttribute('aria-selected', String(b.dataset.ptab === panelTabShown)); }
  // keep the field being typed in: rebuilding would drop its focus
  const focused = document.activeElement && body.contains(document.activeElement) ? document.activeElement.id : null;
  let h = '';
  if (s.members.length) {
    h += '<p class="note">This panel mixes boards. The copper balance zones are placed on the panel and keep clear of every board of every design; each board itself is left unchanged.</p>';
    h += panelBalanceHtml(s, P);
  } else if (panelTabShown === 'profile') {
    const R = PanelProfiles.resolve(s.profile);
    const show = (k, v) => Array.isArray(v) ? v.join(' × ') : typeof v === 'boolean' ? (v ? 'yes' : 'no') : k === 'vcutWeb' || k === 'biteInset' ? '⅓' : fmtMM(v);
    h += `<div class="grid"><label for="dpProfile">Fab profile</label><select id="dpProfile">${PanelProfiles.PROFILES.map(p => `<option value="${p.id}"${p.id === s.profile ? ' selected' : ''}>${escHtml(p.name)}</option>`).join('')}</select><span></span></div>`;
    h += `<p class="note">${escHtml(prof.about)} Values as published by the fab, checked ${PanelProfiles.CHECKED}; “generic” marks a rule the fab does not publish, filled from the Generic profile.</p>`;
    if (prof.notes.length) h += '<ul class="notes">' + prof.notes.map(n => `<li>${escHtml(n)}</li>`).join('') + '</ul>';
    h += '<table><thead><tr><th>Rule</th><th>Value</th><th>Source</th></tr></thead><tbody>';
    for (const [k, meta] of Object.entries(PanelProfiles.RULES)) {
      const r = R[k];
      const src = r.generic ? (prof.id === 'generic' ? 'CAMView default' : 'generic') : `<a href="${escHtml(r.url)}" target="_blank" rel="noopener noreferrer">${escHtml(new URL(r.url).hostname.replace(/^www\./, ''))}</a>`;
      h += `<tr><td>${escHtml(meta.label)}${r.note ? `<div class="note">${escHtml(r.note)}</div>` : ''}</td><td class="v${r.generic && prof.id !== 'generic' ? ' gen' : ''}">${escHtml(show(k, r.v))} ${escHtml(meta.unit)}</td><td${r.generic ? ' class="gen"' : ''}>${src}</td></tr>`;
    }
    h += '</tbody></table>';
  } else if (panelTabShown === 'layout') {
    const dGap = s.method === 'vcut' ? P.rules.vcutGap : P.rules.millGap;
    h += '<div class="grid">';
    h += `<label for="dpCols">Columns</label><input type="number" id="dpCols" min="1" max="50" step="1" value="${s.cols}"><span></span>`;
    h += `<label for="dpRows">Rows</label><input type="number" id="dpRows" min="1" max="50" step="1" value="${s.rows}"><span></span>`;
    h += `<label for="dpRot">Rotation</label><select id="dpRot">${Panel.ROTATIONS.map(r => `<option value="${r}"${r === s.rot ? ' selected' : ''}>${r}°</option>`).join('')}</select><span class="dflt">counter-clockwise</span>`;
    h += `<label for="dpPattern">Pattern</label><select id="dpPattern" title="Turn alternate copies 180° more">${Object.entries(Panel.PATTERNS).map(([k, v]) => `<option value="${k}"${k === s.pattern ? ' selected' : ''}>${escHtml(v)}</option>`).join('')}</select><span class="dflt">added to the rotation</span>`;
    h += numRow('dpGapX', 'Gap between columns', s.gapX, dGap, 'mm', 'Space between boards side by side. Empty: the profile value for the separation method');
    h += numRow('dpGapY', 'Gap between rows', s.gapY, dGap, 'mm', 'Space between boards above each other. Empty: the profile value for the separation method');
    h += '</div>';
    h += panelTurnsHtml(s, P);
    h += `<p class="note">Panel ${fmtMM(P.w)} × ${fmtMM(P.h)} mm with ${P.boards.length} boards. Board outline ${fmtMM(P.board.w)} × ${fmtMM(P.board.h)} mm.</p>`;
    h += '<p><button id="dpFill" title="As many copies as the profile\'s largest panel takes, either orientation">Fill the largest panel</button></p>';
  } else if (panelTabShown === 'frame') {
    h += '<div class="grid">';
    h += `<label for="dpFrame">Frame</label><select id="dpFrame">${Object.entries(Panel.FRAMES).map(([k, v]) => `<option value="${k}"${k === s.frame ? ' selected' : ''}>${escHtml(v)}</option>`).join('')}</select><span></span>`;
    for (const [k, nm] of [['t', 'Top rail'], ['b', 'Bottom rail'], ['l', 'Left rail'], ['r', 'Right rail']]) {
      const used = P.gaps.rail[k] > 0;
      if (used) h += numRow('dpRail' + k, nm + ' width', s.rail[k], s.rail[k] == null ? P.gaps.rail[k] : P.rules.railWidth, 'mm', 'Empty: the profile\'s rail width, widened if the fiducials need it');
    }
    h += '</div>';
    if (P.gaps.railAuto) h += `<p class="note">Rails without a width of their own are ${fmtMM(P.gaps.railAuto)} mm so the fiducials sit ${fmtMM(P.marks.params.fid.edge)} mm from the edge with their ${fmtMM(P.marks.params.fid.clear)} mm clear area on the panel.</p>`;
    h += `<p class="note">${s.method === 'milling' ? `Milled panels keep a routed slot of ${fmtMM(P.gaps.railGap)} mm between the boards and the rails.` : 'With V-cut the rails butt against the boards and are scored off.'} ${escHtml(prof.name)}: rails at least ${fmtMM(P.rules.railMin)} mm, ${fmtMM(P.rules.railWidth)} mm recommended.</p>`;
  } else if (panelTabShown === 'sep') {
    h += `<div class="grid"><span>Method</span><span class="seg" role="group" aria-label="Separation method"><button id="dpVcut" class="${s.method === 'vcut' ? 'on' : ''}">V-cut</button><button id="dpMill" class="${s.method === 'milling' ? 'on' : ''}">Milling</button></span><span></span></div>`;
    if (s.method === 'vcut') {
      const V = P.vcut, edits = Object.keys(s.vedit).length;
      h += '<div class="grid">';
      h += numRow('dpVAngle', 'Groove angle', s.vcut.angle, P.rules.vcutAngle, '°', 'Angle of the V-groove. Empty: the profile value');
      h += numRow('dpVThick', 'Board thickness', s.vcut.thickness, 1.6, 'mm', 'Finished board thickness: the V-cut range and the residual web depend on it. Empty: 1.6 mm', 'default, mm');
      h += numRow('dpVWeb', 'Residual web', s.vcut.web, V.web, 'mm', `Material left between the two grooves. Empty: ${P.rules.vcutWeb ? '⅓ of the thickness' : ''}${P.rules.vcutWebMin ? `, at least ${fmtMM(P.rules.vcutWebMin)} mm` : ''}`, 'from thickness');
      h += numRow('dpVExt', 'Extension past the panel', s.vcut.ext, 0, 'mm', 'How far the score lines run past the panel edge in the V-score file. Empty: 0 (edge to edge)', 'default, mm');
      h += '</div>';
      const depth = (V.thickness - V.web) / 2, open = 2 * depth * Math.tan(V.angle / 2 * Math.PI / 180);
      h += `<p class="note">Each groove ${fmtMM(depth)} mm deep from each side, ${fmtMM(open)} mm wide at the surface.</p>`;
      h += `<p class="note">${P.vscores.length} score line${P.vscores.length === 1 ? '' : 's'} placed on the board-to-board and board-to-rail boundaries${edits ? `, ${edits} edited by hand` : ''}. On the canvas, click a score to remove or restore it and drag it to move it; it snaps to board edges and gap centres.</p>`;
      if (edits) h += '<p><button id="dpVReset">Restore the automatic scores</button></p>';
    } else if (P.mill) {
      const m = s.mill, MP = P.mill.params, edits = Object.keys(s.tedit).length;
      h += '<div class="grid">';
      h += numRow('dpMTabW', 'Tab width', m.tabW, MP.w, 'mm', `Width of each tab along the board edge. Empty: wide enough for the mouse-bite holes, at least ${fmtMM(P.rules.tabWidth)} mm`, 'from holes');
      h += `<label for="dpMTabs">Tabs per side</label><select id="dpMTabs"><option value=""${m.tabs == null ? ' selected' : ''}>By length (one per ${fmtMM(P.rules.tabEvery)} mm, at least 2)</option>${[1, 2, 3, 4, 5, 6].map(n => `<option value="${n}"${m.tabs === n ? ' selected' : ''}>${n}</option>`).join('')}</select><span></span>`;
      h += numRow('dpMD', 'Mouse-bite hole', m.d, P.rules.biteDia, 'mm', 'Diameter of the perforation holes. Empty: the profile value');
      h += numRow('dpMSp', 'Hole spacing', m.spacing, P.rules.biteSpacing, 'mm', 'Hole edge to hole edge. Empty: the profile value');
      h += `<label for="dpMN" title="Holes across each board end of a tab; 0 = no mouse bites">Holes per tab</label><input type="number" id="dpMN" min="0" max="20" step="1" value="${m.n ?? ''}" placeholder="${P.rules.bitesPerTab}"><span class="dflt">${m.n == null ? 'from profile' : ''}</span>`;
      h += `<label for="dpMIn" title="Hole centre from the board edge into the board, in hole diameters (negative: out into the tab)">Holes into the board</label><input type="number" id="dpMIn" min="-1" max="1" step="0.05" value="${m.inset ?? ''}" placeholder="${fmtMM(P.rules.biteInset)}"><span class="dflt">${m.inset == null ? 'from profile' : '× hole'}</span>`;
      h += '</div>';
      h += `<p class="note">${P.mill.tabs.length} tab position${P.mill.tabs.length === 1 ? '' : 's'} on the board-to-board and board-to-rail edges, each moved to the nearest stretch where both edges are straight${edits ? `; ${edits} edited by hand` : ''}. On the canvas, click a tab to remove or restore it and drag it along its edge. The routed slots are as wide as the gap (${fmtMM(MP.cutter)} mm).</p>`;
      if (edits) h += '<p><button id="dpTReset">Restore the automatic tabs</button></p>';
    }
    h += s.method === 'vcut'
      ? `<p class="note">V-cut: straight grooves from both sides, edge to edge across the whole panel, horizontal and vertical only. Boards butt against each other (gap ${fmtMM(P.rules.vcutGap)} mm). ${escHtml(prof.name)}: copper at least ${fmtMM(P.rules.vcutCopper)} mm from a score; board ${fmtMM(P.rules.vcutThicknessMin)}–${fmtMM(P.rules.vcutThicknessMax)} mm thick. The score lines are written to their own file. Router slots and their tools are on the Milling tab.</p>`
      : `<p class="note">Milling: each board is routed free with a ${fmtMM(P.rules.millGap)} mm cutter and held by tabs with mouse bites (${fmtMM(P.rules.biteDia)} mm holes, ${fmtMM(P.rules.biteSpacing)} mm apart). Works for any board shape.</p>`;
  } else if (panelTabShown === 'mill') {
    h += panelMillHtml(s, P);
  } else if (panelTabShown === 'fid') {
    const F = s.fid, M = P.marks.params.fid, bf = panelBoardData().fids;
    h += '<div class="grid">';
    h += `<label for="dpFSides">Panel fiducials</label><select id="dpFSides">${Object.entries(Panel.FID_SIDES).map(([k, v]) => `<option value="${k}"${k === F.sides ? ' selected' : ''}>${escHtml(v)}</option>`).join('')}</select><span class="dflt">sides assembled</span>`;
    h += `<span>Size from</span><span class="seg" role="group" aria-label="Fiducial size from"><button id="dpFBoard" class="${F.source === 'board' ? 'on' : ''}"${bf.length ? '' : ' disabled title="No fiducial found on the board"'}>Board fiducial</button><button id="dpFCustom" class="${F.source === 'custom' || !bf.length ? 'on' : ''}">Custom</button></span><span></span>`;
    h += `<label for="dpFCount">Count per side</label><select id="dpFCount">${[3, 4].map(n => `<option value="${n}"${n === M.count ? ' selected' : ''}>${n}${n === 4 ? ' (4th shifted 5 mm)' : ' (one corner empty)'}</option>`).join('')}</select><span></span>`;
    const dflt = M.tpl ? 'from board' : 'from profile';
    h += numRow('dpFD', 'Copper diameter', F.d, M.d, 'mm', 'Empty: the board fiducial\'s size, or the profile', dflt);
    h += numRow('dpFMask', 'Mask opening', F.mask, M.mask, 'mm', 'Empty: the board fiducial\'s opening, or the profile', dflt);
    h += numRow('dpFClear', 'Clear area', F.clear, M.clear, 'mm', 'Diameter kept free of copper, silk and holes. Empty: the profile, at least the mask opening', 'from profile');
    h += numRow('dpFEdge', 'Centre to panel edge', F.edge, M.edge, 'mm', 'Empty: the profile');
    h += '</div>';
    h += `<p class="note">Placed on the rails beside the tooling holes, asymmetric so the machine reads the panel's orientation. Bottom fiducials sit on the same spots as the top ones. Drag them on the canvas or type a position below; right-click (or a long press) removes one.</p>`;
    h += panelMarkTableHtml(s, P, 'f');
    h += '<p><button id="dpFAdd">Add a fiducial</button> ' + (Object.keys(s.medit).some(k => k[0] === 'f' || k[0] === 'x') || s.fidAdd.length ? '<button id="dpFReset">Restore the automatic fiducials</button>' : '') + '</p>';
    h += `<h4>On the board (${bf.length})</h4>`;
    if (!bf.length) h += '<p class="note">No fiducial found: none is declared (X2 FiducialPad, ODB++ fiducial attribute, FID parts) and no lone round pad in a wide mask opening looks like one.</p>';
    else h += '<table><thead><tr><th></th><th>Where (board mm)</th><th>Size</th><th>Why</th></tr></thead><tbody>' + bf.map((f, i) =>
      `<tr><td><input type="radio" name="dpFPick" value="${i}"${i === F.pick || (!bf[F.pick] && i === 0) ? ' checked' : ''} title="Use as the template"></td><td>${f.side}, ${fmtMM(f.x)}, ${fmtMM(f.y)}</td><td>${fmtMM(f.d)}${f.mask ? ' / ' + fmtMM(f.mask) : ''} mm</td><td>${escHtml(f.why)}${f.declared ? '' : ' <span class="dflt">(detected)</span>'}</td></tr>`).join('') + '</tbody></table>' +
      '<p class="note">With the Fiducial highlight layer on (layer list, Panel), they are ringed in every copy, the template one solid, and the panel fiducials too. Board fiducials stay as local fiducials of each board.</p>';
  } else if (panelTabShown === 'tool') {
    const T = s.tool, M = P.marks.params.tool;
    h += '<div class="grid">';
    h += `<label for="dpTCount">Tooling holes</label><select id="dpTCount">${[0, 2, 3, 4].map(n => `<option value="${n}"${n === M.count ? ' selected' : ''}>${n === 0 ? 'none' : n === 2 ? '2 (diagonal)' : n === 3 ? '3 (one corner empty)' : '4 (corners)'}</option>`).join('')}</select><span class="dflt">${T.count == null ? 'from profile' : ''}</span>`;
    h += numRow('dpTD', 'Diameter', T.d, M.d, 'mm', 'Empty: the profile');
    h += numRow('dpTInset', 'Centre from the panel side', T.inset, M.inset, 'mm', 'Along the rail, from the panel\'s left/right (or bottom/top) edge. Empty: 5 mm', 'default, mm');
    h += `<label for="dpTPlated">Plated</label><label><input type="checkbox" id="dpTPlated"${M.plated ? ' checked' : ''}> plated through (usually not)</label><span></span>`;
    h += '</div>';
    h += `<p class="note">Holes on the rails at the corners, centred across the rail; drag them on the canvas or type a position below. ${escHtml(prof.name)}: ${fmtMM(P.rules.toolDia)} mm${P.rules.toolPlated ? ', plated' : ', not plated'}, ${P.rules.toolCount} per panel.</p>`;
    h += panelMarkTableHtml(s, P, 't');
    if (Object.keys(s.medit).some(k => k[0] === 't')) h += '<p><button id="dpTReset">Restore the automatic tooling holes</button></p>';
    // exact circular cut-outs and edge half-holes in the board outline: drilled, each diameter a new tool
    const C = P.circlesFound || P.circles || [], E = P.edgeHolesFound || [], EH = P.edgeHits || [], CT = P.circleTools || [], on = T.circles !== false;
    const nC = C.length, nE = E.length, nH = (P.holes || []).length;
    h += '<h4>Round holes in the board</h4>';
    h += `<div class="grid"><label for="dpTCirc">Exact circles</label><label><input type="checkbox" id="dpTCirc"${on ? ' checked' : ''}> drill instead of routing</label><span></span></div>`;
    if ((nC || nE) && !on) {
      h += `<p class="note">${nC} exact circular cut-out${nC === 1 ? '' : 's'} and ${nE} semicircular edge half-hole${nE === 1 ? '' : 's'} found in the board outline. Drilling is off, so ${nC + nE === 1 ? 'it is' : 'they are'} routed as before. Tick "drill instead of routing" to give ${nC + nE === 1 ? 'it' : 'them'} a tool of ${nC + nE === 1 ? 'its' : 'their'} own.</p>`;
    } else if (nC || nE) {
      if (CT.length) {
        h += '<table class="fidxy"><thead><tr><th>New drill tool</th><th>Holes</th><th>Plated</th></tr></thead><tbody>';
        for (const t of CT) {
          const n = (P.holes || []).filter(h => Math.abs(h.d - t.d) < 1e-9).length;
          h += `<tr><td>Ø${fmtMM(t.d)} mm</td><td>${n} in all copies</td><td><label><input type="checkbox" data-ctool="${t.d}"${t.plated ? ' checked' : ''}> plated</label></td></tr>`;
        }
        h += '</tbody></table>';
      }
      h += `<p class="note">${nC} exact circular cut-out${nC === 1 ? '' : 's'} and ${nE} semicircular edge half-hole${nE === 1 ? '' : 's'} found in the board outline; ${nH} hole${nH === 1 ? '' : 's'} on the panel. Each is drilled with a tool of its own (a new tool per diameter) and left out of the router data, so the fab does not cut them. ${nE ? `An edge half-hole is drilled where the other half is free: a side rail, the panel edge, or the neighbouring board's matching notch (${P.edgeHolesDrilled || 0} drilled on the panel; ${P.edgeHolesSkippedCount || 0} skipped because their section is routed anyway — no drill operation). ` : ''}Non-plated by default; tick a tool to plate it (a copper ring and mask opening are added). Already-drilled holes and ovals stay as they are.</p>`;
    } else h += '<p class="note">No exact circular cut-outs found in the board outline. Rounded slots, ovals and other shapes are routed as before; a circle that the drill file already makes is not routed twice.</p>';
  } else if (panelTabShown === 'text') {
    h += '<p class="note">Text on the rails, in the silkscreen. Variables: {date}, {boards}, {panel_w}, {panel_h}, {source}. Capitals only; characters the silkscreen font lacks come out as "?" and are listed in Checks. All fonts are stroke fonts, because the silkscreen is drawn with strokes. Move a text off its rail with the arrows, in steps of your own.</p>';
    h += '<table class="texts"><thead><tr><th>Text</th><th>Font</th><th>Side</th><th>Size</th><th>Rail</th><th>Align</th><th></th></tr></thead><tbody>';
    s.texts.forEach((t, i) => {
      const faces = Object.entries(Panel.FACES).map(([k, f]) => `<option value="${k}"${(t.face || 'plotter') === k ? ' selected' : ''}>${f.label}</option>`).join('');
      const ox = +t.ox || 0, oy = +t.oy || 0;
      h += `<tr><td><input id="dpTx${i}" value="${escHtml(t.text)}" maxlength="120"></td>` +
        `<td><select id="dpTf${i}">${faces}</select></td>` +
        `<td><select id="dpTs${i}"><option value="top"${t.side === 'top' ? ' selected' : ''}>top</option><option value="bottom"${t.side === 'bottom' ? ' selected' : ''}>bottom</option></select></td>` +
        `<td><input type="number" id="dpTz${i}" min="0.5" max="10" step="0.1" value="${t.size}" style="width:4.5em"></td>` +
        `<td><select id="dpTr${i}">${[['b', 'bottom'], ['t', 'top'], ['l', 'left'], ['r', 'right']].map(([k, v]) => `<option value="${k}"${t.rail === k ? ' selected' : ''}>${v}</option>`).join('')}</select></td>` +
        `<td><select id="dpTa${i}">${[['l', 'left'], ['c', 'centre'], ['r', 'right']].map(([k, v]) => `<option value="${k}"${t.align === k ? ' selected' : ''}>${v}</option>`).join('')}</select></td>` +
        `<td><button id="dpTdel${i}" title="Remove this text">✕</button></td></tr>` +
        `<tr class="txmove"><td colspan="7"><span class="dim">Nudge</span> <input type="number" id="dpTstep${i}" min="0.01" max="10" step="0.05" value="${textStep}" style="width:4em" title="Step, mm"> mm` +
        ` <button id="dpTmL${i}" title="Move left">←</button><button id="dpTmR${i}" title="Move right">→</button><button id="dpTmU${i}" title="Move up">↑</button><button id="dpTmD${i}" title="Move down">↓</button>` +
        ` <span class="dim">offset ${ox.toFixed(2)}, ${oy.toFixed(2)} mm</span>` +
        (ox || oy ? ` <button id="dpTm0${i}" title="Put it back on its rail">reset</button>` : '') + '</td></tr>';
    });
    h += '</tbody></table><p><button id="dpTxAdd">Add a text</button></p>';
  } else if (panelTabShown === 'out') {
    const st = panelExportState();
    h += `<div class="grid"><label for="dpOut">Format</label><select id="dpOut"${st.kind ? '' : ' disabled'}><option value="gerber"${st.out === 'gerber' ? ' selected' : ''}>Gerber + Excellon (.zip)</option><option value="odb"${st.out === 'odb' ? ' selected' : ''}>ODB++ (.tgz)</option></select></div>`;
    if (st.route === 'C') {
      h += '<p class="note">Converted from ' + SRC_NAME[st.kind] + ': the board is first written as ' + (st.out === 'odb' ? 'an ODB++ job (step PCB: copper, soldermask, paste and silkscreen layers, plated and non-plated drill layers, the outline as its profile, nets in eda/data)' : 'a Gerber + Excellon set (one file per copper, soldermask, paste and silkscreen layer, the outline as the profile, plated and non-plated drill files, nets as X2 attributes)') +
        ', keeping its true geometry: lines and arcs stay lines and arcs, pads keep their shape (round, rectangular, obround, rounded or chamfered, polygons; rotated pads as ' + (st.out === 'odb' ? 'rotated symbols' : 'aperture macros') + ', ' + (st.out === 'odb' ? 'other macros as user symbols' : 'user symbols drawn out') + '), surfaces keep their holes' + (st.out === 'odb' ? '' : ' (as cut-ins)') + '. ' +
        (st.kind === 'pads' ? 'From PADS: texts are written as strokes in CAMView\'s plotter font; pour outlines, voids and keep-outs are left out; with an ODB++ export attached, its copper is used (as the viewer shows it). ' : '') +
        'Then the panel is written from it as below. The README lists anything that had to be approximated.</p>';
    }
    if (st.out === 'odb') {
      h += '<p class="note">ODB++, packed as .tgz: the source job unchanged, plus a step PANEL whose header repeats the board step once per copy (STEP-REPEAT, turned as laid out), with ' + (s.method === 'milling' ? 'the routed contour as its profile (one island: boards, tabs and frame; the routed slots and cut-outs as holes; board edges as lines and arcs)' : 'the panel edge as its profile') + '. Added on the panel step: fiducials on the outer copper and soldermask (.pad_usage g_fiducial), tooling holes on the through drill layer (.pad_usage tooling_hole), rail texts on the silkscreen, and ' + (s.method === 'milling' ? 'the mouse-bite holes as non-plated holes on the drill layer' : 'a new ROUT layer VSCORE whose lines carry .vcut') + '. The fabrication drawing (PDF, A3, one sheet per operation), the drawing (SVG), the settings (JSON) and a README go in the job\'s user folder.</p>';
      h += '<p class="note">Nothing is left out: the board step is shared by every copy, so its nets, components and documentation layers stay as they are; a viewer names them per copy (Board_2-GND).</p>';
    } else {
    h += '<p class="note">Gerber, with Excellon drill files: every source layer of the fabrication set (copper, soldermask, silkscreen, paste, outline, drills) written once per copy, turned and moved, coordinates in mm (4.6). Nothing is redrawn: pads keep their apertures, arcs stay arcs. Added: ' + (s.method === 'milling' ? 'the routed contour on the outline (boards, tabs and frame as one shape; the board\'s own edge strokes are replaced by it, arcs kept as arcs), the mouse-bite holes in the non-plated drill file' : 'on the outline every board\'s full outline, the panel edge, the router slots\' boundaries and the V-scores (0.5 mm wide; also in their own file, FileFunction Vcut)') + ', the panel edge on every copper, mask, silk and paste layer, fiducials on the outer copper and soldermask, tooling holes in the non-plated drill file, rail texts on the silkscreen, a job file (.gbrjob), a fabrication drawing (PDF, A3, one sheet per operation), a drawing (SVG), the settings (JSON) and a README.</p>';
    h += '<p class="note">Left out: documentation, assembly and component layers, and objects that lie wholly outside the board outline. Nets, components and pins in X2 attributes get the copy\'s number (Board_2-GND), so the copies do not share a netlist.</p>';
    }
    {
      const mixedP = s.members.length > 0, np = (mixedP ? panelMixedParts() : panelParts()).length;
      h += np ? (mixedP
        ? `<p class="note">Assembly XY (pick and place, CSV${st.out === 'odb' ? ', in the user folder' : ''}): every design's parts on its own boards (${P.boards.length} boards in total), named R12_3 for R12 on board 3, plus the panel fiducials; positions in panel mm, rotation counter-clockwise seen from the top as in KiCad's position file.</p>`
        : `<p class="note">Assembly XY (pick and place, CSV${st.out === 'odb' ? ', in the user folder' : ''}): ${np} part${np === 1 ? '' : 's'} × ${P.boards.length} cop${P.boards.length === 1 ? 'y' : 'ies'}, named R12_3 for R12 on board 3, plus the panel fiducials; positions in panel mm, rotation counter-clockwise seen from the top as in KiCad's position file.</p>`)
        : `<p class="note">No assembly XY: this design has no part placements${st.kind === 'gerber' ? ' (Gerber needs the X3 component layers, the pick-and-place .gbr files KiCad and others write)' : ''}.</p>`;
    }
    h += `<p><button id="dpExport"${st.ok ? '' : ' disabled'}>Export panel…</button> <span class="hint">choose layers and file names in the export window</span></p>`;
    if (!st.ok) h += `<p class="note">${escHtml(st.why)}</p>`;
    if (panelExportReport) {
      const R = panelExportReport;
      h += `<h4>Last export: ${escHtml(R.zipName)}</h4><table><thead><tr><th>File</th><th>Contents</th></tr></thead><tbody>` + R.written.map(([n, r]) => `<tr><td>${escHtml(n)}</td><td>${escHtml(r)}</td></tr>`).join('') + '</tbody></table>';
      if (R.skipped.length) h += '<p class="note">Not included: ' + R.skipped.map(([n, r]) => `${escHtml(n)} (${escHtml(r)})`).join(', ') + '</p>';
      const dk = Object.entries(R.dropped);
      if (dk.length) h += '<p class="note">Left out as outside the board, per copy: ' + dk.map(([n, c]) => `${escHtml(n)} ${c / Math.max(1, R.copies)}`).join(', ') + '</p>';
      if (R.notes.length) h += '<ul class="notes">' + R.notes.map(n => `<li>${escHtml(n)}</li>`).join('') + '</ul>';
    }
  } else if (panelTabShown === 'balance') {
    h += panelBalanceHtml(s, P);
  } else if (panelTabShown === 'checks') h += panelChecksHtml(P.findings);
  panelCheckBadge(P.findings);
  body.innerHTML = h;
  panelClampNotes(body);
  const on = (id, ev, f) => { const el = $(id); if (el) el.addEventListener(ev, f); };
  const numIn = (id, f) => on(id, 'change', e => f(e.target.value === '' ? null : +e.target.value));
  on('dpProfile', 'change', e => setPanelSetting({ profile: e.target.value }));
  on('dpCols', 'change', e => setPanelSetting({ cols: +e.target.value }));
  on('dpRows', 'change', e => setPanelSetting({ rows: +e.target.value }));
  on('dpRot', 'change', e => setPanelSetting({ rot: +e.target.value }));
  on('dpPattern', 'change', e => setPanelSetting({ pattern: e.target.value }));
  for (const el of body.querySelectorAll('[data-turn]')) {
    const [kind, at] = el.dataset.turn.split(':');
    if (el.tagName === 'SELECT') el.addEventListener('change', () => setPanelTurn(kind, at, +el.value));
    else el.addEventListener('click', e => { state.selInst = +el.dataset.i; setPanelTurn(kind, at, (panelSettings.cellRot[at] || 0) + (e.shiftKey ? 270 : 90)); });
  }
  on('dpTurnReset', 'click', () => setPanelTurn('reset'));
  numIn('dpGapX', v => setPanelSetting({ gapX: v }));
  numIn('dpGapY', v => setPanelSetting({ gapY: v }));
  on('dpFill', 'click', panelFill);
  on('dpFrame', 'change', e => setPanelSetting({ frame: e.target.value }));
  for (const k of ['t', 'b', 'l', 'r']) numIn('dpRail' + k, v => setPanelSetting({ rail: { [k]: v } }));
  on('dpVcut', 'click', () => setPanelSetting({ method: 'vcut' }));
  on('dpMill', 'click', () => setPanelSetting({ method: 'milling' }));
  for (const [id, key] of [['dpVAngle', 'angle'], ['dpVThick', 'thickness'], ['dpVWeb', 'web'], ['dpVExt', 'ext']]) numIn(id, v => setPanelSetting({ vcut: Object.assign({}, panelSettings.vcut, { [key]: v }) }));
  on('dpVReset', 'click', () => setPanelSetting({ vedit: {} }));
  numIn('dpRBit', v => setPanelSetting({ rout: Object.assign({}, panelSettings.rout, { bit: v }) }));
  numIn('dpROver', v => setPanelSetting({ rout: Object.assign({}, panelSettings.rout, { overrun: v }) }));
  for (const el of body.querySelectorAll('input[data-rtool]')) el.addEventListener('change', () => {
    const tools = [...body.querySelectorAll('input[data-rtool]:checked')].map(x => +x.value);
    panelAutoReport = null;
    setPanelSetting({ rout: Object.assign({}, panelSettings.rout, { tools }) });
  });
  on('dpRAuto', 'click', () => {
    const bdA = panelBoardData(), pickA = bdA.fids[panelSettings.fid.pick] || bdA.fids[0];
    const res = Panel.autoRoute(panelBoardMM(), panelSettings, panelLayoutBoard(bdA, pickA));
    if (!res.report) return;
    panelSettings = res.settings; panelAutoReport = res.report;
    relayoutPanel(false); renderPanelDialog();
  });
  on('dpRAll', 'click', () => {
    panelAutoReport = null;
    setPanelSetting({ rout: Object.assign({}, panelSettings.rout, { sectBits: {} }) });
    renderPanelDialog();
  });
  for (const el of body.querySelectorAll('select[data-secbit]')) el.addEventListener('change', () => {
    panelSettings = Panel.editSectionBit(panelSettings, el.dataset.secbit, el.value === '' ? null : +el.value);
    panelAutoReport = null; relayoutPanel(false); renderPanelDialog();
  });
  for (const el of body.querySelectorAll('button[data-seclocate]')) el.addEventListener('click', () => panelShowSection(el.dataset.seclocate));
  on('dpRReset', 'click', () => { panelAutoReport = null; setPanelSetting({ redit: {}, routEnds: {}, rout: Object.assign({}, panelSettings.rout, { sectBits: {} }) }); renderPanelDialog(); });
  for (const el of body.querySelectorAll('button[data-rreset]')) el.addEventListener('click', () => { panelSettings = Panel.editRoute(panelSettings, el.dataset.rreset, 'resetEnds'); relayoutPanel(false); });
  on('dpRAdd', 'click', () => {
    // 10 mm along the bottom rail (or the left one, else the panel's middle), to be typed or dragged into place
    const g = P.gaps.rail, at = g.b > 0 ? { x0: P.w / 2 - 5, y0: g.b / 2, x1: P.w / 2 + 5, y1: g.b / 2 } : g.l > 0 ? { x0: g.l / 2, y0: P.h / 2 - 5, x1: g.l / 2, y1: P.h / 2 + 5 } : { x0: P.w / 2 - 5, y0: P.h / 2, x1: P.w / 2 + 5, y1: P.h / 2 };
    panelSettings = Panel.addRoute(panelSettings, at); relayoutPanel(false);
  });
  for (const el of body.querySelectorAll('input[data-rxy]')) el.addEventListener('change', () => {
    const i = el.dataset.rxy, v = {};
    for (const k of ['x0', 'y0', 'x1', 'y1']) { const b = $('dpR' + k + '_' + i); if (!b || b.value === '' || !Number.isFinite(+b.value)) { renderPanelDialog(); return; } v[k] = +b.value; }
    panelSettings = Panel.editRoute(panelSettings, 'h' + i, v); relayoutPanel(false);
  });
  for (const el of body.querySelectorAll('button[data-rdel]')) el.addEventListener('click', () => { panelSettings = Panel.editRoute(panelSettings, 'h' + el.dataset.rdel, 'off'); relayoutPanel(false); });
  const millSet = patch => setPanelSetting({ mill: Object.assign({}, panelSettings.mill, patch) });
  for (const [id, key] of [['dpMTabW', 'tabW'], ['dpMD', 'd'], ['dpMSp', 'spacing'], ['dpMN', 'n']]) numIn(id, v => millSet({ [key]: v }));
  on('dpMIn', 'change', e => millSet({ inset: e.target.value === '' ? null : +e.target.value }));
  on('dpMTabs', 'change', e => millSet({ tabs: e.target.value === '' ? null : +e.target.value }));
  on('dpTReset', 'click', () => setPanelSetting({ tedit: {} }));
  const fidSet = patch => setPanelSetting({ fid: Object.assign({}, panelSettings.fid, patch) });
  const toolSet = patch => setPanelSetting({ tool: Object.assign({}, panelSettings.tool, patch) });
  on('dpFSides', 'change', e => fidSet({ sides: e.target.value }));
  on('dpFBoard', 'click', () => fidSet({ source: 'board' }));
  on('dpFCustom', 'click', () => fidSet({ source: 'custom' }));
  on('dpFCount', 'change', e => fidSet({ count: +e.target.value }));
  for (const [id, key] of [['dpFD', 'd'], ['dpFMask', 'mask'], ['dpFClear', 'clear'], ['dpFEdge', 'edge']]) numIn(id, v => fidSet({ [key]: v }));
  for (const el of body.querySelectorAll('input[name=dpFPick]')) el.addEventListener('change', e => fidSet({ pick: +e.target.value, source: 'board' }));
  const dropEdits = pre => { const me = {}; for (const [k, v] of Object.entries(panelSettings.medit)) if (!pre.includes(k[0])) me[k] = v; return me; };
  on('dpFReset', 'click', () => setPanelSetting({ medit: dropEdits('fx'), fidAdd: [] }));
  on('dpTReset', 'click', () => setPanelSetting({ medit: dropEdits('t') }));
  // typed positions: both boxes of the row together
  for (const el of body.querySelectorAll('input[data-mxy]')) el.addEventListener('change', () => {
    const id = el.dataset.mxy, x = $('dpMX_' + id), y = $('dpMY_' + id);
    if (x.value === '' || y.value === '' || !Number.isFinite(+x.value) || !Number.isFinite(+y.value)) { renderPanelDialog(); return; }
    panelSettings = Panel.moveMark(panelSettings, id, { x: +x.value, y: +y.value });
    relayoutPanel(false);
  });
  for (const el of body.querySelectorAll('button[data-mact]')) el.addEventListener('click', () => {
    panelSettings = Panel.editMark(panelSettings, el.dataset.mid, el.dataset.mact);
    relayoutPanel(false);
  });
  on('dpFAdd', 'click', () => {
    const K = P.marks, g = P.gaps.rail;
    const at = K.rails === 'lr' ? { x: g.l / 2, y: P.h / 2 } : g.b > 0 ? { x: P.w / 2, y: g.b / 2 } : { x: P.w / 2, y: P.h / 2 };
    setPanelSetting({ fidAdd: panelSettings.fidAdd.concat([at]) });
  });
  on('dpTCount', 'change', e => toolSet({ count: +e.target.value }));
  numIn('dpTD', v => toolSet({ d: v }));
  numIn('dpTInset', v => toolSet({ inset: v }));
  on('dpTPlated', 'change', e => toolSet({ plated: e.target.checked }));
  on('dpTCirc', 'change', e => toolSet({ circles: e.target.checked }));
  for (const el of body.querySelectorAll('input[data-ctool]')) el.addEventListener('change', () => {
    const tools = Object.assign({}, panelSettings.tool.tools || {}), k = el.dataset.ctool;
    if (el.checked) tools[k] = true; else delete tools[k];
    toolSet({ tools });
  });
  const textSet = (i, patch) => { const t = panelSettings.texts.slice(); t[i] = Object.assign({}, t[i], patch); setPanelSetting({ texts: t }); };
  // Nudge a text off its rail, mm on the panel (up = +y, right = +x).
  const textStepNow = i => {
    const el = $('dpTstep' + i), v = el ? +el.value : NaN;
    return Number.isFinite(v) && v > 0 ? Math.min(10, v) : textStep;
  };
  const textMove = (i, dx, dy) => {
    const t = panelSettings.texts[i], s2 = textStepNow(i);
    const q = v => Math.round(v * 1000) / 1000;
    textSet(i, { ox: q((+t.ox || 0) + dx * s2), oy: q((+t.oy || 0) + dy * s2) });
  };
  panelSettings.texts.forEach((t, i) => {
    on('dpTx' + i, 'change', e => textSet(i, { text: e.target.value }));
    on('dpTf' + i, 'change', e => textSet(i, { face: e.target.value }));
    on('dpTs' + i, 'change', e => textSet(i, { side: e.target.value }));
    on('dpTz' + i, 'change', e => textSet(i, { size: +e.target.value }));
    on('dpTr' + i, 'change', e => textSet(i, { rail: e.target.value }));
    on('dpTa' + i, 'change', e => textSet(i, { align: e.target.value }));
    on('dpTdel' + i, 'click', () => { const t = panelSettings.texts.slice(); t.splice(i, 1); setPanelSetting({ texts: t }); });
    on('dpTstep' + i, 'input', e => { const v = +e.target.value; if (Number.isFinite(v) && v > 0) textStep = Math.min(10, v); });
    on('dpTmL' + i, 'click', () => textMove(i, -1, 0));
    on('dpTmR' + i, 'click', () => textMove(i, 1, 0));
    on('dpTmU' + i, 'click', () => textMove(i, 0, 1));
    on('dpTmD' + i, 'click', () => textMove(i, 0, -1));
    on('dpTm0' + i, 'click', () => textSet(i, { ox: 0, oy: 0 }));
  });
  {
    const bal = () => PanelBalance.normalize(panelSettings.balance);
    const balSet = patch => setPanelSetting({ balance: Object.assign(bal(), patch) });
    const balZone = (i, patch) => { const b = bal(); b.zones[i] = Object.assign({}, b.zones[i], patch); setPanelSetting({ balance: b }); };
    on('dpBalOn', 'change', e => balSet({ on: e.target.checked }));
    for (const el of body.querySelectorAll('button[data-balfree]')) el.addEventListener('click', () => balZone(+el.dataset.balfree, { where: 'panel' }));
    for (const el of body.querySelectorAll('button[data-balrm]')) el.addEventListener('click', () => { const b = bal(); b.zones.splice(+el.dataset.balrm, 1); if (!b.zones.length) b.zones = PanelBalance.normalize(null).zones; setPanelSetting({ balance: b }); });
    on('dpBalAdd', 'click', () => { const b = bal(); if (b.zones.length >= 4) return; b.zones.push(Object.assign(PanelBalance.zoneDefaults('rails'), { id: 'z' + b.zones.length })); setPanelSetting({ balance: b }); });
    bal().zones.forEach((z, i) => {
      on('dpBalW' + i, 'change', e => balZone(i, { where: e.target.value }));
      on('dpBalS' + i, 'change', e => balZone(i, { sides: e.target.value }));
      on('dpBalP' + i, 'change', e => balZone(i, { pattern: e.target.value }));
      for (const [id, key] of [['dpBalF', 'fill'], ['dpBalZ', 'size'], ['dpBalX', 'pitchX'], ['dpBalY', 'pitchY'], ['dpBalA', 'angle'], ['dpBalC', 'clearance'], ['dpBalM', 'margin']]) numIn(id + i, v => balZone(i, { [key]: v }));
      on('dpBalSt' + i, 'change', e => balZone(i, { stagger: e.target.checked }));
      on('dpBalK' + i, 'change', e => balZone(i, { mask: e.target.checked }));
    });
  }
  on('dpExport', 'click', () => openExportDialog('panel'));
  on('dpOut', 'change', e => setExportSetting({ format: e.target.value }));
  on('dpTxAdd', 'click', () => setPanelSetting({ texts: panelSettings.texts.concat([{ text: '{source} · {boards} boards · {date}', side: 'top', size: 1.5, rail: P.gaps.rail.b > 0 ? 'b' : P.gaps.rail.l > 0 ? 'l' : 'b', align: 'l' }]) }));
  if (focused && $(focused)) $(focused).focus();
}

// Pack the mixed member blocks: compare orders, quarter-turns and widths with
// PanelAuto, apply the best layout as manual at/rot positions, then re-run the
// normal layout and DRC (a layout that adds errors falls back to no turns).
function panelAutoArrange() {
  if (!panelOn || !panelP || !panelSettings || panelSettings.members.length < 2) return;
  const boxes = panelDesignBoxes(), g = panelP.gaps;
  let bd, pick;
  try { bd = panelBoardData(); pick = bd.fids[panelSettings.fid.pick] || bd.fids[0]; } catch (e) { return; }
  let bdMap = {};
  try { bdMap = panelLayoutBoard(bd, pick) || {}; } catch (e) { bdMap = {}; }
  const frameLabel = { tb: 'rails top/bottom', lr: 'rails left/right', frame: 'rails on all sides', none: 'no rails' };
  const optionSets = () => {
    const frames = [panelSettings.frame];
    if (panelSettings.frame === 'tb') frames.push('lr');
    else if (panelSettings.frame === 'lr') frames.push('tb');
    const pairs = [[g.gapX, g.gapY]];
    if (panelSettings.method === 'vcut') {
      if (g.gapX > 1e-6 || g.gapY > 1e-6) pairs.push([0, 0]);
    } else {
      const mn = Math.max(0, panelP.rules.millGapMin || 0);
      const ax = Math.max(g.gapX, mn), ay = Math.max(g.gapY, mn);
      if (Math.abs(ax - g.gapX) > 1e-6 || Math.abs(ay - g.gapY) > 1e-6) pairs.push([ax, ay]);
    }
    const fid = panelP.marks && panelP.marks.params && panelP.marks.params.fid;
    const out = [];
    for (const [gx, gy] of pairs) for (const frame of frames) {
      let sEff;
      try { sEff = Panel.normalize(Object.assign({}, panelSettings, { gapX: gx, gapY: gy, frame })); } catch (e) { continue; }
      const e = Panel.effective(sEff, panelP.rules);
      // same auto rail growth as Panel.layout when a profile-width rail carries fiducials
      if (fid && fid.sides !== 'none') {
        const fidRails = e.rail.t > 0 && e.rail.b > 0 ? ['t', 'b'] : e.rail.l > 0 && e.rail.r > 0 ? ['l', 'r'] : [];
        const need = Math.ceil(fid.edge + fid.clear / 2 - 1e-6);
        for (const k of fidRails) if (sEff.rail[k] == null && e.rail[k] < need) e.rail[k] = need;
      }
      const notes = [];
      if (Math.abs(gx - g.gapX) > 1e-6 || Math.abs(gy - g.gapY) > 1e-6) {
        notes.push(panelSettings.method === 'vcut' ? 'no board gap (shared V-score)' : `minimum mill gap ${fmtMM(gx)}/${fmtMM(gy)} mm`);
      }
      if (frame !== panelSettings.frame) notes.push(frameLabel[frame] || frame);
      out.push({
        gapX: gx, gapY: gy, frame,
        padL: e.rail.l + (e.rail.l ? e.railGap : 0),
        padB: e.rail.b + (e.rail.b ? e.railGap : 0),
        padR: e.rail.r + (e.rail.r ? e.railGap : 0),
        padT: e.rail.t + (e.rail.t ? e.railGap : 0),
        note: notes.join(', '),
      });
    }
    return out;
  };
 const memberSpecs = () => {
    const out = [];
    for (const m of panelSettings.members) {
      const b = boxes[m.design];
      if (!b) return null;
      const D = bdMap[m.design];
      out.push({ id: m.id, rot: m.rot, bb: b, copies: m.copies, overhang: D && D.overhang ? D.overhang : null });
    }
    return out;
  };
  const withPlan = plan => {
    const by = new Map(plan.placements.map(p => [p.id, p]));
    const opt = plan.option || {};
    const patch = {
      members: panelSettings.members.map(m => {
        const p = by.get(m.id);
        return p ? Object.assign({}, m, { rot: p.rot, at: { x: p.x, y: p.y } }) : m;
      }),
      routEnds: {}, rout: Object.assign({}, panelSettings.rout, { sectBits: {} }),
    };
    if (opt.gapX != null && Math.abs(opt.gapX - g.gapX) > 1e-9) patch.gapX = opt.gapX;
    if (opt.gapY != null && Math.abs(opt.gapY - g.gapY) > 1e-9) patch.gapY = opt.gapY;
    if (opt.frame && opt.frame !== panelSettings.frame) patch.frame = opt.frame;
    return Panel.normalize(Object.assign({}, panelSettings, patch));
  };
  const errCount = Q => Q.findings.filter(f => f.level === 'error').length;
  const warnCount = Q => Q.findings.filter(f => f.level === 'warn').length;
  const baseErr = errCount(panelP), baseWarn = warnCount(panelP);
  const specs = memberSpecs();
  if (!specs) { panelAutoLayoutNote = 'Auto-arrange skipped: no board outline available.'; syncPanelUI(); return; }
  const opts = optionSets();
  const basePadX = g.rail.l + (g.rail.l ? g.railGap : 0) + (g.rail.r ? g.railGap : 0) + g.rail.r;
  const basePadY = g.rail.b + (g.rail.b ? g.railGap : 0) + (g.rail.t ? g.railGap : 0) + g.rail.t;
  let chosen = null, rejected = 0;
  for (const allowRot of [true, false]) {
    const plan = PanelAuto.arrange({
      members: specs, allowRot, options: opts,
      gapX: g.gapX, gapY: g.gapY, padX: basePadX, padY: basePadY,
      method: panelSettings.method, panelMin: panelP.rules.panelMin, panelMax: panelP.rules.panelMax,
    });
    if (!plan) continue;
    let cand, Q;
    try { cand = withPlan(plan); Q = Panel.layout(boxes, cand, panelLayoutBoard(bd, pick)); } catch (e) { rejected++; continue; }
    if (errCount(Q) <= baseErr && warnCount(Q) <= baseWarn) { chosen = { plan, cand }; break; }
    rejected++;
  }
  if (!chosen) {
    panelAutoLayoutNote = rejected ? 'Auto-arrange skipped: every compact layout added a design-rule error or warning to the current state.' : 'Auto-arrange skipped: no board outline available.';
    syncPanelUI();
    return;
  }
  panelSettings = chosen.cand;
  panelAutoLayoutNote = 'Auto-arranged: ' + chosen.plan.reason + '. Drag a board to adjust it.';
  relayoutPanel(true);
}

// ---- Boards list and add-board controls (Panel tab) ----
{
  const box = $('pnBoards');
  if (box) {
    box.addEventListener('change', e => {
      const c = e.target.closest('[data-mem-copies]');
      if (c) {
        const v = Math.round(+c.value);
        if (Number.isFinite(v) && v >= 1) panelUpdateMember(c.dataset.memCopies, { copies: Math.min(100, v) });
        return;
      }
      const r = e.target.closest('[data-mem-rot]');
      if (r) panelUpdateMember(r.dataset.memRot, { rot: +r.value || 0 });
    });
    box.addEventListener('click', e => {
      const del = e.target.closest('[data-mem-del]');
      if (del) { panelRemoveMember(del.dataset.memDel); return; }
      const auto = e.target.closest('[data-mem-auto]');
      if (auto) panelUpdateMember(auto.dataset.memAuto, { at: null });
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
