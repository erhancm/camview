#!/usr/bin/env bash
# Download the real Gerber/Excellon sets used by the parser tests.
# Files land in .testdata/ (git-ignored). Sources and licences: docs/gerber.md.
set -euo pipefail
cd "$(dirname "$0")/.."
root="$PWD/.testdata"
mkdir -p "$root"/{arduino-uno,bus-pirate,pcb-tools,hellboard,gerbv-test,ucamco1,ucamco3}

fetch() { curl -fsSL --retry 3 --max-time 60 -o "$2" "$1"; }

# --- Eagle X1 boards + Excellon drill, from the tracespace fixtures
tr='https://raw.githubusercontent.com/tracespace/tracespace/master/packages/fixtures/boards'
for f in arduino-uno.cmp arduino-uno.sol arduino-uno.plc arduino-uno.stc arduino-uno.sts arduino-uno.gko arduino-uno.drd; do
  fetch "$tr/arduino-uno/$f" "$root/arduino-uno/$f"
done
for f in BusPirate-v3.6a-SSOP.cmp BusPirate-v3.6a-SSOP.sol BusPirate-v3.6a-SSOP.plc BusPirate-v3.6a-SSOP.pls BusPirate-v3.6a-SSOP.stc BusPirate-v3.6a-SSOP.sts BusPirate-v3.6a-SSOP.gko BusPirate-v3.6a-SSOP.drd; do
  fetch "$tr/bus-pirate/$f" "$root/bus-pirate/$f"
done

# --- Protel/Altium-style extensions, from the pcb-tools test resources
pt='https://raw.githubusercontent.com/curtacircuitos/pcb-tools/master/gerber/tests/resources'
for f in top_copper.GTL bottom_copper.GBL top_mask.GTS bottom_mask.GBS top_silk.GTO bottom_silk.GBO board_outline.GKO ncdrill.DRD; do
  fetch "$pt/$f" "$root/pcb-tools/$f"
done

# --- gerbv hellboard: 4 copper layers, regions, Excellon
gv='https://raw.githubusercontent.com/gerbv/gerbv/develop/example/hellboard'
for f in hellboard.front.gbr hellboard.back.gbr hellboard.group1.gbr hellboard.group2.gbr hellboard.fab.gbr hellboard.plated-drill.cnc; do
  fetch "$gv/$f" "$root/hellboard/$f"
done

# --- small parser features
gt='https://raw.githubusercontent.com/gerbv/gerbv/develop/test/inputs'
for f in test-gerber-x2-attributes.gbx test-layer-step-and_repeat-1.gbx test-aperture-macro-line21-rotation.gbx test-drill-slot-drilled-g85.exc test-drill-route-milling.exc test-drill-leading-zero-1.exc test-drill-trailing-zero-1.exc test-circular-interpolation-1.gbx test-polygon-fill-1.gbx test-layer-knockout-1.gbx test-image-polarity-1.gbx; do
  fetch "$gt/$f" "$root/gerbv-test/$f"
done

# --- Ucamco X2 / X3 / job examples (zip)
fetch 'https://www.ucamco.com/files/downloads/file_en/220/pcb-fabrication-data-test-file-1_en.zip?278d977fe2cdde8ab640e98569c0f3bb' "$root/ucamco1.zip"
fetch 'https://www.ucamco.com/files/downloads/file_en/514/gerber-layer-format-x3-stickhub_en.zip?278d977fe2cdde8ab640e98569c0f3bb' "$root/ucamco3.zip"
unzip -qo "$root/ucamco1.zip" -d "$root/ucamco1"
unzip -qo "$root/ucamco3.zip" -d "$root/ucamco3"

printf 'corpus ready in %s\n' "$root"
find "$root" -type f \( -name '*.gbr' -o -name '*.gtl' -o -name '*.gbl' -o -name '*.drd' -o -name '*.drl' -o -name '*.cnc' -o -name '*.gbrjob' \) | wc -l
