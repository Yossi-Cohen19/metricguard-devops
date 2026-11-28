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

**What counts.** A round is scored on its canonical report pairs (the one round
resolver, ``scripts/audit/public_report_corpus.py``: ``select_round_pairs`` then
``canonical_pairs``). Diagnostic copies under ``attempt-*`` (in progress,
failed, spot-interrupted) are counted and reported separately, never required:
their shards upload ``repo_shas.json`` only on the failure path, if at all. A
clone or pin failure leaves ``repo_shas.json`` without its closing brace
(``run_active_findings_shard.sh`` writes it line by line) and the failure path
uploads it under ``attempt-*-failed/``: such an unreadable copy is a warning; an
unreadable shard-root file is still an error.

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

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from scripts.audit.public_report_corpus import (
    canonical_pairs,
    mixed_round_shards,
    select_legacy_reports,
    select_round_pairs,
)


def _report_repo_names(
    round_dir: Path, mixed: dict | None = None,
) -> tuple[set[str], set[str]]:
    """Repositories with a canonical report pair, and those with only a diagnostic copy.

    Paired by content through the one round resolver (never by file-name
    suffix: ``trigger.dev`` yields ``mg_trigger.dev.json`` and
    ``mg_trigger.dev.dev.json``); a tree without public reports is a
    pre-audience-split tree, read as single developer envelopes.
    """
    selection = select_round_pairs(round_dir, mixed_shards=mixed) or select_legacy_reports(round_dir)
    canonical = set(canonical_pairs(selection))
    return canonical, set(selection) - canonical


def _under_attempt(path: Path, round_dir: Path) -> bool:
    return any(part.startswith("attempt-") for part in path.relative_to(round_dir).parts[:-1])


def main(argv: list[str]) -> int:
    if len(argv) != 2:
        print(f"usage: {Path(argv[0]).name} <round-dir>", file=sys.stderr)
        return 2
    round_dir = Path(argv[1])
    if not round_dir.is_dir():
        print(f"error: {round_dir} is not a directory", file=sys.stderr)
        return 2

    sha_files = sorted(round_dir.rglob("repo_shas.json"))
    if not sha_files:
        print(f"error: no repo_shas.json found under {round_dir}", file=sys.stderr)
        return 2

    recorded: set[str] = set()
    for sha_file in sha_files:
        try:
            with sha_file.open() as handle:
                payload = json.load(handle)
        except (OSError, json.JSONDecodeError) as exc:
            if _under_attempt(sha_file, round_dir):
                print(
                    f"warning: unreadable {sha_file}: {exc}; a failed attempt's copy (a clone or pin "
                    "failure leaves it without its closing brace), not counted",
                    file=sys.stderr,
                )
                continue
            print(f"error: cannot read {sha_file}: {exc}", file=sys.stderr)
            return 2
        if isinstance(payload, dict):
            recorded.update(str(key) for key in payload)

    mixed = mixed_round_shards(round_dir)
    exceptions: dict[str, int] = {"held": 0, "unavailable": 0}
    problems = []
    for shard, bound in mixed.items():
        if "error" in bound:
            problems.append(f"{shard}: {bound['error']}")
            continue
        if bound.get("source_error") and not bound["publication_errors"]:
            problems.append(f"{shard}: {bound['source_error']}")
        for repo, problem in bound["publication_errors"].items():
            problems.append(f"{shard}/{repo}: {problem}")
        for kind in exceptions:
            exceptions[kind] += bound["marker"]["counts"][kind]
    scanned, diagnostic = _report_repo_names(round_dir, mixed)
    if mixed:
        print(f"held reports: {exceptions['held']}; unavailable repos: {exceptions['unavailable']}")
        expected = {
            row["name"] for binding in mixed.values() if "marker" in binding
            for row in binding["marker"]["repos"] if row["outcome"] == "published"
        }
        for repo in sorted(expected - scanned):
            problems.append(f"{repo}: no unique, verified current publication")
    if problems:
        for problem in problems:
            print(f"error: {problem}", file=sys.stderr)
        return 1
    missing = sorted(scanned - recorded)

    print(f"repos with a report      : {len(scanned)}")
    print(f"diagnostic copies (not counted): {len(diagnostic)}")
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
