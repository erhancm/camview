'use strict';
// Project file UI: File ▸ Save project… writes every open tab to one .camview
// file; File ▸ Open project… validates it and replaces the open tabs through
// the same background-restore path a page reload uses.
function downloadProjectText(text, name, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

// A tab still restoring in the background has its payload only in IndexedDB:
// read that record rather than forcing the rest of its parse to finish.
async function projectTabPayload(t) {
  if (t.restoreState === 'pending' || t.restoreState === 'loading') {
    let full = null;
    try {
      full = await ProjectUI.restoringPayload(t._saved, key => sessionTx('readonly', st => st.get(key)));
    } catch (e) { console.warn('Could not read a tab that is still loading:', e); }
    if (full) return full;
    throw new Error(`"${t.title || 'A tab'}" is still loading. Wait a moment and save the project again.`);
  }
  return sessionTabPayload(t);
}

async function collectLiveProject() {
  if (!tabsReady || !tabSet.items.length) throw new Error('There are no open design tabs to save.');
  if (tabSet.active) captureTab(tabSet.active);
  const tabs = [];
  for (const t of tabSet.items) {
    const live = t === tabSet.active;
    tabs.push({
      payload: await projectTabPayload(t),
      view: t.viewCfg || null,
      section: t.section || null,
      panel: t.panelSettings ? { settings: t.panelSettings } : null,
      checks: live && panelP ? ProjectUI.checksFromFindings(panelP.findings) : (t.checks || null),
      rfNets: typeof rfnForTab === 'function' ? rfnForTab(t) : (t.rfNets || []),
    });
  }
  return ProjectUI.buildProject({
    tabs,
    activeId: tabSet.activeId,
    globals: { typeVis: state.typeVis, bg: state.bg, selColor: state.selColor },
    savedAt: new Date().toISOString(),
  });
}

let projectSaving = false;
async function saveProjectFile() {
  if (projectSaving) return;
  projectSaving = true;
  try {
    const project = await collectLiveProject();
    downloadProjectText(JSON.stringify(project), ProjectUI.fileName(project), ProjectFile.MIME);
  } catch (e) {
    console.error('Could not save the project:', e);
    alert(ProjectUI.errorMessage(e, null, 'save'));
  } finally {
    projectSaving = false;
  }
}

async function openProjectFile(file) {
  let project;
  try {
    if (!file) return false;
    if (file.size > ProjectFile.LIMITS.fileBytes)
      throw new ProjectFile.ProjectFileError('TOO_LARGE', `The file is ${file.size} bytes; the limit is ${ProjectFile.LIMITS.fileBytes}`);
    project = ProjectFile.parse(await file.text());
    if (!project.tabs.length) throw new ProjectFile.ProjectFileError('EMPTY_PROJECT', 'The project has no design tabs');
  } catch (e) {
    console.warn('Could not read the project file:', e);
    alert(ProjectUI.errorMessage(e, file && file.name));
    return false;
  }
  const open = tabSet.items.filter(t => t.primary && t.primary.model).length;
  if (open && !confirm(`Open "${file.name}" and replace the ${open} open design tab${open === 1 ? '' : 's'}?\n\nSave the current project first if you want to keep it.`)) return false;
  try {
    const res = await openProjectTabs(project);
    if (!res.opened) alert('None of the designs in this project could be read.');
    else if (res.failed) alert(`${res.failed} of ${res.total} design tab${res.total === 1 ? '' : 's'} in this project could not be read and were skipped.`);
    return res.opened > 0;
  } catch (e) {
    console.error('Could not open the project:', e);
    alert(ProjectUI.errorMessage(e, file.name));
    return false;
  }
}

// Replace the open tabs with a .camview project's tabs (File ▸ Open project…).
// The project's active tab is loaded first and the rest are built in the
// background, exactly like the tabs a reload restores.
async function openProjectTabs(project) {
  const list = project && Array.isArray(project.tabs) ? project.tabs : [];
  if (!list.length) throw new Error('The project has no design tabs.');
  await restoreSettled();
  if (typeof importsIdle === 'function' && !(await importsIdle())) throw new Error('A long import is still running. Try again when it has finished.');
  if (mode3d) await set3D(false);
  if (panelOn) await setPanel(false);
  failedTabPayloads.length = 0;
  // A background restore of the old session may still be finishing: take its
  // records out of the overlay count so they cannot disturb this one.
  for (const t of tabSet.items) t._bootCounted = true;
  for (const t of [...tabSet.items]) tabSet.remove(t.id);
  applySavedGlobals(project.globals || null);
  const records = list.map(pt => {
    const rec = makeRestoredRecord(ProjectFile.payloadFromTab(pt));
    rec._savedView = pt.view || null;
    rec.section = pt.section || null;
    rec.panelSettings = pt.panel && pt.panel.settings ? pt.panel.settings : null;
    rec.checks = pt.checks && Array.isArray(pt.checks.findings) ? pt.checks : null;
    rec.checksSavedAt = rec.checks ? (project.savedAt || null) : null;
    rec.rfNets = Array.isArray(pt.rfNets) ? pt.rfNets : [];
    rec._rfNetsFromProject = true;
    return tabSet.add(rec, { activate: false });
  });
  if (!records.length) throw new Error('The project has no design tabs.');
  bootStart(records.length);
  updateTabBar();
  const preferred = records.find(r => r.id === project.activeTab) || records[0];
  const order = [preferred, ...records.filter(r => r !== preferred)];
  let activeRec = null;
  try {
    for (const rec of order) {
      if (!tabSet.get(rec.id)) continue;
      if (await restoreRecordLive(rec, rec._savedView)) { activeRec = rec; break; }
    }
  } catch (e) {
    console.error('Could not restore a project tab:', e);
  }
  if (activeRec) {
    await applyTabWorkspace(activeRec);
    bootActiveReady();
  } else {
    for (const t of [...tabSet.items]) t._bootCounted = true;
    for (const t of [...tabSet.items]) tabSet.remove(t.id);
    initEmptyTab();
    bootHide();
  }
  updateFileNames(); updateTabBar();
  saveSession(); saveSessionView();
  const pending = records.filter(r => r !== activeRec && r.restoreState === 'pending' && tabSet.get(r.id));
  if (pending.length) {
    const idle = window.requestIdleCallback || (f => setTimeout(f, 80));
    idle(async () => {
      await Promise.allSettled(pending.map(startRecordRestore));
      await netsSettled();
      updateFileNames(); updateTabBar(); showRestoreFailures(); maybeBootDone();
      saveSession(); saveSessionView();
    }, { timeout: 700 });
  } else if (activeRec) {
    maybeBootDone();
  }
  return {
    total: records.length,
    opened: records.filter(r => tabSet.get(r.id)).length,
    failed: failedTabPayloads.length,
  };
}

const rbSaveProject = $('rbSaveProject'), rbOpenProject = $('rbOpenProject'), projectFile = $('projectFile');
if (rbSaveProject) rbSaveProject.onclick = () => { saveProjectFile(); };
if (rbOpenProject && projectFile) rbOpenProject.onclick = () => projectFile.click();
if (projectFile) projectFile.onchange = async e => {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if (file) await openProjectFile(file);
};
