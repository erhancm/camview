# CAMView

A PCB fabrication-data viewer that runs entirely in the browser. Drop a folder
of Gerbers, an ODB++ archive or a PADS layout on the page and it draws the
board. Nothing is installed and nothing is uploaded.

**Try it:** <https://camview.erhancm.com>. Drop a set of Gerber files or a
`.zip` of them onto the page.

![Bus Pirate v3.6a Gerber set, top and bottom copper with silkscreen](docs/img/bus-pirate.png)
<sub>Bus Pirate v3.6a (Dangerous Prototypes, CC BY-SA 3.0): eight Eagle Gerber
and Excellon files, 32,000 primitives.</sub>

## Why

To check fab output you usually have to install a CAM package or upload
board data to someone's web viewer. A lot of board data can't leave the
building. CAMView parses every file inside the page. The server only hands
out static files, and the Content-Security-Policy forbids the page from
making any network request at all (`connect-src 'none'`). So a file you open
cannot leave your machine, even if the code were tampered with.

## What it reads

| Format | Notes |
|---|---|
| **Gerber** RS-274X, X2, X3 | Aperture macros, regions, arcs, clear polarity (`LPC`) composited in paint order, so plane clearances and thermals show up. X2 attributes drive layer roles and net names. |
| **Excellon** drills | Hits, `G85` slots, routed slots, and CAM350/P-CAD drill dialects. |
| **`.gbrjob`** | Gerber job files: layer stack-up and file roles. |
| **P-CAD / CAM350** | `.pho`, `.art`, `.gdo` exports, including concatenated names like `Soldtop`, `Plotrout`, `Layer2`. |
| **ODB++** | `.tgz`, `.tar`, `.zip` or an extracted folder. |
| **PADS ASCII** | Layouts (`.asc`), optionally with the schematic netlist. |

A Gerber drop is assembled into one board. Each file's role is worked out
in this order: X2 `FileFunction`, then the job file, then the filename
conventions of Protel, KiCad, Eagle, gEDA and P-CAD, then the file's content.
In practice, selecting everything in a fab folder just works.

## What you can do with it

- **Compare two designs** by overlaying them in separate palettes, e.g. two
  revisions, or a PADS layout against its ODB++ export to see the copper
  exactly as it will be fabricated.
- **Measure** center-to-center, edge-to-edge or mixed, with snapping to pads,
  vias and tracks.
- **Search** parts and nets, and inspect any item's properties.
- **Cross-check the schematic** against the layout: parts in one but not the
  other, and part-type mismatches.
- **Compare testpoints** between designs and export the report as HTML or
  CSV, with bed-of-nails (bottom-side) mirroring.
- **View from the bottom**, mirrored or not, with per-layer colors,
  visibility and draw order.
- **Pick up where you left off**: open designs are kept in the browser's
  IndexedDB, so a reload restores the session.

## How it's built

Plain JavaScript with no framework and no build step. About 6,300 lines,
and the only runtime dependency is [earcut](https://github.com/mapbox/earcut)
for polygon triangulation.

- **Gerber parser written from the Ucamco specification**
  ([`www/gerber.js`](www/gerber.js)). It doesn't touch the DOM, so it is
  tested in Node and runs in a Web Worker. Aperture-macro arithmetic goes
  through a small recursive-descent evaluator. Input never reaches `eval`,
  `Function` or `innerHTML`. Features it doesn't support yet are reported as
  warnings rather than drawn at the wrong scale.
- **WebGL2 renderer** ([`www/glrender.js`](www/glrender.js)). Each design is
  tessellated into GPU buffers once, when it opens. After that, pan and zoom
  only change a transform matrix. A large board viewed zoomed out is drawn
  from a supersampled texture, refreshed when the zoom settles. If WebGL2 is
  unavailable or the GPU context is lost, it falls back to Canvas2D.
- **Stays responsive on big boards.** Gerber sets are parsed in a worker.
  Hit testing, hover and measure snapping use a spatial grid index built
  while the page is idle.
- **Hardened static deployment.** An unprivileged nginx image with the files
  baked in, a read-only root filesystem, all Linux capabilities dropped,
  GET/HEAD only, and a strict CSP: `script-src 'self'`, no inline script, no
  CDN.
- **Tested against real boards.** `node --test` runs parser and tessellation
  unit tests plus structural checks against public reference designs
  (Ucamco's X2/X3 examples, Arduino Uno, Bus Pirate, gerbv and pcb-tools
  fixtures).

## Run it locally

There is nothing to build:

```bash
python3 -m http.server 8999 -d www
# open http://127.0.0.1:8999/
```

Or as a container, the same way it is deployed:

```bash
docker compose up -d --build     # serves on port 8090
```

Tests:

```bash
node --test test/            # unit + corpus tests
./test/fetch-corpus.sh       # optional: download the reference boards
```

## Limitations

These are reported as a warning when a file uses them, and never drawn
silently wrong:

- Step-and-repeat (`%SR`) and the image transforms
  (`IR`/`SF`/`MI`/`OF`/`AS`/`AB`/`LM`/`LR`/`LS`)
- Exact aperture-macro clear primitives
- RS-274D files that depend on an external aperture wheel
- X3 component and pin metadata in the Parts panel

The format notes and corpus sources are in [`docs/gerber.md`](docs/gerber.md).
[`PLAN.md`](PLAN.md) is the build log.

## Layout

| Path | Purpose |
|---|---|
| `www/index.html` | app shell and UI |
| `www/app.js` | PADS/ODB++ loaders, board model, UI |
| `www/gerber.js` | Gerber / Excellon / `.gbrjob` parser (DOM-free) |
| `www/gerber-worker.js` | runs the parser off the main thread |
| `www/glrender.js` | WebGL2 tessellation (DOM-free, unit-tested) and drawing |
| `www/vendor/earcut.js` | polygon triangulation (earcut 2.2.4, ISC) |
| `deploy/nginx.conf` | static server config, security headers, CSP |
| `Dockerfile`, `docker-compose.yml` | image and runtime hardening |
| `test/` | parser, renderer and corpus tests |

## Development notes

Development happens on a self-hosted Gitea, where every push to `main` builds
the image and replaces the running container. This repository is a mirror.

The public site sits behind a CDN that caches JavaScript for four hours. When
`app.js`, `gerber.js` or `styles.css` changes, bump the `?v=` query on its tag
in `www/index.html`.

## License

[MIT](LICENSE). earcut is ISC-licensed (`www/vendor/earcut.LICENSE`). The
board in the screenshot is © Dangerous Prototypes, CC BY-SA 3.0.
