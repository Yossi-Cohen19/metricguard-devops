#!/usr/bin/env python3
"""Fail-closed identity checks for protected native release artifacts.

The protected wheel filename is not evidence of the payload architecture.  This
module parses the native object headers with the Python standard library and
binds each accepted file to its bytes, format, and machine in the assembly
receipt.  Only thin 64-bit Mach-O and 64-bit ELF objects are accepted by the
current release matrix.
"""

from __future__ import annotations

import hashlib
import os
import re
import stat
from dataclasses import dataclass
from pathlib import Path
from typing import Any

SHA256_RE = re.compile(r"^[0-9a-f]{64}$")


class NativeArtifactError(ValueError):
    """Raised when native artifact identity cannot be proven."""


@dataclass(frozen=True)
class NativeTarget:
    """Expected native object identity for one supported wheel platform."""

    binary_format: str
    machine: str


SUPPORTED_PLATFORM_TARGETS: dict[str, NativeTarget] = {
    "macosx_14_0_arm64": NativeTarget("Mach-O", "arm64"),
    "macosx_15_0_x86_64": NativeTarget("Mach-O", "x86_64"),
    "manylinux_2_28_aarch64": NativeTarget("ELF", "arm64"),
    "manylinux_2_28_x86_64": NativeTarget("ELF", "x86_64"),
}

_MACHO_64_MAGICS: dict[bytes, str] = {
    b"\xcf\xfa\xed\xfe": "little",
    b"\xfe\xed\xfa\xcf": "big",
}
_MACHO_UNSUPPORTED_MAGICS = frozenset(
    {
        b"\xce\xfa\xed\xfe",  # thin 32-bit, little endian
        b"\xfe\xed\xfa\xce",  # thin 32-bit, big endian
        b"\xca\xfe\xba\xbe",  # FAT_MAGIC
        b"\xbe\xba\xfe\xca",  # FAT_CIGAM
        b"\xca\xfe\xba\xbf",  # FAT_MAGIC_64
        b"\xbf\xba\xfe\xca",  # FAT_CIGAM_64
    }
)
_MACHO_CPU_TYPES = {
    0x01000007: "x86_64",
    0x0100000C: "arm64",
}
_ELF_MACHINES = {
    62: "x86_64",
    183: "arm64",
}

_READ_CHUNK_SIZE = 1024 * 1024


@dataclass(frozen=True)
class _BoundFileSnapshot:
    """Bytes and metadata observed through one inode-bound descriptor."""

    header: bytes
    size_bytes: int
    sha256: str


def _stable_stat_identity(value: os.stat_result) -> tuple[int, ...]:
    """Return metadata that must not change during an identity read.

    Access time is intentionally excluded because reading the descriptor may
    update it.  Ctime is included so same-size in-place writes cannot be hidden
    merely by restoring mtime.
    """

    return (
        value.st_dev,
        value.st_ino,
        value.st_mode,
        value.st_nlink,
        value.st_size,
        value.st_mtime_ns,
        value.st_ctime_ns,
    )


def _require_regular_single_link(
    value: os.stat_result,
    *,
    path: Path,
) -> None:
    if not stat.S_ISREG(value.st_mode):
        raise NativeArtifactError(f"artifact is not a regular non-symlink file: {path}")
    if value.st_nlink != 1:
        raise NativeArtifactError(
            f"artifact must have exactly one hard link, observed {value.st_nlink}: {path}"
        )


def _read_bound_file(path: Path) -> _BoundFileSnapshot:
    """Read and hash ``path`` through one stable ``O_NOFOLLOW`` descriptor."""

    nofollow = getattr(os, "O_NOFOLLOW", None)
    if nofollow is None:
        raise NativeArtifactError(
            "this platform cannot prove artifact identity because O_NOFOLLOW is unavailable"
        )

    try:
        path_before = os.lstat(path)
    except OSError as exc:
        raise NativeArtifactError(f"cannot lstat artifact {path}: {exc}") from exc
    _require_regular_single_link(path_before, path=path)

    flags = os.O_RDONLY | nofollow | getattr(os, "O_CLOEXEC", 0)
    try:
        descriptor = os.open(path, flags)
    except OSError as exc:
        raise NativeArtifactError(
            f"cannot open regular non-symlink artifact {path}: {exc}"
        ) from exc

    try:
        descriptor_before = os.fstat(descriptor)
        _require_regular_single_link(descriptor_before, path=path)
        if _stable_stat_identity(path_before) != _stable_stat_identity(descriptor_before):
            raise NativeArtifactError(f"artifact changed before it could be opened: {path}")

        digest = hashlib.sha256()
        header = bytearray()
        observed_size = 0
        while True:
            chunk = os.read(descriptor, _READ_CHUNK_SIZE)
            if not chunk:
                break
            if len(header) < 64:
                header.extend(chunk[: 64 - len(header)])
            digest.update(chunk)
            observed_size += len(chunk)

        descriptor_after = os.fstat(descriptor)
        if _stable_stat_identity(descriptor_before) != _stable_stat_identity(descriptor_after):
            raise NativeArtifactError(f"artifact changed while it was being read: {path}")
        _require_regular_single_link(descriptor_after, path=path)
        if observed_size != descriptor_after.st_size:
            raise NativeArtifactError(
                f"artifact read size {observed_size} does not match stat size "
                f"{descriptor_after.st_size}: {path}"
            )

        path_after = os.lstat(path)
        _require_regular_single_link(path_after, path=path)
        if _stable_stat_identity(descriptor_after) != _stable_stat_identity(path_after):
            raise NativeArtifactError(
                f"artifact path no longer names the file that was read: {path}"
            )

        return _BoundFileSnapshot(
            header=bytes(header),
            size_bytes=observed_size,
            sha256=digest.hexdigest(),
        )
    except NativeArtifactError:
        raise
    except OSError as exc:
        raise NativeArtifactError(f"cannot read stable artifact {path}: {exc}") from exc
    finally:
        os.close(descriptor)


def sha256_file(path: Path) -> str:
    """Return a streaming SHA-256 bound to one stable file descriptor."""

    return _read_bound_file(path).sha256


def validate_expected_sha256(value: str, *, label: str) -> str:
    """Validate an explicit lowercase SHA-256 argument."""

    if not isinstance(value, str) or not SHA256_RE.fullmatch(value):
        raise NativeArtifactError(f"{label} must be exactly 64 lowercase hex characters")
    return value


def _parse_macho(header: bytes, path: Path) -> tuple[str, str]:
    magic = header[:4]
    if magic in _MACHO_UNSUPPORTED_MAGICS:
        raise NativeArtifactError(
            f"{path}: unsupported Mach-O shape (fat/universal and 32-bit objects are forbidden)"
        )
    byteorder = _MACHO_64_MAGICS.get(magic)
    if byteorder is None:
        raise NativeArtifactError(f"{path}: unknown native object magic {magic.hex()}")
    if len(header) < 32:
        raise NativeArtifactError(f"{path}: truncated 64-bit Mach-O header")
    cpu_type = int.from_bytes(header[4:8], byteorder=byteorder, signed=False)
    machine = _MACHO_CPU_TYPES.get(cpu_type)
    if machine is None:
        raise NativeArtifactError(f"{path}: unsupported Mach-O CPU type 0x{cpu_type:08x}")
    return "Mach-O", machine


def _parse_elf(header: bytes, path: Path) -> tuple[str, str]:
    if len(header) < 64:
        raise NativeArtifactError(f"{path}: truncated ELF64 header")
    if header[4] != 2:
        raise NativeArtifactError(f"{path}: only 64-bit ELF objects are accepted")
    if header[5] == 1:
        byteorder = "little"
    elif header[5] == 2:
        byteorder = "big"
    else:
        raise NativeArtifactError(f"{path}: invalid ELF data encoding {header[5]}")
    if header[6] != 1:
        raise NativeArtifactError(f"{path}: invalid ELF identification version {header[6]}")
    object_version = int.from_bytes(header[20:24], byteorder=byteorder, signed=False)
    if object_version != 1:
        raise NativeArtifactError(f"{path}: invalid ELF object version {object_version}")
    header_size = int.from_bytes(header[52:54], byteorder=byteorder, signed=False)
    if header_size < 64:
        raise NativeArtifactError(f"{path}: invalid ELF64 header size {header_size}")
    machine_id = int.from_bytes(header[18:20], byteorder=byteorder, signed=False)
    machine = _ELF_MACHINES.get(machine_id)
    if machine is None:
        raise NativeArtifactError(f"{path}: unsupported ELF machine {machine_id}")
    return "ELF", machine


def inspect_native_artifact(
    path: Path,
    *,
    target: NativeTarget,
    relpath: str,
) -> dict[str, Any]:
    """Parse, target-check, and hash one native artifact."""

    snapshot = _read_bound_file(path)
    header = snapshot.header

    if header.startswith(b"\x7fELF"):
        binary_format, machine = _parse_elf(header, path)
    else:
        binary_format, machine = _parse_macho(header, path)
    if (binary_format, machine) != (target.binary_format, target.machine):
        raise NativeArtifactError(
            f"{path}: native identity {binary_format}/{machine} does not match "
            f"target {target.binary_format}/{target.machine}"
        )
    return {
        "path": relpath,
        "format": binary_format,
        "machine": machine,
        "size_bytes": snapshot.size_bytes,
        "sha256": snapshot.sha256,
    }
