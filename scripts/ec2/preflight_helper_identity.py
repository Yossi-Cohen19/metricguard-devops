#!/usr/bin/env python3
"""Verify all four helpers in an isolated checkout before requesting EC2 capacity.

Tracked bytes come exclusively from the pinned commit. C# is not tracked, so
build and attest it from that clean source instead of trusting a host receipt.
The verifier itself must match the pinned commit. Never pushes or calls AWS.
"""

from __future__ import annotations

import argparse
import re
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))


def git(repo: Path, *args: str) -> str:
    return subprocess.run(
        ["git", "-C", str(repo), *args], check=True, capture_output=True,
        text=True, timeout=120,
    ).stdout.strip()


def preflight(repo: Path, sha: str) -> list[str]:
    from scripts.factory import helper_build_identity as identity

    if not re.fullmatch(r"[0-9a-f]{40}", sha):
        return ["candidate must be a full lowercase commit SHA"]
    if git(repo, "rev-parse", f"{sha}^{{commit}}") != sha:
        return ["candidate did not resolve to the requested commit"]
    # Prevent a changed working-tree verifier from blessing an older candidate
    # under different rules. Requiring both exact blobs also prevents a stale
    # preflight implementation from skipping a newly added helper contract.
    for relative, active in (
        ("scripts/factory/helper_build_identity.py", Path(identity.__file__)),
        ("scripts/ec2/preflight_helper_identity.py", Path(__file__)),
    ):
        if git(repo, "show", f"{sha}:{relative}") != active.read_text().strip():
            return [f"verifier differs from candidate: {relative}"]
    with tempfile.TemporaryDirectory(prefix="mg-helper-preflight-") as temporary:
        checkout = Path(temporary) / "candidate"
        subprocess.run(
            ["git", "clone", "--quiet", "--shared", "--no-checkout", str(repo), str(checkout)],
            check=True, timeout=120,
        )
        # Avoid materializing historical report/mirror trees. Full Git history
        # is retained for Java ordering and Go's embedded source revision.
        git(checkout, "sparse-checkout", "set", "--no-cone", "/metricguard/", "/scripts/", "/pyproject.toml", "/.gitignore")
        git(checkout, "checkout", "--quiet", "--detach", sha)
        if git(checkout, "rev-parse", "HEAD") != sha or git(checkout, "status", "--porcelain"):
            return ["candidate checkout is not clean at the requested SHA"]
        previous = identity.REPO_ROOT
        try:
            identity.REPO_ROOT = checkout
            problems = [problem for name in sorted(identity.HELPERS) if name != "cs_ssa"
                        for problem in identity.verify(identity.HELPERS[name], required=True)]
            if problems:
                return problems
            identity.build_and_record(identity.HELPERS["cs_ssa"])
            return identity.verify(identity.HELPERS["cs_ssa"], required=True)
        finally:
            identity.REPO_ROOT = previous


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sha")
    parser.add_argument("--repo", type=Path, default=ROOT)
    args = parser.parse_args()
    try:
        problems = preflight(args.repo.resolve(), args.sha)
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as exc:
        problems = [str(exc)]
    for problem in problems:
        print(f"FAIL helper preflight: {problem}", file=sys.stderr)
    if problems:
        return 1
    print(f"PASS clean candidate {args.sha}: go_ssa ts_ssa java_ssa cs_ssa")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
