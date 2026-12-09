'use strict';
// Tabs (www/tabs.js): the open-document list behind the tab bar, which tab is
// active and how a tab titled, plus the title shortening. Pure model, no DOM.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const T = require('../www/tabs.js');

test('module exposes newId, TabSet and shortTitle', () => {
  assert.strictEqual(typeof T.newId, 'function');
  assert.strictEqual(typeof T.TabSet, 'function');
  assert.strictEqual(typeof T.shortTitle, 'function');
});

test('loads as a classic script: a later script sees the global TabsCore', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'www', 'tabs.js'), 'utf8');
  const context = vm.createContext({ window: {} }); // a browser: no module, no require
  vm.runInContext(source, context);
  assert.strictEqual(vm.runInContext('typeof TabsCore', context), 'object');
  assert.strictEqual(vm.runInContext('window.TabsCore === TabsCore', context), true);
  assert.strictEqual(vm.runInContext('TabsCore.shortTitle("a/b.tar.gz")', context), 'b');
  assert.strictEqual(vm.runInContext('new TabsCore.TabSet([{ id: "x" }]).activeId', context), 'x');
});

test('newId: "tab<N>-<rand>" ids, unique over 1000 calls', () => {
  const seen = new Set();
  for (let i = 0; i < 1000; i += 1) {
    const id = T.newId();
    assert.match(id, /^tab\d+-[a-z0-9]+$/);
    assert.ok(!seen.has(id), 'duplicate id ' + id);
    seen.add(id);
  }
  assert.strictEqual(seen.size, 1000);
});

test('constructor: a fresh set is empty with no active tab', () => {
  const set = new T.TabSet();
  assert.deepStrictEqual(set.items, []);
  assert.strictEqual(set.length, 0);
  assert.strictEqual(set.activeId, null);
  assert.strictEqual(set.active, null);
});

test('constructor: keeps the same records and falls back to the first as active', () => {
  const a = { id: 'a', name: 'a' };
  const b = { id: 'b', name: 'b' };
  const set = new T.TabSet([a, b]);
  assert.strictEqual(set.length, 2);
  assert.strictEqual(set.items[0], a, 'same record reference');
  assert.strictEqual(set.items[1], b, 'same record reference');
  assert.strictEqual(set.activeId, 'a', 'no active id given -> first tab');
  assert.strictEqual(set.active, a);
});

test('constructor: honours a valid active id, falls back to the first on an unknown one', () => {
  const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  assert.strictEqual(new T.TabSet(items, 'b').activeId, 'b');
  assert.strictEqual(new T.TabSet(items, 'nope').activeId, 'a');
});

test('add: appends, activates and returns the same record, filling in an id', () => {
  const set = new T.TabSet();
  const record = {};
  assert.strictEqual(set.add(record), record);
  assert.match(record.id, /^tab\d+-[a-z0-9]+$/);
  assert.strictEqual(set.length, 1);
  assert.strictEqual(set.items[0], record);
  assert.strictEqual(set.activeId, record.id);
  assert.strictEqual(set.active, record);
});

test('add: { activate: false } appends without switching the active tab', () => {
  const set = new T.TabSet();
  const first = set.add({});
  const second = set.add({}, { activate: false });
  assert.strictEqual(set.length, 2);
  assert.strictEqual(set.active, first);
  assert.notStrictEqual(first.id, second.id);
});

test('add: 1000 records get 1000 unique ids', () => {
  const set = new T.TabSet();
  for (let i = 0; i < 1000; i += 1) set.add({});
  assert.strictEqual(set.length, 1000);
  assert.strictEqual(new Set(set.items.map(record => record.id)).size, 1000);
});

test('add: a duplicate id is regenerated instead of rejected or merged', () => {
  const set = new T.TabSet();
  const one = set.add({ id: 'dup', n: 1 });
  const two = set.add({ id: 'dup', n: 2 });
  assert.strictEqual(one.id, 'dup');
  assert.notStrictEqual(two.id, 'dup');
  assert.strictEqual(set.length, 2);
  assert.strictEqual(set.get('dup'), one);
});

test('remove: the active tab hands over to the next one', () => {
  const set = new T.TabSet([{ id: 'a' }, { id: 'b' }, { id: 'c' }], 'b');
  const removed = set.remove('b');
  assert.strictEqual(removed.id, 'b');
  assert.strictEqual(set.length, 2);
  assert.strictEqual(set.activeId, 'c', 'next tab takes over');
});

test('remove: removing the last tab falls back to the previous one', () => {
  const b = { id: 'b' };
  const set = new T.TabSet([{ id: 'a' }, b, { id: 'c' }], 'c');
  assert.strictEqual(set.remove('c').id, 'c');
  assert.strictEqual(set.activeId, 'b');
  assert.strictEqual(set.active, b);
});

test('remove: an inactive tab goes without touching the active one, unknown ids give null', () => {
  const b = { id: 'b' };
  const set = new T.TabSet([{ id: 'a' }, b, { id: 'c' }]);
  assert.strictEqual(set.remove('b'), b);
  assert.strictEqual(set.length, 2);
  assert.strictEqual(set.activeId, 'a');
  assert.strictEqual(set.remove('nope'), null);
  assert.strictEqual(set.length, 2);
  assert.strictEqual(set.activeId, 'a');
});

test('remove: draining the set leaves no active tab', () => {
  const set = new T.TabSet([{ id: 'a' }, { id: 'b' }]);
  assert.strictEqual(set.remove('a').id, 'a');
  assert.strictEqual(set.activeId, 'b');
  assert.strictEqual(set.remove('b').id, 'b');
  assert.strictEqual(set.length, 0);
  assert.strictEqual(set.activeId, null);
  assert.strictEqual(set.active, null);
});

test('activate, get and indexOf address records by id', () => {
  const set = new T.TabSet([{ id: 'a' }, { id: 'b' }]);
  assert.strictEqual(set.indexOf('b'), 1);
  assert.strictEqual(set.indexOf('nope'), -1);
  assert.strictEqual(set.get('b').id, 'b');
  assert.strictEqual(set.get('nope'), null);
  assert.strictEqual(set.activate('b'), true);
  assert.strictEqual(set.activeId, 'b');
  assert.strictEqual(set.activate('nope'), false);
  assert.strictEqual(set.activeId, 'b', 'a failed activate does not change the tab');
});

test('cycle: ±1 steps through the tabs and wraps in both directions', () => {
  const set = new T.TabSet([{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
  assert.strictEqual(set.cycle(1).id, 'b');
  assert.strictEqual(set.activeId, 'b');
  assert.strictEqual(set.cycle(1).id, 'c');
  assert.strictEqual(set.cycle(1).id, 'a', 'wraps forward');
  assert.strictEqual(set.cycle(-1).id, 'c', 'wraps backward');
  assert.strictEqual(set.cycle(-2).id, 'a');
  assert.strictEqual(set.cycle(0).id, 'a', 'zero keeps the active tab');
});

test('cycle: null on an empty set, stays put with one tab', () => {
  assert.strictEqual(new T.TabSet().cycle(1), null);
  assert.strictEqual(new T.TabSet().cycle(-1), null);
  const set = new T.TabSet([{ id: 'only' }]);
  assert.strictEqual(set.cycle(1).id, 'only');
  assert.strictEqual(set.cycle(-1).id, 'only');
});

test('shortTitle: basename of / and \\ paths, whitespace trimmed and collapsed', () => {
  assert.strictEqual(T.shortTitle('/home/user/boards/main.kicad_pcb'), 'main.kicad_pcb');
  assert.strictEqual(T.shortTitle('C:\\Users\\me\\Projects\\main board.kicad_pcb'), 'main board.kicad_pcb');
  assert.strictEqual(T.shortTitle('main.kicad_pcb'), 'main.kicad_pcb');
  assert.strictEqual(T.shortTitle('/x/  my   board   '), 'my board');
  assert.strictEqual(T.shortTitle('  spaced   name.kicad_pcb '), 'spaced name.kicad_pcb');
});

test('shortTitle: strips archive extensions, chained and case-insensitive', () => {
  assert.strictEqual(T.shortTitle('main.kicad_pcb.zip'), 'main.kicad_pcb');
  assert.strictEqual(T.shortTitle('panel.GERBER.ZIP'), 'panel.GERBER');
  assert.strictEqual(T.shortTitle('backup.tgz'), 'backup');
  assert.strictEqual(T.shortTitle('backup.tar.gz'), 'backup');
  assert.strictEqual(T.shortTitle('backup.tar.gz.zip'), 'backup', 'chained extensions');
  for (const ext of ['7z', 'rar', 'tar', 'gz', 'xz', 'bz2', 'cab']) {
    assert.strictEqual(T.shortTitle('file.' + ext), 'file', ext);
  }
  assert.strictEqual(T.shortTitle('notes.txt'), 'notes.txt', 'unknown extensions stay');
});

test('shortTitle: cuts longer titles to max-1 chars plus an ellipsis', () => {
  const exact = 'x'.repeat(28);
  assert.strictEqual(T.shortTitle(exact), exact, 'a 28-char title fits the default');
  assert.strictEqual(T.shortTitle('y'.repeat(29)), 'y'.repeat(27) + '…');
  assert.strictEqual(T.shortTitle('y'.repeat(29)).length, 28);
  assert.strictEqual(T.shortTitle('abcdefghij', 5), 'abcd…');
  assert.strictEqual(T.shortTitle('a/b/0123456789', 5), '0123…', 'cut after the path split');
  assert.strictEqual(T.shortTitle('0123456789.zip'), '0123456789');
  assert.strictEqual(T.shortTitle('0123456789.zip', 5), '0123…', 'cut after the extension strip');
});

test('shortTitle: empty for empty or extension-only labels', () => {
  assert.strictEqual(T.shortTitle(''), '');
  assert.strictEqual(T.shortTitle('   '), '');
  assert.strictEqual(T.shortTitle(null), '');
  assert.strictEqual(T.shortTitle('.zip'), '');
});
