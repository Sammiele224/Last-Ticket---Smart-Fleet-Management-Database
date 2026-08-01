FROM nginx:1.27-alpine

# nginx config: serve the static dashboard and reverse-proxy /api to the backend.
COPY nginx.conf /etc/nginx/conf.d/default.conf

# Static dashboard files.
COPY static /usr/share/nginx/html

EXPOSE 80
