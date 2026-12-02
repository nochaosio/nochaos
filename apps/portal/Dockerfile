# Built from the apps/ context (infra/images/builds.yaml,
# dev/compose.yaml): the portal also serves the browser SDK at /sdk/nochaos.js,
# built from apps/sdk-browser in a first stage.
FROM node:26-alpine AS sdk
WORKDIR /sdk
COPY sdk-browser/package.json sdk-browser/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY sdk-browser/ .
RUN npm run build

FROM node:26-alpine AS build
WORKDIR /app
COPY portal/package.json portal/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY portal/ .
COPY --from=sdk /sdk/dist/nochaos.iife.js public/sdk/nochaos.js
COPY --from=sdk /sdk/dist/nochaos.iife.js.map public/sdk/nochaos.js.map
RUN npm run build

FROM nginxinc/nginx-unprivileged:1.31-alpine
# Security fixes of the base image's packages since it was published; then
# back to the unprivileged user the base image runs as.
USER root
RUN apk upgrade --no-cache
USER 101
COPY portal/nginx.conf /etc/nginx/conf.d/default.conf
COPY portal/security-headers.conf /etc/nginx/security-headers.conf
COPY --from=build /app/dist /usr/share/nginx/html
# Already the base image's user (nginx, uid 101): stated so scanners and
# runAsNonRoot see a numeric non-root user. It listens on 8080, not 80.
USER 101
