#!/usr/bin/env bash
# PRE-LAUNCH CANARY — mandatory gate before any full-corpus round.
#
# Why this exists (2026-09-01): round1055 was launched TWICE and lost both
# times to blockers that NO local gate could see, because none of them run a
# real repo through the fleet's own build-and-scan path:
#   attempt 1 — stale generated mg-ts-taint.js failed
#               build_ec2_ssa_engines.sh's `git diff --exit-code`; all 40
#               shards exited 1 at bootstrap, 0 repos scanned (~$1.5).
#   attempt 2 — a false `partial_recovered` Go health verdict failed 75% of
#               terminal shards (~$6).
# Both would have been caught here for about $0.13.
#
# It deliberately reuses the REAL launcher via MG_REPOS_FILE, so it exercises
# the identical user-data rendering, engine build, SSA bootstrap, shard helper,
# health gate and upload path as a full round. A bespoke canary that takes a
# different code path proves nothing about the one we are about to pay for.
#
# The repos are chosen, not arbitrary (loki added 2026-09-01 after the exit-3 series-scope abort took loki/kubernetes/grafana off round1055 attempt 3 — a scan that produces no report or <1,000 findings now fails the gate outright):
#   argo-workflows  multi-module Go, healthy in r1054 -> must stay healthy
#   alertmanager    multi-module Go, healthy in r1054 -> must stay healthy
#   k3s             genuinely broken (7 production type-errors in its own
#                   source) -> must come back in its EXACT r1054 class,
#                   `production_analysis_failure_attributed` (ruling B: the
#                   coverage receipt never clobbers an existing proof-carrying
#                   class). Without a true-negative the canary cannot tell
#                   "verdicts are correct" from "verdicts are all healthy".
#   kapacitor       r1054 called it `healthy`; the edge-fatal chain found 4%
#                   body coverage. Under ruling C it must come back
#                   `source_coverage_gap_disclosed` with the SHARD passing —
#                   the witness that the new allowed class works end-to-end on
#                   the fleet path AND that the honesty signal survives in the
#                   report (a canary that only has healthy + broken repos
#                   cannot see the new class at all).
# They are pinned to the exact commits round1054 scanned, so a verdict
# difference is attributable to the ENGINE and not to upstream source drift.
#
# usage: run_prelaunch_canary.sh <candidate-sha> [round-suffix]
set -uo pipefail
SHA="${1:?usage: run_prelaunch_canary.sh <candidate-sha> [round-suffix]}"
SUF="${2:-$(date -u +%Y%m%dT%H%M%SZ)}"
R="canary-prelaunch-${SHA:0:9}-${SUF}"
D="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$D/../../.." && pwd)"
cd "$ROOT" || exit 2

echo ">>> pre-launch canary for $SHA  (round $R)"
git ls-remote origin | grep -q "^$SHA" || {
  echo "ERROR: $SHA is not on origin — EC2 cannot scan an unpushed SHA." >&2
  echo "       (There is no launcher preflight for this; its first detection" >&2
  echo "        is 'git checkout' ON the instance, after you have paid.)" >&2
  exit 3; }
echo "    SHA present on origin: OK"

live=$(aws ec2 describe-instances --region us-east-1 \
  --filters "Name=instance-state-name,Values=running,pending" \
  --query 'length(Reservations[].Instances[])' --output text 2>/dev/null)
[ "${live:-1}" = "0" ] || { echo "ERROR: $live instance(s) already live — resolve before canarying." >&2; exit 4; }
echo "    no live instances: OK"

export MG_REPOS_FILE="$D/prelaunch_canary_repos.txt"
export MG_REPO_PINS_FILE="$D/prelaunch_canary_pins.json"
export MG_NUM_SHARDS=1
export MG_SCAN_BRANCH="$SHA"

if [ -n "${MG_CANARY_PREVIEW:-}" ]; then
  MG_PRINT_SPLIT=1 bash scripts/ec2/open_ec2_active_findings_scan.sh "$R"
  exit 0
fi
echo ">>> launching ONE instance (4 repos, ~20 min, ~\$0.13)"
bash scripts/ec2/open_ec2_active_findings_scan.sh "$R"
echo
echo ">>> ALSO run the local half of the gate — the fleet path cannot see relative-target CLI regressions:"
echo "    scripts/ec2/canary/local_cli_probe.sh   (must PASS at the candidate; FAILS on pre-fix main)"
echo ">>> when the shard is terminal, assert ALL of:"
echo "    1. it reached _DONE (not _FAILED) — proves the bootstrap gates pass"
echo "    2. argo-workflows + alertmanager: analysis_status == ['ok'],"
echo "       health_status has NO partial_recovered (ruling A: embed gap attributed)"
echo "    3. k3s: production_analysis_failure_attributed — its EXACT r1054 class"
echo "       (ruling B: receipt never clobbers an allowed class); true-negative"
echo "    4. kapacitor: source_coverage_gap_disclosed, module degraded WITH the"
echo "       named-bodies receipt in the report, shard still _DONE (ruling C)"
echo "    5. NO partial_recovered anywhere in the four reports"
echo "    6. ts_ssa blocks carry no stale_analyzer_build"
echo "    Mechanically: scripts/ec2/canary/assert_prelaunch_canary.py s3://metricguard-mega-scans-REDACTED/$R"
echo "    Only on CANARY VERDICT: PASS launch the full corpus."
