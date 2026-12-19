/* CAMView — the RF net list: which nets carry RF signals and the impedance
 * each one must meet. One entry per net:
 *   { net, kind: 'se' | 'diff', pair?: partner net (diff only), z0: Ω, tolPct: %,
 *     skewPs?: intra-pair skew limit in ps (diff only; DEFAULT_SKEW_PS when absent) }
 * Kept per design (keyed by designKey) in the browser and in .camview
 * projects. Pure helpers, loaded as a classic script (window.RfNets) and via
 * require(). */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RfNets = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MAX_NETS = 500;        // entries per design
  const MAX_DESIGNS = 50;      // designs kept in the browser store
  const MAX_NAME = 200;
  const DEFAULTS = { se: { z0: 50, tolPct: 10 }, diff: { z0: 100, tolPct: 10 } };
  const DEFAULT_SKEW_PS = 10;

  const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  function name(v) {
    if (typeof v !== 'string') return '';
    const s = v.replace(/[\u0000-\u001f\u007f]/g, '').trim();
    return s.length > MAX_NAME ? '' : s;
  }
  function num(v, lo, hi, d) {
    const n = typeof v === 'string' && v.trim() !== '' ? +v : v;
    return typeof n === 'number' && Number.isFinite(n) ? clamp(n, lo, hi) : d;
  }

  function normalizeEntry(e) {
    if (!isObj(e)) return null;
    const net = name(e.net);
    if (!net) return null;
    const kind = e.kind === 'diff' ? 'diff' : 'se';
    const d = DEFAULTS[kind];
    const out = { net, kind, z0: num(e.z0, 1, 500, d.z0), tolPct: num(e.tolPct, 0.1, 100, d.tolPct) };
    if (kind === 'diff') {
      const pair = name(e.pair);
      if (pair && pair !== net) out.pair = pair;
      if (e.skewPs !== undefined && e.skewPs !== null && e.skewPs !== '') out.skewPs = num(e.skewPs, 0, 1000, DEFAULT_SKEW_PS);
    }
    return out;
  }

  // Clean a list: drop junk, keep the first entry for a net, and drop an
  // entry whose net is already the partner of an earlier differential pair.
  function normalizeList(list) {
    if (!Array.isArray(list)) return [];
    const out = [], seen = new Set();
    for (const raw of list) {
      if (out.length >= MAX_NETS) break;
      const e = normalizeEntry(raw);
      if (!e || seen.has(e.net)) continue;
      if (e.pair && seen.has(e.pair)) delete e.pair;
      seen.add(e.net);
      if (e.pair) seen.add(e.pair);
      out.push(e);
    }
    return out;
  }

  // The other half of a differential pair by its name: USB_P/USB_N, LVDS+/-,
  // D+/D-, DP/DM, TX_P/TX_N, CLK_T/CLK_C. Returns null when no partner exists
  // in `names` (an array or Set of the design's net names).
  const PAIR_RULES = [
    [/^(.*?)([_.-]?)P(\d*)$/i, 'N'], [/^(.*?)([_.-]?)N(\d*)$/i, 'P'],
    [/^(.*?)([_.-]?)\+(\d*)$/, '-'], [/^(.*?)([_.-]?)-(\d*)$/, '+'],
    [/^(.*?)([_.-]?)DP(\d*)$/i, 'DM'], [/^(.*?)([_.-]?)DM(\d*)$/i, 'DP'],
    [/^(.*?)([_.-])T(\d*)$/i, 'C'], [/^(.*?)([_.-])C(\d*)$/i, 'T'],
  ];
  function pairPartner(net, names) {
    const n = name(net);
    if (!n) return null;
    const has = names instanceof Set ? x => names.has(x) : x => Array.isArray(names) && names.includes(x);
    for (const [re, other] of PAIR_RULES) {
      const m = re.exec(n);
      if (!m || !m[1]) continue;
      const tail = n.slice(m[1].length + m[2].length, n.length - m[3].length);
      // keep the case of the letter that was swapped
      const swap = tail === tail.toLowerCase() ? other.toLowerCase() : other;
      const cand = m[1] + m[2] + swap + m[3];
      if (cand !== n && has(cand)) return cand;
    }
    return null;
  }

  // Add a net (no-op when it is already listed, as itself or as a partner).
  // opts: { kind, pair, z0, tolPct, names } — with kind 'diff' and no pair, the
  // partner is looked up in `names`.
  function add(list, net, opts) {
    const cur = normalizeList(list);
    const o = opts || {};
    const n = name(net);
    if (!n || find(cur, n)) return cur;
    const kind = o.kind === 'diff' ? 'diff' : 'se';
    let pair = kind === 'diff' ? (name(o.pair) || pairPartner(n, o.names || [])) : '';
    if (pair && find(cur, pair)) pair = '';
    const e = normalizeEntry({ net: n, kind, pair, z0: o.z0, tolPct: o.tolPct });
    return e ? normalizeList(cur.concat([e])) : cur;
  }
  function remove(list, net) {
    return normalizeList(list).filter(e => e.net !== net);
  }
  // Patch one entry. Switching kind resets z0/tol to the new kind's default
  // unless the patch gives them.
  function update(list, net, patch, names) {
    const p = patch || {};
    return normalizeList(normalizeList(list).map(e => {
      if (e.net !== net) return e;
      const next = Object.assign({}, e, p);
      if (p.kind && p.kind !== e.kind) {
        const d = DEFAULTS[p.kind === 'diff' ? 'diff' : 'se'];
        if (p.z0 === undefined) next.z0 = d.z0;
        if (p.tolPct === undefined) next.tolPct = d.tolPct;
        if (p.kind === 'diff' && !p.pair) next.pair = pairPartner(e.net, names || []) || '';
        if (p.kind !== 'diff') { delete next.pair; delete next.skewPs; }
      }
      return next;
    }));
  }
  // The entry for a net, matching the partner of a differential pair too.
  function find(list, net) {
    if (!Array.isArray(list) || !net) return null;
    return list.find(e => e && (e.net === net || e.pair === net)) || null;
  }

  // A key that names one design across reloads and project files: board size,
  // item count and layer count (the same inputs the panel settings key uses).
  // `k` converts model units to millimetres.
  function designKey(M, k) {
    if (!M || !Array.isArray(M.items)) return '';
    const s = k || 1;
    const b = Array.isArray(M.bb) && M.bb.length === 4 && M.bb.every(Number.isFinite) ? M.bb : [0, 0, 0, 0];
    const ni = M._keyItems != null ? M._keyItems : M.items.length;
    return 'rf:' + ((b[2] - b[0]) * s).toFixed(2) + 'x' + ((b[3] - b[1]) * s).toFixed(2) + ':' + ni + ':' + Object.keys(M.layers || {}).length;
  }

  // Browser store: { designs: { key: list }, order: [keys, oldest first] }.
  function normalizeStore(st) {
    const out = { designs: {}, order: [] };
    if (!isObj(st) || !isObj(st.designs)) return out;
    const keys = Array.isArray(st.order) ? st.order.filter(k => typeof k === 'string' && Object.prototype.hasOwnProperty.call(st.designs, k)) : [];
    for (const k of Object.keys(st.designs)) if (!keys.includes(k)) keys.push(k);
    for (const k of keys.slice(-MAX_DESIGNS)) {
      if (k === '__proto__' || k.length > MAX_NAME) continue;
      const list = normalizeList(st.designs[k]);
      if (list.length) { out.designs[k] = list; out.order.push(k); }
    }
    return out;
  }
  function getFor(st, key) {
    const s = normalizeStore(st);
    return key && Object.prototype.hasOwnProperty.call(s.designs, key) ? s.designs[key] : [];
  }
  function setFor(st, key, list) {
    const s = normalizeStore(st);
    if (!key || key === '__proto__') return s;
    const l = normalizeList(list);
    delete s.designs[key];
    s.order = s.order.filter(k => k !== key);
    if (l.length) { s.designs[key] = l; s.order.push(key); }
    while (s.order.length > MAX_DESIGNS) delete s.designs[s.order.shift()];
    return s;
  }

  // Short label for a row or menu: "USB_P / USB_N · diff 90 Ω ±10 %".
  function describe(e) {
    if (!e) return '';
    const who = e.pair ? `${e.net} / ${e.pair}` : e.net;
    return `${who} · ${e.kind === 'diff' ? 'diff' : 'SE'} ${+e.z0.toFixed(2)} Ω ±${+e.tolPct.toFixed(2)} %`;
  }

  return {
    MAX_NETS, MAX_DESIGNS, DEFAULTS, DEFAULT_SKEW_PS,
    normalizeEntry, normalizeList, pairPartner, add, remove, update, find,
    designKey, normalizeStore, getFor, setFor, describe,
  };
});
