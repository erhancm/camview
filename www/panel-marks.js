/* CAMView — fiducials, tooling holes, text marks and their checks.
 *
 * Part of panel.js, split out by topic: panel.js re-exports the public API.
 * Loaded as a classic script (window.PanelMarks) and via require() in Node. */
(function (root, factory) {
  const req = n => (typeof require === 'function' ? require(n) : null);
  const api = factory(
    root.PanelProfiles || req('./panel-profiles.js'),
    root.PanelGeom || req('./panel-geom.js'),
    root.PanelVcut || req('./panel-vcut.js')
  );
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PanelMarks = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (PP, PanelGeom, PanelVcut) {
  'use strict';
  const { normalize } = PanelGeom;
  const { EPS, fmt } = PanelVcut;

  // The board's own fiducials, best evidence first. input (board frame, mm):
  //   pads:   round copper flashes on the outer layers { x, y, d, side, fn, gap }
  //           gap = distance to the nearest other copper on that layer (clears applied)
  //   masks:  round mask openings { x, y, d, side };  pastes: likewise
  //   drills: { x, y, d };  parts: { ref, decal, x, y, side }
  //   hasMask: { top, bottom } whether the design has mask layers
  // Returns [{ x, y, d, side, mask, clear, declared, why, score, ref }].
  function findFiducials(input) {
    const out = [], near = (a, b, t) => Math.hypot(a.x - b.x, a.y - b.y) <= t;
    const fidPart = p => /^(FID\w*|FD\d+)$/i.test(p.ref || '') || /fiducial/i.test(p.decal || '');
    const parts = (input.parts || []).filter(fidPart);
    for (const pad of input.pads || []) {
      if (!(pad.d > 0)) continue;
      const masks = (input.masks || []).filter(m => m.side === pad.side && near(m, pad, 0.05));
      const mask = masks.length ? Math.max(...masks.map(m => m.d)) : null;
      const part = parts.find(p => p.side === pad.side && near(p, pad, Math.max(0.3, pad.d / 2)));
      const why = [];
      let declared = false;
      if (/FiducialPad/i.test(pad.fn || '')) { declared = true; why.push('declared as a fiducial pad (' + pad.fn + ')'); }
      if (part) { declared = true; why.push('part ' + part.ref + (part.decal ? ' (' + part.decal + ')' : '')); }
      const drilled = (input.drills || []).some(h => near(h, pad, pad.d / 2));
      const paste = (input.pastes || []).filter(q => q.side === pad.side && near(q, pad, Math.max(0.05, pad.d / 2)));
      const pasteOk = !paste.length || paste.every(q => Math.abs(q.d - pad.d) <= 0.05);
      const clearR = pad.d / 2 + (pad.gap ?? 0); // copper-free radius around the centre
      let score = 0;
      if (!declared) {
        // geometric: a lone round pad in a wide mask opening
        if (pad.d < 0.5 - 1e-9 || pad.d > 3 + 1e-9 || drilled || !pasteOk) continue;
        const hasMask = input.hasMask && input.hasMask[pad.side];
        if (hasMask) {
          if (!mask || mask < 1.5 * pad.d - 1e-9) continue;
          // nothing else inside the opening, or at least a copper-free ring one pad wide
          if (clearR < Math.min(mask / 2 - 0.05, 1.5 * pad.d - 1e-9)) continue;
          why.push(`round ${fmt(pad.d)} mm pad, ${fmt(mask)} mm mask opening, ${clearR >= mask / 2 - 0.05 ? 'nothing else inside' : fmt(2 * clearR) + ' mm free of copper'}`);
        } else {
          if (clearR < 1.5 * pad.d - 1e-9) continue;
          why.push(`round ${fmt(pad.d)} mm pad with ${fmt(2 * clearR)} mm free of copper (no mask layer)`);
        }
        if (paste.length) why.push('paste opening (stencil fiducial)');
        score = 0.6 + (mask ? Math.min(0.2, (mask / pad.d - 1.5) * 0.2) : 0) + Math.min(0.2, (clearR / pad.d - 1) * 0.1);
      } else score = 1;
      out.push({ x: pad.x, y: pad.y, d: pad.d, side: pad.side, mask, clear: 2 * clearR, declared, why: why.join('; '), score: Math.round(score * 100) / 100, ref: part ? part.ref : null });
    }
    // a declared part without a round pad under it (odd package): still list it
    for (const p of parts) if (!out.some(c => c.side === p.side && near(c, p, 0.5)) && p.d > 0)
      out.push({ x: p.x, y: p.y, d: p.d, side: p.side, mask: null, clear: null, declared: true, why: 'part ' + p.ref + (p.decal ? ' (' + p.decal + ')' : '') + ', no round pad found under it', score: 0.9, ref: p.ref });
    out.sort((a, b) => b.score - a.score || (a.side < b.side ? -1 : 1));
    return out;
  }

  // Mark sizes in effect: fiducial copper / mask / clear area, tooling holes.
  function markParams(P, fiducial) {
    const s = P.settings, r = P.rules, F = s.fid, T = s.tool;
    const tpl = F.source === 'board' && fiducial && fiducial.template ? fiducial.template : null;
    const d = F.d ?? (tpl ? tpl.d : r.fidDia);
    const mask = F.mask ?? (tpl && tpl.mask ? tpl.mask : Math.max(r.fidMask, 2 * d));
    const clear = F.clear ?? Math.max(r.fidClear, mask);
    // 'auto': the sides the board has fiducials on (top when it has none)
    const bs = (fiducial && fiducial.sides) || [];
    const sides = F.sides !== 'auto' ? F.sides : bs.includes('top') && bs.includes('bottom') ? 'both' : bs.includes('bottom') ? 'bottom' : 'top';
    return {
      fid: { d, mask, clear, count: F.count ?? (r.fidCount >= 4 ? 4 : 3), edge: F.edge ?? r.fidEdge, sides, tpl },
      tool: { count: T.count ?? r.toolCount, d: T.d ?? r.toolDia, plated: T.plated ?? !!r.toolPlated, inset: T.inset ?? 5 },
    };
  }

  // Where the fiducials, tooling holes and texts go. On the long rails (top and
  // bottom; left and right when only those exist): tooling holes in the
  // corners, fiducials beside them, three of them leaving one corner empty (the
  // fourth, if asked for, shifted 5 mm) so the pattern has no 180° twin. Bottom
  // fiducials sit on the same spots as the top ones.
  // { params, fids: [{ id, x, y, side, auto }], tools: [{ id, x, y, auto }], texts: [{ …, x, y, rot, w, h }] }
  function marks(P, fiducial) {
    const s = P.settings, M = markParams(P, fiducial), g = P.gaps.rail;
    const out = { params: M, fids: [], tools: [], texts: [], rails: null };
    const horiz = g.b > 0 && g.t > 0, vert = !horiz && g.l > 0 && g.r > 0;
    if (!horiz && !vert) return out;
    out.rails = horiz ? 'tb' : 'lr';
    // across: centre line of each rail, pushed out to the edge distance when the clear area still fits
    const across = w => Math.max(w / 2, Math.min(M.fid.edge, w - M.fid.clear / 2));
    const L = horiz ? P.w : P.h; // length along the rails
    const lo = horiz ? g.b : g.l, hi = horiz ? g.t : g.r;
    const pt = (along, rail) => {
      const a = rail === 'lo' ? across(lo) : (horiz ? P.h : P.w) - across(hi);
      return horiz ? { x: along, y: a } : { x: a, y: along };
    };
    const toolPt = (along, rail) => { const w = rail === 'lo' ? lo : hi, a = rail === 'lo' ? w / 2 : (horiz ? P.h : P.w) - w / 2; return horiz ? { x: along, y: a } : { x: a, y: along }; };
    const ti = M.tool.inset;
    const toolCorners = { 4: [[ti, 'lo'], [L - ti, 'lo'], [ti, 'hi'], [L - ti, 'hi']], 3: [[ti, 'lo'], [L - ti, 'lo'], [ti, 'hi']], 2: [[ti, 'lo'], [L - ti, 'hi']], 0: [] }[M.tool.count] || [];
    toolCorners.forEach(([a, rail], i) => out.tools.push(Object.assign({ id: 't' + i, auto: true, d: M.tool.d }, toolPt(a, rail))));
    // fiducials clear of the tooling holes in the same corner
    const fa = Math.max(M.fid.edge, M.fid.clear / 2 + 1, M.tool.count ? ti + M.tool.d / 2 + M.fid.clear / 2 + 1 : 0);
    const spots = [[fa, 'lo'], [L - fa, 'lo'], [fa, 'hi']];
    if (M.fid.count === 4) spots.push([L - fa - 5, 'hi']);
    const sides = M.fid.sides === 'both' ? ['top', 'bottom'] : M.fid.sides === 'none' ? [] : [M.fid.sides];
    spots.forEach(([a, rail], i) => { for (const side of sides) out.fids.push(Object.assign({ id: 'f' + i, auto: true, side }, pt(a, rail))); });
    s.fidAdd.forEach((q, i) => { for (const side of sides) out.fids.push({ id: 'x' + i, auto: false, side, x: q.x, y: q.y }); });
    // hand edits: removed or moved (both sides of a spot move together)
    const edit = list => list.filter(m => s.medit[m.id] !== 'off').map(m => { const e = s.medit[m.id]; return e && e !== 'off' ? Object.assign({}, m, { x: e.x, y: e.y, moved: true }) : m; });
    out.fids = edit(out.fids); out.tools = edit(out.tools);
    // texts: a line along a rail, its height `size`, a rough 0.6 × size per character
    for (const t of s.texts) {
      if (!t.text) continue;
      const rw = g[t.rail];
      if (!(rw > 0)) { out.texts.push(Object.assign({}, t, { x: null, y: null, missing: true })); continue; }
      const F = FACES[t.face] || FACES.plotter, adv = F.adv / 6 * t.size;
      const len = adv * t.text.length, alongLen = t.rail === 'b' || t.rail === 't' ? P.w : P.h, ox = t.ox || 0, oy = t.oy || 0;
      const start = t.align === 'l' ? fa + M.fid.clear / 2 + 2 : t.align === 'r' ? alongLen - fa - M.fid.clear / 2 - 2 - len : (alongLen - len) / 2;
      const c = t.rail === 'b' ? rw / 2 : t.rail === 't' ? P.h - rw / 2 : t.rail === 'l' ? rw / 2 : P.w - rw / 2;
      const r = t.rail === 'b' || t.rail === 't'
        ? { x: start + ox, y: c - t.size / 2 + oy, rot: 0, bb: [start + ox, c - t.size / 2 + oy, start + ox + len, c + t.size / 2 + oy] }
        : { x: c + t.size / 2 + ox, y: start + oy, rot: 90, bb: [c - t.size / 2 + ox, start + oy, c + t.size / 2 + ox, start + oy + len] };
      out.texts.push(Object.assign({}, t, r));
    }
    return out;
  }

  // Text variables: {date} {boards} {panel_w} {panel_h} {source}
  function expandText(t, P, source) {
    const d = new Date(), pad = n => String(n).padStart(2, '0');
    return String(t).replace(/\{(date|boards|panel_w|panel_h|source)\}/g, (_, k) => k === 'date' ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` : k === 'boards' ? String(P.boards.length) : k === 'panel_w' ? fmt(P.w) : k === 'panel_h' ? fmt(P.h) : (source || ''));
  }

  // ---- stroke font for rail texts ----
  // One plotter-style font so the preview and the exported silkscreen are the
  // same strokes. Glyphs on a 3 × 6 grid (cap height 6), advance 3.6: a line
  // is 0.6 × size per character, the length marks() reserves. Lower case is
  // drawn as upper case; anything else as '?', which marksDrc() warns about.
  const FONT = {
    '0': '0,0 3,0 3,6 0,6 0,0|0,1 3,5', '1': '0.5,5 1.5,6 1.5,0|0.5,0 2.5,0',
    '2': '0,5 1,6 2,6 3,5 3,4 0,0 3,0', '3': '0,6 3,6 1.5,3.6 2,3.6 3,2.6 3,1 2,0 1,0 0,1',
    '4': '2.5,0 2.5,6 0,2 3,2', '5': '3,6 0,6 0,3.6 2,3.6 3,2.6 3,1 2,0 0,0',
    '6': '2.5,6 1,6 0,5 0,1 1,0 2,0 3,1 3,2.5 2,3.5 0,3.5', '7': '0,6 3,6 1,0',
    '8': '1,3.2 0,4.2 0,5 1,6 2,6 3,5 3,4.2 2,3.2 1,3.2 0,2.2 0,1 1,0 2,0 3,1 3,2.2 2,3.2',
    '9': '3,2.5 1,2.5 0,3.5 0,5 1,6 2,6 3,5 3,1 2,0 0.5,0',
    A: '0,0 0,4.5 1.5,6 3,4.5 3,0|0,3 3,3', B: '0,0 0,6 2,6 3,5 3,4.2 2,3.2 0,3.2|2,3.2 3,2.2 3,1 2,0 0,0',
    C: '3,5 2,6 1,6 0,5 0,1 1,0 2,0 3,1', D: '0,0 0,6 2,6 3,5 3,1 2,0 0,0',
    E: '3,0 0,0 0,6 3,6|0,3.2 2.2,3.2', F: '0,0 0,6 3,6|0,3.2 2.2,3.2',
    G: '3,5 2,6 1,6 0,5 0,1 1,0 2,0 3,1 3,2.8 1.8,2.8', H: '0,0 0,6|3,0 3,6|0,3.2 3,3.2',
    I: '0.5,6 2.5,6|1.5,6 1.5,0|0.5,0 2.5,0', J: '1,6 3,6|2.5,6 2.5,1 1.5,0 1,0 0,1',
    K: '0,0 0,6|3,6 0,2|1,3.2 3,0', L: '0,6 0,0 3,0', M: '0,0 0,6 1.5,3.5 3,6 3,0', N: '0,0 0,6 3,0 3,6',
    O: '1,0 0,1 0,5 1,6 2,6 3,5 3,1 2,0 1,0', P: '0,0 0,6 2,6 3,5 3,4 2,3 0,3',
    Q: '1,0 0,1 0,5 1,6 2,6 3,5 3,1 2,0 1,0|1.8,1.4 3,0', R: '0,0 0,6 2,6 3,5 3,4 2,3 0,3|1.5,3 3,0',
    S: '3,5 2,6 1,6 0,5 0,4.2 1,3.2 2,3.2 3,2.2 3,1 2,0 1,0 0,1', T: '0,6 3,6|1.5,6 1.5,0',
    U: '0,6 0,1 1,0 2,0 3,1 3,6', V: '0,6 1.5,0 3,6', W: '0,6 0.5,0 1.5,3 2.5,0 3,6',
    X: '0,0 3,6|0,6 3,0', Y: '0,6 1.5,3 3,6|1.5,3 1.5,0', Z: '0,6 3,6 0,0 3,0',
    ' ': '', '-': '0.5,3 2.5,3', '_': '0,-0.6 3,-0.6', '.': '1.5,0 1.5,0.3', ',': '1.7,0.4 1.7,0 1.2,-1',
    ':': '1.5,1 1.5,1.3|1.5,4 1.5,4.3', ';': '1.5,4 1.5,4.3|1.7,1.2 1.7,0.8 1.2,-0.2', '/': '0,0 3,6', '\\': '0,6 3,0',
    '(': '2,6 1,4.5 1,1.5 2,0', ')': '1,6 2,4.5 2,1.5 1,0', '[': '2,6 1,6 1,0 2,0', ']': '1,6 2,6 2,0 1,0',
    '+': '0.5,3 2.5,3|1.5,2 1.5,4', '=': '0.5,2 2.5,2|0.5,4 2.5,4', '#': '1,0 1,6|2,0 2,6|0,2 3,2|0,4 3,4',
    '*': '0.5,1.5 2.5,4.5|0.5,4.5 2.5,1.5|1.5,1 1.5,5', '%': '0,0 3,6|0.3,5 0.8,5.5|2.2,0.5 2.7,1',
    '<': '3,5 0,3 3,1', '>': '0,5 3,3 0,1', "'": '1.5,6 1.5,4.5', '"': '1,6 1,4.5|2,6 2,4.5',
    '!': '1.5,6 1.5,2|1.5,0 1.5,0.3', '?': '0,5 1,6 2,6 3,5 3,4 1.5,3 1.5,2|1.5,0 1.5,0.3',
    // The separators and diameter marks the app itself writes in its texts.
    '·': '1.2,2.9 1.8,2.9', '°': '1,4.7 1.5,5.2 2,4.7 1.5,4.2 1,4.7',
    'Ø': '1,0 0,1 0,5 1,6 2,6 3,5 3,1 2,0 1,0|-0.2,-0.5 3.2,6.5',
  };
  const GLYPH = {};
  for (const [c, s] of Object.entries(FONT)) GLYPH[c] = s ? s.split('|').map(l => l.split(' ').flatMap(p => p.split(',').map(Number))) : [];
  const textWidth = size => Math.max(0.15, size * 0.12);
  // Rail text faces. All of them draw the strokes above: a silkscreen is made of
  // strokes, so a face is how wide and how heavy those strokes are, not an
  // outline font. xs scales the glyphs across, adv is the advance per character
  // (grid units, cap height 6) and w multiplies the stroke width.
  const FACES = {
    plotter: { label: 'Plotter', xs: 1, adv: 3.6, w: 1 },
    condensed: { label: 'Condensed', xs: 0.78, adv: 3.0, w: 0.85 },
    wide: { label: 'Wide', xs: 1.1, adv: 4.3, w: 1 },
    bold: { label: 'Bold', xs: 0.9, adv: 4.4, w: 1.8 },
  };
  // The strokes of a rail text (marks().texts entry) in panel mm:
  // { w, lines: [[x0, y0, x1, y1, …], …] }. Bottom texts are mirrored, as a
  // bottom layer is drawn seen from the top.
  function textStrokes(t, P, source) {
    if (t.missing || t.x == null) return { w: 0, lines: [] };
    const str = expandText(t.text, P, source), F = FACES[t.face] || FACES.plotter, u = t.size / 6, lines = [];
    // mirror about the middle of the text as written ({boards} → 4)
    const cx = t.rot ? (t.bb[0] + t.bb[2]) / 2 : t.x + F.adv * u * [...str].length / 2, mirror = t.side === 'bottom';
    [...str].forEach((ch, i) => {
      const g = GLYPH[ch] ?? GLYPH[ch.toUpperCase()] ?? GLYPH['?'];
      for (const l of g) {
        const out = [];
        for (let k = 0; k < l.length; k += 2) {
          const a = (i * F.adv + l[k] * F.xs) * u, b = l[k + 1] * u;
          let x = t.rot ? t.x - b : t.x + a, y = t.rot ? t.y + a : t.y + b;
          if (mirror) x = 2 * cx - x;
          out.push(x, y);
        }
        lines.push(out);
      }
    });
    return { w: textWidth(t.size) * F.w, lines };
  }

  // Is a point set its own image under a turn of 180° or a mirror about the panel centre?
  function symmetric(pts, P, tol = 0.5) {
    if (pts.length < 2) return null;
    const cx = P.w / 2, cy = P.h / 2;
    const has = (x, y) => pts.some(p => Math.hypot(p.x - x, p.y - y) <= tol);
    const all = f => pts.every(p => has(...f(p)));
    if (all(p => [2 * cx - p.x, 2 * cy - p.y])) return 'turned 180°';
    if (all(p => [2 * cx - p.x, p.y])) return 'mirrored left to right';
    if (all(p => [p.x, 2 * cy - p.y])) return 'mirrored top to bottom';
    return null;
  }

  function marksDrc(P) {
    const out = [], K = P.marks, M = K.params, r = P.rules, name = PP.byId(P.settings.profile).name;
    const bb = (x, y, rad) => [x - rad, y - rad, x + rad, y + rad];
    const boxHit = (q, b) => q[2] > b[0] + EPS && q[0] < b[2] - EPS && q[3] > b[1] + EPS && q[1] < b[3] - EPS;
    const edgeDist = p => Math.min(p.x, p.y, P.w - p.x, P.h - p.y);
    if (!K.rails) {
      if (M.fid.sides !== 'none' || M.tool.count) out.push({ level: 'info', text: 'Fiducials and tooling holes go on the rails: choose a frame with rails top and bottom (or left and right).' });
    }
    const sides = M.fid.sides === 'both' ? ['top', 'bottom'] : M.fid.sides === 'none' ? [] : [M.fid.sides];
    for (const side of sides) {
      const f = K.fids.filter(q => q.side === side);
      if (K.rails && f.length < 3) out.push({ level: 'warn', text: `Only ${f.length} fiducial${f.length === 1 ? '' : 's'} on the ${side}: assembly needs 3 per side.` });
      const sym = symmetric(f, P);
      if (sym) out.push({ level: 'error', text: `The ${side} fiducials look the same ${sym}: the machine cannot tell the panel's orientation. Move or remove one.` });
    }
    const seen = new Set();
    for (const f of K.fids) {
      if (seen.has(f.id)) continue; seen.add(f.id); // both sides share a spot
      const e = edgeDist(f), at = `(${fmt(f.x)}, ${fmt(f.y)})`;
      if (e < M.fid.edge - 1e-6) {
        const need = M.fid.edge + M.fid.clear / 2;
        out.push({ level: 'warn', text: `Fiducial at ${at} is ${fmt(e)} mm from the panel edge; ${name} wants at least ${fmt(M.fid.edge)} mm${need > 0 ? ` (a rail of ${fmt(need)} mm fits it with its clear area)` : ''}.`, bb: bb(f.x, f.y, M.fid.clear / 2) });
      }
      if (e < M.fid.clear / 2 - 1e-6) out.push({ level: 'warn', text: `The clear area of the fiducial at ${at} runs off the panel.`, bb: bb(f.x, f.y, M.fid.clear / 2) });
      const c = bb(f.x, f.y, M.fid.clear / 2);
      const hit = P.boards.findIndex(b => boxHit(c, b.bb));
      if (hit >= 0) out.push({ level: 'error', text: `The fiducial at ${at} (clear area ${fmt(M.fid.clear)} mm) reaches into copy ${hit + 1}.`, bb: c });
      const sc = P.vscores.find(v => !v.off && Math.abs((v.axis === 'x' ? f.x : f.y) - v.at) < M.fid.clear / 2);
      if (sc) out.push({ level: 'warn', text: `The V-score at ${sc.axis} = ${fmt(sc.at)} mm runs through the clear area of the fiducial at ${at}.`, bb: c });
      for (const t of K.tools) if (Math.hypot(t.x - f.x, t.y - f.y) < M.fid.clear / 2 + M.tool.d / 2 + 1 - 1e-6) out.push({ level: 'warn', text: `Tooling hole at (${fmt(t.x)}, ${fmt(t.y)}) is within the clear area of the fiducial at ${at}.`, bb: c });
    }
    // template against the profile
    if (sides.length) {
      if (Math.abs(M.fid.d - r.fidDia) > 1e-6) out.push({ level: 'info', text: `Panel fiducials are ${fmt(M.fid.d)} mm${M.fid.tpl ? ' (as the board\'s own)' : ''}; ${name} names ${fmt(r.fidDia)} mm.` });
      if (M.fid.mask < r.fidMask - 1e-6) out.push({ level: 'warn', text: `Fiducial mask opening ${fmt(M.fid.mask)} mm is smaller than ${name}'s ${fmt(r.fidMask)} mm.` });
      if (M.fid.mask <= M.fid.d + 1e-6) out.push({ level: 'error', text: `Fiducial mask opening ${fmt(M.fid.mask)} mm does not clear its ${fmt(M.fid.d)} mm copper.` });
    }
    for (const t of K.tools) {
      const at = `(${fmt(t.x)}, ${fmt(t.y)})`, e = edgeDist(t) - M.tool.d / 2;
      if (e < 1 - 1e-6) out.push({ level: 'warn', text: `Tooling hole at ${at} is ${fmt(Math.max(0, e))} mm from the panel edge (at least 1 mm of material is usual).`, bb: bb(t.x, t.y, M.tool.d) });
      const q = bb(t.x, t.y, M.tool.d / 2 + 0.5), hit = P.boards.findIndex(b => boxHit(q, b.bb));
      if (hit >= 0) out.push({ level: 'error', text: `Tooling hole at ${at} cuts into copy ${hit + 1}.`, bb: q });
      const sc = P.vscores.find(v => !v.off && Math.abs((v.axis === 'x' ? t.x : t.y) - v.at) < M.tool.d / 2 + 0.5);
      if (sc) out.push({ level: 'warn', text: `Tooling hole at ${at} sits on the V-score at ${sc.axis} = ${fmt(sc.at)} mm.`, bb: q });
    }
    // typed or dragged marks on top of each other
    for (let i = 0; i < K.tools.length; i++) for (let j = i + 1; j < K.tools.length; j++) {
      const a = K.tools[i], b = K.tools[j], d = Math.hypot(a.x - b.x, a.y - b.y);
      if (d < M.tool.d + 1 - 1e-6) out.push({ level: 'warn', text: `Tooling holes at (${fmt(a.x)}, ${fmt(a.y)}) and (${fmt(b.x)}, ${fmt(b.y)}) are ${fmt(d)} mm apart (centre to centre): they need at least ${fmt(M.tool.d + 1)} mm.`, bb: [Math.min(a.x, b.x) - M.tool.d, Math.min(a.y, b.y) - M.tool.d, Math.max(a.x, b.x) + M.tool.d, Math.max(a.y, b.y) + M.tool.d] });
    }
    const spots = [...new Map(K.fids.map(f => [f.id, f])).values()];
    for (let i = 0; i < spots.length; i++) for (let j = i + 1; j < spots.length; j++) {
      const a = spots[i], b = spots[j], d = Math.hypot(a.x - b.x, a.y - b.y);
      if (d < M.fid.clear - 1e-6) out.push({ level: 'warn', text: `Fiducials at (${fmt(a.x)}, ${fmt(a.y)}) and (${fmt(b.x)}, ${fmt(b.y)}) are ${fmt(d)} mm apart: their ${fmt(M.fid.clear)} mm clear areas overlap.`, bb: [Math.min(a.x, b.x) - M.fid.clear / 2, Math.min(a.y, b.y) - M.fid.clear / 2, Math.max(a.x, b.x) + M.fid.clear / 2, Math.max(a.y, b.y) + M.fid.clear / 2] });
    }
    if (K.tools.length >= 2) { const sym = symmetric(K.tools, P); if (sym) out.push({ level: 'info', text: `The tooling holes are symmetric (${sym}): fine for pinning, but they cannot key the orientation.` }); }
    for (const t of K.texts) {
      if (t.missing) { out.push({ level: 'warn', text: `Text "${t.text}" is set on the ${({ b: 'bottom', t: 'top', l: 'left', r: 'right' })[t.rail]} rail, which this frame does not have.` }); continue; }
      // The stroke font is small: anything it lacks is drawn as '?' in the
      // preview and in the exported silkscreen, so say which characters.
      const drawn = ch => GLYPH[ch] !== undefined || GLYPH[ch.toUpperCase()] !== undefined;
      const odd = [...new Set([...expandText(t.text, P, '')].filter(ch => !drawn(ch)))];
      if (odd.length) out.push({ level: 'warn', text: `Text "${t.text}" uses ${odd.length === 1 ? 'a character' : 'characters'} the silkscreen font cannot draw (${odd.map(ch => /[\x20-\x7e]/.test(ch) ? `"${ch}"` : `U+${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`).join(', ')}): ${odd.length === 1 ? 'it comes' : 'they come'} out as "?" in the preview and in the exported silkscreen. Use the letters, digits and punctuation the font has, or add the marked glyph to panel-marks.js.`, bb: t.bb });
      if (t.bb[0] < -EPS || t.bb[1] < -EPS || t.bb[2] > P.w + EPS || t.bb[3] > P.h + EPS) out.push({ level: 'warn', text: `Text "${t.text}" does not fit on its rail.`, bb: t.bb });
      const hit = P.boards.findIndex(b => boxHit(t.bb, b.bb));
      if (hit >= 0) out.push({ level: 'warn', text: `Text "${t.text}" overlaps copy ${hit + 1}.`, bb: t.bb });
      const sc = P.vscores.find(v => !v.off && (v.axis === 'x' ? v.at > t.bb[0] && v.at < t.bb[2] : v.at > t.bb[1] && v.at < t.bb[3]));
      if (sc) out.push({ level: 'warn', text: `The V-score at ${sc.axis} = ${fmt(sc.at)} mm cuts through the text "${t.text}"; align it left or right.`, bb: t.bb });
      const fh = K.fids.find(f => boxHit(t.bb, bb(f.x, f.y, M.fid.clear / 2)));
      if (fh) out.push({ level: 'warn', text: `Text "${t.text}" overlaps the clear area of the fiducial at (${fmt(fh.x)}, ${fmt(fh.y)}).`, bb: t.bb });
    }
    return out;
  }

  // Edit a mark: 'off' removes it, { x, y } moves it, 'reset' undoes both.
  function editMark(settings, id, change) {
    const s = normalize(settings), me = Object.assign({}, s.medit);
    if (change === 'reset') delete me[id];
    else if (change === 'off') {
      if (/^x\d+$/.test(id)) { const fa = s.fidAdd.slice(); fa.splice(+id.slice(1), 1); const m2 = {}; for (const [k, v] of Object.entries(me)) { if (!/^x\d+$/.test(k)) m2[k] = v; else if (+k.slice(1) < +id.slice(1)) m2[k] = v; else if (+k.slice(1) > +id.slice(1)) m2['x' + (+k.slice(1) - 1)] = v; } return normalize(Object.assign({}, s, { fidAdd: fa, medit: m2 })); }
      me[id] = 'off';
    } else if (change && Number.isFinite(change.x) && Number.isFinite(change.y)) me[id] = { x: change.x, y: change.y };
    return normalize(Object.assign({}, s, { medit: me }));
  }

  // Put a mark at { x, y } (panel mm, origin the panel's lower-left corner):
  // an added fiducial (x…) moves itself, an automatic mark gets a hand edit.
  // Positions round to 0.001 mm.
  function moveMark(settings, id, at) {
    const s = normalize(settings), q = v => Math.round(+v * 1000) / 1000;
    if (!at || !Number.isFinite(+at.x) || !Number.isFinite(+at.y)) return s;
    const p = { x: q(at.x), y: q(at.y) };
    if (/^x\d+$/.test(id)) {
      const i = +id.slice(1);
      if (i >= s.fidAdd.length) return s;
      const fa = s.fidAdd.slice(); fa[i] = p;
      return normalize(Object.assign({}, s, { fidAdd: fa }));
    }
    return editMark(s, id, p);
  }

  return {
    FACES, GLYPH, editMark, expandText, findFiducials, markParams, marks, marksDrc, moveMark, symmetric,
    textStrokes, textWidth
  };
});
