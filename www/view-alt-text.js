'use strict';
// Plain-language descriptions of the board view and its previews: the main 2D
// canvas (#cv), the export preview (#expPreview) and the Stackup Studio drawings.
// Used as the canvas aria-label so a screen reader can tell what is on screen.
// Pure data in, string out — no DOM access.
(function (root) {
  const f = (v, d = 1) => Number.isFinite(+v) ? (+v).toFixed(d) : '–';
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const arr = a => (a ? Array.from(a) : []);
  const trimDot = s => String(s || '').replace(/\.\s*$/, '');
  const joinList = (list, max = 5) => {
    const a = arr(list);
    if (a.length <= max) return a.join(', ');
    return a.slice(0, max).join(', ') + ` and ${a.length - max} more`;
  };

  // ----- main board view -----
  function viewText(o) {
    o = o || {};
    if (!o.hasDesign) {
      return 'Board view: no board is open. Open a Gerber, Excellon, ODB++ or archive file ' +
        'and this description will name its size, visible layers, zoom and selection.';
    }
    const bits = [
      `Board view of a ${f(o.widthMm, 1)} by ${f(o.heightMm, 1)} mm board` +
        (o.panelCopies > 1 ? `, shown on a panel of ${o.panelCopies} copies` : ''),
    ];
    const layers = arr(o.layers);
    bits.push(layers.length
      ? `${plural(layers.length, 'layer', 'layers')} shown: ${joinList(layers)}`
      : 'no layers are shown');
    bits.push(`${o.side === 'bottom' ? 'bottom' : 'top'} side${o.flipped ? ', mirrored' : ''}`);
    if (Number.isFinite(+o.zoom)) bits.push(`zoom ${f(o.zoom, 1)} px per ${o.unit || 'mm'}`);
    const sel = o.selection || {};
    if (sel.part) bits.push(`part ${sel.part} selected`);
    else if (sel.net) bits.push(`net ${sel.net} selected`);
    else if (sel.item) bits.push('one item selected');
    else if (sel.nets > 0) bits.push(`${plural(sel.nets, 'net', 'nets')} highlighted`);
    else bits.push('nothing selected');
    return bits.join('; ') + '.';
  }

  // ----- export preview -----
  function exportText(o) {
    o = o || {};
    if (!o.hasData) return 'Export preview: nothing to show until a board is open.';
    const bits = ['Export preview'];
    bits.push(o.solo
      ? `one layer on its own, ${o.solo}`
      : `${o.panel ? 'panel' : 'board'} layers stacked, bottom side first`);
    if (o.layerCount) bits.push(`${plural(o.layerCount, 'layer', 'layers')} drawn`);
    if (o.format) bits.push(`${o.format} output`);
    if (o.zoomPct && o.zoomPct !== 100) bits.push(`zoomed to ${o.zoomPct} %`);
    let s = bits.join('; ');
    if (o.note) s += '. ' + trimDot(o.note);
    return s + '.';
  }

  // ----- Stackup Studio: stack build preview -----
  function stackupText(o) {
    o = o || {};
    const n = +(o.layerCount || 0), cu = +(o.copperCount || 0);
    const bits = [`Stackup drawing of ${plural(n, 'layer', 'layers')} (${cu} copper), ` +
      `${f(o.thicknessMm, 3)} mm laminate`];
    if (o.maskMm) bits.push(`${f(o.thicknessMm + 2 * o.maskMm, 3)} mm including solder mask`);
    if (o.symmetric === false) bits.push('not symmetric');
    if (o.selected >= 0) bits.push(`row ${o.selected + 1} selected`);
    if (o.warnings) bits.push(plural(o.warnings, 'warning', 'warnings'));
    return bits.join('; ') + '.';
  }

  // ----- Stackup Studio: impedance width sweep -----
  function sweepText(o) {
    o = o || {};
    if (!o.points) return 'Width sweep chart: press "Solve trace width" to plot Z₀ against trace width.';
    return `Width sweep for L${o.layer}: Z₀ from ${f(o.zMin, 1)} to ${f(o.zMax, 1)} ohm over ` +
      `${f(o.wMin, 2)} to ${f(o.wMax, 2)} mm trace width, against a ${f(o.target, 0)} ohm target.`;
  }

  // ----- 3D view -----
  // How the camera looks at the board: polar angle from world +Z (the board's
  // thickness direction), in degrees. 0 is straight down, 90 edge-on.
  function view3dAngle(polar) {
    const p = +polar;
    if (!Number.isFinite(p)) return 'seen at an angle';
    const d = Math.max(0, Math.min(180, p));
    if (d <= 5) return 'seen straight down';
    if (d < 85) return `seen from above at about ${Math.round(d / 5) * 5}` + '\u00b0 off vertical';
    if (d <= 95) return 'seen edge-on';
    if (d < 175) return `seen from below at about ${Math.round((180 - d) / 5) * 5}` + '\u00b0 off vertical';
    return 'seen straight up from underneath';
  }
  function view3dText(o) {
    o = o || {};
    if (!o.hasBoard) {
      return '3D view: no board is open. Open a design to see its board modelled with its ' +
        'stackup, and this description will name its size, side, layers and viewing angle.';
    }
    const bits = [`3D view of a ${f(o.widthMm, 1)} by ${f(o.heightMm, 1)} mm board` +
      (o.panelCopies > 1 ? `, shown on a panel of ${o.panelCopies} copies` : '')];
    const stack = [];
    if (+o.thicknessMm > 0) stack.push(`${f(o.thicknessMm, 2)} mm thick`);
    if (o.copperCount) stack.push(plural(o.copperCount, 'copper layer', 'copper layers'));
    if (stack.length) bits.push(stack.join(', '));
    bits.push(`${o.side === 'bottom' ? 'bottom' : 'top'} side up`);
    bits.push(view3dAngle(o.viewPolar));
    bits.push(o.explode > 0.02 ? `exploded to ${Math.round(o.explode * 100)} %` : 'assembled');
    if (o.spin) bits.push('spinning slowly');
    const layers = arr(o.layers), total = +(o.layerTotal || layers.length);
    if (layers.length) {
      bits.push(`${total > layers.length ? `${layers.length} of ${total}` : layers.length} ` +
        `layers shown: ${joinList(layers)}`);
    } else {
      bits.push(total ? 'no layers are shown' : 'no layers');
    }
    return bits.join('; ') + '.';
  }

  // Value text for the Explode slider (#rngExplode). The range runs 0..400 and
  // each step is one percent, so a screen reader would otherwise read a bare
  // number with no unit and no hint whether the board is still whole. Same
  // wording the scene description uses.
  function explodeValueText(pct) {
    const n = Math.max(0, Math.min(400, Math.round(+pct) || 0));
    return n === 0 ? '0%, assembled' : `${n}%, exploded`;
  }

  const api = { viewText, exportText, stackupText, sweepText, view3dText, explodeValueText };
  root.ViewAltText = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
