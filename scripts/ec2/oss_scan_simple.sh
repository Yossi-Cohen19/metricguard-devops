#!/bin/bash
# MetricGuard OSS scan — Rich UI, auto-resume, S3-compatible.
# Usage: MG_SCAN_ROUND=round16 bash scripts/oss_scan_simple.sh [workers]
set -uo pipefail

# ── Ctrl+C handler ────────────────────────────────────────────────
cleanup() {
    echo ""
    echo "Caught SIGINT — killing all child processes..."
    kill -- -$$ 2>/dev/null
    pkill -P $$ 2>/dev/null
    pkill -f "metricguard scan" 2>/dev/null
    pkill -f semgrep 2>/dev/null
    echo "Cleanup done. Exiting."
    exit 130
}
trap cleanup INT TERM

MG_HOME="$(cd "$(dirname "$0")/.." && pwd)"
REPOS_DIR="${MG_HOME}/repos"
SCAN_ROUND="${MG_SCAN_ROUND:-oss_scan}"
OUT_DIR="${MG_HOME}/Reports/oss_${SCAN_ROUND}"
WORKERS="${1:-30}"
TIMEOUT="${MG_SCAN_TIMEOUT:-5400}"
echo "=== Scan round: ${SCAN_ROUND} | Output: ${OUT_DIR} ==="

mkdir -p "$OUT_DIR"
source "${MG_HOME}/.venv/bin/activate"
export PATH="${MG_HOME}/.venv/bin:${PATH}"
export FORCE_COLOR=1
export SEMGREP_SEND_METRICS=off

TOTAL=$(find "$REPOS_DIR" -mindepth 1 -maxdepth 1 -type d | wc -l)
DONE=0
SKIP=0
FAIL=0
FINDINGS=0
START=$(date +%s)

echo ""
echo "══════════════════════════════════════════════════════════════"
echo "  MetricGuard ${SCAN_ROUND} — OSS Scan"
echo "  Date:     $(date '+%Y-%m-%d %H:%M:%S')"
echo "  Machine:  $(uname -m) / $(free -h | awk '/Mem:/{print $2}') RAM / $(nproc) cores"
echo "  Workers:  ${WORKERS}"
echo "  Timeout:  ${TIMEOUT}s per repo"
echo "  Repos:    ${TOTAL}"
echo "  Output:   ${OUT_DIR}"
echo "══════════════════════════════════════════════════════════════"
echo ""

for repo in "$REPOS_DIR"/*/; do
  [ -d "$repo" ] || continue
  name=$(basename "$repo")
  DONE=$((DONE + 1))
  out="$OUT_DIR/mg_${name}.json"
  repo_log="$OUT_DIR/log_${name}.txt"

  # Resume — skip if already scanned
  if [ -f "$out" ] && [ -s "$out" ]; then
    c=$(python3 -c "import json;print(len(json.load(open('$out')).get('findings',[])))" 2>/dev/null || echo 0)
    SKIP=$((SKIP + 1))
    FINDINGS=$((FINDINGS + c))
    echo "  [$DONE/$TOTAL] $name ... SKIP ($c findings)"
    continue
  fi

  t0=$(date +%s)

  echo ""
  echo "╔══════════════════════════════════════════════════════════════╗"
  echo "║  [$DONE/$TOTAL] Scanning: $name"
  echo "║  Started: $(date '+%H:%M:%S')"
  echo "╚══════════════════════════════════════════════════════════════╝"
  echo ""

  # Run scan — output visible on terminal AND saved to log file
  scan_exit=0
  timeout --foreground --signal=KILL $TIMEOUT \
    metricguard scan "$repo" \
      --format json \
      --output "$out" \
      --workers "$WORKERS" \
      --ssa-timeout 1800 \
    2>&1 | tee "$repo_log" || scan_exit=$?

  t1=$(date +%s)
  elapsed=$((t1 - t0))

  if [ $scan_exit -eq 137 ] || [ $scan_exit -eq 124 ]; then
    echo "  TIMEOUT after ${elapsed}s"
    FAIL=$((FAIL + 1))
  elif [ -f "$out" ] && [ -s "$out" ]; then
    c=$(python3 -c "import json;print(len(json.load(open('$out')).get('findings',[])))" 2>/dev/null || echo 0)
    FINDINGS=$((FINDINGS + c))
    echo "  $name: $c findings in ${elapsed}s"
  else
    echo "  $name: FAIL after ${elapsed}s"
    FAIL=$((FAIL + 1))
  fi

  # Checkpoint every 25 repos
  if (( DONE % 25 == 0 )); then
    NOW=$(date +%s)
    ET=$((NOW - START))
    AVG=$((ET / DONE))
    ETA=$(( AVG * (TOTAL - DONE) ))
    echo ""
    echo "  ══ Checkpoint: $DONE/$TOTAL | $FINDINGS findings | Failed: $FAIL | ETA: $((ETA/3600))h$(((ETA%3600)/60))m ══"
    echo ""
  fi
done

END=$(date +%s)
WALL=$((END - START))
REPORTS=$(find "$OUT_DIR" -maxdepth 1 -name 'mg_*.json' 2>/dev/null | wc -l)

echo ""
echo "══════════════════════════════════════════════════════════════"
echo "  Round 14 COMPLETE"
echo "  Reports:   $REPORTS / $TOTAL"
echo "  Skipped:   $SKIP"
echo "  Failed:    $FAIL"
echo "  Findings:  $FINDINGS"
echo "  Wall time: $((WALL/3600))h $((WALL%3600/60))m $((WALL%60))s"
echo "══════════════════════════════════════════════════════════════"
