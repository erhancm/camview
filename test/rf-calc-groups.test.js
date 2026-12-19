'use strict';
// RF calculator picker (RayRF parity): the studio rail shows one calculator
// group at a time, keeping the shared Variables box and the history card.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const G = require('../www/rf-calc-groups.js');

const root = path.join(__dirname, '..', 'www');
const studio = fs.readFileSync(path.join(root, 'app-sim-studio.js'), 'utf8');
const cards = fs.readFileSync(path.join(root, 'sim-calc-cards.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'assets', 'sim-studio.css'), 'utf8');

test('group ids are unique, ordered and guard invalid values', () => {
  const ids = G.GROUPS.map(g => g.id);
  assert.equal(new Set(ids).size, ids.length, 'unique group ids');
  assert.ok(ids.includes('impedance') && ids.includes('field'));
  assert.equal(G.isGroup('impedance'), true);
  assert.equal(G.isGroup('nope'), false);
  assert.equal(G.isGroup(undefined), false);
  for (const g of G.GROUPS) assert.ok(g.label && typeof g.label === 'string', `${g.id} has a label`);
});

test('every history recall kind maps to a real calculator group', () => {
  const m = studio.match(/const ST_CALC_RECALL = \{([\s\S]*?)\n\};/);
  assert.ok(m, 'ST_CALC_RECALL table present');
  const kinds = [...m[1].matchAll(/^\s*(\w+):/gm)].map(x => x[1]);
  assert.ok(kinds.length >= 12, 'all calculator kinds found');
  for (const kind of kinds) {
    const g = G.groupForKind(kind);
    assert.ok(G.isGroup(g), `${kind} → ${g || '(none)'}`);
  }
  assert.deepEqual(Object.keys(G.KIND_GROUP).sort(), kinds.sort(), 'no untracked history kind');
  assert.equal(G.groupForKind('unknown'), '');
});

test('studio markup has a picker with one option per group and hidden groups', () => {
  const pick = studio.match(/<select id="stCalcPick"[^>]*>([\s\S]*?)<\/select>/);
  assert.ok(pick, 'picker select present');
  const values = [...pick[1].matchAll(/<option value="([^"]+)">/g)].map(x => x[1]);
  assert.deepEqual(values, G.GROUPS.map(g => g.id), 'options match groups in order');
  assert.match(studio, /<label for="stCalcPick">Calculator<\/label>/);
  for (const g of G.GROUPS) {
    const re = new RegExp(`<div class="st-calc-group" data-calc-group="${g.id}" role="group" aria-label="[^"]+"${g.id === 'impedance' ? '' : ' hidden'}>`);
    assert.match(studio, re, `${g.id} group present${g.id === 'impedance' ? '' : ' and hidden'}`);
  }
  assert.equal((studio.match(/data-calc-group="/g) || []).length, G.GROUPS.length, 'one wrapper per group');
});

test('shared variables and history card stay outside the calculator groups', () => {
  const vars = studio.indexOf('id="stCalcVars"');
  const pick = studio.indexOf('id="stCalcPick"');
  const firstGroup = studio.indexOf('<div class="st-calc-group"');
  const lastGroup = studio.lastIndexOf('class="st-calc-group"');
  const hist = studio.indexOf('id="stCalcHistCard"');
  assert.ok(vars > 0 && vars < pick && pick < firstGroup, 'variables then picker then groups');
  assert.ok(hist > lastGroup, 'history card after the groups');
  for (const id of ['stCalcVswr', 'stCalcPatch', 'stCalcQwt', 'stCalcMs', 'stCalcEmb', 'stCalcSweep', 'stCalcVarSweep', 'stCalcSolve', 'stCalcField']) {
    const at = studio.indexOf(`id="${id}"`);
    assert.ok(at > firstGroup && at < hist, `${id} sits between the groups`);
  }
  const groupsBlock = studio.slice(studio.indexOf('<div class="st-rail-card st-calc">'), studio.indexOf('<div class="st-rail-card" id="stCalcHistCard"'));
  assert.equal((groupsBlock.match(/<div class="st-calc-group"/g) || []).length, G.GROUPS.length, 'all groups in the block');
  // The groups block must be balanced so the history card is not swallowed.
  assert.equal((groupsBlock.match(/<div\b/g) || []).length, (groupsBlock.match(/<\/div>/g) || []).length, 'divs balanced inside the groups block');
});

test('studio toggles one visible group, persists the choice and recalls into its group', () => {
  assert.match(studio, /calcGroup: 'impedance'/, 'default group in ST_DEFAULTS');
  assert.match(studio, /function stCalcShowGroup\(id, persist\) \{ return stCards\.groups\.show\(id, persist\); \}/);
  assert.match(cards, /function showGroup\(id, persist\)/);
  assert.match(cards, /box\.hidden = box\.dataset\.calcGroup !== gid/);
  assert.match(cards, /pick\.value = gid/);
  assert.match(studio, /\$\('stCalcPick'\)\.addEventListener\('change', \(\) => stCalcShowGroup\(\$\('stCalcPick'\)\.value\)\)/);
  assert.match(studio, /stCalcShowGroup\(stSettings\.calcGroup \|\| 'impedance', false\)/, 'restored on open');
  assert.match(cards, /if \(persist !== false && settings\(\)\.calcGroup !== gid\) \{ settings\(\)\.calcGroup = gid; env\.save\(\); \}/);
  const recall = cards.slice(cards.indexOf('function recall(index)'));
  assert.match(recall, /gmod\.groupForKind\(e\.kind\)/, 'recall maps the history kind to its group');
  assert.match(recall, /showGroup\(grp, true\)/, 'recall switches to the result group before replay');
  assert.ok(recall.indexOf('showGroup(grp, true)') < recall.indexOf('env.runCalculator(e.kind)'), 'group switches before the replay');
});

test('CSS hides non-selected groups and the picker row is separated', () => {
  assert.match(css, /:is\(#simStudio, #rfCalcWin\) \.st-calc \.st-calc-group\[hidden\] \{ display: none; \}/);
  assert.match(css, /:is\(#simStudio, #rfCalcWin\) \.st-calc \.st-calc-pick \{/);
  assert.match(css, /:is\(#simStudio, #rfCalcWin\) \.st-calc \.st-calc-group > \.st-row:first-child \{ margin-top: 4px; \}/);
});

test('index.html loads rf-calc-groups.js before the studio script', () => {
  assert.ok(html.includes('<script src="rf-calc-groups.js?v=20261218a"></script>'), 'script tag present');
  assert.ok(html.indexOf('rf-calc-groups.js') < html.indexOf('app-sim-studio.js'), 'loaded before app-sim-studio.js');
  assert.ok(html.indexOf('rf-calc-vars.js') < html.indexOf('rf-calc-groups.js'), 'loaded after the variables module');
  assert.ok(html.indexOf('sim-calc-cards.js') > 0 && html.indexOf('sim-calc-cards.js') < html.indexOf('app-sim-studio.js'), 'card module loads before the studio');
});
