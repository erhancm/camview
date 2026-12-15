// Verification scorecard, part dividers, primers and the six design chapters.
import { esc, has, num, sgn, pct, diff, provShort, provClass } from './core.mjs';
import { dividerArt, icon } from './art.mjs';
import { phead } from './ui.mjs';

const TARGET_SHORT = {
  'f-teray-5g': 'cut-off 7.888 GHz measured · LPF2.s2p · card says 5 GHz',
  'f-teray-8g': 'cut-off 4.877 GHz measured · LPF1.s2p · card says 8 GHz',
  'a-sadrash-28p5': '2.45 GHz · −36.9 dB · 73 MHz · 2.7 dBi',
  'a-burak-58-array': '−12.77 dB @ 5.80 GHz · target 8–10 dBi',
  'a-selim-vivaldi': '−9.2 dB worst · gain 4.45–8.66 dBi',
  'a-n5brg-1420': '1420 MHz target · prototype 1447 MHz · untested',
};
const PROV_SHORT = {
  'f-teray-5g': 'VNA measured', 'f-teray-8g': 'VNA measured',
  'a-sadrash-28p5': 'CST simulation', 'a-burak-58-array': 'HFSS simulation', 'a-selim-vivaldi': 'CST + openEMS', 'a-n5brg-1420': 'Untested layout',
};
const provShortFor = d => PROV_SHORT[d.id] || { measured: 'VNA measured', simulated: 'Simulated', design: 'Design report', untested: 'Untested' }[d.provenance] || '—';

const BENCH_WORD = { measured: 'measured', simulated: 'simulated', design: 'design report', untested: 'untested' };

/* =============================== SCORECARD =============================== */
export function scorecardSpec(ctx) {
  return {
    id: 'scorecard',
    kind: 'light',
    footLeft: 'Verification scorecard',
    footRight: 'Part I · Verification',
    verify: 'The scorecard at a glance',
    toc: { group: 'I', label: 'Verification scorecard at a glance', sub: 'Six boards, their benchmarks, CAMView results, deltas and verdicts' },
    render: () => {
      const rows = ctx.designs.map(d => {
        const v = ctx.verdict(d.id);
        const cam = ctx.camSummary(d);
        const delta = ctx.deltaSummary(d);
        const cls = provClass(d);
        return `<tr>
          <td class="sc-design"><b><span class="code">${esc(d.code)}</span>${esc(d.short)}</b><span class="sc-kind">${esc(d.id)} · ${d.kind === 'filter' ? 'filter' : 'antenna'}</span></td>
          <td class="sc-target">${esc(TARGET_SHORT[d.id] || designTargetFallback(d))}<span class="prov">${esc(provShortFor(d))}</span></td>
          <td class="sc-cam${v.pending ? ' pending' : ''}">${v.pending ? 'Awaiting run' : esc(cam || '—')}</td>
          <td class="sc-delta">${v.pending ? '—' : esc(delta || '—')}</td>
          <td class="sc-verdict">${v.badge}</td>
        </tr>`;
      }).join('');
      const prov = ctx.provCounts || {};
      return `${phead({ kicker: 'Part I · Verification', num: '08', right: ctx.isSample ? 'Sample edition' : 'Final edition', dot: ctx.isSample ? 'dot--amber' : '' })}
      <h1 class="title">The scorecard at a glance</h1>
      <p class="lead">Six boards: two measured benchmarks, three simulated models and one board that was never built. ${ctx.isSample ? 'Judgement is pending the final run; the decision rule for every row is written in its chapter.' : 'Every row carries a completed CAMView result and a verdict against its stated benchmark.'}</p>
      <div class="sc-strip">
        <div class="sc-count"><div class="sc-count-n">${ctx.designs.length}</div><div class="sc-count-l">designs<br>2 filters · 4 antennas</div></div>
        <div class="sc-count"><div class="sc-count-n">${prov.measured || 0}</div><div class="sc-count-l">measured<br>VNA benchmarks</div></div>
        <div class="sc-count"><div class="sc-count-n">${prov.simulated || 0}</div><div class="sc-count-l">simulated<br>HFSS / CST / openEMS</div></div>
        <div class="sc-count"><div class="sc-count-n">${(prov.design || 0) + (prov.untested || 0)}</div><div class="sc-count-l">design-only<br>${prov.design || 0} report · ${prov.untested || 0} untested</div></div>
        <div class="sc-count sc-count--status"><div class="sc-count-n">${ctx.isSample ? `${ctx.doneCount}/${ctx.designs.length}` : `${ctx.designs.length}/${ctx.designs.length}`}</div><div class="sc-count-l">runs complete<br>${ctx.isSample ? `${ctx.pendingCount} awaiting` : 'all verdicts in'}</div></div>
      </div>
      <div class="score-wrap" style="margin-top:3.4mm">
        <table class="score">
          <thead><tr><th>Design</th><th>Benchmark &amp; target</th><th>CAMView result</th><th>Δ vs benchmark</th><th>Verdict</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <div class="sc-bottom">
        <div class="sc-bottom-l">
          <div class="label" style="margin-bottom:1.8mm">How the verdicts are decided</div>
          <div class="sc-legend">
            <div class="sc-leg"><div class="sl-h"><span class="vbadge vbadge--pass">Pass</span></div><div class="sl-d">Result matches the stated benchmark within the criteria written in the chapter: f0, passband, match and pattern trend.</div></div>
            <div class="sc-leg"><div class="sl-h"><span class="vbadge vbadge--near">Near</span></div><div class="sl-d">Trend and passband reproduced; a shift remains that the run setup or the benchmark’s own limits explain.</div></div>
            <div class="sc-leg"><div class="sl-h"><span class="vbadge vbadge--inv">Design fix</span></div><div class="sl-d">Model disagrees with the benchmark, or the copper/feed itself needs fixing before the next spin.</div></div>
            <div class="sc-leg"><div class="sl-h"><span class="vbadge vbadge--pending">Awaiting run</span></div><div class="sl-d">The CAMView result is still to be filled in. The decision rule is written in the chapter so the verdict can be applied consistently.</div></div>
          </div>
        </div>
        <aside class="sc-bottom-r">
          <div class="label" style="margin-bottom:1.8mm">The provenance ladder</div>
          <div class="prov-ladder">
            <div class="pl-step pl-step--1"><div class="pl-bar"></div><div class="pl-k">Measured (VNA)</div><div class="pl-d">Real board, real connectors, real losses. The strongest benchmark — and still not the same model.</div></div>
            <div class="pl-step pl-step--2"><div class="pl-bar"></div><div class="pl-k">Simulated (HFSS / CST)</div><div class="pl-d">A different solver, mesher and port model. Good for trends; expect a few dB of difference.</div></div>
            <div class="pl-step pl-step--3"><div class="pl-bar"></div><div class="pl-k">Design report</div><div class="pl-d">Ideal synthesis, often lossless. Checks f0 and shape, not insertion loss.</div></div>
            <div class="pl-step pl-step--4"><div class="pl-bar"></div><div class="pl-k">Untested layout</div><div class="pl-d">No benchmark at all. A first look is the whole point.</div></div>
          </div>
          <p class="tiny muted" style="margin-top:2mm">A verdict is a statement about the model against its benchmark. It is not a fab guarantee. With no benchmark, the verdict asks whether the model gives a useful starting point.</p>
        </aside>
      </div>`;
    },
  };
}
function designTargetFallback(d) {
  const p = d.published || {};
  const bits = [];
  if (has(p.f0_ghz)) bits.push(`f0 ${Number(p.f0_ghz).toFixed(2)} GHz`);
  if (has(p.cutoff_ghz)) bits.push(`cut-off ${Number(p.cutoff_ghz).toFixed(1)} GHz`);
  if (has(p.s11_db)) bits.push(`S11 ${Number(p.s11_db).toFixed(1)} dB`);
  if (has(p.gain_dbi)) bits.push(`gain ${Number(p.gain_dbi).toFixed(1)} dBi`);
  return bits.join(' · ') || 'No published benchmark';
}

/* =============================== PART DIVIDERS =============================== */
export function dividerSpec(ctx, kind) {
  const isFilters = kind === 'filters';
  const list = isFilters ? ctx.filters : ctx.antennas;
  return {
    id: isFilters ? 'part-2' : 'part-3',
    kind: 'divider',
    footLeft: isFilters ? 'Part II · Filters' : 'Part III · Antennas',
    footRight: isFilters ? 'Two filters, two questions' : 'Four antennas, four lessons',
    verify: isFilters ? 'Two filters, two questions' : 'Four antennas, four lessons',
    toc: null,
    render: ({ numOf }) => {
      const items = list.map(d => `<a class="divider-item" href="#page-design-${esc(d.id)}">
        <span class="di-code">${esc(d.code)}</span>
        <span class="di-name">${esc(d.name)}<small>${esc(d.id)} · ${esc(d.band)}</small></span>
        <span class="di-page">${String(numOf.get('design-' + d.id) || '').padStart(2, '0')}</span>
      </a>`).join('');
      return `<div class="divider-wrap">
        <div class="divider-art">${dividerArt(isFilters ? 'filters' : 'antennas')}</div>
        <div class="divider-copy">
          <div class="divider-num">${isFilters ? '02' : '03'}</div>
          <div class="divider-kicker">${isFilters ? 'Part II · Filters' : 'Part III · Antennas'}</div>
          <h1 class="divider-title">${isFilters ? 'Two filters,<br><span class="accent-cu">two questions.</span>' : 'Four antennas,<br><span class="accent">four lessons.</span>'}</h1>
          <p class="divider-lead">${isFilters
            ? 'Filters are the cleanest test of an electromagnetic model: a known passband, a measurable stopband, and a footprint you can read straight off the Gerber. These two are radial-stub low-pass filters at 5 and 8 GHz, both measured on a VNA — and they put thin lines, mesh budgets, the low-pass reporting convention and the measured overlay under one microscope.'
            : 'An antenna is where simulation stops being a transmission-line problem and becomes a radiation problem. These four range from a 2.45 GHz FR-4 patch to a 2–6 GHz Vivaldi and a 1420 MHz hydrogen-line design that has never been built. They test one-port operation, far-field boxes, array gain and wideband behaviour.'}</p>
          <div class="divider-list">${items}</div>
          <div class="divider-footnote">${isFilters
            ? 'Each chapter: design intent · benchmark · stackup &amp; setup · CAMView result vs benchmark · verdict · what it teaches. Benchmarks are attributed; see Appendix B for licences and sources.'
            : 'Each chapter: design intent · benchmark · stackup &amp; setup · CAMView result vs benchmark · verdict · what it teaches. The far-field box and port convention are recorded in Appendix A.'}</div>
        </div>
      </div>`;
    },
  };
}

/* =============================== FILTER PRIMER =============================== */
export function filterPrimerSpec(ctx) {
  return {
    id: 'filter-primer',
    kind: 'light',
    footLeft: 'How we verify a filter',
    footRight: 'Part II · Filters',
    verify: 'How we verify a filter',
    toc: { group: 'II', label: 'How we verify a filter', sub: 'Metrics, the low-pass caveat, the label check and mesh rules' },
    render: () => {
      const metrics = [
        ['f0', 'Centre frequency', 'Frequency of peak |S21| in the band. The Filter metrics card reports it, with peak S21.'],
        ['IL', 'Insertion loss', 'S21 at f0 in dB. Includes conductor and dielectric loss in 3D, and the match loss from S11.'],
        ['RL', 'Return loss', 'Positive dB: −20·log10|S11|. The card shows RL at f0 and the worst in-band RL across the −3 dB passband.'],
        ['BW', '−3 dB bandwidth', 'fHigh − fLow where S21 falls 3 dB below its peak; FBW = BW / f0. The Smith loop and S11 dip confirm the match.'],
        ['Stopband', 'Rejection', 'For low-pass filters: S21 at a reference frequency beyond the cut-off (1.5×fc here). Higher is better; the target is in the chapter.'],
        ['GD', 'Group delay', 'Derivative of S21 phase; flatness matters for modulated signals. Reported in the tables and on the delay view.'],
        ['Checks', 'Sanity', 'Solver checks, passive/energy behaviour and mesh convergence. A pretty curve with a failed check is not a result.'],
      ].map(([k, t, d]) => `<div class="metric"><div class="m-k">${k}<small>${t}</small></div><div class="m-v">${d}</div></div>`).join('');
      const rows = ctx.filters.map(d => {
        const p = d.published || {};
        let target = '';
        if (d.id === 'f-teray-5g') target = 'cut-off 7.89 GHz · VNA LPF2.s2p';
        else if (d.id === 'f-teray-8g') target = 'cut-off 4.88 GHz · VNA LPF1.s2p';
        return `<tr>
          <td class="c">${esc(d.code)}</td>
          <td><span class="b">${esc(d.short)}</span><span class="s">${esc(d.board)}</span></td>
          <td>${esc(d.stackup.title.replace(' · 2 layers', ''))}</td>
          <td>${esc(target)}</td>
          <td>${esc(BENCH_WORD[d.provenance] || d.provenance)}</td>
        </tr>`;
      }).join('');
      return `${phead({ kicker: 'Part II · Filters', num: '09', right: 'Metrics & method', dot: 'dot--blue' })}
      <h1 class="title">How we verify a filter</h1>
      <p class="lead">A filter result is four numbers, one overlay and one mesh audit. None of them is the bandpass “f0” card on its own — especially not for a low-pass filter.</p>
      <div class="primer-grid">
        <div>
          <div class="d-sec-h"><span>What we measure</span><span class="h-r">and where CAMView reports it</span></div>
          <div class="metric-list">${metrics}</div>
          <div class="callout callout--warn" style="margin-top:3mm;padding:2.4mm 2.8mm;font-size:7.4pt"><div class="co-ic">!</div><div><b>The low-pass caveat.</b> The Filter metrics card is band-pass shaped: f0 is the highest |S21| and the −3 dB points are found around it. On a low-pass filter the peak sits at the start of the sweep, so <b>F1 and F2 are judged on the −3 dB cut-off crossing and stopband rejection</b>, not on the f0 card. This is a reporting convention, not a solver error — and exactly the sort of thing the report should say out loud. <b>Two-port runs use P1-only excitation:</b> S11 and S21 are reported, S12 = S21 by reciprocity, and S22 is unavailable.</div></div>
        </div>
        <div>
          <div class="d-sec-h"><span>The two boards</span><span class="h-r">filters · 5–8 GHz</span></div>
          <table class="mini-table">
            <thead><tr><th>#</th><th>Board</th><th>Laminate</th><th>Benchmark target</th><th>Source</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
          <div class="d-sec-h" style="margin-top:4mm"><span>The label check</span><span class="h-r">simulation vs the demo cards</span></div>
          <div class="pair-compare">
            <div class="pc-card pc-card--blue"><div class="pc-k">F1 · card said 5 GHz</div><div class="pc-n">7.81 GHz <span style="font-size:8pt;font-weight:500;color:var(--mute)">(−1.0%)</span></div><div class="pc-d">Four paired radial stubs on 20.2 mm. Tracks measured LPF2.s2p (−3 dB at 7.888 GHz).</div></div>
            <div class="pc-card pc-card--copper"><div class="pc-k">F2 · card said 8 GHz</div><div class="pc-n">4.77 GHz <span style="font-size:8pt;font-weight:500;color:var(--mute)">(−2.3%)</span></div><div class="pc-d">Six single stubs on 24.2 mm. Tracks measured LPF1.s2p (−3 dB at 4.877 GHz).</div></div>
          </div>
          <p class="tiny muted" style="margin-top:2mm">Same laminate, two layouts: each simulated cut-off lands within 2.3% of a measured file — the opposite file from the one its demo card named. The model, not the label, said which measurement belongs to which board; the cards are now corrected.</p>
          <div class="callout callout--dark" style="margin-top:3mm;padding:2.4mm 2.8mm;font-size:7.4pt"><div class="co-ic">⌗</div><div><b>Thin lines are a mesh problem first.</b> Both low-pass filters carry a 0.1 mm high-impedance line. At a 0.127 mm cell it is resolved by about one cell and the 20–24 mm boards stay near 1 M cells; a coarser cell smears the line and moves the cut-off. Auto-narrowing protects this; the mesh check tells you whether it was enough.</div></div>
        </div>
      </div>
      <div class="read-strip read-strip--4" style="margin-top:4mm">
        <div class="read-item"><div class="ri-k">Step 1 · Bench</div><div class="ri-t">Find the target</div><div class="ri-d">Published/measured f0, BW, IL, RL and stopband — attributed to its source. For LPFs, the cut-off and rejection.</div></div>
        <div class="read-item"><div class="ri-k">Step 2 · Setup</div><div class="ri-t">Check the model</div><div class="ri-d">Stackup thickness and Dk/Df, ports on signal copper, mesh resolved against the narrowest gap, air box lean.</div></div>
        <div class="read-item"><div class="ri-k">Step 3 · Compare</div><div class="ri-t">Read numbers &amp; overlay</div><div class="ri-d">f0/BW/IL/RL vs the benchmark; S21 overlay RMS and max error; the measured span caveat.</div></div>
        <div class="read-item"><div class="ri-k">Step 4 · Verdict</div><div class="ri-t">Say what it means</div><div class="ri-d">Pass, near or investigate — with the reason, the caveats and what to try next. A disagreement is a result too.</div></div>
      </div>`;
    },
  };
}

/* =============================== ANTENNA PRIMER =============================== */
export function antennaPrimerSpec(ctx) {
  return {
    id: 'antenna-primer',
    kind: 'light',
    footLeft: 'How we verify an antenna',
    footRight: 'Part III · Antennas',
    verify: 'How we verify an antenna',
    toc: { group: 'III', label: 'How we verify an antenna', sub: 'S11, far-field metrics, the one-port convention and the benchmark ladder' },
    render: () => {
      const metrics = [
        ['S11', 'Resonance & match', 'The dip in |S11|: where the antenna is matched, and how deeply. A deep, narrow dip is not better than a shallow, wide one.'],
        ['Bandwidth', '−10 dB span', 'Where S11 stays below −10 dB. For wideband designs (Vivaldi) report the worst point and the share of band covered.'],
        ['Gain', 'Realized gain', 'What you get after dielectric/conductor loss and mismatch. The number a link budget wants; compared to CST/HFSS targets.'],
        ['Directivity', 'Beam focus', 'How tightly the aperture focuses power, independent of loss. Rises with array size; sets the ceiling for gain.'],
        ['Efficiency', 'Radiated ÷ accepted', 'On FR-4 this is the story: 39% in the 2.45 GHz patch benchmark, most of the rest heat in the substrate.'],
        ['Pattern', 'Shape & beam', 'Broadside patch lobe with a suppressed back lobe; end-fire flare for the Vivaldi; array beam and sidelobes for the 2×2.'],
        ['HPBW', 'Beamwidth', 'Half-power width in the E and H planes — a few tens of degrees for patches, wider at the low end of the Vivaldi.'],
        ['F/B · X-pol', 'Cleanliness', 'Front-to-back and cross-polar at broadside: how much goes behind the board and how pure the polarisation is.'],
      ].map(([k, t, d]) => `<div class="metric"><div class="m-k">${k}<small>${t}</small></div><div class="m-v">${d}</div></div>`).join('');
      const rows = ctx.antennas.map(d => {
        let target = '';
        if (d.id === 'a-sadrash-28p5') target = '2.45 GHz · S11 −36.9 dB · 73 MHz · 2.7 dBi';
        else if (d.id === 'a-burak-58-array') target = 'S11 −12.77 dB @ 5.80 GHz · target 8–10 dBi';
        else if (d.id === 'a-selim-vivaldi') target = 'S11 −9.2 dB worst · gain 4.5–8.7 dBi';
        else if (d.id === 'a-n5brg-1420') target = '1420 MHz target · prototype 1447 MHz · untested';
        return `<tr>
          <td class="c c--blue">${esc(d.code)}</td>
          <td><span class="b">${esc(d.short)}</span><span class="s">${esc(d.board)}</span></td>
          <td>${esc(d.stackup.title.replace(' · 2 layers', ''))}</td>
          <td>${esc(target)}</td>
          <td>${esc(BENCH_WORD[d.provenance] || d.provenance)}</td>
        </tr>`;
      }).join('');
      return `${phead({ kicker: 'Part III · Antennas', num: '10', right: 'Metrics & method', dot: 'dot--blue' })}
      <h1 class="title">How we verify an antenna</h1>
      <p class="lead">S11 tells you where it resonates. It does not tell you whether it radiates, where the beam points, or how much of the FR-4 is turning into heat. That is why every antenna run in this report requests a far field.</p>
      <div class="primer-grid">
        <div>
          <div class="d-sec-h"><span>What we measure</span><span class="h-r">S11 from the solve, the rest from the far field</span></div>
          <div class="metric-list">${metrics}</div>
          <div class="callout callout--blue" style="margin-top:3mm;padding:2.4mm 2.8mm;font-size:7.4pt"><div class="co-ic">1</div><div><b>One port is enough — if the far field is requested.</b> Tick <b>P2</b> off, place P1 on the feed, and enable <b>Far field pattern &amp; gain</b> in the 3D setup. Far field needs at least 4 air cells on every side (the defaults are 6 / 12 / 20). The lobe and metrics are computed at the far-field frequency you set — band top by default, or the frequency in the chapter.</div></div>
        </div>
        <div>
          <div class="d-sec-h"><span>The four antennas</span><span class="h-r">antennas · 1.42–5.8 GHz</span></div>
          <table class="mini-table">
            <thead><tr><th>#</th><th>Board</th><th>Laminate</th><th>Benchmark target</th><th>Source</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
          <div class="callout callout--dark" style="margin-top:3.6mm;padding:2.4mm 2.8mm;font-size:7.4pt"><div class="co-ic">?</div><div><b>The benchmark ladder for antennas.</b> Two boards have published CST/openEMS or HFSS models; one cites a CST simulation with 39% efficiency; one was revised after a prototype peaked at 1447 MHz and never rebuilt. Where there is no measurement, the report compares to the simulation that exists and says so.</div></div>
          <div class="callout callout--warn" style="margin-top:3mm;padding:2.4mm 2.8mm;font-size:7.4pt"><div class="co-ic">!</div><div><b>The feed is a lumped port.</b> CAMView does not model the SMA connector, solder joint, coax transition or the finite ground beyond the cut-out. A board that needs a launch model will show a shift; that shift is part of the result, not a bug. Read the pattern shape before the absolute gain.</div></div>
        </div>
      </div>
      <div class="read-strip read-strip--4" style="margin-top:4mm">
        <div class="read-item"><div class="ri-k">Step 1 · Resonance</div><div class="ri-t">Is it on frequency?</div><div class="ri-d">Compare f0 and S11 depth with the benchmark. A 1% shift on FR-4 is within the material’s own uncertainty.</div></div>
        <div class="read-item"><div class="ri-k">Step 2 · Match</div><div class="ri-t">Is the band usable?</div><div class="ri-d">−10 dB bandwidth and worst-case S11 across the intended band; for arrays, the full ISM band.</div></div>
        <div class="read-item"><div class="ri-k">Step 3 · Pattern</div><div class="ri-t">Does it radiate where it should?</div><div class="ri-d">Broadside lobe for patches, end-fire for the Vivaldi, array directivity for the 2×2; HPBW and front-to-back.</div></div>
        <div class="read-item"><div class="ri-k">Step 4 · Efficiency</div><div class="ri-t">What does FR-4 cost?</div><div class="ri-d">Directivity, gain and radiation efficiency together: a high directivity with a low gain means the substrate is eating the power.</div></div>
      </div>`;
    },
  };
}

/* =============================== DESIGN PAGE =============================== */
function splitTitle(name) {
  const m = name.match(/^(.*?)\s+—\s+(.+)$/);
  if (m) return `${esc(m[1])} <span class="thin">— ${esc(m[2])}</span>`;
  return esc(name);
}

export function designPageSpec(ctx, d) {
  const isFilter = d.kind === 'filter';
  const partLabel = isFilter ? 'Part II · Filters' : 'Part III · Antennas';
  const run = ctx.run(d.id);
  return {
    id: `design-${d.id}`,
    kind: 'light',
    footLeft: `${d.code} · ${d.id}`,
    footRight: partLabel,
    verify: d.name.split('—')[0].trim(),
    toc: { group: isFilter ? 'II' : 'III', code: d.code, label: d.name, sub: d.id, kind: d.kind },
    render: () => {
      const v = ctx.verdict(d.id, { large: true });
      const { rows } = ctx.metricRows(d);
      const meta = ctx.runMeta(run);
      const m = d.setup && d.setup.matrix ? d.setup.matrix : {};
      const pending = v.pending;
      const mainSlot = 'extra';
      const thumbSlot = 'results';
      const mainCap = (d.captions || {})[mainSlot] || (isFilter ? 'S21/S11 with the measured benchmark.' : 'Far-field pattern at the far-field frequency.');
      const main = ctx.designShot(d, mainSlot, {
        tag: isFilter ? 'OVERLAY · S21 / S11' : 'FAR FIELD · E/H POLAR CUTS',
        caption: mainCap,
        fig: true,
        ratio: '16x9.4',
      });
      const thumbA = ctx.designShot(d, 'board', {
        tag: 'BOARD · RF AREA',
        caption: isFilter ? 'Board view with the RF area around the filter.' : 'Board view with the RF area around the antenna.',
        fig: true,
        ratio: '16x9',
      });
      const thumbB = ctx.designShot(d, thumbSlot, {
        tag: isFilter ? 'RESULT · 3D FULL-WAVE' : 'RESULT · S11 + 3D',
        caption: isFilter ? 'CAMView result: S-parameters, 3D view and filter metrics.' : 'S11, Smith, Zin and the 3D view.',
        fig: true,
        ratio: '16x9',
      });
      const pubRows = ((d.published && d.published.rows) || []).map(([k, val]) => `<div class="r"><span class="k">${esc(k)}</span><span class="v">${esc(val)}</span></div>`).join('');
      const stackRows = ((d.stackup && d.stackup.rows) || []).map(([k, val]) => `<div class="r"><span class="k">${esc(k)}</span><span class="v">${esc(val)}</span></div>`).join('');
      const KEEP_SETUP = ['Ports', 'Sweep', 'Mesh / air', 'Far field'];
      const setupRows = ((d.setup && d.setup.rows) || []).filter(([k]) => KEEP_SETUP.includes(k)).map(([k, val]) => `<div class="r"><span class="k">${esc(k)}</span><span class="v">${esc(val)}</span></div>`).join('');
      const teaches = (d.teaches || []).map((t, i) => `<div class="t"><span class="t-n">${String(i + 1).padStart(2, '0')}</span><span>${esc(t)}</span></div>`).join('');
      const caveats = (d.caveats || []).map(c => `<div class="cv"><span>${esc(c)}</span></div>`).join('');
      const tableRows = rows.map(r => {
        const camCell = r.cam !== null && r.cam !== undefined
          ? esc(r.cam)
          : (pending ? '<span class="pend">Awaiting run</span>' : '<span class="pend" style="color:var(--mute);border:0">not recorded</span>');
        return `<tr>
          <td class="metric-n">${esc(r.label)}${r.sub ? `<span class="sub" style="display:block;font-family:var(--mono);font-size:5.6pt;color:var(--mute);margin-top:0.5mm;letter-spacing:0.02em">${esc(r.sub)}</span>` : ''}</td>
          <td>${esc(r.pub)}</td>
          <td>${camCell}</td>
          <td class="delta">${r.delta ? esc(r.delta) : '—'}</td>
        </tr>`;
      }).join('');
      const runline = pending
        ? `<span class="runstat runstat--pending">awaiting final run</span><span class="runstat">mesh <b>${esc(m.mesh || '—')}</b></span><span class="runstat">air <b>${esc(m.air || '—')}</b></span><span class="runstat">far field <b>${esc(m.farfield || 'off')}</b></span><span class="runstat">ports <b>${esc(m.ports || '—')}</b></span><span class="runstat">exc <b>${esc(m.excitation || 'P1 only')}</b></span>`
        : [
            meta.solver ? `<span class="runstat">solver <b>${esc(meta.solver)}</b></span>` : '',
            meta.cells ? `<span class="runstat">mesh <b>${esc(meta.cells)} cells</b></span>` : '',
            meta.solve ? `<span class="runstat">solve <b>${esc(meta.solve)}</b></span>` : '',
            meta.checks ? `<span class="runstat">checks <b>${esc(meta.checks)}</b></span>` : '',
            m.check && m.check !== 'off' ? `<span class="runstat">mesh check <b>${esc(m.check)}</b></span>` : '',
            has(run.camview && run.camview.energy_decay_db) ? `<span class="runstat">decay <b>${esc(run.camview.energy_decay_db)} dB</b></span>` : '',
            `<span class="runstat">far field <b>${esc(m.farfield || 'off')}</b></span>`,
            `<span class="runstat">exc <b>${esc(m.excitation || 'P1 only')}</b></span>`,
          ].filter(Boolean).join('');
      const verdictCard = `<div class="d-verdict-card is-${v.cls}">
        <div class="vc-main">
          <div class="vc-t">${pending ? 'Decision rule' : (v.note ? 'Assessment' : 'Verdict and decision rule')}</div>
          <div class="vc-d">${esc(v.note || d.decision_rule || '')}${!pending && v.note ? `<div class="tiny muted" style="margin-top:1mm"><b>Decision rule:</b> ${esc(d.decision_rule || '')}</div>` : ''}</div>
          <div class="d-runline">${runline}</div>
        </div>
        <div class="vc-side">${v.badge}</div>
      </div>`;
      const measuredNote = d.measured && d.measured.available ? `<div class="tiny muted" style="margin-top:1.4mm"><b>Measured:</b> ${esc(d.measured.note || '')}</div>` : '';
      const titleHtml = splitTitle(d.name);
      return `<header class="d-head">
          <div class="d-head-main">
            <div class="d-kicker-row">
              <div class="kicker"><span>${esc(partLabel)}</span><span class="k-sep">/</span><span>${esc(d.code)}</span></div>
              <span class="d-code${isFilter ? '' : ' d-code--antenna'}">${esc(d.code)}</span>
              <span class="chip ${isFilter ? 'chip--filter' : 'chip--antenna'}">${isFilter ? 'Filter' : 'Antenna'}</span>
              <span class="chip chip--soft">${esc(d.band)}</span>
              <span class="d-id">${esc(d.id)}</span>
            </div>
            <h1 class="d-title">${titleHtml}</h1>
            <div class="d-meta"><span class="muted" style="font-size:7.4pt">${esc(d.type)}</span><span class="faint">·</span><span class="mono" style="font-size:6.4pt;color:var(--mute)">${esc(d.source.repo)}</span><span class="faint">·</span><span class="mono" style="font-size:6.4pt;color:var(--mute)">${esc(d.source.license)}</span></div>
          </div>
          <div class="d-verdict-box">
            ${v.badge}
            <div class="dv-file">benchmark: ${esc(provShortFor(d))}<br>${esc(d.source.author || '')}</div>
          </div>
        </header>
        <div class="d-grid">
          <div class="d-left">
            <div class="d-tagline">${esc(d.tagline)}</div>
            <div class="d-intent">${esc(d.intent)}</div>
            <div class="d-sec">
              <div class="d-sec-h"><span>Published / expected</span><span class="h-r">${esc(d.published && d.published.note ? 'attributed' : '')}</span></div>
              <div class="d-pub">
                <div class="prov"><span class="chip chip--${provClass(d)}">${esc(provShortFor(d))}</span></div>
                <div class="d-kv">${pubRows}</div>
              </div>
            </div>
            <div class="d-sec">
              <div class="d-sec-h"><span>Stackup &amp; run setup</span><span class="h-r">${ctx.isSample ? 'proposed · confirm in Appendix A' : 'final run · recorded in Appendix A'}</span></div>
              <div class="d-kv d-kv--setup">${stackRows}${setupRows}</div>
              ${d.stackup && d.stackup.note ? `<div class="tiny muted" style="margin-top:0.8mm;line-height:1.34">${esc(d.stackup.note)}</div>` : ''}
            </div>
            <div class="d-sec">
              <div class="d-sec-h"><span>What it teaches</span><span class="h-r">transferable</span></div>
              <div class="d-teach">${teaches}</div>
            </div>
            <div class="d-sec">
              <div class="d-sec-h"><span>Caveats</span><span class="h-r">read with the verdict</span></div>
              <div class="d-caveats">${caveats}</div>
            </div>
          </div>
          <div class="d-right">
            <div class="d-main">${main}</div>
            <div class="d-thumbs">${thumbA}${thumbB}</div>
            <div class="d-table-wrap">
              <table class="d-table">
                <thead><tr><th>Metric</th><th>Published / expected</th><th>CAMView</th><th class="num">Δ</th></tr></thead>
                <tbody>${tableRows}</tbody>
              </table>
            </div>
            ${measuredNote}
            ${verdictCard}
          </div>
        </div>`;
    },
  };
}
