#!/usr/bin/env python3
"""Build and verify the final Phase 3 ``ARTIFACT_INPUT_LOCK``.

The lock is intentionally an input record, not an artifact-output manifest. It
is created from the clean, pushed commit that will be checked out for every
counted build. That exact commit is recorded as ``artifact_source_commit``.
After the candidate lock is committed as evidence, ``verify`` may run from a
later clean, pushed descendant: it still requires the source commit to be in
the checkout's ancestry and recomputes every repository-relative identity.

Local inputs are represented by recomputable SHA-256 identities. Toolchains
may instead use a credential-free HTTPS URL plus version and SHA-256, and base
images use an immutable reference plus version and SHA-256; verification of
those external pins is structural and never performs network I/O. The only
time value is the required ``SOURCE_DATE_EPOCH`` derived from a named commit.

The in-record ``lock_sha256`` is a deterministic digest of the JSON payload
with that field omitted.  It detects accidental corruption but is not a trust
anchor.  Counted builders must also receive the externally frozen SHA-256 of
the exact canonical lock-file bytes and pass it to ``verify_lock``.  A later
post-freeze production-stamp receipt may bind that file digest; it is an output
and is deliberately forbidden from the pre-freeze F0 inputs bound here.

This module does not publish, sign, build, or freeze anything by itself. The
``build`` command writes a candidate lock to an explicit path; the release
coordinator decides when that candidate is authoritative.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import stat
import subprocess
import sys
import tempfile
from pathlib import Path, PurePosixPath
from typing import Any, NoReturn
from urllib.parse import urlsplit

import yaml

SCHEMA_VERSION = 2
ARTIFACT_NAME = "ARTIFACT_INPUT_LOCK"
ROUND_NUMBER = 1034

TARGET_MATRIX = (
    "wheel-manylinux_2_28_x86_64",
    "wheel-manylinux_2_28_aarch64",
    "wheel-macosx_14_0_arm64",
    "wheel-macosx_15_0_x86_64",
    "oci-linux-amd64",
    "oci-linux-arm64",
)
HELPER_NAMES = ("go_ssa", "csharp_ssa", "java_ssa", "typescript_ssa")
F0_BUILD_VERSIONS = ("3.11", "3.12", "3.13")
F0_MODULE_COUNT = 150
MAX_JSON_BYTES = 8 * 1024 * 1024
MAX_BOUND_INPUT_BYTES = 1024 * 1024 * 1024
_STAMPED_SOURCE_PATHS = frozenset(
    {"metricguard/core/rulepack.py", "metricguard/core/_build_info.py"}
)
_POST_FREEZE_F0_KEYS = frozenset(
    {
        "artifact_input_lock_sha256",
        "ARTIFACT_INPUT_LOCK_SHA256",
        "artifact_family_id",
        "ARTIFACT_FAMILY_ID",
        "production_stamp_receipt",
    }
)

TARGET_IDENTITIES: dict[str, dict[str, str]] = {
    "wheel-manylinux_2_28_x86_64": {
        "artifact_kind": "wheel",
        "os": "linux",
        "architecture": "x86_64",
        "rid": "linux-x64",
        "native_platform": "manylinux_2_28_x86_64",
    },
    "wheel-manylinux_2_28_aarch64": {
        "artifact_kind": "wheel",
        "os": "linux",
        "architecture": "arm64",
        "rid": "linux-arm64",
        "native_platform": "manylinux_2_28_aarch64",
    },
    "wheel-macosx_14_0_arm64": {
        "artifact_kind": "wheel",
        "os": "macos",
        "architecture": "arm64",
        "rid": "osx-arm64",
        "native_platform": "macosx_14_0_arm64",
    },
    "wheel-macosx_15_0_x86_64": {
        "artifact_kind": "wheel",
        "os": "macos",
        "architecture": "x86_64",
        "rid": "osx-x64",
        "native_platform": "macosx_15_0_x86_64",
    },
    "oci-linux-amd64": {
        "artifact_kind": "oci",
        "os": "linux",
        "architecture": "x86_64",
        "rid": "linux-x64",
        "native_platform": "manylinux_2_28_x86_64",
    },
    "oci-linux-arm64": {
        "artifact_kind": "oci",
        "os": "linux",
        "architecture": "arm64",
        "rid": "linux-arm64",
        "native_platform": "manylinux_2_28_aarch64",
    },
}

TARGET_BUILD_ENVIRONMENTS: dict[str, dict[str, str]] = {
    "wheel-manylinux_2_28_x86_64": {},
    "wheel-manylinux_2_28_aarch64": {},
    "wheel-macosx_14_0_arm64": {"MACOSX_DEPLOYMENT_TARGET": "14.0"},
    "wheel-macosx_15_0_x86_64": {"MACOSX_DEPLOYMENT_TARGET": "15.0"},
    "oci-linux-amd64": {},
    "oci-linux-arm64": {},
}

_TOOLCHAIN_PLATFORM_KEYS = ("os", "architecture", "rid", "native_platform")
TARGET_PLATFORM_IDENTITIES = tuple(
    dict(zip(_TOOLCHAIN_PLATFORM_KEYS, values, strict=True))
    for values in sorted(
        {
            tuple(TARGET_IDENTITIES[target][key] for key in _TOOLCHAIN_PLATFORM_KEYS)
            for target in TARGET_MATRIX
        }
    )
)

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

_SHA256_RE = re.compile(r"^[0-9a-f]{64}$")
_COMMIT_RE = re.compile(r"^[0-9a-f]{40}$")
_SAFE_NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:+/@-]{0,127}$")
_VERSION_RE = re.compile(r"^[0-9]+(?:\.[0-9]+){1,3}(?:[A-Za-z0-9.+-]{0,64})$")
_PIN_VERSION_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:+-]{0,127}$")
_AMI_RE = re.compile(r"^ami-[0-9a-f]{8,17}$")
_AWS_ACCOUNT_ID_RE = re.compile(r"^[0-9]{12}$")
_AWS_REGION_RE = re.compile(r"^[a-z]{2,8}(?:-[a-z0-9]+){1,3}-[1-9][0-9]*$")
_CONTAINER_RE = re.compile(r"^(?P<name>[a-z0-9][a-z0-9._/:~-]*)@sha256:(?P<digest>[0-9a-f]{64})$")
_VOLATILE_KEY_RE = re.compile(
    r"(^|_)(?:authored|created|generated|updated|timestamp|time|date)(?:_at)?$"
)
_SECRET_KEY_RE = re.compile(r"(?:^|_)(?:credential|password|private|secret|token)(?:_|$)")
_JWT_RE = re.compile(r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b")

_SPEC_KEYS = {
    "schema_version",
    "artifact_source_commit",
    "source_date_epoch",
    "source_date_epoch_source_commit",
    "artifact_version",
    "baseline",
    "rules",
    "compile_inputs",
    "targets",
    "license",
    "rulepack",
    "dependency_locks",
    "toolchains",
    "immutable_bases",
    "test_baselines",
}


class ArtifactInputLockError(ValueError):
    """Raised when an input lock cannot be constructed or verified safely."""


def _fail(message: str) -> NoReturn:
    raise ArtifactInputLockError(message)


def _object_without_duplicate_keys(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for key, value in pairs:
        if key in result:
            _fail(f"duplicate JSON key {key!r}")
        result[key] = value
    return result


def _stat_identity(info: os.stat_result) -> tuple[int, int, int, int, int, int, int]:
    return (
        info.st_dev,
        info.st_ino,
        info.st_mode,
        info.st_nlink,
        info.st_size,
        info.st_mtime_ns,
        info.st_ctime_ns,
    )


def _require_single_regular_file(info: os.stat_result, *, path: Path, label: str) -> None:
    if not stat.S_ISREG(info.st_mode):
        _fail(f"{label} must be a regular file: {path}")
    if info.st_nlink != 1:
        _fail(f"{label} must have exactly one hard link: {path}")


def _read_regular_bytes(
    path: Path,
    *,
    label: str,
    max_bytes: int = MAX_JSON_BYTES,
) -> bytes:
    """Read bounded bytes from one stable, single-link, path-bound descriptor."""

    if max_bytes <= 0:
        _fail(f"internal error: invalid read limit for {label}")
    try:
        before = path.lstat()
    except OSError as exc:
        _fail(f"{label} is unreadable: {path}: {exc}")
    if stat.S_ISLNK(before.st_mode):
        _fail(f"{label} must not be a symlink: {path}")
    _require_single_regular_file(before, path=path, label=label)
    if before.st_size > max_bytes:
        _fail(f"{label} exceeds the {max_bytes}-byte read limit: {path}")
    flags = os.O_RDONLY | getattr(os, "O_CLOEXEC", 0) | getattr(os, "O_NOFOLLOW", 0)
    try:
        descriptor = os.open(path, flags)
    except OSError as exc:
        _fail(f"{label} is unreadable: {path}: {exc}")
    try:
        with os.fdopen(descriptor, "rb") as handle:
            opened = os.fstat(handle.fileno())
            if not stat.S_ISREG(opened.st_mode):
                _fail(f"{label} must be a regular file: {path}")
            if _stat_identity(before) != _stat_identity(opened):
                _fail(f"{label} path changed while it was opened: {path}")
            _require_single_regular_file(opened, path=path, label=label)
            raw = handle.read(max_bytes + 1)
            after_read = os.fstat(handle.fileno())
            if len(raw) > max_bytes:
                _fail(f"{label} exceeds the {max_bytes}-byte read limit: {path}")
            if len(raw) != opened.st_size or _stat_identity(opened) != _stat_identity(after_read):
                _fail(f"{label} changed while it was read: {path}")
    except OSError as exc:
        _fail(f"{label} is unreadable: {path}: {exc}")
    try:
        final = path.lstat()
    except OSError as exc:
        _fail(f"{label} path changed after it was read: {path}: {exc}")
    if _stat_identity(opened) != _stat_identity(final):
        _fail(f"{label} path changed while it was read: {path}")
    return raw


def _decode_json(raw: bytes, *, path: Path, label: str) -> dict[str, Any]:
    try:
        value = json.loads(raw, object_pairs_hook=_object_without_duplicate_keys)
    except ArtifactInputLockError:
        raise
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        _fail(f"{label} is malformed JSON: {path}: {exc}")
    if not isinstance(value, dict):
        _fail(f"{label} root must be a JSON object")
    return value


def _read_json_document(path: Path, *, label: str) -> tuple[dict[str, Any], bytes]:
    raw = _read_regular_bytes(path, label=label)
    return _decode_json(raw, path=path, label=label), raw


def _read_json(path: Path, *, label: str) -> dict[str, Any]:
    value, _ = _read_json_document(path, label=label)
    return value


def _exact_keys(value: Any, expected: set[str], *, context: str) -> dict[str, Any]:
    if not isinstance(value, dict):
        _fail(f"{context} must be a JSON object")
    actual = set(value)
    if actual != expected:
        missing = sorted(expected - actual)
        extra = sorted(actual - expected)
        _fail(f"{context} has invalid keys (missing={missing}, extra={extra})")
    return value


def _nonempty_string(value: Any, *, context: str, maximum: int = 256) -> str:
    if not isinstance(value, str) or not value or value != value.strip():
        _fail(f"{context} must be a nonempty, whitespace-trimmed string")
    if "\x00" in value or "\n" in value or "\r" in value or len(value) > maximum:
        _fail(f"{context} contains forbidden control characters or is too long")
    return value


def _positive_int(value: Any, *, context: str, allow_zero: bool = False) -> int:
    minimum = 0 if allow_zero else 1
    if isinstance(value, bool) or not isinstance(value, int) or value < minimum:
        qualifier = "non-negative" if allow_zero else "positive"
        _fail(f"{context} must be a {qualifier} integer")
    return value


def _sha256(value: Any, *, context: str) -> str:
    if not isinstance(value, str) or not _SHA256_RE.fullmatch(value):
        _fail(f"{context} must be exactly 64 lowercase hexadecimal characters")
    return value


def _commit(value: Any, *, context: str) -> str:
    if not isinstance(value, str) or not _COMMIT_RE.fullmatch(value):
        _fail(f"{context} must be an exact 40-character lowercase git commit")
    return value


def _safe_name(value: Any, *, context: str) -> str:
    name = _nonempty_string(value, context=context, maximum=128)
    if not _SAFE_NAME_RE.fullmatch(name):
        _fail(f"{context} is not a safe identifier")
    return name


def _pin_version(value: Any, *, context: str) -> str:
    version = _nonempty_string(value, context=context, maximum=128)
    if not _PIN_VERSION_RE.fullmatch(version):
        _fail(f"{context} is not a strict immutable version identifier")
    return version


def _require_source_date_epoch_environment(expected: int) -> None:
    raw = os.environ.get("SOURCE_DATE_EPOCH")
    if raw is None:
        _fail("SOURCE_DATE_EPOCH is required when building ARTIFACT_INPUT_LOCK")
    if not raw.isdecimal() or raw != str(int(raw)) or int(raw) <= 0:
        _fail("SOURCE_DATE_EPOCH must be a canonical positive decimal integer")
    if int(raw) != expected:
        _fail(
            "SOURCE_DATE_EPOCH environment disagrees with spec.source_date_epoch "
            f"(environment={raw}, spec={expected})"
        )


def _reject_volatile_or_secret_fields(value: Any, *, context: str = "spec") -> None:
    if isinstance(value, dict):
        for key, child in value.items():
            lowered = key.lower()
            if key != "source_date_epoch" and _VOLATILE_KEY_RE.search(lowered):
                _fail(f"{context}.{key}: volatile timestamp/date fields are forbidden")
            if _SECRET_KEY_RE.search(lowered):
                _fail(f"{context}.{key}: secret-bearing fields are forbidden")
            _reject_volatile_or_secret_fields(child, context=f"{context}.{key}")
    elif isinstance(value, list):
        for index, child in enumerate(value):
            _reject_volatile_or_secret_fields(child, context=f"{context}[{index}]")
    elif isinstance(value, str):
        if "-----BEGIN PRIVATE KEY-----" in value or _JWT_RE.search(value):
            _fail(f"{context}: secret-shaped value is forbidden")


def _run_git(repo_root: Path, *args: str, check: bool = True) -> str:
    try:
        completed = subprocess.run(
            ["git", "-C", str(repo_root), *args],
            check=False,
            capture_output=True,
            text=True,
            timeout=30,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        _fail(f"git {' '.join(args)} failed: {exc}")
    if check and completed.returncode != 0:
        detail = completed.stderr.strip() or completed.stdout.strip() or "unknown git error"
        _fail(f"git {' '.join(args)} failed: {detail}")
    return completed.stdout.strip()


def _canonical_repo_root(repo_root: Path | str) -> Path:
    candidate = Path(repo_root).resolve()
    actual = Path(_run_git(candidate, "rev-parse", "--show-toplevel")).resolve()
    if candidate != actual:
        _fail(f"repo_root must be the exact git top-level: expected {actual}, got {candidate}")
    return actual


def _remote_url_digest(repo_root: Path, remote_name: str) -> str:
    url = _run_git(repo_root, "remote", "get-url", remote_name)
    if not url:
        _fail(f"upstream remote {remote_name!r} has no URL")
    if "://" in url:
        parsed = urlsplit(url)
        if parsed.username is not None or parsed.password is not None:
            _fail("credential-bearing git remote URLs are forbidden")
    return hashlib.sha256(url.encode("utf-8")).hexdigest()


def _assert_no_hidden_index_flags(repo_root: Path) -> None:
    """Reject index flags that can hide tracked working-tree mutations."""

    try:
        completed = subprocess.run(
            [
                "git",
                "-C",
                str(repo_root),
                "ls-files",
                "--cached",
                "--full-name",
                "-v",
                "-z",
                "--",
            ],
            check=False,
            capture_output=True,
            timeout=30,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        _fail(f"cannot inspect git index flags: {exc}")
    if completed.returncode != 0:
        detail = completed.stderr.decode("utf-8", errors="replace").strip()
        _fail(f"cannot inspect git index flags: {detail or 'unknown git error'}")

    flagged: list[str] = []
    for record in completed.stdout.split(b"\0"):
        if not record:
            continue
        if len(record) < 3 or record[1:2] != b" ":
            _fail("git ls-files returned an unparseable index-flag record")
        tag = record[:1]
        if tag == b"H":
            continue
        path = os.fsdecode(record[2:])
        if tag == b"S":
            flag = "skip-worktree"
        elif tag.islower():
            flag = "assume-unchanged" if tag != b"s" else "assume-unchanged/skip-worktree"
        else:
            flag = f"non-normal-index-tag-{tag.decode('ascii', errors='replace')}"
        flagged.append(f"{path!r}:{flag}")
    if flagged:
        _fail(
            "tracked index flags are forbidden because they can hide working-tree changes: "
            + ", ".join(flagged[:20])
        )


def _clean_head(repo_root: Path, *, allowed_untracked_paths: tuple[Path, ...] = ()) -> str:
    # Check on both sides of status so a flag introduced during the cleanliness
    # query cannot silently hide a tracked mutation.
    _assert_no_hidden_index_flags(repo_root)
    try:
        completed = subprocess.run(
            [
                "git",
                "-C",
                str(repo_root),
                "status",
                "--porcelain=v1",
                "-z",
                "--untracked-files=all",
            ],
            check=False,
            capture_output=True,
            timeout=30,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        _fail(f"git status failed: {exc}")
    if completed.returncode != 0:
        detail = completed.stderr.decode("utf-8", errors="replace").strip()
        _fail(f"git status failed: {detail or 'unknown git error'}")

    allowed_records: set[bytes] = set()
    for path in allowed_untracked_paths:
        resolved = path.resolve(strict=True)
        if not resolved.is_relative_to(repo_root):
            continue
        relative = resolved.relative_to(repo_root)
        allowed_records.add(b"?? " + os.fsencode(relative))
    unexpected = [
        record
        for record in completed.stdout.split(b"\0")
        if record and record not in allowed_records
    ]
    if unexpected:
        _fail("repository must be clean, including untracked files")
    _assert_no_hidden_index_flags(repo_root)

    return _commit(_run_git(repo_root, "rev-parse", "HEAD"), context="git HEAD")


def _assert_clean_pushed_repo(
    repo_root: Path, *, allowed_untracked_paths: tuple[Path, ...] = ()
) -> dict[str, Any]:
    """Require the attached, exactly-pushed checkout used to author a lock."""

    head = _clean_head(repo_root, allowed_untracked_paths=allowed_untracked_paths)
    branch = _run_git(repo_root, "branch", "--show-current")
    if not branch:
        _fail("lock authoring requires an attached pushed tracking branch")
    _safe_name(branch, context="git branch")
    upstream_ref = _run_git(
        repo_root, "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"
    )
    _safe_name(upstream_ref, context="git upstream ref")
    upstream_commit = _commit(
        _run_git(repo_root, "rev-parse", "@{upstream}"), context="upstream commit"
    )
    if upstream_commit != head:
        _fail(
            "repository HEAD must exactly equal its pushed upstream "
            f"(HEAD={head}, upstream={upstream_commit})"
        )
    remote_name = _run_git(repo_root, "config", "--get", f"branch.{branch}.remote")
    if not remote_name or remote_name == ".":
        _fail("the tracking branch must use a named remote, not a local branch")
    _safe_name(remote_name, context="git remote name")
    return {
        "branch": branch,
        "commit": head,
        "upstream_ref": upstream_ref,
        "upstream_commit": upstream_commit,
        "remote_name": remote_name,
        "remote_url_sha256": _remote_url_digest(repo_root, remote_name),
    }


def _assert_clean_verifier_repo(
    repo_root: Path,
    *,
    expected_remote_url_sha256: str,
) -> dict[str, Any]:
    """Accept an attached pushed checkout or a remotely contained detached SHA."""

    head = _clean_head(repo_root)
    branch = _run_git(repo_root, "branch", "--show-current")
    if branch:
        attached = _assert_clean_pushed_repo(repo_root)
        if attached["remote_url_sha256"] != expected_remote_url_sha256:
            _fail("attached verifier remote URL identity differs from lock authoring remote")
        return {"checkout_mode": "attached", **attached}

    refs_output = _run_git(
        repo_root,
        "for-each-ref",
        "--format=%(refname)%00%(symref)",
        "--contains",
        head,
        "refs/remotes",
    )
    refs: list[str] = []
    for line in refs_output.splitlines():
        ref, separator, symbolic_target = line.partition("\x00")
        if not separator or symbolic_target or not ref.startswith("refs/remotes/"):
            continue
        refs.append(ref)
    refs = sorted(set(refs))
    if not refs:
        _fail(
            "detached verifier HEAD must be contained in at least one named remote-tracking branch"
        )
    configured_remotes = sorted(
        _run_git(repo_root, "remote").splitlines(),
        key=len,
        reverse=True,
    )
    matching_refs: list[str] = []
    matching_remotes: set[str] = set()
    for ref in refs:
        remote_name = next(
            (
                candidate
                for candidate in configured_remotes
                if ref.startswith(f"refs/remotes/{candidate}/")
            ),
            None,
        )
        if remote_name is None:
            continue
        if _remote_url_digest(repo_root, remote_name) == expected_remote_url_sha256:
            matching_refs.append(ref)
            matching_remotes.add(remote_name)
    if not matching_refs:
        _fail(
            "detached verifier HEAD lacks a containing remote-tracking branch "
            "from the lock authoring remote URL identity"
        )
    return {
        "checkout_mode": "detached",
        "commit": head,
        "remote_tracking_refs": matching_refs,
        "remote_names": sorted(matching_remotes),
    }


def _assert_commit_exists(repo_root: Path, commit: str, *, context: str) -> None:
    try:
        completed = subprocess.run(
            ["git", "-C", str(repo_root), "cat-file", "-e", f"{commit}^{{commit}}"],
            check=False,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
            text=True,
            timeout=30,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        _fail(f"cannot resolve {context} {commit}: {exc}")
    if completed.returncode != 0:
        _fail(f"{context} does not resolve to a local git commit: {commit}")


def _assert_ancestor(repo_root: Path, ancestor: str, descendant: str, *, context: str) -> None:
    try:
        completed = subprocess.run(
            ["git", "-C", str(repo_root), "merge-base", "--is-ancestor", ancestor, descendant],
            check=False,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
            text=True,
            timeout=30,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        _fail(f"cannot compare {context} to artifact commit: {exc}")
    if completed.returncode != 0:
        _fail(f"{context}: {ancestor} is not an ancestor of artifact commit {descendant}")


def _normalize_relpath(value: Any, *, context: str) -> str:
    raw = _nonempty_string(value, context=context, maximum=1024)
    if "\\" in raw:
        _fail(f"{context} must use POSIX separators")
    pure = PurePosixPath(raw)
    if pure.is_absolute() or raw != pure.as_posix():
        _fail(f"{context} must be a normalized repository-relative path")
    if any(part in {"", ".", "..", ".git"} for part in pure.parts):
        _fail(f"{context} contains a forbidden path component")
    return raw


def _https_url(value: Any, *, context: str) -> str:
    url = _nonempty_string(value, context=context, maximum=1024)
    try:
        parsed = urlsplit(url)
        port = parsed.port
    except ValueError as exc:
        _fail(f"{context} is not a valid URL: {exc}")
    if parsed.scheme != "https" or not parsed.hostname or not parsed.path:
        _fail(f"{context} must be an absolute HTTPS URL with a nonempty path")
    if parsed.username is not None or parsed.password is not None:
        _fail(f"{context} must not contain credentials")
    if parsed.query or parsed.fragment:
        _fail(f"{context} must not contain a mutable query or fragment")
    if parsed.hostname != parsed.hostname.lower() or parsed.scheme != parsed.scheme.lower():
        _fail(f"{context} must use a canonical lowercase scheme and host")
    if port is not None and not 1 <= port <= 65535:
        _fail(f"{context} contains an invalid port")
    return url


def _resolve_repo_path(repo_root: Path, relpath: str, *, context: str) -> Path:
    candidate = repo_root.joinpath(*PurePosixPath(relpath).parts)
    current = repo_root
    for part in PurePosixPath(relpath).parts:
        current = current / part
        try:
            info = current.lstat()
        except OSError as exc:
            _fail(f"{context} does not exist or is unreadable: {relpath}: {exc}")
        if stat.S_ISLNK(info.st_mode):
            _fail(f"{context} contains a symlink component: {relpath}")
    resolved = candidate.resolve()
    if not resolved.is_relative_to(repo_root):
        _fail(f"{context} escapes the repository: {relpath}")
    return resolved


def _regular_file_fingerprint(path: Path, *, context: str) -> dict[str, Any]:
    try:
        before = path.lstat()
    except OSError as exc:
        _fail(f"cannot inspect {context} {path}: {exc}")
    if stat.S_ISLNK(before.st_mode):
        _fail(f"{context} must not be a symlink: {path}")
    _require_single_regular_file(before, path=path, label=context)
    if before.st_size > MAX_BOUND_INPUT_BYTES:
        _fail(f"{context} exceeds the {MAX_BOUND_INPUT_BYTES}-byte bound-input limit: {path}")
    flags = os.O_RDONLY | getattr(os, "O_CLOEXEC", 0) | getattr(os, "O_NOFOLLOW", 0)
    try:
        descriptor = os.open(path, flags)
    except OSError as exc:
        _fail(f"cannot open {context} {path}: {exc}")
    try:
        with os.fdopen(descriptor, "rb") as handle:
            info = os.fstat(handle.fileno())
            if not stat.S_ISREG(info.st_mode):
                _fail(f"{context} must be a regular file: {path}")
            if _stat_identity(before) != _stat_identity(info):
                _fail(f"{context} path changed while it was opened: {path}")
            _require_single_regular_file(info, path=path, label=context)
            digest = hashlib.sha256()
            bytes_read = 0
            remaining = info.st_size
            while remaining:
                chunk = handle.read(min(1024 * 1024, remaining))
                if not chunk:
                    _fail(f"{context} became shorter while it was hashed: {path}")
                digest.update(chunk)
                bytes_read += len(chunk)
                remaining -= len(chunk)
            if handle.read(1):
                _fail(f"{context} grew while it was hashed: {path}")
            after_read = os.fstat(handle.fileno())
            if bytes_read != info.st_size or _stat_identity(info) != _stat_identity(after_read):
                _fail(f"{context} changed while it was hashed: {path}")
    except OSError as exc:
        _fail(f"cannot hash {context} {path}: {exc}")
    try:
        final = path.lstat()
    except OSError as exc:
        _fail(f"{context} path changed after it was hashed: {path}: {exc}")
    if _stat_identity(info) != _stat_identity(final):
        _fail(f"{context} path changed while it was hashed: {path}")
    return {
        # Git preserves only the executable bit. Normalizing other permission
        # bits keeps one commit portable across builder umasks.
        "mode": "0755" if info.st_mode & 0o111 else "0644",
        "size_bytes": info.st_size,
        "sha256": digest.hexdigest(),
    }


def _file_identity(repo_root: Path, relpath: str, *, context: str) -> dict[str, Any]:
    path = _resolve_repo_path(repo_root, relpath, context=context)
    fingerprint = _regular_file_fingerprint(path, context=context)
    return {
        "kind": "file",
        "path": relpath,
        **fingerprint,
    }


def _tree_entries(repo_root: Path, relpath: str, *, context: str) -> list[dict[str, Any]]:
    root = _resolve_repo_path(repo_root, relpath, context=context)
    if not root.is_dir():
        _fail(f"{context} must identify a directory tree: {relpath}")
    entries: list[dict[str, Any]] = []
    for current_root, dir_names, file_names in os.walk(root, followlinks=False):
        dir_names.sort()
        file_names.sort()
        current = Path(current_root)
        for directory in tuple(dir_names):
            directory_path = current / directory
            if directory_path.is_symlink():
                _fail(f"{context} contains a symlink directory: {directory_path}")
        for filename in file_names:
            path = current / filename
            try:
                info = path.lstat()
            except OSError as exc:
                _fail(f"cannot stat tree input {path}: {exc}")
            if stat.S_ISLNK(info.st_mode):
                _fail(f"{context} contains a symlink file: {path}")
            if not stat.S_ISREG(info.st_mode):
                _fail(f"{context} contains a non-regular file: {path}")
            fingerprint = _regular_file_fingerprint(path, context=context)
            relative = path.relative_to(root).as_posix()
            entries.append(
                {
                    "path": relative,
                    **fingerprint,
                }
            )
    if not entries:
        _fail(f"{context} must not be an empty tree: {relpath}")
    return entries


def _tree_identity(repo_root: Path, relpath: str, *, context: str) -> dict[str, Any]:
    entries = _tree_entries(repo_root, relpath, context=context)
    digest = hashlib.sha256()
    for entry in entries:
        digest.update(
            (
                f"{entry['path']}\0{entry['mode']}\0{entry['size_bytes']}\0{entry['sha256']}\n"
            ).encode()
        )
    return {
        "kind": "tree",
        "path": relpath,
        "file_count": len(entries),
        "size_bytes": sum(int(entry["size_bytes"]) for entry in entries),
        "sha256": digest.hexdigest(),
    }


def _asset_spec(value: Any, *, context: str) -> tuple[str, str]:
    obj = _exact_keys(value, {"kind", "path"}, context=context)
    kind = obj["kind"]
    if kind not in {"file", "tree"}:
        _fail(f"{context}.kind must be 'file' or 'tree'")
    return kind, _normalize_relpath(obj["path"], context=f"{context}.path")


def _materialize_asset(repo_root: Path, value: Any, *, context: str) -> dict[str, Any]:
    kind, relpath = _asset_spec(value, context=context)
    if kind == "file":
        return _file_identity(repo_root, relpath, context=context)
    return _tree_identity(repo_root, relpath, context=context)


def _materialize_toolchain_binary(repo_root: Path, value: Any, *, context: str) -> dict[str, Any]:
    if isinstance(value, dict) and value.get("kind") == "external":
        obj = _exact_keys(value, {"kind", "url", "sha256"}, context=context)
        return {
            "kind": "external",
            "url": _https_url(obj["url"], context=f"{context}.url"),
            "sha256": _sha256(obj["sha256"], context=f"{context}.sha256"),
        }
    identity = _materialize_asset(repo_root, value, context=context)
    if identity["kind"] != "file":
        _fail(f"{context} must be a repository-relative file or external HTTPS pin")
    return identity


def _identity_path(identity: dict[str, Any]) -> str:
    return str(identity["path"])


def _toolchain_binary_locator(identity: dict[str, Any]) -> str:
    if identity.get("kind") == "external":
        return str(identity["url"])
    return _identity_path(identity)


def _unique_strings(value: Any, *, context: str, required: bool = True) -> list[str]:
    if not isinstance(value, list) or (required and not value):
        _fail(f"{context} must be a {'nonempty ' if required else ''}list")
    result: list[str] = []
    for index, item in enumerate(value):
        name = _safe_name(item, context=f"{context}[{index}]")
        if name in result:
            _fail(f"{context} contains duplicate value {name!r}")
        result.append(name)
    return result


def _materialize_named_assets(
    repo_root: Path,
    value: Any,
    *,
    context: str,
    require_file: bool = False,
) -> list[dict[str, Any]]:
    if not isinstance(value, list) or not value:
        _fail(f"{context} must be a nonempty list")
    names: set[str] = set()
    paths: set[str] = set()
    result: list[dict[str, Any]] = []
    for index, item in enumerate(value):
        item_context = f"{context}[{index}]"
        obj = _exact_keys(item, {"asset", "name"}, context=item_context)
        name = _safe_name(obj["name"], context=f"{item_context}.name")
        if name in names:
            _fail(f"{context} contains duplicate name {name!r}")
        asset = _materialize_asset(repo_root, obj["asset"], context=f"{item_context}.asset")
        if require_file and asset["kind"] != "file":
            _fail(f"{item_context}.asset must be a file")
        path = _identity_path(asset)
        if path in paths:
            _fail(f"{context} contains duplicate asset path {path!r}")
        names.add(name)
        paths.add(path)
        result.append({"name": name, "asset": asset})
    return sorted(result, key=lambda item: str(item["name"]))


def _extract_rule_ids(path: Path, *, context: str) -> list[str]:
    try:
        text = _read_regular_bytes(path, label=context).decode("utf-8")
        documents = list(yaml.safe_load_all(text))
    except (UnicodeDecodeError, yaml.YAMLError) as exc:
        _fail(f"{context} is not valid UTF-8 YAML: {path}: {exc}")
    ids: list[str] = []
    for doc_index, document in enumerate(documents):
        if document is None:
            continue
        if not isinstance(document, dict) or not isinstance(document.get("rules"), list):
            _fail(f"{context} YAML document {doc_index} must contain a rules list")
        for rule_index, rule in enumerate(document["rules"]):
            if not isinstance(rule, dict):
                _fail(f"{context} rules[{rule_index}] must be an object")
            rule_id = _safe_name(rule.get("id"), context=f"{context}.rules[{rule_index}].id")
            ids.append(rule_id)
    if not ids:
        _fail(f"{context} contains no rule IDs")
    return ids


def _rules_summary(repo_root: Path, tree_path: str) -> dict[str, Any]:
    tree = _tree_identity(repo_root, tree_path, context="rules.tree")
    entries = _tree_entries(repo_root, tree_path, context="rules.tree")
    files: list[dict[str, Any]] = []
    all_ids: list[str] = []
    for entry in entries:
        relative = str(entry["path"])
        if not relative.endswith((".yml", ".yaml")):
            _fail(f"rules.tree contains a non-rule file: {relative}")
        full = repo_root / tree_path / relative
        ids = _extract_rule_ids(full, context=f"rules file {relative}")
        if len(ids) != len(set(ids)):
            _fail(f"rules file {relative} contains duplicate rule IDs")
        # Cross-file duplicates are legitimate semgrep pack semantics (multiple
        # packs may ship scoped variants under one customer-facing rule id,
        # e.g. the Ruling-B billed-span variant of MG-JAVA-003) — record them
        # transparently instead of rejecting the shipped rules tree.
        all_ids.extend(ids)
        files.append(
            {
                "path": f"{tree_path}/{relative}",
                "mode": entry["mode"],
                "size_bytes": entry["size_bytes"],
                "sha256": entry["sha256"],
                "rule_id_count": len(ids),
                "rule_ids_sha256": hashlib.sha256(
                    ("\n".join(sorted(ids)) + "\n").encode("utf-8")
                ).hexdigest(),
            }
        )
    canonical = hashlib.sha256()
    for item in files:
        canonical.update(
            (
                f"{item['path']}\0{item['mode']}\0{item['size_bytes']}\0"
                f"{item['sha256']}\0{item['rule_id_count']}\0"
                f"{item['rule_ids_sha256']}\n"
            ).encode()
        )
    duplicate_ids = sorted(
        {rule_id for rule_id in all_ids if all_ids.count(rule_id) > 1}
    )
    return {
        "tree": tree,
        "canonical_per_file_root_sha256": canonical.hexdigest(),
        "file_count": len(files),
        "rule_id_count": len(all_ids),
        "cross_file_duplicate_rule_ids": duplicate_ids,
        "rule_ids_sha256": hashlib.sha256(
            ("\n".join(sorted(all_ids)) + "\n").encode("utf-8")
        ).hexdigest(),
        "files": files,
    }


def _validate_baseline_lock(
    repo_root: Path,
    identity: dict[str, Any],
    *,
    locked_engine_commit: str,
    scan_commit: str,
) -> None:
    if identity["kind"] != "file":
        _fail("baseline.lock must be a file")
    raw = _read_json(repo_root / str(identity["path"]), label="ROUND1034 baseline lock")
    if raw.get("record") != "ROUND1034_BASELINE_LOCK":
        _fail("baseline.lock is not a ROUND1034_BASELINE_LOCK record")
    if raw.get("locked_engine_sha") != locked_engine_commit:
        _fail("baseline.lock locked_engine_sha disagrees with baseline.locked_engine_commit")
    round_record = raw.get("round1034")
    if not isinstance(round_record, dict) or round_record.get("scan_commit") != scan_commit:
        _fail("baseline.lock round1034.scan_commit disagrees with baseline.scan_commit")


def _materialize_baseline(repo_root: Path, value: Any, *, artifact_commit: str) -> dict[str, Any]:
    obj = _exact_keys(
        value,
        {"round", "lock", "locked_engine_commit", "scan_commit", "base_sources"},
        context="baseline",
    )
    if obj["round"] != ROUND_NUMBER:
        _fail(f"baseline.round must be exactly {ROUND_NUMBER}")
    locked_engine_commit = _commit(
        obj["locked_engine_commit"], context="baseline.locked_engine_commit"
    )
    scan_commit = _commit(obj["scan_commit"], context="baseline.scan_commit")
    for label, value_commit in (
        ("baseline.locked_engine_commit", locked_engine_commit),
        ("baseline.scan_commit", scan_commit),
    ):
        _assert_commit_exists(repo_root, value_commit, context=label)
        _assert_ancestor(repo_root, value_commit, artifact_commit, context=label)
    lock = _materialize_asset(repo_root, obj["lock"], context="baseline.lock")
    _validate_baseline_lock(
        repo_root,
        lock,
        locked_engine_commit=locked_engine_commit,
        scan_commit=scan_commit,
    )
    if not isinstance(obj["base_sources"], list) or not obj["base_sources"]:
        _fail("baseline.base_sources must be a nonempty list")
    base_sources = [
        _materialize_asset(repo_root, item, context=f"baseline.base_sources[{index}]")
        for index, item in enumerate(obj["base_sources"])
    ]
    paths = [_identity_path(item) for item in base_sources]
    if len(paths) != len(set(paths)):
        _fail("baseline.base_sources contains duplicate paths")
    return {
        "round": ROUND_NUMBER,
        "lock": lock,
        "locked_engine_commit": locked_engine_commit,
        "scan_commit": scan_commit,
        "base_sources": sorted(base_sources, key=_identity_path),
    }


def _materialize_rules(repo_root: Path, value: Any) -> dict[str, Any]:
    obj = _exact_keys(value, {"tree_path", "dispatch_readers"}, context="rules")
    tree_path = _normalize_relpath(obj["tree_path"], context="rules.tree_path")
    result = _rules_summary(repo_root, tree_path)
    readers = obj["dispatch_readers"]
    if not isinstance(readers, list) or not readers:
        _fail("rules.dispatch_readers must be a nonempty list")
    identities = [
        _materialize_asset(repo_root, item, context=f"rules.dispatch_readers[{index}]")
        for index, item in enumerate(readers)
    ]
    paths = [_identity_path(item) for item in identities]
    if len(paths) != len(set(paths)):
        _fail("rules.dispatch_readers contains duplicate paths")
    result["dispatch_readers"] = sorted(identities, key=_identity_path)
    return result


def _git_python_source_identities(repo_root: Path, commit: str) -> dict[str, dict[str, str]]:
    """Read the exact Python source surface from one immutable git commit."""

    try:
        listed = subprocess.run(
            [
                "git",
                "-C",
                str(repo_root),
                "ls-tree",
                "-r",
                "-z",
                "--name-only",
                commit,
                "--",
                "metricguard",
            ],
            check=False,
            capture_output=True,
            timeout=30,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        _fail(f"cannot enumerate F0 source surface at {commit}: {exc}")
    if listed.returncode != 0:
        detail = listed.stderr.decode("utf-8", errors="replace")[:1000]
        _fail(f"cannot enumerate F0 source surface at {commit}: {detail}")
    try:
        paths = sorted(
            raw.decode("utf-8")
            for raw in listed.stdout.split(b"\0")
            if raw and raw.endswith(b".py")
        )
    except UnicodeDecodeError as exc:
        _fail(f"F0 source surface contains a non-UTF-8 path: {exc}")
    if len(paths) != F0_MODULE_COUNT or len(paths) != len(set(paths)):
        _fail(
            f"git F0 source surface must contain exactly {F0_MODULE_COUNT} unique Python files "
            f"(actual={len(paths)})"
        )

    requests = b"".join(f"{commit}:{path}\n".encode() for path in paths)
    # File-backed I/O, never pipes: `run(input=..., capture_output=True)`
    # deadlocks here — the blob payload (536KB engine sources) fills the
    # child's 16KB stdout pipe while communicate() sits in a BLOCKING
    # atomic os.write() chunk on stdin (shrunken pipe buffers under
    # system load make the input stop fitting), so the selector loop
    # freezes, stdout is never drained, and the timeout can't fire.
    # Reproduced repeatedly by the canonical suite + two lane runs;
    # traceback pinned via faulthandler at subprocess._communicate.
    batch_stdout = b""
    try:
        with tempfile.TemporaryFile() as batch_in, tempfile.TemporaryFile() as batch_out, tempfile.TemporaryFile() as batch_err:
            batch_in.write(requests)
            batch_in.flush()
            batch_in.seek(0)
            proc = subprocess.Popen(
                ["git", "-C", str(repo_root), "cat-file", "--batch"],
                stdin=batch_in,
                stdout=batch_out,
                stderr=batch_err,
            )
            batch_rc = proc.wait(timeout=60)
            batch_out.seek(0)
            batch_stdout = batch_out.read()
            batch_err.seek(0)
            batch_stderr = batch_err.read()
    except (OSError, subprocess.TimeoutExpired) as exc:
        _fail(f"cannot read F0 source surface at {commit}: {exc}")
    if batch_rc != 0:
        detail = batch_stderr.decode("utf-8", errors="replace")[:1000]
        _fail(f"cannot read F0 source surface at {commit}: {detail}")

    offset = 0
    result: dict[str, dict[str, str]] = {}
    for path in paths:
        end = batch_stdout.find(b"\n", offset)
        if end < 0:
            _fail(f"truncated git cat-file header for F0 source {path}")
        header = batch_stdout[offset:end].split()
        if len(header) != 3 or header[1] != b"blob" or not header[2].isdigit():
            _fail(f"invalid git cat-file header for F0 source {path}")
        size = int(header[2])
        start = end + 1
        finish = start + size
        data = batch_stdout[start:finish]
        if len(data) != size or batch_stdout[finish : finish + 1] != b"\n":
            _fail(f"truncated git blob for F0 source {path}")
        offset = finish + 1
        result[path] = {
            "module": path.removesuffix(".py").replace("/", "."),
            "sha256": hashlib.sha256(data).hexdigest(),
        }
    if offset != len(batch_stdout):
        _fail("git cat-file returned trailing bytes for the F0 source surface")
    return result


def _f0_manifest_entries(manifest: dict[str, Any]) -> dict[str, dict[str, Any]]:
    if manifest.get("file_count") != F0_MODULE_COUNT:
        _fail(f"F0 manifest file_count must be exactly {F0_MODULE_COUNT}")
    raw_entries = manifest.get("compiled_modules")
    if not isinstance(raw_entries, list) or len(raw_entries) != F0_MODULE_COUNT:
        _fail(f"F0 manifest compiled_modules must contain exactly {F0_MODULE_COUNT} entries")
    result: dict[str, dict[str, Any]] = {}
    modules: set[str] = set()
    for index, raw in enumerate(raw_entries):
        if not isinstance(raw, dict):
            _fail(f"F0 manifest compiled_modules[{index}] must be an object")
        path = raw.get("path")
        module = raw.get("module")
        digest = raw.get("sha256")
        if not isinstance(path, str):
            _fail(f"F0 manifest compiled_modules[{index}].path must be a string")
        pure = PurePosixPath(path)
        if (
            pure.is_absolute()
            or "\\" in path
            or any(part in {"", ".", ".."} for part in pure.parts)
            or not path.startswith("metricguard/")
            or not path.endswith(".py")
        ):
            _fail(f"F0 manifest contains unsafe Python path {path!r}")
        expected_module = path.removesuffix(".py").replace("/", ".")
        if module != expected_module:
            _fail(f"F0 manifest module/path mismatch for {path}")
        _sha256(digest, context=f"F0 manifest source sha256 for {path}")
        if path in result or module in modules:
            _fail(f"F0 manifest contains duplicate module/path identity {path}")
        result[path] = raw
        modules.add(str(module))
    return result


def _require_f0_self_checks(report: dict[str, Any], field: str) -> None:
    checks = report.get(field)
    if not isinstance(checks, dict) or set(checks) != set(F0_BUILD_VERSIONS):
        _fail(f"F0 report {field} must cover exactly {list(F0_BUILD_VERSIONS)}")
    for version in F0_BUILD_VERSIONS:
        check = checks.get(version)
        if (
            not isinstance(check, dict)
            or check.get("ok") is not True
            or isinstance(check.get("rc"), bool)
            or check.get("rc") != 0
        ):
            _fail(f"F0 report {field}[{version}] is not an exact successful check")


def _reject_post_freeze_f0_fields(value: Any, *, context: str = "F0 report") -> None:
    """Keep post-lock production stamping out of the lock's input graph."""

    if isinstance(value, dict):
        forbidden = sorted(set(value) & _POST_FREEZE_F0_KEYS)
        if forbidden:
            _fail(
                f"{context} contains post-freeze output field(s) {forbidden}; "
                "the production-stamp receipt must remain outside ARTIFACT_INPUT_LOCK"
            )
        for key, child in value.items():
            _reject_post_freeze_f0_fields(child, context=f"{context}.{key}")
    elif isinstance(value, list):
        for index, child in enumerate(value):
            _reject_post_freeze_f0_fields(child, context=f"{context}[{index}]")


def _validate_f0_evidence(
    repo_root: Path,
    compile_inputs: dict[str, Any],
    *,
    artifact_commit: str,
    artifact_version: str,
) -> None:
    """Prove that the three compile inputs describe one full successful F0 run."""

    manifest_path = repo_root / str(compile_inputs["f0_manifest"]["path"])
    report_path = repo_root / str(compile_inputs["f0_report"]["path"])
    manifest = _read_json(manifest_path, label="F0 full-surface manifest")
    report = _read_json(report_path, label="F0 counted report")
    _reject_post_freeze_f0_fields(report)
    entries = _f0_manifest_entries(manifest)
    if manifest.get("pinned_sha") != artifact_commit:
        _fail("F0 manifest pinned_sha does not equal artifact_source_commit")

    git_entries = _git_python_source_identities(repo_root, artifact_commit)
    if set(entries) != set(git_entries):
        _fail("F0 manifest source path set differs from artifact_source_commit")
    for path in sorted(set(entries) - _STAMPED_SOURCE_PATHS):
        if (
            entries[path].get("module") != git_entries[path]["module"]
            or entries[path].get("sha256") != git_entries[path]["sha256"]
        ):
            _fail(f"F0 manifest source identity differs from git for {path}")

    if report.get("verdict") != "GO":
        _fail(f"F0 report verdict must be exactly GO, got {report.get('verdict')!r}")
    for field in ("failures", "manifest_problems", "postflight_failures"):
        if report.get(field) != []:
            _fail(f"F0 report {field} must be an exact empty list")
    if report.get("filters_active") is not False:
        _fail("F0 report filters_active must be exactly false")

    git_proof = report.get("git_proof")
    if not isinstance(git_proof, dict):
        _fail("F0 report git_proof must be an object")
    for field in ("full_sha", "head", "post_run_head", "pinned_sha_arg"):
        if git_proof.get(field) != artifact_commit:
            _fail(f"F0 report git_proof.{field} does not equal artifact_source_commit")
    for field in ("pre_run_status_porcelain_empty", "post_run_status_porcelain_empty"):
        if git_proof.get(field) is not True:
            _fail(f"F0 report git_proof.{field} must be exactly true")

    summary = report.get("manifest_summary")
    if not isinstance(summary, dict) or summary.get("file_count") != F0_MODULE_COUNT:
        _fail(f"F0 report manifest_summary.file_count must be exactly {F0_MODULE_COUNT}")
    if summary.get("expected_file_count") != F0_MODULE_COUNT:
        _fail(f"F0 report manifest_summary.expected_file_count must be exactly {F0_MODULE_COUNT}")
    summary_path = summary.get("path")
    if not isinstance(summary_path, str) or Path(summary_path).name != manifest_path.name:
        _fail("F0 report manifest_summary.path does not identify the bound manifest filename")

    policy = report.get("compile_policy")
    if not isinstance(policy, dict):
        _fail("F0 report compile_policy must be an object")
    if policy.get("sha256") != compile_inputs["compile_policy"]["sha256"]:
        _fail("F0 report compile_policy.sha256 differs from the bound compile policy")

    builds = report.get("builds")
    if not isinstance(builds, dict) or set(builds) != set(F0_BUILD_VERSIONS):
        _fail(f"F0 report builds must cover exactly {list(F0_BUILD_VERSIONS)}")
    for version in F0_BUILD_VERSIONS:
        records = builds.get(version)
        if not isinstance(records, list) or len(records) != F0_MODULE_COUNT:
            _fail(f"F0 report builds[{version}] must contain exactly {F0_MODULE_COUNT} records")
        by_path: dict[str, dict[str, Any]] = {}
        for index, record in enumerate(records):
            if not isinstance(record, dict) or not isinstance(record.get("path"), str):
                _fail(f"F0 report builds[{version}][{index}] is malformed")
            path = str(record["path"])
            if path in by_path:
                _fail(f"F0 report builds[{version}] contains duplicate path {path}")
            by_path[path] = record
        if set(by_path) != set(entries):
            _fail(f"F0 report builds[{version}] path set differs from the manifest")
        for path, entry in entries.items():
            record = by_path[path]
            if record.get("module") != entry["module"]:
                _fail(f"F0 report builds[{version}] module differs for {path}")
            if record.get("source_sha256") != entry["sha256"]:
                _fail(f"F0 report builds[{version}] source digest differs for {path}")
            if record.get("status") not in {"ok", "cached", "interpreted-by-policy"}:
                _fail(f"F0 report builds[{version}] has unsuccessful status for {path}")

    pin = report.get("pin_embed")
    identity = report.get("build_identity_embed")
    for label, receipt in (("pin_embed", pin), ("build_identity_embed", identity)):
        if not isinstance(receipt, dict) or receipt.get("embedded") is not True:
            _fail(f"F0 report {label}.embedded must be exactly true")
        restore = receipt.get("restore")
        if (
            not isinstance(restore, dict)
            or restore.get("restored") is not True
            or restore.get("clean_after_restore") is not True
        ):
            _fail(f"F0 report {label} does not prove clean source restoration")
    assert isinstance(pin, dict) and isinstance(identity, dict)
    if pin.get("engine_build_id") != f"{artifact_version}+{artifact_commit[:9]}":
        _fail("F0 pin_embed.engine_build_id differs from the release identity")
    rulepack_entry = entries.get("metricguard/core/rulepack.py")
    build_info_entry = entries.get("metricguard/core/_build_info.py")
    if rulepack_entry is None or pin.get("embedded_target_sha256") != rulepack_entry["sha256"]:
        _fail("F0 pin_embed digest differs from the manifest rulepack source")
    expected_identity = {
        "IS_PRODUCTION_BUILD": True,
        "ENGINE_VERSION": artifact_version,
        "ENGINE_COMMIT": artifact_commit,
    }
    if identity.get("values") != expected_identity:
        _fail("F0 build_identity_embed values differ from the release identity")
    if build_info_entry is None or identity.get("after_sha256") != build_info_entry["sha256"]:
        _fail("F0 build_identity_embed digest differs from the manifest build-info source")
    _require_f0_self_checks(report, "pin_self_check")
    _require_f0_self_checks(report, "production_identity_self_check")


def _materialize_compile_inputs(
    repo_root: Path,
    value: Any,
    *,
    artifact_commit: str,
    artifact_version: str,
) -> dict[str, Any]:
    obj = _exact_keys(
        value,
        {"compile_policy", "f0_manifest", "f0_report"},
        context="compile_inputs",
    )
    result: dict[str, Any] = {}
    paths: set[str] = set()
    for name in ("compile_policy", "f0_manifest", "f0_report"):
        identity = _materialize_asset(repo_root, obj[name], context=f"compile_inputs.{name}")
        if identity["kind"] != "file":
            _fail(f"compile_inputs.{name} must be a file")
        path = _identity_path(identity)
        if path in paths:
            _fail(f"compile_inputs repeats local input {path!r}")
        paths.add(path)
        result[name] = identity
    _validate_f0_evidence(
        repo_root,
        result,
        artifact_commit=artifact_commit,
        artifact_version=artifact_version,
    )
    return result


def _materialize_license(repo_root: Path, value: Any) -> dict[str, Any]:
    obj = _exact_keys(
        value,
        {"schema_name", "schema_version", "schema", "trust_root_sha256", "public_key_ids"},
        context="license",
    )
    schema = _materialize_asset(repo_root, obj["schema"], context="license.schema")
    if schema["kind"] != "file":
        _fail("license.schema must be a file")
    return {
        "schema_name": _safe_name(obj["schema_name"], context="license.schema_name"),
        "schema_version": _positive_int(obj["schema_version"], context="license.schema_version"),
        "schema": schema,
        "trust_root_sha256": _sha256(obj["trust_root_sha256"], context="license.trust_root_sha256"),
        "public_key_ids": sorted(
            _unique_strings(obj["public_key_ids"], context="license.public_key_ids")
        ),
    }


def _materialize_rulepack(repo_root: Path, value: Any) -> dict[str, Any]:
    obj = _exact_keys(
        value,
        {
            "schema_version",
            "engine_abi",
            "profile",
            "trust_root_sha256",
            "public_key_id",
            "pack",
            "descriptor",
        },
        context="rulepack",
    )
    pack = _materialize_asset(repo_root, obj["pack"], context="rulepack.pack")
    descriptor = _materialize_asset(repo_root, obj["descriptor"], context="rulepack.descriptor")
    if pack["kind"] != "file" or descriptor["kind"] != "file":
        _fail("rulepack.pack and rulepack.descriptor must be files")
    if pack["path"] == descriptor["path"]:
        _fail("rulepack.pack and rulepack.descriptor must be distinct files")
    return {
        "schema_version": _positive_int(obj["schema_version"], context="rulepack.schema_version"),
        "engine_abi": _positive_int(obj["engine_abi"], context="rulepack.engine_abi"),
        "profile": _safe_name(obj["profile"], context="rulepack.profile"),
        "trust_root_sha256": _sha256(
            obj["trust_root_sha256"], context="rulepack.trust_root_sha256"
        ),
        "public_key_id": _safe_name(obj["public_key_id"], context="rulepack.public_key_id"),
        "pack": pack,
        "descriptor": descriptor,
    }


def _toolchain_platform_key(value: dict[str, Any]) -> tuple[str, str, str, str]:
    return (
        str(value["os"]),
        str(value["architecture"]),
        str(value["rid"]),
        str(value["native_platform"]),
    )


def _toolchain_platforms(value: Any, *, context: str) -> list[dict[str, str]]:
    if not isinstance(value, list) or not value:
        _fail(f"{context} must be a nonempty list")
    canonical = {
        _toolchain_platform_key(platform): platform for platform in TARGET_PLATFORM_IDENTITIES
    }
    seen: set[tuple[str, str, str, str]] = set()
    result: list[dict[str, str]] = []
    for index, item in enumerate(value):
        item_context = f"{context}[{index}]"
        obj = _exact_keys(item, set(_TOOLCHAIN_PLATFORM_KEYS), context=item_context)
        platform = {
            key: _safe_name(obj[key], context=f"{item_context}.{key}")
            for key in _TOOLCHAIN_PLATFORM_KEYS
        }
        key = _toolchain_platform_key(platform)
        if key not in canonical:
            _fail(f"{item_context} is not one of the exact six-target platform identities")
        if key in seen:
            _fail(f"{context} contains duplicate platform identity {key!r}")
        seen.add(key)
        result.append(dict(canonical[key]))
    return sorted(result, key=_toolchain_platform_key)


def _toolchain_binaries_keys(item: Any, *, context: str) -> set[str]:
    """A toolchain pins EITHER one platform-invariant `binary` OR exact
    per-platform `binaries` keyed by RID (executable bytes differ per
    platform; `_locked_tool` and the F0 gate compare staged executable
    bytes against the pin, so multi-platform native tools need one pin per
    RID)."""
    if not isinstance(item, dict):
        _fail(f"{context} must be a JSON object")
    if ("binary" in item) == ("binaries" in item):
        _fail(f"{context} must supply exactly one of 'binary' or 'binaries'")
    slot = "binary" if "binary" in item else "binaries"
    return {"name", "version", "platforms", slot}


def _materialize_toolchain_binaries(
    repo_root: Path,
    value: Any,
    *,
    platforms: list[dict[str, str]],
    context: str,
) -> dict[str, dict[str, Any]]:
    if not isinstance(value, dict) or not value:
        _fail(f"{context} must be a nonempty JSON object keyed by RID")
    declared_rids = {platform["rid"] for platform in platforms}
    if set(value) != declared_rids:
        _fail(
            f"{context} keys must exactly cover the declared platform RIDs "
            f"(expected={sorted(declared_rids)}, got={sorted(value)})"
        )
    return {
        rid: _materialize_toolchain_binary(
            repo_root, value[rid], context=f"{context}[{rid}]"
        )
        for rid in sorted(value)
    }


def _materialize_toolchains(repo_root: Path, value: Any) -> list[dict[str, Any]]:
    if not isinstance(value, list) or not value:
        _fail("toolchains must be a nonempty list")
    names: set[str] = set()
    locators: set[str] = set()
    result: list[dict[str, Any]] = []
    for index, item in enumerate(value):
        context = f"toolchains[{index}]"
        obj = _exact_keys(item, _toolchain_binaries_keys(item, context=context), context=context)
        name = _safe_name(obj["name"], context=f"{context}.name")
        if name in names:
            _fail(f"toolchains contains duplicate name {name!r}")
        version = _pin_version(obj["version"], context=f"{context}.version")
        platforms = _toolchain_platforms(obj["platforms"], context=f"{context}.platforms")
        entry: dict[str, Any] = {"name": name, "version": version, "platforms": platforms}
        if "binary" in obj:
            entry["binary"] = _materialize_toolchain_binary(
                repo_root, obj["binary"], context=f"{context}.binary"
            )
            entry_binaries = [entry["binary"]]
        else:
            entry["binaries"] = _materialize_toolchain_binaries(
                repo_root, obj["binaries"], platforms=platforms, context=f"{context}.binaries"
            )
            entry_binaries = list(entry["binaries"].values())
        for binary in entry_binaries:
            locator = _toolchain_binary_locator(binary)
            if locator in locators:
                _fail(f"toolchains contains duplicate binary locator {locator!r}")
            locators.add(locator)
        names.add(name)
        result.append(entry)
    return sorted(result, key=lambda item: str(item["name"]))


def _materialize_bases(value: Any) -> list[dict[str, Any]]:
    if not isinstance(value, list) or not value:
        _fail("immutable_bases must be a nonempty list")
    names: set[str] = set()
    identities: set[tuple[str, ...]] = set()
    result: list[dict[str, Any]] = []
    for index, item in enumerate(value):
        context = f"immutable_bases[{index}]"
        if not isinstance(item, dict):
            _fail(f"{context} must be a JSON object")
        kind = item.get("kind")
        expected_keys = {"name", "kind", "version", "reference", "sha256"}
        if kind == "ami":
            expected_keys.update({"owner_account_id", "region"})
            if "replica" in item:
                expected_keys.add("replica")
        obj = _exact_keys(
            item,
            expected_keys,
            context=context,
        )
        name = _safe_name(obj["name"], context=f"{context}.name")
        if name in names:
            _fail(f"immutable_bases contains duplicate name {name!r}")
        version = _pin_version(obj["version"], context=f"{context}.version")
        reference = _nonempty_string(obj["reference"], context=f"{context}.reference", maximum=512)
        digest = _sha256(obj["sha256"], context=f"{context}.sha256")
        base: dict[str, Any] = {
            "name": name,
            "kind": kind,
            "version": version,
            "reference": reference,
            "sha256": digest,
        }
        if kind == "container":
            match = _CONTAINER_RE.fullmatch(reference)
            if match is None or match.group("digest") != digest:
                _fail(
                    f"{context}: container reference must be an untagged @sha256 digest "
                    "matching sha256"
                )
            final_component = match.group("name").rsplit("/", 1)[-1]
            if ":" in final_component:
                _fail(f"{context}: mutable container tags are forbidden")
            identity_key = ("container", reference)
        elif kind == "ami":
            if not _AMI_RE.fullmatch(reference):
                _fail(f"{context}: AMI reference must be an immutable ami-* identifier")
            owner_account_id = _nonempty_string(
                obj["owner_account_id"], context=f"{context}.owner_account_id", maximum=12
            )
            if not _AWS_ACCOUNT_ID_RE.fullmatch(owner_account_id):
                _fail(f"{context}.owner_account_id must be exactly 12 decimal digits")
            region = _nonempty_string(obj["region"], context=f"{context}.region", maximum=64)
            if not _AWS_REGION_RE.fullmatch(region):
                _fail(f"{context}.region must be a canonical AWS region identifier")
            base.update({"owner_account_id": owner_account_id, "region": region})
            replica = obj.get("replica")
            if "replica" in obj:
                if not isinstance(replica, str) or replica not in {"a", "b"}:
                    _fail(f"{context}.replica must be exactly 'a' or 'b'")
                base["replica"] = replica
            identity_key = (
                "ami",
                owner_account_id,
                region,
                reference,
                replica if isinstance(replica, str) else "",
            )
        else:
            _fail(f"{context}.kind must be 'container' or 'ami'")
        if identity_key in identities:
            _fail(f"immutable_bases contains duplicate immutable identity {identity_key!r}")
        names.add(name)
        identities.add(identity_key)
        result.append(base)
    return sorted(result, key=lambda item: str(item["name"]))


def _helper_build_command(
    value: Any,
    *,
    helper_name: str,
    target_identity: dict[str, str],
    context: str,
) -> list[str]:
    if not isinstance(value, list) or not 2 <= len(value) <= 64:
        _fail(f"{context} must be a 2-64 element argv list")
    command = [
        _nonempty_string(token, context=f"{context}[{index}]", maximum=512)
        for index, token in enumerate(value)
    ]
    required = {
        helper_name,
        target_identity["os"],
        target_identity["architecture"],
        target_identity["rid"],
    }
    if not required.issubset(command):
        _fail(
            f"{context} must explicitly bind helper, OS, architecture, and RID "
            f"(missing={sorted(required - set(command))})"
        )
    known_rids = {identity["rid"] for identity in TARGET_IDENTITIES.values()}
    if set(command) & known_rids != {target_identity["rid"]}:
        _fail(f"{context} contains a conflicting target RID")
    return command


def _materialize_helper(
    repo_root: Path,
    value: Any,
    *,
    helper_name: str,
    target_identity: dict[str, str],
    context: str,
) -> dict[str, Any]:
    obj = _exact_keys(
        value,
        {"sources", "build_config", "build_command", "output_name"},
        context=context,
    )
    if not isinstance(obj["sources"], list) or not obj["sources"]:
        _fail(f"{context}.sources must be a nonempty list")
    sources = [
        _materialize_asset(repo_root, item, context=f"{context}.sources[{index}]")
        for index, item in enumerate(obj["sources"])
    ]
    source_paths = [_identity_path(item) for item in sources]
    if len(source_paths) != len(set(source_paths)):
        _fail(f"{context}.sources contains duplicate paths")
    build_config = _materialize_asset(
        repo_root,
        obj["build_config"],
        context=f"{context}.build_config",
    )
    if build_config["kind"] != "file":
        _fail(f"{context}.build_config must be a file")
    if _identity_path(build_config) in source_paths:
        _fail(f"{context}.build_config must be distinct from its source inputs")
    output_name = _safe_name(obj["output_name"], context=f"{context}.output_name")
    if output_name != helper_name:
        _fail(f"{context}.output_name must be exactly {helper_name!r}")
    command = _helper_build_command(
        obj["build_command"],
        helper_name=helper_name,
        target_identity=target_identity,
        context=f"{context}.build_command",
    )
    return {
        "sources": sorted(sources, key=_identity_path),
        "build_config": build_config,
        "build_command": command,
        "output_name": output_name,
    }


def _materialize_targets(
    repo_root: Path,
    value: Any,
    *,
    dependency_names: set[str],
    toolchain_platforms: dict[str, set[tuple[str, str, str, str]]],
    base_names: set[str],
) -> list[dict[str, Any]]:
    if not isinstance(value, list):
        _fail("targets must be a list")
    by_name: dict[str, dict[str, Any]] = {}
    used_dependencies: set[str] = set()
    used_toolchains: set[str] = set()
    used_toolchain_platforms = {toolchain: set() for toolchain in toolchain_platforms}
    used_bases: set[str] = set()
    for index, item in enumerate(value):
        context = f"targets[{index}]"
        obj = _exact_keys(
            item,
            {"name", "helpers", "dependency_locks", "toolchains", "immutable_bases"},
            context=context,
        )
        name = _safe_name(obj["name"], context=f"{context}.name")
        if name in by_name:
            _fail(f"targets contains duplicate target {name!r}")
        if name not in TARGET_IDENTITIES:
            _fail(f"targets contains unsupported target {name!r}")
        helpers = _exact_keys(obj["helpers"], set(HELPER_NAMES), context=f"{context}.helpers")
        dependencies = _unique_strings(
            obj["dependency_locks"], context=f"{context}.dependency_locks"
        )
        tools = _unique_strings(obj["toolchains"], context=f"{context}.toolchains")
        bases = _unique_strings(obj["immutable_bases"], context=f"{context}.immutable_bases")
        unknown_dependencies = set(dependencies) - dependency_names
        unknown_tools = set(tools) - set(toolchain_platforms)
        unknown_bases = set(bases) - base_names
        if unknown_dependencies or unknown_tools or unknown_bases:
            _fail(
                f"{context} references unknown inputs "
                f"(dependencies={sorted(unknown_dependencies)}, "
                f"toolchains={sorted(unknown_tools)}, bases={sorted(unknown_bases)})"
            )
        target_platform = _toolchain_platform_key(TARGET_IDENTITIES[name])
        incompatible_tools = sorted(
            tool for tool in tools if target_platform not in toolchain_platforms[tool]
        )
        if incompatible_tools:
            _fail(
                f"{context} references toolchains without the target platform identity: "
                f"{incompatible_tools}"
            )
        materialized_helpers = {
            helper_name: _materialize_helper(
                repo_root,
                helpers[helper_name],
                helper_name=helper_name,
                target_identity=TARGET_IDENTITIES[name],
                context=f"{context}.helpers.{helper_name}",
            )
            for helper_name in HELPER_NAMES
        }
        by_name[name] = {
            "name": name,
            "identity": dict(TARGET_IDENTITIES[name]),
            "build_environment": dict(TARGET_BUILD_ENVIRONMENTS[name]),
            "helpers": materialized_helpers,
            "dependency_locks": sorted(dependencies),
            "toolchains": sorted(tools),
            "immutable_bases": sorted(bases),
        }
        used_dependencies.update(dependencies)
        used_toolchains.update(tools)
        for tool in tools:
            used_toolchain_platforms[tool].add(target_platform)
        used_bases.update(bases)

    actual = set(by_name)
    expected = set(TARGET_MATRIX)
    if actual != expected:
        _fail(
            "targets must contain the exact six-target matrix "
            f"(missing={sorted(expected - actual)}, extra={sorted(actual - expected)})"
        )
    if used_dependencies != dependency_names:
        _fail(f"unreferenced dependency locks: {sorted(dependency_names - used_dependencies)}")
    if used_toolchains != set(toolchain_platforms):
        _fail(f"unreferenced toolchains: {sorted(set(toolchain_platforms) - used_toolchains)}")
    for toolchain, declared_platforms in toolchain_platforms.items():
        if used_toolchain_platforms[toolchain] != declared_platforms:
            _fail(
                f"toolchain {toolchain!r} declares unreferenced target platforms: "
                f"{sorted(declared_platforms - used_toolchain_platforms[toolchain])}"
            )
    if used_bases != base_names:
        _fail(f"unreferenced immutable bases: {sorted(base_names - used_bases)}")
    return [by_name[name] for name in TARGET_MATRIX]


def _validate_source_date_epoch(
    repo_root: Path,
    *,
    epoch: Any,
    source_commit: Any,
    artifact_commit: str,
) -> tuple[int, str]:
    validated_epoch = _positive_int(epoch, context="source_date_epoch")
    validated_commit = _commit(source_commit, context="source_date_epoch_source_commit")
    _assert_commit_exists(repo_root, validated_commit, context="source_date_epoch_source_commit")
    _assert_ancestor(
        repo_root,
        validated_commit,
        artifact_commit,
        context="source_date_epoch_source_commit",
    )
    actual = _run_git(repo_root, "show", "-s", "--format=%ct", validated_commit)
    if not actual.isdecimal() or int(actual) != validated_epoch:
        _fail(
            "source_date_epoch must exactly equal the commit time of "
            f"source_date_epoch_source_commit (declared={validated_epoch}, actual={actual})"
        )
    return validated_epoch, validated_commit


def _lock_digest(record: dict[str, Any]) -> str:
    payload = {key: value for key, value in record.items() if key != "lock_sha256"}
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode(
        "utf-8"
    )
    return hashlib.sha256(encoded).hexdigest()


def _canonical_bytes(record: dict[str, Any]) -> bytes:
    return (json.dumps(record, sort_keys=True, indent=2, ensure_ascii=False) + "\n").encode("utf-8")


def _all_identity_records(value: Any) -> list[dict[str, Any]]:
    records: list[dict[str, Any]] = []
    if isinstance(value, dict):
        if value.get("kind") in {"file", "tree"} and isinstance(value.get("path"), str):
            records.append(value)
        else:
            for child in value.values():
                records.extend(_all_identity_records(child))
    elif isinstance(value, list):
        for child in value:
            records.extend(_all_identity_records(child))
    return records


def _local_identity_bindings(record: dict[str, Any]) -> list[tuple[str, dict[str, Any]]]:
    """Return semantic roles for every repository-relative bound identity."""

    bindings: list[tuple[str, dict[str, Any]]] = []

    def add(role: str, identity: dict[str, Any]) -> None:
        bindings.append((role, identity))

    baseline = record["baseline"]
    add("baseline.lock", baseline["lock"])
    for identity in baseline["base_sources"]:
        add("baseline.base_sources", identity)

    rules = record["rules"]
    add("rules.tree", rules["tree"])
    for identity in rules["dispatch_readers"]:
        add("rules.dispatch_readers", identity)

    for name, identity in record["compile_inputs"].items():
        add(f"compile_inputs.{name}", identity)
    add("license.schema", record["license"]["schema"])
    add("rulepack.pack", record["rulepack"]["pack"])
    add("rulepack.descriptor", record["rulepack"]["descriptor"])
    for name, identity in record["candidate_pipeline"].items():
        add(f"candidate_pipeline.{name}", identity)

    for item in record["dependency_locks"]:
        add("dependency_locks", item["asset"])
    for item in record["toolchains"]:
        for binary in (
            item["binaries"].values() if "binaries" in item else [item["binary"]]
        ):
            if binary.get("kind") in {"file", "tree"}:
                add("toolchains.binary", binary)
    for item in record["test_baselines"]:
        add("test_baselines", item["asset"])

    # Helper sources/configs are intentionally projected into every target.
    # Treat the same helper sub-role as one semantic binding across targets,
    # while still rejecting reuse by any different role.
    for target in record["targets"]:
        for helper_name, helper in target["helpers"].items():
            for identity in helper["sources"]:
                add(f"helpers.{helper_name}.sources", identity)
            add(f"helpers.{helper_name}.build_config", helper["build_config"])
    return bindings


def _assert_no_cross_role_aliases(record: dict[str, Any]) -> None:
    """Reject duplicate roles and file/tree overlaps across the full input graph."""

    by_path: dict[str, dict[str, Any]] = {}
    for role, identity in _local_identity_bindings(record):
        path = str(identity["path"])
        existing = by_path.get(path)
        if existing is None:
            by_path[path] = {"identity": identity, "roles": {role}}
            continue
        if existing["identity"] != identity:
            _fail(f"local input path {path!r} has inconsistent repeated identities")
        roles = existing["roles"]
        if role not in roles:
            _fail(
                f"cross-role local input alias {path!r} is forbidden "
                f"(roles={sorted(roles | {role})})"
            )
        roles.add(role)

    paths = sorted(by_path)
    for index, left_path in enumerate(paths):
        left = by_path[left_path]["identity"]
        left_pure = PurePosixPath(left_path)
        for right_path in paths[index + 1 :]:
            right = by_path[right_path]["identity"]
            right_pure = PurePosixPath(right_path)
            left_contains_right = left["kind"] == "tree" and right_pure.is_relative_to(left_pure)
            right_contains_left = right["kind"] == "tree" and left_pure.is_relative_to(right_pure)
            if left_contains_right or right_contains_left:
                _fail(
                    "overlapping local input aliases are forbidden: "
                    f"{left_path!r} ({left['kind']}) and {right_path!r} ({right['kind']})"
                )


def _reject_self_reference(repo_root: Path, lock_path: Path | None, record: dict[str, Any]) -> None:
    if lock_path is None:
        return
    candidate = lock_path if lock_path.is_absolute() else Path.cwd() / lock_path
    candidate = candidate.resolve(strict=False)
    if not candidate.is_relative_to(repo_root):
        return
    relative = candidate.relative_to(repo_root).as_posix()
    for identity in _all_identity_records(record):
        identity_path = str(identity["path"])
        if identity["kind"] == "file" and identity_path == relative:
            _fail("ARTIFACT_INPUT_LOCK cannot identify itself as a local input")
        if identity["kind"] == "tree":
            tree = PurePosixPath(identity_path)
            if PurePosixPath(relative).is_relative_to(tree):
                _fail("ARTIFACT_INPUT_LOCK cannot live inside a bound input tree")


def _source_protected_paths(
    *,
    rules: dict[str, Any],
    targets: list[dict[str, Any]],
    license_record: dict[str, Any],
) -> list[str]:
    """Return engine/source paths that must be continuous from the locked SHA."""

    paths = {
        "metricguard",
        str(rules["tree"]["path"]),
    }
    paths.update(str(item["path"]) for item in rules["dispatch_readers"])
    paths.add(str(license_record["schema"]["path"]))
    for target in targets:
        for helper in target["helpers"].values():
            paths.update(str(item["path"]) for item in helper["sources"])
            paths.add(str(helper["build_config"]["path"]))
    return sorted(paths)


def _evidence_bound_paths(record: dict[str, Any], *, source_paths: list[str]) -> list[str]:
    """Return local inputs frozen at the evidence commit, excluding source continuity."""

    protected = tuple(PurePosixPath(path) for path in source_paths)
    identities = [
        record["baseline"]["lock"],
        *record["baseline"]["base_sources"],
        *record["compile_inputs"].values(),
        record["rulepack"]["pack"],
        record["rulepack"]["descriptor"],
        *(item["asset"] for item in record["dependency_locks"]),
        *(item["asset"] for item in record["test_baselines"]),
        *record["candidate_pipeline"].values(),
    ]

    def is_source_path(path: str) -> bool:
        candidate = PurePosixPath(path)
        return any(candidate == root or candidate.is_relative_to(root) for root in protected)

    return sorted(
        {
            str(identity["path"])
            for identity in identities
            if not is_source_path(str(identity["path"]))
        }
    )


def _materialize_candidate_pipeline(repo_root: Path) -> dict[str, dict[str, Any]]:
    return {
        name: _materialize_asset(
            repo_root,
            {"kind": "file", "path": path},
            context=f"candidate_pipeline.{name}",
        )
        for name, path in sorted(CANDIDATE_PIPELINE_PATHS.items())
    }


def _verify_candidate_pipeline(repo_root: Path, value: Any) -> dict[str, dict[str, Any]]:
    obj = _exact_keys(value, set(CANDIDATE_PIPELINE_PATHS), context="candidate_pipeline")
    result: dict[str, dict[str, Any]] = {}
    for name, expected_path in sorted(CANDIDATE_PIPELINE_PATHS.items()):
        identity = _verify_identity(repo_root, obj[name], context=f"candidate_pipeline.{name}")
        if identity["kind"] != "file" or identity["path"] != expected_path:
            _fail(f"candidate_pipeline.{name} must bind exactly {expected_path!r}")
        result[name] = identity
    return result


def _assert_source_paths_unchanged(
    repo_root: Path,
    *,
    source_commit: str,
    evidence_commit: str,
    paths: list[str],
) -> None:
    if source_commit == evidence_commit:
        _fail("artifact_source_commit and evidence_commit must be distinct commits")
    _assert_ancestor(
        repo_root,
        source_commit,
        evidence_commit,
        context="artifact_source_commit",
    )
    if paths != sorted(set(paths)) or not paths:
        _fail("source_protected_paths must be a nonempty canonical unique list")
    _assert_bound_paths_unchanged(
        repo_root,
        older_commit=source_commit,
        newer_commit=evidence_commit,
        paths=paths,
        context="source_protected_paths",
        drift_message="build-relevant engine/source paths changed between source and evidence commits",
    )
    current_commit = _commit(
        _run_git(repo_root, "rev-parse", "HEAD"),
        context="current verifier commit",
    )
    if current_commit != evidence_commit:
        _assert_bound_paths_unchanged(
            repo_root,
            older_commit=evidence_commit,
            newer_commit=current_commit,
            paths=paths,
            context="source_protected_paths",
            drift_message="build-relevant engine/source paths changed after evidence commit",
        )


def _assert_evidence_paths_unchanged(
    repo_root: Path,
    *,
    evidence_commit: str,
    paths: list[str],
) -> None:
    current_commit = _commit(
        _run_git(repo_root, "rev-parse", "HEAD"),
        context="current verifier commit",
    )
    _assert_bound_paths_unchanged(
        repo_root,
        older_commit=evidence_commit,
        newer_commit=current_commit,
        paths=paths,
        context="evidence_bound_paths",
        drift_message="evidence-bound control/input paths changed after evidence commit",
    )


def _assert_bound_paths_unchanged(
    repo_root: Path,
    *,
    older_commit: str,
    newer_commit: str,
    paths: list[str],
    context: str,
    drift_message: str,
) -> None:
    if paths != sorted(set(paths)) or not paths:
        _fail(f"{context} must be a nonempty canonical unique list")
    _assert_ancestor(repo_root, older_commit, newer_commit, context=context)
    for index, path in enumerate(paths):
        _normalize_relpath(path, context=f"{context}[{index}]")
        _run_git(repo_root, "cat-file", "-e", f"{older_commit}:{path}")
        _run_git(repo_root, "cat-file", "-e", f"{newer_commit}:{path}")
    try:
        completed = subprocess.run(
            [
                "git",
                "-C",
                str(repo_root),
                "diff",
                "--quiet",
                older_commit,
                newer_commit,
                "--",
                *paths,
            ],
            check=False,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
            text=True,
            timeout=60,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        _fail(f"cannot compare {context}: {exc}")
    if completed.returncode == 1:
        _fail(drift_message)
    if completed.returncode != 0:
        _fail(
            f"cannot compare {context}: "
            f"{completed.stderr.strip() or 'unknown git error'}"
        )


def _build_record(
    repo_root: Path,
    spec: dict[str, Any],
    *,
    lock_path: Path | None,
    allowed_untracked_paths: tuple[Path, ...] = (),
) -> dict[str, Any]:
    _reject_volatile_or_secret_fields(spec)
    _exact_keys(spec, _SPEC_KEYS, context="spec")
    if spec["schema_version"] != SCHEMA_VERSION:
        _fail(f"spec.schema_version must be exactly {SCHEMA_VERSION}")
    repository = _assert_clean_pushed_repo(
        repo_root, allowed_untracked_paths=allowed_untracked_paths
    )
    evidence_commit = str(repository["commit"])
    artifact_commit = _commit(
        spec["artifact_source_commit"],
        context="spec.artifact_source_commit",
    )
    _assert_commit_exists(repo_root, artifact_commit, context="artifact_source_commit")
    _assert_ancestor(
        repo_root,
        artifact_commit,
        evidence_commit,
        context="artifact_source_commit",
    )
    source_date_epoch, source_date_commit = _validate_source_date_epoch(
        repo_root,
        epoch=spec["source_date_epoch"],
        source_commit=spec["source_date_epoch_source_commit"],
        artifact_commit=artifact_commit,
    )
    _require_source_date_epoch_environment(source_date_epoch)
    artifact_version = _nonempty_string(
        spec["artifact_version"], context="artifact_version", maximum=80
    )
    if not _VERSION_RE.fullmatch(artifact_version):
        _fail("artifact_version is not a strict release version")

    baseline = _materialize_baseline(repo_root, spec["baseline"], artifact_commit=artifact_commit)
    rules = _materialize_rules(repo_root, spec["rules"])
    compile_inputs = _materialize_compile_inputs(
        repo_root,
        spec["compile_inputs"],
        artifact_commit=artifact_commit,
        artifact_version=artifact_version,
    )
    license_record = _materialize_license(repo_root, spec["license"])
    rulepack = _materialize_rulepack(repo_root, spec["rulepack"])
    dependency_locks = _materialize_named_assets(
        repo_root,
        spec["dependency_locks"],
        context="dependency_locks",
        require_file=True,
    )
    toolchains = _materialize_toolchains(repo_root, spec["toolchains"])
    immutable_bases = _materialize_bases(spec["immutable_bases"])
    test_baselines = _materialize_named_assets(
        repo_root, spec["test_baselines"], context="test_baselines"
    )
    candidate_pipeline = _materialize_candidate_pipeline(repo_root)
    toolchain_platforms = {
        str(item["name"]): {_toolchain_platform_key(platform) for platform in item["platforms"]}
        for item in toolchains
    }
    targets = _materialize_targets(
        repo_root,
        spec["targets"],
        dependency_names={str(item["name"]) for item in dependency_locks},
        toolchain_platforms=toolchain_platforms,
        base_names={str(item["name"]) for item in immutable_bases},
    )
    source_protected_paths = _source_protected_paths(
        rules=rules,
        targets=targets,
        license_record=license_record,
    )
    _assert_source_paths_unchanged(
        repo_root,
        source_commit=artifact_commit,
        evidence_commit=evidence_commit,
        paths=source_protected_paths,
    )
    record: dict[str, Any] = {
        "artifact": ARTIFACT_NAME,
        "schema_version": SCHEMA_VERSION,
        "repository": repository,
        "artifact_source_commit": artifact_commit,
        "evidence_commit": evidence_commit,
        "source_protected_paths": source_protected_paths,
        "source_date_epoch": source_date_epoch,
        "source_date_epoch_source_commit": source_date_commit,
        "artifact_version": artifact_version,
        "baseline": baseline,
        "rules": rules,
        "compile_inputs": compile_inputs,
        "targets": targets,
        "license": license_record,
        "rulepack": rulepack,
        "dependency_locks": dependency_locks,
        "toolchains": toolchains,
        "immutable_bases": immutable_bases,
        "test_baselines": test_baselines,
        "candidate_pipeline": candidate_pipeline,
    }
    evidence_protected_paths = _evidence_bound_paths(
        record,
        source_paths=source_protected_paths,
    )
    record["evidence_protected_paths"] = evidence_protected_paths
    _assert_evidence_paths_unchanged(
        repo_root,
        evidence_commit=evidence_commit,
        paths=evidence_protected_paths,
    )
    _assert_no_cross_role_aliases(record)
    _reject_self_reference(repo_root, lock_path, record)
    _reject_volatile_or_secret_fields(record, context="lock")
    record["lock_sha256"] = _lock_digest(record)
    return record


def _output_destination(path: Path) -> Path:
    lexical = path if path.is_absolute() else Path.cwd() / path
    if lexical.name in {"", ".", ".."}:
        _fail(f"artifact input lock output must name a file: {lexical}")
    if lexical.is_symlink():
        _fail(f"refusing symlink lock output path: {lexical}")
    try:
        parent = lexical.parent.resolve(strict=True)
    except OSError as exc:
        _fail(f"cannot prepare artifact input lock output directory {lexical.parent}: {exc}")
    if not parent.is_dir():
        _fail(f"artifact input lock output parent is not a directory: {parent}")
    destination = parent / lexical.name
    if destination.exists() or destination.is_symlink():
        _fail(f"refusing to overwrite existing lock path: {destination}")
    return destination


def _stage_durable_payload(destination: Path, payload: bytes) -> Path:
    """Write and fsync an unpublished same-directory temporary file."""

    descriptor = -1
    temporary: Path | None = None
    try:
        descriptor, temporary_name = tempfile.mkstemp(
            prefix=".artifact-input-lock-", suffix=".tmp", dir=destination.parent
        )
        temporary = Path(temporary_name)
        os.fchmod(descriptor, 0o600)
        with os.fdopen(descriptor, "wb") as handle:
            descriptor = -1
            handle.write(payload)
            handle.flush()
            os.fsync(handle.fileno())
        result = temporary
        temporary = None
        return result
    except OSError as exc:
        _fail(f"cannot stage artifact input lock beside {destination}: {exc}")
    finally:
        if descriptor >= 0:
            os.close(descriptor)
        if temporary is not None:
            try:
                temporary.unlink()
            except FileNotFoundError:
                pass


def _publish_staged_durable(temporary: Path, destination: Path) -> None:
    """Atomically publish a staged file, then fsync the containing directory."""

    if temporary.parent != destination.parent:
        _fail("internal error: staged lock and destination are on different directories")
    try:
        # link(2) is an atomic no-replace publication: an existing file or
        # symlink at destination makes the operation fail instead of replacing it.
        os.link(temporary, destination, follow_symlinks=False)
        temporary.unlink()

        directory_flags = os.O_RDONLY | getattr(os, "O_DIRECTORY", 0)
        directory_descriptor = os.open(destination.parent, directory_flags)
        try:
            os.fsync(directory_descriptor)
        finally:
            os.close(directory_descriptor)
    except OSError as exc:
        _fail(f"cannot atomically publish artifact input lock {destination}: {exc}")


def build_lock(
    repo_root: Path | str,
    spec_path: Path | str,
    output_path: Path | str | None = None,
) -> dict[str, Any]:
    """Build a deterministic lock from a strict input specification.

    The source checkout and every bound identity are evaluated twice. The
    second evaluation occurs immediately before optional atomic publication;
    any intervening spec, git-state, or input-identity change fails closed.
    ``output_path`` is optional for library callers and is never overwritten.
    """

    root = _canonical_repo_root(repo_root)
    spec_input = Path(spec_path)
    spec, spec_bytes = _read_json_document(spec_input, label="artifact input lock spec")
    output = Path(output_path) if output_path is not None else None
    destination = _output_destination(output) if output is not None else None
    first_record = _build_record(root, spec, lock_path=destination)
    temporary = (
        _stage_durable_payload(destination, _canonical_bytes(first_record))
        if destination is not None
        else None
    )
    try:
        final_spec, final_spec_bytes = _read_json_document(
            spec_input, label="artifact input lock spec"
        )
        if final_spec_bytes != spec_bytes or final_spec != spec:
            _fail("artifact input lock spec changed during identity materialization")
        final_record = _build_record(
            root,
            final_spec,
            lock_path=destination,
            allowed_untracked_paths=(temporary,) if temporary is not None else (),
        )
        if (
            _assert_clean_pushed_repo(
                root,
                allowed_untracked_paths=(temporary,) if temporary is not None else (),
            )
            != final_record["repository"]
        ):
            _fail("repository state changed during final lock materialization")
        if final_record != first_record:
            _fail("repository state or a bound identity changed before lock publication")

        if destination is not None and temporary is not None:
            _publish_staged_durable(temporary, destination)
            temporary = None
        return final_record
    finally:
        if temporary is not None:
            try:
                temporary.unlink()
            except FileNotFoundError:
                pass


def _verify_identity(repo_root: Path, value: Any, *, context: str) -> dict[str, Any]:
    if not isinstance(value, dict):
        _fail(f"{context} must be an identity object")
    kind = value.get("kind")
    if kind == "file":
        _exact_keys(value, {"kind", "path", "mode", "size_bytes", "sha256"}, context=context)
    elif kind == "tree":
        _exact_keys(value, {"kind", "path", "file_count", "size_bytes", "sha256"}, context=context)
    else:
        _fail(f"{context}.kind must be 'file' or 'tree'")
    relpath = _normalize_relpath(value["path"], context=f"{context}.path")
    actual = (
        _file_identity(repo_root, relpath, context=context)
        if kind == "file"
        else _tree_identity(repo_root, relpath, context=context)
    )
    if value != actual:
        _fail(f"{context} identity drift: declared={value}, actual={actual}")
    return actual


def _verify_toolchain_binary(repo_root: Path, value: Any, *, context: str) -> dict[str, Any]:
    if isinstance(value, dict) and value.get("kind") == "external":
        obj = _exact_keys(value, {"kind", "url", "sha256"}, context=context)
        expected = {
            "kind": "external",
            "url": _https_url(obj["url"], context=f"{context}.url"),
            "sha256": _sha256(obj["sha256"], context=f"{context}.sha256"),
        }
        if value != expected:
            _fail(f"{context} is not a canonical external identity")
        return expected
    identity = _verify_identity(repo_root, value, context=context)
    if identity["kind"] != "file":
        _fail(f"{context} must be a repository-relative file or external HTTPS pin")
    return identity


def _verify_named_assets(
    repo_root: Path, value: Any, *, context: str, require_file: bool = False
) -> set[str]:
    if not isinstance(value, list) or not value:
        _fail(f"{context} must be a nonempty list")
    names: set[str] = set()
    paths: set[str] = set()
    ordered_names: list[str] = []
    for index, item in enumerate(value):
        item_context = f"{context}[{index}]"
        obj = _exact_keys(item, {"name", "asset"}, context=item_context)
        name = _safe_name(obj["name"], context=f"{item_context}.name")
        if name in names:
            _fail(f"{context} contains duplicate name {name!r}")
        identity = _verify_identity(repo_root, obj["asset"], context=f"{item_context}.asset")
        if require_file and identity["kind"] != "file":
            _fail(f"{item_context}.asset must be a file")
        path = _identity_path(identity)
        if path in paths:
            _fail(f"{context} contains duplicate path {path!r}")
        names.add(name)
        paths.add(path)
        ordered_names.append(name)
    if ordered_names != sorted(ordered_names):
        _fail(f"{context} must be canonically sorted by name")
    return names


def _verify_baseline(repo_root: Path, value: Any, *, artifact_commit: str) -> None:
    obj = _exact_keys(
        value,
        {"round", "lock", "locked_engine_commit", "scan_commit", "base_sources"},
        context="baseline",
    )
    if obj["round"] != ROUND_NUMBER:
        _fail(f"baseline.round must be exactly {ROUND_NUMBER}")
    locked = _commit(obj["locked_engine_commit"], context="baseline.locked_engine_commit")
    scan = _commit(obj["scan_commit"], context="baseline.scan_commit")
    for context, commit in (
        ("baseline.locked_engine_commit", locked),
        ("baseline.scan_commit", scan),
    ):
        _assert_commit_exists(repo_root, commit, context=context)
        _assert_ancestor(repo_root, commit, artifact_commit, context=context)
    lock = _verify_identity(repo_root, obj["lock"], context="baseline.lock")
    _validate_baseline_lock(repo_root, lock, locked_engine_commit=locked, scan_commit=scan)
    if not isinstance(obj["base_sources"], list) or not obj["base_sources"]:
        _fail("baseline.base_sources must be a nonempty list")
    paths: list[str] = []
    for index, item in enumerate(obj["base_sources"]):
        identity = _verify_identity(repo_root, item, context=f"baseline.base_sources[{index}]")
        paths.append(_identity_path(identity))
    if paths != sorted(paths) or len(paths) != len(set(paths)):
        _fail("baseline.base_sources must be unique and canonically sorted")


def _verify_rules(repo_root: Path, value: Any) -> None:
    obj = _exact_keys(
        value,
        {
            "tree",
            "canonical_per_file_root_sha256",
            "file_count",
            "rule_id_count",
            "cross_file_duplicate_rule_ids",
            "rule_ids_sha256",
            "files",
            "dispatch_readers",
        },
        context="rules",
    )
    tree = _verify_identity(repo_root, obj["tree"], context="rules.tree")
    if tree["kind"] != "tree":
        _fail("rules.tree must be a tree identity")
    expected = _rules_summary(repo_root, str(tree["path"]))
    for key in (
        "tree",
        "canonical_per_file_root_sha256",
        "file_count",
        "rule_id_count",
        "cross_file_duplicate_rule_ids",
        "rule_ids_sha256",
        "files",
    ):
        if obj[key] != expected[key]:
            _fail(f"rules.{key} drifted from the canonical rules tree")
    readers = obj["dispatch_readers"]
    if not isinstance(readers, list) or not readers:
        _fail("rules.dispatch_readers must be a nonempty list")
    paths: list[str] = []
    for index, item in enumerate(readers):
        identity = _verify_identity(repo_root, item, context=f"rules.dispatch_readers[{index}]")
        paths.append(_identity_path(identity))
    if paths != sorted(paths) or len(paths) != len(set(paths)):
        _fail("rules.dispatch_readers must be unique and canonically sorted")


def _verify_compile_inputs(
    repo_root: Path,
    value: Any,
    *,
    artifact_commit: str,
    artifact_version: str,
) -> None:
    obj = _exact_keys(
        value,
        {"compile_policy", "f0_manifest", "f0_report"},
        context="compile_inputs",
    )
    paths: set[str] = set()
    for name in ("compile_policy", "f0_manifest", "f0_report"):
        identity = _verify_identity(repo_root, obj[name], context=f"compile_inputs.{name}")
        if identity["kind"] != "file":
            _fail(f"compile_inputs.{name} must be a file")
        path = _identity_path(identity)
        if path in paths:
            _fail(f"compile_inputs repeats local input {path!r}")
        paths.add(path)
    _validate_f0_evidence(
        repo_root,
        obj,
        artifact_commit=artifact_commit,
        artifact_version=artifact_version,
    )


def _verify_license(repo_root: Path, value: Any) -> None:
    obj = _exact_keys(
        value,
        {"schema_name", "schema_version", "schema", "trust_root_sha256", "public_key_ids"},
        context="license",
    )
    _safe_name(obj["schema_name"], context="license.schema_name")
    _positive_int(obj["schema_version"], context="license.schema_version")
    identity = _verify_identity(repo_root, obj["schema"], context="license.schema")
    if identity["kind"] != "file":
        _fail("license.schema must be a file")
    _sha256(obj["trust_root_sha256"], context="license.trust_root_sha256")
    ids = _unique_strings(obj["public_key_ids"], context="license.public_key_ids")
    if ids != sorted(ids):
        _fail("license.public_key_ids must be canonically sorted")


def _verify_rulepack(repo_root: Path, value: Any) -> None:
    obj = _exact_keys(
        value,
        {
            "schema_version",
            "engine_abi",
            "profile",
            "trust_root_sha256",
            "public_key_id",
            "pack",
            "descriptor",
        },
        context="rulepack",
    )
    _positive_int(obj["schema_version"], context="rulepack.schema_version")
    _positive_int(obj["engine_abi"], context="rulepack.engine_abi")
    _safe_name(obj["profile"], context="rulepack.profile")
    _sha256(obj["trust_root_sha256"], context="rulepack.trust_root_sha256")
    _safe_name(obj["public_key_id"], context="rulepack.public_key_id")
    pack = _verify_identity(repo_root, obj["pack"], context="rulepack.pack")
    descriptor = _verify_identity(repo_root, obj["descriptor"], context="rulepack.descriptor")
    if pack["kind"] != "file" or descriptor["kind"] != "file":
        _fail("rulepack.pack and rulepack.descriptor must be files")
    if pack["path"] == descriptor["path"]:
        _fail("rulepack pack/descriptor paths must differ")


def _verify_toolchains(repo_root: Path, value: Any) -> dict[str, set[tuple[str, str, str, str]]]:
    if not isinstance(value, list) or not value:
        _fail("toolchains must be a nonempty list")
    names: set[str] = set()
    locators: set[str] = set()
    ordered: list[str] = []
    result: dict[str, set[tuple[str, str, str, str]]] = {}
    for index, item in enumerate(value):
        context = f"toolchains[{index}]"
        obj = _exact_keys(item, _toolchain_binaries_keys(item, context=context), context=context)
        name = _safe_name(obj["name"], context=f"{context}.name")
        if name in names:
            _fail(f"toolchains contains duplicate name {name!r}")
        _pin_version(obj["version"], context=f"{context}.version")
        platforms = _toolchain_platforms(obj["platforms"], context=f"{context}.platforms")
        if platforms != obj["platforms"]:
            _fail(f"{context}.platforms must be canonically sorted")
        if "binary" in obj:
            identities = [
                _verify_toolchain_binary(repo_root, obj["binary"], context=f"{context}.binary")
            ]
        else:
            binaries = obj["binaries"]
            declared_rids = {platform["rid"] for platform in platforms}
            if not isinstance(binaries, dict) or set(binaries) != declared_rids:
                _fail(
                    f"{context}.binaries keys must exactly cover the declared "
                    f"platform RIDs (expected={sorted(declared_rids)})"
                )
            identities = [
                _verify_toolchain_binary(
                    repo_root, binaries[rid], context=f"{context}.binaries[{rid}]"
                )
                for rid in sorted(binaries)
            ]
        for identity in identities:
            locator = _toolchain_binary_locator(identity)
            if locator in locators:
                _fail(f"toolchains contains duplicate binary locator {locator!r}")
            locators.add(locator)
        names.add(name)
        ordered.append(name)
        result[name] = {_toolchain_platform_key(platform) for platform in platforms}
    if ordered != sorted(ordered):
        _fail("toolchains must be canonically sorted")
    return result


def _verify_bases(value: Any) -> set[str]:
    if not isinstance(value, list) or not value:
        _fail("immutable_bases must be a nonempty list")
    names: set[str] = set()
    identities: set[tuple[str, ...]] = set()
    ordered: list[str] = []
    for index, item in enumerate(value):
        context = f"immutable_bases[{index}]"
        if not isinstance(item, dict):
            _fail(f"{context} must be a JSON object")
        kind = item.get("kind")
        expected_keys = {"name", "kind", "version", "reference", "sha256"}
        if kind == "ami":
            expected_keys.update({"owner_account_id", "region"})
            if "replica" in item:
                expected_keys.add("replica")
        obj = _exact_keys(
            item,
            expected_keys,
            context=context,
        )
        name = _safe_name(obj["name"], context=f"{context}.name")
        if name in names:
            _fail(f"immutable_bases contains duplicate name {name!r}")
        _pin_version(obj["version"], context=f"{context}.version")
        digest = _sha256(obj["sha256"], context=f"{context}.sha256")
        reference = _nonempty_string(obj["reference"], context=f"{context}.reference", maximum=512)
        if obj["kind"] == "container":
            match = _CONTAINER_RE.fullmatch(reference)
            if match is None or match.group("digest") != digest:
                _fail(f"{context} contains a mutable or mismatched container reference")
            if ":" in match.group("name").rsplit("/", 1)[-1]:
                _fail(f"{context} contains a mutable container tag")
            identity_key = ("container", reference)
        elif obj["kind"] == "ami":
            if not _AMI_RE.fullmatch(reference):
                _fail(f"{context} contains a malformed AMI identity")
            owner_account_id = _nonempty_string(
                obj["owner_account_id"], context=f"{context}.owner_account_id", maximum=12
            )
            if not _AWS_ACCOUNT_ID_RE.fullmatch(owner_account_id):
                _fail(f"{context}.owner_account_id must be exactly 12 decimal digits")
            region = _nonempty_string(obj["region"], context=f"{context}.region", maximum=64)
            if not _AWS_REGION_RE.fullmatch(region):
                _fail(f"{context}.region must be a canonical AWS region identifier")
            replica = obj.get("replica")
            if "replica" in obj and (
                not isinstance(replica, str) or replica not in {"a", "b"}
            ):
                _fail(f"{context}.replica must be exactly 'a' or 'b'")
            identity_key = (
                "ami",
                owner_account_id,
                region,
                reference,
                replica if isinstance(replica, str) else "",
            )
        else:
            _fail(f"{context}.kind must be 'container' or 'ami'")
        if identity_key in identities:
            _fail(f"immutable_bases contains duplicate immutable identity {identity_key!r}")
        names.add(name)
        identities.add(identity_key)
        ordered.append(name)
    if ordered != sorted(ordered):
        _fail("immutable_bases must be canonically sorted")
    return names


def _verify_helper(
    repo_root: Path,
    value: Any,
    *,
    helper_name: str,
    target_identity: dict[str, str],
    context: str,
) -> None:
    obj = _exact_keys(
        value,
        {"sources", "build_config", "build_command", "output_name"},
        context=context,
    )
    if not isinstance(obj["sources"], list) or not obj["sources"]:
        _fail(f"{context}.sources must be a nonempty list")
    paths: list[str] = []
    for index, item in enumerate(obj["sources"]):
        identity = _verify_identity(repo_root, item, context=f"{context}.sources[{index}]")
        paths.append(_identity_path(identity))
    if paths != sorted(paths) or len(paths) != len(set(paths)):
        _fail(f"{context}.sources must be unique and canonically sorted")
    build_config = _verify_identity(
        repo_root,
        obj["build_config"],
        context=f"{context}.build_config",
    )
    if build_config["kind"] != "file":
        _fail(f"{context}.build_config must be a file")
    if _identity_path(build_config) in paths:
        _fail(f"{context}.build_config must be distinct from sources")
    output_name = _safe_name(obj["output_name"], context=f"{context}.output_name")
    if output_name != helper_name:
        _fail(f"{context}.output_name must be exactly {helper_name!r}")
    command = _helper_build_command(
        obj["build_command"],
        helper_name=helper_name,
        target_identity=target_identity,
        context=f"{context}.build_command",
    )
    if command != obj["build_command"]:
        _fail(f"{context}.build_command is not canonical")


def _verify_targets(
    repo_root: Path,
    value: Any,
    *,
    dependency_names: set[str],
    toolchain_platforms: dict[str, set[tuple[str, str, str, str]]],
    base_names: set[str],
) -> None:
    if not isinstance(value, list):
        _fail("targets must be a list")
    names: list[str] = []
    used_dependencies: set[str] = set()
    used_toolchains: set[str] = set()
    used_toolchain_platforms = {toolchain: set() for toolchain in toolchain_platforms}
    used_bases: set[str] = set()
    for index, item in enumerate(value):
        context = f"targets[{index}]"
        obj = _exact_keys(
            item,
            {
                "name",
                "identity",
                "build_environment",
                "helpers",
                "dependency_locks",
                "toolchains",
                "immutable_bases",
            },
            context=context,
        )
        name = _safe_name(obj["name"], context=f"{context}.name")
        if name not in TARGET_IDENTITIES:
            _fail(f"{context} contains unsupported target {name!r}")
        names.append(name)
        identity = _exact_keys(
            obj["identity"],
            {"artifact_kind", "os", "architecture", "rid", "native_platform"},
            context=f"{context}.identity",
        )
        if identity != TARGET_IDENTITIES[name]:
            _fail(f"{context}.identity does not match the canonical target/RID contract")
        build_environment = _exact_keys(
            obj["build_environment"],
            set(TARGET_BUILD_ENVIRONMENTS[name]),
            context=f"{context}.build_environment",
        )
        if build_environment != TARGET_BUILD_ENVIRONMENTS[name]:
            _fail(f"{context}.build_environment does not match the canonical target contract")
        helpers = _exact_keys(obj["helpers"], set(HELPER_NAMES), context=f"{context}.helpers")
        for helper_name in HELPER_NAMES:
            _verify_helper(
                repo_root,
                helpers[helper_name],
                helper_name=helper_name,
                target_identity=TARGET_IDENTITIES[name],
                context=f"{context}.helpers.{helper_name}",
            )
        dependencies = _unique_strings(
            obj["dependency_locks"], context=f"{context}.dependency_locks"
        )
        tools = _unique_strings(obj["toolchains"], context=f"{context}.toolchains")
        bases = _unique_strings(obj["immutable_bases"], context=f"{context}.immutable_bases")
        if dependencies != sorted(dependencies) or tools != sorted(tools) or bases != sorted(bases):
            _fail(f"{context} references must be canonically sorted")
        if (
            set(dependencies) - dependency_names
            or set(tools) - set(toolchain_platforms)
            or set(bases) - base_names
        ):
            _fail(f"{context} references an undeclared global input")
        target_platform = _toolchain_platform_key(TARGET_IDENTITIES[name])
        incompatible_tools = sorted(
            tool for tool in tools if target_platform not in toolchain_platforms[tool]
        )
        if incompatible_tools:
            _fail(
                f"{context} references toolchains without the target platform identity: "
                f"{incompatible_tools}"
            )
        used_dependencies.update(dependencies)
        used_toolchains.update(tools)
        for tool in tools:
            used_toolchain_platforms[tool].add(target_platform)
        used_bases.update(bases)
    if names != list(TARGET_MATRIX):
        _fail("targets do not match the canonical exact six-target matrix")
    if used_dependencies != dependency_names:
        _fail("one or more dependency locks are unreferenced")
    if used_toolchains != set(toolchain_platforms):
        _fail("one or more toolchains are unreferenced")
    for toolchain, declared_platforms in toolchain_platforms.items():
        if used_toolchain_platforms[toolchain] != declared_platforms:
            _fail(f"toolchain {toolchain!r} declares unreferenced target platforms")
    if used_bases != base_names:
        _fail("one or more immutable bases are unreferenced")


def _verify_repository_lifecycle(
    repo_root: Path,
    value: Any,
    *,
    artifact_source_commit: str,
    evidence_commit: str,
    verifier_repository: dict[str, Any],
) -> None:
    source = _exact_keys(
        value,
        {
            "branch",
            "commit",
            "upstream_ref",
            "upstream_commit",
            "remote_name",
            "remote_url_sha256",
        },
        context="repository",
    )
    _safe_name(source["branch"], context="repository.branch")
    _safe_name(source["upstream_ref"], context="repository.upstream_ref")
    _safe_name(source["remote_name"], context="repository.remote_name")
    author_commit = _commit(source["commit"], context="repository.commit")
    author_upstream = _commit(source["upstream_commit"], context="repository.upstream_commit")
    _sha256(source["remote_url_sha256"], context="repository.remote_url_sha256")
    if author_commit != evidence_commit or author_upstream != evidence_commit:
        _fail("repository commit and upstream must both equal evidence_commit")
    _assert_commit_exists(repo_root, artifact_source_commit, context="artifact_source_commit")
    _assert_commit_exists(repo_root, evidence_commit, context="evidence_commit")
    _assert_ancestor(
        repo_root,
        artifact_source_commit,
        evidence_commit,
        context="artifact_source_commit",
    )
    _assert_ancestor(
        repo_root,
        evidence_commit,
        str(verifier_repository["commit"]),
        context="evidence_commit",
    )


def verify_lock(
    repo_root: Path | str,
    lock_path: Path | str,
    *,
    expected_file_sha256: str,
    expected_payload_sha256: str | None = None,
) -> dict[str, Any]:
    """Verify a frozen lock against SHA-256 of its exact canonical file bytes."""

    root = _canonical_repo_root(repo_root)
    frozen_file_digest = _sha256(
        expected_file_sha256,
        context="expected frozen lock-file sha256",
    )
    frozen_payload_digest = (
        _sha256(
            expected_payload_sha256,
            context="expected frozen lock-payload sha256",
        )
        if expected_payload_sha256 is not None
        else None
    )
    lock_input = Path(lock_path)
    record, raw_bytes = _read_json_document(lock_input, label="ARTIFACT_INPUT_LOCK")
    path = lock_input.resolve(strict=True)
    if raw_bytes != _canonical_bytes(record):
        _fail("ARTIFACT_INPUT_LOCK is not in canonical deterministic JSON form")
    actual_file_digest = hashlib.sha256(raw_bytes).hexdigest()
    if actual_file_digest != frozen_file_digest:
        _fail(
            "ARTIFACT_INPUT_LOCK does not match the caller-supplied frozen file digest "
            f"(expected={frozen_file_digest}, actual={actual_file_digest})"
        )
    _reject_volatile_or_secret_fields(record, context="lock")
    _exact_keys(
        record,
        {
            "artifact",
            "schema_version",
            "repository",
            "artifact_source_commit",
            "evidence_commit",
            "source_protected_paths",
            "evidence_protected_paths",
            "source_date_epoch",
            "source_date_epoch_source_commit",
            "artifact_version",
            "baseline",
            "rules",
            "compile_inputs",
            "targets",
            "license",
            "rulepack",
            "dependency_locks",
            "toolchains",
            "immutable_bases",
            "test_baselines",
            "candidate_pipeline",
            "lock_sha256",
        },
        context="lock",
    )
    if record["artifact"] != ARTIFACT_NAME or record["schema_version"] != SCHEMA_VERSION:
        _fail("lock artifact/schema identity is invalid")
    declared_digest = _sha256(record["lock_sha256"], context="lock.lock_sha256")
    if frozen_payload_digest is not None and declared_digest != frozen_payload_digest:
        _fail(
            "ARTIFACT_INPUT_LOCK does not match the caller-supplied frozen payload digest "
            f"(expected={frozen_payload_digest}, declared={declared_digest})"
        )
    actual_digest = _lock_digest(record)
    if declared_digest != actual_digest:
        _fail(f"lock self-digest mismatch (declared={declared_digest}, actual={actual_digest})")

    repository_value = record["repository"]
    if not isinstance(repository_value, dict):
        _fail("repository must be an object")
    author_remote_digest = _sha256(
        repository_value.get("remote_url_sha256"),
        context="repository.remote_url_sha256",
    )
    verifier_repository = _assert_clean_verifier_repo(
        root,
        expected_remote_url_sha256=author_remote_digest,
    )
    artifact_commit = _commit(record["artifact_source_commit"], context="artifact_source_commit")
    evidence_commit = _commit(record["evidence_commit"], context="evidence_commit")
    _verify_repository_lifecycle(
        root,
        record["repository"],
        artifact_source_commit=artifact_commit,
        evidence_commit=evidence_commit,
        verifier_repository=verifier_repository,
    )
    _validate_source_date_epoch(
        root,
        epoch=record["source_date_epoch"],
        source_commit=record["source_date_epoch_source_commit"],
        artifact_commit=artifact_commit,
    )
    _require_source_date_epoch_environment(int(record["source_date_epoch"]))
    artifact_version = _nonempty_string(
        record["artifact_version"], context="artifact_version", maximum=80
    )
    if not _VERSION_RE.fullmatch(artifact_version):
        _fail("artifact_version is invalid")

    _verify_baseline(root, record["baseline"], artifact_commit=artifact_commit)
    _verify_rules(root, record["rules"])
    _verify_compile_inputs(
        root,
        record["compile_inputs"],
        artifact_commit=artifact_commit,
        artifact_version=artifact_version,
    )
    _verify_license(root, record["license"])
    _verify_rulepack(root, record["rulepack"])
    dependency_names = _verify_named_assets(
        root, record["dependency_locks"], context="dependency_locks", require_file=True
    )
    toolchain_platforms = _verify_toolchains(root, record["toolchains"])
    base_names = _verify_bases(record["immutable_bases"])
    _verify_named_assets(root, record["test_baselines"], context="test_baselines")
    _verify_candidate_pipeline(root, record["candidate_pipeline"])
    _verify_targets(
        root,
        record["targets"],
        dependency_names=dependency_names,
        toolchain_platforms=toolchain_platforms,
        base_names=base_names,
    )
    _assert_no_cross_role_aliases(record)
    protected_paths = record["source_protected_paths"]
    if not isinstance(protected_paths, list) or not all(
        isinstance(path_value, str) for path_value in protected_paths
    ):
        _fail("source_protected_paths must be a list of paths")
    expected_protected_paths = _source_protected_paths(
        rules=record["rules"],
        targets=record["targets"],
        license_record=record["license"],
    )
    if protected_paths != expected_protected_paths:
        _fail("source_protected_paths does not match the engine/source continuity graph")
    evidence_paths = record["evidence_protected_paths"]
    expected_evidence_paths = _evidence_bound_paths(
        record,
        source_paths=protected_paths,
    )
    if evidence_paths != expected_evidence_paths:
        _fail("evidence_protected_paths does not match the tracked post-lock input graph")
    _assert_source_paths_unchanged(
        root,
        source_commit=artifact_commit,
        evidence_commit=evidence_commit,
        paths=protected_paths,
    )
    _assert_evidence_paths_unchanged(
        root,
        evidence_commit=evidence_commit,
        paths=evidence_paths,
    )
    _reject_self_reference(root, path, record)
    for index, identity in enumerate(_all_identity_records(record)):
        _verify_identity(root, identity, context=f"stable_bound_identities[{index}]")
    if (
        _assert_clean_verifier_repo(
            root,
            expected_remote_url_sha256=author_remote_digest,
        )
        != verifier_repository
    ):
        _fail("verifier repository state changed during lock verification")
    _final_record, final_raw_bytes = _read_json_document(
        lock_input, label="ARTIFACT_INPUT_LOCK final stability check"
    )
    if final_raw_bytes != raw_bytes:
        _fail("ARTIFACT_INPUT_LOCK changed during verification")
    return record


def _counted_dependency_projection(
    record: dict[str, Any],
) -> tuple[list[dict[str, Any]], dict[str, list[str]]]:
    """Return the exact global locks and per-target selections for counted builds."""

    value = record.get("dependency_locks")
    if not isinstance(value, list) or not value:
        _fail("counted builder dependency_locks must be a nonempty list")
    projected: list[dict[str, Any]] = []
    ordered_names: list[str] = []
    for index, item in enumerate(value):
        context = f"counted_builder.dependency_locks[{index}]"
        obj = _exact_keys(item, {"name", "asset"}, context=context)
        name = _safe_name(obj["name"], context=f"{context}.name")
        asset = _exact_keys(
            obj["asset"],
            {"kind", "path", "mode", "size_bytes", "sha256"},
            context=f"{context}.asset",
        )
        if asset["kind"] != "file":
            _fail(f"{context}.asset must be a file identity")
        _normalize_relpath(asset["path"], context=f"{context}.asset.path")
        if not isinstance(asset["mode"], str) or re.fullmatch(r"[0-7]{4}", asset["mode"]) is None:
            _fail(f"{context}.asset.mode must be a four-digit octal string")
        _positive_int(asset["size_bytes"], context=f"{context}.asset.size_bytes", allow_zero=True)
        _sha256(asset["sha256"], context=f"{context}.asset.sha256")
        ordered_names.append(name)
        projected.append({"name": name, "asset": dict(asset)})
    if ordered_names != sorted(ordered_names) or len(ordered_names) != len(set(ordered_names)):
        _fail("counted builder dependency_locks must be unique and canonically sorted")

    targets = record.get("targets")
    if not isinstance(targets, list):
        _fail("counted builder targets must be a list")
    declared = set(ordered_names)
    used: set[str] = set()
    target_names: list[str] = []
    target_dependencies: dict[str, list[str]] = {}
    for index, target in enumerate(targets):
        context = f"counted_builder.targets[{index}]"
        if not isinstance(target, dict):
            _fail(f"{context} must be a JSON object")
        name = _safe_name(target.get("name"), context=f"{context}.name")
        dependencies = _unique_strings(
            target.get("dependency_locks"), context=f"{context}.dependency_locks"
        )
        if dependencies != sorted(dependencies):
            _fail(f"{context}.dependency_locks must be canonically sorted")
        unknown = set(dependencies) - declared
        if unknown:
            _fail(f"{context}.dependency_locks references undeclared locks: {sorted(unknown)}")
        if name in target_dependencies:
            _fail(f"counted builder targets contains duplicate target {name!r}")
        target_names.append(name)
        target_dependencies[name] = list(dependencies)
        used.update(dependencies)
    if target_names != list(TARGET_MATRIX):
        _fail("counted builder targets do not match the canonical exact six-target matrix")
    if used != declared:
        _fail(f"counted builder dependency locks are unreferenced: {sorted(declared - used)}")
    return projected, target_dependencies


def _counted_builder_contract(record: dict[str, Any], *, lock_file_sha256: str) -> dict[str, Any]:
    """Project one verified lock into the exact host-neutral builder contract."""

    dependency_locks, target_dependencies = _counted_dependency_projection(record)

    return {
        "artifact": ARTIFACT_NAME,
        "schema_version": record["schema_version"],
        "artifact_input_lock_sha256": lock_file_sha256,
        "artifact_input_lock_payload_sha256": record["lock_sha256"],
        "artifact_source_commit": record["artifact_source_commit"],
        "evidence_commit": record["evidence_commit"],
        "source_protected_paths": record["source_protected_paths"],
        "source_date_epoch": record["source_date_epoch"],
        "artifact_version": record["artifact_version"],
        "dependency_locks": dependency_locks,
        "toolchains": record["toolchains"],
        "immutable_bases": record["immutable_bases"],
        "candidate_pipeline": record["candidate_pipeline"],
        "targets": [
            {
                "name": target["name"],
                "artifact_kind": target["identity"]["artifact_kind"],
                "os": target["identity"]["os"],
                "architecture": target["identity"]["architecture"],
                "rid": target["identity"]["rid"],
                "native_platform": target["identity"]["native_platform"],
                "build_environment": target["build_environment"],
                "dependency_locks": target_dependencies[str(target["name"])],
                "toolchains": target["toolchains"],
                "immutable_bases": target["immutable_bases"],
            }
            for target in record["targets"]
        ],
    }


def _assert_exact_counted_builder_checkout(
    repo_root: Path | str, record: dict[str, Any]
) -> tuple[Path, dict[str, Any]]:
    root = _canonical_repo_root(repo_root)
    repository = record["repository"]
    if not isinstance(repository, dict):
        _fail("verified lock repository identity is malformed")
    remote_digest = _sha256(
        repository.get("remote_url_sha256"),
        context="repository.remote_url_sha256",
    )
    state = _assert_clean_verifier_repo(
        root,
        expected_remote_url_sha256=remote_digest,
    )
    source_commit = _commit(record["artifact_source_commit"], context="artifact_source_commit")
    if state["commit"] != source_commit:
        _fail(
            "counted builder checkout must be exactly artifact_source_commit "
            f"(expected={source_commit}, actual={state['commit']})"
        )
    return root, state


def verify_counted_builder_lock(
    repo_root: Path | str,
    lock_path: Path | str,
    *,
    builder_repo_root: Path | str,
    expected_file_sha256: str,
    expected_payload_sha256: str | None = None,
) -> dict[str, Any]:
    """Verify the carrier lock and one exact artifact-source builder checkout."""

    record = verify_lock(
        repo_root,
        lock_path,
        expected_file_sha256=expected_file_sha256,
        expected_payload_sha256=expected_payload_sha256,
    )
    builder_root, builder_state = _assert_exact_counted_builder_checkout(
        builder_repo_root,
        record,
    )
    contract = _counted_builder_contract(record, lock_file_sha256=expected_file_sha256)
    contract["verified_builder_checkout_commit"] = builder_state["commit"]
    if (
        _assert_clean_verifier_repo(
            builder_root,
            expected_remote_url_sha256=str(record["repository"]["remote_url_sha256"]),
        )
        != builder_state
    ):
        _fail("counted builder checkout changed during lock-contract verification")
    return contract


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    subparsers = parser.add_subparsers(dest="command", required=True)
    build = subparsers.add_parser("build", help="build a deterministic candidate lock")
    build.add_argument("--repo-root", type=Path, required=True)
    build.add_argument("--spec", type=Path, required=True)
    build.add_argument("--output", type=Path, required=True)
    verify = subparsers.add_parser("verify", help="verify an existing lock")
    verify.add_argument("--repo-root", type=Path, required=True)
    verify.add_argument("--lock", type=Path, required=True)
    verify.add_argument("--expected-file-sha256", required=True)
    verify.add_argument("--expected-payload-sha256")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = _parser().parse_args(argv)
    try:
        if args.command == "build":
            record = build_lock(args.repo_root, args.spec, args.output)
            lock_file_sha256 = hashlib.sha256(
                _read_regular_bytes(args.output, label="built ARTIFACT_INPUT_LOCK")
            ).hexdigest()
            builder_contract = None
        else:
            record = verify_lock(
                args.repo_root,
                args.lock,
                expected_file_sha256=args.expected_file_sha256,
                expected_payload_sha256=args.expected_payload_sha256,
            )
            lock_file_sha256 = args.expected_file_sha256
            builder_contract = _counted_builder_contract(
                record,
                lock_file_sha256=lock_file_sha256,
            )
    except ArtifactInputLockError as exc:
        print(f"ARTIFACT_INPUT_LOCK ERROR: {exc}", file=sys.stderr)
        return 2
    print(
        json.dumps(
            {
                "artifact": ARTIFACT_NAME,
                "artifact_source_commit": record["artifact_source_commit"],
                "lock_file_sha256": lock_file_sha256,
                "lock_payload_sha256": record["lock_sha256"],
                "status": "VERIFIED" if args.command == "verify" else "BUILT_NOT_FROZEN",
                **({"builder_contract": builder_contract} if builder_contract is not None else {}),
            },
            sort_keys=True,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
