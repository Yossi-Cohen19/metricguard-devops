#!/usr/bin/env python3
"""Fail-closed ZIP/wheel leak gate with a deterministic evidence receipt.

``leak_scan.py`` deliberately scans an already materialized artifact tree.  A
release pipeline also needs to prove how a wheel was unpacked and which exact
scanner, expected-pack descriptor, and compile policy produced the verdict.
This wrapper owns that archive boundary and writes a stable, secret-free JSON
receipt for both PASS and scanner-finding FAIL outcomes.
"""

from __future__ import annotations

import argparse
import hashlib
import importlib.machinery
import importlib.util
import json
import marshal
import os
import platform
import re
import stat
import subprocess
import sys
import tempfile
import unicodedata
import zipfile
from dataclasses import dataclass
from pathlib import Path, PurePosixPath
from types import CodeType, FunctionType, ModuleType
from typing import Any

try:
    from scripts.factory import compile_policy as _compile_policy
    from scripts.factory import leak_scan as _leak_scan
except ModuleNotFoundError:  # Direct ``python scripts/factory/leak_scan_receipt.py``.
    import compile_policy as _compile_policy  # type: ignore[no-redef]
    import leak_scan as _leak_scan  # type: ignore[no-redef]

load_compile_policy = _compile_policy.load_compile_policy


_READ_CHUNK = 1024 * 1024
_MAX_IMPLEMENTATION_BYTES = 16 * 1024 * 1024
_MAX_ENTRIES = 100_000
_MAX_MEMBER_BYTES = 1024 * 1024 * 1024
_MAX_TOTAL_BYTES = 4 * 1024 * 1024 * 1024
_MAX_MEMBER_NAME_BYTES = 4096
_MAX_COMPONENT_BYTES = 255
_MAX_COMPRESSION_RATIO = 1000
_RATIO_CHECK_MIN_BYTES = 10 * 1024 * 1024
_MAX_NESTED_DEPTH = 4
_MAX_NESTED_ARCHIVES = 256
_NM_CANDIDATES = (Path("/usr/bin/nm"), Path("/bin/nm"))
_HEX64_RE = re.compile(r"[0-9a-f]{64}")
_SAFE_ID_RE = re.compile(r"[A-Za-z0-9._:+-]{1,256}")
_PUBLIC_DESCRIPTOR_FIELDS = (
    "sha256",
    "key_id",
    "protection_profile",
    "pack_filename",
    "rulepack_version",
    "engine_build_id",
    "trust_root_digest",
)
_RUNTIME_MEMBER_SUFFIXES = frozenset(
    {
        ".bin",
        ".dat",
        ".dll",
        ".dylib",
        ".exe",
        ".jar",
        ".js",
        ".py",
        ".pyc",
        ".pyd",
        ".pyi",
        ".so",
    }
)
_REPO_ROOT = Path(__file__).resolve().parents[2]
CANONICAL_COMPILE_POLICY_PATH = _REPO_ROOT / "factory" / "compile_policy.json"
_SAFE_ENV_VALUE_KEYS = (
    "LANG",
    "LC_ALL",
    "LC_CTYPE",
    "PYTHONHASHSEED",
    "PYTHONNOUSERSITE",
    "SOURCE_DATE_EPOCH",
    "TZ",
)
_HASH_ONLY_ENV_KEYS = (
    "DYLD_FALLBACK_FRAMEWORK_PATH",
    "DYLD_FALLBACK_LIBRARY_PATH",
    "DYLD_FRAMEWORK_PATH",
    "DYLD_INSERT_LIBRARIES",
    "DYLD_LIBRARY_PATH",
    "LD_PRELOAD",
    "PYTHONHOME",
    "PYTHONPATH",
    "PYTHONPYCACHEPREFIX",
    "PYTHONUSERBASE",
)
_CRITICAL_MODULE_FUNCTIONS = {
    "leak_scanner": frozenset(
        {
            "_is_rulepack_payload",
            "_probe_tar",
            "_probe_zip",
            "_scan_file",
            "_scan_mgrules",
            "_scan_zip_archive",
            "scan_artifact",
        }
    ),
    "compile_policy_loader": frozenset({"load_compile_policy"}),
    "rulepack_verifier": frozenset({"verify_rulepack"}),
}


class ReceiptGateError(ValueError):
    """A controlled release-gate refusal safe to record in evidence."""

    def __init__(self, category: str, path: str, detail: str) -> None:
        super().__init__(detail)
        self.category = category
        self.path = path
        self.detail = detail


@dataclass(frozen=True)
class _Member:
    info: zipfile.ZipInfo
    path: str
    is_dir: bool


@dataclass(frozen=True)
class _ArchiveSummary:
    entry_count: int
    file_count: int
    uncompressed_bytes: int
    extracted_tree_sha256: str


@dataclass(frozen=True)
class _FileIdentity:
    device: int
    inode: int
    mode: int
    size: int
    mtime_ns: int
    ctime_ns: int


@dataclass
class _ArchiveBudget:
    archive_count: int = 0
    entry_count: int = 0
    expanded_bytes: int = 0

    def register_archive(self, *, logical_path: str) -> None:
        self.archive_count += 1
        if self.archive_count > _MAX_NESTED_ARCHIVES + 1:
            raise ReceiptGateError(
                "archive_validation",
                logical_path,
                "recursive managed-archive count exceeds the release limit",
            )

    def consume_members(self, members: list[_Member], *, logical_path: str) -> None:
        self.entry_count += len(members)
        self.expanded_bytes += sum(member.info.file_size for member in members)
        if self.entry_count > _MAX_ENTRIES:
            raise ReceiptGateError(
                "archive_validation",
                logical_path,
                "recursive archive entry count exceeds the release limit",
            )
        if self.expanded_bytes > _MAX_TOTAL_BYTES:
            raise ReceiptGateError(
                "archive_validation",
                logical_path,
                "recursive expanded size exceeds the release limit",
            )

    def consume(self, members: list[_Member], *, logical_path: str) -> None:
        self.register_archive(logical_path=logical_path)
        self.consume_members(members, logical_path=logical_path)


@dataclass(frozen=True)
class _ScannerDependency:
    record: dict[str, Any]
    path: Path | None
    sha256: str | None
    version: str | None
    identity: _FileIdentity | None


@dataclass(frozen=True)
class _BoundFileDependency:
    path: Path
    sha256: str
    identity: _FileIdentity
    record: dict[str, Any]


@dataclass(frozen=True)
class _ProtectedInput:
    path: Path
    display: str


@dataclass(frozen=True)
class _BoundPythonModule:
    module: ModuleType
    role: str
    source: _BoundFileDependency
    bytecode: _BoundFileDependency | None
    origin: Path
    cached_path: Path
    expected_functions: tuple[tuple[str, CodeType], ...]
    record: dict[str, Any]


def _sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        while chunk := stream.read(_READ_CHUNK):
            digest.update(chunk)
    return digest.hexdigest()


def _file_identity(metadata: os.stat_result) -> _FileIdentity:
    return _FileIdentity(
        device=metadata.st_dev,
        inode=metadata.st_ino,
        mode=metadata.st_mode,
        size=metadata.st_size,
        mtime_ns=metadata.st_mtime_ns,
        ctime_ns=metadata.st_ctime_ns,
    )


def _bind_file_dependency(
    path: Path,
    *,
    role: str,
    extra: dict[str, Any] | None = None,
) -> _BoundFileDependency:
    try:
        resolved = path.resolve(strict=True)
        before = resolved.stat()
        if not stat.S_ISREG(before.st_mode):
            raise OSError("dependency is not a regular file")
        digest = _sha256_file(resolved)
        after = resolved.stat()
    except OSError as exc:
        raise ReceiptGateError(
            "scanner_dependency",
            f"<dependency:{role}>",
            f"{role} implementation is unavailable",
        ) from exc
    identity = _file_identity(before)
    if _file_identity(after) != identity:
        raise ReceiptGateError(
            "scanner_dependency",
            f"<dependency:{role}>",
            f"{role} implementation changed while it was identified",
        )
    record: dict[str, Any] = {
        "path": str(resolved),
        "sha256": digest,
        "size_bytes": before.st_size,
    }
    if extra:
        record.update(extra)
    return _BoundFileDependency(resolved, digest, identity, record)


def _verify_file_dependency(dependency: _BoundFileDependency, *, role: str) -> None:
    try:
        before = dependency.path.stat()
        digest = _sha256_file(dependency.path)
        after = dependency.path.stat()
    except OSError as exc:
        raise ReceiptGateError(
            "scanner_dependency",
            f"<dependency:{role}>",
            f"{role} implementation changed during release scanning",
        ) from exc
    if (
        _file_identity(before) != dependency.identity
        or _file_identity(after) != dependency.identity
        or digest != dependency.sha256
    ):
        raise ReceiptGateError(
            "scanner_dependency",
            f"<dependency:{role}>",
            f"{role} implementation changed during release scanning",
        )


def _top_level_code_map(compiled: CodeType) -> dict[str, CodeType]:
    return {
        item.co_name: item
        for item in compiled.co_consts
        if isinstance(item, CodeType)
        and item.co_name != "<module>"
        and not item.co_name.startswith("<")
    }


def _bind_live_module_functions(
    module: ModuleType,
    compiled: CodeType,
    *,
    role: str,
) -> tuple[tuple[str, CodeType], ...]:
    source_codes = _top_level_code_map(compiled)
    names = set(_CRITICAL_MODULE_FUNCTIONS.get(role, ()))
    names.update(
        name
        for name, value in vars(module).items()
        if isinstance(value, FunctionType) and name in source_codes
    )
    bound: list[tuple[str, CodeType]] = []
    for name in sorted(names):
        expected_code = source_codes.get(name)
        current = vars(module).get(name)
        if (
            expected_code is None
            or not isinstance(current, FunctionType)
            or current.__code__ != expected_code
        ):
            raise ReceiptGateError(
                "scanner_dependency",
                f"<dependency:{role}>",
                f"{role} live callable {name} does not match canonical source",
            )
        bound.append((name, expected_code))
    return tuple(bound)


def _verify_live_module_functions(dependency: _BoundPythonModule) -> None:
    for name, expected_code in dependency.expected_functions:
        current = vars(dependency.module).get(name)
        if not isinstance(current, FunctionType) or current.__code__ != expected_code:
            raise ReceiptGateError(
                "scanner_dependency",
                f"<dependency:{dependency.role}>",
                f"{dependency.role} live callable {name} changed during release scanning",
            )


def _bind_python_module(
    module: ModuleType,
    expected_source: Path,
    *,
    role: str,
) -> _BoundPythonModule:
    """Bind source plus the exact cache bytes the source loader could execute."""

    spec = module.__spec__
    origin_raw = spec.origin if spec is not None else None
    cached_raw = getattr(module, "__cached__", None)
    if (
        spec is None
        or not isinstance(spec.loader, importlib.machinery.SourceFileLoader)
        or not isinstance(origin_raw, str)
        or not isinstance(cached_raw, str)
    ):
        raise ReceiptGateError(
            "scanner_dependency",
            f"<dependency:{role}>",
            f"{role} was not imported by the required source-file loader",
        )
    origin = Path(origin_raw).resolve(strict=True)
    module_file = Path(str(module.__file__)).resolve(strict=True)
    expected = expected_source.resolve(strict=True)
    if origin != expected or module_file != expected:
        raise ReceiptGateError(
            "scanner_dependency",
            f"<dependency:{role}>",
            f"{role} loader origin does not match the canonical source",
        )
    cached_path = Path(cached_raw)
    if not cached_path.is_absolute():
        raise ReceiptGateError(
            "scanner_dependency",
            f"<dependency:{role}>",
            f"{role} bytecode cache path is not absolute",
        )
    expected_cache = Path(importlib.util.cache_from_source(str(origin))).resolve()
    if cached_path.resolve() != expected_cache:
        raise ReceiptGateError(
            "scanner_dependency",
            f"<dependency:{role}>",
            f"{role} bytecode cache path is non-canonical",
        )

    source = _bind_file_dependency(origin, role=role)
    bytecode = (
        _bind_file_dependency(cached_path, role=f"{role}_bytecode")
        if cached_path.exists()
        else None
    )
    if source.identity.size > _MAX_IMPLEMENTATION_BYTES or (
        bytecode is not None
        and bytecode.identity.size > _MAX_IMPLEMENTATION_BYTES
    ):
        raise ReceiptGateError(
            "scanner_dependency",
            f"<dependency:{role}>",
            f"{role} source or bytecode exceeds the attestation size limit",
        )
    try:
        source_bytes = source.path.read_bytes()
        pyc_bytes = bytecode.path.read_bytes() if bytecode is not None else None
    except OSError as exc:
        raise ReceiptGateError(
            "scanner_dependency",
            f"<dependency:{role}>",
            f"{role} source or bytecode cache became unreadable",
        ) from exc
    _verify_file_dependency(source, role=role)
    if bytecode is None:
        compiled = compile(
            source_bytes,
            str(origin),
            "exec",
            dont_inherit=True,
            optimize=sys.flags.optimize,
        )
        bytecode_record: dict[str, Any] = {
            "status": "absent",
            "path": str(cached_path),
            "matches_source": None,
        }
    else:
        _verify_file_dependency(bytecode, role=f"{role}_bytecode")
        assert pyc_bytes is not None
        if len(pyc_bytes) < 16 or pyc_bytes[:4] != importlib.util.MAGIC_NUMBER:
            raise ReceiptGateError(
                "scanner_dependency",
                f"<dependency:{role}>",
                f"{role} bytecode cache has an invalid interpreter magic",
            )
        pyc_flags = int.from_bytes(pyc_bytes[4:8], "little")
        if pyc_flags & ~0x03:
            raise ReceiptGateError(
                "scanner_dependency",
                f"<dependency:{role}>",
                f"{role} bytecode cache has unsupported PEP-552 flags",
            )
        try:
            # The interpreter already selected/executed this exact stable cache;
            # the explicit 16 MiB cap above bounds this second structural parse.
            cached_code = marshal.loads(pyc_bytes[16:])  # noqa: S302
            compiled = compile(
                source_bytes,
                str(origin),
                "exec",
                dont_inherit=True,
                optimize=sys.flags.optimize,
            )
        except (EOFError, SyntaxError, TypeError, ValueError) as exc:
            raise ReceiptGateError(
                "scanner_dependency",
                f"<dependency:{role}>",
                f"{role} canonical source could not be compiled for attestation",
            ) from exc
        if not isinstance(cached_code, CodeType) or cached_code != compiled:
            raise ReceiptGateError(
                "scanner_dependency",
                f"<dependency:{role}>",
                f"{role} loaded bytecode cache does not match its recorded source",
            )
        bytecode_record = {
            **bytecode.record,
            "status": "present",
            "magic_hex": pyc_bytes[:4].hex(),
            "pep552_flags": pyc_flags,
            "matches_source": True,
        }
    expected_functions = _bind_live_module_functions(module, compiled, role=role)
    live_digest = hashlib.sha256()
    for name, code in expected_functions:
        live_digest.update(name.encode("utf-8") + b"\x00")
        live_digest.update(marshal.dumps(code))
    record = {
        **source.record,
        "loader": "SourceFileLoader",
        "loader_origin": str(origin),
        "optimize": sys.flags.optimize,
        "bytecode": bytecode_record,
        "live_source_function_count": len(expected_functions),
        "live_source_functions_sha256": live_digest.hexdigest(),
    }
    return _BoundPythonModule(
        module=module,
        role=role,
        source=source,
        bytecode=bytecode,
        origin=origin,
        cached_path=cached_path.resolve(),
        expected_functions=expected_functions,
        record=record,
    )


def _verify_python_module(dependency: _BoundPythonModule) -> None:
    spec = dependency.module.__spec__
    if (
        spec is None
        or not isinstance(spec.loader, importlib.machinery.SourceFileLoader)
        or Path(str(spec.origin)).resolve() != dependency.origin
        or Path(str(dependency.module.__file__)).resolve() != dependency.origin
        or Path(str(dependency.module.__cached__)).resolve() != dependency.cached_path
    ):
        raise ReceiptGateError(
            "scanner_dependency",
            f"<dependency:{dependency.role}>",
            f"{dependency.role} loader identity changed during release scanning",
        )
    _verify_file_dependency(dependency.source, role=dependency.role)
    _verify_live_module_functions(dependency)
    if dependency.bytecode is None:
        if dependency.cached_path.exists():
            raise ReceiptGateError(
                "scanner_dependency",
                f"<dependency:{dependency.role}>",
                f"{dependency.role} bytecode cache appeared during release scanning",
            )
    else:
        _verify_file_dependency(
            dependency.bytecode,
            role=f"{dependency.role}_bytecode",
        )


def _safe_environment_record() -> dict[str, Any]:
    safe_values: dict[str, str | None] = {}
    for name in _SAFE_ENV_VALUE_KEYS:
        value = os.environ.get(name)
        if value is None:
            safe_values[name] = None
        elif len(value) <= 256 and not any(ord(char) < 32 for char in value):
            safe_values[name] = value
        else:
            safe_values[name] = f"sha256:{hashlib.sha256(value.encode()).hexdigest()}"

    hashed_presence: dict[str, dict[str, Any]] = {}
    hash_only_names = (*_HASH_ONLY_ENV_KEYS, *_leak_scan._TRUST_OVERRIDE_ENV_VARS)
    for name in hash_only_names:
        value = os.environ.get(name)
        hashed_presence[name] = {
            "present": value is not None,
            "nonempty": bool(value),
            "value_sha256": (
                hashlib.sha256(value.encode()).hexdigest() if value is not None else None
            ),
        }
    return {
        "capture_policy": "allowlisted-values-and-hash-only-influential-names-v1",
        "safe_values": safe_values,
        "hashed_presence": hashed_presence,
        "unlisted_environment_omitted": True,
    }


def _reject_code_injection_environment() -> None:
    for name in _HASH_ONLY_ENV_KEYS:
        if os.environ.get(name):
            raise ReceiptGateError(
                "scanner_dependency",
                f"<env:{name}>",
                "code-injection environment variable must be absent in release mode",
            )


def _snapshot_artifact(source: Path, destination: Path) -> tuple[str, int, _FileIdentity]:
    """Copy one stable source-file view and hash the bytes being copied."""

    flags = os.O_RDONLY | getattr(os, "O_CLOEXEC", 0) | getattr(os, "O_NOFOLLOW", 0)
    try:
        source_fd = os.open(source, flags)
    except OSError as exc:
        raise ReceiptGateError(
            "artifact_changed", str(source), "artifact could not be opened without links"
        ) from exc
    try:
        before = os.fstat(source_fd)
        identity = _file_identity(before)
        if not stat.S_ISREG(identity.mode):
            raise ReceiptGateError(
                "input_validation", str(source), "artifact is not a regular file"
            )
        destination_fd = os.open(
            destination,
            os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_CLOEXEC", 0),
            0o600,
        )
        digest = hashlib.sha256()
        copied = 0
        with os.fdopen(source_fd, "rb", closefd=False) as source_stream, os.fdopen(
            destination_fd, "wb"
        ) as destination_stream:
            while chunk := source_stream.read(_READ_CHUNK):
                copied += len(chunk)
                destination_stream.write(chunk)
                digest.update(chunk)
        after = os.fstat(source_fd)
    finally:
        os.close(source_fd)
    if _file_identity(after) != identity or copied != identity.size:
        raise ReceiptGateError(
            "artifact_changed", str(source), "artifact changed while its snapshot was created"
        )
    destination.chmod(0o400)
    return digest.hexdigest(), copied, identity


def _verify_original_artifact(
    source: Path, *, expected_sha256: str, expected_identity: _FileIdentity
) -> None:
    """Re-open the original path and prove it still names the snapshotted file."""

    flags = os.O_RDONLY | getattr(os, "O_CLOEXEC", 0) | getattr(os, "O_NOFOLLOW", 0)
    try:
        source_fd = os.open(source, flags)
    except OSError as exc:
        raise ReceiptGateError(
            "artifact_changed", str(source), "artifact path changed after snapshot"
        ) from exc
    try:
        before = os.fstat(source_fd)
        if _file_identity(before) != expected_identity:
            raise ReceiptGateError(
                "artifact_changed", str(source), "artifact identity changed after snapshot"
            )
        digest = hashlib.sha256()
        with os.fdopen(source_fd, "rb", closefd=False) as source_stream:
            while chunk := source_stream.read(_READ_CHUNK):
                digest.update(chunk)
        after = os.fstat(source_fd)
    finally:
        os.close(source_fd)
    if _file_identity(after) != expected_identity or digest.hexdigest() != expected_sha256:
        raise ReceiptGateError(
            "artifact_changed", str(source), "artifact content changed after snapshot"
        )


def _select_nm_path() -> Path | None:
    """Mirror leak_scan's fixed, ordered nm selection exactly."""

    return next((path for path in _NM_CANDIDATES if path.is_file()), None)


def _normalized_version_output(stdout: str, stderr: str) -> str:
    lines: list[str] = []
    for raw_line in f"{stdout}\n{stderr}".replace("\r\n", "\n").replace("\r", "\n").splitlines():
        line = " ".join(raw_line.split())
        if line:
            lines.append(line)
    return "\n".join(lines)


def _unavailable_nm(reason: str, *, path: Path | None = None) -> _ScannerDependency:
    return _ScannerDependency(
        record={
            "status": "unavailable",
            "path": str(path) if path is not None else None,
            "sha256": None,
            "version": None,
            "reason": reason,
        },
        path=None,
        sha256=None,
        version=None,
        identity=None,
    )


def _resolve_nm_dependency() -> _ScannerDependency:
    path = _select_nm_path()
    if path is None:
        return _unavailable_nm("fixed nm path not found")
    try:
        metadata = path.stat()
        if not stat.S_ISREG(metadata.st_mode):
            return _unavailable_nm("selected nm is not a regular file", path=path)
        binary_sha = _sha256_file(path)
        result = subprocess.run(  # noqa: S603 -- fixed absolute system-tool path.
            [str(path), "--version"],
            check=False,
            capture_output=True,
            text=True,
            timeout=10,
            env={"LANG": "C", "LC_ALL": "C"},
        )
        after_metadata = path.stat()
    except (OSError, subprocess.SubprocessError):
        return _unavailable_nm("selected nm could not be identified", path=path)
    if _file_identity(after_metadata) != _file_identity(metadata):
        return _unavailable_nm("selected nm changed while it was identified", path=path)
    version = _normalized_version_output(result.stdout, result.stderr)
    if result.returncode != 0:
        return _unavailable_nm("nm --version returned nonzero", path=path)
    if not version:
        return _unavailable_nm("nm --version returned no identity", path=path)
    return _ScannerDependency(
        record={
            "status": "available",
            "path": str(path),
            "sha256": binary_sha,
            "version": version,
            "reason": None,
        },
        path=path,
        sha256=binary_sha,
        version=version,
        identity=_file_identity(metadata),
    )


def _verify_nm_dependency(dependency: _ScannerDependency) -> None:
    if dependency.path is None:
        return
    try:
        before_metadata = dependency.path.stat()
        binary_sha = _sha256_file(dependency.path)
        result = subprocess.run(  # noqa: S603 -- fixed absolute system-tool path.
            [str(dependency.path), "--version"],
            check=False,
            capture_output=True,
            text=True,
            timeout=10,
            env={"LANG": "C", "LC_ALL": "C"},
        )
        after_metadata = dependency.path.stat()
    except (OSError, subprocess.SubprocessError) as exc:
        raise ReceiptGateError(
            "scanner_dependency", "<dependency:nm>", "nm changed during release scanning"
        ) from exc
    version = _normalized_version_output(result.stdout, result.stderr)
    if (
        result.returncode != 0
        or _file_identity(before_metadata) != dependency.identity
        or _file_identity(after_metadata) != dependency.identity
        or binary_sha != dependency.sha256
        or version != dependency.version
    ):
        raise ReceiptGateError(
            "scanner_dependency", "<dependency:nm>", "nm changed during release scanning"
        )


def _json_without_duplicate_keys(data: bytes, *, label: str) -> dict[str, Any]:
    def pairs_hook(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
        result: dict[str, Any] = {}
        for key, value in pairs:
            if key in result:
                raise ReceiptGateError(
                    "input_validation", label, f"duplicate JSON key {key!r}"
                )
            result[key] = value
        return result

    try:
        decoded = data.decode("utf-8")
        value = json.loads(decoded, object_pairs_hook=pairs_hook)
    except ReceiptGateError:
        raise
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise ReceiptGateError(
            "input_validation", label, f"invalid UTF-8 JSON ({exc.__class__.__name__})"
        ) from exc
    if not isinstance(value, dict):
        raise ReceiptGateError("input_validation", label, "JSON root is not an object")
    return value


def _require_safe_string(raw: dict[str, Any], key: str, *, label: str) -> str:
    value = raw.get(key)
    if not isinstance(value, str) or not value or value != value.strip():
        raise ReceiptGateError(
            "input_validation", label, f"{key} must be a nonempty trimmed string"
        )
    if not _SAFE_ID_RE.fullmatch(value):
        raise ReceiptGateError(
            "input_validation", label, f"{key} contains unsupported characters"
        )
    return value


def _load_expected_pack_record(
    path: Path,
) -> tuple[_leak_scan.ExpectedPack, dict[str, Any]]:
    try:
        data = path.read_bytes()
    except OSError as exc:
        raise ReceiptGateError(
            "input_validation", str(path), f"expected-pack descriptor is unreadable ({exc})"
        ) from exc
    raw = _json_without_duplicate_keys(data, label=str(path))
    pack_sha = raw.get("sha256")
    if not isinstance(pack_sha, str) or not _HEX64_RE.fullmatch(pack_sha):
        raise ReceiptGateError(
            "input_validation",
            str(path),
            "expected-pack sha256 must be 64 lowercase hexadecimal characters",
        )
    key_id = _require_safe_string(raw, "key_id", label=str(path))
    protection_profile = _require_safe_string(
        raw, "protection_profile", label=str(path)
    )

    pack_filename = raw.get("pack_filename")
    if pack_filename is not None:
        if (
            not isinstance(pack_filename, str)
            or not pack_filename.endswith(".mgrules")
            or PurePosixPath(pack_filename).name != pack_filename
            or "\\" in pack_filename
        ):
            raise ReceiptGateError(
                "input_validation",
                str(path),
                "pack_filename must be a plain .mgrules basename",
            )
    trust_digest = raw.get("trust_root_digest")
    if not isinstance(trust_digest, str) or not _HEX64_RE.fullmatch(trust_digest):
        raise ReceiptGateError(
            "input_validation",
            str(path),
            "trust_root_digest is required and must be 64 lowercase hexadecimal characters",
        )

    identity: dict[str, str] = {}
    for key in _PUBLIC_DESCRIPTOR_FIELDS:
        value = raw.get(key)
        if value is None:
            continue
        if not isinstance(value, str):
            raise ReceiptGateError(
                "input_validation", str(path), f"{key} must be a string when present"
            )
        if any(ord(char) < 32 or ord(char) == 127 for char in value) or len(value) > 512:
            raise ReceiptGateError(
                "input_validation",
                str(path),
                f"{key} contains control characters or exceeds the public-identity limit",
            )
        identity[key] = value
    expected = _leak_scan.ExpectedPack(
        sha256=pack_sha,
        key_id=key_id,
        protection_profile=protection_profile,
        trust_root_digest=trust_digest,
        rulepack_version=identity.get("rulepack_version"),
        engine_build_id=identity.get("engine_build_id"),
    )
    return expected, {
        "descriptor_path": str(path),
        "descriptor_sha256": hashlib.sha256(data).hexdigest(),
        "public_identity": identity,
    }


def _canonical_member_path(info: zipfile.ZipInfo) -> tuple[str, bool]:
    original = info.orig_filename
    if not original or "\x00" in original:
        raise ReceiptGateError(
            "archive_validation", "<archive>", "empty or NUL-containing member name"
        )
    if "\\" in original:
        raise ReceiptGateError(
            "archive_validation", original, "backslash member path is forbidden"
        )
    if original.startswith("/") or re.match(r"^[A-Za-z]:", original):
        raise ReceiptGateError(
            "archive_validation", original, "absolute member path is forbidden"
        )
    if unicodedata.normalize("NFC", original) != original:
        raise ReceiptGateError(
            "archive_validation", original, "member path must use NFC normalization"
        )

    is_dir = info.is_dir()
    path = original[:-1] if is_dir else original
    components = path.split("/")
    if not path or any(part in ("", ".", "..") for part in components):
        raise ReceiptGateError(
            "archive_validation",
            original,
            "empty, dot, or traversal member path component is forbidden",
        )
    if any(any(ord(char) < 32 or ord(char) == 127 for char in part) for part in components):
        raise ReceiptGateError(
            "archive_validation", original, "control character in member path"
        )
    if len(path.encode("utf-8")) > _MAX_MEMBER_NAME_BYTES or any(
        len(part.encode("utf-8")) > _MAX_COMPONENT_BYTES for part in components
    ):
        raise ReceiptGateError(
            "archive_validation", original, "member path exceeds safe length limits"
        )
    return path, is_dir


def _validate_member_type(info: zipfile.ZipInfo, path: str, is_dir: bool) -> None:
    if info.flag_bits & 0x1:
        raise ReceiptGateError("archive_validation", path, "encrypted member is forbidden")
    mode = (info.external_attr >> 16) & 0xFFFF
    kind = stat.S_IFMT(mode)
    if kind == stat.S_IFLNK:
        raise ReceiptGateError("archive_validation", path, "symbolic link is forbidden")
    allowed_kind = stat.S_IFDIR if is_dir else stat.S_IFREG
    if kind not in (0, allowed_kind):
        raise ReceiptGateError("archive_validation", path, "special member is forbidden")
    if is_dir and info.file_size:
        raise ReceiptGateError(
            "archive_validation", path, "directory member has a nonzero expanded size"
        )
    if info.file_size < 0 or info.file_size > _MAX_MEMBER_BYTES:
        raise ReceiptGateError(
            "archive_validation", path, "member expanded size exceeds the release limit"
        )
    if (
        info.file_size >= _RATIO_CHECK_MIN_BYTES
        and (info.compress_size == 0 or info.file_size / info.compress_size > _MAX_COMPRESSION_RATIO)
    ):
        raise ReceiptGateError(
            "archive_validation", path, "member compression ratio exceeds the release limit"
        )


def _validated_members(zf: zipfile.ZipFile) -> list[_Member]:
    infos = zf.infolist()
    if not infos:
        raise ReceiptGateError("artifact_structure", "<archive>", "archive has no entries")
    if len(infos) > _MAX_ENTRIES:
        raise ReceiptGateError(
            "archive_validation", "<archive>", "archive entry count exceeds the release limit"
        )

    members: list[_Member] = []
    collision_keys: dict[str, str] = {}
    prefix_spellings: dict[str, str] = {}
    files: set[str] = set()
    directories: set[str] = set()
    total_size = 0
    for info in infos:
        path, is_dir = _canonical_member_path(info)
        _validate_member_type(info, path, is_dir)
        components = path.split("/")
        for index in range(1, len(components) + 1):
            prefix = "/".join(components[:index])
            prefix_key = prefix.casefold()
            prior_prefix = prefix_spellings.get(prefix_key)
            if prior_prefix is not None and prior_prefix != prefix:
                raise ReceiptGateError(
                    "archive_validation",
                    path,
                    "case-colliding member path prefix "
                    f"(first spelling {prior_prefix!r}, conflicting spelling {prefix!r})",
                )
            prefix_spellings[prefix_key] = prefix
        collision_key = path.casefold()
        prior = collision_keys.get(collision_key)
        if prior is not None:
            raise ReceiptGateError(
                "archive_validation",
                path,
                f"duplicate or case-colliding member path (first entry {prior!r})",
            )
        collision_keys[collision_key] = path
        (directories if is_dir else files).add(path)
        total_size += info.file_size
        if total_size > _MAX_TOTAL_BYTES:
            raise ReceiptGateError(
                "archive_validation",
                "<archive>",
                "total expanded size exceeds the release limit",
            )
        members.append(_Member(info=info, path=path, is_dir=is_dir))

    if not files:
        raise ReceiptGateError(
            "artifact_structure", "<archive>", "archive has no regular file entries"
        )
    file_keys = {path.casefold(): path for path in files}
    directory_keys = {path.casefold(): path for path in directories}
    for file_path in sorted(files):
        file_key = file_path.casefold()
        if file_key in directory_keys:
            raise ReceiptGateError(
                "archive_validation",
                file_path,
                "member is both a file and a directory under case-folded path semantics",
            )
        parts = file_path.split("/")
        for index in range(1, len(parts)):
            parent = "/".join(parts[:index])
            parent_file = file_keys.get(parent.casefold())
            if parent_file is not None:
                raise ReceiptGateError(
                    "archive_validation",
                    file_path,
                    f"regular member {parent_file!r} is also a parent directory",
                )
    return sorted(members, key=lambda member: (member.path, member.is_dir))


def _validate_release_shape(
    artifact: Path, members: list[_Member], expected_record: dict[str, Any]
) -> None:
    files = [member.path for member in members if not member.is_dir]
    pack_paths = [path for path in files if path.endswith(".mgrules")]
    if len(pack_paths) != 1:
        raise ReceiptGateError(
            "artifact_structure",
            "<archive>",
            f"release artifact must contain exactly one .mgrules pack (found {len(pack_paths)})",
        )
    expected_filename = expected_record["public_identity"].get("pack_filename")
    if expected_filename and PurePosixPath(pack_paths[0]).name != expected_filename:
        raise ReceiptGateError(
            "artifact_structure",
            pack_paths[0],
            "protected pack basename does not match the expected-pack descriptor",
        )
    runtime_payloads = [
        member
        for member in members
        if not member.is_dir
        and member.info.file_size > 0
        and not member.path.endswith(".mgrules")
        and not PurePosixPath(member.path).name.startswith(".")
        and "metricguard" in PurePosixPath(member.path).parts
        and (
            PurePosixPath(member.path).suffix.lower() in _RUNTIME_MEMBER_SUFFIXES
            or PurePosixPath(member.path).name == "metricguard"
            or PurePosixPath(member.path).name.startswith("mg-")
        )
    ]
    if artifact.suffix == ".whl":
        wheel_metadata = [path for path in files if path.endswith(".dist-info/WHEEL")]
        if len(wheel_metadata) != 1:
            raise ReceiptGateError(
                "artifact_structure",
                "<archive>",
                "wheel must contain exactly one .dist-info/WHEEL file",
            )
        if not any(member.path.startswith("metricguard/") for member in runtime_payloads):
            raise ReceiptGateError(
                "artifact_structure", "<archive>", "wheel has no metricguard package payload"
            )
    elif not runtime_payloads:
        raise ReceiptGateError(
            "artifact_structure",
            "<archive>",
            "release ZIP has no non-pack MetricGuard runtime/package payload",
        )


def _feed_digest(digest: Any, value: bytes) -> None:
    digest.update(len(value).to_bytes(8, "big"))
    digest.update(value)


def _canonical_tree_digest(
    file_records: dict[str, tuple[int, str]], explicit_directories: set[str]
) -> str:
    directories = set(explicit_directories)
    for path in file_records:
        parts = path.split("/")
        directories.update("/".join(parts[:index]) for index in range(1, len(parts)))

    digest = hashlib.sha256(b"metricguard-extracted-tree-v1\x00")
    for path in sorted(directories):
        digest.update(b"D")
        _feed_digest(digest, path.encode("utf-8"))
    for path, (size, file_sha) in sorted(file_records.items()):
        digest.update(b"F")
        _feed_digest(digest, path.encode("utf-8"))
        _feed_digest(digest, str(size).encode("ascii"))
        _feed_digest(digest, file_sha.encode("ascii"))
    return digest.hexdigest()


def _extract_validated(
    zf: zipfile.ZipFile, members: list[_Member], destination: Path
) -> _ArchiveSummary:
    file_records: dict[str, tuple[int, str]] = {}
    explicit_directories: set[str] = set()
    total = 0
    for member in members:
        target = destination.joinpath(*member.path.split("/"))
        if member.is_dir:
            target.mkdir(parents=True, exist_ok=True)
            explicit_directories.add(member.path)
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        digest = hashlib.sha256()
        written = 0
        try:
            descriptor = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(descriptor, "wb") as output, zf.open(member.info, "r") as source:
                while chunk := source.read(_READ_CHUNK):
                    written += len(chunk)
                    if written > member.info.file_size or written > _MAX_MEMBER_BYTES:
                        raise ReceiptGateError(
                            "archive_validation",
                            member.path,
                            "member expanded beyond its declared safe size",
                        )
                    output.write(chunk)
                    digest.update(chunk)
        except ReceiptGateError:
            raise
        except (OSError, RuntimeError, zipfile.BadZipFile) as exc:
            raise ReceiptGateError(
                "archive_validation",
                member.path,
                f"member extraction failed ({exc.__class__.__name__})",
            ) from exc
        if written != member.info.file_size:
            raise ReceiptGateError(
                "archive_validation", member.path, "member expanded size does not match metadata"
            )
        total += written
        if total > _MAX_TOTAL_BYTES:
            raise ReceiptGateError(
                "archive_validation", "<archive>", "actual expanded size exceeds the release limit"
            )
        file_records[member.path] = (written, digest.hexdigest())

    return _ArchiveSummary(
        entry_count=len(members),
        file_count=len(file_records),
        uncompressed_bytes=total,
        extracted_tree_sha256=_canonical_tree_digest(
            file_records, explicit_directories
        ),
    )


def _logical_nested_path(outer: str, inner: str) -> str:
    return f"{outer}!{inner}" if inner != "<archive>" else outer


def _prefix_nested_error(error: ReceiptGateError, outer: str) -> ReceiptGateError:
    return ReceiptGateError(
        error.category,
        _logical_nested_path(outer, error.path),
        error.detail,
    )


def _is_descriptor_verified_pack(
    path: Path,
    relative: str,
    expected_pack: _leak_scan.ExpectedPack,
    verification: _leak_scan.RulepackVerificationMaterial,
) -> bool:
    """Return true only for a .mgrules payload bound to the pinned descriptor."""

    if not relative.lower().endswith(".mgrules"):
        return False
    return not _leak_scan._scan_mgrules(relative, path, expected_pack, verification)


def _content_archive_files(
    root: Path,
    expected_pack: _leak_scan.ExpectedPack,
    verification: _leak_scan.RulepackVerificationMaterial,
) -> list[tuple[Path, str]]:
    """Discover every nested ZIP by bytes, independent of its filename.

    The descriptor-verified rulepack is the sole opaque-container exception.
    An invalid or unrelated ``.mgrules`` file is still inspected recursively
    when its bytes form a ZIP.
    """

    candidates: list[tuple[Path, str]] = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames.sort()
        for filename in sorted(filenames):
            path = Path(dirpath) / filename
            relative = path.relative_to(root).as_posix()
            if _is_descriptor_verified_pack(
                path,
                relative,
                expected_pack,
                verification,
            ):
                continue
            try:
                is_archive = zipfile.is_zipfile(path)
            except OSError as exc:
                raise ReceiptGateError(
                    "archive_validation",
                    relative,
                    f"nested archive probe failed ({exc.__class__.__name__})",
                ) from exc
            if is_archive:
                candidates.append((path, relative))
    return candidates


def _require_nm_for_extensions(
    root: Path, dependency: _ScannerDependency, *, logical_outer: str = ""
) -> None:
    if dependency.path is not None:
        return
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames.sort()
        for filename in sorted(filenames):
            path = Path(dirpath) / filename
            relative = path.relative_to(root).as_posix()
            # The scanner only invokes nm for engine-owned extension paths,
            # but the release wrapper is intentionally stricter when the tool
            # is absent: no standard Python-extension payload anywhere in the
            # managed artifact may receive an unproved release PASS.
            extension_probe = f"metricguard/{PurePosixPath(relative).name}"
            if _leak_scan._python_extension_init_marker(extension_probe) is None:
                continue
            logical_path = (
                _logical_nested_path(logical_outer, relative)
                if logical_outer
                else relative
            )
            raise ReceiptGateError(
                "scanner_dependency",
                logical_path,
                "compiled Python extension requires an available, identified nm",
            )


def _scan_nested_archives(
    root: Path,
    nested_workspace: Path,
    *,
    expected_pack: _leak_scan.ExpectedPack,
    verification: _leak_scan.RulepackVerificationMaterial,
    interpreted_allowlist: frozenset[str],
    nm_dependency: _ScannerDependency,
    budget: _ArchiveBudget,
    logical_outer: str = "",
    depth: int = 0,
) -> list[_leak_scan.Finding]:
    """Recursively validate, materialize, and scan content-detected ZIPs.

    A ``.mgrules`` payload is opaque only when its bytes and public identity
    match the pinned descriptor. Every other ZIP is traversed regardless of
    suffix so path validation, budgets, and scanner dependencies cannot be
    bypassed by renaming the container.
    """

    findings: list[_leak_scan.Finding] = []
    for archive_path, relative in _content_archive_files(
        root,
        expected_pack,
        verification,
    ):
        logical_archive = _logical_nested_path(logical_outer, relative) if logical_outer else relative
        budget.register_archive(logical_path=logical_archive)
        if depth >= _MAX_NESTED_DEPTH:
            raise ReceiptGateError(
                "archive_validation",
                logical_archive,
                f"managed archive nesting exceeds the maximum depth {_MAX_NESTED_DEPTH}",
            )
        nested_stream = None
        try:
            nested_stream = archive_path.open("rb")
            _leak_scan._preflight_zip_stream(
                nested_stream,
                os.fstat(nested_stream.fileno()).st_size,
            )
            nested_stream.seek(0)
            nested_archive = zipfile.ZipFile(nested_stream, "r")
        except (OSError, ValueError, zipfile.BadZipFile) as exc:
            if nested_stream is not None:
                nested_stream.close()
            raise ReceiptGateError(
                "archive_validation",
                logical_archive,
                f"managed ZIP payload is unreadable ({exc.__class__.__name__})",
            ) from exc
        with nested_stream, nested_archive:
            try:
                members = _validated_members(nested_archive)
            except ReceiptGateError as exc:
                raise _prefix_nested_error(exc, logical_archive) from exc
            budget.consume_members(members, logical_path=logical_archive)
            destination = nested_workspace / f"archive-{budget.archive_count:06d}"
            destination.mkdir(parents=True)
            try:
                _extract_validated(nested_archive, members, destination)
            except ReceiptGateError as exc:
                raise _prefix_nested_error(exc, logical_archive) from exc

        _require_nm_for_extensions(
            destination, nm_dependency, logical_outer=logical_archive
        )
        nested_findings = _leak_scan.scan_artifact(
            destination,
            mode="release",
            expected_pack=expected_pack,
            rulepack_verification=verification,
            interpreted_allowlist=interpreted_allowlist,
        )
        findings.extend(
            _leak_scan.Finding(
                _logical_nested_path(logical_archive, finding.path),
                finding.category,
                finding.detail,
            )
            for finding in nested_findings
        )
        findings.extend(
            _scan_nested_archives(
                destination,
                nested_workspace,
                expected_pack=expected_pack,
                verification=verification,
                interpreted_allowlist=interpreted_allowlist,
                nm_dependency=nm_dependency,
                budget=budget,
                logical_outer=logical_archive,
                depth=depth + 1,
            )
        )
    return findings


def _identity_record(path: Path) -> dict[str, str]:
    return {"path": str(path), "sha256": _sha256_file(path)}


def _finding_record(finding: Any) -> dict[str, str]:
    return {
        "category": str(finding.category),
        "path": str(finding.path),
        "detail": str(finding.detail),
    }


def _reject_evidence_alias(
    path: Path, protected_inputs: tuple[_ProtectedInput, ...]
) -> None:
    """Refuse an existing output that names any release input inode."""

    try:
        output_metadata = path.lstat()
    except FileNotFoundError:
        return
    except OSError as exc:
        raise ReceiptGateError(
            "input_validation",
            str(path),
            "evidence output identity could not be verified",
        ) from exc
    if stat.S_ISLNK(output_metadata.st_mode):
        raise ReceiptGateError(
            "input_validation", str(path), "evidence output must not be a symbolic link"
        )
    if not stat.S_ISREG(output_metadata.st_mode):
        raise ReceiptGateError(
            "input_validation", str(path), "existing evidence output is not a regular file"
        )

    output_identity = (output_metadata.st_dev, output_metadata.st_ino)
    for protected in protected_inputs:
        try:
            protected_metadata = protected.path.stat()
        except OSError as exc:
            raise ReceiptGateError(
                "input_validation",
                protected.display,
                "release input identity could not be verified",
            ) from exc
        if output_identity == (protected_metadata.st_dev, protected_metadata.st_ino):
            raise ReceiptGateError(
                "input_validation",
                str(path),
                f"evidence output aliases release input {protected.display}",
            )


def _write_receipt(
    path: Path,
    receipt: dict[str, Any],
    *,
    protected_inputs: tuple[_ProtectedInput, ...] = (),
) -> None:
    """Atomically replace evidence without ever truncating its prior inode."""

    path.parent.mkdir(parents=True, exist_ok=True)
    _reject_evidence_alias(path, protected_inputs)
    payload = (json.dumps(receipt, indent=2, sort_keys=True) + "\n").encode("utf-8")
    temp_fd, temp_name = tempfile.mkstemp(
        dir=path.parent,
        prefix=f".{path.name}.",
        suffix=".tmp",
    )
    temp_path = Path(temp_name)
    try:
        os.fchmod(temp_fd, 0o600)
        with os.fdopen(temp_fd, "wb") as stream:
            temp_fd = -1
            stream.write(payload)
            stream.flush()
            os.fsync(stream.fileno())
        # A hostile hardlink may have appeared while the gate was scanning or
        # while the temporary receipt was being serialized.  Refuse it; do not
        # rely on atomic replacement alone to hide an input/output collision.
        _reject_evidence_alias(path, protected_inputs)
        os.replace(temp_path, path)
    finally:
        if temp_fd >= 0:
            os.close(temp_fd)
        temp_path.unlink(missing_ok=True)


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("artifact", type=Path, help="exact .whl or .zip release artifact")
    parser.add_argument("--expected-pack", type=Path, required=True)
    parser.add_argument("--compile-policy", type=Path, required=True)
    parser.add_argument("--rulepack-public-key-file", type=Path, required=True)
    parser.add_argument("--rulepack-obfuscation-key-file", type=Path, required=True)
    parser.add_argument("--mode", choices=("release",), required=True)
    parser.add_argument("--evidence-json", type=Path, required=True)
    return parser


def _main_impl(argv: list[str]) -> int:
    args = _parser().parse_args(argv)
    wrapper_path = Path(__file__).resolve()
    scanner_path = Path(_leak_scan.__file__).resolve()
    compile_policy_impl_path = Path(_compile_policy.__file__).resolve()
    rulepack_verifier_path = Path(_leak_scan._rulepack.__file__).resolve()
    python_invoked_path = Path(sys.executable).absolute()
    python_resolved_path = python_invoked_path.resolve()
    wrapper_dependency = _bind_file_dependency(wrapper_path, role="receipt_wrapper")
    scanner_dependency = _bind_python_module(
        _leak_scan,
        scanner_path,
        role="leak_scanner",
    )
    compile_policy_dependency = _bind_python_module(
        _compile_policy,
        compile_policy_impl_path,
        role="compile_policy_loader",
    )
    rulepack_dependency = _bind_python_module(
        _leak_scan._rulepack,
        rulepack_verifier_path,
        role="rulepack_verifier",
    )
    python_dependency = _bind_file_dependency(
        python_resolved_path,
        role="python_interpreter",
        extra={
            "invoked_path": str(python_invoked_path),
            "implementation": platform.python_implementation(),
            "version": platform.python_version(),
            "cache_tag": sys.implementation.cache_tag,
            "flags": {
                "ignore_environment": sys.flags.ignore_environment,
                "isolated": sys.flags.isolated,
                "no_user_site": sys.flags.no_user_site,
                "optimize": sys.flags.optimize,
            },
        },
    )
    protected_input_list = [
        _ProtectedInput(wrapper_path, str(wrapper_path)),
        _ProtectedInput(scanner_path, str(scanner_path)),
        _ProtectedInput(compile_policy_impl_path, str(compile_policy_impl_path)),
        _ProtectedInput(rulepack_verifier_path, str(rulepack_verifier_path)),
        _ProtectedInput(python_resolved_path, str(python_resolved_path)),
    ]
    for module_dependency in (
        scanner_dependency,
        compile_policy_dependency,
        rulepack_dependency,
    ):
        if module_dependency.bytecode is not None:
            protected_input_list.append(
                _ProtectedInput(
                    module_dependency.cached_path,
                    str(module_dependency.cached_path),
                )
            )
    protected_inputs = tuple(protected_input_list)
    artifact_arg = args.artifact.expanduser()
    expected_arg = args.expected_pack.expanduser()
    policy_arg = args.compile_policy.expanduser()
    public_key_arg = args.rulepack_public_key_file.expanduser()
    obfuscation_key_arg = args.rulepack_obfuscation_key_file.expanduser()
    evidence_arg = args.evidence_json.expanduser()
    if evidence_arg.is_symlink():
        print("LEAK SCAN RECEIPT FAILED: evidence output is a symbolic link", file=sys.stderr)
        return 2
    evidence_path = evidence_arg.resolve()

    # Secret paths and the ambient environment are intentionally not rendered
    # as an "exact replay" command. The receipt binds key digests and an
    # allowlisted environment record instead.
    redacted_argv = [
        str(wrapper_path),
        str(artifact_arg.resolve()),
        "--expected-pack",
        str(expected_arg.resolve()),
        "--compile-policy",
        str(policy_arg.resolve()),
        "--rulepack-public-key-file",
        "<caller-bound-public-key-file>",
        "--rulepack-obfuscation-key-file",
        "<caller-bound-secret-key-file>",
        "--mode",
        args.mode,
        "--evidence-json",
        str(evidence_path),
    ]
    nm_dependency = _resolve_nm_dependency()
    environment_before = _safe_environment_record()
    receipt: dict[str, Any] = {
        "schema_version": 2,
        "verdict": "FAIL",
        "failure_class": "input_validation",
        "artifact": {
            "path": str(artifact_arg.resolve()),
            "sha256": None,
            "size_bytes": None,
            "format": None,
            "entry_count": None,
            "file_count": None,
            "uncompressed_bytes": None,
            "extracted_tree_sha256": None,
            "managed_nested_archive_count": None,
            "recursive_entry_count": None,
            "recursive_uncompressed_bytes": None,
            "scan_source": "private digest-bound snapshot",
            "original_reverified": False,
        },
        "scanner": scanner_dependency.record,
        "scanner_dependencies": {
            "compile_policy_loader": compile_policy_dependency.record,
            "nm": nm_dependency.record,
            "rulepack_verifier": rulepack_dependency.record,
        },
        "wrapper": wrapper_dependency.record,
        "runtime": {"python": python_dependency.record},
        "environment": environment_before,
        "expected_pack": None,
        "compile_policy": None,
        "rulepack_verification": None,
        "invocation": {
            "argv_redacted": redacted_argv,
            "replay_complete": False,
            "omissions": [
                "rulepack key file paths and secret bytes",
                "unlisted ambient environment",
                "private temporary workspace paths",
            ],
        },
        "findings": [],
    }

    exit_code = 2
    try:
        _reject_code_injection_environment()
        if artifact_arg.is_symlink():
            raise ReceiptGateError(
                "input_validation", str(artifact_arg), "artifact must not be a symbolic link"
            )
        if public_key_arg.is_symlink() or obfuscation_key_arg.is_symlink():
            raise ReceiptGateError(
                "input_validation",
                "<rulepack-key-files>",
                "rulepack key files must not be symbolic links",
            )
        artifact = artifact_arg.resolve(strict=True)
        protected_inputs += (_ProtectedInput(artifact, str(artifact)),)
        expected_path = expected_arg.resolve(strict=True)
        protected_inputs += (_ProtectedInput(expected_path, str(expected_path)),)
        policy_path = policy_arg.resolve(strict=True)
        protected_inputs += (_ProtectedInput(policy_path, str(policy_path)),)
        public_key_path = public_key_arg.resolve(strict=True)
        obfuscation_key_path = obfuscation_key_arg.resolve(strict=True)
        protected_inputs += (
            _ProtectedInput(public_key_path, "<rulepack-public-key-file>"),
            _ProtectedInput(
                obfuscation_key_path,
                "<rulepack-obfuscation-key-file>",
            ),
        )
        if not artifact.is_file() or artifact.suffix not in (".whl", ".zip"):
            raise ReceiptGateError(
                "input_validation", str(artifact), "artifact must be a regular .whl or .zip file"
            )
        _reject_evidence_alias(evidence_path, protected_inputs)
        canonical_implementations = {
            "leak_scanner": (_REPO_ROOT / "scripts/factory/leak_scan.py").resolve(
                strict=True
            ),
            "compile_policy_loader": (
                _REPO_ROOT / "scripts/factory/compile_policy.py"
            ).resolve(strict=True),
            "rulepack_verifier": (_REPO_ROOT / "metricguard/core/rulepack.py").resolve(
                strict=True
            ),
        }
        actual_implementations = {
            "leak_scanner": scanner_path,
            "compile_policy_loader": compile_policy_impl_path,
            "rulepack_verifier": rulepack_verifier_path,
        }
        for role, canonical_path in canonical_implementations.items():
            if actual_implementations[role] != canonical_path:
                raise ReceiptGateError(
                    "scanner_dependency",
                    f"<dependency:{role}>",
                    f"release mode imported a non-canonical {role} implementation",
                )
        try:
            canonical_policy_path = CANONICAL_COMPILE_POLICY_PATH.resolve(strict=True)
        except OSError as exc:
            raise ReceiptGateError(
                "input_validation",
                str(CANONICAL_COMPILE_POLICY_PATH),
                "canonical release compile policy is unavailable",
            ) from exc
        if policy_path != canonical_policy_path:
            raise ReceiptGateError(
                "input_validation",
                str(policy_path),
                "release mode requires the canonical repository compile policy "
                f"at {canonical_policy_path}",
            )

        expected, expected_record = _load_expected_pack_record(expected_path)
        receipt["expected_pack"] = expected_record
        compile_policy = load_compile_policy(policy_path)
        receipt["compile_policy"] = compile_policy.evidence_record()
        verification = _leak_scan.load_rulepack_verification_material(
            public_key_path,
            obfuscation_key_path,
        )
        receipt["rulepack_verification"] = verification.evidence_record()

        with tempfile.TemporaryDirectory(prefix="mg-leak-receipt-") as temp_name:
            workspace = Path(temp_name)
            snapshot = workspace / f"artifact-snapshot{artifact.suffix}"
            artifact_sha, artifact_size, artifact_identity = _snapshot_artifact(
                artifact, snapshot
            )
            receipt["artifact"].update(
                {
                    "path": str(artifact),
                    "sha256": artifact_sha,
                    "size_bytes": artifact_size,
                    "format": "wheel" if artifact.suffix == ".whl" else "zip",
                }
            )

            archive_stream = None
            try:
                archive_stream = snapshot.open("rb")
                _leak_scan._preflight_zip_stream(
                    archive_stream,
                    os.fstat(archive_stream.fileno()).st_size,
                )
                archive_stream.seek(0)
                archive = zipfile.ZipFile(archive_stream, "r")
            except (OSError, ValueError, zipfile.BadZipFile) as exc:
                if archive_stream is not None:
                    archive_stream.close()
                raise ReceiptGateError(
                    "archive_validation",
                    str(artifact),
                    f"artifact is not a readable ZIP archive ({exc.__class__.__name__})",
                ) from exc
            budget = _ArchiveBudget()
            with archive_stream, archive:
                members = _validated_members(archive)
                budget.consume(members, logical_path="<archive>")
                _validate_release_shape(artifact, members, expected_record)
                extracted = workspace / "artifact"
                extracted.mkdir()
                summary = _extract_validated(archive, members, extracted)

            receipt["artifact"].update(
                {
                    "entry_count": summary.entry_count,
                    "file_count": summary.file_count,
                    "uncompressed_bytes": summary.uncompressed_bytes,
                    "extracted_tree_sha256": summary.extracted_tree_sha256,
                    "managed_nested_archive_count": 0,
                    "recursive_entry_count": budget.entry_count,
                    "recursive_uncompressed_bytes": budget.expanded_bytes,
                }
            )
            _require_nm_for_extensions(extracted, nm_dependency)
            scanner_findings = _leak_scan.scan_artifact(
                extracted,
                mode="release",
                expected_pack=expected,
                rulepack_verification=verification,
                interpreted_allowlist=compile_policy.interpreted_paths,
            )
            nested_workspace = workspace / "nested"
            nested_workspace.mkdir()
            try:
                scanner_findings.extend(
                    _scan_nested_archives(
                        extracted,
                        nested_workspace,
                        expected_pack=expected,
                        verification=verification,
                        interpreted_allowlist=compile_policy.interpreted_paths,
                        nm_dependency=nm_dependency,
                        budget=budget,
                    )
                )
                scanner_findings = sorted(set(scanner_findings))
            finally:
                # Preserve partial deterministic accounting even when a nested
                # archive fails validation or requires an unavailable scanner
                # dependency after it has consumed the global archive budget.
                receipt["artifact"].update(
                    {
                        "managed_nested_archive_count": budget.archive_count - 1,
                        "recursive_entry_count": budget.entry_count,
                        "recursive_uncompressed_bytes": budget.expanded_bytes,
                    }
                )
            _verify_nm_dependency(nm_dependency)
            verification.verify_unchanged()
            for dependency in (
                scanner_dependency,
                compile_policy_dependency,
                rulepack_dependency,
            ):
                _verify_python_module(dependency)
            for role, dependency in (
                ("receipt_wrapper", wrapper_dependency),
                ("python_interpreter", python_dependency),
            ):
                _verify_file_dependency(dependency, role=role)
            if _safe_environment_record() != environment_before:
                raise ReceiptGateError(
                    "scanner_dependency",
                    "<dependency:environment>",
                    "allowlisted or influential environment changed during release scanning",
                )
            _verify_original_artifact(
                artifact,
                expected_sha256=artifact_sha,
                expected_identity=artifact_identity,
            )
            receipt["artifact"]["original_reverified"] = True

        receipt["findings"] = [_finding_record(item) for item in scanner_findings]
        if scanner_findings:
            receipt["failure_class"] = "scanner_findings"
            exit_code = 1
        else:
            receipt["verdict"] = "PASS"
            receipt["failure_class"] = None
            exit_code = 0
    except ReceiptGateError as exc:
        receipt["failure_class"] = exc.category
        receipt["findings"] = [
            {"category": exc.category, "path": exc.path, "detail": exc.detail}
        ]
    except (OSError, ValueError) as exc:
        receipt["findings"] = [
            {
                "category": "input_validation",
                "path": "<input>",
                "detail": f"release input rejected ({exc.__class__.__name__})",
            }
        ]
    except Exception as exc:  # noqa: BLE001 -- fail closed and preserve a receipt.
        receipt["failure_class"] = "gate_error"
        receipt["findings"] = [
            {
                "category": "gate_error",
                "path": "<gate>",
                "detail": f"release gate failed closed ({exc.__class__.__name__})",
            }
        ]

    try:
        _write_receipt(
            evidence_path,
            receipt,
            protected_inputs=protected_inputs,
        )
    except (OSError, ReceiptGateError) as exc:
        print(f"LEAK SCAN RECEIPT FAILED: evidence write rejected ({exc})", file=sys.stderr)
        return 2
    for finding in receipt["findings"]:
        print(f"{finding['category']}\t{finding['path']}\t{finding['detail']}")
    if receipt["verdict"] == "PASS":
        print(f"LEAK SCAN RECEIPT PASSED: {evidence_path}")
    else:
        print(f"LEAK SCAN RECEIPT FAILED: {evidence_path}")
    return exit_code


def _main(argv: list[str]) -> int:
    """Run the gate and preserve a minimal receipt for bootstrap failures."""

    try:
        return _main_impl(argv)
    except ReceiptGateError as exc:
        args = _parser().parse_args(argv)
        evidence_arg = args.evidence_json.expanduser()
        if evidence_arg.is_symlink():
            print(
                "LEAK SCAN RECEIPT FAILED: evidence output is a symbolic link",
                file=sys.stderr,
            )
            return 2
        evidence_path = evidence_arg.resolve()
        protected: list[_ProtectedInput] = []
        for raw_path, display in (
            (args.artifact, str(args.artifact)),
            (args.expected_pack, str(args.expected_pack)),
            (args.compile_policy, str(args.compile_policy)),
            (args.rulepack_public_key_file, "<rulepack-public-key-file>"),
            (
                args.rulepack_obfuscation_key_file,
                "<rulepack-obfuscation-key-file>",
            ),
        ):
            try:
                resolved = raw_path.expanduser().resolve(strict=True)
            except OSError:
                continue
            protected.append(_ProtectedInput(resolved, display))
        receipt = {
            "schema_version": 2,
            "verdict": "FAIL",
            "failure_class": exc.category,
            "bootstrap_failure": True,
            "invocation": {
                "replay_complete": False,
                "key_paths_and_secret_bytes_omitted": True,
            },
            "findings": [
                {"category": exc.category, "path": exc.path, "detail": exc.detail}
            ],
        }
        try:
            _write_receipt(
                evidence_path,
                receipt,
                protected_inputs=tuple(protected),
            )
        except (OSError, ReceiptGateError) as write_exc:
            print(
                f"LEAK SCAN RECEIPT FAILED: evidence write rejected ({write_exc})",
                file=sys.stderr,
            )
            return 2
        print(f"LEAK SCAN RECEIPT FAILED: {evidence_path}")
        return 2


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(_main(sys.argv[1:]))
