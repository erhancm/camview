# CAMView — rename, deploy on Unraid, then grow formats

Status: **approved direction, awaiting the app file**
Last updated: 2026-12-04

> **Blocking input:** `PADS_ASCII_Viewer.html` is not on this machine.
> `/home/erhan/Projects/PCB Viewer` is empty; a search of `~`, `/tmp`,
> Downloads/Desktop/Documents and `/mnt/user` on Tower found nothing.
> Everything below is ready to execute the moment the file is here.

---

## 0. The product in one line

A browser-only viewer for PCB interchange data — PADS ASCII today, ODB++ next,
Gerber later — that runs entirely on the visitor's machine. The server ships
files and nothing else.

---

## 1. Name and fixed values

**CAMView.** CAM is the industry's own word for this tool class (CAM350,
GerbView, ODB++ viewers) and it covers PADS ASCII, ODB++ and Gerber without
naming any of them. No format name in the title, ever.

| Thing | Value |
|---|---|
| Display name | CAMView |
| Repo | `erhan/camview` (private, Gitea) |
| Container / appdata | `camview` → `/mnt/user/appdata/camview` |
| LAN URL | `http://<lan-host>:8090` (8090 free; 8080/8081/8096/8099 taken) |
| Public URL | `https://camview.erhancm.com` — **verified unregistered**, zone is on Cloudflare |
| Served entry file | `index.html` |
| Project folder | rename `PCB Viewer` → `camview` at a session boundary |

Rename mechanics: `git mv PADS_ASCII_Viewer.html index.html` (history kept);
`grep -rn "PADS_ASCII\|PADS ASCII"` and remove every hardcoded occurrence
(title, `<h1>`, README, log prefix, download filename); rename folder, repo,
container and appdata path in one PR.

---

## 2. Security model — public, no login

The requirement is "anyone can open it, but a visitor can never make my server
do anything". That is achievable because **there is nothing to attack on the
server side**: no backend, no upload handler, no database, no sessions, no
cookies, no code path where user input reaches Tower.

### 2.1 What runs where

```
Visitor browser  ──HTTPS──▶  Cloudflare edge  ──tunnel──▶  cloudflared (Tower)
                                                              │ plain HTTP
                                                              ▼
                                                      nginx:alpine, read-only
                                                      serving 3–10 static files
```

- Parsing, rendering, zoom and file handling are 100% client-side. Files are
  opened with the File API and never leave the process.
- No `/upload`, no API, no server-side include, no CGI, no autoindex, no
  server-side template that could be fed a filename.
- nginx is the only process, runs unprivileged, and can only *read* its
  document root. A visitor sending a malicious request gets a 404 or a static
  file — that is the entire request surface.

### 2.2 Origin hardening

| Control | Value |
|---|---|
| Image | `nginxinc/nginx-unprivileged:alpine` (uid 101, listens 8080) |
| Mounts | `www/` read-only; config read-only; **no writable mount at all** |
| `read_only: true` + `tmpfs: /var/cache/nginx` | container filesystem immutable |
| `cap_drop: [ALL]`, `security_opt: [no-new-privileges:true]` | no privilege escalation |
| Exposed port | `8090` on the LAN; not port-forwarded on the router — reachable publicly **only** through the tunnel |
| Serving | `index.html` + assets; `try_files`; no directory listing |

### 2.3 Headers and CSP

Strict from day one — which is why the inline `<script>` in today's monolith
gets extracted into an external file in phase 2 (a mechanical split, not a
rewrite). Proposed policy:

```
default-src 'none';
script-src 'self';
style-src 'self';
img-src 'self' blob: data:;
worker-src 'self';
connect-src 'none';
base-uri 'none';
form-action 'none';
frame-ancestors 'none';
object-src 'none';
```

Plus `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`,
`Permissions-Policy: camera=(), microphone=(), geolocation=()`,
`Cross-Origin-Opener-Policy: same-origin`. HSTS comes from Cloudflare.

`connect-src 'none'` is the important one: the app cannot phone home, cannot
call an analytics endpoint, cannot exfiltrate a visitor's file even if someone
poisons the source.

### 2.4 Parsing hostile files

The files are untrusted input. Two defences, both free:

- **Parse in a Web Worker.** A worker has no DOM, no cookies, no storage
  access — a malformed or malicious file can at worst crash that worker, and
  the page reports "failed to parse" instead of executing anything.
- **Never `innerHTML` file-derived strings.** Layer names, net names and part
  numbers are set with `textContent`. Rendered geometry goes to canvas.
- **Size and time limits** in the worker (e.g. reject > 200 MB decompressed,
  cancel on timeout) so a zip bomb stalls a tab, not the server — which never
  sees the file anyway.

### 2.5 Zero third-party code

No CDN, no analytics, no fonts, no npm runtime dependencies. Gzip/deflate
unpacking uses the browser's native `DecompressionStream`, so ODB++ and Gerber
archives need **no library at all**. This removes the supply-chain risk and the
"a dependency got compromised" story, and it makes the CSP above possible.

### 2.6 Edge protections (no login involved)

- Cloudflare proxy on, TLS Full (strict irrelevant — tunnel), WAF managed rules
  on, Bot Fight Mode on, a rate limit on the hostname (e.g. 60 req/min/IP for
  HTML, generous for assets), and caching for static assets so repeat visits
  never reach Tower.
- Cloudflare **Access stays off** for this hostname — that is the explicit
  "everyone can open it" requirement.
- Origin (port 8090) is LAN-only; there is no public IP path to it. Attacking
  the site means attacking Cloudflare's edge or nginx's static file handler.

### 2.7 What a successful attack would actually get

| Scenario | Blast radius |
|---|---|
| Crafted HTTP request to nginx | 404; no dynamic endpoint exists |
| Path traversal attempt | nginx `try_files` + read-only root; nothing outside `www` is reachable |
| Malicious board file | that visitor's own tab; worker isolation + CSP + no `innerHTML` |
| Someone finds the LAN port | same static files; LAN-only, unchanged risk profile |
| Traffic flood | Cloudflare absorbs/caches; worst case is Tower bandwidth, rate limit caps it |
| Compromised dependency | impossible — there are none |

Nothing here can reach the Unraid host, other containers, appdata or the Gitea
runner.

---

## 3. Phase 1 — Audit the file (needs the file)

- Self-contained, or CDN scripts that must be vendored first?
- Which PADS ASCII sections are parsed — `*PART*`, `*NET*`, `*SIGNAL*`,
  `*ROUTE*`, `*DRILL*`, `*TEXT*`, `*MISC*` — and which are dropped?
- Renderer: SVG, Canvas 2D, WebGL or positioned DOM?
- Are layers/nets/refdes/units real concepts, or one flat primitive dump?
- LOC and size, plus a list of every inline `<script>`/`<style>` block (they
  must move to files for the CSP).

Output: `docs/AUDIT.md` + a go/no-go on splitting the parser immediately.

---

## 4. Phase 2 — Repo, rename, live on Unraid (first milestone)

```
index.html
app.js                   # extracted from the inline <script>
assets/styles.css
assets/fixtures/         # PADS ASCII sample, later ODB++/Gerber
deploy/docker-compose.yml
deploy/nginx.conf
.gitea/workflows/deploy.yml
docs/PLAN.md  docs/AUDIT.md  docs/FORMATS.md
README.md
```

**Compose** (shape, not final):

```yaml
services:
  camview:
    image: nginxinc/nginx-unprivileged:alpine
    container_name: camview
    ports: ["8090:8080"]
    volumes:
      - /mnt/user/appdata/camview/www:/usr/share/nginx/html:ro
      - /mnt/user/appdata/camview/nginx.conf:/etc/nginx/conf.d/default.conf:ro
    read_only: true
    tmpfs: ["/var/cache/nginx"]
    cap_drop: [ALL]
    security_opt: ["no-new-privileges:true"]
    restart: unless-stopped
    healthcheck:
      test: ["CMD", "wget", "-qO-", "http://127.0.0.1:8080/"]
      interval: 30s
```

**Deploy chain** — same pattern as KiCad-Library, which already works:
`push main → Gitea Actions (self-hosted runner, host Docker socket) → rsync
allowlist to /mnt/user/appdata/camview/www → docker compose up -d`, previous
`www` kept as `www.prev` for rollback.

**Public hostname** — the tunnel is **remotely managed** (token-only, no
`config.yml` on Tower), so this is a Cloudflare API/dashboard action, not a
file on the server:
1. Add public hostname `camview.erhancm.com` → `http://<lan-host>:8090`.
2. DNS record is created by the tunnel hostname step (proxied CNAME).
3. Confirm edge TLS and that the origin is unreachable from the internet
   except through the tunnel (`ss -ltn` shows 8090 on LAN; router has no
   forward for it).

A `cloudflare/api-token` exists in the DSH credential store; if its scope
covers tunnel config + DNS for `erhancm.com` I can do both via API, otherwise
it is one dashboard form and I will hand you the exact fields.

**Acceptance**
- `curl -I http://<lan-host>:8090` → 200 with the full header set.
- `https://camview.erhancm.com` → 200, valid cert, same bytes.
- DevTools Network: **zero** requests to any third-party host.
- CSP: no violations in console on load, file open, zoom.
- A real PADS ASCII file renders identically to opening it from disk.
- Container: `read_only` running, no writable paths, healthcheck green,
  survives `docker restart`.

---

## 5. Phase 3 — One scene model, format adapters

Parsers never draw. Each format produces the same scene; one renderer draws it.

```js
{
  format: "pads-ascii" | "odb++" | "gerber",
  units: "mm",
  layers: [{ id, name, type, color, visible }],
  shapes: [
    { layer, kind: "line"|"arc"|"polygon"|"region", points, width, polarity },
    { layer, kind: "pad", x, y, aperture, net, refdes }
  ],
  nets: [{ name, pins }],
  components: [{ refdes, x, y, rotation, side, part }]
}
```

- Detect by content, not extension: `*PADS-PCB*`/`*PADS-LAYOUT*` for PADS,
  `matrix/` tree for ODB++, `%`/`G04` for Gerber.
- Renderer: Canvas 2D batched per layer; WebGL only if measurements demand it.
- Native ES modules served by nginx (no bundler). `file://` double-click stops
  working — acceptable, the container is the distribution.
- Parser runs in the worker from §2.4; renderer stays on the main thread.

```
src/formats/{registry,pads-ascii,odb,gerber,excellon}.js
src/scene/{model,bounds,units}.js
src/render/{canvas,style}.js
src/ui/{toolbar,layers,inspector,filedrop}.js
src/worker/parse-worker.js
```

---

## 6. Phase 4 — ODB++

ODB++ is a directory tree, usually shipped as `.tgz`:

- Archive input via native `DecompressionStream('gzip')`; unpacked-folder input
  via `<input webkitdirectory>` on Chromium (Firefox: archive only).
- Parse `matrix/matrix` (layer order/types), `misc/info` (units),
  `steps/<step>/layers/<layer>/features` (`L`, `A`, `P`, `S`, `R`, `T`
  records), layer `profile`, `.attr` files, and `eda/data` for nets/components.
- Acceptance: known board opens with correct stack and units; side-by-side
  against a reference viewer at the same zoom shows no missing layer, no
  mirrored step, matching drill.

---

## 7. Phase 5 — Gerber (+ Excellon)

The fidelity-sensitive phase.

- **RS-274X**: `%FS`, `%MO`, `%AD` apertures (`C/R/O/P` + `%AM` macros),
  `D01/D02/D03`, `G01/G02/G03`, `G36/G37` regions, `%LP` polarity, `%SR`
  repeats, `%AB` blocks.
- **X2 attributes** (`%TF/%TA/%TO/%TD`) — the basis for net/refdes overlays.
- **Packages**: `.zip` of layers, `.gbrjob` JSON for layer mapping.
- **Excellon**: `M48` header, units, tool table, coordinate suppression, slots.
- **Layer typing** by extension with the job file taking precedence.
- **Method**: render the same board here and in a reference (KiCad gerbview or
  the fab's viewer), same zoom, screenshots side by side. Evidence, not
  "matches exactly".
- **Performance**: 100k+ objects on big panels; batch paths per layer, measure
  before optimizing.

---

## 8. Phase 6 — Polish

- Footer shows the deployed git short SHA (injected at deploy time) — "which
  build is live?" has an answer.
- Visible one-line promise: *"Files are processed in your browser and never
  uploaded."* It is true, it is the security story, and it is good UX.
- Optional uptime check on the public URL; access-log rotation; `www.prev`
  rollback documented in the README.

---

## 9. Effort

| Phase | Deliverable | Est. |
|---|---|---|
| 1 | Audit note | ~1 h (needs file) |
| 2 | Public at `camview.erhancm.com`, hardened | ~1 day |
| 3 | Scene model + worker + PADS port | ~1–2 days |
| 4 | ODB++ | ~1–3 days |
| 5 | Gerber + Excellon | ~3–5 days |
| 6 | Polish | ~half day |

Phase 2 is the milestone that changes everything: a file on your laptop becomes
a public URL, and later phases are redeploys.

## 10. Risks

- **The app file is missing** — phase 1+ cannot start without it.
- **Inline script in the monolith** — must be extracted before the strict CSP
  ships; if that proves invasive, ship with a hash-based CSP temporarily.
- **Public means public** — no login, so the page is discoverable; the design
  assumes visitors are untrusted. Keep the "no upload" invariant or the whole
  model collapses.
- **Gerber fidelity** — the long pole; budget comparison time, not just coding.
- **ODB++ on Firefox** — archive-only; acceptable?
- **Folder rename** — changes the session working directory; do it deliberately.

## 11. Decisions still open

1. Where is `PADS_ASCII_Viewer.html`? (only true blocker)
2. Keep `camview.erhancm.com` as the public hostname? (verified available)
3. Should the site be excluded from search engines, or is discoverable fine?
