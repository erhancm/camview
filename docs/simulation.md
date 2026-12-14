# Simulation tab — first draft

Status: **draft** (2026-12-14). Scope: select one trace or net in CAMView and get a
fast transmission-line report from ~1 MHz to a few GHz, using the actual Gerber
geometry and the chosen fab stackup.

**Worked out so far (2026-12-14):**

- Stackup presets now carry `er`, `tand`, `erFreq`, a `mask` model and a
  `check` block with the fab's impedance reference points
  (`www/board3d-stackup.js`).
- A prototype 2D cross-section solver (`www/trace-sim-cross.js`, single
  microstrip, optional conformal mask) agrees with Hammerstad–Jensen within
  2 % and with the fab check points within 2–5 %.
- Verified in `test/board3d-stackup.test.js` and
  `test/trace-sim-cross.test.js`.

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

Prototype status: matches Hammerstad–Jensen within 2 % and the fab check
points within 2–5 %; one microstrip (two conjugate-gradient solves on a
~15k-cell grid) takes about 1–2 s in Node. A UI wants milliseconds, so the
next step is caching per unique cross-section and then a multigrid/WASM
solver; the current runtime is fine for the report path.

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

## 4. Code shape (draft)

Pure solver modules, UMD like the rest, Node-testable:

- `www/trace-sim-cross.js` — **prototype exists**: cross-section builder + 2D
  FDM finite-volume solver for a single microstrip with optional conformal
  mask; Jacobi-preconditioned CG; outputs C, C_air, L, Z0, eps_eff, delay.
  Coupled lines and frequency-dependent R/G still to add.
- `www/trace-sim-line.js` — frequency-dependent RLGC, ABCD cascade, S-params,
  TDR, group delay, attenuation breakdown.
- `www/trace-sim.js` — orchestrates: net/trace → path → unique cross-sections →
  sweep → result object. No DOM.
- `www/app-sim.js` — Simulation tab UI, chart drawing, report/export.
- `test/trace-sim-cross.test.js` — Hammerstad–Jensen comparison and the
  published fab check points; `test/trace-sim.test.js` to follow for the
  cascade.

Data flow:

`selection → {segments[], layer, referenceLayer} + stackup → trace-sim.simulate() → {z0, epsEff, delayPerMm, freq[], s11[], s21[], tdr, loss:{cu,di}} → charts`

Caching: key the 2D solve by `(layer, width, gap, copper t, stackup id)`; a
board typically has 3–10 unique keys.

---

## 5. Report contents (v1)

- Summary: net/trace, length, layer, reference plane, stackup, port Z.
- **Impedance**: Z0 and εeff per cross-section; ideal delay ps/mm; a table of
  each segment with its share of the length.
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
- Solder mask coverage: flooded vs. trace-only, and C1/C2/C3 values — use the
  fab's published mask numbers when present, otherwise a single 15 µm / εr 3.8
  default.
- Copper roughness default per fab (none published by the four above): start
  at 0 µm and let the user set 1–2 µm; label it.
- Where the charts live: inside the right pane (cramped) or a modal report like
  the testpoint report. Draft assumes a modal with an "Export" button.

---

## 7. Deliberately out of scope for v1

- Full-wave 3D (via barrel + stub resonances, connector models, plane cavity
  modes). Later as an optional server-side or exported-model step.
- Eye diagrams (needs a driver/receiver model); can follow once S-params exist.
- Nonlinear / active devices.
