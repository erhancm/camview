/* CAMView — fab profiles for panelization.
 *
 * Each value is { v, src, note? }: the number as the fab publishes it and the
 * key of the page it comes from (SOURCES). A rule a fab does not publish is left
 * out; resolve() then takes the Generic value and marks it generic, so the UI
 * can say "(generic)" instead of presenting a guess as the fab's rule.
 * All lengths are mm. Checked against the pages on CHECKED.
 *
 * Pure data and lookups: no DOM. Loaded as a classic script (window.PanelProfiles)
 * and via require() in the Node tests.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PanelProfiles = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const CHECKED = '2026-12-07';

  const SOURCES = {
    'jlc-vcut': 'https://jlcpcb.com/blog/v-cut-panelization-standards',
    'jlc-panel': 'https://jlcpcb.com/help/article/pcb-panelization',
    'jlc-edges': 'https://jlcpcb.com/help/article/specifications-for-adding-process-edges-and-positioning-holes',
    'jlc-bites': 'https://jlcpcb.com/blog/technical-guidance-mouse-bite-panelization-guide',
    'jlc-pcba-faq': 'https://jlcpcb.com/help/article/common-pcba-after-sales-issues-and-faq',
    'pcbway-asm': 'https://pcbway.com/pcb_prototype/Panel_Requirements_for_Assembly.html',
    'pcbway-rails': 'https://pcbway.com/helpcenter/design_instruction/PCB_Panelization__Breakaway_Rails__Fiducial_Marks__Tooling_Holes.html',
    'pcbway-vcut': 'https://pcbway.com/helpcenter/design_instruction/What_is_your_requirements_of_V_cut_.html',
    'pcbway-tabs': 'https://pcbway.com/helpcenter/design_instruction/What_is_your_factory_s_standard_of_panel_by_tab_route_.html',
    'pcbway-cap': 'https://www.pcbway.com/capabilities.html',
    'ec-vcut': 'https://www.eurocircuits.com/Panel-instructions-Vcut-basics',
    'ec-copper': 'https://www.eurocircuits.com/pcb-design-guidelines-copper-layers/',
    'ec-own-panel': 'https://www.eurocircuits.com/technical-guidelines/panel-guidelines/customer-panel-by-customer/',
  };

  // Every rule the panelizer knows, with its meaning (shown in the settings window).
  const RULES = {
    panelMin: { label: 'Panel size, min', unit: 'mm' },
    panelMax: { label: 'Panel size, max', unit: 'mm' },
    railWidth: { label: 'Rail width', unit: 'mm' },
    railMin: { label: 'Rail width, min', unit: 'mm' },
    vcutThicknessMin: { label: 'V-cut board thickness, min', unit: 'mm' },
    vcutThicknessMax: { label: 'V-cut board thickness, max', unit: 'mm' },
    vcutAngle: { label: 'V-cut angle', unit: '°' },
    vcutWeb: { label: 'V-cut residual web', unit: '× thickness' },
    vcutWebMin: { label: 'V-cut residual web, min', unit: 'mm' },
    vcutCopper: { label: 'Copper to score line, min', unit: 'mm' },
    vcutCopperRec: { label: 'Copper to score line, recommended', unit: 'mm' },
    vcutGap: { label: 'Gap between boards (V-cut)', unit: 'mm' },
    vcutSpacing: { label: 'Distance between scores, min', unit: 'mm' },
    vcutJump: { label: 'Jump scoring (score stops inside the panel)', unit: '' },
    vcutConnect: { label: 'Connecting edge, min', unit: 'mm' },
    vcutConnectThin: { label: 'Connecting edge, min (board ≤ 0.8 mm)', unit: 'mm' },
    vcutTolerance: { label: 'Outline tolerance after V-cut (±)', unit: 'mm' },
    millGap: { label: 'Gap between boards (milling)', unit: 'mm' },
    millGapMin: { label: 'Gap between boards (milling), min', unit: 'mm' },
    millEdge: { label: 'Board to panel edge (milling)', unit: 'mm' },
    tabWidth: { label: 'Tab width, min', unit: 'mm' },
    biteDia: { label: 'Mouse-bite hole diameter', unit: 'mm' },
    biteDiaMin: { label: 'Mouse-bite hole diameter, min', unit: 'mm' },
    biteSpacing: { label: 'Mouse-bite spacing (hole edge to edge)', unit: 'mm' },
    biteSpacingMin: { label: 'Mouse-bite spacing, min', unit: 'mm' },
    bitesPerTab: { label: 'Holes per tab', unit: '' },
    tabEvery: { label: 'One tab set per', unit: 'mm of edge' },
    biteInset: { label: 'Mouse-bite holes into the board', unit: '× hole diameter' },
    biteCopper: { label: 'Copper to mouse-bite hole, min', unit: 'mm' },
    fidDia: { label: 'Fiducial copper diameter', unit: 'mm' },
    fidMask: { label: 'Fiducial mask opening', unit: 'mm' },
    fidClear: { label: 'Fiducial clear area (diameter)', unit: 'mm' },
    fidEdge: { label: 'Fiducial centre to panel edge, min', unit: 'mm' },
    fidCount: { label: 'Fiducials per side', unit: '' },
    toolDia: { label: 'Tooling hole diameter', unit: 'mm' },
    toolPlated: { label: 'Tooling holes plated', unit: '' },
    toolCount: { label: 'Tooling holes', unit: '' },
  };

  const r = (v, src, note) => (note ? { v, src, note } : { v, src });

  const PROFILES = [
    {
      id: 'generic', name: 'Generic',
      about: 'Conservative values that satisfy every profiled fab where they agree; the fallback for rules a fab does not publish.',
      notes: [],
      rules: {
        panelMin: r([70, 70], 'generic'), panelMax: r([330, 420], 'generic'),
        railWidth: r(5, 'generic'), railMin: r(5, 'generic'),
        vcutThicknessMin: r(0.8, 'generic'), vcutThicknessMax: r(2.0, 'generic'),
        vcutAngle: r(30, 'generic'), vcutWeb: r(1 / 3, 'generic'), vcutWebMin: r(0.25, 'generic'),
        vcutCopper: r(0.5, 'generic'), vcutCopperRec: r(1.0, 'generic'),
        vcutGap: r(0, 'generic'), vcutSpacing: r(5, 'generic'), vcutJump: r(false, 'generic'),
        vcutConnect: r(5, 'generic'), vcutConnectThin: r(5, 'generic'), vcutTolerance: r(0.5, 'generic'),
        millGap: r(2, 'generic'), millGapMin: r(1.6, 'generic'), millEdge: r(7, 'generic'), tabWidth: r(2, 'generic'),
        biteDia: r(0.6, 'generic'), biteDiaMin: r(0.5, 'generic'), biteSpacing: r(0.35, 'generic'), biteSpacingMin: r(0.3, 'generic'),
        bitesPerTab: r(5, 'generic'), tabEvery: r(50, 'generic'), biteInset: r(1 / 3, 'generic'), biteCopper: r(0.3, 'generic', 'the break leaves a rough edge around the holes; holes reach (inset + ½) × d into the board'),
        fidDia: r(1.0, 'generic'), fidMask: r(2.0, 'generic'), fidClear: r(3.0, 'generic'), fidEdge: r(5, 'generic'), fidCount: r(3, 'generic'),
        toolDia: r(2.0, 'generic'), toolPlated: r(false, 'generic'), toolCount: r(4, 'generic'),
      },
    },
    {
      id: 'jlcpcb', name: 'JLCPCB',
      about: 'JLCPCB standard PCB and SMT assembly.',
      notes: [
        'JLCPCB asks for V-cut lines on the outline layer marked "V-CUT". CAMView writes them to a separate V-cut file: mention that file in the order remarks.',
        'The tooling hole is 2 mm in the design guide; the PCBA FAQ describes 1.152 mm holes that JLCPCB adds itself for assembly.',
      ],
      rules: {
        panelMin: r([70, 70], 'jlc-vcut', 'V-cut panels'), panelMax: r([475, 475], 'jlc-vcut', 'V-cut both ways'),
        railWidth: r(5, 'jlc-edges'), railMin: r(3, 'jlc-vcut', 'load-bearing edge'),
        vcutThicknessMin: r(0.6, 'jlc-vcut', 'not offered for 0.4 mm'),
        vcutAngle: r(25, 'jlc-vcut', 'both sides'), vcutWeb: r(1 / 3, 'jlc-vcut', 'about one third'),
        vcutCopper: r(0.4, 'jlc-vcut', 'from the score centreline'), vcutCopperRec: r(1.0, 'jlc-vcut', '2.0 for tall or stress-sensitive parts'),
        vcutGap: r(0, 'jlc-vcut'), vcutSpacing: r(2, 'jlc-panel', 'stated on one help page only'), vcutJump: r(false, 'jlc-vcut', 'end to end, no skipping'),
        vcutConnect: r(3, 'jlc-vcut'), vcutConnectThin: r(5, 'jlc-vcut'), vcutTolerance: r(0.4, 'jlc-vcut'),
        millGap: r(2, 'jlc-bites', '1.6 or 2 typical'), millGapMin: r(1.2, 'jlc-bites'),
        biteDia: r(0.6, 'jlc-bites'), biteSpacing: r(0.35, 'jlc-bites', '0.35–0.4'), biteSpacingMin: r(0.3, 'jlc-bites', 'smaller is changed to 0.3 without notice'),
        bitesPerTab: r(5, 'jlc-bites', '5–8, not fewer than 5'), tabEvery: r(55, 'jlc-bites', 'a set every 50–60 mm; ≥ 2 per side'), biteInset: r(1 / 3, 'jlc-bites', 'or on the frame centreline'),
        fidDia: r(1.0, 'jlc-edges'), fidEdge: r(3.85, 'jlc-edges', 'centre to panel edge'),
        toolDia: r(2.0, 'jlc-edges'),
      },
    },
    {
      id: 'pcbway', name: 'PCBWay',
      about: 'PCBWay standard PCB and assembly.',
      notes: [
        'PCBWay\'s V-cut page says to keep copper "0–0.5 mm" from the V-cut line; read here as 0.5 mm minimum.',
        'V-cut with a gap between boards needs a gap over 3 mm and rails of at least 5 mm.',
      ],
      rules: {
        panelMin: r([50, 50], 'pcbway-asm', 'assembly'), panelMax: r([330, 530], 'pcbway-asm', 'assembly'),
        railWidth: r(5, 'pcbway-rails', 'options 5/6/7/8/10'), railMin: r(3, 'pcbway-rails'),
        vcutThicknessMin: r(0.6, 'pcbway-cap', 'normal; 0.5–0.6 on request'), vcutThicknessMax: r(2.4, 'pcbway-cap'),
        vcutAngle: r(30, 'pcbway-cap', '20/30/45/60 offered'), vcutWebMin: r(0.25, 'pcbway-cap'),
        vcutCopper: r(0.5, 'pcbway-vcut', 'page says "0–0.5 mm"'),
        vcutGap: r(0, 'pcbway-cap'), vcutJump: r(false, 'pcbway-asm', 'must be continuous'), vcutTolerance: r(0.5, 'pcbway-cap'),
        millGap: r(1.6, 'pcbway-cap'), millGapMin: r(1.6, 'pcbway-cap'),
        tabWidth: r(1.6, 'pcbway-tabs', '2 for tabs without holes'),
        biteDia: r(0.55, 'pcbway-asm', '0.55–0.6 regular'), biteDiaMin: r(0.45, 'pcbway-asm'),
        biteSpacing: r(0.35, 'pcbway-tabs'), biteSpacingMin: r(0.35, 'pcbway-asm'), bitesPerTab: r(5, 'pcbway-asm', '5–6'),
        fidDia: r(1.0, 'pcbway-rails', '1–3 allowed'), fidMask: r(1.7, 'pcbway-asm'), fidClear: r(3.0, 'pcbway-rails', 'radius 3R preferred, 2R min'),
        fidEdge: r(5, 'pcbway-rails'), fidCount: r(3, 'pcbway-rails', 'L shape, asymmetric'),
        toolDia: r(2.0, 'pcbway-rails'), toolPlated: r(false, 'pcbway-rails'), toolCount: r(4, 'pcbway-asm'),
      },
    },
    {
      id: 'eurocircuits', name: 'Eurocircuits',
      about: 'Eurocircuits customer panels (panel designed by the customer).',
      notes: [
        'Eurocircuits advises choosing "Panelised by Eurocircuits" for V-cut jobs.',
        'Copper clearance is given from the board edge (the score runs along it): 0.45 mm on all layers for scored boards.',
      ],
      rules: {
        panelMin: r([50, 50], 'ec-vcut'), panelMax: r([420, 580], 'ec-vcut', 'fabrication; 326 × 426 for assembly'),
        railWidth: r(5, 'ec-vcut', 'all 4 sides, plus 2 for break routing'), railMin: r(5, 'ec-vcut'),
        vcutThicknessMin: r(0.8, 'ec-vcut'),
        vcutCopper: r(0.45, 'ec-copper', 'from the board edge, outer and inner layers'),
        vcutGap: r(0, 'ec-vcut'), vcutSpacing: r(5, 'ec-vcut'), vcutJump: r(false, 'ec-vcut', 'no breaks possible'),
        millGap: r(2, 'ec-vcut', '2 mm router'), millGapMin: r(2, 'ec-vcut'), millEdge: r(7, 'ec-vcut'),
      },
    },
  ];

  const byId = id => PROFILES.find(p => p.id === id) || PROFILES[0];
  const GENERIC = PROFILES[0];

  // Values of one profile with the Generic fallback filled in:
  // { key: { v, src, url, note, generic } }
  function resolve(id) {
    const p = byId(id), out = {};
    for (const k of Object.keys(RULES)) {
      const own = p.rules[k], use = own || GENERIC.rules[k];
      out[k] = { v: use.v, src: use.src, url: SOURCES[use.src] || null, note: use.note || '', generic: !own || use.src === 'generic' };
    }
    return out;
  }
  // Plain numbers only, for the layout and DRC code.
  function values(id) {
    const r = resolve(id), out = {};
    for (const k of Object.keys(r)) out[k] = r[k].v;
    return out;
  }

  return { CHECKED, SOURCES, RULES, PROFILES, byId, resolve, values };
});
