FROM golang:1.27-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY main.go .
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /go-pricing .

FROM alpine:3.24
COPY --from=build /go-pricing /go-pricing
ENTRYPOINT ["/go-pricing"]
