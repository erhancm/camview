# CAMView

Browser-based viewer for PCB fabrication and layout data. Open a file, get a
board.

- **Gerber** layer sets: RS-274X/X1, Gerber X2/X3, `.gbrjob`, Excellon
  drills, and P-CAD/CAM350 exports (`.pho`, `.art`, `.gdo`). Select all layers
  at once, or a `.zip`/`.tgz` of them.
- **PADS ASCII** layouts (`.asc`, optionally with the schematic/netlist `.asc`)
- **ODB++** archives (`tgz`/`tar`/`zip`) or extracted folders
- Two designs can be overlaid for comparison; a PADS layout plus its ODB++
  export shows the copper exactly as fabricated
- Testpoint comparison report (HTML/CSV) with bed-of-nails mirroring

## Gerber notes

A Gerber drop is assembled into one design. Layer roles come from X2
`TF.FileFunction`, then `.gbrjob` `FilesAttributes`, then filename conventions
(Protel, KiCad, Eagle, gEDA, P-CAD/CAM350), then content. P-CAD concatenated
names such as `Soldtop`, `Silkbot`, `Pastebot`, `Plotrout`, `TopAssyRef` and
`Layer2` map to their real roles, including inner copper; the whole set may be
dropped as a folder or an archive. Drill hits, G85 slots and routed slots are
rendered on the drill layer. CAM350/P-CAD drill output is accepted as well
(`;FILE_FORMAT=3:3`, `;TYPE=PLATED`, `T1C.2F0S0` tool-select lines). Clear
polarity (LPC) is composited in paint order, so plane clearances and thermal
cut-outs are visible.

Opening a design (dropped or through **Import design…**) while another is on
screen asks whether to **open it instead** (which also closes any comparison
design) or **compare it against** the open one. The exception is a few loose Gerber layers or drills (one or two files,
no job file) dropped or imported onto an open Gerber board: those are simply
**added** to it. For a whole Gerber set (a folder, an archive, three or more
files, or a `.gbrjob`) the question also offers **Add layers to the open
design**; a file with the same name updates that layer, the zoom/pan and layer
colors/visibility stay put, so re-adding the whole folder does not duplicate it.

Not yet supported (reported as a warning, never silently mis-scaled):
step-and-repeat (`%SR`), image transforms (`IR/SF/MI/OF/AS/AB/LM/LR/LS`),
exact aperture-macro clear primitives, RS-274D aperture wheels, and X3
component/pin metadata in the Parts panel. See [`PLAN.md`](PLAN.md) and
[`docs/gerber.md`](docs/gerber.md).

## Rendering

Boards are drawn with WebGL2. Each design is tessellated once into GPU buffers
when it is opened, so panning and zooming only change a transform; a large
design viewed zoomed out is shown from a supersampled texture of the whole
board, redrawn when the zoom settles or the display settings change. Text,
keepout hatching and dashed pour outlines are still drawn with Canvas2D and
composited in their layer. Without WebGL2, after a lost GPU context, or with
`?renderer=2d`, the original Canvas2D renderer is used.

Gerber sets are parsed in a Web Worker (`www/gerber-worker.js`), so the page
keeps responding while a large set opens; without workers they are parsed on
the page as before. Clicking, measure hovering and snapping look up the objects
near the cursor in a grid index built once per design while the page is idle.

## Privacy and security

The open designs are kept **in this browser** (IndexedDB for the files,
localStorage for zoom, side and layer colors/visibility), so a reload brings
the session back. **Close all** forgets them; so does clearing site data.

Files are read with the browser's File API and parsed in the page. **Nothing is
uploaded.** The session copy described above stays on your machine. The server is a read-only static file server: no backend, no upload
endpoint, no database, no sessions, no cookies, and no third-party requests
(the CSP sets `connect-src 'none'`).

## Deploy

Push to `main`. Gitea Actions on the Unraid runner builds the image and replaces
the container:

```
docker compose up -d --build
```

Live at <https://camview.erhancm.com> (public, no login) and
`http://<lan-host>:8090` on the LAN.

When `app.js` or `gerber.js` changes, bump the `?v=` values on both script
tags in `www/index.html`; Cloudflare caches JS for four hours and otherwise
serves the previous build.

## Local development

The app is four static files and needs no build step:

```
python3 -m http.server 8999 -d www
```

Then open <http://127.0.0.1:8999/>. Opening `index.html` straight from disk is
not the supported path: the CSP and the deploy assume an HTTP origin.

Tests:

```bash
node --test test/          # parser + real-corpus structural tests
./test/fetch-corpus.sh     # optional: download the example projects
```

## Layout

| Path | Purpose |
|---|---|
| `www/index.html` | app shell and UI |
| `www/app.js` | PADS/ODB++ loaders, model, renderer, UI logic |
| `www/gerber.js` | Gerber/Excellon/`.gbrjob` parser (DOM-free) |
| `www/gerber-worker.js` | runs the Gerber parser off the page's thread |
| `www/glrender.js` | WebGL2 renderer: tessellation (DOM-free, unit-tested) and GPU drawing |
| `www/vendor/earcut.js` | polygon triangulation (earcut 2.2.4, ISC) |
| `www/assets/styles.css` | styles |
| `deploy/nginx.conf` | static config, security headers, CSP |
| `Dockerfile` | image: nginx-unprivileged + the static files |
| `docker-compose.yml` | runtime hardening (read-only, no caps) |
| `.gitea/workflows/deploy.yml` | build → replace → health check |
| `test/` | parser tests, corpus fetcher |
| `docs/gerber.md` | format references, corpus URLs and licences |

## History

Originally written as `PADS_ASCII_Viewer.html`; renamed and split into
`index.html` + `app.js` + `styles.css` so the strict CSP (`script-src 'self'`,
no inline script) can be enforced. Gerber support landed 2026-12-04 as a
separate DOM-free parser (`gerber.js`) so it can be unit-tested in Node and
loaded as a classic script in the page.
