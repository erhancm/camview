# CAMView RF Showcase

Field report, tutorial and capability tour of CAMView's RF Simulation Studio:
two filters and four antennas simulated from their Gerbers and compared with
their measured or published benchmarks.

- **Report:** `report/report.html` and its HTML/CSS sources in `report/`; the
  A4 PDF (`report/CAMView-RF-Showcase.pdf`) is built locally and not committed.
- **Rebuild:** from `report/`, run `node build.mjs` (needs Chromium, poppler
  tools `pdfinfo` / `pdftotext`, and `playwright-core`, found as an installed
  package or through `PLAYWRIGHT_CORE=/path/to/playwright-core/index.mjs`). Data comes from `report/data/designs.json` and
  `report/data/sim-results.json`; figures resolve from `report/assets/` and
  `assets/screens/`, `assets/plots/`.
- **Raw runs:** `assets/raw/<design-id>/` holds each run's `result.json`,
  `settings.json`, S-parameter CSV and (for antennas) far-field CSV.
- **Plots and screenshots:** `assets/plots/<id>-overlay.png` or
  `<id>-farfield.png`; application screenshots in `assets/screens/`.
- **Research and errata:** `research/` holds the sourced design dossiers and
  measured summaries. `research/ERRATA.md` records the corrected TerayTech
  5 GHz / 8 GHz demo-card labels (the copper in each demo folder matches the
  other measured file; `www/demos/demos.json` was updated to match).
- **Build under test:** branch `feat/rf-showcase`, code commit `54c079a`
  (NobuRF FDTD bundled with CAMView; 2D quasi-TEM). Runs were executed in
  headless Chromium on the local build with CPU reference solver.
