#!/usr/bin/env bash
# S3/EC2 fallback for VS Code shard tails when the scan fleet has zero ingress.
# This file is sourced by tail_shard.sh and tail_live_shard.sh.

metricguard_terminal_shard_marker() {
  local round="${1:?round is required}"
  local region="${2:?region is required}"
  local shard_id="${3:?shard id is required}"
  local bucket="${MG_SCAN_S3_BUCKET:-metricguard-mega-scans-REDACTED}"
  local prefix="s3://${bucket}/${round}/shard-${shard_id}"
  local marker_body

  if marker_body=$(aws s3 cp "${prefix}/_FAILED" - --region "${region}" 2>/dev/null); then
    echo "${marker_body}"
    echo "${shard_id}: FAILED"
    return 1
  fi
  if marker_body=$(aws s3 cp "${prefix}/_DONE" - --region "${region}" 2>/dev/null); then
    echo "${marker_body}"
    echo "${shard_id}: COMPLETE"
    return 0
  fi
  return 3
}

metricguard_emit_s3_log_delta() {
  local uri="${1:?S3 log URI is required}"
  local region="${2:?region is required}"
  local destination="${3:?temporary destination is required}"
  local cursor="${4:-0}"
  local size

  METRICGUARD_LOG_CURSOR="${cursor}"
  if ! aws s3 cp "${uri}" "${destination}" --region "${region}" \
    --only-show-errors 2>/dev/null; then
    return 0
  fi
  size=$(LC_ALL=C wc -c <"${destination}" | tr -d '[:space:]')
  if [ "${size}" -lt "${cursor}" ]; then
    cursor=0
  fi
  if [ "${size}" -gt "${cursor}" ]; then
    tail -c "+$((cursor + 1))" "${destination}"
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
  local marker_status state now cursor=0
  local download

  if ! [[ "${poll_seconds}" =~ ^[1-9][0-9]*$ ]]; then
    echo "ERROR: MG_TAIL_POLL_SECONDS must be a positive integer." >&2
    return 2
  fi

  echo "SSH is unavailable; monitoring ${shard_id} through EC2 state and S3 markers."
  echo "Streaming ${live_log} when new bytes arrive."
  echo "A completed shard exits green; a real _FAILED marker exits red."
  echo "----"

  download=$(mktemp "/tmp/metricguard-${shard_id}-tail.XXXXXX") || return 2

  while true; do
    metricguard_emit_s3_log_delta \
      "${live_log}" "${region}" "${download}" "${cursor}"
    cursor="${METRICGUARD_LOG_CURSOR}"

    metricguard_terminal_shard_marker "${round}" "${region}" "${shard_id}"
    marker_status=$?
    if [ "${marker_status}" -ne 3 ]; then
      metricguard_emit_s3_log_delta \
        "${final_log}" "${region}" "${download}" "${cursor}"
      rm -f -- "${download}"
      return "${marker_status}"
    fi

    state=$(aws ec2 describe-instances \
      --region "${region}" \
      --filters "Name=tag:Round,Values=${round}" \
        "Name=tag:Name,Values=${tag}" \
        "Name=instance-state-name,Values=pending,running,stopping,stopped,shutting-down,terminated" \
      --query 'Reservations[0].Instances[0].State.Name' \
      --output text 2>/dev/null || true)
    now=$(date -u '+%Y-%m-%dT%H:%M:%SZ')
    case "${state}" in
      pending|running)
        terminal_polls=0
        echo "${now} ${shard_id}: EC2=${state}; waiting for _DONE/_FAILED"
        ;;
      stopping|stopped|shutting-down|terminated|None|"")
        terminal_polls=$((terminal_polls + 1))
        echo "${now} ${shard_id}: EC2=${state:-not-found}; waiting for final marker (${terminal_polls}/3)"
        if [ "${terminal_polls}" -ge 3 ]; then
          echo "ERROR: ${shard_id} ended without a _DONE or _FAILED marker." >&2
          rm -f -- "${download}"
          return 2
        fi
        ;;
      *)
        echo "${now} ${shard_id}: EC2=${state}; waiting for _DONE/_FAILED"
        ;;
    esac
    sleep "${poll_seconds}"
  done
}
