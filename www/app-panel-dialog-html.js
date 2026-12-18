'use strict';
// Panel settings dialog: markup for each tab (Profile, Layout, Frame, Separation, Milling, Fiducials, Tooling, Text, Output, Balance, Checks).
function panelDialogBodyHtml(s, P, prof) {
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
  const fld = (key, val, dfltText) => {
    const has = Object.prototype.hasOwnProperty.call(panelFieldExprs, key);
    const raw = has ? panelFieldExprs[key] : (val == null ? '' : String(val));
    const err = panelFieldErrors[key] || '';
    const gap = key.startsWith('gap');
    let hint = '';
    if (!err) {
      if (has && raw.trim() !== '' && val != null && raw.trim() !== String(val)) hint = '= ' + (gap ? fmtMM(val) + ' mm' : String(val));
      else hint = val == null ? (dfltText || '') : (gap ? 'mm' : '');
    }
    return { raw, err, hint };
  };
  h += '<div class="grid">';
  h += `<label for="dpVars" title="Named values for the fields: n=3; gap=n*0.5">Variables</label><input type="text" id="dpVars" value="${escHtml(panelVarsText)}" placeholder="e.g. n=3; gap=n*0.5" autocomplete="off" spellcheck="false" aria-describedby="dpVarsErr"${panelVarsError ? ' aria-invalid="true"' : ''}><span class="dflt${panelVarsError ? ' exprerr' : ''}" id="dpVarsErr" role="status">${escHtml(panelVarsError || '')}</span>`;
  { const v = fld('cols', s.cols); h += exprRow('dpCols', 'Columns', v.raw, '', v.hint, 'Columns in the grid: a number or expression, 1 to ' + Panel.GRID_MAX, v.err); }
  { const v = fld('rows', s.rows); h += exprRow('dpRows', 'Rows', v.raw, '', v.hint, 'Rows in the grid: a number or expression, 1 to ' + Panel.GRID_MAX, v.err); }
  h += `<label for="dpRot">Rotation</label><select id="dpRot">${Panel.ROTATIONS.map(r => `<option value="${r}"${r === s.rot ? ' selected' : ''}>${r}°</option>`).join('')}</select><span class="dflt">counter-clockwise</span>`;
  h += `<label for="dpPattern">Pattern</label><select id="dpPattern" title="Turn alternate copies 180° more">${Object.entries(Panel.PATTERNS).map(([k, v]) => `<option value="${k}"${k === s.pattern ? ' selected' : ''}>${escHtml(v)}</option>`).join('')}</select><span class="dflt">added to the rotation</span>`;
  { const v = fld('gapX', s.gapX, 'from profile'); h += exprRow('dpGapX', 'Gap between columns', v.raw, fmtMM(dGap), v.hint, 'Space between boards side by side: number or expression in mm. Empty: the profile value for the separation method', v.err); }
  { const v = fld('gapY', s.gapY, 'from profile'); h += exprRow('dpGapY', 'Gap between rows', v.raw, fmtMM(dGap), v.hint, 'Space between boards above each other: number or expression in mm. Empty: the profile value for the separation method', v.err); }
  h += '</div>';
  h += '<p class="note">Columns, rows, gaps and copies accept arithmetic: <code>2*3</code>, <code>sqrt(2)*0.8</code>, or variables from the Variables box (<code>n=3; gap=n*0.5</code>). A bad formula keeps the previous value and shows why.</p>';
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
} else if (panelTabShown === 'checks') h += panelChecksHtml(P.findings, panelSavedChecks);
  return h;
}
