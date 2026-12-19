'use strict';
// Selection/info, lists, search, side, measure, toolbar, mouse/keys, drop, splitters.
// ---------- selection / info ----------
function setInfo(html) {
  const label = variants.comparison.model && D ? `<div class="infoVariant">${activeVariant === 'primary' ? 'Primary' : 'Comparison'}: ${esc(variants[activeVariant].files.layout)}</div>` : '';
  // panel mode: which copy the selection is in (positions stay the board's own)
  const b = panelOn && panelP && (state.selItem || state.selPart) && panelP.boards[state.selInst];
  const copy = b ? `<div class="infoVariant">Copy ${state.selInst + 1} of ${panelP.boards.length}: column ${b.col + 1}, row ${b.row + 1} from the bottom${b.rot ? `, turned ${b.rot}°` : ''}. Positions are the board's own.</div>` : '';
  $('info').innerHTML = label + copy + html;
}
const netLink = n => n ? InfoLinks.lnk('net', n, n) : '<span style="color:#aaa">(none)</span>';
const partLink = r => InfoLinks.lnk('part', r, r);
const layerName = L => { const l = D.layers[L]; return l ? (l.pseudo ? l.name : `${l.num} – ${l.name}`) : L; };
const rowsHtml = rows => '<table>' + rows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('') + '</table>';

function showPart(ref) {
  const p = D.parts[ref]; if (!p) return;
  const schType = SCH ? SCH.parts[ref] : undefined;
  const rows = [
    ['Part', `<b>${esc(ref)}</b>`], ['Part type', esc(p.ptype) + (SCH ? (schType === undefined ? ' <span class="bad">(not in schematic)</span>' : schType !== p.ptype ? ` <span class="warn">(schematic: ${esc(schType)})</span>` : ' <span class="ok">✓</span>') : '')],
    ['Decal', esc(p.decal)], ['Position', `${fmt(p.x)}, ${fmt(p.y)} ${D.unit}`], ['Rotation', fmt(p.ori, 2) + '°'], ['Side', p.mir ? 'Bottom' : 'Top'], ['Glued', p.glue === 'G' ? 'Yes' : 'No'],
  ];
  for (const [k, v] of Object.entries(p.attrs)) if (!/^(Associated|Strategy)/.test(k)) rows.push([esc(k), esc(v)]);
  const schPin = XREF ? XREF.schPin : {};
  let pins = `<div class="grp">Pins (${p.pins.length})</div><table class="pins"><tr><td>Pin</td><td>Layout net</td>${SCH ? '<td>Schematic net</td>' : ''}</tr>`;
  for (const pn of [...p.pins].sort((a, b) => natCmp(a.name, b.name))) {
    let sc = '';
    if (SCH) {
      const sn = schPin[pn.full];
      const ok = sn ? (pn.net && XREF.netMap[sn] && XREF.netMap[sn].size === 1 && XREF.netMap[sn].has(pn.net)) : !pn.net;
      sc = `<td class="${ok ? 'ok' : 'bad'}">${sn ? esc(sn) : '—'} ${ok ? '✓' : '✗'}</td>`;
    }
    pins += `<tr><td>${esc(pn.name)}${pn.drill ? ' ◎' : ''}</td><td>${netLink(pn.net)}</td>${sc}</tr>`;
  }
  setInfo(rowsHtml(rows) + pins + '</table>');
}

function showItem(it, net = it.net) {
  const rows = [];
  const len = pts => { let s = 0; for (let k = 0; k + 3 < pts.length; k += 2) s += Math.hypot(pts[k + 2] - pts[k], pts[k + 3] - pts[k + 1]); return s; };
  switch (it.cls) {
    case 'pad': case 'drill':
      if (it.part) rows.push(['Part', partLink(it.part) + ' ' + esc(D.parts[it.part].ptype)]);
      if (it.pin) rows.push(['Pin', `<b>${esc(it.pin)}</b>`]);
      if (it.via) rows.push(['Via', esc(it.via)]);
      rows.push(['Net', netLink(net)]);
      if (it.cls === 'pad') rows.push(['Pad', `${esc(it.shape)} ${fmt(it.size)} ${D.unit}`]);
      if (it.drill) rows.push(['Drill', fmt(it.drill) + ' ' + D.unit + (it.plated === false ? ' (non-plated)' : '')]);
      if (it.cls === 'pad') rows.push(['Position', `${fmt(it.wx)}, ${fmt(it.wy)}`]);
      if (SCH && it.part) { const sn = XREF.schPin[it.part + '.' + it.pin]; rows.push(['Schematic net', sn ? esc(sn) : '—']); }
      break;
    case 'via':
      rows.push(['Via', esc(it.via)], ['Net', netLink(net)], ['Pad size', fmt(it.size) + ' ' + D.unit], ['Drill', fmt(it.drill) + ' ' + D.unit], ['Position', `${fmt(it.cx)}, ${fmt(it.cy)}`]);
      break;
    case 'trace': {
      const p = it.pts;
      rows.push(['Trace', ''], ['Net', netLink(net)]);
      rows.push(['Width', fmt(it.w) + ' ' + D.unit]);
      rows.push(['Segment length', fmt(len(p)) + ' ' + D.unit], ['From', `${fmt(p[0])}, ${fmt(p[1])}`], ['To', `${fmt(p[p.length - 2])}, ${fmt(p[p.length - 1])}`]);
      if (it.conn) rows.push(['Connection', `${esc(it.conn.a)} → ${esc(it.conn.b)}`]);
      rows.push(['Simulate', InfoLinks.lnk('sim', 'item', 'Transmission-line report…')]);
      break;
    }
    case 'keepout':
      rows.push(['Keepout', esc(it.name || '')]);
      if (it.part) rows.push(['Part', partLink(it.part)]);
      rows.push(['Restrictions', esc(it.restr || '—')], ['Applies to', it.kLvl ? esc(layerName(it.kLvl)) : 'All layers']);
      break;
    case 'pourout': case 'pour': case 'void':
      rows.push(['Pour', esc(it.name)], ['Net', netLink(net)]);
      break;
    default:
      rows.push(['Item', esc(it.cls)]);
      if (it.name) rows.push(['Name', esc(it.name)]);
      if (it.part) rows.push(['Part', partLink(it.part)]);
      if (net) rows.push(['Net', netLink(net)]);
      if (it.w) rows.push(['Line width', fmt(it.w) + ' ' + D.unit]);
  }
  rows.push(['Layer', esc(layerName(it.L))]);
  setInfo(rowsHtml(rows));
  if (typeof updateSimRibbonNote === 'function') updateSimRibbonNote();
}

function showNet(name) {
  const n = D.nets[name]; if (!n) return;
  if (typeof odbMaterializeCopper === 'function') odbMaterializeCopper(D);
  let tl = 0, vias = 0;
  for (const it of D.items) if (it.net === name) { if (it.cls === 'trace') { const p = it.pts; for (let k = 0; k + 3 < p.length; k += 2) tl += Math.hypot(p[k + 2] - p[k], p[k + 3] - p[k + 1]); } if (it.cls === 'via' && it.L === 1) vias++; }
  const pins = [...n.pins].sort(natCmp);
  const rows = [['Net', `<b>${esc(name)}</b>`], ['Pins', pins.length], ['Routed length', fmt(tl, 2) + ' ' + D.unit], ['Vias', vias]];
  if (SCH) {
    const sn = XREF.layoutNetMap[name];
    rows.push(['Schematic net(s)', sn && sn.size ? [...sn].map(esc).join(', ') + (sn.size > 1 ? ' <span class="bad">(short?)</span>' : '') : '<span class="warn">—</span>']);
  }
  rows.push(['Simulate', InfoLinks.lnk('sim', 'net', 'Transmission-line report…')]);
  setInfo(rowsHtml(rows) + '<div class="grp">Pins</div><div>' + pins.map(p => InfoLinks.lnk('part', p.split('.')[0], p)).join(', ') + '</div>');
  if (typeof updateSimRibbonNote === 'function') updateSimRibbonNote();
}

function selectPart(ref, zoom) {
  const p = D.parts[ref]; if (!p) return;
  state.selPart = ref; state.selItem = null; state.hiNets.clear();
  showPart(ref);
  if (zoom) zoomTo(p.bb, 12, p.mir ? 'bottom' : 'top');
  requestDraw();
}
function highlightNet(name, zoom, add) {
  if (!D.nets[name]) return;
  if (!add) state.hiNets.clear();
  state.hiNets.add(name); state.selItem = null; state.selPart = null; state.selNet = name;
  showNet(name);
  if (zoom) zoomTo(D.nets[name].bb, 5);
  requestDraw();
}
// side: the board side the box is on, for the 3D view (turns the board over if needed)
function zoomTo(bb, minSize, side) {
  if (!bb) return;
  stopGlide();
  minSize *= primaryUnitScale();
  const cx = (bb[0] + bb[2]) / 2, cy = (bb[1] + bb[3]) / 2;
  const w = Math.max(bb[2] - bb[0], minSize), h = Math.max(bb[3] - bb[1], minSize);
  if (mode3d) {
    const box3 = [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2];
    if (view3d && D === variants.primary.model) view3d.focus(panelOn && panelInsts ? Panel.mapBB(panelInsts[state.selInst] || panelInsts[0], box3) : box3, side);
    return;
  }
  const box = [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2];
  fit(panelOn && panelInsts ? Panel.mapBB(panelInsts[state.selInst] || panelInsts[0], box) : box);
}
function clearSel() { state.hiNets.clear(); state.selPart = null; state.selItem = null; state.selNet = null; updateMeasStatus(); setInfo('<i style="color:#aaa">Click an item to see its properties.</i>'); if (typeof updateSimRibbonNote === 'function') updateSimRibbonNote(); requestDraw(); }

for (const el of [$('info'), $('list')]) el.addEventListener('click', e => {
  const toggle = e.target.closest('[data-toggle]');
  if (toggle) {
    const id = toggle.dataset.toggle;
    listCollapsed.has(id) ? listCollapsed.delete(id) : listCollapsed.add(id);
    renderList();
    const again = document.getElementById(ListHead.headId(id)); // innerHTML replaced the focused button
    if (again) again.focus();
    return;
  }
  const a = e.target.closest('[data-net],[data-part],[data-nets]'); if (!a || !D) return;
  const id = a.dataset.variant;
  if (id && id !== activeVariant && variants[id].model) setActiveVariant(id);
  if (a.dataset.net) highlightNet(a.dataset.net, e.currentTarget.id === 'list' || e.detail > 1, e.ctrlKey);
  else if (a.dataset.nets) { state.hiNets.clear(); let bb = null; for (const n of a.dataset.nets.split('\u0001')) if (D.nets[n]) { state.hiNets.add(n); bb = unionBB([bb, D.nets[n].bb]); } if (bb) zoomTo(bb, 5); showNet([...state.hiNets][0] || ''); requestDraw(); }
  else if (a.dataset.part) selectPart(a.dataset.part, true);
});

// ---------- lists ----------
function selectTab(t) {
  curTab = t;
  for (const b of $('tabs').children) b.classList.toggle('on', b.dataset.tab === t);
  $('right').classList.toggle('tab3d', t === 'v3d');
  $('right').classList.toggle('tabPanel', t === 'panel');
  $('right').classList.toggle('tabRf', t === 'rf');
  renderList();
  if (t === 'rf' && typeof rfcRender === 'function') rfcRender();
}
$('tabs').onclick = e => { const t = e.target.dataset.tab; if (t) selectTab(t); };
$('listFilter').oninput = () => renderList();
const listCollapsed = new Set();
let listRowKey = ''; // the row that owns the list's single tab stop (www/list-rows.js)
function renderList() {
  const box = $('list');
  // innerHTML is about to replace the focused row; remember it so focus and
  // the tab stop survive the re-render
  const focusedRow = box.contains(document.activeElement) ? document.activeElement.closest('.row') : null;
  if (focusedRow) listRowKey = ListRows.key(focusedRow.dataset);
  // Each list tab shows only when the design has something for it: a Gerber
  // set without a netlist has no Parts, and Schematic check needs parts (or a
  // loaded schematic). With no list at all the pane goes to item properties.
  const ms = Object.values(variants).filter(v => v.model).map(v => v.model);
  const hasParts = ms.some(M => Object.keys(M.parts || {}).length), hasNets = ms.some(M => Object.keys(M.nets || {}).length);
  const listTab = t => $('tabs').querySelector(`[data-tab=${t}]`);
  if (D) {
    listTab('parts').hidden = !hasParts; listTab('nets').hidden = !hasNets; listTab('xref').hidden = !(hasParts || SCH);
    if (listTab(curTab) && listTab(curTab).hidden) {
      const first = ['parts', 'nets', 'xref'].find(t => !listTab(t).hidden);
      if (first) { curTab = first; for (const b of $('tabs').children) b.classList.toggle('on', b.dataset.tab === first); }
    }
  }
  const hasList = hasParts || hasNets || !!SCH;
  $('right').classList.toggle('noList', !!D && !hasList);
  if (typeof rfcSync === 'function') rfcSync();
  if (!D || curTab === 'v3d' || curTab === 'panel' || curTab === 'rf') { if (!D) box.innerHTML = ''; return; }
  const f = $('listFilter').value.trim().toLowerCase();
  const m = s => !f || s.toLowerCase().includes(f);
  let h = '';
  if (curTab === 'xref') h = renderXref(m);
  else {
    const ids = Object.keys(variants).filter(id => variants[id].model);
    const multi = ids.length > 1;
    for (const id of ids) {
      const M = variants[id].model, attr = multi ? ` data-variant="${id}"` : '', cls = multi ? ' ' + id : '';
      let rows = '', n = 0;
      if (curTab === 'parts') {
        for (const r of Object.keys(M.parts).sort(natCmp)) {
          const p = M.parts[r], v = p.attrs.Value || '';
          if (!m(r + ' ' + p.ptype + ' ' + v)) continue;
          n++; rows += `<div class="row${cls}"${attr} data-part="${esc(r)}"><span class="a">${esc(r)}</span><span class="b">${esc(p.ptype)}${v ? ' · ' + esc(v) : ''}</span><span class="c">${p.mir ? 'B' : 'T'}</span></div>`;
        }
      } else {
        for (const name of Object.keys(M.nets).sort(natCmp)) {
          if (!m(name)) continue;
          n++; rows += `<div class="row${cls}"${attr} data-net="${esc(name)}"><span class="a" style="flex:1">${esc(name)}</span><span class="c">${M.nets[name].pins.size} pins</span></div>`;
        }
      }
      if (!multi) { h += rows; continue; }
      const collapsed = listCollapsed.has(id), label = variantLabel(id);
      const o = { id, cls: id, label, layout: variants[id].files.layout, count: n, unit: curTab === 'parts' ? 'parts' : 'nets', unitOne: curTab === 'parts' ? 'part' : 'net', collapsed, active: id === activeVariant };
      h += ListHead.head(o);
      h += ListHead.rows(o, !collapsed && (rows || '<i class="listEmpty">No matches.</i>'), collapsed);
    }
  }
  box.innerHTML = h || '<i style="color:#aaa">Nothing to show.</i>';
  const rows = decorateRows(box);
  if (focusedRow) { const again = rows.find(r => ListRows.key(r.dataset) === listRowKey); if (again) again.focus(); }
}

// List rows are divs (flex rows with three cells), so they get the button role
// and one roving tab stop instead of a Tab stop each. Returns the rows in
// document order so the caller can put focus back after a re-render.
const listRows = () => [...$('list').querySelectorAll('.row')].filter(r => !r.closest('[hidden]'));
function decorateRows(box) {
  const rows = [...box.querySelectorAll('.row')];
  // A collapsed variant group hides its rows, so the tab stop goes to the
  // first row the user can reach. Rows with nothing to select (a schematic
  // part missing from the layout) stay plain text instead of a dead button.
  const live = rows.filter(r => !r.closest('[hidden]') && ListRows.key(r.dataset));
  const stopAt = ListRows.stop(live.map(r => ListRows.key(r.dataset)), listRowKey);
  const stopRow = stopAt < 0 ? null : live[stopAt];
  for (const r of rows) {
    const on = !!ListRows.key(r.dataset);
    if (on) { r.setAttribute('role', 'button'); r.tabIndex = r === stopRow ? 0 : -1; }
    else { r.removeAttribute('role'); r.removeAttribute('tabindex'); }
  }
  return rows;
}
$('list').addEventListener('focusin', e => {
  const row = e.target.closest && e.target.closest('.row'); if (!row) return;
  listRowKey = ListRows.key(row.dataset);
  for (const r of listRows()) r.tabIndex = r === row ? 0 : -1;
});
$('list').addEventListener('keydown', e => {
  const row = e.target.closest && e.target.closest('.row'); if (!row) return;
  if (ListRows.activates(e.key)) { e.preventDefault(); row.click(); return; }
  const rows = listRows();
  const n = ListRows.step(e.key, rows.indexOf(row), rows.length, 8);
  if (n < 0) return;
  e.preventDefault(); rows[n].focus();
});

// ---------- schematic cross reference ----------
function computeXref() {
  XREF = null;
  if (!D || !SCH) return;
  const X = { missing: [], extra: [], typeDiff: [], split: [], unconn: [], shorts: [], renamed: [], extraConn: [], schPin: {}, netMap: {}, layoutNetMap: {} };
  for (const [r, t] of Object.entries(SCH.parts)) { if (!D.parts[r]) X.missing.push(r); else if (D.parts[r].ptype !== t) X.typeDiff.push([r, t, D.parts[r].ptype]); }
  for (const r of Object.keys(D.parts)) if (!(r in SCH.parts)) X.extra.push(r);
  for (const [n, pins] of Object.entries(SCH.nets)) for (const p of pins) X.schPin[p] = n;
  for (const [n, pins] of Object.entries(SCH.nets)) {
    const set = new Set(), un = [];
    for (const p of pins) { if (!D.parts[p.split('.')[0]]) continue; const ln = D.pinNet[p]; if (ln) set.add(ln); else un.push(p); }
    X.netMap[n] = set;
    if (pins.length < 2) continue;
    if (set.size > 1) X.split.push([n, [...set]]);
    if (un.length && (set.size || un.length > 1)) X.unconn.push([n, un]);
    if (set.size === 1 && !set.has(n)) X.renamed.push([n, [...set][0]]);
  }
  for (const [ln, net] of Object.entries(D.nets)) {
    const s = new Set(), extra = [];
    for (const p of net.pins) { const sn = X.schPin[p]; if (sn) s.add(sn); else if (p.split('.')[0] in SCH.parts) extra.push(p); }
    X.layoutNetMap[ln] = s;
    if (s.size > 1) X.shorts.push([ln, [...s]]);
    if (extra.length) X.extraConn.push([ln, extra]);
  }
  XREF = X;
}
function renderXref(m) {
  if (!SCH) return `<div style="padding:6px;color:#aaa">Load the schematic / netlist ASCII file (e.g. <i>…CIRCUIT.asc</i>) with <b>${activeVariant === 'comparison' ? 'Replace comparison design...' : 'Import design…'}</b> to compare it against the ${activeVariant} layout.</div>`;
  const X = XREF; let h = '';
  const nParts = Object.keys(SCH.parts).length, nNets = Object.keys(SCH.nets).length;
  const issues = X.missing.length + X.extra.length + X.typeDiff.length + X.split.length + X.unconn.length + X.shorts.length + X.extraConn.length;
  h += `<div style="padding:4px">Schematic: ${nParts} parts, ${nNets} nets. Layout: ${Object.keys(D.parts).length} parts, ${Object.keys(D.nets).length} nets.<br>${issues ? `<span class="bad">${issues} difference(s) found</span>` : '<span class="ok">Layout matches schematic ✓</span>'}</div>`;
  const grp = (title, arr, fn, cls = 'bad') => {
    const rows = arr.filter(x => m(JSON.stringify(x)));
    if (!arr.length) return;
    h += `<div class="grp"><span class="${cls}">${title} (${arr.length})</span></div>` + rows.map(fn).join('');
  };
  const nets = ns => `data-nets="${esc(ns.join('\u0001'))}"`;
  grp('Parts in schematic but not in layout', X.missing.sort(natCmp), r => `<div class="row"><span class="a">${esc(r)}</span><span class="b">${esc(SCH.parts[r])}</span></div>`);
  grp('Parts in layout but not in schematic', X.extra.sort(natCmp), r => `<div class="row" data-part="${esc(r)}"><span class="a">${esc(r)}</span><span class="b">${esc(D.parts[r].ptype)}</span></div>`);
  grp('Part type differs', X.typeDiff, ([r, s, l]) => `<div class="row" data-part="${esc(r)}"><span class="a">${esc(r)}</span><span class="b">sch: ${esc(s)} / pcb: ${esc(l)}</span></div>`);
  grp('Schematic net split over several layout nets', X.split, ([n, ls]) => `<div class="row" ${nets(ls)}><span class="a">${esc(n)}</span><span class="b">→ ${ls.map(esc).join(', ')}</span></div>`);
  grp('Schematic pins not connected in layout', X.unconn, ([n, ps]) => `<div class="row" ${nets([...X.netMap[n]])}><span class="a">${esc(n)}</span><span class="b">${ps.map(esc).join(', ')}</span></div>`);
  grp('Layout net joins several schematic nets', X.shorts, ([n, ss]) => `<div class="row" data-net="${esc(n)}"><span class="a">${esc(n)}</span><span class="b">${ss.map(esc).join(', ')}</span></div>`);
  grp('Layout pins with no schematic net', X.extraConn, ([n, ps]) => `<div class="row" data-net="${esc(n)}"><span class="a">${esc(n)}</span><span class="b">${ps.map(esc).join(', ')}</span></div>`);
  grp('Net renamed (same connectivity)', X.renamed, ([s, l]) => `<div class="row" data-net="${esc(l)}"><span class="a">${esc(s)}</span><span class="b">→ ${esc(l)}</span></div>`, 'warn');
  return h;
}

// ---------- search ----------
function buildSearchList() {
  const opts = Object.keys(D.parts).sort(natCmp).map(r => `<option value="${esc(r)}">${esc(D.parts[r].ptype)}</option>`).concat(Object.keys(D.nets).sort(natCmp).map(n => `<option value="${esc(n)}">net</option>`));
  $('searchList').innerHTML = opts.join('');
}
function doSearch(q, retry) {
  if (!D || !(q = q.trim())) return;
  const lq = q.toLowerCase();
  const other = otherVariant();
  const hasMatch = M => { const pm = /^(.+)\.([^.]+)$/.exec(q); return !!(pm && M.parts[pm[1]]) || [...Object.keys(M.parts), ...Object.keys(M.nets)].some(k => k.toLowerCase().includes(lq)); };
  if (!retry && other && !hasMatch(D) && hasMatch(variants[other].model)) { setActiveVariant(other); return doSearch(q, true); }
  const find = (keys) => keys.find(k => k.toLowerCase() === lq) || keys.find(k => k.toLowerCase().startsWith(lq)) || keys.find(k => k.toLowerCase().includes(lq));
  const pin = /^(.+)\.([^.]+)$/.exec(q);
  if (pin && D.parts[pin[1]]) { const ref = pin[1]; selectPart(ref, true); const pn = D.parts[ref].pins.find(p => p.name.toLowerCase() === pin[2].toLowerCase()); if (pn && pn.net) { state.hiNets.add(pn.net); requestDraw(); } return; }
  const parts = Object.keys(D.parts), nets = Object.keys(D.nets);
  const exactP = parts.find(k => k.toLowerCase() === lq), exactN = nets.find(k => k.toLowerCase() === lq);
  if (exactP) return selectPart(exactP, true);
  if (exactN) return highlightNet(exactN, true);
  const p = find(parts); if (p) return selectPart(p, true);
  const n = find(nets); if (n) return highlightNet(n, true);
  $('search').style.background = '#5a1d1d'; setTimeout(() => $('search').style.background = '', 600);
}
$('search').addEventListener('keydown', e => { if (e.key === 'Enter') doSearch(e.target.value); e.stopPropagation(); });
$('search').addEventListener('change', e => doSearch(e.target.value));

// ---------- toolbar ----------
function setSide(side) {
  const [cx, cy] = s2w(view.W / 2, view.H / 2);
  view.side = side;
  view.flip = side === 'bottom' && state.mirrorBottom;
  setViewCenter(cx, cy);
  syncSideControls();
  if (D) updatePresetButtons();
  requestDraw();
}
// "Mirror bottom view" only means something while the bottom side is in front
function syncSideControls() {
  const bot = view.side === 'bottom';
  for (const [id, on] of [['btnTop', !bot], ['btnBottom', bot]]) { $(id).classList.toggle('on', on); $(id).setAttribute('aria-pressed', on); }
  $('chkMirror').disabled = !bot;
  $('lblMirror').title = bot
    ? 'Show the bottom side as seen from below, as when you turn the board over. Uncheck to keep the top-view orientation (same X direction as the top and the CAD coordinates).'
    : 'Applies to the bottom view only: choose Bottom to use it.';
}
function toggleFlip() { setSide(view.side === 'bottom' ? 'top' : 'bottom'); }
// Stop two-finger twists from turning the 2D board. Pinch and pan still work;
// the angle you locked at stays until Reset view or an explicit turn.
const ROT_LOCK_KEY = 'camview.lockRotation.v1';
let rotLocked = false;
rotLocked = typeof loadPrefSetting === 'function' ? loadPrefSetting(ROT_LOCK_KEY, false, v => v === '1') : false;
function setRotLock(on) {
  rotLocked = !!on;
  savePrefSetting(ROT_LOCK_KEY, rotLocked ? '1' : '0');
  const c = $('chkLockRot');
  if (c) c.checked = rotLocked;
}
const ROT3D_LOCK_KEY = 'camview.lock3dRotation.v1';
let rot3dLocked = false;
rot3dLocked = typeof loadPrefSetting === 'function' ? loadPrefSetting(ROT3D_LOCK_KEY, false, v => v === '1') : false;
function apply3dRotLock() {
  const v = view3d && view3d.setRotLock ? view3d : window.CAMView3DView;
  if (v && v.setRotLock) v.setRotLock(rot3dLocked);
}
function set3dRotLock(on) {
  rot3dLocked = !!on;
  savePrefSetting(ROT3D_LOCK_KEY, rot3dLocked ? '1' : '0');
  const c = $('chkLock3dRot');
  if (c) c.checked = rot3dLocked;
  apply3dRotLock();
}
// The view you get on opening a board: upright, fitted, same side.
function resetView() {
  if (mode3d) { if (view3d && view3d.goTo) view3d.goTo('home'); return; }
  view.rot = 0;
  fit();
}
// ---------- measuring ----------
const MEAS_UNITS = { mm: [1, 'mm', 4], mil: [0.0254, 'mil', 2], in: [25.4, 'in', 5] };
const measUnit = () => MEAS_UNITS[meas.unit === 'layout' ? (D && D.unit) : meas.unit] || MEAS_UNITS.mm;
const fmtNum = mm => { const [k, , dd] = measUnit(); return fmt(mm / k, dd); };
const fmtLen = mm => `${fmtNum(mm)} ${measUnit()[1]}`;
function measLabel(r) {
  const { A, B, d, overlap } = r.res;
  if (r.mode === 'ee') return overlap ? 'overlap (clearance 0)' : `clearance = ${fmtLen(d)}`;
  const dx = B[0] - A[0], dy = B[1] - A[1];
  const pre = r.mode === 'ce' && overlap ? 'center inside · ' : '';
  return `${pre}d = ${fmtLen(Math.hypot(dx, dy))}   dx = ${fmtNum(dx)}   dy = ${fmtNum(dy)}   ∠ ${fmt(Math.atan2(dy, dx) * 180 / Math.PI, 1)}°`;
}
// Item under the cursor in any shown design (inspected first; Alt prefers the other design)
// Panel mode: picks name a copy (inst); the board's items are found in its own frame.
function measPick(wx, wy, alt) {
  if (panelOn && panelInsts) {
    const at = panelLocate(wx, wy);
    if (!at || at.design !== 'primary') return null;
    const h = panelHit(at, 3);
    return h ? { id: 'primary', M: variants.primary.model, inst: at.i, ...h } : null;
  }
  const other = otherVariant();
  const order = alt && other ? [other, activeVariant] : [activeVariant, other].filter(Boolean);
  for (const id of order) { const h = hitTest(wx, wy, id); if (h) return { id, M: variants[id].model, ...h }; }
  return null;
}
const samePick = (p, q) => p === q || (!!p && !!q && p.M === q.M && p.item === q.item && p.part === q.part && p.inst === q.inst);
function pickShape(pk, kind) {
  const key = '_' + kind;
  if (pk[key]) return pk[key];
  const k = unitMM(pk.M.units), S = newShape();
  if (!pk.part) (kind === 'edge' ? itemEdgeShape : itemCenterShape)(pk.item, k, S);
  else if (kind === 'center') addCap(S, pk.part.x * k, pk.part.y * k, pk.part.x * k, pk.part.y * k, 0);
  else for (const it of pk.part.items) if (it.t !== 'text' && itemColor(it, pk.M)) itemEdgeShape(it, k, S);
  return (pk[key] = pk.inst != null && panelInsts && panelInsts[pk.inst] ? shapeToInst(S, panelInsts[pk.inst], k) : S);
}
// A shape (mm, board frame) placed on a panel copy: I maps design units, so its offset scales by k.
function shapeToInst(S, I, k) {
  const f = (x, y) => [I[0] * x + I[2] * y + I[4] * k, I[1] * x + I[3] * y + I[5] * k], T = newShape();
  for (const c of S.caps) { const [x1, y1] = f(c[0], c[1]), [x2, y2] = f(c[2], c[3]); addCap(T, x1, y1, x2, y2, c[4]); }
  for (const { pts } of S.polys) { const q = []; for (let i = 0; i < pts.length; i += 2) q.push(...f(pts[i], pts[i + 1])); addPoly(T, q); }
  return T;
}
const measureItems = (mode, pa, pb) => shapeDist(pickShape(pa, mode === 'ee' ? 'edge' : 'center'), pickShape(pb, mode === 'cc' ? 'center' : 'edge'));
// Snap target near the cursor (all shown designs), in mm: point candidates beat edges
function measSnap(wx, wy) {
  const kD = unitMM(D.units), X = wx * kD, Y = wy * kD, tol = 10 / view.s * kD, sn = meas.snap;
  let best = null, bd = tol, edge = null, ed = tol;
  let I = null; // the panel copy being searched: candidates come in its frame (mm) and go out in the panel's
  const out = (x, y) => (I ? [I[0] * x + I[2] * y + I[4] * kD, I[1] * x + I[3] * y + I[5] * kD] : [x, y]);
  const pt = (x, y, kind) => { [x, y] = out(x, y); const d = Math.hypot(x - X, y - Y); if (d < bd) { bd = d; best = { p: [x, y], kind }; } };
  const ep = (x, y, e) => { if (e < ed) { ed = e; edge = { p: out(x, y), kind: 'edge' }; } };
  if (panelOn && panelP) measSnapPanel(X, Y, pt, ep);
  const copies = panelOn && panelInsts
    ? panelP.boards.map((b, i) => {
        const id = (b && b.design) || 'primary', M = panelDesignModel(id);
        return M ? [id, { model: M }, panelInsts[i]] : null;
      }).filter(Boolean)
    : shownVariants().map(([id, v]) => [id, v, null]);
  for (const [, v, inst] of copies) {
    I = inst;
    const M = v.model, k = unitMM(M.units);
    if (I && kD !== k) continue; // a copy is the primary design, in the view's units
    const [x, y] = I ? Panel.apply(Panel.invert(I), X / k, Y / k) : [X / k, Y / k], t = tol / k;
    for (const [it] of nearItems(M, x, y, t, layerOrder(M))) {
      if (!itemColor(it, M)) continue;
      if (it.t === 'circ') {
        if (sn.center) pt(it.cx * k, it.cy * k, 'center');
        if (sn.edge) {
          const dc = Math.hypot(x - it.cx, y - it.cy), w = it.w || 0;
          const rr = it.fill || Math.abs(dc - it.r - w / 2) < Math.abs(dc - it.r + w / 2) ? it.r + w / 2 : it.r - w / 2;
          const ux = dc > 1e-12 ? (x - it.cx) / dc : 1, uy = dc > 1e-12 ? (y - it.cy) / dc : 0;
          ep((it.cx + ux * rr) * k, (it.cy + uy * rr) * k, Math.abs(dc - rr) * k);
        }
        continue;
      }
      const p = it.pts, n = p.length, coarse = it.cls !== 'pad' || n <= 10, hw = (it.w || 0) / 2;
      if (sn.center && it.cls === 'pad' && it.wx != null) pt(it.wx * k, it.wy * k, 'center');
      if (sn.vertex && coarse) for (let i = 0; i + 1 < n; i += 2) pt(p[i] * k, p[i + 1] * k, 'vertex');
      const segs = (it.closed || itemFilled(it)) && n >= 6 ? n : n - 2;
      for (let i = 0; i < segs; i += 2) {
        const x1 = p[i], y1 = p[i + 1], x2 = p[(i + 2) % n], y2 = p[(i + 3) % n];
        if (sn.mid && coarse) pt((x1 + x2) / 2 * k, (y1 + y2) / 2 * k, 'mid');
        if (sn.edge) {
          const dx = x2 - x1, dy = y2 - y1, L2 = dx * dx + dy * dy, s = L2 ? clamp01(((x - x1) * dx + (y - y1) * dy) / L2) : 0;
          const qx = x1 + s * dx, qy = y1 + s * dy, dq = Math.hypot(x - qx, y - qy), L = Math.sqrt(L2);
          const ux = dq > 1e-12 ? (x - qx) / dq : L ? -dy / L : 1, uy = dq > 1e-12 ? (y - qy) / dq : L ? dx / L : 0;
          ep((qx + ux * hw) * k, (qy + uy * hw) * k, Math.abs(dq - hw) * k);
        }
      }
    }
    if (sn.center) for (const P of Object.values(M.parts)) {
      if (Math.hypot(P.x - x, P.y - y) < t && P.items.some(it => itemColor(it, M))) pt(P.x * k, P.y * k, 'origin');
    }
  }
  return best || edge;
}
// Snap targets the panel itself adds (mm): the frame and rails (corners, mids, edges), fiducials, tooling holes.
function measSnapPanel(X, Y, pt, ep) {
  const sn = meas.snap, K = panelP.marks;
  if (!K) return;
  for (const q of [[0, 0, panelP.w, panelP.h], ...panelP.rails]) {
    const c = [q[0], q[1], q[2], q[1], q[2], q[3], q[0], q[3]];
    for (let i = 0; i < 8; i += 2) {
      const x1 = c[i], y1 = c[i + 1], x2 = c[(i + 2) % 8], y2 = c[(i + 3) % 8];
      if (sn.vertex) pt(x1, y1, 'vertex');
      if (sn.mid) pt((x1 + x2) / 2, (y1 + y2) / 2, 'mid');
      if (sn.edge) {
        const qx = x1 === x2 ? x1 : Math.min(Math.max(X, Math.min(x1, x2)), Math.max(x1, x2)), qy = y1 === y2 ? y1 : Math.min(Math.max(Y, Math.min(y1, y2)), Math.max(y1, y2));
        ep(qx, qy, Math.hypot(X - qx, Y - qy));
      }
    }
  }
  const PL = panelLayerConfig();
  if (sn.center && K) for (const m of [...(PL.fid.vis ? K.fids : []), ...(PL.drill.vis ? K.tools : [])]) pt(m.x, m.y, 'center');
}
function measPoint(e) {
  const [wx, wy] = s2w(e.offsetX, e.offsetY), kD = unitMM(D.units);
  meas.snapPt = measSnap(wx, wy);
  const p = meas.snapPt ? meas.snapPt.p : [wx * kD, wy * kD], c = meas.cur, a = c && !c.res ? c.a : null;
  if (!a || !(meas.ortho || e.shiftKey)) return p;
  return Math.abs(p[0] - a[0]) >= Math.abs(p[1] - a[1]) ? [p[0], a[1]] : [a[0], p[1]];
}
function keepCurrent() { if (meas.keep && meas.cur && meas.cur.res) meas.kept.push(meas.cur); meas.cur = null; }
function measClick(e) {
  const c = meas.cur;
  if (meas.mode === 'pp') {
    const p = measPoint(e);
    if (!c || c.res) { keepCurrent(); meas.cur = { mode: 'pp', a: p }; }
    else c.res = { A: c.a, B: p, d: Math.hypot(p[0] - c.a[0], p[1] - c.a[1]), overlap: false };
  } else {
    const [wx, wy] = s2w(e.offsetX, e.offsetY);
    let pk = measPick(wx, wy, e.altKey);
    if (samePick(pk, meas.hover)) pk = meas.hover;
    if (!pk) { $('stMeas').textContent = 'Measure: nothing here – click a pad, via, trace, part, outline…'; return; }
    if (!c || c.res) { keepCurrent(); meas.cur = { mode: meas.mode, pa: pk }; }
    else {
      const res = measureItems(c.mode, c.pa, pk);
      if (!res.A) { $('stMeas').textContent = 'Measure: that item has no measurable geometry'; return; }
      c.pb = pk; c.res = res; c.preview = null;
    }
  }
  updateMeasStatus(); requestDraw();
}
function measMove(e) {
  if (meas.mode === 'pp') meas.cursor = measPoint(e);
  else {
    const [wx, wy] = s2w(e.offsetX, e.offsetY), pk = measPick(wx, wy, e.altKey), c = meas.cur;
    if (!samePick(pk, meas.hover)) {
      meas.hover = pk;
      if (c && !c.res) c.preview = pk ? measureItems(c.mode, c.pa, pk) : null;
    }
  }
  updateMeasStatus(); requestDraw();
}
function updateMeasStatus() {
  if (!state.measure) { $('stMeas').textContent = ''; return; }
  const c = meas.cur, m = meas.mode;
  let t;
  if (c && c.res) t = measLabel(c);
  else if (m === 'pp') t = !c ? 'click start point' : 'click end point' + (meas.cursor ? ' · ' + measLabel({ mode: m, res: { A: c.a, B: meas.cursor } }) : '');
  else {
    const steps = { cc: ['first item (center)', 'second item (center)'], ee: ['first item (edge)', 'second item (edge)'], ce: ['item to measure from (its center)', 'item to measure to (its edge)'] }[m];
    t = 'click ' + steps[c ? 1 : 0] + (c && c.preview && c.preview.A ? ' · ' + measLabel({ mode: m, res: c.preview }) : '');
  }
  $('stMeas').textContent = 'Measure: ' + t;
}
function drawPick(pk, color) {
  if (!pk || variants[pk.id].model !== pk.M) return;
  const sc = modelScale(pk.M);
  baseTransform(sc, pk.inst != null && panelInsts ? panelInsts[pk.inst] : null);
  ctx.strokeStyle = color; ctx.lineWidth = 2 / (view.s * sc); ctx.setLineDash([]);
  for (const it of pk.part ? pk.part.items : [pk.item]) if (it.t !== 'text' && itemColor(it, pk.M)) ctx.stroke(itemPath(it));
}
function drawMeasLine(r, color) {
  const kD = unitMM(D.units), { A, B } = r.res;
  const [x1, y1] = w2s(A[0] / kD, A[1] / kD), [x2, y2] = w2s(B[0] / kD, B[1] / kD);
  ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
  ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = 1.5; ctx.setLineDash([5, 4]);
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); ctx.setLineDash([]);
  if (r.mode !== 'ee') { ctx.save(); ctx.globalAlpha = 0.35; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y1); ctx.lineTo(x2, y2); ctx.stroke(); ctx.restore(); }
  for (const [x, y] of [[x1, y1], [x2, y2]]) { ctx.beginPath(); ctx.arc(x, y, 3.5, 0, 7); ctx.fill(); }
  const txt = measLabel(r);
  ctx.font = '12px Segoe UI, Arial';
  const tw = ctx.measureText(txt).width, ax = r.mode === 'ee' ? (x1 + x2) / 2 : x2, ay = r.mode === 'ee' ? (y1 + y2) / 2 : y2;
  const lx = Math.max(4, Math.min(ax + 12, view.W - tw - 12)), ly = Math.max(ay - 12, 18);
  ctx.fillStyle = 'rgba(0,0,0,.75)'; ctx.fillRect(lx - 4, ly - 14, tw + 8, 19);
  ctx.fillStyle = color; ctx.fillText(txt, lx, ly);
}
function drawMeasureOverlay() {
  const c = meas.cur, live = '#00ff88';
  if (meas.mode !== 'pp' && meas.hover && !(c && c.res)) drawPick(meas.hover, 'rgba(0,255,136,.55)');
  if (c) { drawPick(c.pa, live); drawPick(c.pb, live); }
  for (const r of meas.kept) drawMeasLine(r, '#ffcc33');
  if (c && c.res) drawMeasLine(c, live);
  else if (c && c.mode === 'pp' && meas.cursor) drawMeasLine({ mode: 'pp', res: { A: c.a, B: meas.cursor } }, live);
  else if (c && c.preview && c.preview.A) drawMeasLine({ mode: c.mode, res: c.preview }, 'rgba(0,255,136,.7)');
  ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
  const sp = meas.mode === 'pp' && meas.snapPt;
  if (sp) {
    const kD = unitMM(D.units), [x, y] = w2s(sp.p[0] / kD, sp.p[1] / kD);
    ctx.strokeStyle = live; ctx.lineWidth = 1.5; ctx.beginPath();
    if (sp.kind === 'center' || sp.kind === 'origin') ctx.rect(x - 6, y - 6, 12, 12);
    else if (sp.kind === 'vertex') { ctx.moveTo(x, y - 7); ctx.lineTo(x + 7, y); ctx.lineTo(x, y + 7); ctx.lineTo(x - 7, y); ctx.closePath(); }
    else if (sp.kind === 'mid') { ctx.moveTo(x, y - 7); ctx.lineTo(x + 6, y + 5); ctx.lineTo(x - 6, y + 5); ctx.closePath(); }
    else { ctx.moveTo(x - 5, y - 5); ctx.lineTo(x + 5, y + 5); ctx.moveTo(x + 5, y - 5); ctx.lineTo(x - 5, y + 5); }
    ctx.stroke();
    ctx.font = '10px Segoe UI, Arial'; ctx.fillStyle = live; ctx.fillText(sp.kind, x + 9, y + 14);
  }
}
// The measure options live in the ribbon's Measure tab, which comes to the front while measuring.
function syncMeasBar() {
  for (const b of document.querySelectorAll('[data-meas]')) { const on = b.dataset.meas === meas.mode; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }
  $('measSnaps').hidden = meas.mode !== 'pp';
  $('measHint').textContent = !state.measure ? 'Press Measure (M), then click two points or items' : meas.mode === 'pp' ? 'Shift: H/V lock · Esc: cancel' : 'Alt+click: pick from the other design';
  if (typeof ribbonMeasure === 'function') ribbonMeasure(state.measure);
}
function setMeasMode(m) { meas.mode = m; meas.cur = meas.hover = meas.snapPt = meas.cursor = null; syncMeasBar(); updateMeasStatus(); requestDraw(); }
function clearMeasurements() { meas.cur = meas.hover = null; meas.kept = []; updateMeasStatus(); requestDraw(); }
function toggleMeasure(on = !state.measure) {
  state.measure = on; meas.cur = meas.hover = meas.snapPt = meas.cursor = null;
  if (on && panelOn) { cv.style.cursor = cv.title = ''; scoreHover = tabHover = routeHover = markHover = null; }
  $('btnMeasure').classList.toggle('on', on);
  syncMeasBar(); updateMeasStatus(); requestDraw();
}
for (const b of document.querySelectorAll('[data-meas]')) b.onclick = () => { if (!state.measure) toggleMeasure(true); setMeasMode(b.dataset.meas); };
for (const el of document.querySelectorAll('#measSnaps input')) el.onchange = () => { meas.snap[el.dataset.snap] = el.checked; };
$('measOrtho').onchange = e => { meas.ortho = e.target.checked; };
$('measKeep').onchange = e => { meas.keep = e.target.checked; };
syncMeasBar(); // the Measure tab shows the remembered mode before measuring starts
$('measUnit').onchange = e => { meas.unit = e.target.value; e.target.blur(); updateMeasStatus(); requestDraw(); };
$('measClear').onclick = clearMeasurements;
$('btnOpen').onclick = () => openImportDialog();
$('file').onchange = e => { const fs = [...e.target.files]; e.target.value = ''; openFiles(fs, 'primary', { replace: true, ask: true }); };
$('odbMode').onchange = e => { state.odbMode = e.target.value; e.target.blur(); requestDraw(); notify3D(); };
$('btnCompare').onclick = () => $('comparisonFile').click();
$('comparisonFile').onchange = e => { const fs = [...e.target.files]; e.target.value = ''; openFiles(fs, 'comparison', { replace: true }); };
$('activeVariant').onchange = e => setActiveVariant(e.target.value);
for (const id of ['primary', 'comparison']) {
  $(id === 'primary' ? 'showPrimary' : 'showComparison').onchange = e => { variants[id].visible = e.target.checked; updateVariantControls(); requestDraw(); };
}
$('comparisonOpacity').oninput = e => { state.comparisonOpacity = +e.target.value / 100; updateVariantControls(); requestDraw(); };
function removeComparison() {
  invalidateTestpointReport();
  variants.comparison = { model: null, sch: null, files: { layout: '', sch: '' }, visible: true, gerberSources: null };
  variants.primary.visible = true;
  saveSession();
  if (activeVariant === 'comparison') setActiveVariant('primary');
  else { updateFileNames(); updateVariantControls(); clearSel(); renderList(); }
  requestDraw();
}
$('btnRemoveComparison').onclick = removeComparison;
$('btnFit').onclick = () => (mode3d && view3d ? view3d.goTo('angled') : fit());
$('btnResetView').onclick = resetView;
// Draw mode (F): filled, outline (shape edges only) or centerline (strokes as their centre line)
function setFillMode(m) {
  state.fillMode = m;
  for (const b of document.querySelectorAll('[data-fill]')) { const on = +b.dataset.fill === m; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }
  requestDraw();
}
const cycleFillMode = () => setFillMode((state.fillMode + 1) % 3);
for (const b of document.querySelectorAll('[data-fill]')) b.onclick = () => { if (!mode3d) setFillMode(+b.dataset.fill); };
$('btnTop').onclick = () => setSide('top');
$('btnBottom').onclick = () => setSide('bottom');
$('btnMeasure').onclick = () => toggleMeasure();
$('btnClear').onclick = () => { clearSel(); if (state.measure) clearMeasurements(); };
$('chkLabels').onchange = e => { state.typeVis.refdes = state.typeVis.attr = e.target.checked; syncLayerChecks(); };
$('chkDim').onchange = e => { state.dimFar = e.target.checked; requestDraw(); };
$('chkMirror').onchange = e => { state.mirrorBottom = e.target.checked; setSide(view.side); };
$('chkLockRot').checked = rotLocked;
$('chkLockRot').onchange = e => setRotLock(e.target.checked);
$('chkLock3dRot').checked = rot3dLocked;
$('chkLock3dRot').onchange = e => set3dRotLock(e.target.checked);

// ---------- canvas interaction ----------
// One pointer path for mouse and touch. The mouse keeps its old behaviour:
// left-drag pans, click selects, wheel zooms. Touch adds a one-finger pan,
// two-finger pinch-zoom about the fingers, tap to select, double-tap to zoom
// to the selection and a long press for the right-click actions (removing
// panel marks, router slots and V-scores).
let drag = null;
const G = window.Gestures;
const ptrs = new Map();       // touch pointers only: id -> {x, y}
let pinchStart = null;        // {s, ox, oy, d, mx, my}
let wasPinch = false;
let pinchTapOK = false;       // a two-finger tap (no pinch, no pan) still pending
let pinchAt = 0;
let pinchIds = [];            // the two pointer ids that drive the pinch
let longPress = null;         // {x, y, timer, fired}
let touchDownAt = 0;
const TOUCH_SLOP = 10, LONG_PRESS_MS = 550;
const tapTracker = new G.TapTracker(450, 32);
// A flick keeps the board moving for a moment (touch only).
let glide = null;

function stopGlide() {
  if (glide) cancelAnimationFrame(glide.raf);
  glide = null;
}
function startGlide(vx, vy) {
  stopGlide();
  if (Math.hypot(vx, vy) < 0.12) return;
  let last = performance.now();
  const token = { raf: 0 };
  const step = t => {
    if (glide !== token) return;
    const dt = Math.min(48, Math.max(0, t - last));
    last = t;
    view.ox += vx * dt; view.oy += vy * dt;
    const decay = Math.pow(0.9, dt / 16.7);
    vx *= decay; vy *= decay;
    requestDraw();
    if (Math.hypot(vx, vy) < 0.02) { if (glide === token) glide = null; return; }
    token.raf = requestAnimationFrame(step);
  };
  glide = token;
  token.raf = requestAnimationFrame(step);
}

// The first two fingers down drive the pinch. A third finger is tracked (so
// lifting any finger does not lose it) but does not add a command of its own.
function pinchPair() {
  const e = [...ptrs.entries()].slice(0, 2);
  return e.length === 2 ? e : null;
}
function setPinchStart() {
  const e = pinchPair();
  if (!e) return;
  const [a, b] = [e[0][1], e[1][1]];
  pinchIds = [e[0][0], e[1][0]];
  pinchStart = { s: view.s, ox: view.ox, oy: view.oy, rot: view.rot || 0,
    d: G.distance(a, b), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, a: G.angleBetween(a, b) };
}
function pinchPairChanged() {
  const e = pinchPair();
  if (!e || pinchIds.length !== 2) return true;
  return e[0][0] !== pinchIds[0] || e[1][0] !== pinchIds[1];
}

function zoomRange() {
  const u = primaryUnitScale();
  return [0.05 / u, 5000 / u];
}
function cancelLongPress() {
  const l = longPress;
  if (l) clearTimeout(l.timer);
  longPress = null;
  return l;
}
function fireLongPress() {
  if (!longPress) return;
  longPress.fired = true;
  const { x, y } = longPress;
  // the finger is not dragging anything any more: it asked for the menu
  drag = markDrag = routeDrag = routeDraw = scoreDrag = tabDrag = null;
  cv.style.cursor = '';
  const r = cv.getBoundingClientRect();
  if (typeof boardContextAt === 'function') boardContextAt(r.left + x, r.top + y, x, y);
  if (navigator.vibrate) navigator.vibrate(12);
}

function canvasDown(e) {
  stopGlide();
  if (e.button === 0 && panelOn && D && !state.measure) {
    const m = panelMarkAt(...s2w(e.offsetX, e.offsetY));
    if (m) { markDrag = { id: m.id, x: e.offsetX, y: e.offsetY, moved: false }; return; }
    if (panelP && panelP.routes) {
      const [wx, wy] = s2w(e.offsetX, e.offsetY);
      if (e.shiftKey) { routeDraw = { x0: routeSnap(wx), y0: routeSnap(wy), x1: routeSnap(wx), y1: routeSnap(wy), x: e.offsetX, y: e.offsetY, moved: false }; return; }
      const end = routeEndAt(wx, wy);
      if (end) { routeDrag = { id: end.q.id, auto: end.q.auto, end: end.end, x: e.offsetX, y: e.offsetY, moved: false, at: [routeSnap(wx), routeSnap(wy)], orig: end.q.pts.slice(0, 4) }; return; }
      const q = panelRouteAt(wx, wy);
      if (q) { routeDrag = { id: q.id, auto: q.auto, x: e.offsetX, y: e.offsetY, moved: false, at: [routeSnap(wx), routeSnap(wy)], orig: q.pts.slice(0, 4) }; return; }
    }
    const v = panelScoreAt(...s2w(e.offsetX, e.offsetY));
    if (v) { scoreDrag = { anchor: v.anchor, x: e.offsetX, y: e.offsetY, moved: false }; return; }
    const t = panelTabAt(...s2w(e.offsetX, e.offsetY));
    if (t) { tabDrag = { id: t.id, x: e.offsetX, y: e.offsetY, moved: false }; return; }
    if (panelP && panelSettings.members.length) {
      const [wx, wy] = s2w(e.offsetX, e.offsetY);
      panelMemberDown(wx, wy, e.offsetX, e.offsetY);
    }
  }
  drag = { x: e.offsetX, y: e.offsetY, ox: view.ox, oy: view.oy, moved: false, btn: e.button, touch: e.pointerType !== 'mouse',
    lastX: e.offsetX, lastY: e.offsetY, lastT: performance.now(), vx: 0, vy: 0 };
}
function canvasUp(e, inside) {
  if (routeDraw) { routeDrawEnd(); return; }
  if (routeDrag) { routeDragEnd(); return; }
  if (scoreDrag) { scoreDragEnd(); return; }
  if (tabDrag) { tabDragEnd(); return; }
  if (markDrag) { markDrag = null; requestDraw(); return; }
  if (panelMemberDrag && panelMemberUp()) return;
  if (!drag) return;
  const d = drag; drag = null;
  if (d.moved || d.btn !== 0 || !D || !inside) return;
  const [wx, wy] = s2w(e.offsetX, e.offsetY);
  if (state.measure) { measClick(e); return; }
  const touch = e.pointerType !== 'mouse', px = touch ? 11 : 3;
  if (panelOn) { panelSelectAt(panelLocate(wx, wy), e, px); return; }
  // Prefer the inspected design; fall back to the other one. Alt+click prefers the other design.
  const other = otherVariant();
  const order = e.altKey && other ? [other, activeVariant] : [activeVariant, other].filter(Boolean);
  let h = null, hitId = null;
  for (const id of order) if ((h = hitTest(wx, wy, id, px))) { hitId = id; break; }
  if (h && hitId !== activeVariant) setActiveVariant(hitId);
  selectHit(h, e.ctrlKey);
}
// Select what a click hit, in 2D or 3D: a part, or an object and its net (Ctrl adds the net).
function selectHit(h, add) {
  if (!h) { clearSel(); return; }
  if (h.part) return selectPart(h.part.ref);
  const it = h.item;
  if (!add) state.hiNets.clear();
  const net = h.net || it.net;
  state.selItem = it; state.selNet = net; state.selPart = it.part || null;
  if (net) state.hiNets.add(net);
  showItem(it, net);
  requestDraw();
}
// A click on a panel board: primary boards keep the full item inspector; an
// added member design highlights its item and names the board and item.
function panelSelectAt(at, e, px = 3) {
  if (!at) { clearSel(); return; }
  state.selInst = at.i;
  const h = panelHit(at, px);
  if (!h) { clearSel(); return; }
  if (at.design === 'primary') { selectHit(h, e.ctrlKey); return; }
  if (!e.ctrlKey) state.hiNets.clear();
  state.selPart = null;
  const it = h.part ? (h.part.items.find(x => x.t !== 'text') || null) : h.item;
  state.selItem = it || null;
  state.selNet = h.part ? null : (h.net || (it && it.net) || null);
  if (state.selNet) state.hiNets.add(state.selNet);
  const what = h.part ? ('part ' + esc(h.part.ref || h.part.decal || '')) : (it ? esc(it.cls || it.t || 'item') : 'item');
  setInfo(`<div class="infoVariant">Board: ${esc(panelDesignTitle(at.design))} · copy ${at.i + 1} · ${what}</div>`);
  requestDraw();
}
function canvasMove(e) {
  if (!D) return;
  const [wx, wy] = s2w(e.offsetX, e.offsetY);
  $('stPos').textContent = `x: ${wx.toFixed(3)}  y: ${wy.toFixed(3)} ${D.unit}`;
  if (routeDraw) {
    if (!routeDraw.moved && Math.hypot(e.offsetX - routeDraw.x, e.offsetY - routeDraw.y) > 3) routeDraw.moved = true;
    if (routeDraw.moved) routeDrawMove(wx, wy);
    return;
  }
  if (routeDrag) {
    if (!routeDrag.moved && (routeDrag.end || !routeDrag.auto) && Math.hypot(e.offsetX - routeDrag.x, e.offsetY - routeDrag.y) > 3) routeDrag.moved = true;
    if (routeDrag.moved) routeDragMove(wx, wy);
    return;
  }
  if (scoreDrag) {
    if (!scoreDrag.moved && Math.hypot(e.offsetX - scoreDrag.x, e.offsetY - scoreDrag.y) > 3) scoreDrag.moved = true;
    if (scoreDrag.moved) scoreDragMove(wx, wy);
    return;
  }
  if (panelMemberDrag) {
    if (!panelMemberDrag.moved && Math.hypot(e.offsetX - panelMemberDrag.x, e.offsetY - panelMemberDrag.y) > 3) panelMemberDrag.moved = true;
    if (panelMemberDrag.moved) { panelMemberMove(wx, wy, e.offsetX, e.offsetY); return; }
  }
  if (tabDrag) {
    if (!tabDrag.moved && Math.hypot(e.offsetX - tabDrag.x, e.offsetY - tabDrag.y) > 3) tabDrag.moved = true;
    if (tabDrag.moved) tabDragMove(wx, wy);
    return;
  }
  if (markDrag) {
    if (!markDrag.moved && Math.hypot(e.offsetX - markDrag.x, e.offsetY - markDrag.y) > 3) markDrag.moved = true;
    if (markDrag.moved) markDragMove(wx, wy);
    return;
  }
  if (panelOn && !drag && !state.measure) {
    // what the pointer is over says what a click or drag does (tooltip + status hint)
    const tip = t => { if (cv.title !== t) { cv.title = t; syncHint(); } };
    const m = panelMarkAt(wx, wy), mid = m ? m.id : null;
    if (mid !== markHover) { markHover = mid; requestDraw(); }
    if (m) { cv.style.cursor = 'move'; tip((m.id[0] === 't' ? 'Tooling hole' : 'Fiducial') + ': drag to move it; right-click or long-press to remove it'); if (scoreHover) { scoreHover = null; requestDraw(); } return; }
    const rq = panelRouteAt(wx, wy), rid = rq ? rq.id : null;
    if (rid !== routeHover) { routeHover = rid; requestDraw(); }
    if (rq) {
      const end = routeEndAt(wx, wy);
      if (end) { cv.style.cursor = 'crosshair'; tip('Slot end: drag to extend or trim the router slot'); }
      else if (rq.auto) { cv.style.cursor = 'pointer'; tip(rq.off ? 'Removed router slot: click to put it back' : 'Router slot: drag an end to extend or trim it; click, right-click or long-press to remove it'); }
      else { cv.style.cursor = 'move'; tip('Your router slot: drag it to move it, drag an end to extend or trim it; right-click or long-press to remove it'); }
      if (scoreHover) { scoreHover = null; requestDraw(); }
      return;
    }
    const v = panelScoreAt(wx, wy), a = v ? v.anchor : null;
    cv.style.cursor = v ? (v.axis === 'x' ? 'col-resize' : 'row-resize') : '';
    if (a !== scoreHover) { scoreHover = a; requestDraw(); }
    if (v) tip(v.off ? 'Removed V-score: click to put it back' : 'V-score: click to remove it, drag to move it');
    else {
      const t = panelTabAt(wx, wy), tid = t ? t.id : null;
      if (t) cv.style.cursor = t.axis === 'y' ? 'row-resize' : 'col-resize';
      if (tid !== tabHover) { tabHover = tid; requestDraw(); }
      tip(t ? (t.off ? 'Removed tab: click to put it back' : 'Tab: click to remove it, drag to move it along the edge') : '');
    }
  }
  if (drag) {
    if (!drag.moved && Math.hypot(e.offsetX - drag.x, e.offsetY - drag.y) > (drag.touch ? TOUCH_SLOP : 3)) drag.moved = true;
    if (drag.moved) {
      const now = performance.now(), dt = now - drag.lastT;
      if (dt > 0 && dt < 90) {
        drag.vx = drag.vx * 0.65 + ((e.offsetX - drag.lastX) / dt) * 0.35;
        drag.vy = drag.vy * 0.65 + ((e.offsetY - drag.lastY) / dt) * 0.35;
      }
      drag.lastX = e.offsetX; drag.lastY = e.offsetY; drag.lastT = now;
      view.ox = drag.ox + e.offsetX - drag.x; view.oy = drag.oy + e.offsetY - drag.y; requestDraw();
    }
    return;
  }
  if (state.measure) measMove(e);
}
function canvasDoubleClick() {
  if (!D || state.measure) return;
  if (state.selItem && state.selNet && D.nets[state.selNet]) zoomTo(D.nets[state.selNet].bb, 5);
  else if (state.selPart) zoomTo(D.parts[state.selPart].bb, 12);
  else { view.rot = 0; fit(); }
}
cv.addEventListener('dblclick', () => canvasDoubleClick());
cv.addEventListener('wheel', e => {
  e.preventDefault();
  stopGlide();
  if (!D) return;
  const f = Math.pow(1.0015, -e.deltaY * (e.deltaMode === 1 ? 33 : 1));
  const unitScale = primaryUnitScale();
  const ns = Math.min(Math.max(view.s * f, 0.05 / unitScale), 5000 / unitScale), k = ns / view.s;
  view.ox = e.offsetX - (e.offsetX - view.ox) * k;
  view.oy = e.offsetY - (e.offsetY - view.oy) * k;
  view.s = ns;
  $('stZoom').textContent = `zoom ${(view.s).toFixed(1)} px/${D.unit}`;
  requestDraw();
}, { passive: false });
cv.addEventListener('pointerdown', e => {
  if (e.pointerType === 'mouse') { canvasDown(e); return; }
  e.preventDefault();
  ptrs.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
  try { cv.setPointerCapture(e.pointerId); } catch (err) { /* the pointer is already gone */ }
  cancelLongPress();
  if (ptrs.size === 1) {
    wasPinch = false;
    touchDownAt = performance.now();
    canvasDown(e);
    longPress = { x: e.offsetX, y: e.offsetY, fired: false, timer: setTimeout(fireLongPress, LONG_PRESS_MS) };
  } else if (ptrs.size >= 2) {
    // a second finger turns the stroke into a pinch; drop any one-finger action
    stopGlide();
    drag = markDrag = routeDrag = routeDraw = scoreDrag = tabDrag = null;
    tapTracker.reset();
    if (ptrs.size === 2) { pinchTapOK = true; pinchAt = performance.now(); }
    else pinchTapOK = false; // a third finger is not a two-finger tap
    if (!pinchStart || pinchPairChanged()) setPinchStart();
    wasPinch = true;
  }
});
cv.addEventListener('pointermove', e => {
  if (e.pointerType === 'mouse') { canvasMove(e); return; }
  if (!ptrs.has(e.pointerId)) return;
  ptrs.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
  if (longPress && Math.hypot(e.offsetX - longPress.x, e.offsetY - longPress.y) > TOUCH_SLOP) cancelLongPress();
  if (wasPinch && (!pinchStart || pinchPairChanged())) setPinchStart();
  if (ptrs.size >= 2 && pinchStart) {
    const [a, b] = [...ptrs.values()];
    const d = G.distance(a, b), mid = G.midpoint(a, b);
    const ang = G.angleBetween(a, b);
    if (Math.abs(d - pinchStart.d) > 8 || Math.hypot(mid[0] - pinchStart.mx, mid[1] - pinchStart.my) > 8 ||
        Math.abs(G.angleDelta(pinchStart.a, ang)) * Math.max(d, 1) / 2 > 8) pinchTapOK = false;
    let rot = pinchStart.rot + G.angleDelta(pinchStart.a, ang);
    rot = Math.atan2(Math.sin(rot), Math.cos(rot));
    if (rotLocked) rot = pinchStart.rot;
    const [min, max] = zoomRange();
    const v = G.pinchViewRot(pinchStart, [pinchStart.mx, pinchStart.my], mid, pinchStart.d, d, rot, min, max);
    view.s = v.s; view.rot = v.rot; view.ox = v.ox; view.oy = v.oy;
    if (D) $('stZoom').textContent = `zoom ${view.s.toFixed(1)} px/${D.unit}`;
    requestDraw();
    return;
  }
  canvasMove(e);
});
function endTouch(e) {
  if (!ptrs.has(e.pointerId)) return;
  ptrs.delete(e.pointerId);
  try { cv.releasePointerCapture(e.pointerId); } catch (err) { /* already released */ }
  if (ptrs.size >= 2) {
    // one of the first two fingers left while a third stayed down: rebase
    if (wasPinch && (!pinchStart || pinchPairChanged())) setPinchStart();
    return;
  }
  if (ptrs.size === 1 && wasPinch) {
    // one finger stays down after a pinch: carry on as a pan, not as a tap
    const [p] = [...ptrs.values()];
    pinchStart = null; pinchIds = [];
    drag = { x: p.x, y: p.y, ox: view.ox, oy: view.oy, moved: true, btn: 0, touch: true,
      lastX: p.x, lastY: p.y, lastT: performance.now(), vx: 0, vy: 0 };
    return;
  }
  if (ptrs.size) return;
  const lp = cancelLongPress();
  if (wasPinch) {
    const tap = pinchTapOK && performance.now() - pinchAt < 600;
    wasPinch = false; pinchStart = null; pinchIds = [];
    drag = markDrag = routeDrag = routeDraw = scoreDrag = tabDrag = null;
    if (tap) { view.rot = 0; fit(); }
    return;
  }
  if (lp && lp.fired) return; // the long press already did its work
  const d = drag;
  const tap = !(d && d.moved) && performance.now() - touchDownAt < 800;
  canvasUp(e, true);
  if (tap && tapTracker.tap(e.offsetX, e.offsetY)) { canvasDoubleClick(); tapTracker.reset(); }
  else if (d && d.moved && d.touch) startGlide(d.vx, d.vy);
}
window.addEventListener('pointerup', e => {
  if (e.pointerType === 'mouse') canvasUp(e, e.target === cv);
  else endTouch(e);
});
window.addEventListener('pointercancel', e => {
  if (e.pointerType === 'mouse') return;
  ptrs.delete(e.pointerId);
  cancelLongPress();
  if (ptrs.size >= 2) {
    wasPinch = true;
    if (!pinchStart || pinchPairChanged()) setPinchStart();
    drag = markDrag = routeDrag = routeDraw = scoreDrag = tabDrag = null;
    return;
  }
  if (ptrs.size === 1 && wasPinch) {
    const [p] = [...ptrs.values()];
    pinchStart = null; pinchIds = [];
    drag = { x: p.x, y: p.y, ox: view.ox, oy: view.oy, moved: true, btn: 0, touch: true,
      lastX: p.x, lastY: p.y, lastT: performance.now(), vx: 0, vy: 0 };
    return;
  }
  wasPinch = false; pinchStart = null; pinchIds = [];
  stopGlide();
  drag = markDrag = routeDrag = routeDraw = scoreDrag = tabDrag = null;
});
window.addEventListener('keydown', e => {
  if (window.BoardKeys && BoardKeys.blocked(e.target, document)) return;
  if (tabKeydown(e)) return;
  if (e.altKey || e.metaKey) return; // modified keys belong to the menu/browser, not to fit/flip/...
  const k = e.key.toLowerCase();
  if (mode3d) { // board3d.js has the 3D keys; Esc clears the selection, then leaves 3D
    if (k === '0') { resetView(); return; }
    if (k === 'escape' && !e.target.closest?.('dialog')) { if (!$('dlgColors').hidden) $('dlgColors').hidden = true; else if (state.selPart || state.selItem || state.hiNets.size) clearSel(); else set3D(false); }
    return;
  }
  if (k === 'f' && !e.ctrlKey) cycleFillMode();
  else if (k === 'h' || k === 'home') fit();
  else if (k === 'b') toggleFlip();
  else if (k === '0') resetView();
  else if (k === 'm') toggleMeasure();
  else if (k === 'l') { $('chkLabels').click(); }
  else if (k === 'c' && !e.ctrlKey) { $('btnColors').click(); }
  else if (state.measure && /^[1-4]$/.test(k)) setMeasMode(['pp', 'cc', 'ee', 'ce'][+k - 1]);
  else if (k === 'escape') { if (!$('dlgColors').hidden) $('dlgColors').hidden = true; else if (!$('dlgPanel').hidden) $('dlgPanel').hidden = true; else if (state.measure && meas.cur && !meas.cur.res) { meas.cur = null; updateMeasStatus(); requestDraw(); } else if (state.measure) toggleMeasure(false); else if (panelOn && !(state.selPart || state.selItem || state.hiNets.size)) setPanel(false); else clearSel(); }
  else if (k === '+' || k === '=' || k === '-') { const f = k === '-' ? 1 / 1.4 : 1.4; view.ox = view.W / 2 - (view.W / 2 - view.ox) * f; view.oy = view.H / 2 - (view.H / 2 - view.oy) * f; view.s *= f; requestDraw(); }
});

// ---------- drag & drop ----------
const dropEl = $('drop');
window.addEventListener('dragover', e => { e.preventDefault(); dropEl.style.display = 'flex'; dropEl.classList.add('drag'); });
window.addEventListener('dragleave', e => { if (!e.relatedTarget) { dropEl.classList.remove('drag'); if (D) dropEl.style.display = 'none'; } });
window.addEventListener('drop', e => trackWork(handleDrop(e)));
async function handleDrop(e) {
  e.preventDefault(); dropEl.classList.remove('drag'); if (D) dropEl.style.display = 'none';
  // entries must be taken synchronously, before the event's DataTransfer expires
  const entries = [...e.dataTransfer.items].map(it => it.kind === 'file' && it.webkitGetAsEntry ? it.webkitGetAsEntry() : null);
  const files = [...e.dataTransfer.files].filter((f, i) => !(entries[i] && entries[i].isDirectory));
  const dirs = entries.filter(en => en && en.isDirectory);
  const jobs = [];
  for (const d of dirs) {
    try { jobs.push({ name: d.name, files: await readImportFolder(d) }); }
    catch (err) { console.error(err); alert('Failed to read folder ' + d.name + ':\n' + err.message); return; }
  }
  await openFiles([...files, ...jobs], 'primary', { replace: false, ask: true });
}

window.addEventListener('resize', resize);
// Any layout change that resizes the board (panes shown when a design opens,
// ribbon or status bar height) re-sizes the canvas buffer, so it never stretches.
if (window.ResizeObserver) new ResizeObserver(() => { const r = cv.getBoundingClientRect(); if (Math.round(r.width) !== Math.round(view.W) || Math.round(r.height) !== Math.round(view.H)) resize(); }).observe(cv);
{ // draggable side-panel splitters; widths are remembered in this browser
  const PANEL_KEY = 'padsAsciiViewer.panelWidths.v1', MIN = 150, MIN_CANVAS = 200;
  let saved = {};
  saved = (typeof loadPrefSetting === 'function' ? loadPrefSetting(PANEL_KEY, {}) : {}) || {};
  const save = () => savePrefSetting(PANEL_KEY, JSON.stringify(saved));
  for (const [splitId, panelId, sign] of [['splitLeft', 'left', 1], ['splitRight', 'right', -1]]) {
    const panel = $(panelId), split = $(splitId);
    if (saved[panelId]) panel.style.width = saved[panelId] + 'px';
    split.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      e.preventDefault();
      try { split.setPointerCapture(e.pointerId); } catch (err) { /* no capture: the window still hears the moves */ }
      const x0 = e.clientX, w0 = panel.getBoundingClientRect().width;
      const other = $(panelId === 'left' ? 'right' : 'left').getBoundingClientRect().width;
      const max = Math.max(MIN, window.innerWidth - other - MIN_CANVAS - 10);
      split.classList.add('drag'); document.body.classList.add('resizing');
      const mv = ev => { panel.style.width = Math.round(Math.min(max, Math.max(MIN, w0 + sign * (ev.clientX - x0)))) + 'px'; resize(); };
      const up = () => {
        window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up);
        split.classList.remove('drag'); document.body.classList.remove('resizing');
        saved[panelId] = parseInt(panel.style.width, 10); save();
      };
      window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
    });
    split.addEventListener('dblclick', () => { panel.style.width = ''; delete saved[panelId]; save(); resize(); });
  }
}
// A touch screen has no wheel, right button or keyboard: say what it has.
const touchUI = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
if (touchUI) {
  $('help').textContent = 'Drag: pan · Flick: glide · Two fingers: pinch, pan and twist · Two-finger tap: fit upright · Tap: select · Double-tap: fit or zoom to · Long-press: panel menu';
  $('help3d').textContent = 'Drag: turn · Two fingers: pinch, pan and twist · Two-finger tap: home view · Tap: select · Double-tap: zoom to · Top-right axes: look along an axis';
}

// The status bar's hint follows the tool: it says what a click, drag or key
// does right now (RF pick, measuring, the panel item under the pointer, panel
// mode), and falls back to the general list. Cheap; the draw loop calls it.
const BASE_HINT = $('help').textContent;
function toolHint() {
  const pick = typeof window.simPickActive === 'function' && window.simPickActive();
  if (pick === 'region') return 'Drag: draw the RF area · Esc: cancel';
  if (pick) return 'Click copper to place ' + (pick === 'port2' ? 'P2' : 'P1') + ' · Esc: cancel';
  if (!D) return touchUI ? BASE_HINT : 'Open or drop a design to start';
  if (state.measure) {
    const alt = variants.comparison.model ? ' · Alt+click: the other design' : '';
    const how = meas.mode === 'pp' ? (meas.cur && !meas.cur.res ? 'Click the end point · Shift: H/V lock' : 'Click the start point · Shift: H/V lock')
      : (meas.cur && !meas.cur.res ? 'Click the second item' : 'Click the first item') + alt;
    return how + ' · 1–4: mode · ' + (meas.cur && !meas.cur.res ? 'Esc: cancel this one' : 'Esc or M: stop measuring');
  }
  if (panelOn) {
    if (cv.title) return cv.title;
    const parts = [touchUI ? 'Drag: pan' : 'Wheel: zoom · Drag: pan'];
    if (panelSettings.members && panelSettings.members.length) parts.push('Drag a board: move it');
    if (panelSettings.method === 'vcut') parts.push('Click a V-score: remove it, drag: move it');
    else parts.push('Shift+drag: draw a router slot', 'Click a tab: remove it');
    parts.push(touchUI ? 'Long-press: menu' : 'Right-click: menu', 'Esc: leave the panel');
    return parts.join(' · ');
  }
  if (touchUI) return BASE_HINT;
  return variants.comparison.model ? BASE_HINT : BASE_HINT.replace(' · Alt+click: select in other design', '');
}
function syncHint() {
  const el = $('help'), t = toolHint();
  if (el.textContent !== t) el.textContent = t;
}

// The same list, once, on a touch screen: the status line above is hidden on a
// phone, and a gesture nobody knows about does not exist.
const TOUCH_HINT_KEY = 'camview.touchHint.v1';
function touchHintSeen() {
  try { return !!localStorage.getItem(TOUCH_HINT_KEY); }
  catch (e) { if (typeof notePrefReadFailure === 'function') notePrefReadFailure(TOUCH_HINT_KEY, e); return true; }
}
if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches && !touchHintSeen()) {
  const hint = $('touchHint');
  if (hint) {
    hint.hidden = false;
    const hide = () => {
      hint.hidden = true;
      savePrefSetting(TOUCH_HINT_KEY, '1');
    };
    $('touchHintX').onclick = hide;
    setTimeout(hide, 14000);
  }
}
