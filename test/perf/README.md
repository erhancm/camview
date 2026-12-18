# CAMView performance baseline

Repeatable benchmarks for the Gerber parser, ODB++ reader, 3D outline tracer and
the browser UI. The measurements are used to pick hot paths and prove changes.

## Get the samples

```bash
bash test/perf/fetch-samples.sh          # stars 1K..1M, regions, arc, memory64 pads
bash test/perf/fetch-samples.sh --repeats # also generate 5M/10M/20M/50M repeats
```

Files land in `.testdata/perf/` (git-ignored), ODB++ jobs in
`.testdata/odb-samples/` (already used by the ODB tests). Sources:
<https://github.com/dsafdsaf132/wasm-gerber-viewer> (demo set + blob host) and
the existing ODB++ fixtures.

`--repeats` applies the viewer's 70 mm X repeat offset to the 1M star file.
CAMView caps a file at `MAX_ITEMS = 1,000,000` objects; 5M+ repeats therefore
stop at the cap by design (recorded as `capped`), and 50M is a single 1.1 GB
string that exceeds V8's string limit (~512 MB), recorded as an explicit error.

## Node baseline

```bash
node test/perf/bench-node.js --runs=3 --json=test/perf/baseline-node.json
node test/perf/bench-node.js --only=stars,region --runs=1
```

Each sample runs in a fresh child process (`--expose-gc`) so peak RSS and JIT
state do not leak. Values are medians of `--runs` runs (default 3).
Phases: `read`, `parse` (parseGerber alone), `build` (buildDesign with
connectivity off, includes its own parse), `nets` (deriveNets), or for ODB++
`decode` (archive unpack), `build` (buildOdbDesign), `materialize` (copper
items). `trace` is the standalone `board3d-trace.js` workload on a deterministic
1024x1024 raster (`trace-workload.js`).

Baseline 2026-12-17, Node v24.22.1, Intel i7-6700K (ms, median of 3; `*` = 1 run):

| sample | status | read | parse | build | nets | total | peak RSS | heap |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| stars-1K | ok | 0.1 | 48 | 33 | 19 | 51 | 79 MB | 7 MB |
| stars-10K | ok | 0.3 | 264 | 248 | 70 | 336 | 122 MB | 19 MB |
| stars-100K | ok | 2.8 | 2062 | 2052 | 444 | 2497 | 369 MB | 141 MB |
| stars-1M | ok | 30.6 | 24893 | 25374 | 7979 | 34365 | 1798 MB | 1337 MB |
| stars-5M | capped | 1583 | 22537 | — | — | — | 770 MB | 571 MB |
| stars-10M | capped | 891 | 24689 | — | — | — | 890 MB | 681 MB |
| stars-20M | capped | 9980 | 27413 | — | — | — | 1123 MB | 904 MB |
| stars-50M | read error (V8 string limit) | — | — | — | — | — | — | — |
| region-72K | ok | 6.4 | 137 | 175 | 112 | 303 | 103 MB | 11 MB |
| region-648K | ok | 12.1 | 664 | 679 | 866 | 1565 | 286 MB | 55 MB |
| region-1.8M | ok | 37.6 | 2219 | 2669 | 3702 | 6332 | 510 MB | 88 MB |
| arc-1.3M | ok | 131.8 | 5391 | 5366 | 9671 | 16140 | 2052 MB | 443 MB |
| pads-24M | capped | 1.8* | 102* | — | — | — | 66 MB | 6 MB |
| odb-rigidflex | ok | decode 795 | build 1123 | materialize 120 | total 2543 | | 448 MB | 98 MB |
| odb-zaius-plain | ok | decode 1407 | build 14373 | materialize 1868 | total 18926 | | 2428 MB | 1391 MB |
| trace-1024 | ok | trace 67 | | | | | 78 MB | 5 MB |

## Chromium baseline

Requires Playwright (`PLAYWRIGHT_PATH` pointing at its `index.mjs`, or an installed `playwright` package) and
`/usr/bin/chromium`; flags are fixed to the repository's software-WebGL setup:
`--no-sandbox --enable-unsafe-swiftshader --use-gl=angle --use-angle=swiftshader`.

```bash
node test/perf/bench-browser.mjs --samples=stars-1K,stars-100K,odb-rigidflex --runs=1
node test/perf/bench-browser.mjs --samples=region-72K --json=out.json
```

Per sample: `load` (file input to model installed), `paint` (next two animation
frames, includes the first 2D canvas draw), `gridBuild` (hitGrid), `hitMs`/81
queries (hitTestModel over a 9x9 lattice), `zoom` (median of 3 synchronous 2D
redraws at 1.25x steps), `threeD` (click 3D until `CAMView3DView.ready()`; skipped
above 200k items or 20k-vertex polygons by default), `traceMs` (same trace
workload) and CDP `JSHeapUsedSize`. `--no3d=1` skips 3D globally.

Baseline 2026-12-17 (ms, 1 run; software WebGL):

| sample | items | load | 2D paint | hit grid | 81 hits | zoom | 3D | trace | JS heap |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| stars-1K | 1,000 | 265 | 61 | 0.1 | 1.4 | 0.2 | 12774 | 231 | 9 MB |
| stars-10K | 10,000 | 1410 | 232 | 0.1 | 2.8 | 0.1 | 17468 | 150 | 18 MB |
| stars-100K | 100,000 | 10983 | 2814 | 0.1 | 25.6 | 0.4 | 46766 | 172 | 102 MB |
| stars-1M | 1,000,000 | 69196 | 11557 | 0.1 | 12.1 | 0.1 | skipped | 50 | 904 MB |
| region-72K | 1 | 1188 | 649 | 0 | 271.3 | 0.2 | skipped | 154 | 6 MB |
| odb-rigidflex | 10,789 | 1807 | 3453 | 0.1 | 165 | 0.4 | 7256 | 148 | 155 MB |

### Baseline findings (next hot paths)

1. **2D first paint of a single large region polygon was pathological (fixed,
   item 127).** The 72K-vertex region took **157 s** to tessellate for WebGL:
   earcut's ear clipping is quadratic on long meanders (Canvas2D fill itself is
   <1 ms). Large fills now use an even-odd scanline triangulator in
   `glrender.js`; the same sample paints in **~0.6 s** and zooms instantly.
2. **Gerber parse of star flashes scales badly**: 1M macro flashes take ~25 s
   parse + ~8 s nets. The 1M sample is 20.7 MB; per-item overhead dominates
   (`parseGerber` tokenizing + macro polygon building). 100K → 2.1 s.
3. **ODB++ Zaius plain build is 14.4 s** (deferred copper kept materialize at
   1.9 s); 1.37M items after materialize, peak RSS 2.4 GB. Good target for
   parse/features hot-loop work.
4. **Browser load of 1M stars is 69 s** (worker parse+nets) and first paint
   11.6 s; 3D on software WebGL is slow even for tiny boards (~10-17 s per
   sample due to scene/texture setup, 47 s at 100K items).
5. **Trace workload**: Node 67 ms; Chromium 50-230 ms with JIT variance.
   `splitAtLayers`/`layerState` remain the target for the 3D trace page cost.
6. **Hard limits**: `MAX_ITEMS = 1M` caps stars-5M..20M; 50M (1.1 GB) cannot be
   loaded as one JS string at all. The memory64 pads sample also hits the cap.

Re-measured 2026-12-18 (item 202): the 2026-12-17 baseline predates the
allocation-free fill scan (item 129), which made polygon fills sort every
active edge on every scanline — quadratic on tall pours. The row-sweep fill in
`scanItem` now keeps the active edge list in x order: region-72K nets 932 → 54 ms,
region-648K >40 s (timeout) → 324 ms, region-1.8M >180 s → 886 ms, arc-1.3M
nets 9671 → 3137 ms. ODB++ zaius-plain build (8.1 s) is the next perf target.
