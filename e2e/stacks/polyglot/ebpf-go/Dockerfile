FROM golang:1.27-alpine AS build
WORKDIR /src
COPY go.mod main.go ./
RUN CGO_ENABLED=0 go build -o /ebpf-go .
FROM alpine:3.24
COPY --from=build /ebpf-go /ebpf-go
ENTRYPOINT ["/ebpf-go"]
