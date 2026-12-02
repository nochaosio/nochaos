FROM golang:1.27-alpine AS build
WORKDIR /src
COPY main.go .
RUN go mod init qa/ebpf && CGO_ENABLED=0 go build -o /app .
FROM alpine:3.24
COPY --from=build /app /app
ENTRYPOINT ["/app"]
