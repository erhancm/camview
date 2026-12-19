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

Last reviewed: **2026-12-19 04:05 UTC** (item 252 sweep) — re-queried npm `/latest` and the
OSV API: 0 advisories for all 149 unique packages (the five shipped libraries — three
0.187.0, earcut 2.2.4, replicad-opencascadejs 1.2.1, libarchive.js 2.0.2, clipper-lib
6.4.2 — plus the 145 lockfile packages of `third_party/noburf/package-lock.json`). Four of
the five shipped libraries are the current npm release; earcut stays on 2.2.4 by choice.
Live headers on camview.erhancm.com still matched `deploy/nginx.conf` for `/`, `/noburf/`,
`/step-worker.js` and `/.well-known/security.txt`; `/vendor/`, `/.git/HEAD`, `/.env` and
`/.well-known/../.env` are 403, encoded traversal (`/..%2f..%2fetc/passwd`,
`/assets/..%2f..%2fapp.js`, `/noburf/..%2f..%2fetc/passwd`) and null-byte names are 400,
`/%2e%2e/%2e%2e/etc/passwd` and `//evil.com/` fall back to `index.html`, TRACE is 405,
OPTIONS/POST/PUT/DELETE/PATCH are 403/405. security.txt is present with a future Expires
date. Secret scan, vendor integrity and security.txt suites 19/19; full suite 1226/1226
pass. Newest code since the 247 pass (items 248–251: `sim-3d-stale.js`, `app-sim-3d.js`,
`app-sim-studio.js`, `sim-run-queue.js`, `dialog-focus.js`, `app-layers.js`, `app-panel.js`)
was reviewed: the new banner and queue messages use `textContent`, dialog focus containment
only toggles attributes, and no new `eval`, `new Function`, network call or archive entry
was added. Hardening this pass: `/assets/` and `/.well-known/security.txt` now state
`limit_except GET HEAD { deny all; }` explicitly (they relied on nginx's default 405), and
`test/vendor-integrity.test.js` pins the GET/HEAD-only rule for every file-serving location.

- **three.js 0.187.0** — current npm release, 0 advisories; rendering only.
- **earcut 2.2.4, clipper 6.4.2** — 0 advisories. Clipper is current; earcut's current
  release is 3.2.5 (major ESM repackaging, no security motivation), so the classic
  script stays. Both parse numbers, not files.
- **replicad-opencascadejs 1.2.1** — current release, 0 advisories; only loaded by the
  STEP export worker (client-side wasm parsing attacker-supplied geometry).
- **libarchive.js 2.0.2** — current release, 0 OSV advisories, but its wasm embeds
  **libarchive 3.7.2** while upstream is **3.8.11** (2026-10-30). Advisories fixed
  after 3.7.2 touching exposed readers: CVE-2024-37407 (ZIP name OOB read, 3.7.4);
  CVE-2025-5914 (RAR double free, 3.8.0); CVE-2026-4424 (RAR LZSS OOB read),
  CVE-2026-4426 (ISO allocation) and a 32-bit zisofs overflow (3.8.x, USN-8292-1,
  2026-05). Impact is bounded — the wasm worker has no DOM, network or filesystem, so
  bugs corrupt only its heap — but rebuilding against 3.8.x is queued (needs
  emscripten). Until then **RAR and ISO are refused before the worker/wasm loads**
  (`REFUSED` in `www/archive.js`, items 074/099), including nested archives. ZIP, 7z,
  tar, xz, bzip2 and encrypted zip still use the bundled reader.

## CSP and headers

`deploy/nginx.conf` is the single source of truth:

- Site-wide: `default-src 'none'` with a per-directive allowlist, `frame-ancestors
  'none'`, `object-src 'none'`, `base-uri 'none'`, `form-action 'none'`, plus `nosniff`,
  `Referrer-Policy: no-referrer`, a strict `Permissions-Policy`, and COOP/CORP.
- `Permissions-Policy` also denies `serial`, `bluetooth`, `midi`, `display-capture`,
  `clipboard-read`, `clipboard-write`, `screen-wake-lock`; fullscreen and WebHID
  (SpaceMouse) stay available.
- `frame-src 'self'` is needed for the hidden 3D solver bridge iframe
  (`app-sim-3d.js` → `/noburf/camview.html`); `/noburf/` allows `frame-ancestors 'self'`.
- `'unsafe-eval'` exists in exactly one place: `location = /step-worker.js`, because the
  OpenCascade embind glue needs it. `test/vendor-integrity.test.js` asserts it appears
  nowhere else.
- `/noburf/` is the only location with a looser policy (`default-src 'self'`,
  `worker-src 'self' blob:`, COEP `credentialless`), because the solver build needs WebGPU,
  blob workers and SharedArrayBuffer. Since `add_header` replaces server-level headers, it
  repeats them all — `Cross-Origin-Resource-Policy: same-origin` was missing until
  2026-12-17 and is now pinned by test.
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
