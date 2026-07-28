#!/usr/bin/env python3
"""F0 widened compiled-fixture gate (counted-F0 v5 element; EQ-003 preview).

Proves the COMPILED engine (an F0 lib tree, ``MG_F0_LIB`` or ``--lib``)
produces byte-identical scan output to the INTERPRETED engine at the same
pinned SHA on real fixture repos covering every ET-005-touched engine module:

  go_scanner            -> node_exporter, statsd_exporter        (Go)
  cli/cluster/human_issue -> every repo (unconditional pipeline)
  (python pipeline)     -> sentry-python                          (Py)
  ts_scanner            -> dd-trace-js                            (TS)
  java_dfa              -> metrics (Dropwizard)                   (Java)
  csharp_dfa            -> prometheus-net                         (C#)

Both sides launch FROM THE PINNED WORKTREE (``--worktree``): the interpreted
side runs the worktree source, the compiled side runs a scratch COPY of the
lib with a fresh symlink overlay of the worktree's tracked non-.py files.
Both sides use the identical console-entry-point launch form (``-m`` cannot
launch a compiled ``.abi3.so`` -- no code object) and a PYTHONPATH boot dir
whose sitecustomize strips the main venv's PEP 660 editable finder (the
finder SHADOWS PYTHONPATH; class-aware predicate per ET-003).

Target-native ``mg-go-ssa`` and ``mg-cs-ssa`` binaries plus their exact
SHA-256 values are caller-supplied and pinned to the same binaries for BOTH
sides (asymmetric absence would read as false parity).  The six fixture clones
are likewise caller-supplied; their tracked manifest binds exact clean commits
rather than a developer's checkout layout.  Java/TS SSA assets are tracked and
portable, so they remain covered by the overlay.

Every run is strictly serial. Each side gets its own disposable exact-index
fixture export, private HOME/prescan cache, empty Go build cache, and private
GOPATH; the caller-bound read-only module cache is hashed before and after.
The budget check must trip before the runner's 60-min hook timeout so mutation
postflights and the structured report can still be written.

Exit 0 iff EVERY repo pair is ZERO-DELTA (F6 semantic_drift == 0 AND strict
byte-level row-multiset identity) and both sides' import-isolation probes
pass. Any other outcome exits 1 with an explicit failure list.
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import time
from collections import Counter
from dataclasses import dataclass
from pathlib import Path, PurePosixPath

if __package__:
    from scripts.factory.f0_counted_run import (
        BUILD_IDENTITY_TARGET_REL,
        IDENTITY_EXPECTED_NUMSTAT,
        PIN_EXPECTED_NUMSTAT,
        PIN_TARGET_REL,
        PRE_FREEZE_IDENTITY_EXPECTED_NUMSTAT,
    )
    from scripts.factory.native_artifact_identity import (
        SUPPORTED_PLATFORM_TARGETS,
        NativeArtifactError,
        NativeTarget,
        inspect_native_artifact,
    )
    from scripts.factory.offline_dependency_bundle import (
        DEFAULT_LIMITS,
        TREE_HASH_ALGORITHM,
        OfflineBundleError,
        compute_tree_identity,
    )
else:
    from f0_counted_run import (  # type: ignore[no-redef]
        BUILD_IDENTITY_TARGET_REL,
        IDENTITY_EXPECTED_NUMSTAT,
        PIN_EXPECTED_NUMSTAT,
        PIN_TARGET_REL,
        PRE_FREEZE_IDENTITY_EXPECTED_NUMSTAT,
    )
    from native_artifact_identity import (  # type: ignore[no-redef]
        SUPPORTED_PLATFORM_TARGETS,
        NativeArtifactError,
        NativeTarget,
        inspect_native_artifact,
    )
    from offline_dependency_bundle import (  # type: ignore[no-redef]
        DEFAULT_LIMITS,
        TREE_HASH_ALGORITHM,
        OfflineBundleError,
        compute_tree_identity,
    )

_SCRIPT_PATH = Path(__file__).resolve(strict=True)
if _SCRIPT_PATH.parts[-3:] != ("scripts", "factory", "f0_fixture_gate.py"):
    raise RuntimeError(f"unexpected fixture-gate location: {_SCRIPT_PATH}")
CHECKOUT_ROOT = _SCRIPT_PATH.parents[2]
DEFAULT_PYTHON_VERSION = "3.12.13"
DEFAULT_MANIFEST_RELATIVE_PATH = Path("factory/f0-fixture-repos.json")
_SHA256_RE = re.compile(r"[0-9a-f]{64}")
_COMMIT_RE = re.compile(r"[0-9a-f]{40}")
_VERSION_RE = re.compile(r"[0-9]+\.[0-9]+\.[0-9]+")
_MAX_FIXTURE_EXPORT_FILES = 250_000
_MAX_FIXTURE_EXPORT_BYTES = 20 << 30
GO_MOD_CACHE_TREE_ALGORITHM = TREE_HASH_ALGORITHM
FIXTURE_EXPORT_TREE_ALGORITHM = "metricguard-fixture-export-tree-v1"
_EXPECTED_FIXTURES: dict[str, tuple[str, str, str, int | None]] = {
    "node_exporter": (
        "N/node_exporter", "go", "d6c236faac2f1887caf129b10555d5a38f9e41b0", 417,
    ),
    "statsd_exporter": (
        "S/statsd_exporter", "go", "ba1292d132497a8332e7d5f0652dfbd4bc2a5eca", 67,
    ),
    "sentry-python": (
        "S/sentry-python", "py", "9996734c9cf733ad92cb3bd1546a64da773eb4ad", 82,
    ),
    "dd-trace-js": (
        "D/dd-trace-js", "ts", "db015f6dc2fcd982a498c8f0022c234c412612e9", 388,
    ),
    "metrics": (
        "M/metrics", "java", "3d704a3b80b93815ad44a7b29601a65eaeb5c3bf", 142,
    ),
    # 25 = the measured OFFLINE/adhoc row count (D-28/C1 re-pin, 2026-07-23);
    # the 40-row CONNECTED-mode state is a separately-tracked owed proof.
    "prometheus-net": (
        "P/prometheus-net", "cs", "60e9106a83ff1274fec0022c37366f04822b1d1b", 25,
    ),
}
_EXPECTED_GO_SSA: dict[str, dict[str, int]] = {
    "node_exporter": {
        "modules_discovered": 1,
        "modules_analyzed": 1,
        "modules_completed": 1,
        "packages_loaded": 3,
        "functions_indexed": 480,
        "raw_findings": 309,
        "filtered_findings": 309,
        "analyzer_raw_findings": 295,
    },
    "statsd_exporter": {
        "modules_discovered": 1,
        "modules_analyzed": 1,
        "modules_completed": 1,
        "packages_loaded": 12,
        "functions_indexed": 123,
        "raw_findings": 47,
        "filtered_findings": 47,
        "analyzer_raw_findings": 43,
    },
}
# D-28 / C1 (Yossi ruling, 2026-07-23, as amended): the gate forces
# MG_LICENSE_OFFLINE=1 for every scan, and under that flag the C# analyzer
# deliberately never registers MSBuild (Program.cs offline policy →
# AdhocWorkspace present-source compilation over 242 files,
# reason=offline_policy_adhoc). The previous pins demanded the CONNECTED
# MSBuild-loaded state (110 source files / 40 rows) and were introduced in
# the SAME commit (`53f045f7f`) that forced the offline flag — unreachable
# from the moment they were written. These pins are the MEASURED
# offline/adhoc state from gate_run4 (2026-07-23, worktree `970cc058f`,
# compiled == interpreted byte-identical).
#
# EXPLICIT COVERAGE STATEMENT (do not delete): this re-pin attests the
# OFFLINE/adhoc C# state only. The 40-row / 110-file CONNECTED-mode
# scan-neutrality proof for prometheus-net is NOT closed by this re-pin —
# it remains a separately-tracked owed item (one-off connected C#
# measurement outside the counted offline gate).
#
# round1036-attempt4 C# single-accounting fix — ``projects_completed`` 1 -> 0.
# DERIVED, NOT RE-MEASURED (a counted F0 build is out of scope for the 1.9.2
# fix campaign): ``cs_accounting_fields`` now emits ``projects_completed``
# from ``summary.analysis_completed`` — the same field every C# health
# receipt copies — instead of inheriting cli.py's flat ``len(summaries)``
# seed (cli.py:10439). This fixture's single unit CANNOT be completed:
# ``analysis_completed = (analysis_status == "ok" and not panic and not
# timeout)`` (cs_scanner.py:3137) and an ``analysis_status == "ok"``
# envelope carrying a ``degradation_reason`` is rejected outright as
# invalid_envelope (cs_scanner.py:3068-3080) — so the pinned
# ``reason=offline_policy_adhoc`` / ``partial_recovered`` /
# ``projects_with_errors: 1`` state forces ``analysis_status == "degraded"``
# (independently pinned for this exact offline code path by
# tests/test_csharp_offline_egress.py: ``analysis_status == "degraded"``),
# hence ``analysis_completed is False`` and ``projects_completed == 0``.
# The old ``1`` was the same double-ledger the shard-health fix removes: the
# unit's own receipt said the analysis did not complete while the aggregate
# counted it as completed. OWED: confirm against the next counted F0 run.
_EXPECTED_CSHARP_SSA: dict[str, object] = {
    "projects_analyzed": 1,
    "projects_completed": 0,
    "projects_with_errors": 1,
    "project_timeouts": 0,
    "project_crashes": 0,
    "source_files": 242,
    "call_index_symbols": 0,
    "sink_sites": 0,
    "raw_findings": 1,
    "filtered_findings": 1,
    "degraded_classes": [],
    "health_status": "partial_recovered",
    "status_breakdown": {"partial_recovered": 1},
    "error_classes": {"degraded_build": 1},
    "project_roles": {"production": 1},
    "analyzer_raw_findings": 1,
    "output_only_findings": 0,
    "recovered_orphan_findings": 1,
}
_EXPECTED_CSHARP_SSA_RULE_COUNTS = {
    "MG-CS-SSA-ENTROPY": 1,
}
_PROMETHEUS_NET_FINDING_MULTISET_SHA256 = (
    "02d4c7300da129e9517159707402f916d0354a77c1670481450a809c0d51da6f"
)
_PROMETHEUS_NET_FINDING_MULTISET_BYTES = 222_577
_PROMETHEUS_NET_FINDING_MULTISET_ROWS = 25

# D-26 (Yossi ruling, 2026-07-23): fixture repos are chosen BECAUSE they carry
# HIGH/CRITICAL findings, so the engine's severity exit gate (cli.py Step 7a)
# and default-policy gate (Step 7b) make `metricguard scan` exit 1 on every
# fixture forever — the gate could never see rc=0. The engine offers no
# off-switch (`--fail-on` and policy `fail_on` are both Literal critical..info;
# the default policy evaluates even with no policy file), so the gates are
# disabled at the INVOCATION layer only: `_actionable_findings` — the single
# seam BOTH exit gates consume — is rebound to return [] in the scan process.
# Engine bytes are untouched and customer-default behavior is unchanged.
#   * Valid ONLY for this gate's invocation shape (`--format json --output`,
#     no --pr-comment-file / --export-patch / --policy, which also consume
#     `_actionable_findings`). Do not reuse this bootstrap elsewhere.
#   * The JSON envelope does not depend on `_actionable_findings` or on the
#     exit-gate outcome (gate_run4 envelopes, produced under a FAILING policy
#     gate, embed no gate state), so the compared artifact is unperturbed —
#     the ZERO-DELTA verdict against the pre-D-26 pins is the proof.
#   * Strict rc checking is KEPT (`_scan_outcome_failure`: any rc!=0 or
#     missing output = gate failure), so a genuinely crashed scan still fails.
_SCAN_BOOTSTRAP = (
    "import sys\n"
    "import metricguard.cli as _cli\n"
    "_cli._actionable_findings = lambda findings: []  # D-26 invocation-side\n"
    "sys.exit(_cli.main(sys.argv[1:]))\n"
)


class ConfigurationError(ValueError):
    """A fail-closed preflight/configuration error."""


@dataclass(frozen=True)
class FixtureRepo:
    label: str
    relative_path: str
    language: str
    commit: str
    expected_rows: int | None = None


@dataclass(frozen=True)
class RuntimeInputs:
    worktree: Path
    fixture_root: Path
    manifest: Path
    python: Path
    python_bin_dir: Path
    python_version: str
    go: Path
    go_sha256: str
    go_version: str
    native_target_name: str
    native_target: NativeTarget
    go_ssa: Path
    go_ssa_sha256: str
    cs_ssa: Path
    cs_ssa_sha256: str
    ca_bundle: Path
    go_mod_cache: Path
    go_mod_cache_tree_sha256: str
    go_mod_cache_file_count: int
    go_mod_cache_size_bytes: int
    repositories: tuple[FixtureRepo, ...]

SITECUSTOMIZE = '''\
import sys


def _tag(f):
    return (
        getattr(f, "__module__", "")
        + getattr(f, "__name__", "")
        + type(f).__module__
        + type(f).__name__
    ).lower()


sys.meta_path[:] = [f for f in sys.meta_path if "editable" not in _tag(f)]
'''

PROBE = '''\
from __future__ import annotations

import json
import multiprocessing as mp
import sys

ROOT = sys.argv[1]          # expected resolution root (lib copy or worktree)
COMPILED = sys.argv[2] == "compiled"


def probe(tag: str) -> None:
    import metricguard
    import metricguard.cli
    import metricguard.models.finding
    import metricguard.ux.signal_classifier

    if COMPILED:
        checks = [
            ("metricguard", metricguard.__file__, "/metricguard/__init__.abi3.so"),
            ("cli", metricguard.cli.__file__, "/metricguard/cli.abi3.so"),
            ("models.finding", metricguard.models.finding.__file__,
             "/metricguard/models/finding.py"),
            ("ux.signal_classifier", metricguard.ux.signal_classifier.__file__,
             "/metricguard/ux/signal_classifier.abi3.so"),
        ]
    else:
        checks = [
            ("metricguard", metricguard.__file__, "/metricguard/__init__.py"),
            ("cli", metricguard.cli.__file__, "/metricguard/cli.py"),
            ("models.finding", metricguard.models.finding.__file__,
             "/metricguard/models/finding.py"),
            ("ux.signal_classifier", metricguard.ux.signal_classifier.__file__,
             "/metricguard/ux/signal_classifier.py"),
        ]
    ok = True
    for name, path, suffix in checks:
        good = path.endswith(suffix) and path.startswith(ROOT)
        ok = ok and good
        print(f"[{tag}] {name}: {path} -> {'OK' if good else 'FAIL'}")
    if not ok:
        print(f"[{tag}] PROBE FAILED")
        sys.exit(1)
    print(f"[{tag}] PROBE OK")


def _child() -> None:
    probe("spawn-child")


if __name__ == "__main__":
    probe("parent")
    ctx = mp.get_context("spawn")
    p = ctx.Process(target=_child)
    p.start()
    p.join()
    if p.exitcode != 0:
        print(f"spawn-child exitcode={p.exitcode} FAILED")
        sys.exit(1)
    print("PROBE_ALL_OK")
'''


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _stable_stat_identity(value: os.stat_result) -> tuple[int, ...]:
    return (
        value.st_dev,
        value.st_ino,
        value.st_mode,
        value.st_nlink,
        value.st_size,
        value.st_mtime_ns,
        value.st_ctime_ns,
    )


def _hash_bound_regular_file(
    path: Path,
    before: os.stat_result,
    *,
    label: str,
    relative: str,
) -> tuple[bytes, int]:
    """Hash one stable inode through an ``O_NOFOLLOW`` descriptor."""
    nofollow = getattr(os, "O_NOFOLLOW", None)
    if nofollow is None:
        raise ConfigurationError(
            f"{label} cannot be bound safely because O_NOFOLLOW is unavailable"
        )
    if not stat.S_ISREG(before.st_mode) or before.st_nlink != 1:
        raise ConfigurationError(
            f"{label} contains a non-regular or multiply linked file: {relative}"
        )
    flags = os.O_RDONLY | nofollow | getattr(os, "O_CLOEXEC", 0)
    try:
        descriptor = os.open(path, flags)
    except OSError as exc:
        raise ConfigurationError(
            f"{label} cannot safely open {relative}: {exc}"
        ) from exc
    try:
        opened = os.fstat(descriptor)
        if (
            not stat.S_ISREG(opened.st_mode)
            or opened.st_nlink != 1
            or _stable_stat_identity(before) != _stable_stat_identity(opened)
        ):
            raise ConfigurationError(f"{label} changed while opening: {relative}")
        digest = hashlib.sha256()
        observed_size = 0
        while True:
            chunk = os.read(descriptor, 1 << 20)
            if not chunk:
                break
            digest.update(chunk)
            observed_size += len(chunk)
        descriptor_after = os.fstat(descriptor)
        if _stable_stat_identity(opened) != _stable_stat_identity(descriptor_after):
            raise ConfigurationError(f"{label} changed while hashing: {relative}")
        if observed_size != descriptor_after.st_size:
            raise ConfigurationError(f"{label} size changed while hashing: {relative}")
        path_after = os.lstat(path)
        if _stable_stat_identity(descriptor_after) != _stable_stat_identity(path_after):
            raise ConfigurationError(
                f"{label} path no longer names the file that was hashed: {relative}"
            )
    except ConfigurationError:
        raise
    except OSError as exc:
        raise ConfigurationError(f"{label} cannot hash {relative}: {exc}") from exc
    finally:
        os.close(descriptor)
    return digest.digest(), observed_size


def _bounded_fixture_tree_identity(
    root: Path,
    *,
    label: str,
    require_nonwritable: bool,
    allow_symlinks: bool,
    maximum_files: int,
    maximum_bytes: int,
) -> dict[str, int | str]:
    """Hash a bounded tree without following links or accepting special files."""
    digest = hashlib.sha256()
    digest.update(FIXTURE_EXPORT_TREE_ALGORITHM.encode() + b"\0")
    file_count = 0
    directory_count = 1
    size_bytes = 0
    root_value = root.lstat()
    root_mode = stat.S_IMODE(root_value.st_mode)
    if not stat.S_ISDIR(root_value.st_mode) or stat.S_ISLNK(root_value.st_mode):
        raise ConfigurationError(f"{label} root is not a non-symlink directory")
    if require_nonwritable and root_mode & 0o222:
        raise ConfigurationError(f"{label} root is writable")
    digest.update(f"D\0.\0{root_mode:04o}\0".encode())

    for current_raw, directory_names, file_names in os.walk(
        root, topdown=True, followlinks=False
    ):
        current = Path(current_raw)
        directory_names.sort()
        file_names.sort()
        for name in list(directory_names):
            path = current / name
            relative = path.relative_to(root).as_posix()
            value = path.lstat()
            if stat.S_ISLNK(value.st_mode):
                if not allow_symlinks:
                    raise ConfigurationError(f"{label} contains symlink: {relative}")
                directory_names.remove(name)
                target_text = os.readlink(path)
                target_path = Path(target_text)
                if target_path.is_absolute() or not (
                    (path.parent / target_path).resolve(strict=False).is_relative_to(root)
                ):
                    raise ConfigurationError(
                        f"{label} contains escaping symlink: {relative}"
                    )
                target = target_text.encode("utf-8", errors="surrogateescape")
                digest.update(b"L\0" + relative.encode() + b"\0" + target + b"\0")
                file_count += 1
                size_bytes += len(target)
            else:
                if not stat.S_ISDIR(value.st_mode):
                    raise ConfigurationError(f"{label} contains non-directory: {relative}")
                mode = stat.S_IMODE(value.st_mode)
                if require_nonwritable and mode & 0o222:
                    raise ConfigurationError(
                        f"{label} contains writable directory: {relative}"
                    )
                digest.update(f"D\0{relative}\0{mode:04o}\0".encode())
                directory_count += 1
            if (
                file_count + directory_count > maximum_files
                or size_bytes > maximum_bytes
            ):
                raise ConfigurationError(
                    f"{label} exceeds bound: files={file_count}, "
                    f"directories={directory_count}, bytes={size_bytes}"
                )

        for name in file_names:
            path = current / name
            relative = path.relative_to(root).as_posix()
            value = path.lstat()
            mode = stat.S_IMODE(value.st_mode)
            if stat.S_ISLNK(value.st_mode):
                if not allow_symlinks:
                    raise ConfigurationError(f"{label} contains symlink: {relative}")
                target_text = os.readlink(path)
                target_path = Path(target_text)
                if target_path.is_absolute() or not (
                    (path.parent / target_path).resolve(strict=False).is_relative_to(root)
                ):
                    raise ConfigurationError(
                        f"{label} contains escaping symlink: {relative}"
                    )
                target = target_text.encode("utf-8", errors="surrogateescape")
                digest.update(b"L\0" + relative.encode() + b"\0" + target + b"\0")
                file_count += 1
                size_bytes += len(target)
            elif stat.S_ISREG(value.st_mode):
                if value.st_nlink != 1:
                    raise ConfigurationError(
                        f"{label} contains multiply linked file: {relative}"
                    )
                if require_nonwritable and mode & 0o222:
                    raise ConfigurationError(f"{label} contains writable file: {relative}")
                file_digest, observed_size = _hash_bound_regular_file(
                    path,
                    value,
                    label=label,
                    relative=relative,
                )
                digest.update(
                    f"F\0{relative}\0{mode:04o}\0{observed_size}\0".encode()
                )
                digest.update(file_digest)
                digest.update(b"\0")
                file_count += 1
                size_bytes += observed_size
            else:
                raise ConfigurationError(f"{label} contains special file: {relative}")
            if file_count + directory_count > maximum_files or size_bytes > maximum_bytes:
                raise ConfigurationError(
                    f"{label} exceeds bound: files={file_count}, "
                    f"directories={directory_count}, bytes={size_bytes}"
                )

    if file_count == 0 or size_bytes == 0:
        raise ConfigurationError(f"{label} is empty")
    return {
        "algorithm": FIXTURE_EXPORT_TREE_ALGORITHM,
        "tree_sha256": digest.hexdigest(),
        "file_count": file_count,
        "size_bytes": size_bytes,
    }


def _go_mod_cache_identity(root: Path) -> dict[str, int | str]:
    """Use the shared lock/bundle tree algorithm for the read-only cache."""
    try:
        identity = compute_tree_identity(
            root,
            limits=DEFAULT_LIMITS,
            require_nonwritable=True,
        )
    except (OfflineBundleError, OSError) as exc:
        raise ConfigurationError(f"Go module cache identity failed: {exc}") from exc
    return {
        "algorithm": GO_MOD_CACHE_TREE_ALGORITHM,
        "tree_sha256": identity.tree_sha256,
        "file_count": identity.tree_file_count,
        "size_bytes": identity.tree_size,
    }


def _fixture_export_identity(root: Path) -> dict[str, int | str]:
    return _bounded_fixture_tree_identity(
        root,
        label="fixture export",
        require_nonwritable=False,
        allow_symlinks=True,
        maximum_files=_MAX_FIXTURE_EXPORT_FILES,
        maximum_bytes=_MAX_FIXTURE_EXPORT_BYTES,
    )


def _clean_path_text(raw: str, label: str) -> str:
    if not raw or any(ord(char) < 32 or ord(char) == 127 for char in raw):
        raise ConfigurationError(f"{label} is empty or contains a control character")
    return raw


def _path_from_cli(raw: str, label: str) -> Path:
    text = _clean_path_text(raw, label)
    candidate = Path(text).expanduser()
    if not candidate.is_absolute():
        candidate = Path.cwd() / candidate
    return candidate


def _require_directory(
    raw: str,
    label: str,
    *,
    reject_leaf_symlink: bool = True,
) -> Path:
    candidate = _path_from_cli(raw, label)
    try:
        before = candidate.lstat()
        resolved = candidate.resolve(strict=True)
        after = resolved.stat()
    except OSError as exc:
        raise ConfigurationError(f"{label} is unavailable: {candidate}: {exc}") from exc
    if reject_leaf_symlink and stat.S_ISLNK(before.st_mode):
        raise ConfigurationError(f"{label} must not be a symlink: {candidate}")
    if not stat.S_ISDIR(after.st_mode):
        raise ConfigurationError(f"{label} is not a directory: {resolved}")
    return resolved


def _require_file(
    raw: str,
    label: str,
    *,
    executable: bool = False,
    allow_leaf_symlink: bool = False,
    minimum_size: int = 1,
    maximum_size: int = 1 << 30,
) -> Path:
    candidate = _path_from_cli(raw, label)
    try:
        before = candidate.lstat()
        resolved = candidate.resolve(strict=True)
        after = resolved.stat()
    except OSError as exc:
        raise ConfigurationError(f"{label} is unavailable: {candidate}: {exc}") from exc
    if not allow_leaf_symlink and stat.S_ISLNK(before.st_mode):
        raise ConfigurationError(f"{label} must not be a symlink: {candidate}")
    if not stat.S_ISREG(after.st_mode):
        raise ConfigurationError(f"{label} is not a regular file: {resolved}")
    if after.st_size < minimum_size or after.st_size > maximum_size:
        raise ConfigurationError(
            f"{label} has unsafe size {after.st_size}: {resolved}"
        )
    if executable and not os.access(resolved, os.X_OK):
        raise ConfigurationError(f"{label} is not executable: {resolved}")
    return resolved


def _load_fixture_manifest(path: Path) -> tuple[FixtureRepo, ...]:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError) as exc:
        raise ConfigurationError(f"fixture manifest is unreadable: {path}: {exc}") from exc
    if not isinstance(data, dict) or set(data) != {
        "schema_version", "fixture_set", "repositories"
    }:
        raise ConfigurationError("fixture manifest has an unexpected top-level schema")
    if data["schema_version"] != 1 or data["fixture_set"] != "phase3-f0-v1":
        raise ConfigurationError("fixture manifest version/set is not phase3-f0-v1 schema 1")
    entries = data["repositories"]
    if not isinstance(entries, list) or len(entries) != len(_EXPECTED_FIXTURES):
        raise ConfigurationError("fixture manifest must contain exactly six repositories")

    repositories: list[FixtureRepo] = []
    seen: set[str] = set()
    for index, entry in enumerate(entries):
        if not isinstance(entry, dict):
            raise ConfigurationError(f"fixture manifest repository {index} is not an object")
        required = {"label", "relative_path", "language", "commit"}
        fields = set(entry)
        if not required <= fields or fields not in (required, required | {"expected_rows"}):
            raise ConfigurationError(
                f"fixture manifest repository {index} has unexpected fields"
            )
        label = entry["label"]
        language = entry["language"]
        relative_path = entry["relative_path"]
        commit = entry["commit"]
        expected_rows = entry.get("expected_rows")
        expected = _EXPECTED_FIXTURES.get(label)
        if label in seen or expected is None:
            raise ConfigurationError(f"unexpected or duplicate fixture: {label!r}/{language!r}")
        if not isinstance(relative_path, str):
            raise ConfigurationError(f"fixture {label} relative_path must be a string")
        posix_path = PurePosixPath(relative_path)
        if (
            posix_path.is_absolute()
            or not posix_path.parts
            or any(part in {"", ".", ".."} for part in posix_path.parts)
            or str(posix_path) != relative_path
        ):
            raise ConfigurationError(f"fixture {label} has unsafe relative_path")
        if not isinstance(commit, str) or _COMMIT_RE.fullmatch(commit) is None:
            raise ConfigurationError(f"fixture {label} commit is not a full lowercase SHA")
        if expected_rows is not None and (
            isinstance(expected_rows, bool)
            or not isinstance(expected_rows, int)
            or expected_rows < 0
        ):
            raise ConfigurationError(f"fixture {label} expected_rows is invalid")
        expected_path, expected_language, expected_commit, expected_count = expected
        if (
            relative_path != expected_path
            or language != expected_language
            or commit != expected_commit
            or expected_rows != expected_count
        ):
            raise ConfigurationError(
                f"fixture {label} identity differs from the counted fixture set"
            )
        repositories.append(FixtureRepo(label, relative_path, language, commit, expected_rows))
        seen.add(label)
    if seen != set(_EXPECTED_FIXTURES):
        raise ConfigurationError("fixture manifest does not bind the required six fixtures")
    return tuple(repositories)


def _python_runtime_identity(python: Path) -> tuple[str, Path, str | None]:
    program = (
        "import json,ssl,sys;"
        "print(json.dumps({'version':'.'.join(map(str,sys.version_info[:3])),"
        "'executable':sys.executable,'cafile':ssl.get_default_verify_paths().cafile},"
        "sort_keys=True))"
    )
    try:
        proc = subprocess.run(
            [str(python), "-I", "-c", program],
            capture_output=True,
            text=True,
            timeout=30,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise ConfigurationError(f"Python executable probe failed: {exc}") from exc
    if proc.returncode != 0:
        raise ConfigurationError(
            f"Python executable probe returned {proc.returncode}: {proc.stderr[-500:]}"
        )
    try:
        payload = json.loads(proc.stdout)
        version = payload["version"]
        reported = Path(payload["executable"]).resolve(strict=True)
        cafile = payload["cafile"]
    except (KeyError, TypeError, ValueError, OSError, json.JSONDecodeError) as exc:
        raise ConfigurationError("Python executable returned invalid identity JSON") from exc
    if reported != python:
        raise ConfigurationError(
            f"Python executable identity mismatch: requested {python}, reported {reported}"
        )
    return version, reported, cafile


def _validate_go_executable(
    path: Path,
    expected_sha256: str,
    expected_version: str,
    target: NativeTarget,
) -> tuple[str, str]:
    if path.name != "go":
        raise ConfigurationError("Go executable must be named go")
    if _SHA256_RE.fullmatch(expected_sha256) is None:
        raise ConfigurationError(
            "expected Go executable SHA-256 must be 64 lowercase hex characters"
        )
    try:
        identity = inspect_native_artifact(path, target=target, relpath="go")
    except NativeArtifactError as exc:
        raise ConfigurationError(f"Go executable native identity failed: {exc}") from exc
    actual_sha = identity.get("sha256")
    if actual_sha != expected_sha256:
        raise ConfigurationError(
            f"Go executable SHA-256 mismatch: expected {expected_sha256}, got {actual_sha}"
        )
    _clean_path_text(expected_version, "expected Go version")
    try:
        proc = subprocess.run(
            [str(path), "version"],
            capture_output=True,
            text=True,
            timeout=30,
            check=False,
            env={"PATH": str(path.parent), "GOTOOLCHAIN": "local", "GOENV": "off"},
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise ConfigurationError(f"Go executable version probe failed: {exc}") from exc
    actual_version = proc.stdout.strip()
    if proc.returncode != 0 or proc.stderr or actual_version != expected_version:
        raise ConfigurationError(
            "Go executable version mismatch: "
            f"expected {expected_version!r}, got rc={proc.returncode} "
            f"stdout={actual_version!r} stderr={proc.stderr.strip()!r}"
        )
    expected_os = "darwin" if target.binary_format == "Mach-O" else "linux"
    expected_arch = "amd64" if target.machine == "x86_64" else "arm64"
    if not actual_version.endswith(f" {expected_os}/{expected_arch}"):
        raise ConfigurationError(
            f"Go version does not match native target {expected_os}/{expected_arch}"
        )
    assert isinstance(actual_sha, str)
    return actual_sha, actual_version


def _validate_effective_go_binding(
    go: Path,
    expected_sha256: str,
    expected_version: str,
    target: NativeTarget,
    env: dict[str, str],
) -> dict[str, str]:
    """Prove that scanner subprocesses resolve the caller-bound Go tool."""
    resolved_by_path = shutil.which("go", path=env.get("PATH"))
    if not resolved_by_path:
        raise ConfigurationError("scan PATH does not resolve a Go executable")
    try:
        effective = Path(resolved_by_path).resolve(strict=True)
    except OSError as exc:
        raise ConfigurationError(
            f"scan PATH Go executable cannot be resolved: {resolved_by_path}: {exc}"
        ) from exc
    if effective != go:
        raise ConfigurationError(
            f"scan PATH resolves Go to {effective}, expected caller-bound {go}"
        )
    try:
        identity = inspect_native_artifact(effective, target=target, relpath="go")
    except NativeArtifactError as exc:
        raise ConfigurationError(f"effective Go native identity failed: {exc}") from exc
    if identity.get("sha256") != expected_sha256:
        raise ConfigurationError(
            "effective Go SHA-256 differs from the caller-bound executable"
        )

    def probe(*arguments: str) -> str:
        try:
            proc = subprocess.run(
                ["go", *arguments],
                env=env,
                capture_output=True,
                text=True,
                timeout=30,
                check=False,
            )
        except (OSError, subprocess.TimeoutExpired) as exc:
            raise ConfigurationError(
                f"effective Go {' '.join(arguments)} probe failed: {exc}"
            ) from exc
        output = proc.stdout.strip()
        if proc.returncode != 0 or proc.stderr or not output:
            raise ConfigurationError(
                f"effective Go {' '.join(arguments)} probe failed: "
                f"rc={proc.returncode} stdout={output!r} stderr={proc.stderr.strip()!r}"
            )
        return output

    version = probe("version")
    if version != expected_version:
        raise ConfigurationError(
            f"effective Go version mismatch: expected {expected_version!r}, got {version!r}"
        )
    goroot_raw = _clean_path_text(probe("env", "GOROOT"), "effective Go GOROOT")
    try:
        goroot = Path(goroot_raw).resolve(strict=True)
        goroot_go = (goroot / "bin" / "go").resolve(strict=True)
    except OSError as exc:
        raise ConfigurationError(f"effective Go GOROOT is invalid: {goroot_raw}: {exc}") from exc
    if not goroot.is_dir() or goroot_go != go:
        raise ConfigurationError(
            f"effective Go GOROOT/bin/go resolves to {goroot_go}, expected {go}"
        )
    return {
        "path": resolved_by_path,
        "resolved_path": str(effective),
        "sha256": expected_sha256,
        "version": version,
        "goroot": str(goroot),
        "goroot_go": str(goroot_go),
    }


def _validate_native_helper(
    path: Path,
    expected_sha256: str,
    *,
    basename: str,
    label: str,
    target: NativeTarget,
) -> str:
    if path.name != basename:
        raise ConfigurationError(f"{label} binary must be named {basename}")
    if _SHA256_RE.fullmatch(expected_sha256) is None:
        raise ConfigurationError(
            f"expected {label} SHA-256 must be 64 lowercase hex characters"
        )
    try:
        identity = inspect_native_artifact(
            path,
            target=target,
            relpath=basename,
        )
    except NativeArtifactError as exc:
        raise ConfigurationError(f"{label} native identity failed: {exc}") from exc
    actual = identity["sha256"]
    if not isinstance(actual, str) or actual != expected_sha256:
        raise ConfigurationError(
            f"{label} binary SHA-256 mismatch: expected {expected_sha256}, got {actual}"
        )
    return actual


def _validate_go_ssa(
    path: Path,
    expected_sha256: str,
    target: NativeTarget,
) -> str:
    return _validate_native_helper(
        path,
        expected_sha256,
        basename="mg-go-ssa",
        label="Go SSA",
        target=target,
    )


def _validate_cs_ssa(
    path: Path,
    expected_sha256: str,
    target: NativeTarget,
) -> str:
    return _validate_native_helper(
        path,
        expected_sha256,
        basename="mg-cs-ssa",
        label="C# SSA",
        target=target,
    )


def _resolve_runtime_inputs(args: argparse.Namespace) -> RuntimeInputs:
    worktree = _require_directory(args.worktree, "worktree")
    if not args.fixture_repo_root:
        raise ConfigurationError(
            "no --fixture-repo-root and no MG_F0_FIXTURE_REPO_ROOT; "
            "counted fixtures must be pre-staged outside the checkout"
        )
    fixture_root = _require_directory(args.fixture_repo_root, "fixture repository root")
    manifest_raw = args.fixture_manifest or str(worktree / DEFAULT_MANIFEST_RELATIVE_PATH)
    manifest = _require_file(manifest_raw, "fixture manifest", maximum_size=1 << 20)
    repositories = _load_fixture_manifest(manifest)

    python_entrypoint = _path_from_cli(args.python_executable, "Python executable")
    python_bin_dir = _require_directory(
        str(python_entrypoint.parent),
        "Python executable directory",
    )
    python = _require_file(
        args.python_executable,
        "Python executable",
        executable=True,
        allow_leaf_symlink=True,
        maximum_size=1 << 29,
    )
    if _VERSION_RE.fullmatch(args.expect_python_version) is None:
        raise ConfigurationError("expected Python version must be exact X.Y.Z")
    python_version, _, discovered_ca = _python_runtime_identity(python)
    if python_version != args.expect_python_version:
        raise ConfigurationError(
            f"Python version mismatch: expected {args.expect_python_version}, got {python_version}"
        )

    if not args.native_target:
        raise ConfigurationError("no --native-target and no MG_F0_NATIVE_TARGET")
    native_target = SUPPORTED_PLATFORM_TARGETS.get(args.native_target)
    if native_target is None:
        raise ConfigurationError(f"unsupported native target: {args.native_target}")
    if not args.go_executable:
        raise ConfigurationError("no --go-executable and no MG_F0_GO_EXECUTABLE")
    go = _require_file(
        args.go_executable,
        "Go executable",
        executable=True,
        minimum_size=1 << 20,
    )
    if not args.expect_go_executable_sha256 or not args.expect_go_version:
        raise ConfigurationError(
            "Go executable requires --expect-go-executable-sha256 and --expect-go-version"
        )
    go_executable_sha, go_version = _validate_go_executable(
        go,
        args.expect_go_executable_sha256,
        args.expect_go_version,
        native_target,
    )

    if not args.go_ssa_binary:
        raise ConfigurationError(
            "no --go-ssa-binary and no MG_F0_GO_SSA_BINARY/MG_GO_SSA_BINARY"
        )
    go_ssa = _require_file(
        args.go_ssa_binary,
        "Go SSA binary",
        executable=True,
        minimum_size=1 << 20,
    )
    if not args.expect_go_ssa_sha256:
        raise ConfigurationError(
            "no --expect-go-ssa-sha256 and no MG_F0_EXPECT_GO_SSA_SHA256"
        )
    go_sha = _validate_go_ssa(go_ssa, args.expect_go_ssa_sha256, native_target)

    if not args.go_mod_cache:
        raise ConfigurationError("no --go-mod-cache and no MG_F0_GO_MOD_CACHE")
    go_mod_cache = _require_directory(args.go_mod_cache, "Go module cache")
    if not args.expect_go_mod_cache_tree_sha256 or _SHA256_RE.fullmatch(
        args.expect_go_mod_cache_tree_sha256
    ) is None:
        raise ConfigurationError(
            "expected Go module cache tree SHA-256 must be 64 lowercase hex characters"
        )
    cache_identity = _go_mod_cache_identity(go_mod_cache)
    if cache_identity["tree_sha256"] != args.expect_go_mod_cache_tree_sha256:
        raise ConfigurationError(
            "Go module cache tree SHA-256 mismatch: "
            f"expected {args.expect_go_mod_cache_tree_sha256}, "
            f"got {cache_identity['tree_sha256']}"
        )

    if not args.cs_ssa_binary:
        raise ConfigurationError(
            "no --cs-ssa-binary and no MG_F0_CS_SSA_BINARY/MG_CS_SSA_BINARY"
        )
    cs_ssa = _require_file(
        args.cs_ssa_binary,
        "C# SSA binary",
        executable=True,
        minimum_size=1 << 20,
    )
    if not args.expect_cs_ssa_sha256:
        raise ConfigurationError(
            "no --expect-cs-ssa-sha256 and no MG_F0_EXPECT_CS_SSA_SHA256"
        )
    cs_sha = _validate_cs_ssa(cs_ssa, args.expect_cs_ssa_sha256, native_target)

    ca_raw = args.ca_bundle or discovered_ca
    if not ca_raw:
        raise ConfigurationError(
            "no --ca-bundle/MG_F0_CA_BUNDLE/SSL_CERT_FILE and Python has no default CA file"
        )
    ca_bundle = _require_file(
        ca_raw,
        "CA bundle",
        allow_leaf_symlink=True,
        maximum_size=16 << 20,
    )
    try:
        ca_head = ca_bundle.read_bytes()
    except OSError as exc:
        raise ConfigurationError(f"CA bundle cannot be read: {exc}") from exc
    if b"-----BEGIN CERTIFICATE-----" not in ca_head:
        raise ConfigurationError("CA bundle does not contain a PEM certificate")
    return RuntimeInputs(
        worktree=worktree,
        fixture_root=fixture_root,
        manifest=manifest,
        python=python,
        python_bin_dir=python_bin_dir,
        python_version=python_version,
        go=go,
        go_sha256=go_executable_sha,
        go_version=go_version,
        native_target_name=args.native_target,
        native_target=native_target,
        go_ssa=go_ssa,
        go_ssa_sha256=go_sha,
        cs_ssa=cs_ssa,
        cs_ssa_sha256=cs_sha,
        ca_bundle=ca_bundle,
        go_mod_cache=go_mod_cache,
        go_mod_cache_tree_sha256=str(cache_identity["tree_sha256"]),
        go_mod_cache_file_count=int(cache_identity["file_count"]),
        go_mod_cache_size_bytes=int(cache_identity["size_bytes"]),
        repositories=repositories,
    )


def _scanner_base_environment(runtime: RuntimeInputs) -> dict[str, str]:
    env = dict(os.environ)
    path_entries: list[str] = []
    for entry in (
        str(runtime.go.parent),
        str(runtime.python_bin_dir),
        *os.environ.get("PATH", "").split(os.pathsep),
    ):
        if entry and entry not in path_entries:
            path_entries.append(entry)
    env.update(
        {
            "PATH": os.pathsep.join(path_entries),
            "METRICGUARD_ALLOW_ABSOLUTE_OUTPUT": "1",
            "MG_FORCE_ENTERPRISE": "1",
            "MG_LICENSE_OFFLINE": "1",
            "MG_RAW_JSON": "1",
            "MG_GO_SSA_BINARY": str(runtime.go_ssa),
            "MG_CS_SSA_BINARY": str(runtime.cs_ssa),
            "SSL_CERT_FILE": str(runtime.ca_bundle),
            "SEMGREP_SEND_METRICS": "off",
            "GOMODCACHE": str(runtime.go_mod_cache),
            "GOPROXY": "off",
            "GOSUMDB": "off",
            "GOTOOLCHAIN": "local",
            "GOENV": "off",
            "GOWORK": "off",
        }
    )
    for key in ("PYTHONHOME", "GOROOT", "GOCACHE", "GOPATH"):
        env.pop(key, None)
    return env


def _fixture_path(root: Path, fixture: FixtureRepo) -> Path:
    candidate = root.joinpath(*PurePosixPath(fixture.relative_path).parts)
    try:
        before = candidate.lstat()
        resolved = candidate.resolve(strict=True)
        resolved.relative_to(root)
    except (OSError, ValueError) as exc:
        raise ConfigurationError(
            f"fixture {fixture.label} is absent or escapes the fixture root: {candidate}"
        ) from exc
    if stat.S_ISLNK(before.st_mode) or not resolved.is_dir():
        raise ConfigurationError(f"fixture {fixture.label} must be a non-symlink directory")
    return resolved


def _preflight_fixture_repositories(
    root: Path,
    repositories: tuple[FixtureRepo, ...],
) -> dict[str, Path]:
    paths: dict[str, Path] = {}
    for fixture in repositories:
        repo = _fixture_path(root, fixture)
        try:
            toplevel = Path(_git(repo, "rev-parse", "--show-toplevel")).resolve(strict=True)
            head = _git(repo, "rev-parse", "HEAD")
            dirty = _git(repo, "status", "--porcelain=v1", "--untracked-files=all")
        except (OSError, subprocess.CalledProcessError) as exc:
            raise ConfigurationError(f"fixture {fixture.label} is not a usable Git clone") from exc
        if toplevel != repo:
            raise ConfigurationError(
                f"fixture {fixture.label} path is not its Git toplevel: {repo}"
            )
        if head != fixture.commit:
            raise ConfigurationError(
                f"fixture {fixture.label} HEAD mismatch: expected {fixture.commit}, got {head}"
            )
        if dirty:
            raise ConfigurationError(
                f"fixture {fixture.label} is dirty; counted evidence requires a clean clone: "
                f"{dirty[:500]}"
            )
        paths[fixture.label] = repo
    return paths


def _materialize_fixture_export(repo: Path, destination: Path) -> Path:
    """Export the exact clean index into a disposable, non-Git scan tree."""
    if destination.exists() or destination.is_symlink():
        raise ConfigurationError(f"fixture export destination already exists: {destination}")
    destination.mkdir(mode=0o700, parents=True)
    prefix = str(destination) + os.sep
    try:
        proc = subprocess.run(
            [
                "git",
                "-C",
                str(repo),
                "checkout-index",
                "--all",
                "--force",
                f"--prefix={prefix}",
            ],
            capture_output=True,
            text=True,
            timeout=300,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        shutil.rmtree(destination, ignore_errors=True)
        raise ConfigurationError(f"fixture export failed for {repo}: {exc}") from exc
    if proc.returncode != 0:
        shutil.rmtree(destination, ignore_errors=True)
        raise ConfigurationError(
            f"fixture export failed for {repo}: git rc={proc.returncode}: "
            f"{proc.stderr[-500:]}"
        )
    try:
        has_content = next(destination.iterdir(), None) is not None
    except OSError as exc:
        shutil.rmtree(destination, ignore_errors=True)
        raise ConfigurationError(f"fixture export cannot be inspected: {exc}") from exc
    if not has_content or (destination / ".git").exists():
        shutil.rmtree(destination, ignore_errors=True)
        raise ConfigurationError("fixture export is empty or unexpectedly contains .git")
    return destination.resolve(strict=True)


def _git(repo: Path, *args: str) -> str:
    return subprocess.run(
        ["git", "-C", str(repo), *args],
        capture_output=True, text=True, check=True,
    ).stdout.strip()


def _load_license_jwt_input(path_value: str | None) -> tuple[bytes, str] | None:
    """Validate the optional scan-home license JWT input.

    Returns ``(file_bytes, sha256)`` or ``None`` when not configured. Shape
    check only — signature verification belongs to the engine under test
    (a tampered JWT simply yields the unlicensed refusal the gate already
    fails on). Contents are never logged; only the digest reaches the report.
    """
    if not path_value:
        return None
    path = Path(path_value)
    try:
        info = path.lstat()
    except OSError as exc:
        raise ConfigurationError(f"license JWT file cannot be read: {exc}") from exc
    if not stat.S_ISREG(info.st_mode):
        raise ConfigurationError("license JWT file must be a regular non-symlink file")
    if info.st_size == 0 or info.st_size > 64 * 1024:
        raise ConfigurationError("license JWT file size is not plausible for a JWT")
    data = path.read_bytes()
    token = data.strip()
    if token.count(b".") != 2 or b"\n" in token:
        raise ConfigurationError(
            "license JWT file must contain exactly one dotted JWT token"
        )
    return token + b"\n", hashlib.sha256(token).hexdigest()


def _provision_scan_home_license(
    scan_home: Path, license_material: tuple[bytes, str] | None
) -> None:
    """Install the provided license JWT into one scan's private HOME."""
    if license_material is None:
        return
    lic_dir = scan_home / ".metricguard"
    lic_dir.mkdir(mode=0o700, exist_ok=True)
    lic_path = lic_dir / "license.jwt"
    lic_path.write_bytes(license_material[0])
    lic_path.chmod(0o600)


def _worktree_state(
    worktree: Path,
    *,
    expect_protected_production_stamps: bool,
    expect_pre_freeze_release_stamps: bool = False,
) -> dict[str, object]:
    """Validate either a clean tree or the counted runner's exact stamp window.

    Two mutually exclusive stamped modes exist: the post-freeze production
    window (3/3 rulepack + 5/5 _build_info) and the D-30 pre-freeze release
    window (3/3 rulepack + 3/3 _build_info — the lock-derived sentinels stay
    dev anchors, so only three identity lines move).
    """
    if expect_protected_production_stamps and expect_pre_freeze_release_stamps:
        raise ConfigurationError(
            "the post-freeze production stamp window and the pre-freeze "
            "release stamp window are mutually exclusive modes"
        )
    try:
        head = _git(worktree, "rev-parse", "HEAD")
        status_proc = subprocess.run(
            [
                "git",
                "-C",
                str(worktree),
                "status",
                "--porcelain=v1",
                "--untracked-files=all",
            ],
            capture_output=True,
            text=True,
            check=True,
        )
        status = status_proc.stdout.rstrip("\n")
    except (OSError, subprocess.CalledProcessError) as exc:
        raise ConfigurationError(f"worktree Git state cannot be proven: {exc}") from exc
    dirty = [line for line in status.splitlines() if line]
    if not expect_protected_production_stamps and not expect_pre_freeze_release_stamps:
        if dirty:
            raise ConfigurationError(
                f"worktree dirty at gate time: {dirty[:20]!r}"
            )
        return {
            "path": str(worktree),
            "head": head,
            "state": "clean",
            "porcelain": [],
            "numstat": [],
        }

    if expect_pre_freeze_release_stamps:
        expected_dirty = {
            f" M {PIN_TARGET_REL}",
            f" M {BUILD_IDENTITY_TARGET_REL}",
        }
        if len(dirty) != 2 or set(dirty) != expected_dirty:
            raise ConfigurationError(
                "pre-freeze release stamp mode requires exactly the two "
                f"protected modified paths, got {dirty!r}"
            )
        try:
            raw_numstat = _git(
                worktree,
                "diff",
                "--numstat",
                "--",
                PIN_TARGET_REL,
                BUILD_IDENTITY_TARGET_REL,
            )
        except (OSError, subprocess.CalledProcessError) as exc:
            raise ConfigurationError(
                f"pre-freeze release stamp numstat cannot be proven: {exc}"
            ) from exc
        rows = {
            tuple(line.split("\t"))
            for line in raw_numstat.splitlines()
            if line
        }
        expected_rows = {
            PIN_EXPECTED_NUMSTAT,
            PRE_FREEZE_IDENTITY_EXPECTED_NUMSTAT,
        }
        if rows != expected_rows:
            raise ConfigurationError(
                "pre-freeze release stamp numstat mismatch: "
                f"expected {sorted(expected_rows)!r}, got {sorted(rows)!r}"
            )
        return {
            "path": str(worktree),
            "head": head,
            "state": "pre-freeze-release-stamps",
            "porcelain": sorted(dirty),
            "numstat": sorted("\t".join(row) for row in rows),
        }

    expected_dirty = {
        f" M {PIN_TARGET_REL}",
        f" M {BUILD_IDENTITY_TARGET_REL}",
    }
    if len(dirty) != 2 or set(dirty) != expected_dirty:
        raise ConfigurationError(
            "protected production stamp mode requires exactly the two protected "
            f"modified paths, got {dirty!r}"
        )
    try:
        raw_numstat = _git(
            worktree,
            "diff",
            "--numstat",
            "--",
            PIN_TARGET_REL,
            BUILD_IDENTITY_TARGET_REL,
        )
    except (OSError, subprocess.CalledProcessError) as exc:
        raise ConfigurationError(
            f"protected production stamp numstat cannot be proven: {exc}"
        ) from exc
    rows = {
        tuple(line.split("\t"))
        for line in raw_numstat.splitlines()
        if line
    }
    expected_rows = {PIN_EXPECTED_NUMSTAT, IDENTITY_EXPECTED_NUMSTAT}
    if rows != expected_rows:
        raise ConfigurationError(
            "protected production stamp numstat mismatch: "
            f"expected {sorted(expected_rows)!r}, got {sorted(rows)!r}"
        )
    return {
        "path": str(worktree),
        "head": head,
        "state": "protected-production-stamps",
        "porcelain": sorted(dirty),
        "numstat": sorted("\t".join(row) for row in rows),
    }


def build_overlay(lib_src: Path, worktree: Path, scratch: Path,
                  log: list[str]) -> Path:
    """Copy the counted lib (never touched) and overlay tracked non-.py files
    from the pinned worktree as symlinks. Fail on collision or broken link."""
    lib = scratch / "lib"
    if lib.exists():
        shutil.rmtree(lib)
    shutil.copytree(lib_src, lib, symlinks=False)  # materialize stale links away
    # Scope: tracked non-.py files under metricguard/ ONLY (407 files — the
    # proven prior-driver overlay scope). A repo-wide ls-files walk pulls in
    # Reports/** which the lib never needs AND which contains tracked broken
    # symlinks (Obsidian hub links whose targets were archived) that fail the
    # follow-symlink existence check — the v5-r1 harness NO-GO.
    tracked = _git(worktree, "ls-files", "--", "metricguard").splitlines()
    non_py = [t for t in tracked if not t.endswith(".py")]
    linked = collisions = 0
    for rel in non_py:
        src = worktree / rel
        dst = lib / rel
        if not src.exists():          # tracked but absent (should not happen)
            raise RuntimeError(f"tracked file missing in worktree: {rel}")
        dst.parent.mkdir(parents=True, exist_ok=True)
        if dst.exists() or dst.is_symlink():
            dst.unlink()
            collisions += 1           # refreshed a stale copy/link, not fatal
        dst.symlink_to(src)
        linked += 1
    broken = [str(p) for p in lib.rglob("*")
              if p.is_symlink() and not p.exists()]
    if broken:
        raise RuntimeError(f"{len(broken)} broken symlinks in overlay: "
                           f"{broken[:5]}")
    log.append(f"overlay: {linked} non-.py files linked "
               f"({collisions} refreshed), 0 broken")
    return lib


def compare_pair(
    interp_json: Path,
    comp_json: Path,
    label: str,
    lines: list[str],
    semantic_drift,
    *,
    expected_rows: int | None = None,
    require_go_ssa: bool = False,
    expected_go_ssa: dict[str, int] | None = None,
    require_csharp_ssa: bool = False,
) -> bool:
    lines.append(f"=== {label} (source=INTERPRETED, artifact=COMPILED) ===")
    try:
        with open(interp_json, encoding="utf-8") as source_stream:
            b = json.load(source_stream)
        with open(comp_json, encoding="utf-8") as artifact_stream:
            a = json.load(artifact_stream)
    except (OSError, UnicodeError, json.JSONDecodeError) as exc:
        lines.append(f"INVALID scan envelope: {type(exc).__name__}: {exc}")
        lines.append(f"VERDICT {label}: DELTA")
        return False
    if not isinstance(b, dict) or not isinstance(a, dict):
        lines.append("INVALID scan envelope: top level must be an object")
        lines.append(f"VERDICT {label}: DELTA")
        return False
    bf, af = b.get("findings", []), a.get("findings", [])
    if (
        not isinstance(bf, list)
        or not isinstance(af, list)
        or any(not isinstance(row, dict) for row in [*bf, *af])
    ):
        lines.append("INVALID scan envelope: findings must be lists of objects")
        lines.append(f"VERDICT {label}: DELTA")
        return False
    be_value, ae_value = b.get("errors"), a.get("errors")
    be = be_value if isinstance(be_value, list) else []
    ae = ae_value if isinstance(ae_value, list) else []
    errors_empty = be_value == [] and ae_value == []
    lines.append(f"rows: interpreted={len(bf)} compiled={len(af)}  "
                 f"errors: interpreted={len(be)} compiled={len(ae)}")
    try:
        drifts = semantic_drift(bf, af, source_errors=be, artifact_errors=ae)
    except (AttributeError, KeyError, TypeError, ValueError) as exc:
        lines.append(f"INVALID semantic comparison: {type(exc).__name__}: {exc}")
        lines.append(f"VERDICT {label}: DELTA")
        return False
    lines.append(f"F6 semantic_drift: {len(drifts)} drift(s)")
    for d in drifts[:50]:
        lines.append(f"  DRIFT: {d}")
    cb = Counter(json.dumps(r, sort_keys=True) for r in bf)
    ca = Counter(json.dumps(r, sort_keys=True) for r in af)
    only_b, only_a = cb - ca, ca - cb
    strict = not only_b and not only_a
    if strict:
        lines.append("STRICT byte-level rows: IDENTICAL")
    else:
        lines.append(f"STRICT byte-level rows: {sum(only_b.values())} "
                     f"only-interpreted, {sum(only_a.values())} only-compiled")
        for row in list(only_b.elements())[:3] + list(only_a.elements())[:3]:
            r = json.loads(row)
            lines.append(f"  ROW {r.get('rule_id')} {r.get('file_path')}:"
                         f"{r.get('line_number')}")
    row_count_ok = expected_rows is None or (len(bf) == expected_rows == len(af))
    if expected_rows is not None:
        lines.append(
            f"PINNED row count: expected={expected_rows} "
            f"interpreted={len(bf)} compiled={len(af)} "
            f"{'MATCH' if row_count_ok else 'MISMATCH'}"
        )
    lines.append(
        "ENGINE errors: EMPTY" if errors_empty
        else "ENGINE errors: NONEMPTY_OR_INVALID"
    )
    go_health_ok = True
    if require_go_ssa:
        go_health_ok = _go_ssa_is_complete_and_healthy(
            b, expected=expected_go_ssa
        ) and _go_ssa_is_complete_and_healthy(a, expected=expected_go_ssa)
        lines.append(
            "GO SSA health: COMPLETE_HEALTHY_EXACT"
            if go_health_ok else "GO SSA health: INCOMPLETE_OR_DEGRADED"
        )
    csharp_health_ok = True
    csharp_multiset_ok = True
    if require_csharp_ssa:
        csharp_health_ok = _csharp_ssa_is_expected(b) and _csharp_ssa_is_expected(a)
        lines.append(
            "C# SSA health: EXPECTED_OFFLINE_ADHOC_EXACT"
            if csharp_health_ok else "C# SSA health: UNEXPECTED_OR_DEGRADED"
        )
        try:
            source_identity = _finding_multiset_identity(bf)
            artifact_identity = _finding_multiset_identity(af)
            csharp_multiset_ok = (
                source_identity == artifact_identity
                and source_identity["row_count"]
                == _PROMETHEUS_NET_FINDING_MULTISET_ROWS
                and source_identity["payload_size_bytes"]
                == _PROMETHEUS_NET_FINDING_MULTISET_BYTES
                and source_identity["sha256"]
                == _PROMETHEUS_NET_FINDING_MULTISET_SHA256
            )
        except (TypeError, ValueError) as exc:
            csharp_multiset_ok = False
            lines.append(f"C# canonical multiset: INVALID ({exc})")
        else:
            lines.append(
                f"C# canonical {_PROMETHEUS_NET_FINDING_MULTISET_ROWS}-row "
                "multiset (offline/adhoc pin): PINNED_MATCH"
                if csharp_multiset_ok
                else f"C# canonical {_PROMETHEUS_NET_FINDING_MULTISET_ROWS}-row "
                "multiset (offline/adhoc pin): MISMATCH"
            )
    ok = (
        not drifts
        and strict
        and row_count_ok
        and errors_empty
        and go_health_ok
        and csharp_health_ok
        and csharp_multiset_ok
    )
    lines.append(f"VERDICT {label}: {'ZERO-DELTA' if ok else 'DELTA'}")
    return ok


def _go_ssa_is_complete_and_healthy(
    document: dict,
    *,
    expected: dict[str, int] | None = None,
) -> bool:
    engines = document.get("ssa_engines")
    go = engines.get("go") if isinstance(engines, dict) else None
    if not isinstance(go, dict):
        return False
    discovered = go.get("modules_discovered")
    if isinstance(discovered, bool) or not isinstance(discovered, int) or discovered <= 0:
        return False
    exact_counts: dict[str, int] = {
        "modules_analyzed": discovered,
        "modules_completed": discovered,
        "modules_not_applicable": 0,
        "modules_with_errors": 0,
        "modules_skipped": 0,
        "modules_degraded": 0,
        "type_check_failures": 0,
        "type_check_errors": 0,
        "partial_syntax_recovered": 0,
        "type_error_production_packages": 0,
        "type_error_nonproduction_packages": 0,
        "type_error_constraint_excluded_packages": 0,
        "degraded_coverage_diagnostics": 0,
        "trace_timeouts": 0,
        "caller_fanout_incomplete": 0,
        "wrapper_proof_panics": 0,
    }
    if expected is not None:
        exact_counts.update(expected)
    if any(go.get(name) != expected for name, expected in exact_counts.items()):
        return False
    if go.get("health_status") != {"healthy": discovered}:
        return False
    statuses = go.get("analysis_status")
    if statuses != ["ok"]:
        return False
    prefilter = go.get("prefilter_fallback")
    if not isinstance(prefilter, dict) or prefilter.get("fallbacks") != 0:
        return False
    if prefilter.get("coverage_proofs") != 0 or prefilter.get("details") != []:
        return False
    return (
        isinstance(go.get("packages_loaded"), int)
        and go["packages_loaded"] > 0
        and isinstance(go.get("functions_indexed"), int)
        and go["functions_indexed"] > 0
        and go.get("timed_out_at_phase") is None
        and go.get("panic_recovered") is None
    )


def _csharp_ssa_is_expected(document: dict) -> bool:
    engines = document.get("ssa_engines")
    csharp = engines.get("csharp") if isinstance(engines, dict) else None
    if not isinstance(csharp, dict):
        return False
    if any(csharp.get(name) != expected for name, expected in _EXPECTED_CSHARP_SSA.items()):
        return False
    statuses = csharp.get("status_breakdown")
    if not isinstance(statuses, dict) or sum(statuses.values()) != 1:
        return False
    # Normal project-mode envelopes currently omit projects_discovered; the
    # exhaustive status_breakdown is its source-bound equivalent. Accept an
    # additive explicit counter only when it agrees with that exact total.
    discovered = csharp.get("projects_discovered", sum(statuses.values()))
    if discovered != 1:
        return False
    if csharp.get("confidence_breakdown") != {"HIGH": 1, "MEDIUM": 0, "LOW": 0}:
        return False
    # Measured offline/adhoc diagnostic shape (D-28/C1): exactly three
    # diagnostics — the offline-policy info, the offline_policy_adhoc
    # coverage warning over the full 242-file present-source set, and the
    # single-finding orphan-emission info.
    diagnostics = csharp.get("errors")
    if not isinstance(diagnostics, list) or len(diagnostics) != 3:
        return False
    info_messages = [
        diagnostic.get("message")
        for diagnostic in diagnostics
        if isinstance(diagnostic, dict) and diagnostic.get("level") == "info"
    ]
    warning_messages = [
        diagnostic.get("message")
        for diagnostic in diagnostics
        if isinstance(diagnostic, dict) and diagnostic.get("level") == "warning"
    ]
    if len(info_messages) != 2 or len(warning_messages) != 1:
        return False
    if not all(
        isinstance(message, str)
        for message in [*info_messages, *warning_messages]
    ):
        return False
    offline_policy = sum(
        "C# SSA offline policy active" in message for message in info_messages
    )
    orphan = sum(
        "C# SSA orphan emission: returned 1 finding(s)" in message
        for message in info_messages
    )
    degraded_warning = sum(
        "reason=offline_policy_adhoc" in message
        and "source_total=242" in message
        and "source_omitted=0" in message
        for message in warning_messages
    )
    if offline_policy != 1 or orphan != 1 or degraded_warning != 1:
        return False
    findings = document.get("findings")
    if not isinstance(findings, list):
        return False
    rule_counts = Counter(
        row.get("rule_id")
        for row in findings
        if isinstance(row, dict)
        and isinstance(row.get("rule_id"), str)
        and row["rule_id"].startswith("MG-CS-SSA-")
    )
    return rule_counts == Counter(_EXPECTED_CSHARP_SSA_RULE_COUNTS)


def _finding_multiset_identity(findings: list) -> dict[str, int | str]:
    """Canonical full-row multiset identity used by the pinned C# fixture.

    This deliberately projects no fields. Each complete finding is encoded as
    compact UTF-8 JSON with sorted object keys; encoded rows are sorted
    lexicographically and joined by LF with one mandatory final LF. There are
    no surrounding array brackets.
    """
    if not isinstance(findings, list) or not all(
        isinstance(row, dict) for row in findings
    ):
        raise TypeError("finding multiset must be a list of objects")
    rows = sorted(
        json.dumps(
            row,
            sort_keys=True,
            separators=(",", ":"),
            ensure_ascii=False,
        )
        for row in findings
    )
    payload = ("\n".join(rows) + "\n").encode("utf-8")
    return {
        "algorithm": "metricguard-full-finding-ndjson-multiset-v1",
        "row_count": len(rows),
        "payload_size_bytes": len(payload),
        "sha256": hashlib.sha256(payload).hexdigest(),
    }


def _scan_outcome_failure(
    label: str,
    side: str,
    returncode: int | str,
    output: Path,
    log: Path,
) -> str | None:
    if returncode != 0:
        return f"{label}/{side}: scan failed rc={returncode} (see {log.name})"
    if not output.exists():
        return f"{label}/{side}: no output written (rc={returncode}, see {log.name})"
    return None


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser("f0_fixture_gate")
    ap.add_argument("--lib", default=os.environ.get("MG_F0_LIB"),
                    help="compiled F0 lib dir (default: $MG_F0_LIB)")
    ap.add_argument(
        "--worktree",
        default=os.environ.get("MG_F0_WORKTREE", str(CHECKOUT_ROOT)),
        help="pinned worktree (default: script checkout or $MG_F0_WORKTREE)",
    )
    ap.add_argument(
        "--fixture-repo-root",
        default=os.environ.get("MG_F0_FIXTURE_REPO_ROOT"),
        help="required root containing the six pre-staged clones",
    )
    ap.add_argument(
        "--fixture-manifest",
        default=os.environ.get("MG_F0_FIXTURE_MANIFEST"),
        help="tracked exact-commit manifest (default: <worktree>/factory/f0-fixture-repos.json)",
    )
    ap.add_argument(
        "--python-executable",
        default=os.environ.get("MG_F0_PYTHON_EXECUTABLE", sys.executable),
    )
    ap.add_argument(
        "--expect-python-version",
        default=os.environ.get("MG_F0_EXPECT_PYTHON_VERSION", DEFAULT_PYTHON_VERSION),
    )
    ap.add_argument(
        "--native-target",
        choices=tuple(sorted(SUPPORTED_PLATFORM_TARGETS)),
        default=os.environ.get("MG_F0_NATIVE_TARGET"),
        help="caller-bound native target for Go/C# helpers and the Go tool",
    )
    ap.add_argument(
        "--go-executable",
        default=os.environ.get("MG_F0_GO_EXECUTABLE"),
    )
    ap.add_argument(
        "--expect-go-executable-sha256",
        default=os.environ.get("MG_F0_EXPECT_GO_EXECUTABLE_SHA256"),
    )
    ap.add_argument(
        "--expect-go-version",
        default=os.environ.get("MG_F0_EXPECT_GO_VERSION"),
        help="exact output of the bound `go version` command",
    )
    ap.add_argument(
        "--go-ssa-binary",
        default=(
            os.environ.get("MG_F0_GO_SSA_BINARY")
            or os.environ.get("MG_GO_SSA_BINARY")
        ),
    )
    ap.add_argument(
        "--expect-go-ssa-sha256",
        default=os.environ.get("MG_F0_EXPECT_GO_SSA_SHA256"),
    )
    ap.add_argument(
        "--go-mod-cache",
        default=os.environ.get("MG_F0_GO_MOD_CACHE"),
    )
    ap.add_argument(
        "--expect-go-mod-cache-tree-sha256",
        default=os.environ.get("MG_F0_EXPECT_GO_MOD_CACHE_TREE_SHA256"),
    )
    ap.add_argument(
        "--cs-ssa-binary",
        default=(
            os.environ.get("MG_F0_CS_SSA_BINARY")
            or os.environ.get("MG_CS_SSA_BINARY")
        ),
    )
    ap.add_argument(
        "--expect-cs-ssa-sha256",
        default=os.environ.get("MG_F0_EXPECT_CS_SSA_SHA256"),
    )
    ap.add_argument(
        "--ca-bundle",
        default=(
            os.environ.get("MG_F0_CA_BUNDLE")
            or os.environ.get("SSL_CERT_FILE")
        ),
        help="PEM CA bundle (default: env override or selected Python runtime default)",
    )
    ap.add_argument(
        "--expect-protected-production-stamps",
        action="store_true",
        help=(
            "accept only the counted runner's exact two protected source stamps "
            "(3/3 rulepack.py and 5/5 _build_info.py); all other dirt still fails"
        ),
    )
    ap.add_argument(
        "--expect-pre-freeze-release-stamps",
        action="store_true",
        default=os.environ.get("MG_F0_EXPECT_PRE_FREEZE_RELEASE_STAMPS") == "1",
        help=(
            "accept only the D-30 pre-freeze release stamp window "
            "(3/3 rulepack.py and 3/3 _build_info.py — lock-derived sentinels "
            "stay dev anchors); mutually exclusive with the production mode. "
            "Also enabled by MG_F0_EXPECT_PRE_FREEZE_RELEASE_STAMPS=1 (the "
            "counted runner exports it for its opaque --fixture-scan-cmd)."
        ),
    )
    ap.add_argument(
        "--license-jwt-file",
        default=os.environ.get("MG_F0_LICENSE_JWT_FILE"),
        help=(
            "license JWT provisioned into every scan's PRIVATE home "
            "($HOME/.metricguard/license.jwt, 0600). Production-stamped "
            "engines refuse MG_FORCE_ENTERPRISE, so pinned-tier gate runs "
            "need a real signed license the scans can see despite the "
            "gate's HOME isolation. The file's sha256 is recorded in the "
            "gate report; its contents are never logged. Also via "
            "MG_F0_LICENSE_JWT_FILE (for the counted runner's opaque "
            "--fixture-scan-cmd path)."
        ),
    )
    ap.add_argument("--evidence-dir", required=True)
    ap.add_argument("--scratch", default=None,
                    help="scratch dir; MUST live under an allowlisted "
                         "absolute-output root — the scanner's --output "
                         "check (METRICGUARD_ALLOW_ABSOLUTE_OUTPUT=1) only "
                         "permits $TMPDIR//tmp//var/tmp/CI roots, NOT the "
                         "repo tree (default: platform temporary directory)")
    ap.add_argument("--budget-min", type=float, default=50.0,
                    help="hard wall budget; must be < the runner's 60-min "
                         "hook timeout so postflights and reporting always run")
    ap.add_argument("--workers", default="10")
    a = ap.parse_args(argv)
    if not a.lib:
        print("no --lib and no MG_F0_LIB", file=sys.stderr)
        return 2

    try:
        if not 0 < a.budget_min < 60:
            raise ConfigurationError("--budget-min must be greater than 0 and less than 60")
        if a.workers != "10":
            raise ConfigurationError("--workers must be exactly 10 for the counted gate")
        runtime = _resolve_runtime_inputs(a)
        lib_src = _require_directory(a.lib, "compiled F0 lib")
        ev = _path_from_cli(a.evidence_dir, "evidence directory").resolve()
        ev.mkdir(parents=True, exist_ok=True)
        if not ev.is_dir():
            raise ConfigurationError(f"evidence directory is not a directory: {ev}")
    except (ConfigurationError, OSError) as exc:
        print(f"fixture-gate configuration error: {exc}", file=sys.stderr)
        return 2

    t_start = time.monotonic()
    wt = runtime.worktree
    auto_scratch = a.scratch is None
    try:
        if auto_scratch:
            scratch = Path(tempfile.mkdtemp(prefix="mg-f0-fixture-gate-")).resolve()
        else:
            scratch = _path_from_cli(a.scratch, "scratch directory").resolve()
            scratch.mkdir(parents=True, exist_ok=True)
            if not scratch.is_dir():
                raise ConfigurationError(f"scratch path is not a directory: {scratch}")
    except (ConfigurationError, OSError) as exc:
        print(f"fixture-gate configuration error: {exc}", file=sys.stderr)
        return 2
    report: list[str] = ["# F0 WIDENED COMPILED-FIXTURE GATE", ""]
    failures: list[str] = []
    preflight: dict[str, object] = {
        "compiled_lib": str(lib_src),
        "fixture_root": str(runtime.fixture_root),
        "fixture_manifest": str(runtime.manifest),
        "fixture_manifest_sha256": _sha256(runtime.manifest),
        "python_executable": str(runtime.python),
        "python_version": runtime.python_version,
        "native_target": runtime.native_target_name,
        "go_executable": str(runtime.go),
        "go_executable_sha256": runtime.go_sha256,
        "go_version": runtime.go_version,
        "go_ssa_binary": str(runtime.go_ssa),
        "go_ssa_sha256": runtime.go_ssa_sha256,
        "go_mod_cache": {
            "path": str(runtime.go_mod_cache),
            "algorithm": GO_MOD_CACHE_TREE_ALGORITHM,
            "tree_sha256": runtime.go_mod_cache_tree_sha256,
            "file_count": runtime.go_mod_cache_file_count,
            "size_bytes": runtime.go_mod_cache_size_bytes,
        },
        "go_environment_policy": {
            "GOMODCACHE": str(runtime.go_mod_cache),
            "GOPROXY": "off",
            "GOSUMDB": "off",
            "GOTOOLCHAIN": "local",
            "GOENV": "off",
            "GOWORK": "off",
            "GOCACHE": "fresh-private-per-side",
            "GOPATH": "fresh-private-per-side",
        },
        "cs_ssa_binary": str(runtime.cs_ssa),
        "cs_ssa_sha256": runtime.cs_ssa_sha256,
        "ca_bundle": str(runtime.ca_bundle),
        "ca_bundle_sha256": _sha256(runtime.ca_bundle),
        "fixture_repositories": [],
    }
    postflight: dict[str, object] = {}

    def bail(reason: str) -> int:
        """Write the structured report even on an early failure — an opaque
        traceback in the hook's output_tail is not acceptable evidence."""
        failures.append(reason)
        report.append("")
        report.append("## GATE VERDICT: **FAIL**")
        for f in failures:
            report.append(f"- FAIL: {f}")
        (ev / "FIXTURE_GATE_REPORT.md").write_text("\n".join(report) + "\n")
        (ev / "FIXTURE_GATE_RESULTS.json").write_text(
            json.dumps({
                "verdict": "FAIL",
                "failures": failures,
                "preflight": preflight,
                "postflight": postflight,
            }, indent=1))
        print("\n".join(report[-8:]))
        if auto_scratch:
            shutil.rmtree(scratch, ignore_errors=True)
        return 1

    try:
        worktree_preflight = _worktree_state(
            wt,
            expect_protected_production_stamps=a.expect_protected_production_stamps,
            expect_pre_freeze_release_stamps=a.expect_pre_freeze_release_stamps,
        )
    except ConfigurationError as exc:
        return bail(str(exc))
    wt_head = str(worktree_preflight["head"])
    report.append(
        f"- worktree: `{wt}` @ `{wt_head}` "
        f"state `{worktree_preflight['state']}`"
    )
    preflight["worktree"] = worktree_preflight
    report.extend([
        f"- compiled lib source: `{lib_src}`",
        f"- fixture root: `{runtime.fixture_root}`",
        f"- fixture manifest: `{runtime.manifest}` sha256 `{_sha256(runtime.manifest)}`",
        f"- Python: `{runtime.python}` version `{runtime.python_version}`",
        f"- native target: `{runtime.native_target_name}`",
        f"- Go tool: `{runtime.go}` sha256 `{runtime.go_sha256}` "
        f"version `{runtime.go_version}`",
        f"- Go SSA (both sides): `{runtime.go_ssa}` sha256 `{runtime.go_ssa_sha256}`",
        f"- Go module cache: `{runtime.go_mod_cache}` "
        f"{GO_MOD_CACHE_TREE_ALGORITHM} `{runtime.go_mod_cache_tree_sha256}`",
        f"- C# SSA (both sides): `{runtime.cs_ssa}` sha256 `{runtime.cs_ssa_sha256}`",
        f"- CA bundle: `{runtime.ca_bundle}` sha256 `{_sha256(runtime.ca_bundle)}`",
    ])
    try:
        fixture_paths = _preflight_fixture_repositories(
            runtime.fixture_root, runtime.repositories
        )
    except ConfigurationError as exc:
        return bail(str(exc))
    preflight["fixture_repositories"] = [
        {
            "label": fixture.label,
            "path": str(fixture_paths[fixture.label]),
            "head": fixture.commit,
            "clean": True,
            "language": fixture.language,
            "expected_rows": fixture.expected_rows,
        }
        for fixture in runtime.repositories
    ]

    # ---- scratch assets -------------------------------------------------- #
    try:
        lib = build_overlay(lib_src, wt, scratch, report)
    except (shutil.Error, OSError, RuntimeError,
            subprocess.CalledProcessError) as exc:
        return bail(f"overlay construction failed: {exc}")
    boot = scratch / "boot"
    boot.mkdir(exist_ok=True)
    (boot / "sitecustomize.py").write_text(SITECUSTOMIZE)
    probe_py = scratch / "probe_import_isolation.py"
    probe_py.write_text(PROBE)
    out = scratch / "out"
    out.mkdir(exist_ok=True)

    env_base = _scanner_base_environment(runtime)
    try:
        effective_go = _validate_effective_go_binding(
            runtime.go,
            runtime.go_sha256,
            runtime.go_version,
            runtime.native_target,
            env_base,
        )
    except ConfigurationError as exc:
        return bail(str(exc))
    preflight["effective_go"] = effective_go
    report.append(
        f"- effective scan Go: `{effective_go['resolved_path']}` "
        f"GOROOT `{effective_go['goroot']}`"
    )

    def side_env(side: str) -> dict[str, str]:
        e = dict(env_base)
        root = lib if side == "compiled" else wt
        e["PYTHONPATH"] = f"{boot}:{root}"
        return e

    # ---- import-isolation probes (parent + spawn child, both sides) ------ #
    for side, root in (("compiled", lib), ("interpreted", wt)):
        p = subprocess.run(
            [str(runtime.python), str(probe_py), str(root), side],
            env=side_env(side), capture_output=True, text=True, timeout=300,
        )
        (ev / f"probe_{side}.txt").write_text(p.stdout + p.stderr)
        if p.returncode != 0 or "PROBE_ALL_OK" not in p.stdout:
            failures.append(f"import-isolation probe FAILED ({side})")
        report.append(f"- probe {side}: "
                      f"{'PROBE_ALL_OK' if p.returncode == 0 else 'FAILED'}")

    # ---- serial scans over per-side disposable exact-index exports ------- #
    export_root = scratch / "fixture-exports"
    scan_state_root = scratch / "scan-state"
    export_root.mkdir(mode=0o700)
    scan_state_root.mkdir(mode=0o700)
    license_material = _load_license_jwt_input(a.license_jwt_file)
    if license_material is not None:
        report.append(
            "- scan-home license JWT provisioned into each private HOME "
            f"(sha256 `{license_material[1]}`)"
        )
    results: dict[str, dict] = {}
    budget_hit = False
    for fixture in runtime.repositories:
        if budget_hit:
            break
        label = fixture.label
        repo = fixture_paths[label]
        results[label] = {
            "pin": fixture.commit,
            "canonical_repo_clean": True,
            "lang": fixture.language,
            "relative_path": fixture.relative_path,
            "expected_rows": fixture.expected_rows,
        }
        report.append(
            f"- {label} ({fixture.language}): `{fixture.relative_path}` "
            f"@ `{fixture.commit[:12]}` clean"
        )
        exports: dict[str, Path] = {}
        starts: dict[str, dict[str, int | str]] = {}
        try:
            for side in ("compiled", "interpreted"):
                export = _materialize_fixture_export(
                    repo,
                    # Keep the scan-root basename equal to the canonical repo
                    # label: Finding identity includes scan_root_name when no
                    # remote URL is available. Side belongs in the parent.
                    export_root / side / label,
                )
                exports[side] = export
                starts[side] = _fixture_export_identity(export)
            if starts["compiled"] != starts["interpreted"]:
                failures.append(
                    f"{label}: disposable compiled/interpreted exports differ at start"
                )
                continue
            results[label]["export_start_identity"] = starts["compiled"]

            for side in ("compiled", "interpreted"):
                # Per-scan timeout = REMAINING budget, so total wall can never
                # exceed budget_min (< the runner's 60-min hook SIGKILL).
                remaining = a.budget_min * 60 - (time.monotonic() - t_start)
                if remaining < 30:
                    failures.append(f"BUDGET EXCEEDED before {label}/{side}")
                    budget_hit = True
                    break
                side_state = scan_state_root / label / side
                go_cache = side_state / "go-build-cache"
                go_path = side_state / "go-path"
                scan_home = side_state / "home"
                xdg_cache = scan_home / ".cache"
                for directory in (go_cache, go_path, scan_home, xdg_cache):
                    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
                _provision_scan_home_license(scan_home, license_material)
                scan_env = side_env(side)
                scan_env.update(
                    {
                        "GOCACHE": str(go_cache),
                        "GOPATH": str(go_path),
                        "HOME": str(scan_home),
                        "XDG_CACHE_HOME": str(xdg_cache),
                    }
                )
                # D-27 (Yossi ruling 2026-07-23, as amended): the Go SSA scan
                # runs `go` inside the tree under analysis, which writes
                # missing sums into that tree's go.sum — so the export
                # integrity check was unsatisfiable for Go fixtures.
                # GOFLAGS=-mod=readonly is NOT a fix: go_scanner.py discards
                # ambient GOFLAGS and asserts -mod=mod in offline mode, so the
                # env var never reaches the scan. Gate-side fix with zero
                # engine change: Go fixtures scan a DISPOSABLE COPY of the
                # export (same basename — Finding identity includes
                # scan_root_name), the copy is discarded with the side state,
                # and the integrity snapshot stays on the ORIGINAL export,
                # which nothing may touch.
                scan_root = exports[side]
                if fixture.language == "go":
                    scan_copy_parent = side_state / "scan-copy"
                    scan_copy_parent.mkdir(mode=0o700, parents=True, exist_ok=True)
                    scan_root = scan_copy_parent / exports[side].name
                    shutil.copytree(exports[side], scan_root, symlinks=True)
                out_json = out / f"{label}_{side}.json"
                log = out / f"{label}_{side}.log"
                t0 = time.monotonic()
                try:
                    with open(log, "w") as lf:
                        proc = subprocess.run(
                            [
                                str(runtime.python),
                                "-c",
                                _SCAN_BOOTSTRAP,
                                "scan",
                                str(scan_root),
                                "--workers",
                                a.workers,
                                "--format",
                                "json",
                                "--output",
                                str(out_json),
                            ],
                            cwd=str(lib if side == "compiled" else wt),
                            env=scan_env,
                            stderr=lf,
                            stdout=lf,
                            timeout=remaining,
                        )
                    rc: int | str = proc.returncode
                except subprocess.TimeoutExpired:
                    rc = "TIMEOUT"
                wall = time.monotonic() - t0
                side_result: dict[str, object] = {
                    "rc": rc,
                    "wall_s": round(wall, 1),
                    "fixture_export": str(exports[side]),
                    "scanned_tree": str(scan_root),
                    "disposable_scan_copy": scan_root != exports[side],
                    "fixture_export_start": starts[side],
                    "go_build_cache_fresh": True,
                    "go_path_private": True,
                    "home_private": True,
                    "go_environment": {
                        "GOMODCACHE": scan_env["GOMODCACHE"],
                        "GOPROXY": scan_env["GOPROXY"],
                        "GOSUMDB": scan_env["GOSUMDB"],
                        "GOTOOLCHAIN": scan_env["GOTOOLCHAIN"],
                        "GOENV": scan_env["GOENV"],
                        "GOWORK": scan_env["GOWORK"],
                        "GOCACHE": scan_env["GOCACHE"],
                        "GOPATH": scan_env["GOPATH"],
                    },
                }
                try:
                    end_identity = _fixture_export_identity(exports[side])
                    unchanged = end_identity == starts[side]
                    side_result["fixture_export_end"] = end_identity
                    side_result["fixture_export_unchanged"] = unchanged
                    if not unchanged:
                        failures.append(f"{label}/{side}: fixture export mutated")
                except (ConfigurationError, OSError) as exc:
                    side_result["fixture_export_unchanged"] = False
                    side_result["fixture_export_postflight_error"] = str(exc)
                    failures.append(
                        f"{label}/{side}: fixture export postflight failed: {exc}"
                    )
                results[label][side] = side_result
                report.append(
                    f"    {side}: rc={rc} wall={wall:.0f}s "
                    f"export_unchanged={side_result['fixture_export_unchanged']}"
                )
                outcome_failure = _scan_outcome_failure(
                    label, side, rc, out_json, log
                )
                if outcome_failure is not None:
                    failures.append(outcome_failure)
        except (ConfigurationError, OSError) as exc:
            failures.append(f"{label}: disposable fixture export failed: {exc}")
        finally:
            for side in ("compiled", "interpreted"):
                shutil.rmtree(export_root / side / label, ignore_errors=True)
            shutil.rmtree(scan_state_root / label, ignore_errors=True)

    try:
        postflight_paths = _preflight_fixture_repositories(
            runtime.fixture_root, runtime.repositories
        )
        postflight["fixture_repositories"] = {
            fixture.label: {
                "path": str(postflight_paths[fixture.label]),
                "head": fixture.commit,
                "clean": True,
            }
            for fixture in runtime.repositories
        }
        if postflight_paths != fixture_paths:
            failures.append("fixture repository paths changed during the gate")
    except ConfigurationError as exc:
        failures.append(f"fixture postflight failed: {exc}")

    try:
        cache_postflight = _go_mod_cache_identity(runtime.go_mod_cache)
        postflight["go_mod_cache"] = {
            "path": str(runtime.go_mod_cache),
            **cache_postflight,
        }
        expected_cache_identity = {
            "algorithm": GO_MOD_CACHE_TREE_ALGORITHM,
            "tree_sha256": runtime.go_mod_cache_tree_sha256,
            "file_count": runtime.go_mod_cache_file_count,
            "size_bytes": runtime.go_mod_cache_size_bytes,
        }
        if cache_postflight != expected_cache_identity:
            failures.append("Go module cache changed during fixture scans")
    except (ConfigurationError, OSError) as exc:
        failures.append(f"Go module cache postflight failed: {exc}")

    try:
        worktree_postflight = _worktree_state(
            wt,
            expect_protected_production_stamps=a.expect_protected_production_stamps,
            expect_pre_freeze_release_stamps=a.expect_pre_freeze_release_stamps,
        )
        postflight["worktree"] = worktree_postflight
        if worktree_postflight != worktree_preflight:
            failures.append("worktree state changed during the fixture gate")
    except ConfigurationError as exc:
        failures.append(f"worktree postflight failed: {exc}")

    # ---- raw-evidence copy (scan logs + gzipped envelopes) ---------------- #
    raw_ev = ev / "raw"
    raw_ev.mkdir(exist_ok=True)
    for f in sorted(out.glob("*")):
        if f.suffix == ".json":
            with open(f, "rb") as src, gzip.open(raw_ev / (f.name + ".gz"), "wb") as dst:
                shutil.copyfileobj(src, dst)
        else:
            shutil.copy2(f, raw_ev / f.name)

    # ---- comparisons ----------------------------------------------------- #
    # Comparator imported from the PINNED WORKTREE (not the main checkout,
    # which may be mid-edit during the multi-hour counted run).
    sys.path.insert(0, str(wt))
    from scripts.factory.equivalence.compare import semantic_drift
    report.append("")
    for fixture in runtime.repositories:
        label = fixture.label
        ij = out / f"{label}_interpreted.json"
        cj = out / f"{label}_compiled.json"
        if not (ij.exists() and cj.exists()):
            if not any(label in f for f in failures):
                failures.append(f"{label}: missing scan output, no comparison")
            continue
        if not compare_pair(
            ij,
            cj,
            label,
            report,
            semantic_drift,
            expected_rows=fixture.expected_rows,
            require_go_ssa=fixture.language == "go",
            expected_go_ssa=_EXPECTED_GO_SSA.get(label),
            require_csharp_ssa=label == "prometheus-net",
        ):
            failures.append(f"{label}: DELTA (see report)")

    verdict = "ZERO-DELTA (all repos)" if not failures else "FAIL"
    report.append("")
    report.append(f"## GATE VERDICT: **{verdict}**")
    for f in failures:
        report.append(f"- FAIL: {f}")
    report.append(f"\n- total wall: {(time.monotonic() - t_start) / 60:.1f} min")
    (ev / "FIXTURE_GATE_REPORT.md").write_text("\n".join(report) + "\n")
    (ev / "FIXTURE_GATE_RESULTS.json").write_text(
        json.dumps({
            "verdict": verdict,
            "failures": failures,
            "preflight": preflight,
            "postflight": postflight,
            "results": results,
        }, indent=1))
    print("\n".join(report[-12:]))
    if auto_scratch:
        shutil.rmtree(scratch, ignore_errors=True)
    return 0 if not failures else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
