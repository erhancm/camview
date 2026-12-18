'use strict';
// File-derived testpoint names (refdes / net names) reach the comparison report
// HTML. A layout file can name a part <img src=x onerror=...>; every such field
// must be HTML-escaped in the report, including the near-miss sentence and the
// map's data-labels attribute.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const CsvCell = require('../www/csv-cell.js');

const WWW = path.join(__dirname, '..', 'www');
const src = fs.readFileSync(path.join(WWW, 'app-testpoints.js'), 'utf8');
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const ctx = {
  console, CsvCell, esc,
  fmt: (v, d) => Number(v).toFixed(d === undefined ? 3 : d),
  natCmp: (a, b) => String(a).localeCompare(String(b)),
};
vm.createContext(ctx);
vm.runInContext(src.slice(0, src.indexOf('let tpReport')), ctx);

const BAD = '<img src=x onerror=alert(1)>';

function reportWith(name) {
  const loc = (id, status, side, before, after, nearMiss) => ({
    id, status, x: 1, y: 2, side, before, after, notes: [], nearMiss: nearMiss ?? null,
  });
  const p = (label, net) => ({ label, net, side: 'Top', x: 1, y: 2, rotation: 0, footprint: 'TP_SMD', drill: 0.8, pads: [] });
  const locations = [
    loc('TP1', 'new', 'Top', [], [p(name, name)], 0.42),
    loc('TP2', 'net', 'Top', [p(name, 'N1')], [p(name, 'N2')], null),
    loc('TP3', 'removed', 'Top', [p(name, 'N1')], [], null),
    loc('TP4', 'same', 'Top', [p(name, 'N1')], [p(name, 'N1')], null),
  ];
  return {
    reference: name, candidate: 'candidate.gko', created: '2026-12-18T00:00:00.000Z', mirror: false,
    result: {
      tolerance: 0.01, referenceCount: 3, candidateCount: 3, warnings: [], locations,
      board: null, outline: { reference: [], candidate: [] },
      rows: [{ label: name, status: 'Changed', changes: ['net'], before: p(name, 'N1'), after: p(name, 'N2') }],
      nets: [{ net: name, status: 'Net changed', before: [name], after: [name] }],
    },
  };
}

test('markup-shaped testpoint names are escaped throughout the report', () => {
  const html = ctx.testpointReportMarkup(reportWith(BAD));
  assert.ok(!html.includes(BAD), 'raw markup leaked into the report');
  assert.ok(!/<img\b/i.test(html), 'an <img> element was created from a file-derived name');
  assert.ok(html.includes(esc(BAD) + ' 0.4200 mm'), 'near-miss sentence must show the escaped name');
  // table rows and the map's JSON attribute carry the escaped text too
  assert.ok(html.includes('data-labels="'), 'map labels attribute missing');
  const attr = html.match(/data-labels="([^"]*)"/)[1];
  assert.ok(!attr.includes('<'), 'attribute must not contain a raw tag');
  const labels = JSON.parse(attr.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));
  assert.ok(labels.every(l => typeof l.t === 'string'));
  assert.ok(labels.some(l => l.t.includes(BAD)), 'label text itself stays intact after decoding');
});

test('a missing compared label in the near-miss sentence does not print undefined', () => {
  const html = ctx.testpointReportMarkup(reportWith(''));
  assert.ok(!html.includes('undefined 0.4200 mm'));
  assert.ok(html.includes(' 0.4200 mm): probably intended'));
});
