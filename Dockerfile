# ────────────────────────────────────────────────────────────────────────────
# MetricGuard scanner image
# ────────────────────────────────────────────────────────────────────────────
# Multi-stage build that ships every SSA + DFA engine the licensing tier
# promises (5 SSA: Python in-process / Go / Java JDT / C# Roslyn / TS Compiler
# API; 14 tree-sitter wired DFAs + 8 native-parser DFAs).
#
# Stages:
#   1. go-builder  — golang:1.27-bookworm builds mg-go-ssa for $TARGETARCH.
#   2. cs-builder  — dotnet/sdk:10.0 publishes mg-cs-ssa self-contained
#                    (Roslyn assemblies bundled, no .NET runtime needed
#                    in the runtime stage).
#   3. py-builder  — installs the metricguard [pro] extra (semgrep cap
#                    <1.158.0 + the tree-sitter runtime and 16 grammar
#                    wheels: 14 from [deep_scan] plus tree-sitter-go and
#                    tree-sitter-hcl from the core dependencies; + rich)
#                    into /opt/venv via pip. pyproject.toml is the list.
#   4. ts-builder  — node:20-slim runs `npm ci --omit=dev` against the TS
#                    engine's package-lock.json so the runtime image
#                    carries node_modules/typescript (~80 MB). The TS SSA
#                    bridge `require("typescript")` in mg-ts-taint.js,
#                    so without this stage the engine crashes on every
#                    invocation and silently emits zero findings — bug_007
#                    from /ultrareview on PR #13.
#   5. runtime     — python:3.11-slim-bookworm with git, jq, ca-certificates,
#                    openjdk-21-jre (Java SSA), nodejs (TS SSA), the venv,
#                    the metricguard source, and the three builder-produced
#                    artefacts. MG_FORCE_ENTERPRISE strip is applied here.
#
# Approximate image size: ~980 MB (Python ~80 / venv with semgrep + tree-sitter
# ~350 / openjdk-21-jre ~110 / nodejs ~85 / mg-cs-ssa self-contained ~250 /
# node_modules/typescript ~80 / mg-java-ssa.jar + mg-ts-taint.js + mg-go-ssa
# ~25). Re-measure with
# `docker image inspect <tag> --format '{{.Size}}' | numfmt --to=iec` after
# build. Trade-off vs. the ~300 MB Semgrep-only image: the shipped image now
# actually delivers the engines CLAUDE.md promises.
#
# The source tree contains the MG_FORCE_ENTERPRISE strip logic
# (metricguard/core/_build_info.py + three read sites). The runtime stage
# wires the actual sed rewrite into the shipped image so the env var is
# refused in the shipped image while staying live for dev + EC2 + CI.

ARG TARGETARCH=
# MG_VERSION is the source-of-truth scanner version (mirrors pyproject.toml
# [project].version). Threaded through every builder stage so the Go SSA
# binary's `var Version = "dev"` (main.go:5679) is replaced via
# `-ldflags "-X main.Version=..."`. Without this, `mg-go-ssa --version`
# self-identifies as `dev` and the CLI aggregator ships `dev` to customers.
ARG MG_VERSION=dev
# MG_ENGINE_COMMIT carries the short git SHA into the runtime image so
# baselines / SARIF / JSON envelopes report a real commit instead of
# "unknown". Empty string is the
# "not stamped" sentinel that makes _build_info.get_engine_commit fall
# back to runtime `git rev-parse` for editable installs.
ARG MG_ENGINE_COMMIT=

# ── Stage 1: Go builder ─────────────────────────────────────────────────────
FROM golang:1.27-bookworm AS go-builder
ARG TARGETARCH
ARG MG_VERSION
WORKDIR /src
COPY metricguard/scanners/deep_scan/go/analyzer/go.mod metricguard/scanners/deep_scan/go/analyzer/go.sum ./
RUN go mod download
COPY metricguard/scanners/deep_scan/go/analyzer/ ./
# CGO_ENABLED=0 → static binary. GOARCH honours buildx's per-platform fork
# via TARGETARCH; for plain `docker build` it falls back to the build host's
# architecture (so a developer running `docker build` on M-series gets an
# arm64 image and on a c7g GH runner gets the right arch automatically).
# -X main.Version stamps the build-time version into mg-go-ssa so
# `--version` returns a real string rather than the literal `dev`.
RUN GOOS=linux \
    GOARCH=${TARGETARCH:-$(dpkg --print-architecture)} \
    CGO_ENABLED=0 \
    go build -trimpath -ldflags="-s -w -X main.Version=${MG_VERSION}" -o /out/mg-go-ssa .

# ── Stage 2: .NET builder ───────────────────────────────────────────────────
FROM mcr.microsoft.com/dotnet/sdk:10.0 AS cs-builder
ARG TARGETARCH
WORKDIR /src
COPY metricguard/scanners/deep_scan/csharp/ ./
# .NET RID translation: dpkg amd64 → linux-x64, arm64 → linux-arm64.
# PublishSingleFile + SelfContained = true (declared in MgCsSsa.csproj)
# bundle the .NET runtime into mg-cs-ssa so the final image does not
# need to install dotnet-runtime — saves ~250 MB.
RUN ARCH="${TARGETARCH:-$(dpkg --print-architecture)}" \
    && case "$ARCH" in \
         amd64) RID="linux-x64" ;; \
         arm64) RID="linux-arm64" ;; \
         *) echo "Unsupported TARGETARCH=$ARCH" >&2; exit 1 ;; \
       esac \
    && dotnet publish -c Release -r "$RID" -o /out

# ── Stage 3: Python deps builder ────────────────────────────────────────────
FROM python:3.11-slim-bookworm AS py-builder
# build-essential covers the few tree-sitter grammars that fall through
# to a source build when no manylinux/aarch64 wheel is available on PyPI.
# Discarded with the rest of this stage.
RUN apt-get update \
    && apt-get install --no-install-recommends -y \
         build-essential \
         libffi-dev \
         python3-dev \
    && rm -rf /var/lib/apt/lists/*
RUN python -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"
# Stub package so pip's wheel build resolves the [pro] extra without the
# full source copy. Preserves the dependency-install layer cache across
# application-code edits.
RUN mkdir -p /tmp/mg-build/metricguard && \
    touch /tmp/mg-build/metricguard/__init__.py
COPY pyproject.toml /tmp/mg-build/pyproject.toml
COPY README.md /tmp/mg-build/README.md
RUN pip install --no-cache-dir --upgrade pip \
    && pip install --no-cache-dir '/tmp/mg-build/.[pro]'

# ── Stage 3.5: JRE source ───────────────────────────────────────────────────
# Java SSA needs JDK 21 (CLAUDE.md §SSA Engines + the EC2 trap script's
# java-21-amazon-corretto-devel install). Debian 12 main only ships
# openjdk-17 and the bookworm-backports openjdk-21 package is metadata-
# only on amd64 ("referred to by another package, has no installation
# candidate"). The reliable path on slim-bookworm is to COPY the JRE
# from Eclipse Adoptium's official image into the runtime stage.
FROM eclipse-temurin:21-jre-noble AS jre-source

# ── Stage 3.6: Java SSA jar builder ─────────────────────────────────────────
# D3.8 / D3.2: build mg-java-ssa.jar from source in the release path instead of
# trusting the committed jar. The shaded jar (org.eclipse.jdt.core + gson,
# Main-Class io.metricguard.ssa.Main) is produced by `mvn package` and COPY-ed
# into the runtime stage below, overriding whatever jar the source COPY carried.
# Maven's dependency layer is cached on pom.xml so app-source edits don't refetch.
FROM maven:3.9-eclipse-temurin-21 AS java-builder
WORKDIR /build
COPY metricguard/scanners/deep_scan/java/pom.xml ./
RUN mvn -q -B -DskipTests dependency:go-offline || true
COPY metricguard/scanners/deep_scan/java/src ./src
RUN mvn -q -B -DskipTests package \
    && cp target/mg-java-ssa-*.jar /build/mg-java-ssa.jar \
    && test -s /build/mg-java-ssa.jar

# ── Stage 4: TS engine dependency builder ──────────────────────────────────
# `metricguard/scanners/deep_scan/typescript/mg-ts-taint.js` does
# `require("typescript")`. Without node_modules/typescript on disk at
# runtime the TS SSA bridge crashes on first invocation and the engine
# silently emits zero findings (bug_007 / /ultrareview on PR #13). We
# run `npm ci --omit=dev` against the engine's package-lock.json so the
# runtime image carries the typescript package only — the @types/node
# devDependency stays out, keeping the COPY footprint at ~80 MB.
FROM node:20-slim AS ts-builder
WORKDIR /build
COPY metricguard/scanners/deep_scan/typescript/package.json \
     metricguard/scanners/deep_scan/typescript/package-lock.json \
     ./
RUN npm ci --omit=dev --no-audit --no-fund

# ── Stage 5: Runtime ────────────────────────────────────────────────────────
FROM python:3.11-slim-bookworm AS runtime

ARG MG_VERSION=dev
ARG MG_ENGINE_COMMIT=

LABEL org.opencontainers.image.title="MetricGuard"
LABEL org.opencontainers.image.description="Shift-Left FinOps static analysis for cardinality explosion prevention"
LABEL org.opencontainers.image.version="${MG_VERSION}"
LABEL org.opencontainers.image.source="https://github.com/Yossi-Cohen19/MetricGuard"
LABEL org.opencontainers.image.licenses="LicenseRef-Proprietary"

# Runtime system packages:
#   git, jq               — diff scan + action-output JSON parsing
#   ca-certificates       — HTTPS for --upload + live API providers
#   nodejs                — TypeScript SSA (mg-ts-taint.js runtime)
# Java JRE 21 is COPY-ed in from the jre-source stage below; the Debian 12
# repos don't provide an installable openjdk-21 candidate on amd64.
# .NET runtime intentionally NOT installed: mg-cs-ssa is self-contained.
RUN apt-get update \
    && apt-get install --no-install-recommends -y \
         git \
         jq \
         ca-certificates \
         nodejs \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/*

# Eclipse Adoptium Temurin 21 JRE bundle, dropped under /opt/java/openjdk.
# JAVA_HOME + PATH wiring matches the eclipse-temurin image's own layout
# so `java -version`, `mg-java-ssa.jar` lookup, and any tooling expecting
# JAVA_HOME work without further indirection.
COPY --from=jre-source /opt/java/openjdk /opt/java/openjdk
ENV JAVA_HOME=/opt/java/openjdk \
    PATH="/opt/java/openjdk/bin:${PATH}"

RUN groupadd --system appgroup && useradd --system --gid appgroup appuser

# Python venv with [pro] extras (semgrep + tree-sitter and 16 grammar wheels + rich).
COPY --from=py-builder /opt/venv /opt/venv

# Source + binaries. The Go and C# binaries come from the dedicated builder
# stages so the runtime image always carries Linux-correct artefacts even
# when the contributor's working copy holds a macOS Mach-O binary; the
# matching .dockerignore entries keep those Mach-O files out of the build
# context entirely.
COPY metricguard/ /app/metricguard/
COPY pyproject.toml /app/
COPY README.md /app/
COPY --from=go-builder /out/mg-go-ssa /app/metricguard/scanners/deep_scan/go/analyzer/mg-go-ssa
COPY --from=cs-builder /out/mg-cs-ssa /app/metricguard/scanners/deep_scan/csharp/mg-cs-ssa
# D3.8 / D3.2: override the source-COPY jar with the one freshly built from
# source in the java-builder stage, so the release image never ships a stale
# committed jar.
COPY --from=java-builder /build/mg-java-ssa.jar \
     /app/metricguard/scanners/deep_scan/java/mg-java-ssa.jar
# bug_007: typescript dep for mg-ts-taint.js's require("typescript").
COPY --from=ts-builder /build/node_modules \
     /app/metricguard/scanners/deep_scan/typescript/node_modules

WORKDIR /app
ENV PATH="/opt/venv/bin:$PATH" \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH="/app"

RUN pip install --no-cache-dir -e /app \
    && chmod +x /app/metricguard/scanners/deep_scan/go/analyzer/mg-go-ssa \
                /app/metricguard/scanners/deep_scan/csharp/mg-cs-ssa

# Engage the production build-time gate.
# Rewrites metricguard/core/_build_info.py so that:
#   - license.validate_license refuses MG_FORCE_ENTERPRISE in this image
#   - license._resolve_public_key_pem refuses MG_JWT_PUBLIC_KEY_PEM
#   - cli.run_scan refuses to honour MG_FORCE_ENTERPRISE in this image
# Source distributions keep the False default so the test suite + EC2
# benchmarks + local dev still work. The grep is a tripwire — if the strip
# silently fails (e.g., upstream renames the constant), the build halts.
RUN sed -i 's/^IS_PRODUCTION_BUILD = False$/IS_PRODUCTION_BUILD = True/' \
    /app/metricguard/core/_build_info.py \
    && grep -q '^IS_PRODUCTION_BUILD = True$' /app/metricguard/core/_build_info.py

# Stamp ENGINE_VERSION + ENGINE_COMMIT into the runtime image so
# baselines / SARIF / JSON envelopes carry real
# provenance even though `__file__` lives outside a git checkout in the
# container. The empty MG_ENGINE_COMMIT default is the dev fallback —
# release.yml passes a concrete short SHA via --build-arg. The grep is a
# tripwire — if upstream renames the constant, the build halts.
RUN sed -i "s/^ENGINE_VERSION = \"\"$/ENGINE_VERSION = \"${MG_VERSION}\"/" \
        /app/metricguard/core/_build_info.py \
    && grep -q "^ENGINE_VERSION = \"${MG_VERSION}\"$" /app/metricguard/core/_build_info.py \
    && if [ -n "${MG_ENGINE_COMMIT}" ]; then \
         sed -i "s/^ENGINE_COMMIT = \"\"$/ENGINE_COMMIT = \"${MG_ENGINE_COMMIT}\"/" \
             /app/metricguard/core/_build_info.py \
         && grep -q "^ENGINE_COMMIT = \"${MG_ENGINE_COMMIT}\"$" /app/metricguard/core/_build_info.py; \
       fi

# GitHub Docker actions must use the image's default root user so the runner's
# mounted /github/workspace and /github/home directories remain accessible.
# The least-privilege account stays available for direct container use with
# `docker run --user appuser ...` when the caller controls mount permissions.

# GitHub Actions mounts the caller workspace at /github/workspace.
WORKDIR /github/workspace

# CLI entry point. The GitHub Action wraps this with `entrypoint: "sh"`
# in action.yml so it can post-process scan output into action outputs;
# this ENTRYPOINT is what runs for direct `docker run mg scan .` usage
# outside Actions.
ENTRYPOINT ["metricguard"]
CMD ["--help"]
