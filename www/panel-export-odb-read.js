/* CAMView — ODB++ job readers and board-step cut helpers.
 *
 * Part of panel-export-odb.js, split out by topic: the matrix/step-header/
 * feature readers, the board profile rewrite, and the cut of a board step's
 * features at the cut line. Pure data in / data out; no DOM. Loaded as a
 * classic script (window.PanelExportOdbRead) and via require() in Node. */
(function (root, factory) {
  const req = n => (typeof require === 'function' ? require(n) : null);
  const api = factory(
    root.Panel || req('./panel.js'),
    root.PanelMill || req('./panel-mill.js'),
    root.PanelExportRead || req('./panel-export-read.js'),
    root.PanelExportWrite || req('./panel-export-write.js'),
    root.OdbFeatures || req('./odb-features.js'),
    root.PanelClip || req('./panel-clip.js')
  );
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PanelExportOdbRead = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Panel, PM, PanelExportRead, PanelExportWrite, OdbFeatures, PanelClip) {
  'use strict';
  const { MM, num, opOnCircle } = PanelExportRead;
  const { capsule, edgeLoops, hull } = PanelExportWrite;
  // A DOCUMENT layer whose name says it is a silkscreen, soldermask or paste
  // plot (some exporters file their CAM plots so, e.g. "PLOT-SILKSCREEN-TOP.DOC"):
  // [kind, side], else null. Assembly and fab drawings stay documents.
  function odbDocRole(l) {
    if (String(l.TYPE || '').toUpperCase() !== 'DOCUMENT') return null;
    const n = String(l.NAME || '').toLowerCase();
    if (/assem|assy|drawing|dwg|fab|drill|place|courtyard/.test(n)) return null;
    const kind = /silk|legend|overlay|nomenclature/.test(n) ? 'silk' : /solder.?mask|(?:^|[^a-z])mask/.test(n) ? 'mask' : /paste/.test(n) ? 'paste' : null;
    return kind ? [kind, /bot/.test(n) ? 'bottom' : 'top'] : null;
  }

  // matrix/matrix -> { steps: [{ COL, NAME }], layers: [{ ROW, NAME, TYPE, … }] } (keys upper case, values as written)
  function odbMatrix(text) {
    const steps = [], layers = [];
    for (const m of String(text).matchAll(/\b(LAYER|STEP)\s*\{([^}]*)\}/g)) {
      const o = {};
      for (const line of m[2].split(/\r?\n/)) { const kv = line.match(/^\s*([A-Z_0-9]+)\s*=\s*(.*?)\s*$/); if (kv) o[kv[1]] = kv[2]; }
      (m[1] === 'LAYER' ? layers : steps).push(o);
    }
    layers.sort((a, b) => (+a.ROW || 0) - (+b.ROW || 0));
    return { steps, layers };
  }
  // stephdr / info key=value lines and STEP-REPEAT blocks
  function odbStepHeader(text) {
    const o = { repeats: [] };
    const body = String(text || '').replace(/STEP-REPEAT\s*\{([^}]*)\}/g, (_, b) => {
      const r = {};
      for (const line of b.split(/\r?\n/)) { const kv = line.match(/^\s*([A-Z_0-9]+)\s*=\s*(.*?)\s*$/); if (kv) r[kv[1]] = kv[2]; }
      o.repeats.push(r);
      return '';
    });
    for (const line of body.split(/\r?\n/)) { const kv = line.match(/^\s*([A-Z_0-9]+)\s*=\s*(.*?)\s*$/); if (kv) o[kv[1]] = kv[2]; }
    return o;
  }
  const odbUnitsOf = (hdr, info) => { const u = (hdr && hdr.UNITS) || (info && info.UNITS) || 'INCH'; return /^MM$/i.test(u) ? 1 : MM; };
  // .pad_usage options (ODB++ 8.1 system attributes): toeprint, via, g_fiducial, l_fiducial, tooling_hole, bond_finger
  const PAD_USAGE = { toeprint: 0, via: 1, g_fiducial: 2, l_fiducial: 3, tooling_hole: 4, bond_finger: 5 };
  const DRILL_KIND = { plated: 0, non_plated: 1, via: 2 };
  // A features file in mm. feats: { rec: 'P', x, y, d, attrs } (round pad) | { rec: 'L', x0, y0, x1, y1, d, attrs } |
  // { rec: 'S', ring: [x0, y0, …] } (one island); attrs: { name: value | true }.
  function odbFeatures(feats) {
    const syms = [], symIx = {}, attrs = [], attrIx = {};
    const sym = d => { const n = 'r' + num(d * 1000); if (!(n in symIx)) { symIx[n] = syms.length; syms.push(n); } return symIx[n]; };
    const att = a => {
      if (!a) return '';
      const parts = [];
      for (const [k, v] of Object.entries(a)) { if (!(k in attrIx)) { attrIx[k] = attrs.length; attrs.push(k); } parts.push(v === true ? String(attrIx[k]) : attrIx[k] + '=' + v); }
      return parts.length ? ' ;' + parts.join(',') : '';
    };
    const body = [];
    for (const f of feats) {
      if (f.rec === 'P') body.push('P ' + num(f.x) + ' ' + num(f.y) + ' ' + sym(f.d) + ' P 0 0' + att(f.attrs));
      else if (f.rec === 'L') body.push('L ' + num(f.x0) + ' ' + num(f.y0) + ' ' + num(f.x1) + ' ' + num(f.y1) + ' ' + sym(f.d) + ' P 0' + att(f.attrs));
      else if (f.rec === 'S' && f.polys) {
        // islands clockwise, holes counter-clockwise (as KiCad writes them); lines and arcs
        body.push('S P 0' + att(f.attrs));
        for (const { hole, loop } of f.polys) {
          const ccw = PM.area(loop) > 0, L = ccw === !!hole ? loop : loop.slice().reverse().map(PM.reverse);
          body.push('OB ' + num(L[0].x0) + ' ' + num(L[0].y0) + (hole ? ' H' : ' I'));
          for (const o of L) body.push(o.k === 'arc' ? 'OC ' + num(o.x) + ' ' + num(o.y) + ' ' + num(o.cx) + ' ' + num(o.cy) + (o.cw ? ' Y' : ' N') : 'OS ' + num(o.x) + ' ' + num(o.y));
          body.push('OE');
        }
        body.push('SE');
      } else if (f.rec === 'S') {
        const r = f.ring;
        body.push('S P 0' + att(f.attrs), 'OB ' + num(r[0]) + ' ' + num(r[1]) + ' I');
        for (let i = 2; i < r.length; i += 2) body.push('OS ' + num(r[i]) + ' ' + num(r[i + 1]));
        if (r[r.length - 2] !== r[0] || r[r.length - 1] !== r[1]) body.push('OS ' + num(r[0]) + ' ' + num(r[1]));
        body.push('OE', 'SE');
      }
    }
    return ['UNITS=MM', '#', '#Num Features', '#', 'F ' + feats.length, '', '#', '#Feature symbol names', '#', ...syms.map((s, i) => '$' + i + ' ' + s),
      '', '#', '#Feature attribute names', '#', ...attrs.map((s, i) => '@' + i + ' ' + s), '', '#', '#Feature attribute text strings', '#',
      '#', '#Layer features', '#', ...body].join('\n') + '\n';
  }
  const odbBlock = (kind, o) => kind + ' {\n' + Object.entries(o).map(([k, v]) => '    ' + k + '=' + v).join('\n') + '\n}\n';


  // files: Map(lower-case path -> latin-1 text) of the source job, as the viewer read it; P: Panel.layout(...)
  // of the open board (model mm = the board step's coordinates in mm). opts: { name, source, step (the step shown) }.
  // Returns { files: [{ name, data }], report, base, step } with every path under `<base>-panel/`.
  // A step's profile (or any surface features) as closed loops of lines and arcs in mm.
  function odbLoops(text, k) {
    const prims = [];
    let start = null, cur = null;
    const n = v => +v * k;
    for (const raw of String(text || '').split(/\r?\n/)) {
      const f = raw.trim().split(/\s+/);
      if (f[0] === 'OB') { start = cur = [n(f[1]), n(f[2])]; }
      else if (f[0] === 'OS' && cur) { const q = [n(f[1]), n(f[2])]; prims.push({ k: 'ln', x0: cur[0], y0: cur[1], x: q[0], y: q[1] }); cur = q; }
      else if (f[0] === 'OC' && cur) { const q = [n(f[1]), n(f[2])]; prims.push({ k: 'arc', x0: cur[0], y0: cur[1], x: q[0], y: q[1], cx: n(f[3]), cy: n(f[4]), cw: /^y/i.test(f[5] || '') }); cur = q; }
      else if (f[0] === 'OE') { if (cur && start && (cur[0] !== start[0] || cur[1] !== start[1])) prims.push({ k: 'ln', x0: cur[0], y0: cur[1], x: start[0], y: start[1] }); cur = start = null; }
    }
    return edgeLoops(prims, null).loops;
  }

  // Replace the arc run of one edge half-hole in a true-geometry loop by the
  // straight chord from its start to its end. Returns the new loop, or null
  // when this loop does not carry that notch.
  function replaceEdgeRun(loop, e) {
    const n = loop.length;
    for (let i = 0; i < n; i++) {
      for (const rev of [false, true]) {
        const from = rev ? e.to : e.from, to = rev ? e.from : e.to;
        const p = loop[i];
        if (Math.hypot(p.x0 - from[0], p.y0 - from[1]) > 0.1) continue;
        let q = i, ok = false, len = 0;
        for (let k = 0; k < n; k++) {
          const cur = loop[q];
          if (!opOnCircle(cur, [e])) break;
          len++;
          if (Math.hypot(cur.x - to[0], cur.y - to[1]) <= 0.1) { ok = true; break; }
          q = (q + 1) % n;
          if (q === i) break;
        }
        if (!ok) continue;
        const line = { k: 'ln', x0: from[0], y0: from[1], x: to[0], y: to[1] };
        if (i + len <= n) {
          const out = loop.slice(0, i).concat([line], loop.slice(i + len));
          return out;
        }
        const out = loop.slice(i).concat(loop.slice(0, i));
        out.splice(0, len, line);
        return out;
      }
    }
    return null;
  }

  // A board step's profile without its drilled round cut-outs. The child step
  // is repeated whole by every copy, so one rewrite covers them all; the holes
  // are added on the panel step's drill layer instead. Returns { text, removed,
  // failed } — failed leaves the profile as it was (and the caller keeps the
  // circles routed) when it cannot be rebuilt safely.
  function profileWithoutCircles(text, circles, k, edgeHoles = []) {
    if (!text || ((!circles || !circles.length) && (!edgeHoles || !edgeHoles.length))) return { text, removed: 0, failed: false, matched: [], edges: 0 };
    // only rebuild a plain profile (surfaces, lines/arcs, units): anything else
    // is left as it was rather than losing features
    const plain = String(text).split(/\r?\n/).every(line => {
      const s = line.trim(), f = s.split(/\s+/);
      return !s || s[0] === '#' || /^UNITS=/i.test(s) || /^U\s+(MM|INCH)$/i.test(s) || ['S', 'OB', 'OS', 'OC', 'OE', 'SE'].includes(f[0]);
    });
    if (!plain) return { text, removed: 0, failed: true, matched: [], edges: 0 };
    const loops = odbLoops(text, k);
    if (!loops.length) return { text, removed: 0, failed: false, matched: [], edges: 0 };
    const keep = [], matched = [];
    let removed = 0;
    for (const l of loops) {
      const c = Panel.circleOfLoop(l);
      const hit = c && circles.find(q => Math.abs(c.x - q.x) <= 0.05 && Math.abs(c.y - q.y) <= 0.05 && Math.abs(c.r - q.d / 2) <= 0.05);
      if (hit) { removed++; matched.push(hit); continue; }
      keep.push(l);
    }
    // edge half-holes: replace the arc run by the straight chord, so the
    // drill (not the router) makes the notch
    let edgeMatched = 0;
    if (edgeHoles && edgeHoles.length) {
      for (let li = 0; li < keep.length; li++) {
        let loop = keep[li];
        for (const e of edgeHoles) {
          const out = replaceEdgeRun(loop, e);
          if (out) { loop = out; edgeMatched++; }
        }
        keep[li] = loop;
      }
      if (edgeMatched < edgeHoles.length) return { text, removed, failed: true, matched, edges: edgeMatched };
    }
    const polys = keep.map(loop => ({ loop, pts: PM.sample(loop, Math.PI / 36) }));
    const inPoly = (pts, x, y) => {
      let c = false;
      for (let i = 0, n = pts.length / 2, j = n - 1; i < n; j = i++) {
        const xi = pts[2 * i], yi = pts[2 * i + 1], xj = pts[2 * j], yj = pts[2 * j + 1];
        if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
      }
      return c;
    };
    const areaOf = pts => { let a = 0; for (let i = 0; i < pts.length; i += 2) { const j = (i + 2) % pts.length; a += pts[i] * pts[j + 1] - pts[j] * pts[i + 1]; } return Math.abs(a / 2); };
    const centre = pts => { let x = 0, y = 0; for (let i = 0; i < pts.length; i += 2) { x += pts[i]; y += pts[i + 1]; } return [x / (pts.length / 2), y / (pts.length / 2)]; };
    const area = polys.map(p => areaOf(p.pts));
    // a point just outside each loop: its depth says island (even) or hole (odd)
    const outPt = polys.map(p => {
      const [cx, cy] = centre(p.pts);
      let k = 0, best = -1;
      for (let i = 0; i < p.pts.length; i += 2) { const d = Math.hypot(p.pts[i] - cx, p.pts[i + 1] - cy); if (d > best) { best = d; k = i; } }
      const dx = p.pts[k] - cx, dy = p.pts[k + 1] - cy, L = Math.hypot(dx, dy) || 1;
      return [p.pts[k] + dx / L * 0.05, p.pts[k + 1] + dy / L * 0.05];
    });
    const depth = polys.map((p, i) => {
      let n = 0;
      for (let j = 0; j < polys.length; j++) if (j !== i && inPoly(polys[j].pts, outPt[i][0], outPt[i][1])) n++;
      return n;
    });
    const islands = [], holes = [];
    polys.forEach((p, i) => (depth[i] % 2 ? holes : islands).push(i));
    const holesOf = new Map(islands.map(i => [i, []]));
    for (const h of holes) {
      let best = -1;
      for (const i of islands) if (inPoly(polys[i].pts, outPt[h][0], outPt[h][1]) && (best < 0 || area[i] < area[best])) best = i;
      if (best < 0) return { text, removed, failed: true, matched, edges: 0 };
      holesOf.get(best).push(h);
    }
    if (!islands.length) return { text, removed, failed: true, matched, edges: 0 };
    const feats = islands.map(i => ({ rec: 'S', polys: [{ hole: false, loop: polys[i].loop }, ...holesOf.get(i).map(h => ({ hole: true, loop: polys[h].loop }))] }));
    return { text: odbFeatures(feats), removed, failed: false, matched, edges: edgeMatched };
  }

  // ---------- the board step cut at its cut line ----------
  // Every copy repeats the board step, so cutting it once cuts them all: on the
  // image layers a feature that crosses the cut line (Panel.cutLoops; the
  // step's own coordinates are the board frame) becomes one surface of what is
  // left of it inside, and one wholly outside goes. Feature numbers then
  // change, so the step's eda/data FID records are renumbered.
  // Returns { text, map (old feature number -> new, -1 when gone), cut, gone, uncut } or null when nothing changes.
  function cutFeatures(text, sym, cut) {
    if (typeof text !== 'string') return null;
    const k = /^\s*(?:U\s+|UNITS\s*=\s*)MM\b/im.test(text) ? 1 : MM;
    const ops = OdbFeatures.parseOdbFeatures(text, sym, {});
    const byFi = new Map();
    for (const op of ops) (byFi.get(op.fi) || byFi.set(op.fi, []).get(op.fi)).push(op);
    // each feature's lines
    const lines = text.split(/\r?\n/), recs = [];
    let cur = null;
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i], semi = raw.indexOf(';'), t = (semi < 0 ? raw : raw.slice(0, semi)).trim();
      if (cur && cur.f[0] === 'S') { if (/^SE\b/.test(t)) { cur.end = i; cur = null; } continue; }
      const f = t.split(/\s+/);
      if (/^[LAPTBS]$/.test(f[0])) { cur = { f, start: i, end: i, attrs: semi < 0 ? '' : raw.slice(semi) }; recs.push(cur); if (f[0] !== 'S') cur = null; }
    }
    const bbOf = list => { const b = [Infinity, Infinity, -Infinity, -Infinity]; const add = (p, e) => { for (let i = 0; i + 1 < p.length; i += 2) { b[0] = Math.min(b[0], p[i] - e); b[1] = Math.min(b[1], p[i + 1] - e); b[2] = Math.max(b[2], p[i] + e); b[3] = Math.max(b[3], p[i + 1] + e); } }; for (const op of list) { if (op.rings) for (const r of op.rings) add(r, 0); else add(op.pts, op.w / 2); } return b; };
    const negOf = f => (f[0] === 'L' ? f[6] : f[0] === 'A' ? f[8] : f[0] === 'S' ? f[1] : f[0] === 'P' ? (f[3] === '-1' ? f[6] : f[4]) : f[0] === 'T' ? f[4] : f[3]) === 'N';
    const stroke = op => {
      const out = [], p = op.pts, r = op.w / 2;
      if (p.length === 2) return [op.cap === 'square' ? [p[0] - r, p[1] - r, p[0] + r, p[1] - r, p[0] + r, p[1] + r, p[0] - r, p[1] + r] : capsule(p[0], p[1], p[0], p[1], r)];
      for (let i = 0; i + 3 < p.length; i += 2) {
        const [ax, ay, bx, by] = [p[i], p[i + 1], p[i + 2], p[i + 3]];
        out.push(op.cap === 'square' ? hull([ax - r, ay - r, ax + r, ay - r, ax + r, ay + r, ax - r, ay + r, bx - r, by - r, bx + r, by - r, bx + r, by + r, bx - r, by + r]) : capsule(ax, ay, bx, by, r));
      }
      return out;
    };
    const area = q => { let a = 0; for (let i = 0; i < q.length; i += 2) { const j = (i + 2) % q.length; a += q[i] * q[j + 1] - q[j] * q[i + 1]; } return a / 2; };
    const ring = (q, hole) => {
      const p = []; for (let i = 0; i + 1 < q.length; i += 2) p.push([q[i], q[i + 1]]);
      if ((area(q) > 0) !== hole) p.reverse(); // islands clockwise, holes counter-clockwise
      const c = v => num(v / k);
      return ['OB ' + c(p[0][0]) + ' ' + c(p[0][1]) + (hole ? ' H' : ' I'), ...p.slice(1).map(q => 'OS ' + c(q[0]) + ' ' + c(q[1])), 'OS ' + c(p[0][0]) + ' ' + c(p[0][1]), 'OE'];
    };
    const repl = new Map(); // record index -> replacement lines ([] when gone)
    let n = 0, gone = 0, uncut = 0;
    recs.forEach((rec, fi) => {
      const list = byFi.get(fi);
      if (!list) {
        // text, barcode, an unknown symbol: by where it is anchored
        const x = +rec.f[1] * k, y = +rec.f[2] * k;
        if (/^[TBP]$/.test(rec.f[0]) && isFinite(x) && isFinite(y) && !cut.inside(x, y)) { repl.set(fi, []); gone++; }
        return;
      }
      const bb = bbOf(list);
      if (!cut.crosses(bb)) return;
      if (cut.outside(bb)) { repl.set(fi, []); gone++; return; }
      const neg = negOf(rec.f), parts = [];
      for (const op of list) {
        const flip = op.neg !== neg;
        if (op.rings) {
          const holes = op.holes || op.rings.map((_, i) => i > 0);
          parts.push({ neg: flip, polys: op.rings.filter((_, i) => !holes[i]) });
          if (holes.some(Boolean)) parts.push({ neg: !flip, polys: op.rings.filter((_, i) => holes[i]) });
        } else parts.push({ neg: flip, polys: stroke(op) });
      }
      const shapes = PanelClip.cut(parts, cut.loops);
      if (!shapes) { uncut++; return; }
      if (!shapes.length) { repl.set(fi, []); gone++; return; }
      repl.set(fi, ['S ' + (neg ? 'N' : 'P') + ' 0' + rec.attrs, ...shapes.flatMap(sh => [...ring(sh.outer, false), ...sh.holes.flatMap(h => ring(h, true))]), 'SE']);
      n++;
    });
    if (!repl.size) return uncut ? { text, map: null, cut: 0, gone: 0, uncut } : null;
    const out = [], map = new Map();
    let li = 0, next = 0;
    recs.forEach((rec, fi) => {
      for (; li < rec.start; li++) out.push(lines[li]);
      const r = repl.get(fi);
      if (r) out.push(...r); else for (let i = rec.start; i <= rec.end; i++) out.push(lines[i]);
      li = rec.end + 1;
      map.set(fi, r && !r.length ? -1 : next++);
    });
    for (; li < lines.length; li++) out.push(lines[li]);
    // the F header declares how many features the file holds: cutting changes it
    const updated = out.join('\n').replace(/^(\s*F\s+)\d+/m, '$1' + next);
    return { text: updated, map, cut: n, gone, uncut };
  }
  // eda/data with the FID records of the renumbered layers changed (maps: layer name -> map)
  function renumberFids(text, maps) {
    let lyr = [];
    return text.split(/\r?\n/).map(raw => {
      const t = raw.split(';')[0].trim(), f = t.split(/\s+/);
      if (f[0] === 'LYR') lyr = f.slice(1).map(s => s.toLowerCase());
      if (f[0] !== 'FID') return raw;
      const m = maps.get(lyr[+f[2]]);
      if (!m || !m.has(+f[3])) return raw;
      const v = m.get(+f[3]);
      return v < 0 ? null : raw.replace(/^(\s*FID\s+\S+\s+\S+\s+)\d+/, '$1' + v);
    }).filter(l => l !== null).join('\n');
  }
  return {
    PAD_USAGE, DRILL_KIND, cutFeatures, odbBlock, odbDocRole, odbFeatures, odbLoops, odbMatrix,
    odbStepHeader, odbUnitsOf, profileWithoutCircles, replaceEdgeRun, renumberFids
  };
});
