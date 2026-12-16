/* CAMView — the export window from the keyboard.
 * The layer list and the output list are rebuilt on every change. They used to
 * be mouse-only: a layer or an output name could only be clicked, and a link
 * (the curved line between them) could only be clicked away. Rows now carry a
 * button role with one roving tab stop per list, and the shared pick / link
 * rule below is what both a click and Enter run.
 * Pure helpers, no DOM. Classic script (window.ExpRows) + require(). */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ExpRows = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  // Row identity across re-renders: the layer it stands for, or the output file.
  // Layers carry data-in, outputs data-id.
  function key(ds) {
    if (!ds) return '';
    if (ds.in != null) return 'in:' + ds.in;
    if (ds.part != null) return 'part:' + ds.part;
    if (ds.id != null) return 'out:' + ds.id;
    return '';
  }

  // The ListRows helper owns the shared list keyboard model (roving stop, the
  // activation keys, arrow / Home / End / Page steps). Resolved at call time so
  // the browser load order of list-rows.js does not matter here.
  const listRows = () => (typeof module === 'object' && module.exports ? require('./list-rows.js') : root.ListRows);

  // The link an activation completes: a picked output plus a layer, or the
  // other way round. Anything else is not a link. Returns [inId, outId].
  function linkFor(pending, t, id) {
    if (!pending) return null;
    if (t === 'in' && pending.t === 'out') return [id, pending.id];
    if (t === 'out' && pending.t === 'in') return [pending.id, id];
    return null;
  }

  // The pick left in hand after activating a layer that linked to nothing:
  // the same layer again puts it back down.
  function nextPending(pending, t, id) {
    return pending && pending.t === t && pending.id === id ? null : { t, id };
  }

  // Spoken names of the three things that can be focused.
  function inLabel(name, on) {
    return name + (on ? '' : ' (not exported)') + '. Enter picks this layer; then pick an output file to link it.';
  }
  function outLabel(name, layers, solo) {
    return name + (solo ? ' (shown on its own)' : '') + ': ' + layers + ' layer' + (layers === 1 ? '' : 's') +
      ' linked. Enter links the picked layer, or shows this file on its own.';
  }
  function wireLabel(from, to) {
    return 'Remove the link from ' + from + ' to ' + to;
  }
  // An own panel layer (fiducials, V-scores…): it is not linked like a design
  // layer; focusing its row shows it in the preview, as hovering does.
  function partLabel(name, sub) {
    return name + ' (panel, ' + sub + '). Focus shows it in the preview.';
  }

  // A tick box in an output's panel-layer column: names the panel layer and the
  // output it toggles, plus its on/off state. Focusing the box previews that
  // panel layer, the same as hovering it.
  function tkLabel(part, output, on) {
    return part + ' in ' + output + ': ' + (on ? 'included' : 'not included') + '. Click to ' + (on ? 'leave it out' : 'add it') + '.';
  }

  return {
    key,
    linkFor,
    nextPending,
    inLabel,
    outLabel,
    wireLabel,
    partLabel,
    tkLabel,
    tickLabel: tkLabel,
    tickBoxLabel: tkLabel,
    partTickLabel: tkLabel,
    stop: (keys, wanted) => listRows().stop(keys, wanted),
    activates: k => listRows().activates(k),
    step: (k, i, n, page) => listRows().step(k, i, n, page),
  };
});
