'use strict';
// tests for the pure .camview project UI helpers (www/project-ui.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const PF = require('../www/project-file.js');
const UI = require('../www/project-ui.js');

function sessionTab(id, title) {
  return {
    id, title,
    primary: {
      sch: null,
      source: { kind: 'gerber', name: 'board', entries: [
        { name: 'b-F.Cu.gbr', text: 'G04 cu *\nX0Y0D02*\n' },
        { name: 'b-Edge_Cuts.gbr', text: 'G04 edge *\nM02*\n' },
      ] },
    },
    comparison: null,
    panelDesigns: [],
  };
}

test('buildProject: tabs, active tab, globals and extras round-trip through parse', () => {
  const view = {
    active: 'primary', s: 3.5, rot: 0, center: [1, 2], side: 'top',
    mirrorBottom: true, opacity: 0.55, odbMode: 'odb', dimFar: false,
    visible: { primary: { 'f.cu': true } }, layers: {}, mode3d: false, panelOn: true,
  };
  const settings = require('../www/panel.js').normalize({
    profile: 'jlcpcb', method: 'milling', rows: 2, cols: 3,
    members: [{ id: 'm1', design: 'primary', copies: 4, rot: 0 }],
  });
  const project = UI.buildProject({
    tabs: [
      { payload: sessionTab('tab-a', 'Main board'), view, section: { x0: 1, y0: 2, x1: 40, y1: 30 },
        panel: { settings }, checks: { findings: [{ level: 'error', text: 'Missing outline' }] } },
      { payload: sessionTab('tab-b', 'Second board') },
    ],
    activeId: 'tab-b',
    globals: { typeVis: { refdes: true }, bg: '#0b0b0f', selColor: '#ffee00' },
    savedAt: '2026-12-18T14:00:00.000Z',
  });
  assert.equal(project.format, PF.FORMAT);
  assert.equal(project.version, PF.VERSION);
  assert.equal(project.activeTab, 'tab-b');
  assert.equal(project.tabs.length, 2);
  assert.deepEqual(project.tabs[0].section, { x0: 1, y0: 2, x1: 40, y1: 30 });
  assert.equal(project.tabs[0].panel.settings.rows, 2);
  assert.equal(project.tabs[0].checks.findings[0].text, 'Missing outline');
  assert.deepEqual(project.tabs[0].view.visible, { primary: { 'f.cu': true } });
  assert.equal(project.globals.bg, '#0b0b0f');
  const reread = PF.parse(PF.serialize(project));
  assert.deepEqual(reread, project);
});

test('buildProject: activeTab falls back to the first tab and savedAt is valid', () => {
  const project = UI.buildProject({ tabs: [{ payload: sessionTab('only', 'Solo') }], activeId: 'missing', savedAt: '2026-12-18T14:00:00.000Z' });
  assert.equal(project.activeTab, 'only');
  const built = UI.buildProject({ tabs: [{ payload: sessionTab('only', 'Solo') }] });
  assert.match(built.savedAt, /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/);
});

test('checksFromFindings maps warn to warning, keeps order and drops empty text', () => {
  const checks = UI.checksFromFindings([
    { level: 'warn', text: 'Member d1 is too close to the rail' },
    { level: 'error', text: 'No outline' },
    { level: 'info', text: '   ' },
    null,
    { level: 'weird', text: 'Other note' },
  ]);
  assert.deepEqual(checks.findings, [
    { level: 'warning', text: 'Member d1 is too close to the rail' },
    { level: 'error', text: 'No outline' },
    { level: 'info', text: 'Other note' },
  ]);
  assert.deepEqual(UI.checksFromFindings(null).findings, []);
});

test('findingsFromChecks maps warning back to warn and drops bad rows', () => {
  assert.deepEqual(UI.findingsFromChecks({ findings: [
    { level: 'warning', text: 'Member too close' },
    { level: 'error', text: 'No outline' },
    { level: 'info', text: '' },
    { level: 'info', text: 'Note' },
    null,
  ] }), [
    { level: 'warn', text: 'Member too close' },
    { level: 'error', text: 'No outline' },
    { level: 'info', text: 'Note' },
  ]);
  assert.deepEqual(UI.findingsFromChecks(null), []);
  assert.deepEqual(UI.findingsFromChecks({ findings: 'nope' }), []);
});

test('findingsMatch compares levels and text regardless of order', () => {
  const a = [{ level: 'warn', text: 'B' }, { level: 'error', text: 'A' }];
  assert.equal(UI.findingsMatch(a, [{ level: 'error', text: 'A' }, { level: 'warn', text: 'B' }]), true);
  assert.equal(UI.findingsMatch(a, [{ level: 'error', text: 'A' }]), false);
  assert.equal(UI.findingsMatch(a, [{ level: 'error', text: 'B' }, { level: 'warn', text: 'A' }]), false);
  assert.equal(UI.findingsMatch([], []), true);
});

test('restoringPayload uses a full saved payload or loads it by key', async () => {
  const full = sessionTab('r1', 'Restoring');
  assert.equal(await UI.restoringPayload(full, () => { throw new Error('must not read'); }), full);
  assert.equal(await UI.restoringPayload({ key: 'idx-1' }, async key => key === 'idx-1' ? full : null), full);
  assert.equal(await UI.restoringPayload({ key: 'idx-1' }, async () => null), null);
  assert.equal(await UI.restoringPayload(null), null);
  assert.equal(await UI.restoringPayload({ key: 'idx-1' }, async () => ({ nope: true })), null);
});

test('fileName: safe .camview name from the active tab title', () => {
  const project = { activeTab: 'b', tabs: [
    { id: 'a', title: 'Other' },
    { id: 'b', title: 'Board Main (rev 2).gbr' },
  ] };
  assert.equal(UI.fileName(project), 'Board_Main_rev_2.camview');
  assert.equal(UI.fileName({ tabs: [{ id: 'a', title: '  ' }] }), 'project.camview');
  assert.equal(UI.fileName(null), 'project.camview');
});

test('errorMessage: every validation code has a plain-language sentence', () => {
  for (const code of ['BAD_FORMAT', 'BAD_JSON', 'UNSUPPORTED_VERSION', 'PROTO_KEY', 'TOO_LARGE', 'FILE_TOO_LARGE',
    'TOO_DEEP', 'TOO_MANY_TABS', 'TOO_MANY_FILES', 'TOO_MANY_DESIGNS', 'DUPLICATE_TAB', 'EMPTY_PROJECT',
    'INVALID_TAB', 'INVALID_DESIGN', 'INVALID_SOURCE', 'INVALID_PANEL', 'UNKNOWN_KIND']) {
    assert.ok(UI.ERROR_TEXT[code], 'missing text for ' + code);
  }
  const e = new PF.ProjectFileError('UNSUPPORTED_VERSION', 'Project version 9 is newer than this CAMView supports (1)');
  const msg = UI.errorMessage(e, 'future.camview');
  assert.match(msg, /Could not open "future\.camview"\./);
  assert.match(msg, /newer version of CAMView/);
  assert.match(msg, /Detail: Project version 9/);
  const s = new PF.ProjectFileError('INVALID_SOURCE', 'ODB++ source has no files', 'tabs[0].primary');
  assert.match(UI.errorMessage(s, 'bad.camview'), /tabs\[0\]\.primary/);
  assert.equal(UI.errorMessage(new Error('Disk hiccup'), null, 'save'), 'Could not save the project.\nDisk hiccup');
});

test('errorMessage: a real parse of bad files gives an actionable message', () => {
  assert.match(UI.errorMessage(safeParse('{nope'), 'x.camview'), /not valid JSON/);
  assert.match(UI.errorMessage(safeParse('{"format":"other"}'), 'x.camview'), /not a CAMView project file/);
});
function safeParse(text) {
  try { return PF.parse(text); } catch (e) { return e; }
}

test('File ribbon exposes Save/Open project and the project scripts load in order', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const read = f => fs.readFileSync(path.join(__dirname, '..', 'www', f), 'utf8');
  const html = read('index.html');
  assert.match(html, /id="rbSaveProject"[^>]*data-help="saveProject"/);
  assert.match(html, /id="rbOpenProject"[^>]*data-help="openProject"/);
  assert.match(html, /id="projectFile"[^>]*accept="\.camview/);
  const pf = html.indexOf('<script src="project-file.js'), ui = html.indexOf('<script src="project-ui.js'),
    ap = html.indexOf('<script src="app-project.js'), restore = html.indexOf('<script src="session-restore.js');
  assert.ok(pf > 0 && ui > pf && restore > ui && ap > restore, 'project scripts load in order after the session restore module');
  const help = read('app-help.js');
  assert.match(help, /saveProject: \{ t: 'Save project'/);
  assert.match(help, /openProject: \{ t: 'Open project'/);
  const project = read('app-project.js');
  assert.match(project, /async function openProjectTabs/);
  assert.match(project, /ProjectFile\.parse\(/);
  assert.match(project, /startRecordRestore/);
  assert.match(project, /restoreRecordLive/);
  assert.match(project, /ProjectUI\.buildProject/);
  assert.match(project, /ProjectUI\.restoringPayload\(/);
  assert.match(project, /rec\.checks = pt\.checks/);
  const panel = read('app-panel.js');
  assert.match(panel, /function setPanelSavedChecks\(/);
  assert.match(panel, /panelSavedChecks/);
  const htmlMod = read('app-panel-dialog-html.js');
  assert.match(htmlMod, /panelChecksHtml\(P\.findings, panelSavedChecks\)/);
  assert.match(read('app.js'), /setPanelSavedChecks\(tab\.checks, tab\.checksSavedAt/);
});
