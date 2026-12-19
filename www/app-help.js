'use strict';
// Feature guide: what every ribbon command does and how to use it, with small
// animated SVG scenes (CSS keyframes in ribbon.css). The ribbon's tips, the
// "Tell me" box, the Feature guide window and the guided tour all read HELP.
// A control names its entry with data-help="key"; its own title is the
// up-to-date, situation-specific line shown under the entry's text.
const ICON_URL = 'assets/icons.svg?v=20261210a';
const icon = (n, cls = 'ic') => `<svg class="${cls}" aria-hidden="true"><use href="${ICON_URL}#i-${n}"/></svg>`;

const HELP = {
  // --- Getting started / files
  import: { t: 'Import design', i: 'open', cat: 'Files', tab: 'file', anim: 'import', k: 'Drop files',
    d: 'Opens board data in this browser: Gerber RS-274X/X2 layers with Excellon drills, a PADS ASCII layout, or an ODB++ job. Archives (.zip, .7z, .tar.gz…) are unpacked for you; RAR is refused (unpack it first). Nothing is uploaded.',
    how: ['Click Import design and select all the files of the design at once, or one archive of them.', 'Or drag the files, an archive or an extracted ODB++ folder onto the window.', 'With a design already open you are asked whether to open it in a new tab, compare it, or replace it.'], words: 'open load file gerber odb pads zip archive' },
  importFolder: { t: 'Import folder', i: 'folder', cat: 'Files', tab: 'file', anim: 'import',
    d: 'Reads every file in a folder and its subfolders: a directory of Gerber files, or an extracted ODB++ job. Files that are not CAM data are skipped.',
    how: ['Click Import folder.', 'Choose the folder that holds the design (for ODB++, the job folder with matrix/ and steps/).', 'Your browser asks you to confirm access to the folder.'], words: 'directory open' },
  newTab: { t: 'New design tab', i: 'newTab', cat: 'Files', tab: 'file', anim: 'tabs', k: 'Alt+T',
    d: 'Each design opens in its own tab, so you can keep several boards open and switch between them. A new tab starts empty, ready for a design.',
    how: ['Click New tab (or + next to the design tabs).', 'Import or drop a design into it.', 'Ctrl+Tab / Ctrl+Shift+Tab switch tabs; the middle mouse button closes one.'], words: 'tab document' },
  closeAll: { t: 'Close all', i: 'closeAll', cat: 'Files', tab: 'file', anim: 'tabs',
    d: 'Closes every open design. Opened designs are kept in this browser between visits so a reload brings them back; Close all forgets them.', how: ['Click Close all and confirm.'], words: 'forget clear session' },
  saveProject: { t: 'Save project', i: 'download', cat: 'Files', tab: 'file', anim: 'import',
    d: 'Saves every open design tab — its Gerber, Excellon, PADS or ODB++ files, schematic, extra panel boards, view, 3D section and panel settings — as one .camview project file you can back up, reopen or share. Written in this browser; nothing is uploaded.',
    how: ['Click Save project….', 'Choose where to save the .camview file.', 'Open it again with Open project… on any computer.'], words: 'export backup workspace json camview all tabs share' },
  openProject: { t: 'Open project', i: 'open', cat: 'Files', tab: 'file', anim: 'import',
    d: 'Opens a .camview project file: every design tab it holds replaces the open tabs, with their views and settings. The file is checked first; a damaged or unsafe file is refused with a plain explanation.',
    how: ['Click Open project… and choose a .camview file.', 'If designs are open, confirm replacing them.', 'The project’s active tab opens first; the rest load in the background.'], words: 'load restore workspace json camview backup' },
  copperSource: { t: 'Copper source', i: 'copper', cat: 'Files', tab: 'file', anim: 'layers',
    d: 'When a PADS layout is opened together with its ODB++ export, the copper can come from the ODB++ data (exactly as fabricated, with pours), from the ASCII layout, or both overlaid.', how: ['Open a PADS .asc layout together with its ODB++ export.', 'Pick the copper source in File › Copper source.'] },
  export: { t: 'Export', i: 'export', cat: 'Export', tab: 'file', anim: 'export',
    d: 'One window for every export: the board or the panel as Gerber + Excellon or as ODB++, or the board as a 3D model (STEP). You choose the layers, their file names and the format, with a preview of every file. Written in this browser; nothing is uploaded.',
    how: ['Click Export….', 'Choose what: Board, Panel, or 3D model (STEP), which opens the STEP options. Then the format and the naming convention.', 'Untick layers you do not want; rename files if needed.', 'Check the preview, then press Export to save the archive.'], words: 'save gerber odb zip write output' },
  step: { t: 'STEP model', i: 'download', cat: 'Export', tab: 'v3d', anim: 'step',
    d: 'Saves the board as solids for mechanical CAD (STEP AP214, millimetres): the outline with true arcs, holes, slots and V-scores, and the copper, soldermask and silkscreen at the stackup’s thicknesses.',
    how: ['Click Export… in File and choose 3D model (STEP), or Export STEP… in the 3D View tab.', 'The 3D view opens; pick which layers and copper features (pads, vias, traces, pours) or nets become solids.', 'Choose one .step file, or a .zip with one file per layer.', 'Press Export; the model is built in the background and saved.'], words: 'cad mechanical solidworks freecad 3d traces pads vias pours nets zip layer' },
  // --- navigation and view
  fit: { t: 'Fit board', i: 'fit', cat: 'Viewing', tab: 'home', anim: 'fit', k: 'H',
    d: 'Zooms and pans so the whole board fits the view, keeping any rotation (Reset view on the View tab also turns it upright). In the 3D view it returns to the angled overview.', how: ['Click Fit board or press H (or Home).', 'Mouse wheel zooms around the cursor; drag with any button to pan.'], words: 'zoom extents home reset view' },
  resetView: { t: 'Reset view', i: 'reset', cat: 'Viewing', tab: 'view', anim: 'fit', k: '0',
    d: 'Puts the view back to how a board starts: upright, fitted in the window, on the same side. In 3D it returns to the angled overview. Use it after rotating, panning or zooming away.',
    how: ['Click Reset view or press 0.', 'On a touch screen, a two-finger tap or a double-tap on empty space does the same in 2D.'], words: 'restore default home orientation upright reset rotation' },
  lockRotation: { t: 'Lock 2D rotation', i: 'lock', cat: 'Viewing', tab: 'view', anim: 'fit',
    d: 'Stops a two-finger twist from turning the 2D board. Pinch and pan keep working, and the angle you were at stays. Use Reset view to return to upright.',
    how: ['Tick Lock 2D rotation in View.', 'Two-finger twists now zoom and pan but do not turn the board.', 'Untick it to turn the board with two fingers again.'], words: 'prevent turn rotate twist freeze lock orientation' },
  lockRotation3d: { t: 'Lock 3D rotation', i: 'lock', cat: 'Viewing', tab: 'view', anim: 'v3d',
    d: 'Stops dragging or twisting from turning the 3D board. A one-finger drag pans instead, and pinch still zooms and pans; the view keeps its angle until Reset view or a view button turns it.',
    how: ['Tick Lock 3D rotation in View.', 'A one-finger drag now pans; two fingers pinch, pan and zoom without rolling.', 'Untick it to orbit and twist again.'], words: 'prevent turn orbit rotate twist freeze camera lock orientation 3d' },
  zoom: { t: 'Zoom in / out', i: 'zoomIn', cat: 'Viewing', tab: 'home', anim: 'zoom', k: '+ / −',
    d: 'Zooms on the middle of the view. The mouse wheel zooms around the cursor instead.', how: ['Click Zoom in or Zoom out, or press + and −.', 'Double-click an item to zoom to it.'], words: 'magnify scale' },
  side: { t: 'Top / bottom side', i: 'bottom', cat: 'Viewing', tab: 'home', anim: 'side', k: 'B',
    d: 'Chooses which side of the board faces you. The far side’s layers are drawn under the near side’s, and Dim far side can fade them.', how: ['Click Top side or Bottom side, or press B to turn the board over.'], words: 'flip turn over back' },
  mirror: { t: 'Mirrored bottom view', i: 'mirror', cat: 'Viewing', tab: 'home', anim: 'side',
    d: 'With the bottom side in front, show it as seen from below, the way the board looks when you turn it over. Untick it to keep the top-view orientation (same X direction as the CAD coordinates).', how: ['Choose Bottom side.', 'Tick or untick Mirrored.'] },
  drawMode: { t: 'Draw mode', i: 'filled', cat: 'Viewing', tab: 'view', anim: 'drawMode', k: 'F',
    d: 'Filled draws every shape solid. Outline draws only shape edges, so overlapping copper and clearances show. Centerline draws tracks as their centre line, to follow routing.', how: ['Pick Filled, Outline or Centerline in View › Draw mode.', 'F cycles through the three.'], words: 'outline wireframe centerline fill sketch' },
  labels: { t: 'Labels', i: 'tag', cat: 'Viewing', tab: 'view', anim: 'labels', k: 'L',
    d: 'Shows the part labels: reference designators and values on the board.', how: ['Toggle Labels, or press L.', 'Display colors chooses which label types show.'], words: 'refdes reference text designator' },
  dim: { t: 'Dim far side', i: 'dim', cat: 'Viewing', tab: 'view', anim: 'dim',
    d: 'Fades the layers and parts on the side facing away from you, so the near side stands out.', how: ['Toggle Dim far side.', 'Combine with Top / Bottom side.'] },
  panes: { t: 'Layers and properties panes', i: 'paneLeft', cat: 'Viewing', tab: 'view', anim: 'panes',
    d: 'Fold either side pane to a slim rail with its name, for more room for the board, and open it again. Hide them completely from the ribbon. Drag a pane’s edge to resize it; double-click the edge to reset it.', how: ['Click the chevron in a pane’s top corner to fold it away, or the rail to open it.', 'Click Layers pane or Properties pane in View › Window to hide a pane completely.'], words: 'sidebar panel hide collapse fold rail' },
  fullscreen: { t: 'Full screen', i: 'fullscreen', cat: 'Viewing', tab: 'view', anim: 'panes',
    d: 'Uses the whole screen for CAMView. Esc (or the button again) leaves full screen.', how: ['Click Full screen.'], words: 'maximize kiosk' },
  touch: { t: 'Touch gestures', i: 'move', cat: 'Viewing', tab: 'view', anim: 'zoom',
    d: 'On a touchscreen, the board follows your fingers: one finger pans, two fingers pinch to zoom, drag to pan and twist to turn the board, and a flick keeps it gliding. A two-finger tap fits the whole board upright; double-tap empty space for the same. Double-tap an item to zoom to it, tap to select, and long-press for the right-click actions on panel marks, slots and V-scores. In 3D, two fingers also twist the view, and a two-finger tap returns to the angled overview.',
    how: ['Drag with one finger to pan; flick and let go to glide.', 'Pinch with two fingers to zoom, drag them together to pan, or turn them to rotate the board.', 'Two-finger tap (or double-tap empty space) to fit it upright again.', 'Tap an item to select it; double-tap it to zoom to it.', 'Long-press a panel mark, router slot or V-score for its menu.', 'In 3D: drag to turn, pinch to zoom, twist to roll, two-finger tap for the overview.'],
    words: 'touchscreen tablet phone pinch gesture swipe zoom rotate pan long-press two-finger' },
  collapse: { t: 'Collapse the ribbon', i: 'chevronUp', cat: 'Viewing', anim: 'ribbon', k: 'Ctrl+F1',
    d: 'Hides the ribbon’s commands and keeps only the tab names, for more room. Click a tab to open its commands for one action; double-click a tab or press Ctrl+F1 to pin the ribbon open again.', how: ['Click the arrow at the right end of the tab row, or double-click a tab.'], words: 'minimize hide ribbon' },
  // --- inspecting
  select: { t: 'Select and highlight', i: 'select', cat: 'Inspecting', anim: 'select',
    d: 'Click an item to see its properties on the right; its net is highlighted across all layers. Double-click zooms to it. The Parts, Nets and Schematic check lists on the right select too.', how: ['Click a pad, track or part.', 'Ctrl+click adds more nets to the highlight.', 'Esc or Clear selection removes the highlight.'], words: 'net highlight properties click' },
  clear: { t: 'Clear selection', i: 'clear', cat: 'Inspecting', tab: 'home', anim: 'select', k: 'Esc',
    d: 'Removes the selection and net highlight; while measuring it also removes the measurements.', how: ['Click Clear selection or press Esc.'] },
  search: { t: 'Find part or net', i: 'search', cat: 'Inspecting', tab: 'home', anim: 'search', k: 'Enter',
    d: 'Finds a part by reference designator or a net by name, zooms to it and highlights it. Suggestions appear while you type.', how: ['Type in the Find box on the Home tab, e.g. U7 or GND.', 'Press Enter.'], words: 'find locate goto' },
  // --- layers
  layersAll: { t: 'Show all layers', i: 'all', cat: 'Layers', tab: 'layers', anim: 'layers', d: 'Turns every layer on.', how: ['Click Show all in Layers › Visibility.'] },
  layersNone: { t: 'Hide all / restore', i: 'none', cat: 'Layers', tab: 'layers', anim: 'layers',
    d: 'Hides every layer and remembers which were on; the button then reads Restore and brings exactly those back.', how: ['Click None; click Restore to undo.'] },
  presets: { t: 'Layer presets', i: 'copper', cat: 'Layers', tab: 'layers', anim: 'layers',
    d: 'One-click layer sets: Top or Bottom side as shown by default (and turn the view to that side), all Copper, or Drill (outline and holes for a mechanical check). The small arrows open more: copper only, silkscreen, assembly, inner layers or one copper layer on its own.', how: ['Click a preset in Layers › Presets.', 'Click the arrow next to it for its variants.', 'The layer list on the left fine-tunes the result.'], words: 'layer set visibility copper drill silkscreen' },
  colors: { t: 'Display colors', i: 'color', cat: 'Layers', tab: 'layers', anim: 'colors', k: 'C',
    d: 'A colour grid of layers against object types (pads, tracks, copper, text…). Paint cells with a colour, hide object types per layer, and save the setup in this browser.', how: ['Click Display colors (or press C).', 'Pick a colour, then click cells, a row name or a column header.', 'Right-click hides a cell. Save keeps the setup for next time.'], words: 'palette colour color scheme' },
  // --- compare
  compare: { t: 'Compare designs', i: 'compare', cat: 'Comparing', tab: 'compare', anim: 'compare',
    d: 'Overlays a second design on the open one, at the original file coordinates, in a cyan / magenta palette, so changes between revisions stand out. Units are converted automatically.', how: ['Click Add comparison and choose the other revision (Gerber, PADS ASCII or ODB++).', 'Set the overlay Opacity.', 'Use Inspect / edit to choose which design the presets, colours and search act on.'], words: 'diff revision overlay difference' },
  opacity: { t: 'Overlay opacity', i: 'opacity', cat: 'Comparing', tab: 'compare', anim: 'compare', d: 'How strongly the comparison design shows over the primary one.', how: ['Drag the Opacity slider.'] },
  inspect: { t: 'Inspect / edit', i: 'variant', cat: 'Comparing', tab: 'compare', anim: 'compare', d: 'Chooses which of the two designs the layer presets, Display colors, search, selection and schematic checks apply to.', how: ['Pick Primary or Comparison.'] },
  removeCompare: { t: 'Remove comparison', i: 'delete', cat: 'Comparing', tab: 'compare', anim: 'compare', d: 'Closes the comparison design and leaves the primary one as it was.', how: ['Click Remove.'] },
  testpoints: { t: 'Testpoint comparison', i: 'testpoint', cat: 'Comparing', tab: 'compare', anim: 'testpoints',
    d: 'Matches the testpoints of two layouts by probe position (same side and XY within a tolerance), whatever their names, because fixture probes follow positions. Lists moved, added and removed testpoints, with a map.', how: ['Click Testpoints….', 'Pick the reference and the compared design (loaded or from a file).', 'Set the tolerance and press Compare.'], words: 'fixture ict probe bed of nails' },
  simulate: { t: 'RF simulation', i: 'play', cat: 'Simulating', tab: 'simulate', anim: 'ribbon',
    d: 'Opens the RF analysis workspace for one trace or net: impedance, effective permittivity, delay, S-parameters (with a Smith chart), conductor and dielectric loss, group delay and TDR. It uses the actual copper path and widths from the design with the chosen fab stackup and a 2D cross-section field solve, all locally in the browser. Options add a coupled pair (gap, Zdiff / Zcommon, coupling k and a NEXT / FEXT chart) and de-embedding of lead length; the report also shows model validity, vias with stub resonances and discontinuities when available. The stackup editor sets thickness, substrate material, Dk and Df per layer (including mixed dielectrics in one gap); P1/P2 ports and their reference planes can be edited by hand; the topology box shows the detected signal layers, reference planes and chains. The 3D full-wave tab solves the same target and stackup with the bundled NobuRF FDTD engine, right inside the dialog: progress, S-parameters, Z_in, checks and a .s2p export.',
    how: ['Select a trace or net on the board (or right-click a trace and choose Analyse in RF Studio).', 'Click RF Studio in the RF ribbon tab; it opens beside the board on that net.', 'Under Setup, choose the fab stackup build, or press Stackup Studio… to set thickness, material, Dk and Df per layer. The board has one stackup: RF Studio, the RF check and the 3D view all use it.', 'Check the auto-detected P1/P2 ports under Ports; edit them by hand or press Auto from path to reset them.', 'Set the frequency range, copper roughness, coupled pair and de-embed under Sweep & model.', 'Press Run analysis and switch tabs for overview, S-parameters, reflection, loss and tables. Download .s2p, HTML, PNG or a printable PDF.', 'Open the 3D full-wave tab, set the mesh cell and air margins (watch the mesh estimate), press Run 3D solve, and read |S11|/|S21| and Z_in without leaving CAMView.', 'Click Check RF nets in the ribbon to check every RF net against its own target; results open in the RF tab beside the board.'],
    words: 'impedance microstrip stripline s-parameter loss tdr signal integrity simulation transmission line coupling crosstalk via batch full-wave 3d fdtd noburf stackup material dk df dielectric port' },
  simstudio: { t: 'RF Simulation Studio', i: 'play', cat: 'Simulating', tab: 'simulate', anim: 'ribbon',
    d: 'An RF workbench docked beside the board: pick a trace or net, choose or auto-detect the transmission-line type, configure the stackup material by material, isolate a cut-out around the trace on a large board, and see the cross-section fields, S-parameters, Smith chart, TDR, guided waves and radiation in one place.',
    how: ['Select a trace or net and click RF Studio in the RF ribbon tab.', 'Target & cut-out: set a margin and press Make cut-out to crop the board around the target (every layer kept inside the margin) and analyse only that piece. An RF area is a box you draw on the board instead of picking a trace.', 'Stackup: choose a fab build, or press Stackup Studio… to pick a material from the library (FR-4, Megtron, Rogers, RT/duroid…), edit layers and solve the width for a target impedance.', 'Transmission line: the detector identifies microstrip, coated microstrip, stripline, CPWG and coupled pairs from the stack and neighbours; switch off Auto-detect to force a type and tune width, height, Dk and gap.', 'Overview, Fields, S-parameters, Reflection, Loss & delay, Waveguide, Radiation and 3D full-wave tabs show the results; warnings are listed once, on the Overview tab, each with its own dismiss button; on a wide window the Studio docks beside the board so you can keep clicking on the board while it is open.'],
    words: 'studio workbench rf simulation smith chart field cross section waveguide radiation far field stackup material cutout isolate dielectric rogers megatron' },
  simarea: { t: 'RF area simulation', i: 'frame', cat: 'Simulating', tab: 'simulate', anim: 'ribbon',
    d: 'Simulates a region of the board as an RF structure rather than a single routed net: every copper shape inside the box (including floating resonator strips and pads with no net) is modelled as metal, with a ground plane taken from the chosen stackup. Use it for coupled-line filters, planar antennas and other structures that a path-based trace report cannot describe. Draw the area on the board, place P1/P2 on copper edges, then solve it with the 3D full-wave engine in the same dialog.',
    how: ['Click RF area… in the ribbon (or Draw RF area… in RF Studio › Setup).', 'Drag a box around the filter or antenna on the board.', 'Choose the RF laminate stackup (for example RF laminates › RO4350B) or edit the stackup; single-layer Gerbers get the bottom ground from the build.', 'In RF Studio › Ports, click Pick… for P1 and P2 and click the feed-line copper edges, or use the suggested ports.', 'Set the frequency sweep and mesh cell, open the 3D full-wave tab and press Run 3D solve.'],
    words: 'region area filter antenna coupled resonator microstrip polygon pour no netlist 3d fdtd' },
  simbatch: { t: 'Check RF nets', i: 'table', cat: 'Simulating', tab: 'simulate', anim: 'ribbon',
    d: 'Checks every net on the RF net list against its own impedance target, using the RF Studio stackup and options. Single-ended nets are judged on Z₀ of every layer and width section; differential pairs on coupled Zdiff plus intra-pair skew (against the pair\'s own skew limit), edge-gap spread, overlap and coupled coverage. Results open in the RF tab beside the board, failures first; click a net to zoom to its worst section.',
    how: ['Add the RF nets in RF Studio › RF nets, with each one\'s target, tolerance and, for pairs, max skew.', 'Click Check RF nets in the ribbon (or in RF Studio).', 'Read the RF tab: click a net to zoom to where it misses its target, or … to analyse it in RF Studio.'],
    words: 'batch all nets bulk table compare every net check rf nets differential diff pair skew gap coupling usb lvds verification sign-off' },
  noburf: { t: '3D full-wave simulation', i: 'cube', cat: 'Simulating', tab: 'simulate', anim: 'ribbon',
    d: 'Runs the bundled NobuRF FDTD engine on the selected trace or net and the current fab stackup, right inside RF Studio: vias, stubs, coupling and plane effects, solved on WebGPU or CPU. Reports progress, |S11|, |S21|, Z_in and checks, with a .s2p export.',
    how: ['Select a trace or net and click 3D full-wave… in the ribbon (or open the 3D full-wave tab in RF Studio).', 'Set the mesh cell and air margins and watch the mesh estimate.', 'Press Run 3D solve and read |S11|, |S21| and Z_in; export the result as Touchstone.'],
    words: 'full wave 3d fdtd noburf electromagnetic solver s11 s21 via stub coupling' },
  simhow: { t: 'How RF simulation works', i: 'info', cat: 'Simulating', tab: 'simulate', anim: 'ribbon',
    d: '2D mode solves the quasi-TEM cross-section for each trace width (microstrip, stripline, CPWG, coupled pairs) with dielectric dispersion, roughness and via models. 3D mode runs the bundled NobuRF FDTD engine in the same dialog, fed from the same Gerber path and stackup. Nothing is uploaded: everything is computed in this browser.',
    how: ['2D runs in milliseconds for a trace or net: impedance, S-parameters, loss, group delay and TDR.', '3D full-wave solves small regions with the bundled NobuRF FDTD engine on WebGPU or CPU.', 'Both use the copper path and stackup read from the design; no board data leaves the browser.'],
    words: 'how does rf simulation work engine 2d 3d quasi-tem fdtd local browser' },
  rfnets: { t: 'RF nets', i: 'checks', cat: 'Simulating', tab: 'simulate', anim: 'ribbon',
    d: 'The RF net list names the nets that carry RF signals, each with its own target: single-ended or differential pair, target impedance and tolerance (and max skew for a pair). Check RF nets, RF Studio and the report all work from this list. It is saved with the session and in .camview projects.',
    how: ['Select a trace on the board and click Add selected net (or right-click it and choose Add to RF nets); a _P/_N partner is paired automatically.', 'Click RF net list to open it in RF Studio and set each net\'s target and tolerance.', 'Click Check RF nets to check them all.'],
    words: 'rf nets list target impedance tolerance differential pair single ended mark net' },
  rfstackup: { t: 'Stackup Studio', i: 'stack', cat: 'Simulating', tab: 'simulate', anim: 'ribbon',
    d: 'Stackup Studio is the one editor for the board stackup: layer order, thickness, material, Dk and Df, and the trace width for a target impedance. RF Studio, the RF check and the 3D view all use the same stackup, so a change here shows everywhere.',
    how: ['Click Stackup Studio in the RF ribbon tab.', 'Pick a fab build or a material from the library, edit layers, and solve the width for a target impedance.', 'Apply it; the ribbon note shows the build in use.'],
    words: 'stackup layer thickness material dk df dielectric prepreg core build fab width solver' },
  rfcalc: { t: 'RF calculators', i: 'number', cat: 'Simulating', tab: 'simulate', anim: 'ribbon',
    d: 'Quick RF calculators in their own small window, which stays open beside the board and RF Studio: VSWR and return loss, trace width for Z₀ on the board stackup, guided wavelength, patch and inverted-F antennas, quarter-wave match, microstrip and covered microstrip, sweeps, a Z₀ solver and a cross-section field view. Named variables and formulas work in every field; recent results are kept for one-click recall.',
    how: ['Click Calculators in the RF ribbon tab (or RF calculators… in RF Studio).', 'Choose a calculator, fill the fields (numbers or formulas) and press its button.', 'Drag the window by its title; it reopens where you left it.'],
    words: 'calculator vswr return loss width wavelength patch antenna ifa quarter wave match microstrip sweep solver field' },
  rfreport: { t: 'RF report', i: 'download', cat: 'Simulating', tab: 'simulate', anim: 'ribbon',
    d: 'Sign-off report opens one page for the RF sign-off: ready or not ready (and why), every RF net against its own target with its worst section, the stackup and the check settings, and lines to sign. It runs Check RF nets first when the results are missing or out of date. Analysis PDF prints the RF Studio report of the current analysis; Check CSV downloads the check results table.',
    how: ['Mark the RF nets and their targets, and set the stackup in Stackup Studio.', 'Click Sign-off report (RF tab of the ribbon, or in the RF results beside the board).', 'Click Print or save as PDF in the report window.'],
    words: 'report pdf print csv export sign-off results' },
  // --- measure
  measure: { t: 'Measure', i: 'measure', cat: 'Measuring', tab: 'measure', anim: 'measure', k: 'M',
    d: 'Measures distances, angles and clearances on the board. The Measure tab holds the mode, snapping, units and options; it comes to the front while you measure.', how: ['Click Measure or press M.', 'Click the first point or item, then the second.', 'Tick Keep to collect several measurements; Esc cancels one in progress, again stops measuring.'], words: 'distance ruler dimension clearance' },
  measPP: { t: 'Point → point', i: 'pp', cat: 'Measuring', tab: 'measure', anim: 'measure', k: '1', d: 'The distance between two points, with dx, dy and the angle. The cursor snaps to centres, corners, midpoints and edges.', how: ['Choose Point → point (or press 1 while measuring).', 'Click two points. Hold Shift to lock to horizontal / vertical.'] },
  measCC: { t: 'Center → center', i: 'cc', cat: 'Measuring', tab: 'measure', anim: 'measCC', k: '2', d: 'The distance between the centres of two items: pads, vias, holes or parts.', how: ['Choose Center → center (or press 2).', 'Click two items.'] },
  measEE: { t: 'Edge → edge (clearance)', i: 'ee', cat: 'Measuring', tab: 'measure', anim: 'measEE', k: '3', d: 'The smallest gap between two items’ edges: the copper clearance. Overlapping items read 0.', how: ['Choose Edge → edge (or press 3).', 'Click two items. Alt+click picks from the other design when comparing.'], words: 'clearance spacing gap drc' },
  measCE: { t: 'Center → edge', i: 'ce', cat: 'Measuring', tab: 'measure', anim: 'measEE', k: '4', d: 'From one item’s centre to the nearest edge of another.', how: ['Choose Center → edge (or press 4).', 'Click the item whose centre counts, then the other.'] },
  snap: { t: 'Snap to', i: 'snap', cat: 'Measuring', tab: 'measure', anim: 'measure', d: 'What the cursor snaps to in Point → point mode: centres, vertices (corners), midpoints and edges, of every shown design.', how: ['Toggle the snap targets in Measure › Snap to.'] },
  ortho: { t: 'H/V lock', i: 'lock', cat: 'Measuring', tab: 'measure', anim: 'measure', k: 'Shift', d: 'Constrains a point-to-point measurement to horizontal or vertical.', how: ['Tick H/V lock, or hold Shift while measuring.'] },
  keep: { t: 'Keep measurements', i: 'pin', cat: 'Measuring', tab: 'measure', anim: 'measure', d: 'Keeps finished measurements on screen while you take new ones.', how: ['Tick Keep.', 'Clear all removes them.'] },
  units: { t: 'Units', i: 'unit', cat: 'Measuring', tab: 'measure', anim: 'measure', d: 'The unit measurement results are shown in: the layout’s own unit, mm, mil or inch.', how: ['Pick the unit in Measure › Options.'], words: 'mm mil inch metric imperial' },
  measClear: { t: 'Clear measurements', i: 'delete', cat: 'Measuring', tab: 'measure', anim: 'measure', d: 'Removes all measurements from the view.', how: ['Click Clear all.'] },
  // --- 3D
  v3d: { t: '3D view', i: 'cube', cat: '3D', tab: 'home', anim: 'v3d',
    d: 'Shows the board in 3D: soldermask, surface finish, silkscreen, drill holes and the stackup’s thickness, lit like a photo. While it is on, the 3D View tab holds its settings.', how: ['Click 3D view on the Home tab.', 'Drag to turn, right-drag or Shift-drag to pan, wheel to zoom.', 'Click to select as in 2D; Esc or Close 3D goes back.'], words: 'render realistic three dimensional' },
  look3d: { t: 'Look at', i: 'angled', cat: '3D', tab: 'v3d', anim: 'v3d', k: 'T / B / A', d: 'Jump to a straight view of the top or the bottom side, or the angled overview.', how: ['Click Top, Bottom or Angled, or press T, B or A in the 3D view.', 'The axis gizmo in the corner does the same with the mouse: click an axis end to look along it, drag to turn.', 'Home (H) returns to the angled overview, and the turn button beside it rotates the view by 90°.', 'From the keyboard, with the view focused: the arrows swing it around the board in 15° steps, Shift+arrows turns it about the line of sight, and X / Y look straight from the board’s +X / +Y end (Shift for the opposite end).'] },
  projection: { t: 'Projection', i: 'persp', cat: '3D', tab: 'v3d', anim: 'v3d', k: 'P', d: 'Perspective makes near things look bigger, like a camera. Orthographic has no foreshortening, so sizes compare directly.', how: ['Click Perspective or Orthographic, or press P.'] },
  explode: { t: 'Exploded view', i: 'explode', cat: '3D', tab: 'v3d', anim: 'explode', d: 'Pulls the board apart along its thickness to show how it is built: silkscreen, soldermask, copper layers, prepreg and cores. In the exploded view, clicking copper on any layer highlights its net.', how: ['Drag the Explode slider (up to 400%), or press E on the view to open and close the stack.'], words: 'stackup layers apart' },
  spin: { t: 'Spin', i: 'rotate', cat: '3D', tab: 'v3d', anim: 'v3d', k: 'R', d: 'Turns the board slowly, for a presentation.', how: ['Tick Spin or press R.'] },
  spacemouse: { t: 'SpaceMouse', i: 'cube', cat: '3D', tab: 'v3d', anim: 'v3d', d: 'Pans, zooms and turns the 3D board with a 3Dconnexion SpaceMouse: slide the cap to pan, push or pull it to zoom, tilt and twist it to turn.', how: ['Plug in the SpaceMouse and click SpaceMouse under 3D View › Motion.', 'Pick the device in the browser’s HID dialog (desktop Chrome or Edge).', 'If nothing moves, quit the 3Dconnexion driver or helper that is holding the device; on Linux add a udev rule for its hidraw node.'], words: '3dconnexion 6dof navigation controller' },
  look: { t: 'Board look', i: 'paint', cat: '3D', tab: 'v3d', anim: 'colors', d: 'The soldermask colour, surface finish (HASL, ENIG, OSP…) and silkscreen colour of the 3D board.', how: ['Pick them in 3D View › Appearance.'], words: 'mask color finish enig hasl silkscreen' },
  quality: { t: 'Detail', i: 'image', cat: '3D', tab: 'v3d', anim: 'zoom', d: 'Texture resolution for copper, mask and silkscreen. High looks sharper close up and uses more graphics memory.', how: ['Pick the detail level.'] },
  shadow: { t: 'Shadow', i: 'shadow', cat: '3D', tab: 'v3d', anim: 'v3d', d: 'A soft shadow under the board.', how: ['Tick Shadow.'] },
  realistic: { t: 'Realistic layers', i: 'realistic', cat: '3D', tab: 'v3d', anim: 'layers', d: 'Turns on exactly the layers a finished board shows (outer copper, soldermask, silkscreen, drills) and hides documentation, assembly and paste.', how: ['Click Realistic layers.'] },
  lighting: { t: 'Lighting', i: 'light', cat: '3D', tab: 'v3d', anim: 'lighting', d: 'Light type (directional, spot, uniform), its direction and height, brightness, colour, fill light, reflections, mask gloss and exposure, with presets.', how: ['Click Lighting: the settings open in the properties pane.', 'Start from a preset, then adjust.'], words: 'light sun brightness exposure reflection' },
  stackup: { t: 'Stackup', i: 'stack', cat: '3D', tab: 'v3d', anim: 'explode', d: 'The board’s build: a manufacturer’s standard stackup, with the thickness of every copper, prepreg and core layer. Values can be edited; the 3D view and the STEP model follow.', how: ['Click Stackup: the settings open in the properties pane.', 'Pick the manufacturer and build; edit a thickness to change it.'], words: 'thickness prepreg core build' },
  screenshot: { t: 'Screenshot', i: 'camera', cat: '3D', tab: 'v3d', anim: 'screenshot', d: 'Saves the current 3D view as a PNG image.', how: ['Frame the board, then click Screenshot.'], words: 'png image picture capture' },
  // --- panel
  panelize: { t: 'Panelize', i: 'panel', cat: 'Panelizing', tab: 'home', anim: 'panelize',
    d: 'Lays out copies of the board in a manufacturing panel with rails, fiducials and tooling holes, separated by V-cuts or by milling with tabs, checked against a fab’s rules. While it is on, the Panel tab holds its settings; size and checks are on the right.', how: ['Click Panelize on the Home tab.', 'Pick a fab profile and the separation.', 'Set columns and rows, or Fill panel.', 'Review the checks on the right, then Export panel.'], words: 'panel array step repeat jlcpcb pcbway eurocircuits' },
  profile: { t: 'Fab profile', i: 'factory', cat: 'Panelizing', tab: 'panel', anim: 'panelize', d: 'The fab whose rules the panel follows (JLCPCB, PCBWay, Eurocircuits or generic): it sets the default rail width and gaps, and the limits the checks use.', how: ['Pick the profile in Panel › Fab.', 'Advanced… lists the profile’s rules with their sources.'] },
  vcut: { t: 'V-cut', i: 'cut', cat: 'Panelizing', tab: 'panel', anim: 'vcut', d: 'Straight V-grooves scored from both sides; the boards butt against each other and are snapped apart. For rectangular boards.', how: ['Click V-cut.', 'Click a score on the board to remove or restore it; drag it to move it.'], words: 'score groove' },
  milling: { t: 'Milling + tabs', i: 'drill', cat: 'Panelizing', tab: 'panel', anim: 'milling', d: 'The boards are routed free with a gap around them and held by tabs with mouse bites. Works for any board shape.', how: ['Click Milling + tabs.', 'Click a tab to remove or restore it; drag it along its edge.'], words: 'route tab mouse bite breakaway' },
  grid: { t: 'Columns and rows', i: 'table', cat: 'Panelizing', tab: 'panel', anim: 'panelize', d: 'How many copies of the board the panel holds across and down.', how: ['Type or step the Columns and Rows numbers.'] },
  rotation: { t: 'Rotation', i: 'rotateCcw', cat: 'Panelizing', tab: 'panel', anim: 'panelize', d: 'Turns every copy counter-clockwise by 90°, 180° or 270°, e.g. to fit more copies.', how: ['Pick the rotation.'] },
  frame: { t: 'Frame', i: 'frame', cat: 'Panelizing', tab: 'panel', anim: 'panelize', d: 'Which rails the panel has. Rails carry the fiducials and tooling holes and run along the assembly line’s conveyor.', how: ['Pick the frame (rails top and bottom, all four sides, none…).'] },
  fillPanel: { t: 'Fill panel', i: 'fillPanel', cat: 'Panelizing', tab: 'panel', anim: 'panelize', d: 'Fits as many copies as the fab profile’s largest panel allows, with the current frame and gaps, in either orientation. With mixed boards, chooses how many copies of each board type fill that panel, then packs them by area, cutting and balance.', how: ['Click Fill panel.', 'With mixed boards, use Fill panel (or Auto-arrange in the Boards group for the current copies).'] },
  panelAdvanced: { t: 'Advanced panel settings', i: 'settings', cat: 'Panelizing', tab: 'panel', anim: 'panelize', d: 'Every panel setting: layout and gaps, frame and rails, separation details, milling, fiducials, tooling holes, panel text, copper balancing, output, and the checks.', how: ['Click Advanced….'] },
  panelBalance: { t: 'Copper balancing (thieving)', i: 'settings', cat: 'Panelizing', tab: 'panel', anim: 'panelize', d: 'Adds copper to the rails and the empty panel area so the plating current spreads evenly: dots, squares, diamonds, crosses, hexagons and triangles, and rib patterns borrowed from slicers (lines, grid, zig zag, gyroid waves, honeycomb, concentric rings), in up to four zones (the rails, the gaps or the whole free panel) with their own size, pitch, turn, stagger, clearance and margin. A zone can instead be given a copper fill %: the pitch is solved from the pattern\'s area to cover that share of the zone\'s free area, and the achieved % and mm² are shown. Kept clear of every board edge, score line, slot, tab, fiducial and hole; the solder mask can be opened over each feature. On export it is the Copper balance panel layer on the copper files.', how: ['Open Advanced… › Balance.', 'Tick add copper thieving, then set the zone and its pattern.', 'For a copper fill target, type a Copper fill % (0 keeps your own pitch) and read the achieved % under the zone.', 'In the export window, switch Copper balance off for a file that should not get it.'], words: 'thieving balance copper dots hatch plating fill % grid honeycomb zigzag gyroid concentric triangles' },
  panelGuide: { t: 'Panel guide', i: 'frame', cat: 'Panelizing', tab: 'panel', anim: 'panelize', d: 'Shows or hides what the panel view draws for orientation but no layer holds: the rail areas and the fiducials’ clearance halos. The panel outline, V-scores, milling, panel drills, fiducials and the fiducial highlight are layers with their own boxes in the layers pane.', how: ['Click Panel guide in Panel › Panel.'], words: 'rails edge overlay hide' },
  panelExport: { t: 'Export (panel)', i: 'export', cat: 'Panelizing', tab: 'panel', anim: 'export', d: 'Opens the export window for the panel: Gerber + Excellon or ODB++, with what the panel adds (V-score or mill files, fiducials, tooling holes, a drawing). The Panel group under the design layers lists the panel’s own layers (panel outline, fiducial pads, fiducial openings, panel holes and their pads and openings, panel texts, copper balance and its mask openings), each linked to its files by dashed wires like a design layer. In ODB++ the panel edge is the panel step’s profile.', how: ['Click Export panel….', 'Hover a layer in the Panel group to see it and the files it goes into.', 'Click a dashed wire to take that panel layer out of that file only: fiducial pads (copper) and fiducial openings (mask) are separate layers.', 'Drag a panel layer onto a file of its kind (or click it, then the file) to add it there, for example fiducial pads onto an inner copper layer for lamination or X-ray registration.'], words: 'fiducial opening outline panel edge holes wires' },
  // --- help
  tour: { t: 'Getting started', i: 'tutorial', cat: 'Help', tab: 'help', anim: 'ribbon', d: 'A short guided tour of the ribbon: where to open a design, change what you see, measure, compare, look at it in 3D, panelize and export.', how: ['Click Getting started, then Next.'] },
  guide: { t: 'Feature guide', i: 'book', cat: 'Help', tab: 'help', anim: 'ribbon', k: 'F1', d: 'This window: every feature explained, with an animation, the steps to use it and its shortcut. F1 over a ribbon command opens its page.', how: ['Click Feature guide or press F1.'] },
  keys: { t: 'Keyboard shortcuts', i: 'keyboard', cat: 'Help', tab: 'help', anim: 'keys', k: '?', d: 'All keyboard shortcuts on one page.', how: ['Click Shortcuts or press ?.'] },
  tips: { t: 'Feature tips', i: 'info', cat: 'Help', tab: 'help', anim: 'ribbon', d: 'The cards that explain a ribbon command when you hover over it. Turn them off once you know your way around; the plain tooltip remains.', how: ['Toggle Feature tips on hover.'] },
  tellme: { t: 'Tell me', i: 'search', cat: 'Help', anim: 'search', k: 'Alt+Q', d: 'Type what you want to do (“clearance”, “flip”, “panel”) and run the command straight from the list, wherever it lives in the ribbon.', how: ['Click the Tell me box or press Alt+Q.', 'Type a few letters, pick a command with the arrow keys, press Enter.'] },
  source: { t: 'Source code', i: 'code', cat: 'Help', tab: 'help', anim: 'ribbon', d: 'CAMView’s source on GitHub.', how: ['Click Source.'] },
  website: { t: 'Website', i: 'globe', cat: 'Help', tab: 'help', anim: 'ribbon', d: 'The author’s website.', how: ['Click Website.'] }
};
const HELP_CATS = ['Files', 'Viewing', 'Inspecting', 'Layers', 'Measuring', 'Comparing', 'Simulating', '3D', 'Panelizing', 'Export', 'Help'];

// ---------- animated scenes (viewBox 320 × 180) ----------
const AN = (() => {
  const loop = (name, extra = '') => `class="loop" style="animation-name:${name};${extra}"`;
  const board = (x, y, w, h, o = {}) => {
    const c = o.c || '#1f7a43', cu = o.cu || '#d4a640';
    let s = `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4" fill="${c}" stroke="${o.edge || '#7bd88f'}" stroke-width="1"/>`;
    if (o.plain) return s;
    const px = f => x + w * f, py = f => y + h * f;
    s += `<path d="M${px(.15)} ${py(.3)}H${px(.45)}L${px(.55)} ${py(.5)}H${px(.85)}M${px(.15)} ${py(.7)}H${px(.35)}L${px(.45)} ${py(.82)}H${px(.8)}" fill="none" stroke="${cu}" stroke-width="${Math.max(1.5, h / 30)}" stroke-linecap="round"/>`;
    for (const [fx, fy] of [[.15, .3], [.85, .5], [.15, .7], [.8, .82]]) s += `<circle cx="${px(fx)}" cy="${py(fy)}" r="${Math.max(2.5, h / 16)}" fill="${cu}"/>`;
    s += `<rect x="${px(.55)}" y="${py(.12)}" width="${w * .25}" height="${h * .22}" rx="1.5" fill="#1a1a1a" stroke="#555"/>`;
    return s;
  };
  const file = (x, y, label, col) => `<g transform="translate(${x} ${y})"><path d="M0 0h22l8 8v30H0z" fill="#e9eef3"/><path d="M22 0v8h8" fill="#b9c4cf"/><rect x="0" y="24" width="30" height="10" fill="${col}"/><text x="15" y="32" font-size="7" text-anchor="middle" fill="#fff" font-family="sans-serif" font-weight="700">${label}</text></g>`;
  const cursor = (x, y, anim) => `<g transform="translate(${x} ${y})"><g ${anim}><path d="M0 0v16l4.5-4 3 7 3-1.4-3-6.8h6z" fill="#fff" stroke="#111" stroke-width="1"/></g></g>`;
  const label = (x, y, t, col = '#e6e6e6', size = 10) => `<text x="${x}" y="${y}" font-size="${size}" fill="${col}" font-family="Segoe UI, sans-serif" text-anchor="middle">${t}</text>`;
  const S = {
    import: () => `${file(70, 20, 'GTL', '#c0392b')}<g ${loop('anDrop')}>${file(110, 20, 'DRL', '#2d6cdf')}</g><g ${loop('anDrop', 'animation-delay:.25s')}>${file(150, 20, 'ODB', '#8e44ad')}</g><g ${loop('anDrop', 'animation-delay:.5s')}>${file(190, 20, 'ZIP', '#555')}</g>
      <g ${loop('anFade', 'animation-delay:.6s')}>${board(80, 82, 160, 80)}</g>`,
    fit: () => `<rect x="40" y="25" width="240" height="130" rx="4" fill="none" stroke="#4cc2ff" stroke-dasharray="5 4"/><g ${loop('anZoomFit')} style="transform-origin:160px 90px;animation-name:anZoomFit">${board(60, 40, 200, 100)}</g>`,
    zoom: () => `<g ${loop('anPulse')} style="transform-origin:160px 90px;animation-name:anPulse">${board(90, 50, 140, 80)}</g><g transform="translate(205 105)"><circle r="16" fill="none" stroke="#fff" stroke-width="3"/><path d="M11 11l14 14" stroke="#fff" stroke-width="4" stroke-linecap="round"/></g>`,
    side: () => `<g ${loop('anFlip')}>${board(80, 40, 160, 100)}</g><g ${loop('anHalf')}>${label(160, 165, 'TOP')}</g><g ${loop('anHalfIn')}>${label(160, 165, 'BOTTOM', '#ffc56b')}</g>`,
    drawMode: () => {
      const pad = (x, mode) => `<g transform="translate(${x} 45)">${mode === 0 ? '<rect width="56" height="40" rx="8" fill="#d4a640"/><path d="M0 70h56" stroke="#d4a640" stroke-width="12" stroke-linecap="round"/>'
        : mode === 1 ? '<rect width="56" height="40" rx="8" fill="none" stroke="#d4a640" stroke-width="2"/><path d="M0 64h56a6 6 0 0 1 0 12H0a6 6 0 0 1 0-12z" fill="none" stroke="#d4a640" stroke-width="2"/>'
        : '<rect width="56" height="40" rx="8" fill="none" stroke="#d4a640" stroke-width="1" stroke-dasharray="3 3"/><path d="M0 70h56" stroke="#d4a640" stroke-width="2"/>'}</g>`;
      return [0, 1, 2].map(m => `<g ${loop('anGlow', `animation-delay:${m * 1.3}s`)}>${pad(38 + m * 92, m)}${label(66 + m * 92, 150, ['Filled', 'Outline', 'Centerline'][m])}</g>`).join('');
    },
    labels: () => `${board(60, 30, 200, 120)}${['R12', 'C3', 'U7', 'D1'].map((t, i) => `<g ${loop('anFade', `animation-delay:${i * .3}s`)}>${label([110, 200, 150, 230][i], [60, 70, 120, 135][i], t, '#fff', 13)}</g>`).join('')}`,
    dim: () => `<g ${loop('anFadeOut')} style="animation-name:anHalf">${board(95, 55, 160, 95, { c: '#2a4a8a', cu: '#6a8fd8', edge: '#6a8fd8' })}</g>${board(65, 30, 160, 95)}${label(255, 168, 'far side', '#8aa7e8', 9)}`,
    panes: () => `<rect x="20" y="20" width="280" height="140" rx="6" fill="#1d1d1d" stroke="#444"/><g ${loop('anHalf')}><rect x="24" y="24" width="50" height="132" fill="#2b2b2b"/><rect x="246" y="24" width="50" height="132" fill="#2b2b2b"/></g>${board(110, 55, 100, 70)}`,
    ribbon: () => `<rect x="20" y="20" width="280" height="140" rx="6" fill="#1d1d1d" stroke="#444"/><rect x="28" y="28" width="30" height="8" rx="2" fill="#0f6cbd"/>${[66, 100, 134, 168].map(x => `<rect x="${x}" y="28" width="26" height="8" rx="2" fill="#444"/>`).join('')}
      <rect x="28" y="42" width="264" height="40" rx="5" fill="#2b2b2b"/>${[40, 80, 120, 170, 210].map((x, i) => `<g ${loop('anPop', `animation-delay:${i * .25}s`)}><rect x="${x}" y="48" width="24" height="24" rx="4" fill="#4cc2ff" opacity=".85"/></g>`).join('')}${board(110, 95, 100, 55)}`,
    tabs: () => `<rect x="20" y="30" width="280" height="125" rx="6" fill="#1d1d1d" stroke="#444"/>${[0, 1, 2].map(i => `<g ${loop('anPop', `animation-delay:${i * .4}s`)}><rect x="${28 + i * 70}" y="36" width="64" height="16" rx="3" fill="${i === 2 ? '#2f6fb0' : '#3c3c3c'}"/>${label(60 + i * 70, 48, ['board-a', 'board-b', 'board-c'][i], '#ddd', 8)}</g>`).join('')}${board(100, 70, 120, 70)}`,
    select: () => `${board(60, 30, 200, 120)}<path d="M90 66H150L170 90H230" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" ${loop('anFade')} style="animation-name:anFade;filter:drop-shadow(0 0 4px #fff)"/>${cursor(150, 66, loop('anCursor'))}`,
    search: () => `${board(60, 50, 200, 110)}<rect x="70" y="16" width="180" height="22" rx="4" fill="#2b2b2b" stroke="#4cc2ff"/><g ${loop('anTypeIn')}>${label(110, 31, 'U7', '#fff', 12)}</g>
      <circle cx="185" cy="78" r="22" fill="none" stroke="#4cc2ff" stroke-width="3" ${loop('anPulse', 'animation-delay:1.2s')} style="transform-origin:185px 78px;animation-name:anPulse;animation-delay:1.2s"/>`,
    layers: () => [['#d4a640', 'Top copper'], ['#2e9e5b', 'Soldermask'], ['#e8e8e8', 'Silkscreen'], ['#3d7be0', 'Bottom copper']].map(([c, n], i) =>
      `<g ${i % 2 ? loop('anFadeOut', `animation-delay:${i * .4}s`) : ''}><path d="M${80 + i * 8} ${40 + i * 26}l80 -14 80 14 -80 14z" fill="${c}" opacity=".85"/></g>${label(275, 44 + i * 26, n, '#bbb', 9)}`).join(''),
    colors: () => `${['#e74c3c', '#f1c40f', '#2ecc71', '#3498db', '#9b59b6'].map((c, i) => `<rect x="${40 + i * 26}" y="30" width="20" height="20" rx="3" fill="${c}" ${i === 3 ? 'stroke="#fff" stroke-width="2"' : ''}/>`).join('')}
      <g ${loop('anHalfIn')}>${board(60, 70, 200, 90, { cu: '#3498db' })}</g><g ${loop('anHalf')}>${board(60, 70, 200, 90)}</g>`,
    compare: () => `<g ${loop('anSlide')} style="mix-blend-mode:screen">${board(70, 40, 170, 100, { c: 'rgba(0,200,255,.25)', cu: '#00e5ff', edge: '#00e5ff' })}</g><g style="mix-blend-mode:screen">${board(80, 45, 170, 100, { c: 'rgba(255,0,200,.22)', cu: '#ff4fd8', edge: '#ff4fd8' })}</g>`,
    testpoints: () => { let s = board(50, 30, 220, 120, { plain: true }); const pts = [[90, 60, 1], [150, 80, 1], [210, 60, 0], [120, 120, 1], [230, 120, 2]];
      for (const [x, y, k] of pts) s += `<circle cx="${x}" cy="${y}" r="7" fill="#f5d76e"/><g ${loop('anPop', 'animation-delay:1s')}>${k === 1 ? `<path d="M${x - 5} ${y}l4 4 7-8" stroke="#2ecc71" stroke-width="3" fill="none"/>` : k === 0 ? `<path d="M${x - 5} ${y - 5}l10 10M${x + 5} ${y - 5}l-10 10" stroke="#e74c3c" stroke-width="3"/>` : `<circle cx="${x}" cy="${y}" r="11" fill="none" stroke="#4cc2ff" stroke-width="2"/>`}</g>`;
      return s; },
    measure: () => `${board(60, 40, 200, 100)}<g ${loop('anPop')} style="transform-origin:95px 70px;animation-name:anPop"><circle cx="95" cy="70" r="5" fill="#00ff88"/></g><g ${loop('anPop', 'animation-delay:.9s')} style="transform-origin:225px 115px;animation-name:anPop;animation-delay:.9s"><circle cx="225" cy="115" r="5" fill="#00ff88"/></g>
      <path d="M95 70L225 115" stroke="#00ff88" stroke-width="2" stroke-dasharray="138" style="--len:138;animation-name:anDraw" class="loop"/><g ${loop('anFade', 'animation-delay:1.2s')}><rect x="118" y="150" width="96" height="18" rx="4" fill="#111" stroke="#00ff88"/>${label(166, 163, 'd = 13.76 mm', '#00ff88', 10)}</g>`,
    measCC: () => `${board(60, 40, 200, 100, { plain: true })}<circle cx="110" cy="90" r="18" fill="#d4a640"/><circle cx="210" cy="90" r="18" fill="#d4a640"/><path d="M110 90H210" stroke="#00ff88" stroke-width="2" stroke-dasharray="100" style="--len:100;animation-name:anDraw" class="loop"/><circle cx="110" cy="90" r="3" fill="#00ff88"/><circle cx="210" cy="90" r="3" fill="#00ff88"/><g ${loop('anFade')}>${label(160, 80, '2.54 mm', '#00ff88')}</g>`,
    measEE: () => `${board(60, 40, 200, 100, { plain: true })}<rect x="80" y="70" width="70" height="40" rx="6" fill="#d4a640"/><rect x="180" y="70" width="70" height="40" rx="6" fill="#d4a640"/><path d="M150 90H180" stroke="#00ff88" stroke-width="2" stroke-dasharray="30" style="--len:30;animation-name:anDraw" class="loop"/><path d="M150 80v20M180 80v20" stroke="#00ff88"/><g ${loop('anFade')}>${label(165, 130, 'clearance 0.20 mm', '#00ff88')}</g>`,
    v3d: () => `<g transform="translate(160 95)"><g ${loop('anTilt')} style="animation-name:anTilt;animation-duration:5s"><g transform="translate(-90 -55)"><rect x="4" y="8" width="180" height="110" rx="5" fill="#0d2e1a"/>${board(0, 0, 180, 110)}</g></g></g>`,
    explode: () => [['#e8e8e8', 'anExplode1'], ['#1f7a43', 'anExplode2'], ['#d4a640', 'anExplode3'], ['#8a6d3b', 'anExplode4']].map(([c, a], i) =>
      `<g class="loop" style="animation-name:${a}"><path d="M70 ${84 + i * 4}l90 -22 90 22 -90 22z" fill="${c}" opacity=".9" stroke="#000" stroke-opacity=".3"/></g>`).join(''),
    lighting: () => `<g ${loop('anSpin3d')} style="transform-origin:160px 120px;animation-name:anSpin3d;animation-duration:6s;animation-timing-function:linear"><g transform="translate(160 30)"><circle r="12" fill="#ffd34d"/><g stroke="#ffd34d" stroke-width="2">${[0, 45, 90, 135, 180, 225, 270, 315].map(a => `<path d="M0 -16v-6" transform="rotate(${a})"/>`).join('')}</g></g></g>${board(80, 90, 160, 70)}`,
    screenshot: () => `${board(70, 45, 180, 95)}<rect x="60" y="35" width="200" height="115" fill="#fff" ${loop('anHalfIn')} style="animation-name:anHalfIn;animation-duration:2s"/><g transform="translate(240 20)"><rect width="40" height="28" rx="5" fill="#ddd"/><circle cx="20" cy="14" r="8" fill="#333"/></g>`,
    step: () => `<g transform="translate(115 30)"><path d="M45 0l45 22v50l-45 22L0 72V22z" fill="#1f7a43" stroke="#7bd88f"/><path d="M0 22l45 22 45-22M45 44v50" fill="none" stroke="#7bd88f"/></g><g class="loop" style="animation-name:anDrop;animation-direction:reverse"><path d="M160 130v30m-12-12l12 12 12-12" stroke="#4cc2ff" stroke-width="4" fill="none" stroke-linecap="round"/></g>${label(250, 165, '.step', '#4cc2ff', 12)}`,
    panelize: () => { let s = `<rect x="30" y="20" width="260" height="140" rx="3" fill="#174d2c" stroke="#7bd88f"/>`;
      for (const [x, y] of [[44, 32], [44, 146], [276, 32], [276, 146]]) s += `<circle cx="${x}" cy="${y}" r="4" fill="#d4a640"/>`;
      for (let r = 0; r < 2; r++) for (let c = 0; c < 3; c++) s += `<g ${loop('anPop', `animation-delay:${(r * 3 + c) * .2}s`)}>${board(55 + c * 72, 46 + r * 46, 66, 40)}</g>`;
      return s; },
    vcut: () => { let s = `<rect x="40" y="30" width="240" height="120" fill="#174d2c"/>`; for (let r = 0; r < 2; r++) for (let c = 0; c < 2; c++) s += board(60 + c * 100, 45 + r * 45, 100, 45);
      return s + `<path d="M40 90H280M160 30V150" stroke="#ff6b6b" stroke-width="2" stroke-dasharray="6 4" class="loop" style="--len:240;animation-name:anFade"/>`; },
    milling: () => `<rect x="40" y="25" width="240" height="130" fill="#174d2c"/><rect x="85" y="50" width="150" height="80" rx="10" fill="none" stroke="#111" stroke-width="10" stroke-dasharray="70 18" class="loop" style="animation-name:anFade"/>${board(90, 55, 140, 70)}${[[160, 45], [160, 135], [80, 90], [240, 90]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="2" fill="#000"/>`).join('')}`,
    export: () => `${board(40, 55, 110, 70)}${['GTL', 'GBL', 'DRL', 'GKO'].map((t, i) => `<g class="loop" style="animation-name:anFly;animation-delay:${i * .35}s;--dx:${150 - i * 4}px;--dy:${(i - 1.5) * 6}px">${file(80, 70, t, ['#c0392b', '#2d6cdf', '#555', '#8e44ad'][i])}</g>`).join('')}<g transform="translate(240 60)"><rect width="50" height="60" rx="5" fill="#e0b84c"/><path d="M22 0v60" stroke="#8a6d1f" stroke-dasharray="4 3" stroke-width="4"/>${label(25, 76, '.zip', '#e0b84c', 11)}</g>`,
    keys: () => ['H', 'B', 'F', 'M', 'L', 'C'].map((k, i) => `<g ${loop('anGlow', `animation-delay:${i * .35}s`)}><rect x="${45 + i * 40}" y="70" width="32" height="32" rx="5" fill="#2b2b2b" stroke="#666"/>${label(61 + i * 40, 91, k, '#fff', 13)}</g>`).join('')
  };
  return (name, extra = '') => `<svg class="an" viewBox="0 0 320 180" preserveAspectRatio="xMidYMid meet" aria-hidden="true">${(S[name] || S.ribbon)()}${extra}</svg>`;
})();

// ---------- help center window ----------
let helpTopic = null;
function helpWhere(key) {
  const h = HELP[key]; if (!h) return '';
  const tabName = h.tab && document.querySelector(`.rb-tab[data-rtab=${h.tab}]`)?.textContent;
  const el = document.querySelector(`#ribbon [data-help=${key}]`), grp = el && el.closest('.rb-group')?.querySelector('.rb-glabel')?.textContent;
  return [tabName && `Ribbon › ${tabName}${grp ? ' › ' + grp : ''}`, h.k && `Shortcut <kbd>${h.k}</kbd>`].filter(Boolean).join(' · ');
}
function helpBuild() {
  if ($('helpDlg')) return $('helpDlg');
  const d = document.createElement('dialog');
  d.id = 'helpDlg'; d.setAttribute('aria-labelledby', 'hdTitle');
  d.innerHTML = `<div class="hd-top"><h2 id="hdTitle">${icon('book')}CAMView feature guide</h2><button class="rb-icon" id="hdClose" aria-label="Close" title="Close (Esc)">${icon('close')}</button></div>
    <div class="hd-main"><nav class="hd-nav"><input id="hdFilter" placeholder="Search the guide" aria-label="Search the guide"><div class="hd-list" id="hdList"></div></nav><article class="hd-body" id="hdBody"></article></div>`;
  document.body.appendChild(d);
  $('hdClose').onclick = () => d.close();
  d.addEventListener('close', () => { if (d.contains(document.activeElement)) document.activeElement.blur(); });
  d.addEventListener('click', e => { if (e.target === d) d.close(); });
  d.addEventListener('keydown', e => e.stopPropagation()); // keep the board shortcuts out of the guide
  $('hdFilter').oninput = () => helpList($('hdFilter').value);
  $('hdList').onclick = e => { const b = e.target.closest('[data-topic]'); if (b) helpShow(b.dataset.topic); };
  return d;
}
function helpMatches(q) {
  q = q.trim().toLowerCase(); if (!q) return Object.keys(HELP);
  const ws = q.split(/\s+/);
  return Object.keys(HELP).filter(k => { const h = HELP[k], s = (h.t + ' ' + h.d + ' ' + (h.words || '') + ' ' + h.cat).toLowerCase(); return ws.every(w => s.includes(w)); });
}
function helpList(q = '') {
  const keys = new Set(helpMatches(q));
  let s = `<button class="hd-item${helpTopic === '@keys' ? ' on' : ''}" data-topic="@keys">${icon('keyboard')}All keyboard shortcuts</button>`;
  for (const c of HELP_CATS) {
    const ks = Object.keys(HELP).filter(k => HELP[k].cat === c && keys.has(k));
    if (!ks.length) continue;
    s += `<div class="hd-cat">${c}</div>` + ks.map(k => `<button class="hd-item${k === helpTopic ? ' on' : ''}" data-topic="${k}">${icon(HELP[k].i)}${escHtml(HELP[k].t)}</button>`).join('');
  }
  $('hdList').innerHTML = s || '<p class="hd-cat">Nothing found</p>';
}
function helpShow(key) {
  helpTopic = key;
  const body = $('hdBody');
  if (key === '@keys') body.innerHTML = keysHtml();
  else {
    const h = HELP[key], el = ribbonControl(key);
    body.innerHTML = `<h3>${icon(h.i)}${escHtml(h.t)}</h3><div class="hd-where">${helpWhere(key)}</div>
      <div class="hd-stage">${AN(h.anim)}<div class="replay"><button class="fl-btn small" id="hdReplay" title="Play the animation again">${icon('reset')}Replay</button></div></div>
      <h4>What it is</h4><p>${escHtml(h.d)}</p>${h.how ? `<h4>How to use it</h4><ol>${h.how.map(x => `<li>${escHtml(x)}</li>`).join('')}</ol>` : ''}
      <div class="hd-actions">${el ? `<button class="fl-btn" id="hdShow">${icon('select')}Show me in the ribbon</button>` : ''}${el && !ribbonDisabled(el) && !/^(tour|guide|keys|tips)$/.test(key) ? `<button class="fl-btn primary" id="hdTry">${icon('play')}Try it now</button>` : ''}${el && ribbonDisabled(el) ? '<span class="hd-where">Open a design first to use it.</span>' : ''}</div>`;
    $('hdReplay').onclick = () => { const st = body.querySelector('.hd-stage'), svg = st.querySelector('svg'); svg.replaceWith(svg.cloneNode(true)); };
    if ($('hdShow')) $('hdShow').onclick = () => { $('helpDlg').close(); ribbonReveal(el); };
    if ($('hdTry')) $('hdTry').onclick = () => { $('helpDlg').close(); ribbonReveal(el, true); };
  }
  helpList($('hdFilter').value);
  body.scrollTop = 0;
}
function openHelp(key) {
  const d = helpBuild();
  if (!d.open) { $('hdFilter').value = ''; d.showModal(); }
  helpShow(key && (HELP[key] || key === '@keys') ? key : helpTopic || 'import');
  $('hdFilter').focus();
}
const KEYS = [
  ['General', [['F1', 'Feature guide (over a ribbon command: its page)'], ['?', 'Keyboard shortcuts'], ['Alt+Q', 'Tell me what you want to do'], ['Ctrl+F1', 'Collapse / expand the ribbon'], ['Alt+T', 'New design tab'], ['Ctrl+Tab', 'Next design tab (Shift: previous)'], ['Esc', 'Cancel, clear the selection, leave a mode']]],
  ['2D view', [['H / Home', 'Fit board'], ['+ / −', 'Zoom in / out'], ['Wheel', 'Zoom around the cursor'], ['Drag', 'Pan'], ['B', 'Turn the board over (top / bottom)'], ['F', 'Draw mode: filled, outline, centerline'], ['L', 'Labels on / off'], ['C', 'Display colors'], ['Click', 'Select; highlight the net'], ['Ctrl+click', 'Add a net to the highlight'], ['Double-click', 'Zoom to the item'], ['Right-click', 'Menu: properties, zoom to, highlight net, hide layer, measure, copy coordinates, RF']]],
  ['Measure', [['M', 'Start / stop measuring'], ['1 – 4', 'Point→point, center→center, edge→edge, center→edge'], ['Shift', 'Lock to horizontal / vertical'], ['Alt+click', 'Pick from the other design']]],
  ['3D view', [['T / B / A', 'Look at top / bottom / angled'], ['P', 'Perspective / orthographic'], ['R', 'Spin'], ['H', 'Home view'], ['Drag', 'Turn'], ['Right-drag / Shift-drag', 'Pan'], ['Esc', 'Leave the 3D view']]],
  ['Panel', [['Click a score or tab', 'Remove or restore it'], ['Drag a score, tab, fiducial', 'Move it'], ['Shift+drag', 'Draw a router slot'], ['Right-click a fiducial', 'Remove it']]],
  ['Export window', [['[ / ]', 'Previous / next layer in the preview'], ['+ / −', 'Zoom the preview']]]
];
const keysHtml = () => `<h3>${icon('keyboard')}Keyboard shortcuts</h3><div class="hd-where">The board keys work while the view has focus (not while typing in a box).</div>
  <div class="hd-stage" style="height:120px">${AN('keys')}</div><table class="hd-keys">${KEYS.map(([g, rows]) => `<tr class="sub"><td colspan="2">${g}</td></tr>` +
  rows.map(([k, t]) => `<tr><td>${k.split(' / ').map(x => `<kbd>${x}</kbd>`).join(' / ')}</td><td>${t}</td></tr>`).join('')).join('')}</table>`;

// ---------- guided tour ----------
const TOUR = [
  { sel: '.rb-tab[data-rtab=file]', t: 'Welcome to the new ribbon', d: 'Commands are grouped in tabs, like in Office. File holds importing, design tabs and export.', anim: 'ribbon' },
  { sel: '#btnOpen', tab: 'file', t: 'Open a design', d: 'Import Gerber + drills, PADS ASCII or ODB++, open one of the bundled demo projects, or drop files and archives anywhere on the window. Nothing is uploaded.', anim: 'import' },
  { sel: '#btnFit', tab: 'home', t: 'Home: the everyday commands', d: 'Fit and zoom, choose the side in front, measure, switch to 3D or panel mode, and find a part or net.', anim: 'fit' },
  { sel: '.rb-tab[data-rtab=view]', t: 'View', d: 'Draw mode (filled, outline, centerline), labels, dimming the far side, and the side panes.', anim: 'drawMode' },
  { sel: '.rb-tab[data-rtab=layers]', t: 'Layers', d: 'Layer presets, Show all / None and Display colors. The layer list itself stays on the left.', anim: 'layers' },
  { sel: '.rb-tab[data-rtab=measure]', t: 'Measure', d: 'Distances and clearances, with snapping and units. It comes to the front when you press M.', anim: 'measure' },
  { sel: '#btn3d', tab: 'home', t: '3D view and Panelize', d: 'Each mode adds its own coloured tab to the ribbon while it is on: 3D View (purple) and Panel (orange).', anim: 'v3d' },
  { sel: '#tellBox', t: 'Tell me', d: 'Type what you want to do and run it from here (Alt+Q), wherever it lives in the ribbon.', anim: 'search' },
  { sel: '.rb-tab[data-rtab=help]', t: 'Help is always here', d: 'Hover over any command for a tip; press F1 on it for its page in the Feature guide, with an animation and steps.', anim: 'ribbon' }
];
let tourAt = -1;
function tourStep(i) {
  tourAt = i;
  let ring = $('coachRing'), box = $('coach');
  if (i < 0 || i >= TOUR.length) { ring?.remove(); box?.remove(); tourAt = -1; savePrefSetting('camview.tourDone', '1'); return; }
  const s = TOUR[i];
  if (s.tab) ribbonSelectTab(s.tab, true);
  const el = document.querySelector(s.sel); if (!el) return tourStep(i + 1);
  if (!ring) { ring = document.createElement('div'); ring.id = 'coachRing'; document.body.appendChild(ring); }
  if (!box) { box = document.createElement('div'); box.id = 'coach'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-live', 'polite'); document.body.appendChild(box); }
  box.innerHTML = `<div class="cc-anim">${AN(s.anim)}</div><h4>${escHtml(s.t)}</h4><p>${escHtml(s.d)}</p><div class="cc-foot"><span class="cc-step">${i + 1} of ${TOUR.length}</span>
    <button class="fl-btn small" id="ccSkip">${i === TOUR.length - 1 ? 'Close' : 'Skip'}</button>${i ? '<button class="fl-btn small" id="ccBack">Back</button>' : ''}${i < TOUR.length - 1 ? '<button class="fl-btn primary small" id="ccNext">Next</button>' : ''}</div>`;
  const r = el.getBoundingClientRect();
  Object.assign(ring.style, { left: r.left - 4 + 'px', top: r.top - 4 + 'px', width: r.width + 8 + 'px', height: r.height + 8 + 'px' });
  const left = Math.max(8, Math.min(r.left + r.width / 2 - 160, innerWidth - 330));
  Object.assign(box.style, { left: left + 'px', top: Math.min(r.bottom + 14, innerHeight - box.offsetHeight - 8) + 'px' });
  $('ccSkip').onclick = () => tourStep(-1);
  if ($('ccBack')) $('ccBack').onclick = () => tourStep(i - 1);
  if ($('ccNext')) { $('ccNext').onclick = () => tourStep(i + 1); $('ccNext').focus(); }
}
document.addEventListener('keydown', e => {
  if (tourAt < 0) return;
  if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); tourStep(-1); }
  else if (e.key === 'ArrowRight') { e.stopPropagation(); tourStep(tourAt + 1); }
  else if (e.key === 'ArrowLeft' && tourAt > 0) { e.stopPropagation(); tourStep(tourAt - 1); }
}, true);
window.addEventListener('resize', () => { if (tourAt >= 0) tourStep(tourAt); });
