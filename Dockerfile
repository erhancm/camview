FROM nginxinc/nginx-unprivileged:alpine

# Static files only. No build step, no runtime dependencies, no writable paths.
# The base image runs as uid 101; the deploy step normalizes source permissions
# (see .gitea/workflows/deploy.yml) so COPY lands with modes nginx can read.
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY www/ /usr/share/nginx/html/

EXPOSE 8080
