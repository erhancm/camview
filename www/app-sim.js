'use strict';
// Simulation tab and report dialog (trace-sim.js does the physics).
// - Ribbon: Simulate -> dialog with the selected trace/net and stackup
// - Right-click a trace in 2D -> Simulate
// - Info panel links for traces and nets

const SIM_KEY = 'camview.sim.v1';
const SIM_DEFAULTS = {
  fab: 'jlcpcb', stackPref: {}, portZ: 50, targetZ: 50, tolPct: 10,
  fminMHz: 1, fmaxGHz: 3, points: 200, roughUm: 0,
  couplePair: false, coupleGapMm: 0.18, deembedMm: 0,
  s3d: { solver: 'auto', cellMm: 0.2, airXy: 6, airBelow: 12, airAbove: 20, accuracy: 'off', compare: true, energyDecayDb: 40, maxSteps: 20000, excite: 'all' },
  customStacks: [], ports: {},
};
let simSettings = Object.assign({}, SIM_DEFAULTS);
{
  const stored = (typeof loadPrefSetting === 'function' ? loadPrefSetting(SIM_KEY, {}) : {}) || {};
  simSettings = Object.assign({}, SIM_DEFAULTS, stored);
  simSettings.s3d = Object.assign({}, SIM_DEFAULTS.s3d, stored.s3d || {});
  simSettings.customStacks = Array.isArray(stored.customStacks) ? stored.customStacks : [];
  simSettings.ports = stored.ports && typeof stored.ports === 'object' ? stored.ports : {};
}
function simSaveSettings() { savePrefSetting(SIM_KEY, JSON.stringify(simSettings)); }

let simLast = null, simBusy = false;
let simTargets = [], simSelectedItem = null, simCtxTarget = null;
let simRegion = null; // { x0, y0, x1, y1 } mm — RF structure target (filters, antennas)
let simBatchRows = [], simBatchRunning = false, simBatchCancel = false, simBatchSortBy = 'net';

const simEsc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const simSf = (v, d = 3) => Number.isFinite(+v) ? (+v).toFixed(d) : '–';
const SIM_SEG_COLORS = ['#e5484d', '#3b82f6', '#22a06b', '#f59e0b', '#a855f7', '#14b8a6', '#ec4899', '#84cc16', '#f97316', '#60a5fa', '#eab308', '#8b5cf6'];
const simSegColor = i => SIM_SEG_COLORS[i % SIM_SEG_COLORS.length];
const simCopperCount = () => D ? (Object.values(D.layers).filter(l => l.copper && !l.pseudo).length || D.maxLayer || 1) : 1;

function simTraceLike(it) {
  return SimTargets.traceLike(D, it);
}

function updateSimRibbonNote() {
  const el = $('simTargetNote');
  if (!el) return;
  if (!D) { el.textContent = 'Open a design first.'; simUpdateStackNote(); return; }
  const spec = simTargetSpec();
  if (spec && spec.net && D.nets && D.nets[spec.net]) el.textContent = 'Target: net ' + spec.net;
  else if (spec && spec.item && simTraceLike(spec.item)) el.textContent = 'Target: selected ' + (D.layers[spec.item.L] ? D.layers[spec.item.L].name : 'L' + spec.item.L) + ' trace, ' + fmt(spec.item.w * unitMM(D.units), 3) + ' mm';
  else el.textContent = 'Select a trace or net, then click Simulate…';
  simUpdateStackNote();
}
function updateSimOptsNote() {
  const el = $('simOptsNote');
  if (!el) return;
  const parts = [
    `${simSf(simSettings.portZ, 0)} Ω port`,
    `${simSf(simSettings.fminMHz, 3)} MHz–${simSf(simSettings.fmaxGHz, 3)} GHz`,
    `${simSettings.points || 200} pts`,
    simSettings.couplePair ? `coupled pair, ${simSf(simSettings.coupleGapMm, 2)} mm gap` : 'single line',
  ];
  if (+simSettings.deembedMm > 0) parts.push(`de-embed ${simSf(simSettings.deembedMm, 2)} mm`);
  el.textContent = parts.join(' · ');
  simUpdateStackNote();
}
function simUpdateStackNote() {
  const el = $('simStackNote');
  if (!el) return;
  if (!D) { el.textContent = ''; return; }
  try {
    let stack = null, fabId = simSettings.fab || 'jlcpcb';
    if ($('simFab') && $('simStack')) { try { stack = simSelectedStack(); fabId = $('simFab').value || fabId; } catch (e) { stack = null; } }
    if (!stack) stack = Board3DStackup.pick(fabId, simCopperCount());
    const fab = Board3DStackup.FABS[fabId] || Board3DStackup.FABS.generic;
    el.textContent = (fab ? fab.name : fabId) + ' · ' + stack.name + (stack.verified ? '' : ' (nominal)');
  } catch (e) { el.textContent = ''; }
}

function sim3dRefreshNote() {
  if (typeof sim3dClearCache === 'function') sim3dClearCache();
  if (typeof sim3dUpdateNote === 'function') sim3dUpdateNote();
  if (typeof window.sim3dInputsChanged === 'function') window.sim3dInputsChanged();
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
  // Signal nets first, copper pours last, so a default pick is a real trace.
  return SimTargets.netTargets(D, unitMM(D.units))
    .sort((a, b) => (a.pour ? 1 : 0) - (b.pour ? 1 : 0) || natCmp(a.net, b.net));
}

function simFillFabs(selectedFab) {
  const sel = $('simFab');
  sel.innerHTML = Object.entries(Board3DStackup.FABS).map(([k, v]) => `<option value="${simEsc(k)}">${simEsc(v.name)}</option>`).join('');
  sel.value = Board3DStackup.FABS[selectedFab] ? selectedFab : 'generic';
  simFillStacks(sel.value, null);
  simUpdateStackNote();
}
function simCustomStacks(fab) {
  const list = Array.isArray(simSettings.customStacks) ? simSettings.customStacks : [];
  return list.filter(s => s && (!s.fab || s.fab === fab));
}
function simStackList(fab) {
  return simCustomStacks(fab).concat(Board3DStackup.presets(fab));
}
function simFillStacks(fab, selectedId) {
  const sel = $('simStack'), n = simCopperCount(), all = simStackList(fab);
  const prefId = selectedId || (simSettings.stackPref || {})[fab + ':' + n];
  const rfSingle = fab === 'rf' && n === 1;
  const def = all.find(s => s.id === prefId) || (rfSingle ? all[0] : Board3DStackup.pick(fab, n));
  sel.innerHTML = '';
  const group = (label, list) => {
    if (!list.length) return;
    const g = document.createElement('optgroup'); g.label = label;
    for (const s of list) {
      const o = document.createElement('option'); o.value = s.id;
      o.textContent = s.name + (/^custom-/.test(String(s.id)) ? ' · custom' : s.verified ? '' : ' · nominal');
      g.appendChild(o);
    }
    sel.appendChild(g);
  };
  const custom = all.filter(s => /^custom-/.test(String(s.id)));
  group('Custom', custom);
  if (!all.some(s => s.id === def.id)) group('For this board', [def]);
  if (rfSingle) group('RF laminate + bottom ground', all.filter(s => s.copper >= 2 && !/^custom-/.test(String(s.id))));
  else group(`For this board (${n} copper layer${n === 1 ? '' : 's'})`, all.filter(s => s.copper === n && !/^custom-/.test(String(s.id))));
  group('Other layer counts', all.filter(s => s.copper !== n && !/^custom-/.test(String(s.id))));
  sel.value = def.id;
  simUpdateStackInfo();
}
function simSelectedStack() {
  const fab = $('simFab').value, id = $('simStack').value;
  return simStackList(fab).find(s => s.id === id) || Board3DStackup.pick(fab, simCopperCount());
}
function simUpdateStackInfo() {
  const s = simSelectedStack(), n = simCopperCount(), el = $('simStackInfo'), tot = $('simStackTotal');
  if (!el) return;
  const mismatch = s.copper !== n;
  const total = Board3DStackup.total(s);
  el.className = 'sim-note' + (mismatch ? ' warn' : '');
  el.textContent = s.note + (mismatch
    ? (n === 1 && s.copper >= 2
      ? ` This Gerber has one copper layer: the build adds ${s.copper - 1} bottom ground plane${s.copper > 2 ? 's' : ''} for the 3D model.`
      : ` This build has ${s.copper} copper layers; the design has ${n}.`)
    : '');
  if (tot) tot.textContent = `${total.toFixed(2)} mm` + (s.mask ? ` + mask` : '');
  simRefreshPorts(false);
  simUpdateTopology();
  sim3dRefreshNote();
}

// ---------- manual ports (3D full-wave) ----------
let simPorts = null;
function simDesignCopperNums() {
  if (!D) return [];
  const nums = Object.values(D.layers || {}).filter(l => l && l.copper && !l.pseudo && Number.isFinite(+l.num))
    .map(l => +l.num).sort((a, b) => a - b);
  if (nums.length) return [...new Set(nums)];
  const n = simCopperCount();
  return Array.from({ length: n }, (_, i) => i + 1);
}
function simLayerName(num) {
  const l = D && D.layers && D.layers[num];
  return l && l.name ? `${num} ${l.name}` : 'L' + num;
}
function simStackToDesign(si, stackCu, maxL) {
  if (maxL <= 1) return 1;
  if (si === 1) return 1;
  if (si === stackCu) return maxL;
  return Math.min(Math.max(si, 2), Math.max(2, maxL - 1));
}
function simRefLayerDefault(layer, stack) {
  const stackCu = ((stack && stack.layers) || []).filter(l => l.kind === 'copper').length;
  const maxL = simCopperCount();
  if (stackCu < 2) return layer;
  if (maxL < 2) return 2; // single-layer Gerber: the build supplies the bottom ground
  let si;
  try { si = TraceSimNoburf.designToStackIndex(+layer, maxL, stackCu); } catch (e) { si = Math.min(Math.max(+layer, 1), stackCu); }
  let refSi = si === 1 ? 2 : si - 1;
  if (refSi === si) refSi = si === stackCu ? si - 1 : si + 1;
  return simStackToDesign(refSi, stackCu, maxL);
}
function simTargetKey() {
  const t = typeof simTargets !== 'undefined' && $('simTarget') ? simTargets[+$('simTarget').value] : null;
  if (!t) return '';
  if (t.type === 'region') return 'region:' + [t.region.x0, t.region.y0, t.region.x1, t.region.y1].map(v => (+v).toFixed(4)).join(':');
  return t.type === 'net' ? 'net:' + t.net : 'item:' + [t.item && t.item.L, t.item && t.item.w, t.item && t.item.pts && t.item.pts.length, t.item && t.item.pts && t.item.pts[0], t.item && t.item.pts && t.item.pts[1]].join(':');
}
function simAutoPorts(t, stack) {
  if (t.type === 'region') return simAutoRegionPorts(t, stack);
  const p = TraceSim.collectPath(D, t.type === 'net' ? { net: t.net } : { item: t.item, onlyItem: true });
  if (!p.segments.length) throw new Error('The target has no routed path to place ports on.');
  // Collect the endpoints of every routed piece. A simple line has two open
  // ends; a net with a via/branch loop can have more, and its first/last
  // segment ends may coincide. Choose the two farthest endpoints that only
  // appear once (the open ends), mirroring the NobuRF project builder.
  const ends = [];
  for (const seg of p.segments) {
    for (const part of seg.parts || []) {
      if (!part || part.length < 4) continue;
      ends.push({ x: +part[0], y: +part[1], layer: +seg.layer, part, fromEnd: false });
      ends.push({ x: +part[part.length - 2], y: +part[part.length - 1], layer: +seg.layer, part, fromEnd: true });
    }
  }
  if (!ends.length) throw new Error('The target has no routed endpoints to place ports on.');
  // Group coincident piece ends. A dense pour net can have thousands of open
  // ends, so a spatial grid replaces the all-clusters scan (which was O(n²) and
  // dominated the studio's open time). Tolerance stays 0.0001 mm.
  const clusters = [], grid = new Map(), cell = 2e-3;
  for (const e of ends) {
    const cx = Math.floor(e.x / cell), cy = Math.floor(e.y / cell);
    let c = null;
    for (let ix = cx - 1; ix <= cx + 1 && !c; ix++) for (let iy = cy - 1; iy <= cy + 1 && !c; iy++) {
      const list = grid.get(ix + ',' + iy);
      if (!list) continue;
      for (const q of list) if (Math.hypot(q.x - e.x, q.y - e.y) <= 1e-4) { c = q; break; }
    }
    if (!c) {
      c = { x: e.x, y: e.y, ends: [] };
      clusters.push(c);
      const key = cx + ',' + cy;
      let list = grid.get(key);
      if (!list) grid.set(key, list = []);
      list.push(c);
    }
    c.ends.push(e);
  }
  for (const c of clusters) {
    if (!c.ends.length) continue;
    let sx = 0, sy = 0;
    for (const e of c.ends) { sx += e.x; sy += e.y; }
    c.x = sx / c.ends.length; c.y = sy / c.ends.length;
  }
  let open = clusters.filter(c => c.ends.length === 1).map(c => c.ends[0]);
  if (open.length < 2) open = [ends[0], ends[ends.length - 1]];
  let e1 = open[0], e2 = open[open.length - 1], best = -1;
  for (let i = 0; i < open.length; i++) {
    for (let j = i + 1; j < open.length; j++) {
      const d = Math.hypot(open[i].x - open[j].x, open[i].y - open[j].y);
      if (d > best) { best = d; e1 = open[i]; e2 = open[j]; }
    }
  }
  const mk = e => ({
    auto: true, x: +(+e.x).toFixed(4), y: +(+e.y).toFixed(4),
    layer: +e.layer, ref: simRefLayerDefault(e.layer, stack), z: +(simSettings.portZ || 50),
  });
  return { key: simTargetKey(), stackId: stack.id, p1: mk(e1), p2: Object.assign(mk(e2), { enabled: true }) };
}

// Region targets have no routed path: suggest one port on the copper closest to
// the left edge of the area and one on the copper closest to the right edge.
function simRegionCopper(t) {
  if (typeof odbMaterializeCopper === 'function' && D) odbMaterializeCopper(D);
  const rg = t && t.region;
  if (!rg || !D) return [];
  const k = unitMM(D.units), eps = 1e-6;
  const x0 = Math.min(rg.x0, rg.x1), x1 = Math.max(rg.x0, rg.x1);
  const y0 = Math.min(rg.y0, rg.y1), y1 = Math.max(rg.y0, rg.y1);
  const out = [];
  for (const it of D.items || []) {
    if (!it || it.t !== 'poly' || it.neg || !it.pts || it.pts.length < 4) continue;
    const L = D.layers && D.layers[it.L];
    if (!L || !L.copper || L.pseudo) continue;
    const bb = it.bb;
    if (!Array.isArray(bb) || bb.length !== 4 || !bb.every(Number.isFinite)) continue;
    const bx0 = bb[0] * k, by0 = bb[1] * k, bx1 = bb[2] * k, by1 = bb[3] * k;
    if (bx1 < x0 - eps || bx0 > x1 + eps || by1 < y0 - eps || by0 > y1 + eps) continue;
    out.push(it);
  }
  return out;
}

// Bounding boxes for the copper inside a region, plus the design extent (board
// outline when known, else all copper). A reference plane spans the board, not
// just the drawn area, so the design extent tells it apart from signal islands
// even when the area is loose.
function simRegionPortBoxes(t) {
  const rg = t && t.region;
  if (!rg || !D) return null;
  const k = unitMM(D.units);
  const x0 = Math.min(rg.x0, rg.x1), x1 = Math.max(rg.x0, rg.x1);
  const y0 = Math.min(rg.y0, rg.y1), y1 = Math.max(rg.y0, rg.y1);
  const boxes = simRegionCopper(t).map(it => {
    const b = [it.bb[0] * k, it.bb[1] * k, it.bb[2] * k, it.bb[3] * k];
    const w = b[2] - b[0], h = b[3] - b[1];
    return { it, x0: b[0], y0: b[1], x1: b[2], y1: b[3], w, h, area: Math.max(0, w) * Math.max(0, h), layer: +it.L };
  });
  let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
  // The design bbox follows the board outline when the design has one, so a
  // stray copper artifact cannot make a ground plane look smaller than the board.
  if (Array.isArray(D.bb) && D.bb.length >= 4 && D.bb.slice(0, 4).every(Number.isFinite)) {
    bx0 = Math.min(D.bb[0], D.bb[2]) * k; bx1 = Math.max(D.bb[0], D.bb[2]) * k;
    by0 = Math.min(D.bb[1], D.bb[3]) * k; by1 = Math.max(D.bb[1], D.bb[3]) * k;
  } else {
    for (const it of D.items || []) {
      const L = D.layers && D.layers[it.L];
      if (!it || it.neg || !L || !L.copper || L.pseudo) continue;
      const bb = it.bb;
      if (!Array.isArray(bb) || bb.length !== 4 || !bb.every(Number.isFinite)) continue;
      bx0 = Math.min(bx0, bb[0] * k); by0 = Math.min(by0, bb[1] * k);
      bx1 = Math.max(bx1, bb[2] * k); by1 = Math.max(by1, bb[3] * k);
    }
  }
  return {
    rg: { x0, y0, x1, y1, w: Math.max(1e-6, x1 - x0), h: Math.max(1e-6, y1 - y0) },
    board: { w: bx1 - bx0, h: by1 - by0 },
    boxes,
  };
}

function simAutoRegionPorts(t, stack) {
  const rg = t.region;
  if (!rg) throw new Error('The RF area has no bounds.');
  const info = simRegionPortBoxes(t);
  const items = info ? info.boxes : [];
  if (!items.length) throw new Error('No copper found inside the RF area.');
  const eps = 1e-6;
  const covers = (b, w, h, frac) => w > eps && h > eps && b.w >= frac * w - eps && b.h >= frac * h - eps;
  // 1. Full-board planes (the usual L2 ground) are never port islands. A
  //    plane spans nearly the whole board in both axes; a patch that fills a
  //    tightly drawn area is caught only by the region test below, where its
  //    own layer can keep it.
  let pool = items.filter(b => !covers(b, info.board.w, info.board.h, 0.90));
  // 2. A region-filling pour is a plane unless it is the main copper on its
  //    layer and no comparable signal island sits beside it. This keeps a
  //    patch that fills a tightly drawn area, while a pour covering the area
  //    beside real signal copper is dropped.
  const layerMax = new Map();
  for (const b of pool) layerMax.set(b.layer, Math.max(layerMax.get(b.layer) || 0, b.area));
  const isRegionPlane = b => covers(b, info.rg.w, info.rg.h, 0.85);
  const nearSignal = pool.filter(b => !isRegionPlane(b));
  pool = pool.filter(b => {
    if (!isRegionPlane(b)) return true;
    if (b.area <= 0 || b.area < (layerMax.get(b.layer) || 0) - eps) return false;
    return !nearSignal.some(q => q !== b && q.area >= 0.25 * b.area - eps);
  });
  // 3. Ignore tiny islands (launch pads, via pads) relative to the largest
  //    remaining island on their own layer.
  const byLayer = new Map();
  for (const b of pool) {
    const list = byLayer.get(b.layer);
    if (list) list.push(b); else byLayer.set(b.layer, [b]);
  }
  let chosen = [], chosenMax = -1, chosenTotal = -1;
  for (const [layer, list] of [...byLayer.entries()].sort((a, b) => a[0] - b[0])) {
    const maxArea = Math.max(0, ...list.map(b => b.area));
    if (!(maxArea > 0)) continue;
    const main = list.filter(b => b.area >= 0.25 * maxArea - eps);
    const total = main.reduce((s, b) => s + b.area, 0);
    // The layer carrying the main structure wins; ties prefer more copper,
    // then the lower (outer) copper layer.
    if (maxArea > chosenMax + eps || (Math.abs(maxArea - chosenMax) <= eps && total > chosenTotal + eps)) {
      chosen = main; chosenMax = maxArea; chosenTotal = total;
    }
  }
  // 4. No clear signal layer (e.g. a ground pour sharing a layer with its
  //    traces): fall back to the previous behaviour, all copper in the middle
  //    band. P1/P2 can still be picked by hand.
  const R = info.rg;
  const midY = (R.y0 + R.y1) / 2;
  const middle = b => Math.abs((b.y0 + b.y1) / 2 - midY);
  let candidates = chosen;
  if (!candidates.length) {
    const band = items.filter(b => middle(b) <= R.h * 0.3);
    candidates = band.length ? band : items;
  }
  // Leftmost island and rightmost island; ties prefer the one nearest the
  // middle of the area so an array picks a central element.
  let left = null, right = null;
  for (const b of candidates) {
    if (!left || b.x0 < left.x0 - eps || (Math.abs(b.x0 - left.x0) <= eps && middle(b) < middle(left))) left = b;
    if (!right || b.x1 > right.x1 + eps || (Math.abs(b.x1 - right.x1) <= eps && middle(b) < middle(right))) right = b;
  }
  const edgeY = (it, xEdge) => {
    const kk = unitMM(D.units);
    const ys = [];
    const xs = [];
    for (let n = 0; n + 1 < it.pts.length; n += 2) {
      xs.push(it.pts[n] * kk); ys.push(it.pts[n + 1] * kk);
    }
    const span = Math.max(1e-6, Math.max(...xs) - Math.min(...xs));
    const near = [];
    for (let n = 0; n < xs.length; n++) if (Math.abs(xs[n] - xEdge) < 0.05 * span + 0.01) near.push(ys[n]);
    if (!near.length) return (Math.min(...ys) + Math.max(...ys)) / 2;
    return (Math.min(...near) + Math.max(...near)) / 2;
  };
  const mk = (b, side) => {
    const layer = b.layer;
    // sit a little inside the copper so the lumped port lands on a solid grid node
    const inset = Math.min(0.25, Math.max(0.05, b.w * 0.1));
    const x = side === 'left' ? Math.max(R.x0, b.x0 + inset) : Math.min(R.x1, b.x1 - inset);
    const y = edgeY(b.it, side === 'left' ? b.x0 : b.x1);
    return {
      auto: true, x: +x.toFixed(4), y: +y.toFixed(4),
      layer, ref: simRefLayerDefault(layer, stack), z: +(simSettings.portZ || 50),
      enabled: true,
    };
  };
  return { key: simTargetKey(), stackId: stack.id, p1: mk(left, 'left'), p2: mk(right, 'right') };
}
function simFillPortSelect(sel, value) {
  if (!sel) return;
  const nums = simDesignCopperNums();
  sel.innerHTML = nums.map(n => `<option value="${n}">${simEsc(simLayerName(n))}</option>`).join('');
  if (nums.includes(+value)) sel.value = String(value);
}
function simRenderPorts() {
  const fields = [['1', 'simP1'], ['2', 'simP2']];
  for (const [n, pre] of fields) {
    const p = simPorts && simPorts['p' + n];
    const mode = $(pre + 'Mode');
    if (mode) { mode.textContent = p ? (p.auto ? 'auto' : 'manual') : '–'; mode.className = 'sim-port-mode' + (p && !p.auto ? ' manual' : ''); }
    const setV = (id, v) => { const el = $(id); if (el && document.activeElement !== el) el.value = v; };
    setV(pre + 'X', p ? (+p.x).toFixed(3) : '');
    setV(pre + 'Y', p ? (+p.y).toFixed(3) : '');
    setV(pre + 'Z', p ? p.z : '');
    if (p) { simFillPortSelect($(pre + 'Layer'), p.layer); simFillPortSelect($(pre + 'Ref'), p.ref); }
    else { simFillPortSelect($(pre + 'Layer'), ''); simFillPortSelect($(pre + 'Ref'), ''); }
  }
  const on = $('simP2On');
  if (on) on.checked = !simPorts || simPorts.p2.enabled !== false;
  const note = $('simPortsNote');
  if (note) {
    if (!simPorts) note.textContent = '';
    else {
      const p1 = simPorts.p1, p2 = simPorts.p2;
      note.textContent = `P1 ${simLayerName(p1.layer)} → ref ${simLayerName(p1.ref)} (${p1.auto ? 'auto' : 'manual'}) · ` +
        `P2 ${p2.enabled === false ? 'off' : `${simLayerName(p2.layer)} → ref ${simLayerName(p2.ref)} (${p2.auto ? 'auto' : 'manual'})`}. ` +
        'Used by the 3D full-wave solve; 2D uses the routed path ends.';
    }
  }
}
function simRefreshPorts(force) {
  if (!D) { simPorts = null; simRenderPorts(); return; }
  const t = typeof simTargets !== 'undefined' && $('simTarget') ? simTargets[+$('simTarget').value] : null;
  if (!t) { simPorts = null; simRenderPorts(); return; }
  const stack = simSelectedStack();
  const key = simTargetKey();
  try {
    if (force || !simPorts || simPorts.key !== key) {
      const stored = simSettings.ports && simSettings.ports[key];
      simPorts = simAutoPorts(t, stack);
      if (stored && stored.p1 && stored.p2) {
        for (const id of ['p1', 'p2']) {
          if (!stored[id]) continue;
          const src = stored[id];
          simPorts[id] = Object.assign({}, simPorts[id], {
            auto: !!src.auto, x: +src.x, y: +src.y, layer: +src.layer, ref: +src.ref, z: +src.z,
            enabled: id === 'p2' ? src.enabled !== false : true,
          });
        }
      }
    } else {
      for (const id of ['p1', 'p2']) {
        if (simPorts[id].auto) simPorts[id].ref = simRefLayerDefault(simPorts[id].layer, stack);
      }
    }
    simPorts.stackId = stack.id;
  } catch (e) {
    simPorts = null;
  }
  simRenderPorts();
}
function simReadPortInputs(only) {
  if (!simPorts) return;
  for (const n of only ? [String(only)] : ['1', '2']) {
    const p = simPorts['p' + n];
    const num = (id) => { const el = $(id); return el ? +el.value : NaN; };
    if (!p) continue;
    p.x = num('simP' + n + 'X'); p.y = num('simP' + n + 'Y'); p.z = num('simP' + n + 'Z');
    p.layer = num('simP' + n + 'Layer'); p.ref = num('simP' + n + 'Ref');
    p.auto = false;
    if (n === '2') p.enabled = $('simP2On') ? $('simP2On').checked : true;
  }
  if (simSettings.ports) simSettings.ports[simPorts.key] = { p1: simPorts.p1, p2: simPorts.p2 };
  simSaveSettings();
  simRenderPorts();
  sim3dRefreshNote();
}
function simPortsAuto() {
  const t = typeof simTargets !== 'undefined' && $('simTarget') ? simTargets[+$('simTarget').value] : null;
  if (!D || !t) return;
  try { simPorts = simAutoPorts(t, simSelectedStack()); } catch (e) { simPorts = null; }
  if (simPorts && simSettings.ports) delete simSettings.ports[simPorts.key];
  simSaveSettings();
  simRenderPorts();
  sim3dRefreshNote();
}
function simPortsForBuild() {
  if (!simPorts) return null;
  const one = p => ({ x: +p.x, y: +p.y, layer: +p.layer, ref: +p.ref, z: +p.z || 50, enabled: p.enabled !== false, auto: !!p.auto });
  const out = [one(simPorts.p1)];
  if (simPorts.p2.enabled !== false) out.push(one(simPorts.p2));
  if (out.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.layer) || !Number.isFinite(p.ref))) return null;
  return out;
}

// Set one port from a board click (the region/port picker hands over snapped
// copper coordinates in mm).
function simSetPort(idx, pos) {
  if (!simPorts) return;
  const id = 'p' + idx;
  const p = simPorts[id];
  if (!p) return;
  const stack = simSelectedStack();
  const layer = Number.isFinite(+pos.layer) ? +pos.layer : p.layer;
  p.x = +(+pos.x).toFixed(4);
  p.y = +(+pos.y).toFixed(4);
  p.layer = layer;
  p.ref = simRefLayerDefault(layer, stack);
  p.auto = false;
  if (idx === 2) p.enabled = true;
  if (simSettings.ports) simSettings.ports[simPorts.key] = { p1: simPorts.p1, p2: simPorts.p2 };
  simSaveSettings();
  simRenderPorts();
  sim3dRefreshNote();
  const msg = $('simMsg');
  if (msg && $('simDialog') && $('simDialog').open) msg.textContent = `P${idx} set to (${p.x.toFixed(2)}, ${p.y.toFixed(2)}) mm on ${simLayerName(layer)}.`;
}

// ---------- topology & reference plane summary ----------
function simUpdateTopology() {
  const el = $('simTopologyNote');
  if (!el) return;
  const t = typeof simTargets !== 'undefined' && $('simTarget') ? simTargets[+$('simTarget').value] : null;
  if (!D || !t) { el.textContent = ''; return; }
  if (t.type === 'region') {
    try {
      const items = simRegionCopper(t);
      const layers = [...new Set(items.map(it => +it.L))].sort((a, b) => a - b);
      const r = t.region;
      const w = Math.abs(r.x1 - r.x0), h = Math.abs(r.y1 - r.y0);
      const stack = simSelectedStack();
      const stackCu = ((stack && stack.layers) || []).filter(l => l.kind === 'copper').length;
      el.textContent = `RF area ${simSf(w, 2)} × ${simSf(h, 2)} mm · ${items.length} copper item${items.length === 1 ? '' : 's'} on layer${layers.length === 1 ? '' : 's'} ${layers.map(simLayerName).join(', ')}` +
        (stackCu >= 2 ? ' · reference plane from the stackup' : ' · no reference plane in this stackup');
    } catch (e) { el.textContent = ''; }
    return;
  }
  try {
    const stack = simSelectedStack();
    const p = TraceSim.collectPath(D, t.type === 'net' ? { net: t.net } : { item: t.item, onlyItem: true });
    const layers = [...new Set(p.segments.map(s => s.layer))].sort((a, b) => a - b);
    const refs = new Set();
    for (const seg of p.segments) {
      try {
        const spec = TraceSim.layerSpec(stack, seg.layer, simCopperCount(), seg.widthMm);
        if (spec.referenceLayer) refs.add(spec.referenceLayer);
      } catch (e) { /* no reference in this build */ }
    }
    const splits = (p.warnings || []).filter(w => /separate copper chains/.test(w)).length;
    const len = p.segments.reduce((a, s) => a + s.lengthMm, 0);
    el.textContent = `${p.segments.length} segment${p.segments.length === 1 ? '' : 's'} · ${simSf(len, 1)} mm · signal layer${layers.length === 1 ? '' : 's'} ${layers.map(simLayerName).join(', ')}` +
      (refs.size ? ` · reference plane${refs.size === 1 ? '' : 's'} ${[...refs].sort((a, b) => a - b).map(simLayerName).join(', ')}` : ' · no reference plane in this stackup') +
      ` · ${p.itemCount} trace item${p.itemCount === 1 ? '' : 's'}` +
      (splits ? ` · ${splits} layer${splits === 1 ? '' : 's'} split into separate chains (net branched or drawn in pieces)` : ' · one chain per layer');
  } catch (e) { el.textContent = e.message || ''; }
}

// ---------- stackup editor ----------
let simStackEdit = null, simStackEditBase = null;
function ssGapCount(i) {
  const L = simStackEdit.layers;
  let a = i - 1; while (a >= 0 && L[a].kind !== 'copper') a--;
  let b = i + 1; while (b < L.length && L[b].kind !== 'copper') b++;
  return L.slice(a + 1, b).filter(l => l.kind !== 'copper').length;
}
function ssSummary() {
  if (!simStackEdit) return;
  const tot = Board3DStackup.total(simStackEdit);
  const el = $('ssSummary');
  if (el) el.textContent = `${simStackEdit.layers.filter(l => l.kind === 'copper').length} copper layers · laminate ${tot.toFixed(3)} mm` +
    (simStackEdit.mask ? ` (+ mask ${(2 * simStackEdit.mask.t).toFixed(3)} mm)` : '') +
    ' — thickness, material, Dk and Df are per layer; edits apply to 2D and 3D.';
}
function ssRender() {
  const tb = $('ssTable');
  if (!tb || !simStackEdit) return;
  const s = simStackEdit;
  const head = '<thead><tr><th></th><th>Layer</th><th>Material</th><th>t (mm)</th><th>Dk (εr)</th><th>Df (tanδ)</th><th></th></tr></thead>';
  const rows = s.layers.map((l, i) => {
    const cu = l.kind === 'copper';
    const kindColor = cu ? '#c9772e' : l.kind === 'core' ? '#3f6f8f' : '#4f7f5a';
    const mat = cu
      ? '<span class="ss-fixed">copper</span>'
      : `<input type="text" data-ss="${i}" data-f="material" value="${simEsc(l.material || l.kind)}" title="Substrate material name">`;
    const numInput = (f, v, step, extra = '') => `<input type="number" data-ss="${i}" data-f="${f}" value="${v}" step="${step}" min="0" ${extra}>`;
    const actions = cu ? '' : `<button type="button" class="ss-btn" data-ss-add="${i}" title="Add another dielectric layer here (mixed substrate)">+ layer</button>` +
      (ssGapCount(i) > 1 ? `<button type="button" class="ss-btn" data-ss-del="${i}" title="Remove this dielectric layer">remove</button>` : '');
    return `<tr class="${cu ? 'ss-copper' : 'ss-diel'}">` +
      `<td><span class="ss-sw" style="background:${kindColor}"></span></td>` +
      `<td>${simEsc(l.name || (cu ? 'L' + (l.index || '') : l.kind))}</td>` +
      `<td>${mat}</td>` +
      `<td>${numInput('t', (+l.t).toFixed(4), cu ? '0.0005' : '0.005')}</td>` +
      `<td>${cu ? '–' : numInput('er', l.er ?? 4.4, '0.01')}</td>` +
      `<td>${cu ? '–' : numInput('tand', l.tand ?? 0.02, '0.001')}</td>` +
      `<td class="ss-acts">${actions}</td></tr>`;
  }).join('');
  tb.innerHTML = head + `<tbody>${rows}</tbody>`;
  ssSummary();
}
function openSimStackEditor() {
  if (!D) return;
  const base = simSelectedStack();
  simStackEdit = JSON.parse(JSON.stringify(base));
  simStackEditBase = base;
  if (!Array.isArray(simStackEdit.layers) || !simStackEdit.layers.length) return;
  ssRender();
  if (!$('simStackDialog').open) $('simStackDialog').showModal();
}
function ssApplyEdit() {
  if (!simStackEdit) return;
  const out = JSON.parse(JSON.stringify(simStackEdit));
  const layers = out.layers;
  let ci = 0;
  for (const l of layers) if (l.kind === 'copper') { l.index = ++ci; }
  out.copper = ci;
  const total = Board3DStackup.total(out);
  const existing = /^custom-/.test(String(out.id || ''));
  out.id = existing ? out.id : 'custom-' + Date.now().toString(36);
  out.fab = $('simFab').value || out.fab;
  if (!existing) out.name = 'Custom — ' + (simStackEditBase.name || out.name || 'stackup');
  out.verified = false;
  out.thickness = Math.round((total + (out.mask ? 2 * out.mask.t : 0)) * 1000) / 1000;
  out.note = `Custom stackup: ${out.copper} copper layers, ${layers.length} layers, ${total.toFixed(2)} mm laminate. Per-layer substrate material, Dk and Df as edited in CAMView; accuracy depends on the values entered.`;
  const list = Array.isArray(simSettings.customStacks) ? simSettings.customStacks.slice() : [];
  const at = list.findIndex(x => x.id === out.id);
  if (at >= 0) list[at] = out; else list.push(out);
  simSettings.customStacks = list;
  simSettings.stackPref = Object.assign({}, simSettings.stackPref, { [out.fab + ':' + (out.copper || simCopperCount())]: out.id });
  simSaveSettings();
  if ($('simStackDialog').open) $('simStackDialog').close();
  simFillStacks(out.fab, out.id);
  simUpdateStackInfo();
  updateSimOptsNote();
  // When the editor was opened from the RF Studio ("Edit layers"), refresh the
  // open Studio stackup selector so it picks up the custom stack and re-solves.
  if (typeof window !== 'undefined' && typeof window.stRefreshStackup === 'function') window.stRefreshStackup(out.fab, out.id);
}
function ssWire() {
  const tb = $('ssTable');
  if (tb) {
    tb.addEventListener('input', e => {
      const t = e.target;
      if (t.dataset && t.dataset.ss !== undefined && t.dataset.f) {
        const i = +t.dataset.ss, f = t.dataset.f;
        const v = f === 'material' ? t.value : +t.value;
        if (f !== 'material' && !Number.isFinite(v)) return;
        if (simStackEdit && simStackEdit.layers[i]) {
          simStackEdit.layers[i][f] = v;
          ssSummary();
        }
      }
    });
    tb.addEventListener('click', e => {
      const add = e.target.closest('[data-ss-add]');
      const del = e.target.closest('[data-ss-del]');
      if (add && simStackEdit) {
        const i = +add.dataset.ssAdd, l = simStackEdit.layers[i];
        if (l && l.kind !== 'copper') {
          simStackEdit.layers.splice(i + 1, 0, { kind: l.kind, name: l.kind === 'core' ? 'Core' : 'Prepreg', t: 0.05, material: l.material || 'FR-4', er: l.er ?? 4.4, tand: l.tand ?? 0.02 });
          ssRender();
        }
      } else if (del && simStackEdit) {
        const i = +del.dataset.ssDel;
        if (ssGapCount(i) > 1) { simStackEdit.layers.splice(i, 1); ssRender(); }
      }
    });
  }
  const apply = $('ssApply'), cancel = $('ssCancel'), close = $('ssClose'), edit = $('simStackEdit');
  if (apply) apply.addEventListener('click', ssApplyEdit);
  if (cancel) cancel.addEventListener('click', () => $('simStackDialog').close());
  if (close) close.addEventListener('click', () => $('simStackDialog').close());
  if (edit) edit.addEventListener('click', openSimStackEditor);
  const dlg = $('simStackDialog');
  if (dlg) {
    dlg.addEventListener('cancel', e => e.stopPropagation());
    dlg.addEventListener('keydown', e => e.stopPropagation());
  }
}

function simBuildTargets(prefSpec) {
  if (!D) { simTargets = []; $('simTarget').innerHTML = '<option value="-1">No design open</option>'; return; }
  if (prefSpec && prefSpec.region) simRegion = {
    x0: Math.min(prefSpec.region.x0, prefSpec.region.x1), x1: Math.max(prefSpec.region.x0, prefSpec.region.x1),
    y0: Math.min(prefSpec.region.y0, prefSpec.region.y1), y1: Math.max(prefSpec.region.y0, prefSpec.region.y1),
  };
  if (prefSpec && prefSpec.clearRegion) simRegion = null;
  simTargets = [];
  const h = [];
  if (simRegion) {
    const r = simRegion;
    simTargets.push({ type: 'region', region: Object.assign({}, r), label: `RF area ${simSf(Math.abs(r.x1 - r.x0), 2)} × ${simSf(Math.abs(r.y1 - r.y0), 2)} mm` });
    h.push(`<option value="${simTargets.length - 1}">${simEsc(simTargets[simTargets.length - 1].label)}</option>`);
  }
  const item = state.selItem, netPref = prefSpec && prefSpec.net;
  const selectedOnly = prefSpec && prefSpec.onlyItem && prefSpec.item;
  if (selectedOnly || (item && simTraceLike(item))) {
    const it = selectedOnly || item;
    simTargets.push({ type: 'item', item: it, label: `Selected trace only (L${it.L}, ${simSf(it.w * unitMM(D.units), 3)} mm)` });
    h.push(`<option value="${simTargets.length - 1}">${simEsc(simTargets[simTargets.length - 1].label)}</option>`);
  }
  for (const n of simListNetTargets()) {
    const label = `${n.net} — ${simSf(n.len, 1)} mm, ${n.layers.size} layer${n.layers.size > 1 ? 's' : ''}${n.pour ? ' · pour' : ''}`;
    simTargets.push({ type: 'net', net: n.net, label, pour: !!n.pour, pieces: n.pieces, lenMm: n.len });
    h.push(`<option value="${simTargets.length - 1}">${simEsc(simTargets[simTargets.length - 1].label)}</option>`);
  }
  if (!simTargets.length) h.push('<option value="-1">No routed traces found (use RF area for pads/pours/filters)</option>');
  $('simTarget').innerHTML = h.join('');
  // default: the net of the selection, else the single item
  let pick = 0;
  if (simRegion && prefSpec && prefSpec.region) pick = 0;
  const wantNet = netPref || (item && item.net) || null;
  if (!(simRegion && prefSpec && prefSpec.region) && wantNet && !selectedOnly) {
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
  if (t.type === 'region') {
    const r = t.region;
    el.textContent = `Region ${simSf(Math.min(r.x0, r.x1), 2)}–${simSf(Math.max(r.x0, r.x1), 2)} mm × ${simSf(Math.min(r.y0, r.y1), 2)}–${simSf(Math.max(r.y0, r.y1), 2)} mm — all copper inside the box is modelled, including floating metal`;
    if ($('simRun')) { $('simRun').disabled = true; $('simRun').title = 'The 2D path solver needs a routed trace; use the 3D full-wave tab for an RF area.'; }
    simRefreshPorts(false);
    simUpdateTopology();
    sim3dRefreshNote();
    return;
  }
  if (t.type === 'net' && t.pour) {
    el.textContent = `${t.net} is a copper pour (${t.pieces} hatch segments, ${simSf(t.lenMm / 1000, 1)} m of strokes). A single-line transmission-line model does not apply — pick a signal net, or model the area in 3D full-wave.`;
    if ($('simRun')) { $('simRun').disabled = true; $('simRun').title = 'A copper pour is not a single transmission line; pick a signal net or use the 3D full-wave tab.'; }
    simRefreshPorts(false);
    simUpdateTopology();
    sim3dRefreshNote();
    return;
  }
  if ($('simRun')) { $('simRun').disabled = false; $('simRun').title = ''; }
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
  simRefreshPorts(false);
  simUpdateTopology();
  sim3dRefreshNote();
}

function openSimDialog(target) {
  if (!D) { updateSimRibbonNote(); return; }
  simSelectedItem = (target && target.item) || state.selItem || null;
  // target select uses the live selection + any target passed in
  const tn = target && (target.net || (target.item && target.item.net));
  // A single-layer Gerber needs a build with a bottom reference plane for the
  // 3D model; default to the RF laminate presets unless the user picked a fab.
  const fabDefault = simCopperCount() === 1 && simSettings.fab === 'jlcpcb' ? 'rf' : simSettings.fab;
  simFillFabs(fabDefault);
  const pref = target && target.region
    ? { region: target.region, clearRegion: false }
    : target
      ? { net: tn, item: target.item || null, onlyItem: !!(target.item && !tn), clearRegion: !simRegion }
      : Object.assign({}, simTargetSpec() || {}, { clearRegion: false });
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
  $('simCouple').checked = !!simSettings.couplePair;
  $('simGap').value = simSettings.coupleGapMm;
  $('simGap').disabled = !$('simCouple').checked;
  $('simDeembed').value = simSettings.deembedMm;
  $('simMsg').textContent = '';
  $('simReport').innerHTML = '<div id="simPlaceholder" class="sim-placeholder"><b>No 2D result yet.</b> Pick a target and press <i>Run 2D analysis</i> — or open the <i>3D full-wave</i> tab to run a full-wave solve on the same target and stackup.</div>';
  simLast = null;
  simActiveTab = 'summary';
  for (const id of ['simExportS2p', 'simExportHtml', 'simExportPng', 'simPrint']) $(id).disabled = true;
  if (!simBatchRunning) $('simBatchPanel').hidden = true;
  updateSimOptsNote();
  if (typeof sim3dSyncSettings === 'function') sim3dSyncSettings();
  simRefreshPorts(false);
  simUpdateTopology();
  simUpdateVerdict();
  const curTarget = simTargets[+$('simTarget').value];
  simShowTab(curTarget && curTarget.type === 'region' ? 'fullwave' : 'summary');
  if (!$('simDialog').open) $('simDialog').showModal();
  const side = document.querySelector('#simDialog .sim-side');
  if (side) side.scrollTop = 0;
  $('simTarget').focus();
}

// ---------- report ----------
function simChartKeys(r) {
  const keys = ['sparam', 'smith', 'loss', 'tdr', 'gd'];
  const cp = r && r.coupling;
  if (cp && Array.isArray(cp.freq) && cp.freq.length) keys.push('xtalk');
  return keys;
}
function simChartLabel(r, k) {
  if (k === 'path') return typeof SimAltText !== 'undefined' ? SimAltText.path2d(r) : 'Routed path segments';
  return typeof SimAltText !== 'undefined' ? SimAltText.sweep2d(r, k) : 'Transmission-line result chart';
}
function simReportBody(r, images) {
  const chartKeys = simChartKeys(r);
  const hasXt = chartKeys.includes('xtalk');
  const label = k => simEsc(simChartLabel(r, k));
  const box = k => images
    ? `<figure class="sim-chart-box"><img class="sim-chart-img" src="${images[k] || ''}" alt="${label(k)}"></figure>`
    : `<figure class="sim-chart-box"><canvas class="sim-chart" data-chart="${k}" role="img" aria-label="${label(k)}"></canvas></figure>`;
  const grid = keys => `<div class="sim-charts">${keys.map(box).join('')}</div>`;
  const pathImage = images
    ? `<img class="sim-chart-img sim-path-img" src="${images.path || ''}" alt="${label('path')}">`
    : `<canvas class="sim-chart sim-path-chart" data-chart="path" role="img" aria-label="${label('path')}"></canvas>`;
  const il = r.insertionLossDb, rl = r.returnLossDb;
  const title = r.net ? (/^net\b/i.test(r.net) ? r.net : `Net ${r.net}`) : 'Selected trace';
  const checks = (r.checks || []).map(c => `<li class="sim-check ${c.level}"><b>${simEsc(c.title)}</b> — ${simEsc(c.text)}</li>`).join('');
  const fminGHz = r.fmin / 1e9, fmaxGHz = r.fmax / 1e9;

  // model validity banner
  const val = r.validity;
  let validityHtml = '';
  if (val) {
    const fv = +val.fValidGHz;
    const hasFv = Number.isFinite(fv) && fv > 0;
    const over = hasFv && fmaxGHz > fv + 1e-9;
    const bad = over || val.valid === false;
    const head = hasFv ? `Quasi-TEM model valid to ${simSf(fv, 2)} GHz` : 'Quasi-TEM model validity';
    let txt = '';
    if (over) txt += ` — the sweep to ${simSf(fmaxGHz, 2)} GHz exceeds that; treat results above ${simSf(fv, 2)} GHz as indicative.`;
    if (val.valid === false) txt += ' The solver flagged this result as outside the model validity range.';
    if (val.note) txt += ' ' + val.note;
    validityHtml = `<div class="sim-note" style="border-left:5px solid ${bad ? '#ffcf6a' : '#8bd450'};background:#1f1f2b;padding:8px 10px;margin:8px 0;color:${bad ? '#ffcf6a' : '#c9d6c2'}"><b>${head}</b>${simEsc(txt)}</div>`;
  }

  // differential / coupling
  const cp = r.coupling;
  let couplingHtml = '';
  if (cp) {
    couplingHtml = `<h3>Differential / coupling</h3>
    <p class="sim-sub">Edge-coupled pair at ${simSf(cp.gapMm, 2)} mm gap${cp.zDiff !== undefined && cp.zCommon !== undefined ? ` · Zdiff ${simSf(cp.zDiff, 1)} Ω · Zcommon ${simSf(cp.zCommon, 1)} Ω` : ''}${cp.kCoupling !== undefined ? ` · coupling k ${simSf(cp.kCoupling, 3)}` : ''}${hasXt ? ' · NEXT / FEXT vs frequency in the crosstalk chart' : ''}.</p>
    <div class="sim-cards">
      <div class="sim-card" style="border-left-color:#c79bff"><b>${simSf(cp.zDiff, 1)} Ω</b>Z diff<small>gap ${simSf(cp.gapMm, 2)} mm</small></div>
      <div class="sim-card" style="border-left-color:#4cc2ff"><b>${simSf(cp.zCommon, 1)} Ω</b>Z common<small>both lines driven</small></div>
      <div class="sim-card" style="border-left-color:#f0b429"><b>${simSf(cp.kCoupling, 3)}</b>coupling k<small>${cp.kCoupling > 0.2 ? 'strong coupling' : 'weak coupling'}</small></div>
    </div>`;
  }

  // vias
  const vias = Array.isArray(r.vias) ? r.vias : [];
  let viasHtml = '';
  if (vias.length) {
    const rows = vias.map(v => {
      const res = +v.resonanceGHz;
      const inBand = Number.isFinite(res) && res >= fminGHz && res <= fmaxGHz;
      return `<tr${inBand ? ' style="color:#ffcf6a"' : ''}><td>${simSf(v.drillMm, 2)}</td><td>${simSf(v.lengthMm, 2)}</td><td>${simSf(v.stubMm, 2)}</td><td>${simSf(res, 2)}${inBand ? ' ⚠ in band' : ''}</td><td>${simSf(v.lossAtFmaxDb, 2)}</td></tr>`;
    }).join('');
    viasHtml = `<h3>Vias</h3>
    <table class="sim-table"><thead><tr><th>Drill mm</th><th>Length mm</th><th>Stub mm</th><th>Resonance GHz</th><th>Loss @ fmax dB</th></tr></thead><tbody>${rows}</tbody></table>`;
  }

  // discontinuities
  const disc = Array.isArray(r.discontinuities) ? r.discontinuities : [];
  let discHtml = '';
  if (disc.length) {
    const rows = disc.map(d => `<tr><td>${simEsc(d.kind || '—')}</td><td>${simEsc(d.label || '—')}</td><td>${simSf(d.atMm, 2)}</td><td>${simEsc(d.note || d.text || d.detail || '')}</td></tr>`).join('');
    discHtml = `<h3>Discontinuities</h3>
    <table class="sim-table"><thead><tr><th>Kind</th><th>Label</th><th>At mm</th><th>Note</th></tr></thead><tbody>${rows}</tbody></table>`;
  }

  const deembedHtml = +r.deembedMm > 0
    ? `<p class="sim-note">De-embedded ${simSf(r.deembedMm, 2)} mm of launch / lead length from the solved path.</p>` : '';
  const csRows = r.crossSections.map(c => `<tr><td>L${c.layer}</td><td>${simSf(c.widthMm, 3)}</td><td>${c.type}</td><td>${simSf(c.h ?? 0, 3)}</td><td>${simSf(c.er, 2)}</td><td>${simSf(c.tand, 4)}</td><td>${c.referenceLayer ? 'L' + c.referenceLayer : '—'}</td><td>${simSf(c.z0, 2)}</td><td>${simSf(c.epsEff, 3)}</td><td>${simSf(c.delayPsMm, 3)}</td><td>${simSf(c.lengthMm, 2)}</td></tr>`).join('');
  const segRows = r.segments.map((s, i) => {
    const c = r.crossSections.find(q => q.layer === s.layer && Math.abs(q.widthMm - s.widthMm) < 1e-4);
    return `<tr><td>${i + 1}</td><td><span class="sim-swatch" style="background:${simSegColor(i)}"></span></td><td>L${s.layer}</td><td>${simSf(s.widthMm, 3)}</td><td>${simSf(s.lengthMm, 2)}</td><td>${c ? simSf(c.z0, 2) : '—'}</td></tr>`;
  }).join('');
  const st = r.stackup;
  const sec = (name, html) => `<section class="sim-sec" data-sec="${name}">${html}</section>`;
  return `<div class="sim-report-body">
    ${sec('summary', `
    <h2>${simEsc(title)} — transmission-line report</h2>
    <p class="sim-sub">${simEsc(st.name)}${st.verified ? ' (published build)' : ' (nominal build)'} · port ${simSf(r.portZ, 0)} Ω · sweep ${simSf(r.fmin / 1e6, 3)} MHz – ${simSf(r.fmax / 1e9, 3)} GHz (${r.points} points) · copper roughness ${simSf(r.roughUm, 1)} µm</p>
    ${validityHtml}${deembedHtml}
    <div class="sim-cards">
      <div class="sim-card"><b>${simSf(r.lengthMm, 2)} mm</b>routed length<small>${r.segments.length} segment${r.segments.length > 1 ? 's' : ''}, ${r.crossSections.length} cross-section${r.crossSections.length > 1 ? 's' : ''}</small></div>
      <div class="sim-card"><b>${simSf(r.crossSections[0] ? r.crossSections[0].z0 : 0, 1)} Ω</b>Z₀ (first section)<small>εeff ${simSf(r.epsEff, 3)}</small></div>
      <div class="sim-card"><b>${simSf(r.delayPs, 1)} ps</b>ideal delay<small>${simSf(r.lengthMm ? r.delayPs / r.lengthMm : 0, 3)} ps/mm</small></div>
      <div class="sim-card"><b>${simSf(il, 2)} dB</b>insertion loss @ ${simSf(r.fmax / 1e9, 2)} GHz<small>return loss ${simSf(rl, 1)} dB</small></div>
    </div>
    ${couplingHtml}
    <ul class="sim-checks">${checks}</ul>
    ${viasHtml}${discHtml}`)}
    ${sec('sparams', `
    <h3>S-parameters</h3>${grid(['sparam', 'smith'])}
    <p class="sim-foot">|S21| and |S11| in dB on the left; the same S11 drawn on a Smith chart on the right (normalized to 50 Ω), coloured from the start to the end of the sweep. 2D quasi-TEM field solve per unique cross-section, wideband Debye dielectric dispersion, Hammerstad copper roughness.</p>`)}
    ${sec('impedance', `
    <h3>Impedance profile</h3>${grid(['tdr'])}
    <p class="sim-foot">Time-domain reflectometry reconstructed from S11: impedance against distance along the routed path. The dashed line is the port impedance.</p>`)}
    ${sec('loss', `
    <h3>Loss and delay</h3>${grid(['loss', 'gd'])}
    <p class="sim-foot">Loss at 1 GHz: conductor ${simSf(r.lossAt1GHz.cuDb, 2)} dB, dielectric ${simSf(r.lossAt1GHz.diDb, 2)} dB; at ${simSf(r.fmax / 1e9, 2)} GHz: conductor ${simSf(r.lossAtFmax.cuDb, 2)} dB, dielectric ${simSf(r.lossAtFmax.diDb, 2)} dB.</p>`)}
    ${hasXt ? sec('coupling', `<h3>Crosstalk</h3>${grid(['xtalk'])}<p class="sim-foot">Near-end and far-end crosstalk against frequency for the coupled pair at ${simSf(cp.gapMm, 2)} mm gap.</p>`) : ''}
    ${sec('tables', `
    <h3>Cross-sections</h3>
    <table class="sim-table"><thead><tr><th>Layer</th><th>Width mm</th><th>Type</th><th>h mm</th><th>εr</th><th>tanδ</th><th>Ref</th><th>Z₀ Ω</th><th>εeff</th><th>Delay ps/mm</th><th>Length mm</th></tr></thead><tbody>${csRows}</tbody></table>
    <h3>Path segments</h3>
    <table class="sim-table"><thead><tr><th>#</th><th>Colour</th><th>Layer</th><th>Width mm</th><th>Length mm</th><th>Z₀ Ω</th></tr></thead><tbody>${segRows}</tbody></table>
    <h3>Routed path</h3>${pathImage}
    <p class="sim-foot">Each colour is one path segment, matching the numbered rows above. Segments on different copper layers are overlaid; the shapes are the routed traces at their actual XY positions (not to exact visual scale).</p>
    <p class="sim-foot">${simEsc(st.note || '')} ${vias.length ? 'Vias and via stubs are reported with their quarter-wave resonance.' : 'Via barrels, via stubs, bends and pad discontinuities are not modelled in the 2D path (flagged above where relevant).'}</p>`)}
  </div>`;
}
let simActiveTab = 'summary';
function simVerdict(r) {
  const checks = Array.isArray(r.checks) ? r.checks : [];
  const warns = checks.filter(c => c.level === 'warn');
  const val = r.validity;
  const fv = val ? +val.fValidGHz : NaN;
  const valBad = !!(val && (val.valid === false || (Number.isFinite(fv) && fv > 0 && r.fmax / 1e9 > fv + 1e-9)));
  const pass = warns.length === 0 && !valBad;
  const bits = [];
  if (warns.length) bits.push(`${warns.length} check${warns.length > 1 ? 's' : ''} need${warns.length > 1 ? '' : 's'} review`);
  if (valBad) bits.push('outside the quasi-TEM validity range');
  if (!bits.length) bits.push('impedance, loss and model checks within limits');
  return { pass, label: pass ? 'PASS' : 'REVIEW', detail: bits.join(' · ') };
}
function simUpdateVerdict() {
  const el = $('simVerdict');
  if (!el) return;
  if (!simLast) { el.innerHTML = ''; el.hidden = true; return; }
  const r = simLast, v = simVerdict(r);
  const cp = r.coupling;
  const chips = [
    `<span class="sim-chip"><b>${simSf(r.crossSections[0] ? r.crossSections[0].z0 : 0, 1)} Ω</b> Z₀</span>`,
    `<span class="sim-chip"><b>${simSf(r.insertionLossDb, 2)} dB</b> IL @ ${simSf(r.fmax / 1e9, 2)} GHz</span>`,
    `<span class="sim-chip"><b>${simSf(r.returnLossDb, 1)} dB</b> RL</span>`,
    `<span class="sim-chip"><b>${simSf(r.lengthMm, 1)} mm</b> path</span>`,
  ];
  if (cp && cp.zDiff !== undefined) chips.push(`<span class="sim-chip"><b>${simSf(cp.zDiff, 1)} Ω</b> Zdiff</span>`);
  el.hidden = false;
  el.className = 'sim-verdict ' + (v.pass ? 'pass' : 'warn');
  el.innerHTML = `<span class="sim-badge ${v.pass ? 'pass' : 'warn'}">${v.label}</span><span class="sim-verdict-text">${simEsc(v.detail)}</span><span class="sim-chips">${chips.join('')}</span>`;
  const coup = document.querySelector('#simTabs [data-sim-tab="coupling"]');
  if (coup) coup.hidden = !(cp && Array.isArray(cp.freq) && cp.freq.length);
}
function simShowTab(name) {
  simActiveTab = name;
  for (const b of document.querySelectorAll('#simTabs [data-sim-tab]')) {
    const on = b.dataset.simTab === name;
    b.setAttribute('aria-selected', on); b.tabIndex = on ? 0 : -1;
  }
  const rep = $('simReport'), p3 = $('sim3dPanel');
  const full = name === 'fullwave';
  if (rep) {
    rep.hidden = full;
    for (const sec of rep.querySelectorAll('.sim-sec')) sec.classList.toggle('on', sec.dataset.sec === name);
  }
  if (p3) p3.hidden = !full;
  if (full && typeof sim3dOnShow === 'function') sim3dOnShow();
}
function simRenderReport() {
  const r = simLast;
  if (!r) return;
  const ctx = $('simReport');
  ctx.innerHTML = simReportBody(r, null);
  // measure and draw every chart with all sections laid out, then apply the tab filter
  ctx.classList.add('sim-all');
  const imgs = {};
  for (const cv of ctx.querySelectorAll('canvas[data-chart]')) {
    simDrawChart(cv, r);
    imgs[cv.dataset.chart] = cv.toDataURL('image/png');
  }
  r._chartImgs = imgs;
  ctx.classList.remove('sim-all');
  simUpdateVerdict();
  simShowTab(simActiveTab === 'fullwave' ? 'fullwave' : 'summary');
}

// ---------- canvas charts ----------
function simChartFrame(cv, title, xLabel, yLabel, xmin, xmax, ymin, ymax, logX) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = Math.max(320, Math.round(cv.clientWidth || 760)), H = Math.max(190, Math.round(cv.clientHeight || 230));
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = '#14141c'; g.fillRect(0, 0, W, H);
  // The title occupies the top row (baseline 19); the series legend owns its
  // own row below it (legendY) and the plot starts at T, so a long title or a
  // narrow chart never lets the legend paint over the title.
  const L = 62, R = 14, T = 44, B = 38, legendY = 34;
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
  return { g, W, H, L, R, T, B, legendY, pw, ph, xmap, ymap, xmin, xmax, ymin, ymax, logX };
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
  const legendY = fr.legendY != null ? fr.legendY : T - 10;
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
    g.strokeStyle = s.color; g.lineWidth = 2; g.beginPath(); g.moveTo(legendX, legendY); g.lineTo(legendX + 16, legendY); g.stroke();
    g.fillStyle = '#d7dae0'; g.textAlign = 'left'; g.textBaseline = 'middle'; g.font = '11px Segoe UI, Arial, sans-serif';
    g.fillText(s.name, legendX + 20, legendY);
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
function simDrawSmith(cv, r) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = Math.max(320, Math.round(cv.clientWidth || 760)), H = Math.max(190, Math.round(cv.clientHeight || 230));
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = '#14141c'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#f0b429'; g.font = '600 13px Segoe UI, Arial, sans-serif'; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  g.fillText('S11 — Smith chart', 62, 19);
  const R = Math.max(40, Math.min(H - 70, W - 190) / 2);
  const cx = 62 + R + Math.min(120, (W - 300 - 2 * R) / 2), cy = 34 + R;
  const X = (gr, gi) => cx + gr * R, Y = (gr, gi) => cy - gi * R;
  g.save();
  g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.clip();
  g.strokeStyle = '#2d2d38'; g.lineWidth = 1;
  for (const rr of [0.2, 0.5, 1, 2, 5]) {
    const ox = rr / (1 + rr), rad = 1 / (1 + rr);
    g.beginPath(); g.arc(X(ox), Y(0), rad * R, 0, Math.PI * 2); g.stroke();
  }
  for (const xx of [0.2, 0.5, 1, 2, 5]) {
    for (const sgn of [1, -1]) {
      const ox = 1, oy = sgn / xx, rad = 1 / Math.abs(xx);
      g.beginPath(); g.arc(X(ox), Y(oy), rad * R, 0, Math.PI * 2); g.stroke();
    }
  }
  g.restore();
  g.strokeStyle = '#60606a'; g.lineWidth = 1.2; g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.stroke();
  g.beginPath(); g.moveTo(cx - R, cy); g.lineTo(cx + R, cy); g.stroke();
  g.fillStyle = '#9aa0aa'; g.font = '10px Segoe UI, Arial, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'top';
  for (const [lbl, gr] of [['0', -1], ['0.5', -1 / 3], ['1', 0], ['2', 1 / 3], ['∞', 1]]) g.fillText(lbl, cx + gr * R, cy + 6);
  g.fillText('real part, normalized to 50 Ω', cx, cy + R + 10);
  const sw = r.sweep;
  let prev = null;
  for (let i = 0; i < sw.freq.length; i++) {
    let gr = sw.s11r[i] || 0, gi = sw.s11i[i] || 0;
    const mag = Math.hypot(gr, gi);
    if (mag > 0.995) { gr *= 0.995 / mag; gi *= 0.995 / mag; }
    const x = X(gr), y = Y(gr, gi);
    if (prev) {
      const t = i / Math.max(1, sw.freq.length - 1);
      g.strokeStyle = `hsl(${205 - 40 * t}, 80%, ${58 - 14 * t}%)`;
      g.lineWidth = 2; g.beginPath(); g.moveTo(prev[0], prev[1]); g.lineTo(x, y); g.stroke();
    }
    prev = [x, y];
  }
  if (prev) { g.fillStyle = '#f0b429'; g.beginPath(); g.arc(prev[0], prev[1], 3.2, 0, Math.PI * 2); g.fill(); }
  g.fillStyle = '#9aa0aa'; g.font = '11px Segoe UI, Arial, sans-serif'; g.textAlign = 'left'; g.textBaseline = 'top';
  g.fillText('start (blue) → end (amber)', 62, H - 18);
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
  } else if (kind === 'xtalk') {
    const c = r.coupling;
    const xs = c.freq;
    const ser = [
      { name: 'NEXT dB', color: '#ff9b6a', x: xs, y: c.nextDb || [] },
      { name: 'FEXT dB', color: '#4cc2ff', x: xs, y: c.fextDb || [] },
    ];
    const [lo, hi] = simRange(ser, 0.08);
    const xmin = Math.min(xs[0], xs[xs.length - 1]) || r.fmin;
    const xmax = Math.max(xs[0], xs[xs.length - 1]) || r.fmax;
    const ylo = Math.min(lo, -1), yhi = Math.max(hi, 0);
    const fr = simChartFrame(cv, `Crosstalk (gap ${simSf(c.gapMm, 2)} mm)`, 'Frequency', 'dB', xmin, xmax, ylo, yhi, true);
    fr.ymin = ylo; fr.ymax = yhi;
    simDrawSeries(fr, ser);
  } else if (kind === 'smith') {
    simDrawSmith(cv, r);
  } else {
    const ser = [{ name: 'Group delay ps', color: '#ffd166', x: sw.freq, y: sw.gdPs }];
    const [lo, hi] = simRange(ser, 0.1);
    const fr = simChartFrame(cv, 'Group delay (S21)', 'Frequency', 'ps', r.fmin, r.fmax, lo, hi, true);
    simDrawSeries(fr, ser);
  }
}

// ---------- run ----------
function simReadOptions() {
  const couplePair = !!($('simCouple') && $('simCouple').checked);
  const gap = +($('simGap') ? $('simGap').value : SIM_DEFAULTS.coupleGapMm);
  return {
    portZ: +$('simPortZ').value, targetZ: +$('simTargetZ').value, tolPct: +$('simTol').value,
    fminMHz: +$('simFmin').value, fmaxGHz: +$('simFmax').value, points: +$('simPoints').value,
    roughUm: +$('simRough').value,
    couplePair,
    coupleGapMm: Number.isFinite(gap) ? gap : SIM_DEFAULTS.coupleGapMm,
    deembedMm: +($('simDeembed') ? $('simDeembed').value : 0),
  };
}
function simValidateOptions(o) {
  if (!(o.portZ > 0)) return 'Port impedance must be positive.';
  if (!(o.targetZ > 0)) return 'Target impedance must be positive.';
  if (!(o.fmaxGHz > 0) || !(o.fminMHz > 0) || o.fminMHz / 1000 >= o.fmaxGHz) return 'Frequency range must have fmax > fmin > 0.';
  if (!(o.points >= 2 && o.points <= 2000)) return 'Sweep points must be between 2 and 2000.';
  if (!(o.roughUm >= 0)) return 'Roughness must be 0 µm or more.';
  if (o.couplePair && !(o.coupleGapMm > 0)) return 'Coupled-pair gap must be positive.';
  if (!(o.deembedMm >= 0)) return 'De-embed length must be 0 mm or more.';
  return '';
}
function simSaveOptions(o) {
  Object.assign(simSettings, {
    portZ: o.portZ, targetZ: o.targetZ, tolPct: o.tolPct,
    fminMHz: o.fminMHz, fmaxGHz: o.fmaxGHz, points: o.points, roughUm: o.roughUm,
    couplePair: o.couplePair, coupleGapMm: o.coupleGapMm, deembedMm: o.deembedMm,
  });
  simSaveSettings();
  updateSimOptsNote();
}
function simSimArgs(o, stack) {
  return {
    model: D, stackup: stack, portZ: o.portZ, targetZ: o.targetZ, tolerancePct: o.tolPct,
    fmin: o.fminMHz * 1e6, fmax: o.fmaxGHz * 1e9, points: o.points, roughUm: o.roughUm,
    coupleGapMm: o.couplePair ? o.coupleGapMm : 0,
    deembedMm: o.deembedMm,
  };
}

async function runSimulation() {
  if (simBusy) return;
  simLast = null;
  for (const id of ['simExportS2p', 'simExportHtml', 'simExportPng', 'simPrint']) $(id).disabled = true;
  $('simReport').innerHTML = '';
  const t = simTargets[+$('simTarget').value];
  if (!t) { $('simMsg').textContent = 'Select a net or trace to simulate.'; return; }
  if (t.type === 'region') {
    $('simMsg').textContent = 'An RF area is a coupled structure: the 2D path solver only handles single traces. Opening the 3D full-wave tab — press Run 3D solve there.';
    simShowTab('fullwave');
    return;
  }
  if (t.type === 'net' && t.pour) {
    $('simMsg').textContent = `${t.net} is a copper pour: a single-line transmission-line model does not apply. Pick a signal net, or use the 3D full-wave tab.`;
    return;
  }
  const o = simReadOptions();
  const bad = simValidateOptions(o);
  if (bad) { $('simMsg').textContent = bad; return; }
  simSaveOptions(o);
  const stack = simSelectedStack();
  simBusy = true;
  $('simRun').disabled = true;
  $('simMsg').textContent = 'Solving cross-section and sweeping ' + o.points + ' frequency points…';
  for (const id of ['simFab', 'simStack', 'simTarget']) $(id).disabled = true;
  await new Promise(resolve => { const done = () => setTimeout(resolve, 30); (window.requestAnimationFrame || setTimeout)(done); });
  const t0 = performance.now();
  try {
    const args = simSimArgs(o, stack);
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

// ---------- batch over all nets ----------
function simBatchSortRows(rows, by) {
  const num = (a, b) => (a - b) || 0;
  const out = rows.slice();
  if (by === 'length') out.sort((a, b) => num((b.lengthMm || 0), (a.lengthMm || 0)));
  else if (by === 'dev') out.sort((a, b) => num((b.worstPct ?? -1), (a.worstPct ?? -1)));
  else if (by === 'il') out.sort((a, b) => num((b.ilDb ?? -1), (a.ilDb ?? -1)));
  else out.sort((a, b) => natCmp(a.net, b.net));
  return out;
}
function simRenderBatchTable() {
  const el = $('simBatchTable');
  if (!el) return;
  if (!simBatchRows.length) { el.innerHTML = ''; return; }
  const rows = simBatchSortRows(simBatchRows, simBatchSortBy).map(row => {
    const status = row.err ? 'error' : (row.pass ? 'pass' : 'warn');
    const cells = row.err
      ? `<td>${simEsc(row.net)}</td><td colspan="6" style="color:#ffcf6a">${simEsc(row.err)}</td>`
      : `<td>${simEsc(row.net)}</td><td>${simSf(row.lengthMm, 2)}</td><td>${simSf(row.zMin, 2)}</td><td>${simSf(row.zMax, 2)}</td><td>${simSf(row.worstPct, 1)}%</td><td>${simSf(row.ilDb, 2)}</td>` +
        `<td style="color:${status === 'pass' ? '#8bd450' : '#ffcf6a'}">${status === 'pass' ? 'pass' : 'warn'}</td>`;
    return `<tr data-sim-batch-net="${simEsc(row.net)}" style="cursor:pointer" title="Open this net in the report">${cells}</tr>`;
  }).join('');
  el.innerHTML = `<table class="sim-table"><thead><tr><th>Net</th><th>Length mm</th><th>Z₀ min Ω</th><th>Z₀ max Ω</th><th>Worst dev</th><th>IL @ fmax dB</th><th>Status</th></tr></thead><tbody>${rows}</tbody></table>`;
}
function simBatchCsvText() {
  const q = v => CsvCell.quote(v);
  const lines = ['Net,Length mm,Z0 min ohm,Z0 max ohm,Worst deviation %,IL at fmax dB,Status'];
  for (const row of simBatchSortRows(simBatchRows, 'net')) {
    lines.push([row.net, simSf(row.lengthMm, 3), simSf(row.zMin, 2), simSf(row.zMax, 2), simSf(row.worstPct, 2), simSf(row.ilDb, 3), row.err ? 'error' : (row.pass ? 'pass' : 'warn')].map(q).join(','));
  }
  return lines.join('\n') + '\n';
}
function simBatchLoadNet(net) {
  if (!net) return;
  let i = simTargets.findIndex(t => t.type === 'net' && t.net === net);
  if (i < 0) { simBuildTargets({ net }); i = simTargets.findIndex(t => t.type === 'net' && t.net === net); }
  if (i < 0) return;
  $('simTarget').value = String(i);
  simUpdateTargetInfo();
  runSimulation();
}
async function simStartBatch() {
  if (simBusy || simBatchRunning) return;
  if (!D) { $('simMsg').textContent = 'Open a design first.'; return; }
  const o = simReadOptions();
  const bad = simValidateOptions(o);
  if (bad) { $('simMsg').textContent = bad; return; }
  simSaveOptions(o);
  const allNets = simListNetTargets();
  const nets = allNets.filter(n => !n.pour);
  const skipped = allNets.length - nets.length;
  if (!allNets.length) { $('simMsg').textContent = 'No routed nets to simulate.'; return; }
  if (!nets.length) { $('simMsg').textContent = `Only copper pours found (${allNets.length}) — a single-line 2D model does not apply.`; return; }
  if (!$('simDialog').open) openSimDialog();
  const stack = simSelectedStack();
  simBatchRunning = true; simBatchCancel = false; simBatchRows = [];
  simBusy = true;
  $('simRun').disabled = true;
  $('simBatch').disabled = true;
  $('btnSimBatch').disabled = true;
  $('simBatchPanel').hidden = false;
  $('simBatchCancel').hidden = false;
  $('simBatchCsv').disabled = true;
  $('simBatchSort').value = simBatchSortBy;
  $('simBatchTable').innerHTML = '';
  $('simBatchMsg').textContent = `0 / ${nets.length} nets…`;
  for (const id of ['simFab', 'simStack', 'simTarget']) $(id).disabled = true;
  for (let i = 0; i < nets.length; i++) {
    if (simBatchCancel) break;
    const net = nets[i].net;
    try {
      const r = TraceSim.simulate(Object.assign(simSimArgs(o, stack), { net }));
      const zs = (r.crossSections || []).map(c => +c.z0).filter(Number.isFinite);
      const zMin = zs.length ? Math.min(...zs) : NaN, zMax = zs.length ? Math.max(...zs) : NaN;
      const worstPct = (r.crossSections || []).reduce((m, c) => {
        const z = +c.z0;
        return Number.isFinite(z) ? Math.max(m, Math.abs((z - o.targetZ) / o.targetZ * 100)) : m;
      }, 0);
      simBatchRows.push({
        net, lengthMm: r.lengthMm, zMin, zMax, worstPct,
        ilDb: r.insertionLossDb, pass: worstPct <= o.tolPct,
      });
    } catch (e) {
      simBatchRows.push({ net, err: e.message || String(e) });
    }
    $('simBatchMsg').textContent = `${i + 1} / ${nets.length} nets…`;
    if ((i + 1) % 4 === 0 || i === nets.length - 1) simRenderBatchTable();
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  simBatchRunning = false; simBusy = false;
  $('simRun').disabled = false;
  $('simBatch').disabled = false;
  $('btnSimBatch').disabled = false;
  $('simBatchCancel').hidden = true;
  $('simBatchCsv').disabled = !simBatchRows.length;
  for (const id of ['simFab', 'simStack', 'simTarget']) $(id).disabled = false;
  simRenderBatchTable();
  const skippedNote = skipped ? `, ${skipped} copper pour${skipped > 1 ? 's' : ''} skipped` : '';
  $('simBatchMsg').textContent = simBatchCancel
    ? `Cancelled after ${simBatchRows.length} of ${nets.length} nets.`
    : `${simBatchRows.length} net${simBatchRows.length === 1 ? '' : 's'} solved${skippedNote} — click a row to open its report.`;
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
  const lines = [
    `${r.stackup.name}${r.stackup.verified ? ' (published build)' : ' (nominal build)'} · port ${simSf(r.portZ, 0)} Ω · ${simSf(r.fmin / 1e6, 3)} MHz – ${simSf(r.fmax / 1e9, 3)} GHz · roughness ${simSf(r.roughUm, 1)} µm`,
    `Length ${simSf(r.lengthMm, 2)} mm · ${r.segments.length} segments · Z₀ ${simSf(r.crossSections[0] ? r.crossSections[0].z0 : 0, 2)} Ω · εeff ${simSf(r.epsEff, 3)} · delay ${simSf(r.delayPs, 1)} ps`,
    `Insertion loss ${simSf(r.insertionLossDb, 2)} dB at ${simSf(r.fmax / 1e9, 2)} GHz (conductor ${simSf(r.lossAtFmax.cuDb, 2)} dB, dielectric ${simSf(r.lossAtFmax.diDb, 2)} dB), return loss ${simSf(r.returnLossDb, 1)} dB`,
  ];
  if (r.coupling) lines.push(`Coupled pair: gap ${simSf(r.coupling.gapMm, 2)} mm · Zdiff ${simSf(r.coupling.zDiff, 1)} Ω · Zcommon ${simSf(r.coupling.zCommon, 1)} Ω · k ${simSf(r.coupling.kCoupling, 3)}`);
  if (Array.isArray(r.vias) && r.vias.length) lines.push(`${r.vias.length} via${r.vias.length > 1 ? 's' : ''}: longest stub ${simSf(Math.max(...r.vias.map(v => +v.stubMm || 0)), 2)} mm`);
  if (r.validity && Number.isFinite(+r.validity.fValidGHz)) lines.push(`Quasi-TEM model valid to ${simSf(r.validity.fValidGHz, 2)} GHz`);
  const W = 1200, pad = 34, head = 78 + lines.length * 22 + 28, gap = 26;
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
$('btnSimulate').addEventListener('click', () => (window.stOpenStudio ? window.stOpenStudio() : openSimDialog()));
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
  simUpdateStackNote();
});
$('simStack').addEventListener('change', () => {
  const fab = $('simFab').value, id = $('simStack').value, n = simCopperCount();
  simSettings.stackPref = Object.assign({}, simSettings.stackPref, { [fab + ':' + n]: id });
  simSaveSettings();
  simUpdateStackInfo();
  simUpdateStackNote();
});
$('simTarget').addEventListener('change', simUpdateTargetInfo);
for (const id of ['simPortZ', 'simTargetZ', 'simTol', 'simFmin', 'simFmax', 'simPoints', 'simRough', 'simGap', 'simDeembed']) $(id).addEventListener('change', () => {
  simSettings.portZ = +$('simPortZ').value; simSettings.targetZ = +$('simTargetZ').value; simSettings.tolPct = +$('simTol').value;
  simSettings.fminMHz = +$('simFmin').value; simSettings.fmaxGHz = +$('simFmax').value; simSettings.points = +$('simPoints').value; simSettings.roughUm = +$('simRough').value;
  simSettings.coupleGapMm = +$('simGap').value; simSettings.deembedMm = +$('simDeembed').value;
  simSaveSettings();
  if (simPorts) {
    let changed = false;
    for (const id of ['p1', 'p2']) if (simPorts[id].auto && simPorts[id].z !== simSettings.portZ) { simPorts[id].z = simSettings.portZ; changed = true; }
    if (changed) simRenderPorts();
  }
  updateSimOptsNote();
});
$('simCouple').addEventListener('change', () => {
  simSettings.couplePair = $('simCouple').checked;
  $('simGap').disabled = !simSettings.couplePair;
  simSaveSettings();
  updateSimOptsNote();
});
$('simExportS2p').addEventListener('click', () => {
  if (!simLast) return;
  simDownload(simFilename('s2p'), new Blob([TraceSim.touchstone(simLast)], { type: 'text/plain;charset=utf-8' }));
});
$('simExportHtml').addEventListener('click', simExportHtml);
$('simExportPng').addEventListener('click', simExportPng);
$('simPrint').addEventListener('click', simPrintReport);
$('btnSimBatch').addEventListener('click', () => { simStartBatch(); });
$('simBatch').addEventListener('click', () => { simStartBatch(); });
$('simBatchCancel').addEventListener('click', () => { simBatchCancel = true; $('simBatchMsg').textContent = 'Cancelling…'; });
$('simBatchSort').addEventListener('change', () => { simBatchSortBy = $('simBatchSort').value; simRenderBatchTable(); });
$('simBatchCsv').addEventListener('click', () => {
  if (!simBatchRows.length) return;
  simDownload('camview-sim-batch.csv', new Blob([simBatchCsvText()], { type: 'text/csv;charset=utf-8' }));
});
$('simBatchTable').addEventListener('click', e => {
  const tr = e.target.closest('tr[data-sim-batch-net]');
  if (tr) simBatchLoadNet(tr.dataset.simBatchNet);
});

// ribbon tab: refresh the target note
const simRibbonTab = document.querySelector('.rb-tab[data-rtab=simulate]');
if (simRibbonTab) simRibbonTab.addEventListener('click', updateSimRibbonNote);

// info panel links (added by app-ui.js showItem / showNet / clearSel)
$('info').addEventListener('click', e => {
  const a = e.target.closest('[data-sim]');
  if (!a || !D) return;
  e.preventDefault();
  const spec = simTargetSpec();
  if (window.stOpenStudio) window.stOpenStudio(spec || {}); else openSimDialog(spec || {});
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
    if (t) { if (window.stOpenStudio) window.stOpenStudio(t); else openSimDialog(t); }
  });
}
document.addEventListener('pointerdown', e => { if (!e.target.closest('#simCtx')) hideSimContext(); }, true);
document.addEventListener('keydown', e => { if (e.key === 'Escape') hideSimContext(); });
function simOpen3dCheck() {
  // The 3D full-wave solve is part of this dialog: same target, same stackup,
  // same ports. It runs the bundled NobuRF engine behind a small same-origin
  // bridge; its UI is CAMView's.
  if (!D) { updateSimRibbonNote(); return; }
  if (window.stOpenStudioTab) { window.stOpenStudioTab(simTargetSpec() || {}, 'fullwave'); return; }
  if (!$('simDialog').open) openSimDialog(simTargetSpec() || {});
  simShowTab('fullwave');
}
ssWire();
for (const id of ['simP1X', 'simP1Y', 'simP1Layer', 'simP1Ref', 'simP1Z']) {
  const el = $(id); if (el) el.addEventListener('change', () => simReadPortInputs('1'));
}
for (const id of ['simP2X', 'simP2Y', 'simP2Layer', 'simP2Ref', 'simP2Z', 'simP2On']) {
  const el = $(id); if (el) el.addEventListener('change', () => simReadPortInputs('2'));
}
$('simPortsAuto')?.addEventListener('click', simPortsAuto);
$('btnNoburf').addEventListener('click', simOpen3dCheck);
$('simNoburf').addEventListener('click', simOpen3dCheck);
const simTabsEl = $('simTabs');
if (simTabsEl) {
  simTabsEl.addEventListener('click', e => {
    const b = e.target.closest('[data-sim-tab]');
    if (b && !b.hidden) simShowTab(b.dataset.simTab);
  });
  simTabsEl.addEventListener('keydown', e => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const vis = [...simTabsEl.querySelectorAll('[data-sim-tab]:not([hidden])')];
    const i = vis.indexOf(document.activeElement);
    if (i < 0) return;
    const n = vis[(i + (e.key === 'ArrowRight' ? 1 : vis.length - 1)) % vis.length];
    n.focus(); simShowTab(n.dataset.simTab); e.preventDefault(); e.stopPropagation();
  });
}
updateSimOptsNote();
