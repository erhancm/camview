'use strict';
// Import chooser: the welcome screen and the Import design dialog.
// Demo projects live under demos/ and are fetched on demand; the board never
// leaves the browser. Opening one is an ordinary Gerber import, so tabs,
// comparisons and the saved session all treat it like any other design.

let demoProjects = null;
let demoBusy = false;

async function getDemoProjects() {
  if (demoProjects) return demoProjects;
  const r = await fetch('demos/demos.json', { cache: 'no-cache' });
  if (!r.ok) throw new Error('the demo list could not be loaded (HTTP ' + r.status + ')');
  const j = await r.json();
  demoProjects = Array.isArray(j.projects) ? j.projects : [];
  return demoProjects;
}

function demoCard(p, compact) {
  const card = document.createElement('article');
  card.className = 'demoCard' + (compact ? ' compact' : '');
  const text = document.createElement('div');
  text.className = 'demoText';
  const name = document.createElement('span');
  name.className = 'demoName';
  name.textContent = p.name;
  const meta = document.createElement('span');
  meta.className = 'demoMeta';
  meta.textContent = p.meta || '';
  const lic = document.createElement('span');
  lic.className = 'demoLic';
  lic.textContent = p.license || '';
  if (p.source) {
    lic.append(' · ');
    const a = document.createElement('a');
    a.href = p.source;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = 'source';
    lic.append(a);
  }
  text.append(name);
  if (p.specs) {
    const spec = document.createElement('span');
    spec.className = 'demoSpec';
    spec.textContent = p.specs;
    text.append(spec);
  }
  text.append(meta, lic);
  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'demoOpen';
  open.textContent = 'Open';
  open.title = 'Open ' + p.name + ' as a new design';
  open.onclick = () => openDemoProject(p, open);
  card.append(text, open);
  return card;
}

async function fillDemoList(host, compact, section) {
  if (!host) return;
  try {
    const all = await getDemoProjects();
    const projects = section ? all.filter(p => p.section === section) : all.filter(p => !p.section);
    if (!projects.length) { host.replaceChildren(); return; }
    host.replaceChildren(...projects.map(p => demoCard(p, compact)));
  } catch (e) {
    console.warn(e);
    const note = document.createElement('p');
    note.className = 'impNote';
    note.textContent = 'The demo projects could not be loaded. You can still open your own files.';
    host.replaceChildren(note);
  }
}

async function openDemoProject(p, btn) {
  if (demoBusy) return;
  demoBusy = true;
  const old = btn && btn.textContent;
  if (btn) { btn.disabled = true; btn.textContent = 'Opening…'; }
  try {
    const files = [];
    for (const name of p.files) {
      const url = 'demos/' + p.id + '/' + name.split('/').map(encodeURIComponent).join('/');
      const r = await fetch(url);
      if (!r.ok) throw new Error(name + ': HTTP ' + r.status);
      const blob = await r.blob();
      files.push(typeof File === 'function' ? new File([blob], name) : { name, text: () => blob.text() });
    }
    closeImportDialog();
    await openFiles(files, 'primary', { replace: true, ask: true, label: p.name });
  } catch (e) {
    console.error(e);
    alert('Could not open the demo project ' + p.name + ':\n' + e.message);
  } finally {
    demoBusy = false;
    if (btn) { btn.disabled = false; btn.textContent = old || 'Open'; }
  }
}

function openImportDialog() {
  const dlg = $('importDialog');
  fillDemoList($('impDemos'), false);
  fillDemoList($('impFilters'), false, 'filters');
  fillDemoList($('impAntennas'), false, 'antennas');
  if (!dlg.open) dlg.showModal();
  const first = $('impFiles');
  if (first) first.focus();
}

function closeImportDialog() {
  const dlg = $('importDialog');
  if (dlg && dlg.open) dlg.close();
}

$('welcomeImport').onclick = openImportDialog;
$('impClose').onclick = closeImportDialog;
$('impFiles').onclick = () => { closeImportDialog(); $('file').click(); };
$('impFolder').onclick = () => { closeImportDialog(); $('folderFile').click(); };
fillDemoList($('welcomeDemoList'), true).then(() => {
  const host = $('welcomeDemos');
  if (host) host.hidden = !host.querySelector('.demoCard');
});
Promise.all([
  fillDemoList($('welcomeFilterList'), true, 'filters'),
  fillDemoList($('welcomeAntennaList'), true, 'antennas'),
]).then(() => {
  const host = $('welcomeRfDemos');
  if (host) host.hidden = !host.querySelector('.demoCard');
});
