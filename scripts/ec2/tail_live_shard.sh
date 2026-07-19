#!/usr/bin/env bash
# Resolve a shard's public IP by EC2 tag and tail its LIVE Rich UI.
#
# Unlike tail_shard.sh (which tails the wrapper shard log and shows only the
# per-repo banners), this script auto-tails the per-repo .scan_log file for
# whichever repo is *currently* being scanned on that shard, and switches
# automatically when the active repo changes.
#
# The .scan_log files contain Rich's full Live dashboard output (Layers panel,
# language breakdown, scan-progress bar, candidate findings) — the same UI you
# see when running `metricguard scan` locally. oss_scan_simple.sh wraps each
# per-repo scan in a PTY capture so the scanner keeps its interactive progress
# renderer while the shard wrapper still stores that UI in a per-repo file.
#
# Usage: tail_live_shard.sh <shard-number>
set -uo pipefail

SHARD="${1:?usage: tail_live_shard.sh <shard-number>  (accepts bare number, S<N>, or R<N>; resolves prefix from sidecar)}"
# Tolerate the user passing "R1" / "S1" — strip a leading R/S/r/s so both
# `tail_live_shard.sh 1` and `tail_live_shard.sh R1` work the same way.
# Without this, SHARD_PREFIX=R from the rescue sidecar + a passed arg of
# "R1" produced a doubled-up tag like "metricguard-…-active-RR1".
SHARD="${SHARD#[RrSs]}"
SIDECAR="${HOME}/.metricguard/current_scan"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/ec2/tail_shard_s3_monitor.sh
source "${SCRIPT_DIR}/tail_shard_s3_monitor.sh"

if [ ! -f "$SIDECAR" ]; then
  echo "ERROR: $SIDECAR not found." >&2
  echo "       Launch a scan first: scripts/ec2/open_ec2_active_findings_scan.sh <round>" >&2
  exit 1
fi

# shellcheck disable=SC1090
source "$SIDECAR"
: "${ROUND:?ROUND not set in $SIDECAR}"
: "${REGION:?REGION not set in $SIDECAR}"
: "${KEY_NAME:?KEY_NAME not set in $SIDECAR}"
# SHARD_PREFIX is "S" for the parent active-findings / 500-corpus scans and
# "R" for open_ec2_s28_rescue_scan.sh. Default to "S" for backward-compat
# with sidecars written before the rescue scaffolding landed.
: "${SHARD_PREFIX:=S}"

metricguard_terminal_shard_marker \
  "${ROUND}" "${REGION}" "${SHARD_PREFIX}${SHARD}"
MARKER_STATUS=$?
[ "${MARKER_STATUS}" -eq 3 ] || exit "${MARKER_STATUS}"

# The launcher's Name-tag MIDDLE segment varies by launcher generation:
# `-active-` (archived 263-repo launcher), `-combined-` (current canonical
# open_ec2_active_findings_scan.sh), `-R` rescue, etc. Match it with a wildcard
# (AWS tag filters anchor `*` to the FULL value, so `-*-S2` never collides with
# `-S20`/`-S22`) + the Round tag, so this works across launcher generations.
TAG="metricguard-${ROUND}-*-${SHARD_PREFIX}${SHARD}"
echo "Resolving ${TAG} in ${REGION}..."

IP=""
for attempt in 1 2 3 4 5 6; do
  IP=$(aws ec2 describe-instances \
    --region "$REGION" \
    --filters "Name=tag:Round,Values=${ROUND}" "Name=tag:Name,Values=${TAG}" "Name=instance-state-name,Values=running" \
    --query 'Reservations[0].Instances[0].PublicIpAddress' \
    --output text 2>/dev/null)
  if [ -n "$IP" ] && [ "$IP" != "None" ]; then
    break
  fi
  echo "  attempt ${attempt}/6: IP not ready, sleeping 10s..."
  sleep 10
done

if [ -z "$IP" ] || [ "$IP" = "None" ]; then
  echo "No running IP resolved for ${TAG}; checking durable round status."
  metricguard_monitor_shard_via_s3 \
    "${ROUND}" "${REGION}" "${SHARD_PREFIX}${SHARD}" "${TAG}"
  exit $?
fi

OUT_DIR="/opt/MetricGuard/Reports/oss_${ROUND}"
echo "S${SHARD} → ${IP}"
echo "Out:   ${OUT_DIR}"
echo "----"

if ! ssh \
  -o BatchMode=yes \
  -o ConnectTimeout=5 \
  -o StrictHostKeyChecking=no \
  -o UserKnownHostsFile=/dev/null \
  -i "${HOME}/.ssh/${KEY_NAME}.pem" \
  "ec2-user@${IP}" true >/dev/null 2>&1; then
  metricguard_monitor_shard_via_s3 \
    "${ROUND}" "${REGION}" "${SHARD_PREFIX}${SHARD}" "${TAG}"
  exit $?
fi

# Remote loop: poll OUT_DIR every 3s for the most-recently-modified .scan_log,
# tail it, and re-tail when a newer one appears. Reset terminal on switch so
# the previous repo's Rich frames don't bleed into the new one.
exec ssh \
  -t \
  -o ConnectTimeout=8 \
  -o StrictHostKeyChecking=no \
  -o UserKnownHostsFile=/dev/null \
  -o ServerAliveInterval=60 \
  -o ServerAliveCountMax=10 \
  -i "${HOME}/.ssh/${KEY_NAME}.pem" \
  "ec2-user@${IP}" \
  "SHARD=${SHARD} OUT_DIR=${OUT_DIR} bash -s" <<'REMOTE_EOF'
set -u
TAIL_PID=""
CURRENT=""

cleanup() {
  [ -n "${TAIL_PID}" ] && kill "${TAIL_PID}" 2>/dev/null
  exit 0
}
trap cleanup INT TERM EXIT

# Wait for the scan to start writing per-repo .scan_log files.
printf 'Waiting for first scan to start writing to %s …\n' "${OUT_DIR}"
while [ ! -d "${OUT_DIR}" ] || ! ls "${OUT_DIR}"/mg_*.scan_log >/dev/null 2>&1; do
  sleep 5
done

# Total repos for this shard = number of cloned repo dirs. Resolved once: the
# clone step in user-data finishes before oss_scan_simple.sh starts, so the
# count is stable for the lifetime of the scan.
TOTAL_REPOS=$(find /opt/MetricGuard/repos -mindepth 1 -maxdepth 1 -type d 2>/dev/null | wc -l | tr -d ' ')

while true; do
  LATEST=$(ls -t "${OUT_DIR}"/mg_*.scan_log 2>/dev/null | head -1)
  if [ -n "${LATEST}" ] && [ "${LATEST}" != "${CURRENT}" ]; then
    is_first=0
    [ -z "${CURRENT}" ] && is_first=1
    if [ -n "${TAIL_PID}" ]; then
      kill "${TAIL_PID}" 2>/dev/null
      wait "${TAIL_PID}" 2>/dev/null || true
    fi
    CURRENT="${LATEST}"
    name=$(basename "${CURRENT}" .scan_log | sed 's/^mg_//')
    # Position = number of .scan_log files that exist (each repo opens its
    # .scan_log when scan starts; the currently-active one is the most recent,
    # so the count is the 1-based index of the current repo).
    CUR_IDX=$(ls "${OUT_DIR}"/mg_*.scan_log 2>/dev/null | wc -l | tr -d ' ')

    if [ "${is_first}" -eq 1 ]; then
      # Very first repo on this shard — clear the "Waiting for first scan..."
      # messages and give Rich a clean canvas. Seek 100 KiB back so we land
      # on a complete frame rather than waiting ~100ms for Rich's next refresh.
      printf '\033c'
      printf '═══ Live Rich UI · S%s · [%s/%s] · %s ═══\n' "${SHARD}" "${CUR_IDX}" "${TOTAL_REPOS}" "${name}"
      tail -c 100K -F "${CURRENT}" &
    else
      # Repo switch — KEEP the previous repo's final frame visible. Print
      # a separator + new header, then ~60 blank lines so the previous
      # frame scrolls up into scrollback. Use `tail -n 0 -F` (start at EOF)
      # so we don't replay 100 KiB of historical Rich frames whose embedded
      # `\033[<N>A` cursor-up escapes would walk the cursor back into the
      # preserved old frame and corrupt it. Rich's first new live frame
      # arrives within ~100ms after the switch, blank delay is invisible.
      printf '\n\n'
      printf '═══════════════════════════════════════════════════════════════════════════════\n'
      printf '═══ Live Rich UI · S%s · [%s/%s] · %s ═══\n' "${SHARD}" "${CUR_IDX}" "${TOTAL_REPOS}" "${name}"
      printf '═══════════════════════════════════════════════════════════════════════════════\n'
      for i in $(seq 1 60); do echo; done
      tail -n 0 -F "${CURRENT}" &
    fi
    TAIL_PID=$!
  fi
  sleep 3
done
REMOTE_EOF
