/* CAMView — ODB++ features scanners: attribute strings and fast in-place line
 * parsers for the hot `L`/`P`/`OB`/`OS`/`OC` lines (used by odb-features.js).
 * Classic script (window.OdbFeaturesFast) and require() in Node. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.OdbFeaturesFast = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  // Most features carry no attributes: share one empty object instead of
  // allocating one per parsed feature (hundreds of thousands on large jobs).
  const EMPTY_ATTRS = Object.freeze({});
  // Whitespace trimmed by String.prototype.trim for the Latin-1 feature text.
  const isAttrWs = c => c === 32 || (c >= 9 && c <= 13) || c === 160 || c === 5760 || (c >= 8192 && c <= 8202) || c === 8232 || c === 8233 || c === 8239 || c === 8287 || c === 12288 || c === 65279;

  // Attribute strings: hand scanner instead of split(',').map(kv.trim().split('=')):
  // big files can carry hundreds of thousands of unique attribute strings (e.g. a
  // per-feature ;ID= number), where the array/trim allocations dominated the parse.
  // Same parsing rules as the split form. `attrNames` is the shared index table
  // that the `@` lines fill in while parsing continues.
  function makeAttrsOf(attrNames) {
    // Many features repeat the same attribute string; share one object per string.
    const attrCache = new Map();
    return s => {
      if (!s) return EMPTY_ATTRS;
      const hit = attrCache.get(s);
      if (hit) return hit;
      const o = {};
      const len = s.length;
      let start = 0;
      while (start <= len) {
        let comma = s.indexOf(',', start);
        if (comma < 0) comma = len;
        let a = start, b = comma;
        while (a < b && isAttrWs(s.charCodeAt(a))) a++;
        while (b > a && isAttrWs(s.charCodeAt(b - 1))) b--;
        let eq = s.indexOf('=', a);
        if (eq >= b) eq = -1;
        if (eq < 0) {
          // An empty trimmed token counts as index 0 (``+'' === 0``), matching +''.
          const nm = attrNames[+s.slice(a, b)];
          if (nm) o[nm] = true;
        } else {
          let idx = 0, plain = eq - a > 0 && eq - a <= 6;
          for (let k = a; plain && k < eq; k++) {
            const d = s.charCodeAt(k) - 48;
            if (d < 0 || d > 9) plain = false; else idx = idx * 10 + d;
          }
          if (!plain) idx = +s.slice(a, eq);
          const nm = attrNames[idx];
          if (nm) {
            const eq2 = s.indexOf('=', eq + 1);
            o[nm] = s.slice(eq + 1, eq2 >= 0 && eq2 < b ? eq2 : b);
          }
        }
        if (comma === len) break;
        start = comma + 1;
      }
      Object.freeze(o);
      attrCache.set(s, o);
      return o;
    };
  }

  // Fast in-place line parsers for the hot `L` and `OB`/`OS` lines: scan the
  // line characters and parse decimal coordinates without slicing the line or
  // building a split() array. Anything unusual (extra whitespace kinds,
  // exponent numbers, long digit strings) returns false and the caller falls
  // back to the original split path, so behaviour stays identical.
  const POW10 = [1, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13, 1e14, 1e15, 1e16, 1e17, 1e18, 1e19, 1e20, 1e21, 1e22];
  const FAST_OUT = [0, 0, 0, 0, 0];
  // P line: x, y, symbol (or -1, symbol, resize), polarity, a skipped token,
  // orientation and (for 8/9) a free angle.
  const P_OUT = [0, 0, 0, 0, 0, 0, 0];
  let NUM_POS = 0;
  function scanFloat(text, i, end) {
    let c = text.charCodeAt(i), neg = false;
    if (c === 45) { neg = true; c = text.charCodeAt(++i); } else if (c === 43) c = text.charCodeAt(++i);
    let n = 0, digits = 0, frac = 0;
    while (c >= 48 && c <= 57) { n = n * 10 + (c - 48); digits++; c = text.charCodeAt(++i); }
    if (c === 46) {
      c = text.charCodeAt(++i);
      while (c >= 48 && c <= 57) { n = n * 10 + (c - 48); digits++; frac++; c = text.charCodeAt(++i); }
    }
    if (!digits || digits > 15 || frac > 22) return undefined;
    // Reading past `end` can only yield a non-digit (newline, CR, ';', space
    // or NaN at EOF), so the digit loops need no per-character end test.
    if (i < end && c !== 32 && c !== 9 && c !== 10 && c !== 13) return undefined;
    NUM_POS = i;
    let v = n;
    if (frac) v /= POW10[frac];
    return neg ? -v : v;
  }
  // Returns the polarity char code ('P'/'N' or any single-char token), or 0 to
  // fall back. Fills FAST_OUT[0..4] with x1, y1, x2, y2 and the symbol index.
  function parseLFast(text, p, end) {
    let i = p + 1, c = text.charCodeAt(i);
    if (c !== 32 && c !== 9) return 0;
    for (let k = 0; k < 5; k++) {
      // Fused number scan: skip the separator spaces and scan digits without
      // calling scanFloat and without a per-character end check (only a
      // non-digit can sit at `end`, see scanFloat).
      do { c = text.charCodeAt(++i); } while (c === 32 || c === 9);
      if (i >= end) return 0;
      let neg = false;
      if (c === 45) { neg = true; c = text.charCodeAt(++i); } else if (c === 43) c = text.charCodeAt(++i);
      let n = 0, digits = 0, frac = 0;
      while (c >= 48 && c <= 57) { n = n * 10 + (c - 48); digits++; c = text.charCodeAt(++i); }
      if (c === 46) {
        c = text.charCodeAt(++i);
        while (c >= 48 && c <= 57) { n = n * 10 + (c - 48); digits++; frac++; c = text.charCodeAt(++i); }
      }
      if (!digits || digits > 15 || frac > 22) return 0;
      if (c !== 32 && c !== 9 && c !== 10 && c !== 13) return 0;
      let v = n;
      if (frac) v /= POW10[frac];
      FAST_OUT[k] = neg ? -v : v;
    }
    while (i < end && ((c = text.charCodeAt(i)) === 32 || c === 9)) i++;
    if (i >= end) return 0;
    const pol = text.charCodeAt(i);
    i++;
    if (i < end) {
      c = text.charCodeAt(i);
      if (c !== 32 && c !== 9) return 0;
    }
    return pol;
  }
  // `OB x y [kind]` (kind checked for 'H') or `OS x y`; fills FAST_OUT[0..1]
  // and FAST_OUT[2] with the kind char code (0 if the token is absent).
  function parsePairFast(text, p, end, needKind) {
    let i = p + 2, c = text.charCodeAt(i);
    if (c !== 32 && c !== 9) return false;
    while (i < end && ((c = text.charCodeAt(i)) === 32 || c === 9)) i++;
    let v = scanFloat(text, i, end);
    if (v === undefined) return false;
    FAST_OUT[0] = v; i = NUM_POS;
    while (i < end && ((c = text.charCodeAt(i)) === 32 || c === 9)) i++;
    v = scanFloat(text, i, end);
    if (v === undefined) return false;
    FAST_OUT[1] = v; i = NUM_POS;
    if (!needKind) return true;
    FAST_OUT[2] = 0;
    if (i < end) {
      while (i < end && ((c = text.charCodeAt(i)) === 32 || c === 9)) i++;
      if (i < end) {
        const k = text.charCodeAt(i);
        i++;
        if (i < end) {
          c = text.charCodeAt(i);
          if (c !== 32 && c !== 9) return false;
        }
        FAST_OUT[2] = k;
      }
    }
    return true;
  }
  // `P x y sym [polarity ...]` or `P x y -1 sym resize polarity ...`.
  // Fills P_OUT: 0 x, 1 y, 2 symbol, 3 resize, 4 orientation, 5 angle, 6 neg.
  function parsePFast(text, p, end) {
    let i = p + 1, c = text.charCodeAt(i);
    if (c !== 32 && c !== 9) return false;
    for (let k = 0; k < 3; k++) {
      while (i < end && ((c = text.charCodeAt(i)) === 32 || c === 9)) i++;
      const v = scanFloat(text, i, end);
      if (v === undefined) return false;
      P_OUT[k] = v; i = NUM_POS;
    }
    let si = P_OUT[2], resize = 1;
    while (i < end && ((c = text.charCodeAt(i)) === 32 || c === 9)) i++;
    if (i >= end) return false;
    if (si === -1) {
      let v = scanFloat(text, i, end);
      if (v === undefined) return false;
      si = v; i = NUM_POS;
      while (i < end && ((c = text.charCodeAt(i)) === 32 || c === 9)) i++;
      if (i >= end) return false;
      v = scanFloat(text, i, end);
      if (v === undefined) return false;
      resize = v || 1; i = NUM_POS;
      while (i < end && ((c = text.charCodeAt(i)) === 32 || c === 9)) i++;
      if (i >= end) return false;
    }
    const polStart = i;
    while (i < end && ((c = text.charCodeAt(i)) !== 32 && c !== 9)) i++;
    if (i === polStart || i >= end) return false;
    const neg = i - polStart === 1 && text.charCodeAt(polStart) === 78; // 'N'
    c = text.charCodeAt(i);
    if (c !== 32 && c !== 9) return false;
    // The token between polarity and orientation is not used by the parser.
    while (i < end && ((c = text.charCodeAt(i)) === 32 || c === 9)) i++;
    if (i >= end) return false;
    while (i < end && ((c = text.charCodeAt(i)) !== 32 && c !== 9)) i++;
    if (i >= end) return false;
    while (i < end && ((c = text.charCodeAt(i)) === 32 || c === 9)) i++;
    if (i >= end) return false;
    let v = scanFloat(text, i, end);
    if (v === undefined) return false;
    const orient = v; i = NUM_POS;
    let angle = 0;
    if (orient >= 8 && i < end) {
      c = text.charCodeAt(i);
      if (c !== 32 && c !== 9) return false;
      while (i < end && ((c = text.charCodeAt(i)) === 32 || c === 9)) i++;
      if (i < end) {
        v = scanFloat(text, i, end);
        if (v === undefined) return false;
        angle = v; i = NUM_POS;
      }
    }
    P_OUT[2] = si; P_OUT[3] = resize; P_OUT[4] = orient; P_OUT[5] = angle; P_OUT[6] = neg ? 1 : 0;
    return true;
  }
  // `OC xe ye xc yc Y|N`: four coordinates and the direction char code (0 on fallback).
  function parseOcFast(text, p, end) {
    let i = p + 2, c = text.charCodeAt(i);
    if (c !== 32 && c !== 9) return 0;
    for (let k = 0; k < 4; k++) {
      while (i < end && ((c = text.charCodeAt(i)) === 32 || c === 9)) i++;
      const v = scanFloat(text, i, end);
      if (v === undefined) return 0;
      FAST_OUT[k] = v; i = NUM_POS;
    }
    while (i < end && ((c = text.charCodeAt(i)) === 32 || c === 9)) i++;
    if (i >= end) return 0;
    const dir = text.charCodeAt(i++);
    if (i < end) {
      c = text.charCodeAt(i);
      if (c !== 32 && c !== 9) return 0;
    }
    return dir;
  }

  return { EMPTY_ATTRS, makeAttrsOf, scanFloat, parseLFast, parsePairFast, parsePFast, parseOcFast, FAST_OUT, P_OUT, pos: () => NUM_POS };
});
