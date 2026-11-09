#!/usr/bin/env bash
# Scroll scan logs above a pinned shard dashboard over SSM, falling back to S3.
#
# Polls ui_state.json every five seconds and uses the checkout's shared Rich
# dashboard renderer. Pre-snapshot fleets stream their S3 wrapper log.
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

if [ ! -f "$SIDECAR" ]; then
  echo "ERROR: $SIDECAR not found." >&2
  echo "       Launch a scan first: scripts/ec2/open_ec2_active_findings_scan.sh <round>" >&2
  exit 1
fi

# shellcheck disable=SC1090
source "$SIDECAR"
: "${ROUND:?ROUND not set in $SIDECAR}"
: "${REGION:?REGION not set in $SIDECAR}"
: "${SHARD_PREFIX:=S}"
# SSM is probed at most once a minute (8 s bound); S3 serves unreachable
# instances and older fleets fall back to the wrapper log inside the viewer.
PYBIN="${MG_TAIL_PYTHON:-${SCRIPT_DIR}/../../.venv/bin/python}"
[ -x "$PYBIN" ] || PYBIN="$(command -v python3)"
exec "$PYBIN" "$SCRIPT_DIR/shard_view.py" dashboard "$ROUND" "$REGION" "${SHARD_PREFIX}${SHARD}"
