#!/usr/bin/env bash
# FINAL-SHA GATE — everything that must be true of a candidate's ENGINE BYTES
# before a 40-shard spend, as one command. usage: final_sha_gate.sh <worktree> <sha>
#   1. attestation: helper_build_identity verify go_ssa at <sha> (receipt == bytes == source)
#   2. push <sha> as a throwaway probe branch (EC2 cannot scan an unpushed SHA)
#   3. launch the fleet canary at <sha> (one instance, ~20 min, ~$0.13), detached
#   4. run the LOCAL CLI probe at <sha> (relative-target scan of alertmanager, ~1 min)
# Prints the local verdict immediately; the fleet verdict comes from
# assert_prelaunch_canary.py on the printed round once its shard is terminal.
set -uo pipefail
WT="${1:?worktree}"; SHA="${2:?sha}"; SHORT=${SHA:0:9}
ROOT=/Users/yossi/MetricGuard; EV=/private/tmp/mg-r1055-evidence; mkdir -p "$EV"
[ "$(git -C "$WT" rev-parse HEAD)" = "$SHA" ] || { echo "GATE: worktree $WT is not at $SHA" >&2; exit 2; }
[ -z "$(git -C "$WT" status --porcelain)" ] || { echo "GATE: worktree dirty — refuse to attest a moving tree" >&2; exit 2; }
echo "== 1. attestation at $SHORT =="
( cd "$WT" && "$ROOT/.venv/bin/python" scripts/factory/helper_build_identity.py verify go_ssa 2>&1 | tail -3 ) | sed 's/^/   /'
( cd "$WT" && "$ROOT/.venv/bin/python" scripts/factory/helper_build_identity.py verify go_ssa >/dev/null 2>&1 ) || { echo "GATE FAIL: attestation" >&2; exit 3; }
echo "== 2. probe branch =="
git -C "$ROOT" branch -f "codex/canary-probe-$SHORT" "$SHA" && git -C "$ROOT" push -q origin "codex/canary-probe-$SHORT" && git -C "$ROOT" ls-remote origin "codex/canary-probe-$SHORT" | sed 's/^/   on origin: /'
echo "== 3. fleet canary (detached) =="
SUF=$(date -u +%Y%m%dT%H%M%SZ); R="canary-prelaunch-$SHORT-$SUF"; echo "$R" > "$EV/CANARY_ROUND.txt"; echo "$SHA" > "$EV/CANARY_SHA.txt"
( cd "$ROOT" && nohup bash scripts/ec2/canary/run_prelaunch_canary.sh "$SHA" "$SUF" > "$EV/canary-$SHORT.log" 2>&1 & )
echo "   round $R  (assert later: scripts/ec2/canary/assert_prelaunch_canary.py s3://metricguard-mega-scans-REDACTED/$R)"
echo "== 4. local CLI probe at $SHORT (engine imported from the worktree) =="
# the probe uses the canonical venv CLI, which imports metricguard from the MAIN checkout;
# point it at the worktree's engine for this run only.
PYTHONPATH="$WT" bash "$ROOT/scripts/ec2/canary/local_cli_probe.sh" 2>&1 | tail -3 | sed 's/^/   /'
echo "== gate summary: attestation PASS · probe branch pushed · canary $R launched · local probe above =="
