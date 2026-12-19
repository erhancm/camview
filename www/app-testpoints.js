'use strict';
// Testpoint comparison dialog, map and report.
// ---------- independent testpoint comparison ----------
function collectTestpoints(model) {
  if (typeof odbMaterializeCopper === 'function') odbMaterializeCopper(model);
  const points = new Map(), warnings = [], k = unitMM(model.units);
  const round = n => +n.toFixed(6);
  for (const p of Object.values(model.parts)) {
    if (!/^TP(?:\d|[_-]|$)/i.test(p.ref) && !/test[\s_-]*point|pogopad/i.test(p.ptype + ' ' + p.decal)) continue;
    if (!p.pins.length) warnings.push(p.ref + ': no parsed pins (possibly a missing decal); excluded from comparison.');
    for (const pin of p.pins) {
      if (![pin.x, pin.y, pin.drill].every(Number.isFinite)) throw new Error('Invalid testpoint geometry: ' + pin.full);
      const pads = pin.items.filter(it => model.layers[it.L].copper).map(it => ({
        layer: it.L === 1 ? 'Top' : it.L === model.maxLayer ? 'Bottom' : 'Inner ' + it.L,
        shape: it.shape, size: round(it.size * k),
        width: round((it.bb[2] - it.bb[0]) * k), height: round((it.bb[3] - it.bb[1]) * k)
      })).sort((a, b) => natCmp(a.layer, b.layer));
      // Actual pad copper (mm) for the map: the outer layer of the mounting side, else any copper layer.
      const drawable = it => it.t && model.layers[it.L] && model.layers[it.L].copper;
      const outer = pin.items.filter(it => drawable(it) && it.L === (p.mir ? model.maxLayer : 1));
      const shape = (outer.length ? outer : pin.items.filter(drawable)).map(it => it.t === 'circ' ?
        { t: 'circ', cx: it.cx * k, cy: it.cy * k, r: it.r * k } : { t: 'poly', pts: it.pts.map(v => v * k), closed: true });
      points.set(pin.full, { id: pin.full, ref: p.ref, label: p.pins.length === 1 ? p.ref : pin.full, net: pin.net || '',
        x: pin.x * k, y: pin.y * k, side: p.mir ? 'Bottom' : 'Top', rotation: ((p.ori % 360) + 360) % 360,
        footprint: p.decal, drill: pin.drill * k, pads, shape });
    }
  }
  return { points, warnings };
}
const TP_STATUS = {
  new: { label: 'New probe position', color: '#e5484d', hint: 'No reference testpoint at this XY: the fixture needs a new probe' },
  net: { label: 'Net changed', color: '#f59e0b', hint: 'Existing probe position now on a different net: update the test program' },
  removed: { label: 'Removed', color: '#a855f7', hint: 'Reference probe position has no testpoint in the compared design' },
  reused: { label: 'Reused (renamed)', color: '#3b82f6', hint: 'Existing probe position and net under a different testpoint name' },
  same: { label: 'Unchanged', color: '#22a06b', hint: 'Same probe position, name and net' }
};
const TP_ORDER = ['new', 'net', 'removed', 'reused', 'same'];
const tpLabels = list => list.map(p => p.label).join(', ') || '-';
const tpNets = list => [...new Set(list.map(p => p.net || '(unconnected)'))].sort(natCmp);
const tpPadSig = p => p.footprint + '|' + fmt(p.drill, 4) + '|' + p.pads.map(q => q.layer + ' ' + q.shape + ' ' + fmt(q.width, 4) + 'x' + fmt(q.height, 4)).join(';');
// Groups testpoints of both designs into fixture probe positions: same side and XY within tolerance.
function matchTestpointLocations(before, after, tol = 0.001, nearMiss = 2) {
  const all = [...[...before.values()].map(p => ({ p, d: 'before' })), ...[...after.values()].map(p => ({ p, d: 'after' }))];
  const parent = all.map((_, i) => i);
  const find = i => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  const lim = tol + 1e-9, dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++)
    if (all[i].p.side === all[j].p.side && dist(all[i].p, all[j].p) <= lim) parent[find(i)] = find(j);
  const groups = new Map();
  all.forEach((e, i) => { const r = find(i); if (!groups.has(r)) groups.set(r, { before: [], after: [] }); groups.get(r)[e.d].push(e.p); });
  const byId = (a, b) => natCmp(a.id, b.id);
  const locs = [...groups.values()].map(g => {
    g.before.sort(byId); g.after.sort(byId);
    const first = g.before[0] || g.after[0];
    return Object.assign(g, { x: first.x, y: first.y, side: first.side, notes: [], nearMiss: null });
  }).sort((a, b) => natCmp(a.side, b.side) || b.y - a.y || a.x - b.x);
  const whereBefore = new Map(), whereAfter = new Map();
  locs.forEach((l, i) => {
    l.id = 'P' + (i + 1);
    for (const p of l.before) whereBefore.set(p.id, l);
    for (const p of l.after) whereAfter.set(p.id, l);
  });
  for (const l of locs) {
    const ib = l.before.map(p => p.id).join('\n'), ia = l.after.map(p => p.id).join('\n');
    const nb = tpNets(l.before), na = tpNets(l.after);
    l.status = !l.before.length ? 'new' : !l.after.length ? 'removed' : nb.join('\n') !== na.join('\n') ? 'net' : ib !== ia ? 'reused' : 'same';
    if (l.before.length && l.after.length) {
      if (ib !== ia) l.notes.push(`${tpLabels(l.after)} reuses the probe of ${tpLabels(l.before)}`);
      if (l.status === 'net') l.notes.push(`Net ${nb.join(', ')} → ${na.join(', ')}`);
      if (tpPadSig(l.before[0]) !== tpPadSig(l.after[0])) l.notes.push('Pad / footprint changed');
    }
    if (l.before.length > 1) l.notes.push(l.before.length + ' testpoints stacked here in reference');
    if (l.after.length > 1) l.notes.push(l.after.length + ' testpoints stacked here in compared design');
    for (const p of l.after) { const o = whereBefore.get(p.id); if (o && o !== l) l.notes.push(`${p.label} was at ${o.id} in reference`); }
    for (const p of l.before) { const o = whereAfter.get(p.id); if (o && o !== l) l.notes.push(`${p.label} moved to ${o.id}`); }
    if (l.status === 'new') {
      let best = null;
      for (const o of locs) if (o.before.length && o.side === l.side) {
        const d = dist(o, l);
        if (d <= nearMiss && (!best || d < best.d)) best = { o, d };
      }
      if (best) { l.nearMiss = best.d; l.nearTo = { x: best.o.x, y: best.o.y }; l.notes.push(`NEAR MISS: ${fmt(best.d, 4)} mm from ${best.o.id} (${tpLabels(best.o.before)}), not on an existing probe`); }
      const flip = locs.find(o => o.before.length && o.side !== l.side && dist(o, l) <= lim);
      if (flip) l.notes.push(`Same XY as ${flip.id} but on the ${flip.side.toLowerCase()} side`);
    }
  }
  return locs;
}
function compareTestpoints(reference, candidate, options = {}) {
  const tolerance = options.tolerance ?? 0.001;
  const a = collectTestpoints(reference), b = collectTestpoints(candidate), rows = [];
  const changedNumber = (x, y) => Math.abs(x - y) > 0.001 + 1e-9;
  for (const id of [...new Set([...a.points.keys(), ...b.points.keys()])].sort(natCmp)) {
    const before = a.points.get(id), after = b.points.get(id), changes = [];
    if (before && after) {
      if (before.net !== after.net) changes.push('Net');
      if (Math.hypot(after.x - before.x, after.y - before.y) > tolerance + 1e-9) changes.push('Position');
      if (before.side !== after.side) changes.push('Side');
      const angle = Math.abs(before.rotation - after.rotation);
      if (Math.min(angle, 360 - angle) > 0.001) changes.push('Rotation');
      if (before.footprint !== after.footprint) changes.push('Footprint');
      if (changedNumber(before.drill, after.drill)) changes.push('Drill');
      if (before.pads.length !== after.pads.length || before.pads.some((p, i) => {
        const q = after.pads[i];
        return !q || p.layer !== q.layer || p.shape !== q.shape ||
          ['size', 'width', 'height'].some(key => changedNumber(p[key], q[key]));
      })) changes.push('Pad');
    }
    rows.push({ id, label: (before || after).label, status: !before ? 'Added' : !after ? 'Removed' : changes.length ? 'Changed' : 'Unchanged', before, after, changes });
  }
  const coverage = points => {
    const nets = new Map();
    for (const p of points.values()) if (p.net) {
      if (!nets.has(p.net)) nets.set(p.net, []);
      nets.get(p.net).push(p.label);
    }
    return nets;
  };
  const an = coverage(a.points), bn = coverage(b.points);
  const nets = [...new Set([...an.keys(), ...bn.keys()])].sort(natCmp).map(net => {
    const before = (an.get(net) || []).sort(natCmp), after = (bn.get(net) || []).sort(natCmp);
    return { net, before, after, status: !before.length ? 'Coverage gained' : !after.length ? 'Coverage lost' : 'Testpoints changed' };
  }).filter(n => JSON.stringify(n.before) !== JSON.stringify(n.after));
  const bbMM = M => M.bb && M.bb.every(Number.isFinite) ? M.bb.map(v => v * unitMM(M.units)) : null;
  const boards = [bbMM(reference), bbMM(candidate)].filter(Boolean);
  const board = boards.length ? [Math.min(...boards.map(q => q[0])), Math.min(...boards.map(q => q[1])), Math.max(...boards.map(q => q[2])), Math.max(...boards.map(q => q[3]))] : null;
  const outlineOf = M => {
    const k = unitMM(M.units);
    return (M.items || []).filter(it => it.L === 'BOARD').map(it => it.t === 'circ' ? { t: 'circ', cx: it.cx * k, cy: it.cy * k, r: it.r * k } :
      it.pts ? { t: 'poly', pts: it.pts.map(v => v * k), closed: !!it.closed } : null).filter(Boolean);
  };
  const outline = { reference: outlineOf(reference), candidate: outlineOf(candidate) };
  return { rows, nets, locations: matchTestpointLocations(a.points, b.points, tolerance), tolerance, board, outline,
    referenceCount: a.points.size, candidateCount: b.points.size,
    warnings: [...a.warnings.map(w => 'Reference: ' + w), ...b.warnings.map(w => 'Compared design: ' + w)] };
}
function testpointDetails(p) {
  if (!p) return '-';
  return `Net: ${p.net || '(unconnected)'}\nXY: ${fmt(p.x, 6)}, ${fmt(p.y, 6)} mm\n${p.side}; ${fmt(p.rotation)} deg; ${p.footprint}\nDrill: ${fmt(p.drill, 6)} mm\n` +
    p.pads.map(pad => `${pad.layer}: ${pad.shape}, size ${fmt(pad.size, 6)}, bounds ${fmt(pad.width, 6)} x ${fmt(pad.height, 6)} mm`).join('\n');
}
function testpointMarker(status, side, x, y, s) {
  const c = TP_STATUS[status].color;
  const paint = status === 'removed' ? `fill="none" stroke="${c}" stroke-width="${s * 0.45}"` :
    `fill="${c}" ${status === 'same' ? 'fill-opacity=".55"' : ''} stroke="${status === 'new' ? '#fff' : 'none'}" stroke-width="${s * 0.25}"`;
  const cross = status === 'removed' ? `<path d="M${x - s} ${y - s}L${x + s} ${y + s}M${x - s} ${y + s}L${x + s} ${y - s}" stroke="${c}" stroke-width="${s * 0.35}"/>` : '';
  return (side === 'Top' ? `<circle cx="${x}" cy="${y}" r="${s}" ${paint}/>` :
    `<rect x="${x - s}" y="${y - s}" width="${2 * s}" height="${2 * s}" ${paint}/>`) + cross;
}
const tpNum = v => +(+v).toFixed(4), TP_MAP_SAME = '#8b949e';
function tpShape(g, attrs) {
  if (g.t === 'circ') return `<circle cx="${tpNum(g.cx)}" cy="${tpNum(g.cy)}" r="${tpNum(g.r)}" ${attrs}/>`;
  let d = '';
  for (let i = 0; i < g.pts.length; i += 2) d += (i ? 'L' : 'M') + tpNum(g.pts[i]) + ' ' + tpNum(g.pts[i + 1]);
  return `<path d="${d}${g.closed ? 'Z' : ''}" ${attrs}/>`;
}
// Copper of the testpoints at a probe position (falls back to a 1 mm disc), plus its half-extent in mm.
function tpPadGeometry(l) {
  const pts = l.after.length ? l.after : l.before;
  const shapes = pts.flatMap(p => p.shape && p.shape.length ? p.shape : [{ t: 'circ', cx: p.x, cy: p.y, r: 0.5 }]);
  let r = 0;
  for (const g of shapes) {
    if (g.t === 'circ') r = Math.max(r, Math.hypot(g.cx - l.x, g.cy - l.y) + g.r);
    else for (let i = 0; i < g.pts.length; i += 2) r = Math.max(r, Math.hypot(g.pts[i] - l.x, g.pts[i + 1] - l.y));
  }
  return { shapes, r: r || 0.5 };
}
function testpointLabelText(l) {
  const name = tpLabels(l.after.length ? l.after : l.before);
  if (l.status === 'reused') return `${name} (was ${tpLabels(l.before)})`;
  if (l.status === 'net') return `${name}: ${tpNets(l.before).join(', ')} → ${tpNets(l.after).join(', ')}`;
  if (l.status === 'new' && l.nearMiss !== null) return `${name} (near miss ${fmt(l.nearMiss, 3)} mm)`;
  return name;
}
function testpointMapSvg(r, mirror) {
  const locs = r.locations;
  if (!locs.length) return '<p>No testpoints to draw.</p>';
  const bb = r.board ? [...r.board] : [Infinity, Infinity, -Infinity, -Infinity];
  for (const l of locs) { bb[0] = Math.min(bb[0], l.x); bb[1] = Math.min(bb[1], l.y); bb[2] = Math.max(bb[2], l.x); bb[3] = Math.max(bb[3], l.y); }
  const w = Math.max(bb[2] - bb[0], 1), h = Math.max(bb[3] - bb[1], 1), m = Math.max(w, h) * 0.04;
  const X = x => mirror ? -x : x, x0 = mirror ? -bb[2] : bb[0], far = mirror ? 'Top' : 'Bottom';
  const line = 'vector-effect="non-scaling-stroke"';
  const order = [...locs].sort((a, b) => TP_ORDER.indexOf(b.status) - TP_ORDER.indexOf(a.status));
  const labels = [];
  // Board copper coordinates are drawn in mm; the group flips Y (and X for the bottom view).
  let body = `<g transform="scale(${mirror ? -1 : 1} -1)">`;
  const ref = (r.outline && r.outline.reference) || [], cand = (r.outline && r.outline.candidate) || [];
  for (const g of cand) body += tpShape(g, `fill="none" stroke="currentColor" stroke-opacity=".85" stroke-width="1.5" ${line}`);
  if (JSON.stringify(ref) !== JSON.stringify(cand))
    for (const g of ref) body += tpShape(g, `fill="none" stroke="currentColor" stroke-opacity=".45" stroke-width="1.2" stroke-dasharray="6 4" ${line}`);
  if (!ref.length && !cand.length && r.board)
    body += `<rect x="${tpNum(r.board[0])}" y="${tpNum(r.board[1])}" width="${tpNum(r.board[2] - r.board[0])}" height="${tpNum(r.board[3] - r.board[1])}" fill="none" stroke="currentColor" stroke-opacity=".5" stroke-dasharray="6 4" ${line}/>`;
  for (const l of order) {
    // Unchanged probes are neutral grey so the changes stand out.
    const st = TP_STATUS[l.status], c = l.status === 'same' ? TP_MAP_SAME : st.color, { shapes, r: pr } = tpPadGeometry(l), isFar = l.side === far;
    const tip = `${l.id} · ${st.label} · ${l.side} (${fmt(l.x, 4)}, ${fmt(l.y, 4)}) mm\nReference: ${tpLabels(l.before)} ${l.before.length ? '[' + tpNets(l.before).join(', ') + ']' : ''}\nCompared: ${tpLabels(l.after)} ${l.after.length ? '[' + tpNets(l.after).join(', ') + ']' : ''}` + (l.notes.length ? '\n' + l.notes.join('\n') : '');
    const name = tpLabels(l.after.length ? l.after : l.before);
    const short = l.status === 'reused' ? `${tpLabels(l.after)} (was ${tpLabels(l.before)})` :
      l.status === 'new' && l.nearMiss !== null ? `${name} (near miss)` : name;
    let g = `<g class="tp-pad" data-tpi="${labels.length}"><title>${esc(tip)}</title>`;
    if (l.status === 'removed') {
      for (const s of shapes) g += tpShape(s, `fill="${c}" fill-opacity=".15" stroke="${c}" stroke-width="2" stroke-dasharray="3 2" ${line}`);
      const d = pr * 0.8;
      g += `<path d="M${tpNum(l.x - d)} ${tpNum(l.y - d)}L${tpNum(l.x + d)} ${tpNum(l.y + d)}M${tpNum(l.x - d)} ${tpNum(l.y + d)}L${tpNum(l.x + d)} ${tpNum(l.y - d)}" stroke="${c}" stroke-width="2" ${line}/>`;
    } else {
      const op = (l.status === 'same' ? 0.55 : 1) * (isFar ? 0.4 : 1);
      for (const s of shapes) g += tpShape(s, `fill="${c}" fill-opacity="${op}"` + (isFar ? ` stroke="${c}" stroke-width="1" stroke-dasharray="2 2" ${line}` : ''));
    }
    if (l.nearTo) g += `<path d="M${tpNum(l.nearTo.x)} ${tpNum(l.nearTo.y)}L${tpNum(l.x)} ${tpNum(l.y)}" stroke="${c}" stroke-width="1.5" stroke-dasharray="4 3" ${line}/>`;
    body += g + '</g>';
    labels.push({ x: tpNum(X(l.x)), y: tpNum(-l.y), r: tpNum(pr), t: testpointLabelText(l), short,
      c, p: TP_ORDER.indexOf(l.status), s: l.status === 'same' ? 1 : 0, st: l.status, tip });
  }
  return `<svg class="tp-map" viewBox="${tpNum(x0 - m)} ${tpNum(-bb[3] - m)} ${tpNum(w + 2 * m)} ${tpNum(h + 2 * m)}" role="img" aria-label="Testpoint map, viewed from ${mirror ? 'bottom (mirrored)' : 'top'}" ` +
    `font-family="Arial, sans-serif" data-labels="${esc(JSON.stringify(labels))}">${body}</g><g class="tp-labels"></g></svg>`;
}
// Greedy label placement in map units; k = map units per screen pixel so labels keep a fixed on-screen size.
// Items: { x, y, r, w, h, force, maxDist }, most important first. Unforced labels are dropped when they cannot fit.
function tpPlaceLabels(items, view, k) {
  const out = [], taken = [], padGap = 2 * k, labelGap = 3 * k;
  const visible = items.filter(i => i.x >= view[0] && i.x <= view[2] && i.y >= view[1] && i.y <= view[3]);
  const pads = visible.map(i => [i.x - i.r, i.y - i.r, i.x + i.r, i.y + i.r]);
  const hit = (q, b, g) => q[0] < b[2] + g && q[2] + g > b[0] && q[1] < b[3] + g && q[3] + g > b[1];
  const rings = [2, 8, 18, 32, 50, 75, 105, 145, 195, 260];
  const angles = [-45, 45, -135, 135, 0, 180, -90, 90, -22.5, 22.5, -157.5, 157.5, -67.5, 67.5, -112.5, 112.5];
  for (const it of visible) {
    let best = null;
    for (const ring of rings) {
      const d = ring * k;
      if (d > it.maxDist) break;
      for (const a of angles) {
        const c = Math.cos(a * Math.PI / 180), s = Math.sin(a * Math.PI / 180);
        const px = it.x + (it.r + d) * c, py = it.y + (it.r + d) * s;
        const left = c > 0.3 ? px : c < -0.3 ? px - it.w : px - it.w / 2;
        const top = s > 0.3 ? py : s < -0.3 ? py - it.h : py - it.h / 2;
        const q = [left, top, left + it.w, top + it.h];
        if (q[0] < view[0] || q[1] < view[1] || q[2] > view[2] || q[3] > view[3]) continue;
        let n = 0;
        for (const b of pads) if (hit(q, b, padGap)) n++;
        for (const b of taken) if (hit(q, b, labelGap)) n++;
        if (!best || n < best.n) best = { q, n, d };
        if (!n) break;
      }
      if (best && !best.n) break;
    }
    if (!best || (best.n && !it.force)) continue;
    taken.push(best.q);
    let leader = null;
    if (best.d > 6 * k) {
      const q = best.q, tx = Math.min(Math.max(it.x, q[0]), q[2]), ty = Math.min(Math.max(it.y, q[1]), q[3]);
      const len = Math.hypot(tx - it.x, ty - it.y) || 1;
      leader = [it.x + (tx - it.x) / len * it.r, it.y + (ty - it.y) / len * it.r, tx, ty];
    }
    out.push({ item: it, box: best.q, leader });
  }
  return out;
}
// Zoom / pan and readable label layout for every .tp-map inside root. Self-contained: also embedded in the HTML export.
function tpMapInit(root) {
  const NS = 'http://www.w3.org/2000/svg', ctx = document.createElement('canvas').getContext('2d');
  const groups = [['new', 'New probe position'], ['net', 'Net changed'], ['removed', 'Removed'], ['reused', 'Reused (renamed)']];
  const escText = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const mk = (tag, attrs, parent) => { const el = document.createElementNS(NS, tag); for (const a in attrs) el.setAttribute(a, attrs[a]); parent.appendChild(el); return el; };
  const hit = (q, b, g) => q[0] < b[2] + g && q[2] + g > b[0] && q[1] < b[3] + g && q[3] + g > b[1];
  const pending = new Set();
  let raf = 0, pan = null, pinch = null;
  let pinchTapOK = false, pinchAt = 0, pinchSvg = null;
  const ptrs = new Map(); // touch pointers on the map
  const taps = new window.Gestures.TapTracker(450, 32);
  const frame = svg => {
    const rc = svg.getBoundingClientRect(), b = svg.viewBox.baseVal;
    if (!rc.width || !rc.height) return null;
    const k = Math.max(b.width / rc.width, b.height / rc.height), cx = b.x + b.width / 2, cy = b.y + b.height / 2;
    return { rc, b, k, view: [cx - rc.width * k / 2, cy - rc.height * k / 2, cx + rc.width * k / 2, cy + rc.height * k / 2] };
  };
  const home = svg => { if (!svg.dataset.home) svg.dataset.home = svg.getAttribute('viewBox'); return svg.dataset.home.split(' ').map(Number); };
  const map = e => e.target.closest && e.target.closest('.tp-map');
  function setup(svg) {
    if (svg._tp) return svg._tp;
    const data = JSON.parse(svg.getAttribute('data-labels') || '[]').map((d, i) => Object.assign(d, { i }));
    const g0 = svg.querySelector('g[transform]'), bb = g0.getBBox(), m = g0.transform.baseVal.consolidate().matrix;
    const xs = [bb.x * m.a, (bb.x + bb.width) * m.a], ys = [bb.y * m.d, (bb.y + bb.height) * m.d];
    const st = { svg, data, hi: null, off: new Set(), board: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
    svg._tp = st;
    st.pads = [...svg.querySelectorAll('g.tp-pad')];
    st.pads.forEach((g, i) => g.setAttribute('data-tpi', i));
    const changed = data.filter(d => !d.s);
    const controls = document.createElement('div');
    controls.className = 'tp-map-controls';
    controls.innerHTML = '<div class="tp-views"><button type="button" class="tp-view" data-view="changes" title="Fit the changed testpoints">Fit changes</button>' +
      '<button type="button" class="tp-view" data-view="board" title="Fit the whole board (or double-click the map)">Fit board</button>' +
      '<button type="button" class="tp-view" data-zoom="0.8" title="Zoom in around the centre of the map">Zoom in (+)</button>' +
      '<button type="button" class="tp-view" data-zoom="1.25" title="Zoom out around the centre of the map">Zoom out (-)</button>' +
      '<button type="button" class="tp-view" data-view="reset" title="Return to the initial changed-area view">Reset view</button></div>' +
      groups.map(([key, label]) => {
        const n = changed.filter(d => d.st === key);
        return n.length ? `<button type="button" class="tp-chip" data-st="${key}" style="--c:${n[0].c}" title="Show or hide on the map" aria-pressed="true"><i></i>${escText(label)} <b>${n.length}</b></button>` : '';
      }).join('');
    svg.before(controls);
    const legend = svg.nextElementSibling;
    const area = document.createElement('div');
    area.className = 'tp-map-area';
    svg.before(area);
    area.appendChild(svg);
    if (legend && legend.classList.contains('tp-legend')) {
      const key = document.createElement('aside'), heading = document.createElement('h4');
      key.className = 'tp-map-key';
      heading.textContent = 'Legend';
      key.append(heading, legend);
      area.appendChild(key);
    }
    st.controls = controls;
    controls._tp = st;
    if (window.ResizeObserver) {
      svg._tpObserver = new ResizeObserver(() => schedule(svg));
      svg._tpObserver.observe(svg);
    }
    return st;
  }
  function layout(svg) {
    const st = svg._tp, f = frame(svg), g = svg.querySelector('.tp-labels');
    if (!st || !f || !g) return;
    const { k, view } = f, hw = home(svg), tools = (svg.closest('.tp-report') || root).querySelector('.tp-show-all');
    const showSame = (tools && tools.checked) || hw[2] / f.b.width >= 3;
    const inView = d => d.x >= view[0] && d.x <= view[2] && d.y >= view[1] && d.y <= view[3];
    const vis = st.data.filter(d => !st.off.has(d.st) && inView(d)).map(d => {
      const fs = d.s ? 11 : 12.5;
      ctx.font = `${d.s ? 400 : 700} ${fs}px Arial, sans-serif`;
      return Object.assign({}, d, { fs, rr: d.s ? d.r : d.r + 8 * k,
        w: (ctx.measureText(d.s ? d.t : d.short).width + 10) * k, h: (fs + 7) * k });
    });
    const pads = vis.map(d => [d.x - d.rr, d.y - d.rr, d.x + d.rr, d.y + d.rr]), taken = [], placed = [];
    const near = (d, maxPx) => {
      let best = null;
      for (const ring of [2, 6, 12, 20, 30]) {
        if (ring > maxPx) break;
        for (const a of [-45, 45, -135, 135, 0, 180, -90, 90]) {
          const c = Math.cos(a * Math.PI / 180), s = Math.sin(a * Math.PI / 180);
          const px = d.x + (d.rr + ring * k) * c, py = d.y + (d.rr + ring * k) * s;
          const left = c > 0.3 ? px : c < -0.3 ? px - d.w : px - d.w / 2;
          const top = s > 0.3 ? py : s < -0.3 ? py - d.h : py - d.h / 2;
          const q = [left, top, left + d.w, top + d.h];
          if (q[0] < view[0] || q[1] < view[1] || q[2] > view[2] || q[3] > view[3]) continue;
          if (pads.some(b => hit(q, b, 2 * k)) || taken.some(b => hit(q, b, 3 * k))) continue;
          best = q; break;
        }
        if (best) break;
      }
      return best;
    };
    const changed = vis.filter(d => !d.s).sort((a, b) => a.p - b.p), column = [];
    for (const d of changed) {
      const crowded = changed.some(o => o !== d && Math.hypot(o.x - d.x, o.y - d.y) < 60 * k);
      const q = crowded ? null : near(d, 20);
      if (q) { taken.push(q); placed.push({ d, box: q, leader: null }); } else column.push(d);
    }
    const bx = st.board, padV = 6 * k, gap = 3 * k;
    const byX = [...column].sort((a, b) => a.x - b.x), hMax = Math.max(0, ...column.map(d => d.h));
    const avail0 = view[3] - view[1] - 2 * padV, midX = (Math.max(view[0], bx[0]) + Math.min(view[2], bx[2])) / 2;
    const cap1 = Math.max(1, Math.floor(avail0 / (hMax + gap)));
    const cap = Math.max(1, byX.length <= 2 * cap1 ? cap1 : Math.floor(avail0 / (hMax / 2 + 4 * k)));
    const nLeft = Math.min(Math.max(byX.filter(d => d.x < midX).length, byX.length - cap), cap);
    const leftSet = new Set(byX.slice(0, nLeft));
    for (const left of [true, false]) {
      const list = column.filter(d => leftSet.has(d) === left).sort((a, b) => a.y - b.y);
      if (!list.length) continue;
      const avail = view[3] - view[1] - 2 * padV, h = Math.max(...list.map(d => d.h));
      const stagger = list.length * (h + gap) > avail, pitch = stagger ? h / 2 + 4 * k : h + gap;
      const cy = list.map(d => d.y);
      for (let i = 0; i < cy.length; i++) cy[i] = Math.max(cy[i], i ? cy[i - 1] + pitch : view[1] + padV + h / 2);
      for (let i = cy.length - 1; i >= 0; i--) cy[i] = Math.min(cy[i], i < cy.length - 1 ? cy[i + 1] - pitch : view[3] - padV - h / 2);
      for (let i = 0; i < cy.length; i++) cy[i] = Math.max(cy[i], i ? cy[i - 1] + pitch : view[1] + padV + h / 2);
      const wIn = Math.max(...list.filter((d, i) => !stagger || i % 2 === 0).map(d => d.w));
      const wOut = stagger ? Math.max(...list.filter((d, i) => i % 2).map(d => d.w)) : 0;
      const total = wIn + (stagger ? wOut + 8 * k : 0), sgn = left ? -1 : 1;
      let inner = left ? Math.min(bx[0], Math.min(...list.map(d => d.x - d.rr))) - 16 * k :
        Math.max(bx[2], Math.max(...list.map(d => d.x + d.rr))) + 16 * k;
      inner = left ? Math.max(inner, view[0] + 4 * k + total) : Math.min(inner, view[2] - 4 * k - total);
      const outer = inner + sgn * (wIn + 8 * k), ex = inner - sgn * 10 * k;
      list.forEach((d, i) => {
        const edge = stagger && i % 2 ? outer : inner, my = cy[i];
        const q = left ? [edge - d.w, my - d.h / 2, edge, my + d.h / 2] : [edge, my - d.h / 2, edge + d.w, my + d.h / 2];
        const ax = left ? q[2] : q[0], len = Math.hypot(ex - d.x, my - d.y) || 1, r = d.rr - k;
        taken.push(q);
        placed.push({ d, box: q, leader: [d.x + (ex - d.x) / len * r, d.y + (my - d.y) / len * r, ex, my, ax, my] });
      });
    }
    if (showSame) for (const d of vis.filter(d => d.s)) {
      const q = near(d, 10);
      if (q) { taken.push(q); placed.push({ d, box: q, leader: null }); }
    }
    g.textContent = '';
    const hi = st.hi, dim = i => hi !== null && i !== hi;
    const lead = mk('g', {}, g), rings = mk('g', {}, g), lbls = mk('g', {}, g);
    for (const { d, box, leader } of placed) {
      if (leader) mk('polyline', { points: leader.join(' '), fill: 'none', stroke: d.c, 'stroke-width': (d.i === hi ? 2.5 : 1.2) * k,
        'stroke-opacity': dim(d.i) ? 0.15 : 0.85, 'data-tpi': d.i }, lead);
      const grp = mk('g', { class: d.s ? 'tp-lbl same' : 'tp-lbl', 'data-tpi': d.i, opacity: dim(d.i) ? 0.3 : 1 }, lbls);
      mk('title', {}, grp).textContent = d.tip;
      mk('rect', { class: 'tp-lbl-bg', x: box[0], y: box[1], width: box[2] - box[0], height: box[3] - box[1], rx: 3 * k,
        stroke: d.c, 'stroke-width': (d.s ? 0.75 : d.i === hi ? 2.5 : 1.5) * k }, grp);
      mk('text', { x: box[0] + 5 * k, y: (box[1] + box[3]) / 2 + d.fs * 0.36 * k, 'font-size': d.fs * k,
        'font-weight': d.s ? 400 : 700, fill: 'currentColor' }, grp).textContent = d.s ? d.t : d.short;
    }
    for (const d of vis) if (!d.s) {
      mk('circle', { cx: d.x, cy: d.y, r: d.r + 7 * k, fill: 'none', stroke: d.c, 'stroke-width': 2 * k,
        opacity: dim(d.i) ? 0.3 : 1, 'data-tpi': d.i }, rings);
      if (d.i === hi) mk('circle', { cx: d.x, cy: d.y, r: d.r + 16 * k, fill: 'none', stroke: d.c, 'stroke-width': 3 * k, class: 'tp-pulse' }, rings);
    }
  }
  const schedule = svg => {
    pending.add(svg);
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; const list = [...pending]; pending.clear(); list.forEach(layout); });
  };
  function fitChanges(svg) {
    const st = svg._tp, rc = svg.getBoundingClientRect(), pts = st.data.filter(d => !d.s && !st.off.has(d.st));
    if (!pts.length || !rc.width || !rc.height) return false;
    const x0 = Math.min(...pts.map(d => d.x - d.r)), x1 = Math.max(...pts.map(d => d.x + d.r));
    const y0 = Math.min(...pts.map(d => d.y - d.r)), y1 = Math.max(...pts.map(d => d.y + d.r));
    const hw = home(svg), cw = Math.max(rc.width - 300, rc.width * 0.3), ch = Math.max(rc.height - 60, rc.height * 0.5);
    const k = Math.max((x1 - x0) / cw, (y1 - y0) / ch, hw[2] / rc.width / 12);
    svg.setAttribute('viewBox', [(x0 + x1) / 2 - rc.width * k / 2, (y0 + y1) / 2 - rc.height * k / 2, rc.width * k, rc.height * k].join(' '));
    return true;
  }
  function setView(svg, mode) {
    if (mode === 'reset') mode = 'changes';
    if (mode !== 'changes' || !fitChanges(svg)) { svg.setAttribute('viewBox', home(svg).join(' ')); mode = 'board'; }
    svg._tp.controls.querySelectorAll('.tp-view').forEach(button => button.classList.toggle('on', button.dataset.view === mode));
    schedule(svg);
  }
  function zoom(svg, factor, x, y) {
    const b = svg.viewBox.baseVal, hw = home(svg)[2];
    const z = Math.min(Math.max(b.width * factor, hw / 400), hw * 4) / b.width;
    b.x = x - (x - b.x) * z; b.y = y - (y - b.y) * z; b.width *= z; b.height *= z;
    svg._tp.controls.querySelectorAll('.tp-view.on').forEach(button => button.classList.remove('on'));
    schedule(svg);
  }
  function highlight(st, i) { if (st.hi !== i) { st.hi = i; schedule(st.svg); } }
  root.addEventListener('mouseover', e => {
    const svg = map(e), el = svg && e.target.closest('[data-tpi]'), st = el && svg._tp;
    if (!st || pan) return;
    const i = +el.getAttribute('data-tpi');
    highlight(st, st.data[i].s ? null : i);
  });
  root.addEventListener('mouseout', e => {
    const from = e.target.closest && e.target.closest('[data-tpi]'), to = e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest('[data-tpi]');
    const svg = from && map(e), st = svg && svg._tp;
    if (st && !to) highlight(st, null);
  });
  root.addEventListener('click', e => {
    const button = e.target.closest && e.target.closest('.tp-view, .tp-chip');
    const controls = button && button.closest('.tp-map-controls'), st = controls && controls._tp;
    if (!st) return;
    if (button.dataset.view) setView(st.svg, button.dataset.view);
    else if (button.dataset.zoom) {
      const b = st.svg.viewBox.baseVal;
      zoom(st.svg, Number(button.dataset.zoom), b.x + b.width / 2, b.y + b.height / 2);
    } else {
      const key = button.dataset.st;
      st.off.has(key) ? st.off.delete(key) : st.off.add(key);
      button.classList.toggle('off', st.off.has(key));
      button.setAttribute('aria-pressed', String(!st.off.has(key)));
      st.data.forEach((d, i) => { if (st.pads[i]) st.pads[i].style.opacity = st.off.has(d.st) ? 0.12 : ''; });
      schedule(st.svg);
    }
  });
  root.addEventListener('wheel', e => {
    const svg = map(e), f = svg && frame(svg);
    if (!f) return;
    e.preventDefault();
    const b = f.b;
    const px = b.x + b.width / 2 + (e.clientX - f.rc.left - f.rc.width / 2) * f.k, py = b.y + b.height / 2 + (e.clientY - f.rc.top - f.rc.height / 2) * f.k;
    zoom(svg, e.deltaY > 0 ? 1.25 : 0.8, px, py);
  }, { passive: false });
  root.addEventListener('pointerdown', e => {
    const svg = map(e), f = svg && frame(svg);
    if (!f || (e.pointerType === 'mouse' && e.button !== 0)) return;
    if (e.pointerType !== 'mouse') {
      e.preventDefault();
      ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (ptrs.size === 1) pinchTapOK = false;
      try { svg.setPointerCapture(e.pointerId); } catch (err) { /* already gone */ }
      if (ptrs.size === 2) {
        const [a, b] = [...ptrs.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        pinch = { svg, d, mx, my, d0: d, mx0: mx, my0: my };
        pinchTapOK = true; pinchAt = performance.now(); pinchSvg = svg;
        taps.reset();
        pan = null;
        return;
      }
    }
    home(svg);
    pan = { svg, x: e.clientX, y: e.clientY, k: f.k, moved: false, x0: e.clientX, y0: e.clientY };
    svg.style.cursor = 'grabbing'; e.preventDefault();
  });
  window.addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse') {
      if (ptrs.has(e.pointerId)) ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && ptrs.size >= 2) {
        const [a, b] = [...ptrs.values()], f = frame(pinch.svg);
        if (!f) return;
        const d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        if (Math.abs(d - pinch.d0) > 8 || Math.hypot(mx - pinch.mx0, my - pinch.my0) > 8) pinchTapOK = false;
        const vb = pinch.svg.viewBox.baseVal, k = f.k;
        vb.x -= (mx - pinch.mx) * k; vb.y -= (my - pinch.my) * k;
        const px = vb.x + vb.width / 2 + (mx - f.rc.left - f.rc.width / 2) * k;
        const py = vb.y + vb.height / 2 + (my - f.rc.top - f.rc.height / 2) * k;
        zoom(pinch.svg, pinch.d / Math.max(d, 1), px, py);
        pinch.d = d; pinch.mx = mx; pinch.my = my;
        return;
      }
    }
    if (!pan) return;
    const b = pan.svg.viewBox.baseVal;
    if (Math.hypot(e.clientX - pan.x0, e.clientY - pan.y0) > 8) pan.moved = true;
    b.x -= (e.clientX - pan.x) * pan.k; b.y -= (e.clientY - pan.y) * pan.k; pan.x = e.clientX; pan.y = e.clientY;
    schedule(pan.svg);
  });
  window.addEventListener('pointerup', e => {
    if (e.pointerType === 'mouse') { if (pan) { pan.svg.style.cursor = ''; pan = null; } return; }
    ptrs.delete(e.pointerId);
    if (ptrs.size === 1 && pinch) {
      const [p] = [...ptrs.values()];
      pan = { svg: pinch.svg, x: p.x, y: p.y, k: (frame(pinch.svg) || { k: 1 }).k, moved: true, x0: p.x, y0: p.y };
      pinch = null;
      return;
    }
    if (!ptrs.size) {
      const twoTap = pinchTapOK && performance.now() - pinchAt < 600, twosvg = pinchSvg;
      const one = pan;
      if (pan) pan.svg.style.cursor = '';
      pan = null; pinch = null;
      pinchTapOK = false; pinchSvg = null;
      if (twoTap && twosvg) setView(twosvg, 'board');
      else if (one && !one.moved && taps.tap(e.clientX, e.clientY)) { setView(one.svg, 'board'); taps.reset(); }
    }
  });
  window.addEventListener('pointercancel', e => {
    if (e.pointerType === 'mouse') return;
    ptrs.delete(e.pointerId);
    if (!ptrs.size) { if (pan) pan.svg.style.cursor = ''; pan = null; pinch = null; pinchTapOK = false; pinchSvg = null; }
  });
  root.addEventListener('dblclick', e => { const svg = map(e); if (svg && svg._tp) setView(svg, 'board'); });
  root.addEventListener('change', e => { if (e.target.classList && e.target.classList.contains('tp-show-all')) root.querySelectorAll('.tp-map').forEach(schedule); });
  return () => {
    for (const svg of root.querySelectorAll('.tp-map')) {
      home(svg);
      setup(svg);
      setView(svg, 'changes');
    }
  };
}
const TP_REPORT_CSS = '.tp-report .tp-cards{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0}' +
  '.tp-report .tp-card{flex:1 1 150px;border-left:6px solid;padding:6px 10px;background:rgba(128,128,128,.12)}' +
  '.tp-report .tp-card b{display:block;font-size:24px}.tp-report .tp-card small{display:block;opacity:.75}' +
  '.tp-report .tp-pill{color:#fff;border-radius:10px;padding:1px 8px;white-space:nowrap;font-weight:600}' +
  '.tp-report .tp-map{width:100%;height:70vh;display:block;margin:8px 0;background:rgba(128,128,128,.08);cursor:grab;--tp-bg:#fff;user-select:none;touch-action:none}' +
  '.tp-report .tp-map .tp-lbl-bg{fill:var(--tp-bg);fill-opacity:.92}.tp-report .tp-map .tp-lbl.same{opacity:.8}' +
  '.tp-report .tp-map-tools{display:flex;width:50%;flex-wrap:wrap;gap:6px 20px;align-items:center;opacity:.85}' +
  '.tp-report .tp-map-controls{display:flex;width:50%;flex-wrap:wrap;align-items:center;gap:6px;margin-top:8px;font-size:13px}' +
  '.tp-report .tp-map-area{display:grid;grid-template-columns:50% minmax(0,1fr);column-gap:24px;align-items:start}' +
  '.tp-report .tp-map-area .tp-map{width:100%}.tp-report .tp-map-key{padding:8px 0}.tp-report .tp-map-key h4{margin:0 0 12px}' +
  '.tp-report .tp-map-key .tp-legend{flex-direction:column;align-items:flex-start;gap:12px}' +
  '.tp-report .tp-views{display:flex;flex-wrap:wrap;gap:6px;flex-basis:100%}' +
  '.tp-report .tp-view{font:inherit;padding:4px 8px;border:1px solid #8b949e;border-radius:4px;background:transparent;color:inherit;cursor:pointer}' +
  '.tp-report .tp-view.on{background:#0969da;border-color:#0969da;color:#fff}' +
  '.tp-report .tp-chip{border:1.5px solid var(--c);border-radius:14px;padding:3px 10px;cursor:pointer;background:none;color:inherit;font:inherit}' +
  '.tp-report .tp-chip i{display:inline-block;width:9px;height:9px;border-radius:50%;background:var(--c);margin-right:6px}' +
  '.tp-report .tp-chip.off{opacity:.45;border-style:dashed}.tp-report .tp-chip.off i{background:none;border:1px solid var(--c)}' +
  '.tp-report .tp-pulse{animation:tpPulse 1s ease-in-out infinite}@keyframes tpPulse{50%{stroke-opacity:.2}}' +
  '.tp-report .tp-legend{display:flex;flex-wrap:wrap;gap:6px 16px;align-items:center}.tp-report .tp-legend svg{vertical-align:middle;margin-right:4px}' +
  '.tp-report .tp-alert{color:#fff;background:#b42318;padding:6px 10px;border-radius:4px}' +
  '@media(max-width:900px){.tp-report .tp-map-tools,.tp-report .tp-map-controls{width:100%}.tp-report .tp-map-area{grid-template-columns:1fr}.tp-report .tp-map-key .tp-legend{flex-direction:row;flex-wrap:wrap}}' +
  '.tp-report details{margin:8px 0}.tp-report summary{cursor:pointer;font-weight:600}';
function testpointReportMarkup(report) {
  const r = report.result, locs = r.locations;
  const count = k => locs.filter(l => l.status === k).length;
  const pill = k => `<span class="tp-pill" style="background:${TP_STATUS[k].color}">${esc(TP_STATUS[k].label)}</span>`;
  const cell = c => c && typeof c === 'object' ? c.html : esc(c);
  const table = (heads, rows) => '<table><thead><tr>' + heads.map(h => '<th>' + esc(h) + '</th>').join('') +
    '</tr></thead><tbody>' + rows.map(row => '<tr>' + row.map(c => '<td>' + cell(c) + '</td>').join('') + '</tr>').join('') + '</tbody></table>';
  const heads = ['Pos', 'Status', 'X (mm)', 'Y (mm)', 'Side', 'Reference TP', 'Reference net', 'Compared TP', 'Compared net', 'Notes'];
  const locRow = l => [l.id, { html: pill(l.status) }, fmt(l.x, 4), fmt(l.y, 4), l.side, tpLabels(l.before), l.before.length ? tpNets(l.before).join('\n') : '-',
    tpLabels(l.after), l.after.length ? tpNets(l.after).join('\n') : '-', l.notes.join('\n') || '-'];
  const severity = (a, b) => TP_ORDER.indexOf(a.status) - TP_ORDER.indexOf(b.status) || natCmp(a.id, b.id);
  const attention = locs.filter(l => l.status !== 'same').sort(severity), same = locs.filter(l => l.status === 'same');
  const nearMisses = locs.filter(l => l.nearMiss !== null);
  const swatch = k => `<svg width="16" height="16" viewBox="-8 -8 16 16">${k === 'same' ? `<circle r="5" fill="${TP_MAP_SAME}" fill-opacity=".55"/>` : testpointMarker(k, 'Top', 0, 0, 5)}</svg>`;
  const legend = '<div class="tp-legend">' + TP_ORDER.map(k => `<span>${swatch(k)}${esc(TP_STATUS[k].label)}</span>`).join('') +
    `<span><svg width="16" height="16" viewBox="-8 -8 16 16"><circle r="5" fill="${TP_MAP_SAME}" fill-opacity=".25" stroke="${TP_MAP_SAME}" stroke-dasharray="2 2"/></svg>Faded: testpoint on the ${report.mirror ? 'top' : 'bottom'} (far) side</span>` +
    '<span><svg width="22" height="16" viewBox="-11 -8 22 16"><path d="M-9 0H7" stroke="#e5484d" stroke-width="1.5" stroke-dasharray="4 3"/><circle cx="7" r="3" fill="#e5484d"/></svg>Near miss: dashed line to the old probe it probably should reuse</span>' +
    '<span>Dashed outline: reference board outline, where it differs</span></div>';
  const tools = '<div class="tp-map-tools"><label><input type="checkbox" class="tp-show-all"> Show names of unchanged testpoints</label>' +
    '<span>Scroll: zoom · Drag: pan · Double-click: reset · Hover: details</span></div>';
  return `<div class="tp-report"><style>${TP_REPORT_CSS}</style><h2>Testpoint comparison report</h2>` +
    `<p>Reference: ${esc(report.reference)}<br>Compared design: ${esc(report.candidate)}<br>Generated: ${esc(report.created)}</p>` +
    `<p>Reference: ${r.referenceCount} testpoints at ${locs.filter(l => l.before.length).length} probe positions | Compared design: ${r.candidateCount} testpoints at ${locs.filter(l => l.after.length).length} probe positions<br>` +
    `Testpoints are matched by probe position (same side, XY within ${fmt(r.tolerance, 6)} mm), not by name, because fixture probes cannot move.</p>` +
    '<div class="tp-cards">' + TP_ORDER.map(k => `<div class="tp-card" style="border-color:${TP_STATUS[k].color}"><b>${count(k)}</b>${esc(TP_STATUS[k].label)}<small>${esc(TP_STATUS[k].hint)}</small></div>`).join('') + '</div>' +
    (count('new') ? `<p class="tp-alert">${count('new')} testpoint position(s) are not on an existing probe: the bed-of-nails fixture cannot test them as is.` +
      (nearMisses.length ? ` ${nearMisses.length} of them are a near miss (${nearMisses.map(l => esc((l.after[0] || {}).label || '') + ' ' + fmt(l.nearMiss, 4) + ' mm').join(', ')}): probably intended to reuse an old probe.` : '') + '</p>' : '') +
    r.warnings.map(w => '<p class="warn">' + esc(w) + '</p>').join('') +
    (!r.referenceCount || !r.candidateCount ? '<p class="warn">One or both designs have no detected testpoint pins. Check the detection rules and export contents.</p>' : '') +
    `<h3>Testpoint map (viewed from ${report.mirror ? 'bottom, mirrored' : 'top'})</h3>` + tools + testpointMapSvg(r, report.mirror) + legend +
    '<p style="opacity:.75">Pads are drawn with their actual copper on the board outline. Only changed probe positions are coloured and named; unchanged ones are grey and get their names when you zoom in (or tick the box above). Labels keep a readable size and a leader line connects a label that had to move away from its pad.</p>' +
    '<h3>Probe positions that changed</h3>' + (attention.length ? table(heads, attention.map(locRow)) : '<p>All probe positions are unchanged.</p>') +
    `<details><summary>Unchanged probe positions (${same.length})</summary>${same.length ? table(heads, same.map(locRow)) : '<p>None.</p>'}</details>` +
    '<h3>Net testpoint coverage changes</h3>' +
    (r.nets.length ? table(['Net', 'Change', 'Reference testpoints', 'Compared testpoints'], r.nets.map(n => [n.net, n.status, n.before.join(', ') || '-', n.after.join(', ') || '-'])) : '<p>No net coverage changes.</p>') +
    `<details><summary>Changes by testpoint name (${r.rows.filter(row => row.status !== 'Unchanged').length})</summary>` +
    (r.rows.some(row => row.status !== 'Unchanged') ? table(['Testpoint', 'Status', 'Changed fields', 'Reference', 'Compared design', 'Movement (mm)'],
      r.rows.filter(row => row.status !== 'Unchanged').map(row => [row.label, row.status, row.changes.join(', ') || '-', testpointDetails(row.before), testpointDetails(row.after),
        row.before && row.after ? fmt(Math.hypot(row.after.x - row.before.x, row.after.y - row.before.y), 6) : '-'])) : '<p>No testpoint changes.</p>') + '</details>' +
    '<p style="opacity:.75">Detection: TP references or testpoint / POGOPAD part types or footprints; arbitrary pads and vias are excluded. All dimensions in mm, using the original board origins of both files. Near miss: a new position within 2 mm of a reference probe on the same side.</p></div>';
}
function testpointReportCsv(report) {
  const r = report.result;
  const severity = (a, b) => TP_ORDER.indexOf(a.status) - TP_ORDER.indexOf(b.status) || natCmp(a.id, b.id);
  const rows = [['Reference', report.reference], ['Compared design', report.candidate], ['Generated', report.created],
    ['Matching', `By probe position: same side and XY within ${fmt(r.tolerance, 6)} mm; TP references or testpoint / POGOPAD type or footprint`],
    ['Reference testpoint pins', r.referenceCount], ['Compared testpoint pins', r.candidateCount],
    ...TP_ORDER.map(k => [TP_STATUS[k].label, r.locations.filter(l => l.status === k).length]),
    ...r.warnings.map(w => ['Warning', w]),
    ...(!r.referenceCount || !r.candidateCount ? [['Warning', 'One or both designs have no detected testpoint pins.']] : []),
    [], ['Position', 'Status', 'X (mm)', 'Y (mm)', 'Side', 'Reference testpoints', 'Reference nets', 'Compared testpoints', 'Compared nets', 'Notes'],
    ...[...r.locations].sort(severity).map(l => [l.id, TP_STATUS[l.status].label, fmt(l.x, 6), fmt(l.y, 6), l.side, tpLabels(l.before),
      l.before.length ? tpNets(l.before).join(', ') : '', tpLabels(l.after), l.after.length ? tpNets(l.after).join(', ') : '', l.notes.join('; ')]),
    [], ['Testpoint', 'Status by name', 'Changed fields', 'Reference details', 'Compared details', 'Movement (mm)'],
    ...r.rows.map(row => [row.label, row.status, row.changes.join(', '), testpointDetails(row.before), testpointDetails(row.after),
      row.before && row.after ? fmt(Math.hypot(row.after.x - row.before.x, row.after.y - row.before.y), 6) : '']),
    [], ['Net', 'Coverage change', 'Reference testpoints', 'Compared testpoints'],
    ...r.nets.map(n => [n.net, n.status, n.before.join(', '), n.after.join(', ')])];
  return '\uFEFF' + rows.map(row => row.map(value => CsvCell.quoted(value)).join(',')).join('\r\n');
}
let tpReport = null, tpBusy = false, tpMirrorTouched = false;
function invalidateTestpointReport() {
  tpReport = null;
  $('tpReport').innerHTML = '';
  $('tpMessage').textContent = '';
  $('tpExportHtml').disabled = $('tpExportCsv').disabled = true;
}
// The designs open in the tabs (each tab's primary, and its comparison when it
// has one) are the sources, beside a layout ASCII file. A design needs parts
// to have testpoints; one without (a Gerber set) is listed but disabled.
function tpOpenDesigns() {
  const out = [], tabs = typeof tabSet !== 'undefined' && tabSet ? tabSet.items : [];
  for (const tab of tabs) for (const vid of ['primary', 'comparison']) {
    const v = liveVariant(tab, vid), M = v && v.model;
    const restoring = tab.restoreState === 'pending' || tab.restoreState === 'loading';
    if (!M) { if (vid === 'primary' && restoring) out.push({ value: tab.id + ':' + vid, label: (tab.title || 'Saved design') + ' (restoring)', disabled: true }); continue; }
    const hasParts = Object.keys(M.parts || {}).length > 0;
    const name = (v.files && v.files.layout) || tabTitle(tab);
    out.push({ value: tab.id + ':' + vid, tab, vid, name, active: tab.id === tabSet.activeId,
      label: name + (vid === 'comparison' ? ' · comparison' : '') + (hasParts ? '' : ' (no parts)'), disabled: !hasParts });
  }
  return out;
}
function syncTestpointSources() {
  const designs = tpOpenDesigns();
  for (const slot of ['Reference', 'Candidate']) {
    const select = $('tp' + slot + 'Source'), keep = select.value;
    select.textContent = '';
    for (const d of designs) select.add(new Option(d.label, d.value));
    designs.forEach((d, i) => { select.options[i].disabled = d.disabled; });
    select.add(new Option('Layout ASCII file…', 'file'));
    const ok = [...select.options].find(o => o.value === keep && !o.disabled);
    select.value = ok ? keep : 'file';
    $('tp' + slot + 'File').hidden = select.value !== 'file';
  }
}
// Reference: this tab's design. Compared: this tab's comparison, or else the
// first other open design with parts, or else a file.
function defaultTestpointSources() {
  const ok = tpOpenDesigns().filter(d => !d.disabled);
  const ref = ok.find(d => d.active && d.vid === 'primary') || ok[0];
  const cand = ok.find(d => d.active && d.vid === 'comparison') || ok.find(d => d !== ref);
  $('tpReferenceSource').value = ref ? ref.value : 'file';
  $('tpCandidateSource').value = cand ? cand.value : 'file';
  syncTestpointSources();
}
async function testpointSource(slot) {
  const source = $('tp' + slot + 'Source').value;
  if (source !== 'file') {
    const d = tpOpenDesigns().find(x => x.value === source);
    if (!d || !d.tab) throw new Error(slot + ': the selected design is no longer open.');
    return { model: liveVariant(d.tab, d.vid).model, name: d.name };
  }
  const file = $('tp' + slot + 'File').files[0];
  if (!file) throw new Error(slot + ': choose a layout ASCII file.');
  const text = await file.text();
  if (!isLayout(text)) throw new Error(file.name + ': not a recognised layout ASCII file (schematics / netlists are not supported here).');
  const model = buildModel(parseLayout(text));
  if (!model.items.length || !model.bb || !model.bb.every(Number.isFinite)) throw new Error(file.name + ': no valid drawable layout geometry found.');
  return { model, name: file.name };
}
async function runTestpointComparison() {
  if (tpBusy) return;
  invalidateTestpointReport();
  tpBusy = true;
  const controls = [...document.querySelectorAll('#tpSources input, #tpSources select'), $('tpRun')];
  controls.forEach(el => { el.disabled = true; });
  $('tpMessage').textContent = 'Comparing...';
  try {
    const tolerance = +$('tpTolerance').value;
    if ($('tpTolerance').value === '' || !Number.isFinite(tolerance) || tolerance < 0) throw new Error('Same-position tolerance must be a number of 0 mm or more.');
    const reference = await testpointSource('Reference'), candidate = await testpointSource('Candidate');
    const result = compareTestpoints(reference.model, candidate.model, { tolerance });
    if (!tpMirrorTouched) $('tpMirror').checked = result.locations.filter(l => l.side === 'Bottom').length > result.locations.length / 2;
    tpReport = { reference: reference.name, candidate: candidate.name, created: new Date().toISOString(), mirror: $('tpMirror').checked, result };
    $('tpReport').innerHTML = testpointReportMarkup(tpReport);
    tpMapRefresh();
    $('tpMessage').textContent = '';
    $('tpExportHtml').disabled = $('tpExportCsv').disabled = false;
  } catch (e) {
    console.error('Testpoint comparison failed:', e);
    invalidateTestpointReport();
    $('tpMessage').textContent = 'Comparison failed: ' + e.message;
  } finally {
    tpBusy = false;
    controls.forEach(el => { el.disabled = false; });
  }
}
function downloadTestpointReport(format) {
  if (!tpReport) { $('tpMessage').textContent = 'Run a comparison before exporting.'; return; }
  const content = format === 'csv' ? testpointReportCsv(tpReport) :
    '<!DOCTYPE html><html lang="en"><meta charset="utf-8"><title>Testpoint comparison report</title><style>body{font:14px Arial;margin:24px;color:#222}table{border-collapse:collapse;width:100%}td,th{border:1px solid #aaa;padding:6px;text-align:left;vertical-align:top;white-space:pre-line;overflow-wrap:anywhere}th{background:#eee}.warn{color:#943b00}@media print{thead{display:table-header-group}tr{break-inside:avoid}}</style>' +
    testpointReportMarkup(tpReport) + `<script>${tpPlaceLabels}\n${tpMapInit}\ntpMapInit(document.body)();<\/script></html>`;
  const url = URL.createObjectURL(new Blob([content], { type: format === 'csv' ? 'text/csv;charset=utf-8' : 'text/html;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url; link.download = 'testpoint-comparison.' + format;
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
$('btnTestpoints').onclick = () => {
  syncTestpointSources();
  if (!tpReport && !$('tpReferenceFile').files.length && !$('tpCandidateFile').files.length) defaultTestpointSources();
  $('tpDialog').showModal();
};
$('tpClose').onclick = () => $('tpDialog').close();
$('tpDialog').addEventListener('keydown', e => e.stopPropagation());
for (const slot of ['Reference', 'Candidate']) {
  $('tp' + slot + 'Source').onchange = () => { invalidateTestpointReport(); syncTestpointSources(); };
  $('tp' + slot + 'File').onchange = invalidateTestpointReport;
}
$('tpRun').onclick = runTestpointComparison;
const tpMapRefresh = tpMapInit($('tpReport'));
$('tpTolerance').onchange = invalidateTestpointReport;
$('tpMirror').onchange = () => {
  tpMirrorTouched = true;
  if (tpReport) { tpReport.mirror = $('tpMirror').checked; $('tpReport').innerHTML = testpointReportMarkup(tpReport); tpMapRefresh(); }
};
$('tpExportHtml').onclick = () => downloadTestpointReport('html');
$('tpExportCsv').onclick = () => downloadTestpointReport('csv');
