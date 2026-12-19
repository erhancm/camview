'use strict';
// CSV exports from a design name fields that come from the imported file. A
// cell starting with = + - @ (or a tab / CR) would be read as a formula by
// Excel, Sheets or LibreOffice when the CSV is opened. CsvCell prefixes such
// text with an apostrophe and leaves real numbers (negative coordinates) alone.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const CsvCell = require('../www/csv-cell.js');
const PE = require('../www/panel-export.js');
const Panel = require('../www/panel.js');
const DIFF = require('../www/trace-sim-diff.js');

const WWW = path.join(__dirname, '..', 'www');

function vmContext(file, extra) {
  const src = fs.readFileSync(path.join(WWW, file), 'utf8');
  const cut = src.indexOf('// ---------- wiring ----------');
  assert.ok(cut > 0, file + ': wiring marker missing');
  const ctx = Object.assign({ console, CsvCell }, extra || {});
  vm.createContext(ctx);
  vm.runInContext(src.slice(0, cut), ctx);
  return ctx;
}

test('CsvCell neutralizes formula prefixes and leaves numbers and plain text alone', () => {
  for (const v of ['=1+1', '+SUM(A1)', '-1+1', '@SUM(A1)', '\t=cmd', '\r=cmd', '  =1']) {
    assert.equal(CsvCell.safeText(v), "'" + v, JSON.stringify(v));
  }
  for (const v of ['-1.5', '+2.5', '.5', '1e-3', '-2e+4', 'R10', '', null]) {
    assert.equal(CsvCell.safeText(v), v == null ? '' : v, JSON.stringify(v));
  }
  assert.equal(CsvCell.quote('a,b'), '"a,b"');
  assert.equal(CsvCell.quote('=1,2'), `"'=1,2"`);
  assert.equal(CsvCell.quote('a"b'), '"a""b"');
  assert.equal(CsvCell.quoted('a"b'), '"a""b"');
  assert.equal(CsvCell.quoted('-1.5'), '"-1.5"');
});

test('panel assembly XY keeps part names and values from acting as formulas', () => {
  const P = Panel.layout([0, 0, 40, 30], { profile: 'generic', method: 'vcut', rows: 1, cols: 1, frame: 'tb', fid: { sides: 'both' } });
  const parts = [
    { ref: '=1+1', value: '@SUM(A1)', pkg: '+cmd|calc', x: 10, y: 5, rot: 0, side: 'top' },
    { ref: 'R10', value: '1k', pkg: 'R_0603', x: 20, y: 5, rot: 0, side: 'top' },
  ];
  const csv = PE.assemblyXY(P, parts).csv;
  assert.match(csv, /"'=1\+1_1","'@SUM\(A1\)","'\+cmd\|calc",10\.000000,12\.000000,0\.000000,top,1,"'=1\+1"/);
  assert.match(csv, /"R10_1","1k","R_0603",20\.000000,12\.000000,0\.000000,top,1,"R10"/);
});

test('differential-pair CSV guards net names and stackup names, not negative numbers', () => {
  const csv = DIFF.reportCsv({
    netA: '=1+1', netB: 'USB_D-', verdict: 'pass', stackup: { name: '@stack' },
    lengthA: -1.5, lengthB: 2, zDiff: 100, checks: [], sections: [],
  });
  assert.match(csv, /^net A,'=1\+1$/m);
  assert.match(csv, /^net B,USB_D-$/m);
  assert.match(csv, /^stackup,'@stack$/m);
  assert.match(csv, /^length A \(mm\),-1\.5$/m);
  assert.match(csv, /^length B \(mm\),2$/m);
});

test('testpoint CSV guards text cells but keeps a negative X coordinate numeric', () => {
  const ctx = {
    fmt: (v, d) => Number(v).toFixed(d === undefined ? 3 : d),
    natCmp: (a, b) => String(a).localeCompare(String(b)),
    CsvCell,
  };
  const src = fs.readFileSync(path.join(WWW, 'app-testpoints.js'), 'utf8');
  vm.createContext(ctx);
  vm.runInContext(src.slice(0, src.indexOf('let tpReport')), ctx);
  const report = {
    reference: '=ref', candidate: 'B', created: 'now',
    result: {
      tolerance: 0.01, referenceCount: 1, candidateCount: 1, warnings: [],
      locations: [{ id: 'TP1', status: 'same', x: -1.25, y: 2, side: 'Top',
        before: [{ label: 'TP1', net: 'N' }], after: [{ label: 'TP1', net: 'N' }], notes: [] }],
      rows: [], nets: [],
    },
  };
  const csv = ctx.testpointReportCsv(report);
  assert.match(csv, /"Reference","'=ref"/);
  assert.match(csv, /"-1\.250000","2\.000000"/);
  assert.doesNotMatch(csv, /"'-1\.250000"/);
});

test('RF check CSV guards routed net names', () => {
  const RfCheck = require('../www/rf-check.js');
  const csv = RfCheck.csvText([
    { net: '=1+1', kind: 'se', z0: 50, tolPct: 10, status: 'pass', zMin: 49, zMax: 51, worstZ: 51, worstPct: 2, lengthMm: 1, message: 'ok' },
    { net: 'N,1', pair: '@N2', kind: 'diff', z0: 90, tolPct: 10, status: 'fail', worstZ: 70, worstPct: -22.2, lengthMm: 2, skewPs: 3, message: 'low', issues: [{ title: 'Skew' }] },
  ], CsvCell.quote);
  assert.match(csv, /^"N,1",'@N2,diff,90\.00,10\.0,,,70\.00,-22\.20,2\.000,,3\.0,fail,low,Skew\r$/m, 'failure first, pair name guarded, negative number kept');
  assert.match(csv, /^'=1\+1,,se,50\.00,/m);
});

test('index.html loads csv-cell.js before every module that uses it', () => {
  const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
  const at = html.indexOf('csv-cell.js?v=');
  assert.ok(at > 0, 'csv-cell.js script tag missing');
  for (const f of ['trace-sim-diff.js?v=', 'panel-export-write.js?v=', 'app-testpoints.js?v=', 'app-sim.js?v=']) {
    assert.ok(at < html.indexOf(f), 'csv-cell.js must load before ' + f);
  }
});
