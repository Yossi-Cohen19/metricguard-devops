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


def _resolve_go(checkout: Path, destination: Path) -> None:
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
    # `go mod download` writes the cache read-only; the tree walk and tar need
    # read access only, but the later rmtree in --keep-tree=false does not.
    for path in destination.rglob("*"):
        if path.is_dir():
            path.chmod(path.stat().st_mode | 0o700)


def _resolve_nuget(checkout: Path, destination: Path, *, rid: str, dotnet: str) -> None:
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
    for field, relative in source.items():
        path = checkout / relative
        digest, _ = _sha256_file(path)
        provenance[field] = relative
        provenance[f"{field}_sha256"] = digest
    # The verifier requires source_lock_path and source_lock_sha256 as a pair.
    lock_relative = source[str(spec["lock_field"])]
    provenance["source_lock_path"] = lock_relative
    provenance["source_lock_sha256"] = provenance[f"{spec['lock_field']}_sha256"]
    return provenance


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
) -> BuiltBundle:
    if name not in CONSUMERS:
        raise ProducerError(f"unknown consumer {name!r}")
    spec = CONSUMERS[name]
    bundle_root = out_root / name
    bundle_root.mkdir(parents=True, exist_ok=True)
    tree = bundle_root / str(spec["output_directory"])
    if tree.exists():
        shutil.rmtree(tree)

    if name == "go-modcache":
        _resolve_go(checkout, tree)
    elif name == "csharp-nuget-feed":
        _resolve_nuget(checkout, tree, rid=rid, dotnet=dotnet)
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
        "name": name,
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
            checkout, name, epoch=epoch, extra={"resolved_rid": rid}
            if name == "csharp-nuget-feed" else {}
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
        f"[bundle] {name}: VERIFIED {identity.tree_file_count} files, "
        f"{identity.tree_size} bytes, archive {archive_sha256[:16]}…",
        flush=True,
    )

    if not keep_tree:
        shutil.rmtree(tree, ignore_errors=True)
    return BuiltBundle(
        name=name,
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
    parser.add_argument("--platform", action="append", dest="platforms",
                        choices=sorted(odb.SUPPORTED_PLATFORM_TOKENS),
                        help="target platform token (repeatable); "
                             "GOOS/GOARCH form, e.g. linux/amd64")
    parser.add_argument("--source-date-epoch", type=int,
                        default=int(os.environ.get("SOURCE_DATE_EPOCH", "0")) or None,
                        help="required deterministic tar timestamp (P3-RP-005)")
    parser.add_argument("--rid", default="linux-x64",
                        help="dotnet RuntimeIdentifier for the NuGet closure")
    parser.add_argument("--dotnet", default="dotnet",
                        help="dotnet executable (pin SDK 10.0.302)")
    parser.add_argument("--keep-tree", action="store_true",
                        help="retain the resolved tree next to the archive")
    parser.add_argument("--summary-json", type=Path)
    args = parser.parse_args(argv)

    if args.source_date_epoch is None:
        parser.error(
            "--source-date-epoch (or SOURCE_DATE_EPOCH) is required: an "
            "unpinned build clock makes the twice-build INVALID, not flaky "
            "(P3-RP-005)"
        )
    platforms = tuple(args.platforms or ("linux/amd64",))
    checkout = args.checkout.resolve()
    out_root = args.out.resolve()
    out_root.mkdir(parents=True, exist_ok=True)

    names = list(CONSUMERS) if args.consumer == "all" else [args.consumer]
    built: list[BuiltBundle] = []
    started = time.time()
    for name in names:
        built.append(
            build_bundle(
                name,
                checkout=checkout,
                out_root=out_root,
                platforms=platforms,
                epoch=args.source_date_epoch,
                rid=args.rid,
                dotnet=args.dotnet,
                keep_tree=args.keep_tree,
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
