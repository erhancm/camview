# CAMView panelization: plan

Status: revision 5 (2026-12-09). **P0–P8 and the post-review fixes are built**
(PRs #26–#40 on `main`); see §10.
Goal: turn the open board into a manufacturing panel (an array) in CAMView, with
V-score lines or milled tabs with mouse bites, rails, panel fiducials taken from
the board's own fiducials, tooling holes, and an advanced settings window. Then
write a panel fabrication package in **Gerber** or **ODB++** that a fab accepts
without redrawing it.

### Owner decisions (2026-12-07)

1. **Fab profiles for all of them**: JLCPCB, PCBWay, Eurocircuits, plus a
   Generic profile (§1.5).
2. **V-scores go into a separate file**: never onto the outline layer.
3. **Separation is either V-cut or milling.** Tabs and mouse bites are used only
   when milling is chosen instead of V-cut. Both are supported.
4. **Export formats: Gerber and ODB++ only.** "Gerber" means the usual Gerber
   set with its Excellon drill files. Any input format (Gerber, ODB++, PADS)
   can be exported to either.

---

## 1. What the research says

### 1.1 What a panel contains

| Element | Purpose |
|---|---|
| Board instances | N copies in a grid, 0/90/180/270° |
| Rails / frame | Conveyor edge, carries fiducials and tooling holes |
| V-score lines (V-cut mode) | Straight 2-sided groove, snap apart. Straight, horizontal/vertical, **edge to edge of the whole panel** at every fab. |
| Tabs + mouse bites (milling mode) | Boards routed free with a cutter, held by tabs that are perforated |
| Global fiducials | Pick-and-place and stencil alignment of the panel; 3 or more, asymmetric |
| Tooling holes | Mechanical location, NPTH |
| Markings | Panel ID, date, orientation arrow |

### 1.2 How V-scores travel in the data (separate file)

- **Gerber**: a dedicated file `%TF.FileFunction,Vcut*%` (Gerber spec, since
  revision 2021.11; `Vcut,Top|Bot` for one-sided). It holds only the score
  lines, drawn edge to edge, and also carries `%TF.Part,Array*%`.
- **ODB++**: a `ROUT` layer (e.g. `vscore`) in the matrix whose line features
  carry the system attribute **`.vcut=YES`** ("V-Score Edge, assigned to rout
  features that are cut in a V-shape", ODB++ 8.1 spec, System Attributes).
- JLCPCB/LCSC ask for "V-CUT" on the outline layer instead. Following the owner
  decision, CAMView writes the separate file anyway; the JLCPCB profile shows an
  export note: "V-scores are in `<file>`. Mention it in the order remarks."
- The panel drawing (SVG) always lists the scores in a table.

### 1.3 Format features used by the writers

**Gerber**
- `%TF.Part,...*%`: `Single`, `Array`, `FabricationPanel`, `Coupon`, `Other`.
  A customer panel is `Array`.
- `%SR%` step-and-repeat (one level, grid, no rotation) and `%AB%` block
  apertures with `%LR/LM/LS%` (2016.12+): possible compact output, off by
  default for compatibility.
- Fiducials: `%TA.AperFunction,FiducialPad,Local|Global|Panel*%`.

**ODB++** (8.1 spec, read from the PDF)
- Step-and-repeat is native: the panel step's `stephdr` holds `STEP-REPEAT { NAME,
  X, Y, DX, DY, NX, NY, ANGLE, FLIP, MIRROR }` records. `X/Y` place the child's
  datum point (`X_DATUM/Y_DATUM` in the child's stephdr); `DX/DY/NX/NY` make a grid;
  `ANGLE` is in degrees, **clockwise**; `MIRROR` is about the x axis; `FLIP` turns
  the step over (symmetric buildups only). Several records may name the same step,
  so mixed rotations are fine. `TOP/BOTTOM/LEFT/RIGHT_ACTIVE` give the rail widths.
- `.pad_usage` feature attribute: `toeprint; via; g_fiducial; l_fiducial;
  tooling_hole; bond_finger`. Panel fiducials get `g_fiducial`, tooling holes
  `tooling_hole`.
- The matrix layer `TYPE` values include SIGNAL, POWER_GROUND, MIXED,
  SOLDER_MASK, SOLDER_PASTE, SILK_SCREEN, DRILL, ROUT, DOCUMENT, COMPONENT.

### 1.4 Prior art

- **KiKit** (KiCad panelizer): the configuration split (layout / source / tabs /
  cuts / framing / tooling / fiducials / text / post) is the template for the
  settings window. Its V-cut *offset*, mouse-bite *drill/spacing/offset/prolong*,
  `3fid`/`4fid` and corner tooling holes map one-to-one. KiKit works on KiCad
  boards; **CAMView panelizes fabrication data** (Gerber, ODB++, PADS).
- **FAB3000 / CAM350 / Valor**: a generated score layer, a panel drawing, and a
  step-and-repeat table.

### 1.5 Fab profiles

Every value comes from the fab's own page (Sources), checked 2026-12-07. Blank
means the fab does not publish it: the profile then falls back to Generic and
shows "(generic)" beside the value. Profiles are data (`www/panel-profiles.js`),
each value carrying its source URL.

| Rule | JLCPCB | PCBWay | Eurocircuits | Generic |
|---|---|---|---|---|
| Panel size, min | 70×70 (V-cut) | 50×50 (assembly) | 50×50 | 70×70 |
| Panel size, max | 475×475 (V-cut both ways) | 330×530 (assembly) | 420×580 (fab); 326×426 (assembly) | 330×420 |
| Rails, width | 5 recommended (3 min load-bearing) | 5 (min 3; options 5/6/7/8/10) | 5 min, all 4 sides (+2 for break routing) | 5 |
| **V-cut** board thickness | ≥ 0.6 (not 0.4) | 0.6 – 2.4 | ≥ 0.8 | 0.8 – 2.0 |
| V-cut angle | 25°, both sides | 30° (20/30/45/60 offered) | | 30° |
| V-cut residual web | ≈ ⅓ thickness | ≥ 0.25 mm | | ⅓ thickness, ≥ 0.25 mm |
| Copper to score line | 0.4 min, 1.0 recommended (from centreline) | 0.5 (page says "0–0.5 mm", unclear) | 0.45, outer and inner (from board edge) | 0.5 |
| Board gap with V-cut | 0 | 0, or > 3 with rails ≥ 5 | 0 | 0 |
| Min distance between scores | (2 on one help page) | | 5.0 | 5.0 |
| Jump scoring | no | no | no | no |
| Min connecting edge | 3; 5 when ≤ 0.8 thick | | | 5 |
| Outline tolerance after V-cut | ±0.4 | ±0.5 | | ±0.5 |
| **Milling** gap between boards | 1.6 or 2 typical, 1.2 min | 1.6 | 2.0 (2 mm cutter) | 2.0 |
| Board to panel edge (milled) | | | 7.0 | 7.0 |
| Tab width | | ≥ 1.6 (≥ 2 for tabs without holes) | | 2.0 |
| Mouse-bite hole | 0.6 | 0.45 min, 0.55–0.6 regular | | 0.6 |
| Hole edge-to-edge spacing | 0.35–0.4 (0.3 min, auto-adjusted) | 0.35 | | 0.35 |
| Holes per tab | 5–8 | 5–6 | | 5 |
| Tab sets | ≥ 2 per side up to 30 mm, one more per 50–60 mm | | | as JLCPCB |
| Mouse-bite position | frame centreline or ⅓ into board | | | ⅓ into board |
| **Fiducial** copper dia | 1.0 | 1.0 (1–3 allowed) | | 1.0 |
| Fiducial mask opening | | 1.7 | | 2.0 |
| Fiducial clear area | | radius 2R min, 3R preferred | | 3R |
| Fiducial position | centre ≥ 3.85 from panel edge | ≥ 5 from edge | | ≥ 5 (satisfies both) |
| Fiducial count / pattern | | 3, L-shape, asymmetric | (must be in customer data) | 3, asymmetric |
| **Tooling hole** | 2.0 (FAQ: 1.152, assembly) | 2.0 NPTH, 4 per panel | (eC-registration holes 3.0 seen in a search snippet only; not in the profile) | 2.0 NPTH |
| Order-time note | "V-scores in separate file" remark | | eC advises letting them panelise V-cut jobs | |

---

## 2. Where it fits in CAMView today

- Models are mm-based item lists (`circ`, `poly`, with width, fill and
  clear-polarity), per layer, from `gerber.js` (Gerber/Excellon), `buildOdbDesign`
  and `buildModel` (PADS) in `app.js`.
- `board3d-data.js` already extracts **outline loops, cutouts and drill holes**
  from all three formats: the panel uses it for board extents and edge checks.
- `deriveNets` (Gerber) and the ODB/PADS nets give per-item nets: needed to tell
  a fiducial (net-less, isolated) from a pad.
- The ODB++ reader picks **one step** (`odbStep`) and ignores `STEP-REPEAT`:
  it must learn panels so exported ODB++ panels can be checked by loading them
  back (and fab-made ODB++ panels open correctly).
- There is **no writer** of any fabrication format and **no zip/tgz writer**.
- The parser keeps item geometry, not source tokens, and flattens arcs (48
  segments per circle ≈ 10 µm chord error at r = 5 mm). Fine for viewing, not
  for re-emitting fab data: hence the writer design in §5.
- A local KiCad 10 install can `kicad-cli pcb export odb` and `gerbers`: a
  reference for what a valid ODB++ job and Gerber set from one board look like.

---

## 3. User-facing design

### 3.1 Panel mode

- New toolbar button **Panelize**. It enters panel mode the way the 3D view
  does: the canvas shows the panel; a **Panel** tab appears in the right column
  (quick controls: profile, rows, columns, method V-cut/Milling, rails,
  Export…, DRC list); Esc leaves and restores the board view.
- The source design is never modified. The panel is a *description*
  (`state.panel`) that references the source model.
- **Advanced settings…** opens a non-modal, draggable window over the canvas so
  the preview stays visible while values change (live, debounced).

### 3.2 Advanced settings window (tabs)

1. **Fab profile**: JLCPCB / PCBWay / Eurocircuits / Generic / Custom. Picking
   one fills the defaults *and* the DRC limits; every value shows its source
   link and check date; "(generic)" marks a fallback. Custom profiles are
   duplicated from one of these and saved (localStorage + JSON file).
2. **Layout**: rows × columns or "fill the profile's max panel"; gaps X/Y
   (forced to the method's rule: 0 for V-cut, the milling gap otherwise);
   rotation per row/column (0/90/180/270, "alternate rows 180°"); board origin
   (outline bbox / drill origin); panel size and board count readout; *optimise*
   tries both orientations to maximise the count within the profile limits.
3. **Frame & rails**: none / top+bottom / left+right / full frame; width per
   side; corner radius or chamfer; rail copper (none / hatched / solid, for
   copper balance); keep-out between rails and boards.
4. **Separation**: method **V-cut** or **Milling**.
   - V-cut: angle, residual web (mm or ⅓ of thickness), board thickness (taken
     from the 3D stackup when set), extension past the panel edge, offset (into
     board/gap), sides (both, or top/bottom only where a fab allows it).
     Scores are placed automatically on every board-board and board-rail
     boundary and can be edited (§3.3).
   - Milling: cutter diameter (= gap), tab width, tabs per edge or spacing,
     auto-placement on straight edges, mouse-bite hole diameter, edge-to-edge
     spacing, holes per tab, offset into the board (⅓ default), prolong.
5. **Fiducials**: source (*from a board fiducial* / *custom*), copper diameter,
   mask opening, clear area, count (3 asymmetric / 4 with one offset), sides
   (top, bottom, both), edge distance, "add to paste layer" (stencil
   fiducials); the list of fiducials detected on the board with
   **Use as template** (§4.3).
6. **Tooling holes**: diameter, count (2/3/4), corners, edge offsets,
   asymmetric shift, plated/non-plated, mask and copper clearance; the board's
   exact circular cut-outs and semicircular edge half-holes detected and drilled
   with a new tool per diameter (non-plated by default) instead of routed.
7. **Text & markings**: free text with variables (`{date}`, `{boards}`,
   `{panel_w}`, `{panel_h}`, `{source}`), layer (silk/copper, top/bottom), size,
   position; orientation arrow.
8. **Output**: format **Gerber** or **ODB++**; for Gerber: drill as Excellon
   (default) or X2 Gerber drill, compact `SR`/`AB` (off by default); for ODB++:
   panel and child step names, `.tgz` or `.zip`; panel drawing (SVG), panel
   config JSON, assembly XY when parts are known; file naming pattern.

### 3.3 Direct manipulation on the canvas

- V-cut mode: click a gap to remove/restore its score; drag a score line: it
  snaps to board edges and gap centres, stays horizontal/vertical and always
  runs edge to edge (no jump scoring at any profiled fab).
- Milling mode: drag tabs along an edge, click to add or remove one.
- Drag fiducials and tooling holes along the rails; right-click deletes;
  "+ fiducial" / "+ tooling hole" tools; positions snap to the keep-outs.
- The measure tool keeps working (copper to a score, fiducial to edge, …).

### 3.4 DFM checks (live list in the Panel tab, click → zoom to the spot)

V-cut
- Score not straight / not edge to edge / not horizontal-vertical.
- Copper on any layer of any instance (after rotation) closer to a score than
  the profile limit; SMD pads and tall parts near a score (warning; JLCPCB's
  2 mm advice for stress-sensitive parts).
- Board edge along a score not straight → board is not rectangular there:
  suggest Milling.
- Scores closer together than the profile minimum; slivers below the minimum
  connecting edge; board thickness outside the V-cut range.

Milling
- Gap smaller than the cutter; tab narrower than the minimum; too few tab sets
  for the edge length; mouse-bite hole closer to copper than the profile limit.

Both
- Panel size outside the profile limits.
- Fiducial too close to the panel edge, mask opening or clear area too small,
  copper/silk in its clear area, symmetric pattern (180° ambiguity), fewer than
  3 per assembled side.
- Tooling holes too close to an edge or a fiducial, symmetric pattern.

---

## 4. Engine design

### 4.1 Panel description (pure data, JSON-serialisable)

```js
panel = {
  v: 1, profile: 'jlcpcb', method: 'vcut' | 'milling',
  source: { id, origin: 'bbox'|'drill', outline: [...rings] },
  instances: [{ x, y, rot }],             // board placement, panel mm
  frame: { kind, widths:{t,b,l,r}, corner, copper },
  vscores: [{ axis:'x'|'y', at, sides, anchor }],          // V-cut mode
  tabs: [{ instance, edge, at, width, bites:{ d, gap, n, offset } }], // milling
  fiducials: [{ x, y, side, d, mask, clear, from: 'board:<id>'|'custom' }],
  tooling: [{ x, y, d, plated }],
  texts: [{ text, layer, x, y, size, rot }],
}
```

- New module **`www/panel.js`** (no DOM, like `gerber.js`; usable in the page,
  in workers and in Node tests): `layout(source, settings) → panel`,
  `autoVscores(panel)`, `autoTabs(panel)`, `autoFiducials(panel, template)`,
  `drc(panel, model, profile) → findings`, `flatten(panel, model) → model` (one
  model with the same item shape, for 3D, hit-testing and the cross-format
  writers).
- **`www/panel-profiles.js`**: the §1.5 table as data with per-value sources.
- Settings saved per source set name in localStorage (like colours and session
  state) and exportable as JSON.

### 4.2 Preview and interaction

- 2D canvas: draw the source model once per instance with `ctx.setTransform`;
  rails, scores, tabs, fiducials and holes are an overlay group ("Panel") in the
  layer list.
- WebGL: reuse the cached geometry (`glDrawModelCached`) per instance with a
  transform uniform: N boards cost N draw calls, not N× geometry. Check with the
  perf harness on the largest corpus board × 20.
- Hit-testing: invert the instance transform, run the existing `hitTest` on the
  source, report "board 3 (row 2, col 1)" plus the item.
- 3D (later): feed `flatten()` to `board3d-data.extract()`; V-scores as grooves.

### 4.3 Fiducial extraction ("from the current board")

Candidates, strongest evidence first:

1. **Declared**: X2 `AperFunction,FiducialPad,*`; ODB++ `.pad_usage` =
   `g_fiducial`/`l_fiducial` or `.fiducial_name`; PADS/ODB parts whose ref
   starts with `FID`/`FD` or whose decal/package name contains `FIDUCIAL`.
2. **Geometric** (plain Gerber, nothing declared): a round copper flash
   0.5–3 mm with
   - a concentric mask opening ≥ 1.5× its diameter on the same side,
   - no drill hit, no paste opening (or one equal to the pad: stencil fiducial),
   - net-less / a single-item net in `deriveNets`,
   - no other copper inside the mask opening.
   Each candidate gets a score; candidates are listed in the Fiducials tab and
   ringed on the canvas; the user confirms.
3. **Template**: the chosen fiducial's copper diameter, mask opening and clear
   area define the panel fiducial (copper + mask on the chosen sides, optional
   paste). The DRC compares it with the profile (e.g. PCBWay's 1.0/1.7 mm) and
   warns, without changing it, when it differs. Board fiducials stay local
   fiducials and are listed per instance in the assembly XY.

Default placement: 3 per assembled side on the rails at the profile's edge
distance, asymmetric (one corner empty, or the 4th shifted ≥ 5 mm); bottom
fiducials sit at the same physical spots as the top ones.

### 4.4 V-score generation (V-cut mode)

- Auto: a score on every shared boundary between adjacent columns/rows (gap 0)
  and on each board-rail boundary. Each spans the panel bbox plus the
  extension. Manual edits are kept across re-layout when their anchor (gap
  index / rail) still exists.
- Copper clearance: per score, collect copper items of every instance whose
  bbox lies within the limit, then exact distances with the existing
  `shapeDist`/`distSeg`; where clear polarity is involved, test against the
  composited copper (the 10 µm scanline runs `deriveNets` already builds).

### 4.5 Tabs and mouse bites (milling mode)

Needs polygon booleans (panel substrate = frame ∪ boards ∪ tabs − routed
slots). ~~Vendor Clipper2~~ — built in P6 without it (`www/panel-mill.js`, see
§10 P6): boards and frame never overlap, only axis-parallel tabs cut them, so
the union is an edge split plus inside tests, on true lines and arcs. The rout path = the substrate's
boundary, offset by the cutter radius; mouse-bite holes are NPTH hits along each
tab's board-side edge, offset into the board. Works for any board outline, not
only rectangles.

---

## 5. Output

Two formats, three writer routes. The route depends on input → output:

| Input ↓ / Output → | Gerber (+ Excellon) | ODB++ |
|---|---|---|
| Gerber | **A**: transform the source text (lossless) | **C**: model writer |
| ODB++ | **C**: model writer | **B**: copy the job, add a panel step (lossless) |
| PADS | **C**: model writer | **C**: model writer |

The panel's own features (rails, scores, tabs, mouse bites, fiducials, tooling
holes, texts, rail copper) are always generated by CAMView, so every route
shares one emitter for them per format.

### 5.1 Route A: Gerber → Gerber (lossless)

- Make the existing lexer walkable without rendering (refactor `parseGerber`
  into tokenizer + interpreter).
- Normalise once: `%FSLAX46Y46*%`, `%MOMM*%`, inch → mm, absolute coordinates,
  G74 → G75 arcs, expand any source `%SR%`.
- Per instance: transform coordinates and `I/J`; at 90/270° swap `R`/`O`
  aperture sizes (new D codes), add the angle to `P` apertures; macro apertures
  get a rotated copy (rotation is a primitive parameter) or, when unsafe, the
  flash is written as a region from the evaluated geometry; regions and
  polarity pass through.
- Attributes: keep `TA/TO/TD`; `%TF.Part,Array*%`; refresh
  `GenerationSoftware`/`CreationDate`; recompute or drop `.MD5`.
- Excellon: `M48`, `METRIC,TZ`, `FMAT,2`, merged tool table, transformed hits,
  `G85` slots and `M15/M16` routs. Mouse bites and tooling holes go to the NPTH
  file; milling paths to a rout file (`FileFunction,NonPlated,1,N,Rout`) and the
  profile.
- Separate files: `<name>-Vcut.gbr` (`FileFunction,Vcut`), `Profile` (panel
  outer edge, plus the milled contours in milling mode), panel `.gbrjob`.

### 5.2 Route B: ODB++ → ODB++ (lossless)

- Copy the source job unchanged (its board step stays as the child, e.g.
  `pcb`); add a step `panel`:
  - `stephdr`: one `STEP-REPEAT` record per row (or per rotation group), with
    `ANGLE` converted to ODB's clockwise convention; `*_ACTIVE` = rail widths;
  - `profile`: the panel outline;
  - panel layers' `features` on the panel step: rails/rail copper on copper
    layers, fiducials (`.pad_usage=g_fiducial`) with mask openings, tooling
    holes (`.pad_usage=tooling_hole`) on the NPTH drill layer, texts on silk;
  - V-cut: a new matrix layer `vscore`, `TYPE=ROUT`, lines with `.vcut=YES`;
  - milling: a `ROUT` layer with the rout path, mouse bites on the drill layer.
- Update `matrix/matrix` (new step and layers), `misc/info`, and the
  attribute tables (`@`/`&` headers) of each touched features file.
- Package as `.tgz` (ODB++'s usual) or `.zip`.

### 5.3 Route C: model writer (cross-format and PADS)

- The parsers must keep **true geometry** on items: arc records (centre,
  radius, angles, direction) beside the flattened points, flash records (shape,
  size, rotation) for pads (PADS and ODB already carry `shape/size`; Gerber
  apertures are known at parse time).
- Gerber emitter: flashes as C/R/O/P apertures, strokes with C apertures, arcs
  as G02/G03, regions as G36/G37 with arcs, clear polarity as `%LPC%`.
- ODB++ emitter: `P` pads with standard symbols (`r`, `rect`, `oval`, …),
  `L`, `A`, `S` surfaces with `OB/OS/OC/OE/SE`, a matrix built from the source
  layer typing (copper/mask/silk/paste/drill/outline), nets in `eda/data` when
  the source has nets (X2 `TO.N`, derived nets, PADS nets).
- Excellon emitter shared with route A.
- An export report lists anything approximated (e.g. a macro written as a
  region).

### 5.4 Packaging

- Small STORE-only zip writer and a ustar `.tar` + gzip (`CompressionStream`,
  available in the browser) writer, ~150 lines, no dependency. Download via
  Blob, as the testpoint report does. Nothing leaves the browser; the CSP is
  unchanged.
- Always included: panel drawing (SVG: dimensions, score table or tab list,
  fiducial and tooling coordinates), `panel.json` (the settings), `README.txt`
  (profile used, notes such as the JLCPCB V-score remark).
- Assembly XY (when parts are known): one row per part per instance (pattern
  `R12_3`), rotated, plus panel fiducials.

---

## 6. Phases

Each phase ends deployed and verified, on its own branch from `origin/main`,
landed the usual way (Gitea PR, fast-forward merge).

| Phase | Scope | Done when |
|---|---|---|
| **P0 spike** | Write `panel-profiles.js` from §1.5; recheck Eurocircuits' 0.45 mm and PCBWay's "0–0.5 mm" V-cut clearances; Clipper2 licence; KiKit in a workspace venv as oracle; a reference ODB++ job and Gerber set from `kicad-cli` | profiles + tests that every value has a source |
| **P1 layout & preview** | `panel.js` layout, Panelize button, Panel tab, settings window (Profile, Layout, Frame, Output shells), instanced 2D/GL preview, per-instance hit-testing, saved settings | 20× the largest corpus board pans in the same fps class as one board; layout unit tests |
| **P2 V-cut** | auto + manual scores, Separation tab (V-cut), canvas editing, V-cut DRC, rectangularity check | synthetic board with copper at 0.3/0.5 mm from its edge flags exactly per profile |
| **P3 fiducials & tooling** | extraction (declared + geometric), template, auto placement, tooling holes, texts, their DRC | detection finds the fiducials of the public corpus boards that have them and nothing else (precision/recall table) |
| **P4 Gerber export (route A)** | tokenizer refactor, transform writer, Excellon, Vcut file, gbrjob, drawing, zip | exported zip dropped back into CAMView renders pixel-identical to the preview and `deriveNets` finds N× the board's nets; KiKit oracle on a KiCad corpus board with equal settings |
| **P5 ODB++ export (route B) + ODB reader panels** | panel step, stephdr, vscore ROUT layer, tgz/zip; reader honours `STEP-REPEAT` | exported ODB++ reloads in CAMView identical to the preview; structure checked against the `kicad-cli` ODB++ reference |
| **P6 milling** | Clipper2, tabs, rout path, mouse bites in both writers, milling DRC | an irregular synthetic board panelizes with a closed rout path and correct bites, in both formats |
| **P7 route C** | true-geometry items in the parsers, Gerber and ODB++ model emitters (PADS → either, Gerber ↔ ODB++) | round trip per pair on the corpus; arc error 0 against the source |
| **P8 extras** | 3D panel view with grooves, assembly XY, multi-design panels, compact `SR`/`AB` | per item |

P1–P4 is the first release (Gerber in/out, V-cut); P5 adds ODB++; P6 milling;
P7 completes every input → output pair.

---

## 7. Testing

- Node unit tests: `test/panel.test.js` (layout, scores, tabs, DRC),
  `test/panel-profiles.test.js`, `test/gerber-write.test.js` (aperture and arc
  rotation, round trip over every corpus Gerber set from
  `test/fetch-corpus.sh`), `test/odb-write.test.js`, `test/pack.test.js` (zip/tgz
  readable by the existing `archive.js`).
- Browser harness in `camview-panel/` (dedicated browser window, in-page
  captures, AGENTS.md §6): preview shots, canvas editing, DRC list, export →
  reload round trip.
- Oracles: KiKit (in a local venv) panelizes a KiCad corpus board with
  equal settings, compared on panel size, score positions, fiducial and hole
  coordinates; `kicad-cli pcb export odb` as the reference ODB++ layout.
- Fixtures: public corpus only (kicad-video, arduino-uno, ucamco sets,
  private-odb, synthetic sets). The confidential test board never appears in tests,
  docs, commits or screenshots.

## 8. Risks

- **Fab rules are incomplete and change**: profiles carry sources and dates,
  gaps fall back to Generic visibly, DRC findings are warnings.
- **Lossless re-emission** (route A): macros under rotation, `IPNEG`,
  `LM/LR/LS` in the source, G74 arcs. Each gets a test; when unsure, that object
  becomes a region from evaluated geometry and is listed in the export report.
- **ODB++ acceptance**: fab CAM is strict about matrix rows, attribute tables and
  symbol names; mirror KiCad's exporter output structure and keep the panel
  additions minimal.
- **Route C fidelity** depends on the parsers keeping true geometry: a parser
  change touching every format; schedule it after the lossless routes ship.
- **Polygon booleans** (milling) on large outlines: run in a worker.
- **Performance** of many instances in 2D canvas mode: GL instancing; 2D falls
  back to a cached bitmap per board when N is large.

## Sources

- JLCPCB V-cut standards: https://jlcpcb.com/blog/v-cut-panelization-standards
- JLCPCB panelization help: https://jlcpcb.com/help/article/pcb-panelization
- JLCPCB process edges and positioning holes: https://jlcpcb.com/help/article/specifications-for-adding-process-edges-and-positioning-holes
- JLCPCB edge rails/fiducials for assembly: https://jlcpcb.com/help/article/how-to-add-edge-rails-fiducials-for-pcb-assembly-order
- JLCPCB PCBA FAQ (1.152 mm tooling holes): https://jlcpcb.com/help/article/common-pcba-after-sales-issues-and-faq
- JLCPCB mouse-bite guide: https://jlcpcb.com/blog/technical-guidance-mouse-bite-panelization-guide
- PCBWay panel requirements for assembly: https://pcbway.com/pcb_prototype/Panel_Requirements_for_Assembly.html
- PCBWay rails, fiducials, tooling holes: https://pcbway.com/helpcenter/design_instruction/PCB_Panelization__Breakaway_Rails__Fiducial_Marks__Tooling_Holes.html
- PCBWay V-cut requirements: https://pcbway.com/helpcenter/design_instruction/What_is_your_requirements_of_V_cut_.html
- PCBWay tab-route standard: https://pcbway.com/helpcenter/design_instruction/What_is_your_factory_s_standard_of_panel_by_tab_route_.html
- Eurocircuits customer panel basics (V-cut): https://www.eurocircuits.com/Panel-instructions-Vcut-basics
- Eurocircuits customer panel by customer: https://www.eurocircuits.com/technical-guidelines/panel-guidelines/customer-panel-by-customer/
- Eurocircuits copper layout (0.45 mm to the edge for scored boards): https://www.eurocircuits.com/pcb-design-guidelines-copper-layers/
- PCBWay capabilities (V-cut angle, thickness, residual, tolerance): https://www.pcbway.com/capabilities.html
- Ucamco Gerber spec 2026-05: https://www.ucamco.com/files/downloads/file_en/554/gerber-layer-format-specification-revision-2026-05_en.pdf
- Ucamco Gerber spec 2021-11 (adds Vcut, Vcutmap): https://www.ucamco.com/files/downloads/file_en/451/gerber-layer-format-specification-revision-2021-11_en.pdf
- ODB++ Design Format Specification 8.1 (stephdr, .vcut, .pad_usage, matrix types): https://odbplusplus.com/wp-content/uploads/sites/2/2024/08/odb_spec_user.pdf
- KiKit panelization: https://yaqwsx.github.io/KiKit/latest/panelization/cli/ , https://yaqwsx.github.io/KiKit/latest/panelization/scripting/
- Altium on mouse bites and V-scores: https://resources.altium.com/p/mouse-bites-and-v-scores-how-depanelize-pcbs
- Fiducial guidance: https://www.advancedpcb.com/en-us/resources/blog/fiducials/ , https://resources.pcb.cadence.com/blog/fiducials-on-pcbs-panels-and-stencils

## 10. Progress log

### P0 (2026-12-07): done
- `www/panel-profiles.js`: JLCPCB, PCBWay, Eurocircuits, Generic; every value with
  its source page and a note; `resolve()` marks Generic fallbacks.
  `test/panel-profiles.test.js` (5 tests): every fab value names an existing
  source, Generic defines every rule, values plausible.
- Rechecked: Eurocircuits 0.45 mm is "copper to board edge" for scored boards
  (copper-layers guideline); PCBWay's "0–0.5 mm" stays ambiguous (profile uses
  0.5 with a note); PCBWay capabilities added angle, thickness, residual web and
  tolerance.
- Milling geometry library: **`clipper2-ts` 3.0.0** (BSL-1.0, no dependencies),
  vendored in P6. *(P6: not used; see there.)*
- Moved: KiKit oracle to P4, `kicad-cli` reference ODB++/Gerber exports to P4/P5
  (where they are first compared against).

### P1 (2026-12-07): done, not committed
- `www/panel.js` (layout, transforms, size/gap/rail checks, fill) +
  `test/panel.test.js` (8 tests).
- `glrender.js`: view transform takes an off-diagonal term (`rx, ry`), so a copy
  is drawn rotated from the same GPU buffers.
- `app.js`: Panelize button and mode (like the 3D view; Esc leaves), Panel tab
  (profile, V-cut/Milling, columns, rows, rotation, frame, fill, size, checks),
  floating **Panel settings** window (Fab profile table with sources, Layout,
  Frame & rails, Separation), copies drawn per layer in both renderers, rails
  and panel edge overlay, click hit-tests the copy under the cursor (info shows
  "Copy n of N: column, row, turned"), zoom-to maps through the selected copy,
  settings saved per design in localStorage.
- Harness `camview-panel/`: `panel1.mjs <set> <tag> [gl|2d]` (8
  checks), `fpsgl.mjs <set>` (pan fps), `prof2d.mjs` (2D per-layer timing).
  kicad-video, arduino-uno, private-odb: all checks pass in WebGL and Canvas2D.
- WebGL, 20 copies vs one board while panning: 55–61 fps both (kicad-video,
  private-odb, arduino-uno). **Canvas2D fallback** (no WebGL2 or `?renderer=2d`):
  20 copies ≈ 620 ms per frame vs 5 ms for one board (path rasterisation cache
  misses); planned fix: one cached bitmap per rotation, drawn per copy.
- Deliberately not in P1: measuring in panel mode (Measure is disabled there),
  the Output tab (comes with P4 instead of an empty shell), 3D of the panel (P8).

### P2 V-cut (2026-12-08): done
- `panel.js`: `vscores()` puts one score on every column/row boundary (two, one
  per board edge, when the gap is not 0) and on every board-rail boundary,
  edge to edge plus the extension; milling has none. Hand edits live in
  `settings.vedit` by anchor (`c0`, `r1`, `c0a`/`c0b`, `l`/`r`/`b`/`t`): `'off'`
  or a shift in mm, so they survive rail and profile changes. `scoreTargets()`
  (board edges, gap centres) for snapping; `editScore()`.
- `vcutDrc(P, board)`: copper to score per profile (error below the minimum,
  warning below the recommended), exact from item boxes because the lines are
  axis-parallel; follows rotated copies; marks a 1 mm strip of the offending
  copper, not the whole plane. Copper outside the board outline is left out
  (one info line), hairline strokes (≤ 0.01 mm, an outline traced on copper)
  too. Also: score through a copy, scores on top of each other / closer than
  the profile's spacing, board thickness outside the V-cut range, residual web,
  and straight edges (`outlineSides`: one straight run = rounded/chamfered
  corners, info; shorter or in pieces = warning, "consider milling").
- The panel lays out on the outline's centreline (the real edge), not the
  model bbox that includes half the outline's line width.
- `app.js`: scores drawn dashed magenta (removed ones faint); hover shows the
  resize cursor; click removes/restores, drag moves with snapping; findings
  with a place are clickable (zoom + red box); Separation tab: groove angle,
  thickness (1.6 default), residual web (⅓ thickness, ≥ profile minimum),
  extension, groove depth/width readout, "Restore the automatic scores".
- Tests: `test/panel.test.js` +8 (scores, gaps, edits, **copper 0.3/0.5 mm per
  profile**: JLCPCB/PCBWay/Eurocircuits/Generic flag 0.3 and pass 0.5; JLCPCB
  warns at 0.5 below its 1.0 recommendation; rotation; rectangularity;
  thickness/spacing; off-board copper). 98/98 Node tests pass.
- Browser (`camview-panel/vcut2.mjs <set> <tag> [gl|2d]`, 11
  checks): kicad-video (GL and Canvas2D), arduino-uno, private-odb all pass.
  What the real boards report, checked against their data: kicad-video's +5V
  inner plane is 0.01 mm from the left edge and its outline has a cut-away
  corner and notches; arduino-uno has copper 0.79 mm from its edges (warning
  for JLCPCB), a cut corner, and 3979 copper text objects (a disclaimer) below
  the board; private-odb traces its outline on top copper as hairlines.
- Found for later: panel copies also draw off-board objects (the Uno's
  disclaimer text lands on the rail): P4 export must clip each copy to its
  outline. The board thickness does not come from the 3D stackup yet.

### P3 fiducials & tooling (2026-12-08): done
- **Detection** (`Panel.findFiducials`, input gathered by `panelFindFiducials`
  in app.js, cached per design): declared first — X2 `FiducialPad`
  (gerber.js now keeps the aperture function on flashes as `it.fn`), ODB++
  `.pad_usage`/`.fiducial_name`, parts named `FID…`/`FD<n>` or with a
  `FIDUCIAL` package. Geometric: round outer-copper pad 0.5–3 mm (flash, dot
  stroke or circle polygon), no drill, paste absent or equal (stencil
  fiducial), a mask opening ≥ 1.5× the pad, and nothing else inside it or at
  least a copper-free ring one pad wide (clear-polarity discs drawn after the
  copper are honoured). The mask opening is **measured** (the largest circle
  inside the drawn mask items, sampled; capped at 3× the pad), not looked up as
  a flash: the Arduino Uno draws its openings as rings of 2.18 mm strokes.
- **Precision/recall on the public corpus** (truth: declarations, plus close-ups
  and measurements for the rest):

  | Board | Truth | Found | TP | FP | FN | Evidence |
  |---|---|---|---|---|---|---|
  | ucamco1 | 2 | 2 | 2 | 0 | 0 | X2 FiducialPad; geometric-only also finds both |
  | private-odb (ODB++) | 6 | 6 | 6 | 0 | 0 | geometric-only finds all 6 |
  | private-gerber (same board, Gerber, no drill file) | 6 | 6 | 6 | 0 | 0 | geometric only |
  | arduino-uno | 3 | 3 | 3 | 0 | 0 | 1.016 mm pads, own nets, 1.4 mm copper-free, stroke-drawn openings |
  | kicad-video | 0 | 0 | – | 0 | – | 1003 round pads, all openings < 1.2× |
  | ucamco3 | 0 | 0 | – | 0 | – | 64 round pads, openings 1.0× |
  | bus-pirate, hellboard, split-plane, synthetic, pcb-tools | 0 | 0 | – | 0 | – | no round undrilled pads in range |

  Precision 17/17, recall 17/17. Time: 30–450 ms, once per design.
- **Panel marks** (`Panel.marks`): on the long rails (top/bottom, else
  left/right); tooling holes in the corners (4/3/2/0, profile count and
  diameter, 5 mm in), fiducials beside them, 3 leaving one corner empty or 4
  with the 4th shifted 5 mm; across the rail at the profile's edge distance
  when the clear area still fits, else the rail centre. Sides default to **as
  on the board** (private-odb: both). Size from the chosen board fiducial
  (template) or custom; clear area from the profile (≥ the mask opening).
  Rail texts with `{date} {boards} {panel_w} {panel_h} {source}`, in one of
  four stroke faces (Plotter, Condensed, Wide, Bold — the silkscreen is
  strokes, so a face sets width and weight, not outlines), and nudged off the
  rail by a hand offset (`ox`, `oy`, mm) in steps of the operator's own.
- **Editing**: drag a fiducial/tooling hole (0.05 mm grid), right-click
  removes, "Add a fiducial", restore buttons; edits in `settings.medit` by id.
- **Checks** (`marksDrc`): fewer than 3 per side; pattern the same turned 180°
  or mirrored (error); centre closer to the panel edge than the profile (names
  the rail width that would fit); clear area off the panel or into a copy;
  V-score through a clear area / tooling hole / text; tooling hole too close
  to an edge, into a copy, or in a fiducial's clear area; mask opening vs the
  profile; template size vs the profile (info); symmetric tooling (info);
  text off its rail, over a copy or a clear area, or on a missing rail.
- Settings window: **Fiducials** (sides, board/custom, count, sizes, edge, the
  board's fiducials with "use as template"), **Tooling holes**, **Text** tabs.
  Board fiducials ringed cyan in every copy (template solid).
- Tests: 104/104 Node (+7 P3). Browser `camview-panel/fid-ui.mjs
  <set> <tag> [gl|2d]` 13/13 on ucamco1, private-odb, kicad-video (GL) and
  arduino-uno (Canvas2D); `fid3.mjs <set> [noshots]` the detection survey,
  `fid-near.mjs` near misses + geometric-only rerun.
- For later: fiducial/text geometry is preview only until the P4 writers emit
  copper, mask and silk for it; the Uno's measured opening is capped at 3× the
  pad (it is ~4.4 mm); ucamco1 reports copper 0 mm from its edge scores (inner
  planes, not checked further).

### P4 Gerber export, route A (2026-12-08): done
- **Writer** (`www/panel-export.js`, pure, Node-tested): each source Gerber is
  read once into a normalised command list (mm, absolute, G74 resolved to G75
  centres, `%SR%` expanded, attributes kept) and written once per copy in
  `%FSLAX46Y46*%`/`%MOMM*%`. Turned copies get turned apertures (R/O sides
  swapped, P rotation added) and macro copies (`NAME_R90`, inch macros scaled
  inside the expressions, rotation added to every primitive). X2 object
  attributes get the copy's tag (`Board_2-GND`; N/C kept) so copies do not
  share a netlist. Excellon is written from the parsed hits/slots/routes
  (`METRIC`, 3 decimals). Not a tokenizer refactor of `parseGerber`: a second,
  small reader; the round trip below keeps the two in step.
- **Left out**: objects wholly outside the board outline (the Uno's disclaimer,
  KiCad's off-board silk), documentation/assembly/component layers, the old
  job file. On the outline, straight edges on a V-score or the panel edge are
  dropped (cut by the score), everything else (cut corners, inner cut-outs)
  stays, and the panel edge is added with `AperFunction,Profile`.
- **Added**: `<name>-Vcut.gbr` (`FileFunction,Vcut`), fiducials on outer
  copper (`FiducialPad,Panel`) and mask, tooling holes in the NPTH file (new
  file when the set has none; plated: pad + mask opening), rail texts on the
  silkscreen in a built-in stroke font (the preview now draws the same
  strokes; bottom texts mirrored), `.gbrjob`, drawing SVG (scores, fiducial and
  tooling coordinates), `panel.json`, README (profile, files, left-out files and
  counts, open findings, the JLCPCB V-score remark). Stored zip, no dependency.
- **UI**: Export section in the Panel tab (button, note with the off-board
  count), Output tab in the settings window (what goes in, last export report).
  Only Gerber sources and V-cut panels export for now (ODB++ P5, milling P6).
- **Viewer fixes found on the way** (gerber.js): `%SR%` step-and-repeat now
  repeats; macro primitive 4 read its rotation from the closing point's x
  (KiCad RoundRect pads were turned by a fraction of a degree, and a rotated
  copy could not turn); primitive 5 turned about its centre instead of the
  macro origin; primitive 22 was read as an outline.
- **Round trip** (`camview-panel/rt.mjs <set> rows cols rot [alt]`):
  export, reload with `buildDesign`, match every object against the source
  moved by each copy (0.1 µm, as P-CAD hatches its mask with 1 µm lines 3 µm
  apart; drills 1 µm ± 2, Excellon keeps µm; leftovers paired within 2 µm,
  as the viewer samples arcs into polylines), the rest must be panel marks. All 11 corpus Gerber sets pass at 2×3/0°, kicad-video, ucamco1,
  ucamco3 and arduino-uno also at 3×2/90° alternating, private-gerber (a large
  board) and its renamed copy at 0°/270°. Nets: each copy
  holds exactly the board's nets that stay clear of its edge (planes reaching
  the edge join across a score, as they would on the real panel). At 90° the
  P-CAD board shows a few more derived nets per copy: `deriveNets` is exact in
  x and samples y every 0.02 mm, so turning changes the sampling of its 0.01 mm
  hatch; one copy compared object by object is exact at 0/90/180°.
- **Preview = export** (`export-ui.mjs <set> <tag> gl|2d rot x,y,w`): click
  Export, catch the download, screenshot the preview (overlay off), load the
  zip, same view, screenshot, diff; differences must lie on panel marks, the
  panel edge, scores or off-board objects. Zoomed views: kicad-video GL (two
  spots) 16 and 7 px of 783k, Uno 2D 0, Uno GL 1, ucamco1 at 90° 147, bus-pirate
  0. At fit zoom (1.4 px/mm) GL/2D antialiasing differs on 2–5% of pixels
  between the instanced and the plain path; zoomed in it vanishes.
- **KiKit oracle** (`kikit-oracle/run.sh` + `compare.mjs`; KiKit
  1.8.1 in `kikit-venv`, run through `kicad-py`:
  KiKit fails on KiCad 10's SWIG bindings): KiCad's ecc83 demo, 2×3, V-cut,
  5 mm rails. Panel size equal (144.78 × 93.82), all 300 top copper, 624
  bottom copper, 204 drill, 300 mask and 3636 silkscreen objects in the same
  place and size; V-scores equal, KiKit's horizontal ones 5 µm off the board
  edges (ours on them, the copper agrees with ours).
- Tests: 115 Node (+11: export, tagging, outline primitive; gerber SR test updated).
- For later: the preview still draws off-board objects (the export leaves them
  out and the Panel tab says how many); 3D/GL instancing of a filtered model
  would fix it. Large sets export on the main thread (hellboard 3 s, 48 MB).
  Excellon route arcs (G02/G03 in route mode) are not parsed, so not written.


### P5 ODB++ export, route B (2026-12-08): done

- **Writer** (`PanelExport.exportOdb`, `panel-export.js`): the source job is
  copied byte for byte (the viewer reads archives with
  `TextDecoder('latin1')`, which is windows-1252, so the writer maps
  0x80–0x9F back), the board step stays the child. Added: step `PANEL`
  (`matrix` gets a `STEP` block after the last one) whose `stephdr` holds one
  `STEP-REPEAT` per copy (`X/Y` = the copy's transform applied to the child's
  `X_DATUM/Y_DATUM`, `ANGLE` = 360 − rot, clockwise; `NX=NY=1`, so mixed
  rotations need nothing special) and the rail widths as `*_ACTIVE`; its
  `profile` is the panel edge; its own features are the marks: fiducials on
  the outer copper and mask (`.pad_usage=g_fiducial`), tooling holes on the
  first through drill layer (`.drill` plated/non_plated + `.pad_usage=
  tooling_hole`, a `tools` file; a new `DRILL_PANEL` layer when the job has
  none; plated: copper ring + mask opening), rail texts as `L` strokes on the
  `SILK_SCREEN` layers (a note when the job has none on that side). V-scores:
  new matrix layer `VSCORE`, `TYPE=ROUT`, span outer copper, lines with the
  boolean `.vcut`; every existing step gets a blank features file for it.
  `misc/info` gets the new `JOB_NAME`/`SAVE_DATE`/`SAVE_APP`; the stale
  `.matrix.sum`/`.info.sum` are dropped. Drawing, `panel.json` and README go
  in the job's `user/` folder. Units MM throughout; file syntax as in KiCad
  10's ODB++ writer (`kicad-cli pcb export odb`), checked side by side.
- **Packaging**: `PanelExport.tar` (ustar, GNU long-name entries) +
  `gzip` (`CompressionStream`), `.tgz`. Nothing new to load.
- **Reader honours STEP-REPEAT** (`app.js`): `odbStep` shows the top panel
  step (one that repeats others and that nothing repeats), else the old
  choice; `odbInstances` walks the repeats (datum, clockwise `ANGLE`,
  `MIRROR` flips x first, `NX/NY/DX/DY` grids, nested up to 4 levels).
  `buildOdbDesign` and `buildOdb` parse each step once and move the features
  per copy; nets, parts and pins get the copy's tag (`Board_2-GND`,
  `Board_2-R12`, like the Gerber export's X2 tags); ref labels on the board
  stay plain. Attaching ODB++ copper to a PADS layout still uses the board
  step. Folder drops of an ODB++ job now keep the whole job (stephdr, tools,
  symbols, misc), byte for byte, so it can be exported.
- **UI**: the Export button reads "Download ODB++ panel (.tgz)" for ODB++
  boards; the Output tab describes route B. A job that is already a panel
  cannot be panelized again.
- **Round trip** (`camview-panel/odb-rt.mjs <set> rows cols rot
  [alt]`, in the browser page: export, tgz, `readArchiveText`, `buildOdbDesign`):
  every item of the reloaded panel is a source item moved by one copy (layer,
  bb to 1 µm, ±1 µm for rounding of the moved coordinates, net and part with
  the copy's tag), each source item appears once per copy, and the rest is
  exactly the panel marks (fiducial pads, mask openings, tooling holes, score
  lines, panel edge, text strokes); nets, parts and pin links = copies ×
  board. private-odb at 2×3/0°, 3×2/90° alternating and 2×2/270°; KiCad's ecc83
  demo exported with `kicad-cli pcb export odb` (`sets/odb-ecc83`) at 2×3/0°
  and 3×2/90° alternating (11 364 items, 78 nets, 90 parts at 6 copies): all pass.
- **Preview = export** (`export-odb-ui.mjs <set> <tag> gl|2d rot [x,y,w]`):
  ecc83 GL 2 px of 783k outside the marks, 2D at 90° 0 px; private-odb zoomed GL
  2 and 1 px, 2D 0 px. At fit zoom private-odb differs on ~1.6% of pixels along
  object edges: the instanced-vs-plain antialiasing noted in P4, gone when
  zoomed in. The 3D view opens on a reloaded panel (`odb-3d.mjs`).
- Tests: 118 Node (+3: ODB++ export structure, refusals, tar long names).
- Not checked by an independent ODB++ reader: the STEP-REPEAT reading
  (datum, clockwise angle) follows the 8.1 spec and KiCad cannot import
  ODB++, so writer and reader agree with each other and the spec text only.

### P6 milling (2026-12-08): done

- **No Clipper2.** Running the downloaded package was refused in this
  session's sandbox, and the panel does not need general booleans: boards and
  the frame never overlap (the layout keeps the routed gap), and only the tabs,
  axis-parallel rectangles, cut them. `www/panel-mill.js` (pure, Node-tested)
  works on the readers' own primitives (`ln` / `arc` with centre and
  direction): `chain` (endpoints into closed loops, 5 µm), a grid `index`,
  `hits` along an axis line, even-odd `inside`, `contour(shapes, rects)` = the
  boundary of shapes ∪ tabs (split every primitive where a tab edge crosses
  it, keep the pieces outside every tab, keep the tab-edge pieces outside every
  shape and other tab, chain), `area` (arcs exact), `sample`. The same
  function runs on the viewer's sampled outline for the preview and on the
  source's true lines and arcs for the export.
- **Tabs** (`Panel.millTabs`): on every copy side that faces a neighbour (next
  column/row) or a rail; one per `tabEvery` mm, at least two on a side that
  fits them (`tabs` overrides). Each is probed across its band (7 lines plus
  one just outside each side, so a step cannot run along a tab side): the
  facing edge of both boards must be straight within 0.25 mm and the gap open;
  else the nearest straight stretch within the tab's share of the side, else
  the least uneven spot, reported. The tab runs from 0.5 mm inside one board
  to 0.5 mm inside the other (or the rail). Width = the bites' span (5 × 0.6 +
  4 × 0.35 = 4.4 mm for JLCPCB), at least the profile's minimum.
- **Mouse bites**: a row of `n` holes across each board end of a tab (only
  the board side of a rail tab), each centre found by a ray to the board edge
  at its own position (so curved edges work), moved `inset × d` into the board.
- **Editing**: click a tab to remove or restore it, drag it along its edge
  (`settings.tedit`, by id `R0_1_0` = right side of row 0 col 1, tab 0);
  Separation tab: tab width, tabs per side, hole diameter, spacing, holes per
  tab, inset, "Restore the automatic tabs". Preview: the routed contour
  (orange), tabs (red when uneven), holes.
- **Checks** (`millDrc`): copy held by no tab (error); fewer tabs on a side
  than the profile asks; tab on an uneven edge; no board edge under a tab;
  tab width, hole size, spacing and count against the profile; holes wider
  than the tab; copper near a mouse-bite hole (new rule `biteCopper`, generic
  0.5 mm, measured on the real item shapes via `copperDist`, worst hole per
  tab end); contour not closed; no closed outline (bounding box used).
- **Gerber**: the outline file's board-edge strokes (those that chain into
  closed loops) are replaced by the contour, written with the source's true
  arcs (`G02/G03`, cut where a tab joins) and `AperFunction,Profile`; other
  outline objects stay. Bites go into the NPTH file (new when the set has
  none) with the non-plated tooling holes. README, drawing (contour filled
  even-odd, tabs, holes, tab list), job file as before.
- **ODB++**: the panel step's profile is the contour as one surface: the
  outer loop an island (clockwise), slots and cut-outs holes
  (counter-clockwise), `OS`/`OC` from the board step's profile (KiCad writes
  its arcs there as short `OS` runs, which stay so). Bites are non-plated
  pads (`.drill=non_plated`) on the through drill layer, with a second tool
  in its `tools`. No `VSCORE` layer on milled panels. P5's V-cut profile
  island is now clockwise too.
- **Fixture**: an irregular 40 × 30 mm board made with KiCad 10's Python API
  (`camview-panel/irregular/make.py`: r3 and r10 arcs, a 45°
  chamfer, a 7 × 8 mm notch, a round cut-out, tracks, vias, pads), exported by
  `kicad-cli` as Gerber + Excellon (`sets/irregular`) and ODB++
  (`sets/odb-irregular`).
- **Round trip** (`camview-panel/mill-rt.mjs <set> rows cols rot
  [alt] frame`, browser page): export, read back with the viewer's readers, and
  check that the contour closes with no open piece, has the preview's loops
  with the same areas, every bite is in the drill data at its place and size,
  inside its board, its centre inset × d from that board's edge (so it cuts
  the break line), across its tab; copper = copies × source + marks; no
  milling error. All pass: the irregular board as Gerber at 2×2/0° rails top
  and bottom, 3×2/90° alternating with a full frame, 2×3/270° rails left and
  right; as ODB++ at 2×2/0°, 3×2/90° alternating, 3×3/180°; and the corpus:
  kicad-video, arduino-uno (90° alternating), ucamco1, bus-pirate, hellboard,
  private-gerber (Gerber), ecc83 (ODB++, 0° and 90° alternating) and the
  confidential ODB++ job. Read-back loop areas agree with the preview within
  0.007 mm² (Gerber; the reader samples arcs at 5°) and 1e-7 mm² (ODB++); bite
  centres lie within 0.005 mm of inset × d from their board's edge.
- **What the real boards showed**: copper near the bites on kicad-video,
  ucamco1 and bus-pirate (planes and pours run to the edge), ecc83 (0.13 mm)
  and the Uno (0.29 mm): real, as a hole reaches (inset + ½) × d = 0.5 mm into
  the board; `biteCopper` is 0.3 mm (generic), not 0.5 (which would ask for
  1 mm from every milled edge). Bus-pirate's Eagle outline draws 128 strokes
  twice: duplicates are dropped before chaining (and replaced with their
  twin). An outline with gaps is closed with straight lines up to ¼ of the
  board's short side (a run closes on itself only if that encloses ¼ of the
  box: no corner-arc "lenses"), reported as a warning; hellboard has no
  closed outline at all and milling follows its bounding box (info). The
  Uno's outline layer has open lines (USB and power-jack overhang) that stay
  as drawn and now cross the routed slots: the README says so. The irregular
  board at 0° has one tab per column pair where no 4.4 mm stretch is straight
  on both boards (r10 arc against the chamfer): placed at the least uneven
  spot and reported.
- **UI** (`mill-ui.mjs [set] gl|2d`): Milling button, hover, click removes and
  restores a tab (bites go and come back), drag moves it along its edge (the
  bites follow, the contour stays closed), Separation fields (3 holes and 3
  tabs per side take effect, warning), restore, export button.
- Milled relayout (tabs, bites, contour, checks): 3–17 ms on the corpus;
  kicad-video took 136 ms in the copper check against its large pours, now
  memoised per board-frame point.
- Tests: 124 Node (`test/panel-mill.test.js`, 7: loops/arcs/inside; tabs
  avoid the notch, contour closes, cut-outs stay holes, bites per board end;
  tab edits and the no-tab error; bite and copper checks; Gerber export with
  true arcs and bites; ODB++ profile island/holes/arcs and bites; outline
  gaps. The two "milled panels are refused" tests went).
- Not done: a rout layer with cutter-centre paths (the outline/profile carries
  the routed contour; fab CAM adds the tool compensation); the KiKit oracle for
  tab placement (KiKit places tabs differently by design).

### P7 route C, model writer (2026-12-08): done

- **The shared model** (`www/panel-convert.js`, pure, Node-tested) holds a
  board in mm, as true geometry: layers by kind (copper, mask, paste, silk),
  side and copper order. Objects: pads (`x, y`, an aperture shape c / r / o /
  rr / ch / di / p or a group of objects, counter-clockwise rotation, clear
  polarity, net); strokes; arcs (centre, ends, direction); surfaces (islands
  with holes, loops of lines and arcs). Drills are plated or not (holes,
  slots, routs), and the profile is outline loops. Readers:
  - `fromGerber` reads the aperture table, evaluating macros into object
    groups with the viewer's own parser, plus `%LP%` and `TO.N`.
  - `fromOdb` reads features with their arcs; user symbols become groups,
    nets come from `eda/data`, and negative layers become a positive image.
  - `fromPads` uses true geometry that `pads.js` now keeps beside the sampled
    points:
    - `segs` / `holeSegs`: lines and arcs of pieces, pours, cut-outs and routes.
    - `geo`: square and finger pad shapes at their angle, and slotted drills.
    - `lw`: the text stroke width.
- **PADS parser split out** of `app.js` into `www/pads.js` (UMD, so Node can
  test it); the viewer is unchanged.
- **Gerber writer** (`toGerber`):
  - Apertures are made as needed: C, R, O and P, with a round hole when the
    shape has one.
  - Rotated or non-standard shapes become literal macros (21 / 1 / 4
    primitives; the hole as an exposure-off circle).
  - Arcs are written as `G02`/`G03` with I/J, and nets as `TO.N`.
  - Clear objects use `%LPC%`.
  - A surface with holes becomes one region with cut-ins: a ray from each
    hole's rightmost point splits the outer loop there, so arcs stay arcs.
  - The drills are Excellon files from route A's writer, and the outline is
    `Edge_Cuts`.
- **ODB++ writer** (`toOdb`):
  - Standard symbols in microns (`r`, `s`, `rect…xr/xc`, `oval`, `di`,
    `donut_r`). Other shapes become user symbols named by their content, so
    two files' D10 never collide.
  - Pads are written as `P … 8 <angle>`, with `L`, `A` and `S` records.
    Islands run clockwise and holes counter-clockwise.
  - The matrix is ordered silk, paste, mask, copper by side, then the drill
    layers (plated, non-plated).
  - The profile is written, and `eda/data` gets the nets (`NET` / `SNT TRC` /
    `FID`).
  - `fonts/standard` is made from the panel's plotter font.
- **The panel writers are unchanged.** Route C writes a single-board Gerber
  set or ODB++ job and hands it to route A or B. Those routes now also take
  `notes` / `skipped` / `preface` for the README ("converted job", what is
  approximated, what was left out).
- **UI**: a Format select in the Output tab. Gerber in, ODB++ in and PADS can
  each go out as Gerber or ODB++. The default stays the source's own format
  (or Gerber for PADS), so routes A/B are chosen unless the user changes it.
  The export note says when the files are converted.
- **What is approximated** (listed in the README):
  - PADS texts are drawn in the plotter font (KiCad's newstroke is GPL-2, so
    it is not used), upper case only.
  - Copper pours come out as the poured outline that PADS stores.
  - When an ODB++ job is attached to a PADS board, its copper replaces the
    PADS copper layer by layer, as the viewer shows it.
- **Arc error** (`arcError`): every arc of the source must be in the result
  with the same centre, radius and direction. It must have the same ends
  (either way round), or pieces on its circle that cover it end to end (a
  cut-in may split an arc). The result is measured in mm.
  - Gerber → ODB++ → Gerber on 11 sets (kicad-video, arduino-uno, ucamco1,
    irregular, synthetic, split-plane, bus-pirate, hellboard, pcb-tools,
    ucamco3, private-gerber): every arc back, worst 3e-14 mm.
  - Every layer matches by object count, and every drawn item's box is within
    1 µm (the inch sources round once).
  - ODB++ → Gerber → ODB++ (ecc83, irregular): arc error 0.
  - A confidential PADS job to Gerber and to ODB++: object counts equal on
    every layer, worst arc 0.7 nm, which is the source's mil resolution.
  - One real fix came out of the corpus: ucamco1's source arcs have ends at
    radii 10 nm apart. The model takes the mean radius and keeps both ends,
    so the arc is written back as given.
- **Viewer fix**: a standard Gerber aperture's round hole (`C,1.2X0.5`,
  `R,…X…X0.4`, …) is now drawn as a hole in the flash. It was drawn as a full
  pad.
- **Tests**: 138 Node tests; `test/panel-convert.test.js` has 14 (the last one: off-board objects).
  - A synthetic PADS layout, `test/fixtures/synthetic-pads.asc`, has:
    - an arc corner, a silk arc and circle, a copper area with an arc, a
      hatched pour with an arc and a cut-out
    - square, round and finger pads, a 45° finger, parts at 30° and 120°, a
      mirrored part, a slotted hole, routes with an arc and a via
  - PADS → Gerber / ODB++ is checked by layers, drills, profile, arc error,
    nets in `eda/data`, and the image of each copper, mask and paste layer
    (as the viewer parses the written file) against the viewer's drawing of
    the layout.
  - A hand-written Gerber layer covers macros with a clear part, rotated
    polygons, obrounds, holes in apertures, a full circle, and a region with
    an arc and a clear hole. Gerber → ODB++ → Gerber draws pixel-identical.
  - A model board covers rotated, rounded, chamfered and diamond pads, a
    donut, a negative pad, and a surface with round and square holes. ODB++ →
    Gerber has its symbols, macros, `%LPC%` and image checked.
  - Cut-in area is exact. A PADS board is panelized through both writers.
  - The fetched corpus (6 sets) runs Gerber → ODB++ → Gerber, with item boxes
    and arc error checked.
- **Browser round trip** (`camview-panel/conv-rt.mjs <set>
  gerber|odb`, browser page):
  - The test opens the source, panelizes it (2 × 2 V-cut, JLCPCB), picks the
    other format in the Output tab, presses Export and catches the archive.
  - It reads the archive back with the viewer's readers. Each copy of each
    copper, mask and paste layer is drawn at 0.05 mm in board coordinates,
    against the source as the viewer draws it. For ODB++ the drawing uses the
    feature ops, so negatives erase as on screen.
  - Results, worst copy per layer: all pass.
    - Gerber → ODB++: synthetic 0.48 %, kicad-video 0.96 %, arduino-uno
      0.02 %; hellboard, ucamco1, bus-pirate and irregular also pass.
    - ODB++ → Gerber: ecc83 0.2 %, irregular 0.
    - PADS → Gerber 0.37 % and PADS → ODB++ 0.32 % (synthetic).
    - A confidential job and a confidential PADS board also pass.
    - What differs is the viewer's sampling of arcs and obround ends, which
      the files keep exact.
  - Empty source layers are not required; a layer only in the export must be
    empty (an empty mask file stays a layer).
  - The harness deletes the session's IndexedDB before it opens a source. The
    reload's session restore otherwise races a slow `.tgz` open, and the test
    then compares against the last board; `odb-rt.mjs` had the same latent
    race.
- **Off-board objects** (found by the round trip on the Uno):
  - An ODB++ panel repeats the board step whole, so a converted job now
    leaves out what lies wholly outside the board box. This is the Gerber
    panel writer's rule.
  - `dropOffBoard`, per layer and per hole kind, is listed in the README as
    "left out of every copy". Before this, the Uno's copper disclaimer from
    the copy above landed on the copies below it.
  - Route B (ODB++ in, ODB++ out) still keeps them, as its README says.
- **Viewer fix**: a PADS layout whose text looks like Excellon to the file
  sniffer was refused as "Gerber and PADS at once". A layout is never taken
  as a drill file now.
- PADS with an attached ODB++ job (checked on a confidential board): every
  object is written in both formats, with arc errors at the files' resolution
  (a few nm).

### P8 extra: assembly XY (2026-12-08): done
- **Parts in one convention**: every reader now gives a part `rot`, the
  footprint's board angle in degrees counter-clockwise seen from the top, as
  KiCad's position file gives it (bottom parts: mirrored about the X axis, then
  turned).
  - Gerber: parts come from the X3 component layers (`pnp_top/bottom.gbr`), one
    per `ComponentMain` flash with `CRot`, `CVal`, `CFtp`; the layer's other
    objects of that refdes become the part's items. X3 measures a bottom part
    from a footprint mirrored about the Y axis, so its `rot` is `CRot − 180`.
  - PADS: `rot` = ori on top, 180 − ori on the bottom (PADS turns clockwise and
    mirrors after the turn); checked by putting every decal terminal on its pin.
  - ODB++: `rot` = step angle − component rotation.
- **Writer**: `assemblyXY(P, parts)` in `panel-export.js`, one row per part per
  copy (`R12_3` = R12 on board 3) through the copy's transform, rotation plus
  the copy's turn, then the panel fiducials (`FID_P1` …). Columns are KiCad's
  position file plus `Board` and `SourceRef`. Gerber zip: `<name>-panel-xy.csv`;
  ODB++: `user/<name>-panel-xy.csv`; both READMEs say so. The Output tab says
  how many parts and copies go in, or why there is no XY (Gerber without X3
  component layers).
- **Tests**: `test/panel-assembly.test.js` (4); 142 Node tests pass.
- **Oracle** (`camview-panel/asm-rt.mjs <set> gerber|odb <pos.csv>
  [rot]`, browser page): KiCad's video and Coldfire boards, Gerber + X3 and
  KiCad's ODB++, panelized 2 × 2 with copies turned 90° and alternate rows
  +180°, exported both ways. Every row, mapped back through its copy, equals
  KiCad's own position file: position ≤ 1e-13 mm from Gerber, 0.007 mm from
  ODB++ (its 0.01 mm coordinates), rotation 0°, sides all equal. For ODB++
  output from ODB++ the reloaded panel's parts (read through STEP-REPEAT)
  equal the rows.
  - KiCad's ODB++ has three solder jumpers (video W1–W3) that its position file
    leaves out (`exclude_from_pos_files`); the ODB++ export does not carry that
    flag, so the XY lists them.
  - Converted ODB++ (route C) carries no component layers yet; the CSV is
    still written.

### P8 extra: 3D panel view with grooves (2026-12-08): done
- **The 3D button works in Panelize mode** and shows the panel; Panelize and
  3D are now independent toggles (each used to switch the other off). The 3D
  tab and the Panel tab are both shown; a change in the Panel tab rebuilds the
  3D panel where the camera is. Esc leaves 3D and keeps the panel.
- **`www/panel-flat.js`** (no DOM, Node-tested): `flatten(model, P, opts)` is
  the panel as one design in the source's units.
  - Every object, ODB++ feature and part once per copy, turned and moved;
    clear objects stay in source order within their copy.
  - Nets and parts per copy as the exports name them (`Board_3-GND`); each
    copy keeps `src` and `copy`. Layers are shared with the source, so the
    layer list drives the panel.
  - Objects wholly outside the board are left out (the Uno's disclaimer no
    longer lands on the rails), as in the exports.
  - Outline: V-cut, the panel rectangle with every copy's cut-outs; milling,
    the routed contour (boards, tabs and frame as one shape).
  - Added: tooling holes and mouse bites (drills), fiducials (copper and a
    soldermask opening per side), rail texts (silkscreen).
- **Grooves** (`board3d.js`): each V-score is cut into both faces (a strip as
  wide as the groove at the surface) and drawn as V walls from each face down
  to the web, `(thickness − web) / 2` deep per side at the profile's angle,
  shaded with the edge's stackup bands. The edge walls are notched where a
  groove leaves the panel. The grooves follow the 3D stackup's thickness; the
  web and angle come from the Separation tab. Exploded layers are shown whole.
- **Selection**: a click on a copy selects the source object on that copy
  (`state.selInst`), the highlight shows on that copy only; focus maps into
  the panel.
- **Tests**: `test/panel-flat.test.js` (4); 146 Node tests pass.
- **Browser** (`camview-panel/pan3d.mjs <set> [rot]`, browser page, 9
  checks: size, grooves, holes, click on copy 3, milling in 3D, leaving 3D):
  kicad-video at 0° and 90°, arduino-uno, private-odb at 90°, irregular and
  pads-synth all pass. kicad-video 2 × 2 V-cut: 4 grooves 0.23 mm wide at the
  face, web 0.53 mm, 6884 holes = 4 × 1720 + 4 tooling holes; milled: 280
  mouse bites.
- Not done: a groove crossing a cut-out has its walls drawn across the
  opening; a non-rectangular board in a V-cut panel shows the panel material
  around it (the V-cut checks already suggest milling there).

### Fixes after the P0–P8 review (2026-12-08): done

- **Settings per board**: panel settings are stored per design (a fingerprint:
  board size, object and layer counts) instead of one shared slot. A board
  panelized before gets its own settings back. A new board takes only the
  general choices of the last one (profile, method, frame, rails, V-cut angle
  and web, fiducial style, milling, texts, output: `Panel.carry`), never its
  layout, rows and columns, or hand edits (scores, tabs, fiducials). Opening
  another design while in Panelize mode reloads the settings.
- **2D preview without off-board objects**: the copies on the panel leave out
  objects wholly outside the board outline, as the exports do (routes A and C).
  Canvas2D culls per copy; WebGL tessellates a separate, clipped geometry
  (`_glPanel`, freed with the other GPU geometry). Route B (ODB++ to ODB++,
  which repeats the board step whole) still shows them.
- **Nothing past the cut line** (2026-12-11): on the image layers (copper,
  mask, silkscreen, paste) a copy ends at its cut line: the board box with
  V-score, the routed outline with milling (`Panel.cutLoops`, `P.cut`; the box
  when the outline loops do not span it). `Panel.outsideCut` splits the panel
  area outside every copy into trapezoids. Gerber out (routes A and C→Gerber):
  `writeGerber` `opts.clip` clears those trapezoids (LPC regions) after the
  copies, before the panel's own objects, when a first-copy object crosses
  the box (always with a milled outline); the report names the files and
  counts. ODB++ out repeats the step as it is, so nothing is cut: a Checks
  warning (`panelCutFinding`) counts the crossing objects. The preview follows
  the export format (no cut for ODB++). Cut layers are drawn on their own
  buffer and the trapezoids erased before compositing: Canvas2D with
  `destination-out` (`panelCutErase`; a non-rectangular `clip()` made a
  milled-panel frame take over a minute), WebGL with `glCutErase`. A V-score
  panel cuts only the layers that hold crossing objects (`panelCutsLayer`,
  `crossLayers`), because drawing a layer isolated shifts its 1-px
  antialias fringes slightly; milling cuts every image layer. The WebGL
  overview cache covers only the panel area, so overhang past the panel edge
  is not drawn there in either format. Harness: `camview-panel/clip-ui.mjs`.
- **Overhang into the copy beside it** (2026-12-11): clearing the area outside
  *every* copy left a copy's overhang (Arduino jack silk) printed on its
  neighbour. Gerber out now clips each crossing object to its own copy:
  `objPolys` turns it into filled polygons (the viewer's parser on a small
  Gerber file; rect strokes as hulls), `clipToTrap` clips them to the convex
  trapezoids tiling the inside of the cut line (`Panel.insideCut`), written as
  dark regions. Objects it cannot clip exactly (aperture with a hole, macro
  with clear parts, rect along an arc) stay whole, and only then the old
  outside clear runs (report note). The preview draws a cut layer in copy
  groups (`Panel.cutGroups`: no copy's layer extent reaches another copy's
  box in its group) and erases outside each group's cut lines
  (`panelCutGroups`, `panelCutTraps(g)`, `glCutErase(g)`); a layer that stays
  inside the box is one group.
- **3D memory on large panels**: the 3D view no longer receives a full copy of
  the board per copy. `PanelFlat.flatten(..., { instanced: true })` copies only
  the drill holes. `board3d.js` draws the board through each copy's transform
  (`eachModel`: rasters, inner layers, drawings, selection, exploded sheets).
  The traced copper, mask and silk walls and the barrels are built for one copy
  and drawn as `InstancedMesh` (the shaders place each instance's board point).
  The rails get their own walls. A selection shows on the copy it was made on
  (`sel.copy`). kicad-video at 10 × 10 (172,004 holes): heap after the 3D build
  dropped from 2.4 GB to 160 MB, build time from 38 s to 18 s; before this,
  flattening alone ran Node out of memory at that size.
- **Tests**: `panel-flat.test.js` gains instanced and `carry` (148 Node tests).
  Browser checks: `camview-panel/probe-fixes.mjs 1|2|2gl|3`,
  `rot3d.mjs` (90°/270° copies, ODB++ route B in 3D), `heap-stages.mjs`, and
  `pan3d.mjs` (now including close-ups of the same pad on two copies).

### P8 extra: router slots on V-cut panels (2026-12-08): done

A V-score only cuts straight through, edge to edge, so a V-cut panel still
needs a router wherever a board edge leaves the score lines.

- **Automatic slots** (`Panel.vcutRoutes`, `P.routes`):
  - Every stretch of a copy's edge that isn't on a live score line or the panel edge is followed by a slot. That covers notches, rounded or chamfered corners, cut-outs, and the sides of a quarter-turned copy set back from its score.
  - The slot is the cutter's centre line, offset by the bit's radius to the off-board side. It rolls round outside corners, takes a mitre in inside corners, and is trimmed where the bit would come within its radius of another copy or cut back into the board.
  - Cut-outs are routed too, except a round one that matches a drilled hole and one narrower than the bit (both noted as info).
  - Results are cached per outline and layout, so dragging a mark doesn't recompute them.
- **Bit:** `rout.bit`, with the profile's routing width (`millGap`) as the default. Any size can be typed, and the field lists common sizes. A bit below `millGapMin` is a warning.
- **Hand edits:**
  - `redit[id] = 'off'` removes an automatic slot (click on the canvas).
  - `routAdd` holds straight slots of the operator's own. Shift+drag draws one, drag moves it, right-click removes it, and the dialog's table takes typed coordinates.
- **Checks:**
  - Stretches the bit cannot reach: up to 3 mm they are counted in one info; longer ones are a warning each. The fillet a round bit leaves in an inside corner doesn't count.
  - A removed automatic slot is a warning.
  - A hand slot cutting into a copy is an error.
  - A slot near a tooling hole or through a fiducial's clear area is a warning.
  - A copy set back from its score is no longer an error when the router cuts that side free.
- **Output:**
  - Gerber: `<name>-Mill.gbr`, FileFunction `NonPlated,1,n,NPTH,Rout`, centre lines drawn with a C aperture of the bit's diameter, listed in the job file.
  - ODB++: a new ROUT layer `MILL` with lines of the bit's diameter.
  - The drawing and the README list the slots.
  - The outline layer still shows the finished board edges.

### P8 extra: router slots cut into the 3D panel view (2026-12-09): done

The panel can be inspected in 3D with the cutter's slots actually open, so the
scrap, the board edges and the routed openings match what the fab will make.

- **`www/panel-flat.js`**: `panel.routes = { r, paths }` — the bit's radius and
  the cutter centre lines in the 3D view's units, from `P.routes` (only slots
  that are not `off`). A milled panel, or a source with no routes, gives
  `{ r: 0, paths: [] }`. Nothing else in `flatten` changes.
- **`www/board3d.js`**:
  - Each path becomes one capsule per segment (`routeCaps`, mm about the panel
    centre), added to the hole grid and hole textures the face shader already
    uses. The signed-distance shader therefore opens the panel faces exactly
    over the bit's width.
  - The edge and groove-wall shader discards fragments 4 µm inside a capsule,
    so the panel's edge pieces give way where a slot runs through them (a
    cut-out's rim, for instance) rather than covering the opening.
  - `routeWallLines` builds the walls the slots leave: the part of each
    capsule's outline that faces panel material (inside the panel, outside a
    cut-out, outside the other capsules), as open pieces or the whole ring.
    They use the edge material, so they show the stackup bands.
  - A separate slots-only texture set keeps the slots cut when the **Drill
    holes** layer is off; with it on, one merged set carries the drills and the
    slots. `U.pcbHoleCount` switched between the two (measured: 867 = 680 holes
    + 187 capsules for a 2 × 2 arduino-uno panel, 187 with the drill layer off).
  - Exploded layers stay whole, as for the V-scores: no slot walls there.
- **Tests**: `panel-flat.test.js` checks the centre lines and radius against
  `P.routes`, an `off` slot, the instanced path and the milled empty set (159
  Node tests pass).
- **Browser** (`rout3d.mjs arduino-uno [rot]`, headless Chromium, WebGL):
  arduino-uno 2 × 2 V-cut at 0° and 90° passes: 187 capsules/301 wall pieces;
  top-down pixels across the widest slot are background at the centre
  (offset 0 and 0.8 mm) and green at the bit's radius + 0.5 mm on both the
  board and scrap side; with the drill layer off the slots stay open and the
  drills close; switching to milling drops the capsules and the grooves.
  `pan3d.mjs` (arduino-uno, kicad-video) and `rot3d.mjs` (90°/270° copies,
  ODB++ route B) still pass.

### Panel layers, unmilled-edge warnings and hand routing (2026-12-09): done

- **The panel's own layers** in the layer list, above the design's, while
  Panelize is on (`#panelLayers`, styled as `Panel`):
  - **V-scores** (V-cut): checkbox and colour. Hides / shows the dashed score
    lines on the canvas and the grooves (cut and walls) in 3D.
  - **Milling**: on a V-cut panel the router slots (bit's width on the canvas,
    the through-cuts and their walls in 3D); on a milled panel the routed
    contour, tabs and mouse bites (canvas; in 3D the contour is the board's
    shape, so the row is a canvas view there). Hiding it in 3D also switches
    the face shader and the slot walls off, so the panel reads as uncut.
  - Visibility and colour are view state, stored in this browser with the
    panel settings (`camview.panel.v1` → `layers`), not in the design or the
    exported settings. The rows are refreshed by `syncPanelUI`, so counts and
    the method's rows follow the layout.
- **Clear unmilled-edge warnings** (`Panel.routDrc`): every stretch of board
  edge that no slot reaches is now a **warning**, whatever its length — it
  says how many mm, on which copy, at which point, that the board stays joined,
  and to use a smaller bit or extend/add a slot. Short stretches (rounded or
  chamfered corners, narrow notches) were previously `info`. Cut-outs narrower
  than the bit are warnings too, with the cut-out's place. The panel summary
  shows the count, total length and the number of too-narrow cut-outs in red;
  the canvas marks every unmilled stretch with a red dashed line; the findings
  are clickable and zoom to the spot. The "automatic slot removed by hand"
  warning only appears while a gap remains.
- **Gaps follow the hand edits**: `autoRoutes` now returns its sampled edge
  runs; `routeGaps` recomputes the unreached stretches against every slot that
  is on — automatic, hand-edited and hand-drawn. Adding a hand slot to cover a
  gap clears the warning; trimming a slot creates one.
- **Hand-routing an automatic slot**: dragging either end of an open slot
  extends or trims it. An automatic slot's ends are stored as
  `routEnds[id] = [x0, y0, x1, y1]` in the per-board settings (not carried to
  another board); `vcutRoutes` applies them, DRC checks the edited slot against
  the copies and the panel, and the Separation dialog lists each edited slot
  with a **Reset**. Closed cut-out loops have no ends and keep their shape.
  Hand slots still drag as a whole, are typed in the table, drawn with
  Shift+drag, and reset together with `Restore the automatic slots`.
- **Tests**: 160 Node tests (`panel.test.js` gains hand ends, rounding, a
  trimmed slot's warning, hand slots clearing a removed slot's gap, and an
  edited slot cutting a copy). Browser `routlayers.mjs` (headless Chromium,
  WebGL): the two rows and their counts, colour counts of the canvas overlays
  before/after hiding each layer, the red unmilled marks, the summary warning,
  dragging a slot end (and Reset in the dialog), 3D V-score and Milling
  toggles (`grooves 4 → 0`, `holeMode all → drill`, slot walls hidden), and a
  milled panel's single Milling row.

### Milling tab: tools, auto-route and per-section bits (2026-12-09): done

The router is now a tool-aware layer, not one bit for the whole panel.

- **Milling tab** in Advanced settings (after Separation). The V-cut settings
  stay on Separation; every router-slot setting moved here.
  - **Default bit**: a list of the common diameters (Profile, 0.8, 1, 1.2,
    1.5, 1.6, 2, 2.4, 3 mm). Sections without a bit of their own use it.
  - **Tools for auto-route**: checkboxes for the same list; the default
    selection is 1.2 / 1.5 / 2 mm. Bits below the fab profile's minimum are
    marked (but can still be selected).
  - **Auto-route (most efficient)**: for every section, try the selected tools
    and keep the largest tool that leaves at most 1 mm of that edge unmilled
    (a sliver the V-score covers); if none does, keep the tool with the least
    unmilled edge, ties to the larger bit. This keeps tool changes down and
    uses a smaller bit only where a larger one cannot reach. The report gives
    the sections per bit and the total left.
  - **Default for all sections** and **Reset the automatic slots**.
  - **Section table**: every stretch of board edge that leaves the score
    lines, per copy, with its length, unmilled length, a bit selector and a
    **Show** button that zooms to it. A bit set in a row recomputes that
    section's centre line and slot width (a smaller bit runs closer to the
    edge). The table also shows the hand-edited slot ends with their Reset.
  - Hand slots stay in the same tab and use the default bit.
- **Engine** (`www/panel.js`):
  - `sectionRuns` enumerates the edge runs independent of the bit;
    `routeSection` routes one run with its radius; `autoRoutes` applies
    `rout.sectBits` by section id. `rout.tools` and `rout.sectBits` are
    normalized and validated; `carry` keeps the tool list but never another
    board's section bits.
  - `routeGaps` uses each slot's own radius; `routDrc` names the bit of the
    gap's section, checks every bit against the profile minimum, and checks
    per-slot radii for cuts into copies and clearance to marks.
  - Section ids are `r<copy>_<index>`; a layout or score change clears the
    section bits (the edges they named no longer exist). A hand-edited slot
    end is cleared when a section bit changes.
- **Exports** use one aperture per bit in the Gerber `-Mill.gbr` (D10, D11, …
  by increasing diameter), write each ODB++ ROUT line with its own `d`, and
  draw each slot at its own width in the drawing. The tool list appears in
  the panel summary, drawing, README and file report.
- **3D** carries a radius per path (`panel-flat.js` → `routes.radii`) and
  builds each slot capsule with its own radius; face cuts and walls follow.
- **Tests**: 162 Node tests (original single-bit routing is unchanged; new
  cases cover a slit that only 1.5 mm fits, auto-route selecting per section,
  a hand-set section bit moving the path, carry, and a multi-bit Gerber/ODB++
  export with two apertures/tools). Browser `milltab.mjs`: the tab, default
  select and tool chips, auto-route using more than one bit, a section bit
  changed by hand, one aperture per used bit in the exported mill file, 3D
  radii, and the Milling tab's explanation on a milled panel.
  A private production panel was also checked manually; its data is not in
  the repo.

### 3D: the V-cut panel is one sheet, so the router's leftovers show (2026-12-14)

Reported: at the V-score line a piece of the panel stays standing inside the
milled channel; the 2D view shows it (the bit's sweep is drawn at its true
width) but the 3D view shows a clean, fully opened gap. The 3D is there to
check exactly that, so it was showing the intended shape, not the milled one.

- **`www/panel-flat.js`**: `panelSolid(P, opts)` now returns the whole panel as
  one rectangle. It used to return each copy's outer outline plus the rails and
  the web between the copies — the *intended* shape. Anything the bit cannot
  reach (a strip in a gap wider than the bit, the tab left beside a V-score, the
  piece that stays joined at the panel edge) stood outside it, and the 3D view
  hides what is outside, so it was never drawn. A V-cut panel is one sheet of
  laminate: the router slots cut it, the drills cut the holes, and everything
  left over is material.
- The off-panel mask (`offPanelMask`) now finds nothing to hide on a V-cut
  panel (the sheet covers the panel), so it returns null and costs nothing.
- `test/panel-flat.test.js`: the solid is the sheet for butted copies, with
  rails, and with gaps; a 6 mm gap routed with a 2 mm bit keeps its 2 mm strip
  in the 3D shape. `test/board3d.test.js`: the sheet keeps the panel outline's
  cut-outs as its only holes.

### 3D: the panel is the PCB material; its scrap is not drawn (2026-12-09): done

Fix for the two reports above. Hiding "disconnected" pieces was the wrong
model: on a V-cut panel the substrate outside the boards is still *connected* —
across the V-score webs — so a cut-off piece can never be recognised that way,
and a raster mask whose edge lies on material shows up as stair-steps and
leftover slivers. The panel is what the PCB is: the copies and the rails.

- **`www/panel-flat.js`**: `panelSolid(P, opts)` walks the board's outline
  (as `boardGeom` already does for the cut-outs) and returns, in model units,
  every copy's **outer** loop transformed into the panel plus the rails as
  rectangles. The outer loops only: a cut-out is filled, because its own edge
  is PCB. `flatten` puts it on the panel as `panel.solid`, for V-cut panels
  only (a milled panel's material is its routed contour).
- **`www/board3d-data.js`**: `offPanelMask(solid, bb, opts)` fills the solid
  even-odd (0.1 mm cells, at most 2048 on the longest side), grows it by
  0.4 mm and marks the complement — the substrate beyond the PCB — as hidden.
  The growth matters: a router bit is a whole diameter outside a board edge,
  so the mask's edge always falls **inside the milled void**, never on PCB
  material, and no raster edge can show in the scene. Returns null when the
  solid fills the panel (rectangular boards: nothing changes).
- **`www/board3d.js`**: uploads the mask as a 1-byte texture; the face,
  sheet, wall, edge and barrel shaders discard fragments on it
  (`pcbOff`/`pcbOffAt`). The visible edge is therefore the real one: the
  kept-side wall of the router slot (the stackup bands), i.e. the milled PCB
  contour itself. The scrap that used to stick out is simply not material.
- **No contour closing.** The mill still just follows the PCB edge — no
  closing, no extra CNC moves. The 3D mask needed no routing change. (The
  score-line reach below is a separate CAM fix and stays.)
- **Tests**: 188 Node tests (`offPanelMask` cases: a solid covering the panel
  hides nothing; an inset board keeps the board and hides the substrate; the
  rails survive; the mask is grown clear of the board edge). Browser: the
  owner panel (no rails, 180° with every second row turned) hides 662.8 mm² of
  off-board substrate — the four scrap strips are background pixels now, the
  boards and every routed slot still draw, no masked stair-steps at the
  close-ups; arduino-uno 2 × 2 with rails keeps its rails and 187 slot
  capsules; a milled panel hides nothing.

### Milling reaches the V-score (2026-12-09): done

The owner's report, with the 2D close-up of a long notch along the column
score: the mill left "a small bit of a PCB c-scored and attached". This had
been fixed earlier the same day and was undone by the 3D-material commit,
which treated the score-line slot extension as scrap-visualisation and
reverted it. It is a CAM requirement: a slot that is meant to reach a score
must be allowed its own groove width *into* the scored side.

- **Cause.** A long notch whose mouth is a score line (owner panel: 22 mm long,
  2 mm deep, 2 mm bit) has its slot centre exactly one radius from the next
  copy. `routeSection` demands 1.01 mm there, so the middle of the slot was
  trimmed, two short pieces survived at the ends, and the 2 mm × 16–22 mm
  notch strip stayed held only by the score's web. The same 0.01 mm margin
  made the auto-route count that stretch as unmilled.
- **Fix** (`www/panel.js`, restored from the earlier attempt):
  - `scoreGive(P)`: half the groove's face width,
    `(thickness - web) / 2 × tan(angle / 2)`, at least 0.02 mm (owner: 25°,
    0.53 of 1.6 mm → 0.12 mm).
  - `routeSection`: another copy may come within `rad + 0.01` only where the
    point is a live score's own groove (`give`), and the slot may pass the
    score line by at most `give`; the copy itself is still protected exactly.
  - `sectionGapLen` / `routeGaps`: a stretch inside a live score's groove is
    the score's, not an unmilled edge.
- **Effect on the owner panel** (2 × 2, no rails, 180° rows, 2 mm bit): 26
  slots / 14 unmilled stretches / 142.85 mm → **24 slots / 8 stretches /
  74.14 mm**; the 22 mm notch is one full-length slot with no gap, its
  centreline 1 mm off the back wall and its bit reaching 0.11 mm into the
  score. The 8 left are the 1.9 mm-wide cut-outs and the sub-2 mm slits that
  the 2 mm bit genuinely cannot enter (a smaller tool or the auto-route
  handles them) — no strip along a score remains.
- **Tests**: the notch-on-a-score case asserts the slot reaches > 49 mm (into
  the score's 0.12 mm) and no further; a new 20 mm × 2 mm long-notch case
  asserts one slot running the full length, reaching the score, and zero
  gaps/findings — it fails on the reverted code with 0 slots and a 24 mm
  "stays joined" warning. 188 Node tests pass.


### Drill round cut-outs instead of routing (2026-12-09): done

The owner's report: circles in the board outline are routed out. When the
shape is an exact circle it is better to drill it, with a new tool for its
diameter (unplated by default), and to detect that automatically.

- **Detection** (`Panel.detectCircles`): the viewer hands the outline over one
  stroke at a time, so the objects are chained into edge loops with
  `PM.edgeLoops` (the same geometry the router uses) before looking for
  circles. A closed inner loop is a circle when a least-squares fit puts every
  vertex and every chord midpoint on one radius, the polygon fills at least
  99% of πr², and its box is square and centred: a 48-segment sampled circle
  passes; a rectangle, oval, slot or coarse polygon does not. Circles a drill
  hit already makes are skipped. `layout` computes `P.circles` (board frame),
  `P.circleTools` (one per diameter, non-plated) and `P.holes` (panel frame,
  one per copy per circle).
- **Settings**: `tool.circles` (default on) and `tool.tools` (per-diameter
  plated flag, absent = unplated). The Tooling holes tab gains "Round cut-outs
  in the board": a checkbox plus a row per new drill tool (diameter, holes in
  all copies, plated). `carry` keeps them for the next board.
- **Not routed**: `sectionRuns` skips the circles (so V-cut router slots stop
  at them) and `millContour` leaves their loops out of the milled routed
  contour; `P.routes.skipped.newDrilled` counts them. The paths that would
  have cut the circle are gone from both the preview and the exports. V-cut
  outline objects are filtered per copy.
- **Preview / 3D**: the canvas draws the drill hits as dark discs with a grey
  (or gold, plated) ring; `panelShapes` drops the drilled loop from the V-cut
  outline and the milled contour and adds the holes, and `flatten` carries
  them as `DRILL` items so the 3D view shows bare (or plated) barrels.
- **Gerber** (`exportGerber`): the hits go to the NPTH file (PTH when plated),
  and the Excellon writer adds one tool per diameter automatically. The
  outline ops that draw the circle (`opOnCircle`) and a region drawn on it
  (`regionOnCircle`) are left out; a plated tool gets a 0.3 mm copper ring and
  a 0.05 mm mask opening. README, drawing and the file report list the tools.
- **ODB++** (`exportOdb`): `profileWithoutCircles` rebuilds the board step's
  profile without the loops, once for every `STEP-REPEAT` copy; the panel
  drill layer gets the hits (`.drill` non_plated/plated,
  `.pad_usage=tooling_hole`) and one `TOOLS` block per diameter, with copper
  ring and mask opening for plated tools. If the profile cannot be rebuilt
  safely, the circles stay routed and no drill hits are added for them, and
  the README says so.
- **Tests**: 192 Node tests (+4). New cases: a segmented outline detects a
  circle while an oval/rectangle is rejected; the V-cut router skips it (and
  still routes when `tool.circles` is off); the milled contour loses the loop;
  normalization/carry of the per-tool flags; Gerber NPTH and plated PTH tools
  with the ring and the circle gone from the outline; ODB++ child profile
  rewritten, drill/tool entries written, plated symbols added; 3D loops and
  holes.
- **For later**: a circle drawn only as an aperture flash on the outline is
  not recognised (outline circles are normally strokes or regions); a partial
  match in an ODB++ profile is handled conservatively (only the circles
  actually removed are drilled).


### Edge half-holes drilled beside rails (2026-12-09): done

The owner's report on a private test board: its outline has semicircular notches on
its left/right edges; panelizing with side rails still routed them, and some
were too tight for the 2 mm bit. A half-hole on an edge with a rail beside it
can be drilled: the rail takes the other half, and the drill (not the router)
makes the notch.

- **Detection** (`Panel.detectEdgeHoles`): after chaining the viewer's outline
  strokes into loops, a run of points between two points on one side of the
  board's box is fitted as a circle. It is a hole when the centre is on that
  side, the run is a half turn (180° ± 0.12 rad), the polygon bulges into the
  board, and the fitted radius is 0.3–5 mm. Rounded corners (90°), the bottoms
  of internal notches (not on a box side) and ovals are rejected. `from`/`to`
  are the chord endpoints; `x/y/d/side` the drill.
- **Where it can be drilled** (`edgeOtherHalfSafe`): for every copy, the half
  outside the board must be free: a rail on that side (the copy on the outer
  row/column), the panel edge (air), or a neighbouring copy's material must not
  be there (its own notch, a cut-out, a gap). A neighbouring solid board is not
  cut. The result is per-copy `P.edgeHits`; `P.holes` holds the unique physical
  hits (two copies either side of a seam share one drill), and
  `P.edgeHolesDrilled` is their count.
- **Routing**: `sectionRuns` drops a section when all its samples fall inside a
  drilled edge hole for that copy; `P.routes.skipped.edgeHoles` counts them.
  The no-rail case works too (the other half is air).
- **Gerber** (`exportGerber`): the outline arcs of the notch are dropped per
  copy and a straight chord is written along the board edge (deduplicated at a
  seam); the drill hits go to the NPTH/PTH file with one new tool per diameter.
  On the private test board the notch arcs are replaced by chords, and the
  NPTH file gets the edge holes plus the rail tooling holes.
- **ODB++** (`exportOdb`): a shared board step can only be chorded when the
  other half is free for **every** copy (`P.edgeHolesGlobal` /
  `P.edgeHitsGlobal`); then the child profile is rebuilt with the chords and
  the panel drill layer gets the unique hits and one `TOOLS` entry per
  diameter. If one copy is not safe, that edge hole stays routed and the
  README says so.
- **UI**: the Tooling holes tab lists the new drill tools with their hole
  counts (the 2 mm and 3.2 mm tools above) and the edge-half-hole note; the
  panel summary/checks list the unique drilled holes.
- **Private test board result**: its edge half-holes are found and drilled,
  fewer router slots are needed, and the unmilled stretches left are notches
  that are not half-holes.
- **Also fixed**: `circleOfLoop` took the radius from the normal equations,
  which loses a small circle to cancellation far from the origin; it now uses the mean distance to the fitted centre.
- **Tests**: 197 Node tests (+4): the edge half-hole unit case (rail / seam /
  no rail / off), the shared seam hole, Gerber chord + NPTH tool, ODB++
  child-profile chord + panel drill tool. The private board data is not in
  the repo.

### Routed sections skip their connected holes as drills; drill holes in 2D (2026-12-09): done

- **The rule** (owner): if a board-edge section still has to be routed, its
  connected automatic holes are skipped **as drills** — drilling would only add
  an operation, tool wear and time; the section's router slot makes the edge
  shape anyway. A hole is only drilled when no routed section is connected to
  it. `sectionRuns` now classifies in two
  passes: sections not wholly inside a hole are routed, and every hole they
  touch goes into `edgeSkipped`; a hole whose whole section is inside it is
  drilled and the section is dropped, but only when no other routed section is
  connected. A section on the other copy at a seam is the same physical edge:
  the connection test is not limited to the hole's copy, and it allows the
  router bit's radius, so a half-hole inside the neighbouring board's routed
  notch is skipped too (this was the private board's clash: the seam half-holes sat on
  the ends of the routed notch). `vcutRoutes` carries `edgeSkipped`; `layout`
  removes those hits from `P.holes`/`P.edgeHits`, keeps the sections for the
  router, and recomputes the tools. An edge hole skipped this way is reported
  as such ("skipped because the edge section it sits on is routed anyway"): no
  drill hit, no tool, no extra operation; the router section makes the edge.
  The shared seam hit is keyed at 0.01 mm, so both copies agree.
- **2D view**: panel drill holes are drawn as a dark bore with a bright cyan
  ring (gold when plated) and a centre cross, with a minimum on-screen radius
  so a 2 mm hole is visible at fit zoom. Source-board drill hits get a fine
  cyan ring for each copy, so the board's own holes read as holes too; they
  respect the Drill layer's visibility. The rings are batched into one path.
- **Tests**: 200 Node tests (+3): a half-hole followed by a step (one section
  the router must cut) is skipped as a drill, in the layout and in the Gerber
  export; a half-hole at a seam next to the neighbouring board's routed notch
  is skipped while the rail-side copy is drilled.
- **Private test board after the seam fix**: the half-holes at the seam ends
  of the routed notch are skipped as drills, and the clash probe (router slot
  centre line + bit radius against every drill) finds no clashes.

### Panel drills layer, optional fiducial highlight (2026-12-10, PR #79): done

- Owner: the panel's own drilling needs its own layer; the fiducial rings
  should not always be on, and when on, every fiducial (panel ones too).
- Layer list (Panel): **Panel drills** (drilled round cut-outs, edge
  half-holes, tooling holes; visibility + colour; hidden tooling holes are not
  draggable) and **Fiducial highlight** (off by default; board fiducials in
  every copy, template solid, plus the panel fiducials). Export unchanged: the
  holes join the board's NPTH/PTH Excellon file of the same plating.
- Harness `camview-panel/drilllayers.mjs`; `routlayers.mjs` row checks relaxed.

### Outline layer: just the outlines (2026-12-10): done

- Owner: the exported outline (Edge_Cuts) layer showed the V-score lines and
  the router slots' boundaries; it should hold only the outlines.
- Route A, V-cut: the outline layer now has every board's full outline and
  the panel edge (plus the chords of drilled edge half-holes). V-scores stay
  in `-Vcut.gbr`, router slots in `-Mill.gbr`. README and fab-drawing text
  updated. Milled panels unchanged (the outline is the routed contour).

### Copper balancing / thieving, its own tab (2026-12-13): done

- Owner: work on copper balancing / thieving next, with several patterns and
  customisation, in a tab of its own under the advanced panel settings.
- **Balance tab** (Panel settings, between Text and Output): one switch and up
  to four zones. A zone chooses where it goes (the rails, the gaps or the
  whole free panel), which sides (top, bottom,
  both, inner layers), the pattern (dots, squares, diamonds, crosses,
  hexagons), its size, pitch across and along, the shape's turn, a half-pitch
  stagger, the clearance, the margin, and whether the solder mask is opened
  over each feature. Values are stored with the panel settings
  (`balance: { on, zones }`, normalised in `panel-balance.js`; the zones are
  carried to a new design like the other general choices).
- **Placement** (`PanelBalance.generate`, called from `Panel.layout` unless a
  light layout is asked for): a panel-wide lattice of the zone's pitch, filtered
  by the zone's box, the panel edge (margin), every board at its cut line
  (the score's box on V-cut, the true outline and cut-outs on a milled panel,
  via `PanelGeom.copyDist`), every score line (profile copper-to-score
  clearance), router slot, milled tab and mouse bite, panel fiducials (their
  clear area), tooling holes and drilled cut-outs (rail texts are no obstacle:
  copper under silkscreen is normal). Zones never place copper inside a board.
  Earlier zones keep their distance through a coarse grid. Features are capped
  at 30 000 per zone, with a finding; no room at all is a warning, and the zone
  says why (no rails, too narrow/full, no gap on a V-cut panel, or feature vs
  pitch) with a one-click switch to the whole free panel.
- **Layer list**: **Copper balance** (green, counts per side), shown above the
  board; the side in view is solid, the other side faint, inner features
  faintest. `panelP.balance` carries the features (`{ x, y, side, shape, size,
  angle, pts?, zone, r, mask }`).
- **Export**: two new panel layers in the export window, **Copper balance**
  (▦, copper files) and **Balance openings** (▧, solder-mask files), each
  switchable per file like the fiducials. Gerber writes dots as flashes
  (ComponentPad) and the other patterns as filled G36 regions; ODB++ writes
  round pads and filled surfaces. The mask openings are the same shapes grown
  0.05 mm a side, for the zones that ask for them. README, fab drawing
  operation list and instructions name the count, pattern, pitch and area.
  `panel-flat` adds the outer-side features to the 3D view's copper.
- **Tests**: `test/panel-balance.test.js` (normalisation, the rails grid,
  clearances, the five patterns, rectangles, two zones apart, sides, the
  milled outline) and a Gerber export check (flashes per side, mask openings
  0.1 mm wider, per-file switch, G36 squares). 303 Node tests pass (12 skipped: WebGL/corpus).

### Copper balance by fill % + slicer patterns (2026-12-17): done

- **Fill target** (`fill` per zone, 0–90%): 0 keeps the old manual pitch; above 0
  the pitch is solved so the pattern covers that share of the zone's free area,
  then the placed result is re-checked and the pitch corrected once (up to two
  more tries) to land closer. `density(pattern,size,pitchX,pitchY)` gives the
  infinite-pattern area share: exact for the lattice shapes (area ÷ pitch²)
  and for lines (w/p), grid/rings (1−(1−w/p)²) and zig zag (length per cell);
  gyroid waves and honeycomb use close formulas (the achieved % is measured).
  The solver first splits the zone's free area (`free(x,y,0)`, where copper may
  sit) from the centre area (`free(x,y,R)`), and asks for `target / ratio`, so
  the edges' share is compensated. The achieved % = placed copper (one side) ÷
  the zone's free area, stored in `P.balance.zones[i]` as `fill`, `avail`,
  `target`, and the solved `pitchX/pitchY/size`; an unreachable target warns
  with the most the feature can reach. The Balance tab shows a Copper fill
  field and, when set, the solved pitch instead of the pitch inputs, plus the
  achieved % in the zone note.
- **Slicer patterns** (rib strokes, width = size): `line` (Lines, horizontal
  ribs spaced by pitchY), `grid` (both directions), `zig` (chevreons: half
  period pitchX/2, height pitchY), `wave` (gyroid-like sine ribs, amplitude
  0.32 pitchY, wavelength 2 pitchX), `honey` (flat-top hexagon walls, cell
  area ≈ pitch²), `ring` (nested rectangles inset from the zone box by pitchY),
  and `tri` (filled alternate-row triangles). The rib geometry lives in
  `www/panel-balance-ribs.js` (`ribPaths` lays the lattice over the box,
  `sampleRuns` resamples a polyline (step ≤ min(0.25, pitch/8), sample budget
  220k) and keeps the stretches where the fit test holds; runs shorter than
  `max(step, 0.2)` mm are dropped). Rib features are `{ pts, w, r, … }`; their
  area is stroke length × width (grid crossings subtracted once). The same
  clearance rules apply through the shared `free(x,y,R)` fit test.
- **Same-zone fix**: `nearPlace` now ignores the asking zone's own placed
  features, so a tight pitch no longer gets half its rows filtered out (a dot
  1 mm on a 1.2 mm pitch with 0.5 mm clearance placed 214 per side before,
  now 425). Other zones still keep clear.
- **Export & views**: Gerber writes ribs as drawn lines of the feature width
  (a custom aperture), ODB++ as `L` records at that diameter; mask openings are
  0.1 mm wider. `panel-export.js` notes the solved pitch and the target when
  set; `app-panel.js` and `app-export.js` draw ribs as strokes, `panel-flat.js`
  adds them to the 3D copper as stroked polylines.
- **Tests**: `test/panel-balance.test.js` adds normalisation, triangles, fill
  solve (25/50/75, reachability warning, clearance), the same-zone pitch, all
  six rib patterns (geometry, clearances, stroke area) and rib fill targets;
  `test/panel-export.test.js` adds flashes/regions/rib lines on Gerber and mask
  and ODB++ `r400` line records. 896 tests pass.
