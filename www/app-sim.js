'use strict';
// Simulation tab and report dialog (trace-sim.js does the physics).
// - Ribbon: Simulate -> dialog with the selected trace/net and stackup
// - Right-click a trace in 2D -> Simulate
// - Info panel links for traces and nets

const SIM_KEY = 'camview.sim.v1';
const SIM_DEFAULTS = {
  fab: 'jlcpcb', stackPref: {}, portZ: 50, targetZ: 50, tolPct: 10,
  fminMHz: 1, fmaxGHz: 3, points: 200, roughUm: 0,
};
let simSettings = Object.assign({}, SIM_DEFAULTS);
try { simSettings = Object.assign({}, SIM_DEFAULTS, JSON.parse(localStorage.getItem(SIM_KEY) || '{}') || {}); } catch (e) { /* storage unavailable */ }
function simSaveSettings() { try { localStorage.setItem(SIM_KEY, JSON.stringify(simSettings)); } catch (e) { /* storage unavailable */ } }

let simLast = null, simBusy = false;
let simTargets = [], simSelectedItem = null, simCtxTarget = null;

const simEsc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const simSf = (v, d = 3) => Number.isFinite(+v) ? (+v).toFixed(d) : '–';
const SIM_SEG_COLORS = ['#e5484d', '#3b82f6', '#22a06b', '#f59e0b', '#a855f7', '#14b8a6', '#ec4899', '#84cc16', '#f97316', '#60a5fa', '#eab308', '#8b5cf6'];
const simSegColor = i => SIM_SEG_COLORS[i % SIM_SEG_COLORS.length];
const simCopperCount = () => D ? (Object.values(D.layers).filter(l => l.copper && !l.pseudo).length || D.maxLayer || 1) : 1;

function simTraceLike(it) {
  return !!(it && it.t === 'poly' && it.pts && it.pts.length >= 4 && !it.fill && !it.neg && it.w > 0 &&
    D && D.layers && D.layers[it.L] && D.layers[it.L].copper && (!it.cls || /^(trace|line|copper)$/.test(it.cls)));
}

function updateSimRibbonNote() {
  const el = $('simTargetNote');
  if (!el) return;
  if (!D) { el.textContent = 'Open a design first.'; return; }
  const spec = simTargetSpec();
  if (spec && spec.net && D.nets && D.nets[spec.net]) el.textContent = 'Target: net ' + spec.net;
  else if (spec && spec.item && simTraceLike(spec.item)) el.textContent = 'Target: selected ' + (D.layers[spec.item.L] ? D.layers[spec.item.L].name : 'L' + spec.item.L) + ' trace, ' + fmt(spec.item.w * unitMM(D.units), 3) + ' mm';
  else el.textContent = 'Select a trace or net, then click Simulate…';
}

function simTargetSpec() {
  const item = state.selItem;
  const hi = state.hiNets ? [...state.hiNets] : [];
  const net = (item && item.net) || state.selNet || hi[0] || null;
  if (net && D.nets && D.nets[net]) return { net, item };
  if (item && simTraceLike(item)) return { item, onlyItem: true };
  return null;
}

function simListNetTargets() {
  if (!D) return [];
  const k = unitMM(D.units), map = new Map();
  for (const it of D.items) {
    if (!it.net || !simTraceLike(it)) continue;
    let e = map.get(it.net);
    if (!e) { e = { net: it.net, len: 0, layers: new Set() }; map.set(it.net, e); }
    let pts = it.pts, len = 0;
    for (let i = 0; i + 3 < pts.length; i += 2) len += Math.hypot(pts[i + 2] - pts[i], pts[i + 3] - pts[i + 1]) * k;
    e.len += len; e.layers.add(it.L);
  }
  return [...map.values()].sort((a, b) => natCmp(a.net, b.net));
}

function simFillFabs(selectedFab) {
  const sel = $('simFab');
  sel.innerHTML = Object.entries(Board3DStackup.FABS).map(([k, v]) => `<option value="${simEsc(k)}">${simEsc(v.name)}</option>`).join('');
  sel.value = Board3DStackup.FABS[selectedFab] ? selectedFab : 'generic';
  simFillStacks(sel.value, null);
}
function simFillStacks(fab, selectedId) {
  const sel = $('simStack'), n = simCopperCount(), all = Board3DStackup.presets(fab);
  const prefId = selectedId || (simSettings.stackPref || {})[fab + ':' + n];
  const def = all.find(s => s.id === prefId) || Board3DStackup.pick(fab, n);
  sel.innerHTML = '';
  const group = (label, list) => {
    if (!list.length) return;
    const g = document.createElement('optgroup'); g.label = label;
    for (const s of list) {
      const o = document.createElement('option'); o.value = s.id;
      o.textContent = s.name + (s.verified ? '' : ' · nominal');
      g.appendChild(o);
    }
    sel.appendChild(g);
  };
  if (!all.some(s => s.id === def.id)) group('For this board', [def]);
  group(`For this board (${n} copper layer${n === 1 ? '' : 's'})`, all.filter(s => s.copper === n));
  group('Other layer counts', all.filter(s => s.copper !== n));
  sel.value = def.id;
  simUpdateStackInfo();
}
function simSelectedStack() {
  const fab = $('simFab').value, id = $('simStack').value;
  return Board3DStackup.presets(fab).find(s => s.id === id) || Board3DStackup.pick(fab, simCopperCount());
}
function simUpdateStackInfo() {
  const s = simSelectedStack(), n = simCopperCount(), el = $('simStackInfo');
  const mismatch = s.copper !== n;
  el.className = 'sim-note' + (mismatch ? ' warn' : '');
  el.textContent = s.note + (mismatch ? ` This build has ${s.copper} copper layers; the design has ${n}.` : '');
}

function simBuildTargets(prefSpec) {
  if (!D) { simTargets = []; $('simTarget').innerHTML = '<option value="-1">No design open</option>'; return; }
  simTargets = [];
  const h = [];
  const item = state.selItem, netPref = prefSpec && prefSpec.net;
  const selectedOnly = prefSpec && prefSpec.onlyItem && prefSpec.item;
  if (selectedOnly || (item && simTraceLike(item))) {
    const it = selectedOnly || item;
    simTargets.push({ type: 'item', item: it, label: `Selected trace only (L${it.L}, ${simSf(it.w * unitMM(D.units), 3)} mm)` });
    h.push(`<option value="${simTargets.length - 1}">${simEsc(simTargets[simTargets.length - 1].label)}</option>`);
  }
  for (const n of simListNetTargets()) {
    simTargets.push({ type: 'net', net: n.net, label: `${n.net} — ${simSf(n.len, 1)} mm, ${n.layers.size} layer${n.layers.size > 1 ? 's' : ''}` });
    h.push(`<option value="${simTargets.length - 1}">${simEsc(simTargets[simTargets.length - 1].label)}</option>`);
  }
  if (!simTargets.length) h.push('<option value="-1">No routed traces found (pads/pours are not traces)</option>');
  $('simTarget').innerHTML = h.join('');
  // default: the net of the selection, else the single item
  let pick = 0;
  const wantNet = netPref || (item && item.net) || null;
  if (wantNet && !selectedOnly) {
    const i = simTargets.findIndex(t => t.type === 'net' && t.net === wantNet);
    if (i >= 0) pick = i;
  }
  $('simTarget').value = String(pick);
  simUpdateTargetInfo();
}
function simUpdateTargetInfo() {
  const el = $('simTargetInfo');
  const t = simTargets[+$('simTarget').value] || null;
  if (!t) { el.textContent = ''; return; }
  try {
    const p = TraceSim.collectPath(D, t.type === 'net' ? { net: t.net } : { item: t.item, onlyItem: true });
    const cols = [];
    for (const s of p.segments) {
      const last = cols[cols.length - 1];
      if (last && last.layer === s.layer && Math.abs(last.widthMm - s.widthMm) < 1e-6) last.lengthMm += s.lengthMm;
      else cols.push({ layer: s.layer, widthMm: s.widthMm, lengthMm: s.lengthMm });
    }
    const len = cols.reduce((a, s) => a + s.lengthMm, 0);
    const ws = [...new Set(p.segments.map(s => simSf(s.widthMm, 3) + ' mm'))].join(', ');
    el.textContent = `${cols.length} segment${cols.length > 1 ? 's' : ''}, ${simSf(len, 2)} mm, width ${ws}, layer${p.layers.length > 1 ? 's' : ''} ${p.layers.join(', ')}`;
  } catch (e) { el.textContent = e.message; }
}

function openSimDialog(target) {
  if (!D) { updateSimRibbonNote(); return; }
  simSelectedItem = (target && target.item) || state.selItem || null;
  // target select uses the live selection + any target passed in
  const tn = target && (target.net || (target.item && target.item.net));
  simFillFabs(simSettings.fab);
  const pref = target
    ? { net: tn, item: target.item || null, onlyItem: !!(target.item && !tn) }
    : (simTargetSpec() || {});
  simBuildTargets(pref);
  if (tn) {
    const i = simTargets.findIndex(t => t.type === 'net' && t.net === tn);
    if (i >= 0) { $('simTarget').value = String(i); simUpdateTargetInfo(); }
  }
  $('simPortZ').value = simSettings.portZ;
  $('simTargetZ').value = simSettings.targetZ;
  $('simTol').value = simSettings.tolPct;
  $('simFmin').value = simSettings.fminMHz;
  $('simFmax').value = simSettings.fmaxGHz;
  $('simPoints').value = simSettings.points;
  $('simRough').value = simSettings.roughUm;
  $('simMsg').textContent = '';
  $('simReport').innerHTML = '';
  simLast = null;
  for (const id of ['simExportS2p', 'simExportHtml', 'simExportPng', 'simPrint']) $(id).disabled = true;
  if (!$('simDialog').open) $('simDialog').showModal();
  $('simRun').focus();
}

// ---------- report ----------
function simReportBody(r, images) {
  const charts = images
    ? `<div class="sim-charts">${['sparam', 'loss', 'tdr', 'gd'].map(k => `<figure class="sim-chart-box"><img class="sim-chart-img" src="${images[k] || ''}" alt=""></figure>`).join('')}</div>`
    : `<div class="sim-charts">
      <figure class="sim-chart-box"><canvas class="sim-chart" data-chart="sparam"></canvas></figure>
      <figure class="sim-chart-box"><canvas class="sim-chart" data-chart="loss"></canvas></figure>
      <figure class="sim-chart-box"><canvas class="sim-chart" data-chart="tdr"></canvas></figure>
      <figure class="sim-chart-box"><canvas class="sim-chart" data-chart="gd"></canvas></figure>
    </div>`;
  const pathImage = images
    ? `<img class="sim-chart-img sim-path-img" src="${images.path || ''}" alt="Routed path segments">`
    : `<canvas class="sim-chart sim-path-chart" data-chart="path"></canvas>`;
  const sw = r.sweep;
  const il = r.insertionLossDb, rl = r.returnLossDb;
  const title = r.net ? (/^net\b/i.test(r.net) ? r.net : `Net ${r.net}`) : 'Selected trace';
  const checks = r.checks.map(c => `<li class="sim-check ${c.level}"><b>${simEsc(c.title)}</b> — ${simEsc(c.text)}</li>`).join('');
  const csRows = r.crossSections.map(c => `<tr><td>L${c.layer}</td><td>${simSf(c.widthMm, 3)}</td><td>${c.type}</td><td>${simSf(c.h ?? 0, 3)}</td><td>${simSf(c.er, 2)}</td><td>${simSf(c.tand, 4)}</td><td>${c.referenceLayer ? 'L' + c.referenceLayer : '—'}</td><td>${simSf(c.z0, 2)}</td><td>${simSf(c.epsEff, 3)}</td><td>${simSf(c.delayPsMm, 3)}</td><td>${simSf(c.lengthMm, 2)}</td></tr>`).join('');
  const segRows = r.segments.map((s, i) => {
    const c = r.crossSections.find(q => q.layer === s.layer && Math.abs(q.widthMm - s.widthMm) < 1e-4);
    return `<tr><td>${i + 1}</td><td><span class="sim-swatch" style="background:${simSegColor(i)}"></span></td><td>L${s.layer}</td><td>${simSf(s.widthMm, 3)}</td><td>${simSf(s.lengthMm, 2)}</td><td>${c ? simSf(c.z0, 2) : '—'}</td></tr>`;
  }).join('');
  const st = r.stackup;
  return `<div class="sim-report-body">
    <h2>${simEsc(title)} — transmission-line report</h2>
    <p class="sim-sub">${simEsc(st.name)}${st.verified ? ' (published build)' : ' (nominal build)'} · port ${simSf(r.portZ, 0)} Ω · sweep ${simSf(r.fmin / 1e6, 3)} MHz – ${simSf(r.fmax / 1e9, 3)} GHz (${r.points} points) · copper roughness ${simSf(r.roughUm, 1)} µm</p>
    <div class="sim-cards">
      <div class="sim-card"><b>${simSf(r.lengthMm, 2)} mm</b>routed length<small>${r.segments.length} segment${r.segments.length > 1 ? 's' : ''}, ${r.crossSections.length} cross-section${r.crossSections.length > 1 ? 's' : ''}</small></div>
      <div class="sim-card"><b>${simSf(r.crossSections[0] ? r.crossSections[0].z0 : 0, 1)} Ω</b>Z₀ (first section)<small>εeff ${simSf(r.epsEff, 3)}</small></div>
      <div class="sim-card"><b>${simSf(r.delayPs, 1)} ps</b>ideal delay<small>${simSf(r.lengthMm ? r.delayPs / r.lengthMm : 0, 3)} ps/mm</small></div>
      <div class="sim-card"><b>${simSf(il, 2)} dB</b>insertion loss @ ${simSf(r.fmax / 1e9, 2)} GHz<small>return loss ${simSf(rl, 1)} dB</small></div>
    </div>
    <ul class="sim-checks">${checks}</ul>
    <h3>Cross-sections</h3>
    <table class="sim-table"><thead><tr><th>Layer</th><th>Width mm</th><th>Type</th><th>h mm</th><th>εr</th><th>tanδ</th><th>Ref</th><th>Z₀ Ω</th><th>εeff</th><th>Delay ps/mm</th><th>Length mm</th></tr></thead><tbody>${csRows}</tbody></table>
    <h3>Path segments</h3>
    <table class="sim-table"><thead><tr><th>#</th><th>Colour</th><th>Layer</th><th>Width mm</th><th>Length mm</th><th>Z₀ Ω</th></tr></thead><tbody>${segRows}</tbody></table>
    <h3>Routed path</h3>${pathImage}
    <p class="sim-foot">Each colour is one path segment, matching the numbered rows above. Segments on different copper layers are overlaid; the shapes are the routed traces at their actual XY positions (not to exact visual scale).</p>
    <h3>Frequency response</h3>${charts}
    <p class="sim-foot">Loss at 1 GHz: conductor ${simSf(r.lossAt1GHz.cuDb, 2)} dB, dielectric ${simSf(r.lossAt1GHz.diDb, 2)} dB; at ${simSf(r.fmax / 1e9, 2)} GHz: conductor ${simSf(r.lossAtFmax.cuDb, 2)} dB, dielectric ${simSf(r.lossAtFmax.diDb, 2)} dB. 2D quasi-TEM field solve per unique cross-section, wideband Debye dielectric dispersion, Hammerstad copper roughness. Via barrels, via stubs, bends and pad discontinuities are not modelled in v1 (flagged above where relevant).</p>
    <p class="sim-foot">${simEsc(st.note || '')}</p>
  </div>`;
}

function simRenderReport() {
  const r = simLast;
  if (!r) return;
  $('simReport').innerHTML = simReportBody(r, null);
  const ctx = $('simReport');
  const imgs = {};
  for (const cv of ctx.querySelectorAll('canvas[data-chart]')) {
    simDrawChart(cv, r);
    imgs[cv.dataset.chart] = cv.toDataURL('image/png');
  }
  r._chartImgs = imgs;
}

// ---------- canvas charts ----------
function simChartFrame(cv, title, xLabel, yLabel, xmin, xmax, ymin, ymax, logX) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = Math.max(320, Math.round(cv.clientWidth || 760)), H = Math.max(190, Math.round(cv.clientHeight || 230));
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = '#14141c'; g.fillRect(0, 0, W, H);
  const L = 62, R = 14, T = 30, B = 38;
  const pw = W - L - R, ph = H - T - B;
  const xmap = logX
    ? v => L + (Math.log(v / xmin) / Math.log(xmax / xmin)) * pw
    : v => L + ((v - xmin) / (xmax - xmin)) * pw;
  const ymap = v => T + (1 - (v - ymin) / (ymax - ymin)) * ph;
  g.font = '11px Segoe UI, Arial, sans-serif';
  g.fillStyle = '#f0b429'; g.font = '600 13px Segoe UI, Arial, sans-serif'; g.fillText(title, L, 19);
  // horizontal grid + y labels
  g.font = '11px Segoe UI, Arial, sans-serif';
  for (let i = 0; i <= 4; i++) {
    const y = T + ph * i / 4, val = ymax - (ymax - ymin) * i / 4;
    g.strokeStyle = '#2d2d38'; g.lineWidth = 1; g.beginPath(); g.moveTo(L, y); g.lineTo(W - R, y); g.stroke();
    g.fillStyle = '#9aa0aa'; g.textAlign = 'right'; g.textBaseline = 'middle';
    g.fillText(simTick(val), L - 6, y);
  }
  // x ticks
  let ticks = [];
  if (logX) {
    for (let d = Math.floor(Math.log10(xmin)); d <= Math.ceil(Math.log10(xmax)); d++) for (const m of [1, 2, 5]) {
      const v = m * Math.pow(10, d); if (v >= xmin * 0.999 && v <= xmax * 1.001) ticks.push(v);
    }
    if (ticks.length > 6) {
      const step = Math.ceil(ticks.length / 6);
      ticks = ticks.filter((_, i) => i % step === 0);
    }
  } else for (let i = 0; i <= 4; i++) ticks.push(xmin + (xmax - xmin) * i / 4);
  g.strokeStyle = '#2d2d38';
  for (const v of ticks) {
    const x = xmap(v); g.beginPath(); g.moveTo(x, T); g.lineTo(x, T + ph); g.stroke();
    g.fillStyle = '#9aa0aa'; g.textAlign = 'center'; g.textBaseline = 'top';
    g.fillText(logX ? simTickHz(v) : simTick(v), x, T + ph + 6);
  }
  // axes
  g.strokeStyle = '#60606a'; g.lineWidth = 1; g.strokeRect(L, T, pw, ph);
  g.fillStyle = '#b9bdc4'; g.textAlign = 'center'; g.textBaseline = 'bottom';
  g.fillText(xLabel, L + pw / 2, H - 4);
  g.save(); g.translate(13, T + ph / 2); g.rotate(-Math.PI / 2); g.textBaseline = 'middle'; g.fillText(yLabel, 0, 0); g.restore();
  return { g, W, H, L, R, T, B, pw, ph, xmap, ymap, xmin, xmax, ymin, ymax, logX };
}
function simTick(v) {
  const a = Math.abs(v);
  if (a >= 1000) return v.toFixed(0);
  if (a >= 100) return v.toFixed(0);
  if (a >= 10) return v.toFixed(1);
  if (a >= 1) return v.toFixed(2);
  if (a === 0) return '0';
  return v.toPrecision(2);
}
function simTickHz(v) {
  if (v >= 1e9) return (v / 1e9).toPrecision(3) + ' GHz';
  if (v >= 1e6) return (v / 1e6).toPrecision(3) + ' MHz';
  if (v >= 1e3) return (v / 1e3).toPrecision(3) + ' kHz';
  return v.toFixed(0) + ' Hz';
}
function simDrawSeries(fr, series, zeroLine) {
  const { g, L, T, pw, ph, xmap, ymap } = fr;
  if (zeroLine !== undefined && zeroLine >= 0) {
    const y = ymap(zeroLine); g.strokeStyle = '#55505a'; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(L, y); g.lineTo(L + pw, y); g.stroke(); g.setLineDash([]);
  }
  g.font = '11px Segoe UI, Arial, sans-serif';
  const legendW = series.reduce((a, s) => a + (s.x.length ? 30 + g.measureText(s.name).width : 0), 0);
  let legendX = Math.max(L + 8, L + pw - legendW - 8);
  for (const s of series) {
    if (!s.x.length) continue;
    g.strokeStyle = s.color; g.lineWidth = s.width || 1.8; g.beginPath();
    let started = false;
    for (let i = 0; i < s.x.length; i++) {
      if (!Number.isFinite(s.x[i]) || !Number.isFinite(s.y[i])) continue;
      const x = xmap(s.x[i]), y = ymap(Math.max(fr.ymin, Math.min(fr.ymax, s.y[i])));
      if (!started) { g.moveTo(x, y); started = true; } else g.lineTo(x, y);
    }
    g.stroke();
    // legend
    g.strokeStyle = s.color; g.lineWidth = 2; g.beginPath(); g.moveTo(legendX, T - 8); g.lineTo(legendX + 16, T - 8); g.stroke();
    g.fillStyle = '#d7dae0'; g.textAlign = 'left'; g.textBaseline = 'middle'; g.font = '11px Segoe UI, Arial, sans-serif';
    g.fillText(s.name, legendX + 20, T - 8);
    legendX += 30 + g.measureText(s.name).width;
  }
}
function simRange(series, pad = 0.08) {
  let lo = Infinity, hi = -Infinity;
  for (const s of series) for (const v of s.y) if (Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  if (!Number.isFinite(lo)) return [0, 1];
  if (hi - lo < 1e-6) { hi += 1; lo -= 1; }
  const m = (hi - lo) * pad;
  return [lo - m, hi + m];
}
function simDrawPath(cv, r) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = Math.max(360, Math.round(cv.clientWidth || 900));
  const parts = [];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  r.segments.forEach((s, i) => {
    for (const pts of s.parts || []) {
      if (!pts || pts.length < 4) continue;
      for (let k = 0; k + 1 < pts.length; k += 2) {
        x0 = Math.min(x0, pts[k]); x1 = Math.max(x1, pts[k]);
        y0 = Math.min(y0, pts[k + 1]); y1 = Math.max(y1, pts[k + 1]);
      }
      parts.push({ i, pts });
    }
  });
  const bdx = Math.max(x1 - x0, 1e-6), bdy = Math.max(y1 - y0, 1e-6);
  const H = parts.length ? Math.max(230, Math.min(480, Math.round((W - 56) * bdy / bdx + 78))) : 260;
  cv.style.height = H + 'px';
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = '#14141c'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#f0b429'; g.font = '600 13px Segoe UI, Arial, sans-serif'; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  g.fillText('Routed path segments', 16, 22);
  g.fillStyle = '#9aa0aa'; g.font = '11px Segoe UI, Arial, sans-serif';
  g.fillText('Colours match the numbered table rows · all copper layers overlaid', 16, 39);
  if (!parts.length) {
    g.fillStyle = '#9aa0aa'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('No path geometry available.', W / 2, H / 2);
    return;
  }
  const padL = 28, padR = 28, padT = 54, padB = 24;
  const pw = W - padL - padR, ph = H - padT - padB;
  const dx = bdx, dy = bdy;
  const scale = Math.min(pw / dx, ph / dy);
  const mapX = x => padL + (pw - dx * scale) / 2 + (x - x0) * scale;
  const mapY = y => padT + (ph - dy * scale) / 2 + (y1 - y) * scale;
  // traces first
  for (const p of parts) {
    const s = r.segments[p.i];
    const pts = p.pts;
    g.strokeStyle = simSegColor(p.i);
    g.lineWidth = Math.max(3.5, Math.min(11, (s.widthMm || 0.2) * scale * 2));
    g.lineCap = 'round'; g.lineJoin = 'round';
    g.beginPath();
    g.moveTo(mapX(pts[0]), mapY(pts[1]));
    for (let k = 2; k + 1 < pts.length; k += 2) g.lineTo(mapX(pts[k]), mapY(pts[k + 1]));
    g.stroke();
  }
  // one label per segment at the midpoint of its longest piece
  const placed = [];
  r.segments.forEach((s, i) => {
    let best = null, bestLen = -1;
    for (const pts of s.parts || []) {
      if (!pts || pts.length < 4) continue;
      let len = 0, half = null;
      for (let k = 0; k + 3 < pts.length; k += 2) {
        const segLen = Math.hypot(pts[k + 2] - pts[k], pts[k + 3] - pts[k + 1]);
        len += segLen;
      }
      let acc = 0, mx = pts[0], my = pts[1];
      for (let k = 0; k + 3 < pts.length; k += 2) {
        const a = Math.hypot(pts[k + 2] - pts[k], pts[k + 3] - pts[k + 1]);
        if (acc + a >= len / 2 && a > 0) { const t = (len / 2 - acc) / a; mx = pts[k] + (pts[k + 2] - pts[k]) * t; my = pts[k + 1] + (pts[k + 3] - pts[k + 1]) * t; break; }
        acc += a;
      }
      if (len > bestLen) { bestLen = len; best = [mx, my]; }
    }
    if (!best) return;
    const txt = `#${i + 1} · L${s.layer} · ${simSf(s.widthMm, 3)} mm`;
    g.font = '600 11px Segoe UI, Arial, sans-serif';
    const tw = g.measureText(txt).width, bw = tw + 14, bh = 20;
    let lx = mapX(best[0]) - bw / 2, ly = mapY(best[1]) - bh / 2;
    lx = Math.max(4, Math.min(W - bw - 4, lx));
    ly = Math.max(padT, Math.min(H - bh - 4, ly));
    for (let tries = 0; tries < 6 && placed.some(q => lx < q.x + q.w + 3 && lx + bw + 3 > q.x && ly < q.y + q.h + 3 && ly + bh + 3 > q.y); tries++) {
      ly += bh + 4; if (ly > H - bh - 4) { ly = padT + (tries % 3) * (bh + 4); lx += 18; }
    }
    placed.push({ x: lx, y: ly, w: bw, h: bh });
    g.fillStyle = 'rgba(20,20,28,.92)';
    g.strokeStyle = simSegColor(i); g.lineWidth = 1.5;
    g.beginPath();
    if (g.roundRect) g.roundRect(lx, ly, bw, bh, 5); else g.rect(lx, ly, bw, bh);
    g.fill(); g.stroke();
    g.fillStyle = '#f2f2f2'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(txt, lx + bw / 2, ly + bh / 2 + 0.5);
  });
}
function simDrawChart(cv, r) {
  const sw = r.sweep, kind = cv.dataset.chart;
  const db = TraceSimLine.db;
  if (kind === 'path') {
    simDrawPath(cv, r);
  } else if (kind === 'sparam') {
    const s21 = sw.freq.map((_, i) => db(sw.s21r[i], sw.s21i[i]));
    const s11 = sw.freq.map((_, i) => Math.max(-80, db(sw.s11r[i], sw.s11i[i])));
    const ser = [{ name: '|S21| dB', color: '#4cc2ff', x: sw.freq, y: s21 }, { name: '|S11| dB', color: '#f0b429', x: sw.freq, y: s11 }];
    const [lo, hi] = simRange(ser, 0.05);
    const fr = simChartFrame(cv, 'S-parameters (50 Ω ports)', 'Frequency', 'dB', r.fmin, r.fmax, Math.min(lo, -1), Math.max(hi, 0), true);
    fr.ymin = Math.min(lo, -1); fr.ymax = Math.max(hi, 0);
    simDrawSeries(fr, ser);
  } else if (kind === 'loss') {
    const ser = [{ name: 'Conductor dB', color: '#ff9b6a', x: sw.freq, y: sw.lossCuDb }, { name: 'Dielectric dB', color: '#8bd450', x: sw.freq, y: sw.lossDiDb }];
    const [lo, hi] = simRange(ser, 0.08);
    const fr = simChartFrame(cv, 'Loss breakdown', 'Frequency', 'dB', r.fmin, r.fmax, 0, Math.max(hi, 0.1), true);
    fr.ymin = 0; fr.ymax = Math.max(hi, 0.1);
    simDrawSeries(fr, ser);
  } else if (kind === 'tdr') {
    const t = r.tdr;
    const maxD = Math.max(r.lengthMm * 1.25, 5);
    let n = 0; while (n < t.distanceMm.length && t.distanceMm[n] <= maxD) n++;
    n = Math.max(n, Math.min(t.distanceMm.length, 32));
    const x = t.distanceMm.slice(0, n), y = t.z.slice(0, n);
    const ser = [{ name: 'Z(t) Ω', color: '#c79bff', x, y }];
    const [lo, hi] = simRange(ser, 0.12);
    // include the port impedance in the range so a matched line reads as flat
    const lo2 = Math.min(lo, r.portZ * 0.9), hi2 = Math.max(hi, r.portZ * 1.1);
    const fr = simChartFrame(cv, 'TDR from S11', 'Distance mm', 'Ω', 0, Math.max(maxD, x[x.length - 1] || 1), lo2, hi2, false);
    fr.ymin = lo2; fr.ymax = hi2;
    simDrawSeries(fr, ser, r.portZ);
  } else {
    const ser = [{ name: 'Group delay ps', color: '#ffd166', x: sw.freq, y: sw.gdPs }];
    const [lo, hi] = simRange(ser, 0.1);
    const fr = simChartFrame(cv, 'Group delay (S21)', 'Frequency', 'ps', r.fmin, r.fmax, lo, hi, true);
    simDrawSeries(fr, ser);
  }
}

// ---------- run ----------
async function runSimulation() {
  if (simBusy) return;
  simLast = null;
  for (const id of ['simExportS2p', 'simExportHtml', 'simExportPng', 'simPrint']) $(id).disabled = true;
  $('simReport').innerHTML = '';
  const t = simTargets[+$('simTarget').value];
  if (!t) { $('simMsg').textContent = 'Select a net or trace to simulate.'; return; }
  const portZ = +$('simPortZ').value, targetZ = +$('simTargetZ').value, tolPct = +$('simTol').value;
  const fminMHz = +$('simFmin').value, fmaxGHz = +$('simFmax').value, points = +$('simPoints').value, roughUm = +$('simRough').value;
  if (!(portZ > 0)) { $('simMsg').textContent = 'Port impedance must be positive.'; return; }
  if (!(fmaxGHz > 0) || !(fminMHz > 0) || fminMHz / 1000 >= fmaxGHz) { $('simMsg').textContent = 'Frequency range must have fmax > fmin > 0.'; return; }
  if (!(points >= 2 && points <= 2000)) { $('simMsg').textContent = 'Sweep points must be between 2 and 2000.'; return; }
  if (!(roughUm >= 0)) { $('simMsg').textContent = 'Roughness must be 0 µm or more.'; return; }
  simSettings.portZ = portZ; simSettings.targetZ = targetZ; simSettings.tolPct = tolPct;
  simSettings.fminMHz = fminMHz; simSettings.fmaxGHz = fmaxGHz; simSettings.points = points; simSettings.roughUm = roughUm;
  simSaveSettings();
  const stack = simSelectedStack();
  simBusy = true;
  $('simRun').disabled = true;
  $('simMsg').textContent = 'Solving cross-section and sweeping ' + points + ' frequency points…';
  for (const id of ['simFab', 'simStack', 'simTarget']) $(id).disabled = true;
  await new Promise(resolve => { const done = () => setTimeout(resolve, 30); (window.requestAnimationFrame || setTimeout)(done); });
  const t0 = performance.now();
  try {
    const args = { model: D, stackup: stack, portZ, targetZ, tolerancePct: tolPct, fmin: fminMHz * 1e6, fmax: fmaxGHz * 1e9, points, roughUm };
    if (t.type === 'net') args.net = t.net; else { args.item = t.item; args.onlyItem = true; }
    const r = TraceSim.simulate(args);
    simLast = r;
    simRenderReport();
    $('simMsg').textContent = `Solved in ${Math.round(performance.now() - t0)} ms.`;
    for (const id of ['simExportS2p', 'simExportHtml', 'simExportPng', 'simPrint']) $(id).disabled = false;
  } catch (e) {
    console.error('Trace simulation failed:', e);
    $('simMsg').textContent = 'Simulation failed: ' + e.message;
  } finally {
    simBusy = false;
    $('simRun').disabled = false;
    for (const id of ['simFab', 'simStack', 'simTarget']) $(id).disabled = false;
  }
}

// ---------- exports ----------
function simFilename(ext) {
  const base = simLast && simLast.net ? simLast.net : 'trace';
  return String(base).replace(/[^\w.-]+/g, '_') + '-sim.' + ext;
}
function simDownload(filename, blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}
function simHtmlText(r, images) {
  const body = simReportBody(r, images);
  return '<!DOCTYPE html><html lang="en"><meta charset="utf-8"><title>' + simEsc((r.net ? 'Net ' + r.net : 'Trace') + ' simulation') + '</title>' +
    '<style>body{font:14px Arial,sans-serif;margin:24px;color:#e8e3d8;background:#14141c}h2{color:#f0b429}h3{margin-top:22px}table{border-collapse:collapse;width:100%;margin:8px 0}td,th{border:1px solid #555;padding:5px;text-align:left;font-size:13px}th{background:#252530}.sim-swatch{display:inline-block;width:12px;height:12px;border-radius:2px;vertical-align:middle}.sim-cards{display:flex;flex-wrap:wrap;gap:10px;margin:12px 0}.sim-card{flex:1 1 170px;border-left:5px solid #4cc2ff;background:#1f1f2b;padding:8px 10px}.sim-card b{display:block;font-size:22px}.sim-card small{display:block;color:#9aa0aa}.sim-checks{padding-left:22px}.sim-checks li{margin:5px 0}.sim-check.warn{color:#ffcf6a}.sim-check.ok{color:#8bd450}.sim-check.info{color:#9aa0aa}.sim-charts{display:flex;flex-direction:column;gap:16px;margin:10px 0}.sim-chart-img{width:100%;border:1px solid #3c3c3c;border-radius:4px}.sim-sub{color:#9aa0aa}.sim-note,.sim-foot{color:#9aa0aa;font-size:12px;line-height:1.5}figure{margin:0}</style>' +
    body + '</html>';
}
function simExportHtml() {
  if (!simLast || !simLast._chartImgs) return;
  simDownload(simFilename('html'), new Blob([simHtmlText(simLast, simLast._chartImgs)], { type: 'text/html;charset=utf-8' }));
}
function simPrintReport() {
  if (!simLast || !simLast._chartImgs) return;
  const w = window.open('', '_blank');
  if (!w) { $('simMsg').textContent = 'The browser blocked the print window; use Download HTML instead.'; return; }
  w.document.open(); w.document.write(simHtmlText(simLast, simLast._chartImgs)); w.document.close();
  setTimeout(() => { try { w.focus(); w.print(); } catch (e) { /* allow the user to print */ } }, 300);
}
function simExportPng() {
  if (!simLast) return;
  const r = simLast;
  const cvs = [...$('simReport').querySelectorAll('canvas[data-chart]')];
  if (!cvs.length) return;
  const W = 1200, pad = 34, head = 175, gap = 26;
  const chartW = W - 2 * pad;
  const heights = cvs.map(cv => Math.round(chartW * cv.height / Math.max(1, cv.width)));
  const H = head + heights.reduce((a, b) => a + b, 0) + (cvs.length - 1) * gap + 70;
  const out = document.createElement('canvas');
  const dpr = 1;
  out.width = Math.round(W * dpr); out.height = Math.round(H * dpr);
  const g = out.getContext('2d');
  g.fillStyle = '#14141c'; g.fillRect(0, 0, out.width, out.height);
  g.fillStyle = '#f0b429'; g.font = '600 26px Segoe UI, Arial, sans-serif';
  g.fillText((r.net ? 'Net ' + r.net : 'Trace') + ' — transmission-line report', pad, 48);
  g.fillStyle = '#9aa0aa'; g.font = '14px Segoe UI, Arial, sans-serif';
  const lines = [
    `${r.stackup.name}${r.stackup.verified ? ' (published build)' : ' (nominal build)'} · port ${simSf(r.portZ, 0)} Ω · ${simSf(r.fmin / 1e6, 3)} MHz – ${simSf(r.fmax / 1e9, 3)} GHz · roughness ${simSf(r.roughUm, 1)} µm`,
    `Length ${simSf(r.lengthMm, 2)} mm · ${r.segments.length} segments · Z₀ ${simSf(r.crossSections[0] ? r.crossSections[0].z0 : 0, 2)} Ω · εeff ${simSf(r.epsEff, 3)} · delay ${simSf(r.delayPs, 1)} ps`,
    `Insertion loss ${simSf(r.insertionLossDb, 2)} dB at ${simSf(r.fmax / 1e9, 2)} GHz (conductor ${simSf(r.lossAtFmax.cuDb, 2)} dB, dielectric ${simSf(r.lossAtFmax.diDb, 2)} dB), return loss ${simSf(r.returnLossDb, 1)} dB`,
  ];
  lines.forEach((s, i) => g.fillText(s, pad, 78 + i * 22));
  let y = head;
  for (let ci = 0; ci < cvs.length; ci++) {
    const cv = cvs[ci], h = heights[ci];
    g.drawImage(cv, pad, y, chartW, h);
    y += h + gap;
  }
  out.toBlob(b => { if (b) simDownload(simFilename('png'), b); }, 'image/png');
}

// ---------- wiring ----------
$('btnSimulate').addEventListener('click', () => openSimDialog());
$('simClose').addEventListener('click', () => $('simDialog').close());
$('simDialog').addEventListener('keydown', e => {
  if (e.key === 'Escape') { e.stopPropagation(); }
  if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA' && e.target.tagName !== 'BUTTON') { e.preventDefault(); runSimulation(); }
  e.stopPropagation();
});
$('simDialog').addEventListener('cancel', e => { e.stopPropagation(); });
$('simRun').addEventListener('click', runSimulation);
$('simFab').addEventListener('change', () => {
  simSettings.fab = $('simFab').value; simSaveSettings();
  simFillStacks(simSettings.fab, null);
});
$('simStack').addEventListener('change', () => {
  const fab = $('simFab').value, id = $('simStack').value, n = simCopperCount();
  simSettings.stackPref = Object.assign({}, simSettings.stackPref, { [fab + ':' + n]: id });
  simSaveSettings();
  simUpdateStackInfo();
});
$('simTarget').addEventListener('change', simUpdateTargetInfo);
for (const id of ['simPortZ', 'simTargetZ', 'simTol', 'simFmin', 'simFmax', 'simPoints', 'simRough']) $(id).addEventListener('change', () => {
  simSettings.portZ = +$('simPortZ').value; simSettings.targetZ = +$('simTargetZ').value; simSettings.tolPct = +$('simTol').value;
  simSettings.fminMHz = +$('simFmin').value; simSettings.fmaxGHz = +$('simFmax').value; simSettings.points = +$('simPoints').value; simSettings.roughUm = +$('simRough').value;
  simSaveSettings();
});
$('simExportS2p').addEventListener('click', () => {
  if (!simLast) return;
  simDownload(simFilename('s2p'), new Blob([TraceSim.touchstone(simLast)], { type: 'text/plain;charset=utf-8' }));
});
$('simExportHtml').addEventListener('click', simExportHtml);
$('simExportPng').addEventListener('click', simExportPng);
$('simPrint').addEventListener('click', simPrintReport);

// ribbon tab: refresh the target note
const simRibbonTab = document.querySelector('.rb-tab[data-rtab=simulate]');
if (simRibbonTab) simRibbonTab.addEventListener('click', updateSimRibbonNote);

// info panel links (added by app-ui.js showItem / showNet / clearSel)
$('info').addEventListener('click', e => {
  const a = e.target.closest('[data-sim]');
  if (!a || !D) return;
  e.preventDefault();
  const spec = simTargetSpec();
  openSimDialog(spec || {});
});

// right-click a trace (or its net) -> Simulate
function hideSimContext() { if ($('simCtx')) $('simCtx').hidden = true; simCtxTarget = null; }
function showSimContext(e, hit) {
  const menu = $('simCtx');
  if (!menu) return;
  const net = hit.net || (hit.item && hit.item.net) || null;
  simCtxTarget = { item: hit.item, net };
  const label = net ? 'Simulate net ' + net + '…' : 'Simulate this trace…';
  menu.querySelector('button').textContent = label;
  menu.hidden = false;
  const r = menu.getBoundingClientRect();
  menu.style.left = Math.min(e.clientX, innerWidth - r.width - 6) + 'px';
  menu.style.top = Math.min(e.clientY, innerHeight - r.height - 6) + 'px';
}
cv.addEventListener('contextmenu', e => {
  if (!D || mode3d || panelOn) { hideSimContext(); return; }
  const [wx, wy] = s2w(e.offsetX, e.offsetY);
  const h = hitTest(wx, wy, activeVariant, 4);
  if (h && h.item && (h.net || h.item.net || simTraceLike(h.item))) { e.preventDefault(); showSimContext(e, h); }
  else hideSimContext();
});
if ($('simCtx')) {
  $('simCtx').querySelector('button').addEventListener('click', () => {
    const t = simCtxTarget; hideSimContext();
    if (t) openSimDialog(t);
  });
}
document.addEventListener('pointerdown', e => { if (!e.target.closest('#simCtx')) hideSimContext(); }, true);
document.addEventListener('keydown', e => { if (e.key === 'Escape') hideSimContext(); });
$('btnNoburf').addEventListener('click', () => window.open('/noburf/', '_blank', 'noopener'));
$('simNoburf').addEventListener('click', () => window.open('/noburf/', '_blank', 'noopener'));
