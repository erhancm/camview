# RF simulation tab — first draft

Licence: CAMView is AGPL-3.0 from 2026-12-14. The 3D full-wave check runs the bundled
[NobuRF](https://github.com/Llompi/NobuRF-Public) engine (`third_party/noburf`, pinned
submodule, built into `/noburf/` by the Dockerfile) through a CAMView-owned headless bridge
page; its source is in that submodule as AGPL-3.0 requires. The 2D trace report stays our
own solver.

Status: **draft v1 implemented** (2026-12-14). Scope: select one trace or net in CAMView and get a
fast transmission-line report from ~1 MHz to a few GHz, using the actual Gerber
geometry and the chosen fab stackup.

**Worked out so far (2026-12-14):**

- Stackup presets now carry `er`, `tand`, `erFreq`, a `mask` model and a
  `check` block with the fab's impedance reference points
  (`www/board3d-stackup.js`).
- The 2D cross-section solver (`www/trace-sim-cross.js`) handles an outer
  microstrip (optional conformal mask) and an inner stripline between two
  planes, with different `er` above and below. It agrees with
  Hammerstad–Jensen within 2 %, with conformal mapping for a stripline, and
  with the fab check points within 2–5 %.
- `www/trace-sim-line.js` adds the frequency-dependent RLGC line model:
  skin effect + Hammerstad roughness, wideband Debye dielectric dispersion
  fitted through the stackup's `er`/`tand` at `erFreq`, ABCD cascade through
  the path segments, S11/S21, group delay, conductor/dielectric loss split,
  and a TDR profile from S11.
- `www/trace-sim.js` extracts the copper path of a trace or net from the
  model, maps each design layer to the stackup copper/dielectric layers,
  caches the 2D solve per unique cross-section, runs the sweep, builds the
  pass/warn checks and writes Touchstone `.s2p`.
- `www/app-sim.js` is the UI: a Simulate ribbon tab, right-click a trace on
  the board, links in the item/net properties, a report dialog with target
  and stackup choices, frequency sweep options, summary cards, cross-section
  and segment tables, four charts (S-parameters, loss breakdown, TDR, group
  delay) and `.s2p` / HTML / PNG / print-to-PDF export. Settings are kept in
  `localStorage`.
- Verified in `test/board3d-stackup.test.js`,
  `test/trace-sim-cross.test.js`, `test/trace-sim-line.test.js` and
  `test/trace-sim.test.js`.

---

## 1. What the tab does (user view)

1. Open a design (Gerber / PADS / ODB++), pick the fab stackup preset it was built on.
2. Go to **Simulate** in the ribbon (or right-click a trace → *Simulate*).
3. Select a trace or a net; the app walks the copper path between its two pads
   and lists the segments (width, layer, length, reference plane).
4. Choose the port impedance (default 50 Ω), the frequency range
   (default 1 MHz – 3 GHz, log sweep) and the reference plane if two are possible.
5. **Run** → report with the graphs below, plus a pass / check summary.
6. Export the report (PNG/PDF) and the model as `.s2p` (Touchstone).

The report belongs in the existing right-hand pane (Simulate tab content) and/or
a modal with the charts, reusing the canvas chart style of the testpoint report
(`app-testpoints.js`), so nothing new is needed in the deploy.

---

## 2. Physics: what is fast and accurate enough

For PCB traces up to a few GHz the cross-section is electrically small
(quasi-TEM), so a 2D field solve per unique cross-section plus an S-parameter
cascade is the right model. It is also fast: a 2D electrostatic solve on a
~200×200 graded grid takes tens of milliseconds; the cascade over 200 frequency
points is arithmetic on a few hundred ABCD matrices.

Pipeline:

1. **Path extraction** — ordered polyline of the net/trace, per layer, with
   segment widths. Already possible from the copper connectivity code
   (`gerber-nets.js`).
2. **Cross-section builder** — for each unique (layer, width, neighbour gap,
   copper thickness) combination, build the 2D stack from the stackup preset,
   including solder mask on outer layers if present.
3. **2D solver** — finite-difference Laplace on a graded grid:
   - `C'` with the real dielectrics; `C'_air` with all εr = 1.
   - `L' = μ0 ε0 / C'_air` (quasi-TEM).
   - `Z0 = √(L'/C')`, `εeff = C'/C'_air`, `v = 1/√(L'C')`.
   - Coupled lines: solve the 2-conductor problem for the C/L matrices,
     then even/odd modes → `Zdiff`, coupling (NEXT/FEXT).
4. **Frequency dependence** — beyond the static solve:
   - `R(f)`: DC resistance from the copper cross-section, then skin effect
     (surface impedance) and a roughness factor (Hammerstad, with a roughness
     parameter per stackup; default 0 µm = smooth, 1–2 µm typical HTE).
   - `G(f) = ω C' tanδ_eff(f)`.
   - Dielectric dispersion: wideband (Djordjevic–Sarkar / wideband Debye) fit
     through the published `εr` and `tanδ` at the published frequency (1 GHz
     for the fab presets).
5. **Discontinuities** — v1: bends, width steps and pads as short lumped /
   per-segment models. Vias: later, from the drill spans already parsed
   (barrel inductance, pad capacitance, stub length → quarter-wave notch).
   A long unused via stub is the classic 3D-only effect; flag it in the
   report even before it is modelled.
6. **Cascade** — ABCD (or [S]) per segment × frequency; add 50 Ω ports;
   convert to S. From `S11` get the TDR profile by inverse FFT.

Accuracy expectation for v1: Z0 within a few percent of a 2D field solver on
the same geometry; insertion loss within a couple of dB up to 1–3 GHz on a
10 cm FR-4 line. It does **not** contain radiation, plane-cavity modes,
connector models or a full-wave via; those need a 3D solver (out of scope for
the fast path, see §7).

Solver status: matches Hammerstad–Jensen within 2 % and the fab check points
within 2–5 %; one microstrip cross-section (two conjugate-gradient solves on
a graded grid) takes about 0.5–1.5 s in Node, one stripline about 0.3–0.8 s.
The UI caches per unique `(layer, width)` so a typical net costs one solve per
different trace width (often 1–3). A multigrid/WASM solver is still the way
to make it interactive, but the current runtime is fine for the report path.

CPWG accuracy envelope (item 061, 2026-12-16): the 2D solve is the authority
for thick copper. Against Wadell's closed form (which widens the strip and
narrows the slot by t/2) it agrees within 0.6 % in Z0 and 0.9 % in ε_eff at
t/gap = 0.005, but the closed form falls behind as the sidewalls grow: 2.1 % /
4.6 % at t/gap = 0.09, 3.4 % / 7.5 % at 0.175, 5.0 % / 12.1 % at 0.35. The
reason is that the t/2 rule re-draws the planar geometry, adding capacitance
in air and dielectric alike, so it cannot change ε_eff; real sidewalls add
air-side capacitance (measured 1.2–1.5× the naive 2ε₀t/gap). The solve's own
thickness handling is validated by the microstrip check, which reproduces
Hammerstad–Jensen's sidewall-aware formula within 2 %. Use the closed form
only below t/gap ≈ 0.01 or as a sanity bound; `test/trace-sim-cross.test.js`
pins four converged sweep values instead.

---

## 3. Stackup data: what the fabs publish

The stackup model already has `er` on some dies in
`www/board3d-stackup.js`. It needs per-layer `tand`, an optional solder mask,
and a copper roughness default. Published values found so far:

### JLCPCB (jlcpcb.com/impedance)

- Prepreg Dk: 7628 4.4 · 3313 4.1 · 2116 4.16 · 1080 3.91
- Core Dk: 4.6
- Solder mask: C1 1.2 mil · C2 0.6 mil · C3 1.2 mil · CEr 3.8
- tanδ is **not** published → use 0.02 (FR-4 typical) and label as
  assumption.
- Note: the stackup drawing says 0.2104 mm 7628, but JLCPCB's own
  controlled-impedance guidance uses 7.1 mil for an outer-layer track and
  8.1 mil for an inner-layer one. The preset keeps the drawing thickness
  (the 3D view needs it); its `check` block carries `height: 0.18034`
  (7.1 mil), which is what the published widths are solved at.
- Published/impedance-calculator check points (1 GHz, mask on, layer 1,
  JLC04161H-7628): 50 Ω SE = 0.296 mm (11.66 mil);
  90 Ω pair at 5 mil gap = 0.190 mm each; 100 Ω pair at 5 mil gap = 0.138 mm.

### PCBWay (pcbway.com/multi-layer-laminated-structure.html)

- 7628 RC46% prepreg: Dk 4.74 · core 4.6 (their 4-layer tables)
- 4-layer 1.6 mm, 1 oz outer / 0.5 oz inner, prepreg 0.1855 mm.
- Check point (mask off, 1 GHz): 50 Ω SE = 0.307 mm (12.08 mil).

### OSH Park (docs.oshpark.com/services/four-layer)

- 4-layer: FR408HR; prepreg 0.1999 mm, Dk 3.61 at 1 GHz; core 0.9906 mm,
  Dk 3.66 (Isola FR408HR tables); Df ≈ 0.0095 at 1 GHz (0.0068–0.011 range).
- 1 oz outer, 0.5 oz inner; mask 0.6 mil.

### Eurocircuits (Defined Impedance pool)

- Standard FR-4 IS400: Dk 4.0, Df 0.02.
- Predefined 4/6/8-layer builds, 120 µm prepreg on the outer sections;
  impedance tracks on outer layers referenced to inner layer 1.
- Current CAMView presets for Eurocircuits are nominal only; the Defined
  Impedance builds should be added as verified presets.

### Generic / nominal FR-4

- Dk 4.4, Df 0.02 (label as generic; nominal builds are not impedance builds).

### Model changes (now in the presets)

- Layer object: `{ kind, t, material, er, tand, erFreq }` — `er`/`tand`
  defined at `erFreq` (1 GHz for all presets here; the stackup carries it too).
- Add a mask pseudo-layer to presets that publish one (JLC, OSH Park):
  the stackup-level `mask` object `{ t, er, tand }` (JLC adds `c1/c2/c3`;
  PCBWay is `null` because their calculator ignores mask). Keeping it off the
  layer list means the 3D view and the layer dialog are unaffected.
- `nominal()` fills FR-4 defaults (4.4 / 0.02) so nominal builds are no longer
  `undefined`; the existing "not for impedance" note still applies.
- Each verified preset gets an optional `check` block with the published
  check points (50 Ω width, 90/100 Ω width+gap, layer, height, mask on/off,
  source) so the unit tests can assert the solver against the fab's numbers.

---

## 4. Code shape (implemented)

Pure solver modules, UMD like the rest, Node-testable:

- `www/trace-sim-cross.js` — cross-section builder + 2D FDM finite-volume
  solver for a single microstrip (optional conformal mask) or symmetric /
  asymmetric stripline; Jacobi-preconditioned CG; outputs C, C_air, L, Z0,
  eps_eff, delay. Coupled lines are still to add.
- `www/trace-sim-line.js` — frequency-dependent RLGC, ABCD cascade, S-params,
  TDR, group delay, attenuation breakdown.
- `www/trace-sim.js` — orchestrates: net/trace → path → unique cross-sections →
  sweep → result object + `.s2p`. No DOM.
- `www/app-sim.js` — Simulate ribbon tab / context menu / report dialog,
  chart drawing, report/export.
- Tests: `test/trace-sim-cross.test.js` (Hammerstad–Jensen, stripline conformal
  mapping, fab check points), `test/trace-sim-line.test.js` (RLGC, loss,
  dispersion, cascade, group delay, TDR), `test/trace-sim.test.js` (path
  extraction, stackup mapping, report, Touchstone).

Data flow:

`selection → {segments[], layer, referenceLayer} + stackup → trace-sim.simulate() → {z0, epsEff, delayPerMm, freq[], s11[], s21[], tdr, loss:{cu,di}} → charts`

Caching: key the 2D solve by `(layer, width, gap, copper t, stackup id)`; a
board typically has 3–10 unique keys.

---

## 5. Report contents (v1)

- Summary: net/trace, length, layer, reference plane, stackup, port Z.
- **Impedance**: Z0 and εeff per cross-section; ideal delay ps/mm; a table of
  each segment with its share of the length.
- **Routed path image**: the selected net's trace geometry drawn with one
  colour per path segment, numbered labels and a matching colour swatch in
  the segment table (all copper layers overlaid).
- **S-parameters**: |S11| and |S21| in dB vs log frequency (1 MHz – 3 GHz),
  plus group delay.
- **Loss breakdown**: conductor vs dielectric dB, stacked or two lines.
- **TDR**: impedance vs distance along the trace from S11.
- **Crosstalk** (if neighbours selected): NEXT/FEXT vs frequency.
- **Checks**: target impedance vs actual (tolerance band), impedance
  discontinuities above X %, stub warning (from drill spans), length mismatch
  for a selected differential pair.
- Exports: `.s2p`, PNG/PDF report.

---

## 6. Open questions

- Is a bottom-up **path** always derivable for an arbitrary net (branches,
  stubs, T-junctions)? v1 should simulate the selected *trace* (pad-to-pad),
  net-level only when the net is a simple chain; branch topologies note it.
  Current v1 chains touches and pieces of the same width per layer; when a
  net is drawn as separate pieces (joined through pads/vias) or branches, it
  reports the topology note and cascades them as one series line.
- Solder mask coverage: flooded vs. trace-only, and C1/C2/C3 values — use the
  fab's published mask numbers when present, otherwise a single 15 µm / εr 3.8
  default. Implemented as a conformal mask over a microstrip (thickness and
  εr from the stackup's mask model).
- Copper roughness default per fab (none published by the four above): start
  at 0 µm and let the user set 1–2 µm; label it. Implemented: default 0 µm,
  input in the report dialog, assumption flagged in the checks.
- Where the charts live: a modal report dialog (like the testpoint report)
  with an Export row.

---

## 7. Deliberately out of scope for v1

- Full-wave 3D (via barrel + stub resonances, connector models, plane cavity
  modes). Later as an optional server-side or exported-model step.
- Eye diagrams (needs a driver/receiver model); can follow once S-params exist.
- Nonlinear / active devices.

---

## 8. Implemented in the complete RF simulator (2026-12-14)

Beyond the v1 draft above, the RF simulation feature now includes:

- **CPWG** cross-section (`trace-sim-cross.js`: `cpwg`) alongside microstrip and stripline.
- **Coupled lines**: 2-conductor even/odd solver for edge-coupled microstrip and stripline
  (`trace-sim-coupled.js`: `coupledMicrostrip`, `coupledStripline`, `crosstalk`,
  `diffPairMetrics`). Enabled in the dialog with **Coupled pair** + gap; reports Zdiff,
  Zcommon, coupling k and a NEXT/FEXT chart.
- **Vias and discontinuities**: lumped pi model for via barrels/pads/unused stubs
  (`trace-sim-via.js`: `viaModel`, `viaS`, `viaABCD`), bend/step/pad models
  (`bendModel`, `stepModel`, `padModel`). Vias, bends and width steps are cascaded into the
  response; `report.vias` and `report.discontinuities` feed the report tables.
- **Return-path check**: the reference plane copper under the path is sampled; gaps and a
  missing reference plane raise checks (`report.returnPath`).
- **Validity envelope**: quasi-TEM upper limit from the cross-section (`report.validity`), shown
  as a banner and warned when the sweep exceeds it.
- **De-embedding**: `deembedMm` strips launch length from both ends before solving
  (`report.deembedMm`, `report.originalLengthMm`).
- **Board-level check**: **Check RF nets** checks every net on the RF net list against its own
  target (single-ended Z₀ per section, diff pairs on Zdiff and skew) and lists the results in
  the RF tab beside the board (`www/rf-check.js`, `www/app-sim-rfcheck.js`).
- **Integrated 3D full-wave check**: `trace-sim-noburf.js` builds a NobuRF project for the
  selected net/stackup (outline, copper geometry, stackup, two lumped ports, mesh/band) and
  `www/app-sim-3d.js` sends it to a headless same-origin bridge page (`/noburf/camview.html`)
  that runs the bundled NobuRF FDTD engine in a worker. The engine's own workbench UI is never
  shown: setup, progress, S-parameters, Z_in, checks and `.s2p` export live in the RF simulation
  dialog, in CAMView's own look. Source/AGPL-3.0 notes are at the top of this document.

## 8b. Demo boards for RF testing (2026-12-14)

Three open-source boards are bundled in the demo chooser:

- **AnyLeaf ELRS 2.4 GHz receiver** (MIT, `AnyLeaf/elrs-hardware`): 4-layer KiCad
  Gerbers, SX1280 radio, SE2431 LNA/PA/antenna switch, a 2450FM07D0034 chip antenna
  and two U.FL connectors. Good for RF traces, matching networks, antenna feed and
  3D full-wave checks around 2.4 GHz.
- **Olimex ESP32-EVB rev A** (Apache-2.0, `OLIMEX/ESP32-EVB`): 4-layer KiCad Gerbers
  with the ESP-WROOM-32 module and a LAN8710A Ethernet PHY; the RMII routes between
  them are IC-to-IC traces for signal-integrity and crosstalk testing.
- **LibreVNA** (GPL-3.0, `jankae/LibreVNA`): 6-layer KiCad Gerbers for a 2-port,
  100 kHz to 6 GHz USB vector network analyser. Dense mixed-signal layout with
  controlled-impedance RF paths; a good multi-layer and RF/SI demo.

The chooser also has a separate **Filters & antennas** section with 39
copper-only RF boards, each with a characteristics line from its source
documentation (for example "2×2 corporate-fed patch array · 5.725–5.875 GHz ·
S11 -12.77 dB @ 5.80 GHz"). It covers 4 planar filters (5–22 GHz) and 35
printed antennas (Vivaldi, patch, log-periodic, bowtie, dipole, NFC/RFID,
arrays and printed baluns) with no SMD components. The manifest lives
in `www/demos/demos.json` (`section: "filters" | "antennas"`, `specs`), with
each board's licence and source repository linked on its card.

## 9. Integrated 3D full-wave and the analysis workspace (2026-12-14)

The RF simulation tab is a small analysis workspace now:

- **Setup sidebar** — Target, Stackup (preset + `Edit stackup…`), Ports (P1/P2), Topology,
  Sweep & limits, and 3D full-wave (solver device, mesh cell, air margins, mesh check). A live
  mesh estimate shows the projected cell count (nx×ny×nz) and warns when the cut-out is too
  large; solves above 6 million cells are refused with a hint to pick a shorter trace or a
  coarser cell.
- **Stackup editor** — per-layer copper thickness and, for every dielectric layer, substrate
  material name, thickness, Dk (εr) and Df (tanδ). Mixed dielectrics in one gap can be added
  or removed (`+ layer` / `remove`), so one PCB can carry several materials. Applying saves a
  `Custom — <base>` stackup in `localStorage` (`camview.sim.v1.customStacks`), selected for the
  current fab and design layer count; the 2D solver combines the layers by thickness and the
  3D builder emits each as its own material.
- **Ports** — P1/P2 are auto-detected from the routed path ends (coordinates, signal layer,
  adjacent reference plane, impedance). Every field is editable (X/Y mm, layer, reference
  layer, Z, P2 on/off) and edits are remembered per target; `Auto from path` resets. Manual
  ports drive the 3D full-wave model (the 2D path solve still follows the routed geometry).
- **Topology** — shows the detected segments, total length, signal layers, reference planes
  from the stackup, trace item count, and whether a layer is split into separate chains the
  net is branched or drawn in pieces (branch handling is reported, not simulated as a tree).
- **Result tabs** — Summary (verdict badge + KPI chips + checks, vias, discontinuities),
  S-parameters (dB + a Smith chart of S11), Impedance & TDR, Loss & delay, Coupling (when a
  coupled pair was solved), Tables & path (cross-sections, path segments, routed path image), and
  3D full-wave.
- **Verdict bar** — PASS/REVIEW from the model checks and validity envelope, with Z₀, insertion
  loss, return loss, path length and Zdiff chips.
- **3D full-wave tab** — run/stop, progress bar (mesh size, step, energy decay), solver/grid/
  checks cards, an interactive 3D view of the solved cut-out (board outline/stackup, copper
  layers, ports; drag to orbit, right-drag to pan, wheel to zoom, reset and PNG snapshot),
  field/current overlays (Ez in the substrate, surface current on the top copper, or a cut
  through the optional downsampled field volume), frequency selector, phase slider and
  play/pause for signed fields, |S11|/|S21|, Smith chart and Z_in charts, optional 2D overlay,
  optional far-field E/H plane cuts and gain/directivity facts, solver/model/ports/mesh/checks
  facts, full-wave check list, and exports: Touchstone, S/Z CSV, field-map CSV, far-field CSV
  and a captioned PNG of the 3D view. The sidebar has optional `Record 3D cuts` and
  `Far field` switches (both off by default because they cost solve time/memory; the far-field
  frequency defaults to the band top). The bridge protocol is `ready` / `solve` / `progress` /
  `done` / `error` / `cancelled` messages between the dialog and `/noburf/camview.html`; the
  bridge source is in `deploy/noburf-bridge/` and is copied into the NobuRF build by the
  Dockerfile (the submodule stays a clean upstream checkout). The bridge returns field planes,
  the compacted field volume and far-field cuts as transferable Float32Array buffers; the 3D
  view itself (`www/sim-3d-view.js`) is a self-contained same-origin ES module over the
  vendored three.js and the board view's camera controls, with no inline script or external
  dependencies. A near-field/emissions scan needs `outputs.near_field_mm`, which CAMView's
  project builder does not request; the dialog states that and shows Ez/current maps instead.
- The standalone NobuRF workbench page is still built at `/noburf/` for advanced project editing,
  but CAMView no longer opens it from the RF simulation flow.

## 10. RF structures: simulating a region, not a net (2026-12-14)

Planar filters and antennas are not single routed nets: a coupled-line filter is several
unconnected copper strips that couple through the substrate. CAMView now simulates them as
a **region** target:

- **Draw RF area…** in the RF simulation dialog (or **RF area…** in the Simulate ribbon) puts
  a pick overlay on the board. Drag a rectangle around the filter/antenna; all copper inside
  is exported as metal, including floating islands and pours, clipped to the box. Negative
  polarity is reported and skipped; a region box is the board cut-out.
- `trace-sim-noburf.buildProject({ region: { x0, y0, x1, y1 }, model, stackup, options })`
  takes millimetres, requires one to four enabled ports (one for a single-ended antenna with
  P2 off, two for a coupled filter), maps design copper to stack copper, adds full-board
  ground on adjacent stack layers, and sets a mesh feature warning when the cell is coarser
  than half the smallest copper feature. The gap scan ignores copper pairs that touch,
  overlap or contain each other (a Gerber zone fill exported together with its outline is one
  conductor, not a gap), so a patch is not forced onto a tiny mesh cell by its own outline.
  Region projects also return
  `stats: { copperShapes, layers }`. Conformal copper (`mesh.conformal`) is enabled for
  region exports from the UI (slanted/curved edges are common in filters).
- **RF laminates** fab presets (`Board3DStackup.presets('rf')`): RO4350B 0.254 mm,
  RO4003C 0.508 mm, FR-4 1.6 mm, built with two copper layers by
  `Board3DStackup.rfStackup(material, opts)`. `withGroundPlane(stackup, opts)` adds a bottom
  reference plane to a one-copper stack. A single-layer Gerber (common for microstrip
  filters made for an external ground) defaults the dialog to the RF laminates fab and maps
  its one design layer to L1 over an L2 ground.
- **Ports** work by board click: **Pick…** next to P1/P2 snaps to the nearest copper edge
  and steps 0.2 mm into the metal, setting the signal layer. With a region target, the
  auto ports ignore full-board reference planes and tiny launch pads, choose the copper
  layer carrying the main structure, and place P1/P2 on the left-most and right-most signal
  islands, a little inside the ends. For a single-ended antenna, turn P2 off and pick P1 on
  the feed. `simSetPort` stores them like any manual port, so the same ports feed the 3D
  export.
- **Results**: the 3D full-wave tab adds **filter metrics** from
  `www/trace-sim-filter.js` (f0, −3 dB bandwidth, insertion loss, return loss, worst in-band
  RL) and can overlay a measured `.s1p`/`.s2p` (magnitude curves plus S21 RMS/max error).
  `parseTouchstone`, `groupDelay`, `filterMetrics` and `compareTouchstones` are pure UMD
  modules with tests in `test/trace-sim-filter.test.js`.

The 2D quasi-TEM report stays single-line; on a region target the dialog disables Run 2D and
points to the 3D full-wave tab.

---

## 5. RF Simulation Studio (integrated window)

The Simulate ribbon button (and the trace context menu) opens a full-window
studio. The old classic RF dialog and diff-pair dialog were removed (2026-12-19);
their shared state (target list, build, ports, 3D settings) lives in the hidden
`#simState` block in `index.html` that Studio mirrors.

Layout: setup on the left, visualisation tabs in the middle, live insights on
the right.

**Target & isolation.** Pick a trace, net or RF area. *Draw RF area…* uses the
board picker. *Make cut-out* calls `trace-sim-cutout.js` to crop the model
around the routed path with a configurable margin (default 5 mm), keeping every
layer definition and clipping strokes, polygons, holes and drills to the box.
The cropped model can be the active simulation model for fast analysis on big
boards.

**Stackup Studio.** `app-stackup-studio.js` + `stackup-designer.js` +
`pcb-materials.js`: 34 substrate materials (FR-4 families, Isola FR408HR,
I-Speed, IS680, Panasonic Megtron 4/6/7, Rogers RO4003C/RO4350B/RO3003/3006/
3010, RT/duroid 5880/5870/6002/6010.2, Taconic TLY-5/TSM-DS3/RF-35, Arlon 25N/
35N, Nelco N7000-2, polyimide, BT, PTFE/hydrocarbon, low-cost composites) with
Dk/Df at their test frequency, Tg, CTE, moisture, cost tier and source note.
Build a symmetric stack from a material, add/remove/reorder layers, edit
thickness, Dk and Df, make it symmetric, validate, import/export JSON, and
solve trace width for a target impedance (microstrip, stripline or CPWG) with a
width sweep. *Use for this board* saves it as a custom stackup and picks it.

**One stackup per board.** RF Studio, the RF check, Stackup Studio and the 3D
view share one build: `simSettings.fab` plus the pick saved per fab and copper
count (`simSelectedStack()`, `simStackPick()` in `app-sim.js`; the 3D view
reads it through `window.CAMViewStack` and follows the `camview:stack` event).
Stackup Studio is the only editor; the 3D sidebar's table is read-only. Its
width solver and RF Studio's "Width for Z₀ using stack" both call
`StackupDesigner.findWidth`.

**Transmission-line recognition.** `trace-sim-types.js` catalogues 22 line
topologies and detects the likely one from the design layer, stackup reference
planes, solder mask, same-layer copper edges (coplanar grounds/coupled pairs)
and nearby drills. Large ground pours are reported as a nearby pour and the
trace defaults to microstrip; CPWG remains a listed candidate. The type can be
forced manually; *coated/embedded microstrip*, *stripline*, *CPWG/CPW* and the
coupled variants map onto the 2D solver (`trace-sim.js` `applyLineOverride`),
and width, height, Dk and gap can be overridden in the studio.

**Visualisations.**

- *Fields*: `sim-viz-fields.js` solves the 2D Laplace problem on a graded grid
  for microstrip, coated/embedded microstrip, stripline, asymmetric stripline,
  CPWG/CPW, slotline, edge-coupled and broadside-coupled sections; draws the
  substrate, copper, mask, dimensions, |E|/Ex/Ey/potential heatmap,
  equipotentials and E-field vectors, plus a compact version in the overview.
- *S-parameters* and *Reflection*: `sim-viz-charts.js` premium Smith chart,
  log-frequency magnitude plots, polar S11 and TDR with tolerance band.
- *Loss & delay*: conductor/dielectric loss split and group delay.
- *Waveguide*: `trace-sim-waveguide.js` rectangular TE/TM mode catalogue
  (WR-90 to WR-10 presets), animated 3D waveguide with mode field, mode slice,
  dispersion (λg and wave impedance) and a standing-wave/reflection profile
  from the simulated S11.
- *Radiation*: `sim-viz-radiation.js` normalises the 3D solver's far-field
  cuts, synthesises a 3D grid when only E/H cuts are available, and draws a
  software-rendered 3D lobe, polar cuts and beam metrics (directivity, HPBW,
  front-to-back).
- *3D full-wave*: the existing NobuRF panel is moved into the studio tab and
  keeps its settings, ports, field cuts and far-field output.

**Sweep & model options** add temperature, linear/log sweep, wideband Debye
dispersion on/off, coupled-pair gap, de-embed and roughness; the 2D solver
passes `tempC`, `dispersion` and `sweepLog` through `trace-sim.js`. The Studio
sweep, port impedance and selected stackup are also what the 3D builder uses.

**Solver budget and excitation** are in the 3D full-wave setup. *Excitation* is
**All ports** (the full S matrix, one run per port) or **P1 only** (one run:
S11 and S21 are measured, S12 = S21 by reciprocity, S22 is unavailable — useful
for verifying a filter in half the time). *Energy decay* (default 40 dB) and
*Max steps* (default 20000) trade accuracy for time; a run that stops first
reports an approximate result and a warning. A single-port antenna automatically
takes one run, and its far field is requested at the chosen far-field frequency.

The right rail shows the verdict, key figures, stackup preview and a live RF
calculator (VSWR ↔ return loss, width for Z0 via the stackup designer, guided
wavelength). Exports: Touchstone `.s2p`, HTML report, PNG of the current view.
All new modules are UMD and covered by Node tests (`sim-studio.test.js`,
`trace-sim-types.test.js`, `trace-sim-cutout.test.js`, `pcb-materials.test.js`,
`stackup-designer.test.js`, `sim-viz-fields.test.js`,
`sim-viz-charts.test.js`, `sim-viz-radiation.test.js`,
`trace-sim-waveguide.test.js`).

## 11. Differential pair check (2026-12-15)

A dedicated verifier works on the real two routed nets, not a synthetic
coupled neighbour. `trace-sim-diff.js` is the pure UMD engine. Since
2026-12-19 it runs from the RF net list: a differential entry (with its own
`skewPs` limit, default 10 ps) is checked by **Check RF nets** (`rf-check.js`),
which fails the pair on Zdiff or on any other `verifyPair` warning (skew, gap
spread, overlap, coupled coverage, widths, vias) and lists those under the
row in the RF tab. The old `#simDiffDialog` / `app-sim-diff.js` was removed.

- **Pair selection.** `detectPairs(model)` finds routed nets with matching
  differential names (`USB_D+`/`USB_D-`, `CLK_P`/`CLK_N`, `RX_DP`/`RX_DN`,
  `TX_DP`/`TX_DM`, `_p`/`_n` and similar). Any two routed nets can be selected
  manually; selecting a net on the board pre-picks its detected partner.
- **Length and skew.** Each net's copper centreline is collected on its real
  layers; `TraceSim.simulate` gives per-layer cross-sections and propagation
  delay, so skew accounts for different layers/εeff, not just length. The
  report gives signed length and delay mismatch, skew, phase mismatch and the
  estimated mode-conversion CMRR at the check frequency. A missing
  cross-section falls back to an estimated skew with a warning.
- **Actual gap.** Centerline samples (default 0.1 mm) are matched against
  parallel segments of the other net on the same copper layer (≤20°); the
  edge-to-edge gap is `centerDistance − (wA + wB)/2`. The report lists coupled
  length as a fraction of each net, median/p5/p95/min/max gap, worst deviation
  location, out-of-tolerance length and overlap/short length.
- **Coupled impedance.** Each coupled layer with a run is solved with
  `trace-sim-coupled.js` (`coupledMicrostrip` / `coupledStripline`) at the
  measured median gap and average width, with the fit-up layer spec (mask,
  heights, Dk). Results are weighted by coupled length and checked against
  target Zdiff ± tolerance, with Zcommon, Zodd/Zeven, coupling k and εeff odd.
- **Symmetry.** Widths, copper layer sets, via counts/positions (paired within
  2 mm, stub and layer-span equality) and reference-plane continuity/same
  reference are checked. Verdict is PASS when no check warns, REVIEW
  otherwise.
- **Report.** Cards, checks list, routed-pair geometry map (coupled samples
  coloured by gap tolerance), edge-gap along A with tolerance band, coupled
  section and per-layer length/delay/Z0 tables, plus CSV and HTML export.
  Verified in `test/trace-sim-diff.test.js`.
