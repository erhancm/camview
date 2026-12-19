# Stage 1: build the bundled NobuRF 3D solver workbench (AGPL-3.0) as static files.
# Its source lives in third_party/noburf (git submodule), pinned in .gitmodules.
FROM node:24-alpine AS noburf
WORKDIR /src
COPY third_party/noburf/package.json third_party/noburf/package-lock.json ./
# Install telemetry is off: @openuidev/lang-core's postinstall otherwise POSTs a
# pseudonymous payload to a third-party endpoint from the build host. DO_NOT_TRACK
# is the cross-tool convention, OPENUI_TELEMETRY_DISABLED the package's own flag.
RUN NODE_ENV=development OPENUI_TELEMETRY_DISABLED=1 DO_NOT_TRACK=1 npm ci --no-audit --no-fund
COPY third_party/noburf/ ./
# CAMView's headless solver bridge page (kept here so the submodule stays a clean upstream checkout).
COPY deploy/noburf-bridge/camview.html ./camview.html
COPY deploy/noburf-bridge/camview_solver.ts ./src/workbench/camview_solver.ts
COPY deploy/noburf-bridge/camview.vite.config.ts ./camview.vite.config.ts
RUN NODE_ENV=development npx vite build --base /noburf/ --outDir /out \
 && NODE_ENV=development npx vite build --config camview.vite.config.ts \
 && rm -f /out/index.html /out/race.html /out/selftest.html /out/codesign.html /out/fem-large.html /out/live.html \
 && mv /out/workbench.html /out/index.html

FROM nginxinc/nginx-unprivileged:alpine

# Static files only. No build step, no runtime dependencies, no writable paths.
# The base image runs as uid 101; the deploy step normalizes source permissions
# (see .gitea/workflows/deploy.yml) so COPY lands with modes nginx can read.
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY deploy/nginx-security-headers.conf /etc/nginx/conf.d/security-headers.inc
COPY www/ /usr/share/nginx/html/
COPY --from=noburf /out/ /usr/share/nginx/html/noburf/
# AGPL-3.0: ship the solver's licence and written offer/source pointer with it.
COPY third_party/noburf/LICENSE /usr/share/nginx/html/noburf/LICENSE

EXPOSE 8080
