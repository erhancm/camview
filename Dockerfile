# Stage 1: build the bundled NobuRF 3D solver workbench (AGPL-3.0) as static files.
# Its source lives in third_party/noburf (git submodule), pinned in .gitmodules.
FROM node:24-alpine AS noburf
WORKDIR /src
COPY third_party/noburf/package.json third_party/noburf/package-lock.json ./
RUN NODE_ENV=development npm ci --no-audit --no-fund
COPY third_party/noburf/ ./
RUN NODE_ENV=development npx vite build --base /noburf/ --outDir /out \
 && rm -f /out/index.html /out/race.html /out/selftest.html /out/codesign.html /out/fem-large.html /out/live.html \
 && mv /out/workbench.html /out/index.html

FROM nginxinc/nginx-unprivileged:alpine

# Static files only. No build step, no runtime dependencies, no writable paths.
# The base image runs as uid 101; the deploy step normalizes source permissions
# (see .gitea/workflows/deploy.yml) so COPY lands with modes nginx can read.
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY www/ /usr/share/nginx/html/
COPY --from=noburf /out/ /usr/share/nginx/html/noburf/
# AGPL-3.0: ship the solver's licence and written offer/source pointer with it.
COPY third_party/noburf/LICENSE /usr/share/nginx/html/noburf/LICENSE
COPY third_party/noburf/third-party-licenses.md /usr/share/nginx/html/noburf/third-party-licenses.md

EXPOSE 8080
