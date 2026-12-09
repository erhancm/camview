/* CAMView — the open-document (tab) model.
 *
 * A TabSet keeps the open records in order and remembers which one is active.
 * The records are plain objects the caller owns: the set stores them by
 * reference, fills in a unique id when one is missing, and never wraps or
 * copies them. The active tab is always one of the open records whenever the
 * set is non-empty. shortTitle() makes the short label a tab shows out of a
 * file name or path.
 *
 * Pure model and string helpers: no DOM, no localStorage, no timers. Loaded as
 * a classic script (global TabsCore) and via require() in the Node tests.
 */
'use strict';

const TabsCore = (function () {

  // ------------------------------------------------------------------ ids

  // The counter keeps ids unique for the life of the page; the random tail
  // keeps ids from two tab sets (or a reloaded page) apart in logs and tests.
  let seq = 0;
  function newId() {
    seq += 1;
    return 'tab' + seq + '-' + Math.random().toString(36).slice(2, 8).padEnd(6, '0');
  }

  // --------------------------------------------------------------- TabSet

  class TabSet {
    // `items` are the records to start with; their ids are kept and any record
    // without one gets a fresh id. `activeId` names the tab to show — a missing
    // or unknown id falls back to the first record (and stays null when empty).
    constructor(items = [], activeId = null) {
      this._items = [];
      this._activeId = null;
      for (const item of items) this.add(item, { activate: false });
      if (this._items.length && !this.activate(activeId)) this._activeId = this._items[0].id;
    }

    // The open records, in tab order (the live array; records are not copied).
    get items() { return this._items; }
    get length() { return this._items.length; }
    // Id of the active tab, or null when the set is empty.
    get activeId() { return this._activeId; }
    // The active record, or null when the set is empty.
    get active() { return this.get(this._activeId); }

    // Appends a record and returns it. A missing id is filled in with newId();
    // a duplicate id is replaced with a fresh one, so ids stay unique. The
    // record is activated unless { activate: false } is passed.
    add(item = {}, options = {}) {
      if (item === null) item = {};
      let id = item.id;
      const unique = id != null && id !== '' && this.indexOf(id) === -1;
      if (!unique) {
        id = newId();
        while (this.indexOf(id) !== -1) id = newId();
      }
      item.id = id;
      this._items.push(item);
      const activate = options.activate === undefined ? true : options.activate;
      if (activate) this._activeId = id;
      return item;
    }

    // Removes the record with this id and returns it, or null when there is no
    // such tab. When the active tab is removed the next one takes over, else
    // the previous one; draining the set leaves no active tab.
    remove(id) {
      const i = this.indexOf(id);
      if (i === -1) return null;
      const removed = this._items.splice(i, 1)[0];
      if (id === this._activeId) {
        const next = this._items[i] || this._items[i - 1] || null;
        this._activeId = next ? next.id : null;
      }
      return removed;
    }

    // Makes the tab with this id the active one; false (and no change) when
    // there is no such tab. Activating the already active tab is a true no-op.
    activate(id) {
      const i = this.indexOf(id);
      if (i === -1) return false;
      this._activeId = this._items[i].id;
      return true;
    }

    // The record with this id, or null.
    get(id) {
      const i = this.indexOf(id);
      return i === -1 ? null : this._items[i];
    }

    // Position of the tab with this id in items, or -1.
    indexOf(id) {
      if (id == null) return -1;
      for (let i = 0; i < this._items.length; i += 1) {
        if (this._items[i].id === id) return i;
      }
      return -1;
    }

    // Moves `delta` tabs (±1 for the arrow keys) from the active one, wrapping
    // around, activates the tab it lands on and returns it; null when empty.
    cycle(delta = 1) {
      const n = this._items.length;
      if (!n) return null;
      let step = Number(delta);
      if (!Number.isFinite(step)) step = step < 0 ? -1 : 1;
      step = Math.trunc(step);
      const cur = this.indexOf(this._activeId);
      const next = (((cur === -1 ? 0 : cur) + step) % n + n) % n;
      this._activeId = this._items[next].id;
      return this._items[next];
    }
  }

  // ------------------------------------------------------------ tab titles

  // Compressed and archive extensions a tab title drops, matched on the end of
  // the file name (case-insensitive) and chained: a.zip -> a, a.tar.gz -> a.
  const ARCHIVE_EXT = /(?:\.tar\.gz|\.zip|\.tgz|\.7z|\.rar|\.tar|\.gz|\.xz|\.bz2|\.cab)$/i;

  // The short label for a tab: the basename of a / or \ path, whitespace
  // trimmed and collapsed, archive extensions stripped, cut to `max` chars with
  // an ellipsis when longer. '' when nothing is left to show.
  function shortTitle(label, max = 28) {
    max = Math.trunc(Number(max));
    if (!(max > 0)) return '';
    let name = String(label == null ? '' : label);
    const cut = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\'));
    if (cut !== -1) name = name.slice(cut + 1);
    let prev;
    do {
      prev = name;
      name = name.replace(ARCHIVE_EXT, '').replace(/\s+/g, ' ').trim();
    } while (name !== prev);
    if (!name) return '';
    if (name.length > max) name = name.slice(0, max - 1) + '…';
    return name;
  }

  return { newId, TabSet, shortTitle };
})();

// Classic script: the top-level const is the global binding for later scripts;
// mirror it onto window as the other www modules do. Node tests require() it.
if (typeof module === 'object' && module.exports) module.exports = TabsCore;
if (typeof window !== 'undefined') window.TabsCore = TabsCore;
