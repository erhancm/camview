# CAMView — as built

Status: **live** (2026-12-04)
LAN: <http://<lan-host>:8090> · Public: <https://camview.erhancm.com>

---

## What shipped

### 1. Rename and split

`PADS_ASCII_Viewer.html` (3,435 lines, fully self-contained) became:

| Before | After |
|---|---|
| one HTML file with 2 inline `<script>` blocks and 1 inline `<style>` | `www/index.html` + `www/app.js` + `www/assets/styles.css` |
| title "PADS ASCII Viewer" | "CAMView — PCB fabrication data viewer" |

The split is mechanical: the script was moved verbatim into `app.js` and the
stylesheet into `assets/styles.css`. That makes the strict CSP possible —
`script-src 'self'` with no `unsafe-inline`, no `eval`, no CDN.

Verified: `node --check` passes, and a headless Chromium run reports zero
uncaught errors and zero CSP violations, with the app fully initialized.

### 2. Static-only, hardened deploy

- Image: `nginxinc/nginx-unprivileged:alpine`, files baked in at build time.
  No host mount, no appdata checkout, no writable filesystem.
- Runtime: `read_only: true`, `tmpfs: /tmp` + `/var/cache/nginx`,
  `cap_drop: ALL`, `no-new-privileges`, healthcheck, `restart: unless-stopped`.
- nginx: GET/HEAD only (everything else 403/405), no autoindex, dotfiles
  denied, `server_tokens off`, unknown paths fall back to `index.html`.
- Headers: CSP (see `deploy/nginx.conf`), `nosniff`, `Referrer-Policy:
  no-referrer`, `Permissions-Policy`, COOP/CORP.
- CSP note: `style-src` allows inline because the app injects small `<style>`
  blocks into generated panels; `script-src` stays strict, which is the part
  that matters for a file parser.

### 3. Public exposure

- Cloudflare tunnel `unraid`: hostname `camview.erhancm.com` →
  `http://<lan-host>:8090` (added before the catch-all, 32 rules total,
  existing rules untouched).
- Proxied CNAME → `<tunnel-id>.cfargotunnel.com`.
- **No Access policy**: anyone can open it, as requested. There is no login.
- The origin port is not port-forwarded; the only public path is the tunnel.

### 4. Gerber support (added 2026-12-04)

Gerber was the only missing fabrication format. It is now a first-class input:

- **`www/gerber.js`** — standalone parser (no DOM, no dependencies, no `eval`):
  - RS-274X / Gerber X1: `%FS`, `%MO`, `%AD` (C/R/O/P), aperture macros
    (primitives 1, 2/20, 4/22, 5, 6, 7), `D01/D02/D03`, `G01/G02/G03`,
    `G74/G75`, `G36/G37` regions, `LPD/LPC`, modal coordinates and operations,
    `G70/G71`, `G90/G91`, `%LPD/%LPC`, zero suppression.
  - Gerber X2 and X3: `TF/TA/TO/TD` attributes are parsed and tolerated;
    `TF.FileFunction` and `TA.AperFunction` drive layer typing, `TO.N` is
    retained as a net name. X3 component/pick-and-place images render as
    normal images; component metadata is not surfaced in the UI yet.
  - Gerber job files (`.gbrjob`): `FilesAttributes` maps paths to layer
    functions and takes precedence over filename guessing.
  - Gerber drill/rout files (`FileFunction` `Plated...,Drill`,
    `NonPlated...,Drill`, `...,Route`): retagged as drill holes/slots.
  - Excellon / NC drill: `M48`, `METRIC`/`INCH`, `TZ`/`LZ`, `;FILE_FORMAT`/
    `;FORMAT`, decimal and suppressed-zero coordinates, `G81`/`G85` slots,
    `M15`/`M16` routed slots, plated/non-plated files. CAM350/P-CAD
    `T1C.2F0S0` tool-select lines and `;TYPE=PLATED` comments are handled.
  - One unknown command warns and is skipped; it never aborts the image.
- **Loader** (`app.js`): a dropped `.zip`/`.tgz`/`.tar`, a dropped folder, or
  a multi-file selection is assembled into one design. A drop onto an open
  Gerber design adds to it instead (files merged by basename, view and layer
  styling preserved); `Import design…` replaces. The loader sniffs
  contents instead of trusting extensions, distinguishes ODB++ (`matrix/matrix`)
  from a Gerber package, and still supports PADS ASCII and ODB++ unchanged.
  Extension allowlists include P-CAD/CAM350 `.pho`, `.art` and `.gdo` so a
  whole exported folder or archive is picked up, not just hand-picked files.
- **Layer typing** in priority order: X2 `TF.FileFunction` → `.gbrjob`
  `FilesAttributes` → filename conventions (Protel `.gtl/.gbl/...`, P-CAD/
  CAM350 `Top`/`Bottom`/`LayerN`/`Soldtop`/`Silkbot`/`Pastebot`/`Plotrout`/
  `TopAssyRef`/`PCB_Manufacturer_Info`, KiCad `F_Cu`/`B_Cu`/`In1_Cu`/
  `Edge_Cuts`, Eagle `.cmp/.sol/.plc/.pls/.stc/.sts/.drd`, gEDA `front`/
  `back`/`groupN`) → content sniffing. A lone anonymous `.gbr` is shown as top
  copper instead of being hidden.
- **No-op image commands** such as `%SFA1.0B1.0*%` and `%MIA0B0*%` (emitted by
  CAM350 on every layer) are accepted silently; only a transform that would
  change the image is warned about.
- **Renderer** (`app.js`): clear-polarity (LPC) objects are composited with
  `destination-out` in Gerber paint order, so plane clearances and thermal
  cut-outs look like fabrication data rather than painted-over copper.

### 5. Drill data and additive drops (2026-12-04)

Adding a CAM350 PTH drill export to a P-CAD/CAM350 Gerber set exposed
two gaps:

- **Excellon dialect.** The parser only accepted a bare `T1` tool select, but
  CAM350 writes `T1C.2F0S0` (tool, diameter, feed, speed) and marks the file
  with `;TYPE=PLATED`. The body parser now accepts the parameterised select
  (and takes the diameter from it when the header has no tool table), and the
  plated flag comes from the `;TYPE=` comment; `;FILE_FORMAT=3:3` continues to
  drive the coordinate format. A real CAM350 drill file parses with 0 warnings.
- **Additive drag-and-drop.** Dropping Gerber layers or drills onto an open
  Gerber board used to replace it. The loader now keeps the source files of the
  open design, merges a drop by basename (so a re-drop updates a layer), and
  rebuilds the design, preserving zoom/pan and per-layer colors/visibility.
  Re-dropping the whole Gerber folder after adding the drill file keeps
  one copy of every layer and adds the drill. `Import design…` and the
  comparison button still replace; PADS ASCII and ODB++ loading are unchanged.

### 6. Evidence

| Check | Result |
|---|---|
| `curl -I https://camview.erhancm.com/` | `HTTP/2 200`, `server: cloudflare`, CSP present |
| Container | `Up (healthy)` |
| Headless Chromium via the public URL | app boots, 0 CSP violations, 0 uncaught errors, 0 third-party requests |
| `POST /` | 403 |
| `GET /.git/config` | 403 |
| Traversal path | app fallback (no file leakage) |
| Gerber tests | 22/22 pass (`node --test test/`: 16 unit + 6 real-corpus) |
| Gerber real-project imports | Arduino Uno, Bus Pirate, Ucamco X2, Ucamco X3, gerbv hellboard, pcb-tools: all render, 0 uncaught errors |
| Public Gerber import | Arduino Uno over `https://camview.erhancm.com`: 20,392 items, 2 copper, 0 console errors |
| Public X3 import | Ucamco StickHub `.zip` over the public URL: 15,312 items, 2 copper, 0 warnings |
| Drill parser | CAM350 drill export: hits and G85 slots, 0 warnings; every hit centre inside a top/bottom copper pad |
| Additive drop | Drill added to an open Gerber set: copper unchanged, drill layer added; zoom/pan and layer colors/visibility preserved; re-dropping the whole folder did not duplicate anything |

---

### 7. WebGL renderer (2026-12-04)

Panning a large P-CAD/CAM350 board (mostly two-point strokes: P-CAD paints pads, mask and pours with strokes) ran at
5-9 fps with Canvas2D, 2.5-3.4 fps with every layer on: every frame re-issued
one canvas call per object and the 2D rasterizer spent ~100+ ms on them.
Merging them into a few large Path2D objects was measured to be slower still.

- **Geometry** (`www/glrender.js`): tessellated once per design. Each stroke
  segment, round flash and ring is one instanced quad whose long sides sit
  exactly at the half width, so multisampling merges abutting strokes without
  seams; round ends and rings are shaded from their distance field. Regions,
  polygon pads and ODB++ surfaces are triangulated with earcut, holes kept.
  Every segment/vertex carries its object type and colours come from a
  per-layer table, so recolouring needs no rebuild and each layer keeps its
  file paint order in a few draw calls (a few dozen for a whole board).
- **Compositing** mirrors the Canvas2D renderer: clear polarity, far-side
  dimming, net highlighting, ODB++ negatives and the comparison overlay go
  through offscreen layer/design buffers. Text, keepout hatches and dashed
  pour outlines stay Canvas2D and are uploaded into their layer's place.
- **Overview cache**: zoomed out, a big design puts every segment on screen
  and the GPU's cost per tiny primitive dominates (~40-80 ns each on this
  integrated GPU, measured). Designs over 60k primitives are then drawn once
  into a mipmapped texture at 2x the screen resolution and shown as one quad;
  it is redrawn 150 ms after zooming leaves the sharp band and immediately on
  any display change.
- **Fallback**: Canvas2D stays as is, used with `?renderer=2d`, without
  WebGL2, after a lost context, or after any GL error.

Measured on that board in Chromium (Iris Xe via virgl), 3 s pans and zoom
gestures:

| View | Canvas2D | WebGL |
|---|---|---|
| Default layers, fit | 6.6-9.3 fps | 59-60 fps (p95 16.8 ms) |
| All layers, fit | 3.1-3.4 fps | 60 fps (p95 16.8 ms) |
| All layers, fit, 2x pixel density | 2.5-2.8 fps | 60 fps (p95 16.8 ms) |
| All layers, continuous zoom 0.3x-8x | - | 58-60 fps |

Pixel parity against Canvas2D (in-page reads of both renderers at the same
view): 0.02-0.2% of pixels differ zoomed in and ~3-4% at fit, all at
anti-aliased edges; the synthetic clear-polarity/region/flash set, bottom
view, dimming, recolouring, the comparison overlay, text and net highlighting
all stay under 0.6%. Where the two differ in substance WebGL is the more
faithful: P-CAD pours read solid instead of striped, sub-pixel annular rings
are blended rather than drawn as hard 1 px rings, and a zero-length Gerber
draw produces its dot as the specification requires.

**Follow-up (2026-12-04): the rest of the speed plan.** Measured on nine sets
(the large P-CAD board, an ODB++ job, hellboard, arduino-uno, bus-pirate, pcb-tools,
ucamco1, ucamco3 and the synthetic polarity set):

- **Hit testing** (click, measure hover, point snap) scanned every object of
  every visible layer: 12-14 ms per mouse event on the large board with all layers
  on. A uniform grid over the item bounding boxes, built when the page is idle
  after a design opens (80-110 ms on the large board), brings it to 0.1 ms median.
  The candidates are sorted back into layer/file order before the unchanged
  selection rules run; old and new agreed on all 13,500 sampled points.
- **Gerber parsing in a Web Worker.** The longest freeze while opening the large board
  went from 783 ms to ~450 ms, hellboard from 683 ms to ~250 ms. What is left is
  the structured clone of the parsed model arriving on the page (~300 ms for
  the large board) and tessellation on the first draw (hellboard's pours: ~250 ms
  of earcut). Moving those too would need the model as flat typed arrays.
- **Draw calls.** A run ended wherever a fill followed strokes, to keep paint
  order; ucamco3 alternates so often that a frame took ~1,260 draw calls and
  panned at 46-48 fps. When every object type shown on a layer has one colour
  (the default) order between them cannot show, and the layer is drawn from
  runs merged up to polarity changes: 30 calls, 60 fps, identical parity. After
  recolouring one object type the ordered runs are used again.

All nine sets now pan at 59-60 fps with WebGL at fit and 6x zoom (Canvas2D:
4-38 fps at fit). Pixel parity against Canvas2D is 0.02-0.9% zoomed in and
0.3-8% at fit, all anti-aliased edges (pixels off by more than 96/255: at most
0.47%).

## Gerber: formats, coverage, and test corpus

The format family is not one format. The list below is ordered by how often it
appears in real fabrication packages; the two authoritative references are the
[Ucamco Gerber Layer Format Specification, rev. 2024.05](https://www.ucamco.com/files/downloads/file_en/456/gerber-layer-format-specification-revision-2024-05_en.pdf?278d977fe2cdde8ab640e98569c0f3bb)
and the [Gerber downloads page](https://www.ucamco.com/en/gerber/downloads).

| Format | What it adds | Prevalence | CAMView now |
|---|---|---|---|
| **RS-274X / X1** | Self-contained image, inline apertures | Everywhere | Full render path |
| **Gerber X2** | File/aperture/object attributes | Very common (KiCad 6+, Ucamco) | Parsed; layer role + nets used |
| **Excellon** | Drill hits, slots, routed holes | Nearly every package | Parsed (drill + slot) |
| **Gerber X3** | Component/pin/assembly metadata | Growing, still niche | Image renders; component/pin grouping not implemented |
| **`.gbrjob`** | JSON job: stackup + path→function map | KiCad default with X2 | Parsed; preferred layer map |
| **RS-274D** | Coordinates only, external aperture wheel | Legacy archives | Not supported; rejected with a clear unrecognised-format message (no aperture wheel) |
| **X2 Gerber drill** | Drill as Gerber flashes | Common in X2/X3 exports | Retagged as drill layer |

### Supported input packaging

- A whole layer set selected at once (copper, mask, silk, paste, outline,
  drills, `.gbrjob`).
- The same set as `.zip`, `.tgz`, `.tar.gz` or `.tar`.
- A dropped folder.
- A single Gerber file (shown as top copper if nothing names the layer).
- Gerber sets and PADS/ODB++ can be used as primary or comparison; mixing
  formats inside one selection is rejected with a clear message.

### Feature coverage / known gaps

Supported: units (metric/inch), zero suppression, absolute/incremental,
modal X/Y and D-codes, aperture macros, circular interpolation multi- and
single-quadrant, regions, clear polarity, step-and-repeat is detected but not
expanded, image offset `OF` is warned on when non-zero, negative image
polarity (`IPNEG`) is warned on and not inverted.

Not yet supported (all warned rather than silently mis-rendered):

1. Step-and-repeat (`%SR`) expansion; image transforms `IR`, `SF`, `MI`,
   `OF` (non-zero), `AS`, `AB` blocks, `LM/LR/LS`.
2. Exact aperture-macro clear primitives; currently the positive primitives
   are drawn and a warning says clear exposure is approximated. Thermal
   macro gaps are drawn as a plain ring.
3. RS-274D aperture wheels (obsolete since 2014): files without RS-274X
   headers are rejected with an explicit message, not silently mis-scaled.
4. X3 component/pin metadata in the Parts/Nets panels; `TO.C`/`TO.P` are
   recognised but not grouped into parts. Pick-and-place images render but
   are hidden by default.
5. Fidelity comparison against gerbv/KiCad CLI; the current validation is
   structural (layers, bounds, item counts, screenshots).
6. A committed regression corpus. The downloads live outside git in
   `.testdata/`; `test/fetch-corpus.sh` recreates them. See
   [`docs/gerber.md`](docs/gerber.md).

### Verified example projects

All sets below are openly downloadable; URLs, licences and the exact files are
in [`docs/gerber.md`](docs/gerber.md). The numbers are the parser's output.

| Project | Source / format | Result |
|---|---|---|
| Arduino Uno | tracespace fixtures, Eagle X1 + Excellon, 7 files | 20,392 items, 2 copper, 169 drills, 7 layers |
| Bus Pirate v3.6a | tracespace fixtures, Eagle X1 + Excellon, 8 files | 32,235 items, 2 copper, 107 drills, 8 layers |
| Ucamco PCB example 1 | Ucamco X2, 4-layer + Gerber drills, zip | 12,659 items, 4 copper, 717 drills, 10 layers |
| Ucamco X3 StickHub | KiCad 8.99 X3 + `.gbrjob`, zip | 15,312 items, 2 copper, 88 drills, 12 layers |
| gerbv hellboard | gEDA/PCB RS-274X, 4-layer + Excellon, 6 files | 10,118 items, 4 copper, 360 drills; 101.6 mm square |
| pcb-tools board | Altium-style Protel X1 + Excellon, 8 files | 12,232 items, 2 copper, drills, 8 layers |

A large P-CAD/CAM350 `.pho` set and a CAM350 drill export, which are not
part of the public corpus, also import with 0 warnings. They are not
committed.

Headless Chromium screenshots (local, not committed):
`.testdata/shots/{arduino,buspirate,ucamco1,stickhub,hellboard,pcbtools}.png`.

### Test procedure

```bash
node --test test/                     # parser unit tests
./test/fetch-corpus.sh                # optional: download the real examples
python3 -m http.server 8999 -d www    # local app
# open http://127.0.0.1:8999/ and drop one of the .testdata sets
```

The browser checks used a small CDP driver (no npm dependencies) to set the
file input, wait for `variants.primary.model`, count drawn pixels, capture a
screenshot, and fail on console exceptions.

### Remaining Gerber work, in order

1. Fidelity pass against gerbv and `kicad-cli pcb render` on the same sets;
   fix visible differences at matched zoom.
2. `%SR` step-and-repeat and the deprecated image transforms; these are the
   largest remaining visual-correctness gaps in modern files.
3. Exact LPC/macro-clear composition and thermal spokes.
4. RS-274D: detect the separate aperture wheel and either import it or fail
   with a precise message.
5. Surface X2/X3 metadata: `TO.C`/`TO.P`/`TO.N` into Parts/Nets and
   pick-and-place; this also enables Gerber↔PADS comparison beyond geometry.
6. Move parsing into a worker if large sets (hellboard is 5.5 MB) start
   blocking the UI on slower machines; profiling so far is acceptable.
7. Commit a small permissively licensed fixture subset and run the corpus
   test in CI.

---

## What remains

### A. Gitea repo and deploy

The repo exists (`origin` → `git.erhancm.com/erhan/camview.git`) and the
workflow `.gitea/workflows/deploy.yml` builds the image and replaces the
container on every push to `main`.

Gerber support landed through PRs #1 (format support), #2 (asset
cache-busting), #3 (verification notes), #4 (zip-wrapped `.tgz` ODB++
regression), #6 (P-CAD/CAM350 `.pho` layer mapping, folder drops) and #7
(CAM350 drill select lines, additive drag-and-drop);
all merge runs succeeded. The live image was verified both on the
LAN origin and through Cloudflare. `index.html` references
`app.js?v=20261204e` / `gerber.js?v=20261204e` because Cloudflare caches JS
for 4 hours; **bump both query values when either JS file changes**, or the
public site will keep serving the previous build.

### B. Operations

- Rename the local folder `PCB Viewer` → `camview` at a session boundary
  (the repo path is unaffected; only the working directory changes).
- Optional: rate limiting at Cloudflare, `noindex`, uptime check.
- Rollback: `docker compose up -d` with the previous image tag, or rebuild from
  a known commit.
- Test corpus is deliberately outside git (`.testdata/`) to keep the image
  small; only `www/` is baked into the deploy.

---

## Security model (unchanged, now enforced)

Files are opened with the File API and parsed in the browser. Nothing is
uploaded. The server serves four static files and cannot be made to do
anything else: no backend, no upload endpoint, no database, no sessions, no
cookies, no server-side code execution. `connect-src 'none'` means the page
cannot exfiltrate a visitor's file even if the source were tampered with.

The Gerber parser is deliberately data-only: it evaluates aperture-macro
arithmetic with a small recursive-descent evaluator and never calls `eval`,
`Function`, or `innerHTML` with input. A malicious file can still hang the
visitor's own tab (the same residual risk as any parser); it cannot reach
Tower.
