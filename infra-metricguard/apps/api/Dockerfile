# ============================================================================
# MetricGuard API — Multi-stage Dockerfile (ARM64/Graviton optimized)
# ============================================================================

# --- Build stage ---
FROM --platform=$BUILDPLATFORM golang:1.26.4-alpine AS builder

WORKDIR /src

# Cache dependency downloads
COPY go.mod go.sum ./
RUN go mod download

# Build the binary
COPY . .

ARG TARGETOS TARGETARCH
# MG_VERSION is the SaaS API semver (mirrors infra-metricguard/apps/api/VERSION).
# Threaded as -ldflags "-X main.Version=..." so /version returns a real
# string rather than the literal `dev` (H4 audit Issue 8). The release
# workflow .github/workflows/deploy-api.yml passes --build-arg MG_VERSION
# from the same VERSION file that derives the image tag, so /version and
# the image tag never disagree.
ARG MG_VERSION=dev
RUN CGO_ENABLED=0 GOOS=${TARGETOS} GOARCH=${TARGETARCH} \
    go build -ldflags="-s -w -X main.Version=${MG_VERSION}" -o /bin/metricguard-api ./cmd/server

# Audit batch rank=35 — one-shot label_name backfill binary. Lives in the
# same image so the Helm Job template can re-use the existing
# `image.repository:tag` instead of needing a second ECR repo + tag bump.
RUN CGO_ENABLED=0 GOOS=${TARGETOS} GOARCH=${TARGETARCH} \
    go build -ldflags="-s -w" -o /bin/metricguard-backfill-label-name ./cmd/backfill-label-name

# --- Runtime stage ---
FROM alpine:3.21

RUN apk add --no-cache ca-certificates tzdata && \
    addgroup -g 1000 -S mg && \
    adduser -u 1000 -S mg -G mg

COPY --from=builder /bin/metricguard-api /usr/local/bin/metricguard-api
COPY --from=builder /bin/metricguard-backfill-label-name /usr/local/bin/metricguard-backfill-label-name
COPY migrations/ /migrations/

USER mg:mg

EXPOSE 8080

ENTRYPOINT ["metricguard-api"]
