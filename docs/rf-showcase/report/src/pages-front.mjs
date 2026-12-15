// Front matter and Part I: cover, foreword, contents, why, studio tour,
// three tutorial pages, two method pages.
import { esc, has, num, pct, sgn, joinParts } from './core.mjs';
import { mark, coverArt, icon } from './art.mjs';
import { phead, tocSide, claimsHtml } from './ui.mjs';
import { buildToc } from './core.mjs';

const U = '▸';

/* =============================== COVER =============================== */
export function coverSpec(ctx) {
  return {
    id: 'cover',
    kind: 'cover',
    verify: 'RF Showcase',
    toc: null,
    render: ({ numOf }) => {
      const pg = id => String(numOf.get(id) || '').padStart(2, '0');
      const m = ctx.meta || {};
      const pending = ctx.isSample;
      const inside = [
        ['01', 'Tutorial', 'Open a demo, draw the RF area, stack up, run 3D, export', 'tutorial-1'],
        ['02', 'Method', 'The 2D quasi-TEM cascade and the 3D FDTD mesh, and what they assume', 'how-1'],
        ['03', 'Field test', 'Two filters. Four antennas. Benchmarked, scored and explained.', 'scorecard'],
        ['04', 'Capability tour', 'Thirty-nine RF demo boards, thirty-four materials, and what else the Studio does', 'capability'],
      ].map(([n, t, d, id]) => `<div class="ci-row"><span class="ci-n">${n}</span><div class="ci-main"><span class="ci-t">${t}</span><span class="ci-d">${d}</span></div><span class="ci-p">p. ${pg(id)}</span></div>`).join('');
      return `<div class="cover-wrap">
        ${coverArt()}
        <div class="cover-content">
          <div class="cover-top">
            <div class="cover-brand">${mark(42)}<div><div class="word">CAMView</div><div class="sub">RF Simulation Studio</div></div></div>
            <div class="cover-edition">
              ${pending ? `<div><span class="sample"><span class="cdot"></span>Sample edition · results pending final run</span></div>` : `<div><span class="sample"><span class="cdot"></span>Final edition · all runs complete</span></div>`}
              Field report · tutorial · capability tour<br>
              ${esc(m.date || '2026-12-15')} · v${esc(m.version || '0.9.0')}
            </div>
          </div>
          <div class="cover-main">
            <div class="cover-copy">
              <div class="cover-kicker">CAMView RF Showcase · 2026</div>
              <h1 class="cover-title">Two filters.<br>Four antennas.<br><span class="l2">One browser tab.</span></h1>
              <p class="cover-deck">A field report, step-by-step tutorial and capability tour of CAMView's RF Simulation Studio.</p>
              <p class="cover-desc">Six open-source boards — two filters and four antennas — run from Gerber to S-parameters and far-field patterns without leaving the browser. Published and measured benchmarks stay attributed to their authors; every CAMView result carries its settings and checks.</p>
            </div>
          </div>
          <div class="cover-inside">
            <div class="ci-head"><span class="label" style="color:#f0b429">Inside this report</span><span class="label">${ctx.designs.length} designs · ${ctx.filters.length} filters · ${ctx.antennas.length} antennas</span></div>
            ${inside}
          </div>
          <div class="cover-stats">
            <div class="cstat"><div class="cs-n">10</div><div class="cs-l">designs<br>run &amp; compared</div></div>
            <div class="cstat"><div class="cs-n">5 + 5</div><div class="cs-l">filters &amp; antennas<br>one workflow</div></div>
            <div class="cstat"><div class="cs-n">34</div><div class="cs-l">substrate materials<br>in Stackup Studio</div></div>
            <div class="cstat"><div class="cs-n">2D + 3D</div><div class="cs-l">quasi-TEM + FDTD<br>bundled NobuRF</div></div>
            <div class="cstat"><div class="cs-n">0</div><div class="cs-l">uploads<br>everything local</div></div>
          </div>
          <div class="cover-foot">
            <div><b>CAMView RF Showcase</b> · ${esc(m.app_url || 'camview.erhancm.com')} · open source (AGPL-3.0)</div>
            <div class="cf-r"><b>${esc(m.branch || 'feat/rf-showcase')} · ${esc(m.commit || '—')}</b><br>${pending ? 'Sample edition — placeholders mark pending assets and runs' : 'Final edition — data, screenshots and verdicts complete'}</div>
          </div>
        </div>
      </div>`;
    },
  };
}

/* =============================== FOREWORD =============================== */
export function forewordSpec(ctx) {
  return {
    id: 'foreword',
    kind: 'light',
    footLeft: 'Foreword & executive summary',
    footRight: 'Opening',
    verify: 'The first RF question should not wait for the VNA',
    toc: { group: 'open', label: 'Foreword & executive summary', sub: 'Why this report exists, and what it is testing' },
    render: () => {
      const claims = claimsHtml(ctx);
      const m = ctx.meta || {};
      const pending = ctx.isSample;
      return `${phead({ kicker: 'Foreword · Executive summary', num: '00', right: pending ? 'Sample edition' : 'Final edition', dot: pending ? 'dot--amber' : '' })}
      <h1 class="title">The first RF question should not wait for the VNA.</h1>
      <p class="lead">Most RF questions arrive too late — after the board is ordered or comes back. CAMView's RF Simulation Studio moves the first honest answer into the browser tab where the Gerber already lives. This report shows how it works, tests it on six boards, and is candid about where it stops.</p>
      <div class="fw-grid">
        <div class="fw-left prose">
          <p>The Gerber already knows the copper. The stackup already knows the physics. What was missing is a way to ask the question without turning the board into a modelling project: draw a box around an RF structure, pick a laminate, place two ports, press run.</p>
          <p>This report is three things at once. A <strong>tutorial</strong>: three pages from the demo chooser to an exported Touchstone file. An <strong>explainer</strong>: two pages on what the 2D quasi-TEM cascade and the 3D FDTD solver compute, and where their assumptions stop. And a <strong>field test</strong>: six open-source boards — two filters and four antennas, from a pair of VNA-measured radial-stub low-pass filters to a 1420 MHz hydrogen-line patch — run through one workflow and compared with whatever truth exists.</p>
          <p>We are exact about which truth that is. A measured VNA file is treated differently from a published HFSS or CST model, and both differently from a design report or a layout that was never built. CAMView numbers appear only where a run produced them. ${pending ? 'In this sample edition the final runs are still pending; every cell that needs one says so, and every missing screenshot names the file it expects.' : 'Every CAMView number in these pages comes from a run recorded in the repository, with its stackup, ports, mesh and checks; the raw exports and plots travel with the report.'}</p>
          <div class="fw-sig"><span class="sig-line"></span><span>CAMView · ${esc(m.date || 'December 2026')} · ${esc(m.branch || 'feat/rf-showcase')} ${esc(m.commit || '')}</span></div>
        </div>
        <aside class="glance">
          <div class="g-sub">The report in one glance</div>
          <h3>Six boards. One workflow. No upload.</h3>
          <div class="g-list">
            <div class="g-row"><div class="g-k">Designed to test</div><div class="g-v">2 filters · 4 antennas<small>5–8 GHz filters; 1.42–5.8 GHz antennas</small></div></div>
            <div class="g-row"><div class="g-k">Benchmarks</div><div class="g-v">4 measured · 3 simulated · 1 untested<small>VNA Touchstone: LPF1.s2p, LPF2.s2p</small></div></div>
            <div class="g-row"><div class="g-k">Solvers</div><div class="g-v">2D quasi-TEM + 3D FDTD<small>NobuRF bundled; runs locally in the tab</small></div></div>
            <div class="g-row"><div class="g-k">Studio</div><div class="g-v">39 RF demos · 34 materials · 22 line types<small>9 views · far field · VNA overlay · exports</small></div></div>
            <div class="g-row"><div class="g-k">Read it three ways</div><div class="g-v">Tutorial p. 06 · Method p. 09 · Results p. 11<small>Capability tour p. 24 · checklist p. 23</small></div></div>
          </div>
          <p class="glance-foot"><b>Everything here was produced with CAMView's public build</b> (${esc(m.engine || 'NobuRF + 2D quasi-TEM')}) and printed from HTML/CSS with Chromium. Nothing left the machine.</p>
        </aside>
      </div>
      <div style="display:flex;align-items:baseline;justify-content:space-between;gap:4mm;margin:4mm 0 2.2mm">
        <h2 style="font-family:var(--display);font-size:13pt;font-weight:600;letter-spacing:-0.01em;margin:0;color:var(--ink)">Five questions this report answers</h2>
        <span class="label">${claims.verified}/${claims.total} verified${pending ? ' · evidence updates as runs land' : ''}</span>
      </div>
      <div class="claims">${claims.html}</div>
      <div class="read-strip" style="margin-top:3.6mm">
        <div class="read-item"><div class="ri-k">Track 01 · Tutorial</div><div class="ri-t">Pages 06–08</div><div class="ri-d">Open a demo, draw the RF area, stack up, place ports, run 3D, overlay a VNA file, export.</div></div>
        <div class="read-item"><div class="ri-k">Track 02 · Explainer</div><div class="ri-t">Pages 09–10</div><div class="ri-d">What the 2D cascade and the 3D FDTD mesh compute, how far field is derived, and what breaks.</div></div>
        <div class="read-item"><div class="ri-k">Track 03 · Field test</div><div class="ri-t">Pages 11–22</div><div class="ri-d">Six boards with benchmark, setup, result, verdict — plus the hurdles we fixed on the way.</div></div>
      </div>`;
    },
  };
}

/* =============================== CONTENTS =============================== */
export function tocSpec(ctx) {
  return {
    id: 'toc',
    kind: 'light',
    footLeft: 'Contents',
    footRight: 'How to read this report',
    verify: 'Contents',
    toc: null,
    render: ({ specs, numOf, groups }) => {
      const toc = buildToc(ctx, specs, numOf, groups, tocSide(ctx));
      return `${phead({ kicker: 'Contents', num: '00', right: `A4 · ${specs.length} pages · 3 tracks` })}
      <h1 class="title">Contents</h1>
      <p class="lead">Three ways through: the tutorial, the method, the field test — plus the capability tour and the field checklist. Page numbers match the printed footers.</p>
      <div class="toc-page">${toc}</div>`;
    },
  };
}

/* =============================== WHY =============================== */
export function whySpec(ctx) {
  return {
    id: 'why',
    kind: 'light',
    footLeft: 'Why verify RF in CAMView',
    footRight: 'Part I · The instrument',
    verify: 'Why verify RF in CAMView',
    toc: { group: 'I', label: 'Why verify RF in CAMView', sub: 'Five use cases, the gap in the toolbox, and the honest boundary' },
    render: () => `${phead({ kicker: 'Part I · The instrument', num: '01', right: 'Why this tool exists', dot: 'dot--blue' })}
      <h1 class="title">Why verify RF in CAMView</h1>
      <p class="lead">Not because a browser can replace an EM suite — because most RF questions deserve an answer in the time it takes to open the board.</p>
      <div class="why-grid">
        <div class="prose">
          <p>RF verification has a timing problem. The copper is fixed by the Gerber; the stackup was chosen months earlier; yet the first honest S-parameter usually arrives after fabrication. By then the cheap decisions are gone. A calculator can check a 50 Ω trace, and a full-wave suite can model almost anything — but the calculator does not know your copper, and the suite is a project of its own before the first idea is tested.</p>
          <p>CAMView starts where the data already is. The board is open in the browser: the same Gerber geometry, the same stackup, the same canvas you inspect copper on. Drawing an RF area is a selection, not a modelling project: every copper shape inside the box becomes metal, the box becomes the cut-out, and the stackup supplies the dielectrics. Two engines sit behind it — a fast 2D quasi-TEM cross-section for transmission lines and a 3D FDTD solver for anything that couples or radiates.</p>
          <p>The result is not a sign-off. It is a first look that arrives early enough to change the layout, pick the laminate, tune an inset, or decide whether the board is worth fabricating. Held to that standard — with the limits on page 10 in plain sight — a browser tab is a remarkably good place to ask the first RF question.</p>
          <p class="quote" style="margin-top:2.6mm">If the answer changes which board you order, the tool did its job.<span class="q-src">The standard this report applies</span></p>
        </div>
        <aside class="landscape">
          <div class="ls-title">The gap in the toolbox</div>
          <div class="ls-row"><div class="ls-name">EM suites<br>HFSS · CST · ADS</div><div class="ls-what">Full-wave 3D, connectors, optimisation, sign-off. A modelling project per board, with a licence to match.</div><div class="ls-cost">$$$<br>desktop</div></div>
          <div class="ls-row"><div class="ls-name">2D calculators<br>Polar · Saturn</div><div class="ls-what">Excellent impedance for a hand-entered cross-section. No Gerber, no coupling, no radiation.</div><div class="ls-cost">$–$$<br>separate</div></div>
          <div class="ls-row"><div class="ls-name">Planar solvers<br>Sonnet · Momentum</div><div class="ls-what">Strong for planar filters and coupling. Geometry is usually redrawn or exported first.</div><div class="ls-cost">$$$<br>desktop</div></div>
          <div class="ls-row ls-row--cam"><div class="ls-name">CAMView<br>RF Studio</div><div class="ls-what">The same Gerber and stackup; 2D cross-sections and 3D FDTD; far field, VNA overlay and exports in the browser tab.</div><div class="ls-cost">free<br>open source</div></div>
          <div class="ls-row"><div class="ls-name">What it is not</div><div class="ls-what">A connector, package, enclosure or EMC sign-off tool. The mesh and air box are browser-sized by design.</div><div class="ls-cost">see p. 10</div></div>
        </aside>
      </div>
      <div style="display:flex;align-items:baseline;justify-content:space-between;gap:4mm;margin:4mm 0 2.2mm">
        <h2 style="font-family:var(--display);font-size:13pt;font-weight:600;letter-spacing:-0.01em;margin:0;color:var(--ink)">Five use cases — and one more</h2>
        <span class="label">Where each one is demonstrated in this report</span>
      </div>
      <div class="usecases">
        <div class="usecase"><div class="u-ic">${icon('board', 18)}</div><div class="u-t">Pre-fab check</div><div class="u-d">Did the filter land on frequency? Does the patch match on the FR-4 you actually ordered? Run the Gerber before the fab.</div><div class="u-w">→ Part II &amp; III · pp. 12–21</div></div>
        <div class="usecase"><div class="u-ic">${icon('compare', 18)}</div><div class="u-t">Material comparison</div><div class="u-d">Two laminates, one layout: save both stackups, run each and compare f0, loss and match.</div><div class="u-w">→ Tutorial · p. 07</div></div>
        <div class="usecase"><div class="u-ic">${icon('antenna', 18)}</div><div class="u-t">Antenna tuning</div><div class="u-d">S11 says where it resonates; the far-field lobe says whether it radiates. Move the inset before a re-spin.</div><div class="u-w">→ Part III · pp. 16–21</div></div>
        <div class="usecase"><div class="u-ic">${icon('teach', 18)}</div><div class="u-t">Teaching</div><div class="u-d">Students watch fields, Smith charts and far-field lobes move as they edit a real Gerber — no licence server, no blank project.</div><div class="u-w">→ Tutorial · pp. 06–08</div></div>
        <div class="usecase"><div class="u-ic">${icon('doc', 18)}</div><div class="u-t">Design documentation</div><div class="u-d">Attach a stackup, setup, S-parameter file and lobe to a design review; the numbers come with their assumptions.</div><div class="u-w">→ Checklist · p. 23</div></div>
        <div class="usecase"><div class="u-ic">${icon('batch', 18)}</div><div class="u-t">Quick triage</div><div class="u-d">All nets in one sortable table: find impedance outliers and lossy runs before they become a re-spin.</div><div class="u-w">→ Capability · p. 24</div></div>
      </div>
      <div class="callout callout--warn" style="margin-top:3.2mm">
        <div class="co-ic">!</div>
        <div><b>The honest boundary.</b> CAMView is a first-pass instrument and a teaching bench, not a fab sign-off. It does not model connectors, IC packages, enclosure resonances or EMC; the 3D solver runs on a browser-sized mesh; the 2D solver is quasi-TEM by construction. Every verdict in this report is a statement about <b>the model against a stated benchmark</b> — not a guarantee about a fabricated board.</div>
      </div>`,
  };
}

/* =============================== STUDIO TOUR =============================== */
export function studioSpec(ctx) {
  return {
    id: 'studio',
    kind: 'light',
    footLeft: 'The RF Simulation Studio',
    footRight: 'Part I · The instrument',
    verify: 'Inside the RF Simulation Studio',
    toc: { group: 'I', label: 'Inside the RF Simulation Studio', sub: 'Setup, nine views, live insight and the six-move workflow' },
    render: () => {
      const hero = ctx.visualShot('studio_hero', {
        tag: 'STUDIO OVERVIEW',
        caption: 'The Studio over the board: setup on the left, nine views in the middle, live verdict and calculator on the right.',
        ratio: '21x8',
      });
      const item = (i, name, desc) => `<div class="an-item"><div class="an-top"><span class="an-b">${String(i).padStart(2, '0')}</span><span class="an-name">${name}</span></div><span class="an-desc">${desc}</span></div>`;
      const left = [
        ['Target &amp; isolation', 'RF area picker, cut-out isolation, target badge.'],
        ['Stackup', 'Fab and build presets; opens Stackup Studio.'],
        ['Transmission line', 'Auto-detected type with reasons; force or edit it.'],
        ['Sweep &amp; model', 'Port Z, target Z, band, points, roughness, temperature, de-embed.'],
        ['Ports', 'P1/P2 coordinates, layer, reference, Z; Pick… or auto.'],
        ['3D full-wave setup', 'Solver, mesh, air box, excitation, decay, cuts, far field.'],
      ].map(([t, d], i) => item(i + 1, t, d)).join('');
      const views = ['Overview', 'Fields', 'S-parameters', 'Reflection', 'Loss &amp; delay', 'Waveguide', 'Radiation', 'Tables', '3D full-wave'];
      const vtags = views.map((v, i) => `<span class="vtag${i === views.length - 1 ? ' vtag--on' : ''}">${v}</span>`).join('');
      const right = [
        ['Verdict', 'PASS / REVIEW from model checks and the validity envelope.'],
        ['Key figures', 'Z0, insertion loss, return loss, path length, Zdiff.'],
        ['Stackup preview', 'The actual dielectric stack used by both solvers.'],
        ['RF calculator', 'VSWR ↔ return loss, width for Z0, guided wavelength.'],
        ['Actions', 'Classic report…, All nets…, exports: .s2p, HTML, PNG.'],
      ].map(([t, d], i) => item(i + 1, t, d)).join('');
      const moves = [
        ['01', 'Open a board', 'Import a demo or your own Gerber set.', 'Import design…'],
        ['02', 'Draw the RF area', 'Drag a box around the structure and its ground.', 'RF simulation ▸ RF area…'],
        ['03', 'Stack it up', 'Pick a laminate or build one in Stackup Studio.', 'Stackup Studio…'],
        ['04', 'Ports &amp; mesh', 'P1/P2 (P1 only), cell, air box, far field.', 'Ports · 3D setup'],
        ['05', 'Run the solve', '3D full-wave, GPU or CPU, locally in the tab.', 'Run 3D solve'],
        ['06', 'Read &amp; export', 'Metrics, overlay, far field, Touchstone, PNG.', 'Results ▸ export'],
      ].map(([n, t, d, ui]) => `<div class="move"><div class="m-n">${n}</div><div class="m-t">${t}</div><div class="m-d">${d}</div><div class="m-ui">${ui}</div></div>`).join('');
      return `${phead({ kicker: 'Part I · The instrument', num: '02', right: 'The workbench', dot: 'dot--blue' })}
      <h1 class="title">Inside the RF Simulation Studio</h1>
      <p class="lead">One window replaces the scattered setup and results dialogs: physics on the left, nine ways to look in the middle, and a live verdict with its own calculator on the right. The board stays open behind it.</p>
      <div class="tour-hero">${hero}</div>
      <div class="anatomy">
        <div class="an-col">
          <div class="an-head"><span class="an-t">Left · set up the physics</span><span class="an-c">6 blocks</span></div>
          <div class="an-list">${left}</div>
        </div>
        <div class="an-col">
          <div class="an-head"><span class="an-t">Middle · nine ways to look</span><span class="an-c">1 result</span></div>
          <div class="an-views" style="margin-bottom:1.4mm">${vtags}</div>
          <p class="copy" style="font-size:7.2pt;line-height:1.42">Every tab reads the same solve: <b>Overview</b> (verdict, cross-section), <b>Fields</b> (|E|, Ex, Ey, potential, equipotentials), <b>S-parameters</b> and <b>Reflection</b> (Smith, polar S11, TDR), <b>Loss &amp; delay</b>, <b>Waveguide</b>, <b>Radiation</b> (3D lobe, polar cuts, beam metrics), <b>Tables</b>, and <b>3D full-wave</b> — the FDTD solve with its field and current views.</p>
          <div class="callout callout--blue" style="margin-top:1.8mm;padding:2mm 2.4mm;font-size:7.1pt"><div class="co-ic">i</div><div>On an <b>RF area</b> target the 2D path is disabled: a coupled-line filter or patch is not a single line. The answer comes from the 3D full-wave tab, with <b>Radiation</b> and <b>filter metrics</b> alongside.</div></div>
        </div>
        <div class="an-col">
          <div class="an-head"><span class="an-t">Right · read, decide, export</span><span class="an-c">live</span></div>
          <div class="an-list">${right}</div>
          <div class="callout callout--dark" style="margin-top:1.8mm;padding:2mm 2.4mm;font-size:7.1pt"><div class="co-ic">↧</div><div><b>Exports that travel.</b> Touchstone <code>.s2p</code> or <code>.s1p</code>, S/Z CSV, field-map CSV, far-field CSV, PNG of the 3D view or chart, and a self-contained HTML report.</div></div>
        </div>
      </div>
      <div class="moves" style="margin-top:3.2mm">${moves}</div>
      <div class="callout callout--plain" style="margin-top:2.4mm;padding:1.8mm 2.8mm;font-size:7.2pt"><div class="co-ic">↺</div><div><b>Nothing is uploaded and nothing is installed.</b> Geometry, 2D solves and the NobuRF FDTD mesh all run in this browser tab; the only network request is the page itself — which is why the browser mesh cap (page 10) is a real design constraint.</div></div>`;
    },
  };
}

/* =============================== TUTORIAL HELPERS =============================== */
function step(n, title, body, { path = [], see = '', alt = false } = {}) {
  const pathHtml = path.length ? `<span class="ui-path">${path.map(esc).join(`<span class="sep">${U}</span>`)}</span>` : '';
  const seeHtml = see ? `<div class="step-see"><span class="see-k">You should see</span><span>${see}</span></div>` : '';
  return `<div class="step${alt ? ' step--alt' : ''}">
    <div class="step-n">${n}</div>
    <div class="step-body">
      <div class="step-head"><div class="step-t">${title}</div>${pathHtml}</div>
      <div class="step-d">${body}</div>${seeHtml}
    </div>
  </div>`;
}
function tutCheck(title, body) {
  return `<div class="tut-check"><div class="ck-ic">✓</div><div><div class="ck-t">${title}</div><div class="ck-d">${body}</div></div></div>`;
}
function tutTip(title, paras) {
  return `<div class="tut-tip"><div class="tt-k">${title}</div>${paras.map(p => `<p>${p}</p>`).join('')}</div>`;
}

/* =============================== TUTORIAL 1 =============================== */
export function tutorial1Spec(ctx) {
  return {
    id: 'tutorial-1',
    kind: 'light',
    footLeft: 'Tutorial 1 · Open, target, isolate',
    footRight: 'Part I · Tutorial',
    verify: 'Tutorial 1 — Open, target, isolate',
    toc: { group: 'I', label: 'Tutorial 1 — Open, target, isolate', sub: 'Demo chooser → RF simulation tab → RF area → stackup' },
    render: () => {
      const s1 = ctx.visualShot('tutorial_demo', { tag: 'DEMO CHOOSER', caption: 'The chooser: six general demos and the Filters &amp; antennas section with 39 copper-only RF boards.', ratio: '16x10' });
      const s2 = ctx.visualShot('tutorial_area', { tag: 'BOARD · RF AREA', caption: 'An RF area drawn around a coupled-line filter; only the copper inside the box becomes the model.', ratio: '16x10' });
      return `${phead({ kicker: 'Tutorial · 1 of 3', num: '03', right: 'From Gerber to RF area', dot: 'dot--blue' })}
      <h1 class="title">Tutorial 1 — Open, target, isolate</h1>
      <p class="lead">From a Gerber on disk to an RF area the solver can mesh. Everything on this page happens before a single field is solved — and it is where most bad results are actually born.</p>
      <div class="tut-layout">
        <div class="steps">
          ${step(1, 'Open a board', 'Use <code>Import design…</code> from the ribbon or the welcome screen. The dialog lists six general demos and a <b>Filters &amp; antennas</b> section with 39 copper-only RF boards (4 filters, 35 antennas); each card carries its characteristics, licence and source. Pick one of the six boards in this report, or select your own Gerber/Excellon folder, zip or ODB++ archive.', { path: ['Import design…', 'Filters & antennas'], see: 'the board draws on the dark canvas and its layers and nets are listed in the left panel.' })}
          ${step(2, 'Open the RF Simulation Studio', 'Switch to the <b>RF simulation</b> ribbon tab and press <b>Simulate…</b>. The full-window Studio opens over the board, with the board still visible behind it. A trace or net selected on the board becomes the target automatically; the same command is on the trace context menu.', { path: ['RF simulation', 'Simulate…'], see: 'the Studio header with the target selector, the left setup rail and the nine result views.' })}
          ${step(3, 'Draw the RF area', 'For a filter or antenna, the target is a region, not a net. Press <b>RF area…</b> in the ribbon (or <b>Draw RF area…</b> inside Target &amp; isolation) and drag a box around the structure and its ground return. <b>Every copper shape inside the box becomes metal</b> — including floating strips and pours — clipped to the box; negative copper is skipped and reported. The box is also the board cut-out. For an antenna, include the whole ground plane: it is part of the radiator.', { path: ['Simulate', 'RF area…'], see: 'the target badge reads <b>RF area</b> with the box size in millimetres; the 2D path solve is disabled and the 3D full-wave tab becomes the answer.' })}
          ${step(4, 'Pick the stackup', 'Under <b>Stackup</b>, choose <b>Fab → RF laminates</b> and a <b>Build</b> — RO4003C 0.813 mm, RO4350B 0.762 mm or 0.254 mm, FR-4 1.6 mm. A one-copper Gerber (a common microstrip filter made for an external ground) defaults to the RF laminates and maps its layer to L1 over a generated L2 ground. The laminate row shows the material and total thickness.', { path: ['Stackup', 'Fab', 'Build'], see: 'the build name and laminate summary; L2 appears as the reference plane. If the thickness is wrong, the frequency will be wrong — see step 5.' })}
        </div>
        <aside class="tut-side">
          ${s1}
          ${s2}
          ${tutTip('If the RF area is wrong', [
            'A box that cuts through a copper shape clips it. Leave a small margin around the structure and its ground; do not include connectors or unrelated nets.',
            'Floating islands are intentional in coupled-line filters — they are exported as metal. Negative copper is reported and skipped, not subtracted.',
            'To cover the whole board, drag from corner to corner. For a 100 × 72 mm patch this is the right choice: the ground is half the antenna.',
          ])}
        </aside>
      </div>
      ${tutCheck('Checkpoint 1', 'The target says <b>RF area</b> with a plausible box size, the stackup matches the board you are modelling, and the structure and its ground are inside the box. Nothing has been solved yet — and the setup is already most of the result.')}`;
    },
  };
}

/* =============================== TUTORIAL 2 =============================== */
export function tutorial2Spec(ctx) {
  return {
    id: 'tutorial-2',
    kind: 'light',
    footLeft: 'Tutorial 2 · Stack up, place ports, size the mesh',
    footRight: 'Part I · Tutorial',
    verify: 'Tutorial 2 — Stack up, place ports, size the mesh',
    toc: { group: 'I', label: 'Tutorial 2 — Stack up, place ports, size the mesh', sub: 'Stackup Studio → P1/P2 → 3D box → the 6 M-cell budget' },
    render: () => {
      const s1 = ctx.visualShot('tutorial_stackup', { tag: 'STACKUP STUDIO', caption: 'Stackup Studio: 34 substrates, per-layer thickness, Dk and Df, symmetry check and a 50 Ω width solver.', ratio: '16x10' });
      const s2 = ctx.visualShot('tutorial_setup', { tag: 'PORTS · 3D SETUP', caption: 'Ports and the 3D full-wave setup: mesh cell, air box, excitation, decay, cuts and far field.', ratio: '16x10' });
      return `${phead({ kicker: 'Tutorial · 2 of 3', num: '04', right: 'The model is decided here', dot: 'dot--blue' })}
      <h1 class="title">Tutorial 2 — Stack up, place ports, size the mesh</h1>
      <p class="lead">Material, reference plane, port positions, cell size and air box — these five choices decide whether the run is physics or decoration. They take about two minutes.</p>
      <div class="tut-layout">
        <div class="steps">
          ${step(5, 'Refine the stackup in Stackup Studio', 'Open <b>Stackup Studio…</b> when the presets are not your board. Search or filter the <b>34-material library</b> (FR-4 families, Isola, Panasonic Megtron, Rogers RO4003C/RO4350B/RO3003, RT/duroid, Taconic, Arlon, Nelco, polyimide, BT and PTFE), then <b>Build from material</b>, set copper count and finished thickness, edit per-layer thickness, Dk and Df, add dielectrics or copper, and <b>Make symmetric</b>. The impedance solver finds the trace width for a target Z0 on a chosen layer (microstrip, stripline or grounded CPW). <b>Apply to RF studio</b> makes it the stack for both solvers.', { path: ['Stackup Studio…', 'Material library', 'Apply to RF studio'], see: 'the stackup preview, Dk/Df table and symmetric check; the Studio laminate row now reads <b>Custom — …</b>.' })}
          ${step(6, 'Check the ports — and turn P2 off for antennas', 'With an RF area, P1 is suggested on the left-most signal copper island and P2 on the right-most, each inset 0.25 mm into the copper. For a <b>one-port antenna, untick P2</b>; P1 alone is a complete 1-port problem. Use <b>Pick…</b> to snap a port to a copper edge, then check Layer, Ref (reference plane) and Z (50 Ω). A port must sit on signal copper over a reference plane — never on the ground pour or a stray launch pad. If auto-placement gets it wrong, move it by hand; the coordinates are editable.', { path: ['Ports', 'Pick…', 'P2 on/off'], see: 'P1/P2 coordinates in mm, the signal layer, the reference layer, and P2 either on or off. For trace targets, <b>Auto from path</b> resets both.' })}
          ${step(7, 'Set the 3D full-wave box', 'In <b>3D full-wave setup</b>: solver (<b>GPU else CPU</b> or CPU only), <b>Mesh</b> cell in mm, <b>Air XY / below / above</b> in cells, <b>Mesh check</b> (off, finer mesh, two refinements), <b>Excitation</b> (all ports, or <b>P1 only</b> for S11/S21 — S12 = S21 by reciprocity, S22 is unavailable, and the run is faster), <b>Energy decay</b> (default 40 dB) and <b>Max steps</b> (default 20 000), optional <b>Record 3D field cuts</b>, and <b>Far field pattern &amp; gain</b>. Far field needs at least 4 air cells on every side; the default box is 6 / 12 / 20. Leave the far-field frequency empty to use the band top, or set the frequency you care about.', { path: ['3D full-wave setup', 'Mesh', 'Far field'], see: 'a live line under the setup: <b>Mesh about N M cells (nx × ny × nz) at 0.15 mm</b>, plus any auto-narrowing or feature warning.' })}
          ${step(8, 'Read the mesh estimate before you run', 'The Studio estimates the grid from the cut-out and air box. Above <b>1 M cells</b> it warns that the solve will be long; above <b>6 M cells</b> it refuses with guidance to shorten the target or coarsen the cell. The builder narrows the cell automatically to about 1.5× the smallest copper gap (rounded to the grid) and warns when the cell is still too coarse for a feature. Filters do not need far field: trimming air to 4 / 8 / 12 often turns a 7 M-cell box into a comfortable 3 M-cell one. Large antennas may need 0.4–0.6 mm cells; small 5.8 GHz patches can afford 0.2 mm.', { see: 'the estimate turns amber above 1 M cells; warnings name the narrowed cell, the gap or the feature that drives it.' })}
        </div>
        <aside class="tut-side">
          ${s1}
          ${s2}
          ${tutTip('Ports: the three rules', [
            '<b>Signal copper, not reference.</b> A port landing on the ground plane turns the problem into a short circuit.',
            '<b>One port per conductor end.</b> Filters use P1 and P2; patches and Vivaldi flares are one-port: P1 on, P2 off.',
            '<b>Look at the coordinates.</b> Auto-placement is a suggestion. If a port sits on a launch pad or a via, Pick… on the real copper edge.',
          ])}
        </aside>
      </div>
      ${tutCheck('Checkpoint 2', 'Ports are on signal copper with a reference plane below; P2 is off for antennas; the mesh estimate is under 6 M cells; far field is ticked (with a frequency) for antennas and off for filters. The stackup matches the laminate you actually want to claim.')}`;
    },
  };
}

/* =============================== TUTORIAL 3 =============================== */
export function tutorial3Spec(ctx) {
  return {
    id: 'tutorial-3',
    kind: 'light',
    footLeft: 'Tutorial 3 · Run, read, compare, export',
    footRight: 'Part I · Tutorial',
    verify: 'Tutorial 3 — Run, read, compare, export',
    toc: { group: 'I', label: 'Tutorial 3 — Run, read, compare, export', sub: 'Run 3D solve → read the cards → overlay a VNA file → export' },
    render: () => {
      const s1 = ctx.visualShot('tutorial_results', { tag: 'RESULT · METRICS', caption: 'A finished 3D result: solver and mesh cards, the 3D view with a field overlay, S-parameters, Smith, Zin and the filter metrics.', ratio: '16x10' });
      const s2 = ctx.visualShot('tutorial_farfield', { tag: 'FAR FIELD', caption: 'The Radiation tab: 3D far-field lobe, E/H polar cuts, and the far-field facts panel.', ratio: '16x10' });
      return `${phead({ kicker: 'Tutorial · 3 of 3', num: '05', right: 'Press run, then check the physics', dot: 'dot--blue' })}
      <h1 class="title">Tutorial 3 — Run, read, compare, export</h1>
      <p class="lead">Press the button; then check the physics before you believe the picture. A pass is not a pretty lobe — it is a result that agrees with a benchmark and knows its own mesh.</p>
      <div class="tut-layout">
        <div class="steps">
          ${step(9, 'Run the 3D solve', 'Open the <b>3D full-wave</b> tab and press <b>Run 3D solve</b>. The progress bar names the solver and grid (nx × ny × nz), then the FDTD step count and the energy decay against its target (40 dB by default). <b>Stop</b> cancels; <b>Mesh check</b> re-runs on one or two finer meshes to estimate the mesh error. For a two-port filter run with <b>P1-only excitation</b>, S11 and S21 are measured, S12 = S21 by reciprocity, and S22 is not reported. Keep the tab open: it runs locally on GPU or CPU, and the first GPU run compiles kernels.', { path: ['3D full-wave', 'Run 3D solve'], see: 'a progress bar with solver, grid size, step/max and decay; then result cards for solver and solve time, mesh cells, ports excited and solver checks.' })}
          ${step(10, 'Read the result, not just the picture', 'The 3D view can show the board, <b>Ez in the substrate</b>, <b>current on copper</b> or a <b>cut through the box</b>; pick a frequency and phase, play the signed field, or save the view as PNG. The charts give |S11|/|S21|, a Smith chart and Zin. <b>Filter metrics</b> reports f0, −3 dB bandwidth, insertion loss at f0 and return loss (including the worst in-band value). <b>Far field</b> — when requested — adds the 3D lobe, E/H polar cuts and facts: peak directivity, peak gain, realized gain, radiation efficiency, HPBW E/H, front-to-back, cross-polar and field at 3 m / 10 m.', { path: ['3D full-wave', 'Filter metrics', 'Far field'], see: 'cards you can quote; the solver checks list and warnings; a mesh cell count and solve time to record with the result.' })}
          ${step(11, 'Overlay the measured Touchstone', 'In the filter-metrics row, use <b>Overlay measured Touchstone</b> and pick a <code>.s1p</code>, <code>.s2p</code> or <code>.txt</code> file. CAMView parses RI, MA and DB Touchstone data, interpolates the measured magnitude onto the simulated grid, draws it over S11/S21, and reports <b>S21 RMS and max error</b> (with the frequency) and the <b>passband shift</b>. Points outside the measured span are skipped; phase and group delay are not compared. For a low-pass filter, read the −3 dB cut-off from the curve: the bandpass “f0” card peaks at the start of the sweep.', { path: ['Filter metrics', 'Overlay measured Touchstone'], see: 'the measured trace over the simulated one, a read-out like <i>S21 RMS … dB, max … dB at … GHz</i>, and the file name beside the control.' })}
          ${step(12, 'Export and keep the evidence', 'Download the result in a form someone else can check: <b>Download 3D .s2p</b> (or <b>.s1p</b> for a one-port antenna), <b>CSV</b>, <b>fields CSV</b>, <b>far-field CSV</b>, and a PNG of the 3D view. The Studio top bar adds <b>.s2p</b>, an <b>HTML</b> report and a <b>PNG</b> of the current view; the classic dialog adds print-to-PDF. Write down the stackup, ports, sweep, mesh, air box and far-field frequency with the file — Appendix A is the list we kept.', { path: ['Download 3D .s2p', 'CSV', 'far-field CSV'], see: 'files named after the project and the export type; the HTML report reproduces the current result outside the app.' })}
        </div>
        <aside class="tut-side">
          ${s1}
          ${s2}
          ${tutTip('Three ways a run lies to you', [
            '<b>A coarse mesh.</b> If the cell is wider than the coupling gap, the filter will look like a different filter. Check the auto-narrow warning and run a finer mesh.',
            '<b>A wrong port.</b> A port on the ground plane, or 1 mm off the feed, changes S11 more than the design does. Look at the 3D view: the port marker should sit on the signal copper.',
            '<b>A benchmark mismatch.</b> A measured board includes connectors, solder and milling tolerance; a simulation does not. Compare trends and passbands first, then absolute numbers.',
          ])}
        </aside>
      </div>
      ${tutCheck('Checkpoint 3', 'A result with solver checks, a quoted mesh and solve time, a benchmark comparison (measured file, published model or design report), and an export plus screenshot that a colleague could reproduce. If the run disagrees with the benchmark, the chapter still has a job: say why.')}`;
    },
  };
}

/* =============================== HOW IT WORKS I =============================== */
export function how1Spec(ctx) {
  return {
    id: 'how-1',
    kind: 'light',
    footLeft: 'How it works I · Two solvers',
    footRight: 'Part I · The instrument',
    verify: 'How it works I — Two solvers, one setup',
    toc: { group: 'I', label: 'How it works I — Two solvers, one setup', sub: '2D quasi-TEM cross-sections and 3D FDTD on the same Gerber geometry' },
    render: () => {
      const shared = [
        ['01', 'Gerber copper', 'polygons, pours, drills, outline'],
        ['02', 'Stackup', 'thickness, εr, tanδ, copper weight, mask'],
        ['03', 'Target', 'RF area, ports, reference planes, sweep'],
        ['04', 'Options', 'cell, air box, decay, far-field frequency'],
      ].map(([n, t, d]) => `<div class="sh-item"><span class="sh-n">${n}</span><div><b>${t}</b><small>${d}</small></div></div>`).join('');
      return `${phead({ kicker: 'Part I · Method', num: '06', right: 'Under the hood', dot: 'dot--blue' })}
      <h1 class="title">How it works I — Two solvers, one setup</h1>
      <p class="lead">Two different engines sit behind the same Gerber geometry, stackup and port list. Knowing which one answers your question — and what it cannot see — is most of the skill.</p>
      <div class="shared-bar"><span class="sh-l">Shared inputs</span><div class="sh-items">${shared}</div></div>
      <div class="how-grid" style="margin-top:3.6mm">
        <div class="how-col">
          <h2>2D — the transmission-line path <span class="hc-tag">Quasi-TEM · milliseconds</span></h2>
          <div class="hc-sub">For traces, coupled pairs, vias and launches on a routed net</div>
          <div class="numlist">
            <div class="nl-item"><span class="nl-n">1</span><div class="nl-t"><b>Path extraction.</b> The routed net or selected trace becomes an ordered polyline per layer, with widths — from the same copper connectivity used for the board.</div></div>
            <div class="nl-item"><span class="nl-n">2</span><div class="nl-t"><b>Cross-section.</b> Each unique (layer, width, gap, copper) combination builds a 2D stack: substrate, copper, solder mask, coplanar grounds. 22 line topologies are catalogued and the likely one is detected — and can be forced.</div></div>
            <div class="nl-item"><span class="nl-n">3</span><div class="nl-t"><b>Laplace solve.</b> A finite-difference field solve on a graded grid gives C′ with the real dielectrics and C′<sub>air</sub> with εr = 1. Quasi-TEM then fixes L′, Z0, εeff and velocity.</div></div>
            <div class="nl-item"><span class="nl-n">4</span><div class="nl-t"><b>Loss &amp; dispersion.</b> R(f) combines DC resistance, skin effect and Hammerstad roughness; G(f) = ωC′tanδ; wideband Debye dispersion fits the published εr/tanδ. Temperature and de-embed are model inputs.</div></div>
            <div class="nl-item"><span class="nl-n">5</span><div class="nl-t"><b>Cascade.</b> Bends, width steps, pads and via pi-models (barrel, pad, stub) are cascaded as ABCD matrices per segment. The result becomes S-parameters, TDR (from S11) and group delay.</div></div>
          </div>
          <div class="formula">
            <div class="f-head">Quasi-TEM identities</div>
            <div class="f-row"><div class="f-eq">L′ = μ₀ε₀ / C′<sub>air</sub></div><div class="f-l">inductance per length</div></div>
            <div class="f-row"><div class="f-eq">Z₀ = √(L′ / C′)</div><div class="f-l">characteristic impedance</div></div>
            <div class="f-row"><div class="f-eq">ε<em>eff</em> = C′ / C′<sub>air</sub></div><div class="f-l">effective permittivity</div></div>
            <div class="f-row"><div class="f-eq">v = 1 / √(L′C′)</div><div class="f-l">phase velocity</div></div>
          </div>
          <div class="callout callout--plain" style="padding:2.2mm 2.8mm;font-size:7.4pt"><div class="co-ic">✓</div><div><b>Where it is strong:</b> controlled impedance, insertion loss and group delay on real routed copper, TDR discontinuities, coupled-pair Zdiff/NEXT. The solver matches Hammerstad–Jensen within ~2% and the fab check points within 2–5%; a cross-section costs roughly 0.5–1.5 s and is cached per (layer, width). It does <b>not</b> see radiation, cavity modes, or a filter made of floating strips.</div></div>
        </div>
        <div class="how-col">
          <h2>3D — the full-wave cut-out <span class="hc-tag">FDTD · NobuRF</span></h2>
          <div class="hc-sub">For filters, antennas, coupling and anything that radiates</div>
          <div class="numlist">
            <div class="nl-item"><span class="nl-n">1</span><div class="nl-t"><b>Project from copper.</b> The RF area (or trace) exports a NobuRF project: every copper shape inside the box — floating islands and pours included — clipped to the cut-out, mapped onto the stackup’s copper layers, with design copper on adjacent layers added as ground.</div></div>
            <div class="nl-item"><span class="nl-n">2</span><div class="nl-t"><b>Materials &amp; ports.</b> Dielectrics carry εr and tanδ per layer; copper carries its thickness. Lumped 50 Ω ports sit between signal copper and the reference plane; P2 can be disabled for a one-port antenna.</div></div>
            <div class="nl-item"><span class="nl-n">3</span><div class="nl-t"><b>Mesh.</b> The box is gridded at the chosen cell; PML boundaries are 8 cells thick and air margins sit outside. The builder auto-narrows the cell to ~1.5× the smallest copper gap (snapped to the grid, at least 2 cells across the dielectric) and turns on conformal copper for region exports.</div></div>
            <div class="nl-item"><span class="nl-n">4</span><div class="nl-t"><b>Time stepping.</b> FDTD steps until the energy has decayed by the target (40 dB default) or the step cap (20 000 default). <b>Excitation</b> runs all ports for a full S matrix or P1 only for a faster S11/S21 check (S12 = S21 by reciprocity; S22 unavailable). <b>Mesh check</b> repeats the solve on one or two finer meshes to estimate the discretisation error.</div></div>
            <div class="nl-item"><span class="nl-n">5</span><div class="nl-t"><b>Outputs.</b> S-parameters and Zin, Ez/current maps and optional full field cuts, and — if requested — far-field E/H plane cuts used for the radiation views and filter/antenna metrics.</div></div>
          </div>
          <div class="formula">
            <div class="f-head">Project facts the sidebar sets</div>
            <div class="f-row"><div class="f-eq">Mesh cell · 0.02–5 mm, auto-narrowed to gaps</div><div class="f-l">budget</div></div>
            <div class="f-row"><div class="f-eq">PML 8 cells · air 6 / 12 / 20 (xy / below / above)</div><div class="f-l">boundary</div></div>
            <div class="f-row"><div class="f-eq">Stop: energy decay 40 dB · max 20 000 steps</div><div class="f-l">termination</div></div>
            <div class="f-row"><div class="f-eq">6 000 000 cells hard cap · 1 000 000 warn</div><div class="f-l">browser limit</div></div>
          </div>
          <div class="callout callout--blue" style="padding:2.2mm 2.8mm;font-size:7.4pt"><div class="co-ic">!</div><div><b>Where it is strong:</b> coupled-line filters, patches, arrays, Vivaldi flares, via and launch effects, fields and far field — on a cut-out small enough to mesh. <b>Where it stops:</b> the browser cell budget; connectors and enclosures; and any feature finer than the mesh (surface roughness, thin plating). See the assumptions on the next page.</div></div>
        </div>
      </div>
      <div class="callout callout--dark" style="margin-top:3mm;padding:2.3mm 2.8mm;font-size:7.5pt"><div class="co-ic">≈</div><div><b>Same geometry, two resolutions of truth.</b> The 2D solver is fast because it reduces the problem to a cross-section; the 3D solver is honest because it refuses to. When both are available on a trace, comparing them is a cheap sanity check: they should agree on impedance and loss until 3D effects take over. On a region target only the 3D path is meaningful, and the Studio says so.</div></div>`;
    },
  };
}

/* =============================== HOW IT WORKS II =============================== */
export function how2Spec(ctx) {
  return {
    id: 'how-2',
    kind: 'light',
    footLeft: 'How it works II · Far field & assumptions',
    footRight: 'Part I · The instrument',
    verify: 'How it works II — Far field & limits',
    toc: { group: 'I', label: 'How it works II — Far field, assumptions & limits', sub: 'How the lobe is derived, what we assume, and when to open a full EM suite' },
    render: () => {
      const facts = [
        ['Directivity', 'How tightly the structure focuses power in one direction, relative to isotropic.', 'Box size and finite ground.'],
        ['Gain', 'Directivity × radiation efficiency — what you get when the antenna is matched.', 'Loss model and mesh.'],
        ['Realized gain', 'Gain including mismatch (S11); the number a link budget actually wants.', 'Port placement and reference impedance.'],
        ['Radiation efficiency', 'Radiated power ÷ accepted power. On FR-4 this is often the headline: 39% in A1.', 'Copper and dielectric loss models.'],
        ['HPBW E / H', 'Half-power beamwidth in the two principal planes — how wide the beam is.', 'Nulls and ripples are mesh-sensitive.'],
        ['Front-to-back · cross-polar', 'How much radiation goes behind the board, and polarisation purity at broadside.', 'Finite ground and feed placement.'],
      ].map(([k, v, c]) => `<tr><td><b>${k}</b></td><td>${v}</td><td class="dim">${c}</td></tr>`).join('');
      const assumptions = [
        ['Geometry', 'Copper and outline from the Gerber', 'No connector, launch, solder, component, enclosure or cable; the feed is a lumped port at your coordinates.'],
        ['Stackup', 'εr, tanδ, thickness, copper weight', 'Datasheet values at one frequency. FR-4 batch spread can move f0 by more than a patch’s bandwidth — FR-4 patches sit outside a tuned laminate’s validated εr range.'],
        ['Ports', 'Lumped 50 Ω gap, signal to reference', 'Position is part of the model: 0.5 mm off the feed can beat any design tweak. P2 off makes a valid 1-port.'],
        ['Mesh', 'Staircased / conformal copper on a cell', 'Features smaller than the cell are approximated; auto-narrowing protects gaps; mesh check measures the rest.'],
        ['Far field', 'Near-field DFT in a finite box', 'Air ≥ 4 cells each side (defaults 6 / 12 / 20). A tight box or small ground distorts the pattern.'],
        ['Comparison', 'Magnitude overlay on the simulated grid', 'Measured span only; phase not compared; a measured board carries build and connector loss.'],
      ].map(([k, t, d]) => `<div class="assume"><div class="as-k">${k}</div><div class="as-t">${t}</div><div class="as-d">${d}</div></div>`).join('');
      return `${phead({ kicker: 'Part I · Method', num: '07', right: 'The edge of the map', dot: 'dot--blue' })}
      <h1 class="title">How it works II — Far field &amp; limits</h1>
      <p class="lead">A far-field lobe is not a photograph of the antenna. It is a transform of the fields in a finite box, read through a model. This report is only as honest as the assumptions it prints beside the pattern.</p>
      <div class="how-grid" style="margin-top:0.6mm">
        <div class="how-col">
          <h2>From near fields to a lobe <span class="hc-tag">Far field</span></h2>
          <div class="hc-sub">Enabled per solve: <b>Far field pattern &amp; gain</b> in the 3D setup</div>
          <div class="numlist">
            <div class="nl-item"><span class="nl-n">1</span><div class="nl-t"><b>Record the near field.</b> At the far-field frequency — band top by default, or the value you set — the solver keeps a frequency-domain near-field record over a closed surface around the structure.</div></div>
            <div class="nl-item"><span class="nl-n">2</span><div class="nl-t"><b>Transform to the far zone.</b> E/H plane cuts are computed from equivalent currents; CAMView normalises the cuts and synthesises a 3D grid, so the Radiation tab can draw a software-rendered 3D lobe beside the polar cuts.</div></div>
            <div class="nl-item"><span class="nl-n">3</span><div class="nl-t"><b>Reduce to facts.</b> Peak directivity, gain, realized gain, radiation efficiency, HPBW E/H, front-to-back, cross-polar at broadside and field at 3 m / 10 m per 1 V source — shown with the pattern and exported as CSV.</div></div>
            <div class="nl-item"><span class="nl-n">4</span><div class="nl-t"><b>Read the shape first.</b> A broadside lobe with a suppressed back lobe is robust; an absolute gain to 0.1 dB is not. Quote it with the box and mesh beside it.</div></div>
          </div>
          <div class="formula">
            <div class="f-head">Far-field request</div>
            <div class="f-row"><div class="f-eq">far_field_ghz = band top (or your frequency)</div><div class="f-l">output</div></div>
            <div class="f-row"><div class="f-eq">air ≥ 4 cells each side · default 6 / 12 / 20</div><div class="f-l">box</div></div>
            <div class="f-row"><div class="f-eq">1 V source · lumped port · finite ground</div><div class="f-l">excitation</div></div>
          </div>
        </div>
        <div class="how-col">
          <h2>Assumptions we make <span class="hc-tag">Read before quoting</span></h2>
          <div class="hc-sub">Every number in this report inherits these six choices</div>
          <div class="assume-grid">${assumptions}</div>
          <div class="callout callout--warn" style="margin-top:2.8mm;padding:2.2mm 2.6mm;font-size:7.3pt"><div class="co-ic">!</div><div><b>What a verdict means here.</b> PASS means “the model agrees with the stated benchmark within the criteria written for that board” — not “this board passes fab”. NEAR means the trend and passband are reproduced with a shift the setup explains. INVESTIGATE means the model disagrees or exposes a geometry question. Without a benchmark, the verdict asks whether the model gives a useful first look.</div></div>
        </div>
      </div>
      <div class="d-sec-h" style="margin:3.4mm 0 1.2mm"><span>What the far-field facts mean</span><span class="h-r">and where they are fragile</span></div>
      <table class="mini-table ff-table"><thead><tr><th>Metric</th><th>What it tells you</th><th>Fragile because</th></tr></thead><tbody>${facts}</tbody></table>
      <div class="trust-grid" style="margin-top:3.2mm">
        <div class="trust trust--yes">
          <div class="tr-k">Trust it for</div>
          <ul>
            <li>Pattern shape, beam direction and relative gain — and whether a laminate or length change moves f0 in the right direction.</li>
            <li>Controlled impedance, loss split, TDR and coupling on routed traces (2D).</li>
            <li>Comparing two boards or stackups in one workflow, and documenting what you assumed.</li>
          </ul>
        </div>
        <div class="trust trust--no">
          <div class="tr-k">Open a full EM suite instead for</div>
          <ul>
            <li>Sign-off S-parameters with connectors, launches, packages and enclosure; EMC and cavity modes.</li>
            <li>Structures whose ground, feed or air box exceed roughly 6 M cells at the needed cell size.</li>
            <li>Absolute gain or efficiency claims to a fraction of a dB — use the pattern trend, then measure.</li>
          </ul>
        </div>
      </div>`;
    },
  };
}

/* =============================== TOC GROUPS =============================== */
export const FRONT_GROUPS = [
  { id: 'open', part: '', title: 'Opening', note: 'How to read this report' },
  { id: 'I', part: 'I', title: 'The instrument', note: 'Why, how, tutorial, method, scorecard' },
];
