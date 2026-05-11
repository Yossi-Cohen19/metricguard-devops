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

# S65 Cluster D Issue 5: install all production deps (pydantic, PyYAML,
# cryptography) + the [semgrep] extra from pyproject.toml — single source
# of truth, so the `semgrep<1.158.0` cap from
# feedback_semgrep_version_pin.md reaches the build automatically.
# requirements.txt is now a deprecation stub; pyproject.toml owns dep
# resolution.
#
# A tiny stub `metricguard/__init__.py` lets pip's wheel-build pass
# succeed without copying the full source into the builder (preserves
# layer caching). The runtime stage replaces the stub with the real
# source via `pip install -e /app` at line ~74.
RUN mkdir -p /tmp/mg-build/metricguard && \
    touch /tmp/mg-build/metricguard/__init__.py
COPY pyproject.toml /tmp/mg-build/pyproject.toml
COPY README.md /tmp/mg-build/README.md
RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir '/tmp/mg-build/.[semgrep]'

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

# R912 S7 / E1 Issue 1 — engage the production build-time gate.
# Rewrites metricguard/core/_build_info.py so that:
#   - license.validate_license refuses MG_FORCE_ENTERPRISE in this image
#   - license._resolve_public_key_pem refuses MG_JWT_PUBLIC_KEY_PEM in this image
#   - cli.run_scan refuses to honour MG_FORCE_ENTERPRISE in this image
# Source distributions keep the False default so the test suite + EC2
# benchmarks + local dev still work. The strip is a one-line sed because
# _build_info.py keeps the constant assignment on one line for exactly
# this reason. Sprint 27 (F1) extends this strip step in the release
# workflow alongside the JDK/.NET/Node installs.
RUN sed -i 's/IS_PRODUCTION_BUILD = False/IS_PRODUCTION_BUILD = True/' \
    /app/metricguard/core/_build_info.py \
    && grep -q 'IS_PRODUCTION_BUILD = True' /app/metricguard/core/_build_info.py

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
