'use strict';
// Panelize UI: sync summary/export controls and wire the settings dialog.
function syncPanelUI() {
  if (!panelP) return;
  panelCutFinding();
  renderPanelLayers();
  renderPanelBoards();
  const s = panelSettings, P = panelP, prof = PanelProfiles.byId(s.profile);
  const setIf = (id, v) => { const el = $(id); if (document.activeElement !== el) el.value = v; };
  setIf('pnProfile', s.profile); setIf('pnFrame', s.frame); setIf('pnRot', String(s.rot));
  setIf('pnCols', panelExprRaw('cols', s.cols)); setIf('pnRows', panelExprRaw('rows', s.rows));
  for (const [id, key] of [['pnCols', 'cols'], ['pnRows', 'rows']]) {
    const el = $(id); if (!el) continue;
    const er = panelFieldErrors[key] || '';
    el.setAttribute('aria-invalid', er ? 'true' : 'false');
    el.title = er || (Object.prototype.hasOwnProperty.call(panelFieldExprs, key) ? '= ' + s[key] : 'Columns in the grid: a number or expression');
  }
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
  if (panelVarsError) $('pnSummary').innerHTML += `<br><b class="bad">Variables: ${escHtml(panelVarsError)}</b>`;
  { const errs = [...new Set(Object.keys(panelFieldErrors).map(k => panelFieldErrors[k]))];
    if (errs.length) $('pnSummary').innerHTML += `<br><b class="bad">${escHtml(errs.join('; '))}</b>`; }
  $('pnFindings').innerHTML = findingsHtml(P.findings);
  {
    const st = panelExportState();
    $('pnExport').disabled = !st.ok || panelExporting;
    const off = panelBoardData().offBoard;
    $('pnExport').title = 'Open the export window for the panel (' + (st.out === 'odb' ? 'ODB++' : 'Gerber + Excellon') + '): format, layers and file names, with a preview';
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
function syncPanelTabs() {
  for (const b of document.querySelectorAll('#dlgPanel .dtabs [role="tab"]')) {
    const on = b.dataset.ptab === panelTabShown;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = on ? 0 : -1;
  }
  const active = document.querySelector('#dlgPanel .dtabs [role="tab"][aria-selected="true"]');
  if (active) $('dpBody').setAttribute('aria-labelledby', active.id);
}
function renderPanelDialog() {
  if (!panelP) return;
  const s = panelSettings, P = panelP, prof = PanelProfiles.byId(s.profile), body = $('dpBody');
  if (s.members.length && panelTabShown !== 'balance') {
    body.innerHTML = '<p class="note">This panel mixes boards. Edit the board types and their copies in the Boards list; use Export panel… for the output. The detailed panel settings below are for single-design panels.</p>';
    $('dpCheckBadge').innerHTML = '';
    syncPanelTabs();
    return;
  }
  syncPanelTabs();
  // keep the field being typed in: rebuilding would drop its focus
  const focused = document.activeElement && body.contains(document.activeElement) ? document.activeElement.id : null;
  let h = panelDialogBodyHtml(s, P, prof);
  panelCheckBadge(P.findings);
  body.innerHTML = h;
  panelClampNotes(body);
  const on = (id, ev, f) => { const el = $(id); if (el) el.addEventListener(ev, f); };
  const numIn = (id, f) => on(id, 'change', e => f(e.target.value === '' ? null : +e.target.value));
  on('dpProfile', 'change', e => setPanelSetting({ profile: e.target.value }));
  on('dpVars', 'change', e => setPanelVars(e.target.value));
  on('dpCols', 'change', e => setPanelExprField('cols', e.target.value));
  on('dpRows', 'change', e => setPanelExprField('rows', e.target.value));
  on('dpRot', 'change', e => setPanelSetting({ rot: +e.target.value }));
  on('dpPattern', 'change', e => setPanelSetting({ pattern: e.target.value }));
  for (const el of body.querySelectorAll('[data-turn]')) {
    const [kind, at] = el.dataset.turn.split(':');
    if (el.tagName === 'SELECT') el.addEventListener('change', () => setPanelTurn(kind, at, +el.value));
    else el.addEventListener('click', e => { state.selInst = +el.dataset.i; setPanelTurn(kind, at, (panelSettings.cellRot[at] || 0) + (e.shiftKey ? 270 : 90)); });
  }
  on('dpTurnReset', 'click', () => setPanelTurn('reset'));
  on('dpGapX', 'change', e => setPanelExprField('gapX', e.target.value));
  on('dpGapY', 'change', e => setPanelExprField('gapY', e.target.value));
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

