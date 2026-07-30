#!/usr/bin/env python3
"""Refuse to score a round whose ``repo_shas.json`` does not cover every repo scanned.

Round-scoring guard, owed by the 2026-07-30 config/policy review (condition C2).

**Why this exists.** ``oss_scan_simple.sh`` iterates *every* directory under the
shard's ``repos/`` root, so a clone that failed partway leaves a directory with
no ``.git`` — and a ``.git``-less tree is exactly the shape whose configuration
discovery used to walk *upward* out of the clone and adopt a file from the shard
root. That hole is closed structurally (``find_upward`` now derives its ceiling
from repository/project markers, excluding the discovery artifacts themselves),
but the residual remains worth refusing: a repo with no recorded SHA was not
scanned from a known revision, so no finding it produced is source-bindable, and
scoring it silently mixes unanchored rows into a round's numbers.

A repo present in ``repo_shas.json`` but absent from the reports is NOT an error
here — a shard may legitimately produce no report for a repo that yielded no
findings, and that direction is covered by the ``_DONE``/report-count checks.

Usage::

    python scripts/ec2/assert_repo_shas_cover_scanned_repos.py Reports/scans/<round>

Exits 0 when every scanned repo has a recorded SHA, 1 otherwise (listing the
offenders), and 2 on a usage/IO error — so it is safe to wire into a scoring
pipeline with ``set -e``.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

_PUBLIC_KIND = "metricguard_cardinality_public_report"


def _report_repo_names(round_dir: Path) -> set[str]:
    """Every repo that produced a report under ``round_dir``.

    Identified by ``report_kind`` rather than by filename: the repo
    ``trigger.dev`` yields ``mg_trigger.dev.json`` (public) *and*
    ``mg_trigger.dev.dev.json`` (developer), so any pairing that keys on the
    ``.dev.json`` suffix silently drops it. This trap has been hit twice in the
    campaign; do not reintroduce it.
    """
    names: set[str] = set()
    for path in round_dir.rglob("mg_*.json"):
        try:
            with path.open() as handle:
                payload = json.load(handle)
        except (OSError, json.JSONDecodeError):
            # A truncated or unreadable report is a round-health problem the
            # _DONE/report-count checks own; it is not evidence about SHAs.
            continue
        if not isinstance(payload, dict):
            continue
        is_public = payload.get("report_kind") == _PUBLIC_KIND
        is_dev = "findings" in payload
        if not (is_public or is_dev):
            continue
        # Derive the repo name from the CONTENT's kind, never from the suffix.
        # ``trigger.dev`` is why: its public report is ``mg_trigger.dev.json``
        # and its developer report is ``mg_trigger.dev.dev.json``, so stripping
        # ``.dev.json`` whenever it matches yields ``trigger`` for the public
        # file and silently invents a repo that does not exist. The kind tells
        # us which suffix is structural: public files end ``.json``, developer
        # files end ``.dev.json``. (This guard tripped over exactly that on its
        # own first run — the trap is not hypothetical.)
        stem = path.name[len("mg_"):]
        suffix = ".dev.json" if is_dev else ".json"
        if stem.endswith(suffix):
            stem = stem[: -len(suffix)]
        names.add(stem)
    return names


def main(argv: list[str]) -> int:
    if len(argv) != 2:
        print(f"usage: {Path(argv[0]).name} <round-dir>", file=sys.stderr)
        return 2
    round_dir = Path(argv[1])
    if not round_dir.is_dir():
        print(f"error: {round_dir} is not a directory", file=sys.stderr)
        return 2

    sha_files = list(round_dir.rglob("repo_shas.json"))
    if not sha_files:
        print(f"error: no repo_shas.json found under {round_dir}", file=sys.stderr)
        return 2

    recorded: set[str] = set()
    for sha_file in sha_files:
        try:
            with sha_file.open() as handle:
                payload = json.load(handle)
        except (OSError, json.JSONDecodeError) as exc:
            print(f"error: cannot read {sha_file}: {exc}", file=sys.stderr)
            return 2
        if isinstance(payload, dict):
            recorded.update(str(key) for key in payload)

    scanned = _report_repo_names(round_dir)
    missing = sorted(scanned - recorded)

    print(f"repos with a report      : {len(scanned)}")
    print(f"repos with a recorded SHA: {len(recorded)}")
    if missing:
        print(f"MISSING SHA ({len(missing)}) — refusing to score:")
        for name in missing:
            print(f"  {name}")
        return 1
    print("OK: every scanned repo has a recorded SHA")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
