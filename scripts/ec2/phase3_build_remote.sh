#!/usr/bin/env bash
# ────────────────────────────────────────────────────────────────────────────
# MetricGuard Phase 3 — EC2 BUILD-LANE instance-side script (Linux, AL2023).
#
# Executed ON the EC2 instance by the tiny user-data bootstrap rendered by
# scripts/ec2/open_ec2_phase3_build.sh. The launcher uploads THIS file to
# s3://<bucket>/<round>/tooling/phase3_build_remote.sh and the bootstrap
# downloads + sha256-verifies it before running (keeps user-data far below
# the 16 KiB EC2 cap that open_ec2_active_findings_scan.sh has to fight —
# see its MG_VALIDATE_USER_DATA_ONLY preflight, lines 115-122 / 1442-1447).
#
# Inputs: /opt/mg_build_env (written by the bootstrap):
#   MG_ROUND, MG_ARCH (amd64|arm64), MG_ENGINE_SHA, MG_TOOLING_SHA,
#   MG_S3_BUCKET (s3://...), MG_REGION, MG_ATTEMPT_ID, MG_BUILD_JOBS,
#   MG_MODULE_TIMEOUT_MIN, MG_EXPECT_FILE_COUNT, MG_COMPILE_POLICY_SHA256,
#   MG_F0_EXTRA_ARGS, MG_ALLOW_VULN, MG_BUILD_OCI
#
# What it builds (two legs + one gated stub), all from the PINNED engine SHA:
#   Leg 1 (cs):    mg-cs-ssa .NET publish for the native RID — csproj defaults
#                  ONLY, no -p: overrides (F32_REMEDIATION_PLAN.md §3: the
#                  csproj inside the locked tree is the single source of truth;
#                  the fleet scripts' -p:PublishReadyToRun=false is a scan-
#                  fleet shape, NOT the release shape).
#   Leg 2 (wheel): FULL-surface Cython abi3 build via the tracked harness
#                  scripts/factory/f0_counted_run.py (Py_LIMITED_API=0x030B0000,
#                  Cython 3.1.8, clang pool). OUTPUT IS A COMPONENT SET
#                  (.abi3.so tree + data overlay + manifests), NOT a finished
#                  wheel: pyproject.toml (build-system lines 1-3, package-data
#                  lines 121-134) defines a pure setuptools py3-none-any wheel
#                  with NO compiled-wheel packaging path — wheel assembly is F4
#                  work. This script does not pretend otherwise.
#   Leg 3 (oci):   GATED OFF (MG_BUILD_OCI=1 records a stub only — OCI
#                  assembly is F4/F7 scope per F32_REMEDIATION_PLAN.md §6).
#
# Terminal behaviour (patterns from open_ec2_active_findings_scan.sh
# user-data, lines 1202-1438): on success sync artifacts + BUILD_MANIFEST.json
# + log, write _DONE LAST, kill the boot-armed watchdog, `shutdown -h now`
# (instance launched with --instance-initiated-shutdown-behavior terminate).
# On ANY failure: sync partial artifacts + log, write _FAILED with a reason,
# still self-terminate. /tmp/mg_marker_written tells the bootstrap trap a
# terminal marker already exists so it never overwrites a specific reason
# with a generic one.
#
# NOTE on semgrep: builds never run semgrep and the harness venv installs only
# the base deps of pyproject (no [semgrep] extra), so the ARM64
# `semgrep<1.158.0` pin (pyproject.toml:61) is NOT in play on this lane.
# ────────────────────────────────────────────────────────────────────────────
set -euo pipefail
set -x

# shellcheck disable=SC1091
source /opt/mg_build_env

BUILD_PREFIX="${MG_S3_BUCKET}/${MG_ROUND}/${MG_ARCH}"
LOG_FILE="/var/log/metricguard-build-${MG_ARCH}.log"
OUT=/opt/build_out
mkdir -p "$OUT" "$OUT/cs" "$OUT/wheel"

CS_STATUS=not_run
WHEEL_STATUS=not_run
OCI_STATUS=gated_off
FAILURE_REASON=build_bootstrap
T_START=$(date +%s)
WALL_CS=0
WALL_WHEEL=0
HARNESS_RC=""

finish() {
  _rc=$?
  trap - EXIT
  set +e
  [ "$_rc" -eq 0 ] && return 0
  printf 'BUILD_%s_FAILED reason=%s exit=%s cs=%s wheel=%s engine=%s tooling=%s attempt=%s\n' \
    "$MG_ARCH" "$FAILURE_REASON" "$_rc" "$CS_STATUS" "$WHEEL_STATUS" \
    "$MG_ENGINE_SHA" "$MG_TOOLING_SHA" "$MG_ATTEMPT_ID" > /tmp/mg_build_failed
  aws s3 sync "$OUT" "$BUILD_PREFIX/" --region "$MG_REGION" || true
  aws s3 cp /tmp/mg_build_failed "$BUILD_PREFIX/_FAILED" --region "$MG_REGION" || true
  aws s3 cp "$LOG_FILE" "$BUILD_PREFIX/build-${MG_ARCH}.log" --region "$MG_REGION" || true
  touch /tmp/mg_marker_written
  shutdown -h now || true
}
trap finish EXIT

# ── Arch → RID / uname mapping + hardware sanity ───────────────────────────
case "$MG_ARCH" in
  amd64) RID="linux-x64"   WHEEL_UNAME="x86_64"  EXPECT_UNAME="x86_64"  ;;
  arm64) RID="linux-arm64" WHEEL_UNAME="aarch64" EXPECT_UNAME="aarch64" ;;
  *) FAILURE_REASON="bad_arch_${MG_ARCH}"; exit 2 ;;
esac
[ "$(uname -m)" = "$EXPECT_UNAME" ] || { FAILURE_REASON="arch_mismatch_$(uname -m)"; exit 2; }
echo "=== Phase3 build ${MG_ROUND}/${MG_ARCH} (RID=${RID}) — $(nproc) vCPU, $(free -h | awk '/Mem:/{print $2}') RAM ==="

# ── Toolchain (dnf pattern: open_ec2_active_findings_scan.sh:1239-1248) ────
FAILURE_REASON=toolchain_install
dnf install -y -q git jq curl clang gcc gcc-c++ make binutils tar gzip zip unzip libicu icu >/dev/null 2>&1 || \
yum install -y -q git jq curl clang gcc gcc-c++ make binutils tar gzip zip unzip libicu icu >/dev/null 2>&1 || true
for tool in git jq curl make cc tar sha256sum sha512sum; do
  command -v "$tool" >/dev/null || { FAILURE_REASON="missing_${tool}"; exit 2; }
done
# clang preferred (matches the M4 rehearsal compiler family — f0_counted_run.py
# docstring "clang pool"); gcc is the recorded fallback.
if command -v clang >/dev/null; then
  export CC=clang CXX=clang++
else
  export CC=gcc CXX=g++
fi
CC_LINE=$("$CC" --version | head -1)

# Python: prefer 3.12, fall back to 3.11 (AL2023 packages both; -devel is
# REQUIRED — Py_LIMITED_API compiles against Python.h). abi3 output is
# cp311-abi3 either way (Py_LIMITED_API=0x030B0000 floor, setup_f0.py:55-56).
PYVER=""
for cand in 3.12 3.11; do
  if dnf install -y -q "python${cand}" "python${cand}-devel" "python${cand}-pip" >/dev/null 2>&1 \
     && command -v "python${cand}" >/dev/null; then
    PYVER="$cand"
    break
  fi
done
[ -n "$PYVER" ] || { FAILURE_REASON=no_python; exit 2; }
PYBIN="$(command -v "python${PYVER}")"
echo "=== Python: $("$PYBIN" --version) at ${PYBIN}; CC: ${CC_LINE} ==="

# Pin the exact SDK archive and its Microsoft release-metadata SHA-512.  The
# former `dotnet-install.sh --channel 10.0` resolved a moving SDK/runtime and
# made both the native helper bytes and the fail-closed build-path sanitizer's
# expected replacement count drift between nominally identical builds.
# AL2023 dnf does not carry SDK 10.
FAILURE_REASON=dotnet_install
DOTNET_SDK_VERSION=10.0.302
case "$MG_ARCH" in
  amd64)
    DOTNET_SDK_RID=linux-x64
    DOTNET_SDK_SHA512=10069bec8783596484a610332f090d562802a41b9b40e3327a5a5688b572e10c296ae300f940d40461f23c157ed1b0843c2f8e6b3f20d8d8d9d83432d8143bac
    ;;
  arm64)
    DOTNET_SDK_RID=linux-arm64
    DOTNET_SDK_SHA512=9e409c14e00686d661c78fa4dd9ad0e4dcf695c328bd5ff777d05b4a9c34b42cf89b12573b92e9fb2f565dbe12016b4835f77c7d9a42b55a7494df21634cd5d6
    ;;
esac
DOTNET_SDK_ARCHIVE="/tmp/dotnet-sdk-${DOTNET_SDK_VERSION}-${DOTNET_SDK_RID}.tar.gz"
curl -fL --retry 5 --retry-all-errors \
  "https://builds.dotnet.microsoft.com/dotnet/Sdk/${DOTNET_SDK_VERSION}/dotnet-sdk-${DOTNET_SDK_VERSION}-${DOTNET_SDK_RID}.tar.gz" \
  -o "$DOTNET_SDK_ARCHIVE"
printf '%s  %s\n' "$DOTNET_SDK_SHA512" "$DOTNET_SDK_ARCHIVE" | sha512sum -c -
mkdir -p /usr/share/dotnet
tar -xzf "$DOTNET_SDK_ARCHIVE" -C /usr/share/dotnet
ln -sf /usr/share/dotnet/dotnet /usr/local/bin/dotnet || true
export DOTNET_ROOT=/usr/share/dotnet
export DOTNET_CLI_TELEMETRY_OPTOUT=1
export DOTNET_NOLOGO=1
DOTNET_VERSION=$(dotnet --version)
[ "$DOTNET_VERSION" = "$DOTNET_SDK_VERSION" ] || {
  echo "ERROR: dotnet SDK ${DOTNET_VERSION} != pinned ${DOTNET_SDK_VERSION}"
  exit 2
}
echo "=== dotnet SDK: ${DOTNET_VERSION} ==="

# ── Clone at TOOLING_SHA + engine worktree at ENGINE_SHA ───────────────────
# FULL clone (no --depth): the build harness needs BOTH SHAs as objects for
# `git worktree add --detach` (memory lesson: partial/promisor clones are not
# valid fetch sources). GH token fetch + no-trace window: pattern from
# open_ec2_active_findings_scan.sh:1251-1273.
FAILURE_REASON=clone_or_checkout
set +x  # stop tracing — secret region
GH_TOKEN=$(aws secretsmanager get-secret-value --secret-id metricguard/staging/github-token \
  --region "$MG_REGION" --query SecretString --output text)
[ -z "$GH_TOKEN" ] && { echo "ERROR: No GitHub token"; exit 1; }
cd /opt
GH_AUTH=$(printf 'x-access-token:%s' "$GH_TOKEN" | base64 | tr -d '\n')
git clone \
  -c http."https://github.com/".extraheader="AUTHORIZATION: basic ${GH_AUTH}" \
  "https://github.com/Yossi-Cohen19/MetricGuard.git" || { echo "ERROR: clone failed"; exit 1; }
unset GH_TOKEN GH_AUTH
set -x
cd /opt/MetricGuard
git checkout --detach "$MG_TOOLING_SHA"
HEAD_SHA=$(git rev-parse HEAD | tr 'A-F' 'a-f')
[ "$HEAD_SHA" = "$MG_TOOLING_SHA" ] || { FAILURE_REASON=tooling_sha_mismatch; exit 1; }
git cat-file -e "${MG_ENGINE_SHA}^{commit}" || { FAILURE_REASON=engine_sha_missing; exit 1; }
[ -f scripts/factory/f0_counted_run.py ] || { FAILURE_REASON=harness_missing_at_tooling_sha; exit 1; }

# Engine worktree pinned at the engine SHA (the harness would create this
# itself; creating it here lets the cs leg and the breakpoint venv use it too,
# and the harness accepts + HEAD-verifies an existing worktree).
git worktree add --detach /opt/f0-engine-wt "$MG_ENGINE_SHA"
ENGINE_HEAD=$(git -C /opt/f0-engine-wt rev-parse HEAD | tr 'A-F' 'a-f')
[ "$ENGINE_HEAD" = "$MG_ENGINE_SHA" ] || { FAILURE_REASON=engine_worktree_mismatch; exit 1; }
COMPILE_POLICY=/opt/f0-engine-wt/factory/compile_policy.json
[[ "$MG_COMPILE_POLICY_SHA256" =~ ^[0-9a-f]{64}$ ]] || {
  FAILURE_REASON=compile_policy_expected_digest_invalid; exit 2;
}
[ -f "$COMPILE_POLICY" ] || { FAILURE_REASON=compile_policy_missing; exit 1; }
COMPILE_POLICY_SHA256=$(sha256sum "$COMPILE_POLICY" | awk '{print $1}')
[ "$COMPILE_POLICY_SHA256" = "$MG_COMPILE_POLICY_SHA256" ] || {
  FAILURE_REASON=compile_policy_digest_mismatch; exit 1;
}
MG_VERSION=$(grep -m1 '^version[[:space:]]*=' /opt/f0-engine-wt/pyproject.toml | sed -E 's/.*"([^"]+)".*/\1/')
echo "=== engine worktree @ ${ENGINE_HEAD} (version ${MG_VERSION}), tooling @ ${HEAD_SHA}, compile-policy ${COMPILE_POLICY_SHA256} ==="

# ── Embedded python helpers (quoted heredocs — no expansion) ───────────────
cat > /opt/mg_wheel_gate.py <<'PYGATE_EOF'
"""Phase3 build-lane gate over F0_COUNTED_REPORT.json.

FATAL classes (fail the wheel-components leg): manifest problems, toolchain
venv failures, per-module build failures/timeouts, abi3-audit failures, and
an on-disk .abi3.so count that does not match the derived manifest.
DIAGNOSTIC classes (recorded, non-gating on this UNCOUNTED lane): import
smoke, breakpoint tests, fixture-scan hook, hazard census, postflight.
The counted GO/NO-GO stays with the coordinator-run counted F0.
"""
import json
import sys
from pathlib import Path

report_path, lib_dir, out_path = sys.argv[1], sys.argv[2], sys.argv[3]
r = json.loads(Path(report_path).read_text(encoding="utf-8"))
fatal, diag = [], []
fatal += ["MANIFEST: " + str(p) for p in r.get("manifest_problems", [])]
for ver, tc in r.get("toolchain", {}).items():
    if isinstance(tc, dict) and not tc.get("ok"):
        fatal.append("TOOLCHAIN[%s]: %s" % (ver, tc.get("error", "venv failed")))
counts = {}
for ver, results in r.get("builds", {}).items():
    for rec in results:
        st = rec.get("status", "failed")
        counts[st] = counts.get(st, 0) + 1
        if st not in ("ok", "cached"):
            fatal.append("BUILD[%s] %s: %s — %s"
                         % (ver, rec.get("module"), st, str(rec.get("error", ""))[:200]))
for ver, audit in r.get("abi3_audit", {}).items():
    if not audit.get("ok"):
        fatal.append("ABI3[%s]: mode=%s rc=%s violations=%d misnamed=%d"
                     % (ver, audit.get("mode"), audit.get("rc"),
                        len(audit.get("violations", [])),
                        len(audit.get("misnamed_not_abi3", []))))
expected = r.get("manifest_summary", {}).get("file_count")
on_disk = len(list(Path(lib_dir).rglob("*.abi3.so")))
if expected is not None and on_disk != expected:
    fatal.append("SO-COUNT: %d .abi3.so on disk != %d manifest modules"
                 % (on_disk, expected))
for build_ver, per_smoke in r.get("import_smoke", {}).items():
    for smoke_ver, res in per_smoke.items():
        if res.get("skipped"):
            continue
        if res.get("fail") or res.get("missing"):
            diag.append("SMOKE[%s under %s]: %s failed, %s missing"
                        % (build_ver, smoke_ver, res.get("fail", 0),
                           len(res.get("missing", []))))
bp = r.get("breakpoints", {})
if bp and not bp.get("ok"):
    diag.append("BREAKPOINTS: rc=%s" % bp.get("rc"))
fx = r.get("fixture_scan", {})
if fx.get("status") == "RAN" and not fx.get("ok"):
    diag.append("FIXTURE-SCAN: rc=%s" % fx.get("rc"))
cz = r.get("hazard_census", {})
if cz and not cz.get("ok"):
    diag.append("HAZARD-CENSUS: rc=%s %s" % (cz.get("rc"), cz.get("error", "")))
diag += ["POSTFLIGHT: " + str(p) for p in r.get("postflight_failures", [])]
out = {
    "fatal": fatal,
    "diagnostic": diag,
    "status_counts": counts,
    "abi3_so_on_disk": on_disk,
    "manifest_file_count": expected,
    "harness_verdict": r.get("verdict"),
}
Path(out_path).write_text(json.dumps(out, indent=1) + "\n", encoding="utf-8")
print("[wheel-gate] fatal=%d diagnostic=%d harness_verdict=%s"
      % (len(fatal), len(diag), r.get("verdict")))
for f in fatal[:40]:
    print("[wheel-gate] FATAL: %s" % f)
sys.exit(1 if fatal else 0)
PYGATE_EOF

cat > /opt/mg_hash_tree.py <<'PYHASH_EOF'
"""Emit a JSON array of {path, bytes, sha256} for every file under root."""
import hashlib
import json
import sys
from pathlib import Path

root = Path(sys.argv[1])
skip = set(sys.argv[2:])
rows = []
for p in sorted(root.rglob("*")):
    if not p.is_file() or p.name in skip:
        continue
    h = hashlib.sha256()
    with p.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    rows.append({"path": str(p.relative_to(root)), "bytes": p.stat().st_size,
                 "sha256": h.hexdigest()})
print(json.dumps(rows, indent=1))
PYHASH_EOF

cat > /opt/mg_manifest.py <<'PYMAN_EOF'
"""Assemble BUILD_MANIFEST.json: metadata kv pairs + embedded JSON files +
per-artifact sha256/size ledger of everything under the output root."""
import json
import subprocess
import sys
from pathlib import Path

args = sys.argv[1:]
out_path, root = Path(args[0]), args[1]
meta, embeds = {}, {}
i = 2
while i < len(args):
    if args[i] == "--kv":
        k, _, v = args[i + 1].partition("=")
        meta[k] = v
        i += 2
    elif args[i] == "--embed":
        name, _, path = args[i + 1].partition("=")
        p = Path(path)
        if p.is_file():
            try:
                embeds[name] = json.loads(p.read_text(encoding="utf-8"))
            except ValueError:
                embeds[name] = {"error": "unparseable", "path": path}
        else:
            embeds[name] = {"error": "absent", "path": path}
        i += 2
    else:
        i += 1
hash_tree = str(Path(__file__).resolve().parent / "mg_hash_tree.py")
tree = json.loads(subprocess.run(
    [sys.executable, hash_tree, root, out_path.name],
    capture_output=True, text=True, check=True).stdout)
doc = {"meta": meta, "embedded": embeds, "artifacts": tree}
out_path.write_text(json.dumps(doc, indent=1) + "\n", encoding="utf-8")
print("[manifest] %s: %d artifacts" % (out_path, len(tree)))
PYMAN_EOF

# ── Leg 1 — mg-cs-ssa publish (csproj defaults; F32 §3/§6/§7) ──────────────
cs_leg() {
  set -euo pipefail
  local csdir=/opt/f0-engine-wt/metricguard/scanners/deep_scan/csharp
  cd "$csdir"

  # F32 §7 step 1 — NU1903 owed proof: restore log + vulnerable listing.
  dotnet restore MgCsSsa.csproj 2>&1 | tee "$OUT/cs/restore.log"
  dotnet list MgCsSsa.csproj package --vulnerable --include-transitive 2>&1 \
    | tee "$OUT/cs/vulnerable.txt"
  if [ "${MG_ALLOW_VULN:-0}" != "1" ]; then
    if grep -qE 'NU19[0-9]{2}' "$OUT/cs/restore.log"; then
      echo "ERROR: NU19xx advisory in restore log (F32 gate — ESCALATE to Yossi)"
      return 1
    fi
    # Fail-closed: pass only on the explicit no-vulnerabilities phrasing.
    if ! grep -qiE 'no vulnerable packages' "$OUT/cs/vulnerable.txt"; then
      echo "ERROR: vulnerable-package listing not clean (F32 gate — ESCALATE to Yossi)"
      return 1
    fi
  fi

  # Release shape = csproj defaults ONLY (SelfContained, PublishSingleFile,
  # PublishReadyToRun, EnableCompressionInSingleFile, net10.0 — F32 §2).
  # Deliberately NOT the fleet shape (build_ec2_ssa_engines.sh:65-67 passes
  # -p:PublishReadyToRun=false — scan-fleet only, per F32 §3).
  dotnet publish MgCsSsa.csproj -c Release -r "$RID" --self-contained true 2>&1 \
    | tee "$OUT/cs/publish.log"
  local pub="$csdir/bin/Release/net10.0/$RID/publish"
  [ -x "$pub/mg-cs-ssa" ] && [ -s "$pub/mg-cs-ssa" ] || {
    echo "ERROR: publish artifact missing at $pub"; return 1; }
  install -m 0755 "$pub/mg-cs-ssa" "$OUT/cs/mg-cs-ssa"
  cp "$pub"/*.pdb "$OUT/cs/" 2>/dev/null || true

  # Size anomaly check (F32 §2: linux-arm64 measured 100.80 MiB; >115 MiB is
  # the anomaly line). Recorded as a flag — reviewed via runbook, non-fatal on
  # this uncounted rehearsal lane.
  local bytes anomaly=false
  bytes=$(stat -c %s "$OUT/cs/mg-cs-ssa")
  [ "$bytes" -gt $((115 * 1024 * 1024)) ] && anomaly=true
  printf '{"rid":"%s","binary_bytes":%s,"size_anomaly_over_115MiB":%s}\n' \
    "$RID" "$bytes" "$anomaly" > "$OUT/cs/size_check.json"

  # Best-effort native smoke + extraction ledger (F32 §2/§5: single-file
  # bundle self-extracts on first run; DOTNET_BUNDLE_EXTRACT_BASE_DIR must be
  # a writable pinned path). Non-fatal: exit-code semantics of a bare --help
  # are not a contract; the counted F3.2 native smoke runs a real fixture.
  mkdir -p /opt/mg_extract
  set +e
  DOTNET_BUNDLE_EXTRACT_BASE_DIR=/opt/mg_extract timeout 600 \
    "$OUT/cs/mg-cs-ssa" --help > "$OUT/cs/smoke_help.txt" 2>&1
  local smoke_rc=$?
  set -e
  printf '{"smoke_cmd":"mg-cs-ssa --help","rc":%s}\n' "$smoke_rc" > "$OUT/cs/smoke_rc.json"
  "$PYBIN" /opt/mg_hash_tree.py /opt/mg_extract > "$OUT/cs/extraction_ledger.json" || true
  return 0
}

T_CS0=$(date +%s)
set +e
( cs_leg )
CS_RC=$?
set -e
WALL_CS=$(( $(date +%s) - T_CS0 ))
if [ "$CS_RC" -eq 0 ]; then CS_STATUS=ok; else CS_STATUS=failed; fi
echo "=== cs leg: ${CS_STATUS} (${WALL_CS}s) ==="

# ── Leg 2 — full-surface Cython abi3 COMPONENTS via f0_counted_run.py ──────
wheel_leg() {
  set -euo pipefail

  # Best-effort venv for the compiled breakpoint tests (pytest + the engine
  # worktree's runtime deps). If this degrades, breakpoints record a failure
  # in the report (diagnostic here) — but the interpreter passed to
  # --breakpoints-python MUST exist or run_breakpoints raises uncaught
  # (f0_counted_run.py:1201-1206 catches only TimeoutExpired).
  "$PYBIN" -m venv /opt/bp-venv || true
  /opt/bp-venv/bin/pip install -q --upgrade pip >/dev/null 2>&1 || true
  /opt/bp-venv/bin/pip install -q pytest /opt/f0-engine-wt >/dev/null 2>&1 || true
  local bp_py=/opt/bp-venv/bin/python
  [ -x "$bp_py" ] || bp_py="$PYBIN"

  local interp_args=( --interpreter "3.12=$PYBIN" )
  [ "$PYVER" = "3.11" ] && interp_args+=( --interpreter "3.11=$PYBIN" )

  # Single-version abi3 components build: --only-version caps the harness
  # verdict at PARTIAL by design (rc 3, f0_counted_run.py:1631-1653) — the
  # per-arch artifact needs ONE Py_LIMITED_API=0x030B0000 build; the
  # 3.11/3.12/3.13 cross-interpreter counted matrix stays coordinator-owned.
  set +e
  # shellcheck disable=SC2086
  "$PYBIN" /opt/MetricGuard/scripts/factory/f0_counted_run.py \
    --sha "$MG_ENGINE_SHA" \
    --worktree /opt/f0-engine-wt \
    --workdir /opt/f0-work \
    --evidence-dir "$OUT/wheel/f0_evidence" \
    --jobs "$MG_BUILD_JOBS" \
    --only-version "$PYVER" \
    "${interp_args[@]}" \
    --breakpoints-python "$bp_py" \
    --breakpoints-lib-version "$PYVER" \
    --module-timeout-min "$MG_MODULE_TIMEOUT_MIN" \
    --expect-file-count "$MG_EXPECT_FILE_COUNT" \
    --compile-policy "$COMPILE_POLICY" \
    ${MG_F0_EXTRA_ARGS}
  HARNESS_RC=$?
  set -e
  # Legs run in subshells — persist the rc for the parent's BUILD_MANIFEST.
  echo "$HARNESS_RC" > /tmp/mg_harness_rc
  echo "=== f0_counted_run rc=${HARNESS_RC} (0=GO, 3=PARTIAL-clean, 1=failures) ==="
  [ -f "$OUT/wheel/f0_evidence/F0_COUNTED_REPORT.json" ] || {
    echo "ERROR: harness crashed before writing F0_COUNTED_REPORT.json"; return 1; }

  local vlib="/opt/f0-work/v${PYVER}/lib"
  "$PYBIN" /opt/mg_wheel_gate.py \
    "$OUT/wheel/f0_evidence/F0_COUNTED_REPORT.json" "$vlib" \
    "$OUT/wheel/wheel_gate.json" || return 1

  # Component tarball: .abi3.so tree + the data overlay (rules yaml, jars,
  # TS bridge js — overlay_data_files symlinks; tar -h dereferences so the
  # set is self-contained and mirrors a shipped layout). cp311-abi3 naming
  # reflects the Py_LIMITED_API floor — this is NOT a wheel (see header).
  tar -C "/opt/f0-work/v${PYVER}" -hczf \
    "$OUT/wheel/mg-wheel-components-${MG_VERSION}-cp311-abi3-linux_${WHEEL_UNAME}.tar.gz" lib
  cp -r "/opt/f0-work/v${PYVER}/logs" "$OUT/wheel/logs" || true
  return 0
}

T_W0=$(date +%s)
set +e
( wheel_leg )
WHEEL_RC=$?
set -e
WALL_WHEEL=$(( $(date +%s) - T_W0 ))
if [ "$WHEEL_RC" -eq 0 ]; then WHEEL_STATUS=ok; else WHEEL_STATUS=failed; fi
HARNESS_RC=$(cat /tmp/mg_harness_rc 2>/dev/null || echo "not_recorded")
echo "=== wheel leg: ${WHEEL_STATUS} (${WALL_WHEEL}s) ==="

# ── Leg 3 — OCI (gated stub) ───────────────────────────────────────────────
if [ "${MG_BUILD_OCI:-0}" = "1" ]; then
  echo "MG_BUILD_OCI=1 requested, but OCI assembly is F4/F7 scope (F32 §6) —"
  echo "recording a stub only; no image is built by this lane."
  OCI_STATUS=requested_not_implemented
fi

# ── BUILD_MANIFEST.json + upload + terminal marker ─────────────────────────
FAILURE_REASON=manifest_or_upload
WALL_TOTAL=$(( $(date +%s) - T_START ))
"$PYBIN" /opt/mg_manifest.py "$OUT/BUILD_MANIFEST.json" "$OUT" \
  --kv "round=${MG_ROUND}" \
  --kv "arch=${MG_ARCH}" \
  --kv "rid=${RID}" \
  --kv "wheel_platform=linux_${WHEEL_UNAME}" \
  --kv "engine_sha=${MG_ENGINE_SHA}" \
  --kv "tooling_sha=${MG_TOOLING_SHA}" \
  --kv "compile_policy_sha256=${COMPILE_POLICY_SHA256}" \
  --kv "attempt=${MG_ATTEMPT_ID}" \
  --kv "mg_version=${MG_VERSION}" \
  --kv "python=${PYVER} (${PYBIN})" \
  --kv "cc=${CC_LINE}" \
  --kv "dotnet_sdk=${DOTNET_VERSION}" \
  --kv "dotnet_sdk_rid=${DOTNET_SDK_RID}" \
  --kv "dotnet_sdk_sha512=${DOTNET_SDK_SHA512}" \
  --kv "jobs=${MG_BUILD_JOBS}" \
  --kv "nproc=$(nproc)" \
  --kv "cs_status=${CS_STATUS}" \
  --kv "wheel_status=${WHEEL_STATUS}" \
  --kv "oci_status=${OCI_STATUS}" \
  --kv "harness_rc=${HARNESS_RC}" \
  --kv "wall_cs_sec=${WALL_CS}" \
  --kv "wall_wheel_sec=${WALL_WHEEL}" \
  --kv "wall_total_sec=${WALL_TOTAL}" \
  --embed "wheel_gate=$OUT/wheel/wheel_gate.json" \
  --embed "cs_size_check=$OUT/cs/size_check.json" \
  --embed "cs_smoke=$OUT/cs/smoke_rc.json"

aws s3 sync "$OUT" "$BUILD_PREFIX/" --region "$MG_REGION"

if [ "$CS_STATUS" = "ok" ] && [ "$WHEEL_STATUS" = "ok" ]; then
  printf 'BUILD_%s_COMPLETE engine=%s tooling=%s cs=ok wheel=ok version=%s wall=%ss attempt=%s\n' \
    "$MG_ARCH" "$MG_ENGINE_SHA" "$MG_TOOLING_SHA" "$MG_VERSION" "$WALL_TOTAL" "$MG_ATTEMPT_ID" \
    > /tmp/mg_build_done
  aws s3 cp "$LOG_FILE" "$BUILD_PREFIX/build-${MG_ARCH}.log" --region "$MG_REGION" || true
  # _DONE published LAST so a consumer can never observe a half-synced success
  # (ordering discipline from open_ec2_active_findings_scan.sh:1405-1434).
  aws s3 cp /tmp/mg_build_done "$BUILD_PREFIX/_DONE" --region "$MG_REGION"
  touch /tmp/mg_marker_written
  echo "=== BUILD ${MG_ARCH} COMPLETE (${WALL_TOTAL}s) — shutting down ==="
  trap - EXIT
  kill "$(cat /opt/mg_watchdog_pid 2>/dev/null)" 2>/dev/null || true
  shutdown -h now
else
  FAILURE_REASON="leg_failure cs=${CS_STATUS} wheel=${WHEEL_STATUS}"
  exit 1
fi
