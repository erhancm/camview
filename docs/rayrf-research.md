# RayRF Studio field research (2026-12-18)

Source: public website https://www.rayrf.com (home, `/rf-calculators`, `/docs/editor/parametric`,
sitemap dated 2026-11-26). RayRF Studio 1.2.17 AppImage was not reachable from this host;
findings below are from the published docs and calculator pages. Product pages cite RayRF
Studio 1.2.17-level features (GPU/CPU FDTD, live editor, parametric editor, built-in calculators).

## What RayRF is

- Full-GUI 3D EM simulator (FDTD) for RF PCBs; runs locally on GPU or CPU. Claims 39.6 Gcell/s on
  RTX 5090 (173.7x openEMS) and 4.62 Gcell/s CPU; ~1 s live preview on edits; auto mesh, in-board
  refinement, boundary conditions and air margins from one quality preset; validation suite within
  1 % of VNA measurements.
- 2.5D layer-based editor with PCB-style controls: stackup/layers, geometry, ports/excitation,
  PNG/Gerber/DXF/KiCad/openEMS import; DXF/KiCad-footprint/openEMS export.
- Simulation modes: auto, advanced, mesh regions, boundaries, unit cells, sweeps, run history.
- Results: S-parameters (Smith/polar), radiation pattern (2D/3D), full 3D time-domain field viewer,
  sweeps; CSV, PNG and Touchstone (.s1p/.s2p/.sNp) export; headless CLI and remote runner.

## Parametric system (most interesting gap)

- Named variables with expressions (`+ - * / // % **`, parentheses, trig in degrees, `sqrt abs min
  max floor ceil round exp log log10`, constants `pi`, `e`), optional min/max, groups.
- Any numeric field can bind to an expression (shape params, layer properties, domain/FDTD
  settings, generator params); vertices bind relative to the shape origin; categorical fields do
  not bind. Cycles/undefined names/NaN/infinity are rejected with the offending token.
- Constraint solver (least-squares) keeps relations true while drawing/dragging: coincident,
  point_on_line, point_on_circle, horizontal, vertical, distance, angle, radius, diameter, equal,
  tangent, fix. Redundant dimensions become driven references. Keyboard arming (D/I/H/V/T/N/K/E).
- Generators stamp copies of a master shape (cloners).

## Built-in RF calculators (12)

Microstrip, stripline, patch antenna, inverted-F antenna, CPW, GCPW, differential pair, embedded
microstrip, free-space wavelength, wavelength in dielectric, quarter-wave transformer, Smith
chart. Each page shows inputs, results and an "Analytical calculation" breakdown with references.

CAMView already covers microstrip/stripline/CPW/GCPW/differential pair/width solving/wavelength
and Smith chart in the RF workbench and Stackup Studio. Patch antenna (item 172) and
inverted-F antenna (item 173) are now implemented too.

## Browser-feasible plan (for STATE.md backlog)

1. **Patch antenna calculator** — DONE in item 172. Balanis 4e transmission-line model, substrate
   taken from the Stackup Studio layer (εr, h): W, εeff, ΔL, L, edge Rin from slot conductance
   integrals G1/G12 (Simpson), Hammerstad VSWR<2 bandwidth, λ0/λg. Verified against RayRF's
   published reference numbers (2.45 GHz RO4350B: W 40.082, L 31.578, εeff 3.432, ΔL 0.724,
   Rin 292.6 Ω, BW 1.18 %).
2. **Inverted-F antenna calculator** — DONE in item 173. `www/rf-calc-ifa.js`: finite-substrate
   CPW effective permittivity (Simons 2001 Sec. 4.2, exact K(k)/K(k') via AGM), L =
   λ0/(4√εeff), feed tap W = L/6 (Taga 1992), radiating section, 1.5 mm cutout margin, ground
   extents λ0/4 and λ0/2. Verified against RayRF's published 2.45 GHz reference (er 4.4,
   h 1.6, H 3, Wt 1: L 20.726, W 3.454, εeff 2.178, λ0 122.364, cutout 23.726 × 7.000 mm).
3. **Expression fields in Stackup Studio / RF calculator** — small safe expression parser
   (variables, degree trig, math funcs), binding numeric inputs with cycle/NaN errors shown
   inline. No geometry solver at first; high value for tuning widths/gaps.
4. **Generators/cloners** — stamp N×M copies of a selected shape; CAMView's panel/multi-board
   machinery may already cover most of it — audit before building.
5. **Calculator transparency** — show the formula/steps under each result (RayRF does this);
   cheap UX win for trust.

6. **Quarter-wave transformer calculator** — DONE in item 180. `www/rf-calc-qwt.js`:
   geometric-mean Zt = √(Z1·Z2), pre-match Γ and return loss, Hammerstad-Jensen
   closed-form microstrip widths for source/transformer/load, transformer-section
   εeff, λg and λg/4 length; wired into the Sim Studio RF calculator card with
   analytical steps. Verified against RayRF's 2.45 GHz 50→200 Ω reference on
   0.508 mm Rogers 4350B (εr 3.66): Zt 100 Ω, W1 1.112 mm, Wt 0.278 mm,
   W2 0.022 mm, εeff 2.616, λg 75.65 mm, length 18.912 mm.
7. **Microstrip design from trace width** — DONE in item 181. `www/rf-calc-microstrip.js`
   inverts the width solver: given w on the selected outer layer it returns Z0 and εeff
   from the shared Hammerstad-Jensen zero-thickness closed forms plus λ0, λg and λg/4
   at f0, with analytical steps. Round-trips `RfCalcQwt.widthForZ` within 1 % over
   25–100 Ω, εr 1–10.2 and h 0.2–1.6 mm.

8. **Embedded (covered) microstrip calculator** — DONE in item 182. `www/rf-calc-embedded.js`
   builds on the open-microstrip Hammerstad-Jensen baseline and applies the Wadell 3.5.4
   exponential cover blend RayRF publishes: alpha = 1 - exp(-1.55 h2/h), epsEff =
   epsEffOpen + (erCover - epsEffOpen) alpha, Z0 = Z0Open sqrt(epsEffOpen/epsEff),
   lambda_g from epsEff. Verified against RayRF's 2.4 GHz reference (W 0.5, h 0.4,
   h2 0.2, er 4.4, er,cover 3.4): epsEff 3.316, Z0 62.6 ohm (RayRF 62.56), lambda_g
   68.59 mm; warnings when er,cover differs from er by >50 %.

Field research pass 2 (2026-12-18): all twelve RayRF calculator pages are now covered in
CAMView (microstrip, stripline, patch, IFA, CPW, GCPW, differential pair, embedded
microstrip, free-space wavelength, wavelength in dielectric, quarter-wave transformer,
Smith chart). The RayRF embedded-microstrip page documents the Wadell blend as
conservative for thin soldermask (h2/h << 1), where full-wave EM shows a 0.5-1.5 ohm
further drop; CAMView prints the same caution in its warning path. Next parity avenues
are the parametric constraint solver, sweep/history UX and the 3D field view.

Source URLs: https://www.rayrf.com, https://www.rayrf.com/rf-calculators/patch-antenna-calculator,
https://www.rayrf.com/rf-calculators/ifa-antenna-calculator,
https://www.rayrf.com/rf-calculators/quarter-wave-transformer-calculator,
https://www.rayrf.com/rf-calculators/microstrip-calculator,
https://www.rayrf.com/rf-calculators/embedded-microstrip-calculator,
https://www.rayrf.com/docs/editor/parametric.

## UI comparison pass (item 198, 2026-12-18)

Compared the published interface/editor/results docs and the app screenshots
(`/marketing/app/editor-idf01.webp`, `calculators-patch.webp`, `simulate-pa08.webp`,
`sparams-smith-pa08.webp`, `mesh-preview-idf01.webp`) against the running CAMView
RF Simulation Studio (same demo board, 1400x900 browser).

Already at parity or better in CAMView: F1/? shortcut sheet, keyboard-driven
calculator fields with named variables, analytical steps under each result,
session calculator history with one-click recall, 2D/3D field views and probe,
sweeps, VSWR/return-loss calculator, Smith chart, S-parameters, stackup editor.

Gap fixed in item 198: RayRF's patch calculator shows a dimensioned top-view
preview of the antenna beside the inputs (W and L callouts with arrows and the
feed stub), while CAMView printed numbers only. CAMView now draws inline SVG
top views for the patch and inverted-F results (`www/rf-calc-diagram.js`), scaled
to the real footprint ratio, labelled with the calculated dimensions and exposed
as `role="img"` with an aria-label.

Remaining UI gaps (backlog, largest first):

1. Calculator picker — DONE in item 199: the rail's Calculator select shows one
   group at a time (`www/rf-calc-groups.js`); variables and history stay shared.
2. Variable Studio table — DONE in item 201: per-variable Name/Value/Min/Max
   rows with Add/remove buttons (`www/rf-calc-vartable.js`, `stCalcVar*` in
   `app-sim-studio.js`); Min/Max validate values and fill sweep From/To; rows
   persist in studio settings and history recall restores expressions.
3. Notices panel with warning dismissals keyed to the value that triggered the
   warning; CAMView lists findings but does not remember dismissals.
4. Run history comparison — DONE in item 229 for 2D analyses: every solved result is stored (last 8, persisted), the Runs tab compares A/B metrics with deltas and overlays |S21|/|S11| over the shared band. RayRF's LIVE re-run mode and the 3D full-wave wiring remain: item 230 adds a `kind:'3d'` snapshot adapter (band S11/S21, Zin, mesh cells) to the same store and kind-aware compare/overlay; LIVE re-run (auto re-solve when stackup/geometry changes) needs stored input args and is the next gap after that.
