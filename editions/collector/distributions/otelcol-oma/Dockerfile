# Build context: the repository root, so the components of this repository
# are compiled from the same commit as the distribution.
FROM golang:1.27.4-alpine AS build
WORKDIR /src
COPY internal/tools/go.mod internal/tools/go.sum internal/tools/
RUN --mount=type=cache,target=/root/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    go -C internal/tools build -o /usr/local/bin/builder go.opentelemetry.io/collector/cmd/builder
COPY processor/ processor/
COPY extension/ extension/
COPY distributions/otelcol-oma/manifest.yaml distributions/otelcol-oma/
WORKDIR /src/distributions/otelcol-oma
RUN --mount=type=cache,target=/root/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 builder --config manifest.yaml --ldflags="-s -w"

FROM alpine:3.23
RUN apk add --no-cache ca-certificates && adduser -D -u 10001 otel
COPY --from=build /src/distributions/otelcol-oma/_build/otelcol-oma /usr/local/bin/otelcol-oma
USER 10001
EXPOSE 4317 4318 13133
ENTRYPOINT ["otelcol-oma"]
CMD ["--config=/etc/otelcol-oma/basic.yaml"]
