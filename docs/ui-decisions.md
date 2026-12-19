# UI decisions (GUI polish passes)

Short record of layout/visual choices so later GUI passes keep them.

- **Ribbon tabs at ≤900 px wrap onto multiple rows** instead of scrolling horizontally with a hidden scrollbar. All tabs stay visible, including the contextual **3D View** and **Panel** tabs. Do not reintroduce horizontal tab scrolling for phones; if a new tab is added, let it wrap. Tabs are 36 px tall (40 px on coarse pointers) and the brand icon aligns with the first row.
- **The narrow command pop-up (`#ribbon.peek .rb-body`) sits at `top: var(--rbTabsH, 44px)`**, where `ribbonFit()` in `www/app-ribbon.js` writes the measured `.rb-tabs` height. Don't hard-code 44 px again — 3D/Panel modes use three tab rows at 390 px.
- **Status bar hints**: below 900 px `#help`/`#help3d` are hidden (touch uses the gesture hint); at medium widths the long hint shrinks with an ellipsis (`min-width:0` + `text-overflow:ellipsis`) rather than clipping mid-word.
- **Visible file inputs** (`input[type=file]`) use the dark `::file-selector-button` style matching `#tpDialog` buttons, with 34 px touch targets on coarse pointers.
- Desktop ribbon layout (≥901 px), the `rb-wrap` row-wrapping logic for wide contextual panels, and the 1180 px tab-label rules are unchanged.

## Pass 2 (item 194)

- **No prose paragraphs inside the RF simulation ribbon.** The 2D/3D engine explanation lives in the feature guide topic `simhow`; the ribbon has a compact **How it works** button that opens it. Every ribbon button carries `data-help` so it gets a hover tip, F1 page and a Tell me result (All nets… and 3D full-wave… were missing this). Do not re-add long notes to ribbon groups.
- **Phone Export dialog scrolls its body** (`#exportDialog .expBody { overflow-y: auto }` under 760 px) so the stacked layer-mapping rows stay reachable while the footer stays in place; keep the preview capped at 38vh.
- **`#dlgColors` is exposed as `role="dialog"` labelled by its title** (like `#dlgPanel`), so screen readers announce the Display colors window.

## Project files (item 195)

- **File ▸ Project group** holds the compact **Save project…** (download icon) and **Open project…** (open icon) buttons between Open and Export. Both carry `data-help` topics (`saveProject`, `openProject`) so hover tips, F1 and Tell me cover them.
- **Open project replaces the open tabs after a confirm** when designs are loaded, then runs the page-reload restore path (project's active tab first, the rest in the background under the restore overlay). Invalid files are refused before anything closes, with a plain-language alert naming the file plus the technical detail.
- **Per-tab extras live on the tab record** (`section`, `panelSettings`): `captureTab()` reads the 3D section when the scene belongs to the tab and the panel settings while panelized. On restore the panel settings go into the panel preferences under the design key and the section is re-applied only after `CAMView3DView.ready()` (a model change resets the section).

## RF calculator footprint diagrams (item 198)

- **Patch and IFA results include an inline SVG top view** next to the numbers, matching the dimensioned preview RayRF Studio shows beside its antenna calculators. Builders live in `www/rf-calc-diagram.js` (`RfCalcDiagram.patchTopView(result)`, `RfCalcDiagram.ifaTopView(result)`), are pure string functions, and return `''` for missing or non-positive dimensions.
- **Diagrams are proportionally scaled inside fixed view boxes** (270×190 patch, 270×160 IFA) with dimension arrows and labels: W/L plus edge feed for the patch; L, feed tap offset, H, Wt and cutout for the IFA. Keep labels short (2 decimals) and do not add bitmap images to the rail.
- **`stCalcShow(out, text, steps, figure)`** appends the figure inside `.st-fig-wrap`; `.out` is `white-space: pre-wrap`, so the wrapper resets it to `normal`. Each SVG has `role="img"`, a full-text `aria-label` and a `<title>`. Styling lives in `assets/sim-studio.css` under `.st-fig*` (copper `#e07a5f`, ground `#1b2534`, cyan tap marker).

## RF calculator picker (item 199)

- **One calculator group is visible at a time** in the RF calculator rail: a `Calculator` select (stacked label above the select at the 229 px rail width) picks between seven `.st-calc-group[data-calc-group]` blocks — Impedance & wavelength, Antennas, Quarter-wave match, Microstrip, Sweeps, Z₀ solver and Field view. Group metadata and the history-kind → group map live in `www/rf-calc-groups.js` (`RfCalcGroups`).
- **Variables and RF history stay outside the groups** and always visible. Hiding a group only toggles its `hidden` attribute, so inputs and last results are kept when switching back; history recall switches to the result's group first.
- **The last selected group persists** in `stSettings.calcGroup` (`camview.simStudio.v1`, default `impedance`) and is restored when the studio opens. Keep `stSettings.calcGroup` validation through `RfCalcGroups.isGroup()`.

## 3D section caps (item 218)

- **A clipped 3D section is closed at all four cut planes**, so the board reads as a solid cross-section instead of a hollow shell. `www/board3d-section-caps.js` intersects the board's outline regions with each section plane (even-odd across outer + holes, unioned across regions), builds vertical quads in the same unit-height space as the edge walls, and `board3d.js` draws them with the existing `edgeMaterial` (stackup bands, drills, grooves and panel off-area mask come for free). Caps are inset 0.1 µm inside the kept area so the global clipping plane never eats them; they live in `boardGroup`, so the exploded view and the unclipped view stay unchanged.

## 3D section: no-board warning (item 239)

- **A section rectangle that contains no board material shows a warning** under the X/Y/W/H fields (`#secWarn`, amber, `role="status"`): moving or typing the rectangle fully off the board would otherwise clip the 3D view to a blank canvas with no explanation. `sectionHasMaterial()` in `www/board3d-section-caps.js` clips the outline regions (outer minus holes) to the section rectangle and checks the remaining area, so a rectangle sitting wholly inside a cut-out also warns while one that encloses the whole board does not.

## RF Studio stored run history & comparison (item 229)

- **Every completed 2D analysis is stored automatically** as one compact record (target label, line type, stackup, sweep range/points, metrics, verdict, and a ≤64-point |S21|/|S11| dB curve) in localStorage `camview.simRuns.v1`, newest first, capped at 8. Identical runs (same inputs and metrics) replace the old entry instead of duplicating. Pure rules live in `www/sim-run-history.js`; HTML builders in `www/sim-run-panel.js`; the studio only wires run completion, selection and delete.
- **New Runs tab** lists stored runs with A (baseline) and B (candidate) radios and a per-run delete button. The comparison table shows Metric / A / B / Δ (B − A) / Δ% and marks lower insertion loss and higher return loss green when B improves. The overlay chart plots A and B |S21|/|S11| on a shared log-frequency grid over the overlapping band, with max and mean |Δ| dB in the band summary.
- **Defaults & persistence:** after each solve A is the previous distinct run and B the new one; selection resets to the latest two on reload if ids are missing. Stored JSON is validated on load (bad rows dropped, duplicate ids removed, sweep arrays clamped). The 3D full-wave adapter is planned to feed the same store with `kind:'3d'` instead of a parallel history UI.

## RF Studio run history: 3D full-wave (item 230)

- **3D solves join the same run list** (`kind:'3d'`, same `camview.simRuns.v1` store). `SimRunHistory.snapshot3d` records band |S11|/|S21| (dB, compact sweep), insertion/return loss at fmax, Re/Im Zin at fmax (solver spectrum, else derived from S11 and port Z0), mesh cell count, solver name and solve time; the Runs tab marks 3D rows "3D full-wave" and shows Re Zin in the Z column.
- **Compare is kind-aware:** same-kind pairs compare that kind's metrics; a 2D-vs-3D pair compares the shared IL/RL rows (and overlays their sweeps) and adds a "2D vs 3D cross-check" table with 2D Z0 vs 3D Re Zin (Δ = 3D − 2D).

## Stored RF runs can be re-solved live (item 232)

- **Each stored 2D/3D run keeps a compact replay recipe** (`entry.recipe`, version 1) next to its metrics: target descriptor (net name, RF-area box or item geometry signature), sweep options, stackup id/family, isolate flag/cut-out signature and — for 2D — the resolved line type and parameters; for 3D also the solver settings and port positions. The board geometry is *not* copied (too large and stale-prone): a re-run rebuilds it from the open design. Every field is schema-checked and bounded in `www/sim-run-history.js` (`sanitizeRecipe`) so tampered localStorage cannot feed arbitrary values to the solver.
- **The Runs tab shows a ↻ button per run** (disabled for runs saved before recipes existed). Clicking it applies the stored inputs to the studio controls, then re-solves live: 2D runs in the existing worker with an inline elapsed-time progress line and Cancel button in the Runs tab; 3D runs switch to the Full-wave tab with the stored target, stack, band, solver settings and ports applied, using the existing progress bar and Stop button. A successful re-run is added as a new stored run (so it can be compared A/B with the original); a cancelled or failed re-run leaves history unchanged.
- **If the target, stack, or cut-out stored with the run is no longer in the current design**, the re-run stops with a plain-language message instead of silently solving something else.


## Multi-board panel member mirroring (item 234)

- **Each member row in the Panel board list has a mirror toggle** (`⇄`, `data-mem-mir`, `aria-pressed`) that flips every copy of that board left ↔ right about its own vertical centre line *before* its 90° rotation. With the four rotations this gives all eight layouts (rotations and their reflections) without adding a second angle control. The setting persists as `members[].mir` in `camview.panel.v1`, the `.camview` project and saved sessions; `Panel.normalize` keeps it only as a boolean.
- **The copy transform carries the mirror** (`Panel.transformOf(bb, rot, cx, cy, mir)` returns a matrix with negative determinant), so the 2D preview, hit testing, member drag, V-cut/milling checks, 3D view and STEP export all see the same reflected geometry. Exports convert geometry through `PanelConvert.moveObj`, which flips arc direction and pad/polygon angles; assembly XY uses the matrix angle (`rot + 180 − footprint angle` for mirrored copies) and labels in drawings say “(mirror)”. A mirrored primary member is never collapsed back into the plain grid, since the grid has no mirror state.

## Mixed-panel ODB++ member step-and-repeat (item 235)

- **A mixed panel's ODB++ job keeps one child step per member design** (local board coordinates, cut to that member's board box) and the panel step's `stephdr` has one `STEP-REPEAT` record per member copy, naming that design's child step at the copy's panel transform. Rotation goes in `ANGLE` (clockwise) and mirrored members set `MIRROR=YES` (both single-design and mixed panels); the old flattened panel-coordinate child step is gone. `www/panel-export-mixed.js` builds the child jobs (`memberBoards`, `memberStepJobs`) and `www/panel-export-odb.js` splices them, shares symbols with per-design custom-symbol names, and repeats them; the Gerber route and the single-design ODB++ route are unchanged except for the mirror flag.

## 3D section: exact position and size fields (item 237)

- **The Section (STEP export) panel lists X/Y/W/H fields in design millimetres** (3 decimals) for the current rectangle. They are shown and enabled only while a section exists; the mouse-drawn rectangle and its eight resize handles fill them, and a typed change (Enter or leaving the field) moves the same rectangle used by the outline, handles, preview clipping, caps and STEP export.
- **A non-numeric value, an empty field, or W/H under 0.05 mm is rejected**: the input is marked `aria-invalid`, a `role="status"` line explains the rule, and the previous rectangle stays in force. `sectionFields()` / `sectionFromFields()` in `www/board3d-section.js` own the conversion and validation so the panel and tests share one rule.
- **A drawn section smaller than 0.05 mm × 0.05 mm** (a tap-like drag) leaves any existing rectangle alone and says so in the same `role="status"` line under the fields; the message is written after the panel refresh so it is not overwritten. `sectionDragOutcome()` in `www/board3d-section.js` owns that message.

## 3D section edits keep the preview setting (item 240)

- **The "Show only the section in 3D" checkbox is the user's setting; editing the section no longer switches the preview back on.** Before, drawing a new area, dragging any of the eight handles, typing X/Y/W/H or Clear all forced preview mode on, so a user who unticked the checkbox to place the rectangle against the full board was clipped again by the first edit. Drawing, dragging, typing and Clear now leave the preview flag untouched; only the checkbox itself (and a freshly opened design, which still defaults to preview on) changes it.

## 3D section fields step with the arrow keys (item 242)

- **ArrowUp/ArrowDown in the X/Y/W/H fields change that value by 0.1 mm, Shift+Arrow by 1 mm**, and apply immediately (same live rectangle, outline, handles, clipped preview and STEP clip as typing + Enter). The fields' title tooltip says so. W/H stop at the 0.05 mm minimum instead of showing an error; values round to the fields' 3-decimal display precision so repeated steps do not drift (0.2 + 0.1 = 0.3).
- **A field that currently holds non-numeric text steps from the section's real value** for that field and clears its `aria-invalid` mark, so arrowing recovers without retyping. `stepSectionValue()` in `www/board3d-section.js` owns the arithmetic and clamping.


## 3D section keyboard edits are announced once after settling (item 243)

- **Arrow steps and Enter-committed X/Y/W/H edits get a single polite screen-reader summary** (`#secLive`, `sr-only`, `role="status"`, `aria-live="polite"`, `aria-atomic="true"`): “Section X 10.1, Y 9.5, width 31, height 12.5 millimetres.” The sentence is built by `sectionStatusText()` in `www/board3d-section.js` from the same rectangle the visible note uses.
- **Announcements are debounced 600 ms and deduplicated** (`scheduleSectionAnnounce` / `SECTION_LIVE_DELAY` in `www/board3d.js`) and only scheduled from `applySectionFields()`, the path used by keyboard/typed edits. A held arrow key or quick burst therefore produces one update after the keys settle rather than one per step; pointer drags and drawing stay silent (the visible note already updates live). Invalid text keeps using the existing error status line.

## 3D section draws and Clear update the live status (item 244)

- **Finishing a drawn section with the pointer announces the new rectangle immediately** (`announceSectionText(sectionStatusText(drawn), true)` in `endSecDrag`) instead of waiting for a keyboard edit or staying silent. The summary is the same plain-language sentence as item 243; redrawing the identical rectangle is still announced because a deliberate draw forces the update.

## 3D section live status is cleared when the design changes (item 245)

- **A design/model switch that drops the section also silently clears `#secLive`** (`clearSectionAnnouncement()` in `www/board3d.js`, called beside the `sectionModel !== snap.model` reset in `build()`). It cancels any pending debounced announcement, resets the dedupe text (`sectionLiveText`), and empties the live region, so a screen reader can no longer read the previous board's position and size after the rectangle is gone. No new sentence is spoken for the reset itself.
- **Clear replaces the stale rectangle sentence with “Section cleared.”** (`SECTION_CLEARED_TEXT` in `www/board3d-section.js`) and cancels any pending debounce, so a screen-reader user is not left hearing coordinates for an area that no longer exists. The visible note and fields are unchanged.

## 3D section is dropped when the last design closes (item 246)

- **Closing the last design clears the stored section rectangle, its clipping planes/caps, the X/Y/W/H fields and the live status**, so the hidden 3D view never keeps (or later resurrects) a rectangle from the design that was just closed. `clearDesignScene()` in `www/board3d.js` resets the board, section, `sectionPreview` and `sectionModel`, stops any draw-in-progress, clears the renderer clipping planes and calls `clearSectionAnnouncement()` + `updateSectionUI()`.
- **The reset runs both from the no-snapshot `build()` branch and from `forgetDesign()`**, an exported view method called by `applyTabWorkspace()` and `notify3D()` when the workspace has no primary design. If a build was still finishing, `forgetDesign()` waits for it and only clears when no design has come back.

## RF Studio: stale 3D full-wave results (item 248)

- **A kept 3D full-wave result is checked against the inputs that produced it.** Every solve records a signature (`projectKey` in `www/app-sim-3d.js`: design identity, target geometry/net/region, fab and stackup layers, ports, band/points/port Z/de-embed, cut-out, and solver cell/air/decay/steps/excite/solver/accuracy/cuts/far-field). When the current signature differs, the result stays visible but an amber banner at the top of the 3D panel says the inputs changed, with a **Run 3D solve again** button. `Sim3DStale.isStale()` in `www/sim-3d-stale.js` owns the comparison.
- **The banner is a separate status region above the result**, not part of the result markup, so flagging staleness never rebuilds the 3D view, charts or field selections. It clears as soon as a new solve starts (the old result is cleared anyway) and stays hidden when the signature matches. Controls inside both simulation dialogs are watched with a bubbling `change`/`input` listener; programmatic cut-out, stackup-editor and port changes call `window.sim3dInputsChanged()` explicitly.

## 3D section survives a reload (item 249)

- **A tab's 3D section rectangle is kept in the tab's saved view** (`viewCfg.section` in `camview.tabsView.v1`) as well as the `.camview` project tab, so a page reload restores the same section after the 3D scene has built. The restore waits for `CAMView3DView.ready()` through `restore3dSection()`; a tab with no section still opens the 3D view unclipped.
- **The "Show only the section in 3D" setting travels with the section as `preview: false`** (omitted when preview is on, which is the default). `captureTab()` reads it from `sectionState().preview`, `ProjectFile.normalizeSection()` keeps only the boolean `false`, and `restore3dSection()` passes it to `setSection(sec, preview)`. Older saved views/projects without the field still open clipped as before; invalid/unknown preview values are dropped.

## Floating dialog keyboard focus (item 250)

- **The Display Colors and Panel settings dialogs take and keep keyboard focus while open.** Opening either dialog focuses the dialog container (`tabindex="-1"`), Tab / Shift+Tab cycle only through its visible enabled controls (the colours grid keeps its single roving tab stop), Escape closes the dialog even when focus is in an input or select inside it, and closing returns focus to the control the user came from. `DialogFocus` in `www/dialog-focus.js` binds both windows and watches their `hidden` attribute, so every existing open/close path (ribbon button, shortcut, close button, Escape, panel turning off) gets the same behavior; the global keyboard handler no longer decides Escape for these dialogs.

## RF Studio: coalesced 2D re-solves (item 251)

- **One 2D solve runs at a time; requests made during a solve or a stored-run re-run collapse into a single pending re-solve.** `www/sim-run-queue.js` (`SimRunQueue.create()`) tracks active/pending. `stRun2D()` in `www/app-sim-studio.js` queues the request when busy or while `stRerunBusy` is set, skips publishing a result that a newer request has superseded (so stale numbers neither flash nor enter run history), and starts the pending solve with the latest inputs when the active work ends. Closing the studio clears pending work; a finished 2D re-run drains a queued analysis.

## Board shortcuts stay out of dialogs and fields (item 253)

- **The board shortcuts (F, H, B, 0, M, L, C, Escape, +/-) ignore keys that belong to a field or an open dialog.** Previously the 2D handler only skipped `select` and text inputs, so pressing `L` while focus was on a button in the Export dialog toggled the board's labels behind it; the same leak hit the floating Colors/Panel windows and the 3D view's `0` reset. `BoardKeys.blocked(target, doc)` in `www/board-keys.js` is the single rule for both the 2D (`app-ui.js`) and 3D (`board3d.js`) window key handlers: any `select`, `textarea`, non-checkbox `input`, contenteditable field, open `<dialog>`, or visible `#dlgColors`/`#dlgPanel` blocks the shortcut. A closed dialog leaves the canvas shortcuts untouched.

## RF Studio canvas chart layout (item 254)

- **Chart titles, legends and axis labels never share pixels.** `axisFrame` owns the top rows (title y=20, subtitle y=35); `bode`, `sweep` and `waveform` reserve an extra 18 px and draw the series legend at `pad.t - 10` below the title. Y-axis titles go through `drawYAxisTitle()` (rotate -90° in the side margin) so long labels like "Impedance (Ω)" stay inside the canvas. Tick labels go through `fitXLabels()` (measure with `ctx.measureText`, keep a 10 px gap) or `gridLines()` so crowded log-frequency ticks are skipped, never overlapped. The bode legend appends `(unit)` only when the series name does not already contain that unit.

## RF Studio field map labels at narrow widths (item 256)

- **Field-map annotations stay inside the canvas and step aside instead of overlapping.** At the 1024 px studio minimum the map column is ~426 px wide: the 14 px title was clipped on the right, and the fixed dimension labels covered each other and the substrate label. `SimVizFields.drawSection` now fits the title with `sim-viz-field-layout.js` (`fitFont`: shrink down to 9 px, then ellipsis), registers each conductor/dielectric label box, and places every dimension label in the first candidate position inside the plot that clears those boxes (`pickLabel`). The map keeps its arrows, ticks and colour scale; the parameter card wraps only the Type row (with `overflow-wrap: anywhere`) and its grid children may shrink (`min-width: 0`).

## RF Studio narrow-width result layout (item 258)

- **Legacy chart title and series legend never share a row.** `simChartFrame()` in `www/app-sim.js` reserves the top row for the title (baseline 19) and a second row for the legend (`legendY: 34`), with the plot starting at `T = 44`. `simDrawSeries()` draws every legend entry (line swatch + label) on `fr.legendY`; this covers the 3D full-wave S-parameters, input-impedance and the 2D chart frames at any width. Before, the right-aligned legend row was drawn at `T - 8 = 22`, on top of the title, and the half-width "Input impedance at port 1" card did so at 1024 px.
- **Far-field polar plane captions sit below the 180° angle tick.** `sim3dDrawFarField()` sizes the polar radius from `min(panelW / 2 - 20, (H - 100) / 2)` and puts the plane caption at `H - 36` (top baseline) instead of `cy + radius + 8`; the bottom angle label and the caption no longer overlap at 230 px chart height.
- **Four result cards become 2×2 between 861 and 1060 px viewport.** The studio's two-column result area is 636–706 px there, so the flex row (`flex: 1 1 160px`) wrapped 3 + 1 and stretched the fourth card across the row; `#simStudio .sim-cards` switches to a two-column grid with `min-width: 0` on the cards in that range only. Below 861 px the studio is single-column (wide enough for one row) and at 1440 px all four fit again.
- **Studio tabs wrap below 1280 px instead of scrolling off-screen.** Ten tabs need ~907 px; the old strip was `overflow-x: auto` with a hidden scrollbar, so at 1024 px "Tables", "Runs" and "3D full-wave" were reachable only by invisible horizontal scrolling. At `max-width: 1280px` the strip is `flex-wrap: wrap; height: auto; overflow-x: visible`, giving two readable rows that include the active tab. Above 1280 px it stays one 42 px row.

## RF Studio Overview at 1024 px: target picker and preview (item 259)

- **Below 1160 px the studio header wraps the target picker onto its own row.** The single-row header already held the brand, status and six action buttons at 1024 px, leaving the `#stTarget` select only 76 px — the label was clipped to "Net 3". At `max-width: 1160px` the top bar gets `flex-wrap` and `.st-top .st-top-target { order: 4; flex: 1 1 100% }`, while `#simStudio[open]` becomes a flex column and `.st-body` takes the remaining height (`height: auto; flex: 1 1 auto`). The select now shows "Net 3 — 229.5 mm, 2 layers" at 480 px; desktop (>1160 px) stays one 52 px row.
- **The Overview cross-section preview uses its canvas and keeps its full caption.** `drawSection(..., { compact: true })` draws no colour bar, dimension or dielectric labels, so compact margins drop from 34/58/30/30 to 10/10/36/10 px: the field plot grows from 141×199 to 213×213 px on the 234×260 preview. The compact caption splits into two fitted lines after Z0 ("MICROSTRIP · Z0 69.5 Ω" / "εeff 3.00 · 5.95 ps/mm") instead of truncating with an ellipsis.
- **The cross-section panel hugs its content and stays in view.** `.st-hero > .st-panelbox` is `align-self: start; position: sticky; top: 0`, so it no longer stretches to the 1490 px height of the check list and remains visible while the Overview checks scroll.

## RF Studio setup fields and 2D charts at 1024 px (item 261)

- **Setup sidebar fields put their label above a full-width control.** The 290 px setup column and its 247 px inner box could not hold a label beside a 68 px number box: in "Sweep & model" labels like "Coupled gap (mm)" spilled past the box, and the "3D full-wave setup" grid expanded to 330 px because long select captions set its min-content width, clipping "Mesh check", the excitation select, the checkbox rows and the far-field frequency field. `#simStudio .st-grid2` now uses `repeat(2, minmax(0, 1fr))`; inside `.st-left`, each label stacks its title over a `width: 100%` input/select (`label.st-check` stays a horizontal checkbox row). No field extends past the setup panel at 1024 or 1440 px.
- **Charts with only a left-axis series no longer draw an empty right axis.** Every single-axis Bode chart (S-parameters, loss breakdown, group delay) reserved the 62 px dual-axis right margin and painted a meaningless 0–1 scale in it. `sim-viz-charts.js` now reserves the right margin, ticks and optional title only when a series is on the right axis or `y2label` is set; single-axis charts use a 44 px right margin, giving the plot 18 px more width.

## Panel settings dialog tabs use the ARIA tab pattern (item 263)

- **The Panel settings section strip (Profile … Checks) is a real tablist, not styled buttons.** Each button carries `role="tab"`, `aria-selected`, `aria-controls="dpBody"` and a roving `tabindex` (selected tab `0`, others `-1`); `#dpBody` is `role="tabpanel"` with `aria-labelledby` following the selected tab. `syncPanelTabs()` in `www/app-panel-ui.js` updates all four attributes on both render paths (including the mixed-boards notice).
- **Arrow keys switch sections.** ArrowLeft/ArrowRight wrap, Home/End jump to the ends (`PanelDialogTabs.step` in `www/panel-dialog-tabs.js`); the target tab receives focus, becomes selected and re-renders the body. This matches the RF Studio `.st-tab` and ribbon tab strips. `www/panel-dialog-tabs.js` loads just before `app-panel.js`.

## RF net list and per-net targets (RF UX overhaul, step 1)

- RF Studio's setup panel starts with **RF nets**: the nets that carry RF signals, each with type (SE / Diff), target Z and tolerance. Adding a `_P`/`_N`, `+`/`-`, `DP`/`DM` or `_T`/`_C` net finds its partner by name and makes it a differential pair (100 Ω default; SE 50 Ω, both ±10 %).
- The Studio opens with **no target** unless the caller or the board selection names one, or an RF net exists (then the first RF net). Nothing is auto-run without a target; the Target list shows RF nets first.
- For a single-ended RF net the Studio's Target Z / Tolerance fields follow the net's entry, and editing them updates the entry. A differential entry's target is a pair impedance and does not overwrite the single-line check.
- Kept per design in `localStorage` (`camview.rfNets.v1`, keyed by `RfNets.designKey`, 50 designs) and per tab in `.camview` (`tabs[].rfNets`, no version bump: older readers drop it). Model: `www/rf-nets.js`; Studio glue: `www/app-sim-rfnets.js`.

## RF Studio docked beside the board (RF UX step 3c, 2026-12-19)

- **Window ≥ 1000 px: docked.** `app-sim-dock.js` moves `#simStudio` into `#main` after `#canvasWrap` (splitter `#stDockSplit` in front) and opens it with `show()`, not `showModal()`: the board stays visible and clickable. Default width 60 % of the board area, never leaving the board under 240 px; a dragged width is kept in `camview.rfDock.v1`, double-click on the splitter resets it. Escape inside the Studio closes it. Narrower windows keep the full-window modal.
- **Breakpoints follow the Studio, not the viewport.** The open Studio is a container (`container: st`); its responsive rules are `@container st (…)`. The setup panel becomes a slide-up sheet below 720 px (was viewport 860 px) so a 720–900 px docked Studio still shows the RF net list. Stackup Studio stays a modal and keeps `@media`.
- **Board keys:** `BoardKeys.blocked` treats the docked Studio as covering nothing: keys typed inside it stay there, keys with focus on the board still reach the board.
- **"Check RF nets"** keeps a docked Studio open (results in the RF tab beside it); a modal one closes as before.
- **Each notice shown once:** analysis warnings live in the Overview check list with their own dismiss button; the rail card shows only the calculator's notice and hides when there is none.
- **Names:** "RF area" is the box drawn on the board; "cut-out" is the board piece kept around a target ("Make cut-out"). "Region" and "isolate" are no longer used in the UI.

## One stackup per board (RF UX step 4, 2026-12-19)

- **Stackup Studio is the only stackup editor.** The quick "Edit layers" dialog (`#simStackDialog`) is gone; RF Studio's Stackup box keeps the Fab/Build pickers and one "Stackup Studio…" button. Stackup Studio's "Use for this board" saves a custom build and picks it.
- **One build shared by every view.** RF Studio, the RF check, Stackup Studio and the 3D view read `simSelectedStack()` (`simSettings.fab` + the pick per fab and copper count). Any pick goes through `simStackPick()`, which fires `camview:stack`; the 3D view redraws on it. The hidden `#simFab`/`#simStack` selects are gone.
- **3D sidebar is read-only.** Its Manufacturer/Build pickers choose the shared build (custom builds listed too); thicknesses are shown as text, with "Edit in Stackup Studio…". The old per-cell thickness edit and "Undo my changes" are gone.
- **One stack width solver.** Stackup Studio's width solve and RF Studio's "Width for Z₀ using stack" both call `StackupDesigner.findWidth`; an unreachable target says so instead of returning the bracket end. The closed-form calculators (Z₀ solver, quarter-wave, sweeps) stay model-only what-ifs.
