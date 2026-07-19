#!/bin/bash
# TypeScript/SSA-safe shard recovery shim.
#
# The historical implementation duplicated a stale repository/shard map and
# could relaunch a different corpus than the round it claimed to recover. The
# canonical launcher already owns deterministic LPT placement and supports
# exact shard selection through MG_ONLY_SHARDS, so recovery must delegate to it.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [ "$#" -gt 1 ]; then
  echo "ERROR: recovery accepts exactly one optional round argument." >&2
  exit 2
fi
if [ "$#" -eq 1 ] && [ -n "${MG_SCAN_ROUND:-}" ] && [ "$1" != "${MG_SCAN_ROUND}" ]; then
  echo "ERROR: positional round and MG_SCAN_ROUND disagree." >&2
  exit 2
fi
ROUND="${1:-${MG_SCAN_ROUND:-}}"
ONLY_SHARDS="${MG_ONLY_SHARDS:-}"
PINNED_COMMIT="${MG_SCAN_BRANCH:-}"

if [ -z "$ROUND" ]; then
  echo "ERROR: round name is required." >&2
  exit 2
fi
if ! [[ "$ROUND" =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]]; then
  echo "ERROR: round name contains unsupported characters." >&2
  exit 2
fi
if [ -z "$ONLY_SHARDS" ]; then
  echo "ERROR: automatic recovery from the retired shard map is disabled." >&2
  echo "Set MG_ONLY_SHARDS to the exact current shard numbers (space/comma separated)." >&2
  exit 2
fi
if ! [[ "$PINNED_COMMIT" =~ ^[0-9a-fA-F]{40}$ ]]; then
  echo "ERROR: recovery requires MG_SCAN_BRANCH pinned to a full 40-hex commit SHA." >&2
  exit 2
fi
NORMALIZED_SHARDS="${ONLY_SHARDS//,/ }"
if ! [[ "$NORMALIZED_SHARDS" =~ ^[[:space:]0-9]+$ ]]; then
  echo "ERROR: MG_ONLY_SHARDS must contain only decimal shard numbers." >&2
  exit 2
fi
VALIDATED_SHARDS=""
SEEN_SHARDS=" "
for shard in $NORMALIZED_SHARDS; do
  if ! [[ "$shard" =~ ^[0-9]+$ ]] || [ "$((10#$shard))" -lt 1 ]; then
    echo "ERROR: MG_ONLY_SHARDS entry '$shard' must be a positive decimal shard." >&2
    exit 2
  fi
  canonical="$((10#$shard))"
  case "$SEEN_SHARDS" in
    *" ${canonical} "*)
      echo "ERROR: MG_ONLY_SHARDS repeats shard $canonical." >&2
      exit 2
      ;;
  esac
  VALIDATED_SHARDS="${VALIDATED_SHARDS}${canonical} "
  SEEN_SHARDS="${SEEN_SHARDS}${canonical} "
done
if [ -z "$VALIDATED_SHARDS" ]; then
  echo "ERROR: MG_ONLY_SHARDS must select at least one shard." >&2
  exit 2
fi

export MG_ONLY_SHARDS="${VALIDATED_SHARDS% }"
exec bash "$SCRIPT_DIR/open_ec2_active_findings_scan.sh" "$ROUND"
