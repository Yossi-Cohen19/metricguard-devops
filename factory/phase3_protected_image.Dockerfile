# `runtime_base` is a validated local OCI-layout named context supplied by the
# orchestrator. No registry reference is accepted by this Dockerfile.
FROM runtime_base

ARG EXPECTED_WHEEL_SHA256
ARG ARTIFACT_VERSION
ARG ARTIFACT_SOURCE_COMMIT
ARG ARTIFACT_FAMILY_ID
ARG SOURCE_DATE_EPOCH
ARG EXPECTED_PYTHON_VERSION
ARG EXPECTED_SEMGREP_VERSION
ARG EXPECTED_NODE_VERSION
ARG EXPECTED_JAVA_VERSION

USER 0:0

# The build context is deliberately one protected wheel and nothing else.
# The digest-pinned runtime base must already contain the exact lock-bound
# Python runtime/dependencies, Semgrep, Node, and JRE. Counted builds run with
# BuildKit network mode disabled, and pip is independently forced offline.
COPY --chown=0:0 *.whl /tmp/metricguard-wheel/

RUN set -eu; \
    wheel_count="$(find /tmp/metricguard-wheel -maxdepth 1 -type f -name '*.whl' | wc -l | tr -d ' ')"; \
    test "$wheel_count" = "1"; \
    wheel="$(find /tmp/metricguard-wheel -maxdepth 1 -type f -name '*.whl')"; \
    printf '%s  %s\n' "$EXPECTED_WHEEL_SHA256" "$wheel" | sha256sum -c -; \
    test "$(python3 -c 'import platform; print(platform.python_version())')" = "$EXPECTED_PYTHON_VERSION"; \
    test "$(semgrep --version | sed -n '1p' | tr -d '\r')" = "$EXPECTED_SEMGREP_VERSION"; \
    node_actual="$(node --version | sed 's/^v//')"; \
    node_expected="$(printf '%s' "$EXPECTED_NODE_VERSION" | sed 's/^v//')"; \
    test "$node_actual" = "$node_expected"; \
    java_actual="$(java -XshowSettings:properties -version 2>&1 | sed -n 's/^[[:space:]]*java.version = //p' | sed -n '1p')"; \
    test "$java_actual" = "$EXPECTED_JAVA_VERSION"; \
    python3 -m venv --system-site-packages /opt/metricguard; \
    /opt/metricguard/bin/python -m pip install \
      --no-index --no-deps --no-compile --no-cache-dir "$wheel"; \
    /opt/metricguard/bin/python -I -c \
      'import metricguard; from metricguard.core import _build_info; assert _build_info.IS_PRODUCTION_BUILD is True'; \
    rm -f "$wheel"; \
    rmdir /tmp/metricguard-wheel; \
    mkdir -p /var/lib/metricguard/.metricguard /tmp/metricguard; \
    chmod 0700 /var/lib/metricguard/.metricguard; \
    chown -R 65532:65532 /var/lib/metricguard /tmp/metricguard; \
    chmod -R a-w /opt/metricguard

LABEL org.opencontainers.image.title="MetricGuard Enterprise" \
      org.opencontainers.image.version="${ARTIFACT_VERSION}" \
      org.opencontainers.image.revision="${ARTIFACT_SOURCE_COMMIT}" \
      io.metricguard.artifact-family="${ARTIFACT_FAMILY_ID}" \
      io.metricguard.source-date-epoch="${SOURCE_DATE_EPOCH}" \
      io.metricguard.candidate-only="true" \
      io.metricguard.publication-authorized="false"

ENV PATH="/opt/metricguard/bin:${PATH}" \
    HOME="/var/lib/metricguard" \
    PYTHONDONTWRITEBYTECODE="1" \
    PYTHONHASHSEED="0" \
    SOURCE_DATE_EPOCH="${SOURCE_DATE_EPOCH}" \
    TMPDIR="/tmp/metricguard"

USER 65532:65532
WORKDIR /var/lib/metricguard
ENTRYPOINT ["/opt/metricguard/bin/metricguard"]
