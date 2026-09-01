#!/usr/bin/env python3
"""Mechanically assert the pre-launch canary's six outcomes from its S3 prefix.

usage: assert_prelaunch_canary.py <s3-round-prefix>

Exit 0 only when EVERY assertion holds. Prints one line per assertion with
PASS/FAIL and the observed value, so a failure is diagnosable without opening
the reports. The expectations are the 2026-09-01 A/B/C ruling, pinned to the
r1054 commits the canary scans (see prelaunch_canary_pins.json).
"""
from __future__ import annotations

import json
import subprocess
import sys
import tempfile
from pathlib import Path

EXPECT = {
    # repo: (allowed analysis_status sets, required health_status keys, forbidden keys)
    "argo-workflows": ({"ok"}, set(), {"partial_recovered", "source_coverage_gap_disclosed"}),
    "alertmanager": ({"ok"}, set(), {"partial_recovered", "source_coverage_gap_disclosed"}),
    "k3s": (None, {"production_analysis_failure_attributed"}, {"partial_recovered"}),
    "kapacitor": (None, {"source_coverage_gap_disclosed"}, {"partial_recovered", "healthy"}),
}



# 2026-09-01: round1055 attempt 3 lost loki, kubernetes and grafana to ONE defect —
# a Finding validator ("Go series-scope fact bundle is incomplete") that aborts
# the whole scan with exit 3 at go_ssa_cross_reference_start. The four-repo
# canary could not see it. loki (463 s) is now in the set, and a repo that
# produces NO report — or a report with zero findings where r1054 had
# thousands — fails the gate outright, before any health assertion.
SCAN_MUST_COMPLETE = {"loki": 1000}   # repo -> minimum findings (r1054 had 1,362)

def main() -> int:
    prefix = sys.argv[1].rstrip("/")
    tmp = Path(tempfile.mkdtemp(prefix="mg-canary-assert-"))
    subprocess.run(
        ["aws", "s3", "sync", f"{prefix}/", str(tmp), "--exclude", "*",
         "--include", "*/_DONE", "--include", "*/_FAILED", "--include", "*.dev.json",
         "--include", "*/attempt-*/reports/*.dev.json", "--quiet"],
        check=False,
    )
    ok = True

    def report(name: str, passed: bool, observed: str) -> None:
        nonlocal ok
        ok = ok and passed
        print(f"  [{'PASS' if passed else 'FAIL'}] {name}: {observed}")

    done = list(tmp.rglob("_DONE"))
    failed = [p for p in tmp.rglob("_FAILED") if "attempt-" not in str(p)]
    report("1. shard reached _DONE, not _FAILED",
           len(done) == 1 and not failed,
           f"_DONE={len(done)} root _FAILED={len(failed)}"
           + (f" body={failed[0].read_text()[:160]!r}" if failed else ""))

    reports = {p.name.removeprefix("mg_").removesuffix(".dev.json"): p
               for p in tmp.rglob("mg_*.dev.json") if "attempt-" not in str(p)}
    # fall back to attempt subtree only for diagnosis, never for a PASS
    # 0. scan-completed gate (2026-09-01): a repo in SCAN_MUST_COMPLETE with no
    #    root report, or with fewer findings than its floor, fails the gate before
    #    any health assertion — this is the exit-3 series-scope abort class that
    #    took loki/kubernetes/grafana off round1055 attempt 3.
    for repo, floor in SCAN_MUST_COMPLETE.items():
        p0 = reports.get(repo)
        if p0 is None:
            report(f"0. {repo} scan completed", False, "NO root report — scan aborted (exit-3 class)")
            continue
        n0 = len(json.load(p0.open()).get("findings") or [])
        report(f"0. {repo} scan completed", n0 >= floor, f"{n0} findings (floor {floor}; r1054 1,362)")
    for repo, (statuses, required, forbidden) in EXPECT.items():
        p = reports.get(repo)
        if p is None:
            report(f"2-4. {repo} present at shard root", False, "report missing at root")
            continue
        go = (json.load(p.open()).get("ssa_engines") or {}).get("go") or {}
        st = go.get("analysis_status")
        st_set = set(st) if isinstance(st, list) else ({st} if st else set())
        hs = go.get("health_status") or {}
        keys = set(hs) if isinstance(hs, dict) else set()
        conds = []
        if statuses is not None:
            conds.append(st_set == statuses)
        conds.append(required <= keys)
        conds.append(not (forbidden & keys))
        report(f"2-4. {repo}", all(conds),
               f"analysis_status={st} health_status={json.dumps(hs)}")
    any_pr = [r for r, p in reports.items()
              if "partial_recovered" in ((json.load(p.open()).get("ssa_engines") or {}).get("go") or {}).get("health_status", {})]
    report("5. no partial_recovered in any report", not any_pr, f"{any_pr or 'none'}")
    stale = [r for r, p in reports.items()
             if "stale_analyzer_build" in json.dumps((json.load(p.open()).get("ssa_engines") or {}).get("typescript") or {})]
    report("6. no stale_analyzer_build in any ts_ssa block", not stale, f"{stale or 'none'}")
    print("CANARY VERDICT:", "PASS — launchable" if ok else "FAIL — do NOT launch the corpus")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
