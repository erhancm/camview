// Assembles the full page list in reading order.
import {
  coverSpec, forewordSpec, tocSpec, whySpec, studioSpec,
  tutorial1Spec, tutorial2Spec, tutorial3Spec, how1Spec, how2Spec,
} from './pages-front.mjs';
import {
  scorecardSpec, dividerSpec, filterPrimerSpec, antennaPrimerSpec, designPageSpec,
} from './pages-mid.mjs';
import {
  hurdlesSpec, checklistSpec, capabilitySpec, appendixASpec, appendixBSpec, backCoverSpec,
} from './pages-back.mjs';

export const TOC_GROUPS = [
  { id: 'open', part: '', title: 'Opening' },
  { id: 'I', part: 'I', title: 'The instrument' },
  { id: 'II', part: 'II', title: 'Filters' },
  { id: 'III', part: 'III', title: 'Antennas' },
  { id: 'close', part: '', title: 'Closing & appendices' },
];

export function buildPages(ctx) {
  return [
    coverSpec(ctx),
    forewordSpec(ctx),
    tocSpec(ctx),
    whySpec(ctx),
    studioSpec(ctx),
    tutorial1Spec(ctx),
    tutorial2Spec(ctx),
    tutorial3Spec(ctx),
    how1Spec(ctx),
    how2Spec(ctx),
    scorecardSpec(ctx),
    dividerSpec(ctx, 'filters'),
    filterPrimerSpec(ctx),
    ...ctx.filters.map(d => designPageSpec(ctx, d)),
    dividerSpec(ctx, 'antennas'),
    antennaPrimerSpec(ctx),
    ...ctx.antennas.map(d => designPageSpec(ctx, d)),
    hurdlesSpec(ctx),
    checklistSpec(ctx),
    capabilitySpec(ctx),
    appendixASpec(ctx),
    appendixBSpec(ctx),
    backCoverSpec(ctx),
  ];
}
