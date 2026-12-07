'use strict';
const test = require('node:test');
const assert = require('node:assert');
const PP = require('../www/panel-profiles.js');

test('the four fab profiles exist, Generic first', () => {
  assert.deepStrictEqual(PP.PROFILES.map(p => p.id), ['generic', 'jlcpcb', 'pcbway', 'eurocircuits']);
});

test('Generic defines every rule', () => {
  for (const k of Object.keys(PP.RULES)) assert.ok(PP.PROFILES[0].rules[k], 'generic lacks ' + k);
});

test('every fab value names a source page that exists, and only known rules', () => {
  for (const p of PP.PROFILES) {
    for (const [k, rule] of Object.entries(p.rules)) {
      assert.ok(PP.RULES[k], `${p.id}: unknown rule ${k}`);
      if (p.id === 'generic') { assert.strictEqual(rule.src, 'generic'); continue; }
      assert.ok(PP.SOURCES[rule.src], `${p.id}.${k}: source ${rule.src} missing`);
      assert.match(PP.SOURCES[rule.src], /^https:\/\//);
    }
  }
});

test('values are plausible', () => {
  for (const p of PP.PROFILES) {
    const v = PP.values(p.id);
    assert.ok(v.panelMin[0] < v.panelMax[0] && v.panelMin[1] < v.panelMax[1], p.id + ' panel size');
    for (const k of ['railWidth', 'fidDia', 'toolDia', 'biteDia', 'millGap', 'vcutCopper']) assert.ok(v[k] > 0 && v[k] < 20, `${p.id}.${k}=${v[k]}`);
    assert.ok(v.fidMask > v.fidDia, p.id + ' fiducial mask opening larger than the dot');
    assert.ok(v.vcutThicknessMin < v.vcutThicknessMax, p.id + ' V-cut thickness range');
    assert.strictEqual(v.vcutJump, false, p.id + ': no profiled fab allows jump scoring');
  }
});

test('resolve marks fallbacks as generic', () => {
  const r = PP.resolve('eurocircuits');
  assert.strictEqual(r.vcutCopper.v, 0.45);
  assert.strictEqual(r.vcutCopper.generic, false);
  assert.strictEqual(r.fidDia.generic, true);
  assert.strictEqual(r.fidDia.v, PP.PROFILES[0].rules.fidDia.v);
  assert.strictEqual(PP.resolve('jlcpcb').vcutAngle.v, 25);
});
