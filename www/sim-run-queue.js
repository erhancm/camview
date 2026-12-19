/* CAMView — sim-run-queue: collapse overlapping 2D analysis requests.
 *
 * The RF studio runs one 2D solve at a time. Input changes arrive faster than
 * a solve on a dense board, so a request made while a solve (or a stored-run
 * re-run) is active is remembered as pending instead of being dropped: when
 * the active work ends the caller starts one fresh solve with the latest
 * inputs. Pure state machine, no DOM.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SimRunQueue = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function create() {
    let active = false, pending = false;
    return {
      get active() { return active; },
      get pending() { return pending; },
      // Start now when idle and not blocked by other work (e.g. a re-run);
      // otherwise remember that a fresh solve is wanted. Returns true when the
      // caller owns the active slot and must call end() when it finishes.
      start(blocked) {
        if (active || blocked) { pending = true; return false; }
        active = true;
        return true;
      },
      // Release the active slot and report whether a solve is waiting.
      end() {
        active = false;
        const again = pending;
        pending = false;
        return again;
      },
      // Forget a waiting request (studio closed/cancelled); returns whether one existed.
      clear() {
        const had = pending;
        pending = false;
        return had;
      },
    };
  }

  return { create };
});
