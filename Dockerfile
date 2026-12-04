FROM nginxinc/nginx-unprivileged:alpine

# Static files only. No build step, no runtime dependencies, no writable paths.
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY www/ /usr/share/nginx/html/

EXPOSE 8080
