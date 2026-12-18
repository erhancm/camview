'use strict';
// Session storage notice: when the browser refuses to keep the open designs
// (storage full or unavailable) a banner says so, instead of failing silently
// and losing them on the next reload. The same banner covers per-tab view
// settings and the small user preferences (ribbon, 3D, rotation locks, panel,
// simulation, export), with the most serious failure shown first.
function sessionStorageReason(err) {
  const name = (err && err.name) || '';
  if (name === 'QuotaExceededError' || /quota/i.test((err && err.message) || '')) return 'storage is full';
  return 'storage is unavailable';
}
const STORAGE_NOTICE_ORDER = ['session', 'view', 'settings', 'read', 'prefread'];
const storageNoticeErrors = {};
const failedPrefKeys = new Map();
const failedReadPrefKeys = new Map();
const SESSION_NOTICE_TEXT = {
  read: {
    text: why => `Saved designs could not be read from this browser (${why}).`,
    title: 'They stay in this browser unless the browser cleared its storage.',
  },
  view: {
    text: why => `View settings not saved in this browser: ${why}. A reload will restore the designs but not zoom, layer visibility or colours.`,
    title: 'Zoom, pan, layer visibility and colours could not be kept in this browser, so reloading the page will reset the view.',
  },
  settings: {
    text: why => `Settings not saved in this browser: ${why}. Your choices apply now but will reset on reload.`,
    title: 'Ribbon, 3D, rotation, panel, simulation and export preferences could not be kept in this browser.',
  },
  session: {
    text: why => `Designs not saved in this browser: ${why}. A reload will not restore them — export the board to keep a copy.`,
    title: 'The open designs could not be kept in this browser, so reloading or closing the tab would lose them. Export the board to keep a copy.',
  },
  prefread: {
    text: why => `Saved settings could not be read from this browser (${why}). Defaults are in use until you save them again.`,
    title: 'Ribbon, 3D, rotation, panel, simulation, export and view preferences could not be loaded and fall back to defaults.',
  },
};
function prefReadReason(err) {
  if (err && (err.name === 'SyntaxError' || err instanceof SyntaxError)) return 'the saved value is damaged';
  return sessionStorageReason(err);
}
function renderSessionStorageNotice() {
  if (typeof document === 'undefined' || !document.getElementById) return;
  const box = document.getElementById('sessionNotice'), text = document.getElementById('sessionNoticeText');
  if (!box || !text) return;
  const kind = STORAGE_NOTICE_ORDER.find(k => storageNoticeErrors[k]);
  if (!kind) {
    box.hidden = true; text.textContent = '';
    if (text.removeAttribute) text.removeAttribute('title');
    return;
  }
  const err = kind === 'settings' ? failedPrefKeys.values().next().value
    : kind === 'prefread' ? failedReadPrefKeys.values().next().value : storageNoticeErrors[kind];
  const msg = SESSION_NOTICE_TEXT[kind];
  text.textContent = msg.text(kind === 'prefread' ? prefReadReason(err) : sessionStorageReason(err));
  text.title = msg.title;
  box.hidden = false;
}
function setSessionStorageNotice(kind, err) {
  if (!kind) {
    for (const k of Object.keys(storageNoticeErrors)) delete storageNoticeErrors[k];
    failedPrefKeys.clear();
    renderSessionStorageNotice();
    return;
  }
  storageNoticeErrors[kind] = err || {};
  renderSessionStorageNotice();
}
function clearSessionStorageNotice(kind) {
  if (kind) delete storageNoticeErrors[kind];
  else for (const k of Object.keys(storageNoticeErrors)) delete storageNoticeErrors[k];
  if (!kind || kind === 'prefread') failedReadPrefKeys.clear();
  renderSessionStorageNotice();
}
// A saved preference that exists but cannot be read (damaged JSON or blocked
// storage) silently falls back to defaults; record it once per key so the
// banner says the user's saved choices did not load.
function notePrefReadFailure(key, err) {
  if (failedReadPrefKeys.has(key)) return;
  failedReadPrefKeys.set(key, err || {});
  storageNoticeErrors.prefread = err || {};
  console.warn('Could not read the saved setting in this browser:', key, err);
  renderSessionStorageNotice();
}
function clearPrefReadFailure(key) {
  if (!failedReadPrefKeys.delete(key)) return;
  if (!failedReadPrefKeys.size) delete storageNoticeErrors.prefread;
  renderSessionStorageNotice();
}
// Read one saved preference value. A missing key returns the fallback quietly;
// a read or parse error is reported in the banner and also returns the fallback.
function loadPrefSetting(key, fallback, interpret) {
  let raw;
  try { raw = localStorage.getItem(key); }
  catch (e) { notePrefReadFailure(key, e); return fallback; }
  if (raw === null || raw === undefined || raw === '') return fallback;
  try { return interpret ? interpret(raw) : JSON.parse(raw); }
  catch (e) { notePrefReadFailure(key, e); return fallback; }
}
// Save one small preference (JSON or plain string). A refused write gets the
// dismissible notice instead of vanishing; a later good write of the same key
// takes its warning away, while other keys that still fail keep theirs.
function savePrefSetting(key, rawValue) {
  try {
    localStorage.setItem(key, rawValue);
    if (failedReadPrefKeys.delete(key) && !failedReadPrefKeys.size) delete storageNoticeErrors.prefread;
    if (failedPrefKeys.delete(key)) {
      if (!failedPrefKeys.size) delete storageNoticeErrors.settings;
    }
    renderSessionStorageNotice();
    return true;
  } catch (e) {
    if (!failedPrefKeys.has(key)) failedPrefKeys.set(key, e);
    storageNoticeErrors.settings = failedPrefKeys.get(key);
    renderSessionStorageNotice();
    console.warn('Could not save the setting in this browser:', key, e);
    return false;
  }
}
function dismissSessionStorageNotice() {
  for (const k of Object.keys(storageNoticeErrors)) delete storageNoticeErrors[k];
  failedPrefKeys.clear();
  failedReadPrefKeys.clear();
  renderSessionStorageNotice();
}
if (typeof document !== 'undefined' && document.getElementById) {
  const x = document.getElementById('sessionNoticeX');
  if (x && x.addEventListener) x.addEventListener('click', dismissSessionStorageNotice);
}
