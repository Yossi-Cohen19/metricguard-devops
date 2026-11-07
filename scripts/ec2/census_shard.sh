#!/usr/bin/env bash
# S3-only census: full running scan log plus pinned liveness/slow-task header.
set -uo pipefail
SHARD="${1:?usage: census_shard.sh <shard-number>}"
SHARD="${SHARD#[RrSs]}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SIDECAR="${HOME}/.metricguard/current_scan"
[ -r "$SIDECAR" ] || { echo "ERROR: $SIDECAR not found." >&2; exit 2; }
# shellcheck disable=SC1090
source "$SIDECAR"
PYBIN="${MG_TAIL_PYTHON:-${SCRIPT_DIR}/../../.venv/bin/python}"
[ -x "$PYBIN" ] || PYBIN="$(command -v python3)"
exec "$PYBIN" "$SCRIPT_DIR/shard_view.py" census "${ROUND:?}" "${REGION:?}" "${SHARD_PREFIX:-S}${SHARD}"
