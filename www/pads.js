/* CAMView — PADS Layout ASCII: parser (raw records) and model (drawable items).
 *
 * Moved out of app.js so the Node tests can build a model. A classic script:
 * its top-level declarations (parseLayout, buildModel, mMul, mT, …) are the
 * viewer's globals, as before; under require() they are module.exports.
 * Items keep their true geometry beside the sampled points the viewer draws:
 * segs (lines and arcs of a polyline or polygon, holeSegs for its holes), geo
 * (a pad's shape: circle, rectangle or obround, centre, size, angle) and lw (a
 * text's stroke width), for the route C writers (panel-convert.js).
 */
'use strict';
// ======================= PARSER (PADS ASCII -> raw records) =======================
const tok = s => s.trim().split(/\s+/);
const isNum = s => s !== undefined && /^-?\d*\.?\d+(e[-+]?\d+)?$/i.test(s);

function splitSections(lines) {
  const secs = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^\*([A-Z]+)\*/.exec(lines[i]);
    if (m && m[1] !== 'REMARK' && m[1] !== 'SIGNAL') {
      if (secs.length) secs[secs.length - 1].e = i;
      secs.push({ name: m[1], s: i + 1, e: lines.length });
    }
  }
  return secs;
}

// Reads one drawing piece (LINES / PARTDECAL). Corner arcs: "x y begAng delta bx1 by1 bx2 by2" (start point + arc bbox)
function readPiece(L, i) {
  const h = tok(L[i++]);
  const type = h[0], n = +h[1], w = +h[2], lvl = +h[4];
  const raw = [];
  for (let k = 0; k < n; k++) raw.push(tok(L[i++]).map(Number));
  const pc = { type, w, lvl, extra: h.slice(5) };
  if (/CIR/.test(type) || type === 'CIRCLE') {
    if (raw.length >= 2) {
      const [a, b] = raw;
      pc.circle = { cx: (a[0] + b[0]) / 2, cy: (a[1] + b[1]) / 2, r: Math.hypot(b[0] - a[0], b[1] - a[1]) / 2 };
    }
  } else {
    const pts = [], segs = [];
    pc.closed = /CLS|CLOSED/.test(type);
    raw.forEach((c, k) => {
      pts.push(c[0], c[1]);
      // true geometry: corner k to the next corner, an arc where corner k has one
      const nx = raw[k + 1] || (pc.closed && raw.length > 1 ? raw[0] : null);
      if (c.length >= 8) {
        const cx = (c[4] + c[6]) / 2, cy = (c[5] + c[7]) / 2, r = Math.abs(c[6] - c[4]) / 2;
        arcPts(pts, cx, cy, r, c[2] / 10, c[3] / 10);
        const a1 = (c[2] + c[3]) / 10 * Math.PI / 180;
        if (c[3]) segs.push({ k: 'arc', x0: c[0], y0: c[1], x: nx ? nx[0] : cx + r * Math.cos(a1), y: nx ? nx[1] : cy + r * Math.sin(a1), cx, cy, cw: c[3] < 0 });
      } else if (nx && (nx[0] !== c[0] || nx[1] !== c[1])) segs.push({ k: 'ln', x0: c[0], y0: c[1], x: nx[0], y: nx[1] });
    });
    pc.pts = pts;
    pc.segs = segs;
  }
  pc.fill = /^COP/.test(type);
  return [pc, i];
}

function arcPts(out, cx, cy, r, a0, d) {
  const n = Math.max(2, Math.ceil(Math.abs(d) / 8));
  for (let k = 1; k <= n; k++) {
    const a = (a0 + d * k / n) * Math.PI / 180;
    out.push(cx + r * Math.cos(a), cy + r * Math.sin(a));
  }
}

function readText3(L, i) { // "x y ori level h w mirrored hjust vjust ..." + font + string
  const t = tok(L[i]);
  return [{ x: +t[0], y: +t[1], ori: +t[2], lvl: +t[3], h: +t[4], w: +t[5], mir: t[6] === 'Y', hj: t[7], vj: t[8], str: L[i + 2] || '' }, i + 3];
}
function readLabel3(L, i) { // "VISIBLE x y ori level h w mirrored hjust vjust rightreading" + font + name
  const t = tok(L[i]);
  return [{ vis: t[0], x: +t[1], y: +t[2], ori: +t[3], lvl: +t[4], h: +t[5], w: +t[6], mir: t[7] === 'Y', hj: t[8], vj: t[9], rr: t[10], name: L[i + 2] || '' }, i + 3];
}

function isTextRecord(line) {
  if (!line) return false;
  const t = tok(line);
  return t.length >= 9 && t.slice(0, 6).every(isNum) && /^[YN]$/i.test(t[6]);
}

function parseMiscTree(L, s, e, root) {
  const stack = [root]; let last = null;
  for (let i = s; i < e; i++) {
    const t = L[i].trim();
    if (!t || t.startsWith('*REMARK')) continue;
    if (t === '{') { if (last) { last.ch = []; stack.push(last.ch); } else stack.push([]); continue; }
    if (t === '}') { if (stack.length > 1) stack.pop(); continue; }
    let key, val;
    if (t[0] === '"') { const j = t.indexOf('"', 1); key = t.slice(1, j); val = t.slice(j + 1).trim(); }
    else { const m = /^(\S+)\s*(.*)$/.exec(t); key = m[1].replace(/\.{2,}$/, ''); val = m[2]; }
    last = { key, val };
    stack[stack.length - 1].push(last);
  }
}

function parseLayout(text) {
  const L = text.split(/\r?\n/);
  const R = { header: L[0], units: 1, maxLayer: 2, texts: [], lines: [], vias: {}, decals: {}, ptypes: {}, parts: [], signals: [], pours: [], misc: [] };
  for (const sec of splitSections(L)) {
    const { s, e } = sec;
    let i = s;
    const skip = () => { while (i < e && (!L[i].trim() || L[i].startsWith('*REMARK'))) i++; };
    switch (sec.name) {
      case 'PCB':
        for (i = s; i < e; i++) {
          const t = tok(L[i]);
          if (t[0] === 'UNITS') R.units = +t[1];
          else if (t[0] === 'MAXIMUMLAYER') R.maxLayer = +t[1];
          else if (t[0] === 'JOBNAME') R.job = L[i].replace(/^JOBNAME\s+/, '');
        }
        break;
      case 'TEXT':
        for (skip(); i < e; skip()) { const [tx, ni] = readText3(L, i); R.texts.push(tx); i = ni; }
        break;
      case 'LINES':
        for (skip(); i < e; skip()) {
          const h = tok(L[i++]);
          const item = { name: h[0], type: h[1], x: +h[2], y: +h[3], pieces: [], texts: [] };
          if (i < e && L[i].startsWith('.REUSE.')) i++;
          for (let k = 0; k < +h[4]; k++) { const [pc, ni] = readPiece(L, i); item.pieces.push(pc); i = ni; }
          // Header: name, type, position, piece count, flags, optional text count and signal.
          const hasTextCount = /^\d+$/.test(h[6] || '') && (h.length > 7 || (+h[6] > 0 && i < e && isTextRecord(L[i])));
          const textCount = hasTextCount ? +h[6] : 0;
          item.sig = hasTextCount ? h[7] : h[6];
          for (let k = 0; k < textCount; k++) { const [tx, ni] = readText3(L, i); item.texts.push(tx); i = ni; }
          R.lines.push(item);
        }
        break;
      case 'VIA':
        for (skip(); i < e; skip()) {
          const h = tok(L[i++]);
          const v = { name: h[0], drill: +h[1], stack: [] };
          for (let k = 0; k < +h[2]; k++) { const t = tok(L[i++]); v.stack.push({ lvl: +t[0], size: +t[1], shape: t[2] }); }
          R.vias[v.name] = v;
        }
        break;
      case 'PARTDECAL':
        for (skip(); i < e; skip()) {
          const h = tok(L[i++]);
          const d = { name: h[0], pieces: [], texts: [], labels: [], terms: [], stacks: {} };
          const [np, nt, ns, ntx, nl] = [+h[4], +h[5], +h[6], +h[7], +h[8]];
          for (let k = 0; k < np; k++) { const [pc, ni] = readPiece(L, i); d.pieces.push(pc); i = ni; }
          for (let k = 0; k < ntx; k++) { const [tx, ni] = readText3(L, i); d.texts.push(tx); i = ni; }
          for (let k = 0; k < nl; k++) { const [lb, ni] = readLabel3(L, i); d.labels.push(lb); i = ni; }
          for (let k = 0; k < nt; k++) {
            const m = /^T\s*(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)/.exec(L[i++]);
            d.terms.push({ x: +m[1], y: +m[2], pin: m[5] });
          }
          for (let k = 0; k < ns; k++) {
            const t = tok(L[i++]);
            const st = []; const pin = +t[1];
            for (let q = 0; q < +t[2]; q++) {
              const p = tok(L[i++]);
              st.push({ lvl: +p[0], size: +p[1], shape: p[2], p: p.slice(3) });
            }
            d.stacks[pin] = st;
          }
          R.decals[d.name] = d;
        }
        break;
      case 'PARTTYPE':
        for (i = s; i < e; i++) {
          const t = tok(L[i]);
          if (t.length >= 8 && !L[i].startsWith('*') && isNum(t[3]) && isNum(t[4]) && /^\S+$/.test(t[1]) && !/^(G|S|SIGPIN)$/.test(t[0]))
            R.ptypes[t[0]] = { name: t[0], decals: t[1].split(':'), type: t[2] };
        }
        break;
      case 'PART':
        for (skip(); i < e; skip()) {
          const t = tok(L[i++]);
          if (t.length < 8 || !isNum(t[2])) continue;
          const p = { ref: t[0], ptype: t[1], x: +t[2], y: +t[3], ori: +t[4], glue: t[5], mir: t[6] === 'M', alt: +t[7], labels: [] };
          if (i < e && L[i].startsWith('.REUSE.')) i++;
          const nl = +t[t.length - 1];
          for (let k = 0; k < nl; k++) { const [lb, ni] = readLabel3(L, i); p.labels.push(lb); i = ni; }
          R.parts.push(p);
        }
        break;
      case 'ROUTE': {
        let sig = null, conn = null;
        for (i = s; i < e; i++) {
          const line = L[i], t = tok(line);
          if (!line.trim() || line.startsWith('*REMARK')) continue;
          if (line.startsWith('*SIGNAL*')) { sig = { name: t[1], conns: [] }; R.signals.push(sig); continue; }
          if (!sig) continue;
          if (!isNum(t[0])) { conn = { a: t[0], b: t[1], c: [] }; sig.conns.push(conn); continue; }
          if (!conn) continue;
          const c = { x: +t[0], y: +t[1], lvl: +t[2], w: +t[3], flags: +t[4] };
          for (let k = 5; k < t.length; k++) {
            if (t[k] === 'CW' || t[k] === 'CCW') c.arc = t[k];
            else if (R.vias[t[k]]) c.via = t[k];
          }
          conn.c.push(c);
        }
        break;
      }
      case 'POUR':
        for (skip(); i < e; skip()) {
          const h = tok(L[i++]);
          const pr = { name: h[0], type: h[1], x: +h[2], y: +h[3], owner: h[6], sig: h[7], polys: [] };
          for (let k = 0; k < +h[4]; k++) {
            const ph = tok(L[i++]);
            const n = +ph[1] + +ph[2];
            const raw = [];
            for (let q = 0; q < n; q++) raw.push(tok(L[i++]).map(Number));
            // Pour arcs: a 4-value line is the arc CENTRE "cx cy begAng delta", running from previous to next corner
            const pts = [], segs = [];
            let prev = null, arc = null; // true geometry: an arc runs from the corner before it to the corner after it
            const endArc = (x, y) => { segs.push({ k: 'arc', x0: prev[0], y0: prev[1], x, y, cx: arc.cx, cy: arc.cy, cw: arc.cw }); prev = [x, y]; arc = null; };
            for (const c of raw) {
              if (c.length >= 4 && pts.length >= 2) {
                const px = pts[pts.length - 2], py = pts[pts.length - 1], r = Math.hypot(px - c[0], py - c[1]);
                if (arc) endArc(px, py);
                arcPts(pts, c[0], c[1], r, c[2] / 10, c[3] / 10);
                arc = { cx: c[0], cy: c[1], cw: c[3] < 0 };
              } else {
                if (prev && arc) endArc(c[0], c[1]);
                else if (prev && (prev[0] !== c[0] || prev[1] !== c[1])) segs.push({ k: 'ln', x0: prev[0], y0: prev[1], x: c[0], y: c[1] });
                pts.push(c[0], c[1]);
                prev = [c[0], c[1]];
              }
            }
            if (arc && prev) endArc(pts[pts.length - 2], pts[pts.length - 1]);
            if (ph[0] !== 'SEG' && segs.length && pts.length >= 6) {
              const a = segs[0], z = segs[segs.length - 1];
              if (z.x !== a.x0 || z.y !== a.y0) segs.push({ k: 'ln', x0: z.x, y0: z.y, x: a.x0, y: a.y0 });
            }
            pr.polys.push({ kind: ph[0], w: +ph[3], lvl: +ph[4], pts, segs });
          }
          R.pours.push(pr);
        }
        break;
      case 'MISC':
        parseMiscTree(L, s, e, R.misc);
        break;
    }
  }
  return R;
}

function parseSchematic(text) {
  const L = text.split(/\r?\n/);
  const S = { parts: {}, nets: {} };
  for (const sec of splitSections(L)) {
    if (sec.name === 'PART') {
      for (let i = sec.s; i < sec.e; i++) {
        const t = tok(L[i]);
        if (!L[i].trim() || L[i].startsWith('*') || L[i].startsWith('.REUSE.')) continue;
        if (t.length >= 2 && !isNum(t[0]) && /^[A-Za-z]/.test(t[0]) && !/^(VALUE|BOTH|NONE|NAME|FULL_NAME|Regular|Bold|Italic|Underline)$/.test(t[0]) && (t.length === 2 || isNum(t[2])))
          S.parts[t[0]] = t[1];
      }
    } else if (sec.name === 'NET') {
      let net = null;
      for (let i = sec.s; i < sec.e; i++) {
        const line = L[i];
        const m = /^\*Signal\*\s+(\S+)/i.exec(line);
        if (m) { net = S.nets[m[1]] || (S.nets[m[1]] = []); continue; }
        if (!net) continue;
        for (const p of tok(line)) if (/^[^.\s{}]+\.[^.\s]+$/.test(p)) net.push(p);
      }
    }
  }
  return S;
}
// ======================= MODEL (raw records -> drawable items) =======================
// Affine matrices use the canvas convention [a,b,c,d,e,f]: x' = a*x + c*y + e, y' = b*x + d*y + f
const mMul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const mT = (x, y) => [1, 0, 0, 1, x, y];
const mR = deg => { const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); return [c, s, -s, c, 0, 0]; };
const mS = (sx, sy) => [sx, 0, 0, sy, 0, 0];
const mApply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
// mm per design unit (PADS UNITS: 0 mils, 1 mm, 2 inches)
const unitMM = units => units === 1 ? 1 : units === 2 ? 25.4 : 0.0254;
// a line or arc primitive ({ k, x0, y0, x, y, cx, cy, cw }) moved by m; a mirror turns an arc's direction
const mSeg = (m, p) => { const [x0, y0] = mApply(m, p.x0, p.y0), [x, y] = mApply(m, p.x, p.y); if (p.k !== 'arc') return { k: 'ln', x0, y0, x, y }; const [cx, cy] = mApply(m, p.cx, p.cy); return { k: 'arc', x0, y0, x, y, cx, cy, cw: (m[0] * m[3] - m[1] * m[2] < 0) !== p.cw }; };
const mPts = (m, pts) => { const o = new Array(pts.length); for (let k = 0; k < pts.length; k += 2) { o[k] = m[0] * pts[k] + m[2] * pts[k + 1] + m[4]; o[k + 1] = m[1] * pts[k] + m[3] * pts[k + 1] + m[5]; } return o; };

function bboxOf(it) {
  if (it.t === 'circ') { const r = it.r + (it.fill ? 0 : it.w / 2); return [it.cx - r, it.cy - r, it.cx + r, it.cy + r]; }
  if (it.t === 'text') { const r = it.h * Math.max(1, it.str.length) * 0.8; return [it.m[4] - r, it.m[5] - r, it.m[4] + r, it.m[5] + r]; }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const p = it.pts;
  for (let k = 0; k < p.length; k += 2) { if (p[k] < x0) x0 = p[k]; if (p[k] > x1) x1 = p[k]; if (p[k + 1] < y0) y0 = p[k + 1]; if (p[k + 1] > y1) y1 = p[k + 1]; }
  const h = (it.w || 0) / 2;
  return [x0 - h, y0 - h, x1 + h, y1 + h];
}

function findAll(nodes, key, out = []) {
  for (const n of nodes) { if (n.key === key) out.push(n); if (n.ch) findAll(n.ch, key, out); }
  return out;
}

function buildModel(R) {
  const M = { R, items: [], layers: {}, parts: {}, nets: {}, pinNet: {}, maxLayer: R.maxLayer, units: R.units };
  M.unit = R.units === 1 ? 'mm' : R.units === 2 ? 'in' : 'mil';
  const max = R.maxLayer;

  // ---- layer table from *MISC* LAYER DATA
  for (const n of findAll(R.misc, 'LAYER')) {
    if (!n.ch) continue;
    const g = k => (n.ch.find(c => c.key === k) || {}).val;
    const num = +n.val;
    if (!g('LAYER_NAME') || M.layers[num]) continue;
    M.layers[num] = { num, name: g('LAYER_NAME'), type: g('LAYER_TYPE') || '', assoc: { silk: g('ASSOCIATED_SILK_SCREEN'), paste: g('ASSOCIATED_PASTE_MASK'), mask: g('ASSOCIATED_SOLDER_MASK'), assy: g('ASSOCIATED_ASSEMBLY') } };
  }
  for (let k = 1; k <= max; k++) if (!M.layers[k]) M.layers[k] = { num: k, name: k === 1 ? 'Top' : k === max ? 'Bottom' : 'Inner ' + k, type: 'ROUTING', assoc: {} };
  for (const l of Object.values(M.layers)) l.copper = l.num >= 1 && l.num <= max;
  const byName = {}; for (const l of Object.values(M.layers)) byName[l.name] = l.num;
  // top/bottom side assignment and the mirror map used for parts placed on the bottom
  const flipMap = {};
  for (let k = 1; k <= max; k++) flipMap[k] = max + 1 - k;
  for (const kind of ['silk', 'paste', 'mask', 'assy']) {
    const t = byName[(M.layers[1].assoc || {})[kind]], b = byName[(M.layers[max].assoc || {})[kind]];
    if (t && b) { flipMap[t] = b; flipMap[b] = t; }
    if (t) M.layers[t].side = 'top';
    if (b) M.layers[b].side = 'bottom';
  }
  M.layers[1].side = 'top'; M.layers[max].side = 'bottom';
  for (let k = 2; k < max; k++) M.layers[k].side = 'inner';
  M.flipMap = flipMap;
  M.layers.BOARD = { num: 'BOARD', name: 'Board outline', pseudo: true };
  M.layers.DRILL = { num: 'DRILL', name: 'Drill holes', pseudo: true };
  M.layers.KEEPOUT = { num: 'KEEPOUT', name: 'Keepouts', pseudo: true };
  const ensureLayer = n => { if (!M.layers[n]) M.layers[n] = { num: n, name: 'Layer ' + n, type: '' }; return n; };

  const add = it => { it.bb = bboxOf(it); M.items.push(it); ensureLayer(it.L); return it; };
  const addPiece = (pc, m, L, extra) => {
    if (pc.circle) {
      const [cx, cy] = mApply(m, pc.circle.cx, pc.circle.cy);
      return add(Object.assign({ t: 'circ', L, cx, cy, r: pc.circle.r, w: pc.w, fill: pc.fill }, extra));
    }
    if (!pc.pts || pc.pts.length < 4) return null;
    return add(Object.assign({ t: 'poly', L, pts: mPts(m, pc.pts), segs: pc.segs && pc.segs.map(p => mSeg(m, p)), w: pc.w, closed: pc.closed, fill: pc.fill }, extra));
  };
  const addText = (tx, m, L, str, extra) => {
    if (!str) return;
    add(Object.assign({ t: 'text', L, m: mMul(m, mMul(mMul(mT(tx.x, tx.y), mR(tx.ori)), mS(tx.mir ? -1 : 1, 1))), h: tx.h, lw: tx.w, hj: tx.hj, vj: tx.vj, str }, extra));
  };

  // ---- part attributes (*MISC* ATTRIBUTE VALUES -> PART name { key value })
  const attrs = {};
  for (const n of findAll(R.misc, 'PART')) if (n.ch) { const a = attrs[n.val] = {}; for (const c of n.ch) a[c.key] = c.val; }

  // ---- nets from *ROUTE* connections
  const netOf = name => M.nets[name] || (M.nets[name] = { name, pins: new Set(), bb: null });
  for (const sg of R.signals) {
    const net = netOf(sg.name);
    for (const c of sg.conns) for (const p of [c.a, c.b]) if (p && p.includes('.')) { net.pins.add(p); M.pinNet[p] = sg.name; }
  }

  // ---- free text and 2D lines / board outline / copper
  for (const tx of R.texts) addText(tx, mT(0, 0), tx.lvl, tx.str, { cls: 'text' });
  for (const li of R.lines) {
    const m = mT(li.x, li.y);
    const isBoard = li.type === 'BOARD';
    for (const pc of li.pieces) {
      const kpt = li.type === 'KEEPOUT' || /^KPT/.test(pc.type);
      const L = isBoard ? 'BOARD' : kpt ? 'KEEPOUT' : pc.lvl;
      addPiece(pc, m, L, { cls: isBoard ? 'board' : kpt ? 'keepout' : li.type === 'COPPER' ? 'copper' : 'line', name: li.name, restr: kpt ? pc.extra.join(' ') : undefined, kLvl: kpt ? pc.lvl : undefined, net: li.sig && M.nets[li.sig] ? li.sig : undefined });
    }
    for (const tx of li.texts) addText(tx, m, tx.lvl, tx.str, { cls: 'text', name: li.name });
  }

  // ---- parts
  const lvlMap = (lvl, mir) => mir ? (flipMap[lvl] || lvl) : lvl;
  for (const p of R.parts) {
    let decalName, ptype = p.ptype;
    if (ptype.includes('@')) [ptype, decalName] = ptype.split('@');
    const pt = R.ptypes[ptype];
    if (!decalName) decalName = pt ? (pt.decals[p.alt > 0 ? p.alt : 0] || pt.decals[0]) : ptype;
    const dec = R.decals[decalName];
    // bottom-side parts: PADS applies the mirror after the rotation (rotation runs clockwise as seen from the top)
    const m = mMul(mMul(mT(p.x, p.y), mS(p.mir ? -1 : 1, 1)), mR(p.ori));
    const part = M.parts[p.ref] = { ref: p.ref, ptype, decal: decalName, x: p.x, y: p.y, ori: p.ori, rot: (((p.mir ? 180 - p.ori : p.ori) % 360) + 360) % 360, mir: p.mir, glue: p.glue, attrs: attrs[p.ref] || {}, items: [], pins: [], bb: null };
    const ex = { part: p.ref };
    const push = it => { if (it) part.items.push(it); };
    if (!dec) { console.warn('Missing decal', decalName, 'for', p.ref); continue; }
    for (const pc of dec.pieces) {
      if (pc.type === 'TAG') continue;
      if (/^KPT/.test(pc.type)) { push(addPiece(pc, m, 'KEEPOUT', Object.assign({ cls: 'keepout', restr: pc.extra.join(' '), kLvl: lvlMap(pc.lvl, p.mir) }, ex))); continue; }
      push(addPiece(pc, m, lvlMap(pc.lvl, p.mir), Object.assign({ cls: /^COP/.test(pc.type) ? 'copper' : 'outline' }, ex)));
    }
    for (const tx of dec.texts) addText(tx, m, lvlMap(tx.lvl, p.mir), tx.str, Object.assign({ cls: 'text' }, ex));
    // labels (ref des, value, attributes)
    for (const lb of p.labels) {
      if (lb.vis === 'NONE') continue;
      const nm = lb.name;
      let val = nm === 'Ref.Des.' ? p.ref : nm === 'Part Type' ? ptype : part.attrs[nm];
      if (val === undefined) continue;
      const str = lb.vis === 'VALUE' || nm === 'Ref.Des.' ? val : lb.vis === 'NAME' ? nm : nm + ' ' + val;
      addText(lb, m, lvlMap(lb.lvl, p.mir), str, Object.assign({ cls: 'label', ref: nm === 'Ref.Des.' }, ex));
    }
    // pads
    dec.terms.forEach((tm, idx) => {
      const st = dec.stacks[idx + 1] || dec.stacks[0] || [];
      const pinName = p.ref + '.' + tm.pin;
      const net = M.pinNet[pinName];
      const pin = { name: tm.pin, full: pinName, net, items: [] };
      part.pins.push(pin);
      const [wx, wy] = mApply(m, tm.x, tm.y);
      pin.x = wx; pin.y = wy;
      let drill = 0, slot = null, plated = true;
      for (const s of st) {
        if (s.lvl === -2) ({ drill, slot, plated } = padDrill(s));
        if (!(s.size > 0)) continue;
        let layers;
        if (s.lvl === -2) layers = [1];
        else if (s.lvl === 0) layers = [max];
        else if (s.lvl === -1) { layers = []; for (let k = 2; k < max; k++) layers.push(k); }
        else layers = [s.lvl];
        for (const lv of layers) {
          const it = padItem(s, tm.x, tm.y, m);
          if (!it) continue;
          Object.assign(it, { L: lvlMap(lv, p.mir), cls: 'pad', part: p.ref, pin: tm.pin, net, shape: s.shape, size: s.size, drill, wx, wy });
          add(it); part.items.push(it); pin.items.push(it);
        }
      }
      if (drill > 0) {
        const it = slot ? padItem({ size: drill, shape: 'OF', p: [slot.ori, slot.len, 0] }, tm.x, tm.y, m) : { t: 'circ', cx: wx, cy: wy, r: drill / 2, w: 0, fill: true };
        Object.assign(it, { L: 'DRILL', cls: 'drill', part: p.ref, pin: tm.pin, net, drill, plated });
        add(it); part.items.push(it);
      }
      pin.drill = drill;
    });
    part.bb = unionBB(part.items.filter(it => it.t !== 'text').map(it => it.bb));
  }

  // ---- routes, vias, unrouted connections
  for (const sg of R.signals) {
    for (const cn of sg.conns) {
      const c = cn.c;
      for (let k = 0; k < c.length - 1; k++) {
        const a = c[k], b = c[k + 1];
        if (b.arc && k + 2 < c.length) { // b is an arc centre
          const e = c[k + 2];
          const r = Math.hypot(a.x - b.x, a.y - b.y);
          const a0 = Math.atan2(a.y - b.y, a.x - b.x) * 180 / Math.PI;
          let a1 = Math.atan2(e.y - b.y, e.x - b.x) * 180 / Math.PI;
          let d = a1 - a0;
          if (b.arc === 'CCW') { while (d <= 0) d += 360; } else { while (d >= 0) d -= 360; }
          const pts = [a.x, a.y]; arcPts(pts, b.x, b.y, r, a0, d);
          if (a.lvl > 0 && a.lvl <= max) add({ t: 'poly', L: a.lvl, pts, segs: [{ k: 'arc', x0: a.x, y0: a.y, x: e.x, y: e.y, cx: b.x, cy: b.y, cw: b.arc !== 'CCW' }], w: a.w, cls: 'trace', net: sg.name, conn: cn });
          k++;
          continue;
        }
        if (a.lvl > max || a.lvl <= 0) continue; // 65 = end marker, 0 = connection through pour/plane
        if (a.x === b.x && a.y === b.y) continue;
        add({ t: 'poly', L: a.lvl, pts: [a.x, a.y, b.x, b.y], w: a.w, cls: 'trace', net: sg.name, conn: cn });
      }
      for (const v of c) if (v.via) addVia(M, add, R.vias[v.via], v.x, v.y, sg.name);
    }
  }

  // ---- pours
  // POUROUT = drawn pour boundary, HATOUT = flooded copper (CUTOUT pieces are holes in it), VOIDOUT = void area.
  // The copper is drawn only from HATOUT; a POUROUT is just the boundary and is drawn dashed.
  for (const pr of R.pours) {
    let last = null;
    for (const pl of pr.polys) {
      const pts = pl.pts.map((v, k) => v + (k % 2 ? pr.y : pr.x)), segs = pl.segs.map(p => mSeg(mT(pr.x, pr.y), p));
      if (/CUT/.test(pl.kind) && last && last.holes) { last.holes.push(pts); last.holeSegs.push(segs); continue; }
      const seg = pl.kind === 'SEG';
      const it = add({ t: 'poly', L: pl.lvl, pts, segs, w: pl.w, closed: !seg, fill: !seg && pr.type !== 'POUROUT' && pr.type !== 'VOIDOUT', cls: pr.type === 'POUROUT' ? 'pourout' : pr.type === 'VOIDOUT' ? 'void' : 'pour', net: pr.sig, name: pr.name });
      if (it.fill) { it.holes = []; it.holeSegs = []; last = it; }
    }
  }

  // ---- bookkeeping
  for (const it of M.items) {
    if (it.net) { const n = netOf(it.net); n.bb = unionBB([n.bb, it.bb]); }
    const l = M.layers[it.L]; l.count = (l.count || 0) + 1;
  }
  const board = M.items.filter(it => it.L === 'BOARD');
  M.bb = unionBB((board.length ? board : M.items).map(it => it.bb));
  M.allBB = unionBB(M.items.map(it => it.bb));
  if (/-BASIC!/i.test(R.header)) {
    // PADS BASIC coordinates are 1/38100 mil, regardless of the displayed unit.
    const perUnit = { 0: 38100, 1: 1500000, 2: 38100000 }[R.units];
    if (!perUnit) throw new Error('Unsupported BASIC layout unit code: ' + R.units);
    scaleModel(M, 1 / perUnit);
  }
  return M;
}

function scaleModel(M, scale) {
  const scaleBB = bb => { if (bb) for (let i = 0; i < bb.length; i++) bb[i] *= scale; };
  const lengths = ['cx', 'cy', 'r', 'w', 'h', 'wx', 'wy', 'size', 'drill'];
  for (const it of M.items) {
    for (const key of lengths) if (it[key] !== undefined) it[key] *= scale;
    if (it.pts) for (let i = 0; i < it.pts.length; i++) it.pts[i] *= scale;
    if (it.holes) for (const h of it.holes) for (let i = 0; i < h.length; i++) h[i] *= scale;
    if (it.m) { it.m[4] *= scale; it.m[5] *= scale; }
    if (it.lw !== undefined) it.lw *= scale;
    const scaleSeg = p => { for (const key of ['x0', 'y0', 'x', 'y', 'cx', 'cy']) if (p[key] !== undefined) p[key] *= scale; };
    if (it.segs) it.segs.forEach(scaleSeg);
    if (it.holeSegs) for (const h of it.holeSegs) h.forEach(scaleSeg);
    if (it.geo) for (const key of ['x', 'y', 'w', 'h', 'd']) if (it.geo[key] !== undefined) it.geo[key] *= scale;
    scaleBB(it.bb);
  }
  for (const p of Object.values(M.parts)) {
    p.x *= scale; p.y *= scale; scaleBB(p.bb);
    for (const pin of p.pins) { pin.x *= scale; pin.y *= scale; pin.drill *= scale; }
  }
  for (const net of Object.values(M.nets)) scaleBB(net.bb);
  scaleBB(M.bb); scaleBB(M.allBB);
}

function addVia(M, add, v, x, y, net) {
  if (!v) return;
  const max = M.maxLayer;
  for (const s of v.stack) {
    if (!(s.size > 0)) continue;
    const layers = s.lvl === -2 ? [1] : s.lvl === 0 ? [max] : s.lvl === -1 ? Array.from({ length: Math.max(0, max - 2) }, (_, k) => k + 2) : [];
    for (const L of layers) add({ t: 'circ', L, cx: x, cy: y, r: s.size / 2, w: 0, fill: true, cls: 'via', net, via: v.name, drill: v.drill, size: s.size });
  }
  if (v.drill > 0) add({ t: 'circ', L: 'DRILL', cx: x, cy: y, r: v.drill / 2, w: 0, fill: true, cls: 'drill', net, via: v.name, drill: v.drill });
}

function padDrill(s) {
  // first stack line carries the drill: R [drill [P|N]], S [corner drill [P|N]], RF/RT [ori len off corner drill [P|N]], OF [ori len off drill [P slotOri slotLen slotOff]]
  const idx = { R: 0, S: 1, RF: 4, RT: 4, ST: 4, OF: 3, O: 0, OD: 0, A: 0 }[s.shape] ?? 0;
  const drill = +s.p[idx] || 0;
  let plated = s.p[idx + 1] !== 'N', slot = null;
  if (s.shape === 'OF' && s.p[idx + 1] === 'P' && isNum(s.p[idx + 2]) && +s.p[idx + 3] > 0) slot = { ori: +s.p[idx + 2], len: +s.p[idx + 3] };
  return { drill, plated, slot };
}

function padItem(s, tx, ty, m) {
  const sz = s.size;
  const fin = /^(RF|OF|RT|ST)$/.test(s.shape);
  // geo: the pad's true shape (s: 'c' circle d, 'r' rectangle / 'o' obround w × h at ang degrees), centre x, y
  const angOf = q => Math.atan2(q[1], q[0]) * 180 / Math.PI;
  if (s.shape === 'S') {
    const h = sz / 2, [x, y] = mApply(m, tx, ty);
    return { t: 'poly', pts: mPts(m, [tx - h, ty - h, tx + h, ty - h, tx + h, ty + h, tx - h, ty + h]), closed: true, fill: true, w: 0, geo: { s: 'r', x, y, w: sz, h: sz, ang: angOf(m) } };
  }
  if (fin) {
    const ori = +s.p[0] || 0, len = Math.max(+s.p[1] || sz, sz), off = +s.p[2] || 0;
    const lm = mMul(m, mMul(mT(tx, ty), mMul(mR(ori), mT(off, 0))));
    const hl = len / 2, hw = sz / 2;
    let pts;
    if (s.shape === 'OF') { // oval finger
      const r = hw, c = hl - r;
      pts = [c, -r];
      arcPts(pts, c, 0, r, -90, 180);
      pts.push(-c, r);
      arcPts(pts, -c, 0, r, 90, 180);
    } else pts = [-hl, -hw, hl, -hw, hl, hw, -hl, hw];
    const [x, y] = mApply(lm, 0, 0);
    return { t: 'poly', pts: mPts(lm, pts), closed: true, fill: true, w: 0, geo: { s: s.shape === 'OF' ? 'o' : 'r', x, y, w: len, h: sz, ang: angOf(lm) } };
  }
  const [cx, cy] = mApply(m, tx, ty);
  return { t: 'circ', cx, cy, r: sz / 2, w: 0, fill: true };
}

function unionBB(list) {
  let b = null;
  for (const x of list) {
    if (!x) continue;
    if (!b) b = x.slice();
    else { if (x[0] < b[0]) b[0] = x[0]; if (x[1] < b[1]) b[1] = x[1]; if (x[2] > b[2]) b[2] = x[2]; if (x[3] > b[3]) b[3] = x[3]; }
  }
  return b;
}

if (typeof module === 'object' && module.exports) module.exports = { parseLayout, parseSchematic, buildModel, scaleModel, bboxOf, unionBB, findAll, mMul, mT, mR, mS, mApply, mPts, mSeg, unitMM };
