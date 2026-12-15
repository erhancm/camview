# RF showcase research sources

Compiled 2026-12-15 for the CAMView RF showcase (6 primary demo boards: 2 filters + 4 antennas),
plus one **extra capability example** (`f-teray-10g`). This file records where every number comes
from, separates **design intent**, **author simulation** and **VNA measurement**, and lists the
uncertainties that the report and verification scorecard must carry.

> **Runtime change (2026-12-15):** the 2nd primary filter is **`f-teray-8g`** (8 GHz LPF, measured
> `LPF2.s2p`), chosen because the 10 GHz BPF's CPWG launches and 0.1 mm features are too heavy for
> the browser solver. `f-teray-10g` remains in `designs.json` / `measured-summary.json` marked
> `role: "extra capability example"`, `primary: false`; it is not one of the 2 primary filters.

Companion files in this folder:

- `designs.json` - structured dossiers for the 6 primary demo boards plus the extra `f-teray-10g` (7 entries; `role`/`primary` fields mark the split; id, topology, stackup, expected, measured, feed notes, caveats, citations).
- `measured-summary.json` - extracted measured/simulated reference numbers and touchstone/evidence file hashes.
- `touchstone/` - unmodified measured Touchstone files from the Teray repo (`LPF1.s2p` = 5 GHz LPF / `f-teray-5g`; `LPF2.s2p` = 8 GHz LPF / `f-teray-8g`; `10GBPF.s2p` = 10 GHz BPF / extra `f-teray-10g`; 593 KB total).
- `evidence/` - small measured/author images copied for provenance (VNA screenshots, NanoVNA scan, layout previews; 792 KB total).
- `extract_teray_metrics.py` - stdlib-only script that reproduces the Teray metrics from `touchstone/` (`python3 docs/rf-showcase/research/extract_teray_metrics.py`).

Evidence labels used below:

| Label | Meaning |
|---|---|
| **[M]** | VNA / NanoVNA measurement (raw Touchstone, or a published measured plot/table) |
| **[S]** | Author electromagnetic simulation (HFSS, CST, AWR, openEMS) |
| **[D]** | Design intent / target / analytical calculation only - no EM result |
| **[O]** | Our own first-order calculation or digitization, not published by the author |

---

## 0. TL;DR - expected specs and the uncertain cases

| id | Expected (best evidence) | Evidence | Stackup / port flags |
|---|---|---|---|
| `f-teray-5g` | LPF, **-3 dB 4.88 GHz measured**, >40 dB by 5.38 GHz, RL >=13.6 dB | VNA Touchstone `LPF1.s2p` | 4-layer, **0.254 mm RO4350B to ground**; demo omits G1/G2 |
| `f-teray-8g` | LPF, **-3 dB 7.888 GHz measured**, IL <1.1 dB to 7.5 GHz, RL >=11.95 dB, 9-15 GHz >=35.6 dB; re-entry -24.3 dB @15.99 GHz | VNA Touchstone `LPF2.s2p` | 4-layer, **0.254 mm RO4350B to ground**; demo omits G1/G2; P1 left / P2 right at y~6.81, P2 ON |
| `a-sadrash-28p5` | Patch 2.45 GHz, **S11 -36.9 dB, 73 MHz BW, 2.7 dBi realized** | CST sim only | FR-4 1.6 mm, er 4.3/0.025; 1-port bottom edge; P2 off |
| `a-burak-58-array` | 2x2 array, **S11 -12.77 dB @5.80 (HFSS)**, -10 dB 5.57-6.65; gain 8-10 dBi / SLL<-11 dB targets, no peak gain/HPBW published | HFSS only, pre-VNA | FR-4 1.6 mm er 4.4/0.02; 1-port bottom edge; P2 off |
| `a-selim-vivaldi` | **Worst S11 -9.2 dB @2.83 GHz (CST)**, 4.45-8.66 dBi, 2-6 GHz | CST + openEMS sim only | FR-4 1.6 mm; **both layers are radiators**; 1-port at (0,15) mm |
| `a-n5brg-1420` | Target 1420 MHz; **prototype 1447-1453 MHz, -17 dB RL**; revised untested | NanoVNA prototype | FR-4 1.6 mm (Dk unstated); 1-port vertical SMA; P2 off |

Note: for the "4-layer" Teray
boards: use the 0.254 mm RF dielectric height, not the 0.8 mm total board thickness.

**Extra capability example - `f-teray-10g`** (not one of the 2 primary filters; `role: "extra
capability example"`, `primary: false`): 5-pole parallel-coupled BPF with CPWG launches, 4-layer
hybrid (0.254 mm RO4350B, 0.8 mm total), demo omits G1/G2. Measured `10GBPF.s2p`: peak S21
-2.14 dB @10.021 GHz, -3 dB BW 1.388 GHz (9.374-10.762), S11 < -15 dB over 9.502-10.660 GHz,
>50 dB rejection at 8/12-13 GHz. It is kept because it has raw measured S-parameters and shows a
second filter class, but its CPWG launches and 0.1 mm features are too heavy for the browser solver.

---

## 1. Provenance

Upstream commits checked on 2026-12-15 (latest commit on the default branch):

| Repo | Commit | Last commit date |
|---|---|---|
| `TerayTech/microstrip_filters` | `1ae960799e00` | 2025-08-22 |
| `sadrash1382-pixel/patch-antenna-2g45` | `24cc16f8baa1` | 2026-12-04 |
| `burakygzgll/5.8ghz-2x2-patch-array` | `fbcaa14da98f` | 2026-12-01 |
| `SelimSlymn/vivaldi-2-6GHz` | `fd9885b32888` | 2026-11-11 |
| `N5BRG/Patch_Antenna_1420_MHz` | `0102b97d7100` | 2026-06-14 |

Demo Gerbers (`www/demos/<id>/`) were compared with upstream files by MD5: Teray (both boards,
against the `GERBER_5G_LPF.zip` / `GERBER_10GHz_BPF.zip` contents), Sadrash,
Burak and N5BRG all match upstream byte-for-byte. The Selim demo Gerbers are **not**
upstream files: their headers say `G04 CAMView DXF conversion` and they reproduce the DXF layers
in `fabrication/Vivaldi_v2_A.zip` (verified by dimensions and feed/drill positions).

The manifest (`www/demos/demos.json`) was used for ids, names, license fields and file lists.
Discrepancies found against the upstream sources are listed in section 6.

---

## 2. Measured data: what exists and what does not

### 2.1 Teray measured S-parameters (raw Touchstone) - **[M]**

- Keysight E5080B VNA, 2-port correction, 50 ohm, **10 MHz - 18 GHz, 2001 points**, exports dated
  **2025-08-22** (from the Touchstone headers). Files were copied unmodified to `touchstone/`.
- Mapping (README): `LPF1.s2p` = "Low Pass Filter 1 - 5GHz" -> **`f-teray-5g`** (primary);
  `LPF2.s2p` = "Low Pass Filter 2 - 8GHz" -> **`f-teray-8g`** (2nd primary filter); `10GBPF.s2p`
  = "10 GHz Bandpass Filter" -> **`f-teray-10g`** (extra capability example).
- Extracted metrics are in `measured-summary.json` (reproducible with `extract_teray_metrics.py`).
  Headline numbers:
  - **5 GHz LPF (`LPF1`, `f-teray-5g`)**: -3 dB cutoff **4.877 GHz** (relative to a 1 GHz passband
    level of -0.20 dB); IL 0.20 dB @1 GHz, 0.43 dB @2 GHz, 0.61 dB @4 GHz; -20 dB at 5.058 GHz;
    -40 dB at 5.375 GHz; passband RL worst **-13.57 dB @2.376 GHz** (median -20.5 dB over
    0.1-4.5 GHz); stopband 5.5-8 GHz >=42.1 dB; spurious passband **12.59 GHz, -10.1 dB**.
  - **8 GHz LPF (`LPF2`, `f-teray-8g`, 2nd primary filter)**: -3 dB cutoff **7.888 GHz** (relative
    to a 1 GHz level of -0.16 dB); IL 0.16 dB @1 GHz, 0.35 @2, 0.53 @4, 0.64 @6, 0.88 @7,
    1.09 @7.5; -20 dB at 8.497 GHz; -30 dB at 8.805 GHz; -40 dB at 9.103 GHz; passband RL worst
    **-11.95 dB @3.122 GHz** (median -17.8 dB over 0.1-7.5 GHz); 9-15 GHz stopband >=35.6 dB;
    re-entry hump **-24.25 dB @15.99 GHz** and -28.4 dB at the 18 GHz edge.
  - **10 GHz BPF (`10GBPF`, `f-teray-10g`, extra capability example)**: peak S21 **-2.14 dB at
    10.021 GHz** (IL 2.14 dB); S11 at f0 -27.0 dB, S22 -37.9 dB; **-1 dB BW 1.136 GHz**
    (9.500-10.636); **-3 dB BW 1.388 GHz** (9.374-10.762); -10 dB S21 BW 1.731 GHz
    (9.188-10.919); S11 < -15 dB over 9.502-10.660 GHz; rejection -54 dB @8 GHz, -56.5 dB
    @12 GHz, -76 dB @13 GHz.
- No calibration/uncertainty data is included beyond the header "Correction: S11(C 2-Port)"; the
  measured insertion loss includes SMA launches, cables and connector loss.
- Files: [LPF1.s2p](https://github.com/TerayTech/microstrip_filters/blob/main/MEAS_RESULT/LPF1.s2p),
  [LPF2.s2p](https://github.com/TerayTech/microstrip_filters/blob/main/MEAS_RESULT/LPF2.s2p),
  [10GBPF.s2p](https://github.com/TerayTech/microstrip_filters/blob/main/MEAS_RESULT/10GBPF.s2p).

### 2.2 Antennas: measured data available?

| Demo board | Measured? | What exists |
|---|---|---|
| `a-n5brg-1420` | **Prototype only** | NanoVNA scan of the *earlier* prototype (`evidence/n5brg-prototype-nanovna-scan.png`); revised layout untested |
| `a-sadrash-28p5` | No | CST simulation only; `measurements/` is empty |
| `a-burak-58-array` | No | HFSS simulation only; README status "Fab-Ready / Pre-VNA" |
| `a-selim-vivaldi` | No | CST + openEMS simulation only; README "Not yet fabricated or measured" |

There is **no measured antenna Touchstone file anywhere** in the eight upstream repos.
Simulation files that look like measurement data are called out in section 5.

**N5BRG prototype NanoVNA scan** (`PatchAntenna1420_NanoVNA_scan.png`; "NanoVNA Saver 0.6.3
(Sweep: nanovna_2026-06-12 20:58:39 @ 101 points)", start 1.3 GHz, stop 1.6 GHz, 3 MHz/step):

- Marker 1: **1.453 GHz, return loss -17.043 dB, VSWR 1.327**. README: *"the peak tuned signal
  was higher than the goal at 1447 MHz"*.
- Digitized **[O]**: |S11| minimum ~1.452-1.454 GHz; **-10 dB band ~1.435-1.473 GHz
  (~38 MHz)**. The sweep step is 3 MHz, so this is a coarse estimate.
- This is the **prototype**, not the revised 67.46 x 49.00 mm Gerber in the repo.

---

## 3. Per-design facts and quotes

### 3.1 `f-teray-5g` - 5 GHz radial-stub microstrip LPF

- Repo: <https://github.com/TerayTech/microstrip_filters> (MIT).
- README: *"This repository collects several microstrip filters (LPF & BPF), their PCB Gerber
  fabrication files, measured S-parameters..."*; *"Low Pass Filter 1 - 5GHz - LPF1.s2p"*.
  Demo files = `GERBER_5G_LPF.zip` (`FILTERS.*`), hash-verified. `FILTERS2.*` is the 8 GHz LPF
  (not a demo).
- Gerber topology: four shunt radial-stub pairs along a thin main line (each position has a
  0.1 mm stem crossing the main line with a fan-shaped radial stub above and below), 50 ohm
  launches 0.565 mm wide; effectively a 7-element (4 shunt C + 3 series L) ladder. The author
  states no order or design spec.
- Board: **20.19 x 13.72 mm**, **4 copper layers** upstream (`GTL`, `G1`, `G2`, `GBL`; G1/G2/GBL
  are ground planes). Demo includes only `GTL` and `GBL`.
- Stackup: [FAB_DOC.md](https://github.com/TerayTech/microstrip_filters/blob/main/PCB_GERBER_FAB/FAB_DOC.md)
  documents the 4-layer hybrid stackup for the **10 GHz BPF**: *"Board Type: 4-layer hybrid PCB
  (RO4350B + FR-4)"*, *"Overall Thickness: 0.8 mm"*, *"Top Layer (Signal, RO4350B, 0.254 mm
  dielectric)"*, *"Dk: 3.66, Df: 0.0037"*, *"Copper Foil: 1 oz (35 µm) ED copper, plated"*.
  Applying it to the 5 GHz LPF is an inference, strongly supported by the 0.565 mm 50 ohm feed
  (which matches 0.254 mm RO4350B material, not 1.6 mm FR-4) and the identical 4-layer Gerber
  structure. FAB_DOC adds: *"All the test data were measured using PCBs manufactured with a
  Chinese improved version of RO4350B (with lower Df, same Dk)."*
- **[M]** `touchstone/LPF1.s2p`: -3 dB 4.877 GHz; -20 dB 5.058 GHz; -40 dB 5.375 GHz; IL 0.20 dB
  @1 GHz / 0.43 @2 / 0.61 @4; passband RL worst -13.57 dB @2.376 GHz; stopband 5.5-8 GHz
  >=42.1 dB; spurious passband 12.59 GHz at -10.1 dB.
- **Caveats:** manifest says "1 copper layer" (actually 4); stackup is inferred for the LPF;
  no design spec; spurious passband at 12.6 GHz; if CAMView uses 0.8 mm as the microstrip height
  instead of 0.254 mm the response will be badly detuned.

### 3.2 `f-teray-8g` - 8 GHz radial-stub microstrip LPF (2nd primary filter)

- Repo: <https://github.com/TerayTech/microstrip_filters> (MIT). Demo = `GERBER_8G_LPF.zip`
  (`FILTERS2.*`), hash-verified against `www/demos/f-teray-8g/` (`FILTERS2.GTL`, `GBL`, `GKO`,
  `GM1`, `GBP`, `GBS`, `GTP`, `GTS` all match the zip).
- **Why this board:** selected as the 2nd primary filter for the browser showcase because its
  features are larger and simpler than `f-teray-10g` (no CPWG ground frame/via fence, no tilted
  0.27 mm coupled resonators). Reference measurement is `touchstone/LPF2.s2p`.
- Gerber topology (`FILTERS2.GTL`): **six single fan-shaped radial stubs alternating above and
  below** a 0.1 mm high-impedance main line (stub positions ~7.8, 10.0, 12.1, 13.9, 16.5,
  17.8 mm), between 0.565 mm 50 ohm microstrip launches; equivalent to a 6-shunt-C / 5-series-L
  (11-element) low-pass ladder. Same family as the 5 GHz LPF (which uses 4 paired stubs on a
  20.19 mm board); the 8 GHz board is 24.16 mm long.
- Board: **24.16 x 13.72 mm**, origin (0,0) at the lower-left. **4 copper layers** upstream
  (`GTL`, `G1`, `G2`, `GBL`); G1/G2/GBL are full ground planes (24.1638 x 13.7160 mm rectangle
  flash). Demo includes only `GTL` + `GBL`.
- Stackup: same **4-layer hybrid RO4350B/FR-4** family as the other Teray boards - 0.254 mm
  RO4350B top dielectric, 0.8 mm total, 35 um Cu, Dk 3.66, Df 0.0037. **Inferred** from FAB_DOC
  (which documents the 10 GHz BPF), the 0.565 mm 50 ohm feed width and the identical 4-layer
  Gerber structure; FAB_DOC also notes the fab used an improved RO4350B with lower Df, same Dk.
- Ports: **P1** at the left board edge x~0.153 mm, 0.565 mm signal line y 6.523-7.088 mm (centre
  y~6.81 mm); **P2** at the right board edge x~23.954 mm, signal line y 6.528-7.093 mm (centre
  y~6.81 mm). Edge-launch ground pads 5.33 x 4.95 mm sit above/below the signal at each end.
  This matches the runtime port hint (x~0.15/23.95, y~6.8). Keep P2 ON.
- **[M]** `touchstone/LPF2.s2p`: -3 dB cutoff **7.888 GHz** (relative to the 1 GHz level of
  -0.16 dB); -20 dB at 8.497 GHz; -30 dB at 8.805 GHz; -40 dB at 9.103 GHz; IL 0.16 dB @1 GHz,
  0.35 @2, 0.53 @4, 0.64 @6, 0.88 @7, 1.09 @7.5 GHz; passband RL worst **-11.95 dB @3.122 GHz**
  (median -17.8 dB over 0.1-7.5 GHz); 9-15 GHz stopband >=35.6 dB (max -35.57 dB @11.06 GHz;
  deepest -79 dB @13.8 GHz); re-entry hump **-24.25 dB @15.99 GHz** and -28.4 dB at 18 GHz.
- **Caveats:** manifest says "1 copper layer" (actually 4; demo has GTL+GBL only). Stackup is
  inferred for the LPF; use 0.254 mm, not 0.8 mm, as the microstrip height. No design spec is
  published, so expected = measured. Passband RL is worse than the 5 GHz LPF (-11.95 dB worst vs
  -13.57 dB) and S11 rises to -3.3 dB at 8 GHz. Re-entry/spurious: -30 dB is broken over
  15.49-16.30 GHz and S21 is -28.4 dB at 18 GHz; a sweep stopping at 12 GHz will not see it.
  Measured IL includes launches/cables. If the report needs a second filter class (BPF with
  CPWG/via fence), `f-teray-10g` is kept as the extra capability example.

### 3.3 `f-teray-10g` - 10 GHz parallel-coupled BPF, 4-layer hybrid (EXTRA capability example)

- **Role: extra capability example** (`role: "extra capability example"`, `primary: false`). This
  is not one of the 2 primary filters; it is kept because it has raw measured S-parameters and
  shows a second filter class (5-pole parallel-coupled BPF with CPWG launches/via fences), but
  its CPWG launches and 0.1 mm-class features are too heavy for the browser solver. The 2nd
  primary filter is `f-teray-8g`.

- Repo: <https://github.com/TerayTech/microstrip_filters> (MIT). Demo = `GERBER_10GHz_BPF.zip`
  (`10GHz_BPF.*`), hash-verified.
- Gerber topology: **5 edge-coupled half-wave strip resonators** (~9.0 mm long, ~0.27 mm wide,
  tilted ~8.5 deg, overlapping ~4.5 mm) between two CPWG launches; top-layer ground pours are
  stitched by 0.508 mm vias to the inner/bottom ground planes. CPWG trace ~0.59 mm with ~0.70 mm
  gaps (FAB_DOC design: W 0.52 mm, S 0.762 mm, Z0 51.28 ohm).
- Board: **49.16 x 16.71 mm**, **4 copper layers** upstream (`GTL`, `G1`, `G2`, `GBL`); G1/G2/GBL
  are full ground planes. Demo includes only `GTL` + `GBL`.
- FAB_DOC (the authoritative stackup, quoted in 3.2): 4-layer hybrid RO4350B/FR-4, **0.8 mm total
  (+/-10%)**, top signal on **0.254 mm RO4350B**, inner1 ground RO4350B, inner2 ground FR-4,
  bottom ground FR-4, 1 oz (35 um) copper, OSP finish, **Dk 3.66, Df 0.0037**. FAB_DOC notes the
  0.8 mm allocation is *"approximated to ensure the final total thickness is 0.8 mm ± 10%"* and
  that the fab's RO4350B had lower Df, same Dk. Also: *"Conductor Width (W): 0.52 mm; Gap/Spacing
  (S): 0.762 mm; Conductor Length (L): 25.4 mm; Impedance (Z₀): 51.28 Ω (CPWG)"* - the 25.4 mm is
  a design/reference line length, not the ~9 mm board launches.
- **[M]** `touchstone/10GBPF.s2p`: peak S21 **-2.14 dB @10.021 GHz**; -3 dB BW **1.388 GHz**
  (9.374-10.762); -1 dB BW 1.136 GHz (9.500-10.636); S11 < -15 dB over 9.502-10.660 GHz; S11 at
  f0 -27.0 dB; rejection -54 dB @8 GHz, -56.5 dB @12 GHz, -76 dB @13 GHz.
- **Caveats:** manifest says "2 copper layers"; the board is 4-layer and the demo omits G1/G2.
  Using 0.8 mm as the top dielectric height would detune the filter badly (50 ohm line would be
  ~0.9 mm wide, not 0.59 mm). Measured IL includes launches/cables. No design target published.

### 3.4 `a-sadrash-28p5` - 2.45 GHz inset-fed patch, L=28.5 mm variant

- Repo: <https://github.com/sadrash1382-pixel/patch-antenna-2g45> (MIT). German-language README.
- **[D]** Target: 2.45 GHz, S11 < -10 dB in band, 50 ohm; substrate *"FR-4, 1,6 mm, 2 Lagen
  (JLCPCB-Standard)"*; edge-mount SMA. Hand design: W 37.2 mm, L 28.8 mm, y0 10.7 mm, feed
  3.08 mm, inset gap 1 mm (`calc/patch_design.py`).
- **[S]** CST time-domain model (`docs/simulation.md`): *"Substrat 70 × 70 × 1,6 mm FR-4
  (lossy) ... εr = 4,3, tanδ = 0,025"*, PEC ground 70x70 mm, copper t=0.035 mm. Final run 7:
  L=28.5 mm, y0=8.5 mm, **2.450 GHz, S11 -36.9 dB, 51.0+j0.8 ohm, 73 MHz BW (2.414-2.487 GHz)**;
  directivity **6.8 dBi**, radiation efficiency **39% (-4.12 dB)**, realized gain **~2.7 dBi**.
  The hand-calculated L=28.8/y0=10.7 gave 2.419 GHz, -12.9 dB, 32 ohm; the cos^2 inset model was
  off by >2 mm.
- **[M]** **None.** README status: *"🟡 Simulation abgeschlossen – Layout, Fertigung und Messung
  offen"*; `measurements/` contains only `.gitkeep`. The hardware Gerbers/DXFs are committed
  (hardware/README: *"2 Lagen, FR-4, 1,6 mm, 1 oz Cu, 70 × 70 mm"*, *"5 Stück je Variante"* with
  SMA BWSMA-KE-P001), so the status line is stale - fabrication data exists, measurement does not.
- **Caveats:** simulation only; FR-4 Dk spread (~4.1-4.5) moves resonance by roughly ±50 MHz,
  comparable to the 73 MHz BW (author's own note); CST's lossy tanδ=0.025 drives the 39%
  efficiency - CAMView must use lossy FR-4 to match gain; only L=28.5 mm is in the showcase.
  The three variants target er≈4.5 (L=27.8), 4.3 (L=28.5), 4.1 (L=29.2).

### 3.5 `a-burak-58-array` - 5.8 GHz 2x2 corporate-fed patch array

- Repo: <https://github.com/burakygzgll/5.8ghz-2x2-patch-array>. License: hardware
  (pcb/, hfss/) CERN-OHL-P v2; scripts/docs MIT. README badge: *"Status: Fab-Ready / Pre-VNA"*.
- **[D]** Target: 5.80 GHz ISM 5.725-5.875 GHz, S11 < -10 dB at 5.80 GHz, -10 dB BW >=150 MHz,
  gain ~8-10 dBi (FR-4) / ~11-12 dBi (RO4350B), SLL < -11 dB; FR-4 1.6 mm, er=4.4, tanδ=0.02,
  1 oz Cu, ENIG, soldermask-free top RF window; 68x68 mm board. Corporate feed:
  50 ohm -> 100||100 T -> 70.7 ohm lambda_g/4 (7.26 mm) -> 100 ohm branches -> patches.
- **[S]** Ansys HFSS, final v2 model `hfss/03_array_2x2_5p8ghz_v2.aedt` (variables:
  `patch_W=15.73mm`, `patch_L=10.75mm`, `inset_y0=2mm`, `inset_g=0.6mm`, `dx=32mm`, `dy=30mm`,
  `feed_w50=3.08mm`, `qw_w70=1.61mm`, `qw_len=7.26mm`). These match the PCB Gerber exactly
  (patch 15.73 x 10.75 mm, y0 2.0 mm, dx 32, dy 30).
  - Final nominal er=4.4 export `measurements/stage4_fr4_er4p4.s1p`:
    **S11 -12.77 dB @5.80 GHz**; -10 dB band **5.571-6.650 GHz (1.08 GHz)**; S11 minima
    **-15.15 dB @5.70**, -12.91 @6.24, **-15.56 @6.52**; worst in ISM (5.725-5.875) -11.15 dB.
  - er=4.2: -15.23 dB @5.80; er=4.6: -10.56 dB @5.80.
  - RO4350B comparison (`04_array_2x2_ro4350b.aedt`, 0.762 mm, er=3.48, patch 17.27x12.68 mm):
    **-12.35 dB @5.89 GHz**, -10 dB BW ~100 MHz (5.842-5.942); README quotes 90 MHz.
  - README summary table: Stage 3 `S11 = -12.77 dB @ 5.80 GHz (-15.15 dB @ 5.70 GHz)`; Stage 4A
    `-15.23 / -12.77 / -10.56 dB` at er 4.2/4.4/4.6.
- **Gain / pattern (checked 2026-12-15 in response to the lead's request):** the README and
  DESIGN_SPEC publish **no HFSS peak-gain or HPBW numbers**. What is published is targets only:
  *"Hedef Kazanç (Realized Gain): ~8 - 10 dBi (FR-4)"* and *"~11 - 12 dBi"* for the RO4350B
  comparison; *"Yan Lob Seviyesi (SLL): < -11 dB"*; element spacing 0.55-0.60 lambda0
  (~28.5-31.0 mm); and for the 2x1 sub-array step *"kazanç artışı (~+2.5 ile +3 dB)"* (gain
  increase ~+2.5 to +3 dB over a single element, plus E/H-plane symmetry). The v2 `.aedt`
  contains a `Realized Gain Plot1` report definition (`dB(RealizedGainTotal)` vs Theta; FF_3D
  setup 0-180 deg in 5 deg, Phi 0-360 deg in 10 deg) but stores no exported values; `scripts/
  solve_and_inspect.py` says far-field Gain / E-H cuts were read interactively from the HFSS
  FF_3D report and were not exported, and the repo has no far-field files. Pattern expectation:
  broadside, linear polarization (four same-orientation patches fed in phase), dx=32 mm /
  dy=30 mm (~0.62/0.58 lambda0) so no grating lobes. **Our first-order estimates (not author
  data):** single patch realized gain ~3-5 dBi, 2x2 HPBW roughly 40-50 deg.
- **[M]** **None.** README: *"Status: Design & HFSS Verification Complete — Scheduled for PCB
  Fabrication & VNA Testing"*; the VNA checklist is unticked.
- **Trap:** the repo's `measurements/` folder is **not measured data** - all `.s1p` files are
  HFSS exports. Worse, `stage3_2x2_array_sim.s1p` header variables show `patch_L = 10.65mm`,
  `inset_y0 = 1.6mm` (an earlier geometry), while the final PCB/v2 model uses `patch_L = 10.75mm`,
  `inset_y0 = 2mm`. Only `stage4_fr4_er4p4.s1p` (patch_L=10.75, y0=2.0) reproduces the README
  -12.77 dB @5.80 and matches the Gerber.
- **Caveats:** no VNA; resonance minima at 5.70 and 6.52 GHz rather than 5.80; gain/pattern are
  targets only (8-10 dBi, SLL<-11 dB, 2x1 step +2.5-3 dB) and **no HFSS peak gain or HPBW is
  published** - the 40-50 deg HPBW and 3-5 dBi single-element gain in this file are our
  first-order estimates, not author data; the RO4350B comparison used er=3.48 (process value)
  and different patch sizes.

### 3.6 `a-selim-vivaldi` - 2-6 GHz antipodal Vivaldi

- Repo: <https://github.com/SelimSlymn/vivaldi-2-6GHz> (MIT).
- **[D]** Design table: *"Substrate FR-4, 1.6 mm, εr 4.3, tanδ 0.02"*, *"Board 104.0 × 132.8 mm"*,
  *"Feed SMA, pin at (0, 15) mm"*, *"Design A (selected): mouth half-width xc = 47 mm, flare
  length rb = 110 mm"*, array spacing 24 mm. Feed is an antipodal balanced transition: top copper
  is the signal arm and bottom copper is the second radiating arm - neither layer is a ground
  plane (see `evidence/selim-vivaldi-designA-preview.png`).
- **[S]** CST time-domain (`cst/vivaldi_A.cst`, `results/cst/vivaldi_A.s1p`) and openEMS
  cross-check (`scripts/vivaldi_v2.py`):
  - Worst S11 in 2-6 GHz: **-9.2 dB @2.83 GHz (CST)**, **-8.8 dB @2.70 GHz (openEMS)**; max VSWR
    2.06 / 2.14; 87% / 89% of 2-6 GHz below -10 dB.
  - README: *"Both solvers place the only weak region at 2.6–3.0 GHz ... outside it the −10 dB
    band extends from 1.78 to 7.85 GHz."* Our parse of `vivaldi_A.s1p` confirms the -10 dB band
    edges (1.781 and 7.85 GHz) and the 2.58-3.06 GHz weak region, but also shows small
    out-of-band ripples above -10 dB at ~6.54 GHz (-8.65 dB), ~6.75 (-9.04) and ~7.35 (-9.41),
    plus a ~50 MHz touch at 5.21 GHz (-9.96 dB).
  - Realized peak gain: 4.45 dBi @2 GHz, 6.47 @3, 8.66 @4, 8.30 @5, 8.62 @6; front-to-back
    10.7/9.2/9.8/11.8/12.6 dB; HPBW E/H 66/134, 60/104, 40/77, 42/59, 38/50 deg. Beam points
    along +y (flare); E-plane is the board plane.
- **[M]** **None.** README Limitations: *"The matching goal of S11 < −10 dB across 2–6 GHz is
  missed at 2.6–3.0 GHz (worst −9.2 dB in CST, VSWR 2.06). Not yet fabricated or measured."*
- **Caveats:** target vs simulated worst case (goal < -10 dB; worst -9.2 dB CST / -8.8 openEMS
  at 2.7-2.8 GHz); not fabricated/measured; demo Gerbers are CAMView DXF conversions of
  `fabrication/Vivaldi_v2_A.zip` (not author Gerbers); both layers are radiators; the drill file
  also contains four registration holes outside the 104 x 132.75 mm outline at (±62, 0/157.75 mm).
  The two-element direction-finding array (24 mm spacing) is separate.

### 3.7 `a-n5brg-1420` - 1420 MHz hydrogen-line patch

- Repo: <https://github.com/N5BRG/Patch_Antenna_1420_MHz> (CERN-OHL-P-2.0; LICENSE text is
  `cern_ohl_p_v2.txt`). Author: Robert S. Stricklin Jr (N5BRG), June 2026, KiCad 10.
- **[M]** Prototype only: README *"The prototype testing showed the peak tuned signal was higher
  than the goal at 1447 MHz. Then the dimensions of the patch were adjusted to better hit the
  target range. This new version of the antenna has not been built and tested."* NanoVNA scan
  (1.3-1.6 GHz, 101 points, 3 MHz/step): marker **1.453 GHz, RL -17.043 dB, VSWR 1.327**;
  digitized -10 dB band ~**1.435-1.473 GHz (~38 MHz)**.
- **[D]** Revised layout (the demo Gerbers, matching upstream `GerberDrillFiles/` hashes):
  100 x 72 mm board, 1.6 mm thick, R4 corners; F.Cu patch **67.4624 x 48.9966 mm** with all four
  corners chamfered 7.423 mm; feed 2.05 mm wide from the vertical SMA at (100, 130) mm to the
  patch edge at (100, 124.5) mm; no inset/matching network; B.Cu full ground. FR-4
  (*"lower cost FR4 type PCB materials"*); Dk/Df/copper weight not stated.
- **Caveats:** revised layout untested; prototype ~2% high (1447-1453 MHz vs 1420 MHz); prototype
  dimensions not published; simple edge feed (no matching) so S11 may change on the revised
  layout; FR-4 Dk unknown; bandwidth digitized from a coarse NanoVNA screenshot; README warns
  1420 MHz is a protected radio-astronomy band (test only in a shielded environment).

---

## 4. Stackup and port summary

| Board | Stackup used for modelling | Source | Ports / P2 |
|---|---|---|---|
| `f-teray-5g` | RO4350B 0.254 mm over 3 ground planes (+FR-4), 0.8 mm total, 35 um, er 3.66, tanδ 0.0037 | FAB_DOC for BPF; inferred for LPF | 2-port, P1 left edge / P2 right edge, P2 ON |
| `f-teray-8g` | RO4350B 0.254 mm over 3 ground planes (+FR-4), 0.8 mm total, 35 um, er 3.66, tanδ 0.0037 | FAB_DOC for BPF; inferred for LPF | 2-port, P1 left edge x~0.15 / P2 right edge x~23.95, both y~6.81, P2 ON |
| `f-teray-10g` (extra) | RO4350B 0.254 mm + FR-4, 4-layer, 0.8 mm total, 35 um, er 3.66, tanδ 0.0037 | FAB_DOC | 2-port, P1 left edge y~5.6 / P2 right edge y~2.0, P2 ON; extra capability example |
| `a-sadrash-28p5` | FR-4 1.6 mm, 35 um, er 4.3, tanδ 0.025 | README + simulation.md | 1-port bottom edge (x=35, y=0), P2 OFF |
| `a-burak-58-array` | FR-4 1.6 mm, 35 um, er 4.4, tanδ 0.02 | README + DESIGN_SPEC + HFSS | 1-port bottom edge (x~100, y~134), P2 OFF |
| `a-selim-vivaldi` | FR-4 1.6 mm, er 4.3, tanδ 0.02, copper unstated | README | 1-port bottom-edge SMA pin (0, 15), P2 OFF |
| `a-n5brg-1420` | FR-4 1.6 mm, er/Df unstated | README + KiCad | 1-port vertical SMA at (100, 130), P2 OFF |

\* Df not stated by the author; Rogers typical at 10 GHz used.

Critical CAMView setup note for both Teray filters: the demo Gerber sets contain only `GTL` and
`GBL`, while the physical boards are 4-layer with inner ground planes. The RF dielectric height
is **0.254 mm**, not the 0.8 mm board thickness. If the 0.8 mm total is used as the microstrip
height, the feed line widths and filter response will be wrong. Either model a 0.254 mm dielectric
to a ground plane or add the inner grounds (upstream zips contain `G1`/`G2`).

Critical CAMView setup note for `a-selim-vivaldi`: the bottom layer is the second radiating arm,
not a ground plane; the ports/fields must treat it as copper, and the feed is a balanced
antipodal transition.

---

## 5. Simulated files that must not be mistaken for measurements

| File | What it really is |
|---|---|
| `burak/measurements/*.s1p` | **HFSS simulation exports** (despite the folder name `measurements/`). `stage3_2x2_array_sim.s1p` is stale geometry; use `stage4_fr4_er4p4.s1p` (final v2) |
| `selim/results/cst/vivaldi_A.s1p` | **CST simulation** (single element design A) |
| `sadrash/simulation/results/s11_final.txt` | **CST simulation** (run 7: 2.450 GHz, -36.94 dB, 73.8 MHz BW) |
| `teray/MEAS_RESULT/LPF1.s2p`, `LPF2.s2p`, `10GBPF.s2p` | **VNA measurement** (Keysight E5080B) - the only raw measured Touchstone files in this study. LPF1 = 5G primary, LPF2 = 8G primary, 10GBPF = 10G extra |
| `n5brg/PatchAntenna1420_NanoVNA_scan.png` | NanoVNA measurement of the earlier prototype, not the revised layout |

---

## 6. Discrepancies and uncertainties to carry into the report

### 6.1 `demos.json` vs upstream evidence

| Item | `demos.json` says | Source evidence |
|---|---|---|
| `f-teray-5g` | "1 copper layer" | 4-layer upstream Gerber set (GTL + G1 + G2 + GBL); demo subset has GTL+GBL |
| `f-teray-8g` | "1 copper layer" | 4-layer upstream Gerber set (GTL + G1 + G2 + GBL); demo subset has GTL+GBL; selected as the 2nd primary filter |
| `f-teray-10g` | "2 copper layers" | 4-layer hybrid board (GTL + G1 + G2 + GBL); demo subset has GTL+GBL; **extra capability example** (`role: extra`, `primary: false`) |
| `a-burak-58-array` | "S11 -12.77 dB @ 5.80 GHz" | HFSS simulation of final v2 model, **not measured** (pre-VNA); peak gain/HPBW not published (targets only) |
| `a-n5brg-1420` | "revised untested layout" | Correct; prototype measured at 1447-1453 MHz |
| `a-sadrash-28p5` | "simulated", "2.7 dBi" | Correct (CST realized gain; directivity 6.8 dBi, efficiency 39%) |
| `a-selim-vivaldi` | "worst S11 -9.2 dB @ 2.83 GHz", "4.5–8.7 dBi" | Correct (CST simulation; openEMS -8.8 dB @2.70; gains 4.45-8.66 dBi realized) |

### 6.2 Uncertainties flagged by the task (recap)

1. **`a-sadrash-28p5`** - simulation only; no fabrication or VNA measurement (`measurements/`
   empty). The "2.7 dBi" is CST realized gain; 39% efficiency is driven by lossy FR-4
   (tanδ=0.025). FR-4 Dk spread can move resonance ±50 MHz vs 73 MHz BW.
2. **`a-n5brg-1420`** - revised layout untested; only the earlier prototype was measured
   (1447-1453 MHz, RL -17.0 dB, VSWR 1.33). The prototype dimensions are unknown, and the
   revised 67.46 x 49.00 mm patch is intended to move resonance down to 1420 MHz. The -10 dB BW
   (~38 MHz) is digitized from a 3 MHz-step NanoVNA scan.
3. **`a-selim-vivaldi`** - target vs simulated worst case: S11 < -10 dB goal across 2-6 GHz is
   missed at 2.6-3.0 GHz (worst -9.2 dB @2.83 GHz CST; -8.8 dB @2.70 openEMS); not fabricated
   or measured; demo Gerbers are a DXF conversion; bottom layer is a radiator, not ground.
4. **`a-burak-58-array`** - HFSS simulation only (pre-VNA); the -12.77 dB @5.80 GHz is not
   measured; resonance minima at 5.70/6.52 GHz; **peak gain and HPBW are not published** (only
   DESIGN_SPEC targets: 8-10 dBi realized FR-4, 11-12 dBi RO4350B, SLL<-11 dB, 2x1 step
   +2.5-3 dB); `stage3` s1p is stale; RO4350B comparison used er=3.48 and different patch sizes.
5. **`f-teray-8g` (primary) and `f-teray-10g` (extra)** - both are 4-layer hybrid RO4350B/FR-4
   boards (0.254 mm RF dielectric, 0.8 mm total); the demo sets omit inner ground layers G1/G2,
   and using 0.8 mm as the microstrip height will detune. For `f-teray-8g`, the stackup is
   inferred (FAB_DOC covers the 10G BPF), passband RL is only -11.95 dB worst @3.12 GHz, and a
   re-entry hump reaches -24.25 dB @15.99 GHz / -28.4 dB at 18 GHz. For `f-teray-10g`, FAB_DOC's
   layer allocation is approximate, the fab material had lower Df than nominal, and measured IL
   includes launches; it is kept as an extra capability example only.
6. **`f-teray-5g`** - also 4-layer; stackup inferred from FAB_DOC (which covers the 10G BPF);
   no design spec; measured -3 dB 4.877 GHz (not 5.0); spurious passband at 12.59 GHz.
7. **All filter measurements** include connector/launch losses; a clean board-only EM model
   should be expected to show lower insertion loss than the VNA values (this applies to
   `f-teray-8g`, `f-teray-5g` and the extra `f-teray-10g`).

### 6.3 Other notes

- Gerber origins: `f-teray-8g` is the only Teray demo with origin (0,0) at the lower-left
  (board 24.16 x 13.72 mm; P1 x~0.153, P2 x~23.954, both y~6.81). Non-zero origins:
  `f-teray-5g` (`x 154-174 mm`, `y 106-120 mm`), `f-teray-10g` (`x 5-54`, `y -4.5..12`),
  Burak (`x 66-134`, `y -134..-66`),
  N5BRG (`x 50-150`, `y -136..-64`), Selim (`x -52..52`, `y 10..143`). CAMView should normalise
  to the board bbox.
- `f-teray-8g` uses **6 single radial stubs alternating sides**; `f-teray-5g` uses **4 paired
  stubs** (fan above + below at each position). Both are otherwise the same LPF family.
- The Selim drill file includes four 3.0 mm registration holes outside the board outline
  (at ±62, 0/157.75 mm). They are not part of the antenna board.
- Burak: the PCB patch length is 10.75 mm (not the 11.38 mm stage-1 README value); HFSS v2
  variables and PCB both use 10.75 mm.
- N5BRG board is 100 x 72 mm (not 70x70 or 68x68); the patch is 67.46 x 49.00 mm with 7.42 mm
  corner chamfers (octagon).

---

## 7. Files, hashes and origins

### 7.1 Touchstone (`touchstone/`, 593 KB)

| File | Bytes | SHA-256 (16 hex) | Origin | Kind |
|---|---|---|---|---|
| `LPF1.s2p` | 196,799 | `5d2eaeb6bc564251` | [Teray MEAS_RESULT/LPF1.s2p](https://github.com/TerayTech/microstrip_filters/blob/main/MEAS_RESULT/LPF1.s2p) | measured VNA, 5 GHz LPF = primary `f-teray-5g` |
| `LPF2.s2p` | 197,255 | `0876c1ba9d79c444` | [Teray MEAS_RESULT/LPF2.s2p](https://github.com/TerayTech/microstrip_filters/blob/main/MEAS_RESULT/LPF2.s2p) | measured VNA, 8 GHz LPF = primary `f-teray-8g` |
| `10GBPF.s2p` | 196,689 | `9f476962f45eeef3` | [Teray MEAS_RESULT/10GBPF.s2p](https://github.com/TerayTech/microstrip_filters/blob/main/MEAS_RESULT/10GBPF.s2p) | measured VNA, 10 GHz BPF = extra `f-teray-10g` |

All three: `# Hz S dB R 50`, 2001 points, 10 MHz - 18 GHz; header: Keysight E5080B, 2-port
correction, 2025-08-22.

### 7.2 Evidence images (`evidence/`, 295 KB)

| File | Bytes | SHA-256 (16 hex) | Origin |
|---|---|---|---|
| `n5brg-prototype-nanovna-scan.png` | 187,869 | `229084efe39f0908` | [N5BRG PatchAntenna1420_NanoVNA_scan.png](https://github.com/N5BRG/Patch_Antenna_1420_MHz/blob/main/PatchAntenna1420_NanoVNA_scan.png) |
| `selim-vivaldi-designA-preview.png` | 67,527 | `2e633924b631dd11` | `fabrication/preview.png` inside [Vivaldi_v2_A.zip](https://github.com/SelimSlymn/vivaldi-2-6GHz/blob/main/fabrication/Vivaldi_v2_A.zip) |
| `burak-pcb-layout-preview.png` | 46,813 | `e898e33aaae4dc6c` | [burak pcb/pcb_layout_preview.png](https://github.com/burakygzgll/5.8ghz-2x2-patch-array/blob/main/pcb/pcb_layout_preview.png) |

Full per-file hashes and the same origins are in `measured-summary.json` `files[]`.

---

## 8. License summary (verified against files in the repos)

| Repo | `demos.json` | Actual |
|---|---|---|
| TerayTech/microstrip_filters | MIT | **MIT** (LICENSE + README) |
| sadrash1382-pixel/patch-antenna-2g45 | MIT | **MIT** (LICENSE + README) |
| burakygzgll/5.8ghz-2x2-patch-array | CERN-OHL-P-2.0 | **Hardware CERN-OHL-P v2** + scripts/docs **MIT** (LICENSE, LICENSE-HARDWARE) |
| SelimSlymn/vivaldi-2-6GHz | MIT | **MIT** (LICENSE + README) |
| N5BRG/Patch_Antenna_1420_MHz | CERN-OHL-P-2.0 | **CERN-OHL-P-2.0** (README + cern_ohl_p_v2.txt) |
