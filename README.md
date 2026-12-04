# CAMView

Browser-based viewer for PCB fabrication and layout data. Open a file, get a
board.

- **PADS ASCII** layouts (`.asc`, optionally with the schematic/netlist `.asc`)
- **ODB++** archives (`tgz`/`tar`/`zip`) or extracted folders
- Two designs can be overlaid for comparison; a PADS layout plus its ODB++
  export shows the copper exactly as fabricated
- Testpoint comparison report (HTML/CSV) with bed-of-nails mirroring

Gerber is planned, not implemented yet.

## Privacy and security

Files are read with the browser's File API and parsed in the page. **Nothing is
uploaded.** The server is a read-only static file server: no backend, no upload
endpoint, no database, no sessions, no cookies, and no third-party requests
(the CSP sets `connect-src 'none'`).

## Deploy

Push to `main`. Gitea Actions on the Unraid runner builds the image and replaces
the container:

```
docker compose up -d --build
```

Live at <https://camview.erhancm.com> (public, no login) and `http://<lan-host>:8090` on the LAN.

## Local development

The app is three static files and needs no build step:

```
python3 -m http.server 8999 -d www
```

Then open <http://127.0.0.1:8999/>. Note that `file://` will not work: ES
modules and the service are served over HTTP, and the CSP assumes an origin.

## Layout

| Path | Purpose |
|---|---|
| `www/index.html` | app shell and UI |
| `www/app.js` | parser, model, renderer, UI logic |
| `www/assets/styles.css` | styles |
| `deploy/nginx.conf` | static config, security headers, CSP |
| `Dockerfile` | image: nginx-unprivileged + the three files |
| `docker-compose.yml` | runtime hardening (read-only, no caps) |
| `.gitea/workflows/deploy.yml` | build → replace → health check |

## History

Originally written as `PADS_ASCII_Viewer.html`; renamed and split into
`index.html` + `app.js` + `styles.css` so the strict CSP (`script-src 'self'`,
no inline script) can be enforced.
