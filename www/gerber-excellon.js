/* CAMView — Excellon (NC drill / route) parser, split out of gerber-parse.js.
 *
 * Pure data in / data out: no DOM, no network. Loaded as a classic script
 * (window.GerberExcellon) and via require() in Node. */
(function (root, factory) {
  const req = n => (typeof require === 'function' ? require(n) : null);
  const api = factory(root.GerberUtil || req('./gerber-util.js'));
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.GerberExcellon = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (GerberUtil) {
  'use strict';
  const { MM_PER_INCH, bboxOf, unionBB } = GerberUtil;

  // One coordinate line is one hole, so a short drill file can still ask for
  // millions of objects (or a route for millions of vertices). Same budget as
  // the Gerber parser: refuse with a readable message instead of growing the
  // tab until the browser runs out of memory.
  const MAX_ITEMS = 1000000;
  const MAX_PTS = 4000000;

  function parseExcellon(text, name, isPlated = true, opts) {
    text = String(text).replace(/^\uFEFF/, '');
    const items = [], warnings = [];
    const warn = m => { if (warnings.length < 60 && !warnings.includes(m)) warnings.push(m); };
    const maxItems = opts && opts.maxItems > 0 ? opts.maxItems : MAX_ITEMS;
    const maxPts = opts && opts.maxPts > 0 ? opts.maxPts : MAX_PTS;
    let pointBudget = 0;
    const tooMany = () => new Error('This drill file would draw more than ' + maxItems.toLocaleString('en-US') + ' objects. CAMView stopped there instead of running out of memory.');
    const tooManyPts = () => new Error('This drill file would draw more than ' + maxPts.toLocaleString('en-US') + ' points. CAMView stopped there instead of running out of memory.');
    // Route vertices are budgeted as they arrive, before they become an item.
    const takePts = n => {
      pointBudget += n;
      if (pointBudget > maxPts) throw tooManyPts();
    };
    const addItem = (it, pts = 0) => {
      if (items.length >= maxItems) throw tooMany();
      if (pts) takePts(pts);
      items.push(it);
    };
    const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
    let unit = MM_PER_INCH, unitKnown = false, zero = 'TZ'; // TZ keeps trailing zeros -> pad left
    let fmt = null, abs = true, inHeader = true, sawHeader = false;
    let tool = null, tools = {}, x = 0, y = 0;
    let route = null, routeMode = false, currentOp = 1;
    let plated = !!isPlated;
    // Pooling X2 attributes in the drill header: CAM tools state the plating
    // there (TF.FileFunction,Plated/NonPlated/MixedPlating) and per tool
    // (TA.AperFunction,Plated/NonPlated). One file can mix both kinds of hole,
    // so every tool carries its own flag and the file value is the default.
    const attrs = {};
    const toolPlated = {};
    let pendingToolPlated = null;
    const platedFor = t => (t !== null && toolPlated[t] !== undefined ? toolPlated[t] : plated);
    // A TA.AperFunction line describes the aperture defined on the next line.
    function assignToolPlating(id) {
      if (pendingToolPlated !== null) { toolPlated[id] = pendingToolPlated; pendingToolPlated = null; }
    }

    const scale = () => unit;
    function parseCoord(s, axis) {
      if (s === undefined) return null;
      const sign = s[0] === '-' ? -1 : 1, raw = s.replace(/^[+-]/, '');
      if (raw.includes('.')) return sign * parseFloat(raw) * scale();
      let f = fmt;
      if (!f) {
        f = unit === 1 ? { i: 3, d: 3 } : { i: 2, d: 4 };
      }
      let d = raw;
      const total = f.i + f.d;
      if (zero === 'TZ') d = d.padStart(total, '0'); // trailing zeros kept: leading omitted
      else d = d.padEnd(total, '0'); // leading zeros kept: trailing omitted
      return sign * parseInt(d || '0', 10) / Math.pow(10, f.d) * scale();
    }
    function addHit(px, py) {
      if (!(tool && tools[tool] > 0)) { warn('Drill hit before a tool was selected.'); return; }
      if (!Number.isFinite(px) || !Number.isFinite(py)) { warn('Drill hit with non-finite coordinates.'); return; }
      const d = tools[tool] * scale();
      if (!(d > 0)) { warn('Drill hit with non-positive tool diameter.'); return; }
      addItem({ t: 'circ', cx: px, cy: py, r: d / 2, w: 0, fill: true, drill: d, plated: platedFor(tool) });
    }
    function addSlot(x1, y1, x2, y2) {
      if (!(tool && tools[tool] > 0)) { warn('Slot before a tool was selected.'); return; }
      if (![x1, y1, x2, y2].every(Number.isFinite)) { warn('Slot with non-finite coordinates.'); return; }
      const d = tools[tool] * scale();
      if (!(d > 0)) { warn('Slot with non-positive tool diameter.'); return; }
      if (Math.hypot(x2 - x1, y2 - y1) < 1e-9) { addHit(x1, y1); return; }
      addItem({ t: 'poly', pts: [x1, y1, x2, y2], w: d, closed: false, fill: false, drill: d, plated: platedFor(tool) }, 4);
    }
    function finishRoute() {
      if (route && route.length >= 4 && tool && tools[tool] > 0) {
        if (route.every(Number.isFinite)) {
          const d = tools[tool] * scale();
          if (d > 0) addItem({ t: 'poly', pts: route.slice(), w: d, closed: false, fill: false, drill: d, plated: platedFor(tool) });
          else warn('Route with non-positive tool diameter.');
        } else warn('Route with non-finite coordinates.');
      }
      route = null; routeMode = false;
    }
    function handleHeaderLine(line) {
      if (/^M48\b/.test(line)) { sawHeader = true; return; }
      if (/^%$/.test(line) || /^M95\b/.test(line)) { if (sawHeader) inHeader = false; return; }
      if (/^METRIC\b/i.test(line)) { unit = 1; unitKnown = true; if (/,\s*(TZ|LZ)/i.test(line)) zero = /,\s*TZ/i.test(line) ? 'TZ' : 'LZ'; return; }
      if (/^ICI\s*,\s*(ON|OFF)/i.test(line)) { abs = !/ON/i.test(line); return; }
      if (/^INCH\b/i.test(line)) { unit = MM_PER_INCH; unitKnown = true; if (/,\s*(TZ|LZ)/i.test(line)) zero = /,\s*TZ/i.test(line) ? 'TZ' : 'LZ'; return; }
      if (/^M71\b/.test(line)) { unit = 1; unitKnown = true; return; }
      if (/^M72\b/.test(line)) { unit = MM_PER_INCH; unitKnown = true; return; }
      const tf = /^T(\d+).*?C([0-9.]+)/i.exec(line);
      if (tf) { tools[+tf[1]] = parseFloat(tf[2]); assignToolPlating(+tf[1]); return; }
      if (/^T\d+\s*$/.test(line)) { inHeader = false; handleBodyLine(line); return; }
      if (/^M30\b/.test(line)) { inHeader = false; return; }
      // Header but unknown: ignore (FMAT, ICI, VER, DETECT, ...)
    }
    function handleBodyLine(line) {
      if (!line) return;
      if (/^;/.test(line)) return;
      if (/^M30\b/.test(line)) { finishRoute(); return; }
      if (/^M15\b/.test(line)) {
        routeMode = true;
        route = (Number.isFinite(x) && Number.isFinite(y)) ? [x, y] : null;
        if (route) takePts(2);
        return;
      }
      if (/^M16\b|^M17\b/.test(line)) { finishRoute(); return; }
      if (/^G90\b/.test(line)) { abs = true; return; }
      if (/^G91\b/.test(line)) { abs = false; return; }
      if (/^G05\b/.test(line)) return;
      if (/^G93/.test(line)) { const xm = /X([+-]?[0-9.]+)/.exec(line), ym = /Y([+-]?[0-9.]+)/.exec(line); if (xm) x = parseCoord(xm[1], 'x'); if (ym) y = parseCoord(ym[1], 'y'); return; }
      if (/^M(0?0|02)\b/.test(line)) return;
      if (/^M71\b/.test(line)) { unit = 1; return; }
      if (/^M72\b/.test(line)) { unit = MM_PER_INCH; return; }
      // Tool selection. CAM350 and some P-CAD exports repeat the diameter and
      // feed/speed on the select line ("T1C.2F0S0") instead of a bare "T1";
      // accept both, and use the inline diameter when the header omitted it.
      const tm = /^T(\d+)(?![0-9])/i.exec(line);
      if (tm) {
        tool = +tm[1] || null;
        const cm = /C([0-9.]+)/i.exec(line);
        if (tool && cm) tools[tool] = parseFloat(cm[1]);
        if (tool) assignToolPlating(tool);
        if (tool && !(tool in tools)) warn('Tool T' + tm[1] + ' used without a definition.');
        return;
      }
      const g85 = /G85/.test(line);
      const g81 = /G81/.test(line);
      // Inline G85: X..Y..G85X..Y..
      if (g85 && (line.match(/X[+-]?[0-9.]+/g) || []).length >= 2) {
        const xs = [...line.matchAll(/X([+-]?[0-9.]+)/g)], ys = [...line.matchAll(/Y([+-]?[0-9.]+)/g)];
        const x1 = xs[0] ? parseCoord(xs[0][1], 'x') : x, y1 = ys[0] ? parseCoord(ys[0][1], 'y') : y;
        const x2 = xs[1] ? parseCoord(xs[1][1], 'x') : x1, y2 = ys[1] ? parseCoord(ys[1][1], 'y') : y1;
        addSlot(x1, y1, x2, y2); x = x2; y = y2; return;
      }
      const gm = /G0?([0123])/.exec(line);
      const xm = /X([+-]?[0-9.]+)/.exec(line), ym = /Y([+-]?[0-9.]+)/.exec(line);
      if (gm) currentOp = +gm[1];
      const nx = xm ? (abs ? parseCoord(xm[1], 'x') : x + parseCoord(xm[1], 'x')) : x;
      const ny = ym ? (abs ? parseCoord(ym[1], 'y') : y + parseCoord(ym[1], 'y')) : y;
      if (!xm && !ym) return;
      if (g81) { addSlot(x, y, nx, ny); }
      else if (routeMode) {
        if (!route) { route = (Number.isFinite(x) && Number.isFinite(y)) ? [x, y] : null; if (route) takePts(2); }
        if (route === null) { warn('Route with non-finite coordinates.'); return; }
        if (currentOp === 0) {
          finishRoute();
          route = (Number.isFinite(nx) && Number.isFinite(ny)) ? [nx, ny] : null;
          if (route) takePts(2);
          if (route === null) warn('Route with non-finite coordinates.');
        } else if (Number.isFinite(nx) && Number.isFinite(ny)) {
          route.push(nx, ny);
          takePts(2);
        } else {
          warn('Route with non-finite coordinates.');
        }
      } else if (currentOp === 0) {
        // rapid move, no hole
      } else {
        addHit(nx, ny);
      }
      x = Number.isFinite(nx) ? nx : x;
      y = Number.isFinite(ny) ? ny : y;
    }

    for (let raw of lines) {
      let line = raw.trim();
      if (!line) continue;
      if (line.startsWith(';')) {
        const m = /^;FORMAT=\{?(\d+):(\d+)/.exec(line);
        if (m) fmt = { i: +m[1], d: +m[2] };
        const f2 = /^;FILE_FORMAT=(\d+):(\d+)/.exec(line);
        if (f2) fmt = { i: +f2[1], d: +f2[2] };
        // CAM350/P-CAD mark plated and non-plated tools in a comment. The
        // comment is more authoritative than the filename.
        const tp = /^;TYPE\s*=\s*(.+)$/i.exec(line);
        if (tp) {
          const v = tp[1].trim();
          if (/^(NON[-_ ]?PLATED|NPTH|NON[-_ ]?CONDUCTIVE)$/i.test(v)) plated = false;
          else if (/^(PLATED|PTH)$/i.test(v)) plated = true;
        }
        // Gerber X2 header attributes ("#@!" lines from KiCad 8+ and other
        // CAM tools). NonPlated wins over Plated inside a token list because
        // "nonplated" contains "plated".
        const xa = /^;\s*#@!\s*(TF|TA)\.([A-Za-z]+),(.*)$/.exec(line);
        if (xa) {
          const toks = xa[3].split(',').map(v => v.trim().toLowerCase());
          const nonPlated = toks.some(v => v === 'nonplated' || v === 'non-plated' || v === 'npth');
          const isPlated = !nonPlated && toks.some(v => v === 'plated' || v === 'pth');
          if (xa[1] === 'TF' && xa[2] === 'FileFunction') {
            attrs.FileFunction = xa[3].trim();
            if (nonPlated) plated = false;
            else if (isPlated) plated = true; // MixedPlating keeps the default
          } else if (xa[1] === 'TA' && xa[2] === 'AperFunction') {
            if (nonPlated) pendingToolPlated = false;
            else if (isPlated) pendingToolPlated = true;
          }
        }
        continue;
      }
      if (inHeader) { handleHeaderLine(line); continue; }
      handleBodyLine(line);
    }
    if (!unitKnown) { unit = MM_PER_INCH; warn('Excellon has no unit statement; assuming inch.'); }
    return { name, items, warnings, unit, attrs, bounds: unionBB(items.map(it => bboxOf(it))) };
  }

  return { parseExcellon, MAX_ITEMS, MAX_PTS };
});
