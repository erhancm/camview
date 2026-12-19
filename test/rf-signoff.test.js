'use strict';
const test = require('node:test');
const assert = require('node:assert');
const RfSignoff = require('../www/rf-signoff.js');

const stack = { name: 'JLC 4L', verified: true, thickness: 1.6, erFreq: 1,
  layers: [{ kind: 'copper', t: 0.035, weight: '1 oz' }, { kind: 'prepreg', t: 0.2, material: '7628', er: 4.4, tand: 0.02 }, { kind: 'copper', t: 0.035, weight: '1 oz' }] };
const entries = [{ net: 'RF_OUT', kind: 'se', z0: 50, tolPct: 10 }, { net: 'USB_P', pair: 'USB_N', kind: 'diff', z0: 90, tolPct: 10, skewPs: 10 }];
const pass = (e) => ({ net: e.net, pair: e.pair, kind: e.kind, z0: e.z0, tolPct: e.tolPct, status: 'pass', zMin: e.z0, zMax: e.z0, worstZ: e.z0, worstPct: 0, lengthMm: 12, layer: 1, message: 'ok' });

test('ready only when every RF net is checked, passes and is current', () => {
  const rows = entries.map(pass);
  assert.equal(RfSignoff.verdict({ entries, rows, stack }).ready, true);
  assert.equal(RfSignoff.verdict({ entries, rows, stack, stale: true }).ready, false);
  assert.equal(RfSignoff.verdict({ entries, rows, stack: null }).ready, false);
  const one = RfSignoff.verdict({ entries, rows: rows.slice(0, 1), stack });
  assert.equal(one.ready, false);
  assert.equal(one.summary.unchecked, 1);
  assert.match(one.reasons.join(' '), /USB_P \/ USB_N/);
  const fail = RfSignoff.verdict({ entries, rows: [rows[0], Object.assign({}, rows[1], { status: 'fail' })], stack });
  assert.equal(fail.ready, false);
  assert.match(fail.reasons[0], /1 RF net misses target/);
  assert.equal(RfSignoff.verdict({ entries: [], rows: [], stack }).ready, false);
});

test('report escapes design and net names and has no script', () => {
  const evil = '<img src=x onerror=alert(1)>';
  const e = [{ net: evil, kind: 'se', z0: 50, tolPct: 10 }];
  const html = RfSignoff.html({ design: evil, when: new Date(0), stack, entries: e, rows: [Object.assign(pass(e[0]), { message: evil, issues: [{ title: evil, text: evil }] })] });
  assert.ok(!html.includes('<img'));
  assert.ok(!/<script/i.test(html));
  assert.match(html, /Ready to sign off/);
  assert.match(html, /JLC 4L/);
  assert.match(html, /id="rsoPrint"/);
});

test('unchecked nets are listed in the table', () => {
  const html = RfSignoff.html({ design: 'b', stack, entries, rows: [pass(entries[0])] });
  assert.match(html, /Not ready to sign off/);
  assert.match(html, /USB_P \/ USB_N[\s\S]*Not checked/);
});
