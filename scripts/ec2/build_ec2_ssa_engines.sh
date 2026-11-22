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
CS_DIR="$REPO_ROOT/metricguard/scanners/deep_scan/csharp"

stage_csharp_ssa() {
  local sdk_major sdk_maximum smoke_output smoke_rc
  # The self-contained runtime hosts MSBuild in-process. A net10 bundle
  # cannot load SDK 11's System.Runtime, even if SDK 11 built the bundle.
  CS_REBUILD_REASON=unsupported_sdk_version
  [[ "$CS_SDK_VERSION" =~ ^([0-9]+)\. ]] || return 1
  sdk_major="${BASH_REMATCH[1]}"
  [ "$sdk_major" -ge 10 ] || return 1
  CS_TARGET="net${sdk_major}.0"

  # Ask the selected SDK for the limit that NETSDK1045 uses. A preview
  # version's SDK major can advance before its framework support does.
  CS_REBUILD_REASON=sdk_capability_probe_failed
  sdk_maximum="$(DOTNET_NOLOGO=1 timeout -s INT -k 15 30 dotnet msbuild MgCsSsa.csproj \
    -nologo -getProperty:NETCoreAppMaximumVersion "-p:MgCsSsaTargetFramework=$CS_TARGET" 2>&1)" || {
    printf 'ERROR: C# SDK framework capability probe failed: %s\n' "$sdk_maximum" >&2
    return 1
  }
  [[ "$sdk_maximum" =~ ^([0-9]+)\.[0-9]+$ ]] || {
    printf 'ERROR: unexpected C# SDK framework capability: %s\n' "$sdk_maximum" >&2
    return 1
  }
  CS_REBUILD_REASON=sdk_cannot_target_own_major
  [ "${BASH_REMATCH[1]}" -ge "$sdk_major" ] || {
    printf 'WARN: C# SDK %s cannot target %s (SDK maximum %s)\n' "$CS_SDK_VERSION" "$CS_TARGET" "$sdk_maximum" >&2
    return 1
  }

  # Put the staging directory on the same filesystem as the live helper so
  # installation can use rename. The live file is untouched by publish.
  CS_REBUILD_REASON=publish_staging_failed
  CS_PUBLISH_DIR="$(mktemp -d "$CS_DIR/.mg-cs-ssa-publish.XXXXXX")" || return 1
  trap 'rm -rf -- "$CS_PUBLISH_DIR"' EXIT
  printf 'C# SSA publishing helper with SDK %s for %s\n' "$CS_SDK_VERSION" "$CS_TARGET"
  CS_REBUILD_REASON=publish_failed
  "$@" dotnet publish -c Release --self-contained -r linux-arm64 \
    "-p:MgCsSsaTargetFramework=$CS_TARGET" \
    -p:PublishSingleFile=true -p:PublishReadyToRun=false \
    -o "$CS_PUBLISH_DIR" || return 1

  CS_REBUILD_REASON=artifact_missing
  [ -x "$CS_PUBLISH_DIR/mg-cs-ssa" ] && [ -s "$CS_PUBLISH_DIR/mg-cs-ssa" ] || return 1
  # The helper's no-argument usage path returns 1 once the native host and
  # managed entry point have run. It needs neither a source tree nor restore.
  CS_REBUILD_REASON=artifact_not_runnable
  smoke_rc=0
  smoke_output="$(timeout -s KILL 30 "$CS_PUBLISH_DIR/mg-cs-ssa" 2>&1)" || smoke_rc=$?
  if [ "$smoke_rc" -ne 1 ] || [[ "$smoke_output" != 'Usage: mg-cs-ssa '* ]]; then
    printf 'ERROR: C# SSA helper startup check exited %s: %s\n' "$smoke_rc" "$smoke_output" >&2
    return 1
  fi
  CS_REBUILD_REASON=artifact_install_preparation_failed
  chmod 0755 "$CS_PUBLISH_DIR/mg-cs-ssa" || return 1
  CS_SSA_SHA="$(sha256sum "$CS_PUBLISH_DIR/mg-cs-ssa" | awk '{print $1}')" || return 1
  CS_REBUILD_REASON=""
}

build_csharp_ssa() {
  cd "$CS_DIR"
  # The launcher's base .NET SDK install is optional. Without it, remove
  # any leftover canonical helper from a previous initial build.
  if ! CS_SDK_VERSION="$(dotnet --version 2>/dev/null)"; then
    rm -f mg-cs-ssa
    echo "WARN: no runnable .NET SDK on this host; C# SSA helper not built, C# units report the analyzer unavailable" >&2
    CS_SSA_SHA=""
    CS_SSA_STATUS_FIELD=',"csharp_status":"unavailable"'
    return 0
  fi
  stage_csharp_ssa || {
    printf 'ERROR: C# SSA initial build with SDK %s failed (%s)\n' "$CS_SDK_VERSION" "$CS_REBUILD_REASON" >&2
    return 1
  }
  mv -f -- "$CS_PUBLISH_DIR/mg-cs-ssa" mg-cs-ssa
}

# Source SDKs arrive after the initial engine build. Retain that build if the
# final SDK frontier cannot host a fresh bundle. Bound the optional publish
# below the shard's default 600-second idle guard.
if [ "${1:-}" = "--csharp-only" ]; then
  cd "$CS_DIR"
  CS_SDK_VERSION="" CS_TARGET="" CS_PUBLISH_DIR="" CS_SSA_SHA="" CS_REBUILD_REASON=no_runnable_sdk
  if CS_SDK_VERSION="$(dotnet --version 2>/dev/null)" && stage_csharp_ssa timeout -s INT -k 15 450; then
    candidate="$CS_PUBLISH_DIR/mg-cs-ssa"
  else
    candidate=""
    printf 'WARN: C# SSA rebuild skipped or failed with SDK %s (%s); retaining the existing helper state\n' \
      "${CS_SDK_VERSION:-unavailable}" "$CS_REBUILD_REASON" >&2
  fi

  python3 - "${2:-/tmp/ssa_build_provenance.json}" "${3:-}" "${4:-/tmp/mg_cs_helper_rebuild.json}" \
    "$CS_SDK_VERSION" "$CS_TARGET" "$CS_REBUILD_REASON" "$candidate" "$CS_SSA_SHA" <<'PYTHON'
import json
import os
import sys
from pathlib import Path
from tempfile import NamedTemporaryFile

provenance, versions, record, sdk, target, reason, candidate, sha256 = sys.argv[1:]
provenance = Path(provenance)
record = Path(record)
binary = Path("mg-cs-ssa")
data = json.loads(provenance.read_text())
previous = data.get("csharp_helper_rebuild", {}).get("helper_in_place", "first_build")
helper_in_place = previous if binary.is_file() and os.access(binary, os.X_OK) else "unavailable"
if candidate:
    data["csharp_binary_sha256"] = sha256
    data.pop("csharp_status", None)
    helper_in_place = "rebuilt"

outcome = {
    "schema_version": 1,
    "requested_sdk_majors": sorted({
        int(version.split(".", 1)[0]) for version in Path(versions).read_text().splitlines()
    }) if versions else [],
    "selected_sdk": sdk or None,
    "target_built": target if candidate else None,
    "reason": reason or None,
    "helper_in_place": helper_in_place,
}
data["csharp_helper_rebuild"] = outcome

def write_staged(path, content):
    with NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as stream:
        temporary = Path(stream.name)
        try:
            json.dump(content, stream)
            stream.write("\n")
        except OSError:
            temporary.unlink()
            raise
    return temporary

# Prepare the two records before changing the executable. If publishing the
# build provenance fails, restore the previous file (or previous absence).
pending_provenance = write_staged(provenance, data)
try:
    pending_record = write_staged(record, outcome)
    try:
        if candidate:
            backup = Path(candidate).with_name("previous-helper")
            had_binary = binary.is_file()
            if had_binary:
                os.link(binary, backup)
            os.replace(candidate, binary)
        try:
            os.replace(pending_provenance, provenance)
        except OSError:
            if candidate:
                if had_binary:
                    os.replace(backup, binary)
                else:
                    binary.unlink()
            raise
        os.replace(pending_record, record)
    finally:
        pending_record.unlink(missing_ok=True)
finally:
    pending_provenance.unlink(missing_ok=True)

print(f"C# SSA helper rebuild outcome: {json.dumps(outcome, sort_keys=True)}")
PYTHON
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
