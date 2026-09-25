#!/usr/bin/env python3
"""Project Lane AD's 74 Round1036 red rows against historical or fresh reports."""

from __future__ import annotations

import argparse
import re
from pathlib import Path

from validate_ts_ssa_shard_health import validate_single_report

ROOT = Path(__file__).resolve().parents[2]
RED_LIST = ROOT / "Reports/audits/fixes_for_1_9_2/fixtures/ROUND1036_RED_LIST.txt"
ROW_RE = re.compile(
    r"^(?P<repo>[^:]+):(?P<engine>java|go|csharp):health_status=(?P<status>[^:]+)$"
)
MISSING_RECEIPT = {
    "java": (
        "allowed_degraded_projects[class=partial_classpath_attributed|"
        "partial_recovered_attributed]+resolver_outcomes+structured_warning"
    ),
    "go": "production_analysis_failure_attributed_modules+structured_warning",
    "csharp": "allowed_degraded_projects[class=degraded_build_attributed]+structured_warning",
}


def _rows() -> list[tuple[str, str, str]]:
    rows: list[tuple[str, str, str]] = []
    for line_number, raw in enumerate(
        RED_LIST.read_text(encoding="utf-8").splitlines(), start=1
    ):
        match = ROW_RE.fullmatch(raw)
        if match is None:
            raise ValueError(f"malformed Round1036 red row {line_number}: {raw!r}")
        rows.append((match["repo"], match["engine"], match["status"]))
    if len(rows) != 74 or len(set(rows)) != 74:
        raise ValueError("Round1036 red-list cardinality/uniqueness drifted")
    return rows


def _find_report(reports_root: Path, repo: str) -> Path | None:
    matches = sorted(reports_root.rglob(f"mg_{repo}.dev.json"))
    if len(matches) > 1:
        raise ValueError(f"ambiguous fresh report for {repo}: {len(matches)} matches")
    return matches[0] if matches else None


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--reports-root",
        type=Path,
        help="Fresh producer report tree. Omit for the historical no-receipt projection.",
    )
    args = parser.parse_args()
    print("repo\tengine\tround1036_status\tprojection\treceipt_or_problem")
    for repo, engine, status in _rows():
        if args.reports_root is None:
            verdict = "STAYS-red"
            detail = f"missing:{MISSING_RECEIPT[engine]}"
        else:
            report = _find_report(args.reports_root, repo)
            if report is None:
                verdict = "STAYS-red"
                detail = "missing:fresh_developer_report"
            else:
                healthy, message = validate_single_report(report)
                verdict = "PASSES-with-proof" if healthy else "STAYS-red"
                detail = message.replace("\t", " ").replace("\n", " ")
        print(f"{repo}\t{engine}\t{status}\t{verdict}\t{detail}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
