#!/usr/bin/env python3
"""Embed and verify production build identity in a staged source tree.

The committed source keeps development-safe sentinels in
``metricguard/core/_build_info.py``.  Production builds replace exactly those
five sentinels before Cython compilation.  The artifact family is derived,
never caller-named: ``mgaf-v1:<sha256-of-exact-ARTIFACT_INPUT_LOCK-file>``.
All source and receipt operations
are anchored to opened directory descriptors so a validated path cannot be
redirected through a later symlink or directory swap.

When a receipt is requested, the source rewrite and receipt are a journaled
transaction.  A live ``BaseException`` rolls both sides back.  A process or
host interruption is recovered on the next invocation: incomplete work rolls
back, while a transaction with a durable committed marker is finalized.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import secrets
import stat
import sys
from contextlib import AbstractContextManager
from dataclasses import dataclass
from pathlib import Path
from typing import Any

REL_TARGET = Path("metricguard/core/_build_info.py")
_TOOL_REPO_ROOT = Path(__file__).resolve().parents[2]
_TOOL_CANONICAL_TARGET = _TOOL_REPO_ROOT / REL_TARGET

_SOURCE_VALUES: dict[str, str] = {
    "IS_PRODUCTION_BUILD": "False",
    "ENGINE_VERSION": '""',
    "ENGINE_COMMIT": '""',
    "ARTIFACT_FAMILY_ID": '""',
    "ARTIFACT_INPUT_LOCK_SHA256": '""',
}

# This intentionally accepts only the publication subset used by MetricGuard.
# D-37 next-seam fix (Yossi Option A, 2026-07-26): the counted runner invokes
# this tool under the BARE bootstrap python (no site-packages), so the previous
# ``packaging.Version`` canonicality re-check was unimportable there — the tool
# must be stdlib-only. The regex below is tightened so that REGEX-ACCEPTANCE
# IMPLIES CANONICAL PEP 440, making the acceptance set provably byte-identical
# to the old regex+Version pair: (1) the epoch, when present, must be nonzero —
# ``0!1.0`` matched the old regex but the canonical check rejected it
# (normalizes to ``1.0``); (2) local-version separators are dots only —
# ``1.0+a-b`` matched the old regex but normalizes to ``1.0+a.b``; (3) a purely
# numeric local segment is either ``0`` or starts nonzero — ``1.0+01``
# normalizes to ``1.0+1``. Letter-bearing local segments retain their spelling.
_LOCAL_VERSION_SEGMENT_RE = r"(?:0|[1-9][0-9]*|[a-z0-9]*[a-z][a-z0-9]*)"
_VERSION_RE = re.compile(
    r"^(?:[1-9][0-9]*!)?"
    r"(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*))*"
    r"(?:(?:a|b|rc)(?:0|[1-9][0-9]*))?"
    r"(?:\.post(?:0|[1-9][0-9]*))?"
    r"(?:\.dev(?:0|[1-9][0-9]*))?"
    rf"(?:\+{_LOCAL_VERSION_SEGMENT_RE}(?:\.{_LOCAL_VERSION_SEGMENT_RE})*)?$"
)
_COMMIT_RE = re.compile(r"^[0-9a-fA-F]{40}$")
_SHA256_RE = re.compile(r"^[0-9a-f]{64}$")
_ARTIFACT_FAMILY_PREFIX = "mgaf-v1:"
_EMBED_RECORD_SCHEMA_VERSION = 2
_ARTIFACT_BINDING_KIND = "EXACT_ARTIFACT_INPUT_LOCK_FILE_SHA256"
# D-30 Option A (Yossi, 2026-07-23): the pre-freeze pinned-release tier stamps
# ONLY the three release sentinels. ARTIFACT_FAMILY_ID and
# ARTIFACT_INPUT_LOCK_SHA256 keep their dev anchors, because the lock this
# report feeds does not exist yet — ARTIFACT_INPUT_LOCK's own validator
# forbids those keys in its F0 input (`_reject_post_freeze_f0_fields`).
_PRE_FREEZE_BINDING_KIND = "PRE_FREEZE_RELEASE_IDENTITY"
_PRE_FREEZE_VALUE_NAMES = ("IS_PRODUCTION_BUILD", "ENGINE_VERSION", "ENGINE_COMMIT")
_TXN_ID_RE = re.compile(r"^[0-9a-f]{32}$")
_JOURNAL_NAME = ".build-identity-transaction.json"
_JOURNAL_NEXT_NAME = ".build-identity-transaction.next"
_MAX_JOURNAL_BYTES = 64 * 1024
_MAX_RECORD_BACKUP_BYTES = 16 * 1024 * 1024
_DIR_FLAGS = os.O_RDONLY | getattr(os, "O_DIRECTORY", 0) | getattr(os, "O_NOFOLLOW", 0)
_FILE_READ_FLAGS = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0)
_FILE_CREATE_FLAGS = (
    os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0)
)


class BuildIdentityError(ValueError):
    """A build identity cannot be embedded or verified safely."""


FileIdentity = tuple[int, int]


def _identity(info: os.stat_result) -> FileIdentity:
    return info.st_dev, info.st_ino


def _same_identity(left: os.stat_result, right: os.stat_result) -> bool:
    return _identity(left) == _identity(right)


def _sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def validate_engine_version(value: str) -> str:
    """Require the exact canonical PEP 440 spelling used in artifacts."""
    if not isinstance(value, str) or len(value) > 128 or not _VERSION_RE.fullmatch(value):
        raise BuildIdentityError(
            "engine version must use canonical PEP 440 spelling "
            "(for example 1.9.1 or 1.9.1+build.7)"
        )
    return value


def validate_engine_commit(value: str) -> str:
    """Validate a full hexadecimal object id and normalize it to lowercase."""
    if not isinstance(value, str) or not _COMMIT_RE.fullmatch(value):
        raise BuildIdentityError("engine commit must be an explicit full 40-hex commit")
    return value.lower()


def validate_artifact_input_lock_sha256(value: str) -> str:
    """Require the digest of the exact canonical input-lock file bytes."""
    if not isinstance(value, str) or not _SHA256_RE.fullmatch(value):
        raise BuildIdentityError(
            "artifact input-lock sha256 must be exactly 64 lowercase hex characters"
        )
    return value


def artifact_family_id_for_lock_sha256(value: str) -> str:
    """Derive the one release-family identifier from its frozen input lock."""
    return _ARTIFACT_FAMILY_PREFIX + validate_artifact_input_lock_sha256(value)


def _read_fd(fd: int, *, limit: int | None = None) -> bytes:
    os.lseek(fd, 0, os.SEEK_SET)
    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = os.read(fd, 1024 * 1024)
        if not chunk:
            return b"".join(chunks)
        total += len(chunk)
        if limit is not None and total > limit:
            raise BuildIdentityError(f"refusing file larger than {limit} bytes")
        chunks.append(chunk)


def _write_all(fd: int, data: bytes) -> None:
    view = memoryview(data)
    offset = 0
    while offset < len(view):
        written = os.write(fd, view[offset:])
        if written <= 0:
            raise OSError("short write while preparing build-identity transaction")
        offset += written


def _lstat_at(dir_fd: int, name: str) -> os.stat_result | None:
    try:
        return os.stat(name, dir_fd=dir_fd, follow_symlinks=False)
    except FileNotFoundError:
        return None


def _open_bound_directory(parent_fd: int, name: str) -> tuple[int, os.stat_result]:
    before = _lstat_at(parent_fd, name)
    if before is not None and stat.S_ISLNK(before.st_mode):
        raise BuildIdentityError(f"refusing symlink target path component: {name}")
    if before is None or not stat.S_ISDIR(before.st_mode):
        raise BuildIdentityError(f"path component is not a real directory: {name}")
    try:
        child_fd = os.open(name, _DIR_FLAGS, dir_fd=parent_fd)
    except OSError as exc:
        raise BuildIdentityError(f"cannot open directory path component {name}: {exc}") from exc
    try:
        opened = os.fstat(child_fd)
        after = _lstat_at(parent_fd, name)
        if after is None or not stat.S_ISDIR(opened.st_mode):
            raise BuildIdentityError(f"directory path component changed while opening: {name}")
        if not _same_identity(before, opened) or not _same_identity(opened, after):
            raise BuildIdentityError(f"directory path component was swapped while opening: {name}")
        return child_fd, opened
    except BaseException:
        os.close(child_fd)
        raise


@dataclass(frozen=True)
class _DirectoryLink:
    parent_fd: int
    name: str
    child_fd: int
    identity: FileIdentity


class _PinnedSource(AbstractContextManager["_PinnedSource"]):
    def __init__(
        self,
        *,
        root_path: Path,
        root_fd: int,
        root_identity: FileIdentity,
        fds: list[int],
        links: list[_DirectoryLink],
        target_name: str,
    ) -> None:
        self.root_path = root_path
        self.root_fd = root_fd
        self.root_identity = root_identity
        self.fds = fds
        self.links = links
        self.parent_fd = fds[-1]
        self.target_name = target_name

    def __exit__(self, *_args: object) -> None:
        for fd in reversed(self.fds):
            try:
                os.close(fd)
            except OSError:
                pass

    def assert_directories(self) -> None:
        try:
            root_now = os.stat(self.root_path, follow_symlinks=False)
        except OSError as exc:
            raise BuildIdentityError(f"staged root disappeared or changed: {exc}") from exc
        if not stat.S_ISDIR(root_now.st_mode) or _identity(root_now) != self.root_identity:
            raise BuildIdentityError("staged root was swapped after validation")
        for link in self.links:
            opened = os.fstat(link.child_fd)
            entry = _lstat_at(link.parent_fd, link.name)
            if (
                entry is None
                or not stat.S_ISDIR(opened.st_mode)
                or not stat.S_ISDIR(entry.st_mode)
                or _identity(opened) != link.identity
                or _identity(entry) != link.identity
            ):
                raise BuildIdentityError(
                    f"staged directory component was swapped after validation: {link.name}"
                )

    def target_snapshot(
        self, *, check_directories: bool = True
    ) -> tuple[FileIdentity, int, bytes]:
        if check_directories:
            self.assert_directories()
        elif not stat.S_ISDIR(os.fstat(self.parent_fd).st_mode):
            raise BuildIdentityError("pinned source parent is no longer a directory")
        entry = _lstat_at(self.parent_fd, self.target_name)
        if (
            entry is None
            or not stat.S_ISREG(entry.st_mode)
            or entry.st_nlink != 1
        ):
            raise BuildIdentityError(
                f"no single-link regular {REL_TARGET} under target root {self.root_path}"
            )
        try:
            fd = os.open(self.target_name, _FILE_READ_FLAGS, dir_fd=self.parent_fd)
        except OSError as exc:
            raise BuildIdentityError(f"cannot open {REL_TARGET}: {exc}") from exc
        try:
            opened = os.fstat(fd)
            entry_after = _lstat_at(self.parent_fd, self.target_name)
            if (
                entry_after is None
                or not stat.S_ISREG(opened.st_mode)
                or opened.st_nlink != 1
                or entry_after.st_nlink != 1
                or not _same_identity(entry, opened)
                or not _same_identity(opened, entry_after)
            ):
                raise BuildIdentityError("build-identity target was swapped while opening")
            data = _read_fd(fd)
            return _identity(opened), stat.S_IMODE(opened.st_mode), data
        finally:
            os.close(fd)

    def assert_target(
        self, expected: FileIdentity, *, check_directories: bool = True
    ) -> None:
        if check_directories:
            self.assert_directories()
        elif not stat.S_ISDIR(os.fstat(self.parent_fd).st_mode):
            raise BuildIdentityError("pinned source parent is no longer a directory")
        entry = _lstat_at(self.parent_fd, self.target_name)
        if (
            entry is None
            or not stat.S_ISREG(entry.st_mode)
            or entry.st_nlink != 1
            or _identity(entry) != expected
        ):
            raise BuildIdentityError("build-identity target was swapped after validation")


def _pin_source(root: str | Path) -> _PinnedSource:
    requested = Path(os.path.abspath(Path(root).expanduser()))
    try:
        before = os.stat(requested, follow_symlinks=False)
    except OSError as exc:
        raise BuildIdentityError(f"cannot open target root {requested}: {exc}") from exc
    if requested.is_symlink():
        raise BuildIdentityError(f"refusing symlink target root: {requested}")
    if not stat.S_ISDIR(before.st_mode):
        raise BuildIdentityError(f"target root is not a directory: {requested}")
    try:
        root_fd = os.open(requested, _DIR_FLAGS)
    except OSError as exc:
        raise BuildIdentityError(f"cannot pin target root {requested}: {exc}") from exc
    fds = [root_fd]
    links: list[_DirectoryLink] = []
    try:
        opened = os.fstat(root_fd)
        after = os.stat(requested, follow_symlinks=False)
        if not _same_identity(before, opened) or not _same_identity(opened, after):
            raise BuildIdentityError("target root was swapped while opening")
        parent_fd = root_fd
        for component in REL_TARGET.parts[:-1]:
            child_fd, child_stat = _open_bound_directory(parent_fd, component)
            fds.append(child_fd)
            links.append(
                _DirectoryLink(parent_fd, component, child_fd, _identity(child_stat))
            )
            parent_fd = child_fd
        pinned = _PinnedSource(
            root_path=requested,
            root_fd=root_fd,
            root_identity=_identity(opened),
            fds=fds,
            links=links,
            target_name=REL_TARGET.name,
        )
        # Open and fstat the target now, not only when the caller later reads it.
        pinned.target_snapshot()
        return pinned
    except BaseException:
        for fd in reversed(fds):
            try:
                os.close(fd)
            except OSError:
                pass
        raise


class _PinnedDestination(AbstractContextManager["_PinnedDestination"]):
    def __init__(
        self,
        *,
        absolute_path: Path,
        fds: list[int],
        links: list[_DirectoryLink],
    ) -> None:
        self.absolute_path = absolute_path
        self.fds = fds
        self.links = links
        self.parent_fd = fds[-1]
        self.name = absolute_path.name
        self.parent_identity = _identity(os.fstat(self.parent_fd))

    def __exit__(self, *_args: object) -> None:
        for fd in reversed(self.fds):
            try:
                os.close(fd)
            except OSError:
                pass

    def assert_directories(self) -> None:
        for link in self.links:
            opened = os.fstat(link.child_fd)
            entry = _lstat_at(link.parent_fd, link.name)
            if (
                entry is None
                or not stat.S_ISDIR(opened.st_mode)
                or not stat.S_ISDIR(entry.st_mode)
                or _identity(opened) != link.identity
                or _identity(entry) != link.identity
            ):
                raise BuildIdentityError(
                    f"record parent component was swapped after validation: {link.name}"
                )

    def stat(self, *, check_directories: bool = True) -> os.stat_result | None:
        if check_directories:
            self.assert_directories()
        elif (
            not stat.S_ISDIR(os.fstat(self.parent_fd).st_mode)
            or _identity(os.fstat(self.parent_fd)) != self.parent_identity
        ):
            raise BuildIdentityError("pinned record parent is no longer a directory")
        entry = _lstat_at(self.parent_fd, self.name)
        if entry is not None and not stat.S_ISREG(entry.st_mode):
            raise BuildIdentityError(
                f"JSON record destination is not a regular file: {self.absolute_path}"
            )
        return entry

    def assert_entry(
        self, expected: FileIdentity | None, *, check_directories: bool = True
    ) -> None:
        entry = self.stat(check_directories=check_directories)
        if expected is None:
            if entry is not None:
                raise BuildIdentityError("JSON record destination appeared after validation")
        elif entry is None or _identity(entry) != expected:
            raise BuildIdentityError("JSON record destination was swapped after validation")

    def read(
        self,
        expected: FileIdentity,
        *,
        limit: int | None = None,
        check_directories: bool = True,
    ) -> bytes:
        self.assert_entry(expected, check_directories=check_directories)
        try:
            fd = os.open(self.name, _FILE_READ_FLAGS, dir_fd=self.parent_fd)
        except OSError as exc:
            raise BuildIdentityError(f"cannot open JSON record {self.absolute_path}: {exc}") from exc
        try:
            opened = os.fstat(fd)
            entry = _lstat_at(self.parent_fd, self.name)
            if (
                entry is None
                or not stat.S_ISREG(opened.st_mode)
                or _identity(opened) != expected
                or not _same_identity(opened, entry)
            ):
                raise BuildIdentityError("JSON record destination was swapped while opening")
            return _read_fd(fd, limit=limit)
        finally:
            os.close(fd)


def _pin_destination(
    path: str | Path,
    *,
    create_parents: bool,
    protected_root: FileIdentity | None = None,
    protected_targets: set[FileIdentity] | None = None,
) -> _PinnedDestination:
    requested = Path(os.path.abspath(Path(path).expanduser()))
    if not requested.name:
        raise BuildIdentityError("JSON record destination must name a file")
    # Canonicalize only the parent.  The final component is deliberately never
    # followed and is opened with O_NOFOLLOW.
    canonical_parent = Path(os.path.realpath(requested.parent))
    absolute = canonical_parent / requested.name
    root_fd = os.open("/", _DIR_FLAGS)
    fds = [root_fd]
    links: list[_DirectoryLink] = []
    try:
        parent_fd = root_fd
        for component in canonical_parent.parts[1:]:
            entry = _lstat_at(parent_fd, component)
            if entry is None:
                if not create_parents:
                    raise BuildIdentityError(
                        f"JSON record parent does not exist: {canonical_parent}"
                    )
                try:
                    os.mkdir(component, 0o755, dir_fd=parent_fd)
                    os.fsync(parent_fd)
                except FileExistsError:
                    pass
                except OSError as exc:
                    raise BuildIdentityError(
                        f"cannot prepare JSON record destination {absolute}: {exc}"
                    ) from exc
            try:
                child_fd, child_stat = _open_bound_directory(parent_fd, component)
            except BuildIdentityError as exc:
                raise BuildIdentityError(
                    f"cannot prepare JSON record destination {absolute}: {exc}"
                ) from exc
            fds.append(child_fd)
            links.append(
                _DirectoryLink(parent_fd, component, child_fd, _identity(child_stat))
            )
            if protected_root is not None and _identity(child_stat) == protected_root:
                raise BuildIdentityError(
                    f"JSON record destination must be outside stamped source tree: {absolute}"
                )
            parent_fd = child_fd
        pinned = _PinnedDestination(absolute_path=absolute, fds=fds, links=links)
        entry = pinned.stat()
        if entry is not None and protected_targets and _identity(entry) in protected_targets:
            raise BuildIdentityError(
                f"JSON record destination hardlinks protected source: {absolute}"
            )
        return pinned
    except BaseException:
        for fd in reversed(fds):
            try:
                os.close(fd)
            except OSError:
                pass
        raise


def _canonical_target_identity() -> FileIdentity | None:
    try:
        info = os.stat(_TOOL_CANONICAL_TARGET, follow_symlinks=False)
    except OSError:
        return None
    return _identity(info) if stat.S_ISREG(info.st_mode) else None


def _source_is_tool_checkout(source: _PinnedSource, target_identity: FileIdentity) -> bool:
    try:
        tool_root = os.stat(_TOOL_REPO_ROOT, follow_symlinks=False)
    except OSError as exc:
        raise BuildIdentityError(f"cannot establish tool checkout identity: {exc}") from exc
    canonical_target = _canonical_target_identity()
    return (
        source.root_identity == _identity(tool_root)
        or (canonical_target is not None and target_identity == canonical_target)
    )


def _assignment_lines(source: str, name: str) -> list[str]:
    pattern = re.compile(rf"^[^\S\r\n]*{re.escape(name)}[^\S\r\n]*=.*$", re.MULTILINE)
    return pattern.findall(source)


def _require_exact_state(source: str, expected_values: dict[str, str], state: str) -> None:
    problems: list[str] = []
    for name, value in expected_values.items():
        exact_line = f"{name} = {value}"
        assignments = _assignment_lines(source, name)
        if not assignments:
            problems.append(f"{name}: assignment missing")
        elif len(assignments) > 1:
            problems.append(f"{name}: duplicate assignments ({len(assignments)})")
        elif assignments[0] != exact_line:
            problems.append(
                f"{name}: expected exact {state} anchor {exact_line!r}; "
                f"found {assignments[0]!r}"
            )
    if problems:
        raise BuildIdentityError("; ".join(problems))


def _production_values(
    engine_version: str,
    engine_commit: str,
    artifact_input_lock_sha256: str,
) -> dict[str, str]:
    family_id = artifact_family_id_for_lock_sha256(artifact_input_lock_sha256)
    return {
        "IS_PRODUCTION_BUILD": "True",
        "ENGINE_VERSION": json.dumps(engine_version),
        "ENGINE_COMMIT": json.dumps(engine_commit),
        "ARTIFACT_FAMILY_ID": json.dumps(family_id),
        "ARTIFACT_INPUT_LOCK_SHA256": json.dumps(artifact_input_lock_sha256),
    }


def _create_temp_at(dir_fd: int, name: str, data: bytes, mode: int) -> None:
    try:
        fd = os.open(name, _FILE_CREATE_FLAGS, mode, dir_fd=dir_fd)
    except OSError as exc:
        raise BuildIdentityError(f"cannot create transaction file {name}: {exc}") from exc
    try:
        os.fchmod(fd, mode)
        _write_all(fd, data)
        os.fsync(fd)
    except BaseException:
        try:
            os.close(fd)
        finally:
            try:
                os.unlink(name, dir_fd=dir_fd)
            except OSError:
                pass
        raise
    else:
        os.close(fd)


def _read_named_at(dir_fd: int, name: str, *, limit: int | None = None) -> bytes:
    entry = _lstat_at(dir_fd, name)
    if entry is None or not stat.S_ISREG(entry.st_mode):
        raise BuildIdentityError(f"transaction file is missing or unsafe: {name}")
    try:
        fd = os.open(name, _FILE_READ_FLAGS, dir_fd=dir_fd)
    except OSError as exc:
        raise BuildIdentityError(f"cannot open transaction file {name}: {exc}") from exc
    try:
        opened = os.fstat(fd)
        after = _lstat_at(dir_fd, name)
        if after is None or not _same_identity(entry, opened) or not _same_identity(opened, after):
            raise BuildIdentityError(f"transaction file was swapped while opening: {name}")
        return _read_fd(fd, limit=limit)
    finally:
        os.close(fd)


def _unlink_regular_at(dir_fd: int, name: str) -> None:
    entry = _lstat_at(dir_fd, name)
    if entry is None:
        return
    if not stat.S_ISREG(entry.st_mode):
        raise BuildIdentityError(f"refusing to unlink unsafe transaction path: {name}")
    os.unlink(name, dir_fd=dir_fd)


def _replace_at(src_fd: int, src: str, dst_fd: int, dst: str) -> None:
    os.replace(src, dst, src_dir_fd=src_fd, dst_dir_fd=dst_fd)


def _json_bytes(record: dict[str, Any]) -> bytes:
    return (json.dumps(record, indent=2, sort_keys=True) + "\n").encode("utf-8")


def _atomic_write_at(
    dir_fd: int,
    name: str,
    data: bytes,
    mode: int,
    *,
    expected: FileIdentity | None,
) -> FileIdentity:
    entry = _lstat_at(dir_fd, name)
    if expected is None:
        if entry is not None:
            raise BuildIdentityError(f"destination appeared after validation: {name}")
    elif entry is None or _identity(entry) != expected:
        raise BuildIdentityError(f"destination was swapped after validation: {name}")
    temp = f".build-identity-{secrets.token_hex(16)}-atomic.tmp"
    _create_temp_at(dir_fd, temp, data, mode)
    try:
        _replace_at(dir_fd, temp, dir_fd, name)
        os.fsync(dir_fd)
    finally:
        _unlink_regular_at(dir_fd, temp)
    committed = _lstat_at(dir_fd, name)
    if committed is None or not stat.S_ISREG(committed.st_mode):
        raise BuildIdentityError(f"atomic destination disappeared after commit: {name}")
    return _identity(committed)


def _journal_payload(
    *,
    txn_id: str,
    state: str,
    before_sha256: str,
    after_sha256: str,
    after_name: str,
    rollback_name: str,
    record: _PinnedDestination,
    record_existed: bool,
    record_before_sha256: str | None,
    record_after_sha256: str,
    record_temp_name: str,
    record_backup_name: str | None,
) -> dict[str, Any]:
    return {
        "record": "BUILD_IDENTITY_TRANSACTION",
        "schema_version": 1,
        "transaction_id": txn_id,
        "state": state,
        "target": REL_TARGET.as_posix(),
        "before_sha256": before_sha256,
        "after_sha256": after_sha256,
        "after_temp": after_name,
        "rollback_temp": rollback_name,
        "receipt_path": str(record.absolute_path),
        "receipt_parent_dev": record.parent_identity[0],
        "receipt_parent_ino": record.parent_identity[1],
        "receipt_existed": record_existed,
        "receipt_before_sha256": record_before_sha256,
        "receipt_after_sha256": record_after_sha256,
        "receipt_temp": record_temp_name,
        "receipt_backup": record_backup_name,
    }


def _write_journal(
    source: _PinnedSource,
    journal: dict[str, Any],
    *,
    expected_sha256: str | None,
) -> str:
    source.assert_directories()
    entry = _lstat_at(source.parent_fd, _JOURNAL_NAME)
    if expected_sha256 is None:
        if entry is not None:
            raise BuildIdentityError("an unresolved build-identity transaction already exists")
        payload = _json_bytes(journal)
        _create_temp_at(source.parent_fd, _JOURNAL_NAME, payload, 0o600)
        os.fsync(source.parent_fd)
        return _sha256(payload)
    else:
        existing = _read_named_at(
            source.parent_fd, _JOURNAL_NAME, limit=_MAX_JOURNAL_BYTES
        )
        if _sha256(existing) != expected_sha256:
            raise BuildIdentityError("build-identity transaction journal was swapped")
    payload = _json_bytes(journal)
    _create_temp_at(source.parent_fd, _JOURNAL_NEXT_NAME, payload, 0o600)
    try:
        _replace_at(
            source.parent_fd,
            _JOURNAL_NEXT_NAME,
            source.parent_fd,
            _JOURNAL_NAME,
        )
        os.fsync(source.parent_fd)
    finally:
        _unlink_regular_at(source.parent_fd, _JOURNAL_NEXT_NAME)
    return _sha256(payload)


def _validated_journal(raw: bytes) -> dict[str, Any]:
    try:
        journal = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise BuildIdentityError(f"invalid build-identity transaction journal: {exc}") from exc
    if not isinstance(journal, dict):
        raise BuildIdentityError("build-identity transaction journal is not an object")
    if journal.get("record") != "BUILD_IDENTITY_TRANSACTION" or journal.get(
        "schema_version"
    ) != 1:
        raise BuildIdentityError("unknown build-identity transaction journal schema")
    txn_id = journal.get("transaction_id")
    if not isinstance(txn_id, str) or not _TXN_ID_RE.fullmatch(txn_id):
        raise BuildIdentityError("invalid build-identity transaction id")
    if journal.get("state") not in {
        "initializing",
        "prepared",
        "target_replaced",
        "receipt_replaced",
        "committed",
    }:
        raise BuildIdentityError("invalid build-identity transaction state")
    if journal.get("target") != REL_TARGET.as_posix():
        raise BuildIdentityError("transaction journal names an unexpected source target")
    for field in (
        "before_sha256",
        "after_sha256",
        "receipt_after_sha256",
    ):
        value = journal.get(field)
        if not isinstance(value, str) or not _SHA256_RE.fullmatch(value):
            raise BuildIdentityError(f"transaction journal has invalid {field}")
    receipt_existed = journal.get("receipt_existed")
    before_receipt = journal.get("receipt_before_sha256")
    if not isinstance(receipt_existed, bool):
        raise BuildIdentityError("transaction journal has invalid receipt_existed")
    if receipt_existed:
        if not isinstance(before_receipt, str) or not _SHA256_RE.fullmatch(before_receipt):
            raise BuildIdentityError("transaction journal has invalid prior receipt digest")
    elif before_receipt is not None:
        raise BuildIdentityError("transaction journal records a digest for an absent receipt")
    expected_names = {
        "after_temp": f".build-identity-{txn_id}-after.tmp",
        "rollback_temp": f".build-identity-{txn_id}-rollback.tmp",
        "receipt_temp": f".build-identity-{txn_id}-receipt.tmp",
    }
    for field, expected in expected_names.items():
        if journal.get(field) != expected:
            raise BuildIdentityError(f"transaction journal has invalid {field}")
    expected_backup = (
        f".build-identity-{txn_id}-receipt-backup.tmp" if receipt_existed else None
    )
    if journal.get("receipt_backup") != expected_backup:
        raise BuildIdentityError("transaction journal has invalid receipt_backup")
    receipt_path = journal.get("receipt_path")
    if not isinstance(receipt_path, str) or not Path(receipt_path).is_absolute():
        raise BuildIdentityError("transaction journal has invalid receipt_path")
    for field in ("receipt_parent_dev", "receipt_parent_ino"):
        if not isinstance(journal.get(field), int) or journal[field] < 0:
            raise BuildIdentityError(f"transaction journal has invalid {field}")
    return journal


def _transaction_names(journal: dict[str, Any]) -> tuple[list[str], list[str]]:
    source_names = [journal["after_temp"], journal["rollback_temp"]]
    record_names = [journal["receipt_temp"]]
    if journal["receipt_backup"] is not None:
        record_names.append(journal["receipt_backup"])
    return source_names, record_names


def _recover_bound_transaction(
    source: _PinnedSource,
    receipt: _PinnedDestination,
    journal: dict[str, Any],
    *,
    force_rollback: bool,
    check_paths: bool,
) -> None:
    """Recover using already pinned directory objects.

    ``check_paths=False`` is reserved for the live-exception path.  It lets us
    restore the exact opened directories even if a concurrent rename detached
    them from their former pathnames.  Restart recovery always re-pins and
    checks the complete path chain.
    """
    if receipt.parent_identity != (
        journal["receipt_parent_dev"],
        journal["receipt_parent_ino"],
    ):
        raise BuildIdentityError("transaction receipt parent identity changed")

    current_target_id, _mode, current_target = source.target_snapshot(
        check_directories=check_paths
    )
    current_target_sha = _sha256(current_target)
    receipt_stat = receipt.stat(check_directories=check_paths)
    current_receipt: bytes | None = None
    if receipt_stat is not None:
        current_receipt = receipt.read(
            _identity(receipt_stat),
            limit=_MAX_RECORD_BACKUP_BYTES,
            check_directories=check_paths,
        )
    current_receipt_sha = _sha256(current_receipt) if current_receipt is not None else None

    committed = journal["state"] == "committed" and not force_rollback
    if committed:
        if current_target_sha != journal["after_sha256"]:
            raise BuildIdentityError("committed transaction target digest is inconsistent")
        if current_receipt_sha != journal["receipt_after_sha256"]:
            raise BuildIdentityError("committed transaction receipt digest is inconsistent")
    else:
        if current_target_sha == journal["after_sha256"]:
            rollback = _read_named_at(source.parent_fd, journal["rollback_temp"])
            if _sha256(rollback) != journal["before_sha256"]:
                raise BuildIdentityError("transaction rollback source digest is invalid")
            source.assert_target(current_target_id, check_directories=check_paths)
            _replace_at(
                source.parent_fd,
                journal["rollback_temp"],
                source.parent_fd,
                source.target_name,
            )
            os.fsync(source.parent_fd)
        elif current_target_sha != journal["before_sha256"]:
            raise BuildIdentityError("transaction source is neither before nor after state")

        if journal["receipt_existed"]:
            if current_receipt_sha == journal["receipt_after_sha256"]:
                backup = _read_named_at(receipt.parent_fd, journal["receipt_backup"])
                if _sha256(backup) != journal["receipt_before_sha256"]:
                    raise BuildIdentityError("transaction receipt backup digest is invalid")
                if receipt_stat is None:
                    raise BuildIdentityError("transaction receipt vanished during rollback")
                receipt.assert_entry(
                    _identity(receipt_stat), check_directories=check_paths
                )
                _replace_at(
                    receipt.parent_fd,
                    journal["receipt_backup"],
                    receipt.parent_fd,
                    receipt.name,
                )
                os.fsync(receipt.parent_fd)
            elif current_receipt_sha != journal["receipt_before_sha256"]:
                raise BuildIdentityError("transaction receipt is neither before nor after state")
        elif current_receipt_sha == journal["receipt_after_sha256"]:
            if receipt_stat is None:
                raise BuildIdentityError("transaction receipt vanished during rollback")
            receipt.assert_entry(_identity(receipt_stat), check_directories=check_paths)
            os.unlink(receipt.name, dir_fd=receipt.parent_fd)
            os.fsync(receipt.parent_fd)
        elif current_receipt is not None:
            raise BuildIdentityError("unexpected receipt blocks transaction rollback")

    source_names, receipt_names = _transaction_names(journal)
    for name in source_names:
        _unlink_regular_at(source.parent_fd, name)
    _unlink_regular_at(source.parent_fd, _JOURNAL_NEXT_NAME)
    for name in receipt_names:
        _unlink_regular_at(receipt.parent_fd, name)
    os.fsync(receipt.parent_fd)
    _unlink_regular_at(source.parent_fd, _JOURNAL_NAME)
    os.fsync(source.parent_fd)


def _recover_transaction(source: _PinnedSource, *, force_rollback: bool) -> None:
    raw = _read_named_at(source.parent_fd, _JOURNAL_NAME, limit=_MAX_JOURNAL_BYTES)
    journal = _validated_journal(raw)
    protected = {_identity_ for _identity_ in (_canonical_target_identity(),) if _identity_}
    with _pin_destination(
        journal["receipt_path"],
        create_parents=False,
        protected_root=source.root_identity,
        protected_targets=protected,
    ) as receipt:
        _recover_bound_transaction(
            source,
            receipt,
            journal,
            force_rollback=force_rollback,
            check_paths=True,
        )


def _recover_if_needed(source: _PinnedSource) -> None:
    entry = _lstat_at(source.parent_fd, _JOURNAL_NAME)
    if entry is None:
        return
    if not stat.S_ISREG(entry.st_mode):
        raise BuildIdentityError("unsafe build-identity transaction journal path")
    _recover_transaction(source, force_rollback=False)


def _cleanup_unjournaled(
    source: _PinnedSource,
    receipt: _PinnedDestination,
    source_names: list[str],
    receipt_names: list[str],
) -> None:
    for name in source_names:
        _unlink_regular_at(source.parent_fd, name)
    for name in receipt_names:
        _unlink_regular_at(receipt.parent_fd, name)


def _commit_identity_and_record(
    *,
    source: _PinnedSource,
    target_identity: FileIdentity,
    before: bytes,
    after: bytes,
    target_mode: int,
    receipt: _PinnedDestination,
    record: dict[str, Any],
) -> None:
    """Journal and commit source + receipt as one recoverable transaction."""
    receipt_stat = receipt.stat()
    receipt_identity = _identity(receipt_stat) if receipt_stat is not None else None
    receipt_before = (
        receipt.read(receipt_identity, limit=_MAX_RECORD_BACKUP_BYTES)
        if receipt_identity is not None
        else None
    )
    receipt_mode = stat.S_IMODE(receipt_stat.st_mode) if receipt_stat is not None else 0o644
    receipt_payload = _json_bytes(record)
    txn_id = secrets.token_hex(16)
    after_name = f".build-identity-{txn_id}-after.tmp"
    rollback_name = f".build-identity-{txn_id}-rollback.tmp"
    receipt_name = f".build-identity-{txn_id}-receipt.tmp"
    backup_name = (
        f".build-identity-{txn_id}-receipt-backup.tmp"
        if receipt_before is not None
        else None
    )
    source_names = [after_name, rollback_name]
    receipt_names = [receipt_name] + ([backup_name] if backup_name else [])
    journal = _journal_payload(
        txn_id=txn_id,
        state="initializing",
        before_sha256=_sha256(before),
        after_sha256=_sha256(after),
        after_name=after_name,
        rollback_name=rollback_name,
        record=receipt,
        record_existed=receipt_before is not None,
        record_before_sha256=_sha256(receipt_before) if receipt_before is not None else None,
        record_after_sha256=_sha256(receipt_payload),
        record_temp_name=receipt_name,
        record_backup_name=backup_name,
    )
    journal_sha: str | None = None
    durable_committed = False
    try:
        source.assert_target(target_identity)
        receipt.assert_entry(receipt_identity)
        journal_sha = _write_journal(source, journal, expected_sha256=None)

        _create_temp_at(source.parent_fd, after_name, after, target_mode)
        _create_temp_at(source.parent_fd, rollback_name, before, target_mode)
        _create_temp_at(receipt.parent_fd, receipt_name, receipt_payload, receipt_mode)
        if backup_name is not None and receipt_before is not None:
            _create_temp_at(receipt.parent_fd, backup_name, receipt_before, receipt_mode)
        os.fsync(source.parent_fd)
        os.fsync(receipt.parent_fd)
        journal["state"] = "prepared"
        source.assert_target(target_identity)
        receipt.assert_entry(receipt_identity)
        journal_sha = _write_journal(source, journal, expected_sha256=journal_sha)

        source.assert_target(target_identity)
        _replace_at(source.parent_fd, after_name, source.parent_fd, source.target_name)
        os.fsync(source.parent_fd)
        _new_target_id, _new_target_mode, new_target = source.target_snapshot()
        if _sha256(new_target) != _sha256(after):
            raise BuildIdentityError("stamped source digest changed during commit")
        journal["state"] = "target_replaced"
        journal_sha = _write_journal(source, journal, expected_sha256=journal_sha)

        receipt.assert_entry(receipt_identity)
        _replace_at(receipt.parent_fd, receipt_name, receipt.parent_fd, receipt.name)
        os.fsync(receipt.parent_fd)
        committed_receipt = receipt.stat()
        if committed_receipt is None or _sha256(
            receipt.read(_identity(committed_receipt), limit=_MAX_RECORD_BACKUP_BYTES)
        ) != _sha256(receipt_payload):
            raise BuildIdentityError("build-identity receipt digest changed during commit")
        journal["state"] = "receipt_replaced"
        journal_sha = _write_journal(source, journal, expected_sha256=journal_sha)

        source.assert_directories()
        receipt.assert_directories()
        journal["state"] = "committed"
        _write_journal(source, journal, expected_sha256=journal_sha)
        durable_committed = True
        _recover_bound_transaction(
            source,
            receipt,
            journal,
            force_rollback=False,
            check_paths=True,
        )
    except BaseException as exc:
        try:
            if (
                _lstat_at(source.parent_fd, _JOURNAL_NAME) is not None
            ):
                _recover_bound_transaction(
                    source,
                    receipt,
                    journal,
                    force_rollback=not durable_committed,
                    check_paths=False,
                )
            else:
                _cleanup_unjournaled(source, receipt, source_names, receipt_names)
        except BaseException as recovery_exc:
            raise BuildIdentityError(
                "CRITICAL: build-identity transaction failed and could not be recovered"
            ) from recovery_exc
        if isinstance(exc, BuildIdentityError):
            raise
        if isinstance(exc, OSError):
            raise BuildIdentityError(
                "build-identity transaction failed; source and receipt were recovered"
            ) from exc
        raise


def _write_verification_record(
    path: str | Path,
    record: dict[str, Any],
    *,
    source: _PinnedSource,
    target_identity: FileIdentity,
) -> None:
    protected = {target_identity}
    canonical = _canonical_target_identity()
    if canonical is not None:
        protected.add(canonical)
    with _pin_destination(
        path,
        create_parents=True,
        protected_root=source.root_identity,
        protected_targets=protected,
    ) as destination:
        entry = destination.stat()
        expected = _identity(entry) if entry is not None else None
        mode = stat.S_IMODE(entry.st_mode) if entry is not None else 0o644
        destination.assert_entry(expected)
        _atomic_write_at(
            destination.parent_fd,
            destination.name,
            _json_bytes(record),
            mode,
            expected=expected,
        )


def embed_build_identity(
    root: str | Path,
    *,
    engine_version: str,
    engine_commit: str,
    artifact_input_lock_sha256: str,
    record_path: str | Path | None = None,
) -> dict[str, Any]:
    """Atomically stamp an explicit production identity into ``root``.

    ``root`` must be a staged or scratch tree.  The checkout containing this
    tool is refused so an accidental invocation cannot stamp committed source.
    """
    version = validate_engine_version(engine_version)
    commit = validate_engine_commit(engine_commit)
    input_lock_sha256 = validate_artifact_input_lock_sha256(
        artifact_input_lock_sha256
    )
    family_id = artifact_family_id_for_lock_sha256(input_lock_sha256)
    with _pin_source(root) as source:
        _recover_if_needed(source)
        target_identity, mode, before = source.target_snapshot()
        if _source_is_tool_checkout(source, target_identity):
            raise BuildIdentityError(
                "refusing to stamp the checkout containing this tool; "
                "pass an explicit staged tree"
            )
        try:
            text = before.decode("utf-8")
        except UnicodeDecodeError as exc:
            raise BuildIdentityError(f"{REL_TARGET} is not UTF-8 source") from exc
        _require_exact_state(text, _SOURCE_VALUES, "unstamped")

        production_values = _production_values(version, commit, input_lock_sha256)
        rewritten = text
        for name, old_value in _SOURCE_VALUES.items():
            old_line = f"{name} = {old_value}"
            new_line = f"{name} = {production_values[name]}"
            rewritten, count = re.subn(
                rf"^{re.escape(old_line)}$", new_line, rewritten, flags=re.MULTILINE
            )
            if count != 1:
                raise BuildIdentityError(
                    f"internal substitution count for {name} was {count}, not 1"
                )
        _require_exact_state(rewritten, production_values, "production")
        before_lines = text.splitlines()
        after_lines = rewritten.splitlines()
        changed = [
            index
            for index, pair in enumerate(zip(before_lines, after_lines, strict=True))
            if pair[0] != pair[1]
        ]
        if len(changed) != 5:
            raise BuildIdentityError(
                f"rewrite blast radius was {len(changed)} lines, expected exactly 5"
            )
        compile(rewritten, str(source.root_path / REL_TARGET), "exec")
        after = rewritten.encode("utf-8")
        record: dict[str, Any] = {
            "record": "BUILD_IDENTITY_EMBED_RECORD",
            "schema_version": _EMBED_RECORD_SCHEMA_VERSION,
            "binding_kind": _ARTIFACT_BINDING_KIND,
            "target": REL_TARGET.as_posix(),
            "before_sha256": _sha256(before),
            "after_sha256": _sha256(after),
            "values": {
                "IS_PRODUCTION_BUILD": True,
                "ENGINE_VERSION": version,
                "ENGINE_COMMIT": commit,
                "ARTIFACT_FAMILY_ID": family_id,
                "ARTIFACT_INPUT_LOCK_SHA256": input_lock_sha256,
            },
        }

        if record_path is None:
            source.assert_target(target_identity)
            temp = f".build-identity-{secrets.token_hex(16)}-source.tmp"
            _create_temp_at(source.parent_fd, temp, after, mode)
            try:
                source.assert_target(target_identity)
                _replace_at(source.parent_fd, temp, source.parent_fd, source.target_name)
                os.fsync(source.parent_fd)
            except OSError as exc:
                raise BuildIdentityError(f"cannot atomically stamp {REL_TARGET}: {exc}") from exc
            finally:
                _unlink_regular_at(source.parent_fd, temp)
            return record

        protected = {target_identity}
        canonical = _canonical_target_identity()
        if canonical is not None:
            protected.add(canonical)
        with _pin_destination(
            record_path,
            create_parents=True,
            protected_root=source.root_identity,
            protected_targets=protected,
        ) as receipt:
            _commit_identity_and_record(
                source=source,
                target_identity=target_identity,
                before=before,
                after=after,
                target_mode=mode,
                receipt=receipt,
                record=record,
            )
        return record


def _pre_freeze_values(engine_version: str, engine_commit: str) -> dict[str, str]:
    return {
        "IS_PRODUCTION_BUILD": "True",
        "ENGINE_VERSION": json.dumps(engine_version),
        "ENGINE_COMMIT": json.dumps(engine_commit),
    }


def embed_pre_freeze_identity(
    root: str | Path,
    *,
    engine_version: str,
    engine_commit: str,
    record_path: str | Path | None = None,
) -> dict[str, Any]:
    """Stamp ONLY the three pre-freeze release sentinels into ``root``.

    D-30 Option A: this is the dedicated PRE-freeze tier. It deliberately
    duplicates :func:`embed_build_identity`'s transaction skeleton instead of
    sharing code with it — the post-freeze five-sentinel path must stay
    byte-unchanged, and a shared helper would couple their blast radii.
    ``ARTIFACT_FAMILY_ID`` / ``ARTIFACT_INPUT_LOCK_SHA256`` keep their dev
    anchors (``""``): the artifact input lock does not exist yet, and the lock
    validator rejects any F0 report that carries those keys.
    """
    version = validate_engine_version(engine_version)
    commit = validate_engine_commit(engine_commit)
    with _pin_source(root) as source:
        _recover_if_needed(source)
        target_identity, mode, before = source.target_snapshot()
        if _source_is_tool_checkout(source, target_identity):
            raise BuildIdentityError(
                "refusing to stamp the checkout containing this tool; "
                "pass an explicit staged tree"
            )
        try:
            text = before.decode("utf-8")
        except UnicodeDecodeError as exc:
            raise BuildIdentityError(f"{REL_TARGET} is not UTF-8 source") from exc
        _require_exact_state(text, _SOURCE_VALUES, "unstamped")

        pre_freeze_values = _pre_freeze_values(version, commit)
        rewritten = text
        for name in _PRE_FREEZE_VALUE_NAMES:
            old_line = f"{name} = {_SOURCE_VALUES[name]}"
            new_line = f"{name} = {pre_freeze_values[name]}"
            rewritten, count = re.subn(
                rf"^{re.escape(old_line)}$", new_line, rewritten, flags=re.MULTILINE
            )
            if count != 1:
                raise BuildIdentityError(
                    f"internal substitution count for {name} was {count}, not 1"
                )
        expected_after_state = dict(pre_freeze_values)
        for name in ("ARTIFACT_FAMILY_ID", "ARTIFACT_INPUT_LOCK_SHA256"):
            expected_after_state[name] = _SOURCE_VALUES[name]
        _require_exact_state(rewritten, expected_after_state, "pre-freeze release")
        before_lines = text.splitlines()
        after_lines = rewritten.splitlines()
        changed = [
            index
            for index, pair in enumerate(zip(before_lines, after_lines, strict=True))
            if pair[0] != pair[1]
        ]
        if len(changed) != 3:
            raise BuildIdentityError(
                f"rewrite blast radius was {len(changed)} lines, expected exactly 3"
            )
        compile(rewritten, str(source.root_path / REL_TARGET), "exec")
        after = rewritten.encode("utf-8")
        record: dict[str, Any] = {
            "record": "BUILD_IDENTITY_EMBED_RECORD",
            "schema_version": _EMBED_RECORD_SCHEMA_VERSION,
            "binding_kind": _PRE_FREEZE_BINDING_KIND,
            "target": REL_TARGET.as_posix(),
            "before_sha256": _sha256(before),
            "after_sha256": _sha256(after),
            "values": {
                "IS_PRODUCTION_BUILD": True,
                "ENGINE_VERSION": version,
                "ENGINE_COMMIT": commit,
            },
        }

        if record_path is None:
            source.assert_target(target_identity)
            temp = f".build-identity-{secrets.token_hex(16)}-source.tmp"
            _create_temp_at(source.parent_fd, temp, after, mode)
            try:
                source.assert_target(target_identity)
                _replace_at(source.parent_fd, temp, source.parent_fd, source.target_name)
                os.fsync(source.parent_fd)
            except OSError as exc:
                raise BuildIdentityError(f"cannot atomically stamp {REL_TARGET}: {exc}") from exc
            finally:
                _unlink_regular_at(source.parent_fd, temp)
            return record

        protected = {target_identity}
        canonical = _canonical_target_identity()
        if canonical is not None:
            protected.add(canonical)
        with _pin_destination(
            record_path,
            create_parents=True,
            protected_root=source.root_identity,
            protected_targets=protected,
        ) as receipt:
            _commit_identity_and_record(
                source=source,
                target_identity=target_identity,
                before=before,
                after=after,
                target_mode=mode,
                receipt=receipt,
                record=record,
            )
        return record


def verify_build_identity(
    root: str | Path,
    *,
    engine_version: str,
    engine_commit: str,
    artifact_input_lock_sha256: str,
    expected_after_sha256: str | None = None,
    record_path: str | Path | None = None,
) -> dict[str, Any]:
    """Verify exact stamped values and, optionally, the embed-record digest."""
    version = validate_engine_version(engine_version)
    commit = validate_engine_commit(engine_commit)
    input_lock_sha256 = validate_artifact_input_lock_sha256(
        artifact_input_lock_sha256
    )
    family_id = artifact_family_id_for_lock_sha256(input_lock_sha256)
    with _pin_source(root) as source:
        _recover_if_needed(source)
        target_identity, _mode, data = source.target_snapshot()
        try:
            text = data.decode("utf-8")
        except UnicodeDecodeError as exc:
            raise BuildIdentityError(f"{REL_TARGET} is not UTF-8 source") from exc
        _require_exact_state(
            text,
            _production_values(version, commit, input_lock_sha256),
            "production",
        )
        digest = _sha256(data)
        if expected_after_sha256 is not None:
            if not _SHA256_RE.fullmatch(expected_after_sha256):
                raise BuildIdentityError(
                    "expected after sha256 must be 64 lowercase hex characters"
                )
            if digest != expected_after_sha256:
                raise BuildIdentityError(
                    f"stamped target sha256 {digest} does not match record "
                    f"{expected_after_sha256}"
                )
        record: dict[str, Any] = {
            "record": "BUILD_IDENTITY_VERIFY_RECORD",
            "schema_version": _EMBED_RECORD_SCHEMA_VERSION,
            "binding_kind": _ARTIFACT_BINDING_KIND,
            "target": REL_TARGET.as_posix(),
            "target_sha256": digest,
            "values": {
                "IS_PRODUCTION_BUILD": True,
                "ENGINE_VERSION": version,
                "ENGINE_COMMIT": commit,
                "ARTIFACT_FAMILY_ID": family_id,
                "ARTIFACT_INPUT_LOCK_SHA256": input_lock_sha256,
            },
            "verdict": "PASS",
        }
        if record_path is not None:
            _write_verification_record(
                record_path,
                record,
                source=source,
                target_identity=target_identity,
            )
        return record


def _read_expectation_record(path: str | Path) -> bytes:
    if not isinstance(path, (str, Path)) or str(path) == "":
        raise BuildIdentityError("expect record path must not be empty")
    with _pin_destination(path, create_parents=False) as record:
        entry = record.stat()
        if entry is None:
            raise BuildIdentityError(f"cannot read build identity record {path}: missing")
        return record.read(_identity(entry), limit=_MAX_JOURNAL_BYTES)


def _expectations_from_record(path: str | Path) -> tuple[str, str, str, str, str]:
    try:
        raw = json.loads(_read_expectation_record(path).decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise BuildIdentityError(f"cannot read build identity record {path}: {exc}") from exc
    if not isinstance(raw, dict) or raw.get("record") != "BUILD_IDENTITY_EMBED_RECORD":
        raise BuildIdentityError("expect record is not a BUILD_IDENTITY_EMBED_RECORD")
    if (
        raw.get("schema_version") != _EMBED_RECORD_SCHEMA_VERSION
        or raw.get("binding_kind") != _ARTIFACT_BINDING_KIND
    ):
        raise BuildIdentityError(
            "expect record is not an exact post-lock production binding"
        )
    values = raw.get("values")
    expected_fields = {
        "IS_PRODUCTION_BUILD",
        "ENGINE_VERSION",
        "ENGINE_COMMIT",
        "ARTIFACT_FAMILY_ID",
        "ARTIFACT_INPUT_LOCK_SHA256",
    }
    if (
        not isinstance(values, dict)
        or set(values) != expected_fields
        or values.get("IS_PRODUCTION_BUILD") is not True
    ):
        raise BuildIdentityError("expect record has invalid production values")
    version = values.get("ENGINE_VERSION")
    commit = values.get("ENGINE_COMMIT")
    input_lock_sha256 = values.get("ARTIFACT_INPUT_LOCK_SHA256")
    family_id = values.get("ARTIFACT_FAMILY_ID")
    digest = raw.get("after_sha256")
    if not (
        isinstance(version, str)
        and isinstance(commit, str)
        and isinstance(input_lock_sha256, str)
        and isinstance(family_id, str)
        and isinstance(digest, str)
    ):
        raise BuildIdentityError(
            "expect record is missing version, commit, lock, family, or after sha256"
        )
    if not _SHA256_RE.fullmatch(digest):
        raise BuildIdentityError("expect record has invalid after sha256")
    lock_digest = validate_artifact_input_lock_sha256(input_lock_sha256)
    expected_family = artifact_family_id_for_lock_sha256(lock_digest)
    if family_id != expected_family:
        raise BuildIdentityError(
            "expect record artifact family does not derive from its input-lock sha256"
        )
    return (
        validate_engine_version(version),
        validate_engine_commit(commit),
        lock_digest,
        expected_family,
        digest,
    )


def _resolve_verify_args(args: argparse.Namespace) -> tuple[str, str, str, str | None]:
    record_values: tuple[str, str, str, str, str] | None = None
    if args.expect_record is not None:
        if args.expect_record == "":
            raise BuildIdentityError("--expect-record must not be empty")
        record_values = _expectations_from_record(args.expect_record)

    version_value = (
        args.engine_version
        if args.engine_version is not None
        else (record_values[0] if record_values else None)
    )
    commit_value = (
        args.engine_commit
        if args.engine_commit is not None
        else (record_values[1] if record_values else None)
    )
    input_lock_value = (
        args.artifact_input_lock_sha256
        if args.artifact_input_lock_sha256 is not None
        else (record_values[2] if record_values else None)
    )
    if version_value is None or commit_value is None or input_lock_value is None:
        raise BuildIdentityError(
            "verify requires --expect-record or --engine-version, --engine-commit, "
            "and --artifact-input-lock-sha256"
        )
    version = validate_engine_version(version_value)
    commit = validate_engine_commit(commit_value)
    input_lock_sha256 = validate_artifact_input_lock_sha256(input_lock_value)
    if record_values and (version, commit, input_lock_sha256) != (
        record_values[0],
        record_values[1],
        record_values[2],
    ):
        raise BuildIdentityError("explicit verify identity disagrees with --expect-record")
    return (
        version,
        commit,
        input_lock_sha256,
        record_values[4] if record_values else None,
    )


def _emit(record: dict[str, Any]) -> None:
    print(json.dumps(record, indent=2, sort_keys=True))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    subparsers = parser.add_subparsers(dest="command", required=True)

    embed = subparsers.add_parser("embed", help="stamp a staged source tree")
    embed.add_argument("--tree", required=True, help="explicit staged/scratch tree root")
    embed.add_argument("--engine-version", required=True)
    embed.add_argument("--engine-commit", required=True, help="explicit full 40-hex commit")
    embed.add_argument(
        "--artifact-input-lock-sha256",
        required=True,
        help="sha256 of the exact canonical ARTIFACT_INPUT_LOCK file bytes",
    )
    embed.add_argument("--record", default=None, help="optional JSON record output path")

    embed_pre_freeze = subparsers.add_parser(
        "embed-pre-freeze",
        help=(
            "stamp ONLY the three pre-freeze release sentinels (D-30 Option A "
            "pinned-release tier; no artifact input lock exists yet)"
        ),
    )
    embed_pre_freeze.add_argument(
        "--tree", required=True, help="explicit staged/scratch tree root"
    )
    embed_pre_freeze.add_argument("--engine-version", required=True)
    embed_pre_freeze.add_argument(
        "--engine-commit", required=True, help="explicit full 40-hex commit"
    )
    embed_pre_freeze.add_argument(
        "--record", default=None, help="optional JSON record output path"
    )

    verify = subparsers.add_parser("verify", help="verify an already stamped tree")
    verify.add_argument("--tree", required=True, help="explicit staged/scratch tree root")
    verify.add_argument("--engine-version", default=None)
    verify.add_argument("--engine-commit", default=None)
    verify.add_argument("--artifact-input-lock-sha256", default=None)
    verify.add_argument("--expect-record", default=None)
    verify.add_argument("--record", default=None, help="optional verification JSON output path")

    args = parser.parse_args(argv)
    try:
        if args.command == "embed":
            result = embed_build_identity(
                args.tree,
                engine_version=args.engine_version,
                engine_commit=args.engine_commit,
                artifact_input_lock_sha256=args.artifact_input_lock_sha256,
                record_path=args.record,
            )
            _emit(result)
        elif args.command == "embed-pre-freeze":
            result = embed_pre_freeze_identity(
                args.tree,
                engine_version=args.engine_version,
                engine_commit=args.engine_commit,
                record_path=args.record,
            )
            _emit(result)
        else:
            version, commit, input_lock_sha256, digest = _resolve_verify_args(args)
            result = verify_build_identity(
                args.tree,
                engine_version=version,
                engine_commit=commit,
                artifact_input_lock_sha256=input_lock_sha256,
                expected_after_sha256=digest,
                record_path=args.record,
            )
            _emit(result)
    except BuildIdentityError as exc:
        print(f"embed_build_identity: ERROR: {exc}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
