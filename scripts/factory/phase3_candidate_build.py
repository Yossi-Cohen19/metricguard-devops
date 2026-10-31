#!/usr/bin/env python3
"""Fail-closed assembly and designation for the private Phase 3 candidate.

This command is intentionally *not* a publisher.  It joins an externally
frozen ``ARTIFACT_INPUT_LOCK`` to independently produced post-lock F0/helper
receipts, drives the existing protected-wheel assembler, canonicalizes OCI
archives, runs release gates, and designates a candidate only after replicas A
and B are byte-identical for all six targets.

The pre-freeze F0 report and helper binaries inside the input lock are evidence
inputs.  They are never packaged.  A counted build must supply fresh post-lock
production output and helper receipts for its own target and replica.
"""

from __future__ import annotations

import argparse
import errno
import gzip
import hashlib
import json
import os
import re
import stat
import subprocess
import sys
import tarfile
import tempfile
import tomllib
from collections import Counter
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, replace
from pathlib import Path, PurePosixPath
from typing import Any, BinaryIO, NoReturn

if __package__:
    from . import leak_scan
    from .artifact_input_lock import (
        ArtifactInputLockError,
        verify_counted_builder_lock,
        verify_lock,
    )
    from .compile_policy import load_compile_policy
    from .native_artifact_identity import (
        SUPPORTED_PLATFORM_TARGETS,
        NativeArtifactError,
        inspect_native_artifact,
    )
    from .offline_dependency_bundle import (
        SUPPORTED_CONSUMERS,
        BundleIdentity,
        BundleManifest,
        NamedTreeIdentity,
        OfflineBundleError,
        RunnerAttestation,
        TreeIdentity,
        bundle_identity,
        compute_tree_identity,
        load_bundle_manifest,
        load_runner_attestation,
        verify_and_extract_bundle,
    )
else:
    # Direct ``python scripts/factory/phase3_candidate_build.py`` on a bare
    # runner: sys.path[0] is scripts/factory, so the source-tree
    # ``metricguard`` package (needed by leak_scan's rulepack reader) is
    # invisible unless the repository root is added explicitly. The import
    # chain is stdlib-only, so the bare python-runtime suffices.
    _REPO_ROOT = str(Path(__file__).resolve().parents[2])
    if _REPO_ROOT not in sys.path:
        sys.path.insert(0, _REPO_ROOT)
    import leak_scan
    from artifact_input_lock import (  # type: ignore[no-redef]
        ArtifactInputLockError,
        verify_counted_builder_lock,
        verify_lock,
    )
    from compile_policy import load_compile_policy
    from native_artifact_identity import (  # type: ignore[no-redef]
        SUPPORTED_PLATFORM_TARGETS,
        NativeArtifactError,
        inspect_native_artifact,
    )
    from offline_dependency_bundle import (  # type: ignore[no-redef]
        SUPPORTED_CONSUMERS,
        BundleIdentity,
        BundleManifest,
        NamedTreeIdentity,
        OfflineBundleError,
        RunnerAttestation,
        TreeIdentity,
        bundle_identity,
        compute_tree_identity,
        load_bundle_manifest,
        load_runner_attestation,
        verify_and_extract_bundle,
    )


REPO_ROOT = Path(__file__).absolute().parents[2]
SCHEMA_VERSION = 1
REPLICAS = ("a", "b")
TARGETS = (
    "wheel-manylinux_2_28_x86_64",
    "wheel-manylinux_2_28_aarch64",
    "wheel-macosx_14_0_arm64",
    "wheel-macosx_15_0_x86_64",
    "oci-linux-amd64",
    "oci-linux-arm64",
)
WHEEL_PLATFORMS = {
    "wheel-manylinux_2_28_x86_64": "manylinux_2_28_x86_64",
    "wheel-manylinux_2_28_aarch64": "manylinux_2_28_aarch64",
    "wheel-macosx_14_0_arm64": "macosx_14_0_arm64",
    "wheel-macosx_15_0_x86_64": "macosx_15_0_x86_64",
}
OCI_PLATFORMS = {
    "oci-linux-amd64": ("linux/amd64", "amd64"),
    "oci-linux-arm64": ("linux/arm64", "arm64"),
}
OCI_WHEEL_TARGETS = {
    "oci-linux-amd64": "wheel-manylinux_2_28_x86_64",
    "oci-linux-arm64": "wheel-manylinux_2_28_aarch64",
}
HELPERS = ("go_ssa", "csharp_ssa", "java_ssa", "typescript_ssa")
NATIVE_HELPERS = frozenset({"go_ssa", "csharp_ssa"})
HELPER_BASENAMES = {
    "go_ssa": "mg-go-ssa",
    "csharp_ssa": "mg-cs-ssa",
    "java_ssa": "mg-java-ssa.jar",
    "typescript_ssa": "mg-ts-taint.js",
}
HELPER_OUTPUT_RECEIPT_BASENAME = "post-lock-helper-output-receipt.json"
OFFLINE_INPUT_RECEIPT_BASENAME = "offline-input-receipt.json"
PROTECTED_TOOL_ROOT = Path("/opt/metricguard/phase3/toolchains")
PROTECTED_DEPENDENCY_ARCHIVE_ROOT = Path("/opt/metricguard/phase3/dependency-bundles")
PROTECTED_RUNNER_ATTESTATION = Path("/etc/metricguard/phase3/runner-attestation.json")
PROTECTED_EGRESS_POLICY = Path("/etc/metricguard/phase3/egress-policy.json")
PROTECTED_WHEELHOUSE_ROOT = Path("/opt/metricguard/phase3/wheelhouse")
PROTECTED_FIXTURE_ROOT = Path("/opt/metricguard/phase3/fixtures")
PROTECTED_BUNDLE_ARCHIVE_BASENAME = "bundle.tar"
PROTECTED_BUNDLE_TREE_BASENAME = "tree"
RUNNER_ATTESTATION_BASENAME = "runner-attestation.json"
_F0_INTERPRETER_TREE_NAMES = frozenset({"python-3.11", "python-3.12", "python-3.13"})
_TOOL_EXECUTABLE_RELPATHS = {
    "abi3audit": "bin/abi3audit",
    "docker": "bin/docker",
    "docker-buildx": "bin/docker-buildx",
    # D-37 eleventh seam (Yossi Option A, 2026-07-26): the dotnet tree is staged
    # as `dotnet/bin/dotnet` (a relocatable POSIX-shell wrapper) + the real root
    # under `dotnet/libexec/{dotnet,sdk,shared}`. The C# helper build derives
    # `DOTNET_ROOT = <dotnet>.parent` and `sdk = <dotnet>.parent/sdk`
    # (build_post_lock_helper._csharp_build), which only resolve when the tool
    # path is the real `libexec/dotnet` (proven on the runner: restore
    # --locked-mode + publish both rc=0 -> mg-cs-ssa built). `bin/dotnet` would
    # give `bin/sdk` (absent) -> "locked .NET SDK root is unavailable". This is
    # the only tool whose executable is not directly under its `bin/`.
    "dotnet": "libexec/dotnet",
    "go": "bin/go",
    "java-runtime": "bin/java",
    "maven": "bin/mvn",
    "node-runtime": "bin/node",
    "python-runtime": "bin/python3",
    "semgrep": "bin/semgrep",
    "skopeo": "bin/skopeo",
    "syft": "bin/syft",
}
_HELPER_DEPENDENCY_CONSUMERS = {
    "go_ssa": "go-modcache",
    "csharp_ssa": "csharp-nuget-feed",
    "java_ssa": "java-maven-repository",
    "typescript_ssa": "typescript-node-modules",
}
_CONSUMER_OUTPUT_DIRECTORIES = {
    "go-modcache": "go-modcache",
    "csharp-nuget-feed": "nuget-feed",
    "java-maven-repository": "maven-repository",
    "typescript-node-modules": "typescript-node-modules",
}
_DEPENDENCY_SOURCE_BINDINGS = {
    "go-modcache": {
        "source_go_mod": "metricguard/scanners/deep_scan/go/analyzer/go.mod",
        "source_go_sum": "metricguard/scanners/deep_scan/go/analyzer/go.sum",
    },
    "csharp-nuget-feed": {
        "source_project": "metricguard/scanners/deep_scan/csharp/MgCsSsa.csproj",
    },
    "java-maven-repository": {
        "source_project": "metricguard/scanners/deep_scan/java/pom.xml",
    },
    "typescript-node-modules": {
        "source_package": "metricguard/scanners/deep_scan/typescript/package.json",
        "source_lock": "metricguard/scanners/deep_scan/typescript/package-lock.json",
    },
}
def _expected_source_identity_fields(consumer: str) -> set[str]:
    """The exact `source_*` provenance keys a consumer's manifest must carry."""
    return {
        f"{source_kind}_{suffix}"
        for source_kind in _DEPENDENCY_SOURCE_BINDINGS[consumer]
        for suffix in ("path", "sha256")
    }


def _observed_source_identity_fields(provenance: Mapping[str, Any]) -> set[str]:
    """Source-identity keys of a manifest's provenance.

    `source_date_epoch` is P3-RP-005's deterministic-archive timestamp,
    stamped into every manifest's provenance by the producer.  It shares the
    `source_` prefix but is a reproducibility field, not a source-identity
    binding — including it here made the exact-set acceptance unsatisfiable
    for EVERY producible manifest (producer and consumer were authored apart
    and never co-executed).  Exported as a named function so the producer's
    tests exercise the REAL consumer logic instead of a hand-mirrored copy.
    """
    return {
        key
        for key in provenance
        if key.startswith("source_") and key != "source_date_epoch"
    }


_DEPENDENCY_CLOSURE_POLICIES = {
    "go-modcache": "go-mod-download-all-locked-sums",
    "csharp-nuget-feed": "dotnet-locked-restore-self-contained-rid",
    "java-maven-repository": "maven-empty-repository-offline-package",
    "typescript-node-modules": "npm-ci-ignore-scripts-lockfile-complete",
}
_HELPER_TOOL_ENVIRONMENTS = {
    "go_ssa": {"MG_PHASE3_GO_EXECUTABLE": "go"},
    "csharp_ssa": {"MG_PHASE3_DOTNET_EXECUTABLE": "dotnet"},
    "java_ssa": {
        "MG_PHASE3_MAVEN_EXECUTABLE": "maven",
        "MG_PHASE3_JAVA_EXECUTABLE": "java-runtime",
    },
    "typescript_ssa": {"MG_PHASE3_NODE_EXECUTABLE": "node-runtime"},
}
_HELPER_DEPENDENCY_ENVIRONMENTS = {
    "go_ssa": "MG_PHASE3_GO_MODCACHE",
    "csharp_ssa": "MG_PHASE3_NUGET_FEED",
    "java_ssa": "MG_PHASE3_MAVEN_REPOSITORY",
    "typescript_ssa": "MG_PHASE3_TYPESCRIPT_NODE_MODULES",
}
_PLATFORM_TOKENS = {
    ("linux", "x86_64"): "linux/amd64",
    ("linux", "arm64"): "linux/arm64",
    ("macos", "x86_64"): "darwin/amd64",
    ("macos", "arm64"): "darwin/arm64",
}
_PLATFORM_ALLOWED_TARGETS = {
    "linux/amd64": ("oci-linux-amd64", "wheel-manylinux_2_28_x86_64"),
    "linux/arm64": ("oci-linux-arm64", "wheel-manylinux_2_28_aarch64"),
    "darwin/amd64": ("wheel-macosx_15_0_x86_64",),
    "darwin/arm64": ("wheel-macosx_14_0_arm64",),
}
CANDIDATE_PIPELINE_PATHS = {
    "artifact_input_lock": "scripts/factory/artifact_input_lock.py",
    "build_identity_target": "metricguard/core/_build_info.py",
    "candidate_workflow": ".github/workflows/phase3-candidate-build.yml",
    "compile_policy_loader": "scripts/factory/compile_policy.py",
    "dockerfile": "factory/phase3_protected_image.Dockerfile",
    "embed_build_identity": "scripts/factory/embed_build_identity.py",
    "embed_pins": "scripts/factory/embed_pins.py",
    "factory_package_init": "scripts/factory/__init__.py",
    "f0_breakpoints": "tests/factory/test_cython_f0_breakpoints.py",
    "f0_fixture_gate": "scripts/factory/f0_fixture_gate.py",
    "f0_fixture_manifest": "factory/f0-fixture-repos.json",
    "f0_hazard_sweep": "scripts/factory/f0_hazard_sweep.py",
    "f0_runner": "scripts/factory/f0_counted_run.py",
    "f0_toolchain_requirements": "factory/f0-toolchain-requirements.txt",
    "helper_build_driver": "scripts/factory/build_post_lock_helper.py",
    "leak_scan": "scripts/factory/leak_scan.py",
    "leak_scan_receipt": "scripts/factory/leak_scan_receipt.py",
    "native_artifact_identity": "scripts/factory/native_artifact_identity.py",
    "offline_dependency_bundle": "scripts/factory/offline_dependency_bundle.py",
    "orchestrator": "scripts/factory/phase3_candidate_build.py",
    "project_metadata": "pyproject.toml",
    "project_readme": "README.md",
    "rulepack_pin_target": "metricguard/core/rulepack.py",
    "sanitize_java_helper": "scripts/factory/sanitize_java_helper.py",
    "sanitize_native_build_paths": "scripts/factory/sanitize_native_build_paths.py",
    "wheel_assembler": "scripts/factory/wheel_assemble.py",
}
WHEEL_ASSEMBLER_CARRIER_PATHS = (
    "pyproject.toml",
)
HELPER_INSTALL_PATHS = {
    "go_ssa": "metricguard/scanners/deep_scan/go/analyzer/mg-go-ssa",
    "csharp_ssa": "metricguard/scanners/deep_scan/csharp/mg-cs-ssa",
    "java_ssa": "metricguard/scanners/deep_scan/java/mg-java-ssa.jar",
    "typescript_ssa": "metricguard/scanners/deep_scan/typescript/mg-ts-taint.js",
}

_SHA256_RE = re.compile(r"^[0-9a-f]{64}$")
_COMMIT_RE = re.compile(r"^[0-9a-f]{40}$")
_FAMILY_RE = re.compile(r"^mgaf-v1:([0-9a-f]{64})$")
_SAFE_NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._+-]{0,199}$")
_DOCKER_ANONYMOUS_VOLUME_RE = re.compile(r"^[0-9a-f]{64}$")
_MAX_JSON_BYTES = 32 * 1024 * 1024
_MAX_SMOKE_LICENSE_BYTES = 32 * 1024 * 1024
_READ_SIZE = 1024 * 1024
_SMOKE_LICENSE_BASENAME = "customer.mglicense"
_REQUIRED_LICENSE_STATE_FILES = frozenset(
    {
        "license.jwt",
        "offline_license_state.json",
        "revocation_state.lock",
        "revocation_watermark.json",
        "revoked_jtis.json",
    }
)
_WHEEL_SMOKE_COMMANDS = frozenset(
    {
        "helper_identity_probe",
        "health",
        "json_scan",
        "license_install",
        "rulepack_path_probe",
        "rules_explain",
        "version",
    }
)
_OCI_SMOKE_COMMANDS = frozenset(
    {
        "health",
        "image_history",
        "json_scan",
        "license_install",
        "rulepack_path_probe",
        "rules_explain",
        "version",
    }
)
_OCI_LICENSE_INSTALL_SCRIPT = rf"""
import os
import pathlib
import subprocess
import sys

maximum = {_MAX_SMOKE_LICENSE_BYTES}
payload = sys.stdin.buffer.read(maximum + 1)
if not payload or len(payload) > maximum:
    raise SystemExit(64)
bundle = pathlib.Path("/var/lib/metricguard/customer.mglicense")
flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_CLOEXEC", 0)
flags |= getattr(os, "O_NOFOLLOW", 0)
descriptor = os.open(bundle, flags, 0o600)
try:
    with os.fdopen(descriptor, "wb") as stream:
        stream.write(payload)
        stream.flush()
        os.fsync(stream.fileno())
    result = subprocess.run(
        [
            "/opt/metricguard/bin/metricguard",
            "license",
            "install",
            str(bundle),
        ],
        check=False,
        capture_output=True,
    )
finally:
    bundle.unlink(missing_ok=True)
sys.stdout.buffer.write(result.stdout)
sys.stderr.buffer.write(result.stderr)
raise SystemExit(result.returncode)
""".strip()
_OCI_STATE_CENSUS_SCRIPT = r"""
import hashlib
import json
import os
import pathlib
import stat

root = pathlib.Path("/var/lib/metricguard/.metricguard")
root_info = root.lstat()
if (
    not stat.S_ISDIR(root_info.st_mode)
    or stat.S_ISLNK(root_info.st_mode)
    or stat.S_IMODE(root_info.st_mode) & 0o077
    or root_info.st_uid != os.geteuid()
):
    raise SystemExit(65)
records = []
for current, directories, filenames in os.walk(root, followlinks=False):
    directories.sort()
    filenames.sort()
    current_path = pathlib.Path(current)
    for directory in directories:
        info = (current_path / directory).lstat()
        if (
            not stat.S_ISDIR(info.st_mode)
            or stat.S_ISLNK(info.st_mode)
            or stat.S_IMODE(info.st_mode) & 0o077
            or info.st_uid != os.geteuid()
        ):
            raise SystemExit(66)
    for filename in filenames:
        path = current_path / filename
        before = path.lstat()
        if (
            not stat.S_ISREG(before.st_mode)
            or before.st_nlink != 1
            or stat.S_IMODE(before.st_mode) & 0o077
            or before.st_uid != os.geteuid()
        ):
            raise SystemExit(67)
        raw = path.read_bytes()
        after = path.lstat()
        if (
            (before.st_dev, before.st_ino, before.st_size, before.st_mtime_ns)
            != (after.st_dev, after.st_ino, after.st_size, after.st_mtime_ns)
            or len(raw) != before.st_size
        ):
            raise SystemExit(68)
        records.append(
            {
                "name": path.relative_to(root).as_posix(),
                "mode": f"{stat.S_IMODE(before.st_mode):04o}",
                "sha256": hashlib.sha256(raw).hexdigest(),
            }
        )
print(json.dumps(records, separators=(",", ":"), sort_keys=True))
""".strip()
_RULEPACK_PATH_PROBE_SCRIPT = r"""
import pathlib
import stat
import metricguard

root = pathlib.Path(metricguard.__file__).parent / "rules"
packs = sorted(root.glob("*.mgrules"))
if len(packs) != 1:
    raise SystemExit(69)
info = packs[0].lstat()
if not stat.S_ISREG(info.st_mode) or stat.S_ISLNK(info.st_mode) or info.st_nlink != 1:
    raise SystemExit(70)
print(packs[0])
""".strip()


class CandidateBuildError(ValueError):
    """A controlled, secret-free candidate gate refusal."""


def _fail(message: str) -> NoReturn:
    raise CandidateBuildError(message)


def _strict_object(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for key, value in pairs:
        if key in result:
            _fail(f"duplicate JSON key {key!r}")
        result[key] = value
    return result


def _reject_constant(value: str) -> NoReturn:
    _fail(f"non-standard JSON constant {value!r}")


def _canonical_json(value: object) -> bytes:
    return (json.dumps(value, sort_keys=True, indent=2, ensure_ascii=False) + "\n").encode()


def _safe_relpath(value: object, *, label: str) -> str:
    if not isinstance(value, str) or not value or "\\" in value or "\x00" in value:
        _fail(f"{label} must be a nonempty POSIX relative path")
    pure = PurePosixPath(value)
    if pure.is_absolute() or value != pure.as_posix():
        _fail(f"{label} must be a normalized POSIX relative path")
    if any(part in {"", ".", ".."} for part in pure.parts):
        _fail(f"{label} contains a forbidden path component")
    return value


def _lexical_absolute(path: Path) -> Path:
    """Return an absolute lexical path without following any symlink."""

    return Path(os.path.abspath(os.fspath(path)))


def _open_directory(path: Path, *, create: bool = False) -> int:
    """Open an absolute directory one component at a time with no link chase."""

    absolute = _lexical_absolute(path)
    flags = os.O_RDONLY | getattr(os, "O_DIRECTORY", 0) | getattr(os, "O_CLOEXEC", 0)
    nofollow = getattr(os, "O_NOFOLLOW", 0)
    try:
        descriptor = os.open(absolute.anchor or os.sep, flags)
    except OSError as exc:
        _fail(f"cannot open filesystem root for {absolute}: {exc}")
    try:
        for part in absolute.parts[1:]:
            try:
                child = os.open(part, flags | nofollow, dir_fd=descriptor)
            except FileNotFoundError:
                if not create:
                    raise
                try:
                    os.mkdir(part, 0o700, dir_fd=descriptor)
                except FileExistsError:
                    pass
                child = os.open(part, flags | nofollow, dir_fd=descriptor)
            except OSError as exc:
                if exc.errno in {errno.ELOOP, errno.ENOTDIR}:
                    _fail(f"directory path contains a link or non-directory: {absolute}")
                raise
            os.close(descriptor)
            descriptor = child
        return descriptor
    except OSError as exc:
        os.close(descriptor)
        _fail(f"cannot open directory without following links: {absolute}: {exc}")


def _open_parent(path: Path, *, create: bool = False) -> tuple[int, str, Path]:
    absolute = _lexical_absolute(path)
    if absolute.name in {"", ".", ".."}:
        _fail(f"file path has no safe basename: {path}")
    return _open_directory(absolute.parent, create=create), absolute.name, absolute


def _file_identity(info: os.stat_result) -> tuple[int, int, int, int, int, int]:
    return (
        info.st_dev,
        info.st_ino,
        info.st_size,
        info.st_mtime_ns,
        info.st_ctime_ns,
        info.st_nlink,
    )


def _sha256_regular(path: Path) -> tuple[str, int]:
    """Hash a stable, single-link regular file through a no-follow parent FD."""

    parent_fd, name, absolute = _open_parent(path)
    descriptor = -1
    try:
        before = os.stat(name, dir_fd=parent_fd, follow_symlinks=False)
        if not stat.S_ISREG(before.st_mode) or before.st_nlink != 1:
            _fail(f"hash input must be a single-link regular file: {absolute}")
        descriptor = os.open(
            name,
            os.O_RDONLY | getattr(os, "O_CLOEXEC", 0) | getattr(os, "O_NOFOLLOW", 0),
            dir_fd=parent_fd,
        )
        opened = os.fstat(descriptor)
        if _file_identity(opened) != _file_identity(before):
            _fail(f"file identity changed while opening: {absolute}")
        digest = hashlib.sha256()
        while chunk := os.read(descriptor, _READ_SIZE):
            digest.update(chunk)
        after_fd = os.fstat(descriptor)
        after_path = os.stat(name, dir_fd=parent_fd, follow_symlinks=False)
        if _file_identity(after_fd) != _file_identity(opened) or _file_identity(
            after_path
        ) != _file_identity(opened):
            _fail(f"file changed while hashing: {absolute}")
        return digest.hexdigest(), opened.st_size
    except OSError as exc:
        _fail(f"cannot hash regular file {absolute}: {exc}")
    finally:
        if descriptor >= 0:
            os.close(descriptor)
        os.close(parent_fd)


def _read_regular(path: Path, *, label: str, maximum: int | None = None) -> bytes:
    parent_fd, name, absolute = _open_parent(path)
    descriptor = -1
    try:
        before = os.stat(name, dir_fd=parent_fd, follow_symlinks=False)
        if not stat.S_ISREG(before.st_mode) or before.st_nlink != 1:
            _fail(f"{label} must be a single-link regular file: {absolute}")
        if maximum is not None and before.st_size > maximum:
            _fail(f"{label} exceeds {maximum} bytes")
        descriptor = os.open(
            name,
            os.O_RDONLY | getattr(os, "O_CLOEXEC", 0) | getattr(os, "O_NOFOLLOW", 0),
            dir_fd=parent_fd,
        )
        opened = os.fstat(descriptor)
        if _file_identity(opened) != _file_identity(before):
            _fail(f"{label} changed while opening: {absolute}")
        data = bytearray()
        while chunk := os.read(descriptor, _READ_SIZE):
            data.extend(chunk)
            if maximum is not None and len(data) > maximum:
                _fail(f"{label} exceeded {maximum} bytes while reading")
        after_fd = os.fstat(descriptor)
        after_path = os.stat(name, dir_fd=parent_fd, follow_symlinks=False)
        if (
            _file_identity(after_fd) != _file_identity(opened)
            or _file_identity(after_path) != _file_identity(opened)
            or len(data) != opened.st_size
        ):
            _fail(f"{label} changed while reading: {absolute}")
        return bytes(data)
    except OSError as exc:
        _fail(f"cannot read stable regular file {absolute}: {exc}")
    finally:
        if descriptor >= 0:
            os.close(descriptor)
        os.close(parent_fd)


def _read_json(path: Path, *, label: str) -> dict[str, Any]:
    raw = _read_regular(path, label=label, maximum=_MAX_JSON_BYTES)
    try:
        value = json.loads(
            raw,
            object_pairs_hook=_strict_object,
            parse_constant=_reject_constant,
        )
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        _fail(f"{label} is not strict JSON: {path}: {exc}")
    if not isinstance(value, dict):
        _fail(f"{label} root must be a JSON object")
    return value


def _write_exclusive(path: Path, data: bytes, *, mode: int = 0o600) -> None:
    parent_fd, name, absolute = _open_parent(path, create=True)
    descriptor = -1
    try:
        descriptor = os.open(
            name,
            os.O_WRONLY
            | os.O_CREAT
            | os.O_EXCL
            | getattr(os, "O_CLOEXEC", 0)
            | getattr(os, "O_NOFOLLOW", 0),
            mode,
            dir_fd=parent_fd,
        )
        view = memoryview(data)
        while view:
            written = os.write(descriptor, view)
            view = view[written:]
        os.fsync(descriptor)
        info = os.fstat(descriptor)
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
            _fail(f"exclusive output is not a single-link regular file: {absolute}")
    except FileExistsError:
        _fail(f"refusing to overwrite candidate output: {absolute}")
    except OSError as exc:
        _fail(f"cannot write candidate output {absolute}: {exc}")
    finally:
        if descriptor >= 0:
            os.close(descriptor)
        os.close(parent_fd)


def _write_stream_exclusive(
    path: Path,
    stream: BinaryIO,
    *,
    expected_size: int,
    mode: int = 0o600,
) -> tuple[str, int]:
    parent_fd, name, absolute = _open_parent(path, create=True)
    descriptor = -1
    digest = hashlib.sha256()
    observed = 0
    try:
        descriptor = os.open(
            name,
            os.O_WRONLY
            | os.O_CREAT
            | os.O_EXCL
            | getattr(os, "O_CLOEXEC", 0)
            | getattr(os, "O_NOFOLLOW", 0),
            mode,
            dir_fd=parent_fd,
        )
        while chunk := stream.read(_READ_SIZE):
            digest.update(chunk)
            observed += len(chunk)
            if observed > expected_size:
                _fail(f"stream exceeded its declared size: {absolute}")
            view = memoryview(chunk)
            while view:
                view = view[os.write(descriptor, view) :]
        os.fsync(descriptor)
        info = os.fstat(descriptor)
        if observed != expected_size or info.st_size != expected_size or info.st_nlink != 1:
            _fail(f"stream size/identity differs from declaration: {absolute}")
    except FileExistsError:
        _fail(f"refusing to overwrite streamed output: {absolute}")
    finally:
        if descriptor >= 0:
            os.close(descriptor)
        os.close(parent_fd)
    actual, size = _sha256_regular(absolute)
    if actual != digest.hexdigest() or size != observed:
        _fail(f"streamed output changed after close: {absolute}")
    return actual, size


def _prepare_empty_dir(path: Path, *, must_not_exist: bool = False) -> Path:
    absolute = _lexical_absolute(path)
    existed = absolute.exists() or absolute.is_symlink()
    if must_not_exist and existed:
        _fail(f"candidate output directory already exists: {absolute}")
    descriptor = _open_directory(absolute, create=True)
    try:
        if os.listdir(descriptor):
            _fail(f"candidate output directory must be empty: {absolute}")
    finally:
        os.close(descriptor)
    return absolute


def _copy_exclusive(source: Path, destination: Path, *, mode: int = 0o600) -> tuple[str, int]:
    source_parent, source_name, source_absolute = _open_parent(source)
    destination_parent, destination_name, destination_absolute = _open_parent(
        destination, create=True
    )
    source_fd = destination_fd = -1
    try:
        source_before = os.stat(source_name, dir_fd=source_parent, follow_symlinks=False)
        if not stat.S_ISREG(source_before.st_mode) or source_before.st_nlink != 1:
            _fail(f"copy source must be a single-link regular file: {source_absolute}")
        source_fd = os.open(
            source_name,
            os.O_RDONLY | getattr(os, "O_CLOEXEC", 0) | getattr(os, "O_NOFOLLOW", 0),
            dir_fd=source_parent,
        )
        if _file_identity(os.fstat(source_fd)) != _file_identity(source_before):
            _fail(f"copy source changed while opening: {source_absolute}")
        destination_fd = os.open(
            destination_name,
            os.O_WRONLY
            | os.O_CREAT
            | os.O_EXCL
            | getattr(os, "O_CLOEXEC", 0)
            | getattr(os, "O_NOFOLLOW", 0),
            mode,
            dir_fd=destination_parent,
        )
        digest = hashlib.sha256()
        size = 0
        while chunk := os.read(source_fd, _READ_SIZE):
            digest.update(chunk)
            size += len(chunk)
            view = memoryview(chunk)
            while view:
                view = view[os.write(destination_fd, view) :]
        os.fsync(destination_fd)
        source_after = os.fstat(source_fd)
        source_path_after = os.stat(source_name, dir_fd=source_parent, follow_symlinks=False)
        if _file_identity(source_after) != _file_identity(source_before) or _file_identity(
            source_path_after
        ) != _file_identity(source_before):
            _fail(f"copy source changed while reading: {source_absolute}")
        destination_info = os.fstat(destination_fd)
        if (
            not stat.S_ISREG(destination_info.st_mode)
            or destination_info.st_nlink != 1
            or destination_info.st_size != size
        ):
            _fail(f"copy destination identity is invalid: {destination_absolute}")
    except FileExistsError:
        _fail(f"refusing to overwrite candidate copy: {destination_absolute}")
    except OSError as exc:
        _fail(f"cannot make stable candidate copy: {exc}")
    finally:
        if source_fd >= 0:
            os.close(source_fd)
        if destination_fd >= 0:
            os.close(destination_fd)
        os.close(source_parent)
        os.close(destination_parent)
    actual, actual_size = _sha256_regular(destination_absolute)
    if actual != digest.hexdigest() or actual_size != size:
        _fail(f"candidate copy changed after close: {destination_absolute}")
    return actual, actual_size


def _tree_manifest(root: Path) -> dict[str, Any]:
    absolute = _lexical_absolute(root)
    descriptor = _open_directory(absolute)
    os.close(descriptor)
    entries: list[dict[str, Any]] = []
    for current, directories, filenames in os.walk(absolute, followlinks=False):
        directories.sort()
        filenames.sort()
        current_path = Path(current)
        for directory in tuple(directories):
            info = (current_path / directory).lstat()
            if stat.S_ISLNK(info.st_mode) or not stat.S_ISDIR(info.st_mode):
                _fail(f"tree contains a linked/non-directory component: {current_path / directory}")
        for filename in filenames:
            path = current_path / filename
            digest, size = _sha256_regular(path)
            rel = path.relative_to(absolute).as_posix()
            entries.append(
                {
                    "path": rel,
                    "sha256": digest,
                    "size_bytes": size,
                    "mode": f"{stat.S_IMODE(path.lstat().st_mode):04o}",
                }
            )
    if not entries:
        _fail(f"tree must contain at least one regular file: {absolute}")
    digest = hashlib.sha256(b"metricguard-phase3-tree-v1\x00")
    for entry in entries:
        digest.update(
            (
                f"{entry['path']}\0{entry['mode']}\0{entry['size_bytes']}\0{entry['sha256']}\n"
            ).encode()
        )
    return {
        "sha256": digest.hexdigest(),
        "file_count": len(entries),
        "size_bytes": sum(int(item["size_bytes"]) for item in entries),
        "entries": entries,
    }


@dataclass(frozen=True)
class LockContext:
    repo_root: Path
    path: Path
    file_sha256: str
    record: dict[str, Any]
    builder_repo_root: Path | None = None
    builder_contract: dict[str, Any] | None = None

    @property
    def input_root(self) -> Path:
        """Return the exact source checkout for counted build inputs.

        Verification-only commands intentionally use the evidence carrier.
        Every command that produces counted bytes first attaches a distinct,
        clean checkout at ``artifact_source_commit``.
        """

        if self.builder_repo_root is None or self.builder_contract is None:
            _fail("counted candidate command lacks an exact artifact-source builder checkout")
        return self.builder_repo_root

    @property
    def payload_sha256(self) -> str:
        value = self.record.get("lock_sha256")
        if not isinstance(value, str) or not _SHA256_RE.fullmatch(value):
            _fail("ARTIFACT_INPUT_LOCK payload digest is invalid")
        return value

    @property
    def source_commit(self) -> str:
        value = self.record.get("artifact_source_commit")
        if not isinstance(value, str) or not _COMMIT_RE.fullmatch(value):
            _fail("ARTIFACT_INPUT_LOCK artifact_source_commit is invalid")
        return value

    @property
    def source_date_epoch(self) -> int:
        value = self.record.get("source_date_epoch")
        if isinstance(value, bool) or not isinstance(value, int) or value <= 0:
            _fail("ARTIFACT_INPUT_LOCK SOURCE_DATE_EPOCH is invalid")
        return value

    @property
    def version(self) -> str:
        value = self.record.get("artifact_version")
        if not isinstance(value, str) or not value:
            _fail("ARTIFACT_INPUT_LOCK artifact_version is invalid")
        return value

    @property
    def family_id(self) -> str:
        return f"mgaf-v1:{self.file_sha256}"

    def binding(self) -> dict[str, Any]:
        return {
            "file_sha256": self.file_sha256,
            "payload_sha256": self.payload_sha256,
            "artifact_source_commit": self.source_commit,
            "source_date_epoch": self.source_date_epoch,
            "artifact_version": self.version,
            "artifact_family_id": self.family_id,
        }


def _load_verified_lock(
    repo_root: Path,
    lock_path: Path,
    *,
    expected_file_sha256: str,
    expected_payload_sha256: str,
) -> LockContext:
    if not _SHA256_RE.fullmatch(expected_file_sha256):
        _fail("expected lock-file sha256 must be exactly 64 lowercase hex characters")
    root = _lexical_absolute(repo_root)
    lock = lock_path if lock_path.is_absolute() else root / lock_path
    try:
        record = verify_lock(
            root,
            lock,
            expected_file_sha256=expected_file_sha256,
            expected_payload_sha256=expected_payload_sha256,
        )
    except (ArtifactInputLockError, TypeError) as exc:
        _fail(f"ARTIFACT_INPUT_LOCK verification failed: {exc}")
    actual, _ = _sha256_regular(lock)
    if actual != expected_file_sha256:
        _fail("verified lock changed before candidate orchestration")
    targets = record.get("targets")
    names = [item.get("name") for item in targets] if isinstance(targets, list) else []
    if names != list(TARGETS):
        _fail(f"ARTIFACT_INPUT_LOCK does not contain the exact target matrix: {names}")
    context = LockContext(root, _lexical_absolute(lock), actual, record)
    _verify_candidate_pipeline_binding(context)
    return context


def _bind_counted_builder(lock: LockContext, builder_repo_root: Path) -> LockContext:
    """Attach a separately verified exact-source checkout to a carrier lock."""

    try:
        contract = verify_counted_builder_lock(
            lock.repo_root,
            lock.path,
            builder_repo_root=builder_repo_root,
            expected_file_sha256=lock.file_sha256,
            expected_payload_sha256=lock.payload_sha256,
        )
    except (ArtifactInputLockError, TypeError) as exc:
        _fail(f"counted builder verification failed: {exc}")
    if (
        contract.get("schema_version") != lock.record.get("schema_version")
        or contract.get("candidate_pipeline") != lock.record.get("candidate_pipeline")
        or contract.get("artifact_source_commit") != lock.source_commit
        or contract.get("verified_builder_checkout_commit") != lock.source_commit
        or contract.get("artifact_input_lock_sha256") != lock.file_sha256
        or contract.get("artifact_input_lock_payload_sha256") != lock.payload_sha256
        or [item.get("name") for item in contract.get("targets", [])] != list(TARGETS)
    ):
        _fail("counted builder contract differs from the verified schema-v2 input lock")
    return replace(
        lock,
        builder_repo_root=_lexical_absolute(builder_repo_root),
        builder_contract=contract,
    )


def _target(lock: LockContext, name: str) -> dict[str, Any]:
    if name not in TARGETS:
        _fail(f"unsupported Phase 3 target: {name}")
    matches = [
        item
        for item in lock.record["targets"]
        if isinstance(item, dict) and item.get("name") == name
    ]
    if len(matches) != 1:
        _fail(f"lock does not contain exactly one target {name}")
    target = matches[0]
    build_environment = target.get("build_environment")
    if name in WHEEL_PLATFORMS and WHEEL_PLATFORMS[name].startswith("macosx_"):
        match = re.fullmatch(r"macosx_([0-9]+)_([0-9]+)_(?:arm64|x86_64)", WHEEL_PLATFORMS[name])
        if match is None:
            _fail(f"internal macOS platform contract is malformed: {name}")
        expected_environment = {
            "MACOSX_DEPLOYMENT_TARGET": f"{match.group(1)}.{match.group(2)}"
        }
    else:
        expected_environment = {}
    if build_environment != expected_environment:
        _fail(f"lock target build environment differs from the canonical target: {name}")
    return target


def _locked_repo_file(lock: LockContext, value: object, *, label: str) -> Path:
    """Resolve a lock-bound evidence-carrier file.

    Repository file identities in the schema-v2 lock are materialized and
    reverified at ``evidence_commit``.  They are deliberately distinct from
    the clean ``artifact_source_commit`` checkout used for engine/source
    inputs.  In particular, post-lock factory controls and dependency
    manifests need not exist in the older source checkout.
    """

    if not isinstance(value, dict) or value.get("kind") != "file":
        _fail(f"{label} is not a lock-bound repository file")
    relpath = _safe_relpath(value.get("path"), label=f"{label}.path")
    path = lock.repo_root.joinpath(*PurePosixPath(relpath).parts)
    digest, size = _sha256_regular(path)
    mode = f"{stat.S_IMODE(path.lstat().st_mode):04o}"
    if (
        digest != value.get("sha256")
        or size != value.get("size_bytes")
        or mode != value.get("mode")
    ):
        _fail(f"{label} identity drifted")
    return path


def _target_platform_token(target: dict[str, Any]) -> str:
    identity = target.get("identity")
    if not isinstance(identity, dict):
        _fail("target has no exact platform identity")
    token = _PLATFORM_TOKENS.get((identity.get("os"), identity.get("architecture")))
    if token is None:
        _fail("target does not map to a supported offline dependency platform")
    return token


def _protected_tool_executable(tool_name: str) -> Path:
    if not _SAFE_NAME_RE.fullmatch(tool_name):
        _fail(f"toolchain has no safe protected executable mapping: {tool_name}")
    relpath = _TOOL_EXECUTABLE_RELPATHS.get(tool_name, f"bin/{tool_name}")
    # Staged layout is <tool_root>/<name>/bin/<exe> (the recipe's "layout
    # `<name>/bin/<exe>`"; attestations measure each tree at <root>/<name>) —
    # the executable lives inside the tool's OWN tree, never a shared bin/.
    return PROTECTED_TOOL_ROOT.joinpath(tool_name, *PurePosixPath(relpath).parts)


def _target_builder_base(
    lock: LockContext,
    target: dict[str, Any],
    *,
    replica: str,
) -> dict[str, Any]:
    if replica not in REPLICAS:
        _fail("builder AMI selection requires an exact replica")
    names = target.get("immutable_bases")
    if not isinstance(names, list):
        _fail("target immutable-base projection is malformed")
    builders = [
        item
        for item in lock.record.get("immutable_bases", [])
        if isinstance(item, dict)
        and item.get("name") in names
        and item.get("kind") == "ami"
    ]
    if len(builders) != len(REPLICAS) or {
        item.get("replica") for item in builders
    } != set(REPLICAS):
        _fail("target must bind exactly one attested immutable builder AMI per replica")
    matches = [item for item in builders if item.get("replica") == replica]
    if len(matches) != 1:
        _fail(f"target must bind exactly one attested builder AMI for replica {replica}")
    base = matches[0]
    if not isinstance(base.get("sha256"), str) or not _SHA256_RE.fullmatch(base["sha256"]):
        _fail("builder AMI lacks its runner-attestation SHA-256")
    return base


def _source_file_sha256(lock: LockContext, relpath: str, *, label: str) -> str:
    normalized = _safe_relpath(relpath, label=label)
    if lock.builder_repo_root is not None:
        path = lock.builder_repo_root.joinpath(*PurePosixPath(normalized).parts)
        digest, _ = _sha256_regular(path)
        return digest
    completed = subprocess.run(
        ["git", "-C", str(lock.repo_root), "show", f"{lock.source_commit}:{normalized}"],
        check=False,
        capture_output=True,
    )
    if completed.returncode != 0 or not completed.stdout or len(completed.stdout) > _MAX_JSON_BYTES:
        stderr_sha256 = hashlib.sha256(completed.stderr).hexdigest()
        _fail(
            f"cannot bind {label} from locked engine source: "
            f"stderr_sha256={stderr_sha256}"
        )
    return hashlib.sha256(completed.stdout).hexdigest()


def _tree_projection(value: TreeIdentity) -> dict[str, Any]:
    return value.as_dict(include_entries=False)


def _named_tree_projection(value: NamedTreeIdentity) -> dict[str, Any]:
    return {
        "tree_sha256": value.tree_sha256,
        "tree_file_count": value.tree_file_count,
        "tree_size": value.tree_size,
    }


def _bundle_tree_projection(value: BundleIdentity) -> dict[str, Any]:
    return {
        "tree_sha256": value.tree_sha256,
        "tree_file_count": value.tree_file_count,
        "tree_size": value.tree_size,
    }


def _verify_protected_bundle_material(
    identity: BundleIdentity,
    *,
    expected_name: str,
    root: Path,
    expected_owner_uid: int,
) -> None:
    if identity.name != expected_name:
        _fail(f"protected {expected_name} attestation uses a noncanonical name")
    archive = root / PROTECTED_BUNDLE_ARCHIVE_BASENAME
    tree_root = root / PROTECTED_BUNDLE_TREE_BASENAME
    _require_protected_file_custody(archive, expected_owner_uid=expected_owner_uid)
    archive_sha256, archive_size = _sha256_regular(archive)
    if (archive_sha256, archive_size) != (identity.archive_sha256, identity.archive_size):
        _fail(f"protected {expected_name} archive differs from the runner attestation")
    try:
        tree = compute_tree_identity(
            tree_root,
            require_nonwritable=True,
            expected_owner_uid=expected_owner_uid,
        )
    except OfflineBundleError as exc:
        _fail(f"protected {expected_name} tree failed custody/identity validation: {exc}")
    if _tree_projection(tree) != _bundle_tree_projection(identity):
        _fail(f"protected {expected_name} tree differs from the runner attestation")


def _verify_protected_runner_materials(
    attestation: RunnerAttestation,
    *,
    lock: LockContext,
    target: dict[str, Any],
    expected_owner_uid: int,
    tool_root: Path = PROTECTED_TOOL_ROOT,
    wheelhouse_root: Path = PROTECTED_WHEELHOUSE_ROOT,
    fixture_root: Path = PROTECTED_FIXTURE_ROOT,
    egress_policy_path: Path = PROTECTED_EGRESS_POLICY,
) -> None:
    target_tools = target.get("toolchains")
    if not isinstance(target_tools, list):
        _fail("target toolchain projection is malformed")
    # The Linux wheel runner identities are deliberately reused by their
    # matching OCI target/replica, so the attestation stages the EXACT union
    # of every allowed target's toolchains (plus the F0 interpreter trees) —
    # a single target's list equals that union only on single-role runners.
    expected_names = set(_F0_INTERPRETER_TREE_NAMES)
    lock_targets = {
        item.get("name"): item
        for item in lock.record.get("targets", [])
        if isinstance(item, dict)
    }
    for allowed_name in attestation.allowed_targets:
        allowed_target = lock_targets.get(allowed_name)
        if not isinstance(allowed_target, dict):
            _fail("runner attestation allows a target the lock does not declare")
        allowed_tools = allowed_target.get("toolchains")
        if not isinstance(allowed_tools, list):
            _fail("target toolchain projection is malformed")
        expected_names.update(allowed_tools)
    if not set(target_tools) <= expected_names:
        _fail("target toolchain projection escapes the attestation's allowed set")
    observed_names = [item.name for item in attestation.toolchain_trees]
    if len(observed_names) != len(set(observed_names)) or set(observed_names) != expected_names:
        _fail("runner attestation has an extra or missing protected toolchain tree")
    for identity in attestation.toolchain_trees:
        try:
            actual = compute_tree_identity(
                tool_root / identity.name,
                require_nonwritable=True,
                expected_owner_uid=expected_owner_uid,
            )
        except OfflineBundleError as exc:
            _fail(f"protected toolchain tree {identity.name} failed validation: {exc}")
        if _tree_projection(actual) != _named_tree_projection(identity):
            _fail(f"protected toolchain tree differs from attestation: {identity.name}")
    _verify_protected_bundle_material(
        attestation.wheelhouse,
        expected_name="wheelhouse",
        root=wheelhouse_root,
        expected_owner_uid=expected_owner_uid,
    )
    _verify_protected_bundle_material(
        attestation.fixture_bundle,
        expected_name="fixture-repositories",
        root=fixture_root,
        expected_owner_uid=expected_owner_uid,
    )
    _require_protected_file_custody(
        egress_policy_path,
        expected_owner_uid=expected_owner_uid,
    )
    egress_sha256, _ = _sha256_regular(egress_policy_path)
    if egress_sha256 != attestation.egress_policy_sha256:
        _fail("protected egress policy differs from the runner attestation")


def _target_dependency_manifests(
    lock: LockContext,
    target: dict[str, Any],
) -> dict[str, tuple[str, dict[str, Any], BundleManifest]]:
    selected = target.get("dependency_locks")
    if not isinstance(selected, list) or not selected:
        _fail("target has no offline dependency-bundle manifests")
    global_records = lock.record.get("dependency_locks")
    if not isinstance(global_records, list):
        _fail("ARTIFACT_INPUT_LOCK dependency_locks is malformed")
    by_name = {
        item.get("name"): item
        for item in global_records
        if isinstance(item, dict) and isinstance(item.get("name"), str)
    }
    if len(by_name) != len(global_records):
        _fail("ARTIFACT_INPUT_LOCK dependency_locks contains duplicate/malformed names")
    platform = _target_platform_token(target)
    manifests: dict[str, tuple[str, dict[str, Any], BundleManifest]] = {}
    for name in selected:
        record = by_name.get(name)
        if not isinstance(name, str) or not isinstance(record, dict):
            _fail("target references an undeclared offline dependency manifest")
        asset = record.get("asset")
        path = _locked_repo_file(lock, asset, label=f"offline dependency manifest {name}")
        try:
            manifest = load_bundle_manifest(path)
        except OfflineBundleError as exc:
            _fail(f"offline dependency manifest {name} is invalid: {exc}")
        if manifest.name != name:
            _fail(f"offline dependency manifest name differs from its lock key: {name}")
        if platform not in manifest.platforms:
            _fail(f"offline dependency manifest {name} does not support {platform}")
        if manifest.consumer in manifests:
            _fail(f"target has duplicate offline dependency consumer {manifest.consumer}")
        provenance = dict(manifest.provenance)
        required_sources = _DEPENDENCY_SOURCE_BINDINGS.get(manifest.consumer)
        if required_sources is None:
            _fail(f"offline dependency manifest has no source-binding policy: {name}")
        expected_source_fields = _expected_source_identity_fields(manifest.consumer)
        observed_source_fields = _observed_source_identity_fields(provenance)
        if observed_source_fields != expected_source_fields:
            _fail(f"offline dependency manifest {name} has the wrong source identity set")
        if provenance.get("closure_policy") != _DEPENDENCY_CLOSURE_POLICIES[
            manifest.consumer
        ]:
            _fail(f"offline dependency manifest {name} has the wrong closure policy")
        for source_kind, expected_path in required_sources.items():
            source_path = provenance.get(f"{source_kind}_path")
            source_sha256 = provenance.get(f"{source_kind}_sha256")
            if source_path != expected_path:
                _fail(
                    f"offline dependency manifest {name} binds the wrong "
                    f"{source_kind} path"
                )
            actual_sha256 = _source_file_sha256(
                lock,
                source_path,
                label=f"{name} {source_kind}",
            )
            if actual_sha256 != source_sha256:
                _fail(f"offline dependency manifest {name} {source_kind} drifted")
        manifests[manifest.consumer] = (name, record, manifest)
    if set(manifests) != set(SUPPORTED_CONSUMERS):
        _fail(
            "target must bind exactly one offline bundle for each helper consumer: "
            f"{sorted(SUPPORTED_CONSUMERS)}"
        )
    return manifests


def _require_protected_file_custody(path: Path, *, expected_owner_uid: int) -> None:
    absolute = _lexical_absolute(path)
    for ancestor in reversed((absolute, *absolute.parents)):
        try:
            info = ancestor.lstat()
        except OSError as exc:
            _fail(f"protected runner input cannot be inspected: {exc}")
        if stat.S_ISLNK(info.st_mode) or info.st_uid != expected_owner_uid:
            _fail("protected runner input or ancestor has unsafe ownership/link identity")
        if info.st_mode & 0o022:
            _fail("protected runner input or ancestor is group/world writable")
    info = absolute.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
        _fail("protected runner input must be a single-link regular file")


def _runner_attestation_matches_target(
    attestation: RunnerAttestation,
    *,
    lock: LockContext,
    target_name: str,
    target: dict[str, Any],
    replica: str,
    builder_id: str,
    dependency_identities: tuple[BundleIdentity, ...],
) -> None:
    base = _target_builder_base(lock, target, replica=replica)
    platform = _target_platform_token(target)
    allowed_targets = _PLATFORM_ALLOWED_TARGETS[platform]
    image = attestation.image
    if (
        attestation.runner_image_id != base["sha256"]
        or attestation.builder_id != builder_id
        or attestation.replica != replica
        or attestation.platform.token != platform
        or attestation.allowed_targets != allowed_targets
        or target_name not in attestation.allowed_targets
        or image.kind != "aws-ami"
        or image.image_id != base.get("reference")
        or image.owner_account_id != base.get("owner_account_id")
        or image.region != base.get("region")
        or attestation.dependency_bundles != dependency_identities
    ):
        _fail("runner attestation differs from the frozen target/builder contract")


def materialize_offline_inputs(
    *,
    lock: LockContext,
    target_name: str,
    replica: str,
    builder_id: str,
    output_dir: Path,
    archive_root: Path = PROTECTED_DEPENDENCY_ARCHIVE_ROOT,
    attestation_path: Path = PROTECTED_RUNNER_ATTESTATION,
    tool_root: Path = PROTECTED_TOOL_ROOT,
    wheelhouse_root: Path = PROTECTED_WHEELHOUSE_ROOT,
    fixture_root: Path = PROTECTED_FIXTURE_ROOT,
    egress_policy_path: Path = PROTECTED_EGRESS_POLICY,
    expected_owner_uid: int = 0,
) -> dict[str, Any]:
    """Verify the protected runner and extract every helper dependency offline."""

    if (
        target_name not in TARGETS
        or replica not in REPLICAS
        or not _SAFE_NAME_RE.fullmatch(builder_id)
    ):
        _fail("offline input materialization identity is invalid")
    if os.environ.get("MG_PHASE3_NETWORK_ISOLATED") != "1":
        _fail("offline input materialization requires MG_PHASE3_NETWORK_ISOLATED=1")
    target = _target(lock, target_name)
    manifests = _target_dependency_manifests(lock, target)
    identities = tuple(
        sorted(
            (bundle_identity(item[2]) for item in manifests.values()),
            key=lambda item: item.name,
        )
    )
    _require_protected_file_custody(
        attestation_path,
        expected_owner_uid=expected_owner_uid,
    )
    try:
        attestation = load_runner_attestation(attestation_path)
    except OfflineBundleError as exc:
        _fail(f"runner attestation is invalid: {exc}")
    _runner_attestation_matches_target(
        attestation,
        lock=lock,
        target_name=target_name,
        target=target,
        replica=replica,
        builder_id=builder_id,
        dependency_identities=identities,
    )
    _verify_protected_runner_materials(
        attestation,
        lock=lock,
        target=target,
        expected_owner_uid=expected_owner_uid,
        tool_root=tool_root,
        wheelhouse_root=wheelhouse_root,
        fixture_root=fixture_root,
        egress_policy_path=egress_policy_path,
    )

    output = _prepare_empty_dir(output_dir, must_not_exist=True)
    trees = _prepare_empty_dir(output / "trees", must_not_exist=True)
    dependencies: dict[str, dict[str, Any]] = {}
    for consumer in sorted(manifests):
        lock_name, lock_record, manifest = manifests[consumer]
        # Every locked manifest declares archive_relpath == "bundle.tar", so a
        # single shared archive root can satisfy at most one of a target's
        # bundles; archives are staged per lock name (the same layout the
        # runner attestations measured: <root>/<name>/{bundle.tar,tree}).
        if not _SAFE_NAME_RE.fullmatch(lock_name):
            _fail(f"offline dependency bundle has an unsafe lock name: {lock_name}")
        try:
            verified = verify_and_extract_bundle(
                manifest,
                archive_root=archive_root / lock_name,
                destination_parent=trees,
                expected_owner_uid=expected_owner_uid,
                require_nonwritable=True,
            )
        except OfflineBundleError as exc:
            _fail(f"offline dependency bundle {lock_name} failed verification: {exc}")
        relpath = f"trees/{_CONSUMER_OUTPUT_DIRECTORIES[consumer]}"
        destination = output.joinpath(*PurePosixPath(relpath).parts)
        if destination.exists() or destination.is_symlink():
            _fail(f"offline dependency extraction destination already exists: {consumer}")
        try:
            os.rename(verified.extraction_root, destination)
        except OSError as exc:
            _fail(f"cannot bind offline dependency extraction for {consumer}: {exc}")
        try:
            tree = compute_tree_identity(destination, require_nonwritable=True)
        except OfflineBundleError as exc:
            _fail(f"sealed offline dependency tree {consumer} is invalid: {exc}")
        if tree != verified.tree_identity:
            _fail(f"offline dependency tree changed while binding {consumer}")
        asset = lock_record["asset"]
        dependencies[consumer] = {
            "lock_name": lock_name,
            "manifest": {
                "path": asset["path"],
                "sha256": asset["sha256"],
                "size_bytes": asset["size_bytes"],
            },
            "bundle": bundle_identity(manifest).as_dict(),
            "tree": tree.as_dict(include_entries=False),
            "relative_path": relpath,
        }
    attestation_copy = output / RUNNER_ATTESTATION_BASENAME
    attestation_sha256, attestation_size = _copy_exclusive(
        attestation_path,
        attestation_copy,
        mode=0o400,
    )
    if attestation_sha256 != attestation.runner_image_id:
        _fail("runner attestation changed while it was staged")
    receipt = {
        "record": "OFFLINE_INPUT_RECEIPT",
        "schema_version": SCHEMA_VERSION,
        "status": "VERIFIED_AND_MATERIALIZED",
        "target": target_name,
        "replica": replica,
        "builder_id": builder_id,
        "artifact_input_lock": lock.binding(),
        "runner_attestation_sha256": attestation.runner_image_id,
        "runner_attestation": {
            "basename": RUNNER_ATTESTATION_BASENAME,
            "sha256": attestation_sha256,
            "size_bytes": attestation_size,
        },
        "platform": attestation.platform.token,
        "allowed_targets": list(attestation.allowed_targets),
        "dependencies": dependencies,
    }
    receipt_path = output / OFFLINE_INPUT_RECEIPT_BASENAME
    _write_exclusive(receipt_path, _canonical_json(receipt), mode=0o400)
    os.chmod(trees, 0o500)
    os.chmod(output, 0o500)
    return receipt


def _validate_offline_input_receipt(
    directory: Path,
    *,
    lock: LockContext,
    target_name: str,
    replica: str,
) -> tuple[dict[str, Any], dict[str, Path], str]:
    root = _lexical_absolute(directory)
    receipt_path = root / OFFLINE_INPUT_RECEIPT_BASENAME
    for protected_file in (receipt_path, root / RUNNER_ATTESTATION_BASENAME):
        try:
            info = protected_file.lstat()
        except OSError as exc:
            _fail(f"materialized offline provenance file is unavailable: {exc}")
        if (
            not stat.S_ISREG(info.st_mode)
            or stat.S_ISLNK(info.st_mode)
            or info.st_nlink != 1
            or info.st_mode & 0o222
        ):
            _fail("materialized offline provenance file is writable or non-regular")
    receipt = _read_json(receipt_path, label="offline input receipt")
    expected_keys = {
        "record",
        "schema_version",
        "status",
        "target",
        "replica",
        "builder_id",
        "artifact_input_lock",
        "runner_attestation_sha256",
        "runner_attestation",
        "platform",
        "allowed_targets",
        "dependencies",
    }
    target = _target(lock, target_name)
    manifests = _target_dependency_manifests(lock, target)
    if (
        set(receipt) != expected_keys
        or receipt.get("record") != "OFFLINE_INPUT_RECEIPT"
        or receipt.get("schema_version") != SCHEMA_VERSION
        or receipt.get("status") != "VERIFIED_AND_MATERIALIZED"
        or receipt.get("target") != target_name
        or receipt.get("replica") != replica
        or receipt.get("artifact_input_lock") != lock.binding()
        or not isinstance(receipt.get("builder_id"), str)
        or not _SAFE_NAME_RE.fullmatch(receipt["builder_id"])
        or receipt.get("platform") != _target_platform_token(target)
        or receipt.get("allowed_targets")
        != list(_PLATFORM_ALLOWED_TARGETS[_target_platform_token(target)])
    ):
        _fail("offline input receipt differs from the frozen target contract")
    base = _target_builder_base(lock, target, replica=replica)
    if receipt.get("runner_attestation_sha256") != base["sha256"]:
        _fail("offline input receipt binds the wrong runner attestation")
    attestation_identity = receipt.get("runner_attestation")
    attestation_path = root / RUNNER_ATTESTATION_BASENAME
    attestation_sha256, attestation_size = _sha256_regular(attestation_path)
    if (
        not isinstance(attestation_identity, dict)
        or set(attestation_identity) != {"basename", "sha256", "size_bytes"}
        or attestation_identity.get("basename") != RUNNER_ATTESTATION_BASENAME
        or attestation_identity.get("sha256") != attestation_sha256
        or attestation_identity.get("size_bytes") != attestation_size
        or attestation_sha256 != base["sha256"]
    ):
        _fail("offline input receipt runner-attestation file identity is invalid")
    try:
        staged_attestation = load_runner_attestation(attestation_path)
    except OfflineBundleError as exc:
        _fail(f"staged runner attestation is invalid: {exc}")
    identities = tuple(
        sorted(
            (bundle_identity(item[2]) for item in manifests.values()),
            key=lambda item: item.name,
        )
    )
    _runner_attestation_matches_target(
        staged_attestation,
        lock=lock,
        target_name=target_name,
        target=target,
        replica=replica,
        builder_id=receipt["builder_id"],
        dependency_identities=identities,
    )
    dependencies = receipt.get("dependencies")
    if not isinstance(dependencies, dict) or set(dependencies) != set(SUPPORTED_CONSUMERS):
        _fail("offline input receipt lacks the exact dependency consumer set")
    paths: dict[str, Path] = {}
    for consumer, (lock_name, lock_record, manifest) in manifests.items():
        item = dependencies.get(consumer)
        expected_item_keys = {"lock_name", "manifest", "bundle", "tree", "relative_path"}
        expected_manifest = {
            "path": lock_record["asset"]["path"],
            "sha256": lock_record["asset"]["sha256"],
            "size_bytes": lock_record["asset"]["size_bytes"],
        }
        if (
            not isinstance(item, dict)
            or set(item) != expected_item_keys
            or item.get("lock_name") != lock_name
            or item.get("manifest") != expected_manifest
            or item.get("bundle") != bundle_identity(manifest).as_dict()
        ):
            _fail(f"offline input receipt identity is invalid: {consumer}")
        expected_relpath = f"trees/{_CONSUMER_OUTPUT_DIRECTORIES[consumer]}"
        if item.get("relative_path") != expected_relpath:
            _fail(f"offline input receipt path is invalid: {consumer}")
        path = root.joinpath(*PurePosixPath(expected_relpath).parts)
        try:
            tree = compute_tree_identity(path, require_nonwritable=True)
        except OfflineBundleError as exc:
            _fail(f"offline input tree failed revalidation: {consumer}: {exc}")
        if item.get("tree") != tree.as_dict(include_entries=False) or tree != manifest.tree_identity:
            _fail(f"offline input tree differs from its manifest: {consumer}")
        paths[consumer] = path
    receipt_sha256, _ = _sha256_regular(receipt_path)
    return receipt, paths, receipt_sha256


def _verify_candidate_pipeline_binding(lock: LockContext) -> None:
    value = lock.record.get("candidate_pipeline")
    if not isinstance(value, dict) or set(value) != set(CANDIDATE_PIPELINE_PATHS):
        _fail("ARTIFACT_INPUT_LOCK lacks the exact candidate-pipeline identity set")
    source_protected = lock.record.get("source_protected_paths")
    evidence_protected = lock.record.get("evidence_protected_paths")
    if (
        not isinstance(source_protected, list)
        or not all(isinstance(item, str) for item in source_protected)
        or not isinstance(evidence_protected, list)
        or not all(isinstance(item, str) for item in evidence_protected)
    ):
        _fail("ARTIFACT_INPUT_LOCK protected-path projections are malformed")
    source_roots = tuple(PurePosixPath(item) for item in source_protected)
    evidence_paths = set(evidence_protected)
    for name, expected_path in CANDIDATE_PIPELINE_PATHS.items():
        identity = value.get(name)
        if not isinstance(identity, dict) or identity.get("path") != expected_path:
            _fail(f"candidate pipeline {name} does not bind {expected_path!r}")
        candidate = PurePosixPath(expected_path)
        source_bound = any(
            candidate == root or candidate.is_relative_to(root) for root in source_roots
        )
        if not source_bound and expected_path not in evidence_paths:
            _fail(f"candidate pipeline {name} is absent from both protected path classes")
        _locked_repo_file(lock, identity, label=f"candidate pipeline {name}")


def _carrier_file_equal_to_builder(lock: LockContext, relpath: str) -> Path:
    """Prove a carrier-rooted consumer is byte-identical to exact source.

    ``wheel_assemble.py`` intentionally verifies the schema-v2 lock relative
    to its own ``REPO_ROOT``. It therefore has to execute from the evidence
    carrier, not the older artifact-source checkout. This equality gate keeps
    that lifecycle requirement from turning into post-source build-code drift.
    """

    normalized = _safe_relpath(relpath, label="carrier/source continuity path")
    carrier = lock.repo_root.joinpath(*PurePosixPath(normalized).parts)
    builder = lock.input_root.joinpath(*PurePosixPath(normalized).parts)
    carrier_sha, carrier_size = _sha256_regular(carrier)
    builder_sha, builder_size = _sha256_regular(builder)
    carrier_mode = f"{stat.S_IMODE(carrier.lstat().st_mode):04o}"
    builder_mode = f"{stat.S_IMODE(builder.lstat().st_mode):04o}"
    if (carrier_sha, carrier_size, carrier_mode) != (
        builder_sha,
        builder_size,
        builder_mode,
    ):
        _fail(f"evidence-carrier consumer differs from artifact source: {normalized}")
    return carrier


def _wheel_assembler_from_carrier(lock: LockContext) -> Path:
    for relpath in WHEEL_ASSEMBLER_CARRIER_PATHS:
        _carrier_file_equal_to_builder(lock, relpath)
    pyproject = lock.input_root / "pyproject.toml"
    try:
        metadata = tomllib.loads(
            _read_regular(pyproject, label="artifact-source pyproject.toml").decode("utf-8")
        )
    except (UnicodeDecodeError, tomllib.TOMLDecodeError) as exc:
        _fail(f"artifact-source pyproject.toml is invalid: {exc}")
    project = metadata.get("project")
    readme = project.get("readme", "README.md") if isinstance(project, dict) else None
    if not isinstance(readme, str):
        _fail("artifact-source project.readme must be one repository-relative path")
    _carrier_file_equal_to_builder(lock, readme)
    return lock.repo_root / "scripts/factory/wheel_assemble.py"


def _run(
    argv: Sequence[str],
    *,
    cwd: Path,
    env: dict[str, str] | None = None,
    stdout_path: Path | None = None,
) -> subprocess.CompletedProcess[str]:
    if not argv:
        _fail("refusing empty command")
    # Never echo command arguments: F0 is allowed to receive secret *file paths*
    # and future locked commands may grow other sensitive operands.  The
    # executable identity and argument count are sufficient operational proof;
    # the exact argv is lock/receipt-bound elsewhere.
    print(f"[phase3-candidate] exec: {Path(str(argv[0])).name} argc={len(argv)}")
    completed = subprocess.run(
        [str(item) for item in argv],
        cwd=cwd,
        env=env,
        check=False,
        capture_output=True,
        text=True,
    )
    if stdout_path is not None:
        _write_exclusive(stdout_path, completed.stdout.encode())
    if completed.returncode != 0:
        stderr_sha = hashlib.sha256(completed.stderr.encode()).hexdigest()
        _fail(
            f"candidate command failed rc={completed.returncode}: "
            f"{Path(str(argv[0])).name}: stderr_sha256={stderr_sha}"
        )
    return completed


def _run_with_secret_stdin(
    argv: Sequence[str],
    *,
    cwd: Path,
    input_bytes: bytes,
    env: dict[str, str] | None = None,
) -> subprocess.CompletedProcess[bytes]:
    """Run a command with secret bytes on stdin without rendering either."""

    if not argv or not input_bytes:
        _fail("refusing empty secret-stdin command or payload")
    print(f"[phase3-candidate] exec: {Path(str(argv[0])).name} argc={len(argv)} stdin=redacted")
    completed = subprocess.run(
        [str(item) for item in argv],
        cwd=cwd,
        env=env,
        check=False,
        capture_output=True,
        input=input_bytes,
    )
    if completed.returncode != 0:
        stderr_sha = hashlib.sha256(completed.stderr).hexdigest()
        _fail(
            f"candidate command failed rc={completed.returncode}: "
            f"{Path(str(argv[0])).name}: stderr_sha256={stderr_sha}"
        )
    return completed


def _run_cleanup(argv: Sequence[str], *, cwd: Path) -> str | None:
    """Best-effort one scoped cleanup command, returning hash-only failure evidence."""

    if not argv:
        return "empty-cleanup-command"
    completed = subprocess.run(
        [str(item) for item in argv],
        cwd=cwd,
        check=False,
        capture_output=True,
        text=True,
    )
    if completed.returncode == 0:
        return None
    stderr_sha = hashlib.sha256(completed.stderr.encode()).hexdigest()
    return f"rc={completed.returncode}:stderr_sha256={stderr_sha}"


def _output_bytes(value: str | bytes) -> bytes:
    return value if isinstance(value, bytes) else value.encode()


def _command_output_sha256(completed: subprocess.CompletedProcess[str | bytes]) -> str:
    digest = hashlib.sha256(b"metricguard-phase3-command-output-v1\x00")
    digest.update(b"stdout\x00")
    digest.update(_output_bytes(completed.stdout))
    digest.update(b"\x00stderr\x00")
    digest.update(_output_bytes(completed.stderr))
    return digest.hexdigest()


def _parse_json_document(raw: bytes, *, label: str) -> object:
    if not raw or len(raw) > _MAX_JSON_BYTES:
        _fail(f"{label} is empty or oversized")
    try:
        value = json.loads(
            raw,
            object_pairs_hook=_strict_object,
            parse_constant=_reject_constant,
        )
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        _fail(f"{label} is not strict JSON: {exc}")
    if not isinstance(value, (dict, list)):
        _fail(f"{label} must be a JSON object or array")
    return value


def _validate_tiny_scan_json(raw: bytes, *, label: str) -> dict[str, object]:
    """Prove the runtime scanned one file and emitted the expected real finding."""

    value = _parse_json_document(raw, label=label)
    if not isinstance(value, dict):
        _fail(f"{label} must be a JSON object")
    summary = value.get("summary")
    findings = value.get("findings")
    if not isinstance(summary, dict) or summary.get("files_scanned") != 1:
        _fail(f"{label} did not scan exactly one file")
    if not isinstance(findings, list) or not findings:
        _fail(f"{label} contains no findings")
    expected_hits = 0
    for finding in findings:
        if not isinstance(finding, dict):
            _fail(f"{label} contains a malformed finding")
        file_path = finding.get("file_path")
        if (
            finding.get("rule_id") == "MG-PY-001"
            and isinstance(file_path, str)
            and PurePosixPath(file_path.replace("\\", "/")).name == "tiny.py"
        ):
            expected_hits += 1
    if expected_hits < 1:
        _fail(f"{label} lacks the expected MG-PY-001 finding for tiny.py")
    return {
        "expected_rule_hits": expected_hits,
        "expected_rule_id": "MG-PY-001",
        "files_scanned": 1,
        "fixture_basename": "tiny.py",
    }


def _load_smoke_license(path: Path) -> tuple[bytes, str]:
    if path.name != _SMOKE_LICENSE_BASENAME:
        _fail(f"smoke license input must be named {_SMOKE_LICENSE_BASENAME}")
    raw = _read_regular(
        path,
        label="customer.mglicense smoke input",
        maximum=_MAX_SMOKE_LICENSE_BYTES,
    )
    if not raw:
        _fail("customer.mglicense smoke input is empty")
    return raw, hashlib.sha256(raw).hexdigest()


def _verify_smoke_license_unchanged(path: Path, expected_sha256: str) -> None:
    actual, size = _sha256_regular(path)
    if actual != expected_sha256 or size <= 0 or size > _MAX_SMOKE_LICENSE_BYTES:
        _fail("customer.mglicense smoke input changed during the runtime gate")


def _rulepack_path_from_probe(
    completed: subprocess.CompletedProcess[str],
    *,
    expected_basename: str,
    installed_prefix: Path | None = None,
) -> str:
    lines = completed.stdout.splitlines()
    if len(lines) != 1 or not lines[0] or any(ord(char) < 32 for char in lines[0]):
        _fail("installed rulepack path probe returned a malformed path")
    path = Path(lines[0])
    if not path.is_absolute() or path.name != expected_basename or path.suffix != ".mgrules":
        _fail("installed rulepack path probe differs from the locked pack basename")
    if installed_prefix is not None:
        try:
            path.relative_to(installed_prefix)
        except ValueError:
            _fail("installed rulepack path escapes the protected runtime prefix")
    return str(path)


def _state_file_records(root: Path) -> list[dict[str, str]]:
    """Return only private state names, modes, and digests; reject links/special files."""

    absolute = _lexical_absolute(root)
    descriptor = _open_directory(absolute)
    os.close(descriptor)
    root_info = absolute.lstat()
    if stat.S_IMODE(root_info.st_mode) & 0o077 or root_info.st_uid != os.geteuid():
        _fail("smoke state directory is not private to the runtime user")
    records: list[dict[str, str]] = []
    for current, directories, filenames in os.walk(absolute, followlinks=False):
        directories.sort()
        filenames.sort()
        current_path = Path(current)
        for directory in directories:
            info = (current_path / directory).lstat()
            if (
                not stat.S_ISDIR(info.st_mode)
                or stat.S_ISLNK(info.st_mode)
                or stat.S_IMODE(info.st_mode) & 0o077
                or info.st_uid != os.geteuid()
            ):
                _fail("smoke state contains a linked, special, or non-private directory")
        for filename in filenames:
            path = current_path / filename
            info = path.lstat()
            if (
                not stat.S_ISREG(info.st_mode)
                or info.st_nlink != 1
                or stat.S_IMODE(info.st_mode) & 0o077
                or info.st_uid != os.geteuid()
            ):
                _fail("smoke state contains a linked, special, or non-private file")
            digest, _size = _sha256_regular(path)
            records.append(
                {
                    "name": path.relative_to(absolute).as_posix(),
                    "mode": f"{stat.S_IMODE(info.st_mode):04o}",
                    "sha256": digest,
                }
            )
    return _validate_state_file_records(records, label="smoke state")


def _validate_state_file_records(value: object, *, label: str) -> list[dict[str, str]]:
    if not isinstance(value, list) or not value or len(value) > 1024:
        _fail(f"{label} file record list is empty, malformed, or oversized")
    records: list[dict[str, str]] = []
    names: set[str] = set()
    for item in value:
        if not isinstance(item, dict) or set(item) != {"name", "mode", "sha256"}:
            _fail(f"{label} file record field set is noncanonical")
        name = _safe_relpath(item.get("name"), label=f"{label} file name")
        mode = item.get("mode")
        digest = item.get("sha256")
        if (
            name in names
            or not isinstance(mode, str)
            or not re.fullmatch(r"[0-7]{4}", mode)
            or int(mode, 8) & 0o077
            or not isinstance(digest, str)
            or not _SHA256_RE.fullmatch(digest)
        ):
            _fail(f"{label} contains a duplicate or unsafe state-file identity")
        names.add(name)
        records.append({"name": name, "mode": mode, "sha256": digest})
    if not _REQUIRED_LICENSE_STATE_FILES.issubset(names):
        _fail(f"{label} omits required installed-license state files")
    if _SMOKE_LICENSE_BASENAME in names:
        _fail(f"{label} retained the source customer.mglicense bundle")
    if records != sorted(records, key=lambda item: item["name"]):
        _fail(f"{label} state-file identities are not sorted")
    return records


def _validate_command_output_hashes(value: object, *, expected: frozenset[str], label: str) -> None:
    if not isinstance(value, dict) or set(value) != expected:
        _fail(f"{label} command-output hash field set is noncanonical")
    if any(not isinstance(item, str) or not _SHA256_RE.fullmatch(item) for item in value.values()):
        _fail(f"{label} contains an invalid command-output digest")


def _require_lock_binding(value: object, lock: LockContext, *, label: str) -> None:
    if not isinstance(value, dict):
        _fail(f"{label} has no lock binding")
    expected = lock.binding()
    if value != expected:
        _fail(f"{label} uses a different lock/source/epoch/family binding")


def _helper_lock_binding(lock: LockContext) -> dict[str, str]:
    return {
        "file_sha256": lock.file_sha256,
        "payload_sha256": lock.payload_sha256,
        "artifact_source_commit": lock.source_commit,
    }


def _payload_digest(payload: dict[str, Any]) -> str:
    encoded = json.dumps(
        payload,
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
    ).encode()
    return hashlib.sha256(encoded).hexdigest()


def _validate_post_lock_f0_report(
    report: dict[str, Any],
    manifest: dict[str, Any],
    lock: LockContext,
    *,
    target_name: str,
    replica: str,
    manifest_path: Path,
    lib_path: Path,
) -> dict[str, Any]:
    """Validate a fresh, production-stamped F0 report.

    This deliberately does not compare the report to
    ``lock.compile_inputs.f0_report``.  That file is the final pre-freeze GO
    input; this report is a distinct post-freeze output.
    """

    if report.get("filters_active") is not False:
        _fail("post-lock F0 report used build filters")
    if report.get("build_environment") != _target(lock, target_name)["build_environment"]:
        _fail("post-lock F0 report build environment differs from the locked target")
    if report.get("verdict") != "GO":
        _fail(f"post-lock F0 verdict must be exact GO, got {report.get('verdict')!r}")
    if any(
        report.get(field) != []
        for field in ("failures", "manifest_problems", "postflight_failures")
    ):
        _fail("post-lock F0 report contains failures")
    git_proof = report.get("git_proof")
    if not isinstance(git_proof, dict) or any(
        git_proof.get(field) != lock.source_commit
        for field in ("full_sha", "head", "post_run_head", "pinned_sha_arg")
    ):
        _fail("post-lock F0 source commit differs from artifact_source_commit")
    carrier_preflight = (
        git_proof.get("protected_carrier_preflight")
        if isinstance(git_proof, dict)
        else None
    )
    carrier_postflight = (
        git_proof.get("protected_carrier_postflight")
        if isinstance(git_proof, dict)
        else None
    )
    if (
        not isinstance(carrier_preflight, dict)
        or carrier_preflight != carrier_postflight
        or set(carrier_preflight)
        != {"expected_sha", "observed_sha", "status_porcelain_empty"}
        or not isinstance(carrier_preflight.get("expected_sha"), str)
        or not _COMMIT_RE.fullmatch(carrier_preflight["expected_sha"])
        or carrier_preflight.get("observed_sha") != carrier_preflight["expected_sha"]
        or carrier_preflight.get("status_porcelain_empty") is not True
    ):
        _fail("post-lock F0 report lacks exact pre/post protected-carrier proof")
    if (
        git_proof.get("pre_run_status_porcelain_empty") is not True
        or git_proof.get("post_run_status_porcelain_empty") is not True
    ):
        _fail("post-lock F0 lacks clean pre/post source proof")

    identity = report.get("build_identity_embed")
    if (
        not isinstance(identity, dict)
        or identity.get("embedded") is not True
        or identity.get("record") != "BUILD_IDENTITY_EMBED_RECORD"
        or identity.get("schema_version") != 2
        or identity.get("binding_kind") != "EXACT_ARTIFACT_INPUT_LOCK_FILE_SHA256"
        or identity.get("target") != "metricguard/core/_build_info.py"
        or not isinstance(identity.get("after_sha256"), str)
        or not _SHA256_RE.fullmatch(identity["after_sha256"])
    ):
        _fail("post-lock F0 lacks the production identity stamp")
    values = identity.get("values")
    expected_values = {
        "IS_PRODUCTION_BUILD": True,
        "ENGINE_VERSION": lock.version,
        "ENGINE_COMMIT": lock.source_commit,
        "ARTIFACT_FAMILY_ID": lock.family_id,
        "ARTIFACT_INPUT_LOCK_SHA256": lock.file_sha256,
    }
    if values != expected_values:
        _fail("post-lock F0 does not contain the exact five-field production identity")
    output = identity.get("post_lock_output")
    if not isinstance(output, dict) or set(output) != {"payload", "payload_sha256"}:
        _fail("post-lock F0 report does not embed the canonical cycle-free output payload")
    payload = output.get("payload")
    if not isinstance(payload, dict) or set(payload) != {
        "candidate_only",
        "counted",
        "target",
        "replica",
        "invocation_id",
        "builder_id",
        "runner_attestation_sha256",
        "artifact_input_lock",
        "artifact_family_id",
        "source_date_epoch",
        "artifact_version",
        "engine_build_id",
        "build_version",
        "values",
        "source",
    }:
        _fail("post-lock F0 embedded payload has a noncanonical field set")
    if output.get("payload_sha256") != _payload_digest(payload):
        _fail("post-lock F0 embedded payload digest is invalid")
    builder_base = _target_builder_base(
        lock,
        _target(lock, target_name),
        replica=replica,
    )
    if (
        payload.get("candidate_only") is not True
        or payload.get("counted") is not True
        or payload.get("target") != target_name
        or payload.get("replica") != replica
        or not isinstance(payload.get("builder_id"), str)
        or not _SAFE_NAME_RE.fullmatch(payload["builder_id"])
        or payload.get("runner_attestation_sha256") != builder_base["sha256"]
        or payload.get("artifact_input_lock") != _helper_lock_binding(lock)
        or payload.get("artifact_family_id") != lock.family_id
        or payload.get("source_date_epoch") != lock.source_date_epoch
        or payload.get("artifact_version") != lock.version
        or payload.get("values") != expected_values
        or payload.get("source")
        != {"path": "metricguard/core/_build_info.py", "sha256": identity.get("after_sha256")}
    ):
        _fail("post-lock F0 embedded payload differs from target/lock/stamp/source")
    if payload.get("build_version") not in {"3.11", "3.12", "3.13"}:
        _fail("post-lock F0 embedded payload build version is invalid")
    for name in ("engine_build_id", "invocation_id"):
        if not isinstance(payload.get(name), str) or not _SAFE_NAME_RE.fullmatch(payload[name]):
            _fail(f"post-lock F0 embedded payload {name} is invalid")
    if payload["engine_build_id"] != f"{lock.version}+{lock.source_commit[:9]}":
        _fail("post-lock F0 engine build ID differs from version/source identity")

    summary = report.get("manifest_summary")
    if (
        not isinstance(summary, dict)
        or not isinstance(summary.get("path"), str)
        or Path(summary["path"]).resolve() != manifest_path.resolve()
        or summary.get("file_count") != manifest.get("file_count")
    ):
        _fail("post-lock F0 report/manifest identity is inconsistent")
    entries = manifest.get("compiled_modules")
    if not isinstance(entries, list):
        _fail("post-lock F0 manifest has no compiled_modules list")
    build_info_entries = [
        item
        for item in entries
        if isinstance(item, dict) and item.get("path") == "metricguard/core/_build_info.py"
    ]
    if (
        len(build_info_entries) != 1
        or build_info_entries[0].get("sha256") != identity["after_sha256"]
    ):
        _fail("post-lock F0 manifest does not bind the stamped build-info source")
    workdir = report.get("workdir")
    if (
        not isinstance(workdir, str)
        or (Path(workdir) / f"v{payload['build_version']}" / "lib").resolve() != lib_path.resolve()
    ):
        _fail("post-lock F0 selected lib does not match the report workdir")

    pin = report.get("pin_embed")
    if (
        not isinstance(pin, dict)
        or pin.get("engine_build_id") != f"{lock.version}+{lock.source_commit[:9]}"
        or pin.get("restore", {}).get("clean_after_restore") is not True
    ):
        _fail("post-lock F0 lacks a restored production pin transaction")
    if identity.get("restore", {}).get("clean_after_restore") is not True:
        _fail("post-lock F0 lacks a restored production identity transaction")
    for field in ("pin_self_check", "production_identity_self_check"):
        checks = report.get(field)
        if not isinstance(checks, dict) or set(checks) != {"3.11", "3.12", "3.13"}:
            _fail(f"post-lock F0 {field} must cover Python 3.11/3.12/3.13")
        if any(
            not isinstance(item, dict) or item.get("ok") is not True for item in checks.values()
        ):
            _fail(f"post-lock F0 {field} contains a failed self-check")
    for field in ("abi3_audit", "import_smoke"):
        value = report.get(field)
        if not isinstance(value, dict) or set(value) != {"3.11", "3.12", "3.13"}:
            _fail(f"post-lock F0 {field} must cover the full interpreter matrix")
    if any(item.get("ok") is not True for item in report["abi3_audit"].values()):
        _fail("post-lock F0 contains an abi3 audit failure")
    for per_build in report["import_smoke"].values():
        if not isinstance(per_build, dict):
            _fail("post-lock F0 import-smoke shape is invalid")
        for result in per_build.values():
            if (
                not isinstance(result, dict)
                or result.get("skipped")
                or result.get("harness_error")
                or result.get("fail", 0) != 0
                or result.get("missing")
            ):
                _fail("post-lock F0 import-smoke matrix is incomplete or failed")
    return output


def _copy_tree(source: Path, destination: Path) -> dict[str, Any]:
    source_root = _lexical_absolute(source)
    source_manifest = _tree_manifest(source_root)
    _prepare_empty_dir(destination, must_not_exist=True)
    for entry in source_manifest["entries"]:
        rel = _safe_relpath(entry["path"], label="tree entry")
        src = source_root.joinpath(*PurePosixPath(rel).parts)
        dst = destination.joinpath(*PurePosixPath(rel).parts)
        _copy_exclusive(src, dst, mode=int(str(entry["mode"]), 8))
    copied = _tree_manifest(destination)
    if copied != source_manifest:
        _fail("post-lock F0 tree changed while staging")
    return copied


def _tree_receipt_identity(root: Path, *, relative_path: str) -> dict[str, Any]:
    manifest = _tree_manifest(root)
    transported_entries = [
        {
            "path": item["path"],
            "sha256": item["sha256"],
            "size_bytes": item["size_bytes"],
        }
        for item in manifest["entries"]
    ]
    return {
        "path": _safe_relpath(relative_path, label="provenance tree path"),
        # GitHub's artifact transport does not preserve executable bits. This
        # identity intentionally covers the complete path+byte set; executable
        # modes were already gated before upload and are carried inside the
        # wheel/OCI artifact formats themselves.
        "sha256": _payload_digest({"entries": transported_entries}),
        "file_count": manifest["file_count"],
        "size_bytes": manifest["size_bytes"],
    }


def _receipt_file(
    receipt_path: Path,
    identity: object,
    *,
    label: str,
) -> tuple[Path, str, int]:
    if not isinstance(identity, dict):
        _fail(f"{label} identity is missing")
    relpath = _safe_relpath(identity.get("path"), label=f"{label}.path")
    path = receipt_path.parent.joinpath(*PurePosixPath(relpath).parts)
    digest, size = _sha256_regular(path)
    if digest != identity.get("sha256") or size != identity.get("size_bytes"):
        _fail(f"{label} bytes differ from receipt")
    return path, digest, size


def _validate_f0_receipt_document(
    receipt: dict[str, Any],
    *,
    lock: LockContext,
    target_name: str,
    replica: str,
) -> dict[str, Any]:
    """Validate the direct receipt envelope without dereferencing its outputs."""

    if set(receipt) != {
        "record",
        "schema_version",
        "payload",
        "payload_sha256",
        "report",
        "manifest",
        "compiled_lib",
    }:
        _fail("standalone F0 receipt has a noncanonical top-level field set")
    if (
        receipt.get("record") != "POST_LOCK_F0_PRODUCTION_OUTPUT"
        or receipt.get("schema_version") != SCHEMA_VERSION
    ):
        _fail("standalone F0 receipt record/schema is invalid")
    payload = receipt.get("payload")
    payload_keys = {
        "candidate_only",
        "counted",
        "target",
        "replica",
        "invocation_id",
        "builder_id",
        "runner_attestation_sha256",
        "artifact_input_lock",
        "artifact_family_id",
        "source_date_epoch",
        "artifact_version",
        "engine_build_id",
        "build_version",
        "values",
        "source",
    }
    expected_values = {
        "IS_PRODUCTION_BUILD": True,
        "ENGINE_VERSION": lock.version,
        "ENGINE_COMMIT": lock.source_commit,
        "ARTIFACT_FAMILY_ID": lock.family_id,
        "ARTIFACT_INPUT_LOCK_SHA256": lock.file_sha256,
    }
    target = _target(lock, target_name)
    builder_base = _target_builder_base(lock, target, replica=replica)
    source = payload.get("source") if isinstance(payload, dict) else None
    if (
        not isinstance(payload, dict)
        or set(payload) != payload_keys
        or receipt.get("payload_sha256") != _payload_digest(payload)
        or payload.get("candidate_only") is not True
        or payload.get("counted") is not True
        or payload.get("target") != target_name
        or payload.get("replica") != replica
        or not isinstance(payload.get("builder_id"), str)
        or not _SAFE_NAME_RE.fullmatch(payload["builder_id"])
        or payload.get("runner_attestation_sha256") != builder_base["sha256"]
        or payload.get("artifact_input_lock") != _helper_lock_binding(lock)
        or payload.get("artifact_family_id") != lock.family_id
        or payload.get("source_date_epoch") != lock.source_date_epoch
        or payload.get("artifact_version") != lock.version
        or payload.get("engine_build_id") != f"{lock.version}+{lock.source_commit[:9]}"
        or payload.get("build_version") not in {"3.11", "3.12", "3.13"}
        or payload.get("values") != expected_values
        or not isinstance(source, dict)
        or set(source) != {"path", "sha256"}
        or source.get("path") != "metricguard/core/_build_info.py"
        or not isinstance(source.get("sha256"), str)
        or not _SHA256_RE.fullmatch(source["sha256"])
        or not isinstance(payload.get("invocation_id"), str)
        or not _SAFE_NAME_RE.fullmatch(payload["invocation_id"])
    ):
        _fail("standalone F0 receipt payload is not the exact counted lock binding")
    for label, identity in (
        ("report", receipt.get("report")),
        ("manifest", receipt.get("manifest")),
    ):
        if (
            not isinstance(identity, dict)
            or set(identity) != {"basename", "sha256", "size_bytes"}
            or not isinstance(identity.get("basename"), str)
            or Path(identity["basename"]).name != identity["basename"]
            or identity["basename"] in {"", ".", ".."}
            or not isinstance(identity.get("sha256"), str)
            or not _SHA256_RE.fullmatch(identity["sha256"])
            or isinstance(identity.get("size_bytes"), bool)
            or not isinstance(identity.get("size_bytes"), int)
            or identity["size_bytes"] <= 0
        ):
            _fail(f"standalone F0 {label} identity is invalid")
    compiled_lib = receipt.get("compiled_lib")
    if (
        not isinstance(compiled_lib, dict)
        or set(compiled_lib) != {"path", "sha256", "file_count", "size_bytes"}
        or compiled_lib.get("path") != "lib"
        or not isinstance(compiled_lib.get("sha256"), str)
        or not _SHA256_RE.fullmatch(compiled_lib["sha256"])
        or isinstance(compiled_lib.get("file_count"), bool)
        or not isinstance(compiled_lib.get("file_count"), int)
        or compiled_lib["file_count"] <= 0
        or isinstance(compiled_lib.get("size_bytes"), bool)
        or not isinstance(compiled_lib.get("size_bytes"), int)
        or compiled_lib["size_bytes"] <= 0
    ):
        _fail("standalone F0 compiled_lib identity is invalid")
    return payload


def _verify_named_receipt_output(
    path: Path,
    identity: dict[str, Any],
    *,
    label: str,
) -> Path:
    if path.name != identity["basename"]:
        _fail(f"{label} basename differs from the direct F0 receipt")
    digest, size = _sha256_regular(path)
    if digest != identity["sha256"] or size != identity["size_bytes"]:
        _fail(f"{label} bytes differ from the direct F0 receipt")
    return _lexical_absolute(path)


def validate_f0_receipt(
    receipt_path: Path,
    *,
    lock: LockContext,
    target_name: str,
    replica: str,
    report_path: Path | None = None,
    manifest_path: Path | None = None,
    lib_path: Path | None = None,
) -> dict[str, Any]:
    receipt = _read_json(receipt_path, label="post-lock F0 production receipt")
    payload = _validate_f0_receipt_document(
        receipt, lock=lock, target_name=target_name, replica=replica
    )
    report_identity = receipt["report"]
    manifest_identity = receipt["manifest"]
    selected_report = report_path or receipt_path.parent / report_identity["basename"]
    selected_manifest = manifest_path or receipt_path.parent / manifest_identity["basename"]
    selected_lib = lib_path or receipt_path.parent / "lib"
    selected_report = _verify_named_receipt_output(
        selected_report, report_identity, label="F0 report"
    )
    selected_manifest = _verify_named_receipt_output(
        selected_manifest, manifest_identity, label="F0 manifest"
    )
    lib_fd = _open_directory(selected_lib)
    os.close(lib_fd)
    selected_lib = _lexical_absolute(selected_lib)
    if selected_lib.name != "lib":
        _fail("post-lock F0 selected lib directory must be named exactly 'lib'")
    report = _read_json(selected_report, label="post-lock F0 report")
    manifest = _read_json(selected_manifest, label="post-lock F0 manifest")
    embedded = _validate_post_lock_f0_report(
        report,
        manifest,
        lock,
        target_name=target_name,
        replica=replica,
        manifest_path=selected_manifest,
        lib_path=selected_lib,
    )
    if receipt.get("payload") != embedded.get("payload") or receipt.get(
        "payload_sha256"
    ) != embedded.get("payload_sha256"):
        _fail("standalone F0 receipt payload differs from the report-embedded payload")
    lib_identity = receipt["compiled_lib"]
    records = report.get("builds", {}).get(payload["build_version"])
    workdir = report.get("workdir")
    if not isinstance(records, list) or not records or not isinstance(workdir, str):
        _fail("post-lock F0 report cannot project the selected compiled-lib outputs")
    original_lib = Path(workdir) / f"v{payload['build_version']}" / "lib"
    entries: list[dict[str, Any]] = []
    seen: set[str] = set()
    for record in records:
        if not isinstance(record, dict) or not isinstance(record.get("path"), str):
            _fail("post-lock F0 build record is malformed")
        if record.get("status") == "interpreted-by-policy":
            relpath = _safe_relpath(record["path"], label="interpreted F0 output")
        elif record.get("status") in {"ok", "cached"}:
            so_path = record.get("so_path")
            if not isinstance(so_path, str):
                _fail("post-lock F0 compiled record lacks so_path")
            try:
                relpath = Path(so_path).relative_to(original_lib).as_posix()
            except ValueError:
                _fail("post-lock F0 compiled record escapes its original lib tree")
            _safe_relpath(relpath, label="compiled F0 output")
        else:
            _fail("post-lock F0 selected build contains an unsuccessful output")
        if relpath in seen:
            _fail(f"post-lock F0 selected build repeats output {relpath}")
        seen.add(relpath)
        path = selected_lib.joinpath(*PurePosixPath(relpath).parts)
        digest, size = _sha256_regular(path)
        if record.get("status") in {"ok", "cached"} and (
            record.get("so_sha256") != digest or record.get("so_bytes") != size
        ):
            _fail(f"post-lock F0 build record identity drifted for {relpath}")
        entries.append({"path": relpath, "sha256": digest, "size_bytes": size})
    entries.sort(key=lambda item: str(item["path"]))
    actual_tree = {
        "path": "lib",
        "sha256": _payload_digest({"entries": entries}),
        "file_count": len(entries),
        "size_bytes": sum(int(item["size_bytes"]) for item in entries),
    }
    for key in ("path", "sha256", "file_count", "size_bytes"):
        if actual_tree[key] != lib_identity.get(key):
            _fail(f"post-lock F0 lib tree {key} differs from receipt")
    return {
        "receipt": receipt,
        "payload": payload,
        "report_path": selected_report,
        "manifest_path": selected_manifest,
        "lib_path": selected_lib,
    }


def _target_tool_paths(
    values: list[str],
    *,
    lock: LockContext,
    target_name: str,
) -> dict[str, Path]:
    target = _target(lock, target_name)
    expected = target.get("toolchains")
    if not isinstance(expected, list) or not expected:
        _fail("target has no exact toolchain list")
    result: dict[str, Path] = {}
    for value in values:
        name, separator, raw_path = value.partition("=")
        if not separator or name not in expected or not raw_path or name in result:
            _fail("--tool must bind every target toolchain exactly once as NAME=PATH")
        result[name] = _lexical_absolute(Path(raw_path))
    if set(result) != set(expected):
        _fail(f"--tool must bind exactly the target toolchains: {expected}")
    for name, path in result.items():
        _locked_tool(lock, target_name=target_name, tool_name=name, executable=path)
    return result


def execute_helper(
    *,
    lock: LockContext,
    target_name: str,
    replica: str,
    helper_name: str,
    invocation_id: str,
    build_id: str,
    tool_paths: dict[str, Path],
    offline_inputs_dir: Path,
    output_dir: Path,
) -> dict[str, Any]:
    """Execute one exact lock command on an externally network-isolated runner."""

    if (
        target_name not in TARGETS
        or replica not in REPLICAS
        or helper_name not in HELPERS
        or not _SAFE_NAME_RE.fullmatch(invocation_id)
        or not _SAFE_NAME_RE.fullmatch(build_id)
    ):
        _fail("helper execution identity is invalid")
    if os.environ.get("MG_PHASE3_NETWORK_ISOLATED") != "1":
        _fail("counted helper execution requires MG_PHASE3_NETWORK_ISOLATED=1")
    target = _target(lock, target_name)
    offline_receipt, dependency_paths, offline_receipt_sha256 = (
        _validate_offline_input_receipt(
            offline_inputs_dir,
            lock=lock,
            target_name=target_name,
            replica=replica,
        )
    )
    expected_tool_names = target.get("toolchains")
    if not isinstance(expected_tool_names, list) or set(tool_paths) != set(expected_tool_names):
        _fail("helper executor lacks the exact target toolchain map")
    projection = target.get("helpers", {}).get(helper_name)
    command = projection.get("build_command") if isinstance(projection, dict) else None
    identity = target.get("identity")
    if not isinstance(identity, dict):
        _fail("lock helper target identity is malformed")
    expected_command = [
        "python-runtime",
        "scripts/factory/build_post_lock_helper.py",
        "--helper",
        helper_name,
        "--os",
        str(identity.get("os")),
        "--architecture",
        str(identity.get("architecture")),
        "--rid",
        str(identity.get("rid")),
        "--output-name",
        helper_name,
    ]
    if (
        not isinstance(projection, dict)
        or set(projection) != {"sources", "build_config", "build_command", "output_name"}
        or not isinstance(command, list)
        or command != expected_command
    ):
        _fail(f"lock helper projection does not invoke the exact offline driver: {helper_name}")

    executable_matches = [
        path for name, path in tool_paths.items() if command[0] in {name, path.name, str(path)}
    ]
    if len(executable_matches) != 1:
        _fail(
            f"locked {helper_name} build command must name exactly one locked "
            "toolchain executable as argv[0]"
        )
    driver = _locked_repo_file(
        lock,
        lock.record["candidate_pipeline"]["helper_build_driver"],
        label="post-lock helper build driver",
    )
    if command[1] != lock.record["candidate_pipeline"]["helper_build_driver"]["path"]:
        _fail(f"locked {helper_name} command names a different helper build driver")
    executed_argv = [str(executable_matches[0]), str(driver), *command[2:]]
    output = _prepare_empty_dir(output_dir, must_not_exist=True)
    artifact = output / HELPER_BASENAMES[helper_name]
    tool_environment: dict[str, str] = {}
    for env_name, tool_name in _HELPER_TOOL_ENVIRONMENTS[helper_name].items():
        path = tool_paths.get(tool_name)
        if path is None:
            _fail(f"target lacks required {helper_name} toolchain {tool_name!r}")
        tool_environment[env_name] = str(path)
    consumer = _HELPER_DEPENDENCY_CONSUMERS[helper_name]
    env = {
        "PATH": os.pathsep.join(sorted({str(path.parent) for path in tool_paths.values()})),
        "SOURCE_DATE_EPOCH": str(lock.source_date_epoch),
        "PYTHONHASHSEED": "0",
        "TZ": "UTC",
        "LC_ALL": "C",
        "LANG": "C",
        "MG_PHASE3_NETWORK_ISOLATED": "1",
        "MG_PHASE3_HELPER_OUTPUT_PATH": str(artifact),
        "MG_PHASE3_SOURCE_ROOT": str(lock.input_root),
        _HELPER_DEPENDENCY_ENVIRONMENTS[helper_name]: str(dependency_paths[consumer]),
        **tool_environment,
        **target["build_environment"],
    }
    if helper_name == "csharp_ssa":
        packages_lock = dependency_paths[consumer] / "packages.lock.json"
        _sha256_regular(packages_lock)
        env["MG_PHASE3_CSHARP_PACKAGES_LOCK"] = str(packages_lock)
    completed = _run(executed_argv, cwd=lock.input_root, env=env)
    artifact_sha, artifact_size = _sha256_regular(artifact)
    if artifact_size <= 0:
        _fail(f"locked {helper_name} command produced an empty helper")
    try:
        driver_summary = json.loads(
            completed.stdout,
            object_pairs_hook=_strict_object,
            parse_constant=_reject_constant,
        )
    except json.JSONDecodeError as exc:
        _fail(f"locked {helper_name} driver emitted invalid JSON: {exc}")
    expected_summary_keys = {
        "commands",
        "dependency_root",
        "executables",
        "helper",
        "output",
        "source_date_epoch",
        "source_tree_sha256",
        "target",
        "version",
    }
    if (
        not isinstance(driver_summary, dict)
        or set(driver_summary) != expected_summary_keys
        or driver_summary.get("helper") != helper_name
        or driver_summary.get("source_date_epoch") != lock.source_date_epoch
        or driver_summary.get("version") != lock.version
        or driver_summary.get("target")
        != {
            "architecture": identity["architecture"],
            "build_environment": target["build_environment"],
            "os": identity["os"],
            "rid": identity["rid"],
        }
        or driver_summary.get("output")
        != {
            "basename": HELPER_BASENAMES[helper_name],
            "sha256": artifact_sha,
            "size_bytes": artifact_size,
        }
    ):
        _fail(f"locked {helper_name} driver summary differs from the build contract")
    expected_executables = {
        tool_name: {
            **_locked_tool(
                lock,
                target_name=target_name,
                tool_name=tool_name,
                executable=tool_paths[tool_name],
            ),
            "basename": tool_paths[tool_name].name,
        }
        for tool_name in _HELPER_TOOL_ENVIRONMENTS[helper_name].values()
    }
    # The driver names Java's runtime executable simply "java" while the
    # input-lock toolchain is named "java-runtime".
    normalized_executables = {
        ({"java": "java-runtime", "node": "node-runtime"}.get(name, name)): value
        for name, value in (driver_summary.get("executables") or {}).items()
    }
    for value in expected_executables.values():
        value.pop("name", None)
        value.pop("version", None)
    if normalized_executables != expected_executables:
        _fail(f"locked {helper_name} driver used a different toolchain executable")
    dependency_entry = offline_receipt["dependencies"][consumer]
    record = {
        "record": "POST_LOCK_HELPER_BUILD",
        "schema_version": SCHEMA_VERSION,
        "target": target_name,
        "replica": replica,
        "helper": helper_name,
        "source_commit": lock.source_commit,
        "source_date_epoch": lock.source_date_epoch,
        "artifact_family_id": lock.family_id,
        "invocation_id": invocation_id,
        "build_id": build_id,
        "toolchains": expected_tool_names,
        "build_environment": target["build_environment"],
        "network_mode": "offline",
        "builder_id": offline_receipt["builder_id"],
        "runner_attestation_sha256": offline_receipt["runner_attestation_sha256"],
        "offline_input_receipt_sha256": offline_receipt_sha256,
        "dependency_bundle": dependency_entry["bundle"],
        "argv": command,
        "input_projection": projection,
        "driver_summary": driver_summary,
        "output": {
            "basename": HELPER_BASENAMES[helper_name],
            "sha256": artifact_sha,
            "size_bytes": artifact_size,
        },
        "exit_code": completed.returncode,
    }
    _write_exclusive(output / "helper-build-record.json", _canonical_json(record))
    return record


def record_helpers(
    *,
    lock: LockContext,
    target_name: str,
    replica: str,
    artifacts: dict[str, Path],
    build_record_paths: dict[str, Path],
    offline_input_receipt_path: Path,
    production_stamp_receipt_path: Path,
    f0_report_path: Path,
    f0_manifest_path: Path,
    f0_lib_path: Path,
    invocation_id: str,
    build_id: str,
    output_dir: Path,
) -> dict[str, Any]:
    if (
        target_name not in TARGETS
        or replica not in REPLICAS
        or set(artifacts) != set(HELPERS)
        or set(build_record_paths) != set(HELPERS)
    ):
        _fail("helper producer requires the exact target, replica, and all four helpers")
    if not _SAFE_NAME_RE.fullmatch(invocation_id) or not _SAFE_NAME_RE.fullmatch(build_id):
        _fail("helper invocation/build ID must be a safe nonempty identifier")
    target = _target(lock, target_name)
    if offline_input_receipt_path.name != OFFLINE_INPUT_RECEIPT_BASENAME:
        _fail("helper producer requires the canonical offline input receipt basename")
    offline_receipt, _dependency_paths, offline_receipt_sha256 = (
        _validate_offline_input_receipt(
            offline_input_receipt_path.parent,
            lock=lock,
            target_name=target_name,
            replica=replica,
        )
    )
    helpers = target.get("helpers")
    if not isinstance(helpers, dict) or set(helpers) != set(HELPERS):
        _fail("lock target lacks the exact four-helper input projection")
    toolchains = target.get("toolchains")
    build_records: dict[str, dict[str, Any]] = {}
    build_record_shas: dict[str, str] = {}
    for helper_name in HELPERS:
        artifact_sha, artifact_size = _sha256_regular(artifacts[helper_name])
        item = _read_json(
            build_record_paths[helper_name], label=f"{helper_name} post-lock build record"
        )
        argv = item.get("argv")
        expected_record_keys = {
            "record",
            "schema_version",
            "target",
            "replica",
            "helper",
            "source_commit",
            "source_date_epoch",
            "artifact_family_id",
            "invocation_id",
            "build_id",
            "toolchains",
            "build_environment",
            "network_mode",
            "builder_id",
            "runner_attestation_sha256",
            "offline_input_receipt_sha256",
            "dependency_bundle",
            "argv",
            "input_projection",
            "driver_summary",
            "output",
            "exit_code",
        }
        output_identity = item.get("output")
        if (
            set(item) != expected_record_keys
            or item.get("record") != "POST_LOCK_HELPER_BUILD"
            or item.get("schema_version") != 1
            or item.get("target") != target_name
            or item.get("replica") != replica
            or item.get("helper") != helper_name
            or item.get("source_commit") != lock.source_commit
            or item.get("source_date_epoch") != lock.source_date_epoch
            or item.get("artifact_family_id") != lock.family_id
            or item.get("invocation_id") != invocation_id
            or item.get("build_id") != build_id
            or item.get("toolchains") != toolchains
            or item.get("build_environment") != target["build_environment"]
            or item.get("network_mode") != "offline"
            or item.get("builder_id") != offline_receipt["builder_id"]
            or item.get("runner_attestation_sha256")
            != offline_receipt["runner_attestation_sha256"]
            or item.get("offline_input_receipt_sha256") != offline_receipt_sha256
            or item.get("dependency_bundle")
            != offline_receipt["dependencies"][
                _HELPER_DEPENDENCY_CONSUMERS[helper_name]
            ]["bundle"]
            or not isinstance(item.get("driver_summary"), dict)
            or item.get("exit_code") != 0
            or argv != helpers[helper_name].get("build_command")
            or item.get("input_projection") != helpers[helper_name]
            or not isinstance(output_identity, dict)
            or set(output_identity) != {"basename", "sha256", "size_bytes"}
            or output_identity.get("basename") != HELPER_BASENAMES[helper_name]
            or output_identity.get("sha256") != artifact_sha
            or output_identity.get("size_bytes") != artifact_size
        ):
            _fail(f"post-lock {helper_name} build was not an exact offline success")
        build_records[helper_name] = item
        build_record_shas[helper_name], _ = _sha256_regular(build_record_paths[helper_name])

    staged_f0 = validate_f0_receipt(
        production_stamp_receipt_path,
        lock=lock,
        target_name=target_name,
        replica=replica,
        report_path=f0_report_path,
        manifest_path=f0_manifest_path,
        lib_path=f0_lib_path,
    )
    stamp_receipt_sha, _ = _sha256_regular(production_stamp_receipt_path)
    if staged_f0["payload"].get("engine_build_id") != build_id:
        _fail("helper build ID differs from the production-stamp receipt build ID")
    if staged_f0["payload"].get("invocation_id") != invocation_id:
        _fail("helper invocation ID differs from the production-stamp receipt")
    if (
        staged_f0["payload"].get("builder_id") != offline_receipt["builder_id"]
        or staged_f0["payload"].get("runner_attestation_sha256")
        != offline_receipt["runner_attestation_sha256"]
    ):
        _fail("helper inputs differ from the production-stamp runner provenance")

    output = _prepare_empty_dir(output_dir)
    copied_offline_sha, copied_offline_size = _copy_exclusive(
        offline_input_receipt_path,
        output / OFFLINE_INPUT_RECEIPT_BASENAME,
        mode=0o400,
    )
    if copied_offline_sha != offline_receipt_sha256:
        _fail("offline input receipt changed while staging helper provenance")
    source_attestation = offline_input_receipt_path.parent / RUNNER_ATTESTATION_BASENAME
    copied_attestation_sha, copied_attestation_size = _copy_exclusive(
        source_attestation,
        output / RUNNER_ATTESTATION_BASENAME,
        mode=0o400,
    )
    if copied_attestation_sha != offline_receipt["runner_attestation_sha256"]:
        _fail("runner attestation changed while staging helper provenance")
    build_records_dir = _prepare_empty_dir(output / "build-records", must_not_exist=True)
    for helper_name in HELPERS:
        copied_record_sha, _ = _copy_exclusive(
            build_record_paths[helper_name],
            build_records_dir / f"{helper_name}.json",
        )
        if copied_record_sha != build_record_shas[helper_name]:
            _fail(f"post-lock {helper_name} build record changed while staging")
    output_helpers: dict[str, dict[str, Any]] = {}
    for helper_name in HELPERS:
        filename = HELPER_BASENAMES[helper_name]
        mode = 0o700 if helper_name in NATIVE_HELPERS else 0o600
        copied_sha, copied_size = _copy_exclusive(
            artifacts[helper_name], output / filename, mode=mode
        )
        native_identity: dict[str, Any] | None
        if helper_name in NATIVE_HELPERS:
            target_native = target.get("identity", {}).get("native_platform")
            native_target = SUPPORTED_PLATFORM_TARGETS.get(str(target_native))
            if native_target is None:
                _fail(f"{helper_name} target has no canonical native identity")
            try:
                native_identity = inspect_native_artifact(
                    output / filename,
                    target=native_target,
                    relpath=filename,
                )
            except NativeArtifactError as exc:
                _fail(f"{helper_name} native identity failed: {exc}")
            if native_identity["sha256"] != copied_sha:
                _fail(f"{helper_name} native identity changed after copy")
            _validate_native_helper_receipt_identity(
                native_identity,
                {"sha256": copied_sha, "size_bytes": copied_size},
                target=target,
                basename=filename,
                helper_name=helper_name,
            )
        else:
            native_identity = None
        output_helpers[helper_name] = {
            "input_projection": helpers[helper_name],
            "build_record_sha256": build_record_shas[helper_name],
            "artifact": {
                "basename": filename,
                "sha256": copied_sha,
                "size_bytes": copied_size,
            },
            "native_identity": native_identity,
        }
    receipt = {
        "record": "POST_LOCK_HELPER_OUTPUT_RECEIPT",
        "schema_version": SCHEMA_VERSION,
        "candidate_only": True,
        "counted": True,
        "target": target_name,
        "replica": replica,
        "invocation_id": invocation_id,
        "build_id": build_id,
        "builder_id": offline_receipt["builder_id"],
        "artifact_input_lock": _helper_lock_binding(lock),
        "artifact_family_id": lock.family_id,
        "source_date_epoch": lock.source_date_epoch,
        "artifact_version": lock.version,
        "production_stamp_receipt_sha256": stamp_receipt_sha,
        "runner_attestation_sha256": offline_receipt["runner_attestation_sha256"],
        "runner_attestation": {
            "basename": RUNNER_ATTESTATION_BASENAME,
            "sha256": copied_attestation_sha,
            "size_bytes": copied_attestation_size,
        },
        "offline_input_receipt_sha256": offline_receipt_sha256,
        "offline_input_receipt": {
            "basename": OFFLINE_INPUT_RECEIPT_BASENAME,
            "sha256": copied_offline_sha,
            "size_bytes": copied_offline_size,
        },
        "dependency_bundles": {
            consumer: offline_receipt["dependencies"][consumer]["bundle"]
            for consumer in sorted(SUPPORTED_CONSUMERS)
        },
        "toolchains": toolchains,
        "build_environment": target["build_environment"],
        "helpers": output_helpers,
    }
    _write_exclusive(output / HELPER_OUTPUT_RECEIPT_BASENAME, _canonical_json(receipt))
    return receipt


def _validate_native_helper_receipt_identity(
    native: object,
    artifact: dict[str, Any],
    *,
    target: dict[str, Any],
    basename: str,
    helper_name: str,
) -> None:
    identity = target.get("identity")
    build_environment = target.get("build_environment")
    if not isinstance(identity, dict) or not isinstance(build_environment, dict):
        _fail(f"post-lock native target contract is malformed: {helper_name}")
    macos = identity.get("os") == "macos"
    base_keys = {"path", "format", "machine", "size_bytes", "sha256"}
    expected_keys = (
        base_keys | {"minimum_os_version", "minimum_os_load_command"}
        if macos
        else base_keys
    )
    if (
        not isinstance(native, dict)
        or set(native) != expected_keys
        or native.get("path") != basename
        or native.get("sha256") != artifact["sha256"]
        or native.get("size_bytes") != artifact["size_bytes"]
        or native.get("format") != ("Mach-O" if macos else "ELF")
        or native.get("machine") != identity.get("architecture")
    ):
        _fail(f"post-lock native helper receipt is malformed: {helper_name}")
    if macos:
        deployment = build_environment.get("MACOSX_DEPLOYMENT_TARGET")
        expected_version = f"{deployment}.0" if isinstance(deployment, str) else None
        if (
            native.get("minimum_os_version") != expected_version
            or native.get("minimum_os_load_command")
            not in {"LC_BUILD_VERSION", "LC_VERSION_MIN_MACOSX"}
        ):
            _fail(
                "post-lock native helper minimum macOS version differs from "
                f"the target contract: {helper_name}"
            )


def _validate_helper_receipt_document(
    receipt: dict[str, Any],
    *,
    lock: LockContext,
    target_name: str,
    replica: str,
) -> dict[str, Any]:
    expected_top_keys = {
        "record",
        "schema_version",
        "candidate_only",
        "counted",
        "target",
        "replica",
        "invocation_id",
        "build_id",
        "builder_id",
        "artifact_input_lock",
        "artifact_family_id",
        "source_date_epoch",
        "artifact_version",
        "production_stamp_receipt_sha256",
        "runner_attestation_sha256",
        "runner_attestation",
        "offline_input_receipt_sha256",
        "offline_input_receipt",
        "dependency_bundles",
        "toolchains",
        "build_environment",
        "helpers",
    }
    if (
        set(receipt) != expected_top_keys
        or receipt.get("record") != "POST_LOCK_HELPER_OUTPUT_RECEIPT"
        or receipt.get("schema_version") != SCHEMA_VERSION
        or receipt.get("candidate_only") is not True
        or receipt.get("counted") is not True
        or receipt.get("target") != target_name
        or receipt.get("replica") != replica
    ):
        _fail("post-lock helper receipt identity is invalid")
    if receipt.get("artifact_input_lock") != _helper_lock_binding(lock):
        _fail("post-lock helper receipt uses a different frozen lock/source")
    if (
        receipt.get("artifact_family_id") != lock.family_id
        or receipt.get("source_date_epoch") != lock.source_date_epoch
        or receipt.get("artifact_version") != lock.version
    ):
        _fail("post-lock helper receipt uses a different family/epoch/version")
    for field in ("invocation_id", "build_id"):
        if not isinstance(receipt.get(field), str) or not _SAFE_NAME_RE.fullmatch(receipt[field]):
            _fail(f"post-lock helper receipt {field} is invalid")
    if (
        not isinstance(receipt.get("builder_id"), str)
        or not _SAFE_NAME_RE.fullmatch(receipt["builder_id"])
    ):
        _fail("post-lock helper receipt builder_id is invalid")
    stamp_sha = receipt.get("production_stamp_receipt_sha256")
    if not isinstance(stamp_sha, str) or not _SHA256_RE.fullmatch(stamp_sha):
        _fail("post-lock helper receipt production stamp digest is invalid")
    target = _target(lock, target_name)
    base = _target_builder_base(lock, target, replica=replica)
    if receipt.get("runner_attestation_sha256") != base["sha256"]:
        _fail("post-lock helper receipt runner attestation differs from lock")
    attestation_identity = receipt.get("runner_attestation")
    if (
        not isinstance(attestation_identity, dict)
        or set(attestation_identity) != {"basename", "sha256", "size_bytes"}
        or attestation_identity.get("basename") != RUNNER_ATTESTATION_BASENAME
        or attestation_identity.get("sha256") != base["sha256"]
        or isinstance(attestation_identity.get("size_bytes"), bool)
        or not isinstance(attestation_identity.get("size_bytes"), int)
        or attestation_identity["size_bytes"] <= 0
    ):
        _fail("post-lock helper receipt runner-attestation identity is invalid")
    offline_sha = receipt.get("offline_input_receipt_sha256")
    if not isinstance(offline_sha, str) or not _SHA256_RE.fullmatch(offline_sha):
        _fail("post-lock helper receipt offline input digest is invalid")
    offline_identity = receipt.get("offline_input_receipt")
    if (
        not isinstance(offline_identity, dict)
        or set(offline_identity) != {"basename", "sha256", "size_bytes"}
        or offline_identity.get("basename") != OFFLINE_INPUT_RECEIPT_BASENAME
        or offline_identity.get("sha256") != offline_sha
        or isinstance(offline_identity.get("size_bytes"), bool)
        or not isinstance(offline_identity.get("size_bytes"), int)
        or offline_identity["size_bytes"] <= 0
    ):
        _fail("post-lock helper receipt offline input file identity is invalid")
    manifests = _target_dependency_manifests(lock, target)
    expected_bundles = {
        consumer: bundle_identity(item[2]).as_dict()
        for consumer, item in sorted(manifests.items())
    }
    if receipt.get("dependency_bundles") != expected_bundles:
        _fail("post-lock helper receipt dependency bundles differ from lock")
    if receipt.get("toolchains") != target.get("toolchains"):
        _fail("post-lock helper toolchain binding differs from lock")
    if receipt.get("build_environment") != target.get("build_environment"):
        _fail("post-lock helper build environment differs from lock")
    locked_helpers = target.get("helpers")
    if not isinstance(locked_helpers, dict) or set(locked_helpers) != set(HELPERS):
        _fail("lock helper input projection is incomplete")
    output_helpers = receipt.get("helpers")
    if not isinstance(output_helpers, dict) or set(output_helpers) != set(HELPERS):
        _fail("post-lock helper receipt does not contain exactly all four helpers")
    for helper_name in HELPERS:
        identity = output_helpers[helper_name]
        if (
            not isinstance(identity, dict)
            or set(identity)
            != {"input_projection", "build_record_sha256", "artifact", "native_identity"}
            or identity.get("input_projection") != locked_helpers[helper_name]
        ):
            _fail(f"post-lock helper input projection differs from lock: {helper_name}")
        record_sha = identity.get("build_record_sha256")
        artifact = identity.get("artifact")
        if not isinstance(record_sha, str) or not _SHA256_RE.fullmatch(record_sha):
            _fail(f"post-lock helper build record digest is invalid: {helper_name}")
        if not isinstance(artifact, dict) or set(artifact) != {
            "basename",
            "sha256",
            "size_bytes",
        }:
            _fail(f"post-lock helper artifact identity is missing: {helper_name}")
        basename = artifact.get("basename")
        if (
            basename != HELPER_BASENAMES[helper_name]
            or not isinstance(artifact.get("sha256"), str)
            or not _SHA256_RE.fullmatch(artifact["sha256"])
            or isinstance(artifact.get("size_bytes"), bool)
            or not isinstance(artifact.get("size_bytes"), int)
            or artifact["size_bytes"] <= 0
        ):
            _fail(f"post-lock helper artifact basename is invalid: {helper_name}")
        native = identity.get("native_identity")
        if helper_name in NATIVE_HELPERS:
            _validate_native_helper_receipt_identity(
                native,
                artifact,
                target=target,
                basename=basename,
                helper_name=helper_name,
            )
        elif native is not None:
            _fail(f"non-native helper identity must be null: {helper_name}")
    return receipt


def _validate_helper_runner_attestation(
    receipt_path: Path,
    receipt: dict[str, Any],
    *,
    lock: LockContext,
    target_name: str,
    replica: str,
    require_nonwritable: bool = True,
) -> RunnerAttestation:
    identity = receipt["runner_attestation"]
    path = receipt_path.parent / RUNNER_ATTESTATION_BASENAME
    try:
        info = path.lstat()
    except OSError as exc:
        _fail(f"post-lock helper runner attestation is unavailable: {exc}")
    if (
        not stat.S_ISREG(info.st_mode)
        or stat.S_ISLNK(info.st_mode)
        or info.st_nlink != 1
        or (require_nonwritable and info.st_mode & 0o222)
    ):
        _fail("post-lock helper runner attestation has an unsafe file identity")
    digest, size = _sha256_regular(path)
    if digest != identity["sha256"] or size != identity["size_bytes"]:
        _fail("post-lock helper runner-attestation file drifted")
    try:
        attestation = load_runner_attestation(path)
    except OfflineBundleError as exc:
        _fail(f"post-lock helper runner attestation is invalid: {exc}")
    target = _target(lock, target_name)
    manifests = _target_dependency_manifests(lock, target)
    dependency_identities = tuple(
        sorted(
            (bundle_identity(item[2]) for item in manifests.values()),
            key=lambda item: item.name,
        )
    )
    _runner_attestation_matches_target(
        attestation,
        lock=lock,
        target_name=target_name,
        target=target,
        replica=replica,
        builder_id=receipt["builder_id"],
        dependency_identities=dependency_identities,
    )
    return attestation


def validate_helper_receipt(
    receipt_path: Path,
    *,
    lock: LockContext,
    target_name: str,
    replica: str,
    production_stamp_receipt_path: Path,
    f0_report_path: Path | None = None,
    f0_manifest_path: Path | None = None,
    f0_lib_path: Path | None = None,
) -> tuple[dict[str, Any], dict[str, Path]]:
    receipt = _read_json(receipt_path, label="post-lock helper receipt")
    _validate_helper_receipt_document(receipt, lock=lock, target_name=target_name, replica=replica)
    _validate_helper_runner_attestation(
        receipt_path,
        receipt,
        lock=lock,
        target_name=target_name,
        replica=replica,
    )
    offline_identity = receipt["offline_input_receipt"]
    offline_path = receipt_path.parent / OFFLINE_INPUT_RECEIPT_BASENAME
    offline_sha, offline_size = _sha256_regular(offline_path)
    if (
        offline_sha != offline_identity["sha256"]
        or offline_size != offline_identity["size_bytes"]
    ):
        _fail("post-lock helper receipt offline input provenance file drifted")
    actual_stamp_sha, _ = _sha256_regular(production_stamp_receipt_path)
    if receipt["production_stamp_receipt_sha256"] != actual_stamp_sha:
        _fail("post-lock helper receipt binds a different production-stamp receipt")
    stamp = validate_f0_receipt(
        production_stamp_receipt_path,
        lock=lock,
        target_name=target_name,
        replica=replica,
        report_path=f0_report_path,
        manifest_path=f0_manifest_path,
        lib_path=f0_lib_path,
    )["payload"]
    if receipt.get("build_id") != stamp.get("engine_build_id"):
        _fail("post-lock helper receipt build ID differs from production stamp")
    if receipt.get("invocation_id") != stamp.get("invocation_id"):
        _fail("post-lock helper receipt invocation ID differs from production stamp")
    target = _target(lock, target_name)
    output_helpers = receipt["helpers"]
    paths: dict[str, Path] = {}
    for helper_name in HELPERS:
        identity = output_helpers[helper_name]
        artifact = identity["artifact"]
        basename = artifact["basename"]
        path = receipt_path.parent / basename
        digest, size = _sha256_regular(path)
        if digest != artifact.get("sha256") or size != artifact.get("size_bytes"):
            _fail(f"post-lock helper artifact bytes drifted: {helper_name}")
        native = identity["native_identity"]
        if helper_name in NATIVE_HELPERS:
            native_platform = target.get("identity", {}).get("native_platform")
            native_target = SUPPORTED_PLATFORM_TARGETS.get(str(native_platform))
            if native_target is None:
                _fail(f"post-lock helper target native platform is invalid: {helper_name}")
            try:
                actual_native = inspect_native_artifact(
                    path, target=native_target, relpath=basename
                )
            except NativeArtifactError as exc:
                _fail(f"post-lock native helper identity failed: {helper_name}: {exc}")
            if native != actual_native or actual_native.get("sha256") != digest:
                _fail(f"post-lock native helper identity is invalid: {helper_name}")
        elif native is not None:
            _fail(f"non-native helper identity must be null: {helper_name}")
        paths[helper_name] = path
    return receipt, paths


def _toolchain_binary_for_target(
    tool: dict[str, Any],
    *,
    target: dict[str, Any],
    tool_name: str,
) -> dict[str, Any]:
    """Select the executable-byte pin for this target's platform.

    Per-platform native tools carry `binaries` keyed by RID; a single
    `binary` slot is only valid for platform-invariant payloads."""
    binaries = tool.get("binaries")
    if isinstance(binaries, dict):
        identity = target.get("identity")
        rid = identity.get("rid") if isinstance(identity, dict) else None
        binary = binaries.get(rid) if isinstance(rid, str) else None
        if not isinstance(binary, dict):
            _fail(
                f"toolchain {tool_name!r} has no binary pin for target RID {rid!r}"
            )
        return binary
    binary = tool.get("binary")
    if not isinstance(binary, dict):
        _fail(f"toolchain {tool_name!r} has no binary identity")
    return binary


def _locked_tool(
    lock: LockContext,
    *,
    target_name: str,
    tool_name: str,
    executable: Path,
) -> dict[str, Any]:
    target = _target(lock, target_name)
    if tool_name not in target.get("toolchains", []):
        _fail(f"target {target_name} does not bind required toolchain {tool_name!r}")
    matches = [
        item
        for item in lock.record.get("toolchains", [])
        if isinstance(item, dict) and item.get("name") == tool_name
    ]
    if len(matches) != 1:
        _fail(f"lock does not contain exactly one toolchain {tool_name!r}")
    tool = matches[0]
    binary = _toolchain_binary_for_target(tool, target=target, tool_name=tool_name)
    path = _lexical_absolute(executable)
    if path != _protected_tool_executable(tool_name):
        _fail(f"locked toolchain executable is outside its attested tree: {tool_name}")
    digest, size = _sha256_regular(path)
    if digest != binary.get("sha256"):
        kind = binary.get("kind")
        _fail(
            f"{tool_name} executable bytes do not match its locked {kind!r} binary pin; "
            "archive-only pins must be replaced by an executable-byte pin before a counted run"
        )
    if not os.access(path, os.X_OK):
        _fail(f"locked toolchain executable is not executable: {tool_name}")
    return {
        "name": tool_name,
        "version": tool.get("version"),
        "sha256": digest,
        "size_bytes": size,
    }


def _validate_spdx(path: Path, *, expected_tool: dict[str, Any]) -> dict[str, Any]:
    document = _read_json(path, label="Syft SPDX JSON")
    packages = document.get("packages")
    creators = document.get("creationInfo", {}).get("creators")
    if (
        document.get("spdxVersion") != "SPDX-2.3"
        or document.get("SPDXID") != "SPDXRef-DOCUMENT"
        or not isinstance(packages, list)
        or not packages
        or not isinstance(creators, list)
        or not any(isinstance(item, str) and "syft" in item.lower() for item in creators)
    ):
        _fail("SBOM is not a nonempty Syft SPDX 2.3 document")
    if any(not isinstance(item, dict) or not item.get("name") for item in packages):
        _fail("Syft SPDX document contains a malformed package")
    digest, size = _sha256_regular(path)
    return {
        "path": path.name,
        "sha256": digest,
        "size_bytes": size,
        "package_count": len(packages),
        "generator": expected_tool,
    }


def _run_syft(
    *,
    artifact: Path,
    artifact_kind: str,
    syft: Path,
    syft_identity: dict[str, Any],
    output: Path,
    cwd: Path,
) -> dict[str, Any]:
    source = (
        f"oci-archive:{_lexical_absolute(artifact)}"
        if artifact_kind == "oci-archive"
        else f"file:{_lexical_absolute(artifact)}"
    )
    _run(
        [str(syft), "scan", source, "--output", f"spdx-json={_lexical_absolute(output)}"],
        cwd=cwd,
        env={
            "PATH": os.environ.get("PATH", ""),
            "HOME": tempfile.gettempdir(),
            "TZ": "UTC",
            "LC_ALL": "C",
            "SYFT_CHECK_FOR_APP_UPDATE": "false",
        },
    )
    return _validate_spdx(output, expected_tool=syft_identity)


def _rulepack_verification_evidence_from_files(
    public_key_file: Path,
    obfuscation_key_file: Path,
    *,
    label: str,
) -> dict[str, Any]:
    try:
        verification = leak_scan.load_rulepack_verification_material(
            public_key_file,
            obfuscation_key_file,
        )
        evidence = verification.evidence_record()
        verification.verify_unchanged()
    except ValueError as exc:
        _fail(f"{label} inputs are invalid or changed: {exc}")
    return _validate_rulepack_verification_evidence(evidence, label=label)


def _validate_leak_receipt(
    path: Path,
    *,
    artifact_sha256: str,
    expected_rulepack_verification: dict[str, Any],
) -> dict[str, Any]:
    receipt = _read_json(path, label="wheel leak gate receipt")
    artifact = receipt.get("artifact")
    verification = receipt.get("rulepack_verification")
    if (
        receipt.get("schema_version") != 2
        or receipt.get("verdict") != "PASS"
        or receipt.get("failure_class") is not None
        or receipt.get("findings") != []
        or not isinstance(artifact, dict)
        or artifact.get("sha256") != artifact_sha256
        or artifact.get("original_reverified") is not True
        or not isinstance(artifact.get("extracted_tree_sha256"), str)
        or not _SHA256_RE.fullmatch(artifact["extracted_tree_sha256"])
    ):
        _fail("wheel leak/adversarial extraction gate did not produce exact PASS evidence")
    observed_verification = _validate_rulepack_verification_evidence(
        verification,
        label="wheel leak rulepack verification",
    )
    if observed_verification != expected_rulepack_verification:
        _fail("wheel leak receipt used different rulepack verification material")
    digest, size = _sha256_regular(path)
    return {"path": path.name, "sha256": digest, "size_bytes": size}


def _validate_rulepack_verification_evidence(value: object, *, label: str) -> dict[str, Any]:
    if not isinstance(value, dict) or set(value) != {"public_key", "obfuscation_key"}:
        _fail(f"{label} field set is noncanonical")
    public = value.get("public_key")
    secret = value.get("obfuscation_key")
    if (
        not isinstance(public, dict)
        or set(public)
        != {
            "source",
            "file_sha256",
            "material_sha256",
            "size_bytes",
            "signer_key_id",
            "trust_root_digest",
        }
        or public.get("source") != "caller-supplied file"
        or not isinstance(secret, dict)
        or set(secret) != {"source", "file_sha256", "material_sha256", "size_bytes"}
        or secret.get("source")
        != "caller-supplied secret file (path and bytes redacted)"
    ):
        _fail(f"{label} key identity is noncanonical")
    for name, record in (("public", public), ("obfuscation", secret)):
        if (
            not isinstance(record.get("file_sha256"), str)
            or not _SHA256_RE.fullmatch(record["file_sha256"])
            or not isinstance(record.get("material_sha256"), str)
            or not _SHA256_RE.fullmatch(record["material_sha256"])
            or isinstance(record.get("size_bytes"), bool)
            or not isinstance(record.get("size_bytes"), int)
            or not 0 < record["size_bytes"] <= 4096
        ):
            _fail(f"{label} {name} key digest/size is invalid")
    if (
        not isinstance(public.get("signer_key_id"), str)
        or not re.fullmatch(r"[0-9a-f]{16}", public["signer_key_id"])
        or not isinstance(public.get("trust_root_digest"), str)
        or not _SHA256_RE.fullmatch(public["trust_root_digest"])
    ):
        _fail(f"{label} public trust identity is invalid")
    return value


def _authenticated_installed_helper_identities(
    assembly: dict[str, Any], helper_receipt: dict[str, Any]
) -> dict[str, str]:
    """Bind helper inputs through staged transforms to final wheel members.

    C# and Java are intentionally transformed after their post-lock helper
    receipt is emitted.  The install smoke must therefore compare against the
    assembler-authenticated *outputs*, while this gate retains an explicit
    input -> transform -> output chain for every helper.
    """

    component_tree = assembly.get("component_tree")
    files = component_tree.get("files") if isinstance(component_tree, dict) else None
    validation = assembly.get("wheel_archive_validation")
    if not isinstance(files, list) or not isinstance(validation, dict):
        _fail("wheel assembly lacks its authenticated component-tree output identities")
    encoded_files = json.dumps(
        files, sort_keys=True, separators=(",", ":"), ensure_ascii=False
    ).encode()
    tree_sha256 = hashlib.sha256(encoded_files).hexdigest()
    if (
        component_tree.get("algorithm")
        != "sha256(canonical-json(sorted(path,sha256,size_bytes)))"
        or component_tree.get("tree_sha256") != tree_sha256
        or component_tree.get("file_count") != len(files)
        or validation.get("verified") is not True
        or validation.get("component_tree_sha256") != tree_sha256
    ):
        _fail("wheel component-tree identity is not bound to archive validation")

    components: dict[str, dict[str, Any]] = {}
    for item in files:
        if (
            not isinstance(item, dict)
            or set(item) != {"path", "sha256", "size_bytes"}
            or not isinstance(item.get("path"), str)
            or not isinstance(item.get("sha256"), str)
            or not _SHA256_RE.fullmatch(item["sha256"])
            or isinstance(item.get("size_bytes"), bool)
            or not isinstance(item.get("size_bytes"), int)
            or item["size_bytes"] <= 0
            or item["path"] in components
        ):
            _fail("wheel component-tree contains a malformed or duplicate identity")
        components[item["path"]] = item

    helpers = helper_receipt.get("helpers")
    staging = assembly.get("staging")
    native = staging.get("native_helpers") if isinstance(staging, dict) else None
    if not isinstance(helpers, dict) or not isinstance(native, dict):
        _fail("wheel assembly lacks receipt-bound helper staging evidence")

    def input_identity(name: str) -> tuple[str, int]:
        helper = helpers.get(name)
        artifact = helper.get("artifact") if isinstance(helper, dict) else None
        if (
            not isinstance(artifact, dict)
            or not isinstance(artifact.get("sha256"), str)
            or not _SHA256_RE.fullmatch(artifact["sha256"])
            or isinstance(artifact.get("size_bytes"), bool)
            or not isinstance(artifact.get("size_bytes"), int)
            or artifact["size_bytes"] <= 0
        ):
            _fail(f"post-lock helper input identity is malformed: {name}")
        return artifact["sha256"], artifact["size_bytes"]

    def output_identity(name: str) -> tuple[str, int, str]:
        path = HELPER_INSTALL_PATHS[name]
        component = components.get(path)
        if component is None:
            _fail(f"wheel component-tree omits installed helper: {name}")
        return component["sha256"], component["size_bytes"], path

    installed: dict[str, str] = {}
    for name, staging_name in (("go_ssa", "go_ssa"), ("typescript_ssa", "typescript_ssa")):
        input_sha, input_size = input_identity(name)
        output_sha, output_size, path = output_identity(name)
        record = native.get(staging_name)
        if (
            not isinstance(record, dict)
            or record.get("expected_sha256") != input_sha
            or record.get("source_sha256") != input_sha
            or record.get("source_size_bytes") != input_size
            or record.get("staged_path") != path
            or record.get("staged_sha256_before_transform") != input_sha
            or record.get("staged_size_bytes_before_transform") != input_size
            or record.get("source_immutable_after_copy") is not True
            or (output_sha, output_size) != (input_sha, input_size)
        ):
            _fail(f"{name} input-to-installed-output binding is invalid")
        installed[name] = output_sha

    input_sha, input_size = input_identity("csharp_ssa")
    output_sha, output_size, path = output_identity("csharp_ssa")
    csharp = native.get("cs_ssa")
    sanitizer = staging.get("native_build_path_sanitizer")
    if (
        not isinstance(csharp, dict)
        or not isinstance(sanitizer, dict)
        or csharp.get("expected_sha256") != input_sha
        or csharp.get("source_sha256") != input_sha
        or csharp.get("source_size_bytes") != input_size
        or csharp.get("staged_path") != path
        or csharp.get("staged_sha256_before_transform") != input_sha
        or csharp.get("staged_size_bytes_before_transform") != input_size
        or csharp.get("source_immutable_after_copy") is not True
        or csharp.get("source_immutable_after_transform") is not True
        or csharp.get("staged_sha256_after_transform") != output_sha
        or csharp.get("staged_size_bytes_after_transform") != output_size
        or sanitizer.get("sha256_before") != input_sha
        or sanitizer.get("size_bytes_before") != input_size
        or sanitizer.get("sha256_after") != output_sha
        or sanitizer.get("size_bytes_after") != output_size
    ):
        _fail("C# helper input-to-sanitized-output binding is invalid")
    installed["csharp_ssa"] = output_sha

    input_sha, input_size = input_identity("java_ssa")
    output_sha, output_size, path = output_identity("java_ssa")
    java = staging.get("java_helper_sanitizer")
    receipt = java.get("sanitizer_receipt") if isinstance(java, dict) else None
    independent = (
        java.get("independent_output_verification") if isinstance(java, dict) else None
    )
    if not isinstance(receipt, dict) or not isinstance(independent, dict):
        _fail("Java helper lacks authenticated sanitizer output evidence")
    receipt_sha256 = receipt.get("receipt_sha256")
    receipt_payload = {key: value for key, value in receipt.items() if key != "receipt_sha256"}
    receipt_input = receipt.get("input")
    receipt_output = receipt.get("output")
    source_proof = receipt.get("source_untouched_proof")
    jna_filter = receipt.get("jna_filter")
    jna_licenses = receipt.get("jna_licenses")
    if (
        not isinstance(java, dict)
        or java.get("expected_source_sha256") != input_sha
        or java.get("source_sha256_before") != input_sha
        or java.get("source_sha256_after") != input_sha
        or java.get("source_size_bytes_before") != input_size
        or java.get("source_size_bytes_after") != input_size
        or java.get("source_immutable_after_transform") is not True
        or java.get("staged_path") != path
        or java.get("staged_sha256_before_transform") != input_sha
        or java.get("staged_size_bytes_before_transform") != input_size
        or java.get("staged_sha256_after_transform") != output_sha
        or java.get("staged_size_bytes_after_transform") != output_size
        or java.get("sanitizer_receipt_sha256") != receipt_sha256
        or receipt.get("receipt_kind") != "JAVA_HELPER_JNA_SANITIZATION_RECEIPT"
        or receipt.get("verdict") != "PASS"
        or receipt.get("receipt_digest_algorithm")
        != "sha256(canonical-json-without-receipt_sha256)"
        or not isinstance(receipt_sha256, str)
        or receipt_sha256 != _payload_digest(receipt_payload)
        or not isinstance(receipt_input, dict)
        or receipt_input.get("expected_sha256") != input_sha
        or receipt_input.get("observed_sha256") != input_sha
        or receipt_input.get("size_bytes") != input_size
        or not isinstance(receipt_output, dict)
        or receipt_output.get("sha256") != output_sha
        or receipt_output.get("size_bytes") != output_size
        or not isinstance(source_proof, dict)
        or source_proof.get("expected_sha256") != input_sha
        or source_proof.get("before_sha256") != input_sha
        or source_proof.get("after_sha256") != input_sha
        or source_proof.get("unchanged") is not True
        or receipt.get("member_set_proof") != independent.get("member_set_proof")
        or not isinstance(jna_filter, dict)
        or jna_filter.get("retained") != independent.get("retained")
        or jna_filter.get("removed") != independent.get("removed")
        or not isinstance(jna_licenses, dict)
        or jna_licenses.get("members") != independent.get("licenses")
    ):
        _fail("Java helper input-to-sanitized-output binding is invalid")
    installed["java_ssa"] = output_sha
    return installed


def _run_wheel_smoke(
    *,
    wheel: Path,
    python: Path,
    expected_helper_sha256: dict[str, str],
    expected_rulepack_basename: str,
    lock: LockContext,
    license_file: Path,
    output: Path,
) -> dict[str, Any]:
    license_bytes, license_sha256 = _load_smoke_license(license_file)
    with tempfile.TemporaryDirectory(
        prefix="mg-phase3-wheel-smoke-",
        dir=_lexical_absolute(output).parent,
    ) as temporary:
        temp = Path(temporary)
        venv = temp / "venv"
        _run([str(python), "-m", "venv", "--system-site-packages", str(venv)], cwd=temp)
        executable = venv / ("Scripts/metricguard.exe" if os.name == "nt" else "bin/metricguard")
        venv_python = venv / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
        _run(
            [
                str(venv_python),
                "-m",
                "pip",
                "install",
                "--no-index",
                "--no-deps",
                "--no-compile",
                str(_lexical_absolute(wheel)),
            ],
            cwd=temp,
        )
        home = temp / "home"
        home.mkdir(mode=0o700)
        license_snapshot = temp / _SMOKE_LICENSE_BASENAME
        _write_exclusive(license_snapshot, license_bytes, mode=0o400)
        env = {
            "PATH": os.environ.get("PATH", ""),
            "HOME": str(home),
            "TZ": "UTC",
            "LC_ALL": "C",
            "PYTHONHASHSEED": "0",
            "PYTHONNOUSERSITE": "1",
            "SOURCE_DATE_EPOCH": str(lock.source_date_epoch),
            "MG_LICENSE_OFFLINE": "1",
            "MG_SCAN_CACHE": "0",
            "NO_PROXY": "*",
            "no_proxy": "*",
        }
        rulepack_probe = _run(
            [str(venv_python), "-I", "-c", _RULEPACK_PATH_PROBE_SCRIPT],
            cwd=temp,
            env=env,
        )
        rulepack_path = _rulepack_path_from_probe(
            rulepack_probe,
            expected_basename=expected_rulepack_basename,
            installed_prefix=venv,
        )
        _sha256_regular(Path(rulepack_path))
        env["MG_RULEPACK_PATH"] = rulepack_path
        env["MG_RULEPACK_REQUIRED"] = "1"
        install = _run(
            [str(executable), "license", "install", str(license_snapshot)],
            cwd=temp,
            env=env,
        )
        version = _run([str(executable), "--version"], cwd=temp, env=env)
        health = _run([str(executable), "health"], cwd=temp, env=env)
        rules = _run([str(executable), "rules", "explain", "MG-PY-001"], cwd=temp, env=env)
        fixture = temp / "tiny.py"
        fixture.write_text(
            "from prometheus_client import Counter\n"
            "c=Counter('candidate_total','candidate',['user'])\n"
            "c.labels(user=input()).inc()\n",
            encoding="utf-8",
        )
        scan_output = temp / "scan.json"
        scan = _run(
            [
                str(executable),
                "scan",
                str(fixture),
                "--format",
                "json",
                "--raw",
                "--output",
                str(scan_output),
            ],
            cwd=temp,
            env=env,
        )
        if not scan_output.is_file() or scan_output.stat().st_size == 0:
            _fail("installed-wheel tiny scan did not produce a result")
        scan_json = _read_regular(
            scan_output,
            label="installed-wheel tiny JSON scan",
            maximum=_MAX_JSON_BYTES,
        )
        scan_proof = _validate_tiny_scan_json(
            scan_json,
            label="installed-wheel tiny JSON scan",
        )
        identity_probe = (
            "import hashlib,json,pathlib,metricguard;"
            "r=pathlib.Path(metricguard.__file__).parent/'scanners'/'deep_scan';"
            "p={'go_ssa':r/'go'/'analyzer'/'mg-go-ssa',"
            "'csharp_ssa':r/'csharp'/'mg-cs-ssa',"
            "'java_ssa':r/'java'/'mg-java-ssa.jar',"
            "'typescript_ssa':r/'typescript'/'mg-ts-taint.js'};"
            "print(json.dumps({k:hashlib.sha256(v.read_bytes()).hexdigest() for k,v in p.items()},sort_keys=True))"
        )
        probe = _run([str(venv_python), "-c", identity_probe], cwd=temp, env=env)
        try:
            installed_helpers = json.loads(probe.stdout)
        except json.JSONDecodeError as exc:
            _fail(f"installed helper identity probe was not JSON: {exc}")
        if installed_helpers != expected_helper_sha256:
            _fail("installed wheel helper bytes differ from authenticated assembly outputs")
        state_files = _state_file_records(home / ".metricguard")
        transcript = {
            "runtime_constraints": {
                "network_mode": "offline/no-proxy",
                "state_home": "temporary",
            },
            "command_output_sha256": {
                "helper_identity_probe": _command_output_sha256(probe),
                "health": _command_output_sha256(health),
                "json_scan": _command_output_sha256(scan),
                "license_install": _command_output_sha256(install),
                "rulepack_path_probe": _command_output_sha256(rulepack_probe),
                "rules_explain": _command_output_sha256(rules),
                "version": _command_output_sha256(version),
            },
            "json_scan_proof": scan_proof,
            "json_scan_sha256": hashlib.sha256(scan_json).hexdigest(),
            "smoke_license": {
                "sha256": license_sha256,
                "size_bytes": len(license_bytes),
            },
            "installed_helper_sha256": installed_helpers,
            "state_files": state_files,
        }
    _verify_smoke_license_unchanged(license_file, license_sha256)
    _write_exclusive(output, _canonical_json(transcript))
    digest, size = _sha256_regular(output)
    return {"path": output.name, "sha256": digest, "size_bytes": size}


def _run_wheel_gates(
    *,
    lock: LockContext,
    target_name: str,
    wheel: Path,
    expected_helper_sha256: dict[str, str],
    expected_rulepack_basename: str,
    syft: Path,
    abi3audit: Path,
    smoke_python: Path,
    smoke_license_file: Path,
    rulepack_public_key_file: Path,
    rulepack_obfuscation_key_file: Path,
    output_dir: Path,
) -> dict[str, Any]:
    output = _prepare_empty_dir(output_dir, must_not_exist=True)
    wheel_sha, _ = _sha256_regular(wheel)
    target = _target(lock, target_name)
    del target
    syft_identity = _locked_tool(lock, target_name=target_name, tool_name="syft", executable=syft)
    abi_identity = _locked_tool(
        lock, target_name=target_name, tool_name="abi3audit", executable=abi3audit
    )
    compile_policy = _locked_repo_file(
        lock, lock.record["compile_inputs"]["compile_policy"], label="compile policy"
    )
    descriptor = _locked_repo_file(
        lock, lock.record["rulepack"]["descriptor"], label="rulepack descriptor"
    )
    rulepack_basename = _read_json(descriptor, label="rulepack descriptor").get("pack_filename")
    if (
        not isinstance(rulepack_basename, str)
        or Path(rulepack_basename).name != rulepack_basename
        or not rulepack_basename.endswith(".mgrules")
        or rulepack_basename != expected_rulepack_basename
    ):
        _fail("rulepack descriptor has no safe pack_filename")
    leak_receipt_driver = _locked_repo_file(
        lock,
        lock.record["candidate_pipeline"]["leak_scan_receipt"],
        label="candidate pipeline leak-scan receipt driver",
    )
    leak_receipt = output / "leak-scan-receipt.json"
    _run(
        [
            sys.executable,
            str(leak_receipt_driver),
            str(wheel),
            "--expected-pack",
            str(descriptor),
            "--compile-policy",
            str(compile_policy),
            "--rulepack-public-key-file",
            str(rulepack_public_key_file),
            "--rulepack-obfuscation-key-file",
            str(rulepack_obfuscation_key_file),
            "--mode",
            "release",
            "--evidence-json",
            str(leak_receipt),
        ],
        cwd=lock.repo_root,
        env={
            "PATH": os.environ.get("PATH", ""),
            "HOME": tempfile.gettempdir(),
            "TZ": "UTC",
            "LC_ALL": "C",
            "SOURCE_DATE_EPOCH": str(lock.source_date_epoch),
        },
    )
    verification_evidence = _rulepack_verification_evidence_from_files(
        rulepack_public_key_file,
        rulepack_obfuscation_key_file,
        label="wheel leak rulepack verification",
    )
    leak_identity = _validate_leak_receipt(
        leak_receipt,
        artifact_sha256=wheel_sha,
        expected_rulepack_verification=verification_evidence,
    )
    abi_report = output / "abi3audit.json"
    _run(
        [
            str(abi3audit),
            "--strict",
            "--report",
            "--output",
            str(abi_report),
            str(wheel),
        ],
        cwd=output,
    )
    abi_json = _read_json(abi_report, label="final-wheel abi3audit report")
    abi_report_sha, abi_report_size = _sha256_regular(abi_report)
    smoke = _run_wheel_smoke(
        wheel=wheel,
        python=smoke_python,
        expected_helper_sha256=expected_helper_sha256,
        expected_rulepack_basename=expected_rulepack_basename,
        lock=lock,
        license_file=smoke_license_file,
        output=output / "wheel-smoke.json",
    )
    sbom = _run_syft(
        artifact=wheel,
        artifact_kind="wheel",
        syft=syft,
        syft_identity=syft_identity,
        output=output / "sbom.spdx.json",
        cwd=output,
    )
    return {
        "status": "PASS",
        "artifact_sha256": wheel_sha,
        "leak_and_adversarial_extraction": leak_identity,
        "abi3audit": {
            "tool": abi_identity,
            "report": {
                "path": abi_report.name,
                "sha256": abi_report_sha,
                "size_bytes": abi_report_size,
            },
            "nonempty_json": bool(abi_json),
        },
        "offline_install_smoke": smoke,
        "sbom": sbom,
    }


def _base_candidate_receipt(
    *,
    lock: LockContext,
    target_name: str,
    replica: str,
    artifact: Path,
    kind: str,
    invocation_id: str,
    builder_id: str,
    inputs: dict[str, Any],
    gates: dict[str, Any],
) -> dict[str, Any]:
    digest, size = _sha256_regular(artifact)
    script_sha, _ = _sha256_regular(Path(__file__).absolute())
    return {
        "record": "PHASE3_CANDIDATE_BUILD_RECEIPT",
        "schema_version": SCHEMA_VERSION,
        "candidate_only": True,
        "counted": True,
        "publication_authorized": False,
        "signing_authorized": False,
        "target": target_name,
        "replica": replica,
        "invocation_id": invocation_id,
        "builder_id": builder_id,
        "artifact_input_lock": lock.binding(),
        "artifact": {
            "basename": artifact.name,
            "kind": kind,
            "sha256": digest,
            "size_bytes": size,
        },
        "inputs": inputs,
        "gates": gates,
        "orchestrator_sha256": script_sha,
    }


def build_wheel(
    *,
    lock: LockContext,
    target_name: str,
    replica: str,
    invocation_id: str,
    builder_id: str,
    f0_receipt_path: Path,
    f0_report_path: Path,
    f0_manifest_path: Path,
    f0_lib_path: Path,
    helper_receipt_path: Path,
    csharp_runtime_build_paths: int,
    syft: Path,
    abi3audit: Path,
    smoke_python: Path,
    smoke_license_file: Path,
    rulepack_public_key_file: Path,
    rulepack_obfuscation_key_file: Path,
    output_dir: Path,
) -> dict[str, Any]:
    if target_name not in WHEEL_PLATFORMS or replica not in REPLICAS:
        _fail("wheel build requires an exact wheel target and replica")
    if not _SAFE_NAME_RE.fullmatch(invocation_id):
        _fail("wheel invocation ID is invalid")
    if os.environ.get("MG_PHASE3_NETWORK_ISOLATED") != "1" or not _SAFE_NAME_RE.fullmatch(
        builder_id
    ):
        _fail("counted wheel build requires an offline, safely identified builder")
    if csharp_runtime_build_paths < 0:
        _fail("C# runtime build-path count must be nonnegative")
    f0 = validate_f0_receipt(
        f0_receipt_path,
        lock=lock,
        target_name=target_name,
        replica=replica,
        report_path=f0_report_path,
        manifest_path=f0_manifest_path,
        lib_path=f0_lib_path,
    )
    if f0["payload"].get("invocation_id") != invocation_id:
        _fail("wheel invocation ID differs from post-lock F0 receipt")
    helper_receipt, helper_paths = validate_helper_receipt(
        helper_receipt_path,
        lock=lock,
        target_name=target_name,
        replica=replica,
        production_stamp_receipt_path=f0_receipt_path,
        f0_report_path=f0_report_path,
        f0_manifest_path=f0_manifest_path,
        f0_lib_path=f0_lib_path,
    )
    if (
        helper_receipt.get("invocation_id") != invocation_id
        or helper_receipt.get("builder_id") != builder_id
        or f0["payload"].get("builder_id") != builder_id
        or f0["payload"].get("runner_attestation_sha256")
        != helper_receipt.get("runner_attestation_sha256")
    ):
        _fail("wheel invocation/builder identity differs from post-lock helper receipt")

    output = _prepare_empty_dir(output_dir)
    assembler = _wheel_assembler_from_carrier(lock)
    help_result = _run([sys.executable, str(assembler), "--help"], cwd=lock.repo_root)
    required_flags = {
        "--artifact-input-lock-file-sha256",
        "--f0-post-lock-receipt",
        "--post-lock-helper-output-receipt",
    }
    missing_flags = sorted(flag for flag in required_flags if flag not in help_result.stdout)
    if missing_flags:
        _fail(
            "wheel assembler lacks the ratified post-lock consumer contract: "
            + ", ".join(missing_flags)
        )
    compile_policy = _locked_repo_file(
        lock, lock.record["compile_inputs"]["compile_policy"], label="compile policy"
    )
    rulepack = _locked_repo_file(lock, lock.record["rulepack"]["pack"], label="rulepack")
    provenance_dir = _prepare_empty_dir(output / "provenance", must_not_exist=True)
    evidence = provenance_dir / "wheel-assembly-receipt.json"
    helper_identities = helper_receipt["helpers"]
    argv = [
        sys.executable,
        str(assembler),
        "--lib-dir",
        str(f0["lib_path"]),
        "--go-ssa-binary",
        str(helper_paths["go_ssa"]),
        "--expect-go-ssa-sha256",
        helper_identities["go_ssa"]["artifact"]["sha256"],
        "--cs-ssa-binary",
        str(helper_paths["csharp_ssa"]),
        "--expect-cs-ssa-sha256",
        helper_identities["csharp_ssa"]["artifact"]["sha256"],
        "--expect-cs-runtime-build-paths",
        str(csharp_runtime_build_paths),
        "--java-helper",
        str(helper_paths["java_ssa"]),
        "--java-helper-sha256",
        helper_identities["java_ssa"]["artifact"]["sha256"],
        "--source-date-epoch",
        str(lock.source_date_epoch),
        "--platform-tag",
        WHEEL_PLATFORMS[target_name],
        "--engine-sha",
        lock.source_commit,
        "--f0-manifest",
        str(f0["manifest_path"]),
        "--f0-report",
        str(f0["report_path"]),
        "--f0-build-version",
        f0["payload"]["build_version"],
        "--artifact-input-lock",
        str(lock.path),
        "--artifact-input-lock-file-sha256",
        lock.file_sha256,
        "--f0-post-lock-receipt",
        str(f0_receipt_path),
        "--post-lock-helper-output-receipt",
        str(helper_receipt_path),
        "--compile-policy",
        str(compile_policy),
        "--rulepack",
        str(rulepack),
        "--out-dir",
        str(output),
        "--expect-module-count",
        str(
            _read_json(f0["report_path"], label="post-lock F0 report")["manifest_summary"][
                "file_count"
            ]
        ),
        "--evidence-json",
        str(evidence),
    ]
    env = dict(os.environ)
    env.update(
        {
            "SOURCE_DATE_EPOCH": str(lock.source_date_epoch),
            "PYTHONHASHSEED": "0",
            "TZ": "UTC",
            "LC_ALL": "C",
        }
    )
    if _wheel_assembler_from_carrier(lock) != assembler:
        _fail("wheel assembler carrier path changed after capability preflight")
    _run(argv, cwd=lock.repo_root, env=env)
    wheels = sorted(output.glob("*.whl"))
    if len(wheels) != 1:
        _fail(f"wheel assembler emitted {len(wheels)} wheel files, expected one")
    assembly = _read_json(evidence, label="wheel assembly receipt")
    lock_binding = assembly.get("f0_binding", {}).get("artifact_input_lock")
    if (
        assembly.get("release_eligible") is not True
        or assembly.get("rehearsal") is not False
        or not isinstance(lock_binding, dict)
        or lock_binding.get("file_sha256") != lock.file_sha256
        or lock_binding.get("target") != target_name
    ):
        _fail("wheel assembly did not produce release-eligible exact-lock evidence")
    installed_helper_sha256 = _authenticated_installed_helper_identities(
        assembly, helper_receipt
    )
    wheel = wheels[0]
    gates = _run_wheel_gates(
        lock=lock,
        target_name=target_name,
        wheel=wheel,
        expected_helper_sha256=installed_helper_sha256,
        expected_rulepack_basename=rulepack.name,
        syft=syft,
        abi3audit=abi3audit,
        smoke_python=smoke_python,
        smoke_license_file=smoke_license_file,
        rulepack_public_key_file=rulepack_public_key_file,
        rulepack_obfuscation_key_file=rulepack_obfuscation_key_file,
        output_dir=output / "gates",
    )
    f0_dir = _prepare_empty_dir(provenance_dir / "f0-output", must_not_exist=True)
    f0_copy = f0_dir / "f0-post-lock-receipt.json"
    f0_sha, f0_size = _copy_exclusive(f0_receipt_path, f0_copy)
    f0_report_copy = f0_dir / f0["receipt"]["report"]["basename"]
    f0_manifest_copy = f0_dir / f0["receipt"]["manifest"]["basename"]
    f0_report_sha, f0_report_size = _copy_exclusive(f0["report_path"], f0_report_copy)
    f0_manifest_sha, f0_manifest_size = _copy_exclusive(f0["manifest_path"], f0_manifest_copy)
    helper_bundle = provenance_dir / "helper-output"
    _copy_tree(helper_receipt_path.parent, helper_bundle)
    helper_copy = helper_bundle / helper_receipt_path.name
    helpers_sha, helpers_size = _sha256_regular(helper_copy)
    assembly_sha, assembly_size = _sha256_regular(evidence)
    receipt = _base_candidate_receipt(
        lock=lock,
        target_name=target_name,
        replica=replica,
        artifact=wheel,
        kind="wheel",
        invocation_id=invocation_id,
        builder_id=builder_id,
        inputs={
            "post_lock_f0_output_receipt": {
                "path": "provenance/f0-output/f0-post-lock-receipt.json",
                "sha256": f0_sha,
                "size_bytes": f0_size,
            },
            "post_lock_helper_output_receipt": {
                "path": f"provenance/helper-output/{helper_receipt_path.name}",
                "sha256": helpers_sha,
                "size_bytes": helpers_size,
            },
            "f0_report": {
                "path": f"provenance/f0-output/{f0_report_copy.name}",
                "sha256": f0_report_sha,
                "size_bytes": f0_report_size,
            },
            "f0_manifest": {
                "path": f"provenance/f0-output/{f0_manifest_copy.name}",
                "sha256": f0_manifest_sha,
                "size_bytes": f0_manifest_size,
            },
            "f0_compiled_lib": f0["receipt"]["compiled_lib"],
            "post_lock_helper_output_bundle": _tree_receipt_identity(
                helper_bundle, relative_path="provenance/helper-output"
            ),
            "wheel_assembly_receipt": {
                "path": "provenance/wheel-assembly-receipt.json",
                "sha256": assembly_sha,
                "size_bytes": assembly_size,
            },
            "build_id": f0["payload"]["engine_build_id"],
        },
        gates=gates,
    )
    _write_exclusive(output / "candidate-build-receipt.json", _canonical_json(receipt))
    return receipt


def _tar_members(archive: tarfile.TarFile, *, label: str) -> dict[str, tarfile.TarInfo]:
    result: dict[str, tarfile.TarInfo] = {}
    for member in archive.getmembers():
        name = member.name.rstrip("/") if member.isdir() else member.name
        normalized = _safe_relpath(name, label=f"{label} member")
        if normalized in result:
            _fail(f"{label} contains duplicate member {normalized!r}")
        if not (member.isdir() or member.isreg()):
            _fail(f"{label} contains a link or special member: {normalized}")
        if member.size < 0 or member.size > 8 * 1024 * 1024 * 1024:
            _fail(f"{label} member has an unsafe size: {normalized}")
        result[normalized] = member
    if not result:
        _fail(f"{label} is empty")
    return result


def _oci_layer_members_for_scan(
    archive: tarfile.TarFile,
    *,
    label: str,
) -> dict[str, tarfile.TarInfo]:
    """Enumerate a layer without materializing OCI link metadata.

    Base-image layers commonly contain symlinks and hardlinks. They have no
    file payload to scan, so retain them in the structural census while only
    materializing regular-file bytes. Empty and link-only layers are valid and
    therefore produce a zero regular-file count rather than a false gate error.
    """

    result: dict[str, tarfile.TarInfo] = {}
    for member in archive.getmembers():
        name = member.name.rstrip("/") if member.isdir() else member.name
        normalized = _safe_relpath(name, label=f"{label} member")
        if normalized in result:
            _fail(f"{label} contains duplicate member {normalized!r}")
        if member.size < 0 or member.size > 8 * 1024 * 1024 * 1024:
            _fail(f"{label} member has an unsafe size: {normalized}")
        if not (member.isdir() or member.isreg() or member.issym() or member.islnk()):
            _fail(f"{label} contains an unsupported special member: {normalized}")
        if member.issym() or member.islnk():
            link = member.linkname
            if (
                not isinstance(link, str)
                or not link
                or len(link.encode("utf-8", "surrogateescape")) > 4096
                or any(ord(char) < 32 or ord(char) == 127 for char in link)
            ):
                _fail(f"{label} contains unsafe link metadata: {normalized}")
        result[normalized] = member
    return result


def _tar_json(
    archive: tarfile.TarFile,
    members: dict[str, tarfile.TarInfo],
    name: str,
    *,
    label: str,
) -> dict[str, Any]:
    member = members.get(name)
    if member is None or not member.isreg() or member.size > _MAX_JSON_BYTES:
        _fail(f"{label} is missing or oversized")
    stream = archive.extractfile(member)
    if stream is None:
        _fail(f"{label} cannot be read")
    raw = stream.read(_MAX_JSON_BYTES + 1)
    try:
        value = json.loads(
            raw,
            object_pairs_hook=_strict_object,
            parse_constant=_reject_constant,
        )
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        _fail(f"{label} is not strict JSON: {exc}")
    if not isinstance(value, dict):
        _fail(f"{label} root must be an object")
    return value


def _hash_tar_member(archive: tarfile.TarFile, member: tarfile.TarInfo) -> str:
    stream = archive.extractfile(member)
    if stream is None:
        _fail(f"cannot read OCI blob {member.name}")
    digest = hashlib.sha256()
    observed = 0
    while chunk := stream.read(_READ_SIZE):
        digest.update(chunk)
        observed += len(chunk)
    if observed != member.size:
        _fail(f"OCI blob size changed while reading: {member.name}")
    return digest.hexdigest()


def _uncompressed_layer_digest(
    archive: tarfile.TarFile,
    member: tarfile.TarInfo,
    *,
    media_type: str,
) -> str:
    stream = archive.extractfile(member)
    if stream is None:
        _fail(f"cannot read OCI layer {member.name}")
    reader: BinaryIO
    if media_type.endswith("tar+gzip"):
        reader = gzip.GzipFile(fileobj=stream, mode="rb")
    elif media_type.endswith("tar"):
        reader = stream
    else:
        _fail(f"unsupported OCI layer media type: {media_type}")
    digest = hashlib.sha256()
    observed = 0
    try:
        while chunk := reader.read(_READ_SIZE):
            observed += len(chunk)
            if observed > 16 * 1024 * 1024 * 1024:
                _fail("OCI layer exceeds the fail-closed uncompressed size ceiling")
            digest.update(chunk)
    except (EOFError, OSError, gzip.BadGzipFile) as exc:
        _fail(f"OCI layer decompression failed: {member.name}: {exc}")
    finally:
        if reader is not stream:
            reader.close()
    return digest.hexdigest()


def _descriptor_blob_name(descriptor: object, *, label: str) -> tuple[str, int, str]:
    if not isinstance(descriptor, dict):
        _fail(f"{label} descriptor is missing")
    digest = descriptor.get("digest")
    size = descriptor.get("size")
    media_type = descriptor.get("mediaType")
    if (
        not isinstance(digest, str)
        or not digest.startswith("sha256:")
        or not _SHA256_RE.fullmatch(digest[7:])
        or isinstance(size, bool)
        or not isinstance(size, int)
        or size < 0
        or not isinstance(media_type, str)
    ):
        _fail(f"{label} descriptor identity is invalid")
    return f"blobs/sha256/{digest[7:]}", size, media_type


def _validate_oci_archive(path: Path, *, expected_os: str, expected_arch: str) -> dict[str, Any]:
    _sha256_regular(path)
    try:
        archive = tarfile.open(path, mode="r:")
    except (OSError, tarfile.TarError) as exc:
        _fail(f"OCI archive is not an uncompressed tar: {path}: {exc}")
    with archive:
        members = _tar_members(archive, label="OCI archive")
        layout = _tar_json(archive, members, "oci-layout", label="oci-layout")
        if layout != {"imageLayoutVersion": "1.0.0"}:
            _fail("OCI layout version must be exactly 1.0.0")
        for name, member in members.items():
            if not name.startswith("blobs/sha256/") or not member.isreg():
                continue
            declared = name.removeprefix("blobs/sha256/")
            if not _SHA256_RE.fullmatch(declared) or _hash_tar_member(archive, member) != declared:
                _fail(f"OCI content-addressed blob identity failed: {name}")
        index = _tar_json(archive, members, "index.json", label="OCI index")
        descriptors = index.get("manifests")
        if (
            index.get("schemaVersion") != 2
            or not isinstance(descriptors, list)
            or len(descriptors) != 1
        ):
            _fail("OCI index must contain exactly one image descriptor")
        descriptor = descriptors[0]
        for depth in range(3):
            blob_name, blob_size, media_type = _descriptor_blob_name(
                descriptor, label=f"OCI descriptor depth {depth}"
            )
            member = members.get(blob_name)
            if member is None or member.size != blob_size:
                _fail("OCI descriptor size/blob reference is invalid")
            document = _tar_json(archive, members, blob_name, label=f"OCI blob {blob_name}")
            if media_type.endswith("image.index.v1+json"):
                nested = document.get("manifests")
                if not isinstance(nested, list) or len(nested) != 1:
                    _fail("nested OCI index must contain exactly one descriptor")
                descriptor = nested[0]
                continue
            if not media_type.endswith("image.manifest.v1+json"):
                _fail(f"OCI descriptor has unsupported media type {media_type!r}")
            manifest = document
            manifest_digest = descriptor["digest"]
            break
        else:
            _fail("OCI descriptor nesting exceeds the supported depth")
        if manifest.get("schemaVersion") != 2:
            _fail("OCI image manifest schemaVersion must be 2")
        config_descriptor = manifest.get("config")
        config_name, config_size, _config_media = _descriptor_blob_name(
            config_descriptor, label="OCI config"
        )
        config_member = members.get(config_name)
        if config_member is None or config_member.size != config_size:
            _fail("OCI config blob identity is invalid")
        config = _tar_json(archive, members, config_name, label="OCI config blob")
        if config.get("os") != expected_os or config.get("architecture") != expected_arch:
            _fail("OCI config os/architecture differs from the exact target")
        layers = manifest.get("layers")
        if not isinstance(layers, list) or not layers:
            _fail("OCI image manifest has no layers")
        rootfs = config.get("rootfs")
        diff_ids = rootfs.get("diff_ids") if isinstance(rootfs, dict) else None
        if (
            not isinstance(rootfs, dict)
            or rootfs.get("type") != "layers"
            or not isinstance(diff_ids, list)
            or len(diff_ids) != len(layers)
            or any(
                not isinstance(item, str)
                or not item.startswith("sha256:")
                or not _SHA256_RE.fullmatch(item[7:])
                for item in diff_ids
            )
        ):
            _fail("OCI config rootfs.diff_ids does not match the layer matrix")
        layer_records: list[dict[str, Any]] = []
        for index_value, layer in enumerate(layers):
            layer_name, layer_size, layer_media = _descriptor_blob_name(
                layer, label=f"OCI layer {index_value}"
            )
            member = members.get(layer_name)
            if member is None or member.size != layer_size:
                _fail(f"OCI layer {index_value} descriptor is invalid")
            if not (layer_media.endswith("tar+gzip") or layer_media.endswith("tar")):
                _fail(f"OCI layer compression is unsupported/fail-closed: {layer_media}")
            uncompressed_sha = _uncompressed_layer_digest(archive, member, media_type=layer_media)
            if diff_ids[index_value] != f"sha256:{uncompressed_sha}":
                _fail(f"OCI layer {index_value} uncompressed diff_id is invalid")
            layer_records.append(
                {
                    "digest": layer["digest"],
                    "size_bytes": layer_size,
                    "media_type": layer_media,
                    "blob_name": layer_name,
                    "diff_id": diff_ids[index_value],
                }
            )
        history = config.get("history")
        if not isinstance(history, list):
            _fail("OCI config history is missing")
        nonempty_history = sum(
            1 for item in history if isinstance(item, dict) and item.get("empty_layer") is not True
        )
        if nonempty_history != len(layers):
            _fail("OCI history nonempty-layer count differs from rootfs layers")
        for item in history:
            if not isinstance(item, dict):
                _fail("OCI config history entry is malformed")
            text = str(item.get("created_by", "")) + " " + str(item.get("comment", ""))
            if re.search(
                r"(?:/Users/|/home/runner/work|BEGIN (?:RSA |EC )?PRIVATE KEY|"
                r"OBFUSCATION_KEY|LICENSE_KEY|PASSWORD=|TOKEN=|SECRET=)",
                text,
                re.IGNORECASE,
            ):
                _fail("OCI history contains a source path or secret-shaped value")
        runtime_config = config.get("config")
        if not isinstance(runtime_config, dict):
            _fail("OCI runtime config is missing")
        env_values = runtime_config.get("Env", [])
        if not isinstance(env_values, list) or any(
            not isinstance(item, str) for item in env_values
        ):
            _fail("OCI config environment is malformed")
        for item in env_values:
            name = item.partition("=")[0].upper()
            if any(token in name for token in ("PASSWORD", "TOKEN", "SECRET", "PRIVATE", "OBFUSC")):
                _fail(f"OCI config persists a forbidden secret-shaped environment key: {name}")
        return {
            "manifest_digest": manifest_digest,
            "config_digest": config_descriptor["digest"],
            "layers": layer_records,
            "history": history,
            "environment": env_values,
            "user": runtime_config.get("User"),
            "entrypoint": runtime_config.get("Entrypoint"),
            "labels": runtime_config.get("Labels"),
        }


def canonicalize_oci_archive(
    source: Path,
    destination: Path,
    *,
    source_date_epoch: int,
) -> tuple[str, int]:
    """Canonicalize only tar headers; inner OCI bytes/digests remain untouched."""

    with tempfile.TemporaryDirectory(prefix="mg-phase3-oci-canonical-") as temporary:
        temp = Path(temporary)
        snapshot = temp / "source.oci.tar"
        _copy_exclusive(source, snapshot)
        canonical = temp / "canonical.oci.tar"
        try:
            incoming = tarfile.open(snapshot, mode="r:")
        except (OSError, tarfile.TarError) as exc:
            _fail(f"raw BuildKit OCI output is not an uncompressed tar: {exc}")
        with incoming:
            members = _tar_members(incoming, label="raw OCI archive")
            with tarfile.open(canonical, mode="w", format=tarfile.USTAR_FORMAT) as outgoing:
                for name in sorted(members):
                    member = members[name]
                    normalized = tarfile.TarInfo(name + ("/" if member.isdir() else ""))
                    normalized.type = tarfile.DIRTYPE if member.isdir() else tarfile.REGTYPE
                    normalized.mode = 0o755 if member.isdir() else 0o644
                    normalized.uid = 0
                    normalized.gid = 0
                    normalized.uname = ""
                    normalized.gname = ""
                    normalized.mtime = source_date_epoch
                    normalized.size = 0 if member.isdir() else member.size
                    if member.isdir():
                        outgoing.addfile(normalized)
                    else:
                        stream = incoming.extractfile(member)
                        if stream is None:
                            _fail(f"cannot read raw OCI member {name}")
                        outgoing.addfile(normalized, stream)
        return _copy_exclusive(canonical, destination)


def _extract_oci_layout_archive(source: Path, destination: Path) -> None:
    """Extract an already validated OCI archive into a new local-only layout."""

    root = _prepare_empty_dir(destination, must_not_exist=True)
    try:
        archive = tarfile.open(source, mode="r:")
    except (OSError, tarfile.TarError) as exc:
        _fail(f"runtime-base OCI archive is not an uncompressed tar: {exc}")
    with archive:
        members = _tar_members(archive, label="runtime-base OCI archive")
        for name, member in members.items():
            path = root.joinpath(*PurePosixPath(name).parts)
            if member.isdir():
                path.mkdir(parents=True, exist_ok=True)
                continue
            path.parent.mkdir(parents=True, exist_ok=True)
            stream = archive.extractfile(member)
            if stream is None:
                _fail(f"cannot read runtime-base OCI member {name}")
            _write_stream_exclusive(path, stream, expected_size=member.size, mode=0o400)


def _copy_oci_blob(source: Path, digest: str, destination: Path) -> tuple[str, int]:
    if not _SHA256_RE.fullmatch(digest):
        _fail("requested OCI blob digest is invalid")
    try:
        archive = tarfile.open(source, mode="r:")
    except (OSError, tarfile.TarError) as exc:
        _fail(f"OCI archive cannot be opened for provenance: {exc}")
    with archive:
        members = _tar_members(archive, label="OCI provenance archive")
        member = members.get(f"blobs/sha256/{digest}")
        if member is None or not member.isreg():
            _fail("OCI provenance blob is missing")
        stream = archive.extractfile(member)
        if stream is None:
            _fail("OCI provenance blob cannot be read")
        observed = _write_stream_exclusive(
            destination, stream, expected_size=member.size, mode=0o400
        )
    if observed[0] != digest:
        _fail("OCI provenance blob differs from its digest name")
    return observed


def _scan_all_oci_layers(
    *,
    candidate_archive: Path,
    candidate_oci: dict[str, Any],
    base_oci: dict[str, Any],
    expected_pack: Path,
    compile_policy: Path,
    rulepack_public_key_file: Path,
    rulepack_obfuscation_key_file: Path,
) -> dict[str, Any]:
    base_layers = [item["digest"] for item in base_oci["layers"]]
    candidate_layers = [item["digest"] for item in candidate_oci["layers"]]
    if candidate_layers[: len(base_layers)] != base_layers:
        _fail("candidate OCI layers do not have the exact locked runtime-base prefix")
    if len(candidate_layers) <= len(base_layers):
        _fail("candidate OCI contains no application layer beyond the runtime base")
    expected = leak_scan.load_expected_pack(expected_pack)
    policy = load_compile_policy(compile_policy)
    try:
        verification = leak_scan.load_rulepack_verification_material(
            rulepack_public_key_file,
            rulepack_obfuscation_key_file,
        )
    except ValueError as exc:
        _fail(f"OCI layer rulepack verification inputs are invalid: {exc}")
    verification_evidence = _validate_rulepack_verification_evidence(
        verification.evidence_record(),
        label="OCI layer rulepack verification",
    )
    results: list[dict[str, Any]] = []
    with tarfile.open(candidate_archive, mode="r:") as outer:
        outer_members = _tar_members(outer, label="candidate OCI archive")
        for absolute_index, layer in enumerate(candidate_oci["layers"]):
            kind = "base" if absolute_index < len(base_layers) else "application"
            member = outer_members[layer["blob_name"]]
            stream = outer.extractfile(member)
            if stream is None:
                _fail(f"cannot open candidate OCI {kind} layer {absolute_index}")
            try:
                layer_tar = tarfile.open(fileobj=stream, mode="r:*")
            except tarfile.TarError as exc:
                _fail(f"cannot parse candidate OCI {kind} layer {absolute_index}: {exc}")
            with tempfile.TemporaryDirectory(
                prefix=f"mg-phase3-layer-{absolute_index}-"
            ) as temporary:
                root = Path(temporary)
                with layer_tar:
                    layer_members = _oci_layer_members_for_scan(
                        layer_tar,
                        label=f"OCI {kind} layer {absolute_index}",
                    )
                    for name, layer_member in layer_members.items():
                        path = root.joinpath(*PurePosixPath(name).parts)
                        if layer_member.isdir():
                            path.mkdir(parents=True, exist_ok=True)
                            continue
                        if not layer_member.isreg():
                            continue
                        path.parent.mkdir(parents=True, exist_ok=True)
                        data_stream = layer_tar.extractfile(layer_member)
                        if data_stream is None:
                            _fail(f"cannot read OCI {kind} layer member {name}")
                        _write_stream_exclusive(
                            path,
                            data_stream,
                            expected_size=layer_member.size,
                            mode=0o600,
                        )
                file_count = sum(member.isreg() for member in layer_members.values())
                findings = (
                    leak_scan.scan_artifact(
                        root,
                        mode="release",
                        expected_pack=expected,
                        interpreted_allowlist=policy.interpreted_paths,
                        rulepack_verification=verification,
                    )
                    if file_count
                    else []
                )
                if findings:
                    preview = "; ".join(str(item) for item in findings[:5])
                    _fail(
                        f"OCI {kind} layer {absolute_index} leak scan failed: {preview}"
                    )
                results.append(
                    {
                        "index": absolute_index,
                        "kind": kind,
                        "digest": layer["digest"],
                        "leak_scan": "PASS",
                        "file_count": file_count,
                    }
                )
    try:
        verification.verify_unchanged()
    except ValueError as exc:
        _fail(f"OCI layer rulepack verification inputs changed: {exc}")
    return {
        "status": "PASS",
        "rulepack_verification": verification_evidence,
        "layers": results,
    }


def _validate_all_oci_layer_evidence(
    value: object,
    *,
    candidate_oci: dict[str, Any],
    base_oci: dict[str, Any],
) -> dict[str, Any]:
    """Validate exact ordered EQ-008 evidence against the OCI manifest."""

    if (
        not isinstance(value, dict)
        or set(value) != {"status", "rulepack_verification", "layers"}
        or value.get("status") != "PASS"
        or not isinstance(value.get("layers"), list)
    ):
        _fail("OCI archive has noncanonical all-layer leak evidence")
    _validate_rulepack_verification_evidence(
        value.get("rulepack_verification"),
        label="OCI all-layer rulepack verification",
    )
    base_layers = base_oci.get("layers")
    candidate_layers = candidate_oci.get("layers")
    recorded_layers = value["layers"]
    if (
        not isinstance(base_layers, list)
        or not isinstance(candidate_layers, list)
        or len(base_layers) >= len(candidate_layers)
        or len(recorded_layers) != len(candidate_layers)
        or [item.get("digest") for item in candidate_layers[: len(base_layers)]]
        != [item.get("digest") for item in base_layers]
    ):
        _fail("OCI all-layer evidence does not match the base/application matrix")
    for index, (layer, manifest_layer) in enumerate(
        zip(recorded_layers, candidate_layers, strict=True)
    ):
        expected_kind = "base" if index < len(base_layers) else "application"
        manifest_digest = manifest_layer.get("digest")
        if (
            not isinstance(layer, dict)
            or set(layer) != {"index", "kind", "digest", "leak_scan", "file_count"}
            or type(layer.get("index")) is not int
            or layer.get("index") != index
            or layer.get("kind") != expected_kind
            or not isinstance(manifest_digest, str)
            or re.fullmatch(r"sha256:[0-9a-f]{64}", manifest_digest) is None
            or layer.get("digest") != manifest_digest
            or layer.get("leak_scan") != "PASS"
            or isinstance(layer.get("file_count"), bool)
            or not isinstance(layer.get("file_count"), int)
            or layer["file_count"] < 0
        ):
            _fail("OCI archive has malformed all-layer leak evidence")
    return value


def _reconcile_all_oci_layer_evidence(
    recorded: dict[str, Any],
    replayed: dict[str, Any],
) -> None:
    if replayed != recorded:
        _fail("OCI all-layer leak evidence differs on final replay")


def _find_candidate_receipt(
    root: Path, *, target_name: str, replica: str
) -> tuple[Path, dict[str, Any]]:
    matches: list[tuple[Path, dict[str, Any]]] = []
    for path in sorted(_lexical_absolute(root).rglob("candidate-build-receipt.json")):
        receipt = _read_json(path, label="candidate build receipt")
        if receipt.get("target") == target_name and receipt.get("replica") == replica:
            matches.append((path, receipt))
    if len(matches) != 1:
        _fail(
            f"expected exactly one candidate receipt for {target_name}/{replica}, "
            f"found {len(matches)}"
        )
    return matches[0]


def _census_candidate_receipts(
    root: Path,
) -> dict[tuple[str, str], tuple[Path, dict[str, Any]]]:
    """Require exactly one global receipt for every target/replica pair."""

    paths = sorted(_lexical_absolute(root).rglob("candidate-build-receipt.json"))
    expected = Counter(
        (target_name, replica) for target_name in TARGETS for replica in REPLICAS
    )
    observed: Counter[tuple[str, str]] = Counter()
    receipts: dict[tuple[str, str], tuple[Path, dict[str, Any]]] = {}
    for path in paths:
        receipt = _read_json(path, label="candidate build receipt census")
        target_name = receipt.get("target")
        replica = receipt.get("replica")
        if not isinstance(target_name, str) or not isinstance(replica, str):
            _fail("candidate receipt census contains a malformed target/replica pair")
        pair = (target_name, replica)
        observed[pair] += 1
        if pair in expected and pair not in receipts:
            receipts[(target_name, replica)] = (path, receipt)
    if observed != expected:
        _fail("candidate receipt census is not the exact six-target/two-replica multiset")
    return receipts


def _validate_builder_fleet(
    receipt_documents: dict[tuple[str, str], dict[str, Any]],
) -> frozenset[str]:
    """Enforce the ruled eight-builder wheel/OCI reuse topology."""

    expected = {
        (target_name, replica)
        for target_name in TARGETS
        for replica in REPLICAS
    }
    if set(receipt_documents) != expected:
        _fail("builder fleet validation requires the exact twelve candidate receipts")
    builder_by_pair: dict[tuple[str, str], str] = {}
    for pair, receipt in receipt_documents.items():
        builder_id = receipt.get("builder_id")
        if not isinstance(builder_id, str) or not _SAFE_NAME_RE.fullmatch(builder_id):
            _fail(f"candidate receipt has an invalid builder ID for {pair[0]}/{pair[1]}")
        builder_by_pair[pair] = builder_id

    for target_name in TARGETS:
        if builder_by_pair[(target_name, "a")] == builder_by_pair[(target_name, "b")]:
            _fail(f"replicas A and B require distinct builders for {target_name}")

    wheel_ids = [
        builder_by_pair[(target_name, replica)]
        for target_name in WHEEL_PLATFORMS
        for replica in REPLICAS
    ]
    if len(set(wheel_ids)) != 8:
        _fail("the eight wheel target/replica builds require distinct builder identities")

    for oci_target, wheel_target in OCI_WHEEL_TARGETS.items():
        for replica in REPLICAS:
            if (
                builder_by_pair[(oci_target, replica)]
                != builder_by_pair[(wheel_target, replica)]
            ):
                _fail(
                    "each OCI build must reuse only its matching Linux wheel "
                    f"builder: {oci_target}/{replica}"
                )
    unique_ids = frozenset(builder_by_pair.values())
    if len(unique_ids) != 8:
        _fail("the ruled candidate fleet must contain exactly eight unique builders")
    return unique_ids


def _validate_oci_wheel_receipt_bindings(
    receipt_census: dict[tuple[str, str], tuple[Path, dict[str, Any]]],
) -> None:
    """Re-bind every OCI receipt to the matching census wheel receipt bytes."""

    for oci_target, wheel_target in OCI_WHEEL_TARGETS.items():
        for replica in REPLICAS:
            _oci_path, oci_receipt = receipt_census[(oci_target, replica)]
            wheel_path, wheel_receipt = receipt_census[(wheel_target, replica)]
            inputs = oci_receipt.get("inputs")
            wheel_artifact = wheel_receipt.get("artifact")
            wheel_receipt_sha256, _ = _sha256_regular(wheel_path)
            if (
                not isinstance(inputs, dict)
                or not isinstance(wheel_artifact, dict)
                or inputs.get("wheel_target") != wheel_target
                or inputs.get("wheel_receipt_sha256") != wheel_receipt_sha256
                or inputs.get("wheel_sha256") != wheel_artifact.get("sha256")
            ):
                _fail(
                    "OCI input provenance differs from the matching wheel census "
                    f"receipt: {oci_target}/{replica}"
                )


def _validate_candidate_artifact(
    receipt_path: Path,
    receipt: dict[str, Any],
    *,
    lock: LockContext,
    target_name: str,
    replica: str,
) -> tuple[Path, str, int]:
    expected_receipt_keys = {
        "record",
        "schema_version",
        "candidate_only",
        "counted",
        "publication_authorized",
        "signing_authorized",
        "target",
        "replica",
        "invocation_id",
        "builder_id",
        "artifact_input_lock",
        "artifact",
        "inputs",
        "gates",
        "orchestrator_sha256",
    }
    if (
        set(receipt) != expected_receipt_keys
        or receipt.get("record") != "PHASE3_CANDIDATE_BUILD_RECEIPT"
        or receipt.get("schema_version") != SCHEMA_VERSION
        or receipt.get("candidate_only") is not True
        or receipt.get("counted") is not True
        or receipt.get("publication_authorized") is not False
        or receipt.get("signing_authorized") is not False
        or receipt.get("target") != target_name
        or receipt.get("replica") != replica
        or not isinstance(receipt.get("builder_id"), str)
        or not _SAFE_NAME_RE.fullmatch(receipt["builder_id"])
        or receipt.get("artifact_input_lock") != lock.binding()
        or receipt.get("orchestrator_sha256")
        != lock.record["candidate_pipeline"]["orchestrator"]["sha256"]
    ):
        _fail("candidate build receipt identity/binding is invalid")
    gates = receipt.get("gates")
    if not isinstance(gates, dict) or gates.get("status") != "PASS":
        _fail("candidate artifact has not passed all pre-designation gates")
    artifact = receipt.get("artifact")
    expected_kind = "wheel" if target_name in WHEEL_PLATFORMS else "oci-archive"
    if (
        not isinstance(artifact, dict)
        or set(artifact) != {"basename", "kind", "sha256", "size_bytes"}
        or artifact.get("kind") != expected_kind
        or not isinstance(artifact.get("sha256"), str)
        or not _SHA256_RE.fullmatch(artifact["sha256"])
        or isinstance(artifact.get("size_bytes"), bool)
        or not isinstance(artifact.get("size_bytes"), int)
        or artifact["size_bytes"] <= 0
    ):
        _fail("candidate receipt has no artifact identity")
    basename = artifact.get("basename")
    if not isinstance(basename, str) or Path(basename).name != basename:
        _fail("candidate artifact basename is invalid")
    path = receipt_path.parent / basename
    digest, size = _sha256_regular(path)
    if digest != artifact.get("sha256") or size != artifact.get("size_bytes"):
        _fail("candidate artifact bytes differ from receipt")
    if gates.get("artifact_sha256") != digest:
        _fail("candidate gates apply to different artifact bytes")
    return path, digest, size


def _select_runtime_base(lock: LockContext, target_name: str) -> dict[str, Any]:
    target = _target(lock, target_name)
    names = target.get("immutable_bases")
    bases = lock.record.get("immutable_bases")
    if not isinstance(names, list) or not isinstance(bases, list):
        _fail("OCI target has no immutable-base references")
    matches = [
        item
        for item in bases
        if isinstance(item, dict)
        and item.get("name") in names
        and item.get("kind") == "container"
        and "runtime" in str(item.get("name", "")).lower()
    ]
    if len(matches) != 1:
        _fail("OCI target must reference exactly one container runtime base")
    base = matches[0]
    digest = base.get("sha256")
    reference = base.get("reference")
    if (
        not isinstance(digest, str)
        or not _SHA256_RE.fullmatch(digest)
        or not isinstance(reference, str)
        or not reference.endswith(f"@sha256:{digest}")
    ):
        _fail("runtime base is not an exact untagged digest reference")
    return base


def _toolchain_version(lock: LockContext, target_name: str, name: str) -> str:
    target = _target(lock, target_name)
    if name not in target.get("toolchains", []):
        _fail(f"OCI target does not bind required runtime toolchain {name!r}")
    matches = [
        item
        for item in lock.record.get("toolchains", [])
        if isinstance(item, dict) and item.get("name") == name
    ]
    if len(matches) != 1 or not isinstance(matches[0].get("version"), str):
        _fail(f"runtime toolchain version is missing: {name}")
    return matches[0]["version"]


def _run_oci_smoke(
    *,
    archive: Path,
    target_name: str,
    invocation_id: str,
    skopeo: Path,
    docker: Path,
    license_file: Path,
    expected_rulepack_basename: str,
    output: Path,
) -> dict[str, Any]:
    license_bytes, license_sha256 = _load_smoke_license(license_file)
    identity = hashlib.sha256(f"{target_name}\x00{invocation_id}".encode()).hexdigest()[:20]
    tag = f"metricguard-phase3-candidate:smoke-{target_name.rsplit('-', 1)[-1]}-{identity}"
    volume: str | None = None
    tag_loaded = False
    volume_created = False
    failure: Exception | None = None
    cleanup_failures: list[str] = []
    transcript: dict[str, Any] | None = None
    try:
        _run(
            [str(skopeo), "copy", f"oci-archive:{archive}", f"docker-daemon:{tag}"],
            cwd=output.parent,
            env={"PATH": os.environ.get("PATH", ""), "HOME": tempfile.gettempdir()},
        )
        tag_loaded = True
        volume_result = _run([str(docker), "volume", "create"], cwd=output.parent)
        volume_lines = volume_result.stdout.strip().splitlines()
        if len(volume_lines) == 1 and _SAFE_NAME_RE.fullmatch(volume_lines[0]):
            volume = volume_lines[0]
            volume_created = True
        if len(volume_lines) != 1 or not _DOCKER_ANONYMOUS_VOLUME_RE.fullmatch(
            volume_lines[0]
        ):
            _fail("Docker did not return a fresh daemon-generated anonymous volume ID")
        volume = volume_lines[0]
        history = _run(
            [str(docker), "image", "history", "--no-trunc", "--format", "{{json .}}", tag],
            cwd=output.parent,
        )
        if not history.stdout.strip():
            _fail("candidate OCI image history is empty")
        common = [
            str(docker),
            "run",
            "--rm",
            "--pull=never",
            "--network=none",
            "--read-only",
            "--user",
            "65532:65532",
            "--cap-drop=ALL",
            "--security-opt=no-new-privileges",
            "--tmpfs",
            (
                "/tmp:rw,noexec,nosuid,nodev,size=64m,uid=65532,gid=65532,mode=0700"  # noqa: S108 - isolated container scratch space
            ),
            "--env",
            "MG_LICENSE_OFFLINE=1",
            "--env",
            "MG_SCAN_CACHE=0",
            "--env",
            "HOME=/var/lib/metricguard",
            "--mount",
            f"type=volume,src={volume},dst=/var/lib/metricguard",
        ]

        def container_command(
            command: Sequence[str],
            *,
            entrypoint: str | None = None,
            interactive: bool = False,
            mounts: Sequence[str] = (),
        ) -> list[str]:
            argv = [*common]
            if interactive:
                argv.append("--interactive")
            for mount in mounts:
                argv.extend(("--mount", mount))
            if entrypoint is not None:
                argv.extend(("--entrypoint", entrypoint))
            argv.append(tag)
            argv.extend(command)
            return argv

        rulepack_probe = _run(
            container_command(
                ("-I", "-c", _RULEPACK_PATH_PROBE_SCRIPT),
                entrypoint="/opt/metricguard/bin/python",
            ),
            cwd=output.parent,
        )
        rulepack_path = _rulepack_path_from_probe(
            rulepack_probe,
            expected_basename=expected_rulepack_basename,
            installed_prefix=Path("/opt/metricguard"),
        )
        common.extend(
            (
                "--env",
                f"MG_RULEPACK_PATH={rulepack_path}",
                "--env",
                "MG_RULEPACK_REQUIRED=1",
            )
        )
        install = _run_with_secret_stdin(
            container_command(
                ("-I", "-c", _OCI_LICENSE_INSTALL_SCRIPT),
                entrypoint="/opt/metricguard/bin/python",
                interactive=True,
            ),
            cwd=output.parent,
            input_bytes=license_bytes,
        )
        version = _run(container_command(("--version",)), cwd=output.parent)
        health = _run(container_command(("health",)), cwd=output.parent)
        rules = _run(
            container_command(("rules", "explain", "MG-PY-001")),
            cwd=output.parent,
        )
        with tempfile.TemporaryDirectory(
            prefix="mg-phase3-oci-smoke-input-",
            dir=_lexical_absolute(output).parent,
        ) as temporary:
            fixture_dir = Path(temporary) / "input"
            fixture_dir.mkdir(mode=0o755)
            fixture = fixture_dir / "tiny.py"
            _write_exclusive(
                fixture,
                (
                    b"from prometheus_client import Counter\n"
                    b"c=Counter('candidate_total','candidate',['user'])\n"
                    b"c.labels(user=input()).inc()\n"
                ),
                mode=0o444,
            )
            scan = _run(
                container_command(
                    ("scan", "/scan-input/tiny.py", "--format", "json", "--raw"),
                    mounts=(
                        f"type=bind,src={_lexical_absolute(fixture_dir)},"
                        "dst=/scan-input,readonly",
                    ),
                ),
                cwd=output.parent,
            )
        scan_json = scan.stdout.encode()
        scan_proof = _validate_tiny_scan_json(
            scan_json,
            label="OCI tiny JSON scan stdout",
        )
        state = _run(
            container_command(
                ("-I", "-c", _OCI_STATE_CENSUS_SCRIPT),
                entrypoint="/opt/metricguard/bin/python",
            ),
            cwd=output.parent,
        )
        try:
            state_value = json.loads(
                state.stdout,
                object_pairs_hook=_strict_object,
                parse_constant=_reject_constant,
            )
        except json.JSONDecodeError as exc:
            _fail(f"OCI state census is not strict JSON: {exc}")
        state_files = _validate_state_file_records(state_value, label="OCI smoke state")
        transcript = {
            "container_constraints": {
                "image_tag": "ephemeral",
                "network_mode": "none",
                "root_filesystem": "read-only",
                "runtime_user": "65532:65532",
                "state_volume": "ephemeral-reused",
            },
            "command_output_sha256": {
                "health": _command_output_sha256(health),
                "image_history": _command_output_sha256(history),
                "json_scan": _command_output_sha256(scan),
                "license_install": _command_output_sha256(install),
                "rulepack_path_probe": _command_output_sha256(rulepack_probe),
                "rules_explain": _command_output_sha256(rules),
                "version": _command_output_sha256(version),
            },
            "json_scan_proof": scan_proof,
            "json_scan_sha256": hashlib.sha256(scan_json).hexdigest(),
            "smoke_license": {
                "sha256": license_sha256,
                "size_bytes": len(license_bytes),
            },
            "state_files": state_files,
            "cleanup": "image-tag-and-state-volume-removed",
        }
    except Exception as exc:  # noqa: BLE001 -- held until cleanup has run, then re-raised; if cleanup fails too, the gate fails on the cleanup error instead
        failure = exc
    finally:
        if tag_loaded:
            cleanup_error = _run_cleanup(
                [str(docker), "image", "rm", "--force", tag],
                cwd=output.parent,
            )
            if cleanup_error is not None:
                cleanup_failures.append(f"image:{cleanup_error}")
        if volume_created and volume is not None:
            cleanup_error = _run_cleanup(
                [str(docker), "volume", "rm", "--force", volume],
                cwd=output.parent,
            )
            if cleanup_error is not None:
                cleanup_failures.append(f"volume:{cleanup_error}")
    if cleanup_failures:
        _fail("OCI smoke cleanup failed: " + ";".join(cleanup_failures))
    if failure is not None:
        raise failure
    if transcript is None:
        _fail("OCI smoke did not produce a transcript")
    _verify_smoke_license_unchanged(license_file, license_sha256)
    _write_exclusive(output, _canonical_json(transcript))
    digest, size = _sha256_regular(output)
    return {"path": output.name, "sha256": digest, "size_bytes": size}


def build_oci(
    *,
    lock: LockContext,
    target_name: str,
    replica: str,
    invocation_id: str,
    builder_id: str,
    f0_receipt_path: Path,
    f0_report_path: Path,
    f0_manifest_path: Path,
    f0_lib_path: Path,
    helper_receipt_path: Path,
    wheel_build_root: Path,
    runtime_base_archive: Path,
    buildx: Path,
    syft: Path,
    skopeo: Path,
    docker: Path,
    smoke_license_file: Path,
    rulepack_public_key_file: Path,
    rulepack_obfuscation_key_file: Path,
    output_dir: Path,
) -> dict[str, Any]:
    if target_name not in OCI_PLATFORMS or replica not in REPLICAS:
        _fail("OCI build requires an exact OCI target and replica")
    if not _SAFE_NAME_RE.fullmatch(invocation_id):
        _fail("OCI invocation ID is invalid")
    if os.environ.get("MG_PHASE3_NETWORK_ISOLATED") != "1" or not _SAFE_NAME_RE.fullmatch(
        builder_id
    ):
        _fail("counted OCI build requires an offline, safely identified builder")
    oci_f0 = validate_f0_receipt(
        f0_receipt_path,
        lock=lock,
        target_name=target_name,
        replica=replica,
        report_path=f0_report_path,
        manifest_path=f0_manifest_path,
        lib_path=f0_lib_path,
    )
    oci_helpers, _oci_helper_paths = validate_helper_receipt(
        helper_receipt_path,
        lock=lock,
        target_name=target_name,
        replica=replica,
        production_stamp_receipt_path=f0_receipt_path,
        f0_report_path=f0_report_path,
        f0_manifest_path=f0_manifest_path,
        f0_lib_path=f0_lib_path,
    )
    if (
        oci_f0["payload"].get("invocation_id") != invocation_id
        or oci_f0["payload"].get("builder_id") != builder_id
        or oci_helpers.get("invocation_id") != invocation_id
        or oci_helpers.get("builder_id") != builder_id
        or oci_f0["payload"].get("runner_attestation_sha256")
        != oci_helpers.get("runner_attestation_sha256")
    ):
        _fail("OCI F0/helper receipts belong to a different invocation/builder")
    wheel_target = OCI_WHEEL_TARGETS[target_name]
    wheel_receipt_path, wheel_receipt = _find_candidate_receipt(
        wheel_build_root, target_name=wheel_target, replica=replica
    )
    wheel, wheel_sha, _ = _validate_candidate_artifact(
        wheel_receipt_path,
        wheel_receipt,
        lock=lock,
        target_name=wheel_target,
        replica=replica,
    )
    if wheel_receipt.get("invocation_id") != invocation_id:
        _fail("OCI invocation ID differs from its protected-wheel input")
    if wheel_receipt.get("builder_id") != builder_id:
        _fail("OCI build must reuse its matching Linux wheel builder identity")
    wheel_f0_path, _, _ = _validate_receipt_file_identity(
        wheel_receipt_path,
        wheel_receipt.get("inputs", {}).get("post_lock_f0_output_receipt"),
        label="wheel F0 receipt",
    )
    wheel_helper_path, _, _ = _validate_receipt_file_identity(
        wheel_receipt_path,
        wheel_receipt.get("inputs", {}).get("post_lock_helper_output_receipt"),
        label="wheel helper receipt",
    )
    # The wheel candidate provenance intentionally carries the direct receipts,
    # not a rewritten/copy-relocated F0 report or lib tree (those reports bind
    # their original absolute counted-build paths).  The wheel job already
    # performed the full byte validation.  Here we validate the copied direct
    # envelopes exactly, re-bind their SHA relationship, and compare the
    # receipt-declared fresh outputs with this independently rebuilt OCI target.
    wheel_f0 = _read_json(wheel_f0_path, label="wheel direct F0 receipt")
    wheel_f0_payload = _validate_f0_receipt_document(
        wheel_f0, lock=lock, target_name=wheel_target, replica=replica
    )
    wheel_helpers = _read_json(wheel_helper_path, label="wheel helper receipt")
    _validate_helper_receipt_document(
        wheel_helpers, lock=lock, target_name=wheel_target, replica=replica
    )
    wheel_f0_sha, _ = _sha256_regular(wheel_f0_path)
    if (
        wheel_helpers.get("production_stamp_receipt_sha256") != wheel_f0_sha
        or wheel_helpers.get("build_id") != wheel_f0_payload.get("engine_build_id")
        or wheel_helpers.get("invocation_id") != wheel_f0_payload.get("invocation_id")
        or wheel_f0_payload.get("builder_id") != builder_id
        or wheel_helpers.get("builder_id") != builder_id
        or wheel_f0_payload.get("runner_attestation_sha256")
        != wheel_helpers.get("runner_attestation_sha256")
    ):
        _fail("wheel helper provenance differs from its direct F0 receipt")
    if oci_f0["receipt"]["compiled_lib"] != wheel_f0["compiled_lib"]:
        _fail("OCI-target fresh F0 output differs from the wheel embedded in the image")
    for helper_name in HELPERS:
        if (
            oci_helpers["helpers"][helper_name]["artifact"]
            != wheel_helpers["helpers"][helper_name]["artifact"]
        ):
            _fail(f"OCI-target fresh {helper_name} output differs from the wheel image input")
    platform_name, architecture = OCI_PLATFORMS[target_name]
    base = _select_runtime_base(lock, target_name)
    base_oci = _validate_oci_archive(
        runtime_base_archive, expected_os="linux", expected_arch=architecture
    )
    if base_oci["manifest_digest"] != f"sha256:{base['sha256']}":
        _fail("runtime-base OCI archive does not match the frozen base manifest digest")
    base_archive_sha, _ = _sha256_regular(runtime_base_archive)
    buildx_identity = _locked_tool(
        lock, target_name=target_name, tool_name="docker-buildx", executable=buildx
    )
    syft_identity = _locked_tool(lock, target_name=target_name, tool_name="syft", executable=syft)
    skopeo_identity = _locked_tool(
        lock, target_name=target_name, tool_name="skopeo", executable=skopeo
    )
    docker_identity = _locked_tool(
        lock, target_name=target_name, tool_name="docker", executable=docker
    )
    output = _prepare_empty_dir(output_dir)
    dockerfile = _locked_repo_file(
        lock,
        lock.record["candidate_pipeline"]["dockerfile"],
        label="candidate pipeline Dockerfile",
    )
    dockerfile_sha, _ = _sha256_regular(dockerfile)
    with tempfile.TemporaryDirectory(prefix="mg-phase3-oci-build-") as temporary:
        temp = Path(temporary)
        base_snapshot = temp / "runtime-base.oci.tar"
        snapshot_sha, _ = _copy_exclusive(runtime_base_archive, base_snapshot)
        if snapshot_sha != base_archive_sha:
            _fail("runtime-base OCI archive changed after validation")
        snapshot_oci = _validate_oci_archive(
            base_snapshot, expected_os="linux", expected_arch=architecture
        )
        if snapshot_oci["manifest_digest"] != base_oci["manifest_digest"]:
            _fail("runtime-base OCI manifest changed after validation")
        base_layout = temp / "runtime-base-layout"
        _extract_oci_layout_archive(base_snapshot, base_layout)
        context = temp / "context"
        context.mkdir(mode=0o700)
        _copy_exclusive(wheel, context / "protected.whl", mode=0o400)
        context_manifest = _tree_manifest(context)
        if (
            context_manifest["file_count"] != 1
            or context_manifest["entries"][0]["path"] != "protected.whl"
            or context_manifest["entries"][0]["sha256"] != wheel_sha
        ):
            _fail("OCI build context must contain exactly the protected wheel")
        raw = temp / "raw.oci.tar"
        _run(
            [
                str(buildx),
                "build",
                "--file",
                str(dockerfile),
                "--platform",
                platform_name,
                "--network",
                "none",
                "--pull=false",
                "--build-context",
                f"runtime_base=oci-layout://{base_layout}",
                "--build-arg",
                f"EXPECTED_WHEEL_SHA256={wheel_sha}",
                "--build-arg",
                f"ARTIFACT_VERSION={lock.version}",
                "--build-arg",
                f"ARTIFACT_SOURCE_COMMIT={lock.source_commit}",
                "--build-arg",
                f"ARTIFACT_FAMILY_ID={lock.family_id}",
                "--build-arg",
                f"SOURCE_DATE_EPOCH={lock.source_date_epoch}",
                "--build-arg",
                f"EXPECTED_PYTHON_VERSION={_toolchain_version(lock, target_name, 'python-runtime')}",
                "--build-arg",
                f"EXPECTED_SEMGREP_VERSION={_toolchain_version(lock, target_name, 'semgrep')}",
                "--build-arg",
                f"EXPECTED_NODE_VERSION={_toolchain_version(lock, target_name, 'node-runtime')}",
                "--build-arg",
                f"EXPECTED_JAVA_VERSION={_toolchain_version(lock, target_name, 'java-runtime')}",
                "--provenance=false",
                "--sbom=false",
                "--output",
                f"type=oci,dest={raw}",
                str(context),
            ],
            cwd=context,
            env={
                **os.environ,
                "SOURCE_DATE_EPOCH": str(lock.source_date_epoch),
                "BUILDKIT_MULTI_PLATFORM": "1",
                "TZ": "UTC",
                "LC_ALL": "C",
            },
        )
        artifact = output / f"metricguard-enterprise-{lock.version}-{architecture}.oci.tar"
        canonicalize_oci_archive(raw, artifact, source_date_epoch=lock.source_date_epoch)
    artifact_sha, _ = _sha256_regular(artifact)
    candidate_oci = _validate_oci_archive(artifact, expected_os="linux", expected_arch=architecture)
    labels = candidate_oci.get("labels")
    if (
        candidate_oci.get("user") != "65532:65532"
        or candidate_oci.get("entrypoint") != ["/opt/metricguard/bin/metricguard"]
        or not isinstance(labels, dict)
        or labels.get("io.metricguard.candidate-only") != "true"
        or labels.get("io.metricguard.publication-authorized") != "false"
        or labels.get("io.metricguard.artifact-family") != lock.family_id
        or labels.get("org.opencontainers.image.revision") != lock.source_commit
        or labels.get("org.opencontainers.image.version") != lock.version
    ):
        _fail("candidate OCI runtime user/entrypoint/provenance labels are invalid")
    descriptor = _locked_repo_file(
        lock, lock.record["rulepack"]["descriptor"], label="rulepack descriptor"
    )
    rulepack_basename = _read_json(descriptor, label="rulepack descriptor").get("pack_filename")
    if (
        not isinstance(rulepack_basename, str)
        or Path(rulepack_basename).name != rulepack_basename
        or not rulepack_basename.endswith(".mgrules")
    ):
        _fail("rulepack descriptor has no safe pack_filename")
    compile_policy = _locked_repo_file(
        lock, lock.record["compile_inputs"]["compile_policy"], label="compile policy"
    )
    layer_gate = _scan_all_oci_layers(
        candidate_archive=artifact,
        candidate_oci=candidate_oci,
        base_oci=base_oci,
        expected_pack=descriptor,
        compile_policy=compile_policy,
        rulepack_public_key_file=rulepack_public_key_file,
        rulepack_obfuscation_key_file=rulepack_obfuscation_key_file,
    )
    gates_dir = _prepare_empty_dir(output / "gates", must_not_exist=True)
    sbom = _run_syft(
        artifact=artifact,
        artifact_kind="oci-archive",
        syft=syft,
        syft_identity=syft_identity,
        output=gates_dir / "sbom.spdx.json",
        cwd=gates_dir,
    )
    smoke = _run_oci_smoke(
        archive=artifact,
        target_name=target_name,
        invocation_id=invocation_id,
        skopeo=skopeo,
        docker=docker,
        license_file=smoke_license_file,
        expected_rulepack_basename=rulepack_basename,
        output=gates_dir / "oci-smoke.json",
    )
    gates = {
        "status": "PASS",
        "artifact_sha256": artifact_sha,
        "oci_layout_index_manifest_config_layers": "PASS",
        "history_secret_path_scan": "PASS",
        "all_layer_leak_scan": layer_gate,
        "runtime_smoke": smoke,
        "sbom": sbom,
    }
    provenance_dir = _prepare_empty_dir(output / "provenance", must_not_exist=True)
    base_manifest_copy = provenance_dir / "runtime-base-manifest.json"
    base_manifest_sha, base_manifest_size = _copy_oci_blob(
        runtime_base_archive, base["sha256"], base_manifest_copy
    )
    f0_dir = _prepare_empty_dir(provenance_dir / "f0-output", must_not_exist=True)
    f0_copy = f0_dir / "f0-post-lock-receipt.json"
    f0_sha, f0_size = _copy_exclusive(f0_receipt_path, f0_copy)
    f0_report_copy = f0_dir / oci_f0["receipt"]["report"]["basename"]
    f0_manifest_copy = f0_dir / oci_f0["receipt"]["manifest"]["basename"]
    f0_report_sha, f0_report_size = _copy_exclusive(oci_f0["report_path"], f0_report_copy)
    f0_manifest_sha, f0_manifest_size = _copy_exclusive(oci_f0["manifest_path"], f0_manifest_copy)
    helper_bundle = provenance_dir / "helper-output"
    _copy_tree(helper_receipt_path.parent, helper_bundle)
    helper_copy = helper_bundle / helper_receipt_path.name
    helper_sha, helper_size = _sha256_regular(helper_copy)
    receipt = _base_candidate_receipt(
        lock=lock,
        target_name=target_name,
        replica=replica,
        artifact=artifact,
        kind="oci-archive",
        invocation_id=invocation_id,
        builder_id=builder_id,
        inputs={
            "post_lock_f0_output_receipt": {
                "path": "provenance/f0-output/f0-post-lock-receipt.json",
                "sha256": f0_sha,
                "size_bytes": f0_size,
            },
            "post_lock_helper_output_receipt": {
                "path": f"provenance/helper-output/{helper_receipt_path.name}",
                "sha256": helper_sha,
                "size_bytes": helper_size,
            },
            "f0_report": {
                "path": f"provenance/f0-output/{f0_report_copy.name}",
                "sha256": f0_report_sha,
                "size_bytes": f0_report_size,
            },
            "f0_manifest": {
                "path": f"provenance/f0-output/{f0_manifest_copy.name}",
                "sha256": f0_manifest_sha,
                "size_bytes": f0_manifest_size,
            },
            "f0_compiled_lib": oci_f0["receipt"]["compiled_lib"],
            "post_lock_helper_output_bundle": _tree_receipt_identity(
                helper_bundle, relative_path="provenance/helper-output"
            ),
            "wheel_target": wheel_target,
            "wheel_sha256": wheel_sha,
            "wheel_receipt_sha256": _sha256_regular(wheel_receipt_path)[0],
            "runtime_base": base,
            "runtime_base_archive_sha256": base_archive_sha,
            "runtime_base_manifest": {
                "path": "provenance/runtime-base-manifest.json",
                "sha256": base_manifest_sha,
                "size_bytes": base_manifest_size,
            },
            "dockerfile_sha256": dockerfile_sha,
            "tools": {
                "docker-buildx": buildx_identity,
                "docker": docker_identity,
                "skopeo": skopeo_identity,
            },
        },
        gates=gates,
    )
    _write_exclusive(output / "candidate-build-receipt.json", _canonical_json(receipt))
    return receipt


def _validate_receipt_file_identity(
    receipt_path: Path, identity: object, *, label: str
) -> tuple[Path, str, int]:
    if not isinstance(identity, dict):
        _fail(f"{label} identity is missing")
    relpath = _safe_relpath(identity.get("path"), label=f"{label}.path")
    path = receipt_path.parent.joinpath(*PurePosixPath(relpath).parts)
    digest, size = _sha256_regular(path)
    if digest != identity.get("sha256") or size != identity.get("size_bytes"):
        _fail(f"{label} bytes differ from candidate receipt")
    return path, digest, size


def _validate_receipt_tree_identity(
    receipt_path: Path, identity: object, *, label: str
) -> tuple[Path, dict[str, Any]]:
    if not isinstance(identity, dict) or set(identity) != {
        "path",
        "sha256",
        "file_count",
        "size_bytes",
    }:
        _fail(f"{label} tree identity is missing or noncanonical")
    relpath = _safe_relpath(identity.get("path"), label=f"{label}.path")
    root = receipt_path.parent.joinpath(*PurePosixPath(relpath).parts)
    observed = _tree_manifest(root)
    observed_identity = _tree_receipt_identity(root, relative_path=relpath)
    for field in ("sha256", "file_count", "size_bytes"):
        if identity.get(field) != observed_identity[field]:
            _fail(f"{label} tree {field} differs from candidate receipt")
    return root, observed


def _require_exact_file_identity(value: object, *, label: str) -> dict[str, Any]:
    if (
        not isinstance(value, dict)
        or set(value) != {"path", "sha256", "size_bytes"}
        or not isinstance(value.get("sha256"), str)
        or not _SHA256_RE.fullmatch(value["sha256"])
        or isinstance(value.get("size_bytes"), bool)
        or not isinstance(value.get("size_bytes"), int)
        or value["size_bytes"] <= 0
    ):
        _fail(f"{label} is not an exact file identity")
    _safe_relpath(value.get("path"), label=f"{label}.path")
    return value


def _validate_tool_receipt_identity(
    value: object, *, lock: LockContext, target_name: str, tool_name: str
) -> None:
    if (
        not isinstance(value, dict)
        or set(value) != {"name", "version", "sha256", "size_bytes"}
        or value.get("name") != tool_name
        or tool_name not in _target(lock, target_name).get("toolchains", [])
        or not isinstance(value.get("size_bytes"), int)
        or isinstance(value.get("size_bytes"), bool)
        or value["size_bytes"] <= 0
    ):
        _fail(f"{tool_name} gate identity is noncanonical")
    matches = [
        item
        for item in lock.record.get("toolchains", [])
        if isinstance(item, dict) and item.get("name") == tool_name
    ]
    if (
        len(matches) != 1
        or value.get("version") != matches[0].get("version")
        or value.get("sha256") != matches[0].get("binary", {}).get("sha256")
    ):
        _fail(f"{tool_name} gate identity differs from ARTIFACT_INPUT_LOCK")


def _validate_candidate_input_provenance(
    receipt_path: Path,
    receipt: dict[str, Any],
    *,
    lock: LockContext,
    target_name: str,
    replica: str,
) -> dict[str, Any]:
    inputs = receipt.get("inputs")
    if not isinstance(inputs, dict):
        _fail("candidate receipt inputs are missing")
    common_keys = {
        "post_lock_f0_output_receipt",
        "post_lock_helper_output_receipt",
        "f0_report",
        "f0_manifest",
        "f0_compiled_lib",
        "post_lock_helper_output_bundle",
    }
    if target_name in WHEEL_PLATFORMS:
        expected_keys = common_keys | {"wheel_assembly_receipt", "build_id"}
    else:
        expected_keys = common_keys | {
            "wheel_target",
            "wheel_sha256",
            "wheel_receipt_sha256",
            "runtime_base",
            "runtime_base_archive_sha256",
            "runtime_base_manifest",
            "dockerfile_sha256",
            "tools",
        }
    if set(inputs) != expected_keys:
        _fail("candidate receipt inputs have a noncanonical field set")
    for name in (
        "post_lock_f0_output_receipt",
        "post_lock_helper_output_receipt",
        "f0_report",
        "f0_manifest",
    ):
        _require_exact_file_identity(inputs.get(name), label=name)
    f0_path, f0_sha, _ = _validate_receipt_file_identity(
        receipt_path,
        inputs.get("post_lock_f0_output_receipt"),
        label="post-lock F0 receipt",
    )
    helper_path, _, _ = _validate_receipt_file_identity(
        receipt_path,
        inputs.get("post_lock_helper_output_receipt"),
        label="post-lock helper receipt",
    )
    f0_receipt = _read_json(f0_path, label="candidate direct F0 receipt")
    f0_payload = _validate_f0_receipt_document(
        f0_receipt, lock=lock, target_name=target_name, replica=replica
    )
    helper_receipt = _read_json(helper_path, label="candidate helper receipt")
    _validate_helper_receipt_document(
        helper_receipt, lock=lock, target_name=target_name, replica=replica
    )
    _validate_helper_runner_attestation(
        helper_path,
        helper_receipt,
        lock=lock,
        target_name=target_name,
        replica=replica,
        # GitHub artifact transport normalizes file modes. Producer custody was
        # already gated before upload; the transported copy is authenticated by
        # its lock-pinned bytes, strict schema, builder, target, and replica.
        require_nonwritable=False,
    )
    if (
        helper_receipt.get("production_stamp_receipt_sha256") != f0_sha
        or helper_receipt.get("invocation_id") != f0_payload.get("invocation_id")
        or helper_receipt.get("build_id") != f0_payload.get("engine_build_id")
        or receipt.get("invocation_id") != f0_payload.get("invocation_id")
        or receipt.get("builder_id") != helper_receipt.get("builder_id")
        or receipt.get("builder_id") != f0_payload.get("builder_id")
        or helper_receipt.get("runner_attestation_sha256")
        != f0_payload.get("runner_attestation_sha256")
        or inputs.get("f0_compiled_lib") != f0_receipt.get("compiled_lib")
    ):
        _fail("candidate F0/helper/invocation provenance is not one atomic build")
    report_path, report_sha, report_size = _validate_receipt_file_identity(
        receipt_path, inputs.get("f0_report"), label="candidate F0 report"
    )
    manifest_path, manifest_sha, manifest_size = _validate_receipt_file_identity(
        receipt_path, inputs.get("f0_manifest"), label="candidate F0 manifest"
    )
    if (
        report_path.name != f0_receipt["report"]["basename"]
        or report_sha != f0_receipt["report"]["sha256"]
        or report_size != f0_receipt["report"]["size_bytes"]
        or manifest_path.name != f0_receipt["manifest"]["basename"]
        or manifest_sha != f0_receipt["manifest"]["sha256"]
        or manifest_size != f0_receipt["manifest"]["size_bytes"]
    ):
        _fail("candidate F0 report/manifest bytes differ from the direct receipt")
    helper_root, _ = _validate_receipt_tree_identity(
        receipt_path,
        inputs.get("post_lock_helper_output_bundle"),
        label="post-lock helper output bundle",
    )
    if helper_path.parent != helper_root:
        _fail("candidate helper receipt is not inside the bound atomic helper bundle")
    for helper_name in HELPERS:
        artifact = helper_receipt["helpers"][helper_name]["artifact"]
        helper_artifact = helper_root / artifact["basename"]
        digest, size = _sha256_regular(helper_artifact)
        if digest != artifact["sha256"] or size != artifact["size_bytes"]:
            _fail(f"candidate helper bundle bytes drifted: {helper_name}")
    result: dict[str, Any] = {
        "f0_receipt": f0_receipt,
        "helper_receipt": helper_receipt,
    }
    if target_name in WHEEL_PLATFORMS:
        if inputs.get("build_id") != f0_payload.get("engine_build_id"):
            _fail("wheel input build ID differs from direct F0 output")
        _require_exact_file_identity(
            inputs.get("wheel_assembly_receipt"), label="wheel assembly receipt"
        )
        assembly_path, _, _ = _validate_receipt_file_identity(
            receipt_path,
            inputs["wheel_assembly_receipt"],
            label="wheel assembly receipt",
        )
        assembly = _read_json(assembly_path, label="wheel assembly receipt")
        artifact = receipt["artifact"]
        validation = assembly.get("wheel_archive_validation")
        if (
            assembly.get("receipt_kind") != "PROTECTED_WHEEL_ASSEMBLY_RECEIPT"
            or assembly.get("rehearsal") is not False
            or assembly.get("release_eligible") is not True
            or assembly.get("wheel_sha256") != artifact["sha256"]
            or assembly.get("wheel_size_bytes") != artifact["size_bytes"]
            or Path(str(assembly.get("wheel", ""))).name != artifact["basename"]
            or assembly.get("engine_sha") != lock.source_commit
            or assembly.get("source_date_epoch") != lock.source_date_epoch
            or assembly.get("version") != lock.version
            or assembly.get("tag") != f"cp311-abi3-{WHEEL_PLATFORMS[target_name]}"
            or not isinstance(validation, dict)
            or validation.get("verified") is not True
        ):
            _fail("wheel assembly receipt does not bind the protected candidate")
        result["assembly_receipt"] = assembly
        result["installed_helper_sha256"] = _authenticated_installed_helper_identities(
            assembly, helper_receipt
        )
    else:
        if (
            inputs.get("wheel_target") != OCI_WHEEL_TARGETS[target_name]
            or not isinstance(inputs.get("wheel_sha256"), str)
            or not _SHA256_RE.fullmatch(inputs["wheel_sha256"])
            or not isinstance(inputs.get("wheel_receipt_sha256"), str)
            or not _SHA256_RE.fullmatch(inputs["wheel_receipt_sha256"])
            or inputs.get("runtime_base") != _select_runtime_base(lock, target_name)
            or not isinstance(inputs.get("runtime_base_archive_sha256"), str)
            or not _SHA256_RE.fullmatch(inputs["runtime_base_archive_sha256"])
            or inputs.get("dockerfile_sha256")
            != lock.record["candidate_pipeline"]["dockerfile"]["sha256"]
        ):
            _fail("OCI candidate input binding is invalid")
        tools = inputs.get("tools")
        if not isinstance(tools, dict) or set(tools) != {
            "docker-buildx",
            "docker",
            "skopeo",
        }:
            _fail("OCI candidate tool binding is noncanonical")
        for tool_name, identity in tools.items():
            _validate_tool_receipt_identity(
                identity, lock=lock, target_name=target_name, tool_name=tool_name
            )
        _require_exact_file_identity(
            inputs.get("runtime_base_manifest"), label="runtime base manifest"
        )
        base_manifest_path, base_manifest_sha, _ = _validate_receipt_file_identity(
            receipt_path,
            inputs["runtime_base_manifest"],
            label="runtime base manifest",
        )
        if base_manifest_sha != inputs["runtime_base"]["sha256"]:
            _fail("runtime base manifest differs from its frozen digest")
        base_manifest = _read_json(base_manifest_path, label="runtime base manifest")
        layers = base_manifest.get("layers")
        if base_manifest.get("schemaVersion") != 2 or not isinstance(layers, list) or not layers:
            _fail("runtime base manifest has no canonical OCI layer list")
        base_layers = []
        for index, descriptor in enumerate(layers):
            blob_name, size, media_type = _descriptor_blob_name(
                descriptor, label=f"runtime base layer {index}"
            )
            base_layers.append(
                {
                    "digest": descriptor["digest"],
                    "size_bytes": size,
                    "media_type": media_type,
                    "blob_name": blob_name,
                }
            )
        result["base_oci"] = {"layers": base_layers}
    return result


def _validate_smoke_license_identity(value: object, *, label: str) -> dict[str, Any]:
    if (
        not isinstance(value, dict)
        or set(value) != {"sha256", "size_bytes"}
        or not isinstance(value.get("sha256"), str)
        or not _SHA256_RE.fullmatch(value["sha256"])
        or isinstance(value.get("size_bytes"), bool)
        or not isinstance(value.get("size_bytes"), int)
        or value["size_bytes"] <= 0
        or value["size_bytes"] > _MAX_SMOKE_LICENSE_BYTES
    ):
        _fail(f"{label} has a malformed hash-only smoke-license identity")
    return value


def _reconcile_smoke_license_identities(values: Sequence[object]) -> dict[str, Any]:
    if len(values) != len(TARGETS) * len(REPLICAS):
        _fail("smoke-license reconciliation requires all twelve candidate receipts")
    identities = [
        _validate_smoke_license_identity(value, label="candidate smoke")
        for value in values
    ]
    first = identities[0]
    if any(value != first for value in identities[1:]):
        _fail("all twelve candidate builds must use one exact smoke-license identity")
    return dict(first)


def _validate_wheel_smoke_record(
    value: object,
    *,
    expected_helpers: object,
) -> dict[str, Any]:
    if not isinstance(value, dict) or set(value) != {
        "runtime_constraints",
        "command_output_sha256",
        "json_scan_proof",
        "json_scan_sha256",
        "smoke_license",
        "installed_helper_sha256",
        "state_files",
    }:
        _fail("wheel smoke receipt field set is noncanonical")
    if value.get("runtime_constraints") != {
        "network_mode": "offline/no-proxy",
        "state_home": "temporary",
    }:
        _fail("wheel smoke receipt does not prove a temporary offline state home")
    _validate_command_output_hashes(
        value.get("command_output_sha256"),
        expected=_WHEEL_SMOKE_COMMANDS,
        label="wheel smoke",
    )
    if (
        not isinstance(value.get("json_scan_sha256"), str)
        or not _SHA256_RE.fullmatch(value["json_scan_sha256"])
        or value.get("json_scan_proof")
        != {
            "expected_rule_hits": 1,
            "expected_rule_id": "MG-PY-001",
            "files_scanned": 1,
            "fixture_basename": "tiny.py",
        }
        or value.get("installed_helper_sha256") != expected_helpers
    ):
        _fail("wheel smoke receipt does not prove the installed protected wheel")
    _validate_smoke_license_identity(value.get("smoke_license"), label="wheel smoke")
    _validate_state_file_records(value.get("state_files"), label="wheel smoke state")
    return value


def _validate_oci_smoke_record(value: object) -> dict[str, Any]:
    if not isinstance(value, dict) or set(value) != {
        "container_constraints",
        "command_output_sha256",
        "json_scan_proof",
        "json_scan_sha256",
        "smoke_license",
        "state_files",
        "cleanup",
    }:
        _fail("OCI runtime smoke receipt field set is noncanonical")
    if value.get("container_constraints") != {
        "image_tag": "ephemeral",
        "network_mode": "none",
        "root_filesystem": "read-only",
        "runtime_user": "65532:65532",
        "state_volume": "ephemeral-reused",
    } or value.get("cleanup") != "image-tag-and-state-volume-removed":
        _fail("OCI runtime smoke receipt lacks the exact isolated container lifecycle")
    _validate_command_output_hashes(
        value.get("command_output_sha256"),
        expected=_OCI_SMOKE_COMMANDS,
        label="OCI smoke",
    )
    if (
        not isinstance(value.get("json_scan_sha256"), str)
        or not _SHA256_RE.fullmatch(value["json_scan_sha256"])
        or value.get("json_scan_proof")
        != {
            "expected_rule_hits": 1,
            "expected_rule_id": "MG-PY-001",
            "files_scanned": 1,
            "fixture_basename": "tiny.py",
        }
    ):
        _fail("OCI runtime smoke receipt lacks a JSON scan output digest")
    _validate_smoke_license_identity(value.get("smoke_license"), label="OCI smoke")
    _validate_state_file_records(value.get("state_files"), label="OCI smoke state")
    return value


def _validate_candidate_gate_evidence(
    receipt_path: Path,
    receipt: dict[str, Any],
    *,
    lock: LockContext,
    target_name: str,
    provenance: dict[str, Any],
    rulepack_public_key_file: Path,
    rulepack_obfuscation_key_file: Path,
) -> dict[str, Any]:
    gates = receipt["gates"]
    artifact_sha = receipt["artifact"]["sha256"]
    wheel_keys = {
        "status",
        "artifact_sha256",
        "leak_and_adversarial_extraction",
        "abi3audit",
        "offline_install_smoke",
        "sbom",
    }
    oci_keys = {
        "status",
        "artifact_sha256",
        "oci_layout_index_manifest_config_layers",
        "history_secret_path_scan",
        "all_layer_leak_scan",
        "runtime_smoke",
        "sbom",
    }
    if (
        not isinstance(gates, dict)
        or set(gates) != (wheel_keys if target_name in WHEEL_PLATFORMS else oci_keys)
        or gates.get("status") != "PASS"
        or gates.get("artifact_sha256") != artifact_sha
    ):
        _fail("candidate gate receipt has a noncanonical field set or artifact binding")
    sbom_identity = gates.get("sbom")
    if not isinstance(sbom_identity, dict) or set(sbom_identity) != {
        "path",
        "sha256",
        "size_bytes",
        "package_count",
        "generator",
    }:
        _fail("Syft SBOM identity is noncanonical")
    _validate_tool_receipt_identity(
        sbom_identity.get("generator"),
        lock=lock,
        target_name=target_name,
        tool_name="syft",
    )
    sbom_path, sbom_sha, sbom_size = _validate_receipt_file_identity(
        receipt_path.parent / "gates" / "candidate-build-receipt.anchor",
        sbom_identity,
        label="Syft SBOM",
    )
    del sbom_sha, sbom_size
    observed_sbom = _validate_spdx(sbom_path, expected_tool=sbom_identity.get("generator", {}))
    if observed_sbom.get("package_count") != sbom_identity.get("package_count"):
        _fail("Syft SBOM package count differs from gate receipt")
    if receipt["artifact"]["kind"] == "wheel":
        leak = gates.get("leak_and_adversarial_extraction")
        _require_exact_file_identity(leak, label="wheel leak receipt")
        leak_path, _, _ = _validate_receipt_file_identity(
            receipt_path.parent / "gates" / "candidate-build-receipt.anchor",
            leak,
            label="wheel leak receipt",
        )
        verification_evidence = _rulepack_verification_evidence_from_files(
            rulepack_public_key_file,
            rulepack_obfuscation_key_file,
            label="final wheel rulepack verification",
        )
        _validate_leak_receipt(
            leak_path,
            artifact_sha256=artifact_sha,
            expected_rulepack_verification=verification_evidence,
        )
        smoke = gates.get("offline_install_smoke")
        _require_exact_file_identity(smoke, label="wheel smoke receipt")
        smoke_path, _, _ = _validate_receipt_file_identity(
            receipt_path.parent / "gates" / "candidate-build-receipt.anchor",
            smoke,
            label="wheel smoke receipt",
        )
        smoke_record = _read_json(smoke_path, label="wheel smoke receipt")
        expected_helpers = provenance.get("installed_helper_sha256")
        _validate_wheel_smoke_record(smoke_record, expected_helpers=expected_helpers)
        abi = gates.get("abi3audit")
        if (
            not isinstance(abi, dict)
            or set(abi) != {"tool", "report", "nonempty_json"}
            or abi.get("nonempty_json") is not True
        ):
            _fail("final wheel lacks nonempty abi3audit evidence")
        _validate_tool_receipt_identity(
            abi.get("tool"),
            lock=lock,
            target_name=target_name,
            tool_name="abi3audit",
        )
        _require_exact_file_identity(abi.get("report"), label="abi3audit report")
        abi_path, _, _ = _validate_receipt_file_identity(
            receipt_path.parent / "gates" / "candidate-build-receipt.anchor",
            abi.get("report"),
            label="abi3audit report",
        )
        if not _read_json(abi_path, label="abi3audit report"):
            _fail("abi3audit report is empty")
    else:
        if (
            gates.get("oci_layout_index_manifest_config_layers") != "PASS"
            or gates.get("history_secret_path_scan") != "PASS"
            or not isinstance(gates.get("all_layer_leak_scan"), dict)
        ):
            _fail("final OCI archive lacks layer/history/leak PASS evidence")
        artifact_path = receipt_path.parent / receipt["artifact"]["basename"]
        _platform, architecture = OCI_PLATFORMS[target_name]
        candidate_oci = _validate_oci_archive(
            artifact_path, expected_os="linux", expected_arch=architecture
        )
        _validate_all_oci_layer_evidence(
            gates["all_layer_leak_scan"],
            candidate_oci=candidate_oci,
            base_oci=provenance["base_oci"],
        )
        smoke = gates.get("runtime_smoke")
        _require_exact_file_identity(smoke, label="OCI runtime smoke receipt")
        smoke_path, _, _ = _validate_receipt_file_identity(
            receipt_path.parent / "gates" / "candidate-build-receipt.anchor",
            smoke,
            label="OCI runtime smoke receipt",
        )
        smoke_record = _read_json(smoke_path, label="OCI runtime smoke receipt")
        _validate_oci_smoke_record(smoke_record)
        descriptor = _locked_repo_file(
            lock, lock.record["rulepack"]["descriptor"], label="rulepack descriptor"
        )
        compile_policy = _locked_repo_file(
            lock,
            lock.record["compile_inputs"]["compile_policy"],
            label="compile policy",
        )
        observed_layers = _scan_all_oci_layers(
            candidate_archive=artifact_path,
            candidate_oci=candidate_oci,
            base_oci=provenance["base_oci"],
            expected_pack=descriptor,
            compile_policy=compile_policy,
            rulepack_public_key_file=rulepack_public_key_file,
            rulepack_obfuscation_key_file=rulepack_obfuscation_key_file,
        )
        _reconcile_all_oci_layer_evidence(
            gates["all_layer_leak_scan"],
            observed_layers,
        )
    return {
        "sbom_path": sbom_path,
        "smoke_license": smoke_record["smoke_license"],
    }


def finalize(
    *,
    lock: LockContext,
    build_root: Path,
    rulepack_public_key_file: Path,
    rulepack_obfuscation_key_file: Path,
    output_dir: Path,
) -> dict[str, Any]:
    build_root = _lexical_absolute(build_root)
    root_fd = _open_directory(build_root)
    os.close(root_fd)
    receipt_census = _census_candidate_receipts(build_root)
    receipts: dict[tuple[str, str], tuple[Path, dict[str, Any], Path, dict[str, Any]]] = {}
    receipt_documents: dict[tuple[str, str], dict[str, Any]] = {}
    invocation_ids: set[str] = set()
    smoke_license_identities: list[dict[str, Any]] = []
    for replica in REPLICAS:
        for target_name in TARGETS:
            receipt_path, receipt = receipt_census[(target_name, replica)]
            artifact_path, _digest, _size = _validate_candidate_artifact(
                receipt_path,
                receipt,
                lock=lock,
                target_name=target_name,
                replica=replica,
            )
            provenance = _validate_candidate_input_provenance(
                receipt_path,
                receipt,
                lock=lock,
                target_name=target_name,
                replica=replica,
            )
            evidence = _validate_candidate_gate_evidence(
                receipt_path,
                receipt,
                lock=lock,
                target_name=target_name,
                provenance=provenance,
                rulepack_public_key_file=rulepack_public_key_file,
                rulepack_obfuscation_key_file=rulepack_obfuscation_key_file,
            )
            smoke_identity = evidence["smoke_license"]
            smoke_license_identities.append(smoke_identity)
            invocation_id = receipt.get("invocation_id")
            if not isinstance(invocation_id, str) or not _SAFE_NAME_RE.fullmatch(invocation_id):
                _fail("candidate receipt invocation ID is invalid")
            invocation_ids.add(invocation_id)
            if target_name in OCI_PLATFORMS:
                _platform, arch = OCI_PLATFORMS[target_name]
                _validate_oci_archive(artifact_path, expected_os="linux", expected_arch=arch)
            receipt_documents[(target_name, replica)] = receipt
            receipts[(replica, target_name)] = (
                receipt_path,
                receipt,
                artifact_path,
                evidence,
            )
    if len(invocation_ids) != 1:
        _fail("all twelve candidate builds must belong to one counted invocation")
    builder_ids = _validate_builder_fleet(receipt_documents)
    _validate_oci_wheel_receipt_bindings(receipt_census)
    smoke_license_identity = _reconcile_smoke_license_identities(
        smoke_license_identities
    )

    output = _prepare_empty_dir(output_dir, must_not_exist=True)
    selected: list[dict[str, Any]] = []
    comparisons: list[dict[str, Any]] = []
    receipt_records: list[dict[str, Any]] = []
    input_receipts: list[dict[str, Any]] = []
    for target_name in TARGETS:
        a_path, a_receipt, a_artifact, a_evidence = receipts[("a", target_name)]
        b_path, b_receipt, b_artifact, b_evidence = receipts[("b", target_name)]
        a_identity = a_receipt["artifact"]
        b_identity = b_receipt["artifact"]
        if a_identity != b_identity:
            _fail(f"EQ-009 exact artifact identity failed for {target_name}")
        # Rehash both immediately before designation. SHA-256+size equality is
        # the byte-exact comparison contract; OCI tar headers were canonicalized
        # before these hashes were recorded.
        a_sha, a_size = _sha256_regular(a_artifact)
        b_sha, b_size = _sha256_regular(b_artifact)
        if (a_sha, a_size) != (b_sha, b_size):
            _fail(f"EQ-009 byte equality failed for {target_name}")
        copied_candidates: dict[
            str,
            tuple[Path, Path, dict[str, Any], dict[str, Any]],
        ] = {}
        for replica, receipt_path, receipt, evidence in (
            ("a", a_path, a_receipt, a_evidence),
            ("b", b_path, b_receipt, b_evidence),
        ):
            source_root = receipt_path.parent
            artifact_source = source_root / receipt["artifact"]["basename"]
            observed_top_level = {path.name for path in source_root.iterdir()}
            expected_top_level = {
                "candidate-build-receipt.json",
                receipt["artifact"]["basename"],
                "gates",
                "provenance",
            }
            if observed_top_level != expected_top_level:
                _fail(
                    "candidate output has an extra or missing top-level entry: "
                    f"{target_name}/{replica}"
                )

            # Preserve the producer's receipt-relative layout. A copied receipt
            # is only portable when its artifact, gates, and provenance remain
            # siblings at the same paths authenticated by the original record.
            candidate_destination = _prepare_empty_dir(
                output / "candidates" / target_name / replica,
                must_not_exist=True,
            )
            receipt_sha, receipt_size = _sha256_regular(receipt_path)
            receipt_destination = candidate_destination / "candidate-build-receipt.json"
            copied_receipt_sha, copied_receipt_size = _copy_exclusive(
                receipt_path,
                receipt_destination,
            )
            if (copied_receipt_sha, copied_receipt_size) != (receipt_sha, receipt_size):
                _fail("candidate receipt changed while preserving its portable layout")
            artifact_destination = candidate_destination / artifact_source.name
            _copy_exclusive(artifact_source, artifact_destination)
            _copy_tree(source_root / "gates", candidate_destination / "gates")
            copied_provenance_tree = _copy_tree(
                source_root / "provenance",
                candidate_destination / "provenance",
            )

            copied_receipt = _read_json(
                receipt_destination,
                label="portable final candidate receipt",
            )
            if copied_receipt != receipt:
                _fail("portable candidate receipt differs from its validated source")
            copied_artifact, copied_artifact_sha, copied_artifact_size = (
                _validate_candidate_artifact(
                    receipt_destination,
                    copied_receipt,
                    lock=lock,
                    target_name=target_name,
                    replica=replica,
                )
            )
            copied_provenance = _validate_candidate_input_provenance(
                receipt_destination,
                copied_receipt,
                lock=lock,
                target_name=target_name,
                replica=replica,
            )
            copied_evidence = _validate_candidate_gate_evidence(
                receipt_destination,
                copied_receipt,
                lock=lock,
                target_name=target_name,
                provenance=copied_provenance,
                rulepack_public_key_file=rulepack_public_key_file,
                rulepack_obfuscation_key_file=rulepack_obfuscation_key_file,
            )
            attestation_sha256 = copied_provenance["f0_receipt"]["payload"][
                "runner_attestation_sha256"
            ]
            receipt_records.append(
                {
                    "target": target_name,
                    "replica": replica,
                    "path": receipt_destination.relative_to(output).as_posix(),
                    "sha256": receipt_sha,
                    "size_bytes": receipt_size,
                    "builder_id": copied_receipt["builder_id"],
                    "runner_attestation_sha256": attestation_sha256,
                }
            )
            input_receipts.append(
                {
                    "target": target_name,
                    "replica": replica,
                    "kind": "candidate_input_provenance_tree",
                    "path": (candidate_destination / "provenance")
                    .relative_to(output)
                    .as_posix(),
                    "sha256": copied_provenance_tree["sha256"],
                    "file_count": copied_provenance_tree["file_count"],
                    "size_bytes": copied_provenance_tree["size_bytes"],
                }
            )
            for input_name in (
                "post_lock_f0_output_receipt",
                "post_lock_helper_output_receipt",
            ):
                source, source_sha, source_size = _validate_receipt_file_identity(
                    receipt_destination,
                    copied_receipt["inputs"].get(input_name),
                    label=input_name,
                )
                input_receipts.append(
                    {
                        "target": target_name,
                        "replica": replica,
                        "kind": input_name,
                        "path": source.relative_to(output).as_posix(),
                        "sha256": source_sha,
                        "size_bytes": source_size,
                    }
                )
            copied_candidates[replica] = (
                copied_artifact,
                receipt_destination,
                copied_provenance,
                copied_evidence,
            )

        designated_artifact, _designated_receipt, designated_provenance, designated_evidence = (
            copied_candidates["a"]
        )
        designated_sha, designated_size = _sha256_regular(designated_artifact)
        a_attestation = designated_provenance["f0_receipt"]["payload"][
            "runner_attestation_sha256"
        ]
        b_attestation = copied_candidates["b"][2]["f0_receipt"]["payload"][
            "runner_attestation_sha256"
        ]
        selected.append(
            {
                "target": target_name,
                "path": designated_artifact.relative_to(output).as_posix(),
                "kind": a_identity["kind"],
                "sha256": designated_sha,
                "size_bytes": designated_size,
                "designated_replica": "a",
                "reproducibility_replica": "b",
                "designated_builder_id": a_receipt["builder_id"],
                "reproducibility_builder_id": b_receipt["builder_id"],
                "designated_runner_attestation_sha256": a_attestation,
                "reproducibility_runner_attestation_sha256": b_attestation,
            }
        )
        comparisons.append(
            {
                "target": target_name,
                "replica_a_sha256": a_sha,
                "replica_b_sha256": b_sha,
                "size_bytes": a_size,
                "byte_identical": True,
                "replica_a_builder_id": a_receipt["builder_id"],
                "replica_b_builder_id": b_receipt["builder_id"],
                "replica_a_runner_attestation_sha256": a_attestation,
                "replica_b_runner_attestation_sha256": b_attestation,
            }
        )
        sbom_path = designated_evidence["sbom_path"]
        sbom_sha, sbom_size = _sha256_regular(sbom_path)
        selected[-1]["sbom"] = {
            "path": sbom_path.relative_to(output).as_posix(),
            "sha256": sbom_sha,
            "size_bytes": sbom_size,
            "generator": "syft",
        }

    sums = "".join(f"{item['sha256']}  {item['path']}\n" for item in selected)
    _write_exclusive(output / "SHA256SUMS", sums.encode())
    equality = {
        "record": "P3_EQ_009_REPRODUCIBILITY",
        "schema_version": SCHEMA_VERSION,
        "comparison": "exact-sha256-and-size-after-oci-tar-canonicalization",
        "oci_canonicalization_scope": (
            "outer transport tar headers only; inner OCI config/layer drift remains "
            "byte-visible and is rejected by exact replica A/B archive equality"
        ),
        "complete_six_target_matrix": True,
        "all_byte_identical": True,
        "targets": comparisons,
    }
    _write_exclusive(output / "EQ009_REPRODUCIBILITY.json", _canonical_json(equality))
    provenance = {
        "record": "PHASE3_CANDIDATE_PROVENANCE",
        "schema_version": SCHEMA_VERSION,
        "artifact_input_lock": lock.binding(),
        "invocation_id": next(iter(invocation_ids)),
        "distinct_builder_count": len(builder_ids),
        "smoke_license": smoke_license_identity,
        "candidate_build_receipts": receipt_records,
        "post_lock_input_receipts": input_receipts,
        "publication_authorized": False,
    }
    _write_exclusive(output / "PROVENANCE.json", _canonical_json(provenance))
    manifest = {
        "record": "RC_OUTPUT_MANIFEST",
        "schema_version": SCHEMA_VERSION,
        "status": "NON_PUBLISHING_CANDIDATE_REPRODUCED",
        "candidate_designated": True,
        "release_designation_authorized": False,
        "workflow_dispatch_only": True,
        "publication_authorized": False,
        "signing_authorized": False,
        "artifact_input_lock": lock.binding(),
        "invocation_id": next(iter(invocation_ids)),
        "distinct_builder_count": len(builder_ids),
        "smoke_license": smoke_license_identity,
        "artifact_version": lock.version,
        "target_matrix": list(TARGETS),
        "designated_output_set": "replica-a",
        "reproducibility_output_set": "replica-b",
        "artifacts": selected,
        "candidate_build_receipts": receipt_records,
        "post_lock_input_receipts": input_receipts,
        "hash_manifest": "SHA256SUMS",
        "reproducibility_record": "EQ009_REPRODUCIBILITY.json",
        "provenance": "PROVENANCE.json",
        "sbom_generator": "syft",
    }
    # Written last. A partial directory without this exact manifest is not a
    # designated candidate and cannot be mistaken for one by downstream jobs.
    _write_exclusive(output / "RC_OUTPUT_MANIFEST.json", _canonical_json(manifest))
    return manifest


def _named_paths(values: list[str], *, label: str) -> dict[str, Path]:
    result: dict[str, Path] = {}
    for value in values:
        name, separator, raw_path = value.partition("=")
        if not separator or name not in HELPERS or not raw_path or name in result:
            _fail(f"{label} must contain each helper exactly once as NAME=PATH")
        result[name] = Path(raw_path)
    if set(result) != set(HELPERS):
        _fail(f"{label} must contain exactly {list(HELPERS)}")
    return result


def inspect_lock(lock: LockContext) -> dict[str, Any]:
    required = {name for target in lock.record["targets"] for name in target.get("toolchains", [])}
    release_tools = {
        "abi3audit",
        "docker",
        "docker-buildx",
        "dotnet",
        "go",
        "java-runtime",
        "maven",
        "node-runtime",
        "python-runtime",
        "semgrep",
        "skopeo",
        "syft",
    }
    missing = sorted(release_tools - required)
    if missing:
        _fail(
            "ARTIFACT_INPUT_LOCK is not candidate-pipeline complete; missing exact "
            "target toolchain bindings: " + ", ".join(missing)
        )
    descriptor_path = _locked_repo_file(
        lock, lock.record["rulepack"]["descriptor"], label="rulepack descriptor"
    )
    descriptor = _read_json(descriptor_path, label="rulepack descriptor")
    rulepack_version = descriptor.get("rulepack_version")
    if not isinstance(rulepack_version, str) or not _SAFE_NAME_RE.fullmatch(rulepack_version):
        _fail("locked rulepack descriptor has no safe rulepack_version")
    compile_policy = _locked_repo_file(
        lock, lock.record["compile_inputs"]["compile_policy"], label="compile policy"
    )
    pack = _locked_repo_file(lock, lock.record["rulepack"]["pack"], label="rulepack")
    toolchain_records = {
        item.get("name"): item
        for item in lock.record.get("toolchains", [])
        if isinstance(item, dict) and isinstance(item.get("name"), str)
    }
    if len(toolchain_records) != len(lock.record.get("toolchains", [])):
        _fail("ARTIFACT_INPUT_LOCK toolchains are malformed")
    target_f0_runtime_inputs: dict[str, dict[str, Any]] = {}
    for target in lock.record["targets"]:
        target_name = str(target["name"])
        manifests = _target_dependency_manifests(lock, target)
        go_manifest = manifests["go-modcache"][2]
        go_tool = toolchain_records.get("go")
        if not isinstance(go_tool, dict) or "go" not in target.get("toolchains", []):
            _fail(f"target lacks its exact Go toolchain: {target_name}")
        binary = _toolchain_binary_for_target(go_tool, target=target, tool_name="go")
        version = go_tool.get("version")
        identity = target.get("identity")
        if (
            not isinstance(binary, dict)
            or not isinstance(binary.get("sha256"), str)
            or not _SHA256_RE.fullmatch(binary["sha256"])
            or not isinstance(version, str)
            or not isinstance(identity, dict)
        ):
            _fail(f"target Go toolchain identity is malformed: {target_name}")
        platform = _target_platform_token(target)
        go_os, go_arch = platform.split("/", 1)
        go_release = version if version.startswith("go") else f"go{version}"
        target_f0_runtime_inputs[target_name] = {
            "native_target": identity["native_platform"],
            "python_version": _toolchain_version(lock, target_name, "python-runtime"),
            "go_executable_path": str(_protected_tool_executable("go")),
            "go_executable_sha256": binary["sha256"],
            "go_version": f"go version {go_release} {go_os}/{go_arch}",
            "go_mod_cache_relative_path": (
                f"trees/{_CONSUMER_OUTPUT_DIRECTORIES['go-modcache']}"
            ),
            "go_mod_cache_tree_sha256": go_manifest.tree_sha256,
            "runner_attestation_sha256_by_replica": {
                replica: _target_builder_base(lock, target, replica=replica)["sha256"]
                for replica in REPLICAS
            },
        }
    return {
        "record": "PHASE3_CANDIDATE_PREFLIGHT",
        "schema_version": SCHEMA_VERSION,
        "artifact_input_lock_schema_version": lock.record["schema_version"],
        "status": "READY",
        "candidate_only": True,
        "counted_build_contract": "post-freeze-exact-source-six-target-twice-build",
        "publication_authorized": False,
        "artifact_input_lock": lock.binding(),
        "artifact_version": lock.version,
        "artifact_source_commit": lock.source_commit,
        "engine_build_id": f"{lock.version}+{lock.source_commit[:9]}",
        "source_date_epoch": lock.source_date_epoch,
        "compile_policy_path": compile_policy.relative_to(lock.repo_root).as_posix(),
        "rulepack_pack_path": pack.relative_to(lock.repo_root).as_posix(),
        "rulepack_descriptor_path": descriptor_path.relative_to(lock.repo_root).as_posix(),
        "rulepack_version": rulepack_version,
        "rulepack_trust_root_sha256": lock.record["rulepack"]["trust_root_sha256"],
        "smoke_license_max_bytes": _MAX_SMOKE_LICENSE_BYTES,
        "helper_output_receipt_basename": HELPER_OUTPUT_RECEIPT_BASENAME,
        "target_toolchains": {
            target["name"]: target["toolchains"] for target in lock.record["targets"]
        },
        "target_tool_executables": {
            target["name"]: {
                name: str(_protected_tool_executable(name))
                for name in target["toolchains"]
            }
            for target in lock.record["targets"]
        },
        "target_build_environments": {
            target["name"]: target["build_environment"] for target in lock.record["targets"]
        },
        "target_f0_runtime_inputs": target_f0_runtime_inputs,
        "targets": list(TARGETS),
        "replicas": list(REPLICAS),
        "required_toolchains": sorted(required),
    }


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo-root", type=Path, default=REPO_ROOT)
    parser.add_argument("--lock", type=Path, required=True)
    parser.add_argument(
        "--expected-lock-file-sha256",
        required=True,
        help="externally frozen SHA-256; never derive this trust anchor from --lock",
    )
    parser.add_argument(
        "--expected-lock-payload-sha256",
        required=True,
        help="independently frozen canonical payload SHA-256",
    )
    parser.add_argument(
        "--builder-repo-root",
        type=Path,
        help="clean detached checkout exactly at artifact_source_commit (counted commands only)",
    )
    parser.add_argument("--source-date-epoch", type=int, required=True)
    commands = parser.add_subparsers(dest="command", required=True)

    commands.add_parser("inspect", help="fail-closed lock/toolchain preflight")

    offline = commands.add_parser(
        "materialize-offline-inputs",
        help="verify the protected runner and extract all lock-bound dependency bundles",
    )
    offline.add_argument("--target", choices=TARGETS, required=True)
    offline.add_argument("--replica", choices=REPLICAS, required=True)
    offline.add_argument("--builder-id", required=True)
    offline.add_argument("--output-dir", type=Path, required=True)

    execute = commands.add_parser(
        "execute-helper", help="run one exact lock-bound helper command offline"
    )
    execute.add_argument("--target", choices=TARGETS, required=True)
    execute.add_argument("--replica", choices=REPLICAS, required=True)
    execute.add_argument("--helper", choices=HELPERS, required=True)
    execute.add_argument("--invocation-id", required=True)
    execute.add_argument("--build-id", required=True)
    execute.add_argument("--tool", action="append", default=[], metavar="NAME=PATH")
    execute.add_argument("--offline-inputs-dir", type=Path, required=True)
    execute.add_argument("--output-dir", type=Path, required=True)

    helpers = commands.add_parser(
        "record-helpers", help="atomically receipt all four fresh post-lock helpers"
    )
    helpers.add_argument("--target", choices=TARGETS, required=True)
    helpers.add_argument("--replica", choices=REPLICAS, required=True)
    helpers.add_argument("--invocation-id", required=True)
    helpers.add_argument("--build-id", required=True)
    helpers.add_argument("--artifact", action="append", default=[], metavar="NAME=PATH")
    helpers.add_argument("--build-record", action="append", default=[], metavar="NAME=PATH")
    helpers.add_argument("--offline-input-receipt", type=Path, required=True)
    helpers.add_argument("--f0-post-lock-receipt", type=Path, required=True)
    helpers.add_argument("--f0-report", type=Path, required=True)
    helpers.add_argument("--f0-manifest", type=Path, required=True)
    helpers.add_argument("--f0-lib-dir", type=Path, required=True)
    helpers.add_argument("--output-dir", type=Path, required=True)

    wheel = commands.add_parser("wheel", help="assemble and gate one protected wheel")
    wheel.add_argument("--target", choices=tuple(WHEEL_PLATFORMS), required=True)
    wheel.add_argument("--replica", choices=REPLICAS, required=True)
    wheel.add_argument("--invocation-id", required=True)
    wheel.add_argument("--builder-id", required=True)
    wheel.add_argument("--f0-post-lock-receipt", type=Path, required=True)
    wheel.add_argument("--f0-report", type=Path, required=True)
    wheel.add_argument("--f0-manifest", type=Path, required=True)
    wheel.add_argument("--f0-lib-dir", type=Path, required=True)
    wheel.add_argument("--post-lock-helper-output-receipt", type=Path, required=True)
    wheel.add_argument("--csharp-runtime-build-paths", type=int, required=True)
    wheel.add_argument("--syft", type=Path, required=True)
    wheel.add_argument("--abi3audit", type=Path, required=True)
    wheel.add_argument("--smoke-python", type=Path, required=True)
    wheel.add_argument("--smoke-license-file", type=Path, required=True)
    wheel.add_argument("--rulepack-public-key-file", type=Path, required=True)
    wheel.add_argument("--rulepack-obfuscation-key-file", type=Path, required=True)
    wheel.add_argument("--output-dir", type=Path, required=True)

    oci = commands.add_parser("oci", help="build, canonicalize, and gate one OCI archive")
    oci.add_argument("--target", choices=tuple(OCI_PLATFORMS), required=True)
    oci.add_argument("--replica", choices=REPLICAS, required=True)
    oci.add_argument("--invocation-id", required=True)
    oci.add_argument("--builder-id", required=True)
    oci.add_argument("--f0-post-lock-receipt", type=Path, required=True)
    oci.add_argument("--f0-report", type=Path, required=True)
    oci.add_argument("--f0-manifest", type=Path, required=True)
    oci.add_argument("--f0-lib-dir", type=Path, required=True)
    oci.add_argument("--post-lock-helper-output-receipt", type=Path, required=True)
    oci.add_argument("--wheel-build-root", type=Path, required=True)
    oci.add_argument("--runtime-base-archive", type=Path, required=True)
    oci.add_argument("--buildx", type=Path, required=True)
    oci.add_argument("--syft", type=Path, required=True)
    oci.add_argument("--skopeo", type=Path, required=True)
    oci.add_argument("--docker", type=Path, required=True)
    oci.add_argument("--smoke-license-file", type=Path, required=True)
    oci.add_argument("--rulepack-public-key-file", type=Path, required=True)
    oci.add_argument("--rulepack-obfuscation-key-file", type=Path, required=True)
    oci.add_argument("--output-dir", type=Path, required=True)

    finish = commands.add_parser("finalize", help="compare and designate the six candidates")
    finish.add_argument("--build-root", type=Path, required=True)
    finish.add_argument("--rulepack-public-key-file", type=Path, required=True)
    finish.add_argument("--rulepack-obfuscation-key-file", type=Path, required=True)
    finish.add_argument("--output-dir", type=Path, required=True)
    return parser


def main(argv: list[str] | None = None) -> int:
    args = _parser().parse_args(argv)
    try:
        if args.source_date_epoch <= 0:
            _fail("--source-date-epoch must be positive")
        if os.environ.get("SOURCE_DATE_EPOCH") != str(args.source_date_epoch):
            _fail(
                "SOURCE_DATE_EPOCH environment must exactly equal the mandatory external CLI value"
            )
        lock = _load_verified_lock(
            args.repo_root,
            args.lock,
            expected_file_sha256=args.expected_lock_file_sha256,
            expected_payload_sha256=args.expected_lock_payload_sha256,
        )
        if lock.source_date_epoch != args.source_date_epoch:
            _fail("external SOURCE_DATE_EPOCH differs from the verified lock")
        counted_commands = {
            "materialize-offline-inputs",
            "execute-helper",
            "record-helpers",
            "wheel",
            "oci",
        }
        if args.command in counted_commands:
            if args.builder_repo_root is None:
                _fail("counted candidate command requires --builder-repo-root")
            lock = _bind_counted_builder(lock, args.builder_repo_root)
        elif args.builder_repo_root is not None:
            _fail("--builder-repo-root is only valid for counted candidate commands")
        if args.command == "inspect":
            result = inspect_lock(lock)
        elif args.command == "materialize-offline-inputs":
            result = materialize_offline_inputs(
                lock=lock,
                target_name=args.target,
                replica=args.replica,
                builder_id=args.builder_id,
                output_dir=args.output_dir,
            )
        elif args.command == "execute-helper":
            result = execute_helper(
                lock=lock,
                target_name=args.target,
                replica=args.replica,
                helper_name=args.helper,
                invocation_id=args.invocation_id,
                build_id=args.build_id,
                tool_paths=_target_tool_paths(args.tool, lock=lock, target_name=args.target),
                offline_inputs_dir=args.offline_inputs_dir,
                output_dir=args.output_dir,
            )
        elif args.command == "record-helpers":
            result = record_helpers(
                lock=lock,
                target_name=args.target,
                replica=args.replica,
                artifacts=_named_paths(args.artifact, label="--artifact"),
                build_record_paths=_named_paths(args.build_record, label="--build-record"),
                offline_input_receipt_path=args.offline_input_receipt,
                production_stamp_receipt_path=args.f0_post_lock_receipt,
                f0_report_path=args.f0_report,
                f0_manifest_path=args.f0_manifest,
                f0_lib_path=args.f0_lib_dir,
                invocation_id=args.invocation_id,
                build_id=args.build_id,
                output_dir=args.output_dir,
            )
        elif args.command == "wheel":
            result = build_wheel(
                lock=lock,
                target_name=args.target,
                replica=args.replica,
                invocation_id=args.invocation_id,
                builder_id=args.builder_id,
                f0_receipt_path=args.f0_post_lock_receipt,
                f0_report_path=args.f0_report,
                f0_manifest_path=args.f0_manifest,
                f0_lib_path=args.f0_lib_dir,
                helper_receipt_path=args.post_lock_helper_output_receipt,
                csharp_runtime_build_paths=args.csharp_runtime_build_paths,
                syft=args.syft,
                abi3audit=args.abi3audit,
                smoke_python=args.smoke_python,
                smoke_license_file=args.smoke_license_file,
                rulepack_public_key_file=args.rulepack_public_key_file,
                rulepack_obfuscation_key_file=args.rulepack_obfuscation_key_file,
                output_dir=args.output_dir,
            )
        elif args.command == "oci":
            result = build_oci(
                lock=lock,
                target_name=args.target,
                replica=args.replica,
                invocation_id=args.invocation_id,
                builder_id=args.builder_id,
                f0_receipt_path=args.f0_post_lock_receipt,
                f0_report_path=args.f0_report,
                f0_manifest_path=args.f0_manifest,
                f0_lib_path=args.f0_lib_dir,
                helper_receipt_path=args.post_lock_helper_output_receipt,
                wheel_build_root=args.wheel_build_root,
                runtime_base_archive=args.runtime_base_archive,
                buildx=args.buildx,
                syft=args.syft,
                skopeo=args.skopeo,
                docker=args.docker,
                smoke_license_file=args.smoke_license_file,
                rulepack_public_key_file=args.rulepack_public_key_file,
                rulepack_obfuscation_key_file=args.rulepack_obfuscation_key_file,
                output_dir=args.output_dir,
            )
        else:
            result = finalize(
                lock=lock,
                build_root=args.build_root,
                rulepack_public_key_file=args.rulepack_public_key_file,
                rulepack_obfuscation_key_file=args.rulepack_obfuscation_key_file,
                output_dir=args.output_dir,
            )
        if args.command in counted_commands:
            # A preflight-only checkout proof is insufficient: helper/build
            # commands must not leave tracked or untracked material in the
            # exact source checkout. Re-run the complete carrier + builder
            # contract before any counted receipt is reported as successful.
            final_lock = _bind_counted_builder(lock, args.builder_repo_root)
            if final_lock.builder_contract != lock.builder_contract:
                _fail("counted builder contract changed while producing candidate output")
    except (CandidateBuildError, OSError, KeyError, TypeError) as exc:
        print(f"PHASE3 CANDIDATE ERROR: {exc}", file=sys.stderr)
        return 2
    print(json.dumps(result, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
