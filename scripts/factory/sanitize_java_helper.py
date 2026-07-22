#!/usr/bin/env python3
"""Deterministically remove unsupported JNA natives from a staged Java helper.

The tracked Java SSA helper is a shaded JAR containing JNA's native dispatch
library for 28 platform/architecture pairs.  MetricGuard's release matrix only
supports macOS and Linux on arm64 and x86_64.  This packaging-only transform
therefore retains exactly those four resources in a *staged copy* while
leaving the tracked source JAR untouched.

The complete JNA input inventory is source-bound below.  A missing, additional,
or changed native is a hard failure requiring a fresh review.  The output is a
canonical ZIP_STORED JAR so identical input plus SOURCE_DATE_EPOCH yields
identical bytes independently of zlib versions.
"""

from __future__ import annotations

import argparse
import binascii
import hashlib
import io
import json
import os
import re
import stat
import struct
import sys
import tempfile
import unicodedata
import zipfile
import zlib
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, NoReturn

SCHEMA_VERSION = 1
RECEIPT_KIND = "JAVA_HELPER_JNA_SANITIZATION_RECEIPT"
REPO_ROOT = Path(__file__).resolve().parents[2]
CANONICAL_SOURCE_JAR = (
    REPO_ROOT / "metricguard" / "scanners" / "deep_scan" / "java" / "mg-java-ssa.jar"
)

_SHA256_RE = re.compile(r"[0-9a-f]{64}")
_MAX_ARCHIVE_BYTES = 256 * 1024 * 1024
_MAX_ENTRIES = 10_000
_MAX_MEMBER_BYTES = 128 * 1024 * 1024
_MAX_TOTAL_BYTES = 512 * 1024 * 1024
_MAX_MEMBER_NAME_BYTES = 4096
_MAX_COMPONENT_BYTES = 255
_MAX_COMPRESSION_RATIO = 1000
_RATIO_CHECK_MIN_BYTES = 10 * 1024 * 1024
_ZIP_MIN_EPOCH = 315_532_800  # 1980-01-01T00:00:00Z
_ZIP_MAX_EPOCH = 4_354_819_199  # 2107-12-31T23:59:59Z
_ALLOWED_ZIP_FLAGS = 0x0008 | 0x0800  # data descriptor and UTF-8 names
_MANIFEST = "META-INF/MANIFEST.MF"
_ALLOWED_MANIFEST_EXTRA = b"\xfe\xca\x00\x00"

# Hashes are over each uncompressed member in the locked tracked helper JAR.
PINNED_JNA_NATIVE_SHA256: dict[str, str] = {
    "com/sun/jna/aix-ppc/libjnidispatch.a": (
        "f33d3b4c2ca35fac8befc502b408e5b5851f8850c397d59f0094459fe455d0c1"
    ),
    "com/sun/jna/aix-ppc64/libjnidispatch.a": (
        "be8a1c6a282c637cf0ce217c331ee82a3643c59ef166fdbaabf1f27c3d7fd0dc"
    ),
    "com/sun/jna/darwin-aarch64/libjnidispatch.jnilib": (
        "70c9af22ba3ce12128881b4654422ce69a6f96fc238333731cf718601b536245"
    ),
    "com/sun/jna/darwin-x86-64/libjnidispatch.jnilib": (
        "69cca8bbe2f0ff3fc412481e73333d5b49fc3a1ba2ff564a0af9495d7e6b531d"
    ),
    "com/sun/jna/dragonflybsd-x86-64/libjnidispatch.so": (
        "c0c6e64b476d726d86e996af1397491bbff9ccadcba1e0c4639a8f1ae5454062"
    ),
    "com/sun/jna/freebsd-aarch64/libjnidispatch.so": (
        "bca4aece4b834fd04301d5896482f657d06d6860e2d03089c0cc78eea65dd492"
    ),
    "com/sun/jna/freebsd-x86-64/libjnidispatch.so": (
        "3c4d14c74bb6798c76b43cad4395b8bdaa9181a7991e160a376f87bb1ab13ced"
    ),
    "com/sun/jna/freebsd-x86/libjnidispatch.so": (
        "784b2a955b1504dec96fa8b87972bcb2815ecfa818fe5c2e57ed9073cab0592c"
    ),
    "com/sun/jna/linux-aarch64/libjnidispatch.so": (
        "f18fa2c973b2b9ea2dfa6d36d397e0bb743aa2aa09876e2a3b8c87a5e67bf8b6"
    ),
    "com/sun/jna/linux-arm/libjnidispatch.so": (
        "b2a32135dea251fde4027f536345420001bc921e21baf82b2e01ce2753da2097"
    ),
    "com/sun/jna/linux-armel/libjnidispatch.so": (
        "d9db010b0336cdbf643c38921c1c04519f811bee0f45824b6872661a25d64ed2"
    ),
    "com/sun/jna/linux-loongarch64/libjnidispatch.so": (
        "6c55d9ec3efaaee1843795648246b3fe52de09d3990984c5b8a580cc803c6bc9"
    ),
    "com/sun/jna/linux-mips64el/libjnidispatch.so": (
        "0025cd4345faec5a7d9fc8c88f187016dbaf4a6ef411cd6c8907e199d952528d"
    ),
    "com/sun/jna/linux-ppc/libjnidispatch.so": (
        "fbde8c5b108934e75c7008562e95b209535bf4996b3bc246ec5e425a0757a903"
    ),
    "com/sun/jna/linux-ppc64le/libjnidispatch.so": (
        "aaa31a2220e270f69259d930540c5682b1bd662a6d774918605e62cd562d5d11"
    ),
    "com/sun/jna/linux-riscv64/libjnidispatch.so": (
        "f817ac611184e31fd84ac2d223ff8f9312300fbc025adfb5cadbfefb8d1a2c13"
    ),
    "com/sun/jna/linux-s390x/libjnidispatch.so": (
        "b31df7050aa22907e5caae2ef81db83e2900b7b6e683080f6f5681373a71e400"
    ),
    "com/sun/jna/linux-x86-64/libjnidispatch.so": (
        "ca07953d595210082339753d9e818a1fdb40509a17a41914d9a2cb0d2df6b6af"
    ),
    "com/sun/jna/linux-x86/libjnidispatch.so": (
        "546ec7cc6548de411cc52a1069295301308437080be014cda2346ccd0f99bf55"
    ),
    "com/sun/jna/openbsd-x86-64/libjnidispatch.so": (
        "d0eda029037f25c4b3d63923a3875345ecd1922de1e6e5df4162cc5631dc0deb"
    ),
    "com/sun/jna/openbsd-x86/libjnidispatch.so": (
        "c1837623157a7b51d586423b2500554634150d17a0b3f369ca9333af1189f9d4"
    ),
    "com/sun/jna/sunos-sparc/libjnidispatch.so": (
        "5ae26c1d50dd6836d0bafb1af2a6c39eb4084be42f0a05da0645d31feed1efad"
    ),
    "com/sun/jna/sunos-sparcv9/libjnidispatch.so": (
        "ccd720895968a885d423facf63615c7f16490f94d946ecb5fefdd4951c62297c"
    ),
    "com/sun/jna/sunos-x86-64/libjnidispatch.so": (
        "4a0b0b11369d4f88437700e8ee3557cb518ec017bfe2df3bd49faf82e60e8f8e"
    ),
    "com/sun/jna/sunos-x86/libjnidispatch.so": (
        "fdba3f2f4220fb407c7841b2f49efd4fe1c06dca26c9768513e13461ed1520c5"
    ),
    "com/sun/jna/win32-aarch64/jnidispatch.dll": (
        "b8f98be314234cf12b5b46c29652f70c0f6abb93ae19b63d3fe2692062aa699d"
    ),
    "com/sun/jna/win32-x86-64/jnidispatch.dll": (
        "5a7ff949f6d93d86491eb5b26b1cfc60051168a60622650224b89995ac420023"
    ),
    "com/sun/jna/win32-x86/jnidispatch.dll": (
        "752d597cee7e95cb517327146bf42f124c0d6c0bc48b3ecc3b1b3b0531a52f44"
    ),
}

RETAINED_JNA_NATIVE_SHA256: dict[str, str] = {
    name: PINNED_JNA_NATIVE_SHA256[name]
    for name in (
        "com/sun/jna/darwin-aarch64/libjnidispatch.jnilib",
        "com/sun/jna/darwin-x86-64/libjnidispatch.jnilib",
        "com/sun/jna/linux-aarch64/libjnidispatch.so",
        "com/sun/jna/linux-x86-64/libjnidispatch.so",
    )
}

PINNED_JNA_LICENSE_SHA256: dict[str, str] = {
    "META-INF/AL2.0": "0d542e0c8804e39aa7f37eb00da5a762149dc682d7829451287e11b938e94594",
    "META-INF/LGPL2.1": "eea173a556abac0370461e57e12aab266894ea6be3874c2be05fd87871f75449",
    "META-INF/LICENSE": "07c938b23950ab7d47a24ef35f9f5da3a05ae164278dc959ad6994135ed59ff1",
}

_RETAINED_NATIVE_IDENTITY = {
    "com/sun/jna/darwin-aarch64/libjnidispatch.jnilib": ("Mach-O", "arm64"),
    "com/sun/jna/darwin-x86-64/libjnidispatch.jnilib": ("Mach-O", "x86_64"),
    "com/sun/jna/linux-aarch64/libjnidispatch.so": ("ELF", "arm64"),
    "com/sun/jna/linux-x86-64/libjnidispatch.so": ("ELF", "x86_64"),
}


class JavaHelperSanitizationError(ValueError):
    """Raised when the staged JAR cannot be transformed safely."""


def _fail(message: str) -> NoReturn:
    raise JavaHelperSanitizationError(message)


def _sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


@dataclass(frozen=True)
class _BoundFile:
    path: Path
    data: bytes
    sha256: str
    device: int
    inode: int
    mode: int
    mtime_ns: int
    parent_device: int
    parent_inode: int


def _open_bound_parent(path: Path, *, label: str) -> tuple[int, Path, os.stat_result]:
    """Open a parent directory only after rejecting every symlinked ancestor."""

    parent = path.expanduser().absolute().parent
    for ancestor in reversed((parent, *parent.parents)):
        try:
            metadata = ancestor.lstat()
        except OSError as exc:
            _fail(f"{label} ancestor is unreadable: {ancestor}: {exc}")
        if stat.S_ISLNK(metadata.st_mode) or not stat.S_ISDIR(metadata.st_mode):
            _fail(f"{label} ancestor must be a real non-symlink directory: {ancestor}")
    flags = os.O_RDONLY
    if hasattr(os, "O_DIRECTORY"):
        flags |= os.O_DIRECTORY
    if hasattr(os, "O_NOFOLLOW"):
        flags |= os.O_NOFOLLOW
    try:
        descriptor = os.open(parent, flags)
    except OSError as exc:
        _fail(f"{label} parent could not be opened safely: {parent}: {exc}")
    opened = os.fstat(descriptor)
    try:
        final_path = parent.lstat()
    except OSError as exc:
        os.close(descriptor)
        _fail(f"{label} parent disappeared while opening: {parent}: {exc}")
    if (
        not stat.S_ISDIR(opened.st_mode)
        or stat.S_ISLNK(final_path.st_mode)
        or (opened.st_dev, opened.st_ino) != (final_path.st_dev, final_path.st_ino)
    ):
        os.close(descriptor)
        _fail(f"{label} parent identity changed while opening: {parent}")
    return descriptor, parent, opened


def _assert_parent_identity(bound: _BoundFile, *, label: str) -> None:
    descriptor, _parent, opened = _open_bound_parent(bound.path, label=label)
    try:
        if (opened.st_dev, opened.st_ino) != (bound.parent_device, bound.parent_inode):
            _fail(f"{label} parent directory identity changed")
    finally:
        os.close(descriptor)


@dataclass(frozen=True)
class _Archive:
    entries: dict[str, bytes]
    directories: frozenset[str]


def _read_bound_file(path: Path, *, label: str, maximum: int) -> _BoundFile:
    candidate = path.expanduser().absolute()
    parent_descriptor, _parent, parent_metadata = _open_bound_parent(candidate, label=label)
    try:
        initial = os.stat(candidate.name, dir_fd=parent_descriptor, follow_symlinks=False)
    except OSError as exc:
        os.close(parent_descriptor)
        _fail(f"{label} is unreadable: {candidate}: {exc}")
    if stat.S_ISLNK(initial.st_mode) or not stat.S_ISREG(initial.st_mode):
        os.close(parent_descriptor)
        _fail(f"{label} must be a regular non-symlink file: {candidate}")
    if initial.st_size > maximum:
        os.close(parent_descriptor)
        _fail(f"{label} exceeds the {maximum}-byte safety limit")

    flags = os.O_RDONLY
    if hasattr(os, "O_NOFOLLOW"):
        flags |= os.O_NOFOLLOW
    try:
        descriptor = os.open(candidate.name, flags, dir_fd=parent_descriptor)
    except OSError as exc:
        os.close(parent_descriptor)
        _fail(f"{label} could not be opened safely: {candidate}: {exc}")
    try:
        opened = os.fstat(descriptor)
        if (opened.st_dev, opened.st_ino) != (initial.st_dev, initial.st_ino):
            _fail(f"{label} identity changed while it was opened")
        chunks: list[bytes] = []
        observed = 0
        while True:
            chunk = os.read(descriptor, 1024 * 1024)
            if not chunk:
                break
            observed += len(chunk)
            if observed > maximum:
                _fail(f"{label} exceeds the {maximum}-byte safety limit")
            chunks.append(chunk)
        final_fd = os.fstat(descriptor)
    finally:
        os.close(descriptor)
    try:
        final_path = os.stat(candidate.name, dir_fd=parent_descriptor, follow_symlinks=False)
    except OSError as exc:
        os.close(parent_descriptor)
        _fail(f"{label} disappeared while it was read: {candidate}: {exc}")
    identity = (initial.st_dev, initial.st_ino)
    if identity != (final_fd.st_dev, final_fd.st_ino) or identity != (
        final_path.st_dev,
        final_path.st_ino,
    ):
        os.close(parent_descriptor)
        _fail(f"{label} identity changed while it was read")
    data = b"".join(chunks)
    if len(data) != final_fd.st_size or final_fd.st_size != final_path.st_size:
        os.close(parent_descriptor)
        _fail(f"{label} size changed while it was read")
    result = _BoundFile(
        path=candidate,
        data=data,
        sha256=_sha256(data),
        device=final_path.st_dev,
        inode=final_path.st_ino,
        mode=final_path.st_mode,
        mtime_ns=final_path.st_mtime_ns,
        parent_device=parent_metadata.st_dev,
        parent_inode=parent_metadata.st_ino,
    )
    os.close(parent_descriptor)
    _assert_parent_identity(result, label=label)
    return result


def _assert_same_identity(before: _BoundFile, after: _BoundFile, *, label: str) -> None:
    if (
        before.device,
        before.inode,
        before.mode,
        before.mtime_ns,
        before.sha256,
        before.parent_device,
        before.parent_inode,
    ) != (
        after.device,
        after.inode,
        after.mode,
        after.mtime_ns,
        after.sha256,
        after.parent_device,
        after.parent_inode,
    ):
        _fail(f"{label} changed during sanitization")


def _validate_member_name(name: str, *, directory: bool) -> str:
    if not name or name != unicodedata.normalize("NFC", name):
        _fail(f"ZIP member name is empty or non-NFC: {name!r}")
    if "\x00" in name or "\\" in name or name.startswith("/"):
        _fail(f"ZIP member has an unsafe absolute/backslash/NUL path: {name!r}")
    if any(ord(character) < 0x20 or ord(character) == 0x7F for character in name):
        _fail(f"ZIP member contains control characters: {name!r}")
    logical = name[:-1] if directory and name.endswith("/") else name
    if not logical or "//" in name:
        _fail(f"ZIP member has an empty path component: {name!r}")
    parts = logical.split("/")
    if any(part in {"", ".", ".."} for part in parts):
        _fail(f"ZIP member contains traversal components: {name!r}")
    if re.fullmatch(r"[A-Za-z]:.*", parts[0]):
        _fail(f"ZIP member contains a drive-qualified path: {name!r}")
    encoded = name.encode("utf-8")
    if len(encoded) > _MAX_MEMBER_NAME_BYTES:
        _fail(f"ZIP member name exceeds {_MAX_MEMBER_NAME_BYTES} bytes")
    if any(len(part.encode("utf-8")) > _MAX_COMPONENT_BYTES for part in parts):
        _fail(f"ZIP member component exceeds {_MAX_COMPONENT_BYTES} bytes: {name!r}")
    return logical


def _is_signature_member(name: str) -> bool:
    upper = name.upper()
    if not upper.startswith("META-INF/"):
        return False
    basename = upper.rsplit("/", 1)[-1]
    return basename.startswith("SIG-") or basename.endswith((".SF", ".RSA", ".DSA", ".EC"))


def _validate_zip_container(data: bytes, *, label: str) -> int:
    if len(data) < 22 or not data.startswith(b"PK\x03\x04"):
        _fail(f"{label} is not a nonempty ZIP/JAR with no preamble")
    search_start = max(0, len(data) - (65_535 + 22))
    eocd_offset = data.rfind(b"PK\x05\x06", search_start)
    if eocd_offset < 0 or eocd_offset + 22 > len(data):
        _fail(f"{label} has no valid ZIP end-of-central-directory record")
    (
        _,
        disk_number,
        directory_disk,
        entries_on_disk,
        total_entries,
        directory_size,
        directory_offset,
        comment_size,
    ) = struct.unpack_from("<4s4H2LH", data, eocd_offset)
    if comment_size or eocd_offset + 22 != len(data):
        _fail(f"{label} has a ZIP comment or trailing bytes")
    if disk_number or directory_disk or entries_on_disk != total_entries:
        _fail(f"{label} uses unsupported multidisk ZIP structure")
    if (
        total_entries == 0xFFFF
        or directory_size == 0xFFFFFFFF
        or directory_offset == 0xFFFFFFFF
    ):
        _fail(f"{label} uses unsupported ZIP64 structure")
    if directory_offset + directory_size != eocd_offset:
        _fail(f"{label} central-directory bounds are inconsistent")
    return total_entries


def _load_archive(data: bytes, *, label: str) -> _Archive:
    expected_entry_count = _validate_zip_container(data, label=label)
    try:
        archive = zipfile.ZipFile(io.BytesIO(data), mode="r")
    except (OSError, zipfile.BadZipFile, zipfile.LargeZipFile) as exc:
        _fail(f"{label} is not a valid ZIP/JAR: {exc}")
    with archive:
        infos = archive.infolist()
        if len(infos) != expected_entry_count:
            _fail(f"{label} central-directory entry count is inconsistent")
        if len(infos) > _MAX_ENTRIES:
            _fail(f"{label} exceeds the {_MAX_ENTRIES}-member safety limit")
        if archive.comment:
            _fail(f"{label} has an unsupported archive comment")
        if infos and min(info.header_offset for info in infos) != 0:
            _fail(f"{label} has an unsupported ZIP preamble")
        offsets = [info.header_offset for info in infos]
        if len(offsets) != len(set(offsets)):
            _fail(f"{label} contains duplicate local-header offsets")

        names: set[str] = set()
        folded_names: dict[str, str] = {}
        entries: dict[str, bytes] = {}
        directories: set[str] = set()
        total_size = 0
        for info in infos:
            if info.orig_filename != info.filename:
                _fail(f"{label} contains a NUL-truncated member name")
            directory = info.is_dir()
            logical = _validate_member_name(info.filename, directory=directory)
            if info.filename in names:
                _fail(f"{label} contains duplicate member {info.filename!r}")
            names.add(info.filename)
            folded = unicodedata.normalize("NFC", logical).casefold()
            if folded in folded_names:
                _fail(
                    f"{label} contains a casefold/path collision: "
                    f"{folded_names[folded]!r} and {info.filename!r}"
                )
            folded_names[folded] = info.filename
            if info.flag_bits & 0x0001:
                _fail(f"{label} contains encrypted member {info.filename!r}")
            if info.flag_bits & ~_ALLOWED_ZIP_FLAGS:
                _fail(f"{label} member has unsupported ZIP flags: {info.filename!r}")
            if info.compress_type not in {zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED}:
                _fail(f"{label} member uses unsupported compression: {info.filename!r}")
            if info.file_size > _MAX_MEMBER_BYTES:
                _fail(f"{label} member exceeds the per-member limit: {info.filename!r}")
            total_size += info.file_size
            if total_size > _MAX_TOTAL_BYTES:
                _fail(f"{label} exceeds the expanded-byte safety limit")
            if (
                info.file_size >= _RATIO_CHECK_MIN_BYTES
                and info.file_size > max(info.compress_size, 1) * _MAX_COMPRESSION_RATIO
            ):
                _fail(f"{label} member exceeds the compression-ratio limit: {info.filename!r}")
            mode = info.external_attr >> 16
            kind = stat.S_IFMT(mode)
            allowed_kinds = {0, stat.S_IFDIR} if directory else {0, stat.S_IFREG}
            if kind not in allowed_kinds:
                _fail(f"{label} contains symlink or special member {info.filename!r}")
            if directory and info.file_size:
                _fail(f"{label} directory member is not empty: {info.filename!r}")
            if info.comment:
                _fail(f"{label} member has an unsupported comment: {info.filename!r}")
            if info.extra and not (
                info.filename == _MANIFEST and info.extra == _ALLOWED_MANIFEST_EXTRA
            ):
                _fail(f"{label} member has unsupported ZIP extra data: {info.filename!r}")
            if _is_signature_member(info.filename):
                _fail(f"{label} is signed; filtering would invalidate {info.filename!r}")
            try:
                with archive.open(info, "r") as stream:
                    chunks: list[bytes] = []
                    observed = 0
                    while True:
                        chunk = stream.read(1024 * 1024)
                        if not chunk:
                            break
                        observed += len(chunk)
                        if observed > _MAX_MEMBER_BYTES:
                            _fail(
                                f"{label} member expanded beyond its limit: {info.filename!r}"
                            )
                        chunks.append(chunk)
            except (OSError, EOFError, RuntimeError, zipfile.BadZipFile, zlib.error) as exc:
                _fail(f"{label} member failed CRC/decompression validation: {info.filename!r}: {exc}")
            payload = b"".join(chunks)
            if len(payload) != info.file_size:
                _fail(f"{label} member size disagrees with its header: {info.filename!r}")
            if (binascii.crc32(payload) & 0xFFFFFFFF) != info.CRC:
                _fail(f"{label} member CRC disagrees with its payload: {info.filename!r}")
            entries[info.filename] = payload
            if directory:
                directories.add(info.filename)
    return _Archive(entries=entries, directories=frozenset(directories))


def _looks_like_jna_native(name: str, payload: bytes) -> bool:
    parts = name.split("/")
    if len(parts) < 5 or [part.casefold() for part in parts[:3]] != ["com", "sun", "jna"]:
        return False
    basename = parts[-1].casefold()
    if "jnidispatch" in basename:
        return True
    native_suffix = basename.endswith((".a", ".dll", ".dylib", ".jnilib", ".so"))
    native_magic = payload.startswith((b"\x7fELF", b"\xcf\xfa\xed\xfe", b"MZ"))
    return len(parts) == 5 and (native_suffix or native_magic)


def _native_members(archive: _Archive) -> set[str]:
    return {
        name
        for name, payload in archive.entries.items()
        if _looks_like_jna_native(name, payload)
    }


def _validate_native_input(archive: _Archive) -> None:
    observed = _native_members(archive)
    expected = set(PINNED_JNA_NATIVE_SHA256)
    if observed != expected:
        _fail(
            "JNA native input set mismatch "
            f"(missing={sorted(expected - observed)}, extra={sorted(observed - expected)})"
        )
    for name, expected_sha256 in sorted(PINNED_JNA_NATIVE_SHA256.items()):
        actual = _sha256(archive.entries[name])
        if actual != expected_sha256:
            _fail(
                f"JNA native hash mismatch for {name} "
                f"(expected={expected_sha256}, actual={actual})"
            )


def _validate_required_members(archive: _Archive) -> None:
    manifest = archive.entries.get(_MANIFEST)
    if manifest is None or not manifest:
        _fail(f"required JAR manifest is missing or empty: {_MANIFEST}")
    for name, expected_sha256 in sorted(PINNED_JNA_LICENSE_SHA256.items()):
        payload = archive.entries.get(name)
        if payload is None:
            _fail(f"required JNA license member is missing: {name}")
        actual = _sha256(payload)
        if actual != expected_sha256:
            _fail(
                f"JNA license hash mismatch for {name} "
                f"(expected={expected_sha256}, actual={actual})"
            )


def _native_binary_identity(name: str, payload: bytes) -> dict[str, Any]:
    expected_format, expected_architecture = _RETAINED_NATIVE_IDENTITY[name]
    if expected_format == "Mach-O":
        if len(payload) < 32 or payload[:4] != b"\xcf\xfa\xed\xfe":
            _fail(f"retained native is not a thin little-endian Mach-O 64 binary: {name}")
        cpu_type, cpu_subtype, file_type = struct.unpack_from("<III", payload, 4)
        architecture = {0x01000007: "x86_64", 0x0100000C: "arm64"}.get(cpu_type)
        if architecture != expected_architecture or file_type != 6:
            _fail(f"retained Mach-O format/architecture mismatch: {name}")
        return {
            "architecture": architecture,
            "bits": 64,
            "cpu_subtype": cpu_subtype,
            "endianness": "little",
            "file_type": "MH_DYLIB",
            "format": "Mach-O",
        }

    if (
        len(payload) < 64
        or payload[:4] != b"\x7fELF"
        or payload[4] != 2
        or payload[5] != 1
        or payload[6] != 1
        or payload[7] != 0
    ):
        _fail(f"retained native is not a SYSV little-endian ELF64 binary: {name}")
    elf_type, machine, version = struct.unpack_from("<HHI", payload, 16)
    architecture = {62: "x86_64", 183: "arm64"}.get(machine)
    if architecture != expected_architecture or elf_type != 3 or version != 1:
        _fail(f"retained ELF format/architecture mismatch: {name}")
    return {
        "abi": "SYSV",
        "architecture": architecture,
        "bits": 64,
        "endianness": "little",
        "file_type": "ET_DYN",
        "format": "ELF",
    }


def _validated_epoch(value: int) -> tuple[int, tuple[int, int, int, int, int, int], str]:
    if isinstance(value, bool) or not isinstance(value, int):
        _fail("source_date_epoch must be an explicit integer Unix timestamp")
    if not _ZIP_MIN_EPOCH <= value <= _ZIP_MAX_EPOCH:
        _fail("source_date_epoch is outside the ZIP timestamp range (1980-2107 UTC)")
    effective = value - (value % 2)
    timestamp = datetime.fromtimestamp(effective, tz=UTC)
    date_time = (
        timestamp.year,
        timestamp.month,
        timestamp.day,
        timestamp.hour,
        timestamp.minute,
        timestamp.second,
    )
    return effective, date_time, timestamp.strftime("%Y-%m-%dT%H:%M:%SZ")


def _jar_member_sort_key(name: str) -> tuple[int, str]:
    if name == _MANIFEST:
        return 0, name
    if name == "META-INF/":
        return 1, name
    return 2, name


def _write_deterministic_jar(
    path: Path,
    archive: _Archive,
    *,
    date_time: tuple[int, int, int, int, int, int],
) -> None:
    removed = set(PINNED_JNA_NATIVE_SHA256) - set(RETAINED_JNA_NATIVE_SHA256)
    with zipfile.ZipFile(path, mode="w", compression=zipfile.ZIP_STORED, allowZip64=False) as output:
        for name in sorted(set(archive.entries) - removed, key=_jar_member_sort_key):
            directory = name in archive.directories
            info = zipfile.ZipInfo(filename=name, date_time=date_time)
            info.compress_type = zipfile.ZIP_STORED
            info.create_system = 3
            info.external_attr = (
                ((stat.S_IFDIR | 0o755) << 16) | 0x10
                if directory
                else (stat.S_IFREG | 0o644) << 16
            )
            info.internal_attr = 0
            info.extra = b""
            info.comment = b""
            output.writestr(info, archive.entries[name], compress_type=zipfile.ZIP_STORED)
        output.comment = b""
    descriptor = os.open(path, os.O_RDONLY)
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


def _manifest_records(names: set[str], entries: dict[str, bytes]) -> list[dict[str, Any]]:
    return [
        {
            "path": name,
            "sha256": _sha256(entries[name]),
            "size_bytes": len(entries[name]),
        }
        for name in sorted(names)
    ]


def _canonical_digest(value: Any) -> str:
    encoded = json.dumps(
        value,
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
    ).encode("utf-8")
    return _sha256(encoded)


def _receipt_digest(receipt: dict[str, Any]) -> str:
    payload = {key: value for key, value in receipt.items() if key != "receipt_sha256"}
    return _canonical_digest(payload)


def _canonical_receipt_bytes(receipt: dict[str, Any]) -> bytes:
    return (
        json.dumps(receipt, indent=2, sort_keys=True, ensure_ascii=False) + "\n"
    ).encode("utf-8")


def _sanitizer_identity() -> dict[str, str | int]:
    source = Path(__file__).resolve()
    return {
        "path": str(source),
        "sha256": _sha256(source.read_bytes()),
        "version": SCHEMA_VERSION,
    }


def _validate_output(input_archive: _Archive, output_archive: _Archive) -> dict[str, Any]:
    input_native = set(PINNED_JNA_NATIVE_SHA256)
    retained = set(RETAINED_JNA_NATIVE_SHA256)
    non_native = set(input_archive.entries) - input_native
    expected_output = non_native | retained
    actual_output = set(output_archive.entries)
    if actual_output != expected_output:
        _fail(
            "sanitized output member set mismatch "
            f"(missing={sorted(expected_output - actual_output)}, "
            f"extra={sorted(actual_output - expected_output)})"
        )
    if _native_members(output_archive) != retained:
        _fail("sanitized output does not contain exactly four supported JNA natives")
    for name in sorted(expected_output):
        if output_archive.entries[name] != input_archive.entries[name]:
            _fail(f"sanitized output mutated retained member bytes: {name}")
    _validate_required_members(output_archive)

    input_non_native = _manifest_records(non_native, input_archive.entries)
    output_non_native = _manifest_records(non_native, output_archive.entries)
    if input_non_native != output_non_native:
        _fail("sanitized output failed non-native byte-preservation proof")
    expected_records = _manifest_records(expected_output, input_archive.entries)
    actual_records = _manifest_records(actual_output, output_archive.entries)
    return {
        "input_member_count": len(input_archive.entries),
        "input_member_names_sha256": _canonical_digest(sorted(input_archive.entries)),
        "expected_output_member_count": len(expected_output),
        "expected_output_member_manifest_sha256": _canonical_digest(expected_records),
        "expected_output_member_names_sha256": _canonical_digest(sorted(expected_output)),
        "actual_output_member_count": len(actual_output),
        "actual_output_member_manifest_sha256": _canonical_digest(actual_records),
        "actual_output_member_names_sha256": _canonical_digest(sorted(actual_output)),
        "expected_output_equals_actual": True,
        "non_native": {
            "byte_identical": True,
            "member_count": len(non_native),
            "input_manifest_sha256": _canonical_digest(input_non_native),
            "output_manifest_sha256": _canonical_digest(output_non_native),
        },
    }


def _verified_sanitization_record(
    input_archive: _Archive,
    output_archive: _Archive,
) -> dict[str, Any]:
    """Derive the complete 28-to-4 proof from archive bytes, never a receipt."""

    _validate_native_input(input_archive)
    _validate_required_members(input_archive)
    member_set_proof = _validate_output(input_archive, output_archive)
    retained_records: list[dict[str, Any]] = []
    for name, digest in sorted(RETAINED_JNA_NATIVE_SHA256.items()):
        payload = output_archive.entries[name]
        retained_records.append(
            {
                "binary": _native_binary_identity(name, payload),
                "path": name,
                "sha256": digest,
                "size_bytes": len(payload),
            }
        )
    removed_names = set(PINNED_JNA_NATIVE_SHA256) - set(RETAINED_JNA_NATIVE_SHA256)
    return {
        "input_sha256": _sha256(
            b"".join(
                name.encode("utf-8") + b"\0" + input_archive.entries[name]
                for name in sorted(input_archive.entries)
            )
        ),
        "output_sha256": _sha256(
            b"".join(
                name.encode("utf-8") + b"\0" + output_archive.entries[name]
                for name in sorted(output_archive.entries)
            )
        ),
        "retained": retained_records,
        "removed": _manifest_records(removed_names, input_archive.entries),
        "licenses": _manifest_records(
            set(PINNED_JNA_LICENSE_SHA256),
            output_archive.entries,
        ),
        "member_set_proof": member_set_proof,
    }


def verify_sanitized_java_output(input_bytes: bytes, output_bytes: bytes) -> dict[str, Any]:
    """Independently prove an output JAR is the exact pinned 28-to-4 transform.

    This entry point is intentionally separate from :func:`sanitize_java_helper`.
    Release assembly calls it over the bytes it observed before and after the
    transform, so a malformed or forged sanitizer receipt is never authority.
    """

    input_archive = _load_archive(input_bytes, label="independent staged input JAR")
    output_archive = _load_archive(output_bytes, label="independent sanitized output JAR")
    return _verified_sanitization_record(input_archive, output_archive)


def _validate_evidence_destination(
    path: Path,
    *,
    staged: _BoundFile,
    source: _BoundFile,
) -> Path:
    candidate = path.expanduser().absolute()
    parent_descriptor, _parent, _metadata = _open_bound_parent(
        candidate,
        label="evidence JSON destination",
    )
    os.close(parent_descriptor)
    if candidate in {staged.path, source.path}:
        _fail("evidence JSON path must not equal the staged or source JAR")
    try:
        metadata = candidate.lstat()
    except FileNotFoundError:
        return candidate
    except OSError as exc:
        _fail(f"evidence JSON destination cannot be inspected: {candidate}: {exc}")
    if stat.S_ISLNK(metadata.st_mode) or not stat.S_ISREG(metadata.st_mode):
        _fail("evidence JSON destination must be a regular non-symlink file")
    identity = (metadata.st_dev, metadata.st_ino)
    if identity in {(staged.device, staged.inode), (source.device, source.inode)}:
        _fail("evidence JSON destination aliases a protected JAR input")
    return candidate


def _payload_temp(path: Path, payload: bytes, *, mode: int) -> _BoundFile:
    parent_descriptor, _parent, _metadata = _open_bound_parent(path, label="temporary payload")
    os.close(parent_descriptor)
    descriptor, temp_name = tempfile.mkstemp(
        dir=path.parent,
        prefix=f".{path.name}.",
        suffix=".tmp",
    )
    temp_path = Path(temp_name)
    try:
        os.fchmod(descriptor, mode)
        with os.fdopen(descriptor, "wb") as stream:
            descriptor = -1
            stream.write(payload)
            stream.flush()
            os.fsync(stream.fileno())
    except BaseException:
        if descriptor >= 0:
            os.close(descriptor)
        temp_path.unlink(missing_ok=True)
        raise
    return _read_bound_file(temp_path, label="temporary payload", maximum=max(len(payload), 1))


def _replace_bound_temp(
    temporary: _BoundFile,
    destination: Path,
    *,
    expected_destination: _BoundFile | None,
    label: str,
) -> None:
    candidate = destination.expanduser().absolute()
    descriptor, parent, opened = _open_bound_parent(candidate, label=label)
    try:
        if parent != temporary.path.parent or (opened.st_dev, opened.st_ino) != (
            temporary.parent_device,
            temporary.parent_inode,
        ):
            _fail(f"{label} parent directory differs from the bound temporary file")
        temp_metadata = os.stat(
            temporary.path.name,
            dir_fd=descriptor,
            follow_symlinks=False,
        )
        if (temp_metadata.st_dev, temp_metadata.st_ino) != (
            temporary.device,
            temporary.inode,
        ):
            _fail(f"{label} temporary-file identity changed before replacement")
        try:
            destination_metadata = os.stat(
                candidate.name,
                dir_fd=descriptor,
                follow_symlinks=False,
            )
        except FileNotFoundError:
            destination_metadata = None
        if expected_destination is not None:
            if destination_metadata is None or (
                destination_metadata.st_dev,
                destination_metadata.st_ino,
            ) != (expected_destination.device, expected_destination.inode):
                _fail(f"{label} destination identity changed before replacement")
        elif destination_metadata is not None:
            _fail(f"{label} destination appeared before replacement")
        os.replace(
            temporary.path.name,
            candidate.name,
            src_dir_fd=descriptor,
            dst_dir_fd=descriptor,
        )
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


def _unlink_bound_file(bound: _BoundFile) -> None:
    descriptor, parent, opened = _open_bound_parent(bound.path, label="temporary cleanup")
    try:
        if parent != bound.path.parent or (opened.st_dev, opened.st_ino) != (
            bound.parent_device,
            bound.parent_inode,
        ):
            return
        try:
            metadata = os.stat(bound.path.name, dir_fd=descriptor, follow_symlinks=False)
        except FileNotFoundError:
            return
        if (metadata.st_dev, metadata.st_ino) == (bound.device, bound.inode):
            os.unlink(bound.path.name, dir_fd=descriptor)
    finally:
        os.close(descriptor)


def _restore_staged(staged: _BoundFile) -> None:
    current = _read_bound_file(
        staged.path,
        label="staged JAR before restoration",
        maximum=_MAX_ARCHIVE_BYTES,
    )
    restore = _payload_temp(
        staged.path,
        staged.data,
        mode=stat.S_IMODE(staged.mode),
    )
    try:
        _replace_bound_temp(
            restore,
            staged.path,
            expected_destination=current,
            label="staged JAR restoration",
        )
    finally:
        _unlink_bound_file(restore)


def sanitize_java_helper(
    staged_jar: Path,
    *,
    expected_input_sha256: str,
    source_date_epoch: int,
    evidence_json: Path | None = None,
    source_jar: Path | None = None,
) -> dict[str, Any]:
    """Filter a staged helper JAR and return its canonical evidence receipt.

    ``source_jar`` exists for focused tests; release callers should omit it so
    the proof binds to :data:`CANONICAL_SOURCE_JAR`.
    """

    if not isinstance(expected_input_sha256, str) or not _SHA256_RE.fullmatch(
        expected_input_sha256
    ):
        _fail("expected_input_sha256 must be 64 lowercase hexadecimal characters")
    effective_epoch, zip_date_time, zip_timestamp_utc = _validated_epoch(source_date_epoch)
    source_path = CANONICAL_SOURCE_JAR if source_jar is None else Path(source_jar)
    staged = _read_bound_file(Path(staged_jar), label="staged JAR", maximum=_MAX_ARCHIVE_BYTES)
    source = _read_bound_file(source_path, label="source JAR", maximum=_MAX_ARCHIVE_BYTES)
    if (staged.device, staged.inode) == (source.device, source.inode):
        _fail("staged JAR must be a distinct copy, not the source JAR or a hardlink")
    if staged.sha256 != expected_input_sha256:
        _fail(
            "staged JAR digest mismatch "
            f"(expected={expected_input_sha256}, actual={staged.sha256})"
        )
    if source.sha256 != expected_input_sha256:
        _fail(
            "source JAR digest mismatch "
            f"(expected={expected_input_sha256}, actual={source.sha256})"
        )

    input_archive = _load_archive(staged.data, label="staged input JAR")
    _validate_native_input(input_archive)
    _validate_required_members(input_archive)

    descriptor, temp_name = tempfile.mkstemp(
        dir=staged.path.parent,
        prefix=f".{staged.path.name}.",
        suffix=".sanitized.tmp",
    )
    os.close(descriptor)
    output_temp = Path(temp_name)
    output_file: _BoundFile | None = None
    evidence_temp: _BoundFile | None = None
    evidence_path: Path | None = None
    evidence_destination: _BoundFile | None = None
    replaced = False
    try:
        os.chmod(output_temp, stat.S_IMODE(staged.mode))
        _write_deterministic_jar(output_temp, input_archive, date_time=zip_date_time)
        output_file = _read_bound_file(
            output_temp,
            label="sanitized output candidate",
            maximum=_MAX_ARCHIVE_BYTES,
        )
        output_archive = _load_archive(output_file.data, label="sanitized output candidate")
        verified_transform = _verified_sanitization_record(input_archive, output_archive)
        member_set_proof = verified_transform["member_set_proof"]
        retained_records = verified_transform["retained"]
        removed_records = verified_transform["removed"]
        license_records = verified_transform["licenses"]

        staged_reverified = _read_bound_file(
            staged.path,
            label="staged JAR revalidation",
            maximum=_MAX_ARCHIVE_BYTES,
        )
        source_reverified = _read_bound_file(
            source.path,
            label="source JAR revalidation",
            maximum=_MAX_ARCHIVE_BYTES,
        )
        _assert_same_identity(staged, staged_reverified, label="staged JAR")
        _assert_same_identity(source, source_reverified, label="source JAR")

        receipt: dict[str, Any] = {
            "input": {
                "expected_sha256": expected_input_sha256,
                "member_count": len(input_archive.entries),
                "observed_sha256": staged.sha256,
                "path": str(staged.path),
                "size_bytes": len(staged.data),
            },
            "jna_filter": {
                "expected_input_native_count": len(PINNED_JNA_NATIVE_SHA256),
                "input_native_set_exact": True,
                "removed": removed_records,
                "removed_count": len(removed_records),
                "removed_manifest_sha256": _canonical_digest(removed_records),
                "retained": retained_records,
                "retained_count": len(retained_records),
                "retained_manifest_sha256": _canonical_digest(retained_records),
            },
            "jna_licenses": {
                "members": license_records,
                "preserved": True,
            },
            "member_set_proof": member_set_proof,
            "output": {
                "compression": "ZIP_STORED",
                "member_count": len(output_archive.entries),
                "path": str(staged.path),
                "sha256": output_file.sha256,
                "size_bytes": len(output_file.data),
            },
            "receipt_digest_algorithm": (
                "sha256(canonical-json-without-receipt_sha256)"
            ),
            "receipt_kind": RECEIPT_KIND,
            "sanitizer": _sanitizer_identity(),
            "schema_version": SCHEMA_VERSION,
            "source_date_epoch": source_date_epoch,
            "source_untouched_proof": {
                "after_sha256": source_reverified.sha256,
                "before_sha256": source.sha256,
                "distinct_from_staged_input": True,
                "expected_sha256": expected_input_sha256,
                "path": str(source.path),
                "unchanged": True,
            },
            "verdict": "PASS",
            "zip_timestamp": {
                "effective_epoch": effective_epoch,
                "normalized_to_even_second": effective_epoch != source_date_epoch,
                "utc": zip_timestamp_utc,
            },
        }
        receipt["receipt_sha256"] = _receipt_digest(receipt)
        receipt_payload = _canonical_receipt_bytes(receipt)
        if _receipt_digest(receipt) != receipt["receipt_sha256"]:
            _fail("internal receipt self-digest verification failed")

        if evidence_json is not None:
            evidence_path = _validate_evidence_destination(
                Path(evidence_json),
                staged=staged,
                source=source,
            )
            if evidence_path.exists():
                evidence_destination = _read_bound_file(
                    evidence_path,
                    label="existing evidence JSON destination",
                    maximum=_MAX_ARCHIVE_BYTES,
                )
            evidence_temp = _payload_temp(evidence_path, receipt_payload, mode=0o600)

        _replace_bound_temp(
            output_file,
            staged.path,
            expected_destination=staged_reverified,
            label="sanitized staged JAR commit",
        )
        replaced = True
        committed = _read_bound_file(
            staged.path,
            label="committed sanitized JAR",
            maximum=_MAX_ARCHIVE_BYTES,
        )
        if committed.sha256 != output_file.sha256:
            _fail("atomic output replacement produced an unexpected digest")
        source_after_replace = _read_bound_file(
            source.path,
            label="source JAR post-replacement validation",
            maximum=_MAX_ARCHIVE_BYTES,
        )
        _assert_same_identity(source, source_after_replace, label="source JAR")
        if evidence_path is not None and evidence_temp is not None:
            _validate_evidence_destination(evidence_path, staged=committed, source=source)
            _replace_bound_temp(
                evidence_temp,
                evidence_path,
                expected_destination=evidence_destination,
                label="sanitization evidence commit",
            )
            evidence_temp = None
        return receipt
    except BaseException:
        if replaced:
            try:
                _restore_staged(staged)
            except OSError as restore_error:
                raise JavaHelperSanitizationError(
                    "sanitization failed and the staged input could not be restored"
                ) from restore_error
        raise
    finally:
        if output_file is not None:
            _unlink_bound_file(output_file)
        else:
            output_temp.unlink(missing_ok=True)
        if evidence_temp is not None:
            _unlink_bound_file(evidence_temp)


def _sha256_argument(value: str) -> str:
    if not _SHA256_RE.fullmatch(value):
        raise argparse.ArgumentTypeError("must be 64 lowercase hexadecimal characters")
    return value


def _epoch_argument(value: str) -> int:
    try:
        parsed = int(value)
    except ValueError as exc:
        raise argparse.ArgumentTypeError("must be an integer Unix timestamp") from exc
    if not _ZIP_MIN_EPOCH <= parsed <= _ZIP_MAX_EPOCH:
        raise argparse.ArgumentTypeError("must be within the ZIP timestamp range 1980-2107")
    return parsed


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("staged_jar", type=Path)
    parser.add_argument("--expect-input-sha256", type=_sha256_argument, required=True)
    parser.add_argument("--source-date-epoch", type=_epoch_argument, required=True)
    parser.add_argument("--evidence-json", type=Path, required=True)
    return parser


def main(argv: list[str] | None = None) -> int:
    args = _parser().parse_args(argv)
    try:
        receipt = sanitize_java_helper(
            args.staged_jar,
            expected_input_sha256=args.expect_input_sha256,
            source_date_epoch=args.source_date_epoch,
            evidence_json=args.evidence_json,
        )
    except (JavaHelperSanitizationError, OSError, zipfile.BadZipFile) as exc:
        print(f"sanitize_java_helper: FAIL: {exc}", file=sys.stderr)
        return 2
    print(_canonical_receipt_bytes(receipt).decode("utf-8"), end="")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
