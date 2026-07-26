#!/usr/bin/env python3
"""Produce the offline dependency bundles the counted build consumes.

`offline_dependency_bundle.py` is a *verifier*: it validates and extracts
schema-v1 bundles that the counted build stages under
``/opt/metricguard/phase3/dependency-bundles``.  Nothing produced them, so
`phase3_candidate_build.materialize_offline_inputs()` had no reachable input
and runner-fleet Blocker-3 ("offline Go/NuGet/Maven resolution unproven")
could not be closed.  This module is that missing producer.

It runs **network-connected**, on a provisioning host -- never on a counted
runner.  For each consumer it performs the exact closure the verifier's
`_DEPENDENCY_CLOSURE_POLICIES` name, materializes the resolved tree, writes a
deterministic tar plus its canonical manifest, and then re-reads its own output
through the real verifier.  A bundle this tool emits but cannot verify is a
hard failure, not a warning: the producer never certifies itself.

Determinism is a build-reproducibility requirement, so every archive is written
with sorted member order, `SOURCE_DATE_EPOCH` mtimes, uid/gid 0, cleared
uname/gname, and modes normalized to the only two values the verifier accepts.

Usage (all four consumers, into a staging root):

    python scripts/factory/build_offline_dependency_bundle.py \
        --checkout . --out ~/phase3-dependency-bundles --consumer all

Matrix mode (the full RC bundle set — 6 targets / 4 RIDs per
``artifact_input_lock.TARGET_IDENTITIES``): the NuGet closure is the only
RID-dependent consumer (``dotnet-locked-restore-self-contained-rid``), so the
matrix is 3 shared bundles + 4 per-RID NuGet bundles, each in its own out dir
(``<out>/<bundle name>/``), with per-RID manifest names
(``csharp-nuget-feed-<rid>``) sharing the one ``csharp-nuget-feed`` consumer:

    python scripts/factory/build_offline_dependency_bundle.py \
        --checkout . --out ~/phase3-dependency-bundles --matrix \
        --dotnet ~/.dotnet-phase3/dotnet

The emitted summary carries ``matrix.target_dependency_locks`` — the exact
per-target ``dependency_locks`` name lists the ``ARTIFACT_INPUT_LOCK`` freeze
binds.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path, PurePosixPath

try:
    # Prefer the package path so the process holds exactly ONE verifier module
    # object.  A second, flat copy would give `OfflineBundleError` two distinct
    # identities (a caller's `except scripts.factory...OfflineBundleError` would
    # not catch ours), and putting `scripts/factory/` on `sys.path[0]` shadows
    # the sibling `release`/`equivalence`/`rulepack` packages for the whole
    # interpreter.
    from scripts.factory import offline_dependency_bundle as odb
except ImportError:  # direct script execution outside the repo package context
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import offline_dependency_bundle as odb  # type: ignore[no-redef]  # noqa: E402

# Mirrors phase3_candidate_build._DEPENDENCY_SOURCE_BINDINGS /
# _DEPENDENCY_CLOSURE_POLICIES / _CONSUMER_OUTPUT_DIRECTORIES.  Kept as one
# table here so a drift between producer and consumer is a visible diff rather
# than a silent bundle the runner rejects after the fleet is already running.
CONSUMERS: dict[str, dict[str, object]] = {
    "go-modcache": {
        "closure_policy": "go-mod-download-all-locked-sums",
        "output_directory": "go-modcache",
        "source": {
            "source_go_mod": "metricguard/scanners/deep_scan/go/analyzer/go.mod",
            "source_go_sum": "metricguard/scanners/deep_scan/go/analyzer/go.sum",
        },
        "lock_field": "source_go_sum",
    },
    "csharp-nuget-feed": {
        "closure_policy": "dotnet-locked-restore-self-contained-rid",
        "output_directory": "nuget-feed",
        "source": {"source_project": "metricguard/scanners/deep_scan/csharp/MgCsSsa.csproj"},
        "lock_field": "source_project",
    },
    "java-maven-repository": {
        "closure_policy": "maven-empty-repository-offline-package",
        "output_directory": "maven-repository",
        "source": {"source_project": "metricguard/scanners/deep_scan/java/pom.xml"},
        "lock_field": "source_project",
    },
    "typescript-node-modules": {
        "closure_policy": "npm-ci-ignore-scripts-lockfile-complete",
        "output_directory": "typescript-node-modules",
        "source": {
            "source_package": "metricguard/scanners/deep_scan/typescript/package.json",
            "source_lock": "metricguard/scanners/deep_scan/typescript/package-lock.json",
        },
        "lock_field": "source_lock",
    },
}

# The verifier accepts exactly these two modes (`_canonical_mode`), so the
# producer must normalize rather than preserve source permissions.
MODE_EXEC = "0755"
MODE_FILE = "0644"

# Only the self-contained dotnet restore resolves a RID-specific closure; the
# Go/Maven/npm closures are source-level and platform-independent.
RID_DEPENDENT_CONSUMERS = frozenset({"csharp-nuget-feed"})

# artifact_input_lock.TARGET_IDENTITIES vocabulary -> odb platform tokens.
_OS_TOKENS = {"linux": "linux", "macos": "darwin"}
_ARCH_TOKENS = {"x86_64": "amd64", "arm64": "arm64"}


@dataclass(frozen=True)
class PlannedBundle:
    """One bundle of the RC matrix: a named variant of a consumer closure."""

    name: str
    consumer: str
    platforms: tuple[str, ...]
    # RID the NuGet closure resolves; None for RID-independent consumers.
    rid: str | None


def matrix_plan() -> tuple[tuple[PlannedBundle, ...], dict[str, list[str]]]:
    """The RC bundle set + per-target ``dependency_locks`` name bindings.

    Derived from ``artifact_input_lock.TARGET_IDENTITIES`` at call time so a
    target-matrix change is picked up (and cross-pinned by the regression
    tests) rather than silently diverging in a second copy of the table.
    """
    try:
        from scripts.factory.artifact_input_lock import TARGET_IDENTITIES
    except ImportError:  # direct script execution outside the package context
        from artifact_input_lock import (  # type: ignore[no-redef]
            TARGET_IDENTITIES,
        )

    rid_tokens: dict[str, str] = {}
    for target_name, identity in TARGET_IDENTITIES.items():
        token = (
            f"{_OS_TOKENS[identity['os']]}/{_ARCH_TOKENS[identity['architecture']]}"
        )
        if token not in odb.SUPPORTED_PLATFORM_TOKENS:
            raise ProducerError(
                f"target {target_name!r} maps to unsupported platform token {token!r}"
            )
        rid = identity["rid"]
        if rid_tokens.setdefault(rid, token) != token:
            raise ProducerError(
                f"RID {rid!r} maps to conflicting platform tokens "
                f"{rid_tokens[rid]!r} and {token!r}"
            )
    all_tokens = tuple(sorted(set(rid_tokens.values())))

    bundles: list[PlannedBundle] = []
    for consumer in CONSUMERS:
        if consumer in RID_DEPENDENT_CONSUMERS:
            for rid in sorted(rid_tokens):
                bundles.append(
                    PlannedBundle(
                        name=f"{consumer}-{rid}",
                        consumer=consumer,
                        platforms=(rid_tokens[rid],),
                        rid=rid,
                    )
                )
        else:
            bundles.append(
                PlannedBundle(
                    name=consumer,
                    consumer=consumer,
                    platforms=all_tokens,
                    rid=None,
                )
            )

    bindings = {
        target_name: sorted(
            planned.name
            for planned in bundles
            if planned.rid is None or planned.rid == identity["rid"]
        )
        for target_name, identity in sorted(TARGET_IDENTITIES.items())
    }
    return tuple(bundles), bindings


class ProducerError(RuntimeError):
    """A bundle could not be produced or failed its own verification."""


@dataclass(frozen=True)
class BuiltBundle:
    name: str
    manifest_path: Path
    archive_path: Path
    file_count: int
    tree_size: int
    archive_sha256: str


def _run(
    argv: list[str], *, cwd: Path, env: dict[str, str] | None = None, label: str
) -> None:
    merged = {**os.environ, **(env or {})}
    print(f"[bundle] {label}: {' '.join(argv)}", flush=True)
    completed = subprocess.run(
        argv, cwd=str(cwd), env=merged, capture_output=True, text=True, check=False
    )
    if completed.returncode != 0:
        tail = (completed.stderr or completed.stdout or "").strip()[-3000:]
        raise ProducerError(f"{label} failed (exit {completed.returncode}):\n{tail}")


def _sha256_file(path: Path) -> tuple[str, int]:
    digest = hashlib.sha256()
    size = 0
    with path.open("rb") as stream:
        while chunk := stream.read(1024 * 1024):
            digest.update(chunk)
            size += len(chunk)
    return digest.hexdigest(), size


def _tree_entries(root: Path) -> list[odb.TreeEntry]:
    """Walk the resolved tree into canonical, sorted schema-v1 entries.

    Symlinks are rejected rather than followed: the verifier refuses symlink
    tar members, so a bundle containing one could never be staged, and silently
    dereferencing would change what the runner actually resolves against.
    """
    entries: list[odb.TreeEntry] = []
    for path in sorted(root.rglob("*"), key=lambda p: p.relative_to(root).as_posix()):
        info = path.lstat()
        if stat.S_ISDIR(info.st_mode):
            continue
        if stat.S_ISLNK(info.st_mode):
            raise ProducerError(
                f"resolved tree contains a symlink the verifier would reject: "
                f"{path.relative_to(root).as_posix()}"
            )
        if not stat.S_ISREG(info.st_mode):
            raise ProducerError(
                f"resolved tree contains a non-regular file: "
                f"{path.relative_to(root).as_posix()}"
            )
        relative = path.relative_to(root).as_posix()
        if len(relative.encode()) > odb.DEFAULT_LIMITS.max_path_bytes:
            raise ProducerError(f"path exceeds the manifest path limit: {relative}")
        digest, size = _sha256_file(path)
        entries.append(
            odb.TreeEntry(
                path=relative,
                mode=MODE_EXEC if info.st_mode & 0o111 else MODE_FILE,
                size=size,
                sha256=digest,
            )
        )
    if not entries:
        raise ProducerError(f"resolved tree {root} is empty")
    return entries


def _write_deterministic_tar(
    root: Path, entries: list[odb.TreeEntry], archive: Path, *, epoch: int
) -> None:
    """Write a tar whose bytes depend only on the tree content, not the host."""
    directories: set[str] = set()
    for entry in entries:
        parts = PurePosixPath(entry.path).parts
        for index in range(1, len(parts)):
            directories.add(PurePosixPath(*parts[:index]).as_posix())

    def _stamp(info: tarfile.TarInfo, mode: int) -> tarfile.TarInfo:
        info.mtime = epoch
        info.mode = mode
        info.uid = info.gid = 0
        info.uname = info.gname = ""
        info.pax_headers = {}
        return info

    with archive.open("wb") as raw:
        # format=GNU_FORMAT keeps long paths representable without pax headers,
        # which would otherwise embed non-deterministic ordering metadata.
        with tarfile.open(
            fileobj=raw, mode="w", format=tarfile.GNU_FORMAT
        ) as bundle:
            for name in sorted(directories):
                info = tarfile.TarInfo(name)
                info.type = tarfile.DIRTYPE
                bundle.addfile(_stamp(info, 0o755))
            for entry in entries:
                info = tarfile.TarInfo(entry.path)
                info.type = tarfile.REGTYPE
                info.size = entry.size
                mode = 0o755 if entry.mode == MODE_EXEC else 0o644
                with (root / entry.path).open("rb") as handle:
                    bundle.addfile(_stamp(info, mode), handle)


# --------------------------------------------------------------------- closures

# Sums the closure needed but the checkout's go.sum did not carry.  Recorded so
# the caller can surface them; see _report_go_sum_drift.
GO_SUM_DRIFT: list[str] = []


def _report_go_sum_drift(locked: Path, resolved: Path) -> None:
    """Surface sums the closure needed that the committed go.sum did not carry.

    The closure policy is named ``go-mod-download-all-locked-sums``, so any
    module Go had to add a sum for is content entering the offline bundle that
    the repository's locked go.sum does not cover.  That is a supply-chain
    question, not a build detail, and it must never pass silently -- but it is
    also not the producer's call to edit a locked file, so this reports rather
    than mutates.
    """
    GO_SUM_DRIFT.clear()
    if not locked.is_file() or not resolved.is_file():
        return
    before = set(locked.read_text().splitlines())
    added = sorted(line for line in resolved.read_text().splitlines() if line and line not in before)
    if not added:
        print("[bundle] go.sum drift: none — the closure is fully locked-sums", flush=True)
        return
    GO_SUM_DRIFT.extend(added)
    modules = sorted({line.split()[0] for line in added if line.split()})
    print(
        f"[bundle] WARNING go.sum drift: `go mod download all` needed "
        f"{len(added)} sum line(s) across {len(modules)} module(s) that the "
        f"committed go.sum does not carry. The bundle therefore contains "
        f"content outside the repository's locked sums:",
        flush=True,
    )
    for module in modules:
        print(f"[bundle]   + {module}", flush=True)
    print(
        "[bundle] The checkout was NOT modified. Resolve deliberately before the "
        "freeze: either commit these sums or narrow the closure policy.",
        flush=True,
    )


def _fixture_scan_go_modules(
    checkout: Path, fixture_scan_closure_root: Path | None
) -> list[tuple[str, str, Path]]:
    """(label, commit, module_root) for every Go fixture in the F0 manifest.

    The counted build wires the fixture scan's GOMODCACHE to the SAME
    ``go-modcache`` bundle the helper build consumes
    (``inspect_lock``'s ``target_f0_runtime_inputs`` binds
    ``go_mod_cache_tree_sha256`` to this bundle's tree hash), so the bundle
    must be the UNION of the analyzer BUILD closure and the fixture SCAN
    closure.  Staging only the build closure starves the Go fixture scans
    (node_exporter collapsed to 144/417 rows — diagnosed 2026-07-23).
    Fixture identity comes from ``factory/f0-fixture-repos.json`` — never a
    hardcoded repo list.
    """
    if fixture_scan_closure_root is None:
        return []
    manifest_path = checkout / "factory" / "f0-fixture-repos.json"
    try:
        document = json.loads(manifest_path.read_bytes())
    except (OSError, ValueError) as exc:
        raise ProducerError(f"cannot read fixture manifest {manifest_path}: {exc}") from exc
    rows = document.get("repositories")
    if not isinstance(rows, list) or not rows:
        raise ProducerError(f"fixture manifest {manifest_path} has no repositories")
    modules: list[tuple[str, str, Path]] = []
    for row in rows:
        if not isinstance(row, dict) or row.get("language") != "go":
            continue
        label = str(row.get("label", ""))
        commit = str(row.get("commit", ""))
        relative = str(row.get("relative_path", ""))
        module_root = fixture_scan_closure_root / relative
        if not (module_root / "go.mod").is_file():
            raise ProducerError(
                f"fixture scan closure: {label} has no go.mod at {module_root}"
            )
        modules.append((label, commit, module_root))
    if not modules:
        raise ProducerError("fixture manifest names no Go fixtures")
    return modules


def _resolve_go(
    checkout: Path,
    destination: Path,
    *,
    fixture_scan_modules: list[tuple[str, str, Path]] | None = None,
) -> None:
    """go-mod-download-all-locked-sums: populate GOMODCACHE from the locked sums."""
    analyzer = checkout / "metricguard/scanners/deep_scan/go/analyzer"
    destination.mkdir(parents=True, exist_ok=True)
    # Resolve from a scratch COPY of the module, never the checkout itself.
    # `go mod download all` walks the full module graph (including the tests of
    # dependencies), and under `-mod=mod` Go writes any sum it did not already
    # find straight back into go.sum.  Run in place, that mutates the pinned
    # source tree: it added 8 lines to the analyzer's go.sum and left the F0
    # worktree dirty, which the fixture gate correctly refuses ("worktree dirty
    # at gate time").  A producer must be read-only with respect to its input.
    # The copy carries the .go sources too, so `all` resolves exactly as it
    # would in place.
    with tempfile.TemporaryDirectory(prefix="mg-go-resolve-") as scratch:
        module = Path(scratch).resolve() / "analyzer"
        shutil.copytree(analyzer, module, symlinks=True)
        _run(
            ["go", "mod", "download", "all"],
            cwd=module,
            env={
                "GOMODCACHE": str(destination),
                "GOFLAGS": "-mod=mod",
                "GOTOOLCHAIN": "local",
                "GONOSUMDB": "",
            },
            label="go mod download all",
        )
        _report_go_sum_drift(analyzer / "go.sum", module / "go.sum")
    # Fixture SCAN closure union: resolve each Go fixture's module graph into
    # the SAME cache, from a scratch copy so the pinned clone is never mutated
    # (`go mod download all` writes missing sums back into go.sum — the exact
    # Blocker-5 mutation class).  `.git` is skipped: module resolution needs
    # go.mod/go.sum plus sources only.
    for label, _commit, module_root in fixture_scan_modules or []:
        with tempfile.TemporaryDirectory(prefix="mg-go-fixture-resolve-") as scratch:
            module = Path(scratch).resolve() / module_root.name
            shutil.copytree(
                module_root,
                module,
                symlinks=True,
                ignore=shutil.ignore_patterns(".git"),
            )
            _run(
                ["go", "mod", "download", "all"],
                cwd=module,
                env={
                    "GOMODCACHE": str(destination),
                    "GOFLAGS": "-mod=mod",
                    "GOTOOLCHAIN": "local",
                    "GONOSUMDB": "",
                },
                label=f"go mod download all (fixture {label})",
            )
    _strip_sumdb_cache(destination)
    # `go mod download` writes the cache read-only; the tree walk and tar need
    # read access only, but the later rmtree in --keep-tree=false does not.
    for path in destination.rglob("*"):
        if path.is_dir():
            path.chmod(path.stat().st_mode | 0o700)


def _strip_sumdb_cache(destination: Path) -> None:
    """Drop the sumdb transparency-log tile cache from the bundle tree.

    Which ``cache/download/sumdb/.../tile/...`` files exist depends on the
    sum.golang.org checkpoint at download time — an A/B rebuild minutes apart
    produced 19 differing tile files with ZERO module-content differences,
    breaking byte-reproducibility.  Runners never read them: sums are
    verified at download time into ``.ziphash`` files, and every offline
    consumer exports ``GOSUMDB=off`` (``f0_fixture_gate.py:1100``).
    """
    sumdb = destination / "cache" / "download" / "sumdb"
    if sumdb.exists():
        for path in sumdb.rglob("*"):
            if path.is_dir():
                path.chmod(path.stat().st_mode | 0o700)
        shutil.rmtree(sumdb)


def _crossgen2_version_in_feed(destination: Path) -> str:
    """The exact crossgen2 version the SDK resolved into the feed.

    ``dotnet restore --runtime <rid>`` pulls the crossgen2 native tool for the
    RESTORE HOST's RID (PublishReadyToRun=true). We fetch the CONSUMER host's
    crossgen2 at that identical version so the counted runner's own
    ``--locked-mode`` restore finds it (see ``_ensure_consumer_crossgen2``).
    """
    versions: set[str] = set()
    for path in destination.glob("microsoft.netcore.app.crossgen2.*/*"):
        if path.is_dir():
            versions.add(path.name)
    if len(versions) != 1:
        raise ProducerError(
            f"expected exactly one resolved crossgen2 version in the feed, found {sorted(versions)}"
        )
    return versions.pop()


def _ensure_consumer_crossgen2(destination: Path, *, rid: str, version: str, dotnet: str) -> None:
    """Add ``Microsoft.NETCore.App.Crossgen2.<rid>`` to the feed (D-37 tenth seam).

    The producer resolves on ONE host, so ``dotnet restore --runtime <rid>``
    only ever lands the RESTORE HOST's crossgen2 (e.g. ``crossgen2.osx-arm64``
    when built on the arm64 provisioning mac). But ``MgCsSsa.csproj`` sets
    ``PublishReadyToRun=true``, so on a NATIVE counted runner the C# helper's
    ``dotnet restore --locked-mode`` needs the CONSUMER host's crossgen2 = the
    target RID's crossgen2, which for a cross-built feed is absent (NU1101).
    ``PackageDownload`` fetches exactly the one native-tool package (no
    transitive graph) at the SDK-chosen version into the same global-packages
    layout, making the feed self-restorable on its own native runner. crossgen2
    is a build tool absent from ``packages.lock.json``, so the lock is
    unaffected. Ruling: Option B, Yossi 2026-07-26.
    """
    if (destination / f"microsoft.netcore.app.crossgen2.{rid}" / version).is_dir():
        return  # the restore host RID already matches the target RID
    with tempfile.TemporaryDirectory(prefix="mg-crossgen2-") as scratch:
        project = Path(scratch) / "crossgen2-download.csproj"
        project.write_text(
            "<Project Sdk=\"Microsoft.NET.Sdk\">\n"
            "  <PropertyGroup><TargetFramework>net10.0</TargetFramework></PropertyGroup>\n"
            "  <ItemGroup>\n"
            f"    <PackageDownload Include=\"Microsoft.NETCore.App.Crossgen2.{rid}\" Version=\"[{version}]\" />\n"
            "  </ItemGroup>\n"
            "</Project>\n",
            encoding="utf-8",
        )
        _run(
            [dotnet, "restore", str(project), "--verbosity", "minimal"],
            cwd=Path(scratch),
            env={
                "NUGET_PACKAGES": str(destination),
                "DOTNET_CLI_TELEMETRY_OPTOUT": "1",
                "DOTNET_NOLOGO": "1",
            },
            label=f"crossgen2 fetch ({rid} @ {version})",
        )
    if not (destination / f"microsoft.netcore.app.crossgen2.{rid}" / version).is_dir():
        raise ProducerError(f"crossgen2.{rid} {version} did not land in the feed")


def _resolve_nuget(
    checkout: Path,
    destination: Path,
    *,
    rid: str,
    dotnet: str,
    packages_lock: Path | None = None,
) -> None:
    """dotnet-locked-restore-self-contained-rid: populate a NuGet package feed."""
    project = checkout / "metricguard/scanners/deep_scan/csharp/MgCsSsa.csproj"
    destination.mkdir(parents=True, exist_ok=True)
    _run(
        [
            dotnet, "restore", str(project),
            "--runtime", rid,
            "--verbosity", "minimal",
        ],
        cwd=project.parent,
        env={
            "NUGET_PACKAGES": str(destination),
            "DOTNET_CLI_TELEMETRY_OPTOUT": "1",
            "DOTNET_NOLOGO": "1",
        },
        label=f"dotnet restore ({rid})",
    )
    # D-37 tenth seam: make the feed self-restorable on its own native runner.
    _ensure_consumer_crossgen2(
        destination, rid=rid, version=_crossgen2_version_in_feed(destination), dotnet=dotnet
    )
    # D-37 ninth seam: carry the RID-specific packages.lock.json at the feed
    # (bundle) ROOT, where BOTH contract sites look for it
    # (phase3_candidate_build.py:2529 + build_post_lock_helper.py:401). The lock
    # is a pre-generated, --locked-mode-proven producer INPUT (generated on the
    # pinned toolchain against this exact feed + RID); the producer only places
    # it. Placement precedes _tree_entries, so it enters the bundle content.
    if packages_lock is not None:
        _validate_placed_lock(packages_lock, rid=rid)
        shutil.copyfile(packages_lock, destination / "packages.lock.json")


def _validate_placed_lock(packages_lock: Path, *, rid: str) -> None:
    """Reject a lock that the consumer's strict validator would refuse.

    Uses the helper's OWN ``_valid_packages_lock_structure`` so the producer
    never emits a bundle whose root lock the counted build would reject at
    ``build_post_lock_helper._validate_packages_lock`` for the wrong RID.
    """
    try:
        from scripts.factory.build_post_lock_helper import _valid_packages_lock_structure
    except ImportError:  # direct script execution outside the package context
        from build_post_lock_helper import (  # type: ignore[no-redef]
            _valid_packages_lock_structure,
        )
    if not packages_lock.is_file():
        raise ProducerError(f"packages.lock.json input missing: {packages_lock}")
    try:
        value = json.loads(packages_lock.read_bytes())
    except (OSError, ValueError) as exc:
        raise ProducerError(f"packages.lock.json input is unreadable: {exc}") from exc
    if not _valid_packages_lock_structure(value, expected_rid=rid):
        raise ProducerError(
            f"packages.lock.json input fails the strict lock structure for RID {rid!r} "
            f"— the counted build would reject it"
        )


# Maven Resolver bookkeeping written into the local repository.  Their own
# header says "This is a Maven Resolver internal implementation file, its format
# can be changed without prior notice" -- they are resolver state, not
# dependencies, and each embeds a wall-clock timestamp comment.
_MAVEN_RESOLVER_STATE_FILES = ("_remote.repositories", "resolver-status.properties")


def _resolve_maven(checkout: Path, destination: Path) -> None:
    """maven-empty-repository-offline-package: populate a local Maven repository."""
    pom = checkout / "metricguard/scanners/deep_scan/java/pom.xml"
    destination.mkdir(parents=True, exist_ok=True)
    _run(
        [
            "mvn", "-B", "-f", str(pom),
            f"-Dmaven.repo.local={destination}",
            "de.qaware.maven:go-offline-maven-plugin:resolve-dependencies",
        ],
        cwd=pom.parent,
        label="mvn go-offline resolve-dependencies",
    )
    # Without this prune the Maven closure is NOT reproducible: two identical
    # runs resolve byte-identical jars and poms but differ in 486 of 1948 files,
    # solely because each carries a "#<wall clock>" comment line.  That alone
    # changes tree_sha256 and archive_sha256 on every run, which would make the
    # RC twice-build fail as "nondeterministic" for a reason having nothing to
    # do with the artifacts (P3-RP-005).  Dropping them is also correct for the
    # consumer: an offline build reads the artifacts, and a stale
    # `_remote.repositories` whose repository id does not match the offline
    # session is a known cause of spurious "not available in offline mode"
    # resolution failures.
    pruned = 0
    for name in _MAVEN_RESOLVER_STATE_FILES:
        for path in destination.rglob(name):
            if path.is_file() and not path.is_symlink():
                path.unlink()
                pruned += 1
    print(f"[bundle] pruned {pruned} Maven resolver state file(s)", flush=True)


def _resolve_npm(checkout: Path, destination: Path) -> None:
    """npm-ci-ignore-scripts-lockfile-complete: materialize node_modules."""
    source = checkout / "metricguard/scanners/deep_scan/typescript"
    destination.mkdir(parents=True, exist_ok=True)
    for name in ("package.json", "package-lock.json"):
        shutil.copy2(source / name, destination / name)
    # --no-bin-links is required, not cosmetic.  `npm ci` otherwise materializes
    # node_modules/.bin/{tsc,tsserver} as symlinks, and BOTH ends of this
    # contract refuse symlinks: the verifier rejects symlink tar members, and
    # the consumer re-identifies the staged tree with
    # `allow_safe_symlinks=False` (build_post_lock_helper.py:977).  Nothing
    # needs the shims -- the helper build invokes the real
    # node_modules/typescript/bin/tsc by path (build_post_lock_helper.py:981).
    # The resolved package set is unchanged, so the closure policy
    # "npm-ci-ignore-scripts-lockfile-complete" still holds.
    _run(
        ["npm", "ci", "--ignore-scripts", "--no-audit", "--no-fund", "--no-bin-links"],
        cwd=destination,
        label="npm ci --ignore-scripts --no-bin-links",
    )


# --------------------------------------------------------------------- driver

def _provenance(
    checkout: Path, name: str, *, epoch: int, extra: dict[str, str]
) -> dict[str, str]:
    spec = CONSUMERS[name]
    source: dict[str, str] = spec["source"]  # type: ignore[assignment]
    provenance: dict[str, str] = {
        "closure_policy": str(spec["closure_policy"]),
        "producer": "scripts/factory/build_offline_dependency_bundle.py",
        "source_date_epoch": str(epoch),
        **extra,
    }
    # The counted build's `_target_dependency_manifests` acceptance requires
    # the source-identity keys to be EXACTLY `{kind}_path` + `{kind}_sha256`
    # per binding kind (`_DEPENDENCY_SOURCE_BINDINGS`).  The first shipped
    # scheme emitted bare `{kind}` path keys plus a duplicated
    # `source_lock_path`/`source_lock_sha256` pair, which that exact-set check
    # rejects ("wrong source identity set") — never co-executed until the
    # freeze session wired producer output into the consumer.  odb's own
    # `source_lock_*` rule is pair-consistency-if-present, not presence.
    for field, relative in source.items():
        path = checkout / relative
        digest, _ = _sha256_file(path)
        provenance[f"{field}_path"] = relative
        provenance[f"{field}_sha256"] = digest
    return provenance


def _provenance_extra(
    name: str, *, rid: str, fixture_modules: list[tuple[str, str, Path]],
    packages_lock: Path | None = None,
) -> dict[str, str]:
    """Non-binding provenance extras (never `source_`-prefixed — the counted
    build's source-identity exact-set check owns that namespace)."""
    extra: dict[str, str] = {}
    if name == "csharp-nuget-feed":
        extra["resolved_rid"] = rid
        # D-37: the feed carries its consumer-host crossgen2 + the root lock.
        extra["consumer_crossgen2_rid"] = rid
        if packages_lock is not None:
            digest, _ = _sha256_file(packages_lock)
            extra["packages_lock_sha256"] = digest
    if name == "go-modcache" and fixture_modules:
        extra["fixture_scan_closure"] = ",".join(
            f"{label}@{commit[:12]}" for label, commit, _root in fixture_modules
        )
    return extra


def build_bundle(
    name: str,
    *,
    checkout: Path,
    out_root: Path,
    platforms: tuple[str, ...],
    epoch: int,
    rid: str,
    dotnet: str,
    keep_tree: bool,
    bundle_name: str | None = None,
    fixture_scan_closure_root: Path | None = None,
    packages_lock: Path | None = None,
) -> BuiltBundle:
    if name not in CONSUMERS:
        raise ProducerError(f"unknown consumer {name!r}")
    spec = CONSUMERS[name]
    # A named variant (e.g. the per-RID NuGet closures of matrix mode) gets its
    # own out dir and manifest name while keeping the consumer identity the
    # counted build's per-target selection dedupes on.
    bundle_name = bundle_name or name
    bundle_root = out_root / bundle_name
    bundle_root.mkdir(parents=True, exist_ok=True)
    tree = bundle_root / str(spec["output_directory"])
    if tree.exists():
        shutil.rmtree(tree)

    fixture_modules: list[tuple[str, str, Path]] = []
    if name == "go-modcache":
        fixture_modules = _fixture_scan_go_modules(checkout, fixture_scan_closure_root)
        if fixture_modules:
            _resolve_go(checkout, tree, fixture_scan_modules=fixture_modules)
        else:
            _resolve_go(checkout, tree)
    elif name == "csharp-nuget-feed":
        _resolve_nuget(checkout, tree, rid=rid, dotnet=dotnet, packages_lock=packages_lock)
    elif name == "java-maven-repository":
        _resolve_maven(checkout, tree)
    elif name == "typescript-node-modules":
        _resolve_npm(checkout, tree)

    entries = _tree_entries(tree)
    # Must match phase3_candidate_build.PROTECTED_BUNDLE_ARCHIVE_BASENAME.
    archive = bundle_root / "bundle.tar"
    _write_deterministic_tar(tree, entries, archive, epoch=epoch)
    archive_sha256, archive_size = _sha256_file(archive)

    identity = odb.TreeIdentity(
        tree_sha256=odb.compute_tree_sha256(tuple(entries)),
        tree_file_count=len(entries),
        tree_size=sum(entry.size for entry in entries),
        entries=tuple(entries),
    )
    manifest = {
        "schema_version": odb.SCHEMA_VERSION,
        "name": bundle_name,
        "consumer": name,
        "platforms": list(platforms),
        "archive_relpath": archive.name,
        "archive_sha256": archive_sha256,
        "archive_size": archive_size,
        "tree_sha256": identity.tree_sha256,
        "tree_file_count": identity.tree_file_count,
        "tree_size": identity.tree_size,
        "entries": [entry.as_dict() for entry in entries],
        "provenance": _provenance(
            checkout, name, epoch=epoch, extra=_provenance_extra(
                name, rid=rid, fixture_modules=fixture_modules, packages_lock=packages_lock
            )
        ),
    }

    # Round-trip through the REAL verifier before writing anything final.  A
    # producer that certifies its own output proves nothing.
    validated = odb.validate_bundle_manifest(manifest)
    manifest_path = bundle_root / "bundle-manifest.json"
    # canonical_json_bytes already terminates with exactly one newline; adding a
    # second made every emitted manifest non-canonical, so the verifier's own
    # loader rejected it ("bytes are not canonical sorted, indented JSON with
    # one final newline") and no bundle this producer wrote could ever be
    # staged.  Validating the in-memory dict above did not catch it -- only
    # re-reading the FILE does.
    manifest_path.write_bytes(odb.canonical_json_bytes(manifest))

    with tempfile.TemporaryDirectory(prefix="mg-bundle-verify-") as scratch:
        # `.resolve()` is load-bearing, not cosmetic.  The verifier opens the
        # destination one component at a time with O_NOFOLLOW and rejects any
        # symlinked component -- deliberate path-custody hardening.  On macOS
        # `tempfile` hands back `/var/folders/...` and `/var` is a symlink to
        # `private/var`, so an unresolved temp path fails the verifier's own
        # custody check ("directory path contains a link or non-directory") and
        # NO bundle could ever self-verify on this platform.
        odb.verify_and_extract_bundle(
            validated,
            archive_root=bundle_root,
            destination_parent=Path(scratch).resolve(),
            require_nonwritable=False,
        )
    print(
        f"[bundle] {bundle_name}: VERIFIED {identity.tree_file_count} files, "
        f"{identity.tree_size} bytes, archive {archive_sha256[:16]}…",
        flush=True,
    )

    if not keep_tree:
        shutil.rmtree(tree, ignore_errors=True)
    return BuiltBundle(
        name=bundle_name,
        manifest_path=manifest_path,
        archive_path=archive,
        file_count=identity.tree_file_count,
        tree_size=identity.tree_size,
        archive_sha256=archive_sha256,
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Produce and self-verify offline dependency bundles."
    )
    parser.add_argument("--checkout", type=Path, required=True,
                        help="source checkout the closures resolve from")
    parser.add_argument("--out", type=Path, required=True,
                        help="staging root; stage under the runner's "
                             "/opt/metricguard/phase3/dependency-bundles")
    parser.add_argument("--consumer", default="all",
                        choices=[*CONSUMERS, "all"])
    parser.add_argument("--matrix", action="store_true",
                        help="produce the full RC bundle set (3 shared + one "
                             "NuGet closure per RID of the 6-target matrix), "
                             "each bundle in its own out dir")
    parser.add_argument("--platform", action="append", dest="platforms",
                        choices=sorted(odb.SUPPORTED_PLATFORM_TOKENS),
                        help="target platform token (repeatable); "
                             "GOOS/GOARCH form, e.g. linux/amd64")
    parser.add_argument("--source-date-epoch", type=int,
                        default=int(os.environ.get("SOURCE_DATE_EPOCH", "0")) or None,
                        help="required deterministic tar timestamp (P3-RP-005)")
    parser.add_argument("--rid", default=None,
                        help="dotnet RuntimeIdentifier for the NuGet closure "
                             "(default linux-x64; not valid with --matrix)")
    parser.add_argument("--csharp-packages-lock", action="append", default=[],
                        dest="csharp_packages_locks", metavar="RID=PATH",
                        help="pre-generated, --locked-mode-proven packages.lock.json "
                             "to carry at the csharp-nuget-feed root, per RID "
                             "(repeatable, e.g. linux-x64=/path/lock.json). D-37: "
                             "matrix mode requires one per RID; single mode uses the "
                             "one matching --rid")
    parser.add_argument("--dotnet", default="dotnet",
                        help="dotnet executable (pin SDK 10.0.302)")
    parser.add_argument("--keep-tree", action="store_true",
                        help="retain the resolved tree next to the archive")
    parser.add_argument("--fixture-scan-closure-root", type=Path, default=None,
                        help="root holding the six pinned fixture checkouts "
                             "(e.g. repos_with_active_findings). When given, "
                             "the go-modcache bundle becomes the UNION of the "
                             "analyzer build closure and every Go fixture's "
                             "scan closure - required for the counted fleet, "
                             "whose F0 gate consumes the SAME bundle")
    parser.add_argument("--summary-json", type=Path)
    args = parser.parse_args(argv)

    if args.source_date_epoch is None:
        parser.error(
            "--source-date-epoch (or SOURCE_DATE_EPOCH) is required: an "
            "unpinned build clock makes the twice-build INVALID, not flaky "
            "(P3-RP-005)"
        )
    if args.matrix and (
        args.consumer != "all" or args.platforms or args.rid is not None
    ):
        parser.error(
            "--matrix derives consumers, platforms and RIDs from the RC "
            "target matrix; it cannot be combined with --consumer, "
            "--platform or --rid"
        )
    checkout = args.checkout.resolve()
    out_root = args.out.resolve()
    out_root.mkdir(parents=True, exist_ok=True)

    # D-37: per-RID packages.lock.json inputs (RID=PATH), for the csharp feed.
    packages_locks: dict[str, Path] = {}
    for spec in args.csharp_packages_locks:
        if "=" not in spec:
            parser.error(f"--csharp-packages-lock must be RID=PATH, got {spec!r}")
        rid_key, _, lock_path = spec.partition("=")
        rid_key = rid_key.strip()
        resolved = Path(lock_path.strip()).resolve()
        if not resolved.is_file():
            parser.error(f"--csharp-packages-lock path does not exist: {resolved}")
        if rid_key in packages_locks:
            parser.error(f"--csharp-packages-lock repeated for RID {rid_key!r}")
        packages_locks[rid_key] = resolved

    built: list[BuiltBundle] = []
    started = time.time()
    bindings: dict[str, list[str]] | None = None
    if args.matrix:
        planned, bindings = matrix_plan()
        platforms = tuple(
            sorted({token for item in planned for token in item.platforms})
        )
        # In matrix mode every csharp RID must have its own lock, or none may
        # (the lock-generation pass that precedes placement runs without locks).
        rids_needed = {item.rid for item in planned if item.consumer == "csharp-nuget-feed"}
        if packages_locks and set(packages_locks) != rids_needed:
            parser.error(
                f"--csharp-packages-lock must cover exactly the matrix RIDs "
                f"{sorted(rids_needed)}; got {sorted(packages_locks)}"
            )
        for item in planned:
            built.append(
                build_bundle(
                    item.consumer,
                    checkout=checkout,
                    out_root=out_root,
                    platforms=item.platforms,
                    epoch=args.source_date_epoch,
                    rid=item.rid or "linux-x64",
                    dotnet=args.dotnet,
                    keep_tree=args.keep_tree,
                    bundle_name=item.name,
                    fixture_scan_closure_root=args.fixture_scan_closure_root,
                    packages_lock=packages_locks.get(item.rid) if item.consumer == "csharp-nuget-feed" else None,
                )
            )
    else:
        platforms = tuple(args.platforms or ("linux/amd64",))
        names = list(CONSUMERS) if args.consumer == "all" else [args.consumer]
        single_rid = args.rid or "linux-x64"
        for name in names:
            built.append(
                build_bundle(
                    name,
                    checkout=checkout,
                    out_root=out_root,
                    platforms=platforms,
                    epoch=args.source_date_epoch,
                    rid=single_rid,
                    dotnet=args.dotnet,
                    keep_tree=args.keep_tree,
                    fixture_scan_closure_root=args.fixture_scan_closure_root,
                    packages_lock=packages_locks.get(single_rid) if name == "csharp-nuget-feed" else None,
                )
            )

    summary = {
        "source_date_epoch": args.source_date_epoch,
        "platforms": list(platforms),
        "checkout": str(checkout),
        "go_sum_drift": list(GO_SUM_DRIFT),
        "elapsed_seconds": round(time.time() - started, 2),
        "bundles": [
            {
                "name": item.name,
                "archive_sha256": item.archive_sha256,
                "tree_file_count": item.file_count,
                "tree_size": item.tree_size,
            }
            for item in built
        ],
    }
    if bindings is not None:
        summary["matrix"] = {"target_dependency_locks": bindings}
    print(json.dumps(summary, indent=2))
    if args.summary_json:
        args.summary_json.write_text(json.dumps(summary, indent=2) + "\n")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ProducerError, odb.OfflineBundleError) as error:
        # A verifier rejection is a bundle failure like any other: report it as
        # one rather than letting it escape as an unhandled traceback.
        print(f"[bundle] FAILED: {error}", file=sys.stderr)
        sys.exit(1)
