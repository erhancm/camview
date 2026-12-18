'use strict';
// Session storage notice: when the browser refuses to keep the open designs
// (storage full or unavailable) a banner says so, instead of failing silently
// and losing them on the next reload.
function sessionStorageReason(err) {
  const name = (err && err.name) || '';
  if (name === 'QuotaExceededError' || /quota/i.test((err && err.message) || '')) return 'storage is full';
  return 'storage is unavailable';
}
function setSessionStorageNotice(kind, err) {
  if (typeof document === 'undefined' || !document.getElementById) return;
  const box = document.getElementById('sessionNotice'), text = document.getElementById('sessionNoticeText');
  if (!box || !text) return;
  if (!kind) {
    box.hidden = true; text.textContent = '';
    if (text.removeAttribute) text.removeAttribute('title');
    return;
  }
  const why = sessionStorageReason(err);
  if (kind === 'read') {
    text.textContent = `Saved designs could not be read from this browser (${why}).`;
    text.title = 'They stay in this browser unless the browser cleared its storage.';
  } else if (kind === 'view') {
    text.textContent = `View settings not saved in this browser: ${why}. A reload will restore the designs but not zoom, layer visibility or colours.`;
    text.title = 'Zoom, pan, layer visibility and colours could not be kept in this browser, so reloading the page will reset the view.';
  } else {
    text.textContent = `Designs not saved in this browser: ${why}. A reload will not restore them — export the board to keep a copy.`;
    text.title = 'The open designs could not be kept in this browser, so reloading or closing the tab would lose them. Export the board to keep a copy.';
  }
  box.hidden = false;
}
if (typeof document !== 'undefined' && document.getElementById) {
  const x = document.getElementById('sessionNoticeX');
  if (x && x.addEventListener) x.addEventListener('click', () => {
    const box = document.getElementById('sessionNotice');
    if (box) box.hidden = true;
  });
}
