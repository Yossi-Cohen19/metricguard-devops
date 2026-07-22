#!/usr/bin/env python3
"""Neutralize approved .NET runtime source paths in native helper binaries.

Self-contained .NET applications include a small set of diagnostic source
paths from the Microsoft runtime build.  Those paths disclose the build host
and make the protected-artifact leak gate fail even though they do not point
at MetricGuard source.  Rebuilding with ``PathMap`` does not affect strings
embedded in the prebuilt runtime, so the release factory performs a narrowly
bounded, size-preserving neutralization step instead.

Only the two format-bound prefixes emitted by the pinned .NET SDK 10.0.302 /
runtime 10.0.10 artifacts are accepted: the reviewed macOS prefix in Mach-O
and the reviewed Linux prefix in ELF.  Every replacement has identical length,
and a caller must provide the exact expected occurrence count.  Any new
absolute prefix, cross-format prefix, or count drift is a hard failure that
requires a source-bound review before this table can be changed.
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
from collections import Counter
from dataclasses import dataclass
from pathlib import Path
from typing import Any

_MARKERS = (
    b"src/runtime/src/coreclr/",
    b"src/runtime/src/native/",
)
_MAX_PRINTABLE_PREFIX = 512
_PINNED_DOTNET_SDK_VERSION = "10.0.302"
_PINNED_DOTNET_RUNTIME_VERSION = "10.0.10"
# A published self-contained .NET helper carries TWO distinct version strings,
# not one: the three-component product version (``Version:      10.0.10``) and
# the four-component native file version emitted by CoreCLR's native build
# (``@(#)Version 10.0.1026.32716``).  Requiring the observed set to be exactly
# ``[_PINNED_DOTNET_RUNTIME_VERSION]`` was therefore unsatisfiable for every
# real helper: it rejected the 10.0.5 bytes as ``10.0.5,10.0.526.15411`` and
# the 10.0.10 bytes as ``10.0.10,10.0.1026.32716``.  The guard only ever passed
# against synthetic fixtures that injected the product string alone, so it had
# never run green on a producer-shaped input.
#
# The correction is a scope fix, not a relaxation.  Both versions stay pinned;
# drift in either is still a hard failure requiring a fresh source-bound
# review.  The file version is recorded per reviewed (runtime, RID) pair
# because it is a property of the CoreCLR build, not something derivable from
# the product version.
_PINNED_DOTNET_RUNTIME_FILE_VERSIONS = frozenset(
    {
        # Reviewed 2026-07-22 against the osx-arm64 self-contained publish of
        # runtime 10.0.10 produced by SDK 10.0.302
        # (mg-cs-ssa sha256 0ed30743e5c16615ade5bcb7433b50a6e589c7ae51c22180a43db1c27cd6d0fc).
        # Additional RIDs must be measured and added here after review; an
        # unreviewed file version fails closed by design.
        "10.0.1026.32716",
    }
)
_REDACTED_TARGET = "<staged-native-helper>"
_SANITIZER_COMPONENT = "scripts/factory/sanitize_native_build_paths.py"
_MACHO_MAGICS = frozenset(
    {
        b"\xfe\xed\xfa\xce",  # MH_MAGIC
        b"\xce\xfa\xed\xfe",  # MH_CIGAM
        b"\xfe\xed\xfa\xcf",  # MH_MAGIC_64
        b"\xcf\xfa\xed\xfe",  # MH_CIGAM_64
        b"\xca\xfe\xba\xbe",  # FAT_MAGIC
        b"\xbe\xba\xfe\xca",  # FAT_CIGAM
        b"\xca\xfe\xba\xbf",  # FAT_MAGIC_64
        b"\xbf\xba\xfe\xca",  # FAT_CIGAM_64
    }
)
_RUNTIME_VERSION_PATTERNS = (
    re.compile(rb"Version:\s+([0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,8})"),
    re.compile(
        rb"(?:DNDH)?@\(#\)Version "
        rb"([0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,8}(?:\.[0-9]{1,8})?)"
    ),
)


class SanitizationError(RuntimeError):
    """Raised when a native helper cannot be sanitized safely."""


@dataclass(frozen=True)
class _PrefixMapping:
    identity_class: str
    binary_format: str
    source: bytes
    neutral: bytes

    def __post_init__(self) -> None:
        if self.binary_format not in {"Mach-O", "ELF"}:
            raise ValueError("prefix mappings must bind to Mach-O or ELF")
        if not self.source.startswith(b"/") or not self.source.endswith(b"/"):
            raise ValueError("source build-path prefixes must be absolute POSIX paths")
        if self.neutral.startswith((b"/", b"\\")):
            raise ValueError("neutral prefixes must not be absolute")
        if len(self.source) != len(self.neutral):
            raise ValueError("native build-path mappings must preserve byte length")


# Pinned .NET SDK 10.0.302 / runtime 10.0.10 provenance, not MetricGuard
# repository paths.  The macOS prefix is emitted by Microsoft's signed
# osx-arm64 runtime build; the Linux prefix is emitted by Microsoft's GitHub
# Actions runtime builds.  Adding a mapping requires fresh source-bound
# artifact evidence and expected counts.
_PREFIX_MAPPINGS = (
    _PrefixMapping(
        identity_class="dotnet-runtime-macos-ci",
        binary_format="Mach-O",
        source=b"/Users/runner/work/1/s/",
        neutral=b"dotnet/runtime/source_/",
    ),
    _PrefixMapping(
        identity_class="dotnet-runtime-linux-ci",
        binary_format="ELF",
        source=b"/__w/1/s/",
        neutral=b"dotnet__/",
    ),
)


@dataclass(frozen=True)
class _Candidate:
    prefix_offset: int
    marker_offset: int
    marker: bytes
    mapping: _PrefixMapping


def _sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _sanitizer_identity() -> dict[str, str]:
    path = Path(__file__).resolve()
    return {"path": _SANITIZER_COMPONENT, "sha256": _sha256(path.read_bytes())}


def _binary_format(data: bytes) -> str:
    if data[:4] in _MACHO_MAGICS:
        return "Mach-O"
    if data.startswith(b"\x7fELF"):
        return "ELF"
    raise SanitizationError("unsupported native binary format (expected Mach-O or ELF)")


def _native_machine_architecture(data: bytes, binary_format: str) -> str | None:
    """Parse common native machine types without guessing from filenames.

    The release matrix currently produces thin Mach-O and ELF binaries.  Fat
    Mach-O is identified as universal; malformed or unfamiliar headers are
    recorded as unknown (``None``) for a later target-matrix gate to reject.
    """

    if binary_format == "Mach-O":
        magic = data[:4]
        if magic in {b"\xca\xfe\xba\xbe", b"\xbe\xba\xfe\xca", b"\xca\xfe\xba\xbf", b"\xbf\xba\xfe\xca"}:
            return "universal"
        if len(data) < 8:
            return None
        if magic in {b"\xce\xfa\xed\xfe", b"\xcf\xfa\xed\xfe"}:
            byteorder = "little"
        elif magic in {b"\xfe\xed\xfa\xce", b"\xfe\xed\xfa\xcf"}:
            byteorder = "big"
        else:
            return None
        cpu_type = int.from_bytes(data[4:8], byteorder=byteorder, signed=False)
        return {
            7: "x86",
            12: "arm",
            0x01000007: "x86_64",
            0x0100000C: "arm64",
            0x0200000C: "arm64_32",
        }.get(cpu_type)

    if binary_format == "ELF":
        if len(data) < 20 or data[4] not in {1, 2}:
            return None
        if data[5] == 1:
            byteorder = "little"
        elif data[5] == 2:
            byteorder = "big"
        else:
            return None
        machine = int.from_bytes(data[18:20], byteorder=byteorder, signed=False)
        return {
            3: "x86",
            40: "arm",
            62: "x86_64",
            183: "arm64",
            243: "riscv64" if data[4] == 2 else "riscv32",
        }.get(machine)
    return None


def _printable_prefix(data: bytes, marker_offset: int) -> tuple[int, bytes, bool]:
    """Return the bounded printable run immediately before a marker.

    The boolean is true when the run exceeded the bound.  A marker in an
    unbounded printable run is treated as an unknown shape, never guessed at.
    """

    start = marker_offset
    walked = 0
    while start > 0 and 0x20 <= data[start - 1] <= 0x7E:
        if walked == _MAX_PRINTABLE_PREFIX:
            return start, data[start:marker_offset], True
        start -= 1
        walked += 1
    return start, data[start:marker_offset], False


def _is_path_token_boundary(prefix: bytes, offset: int) -> bool:
    """True when *offset* can begin a path token in a printable diagnostic.

    Runtime strings can prefix the source path with context such as
    ``log=/private/...``.  A slash inside a relative token (``src/foo``) is not
    an absolute-path start; punctuation, whitespace, or the start of the
    printable run is.
    """

    if offset == 0:
        return True
    previous = prefix[offset - 1]
    return not (
        0x30 <= previous <= 0x39
        or 0x41 <= previous <= 0x5A
        or 0x61 <= previous <= 0x7A
        or previous in b"._~+-/\\"
    )


def _contains_absolute_path(prefix: bytes) -> bool:
    """Detect POSIX, drive-letter, or UNC absolute paths anywhere in *prefix*."""

    for offset, value in enumerate(prefix):
        if not _is_path_token_boundary(prefix, offset):
            continue
        if value == ord("/"):
            # Do not mistake the first slash in a URI scheme (``https://``)
            # for a filesystem root.  A leading ``//server`` remains absolute.
            if offset > 0 and prefix[offset - 1 : offset + 2] == b"://":
                continue
            return True
        if (
            offset + 2 < len(prefix)
            and chr(value).isascii()
            and chr(value).isalpha()
            and prefix[offset + 1] == ord(":")
            and prefix[offset + 2] in (ord("/"), ord("\\"))
        ):
            return True
        if prefix[offset : offset + 2] == b"\\\\":
            return True
    return False


def _redacted_prefix(prefix: bytes, identity_class: str) -> dict[str, Any]:
    return {
        "class": identity_class,
        "sha256": _sha256(prefix),
        "length_bytes": len(prefix),
    }


def _scan_candidates(
    data: bytes,
    *,
    binary_format: str,
) -> tuple[list[_Candidate], list[dict[str, Any]]]:
    candidates: list[_Candidate] = []
    unexpected: list[dict[str, Any]] = []
    for marker in _MARKERS:
        cursor = 0
        while True:
            marker_offset = data.find(marker, cursor)
            if marker_offset < 0:
                break
            cursor = marker_offset + len(marker)
            start, prefix, exceeded = _printable_prefix(data, marker_offset)
            matching_prefix = next(
                (item for item in _PREFIX_MAPPINGS if prefix == item.source),
                None,
            )
            matched = (
                matching_prefix
                if matching_prefix is not None
                and matching_prefix.binary_format == binary_format
                else None
            )
            if matched is not None and not exceeded:
                candidates.append(
                    _Candidate(
                        prefix_offset=start,
                        marker_offset=marker_offset,
                        marker=marker,
                        mapping=matched,
                    )
                )
                continue
            if exceeded or _contains_absolute_path(prefix):
                if exceeded:
                    identity = "overlong-printable-prefix"
                elif matching_prefix is not None:
                    identity = "unapproved-cross-format-prefix"
                else:
                    identity = "unapproved-absolute"
                unexpected.append(
                    {
                        **_redacted_prefix(prefix, identity),
                        "marker_offset": marker_offset,
                    }
                )
    candidates.sort(key=lambda item: item.prefix_offset)
    return candidates, unexpected


def _runtime_versions(data: bytes) -> list[str]:
    versions: set[str] = set()
    for pattern in _RUNTIME_VERSION_PATTERNS:
        versions.update(match.group(1).decode("ascii") for match in pattern.finditer(data))
    return sorted(versions)


def _redacted_argv(argv: list[str]) -> list[str]:
    return [*argv[:-1], _REDACTED_TARGET]


def _verify_codesign(path: Path, *, operation: str) -> dict[str, Any]:
    tool = "/usr/bin/codesign"
    verify_argv = [tool, "--verify", "--strict", "--verbose=2", str(path)]
    try:
        verified = subprocess.run(
            verify_argv,
            capture_output=True,
            text=True,
            check=False,
        )
    except OSError as exc:
        raise SanitizationError(
            f"codesign unavailable for Mach-O signature verification ({exc})"
        ) from exc
    if verified.returncode != 0:
        raise SanitizationError(
            "strict codesign verification failed "
            f"(rc={verified.returncode}): {verified.stderr.strip()[:500]}"
        )
    return {
        "required": True,
        "operation": operation,
        "tool": tool,
        "verify_argv_template": _redacted_argv(verify_argv),
        "verify_returncode": verified.returncode,
    }


def _codesign(path: Path) -> dict[str, Any]:
    tool = "/usr/bin/codesign"
    sign_argv = [
        tool,
        "--force",
        "--sign",
        "-",
        "--identifier",
        "mg-cs-ssa",
        "--timestamp=none",
        str(path),
    ]
    try:
        signed = subprocess.run(
            sign_argv,
            capture_output=True,
            text=True,
            check=False,
        )
    except OSError as exc:
        raise SanitizationError(f"codesign unavailable for Mach-O sanitization ({exc})") from exc
    if signed.returncode != 0:
        raise SanitizationError(
            "deterministic ad-hoc codesign failed "
            f"(rc={signed.returncode}): {signed.stderr.strip()[:500]}"
        )
    verification = _verify_codesign(path, operation="verify-after-neutralization")
    return {
        "required": True,
        "operation": "ad-hoc-sign-and-verify",
        "tool": tool,
        "timestamp": "disabled",
        "sign_argv_template": _redacted_argv(sign_argv),
        "sign_returncode": signed.returncode,
        "verify_argv_template": verification["verify_argv_template"],
        "verify_returncode": verification["verify_returncode"],
    }


def _postcheck(data: bytes, *, binary_format: str) -> dict[str, int]:
    post_candidates, post_unexpected = _scan_candidates(
        data,
        binary_format=binary_format,
    )
    original_patterns_remaining = sum(
        data.count(mapping.source + marker)
        for mapping in _PREFIX_MAPPINGS
        for marker in _MARKERS
    )
    if post_candidates or post_unexpected or original_patterns_remaining:
        raise SanitizationError(
            "postcheck failed: absolute .NET runtime source paths remain after neutralization"
        )
    return {
        "approved_absolute_paths_remaining": len(post_candidates),
        "unapproved_absolute_paths_remaining": len(post_unexpected),
        "original_patterns_remaining": original_patterns_remaining,
    }


def _validate_neutralized_layout(
    data: bytes,
    *,
    candidates: list[_Candidate],
    input_size: int,
    binary_format: str,
) -> None:
    """Prove that replacements stayed at their original byte offsets.

    ELF has no signing step and must remain byte-for-byte equal in size.  Mach-O
    ad-hoc signing may rebuild or append its ``LC_CODE_SIGNATURE`` payload, so
    the final signed file can grow; the neutralized executable payload and all
    reviewed path offsets must nevertheless remain in place.
    """

    if binary_format == "ELF" and len(data) != input_size:
        raise SanitizationError("ELF neutralization changed binary size")
    if binary_format == "Mach-O" and len(data) < input_size:
        raise SanitizationError("Mach-O signing truncated the neutralized binary payload")
    for candidate in candidates:
        start = candidate.prefix_offset
        marker_offset = candidate.marker_offset
        if data[start:marker_offset] != candidate.mapping.neutral:
            raise SanitizationError(
                "postcheck failed: neutralized prefix moved or changed during signing"
            )
        marker_end = marker_offset + len(candidate.marker)
        if data[marker_offset:marker_end] != candidate.marker:
            raise SanitizationError(
                "postcheck failed: runtime source marker moved or changed during signing"
            )


def _atomic_replace(
    path: Path,
    patched: bytes,
    *,
    binary_format: str,
    candidates: list[_Candidate],
) -> tuple[bytes, dict[str, Any]]:
    original_mode = stat.S_IMODE(path.stat().st_mode)
    fd, temp_name = tempfile.mkstemp(prefix=f".{path.name}.sanitize-", dir=path.parent)
    temp_path = Path(temp_name)
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(patched)
            handle.flush()
            os.fsync(handle.fileno())
        temp_path.chmod(original_mode)
        if binary_format == "Mach-O":
            codesign_record = _codesign(temp_path)
        else:
            codesign_record = {
                "required": False,
                "reason": "ELF binaries do not require code signing",
            }
        final = temp_path.read_bytes()
        _validate_neutralized_layout(
            final,
            candidates=candidates,
            input_size=len(patched),
            binary_format=binary_format,
        )
        _postcheck(final, binary_format=binary_format)
        with temp_path.open("rb") as handle:
            os.fsync(handle.fileno())
        os.replace(temp_path, path)
        directory_flags = os.O_RDONLY | getattr(os, "O_DIRECTORY", 0)
        try:
            parent_fd = os.open(path.parent, directory_flags)
        except OSError as exc:
            raise SanitizationError(
                f"unable to open parent directory for durability sync ({exc})"
            ) from exc
        try:
            os.fsync(parent_fd)
        except OSError as exc:
            raise SanitizationError(f"parent directory durability sync failed ({exc})") from exc
        finally:
            os.close(parent_fd)
        return final, codesign_record
    finally:
        if temp_path.exists():
            temp_path.unlink()


def sanitize_native_build_paths(path: Path | str, *, expected_count: int) -> dict[str, Any]:
    """Sanitize an exact, reviewed population of runtime-source path strings.

    The target is replaced atomically only after neutralization, signing, and
    all postconditions succeed.  On any failure the original file is intact.
    """

    if isinstance(expected_count, bool) or not isinstance(expected_count, int):
        raise SanitizationError("expected_count must be an integer")
    if expected_count < 0:
        raise SanitizationError("expected_count must be nonnegative")
    target = Path(path).absolute()
    try:
        target_stat = target.lstat()
    except OSError as exc:
        raise SanitizationError(f"native helper is unavailable ({exc})") from exc
    if stat.S_ISLNK(target_stat.st_mode):
        raise SanitizationError("native helper target must not be a symlink")
    if not stat.S_ISREG(target_stat.st_mode):
        raise SanitizationError("native helper target must be a regular file")

    before = target.read_bytes()
    binary_format = _binary_format(before)
    native_machine_architecture = _native_machine_architecture(before, binary_format)
    candidates, unexpected = _scan_candidates(before, binary_format=binary_format)
    if unexpected:
        first = unexpected[0]
        raise SanitizationError(
            "unapproved .NET runtime build-path prefix before a protected source marker "
            f"(class={first['class']} sha256={first['sha256']} "
            f"length={first['length_bytes']} offset={first['marker_offset']})"
        )
    if len(candidates) != expected_count:
        raise SanitizationError(
            ".NET runtime build-path occurrence count mismatch: "
            f"observed={len(candidates)} expected={expected_count}"
        )

    runtime_versions = _runtime_versions(before)
    observed = ",".join(runtime_versions) if runtime_versions else "<absent>"
    product_versions = [v for v in runtime_versions if v.count(".") == 2]
    file_versions = [v for v in runtime_versions if v.count(".") == 3]
    if product_versions != [_PINNED_DOTNET_RUNTIME_VERSION]:
        raise SanitizationError(
            ".NET runtime version context does not match the reviewed pin: "
            f"observed={observed} expected={_PINNED_DOTNET_RUNTIME_VERSION}"
        )
    unreviewed_file_versions = sorted(
        set(file_versions) - _PINNED_DOTNET_RUNTIME_FILE_VERSIONS
    )
    if unreviewed_file_versions:
        raise SanitizationError(
            ".NET native file version is not a reviewed pin: "
            f"observed={','.join(unreviewed_file_versions)} "
            f"reviewed={','.join(sorted(_PINNED_DOTNET_RUNTIME_FILE_VERSIONS))}"
        )
    if len(runtime_versions) != len(product_versions) + len(file_versions):
        raise SanitizationError(
            ".NET runtime version context contains an unrecognized version shape: "
            f"observed={observed}"
        )

    counts = Counter(candidate.mapping.identity_class for candidate in candidates)
    patched = bytearray(before)
    occupied_until = -1
    for candidate in candidates:
        start = candidate.prefix_offset
        end = candidate.marker_offset
        if start < occupied_until:
            raise SanitizationError("overlapping native build-path candidates")
        occupied_until = end
        if bytes(patched[start:end]) != candidate.mapping.source:
            raise SanitizationError("native build-path candidate changed during planning")
        patched[start:end] = candidate.mapping.neutral
    patched_bytes = bytes(patched)
    if len(patched_bytes) != len(before):
        raise SanitizationError("native build-path replacement changed binary size")

    if candidates:
        final, codesign_record = _atomic_replace(
            target,
            patched_bytes,
            binary_format=binary_format,
            candidates=candidates,
        )
    else:
        final = before
        if binary_format == "Mach-O":
            codesign_record = _verify_codesign(
                target,
                operation="verify-existing-signature",
            )
        else:
            codesign_record = {
                "required": False,
                "reason": "ELF binaries do not require code signing",
            }

    _validate_neutralized_layout(
        final,
        candidates=candidates,
        input_size=len(before),
        binary_format=binary_format,
    )
    postcheck = _postcheck(final, binary_format=binary_format)

    mapping_records = []
    for mapping in _PREFIX_MAPPINGS:
        count = counts.get(mapping.identity_class, 0)
        if not count:
            continue
        mapping_records.append(
            {
                **_redacted_prefix(mapping.source, mapping.identity_class),
                "binary_format": mapping.binary_format,
                "occurrences": count,
                "neutral_length_bytes": len(mapping.neutral),
                "neutral_sha256": _sha256(mapping.neutral),
            }
        )
    return {
        "path": _REDACTED_TARGET,
        "binary_format": binary_format,
        "native_machine_architecture": native_machine_architecture,
        "reviewed_provenance": {
            "dotnet_sdk_version": _PINNED_DOTNET_SDK_VERSION,
            "dotnet_runtime_version": _PINNED_DOTNET_RUNTIME_VERSION,
            "dotnet_runtime_file_versions": sorted(_PINNED_DOTNET_RUNTIME_FILE_VERSIONS),
        },
        "expected_count": expected_count,
        "observed_count": len(candidates),
        "offsets": [candidate.prefix_offset for candidate in candidates],
        "size_bytes_before": len(before),
        "size_bytes_neutralized": len(patched_bytes),
        "size_bytes_after": len(final),
        "neutralization_size_preserved": len(before) == len(patched_bytes),
        "signing_size_delta_bytes": len(final) - len(patched_bytes),
        "sha256_before": _sha256(before),
        "sha256_after": _sha256(final),
        "runtime_version_context": runtime_versions,
        "prefix_identities": mapping_records,
        "codesign": codesign_record,
        "postcheck": postcheck,
        "sanitizer": _sanitizer_identity(),
    }


def _nonnegative_count(value: str) -> int:
    try:
        parsed = int(value)
    except ValueError as exc:
        raise argparse.ArgumentTypeError("must be an integer") from exc
    if parsed < 0:
        raise argparse.ArgumentTypeError("must be nonnegative")
    return parsed


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("binary", type=Path, help="staged Mach-O or ELF .NET helper")
    parser.add_argument(
        "--expect-count",
        type=_nonnegative_count,
        required=True,
        help="exact reviewed number of path occurrences (explicit 0 is allowed)",
    )
    parser.add_argument("--evidence-json", type=Path)
    args = parser.parse_args()
    try:
        record = sanitize_native_build_paths(args.binary, expected_count=args.expect_count)
    except SanitizationError as exc:
        print(f"sanitize_native_build_paths: FAIL: {exc}", file=sys.stderr)
        return 2
    rendered = json.dumps(record, indent=2, sort_keys=True) + "\n"
    print(rendered, end="")
    if args.evidence_json is not None:
        args.evidence_json.parent.mkdir(parents=True, exist_ok=True)
        args.evidence_json.write_text(rendered, encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
