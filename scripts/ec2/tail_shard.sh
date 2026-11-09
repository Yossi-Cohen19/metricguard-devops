#!/usr/bin/env bash
# Interleave wrapper and running-repository logs over SSM, with durable S3 fallback.
# Same marker exits as metricguard_monitor_shard_via_s3, with the Rich footer.
# Usage: tail_shard.sh <shard-number> [--stacks]
set -uo pipefail
SHARD="${1:?usage: tail_shard.sh <shard-number> [--stacks]}"
SHARD="${SHARD#[RrSs]}"
SIDECAR="${HOME}/.metricguard/current_scan"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [ ! -f "$SIDECAR" ]; then
  echo "ERROR: $SIDECAR not found." >&2
  echo "       Launch a scan first: scripts/ec2/open_ec2_active_findings_scan.sh <round>" >&2
  exit 1
fi
# shellcheck disable=SC1090
source "$SIDECAR"
MODE="tail"
if [ "${2:-}" = --stacks ]; then MODE=stacks; fi
PYBIN="${MG_TAIL_PYTHON:-${SCRIPT_DIR}/../../.venv/bin/python}"
[ -x "$PYBIN" ] || PYBIN="$(command -v python3)"
exec "$PYBIN" "$SCRIPT_DIR/shard_view.py" "$MODE" "${ROUND:?}" "${REGION:?}" "${SHARD_PREFIX:-S}${SHARD}"
