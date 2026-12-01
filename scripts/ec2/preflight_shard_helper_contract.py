#!/usr/bin/env python3
"""Refuse an engine commit whose shard helper lacks the verified repo-list corpus check.

The out-of-corpus fail-closed runs from the engine checkout at MG_SCAN_BRANCH
(scripts/ec2/run_active_findings_shard.sh), so an engine that predates it, or
whose check was edited or moved, would skip it silently. The check is the block
between the begin/end marker lines: its normalized SHA-256 must equal
BLOCK_SHA256, and it must sit at top level before the first ``git clone``. This
reads only local git objects and never calls AWS. A validation render warns when
the SHA is not a local commit; a launch refuses.
"""

from __future__ import annotations

import argparse
import hashlib
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
HELPER = "scripts/ec2/run_active_findings_shard.sh"
TRANSPORT_FILES = (HELPER, "scripts/ec2/pinned_source_transport.py", "scripts/ec2/fleet_assignment.py")
BEGIN = "# mg-shard-contract: repo-list-corpus-v1 begin"
END = "# mg-shard-contract: repo-list-corpus-v1 end"
# Normalized: each line right-stripped, blank lines dropped, joined with "\n" plus a final "\n".
BLOCK_SHA256 = "74837dbee84e181a80ba59f42470a619257d480e79703526332e91c0c838168b"


def git(*args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["git", "-C", str(ROOT), *args], capture_output=True, text=True, timeout=60, check=False
    )


def block_digest(lines: list[str]) -> str:
    normalized = [line.rstrip() for line in lines if line.strip()]
    return hashlib.sha256(("\n".join(normalized) + "\n").encode()).hexdigest()


def contract_problem(text: str) -> str | None:
    lines = text.splitlines()
    begins = [i for i, line in enumerate(lines) if line == BEGIN]
    ends = [i for i, line in enumerate(lines) if line == END]
    if len(begins) != 1 or len(ends) != 1 or ends[0] <= begins[0]:
        return f"lacks exactly one '{BEGIN}' ... '{END}' contract block"
    digest = block_digest(lines[begins[0] + 1 : ends[0]])
    if digest != BLOCK_SHA256:
        return f"contract block differs from the verified check (sha256 {digest}, expected {BLOCK_SHA256})"
    clones = [
        i
        for i, line in enumerate(lines)
        if "git clone" in line and not line.lstrip().startswith("#")
    ]
    if not clones or ends[0] > clones[0]:
        return "contract block does not run before the first source clone"
    return None


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sha")
    parser.add_argument("--validation-only", action="store_true")
    parser.add_argument("--source-transports", action="store_true")
    args = parser.parse_args()
    if not re.fullmatch(r"[0-9a-f]{40}", args.sha):
        print("ERROR: engine must be a full lowercase 40-hex SHA", file=sys.stderr)
        return 2
    resolved = git("rev-parse", "--verify", "--quiet", f"{args.sha}^{{commit}}")
    if resolved.returncode != 0 or resolved.stdout.strip() != args.sha:
        message = (
            f"engine {args.sha} is not a commit in {ROOT}; cannot verify that {HELPER} "
            "carries the repo-list corpus check"
        )
        if args.validation_only:
            print(
                f"WARNING: {message} (validation render continues; a launch refuses)",
                file=sys.stderr,
            )
            return 0
        print(f"ERROR: {message}", file=sys.stderr)
        return 2
    shown = git("show", f"{args.sha}:{HELPER}")
    problem = f"cannot read {HELPER}" if shown.returncode != 0 else contract_problem(shown.stdout)
    if problem is not None:
        print(
            f"ERROR: engine {args.sha} {HELPER} {problem}: its shards would skip the "
            "out-of-corpus check. Use an engine commit that includes the verified block.",
            file=sys.stderr,
        )
        return 2
    if args.source_transports:
        for path in TRANSPORT_FILES:
            committed = git("show", f"{args.sha}:{path}")
            if committed.returncode or committed.stdout != (ROOT / path).read_text():
                print(f"ERROR: engine {args.sha} lacks the reviewed source transport code at {path}", file=sys.stderr)
                return 2
    print(
        f"Shard helper contract: {args.sha} {HELPER} carries the verified corpus block ({BLOCK_SHA256[:12]})"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
