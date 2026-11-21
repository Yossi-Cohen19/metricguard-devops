#!/usr/bin/env bash
set -euo pipefail
# cloud-init runs the instance set-up as root with HOME unset, and Go cannot
# locate its build cache without HOME or GOCACHE (the helper factory's first
# `go env` query forwards HOME but not GOCACHE). Take HOME from the running
# user's passwd entry only when it is unset or empty; a set HOME is kept.
# Export it either way: a shell may hold HOME without exporting it to children.
if [ -z "${HOME:-}" ]; then
  HOME="$(python3 -c 'import os, pwd; print(pwd.getpwuid(os.geteuid()).pw_dir)')"
  [ -n "$HOME" ] || {
    echo "ERROR: HOME is unset and the running user's passwd entry names no home directory" >&2
    exit 1
  }
fi
export HOME

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$REPO_ROOT"

CS_SSA_STATUS_FIELD=""

build_csharp_ssa() {
  local sdk_version sdk_major
  local CS_DIR="$REPO_ROOT/metricguard/scanners/deep_scan/csharp"
  cd "$CS_DIR"
  # The launcher's base .NET SDK install is not fatal: a failed or guard-
  # stopped install leaves no runnable dotnet. The shard then continues with
  # C# reported unavailable (no helper is built, so every C# unit records the
  # analyzer as unavailable and fails its own health gate) instead of
  # aborting every other repository's scan.
  if ! sdk_version="$(dotnet --version 2>/dev/null)"; then
    rm -f mg-cs-ssa
    echo "WARN: no runnable .NET SDK on this host; C# SSA helper not built, C# units report the analyzer unavailable" >&2
    CS_SSA_SHA=""
    CS_SSA_STATUS_FIELD=',"csharp_status":"unavailable"'
    return 0
  fi
  # The self-contained runtime hosts MSBuild in-process. Building net10 with
  # an SDK 11+ compiler still bundles runtime 10 and cannot load that SDK's
  # System.Runtime. Match the selected SDK's major, including preview SDKs.
  [[ "$sdk_version" =~ ^([0-9]+)\. ]] || {
    echo "ERROR: cannot determine C# helper SDK runtime: $sdk_version" >&2
    return 1
  }
  sdk_major="${BASH_REMATCH[1]}"
  [ "$sdk_major" -ge 10 ] || {
    echo "ERROR: C# helper requires .NET SDK 10 or newer" >&2
    return 1
  }
  rm -f mg-cs-ssa
  CS_PUBLISH_DIR="$(mktemp -d /tmp/mg-cs-ssa-publish.XXXXXX)"
  cleanup_cs_publish() {
    rm -rf -- "$CS_PUBLISH_DIR"
  }
  trap cleanup_cs_publish EXIT
  dotnet publish -c Release --self-contained -r linux-arm64 \
    "-p:MgCsSsaTargetFramework=net${sdk_major}.0" \
    -p:PublishSingleFile=true -p:PublishReadyToRun=false \
    -o "$CS_PUBLISH_DIR"
  [ -x "$CS_PUBLISH_DIR/mg-cs-ssa" ] && [ -s "$CS_PUBLISH_DIR/mg-cs-ssa" ] || {
    echo "ERROR: fresh C# SSA publish artifact missing" >&2
    return 1
  }
  install -m 0755 "$CS_PUBLISH_DIR/mg-cs-ssa" mg-cs-ssa
  [ -x mg-cs-ssa ] && [ -s mg-cs-ssa ] || {
    echo "ERROR: fresh C# SSA binary missing" >&2
    return 1
  }
  CS_SSA_SHA="$(sha256sum mg-cs-ssa | awk '{print $1}')"
}

# Source SDKs are installed after the initial engine build. The dependency
# bootstrap uses this mode to replace just C# and its provenance on that SDK
# frontier, without rebuilding the other engines or losing their identities.
if [ "${1:-}" = "--csharp-only" ]; then
  build_csharp_ssa
  python3 - "${2:-/tmp/ssa_build_provenance.json}" "$CS_SSA_SHA" <<'PY'
import json
import os
import sys
from pathlib import Path

path = Path(sys.argv[1])
data = json.loads(path.read_text())
data["csharp_binary_sha256"] = sys.argv[2]
temporary = path.with_suffix(".tmp")
temporary.write_text(json.dumps(data) + "\n")
os.replace(temporary, path)
PY
  exit 0
fi

# Cache writes must not make the pinned source checkout dirty before Go reads
# VCS status. The scanner's later repository caches are a separate concern.
GO_FACTORY_CACHE_ROOT="${MG_GO_FACTORY_CACHE_ROOT:-/var/cache/metricguard/go-factory}"
export GOPATH="$GO_FACTORY_CACHE_ROOT/gopath"
export GOMODCACHE="$GO_FACTORY_CACHE_ROOT/modules"
export GOCACHE="$GO_FACTORY_CACHE_ROOT/build"
mkdir -p "$GOPATH" "$GOMODCACHE" "$GOCACHE"

GO_SSA_BIN="$REPO_ROOT/metricguard/scanners/deep_scan/go/analyzer/mg-go-ssa"
# Provision only MetricGuard's own modules before entering the offline recipe.
# Source repositories have not been cloned yet. Ignore launch transport settings
# for this public, go.sum-checked download; the factory records discarded inputs.
(
  cd "$REPO_ROOT/metricguard/scanners/deep_scan/go/analyzer"
  GOENV=off GOWORK=off GOFLAGS=-mod=readonly GOTOOLCHAIN=local \
    GOPROXY=https://proxy.golang.org GOSUMDB=sum.golang.org \
    GONOSUMDB='' GOPRIVATE='' GONOPROXY='' GOINSECURE='' go mod download
)
python3 "$REPO_ROOT/scripts/factory/helper_build_identity.py" build-and-record go_ssa
python3 "$REPO_ROOT/scripts/factory/helper_build_identity.py" verify --required go_ssa
python3 "$REPO_ROOT/scripts/ec2/generate_toolchain_support.py" \
  --write-local-go-build --go-only --declaration /tmp/mg_toolchain_support.json
[ -x "$GO_SSA_BIN" ] && [ -s "$GO_SSA_BIN" ] || {
  echo "ERROR: fresh Go SSA binary missing" >&2
  exit 1
}
MG_VERSION="$(grep -m1 '^version[[:space:]]*=' pyproject.toml | sed -E 's/.*"([^"]+)".*/\1/')"
GO_SSA_VERSION="$("$GO_SSA_BIN" --version)"
[ "$GO_SSA_VERSION" = "mg-go-ssa $MG_VERSION" ] || {
  echo "ERROR: Go SSA version mismatch: $GO_SSA_VERSION expected=$MG_VERSION" >&2
  exit 1
}
GO_SSA_SHA="$(sha256sum "$GO_SSA_BIN" | awk '{print $1}')"

TS_DIR="$REPO_ROOT/metricguard/scanners/deep_scan/typescript"
# Verify the committed receipt before rebuilding; matching generated JS alone
# does not attest a type-only source change or an old receipt (Round1057 R6).
python3 "$REPO_ROOT/scripts/factory/helper_build_identity.py" verify --required ts_ssa
cd "$TS_DIR"
npm ci --include=dev --ignore-scripts --no-audit --no-fund --silent || {
  echo "ERROR: TS SSA npm ci failed" >&2; exit 1;
}
npm run build --silent || { echo "ERROR: TS SSA build failed" >&2; exit 1; }
git diff --exit-code -- mg-ts-taint.js propagators.js sinks.js sources.js ts_type_checker.js || {
  echo "ERROR: generated TS SSA JavaScript differs from the pinned commit" >&2; exit 1;
}
[ -s mg-ts-taint.js ] || { echo "ERROR: generated TS SSA entrypoint missing" >&2; exit 1; }
python3 "$REPO_ROOT/scripts/factory/helper_build_identity.py" verify --required ts_ssa
TS_SSA_SHA="$(sha256sum mg-ts-taint.js | awk '{print $1}')"

export JAVA_HOME=/usr/lib/jvm/java-21-amazon-corretto.aarch64
JAVA_DIR="$REPO_ROOT/metricguard/scanners/deep_scan/java"
cd "$JAVA_DIR"
rm -f mg-java-ssa.jar
mvn clean package -q
JAVA_JAR_COUNT="$(find target -maxdepth 1 -type f -name 'mg-java-ssa-[0-9]*.jar' ! -name 'original-*' | wc -l)"
[ "$JAVA_JAR_COUNT" -eq 1 ] || {
  echo "ERROR: expected one fresh Java SSA jar, found $JAVA_JAR_COUNT" >&2
  exit 1
}
JAVA_BUILT_JAR="$(find target -maxdepth 1 -type f -name 'mg-java-ssa-[0-9]*.jar' ! -name 'original-*')"
cp "$JAVA_BUILT_JAR" mg-java-ssa.jar
[ -s mg-java-ssa.jar ] || { echo "ERROR: fresh Java SSA jar missing" >&2; exit 1; }
jar tf mg-java-ssa.jar > /tmp/mg-java-ssa.entries
grep -qx 'io/metricguard/ssa/Main.class' /tmp/mg-java-ssa.entries || {
  echo "ERROR: fresh Java SSA jar failed structural verification" >&2
  exit 1
}
JAVA_SSA_SHA="$(sha256sum mg-java-ssa.jar | awk '{print $1}')"

build_csharp_ssa

printf '{"engine_source":"%s","go_binary_sha256":"%s","ts_js_sha256":"%s","java_jar_sha256":"%s","csharp_binary_sha256":"%s"%s}\n' \
  "$(git -C "$REPO_ROOT" rev-parse HEAD)" \
  "$GO_SSA_SHA" "$TS_SSA_SHA" "$JAVA_SSA_SHA" "$CS_SSA_SHA" "$CS_SSA_STATUS_FIELD" \
  > /tmp/ssa_build_provenance.json
