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
CS_SSA_SHA="" CS_SDK_VERSION="" CS_TARGET="" CS_REBUILD_REASON=""
CS_REBUILD_IDLE="" CS_REBUILD_MAX="" CS_REBUILD_STARTED=0
CS_DIR="$REPO_ROOT/metricguard/scanners/deep_scan/csharp"

# The other stages and the guard need time to reap a child and verify
# publication. A quiet child can consume its whole timeout plus escalation.
cs_rebuild_has_budget() {
  local quiet=$1 tail=$2
  [ -n "$CS_REBUILD_IDLE" ] || return 0
  CS_REBUILD_REASON=rebuild_insufficient_idle_budget
  [ "$CS_REBUILD_IDLE" -gt "$((quiet + 10))" ] || return 1
  CS_REBUILD_REASON=rebuild_insufficient_time_budget
  [ "$((CS_REBUILD_MAX - (SECONDS - CS_REBUILD_STARTED)))" -gt "$((quiet + tail + 10))" ]
}

get_csharp_sdk() {
  local version_rc=0
  printf 'C# SSA querying selected SDK version\n'
  CS_SDK_VERSION="$(timeout -s INT -k 10 20 dotnet --version 2>/dev/null)" || version_rc=$?
  case "$version_rc" in
    0)
      [[ "$CS_SDK_VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+([+-][0-9A-Za-z.-]+)?$ ]] && return 0
      CS_REBUILD_REASON=unsupported_sdk_version
      ;;
    124|137) CS_REBUILD_REASON=sdk_version_query_timed_out ;;
    *) CS_REBUILD_REASON=no_runnable_sdk ;;
  esac
  CS_SDK_VERSION=""
  return 1
}

stage_csharp_ssa() {
  local sdk_major sdk_maximum
  # The self-contained runtime hosts MSBuild in-process. A net10 bundle
  # cannot load SDK 11's System.Runtime, even if SDK 11 built the bundle.
  CS_REBUILD_REASON=unsupported_sdk_version
  [[ "$CS_SDK_VERSION" =~ ^([0-9]+)\. ]] || return 1
  sdk_major="${BASH_REMATCH[1]}"
  [ "$sdk_major" -ge 10 ] || return 1
  CS_TARGET="net${sdk_major}.0"

  # Ask the selected SDK for the limit that NETSDK1045 uses. A preview
  # version's SDK major can advance before its framework support does.
  cs_rebuild_has_budget 45 0 || return 1
  CS_REBUILD_REASON=sdk_capability_probe_failed
  printf 'C# SSA querying framework capability for SDK %s\n' "$CS_SDK_VERSION"
  sdk_maximum="$(DOTNET_NOLOGO=1 timeout -s INT -k 15 30 dotnet msbuild MgCsSsa.csproj \
    -nologo -getProperty:NETCoreAppMaximumVersion "-p:MgCsSsaTargetFramework=$CS_TARGET")" || {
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
  cs_rebuild_has_budget 465 85 || return 1
  CS_REBUILD_REASON=publish_staging_failed
  CS_PUBLISH_DIR="$(mktemp -d "$CS_DIR/.mg-cs-ssa-publish.XXXXXX")" || return 1
  trap 'rm -rf -- "$CS_PUBLISH_DIR"' EXIT
  printf 'C# SSA publishing helper with SDK %s for %s\n' "$CS_SDK_VERSION" "$CS_TARGET"
  CS_REBUILD_REASON=publish_failed
  "$@" dotnet publish -c Release --self-contained -r linux-arm64 \
    "-p:MgCsSsaTargetFramework=$CS_TARGET" \
    -p:PublishSingleFile=true -p:PublishReadyToRun=false \
    -o "$CS_PUBLISH_DIR" || return 1
  CS_REBUILD_REASON=""
}

cs_helper_state() {
  python3 - "$@" <<'PYTHON'
import json
import os
import platform
import re
import shutil
import stat
import subprocess
import sys
from pathlib import Path
from tempfile import NamedTemporaryFile

mode, provenance, versions, record, sdk, target, reason, staged = sys.argv[1:]
provenance, record = Path(provenance), Path(record)
binary = Path("mg-cs-ssa")


def read_provenance():
    try:
        data = json.loads(provenance.read_text())
        if isinstance(data, dict):
            return data
        raise ValueError("expected an object")
    except (OSError, ValueError) as exc:
        print(f"WARN: C# build provenance unreadable: {exc}", file=sys.stderr)
        return {}


def write_json(path, data):
    pending = None
    try:
        with NamedTemporaryFile(mode="w", dir=path.parent, prefix=f".{path.name}.", delete=False) as stream:
            pending = Path(stream.name)
            json.dump(data, stream)
            stream.write("\n")
        os.replace(pending, path)
    finally:
        if pending is not None:
            pending.unlink(missing_ok=True)


def regular_executable(path):
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode):
        raise ValueError("artifact_not_regular")
    if not info.st_size or not info.st_mode & 0o111:
        raise ValueError("artifact_missing")


def digest(path):
    regular_executable(path)
    return subprocess.check_output(["sha256sum", str(path)], timeout=5, text=True).split()[0]


def smoke(path):
    regular_executable(path)
    result = subprocess.run(
        [str(path.absolute())], stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
        text=True, errors="replace", timeout=30, check=False,
    )
    if result.returncode != 1 or not result.stdout.startswith("Usage: mg-cs-ssa "):
        print(f"ERROR: C# SSA helper startup check exited {result.returncode}: {result.stdout.strip()}",
              file=sys.stderr)
        raise ValueError("artifact_not_runnable")


def install(candidate):
    print("C# SSA checking staged helper startup", file=sys.stderr, flush=True)
    smoke(candidate)
    candidate.chmod(0o755)
    backup = candidate.with_name("previous-helper")
    if binary.is_file() and not binary.is_symlink():
        shutil.copy2(binary, backup)
    os.replace(candidate, binary)
    try:
        print("C# SSA checking installed helper startup", file=sys.stderr, flush=True)
        sha256 = digest(binary)
        smoke(binary)
        if digest(binary) != sha256:
            raise ValueError("artifact_changed_after_install")
        return sha256, backup
    except (OSError, ValueError, subprocess.SubprocessError):
        restore(backup)
        raise


def restore(backup):
    if backup.is_file():
        os.replace(backup, binary)
    else:
        binary.unlink(missing_ok=True)


def inventory():
    if not versions:
        return [], "unknown"
    try:
        majors = sorted({int(line.split(".", 1)[0]) for line in Path(versions).read_text().splitlines()})
    except FileNotFoundError:
        return [], "inventory_io_error" if Path(versions + ".status").exists() else "unknown"
    except (OSError, ValueError):
        return [], "inventory_io_error"
    try:
        status = Path(versions + ".status").read_text().strip()
    except FileNotFoundError:
        return majors, "unknown"
    except OSError:
        return majors, "inventory_io_error"
    if status not in {"complete", "incomplete", "invalid_pins", "incomplete_with_invalid_pins"}:
        status = "inventory_io_error"
    return majors, status


def resolver_candidates():
    # Keep both Release layouts and the host RID in sync with cs_scanner.
    yield binary
    yield binary.with_name(binary.name + ".exe")
    system = {"linux": "linux", "darwin": "osx", "windows": "win"}.get(platform.system().lower())
    arch = {"aarch64": "arm64", "arm64": "arm64", "amd64": "x64", "x86_64": "x64"}.get(
        platform.machine().lower()
    )
    if system and arch:
        release = Path("bin/Release")
        rid = f"{system}-{arch}"
        yield from release.glob(f"*/{rid}/publish/mg-cs-ssa")
        yield from release.glob(f"*/{rid}/mg-cs-ssa")


def disable():
    failed = False
    for path in resolver_candidates():
        try:
            if path.is_file() or path.is_symlink():
                path.unlink()
        except OSError as exc:
            print(f"ERROR: C# helper removal failed for {path}: {exc}", file=sys.stderr)
            failed = True
    for path in resolver_candidates():
        try:
            if path.is_file():
                print(f"ERROR: C# helper remains selectable at {path}", file=sys.stderr)
                failed = True
        except OSError as exc:
            print(f"ERROR: C# helper removal could not be verified for {path}: {exc}", file=sys.stderr)
            failed = True
    return not failed


def clean_stage():
    for path in Path(".").glob(".mg-cs-ssa-publish.*"):
        if path.is_dir() and not path.is_symlink():
            try:
                subprocess.run(["rm", "-rf", "--", str(path)], timeout=5, check=True)
            except (OSError, subprocess.SubprocessError) as exc:
                print(f"WARN: C# staging cleanup failed: {exc}", file=sys.stderr)


def optional_downloads(directory):
    yield directory / "mg-sbt.tgz"
    try:
        gradle_versions = (directory / "mg-gradle-versions.txt").read_text().splitlines()
    except FileNotFoundError:
        return
    except OSError as exc:
        print(f"WARN: optional Gradle download paths unreadable: {exc}", file=sys.stderr)
        return
    for version in gradle_versions:
        if re.fullmatch(r"[0-9]+\.[0-9]+(?:\.[0-9]+)?", version):
            archive = directory / f"gradle-{version}-bin.zip"
            yield archive
            yield archive.with_suffix(".zip.sha256")


if mode == "initial":
    try:
        sha256, _ = install(Path(staged))
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        sys.exit(f"ERROR: C# SSA initial helper installation failed: {exc}")
    print(sha256)
    sys.exit(0)

data = read_provenance()
previous = data.get("csharp_helper_rebuild")
previous = previous if isinstance(previous, dict) else {}
sha256 = data.get("csharp_binary_sha256") or ""
installed = "rebuilt" if previous.get("helper_in_place") == "rebuilt" else "first_build"
installed_sdk = data.get("csharp_sdk_version", previous.get("installed_sdk"))
installed_target = data.get("csharp_target_framework", previous.get("installed_target"))
backup = None
built = None
if mode == "attempt" and staged:
    try:
        sha256, backup = install(Path(staged))
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        print(f"WARN: C# helper replacement with SDK {sdk} failed: {exc}", file=sys.stderr)
        if isinstance(exc, FileNotFoundError):
            reason = "artifact_missing"
        elif isinstance(exc, subprocess.TimeoutExpired):
            reason = "artifact_check_timed_out"
        else:
            reason = str(exc) if isinstance(exc, ValueError) else "helper_replacement_failed"
    else:
        installed, installed_sdk, installed_target, built = "rebuilt", sdk, target, target

if mode == "check":
    sdk, target, built = (previous.get(key) for key in ("selected_sdk", "attempted_target", "target_built"))
    reason = reason or previous.get("reason")
    unavailable = ""
    try:
        if digest(binary) != sha256:
            unavailable = "helper_drifted"
        else:
            smoke(binary)
    except FileNotFoundError:
        unavailable = "helper_missing"
    except subprocess.TimeoutExpired:
        unavailable = "helper_check_timed_out"
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        print(f"WARN: C# installed helper check failed: {exc}", file=sys.stderr)
        unavailable = "helper_not_runnable"
    if unavailable:
        sha256, reason = "", unavailable

majors, inventory_status = inventory()
if not sha256:
    installed, installed_sdk, installed_target = "unavailable", None, None
    data["csharp_status"] = "unavailable"
else:
    data.pop("csharp_status", None)
data["csharp_binary_sha256"] = sha256
for key, value in (("csharp_sdk_version", installed_sdk), ("csharp_target_framework", installed_target)):
    if value is None:
        data.pop(key, None)
    else:
        data[key] = value
outcome = {
    "schema_version": 1,
    "requested_sdk_majors": majors,
    "sdk_inventory_status": inventory_status,
    "selected_sdk": sdk or None,
    "attempted_target": target or None,
    "target_built": built,
    "reason": reason or None,
    "helper_in_place": installed,
    "installed_sha256": sha256,
    "installed_sdk": installed_sdk,
    "installed_target": installed_target,
}
data["csharp_helper_rebuild"] = outcome
provenance_failed = False
try:
    write_json(provenance, data)
except OSError as exc:
    if backup is not None:
        restore(backup)
    print(f"ERROR: C# build provenance publication failed: {exc}", file=sys.stderr)
    if mode != "check":
        sys.exit(1)
    provenance_failed = True
disable_failed = mode == "check" and unavailable and not disable()
try:
    write_json(record, outcome)
except OSError as exc:
    print(f"WARN: C# helper outcome publication failed: {exc}", file=sys.stderr)
print("C# SSA helper rebuild outcome: " + json.dumps(outcome, sort_keys=True), flush=True)
if mode == "check":
    clean_stage()
    # A killed writer can leave its small, unpublished JSON temporary.
    pending_records = [pending for path in (provenance, record)
                       for pending in path.parent.glob(f".{path.name}.*")]
    if versions:
        pending_records.extend((Path(versions + ".paths"), Path(versions).with_name("mg-dotnet-install.sh")))
        pending_records.extend(optional_downloads(Path(versions).parent))
    for temporary in pending_records:
        try:
            temporary.unlink(missing_ok=True)
        except OSError as exc:
            print(f"WARN: C# setup scratch cleanup failed: {exc}", file=sys.stderr)
    if provenance_failed:
        sys.exit(5)
    if disable_failed:
        sys.exit(4)
    if unavailable:
        sys.exit(3)
PYTHON
}

build_csharp_ssa() {
  cd "$CS_DIR"
  # The launcher's base SDK install is optional; attest unavailable when there
  # is no runnable SDK. The pre-scan check closes every resolver fallback.
  if ! get_csharp_sdk; then
    rm -f mg-cs-ssa || echo "WARN: could not remove the old C# helper" >&2
    echo "WARN: no runnable .NET SDK on this host; C# SSA helper not built, C# units report the analyzer unavailable" >&2
    CS_SSA_SHA=""
    CS_SSA_STATUS_FIELD=',"csharp_status":"unavailable"'
    return 0
  fi
  stage_csharp_ssa || {
    printf 'ERROR: C# SSA initial build with SDK %s failed (%s)\n' "$CS_SDK_VERSION" "$CS_REBUILD_REASON" >&2
    return 1
  }
  CS_SSA_SHA="$(cs_helper_state initial "" "" "" "" "" "" "$CS_PUBLISH_DIR/mg-cs-ssa")" || return 1
  CS_SSA_STATUS_FIELD=',"csharp_sdk_version":"'"$CS_SDK_VERSION"'","csharp_target_framework":"'"$CS_TARGET"'"'
}

# Source SDKs arrive after the initial engine build. The pre-scan check uses
# the installed file and build provenance, including after an interrupted build.
if [[ "${1:-}" == --csharp-only || "${1:-}" == --csharp-check ]]; then
  cd "$CS_DIR"
  CS_PROVENANCE="${2:-/tmp/ssa_build_provenance.json}"
  CS_VERSIONS="${3:-}"
  CS_OUTCOME="${4:-/tmp/mg_cs_helper_rebuild.json}"
  if [ "$1" = --csharp-check ]; then
    cs_helper_state check "$CS_PROVENANCE" "$CS_VERSIONS" "$CS_OUTCOME" "" "" "${5:-}" ""
    exit 0
  fi
  CS_REBUILD_IDLE="${MG_CS_REBUILD_IDLE_SECONDS:-600}"
  CS_REBUILD_MAX="${MG_CS_REBUILD_MAX_SECONDS:-3600}"
  CS_REBUILD_STARTED=$SECONDS
  candidate=""
  if cs_rebuild_has_budget 30 0 && get_csharp_sdk &&
    stage_csharp_ssa timeout -s INT -k 15 450; then
    candidate="$CS_PUBLISH_DIR/mg-cs-ssa"
  else
    printf 'WARN: C# SSA rebuild skipped or failed with SDK %s (%s); retaining the installed helper for verification\n' \
      "${CS_SDK_VERSION:-unavailable}" "$CS_REBUILD_REASON" >&2
  fi
  cs_helper_state attempt "$CS_PROVENANCE" "$CS_VERSIONS" "$CS_OUTCOME" \
    "$CS_SDK_VERSION" "$CS_TARGET" "$CS_REBUILD_REASON" "$candidate"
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

build_source="$(git -C "$REPO_ROOT" rev-parse HEAD)"
if [ -n "${MG_SSA_BUILD_PROVENANCE_WORK_FILE:-}" ]; then
  # The fleet exposes this safe record to all upload paths until the guarded
  # check completes. Optional setup only updates the private build record.
  unverified='{"schema_version":1,"requested_sdk_majors":[],"sdk_inventory_status":"unknown","selected_sdk":null,"attempted_target":null,"target_built":null,"reason":"helper_gate_unverified","helper_in_place":"unavailable","installed_sha256":"","installed_sdk":null,"installed_target":null}'
  printf '{"engine_source":"%s","go_binary_sha256":"%s","ts_js_sha256":"%s","java_jar_sha256":"%s","csharp_binary_sha256":"","csharp_status":"unavailable","csharp_helper_rebuild":%s}\n' \
    "$build_source" "$GO_SSA_SHA" "$TS_SSA_SHA" "$JAVA_SSA_SHA" "$unverified" \
    > /tmp/ssa_build_provenance.json
  printf '%s\n' "$unverified" > /tmp/mg_cs_helper_rebuild.json
fi
printf '{"engine_source":"%s","go_binary_sha256":"%s","ts_js_sha256":"%s","java_jar_sha256":"%s","csharp_binary_sha256":"%s"%s}\n' \
  "$build_source" \
  "$GO_SSA_SHA" "$TS_SSA_SHA" "$JAVA_SSA_SHA" "$CS_SSA_SHA" "$CS_SSA_STATUS_FIELD" \
  > "${MG_SSA_BUILD_PROVENANCE_WORK_FILE:-/tmp/ssa_build_provenance.json}"
