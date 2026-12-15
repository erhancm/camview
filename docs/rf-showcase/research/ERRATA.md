# Errata — TerayTech low-pass demo labels

The CAMView simulation runs in the showcase report showed that the two TerayTech
radial-stub low-pass demo boards were labelled the other way round in the demo
catalogue:

| Demo id (folder) | Copper files | Geometry | Simulated −3 dB | Matches measured |
|---|---|---|---|---|
| `f-teray-5g` | `FILTERS.*` | 20.2 × 13.7 mm, 4 paired radial stubs | 7.81 GHz | **LPF2.s2p** (8 GHz, measured 7.888 GHz) |
| `f-teray-8g` | `FILTERS2.*` | 24.2 × 13.7 mm, 6 single radial stubs | 4.77 GHz | **LPF1.s2p** (5 GHz, measured 4.877 GHz) |

The upstream README ties `LPF1.s2p` / `GERBER_5G_LPF.zip` to 5 GHz and
`LPF2.s2p` / `GERBER_8G_LPF.zip` to 8 GHz. The copper-to-measurement mapping
above is the one the overlay confirms: with the opposite pairing the full-band
RMS error is 18–21 dB, while with the pairing above it is 4.5–5.2 dB.

`www/demos/demos.json` now swaps the `name` and `specs` strings of the two demo
entries so each card matches its copper and measured response. The historical
demo ids/folder names are kept unchanged. The report sweeps, benchmarks and
dossiers in `report/data/designs.json` use this corrected mapping and score each
copper board against the measured Touchstone it actually reproduces.
