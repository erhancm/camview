# Gerber test corpus

The viewer's tests use real fabrication data, not only hand-written snippets.
The files are downloaded into `.testdata/` (git-ignored) so the repository and
the deployed image stay small.

Run:

```bash
./test/fetch-corpus.sh
node --test test/*.test.js
```

## Sources and licences

| Set | What it exercises | Source | Licence / attribution |
|---|---|---|---|
| Arduino Uno | Eagle X1, macros (`OC8`), inch 2.4, Excellon | <https://github.com/tracespace/tracespace/tree/master/packages/fixtures/boards/arduino-uno> | Arduino CC BY-SA; fixture README says so |
| Bus Pirate v3.6a | Eagle X1, both silk sides, Excellon | <https://github.com/tracespace/tracespace/tree/master/packages/fixtures/boards/bus-pirate> | CC BY-SA 3.0 |
| Ucamco example 1 | X2 attributes, 4 copper layers, Gerber drills, 120 mm board | <https://www.ucamco.com/en/gerber/downloads> (PCB fabrication data, example 1) | Ucamco example data; copyright notice inside each file |
| Ucamco X3 StickHub | KiCad X3, `.gbrjob`, PTH/NPTH Gerber drills, component layers | <https://www.ucamco.com/en/gerber/downloads> (Gerber X3 StickHub) | Ucamco example data; KiCad-generated |
| gerbv hellboard | RS-274X regions, 4 copper layers, inch 2.4, Excellon | <https://github.com/gerbv/gerbv/tree/develop/example/hellboard> | GPL-2.0 project; board by DJ Delorie |
| pcb-tools board | Protel/Altium-style extensions, X1, Excellon | <https://github.com/curtacircuitos/pcb-tools/tree/master/gerber/tests/resources> | Apache-2.0 |
| gerbv micro tests | arcs, regions, macros, slots, zero suppression, polarity | <https://github.com/gerbv/gerbv/tree/develop/test/inputs> | GPL-2.0 |

The downloader keeps only the files the application consumes: `.gbr`, `.gtl`,
`.gbl`, `.gts`, `.gbs`, `.gto`, `.gbo`, `.gtp`, `.gbp`, `.gko`, `.gm*`,
`.cmp`, `.sol`, `.plc`, `.pls`, `.stc`, `.sts`, `.drd`, `.drl`, `.xln`, `.exc`,
`.nc`, `.gbrjob`.

## Layer-name conventions

Filename guessing is language-specific, so the classifier covers the naming
schemes seen in real exports:

| Tool / family | Examples | Rule |
|---|---|---|
| Protel / Altium | `Board.GTL`, `.GBL`, `.GTS`, `.GBS`, `.GTO`, `.GBO`, `.GTP`, `.GBP`, `.GKO` | extension |
| P-CAD / CAM350 | `Top.pho`, `Bottom.pho`, `Layer2.pho`, `Silktop.pho`, `Soldbot.pho`, `Pastebot.pho`, `Plotrout.pho`, `TopAssyRef.pho`, `Fabrication_Notes.pho` | concatenated words, matched before the separator-based rules |
| KiCad | `F_Cu`, `B_Cu`, `In1_Cu`, `F_Mask`, `B_SilkScreen`, `F_Paste`, `Edge_Cuts` | descriptive tokens |
| Eagle | `board.cmp`, `.sol`, `.stc`, `.sts`, `.plc`, `.pls`, `.crc`, `.crs` | extension |
| gEDA / gerbv | `front`, `back`, `group2` | word or group number |

`LayerN` names are treated as inner copper (P-CAD's inner-layer convention),
ordered between top and bottom. Documentation names (`Fabrication_Notes`,
`*_drawing`, `*_dimension`) become a hidden DOCUMENT layer that keeps its
filename, rather than an anonymous "Other".

## Excellon notes

CAM350 and P-CAD write drill files in an Excellon dialect that differs from the
common KiCad/gEDA output: `;FILE_FORMAT=3:3` and `;TYPE=PLATED` comments in the
header, and a tool-select line that repeats the diameter and feed/speed
(`T1C.2F0S0`) instead of a bare `T1`. The parser reads all three, so a CAM350
`ncdrill.drl` produces drill hits and G85 slots rather than an empty drill
layer. Plated/non-plated is taken from `;TYPE=` when present (it overrides the
filename), otherwise from the filename (`NPTH`, `non-plated`).

## Additive Gerber drops

A Gerber/drill drop onto an already-open Gerber board adds to that design:
files are merged by basename (a re-drop updates a layer rather than duplicating
it), then the design is rebuilt, keeping the zoom/pan and per-layer colors and
visibility. A complete folder can therefore be re-dropped after adding a drill
file. The **Import design…** button replaces the design instead.

## Format references

- [Ucamco Gerber Layer Format Specification 2024.05](https://www.ucamco.com/files/downloads/file_en/456/gerber-layer-format-specification-revision-2024-05_en.pdf?278d977fe2cdde8ab640e98569c0f3bb)
- [Gerber X2](https://www.ucamco.com/en/gerber/demo-1)
- [Gerber X3](https://www.ucamco.com/en/gerber/gerber-x3)
- [Gerber job file](https://www.ucamco.com/en/gerber/gerber-job-file)
- [Standard Gerber (RS-274D) declared obsolete](https://www.ucamco.com/en/news/standard-gerber-declared-obsolete)
- [KiCad plot documentation](https://docs.kicad.org/9.0/en/pcbnew/pcbnew.html)

## Known differences from the corpus' reference renderers

These are expected with the current scope and are listed in `PLAN.md`:

- `%SR` step-and-repeat is parsed but not expanded.
- Non-zero image offset (`OF`), `IR`, `SF`, `MI`, `AS`, `AB`, `LM/LR/LS` are
  warned and ignored.
- Aperture-macro clear primitives are approximated; thermal spokes render as
  a plain ring.
- `IPNEG` negative-image files are not inverted.
- Drill files are rendered as holes; drill tolerances and plated/non-plated
  metadata are kept on items but not shown as a drill table.
