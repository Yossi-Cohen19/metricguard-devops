#!/usr/bin/env bash
# Resolve a shard's public IP by EC2 tag and tail live progress snapshots.
#
# Unlike tail_shard.sh (which tails the wrapper shard log and shows only the
# per-repo banners), this script auto-tails the per-repo .scan_log file for
# whichever repo is *currently* being scanned on that shard, and switches
# automatically when the active repo changes.
#
# By default .scan_log files contain timestamped, line-oriented changed-state
# snapshots. Set MG_EC2_PTY_SCAN_LOG=1 only for an explicit interactive Rich
# reproduction; ordinary rounds avoid PTY cursor frames and duplicate output.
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

# Rich-bar wrapper for the S3 monitor path (viewer-only). The canonical
# corpus fleets are egress-only (no SSH), so tails stream the shard's
# live.log from S3 — pipe that stream through the local renderer when
# stdout is a TTY so the raw lines stay verbatim with a progress bar at
# the bottom. pipefail preserves the monitor's green/red exit.
MG_TAIL_RENDERER="${SCRIPT_DIR}/tail_progress_renderer.py"
MG_TAIL_PYBIN="${SCRIPT_DIR}/../../.venv/bin/python"
[ -x "$MG_TAIL_PYBIN" ] || MG_TAIL_PYBIN="$(command -v python3 || true)"
MG_TAIL_RENDER_OK=0
if [ -t 1 ] && [ -f "$MG_TAIL_RENDERER" ] && [ -n "$MG_TAIL_PYBIN" ] && "$MG_TAIL_PYBIN" -c 'import rich' 2>/dev/null; then
  MG_TAIL_RENDER_OK=1
fi
mg_monitor_shard_via_s3_rendered() {
  if [ "$MG_TAIL_RENDER_OK" = 1 ]; then
    metricguard_monitor_shard_via_s3 "$@" | "$MG_TAIL_PYBIN" "$MG_TAIL_RENDERER" --shard "$3"
  else
    metricguard_monitor_shard_via_s3 "$@"
  fi
}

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
  mg_monitor_shard_via_s3_rendered \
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
  mg_monitor_shard_via_s3_rendered \
    "${ROUND}" "${REGION}" "${SHARD_PREFIX}${SHARD}" "${TAG}"
  exit $?
fi

# Remote loop: poll OUT_DIR every 3s for the most-recently-modified .scan_log,
# tail it, and re-tail when a newer one appears. Reset terminal on switch so
# the previous repo's Rich frames don't bleed into the new one.
REMOTE_SCRIPT="$(cat <<'REMOTE_EOF'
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
      # messages and show a compact recent history of the line-oriented
      # progress log.  Avoid replaying old cursor-control frames from an
      # explicitly opted-in PTY run.
      printf '\033c'
      printf '═══ Live Progress · S%s · [%s/%s] · %s ═══\n' "${SHARD}" "${CUR_IDX}" "${TOTAL_REPOS}" "${name}"
      tail -n 20 -F "${CURRENT}" &
    else
      # Repo switch — keep the previous terminal line in scrollback, then
      # replay only a five-line changed-state history for the new repository.
      printf '\n\n'
      printf '═══════════════════════════════════════════════════════════════════════════════\n'
      printf '═══ Live Progress · S%s · [%s/%s] · %s ═══\n' "${SHARD}" "${CUR_IDX}" "${TOTAL_REPOS}" "${name}"
      printf '═══════════════════════════════════════════════════════════════════════════════\n'
      tail -n 5 -F "${CURRENT}" &
    fi
    TAIL_PID=$!
  fi
  sleep 3
done
REMOTE_EOF
)"

# Local Rich progress footer (viewer-only; no fleet bytes). Same contract as
# tail_shard.sh: raw lines pass through verbatim; a progress bar fed by the
# worker_progress / SCAN_PHASE markers rides at the bottom. Plain fallback
# when redirected or rich is unavailable.
RENDERER="${SCRIPT_DIR}/tail_progress_renderer.py"
PYBIN="${SCRIPT_DIR}/../../.venv/bin/python"
[ -x "$PYBIN" ] || PYBIN="$(command -v python3 || true)"
SSH_OPTS=(
  -t
  -o ConnectTimeout=8
  -o StrictHostKeyChecking=no
  -o UserKnownHostsFile=/dev/null
  -o ServerAliveInterval=60
  -o ServerAliveCountMax=10
  -i "${HOME}/.ssh/${KEY_NAME}.pem"
)
if [ -t 1 ] && [ -f "$RENDERER" ] && [ -n "$PYBIN" ] && "$PYBIN" -c 'import rich' 2>/dev/null; then
  ssh "${SSH_OPTS[@]}" "ec2-user@${IP}" \
    "SHARD=${SHARD} OUT_DIR=${OUT_DIR} bash -s" <<<"$REMOTE_SCRIPT" \
    | "$PYBIN" "$RENDERER" --shard "S${SHARD}"
  exit $?
fi

exec ssh "${SSH_OPTS[@]}" "ec2-user@${IP}" \
  "SHARD=${SHARD} OUT_DIR=${OUT_DIR} bash -s" <<<"$REMOTE_SCRIPT"
