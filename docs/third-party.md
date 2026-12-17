# Third-party components

Everything CAMView runs is shipped from this repository except the NobuRF solver
workbench, which is built from the pinned git submodule at image build time. This page
is the inventory: version, licence, where it is loaded, which CSP exception it needs, and
when it was last checked against upstream advisories.

`www/vendor/manifest.json` is the machine-readable copy (sha256 + byte size per file).
`test/vendor-integrity.test.js` fails if a vendored file changes without the manifest
being updated, if a vendored file has no licence, or if the Content-Security-Policy in
`deploy/nginx.conf` stops matching what these libraries need.

## Runtime dependencies

| Component | Version | Licence | Shipped as | Loaded by / needs |
| --- | --- | --- | --- | --- |
| three.js | 0.187.0 (r187) | MIT | `vendor/three-r187.min.js` (three + OrbitControls + RoomEnvironment, esbuild, minified) | ES module import by the 3D views. `script-src 'self'` only. |
| libarchive.js | 2.0.2 (wraps libarchive 3.7.2, zlib, bzip2, liblzma) | MIT wrapper; BSD-2-Clause / zlib / 0BSD inside | `vendor/libarchive/{libarchive.js,worker-bundle.js,libarchive.wasm}` | Lazy `import()` only for 7z/rar/xz/bzip2/encrypted/zip64 archives; runs in a module worker. Needs `'wasm-unsafe-eval'`, `worker-src 'self'`, `connect-src 'self'`. |
| OpenCascade (replicad) | replicad-opencascadejs 1.2.1, OCCT 7.x | LGPL-2.1-only with OCCT exception | `vendor/opencascade/{replicad_single.js,replicad_single.wasm}` | Only `step-worker.js`, on STEP export. The embind glue calls `new Function`, so that one script has its own CSP with `'unsafe-eval'`; the worker has no DOM. |
| Clipper | 6.4.2 | Boost-1.0 | `vendor/clipper/clipper.js` | Only `step-worker.js` (STEP copper/mask/legend outlines). |
| earcut | 2.2.4 | ISC | `vendor/earcut.js` | Classic script; polygon triangulation for 3D fills. |
| Fluent UI System Icons | subset, paths inlined | MIT | `assets/icons.svg` + `vendor/fluent-icons.LICENSE` | No JS; SVG symbols. |
| NobuRF workbench | submodule `c4ec229` (v0.2.0-29) | AGPL-3.0 | built to `/noburf/` by the Dockerfile, not vendored | Own `location /noburf/` block: WebGPU/WASM, blob workers, COEP `credentialless` for SharedArrayBuffer. |

Reproducing the three.js bundle is documented in `www/vendor/three.README`; the other
directories keep the upstream dist files byte-for-byte and list their sha256 in the local
README.

## Advisory review

Last reviewed: **2026-12-16** (sources: npm registry package pages, libarchive release
notes, Debian security tracker, Ubuntu USN-8292-1).

- **three.js 0.187.0** — current npm release, no open advisory against the r187 line;
  the library is used for rendering only (no loader eval, no user-controlled shader code).
- **earcut 2.2.4, clipper 6.4.2** — stable final releases of small pure-math libraries;
  no advisories on record. They parse numbers, not files.
- **replicad-opencascadejs 1.2.1** — the package has not published since 1.2.1; the
  wasm is only reachable from the STEP export worker. It parses attacker-supplied STEP
  geometry, which is the same trust model as the rest of the app (client-side only,
  inside a sandboxed wasm heap).
- **libarchive.js 2.0.2** — latest on npm, but its wasm embeds **libarchive 3.7.2** while
  upstream is at **3.8.11**. Public advisories fixed after 3.7.2 that touch readers this
  build exposes:
  - CVE-2024-37407 — ZIP central-directory name out-of-bounds read, fixed in 3.7.4.
  - CVE-2025-5914 — integer overflow → double free in the RAR parser, fixed in 3.8.0.
  - CVE-2026-4424 (RAR LZSS out-of-bounds read), CVE-2026-4426 (ISO allocation), and a
    zisofs heap overflow on 32-bit — fixed in the 3.8.x series (Ubuntu USN-8292-1,
    2026-05).

  Impact here is bounded: the wasm runs in a worker with no DOM, no network and no
  filesystem, so a memory-safety bug can corrupt the wasm heap, crash the worker, or
  leak bytes of the archive the user themselves opened — not read other files or run
  code on the host. It is still a real bug class for hostile customer archives, so the
  follow-up is queued: rebuild the wasm against libarchive 3.8.x (needs emscripten; the
  npm package is not maintained to that level). Until then **RAR and ISO are refused at
  the open step** (items 074 and 099, `REFUSED` in `www/archive.js`) before the worker or
  its wasm loads; the same guard catches a RAR or ISO nested inside a zip. ZIP, 7z, tar,
  xz, bzip2 and encrypted zip still go through the bundled reader.

## CSP and headers

`deploy/nginx.conf` is the single source of truth:

- Site-wide: `default-src 'none'` with a per-directive allowlist, `frame-ancestors
  'none'`, `object-src 'none'`, `base-uri 'none'`, `form-action 'none'`, plus `nosniff`,
  `Referrer-Policy: no-referrer`, a strict `Permissions-Policy`, and COOP/CORP.
- `'unsafe-eval'` exists in exactly one place: `location = /step-worker.js`, because the
  OpenCascade embind glue needs it. `test/vendor-integrity.test.js` asserts it appears
  nowhere else.
- `/noburf/` is the only location with a looser policy (`default-src 'self'`,
  `worker-src 'self' blob:`, COEP `credentialless`), because the solver build needs WebGPU,
  blob workers and SharedArrayBuffer.
- Only `GET`/`HEAD` are accepted anywhere; dotfiles are denied; `autoindex` is off.

## Adding or updating a dependency

1. Drop the upstream dist files and their LICENSE into a `www/vendor/<name>/` directory
   (or `www/vendor/` for a single file), with a short README stating version, licence,
   upstream package and the sha256 of each file.
2. Add every file to `www/vendor/manifest.json`.
3. Add a row to the table above and re-run the advisory check.
4. Check whether the library needs a new CSP directive; if it needs `'unsafe-eval'`, it
   must be isolated in its own worker/location as OpenCascade is.
5. `node --test test/vendor-integrity.test.js`.
