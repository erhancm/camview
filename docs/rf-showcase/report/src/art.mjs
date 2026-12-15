// Inline SVG artwork: brand mark, cover composition, part-divider art, icons.
// Everything is vector so it prints sharply at any scale and needs no assets.

const SANS = "'Plex Sans', 'Noto Sans', sans-serif";
const DISPLAY = "'Space Grotesk', 'Plex Sans', sans-serif";
const MONO = "'Plex Mono', 'DejaVu Sans Mono', monospace";

export function mark(size = 40, opts = {}) {
  const bg = opts.bg || '#0e1a2c';
  const stroke = opts.stroke || '#2f81f7';
  return `<svg class="mark" width="${size}" height="${size}" viewBox="0 0 48 48" fill="none" aria-hidden="true">
    <rect x="1.2" y="1.2" width="45.6" height="45.6" rx="10" fill="${bg}" stroke="${stroke}" stroke-opacity="0.55" stroke-width="1.4"/>
    <path d="M11 14h12v9h11M11 34h10l5-5h9" stroke="#f0b429" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="11" cy="14" r="3.6" fill="#f0b429"/>
    <circle cx="34" cy="23" r="3.6" fill="#f0b429"/>
    <circle cx="11" cy="34" r="3.6" fill="#f0b429"/>
    <circle cx="36" cy="29" r="3.6" fill="#4cc2ff"/>
    <circle cx="36" cy="29" r="6.4" stroke="#4cc2ff" stroke-opacity="0.35" stroke-width="1.2"/>
  </svg>`;
}

/* ------------------------------- icons ------------------------------- */
const ICONS = {
  board: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M7 9h5v4h5M7 15h4l2-2h4"/>',
  filter: '<path d="M3 12h4l2-6 4 12 2-6h6"/>',
  antenna: '<path d="M12 21v-7"/><circle cx="12" cy="10" r="2"/><path d="M7.5 6.5a7 7 0 0 0 0 7M16.5 6.5a7 7 0 0 1 0 7M4.5 3.5a11.5 11.5 0 0 0 0 13M19.5 3.5a11.5 11.5 0 0 1 0 13"/>',
  compare: '<path d="M4 7h10M10 3l4 4-4 4M20 17H10M14 13l-4 4 4 4"/>',
  tune: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.4"/><circle cx="9" cy="17" r="2.4"/>',
  teach: '<path d="M3 7.5 12 4l9 3.5-9 3.5-9-3.5Z"/><path d="M7 10v5c0 1.4 2.2 2.6 5 2.6s5-1.2 5-2.6v-5M21 8v6"/>',
  doc: '<path d="M6 3h8l4 4v14H6V3Z"/><path d="M14 3v4h4M9 12h6M9 16h6"/>',
  cube: '<path d="M12 3 4 7.5v9L12 21l8-4.5v-9L12 3Z"/><path d="M4 7.5 12 12l8-4.5M12 12v9"/>',
  wave: '<path d="M2 12c2.5-6 5-6 7.5 0s5 6 7.5 0 4-4 5-3"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5M3 16l9 5 9-5"/>',
  chart: '<path d="M4 20V4M4 20h16"/><path d="M7 16c2-1 3-7 5-7s3 5 5 4 3-5 4-6"/>',
  export: '<path d="M12 3v11M8 10l4 4 4-4M5 17v3h14v-3"/>',
  lock: '<rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/><circle cx="12" cy="15" r="1.4"/>',
  cutout: '<path d="M4 8V4h4M20 8V4h-4M4 16v4h4M20 16v4h-4"/><rect x="8" y="8" width="8" height="8" rx="1"/>',
  batch: '<rect x="3" y="4" width="18" height="4" rx="1"/><rect x="3" y="10" width="18" height="4" rx="1"/><rect x="3" y="16" width="18" height="4" rx="1"/>',
  calc: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8M8 11h2M12 11h2M16 11h0M8 15h2M12 15h2M16 15h0M8 18h6"/>',
  shield: '<path d="M12 3 20 6v6c0 4.5-3.2 7.5-8 9-4.8-1.5-8-4.5-8-9V6l8-3Z"/><path d="m8.5 12 2.5 2.5 4.5-5"/>',
  folder: '<path d="M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6Z"/>',
  spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M18 6l-2.5 2.5M8.5 15.5 6 18"/>',
  play: '<path d="M7 4.5v15l12-7.5-12-7.5Z"/>',
  smith: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3v18"/><path d="M8 15c1-4 4-6 7-5"/>',
  field: '<path d="M3 12h18M12 3v18"/><path d="M5 8c4 0 4-3 7-3s3 3 7 3M5 16c4 0 4 3 7 3s3-3 7-3"/>',
  check: '<path d="m4 12.5 5 5L20 6.5"/>',
  grid: '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><rect x="14" y="14" width="6" height="6" rx="1"/>',
};
export function icon(name, size = 18, stroke = 1.7) {
  const body = ICONS[name] || ICONS.spark;
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

/* ------------------------------- cover art ------------------------------- */
export function coverArt() {
  return `<svg class="cover-art" viewBox="0 0 794 1123" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  <defs>
    <pattern id="cvDots" width="18" height="18" patternUnits="userSpaceOnUse">
      <circle cx="1" cy="1" r="0.75" fill="#27344b"/>
    </pattern>
    <radialGradient id="cvGlowB" cx="0.86" cy="0.14" r="0.62">
      <stop offset="0" stop-color="#2f81f7" stop-opacity="0.28"/><stop offset="0.55" stop-color="#2f81f7" stop-opacity="0.07"/><stop offset="1" stop-color="#2f81f7" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="cvGlowC" cx="0.12" cy="0.96" r="0.6">
      <stop offset="0" stop-color="#c9772e" stop-opacity="0.22"/><stop offset="0.6" stop-color="#c9772e" stop-opacity="0.05"/><stop offset="1" stop-color="#c9772e" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="cvPanel" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#111622"/><stop offset="1" stop-color="#0b0f17"/>
    </linearGradient>
    <linearGradient id="cvCu" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#f0b429"/><stop offset="1" stop-color="#c9772e"/>
    </linearGradient>
    <linearGradient id="cvSig" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#2f81f7"/><stop offset="0.55" stop-color="#4cc2ff"/><stop offset="1" stop-color="#9adfff"/>
    </linearGradient>
    <radialGradient id="cvLobe" cx="0.5" cy="0.35" r="0.75">
      <stop offset="0" stop-color="#4cc2ff" stop-opacity="0.85"/><stop offset="0.55" stop-color="#2f81f7" stop-opacity="0.42"/><stop offset="1" stop-color="#2f81f7" stop-opacity="0.06"/>
    </radialGradient>
    <linearGradient id="cvFadeL" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#08090d" stop-opacity="0.94"/><stop offset="0.55" stop-color="#08090d" stop-opacity="0.55"/><stop offset="1" stop-color="#08090d" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="cvFadeB" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#08090d" stop-opacity="0"/><stop offset="1" stop-color="#08090d" stop-opacity="0.96"/>
    </linearGradient>
    <filter id="cvBlur"><feGaussianBlur stdDeviation="7"/></filter>
    <filter id="cvBlurS"><feGaussianBlur stdDeviation="2.4"/></filter>
    <filter id="cvShadow" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="8" stdDeviation="10" flood-color="#000" flood-opacity="0.5"/></filter>
  </defs>

  <rect width="794" height="1123" fill="#08090d"/>
  <rect width="794" height="1123" fill="url(#cvDots)" opacity="0.55"/>
  <rect width="794" height="1123" fill="url(#cvGlowB)"/>
  <rect width="794" height="1123" fill="url(#cvGlowC)"/>

  <!-- background board traces, left and bottom, very quiet -->
  <g opacity="0.5" fill="none" stroke="url(#cvCu)" stroke-linecap="round" stroke-linejoin="round">
    <path d="M-20 860 H120 L180 800 H330" stroke-width="2.2" opacity="0.28"/>
    <path d="M-20 910 H80 L140 970 H300" stroke-width="1.6" opacity="0.22"/>
    <path d="M-10 1040 H160 L210 990 H360" stroke-width="2" opacity="0.2"/>
    <path d="M40 760 V820 L90 870" stroke-width="1.6" opacity="0.22"/>
    <path d="M600 1040 H700 L740 1000" stroke-width="2" opacity="0.22"/>
  </g>
  <g fill="#f0b429" opacity="0.5">
    <circle cx="330" cy="800" r="3.2"/><circle cx="300" cy="970" r="2.8"/><circle cx="360" cy="990" r="2.8"/>
    <circle cx="90" cy="870" r="2.6"/><circle cx="740" cy="1000" r="2.6"/>
  </g>

  <!-- ================= right instrument column ================= -->
  <g filter="url(#cvShadow)">
    <!-- panel 1: S-parameters -->
    <g transform="translate(0 16)">
      <rect x="438" y="104" width="296" height="262" rx="14" fill="url(#cvPanel)" stroke="#232d3e" stroke-width="1.2"/>
      <text x="458" y="132" font-family="${MONO}" font-size="8.5" letter-spacing="1.7" fill="#8193ab">01 / S-PARAMETERS</text>
      <text x="716" y="132" text-anchor="end" font-family="${MONO}" font-size="8.5" letter-spacing="1.2" fill="#4b5b72">8 GHz</text>
      <g stroke="#1b2637" stroke-width="0.9">
        <path d="M460 158H714M460 196H714M460 234H714M460 272H714M460 310H714"/>
        <path d="M502 150V320M544 150V320M586 150V320M628 150V320M670 150V320"/>
      </g>
      <path d="M460 196 H714" stroke="#2c3a50" stroke-width="1" stroke-dasharray="3 4"/>
      <!-- measured ghost -->
      <path d="M460 262 C 500 262 512 252 534 226 C 552 206 566 200 580 224 C 600 258 612 296 644 302 L 714 304" fill="none" stroke="#c9772e" stroke-width="2" stroke-dasharray="6 5" opacity="0.8"/>
      <!-- simulated S21 -->
      <path d="M460 264 C 496 264 510 254 532 224 C 550 200 564 194 580 218 C 598 250 612 292 646 298 L 714 300" fill="none" stroke="#4cc2ff" stroke-width="2.6" opacity="0.4" filter="url(#cvBlurS)"/>
      <path d="M460 264 C 496 264 510 254 532 224 C 550 200 564 194 580 218 C 598 250 612 292 646 298 L 714 300" fill="none" stroke="url(#cvSig)" stroke-width="3" stroke-linecap="round"/>
      <!-- S11 -->
      <path d="M460 176 C 500 190 516 236 540 258 C 558 274 574 276 590 260 C 610 240 630 196 658 182 C 676 174 696 176 714 180" fill="none" stroke="#f0b429" stroke-width="2.2" opacity="0.9"/>
      <circle cx="582" cy="196" r="4.2" fill="#0b0f17" stroke="#4cc2ff" stroke-width="2"/>
      <text x="592" y="190" font-family="${MONO}" font-size="8" fill="#9adfff">S21</text>
      <text x="466" y="172" font-family="${MONO}" font-size="8" fill="#f0b429">S11</text>
      <text x="460" y="340" font-family="${MONO}" font-size="7.5" fill="#4b5b72">simulated</text>
      <line x1="510" y1="337" x2="530" y2="337" stroke="#4cc2ff" stroke-width="2.2"/>
      <text x="548" y="340" font-family="${MONO}" font-size="7.5" fill="#4b5b72">measured</text>
      <line x1="596" y1="337" x2="616" y2="337" stroke="#c9772e" stroke-width="2" stroke-dasharray="5 4"/>
      <text x="716" y="340" text-anchor="end" font-family="${MONO}" font-size="7.5" fill="#4b5b72">f →</text>
    </g>

    <!-- panel 2: structure -->
    <g transform="translate(0 12)">
      <rect x="438" y="386" width="296" height="246" rx="14" fill="url(#cvPanel)" stroke="#232d3e" stroke-width="1.2"/>
      <text x="458" y="414" font-family="${MONO}" font-size="8.5" letter-spacing="1.7" fill="#8193ab">02 / RADIATING STRUCTURE</text>
      <text x="716" y="414" text-anchor="end" font-family="${MONO}" font-size="8.5" letter-spacing="1.2" fill="#4b5b72">5.8 GHz</text>
      <!-- isometric board -->
      <g transform="translate(586 528) rotate(-17) skewX(10) scale(1 0.72)">
        <rect x="-112" y="-70" width="224" height="140" rx="10" fill="#0e241b" stroke="#2e5a45" stroke-width="2.4"/>
        <rect x="-102" y="-60" width="204" height="120" rx="6" fill="none" stroke="#3c7a5c" stroke-opacity="0.5" stroke-width="1"/>
        <g fill="url(#cvCu)" opacity="0.95">
          <rect x="-88" y="-52" width="58" height="44" rx="3"/>
          <rect x="-18" y="-52" width="58" height="44" rx="3"/>
          <rect x="-88" y="8" width="58" height="44" rx="3"/>
          <rect x="-18" y="8" width="58" height="44" rx="3"/>
        </g>
        <g fill="none" stroke="#f0b429" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" opacity="0.9">
          <path d="M-112 0 H-70 L-58 -30 H-30"/>
          <path d="M-70 0 H-58 L-58 30 H-30"/>
          <path d="M-30 -30 H12 V-30 L46 -30"/>
          <path d="M-30 30 H12 V30 L46 30"/>
          <path d="M46 -30 V30"/>
        </g>
        <circle cx="-112" cy="0" r="6" fill="#4cc2ff"/>
        <circle cx="-112" cy="0" r="12" fill="none" stroke="#4cc2ff" stroke-opacity="0.4" stroke-width="1.4"/>
      </g>
      <text x="460" y="610" font-family="${MONO}" font-size="7.6" fill="#8193ab">Copper geometry from the Gerber, not a redrawn model</text>
      <text x="460" y="622" font-family="${MONO}" font-size="7.6" fill="#4b5b72">corporate feed · 2 × 2 patches · FR-4 1.6 mm</text>
    </g>

    <!-- panel 3: far field -->
    <g transform="translate(0 12)">
      <rect x="438" y="636" width="296" height="300" rx="14" fill="url(#cvPanel)" stroke="#232d3e" stroke-width="1.2"/>
      <text x="458" y="664" font-family="${MONO}" font-size="8.5" letter-spacing="1.7" fill="#8193ab">03 / FAR FIELD</text>
      <text x="716" y="664" text-anchor="end" font-family="${MONO}" font-size="8.5" letter-spacing="1.2" fill="#4b5b72">E / H CUTS</text>
      <g transform="translate(586 798)">
        <g fill="none" stroke="#1e2a3c" stroke-width="1">
          <circle r="94"/><circle r="70"/><circle r="46"/><circle r="23"/>
          <path d="M-102 0H102M0 -102V102M-72 -72 72 72M-72 72 72 -72"/>
        </g>
        <!-- back lobe -->
        <path d="M0 0 C 20 24 22 58 7 84 C 0 96 -7 96 -14 84 C -28 58 -25 24 0 0Z" fill="#3a2a18" fill-opacity="0.85" stroke="#c9772e" stroke-width="2"/>
        <!-- main lobe -->
        <path d="M0 0 C 30 -10 56 -44 58 -80 C 52 -110 32 -124 6 -126 C -24 -128 -50 -110 -58 -82 C -62 -48 -32 -12 0 0Z" fill="url(#cvLobe)" stroke="#4cc2ff" stroke-width="2.2"/>
        <path d="M0 0 C 18 -10 33 -38 35 -68 C 30 -86 18 -96 4 -98 C -14 -98 -32 -84 -36 -66 C -38 -38 -18 -10 0 0Z" fill="#4cc2ff" fill-opacity="0.24" stroke="#9adfff" stroke-width="1.4"/>
        <!-- side lobes -->
        <path d="M0 0 C 30 -18 64 -32 92 -26 C 70 -12 36 -4 0 0Z" fill="#2f81f7" fill-opacity="0.28" stroke="#4cc2ff" stroke-width="1.4" stroke-opacity="0.7"/>
        <path d="M0 0 C -30 -18 -64 -32 -92 -26 C -70 -12 -36 -4 0 0Z" fill="#2f81f7" fill-opacity="0.28" stroke="#4cc2ff" stroke-width="1.4" stroke-opacity="0.7"/>
        <circle r="5" fill="#f0b429"/>
        <circle r="11" fill="none" stroke="#f0b429" stroke-opacity="0.45" stroke-width="1.3"/>
        <text x="64" y="-98" font-family="${MONO}" font-size="8" fill="#9adfff">E-plane</text>
        <text x="-96" y="58" font-family="${MONO}" font-size="8" fill="#f0b429">H-plane</text>
      </g>
      <text x="460" y="900" font-family="${MONO}" font-size="7.6" fill="#8193ab">directivity · gain · efficiency · HPBW · F/B</text>
      <text x="460" y="912" font-family="${MONO}" font-size="7.6" fill="#4b5b72">from the same cut-out, in the same tab</text>
    </g>
  </g>

  <!-- left fade for text legibility -->
  <rect x="0" y="0" width="470" height="1123" fill="url(#cvFadeL)"/>
  <rect x="0" y="940" width="794" height="183" fill="url(#cvFadeB)"/>
</svg>`;
}

/* ------------------------------- divider art ------------------------------- */
export function dividerArt(kind) {
  if (kind === 'filters') {
    return `<svg viewBox="0 0 420 760" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="dvCu" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f0b429"/><stop offset="1" stop-color="#c9772e"/></linearGradient>
        <linearGradient id="dvSig" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#2f81f7"/><stop offset="1" stop-color="#4cc2ff"/></linearGradient>
        <radialGradient id="dvGlow" cx="0.5" cy="0.35" r="0.75"><stop offset="0" stop-color="#2f81f7" stop-opacity="0.2"/><stop offset="1" stop-color="#2f81f7" stop-opacity="0"/></radialGradient>
        <filter id="dvB"><feGaussianBlur stdDeviation="5"/></filter>
      </defs>
      <rect width="420" height="760" fill="url(#dvGlow)"/>
      <!-- coupled-line geometry -->
      <g opacity="0.9" transform="translate(40 60) rotate(-4)">
        <g fill="url(#dvCu)" opacity="0.9">
          <rect x="0" y="0" width="340" height="16" rx="5"/>
          <rect x="0" y="30" width="340" height="16" rx="5"/>
          <rect x="0" y="76" width="300" height="16" rx="5"/>
          <rect x="40" y="106" width="300" height="16" rx="5"/>
        </g>
        <g fill="#0b0b0f">
          <rect x="0" y="18" width="340" height="10"/>
        </g>
        <g stroke="#4cc2ff" stroke-width="1.4" stroke-dasharray="5 5" opacity="0.7">
          <path d="M70 9v45M240 9v45M120 84v45M280 84v45"/>
        </g>
        <g font-family="${MONO}" font-size="9" fill="#8193ab" letter-spacing="1">
          <text x="0" y="152">COUPLED SECTIONS · FEED · GAP</text>
        </g>
      </g>
      <!-- response chart -->
      <g transform="translate(40 300)">
        <rect x="0" y="0" width="340" height="260" rx="12" fill="#0e131d" stroke="#232d3e"/>
        <g stroke="#1b2637" stroke-width="1">
          <path d="M20 50H320M20 100H320M20 150H320M20 200H320M90 24V230M160 24V230M230 24V230M300 24V230"/>
        </g>
        <path d="M20 150 C 70 150 90 140 120 104 C 142 78 162 70 186 98 C 212 130 236 208 274 218 L 320 220" stroke="#4cc2ff" stroke-width="3.4" stroke-linecap="round" opacity="0.35" filter="url(#dvB)"/>
        <path d="M20 150 C 70 150 90 140 120 104 C 142 78 162 70 186 98 C 212 130 236 208 274 218 L 320 220" stroke="url(#dvSig)" stroke-width="3" stroke-linecap="round"/>
        <path d="M20 62 C 70 80 100 150 140 170 C 170 184 190 176 214 150 C 244 116 270 80 320 70" stroke="#c9772e" stroke-width="2" stroke-dasharray="6 5" opacity="0.9"/>
        <circle cx="186" cy="98" r="5" fill="#0b0b0f" stroke="#4cc2ff" stroke-width="2"/>
        <line x1="186" y1="98" x2="186" y2="230" stroke="#4cc2ff" stroke-dasharray="3 4" opacity="0.5"/>
        <text x="20" y="34" font-family="${MONO}" font-size="8.5" letter-spacing="1.4" fill="#8193ab">S21 · S11 · MEASURED</text>
        <text x="320" y="244" text-anchor="end" font-family="${MONO}" font-size="8" fill="#4b5b72">frequency →</text>
      </g>
      <!-- small marker stats -->
      <g transform="translate(40 614)" font-family="${MONO}" font-size="9" fill="#8193ab" letter-spacing="1">
        <text x="0" y="0">f0 · IL · RL · −3 dB BW · STOPBAND</text>
        <text x="0" y="22" fill="#4b5b72">two boards · two measured benchmarks · one swapped label</text>
      </g>
    </svg>`;
  }
  return `<svg viewBox="0 0 420 760" fill="none" aria-hidden="true">
    <defs>
      <linearGradient id="dvCu2" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f0b429"/><stop offset="1" stop-color="#c9772e"/></linearGradient>
      <radialGradient id="dvLobe" cx="0.5" cy="0.35" r="0.75"><stop offset="0" stop-color="#4cc2ff" stop-opacity="0.8"/><stop offset="0.6" stop-color="#2f81f7" stop-opacity="0.35"/><stop offset="1" stop-color="#2f81f7" stop-opacity="0.04"/></radialGradient>
      <radialGradient id="dvGlow2" cx="0.5" cy="0.35" r="0.75"><stop offset="0" stop-color="#2f81f7" stop-opacity="0.22"/><stop offset="1" stop-color="#2f81f7" stop-opacity="0"/></radialGradient>
      <filter id="dvB2"><feGaussianBlur stdDeviation="6"/></filter>
    </defs>
    <rect width="420" height="760" fill="url(#dvGlow2)"/>
    <!-- polar far field -->
    <g transform="translate(210 190)">
      <g stroke="#1e2a3c" stroke-width="1">
        <circle r="150"/><circle r="112"/><circle r="74"/><circle r="36"/>
        <path d="M-160 0H160M0 -160V160M-113 -113 113 113M-113 113 113 -113"/>
      </g>
      <path d="M0 0 C 26 36 28 86 8 126 C 0 142 -10 142 -18 126 C -38 86 -32 36 0 0Z" fill="#3a2a18" fill-opacity="0.9" stroke="#c9772e" stroke-width="2.2"/>
      <path d="M0 0 C 40 -14 74 -58 76 -112 C 68 -150 40 -170 6 -172 C -32 -174 -66 -150 -74 -114 C -78 -66 -40 -16 0 0Z" fill="url(#dvLobe)" stroke="#4cc2ff" stroke-width="2.4"/>
      <path d="M0 0 C 26 -16 46 -50 48 -94 C 40 -118 24 -132 4 -134 C -18 -134 -42 -114 -48 -92 C -50 -52 -26 -16 0 0Z" fill="#4cc2ff" fill-opacity="0.28" stroke="#9adfff" stroke-width="1.6"/>
      <path d="M0 0 C 38 -24 88 -42 126 -36 C 94 -18 50 -4 0 0Z" fill="#2f81f7" fill-opacity="0.3" stroke="#4cc2ff" stroke-width="1.6" stroke-opacity="0.75"/>
      <path d="M0 0 C -38 -24 -88 -42 -126 -36 C -94 -18 -50 -4 0 0Z" fill="#2f81f7" fill-opacity="0.3" stroke="#4cc2ff" stroke-width="1.6" stroke-opacity="0.75"/>
      <circle r="5.5" fill="#f0b429"/>
      <circle r="12" fill="none" stroke="#f0b429" stroke-opacity="0.4" stroke-width="1.4"/>
      <text x="96" y="-150" font-family="${MONO}" font-size="9" fill="#9adfff" letter-spacing="1">E-PLANE</text>
      <text x="-140" y="120" font-family="${MONO}" font-size="9" fill="#f0b429" letter-spacing="1">H-PLANE</text>
    </g>
    <!-- patch array -->
    <g transform="translate(210 570) rotate(-15) skewX(8) scale(1 0.76)">
      <rect x="-150" y="-80" width="300" height="160" rx="12" fill="#0e241b" stroke="#2e5a45" stroke-width="2.4"/>
      <g fill="url(#dvCu2)" opacity="0.95">
        <rect x="-120" y="-58" width="74" height="52" rx="4"/><rect x="-26" y="-58" width="74" height="52" rx="4"/>
        <rect x="-120" y="10" width="74" height="52" rx="4"/><rect x="-26" y="10" width="74" height="52" rx="4"/>
      </g>
      <g fill="none" stroke="#f0b429" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round" opacity="0.9">
        <path d="M-150 0H-100L-80 -32H-50"/>
        <path d="M-100 0H-80V32H-50"/>
        <path d="M-50 -32H20V-32H60"/>
        <path d="M-50 32H20V32H60"/>
        <path d="M60 -32V32"/>
      </g>
      <circle cx="-150" cy="0" r="7" fill="#4cc2ff"/>
      <circle cx="-150" cy="0" r="14" fill="none" stroke="#4cc2ff" stroke-opacity="0.4" stroke-width="1.5"/>
    </g>
    <g transform="translate(40 690)" font-family="${MONO}" font-size="9" fill="#8193ab" letter-spacing="1">
      <text x="0" y="0">S11 · GAIN · DIRECTIVITY · EFFICIENCY · HPBW · F/B</text>
      <text x="0" y="22" fill="#4b5b72">four boards · three simulated benchmarks · one untested layout</text>
    </g>
  </svg>`;
}

/* ------------------------------- back art ------------------------------- */
export function backArt() {
  return `<svg class="back-art" viewBox="0 0 794 1123" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs>
      <pattern id="bkDots" width="18" height="18" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="0.75" fill="#222b3c"/></pattern>
      <radialGradient id="bkGlowB" cx="0.2" cy="0.12" r="0.65"><stop offset="0" stop-color="#2f81f7" stop-opacity="0.24"/><stop offset="1" stop-color="#2f81f7" stop-opacity="0"/></radialGradient>
      <radialGradient id="bkGlowC" cx="0.88" cy="0.9" r="0.6"><stop offset="0" stop-color="#c9772e" stop-opacity="0.22"/><stop offset="1" stop-color="#c9772e" stop-opacity="0"/></radialGradient>
      <linearGradient id="bkCu" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f0b429"/><stop offset="1" stop-color="#c9772e"/></linearGradient>
    </defs>
    <rect width="794" height="1123" fill="#08090d"/>
    <rect width="794" height="1123" fill="url(#bkDots)" opacity="0.5"/>
    <rect width="794" height="1123" fill="url(#bkGlowB)"/>
    <rect width="794" height="1123" fill="url(#bkGlowC)"/>
    <g fill="none" stroke="url(#bkCu)" stroke-linecap="round" stroke-linejoin="round" opacity="0.75">
      <path d="M430 980 H560 L620 920 H740" stroke-width="2.6" opacity="0.5"/>
      <path d="M470 1030 H610 L670 970 H760" stroke-width="1.8" opacity="0.36"/>
      <path d="M520 1080 H660 L710 1030 H780" stroke-width="2.2" opacity="0.3"/>
      <path d="M700 860 V920 L740 960" stroke-width="1.8" opacity="0.4"/>
      <path d="M400 1010 H450 L480 980" stroke-width="1.6" opacity="0.35"/>
    </g>
    <g fill="#f0b429" opacity="0.7">
      <circle cx="740" cy="920" r="4"/><circle cx="620" cy="920" r="3.4"/><circle cx="760" cy="970" r="3.4"/><circle cx="710" cy="1030" r="3.4"/><circle cx="740" cy="960" r="3"/>
    </g>
    <!-- faint far-field lobe bottom right -->
    <g transform="translate(640 850)" opacity="0.55">
      <g fill="none" stroke="#1e2a3c" stroke-width="1"><circle r="140"/><circle r="100"/><circle r="60"/><path d="M-150 0H150M0 -150V150"/></g>
      <path d="M0 0 C 36 -14 66 -54 68 -102 C 60 -136 34 -154 6 -156 C -30 -158 -60 -136 -68 -104 C -72 -60 -36 -16 0 0Z" fill="#2f81f7" fill-opacity="0.22" stroke="#4cc2ff" stroke-width="2"/>
      <path d="M0 0 C 26 32 28 78 8 112 C 0 126 -8 126 -16 112 C -34 78 -30 32 0 0Z" fill="#3a2a18" stroke="#c9772e" stroke-width="2"/>
    </g>
  </svg>`;
}
