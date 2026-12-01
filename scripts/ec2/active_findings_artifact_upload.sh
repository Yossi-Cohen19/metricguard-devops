#!/usr/bin/env bash
# Durable artifact-upload helpers for the active-findings EC2 shard runner.

# Report identity is decided by CONTENT, never by the ``.dev.json`` suffix:
# trigger.dev's PUBLIC report is mg_trigger.dev.json and its developer report is
# mg_trigger.dev.dev.json.  A public report declares schema_version + the
# public report_kind (its FIRST report_kind: the developer report and the raw
# envelope declare kinds of their own) in its first bytes; the CLI's
# projection-failure stub ({schema_version, error, provenance}) stands in for
# one.  A report_kind no writer emits is an error, never skipped and never
# public (the rule of scripts/audit/public_report_corpus.py public_state).
# Exit 0 public, 1 not public (or unreadable), 2 unrecognised report_kind.
mg_is_public_report() {
  python3 - "$1" <<'PY' >/dev/null
import re
import sys

KNOWN_REPORT_KINDS = {
    "metricguard_cardinality_public_report",
    "metricguard_cardinality_developer_report",
    "metricguard_cardinality_raw_envelope",
}


def classify(path):
    """public / other / unrecognised: the rule of public_report_corpus.public_state."""
    try:
        with open(path, "rb") as handle:
            prefix = handle.read(4096)
    except OSError:
        return "other"
    kind = re.search(rb'"report_kind"\s*:\s*"([^"\\]*)"', prefix)
    if kind is not None:
        value = kind.group(1).decode("utf-8", "replace")
        if value not in KNOWN_REPORT_KINDS:
            print(f"unrecognised report_kind '{value}' in {path}", file=sys.stderr)
            return "unrecognised"
        public = b'"schema_version"' in prefix and value == "metricguard_cardinality_public_report"
        return "public" if public else "other"
    # The CLI's projection-failure stub stands in for the public report.
    stub = (
        re.match(rb'^\s*\{\s*"schema_version"\s*:\s*"metricguard\.public_report\.[^"\\]*"\s*,\s*"error"\s*:', prefix)
        and b'"report_kind"' not in prefix
        and b'"findings"' not in prefix
    )
    return "public" if stub else "other"


sys.exit({"public": 0, "other": 1, "unrecognised": 2}[classify(sys.argv[1])])
PY
}

# Number of public reports (one per scanned repository) in a report directory.
# Prints nothing and returns 2 when a report carries an unrecognised report_kind
# (each one is named on stderr): the count is not trustworthy then.
mg_count_public_reports() {
  local report_dir="$1" path count=0 unrecognised=0 rc
  for path in "$report_dir"/mg_*.json; do
    [ -f "$path" ] || continue
    rc=0
    mg_is_public_report "$path" || rc=$?
    case "$rc" in
      0) count=$((count + 1)) ;;
      2) unrecognised=$((unrecognised + 1)) ;;
    esac
  done
  [ "$unrecognised" -eq 0 ] || return 2
  printf '%s\n' "$count"
}

mg_s3_cp_retry() {
  local source="$1" destination="$2" attempt
  for attempt in 1 2 3; do
    timeout 45 aws s3 cp "$source" "$destination" --region "$REGION" --only-show-errors && return 0
    sleep "$attempt"
  done
  return 1
}

mg_stamp_terminal_marker() {
  local guard=/tmp/mg_stall_guard.py
  if [ ! -f "$guard" ]; then
    guard="$(dirname "${BASH_SOURCE[0]}")/stall_guard.py"
    [ -f "$guard" ] || guard=scripts/ec2/stall_guard.py
  fi
  MG_GUARD_DIR="${MG_GUARD_DIR:-/tmp/mg_guard}" \
    python3 "$guard" stamp-marker "$1" "$2"
}

mg_s3_sync_retry() {
  local source="$1" destination="$2" attempt
  for attempt in 1 2 3; do
    timeout 90 aws s3 sync "$source" "$destination" --exclude "oss_round*/*" \
      --region "$REGION" --only-show-errors && return 0
    sleep "$attempt"
  done
  return 1
}

mg_require_shard_running() {
  local owner=""
  if [ -L /tmp/mg_terminal_owner ]; then
    owner="$(readlink /tmp/mg_terminal_owner)"
  fi
  if [ "$owner" = watchdog ] || [ -e /tmp/mg_watchdog_fired ]; then
    FAILURE_REASON=watchdog_timeout
    exit 124
  fi
  if [ "$owner" = spot ] || [ -e /tmp/mg_spot_interrupted ]; then
    FAILURE_REASON=spot_interrupted
    exit 1
  fi
}

# The claim stays for the lifetime of this instance attempt. Creating the
# link publishes the owner's identity atomically before any terminal transfer.
mg_claim_terminal() {
  ln -sn "$1" /tmp/mg_terminal_owner 2>/dev/null
}

mg_claim_finished_terminal() {
  mg_require_shard_running
  mg_claim_terminal publication && return 0
  mg_require_shard_running
  FAILURE_REASON=terminal_claim_failed
  exit 1
}

mg_mixed_upload_failed() {
  local stage="$1"
  mg_require_shard_running
  FAILURE_REASON="mixed_${stage}_upload_failed"
  printf '%s\n' "$stage" > /tmp/mg_upload_failure_stage
  exit 1
}

mg_canonical_upload_failed() {
  local stage="$1"
  FAILURE_REASON="canonical_${stage}_upload_failed"
  printf '%s\n' "$stage" > /tmp/mg_upload_failure_stage
  exit 1
}

# A publication owner may fall back only after the store confirmed absence.
# The launcher's EXIT and watchdog also claim the slot before writing.
mg_failure_terminal_allowed() {
  local owner
  [ -L /tmp/mg_terminal_owner ] || return 0
  owner="$(readlink /tmp/mg_terminal_owner)" || return 1
  case "$owner" in
    failure) return 0 ;;
    publication) [ -f /tmp/mg_finished_marker_absent ] ;;
    *) return 1 ;;
  esac
}

# GetObject returns the bytes and distinguishes NoSuchKey from access or
# transport errors. A timeout or an unexpected body cannot authorize fallback.
mg_readback_finished_marker() {
  mg_readback_shard_object "$1" "$2" "finished marker"
}

mg_readback_shard_object() {
  local expected="$1" object="${2#s3://}" description="$3" mode="${4:-bytes}"
  local scratch attempt rc actual result=2 seconds=15
  [ "$mode" != sha256 ] || seconds=45
  scratch="$(mktemp -d /tmp/mg-terminal-readback.XXXXXX)" || return 2
  for attempt in 1 2 3; do
    rc=0
    AWS_MAX_ATTEMPTS=1 timeout -k 1 "$seconds" aws s3api get-object \
      --bucket "${object%%/*}" --key "${object#*/}" --region "$REGION" \
      "$scratch/object" >/dev/null 2>"$scratch/error" || rc=$?
    if [ "$rc" -eq 0 ]; then
      if [ "$mode" = sha256 ]; then
        if actual=$(sha256sum < "$scratch/object") && [ "${actual%% *}" = "$expected" ]; then
          result=0
        fi
      elif cmp -s "$expected" "$scratch/object"; then
        result=0
      fi
      if [ "$result" -ne 0 ]; then
        echo "WARN: ${description} read-back differs: $2" >&2
      fi
      break
    fi
    if { [ "$rc" -eq 254 ] || [ "$rc" -eq 255 ]; } && \
       grep -q '^An error occurred (NoSuchKey) when calling the GetObject operation:' "$scratch/error"; then
      result=1
      break
    fi
    cat "$scratch/error" >&2
    [ "$attempt" -eq 3 ] || sleep "$attempt"
  done
  rm -f -- "$scratch/object" "$scratch/error"
  rmdir -- "$scratch"
  return "$result"
}

# Get each positive-custody object once. The sync acknowledgment does not
# attest its body, including when sync skips a same-size object on a retry.
mg_verify_report_set() {
  local stage="$1" marker="$2" inventory digest key
  inventory=$(python3 -m scripts.ec2.shard_repository_outcome attach-report-set "$stage" "$marker") ||
    return 1
  [ -n "$inventory" ] || return 1
  while IFS=$'\t' read -r digest key; do
    mg_require_shard_running
    mg_readback_shard_object "$digest" "$SHARD_PREFIX/$key" "published $key" sha256 || return 1
  done <<< "$inventory"
}

mg_verify_canonical_sidecars() {
  local stage="$1" prefix="$2"
  mg_require_unchanged_repo_shas "$stage/repo_shas.json" || return 5
  mg_readback_shard_object "$stage/provenance/source_manifest.json" \
    "$prefix/source_manifest.json" "source manifest" || return 3
  mg_readback_shard_object "$stage/provenance/ssa_build_provenance.json" \
    "$prefix/ssa_build_provenance.json" "SSA build sidecar" || return 4
  mg_readback_shard_object "$stage/provenance/shard_provenance.json" \
    "$prefix/shard_provenance.json" "shard provenance" || return 1
  # Check the map last, and catch live input drift while GetObject was running.
  mg_readback_shard_object "$stage/repo_shas.json" "$prefix/repo_shas.json" "repository SHA map" || return 5
  mg_require_unchanged_repo_shas "$stage/repo_shas.json" || return 5
}

mg_canonical_sidecar_stage() {
  case "$1" in
    3) echo source_manifest ;;
    4) echo ssa_build ;;
    5) echo repo_shas ;;
    *) echo provenance ;;
  esac
}

mg_reconcile_finished_marker() {
  local marker="$1" destination="$2" stage="$3" readback=0
  mg_readback_finished_marker "$marker" "$destination" || readback=$?
  case "$readback" in
    0) return 0 ;;
    1)
      if touch /tmp/mg_finished_marker_absent; then
        export FAILURE_REASON="${stage}_upload_failed"
        printf '%s\n' "$stage" > /tmp/mg_upload_failure_stage
        exit 1
      fi
      ;;
  esac
  export FAILURE_REASON=terminal_unconfirmed
  return 1
}

mg_record_terminal_unconfirmed() {
  local status="$1" note=/tmp/mg_terminal_unconfirmed_status.json
  echo "ERROR: terminal_unconfirmed shard=${MG_SCAN_SHARD_ID} attempt=${ATTEMPT_ID}" >&2
  # Preserve the immutable status bytes bound by a mixed marker. Only the
  # mutable root observer gets this diagnostic, which does not grant custody.
  if python3 - "$status" "$note" <<'PY'
import json
import sys
from pathlib import Path

from scripts.ec2.stall_guard import write_json

status = json.loads(Path(sys.argv[1]).read_bytes())
status["terminal_unconfirmed"] = True
write_json(Path(sys.argv[2]), status)
PY
  then
    mg_s3_cp_retry "$note" "$SHARD_PREFIX/repo_status.json" || true
  fi
}

mg_publish_mixed_shard() {
  local stage="$1" wrapper_log="$2"
  local finished="$SHARD_PREFIX/attempt-${ATTEMPT_ID}-finished"
  local held="$SHARD_PREFIX/attempt-${ATTEMPT_ID}-held"
  local published_reports="$stage/finished/reports" held_reports="$stage/held/reports"
  local provenance_rc=0

  mg_require_shard_running
  mg_publish_provenance_sidecars "$finished" canonical completed "" finished \
    "$stage" || provenance_rc=$?
  if [ "$provenance_rc" -ne 0 ]; then
    mg_mixed_upload_failed "$(mg_canonical_sidecar_stage "$provenance_rc")"
  fi
  mg_s3_cp_retry "$stage/repository_health.json" "$finished/repository_health.json" || \
    mg_mixed_upload_failed repository_health
  if [ -n "$(find "$held_reports" -maxdepth 1 -type f -print -quit)" ]; then
    mg_publish_provenance_sidecars "$held" diagnostic-only failed "" held || \
      mg_mixed_upload_failed held_provenance
    mg_s3_sync_retry "$held_reports/" "$held/reports/" || mg_mixed_upload_failed held_reports
  fi
  python3 -m scripts.ec2.shard_repository_outcome prepare-report-set "$stage" --wrapper "$wrapper_log" ||
    mg_mixed_upload_failed report_set
  mg_require_shard_running
  mg_s3_sync_retry "$published_reports/" "$finished/reports/" || mg_mixed_upload_failed reports
  mg_s3_cp_retry "$stage/wrapper.log" "$SHARD_PREFIX/shard-${MG_SCAN_SHARD_ID}.log" || \
    mg_mixed_upload_failed shard_log
  mg_s3_cp_retry "$stage/repo_status.json" "$finished/repo_status.json" && \
    mg_s3_cp_retry "$stage/repo_status.json" "$SHARD_PREFIX/repo_status.json" && \
    mg_s3_cp_retry "${MG_GUARD_DIR}/heartbeat.json" "$SHARD_PREFIX/heartbeat.json" || \
    mg_mixed_upload_failed repo_status
}

mg_publish_failed_attempt_retry() {
  local report_dir="$1" destination_prefix="$2" reports_destination="$3" attempt
  for attempt in 1 2 3; do
    mg_publish_failed_attempt "$report_dir" "$destination_prefix" \
      "$reports_destination" && return 0
    sleep "$attempt"
  done
  return 1
}

mg_write_local_artifact_evidence() {
  local report_dir="$1" output="$2" path
  printf 'path\tbytes\tsha256\n' > "$output"
  [ -d "$report_dir" ] || return 0
  find "$report_dir" -maxdepth 1 -type f -name 'mg_*' -print 2>/dev/null \
    | LC_ALL=C sort | while IFS= read -r path; do
        printf '%s\t%s\t%s\n' "$(basename "$path")" \
          "$(wc -c < "$path" | tr -d '[:space:]')" \
          "$(sha256sum "$path" | awk '{print $1}')"
      done >> "$output"
}

mg_upload_completed_reports_once() {
  local report_dir="$1" destination="$2" state_file="$3" evidence_file="$4"
  local failure_file="$5" public stem repo file uploaded rc side_rc failure_line
  mkdir -p "$(dirname "$state_file")"
  touch "$state_file" "$failure_file"
  [ -d "$report_dir" ] || return 0
  for public in "$report_dir"/mg_*.json; do
    [ -f "$public" ] || continue
    # mg_<repo>.json is the public side of a pair when its developer sibling
    # mg_<repo>.dev.json exists and is not itself a public report (by content).
    # No suffix test: a developer report has no .dev.json sibling of its own,
    # and trigger.dev's PUBLIC report mg_trigger.dev.json pairs with
    # mg_trigger.dev.dev.json.
    stem="${public%.json}"
    repo="$(basename "$stem")"
    repo="${repo#mg_}"
    grep -Fxq "$repo" "$state_file" && continue
    [ -s "${stem}.dev.json" ] && [ -s "${stem}_executive.md" ] && \
      [ -s "${stem}.scan_log" ] || continue
    mg_is_public_report "${stem}.dev.json" && continue
    rc=$?
    # rc 1 = not public; 2 = an unrecognised report_kind. An unrecognised kind
    # on either side is recorded as a failure and the pair is not uploaded
    # incrementally (never paired as if the kind were known).
    side_rc=0
    mg_is_public_report "$public" || side_rc=$?
    if [ "$rc" -eq 2 ] || [ "$side_rc" -eq 2 ]; then
      failure_line="$(printf '%s\tunrecognised_report_kind' "$repo")"
      grep -Fxq "$failure_line" "$failure_file" || \
        printf '%s\n' "$failure_line" >> "$failure_file"
      continue
    fi
    python3 -c 'import json,sys; json.load(open(sys.argv[1])); json.load(open(sys.argv[2]))' \
      "$public" "${stem}.dev.json" >/dev/null 2>&1 || continue
    uploaded=1
    for file in "$public" "${stem}.dev.json" "${stem}_executive.md" "${stem}.scan_log"; do
      if ! mg_s3_cp_retry "$file" "${destination}/$(basename "$file")"; then
        printf '%s\t%s\tupload_failed\n' "$repo" "$(basename "$file")" >> "$failure_file"
        uploaded=0
      fi
    done
    if [ "$uploaded" -eq 1 ]; then
      printf '%s\n' "$repo" >> "$state_file"
      printf '%s\t%s\tuploaded\n' "$repo" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
        >> "$evidence_file"
    fi
  done
}

mg_start_incremental_report_uploader() {
  local report_dir="$1" destination="$2"
  MG_REPORT_UPLOAD_STATE=/tmp/mg_completed_report_uploads.list
  MG_REPORT_UPLOAD_EVIDENCE=/tmp/mg_completed_report_uploads.tsv
  MG_REPORT_UPLOAD_FAILURES=/tmp/mg_report_upload_failures.tsv
  MG_REPORT_UPLOAD_STOP=/tmp/mg_report_upload_stop
  rm -f "$MG_REPORT_UPLOAD_STATE" "$MG_REPORT_UPLOAD_EVIDENCE" \
    "$MG_REPORT_UPLOAD_FAILURES" "$MG_REPORT_UPLOAD_STOP"
  printf 'repo\tuploaded_at\tstatus\n' > "$MG_REPORT_UPLOAD_EVIDENCE"
  (
    set +x
    while [ ! -e "$MG_REPORT_UPLOAD_STOP" ]; do
      mg_upload_completed_reports_once "$report_dir" "$destination" \
        "$MG_REPORT_UPLOAD_STATE" "$MG_REPORT_UPLOAD_EVIDENCE" \
        "$MG_REPORT_UPLOAD_FAILURES" || true
      sleep 10
    done
  ) &
  REPORT_UPLOAD_PID=$!
}

mg_stop_incremental_report_uploader() {
  local report_dir="$1" destination="$2"
  touch "$MG_REPORT_UPLOAD_STOP"
  pkill -P "${REPORT_UPLOAD_PID:-}" 2>/dev/null || true
  if [ -n "${REPORT_UPLOAD_PID:-}" ]; then
    kill -TERM "$REPORT_UPLOAD_PID" 2>/dev/null || true
    local poll
    for ((poll = 0; poll < 100; poll++)); do
      kill -0 "$REPORT_UPLOAD_PID" 2>/dev/null || break
      sleep 0.1
    done
    kill -KILL "$REPORT_UPLOAD_PID" 2>/dev/null || true
    wait "$REPORT_UPLOAD_PID" 2>/dev/null || true
  fi
  mg_upload_completed_reports_once "$report_dir" "$destination" \
    "$MG_REPORT_UPLOAD_STATE" "$MG_REPORT_UPLOAD_EVIDENCE" \
    "$MG_REPORT_UPLOAD_FAILURES" || true
}

mg_publish_upload_failure() {
  local report_dir="$1" shard_prefix="$2" attempt_id="$3" stage="$4"
  local attempt_prefix="${shard_prefix}/attempt-${attempt_id}-upload-failed"
  local report_count=0
  mg_failure_terminal_allowed || return 0
  report_count=$(mg_count_public_reports "$report_dir") || \
    report_count="unrecognised_report_kind"
  mg_write_local_artifact_evidence "$report_dir" /tmp/upload_evidence.tsv
  printf 'UPLOAD_FAILED shard=%s stage=%s reports=%s requested_engine=%s engine=%s map=%s attempt=%s evidence=%s/upload_evidence.tsv\n' \
    "${MG_SCAN_SHARD_ID:-unknown}" "$stage" "$report_count" \
    "${MG_SCAN_REQUESTED_ENGINE:-unknown}" "${HEAD_SHA:-unverified}" \
    "${MG_SCAN_SHARD_MAP_SHA256:-unknown}" "$attempt_id" "$attempt_prefix" \
    > /tmp/shard_upload_failed.message
  mg_stamp_terminal_marker /tmp/shard_upload_failed.message /tmp/shard_upload_failed || return 1
  mg_s3_cp_retry /tmp/shard_upload_failed "${attempt_prefix}/_UPLOAD_FAILED" || true
  mg_s3_cp_retry /tmp/upload_evidence.tsv "${attempt_prefix}/upload_evidence.tsv" || true
  mg_s3_cp_retry /tmp/shard_upload_failed "${shard_prefix}/_UPLOAD_FAILED" || true
}

mg_publish_active_shard_failure() {
  local report_dir="$1" exit_prefix="$2" shard_prefix="$3" attempt_id="$4"
  local upload_stage
  mg_failure_terminal_allowed || return 0
  # The sourced shard helper owns this optional process; bootstrap failures
  # before it starts have no function/PID. Preserve the launcher's EXIT trap.
  if declare -F mg_stop_live_scan_uploader >/dev/null 2>&1; then
    mg_stop_live_scan_uploader
  fi
  if [ -f /opt/MetricGuard/scan_task_slow_census.jsonl ]; then
    timeout -k 1 15 aws s3 cp /opt/MetricGuard/scan_task_slow_census.jsonl \
      "${shard_prefix}/scan_task_slow_census.jsonl" --region "$REGION" \
      --only-show-errors || true
  fi

  if [ -d "$report_dir" ] && \
     find "$report_dir" -maxdepth 1 -name 'mg_*.json' -print -quit 2>/dev/null | grep -q .; then
    mg_finalize_report_provenance "$report_dir" diagnostic-only failed || true
  fi
  mg_publish_provenance_sidecars "$exit_prefix" diagnostic-only failed || true
  mg_s3_cp_retry "/var/log/metricguard-shard-${MG_SCAN_SHARD_ID}-active.log" \
    "${shard_prefix}/shard-${MG_SCAN_SHARD_ID}.log" || true
  if [ -s /tmp/mg_upload_failure_stage ]; then
    upload_stage=$(cat /tmp/mg_upload_failure_stage)
    case "$upload_stage" in
      source_manifest|ssa_build|repo_shas|provenance|repo_status)
        mg_s3_sync_retry "$report_dir/" "$exit_prefix/reports/" || true ;;
    esac
    mg_publish_upload_failure "$report_dir" "$shard_prefix" "$attempt_id" "$upload_stage"
  else
    mg_stamp_terminal_marker /tmp/shard_failed /tmp/shard_failed || return 1
    mg_s3_cp_retry /tmp/shard_failed "${exit_prefix}/_FAILED" || true
    mg_s3_cp_retry /tmp/shard_failed "${shard_prefix}/_FAILED" || true
  fi
}

mg_publish_spot_interruption() {
  local shard_prefix="$1" attempt_id="$2" report_dir="$3" log_file="$4"
  local engine="$5" map_sha="$6" notice="$7"
  local attempt_prefix="${shard_prefix}/attempt-${attempt_id}-spot-interrupted"
  [ ! -e /tmp/mg_watchdog_fired ] || return 0
  mg_claim_terminal spot || return 0
  touch /tmp/mg_spot_interrupted
  printf 'SPOT_INTERRUPTED shard=%s requested_engine=%s engine=%s map=%s attempt=%s notice=%s evidence=%s/spot_evidence.tsv\n' \
    "${MG_SCAN_SHARD_ID:-unknown}" "$engine" "${HEAD_SHA:-unverified}" "$map_sha" \
    "$attempt_id" "$notice" "$attempt_prefix" > /tmp/shard_spot_interrupted.message
  mg_stamp_terminal_marker /tmp/shard_spot_interrupted.message /tmp/shard_spot_interrupted || return 1
  # Marker first: even a short interruption window remains distinguishable.
  mg_s3_cp_retry /tmp/shard_spot_interrupted "${shard_prefix}/_SPOT_INTERRUPTED" || true
  mg_s3_cp_retry /tmp/shard_spot_interrupted "${attempt_prefix}/_SPOT_INTERRUPTED" || true
  mg_write_local_artifact_evidence "$report_dir" /tmp/spot_evidence.tsv
  mg_s3_cp_retry /tmp/spot_evidence.tsv "${attempt_prefix}/spot_evidence.tsv" || true
  [ ! -f "$log_file" ] || mg_s3_cp_retry "$log_file" "${attempt_prefix}/$(basename "$log_file")" || true
  [ ! -d "$report_dir" ] || timeout 75 aws s3 sync "$report_dir/" \
    "${attempt_prefix}/reports/" --exclude "oss_round*/*" --region "$REGION" \
    --only-show-errors || true
}

mg_start_spot_interruption_monitor() {
  local shard_prefix="$1" attempt_id="$2" report_dir="$3" log_file="$4"
  local engine="$5" map_sha="$6"
  (
    set +x
    while sleep 5; do
      imds_token=$(curl -fsS -m 2 -X PUT \
        -H 'X-aws-ec2-metadata-token-ttl-seconds: 60' \
        http://169.254.169.254/latest/api/token 2>/dev/null) || continue
      curl -fsS -m 2 -H "X-aws-ec2-metadata-token: ${imds_token}" \
        http://169.254.169.254/latest/meta-data/spot/instance-action \
        >/tmp/mg_spot_notice 2>/dev/null || continue
      mg_publish_spot_interruption "$shard_prefix" "$attempt_id" "$report_dir" \
        "$log_file" "$engine" "$map_sha" \
        "$(cat /tmp/mg_spot_notice 2>/dev/null || echo unknown)"
      break
    done
  ) &
  export SPOT_WATCH_PID=$!
}

if [ "${1:-}" = "spot-interrupted" ] && [ "$#" -eq 8 ]; then
  REGION="$2"
  HEAD_SHA="$7"
  export MG_SCAN_REQUESTED_ENGINE="$7"
  export MG_SCAN_SHARD_ID="${3##*/shard-}"
  export MG_SCAN_SHARD_MAP_SHA256="$8"
  mg_publish_spot_interruption "$3" "$4" "$5" "$6" "$7" "$8" \
    "$(cat /tmp/mg_spot_notice 2>/dev/null || echo unknown)"
fi
