#!/usr/bin/env bash
# LOCAL CLI PROBE — the half of the pre-launch gate the fleet canary cannot do.
#
# Why (2026-09-01): the fleet shard path hands the Go analyzer an ABSOLUTE
# module root; a customer's `metricguard scan .` hands it a RELATIVE one via the
# CLI prescan. A containment guard written as `filepath.Rel(target, dir)` passed
# the fleet canary and silently revoked a rescue for every CLI user. This probe
# runs the REAL CLI on ONE small pinned repo from a relative path and asserts the
# Go health verdict — debug-evidence scale (alertmanager ~50s), never a corpus.
#
# usage: local_cli_probe.sh [<engine-root>] [<expected analysis_status>]
#   engine-root: the checkout whose ENGINE must be exercised (default: main).
#   Which engine Python imports is decided by CWD (`sys.path[0]=''`), NOT by
#   PYTHONPATH — the PEP 660 editable finder sits last on sys.meta_path. So we
#   `cd` into the engine root and scan the pinned clone through its
#   `repos_with_active_findings` symlink as a RELATIVE path, then ASSERT the
#   imported engine is the one we meant (this mechanism has been described
#   wrongly twice; verify, never trust).
set -uo pipefail
MAIN=/Users/yossi/MetricGuard
ROOT="${1:-$MAIN}"; EXPECT="${2:-ok}"
OUT=/private/tmp/mg-local-cli-probe; rm -rf "$OUT"; mkdir -p "$OUT"
cd "$ROOT" || exit 2
rel="repos_with_active_findings/A/alertmanager"; [ -d "$rel" ] || { echo "no $rel under $ROOT" >&2; exit 2; }
got=$("$MAIN/.venv/bin/python" -c "import metricguard,os; print(os.path.realpath(os.path.dirname(metricguard.__file__)))")
want=$(cd "$ROOT/metricguard" && pwd -P)
[ "$got" = "$want" ] || { echo "ENGINE MISMATCH: python imports $got, wanted $want — refusing to report a verdict" >&2; exit 4; }
echo ">>> engine $(git -C "$ROOT" rev-parse --short HEAD) imported from $got"
echo ">>> metricguard scan ./$rel (RELATIVE target, cwd=$ROOT)"
METRICGUARD_ALLOW_ABSOLUTE_OUTPUT=1 MG_FORCE_ENTERPRISE=1 \
  "$MAIN/.venv/bin/python" -m metricguard.cli scan "./$rel" --workers 10 --format json --output "$OUT/probe.json" \
  > "$OUT/scan.log" 2>&1; rc=$?
echo "    scan rc=$rc"
DEV="$OUT/probe.dev.json"; [ -f "$DEV" ] || DEV="$OUT/probe.json"
python3 - "$DEV" "$EXPECT" <<'PY'
import json,sys
d=json.load(open(sys.argv[1])); go=(d.get("ssa_engines") or {}).get("go") or {}
st=go.get("analysis_status"); hs=go.get("health_status")
st_set=set(st) if isinstance(st,list) else ({st} if st else set())
ok = (sys.argv[2] in st_set) and ("partial_recovered" not in (hs or {})) and (go.get("packages_loaded") or 0) > 0
print(f"    analysis_status={st} health_status={json.dumps(hs)} packages_loaded={go.get('packages_loaded')}")
print("LOCAL CLI PROBE:", "PASS" if ok else f"FAIL (expected {sys.argv[2]!r} in analysis_status, no partial_recovered, packages_loaded>0)")
sys.exit(0 if ok else 1)
PY
