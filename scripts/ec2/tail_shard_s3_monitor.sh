#!/usr/bin/env bash
# S3/EC2 fallback for VS Code shard tails when the scan fleet has zero ingress.
# This file is sourced by tail_shard.sh and tail_live_shard.sh.

metricguard_terminal_shard_marker() {
  local round="${1:?round is required}"
  local region="${2:?region is required}"
  local shard_id="${3:?shard id is required}"
  local bucket="${MG_SCAN_S3_BUCKET:-metricguard-mega-scans-REDACTED}"
  local prefix="s3://${bucket}/${round}/shard-${shard_id}"
  local marker marker_body found="" body=""
  for marker in _SPOT_INTERRUPTED _UPLOAD_FAILED _FAILED _DONE _FINISHED_WITH_EXCEPTIONS; do
    if marker_body=$(aws s3 cp "${prefix}/${marker}" - --region "${region}" 2>/dev/null); then
      if [ -n "$found" ]; then
        echo "${shard_id}: competing terminal markers ($found and $marker)" >&2
        return 2
      fi
      found="$marker"
      body="$marker_body"
    fi
  done
  case "$found" in
    _SPOT_INTERRUPTED) printf '%s\n%s: SPOT INTERRUPTED\n' "$body" "$shard_id"; return 4 ;;
    _UPLOAD_FAILED) printf '%s\n%s: UPLOAD FAILED\n' "$body" "$shard_id"; return 1 ;;
    _FAILED) printf '%s\n%s: FAILED\n' "$body" "$shard_id"; return 1 ;;
    _DONE) printf '%s\n%s: COMPLETE\n' "$body" "$shard_id"; return 0 ;;
    _FINISHED_WITH_EXCEPTIONS)
      printf '%s' "$body" | metricguard_display_mixed_marker "$shard_id" "$round" || return 2
      return 5 ;;
    *) return 3 ;;
  esac
}

metricguard_display_mixed_marker() {
  local root
  root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)" || return 2
  PYTHONPATH="$root${PYTHONPATH:+:$PYTHONPATH}" python3 -B -c '
import sys
from scripts.audit.public_report_corpus import decode_mixed_marker
shard, round_name = sys.argv[1:]
try:
    marker = decode_mixed_marker(sys.stdin.buffer.read())
    if (marker["shard"], marker["round"]) != (shard, round_name):
        raise ValueError("marker names another round or shard")
except ValueError as exc:
    sys.exit(f"{shard}: unconfirmed mixed terminal marker ({exc})")
counts = " ".join(f"{key}={value}" for key, value in marker["counts"].items())
print(f"{shard}: _FINISHED_WITH_EXCEPTIONS present {counts} (publication custody unverified)")
' "${1:?shard id is required}" "${2:?round is required}"
}

metricguard_filter_live_log() {
  sed -E \
    -e '/^Completed [0-9.]+ [A-Za-z]+\/[0-9.]+ [A-Za-z]+ .*remaining[[:space:]]*upload: .*$/d' \
    -e '/^upload: .+ to s3:\/\/.+$/d' \
    -e '/^\+ true$/d' \
    -e '/^\+ sleep 10$/d' \
    -e '/^\+ aws s3 cp .*\/shard-S[0-9]+\.live\.log --region [^ ]+ --only-show-errors$/d' \
    -e 's/\+ true//g' \
    -e 's/\+ sleep 10//g' \
    -e 's#\+ aws s3 cp .*\/shard-S[0-9]+\.live\.log --region [^ ]+ --only-show-errors##g'
}

metricguard_emit_s3_log_delta() {
  local uri="${1:?S3 log URI is required}"
  local region="${2:?region is required}"
  local destination="${3:?temporary destination is required}"
  local cursor="${4:-0}"
  local size

  METRICGUARD_LOG_CURSOR="${cursor}"
  METRICGUARD_LOG_AVAILABLE=0
  if ! aws s3 cp "${uri}" "${destination}" --region "${region}" \
    --only-show-errors 2>/dev/null; then
    return 0
  fi
  METRICGUARD_LOG_AVAILABLE=1
  size=$(LC_ALL=C wc -c <"${destination}" | tr -d '[:space:]')
  if [ "${size}" -lt "${cursor}" ]; then
    cursor=0
  fi
  if [ "${size}" -gt "${cursor}" ]; then
    tail -c "+$((cursor + 1))" "${destination}" | metricguard_filter_live_log
  fi
  METRICGUARD_LOG_CURSOR="${size}"
}

metricguard_repaint_live_frame() {
  # Repaint the LAST Rich frame instead of streaming deltas. The live Rich
  # UI is cursor-control ANSI with almost no newlines, so a line-buffered
  # sed pipeline holds it invisible, and mid-stream deltas replay cursor
  # movements against the wrong screen state. Every Live refresh repaints
  # its whole region, so clearing the terminal and replaying the final tail
  # chunk always ends on a complete, current frame (the shard syncs its
  # live log every ~10s -> the bar updates once per poll).
  local uri="${1:?S3 log URI is required}"
  local region="${2:?region is required}"
  local destination="${3:?temporary destination is required}"
  local last_size="${4:-0}"
  local size

  METRICGUARD_LOG_CURSOR="${last_size}"
  METRICGUARD_LOG_AVAILABLE=0
  if ! aws s3 cp "${uri}" "${destination}" --region "${region}" \
    --only-show-errors 2>/dev/null; then
    return 0
  fi
  METRICGUARD_LOG_AVAILABLE=1
  size=$(LC_ALL=C wc -c <"${destination}" | tr -d '[:space:]')
  if [ "${size}" != "${last_size}" ]; then
    # clear screen + home, then the final 6 KB: enough for the full Rich
    # live region plus the most recent wrapper banner lines above it.
    printf '\033[2J\033[H'
    tail -c 6144 "${destination}" | metricguard_filter_live_log
    printf '\n'
  fi
  METRICGUARD_LOG_CURSOR="${size}"
}

metricguard_monitor_shard_via_s3() {
  local round="${1:?round is required}"
  local region="${2:?region is required}"
  local shard_id="${3:?shard id is required}"
  local tag="${4:?instance tag is required}"
  local bucket="${MG_SCAN_S3_BUCKET:-metricguard-mega-scans-REDACTED}"
  local prefix="s3://${bucket}/${round}/shard-${shard_id}"
  local live_log="${prefix}/shard-${shard_id}.live.log"
  local final_log="${prefix}/shard-${shard_id}.log"
  local poll_seconds="${MG_TAIL_POLL_SECONDS:-15}"
  local terminal_polls=0
  local marker_status state now cursor=0 live_log_available=0
  local download

  if ! [[ "${poll_seconds}" =~ ^[1-9][0-9]*$ ]]; then
    echo "ERROR: MG_TAIL_POLL_SECONDS must be a positive integer." >&2
    return 2
  fi

  echo "SSH is unavailable; monitoring ${shard_id} through EC2 state and S3 markers."
  echo "Streaming ${live_log} when new bytes arrive."
  echo "Terminal markers: _DONE, _FAILED, _UPLOAD_FAILED, _SPOT_INTERRUPTED, _FINISHED_WITH_EXCEPTIONS."
  echo "----"

  download=$(mktemp "/tmp/metricguard-${shard_id}-tail.XXXXXX") || return 2

  while true; do
    metricguard_emit_s3_log_delta \
      "${live_log}" "${region}" "${download}" "${cursor}"
    cursor="${METRICGUARD_LOG_CURSOR}"
    live_log_available="${METRICGUARD_LOG_AVAILABLE}"

    metricguard_terminal_shard_marker "${round}" "${region}" "${shard_id}"
    marker_status=$?
    if [ "${marker_status}" -ne 3 ]; then
      metricguard_emit_s3_log_delta \
        "${final_log}" "${region}" "${download}" "${cursor}"
      rm -f -- "${download}"
      return "${marker_status}"
    fi

    # Prefer a LIVE instance: under a rescue relaunch several instances share
    # this shard's Name tag (terminated prior attempts linger in
    # describe-instances for ~1h), and Reservations[0] picks arbitrarily.
    # Only when no pending/running instance exists do we consult terminal
    # states — otherwise a dead prior attempt shadows the live rescue.
    state=$(aws ec2 describe-instances \
      --region "${region}" \
      --filters "Name=tag:Round,Values=${round}" \
        "Name=tag:Name,Values=${tag}" \
        "Name=instance-state-name,Values=pending,running" \
      --query 'Reservations[0].Instances[0].State.Name' \
      --output text 2>/dev/null || true)
    if [ -z "${state}" ] || [ "${state}" = "None" ]; then
      state=$(aws ec2 describe-instances \
        --region "${region}" \
        --filters "Name=tag:Round,Values=${round}" \
          "Name=tag:Name,Values=${tag}" \
          "Name=instance-state-name,Values=stopping,stopped,shutting-down,terminated" \
        --query 'Reservations[0].Instances[0].State.Name' \
        --output text 2>/dev/null || true)
    fi
    now=$(date -u '+%Y-%m-%dT%H:%M:%SZ')
    case "${state}" in
      pending|running)
        terminal_polls=0
        if [ "${live_log_available}" -ne 1 ]; then
          echo "${now} ${shard_id}: EC2=${state}; waiting for live log"
        fi
        ;;
      stopping|stopped|shutting-down|terminated|None|"")
        terminal_polls=$((terminal_polls + 1))
        echo "${now} ${shard_id}: EC2=${state:-not-found}; waiting for final marker (${terminal_polls}/3)"
        if [ "${terminal_polls}" -ge 3 ]; then
          echo "ERROR: ${shard_id} ended without a terminal S3 marker." >&2
          rm -f -- "${download}"
          return 2
        fi
        ;;
      *)
        echo "${now} ${shard_id}: EC2=${state}; waiting for terminal marker"
        ;;
    esac
    sleep "${poll_seconds}"
  done
}
