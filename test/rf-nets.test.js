'use strict';
// RF net list: per-net impedance targets, differential partners, the browser
// store, and the .camview round trip.
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../www/rf-nets.js');
const ProjectFile = require('../www/project-file.js');

test('entries are cleaned and clamped', () => {
  assert.deepEqual(R.normalizeEntry({ net: ' RF_OUT ', z0: 9999, tolPct: -1 }), { net: 'RF_OUT', kind: 'se', z0: 500, tolPct: 0.1 });
  assert.deepEqual(R.normalizeEntry({ net: 'USB_P', kind: 'diff', pair: 'USB_N' }), { net: 'USB_P', kind: 'diff', z0: 100, tolPct: 10, pair: 'USB_N' });
  assert.equal(R.normalizeEntry({ net: 'USB_P', kind: 'diff', pair: 'USB_N', skewPs: '5' }).skewPs, 5);
  assert.equal(R.normalizeEntry({ net: 'USB_P', kind: 'diff', skewPs: -3 }).skewPs, 0);
  assert.equal(R.normalizeEntry({ net: 'A', skewPs: 5 }).skewPs, undefined, 'single-ended nets carry no skew limit');
  assert.equal(R.update([{ net: 'P', kind: 'diff', pair: 'N', skewPs: 4 }], 'P', { kind: 'se' }, [])[0].skewPs, undefined);
  assert.equal(R.normalizeEntry({ net: '' }), null);
  assert.equal(R.normalizeEntry({ net: 5 }), null);
  assert.equal(R.normalizeEntry(null), null);
  assert.equal(R.normalizeEntry({ net: 'A', kind: 'se', pair: 'B' }).pair, undefined);
});

test('lists drop duplicates and nets already used as a partner', () => {
  const l = R.normalizeList([{ net: 'A' }, { net: 'A', z0: 75 }, { net: 'P', kind: 'diff', pair: 'N' }, { net: 'N' }, 'junk']);
  assert.deepEqual(l.map(e => e.net), ['A', 'P']);
  assert.equal(l[0].z0, 50);
  assert.deepEqual(R.normalizeList('x'), []);
});

test('differential partners are found by name', () => {
  const names = new Set(['USB_P', 'USB_N', 'LVDS0+', 'LVDS0-', 'D+', 'D-', 'USB_DP', 'USB_DM', 'clk_t', 'clk_c', 'tx_p1', 'tx_n1', 'VCAP']);
  assert.equal(R.pairPartner('USB_P', names), 'USB_N');
  assert.equal(R.pairPartner('USB_N', names), 'USB_P');
  assert.equal(R.pairPartner('LVDS0+', names), 'LVDS0-');
  assert.equal(R.pairPartner('D-', names), 'D+');
  assert.equal(R.pairPartner('USB_DP', names), 'USB_DM');
  assert.equal(R.pairPartner('clk_t', names), 'clk_c');
  assert.equal(R.pairPartner('tx_p1', [...names]), 'tx_n1');
  assert.equal(R.pairPartner('VCAP', names), null);
  assert.equal(R.pairPartner('GND', names), null);
});

test('add, update, remove and find', () => {
  const names = ['USB_P', 'USB_N', 'ANT'];
  let l = R.add([], 'ANT');
  l = R.add(l, 'USB_P', { kind: 'diff', names, z0: 90 });
  assert.deepEqual(l[1], { net: 'USB_P', kind: 'diff', z0: 90, tolPct: 10, pair: 'USB_N' });
  assert.equal(R.add(l, 'USB_N').length, 2, 'a partner is not added twice');
  assert.equal(R.find(l, 'USB_N').net, 'USB_P');
  l = R.update(l, 'ANT', { z0: 75, tolPct: 5 });
  assert.equal(R.find(l, 'ANT').z0, 75);
  l = R.update(l, 'USB_P', { kind: 'se' });
  assert.deepEqual(R.find(l, 'USB_P'), { net: 'USB_P', kind: 'se', z0: 50, tolPct: 10 });
  l = R.update(l, 'ANT', { kind: 'diff' }, names);
  assert.equal(R.find(l, 'ANT').z0, 100);
  l = R.remove(l, 'ANT');
  assert.deepEqual(l.map(e => e.net), ['USB_P']);
  assert.match(R.describe({ net: 'USB_P', pair: 'USB_N', kind: 'diff', z0: 90, tolPct: 10 }), /USB_P \/ USB_N · diff 90 Ω ±10 %/);
});

test('design key and the browser store', () => {
  const M = { items: [1, 2, 3], layers: { 1: {}, 2: {} }, bb: [0, 0, 10, 5] };
  assert.equal(R.designKey(M, 1), 'rf:10.00x5.00:3:2');
  assert.equal(R.designKey(null), '');
  let st = R.setFor(null, 'k1', [{ net: 'A' }]);
  st = R.setFor(st, 'k2', [{ net: 'B' }]);
  assert.deepEqual(R.getFor(st, 'k1').map(e => e.net), ['A']);
  st = R.setFor(st, 'k1', []);
  assert.deepEqual(st.order, ['k2']);
  assert.deepEqual(R.getFor(st, '__proto__'), []);
  for (let i = 0; i < R.MAX_DESIGNS + 5; i++) st = R.setFor(st, 'd' + i, [{ net: 'N' }]);
  assert.equal(st.order.length, R.MAX_DESIGNS);
  assert.equal(st.designs.k2, undefined, 'the oldest design is dropped first');
});

test('.camview tabs keep their RF nets', () => {
  const src = { kind: 'gerber', name: 'b.zip', entries: [{ name: 'a.gbr', text: 'G04 x*\nM02*\n' }] };
  const tab = ProjectFile.tabFromPayload({ id: 't1', title: 'b', primary: { source: src } },
    { rfNets: [{ net: 'ANT', z0: 50 }, { net: 'USB_P', kind: 'diff', pair: 'USB_N', z0: 90 }, { bogus: 1 }] });
  const p = ProjectFile.normalize({ format: ProjectFile.FORMAT, version: ProjectFile.VERSION, tabs: [tab] });
  assert.deepEqual(p.tabs[0].rfNets.map(e => e.net), ['ANT', 'USB_P']);
  const back = ProjectFile.payloadFromTab(p.tabs[0]);
  assert.equal(back.rfNets[1].pair, 'USB_N');
  const none = ProjectFile.normalize({ format: ProjectFile.FORMAT, version: ProjectFile.VERSION, tabs: [{ id: 't', primary: { source: src } }] });
  assert.deepEqual(none.tabs[0].rfNets, []);
});
