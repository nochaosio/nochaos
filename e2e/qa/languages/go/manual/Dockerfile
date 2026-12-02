FROM golang:1.27-alpine AS build
WORKDIR /src
COPY go.mod ./
COPY main.go .
RUN go mod tidy && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /app .

FROM alpine:3.24
COPY --from=build /app /app
ENTRYPOINT ["/app"]
