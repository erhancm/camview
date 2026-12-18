'use strict';
// Multi-board panels fold every member design onto one stackup (the deepest
// copper count). Member designs that disagree get a warning finding so the
// layer count is a deliberate choice rather than a surprise at the fab.
const test = require('node:test');
const assert = require('node:assert/strict');
const Panel = require('../www/panel.js');

const geom = (bb, copperLayers, label) => ({ bb, copper: [], outline: [], copperLayers, label });
const layout = (members, boards) => Panel.layout(
  Object.fromEntries(members.map((m, i) => [m.design, boards[i].bb])),
  { profile: 'generic', method: 'vcut', frame: 'none', fid: { sides: 'none' }, members },
  Object.fromEntries(members.map((m, i) => [m.design, boards[i]]))
);

test('mixed stackups: member designs with different copper counts raise a warning', () => {
  const P = layout(
    [{ id: 'm0', design: 'a', copies: 1 }, { id: 'm1', design: 'b', copies: 1 }],
    [geom([0, 0, 40, 30], 2, 'Control'), geom([0, 0, 20, 15], 4, 'Radio')]
  );
  const f = P.findings.filter(x => /^Mixed stackups/.test(x.text));
  assert.equal(f.length, 1);
  assert.equal(f[0].level, 'warn');
  assert.match(f[0].text, /Control 2-layer, Radio 4-layer/);
  assert.match(f[0].text, /one 4-layer stack/);
  assert.match(f[0].text, /2-layer board gets empty inner layers/);
});

test('mixed stackups: same layer count raises nothing; labels fall back to design ids', () => {
  const same = layout(
    [{ id: 'm0', design: 'a', copies: 1 }, { id: 'm1', design: 'b', copies: 1 }],
    [geom([0, 0, 40, 30], 2, 'Control'), geom([0, 0, 20, 15], 2, 'Radio')]
  );
  assert.deepEqual(same.findings.filter(x => /^Mixed stackups/.test(x.text)), []);
  const ids = layout(
    [{ id: 'm0', design: 'primary', copies: 1 }, { id: 'm1', design: 'd1', copies: 1 }],
    [{ bb: [0, 0, 40, 30], copper: [], outline: [], copperLayers: 2 }, geom([0, 0, 20, 15], 6)]
  );
  const f = ids.findings.filter(x => /^Mixed stackups/.test(x.text));
  assert.equal(f.length, 1);
  assert.match(f[0].text, /primary 2-layer, d1 6-layer/);
});

test('mixed stackups: unknown layer counts and single-member panels stay quiet', () => {
  const unknown = layout(
    [{ id: 'm0', design: 'a', copies: 1 }, { id: 'm1', design: 'b', copies: 1 }],
    [geom([0, 0, 40, 30], 4, 'Control'), geom([0, 0, 20, 15], undefined, 'Radio')]
  );
  assert.deepEqual(unknown.findings.filter(x => /^Mixed stackups/.test(x.text)), []);
  const one = layout(
    [{ id: 'm0', design: 'a', copies: 2 }],
    [geom([0, 0, 40, 30], 2, 'Control')]
  );
  assert.deepEqual(one.findings.filter(x => /^Mixed stackups/.test(x.text)), []);
});
