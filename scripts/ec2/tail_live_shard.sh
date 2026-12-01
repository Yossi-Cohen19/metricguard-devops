#!/usr/bin/env bash
# Follow a shard in the current scan. VS Code starts one integrated task per slot.
set -uo pipefail

mode=dashboard
if [ "${1:-}" = --scan ]; then
  mode=scan
  shift
fi
shard="${1:-}"
shard="${shard#[RrSs]}"

invalid() {
  printf 'ERROR: %s\n' "$*" >&2
  exit 2
}
[[ "$#" = 1 && "$shard" =~ ^[1-9][0-9]{0,3}$ ]] ||
  invalid "usage: tail_live_shard.sh [--scan] <shard-number>"

sidecar="$HOME/.metricguard/current_scan"
if [ ! -r "$sidecar" ]; then
  printf 'ERROR: %s is unavailable. Launch a scan first.\n' "$sidecar" >&2
  exit 1
fi
# Read the launch pointer once. It contains assignments, never shell commands.
pointer=$(< "$sidecar") || invalid "cannot read $sidecar"
seen=" "
round="" region="" count="" launched="" prefix=S
while IFS= read -r line; do
  line="${line%$'\r'}"
  case "$line" in
    '' | \#*) continue ;;
    ROUND=* | REGION=* | KEY_NAME=* | NUM_SHARDS=* | LAUNCHED_SHARDS=* | SHARD_PREFIX=*) ;;
    *) invalid "invalid launch metadata in $sidecar" ;;
  esac
  key="${line%%=*}"
  case "$seen" in *" $key "*) invalid "duplicate $key in $sidecar" ;; esac
  seen+="$key "
  value="${line#*=}"
  case "$value" in \"*\") value="${value:1:${#value}-2}" ;; esac
  case "$key" in
    ROUND) round="$value" ;;
    REGION) region="$value" ;;
    NUM_SHARDS) count="$value" ;;
    LAUNCHED_SHARDS) launched="$value" ;;
    SHARD_PREFIX) prefix="$value" ;;
  esac
done <<< "$pointer"

[[ "$round" =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ &&
   "$region" =~ ^[a-z0-9][a-z0-9-]*$ && "$prefix" =~ ^[SR]$ ]] ||
  invalid "invalid ROUND, REGION or SHARD_PREFIX in $sidecar"

case "$seen" in
  *" NUM_SHARDS "*) [[ "$count" =~ ^[1-9][0-9]{0,3}$ ]] || invalid "invalid NUM_SHARDS in $sidecar" ;;
  *) [ "$mode" = dashboard ] || invalid "NUM_SHARDS is unavailable in $sidecar" ;;
esac

case "$seen" in
  *" LAUNCHED_SHARDS "*)
    [[ "$launched" =~ ^[0-9[:blank:]]*$ && -n "$count" ]] ||
      invalid "invalid LAUNCHED_SHARDS in $sidecar"
    selected=" "
    outside_grid=false
    read -r -a ids <<< "$launched"
    for id in "${ids[@]+"${ids[@]}"}"; do
      [[ "$id" =~ ^[1-9][0-9]{0,3}$ ]] && ((id <= count)) ||
        invalid "invalid launched shard '$id' in $sidecar"
      case "$selected" in *" $id "*) invalid "duplicate launched shard '$id' in $sidecar" ;; esac
      selected+="$id "
      if ((id > 40)); then outside_grid=true; fi
    done
    ;;
  *)
    # A legacy pointer carries the planned count only.
    selected=""
    outside_grid=false
    if ((${count:-0} > 40)); then outside_grid=true; fi
    ;;
esac

if [ "$mode" = scan ] && [ "$shard" = 1 ] && "$outside_grid"; then
  printf 'WARNING: launch includes shards above 40. Follow each extra shard with %s --scan <number>.\n' "$0" >&2
fi
if [ -n "$selected" ]; then
  case "$selected" in *" $shard "*) ;; *) exit 0 ;; esac
elif [ -n "$count" ] && ((shard > count)); then
  exit 0
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
pybin="${MG_TAIL_PYTHON:-$SCRIPT_DIR/../../.venv/bin/python}"
[ -x "$pybin" ] || pybin="$(command -v python3 || command -v python)" ||
  invalid "Python is unavailable"
if [ "$mode" = scan ]; then
  exec "$pybin" "$SCRIPT_DIR/shard_view.py" scan "$round" "$region" "$prefix$shard"
fi
exec "$pybin" "$SCRIPT_DIR/shard_view.py" dashboard "$round" "$region" "$prefix$shard"
