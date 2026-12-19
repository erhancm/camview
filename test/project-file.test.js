'use strict';
// .camview project file (www/project-file.js): versioned container, validation,
// size/depth caps, prototype-key rejection, sanitising and round-trip stability.
const test = require('node:test');
const assert = require('node:assert/strict');
const PF = require('../www/project-file.js');

function sampleProject() {
  return {
    format: PF.FORMAT, version: PF.VERSION,
    savedAt: '2026-12-18T13:00:00.000Z',
    activeTab: 'tab-a',
    globals: { typeVis: { refdes: true, attr: false, copper: true }, bg: '#0b0b0f', selColor: '#FFEE00' },
    tabs: [
      {
        id: 'tab-a', title: 'Main board',
        primary: {
          source: { kind: 'gerber', name: 'Main board', entries: [
            { name: 'board-F.Cu.gbr', text: 'G04 copper *\nX0Y0D02*\n' },
            { name: 'board-Edge_Cuts.gbr', text: 'G04 edge *\nM02*\n' },
          ] },
          sch: { name: 'main.sch', text: 'S "Main" 1 1\n' },
        },
        comparison: {
          source: { kind: 'odb', name: 'job.tgz', files: { 'matrix/matrix': 'UNITS=MM\n', 'steps/pcb/stephdr': 'UNITS=MM\n' } },
          sch: null,
        },
        panelDesigns: [
          { id: 'd1', title: 'Side board', kind: 'gerber', files: { layout: 'side.gbr' },
            source: { kind: 'gerber', name: 'side', entries: [{ name: 'side.gbr', text: 'G04 side *\nM02*\n' }] } },
        ],
        view: {
          active: 'primary', s: 12.5, rot: 90, center: [10, 20], side: 'top',
          mirrorBottom: true, opacity: 0.55, odbMode: 'both', dimFar: false,
          visible: { primary: { 'f.cu': true }, comparison: { 'steps/pcb/layers/top': false } },
          layers: { primary: { 'f.cu': { vis: true, color: '#D9534F', oc: { trace: '#D9534F', text: null } } } },
          mode3d: true, panelOn: true,
        },
        section: { x0: 1, y0: 2, x1: 40, y1: 30 },
        panel: {
          key: 'b:50.00x40.00:100:8',
          settings: {
            profile: 'jlcpcb', method: 'milling', rows: 2, cols: 3,
            members: [
              { id: 'm1', design: 'primary', copies: 4, rot: 0 },
              { id: 'm2', design: 'd1', copies: 2, rot: 90, at: { x: 10.5, y: 0 } },
            ],
          },
        },
        checks: { findings: [
          { level: 'error', text: 'Member d1: no board outline available, skipped.', bb: [0, 0, 10, 10] },
          { level: 'warning', text: 'Rail text uses characters the silkscreen font lacks.' },
        ] },
      },
      { id: 'tab-b', title: 'Empty tab', primary: null, comparison: null },
    ],
  };
}

test('round-trip: every part survives parse(serialize) and serialisation is stable', () => {
  const src = sampleProject();
  const text = PF.serialize(src);
  const p = PF.parse(text);
  assert.equal(p.format, PF.FORMAT);
  assert.equal(p.version, 1);
  assert.equal(p.activeTab, 'tab-a');
  assert.deepEqual(p.globals, { typeVis: { refdes: true, attr: false, copper: true }, bg: '#0b0b0f', selColor: '#ffee00' });
  assert.equal(p.tabs.length, 2);
  const a = p.tabs[0];
  assert.equal(a.primary.source.entries[0].text, 'G04 copper *\nX0Y0D02*\n');
  assert.equal(a.primary.sch.text, 'S "Main" 1 1\n');
  assert.deepEqual(Object.keys(a.comparison.source.files).sort(), ['matrix/matrix', 'steps/pcb/stephdr']);
  assert.equal(a.panelDesigns[0].id, 'd1');
  assert.equal(a.panelDesigns[0].source.entries[0].name, 'side.gbr');
  assert.equal(a.view.s, 12.5);
  assert.equal(a.view.odbMode, 'both');
  assert.equal(a.view.layers.primary['f.cu'].oc.text, null);
  assert.deepEqual(a.section, { x0: 1, y0: 2, x1: 40, y1: 30 });
  assert.equal(a.panel.key, 'b:50.00x40.00:100:8');
  assert.equal(a.panel.settings.members.length, 2);
  assert.equal(a.panel.settings.members[1].design, 'd1');
  assert.equal(a.panel.settings.members[1].rot, 90);
  assert.equal(a.checks.findings.length, 2);
  assert.equal(a.checks.findings[0].level, 'error');
  assert.equal(p.tabs[1].primary, null);
  assert.equal(p.tabs[1].view, null);
  // Idempotent: parse -> serialize -> parse gives the same text and object.
  const text2 = PF.serialize(p);
  assert.equal(text2, text);
  assert.deepEqual(PF.parse(text2), p);
});

test('optional sections are omitted when absent and unknown fields are dropped', () => {
  const p = PF.parse(PF.serialize({
    format: PF.FORMAT, version: 1, tabs: [{ id: 't', title: 'T', primary: null, comparison: null, evil: 'x' }],
    extra: { a: 1 }, activeTab: 'nope',
  }));
  assert.equal(p.activeTab, 't');
  assert.equal(p.tabs[0].view, null);
  assert.equal(p.tabs[0].section, null);
  assert.equal(p.tabs[0].panel, null);
  assert.equal(p.tabs[0].checks, null);
  assert.equal('evil' in p.tabs[0], false);
  assert.equal('extra' in p, false);
});

test('malformed envelopes fail with clear codes', () => {
  const code = (fn) => { try { fn(); } catch (e) { assert.ok(e instanceof PF.ProjectFileError, 'ProjectFileError'); return e.code; } assert.fail('expected an error'); };
  assert.equal(code(() => PF.parse('{not json')), 'BAD_JSON');
  assert.equal(code(() => PF.parse('null')), 'BAD_FORMAT');
  assert.equal(code(() => PF.parse('[]')), 'BAD_FORMAT');
  assert.equal(code(() => PF.parse(JSON.stringify({ format: 'other', version: 1, tabs: [] }))), 'BAD_FORMAT');
  assert.equal(code(() => PF.parse(JSON.stringify({ format: PF.FORMAT, version: 2, tabs: [] }))), 'UNSUPPORTED_VERSION');
  assert.equal(code(() => PF.parse(JSON.stringify({ format: PF.FORMAT, version: '1', tabs: [] }))), 'UNSUPPORTED_VERSION');
  assert.equal(code(() => PF.parse(JSON.stringify({ format: PF.FORMAT, version: 1 }))), 'INVALID_TAB');
  assert.equal(code(() => PF.parse(JSON.stringify({ format: PF.FORMAT, version: 1, tabs: 'x' }))), 'INVALID_TAB');
  assert.equal(code(() => PF.serialize({ format: PF.FORMAT, version: 1, tabs: [null] })), 'INVALID_TAB');
  assert.equal(code(() => PF.parse(42)), 'BAD_FORMAT');
});

test('prototype-pollution keys are rejected at parse and from direct objects', () => {
  const evil = '{"format":"camview-project","version":1,"tabs":[{"id":"t","primary":null,"__proto__":{"polluted":true}}]}';
  assert.throws(() => PF.parse(evil), e => e.code === 'PROTO_KEY');
  const evil2 = '{"__proto__":{"x":1},"format":"camview-project","version":1,"tabs":[]}';
  assert.throws(() => PF.parse(evil2), e => e.code === 'PROTO_KEY');
  const nested = '{"format":"camview-project","version":1,"tabs":[{"id":"t","primary":null,"view":{"visible":{"primary":{"constructor":true}}}}]}';
  assert.throws(() => PF.parse(nested), e => e.code === 'PROTO_KEY');
  assert.equal({}.polluted, undefined);
});

test('prototype keys are never accepted as tab ids or panel design ids', () => {
  const source = { kind: 'gerber', name: 'b', entries: [{ name: 'b.gbr', text: 'G04*' }] };
  for (const bad of ['__proto__', 'constructor', 'prototype']) {
    const tab = PF.parse(JSON.stringify({
      format: PF.FORMAT, version: 1,
      tabs: [{ id: bad, title: 'x', primary: null, panelDesigns: [{ id: bad, title: 'P', source }] }],
    })).tabs[0];
    assert.equal(tab.id, 'tab1', `${bad} as tab id must fall back to a generated id`);
    assert.equal(tab.panelDesigns[0].id, 'd1', `${bad} as design id must fall back to a generated id`);
  }
  // A project active tab can never be the raw prototype key.
  const proj = PF.parse(JSON.stringify({
    format: PF.FORMAT, version: 1, activeTab: '__proto__', tabs: [{ id: '__proto__', primary: null }],
  }));
  assert.equal(proj.activeTab, 'tab1');
});

test('size and nesting caps stop oversized or deeply nested files before parsing', () => {
  const text = JSON.stringify(sampleProject());
  assert.throws(() => PF.parse(text, { limits: { fileBytes: 100 } }), e => e.code === 'TOO_LARGE');
  let deep = '0';
  for (let i = 0; i < 40; i++) deep = '[' + deep + ']';
  assert.throws(() => PF.parse(deep), e => e.code === 'TOO_DEEP');
  const okDeep = '{"format":"camview-project","version":1,"tabs":[]}';
  assert.equal(PF.parse(okDeep).tabs.length, 0);
  // A deeply nested but valid project within the cap parses; over the cap throws.
  assert.throws(() => PF.normalize({ format: PF.FORMAT, version: 1, tabs: new Array(33).fill(0).map((_, i) => ({ id: 't' + i })) }), e => e.code === 'TOO_MANY_TABS');
});

test('source validation: unknown kinds, empty files, traversal and oversized text', () => {
  const base = (source) => ({ format: PF.FORMAT, version: 1, tabs: [{ id: 't', primary: { source } }] });
  assert.throws(() => PF.normalize(base({ kind: 'step', name: 'x' })), e => e.code === 'UNKNOWN_KIND');
  assert.throws(() => PF.normalize(base({ kind: 'gerber', name: 'g', entries: [] })), e => e.code === 'INVALID_SOURCE');
  assert.throws(() => PF.normalize(base({ kind: 'gerber', name: '', entries: [{ name: 'a', text: '' }] })), e => e.code === 'INVALID_SOURCE');
  assert.throws(() => PF.normalize(base({ kind: 'gerber', name: 'g', entries: [{ name: '', text: '' }] })), e => e.code === 'INVALID_SOURCE');
  assert.throws(() => PF.normalize(base({ kind: 'odb', name: 'o', files: {} })), e => e.code === 'INVALID_SOURCE');
  assert.throws(() => PF.normalize(base({ kind: 'odb', name: 'o', files: { '../escape': 'x' } })), e => e.code === 'INVALID_SOURCE');
  assert.throws(() => PF.normalize(base({ kind: 'odb', name: 'o', files: { '/abs': 'x' } })), e => e.code === 'INVALID_SOURCE');
  assert.throws(() => PF.normalize(base({ kind: 'pads', name: 'p', text: '' })), e => e.code === 'INVALID_SOURCE');
  assert.throws(() => PF.normalize(base({ kind: 'gerber', name: 'g', entries: Array.from({ length: 5 }, (_, i) => ({ name: 'f' + i, text: 'x' })) }), { limits: { files: 4 } }), e => e.code === 'TOO_MANY_FILES');
  assert.throws(() => PF.normalize(base({ kind: 'gerber', name: 'g', entries: [{ name: 'f', text: 'x'.repeat(20) }] }), { limits: { fileChars: 10 } }), e => e.code === 'FILE_TOO_LARGE');
  assert.throws(() => PF.normalize(base({ kind: 'gerber', name: 'g', entries: [{ name: 'f', text: 'x'.repeat(8) }] }), { limits: { fileChars: 10, totalChars: 5 } }), e => e.code === 'TOO_LARGE');
});

test('ODB++ files accept a Map (live session shape) and become a plain object', () => {
  const files = new Map([['matrix/matrix', 'UNITS=MM\n'], ['steps/pcb/stephdr', 'UNITS=MM\n']]);
  const p = PF.normalize({ format: PF.FORMAT, version: 1, tabs: [{ id: 't', primary: { source: { kind: 'odb', name: 'job', files } } }] });
  const f = p.tabs[0].primary.source.files;
  assert.equal(Object.prototype.toString.call(f), '[object Object]');
  assert.deepEqual(Object.keys(f).sort(), ['matrix/matrix', 'steps/pcb/stephdr']);
  assert.equal(f['matrix/matrix'], 'UNITS=MM\n');
});

test('PADS with an attached ODB++ copper job survives; schematic is optional', () => {
  const p = PF.normalize({ format: PF.FORMAT, version: 1, tabs: [{ id: 't', primary: {
    source: { kind: 'pads', name: 'board.asc', text: 'PADS layout\n', odb: { name: 'copper.tgz', files: { 'matrix/matrix': 'UNITS=MM\n' } } },
  } }] });
  const s = p.tabs[0].primary.source;
  assert.equal(s.kind, 'pads');
  assert.equal(s.text, 'PADS layout\n');
  assert.equal(s.odb.name, 'copper.tgz');
  assert.equal(s.odb.files['matrix/matrix'], 'UNITS=MM\n');
  assert.equal(p.tabs[0].primary.sch, null);
});

test('view, section and checks are sanitised: clamped numbers, allowed keys, valid colours only', () => {
  const p = PF.normalize({ format: PF.FORMAT, version: 1, tabs: [{ id: 't', view: {
    active: 'other', side: 'left', s: 1e12, rot: -1e9, center: [1e12, -1e12], opacity: 7,
    odbMode: 'evil', mirrorBottom: 0, dimFar: 'yes', mode3d: 1, panelOn: null,
    visible: { primary: { a: 1, b: 0 }, bogus: { x: true } },
    layers: {
      primary: { l1: { vis: 1, color: '#AABBCC', oc: { trace: '#112233', bad: 'red' }, junk: 1 }, l2: 'nope' },
      comparison: { l3: { vis: 0, color: 'nothex', oc: [] } },
      extra: { l4: { vis: true } },
    },
    injected: 'drop me',
  }, section: { x0: 5, y0: 0, x1: 1, y1: 2 }, checks: { findings: [
    { level: 'bogus', text: '  keep   me \u0001 now  ' },
    { level: 'warning', text: '' },
    { text: 'no level' },
    'not an object',
    { level: 'error', text: 'x', bb: [1, 2, 3] },
  ] } }] });
  const t = p.tabs[0];
  assert.equal(t.view.active, 'primary');
  assert.equal(t.view.side, 'top');
  assert.equal(t.view.s, 1e7);
  assert.equal(t.view.rot, -3600);
  assert.deepEqual(t.view.center, [1e7, -1e7]);
  assert.equal(t.view.opacity, 1);
  assert.equal(t.view.odbMode, 'odb');
  assert.equal(t.view.mirrorBottom, false);
  assert.equal(t.view.dimFar, true);
  assert.equal(t.view.mode3d, true);
  assert.equal(t.view.panelOn, false);
  assert.deepEqual(t.view.visible, { primary: { a: true, b: false } });
  assert.deepEqual(t.view.layers.primary.l1, { vis: true, color: '#aabbcc', oc: { trace: '#112233', bad: null } });
  assert.deepEqual(t.view.layers.primary.l2, undefined);
  assert.deepEqual(t.view.layers.comparison.l3, { vis: false });
  assert.equal(t.view.layers.extra, undefined);
  assert.equal('injected' in t.view, false);
  assert.equal(t.section, null);
  assert.deepEqual(t.checks.findings, [
    { level: 'info', text: 'keep me now' },
    { level: 'info', text: 'no level' },
    { level: 'error', text: 'x' },
  ]);
  // Valid section kept, invalid kinds ignored.
  const p2 = PF.normalize({ format: PF.FORMAT, version: 1, tabs: [{ id: 't', section: { x0: 0, y0: 0, x1: 10.5, y1: 4.25 } }] });
  assert.deepEqual(p2.tabs[0].section, { x0: 0, y0: 0, x1: 10.5, y1: 4.25 });
  // The 3D preview checkbox state travels with a section only when it is off.
  const p3 = PF.normalize({ format: PF.FORMAT, version: 1, tabs: [{ id: 't', section: { x0: 0, y0: 0, x1: 10.5, y1: 4.25, preview: false } }] });
  assert.deepEqual(p3.tabs[0].section, { x0: 0, y0: 0, x1: 10.5, y1: 4.25, preview: false });
  assert.deepEqual(PF.normalize({ format: PF.FORMAT, version: 1, tabs: [{ id: 't', section: { x0: 0, y0: 0, x1: 10.5, y1: 4.25, preview: 'no' } }] }).tabs[0].section, { x0: 0, y0: 0, x1: 10.5, y1: 4.25 });
  assert.deepEqual(PF.normalize({ format: PF.FORMAT, version: 1, tabs: [{ id: 't', section: { x0: 0, y0: 0, x1: 10.5, y1: 4.25, preview: true } }] }).tabs[0].section, { x0: 0, y0: 0, x1: 10.5, y1: 4.25 });
  assert.equal(PF.normalize({ format: PF.FORMAT, version: 1, tabs: [{ id: 't', view: 'nope', checks: 5 }] }).tabs[0].view, null);
});

test('panel settings are validated, normalised, members kept and unknown keys dropped', () => {
  const p = PF.normalize({ format: PF.FORMAT, version: 1, tabs: [{ id: 't', panel: {
    key: 'k', settings: {
      rows: 999, cols: 2, method: 'nope', members: [
        { id: 'm1', design: 'primary', copies: 4, rot: 90 },
        { id: 'm2', design: 'd1', copies: 2, rot: 0, mir: true, at: { x: 5, y: 5 } },
        { id: 'bad' },
      ],
      crafted: { deep: [1, 2, 3] },
    },
  } }] });
  const s = p.tabs[0].panel.settings;
  assert.equal(p.tabs[0].panel.key, 'k');
  assert.equal(s.rows, 100); // Panel.GRID_MAX clamp
  assert.equal(s.cols, 2);
  assert.equal(s.method, 'vcut');
  assert.equal(s.members.length, 2);
  assert.deepEqual(s.members.map(m => [m.id, m.design, m.copies, m.rot]), [
    ['m1', 'primary', 4, 90], ['m2', 'd1', 2, 0],
  ]);
  assert.deepEqual(s.members[1].at, { x: 5, y: 5 });
  assert.equal(s.members[1].mir, true, 'mirror survives a project round trip');
  assert.equal(s.members[0].mir, false);
  assert.equal('crafted' in s, false);
  // A panel given directly as settings also works.
  const direct = PF.normalize({ format: PF.FORMAT, version: 1, tabs: [{ id: 't', panel: { rows: 2 } }] });
  assert.equal(direct.tabs[0].panel.settings.rows, 2);
  assert.throws(() => PF.normalize({ format: PF.FORMAT, version: 1, tabs: [{ id: 't', panel: 'nope' }] }), e => e.code === 'INVALID_PANEL');
});

test('tab ids and panel design ids are sanitised, duplicates rejected', () => {
  const p = PF.normalize({ format: PF.FORMAT, version: 1, tabs: [
    { id: '<script>', title: 'A', panelDesigns: [{ id: 'd1', source: { kind: 'gerber', name: 'a', entries: [{ name: 'a', text: '' }] } }, { id: 'd1', source: { kind: 'gerber', name: 'b', entries: [{ name: 'b', text: '' }] } }] },
    { title: 'B' },
  ] });
  assert.match(p.tabs[0].id, /^tab\d+$/);
  assert.notEqual(p.tabs[0].id, p.tabs[1].id);
  assert.deepEqual(p.tabs[0].panelDesigns.map(d => d.id), ['d1', 'd2']);
  assert.throws(() => PF.normalize({ format: PF.FORMAT, version: 1, tabs: [{ id: 'dup' }, { id: 'dup' }] }), e => e.code === 'DUPLICATE_TAB');
  const many = Array.from({ length: 13 }, (_, i) => ({ id: 'd' + i, source: { kind: 'gerber', name: 'g' + i, entries: [{ name: 'f', text: '' }] } }));
  assert.throws(() => PF.normalize({ format: PF.FORMAT, version: 1, tabs: [{ id: 't', panelDesigns: many }] }), e => e.code === 'TOO_MANY_DESIGNS');
});

test('session payload helpers map tabs in both directions', () => {
  const payload = {
    id: 'tab9-abc123', title: 'Board',
    primary: { source: { kind: 'gerber', name: 'b', entries: [{ name: 'b.gbr', text: 'M02*' }] }, sch: { name: 'b.sch', text: 'S' } },
    comparison: null,
    panelDesigns: [{ id: 'd1', title: 'Extra', kind: 'gerber', files: { layout: 'x.gbr' }, source: { kind: 'gerber', name: 'x', entries: [{ name: 'x.gbr', text: 'M02*' }] } }],
    key: 'tab:9',
  };
  const tab = PF.tabFromPayload(payload, { view: { s: 3 }, section: { x0: 0, y0: 0, x1: 1, y1: 1 }, panel: { settings: { rows: 2 } }, checks: { findings: [{ level: 'info', text: 'ok' }] } });
  const proj = PF.normalize({ format: PF.FORMAT, version: 1, activeTab: tab.id, tabs: [tab] });
  const back = PF.payloadFromTab(proj.tabs[0]);
  assert.equal(back.id, 'tab9-abc123');
  assert.equal(back.primary.source.kind, 'gerber');
  assert.equal(back.primary.sch.name, 'b.sch');
  assert.equal(back.panelDesigns[0].id, 'd1');
  assert.equal(back.panelDesigns[0].files.layout, 'x.gbr');
  assert.equal(back.view.s, 3);
  assert.deepEqual(back.section, { x0: 0, y0: 0, x1: 1, y1: 1 });
  assert.equal(back.panel.settings.rows, 2);
  assert.equal(back.checks.findings[0].text, 'ok');
  assert.equal('key' in back, false);
  assert.throws(() => PF.tabFromPayload(null), e => e.code === 'INVALID_TAB');
});
