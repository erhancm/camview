'use strict';
// The 2D RF studio solves one target at a time; input changes made during a
// solve or a stored-run re-run must coalesce into one fresh solve instead of
// being ignored (which left results from the old target/settings on screen).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const Q = require('../www/sim-run-queue.js');
const read = f => fs.readFileSync(path.join(__dirname, '..', 'www', f), 'utf8');

test('run queue runs one solve and collapses overlapping requests', () => {
  const q = Q.create();
  assert.equal(q.active, false);
  assert.equal(q.pending, false);
  assert.equal(q.start(false), true);
  assert.equal(q.active, true);
  // several requests while busy collapse into one pending flag
  assert.equal(q.start(false), false);
  assert.equal(q.start(false), false);
  assert.equal(q.pending, true);
  assert.equal(q.end(), true);
  assert.equal(q.active, false);
  assert.equal(q.pending, false);
  assert.equal(q.start(false), true);
  assert.equal(q.end(), false);
});

test('a blocked request (stored-run re-run active) waits until cleared', () => {
  const q = Q.create();
  assert.equal(q.start(true), false);
  assert.equal(q.active, false);
  assert.equal(q.pending, true);
  assert.equal(q.clear(), true);
  assert.equal(q.pending, false);
  assert.equal(q.start(false), true);
  q.start(false);
  assert.equal(q.end(), true);
  assert.equal(q.clear(), false, 'clear reports no waiting request');
});

test('studio wires the queue into 2D solves, re-runs and closing', () => {
  const html = read('index.html');
  const studio = read('app-sim-studio.js');
  const qAt = html.indexOf('<script src="sim-run-queue.js');
  const appAt = html.indexOf('<script src="app-sim-studio.js');
  assert.ok(qAt > 0 && appAt > qAt, 'queue module loads before the studio');
  assert.match(studio, /const stRunQueue = SimRunQueue\.create\(\);/);
  assert.match(studio, /if \(!stRunQueue\.start\(stRerunBusy\)\) return;/);
  assert.match(studio, /if \(stRunQueue\.pending\) return;/);
  assert.match(studio, /if \(stRunQueue\.end\(\)\) stRun2D\(\);/);
  assert.match(studio, /if \(stRunQueue\.clear\(\)\) stRun2D\(\);/);
  assert.match(studio, /stRunQueue\.clear\(\);\s*\n\s*if \(stSimPending\) stSimCancel\(\);/);
});
