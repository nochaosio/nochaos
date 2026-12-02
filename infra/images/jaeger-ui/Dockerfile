# Jaeger UI static assets behind nginx, querying VictoriaTraces' Jaeger API
# (docs/architecture.md#signals-and-stores). Served under /jaeger/ because the
# portal BFF proxies that path. Pinned to v1.x: Jaeger UI 2.x calls /api/v3,
# which VictoriaTraces does not serve yet.
# Always the light theme: without a stored choice Jaeger UI follows the
# system's dark mode, and its dark theme (1.76) only darkens the form
# controls, leaving the pages white. The script runs before the app reads
# jaeger-ui-theme.
FROM alpine:3.24 AS assets
ARG JAEGER_UI_VERSION=v1.76.0
RUN wget -qO- https://github.com/jaegertracing/jaeger-ui/releases/download/${JAEGER_UI_VERSION}/assets.tar.gz | tar xz \
 && mkdir -p /srv && mv packages/jaeger-ui/build /srv/jaeger \
 && sed -i 's#<base href="/" data-inject-target="BASE_URL" />#<base href="/jaeger/" data-inject-target="BASE_URL" />#' /srv/jaeger/index.html \
 && grep -q 'base href="/jaeger/"' /srv/jaeger/index.html \
 && sed -i 's#<base href="/jaeger/" data-inject-target="BASE_URL" />#&<script>try{localStorage.setItem("jaeger-ui-theme","light")}catch(e){}</script>#' /srv/jaeger/index.html \
 && grep -q 'jaeger-ui-theme","light"' /srv/jaeger/index.html

FROM nginxinc/nginx-unprivileged:1.31-alpine
# Security fixes of the base image's packages since it was published; then
# back to the unprivileged user the base image runs as.
USER root
RUN apk upgrade --no-cache
USER 101
COPY --from=assets /srv/jaeger /srv/jaeger
COPY default.conf /etc/nginx/conf.d/default.conf
# Already the base image's user (nginx, uid 101): stated so scanners and
# runAsNonRoot see a numeric non-root user. It listens on 8080, not 80.
USER 101
