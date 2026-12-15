#!/usr/bin/env node
// Generates the branded placeholder artwork used whenever a real screenshot/plot
// is missing from assets/screens or assets/plots. Run from anywhere:
//   node scripts/make-placeholders.mjs
// The build script never needs to run this; the SVGs are checked in under
// assets/placeholders/ and can be regenerated if the design changes.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(HERE, '..', 'assets', 'placeholders');
mkdirSync(OUT, { recursive: true });

const C = {
  bg: '#0b0e14',
  bg2: '#0f1420',
  panel: '#111826',
  panel2: '#0d131e',
  line: '#1e293b',
  grid: '#162235',
  ink: '#e8eef7',
  mute: '#8193ab',
  faint: '#4b5b72',
  blue: '#4cc2ff',
  blueDeep: '#2f81f7',
  copper: '#c9772e',
  gold: '#f0b429',
  green: '#8bd450',
};
const SANS = "'DejaVu Sans', 'Liberation Sans', Arial, sans-serif";
const MONO = "'DejaVu Sans Mono', 'Liberation Mono', monospace";

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function defs(w, h) {
  return `<defs>
    <pattern id="dot" width="26" height="26" patternUnits="userSpaceOnUse">
      <circle cx="1.4" cy="1.4" r="1.05" fill="#1a2740"/>
    </pattern>
    <linearGradient id="bgGrad" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#0c111b"/><stop offset="0.55" stop-color="${C.bg}"/><stop offset="1" stop-color="#0a0d13"/>
    </linearGradient>
    <radialGradient id="glowBlue" cx="0.82" cy="0.12" r="0.7">
      <stop offset="0" stop-color="#2f81f7" stop-opacity="0.22"/><stop offset="1" stop-color="#2f81f7" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="glowCopper" cx="0.1" cy="0.95" r="0.7">
      <stop offset="0" stop-color="#c9772e" stop-opacity="0.18"/><stop offset="1" stop-color="#c9772e" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="cu" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#f0b429"/><stop offset="1" stop-color="#c9772e"/>
    </linearGradient>
    <linearGradient id="sig" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#2f81f7"/><stop offset="1" stop-color="#4cc2ff"/>
    </linearGradient>
    <filter id="soft" x="-20%" y="-20%" width="140%" height="140%">
      <feGaussianBlur stdDeviation="14"/>
    </filter>
    <clipPath id="clip"><rect x="0" y="0" width="${w}" height="${h}"/></clipPath>
  </defs>`;
}

function shell(w, h, { slot, title, note, body }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  ${defs(w, h)}
  <g clip-path="url(#clip)">
    <rect width="${w}" height="${h}" fill="url(#bgGrad)"/>
    <rect width="${w}" height="${h}" fill="url(#dot)" opacity="0.7"/>
    <rect width="${w}" height="${h}" fill="url(#glowBlue)"/>
    <rect width="${w}" height="${h}" fill="url(#glowCopper)"/>
    ${body}
    <!-- brand header -->
    <g transform="translate(46 40)">
      <rect x="0" y="0" width="38" height="38" rx="8" fill="#10233c" stroke="${C.blueDeep}" stroke-opacity="0.55"/>
      <path d="M9 12h10v7h9M9 27h9l4-4h6" fill="none" stroke="${C.gold}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="9" cy="12" r="3.2" fill="${C.gold}"/><circle cx="28" cy="19" r="3.2" fill="${C.gold}"/>
      <circle cx="9" cy="27" r="3.2" fill="${C.gold}"/><circle cx="28" cy="23" r="3.2" fill="${C.gold}"/>
      <text x="54" y="18" font-family="${SANS}" font-size="21" font-weight="700" fill="${C.ink}" letter-spacing="0.2">CAMView</text>
      <text x="54" y="36" font-family="${MONO}" font-size="12" fill="${C.mute}" letter-spacing="1.4">RF SHOWCASE</text>
    </g>
    <g transform="translate(${w - 46} 40)">
      <rect x="-196" y="2" width="196" height="32" rx="16" fill="#1a1520" stroke="${C.copper}" stroke-opacity="0.6"/>
      <circle cx="-174" cy="18" r="5" fill="${C.gold}"/>
      <text x="-160" y="23" font-family="${MONO}" font-size="12.5" font-weight="600" fill="#f3c97a" letter-spacing="1.6">PLACEHOLDER</text>
    </g>
    <!-- footer -->
    <g transform="translate(46 ${h - 92})">
      <line x1="0" y1="0" x2="${w - 92}" y2="0" stroke="${C.line}" stroke-width="1.5"/>
      <text x="0" y="40" font-family="${SANS}" font-size="30" font-weight="700" fill="${C.ink}" letter-spacing="-0.3">${esc(title)}</text>
      <text x="0" y="68" font-family="${MONO}" font-size="13.5" fill="${C.mute}" letter-spacing="0.6">${esc(note)}</text>
      <text x="${w - 92}" y="40" text-anchor="end" font-family="${MONO}" font-size="12.5" fill="${C.faint}" letter-spacing="1.4">${esc(slot)}</text>
      <text x="${w - 92}" y="68" text-anchor="end" font-family="${MONO}" font-size="12" fill="${C.faint}" letter-spacing="0.6">awaiting real asset</text>
    </g>
  </g>
</svg>
`;
}

function traces(w, h, seed = 1) {
  // deterministic pseudo-random copper motif
  let s = seed * 9301 + 49297;
  const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  let out = '';
  for (let i = 0; i < 7; i++) {
    const y0 = 140 + rnd() * (h - 300);
    const x0 = 90 + rnd() * (w * 0.35);
    const x1 = w * 0.55 + rnd() * (w * 0.35);
    const bend = x0 + (x1 - x0) * (0.3 + rnd() * 0.4);
    const yb = y0 + (rnd() > 0.5 ? 1 : -1) * (30 + rnd() * 90);
    out += `<path d="M${x0.toFixed(0)} ${y0.toFixed(0)} H${bend.toFixed(0)} L${(bend + 50).toFixed(0)} ${yb.toFixed(0)} H${x1.toFixed(0)}" fill="none" stroke="url(#cu)" stroke-width="${3 + rnd() * 4}" stroke-linecap="round" stroke-linejoin="round" opacity="${0.25 + rnd() * 0.4}"/>`;
    out += `<circle cx="${x0.toFixed(0)}" cy="${y0.toFixed(0)}" r="${5 + rnd() * 3}" fill="${C.gold}" opacity="0.55"/>`;
    out += `<circle cx="${x1.toFixed(0)}" cy="${y1Safe(yb)}" r="${5 + rnd() * 3}" fill="${C.gold}" opacity="0.5"/>`;
  }
  return out;
  function y1Safe(v) { return v; }
}

function chartAxes(x, y, w, h, { xl = '', yl = '' } = {}) {
  let g = `<g stroke="${C.grid}" stroke-width="1.5" fill="none">`;
  for (let i = 0; i <= 4; i++) g += `<line x1="${x}" y1="${y + (h * i) / 4}" x2="${x + w}" y2="${y + (h * i) / 4}"/>`;
  for (let i = 0; i <= 6; i++) g += `<line x1="${x + (w * i) / 6}" y1="${y}" x2="${x + (w * i) / 6}" y2="${y + h}"/>`;
  g += `</g>`;
  g += `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="${C.line}" stroke-width="1.5"/>`;
  if (yl) g += `<text x="${x - 14}" y="${y + 4}" text-anchor="end" font-family="${MONO}" font-size="12" fill="${C.faint}">${yl}</text>`;
  if (xl) g += `<text x="${x + w}" y="${y + h + 24}" text-anchor="end" font-family="${MONO}" font-size="12" fill="${C.faint}">${xl}</text>`;
  return g;
}

/* ------------------------------- BOARD ------------------------------- */
function boardSvg() {
  const w = 1600, h = 1000;
  let body = '';
  body += traces(w, h, 7);
  body += `<g transform="translate(210 180)">
    <rect x="0" y="0" width="780" height="560" rx="26" fill="#10251c" stroke="#2f5a44" stroke-width="3"/>
    <rect x="18" y="18" width="744" height="524" rx="18" fill="none" stroke="${C.green}" stroke-opacity="0.25" stroke-width="2"/>
    <g fill="#123a2a" stroke="#1f6b4d" stroke-width="1.5">${Array.from({ length: 12 }, (_, i) => `<circle cx="${70 + (i % 6) * 128}" cy="${80 + Math.floor(i / 6) * 390}" r="9"/>`).join('')}</g>
    <!-- copper structure -->
    <g fill="url(#cu)" opacity="0.9">
      <rect x="130" y="150" width="510" height="36" rx="8"/>
      <rect x="130" y="230" width="120" height="150" rx="8"/>
      <rect x="300" y="230" width="86" height="150" rx="8"/>
      <rect x="436" y="230" width="86" height="150" rx="8"/>
      <rect x="572" y="230" width="110" height="150" rx="8"/>
      <rect x="130" y="430" width="510" height="36" rx="8"/>
    </g>
    <rect x="108" y="126" width="558" height="370" rx="16" fill="none" stroke="${C.blue}" stroke-width="3.5" stroke-dasharray="14 10"/>
    <g fill="${C.blue}">${[[108, 126], [666, 126], [108, 496], [666, 496]].map(([x, y]) => `<rect x="${x - 9}" y="${y - 9}" width="18" height="18" rx="4"/>`).join('')}</g>
    <g font-family="${MONO}" font-size="15" fill="${C.blue}">
      <text x="116" y="112">RF AREA</text>
      <text x="668" y="112" text-anchor="end">56.8 × 24.1 mm</text>
    </g>
    <g font-family="${MONO}" font-size="14" fill="${C.gold}">
      <text x="144" y="176">P1</text><text x="604" y="176" text-anchor="end">P2</text>
    </g>
  </g>`;
  // UI card on the right
  body += `<g transform="translate(1060 170)">
    <rect x="0" y="0" width="460" height="610" rx="20" fill="${C.panel}" stroke="${C.line}" stroke-width="2"/>
    <text x="30" y="48" font-family="${MONO}" font-size="13" fill="${C.mute}" letter-spacing="1.6">TARGET &amp; ISOLATION</text>
    <rect x="30" y="66" width="400" height="86" rx="12" fill="${C.panel2}" stroke="${C.line}"/>
    <text x="50" y="102" font-family="${SANS}" font-size="21" font-weight="600" fill="${C.ink}">RF area</text>
    <text x="50" y="130" font-family="${MONO}" font-size="13" fill="${C.mute}">box 13.20–70.00 × 8.00–32.10 mm</text>
    <g font-family="${MONO}" font-size="12.5" fill="${C.mute}">
      <text x="30" y="202">FAB</text><text x="30" y="250">BUILD</text><text x="30" y="298">PORTS</text><text x="30" y="346">MESH</text>
    </g>
    <g fill="${C.panel2}" stroke="${C.line}">
      <rect x="140" y="180" width="290" height="34" rx="8"/><rect x="140" y="228" width="290" height="34" rx="8"/>
      <rect x="140" y="276" width="290" height="34" rx="8"/><rect x="140" y="324" width="290" height="34" rx="8"/>
    </g>
    <g font-family="${MONO}" font-size="13" fill="${C.ink}">
      <text x="156" y="202">RF laminates</text><text x="156" y="250">RO4350B 0.254 mm</text>
      <text x="156" y="298">P1 · P2 · 50 Ω</text><text x="156" y="346">0.15 mm</text>
    </g>
    <rect x="30" y="410" width="400" height="1.5" fill="${C.line}"/>
    <g fill="none" stroke="${C.copper}" stroke-width="3">
      <rect x="30" y="444" width="400" height="20" rx="3" fill="#3a2a18"/><rect x="30" y="466" width="400" height="46" rx="3" fill="#3a2a18"/>
      <rect x="30" y="514" width="400" height="18" rx="3" fill="#3a2a18"/>
    </g>
    <g font-family="${MONO}" font-size="12" fill="${C.gold}">
      <text x="44" y="459">L1  TOP COPPER</text><text x="44" y="494">L2  RO4350B · 0.254 mm</text><text x="44" y="527">L3  GROUND</text>
    </g>
    <rect x="30" y="560" width="180" height="36" rx="9" fill="${C.blueDeep}"/>
    <text x="120" y="583" text-anchor="middle" font-family="${MONO}" font-size="13" font-weight="600" fill="#06121f">DRAW RF AREA</text>
  </g>`;
  return shell(w, h, {
    slot: 'SLOT · BOARD + RF AREA',
    title: 'Board view + RF area',
    note: 'Placeholder artwork — replace with a screenshot from the Studio or board view. Expected: assets/screens/<id>-board.png',
    body,
  });
}

/* ------------------------------- SETUP ------------------------------- */
function setupSvg() {
  const w = 1600, h = 1000;
  let body = `<g transform="translate(80 116)">
    <rect x="0" y="0" width="1440" height="730" rx="22" fill="${C.panel}" stroke="${C.line}" stroke-width="2"/>
    <rect x="0" y="0" width="1440" height="74" rx="22" fill="#0d1420"/>
    <rect x="0" y="54" width="1440" height="20" fill="#0d1420"/>
    <line x1="0" y1="74" x2="1440" y2="74" stroke="${C.line}" stroke-width="2"/>
    <circle cx="42" cy="37" r="7" fill="${C.green}"/>
    <text x="64" y="44" font-family="${SANS}" font-size="22" font-weight="700" fill="${C.ink}">RF Simulation Studio</text>
    <text x="360" y="44" font-family="${MONO}" font-size="13" fill="${C.mute}">Trace · Stackup · Fields · Waves · 3D</text>
    <text x="1400" y="44" text-anchor="end" font-family="${MONO}" font-size="13" fill="${C.mute}">TARGET ▸ RF AREA</text>
  </g>`;
  // left rail
  body += `<g transform="translate(104 220)" font-family="${SANS}">
    <rect x="0" y="0" width="350" height="600" rx="14" fill="${C.panel2}" stroke="${C.line}"/>
    <g font-family="${MONO}" font-size="12" fill="${C.blue}" letter-spacing="1.3">
      <text x="22" y="34">TARGET &amp; ISOLATION</text><text x="22" y="122">STACKUP</text><text x="22" y="270">TRANSMISSION LINE</text><text x="22" y="376">SWEEP &amp; MODEL</text><text x="22" y="512">3D FULL-WAVE SETUP</text>
    </g>
    <g fill="${C.panel}" stroke="${C.line}">
      <rect x="22" y="48" width="306" height="54" rx="9"/><rect x="22" y="138" width="306" height="34" rx="8"/><rect x="22" y="180" width="306" height="34" rx="8"/>
      <rect x="22" y="392" width="148" height="30" rx="8"/><rect x="180" y="392" width="148" height="30" rx="8"/>
      <rect x="22" y="430" width="148" height="30" rx="8"/><rect x="180" y="430" width="148" height="30" rx="8"/>
      <rect x="22" y="528" width="148" height="30" rx="8"/><rect x="180" y="528" width="148" height="30" rx="8"/>
      <rect x="22" y="566" width="148" height="30" rx="8"/><rect x="180" y="566" width="148" height="30" rx="8"/>
    </g>
    <g font-family="${MONO}" font-size="12.5" fill="${C.ink}">
      <text x="34" y="70">RF area · 20.2 × 13.7 mm</text>
      <text x="34" y="160">RO4350B · 0.254 mm</text><text x="34" y="202">L1 signal / L2 ground</text>
      <text x="34" y="412">Mesh  0.15 mm</text><text x="192" y="412">Air XY  6</text>
      <text x="34" y="450">Air ↓  12</text><text x="192" y="450">Air ↑  20</text>
      <text x="34" y="548">Mesh check  off</text><text x="192" y="548">Far field  off</text>
    </g>
    <g fill="none" stroke="${C.green}" stroke-width="2.5"><circle cx="34" cy="592" r="5"/><circle cx="190" cy="592" r="5" fill="${C.green}"/></g>
    <text x="46" y="597" font-family="${MONO}" font-size="11.5" fill="${C.mute}">mesh check</text><text x="202" y="597" font-family="${MONO}" font-size="11.5" fill="${C.mute}">far field</text>
  </g>`;
  // center panel
  body += `<g transform="translate(480 220)">
    <rect x="0" y="0" width="650" height="600" rx="14" fill="${C.panel2}" stroke="${C.line}"/>
    <g font-family="${MONO}" font-size="13">
      <rect x="22" y="20" width="104" height="34" rx="8" fill="#16283e" stroke="${C.blueDeep}"/><text x="74" y="42" text-anchor="middle" fill="${C.blue}">Overview</text>
      ${['Fields', 'S-param', 'Smith', 'TDR', 'Radiation', '3D'].map((t, i) => `<text x="${158 + i * 76}" y="42" text-anchor="middle" fill="${C.mute}">${t}</text>`).join('')}
    </g>
    <g fill="${C.panel}" stroke="${C.line}">
      <rect x="22" y="80" width="290" height="130" rx="12"/><rect x="332" y="80" width="296" height="130" rx="12"/>
      <rect x="22" y="228" width="606" height="230" rx="12"/><rect x="22" y="478" width="290" height="96" rx="12"/><rect x="332" y="478" width="296" height="96" rx="12"/>
    </g>
    <g font-family="${MONO}" font-size="12" fill="${C.mute}">
      <text x="40" y="106">VERDICT</text><text x="350" y="106">KEY FIGURES</text><text x="40" y="254">CROSS-SECTION / RESULT VIEW</text>
    </g>
    <g font-family="${SANS}" font-size="26" font-weight="700" fill="${C.ink}">
      <text x="40" y="148">Awaiting run</text><text x="350" y="148">f0 —</text>
    </g>
    <g font-family="${MONO}" font-size="12.5" fill="${C.mute}">
      <text x="40" y="176">3D full-wave result pending</text><text x="350" y="176">IL —  ·  RL —  ·  BW —</text>
    </g>
    <g stroke="${C.grid}" stroke-width="1.4">
      ${Array.from({ length: 6 }, (_, i) => `<line x1="42" y1="${278 + i * 30}" x2="608" y2="${278 + i * 30}"/>`).join('')}
    </g>
    <path d="M42 420 C 100 420 120 320 180 310 S 260 400 320 405 S 400 300 450 300 S 530 390 608 400" fill="none" stroke="${C.blue}" stroke-width="4" stroke-linecap="round" opacity="0.8"/>
    <path d="M42 440 C 110 440 140 380 200 375 S 280 425 340 430 S 420 370 470 370 S 540 420 608 430" fill="none" stroke="${C.copper}" stroke-width="3" stroke-dasharray="9 7" opacity="0.8"/>
    <g font-family="${MONO}" font-size="12" fill="${C.faint}">
      <text x="42" y="558">P1 · 50 Ω input</text><text x="352" y="558">P2 · 50 Ω output</text>
    </g>
  </g>`;
  // right rail
  body += `<g transform="translate(1160 220)">
    <rect x="0" y="0" width="340" height="600" rx="14" fill="${C.panel2}" stroke="${C.line}"/>
    <g font-family="${MONO}" font-size="12" fill="${C.blue}" letter-spacing="1.2"><text x="22" y="34">FAR FIELD</text><text x="22" y="330">RUN</text></g>
    <g fill="${C.panel}" stroke="${C.line}">
      <rect x="22" y="50" width="296" height="110" rx="10"/><rect x="22" y="174" width="296" height="110" rx="10"/>
      <rect x="22" y="344" width="296" height="42" rx="9"/><rect x="22" y="398" width="296" height="42" rx="9"/>
      <rect x="22" y="452" width="296" height="42" rx="9"/>
    </g>
    <g font-family="${SANS}" font-size="19" font-weight="600" fill="${C.ink}">
      <text x="40" y="86">S11 —</text><text x="40" y="210">Gain — dBi</text>
    </g>
    <g font-family="${MONO}" font-size="12" fill="${C.mute}"><text x="40" y="110">resonance pending</text><text x="40" y="234">directivity / efficiency pending</text></g>
    <g font-family="${MONO}" font-size="12.5" fill="${C.ink}">
      <text x="40" y="371">▶  Run 3D solve</text><text x="40" y="425">Overlay measured Touchstone</text><text x="40" y="479">Overlay 2D transmission line</text>
    </g>
  </g>`;
  return shell(w, h, {
    slot: 'SLOT · STUDIO SETUP',
    title: 'Studio setup',
    note: 'Placeholder artwork — replace with the target, stackup, ports and 3D full-wave settings. Expected: assets/screens/<id>-setup.png',
    body,
  });
}

/* ------------------------------- RESULTS ------------------------------- */
function resultsSvg() {
  const w = 1600, h = 1000;
  let body = `<g transform="translate(70 118)">
    <rect x="0" y="0" width="1460" height="700" rx="22" fill="${C.panel}" stroke="${C.line}" stroke-width="2"/>
    <g font-family="${MONO}" font-size="12.5" fill="${C.mute}" letter-spacing="1.4">
      <text x="36" y="42">3D FULL-WAVE RESULT</text><text x="1424" y="42" text-anchor="end">S11 / S21 · SMITH · Zin · FILTER METRICS</text>
    </g>
    <line x1="36" y1="62" x2="1424" y2="62" stroke="${C.line}" stroke-width="1.5"/>
    <!-- S-params chart -->
    ${chartAxes(70, 110, 760, 350, { xl: 'frequency (GHz)', yl: 'dB' })}
    <path d="M70 300 C 150 300 180 250 230 172 C 270 128 290 128 320 170 C 360 250 400 430 470 440 L 830 440" fill="none" stroke="url(#sig)" stroke-width="5" stroke-linecap="round"/>
    <path d="M70 430 C 140 420 180 380 230 300 C 270 240 300 240 330 310 C 370 400 410 440 470 445 L 830 445" fill="none" stroke="${C.gold}" stroke-width="3" stroke-dasharray="10 7" opacity="0.9"/>
    <g font-family="${MONO}" font-size="12" fill="${C.blue}"><text x="70" y="102">S21</text></g>
    <g font-family="${MONO}" font-size="12" fill="${C.gold}"><text x="118" y="102">S11</text></g>
    <!-- Smith -->
    <g transform="translate(900 110)">
      <rect x="0" y="0" width="520" height="350" rx="12" fill="${C.panel2}" stroke="${C.line}"/>
      <text x="22" y="32" font-family="${MONO}" font-size="12" fill="${C.mute}" letter-spacing="1.2">SMITH CHART · S11</text>
      <circle cx="240" cy="200" r="112" fill="none" stroke="${C.grid}" stroke-width="2"/>
      <circle cx="240" cy="200" r="55" fill="none" stroke="${C.grid}" stroke-width="1.6"/>
      <path d="M128 200 H352" stroke="${C.grid}" stroke-width="1.6"/><path d="M240 88 V312" stroke="${C.grid}" stroke-width="1.6"/>
      <path d="M170 262 C 190 180 250 140 320 150 C 372 160 380 230 330 280 C 280 320 200 310 170 262Z" fill="none" stroke="${C.blue}" stroke-width="4" stroke-linecap="round"/>
      <circle cx="330" cy="280" r="7" fill="${C.gold}"/>
    </g>
    <!-- KPI cards -->
    ${[
      ['CENTRE f0', '— GHz', 'peak S21 — dB'],
      ['−3 dB BANDWIDTH', '— MHz', 'fLow–fHigh'],
      ['INSERTION LOSS', '— dB', 'at f0'],
      ['RETURN LOSS', '— dB', 'worst in band — dB'],
      ['SOLVER CHECKS', '— / —', 'mesh check'],
      ['MESH', '— cells', '— × — × —'],
    ].map((c, i) => {
      const x = 70 + (i % 3) * 250, y = 520 + Math.floor(i / 3) * 86;
      return `<g transform="translate(${x} ${y})">
        <rect x="0" y="0" width="228" height="70" rx="11" fill="${C.panel2}" stroke="${C.line}"/>
        <rect x="0" y="0" width="4" height="70" rx="2" fill="${i < 2 ? C.blue : i === 3 ? C.green : C.copper}"/>
        <text x="18" y="24" font-family="${MONO}" font-size="10.5" fill="${C.mute}" letter-spacing="1.1">${c[0]}</text>
        <text x="18" y="49" font-family="${SANS}" font-size="20" font-weight="700" fill="${C.ink}">${c[1]}</text>
        <text x="18" y="63" font-family="${MONO}" font-size="10" fill="${C.faint}">${c[2]}</text>
      </g>`;
    }).join('')}
    <!-- 3D view placeholder -->
    <g transform="translate(950 480)">
      <rect x="0" y="0" width="530" height="196" rx="12" fill="${C.panel2}" stroke="${C.line}"/>
      <text x="22" y="30" font-family="${MONO}" font-size="11.5" fill="${C.mute}" letter-spacing="1.2">3D VIEW · FIELD OVERLAY</text>
      <g transform="translate(265 112)">
        <ellipse cx="0" cy="0" rx="170" ry="58" fill="#12233a" stroke="${C.blueDeep}" stroke-opacity="0.6"/>
        <ellipse cx="0" cy="0" rx="88" ry="30" fill="#173352" stroke="${C.blue}" stroke-opacity="0.7"/>
        <path d="M-130 0 H130 M0 -52 V52" stroke="${C.grid}" stroke-width="1.5"/>
        <path d="M-60 -20 C -20 -54 30 -54 70 -18 S 110 26 60 34 C 10 42 -40 26 -60 -20Z" fill="none" stroke="${C.blue}" stroke-width="3.5" opacity="0.85"/>
        <circle cx="-72" cy="20" r="6" fill="${C.gold}"/><circle cx="74" cy="-16" r="6" fill="${C.gold}"/>
      </g>
    </g>
  </g>`;
  return shell(w, h, {
    slot: 'SLOT · RESULT VIEW',
    title: 'Results & filter metrics',
    note: 'Placeholder artwork — replace with the 3D full-wave result, filter metrics and far-field facts. Expected: assets/screens/<id>-results.png',
    body,
  });
}

/* ------------------------------- OVERLAY ------------------------------- */
function overlaySvg() {
  const w = 1600, h = 1000;
  let body = `<g transform="translate(70 118)">
    <rect x="0" y="0" width="1460" height="700" rx="22" fill="${C.panel}" stroke="${C.line}" stroke-width="2"/>
    <text x="36" y="42" font-family="${MONO}" font-size="12.5" fill="${C.mute}" letter-spacing="1.4">MEASURED TOUCHSTONE OVERLAY · S21 / S11</text>
    <line x1="36" y1="62" x2="1424" y2="62" stroke="${C.line}" stroke-width="1.5"/>
    ${chartAxes(80, 104, 1040, 440, { xl: 'frequency', yl: 'dB' })}
    <path d="M80 380 C 180 380 220 360 300 220 C 350 140 390 130 430 220 C 480 340 520 470 610 480 L 1120 480" fill="none" stroke="url(#sig)" stroke-width="5" stroke-linecap="round"/>
    <path d="M80 392 C 180 392 230 356 310 234 C 360 166 400 152 438 236 C 488 350 530 478 620 488 L 1120 488" fill="none" stroke="${C.gold}" stroke-width="3.5" stroke-dasharray="12 8" stroke-linecap="round"/>
    <g font-family="${MONO}" font-size="12.5">
      <rect x="860" y="126" width="230" height="64" rx="10" fill="#101a2a" stroke="${C.line}"/>
      <line x1="878" y1="146" x2="914" y2="146" stroke="${C.blue}" stroke-width="4"/><text x="924" y="151" fill="${C.ink}">CAMView 3D</text>
      <line x1="878" y1="170" x2="914" y2="170" stroke="${C.gold}" stroke-width="3.5" stroke-dasharray="8 6"/><text x="924" y="175" fill="${C.ink}">Measured VNA</text>
    </g>
    <g transform="translate(1170 104)">
      <rect x="0" y="0" width="260" height="440" rx="12" fill="${C.panel2}" stroke="${C.line}"/>
      <text x="22" y="36" font-family="${MONO}" font-size="11.5" fill="${C.mute}" letter-spacing="1.2">OVERLAY READ-OUT</text>
      ${['S21 RMS error', 'S21 max error', 'at frequency', 'Passband shift', 'Measured file'].map((t, i) => `
        <text x="22" y="${88 + i * 64}" font-family="${MONO}" font-size="11" fill="${C.faint}" letter-spacing="0.8">${t.toUpperCase()}</text>
        <text x="22" y="${116 + i * 64}" font-family="${SANS}" font-size="24" font-weight="700" fill="${C.ink}">—</text>
        <line x1="22" y1="${136 + i * 64}" x2="238" y2="${136 + i * 64}" stroke="${C.line}"/>`).join('')}
    </g>
    <g font-family="${MONO}" font-size="12.5" fill="${C.mute}">
      <text x="80" y="590">Measured S21 and S11 are interpolated onto the simulated grid; points outside the measured span are skipped.</text>
    </g>
  </g>`;
  return shell(w, h, {
    slot: 'SLOT · MEASURED OVERLAY',
    title: 'Simulated vs measured',
    note: 'Placeholder artwork — replace with the measured-overlay plot. Expected: assets/plots/<id>-overlay.png',
    body,
  });
}

/* ------------------------------- PATTERN ------------------------------- */
function patternSvg() {
  const w = 1600, h = 1000;
  let body = `<g transform="translate(70 118)">
    <rect x="0" y="0" width="1460" height="700" rx="22" fill="${C.panel}" stroke="${C.line}" stroke-width="2"/>
    <text x="36" y="42" font-family="${MONO}" font-size="12.5" fill="${C.mute}" letter-spacing="1.4">FAR FIELD · 3D LOBE + E/H POLAR CUTS</text>
    <line x1="36" y1="62" x2="1424" y2="62" stroke="${C.line}" stroke-width="1.5"/>
    <!-- 3D lobe -->
    <g transform="translate(110 100)">
      <rect x="0" y="0" width="640" height="540" rx="12" fill="${C.panel2}" stroke="${C.line}"/>
      <text x="22" y="32" font-family="${MONO}" font-size="11.5" fill="${C.mute}" letter-spacing="1.2">3D GAIN LOBE</text>
      <g transform="translate(320 280)">
        <ellipse cx="0" cy="120" rx="230" ry="46" fill="none" stroke="${C.grid}" stroke-width="2"/>
        <ellipse cx="0" cy="120" rx="150" ry="30" fill="none" stroke="${C.grid}" stroke-width="1.6"/>
        <path d="M0 140 L0 30 M0 140 L-130 0 M0 140 L130 0 M0 140 L-60 -40 M0 140 L60 -40" stroke="${C.grid}" stroke-width="1.5"/>
        <path d="M0 150 C -28 60 -82 -42 -138 -84 C -96 -60 -46 -46 0 -44 C 46 -46 96 -60 138 -84 C 82 -42 28 60 0 150Z" fill="#173352" fill-opacity="0.85" stroke="${C.blue}" stroke-width="3"/>
        <path d="M0 150 C -14 84 -34 26 -56 -6 C -34 -2 -16 0 0 0 C 16 0 34 -2 56 -6 C 34 26 14 84 0 150Z" fill="${C.blue}" fill-opacity="0.35" stroke="${C.blue}" stroke-width="2.5"/>
        <ellipse cx="0" cy="150" rx="78" ry="18" fill="none" stroke="${C.copper}" stroke-width="2.5" stroke-dasharray="8 6"/>
        <path d="M0 178 C -22 202 -36 228 -38 252 C -14 244 14 244 38 252 C 36 228 22 202 0 178Z" fill="#3a2a18" stroke="${C.copper}" stroke-width="2.5"/>
        <circle cx="0" cy="150" r="7" fill="${C.gold}"/>
      </g>
    </g>
    <!-- polar cuts -->
    <g transform="translate(790 100)">
      <rect x="0" y="0" width="630" height="540" rx="12" fill="${C.panel2}" stroke="${C.line}"/>
      <text x="22" y="32" font-family="${MONO}" font-size="11.5" fill="${C.mute}" letter-spacing="1.2">POLAR CUTS · E-PLANE / H-PLANE</text>
      <g transform="translate(160 300)">
        <circle cx="0" cy="0" r="150" fill="none" stroke="${C.grid}" stroke-width="1.6"/>
        <circle cx="0" cy="0" r="100" fill="none" stroke="${C.grid}" stroke-width="1.4"/>
        <circle cx="0" cy="0" r="50" fill="none" stroke="${C.grid}" stroke-width="1.2"/>
        <path d="M-160 0 H160 M0 -160 V160 M-113 -113 L113 113 M-113 113 L113 -113" stroke="${C.grid}" stroke-width="1.2"/>
        <path d="M0 0 C 40 -10 70 -70 66 -128 C 80 -88 84 -44 78 -8 C 70 26 40 40 0 0Z" fill="${C.blue}" fill-opacity="0.3" stroke="${C.blue}" stroke-width="3"/>
        <path d="M0 0 C -40 -10 -74 -58 -78 -112 C -84 -68 -88 -28 -80 8 C -70 38 -36 44 0 0Z" fill="${C.blue}" fill-opacity="0.18" stroke="${C.blue}" stroke-width="2.5"/>
        <path d="M0 0 C 34 30 30 90 0 138 C -30 90 -34 30 0 0Z" fill="${C.copper}" fill-opacity="0.28" stroke="${C.copper}" stroke-width="2.5"/>
        <circle cx="0" cy="0" r="5" fill="${C.gold}"/>
      </g>
      <g transform="translate(340 110)" font-family="${MONO}" font-size="12">
        ${['Peak directivity', 'Peak gain', 'Realized gain', 'Radiation efficiency', 'HPBW E / H', 'Front-to-back', 'Cross-polar'].map((t, i) => `
          <text x="0" y="${24 + i * 52}" fill="${C.faint}" letter-spacing="0.8">${t.toUpperCase()}</text>
          <text x="0" y="${52 + i * 52}" font-family="${SANS}" font-size="22" font-weight="700" fill="${C.ink}">—</text>
          <line x1="0" y1="${70 + i * 52}" x2="250" y2="${70 + i * 52}" stroke="${C.line}"/>`).join('')}
      </g>
    </g>
  </g>`;
  return shell(w, h, {
    slot: 'SLOT · FAR-FIELD PATTERN',
    title: 'Far-field pattern',
    note: 'Placeholder artwork — replace with the 3D lobe and E/H polar cuts. Expected: assets/plots/<id>-farfield.png',
    body,
  });
}

/* ------------------------------- TUTORIAL / HERO ------------------------------- */
function studioSvg(wide = false) {
  const w = wide ? 2000 : 1600, h = wide ? 1060 : 1000;
  const top = 104;
  let body = '';
  // window frame
  body += `<g transform="translate(60 ${top})">
    <rect x="0" y="0" width="${w - 120}" height="${h - top - 106}" rx="22" fill="${C.panel}" stroke="${C.line}" stroke-width="2"/>
    <rect x="0" y="0" width="${w - 120}" height="68" rx="22" fill="#0d1420"/><rect x="0" y="48" width="${w - 120}" height="20" fill="#0d1420"/>
    <line x1="0" y1="68" x2="${w - 120}" y2="68" stroke="${C.line}" stroke-width="2"/>
    <circle cx="34" cy="34" r="6" fill="${C.green}"/>
    <text x="54" y="41" font-family="${SANS}" font-size="21" font-weight="700" fill="${C.ink}">RF Simulation Studio</text>
    <text x="${w - 150}" y="41" text-anchor="end" font-family="${MONO}" font-size="12.5" fill="${C.mute}">TARGET ▸ RF AREA · RO4350B · 3D FULL-WAVE</text>
  </g>`;
  // left rail
  body += `<g transform="translate(86 ${top + 96})">
    <rect x="0" y="0" width="330" height="${h - top - 240}" rx="14" fill="${C.panel2}" stroke="${C.line}"/>
    <g font-family="${MONO}" font-size="11.5" fill="${C.blue}" letter-spacing="1.2">
      <text x="20" y="32">TARGET &amp; ISOLATION</text><text x="20" y="112">STACKUP</text><text x="20" y="248">TRANSMISSION LINE</text><text x="20" y="346">SWEEP &amp; MODEL</text><text x="20" y="482">3D FULL-WAVE SETUP</text>
    </g>
    <g fill="${C.panel}" stroke="${C.line}">
      <rect x="20" y="44" width="290" height="48" rx="9"/><rect x="20" y="128" width="290" height="32" rx="8"/><rect x="20" y="168" width="290" height="32" rx="8"/>
      <rect x="20" y="362" width="138" height="28" rx="8"/><rect x="170" y="362" width="138" height="28" rx="8"/>
      <rect x="20" y="398" width="138" height="28" rx="8"/><rect x="170" y="398" width="138" height="28" rx="8"/>
      <rect x="20" y="496" width="138" height="28" rx="8"/><rect x="170" y="496" width="138" height="28" rx="8"/>
      <rect x="20" y="532" width="138" height="28" rx="8"/><rect x="170" y="532" width="138" height="28" rx="8"/>
    </g>
    <g font-family="${MONO}" font-size="12" fill="${C.ink}">
      <text x="32" y="64">RF area · box drawn on board</text>
      <text x="32" y="148">RO4350B · 0.254 mm</text><text x="32" y="188">L1 signal / L2 ground</text>
      <text x="32" y="380">Mesh 0.15 mm</text><text x="184" y="380">Air XY 6</text>
      <text x="32" y="416">Air ↓ 12</text><text x="184" y="416">Air ↑ 20</text>
      <text x="32" y="514">Mesh check off</text><text x="184" y="514">Far field off</text>
    </g>
  </g>`;
  // main area
  const mx = 446, mw = w - 120 - 446 - 350;
  body += `<g transform="translate(${mx} ${top + 96})">
    <rect x="0" y="0" width="${mw}" height="${h - top - 240}" rx="14" fill="${C.panel2}" stroke="${C.line}"/>
    <g font-family="${MONO}" font-size="12.5">
      <rect x="20" y="16" width="96" height="32" rx="8" fill="#16283e" stroke="${C.blueDeep}"/><text x="68" y="37" text-anchor="middle" fill="${C.blue}">Overview</text>
    </g>
    <g font-family="${MONO}" font-size="12.5" fill="${C.mute}">
      ${['Fields', 'S-parameters', 'Reflection', 'Loss &amp; delay', 'Waveguide', 'Radiation', 'Tables', '3D full-wave'].map((t, i) => `<text x="${136 + i * 96}" y="37" text-anchor="middle">${t}</text>`).join('')}
    </g>
    <line x1="20" y1="60" x2="${mw - 20}" y2="60" stroke="${C.line}"/>
    <g fill="${C.panel}" stroke="${C.line}">
      <rect x="20" y="82" width="${mw * 0.58}" height="${(h - top - 240) * 0.42}" rx="12"/>
      <rect x="${28 + mw * 0.58}" y="82" width="${mw * 0.36}" height="${(h - top - 240) * 0.42}" rx="12"/>
      <rect x="20" y="${104 + (h - top - 240) * 0.42}" width="${mw - 40}" height="${(h - top - 240) * 0.42}" rx="12"/>
    </g>
    <g font-family="${MONO}" font-size="11.5" fill="${C.mute}">
      <text x="40" y="110">RESULT PANEL</text><text x="${44 + mw * 0.58}" y="110">DETAIL / FACTS</text><text x="40" y="${132 + (h - top - 240) * 0.42}">CHARTS · 3D VIEW · METRICS</text>
    </g>
    <g stroke="${C.grid}" stroke-width="1.3">
      ${Array.from({ length: 5 }, (_, i) => `<line x1="40" y1="${140 + i * 30}" x2="${20 + mw * 0.58 - 20}" y2="${140 + i * 30}"/>`).join('')}
    </g>
    <path d="M40 ${190 + (h - top - 240) * 0.42} C 100 ${190 + (h - top - 240) * 0.42} 140 ${150 + (h - top - 240) * 0.42} 200 ${146 + (h - top - 240) * 0.42} S 280 ${186 + (h - top - 240) * 0.42} 340 ${190 + (h - top - 240) * 0.42} S 430 ${150 + (h - top - 240) * 0.42} 480 ${148 + (h - top - 240) * 0.42} S 560 ${190 + (h - top - 240) * 0.42} 640 ${192 + (h - top - 240) * 0.42}" fill="none" stroke="${C.blue}" stroke-width="4" stroke-linecap="round" opacity="0.8"/>
  </g>`;
  // right rail
  const rx = w - 120 - 330;
  body += `<g transform="translate(${rx} ${top + 96})">
    <rect x="0" y="0" width="310" height="${h - top - 240}" rx="14" fill="${C.panel2}" stroke="${C.line}"/>
    <g font-family="${MONO}" font-size="11.5" fill="${C.blue}" letter-spacing="1.2"><text x="20" y="32">VERDICT</text><text x="20" y="126">KEY FIGURES</text><text x="20" y="256">RF CALCULATOR</text></g>
    <g fill="${C.panel}" stroke="${C.line}">
      <rect x="20" y="46" width="270" height="58" rx="10"/><rect x="20" y="140" width="270" height="96" rx="10"/><rect x="20" y="270" width="270" height="110" rx="10"/>
    </g>
    <g font-family="${SANS}" font-size="19" font-weight="600" fill="${C.ink}"><text x="38" y="80">Awaiting run</text><text x="38" y="176">f0 —</text></g>
    <g font-family="${MONO}" font-size="11.5" fill="${C.mute}"><text x="38" y="106">no 3D result yet</text><text x="38" y="202">IL — · RL — · BW —</text><text x="38" y="296">VSWR ↔ return loss</text><text x="38" y="322">1.5 ↔ 14.0 dB</text></g>
  </g>`;
  return shell(w, h, {
    slot: wide ? 'SLOT · STUDIO OVERVIEW' : 'SLOT · STUDIO SCREENSHOT',
    title: wide ? 'RF Simulation Studio — overview' : 'Inside the RF Simulation Studio',
    note: wide
      ? 'Placeholder artwork — replace with a full-window Studio screenshot. Expected: assets/screens/studio-overview.png'
      : 'Placeholder artwork — replace with the tutorial screenshot named in the caption. Expected: assets/screens/tutorial-0N-*.png',
    body,
  });
}

const files = {
  'board.svg': boardSvg(),
  'setup.svg': setupSvg(),
  'results.svg': resultsSvg(),
  'overlay.svg': overlaySvg(),
  'pattern.svg': patternSvg(),
  'tutorial.svg': studioSvg(false),
  'hero.svg': studioSvg(true),
};
for (const [name, svg] of Object.entries(files)) {
  writeFileSync(resolve(OUT, name), svg);
  console.log('wrote', name, (svg.length / 1024).toFixed(1) + ' KB');
}
