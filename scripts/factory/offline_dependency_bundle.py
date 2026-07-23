#!/usr/bin/env python3
"""Fail-closed verification for Phase 3 offline dependency bundles.

The functions in this module are deliberately independent of the candidate
builder.  They perform no network or cloud operations and do not contain any
real release manifest or digest.  The counted candidate builder binds the
returned identities to ``ARTIFACT_INPUT_LOCK`` without duplicating the
archive, tree, or runner-attestation algorithms.

Bundle schema v1 binds both the exact archive bytes and a canonical extracted
tree.  Only plain tar and gzip-compressed tar archives are supported by the
Python standard library path.  Zstandard (and every other compression format)
is rejected rather than conditionally depending on an ambient executable or
third-party module.
"""

from __future__ import annotations

import gzip
import hashlib
import json
import os
import re
import shutil
import stat
import tarfile
import tempfile
import unicodedata
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, fields
from pathlib import Path, PurePosixPath, PureWindowsPath
from typing import IO, Any, BinaryIO, NoReturn, cast

SCHEMA_VERSION = 1
TREE_HASH_ALGORITHM = "metricguard-bounded-tree-v1"
_TREE_HASH_DOMAIN = (TREE_HASH_ALGORITHM + "\x00").encode("ascii")

SUPPORTED_CONSUMERS = frozenset(
    {
        "go-modcache",
        "csharp-nuget-feed",
        "java-maven-repository",
        "typescript-node-modules",
    }
)
SUPPORTED_PLATFORM_TOKENS = frozenset(
    {
        "linux/amd64",
        "linux/arm64",
        "darwin/arm64",
        "darwin/amd64",
    }
)

_SHA256_RE = re.compile(r"^[0-9a-f]{64}$")
_SAFE_TOKEN_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:+@-]{0,127}$")
_PROVENANCE_KEY_RE = re.compile(r"^[a-z][a-z0-9_]{0,63}$")
_MODE_RE = re.compile(r"^0(?:644|755)$")
_AMI_RE = re.compile(r"^ami-[0-9a-f]{8,17}$")
_AWS_ACCOUNT_RE = re.compile(r"^[0-9]{12}$")
_AWS_REGION_RE = re.compile(r"^[a-z]{2,8}(?:-[a-z0-9]+){1,3}-[1-9][0-9]*$")

_MANIFEST_KEYS = frozenset(
    {
        "schema_version",
        "name",
        "consumer",
        "platforms",
        "archive_relpath",
        "archive_sha256",
        "archive_size",
        "tree_sha256",
        "tree_file_count",
        "tree_size",
        "entries",
        "provenance",
    }
)
_ENTRY_KEYS = frozenset({"path", "mode", "size", "sha256"})
_TREE_IDENTITY_KEYS = frozenset({"name", "tree_sha256", "tree_file_count", "tree_size"})
_BUNDLE_IDENTITY_KEYS = frozenset(
    {
        "name",
        "archive_sha256",
        "archive_size",
        "tree_sha256",
        "tree_file_count",
        "tree_size",
    }
)
_IMAGE_KEYS = frozenset(
    {"kind", "image_id", "owner_account_id", "region", "recipe_sha256"}
)
_ATTESTATION_KEYS = frozenset(
    {
        "schema_version",
        "builder_id",
        "replica",
        "allowed_targets",
        "platform",
        "image",
        "egress_policy_sha256",
        "toolchain_trees",
        "wheelhouse",
        "fixture_bundle",
        "dependency_bundles",
    }
)

_GZIP_MAGIC = b"\x1f\x8b"
_ZSTD_MAGIC = b"\x28\xb5\x2f\xfd"
_TAR_BLOCK_SIZE = 512


class OfflineBundleError(ValueError):
    """Raised when an offline bundle or runner attestation cannot be proven."""


def _fail(message: str) -> NoReturn:
    raise OfflineBundleError(message)


@dataclass(frozen=True, slots=True)
class BundleLimits:
    """Explicit resource limits for untrusted manifests, archives, and trees."""

    # Must stay coherent with max_entries: a manifest carries one entry per
    # tree file (~150-250 B each), so 2 MiB silently capped bundles at ~12k
    # files while max_entries allows 200k — the union go-modcache manifest
    # (17,820 files, 3.9 MB) was committed but unloadable by this very
    # module until the bound was widened (2026-07-23).
    max_manifest_bytes: int = 64 * 1024 * 1024
    max_attestation_bytes: int = 2 * 1024 * 1024
    max_archive_bytes: int = 4 * 1024 * 1024 * 1024
    max_uncompressed_tar_bytes: int = 9 * 1024 * 1024 * 1024
    max_tree_bytes: int = 8 * 1024 * 1024 * 1024
    max_file_bytes: int = 2 * 1024 * 1024 * 1024
    max_entries: int = 200_000
    max_tar_members: int = 300_000
    max_tree_directories: int = 100_000
    max_path_bytes: int = 1024
    max_component_bytes: int = 255
    max_platforms: int = 32
    max_provenance_fields: int = 32
    max_toolchain_trees: int = 128
    max_dependency_bundles: int = 128
    max_tar_read_request: int = 2 * 1024 * 1024
    read_chunk_size: int = 1024 * 1024

    def __post_init__(self) -> None:
        for definition in fields(self):
            value = getattr(self, definition.name)
            if isinstance(value, bool) or not isinstance(value, int) or value <= 0:
                raise ValueError(f"{definition.name} must be a positive integer")
        if self.max_file_bytes > self.max_tree_bytes:
            raise ValueError("max_file_bytes must not exceed max_tree_bytes")
        if self.max_entries > self.max_tar_members:
            raise ValueError("max_entries must not exceed max_tar_members")
        if self.read_chunk_size > self.max_tar_read_request:
            raise ValueError("read_chunk_size must not exceed max_tar_read_request")


DEFAULT_LIMITS = BundleLimits()


@dataclass(frozen=True, slots=True)
class TreeEntry:
    """One canonical regular-file identity in a verified tree."""

    path: str
    mode: str
    size: int
    sha256: str

    def as_dict(self) -> dict[str, Any]:
        return {
            "path": self.path,
            "mode": self.mode,
            "size": self.size,
            "sha256": self.sha256,
        }


@dataclass(frozen=True, slots=True)
class TreeIdentity:
    """Canonical tree identity produced by :func:`compute_tree_identity`."""

    tree_sha256: str
    tree_file_count: int
    tree_size: int
    entries: tuple[TreeEntry, ...]

    def as_dict(self, *, include_entries: bool = True) -> dict[str, Any]:
        result: dict[str, Any] = {
            "tree_sha256": self.tree_sha256,
            "tree_file_count": self.tree_file_count,
            "tree_size": self.tree_size,
        }
        if include_entries:
            result["entries"] = [entry.as_dict() for entry in self.entries]
        return result


@dataclass(frozen=True, slots=True)
class BundleManifest:
    """Validated canonical schema-v1 bundle manifest."""

    name: str
    consumer: str
    platforms: tuple[str, ...]
    archive_relpath: str
    archive_sha256: str
    archive_size: int
    tree_sha256: str
    tree_file_count: int
    tree_size: int
    entries: tuple[TreeEntry, ...]
    provenance: tuple[tuple[str, str], ...]

    def as_dict(self) -> dict[str, Any]:
        return {
            "schema_version": SCHEMA_VERSION,
            "name": self.name,
            "consumer": self.consumer,
            "platforms": list(self.platforms),
            "archive_relpath": self.archive_relpath,
            "archive_sha256": self.archive_sha256,
            "archive_size": self.archive_size,
            "tree_sha256": self.tree_sha256,
            "tree_file_count": self.tree_file_count,
            "tree_size": self.tree_size,
            "entries": [entry.as_dict() for entry in self.entries],
            "provenance": dict(self.provenance),
        }

    @property
    def tree_identity(self) -> TreeIdentity:
        return TreeIdentity(
            tree_sha256=self.tree_sha256,
            tree_file_count=self.tree_file_count,
            tree_size=self.tree_size,
            entries=self.entries,
        )


@dataclass(frozen=True, slots=True)
class BundleIdentity:
    """Archive and extracted-tree projection embedded in runner attestations."""

    name: str
    archive_sha256: str
    archive_size: int
    tree_sha256: str
    tree_file_count: int
    tree_size: int

    def as_dict(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "archive_sha256": self.archive_sha256,
            "archive_size": self.archive_size,
            "tree_sha256": self.tree_sha256,
            "tree_file_count": self.tree_file_count,
            "tree_size": self.tree_size,
        }


@dataclass(frozen=True, slots=True)
class NamedTreeIdentity:
    """Named toolchain tree projection embedded in runner attestations."""

    name: str
    tree_sha256: str
    tree_file_count: int
    tree_size: int

    def as_dict(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "tree_sha256": self.tree_sha256,
            "tree_file_count": self.tree_file_count,
            "tree_size": self.tree_size,
        }


@dataclass(frozen=True, slots=True)
class PlatformIdentity:
    """Exact canonical counted-runner OS/architecture token."""

    token: str


@dataclass(frozen=True, slots=True)
class ImageIdentity:
    """Exact AWS AMI identity plus the recipe digest that produced it."""

    kind: str
    image_id: str
    owner_account_id: str
    region: str
    recipe_sha256: str

    def as_dict(self) -> dict[str, str]:
        return {
            "kind": self.kind,
            "image_id": self.image_id,
            "owner_account_id": self.owner_account_id,
            "region": self.region,
            "recipe_sha256": self.recipe_sha256,
        }


@dataclass(frozen=True, slots=True)
class RunnerAttestation:
    """Strict canonical runner-attestation projection.

    ``runner_image_id`` is deliberately derived from, and absent from, the JSON
    record.  Including it in the record would create a self-referential digest.
    """

    builder_id: str
    replica: str
    allowed_targets: tuple[str, ...]
    platform: PlatformIdentity
    image: ImageIdentity
    egress_policy_sha256: str
    toolchain_trees: tuple[NamedTreeIdentity, ...]
    wheelhouse: BundleIdentity
    fixture_bundle: BundleIdentity
    dependency_bundles: tuple[BundleIdentity, ...]

    def as_dict(self) -> dict[str, Any]:
        return {
            "schema_version": SCHEMA_VERSION,
            "builder_id": self.builder_id,
            "replica": self.replica,
            "allowed_targets": list(self.allowed_targets),
            "platform": self.platform.token,
            "image": self.image.as_dict(),
            "egress_policy_sha256": self.egress_policy_sha256,
            "toolchain_trees": [identity.as_dict() for identity in self.toolchain_trees],
            "wheelhouse": self.wheelhouse.as_dict(),
            "fixture_bundle": self.fixture_bundle.as_dict(),
            "dependency_bundles": [identity.as_dict() for identity in self.dependency_bundles],
        }

    @property
    def runner_image_id(self) -> str:
        return compute_runner_image_id(self)


@dataclass(frozen=True, slots=True)
class VerifiedBundle:
    """A verified manifest, stable archive identity, and private extracted tree."""

    manifest: BundleManifest
    extraction_root: Path
    tree_identity: TreeIdentity


def canonical_json_bytes(value: object) -> bytes:
    """Return the repository's deterministic canonical JSON representation."""

    try:
        encoded = json.dumps(
            value,
            sort_keys=True,
            indent=2,
            ensure_ascii=False,
            allow_nan=False,
        )
    except (TypeError, ValueError) as exc:
        _fail(f"value is not canonical JSON data: {exc}")
    return (encoded + "\n").encode("utf-8")


def _strict_object(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for key, value in pairs:
        if key in result:
            _fail(f"duplicate JSON key {key!r}")
        result[key] = value
    return result


def _reject_json_constant(value: str) -> NoReturn:
    _fail(f"non-standard JSON constant {value!r}")


def _stat_identity(value: os.stat_result) -> tuple[int, int, int, int, int, int, int]:
    return (
        value.st_dev,
        value.st_ino,
        value.st_mode,
        value.st_nlink,
        value.st_size,
        value.st_mtime_ns,
        value.st_ctime_ns,
    )


def _directory_identity(value: os.stat_result) -> tuple[int, int, int, int, int, int, int]:
    return _stat_identity(value)


def _directory_binding_identity(value: os.stat_result) -> tuple[int, int, int]:
    """Return directory identity fields unaffected by creating one child."""

    return (value.st_dev, value.st_ino, value.st_mode)


def _directory_inode_identity(value: os.stat_result) -> tuple[int, int, int]:
    """Return identity fields stable across child creation and permission sealing."""

    return (value.st_dev, value.st_ino, stat.S_IFMT(value.st_mode))


def _node_binding_identity(value: os.stat_result) -> tuple[int, int, int, int, int]:
    """Return inode fields that remain stable across a permission seal."""

    return (
        value.st_dev,
        value.st_ino,
        stat.S_IFMT(value.st_mode),
        value.st_nlink,
        value.st_size,
    )


def _require_custody(
    value: os.stat_result,
    *,
    label: str,
    expected_owner_uid: int | None,
    require_nonwritable: bool,
) -> None:
    """Enforce immutable private custody for an archive path component."""

    _require_expected_owner(value, label=label, expected_owner_uid=expected_owner_uid)
    if value.st_mode & 0o022:
        _fail(f"{label} must not be group- or world-writable")
    if require_nonwritable and value.st_mode & 0o222:
        _fail(f"{label} must be non-writable")


def _require_expected_owner(
    value: os.stat_result,
    *,
    label: str,
    expected_owner_uid: int | None,
) -> None:
    """Require one owner UID when the caller binds protected local custody."""

    if expected_owner_uid is not None:
        owner_uid = getattr(value, "st_uid", None)
        if owner_uid is None:
            _fail(f"{label} owner UID cannot be proven on this platform")
        if owner_uid != expected_owner_uid:
            _fail(
                f"{label} owner UID {owner_uid} does not match expected "
                f"{expected_owner_uid}"
            )


def _nofollow_flag() -> int:
    value = getattr(os, "O_NOFOLLOW", None)
    if value is None:
        _fail("O_NOFOLLOW is required to prove offline bundle file identity")
    return int(value)


def _require_regular_single_link(value: os.stat_result, *, label: str) -> None:
    if not stat.S_ISREG(value.st_mode):
        _fail(f"{label} must be a regular non-symlink file")
    if value.st_nlink != 1:
        _fail(f"{label} must have exactly one hard link")


def _read_bound_bytes(path: Path, *, maximum: int, label: str) -> bytes:
    """Read a bounded, single-link file through one stable no-follow descriptor."""

    try:
        before = path.lstat()
    except OSError as exc:
        _fail(f"cannot inspect {label} {path}: {exc}")
    _require_regular_single_link(before, label=label)
    if before.st_size > maximum:
        _fail(f"{label} exceeds the {maximum}-byte limit")
    try:
        descriptor = os.open(
            path,
            os.O_RDONLY | getattr(os, "O_CLOEXEC", 0) | _nofollow_flag(),
        )
    except OSError as exc:
        _fail(f"cannot open {label} {path} without following links: {exc}")
    try:
        opened = os.fstat(descriptor)
        _require_regular_single_link(opened, label=label)
        if _stat_identity(opened) != _stat_identity(before):
            _fail(f"{label} changed while it was opened")
        data = bytearray()
        while True:
            chunk = os.read(descriptor, min(1024 * 1024, maximum + 1 - len(data)))
            if not chunk:
                break
            data.extend(chunk)
            if len(data) > maximum:
                _fail(f"{label} exceeds the {maximum}-byte limit")
        after = os.fstat(descriptor)
        if _stat_identity(after) != _stat_identity(opened) or len(data) != opened.st_size:
            _fail(f"{label} changed while it was read")
    except OSError as exc:
        _fail(f"cannot read stable {label} {path}: {exc}")
    finally:
        os.close(descriptor)
    try:
        final = path.lstat()
    except OSError as exc:
        _fail(f"{label} path changed after it was read: {exc}")
    if _stat_identity(final) != _stat_identity(opened):
        _fail(f"{label} path no longer identifies the bytes that were read")
    return bytes(data)


def _load_canonical_json(path: Path, *, maximum: int, label: str) -> dict[str, Any]:
    raw = _read_bound_bytes(path, maximum=maximum, label=label)
    try:
        value = json.loads(
            raw,
            object_pairs_hook=_strict_object,
            parse_constant=_reject_json_constant,
        )
    except OfflineBundleError:
        raise
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        _fail(f"{label} is not strict JSON: {exc}")
    if not isinstance(value, dict):
        _fail(f"{label} root must be a JSON object")
    if raw != canonical_json_bytes(value):
        _fail(f"{label} bytes are not canonical sorted, indented JSON with one final newline")
    return value


def _exact_keys(value: Any, expected: frozenset[str], *, context: str) -> dict[str, Any]:
    if not isinstance(value, Mapping):
        _fail(f"{context} must be a JSON object")
    if any(not isinstance(key, str) for key in value):
        _fail(f"{context} contains a non-string JSON object key")
    actual = set(value)
    if actual != expected:
        _fail(
            f"{context} has invalid keys "
            f"(missing={sorted(expected - actual)}, extra={sorted(actual - expected)})"
        )
    return dict(value)


def _bounded_int(value: Any, *, minimum: int, maximum: int, context: str) -> int:
    if (
        isinstance(value, bool)
        or not isinstance(value, int)
        or value < minimum
        or value > maximum
    ):
        _fail(f"{context} must be an integer in [{minimum}, {maximum}]")
    return value


def _sha256(value: Any, *, context: str) -> str:
    if not isinstance(value, str) or not _SHA256_RE.fullmatch(value):
        _fail(f"{context} must be exactly 64 lowercase hexadecimal characters")
    return value


def _safe_token(value: Any, *, context: str) -> str:
    if not isinstance(value, str) or not _SAFE_TOKEN_RE.fullmatch(value):
        _fail(f"{context} must be a canonical safe identifier")
    return value


def _safe_text(value: Any, *, context: str, maximum: int = 2048) -> str:
    if not isinstance(value, str):
        _fail(f"{context} must be bounded, trimmed NFC text without control characters")
    try:
        encoded = value.encode("utf-8")
    except UnicodeEncodeError as exc:
        _fail(f"{context} is not valid UTF-8 text: {exc}")
    if (
        not value
        or value != value.strip()
        or len(encoded) > maximum
        or unicodedata.normalize("NFC", value) != value
        or any(ord(character) < 32 or ord(character) == 127 for character in value)
    ):
        _fail(f"{context} must be bounded, trimmed NFC text without control characters")
    return value


def _safe_relpath(value: Any, *, context: str, limits: BundleLimits) -> str:
    if not isinstance(value, str) or not value or "\\" in value:
        _fail(f"{context} must be a nonempty POSIX relative path")
    if unicodedata.normalize("NFC", value) != value:
        _fail(f"{context} must use NFC Unicode normalization")
    if any(ord(character) < 32 or ord(character) == 127 for character in value):
        _fail(f"{context} contains a control character")
    try:
        encoded = value.encode("utf-8")
    except UnicodeEncodeError as exc:
        _fail(f"{context} is not valid UTF-8 text: {exc}")
    if len(encoded) > limits.max_path_bytes:
        _fail(f"{context} exceeds the {limits.max_path_bytes}-byte path limit")
    pure = PurePosixPath(value)
    if pure.is_absolute() or PureWindowsPath(value).drive or value != pure.as_posix():
        _fail(f"{context} must be a normalized POSIX relative path")
    if any(part in {"", ".", ".."} for part in pure.parts):
        _fail(f"{context} contains a forbidden path component")
    for part in pure.parts:
        if len(part.encode("utf-8")) > limits.max_component_bytes:
            _fail(
                f"{context} contains a component exceeding "
                f"{limits.max_component_bytes} bytes"
            )
    return value


def _canonical_mode(value: Any, *, context: str) -> str:
    if not isinstance(value, str) or not _MODE_RE.fullmatch(value):
        _fail(f"{context} must be one of '0644' or '0755'")
    return value


def compute_tree_sha256(entries: Sequence[TreeEntry]) -> str:
    """Hash a canonical entry list with the versioned schema-v1 tree algorithm."""

    payload = {
        "entries": [
            {
                "type": "file",
                **entry.as_dict(),
            }
            for entry in entries
        ]
    }
    return hashlib.sha256(_TREE_HASH_DOMAIN + canonical_json_bytes(payload)).hexdigest()


def _validated_entries(value: Any, *, limits: BundleLimits, context: str) -> TreeIdentity:
    if not isinstance(value, list) or not value:
        _fail(f"{context} must be a nonempty list")
    if len(value) > limits.max_entries:
        _fail(f"{context} exceeds the {limits.max_entries}-entry limit")
    entries: list[TreeEntry] = []
    paths: list[str] = []
    total_size = 0
    for index, raw_entry in enumerate(value):
        entry_context = f"{context}[{index}]"
        obj = _exact_keys(raw_entry, _ENTRY_KEYS, context=entry_context)
        path = _safe_relpath(obj["path"], context=f"{entry_context}.path", limits=limits)
        size = _bounded_int(
            obj["size"],
            minimum=0,
            maximum=limits.max_file_bytes,
            context=f"{entry_context}.size",
        )
        total_size += size
        if total_size > limits.max_tree_bytes:
            _fail(f"{context} exceeds the {limits.max_tree_bytes}-byte tree limit")
        entries.append(
            TreeEntry(
                path=path,
                mode=_canonical_mode(obj["mode"], context=f"{entry_context}.mode"),
                size=size,
                sha256=_sha256(obj["sha256"], context=f"{entry_context}.sha256"),
            )
        )
        paths.append(path)
    if paths != sorted(paths) or len(paths) != len(set(paths)):
        _fail(f"{context} paths must be unique and canonically sorted")
    file_paths = set(paths)
    implied_directories: set[str] = set()
    for path in paths:
        parts = PurePosixPath(path).parts
        for index in range(1, len(parts)):
            ancestor = PurePosixPath(*parts[:index]).as_posix()
            if ancestor in file_paths:
                _fail(f"{context} contains file/directory prefix collision {ancestor!r}")
            if ancestor not in implied_directories:
                implied_directories.add(ancestor)
                if 1 + len(implied_directories) > limits.max_tree_directories:
                    _fail(
                        f"{context} implies more than the "
                        f"{limits.max_tree_directories}-directory limit including the tree root"
                    )
    frozen_entries = tuple(entries)
    return TreeIdentity(
        tree_sha256=compute_tree_sha256(frozen_entries),
        tree_file_count=len(frozen_entries),
        tree_size=total_size,
        entries=frozen_entries,
    )


def _validated_provenance(
    value: Any,
    *,
    limits: BundleLimits,
    context: str,
) -> tuple[tuple[str, str], ...]:
    if not isinstance(value, Mapping) or not value:
        _fail(f"{context} must be a nonempty JSON object")
    if len(value) > limits.max_provenance_fields:
        _fail(f"{context} exceeds the {limits.max_provenance_fields}-field limit")
    if any(not isinstance(key, str) for key in value):
        _fail(f"{context} contains a non-string JSON object key")
    result: list[tuple[str, str]] = []
    for key in sorted(value):
        if not isinstance(key, str) or not _PROVENANCE_KEY_RE.fullmatch(key):
            _fail(f"{context} key {key!r} is not a canonical lowercase identifier")
        result.append((key, _safe_text(value[key], context=f"{context}.{key}")))
    provenance = dict(result)
    source_lock_fields = {"source_lock_path", "source_lock_sha256"}
    present_source_lock_fields = source_lock_fields & provenance.keys()
    if present_source_lock_fields and present_source_lock_fields != source_lock_fields:
        _fail(
            f"{context} must provide source_lock_path and source_lock_sha256 together"
        )
    if present_source_lock_fields:
        _safe_relpath(
            provenance["source_lock_path"],
            context=f"{context}.source_lock_path",
            limits=limits,
        )
        _sha256(
            provenance["source_lock_sha256"],
            context=f"{context}.source_lock_sha256",
        )
    return tuple(result)


def validate_bundle_manifest(
    value: Mapping[str, Any] | dict[str, Any],
    *,
    limits: BundleLimits = DEFAULT_LIMITS,
) -> BundleManifest:
    """Validate an in-memory strict schema-v1 bundle manifest."""

    obj = _exact_keys(value, _MANIFEST_KEYS, context="bundle manifest")
    if obj["schema_version"] != SCHEMA_VERSION or isinstance(obj["schema_version"], bool):
        _fail(f"bundle manifest schema_version must be exactly {SCHEMA_VERSION}")
    platforms_value = obj["platforms"]
    if not isinstance(platforms_value, list) or not platforms_value:
        _fail("bundle manifest.platforms must be a nonempty list")
    if len(platforms_value) > limits.max_platforms:
        _fail(f"bundle manifest.platforms exceeds the {limits.max_platforms}-item limit")
    platforms = tuple(
        _platform_token(item, context=f"bundle manifest.platforms[{index}]").token
        for index, item in enumerate(platforms_value)
    )
    if list(platforms) != sorted(platforms) or len(platforms) != len(set(platforms)):
        _fail("bundle manifest.platforms must be unique and canonically sorted")

    tree = _validated_entries(obj["entries"], limits=limits, context="bundle manifest.entries")
    archive_size = _bounded_int(
        obj["archive_size"],
        minimum=1,
        maximum=limits.max_archive_bytes,
        context="bundle manifest.archive_size",
    )
    declared_count = _bounded_int(
        obj["tree_file_count"],
        minimum=1,
        maximum=limits.max_entries,
        context="bundle manifest.tree_file_count",
    )
    declared_size = _bounded_int(
        obj["tree_size"],
        minimum=0,
        maximum=limits.max_tree_bytes,
        context="bundle manifest.tree_size",
    )
    declared_tree_sha256 = _sha256(
        obj["tree_sha256"], context="bundle manifest.tree_sha256"
    )
    if declared_count != tree.tree_file_count:
        _fail("bundle manifest.tree_file_count does not match entries")
    if declared_size != tree.tree_size:
        _fail("bundle manifest.tree_size does not match entries")
    if declared_tree_sha256 != tree.tree_sha256:
        _fail(
            "bundle manifest.tree_sha256 does not use the canonical "
            f"{TREE_HASH_ALGORITHM} entry algorithm"
        )

    consumer = _safe_token(obj["consumer"], context="bundle manifest.consumer")
    if consumer not in SUPPORTED_CONSUMERS:
        _fail(
            "bundle manifest.consumer must be one of "
            f"{sorted(SUPPORTED_CONSUMERS)}"
        )
    return BundleManifest(
        name=_safe_token(obj["name"], context="bundle manifest.name"),
        consumer=consumer,
        platforms=platforms,
        archive_relpath=_safe_relpath(
            obj["archive_relpath"],
            context="bundle manifest.archive_relpath",
            limits=limits,
        ),
        archive_sha256=_sha256(
            obj["archive_sha256"], context="bundle manifest.archive_sha256"
        ),
        archive_size=archive_size,
        tree_sha256=declared_tree_sha256,
        tree_file_count=declared_count,
        tree_size=declared_size,
        entries=tree.entries,
        provenance=_validated_provenance(
            obj["provenance"], limits=limits, context="bundle manifest.provenance"
        ),
    )


def load_bundle_manifest(
    path: Path,
    *,
    limits: BundleLimits = DEFAULT_LIMITS,
) -> BundleManifest:
    """Load a descriptor-bound canonical schema-v1 bundle manifest."""

    value = _load_canonical_json(
        path,
        maximum=limits.max_manifest_bytes,
        label="offline dependency bundle manifest",
    )
    manifest = validate_bundle_manifest(value, limits=limits)
    if canonical_json_bytes(manifest.as_dict()) != canonical_json_bytes(value):
        _fail("offline dependency bundle manifest is not in canonical schema-v1 form")
    return manifest


def _open_directory_path(path: Path) -> tuple[int, Path]:
    """Open an absolute directory one component at a time without link traversal."""

    absolute = Path(os.path.abspath(os.fspath(path)))
    flags = os.O_RDONLY | getattr(os, "O_DIRECTORY", 0) | getattr(os, "O_CLOEXEC", 0)
    nofollow = _nofollow_flag()
    try:
        descriptor = os.open(absolute.anchor or os.sep, flags)
    except OSError as exc:
        _fail(f"cannot open filesystem root for {absolute}: {exc}")
    try:
        for part in absolute.parts[1:]:
            before = os.stat(part, dir_fd=descriptor, follow_symlinks=False)
            if not stat.S_ISDIR(before.st_mode) or stat.S_ISLNK(before.st_mode):
                _fail(f"directory path contains a link or non-directory: {absolute}")
            child = os.open(part, flags | nofollow, dir_fd=descriptor)
            opened = os.fstat(child)
            if _directory_binding_identity(opened) != _directory_binding_identity(before):
                os.close(child)
                _fail(f"directory changed while it was opened: {absolute}")
            os.close(descriptor)
            descriptor = child
    except OfflineBundleError:
        os.close(descriptor)
        raise
    except OSError as exc:
        os.close(descriptor)
        _fail(f"cannot open directory without following links {absolute}: {exc}")
    return descriptor, absolute


def _mode_from_stat(mode: int) -> str:
    return "0755" if mode & 0o111 else "0644"


def _hash_regular_at(
    parent_fd: int,
    name: str,
    *,
    before: os.stat_result,
    relpath: str,
    limits: BundleLimits,
    require_nonwritable: bool,
    expected_owner_uid: int | None,
) -> TreeEntry:
    _require_regular_single_link(before, label=f"tree file {relpath}")
    _require_expected_owner(
        before,
        label=f"tree file {relpath}",
        expected_owner_uid=expected_owner_uid,
    )
    if require_nonwritable and before.st_mode & 0o222:
        _fail(f"tree file {relpath!r} is writable but a read-only tree was required")
    if before.st_size > limits.max_file_bytes:
        _fail(f"tree file {relpath!r} exceeds the {limits.max_file_bytes}-byte file limit")
    try:
        descriptor = os.open(
            name,
            os.O_RDONLY | getattr(os, "O_CLOEXEC", 0) | _nofollow_flag(),
            dir_fd=parent_fd,
        )
    except OSError as exc:
        _fail(f"cannot open tree file {relpath!r} without following links: {exc}")
    try:
        opened = os.fstat(descriptor)
        _require_regular_single_link(opened, label=f"tree file {relpath}")
        _require_expected_owner(
            opened,
            label=f"tree file {relpath}",
            expected_owner_uid=expected_owner_uid,
        )
        if require_nonwritable and opened.st_mode & 0o222:
            _fail(f"tree file {relpath!r} became writable while it was opened")
        if _stat_identity(opened) != _stat_identity(before):
            _fail(f"tree file {relpath!r} changed while it was opened")
        digest = hashlib.sha256()
        observed = 0
        while True:
            chunk = os.read(descriptor, limits.read_chunk_size)
            if not chunk:
                break
            observed += len(chunk)
            if observed > limits.max_file_bytes:
                _fail(f"tree file {relpath!r} exceeded the file limit while hashing")
            digest.update(chunk)
        after = os.fstat(descriptor)
        path_after = os.stat(name, dir_fd=parent_fd, follow_symlinks=False)
        if (
            observed != opened.st_size
            or _stat_identity(after) != _stat_identity(opened)
            or _stat_identity(path_after) != _stat_identity(opened)
        ):
            _fail(f"tree file {relpath!r} changed while it was hashed")
        return TreeEntry(
            path=relpath,
            mode=_mode_from_stat(opened.st_mode),
            size=observed,
            sha256=digest.hexdigest(),
        )
    except OSError as exc:
        _fail(f"cannot hash stable tree file {relpath!r}: {exc}")
    finally:
        os.close(descriptor)


@dataclass(slots=True)
class _TreeWalkState:
    entries: list[TreeEntry]
    inodes: set[tuple[int, int]]
    file_snapshots: dict[str, tuple[int, int, int, int, int, int, int]]
    directory_snapshots: dict[str, tuple[int, int, int, int, int, int, int]]
    total_size: int = 0
    directory_count: int = 1


def _walk_tree_fd(
    directory_fd: int,
    *,
    prefix: PurePosixPath,
    limits: BundleLimits,
    state: _TreeWalkState,
    require_nonwritable: bool,
    expected_owner_uid: int | None,
) -> None:
    try:
        with os.scandir(directory_fd) as iterator:
            names: list[str] = []
            maximum_nodes = limits.max_entries + limits.max_tree_directories
            for directory_entry in iterator:
                names.append(directory_entry.name)
                if len(names) > maximum_nodes:
                    _fail(
                        "one tree directory exceeds the combined bounded node limit "
                        f"{maximum_nodes}"
                    )
            names.sort()
    except OSError as exc:
        _fail(f"cannot enumerate tree directory {prefix.as_posix()!r}: {exc}")
    for name in names:
        relpath = (prefix / name).as_posix() if prefix.parts else name
        _safe_relpath(relpath, context="tree entry path", limits=limits)
        try:
            before = os.stat(name, dir_fd=directory_fd, follow_symlinks=False)
        except OSError as exc:
            _fail(f"cannot inspect tree entry {relpath!r}: {exc}")
        if stat.S_ISLNK(before.st_mode):
            _fail(f"tree contains a symbolic link: {relpath}")
        if stat.S_ISDIR(before.st_mode):
            _require_expected_owner(
                before,
                label=f"tree directory {relpath}",
                expected_owner_uid=expected_owner_uid,
            )
            if require_nonwritable and before.st_mode & 0o222:
                _fail(
                    f"tree directory {relpath!r} is writable but a read-only tree was required"
                )
            state.directory_count += 1
            if state.directory_count > limits.max_tree_directories:
                _fail(
                    "tree exceeds the "
                    f"{limits.max_tree_directories}-directory limit"
                )
            flags = (
                os.O_RDONLY
                | getattr(os, "O_DIRECTORY", 0)
                | getattr(os, "O_CLOEXEC", 0)
                | _nofollow_flag()
            )
            try:
                child_fd = os.open(name, flags, dir_fd=directory_fd)
            except OSError as exc:
                _fail(f"cannot open tree directory {relpath!r} safely: {exc}")
            try:
                opened = os.fstat(child_fd)
                _require_expected_owner(
                    opened,
                    label=f"tree directory {relpath}",
                    expected_owner_uid=expected_owner_uid,
                )
                if _directory_identity(opened) != _directory_identity(before):
                    _fail(f"tree directory {relpath!r} changed while it was opened")
                _walk_tree_fd(
                    child_fd,
                    prefix=PurePosixPath(relpath),
                    limits=limits,
                    state=state,
                    require_nonwritable=require_nonwritable,
                    expected_owner_uid=expected_owner_uid,
                )
                after = os.fstat(child_fd)
                path_after = os.stat(name, dir_fd=directory_fd, follow_symlinks=False)
                if (
                    _directory_identity(after) != _directory_identity(opened)
                    or _directory_identity(path_after) != _directory_identity(opened)
                ):
                    _fail(f"tree directory {relpath!r} changed while it was scanned")
                state.directory_snapshots[relpath] = _directory_identity(opened)
            finally:
                os.close(child_fd)
            continue
        if not stat.S_ISREG(before.st_mode):
            _fail(f"tree contains a non-regular special file: {relpath}")
        inode = (before.st_dev, before.st_ino)
        if inode in state.inodes:
            _fail(f"tree contains duplicate hard-linked file identity: {relpath}")
        state.inodes.add(inode)
        if len(state.entries) >= limits.max_entries:
            _fail(f"tree exceeds the {limits.max_entries}-entry limit")
        entry = _hash_regular_at(
            directory_fd,
            name,
            before=before,
            relpath=relpath,
            limits=limits,
            require_nonwritable=require_nonwritable,
            expected_owner_uid=expected_owner_uid,
        )
        state.total_size += entry.size
        if state.total_size > limits.max_tree_bytes:
            _fail(f"tree exceeds the {limits.max_tree_bytes}-byte tree limit")
        state.entries.append(entry)
        state.file_snapshots[relpath] = _stat_identity(before)


def _open_relative_directory(root_fd: int, parts: Sequence[str]) -> int:
    descriptor = os.dup(root_fd)
    flags = (
        os.O_RDONLY
        | getattr(os, "O_DIRECTORY", 0)
        | getattr(os, "O_CLOEXEC", 0)
        | _nofollow_flag()
    )
    try:
        for part in parts:
            before = os.stat(part, dir_fd=descriptor, follow_symlinks=False)
            if not stat.S_ISDIR(before.st_mode) or stat.S_ISLNK(before.st_mode):
                _fail("tree snapshot path gained a link or non-directory component")
            child = os.open(part, flags, dir_fd=descriptor)
            opened = os.fstat(child)
            if _directory_identity(opened) != _directory_identity(before):
                os.close(child)
                _fail("tree snapshot directory changed while it was reopened")
            os.close(descriptor)
            descriptor = child
        return descriptor
    except OfflineBundleError:
        os.close(descriptor)
        raise
    except OSError as exc:
        os.close(descriptor)
        _fail(f"cannot reopen tree snapshot without following links: {exc}")


def _assert_tree_file_snapshots(
    root_fd: int,
    *,
    state: _TreeWalkState,
    require_nonwritable: bool,
    expected_owner_uid: int | None,
) -> None:
    """Restat every hashed file through a bound root after the hashing passes."""

    for relpath in sorted(state.file_snapshots):
        parts = PurePosixPath(relpath).parts
        parent_fd = _open_relative_directory(root_fd, parts[:-1])
        try:
            final = os.stat(parts[-1], dir_fd=parent_fd, follow_symlinks=False)
            _require_regular_single_link(final, label=f"tree file {relpath}")
            _require_expected_owner(
                final,
                label=f"tree file {relpath}",
                expected_owner_uid=expected_owner_uid,
            )
            if _stat_identity(final) != state.file_snapshots[relpath]:
                _fail(f"tree file {relpath!r} changed after its final hash")
            if require_nonwritable and final.st_mode & 0o222:
                _fail(f"tree file {relpath!r} became writable after its final hash")
        except OSError as exc:
            _fail(f"cannot complete final tree census for {relpath!r}: {exc}")
        finally:
            os.close(parent_fd)


def _revalidate_tree_snapshot(
    root_fd: int,
    *,
    state: _TreeWalkState,
    limits: BundleLimits,
    require_nonwritable: bool,
    expected_owner_uid: int | None,
) -> None:
    """Rehash every file and restat every directory after the initial walk."""

    entries = {entry.path: entry for entry in state.entries}
    for relpath in sorted(state.file_snapshots):
        parts = PurePosixPath(relpath).parts
        parent_fd = _open_relative_directory(root_fd, parts[:-1])
        try:
            before = os.stat(parts[-1], dir_fd=parent_fd, follow_symlinks=False)
            if _stat_identity(before) != state.file_snapshots[relpath]:
                _fail(f"tree file {relpath!r} changed after its initial hash")
            observed = _hash_regular_at(
                parent_fd,
                parts[-1],
                before=before,
                relpath=relpath,
                limits=limits,
                require_nonwritable=require_nonwritable,
                expected_owner_uid=expected_owner_uid,
            )
            if observed != entries[relpath]:
                _fail(f"tree file {relpath!r} content changed between identity passes")
        finally:
            os.close(parent_fd)
    for relpath in sorted(
        state.directory_snapshots,
        key=lambda value: (len(PurePosixPath(value).parts), value),
        reverse=True,
    ):
        descriptor = _open_relative_directory(root_fd, PurePosixPath(relpath).parts)
        try:
            info = os.fstat(descriptor)
            _require_expected_owner(
                info,
                label=f"tree directory {relpath}",
                expected_owner_uid=expected_owner_uid,
            )
            if _directory_identity(info) != state.directory_snapshots[relpath]:
                _fail(f"tree directory {relpath!r} changed after its initial scan")
            if require_nonwritable and info.st_mode & 0o222:
                _fail(
                    f"tree directory {relpath!r} became writable after its initial scan"
                )
        finally:
            os.close(descriptor)
    _assert_tree_file_snapshots(
        root_fd,
        state=state,
        require_nonwritable=require_nonwritable,
        expected_owner_uid=expected_owner_uid,
    )


def compute_tree_identity(
    root: Path,
    *,
    limits: BundleLimits = DEFAULT_LIMITS,
    require_nonwritable: bool = False,
    expected_owner_uid: int | None = None,
) -> TreeIdentity:
    """Compute a descriptor-bound canonical identity for one regular-file tree.

    The hash is ``SHA256(TREE_HASH_DOMAIN || canonical_json({"entries": ...}))``.
    Paths and entries are sorted, every entry explicitly hashes ``type=file``,
    modes normalize to Git-portable ``0644`` or ``0755``, and each file is
    hashed through a stable single-link descriptor.  ``require_nonwritable``
    additionally rejects write bits on the root, every directory, and every
    file.  ``expected_owner_uid`` binds the same recursive census to one owner.
    Neither custody option changes the canonical digest algorithm.
    """

    if expected_owner_uid is not None and (
        isinstance(expected_owner_uid, bool)
        or not isinstance(expected_owner_uid, int)
        or expected_owner_uid < 0
    ):
        _fail("expected_owner_uid must be a non-negative integer or None")
    if not isinstance(require_nonwritable, bool):
        _fail("require_nonwritable must be a boolean")
    root_fd, absolute = _open_directory_path(root)
    try:
        before = os.fstat(root_fd)
        _require_expected_owner(
            before,
            label="tree root",
            expected_owner_uid=expected_owner_uid,
        )
        if require_nonwritable and before.st_mode & 0o222:
            _fail(f"tree root is writable but a read-only tree was required: {absolute}")
        state = _TreeWalkState(
            entries=[],
            inodes=set(),
            file_snapshots={},
            directory_snapshots={},
        )
        _walk_tree_fd(
            root_fd,
            prefix=PurePosixPath(),
            limits=limits,
            state=state,
            require_nonwritable=require_nonwritable,
            expected_owner_uid=expected_owner_uid,
        )
        _revalidate_tree_snapshot(
            root_fd,
            state=state,
            limits=limits,
            require_nonwritable=require_nonwritable,
            expected_owner_uid=expected_owner_uid,
        )
        after = os.fstat(root_fd)
        _require_expected_owner(
            after,
            label="tree root",
            expected_owner_uid=expected_owner_uid,
        )
        if _directory_identity(after) != _directory_identity(before):
            _fail(f"tree root changed while it was scanned: {absolute}")
        rebound_fd, _ = _open_directory_path(absolute)
        try:
            rebound = os.fstat(rebound_fd)
            _require_expected_owner(
                rebound,
                label="tree root",
                expected_owner_uid=expected_owner_uid,
            )
            if require_nonwritable and rebound.st_mode & 0o222:
                _fail("tree root path became writable during final rebinding")
            if _directory_identity(rebound) != _directory_identity(after):
                _fail("tree root path no longer identifies the tree that was hashed")
            _assert_tree_file_snapshots(
                rebound_fd,
                state=state,
                require_nonwritable=require_nonwritable,
                expected_owner_uid=expected_owner_uid,
            )
            if (
                _directory_identity(os.fstat(root_fd)) != _directory_identity(after)
                or _directory_identity(os.fstat(rebound_fd))
                != _directory_identity(rebound)
            ):
                _fail("tree root changed during the final path-bound file census")
        finally:
            os.close(rebound_fd)
    finally:
        os.close(root_fd)
    if not state.entries:
        _fail(f"tree must contain at least one regular file: {absolute}")
    entries = tuple(sorted(state.entries, key=lambda entry: entry.path))
    return TreeIdentity(
        tree_sha256=compute_tree_sha256(entries),
        tree_file_count=len(entries),
        tree_size=state.total_size,
        entries=entries,
    )


@dataclass(slots=True)
class _BoundArchive:
    root_path: Path
    relpath: str
    root_fd: int
    parent_fd: int
    descriptor: int
    filename: str
    root_identity: tuple[int, int, int]
    file_identity: tuple[int, int, int, int, int, int, int]
    expected_owner_uid: int | None
    require_nonwritable: bool

    def close(self) -> None:
        os.close(self.descriptor)
        os.close(self.parent_fd)
        os.close(self.root_fd)


def _open_bound_archive(
    archive_root: Path,
    relpath: str,
    *,
    limits: BundleLimits,
    expected_owner_uid: int | None,
    require_nonwritable: bool,
) -> _BoundArchive:
    root_fd, root_path = _open_directory_path(archive_root)
    parent_fd = -1
    descriptor = -1
    try:
        root_info = os.fstat(root_fd)
        _require_custody(
            root_info,
            label="offline dependency archive root",
            expected_owner_uid=expected_owner_uid,
            require_nonwritable=require_nonwritable,
        )
        root_identity = _directory_binding_identity(root_info)
        parts = PurePosixPath(relpath).parts
        parent_fd = os.dup(root_fd)
        flags = (
            os.O_RDONLY
            | getattr(os, "O_DIRECTORY", 0)
            | getattr(os, "O_CLOEXEC", 0)
            | _nofollow_flag()
        )
        for part in parts[:-1]:
            before = os.stat(part, dir_fd=parent_fd, follow_symlinks=False)
            if not stat.S_ISDIR(before.st_mode) or stat.S_ISLNK(before.st_mode):
                _fail(f"archive relative path contains a link or non-directory: {relpath}")
            _require_custody(
                before,
                label=f"offline dependency archive ancestor {part!r}",
                expected_owner_uid=expected_owner_uid,
                require_nonwritable=require_nonwritable,
            )
            child = os.open(part, flags, dir_fd=parent_fd)
            opened = os.fstat(child)
            if _directory_identity(opened) != _directory_identity(before):
                os.close(child)
                _fail(f"archive parent changed while opening: {relpath}")
            _require_custody(
                opened,
                label=f"offline dependency archive ancestor {part!r}",
                expected_owner_uid=expected_owner_uid,
                require_nonwritable=require_nonwritable,
            )
            os.close(parent_fd)
            parent_fd = child
        filename = parts[-1]
        before_file = os.stat(filename, dir_fd=parent_fd, follow_symlinks=False)
        _require_regular_single_link(before_file, label="offline dependency archive")
        _require_custody(
            before_file,
            label="offline dependency archive",
            expected_owner_uid=expected_owner_uid,
            require_nonwritable=require_nonwritable,
        )
        if before_file.st_size > limits.max_archive_bytes:
            _fail(
                "offline dependency archive exceeds the "
                f"{limits.max_archive_bytes}-byte limit"
            )
        descriptor = os.open(
            filename,
            os.O_RDONLY | getattr(os, "O_CLOEXEC", 0) | _nofollow_flag(),
            dir_fd=parent_fd,
        )
        opened_file = os.fstat(descriptor)
        _require_regular_single_link(opened_file, label="offline dependency archive")
        _require_custody(
            opened_file,
            label="offline dependency archive",
            expected_owner_uid=expected_owner_uid,
            require_nonwritable=require_nonwritable,
        )
        if _stat_identity(opened_file) != _stat_identity(before_file):
            _fail("offline dependency archive changed while it was opened")
        return _BoundArchive(
            root_path=root_path,
            relpath=relpath,
            root_fd=root_fd,
            parent_fd=parent_fd,
            descriptor=descriptor,
            filename=filename,
            root_identity=root_identity,
            file_identity=_stat_identity(opened_file),
            expected_owner_uid=expected_owner_uid,
            require_nonwritable=require_nonwritable,
        )
    except OfflineBundleError:
        if descriptor >= 0:
            os.close(descriptor)
        if parent_fd >= 0:
            os.close(parent_fd)
        os.close(root_fd)
        raise
    except OSError as exc:
        if descriptor >= 0:
            os.close(descriptor)
        if parent_fd >= 0:
            os.close(parent_fd)
        os.close(root_fd)
        _fail(f"cannot open offline dependency archive {relpath!r} safely: {exc}")


def _stat_archive_via_new_root(bound: _BoundArchive) -> os.stat_result:
    root_fd, _ = _open_directory_path(bound.root_path)
    try:
        root_info = os.fstat(root_fd)
        if _directory_binding_identity(root_info) != bound.root_identity:
            _fail("archive root path changed during verification")
        _require_custody(
            root_info,
            label="offline dependency archive root",
            expected_owner_uid=bound.expected_owner_uid,
            require_nonwritable=bound.require_nonwritable,
        )
        current_fd = root_fd
        owns_current = False
        flags = (
            os.O_RDONLY
            | getattr(os, "O_DIRECTORY", 0)
            | getattr(os, "O_CLOEXEC", 0)
            | _nofollow_flag()
        )
        try:
            parts = PurePosixPath(bound.relpath).parts
            for part in parts[:-1]:
                child = os.open(part, flags, dir_fd=current_fd)
                try:
                    _require_custody(
                        os.fstat(child),
                        label=f"offline dependency archive ancestor {part!r}",
                        expected_owner_uid=bound.expected_owner_uid,
                        require_nonwritable=bound.require_nonwritable,
                    )
                except BaseException:
                    os.close(child)
                    raise
                if owns_current:
                    os.close(current_fd)
                current_fd = child
                owns_current = True
            return os.stat(parts[-1], dir_fd=current_fd, follow_symlinks=False)
        finally:
            if owns_current:
                os.close(current_fd)
    except OSError as exc:
        _fail(f"archive path changed during verification: {exc}")
    finally:
        os.close(root_fd)


def _assert_archive_stable(bound: _BoundArchive) -> os.stat_result:
    _require_custody(
        os.fstat(bound.root_fd),
        label="offline dependency archive root",
        expected_owner_uid=bound.expected_owner_uid,
        require_nonwritable=bound.require_nonwritable,
    )
    _require_custody(
        os.fstat(bound.parent_fd),
        label="offline dependency archive parent",
        expected_owner_uid=bound.expected_owner_uid,
        require_nonwritable=bound.require_nonwritable,
    )
    descriptor_info = os.fstat(bound.descriptor)
    parent_info = os.stat(bound.filename, dir_fd=bound.parent_fd, follow_symlinks=False)
    fresh_info = _stat_archive_via_new_root(bound)
    for value in (descriptor_info, parent_info, fresh_info):
        _require_regular_single_link(value, label="offline dependency archive")
        _require_custody(
            value,
            label="offline dependency archive",
            expected_owner_uid=bound.expected_owner_uid,
            require_nonwritable=bound.require_nonwritable,
        )
        if _stat_identity(value) != bound.file_identity:
            _fail("offline dependency archive changed during verification")
    return descriptor_info


def _hash_bound_archive(bound: _BoundArchive, *, limits: BundleLimits) -> tuple[str, int]:
    info = _assert_archive_stable(bound)
    try:
        os.lseek(bound.descriptor, 0, os.SEEK_SET)
        digest = hashlib.sha256()
        observed = 0
        while True:
            chunk = os.read(bound.descriptor, limits.read_chunk_size)
            if not chunk:
                break
            observed += len(chunk)
            if observed > limits.max_archive_bytes:
                _fail("offline dependency archive exceeded its byte limit while hashing")
            digest.update(chunk)
    except OSError as exc:
        _fail(f"cannot hash offline dependency archive: {exc}")
    if observed != info.st_size:
        _fail("offline dependency archive read size differs from stable descriptor size")
    _assert_archive_stable(bound)
    return digest.hexdigest(), observed


def _peek_bound_archive(bound: _BoundArchive, count: int) -> bytes:
    try:
        if hasattr(os, "pread"):
            return os.pread(bound.descriptor, count, 0)
        os.lseek(bound.descriptor, 0, os.SEEK_SET)
        return os.read(bound.descriptor, count)
    except OSError as exc:
        _fail(f"cannot inspect offline dependency archive format: {exc}")


def _archive_compression(bound: _BoundArchive) -> str:
    lowered = bound.relpath.lower()
    prefix = _peek_bound_archive(bound, 4)
    if prefix.startswith(_ZSTD_MAGIC) or lowered.endswith((".zst", ".zstd", ".tzst")):
        _fail("zstd dependency archives are unsupported by the stdlib-only verifier")
    if lowered.endswith((".tar.gz", ".tgz")):
        if not prefix.startswith(_GZIP_MAGIC):
            _fail("gzip dependency archive suffix does not match its bytes")
        return "gzip"
    if lowered.endswith(".tar"):
        if prefix.startswith(_GZIP_MAGIC):
            _fail("plain tar dependency archive suffix does not match gzip bytes")
        return "tar"
    _fail("dependency archive must use .tar, .tar.gz, or .tgz")


def _write_all(stream: BinaryIO, data: bytes) -> None:
    view = memoryview(data)
    while view:
        written = stream.write(view)
        if written is None or written <= 0:
            _fail("temporary tar stream refused a write")
        view = view[written:]


def _materialize_uncompressed_tar(
    bound: _BoundArchive,
    *,
    compression: str,
    limits: BundleLimits,
) -> BinaryIO:
    temporary = tempfile.TemporaryFile(mode="w+b")
    observed = 0
    try:
        os.lseek(bound.descriptor, 0, os.SEEK_SET)
        if compression == "tar":
            while True:
                chunk = os.read(bound.descriptor, limits.read_chunk_size)
                if not chunk:
                    break
                observed += len(chunk)
                if observed > limits.max_uncompressed_tar_bytes:
                    _fail("plain tar archive exceeds the uncompressed tar byte limit")
                _write_all(temporary, chunk)
        else:
            with os.fdopen(os.dup(bound.descriptor), "rb", closefd=True) as raw:
                with gzip.GzipFile(fileobj=raw, mode="rb") as decompressed:
                    while True:
                        chunk = decompressed.read(limits.read_chunk_size)
                        if not chunk:
                            break
                        observed += len(chunk)
                        if observed > limits.max_uncompressed_tar_bytes:
                            _fail("gzip archive exceeds the uncompressed tar byte limit")
                        _write_all(temporary, chunk)
        temporary.flush()
        temporary.seek(0)
        if observed == 0 or observed % _TAR_BLOCK_SIZE:
            _fail("dependency archive is not a block-aligned tar stream")
        _assert_archive_stable(bound)
        return temporary
    except OfflineBundleError:
        temporary.close()
        raise
    except (EOFError, gzip.BadGzipFile, OSError) as exc:
        temporary.close()
        _fail(f"cannot materialize a bounded tar stream: {exc}")


class _CappedTarReader:
    """Seekable file facade that blocks tar metadata allocation bombs."""

    def __init__(self, stream: BinaryIO, maximum_read: int) -> None:
        self._stream = stream
        self._maximum_read = maximum_read
        self.name = "<verified-offline-dependency-tar>"

    def read(self, size: int = -1) -> bytes:
        if size < 0 or size > self._maximum_read:
            _fail(
                "tar parser requested an unsafe read of "
                f"{size} bytes (limit={self._maximum_read})"
            )
        return self._stream.read(size)

    def seek(self, offset: int, whence: int = os.SEEK_SET) -> int:
        return self._stream.seek(offset, whence)

    def tell(self) -> int:
        return self._stream.tell()

    def seekable(self) -> bool:
        return True

    def readable(self) -> bool:
        return True


def _tar_member_path(member: tarfile.TarInfo, *, limits: BundleLimits) -> str:
    return _safe_relpath(member.name, context="tar member path", limits=limits)


def _tar_member_mode(member: tarfile.TarInfo) -> str:
    if member.mode & 0o7000:
        _fail(f"tar member {member.name!r} carries special permission bits")
    return "0755" if member.mode & 0o111 else "0644"


def _member_is_sparse(member: tarfile.TarInfo) -> bool:
    sparse_probe = getattr(member, "issparse", None)
    if callable(sparse_probe) and bool(sparse_probe()):
        return True
    if getattr(member, "sparse", None) is not None:
        return True
    return any(key.startswith("GNU.sparse") for key in member.pax_headers)


def _open_tar(stream: BinaryIO, *, limits: BundleLimits) -> tarfile.TarFile:
    stream.seek(0)
    reader = _CappedTarReader(stream, limits.max_tar_read_request)
    try:
        return tarfile.open(
            fileobj=cast(Any, reader),
            mode="r:",
            encoding="utf-8",
            errors="strict",
            errorlevel=2,
        )
    except (tarfile.TarError, OSError, UnicodeError) as exc:
        _fail(f"dependency archive is not a strict uncompressed tar stream: {exc}")


@dataclass(frozen=True, slots=True)
class _TarPlan:
    file_paths: tuple[str, ...]
    directory_paths: tuple[str, ...]
    member_count: int


def _require_zero_tar_tail(stream: BinaryIO, offset: int, *, limits: BundleLimits) -> None:
    stream.seek(offset)
    observed = 0
    while True:
        chunk = stream.read(limits.read_chunk_size)
        if not chunk:
            break
        observed += len(chunk)
        if any(chunk):
            _fail("tar stream contains nonzero data after its logical end marker")
    if observed < 2 * _TAR_BLOCK_SIZE:
        _fail("tar stream is missing the two required zero end-of-archive blocks")


def _validate_tar_members(
    stream: BinaryIO,
    manifest: BundleManifest,
    *,
    limits: BundleLimits,
) -> _TarPlan:
    expected = {entry.path: entry for entry in manifest.entries}
    expected_directories = {
        PurePosixPath(*PurePosixPath(path).parts[:index]).as_posix()
        for path in expected
        for index in range(1, len(PurePosixPath(path).parts))
    }
    seen: set[str] = set()
    files: list[str] = []
    directories: list[str] = []
    total_size = 0
    member_count = 0
    archive = _open_tar(stream, limits=limits)
    try:
        for member in archive:
            member_count += 1
            if member_count > limits.max_tar_members:
                _fail(f"tar exceeds the {limits.max_tar_members}-member limit")
            path = _tar_member_path(member, limits=limits)
            if path in seen:
                _fail(f"tar contains duplicate member path {path!r}")
            seen.add(path)
            if _member_is_sparse(member):
                _fail(f"tar contains unsupported sparse member {path!r}")
            if member.isdir():
                if path not in expected_directories:
                    _fail(f"tar contains unlisted directory member {path!r}")
                directories.append(path)
                continue
            if member.issym():
                _fail(f"tar contains symbolic link member {path!r}")
            if member.islnk():
                _fail(f"tar contains hard link member {path!r}")
            if member.isfifo():
                _fail(f"tar contains unsupported special member {path!r}")
            if member.isdev():
                _fail(f"tar contains device member {path!r}")
            if not member.isreg():
                _fail(f"tar contains unsupported special member {path!r}")
            entry = expected.get(path)
            if entry is None:
                _fail(f"tar contains unlisted regular file {path!r}")
            if member.size < 0 or member.size > limits.max_file_bytes:
                _fail(f"tar member {path!r} exceeds the per-file byte limit")
            if member.size != entry.size:
                _fail(f"tar member {path!r} size does not match the manifest")
            if _tar_member_mode(member) != entry.mode:
                _fail(f"tar member {path!r} mode does not match the manifest")
            total_size += member.size
            if total_size > limits.max_tree_bytes:
                _fail("tar regular-file payload exceeds the tree byte limit")
            files.append(path)
        logical_end = archive.offset
    except OfflineBundleError:
        raise
    except (tarfile.TarError, OSError, UnicodeError) as exc:
        _fail(f"cannot validate dependency tar members: {exc}")
    finally:
        archive.close()
    _require_zero_tar_tail(stream, logical_end, limits=limits)
    if set(files) != set(expected):
        _fail(f"tar is missing manifest entries: {sorted(set(expected) - set(files))}")
    if total_size != manifest.tree_size:
        _fail("tar aggregate regular-file size does not match the manifest tree_size")
    return _TarPlan(
        file_paths=tuple(files),
        directory_paths=tuple(directories),
        member_count=member_count,
    )


def _open_or_create_directory_chain(root_fd: int, parts: Sequence[str]) -> int:
    descriptor = os.dup(root_fd)
    flags = (
        os.O_RDONLY
        | getattr(os, "O_DIRECTORY", 0)
        | getattr(os, "O_CLOEXEC", 0)
        | _nofollow_flag()
    )
    try:
        for part in parts:
            try:
                os.mkdir(part, 0o700, dir_fd=descriptor)
            except FileExistsError:
                pass
            child = os.open(part, flags, dir_fd=descriptor)
            info = os.fstat(child)
            if not stat.S_ISDIR(info.st_mode):
                os.close(child)
                _fail("extraction parent component is not a directory")
            os.close(descriptor)
            descriptor = child
        return descriptor
    except OfflineBundleError:
        os.close(descriptor)
        raise
    except OSError as exc:
        os.close(descriptor)
        _fail(f"cannot create a private extraction directory chain: {exc}")


def _extract_regular_member(
    root_fd: int,
    member: tarfile.TarInfo,
    source: IO[bytes],
    entry: TreeEntry,
    *,
    limits: BundleLimits,
) -> None:
    parts = PurePosixPath(entry.path).parts
    parent_fd = _open_or_create_directory_chain(root_fd, parts[:-1])
    descriptor = -1
    try:
        descriptor = os.open(
            parts[-1],
            os.O_WRONLY
            | os.O_CREAT
            | os.O_EXCL
            | getattr(os, "O_CLOEXEC", 0)
            | _nofollow_flag(),
            0o600,
            dir_fd=parent_fd,
        )
        digest = hashlib.sha256()
        observed = 0
        while True:
            chunk = source.read(limits.read_chunk_size)
            if not chunk:
                break
            observed += len(chunk)
            if observed > entry.size or observed > limits.max_file_bytes:
                _fail(f"tar member {entry.path!r} exceeded its declared size while extracting")
            digest.update(chunk)
            view = memoryview(chunk)
            while view:
                written = os.write(descriptor, view)
                if written <= 0:
                    _fail(f"short write while extracting tar member {entry.path!r}")
                view = view[written:]
        if observed != entry.size or observed != member.size:
            _fail(f"tar member {entry.path!r} was truncated while extracting")
        if digest.hexdigest() != entry.sha256:
            _fail(f"tar member {entry.path!r} SHA-256 does not match the manifest")
        os.fchmod(descriptor, 0o755 if entry.mode == "0755" else 0o644)
        info = os.fstat(descriptor)
        _require_regular_single_link(info, label=f"extracted file {entry.path}")
        if info.st_size != entry.size or _mode_from_stat(info.st_mode) != entry.mode:
            _fail(f"extracted file {entry.path!r} identity is invalid")
    except FileExistsError:
        _fail(f"refusing to overwrite duplicate extracted path {entry.path!r}")
    except OfflineBundleError:
        raise
    except OSError as exc:
        _fail(f"cannot extract tar member {entry.path!r} safely: {exc}")
    finally:
        if descriptor >= 0:
            os.close(descriptor)
        os.close(parent_fd)


def _extract_validated_tar(
    stream: BinaryIO,
    manifest: BundleManifest,
    plan: _TarPlan,
    destination: Path,
    *,
    limits: BundleLimits,
) -> None:
    expected = {entry.path: entry for entry in manifest.entries}
    root_fd, absolute = _open_directory_path(destination)
    archive = _open_tar(stream, limits=limits)
    files: list[str] = []
    directories: list[str] = []
    member_count = 0
    try:
        for member in archive:
            member_count += 1
            path = _tar_member_path(member, limits=limits)
            if member.isdir():
                directories.append(path)
                continue
            entry = expected.get(path)
            if entry is None or not member.isreg() or _member_is_sparse(member):
                _fail("validated tar member projection changed before extraction")
            source = archive.extractfile(member)
            if source is None:
                _fail(f"cannot open regular tar payload {path!r}")
            with source:
                _extract_regular_member(root_fd, member, source, entry, limits=limits)
            files.append(path)
    except OfflineBundleError:
        raise
    except (tarfile.TarError, OSError, UnicodeError) as exc:
        _fail(f"cannot extract validated dependency tar into {absolute}: {exc}")
    finally:
        archive.close()
        os.close(root_fd)
    if (
        tuple(files) != plan.file_paths
        or tuple(directories) != plan.directory_paths
        or member_count != plan.member_count
    ):
        _fail("validated tar member projection changed during extraction")


def _seal_tree_fd(directory_fd: int, *, prefix: PurePosixPath) -> None:
    """Recursively remove write permission from one already-verified tree."""

    try:
        with os.scandir(directory_fd) as iterator:
            names = sorted(entry.name for entry in iterator)
    except OSError as exc:
        _fail(f"cannot enumerate extracted tree while sealing {prefix.as_posix()!r}: {exc}")
    for name in names:
        relpath = (prefix / name).as_posix() if prefix.parts else name
        try:
            before = os.stat(name, dir_fd=directory_fd, follow_symlinks=False)
        except OSError as exc:
            _fail(f"cannot inspect extracted tree entry while sealing {relpath!r}: {exc}")
        if stat.S_ISLNK(before.st_mode):
            _fail(f"extracted tree gained a symbolic link before sealing: {relpath}")
        if stat.S_ISDIR(before.st_mode):
            flags = (
                os.O_RDONLY
                | getattr(os, "O_DIRECTORY", 0)
                | getattr(os, "O_CLOEXEC", 0)
                | _nofollow_flag()
            )
            try:
                child = os.open(name, flags, dir_fd=directory_fd)
            except OSError as exc:
                _fail(f"cannot open extracted directory while sealing {relpath!r}: {exc}")
            try:
                opened = os.fstat(child)
                if _stat_identity(opened) != _stat_identity(before):
                    _fail(f"extracted directory changed while sealing {relpath!r}")
                _seal_tree_fd(child, prefix=PurePosixPath(relpath))
                os.fchmod(child, 0o500)
                sealed = os.fstat(child)
                path_after = os.stat(name, dir_fd=directory_fd, follow_symlinks=False)
                if (
                    _node_binding_identity(sealed) != _node_binding_identity(opened)
                    or _node_binding_identity(path_after) != _node_binding_identity(opened)
                    or sealed.st_mode & 0o222
                    or path_after.st_mode & 0o222
                ):
                    _fail(f"extracted directory could not be sealed read-only: {relpath}")
            finally:
                os.close(child)
            continue
        _require_regular_single_link(before, label=f"extracted file {relpath}")
        try:
            descriptor = os.open(
                name,
                os.O_RDONLY | getattr(os, "O_CLOEXEC", 0) | _nofollow_flag(),
                dir_fd=directory_fd,
            )
        except OSError as exc:
            _fail(f"cannot open extracted file while sealing {relpath!r}: {exc}")
        try:
            opened = os.fstat(descriptor)
            _require_regular_single_link(opened, label=f"extracted file {relpath}")
            if _stat_identity(opened) != _stat_identity(before):
                _fail(f"extracted file changed while sealing {relpath!r}")
            os.fchmod(descriptor, 0o500 if opened.st_mode & 0o111 else 0o400)
            sealed = os.fstat(descriptor)
            path_after = os.stat(name, dir_fd=directory_fd, follow_symlinks=False)
            if (
                _node_binding_identity(sealed) != _node_binding_identity(opened)
                or _node_binding_identity(path_after) != _node_binding_identity(opened)
                or sealed.st_mode & 0o222
                or path_after.st_mode & 0o222
            ):
                _fail(f"extracted file could not be sealed read-only: {relpath}")
        finally:
            os.close(descriptor)


def _seal_extracted_tree(root: Path) -> None:
    root_fd, absolute = _open_directory_path(root)
    try:
        before = os.fstat(root_fd)
        _seal_tree_fd(root_fd, prefix=PurePosixPath())
        os.fchmod(root_fd, 0o500)
        sealed = os.fstat(root_fd)
        if (
            _node_binding_identity(sealed) != _node_binding_identity(before)
            or sealed.st_mode & 0o222
        ):
            _fail(f"extracted tree root could not be sealed read-only: {absolute}")
    finally:
        os.close(root_fd)


def _remove_private_tree(root: Path) -> None:
    """Make an owned private tree removable, then remove it after a failed proof."""

    if not root.exists():
        return
    try:
        for current, directory_names, _ in os.walk(root, topdown=True, followlinks=False):
            os.chmod(current, 0o700, follow_symlinks=False)
            for name in directory_names:
                child = Path(current) / name
                if not child.is_symlink():
                    os.chmod(child, 0o700, follow_symlinks=False)
        shutil.rmtree(root)
    except OSError as exc:
        _fail(f"cannot remove failed private extraction tree {root}: {exc}")


@dataclass(slots=True)
class _BoundPrivateDirectory:
    path: Path
    descriptor: int
    inode_identity: tuple[int, int, int]

    def close(self) -> None:
        os.close(self.descriptor)


def _assert_private_directory_bound(
    private_directory: _BoundPrivateDirectory,
    *,
    expected_mode: int,
) -> None:
    """Rebind a private directory's path to its retained descriptor."""

    descriptor_info = os.fstat(private_directory.descriptor)
    if not stat.S_ISDIR(descriptor_info.st_mode):
        _fail("retained private extraction descriptor is no longer a directory")
    if _directory_inode_identity(descriptor_info) != private_directory.inode_identity:
        _fail("retained private extraction directory identity changed")
    if stat.S_IMODE(descriptor_info.st_mode) != expected_mode:
        _fail(
            "retained private extraction directory mode is not "
            f"{expected_mode:04o}"
        )
    fresh_fd, _ = _open_directory_path(private_directory.path)
    try:
        fresh_info = os.fstat(fresh_fd)
        if _directory_identity(fresh_info) != _directory_identity(descriptor_info):
            _fail("private extraction path no longer identifies the verified directory")
    finally:
        os.close(fresh_fd)


def _new_private_directory(parent: Path) -> _BoundPrivateDirectory:
    parent_fd, absolute_parent = _open_directory_path(parent)
    try:
        parent_identity = _directory_binding_identity(os.fstat(parent_fd))
    finally:
        os.close(parent_fd)
    result: Path | None = None
    result_fd = -1
    try:
        result = Path(tempfile.mkdtemp(prefix=".metricguard-offline-", dir=absolute_parent))
        os.chmod(result, 0o700)
        info = result.lstat()
        if not stat.S_ISDIR(info.st_mode) or stat.S_ISLNK(info.st_mode):
            _fail("new extraction path is not a real directory")
        if stat.S_IMODE(info.st_mode) != 0o700:
            _fail("new extraction directory is not private mode 0700")
        check_fd, _ = _open_directory_path(absolute_parent)
        try:
            if _directory_binding_identity(os.fstat(check_fd)) != parent_identity:
                _fail("extraction parent changed while creating the private directory")
        finally:
            os.close(check_fd)
        result_fd, _ = _open_directory_path(result)
        opened = os.fstat(result_fd)
        if _directory_identity(opened) != _directory_identity(info):
            _fail("new extraction directory changed while it was bound")
        return _BoundPrivateDirectory(
            path=result,
            descriptor=result_fd,
            inode_identity=_directory_inode_identity(opened),
        )
    except OSError as exc:
        if result_fd >= 0:
            os.close(result_fd)
        if result is not None:
            _remove_private_tree(result)
        _fail(f"cannot create private extraction directory below {absolute_parent}: {exc}")
    except BaseException:
        if result_fd >= 0:
            os.close(result_fd)
        if result is not None:
            _remove_private_tree(result)
        raise


def verify_and_extract_bundle(
    manifest: BundleManifest | Path,
    *,
    archive_root: Path,
    destination_parent: Path,
    limits: BundleLimits = DEFAULT_LIMITS,
    expected_owner_uid: int | None = None,
    require_nonwritable: bool = True,
) -> VerifiedBundle:
    """Verify one external archive and extract it into a new private directory.

    The archive is opened once with ``O_NOFOLLOW``, must be a single-link
    regular file, and is hashed before parsing.  After bounded tar validation
    and extraction, the archive is rehashed through the same descriptor and its
    lexical path is rebound.  Any failure removes the untrusted extraction.
    """

    if expected_owner_uid is not None and (
        isinstance(expected_owner_uid, bool)
        or not isinstance(expected_owner_uid, int)
        or expected_owner_uid < 0
    ):
        _fail("expected_owner_uid must be a non-negative integer or None")
    if not isinstance(require_nonwritable, bool):
        _fail("require_nonwritable must be a boolean")
    if isinstance(manifest, Path):
        verified_manifest = load_bundle_manifest(manifest, limits=limits)
    elif isinstance(manifest, BundleManifest):
        verified_manifest = validate_bundle_manifest(manifest.as_dict(), limits=limits)
    else:
        _fail("manifest must be a BundleManifest or canonical manifest Path")
    bound = _open_bound_archive(
        archive_root,
        verified_manifest.archive_relpath,
        limits=limits,
        expected_owner_uid=expected_owner_uid,
        require_nonwritable=require_nonwritable,
    )
    temporary_tar: BinaryIO | None = None
    private_directory: _BoundPrivateDirectory | None = None
    extraction_root: Path | None = None
    try:
        archive_sha256, archive_size = _hash_bound_archive(bound, limits=limits)
        if archive_size != verified_manifest.archive_size:
            _fail("offline dependency archive size does not match the manifest")
        if archive_sha256 != verified_manifest.archive_sha256:
            _fail("offline dependency archive SHA-256 does not match the manifest")
        compression = _archive_compression(bound)
        temporary_tar = _materialize_uncompressed_tar(
            bound,
            compression=compression,
            limits=limits,
        )
        plan = _validate_tar_members(temporary_tar, verified_manifest, limits=limits)
        private_directory = _new_private_directory(destination_parent)
        extraction_root = private_directory.path
        _extract_validated_tar(
            temporary_tar,
            verified_manifest,
            plan,
            extraction_root,
            limits=limits,
        )
        mutable_tree = compute_tree_identity(extraction_root, limits=limits)
        if mutable_tree != verified_manifest.tree_identity:
            _fail("extracted dependency tree identity does not match the manifest")
        _seal_extracted_tree(extraction_root)
        tree = compute_tree_identity(
            extraction_root,
            limits=limits,
            require_nonwritable=True,
        )
        if tree != verified_manifest.tree_identity:
            _fail("sealed dependency tree identity does not match the manifest")
        final_sha256, final_size = _hash_bound_archive(bound, limits=limits)
        if final_sha256 != archive_sha256 or final_size != archive_size:
            _fail("offline dependency archive changed after extraction")
        _assert_private_directory_bound(private_directory, expected_mode=0o500)
        return VerifiedBundle(
            manifest=verified_manifest,
            extraction_root=extraction_root,
            tree_identity=tree,
        )
    except BaseException:
        if extraction_root is not None and extraction_root.exists():
            _remove_private_tree(extraction_root)
        raise
    finally:
        if temporary_tar is not None:
            temporary_tar.close()
        if private_directory is not None:
            private_directory.close()
        bound.close()


def bundle_identity(manifest: BundleManifest) -> BundleIdentity:
    """Project a verified manifest into the identity used by runner attestation."""

    return BundleIdentity(
        name=manifest.name,
        archive_sha256=manifest.archive_sha256,
        archive_size=manifest.archive_size,
        tree_sha256=manifest.tree_sha256,
        tree_file_count=manifest.tree_file_count,
        tree_size=manifest.tree_size,
    )


def _validate_named_tree_identity(
    value: Any,
    *,
    limits: BundleLimits,
    context: str,
) -> NamedTreeIdentity:
    obj = _exact_keys(value, _TREE_IDENTITY_KEYS, context=context)
    return NamedTreeIdentity(
        name=_safe_token(obj["name"], context=f"{context}.name"),
        tree_sha256=_sha256(obj["tree_sha256"], context=f"{context}.tree_sha256"),
        tree_file_count=_bounded_int(
            obj["tree_file_count"],
            minimum=1,
            maximum=limits.max_entries,
            context=f"{context}.tree_file_count",
        ),
        tree_size=_bounded_int(
            obj["tree_size"],
            minimum=0,
            maximum=limits.max_tree_bytes,
            context=f"{context}.tree_size",
        ),
    )


def _validate_bundle_identity(
    value: Any,
    *,
    limits: BundleLimits,
    context: str,
) -> BundleIdentity:
    obj = _exact_keys(value, _BUNDLE_IDENTITY_KEYS, context=context)
    return BundleIdentity(
        name=_safe_token(obj["name"], context=f"{context}.name"),
        archive_sha256=_sha256(
            obj["archive_sha256"], context=f"{context}.archive_sha256"
        ),
        archive_size=_bounded_int(
            obj["archive_size"],
            minimum=1,
            maximum=limits.max_archive_bytes,
            context=f"{context}.archive_size",
        ),
        tree_sha256=_sha256(obj["tree_sha256"], context=f"{context}.tree_sha256"),
        tree_file_count=_bounded_int(
            obj["tree_file_count"],
            minimum=1,
            maximum=limits.max_entries,
            context=f"{context}.tree_file_count",
        ),
        tree_size=_bounded_int(
            obj["tree_size"],
            minimum=0,
            maximum=limits.max_tree_bytes,
            context=f"{context}.tree_size",
        ),
    )


def _platform_token(value: Any, *, context: str) -> PlatformIdentity:
    if not isinstance(value, str) or value not in SUPPORTED_PLATFORM_TOKENS:
        _fail(f"{context} must be one of {sorted(SUPPORTED_PLATFORM_TOKENS)}")
    return PlatformIdentity(token=value)


def _canonical_target_list(
    value: Any,
    *,
    context: str,
    limits: BundleLimits,
) -> tuple[str, ...]:
    if not isinstance(value, list) or not value:
        _fail(f"{context} must be a nonempty list")
    if len(value) > limits.max_platforms:
        _fail(f"{context} exceeds the {limits.max_platforms}-item limit")
    result = tuple(
        _safe_token(item, context=f"{context}[{index}]")
        for index, item in enumerate(value)
    )
    if list(result) != sorted(result) or len(result) != len(set(result)):
        _fail(f"{context} must be unique and canonically sorted")
    return result


def _validate_image_identity(value: Any, *, context: str) -> ImageIdentity:
    obj = _exact_keys(value, _IMAGE_KEYS, context=context)
    if obj["kind"] != "aws-ami":
        _fail(f"{context}.kind must be exactly 'aws-ami'")
    image_id = obj["image_id"]
    owner = obj["owner_account_id"]
    region = obj["region"]
    if not isinstance(image_id, str) or not _AMI_RE.fullmatch(image_id):
        _fail(f"{context}.image_id must be a canonical AWS AMI ID")
    if not isinstance(owner, str) or not _AWS_ACCOUNT_RE.fullmatch(owner):
        _fail(f"{context}.owner_account_id must be a 12-digit AWS account ID")
    if not isinstance(region, str) or not _AWS_REGION_RE.fullmatch(region):
        _fail(f"{context}.region must be a canonical AWS region")
    return ImageIdentity(
        kind="aws-ami",
        image_id=image_id,
        owner_account_id=owner,
        region=region,
        recipe_sha256=_sha256(obj["recipe_sha256"], context=f"{context}.recipe_sha256"),
    )


def _validate_named_identity_list(
    value: Any,
    *,
    maximum: int,
    context: str,
    parser: Any,
) -> tuple[Any, ...]:
    if not isinstance(value, list) or not value:
        _fail(f"{context} must be a nonempty list")
    if len(value) > maximum:
        _fail(f"{context} exceeds the {maximum}-item limit")
    result = tuple(
        parser(item, context=f"{context}[{index}]") for index, item in enumerate(value)
    )
    names = [identity.name for identity in result]
    if names != sorted(names) or len(names) != len(set(names)):
        _fail(f"{context} names must be unique and canonically sorted")
    return result


def validate_runner_attestation(
    value: Mapping[str, Any] | dict[str, Any],
    *,
    limits: BundleLimits = DEFAULT_LIMITS,
) -> RunnerAttestation:
    """Validate an in-memory strict schema-v1 runner attestation."""

    obj = _exact_keys(value, _ATTESTATION_KEYS, context="runner attestation")
    if obj["schema_version"] != SCHEMA_VERSION or isinstance(obj["schema_version"], bool):
        _fail(f"runner attestation schema_version must be exactly {SCHEMA_VERSION}")
    toolchains = _validate_named_identity_list(
        obj["toolchain_trees"],
        maximum=limits.max_toolchain_trees,
        context="runner attestation.toolchain_trees",
        parser=lambda item, *, context: _validate_named_tree_identity(
            item, limits=limits, context=context
        ),
    )
    dependencies = _validate_named_identity_list(
        obj["dependency_bundles"],
        maximum=limits.max_dependency_bundles,
        context="runner attestation.dependency_bundles",
        parser=lambda item, *, context: _validate_bundle_identity(
            item, limits=limits, context=context
        ),
    )
    replica = obj["replica"]
    if not isinstance(replica, str) or replica not in {"a", "b"}:
        _fail("runner attestation.replica must be exactly 'a' or 'b'")
    return RunnerAttestation(
        builder_id=_safe_token(obj["builder_id"], context="runner attestation.builder_id"),
        replica=replica,
        allowed_targets=_canonical_target_list(
            obj["allowed_targets"],
            context="runner attestation.allowed_targets",
            limits=limits,
        ),
        platform=_platform_token(obj["platform"], context="runner attestation.platform"),
        image=_validate_image_identity(obj["image"], context="runner attestation.image"),
        egress_policy_sha256=_sha256(
            obj["egress_policy_sha256"],
            context="runner attestation.egress_policy_sha256",
        ),
        toolchain_trees=toolchains,
        wheelhouse=_validate_bundle_identity(
            obj["wheelhouse"], limits=limits, context="runner attestation.wheelhouse"
        ),
        fixture_bundle=_validate_bundle_identity(
            obj["fixture_bundle"],
            limits=limits,
            context="runner attestation.fixture_bundle",
        ),
        dependency_bundles=dependencies,
    )


def load_runner_attestation(
    path: Path,
    *,
    limits: BundleLimits = DEFAULT_LIMITS,
) -> RunnerAttestation:
    """Load a descriptor-bound, byte-canonical schema-v1 runner attestation."""

    value = _load_canonical_json(
        path,
        maximum=limits.max_attestation_bytes,
        label="runner attestation",
    )
    attestation = validate_runner_attestation(value, limits=limits)
    if canonical_json_bytes(attestation.as_dict()) != canonical_json_bytes(value):
        _fail("runner attestation is not in canonical schema-v1 form")
    return attestation


def compute_runner_image_id(attestation: RunnerAttestation) -> str:
    """Return ``SHA256(canonical runner-attestation JSON)``."""

    return hashlib.sha256(canonical_json_bytes(attestation.as_dict())).hexdigest()


def _coerce_named_tree_sequence(
    value: Sequence[NamedTreeIdentity | Mapping[str, Any]],
    *,
    limits: BundleLimits,
) -> tuple[NamedTreeIdentity, ...]:
    raw = [item.as_dict() if isinstance(item, NamedTreeIdentity) else dict(item) for item in value]
    return _validate_named_identity_list(
        raw,
        maximum=limits.max_toolchain_trees,
        context="expected toolchain_trees",
        parser=lambda item, *, context: _validate_named_tree_identity(
            item, limits=limits, context=context
        ),
    )


def _coerce_bundle_sequence(
    value: Sequence[BundleIdentity | Mapping[str, Any]],
    *,
    limits: BundleLimits,
) -> tuple[BundleIdentity, ...]:
    raw = [item.as_dict() if isinstance(item, BundleIdentity) else dict(item) for item in value]
    return _validate_named_identity_list(
        raw,
        maximum=limits.max_dependency_bundles,
        context="expected dependency_bundles",
        parser=lambda item, *, context: _validate_bundle_identity(
            item, limits=limits, context=context
        ),
    )


def verify_runner_attestation(
    path: Path,
    *,
    expected_runner_image_id: str,
    expected_builder_id: str,
    expected_replica: str,
    expected_allowed_targets: Sequence[str],
    expected_platform: PlatformIdentity | str,
    expected_image: ImageIdentity | Mapping[str, Any],
    expected_egress_policy_sha256: str,
    expected_toolchain_trees: Sequence[NamedTreeIdentity | Mapping[str, Any]],
    expected_wheelhouse: BundleIdentity | Mapping[str, Any],
    expected_fixture_bundle: BundleIdentity | Mapping[str, Any],
    expected_dependency_bundles: Sequence[BundleIdentity | Mapping[str, Any]],
    limits: BundleLimits = DEFAULT_LIMITS,
) -> RunnerAttestation:
    """Verify a canonical runner attestation against every frozen expectation."""

    expected_id = _sha256(expected_runner_image_id, context="expected_runner_image_id")
    builder_id = _safe_token(expected_builder_id, context="expected builder_id")
    if expected_replica not in {"a", "b"}:
        _fail("expected replica must be exactly 'a' or 'b'")
    allowed_targets = _canonical_target_list(
        list(expected_allowed_targets),
        context="expected allowed_targets",
        limits=limits,
    )
    platform_value = (
        expected_platform.token
        if isinstance(expected_platform, PlatformIdentity)
        else expected_platform
    )
    platform = _platform_token(platform_value, context="expected platform")
    image_value = (
        expected_image.as_dict()
        if isinstance(expected_image, ImageIdentity)
        else dict(expected_image)
    )
    image = _validate_image_identity(image_value, context="expected image")
    egress = _sha256(
        expected_egress_policy_sha256,
        context="expected egress_policy_sha256",
    )
    toolchains = _coerce_named_tree_sequence(expected_toolchain_trees, limits=limits)
    wheelhouse_value = (
        expected_wheelhouse.as_dict()
        if isinstance(expected_wheelhouse, BundleIdentity)
        else dict(expected_wheelhouse)
    )
    wheelhouse = _validate_bundle_identity(
        wheelhouse_value, limits=limits, context="expected wheelhouse"
    )
    fixture_value = (
        expected_fixture_bundle.as_dict()
        if isinstance(expected_fixture_bundle, BundleIdentity)
        else dict(expected_fixture_bundle)
    )
    fixture_bundle = _validate_bundle_identity(
        fixture_value, limits=limits, context="expected fixture_bundle"
    )
    dependencies = _coerce_bundle_sequence(expected_dependency_bundles, limits=limits)

    actual = load_runner_attestation(path, limits=limits)
    checks: tuple[tuple[str, object, object], ...] = (
        ("builder_id", actual.builder_id, builder_id),
        ("replica", actual.replica, expected_replica),
        ("allowed_targets", actual.allowed_targets, allowed_targets),
        ("platform", actual.platform, platform),
        ("image", actual.image, image),
        ("egress_policy_sha256", actual.egress_policy_sha256, egress),
        ("toolchain_trees", actual.toolchain_trees, toolchains),
        ("wheelhouse", actual.wheelhouse, wheelhouse),
        ("fixture_bundle", actual.fixture_bundle, fixture_bundle),
        ("dependency_bundles", actual.dependency_bundles, dependencies),
    )
    for label, observed, expected in checks:
        if observed != expected:
            _fail(f"runner attestation {label} does not match the frozen expectation")
    if actual.runner_image_id != expected_id:
        _fail("runner-image-id does not match SHA256(canonical runner attestation JSON)")
    return actual
