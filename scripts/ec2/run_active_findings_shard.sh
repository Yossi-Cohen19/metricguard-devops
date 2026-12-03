#!/usr/bin/env bash
# Sourced EC2 shard body for open_ec2_active_findings_scan.sh.
#
# The launcher keeps the pre-clone failure/watchdog path in EC2 user data, then
# sources this file from the exact pinned MetricGuard checkout. Keeping the
# static scan body here restores user-data headroom without changing the ordered
# bootstrap, provenance, scan, validation, or upload steps.

[ "$(pwd)" = "/opt/MetricGuard" ] || {
  echo "ERROR: expected CWD=/opt/MetricGuard, got $(pwd) — venv path will be wrong"
  exit 1
}

ATTEMPT_ID="${ATTEMPT_ID:?launcher attempt required}"

# shellcheck source=active_findings_artifact_upload.sh
source /opt/MetricGuard/scripts/ec2/active_findings_artifact_upload.sh

# User data fetched repos.txt and verified it against the shard map hash M.
# Before any clone, require every listed repository to be in the round corpus
# object the launcher published and read back (L118d); fail closed otherwise.
# preflight_shard_helper_contract.py hashes the block between these markers and
# requires it before the first clone; edit both together.
# mg-shard-contract: repo-list-corpus-v1 begin
_prior_failure_reason="${FAILURE_REASON:-bootstrap_or_upload_failure}"
FAILURE_REASON=repo_corpus_fetch_failed
timeout 120 aws s3 cp "${ACTIVE_SHARD_PREFIX%/*}/_corpus.txt" /tmp/mg_corpus \
  --region "$REGION" --only-show-errors || exit 1
[ -s /tmp/mg_corpus ] || exit 1
FAILURE_REASON=repo_list_outside_corpus
[ "${#SHARD_REPOS[@]}" -gt 0 ] || exit 1
_outside_rc=0
printf '%s\n' "${SHARD_REPOS[@]}" | grep -qvxF -f /tmp/mg_corpus || _outside_rc=$?
[ "$_outside_rc" = 1 ] || exit 1
FAILURE_REASON="$_prior_failure_reason"
# mg-shard-contract: repo-list-corpus-v1 end

# The pinned engine consumes the transport section of the same hash-checked
# assignment that the operator accepted. Legacy launches have no such input.
source_transport_urls=""
source_assignment=""
if [ -n "${MG_FLEET_SOURCE:-}" ]; then
  FAILURE_REASON=repository_transport_assignment_invalid
  [ -n "${MG_REPO_PINS_SHA256:-}" ] || exit 1
  REPO_PINS=$(cat /tmp/mg_pins)
  source_assignment=$(mktemp)
  mg_guard source-assignment "$MG_CLONE_IDLE_SECONDS" "$MG_CLONE_MAX_SECONDS" \
    aws s3 cp "${ACTIVE_SHARD_PREFIX%/*}/_fleet_assignment-${MG_FLEET_SOURCE}.json" "$source_assignment" \
    --region "$REGION" --only-show-errors || exit 1
  source_transport=(python3 -m scripts.ec2.pinned_source_transport "$source_assignment" \
    "$MG_FLEET_SOURCE" "$ROUND" "$ENGINE_REV")
  source_transport_urls=$("${source_transport[@]}" list "${SHARD_REPOS[@]}") || exit 1
  FAILURE_REASON="$_prior_failure_reason"
fi

# Profile credentials were needed for the clone. Confirm IMDSv2 sees the role,
# then clear the SSM agent's credential retry back-off before building engines.
set +x
_ssm_role=""
for _ssm_try in {1..12}; do
  _ssm_token=$(curl -fsS --connect-timeout 1 --max-time 2 -X PUT \
    -H 'X-aws-ec2-metadata-token-ttl-seconds: 60' http://169.254.169.254/latest/api/token) || _ssm_token=""
  if [ -n "$_ssm_token" ]; then
    _ssm_role=$(curl -fsS --connect-timeout 1 --max-time 2 \
      -H "X-aws-ec2-metadata-token: $_ssm_token" \
      http://169.254.169.254/latest/meta-data/iam/security-credentials/) || _ssm_role=""
  fi
  [ -z "$_ssm_role" ] || break
  sleep 1
done
if [ -n "$_ssm_role" ]; then
  systemctl restart amazon-ssm-agent || true
else
  echo "WARNING: SSM profile credentials not visible in IMDSv2"
fi
unset _ssm_token _ssm_role
echo "SSM agent: $(systemctl is-active amazon-ssm-agent || true)"
set -x

# The pinned checkout holds the same positional weight table as the launcher.
# Record per-repository forecasts without spending user-data bytes. Unknown
# probe repositories retain the guard's 1800-second minimum overdue threshold.
python3 - <<'PY_WEIGHTS' || echo "WARNING: forecast weights unavailable; overdue floor 1800 s" >&2
import json
import os
import re
from pathlib import Path

source = Path("scripts/ec2/open_ec2_active_findings_scan.sh").read_text()
repos = re.findall(r'^\s*"(https://github\.com/[^"\s]+\.git)"',
                   source.split("\nREPOS=(", 1)[1].split("\n)", 1)[0], re.M)
table = source.split("\nREPO_WEIGHTS_SEC=(", 1)[1].split("\n)", 1)[0]
weights = [int(n) for line in table.splitlines() if not line.strip().startswith("#")
           for n in line.split()]
assert len(repos) == len(weights), "forecast table must match corpus"
# Boot Python can be 3.9; the length check supplies zip strictness.
estimates = dict(zip(repos, weights))
path = Path(os.environ["MG_GUARD_DIR"]) / "repo_status.json"
manifest = json.loads(path.read_text())
for row in manifest["repos"]:
    row["estimate_seconds"] = estimates.get(row["url"])
temp = path.with_suffix(".weights.tmp")
temp.write_text(json.dumps(manifest, sort_keys=True) + "\n")
temp.replace(path)
PY_WEIGHTS


# The launcher has already fetched and hash-verified the round pins before
# cloning the engine. Validate the complete object and this shard's coverage
# before any source-repository clone; a missing pin must never scan branch HEAD.
if [ -n "${MG_REPO_PINS_SHA256:-}" ]; then
  FAILURE_REASON=repository_pins_invalid_or_missing
  python3 - "$REPO_PINS" "$COLLISION_NAMES" "${SHARD_REPOS[@]}" <<'PY_PINS'
import re
import sys

lines, collisions, *urls = sys.argv[1:]
pins = {}
for line in lines.splitlines():
    fields = line.split()
    if (len(fields) != 2 or not re.fullmatch(r"[A-Za-z0-9._-]+", fields[0])
            or not re.fullmatch(r"[0-9a-f]{40}", fields[1]) or fields[0] in pins):
        sys.exit("ERROR: invalid repository pin line: " + repr(line))
    pins[fields[0]] = fields[1]
for url in urls:
    name = url.rsplit("/", 1)[-1].removesuffix(".git")
    if name in collisions.split():
        name = url.rsplit("/", 2)[-2] + "-" + name
    if name not in pins:
        sys.exit("ERROR: missing repository pin: " + name)
PY_PINS
  FAILURE_REASON=bootstrap_or_upload_failure
fi


# Each engine step names itself in the shard's _FAILED marker, as the build
# declaration check below does.
FAILURE_REASON=engine_install_failed
mg_guard engine-install "$MG_BUILD_IDLE_SECONDS" "$MG_BUILD_MAX_SECONDS" bash -c '
python3.14 -m venv .venv &&
.venv/bin/python scripts/ec2/check_scan_python.py &&
source .venv/bin/activate && {
pip install -q --no-cache-dir --upgrade pip &&
pip install -q --no-cache-dir -e ".[pro]"; } && {
pip install -q --no-cache-dir py-spy || echo "WARNING: optional py-spy install failed"; }'
# shellcheck source=/dev/null
source .venv/bin/activate
echo "=== pip install done ==="
FAILURE_REASON=engine_build_failed
# Only the pre-scan gate may promote a C# digest to the uploaded build record.
export MG_SSA_BUILD_PROVENANCE_WORK_FILE=/tmp/mg_ssa_build_unverified.json
mg_guard engine-build "$MG_BUILD_IDLE_SECONDS" "$MG_BUILD_MAX_SECONDS" \
  /opt/MetricGuard/scripts/ec2/build_ec2_ssa_engines.sh
FAILURE_REASON=go_build_declaration_failed
mg_guard go-build-declaration "$MG_BUILD_IDLE_SECONDS" "$MG_BUILD_MAX_SECONDS" \
  python3 /opt/MetricGuard/scripts/ec2/generate_toolchain_support.py \
    --check --go-only --declaration /tmp/mg_toolchain_support.json || {
      echo "ERROR: Go helper build declaration check failed; shard scan not started" >&2
      exit 1
    }
FAILURE_REASON=bootstrap_or_upload_failure
mkdir -p /tmp/mg_guard/bin
printf '#!/bin/sh\nexec python3 /tmp/mg_stall_guard.py timeout "$@"\n' > /tmp/mg_guard/bin/timeout
chmod 755 /tmp/mg_guard/bin/timeout
MG_RULE_REVISION=$(python3 -c 'from metricguard.core.rulepack import get_active_rules_snapshot; print(get_active_rules_snapshot().content_root)')
export MG_RULE_REVISION

export FORCE_COLOR=1 MG_FORCE_ENTERPRISE=1
unset MG_RAW_JSON
unset MG_NO_DEV_JSON
export MG_JAVA_AUTO_RESOLVE_DEPS
export MG_CS_AUTO_RESTORE_DEPS
echo "=== Engine ready: $(metricguard --version) ==="

if [ -n "$MG_M2_S3_CACHE" ]; then
  echo "=== Warming ~/.m2 from $MG_M2_S3_CACHE ==="
  mkdir -p /home/ec2-user/.m2/repository
  timeout 900 aws s3 sync "$MG_M2_S3_CACHE" /home/ec2-user/.m2/repository \
    --size-only --region "$REGION" --quiet || \
    echo "WARN: m2 warm sync failed (continuing cold)"
  chown -R ec2-user:ec2-user /home/ec2-user/.m2
fi

REPOS_DIR="/opt/MetricGuard/repos"
mkdir -p "$REPOS_DIR"

echo "=== Cloning ${#SHARD_REPOS[@]} repos for shard S${SHARD} ==="
SHAS_FILE=/tmp/repo_shas.json
FAILURE_REASON=repository_inventory_invalid
python3 -m scripts.ec2.shard_repository_outcome initialize-shas \
  "$SHAS_FILE" "$REPOS_DIR" "${SHARD_REPOS[@]}"
CLONE_STAGE=$(mktemp -d /opt/MetricGuard/.source-clone.XXXXXX)
export MG_SHARD_CLONE_ERRORS="${MG_GUARD_DIR}/clone_errors.json"
eligible_repositories=()
for url in "${SHARD_REPOS[@]}"; do
  name=$(basename "$url" .git)
  for collision in $COLLISION_NAMES; do
    if [ "$name" = "$collision" ]; then
      org=$(echo "$url" | sed -E "s|.*github\.com/([^/]+)/.*|\1|")
      name="${org}-${collision}"
      break
    fi
  done
  dest="$CLONE_STAGE/$name"
  clone_stderr="$CLONE_STAGE/stderr"
  clone_result="$CLONE_STAGE/exit_code"
  pin=$(awk -v n="$name" '$1==n {print $2; exit}' <<<"$REPO_PINS")
  echo "[CLONE] $name ..."
  transport_verified=0
  if [ -n "${source_transport_urls:-}" ] && grep -qxF -- "$url" <<<"$source_transport_urls"; then
    FAILURE_REASON=repository_transport_checkout_invalid
    mg_guard "clone-$name" "$MG_CLONE_IDLE_SECONDS" "$MG_CLONE_MAX_SECONDS" \
      "${source_transport[@]}" checkout "$url" "$pin" "$dest" || exit "$?"
    transport_verified=1
  else
    FAILURE_REASON=repository_clone_failed
    clone_rc=0
    mg_guard "clone-$name" "$MG_CLONE_IDLE_SECONDS" "$MG_CLONE_MAX_SECONDS" \
      bash -c 'git clone --depth 1 "$1" "$2" 2>"$3" || {
        rc=$?; printf "%s\n" "$rc" >"$4"; exit "$rc"
      }' bash "$url" "$dest" "$clone_stderr" "$clone_result" || clone_rc=$?
    mg_require_shard_running
    if [ "$clone_rc" -ne 0 ]; then
      # Only a Git failure recorded by the guarded child is repository-local.
      # A guard timeout, a launch error or a signal keeps the shard failure.
      if ! { [ "$clone_rc" -lt 124 ] || [ "$clone_rc" -eq 128 ]; } || \
        [ ! -s "$clone_result" ] || [ "$(cat "$clone_result")" != "$clone_rc" ]; then
        exit "$clone_rc"
      fi
      python3 -m scripts.ec2.shard_repository_outcome clone-failed "$name" "$clone_rc" "$clone_stderr"
      rm -rf -- "$dest"
      rm -f -- "$clone_stderr" "$clone_result"
      echo "[CLONE_FAILED] $name (rc=$clone_rc)"
      continue
    fi
    rm -f -- "$clone_stderr" "$clone_result"
  fi

  FAILURE_REASON=repository_pin_or_checkout_invalid
  [ -d "$dest/.git" ] || exit 1
  if [ -n "$pin" ] && [ "$transport_verified" = 0 ]; then
    echo "[PIN] $name -> $pin"
    pin_rc=0
    mg_guard "pin-fetch-$name" "$MG_CLONE_IDLE_SECONDS" "$MG_CLONE_MAX_SECONDS" \
      git -C "$dest" fetch --depth 1 origin "$pin" 2>/dev/null || pin_rc=$?
    mg_require_shard_running
    [ "$pin_rc" -ne 124 ] || exit 124
    if [ "$pin_rc" -ne 0 ]; then
      echo "[PIN] shallow fetch missed $pin; unshallowing $name"
      pin_rc=0
      mg_guard "pin-unshallow-$name" "$MG_CLONE_IDLE_SECONDS" "$MG_CLONE_MAX_SECONDS" \
        git -C "$dest" fetch --unshallow 2>/dev/null || pin_rc=$?
      mg_require_shard_running
      [ "$pin_rc" -ne 124 ] || exit 124
      if [ "$pin_rc" -ne 0 ]; then
        pin_rc=0
        mg_guard "pin-all-$name" "$MG_CLONE_IDLE_SECONDS" "$MG_CLONE_MAX_SECONDS" \
          git -C "$dest" fetch --all || pin_rc=$?
        mg_require_shard_running
        [ "$pin_rc" -ne 124 ] || exit 124
      fi
    fi
    mg_guard "pin-checkout-$name" "$MG_CLONE_IDLE_SECONDS" "$MG_CLONE_MAX_SECONDS" \
      git -C "$dest" checkout --detach "$pin" || {
        echo "ERROR: $name cannot check out pinned commit $pin"
        exit 1
      }
  fi
  mg_require_shard_running
  sha=$(git -C "$dest" rev-parse HEAD)
  [ -z "$pin" ] || [ "$sha" = "$pin" ] || {
    echo "ERROR: $name HEAD $sha != pin $pin"
    exit 1
  }
  mv "$dest" "$REPOS_DIR/$name"
  python3 -m scripts.ec2.shard_repository_outcome record-sha "$SHAS_FILE" "$name" "$sha"
  eligible_repositories+=("$name")
done
[ -z "${source_assignment:-}" ] || rm -f -- "$source_assignment"
rmdir "$CLONE_STAGE"
if [ -z "${eligible_repositories[0]:-}" ]; then
  FAILURE_REASON=no_repositories_cloned
  exit 1
fi
FAILURE_REASON=bootstrap_or_upload_failure
echo "=== Repos cloned: ${#eligible_repositories[@]}, SHAs captured ==="

SUBMOD_REC=/tmp/mg_submodules.json
# Use the same clock and absolute deadline as stall_guard.py. Each guarded
# phase can also use its stop grace and time for a final process poll/reap.
source_guard_budget() {
  python3 - "${MG_GUARD_DIR:-/tmp/mg_guard}/deadline" "$@" <<'PY_BUDGET'
import math
import os
import sys
import time
from pathlib import Path

deadline, maximum, reserve, stops = sys.argv[1:]
grace = float(os.environ.get("MG_GUARD_KILL_GRACE_SECONDS", "30"))
stop_allowance = math.ceil(max(0, grace)) + 15
remaining = math.floor(float(Path(deadline).read_text()) - time.time())
print(max(0, min(int(maximum), remaining - int(reserve) - int(stops) * stop_allowance)))
PY_BUDGET
}
cs_gate_maximum=60
scan_start_reserve=30
_prior_failure_reason="${FAILURE_REASON:-bootstrap_or_upload_failure}"
FAILURE_REASON=source_dependencies_bootstrap_failed
source_deps_started=$SECONDS
mg_guard source-dependencies "$MG_BUILD_IDLE_SECONDS" "$MG_BUILD_MAX_SECONDS" bash /opt/MetricGuard/scripts/ec2/bootstrap_ssa_build_dependencies.sh \
  "$REPOS_DIR" "$SUBMOD_REC" --required-only || {
    echo "ERROR: required SSA build dependency bootstrap failed"
    exit 1
  }
FAILURE_REASON="$_prior_failure_reason"

# Leave both required guards (source manifest and ownership) their full
# windows, then reserve the C# gate, two 120 s activation calls, 90 s for
# manifest publication overhead, and the scan's startup. The manifest is
# created here and uploaded by the terminal provenance publisher.
source_optional_remaining=$((MG_BUILD_MAX_SECONDS - (SECONDS - source_deps_started)))
source_optional_reserve=$((2 * MG_BUILD_MAX_SECONDS + cs_gate_maximum + 240 + 90 + scan_start_reserve))
source_optional_max=0
cs_setup_reason=""
if [ "$source_optional_remaining" -le 0 ]; then
  cs_setup_reason=rebuild_insufficient_time_budget
elif ! source_optional_max=$(source_guard_budget "$source_optional_remaining" "$source_optional_reserve" 4); then
  cs_setup_reason=rebuild_instance_deadline_unreadable
elif [ "$source_optional_max" -eq 0 ]; then
  cs_setup_reason=rebuild_insufficient_instance_budget
fi
if [ -z "$cs_setup_reason" ]; then
  MG_SOURCE_OPTIONAL_MAX_SECONDS="$source_optional_max" MG_CS_REBUILD_IDLE_SECONDS="$MG_BUILD_IDLE_SECONDS" \
    mg_guard source-dependencies-optional "$MG_BUILD_IDLE_SECONDS" "$source_optional_max" \
      bash /opt/MetricGuard/scripts/ec2/bootstrap_ssa_build_dependencies.sh "$REPOS_DIR" "$SUBMOD_REC" --optional-only || {
        optional_rc=$?
        cs_setup_reason=rebuild_guard_failed
        [ "$optional_rc" -ne 75 ] || cs_setup_reason=rebuild_insufficient_time_budget
        echo "WARN: optional source dependency guard ended rc=$optional_rc reason=$cs_setup_reason; continuing to helper verification" >&2
      }
else
  echo "WARN: optional source dependencies skipped reason=$cs_setup_reason" >&2
fi

export MG_SOURCE_MANIFEST_ID="${ROUND}/S${SHARD}/${ATTEMPT_ID}/source_manifest.json"
mg_guard source-manifest "$MG_BUILD_IDLE_SECONDS" "$MG_BUILD_MAX_SECONDS" \
  bash -c 'source /opt/MetricGuard/scripts/ec2/provenance_upload.sh; mg_create_source_manifest "$@"' bash \
  "$SHAS_FILE" /tmp/source_manifest.json "$REPOS_DIR" "$MG_SOURCE_MANIFEST_ID" \
  "$SUBMOD_REC" 1 "${#eligible_repositories[@]}" "${eligible_repositories[@]}" || {
    FAILURE_REASON="source_provenance_preflight_failed"
    echo "ERROR: source state cannot be published canonically; scan not started"
    exit 1
  }
mg_guard source-ownership "$MG_BUILD_IDLE_SECONDS" "$MG_BUILD_MAX_SECONDS" chown -R ec2-user:ec2-user /opt/MetricGuard

set +x
ACT_STATUS=secret_fetch_failed
timeout 120 aws secretsmanager get-secret-value --region "$REGION" \
  --secret-id metricguard/prelaunch-smoke-prod \
  --query SecretString --output text 2>/dev/null \
  | python3 -c 'import sys,json;print(json.load(sys.stdin).get("enterprise_license_key",""))' \
  > /home/ec2-user/.mg_ent_key 2>/dev/null || true
chown ec2-user:ec2-user /home/ec2-user/.mg_ent_key 2>/dev/null || true
chmod 600 /home/ec2-user/.mg_ent_key 2>/dev/null || true
if [ -s /home/ec2-user/.mg_ent_key ]; then
  if timeout 120 su - ec2-user -c \
    'cd /opt/MetricGuard && source .venv/bin/activate && metricguard activate < ~/.mg_ent_key' \
    > /tmp/mg_activate.log 2>&1; then
    ACT_STATUS=activated
  else
    ACT_STATUS=activate_failed
  fi
fi
if [ "$MG_EC2_UPLOAD" != "1" ]; then
  rm -f /home/ec2-user/.mg_ent_key
fi
MG_LIC_ENV="MG_FORCE_ENTERPRISE=1"
if [ "$ACT_STATUS" = "activated" ]; then
  MG_LIC_ENV=""
fi
printf '{"shard":"S%s","round":"%s","activation_status":"%s","licensed_run":%s}\n' \
  "$SHARD" "$ROUND" "$ACT_STATUS" \
  "$([ "$ACT_STATUS" = "activated" ] && echo true || echo false)" \
  > /tmp/mg_activation_status.json
# Verify once after source setup and before the first scan. All timeout,
# refusal and storage failures start the scan with the C# resolver disabled.
cs_gate_rc=0
cs_checked_outcome="$MG_SSA_BUILD_PROVENANCE_WORK_FILE.checked.json"
if cs_gate_budget=$(source_guard_budget "$cs_gate_maximum" "$scan_start_reserve" 1) &&
    [ "$cs_gate_budget" -gt 0 ]; then
  mg_guard csharp-pre-scan "$cs_gate_budget" "$cs_gate_budget" \
    bash /opt/MetricGuard/scripts/ec2/build_ec2_ssa_engines.sh --csharp-check \
    "$MG_SSA_BUILD_PROVENANCE_WORK_FILE" /tmp/mg-cs-sdk-versions.txt "$cs_checked_outcome" "$cs_setup_reason" \
    || cs_gate_rc=$?
else
  cs_gate_rc=125
fi
case "$cs_gate_rc" in
  0|3|4)
    # Same-directory rename after the whole checker exits. On any failure
    # the terminal and EXIT publishers still read the prewritten safe file.
    if mv -f -- "$MG_SSA_BUILD_PROVENANCE_WORK_FILE" /tmp/ssa_build_provenance.json; then
      if [ -f "$cs_checked_outcome" ]; then
        mv -f -- "$cs_checked_outcome" /tmp/mg_cs_helper_rebuild.json \
          || echo "WARN: C# diagnostic outcome promotion failed" >&2
      fi
    else
      cs_gate_rc=6
    fi
    ;;
esac
CS_SSA_DISABLE_ENV=:
case "$cs_gate_rc" in
  0) cs_gate_reason="" ;;
  3) cs_gate_reason=helper_refused ;;
  4) cs_gate_reason=helper_disable_failed ;;
  5) cs_gate_reason=helper_provenance_write_failed ;;
  6) cs_gate_reason=helper_provenance_promotion_failed ;;
  124) cs_gate_reason=helper_gate_timed_out ;;
  125) cs_gate_reason=helper_gate_deadline_unavailable ;;
  *) cs_gate_reason=helper_gate_incomplete ;;
esac
if [ -n "$cs_gate_reason" ]; then
  CS_SSA_DISABLE_ENV="export MG_CS_SSA_DISABLED=1"
  echo "WARN: C# pre-scan helper verification rc=$cs_gate_rc reason=$cs_gate_reason; scan environment MG_CS_SSA_DISABLED=1" >&2
fi
mg_write_shard_provenance diagnostic-only in_progress
echo "=== Enterprise activation: $ACT_STATUS (fallback env: '$MG_LIC_ENV') ==="
tail -3 /tmp/mg_activate.log 2>/dev/null | grep -vi 'key' || true
set -x

echo "=== Starting r953+r954+r955 Combined shard S${SHARD} scan ==="
REPORT_DIR="/opt/MetricGuard/Reports/oss_${ROUND}"
SHARD_PREFIX="${S3_BUCKET}/${ROUND}/shard-S${SHARD}"
FAILURE_PREFIX="${SHARD_PREFIX}/attempt-${ATTEMPT_ID}-failed"
REPORT_PROGRESS_PREFIX="${SHARD_PREFIX}/attempt-${ATTEMPT_ID}-in-progress/reports"
mg_start_incremental_report_uploader "$REPORT_DIR" "$REPORT_PROGRESS_PREFIX"
# This helper runs from the pinned checkout: zero added user-data bytes.
mg_stop_live_scan_uploader() {
  if [ -n "${SCAN_LIVE_UPLOAD_PID:-}" ]; then
    kill -TERM "$SCAN_LIVE_UPLOAD_PID" 2>/dev/null || true
    # A broken optional observer must never hold up _DONE or the EXIT trap.
    local _poll
    for ((_poll = 0; _poll < 100; _poll++)); do
      kill -0 "$SCAN_LIVE_UPLOAD_PID" 2>/dev/null || break
      sleep 0.1
    done
    kill -KILL "$SCAN_LIVE_UPLOAD_PID" 2>/dev/null || true
    wait "$SCAN_LIVE_UPLOAD_PID" 2>/dev/null || true
    SCAN_LIVE_UPLOAD_PID=""
  fi
}
python3 scripts/ec2/live_scan_uploader.py "$SHARD_PREFIX" "$REGION" \
  </dev/null >/dev/null 2>&1 &
SCAN_LIVE_UPLOAD_PID=$!

set +e
# The login shell drops the root environment, so forward this switch explicitly.
# Unset keeps the pinned engine's default, including on recovery launches.
SOURCE_NAMESPACE_MEMO_ENV="unset MG_SOURCE_NAMESPACE_MEMO"
if [ "${MG_SOURCE_NAMESPACE_MEMO+x}" = "x" ]; then
  SOURCE_NAMESPACE_MEMO_ENV="export MG_SOURCE_NAMESPACE_MEMO=${MG_SOURCE_NAMESPACE_MEMO}"
fi
# MG_SCAN_HOST=shard-S<n>: the developer report's scan_host names the shard, never the instance's
# internal ip-10-0-*.ec2.internal hostname (Round1057 R7-189); it must ride this list, as the
# login shell below inherits nothing else.
# 2026-09-10 (coordinator, gomodflags C3): this `su -` login-shell boundary and its closed re-export allowlist are LOAD-BEARING — the root shell above exports GOFLAGS=-mod=mod for the private-module clone, and an ambient -mod=mod reaching a workspace-mode `go list` zeroes Go SSA on every multi-module repo (Mattermost: 183 findings → 0, 638 type errors). The allowlist omits GOFLAGS by accident; keep it omitted (never `sudo -E`, never `su` without the dash). The engine now also strips `-mod=` itself in workspace mode (go_scanner.py, `_GO_MOD_FLAG_RE`).
python3 /tmp/mg_stall_guard.py run --phase shard-wrapper --idle 600 --maximum "$((MG_INSTANCE_MAX_MINUTES * 60))" --log "/var/log/metricguard-shard-S${SHARD}-active.log" -- su - ec2-user -c "cd /opt/MetricGuard && source .venv/bin/activate && export PATH=/tmp/mg_guard/bin:/usr/local/go/bin:/usr/share/dotnet:\$PATH DOTNET_ROOT=/usr/share/dotnet MG_GUARD_DIR=/tmp/mg_guard MG_SCAN_SEQUENCE_BASE=${MG_SCAN_SEQUENCE_BASE:-1} MG_REPO_IDLE_SECONDS=${MG_REPO_IDLE_SECONDS} GOMODCACHE=/opt/MetricGuard/.gomodcache GOCACHE=/opt/MetricGuard/.gocache FORCE_COLOR=1 FORCE_TERMINAL=1 TERM=xterm-256color TZ=Asia/Jerusalem MG_JAVA_AUTO_RESOLVE_DEPS=${MG_JAVA_AUTO_RESOLVE_DEPS} MG_JAVA_MAVEN_TIMEOUT=2400 MG_CS_AUTO_RESTORE_DEPS=${MG_CS_AUTO_RESTORE_DEPS} MG_EC2_UPLOAD=${MG_EC2_UPLOAD} MG_SEMGREP_EXPERIMENTAL=${MG_SEMGREP_EXPERIMENTAL} MG_GO_CLOSED_SET_INDEX=${MG_GO_CLOSED_SET_INDEX} MG_GO_TRACE_PARALLEL=${MG_GO_TRACE_PARALLEL} MG_COFIRE_TIE_DEBUG=${MG_COFIRE_TIE_DEBUG} MG_SCAN_TASK_SLOW_FILE=/opt/MetricGuard/scan_task_slow_census.jsonl MG_SEMGREP_FILE_BUDGET_S=${MG_SEMGREP_FILE_BUDGET_S} MG_TS_SSA_PROJECT_PARALLEL=${TS_SSA_PROJECT_PARALLEL} && unset MG_CS_SSA_BINARY MG_CS_SSA_DISABLED && ${CS_SSA_DISABLE_ENV:-:} && ${SOURCE_NAMESPACE_MEMO_ENV} && ${MG_TS_SSA_MAX_OLD_SPACE_MB:+MG_TS_SSA_MAX_OLD_SPACE_MB=$MG_TS_SSA_MAX_OLD_SPACE_MB }${V8_ENV_PREFIX}${MG_LIC_ENV} MG_INTERNAL_SCAN_TIMING=1 MG_SCAN_PHASE_TIMING=${SCAN_PHASE_TIMING} MG_SCAN_ROUND=${ROUND} MG_SCAN_SHARD_ID=S${SHARD} MG_SCAN_HOST=shard-S${SHARD} MG_SCAN_ATTEMPT_ID=${ATTEMPT_ID} MG_SCAN_COMPLETION_STATUS=in_progress MG_REPORT_ARTIFACT_STATUS=diagnostic-only MG_SOURCE_MANIFEST_PATH=/tmp/source_manifest.json MG_SOURCE_MANIFEST_ID=${MG_SOURCE_MANIFEST_ID} MG_ENGINE_COMMIT=${HEAD_SHA} MG_RULE_REVISION=${MG_RULE_REVISION} MG_SCAN_TIMEOUT=${SCAN_TIMEOUT} script -q -e -f -c 'bash scripts/oss_scan_simple.sh ${WORKERS}' /dev/null"
SCAN_EXIT=$?
mg_stop_live_scan_uploader
# Attempt the terminal snapshot while mandatory validation/publication runs.
# This never blocks that work; teardown below cancels a still-running copy.
python3 scripts/ec2/live_scan_uploader.py "$SHARD_PREFIX" "$REGION" --once \
  </dev/null >/dev/null 2>&1 &
SCAN_LIVE_UPLOAD_PID=$!
set -e
echo "=== Scan exit: ${SCAN_EXIT} ==="
GUARD_STATE=FAILED
[ "$SCAN_EXIT" -ne 0 ] || GUARD_STATE=STARTED
python3 /tmp/mg_stall_guard.py finalize "/var/log/metricguard-shard-S${SHARD}-active.log" "$GUARD_STATE"
mg_s3_cp_retry /tmp/mg_guard/repo_status.json "$SHARD_PREFIX/repo_status.json" || exit 1
mg_s3_cp_retry /tmp/mg_guard/heartbeat.json "$SHARD_PREFIX/heartbeat.json" || exit 1
mg_stop_incremental_report_uploader "$REPORT_DIR" "$REPORT_PROGRESS_PREFIX"

REPORT_COUNT=$(find "$REPORT_DIR" -maxdepth 1 -name 'mg_*_executive.md' 2>/dev/null | wc -l | tr -d '[:space:]')
SHARD_PARTITION_DIR=$(mktemp -d /tmp/mg-shard-partition.XXXXXX)
SHARD_WRAPPER_LOG="/var/log/metricguard-shard-S${SHARD}-active.log"
SSA_HEALTH_EXIT=0
# A nonzero wrapper has no authority to grant repository publication.
shard_wrapper_completed() { [ "$SCAN_EXIT" -eq 0 ]; }
if shard_wrapper_completed; then
  SSA_HEALTH_RESULT=$(mg_guard health-validation 300 1800 \
    python3 -m scripts.ec2.shard_repository_outcome prepare \
    "$REPORT_DIR" "$REPOS_DIR" "$SHAS_FILE" /tmp/source_manifest.json \
    "$SHARD_WRAPPER_LOG" "$SHARD_PARTITION_DIR") || SSA_HEALTH_EXIT=$?
else
  SSA_HEALTH_RESULT=$(mg_guard health-validation 300 1800 python3 scripts/ec2/validate_ts_ssa_shard_health.py \
    "$REPORT_DIR" "$SHARD_COUNT" --source-root "$REPOS_DIR") || SSA_HEALTH_EXIT=$?
fi
echo "=== Reports: executive=${REPORT_COUNT} expected=${SHARD_COUNT} ==="
echo "=== SSA health: ${SSA_HEALTH_RESULT} ==="
printf '%s\n' "$SSA_HEALTH_RESULT" >/tmp/ssa_health.txt

echo "### SOURCE ATTRIBUTION (warn-only) ###"
set +e
# The clones were handed to ec2-user before the scan. Git rejects root's
# ls-tree against those repos as dubious ownership, so audit as their owner.
printf -v ATTRIBUTION_REPORT_DIR '%q' "$REPORT_DIR"
printf -v ATTRIBUTION_REPOS_DIR '%q' "$REPOS_DIR"
mg_guard source-attribution 300 1800 su - ec2-user -c "cd /opt/MetricGuard && .venv/bin/python scripts/ec2/assert_report_source_attribution.py ${ATTRIBUTION_REPORT_DIR} ${ATTRIBUTION_REPOS_DIR} --warn-only" 2>&1
echo "### SOURCE ATTRIBUTION exit=$? ###"
set -e

# Consumed by active_shard_exit(), which is defined in the sourcing user data.
# shellcheck disable=SC2034
PROVENANCE_EXIT_PREFIX="$FAILURE_PREFIX"
SHARD_SUCCESS=0
SHARD_MIXED_MARKER="$SHARD_PARTITION_DIR/_FINISHED_WITH_EXCEPTIONS"
if shard_wrapper_completed && [ "$SSA_HEALTH_EXIT" -eq 0 ]; then
  if [ -f "$SHARD_MIXED_MARKER" ]; then
    SHARD_SUCCESS=1
  elif [ "$REPORT_COUNT" -eq "$SHARD_COUNT" ]; then
    SHARD_SUCCESS=1
  fi
fi

mg_require_shard_running
# Stop the rolling root-status writer before publishing either terminal snapshot.
if [ "$SHARD_SUCCESS" -eq 1 ] && [ -n "${LIVE_LOG_UPLOAD_PID:-}" ]; then
  kill "$LIVE_LOG_UPLOAD_PID" 2>/dev/null || true
  wait "$LIVE_LOG_UPLOAD_PID" 2>/dev/null || true
  LIVE_LOG_UPLOAD_PID=""
fi
if [ "$SHARD_SUCCESS" -eq 1 ] && [ -f "$SHARD_MIXED_MARKER" ]; then
  mg_publish_mixed_shard "$SHARD_PARTITION_DIR"
elif [ "$SHARD_SUCCESS" -eq 1 ]; then
  canonical_provenance_rc=0
  mg_publish_provenance_sidecars "$SHARD_PREFIX" canonical completed \
    "$SHARD_PREFIX/ssa_build_provenance.json" "" \
    "$SHARD_PARTITION_DIR" || canonical_provenance_rc=$?
  if [ "$canonical_provenance_rc" -ne 0 ]; then
    mg_canonical_upload_failed "$(mg_canonical_sidecar_stage "$canonical_provenance_rc")"
  fi
  python3 /tmp/mg_stall_guard.py finalize "$SHARD_PARTITION_DIR/wrapper.log" DONE &&
    cp "$MG_GUARD_DIR/repo_status.json" "$SHARD_PARTITION_DIR/repo_status.json" ||
    mg_canonical_upload_failed repo_status
  python3 -m scripts.ec2.shard_repository_outcome prepare-report-set "$SHARD_PARTITION_DIR" ||
    mg_canonical_upload_failed report_set
  mg_s3_sync_retry "$SHARD_PARTITION_DIR/finished/reports/" "$SHARD_PREFIX/" || {
    FAILURE_REASON="canonical_report_upload_failed"
    printf '%s\n' reports > /tmp/mg_upload_failure_stage
    exit 1
  }
  # The validator's exit 0 proves the SSA receipts are exact; it does not say
  # coverage was complete. Print the coverage the public reports themselves
  # state (the validator counts it with the same scan-health contract the
  # reports are built from). `ssa_health=healthy` stays one round as a
  # deprecated alias for tooling that still greps it.
  COVERAGE_TALLIES=$(printf '%s\n' "$SSA_HEALTH_RESULT" | tail -n 1 | grep -oE \
    'ssa_receipts=valid coverage_complete=[0-9]+ coverage_gaps_attributed=[0-9]+ coverage_gaps_unattributed=[0-9]+ public_degraded=[0-9]+' \
    || true)
  [ -n "$COVERAGE_TALLIES" ] || COVERAGE_TALLIES="ssa_receipts=valid coverage=unreported"
  repo_shas_digest=$(python3 -c 'import json, sys; print(json.load(sys.stdin)["sidecars"]["repo_shas_sha256"])' \
    <"$SHARD_PARTITION_DIR/provenance/shard_provenance.json")
  printf 'SHARD_S%s_COMPLETE reports=%s expected=%s %s ssa_health=healthy engine=%s map=%s attempt=%s\n' \
    "$SHARD" "$REPORT_COUNT" "$SHARD_COUNT" "$COVERAGE_TALLIES repo_shas_sha256=$repo_shas_digest" \
    "$HEAD_SHA" "$EXPECTED_MAP_SHA" "$ATTEMPT_ID" > /tmp/shard_done.message
  mg_stamp_terminal_marker /tmp/shard_done.message /tmp/shard_done || exit 1
else
  mg_publish_failed_attempt_retry "$REPORT_DIR" "$FAILURE_PREFIX" \
    "$FAILURE_PREFIX/reports/" || {
    FAILURE_REASON="failed_attempt_publication_failed"
    printf '%s\n' failed_attempt > /tmp/mg_upload_failure_stage
    exit 1
  }
  # Consumed by active_shard_exit() after this sourced helper returns nonzero.
  # shellcheck disable=SC2034
  FAILURE_REASON="scan_or_ssa_health_failed reports=${REPORT_COUNT} exit=${SCAN_EXIT} ssa_health=${SSA_HEALTH_RESULT}"
  exit 1
fi
if [ ! -f "$SHARD_MIXED_MARKER" ]; then
  mg_s3_cp_retry "$SHARD_PARTITION_DIR/wrapper.log" \
    "$SHARD_PREFIX/shard-S${SHARD}.log" || mg_canonical_upload_failed shard_log
  if [ -f /opt/MetricGuard/scan_task_slow_census.jsonl ]; then
    timeout 15 aws s3 cp /opt/MetricGuard/scan_task_slow_census.jsonl \
      "$SHARD_PREFIX/scan_task_slow_census.jsonl" --region "$REGION" --only-show-errors || true
  fi
  if [ -n "$MG_M2_S3_CACHE" ] && [ -d /home/ec2-user/.m2/repository ]; then
    timeout 900 aws s3 sync /home/ec2-user/.m2/repository "$MG_M2_S3_CACHE" \
      --size-only --region "$REGION" --quiet || echo "WARN: m2 cache sync-back failed"
  fi
  mg_s3_cp_retry "$SHARD_PARTITION_DIR/repo_status.json" "$SHARD_PREFIX/repo_status.json" ||
    mg_canonical_upload_failed repo_status
  mg_s3_cp_retry /tmp/mg_guard/heartbeat.json "$SHARD_PREFIX/heartbeat.json" || exit 1
fi

if declare -F mg_stop_live_scan_uploader >/dev/null 2>&1; then
  mg_stop_live_scan_uploader
fi
# Read the stored evidence after report sync and before any terminal put.
# A failed check here cannot be an unacknowledged terminal write.
canonical_provenance_rc=0
if [ -f "$SHARD_MIXED_MARKER" ]; then
  finished_prefix="$SHARD_PREFIX/attempt-${ATTEMPT_ID}-finished"
  mg_readback_shard_object "$SHARD_PARTITION_DIR/repo_status.json" \
    "$finished_prefix/repo_status.json" "finished repository status" || mg_mixed_upload_failed repo_status
  mg_verify_report_set "$SHARD_PARTITION_DIR" "$SHARD_MIXED_MARKER" ||
    mg_mixed_upload_failed report_set
  mg_verify_canonical_sidecars "$SHARD_PARTITION_DIR" "$finished_prefix" || canonical_provenance_rc=$?
  if [ "$canonical_provenance_rc" -ne 0 ]; then
    mg_mixed_upload_failed "$(mg_canonical_sidecar_stage "$canonical_provenance_rc")"
  fi
else
  mg_verify_report_set "$SHARD_PARTITION_DIR" /tmp/shard_done ||
    mg_canonical_upload_failed report_set
  mg_verify_canonical_sidecars "$SHARD_PARTITION_DIR" "$SHARD_PREFIX" || canonical_provenance_rc=$?
  if [ "$canonical_provenance_rc" -ne 0 ]; then
    mg_canonical_upload_failed "$(mg_canonical_sidecar_stage "$canonical_provenance_rc")"
  fi
fi
mg_claim_finished_terminal
terminal_exit=0
if [ -f "$SHARD_MIXED_MARKER" ]; then
  terminal_status="$SHARD_PARTITION_DIR/repo_status.json"
  terminal_destination="$SHARD_PREFIX/_FINISHED_WITH_EXCEPTIONS"
  mg_s3_cp_retry "$SHARD_MIXED_MARKER" "$terminal_destination" ||
    mg_reconcile_finished_marker "$SHARD_MIXED_MARKER" "$terminal_destination" mixed_marker ||
    terminal_exit=1
else
  terminal_status="$SHARD_PARTITION_DIR/repo_status.json"
  mg_s3_cp_retry /tmp/shard_done "$SHARD_PREFIX/_DONE" ||
    mg_reconcile_finished_marker /tmp/shard_done "$SHARD_PREFIX/_DONE" done_marker ||
    terminal_exit=1
fi
if [ "$terminal_exit" -ne 0 ]; then
  # The marker might be present. Disarm the EXIT writer before status or teardown.
  trap - EXIT
  mg_record_terminal_unconfirmed "$terminal_status"
  SHARD_SUCCESS=0
fi

trap - EXIT
touch /tmp/mg_deadline_cancelled || true
# Cancel the preparatory uploader by its recorded sleep PID. The independent
# hard shutdown arm stays alive until the machine actually terminates.
if [ -r /run/mg_ec2_watchdog_sleep.pid ]; then
  kill "$(cat /run/mg_ec2_watchdog_sleep.pid)" 2>/dev/null || true
fi
wait "${WATCHDOG_PID:-}" 2>/dev/null || true
kill "${LIVE_LOG_UPLOAD_PID:-}" 2>/dev/null || true
wait "${LIVE_LOG_UPLOAD_PID:-}" 2>/dev/null || true
kill "${SPOT_WATCH_PID:-}" 2>/dev/null || true
wait "${SPOT_WATCH_PID:-}" 2>/dev/null || true

echo "=== r953+r954+r955 Combined Shard S${SHARD} finished success=${SHARD_SUCCESS} — shutting down ===" || true
# Terminal processing is finished. The hard deadline still shuts down the
# instance if the immediate request fails.
shutdown -h now || { echo "WARN: shutdown request failed; hard deadline remains armed" >&2 || true; }

if [ "$terminal_exit" -ne 0 ]; then
  exit "$terminal_exit"
fi
