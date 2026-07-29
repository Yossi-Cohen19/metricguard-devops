#!/usr/bin/env python3
"""Initialize only Git submodules required by local Go replacements.

Corpus repositories are intentionally cloned without recursively fetching every
submodule.  Some production Go modules, however, replace a dependency with a
path backed by a Git submodule.  Leaving that exact source dependency absent
turns an otherwise valid SSA run into partial coverage.

This helper inspects parsed ``go.mod`` replacement directives and initializes
only missing targets that are contained by a declared submodule path.  A
required submodule that cannot be initialized is fatal: continuing would make a
known source gap look like a completed validation shard.

Every initialized submodule is also RECORDED to ``--output`` as
``{repo, submodule_path, url, commit}``.  The parent repository's own commit
does not describe submodule content -- a submodule sitting at its pinned
gitlink leaves ``git status --porcelain`` clean -- so without this record a
shard could pull tens of thousands of foreign source files into the scan tree
with no artifact in the round naming where they came from.  The source
manifest consumes this file so nested sources are provenance-bound too.
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

_RECORD_SCHEMA = "metricguard.go_local_replace_submodules.v1"

_PRUNED_DIRS = {".git", "node_modules", "vendor"}
_GITHUB_HTTPS_REWRITES = (
    "url.https://github.com/.insteadOf=git@github.com:",
    "url.https://github.com/.insteadOf=ssh://git@github.com/",
)


def _run(
    args: list[str],
    *,
    cwd: Path,
    check: bool = True,
    env: dict[str, str] | None = None,
) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        args,
        cwd=cwd,
        check=check,
        capture_output=True,
        text=True,
        env=env,
    )


def _declared_submodule_paths(repo: Path) -> dict[Path, str]:
    """Map each declared submodule path to its declared URL (``""`` if absent)."""
    gitmodules = repo / ".gitmodules"
    if not gitmodules.is_file():
        return {}

    keys = _run(
        [
            "git",
            "config",
            "--file",
            str(gitmodules),
            "--name-only",
            "--get-regexp",
            r"^submodule\..*\.path$",
        ],
        cwd=repo,
        check=False,
    )
    if keys.returncode not in (0, 1):
        raise RuntimeError(f"cannot read {gitmodules}: {keys.stderr.strip()}")

    paths: dict[Path, str] = {}
    repo_root = repo.resolve()
    for key in keys.stdout.splitlines():
        value = _run(
            ["git", "config", "--file", str(gitmodules), "--get", key],
            cwd=repo,
        ).stdout.strip()
        candidate = Path(value)
        if not value or candidate.is_absolute() or ".." in candidate.parts:
            raise RuntimeError(f"unsafe submodule path in {gitmodules}: {value!r}")
        resolved = (repo / candidate).resolve(strict=False)
        if not resolved.is_relative_to(repo_root) or resolved == repo_root:
            raise RuntimeError(f"submodule path escapes repository: {value!r}")
        url = _run(
            [
                "git",
                "config",
                "--file",
                str(gitmodules),
                "--get",
                key.removesuffix(".path") + ".url",
            ],
            cwd=repo,
            check=False,
        )
        paths[candidate] = url.stdout.strip() if url.returncode == 0 else ""
    return paths


def _go_mod_files(repo: Path) -> list[Path]:
    result: list[Path] = []
    for current, dirnames, filenames in os.walk(repo):
        dirnames[:] = sorted(name for name in dirnames if name not in _PRUNED_DIRS)
        if "go.mod" in filenames:
            result.append(Path(current) / "go.mod")
    return sorted(result)


def _go_mod_environment() -> dict[str, str]:
    go_env = {**os.environ, "GOWORK": "off"}
    if not go_env.get("GOMODCACHE") and not go_env.get("GOPATH"):
        cache = Path(tempfile.gettempdir()) / "metricguard-go-submodule-modcache"
        cache.mkdir(parents=True, exist_ok=True)
        go_env["GOMODCACHE"] = str(cache)
    return go_env


def _local_replacements(go_mod: Path) -> list[Path]:
    parsed = _run(
        ["go", "mod", "edit", "-json"],
        cwd=go_mod.parent,
        check=False,
        env=_go_mod_environment(),
    )
    if parsed.returncode != 0:
        print(
            f"WARN: cannot parse {go_mod}; Go SSA will retain honest module health: "
            f"{parsed.stderr.strip()}",
            file=sys.stderr,
        )
        return []
    try:
        payload = json.loads(parsed.stdout)
    except json.JSONDecodeError as exc:
        print(
            f"WARN: invalid go mod edit envelope for {go_mod}: {exc}",
            file=sys.stderr,
        )
        return []

    replacements: list[Path] = []
    for replacement in payload.get("Replace") or []:
        raw_path = ((replacement.get("New") or {}).get("Path") or "").strip()
        candidate = Path(raw_path)
        if raw_path and (candidate.is_absolute() or raw_path.startswith(".")):
            replacements.append(candidate)
    return replacements


def _required_submodules(repo: Path, declared: list[Path]) -> tuple[set[Path], list[Path]]:
    repo_root = repo.resolve()
    declared_roots = {
        path: (repo / path).resolve(strict=False)
        for path in declared
    }
    required: set[Path] = set()
    required_targets: list[Path] = []
    for go_mod in _go_mod_files(repo):
        for replacement in _local_replacements(go_mod):
            target = (
                replacement.resolve(strict=False)
                if replacement.is_absolute()
                else (go_mod.parent / replacement).resolve(strict=False)
            )
            if not target.is_relative_to(repo_root) or (target / "go.mod").is_file():
                continue
            for submodule_path, submodule_root in declared_roots.items():
                if target == submodule_root or target.is_relative_to(submodule_root):
                    required.add(submodule_path)
                    required_targets.append(target)
                    break
    return required, required_targets


def _submodule_update_command(required: set[Path]) -> list[str]:
    command = ["git"]
    for rewrite in _GITHUB_HTTPS_REWRITES:
        command.extend(("-c", rewrite))
    command.extend(
        (
            "submodule",
            "update",
            "--init",
            "--recursive",
            "--depth",
            "1",
            "--",
            *(path.as_posix() for path in sorted(required)),
        )
    )
    return command


def _submodule_commit(repo: Path, submodule_path: Path) -> str:
    """Commit the initialized submodule actually holds (what the scan reads)."""
    checked_out = _run(
        ["git", "rev-parse", "HEAD"],
        cwd=repo / submodule_path,
        check=False,
    )
    if checked_out.returncode == 0 and checked_out.stdout.strip():
        return checked_out.stdout.strip()
    # Fall back to the parent's gitlink so a record is never silently empty.
    gitlink = _run(
        ["git", "ls-tree", "HEAD", "--", submodule_path.as_posix()],
        cwd=repo,
        check=False,
    )
    fields = gitlink.stdout.split()
    return fields[2] if gitlink.returncode == 0 and len(fields) >= 3 else ""


def initialize_required_submodules(repos_dir: Path) -> list[dict[str, str]]:
    records: list[dict[str, str]] = []
    for repo in sorted(path for path in repos_dir.iterdir() if (path / ".git").exists()):
        declared = _declared_submodule_paths(repo)
        if not declared:
            continue
        required, targets = _required_submodules(repo, list(declared))
        if not required:
            continue

        rendered = " ".join(path.as_posix() for path in sorted(required))
        print(f"Initializing Go local-replace submodules for {repo.name}: {rendered}")
        command = _submodule_update_command(required)
        completed = _run(command, cwd=repo, check=False)
        if completed.returncode != 0:
            detail = completed.stderr.strip() or completed.stdout.strip()
            raise RuntimeError(
                f"required Go source submodule initialization failed in {repo}: {detail}"
            )
        missing = [target for target in targets if not (target / "go.mod").is_file()]
        if missing:
            rendered_missing = ", ".join(str(path) for path in missing)
            raise RuntimeError(
                f"required Go replacement target remains absent in {repo}: {rendered_missing}"
            )
        for submodule_path in sorted(required):
            records.append(
                {
                    "repo": repo.name,
                    "submodule_path": submodule_path.as_posix(),
                    "url": declared.get(submodule_path, ""),
                    "commit": _submodule_commit(repo, submodule_path),
                }
            )
    return records


def write_record(records: list[dict[str, str]], output: Path) -> None:
    """Always write the record, empty list included.

    An absent file must mean "the bootstrap never ran", never "no submodules
    were needed"; the source manifest has to be able to tell those apart.
    """
    output.parent.mkdir(parents=True, exist_ok=True)
    document = {"schema_version": _RECORD_SCHEMA, "submodules": records}
    output.write_text(
        json.dumps(document, indent=2, sort_keys=True) + "\n", encoding="utf-8"
    )


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Initialize Git submodules required by local Go replacements."
    )
    parser.add_argument("repos_dir", type=Path)
    parser.add_argument(
        "--output",
        type=Path,
        required=True,
        help=(
            "where to record each initialized submodule. Required rather than "
            "defaulted: the caller owns the record's location, and the source "
            "manifest treats an absent file as 'the bootstrap never ran'."
        ),
    )
    args = parser.parse_args()
    repos_dir = args.repos_dir.resolve()
    if not repos_dir.is_dir():
        print(f"repository directory does not exist: {repos_dir}", file=sys.stderr)
        return 2
    try:
        records = initialize_required_submodules(repos_dir)
        write_record(records, args.output)
    except (OSError, subprocess.SubprocessError, RuntimeError) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1
    print(f"Go local-replace submodules initialized: {len(records)}")
    for record in records:
        print(
            f"  {record['repo']}: {record['submodule_path']} "
            f"<- {record['url'] or '(no url)'} @ {record['commit'] or '(unknown)'}"
        )
    print(f"Submodule record written to: {args.output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
