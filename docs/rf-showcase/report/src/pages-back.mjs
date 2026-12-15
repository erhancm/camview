// Closing pages: hurdles, field checklist, capability showcase, appendices and
// the back cover.
import { esc, has, num, provClass, provShort } from './core.mjs';
import { backArt, icon, mark } from './art.mjs';
import { phead } from './ui.mjs';

/* =============================== HURDLES =============================== */
export function hurdlesSpec(ctx) {
  const cards = [
    {
      n: '01',
      title: 'Auto ports on ground planes',
      mods: 'app-sim.js<br>trace-sim-noburf.js',
      symptom: 'On an RF area, auto-placed P1/P2 sometimes landed on the full-board L2 ground pour or a tiny launch pad — a port between ground and ground, or one a fraction of a millimetre off the signal copper.',
      root: 'A region has no routed path to follow. The first auto-placement took the copper that reached furthest left and right, without asking whether it was signal copper, a reference plane or a launch pad.',
      fix: 'Auto-placement ignores full-board planes and region-filling pours beside signal copper, drops tiny islands, picks the layer carrying the main structure and takes the left-most and right-most islands near the area midline, inset 0.25 mm. No clear layer → old middle-band fallback; <b>Pick…</b> always overrides.',
      watch: 'A port must sit on signal copper over a reference plane. Check X/Y, layer and Ref.',
    },
    {
      n: '02',
      title: 'One-port antennas',
      mods: 'trace-sim-noburf.js<br>app-sim-3d.js · studio',
      symptom: 'The region builder required two enabled ports, so a patch or Vivaldi could not be solved at all — turning P2 off stopped the run. Far-field requests and the Touchstone export also assumed two ports.',
      root: 'The first region export was written for two-port filters. Both ports were assumed excited and S21 was assumed to exist. An antenna is a one-port device: S11 plus a far field.',
      fix: 'Region projects accept one enabled port; P2 switches off in the Studio; far-field requests travel on the region project; the Touchstone export becomes <b>.s1p</b> for one port (<b>.s2p</b> for two). Excitation is selectable — all ports for a full S matrix, P1 only for a faster S11/S21 check.',
      watch: 'Far field still needs at least 4 air cells on every side and a far-field frequency. With one port, S11 is the match and the far field is the result: there is no S21 to read.',
    },
    {
      n: '03',
      title: 'Mesh and air limits',
      mods: 'trace-sim-noburf.js<br>app-sim-3d.js · studio',
      symptom: 'A filter is decided by its narrowest line or gap; a coarse cell smears it. A large board at a fine cell soon passes the 6 M-cell cap and the browser refuses it; a 68 mm array at 0.2 mm is worse. Far field without enough air cells has nothing to transform.',
      root: 'FDTD is only as good as its grid. The first builder took the requested cell literally — no awareness of gaps, no cap, no guidance, and no separate air rule for far field.',
      fix: 'The builder auto-narrows the cell to ~1.5× the smallest copper gap (grid-snapped, ≥ 2 cells across the dielectric), warns when the cell is still too coarse, estimates the grid before Run, refuses above <b>6 M cells</b> with advice, and requires air for far field. Mesh check re-runs finer; decay and the step cap are editable.',
      watch: 'For filters, far field off and a lean air box (4 / 8 / 12) buys cells. A 68 mm array at 0.4 mm is a deliberate choice; the 8 GHz LPF at 0.15 mm is a deliberate choice — not defaults.',
    },
    {
      n: '04',
      title: 'Measured overlay',
      mods: 'trace-sim-filter.js<br>app-sim-3d.js',
      symptom: 'A VNA .s2p and a simulated sweep do not share a frequency grid; the measured span may be narrower or wider; a one-port .s1p has no S21 at all. Eyeballing two curves is not verification.',
      root: 'The first overlay drew raw points. Any error figure computed on mismatched grids would have been an artefact of sampling rather than a property of the model.',
      fix: 'Touchstone parsing accepts RI, MA and DB data for .s1p and .s2p; measured magnitudes are interpolated onto the simulated grid; points outside the measured span are skipped; the read-out reports S21 RMS, max error with frequency and passband shift. Magnitude only, and the report says so.',
      watch: 'Read it as a trend check, not a certification. A measured board includes connectors, solder, milling tolerance and losses the model never saw. On an LPF, read the −3 dB crossing.',
    },
  ];
  const html = cards.map(c => `<div class="hurdle">
    <div class="h-top"><span class="h-n">${c.n}</span><span class="h-t">${c.title}</span><span class="h-mods">${c.mods}</span></div>
    <div class="h-row"><span class="h-k">Symptom</span><div class="h-v">${c.symptom}</div></div>
    <div class="h-row"><span class="h-k">Root cause</span><div class="h-v">${c.root}</div></div>
    <div class="h-row h-fix"><span class="h-k">Fix</span><div class="h-v">${c.fix}</div></div>
    <div class="h-watch"><b>Watch for:</b> ${c.watch}</div>
  </div>`).join('');
  return {
    id: 'hurdles',
    kind: 'light',
    footLeft: 'Hurdles we hit — and fixed',
    footRight: 'Closing',
    verify: 'Hurdles we hit — and fixed',
    toc: { group: 'close', label: 'Hurdles we hit — and fixed', sub: 'Auto ports, one-port antennas, mesh/air limits and the measured overlay' },
    render: () => `${phead({ kicker: 'Closing · What we fixed', num: '11', right: 'Four problems, four fixes', dot: 'dot--blue' })}
      <h1 class="title">Hurdles we hit — and fixed</h1>
      <p class="lead">A tutorial that only shows the happy path is an advert, not an instrument review. Four problems only surfaced when real filters and antennas met the solver — and each one changed the Studio.</p>
      <div class="hurdles">${html}</div>
      <div style="display:flex;align-items:baseline;justify-content:space-between;gap:4mm;margin:4mm 0 2.2mm">
        <h2 style="font-family:var(--display);font-size:12.5pt;font-weight:600;letter-spacing:-0.01em;margin:0;color:var(--ink)">Also on the bench</h2>
        <span class="label">Smaller things that changed how we report</span>
      </div>
      <div class="bench-strip">
        <div class="bench-item"><div class="bi-k">Reporting · F1, F2</div><div class="bi-t">Low-pass filters and the f0 card</div><div class="bi-d">The Filter metrics card is band-pass shaped: on an LPF its peak sits at the sweep start. The report judges LPFs on the −3 dB cut-off and stopband rejection — and says so in the primer.</div></div>
        <div class="bench-item"><div class="bi-k">Labels · F1, F2</div><div class="bi-t">The Teray cards were swapped</div><div class="bi-d">The copper on the card labelled 5 GHz (4 paired stubs, 20.2 mm) tracks measured LPF2.s2p at 7.89 GHz; the card labelled 8 GHz (6 single stubs, 24.2 mm) tracks LPF1.s2p at 4.88 GHz. The demo names/specs are corrected; the report scores each copper board against the measured file it actually reproduces.</div></div>
        <div class="bench-item"><div class="bi-k">Inputs · A1, A2, A4</div><div class="bi-t">What the Gerber does not say</div><div class="bi-d">Stack thickness, copper weight and εr are model inputs. FR-4 εr spread is wider than a patch’s matching band, and a passivity warning is a red flag to investigate, not a footnote.</div></div>
      </div>
      <div class="callout callout--plain" style="margin-top:3.4mm;padding:2.2mm 3mm;font-size:7.6pt"><div class="co-ic">→</div><div><b>What we did not change:</b> we did not add connector or fixture models, a bigger mesh budget, or a sign-off claim. Those are jobs for a full EM suite. The browser’s job is the first look — and the list on the next page keeps it honest.</div></div>`,
  };
}

/* =============================== CHECKLIST =============================== */
export function checklistSpec(ctx) {
  const group = (n, title, sub, items, red = []) => {
    const rows = items.concat(red).map((it, i) => {
      const isRed = i >= items.length;
      return `<div class="ck-item${isRed ? ' ck-item--red' : ''}"><span class="ck-box"></span><div class="ck-txt">${it}</div></div>`;
    }).join('');
    return `<div class="ck-group"><div class="ck-gh"><span class="cg-n">${n}</span><span class="cg-t">${title}</span><span class="cg-s">${sub}</span></div>${rows}</div>`;
  };
  const A = group('A', 'Before you draw', 'know the question', [
    '<b>Gerber set complete:</b> copper layers, outline and drills. CAMView identifies layers; confirm the RF structure is copper, not silkscreen.',
    '<b>Stackup facts:</b> material, dielectric thickness, copper weight, Dk/Df at your band. If unknown, write down what you assume.',
    '<b>Reference plane:</b> which layer is ground under the structure? A split under the trace changes the answer more than the design does.',
    '<b>The question:</b> “Does it land at f0?” “Is laminate A better than B?” “Does this patch match?” Write the pass criterion before you run.',
    '<b>Benchmark:</b> measured VNA, published HFSS/CST, design report, or nothing? Note the source. With nothing, plan a first look — not a pass.',
  ]);
  const B = group('B', 'Target & stackup', 'what the solver sees', [
    '<b>RF area</b> around the structure and its ground return — not the connectors, not unrelated nets.',
    '<b>Antennas:</b> include the whole ground plane. It is part of the radiator, not a courtesy.',
    '<b>Check the cut:</b> no copper shape clipped at the box edge; negative copper is skipped and reported.',
    '<b>Stackup matches the facts:</b> laminate, thickness, copper, Dk/Df. Save a custom stack and export its JSON if you want to share it.',
    '<b>Reference layer</b> in the stackup preview is the one you expect. A one-copper Gerber gets an added L2 ground.',
  ]);
  const C = group('C', 'Ports & mesh', 'where most bad runs start', [
    '<b>P1 (and P2) on signal copper</b> with a reference plane; check X/Y, layer, Ref and Z. Never on a ground pour or a launch pad. For 2-port filters, P1-only excitation gives S11/S21 (S12 = S21 by reciprocity); S22 is not measured — record the choice.',
    '<b>Antennas:</b> P2 off, 1-port, <b>Far field</b> ticked, far-field frequency set. P1 at the feed.',
    '<b>Mesh ≤ ½ the smallest gap</b> (or let auto-narrowing do it and read the warning); at least two cells across the dielectric.',
    '<b>Estimate under 6 M cells</b> — under 1 M is comfortable. Trim air for filters, coarsen for arrays, tighten the RF area if you must.',
    '<b>Far field air ≥ 4 cells</b> on every side (defaults 6 / 12 / 20). Bigger boxes are safer for patch patterns; watch the cell count.',
    '<b>Mesh check</b> — optional: re-run one finer mesh on coupled filters and arrays to measure the mesh error; record whether f0 or IL moved.',
  ]);
  const D = group('D', 'Run & verify', 'then check the physics', [
    '<b>Solver checks and energy decay:</b> did it reach the target or hit the step cap? Read the warnings and notes.',
    '<b>Mesh convergence:</b> if the finer mesh moves f0 by more than ~1% or IL by more than ~1 dB, the coarse answer is not converged.',
    '<b>Passivity:</b> |S11|² + |S21|² ≤ 1 within numerical tolerance. No gain from nowhere.',
    '<b>2D vs 3D</b> on a trace: do Z0 and loss agree? On an RF area 2D is disabled by design — 3D is the answer.',
    '<b>Measured overlay:</b> compare inside the measured span; read RMS and max error and the passband shift. For an LPF, read the −3 dB crossing.',
    '<b>Sanity:</b> hand calculation, published trend or a second laminate. Would you bet a re-spin on this number?',
  ]);
  const E = group('E', 'Export & document', 'so someone can repeat it', [
    '<b>Exports:</b> Touchstone (.s2p/.s1p), CSV, fields CSV, far-field CSV, PNG of the 3D view, HTML report.',
    '<b>Record:</b> commit/branch, browser, GPU/CPU, stackup, ports, excitation (P1 only?), sweep, mesh, air, far-field frequency, energy decay, max steps, mesh check.',
    '<b>State the benchmark</b> and what the verdict means: “matches measured within X dB RMS” is not the same claim as “first look”.',
    '<b>Archive together:</b> stackup JSON, Studio screenshot, raw result files and the measured file you compared against.',
    '<b>If the answer is “investigate”,</b> write the next experiment: finer mesh, tighter cut-out, another port, better stackup — or a full EM suite.',
  ]);
  return {
    id: 'checklist',
    kind: 'light',
    footLeft: 'For your own board — field checklist',
    footRight: 'Closing',
    verify: 'For your own board',
    toc: { group: 'close', label: 'For your own board — a field checklist', sub: 'Nine checks between a Gerber and a number you can defend' },
    render: () => `${phead({ kicker: 'Closing · Field checklist', num: '12', right: 'Print it · pin it · use it', dot: 'dot--blue' })}
      <h1 class="title">For your own board</h1>
      <p class="lead">A practical checklist for running your own Gerber through the Studio — and for deciding whether the number you get is one you can put in a design review. The order matters as much as the items.</p>
      <div class="ck-grid">
        <div class="ck-col">${A}${B}${C}</div>
        <div class="ck-col">${D}${E}
          <div class="stop-box" style="margin-top:2mm">
            <div class="sb-h">Stop and fix before you believe the number</div>
            <ul>
              <li><b>A port on the reference plane</b> — the model is a short circuit, not an antenna.</li>
              <li><b>Mesh cell wider than the coupling gap</b> — the filter you simulated is not the one on the board.</li>
              <li><b>f0 far from the benchmark with a coarse mesh</b> — refine before you conclude the layout is wrong.</li>
              <li><b>Overlay with no frequency overlap</b> — check the measured span; an RMS figure on three points is noise.</li>
              <li><b>A passivity warning</b> on a 1-port patch — check the port, reference and mesh before reading the dip.</li>
              <li><b>A verdict with no stated benchmark</b> — that is an opinion, not a verification.</li>
            </ul>
          </div>
          <div class="tut-check" style="margin-top:3mm"><div class="ck-ic">60″</div><div><div class="ck-t">The 60-second pre-flight</div><div class="ck-d">Port on signal copper? Reference layer right? Mesh estimate under the cap? Far field ticked for an antenna? Benchmark and pass criterion written down? If all five are yes, press Run — and record the mesh, the decay and the solve time with the result.</div></div></div>
        </div>
      </div>`,
  };
}

/* =============================== CAPABILITY =============================== */
export function capabilitySpec(ctx) {
  const cards = [
    ['chart', '2D cross-sections & field maps', '22 line topologies detected or forced, with |E|, Ex, Ey, potential, equipotentials and vectors on a to-scale stack. Matches Hammerstad–Jensen within ~2%.', 'Fields tab · traces and coupled pairs'],
    ['cube', '3D FDTD in the browser', 'Bundled NobuRF engine on the cut-out from your Gerber: S-parameters, Zin, fields, field cuts and far field. GPU when available, CPU otherwise; excitation all ports or P1 only.', '3D full-wave tab · filters, antennas, coupling'],
    ['layers', 'Stackup Studio + width solver', '34 substrate materials, per-layer thickness/Dk/Df, symmetric build, validation, JSON import/export, and a 50 Ω width sweep that uses the same solver.', 'Stackup Studio… · any board'],
    ['antenna', 'Far-field lobes & beam metrics', '3D lobe, E/H polar cuts, directivity, gain, realized gain, efficiency, HPBW, front-to-back, cross-polar and field at 3 m / 10 m — with CSV export.', 'Radiation tab · every antenna run'],
    ['compare', 'Measured Touchstone overlay', '.s1p/.s2p in RI, MA or DB form, interpolated onto the simulated grid, with S21 RMS, max error, frequency and passband shift read-out.', 'Filter metrics · measured boards'],
    ['export', 'Exports that travel', 'Touchstone .s2p/.s1p, S/Z CSV, field-map CSV, far-field CSV, PNG of the 3D view or chart, and a self-contained HTML report; classic print-to-PDF.', 'Studio top bar · 3D tools'],
    ['cutout', 'Cut-out isolation & all-nets batch', 'Crop the model around a routed path for fast analysis on big boards; simulate every routed net into one sortable table (Z0, deviation, IL) with CSV.', 'Target & isolation · Actions → All nets…'],
    ['wave', 'Waveguide modes & RF calculator', 'WR-90 to WR-10 rectangular modes with dispersion and a standing-wave profile; VSWR ↔ return loss, width for Z0 and guided wavelength on the rail.', 'Waveguide tab · right rail'],
  ].map(([ic, t, d, w]) => `<div class="cap-card"><div class="cc-ic">${icon(ic, 20)}</div><div><div class="cc-t">${t}</div><div class="cc-d">${d}</div><div class="cc-w">${w}</div></div></div>`).join('');
  return {
    id: 'capability',
    kind: 'light',
    footLeft: 'Capability showcase',
    footRight: 'Closing',
    verify: 'What else the Studio can do',
    toc: { group: 'close', label: 'Capability showcase — what else the Studio does', sub: '39 RF demo boards, 34 materials, 2D + 3D, far field, overlay, exports, in-browser' },
    render: () => `${phead({ kicker: 'Closing · Capability tour', num: '13', right: 'More than a report', dot: 'dot--blue' })}
      <h1 class="title">What else the Studio can do</h1>
      <p class="lead">Six boards are a sample, not the product. The same RF Simulation Studio works on any Gerber you open, with thirty-nine RF demo boards and thirty-four substrate materials already inside the app.</p>
      <div class="cap-stats">
        <div class="cap-stat"><div class="cs-n">39</div><div class="cs-l">RF demo boards</div><div class="cs-d">4 planar filters (5–22 GHz) and 35 printed antennas — Vivaldi, patch, log-periodic, bowtie, dipole, NFC/RFID loops, an array and a balun — plus 6 general demos. The 10 GHz BPF from the same TerayTech collection (measured f0 10.02 GHz) is in the demo set as an optional extra.</div></div>
        <div class="cap-stat"><div class="cs-n">34</div><div class="cs-l">substrate materials</div><div class="cs-d">FR-4 families, Isola, Megtron, Rogers RO4003C/RO4350B/RO3003, RT/duroid, Taconic, Arlon, Nelco, polyimide, BT and PTFE, with Dk/Df, Tg, CTE and cost tier.</div></div>
        <div class="cap-stat"><div class="cs-n">2 + 3D</div><div class="cs-l">two solvers</div><div class="cs-d">A 2D quasi-TEM cascade for traces (22 topologies, fields, TDR, coupling) and a 3D FDTD cut-out for filters, antennas, fields and far field.</div></div>
        <div class="cap-stat"><div class="cs-n">0</div><div class="cs-l">uploads · installs</div><div class="cs-d">Gerber parsing, the stackup library, both solvers and every export run locally in the browser tab. Open source under AGPL-3.0.</div></div>
      </div>
      <div class="cap-grid" style="margin-top:3.4mm">${cards}</div>
      <div class="cta-band" style="margin-top:3.6mm">
        <div>
          <div class="cta-k">Open CAMView · no sign-up</div>
          <div class="cta-t">From Gerber to field pattern, in the tab you already have open.</div>
          <div class="cta-d">Open a demo or your own Gerber set, then choose <b>RF simulation ▸ RF area…</b> or <b>Simulate…</b>. Everything is local: the board never leaves your browser. The 3D solver uses the bundled NobuRF engine; the 2D solver is CAMView’s own.</div>
          <div class="chips" style="margin-top:2.2mm"><span class="chip chip--outline" style="color:#c3cbd8;border-color:#2c3340">Open source · AGPL-3.0</span><span class="chip chip--outline" style="color:#c3cbd8;border-color:#2c3340">39 RF demos included</span><span class="chip chip--outline" style="color:#c3cbd8;border-color:#2c3340">No upload</span><span class="chip chip--outline" style="color:#c3cbd8;border-color:#2c3340">GPU or CPU</span></div>
        </div>
        <div class="cta-r">
          <div class="cta-url">camview.erhancm.com</div>
          <div class="cta-meta">github.com/erhancm/camview<br>Documentation: docs/simulation.md §5<br>This report: docs/rf-showcase/report/</div>
        </div>
      </div>
      <p class="tiny muted" style="margin-top:2.4mm"><b>Who it is for:</b> PCB designers checking a controlled-impedance or RF run before ordering; antenna and RF students who want to see fields move; makers and fab CAM engineers triaging a Gerber. <b>What it is not:</b> a replacement for a full EM suite when connectors, packages, enclosures or sign-off confidence are on the line — the checklist on page 23 is the hand-off point.</p>`,
  };
}

/* =============================== APPENDIX A =============================== */
export function appendixASpec(ctx) {
  return {
    id: 'appendix-a',
    kind: 'light',
    footLeft: 'Appendix A · Run settings & reproducibility',
    footRight: 'Appendices',
    verify: 'Appendix A — Run settings & reproducibility',
    toc: { group: 'close', label: 'Appendix A — Run settings & reproducibility', sub: 'The settings matrix, assumptions and how to repeat a chapter' },
    render: () => {
      const rows = ctx.designs.map(d => {
        const m = (d.setup && d.setup.matrix) || {};
        const run = ctx.run(d.id);
        const meta = ctx.runMeta(run);
        const v = ctx.verdict(d.id);
        const pending = v.pending && !has(run.camview && run.camview.f0_ghz);
        const cells = (pending || !meta.cells) ? '—' : [meta.cells ? `${meta.cells}` : null, meta.checks ? `${meta.checks} chk` : null].filter(Boolean).join(' · ') || '—';
        const solve = (pending || (!meta.solve && !meta.solver)) ? 'awaiting' : [meta.solve || null, meta.solver || null].filter(Boolean).join(' · ') || '—';
        const exc = (run.camview && run.camview.excitation) || m.excitation || 'P1 only';
        return `<tr>
          <td><span class="ac${d.kind === 'antenna' ? ' ac--blue' : ''}">${esc(d.code)}</span><span class="an">${esc(d.short)}</span><span class="pend" style="display:block;font-size:5.6pt;color:var(--mute);font-family:var(--mono);margin-top:0.4mm">${esc(d.id)}</span></td>
          <td>${esc(d.stackup.title.replace(' · 2 layers', ''))}</td>
          <td>${esc(m.ports || '—')}</td>
          <td>${esc(exc)}</td>
          <td>${esc(m.sweep || '—')}</td>
          <td>${esc(m.mesh || '—')} · ${esc(m.air || '—')}</td>
          <td>${esc(m.farfield || 'off')}</td>
          <td class="num">${esc(cells)}</td>
          <td class="num">${esc(solve)}</td>
        </tr>`;
      }).join('');
      return `${phead({ kicker: 'Appendix A', num: 'A', right: 'Repeatability', dot: 'dot--blue' })}
      <h1 class="title">Run settings &amp; reproducibility</h1>
      <p class="lead">What we put in, so you can repeat it. Each chapter's setup card is the short version; this is the matrix, the assumptions behind it and the record to keep with every run.</p>
      <div class="appx-table-wrap">
        <table class="appx">
          <thead><tr><th>Design</th><th>Stackup</th><th>Ports</th><th>Excitation</th><th>Sweep</th><th>Mesh · air</th><th>Far field</th><th>Cells · checks</th><th>Solve · solver</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <div class="callout callout--blue" style="margin-top:2.8mm;padding:2.2mm 2.8mm;font-size:7.3pt"><div class="co-ic">1</div><div><b>Excitation &amp; stop criteria.</b> All runs use <b>P1-only excitation</b>: on the two-port filters S11 and S21 are reported, S12 = S21 by reciprocity, and <b>S22 is unavailable</b>; antennas are one-port by construction. Each FDTD run stops at its per-design <b>energy-decay target</b> or <b>step cap</b> (recorded in <b>sim-results.json</b> and on each chapter's run line): the targets range from 25 to 60 dB for the filters and 12 to 20 dB for the antennas. Where a target was not reached or a cell is coarse, the chapter's checks and note say so. No separate finer-mesh refinement run was made; the next experiment is named in each verdict.</div></div>
      <div class="repro-grid" style="margin-top:3mm">
        <div class="repro-card">
          <h3>Reproducibility record</h3>
          <div class="kv kv--tight">
            <div class="kv-row"><div class="kv-l">Build</div><div class="kv-v">${esc(ctx.meta.branch || 'feat/rf-showcase')} · commit <span class="mono">${esc(ctx.meta.commit || '—')}</span> · v${esc(ctx.meta.version || '0.9.0')}</div></div>
            <div class="kv-row"><div class="kv-l">App</div><div class="kv-v">${esc(ctx.meta.app_url || 'camview.erhancm.com')}</div></div>
            <div class="kv-row"><div class="kv-l">Engine</div><div class="kv-v">${esc(ctx.meta.engine || 'NobuRF FDTD + CAMView 2D quasi-TEM')}</div></div>
            <div class="kv-row"><div class="kv-l">Browser</div><div class="kv-v">${esc(ctx.meta.browser || 'Chromium 153 (print)')}</div></div>
            <div class="kv-row"><div class="kv-l">Hardware</div><div class="kv-v">${esc(ctx.meta.hardware || 'To be recorded with the final run')}</div></div>
            <div class="kv-row"><div class="kv-l">Data</div><div class="kv-v">report/data/designs.json · report/data/sim-results.json · assets/screens · assets/plots</div></div>
            <div class="kv-row"><div class="kv-l">Edition</div><div class="kv-v">${esc(ctx.meta.edition || (ctx.isSample ? 'Sample edition' : 'Final edition'))} · ${esc(ctx.meta.date || '')}</div></div>
          </div>
        </div>
        <div class="repro-card">
          <h3>How to repeat a chapter</h3>
          <div class="numlist">
            <div class="nl-item"><span class="nl-n">1</span><div class="nl-t">Open the demo board from <b>Import design… → Filters &amp; antennas</b> (id in the table).</div></div>
            <div class="nl-item"><span class="nl-n">2</span><div class="nl-t">Draw the <b>RF area</b>; pick the stackup from the chapter; set up P1/P2 (or P1 only) as listed.</div></div>
            <div class="nl-item"><span class="nl-n">3</span><div class="nl-t">Set sweep, mesh, air, far field, excitation, decay and max steps from the matrix. Read the live mesh estimate before running.</div></div>
            <div class="nl-item"><span class="nl-n">4</span><div class="nl-t">Run <b>3D full-wave</b>; record solver, cells, solve time, checks and any warnings.</div></div>
            <div class="nl-item"><span class="nl-n">5</span><div class="nl-t">Read filter metrics / far-field facts; overlay the measured file where one exists; export Touchstone, CSV and PNG.</div></div>
            <div class="nl-item"><span class="nl-n">6</span><div class="nl-t">Apply the chapter's decision rule and record the verdict with its benchmark and assumptions.</div></div>
          </div>
        </div>
      </div>
      <div class="callout callout--warn" style="margin-top:3mm;padding:2.3mm 2.8mm;font-size:7.2pt"><div class="co-ic">*</div><div><b>Assumptions in the matrix.</b> F1/F2: 0.254 mm RO4350B inferred from the 10 GHz sibling's FAB_DOC (copper-only Gerbers run as the 2-layer outer stack). A1: εr 4.3, tanδ 0.025, 35 µm from the CST model. A2: soldermask-free window not modelled; HFSS used a 3 mm air gap. A3: 35 µm copper assumed; no ground plane — both layers radiate. A4: FR-4 1.6 mm, εr 4.4 and 35 µm assumed; revised layout untested. Update <b>data/designs.json</b> and the run fields in <b>data/sim-results.json</b> if your run differs.</div></div>
      <div class="callout callout--plain" style="margin-top:2.4mm;padding:2.1mm 2.8mm;font-size:7.3pt"><div class="co-ic">✎</div><div><b>Record with every run:</b> commit/branch · browser and hardware (GPU/CPU) · stackup (material, thickness, Dk/Df, copper) · ports (X/Y/layer/Ref/Z, P2 on/off) · excitation · sweep · mesh cell · air box · energy decay and max steps · far-field frequency · mesh check result · measured file and overlay errors. The final edition fills the “Cells · checks” and “Solve · solver” columns from <b>sim-results.json</b>.</div></div>`;
    },
  };
}

/* =============================== APPENDIX B =============================== */
export function appendixBSpec(ctx) {
  const boardRows = ctx.designs.map(d => {
    const bench = { measured: 'VNA measured', simulated: 'Simulated', design: 'Design report', untested: 'Untested' }[d.provenance] || d.provenance;
    return `<tr>
      <td><span class="bc-code">${esc(d.code)}</span></td>
      <td><span style="font-weight:600;color:var(--ink)">${esc(d.short)}</span><br><span class="bc-repo">${esc(d.source.repo)}</span></td>
      <td>${esc(d.source.author || '—')}</td>
      <td><span class="bc-lic">${esc(d.source.license)}</span></td>
      <td>${esc(bench)}</td>
    </tr>`;
  }).join('');
  const terms = [
    ['RF area (region)', 'A box on the board; every copper shape inside becomes the model.'],
    ['Cut-out', 'The simulation volume around the target; copper, outline and stackup inside are meshed.'],
    ['Lumped port', 'A 50 Ω gap between signal copper and reference; P1/P2 for filters, P1 for antennas.'],
    ['Reference plane', 'Ground copper under the signal layer; it sets the return path and impedance.'],
    ['Stackup', 'Layer table: copper and dielectric thickness, εr (Dk) and tanδ (Df); read by both solvers.'],
    ['Dk (εr) · Df (tanδ)', 'Permittivity and loss tangent: wavelength, impedance and loss; batch dependent.'],
    ['Microstrip · stripline · CPWG', 'Outer trace over one plane; inner trace between two planes; coplanar with ground.'],
    ['Coupled lines', 'Traces that exchange energy through the substrate; even/odd modes set Zdiff and passband.'],
    ['S11 · return loss', 'Reflection at port 1. RL = −20 log10|S11|; a deep dip means a good match there.'],
    ['S21 · insertion loss', 'Transmission from port 1 to port 2 in dB; at f0 it is the filter’s insertion loss.'],
    ['TDR', 'Impedance versus distance from S11; exposes bends and vias.'],
    ['f0 · −3 dB BW · FBW', 'Peak |S21|, the span within 3 dB of it, and BW / f0. LPFs use the −3 dB cut-off instead.'],
    ['Stopband rejection', 'S21 beyond the passband; here at 3.6, 7 or 10 GHz, or 1.5 × cut-off.'],
    ['FDTD · Yee cell', 'Maxwell’s equations on a staggered grid; the cell must resolve the smallest gap.'],
    ['PML', 'An 8-cell absorbing boundary around the solve box; stops reflections re-entering.'],
    ['Mesh convergence', 'A result stops moving when the cell is refined; mesh check runs one or two finer meshes.'],
    ['Far field', 'Pattern far from the antenna, from near fields on a closed surface; E/H cuts + 3D lobe.'],
    ['Directivity · gain · realized gain', 'Focus vs isotropic; × radiation efficiency; realized gain includes mismatch.'],
    ['Radiation efficiency', 'Radiated ÷ accepted power; on FR-4 this is where most of the loss shows.'],
    ['Touchstone (.s1p/.s2p)', 'Standard S-parameter file (RI, MA, DB); for overlays and exports.'],
  ].map(([k, v]) => `<div class="gl"><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('');
  return {
    id: 'appendix-b',
    kind: 'light',
    footLeft: 'Appendix B · Credits, licences & glossary',
    footRight: 'Appendices',
    verify: 'Credits, licences & glossary',
    toc: { group: 'close', label: 'Appendix B — Credits, licences & glossary', sub: 'Board sources and licences, software credits, and terms used in the report' },
    render: () => `${phead({ kicker: 'Appendix B', num: 'B', right: 'Sources & terms', dot: 'dot--blue' })}
      <h1 class="title">Credits, licences &amp; glossary</h1>
      <p class="lead">The boards in this report belong to their authors. Their licences, the software behind the Studio, and the vocabulary used throughout are collected here.</p>
      <div class="credits-grid">
        <div class="repro-card">
          <h3>Built with</h3>
          <div class="credit-list">
            <div class="credit-row"><div class="cr-k">CAMView</div><div class="cr-v"><b>Erhan</b> · PCB data viewer and RF Simulation Studio · <span class="lic">AGPL-3.0</span> · camview.erhancm.com · github.com/erhancm/camview</div></div>
            <div class="credit-row"><div class="cr-k">NobuRF</div><div class="cr-v"><b>Llompi</b> · 3D FDTD engine bundled with CAMView · <span class="lic">AGPL-3.0</span> · github.com/Llompi/NobuRF-Public (source in third_party/noburf)</div></div>
            <div class="credit-row"><div class="cr-k">Libraries</div><div class="cr-v">three.js (MIT) for 3D views · earcut (ISC) for triangulation · CAMView’s own 2D quasi-TEM, stackup and visualisation modules</div></div>
            <div class="credit-row"><div class="cr-k">Typefaces</div><div class="cr-v">IBM Plex Sans, Serif &amp; Mono (SIL OFL 1.1, IBM) · Space Grotesk (SIL OFL 1.1, Florian Karsten) · bundled in assets/fonts</div></div>
            <div class="credit-row"><div class="cr-k">This report</div><div class="cr-v">HTML/CSS → Chromium print → PDF · data in <span class="mono">report/data/</span> · images in <span class="mono">report/assets/</span> · build with <span class="mono">node build.mjs</span></div></div>
          </div>
        </div>
        <div class="repro-card">
          <h3>About this report</h3>
          <p class="copy">Part of the CAMView documentation. CAMView is licensed <b>AGPL-3.0</b>; this report text is © 2026 Erhan and may be shared with attribution. Demo boards remain under their own licences — their Gerbers are redistributed as demos with source links only.</p>
          <p class="copy" style="margin-top:1.6mm">Benchmarks are attributed to each design’s authors. <b>No CAMView result is invented:</b> values awaiting a run say <i>Awaiting run</i>, and missing screenshots name the file expected. Measurements were made by the board authors and are quoted as published.</p>
          <p class="copy" style="margin-top:1.6mm">Trademarks and product names (Rogers, Isola, Panasonic, Taconic, Arlon, Nelco, Ansys HFSS, CST Studio Suite, Keysight, KiCad) belong to their owners and are used for identification only; this report is not endorsed by them.</p>
          <p class="copy" style="margin-top:1.6mm"><b>Edition:</b> ${esc(ctx.meta.edition || (ctx.isSample ? 'Sample edition' : 'Final edition'))} · v${esc(ctx.meta.version || '0.9.0')} · ${esc(ctx.meta.date || '')} · build ${esc(ctx.meta.commit || '—')}</p>
        </div>
      </div>
      <div class="d-sec-h" style="margin:2.8mm 0 1.2mm"><span>Demo boards &amp; licences</span><span class="h-r">all six boards, their authors, licences and benchmark type</span></div>
      <table class="board-credit">
        <thead><tr><th>#</th><th>Board &amp; repository</th><th>Author</th><th>Licence</th><th>Benchmark</th></tr></thead>
        <tbody>${boardRows}</tbody>
      </table>
      <p class="tiny muted" style="margin-top:1.2mm"><b>Also in the demo set, not scored:</b> <span class="mono">f-teray-10g</span> — 10 GHz BPF, measured f0 10.02 GHz, 1.39 GHz −3 dB BW (<span class="mono">10GBPF.s2p</span>) — and <span class="mono">f-teray-22g</span>.</p>
      <div class="d-sec-h" style="margin:2.6mm 0 1.2mm"><span>Glossary</span><span class="h-r">the terms this report assumes</span></div>
      <div class="glossary">${terms}</div>`,
  };
}

/* =============================== BACK COVER =============================== */
export function backCoverSpec(ctx) {
  return {
    id: 'back',
    kind: 'back',
    verify: 'From Gerber to field pattern',
    toc: null,
    render: () => {
      const m = ctx.meta || {};
      const pending = ctx.isSample;
      return `<div class="back-wrap">
        ${backArt()}
        <div class="back-content">
          <div class="back-top">
            <div class="back-mark">${mark(38)}<div><div class="bm-word">CAMView</div><div class="bm-sub">RF Simulation Studio</div></div></div>
            <div class="cover-edition" style="text-align:right">
              ${pending ? `<span class="sample"><span class="cdot"></span>Sample edition</span><br>` : `<span class="sample"><span class="cdot"></span>Final edition</span><br>`}
              ${esc(m.date || '')} · v${esc(m.version || '0.9.0')}
            </div>
          </div>
          <div>
            <div class="back-quote">From Gerber to <span class="bq-acc">field pattern</span> —<br>in the tab you <span class="bq-acc2">already have open</span>.</div>
            <div class="back-mid">
              <div class="back-col">
                <div class="bc-k">Start in the browser</div>
                <p><b>1.</b> Open <b>camview.erhancm.com</b> — nothing to install, no sign-up.<br><b>2.</b> Pick a demo from <b>Filters &amp; antennas</b>, or import your own Gerber set.<br><b>3.</b> Choose <b>RF simulation ▸ RF area…</b>, pick a stackup, run the 3D full-wave solve, and read the S-parameters and far field.</p>
                <div class="back-url">camview.erhancm.com</div>
              </div>
              <div class="back-col">
                <div class="bc-k">About this edition</div>
                <p>${pending
                  ? 'This is the <b>sample edition</b>: the narrative, tutorial, design dossiers, benchmarks and layout are complete, while CAMView runs and screenshots are pending. Every placeholder names the file or field expected; see <b>report/README.md</b>.'
                  : 'This is the <b>final edition</b>: all six designs have CAMView runs, screenshots, overlays and verdicts, with published and measured benchmarks attributed throughout.'}</p>
                <p style="margin-top:2mm">CAMView is open source under <b>AGPL-3.0</b>. The report is built from HTML/CSS with Chromium print: <span class="mono" style="font-size:6.6pt;color:#c3cbd8">docs/rf-showcase/report/</span>.</p>
              </div>
            </div>
          </div>
          <div class="back-bottom">
            <div><b>CAMView RF Showcase</b> · ${esc(m.engine || 'NobuRF FDTD + CAMView 2D quasi-TEM')}<br>© 2026 Erhan · report text may be shared with attribution · demo boards under their own licences</div>
            <div style="text-align:right"><b>github.com/erhancm/camview</b><br>Build ${esc(m.branch || 'feat/rf-showcase')} · ${esc(m.commit || '—')} · printed A4 from HTML/CSS</div>
          </div>
        </div>
      </div>`;
    },
  };
}
