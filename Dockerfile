# ════════════════════════════════════════════════════════════════════════════
# MetricGuard Dockerfile
# ════════════════════════════════════════════════════════════════════════════
#
# Multi-stage build for a minimal, secure GitHub Action container.
#
# Stage 1 (builder): Installs Python dependencies into a virtual environment.
# Stage 2 (runtime): Copies only the venv and source into a minimal Alpine image.
#
# Security hardening:
#   - Non-root user (appuser) for runtime execution.
#   - No build tools or compilers in the final image.
#   - Minimal Alpine base minimizes attack surface.
#
# Image size: ~300MB (Python 3.11-alpine + pydantic + pyyaml + semgrep).
# ════════════════════════════════════════════════════════════════════════════

# ── Stage 1: Builder ─────────────────────────────────────────────────────────
FROM python:3.11-alpine AS builder

# Install system build dependencies (needed for pydantic Rust extension)
# These are NOT copied to the final image.
RUN apk add --no-cache \
    gcc \
    musl-dev \
    python3-dev \
    libffi-dev

# Create a virtual environment for clean isolation
RUN python -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"

# Copy and install dependencies first (Docker layer cache optimization)
COPY requirements.txt /tmp/requirements.txt
RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir -r /tmp/requirements.txt && \
    pip install --no-cache-dir semgrep>=1.60.0

# ── Stage 2: Runtime ─────────────────────────────────────────────────────────
FROM python:3.11-alpine AS runtime

ARG MG_VERSION=dev

# Metadata labels (OCI standard)
LABEL org.opencontainers.image.title="MetricGuard"
LABEL org.opencontainers.image.description="Shift-Left FinOps static analysis for cardinality explosion prevention"
LABEL org.opencontainers.image.version="${MG_VERSION}"
LABEL org.opencontainers.image.source="https://github.com/Yossi-Cohen19/MetricGuard"
LABEL org.opencontainers.image.licenses="MIT"

# Runtime-only system packages
# git: required for differential scanning (--diff flag)
# jq: parses scan output to populate GitHub Action outputs
RUN apk add --no-cache git jq

# Create a non-root user for security
RUN addgroup -S appgroup && adduser -S appuser -G appgroup

# Copy the virtual environment from builder
COPY --from=builder /opt/venv /opt/venv

# Copy the MetricGuard package source
COPY metricguard/ /app/metricguard/
COPY pyproject.toml /app/
COPY README.md /app/

# Install MetricGuard itself (editable-style, using the venv)
WORKDIR /app
ENV PATH="/opt/venv/bin:$PATH" \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH="/app"

RUN pip install --no-cache-dir -e /app

# Switch to non-root user
USER appuser

# Default working directory maps to the GitHub Actions workspace
WORKDIR /github/workspace

# Health check — verifies the CLI is importable and runnable
HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
    CMD metricguard --version || exit 1

# Entrypoint: invoke MetricGuard CLI directly
ENTRYPOINT ["metricguard"]
CMD ["--help"]
