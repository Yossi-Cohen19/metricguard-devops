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
  cs_rebuild_has_budget 465 30 || return 1
  CS_REBUILD_REASON=publish_staging_failed
  CS_PUBLISH_DIR="$(mktemp -d "$CS_DIR/.mg-cs-ssa-publish.XXXXXX")" || return 1
  trap 'rm -rf -- "$CS_PUBLISH_DIR"' EXIT
  printf 'C# SSA publishing helper with SDK %s for %s\n' "$CS_SDK_VERSION" "$CS_TARGET"
  CS_REBUILD_REASON=publish_failed
  "$@" dotnet publish -c Release --self-contained -r linux-arm64 \
    "-p:MgCsSsaTargetFramework=$CS_TARGET" \
    -p:PublishSingleFile=true -p:PublishReadyToRun=false \
    -o "$CS_PUBLISH_DIR" || return 1

  CS_REBUILD_REASON=artifact_not_regular
  [ ! -L "$CS_PUBLISH_DIR/mg-cs-ssa" ] || return 1
  [ ! -e "$CS_PUBLISH_DIR/mg-cs-ssa" ] || [ -f "$CS_PUBLISH_DIR/mg-cs-ssa" ] || return 1
  CS_REBUILD_REASON=artifact_missing
  [ -x "$CS_PUBLISH_DIR/mg-cs-ssa" ] && [ -s "$CS_PUBLISH_DIR/mg-cs-ssa" ] || return 1
  # The helper's no-argument usage path returns 1 once the native host and
  # managed entry point have run. It needs neither a source tree nor restore.
  CS_REBUILD_REASON=artifact_not_runnable
  printf 'C# SSA checking staged helper startup\n'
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
  if ! get_csharp_sdk; then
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
  mv -f -- "$CS_PUBLISH_DIR/mg-cs-ssa" mg-cs-ssa || return
  CS_SSA_STATUS_FIELD=',"csharp_sdk_version":"'"$CS_SDK_VERSION"'","csharp_target_framework":"'"$CS_TARGET"'"'
}

# The stage belongs to the shell EXIT trap. The journal belongs to recovery:
# its hard link keeps the previous helper alive across a killed finalizer.
cs_helper_state() {
  python3 - "$@" <<'PYTHON'
import hashlib
import json
import os
import shutil
import stat
import sys
from pathlib import Path
from tempfile import NamedTemporaryFile, TemporaryDirectory, mkdtemp

mode, provenance, versions, record, sdk, target, reason, candidate, sha256 = sys.argv[1:]
provenance = Path(provenance)
record = Path(record)
binary = Path("mg-cs-ssa")
journal = Path(".mg-cs-ssa-transaction")


def read_object(path):
    try:
        data = json.loads(path.read_text())
    except (OSError, ValueError):
        return None
    return data if isinstance(data, dict) else None


def digest(path):
    try:
        info = path.lstat()
    except FileNotFoundError:
        return ""
    if not stat.S_ISREG(info.st_mode) or not info.st_size or not info.st_mode & 0o111:
        return ""
    hasher = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            hasher.update(block)
    return hasher.hexdigest()


def sync_directory(path):
    fd = os.open(path, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def write_json(path, data):
    if read_object(path) == data:
        return
    with NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as stream:
        pending = Path(stream.name)
        try:
            json.dump(data, stream)
            stream.write("\n")
            stream.flush()
            os.fsync(stream.fileno())
            os.replace(pending, path)
            sync_directory(path.parent)
        finally:
            pending.unlink(missing_ok=True)


def attested(data):
    expected = data["csharp_binary_sha256"]
    return (
        data["csharp_helper_rebuild"]["installed_sha256"] == expected
        and read_object(provenance) == data
        and read_object(record) == data["csharp_helper_rebuild"]
        and (digest(binary) == expected if expected else not os.path.lexists(binary))
    )


def commit(data):
    write_json(provenance, data)
    write_json(record, data["csharp_helper_rebuild"])
    if not attested(data):
        raise ValueError("helper and records disagree after publication")


def outcome_for(prior, installed_sha, installed, installed_sdk, installed_target, refusal, built=None):
    data = dict(prior)
    data["csharp_binary_sha256"] = installed_sha
    if installed_sha:
        data.pop("csharp_status", None)
    else:
        data["csharp_status"] = "unavailable"
    for key, value in (("csharp_sdk_version", installed_sdk), ("csharp_target_framework", installed_target)):
        if value is None:
            data.pop(key, None)
        else:
            data[key] = value
    data["csharp_helper_rebuild"] = {
        "schema_version": 1,
        "requested_sdk_majors": majors,
        "sdk_inventory_status": inventory,
        "selected_sdk": sdk or None,
        "attempted_target": target or None,
        "target_built": built,
        "reason": refusal or None,
        "helper_in_place": installed,
        "installed_sha256": installed_sha,
        "installed_sdk": installed_sdk,
        "installed_target": installed_target,
    }
    return data


def quarantine():
    if not os.path.lexists(binary):
        return
    holding = Path(mkdtemp(prefix=".mg-cs-ssa-unattested.", dir="."))
    os.replace(binary, holding / binary.name)
    sync_directory(binary.parent)


def restore_previous(data):
    expected = data["csharp_binary_sha256"]
    if expected and digest(binary) != expected:
        backup = journal / "previous-helper"
        if digest(backup) != expected:
            raise ValueError("previous helper cannot be verified")
        restore = journal / "rollback-helper"
        restore.unlink(missing_ok=True)
        os.link(backup, restore)
        os.replace(restore, binary)
        sync_directory(binary.parent)
    elif not expected:
        quarantine()
    commit(data)


def recoup(intent):
    if attested(intent["published"]):
        return intent["published"]
    restore_previous(intent["rollback"])
    return intent["rollback"]


def clear_journal():
    # Rename away the completed intent before deleting its contents, so an
    # interruption during deletion never leaves an active half-journal.
    with TemporaryDirectory(prefix=".mg-cs-ssa-settled.", dir=".") as directory:
        os.rename(journal, Path(directory) / "settled")
        sync_directory(binary.parent)


def make_intent(prior, published, stage):
    with TemporaryDirectory(prefix=".mg-cs-ssa-intent.", dir=".") as directory:
        draft = Path(directory) / "intent"
        draft.mkdir()
        if prior["csharp_binary_sha256"]:
            os.link(binary, draft / "previous-helper")
        write_json(draft / "state.json", {"rollback": prior, "published": published, "stage": stage})
        os.rename(draft, journal)
        sync_directory(binary.parent)


def retained(prior, refusal):
    actual = digest(binary)
    expected = prior.get("csharp_binary_sha256", "")
    previous = prior.get("csharp_helper_rebuild", {})
    if not isinstance(previous, dict):
        previous = {}
    if actual and actual == expected:
        installed = "rebuilt" if previous.get("helper_in_place") == "rebuilt" else "first_build"
        if installed == "rebuilt":
            # Legacy records only identified the installed SDK on success.
            prior_target = previous.get("target_built")
            prior_sdk = previous.get("selected_sdk") if prior_target else None
        else:
            prior_sdk = prior.get("csharp_sdk_version")
            prior_target = prior.get("csharp_target_framework")
        return outcome_for(
            prior, actual, installed, previous.get("installed_sdk", prior_sdk),
            previous.get("installed_target", prior_target), refusal,
        )
    if os.path.lexists(binary):
        refusal = "helper_drifted"
    elif expected:
        refusal = "helper_missing"
    return outcome_for(prior, "", "unavailable", None, None, refusal)


def finish(data):
    if data["csharp_helper_rebuild"]["helper_in_place"] == "unavailable":
        quarantine()
    commit(data)
    return data


def withdraw(prior, error):
    # Recovery itself can encounter a permanently unwritable destination.
    # Keep the journal and backups for another run, and withdraw the live
    # entry and any stale mirror. Preserve unrelated build provenance fields.
    print(f"ERROR: C# helper attestation unavailable: {error}", file=sys.stderr)
    quarantine()
    data = outcome_for(prior, "", "unavailable", None, None, "helper_attestation_unavailable")
    for path, content in ((provenance, data), (record, data["csharp_helper_rebuild"])):
        try:
            write_json(path, content)
        except OSError as exc:
            print(f"ERROR: cannot publish unavailable C# attestation at {path}: {exc}", file=sys.stderr)
            # Retire a stale file without deleting diagnostic evidence. A
            # directory at the record path can never act as a receipt.
            if path.is_file() or path.is_symlink():
                holding = Path(mkdtemp(prefix=".mg-cs-attestation.", dir=path.parent))
                os.rename(path, holding / path.name)
                sync_directory(path.parent)
    return data


majors = []
inventory = "unknown"
if versions:
    try:
        version_file = Path(versions)
        majors = sorted({int(line.split(".", 1)[0]) for line in version_file.read_text().splitlines()})
    except (OSError, ValueError):
        inventory = "incomplete"
    else:
        try:
            status = version_file.with_suffix(version_file.suffix + ".status").read_text().strip()
        except FileNotFoundError:
            pass  # Legacy direct invocations supplied only the version list.
        except OSError:
            inventory = "incomplete"
        else:
            inventory = "complete" if status == "complete" else "incomplete"

if journal.is_dir():
    intent = read_object(journal / "state.json")
    try:
        if intent is None:
            raise ValueError("unfinished transaction has no readable intent")
        data = recoup(intent)
    except (OSError, ValueError) as exc:
        if mode != "recover":
            raise
        data = withdraw(read_object(provenance) or {}, exc)
    else:
        stage = Path(intent["stage"])
        if stage.name == str(stage) and stage.name.startswith(".mg-cs-ssa-publish.") and not stage.is_symlink():
            try:
                shutil.rmtree(stage)
            except FileNotFoundError:
                pass
        clear_journal()
    print("C# SSA helper rebuild outcome: " + json.dumps(data["csharp_helper_rebuild"], sort_keys=True))
    sys.exit(3 if mode == "before" else 0)

if mode == "before":
    sys.exit(0)

prior = read_object(provenance)
if prior is None:
    reason = "helper_provenance_unreadable"
    prior = {}
if not candidate:
    data = retained(prior, reason)
    try:
        finish(data)
    except (OSError, ValueError) as exc:
        if mode != "recover":
            raise
        data = withdraw(prior, exc)
else:
    candidate = Path(candidate)
    if not sha256 or digest(candidate) != sha256:
        raise ValueError("staged helper changed before publication")
    with candidate.open("rb") as stream:
        os.fsync(stream.fileno())
    old = retained(prior, "helper_replacement_recovered")
    data = outcome_for(prior, sha256, "rebuilt", sdk, target, None, target)
    make_intent(old, data, candidate.parent.name)
    try:
        os.replace(candidate, binary)
        sync_directory(binary.parent)
        commit(data)
    except (OSError, ValueError) as exc:
        print(f"WARN: C# helper publication failed; restoring previous helper: {exc}", file=sys.stderr)
        restore_previous(old)
        data = old
    clear_journal()

print("C# SSA helper rebuild outcome: " + json.dumps(data["csharp_helper_rebuild"], sort_keys=True))
PYTHON
}

# Source SDKs arrive after the initial engine build. Recover interrupted
# replacements before probing a new SDK. The shard may call recovery alone
# after its optional guard stopped the child, or skipped it for lack of time.
if [[ "${1:-}" == --csharp-only || "${1:-}" == --csharp-recover ]]; then
  cd "$CS_DIR"
  CS_PROVENANCE="${2:-/tmp/ssa_build_provenance.json}"
  CS_VERSIONS="${3:-}"
  CS_OUTCOME="${4:-/tmp/mg_cs_helper_rebuild.json}"
  if [ "$1" = --csharp-recover ]; then
    cs_helper_state recover "$CS_PROVENANCE" "$CS_VERSIONS" "$CS_OUTCOME" "" "" "${5:-rebuild_guard_failed}" "" ""
    exit 0
  fi
  before_rc=0
  cs_helper_state before "$CS_PROVENANCE" "$CS_VERSIONS" "$CS_OUTCOME" "" "" "" "" "" || before_rc=$?
  case "$before_rc" in
    0) ;;
    3) exit 0 ;;  # A verified recovery is this invocation's outcome.
    *) exit "$before_rc" ;;
  esac
  CS_REBUILD_IDLE="${MG_CS_REBUILD_IDLE_SECONDS:-600}"
  CS_REBUILD_MAX="${MG_CS_REBUILD_MAX_SECONDS:-3600}"
  CS_REBUILD_STARTED=$SECONDS
  if cs_rebuild_has_budget 30 0 && get_csharp_sdk &&
    stage_csharp_ssa timeout -s INT -k 15 450; then
    candidate="$CS_PUBLISH_DIR/mg-cs-ssa"
  else
    candidate=""
    printf 'WARN: C# SSA rebuild skipped or failed with SDK %s (%s); retaining the verified helper if available\n' \
      "${CS_SDK_VERSION:-unavailable}" "$CS_REBUILD_REASON" >&2
  fi
  cs_helper_state publish "$CS_PROVENANCE" "$CS_VERSIONS" "$CS_OUTCOME" \
    "$CS_SDK_VERSION" "$CS_TARGET" "$CS_REBUILD_REASON" "$candidate" "$CS_SSA_SHA"
  exit 0
fi

if [ -d "$CS_DIR/.mg-cs-ssa-transaction" ]; then
  cd "$CS_DIR"
  cs_helper_state recover /tmp/ssa_build_provenance.json "" /tmp/mg_cs_helper_rebuild.json "" "" "" "" ""
  cd "$REPO_ROOT"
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
