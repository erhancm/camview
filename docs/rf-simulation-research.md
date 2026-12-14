# RF simulation research — CAMView

Compiled 2026-12-14 from fetched sources (Rogers/Isola datasheets, Microwaves101,
Crossref); web_search was unavailable, so URLs were checked directly unless *(verify)*.
Values are typicals — state the test frequency; Dk/Df are frequency-dependent.

## 1. Transmission-line topologies on real PCBs

`w` strip width, `t` copper thickness, `h` dielectric height, `h1/h2` above/below an
inner layer, `s` gap, `εr` substrate Dk, `εeff` effective Dk.

**Microstrip** (outer, one plane) — `air / [w,t] / h,εr / GND`.
Params w,t,h,εr,mask,roughness. Every RF board: 50 Ω feeds, matching, antennas.
Quasi-TEM; Z0/εeff from Hammerstad–Jensen 1980 (~1–2 %), dispersion Kirschning–Jansen
1984. ~50 % field in air → lower loss than stripline but radiates and couples; bends,
width steps and mask matter >1 GHz. Mask raises C′ → Z0 drops 2–5 %.
Ref: <https://www.microwaves101.com/encyclopedias/microstrip>

**Coated/embedded microstrip** — same plus `mask` (er≈3.8) or one+ prepreg layers.
Two-dielectric problem; fab coupons with/without mask differ. CAMView does conformal
mask in `trace-sim-cross.js` (verified 2 %).

**Stripline symmetric** — `GND / h/2 / [w,t] / h/2 / GND`.
Z0 ≈ (60/√εr)·ln(4b/0.67π(w+0.8t)); exact Cohn 1955 / Wheeler 1965. Inner-layer
high-speed and RF filters; true TEM, εeff = εr, best isolation with via fences < λ/4,
but narrower strip for 50 Ω → more loss. Non-dispersive in theory; low-f dispersion
from finite conductivity exists.
Ref: <https://www.microwaves101.com/encyclopedias/stripline>, `.../shielded-stripline`

**Stripline asymmetric/offset** — strip off-centre `h1≠h2`; εeff is a weighted mix for
mixed dielectrics. Broadside couplers and layers not at mid-height. Polar/Saturn "offset
stripline"; 2D solve preferred.

**Edge-coupled microstrip** — `[w] s [w]` on `h`. Odd/even modes: Zdiff = 2·Zodd,
Zcommon = Zeven/2, k = (Zeven−Zodd)/(Zeven+Zodd). 100 Ω pairs (USB, HDMI, PCIe, Ethernet,
LVDS) and coupled-line filters. Mode velocities differ (even/odd dispersion) → mode
conversion, EMI, NEXT/FEXT. Refs: Kirschning–Jansen 1984; Microwaves101 edge-coupled.

**Broadside-coupled stripline** — two strips on adjacent inner layers, overlapping.
Tight coupling with loose widths; directional couplers, baluns. Asymmetry → mode conversion.
Ref: <https://www.microwaves101.com/encyclopedias/broadside-coupled-stripline>

**Coplanar waveguide (CPW)** — `GND s [w] s GND` on `h,εr`.
Many w/s pairs give 50 Ω. MMIC/probe pads, RF launches, antenna feeds; costly on FR-4
(gap control, stitching). Quasi-TEM; εeff ≈ (εr+1)/2 for thick substrate; dispersive at
mmWave; parallel-plate mode if backside ungrounded.
Refs: Wen 1969; Simons *Coplanar Waveguide Circuits*; Ghione & Naldi 1987; Microwaves101.

**Grounded CPW (CPWG)** — CPW plus bottom `GND` at h, top grounds stitched with vias
< λ/4. Fields split slot and parallel-plate → Z0 lower; common on EVB/antenna feeds for
easy probing. **Unstitched ground = CPW + microstrip modes coexist** → leakage and
resonances; flag it.

**Slotline** — `GND s GND`, no centre strip. Z0 ~60–200 Ω from s, εr; non-TEM (elliptical),
dispersive, radiates. Mixers, slot antennas, CPW/microstrip transitions. Cohn 1969;
<https://www.microwaves101.com/encyclopedias/slotline>

**Finline** — tapered slotline inside a waveguide channel; waveguide-to-planar transition,
mmWave/radar modules. TE10-like mode, guide dispersion. Meier 1974;
<https://www.microwaves101.com/encyclopedias/finline>

**Differential pairs** — any coupled pair. Rules: matched length/skew, constant gap, no
split reference, symmetric bends/vias. Show Zdiff vs gap, Zodd/Zeven, mode conversion
(Scd21), eye, intra-pair skew. Report mixed-mode S (Sdd/Scc/Scd/Sdc): a 4-port model is
only useful with Sdd21 and Scd21.

**Via transitions** — barrel + pads + antipad + optional stub. L ≈ 0.2–0.5 nH for 1.6 mm
board; pad/antipad capacitance; unused stub → notch at f = c/(4·l·√εeff). Every layer
change; the classic "fails at 10 GHz". Backdrill removes stub; ground vias fix return
path. Visuals: TDR dip, S21 notch, barrel current density, antipad E-field.
<https://www.microwaves101.com/encyclopedias/via-inductance>

**Wire/ribbon** — bond wire 25–75 µm, 0.5–2 mm, ≈1 nH/mm; pads add series resonance.
Ribbon lower L. Hybrids, module-to-PCB, fixtures. Lumped L+R or 3D model.

**SIW** — `GND / via fence •••• / GND`; TE10-like cutoff f_c ≈ c/(2·a_eff·√εr). Rules
p ≤ λg/2 (often λg/10), d/p ≥ 0.5, d < a/5. mmWave antennas, filters, radar 24/60/77 GHz;
low loss, self-shielding; leaky modes if the fence is sparse.
Refs: Deslandes & Wu 2006; <https://www.microwaves101.com/encyclopedias/substrate-integrated-waveguide>

## 2. Stackup materials (RF/high-speed)

Dk/Df at stated f. CTE z ppm/°C (pre/post Tg where published). Cost: $ FR-4 … $$$$ PTFE.

| Material | Dk | Df | f | Tg °C | CTE z | Cost | Use |
|---|---|---|---|---|---|---|---|
| FR-4 generic | 4.2–4.6 (4.4) | 0.017–0.025 | 1 MHz–1 GHz | 130–140 | 50–70 | $ | digital, general ≤1–3 GHz |
| High-Tg FR-4 | 4.2–4.6 | 0.015–0.022 | 1 GHz | 170–180 | 45–60 | $ | lead-free, servers |
| Halogen-free FR-4 | 4.0–4.4 | 0.012–0.020 | 1 GHz | 150–170 | 40–55 | $–$$ | RoHS/halogen mandates |
| Isola FR408HR | 3.72@100M; 3.69@1G; 3.68@2G; 3.64@5G; 3.65@10G | 0.0072@100M; 0.0091@1G; 0.0092@2G; 0.0098@5G; 0.0095@10G | 100M–10 GHz | 190 DSC/230 DMA | 55/230 | $$ | mid-loss backplanes, CAF |
| Isola I-Speed | 3.65@1G → 3.63@10G | 0.0058@1G → 0.0071@10G | 1–10 GHz | 180 | 60/230 | $$ | low-loss epoxy |
| Isola IS680 | 2.80–3.45 grades | 0.0025–0.0035 | 10 GHz | 200 | 44.7/191 | $$$ | RF, PTFE alternative |
| Panasonic Megtron 4 | ≈3.7 | ≈0.005 | 1 GHz | ≈175 | ≈45 | $$ | high-speed backplane *(verify)* |
| Megtron 6 | ≈3.6 | ≈0.002 | 10 GHz | ≈185–200 | ≈45 | $$$ | 10/25/100G |
| Megtron 7 | ≈3.4 | ≈0.0014 | 10 GHz | ≈200 | ≈40 | $$$$ | 112G/224G PAM4 |
| Rogers RO4003C | 3.38 process / 3.55 design | 0.0027 | 10 GHz | >280 | 46 | $$ | low-cost RF, antennas |
| RO4350B | 3.48 / 3.66 | 0.0037 | 10 GHz | >280 | 32 | $$ | 5G, mixed FR-4 stacks |
| RO3003 | 3.00 / 3.16 | 0.0010 | 10 GHz | PTFE | 25 | $$$ | mmWave, stable |
| RO3006 | 6.15 / 6.4 | 0.0020 | 10 GHz | PTFE | 24 | $$$ | high-Dk compact |
| RO3010 | 10.20 / 11.2 | 0.0022 | 10 GHz | PTFE | 16 | $$$ | antenna miniaturization |
| RT/duroid 5880 | 2.20 | 0.0009 | 10 GHz | PTFE | 237 | $$$$ | lowest loss, aerospace |
| 5870 | 2.33 | 0.0012 | 10 GHz | PTFE | 173 | $$$$ | low-loss, better handling |
| 6002 | 2.94 | 0.0012 | 10 GHz | PTFE | 24 | $$$ | dimensionally stable |
| 6010.2LM | 10.20 / 10.7 | 0.0023 | 10 GHz | PTFE | 47 | $$$$ | high-Dk microwave |
| Taconic TLY-5 | ≈2.2 | ≈0.0009 | 10 GHz | PTFE | ≈220 | $$$ | 5880 equivalent *(verify)* |
| TSM-DS3 | ≈3.0 | ≈0.0011 | 10 GHz | PTFE | ≈30 | $$$ | low-loss antennas *(verify)* |
| RF-35 | ≈3.5 | ≈0.0018 | 10 GHz | ≈315 | ≈30 | $$$ | ceramic-PTFE *(verify)* |
| Arlon 25N | ≈3.38 | ≈0.0025 | 10 GHz | >280 | ≈50 | $$$ | microwave *(verify)* |
| Arlon 35N | ≈3.5 | ≈0.002 | 10 GHz | >280 | ≈50 | $$$ | microwave *(verify)* |
| Nelco N7000-2 | ≈3.6 | ≈0.003–0.004 | 1–10 GHz | ≈200 | ≈45 | $$$ | backplanes *(verify)* |
| Polyimide | 3.5–4.2 | 0.008–0.02 | 1 GHz | 250–400 | 20–40 | $$ | flex/rigid-flex |
| BT | 3.7–4.2 | 0.006–0.012 | 1 GHz | 180–250 | 40–60 | $$ | IC substrates |
| Ceramic/PTFE | 2.1–10+ | 0.0002–0.002 | 1–10 GHz | n/a | 3–7 | $$$$ | thin-film, power, mmWave |

Frequency dependence to flag: FR-4 Dk 4.6@1 MHz → 4.2–4.4@1 GHz, Df rises. FR408HR Dk
3.72→3.64 and Df 0.0072→0.0098 over 100 MHz–5 GHz; use the band value. Rogers quotes
**Process** Dk (clamped stripline) vs **Design** Dk (circuit) — ~5 % apart (RO4003C 3.38
vs 3.55); a constant-Dk model is off by that alone. Glass weave/resin content gives
±0.05 spread.

Sources: Isola `https://www.isola-group.com/wp-content/uploads/data-sheets/{fr408hr,i-speed,is680}.pdf`;
Rogers selector guide `https://www.rogerscorp.com/-/media/project/rogerscorp/documents/advanced-electronics-solutions/english/product-selection-guides/high-frequency-electronics-product-selector-guide.pdf`;
Rogers <https://www.rogerscorp.com/advanced-electronics-solutions>; Panasonic
<https://industrial.panasonic.com/ww/products/pt/circuit-board-materials/megtron>;
Taconic <https://www.taconic-add.com/>; Nelco <https://www.parknelco.com/> *(verify)*.

## 3. What high-end EM tools show

- **Keysight ADS** — schematic/layout co-sim, Smith chart with markers, S-param/group-delay
  plots, harmonic balance, envelope, Momentum 2.5D fields, sweeps/optimisation, yield,
  TDR, Touchstone. <https://www.keysight.com/us/en/products/software/pathwave-design-software/pathwave-advanced-design-system.html>
- **Ansys HFSS** — 3D FEM: S-params, 2D/3D far-field patterns, Smith, eye/TDR co-sim, E/B/J
  surface maps, waveguide mode fields, eigenmodes, adaptive mesh, mixed-mode S.
  <https://www.ansys.com/products/electronics/ansys-hfss>
- **CST Studio Suite** — transient/frequency 3D: far field/RCS, surface current density,
  SAR, thermal co-sim, PCB import, sweeps/optimisation.
  <https://www.3ds.com/products/simulia/cst-studio-suite>
- **Cadence Clarity/Sigrity** — 3D/2.5D extraction, TDR, eye, channel sim, PDN heat maps,
  IR drop, differential pairs, de-embedding, cut-out/region isolation.
  <https://www.cadence.com/en_US/home/tools/system-analysis/signal-integrity-and-power-integrity-analysis/clarity-3d-extraction.html>- **Sonnet** — planar MoM: S-params, current density, coupling, Smith, optimisation,
  thick metal, boxed/unboxed. <https://www.sonnetsoftware.com/products/sonnet-suites/>
- **Qucs-S** — open-source schematic, ngspice/SPICE backends, Smith, S-param/AC/transient,
  sweeps. <https://qucs-s.sourceforge.io/>
- **openEMS** — FDTD: 3D fields, far-field, S-params, lumped ports, scripting, VTK.
  <https://www.openems.de/>
- **Saturn PCB Toolkit** — free calculator: microstrip/stripline/CPW, via L/R, current,
  differential pairs. <https://www.saturnpcb.com/pcb_toolkit/>
- **Polar Si9000** — field-solver calculator with 2D sketches for every topology incl.
  coated/offset/broadside; fab sign-off reference. <https://www.polarinstruments.com/>
- **KiCad** — PCB Calculator (microstrip, stripline, CPW, via, differential), waveform
  viewers. <https://docs.kicad.org/9.0/en/pcb_calculator/pcb_calculator.html>

Signature visuals: Smith + markers/Q circles; multi-port S plots with delta markers; TDR
readout; eye with mask/jitter; 2D field + equipotentials; 3D far-field polar; waveguide
mode field; J-surface heat map; sweep families; mesh view.

## 4. UI/UX checklist for the simulation window

Layout: right dock or full-width workspace; board visible with non-selected copper dimmed;
context bar (design → stackup → net → target Z0 → band → Run); summary cards (Z0, εeff,
delay, loss@f, pass/warn); export strip (.s2p, CSV, PNG, HTML, PDF, copy link).

Tabs:
- *Cross-section* — to-scale stack, Dk/Df/height labels, mask/th, field overlay
  (|E| heat / equipotentials), dimension callouts, hover material card.
- *Sweep* — Z0/εeff vs w, s, h, εr (sliders), 50 Ω target line, "solve width for target".
- *S-params* — |S11|/|S21| dB, phase, group delay, conductor/dielectric loss split,
  markers with readouts, optional Smith toggle.
- *TDR* — step response, impedance axis, segment shading, via/bend callouts.
- *Eye* — differential/high-speed; height/width, jitter, mask.
- *Smith* — Z/Y circles, marker → Z, Γ, VSWR, Q.
- *Radiation* — 3D far field, gain, directivity, efficiency.
- *Fields* — E/B/J maps, waveguide mode, cut-plane sliders.
- *Stackup* — fab preset, layer table, material picker at chosen frequency, tolerance
  band, fab check points.
- *Segments* — layer/width/length/reference table, editable widths, loss roll-up.

Interactions: click trace → highlights + cross-section updates; click segment → zoom;
drag width/gap → debounced live re-solve; chart hover → crosshair tooltip (frequency,
value, dominant segment); pin previous run as ghost trace; region isolation (net +
reference planes + stitching vias, rest faded); de-embed with cal-plane marker; tooltips
cite model/assumption ("Hammerstad–Jensen 1980", "Dk Isola FR408HR @5 GHz").

Premium feel: GPU-composited plots, one accent on a dark canvas, no stacked modals,
results in-place; instant 2D feedback, cancellable 3D with status; confidence badges
(measured/calculated/assumed) vs fab check points; self-contained HTML report mirroring
the app; keyboard-first (R run, S sweep, 1–9 tabs, / search), undo, persistence.

## 5. References

- H. A. Wheeler, IEEE Trans. MTT, 1977, DOI 10.1109/TMTT.1977.1129179.
- E. Hammerstad, O. Jensen, "Accurate models for microstrip computer-aided design,"
  IEEE MTT-S, 1980, DOI 10.1109/MWSYM.1980.1124303.
- M. Kirschning, R. H. Jansen, IEEE Trans. MTT 32(1), 1984, DOI 10.1109/TMTT.1984.1132616.
- S. B. Cohn, IRE Trans. MTT 1954 (shielded stripline); IEEE Trans. MTT 1969 (slotline).
- G. Ghione, C. Naldi, Electron. Lett. 1983; IEEE Trans. MTT 1987 (CPW lower ground).
- C. P. Wen, IEEE Trans. MTT 1969 (CPW); K. Meier 1974 (finline).
- D. Deslandes, K. Wu, IEEE Trans. MTT, 2006, DOI 10.1109/TMTT.2006.875807 (SIW).
- D. M. Pozar, *Microwave Engineering*, 4th ed., 2011; B. C. Wadell, *Transmission Line
  Design Handbook*, 1991; E. Bogatin, *Signal and Power Integrity — Simplified*, 3rd ed.
- IPC-2141A; IPC-4101; IPC-TM-650 2.5.5.5 and 2.5.5.9.
- A. R. Djordjevic et al., "Wideband frequency-domain characterization of FR-4 and
  time-domain causality," IEEE Trans. EMC, 2001, DOI 10.1109/15.942607.
- Bockelman & Eisenstadt, IEEE Trans. MTT, 1995, DOI 10.1109/22.475653 (mixed-mode S).
- IBIS Open Forum, Touchstone v2.0, 2009.
- Microwaves101 encyclopedia pages: microstrip, stripline, shielded-stripline,
  coplanar-waveguide, slotline, finline, broadside-coupled-stripline, via-inductance,
  substrate-integrated-waveguide — <https://www.microwaves101.com/encyclopedias/>.

### Notes for CAMView
2D for speed, 3D (NobuRF) for fields/far-field/vias/SIW/mode conversion, linked from the
2D report. Store Dk/Df with frequency; interpolate or fit wideband Debye. Flag modes:
microstrip radiation/λ/2, CPW parallel-plate, SIW leakage if p > λg/2, via stub notch,
differential mode conversion. Add a return-path heat map (split planes are the #1 failure).
