'use strict';
// Secondary UI text and the ribbon search field: axe flagged low-contrast
// layer counts/placeholders (3.4:1), an undistinguished demo source link and a
// title-only search name. Pin the colour pairs and labels so they stay fixed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const WWW = path.join(__dirname, '..', 'www');
const css = fs.readFileSync(path.join(WWW, 'assets', 'styles.css'), 'utf8');
const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
const ui = fs.readFileSync(path.join(WWW, 'app-ui.js'), 'utf8');
const app = fs.readFileSync(path.join(WWW, 'app.js'), 'utf8');
const ribbon = fs.readFileSync(path.join(WWW, 'app-ribbon.js'), 'utf8');

function lum(hex) {
  let h6 = hex.replace('#', '');
  if (h6.length === 3) h6 = h6.split('').map(c => c + c).join('');
  const v = h6.match(/../g).map(h => {
    const c = parseInt(h, 16) / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
}
function ratio(a, b) {
  const x = lum(a), y = lum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

test('secondary text colour pairs meet WCAG AA 4.5:1', () => {
  for (const [fg, bg, label] of [
    ['#aaa', '#252526', 'layer item counts / info placeholders'],
    ['#aaa', '#2f3f5a', 'layer item count on the top row'],
    ['#aaa', '#2f2f33', 'welcome demo license line'],
    ['#7cb7e8', '#2f2f33', 'welcome demo source link'],
    ['#fff', '#007acc', 'status-bar help text'],
  ]) {
    assert.ok(ratio(fg, bg) >= 4.5, `${label}: ${fg} on ${bg} is ${ratio(fg, bg).toFixed(2)}:1`);
  }
});

test('secondary UI rules use the accessible colours', () => {
  assert.match(css, /\.lrow \.lc \{ color: #aaa; font-size: 10px; \}/);
  assert.match(css, /\.demoLic \{ color: #aaa; font-size: 11px; \}/);
  assert.match(css, /\.demoLic a \{[^}]*text-decoration: underline;[^}]*\}/);
  assert.match(css, /#help \{ color: #fff; margin-left: auto; \}/);
  assert.match(css, /#help3d \{ color: #fff; margin-left: auto; \}/);
  // No old low-contrast placeholders left in the info/list templates.
  assert.doesNotMatch(ui + app, /#777/);
  assert.doesNotMatch(html, /color:#777/);
});

test('the search field has an accessible name, not just a title', () => {
  assert.match(html, /<input id="search"[^>]*aria-label="Find a part or net"/);
});

test('the visual ScreenTip is hidden from the accessibility tree', () => {
  assert.match(ribbon, /tip\.id = 'screentip';[^;]*;[^;]*aria-hidden', 'true'/);
});
