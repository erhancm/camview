<div align="center">

# CAMView

**Open PCB fabrication files in your browser.**<br>
Gerber, drill files, ODB++ and PADS Layout ASCII files. No install, no account, no upload.

[**Open CAMView**](https://camview.erhancm.com) &nbsp;·&nbsp; [Run it yourself](#run-it-yourself) &nbsp;·&nbsp; [What it opens](#what-it-opens)

<br>

<img src="docs/img/hero.png" alt="CAMView showing an Arduino Uno" width="100%">

</div>

<br>

Got a zip of Gerbers from a supplier, or want one last look before you send
a board off to the fab? Drag the files onto the page and the board appears,
layers sorted and colored. CAMView works out which file is which by itself,
so there's nothing to set up first.

The page starts empty: **Import design…** opens a chooser with your own files
and folders, or six open-source demo boards — an Arduino Uno, a Bus Pirate,
Ucamco's 4-layer Gerber X2 example, AnyLeaf's 2.4 GHz ELRS receiver,
Olimex's ESP32-EVB and LibreVNA — so there is something to look at without
hunting for a Gerber set first. The last three make good RF-simulation test
cases: a 2.4 GHz radio front end (SX1280, SE2431 and a 2450FM07D0034 chip
antenna), a board with ESP32-to-Ethernet-PHY (LAN8710A) IC-to-IC traces, and
LibreVNA's 6-layer 2-port 6 GHz vector network analyser.

A separate **Filters & antennas** section adds 39 copper-only RF boards —
4 planar filters and 35 printed antennas, with no SMD capacitors, inductors,
ICs or chip antennas. It includes microstrip bandpass and low-pass filters
(5–22 GHz), Vivaldi, patch, log-periodic, bowtie, dipole and NFC/RFID
antennas, antenna arrays and baluns. Only boards whose source states an open
licence are included. Every card shows its characteristics, licence and
source link.

## RF Simulation Studio

The Simulate ribbon tab opens a full-window RF workbench: auto-detected or
manually chosen transmission-line type (microstrip, stripline, CPWG, coupled
pairs and more), a Stackup Studio with a 34-material substrate library and
impedance width solver, trace cut-out isolation for large boards, 2D
cross-section field maps, Smith charts, TDR, guided-wave/waveguide animations,
3D far-field radiation lobes and the bundled 3D full-wave solver. See
`docs/simulation.md` §5.

The [CAMView RF Showcase report](docs/rf-showcase/) puts the Studio through two filters and four antennas, comparing each simulated
board with its measured or published benchmark and recording the settings and raw
exports under `docs/rf-showcase/`.

## A quick tour

### Zoom in all the way

Pan and zoom stay smooth even on dense boards, from the whole panel down to a
single pad.

<p align="center"><img src="docs/img/zoom.gif" alt="Zooming from the whole board into two ICs" width="640"></p>

### Look at both sides

Flip to the bottom and see it the way you would holding the board in your
hand: mirrored, with the bottom silkscreen readable.

<p align="center"><img src="docs/img/top-bottom.png" alt="Top and bottom view of the same board" width="100%"></p>

### Every layer on its own

Turn layers on and off, change their colors, or bring one to the front. Here
are the four copper layers of a multilayer board, one at a time: top, the two
inner planes, bottom.

Added a layer by mistake? The **×** at the right edge of a layer row removes
that layer (and its file) from the open Gerber design. The file stays on disk,
so dropping it again brings the layer back. Copper layers are renumbered after
a delete; PADS and ODB++ designs keep their own layer structure and can be
hidden, not deleted.

<p align="center"><img src="docs/img/layers.png" alt="Four copper layers of a 4-layer board shown separately" width="100%"></p>

### Follow a net, measure a gap

<table>
<tr>
<td width="40%" valign="top">
<img src="docs/img/net.png" alt="The USB data pair highlighted on a small USB hub board">
</td>
<td width="60%" valign="top">
<img src="docs/img/measure.png" alt="Measuring the distance between two header pins">
</td>
</tr>
<tr>
<td valign="top">
Click a track or search for a net name and the whole connection lights up.
Here it's the USB data pair, with everything else dimmed.
</td>
<td valign="top">
Measure center to center, edge to edge, or point to point. The cursor
snaps to centers, corners, midpoints and edges, so you get the real number.
</td>
</tr>
</table>

### Compare two versions

Open a second design on top of the first and they're overlaid in contrasting
colors. Whatever is the same blends together. Whatever changed stands out.
Below, a few traces were removed in the second version, and they show up in
red.

<p align="center"><img src="docs/img/compare.png" alt="Two versions of a board overlaid, with the removed traces in red" width="640"></p>

It works across formats too. Put a PADS Layout ASCII file next to the ODB++
that was exported from the same design and you see exactly what the fab will build.

### Several designs at once

Every tab is a workspace of its own: its own design and comparison, its layers
and colors, zoom, selection, measurements, panelized state and 3D view. **＋**
opens a new empty tab, **Import design…** opens into it, or choose **Open in a
new tab** in the import dialog to keep the current design as it is. Tabs come
back after a reload: the tab you were on opens first, the others are parsed in
the background while a progress bar over the canvas shows what is happening, so
you can start working straight away. **Alt+T** opens a tab, **Alt+W** closes
one, **Alt+←/→** (or **Alt+PageUp/PageDown**) switch between them and
**Alt+1–9** jump to a tab; middle-click a tab to close it, and on a focused tab
**Delete** does the same.
**Close all** forgets every one of them.

### See it in 3D

Press **3D view** and the board is shown as a physical board, in place of the
2D view: soldermask over copper, gold or tin finish on the pads, silkscreen,
drilled and plated holes, and the board edge at its real thickness. Turn it,
zoom in on a pad, or look at it from below. Its settings are in the **3D** tab
of the right-hand column, which appears while the 3D view is on. Press
**3D view** again, or Esc, to go back.

A 3Dconnexion SpaceMouse works in the 3D view too: click **SpaceMouse** under
**Motion** and move the cap to pan, zoom and turn the board (WebHID, desktop
Chrome or Edge; no driver needed).

<p align="center"><img src="docs/img/3d.png" alt="An Arduino Uno shown as a 3D board" width="640"></p>

- **Looks:** soldermask color (glossy or matte), surface finish, silkscreen
  color, and a high-detail mode for close-ups.
- **Close-ups:** the wheel zooms toward the spot under the cursor and stops
  just short of the surface, and turning then pivots on that spot. Once you
  stop moving close in, the area in view is redrawn at screen resolution or
  better at every point, at any zoom: on a tilted view, finer near you and
  coarser toward the horizon, in nested layers.
  Copper, soldermask and silkscreen stand at their thickness everywhere,
  with straight walls at their edges, so a thick copper layer shows from far
  away as well as close in, and via barrels meet the surface around them.
- **Lighting:** directional, spot or even (uniform) light, its direction,
  height, color and brightness, fixed in place or following your view.
  Reflections and mask gloss have their own sliders, and there are presets,
  including a low-angle light for inspecting relief.
- **Turn it any way:** drag to tumble the board freely, past the straight
  top or bottom view. **Bottom** turns the board over in a short animation
  (pulls back, turns it, comes back in), so both sides are seen in the same
  light; **Top** turns it back.
- The **Top** and **Bottom** buttons above the layer list put the 3D view
  back to its default: the realistic layers, the board turned to that side
  and fitted.
- **Perspective or orthographic** projection, with one button (or **P**).
- **Stackup:** choose a manufacturer (JLCPCB, PCBWay, OSH Park, Eurocircuits
  or generic) and a build. CAMView picks the usual build for the number of
  copper layers in your design, and you can change any layer's thickness:
  the board follows as you type. The board edge shows the stackup as a
  cross-section, a band per copper layer, core and prepreg.
  Builds that a manufacturer publishes layer by layer use their numbers;
  the others are marked as nominal.
- **Layers:** the layer list on the left chooses what is on the 3D board, with
  a selection of its own: entering 3D checks what a finished board shows
  (outer copper, soldermask, silkscreen, drills), and your 2D selection comes
  back when you leave. Uncheck the soldermask to see the bare copper.
- **Drawings:** check a documentation, assembly or other layer and it is
  printed on the board like silkscreen, in its layer colour, on the side you
  choose. A drawing plotted to be read from the other side can be mirrored.
- **Select and highlight:** click the board to select a pad, trace or part as
  in 2D, with the same highlights; picking a part or net in the lists, or
  searching, turns the board and zooms to it. The vias and plated holes of a
  highlighted net light up too, and the rest of the board steps back.
- **Explode:** a slider pulls the board apart along its thickness, so you can
  see how it's made: silkscreen, soldermask, every copper layer including the
  inner ones, prepreg and core, with the plated holes running through.
  Click copper on any layer of the exploded stack to highlight its net on
  every copper layer, through its vias; soldermask and silkscreen thin out
  while a net is lit.

<p align="center"><img src="docs/img/3d-explode.png" alt="A 4-layer board pulled apart into its layers" width="640"></p>

The 3D view follows along when you open another design, and remembers its
settings in your browser.

### And a few more things

- Cross-check a schematic against its layout, so you see parts that are
  missing from one or the other.
- Compare testpoints between two designs and save the report as HTML or CSV.
  Bottom-side probing is mirrored for bed-of-nails fixtures.
- Simulate a trace or net: pick a fab stackup in the Simulate tab (or
  right-click a trace) for impedance, S-parameters, loss breakdown and TDR,
  with `.s2p`, HTML, PNG and print/PDF export.
- Reload the page and your boards are still there, with the same zoom and
  colors.

## On a phone or tablet

CAMView works with a touch screen. The board and the 3D model both take the
gestures you expect:

- **One finger** pans the board; in 3D it turns the board.
- **Two fingers** pinch to zoom and slide to pan, around your fingers.
- **Tap** selects a pad, trace or part; **double-tap** zooms to it.
- **Long-press** is the right-click: it opens the board menu (properties,
  zoom to, highlight net, hide layer, measure, copy coordinates, RF), removes
  a fiducial, tooling hole, router slot or V-score on a panel, and hides a
  cell in Display colors.
- **Layers** and **Properties** sit above the canvas and slide their panes
  over the board; the backdrop, Esc or the pane's chevron closes them.
- The ribbon becomes a strip of tabs; tap one to drop its commands down for
  the length of one action, so the board keeps the screen.

Every button, layer row and dialog is sized for a fingertip, and the page
never scrolls or zooms underneath the board while you are working on it.

## What it opens

| | |
|---|---|
| **Gerber** | Output from KiCad, Eagle, Altium/Protel, gEDA, P-CAD, CAM350 and others. Classic RS-274X as well as X2 and X3 with their extra metadata. A loose folder, a selection of files or an archive (`.zip`, `.7z`, `.rar`, `.tar.gz`, `.tar.bz2`, `.tar.xz` and others, password-protected ones included) all work. |
| **Drill files** | Excellon, including slots and routed holes. |
| **Gerber job files** | `.gbrjob`, used to tell the layers apart. |
| **ODB++** | As an archive (`.tgz`, `.zip`, `.7z`, `.rar`, ...) or an unpacked folder. |
| **PADS Layout ASCII** | The plain-text `.asc` export of a PADS Layout design. Add the matching netlist `.asc` from the schematic and CAMView cross-checks the two. |

If a file uses something CAMView can't draw correctly yet, it tells you
instead of showing you a wrong picture. The current list is under
[Limitations](#limitations).

## Your files stay with you

Everything happens inside your browser tab. The files you open are never
sent anywhere, and the page isn't even allowed to make network requests.
That makes it safe to use with designs you can't share. The site is a
handful of static files and has no server-side code at all.

## Under the hood

CAMView is written in plain JavaScript, with no framework and no build step.
A few parts that were fun to build:

- The Gerber parser is written from scratch, following the official
  specification. It runs in a background worker, so the page stays
  responsive while a big set loads.
- Drawing is done with WebGL2. Each board is turned into GPU geometry once,
  so zooming and panning don't redraw anything from scratch. Without WebGL2
  it falls back to a regular canvas.
- Layers are recognized from file attributes, job files, the file naming
  habits of common CAD tools, and finally the file contents.
- The 3D view uses [three.js](https://threejs.org), bundled with the site.
  The copper, mask and silkscreen are painted into textures, and a custom
  shader turns them into materials and surface relief. Holes are cut in the
  shader, so they stay round however far you zoom in. The surface is drawn as
  one level per combination of copper, mask and silkscreen, and the outlines
  between them are traced from the textures into walls. Close in, a patch of
  the view is painted again at high resolution and traced the same way.
- The tests run against real boards, including the official Ucamco
  examples and several open-hardware projects.

The format details are in [`docs/gerber.md`](docs/gerber.md).

## Run it yourself

There's nothing to build. Serve the `www` folder with any static web server:

```bash
python3 -m http.server 8999 -d www
```

and open <http://127.0.0.1:8999>. Or use Docker, the same way the public site
runs:

```bash
docker compose up -d --build     # http://localhost:8090
```

To run the tests:

```bash
node --test test/*.test.js
./test/fetch-corpus.sh           # optional: download the example boards
```

## Limitations

These are reported as a warning when a file uses them:

- step-and-repeat panels (`%SR`) and image transforms (mirror, rotate, scale, offset)
- clear (exposure off) primitives inside aperture macros, which are approximated
- old RS-274D files that need a separate aperture list
- X3 component data in the parts list

## Credits

Boards in the screenshots and bundled demos: Bus Pirate v3.6a by Dangerous
Prototypes (CC BY-SA 3.0), Arduino Uno (CC BY-SA), and the Gerber example and StickHub designs
published by Ucamco. AnyLeaf ELRS 2.4 GHz receiver by AnyLeaf (MIT); Olimex
ESP32-EVB rev A by Olimex Ltd. (Apache-2.0); LibreVNA by jankae (GPL-3.0). The exploded board is the `video` demo from
[KiCad](https://gitlab.com/kicad/code/kicad) (GPL). Triangulation by [earcut](https://github.com/mapbox/earcut)
(ISC). 3D rendering by [three.js](https://threejs.org) (MIT). The optional 3D RF check is [NobuRF](https://github.com/Llompi/NobuRF-Public), bundled under AGPL-3.0 (source in `third_party/noburf`). Full list of vendored libraries, versions, licences and hashes: [docs/third-party.md](docs/third-party.md).

## License

[AGPL-3.0](LICENSE) — Copyright (c) 2026 Erhan.
