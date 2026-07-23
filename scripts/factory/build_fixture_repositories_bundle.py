#!/usr/bin/env python3
"""Produce the fixture-repositories bundle the counted fleet's F0 gate consumes.

Runner-fleet Blocker-2: the six F0 fixture repositories are gitignored local
clones (``repos_with_active_findings/<L>/<repo>``), so no runner image could
ever satisfy ``PHASE3_FIXTURE_REPO_ROOT`` — the workflow asserts the path but
nothing provisions it.  This module is the missing producer: it packages the
six pinned checkouts as REAL git repositories (the gate's integrity model is
git-native: own-toplevel + exact detached HEAD + clean porcelain,
``f0_fixture_gate.py`` preflight/postflight), measured as a schema-v1 bundle
identity (``RunnerAttestation.fixture_bundle``, name ``fixture-repositories``)
that the counted runner re-measures at
``/opt/metricguard/phase3/fixtures/{bundle.tar,tree/}``.

Design constraints, each verified against the consuming code:

- ``offline_dependency_bundle.compute_tree_identity`` hard-fails on symbolic
  links, and three fixtures carry worktree symlinks (agent-config files and a
  ``proc/self`` test fixture).  Clones are therefore created with
  ``core.symlinks=false`` — git materializes them as regular "plink" files,
  keeps ``git status`` clean, and persists the setting into each clone's
  config so the runner-side status checks agree.
- Empty directories are invisible to both the tree identity and the
  deterministic tar, so each clone gets a loose ``refs/heads/pinned`` ref
  after the detached checkout — guaranteeing ``.git/refs/heads`` survives the
  archive round-trip (git repository discovery needs ``refs/``).
- ``git clone --no-local`` (never hardlinks), ``--template=`` (no host hook
  samples), isolated git config (``GIT_CONFIG_GLOBAL/SYSTEM=/dev/null``) and
  ``pack.threads=1`` keep the produced bytes host-independent and A/B
  reproducible on one host.
- The producer never certifies itself: after writing ``bundle.tar`` it
  re-extracts into a scratch directory, re-measures with the REAL
  ``compute_tree_identity`` walker, and re-runs the gate's own git integrity
  checks (toplevel / detached HEAD / clean porcelain / core.symlinks) on the
  EXTRACTED clones.  Any mismatch is a hard failure.
- Submodules are intentionally left uninitialized: the canonical clones that
  produced the pinned row baselines (417/67/82/388/142/25) have them
  uninitialized (sentry-python ``checkouts/data-schemas``), so a fresh
  uninitialized clone reproduces the pinned scan surface.

The bundle is a measured INPUT pinned by identity in the runner attestations
(commitment style) — it is built once and measured, not twice-built; EQ-009
byte-identity applies to counted OUTPUT artifacts, never to this bundle.

Usage:

    python scripts/factory/build_fixture_repositories_bundle.py \
        --checkout . --out ~/phase3-fixture-repositories-bundle \
        --source-date-epoch 1784764787
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import stat
import sys
import tarfile
import tempfile
from pathlib import Path

try:
    from scripts.factory import offline_dependency_bundle as odb
    from scripts.factory.build_offline_dependency_bundle import (
        ProducerError,
        _run,
        _sha256_file,
        _tree_entries,
    )
except ImportError:  # direct script execution outside the repo package context
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import offline_dependency_bundle as odb  # type: ignore[no-redef]  # noqa: E402
    from build_offline_dependency_bundle import (  # type: ignore[no-redef]  # noqa: E402
        ProducerError,
        _run,
        _sha256_file,
        _tree_entries,
    )

BUNDLE_NAME = "fixture-repositories"
MANIFEST_SCHEMA = "phase3-f0-v1"
_COMMIT_HEX = frozenset("0123456789abcdef")


def _git_env() -> dict[str, str]:
    """Host-isolated git environment: no user/system config, no prompts."""
    return {
        "GIT_CONFIG_GLOBAL": os.devnull,
        "GIT_CONFIG_SYSTEM": os.devnull,
        "GIT_TERMINAL_PROMPT": "0",
        "LC_ALL": "C",
        "TZ": "UTC",
    }


def _git_out(argv: list[str], *, cwd: Path, label: str) -> str:
    import subprocess

    completed = subprocess.run(
        ["git", *argv],
        cwd=str(cwd),
        env={**os.environ, **_git_env()},
        capture_output=True,
        text=True,
        check=False,
    )
    if completed.returncode != 0:
        tail = (completed.stderr or completed.stdout or "").strip()[-2000:]
        raise ProducerError(f"{label} failed (exit {completed.returncode}):\n{tail}")
    return completed.stdout


def _load_fixture_manifest(path: Path) -> list[dict[str, object]]:
    try:
        raw = path.read_bytes()
    except OSError as exc:
        raise ProducerError(f"cannot read fixture manifest {path}: {exc}") from exc
    try:
        document = json.loads(raw)
    except ValueError as exc:
        raise ProducerError(f"fixture manifest {path} is not valid JSON: {exc}") from exc
    if not isinstance(document, dict) or document.get("fixture_set") != MANIFEST_SCHEMA:
        raise ProducerError(f"fixture manifest {path} lacks fixture_set {MANIFEST_SCHEMA!r}")
    if document.get("schema_version") != 1:
        raise ProducerError(f"fixture manifest {path} has unsupported schema_version")
    fixtures = document.get("repositories")
    if not isinstance(fixtures, list) or not fixtures:
        raise ProducerError(f"fixture manifest {path} has no repositories list")
    seen_paths: set[str] = set()
    for row in fixtures:
        if not isinstance(row, dict):
            raise ProducerError("fixture manifest rows must be objects")
        relative = row.get("relative_path")
        commit = row.get("commit")
        if not isinstance(relative, str) or not relative or relative.startswith(("/", ".")):
            raise ProducerError(f"fixture relative_path is unsafe: {relative!r}")
        if ".." in relative.split("/"):
            raise ProducerError(f"fixture relative_path traverses: {relative!r}")
        if relative in seen_paths:
            raise ProducerError(f"fixture relative_path duplicated: {relative!r}")
        seen_paths.add(relative)
        if (
            not isinstance(commit, str)
            or len(commit) != 40
            or not set(commit) <= _COMMIT_HEX
        ):
            raise ProducerError(f"fixture commit is not a 40-hex sha: {commit!r}")
    return fixtures


def _verify_clone(clone: Path, *, commit: str, label: str) -> None:
    """The gate's own git-native integrity contract, applied producer-side."""
    toplevel = _git_out(
        ["rev-parse", "--show-toplevel"], cwd=clone, label=f"{label}: toplevel"
    ).strip()
    if Path(toplevel).resolve() != clone.resolve():
        raise ProducerError(f"{label}: clone is not its own git toplevel: {toplevel}")
    head = _git_out(["rev-parse", "HEAD"], cwd=clone, label=f"{label}: HEAD").strip()
    if head != commit:
        raise ProducerError(f"{label}: HEAD {head} != pinned {commit}")
    porcelain = _git_out(
        ["status", "--porcelain"], cwd=clone, label=f"{label}: status"
    ).strip()
    if porcelain:
        raise ProducerError(f"{label}: clone is dirty:\n{porcelain[:2000]}")
    symlinks_setting = _git_out(
        ["config", "--get", "core.symlinks"], cwd=clone, label=f"{label}: core.symlinks"
    ).strip()
    if symlinks_setting != "false":
        raise ProducerError(f"{label}: core.symlinks is {symlinks_setting!r}, not false")


def _clone_fixture(source: Path, destination: Path, *, commit: str, label: str) -> None:
    if not (source / ".git").exists():
        raise ProducerError(f"{label}: source clone missing: {source}")
    resolved = _git_out(
        ["rev-parse", "--verify", f"{commit}^{{commit}}"],
        cwd=source,
        label=f"{label}: pinned commit present in source",
    ).strip()
    if resolved != commit:
        raise ProducerError(f"{label}: source resolves {resolved}, expected {commit}")
    destination.parent.mkdir(parents=True, exist_ok=True)
    _run(
        [
            "git",
            "-c",
            "core.symlinks=false",
            "-c",
            "pack.threads=1",
            "clone",
            "--no-local",
            "--no-checkout",
            "--template=",
            str(source),
            str(destination),
        ],
        cwd=destination.parent,
        env=_git_env(),
        label=f"{label}: clone",
    )
    _run(
        ["git", "config", "core.symlinks", "false"],
        cwd=destination,
        env=_git_env(),
        label=f"{label}: persist core.symlinks",
    )
    _run(
        ["git", "config", "core.logAllRefUpdates", "false"],
        cwd=destination,
        env=_git_env(),
        label=f"{label}: disable reflogs",
    )
    _run(
        ["git", "config", "gc.auto", "0"],
        cwd=destination,
        env=_git_env(),
        label=f"{label}: disable auto-gc",
    )
    _run(
        ["git", "checkout", "--detach", commit],
        cwd=destination,
        env=_git_env(),
        label=f"{label}: detached checkout",
    )
    _run(
        ["git", "remote", "remove", "origin"],
        cwd=destination,
        env=_git_env(),
        label=f"{label}: drop provisioning-host remote",
    )
    # Guarantee a loose ref so .git/refs/heads survives the empty-directory-
    # dropping archive round-trip (repository discovery requires refs/).
    _run(
        ["git", "update-ref", "refs/heads/pinned", commit],
        cwd=destination,
        env=_git_env(),
        label=f"{label}: loose pinned ref",
    )
    # The clone's pack bytes are NOT deterministic: for a local --no-local
    # clone the pack is produced by the SOURCE-side upload-pack/pack-objects,
    # and git's local transport scrubs the client's `-c pack.threads=1` before
    # spawning it, so large repositories get multi-threaded (scheduling-
    # dependent) delta search.  Repack in the DESTINATION — where `-c` config
    # genuinely applies — with a single thread and -F (--no-reuse-object), so
    # the output pack is a pure function of the reachable object set, never of
    # the source repository's pack structure or thread scheduling.
    _run(
        [
            "git",
            "-c",
            "pack.threads=1",
            "-c",
            "repack.writeBitmaps=false",
            # git >= 2.41 writes pack-*.rev by default; pin it off so the
            # tree's file census does not depend on the host git version.
            "-c",
            "pack.writeReverseIndex=false",
            "repack",
            "-a",
            "-d",
            "-F",
            # -n: skip update-server-info — .git/info/refs and
            # .git/objects/info/packs are dumb-HTTP serving files that would
            # widen the measured census for no consumer.
            "-n",
        ],
        cwd=destination,
        env=_git_env(),
        label=f"{label}: deterministic repack",
    )
    # Verify BEFORE the determinism normalization: `git status` refresh-WRITES
    # per-file stat data (nsec timestamps, inodes) back into .git/index, so any
    # git interrogation after the deterministic index rebuild would immediately
    # de-determinize the tree.  The same checks re-run on the EXTRACTED copy in
    # _self_verify — which is exactly the state a runner stages.
    _verify_clone(destination, commit=commit, label=label)
    # Determinism normalization: reflogs embed wall-clock timestamps and the
    # checkout-written index embeds per-file stat data (inode/mtime/device).
    # Drop the logs and rebuild the index from HEAD with zeroed stat info so
    # two builds of the same pinned sources are byte-identical.  On the runner
    # the tree is staged read-only, so git never repopulates either.
    logs = destination / ".git" / "logs"
    if logs.exists():
        shutil.rmtree(logs)
    index = destination / ".git" / "index"
    if index.exists():
        index.unlink()
    _run(
        ["git", "read-tree", "HEAD"],
        cwd=destination,
        env=_git_env(),
        label=f"{label}: deterministic index",
    )


def _write_deterministic_tar_with_directories(
    root: Path, entries: list, archive: Path, *, epoch: int
) -> None:
    """Deterministic tar that preserves EMPTY directories.

    The shared ``_write_deterministic_tar`` derives directories from file
    parents only, which silently drops empty directories.  Git repositories
    need them: an UNinitialized submodule is a gitlink entry whose worktree
    presence is exactly an empty directory — drop it and ``git status`` on the
    extracted clone reports the submodule deleted (caught by self-verify on
    sentry-python's ``checkouts/data-schemas``).  This writer walks the real
    tree for the directory set instead; file members and stamping are
    byte-compatible with the shared writer.  Local to this producer so the
    dependency-bundle archives' committed bytes stay untouched.
    """
    directories: set[str] = set()
    for current, dirnames, _filenames in os.walk(root):
        for name in dirnames:
            directories.add(
                (Path(current) / name).relative_to(root).as_posix()
            )
    def _stamp(info: tarfile.TarInfo, mode: int) -> tarfile.TarInfo:
        info.mtime = epoch
        info.mode = mode
        info.uid = info.gid = 0
        info.uname = info.gname = ""
        info.pax_headers = {}
        return info

    with archive.open("wb") as raw:
        with tarfile.open(fileobj=raw, mode="w", format=tarfile.GNU_FORMAT) as bundle:
            for name in sorted(directories):
                info = tarfile.TarInfo(name)
                info.type = tarfile.DIRTYPE
                bundle.addfile(_stamp(info, 0o755))
            for entry in entries:
                info = tarfile.TarInfo(entry.path)
                info.type = tarfile.REGTYPE
                info.size = entry.size
                mode = 0o755 if entry.mode == "0755" else 0o644
                with (root / entry.path).open("rb") as handle:
                    bundle.addfile(_stamp(info, mode), handle)


def _reject_symlinks(root: Path, *, label: str) -> None:
    for path in root.rglob("*"):
        mode = path.lstat().st_mode
        if stat.S_ISLNK(mode):
            raise ProducerError(
                f"{label}: symlink survived core.symlinks=false: "
                f"{path.relative_to(root).as_posix()}"
            )


def _identity_from_entries(entries: list[odb.TreeEntry]) -> tuple[str, int, int]:
    tree_sha256 = odb.compute_tree_sha256(entries)
    return tree_sha256, len(entries), sum(entry.size for entry in entries)


def _self_verify(
    archive: Path,
    *,
    fixtures: list[dict[str, object]],
    expected_tree_sha256: str,
    expected_count: int,
    expected_size: int,
) -> None:
    """Prove the runner-side extraction reproduces identity AND gate checks."""
    with tempfile.TemporaryDirectory(prefix="mg-fixture-bundle-verify-") as scratch:
        # `.resolve()` is load-bearing: the identity walker opens the root
        # component-by-component with O_NOFOLLOW, and macOS tempfile returns
        # /var/folders/... where /var is a symlink (same trap the dependency
        # bundle producer hit on its first real run).
        extracted = Path(scratch).resolve() / "tree"
        extracted.mkdir()
        with tarfile.open(archive, mode="r:") as bundle:
            bundle.extractall(path=extracted, filter="tar")
        identity = odb.compute_tree_identity(extracted)
        measured = (
            identity.tree_sha256,
            identity.tree_file_count,
            identity.tree_size,
        )
        expected = (expected_tree_sha256, expected_count, expected_size)
        if measured != expected:
            raise ProducerError(
                "self-verification failed: extracted tree identity "
                f"{measured} != produced identity {expected}"
            )
        for row in fixtures:
            relative = str(row["relative_path"])
            commit = str(row["commit"])
            _verify_clone(
                extracted / relative,
                commit=commit,
                label=f"self-verify {row.get('label', relative)}",
            )


def build_fixture_bundle(
    *,
    source_root: Path,
    manifest_path: Path,
    out: Path,
    epoch: int,
) -> dict[str, object]:
    fixtures = _load_fixture_manifest(manifest_path)
    if out.exists() and any(out.iterdir()):
        raise ProducerError(f"output directory {out} is not empty")
    tree = out / "tree"
    tree.mkdir(parents=True, exist_ok=True)
    for row in fixtures:
        relative = str(row["relative_path"])
        commit = str(row["commit"])
        label = str(row.get("label", relative))
        _clone_fixture(
            source_root / relative, tree / relative, commit=commit, label=label
        )
    _reject_symlinks(tree, label="fixture tree")
    entries = _tree_entries(tree)
    archive = out / "bundle.tar"
    _write_deterministic_tar_with_directories(tree, entries, archive, epoch=epoch)
    tree_sha256, tree_file_count, tree_size = _identity_from_entries(entries)
    archive_sha256, archive_size = _sha256_file(archive)
    _self_verify(
        archive,
        fixtures=fixtures,
        expected_tree_sha256=tree_sha256,
        expected_count=tree_file_count,
        expected_size=tree_size,
    )
    identity = odb.BundleIdentity(
        name=BUNDLE_NAME,
        archive_sha256=archive_sha256,
        archive_size=archive_size,
        tree_sha256=tree_sha256,
        tree_file_count=tree_file_count,
        tree_size=tree_size,
    )
    summary = {
        "record": "PHASE3_FIXTURE_REPOSITORIES_BUNDLE",
        "schema_version": 1,
        "identity": identity.as_dict(),
        "source_date_epoch": epoch,
        "fixture_manifest_sha256": _sha256_file(manifest_path)[0],
        "fixtures": [
            {
                "label": str(row.get("label", row["relative_path"])),
                "relative_path": str(row["relative_path"]),
                "commit": str(row["commit"]),
            }
            for row in fixtures
        ],
    }
    identity_path = out / "fixture-repositories.identity.json"
    identity_path.write_bytes(odb.canonical_json_bytes(summary))
    return summary


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--checkout", type=Path, required=True)
    parser.add_argument("--source-root", type=Path, default=None)
    parser.add_argument("--manifest", type=Path, default=None)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--source-date-epoch", type=int, default=None)
    parser.add_argument("--summary-json", type=Path, default=None)
    args = parser.parse_args(argv)

    checkout = args.checkout.resolve()
    source_root = (args.source_root or checkout / "repos_with_active_findings").resolve()
    manifest_path = (args.manifest or checkout / "factory" / "f0-fixture-repos.json").resolve()
    epoch = args.source_date_epoch
    if epoch is None:
        raw_epoch = os.environ.get("SOURCE_DATE_EPOCH", "")
        if not raw_epoch.isdigit():
            print(
                "[fixture-bundle] --source-date-epoch (or SOURCE_DATE_EPOCH) required",
                file=sys.stderr,
            )
            return 2
        epoch = int(raw_epoch)
    if epoch <= 0:
        print("[fixture-bundle] source-date-epoch must be positive", file=sys.stderr)
        return 2

    try:
        summary = build_fixture_bundle(
            source_root=source_root,
            manifest_path=manifest_path,
            out=args.out.resolve(),
            epoch=epoch,
        )
    except (ProducerError, odb.OfflineBundleError) as exc:
        print(f"[fixture-bundle] FAILED: {exc}", file=sys.stderr)
        return 1
    if args.summary_json is not None:
        args.summary_json.write_bytes(odb.canonical_json_bytes(summary))
    print(json.dumps(summary["identity"], sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
