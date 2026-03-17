# ============================================================================
# MetricGuard API — Multi-stage Dockerfile (ARM64/Graviton optimized)
# ============================================================================

# --- Build stage ---
FROM --platform=$BUILDPLATFORM golang:1.24-alpine AS builder

WORKDIR /src

# Cache dependency downloads
COPY go.mod go.sum ./
RUN go mod download

# Build the binary
COPY . .

ARG TARGETOS TARGETARCH
RUN CGO_ENABLED=0 GOOS=${TARGETOS} GOARCH=${TARGETARCH} \
    go build -ldflags="-s -w" -o /bin/metricguard-api ./cmd/server

# --- Runtime stage ---
FROM alpine:3.21

RUN apk add --no-cache ca-certificates tzdata && \
    addgroup -g 1000 -S mg && \
    adduser -u 1000 -S mg -G mg

COPY --from=builder /bin/metricguard-api /usr/local/bin/metricguard-api
COPY migrations/ /migrations/

USER mg:mg

EXPOSE 8080

ENTRYPOINT ["metricguard-api"]
