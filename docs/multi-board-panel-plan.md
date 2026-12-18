# Multi-board panelization — design note (item 110, step 1)

Goal (Erhan, 2026-12-17): one panel holding several **different** designs, each with its own
copies, rotation and placement, using the existing rules (rails, V-cut/milling, mouse
bites, fiducials, tooling, balance), 2D + 3D preview and Gerber / ODB++ / STEP export.

## 1. How a design is loaded and held today

- `variants.primary` / `variants.comparison` (`www/app.js`) hold `{model, files, source,
  gerberSources}`. Only `primary` can be panelized; `comparison` is a coordinate overlay.
- Sources are persisted per tab in IndexedDB (`app-session.js` `saveSession`):
  Gerber `{kind:'gerber', entries:[{name,text}]}`, PADS `{kind:'pads', text, odb?}`,
  ODB++ `{kind:'odb', name, files: Map(path → text)}`. Restore rebuilds models with
  `buildGerberDesign` / `buildModel` / `buildOdbDesign`.
- Panel mode is tab state `panelOn` plus globals `panelSettings`, `panelP`, `panelInsts`
  (`app-render.js`). `relayoutPanel` (`app-panel.js`) calls
  `Panel.layout(panelBoardMM(), panelSettings, boardData)` for the primary model and maps
  `panelP.boards` to `panelInsts` (design units → panel). Settings live in localStorage per
  design fingerprint (`panelDesignKey`), shaped for one board.
- Layout is a regular grid (`www/panel.js` `layout`): one `bb`, one `board`, output
  `boards:[{row,col,rot,m,bb,cell}]`, rotation patterns per row/col/cell.
- Render: `instsOf(model)` returns `panelInsts` only for `variants.primary.model`;
  draw loops redraw that model per instance. `panelLocate`, `state.selInst` and the info
  text assume the primary model and grid positions.
- 3D: `PanelFlat.flatten(M, panelP)` (`panel-flat.js`) copies one model over `P.boards`.
- Export: `app-export.js` resolves one source (`R.entries` or `R.files`) into
  `PanelExport.exportGerber` / `exportOdb`; route C (`panel-convert*.js`) reads/writes one
  model. `panel-export-write.js` iterates `P.boards`.
- Checks: `panel.js` `check`, `vcutDrc`, `routDrc`, `mill`, `marksDrc`, balance findings
  iterate `P.boards` against the single `P.srcBB`/`board`. `panel-geom.js`
  `edgeOtherHalfSafe` finds neighbours by `row/col` from `P.settings`.

## 2. Single-board coupling

- **Designs/store** (`app.js` variants, `app-session.js`, `app-panel.js` `panelDesignKey`):
  two variant slots, source tied to a variant; panel settings keyed to one primary board.
- **Layout** (`panel.js` `layout`, `panel-geom.js`): one `bb`/`board`, grid cells, `uniform`.
- **Neighbours/checks** (`panel-geom.js` `edgeOtherHalfSafe`, `panel-route/vcut.js`,
  `panel-marks.js`): neighbours by `row/col`; scores run edge-to-edge over the panel;
  `P.srcBB` used as "the board" box.
- **Preview** (`app-render.js` `instsOf`, `app-gl.js`, `app-panel.js` overlay): one model
  drawn N times; selection/hit-test/info assume grid positions.
- **3D** (`app-3d.js`, `panel-flat.js` `flatten`): copies `M.items` once per `P.boards`.
- **Exports/reports** (`panel-export*.js`, `app-export.js`, `panel-pdf.js`): one Gerber set
  or ODB matrix; route C reads/writes one model; counts from `P.settings.cols/rows`.

## 3. Proposed model (step 2)

Keep the grid as the fast path for one design; add a **member list**:

```js
panelSettings.members = [{ id:'m0', design:'<design-id>', copies:4, rot:0, at:{x,y}|'auto' }, ...]
```

- `design` references a **panel design store** `{id, source, model}` beside the tab; sources
  are saved for session restore like `tab.primary.source`; models travel by reference.
  Absent `members` = today's single-member grid (normalize/carry keep old files readable).
- A design enters the store either **From file…** (ordinary Gerber/ODB++/PADS import) or
  **From open tab…** (Erhan, 2026-12-17): pick any other open design tab and copy its
  `primary`/active design's `source` + `model` reference into the store — no re-upload and
  no tab switch. The source tab is untouched and stays independent (later edits there do
  not change the panel member); the copied `source` is persisted with the tab so the member
  survives closing the source tab or a session restore. A tab that is still restoring is
  listed but not pickable until ready.
- **Comparison variants are never panelization candidates** (Erhan, 2026-12-17): comparing
  designs is a separate function from panelisation. A design imported to compare against the
  head design (`variants.comparison`) must not appear in "From open tab…" or be pickable as
  a member; only the tab's primary/active design is. To panelize a comparison design, the
  user opens it in its own tab and imports it from there.
- A member has its own copies/rotation and optional block placement (`at`, default auto-flow).
  Panel outline derives from all placed board boxes + rails.
- Output boards keep `{member,row,col,rot,m,bb}`; `boards` stays the iteration surface for
  writers/checks; `P.srcBB`/`P.board` uses move to the copy's member geometry.
- V-cut scores are straight full-panel lines; validate against every placed box, not
  row/col. Milling tabs need geometric neighbours (box proximity), not `col±1`/`row±1`.
- Export: Gerber route A merges each member's layers into the panel layer set through the
  copy writers; ODB++ route B writes one child step per distinct design and a panel step
  repeating each child; route C flattens member models into the board model. 3D/STEP uses
  `PanelFlat.flatten` per member (merged flat model).

## 4. Phased delivery (one item each)

1. **(this item)** Design note + coupling audit.
2. Data model + pure layout API: multi-member `Panel.layout`, one-member compatibility
   snapshots; tests for mixed sizes, auto placement, rails, normalize/carry.
3. Preview/editing: Panel tab "Boards" list (add/remove, copies, rotation, drag placement),
   render/hit-test per member; add a board **From file…** or **From open tab…** (list the
   open tabs with title and design kind, copy the chosen design into the panel store);
   keep grid UI for one member.
4. DRC + marks: member geometry, geometric neighbours, fiducial/tooling clearance over all
   members, V-cut/milling rules; tests.
5. Exports: Gerber + Excellon and ODB++ writers for mixed members; STEP/3D flatten;
   round-trip tests on two small boards.
6. Polish: PDF drawing/README, assembly XY, balance zones on mixed layouts. Done:
   README design ranges + assembly XY (120), mixed balance (per-member milled geometry)
   and per-design board ranges in the fabrication drawing PDF (122).

## 5. Verification plan

- Pure tests (`test/panel*.test.js`): mixed sizes, rotations 0/90/180/270, one-member
  output identical to current snapshots, DRC neighbours, exports re-read by existing readers.
- Browser walkthrough (Playwright + Chromium) with two demo boards: before/after 2D + 3D
  screenshots, exported ZIP reopened in CAMView.

## 6. Open questions for Erhan

- Placement UX: auto grid of board blocks vs hand placement first; need fixed panel-size "fill" of mixed boards?
- (Resolved, item 233) Mixed thickness/stackup (V-cut web, 3D, STEP): one stackup per
  panel. Members, 3D and exports fold onto the deepest member stack; a panel finding
  warns when member designs have different copper layer counts. V-cut thickness stays
  the panel's single setting.
- Mirroring per member allowed? Rotation only proposed.
- Can a member be an ODB++ job with its own step-and-repeat (one design block)? Which export
  format wins for mixed sources (Gerber vs ODB++)?
- Panel fiducials/tooling global once (current) or selectable per member?
- (Resolved) "From open tab…" offers only the tab's primary/active design; comparison
  variants are a separate feature and never panelization candidates.
