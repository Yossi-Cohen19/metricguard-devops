#!/usr/bin/env python3
"""Fail-closed content-integrity gate for a corpus shard.

Shard `_DONE` markers and report counts prove *completion*, never *content*.
A shard can clone the correct repositories, capture the correct commit SHAs,
and still emit a report whose findings were derived from source that the
recorded commit does not contain -- for example a Git submodule that the SSA
build bootstrap initializes after the source manifest was written, or a
working tree left populated by an earlier attempt.

This gate closes that hole with a single invariant:

    Every source path reported in ``mg_<repo>.json`` must be attributable to
    the Git index of ``<repo>`` at the commit recorded for that report.

Attribution deliberately mirrors MetricGuard's reporting convention that a
``file`` path is relative to the *nearest project root* rather than to the
scan root, so a reported path attributes when it equals a tracked path or is
a path-component suffix of one.  A leading ``<repo>/`` scan-root prefix is
also accepted.  Content that a submodule, an untracked build output, or a
foreign working tree supplied is tracked by no index entry and therefore
fails closed.

Exit status
-----------
0   every report fully attributed
1   at least one unattributable path (or a report/repository inconsistency)
2   usage or environment error

``--warn-only`` downgrades a violation to a printed report with exit 0 so the
gate can be observed on a round before it becomes shard-fatal.
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from scripts.audit.public_report_corpus import (  # noqa: E402
    NON_REPORT_NAMES,
    is_developer_envelope,
)

_PATH_KEYS = ("file", "file_path")


def _git(args: list[str], cwd: Path) -> str:
    completed = subprocess.run(
        ["git", *args],
        cwd=cwd,
        capture_output=True,
        text=True,
        check=False,
    )
    if completed.returncode != 0:
        raise RuntimeError(
            f"git {' '.join(args)} failed in {cwd}: {completed.stderr.strip()}"
        )
    return completed.stdout


def _reported_paths(payload: object) -> set[str]:
    """Collect every source path the report attributes a finding to.

    Walks the whole document rather than a fixed schema location: paths appear
    under ``active_issues``, ``root_cause_groups`` and ``suppressed_groups``,
    and a schema revision must not be able to silently hide a population from
    this gate.
    """
    found: set[str] = set()

    def walk(node: object) -> None:
        if isinstance(node, dict):
            for key, value in node.items():
                if key in _PATH_KEYS and isinstance(value, str) and value:
                    found.add(value)
                else:
                    walk(value)
        elif isinstance(node, list):
            for item in node:
                walk(item)

    walk(payload)
    return found


def _tracked_index(repo: Path, commit: str) -> dict[str, list[str]]:
    """Map basename -> paths tracked by ``commit``, for cheap suffix attribution.

    The index is taken from the recorded commit's tree rather than from the
    working directory, so the gate is equally valid on the scanning instance
    and in a post-round audit against a canonical clone.  Submodule content is
    represented in the tree only by its gitlink entry, which is exactly why
    submodule-supplied source cannot attribute here.
    """
    index: dict[str, list[str]] = defaultdict(list)
    listing = _git(["ls-tree", "-r", "-z", "--name-only", commit], cwd=repo)
    for tracked in listing.split("\0"):
        if tracked:
            index[tracked.rsplit("/", 1)[-1]].append(tracked)
    return index


def _attributes(candidate: str, index: dict[str, list[str]]) -> bool:
    for tracked in index.get(candidate.rsplit("/", 1)[-1], ()):
        if tracked == candidate or tracked.endswith("/" + candidate):
            return True
    return False


def _recorded_commit(payload: object) -> str | None:
    if not isinstance(payload, dict):
        return None
    source = (payload.get("provenance") or {}).get("source") or {}
    commit = source.get("repository_commit")
    return commit if isinstance(commit, str) and commit else None


def audit_report(report: Path, repos_dir: Path) -> list[str]:
    """Return human-readable violations for one report (empty == attributed)."""
    name = report.name[len("mg_") : -len(".json")]
    violations: list[str] = []
    try:
        payload = json.loads(report.read_text())
    except (OSError, json.JSONDecodeError) as exc:
        return [f"{name}: report is unreadable: {exc}"]

    repo = repos_dir / name
    if not (repo / ".git").exists():
        return [f"{name}: report has no matching repository at {repo}"]

    recorded = _recorded_commit(payload)
    if not recorded:
        return [f"{name}: report carries no provenance.source.repository_commit"]
    try:
        index = _tracked_index(repo, recorded)
    except RuntimeError as exc:
        return [f"{name}: recorded commit {recorded} is not resolvable in {repo}: {exc}"]

    unattributed: list[str] = []
    for path in sorted(_reported_paths(payload)):
        candidates = [path]
        if path.startswith(name + "/"):
            candidates.append(path[len(name) + 1 :])
        if not any(_attributes(candidate, index) for candidate in candidates):
            unattributed.append(path)

    if unattributed:
        violations.append(
            f"{name}: {len(unattributed)} reported path(s) are not tracked by "
            f"{name}@{recorded} -- the report describes source the recorded "
            f"commit does not contain"
        )
        violations.extend(f"    unattributed: {path}" for path in unattributed)
    return violations


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Assert every shard report is attributable to its recorded source commit."
    )
    parser.add_argument("report_dir", type=Path, help="directory holding mg_<repo>.json")
    parser.add_argument("repos_dir", type=Path, help="directory holding the cloned repositories")
    parser.add_argument(
        "--warn-only",
        action="store_true",
        help="print violations but exit 0 (observation mode)",
    )
    args = parser.parse_args()

    if not args.report_dir.is_dir():
        print(f"report directory does not exist: {args.report_dir}", file=sys.stderr)
        return 2
    if not args.repos_dir.is_dir():
        print(f"repository directory does not exist: {args.repos_dir}", file=sys.stderr)
        return 2

    # Public reports, identified by content (a developer report is the
    # non-public .dev.json sibling of a public report): trigger.dev's PUBLIC
    # report is mg_trigger.dev.json and is audited like every other.
    reports = sorted(
        path
        for path in args.report_dir.glob("mg_*.json")
        if path.name not in NON_REPORT_NAMES and not is_developer_envelope(path)
    )
    if not reports:
        print(f"no mg_<repo>.json reports found under {args.report_dir}", file=sys.stderr)
        return 2

    violations: list[str] = []
    for report in reports:
        violations.extend(audit_report(report, args.repos_dir))

    if not violations:
        print(f"source attribution OK: {len(reports)} report(s) fully attributed")
        return 0

    print(f"SOURCE ATTRIBUTION VIOLATION across {len(reports)} report(s):", file=sys.stderr)
    for line in violations:
        print(f"  {line}", file=sys.stderr)
    if args.warn_only:
        print("warn-only mode: not failing the shard", file=sys.stderr)
        return 0
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
