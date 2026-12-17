#!/usr/bin/env bash
# Download the wasm-gerber-viewer performance ladder and ODB++ samples into
# .testdata/perf (git-ignored). Sources:
#   https://github.com/dsafdsaf132/wasm-gerber-viewer (demo/ and its blob host)
#   ODB++ samples are the same archives used by the ODB++ tests.
# Usage: bash test/perf/fetch-samples.sh [--repeats]
#   --repeats [n...] also generates the 5M/10M/20M/50M star files (5x-50x ~20 MB,
#   up to ~1 GB for 50M); pass e.g. "--repeats 5" for one rung. They repeat
#   the 1M coordinates with the viewer's 70 mm X repeat offset. CAMView's
#   MAX_ITEMS is 1M per file, so those are expected to stop at the cap.
set -euo pipefail
cd "$(dirname "$0")/../.."
perf="$PWD/.testdata/perf"
mkdir -p "$perf"

raw='https://raw.githubusercontent.com/dsafdsaf132/wasm-gerber-viewer/main/demo'
blob='https://w2f6wchhvqyk5cap.public.blob.vercel-storage.com/demo'

fetch() {
  local url="$1" dest="$2"
  if [ -s "$dest" ]; then echo "ok $dest"; return; fi
  echo "fetch $dest"
  curl -fsSL --retry 3 --max-time 300 -o "$dest" "$url"
}

for f in performance-test-stars-1K.gbr performance-test-stars-10K.gbr \
         performance-test-region-72K.gbr memory64-test-pads-24M.gbr; do
  fetch "$raw/$f" "$perf/$f"
done
for f in performance-test-stars-100K.gbr performance-test-stars-1M.gbr \
         performance-test-region-648K.gbr performance-test-region-1.8M.gbr \
         performance-test-arc-region-1.3M.gbr; do
  fetch "$blob/$f" "$perf/$f"
done

if [ "${1:-}" = "--repeats" ]; then
  reps="${2:-5 10 20 50}"
  for n in $reps; do
    out="$perf/performance-test-stars-${n}M.gbr"
    [ -s "$out" ] && continue
    echo "generate $out (repeat 1M x $n)"
    python3 - "$perf/performance-test-stars-1M.gbr" "$out" "$n" <<'PY'
import sys
src, dst, n = sys.argv[1], sys.argv[2], int(sys.argv[3])
# FSLAX35Y35, MOMM: 1 unit = 1e-5 mm, so the 70 mm repeat offset is 7,000,000.
off = 7_000_000
head, body, tail = [], [], []
with open(src, encoding='latin1') as f:
    lines = f.read().splitlines(True)
for k, line in enumerate(lines):
    if 'D03*' in line or 'D01*' in line or 'D02*' in line:
        body.append(line)
    elif body:
        tail.append(line)
    else:
        head.append(line)
# Drop the single M02* from the tail; it closes the combined image.
tail = [l for l in tail if not l.strip().startswith('M02')]
prefix = ''.join(head).replace('Uses one aperture macro star and 1000000 D03 flashes*',
                               f'Uses one aperture macro star and {1_000_000 * n} D03 flashes* (repeat x{n})')
import re
rx = re.compile(r'X(-?\d+)')
def shift(line, d):
    return rx.sub(lambda m: 'X%d' % (int(m.group(1)) + d), line, count=1)
with open(dst, 'w', encoding='latin1') as f:
    f.write(prefix)
    for i in range(n):
        for line in body:
            f.write(shift(line, i * off) if i else line)
    f.write(''.join(tail))
    if not any(l.strip().startswith('M02') for l in tail):
        f.write('M02*\n')
PY
  done
fi

printf 'perf samples ready in %s\n' "$perf"
ls -lh "$perf" | awk 'NR>1 {print $5, $9}'
