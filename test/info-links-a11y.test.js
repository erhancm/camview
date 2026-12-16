'use strict';
// The properties pane printed net, part, pin and "Simulate" names as <a> tags
// with no href: they looked like links, only a mouse could use them, and no
// screen reader announced them as controls. They are real buttons now.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const WWW = path.join(__dirname, '..', 'www');
const L = require(path.join(WWW, 'info-links.js'));
const ui = fs.readFileSync(path.join(WWW, 'app-ui.js'), 'utf8');
const sim = fs.readFileSync(path.join(WWW, 'app-sim.js'), 'utf8');
const css = fs.readFileSync(path.join(WWW, 'assets', 'styles.css'), 'utf8');
const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');

test('an info link is a plain button carrying the target as data-*', () => {
  assert.equal(L.lnk('net', 'GND', 'GND'), '<button type="button" class="lnk" data-net="GND">GND</button>');
  assert.equal(L.lnk('part', 'R1', 'R1'), '<button type="button" class="lnk" data-part="R1">R1</button>');
  assert.equal(L.lnk('sim', 'net', 'Transmission-line report…'), '<button type="button" class="lnk" data-sim="net">Transmission-line report…</button>');
});

test('names and labels are escaped on the way into the markup', () => {
  assert.equal(L.lnk('net', 'A"<&>', 'A"<&>'), '<button type="button" class="lnk" data-net="A&quot;&lt;&amp;&gt;">A&quot;&lt;&amp;&gt;</button>');
  assert.equal(L.lnk('part', "U1'", "U1'"), '<button type="button" class="lnk" data-part="U1&#39;">U1&#39;</button>');
  assert.equal(L.lnk('net', null, null), '<button type="button" class="lnk" data-net=""></button>');
  // Only letters survive in the attribute name, so it cannot inject markup.
  assert.equal(L.lnk('net" onclick="x', 'n', 'n'), '<button type="button" class="lnk" data-netonclickx="n">n</button>');
});

test('the properties pane uses the button helper everywhere', () => {
  assert.match(ui, /const netLink = n => n \? InfoLinks\.lnk\('net', n, n\) : '<span style="color:#777">\(none\)<\/span>';/);
  assert.match(ui, /const partLink = r => InfoLinks\.lnk\('part', r, r\);/);
  assert.match(ui, /InfoLinks\.lnk\('sim', 'item', 'Transmission-line report…'\)/);
  assert.match(ui, /InfoLinks\.lnk\('sim', 'net', 'Transmission-line report…'\)/);
  assert.match(ui, /pins\.map\(p => InfoLinks\.lnk\('part', p\.split\('\.'\)\[0\], p\)\)\.join\(', '\)/);
  // No href-less anchors left in the pane's markup.
  assert.doesNotMatch(ui, /<a class="lnk"/);
  assert.doesNotMatch(sim, /<a class="lnk"/);
});

test('the existing click delegation still finds the buttons', () => {
  // app-ui: net / part links; app-sim: the Simulate entries.
  assert.match(ui, /const a = e\.target\.closest\('\[data-net\],\[data-part\],\[data-nets\]'\);/);
  assert.match(sim, /const a = e\.target\.closest\('\[data-sim\]'\);/);
});

test('links look the same but show a keyboard focus ring', () => {
  assert.match(css, /button\.lnk \{ background: none; border: 0; padding: 0; font: inherit; color: #4fc1ff; cursor: pointer; text-decoration: none; \}/);
  assert.match(css, /button\.lnk:hover \{ text-decoration: underline; \}/);
  assert.match(css, /button\.lnk:focus-visible \{ outline: 2px solid #f0b429; outline-offset: 1px; \}/);
  assert.doesNotMatch(css, /a\.lnk/);
});

test('the helper loads before the pane code that calls it', () => {
  const at = html.indexOf('info-links.js'), uiAt = html.indexOf('app-ui.js');
  assert.ok(at > 0 && at < uiAt, 'info-links.js loads before app-ui.js');
  assert.match(html, /<script src="app-ui\.js\?v=20261216il1"><\/script>/);
});
