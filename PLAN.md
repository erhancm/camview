# CAMView — as built

Status: **live** (2026-12-04)
LAN: <http://<lan-host>:8090> · Public: <https://camview.erhancm.com>

---

## What shipped

### 1. Rename and split

`PADS_ASCII_Viewer.html` (3,435 lines, fully self-contained) became:

| Before | After |
|---|---|
| one HTML file with 2 inline `<script>` blocks and 1 inline `<style>` | `www/index.html` + `www/app.js` + `www/assets/styles.css` |
| title "PADS ASCII Viewer" | "CAMView — PCB fabrication data viewer" |

The split is mechanical: the script was moved verbatim into `app.js` (186 KB) and
the stylesheet into `assets/styles.css` (12 KB). That makes the strict CSP
possible — `script-src 'self'` with no `unsafe-inline`, no `eval`, no CDN.

Verified: `node --check` passes, and a headless Chromium run reports zero
uncaught errors and zero CSP violations, with the app fully initialized
(canvas sized by `resize()`).

### 2. Static-only, hardened deploy

- Image: `nginxinc/nginx-unprivileged:alpine`, files baked in at build time.
  No host mount, no appdata checkout, no writable filesystem.
- Runtime: `read_only: true`, `tmpfs: /tmp` + `/var/cache/nginx`,
  `cap_drop: ALL`, `no-new-privileges`, healthcheck, `restart: unless-stopped`.
- nginx: GET/HEAD only (everything else 403/405), no autoindex, dotfiles
  denied, `server_tokens off`, unknown paths fall back to `index.html`.
- Headers: CSP (see `deploy/nginx.conf`), `nosniff`, `Referrer-Policy:
  no-referrer`, `Permissions-Policy`, COOP/CORP.
- CSP note: `style-src` allows inline because the app injects small `<style>`
  blocks into generated panels; `script-src` stays strict, which is the part
  that matters for a file parser.

### 3. Public exposure

- Cloudflare tunnel `unraid`: hostname `camview.erhancm.com` →
  `http://<lan-host>:8090` (added before the catch-all, 32 rules total,
  existing rules untouched).
- Proxied CNAME → `<tunnel-id>.cfargotunnel.com`.
- **No Access policy**: anyone can open it, as requested. There is no login.
- The origin port is not port-forwarded; the only public path is the tunnel.

### 4. Evidence

| Check | Result |
|---|---|
| `curl -I https://camview.erhancm.com/` | `HTTP/2 200`, `server: cloudflare`, CSP present |
| Container | `Up (healthy)` |
| Headless Chromium via the public URL | app boots, 0 CSP violations, 0 uncaught errors, 0 third-party requests |
| `POST /` | 403 |
| `GET /.git/config` | 403 |
| Traversal path | app fallback (no file leakage) |

---

## What remains

### A. Gitea repo (blocked on permissions)

The deploy workflow is written and committed (`.gitea/workflows/deploy.yml`:
build → replace container → wait for healthy), but the repo does not exist yet:

- `POST /user/repos` needs `write:user`; the stored token has only
  `write:repository` → 403.
- Push-to-create is disabled on the instance → 403.

Needed: create an **empty** private repo `erhan/camview` (no README, no
.gitignore). Then:

```
git -c credential.helper=store push -u origin main
```

and every later push to `main` deploys itself. Until then the site is up, but
deploys are manual.

### B. Formats

- The app already parses **PADS ASCII** (layout + schematic) and **ODB++**
  (tgz/tar/zip and extracted folders, own untar). Gerber is the only target
  format missing — 0 references in the source.
- Gerber plan is unchanged: RS-274X + X2 attributes, Excellon, layer typing by
  extension, fidelity compared side by side against a reference viewer.
- Optional architecture work (worker isolation, scene-model adapter layer) is
  only worth doing when Gerber lands; the current monolith is 3.4k lines and
  works.

### C. Operations

- Rename the local folder `PCB Viewer` → `camview` at a session boundary
  (the repo path is unaffected; only the working directory changes).
- Optional: rate limiting at Cloudflare, `noindex`, uptime check.
- Rollback: `docker compose up -d` with the previous image tag, or rebuild from
  a known commit.

---

## Security model (unchanged, now enforced)

Files are opened with the File API and parsed in the browser. Nothing is
uploaded. The server serves three static files and cannot be made to do
anything else: no backend, no upload endpoint, no database, no sessions, no
cookies, no server-side code execution. `connect-src 'none'` means the page
cannot exfiltrate a visitor's file even if the source were tampered with.

Residual risks: bandwidth (Cloudflare-cached) and a malicious file hanging the
visitor's own tab. Neither reaches Tower.
