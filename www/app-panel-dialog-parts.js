'use strict';
// Panel settings dialog: small HTML helpers, checks and copper-balance markup.
// One numeric setting row of the settings window: empty = the profile's value.
function numRow(id, label, value, dflt, unit, title, dfltText = 'from profile') {
  return `<label for="${id}" title="${escHtml(title || '')}">${escHtml(label)}</label>` +
    `<input type="number" id="${id}" min="0" step="0.1" value="${value ?? ''}" placeholder="${fmtMM(dflt)}" title="${escHtml(title || '')}">` +
    `<span class="dflt">${value == null ? dfltText : unit}</span>`;
}
// One numeric setting that also accepts an expression, with an inline
// status/error span (the hint when valid, the error message when not).
function exprRow(id, label, value, placeholder, hint, title, err) {
  return `<label for="${id}" title="${escHtml(title || '')}">${escHtml(label)}</label>` +
    `<input type="text" id="${id}" inputmode="decimal" autocomplete="off" spellcheck="false" value="${escHtml(value)}"` +
    ` placeholder="${escHtml(placeholder || '')}" title="${escHtml(title || '')}" aria-describedby="${id}Err"${err ? ' aria-invalid="true"' : ''}>` +
    `<span class="dflt${err ? ' exprerr' : ''}" id="${id}Err" role="status">${escHtml(err || hint || '')}</span>`;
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
// index into P.findings so a click still zooms to the spot. Saved project
// findings are a snapshot from the file, shown beside the live checks.
function panelSavedChecksHtml(saved, live) {
  if (!saved || !Array.isArray(saved.findings) || !saved.findings.length) return '';
  const n = saved.findings.length;
  const d = saved.savedAt ? new Date(saved.savedAt) : null;
  const when = d && !isNaN(d.getTime()) ? ' on ' + d.toLocaleString() : '';
  if (typeof ProjectUI !== 'undefined' && ProjectUI.findingsMatch && ProjectUI.findingsMatch(saved.findings, live))
    return `<p class="note saved-checks">Saved with this project${escHtml(when)}: the ${n} saved finding${n === 1 ? '' : 's'} match the current checks above.</p>`;
  let h = `<h4>Saved with this project${escHtml(when)} (${n})</h4>` +
    '<p class="note saved-checks">These findings were stored in the project file when it was saved; they differ from the checks computed from the current panel above.</p>';
  const groups = [['error', 'Errors'], ['warn', 'Warnings'], ['info', 'Notes']];
  for (const [lv, title] of groups) {
    const items = saved.findings.filter(f => f.level === lv);
    if (!items.length) continue;
    h += `<h4>${title} (${items.length})</h4><ul class="findings saved">` + items.map(f => `<li class="${f.level}">${escHtml(f.text)}</li>`).join('') + '</ul>';
  }
  return h;
}
function panelChecksHtml(list, saved) {
  let h = '';
  if (!list.length) h += '<ul class="findings"><li class="ok">No problems found for this profile.</li></ul>';
  else {
    const groups = [['error', 'Errors'], ['warn', 'Warnings'], ['info', 'Notes']];
    h += list.some(f => f.bb) ? '<p class="note">Click an underlined check to zoom the panel to it.</p>' : '';
    for (const [lv, title] of groups) {
      const items = list.map((f, i) => [f, i]).filter(([f]) => f.level === lv);
      if (!items.length) continue;
      h += `<h4>${title} (${items.length})</h4><ul class="findings">` + items.map(([f, i]) =>
        `<li class="${f.level}${f.bb ? ' spot' : ''}"${f.bb ? ` data-f="${i}" title="Show where on the panel"` : ''}>${escHtml(f.text)}</li>`).join('') + '</ul>';
    }
  }
  return h + panelSavedChecksHtml(saved, list);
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
