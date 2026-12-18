'use strict';
// app-odb-eda.js — ODB++ eda/data parser (nets, packages, FID links) and component placement transforms.
// ---------- ODB++ as a design on its own (no PADS layout) ----------
// Units given by a "U MM|INCH" / "UNITS=MM|INCH" line, in mm per file unit; ODB++ files without one are in inches.
const odbFileUnits = (text, def = 25.4) => { const m = /^\s*(?:U\s+|UNITS\s*=\s*)(MM|INCH)\b/im.exec(text || ''); return m ? (m[1].toUpperCase() === 'MM' ? 1 : 25.4) : def; };
// Unit-circle direction table for the common 48-segment outline circle: building
// a circle otherwise calls Math.cos/Math.sin 96 times per CR package record.
const CIRCLE48 = (() => { const t = new Array(96); for (let i = 0; i < 48; i++) { const a = i / 48 * 2 * Math.PI; t[i * 2] = Math.cos(a); t[i * 2 + 1] = Math.sin(a); } return t; })();
const odbCircle = (cx, cy, r, seg = 48) => {
  const p = new Array(seg * 2);
  if (seg === 48) {
    for (let i = 0; i < 96; i += 2) { p[i] = cx + r * CIRCLE48[i]; p[i + 1] = cy + r * CIRCLE48[i + 1]; }
    return p;
  }
  for (let i = 0; i < seg; i++) { const a = i / seg * 2 * Math.PI; p[i * 2] = cx + r * Math.cos(a); p[i * 2 + 1] = cy + r * Math.sin(a); }
  return p;
};
// Sparse feature-index -> SNT link table: feature ids are small integers, so an
// array-backed map is noticeably cheaper to fill than a Map with hundreds of
// thousands of integer keys (eda/data of a large job carries ~800k FID lines).
class OdbFidMap {
  constructor() { this.a = []; }
  set(k, v) { this.a[k] = v; return this; }
  get(k) { return this.a[k]; }
  has(k) { return Object.prototype.hasOwnProperty.call(this.a, k); }
}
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
            map = nm === undefined ? null : (out.fids.get(nm) || (out.fids.set(nm, new OdbFidMap()), out.fids.get(nm)));
            fidMaps[L] = map;
          }
          if (map) map.set(fi, snt);
          pos = nl + 1;
          continue;
        }
      }
    }
    // Most remaining lines are `SNT <kind> [side comp toe]` (one per stub /
    // via / pin net attachment). Read their tokens in place; anything that does
    // not fit the plain space-separated shape falls through to the generic path.
    if (end - pos > 4 && text.charCodeAt(pos) === 83 && text.charCodeAt(pos + 1) === 78 && text.charCodeAt(pos + 2) === 84) {
      let e2 = end;
      for (let k = pos + 3; k < e2; k++) if (text.charCodeAt(k) === 59) { e2 = k; break; }
      while (e2 > pos + 4 && text.charCodeAt(e2 - 1) <= 32) e2--;
      let i = pos + 3, c;
      let ws = false;
      while (i < e2 && ((c = text.charCodeAt(i)) === 32 || c === 9)) { i++; ws = true; }
      if (ws && i < e2) {
        let j = i;
        while (j < e2 && text.charCodeAt(j) > 32) j++;
        let kind;
        if (j - i === 3) {
          const a = text.charCodeAt(i), b = text.charCodeAt(i + 1), c3 = text.charCodeAt(i + 2);
          kind = a === 84 && b === 79 && c3 === 80 ? 'TOP' : a === 86 && b === 73 && c3 === 65 ? 'VIA'
            : a === 84 && b === 82 && c3 === 67 ? 'TRC' : a === 80 && b === 76 && c3 === 78 ? 'PLN' : text.slice(i, j);
        } else kind = text.slice(i, j);
        let p2 = j;
        while (p2 < e2 && ((c = text.charCodeAt(p2)) === 32 || c === 9)) p2++;
        if (p2 >= e2) {
          snt = { net: out.nets.length - 1, kind, side: undefined, comp: NaN, toe: NaN };
          pos = nl + 1;
          continue;
        }
        const s0 = p2;
        while (p2 < e2 && text.charCodeAt(p2) > 32) p2++;
        const side = text.slice(s0, p2);
        let ok = true, v0 = NaN, v1 = NaN;
        for (let q = 0; q < 2 && ok; q++) {
          while (p2 < e2 && ((c = text.charCodeAt(p2)) === 32 || c === 9)) p2++;
          if (p2 >= e2) { ok = false; break; }
          let a = p2, neg = false;
          if (text.charCodeAt(a) === 45) { neg = true; a++; }
          if (a >= e2 || text.charCodeAt(a) < 48 || text.charCodeAt(a) > 57) { ok = false; break; }
          let v = 0;
          while (a < e2) { const d = text.charCodeAt(a); if (d < 48 || d > 57) break; v = v * 10 + (d - 48); a++; }
          if (a < e2 && text.charCodeAt(a) > 32) { ok = false; break; }
          if (q === 0) v0 = neg ? -v : v; else v1 = neg ? -v : v;
          p2 = a;
        }
        if (ok) {
          snt = { net: out.nets.length - 1, kind, side, comp: v0, toe: v1 };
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
        if (!out.fids.has(L)) out.fids.set(L, new OdbFidMap());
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
      case 'OC': if (ring) { const m = ring.length; odbArcInto(ring, ring[m - 2], ring[m - 1], n(f[1]), n(f[2]), n(f[3]), n(f[4]), f[5] === 'Y'); } break;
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
