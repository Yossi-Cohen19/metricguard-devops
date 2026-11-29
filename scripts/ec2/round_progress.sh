#!/bin/bash
# Round-progress dashboard for zero-ingress scan fleets (no SSH/SSM needed).
#
# Reads ROUND/REGION/NUM_SHARDS from ~/.metricguard/current_scan (written by
# open_ec2_active_findings_scan.sh) and refreshes a one-screen summary from
# S3 markers every 30s: done/failed counts, and for every still-running shard
# the most recently synced artifact (which names the repo it is scanning) plus
# minutes since its last sync — so a grinding Go SSA shard is visibly alive
# even though its live.log only syncs periodically.
#
# Exit: 0 all done, 1 scan/upload failure, 2 unconfirmed, 4 spot loss, 5 mixed.
# VS Code: Cmd+Shift+P -> Tasks: Run Task -> "Round Progress (S3)".
set -euo pipefail

CURRENT="${HOME}/.metricguard/current_scan"
[ -r "$CURRENT" ] || { echo "ERROR: $CURRENT not found (no active round?)"; exit 2; }
# shellcheck disable=SC1090
source "$CURRENT"
# shellcheck disable=SC1091
source "$(dirname "${BASH_SOURCE[0]}")/tail_shard_s3_monitor.sh"
ROUND="${1:-$ROUND}"
BUCKET="s3://metricguard-mega-scans-REDACTED"
: "${NUM_SHARDS:=40}"

while true; do
  now_epoch=$(date +%s)
  listing=$(aws s3 ls "$BUCKET/$ROUND/" --recursive --region "${REGION:-us-east-1}" 2>/dev/null || true)
  if [ -z "$listing" ]; then
    echo "[$(date +%H:%M:%S)] S3 listing failed or empty — retrying in 15s"
    sleep 15
    continue
  fi

  done_list=$(echo "$listing" | grep -E 'shard-S[0-9]+/_DONE$' | grep -oE "shard-S[0-9]+" | sort -u || true)
  failed_list=$(echo "$listing" | grep -E 'shard-S[0-9]+/_FAILED$' | grep -oE "shard-S[0-9]+" | sort -u || true)
  upload_failed_list=$(echo "$listing" | grep -E 'shard-S[0-9]+/_UPLOAD_FAILED$' | grep -oE "shard-S[0-9]+" | sort -u || true)
  spot_list=$(echo "$listing" | grep -E 'shard-S[0-9]+/_SPOT_INTERRUPTED$' | grep -oE "shard-S[0-9]+" | sort -u || true)
  mixed_list=$(echo "$listing" | grep -E 'shard-S[0-9]+/_FINISHED_WITH_EXCEPTIONS$' | grep -oE "shard-S[0-9]+" | sort -u || true)
  conflicts=$(printf '%s\n' "$done_list" "$failed_list" "$upload_failed_list" "$spot_list" "$mixed_list" |
    sort | uniq -d | grep . || true)
  if [ -n "$conflicts" ]; then
    echo "Unconfirmed terminal state (competing markers): $conflicts" >&2
    exit 2
  fi
  done_n=$(echo "$done_list" | grep -c . || true)

  echo ""
  echo "════════ $ROUND — $(date +%H:%M:%S) ════════"
  echo "DONE:   ${done_n}/${NUM_SHARDS}"
  # a shard counts as failed-only when it never reached _DONE
  failed_only=""
  for f in $failed_list; do
    echo "$done_list" | grep -qx "$f" || failed_only="$failed_only $f"
  done
  echo "FAILED:${failed_only:- none}"
  echo "UPLOAD_FAILED:${upload_failed_list:- none}"
  echo "SPOT_INTERRUPTED:${spot_list:- none}"
  for s in $mixed_list; do
    aws s3 cp "$BUCKET/$ROUND/$s/_FINISHED_WITH_EXCEPTIONS" - \
      --region "${REGION:-us-east-1}" --only-show-errors |
      metricguard_display_mixed_marker "${s#shard-}" "$ROUND" || exit 2
  done

  running=""
  for n in $(seq 1 "$NUM_SHARDS"); do
    s="shard-S${n}"
    if ! echo "$done_list" | grep -qx "$s" && ! echo "$failed_list" | grep -qx "$s" && \
       ! echo "$upload_failed_list" | grep -qx "$s" && ! echo "$spot_list" | grep -qx "$s" && \
       ! echo "$mixed_list" | grep -qx "$s"; then
      running="$running $s"
    fi
  done

  if [ -z "$running" ]; then
    if [ -n "$spot_list" ]; then
      echo "Round stopped by spot interruption:${spot_list}"
      exit 4
    fi
    if [ -n "$upload_failed_list" ]; then
      echo "Round finished with upload failures:${upload_failed_list}"
      exit 1
    fi
    if [ -n "$failed_only" ]; then
      echo "Round finished with failed shards:${failed_only}"
      exit 1
    fi
    if [ -n "$mixed_list" ]; then
      echo "Round finished with exceptions: $mixed_list"
      exit 5
    fi
    echo "ROUND COMPLETE: all ${NUM_SHARDS} shards _DONE."
    exit 0
  fi

  echo "RUNNING:"
  for s in $running; do
    # || true: a shard that has synced nothing yet must not end the dashboard
    # (grep's no-match status would trip set -e through pipefail).
    newest=$(echo "$listing" | grep "/${s}/" | sort -k1,2 | tail -1 || true)
    if [ -z "$newest" ]; then
      echo "  $s  — no artifacts synced yet"
      continue
    fi
    ts=$(echo "$newest" | awk '{print $1" "$2}')
    ts_epoch=$(date -j -f "%Y-%m-%d %H:%M:%S" "$ts" +%s 2>/dev/null || echo "$now_epoch")
    age_min=$(( (now_epoch - ts_epoch) / 60 ))
    # the live.log tail names the repo currently scanning + its position
    tailbuf=$(aws s3api get-object \
      --bucket metricguard-mega-scans-REDACTED \
      --key "$ROUND/${s}/${s}.live.log" \
      --range bytes=-1500 /dev/stdout \
      --region "${REGION:-us-east-1}" 2>/dev/null | tr -c '[:print:]\n' '\n' || true)
    repo=$(echo "$tailbuf" | grep -aoE "repo=[a-zA-Z0-9._-]+" | tail -1 | cut -d= -f2 || true)
    pos=$(echo "$tailbuf" | grep -aoE "\[[0-9]+/[0-9]+\] Scanning: [a-zA-Z0-9._-]+" | tail -1 || true)
    heartbeat=$(aws s3 cp "$BUCKET/$ROUND/$s/heartbeat.json" - \
      --region "${REGION:-us-east-1}" --only-show-errors 2>/dev/null | python3 -c '
import json, sys
try:
    h = json.load(sys.stdin)
    age = h.get("last_progress_age_seconds", "unknown")
    try:
        flag = " NO PROGRESS >=10 min" if float(age) >= 600 else ""
    except (ValueError, TypeError):
        flag = ""
    print("phase={} last_progress_age_seconds={}{}".format(h.get("phase", "unknown"), age, flag))
except (ValueError, TypeError, AttributeError):
    print("phase=unknown last_progress_age_seconds=unknown")
' || true)
    echo "  $s  last sync ${age_min}m ago  →  ${pos:-scanning: ${repo:-<bootstrapping>}}  ${heartbeat}"
  done
  sleep 30
done
