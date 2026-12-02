# docs.nochaos.io: static pages built by build.mjs, served by unprivileged
# nginx on :8080 (same base image as the platform's portal).
FROM node:26-alpine AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY build.mjs ./
COPY theme/ theme/
COPY content/ content/
RUN node build.mjs --check
# The image tag (scripts/image-tag.sh), so a deploy can be verified from outside.
ARG VERSION=dev
RUN echo "$VERSION" > dist/version.txt

FROM nginxinc/nginx-unprivileged:1.31-alpine
# Security fixes of the base image's packages since it was published; then
# back to the unprivileged user the base image runs as.
USER root
RUN apk upgrade --no-cache
USER 101
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY security-headers.conf /etc/nginx/security-headers.conf
COPY --from=build /src/dist /usr/share/nginx/html
