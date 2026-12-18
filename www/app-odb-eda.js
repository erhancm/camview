'use strict';
// app-odb-eda.js — ODB++ eda/data parser (nets, packages, FID links) and component placement transforms.
// ---------- ODB++ as a design on its own (no PADS layout) ----------
// Units given by a "U MM|INCH" / "UNITS=MM|INCH" line, in mm per file unit; ODB++ files without one are in inches.
const odbFileUnits = (text, def = 25.4) => { const m = /^\s*(?:U\s+|UNITS\s*=\s*)(MM|INCH)\b/im.exec(text || ''); return m ? (m[1].toUpperCase() === 'MM' ? 1 : 25.4) : def; };
const odbCircle = (cx, cy, r, seg = 48) => { const p = []; for (let i = 0; i < seg; i++) { const a = i / seg * 2 * Math.PI; p.push(cx + r * Math.cos(a), cy + r * Math.sin(a)); } return p; };
// eda/data: net names, packages (outline + pin centres, mm) and the FID links of features to nets / component pins
function parseOdbEda(text) {
  const k = odbFileUnits(text), n = s => +s * k;
  const out = { layers: [], nets: [], pkgs: [], fids: new Map() };
  const fidMaps = []; // layer index -> its FID map (filled from out.fids / out.layers)
  let snt = null, pkg = null, pin = null, ring = null;
  const outline = pts => { if (pkg && !pin) pkg.outline.push(pts); };
  for (let pos = 0; pos < text.length;) {
    let nl = text.indexOf('\n', pos);
    if (nl < 0) nl = text.length;
    const end = nl > pos && text.charCodeAt(nl - 1) === 13 ? nl - 1 : nl;
    // Most lines of a large eda/data are FID <column> <layer> <feature> without
    // attributes: read the two indices straight from the text (no line slice,
    // trim, split or token strings). Anything else takes the generic path below.
    if (snt && end - pos > 8 && text.charCodeAt(pos) === 70 && text.charCodeAt(pos + 1) === 73 && text.charCodeAt(pos + 2) === 68 && text.charCodeAt(pos + 3) === 32) {
      let i = pos + 4, ok = true;
      while (i < end && text.charCodeAt(i) > 32) i++;
      while (i < end && text.charCodeAt(i) <= 32) i++;
      let L = 0;
      while (i < end && text.charCodeAt(i) > 32) { const c = text.charCodeAt(i++) - 48; if (c < 0 || c > 9) { ok = false; break; } L = L * 10 + c; }
      if (ok) {
        while (i < end && text.charCodeAt(i) <= 32) i++;
        let fi = 0;
        while (i < end && text.charCodeAt(i) > 32) { const c = text.charCodeAt(i++) - 48; if (c < 0 || c > 9) { ok = false; break; } fi = fi * 10 + c; }
        if (ok && i >= end) {
          let map = fidMaps[L];
          if (map === undefined) {
            const nm = out.layers[L];
            map = nm === undefined ? null : (out.fids.get(nm) || (out.fids.set(nm, new Map()), out.fids.get(nm)));
            fidMaps[L] = map;
          }
          if (map) map.set(fi, snt);
          pos = nl + 1;
          continue;
        }
      }
    }
    const raw = text.slice(pos, end);
    pos = nl + 1;
    const semi = raw.indexOf(';');
    const line = (semi < 0 ? raw : raw.slice(0, semi)).trim();
    if (!line || line[0] === '#') continue;
    const f = line.split(/\s+/);
    switch (f[0]) {
      case 'LYR': out.layers = f.slice(1).map(s => s.toLowerCase()); fidMaps.length = 0; break;
      case 'NET': out.nets.push(f[1]); snt = null; break;
      // SNT TOP <T|B> <component> <toeprint> | SNT TRC | SNT VIA | SNT PLN ...
      case 'SNT': snt = { net: out.nets.length - 1, kind: f[1], side: f[2], comp: +f[3], toe: +f[4] }; break;
      case 'FID': {
        const L = snt && out.layers[+f[2]];
        if (!L) break;
        if (!out.fids.has(L)) out.fids.set(L, new Map());
        out.fids.get(L).set(+f[3], snt);
        break;
      }
      case 'PKG': pkg = { name: f[1], bb: [n(f[3]), n(f[4]), n(f[5]), n(f[6])], outline: [], pins: [] }; out.pkgs.push(pkg); pin = null; snt = null; break;
      case 'PIN': if (pkg) { pin = { name: f[1], x: n(f[3]), y: n(f[4]) }; pkg.pins.push(pin); } break;
      case 'RC': { const x = n(f[1]), y = n(f[2]), w = n(f[3]), h = n(f[4]); outline([x, y, x + w, y, x + w, y + h, x, y + h]); break; }
      case 'CR': outline(odbCircle(n(f[1]), n(f[2]), n(f[3]))); break;
      case 'SQ': { const x = n(f[1]), y = n(f[2]), h = n(f[3]); outline([x - h, y - h, x + h, y - h, x + h, y + h, x - h, y + h]); break; }
      case 'OB': ring = [n(f[1]), n(f[2])]; break;
      case 'OS': if (ring) ring.push(n(f[1]), n(f[2])); break;
      case 'OC': if (ring) { const m = ring.length; ring.push(...odbArc(ring[m - 2], ring[m - 1], n(f[1]), n(f[2]), n(f[3]), n(f[4]), f[5] === 'Y')); } break;
      case 'OE': if (ring) outline(ring); ring = null; break;
    }
  }
  return out;
}
// components file of comp_+_top / comp_+_bot: placement, properties and toeprints (pin positions, net numbers), mm
function parseOdbComponents(text) {
  const k = odbFileUnits(text), comps = [];
  let c = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.split(';')[0].trim();
    if (!line || line[0] === '#') continue;
    const f = line.split(/\s+/);
    if (f[0] === 'CMP') { c = { pkg: +f[1], x: +f[2] * k, y: +f[3] * k, rot: +f[4] || 0, mir: f[5] === 'M', ref: f[6], ptype: f[7] || '', props: {}, toes: [] }; comps.push(c); }
    else if (f[0] === 'PRP' && c) { const m = /^\s*PRP\s+(\S+)\s+'(.*)'/.exec(raw); if (m) c.props[m[1]] = m[2].trim(); }
    else if (f[0] === 'TOP' && c) c.toes[+f[1]] = { x: +f[2] * k, y: +f[3] * k, net: +f[6], name: f.slice(8).join(' ') || String(+f[1] + 1) };
  }
  return comps;
}
// Package -> board transform; mirror/rotation order differs between exporters, so take the one that puts the package pins on the toeprints
function odbPlacement(c, pkg) {
  const cands = [];
  for (const mir of [c.mir, !c.mir]) for (const mirFirst of [true, false]) {
    const R = mR(-c.rot), S = mS(mir ? -1 : 1, 1);
    cands.push(mMul(mT(c.x, c.y), mirFirst ? mMul(R, S) : mMul(S, R)));
  }
  if (!pkg || !pkg.pins.length) return cands[0];
  const err = m => pkg.pins.reduce((e, p, i) => { const t = c.toes[i]; if (!t) return e; const [x, y] = mApply(m, p.x, p.y); return e + Math.hypot(x - t.x, y - t.y); }, 0);
  let best = cands[0], bestErr = err(best);
  for (const m of cands.slice(1)) { const e = err(m); if (e < bestErr - 1e-6) { best = m; bestErr = e; } }
  return best;
}
