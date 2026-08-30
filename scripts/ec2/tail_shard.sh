#!/usr/bin/env bash
# Resolve a shard's public IP by EC2 tag and tail its scan log.
# Used by .vscode/tasks.json. Reads round/region/key from ~/.metricguard/current_scan
# (written by open_ec2_active_findings_scan.sh).
#
# Usage: tail_shard.sh <shard-number>
set -uo pipefail

SHARD="${1:?usage: tail_shard.sh <shard-number>}"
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

metricguard_terminal_shard_marker "${ROUND}" "${REGION}" "S${SHARD}"
MARKER_STATUS=$?
[ "${MARKER_STATUS}" -eq 3 ] || exit "${MARKER_STATUS}"

# The launcher's Name-tag MIDDLE segment varies by launcher generation:
# `-active-` (archived 263-repo launcher), `-combined-` (current canonical
# open_ec2_active_findings_scan.sh), etc. Match it with a wildcard (AWS tag
# filters anchor `*` to the FULL value, so `-*-S2` never collides with
# `-S20`/`-S22`) + the Round tag, so this works across launcher generations.
TAG="metricguard-${ROUND}-*-S${SHARD}"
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
  mg_monitor_shard_via_s3_rendered "${ROUND}" "${REGION}" "S${SHARD}" "${TAG}"
  exit $?
fi

echo "S${SHARD} → ${IP}"
echo "----"

# Canonical corpus fleets use an egress-only security group. Monitor durable
# EC2/S3 status instead of returning a synthetic task failure when TCP/22 is
# intentionally unreachable.
if ! ssh \
  -o BatchMode=yes \
  -o ConnectTimeout=5 \
  -o StrictHostKeyChecking=no \
  -o UserKnownHostsFile=/dev/null \
  -i "${HOME}/.ssh/${KEY_NAME}.pem" \
  "ec2-user@${IP}" true >/dev/null 2>&1; then
  mg_monitor_shard_via_s3_rendered "${ROUND}" "${REGION}" "S${SHARD}" "${TAG}"
  exit $?
fi

# Local Rich progress footer (viewer-only; no fleet bytes). When stdout is a
# TTY and the venv has rich, pipe the tail through the renderer so the raw
# lines stay verbatim and a progress bar rides at the bottom, fed by the
# SCAN_WRAPPER_HEARTBEAT / worker_progress / SCAN_RESULT markers. Falls back
# to the plain exec when unavailable or redirected.
RENDERER="${SCRIPT_DIR}/tail_progress_renderer.py"
PYBIN="${SCRIPT_DIR}/../../.venv/bin/python"
[ -x "$PYBIN" ] || PYBIN="$(command -v python3 || true)"
if [ -t 1 ] && [ -f "$RENDERER" ] && [ -n "$PYBIN" ] && "$PYBIN" -c 'import rich' 2>/dev/null; then
  ssh \
    -o ConnectTimeout=8 \
    -o StrictHostKeyChecking=no \
    -o UserKnownHostsFile=/dev/null \
    -o ServerAliveInterval=60 \
    -o ServerAliveCountMax=10 \
    -i "${HOME}/.ssh/${KEY_NAME}.pem" \
    "ec2-user@${IP}" \
    "sudo tail -F /var/log/metricguard-shard-S${SHARD}-active.log" \
    | "$PYBIN" "$RENDERER" --shard "S${SHARD}"
  exit $?
fi

exec ssh \
  -o ConnectTimeout=8 \
  -o StrictHostKeyChecking=no \
  -o UserKnownHostsFile=/dev/null \
  -o ServerAliveInterval=60 \
  -o ServerAliveCountMax=10 \
  -i "${HOME}/.ssh/${KEY_NAME}.pem" \
  "ec2-user@${IP}" \
  "sudo tail -F /var/log/metricguard-shard-S${SHARD}-active.log"
