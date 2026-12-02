FROM golang:1.24 AS b
WORKDIR /src
COPY . .
RUN CGO_ENABLED=0 go build -o /pricing .
FROM gcr.io/distroless/static-debian12
COPY --from=b /pricing /app/pricing
ENTRYPOINT ["/app/pricing"]
